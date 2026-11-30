#!/usr/bin/env node
// GPU physics tests: precompiles the kernels (shaders/physics/build.mjs), builds physics_test.exe from the physics +
// core sources with zig cc, and runs it with the Khronos validation layer (any validation message fails the run).
//
//   node tests/physics/run.mjs              all tests
//   node tests/physics/run.mjs stack raycast   only these (names: layout freefall sphere_rest stack pyramid
//                                                    restitution friction joints commands raycast mesh kinematic
//                                                    sleep export stress), "module", "ragdoll" (sgpu.dll), "ragdoll=500" (+ slope demo)
//   node tests/physics/run.mjs --source     compile kernels through sg_compile_hlsl instead of the .spv files
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const NATIVE = path.resolve(HERE, "..", "..");
const TC = path.join(NATIVE, ".toolchain");
const ZIG = path.join(TC, "zig", "zig.exe");
// macOS: the same tests built natively with the system clang (mac/compat serves the Win32 calls, as build.mjs does);
// module and ragdoll tests link build/libsgpu.dylib
const MAC = process.platform === "darwin";
const BREW = ["/opt/homebrew", "/usr/local"].find(d => fs.existsSync(d)) || "/opt/homebrew";
const EXT = MAC ? "" : ".exe";
const OUT = path.join(NATIVE, "build", "tests", "physics");
const argv = process.argv.slice(2);
const names = argv.filter(a => !a.startsWith("--"));

fs.mkdirSync(OUT, { recursive: true });

// 1. kernels
let r = spawnSync(process.execPath, [path.join(NATIVE, "shaders", "physics", "build.mjs"), "--no-copy"], { stdio: "inherit" });
if (r.status !== 0) process.exit(r.status ?? 1);

