#!/usr/bin/env node
// Builds and runs the GPU component tests (parser, schema API, runtime on examples/components-basic, OnDestroy,
// compile-error lines, hot reload) with Vulkan validation on. Output in tests/components/out/.
//   node tests/components/run.mjs
//   node tests/components/run.mjs --build-only   prepare without taking the GPU test lane
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const native = path.resolve(here, "..", "..");
const tc = path.join(native, ".toolchain");
const exe = (p) => (process.platform === "win32" ? p + ".exe" : p);
const zig = exe(path.join(tc, "zig", "zig"));
const out = path.join(here, "out");
fs.rmSync(path.join(out, "broken"), { recursive: true, force: true });
fs.rmSync(path.join(out, "reload"), { recursive: true, force: true });
fs.rmSync(path.join(out, "source-stamp"), { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

// engine shaders + embedded GLSL includes (incl. shaders/components) and the scene's SPIR-V
execFileSync("node", [path.join(native, "src", "scene", "gen_shaders.mjs")], { stdio: "inherit" });
execFileSync("node", [path.join(native, "src", "particles", "gen_shaders.mjs")], { stdio: "inherit" });
execFileSync("node", [path.join(native, "build.mjs"), "--shaders"], { stdio: "inherit" });

const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
const sources = [
    path.join(here, "components_test.c"),
    ...walk(path.join(native, "src")).filter((f) => f.endsWith(".c") && !f.includes(path.sep + "player" + path.sep) && !f.includes(path.join("web", "helper"))),
    path.join(native, "third_party", "volk", "volk.c"),
    path.join(native, "third_party", "cjson", "cJSON.c"),
    path.join(native, "third_party", "stb", "stb_impl.c"),
];
const inc = ["include", "src", "src/core", "third_party/volk", "third_party/cjson", "third_party/stb", "third_party/miniaudio"].map((p) => "-I" + path.join(native, p));
inc.push("-I" + path.join(tc, "vulkan-headers", "include"), "-I" + path.join(native, "build", "gen"));
const testExe = path.join(out, exe("components_test"));
// macOS: the system clang with the flags of build.mjs (mac/compat serves the Win32 calls, Metal surface, the .m sources)
const mac = process.platform === "darwin";
const brew = ["/opt/homebrew", "/usr/local"].find((p) => fs.existsSync(p)) ?? "/opt/homebrew";
const fwk = (names) => names.flatMap((n) => ["-framework", n]);
const args = mac
    ? ["-std=gnu11", "-O2", "-g", "-w", "-fno-strict-aliasing", "-DSGPU_BUILD", "-D_CRT_SECURE_NO_WARNINGS", "-DNOMINMAX",
        "-include", path.join(native, "mac", "compat", "sgpu_posix_prelude.h"), "-DVK_USE_PLATFORM_METAL_EXT",
        "-I" + path.join(native, "mac", "compat"), ...inc, "-I" + path.join(brew, "include"), ...sources,
        ...walk(path.join(native, "src")).filter((f) => f.endsWith(".m") && !f.includes(path.sep + "player" + path.sep)),
        path.join(native, "mac", "compat", "win32_posix.c"), "-o", testExe,
        ...fwk(["CoreFoundation", "CoreAudio", "AudioToolbox", "AudioUnit", "Foundation", "AVFoundation", "CoreMedia", "CoreVideo", "CoreText", "CoreGraphics"]),
        "-lpthread", "-lm"]
    : ["cc", "-target", "x86_64-windows-gnu", "-std=c11", "-O2", "-g", "-w", "-fno-strict-aliasing",
    "-DSGPU_BUILD", "-D_CRT_SECURE_NO_WARNINGS", "-DWIN32_LEAN_AND_MEAN", "-DNOMINMAX", "-DVK_USE_PLATFORM_WIN32_KHR", "-D_WIN32_WINNT=0x0A00",
    ...inc, ...sources, "-o", testExe, "-luser32", "-lgdi32", "-lshell32", "-lwinmm", "-lole32", "-lws2_32"];
console.log("building components_test ...");
// --no-build: run the test program built by the last run
if (!(process.argv.includes("--no-build") && fs.existsSync(testExe))) {
    const b = spawnSync(mac ? "cc" : zig, args, { stdio: "inherit", cwd: native });
    if (b.status !== 0) process.exit(b.status ?? 1);
}
if (process.argv.includes("--build-only")) process.exit(0);

const env = mac ? { ...process.env, DYLD_FALLBACK_LIBRARY_PATH: [process.env.DYLD_FALLBACK_LIBRARY_PATH, path.join(brew, "lib"), "/usr/local/lib", "/usr/lib"].filter(Boolean).join(":") } : { ...process.env, VK_ADD_LAYER_PATH: path.join(tc, "vvl"), VK_INSTANCE_LAYERS: "" };   /* macOS: the Homebrew layer, found by the loader */
const argsRun = [native, out];
if (process.argv.includes("--reload-only")) argsRun.push("--reload-only");
const r = spawnSync(testExe, argsRun, { stdio: "inherit", env });
process.exit(r.status ?? 1);
