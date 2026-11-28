#!/usr/bin/env node
// Builds and runs the scene module tests (headless, Vulkan validation on). PNGs land in tests/scene/out/.
//   node tests/scene/run.mjs
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const native = path.resolve(here, "..", "..");
const tc = path.join(native, ".toolchain");
const exe = (p) => (process.platform === "win32" ? p + ".exe" : p);
const zig = exe(path.join(tc, "zig", "zig"));
const glslang = exe(path.join(tc, "glslang", "bin", "glslang"));
const out = path.join(here, "out");
fs.mkdirSync(out, { recursive: true });

// 1. scene shaders -> embedded SPIR-V; core engine shaders header (build/gen) if missing
execFileSync("node", [path.join(native, "src", "scene", "gen_shaders.mjs")], { stdio: "inherit" });
if (!fs.existsSync(path.join(native, "build", "gen", "sg_engine_shaders.h")))
    execFileSync("node", [path.join(native, "build.mjs"), "--shaders"], { stdio: "inherit" });

// 2. test compute shaders (gameplay-style, include sgpu_scene.glsl)
for (const name of ["move_entity", "set_camera", "alloc_instances", "free_instances", "anim_gameplay"])
    execFileSync(glslang, ["-V", "--target-env", "vulkan1.3", "--quiet", "-I" + path.join(native, "shaders", "scene"),
        "-o", path.join(out, name + ".spv"), path.join(here, name + ".comp")], { stdio: "inherit" });

// 3. compile: tests + every .c of src except the player (exactly what sgpu.dll contains) + volk + cJSON
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
const sources = [
    path.join(here, "scene_test.c"), path.join(here, "live_test.c"),
    path.join(here, "bloom_test.c"),
    ...walk(path.join(native, "src")).filter((f) => f.endsWith(".c") && !f.includes(path.sep + "player" + path.sep)),
    path.join(native, "third_party", "volk", "volk.c"),
    path.join(native, "third_party", "cjson", "cJSON.c"),
    path.join(native, "third_party", "stb", "stb_impl.c"),
];
const inc = ["include", "src", "src/core", "third_party/volk", "third_party/cjson", "third_party/stb", "third_party/miniaudio"].map((p) => "-I" + path.join(native, p));
inc.push("-I" + path.join(tc, "vulkan-headers", "include"), "-I" + path.join(native, "build", "gen"));
const testExe = path.join(out, exe("scene_test"));
const args = ["cc", "-target", "x86_64-windows-gnu", "-std=c11", "-O2", "-g", "-w", "-fno-strict-aliasing",
    "-DSGPU_BUILD", "-D_CRT_SECURE_NO_WARNINGS", "-DWIN32_LEAN_AND_MEAN", "-DNOMINMAX", "-DVK_USE_PLATFORM_WIN32_KHR", "-D_WIN32_WINNT=0x0A00",
    ...inc, ...sources, "-o", testExe, "-luser32", "-lgdi32", "-lshell32", "-lwinmm", "-lole32", "-lws2_32"];
console.log("building scene_test ...");
const b = spawnSync(zig, args, { stdio: "inherit", cwd: native });
if (b.status !== 0) process.exit(b.status ?? 1);

// 4. run with validation layers from the toolchain
const env = { ...process.env, VK_ADD_LAYER_PATH: path.join(tc, "vvl"), VK_INSTANCE_LAYERS: "" };
const argsRun = [native, out, path.join(out, "move_entity.spv"), path.join(out, "set_camera.spv")];
if (process.argv.includes("--bloom-only")) argsRun.push("--bloom-only");
const r = spawnSync(testExe, argsRun, { stdio: "inherit", env });
process.exit(r.status ?? 1);