// 2. layout cross-check: the GLSL include mirrors physics_layout.h
const layout = fs.readFileSync(path.join(NATIVE, "shaders", "physics", "physics_layout.h"), "utf8");
const glsl = fs.readFileSync(path.join(NATIVE, "shaders", "physics", "sgpu_physics.glsl"), "utf8");
const def = (text, name) => { const m = text.match(new RegExp(`#define\\s+${name}\\s+\\(?(-?[0-9a-fA-Fx]+)u?\\)?`)); return m ? Number(m[1]) : undefined; };
const pairs = [
  ["SGP_CMD_SPAWN", "SG_PHYS_CMD_SPAWN"], ["SGP_CMD_DESTROY", "SG_PHYS_CMD_DESTROY"], ["SGP_CMD_SET_TRANSFORM", "SG_PHYS_CMD_SET_TRANSFORM"],
  ["SGP_CMD_SET_VELOCITY", "SG_PHYS_CMD_SET_VELOCITY"], ["SGP_CMD_APPLY_IMPULSE", "SG_PHYS_CMD_APPLY_IMPULSE"], ["SGP_CMD_APPLY_FORCE", "SG_PHYS_CMD_APPLY_FORCE"],
  ["SGP_CMD_SET_KINEMATIC", "SG_PHYS_CMD_SET_KINEMATIC"], ["SGP_CMD_CREATE_JOINT", "SG_PHYS_CMD_CREATE_JOINT"], ["SGP_CMD_DESTROY_JOINT", "SG_PHYS_CMD_DESTROY_JOINT"],
  ["SGP_CMD_SET_MATERIAL", "SG_PHYS_CMD_SET_MATERIAL"], ["SGP_CMD_WAKE", "SG_PHYS_CMD_WAKE"], ["SGP_CMD_SET_TYPE", "SG_PHYS_CMD_SET_TYPE"],
  ["SGP_CMD_SET_FILTER", "SG_PHYS_CMD_SET_FILTER"], ["SGP_CMD_APPLY_TORQUE", "SG_PHYS_CMD_APPLY_TORQUE"], ["SGP_CMD_APPLY_ANG_IMPULSE", "SG_PHYS_CMD_APPLY_ANG_IMPULSE"],
  ["SGP_CMD_SET_FLAGS", "SG_PHYS_CMD_SET_FLAGS"], ["SGP_QUERY_RAYCAST", "SG_PHYS_QUERY_RAYCAST"], ["SGP_QUERY_SPHERE_OVERLAP", "SG_PHYS_QUERY_SPHERE_OVERLAP"],
  ["SGP_QUERY_BOX_OVERLAP", "SG_PHYS_QUERY_BOX_OVERLAP"], ["SGP_QUERY_SPHERE_CAST", "SG_PHYS_QUERY_SPHERE_CAST"], ["SGP_LAYOUT_VERSION", "SG_PHYS_LAYOUT_VERSION"],
  ["SGC_PAIRS", "SG_PHYS_C_PAIRS"], ["SGC_CONTACTS", "SG_PHYS_C_CONTACTS"], ["SGC_ALIVE", "SG_PHYS_C_ALIVE"], ["SGC_AWAKE", "SG_PHYS_C_AWAKE"],
  ["SGC_JOINTS", "SG_PHYS_C_JOINTS"], ["SGC_HWM", "SG_PHYS_C_HWM"], ["SGC_RAG_HWM", "SG_PHYS_C_RAG_HWM"], ["SGC_ALLOC_LIMIT", "SG_PHYS_C_ALLOC_LIMIT"], ["SGC_STEP", "SG_PHYS_C_STEP"], ["JOINT_FLOATS", "SG_JOINT_FLOATS"],
  ["JO_ACTIVE", "SG_JOINT_ACTIVE"], ["JO_IMPULSE", "SG_JOINT_IMPULSE"], ["SGP_SHAPE_SPHERE", "SG_SHAPE_SPHERE"], ["SGP_SHAPE_CAPSULE", "SG_SHAPE_CAPSULE"],
  ["SGP_SHAPE_BOX", "SG_SHAPE_BOX"], ["SGP_SHAPE_MESH", "SG_SHAPE_MESH"], ["SGP_TYPE_DYNAMIC", "SG_BODY_DYNAMIC"], ["SGP_TYPE_KINEMATIC", "SG_BODY_KINEMATIC"],
  ["SGP_BODY_NOSLEEP", "SG_BODYF_NOSLEEP"], ["SGP_BODY_HIDDEN", "SG_BODYF_HIDDEN"],
  ["SGP_CMD_RAGDOLL", "SG_PHYS_CMD_RAGDOLL"], ["SGP_RAGDOLL_START", "SG_RAGDOLL_START"], ["SGP_RAGDOLL_STOP", "SG_RAGDOLL_STOP"], ["SGP_RAGDOLL_BLEND", "SG_RAGDOLL_BLEND"],
];
let bad = pairs.filter(([a, b]) => def(layout, a) === undefined || def(layout, a) !== def(glsl, b));
// kernel list in build.mjs == the C list
const cText = fs.readFileSync(path.join(NATIVE, "src", "physics", "physics.c"), "utf8");
const cList = [...cText.match(/#define SGP_KERNEL_LIST\(X\)([\s\S]*?)\r?\n\r?\n/)[1].matchAll(/X\((\w+)\)/g)].map(m => m[1]);
const { KERNELS } = await import("file://" + path.join(NATIVE, "shaders", "physics", "build.mjs").replace(/\\/g, "/"));
const listOk = JSON.stringify(cList) === JSON.stringify(KERNELS);
console.log(`RESULT layout_constants ${bad.length || !listOk ? "FAIL" : "PASS"} ${pairs.length} GLSL/HLSL constants compared` +
  `${bad.length ? ", mismatched: " + bad.map(p => p.join("!=")).join(" ") : ""}; kernel lists ${listOk ? "match" : "DIFFER"} (${KERNELS.length})`);
let failed = bad.length || !listOk ? 1 : 0;

// 3. build the test exe
const sources = [
  path.join(HERE, "physics_test.c"),
  ...fs.readdirSync(path.join(NATIVE, "src", "physics")).filter(f => f.endsWith(".c") && f !== "physics_module.c" && f !== "physics_ragdoll.c").map(f => path.join(NATIVE, "src", "physics", f)),
  ...fs.readdirSync(path.join(NATIVE, "src", "core")).filter(f => f.endsWith(".c")).map(f => path.join(NATIVE, "src", "core", f)),
  path.join(NATIVE, "third_party", "volk", "volk.c"),
  path.join(NATIVE, "third_party", "cjson", "cJSON.c"),
];
const coreText = fs.readdirSync(path.join(NATIVE, "src", "core")).filter(f => f.endsWith(".c")).map(f => fs.readFileSync(path.join(NATIVE, "src", "core", f), "utf8")).join("\n");
if (!coreText.includes("STB_IMAGE_WRITE_IMPLEMENTATION") && coreText.includes("stbi_write")) {
  const stub = path.join(OUT, "stbiw_impl.c");
  fs.writeFileSync(stub, "#define STB_IMAGE_WRITE_IMPLEMENTATION\n#include \"stb_image_write.h\"\n");
  sources.push(stub);
}
{
  // core's view.c calls the player video recorder (src/recorder, which needs audio and the engine shaders): no-op stubs here
  const stub = path.join(OUT, "recorder_stub.c");
  fs.writeFileSync(stub,
    "#include \"core/core.h\"\n" +
    "void sg_recorder_capture(sg_view* view, VkCommandBuffer cmd) { (void)view; (void)cmd; }\n" +
    "void sg_recorder_overlay(sg_view* view, VkCommandBuffer cmd, VkImage image, VkFormat format, VkExtent2D extent, uint32_t slot) { (void)view; (void)cmd; (void)image; (void)format; (void)extent; (void)slot; }\n" +
    "void sg_recorder_submitted(sg_view* view, uint64_t value) { (void)view; (void)value; }\n" +
    "void sg_recorder_view_destroy(sg_view* view) { (void)view; }\n");
  sources.push(stub);
}
const inc = ["include", "src", "src/core", "third_party/volk", "third_party/cjson", "third_party/stb"].map(p => "-I" + path.join(NATIVE, p));
inc.push("-I" + path.join(TC, "vulkan-headers", "include"), "-I" + path.join(NATIVE, "build", "gen"));
const exe = path.join(OUT, "physics_test" + EXT);
console.log("building physics_test ...");
if (MAC) {
  const vh = [path.join(TC, "vulkan-headers", "include"), path.join(BREW, "include")].find(d => fs.existsSync(d));
  const fw = n => n.flatMap(x => ["-framework", x]);
  r = spawnSync("cc", ["-std=gnu11", "-O2", "-g", "-Wall", "-Wno-comment", "-Wno-macro-redefined", "-Wno-unused-function", "-Wno-unused-variable",
    "-Wno-unused-but-set-variable", "-fno-strict-aliasing", "-DSGPU_BUILD", "-D_CRT_SECURE_NO_WARNINGS", "-DNOMINMAX",
    "-include", path.join(NATIVE, "mac", "compat", "sgpu_posix_prelude.h"), "-DVK_USE_PLATFORM_METAL_EXT",
    "-I" + path.join(NATIVE, "mac", "compat"), ...inc, "-I" + vh, ...sources, path.join(NATIVE, "mac", "compat", "win32_posix.c"),
    "-o", exe, ...fw(["CoreFoundation", "Foundation", "QuartzCore", "Metal", "Cocoa"]), "-lpthread", "-lm"],
    { stdio: "inherit", cwd: NATIVE });
} else
r = spawnSync(ZIG, ["cc", "-target", "x86_64-windows-gnu", "-std=c11", "-O2", "-g", "-Wall", "-Wno-comment", "-Wno-macro-redefined",
  "-fno-strict-aliasing", "-DSGPU_BUILD", "-D_CRT_SECURE_NO_WARNINGS", "-DWIN32_LEAN_AND_MEAN", "-DNOMINMAX", "-D_WIN32_WINNT=0x0A00",
  "-DVK_USE_PLATFORM_WIN32_KHR", ...inc, ...sources, "-o", exe, "-luser32", "-lgdi32", "-lshell32", "-lwinmm", "-lole32", "-lws2_32"],
  { stdio: "inherit", cwd: NATIVE });
if (r.status !== 0) process.exit(r.status ?? 1);

// 4. run
const env = MAC ? { ...process.env, VK_ADD_LAYER_PATH: path.join(BREW, "share", "vulkan", "explicit_layer.d"), DYLD_FALLBACK_LIBRARY_PATH: path.join(BREW, "lib") }
                : { ...process.env, VK_ADD_LAYER_PATH: path.join(TC, "vvl"), VK_INSTANCE_LAYERS: "" };
if (argv.includes("--source")) env.SGPU_PHYSICS_FROM_SOURCE = "1";
else env.SGPU_PHYSICS_SHADER_DIR = path.join(NATIVE, "build", "shaders", "physics");
const unitNames = names.filter(n => n !== "module" && !n.startsWith("ragdoll"));
if ((!names.length || unitNames.length) && !(names.length && !unitNames.length)) {
  r = spawnSync(exe, [NATIVE, ...unitNames], { stdio: "inherit", env });
  if (r.status !== 0) failed = 1;
  // again with the web build's kernels (per-class narrowphase, CcdClampWeb, per-kind queries: physics.c)
  console.log("\n--- web build kernels (SGPU_NARROW_VARIANTS=1 SGPU_QUERY_VARIANTS=1)");
  r = spawnSync(exe, [NATIVE, ...unitNames], { stdio: "inherit", env: { ...env, SGPU_NARROW_VARIANTS: "1", SGPU_QUERY_VARIANTS: "1" } });
  if (r.status !== 0) failed = 1;
}

// 5. module + exported API through sgpu.dll (game layer, scene module)
if (!names.length || names.includes("module")) {
  const b = spawnSync(process.execPath, [path.join(NATIVE, "build.mjs"), "--no-copy"], { stdio: "inherit" });
  if (b.status !== 0) process.exit(1);
  const mexe = path.join(OUT, "module_test" + EXT);
  const c = MAC
    ? spawnSync("cc", ["-std=gnu11", "-O1", "-g", "-Wall", "-Wno-comment", "-D__declspec(x)=", "-include", path.join(NATIVE, "mac", "compat", "sgpu_posix_prelude.h"),
        "-I" + path.join(NATIVE, "mac", "compat"), "-I" + path.join(NATIVE, "include"), "-I" + path.join(NATIVE, "src"), path.join(HERE, "module_test.c"),
        path.join(NATIVE, "mac", "compat", "win32_posix.c"), path.join(NATIVE, "build", "libsgpu.dylib"), "-Wl,-rpath," + path.join(NATIVE, "build"), "-o", mexe], { stdio: "inherit" })
    : spawnSync(ZIG, ["cc", "-target", "x86_64-windows-gnu", "-std=c11", "-O1", "-g", "-Wall", "-Wno-comment",
    "-I" + path.join(NATIVE, "include"), "-I" + path.join(NATIVE, "src"), path.join(HERE, "module_test.c"),
    path.join(NATIVE, "build", "sgpu.lib"), "-o", mexe], { stdio: "inherit" });
  if (c.status !== 0) process.exit(1);
  const scratch = path.join(OUT, "module_project");
  fs.mkdirSync(scratch, { recursive: true });
  const menv = { ...env, PATH: path.join(NATIVE, "build") + path.delimiter + (process.env.PATH || "") };
  const m = spawnSync(mexe, [scratch, TC], { stdio: "inherit", env: menv });
  if (m.status !== 0) failed = 1;
}
// 6. ragdolls through sgpu.dll (skinned glTF characters, examples/skinning); "ragdoll=N" adds the N-ragdoll slope demo
const rag = names.find(n => n === "ragdoll" || n.startsWith("ragdoll="));
if (!names.length || rag) {
  const b = spawnSync(process.execPath, [path.join(NATIVE, "build.mjs"), "--no-copy"], { stdio: "inherit" });
  if (b.status !== 0) process.exit(1);
  const rexe = path.join(OUT, "ragdoll_test" + EXT);
  const c = MAC
    ? spawnSync("cc", ["-std=gnu11", "-O1", "-g", "-Wall", "-Wno-comment", "-D__declspec(x)=", "-include", path.join(NATIVE, "mac", "compat", "sgpu_posix_prelude.h"),
        "-I" + path.join(NATIVE, "mac", "compat"), "-I" + path.join(NATIVE, "include"), path.join(HERE, "ragdoll_test.c"),
        path.join(NATIVE, "mac", "compat", "win32_posix.c"), path.join(NATIVE, "build", "libsgpu.dylib"), "-Wl,-rpath," + path.join(NATIVE, "build"), "-o", rexe], { stdio: "inherit" })
    : spawnSync(ZIG, ["cc", "-target", "x86_64-windows-gnu", "-std=c11", "-O1", "-g", "-Wall", "-Wno-comment",
    "-I" + path.join(NATIVE, "include"), path.join(HERE, "ragdoll_test.c"), path.join(NATIVE, "build", "sgpu.lib"), "-o", rexe], { stdio: "inherit" });
  if (c.status !== 0) process.exit(1);
  const scratch = path.join(OUT, "ragdoll_project");
  fs.mkdirSync(scratch, { recursive: true });
  const renv = { ...env, PATH: path.join(NATIVE, "build") + path.delimiter + (process.env.PATH || "") };
  const count = rag && rag.includes("=") ? rag.split("=")[1] : "0";
  const m = spawnSync(rexe, [scratch, TC, NATIVE, count], { stdio: "inherit", env: renv });
  if (m.status !== 0) failed = 1;
}
process.exit(failed ? 1 : 0);
