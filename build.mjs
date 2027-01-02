#!/usr/bin/env node
// Builds sgpu.dll (+ import lib) and sgpu-player.exe with `zig cc` into build/.
//
//   node build.mjs              incremental build (parallel, one zig process per changed .c)
//   node build.mjs --shaders    only (re)compile engine shaders into build/gen/sg_engine_shaders.h
//   node build.mjs --clean      wipe build first
//   node build.mjs --release    -O2 without -g (default is -O2 -g)
//   node build.mjs --android [--abi arm64-v8a|x86_64|all]   the Android runtime + NativeActivity player (below)
//   node build.mjs --ios | --ios-sim | --ios-catalyst   the iOS runtime + UIKit player (below)
//   node build.mjs --copy DIR   Windows: also copy sgpu.dll, sgpu-player.exe and their .pdb into DIR
//   node build.mjs --build-dir DIR   build into DIR instead of build (a private copy while another
//                                      process has build/sgpu.dll open)
// (--no-copy is still accepted and does nothing: nothing is copied anywhere unless --copy says so.)
//
// macOS (Apple Silicon or Intel, MoltenVK): the same sources with the system clang, the Win32 calls served by
// mac/compat, and mac/player/main.m as the player → build/libsgpu.dylib + sgpu-player. Needs
// `brew install molten-vk vulkan-loader vulkan-headers glslang` (see mac/README.md).
//
// Android (--android [--abi arm64-v8a|x86_64|all]): the same sources with the NDK's clang (latest NDK under
// $ANDROID_NDK_HOME, $ANDROID_HOME/ndk or ~/Library/Android/sdk/ndk), the Win32 calls served by mac/compat (POSIX), Vulkan
// from the platform's libvulkan.so, and android/player (a NativeActivity) as the player →
// build/android/<abi>/libsgpu.so + libsgpu-player.so. tools/android/apk.mjs packs them into an APK (docs/android.md).
//
// iOS (--ios: iPhone / iPad, arm64; --ios-sim: the simulator on this Mac, arm64; --ios-catalyst: the same UIKit player as
// a Mac Catalyst app, which needs no Xcode and runs here): the macOS sources with Xcode's clang for that SDK, MoltenVK
// linked statically from .toolchain/moltenvk (node tools/fetch-toolchain.mjs --ios; Catalyst dlopens Homebrew's), and
// ios/player as the player → build/<target>/libsgpu.a (one prelinked object: only sg_* is global, so volk's vk* pointers
// don't clash with MoltenVK's vk* functions) + sgpu-player (the app's executable). tools/ios/package.mjs makes the .app
// (docs/ios.md). No compilers run on iOS: games ship baked (SG_CONTEXT_BAKED_ONLY).
//
// Every .c under src is part of sgpu.dll except src/player (its own exe, linking the dll), so modules added
// later (src/physics, src/net, src/audio, src/scene, ...) are picked up automatically. Warnings are errors in
// src/core, src/shadertoy and src/game; elsewhere they are reported only.
import { createHash } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const TOOLCHAIN = path.join(ROOT, ".toolchain");
const MAC = process.platform === "darwin";
const firstExisting = (list, fallback) => list.find(p => fs.existsSync(p)) ?? fallback;
const BREW = firstExisting(["/opt/homebrew", "/usr/local"], "/opt/homebrew");
const ZIG = path.join(TOOLCHAIN, "zig", process.platform === "win32" ? "zig.exe" : "zig");
const CC = MAC ? ["cc"] : [ZIG, "cc"];
const GLSLANG = MAC ? firstExisting([path.join(TOOLCHAIN, "glslang", "bin", "glslang"), path.join(BREW, "bin", "glslang")], "glslang")
  : path.join(TOOLCHAIN, "glslang", "bin", process.platform === "win32" ? "glslang.exe" : "glslang");
const argvList = process.argv.slice(2);
const buildDirAt = argvList.indexOf("--build-dir");
const BUILD = buildDirAt >= 0 ? path.resolve(argvList[buildDirAt + 1]) : path.join(ROOT, "build");
const OBJ = path.join(BUILD, "obj");
const GEN = path.join(BUILD, "gen");
const copyAt = argvList.indexOf("--copy");
const COPY_TO = copyAt >= 0 && argvList[copyAt + 1] ? path.resolve(argvList[copyAt + 1]) : null;

const args = new Set(argvList);
// --jobs N (or SGPU_BUILD_JOBS): how many compilers run at once; default one per core
const jobsAt = argvList.indexOf("--jobs");
const JOBS = Math.max(1, Number(jobsAt >= 0 ? argvList[jobsAt + 1] : process.env.SGPU_BUILD_JOBS) || os.cpus().length);
const release = args.has("--release");
const verbose = args.has("-v") || args.has("--verbose");

const TARGET = MAC ? [] : ["-target", "x86_64-windows-gnu"];
const INCLUDES = [
  ...(MAC ? ["mac/compat"] : []), "include", "src", "src/core", "third_party/volk", "third_party/cjson", "third_party/stb", "third_party/miniaudio",
].map(p => "-I" + path.join(ROOT, p)).concat([
  "-I" + firstExisting([path.join(TOOLCHAIN, "vulkan-headers", "include"), ...(MAC ? [path.join(BREW, "include")] : [])],
    path.join(TOOLCHAIN, "vulkan-headers", "include")),
  "-I" + GEN,
]);
const BASE_FLAGS = [
  ...TARGET, MAC ? "-std=gnu11" : "-std=c11", "-O2", ...(release ? [] : ["-g"]), "-Wall",
  "-fno-strict-aliasing", "-D_CRT_SECURE_NO_WARNINGS", "-DNOMINMAX",
  `-fmacro-prefix-map=${ROOT}${path.sep}=`,      // (__FILE__ without the folder it was built in, and so without its user's name)
  // macOS: the CRT names of MSVC/MinGW, and volk + view.c agree on the Metal surface entry points
  ...(MAC ? ["-include", path.join(ROOT, "mac", "compat", "sgpu_posix_prelude.h"), "-DVK_USE_PLATFORM_METAL_EXT",
    "-Wno-unused-function", "-Wno-unused-variable", "-Wno-unused-but-set-variable"] : []),
];
// warnings are errors here (our own code); other agents' modules only warn
const STRICT_DIRS = ["src/core", "src/shadertoy", "src/game"];
const DLL_LIBS = ["-luser32", "-lgdi32", "-lws2_32", "-lwinmm", "-lole32", "-lshell32"];
const EXE_LIBS = ["-luser32", "-ladvapi32", "-lgdi32", "-lshell32", "-lwinmm", "-lole32", "-lws2_32", "-lbcrypt", "-loleaut32", "-luuid"];
const fw = names => names.flatMap(n => ["-framework", n]);
const MAC_DYLIB_LIBS = [...fw(["Metal", "CoreFoundation", "CoreAudio", "AudioToolbox", "AudioUnit", "Foundation", "AVFoundation", "CoreMedia", "CoreVideo",
  "CoreText", "CoreGraphics"]), "-lpthread", "-lm"];
const MAC_EXE_LIBS = fw(["Cocoa", "QuartzCore", "Metal", "WebKit"]);

// Native WebRTC data channels (src/net/net_rtc.c): libdatachannel + libjuice + usrsctp + Mbed TLS, built per target into
// .toolchain/datachannel/<target> by `node tools/fetch-toolchain.mjs --net` (tools/build-datachannel.mjs). When a target's
// folder is missing the runtime builds without it: native peers over UDP still work, browsers can't join that host.
const DC_LIBS = ["libdatachannel.a", "libjuice.a", "libusrsctp.a", "libmbedtls.a", "libmbedx509.a", "libmbedcrypto.a"];
function datachannel(target) {
  const dir = path.join(TOOLCHAIN, "datachannel", target);
  if (!fs.existsSync(path.join(dir, "lib", "libdatachannel.a"))) return null;
  return { cflags: ["-DSGPU_HAVE_DATACHANNEL", "-DRTC_STATIC", "-I" + path.join(dir, "include")], libs: DC_LIBS.map(l => path.join(dir, "lib", l)) };
}
// only net_rtc.c (libdatachannel) and net_ws.c (Mbed TLS for wss) see the stack (two units rebuild when it appears)
const dcFlags = (src, dc) => {
  const rel = src.replace(/\\/g, "/");
  if (!dc) return [];
  if (rel.endsWith("src/net/net_rtc.c")) return dc.cflags;
  if (rel.endsWith("src/net/net_ws.c")) return ["-DSGPU_HAVE_MBEDTLS", ...dc.cflags.filter(f => f.startsWith("-I"))];
  return [];
};

// Web pages in textures (src/web): the Chromium Embedded Framework of `node tools/fetch-toolchain.mjs --cef` (Windows).
// With it src/web is built against its C API, sgpu-web-helper.exe (Chromium's other processes) is linked, and the CEF
// runtime is copied into build/cef/ (the runtime loads libcef.dll from <sgpu.dll's folder>/cef at run time, so sgpu.dll
// never depends on it). Without it "web:" textures are a black stand-in.
const CEF_DIR = path.join(TOOLCHAIN, "cef");
const CEF_API = "15600";
const HAVE_CEF = !MAC && fs.existsSync(path.join(CEF_DIR, "include", "capi", "cef_app_capi.h"));
const cefFlags = src => HAVE_CEF && src.replace(/\\/g, "/").includes("/src/web/") ? ["-DSGPU_HAVE_CEF", `-DCEF_API_VERSION=${CEF_API}`, "-I" + CEF_DIR] : [];
// CEF's own vulkan-1.dll and SwiftShader stay out of build/cef: nothing of the game should ever load them
const CEF_SKIP = /^(vulkan-1\.dll|vk_swiftshader.*|libcef\.lib|bootstrapc?\.exe)$/i;
function copyTree(from, to, skip) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    if (skip && skip.test(e.name)) continue;
    const s = path.join(from, e.name), d = path.join(to, e.name);
    if (e.isDirectory()) { copyTree(s, d); continue; }
    const a = fs.statSync(s);
    if (fs.existsSync(d)) { const b = fs.statSync(d); if (b.size === a.size && b.mtimeMs >= a.mtimeMs) continue; }
    fs.copyFileSync(s, d);
  }
}

function log(...a) { console.log(...a); }

function run(cmd, argv, { quiet = false } = {}) {
  return new Promise((resolve) => {
    if (verbose) log(cmd, argv.join(" "));
    const p = spawn(cmd, argv, { cwd: ROOT, windowsHide: true });
    let out = "";
    p.stdout.on("data", d => out += d);
    p.stderr.on("data", d => out += d);
    p.on("error", e => resolve({ code: -1, out: String(e) }));
    p.on("close", code => {
      if (out.trim() && !quiet) process.stdout.write(out.endsWith("\n") ? out : out + "\n");
      resolve({ code, out });
    });
  });
}

async function pool(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}

function walk(dir, filter, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, filter, out);
    else if (filter(p)) out.push(p);
  }
  return out;
}

const mtime = p => { try { return fs.statSync(p).mtimeMs; } catch { return 0; } };

// Which engine this is: a hash of its sources, the same for the same sources wherever they are built. A host's compiled code
// only goes to a guest with the same one (src/player/share.c).
function engineStamp() {
  const h = createHash("sha256");
  for (const top of ["include", "src", "shaders"])
    for (const p of walk(path.join(ROOT, top), p => /\.(c|h|m|hpp|glsl|vert|frag|comp|hlsl|hlsli|inl)$/.test(p)).map(p => [path.relative(ROOT, p).replace(/\\/g, "/"), p]).sort((a, b) => a[0] < b[0] ? -1 : 1)) {
      h.update(p[0] + "\0"); h.update(fs.readFileSync(p[1], "latin1").replace(/\r\n/g, "\n"), "latin1");
    }
  return "0x" + h.digest("hex").slice(0, 16) + "ull";
}

// Is obj older than its source or any header it depended on last time (from the -MMD .d file)?
function stale(obj, src, extraFlagsKey) {
  const o = mtime(obj);
  if (!o || mtime(src) > o) return true;
  const flagsFile = obj + ".flags";
  try { if (fs.readFileSync(flagsFile, "utf8") !== extraFlagsKey) return true; } catch { return true; }
  const dep = obj.replace(/\.o$/, ".d");
  let text;
  try { text = fs.readFileSync(dep, "utf8"); } catch { return true; }
  const files = text.replace(/\\\r?\n/g, " ").split(/:\s/).slice(1).join(" ")
    .split(/(?<!\\)\s+/).map(s => s.replace(/\\ /g, " ").trim()).filter(Boolean);
  for (const f of files) {
    const t = mtime(path.isAbsolute(f) ? f : path.join(ROOT, f));
    if (!t || t > o) return true;
  }
  return false;
}

// ------------------------------------------------------------------ engine shaders → C header

const SHADER_DIR = path.join(ROOT, "shaders");
const ENGINE_SHADERS = path.join(SHADER_DIR, "engine");
const SGPU_GLSL = path.join(SHADER_DIR, "include", "sgpu.glsl");
const SHADER_HEADER = path.join(GEN, "sg_engine_shaders.h");

async function buildShaders(force) {
  fs.mkdirSync(GEN, { recursive: true });
  const sources = walk(ENGINE_SHADERS, p => /\.(vert|frag|comp)$/.test(p)).sort();
  // .hpp: what CPU components are compiled against (shaders/components/sgpu_cpu.hpp), embedded the same way
  const includes = walk(SHADER_DIR, p => p.endsWith(".glsl") || p.endsWith(".hpp")).sort();
  const inputs = [...sources, ...includes, fileURLToPath(import.meta.url)].filter(fs.existsSync);
  const newest = Math.max(0, ...inputs.map(mtime));
  if (!force && mtime(SHADER_HEADER) >= newest && fs.existsSync(SHADER_HEADER)) return true;

  let ok = true;
  let header = "/* generated by build.mjs from shaders: do not edit */\n#pragma once\n#include <stdint.h>\n#include <stddef.h>\n\n";
  const spvDir = path.join(BUILD, "spv");
  fs.mkdirSync(spvDir, { recursive: true });
  // a shader may ask for variants: a line "sgpu-variant: <suffix> NAME=VALUE ..." compiles it again with those defines
  // as sg_spv_<name>_<suffix> (e.g. 512-thread workgroups for devices whose workgroups are smaller: docs/mobile.md)
  const jobs = sources.flatMap((src) => {
    const base = path.basename(src).replace(/\./g, "_");
    const list = [{ src, name: base, defines: [] }];
    for (const m of fs.readFileSync(src, "utf8").matchAll(/sgpu-variant:\s*(\w+)((?:\s+\w+=\w+)+)/g))
      list.push({ src, name: `${base}_${m[1]}`, defines: m[2].trim().split(/\s+/) });
    return list;
  });
  const results = await pool(jobs, JOBS, async ({ src, name, defines }) => {
    const out = path.join(spvDir, name + ".spv");
    const r = await run(GLSLANG, ["-V", "--target-env", "vulkan1.3", "--quiet", ...defines.map((d) => "-D" + d), "-I" + path.join(SHADER_DIR, "components"), "-I" + path.join(SHADER_DIR, "include"), "-I" + ENGINE_SHADERS, "-o", out, src]);
    if (r.code !== 0) { ok = false; return null; }
    return { name, data: fs.readFileSync(out) };
  });
  for (const r of results) {
    if (!r) continue;
    const words = [];
    for (let i = 0; i < r.data.length; i += 4) words.push("0x" + r.data.readUInt32LE(i).toString(16).padStart(8, "0"));
    header += `static const uint32_t sg_spv_${r.name}[${words.length}] = {\n`;
    for (let i = 0; i < words.length; i += 8) header += "    " + words.slice(i, i + 8).join(", ") + ",\n";
    header += "};\n\n";
  }
  // GLSL includes, embedded so shipped players (no shader folder) still expand #include "sgpu_text.glsl" etc. and
  // compute the same cache keys. Keys: the path relative to shaders/include, else relative to shaders/.
  const cstr = text => text.replace(/\r\n/g, "\n").split("\n")
    .map(l => '    "' + l.replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '\\n"').join("\n");
  const incDir = path.join(SHADER_DIR, "include");
  const glsl = fs.existsSync(SGPU_GLSL) ? fs.readFileSync(SGPU_GLSL, "utf8") : "";
  header += "static const char sg_sgpu_glsl[] =\n" + cstr(glsl) + "\n    ;\n\n";
  header += "typedef struct sg_embedded_file { const char* name; const char* text; } sg_embedded_file;\n";
  header += "static const sg_embedded_file sg_engine_includes[] = {\n";
  for (const f of includes) {
    const rel = path.relative(f.startsWith(incDir + path.sep) ? incDir : SHADER_DIR, f).replace(/\\/g, "/");
    header += `  { "${rel}",\n${cstr(fs.readFileSync(f, "utf8"))}\n  },\n`;
  }
  header += "  { 0, 0 },\n};\n";
  if (!ok) return false;
  fs.writeFileSync(SHADER_HEADER, header);
  log(`shaders: ${sources.length} engine shaders + ${includes.length} includes → ${path.relative(ROOT, SHADER_HEADER)}`);
  return true;
}

// ------------------------------------------------------------------ C build

async function compileAll(units) {
  const failed = [];
  let built = 0;
  await pool(units, JOBS, async (u) => {
    const key = JSON.stringify(u.flags);
    if (!stale(u.obj, u.src, key)) return;
    fs.mkdirSync(path.dirname(u.obj), { recursive: true });
    const r = await run(CC[0], [...CC.slice(1), ...u.flags, "-MMD", "-MF", u.obj.replace(/\.o$/, ".d"), "-c", u.src, "-o", u.obj]);
    if (r.code !== 0) { failed.push(path.relative(ROOT, u.src)); try { fs.unlinkSync(u.obj); } catch { } return; }
    fs.writeFileSync(u.obj + ".flags", key);
    built++;
  });
  return { failed, built };
}

function unitFor(src, extra) {
  const rel = path.relative(ROOT, src).replace(/\\/g, "/");
  const strict = STRICT_DIRS.some(d => rel.startsWith(d + "/"));
  const thirdParty = rel.startsWith("third_party/");
  const flags = [...BASE_FLAGS, ...INCLUDES, ...extra];
  if (strict && !MAC) flags.push("-Werror", "-Wextra", "-Wno-unused-parameter", "-Wno-missing-field-initializers", "-Wno-comment");
  if (thirdParty) flags.push("-w");
  if (rel === "third_party/volk/volk.c") flags.push("-DVK_USE_PLATFORM_WIN32_KHR");
  if (src.endsWith(".m")) flags.splice(flags.indexOf("-std=gnu11"), 1, "-fobjc-arc");
  return { src, obj: path.join(OBJ, rel.replace(/\.[cm]$/, ".o")), flags };
}

// macOS: .toolchain in the layout the runtime and the player look for (glslang/bin/glslang, dxc/bin/x64/dxc),
// as links to the compilers installed on this machine (Homebrew's glslang; dxc from $SGPU_DXC, PATH or a Vulkan SDK)
function linkMacToolchain() {
  const onPath = name => (process.env.PATH || "").split(path.delimiter).map(d => path.join(d, name)).find(p => fs.existsSync(p));
  const sdk = process.env.VULKAN_SDK ? [path.join(process.env.VULKAN_SDK, "bin", "dxc")] : [];
  const tools = [
    { link: path.join(TOOLCHAIN, "glslang", "bin", "glslang"), from: [path.join(BREW, "bin", "glslang"), onPath("glslang")] },
    { link: path.join(TOOLCHAIN, "dxc", "bin", "x64", "dxc"), from: [process.env.SGPU_DXC, ...sdk, onPath("dxc")] },
  ];
  for (const t of tools) {
    if (fs.existsSync(t.link)) continue;
    const target = t.from.find(p => p && fs.existsSync(p));
    if (!target) continue;
    fs.mkdirSync(path.dirname(t.link), { recursive: true });
    try { fs.unlinkSync(t.link); } catch { }   // a dangling link
    fs.symlinkSync(fs.realpathSync(target), t.link);
    log(`toolchain: ${path.relative(ROOT, t.link)} → ${target}`);
  }
}

// ------------------------------------------------------------------ module SPIR-V headers (src/<module>/gen_shaders.mjs)

/* The scene's and the particles' shaders are compiled into checked-in headers by their own generators. A shader edit
   with only `node build.mjs` used to ship the old SPIR-V silently: regenerate a header whenever any of its shaders (or
   the generator) is newer than it. Without glslang (a machine with no .toolchain) the checked-in header is used. */
function regenModuleShaders() {
  const newest = (dir) => {
    let t = 0;
    if (!fs.existsSync(dir)) return t;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      t = Math.max(t, e.isDirectory() ? newest(p) : fs.statSync(p).mtimeMs);
    }
    return t;
  };
  const glslang = path.join(ROOT, ".toolchain", "glslang", "bin", process.platform === "win32" ? "glslang.exe" : "glslang");
  const gens = [
    { gen: path.join(ROOT, "src", "scene", "gen_shaders.mjs"), out: path.join(ROOT, "src", "scene", "scene_shaders.gen.h"), dirs: ["scene"] },
    { gen: path.join(ROOT, "src", "particles", "gen_shaders.mjs"), out: path.join(ROOT, "src", "particles", "particles_shaders.gen.h"), dirs: ["particles", "scene"] },
  ];
  for (const g of gens) {
    if (!fs.existsSync(g.gen)) continue;
    const src = Math.max(fs.statSync(g.gen).mtimeMs, ...g.dirs.map(d => newest(path.join(ROOT, "shaders", d))));
    const out = fs.existsSync(g.out) ? fs.statSync(g.out).mtimeMs : 0;
    if (src <= out) continue;
    if (!fs.existsSync(glslang)) { console.warn(`warning: ${path.relative(ROOT, g.out)} is older than its shaders and there is no glslang to regenerate it`); continue; }
    const r = spawnSync(process.execPath, [g.gen], { cwd: ROOT, stdio: "inherit" });
    if (r.status !== 0) { console.error(`${path.relative(ROOT, g.gen)} failed`); process.exit(1); }
    const now = new Date();
    if (fs.existsSync(g.out)) fs.utimesSync(g.out, now, now);   /* a generator that found nothing to change keeps the file */
  }
}

// ------------------------------------------------------------------ Android (NDK)

const ANDROID_API = 28;   // posix_spawn, AAudio; the device must still have a Vulkan 1.3 driver
const ANDROID_ABIS = { "arm64-v8a": "aarch64-linux-android", "x86_64": "x86_64-linux-android" };

function findNdk() {
  const roots = [process.env.ANDROID_NDK_HOME, process.env.ANDROID_NDK_ROOT].filter(Boolean);
  const sdks = [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT, path.join(os.homedir(), "Library", "Android", "sdk"),
    path.join(os.homedir(), "Android", "Sdk")].filter(Boolean);
  for (const sdk of sdks) {
    const dir = path.join(sdk, "ndk");
    if (!fs.existsSync(dir)) continue;
    const versions = fs.readdirSync(dir).filter(v => /^\d+\./.test(v))
      .sort((a, b) => { const x = a.split(".").map(Number), y = b.split(".").map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return y[i] - x[i]; return 0; });
    roots.push(...versions.map(v => path.join(dir, v)));
  }
  return roots.find(r => fs.existsSync(path.join(r, "toolchains", "llvm", "prebuilt")));
}

async function buildAndroid(t0) {
  const ndk = findNdk();
  if (!ndk) { console.error("Android NDK not found: sdkmanager \"ndk;<version>\" (into ~/Library/Android/sdk), or set ANDROID_NDK_HOME"); process.exit(1); }
  const prebuilt = path.join(ndk, "toolchains", "llvm", "prebuilt");
  const host = fs.readdirSync(prebuilt)[0];
  const bin = path.join(prebuilt, host, "bin");
  const abiArg = argvList.includes("--abi") ? argvList[argvList.indexOf("--abi") + 1] : "arm64-v8a";
  const abis = abiArg === "all" ? Object.keys(ANDROID_ABIS) : abiArg.split(",");
  for (const abi of abis) if (!ANDROID_ABIS[abi]) { console.error(`--abi: ${abi} (arm64-v8a, x86_64 or all)`); process.exit(2); }
  const glue = path.join(ndk, "sources", "android", "native_app_glue");
  const srcDir = path.join(ROOT, "src");
  const dllSources = walk(srcDir, p => p.endsWith(".c") && !/^(player|web\/helper)\//.test(path.relative(srcDir, p).replace(/\\/g, "/")));
  dllSources.push(path.join(ROOT, "third_party", "volk", "volk.c"), path.join(ROOT, "third_party", "cjson", "cJSON.c"),
    path.join(ROOT, "third_party", "stb", "stb_impl.c"), path.join(ROOT, "mac", "compat", "win32_posix.c"));
  const playerSources = [...walk(path.join(ROOT, "android", "player"), p => p.endsWith(".c")), path.join(glue, "android_native_app_glue.c")];
  const vkInclude = firstExisting([path.join(TOOLCHAIN, "vulkan-headers", "include")], null);
  let builtAll = 0;
  for (const abi of abis) {
    const triple = ANDROID_ABIS[abi] + ANDROID_API;
    const cc = path.join(bin, triple + "-clang");
    const out = path.join(BUILD, "android", abi);
    const obj = path.join(out, "obj");
    const includes = ["mac/compat", "include", "src", "src/core", "third_party/volk", "third_party/cjson", "third_party/stb", "third_party/miniaudio"]
      .map(p => "-I" + path.join(ROOT, p)).concat(vkInclude ? ["-I" + vkInclude] : [], ["-I" + GEN, "-I" + glue]);
    const flags = ["-std=gnu11", "-O2", ...(release ? [] : ["-g"]), "-fPIC", "-Wall", "-fno-strict-aliasing", "-D_CRT_SECURE_NO_WARNINGS", "-DNOMINMAX",
      "-include", path.join(ROOT, "mac", "compat", "sgpu_posix_prelude.h"), "-DVK_USE_PLATFORM_ANDROID_KHR",
      "-Wno-unused-function", "-Wno-unused-variable", "-Wno-unused-but-set-variable", ...includes];
    const unit = (src, extra) => {
      const rel = path.relative(ROOT, src).replace(/\\/g, "/");
      const f = [...flags, ...extra];
      if (rel.startsWith("third_party/") || src.startsWith(ndk)) f.push("-w");
      const name = src.startsWith(ndk) ? "ndk/" + path.basename(src) : rel;
      return { src, obj: path.join(obj, name.replace(/\.c$/, ".o")), flags: f };
    };
    const dc = datachannel("android-" + abi);
    const dllUnits = dllSources.slice().sort().map(s => unit(s, ["-DSGPU_BUILD", "-fvisibility=hidden", ...dcFlags(s, dc)]));
    const exeUnits = playerSources.map(s => unit(s, []));
    const saved = CC.slice();
    CC.splice(0, CC.length, cc);
    const { failed, built } = await compileAll([...dllUnits, ...exeUnits]);
    CC.splice(0, CC.length, ...saved);
    if (failed.length) { console.error(`\nbuild failed (${abi}): ${failed.join(", ")}`); process.exit(1); }
    builtAll += built;
    const so = path.join(out, "libsgpu.so"), player = path.join(out, "libsgpu-player.so");
    if (built || mtime(so) < Math.max(...dllUnits.map(u => mtime(u.obj)))) {
      const r = await run(cc, ["-shared", "-o", so, "-Wl,-soname,libsgpu.so", "-Wl,--no-undefined", "-Wl,-z,max-page-size=16384", ...(release ? ["-s"] : []),
        ...dllUnits.map(u => u.obj), ...(dc ? [...dc.libs, "-lc++_static", "-lc++abi"] : []), "-landroid", "-llog", "-ldl", "-lm"]);
      if (r.code !== 0) { console.error(`link libsgpu.so (${abi}) failed`); process.exit(1); }
    }
    if (built || mtime(player) < Math.max(...exeUnits.map(u => mtime(u.obj)), mtime(so))) {
      // ANativeActivity_onCreate is called by the framework only: keep it
      const r = await run(cc, ["-shared", "-o", player, "-Wl,-soname,libsgpu-player.so", "-u", "ANativeActivity_onCreate", "-Wl,--no-undefined",
        "-Wl,-z,max-page-size=16384", ...(release ? ["-s"] : []), ...exeUnits.map(u => u.obj), "-L" + out, "-lsgpu", "-landroid", "-llog", "-lm"]);
      if (r.code !== 0) { console.error(`link libsgpu-player.so (${abi}) failed`); process.exit(1); }
    }
  }
  log(`android: built ${builtAll} unit(s) in ${((Date.now() - t0) / 1000).toFixed(1)}s → ${abis.map(a => path.relative(ROOT, path.join(BUILD, "android", a))).join(", ")} (NDK ${path.basename(ndk)})`);
}

// ------------------------------------------------------------------ iOS (Xcode's SDKs; Catalyst with the Command Line Tools)

const IOS_MIN = "16.0";
const IOS_TARGETS = {
  "ios":          { sdk: "iphoneos",        triple: `arm64-apple-ios${IOS_MIN}`,            staticVulkan: true },
  "ios-sim":      { sdk: "iphonesimulator", triple: `arm64-apple-ios${IOS_MIN}-simulator`,  staticVulkan: true },
  "ios-catalyst": { sdk: "macosx",          triple: `arm64-apple-ios${IOS_MIN}-macabi`,     staticVulkan: false },
};
const IOS_FRAMEWORKS = ["UIKit", "QuartzCore", "Metal", "IOSurface", "Foundation", "CoreFoundation", "CoreGraphics", "AVFoundation",
  "AudioToolbox", "CoreAudio", "CoreMedia", "CoreVideo", "CoreText", "GameController", "CoreMotion"];

function iosSdk(sdk) {
  const find = () => { const r = spawnSync("xcrun", ["--sdk", sdk, "--show-sdk-path"], { encoding: "utf8" }); const d = (r.stdout || "").trim(); return r.status === 0 && d && fs.existsSync(d) ? d : null; };
  let dir = find();
  // xcode-select still on the Command Line Tools while Xcode is installed: use Xcode for this build (and its children)
  const xcode = "/Applications/Xcode.app/Contents/Developer";
  if (!dir && !process.env.DEVELOPER_DIR && fs.existsSync(xcode)) { process.env.DEVELOPER_DIR = xcode; dir = find(); if (!dir) delete process.env.DEVELOPER_DIR; }
  return dir;
}

async function buildIos(t0, name) {
  const t = IOS_TARGETS[name];
  const sdk = iosSdk(t.sdk);
  if (!sdk) { console.error(`the ${t.sdk} SDK is not installed: Xcode is needed for --${name} (xcode-select -s /Applications/Xcode.app; --ios-catalyst works without it)`); process.exit(1); }
  const mvkSlice = name === "ios" ? "ios-arm64" : "ios-arm64_x86_64-simulator";
  const mvk = path.join(TOOLCHAIN, "moltenvk", "static", "MoltenVK.xcframework", mvkSlice, "libMoltenVK.a");
  if (t.staticVulkan && !fs.existsSync(mvk)) { console.error(`${path.relative(ROOT, mvk)} is missing: node tools/fetch-toolchain.mjs --ios`); process.exit(1); }
  const out = buildDirAt >= 0 ? BUILD : path.join(BUILD, name);
  const obj = path.join(out, "obj");
  // Catalyst: UIKit and its kin live in the macOS SDK's iOSSupport folder
  const support = name === "ios-catalyst" ? path.join(sdk, "System", "iOSSupport") : null;
  const sysFlags = ["-target", t.triple, "-isysroot", sdk, ...(support ? ["-iframework", path.join(support, "System", "Library", "Frameworks")] : [])];
  const linkFlags = [...sysFlags, ...(support ? ["-F" + path.join(support, "System", "Library", "Frameworks"), "-L" + path.join(support, "usr", "lib")] : [])];
  const flags = [...sysFlags, "-std=gnu11", "-O2", ...(release ? [] : ["-g"]), "-Wall", "-fno-strict-aliasing", "-D_CRT_SECURE_NO_WARNINGS", "-DNOMINMAX",
    "-include", path.join(ROOT, "mac", "compat", "sgpu_posix_prelude.h"), "-DVK_USE_PLATFORM_METAL_EXT", ...(t.staticVulkan ? ["-DSGPU_STATIC_VULKAN"] : []),
    "-Wno-unused-function", "-Wno-unused-variable", "-Wno-unused-but-set-variable", ...INCLUDES];
  const unit = (src, extra) => {
    const rel = path.relative(ROOT, src).replace(/\\/g, "/");
    const f = [...flags, ...extra];
    if (rel.startsWith("third_party/")) f.push("-w");
    if (src.endsWith(".m")) f.splice(f.indexOf("-std=gnu11"), 1, "-fobjc-arc");
    // miniaudio's iOS half includes AVFoundation: Objective-C (no ARC: miniaudio bridges by hand)
    if (rel === "src/audio/audio.c") f.push("-x", "objective-c");
    return { src, obj: path.join(obj, rel.replace(/\.[cm]$/, ".o")), flags: f };
  };
  const srcDir = path.join(ROOT, "src");
  const dllSources = walk(srcDir, p => (p.endsWith(".c") || p.endsWith(".m")) && !/^(player|web\/helper)\//.test(path.relative(srcDir, p).replace(/\\/g, "/")));
  dllSources.push(path.join(ROOT, "third_party", "volk", "volk.c"), path.join(ROOT, "third_party", "cjson", "cJSON.c"),
    path.join(ROOT, "third_party", "stb", "stb_impl.c"), path.join(ROOT, "mac", "compat", "win32_posix.c"));
  // -fno-common: volk's `PFN_vkX vkX;` would otherwise be common symbols, which ld -r keeps global and which a real
  // vkX (MoltenVK's function) silently replaces at the app's link
  const dc = datachannel(name);
  const dllUnits = dllSources.sort().map(s => unit(s, ["-DSGPU_BUILD", "-fvisibility=hidden", "-fno-common", ...dcFlags(s, dc)]));
  const exeUnits = walk(path.join(ROOT, "ios", "player"), p => p.endsWith(".m") || p.endsWith(".c")).sort().map(s => unit(s, []));
  const saved = CC.slice();
  CC.splice(0, CC.length, "xcrun", "--sdk", t.sdk, "clang");
  const { failed, built } = await compileAll([...dllUnits, ...exeUnits]);
  CC.splice(0, CC.length, ...saved);
  if (failed.length) { console.error(`\nbuild failed (${name}): ${failed.join(", ")}`); process.exit(1); }
  const clang = ["--sdk", t.sdk, "clang"];
  // libsgpu.a: the runtime prelinked into one object. ld -r turns the hidden (non-SG_API) symbols into local ones, so the
  // app links MoltenVK's static library beside it without volk's vkCreateInstance & co. clashing with MoltenVK's.
  const prelinked = path.join(obj, "sgpu.o"), lib = path.join(out, "libsgpu.a");
  if (built || mtime(lib) < Math.max(...dllUnits.map(u => mtime(u.obj)))) {
    let r = await run("xcrun", [...clang, ...linkFlags, "-r", "-nostdlib", "-o", prelinked, ...dllUnits.map(u => u.obj)]);
    if (r.code !== 0) { console.error("prelink libsgpu (ld -r) failed"); process.exit(1); }
    fs.rmSync(lib, { force: true });
    r = await run("xcrun", ["libtool", "-static", "-o", lib, prelinked]);
    if (r.code !== 0) { console.error("libtool libsgpu.a failed"); process.exit(1); }
  }
  const player = path.join(out, "sgpu-player");
  const linkArgs = [...clang, ...linkFlags, "-o", player, ...exeUnits.map(u => u.obj), lib, ...(dc ? dc.libs : []), ...(t.staticVulkan ? [mvk] : []),
    "-lc++", ...fw(IOS_FRAMEWORKS), ...(release ? ["-Wl,-dead_strip"] : [])];
  if (built || mtime(player) < Math.max(...exeUnits.map(u => mtime(u.obj)), mtime(lib))) {
    const r = await run("xcrun", linkArgs);
    if (r.code !== 0) { console.error(`link sgpu-player (${name}) failed`); process.exit(1); }
  }
  // how to compile for this target and link the player again with more objects: tools/ios/package.mjs links a game's
  // CPU components into the app this way (iOS loads no code at run time)
  fs.writeFileSync(path.join(out, "link.json"), JSON.stringify({ target: name, sdk: t.sdk, triple: t.triple, compile: ["xcrun", ...clang, ...sysFlags],
    link: ["xcrun", ...linkArgs], output: player }, null, 1));
  log(`${name}: built ${built} unit(s) in ${((Date.now() - t0) / 1000).toFixed(1)}s → ${path.relative(ROOT, out)}/libsgpu.a + sgpu-player (${path.basename(sdk)})`);
}

async function main() {
  if (MAC) linkMacToolchain();
  regenModuleShaders();
  if (!MAC && !fs.existsSync(ZIG)) { console.error(`zig not found at ${ZIG}`); process.exit(1); }
  if (args.has("--clean")) fs.rmSync(BUILD, { recursive: true, force: true });
  fs.mkdirSync(OBJ, { recursive: true });
  const t0 = Date.now();

  if (!(await buildShaders(args.has("--shaders")))) { console.error("engine shaders failed"); process.exit(1); }
  if (args.has("--shaders")) return;

  if (args.has("--android")) return buildAndroid(t0);
  for (const name of Object.keys(IOS_TARGETS)) if (args.has("--" + name)) return buildIos(t0, name);

  const srcDir = path.join(ROOT, "src");
  // (.m: the macOS halves of modules, e.g. the recorder's AVFoundation encoder)
  const dllSources = walk(srcDir, p => (p.endsWith(".c") || (MAC && p.endsWith(".m"))) && !/^(player|web\/helper)\//.test(path.relative(srcDir, p).replace(/\\/g, "/")));
  dllSources.push(path.join(ROOT, "third_party", "volk", "volk.c"), path.join(ROOT, "third_party", "cjson", "cJSON.c"),
    path.join(ROOT, "third_party", "stb", "stb_impl.c"));
  if (MAC) dllSources.push(path.join(ROOT, "mac", "compat", "win32_posix.c"));
  const dc = datachannel(MAC ? "macos" : "windows");
  const dllUnits = dllSources.sort().map(s => unitFor(s, ["-DSGPU_BUILD", ...dcFlags(s, dc), ...cefFlags(s)]));
  const helperUnits = HAVE_CEF ? [unitFor(path.join(srcDir, "web", "helper", "main.c"), [`-DCEF_API_VERSION=${CEF_API}`, "-I" + CEF_DIR])] : [];
  const exeUnits = MAC ? walk(path.join(ROOT, "mac", "player"), p => p.endsWith(".m")).sort().map(s => unitFor(s, []))
    : walk(path.join(srcDir, "player"), p => p.endsWith(".c")).map(s => unitFor(s, s.endsWith("share.c") ? [`-DSGPU_ENGINE_STAMP=${engineStamp()}`] : []));

  const { failed, built } = await compileAll([...dllUnits, ...exeUnits, ...helperUnits]);
  if (failed.length) { console.error(`\nbuild failed: ${failed.join(", ")}`); process.exit(1); }

  if (MAC) {
    const dylib = path.join(BUILD, "libsgpu.dylib");
    const player = path.join(BUILD, "sgpu-player");
    if (built || mtime(dylib) < Math.max(...dllUnits.map(u => mtime(u.obj)))) {
      const r = await run(CC[0], ["-dynamiclib", "-o", dylib, "-install_name", "@rpath/libsgpu.dylib", ...dllUnits.map(u => u.obj),
        ...(dc ? [...dc.libs, "-lc++"] : []), ...MAC_DYLIB_LIBS]);
      if (r.code !== 0) { console.error("link libsgpu.dylib failed"); process.exit(1); }
    }
    if (built || mtime(player) < Math.max(...exeUnits.map(u => mtime(u.obj)), mtime(dylib))) {
      const r = await run(CC[0], ["-o", player, ...exeUnits.map(u => u.obj), "-L" + BUILD, "-lsgpu", "-Wl,-rpath,@loader_path", ...MAC_EXE_LIBS]);
      if (r.code !== 0) { console.error("link sgpu-player failed"); process.exit(1); }
    }
    log(`built ${built} unit(s) in ${((Date.now() - t0) / 1000).toFixed(1)}s → ${path.relative(ROOT, BUILD)}`);
    return;
  }

  const dll = path.join(BUILD, "sgpu.dll");
  const implib = path.join(BUILD, "sgpu.lib");
  const exe = path.join(BUILD, "sgpu-player.exe");
  const newestDllObj = Math.max(...dllUnits.map(u => mtime(u.obj)));
  if (built || mtime(dll) < newestDllObj || !fs.existsSync(implib)) {
    const r = await run(ZIG, ["cc", ...TARGET, "-shared", ...(release ? ["-s"] : ["-g"]), "-o", dll, ...dllUnits.map(u => u.obj),
      `-Wl,--out-implib,${implib}`, ...(dc ? [...dc.libs, "-lc++", "-liphlpapi", "-lbcrypt"] : []), ...DLL_LIBS]);
    if (r.code !== 0) { console.error("link sgpu.dll failed"); process.exit(1); }
  }
  // Windows resources of the player (icon): zig cc compiles .rc scripts itself
  const exeResources = walk(path.join(srcDir, "player"), p => p.endsWith(".rc") || p.endsWith(".ico"));
  const newestExeObj = Math.max(...exeUnits.map(u => mtime(u.obj)), mtime(implib), ...exeResources.map(mtime));
  if (exeUnits.length && (built || mtime(exe) < newestExeObj)) {
    const r = await run(ZIG, ["cc", ...TARGET, ...(release ? ["-s"] : ["-g"]), "-o", exe, ...exeUnits.map(u => u.obj), ...exeResources.filter(p => p.endsWith(".rc")), implib,
      "-Wl,--subsystem,windows", ...EXE_LIBS]);
    if (r.code !== 0) { console.error("link sgpu-player.exe failed"); process.exit(1); }
  }
  // the web module's CEF runtime and its helper exe, in build/cef
  if (HAVE_CEF) {
    const cefOut = path.join(BUILD, "cef");
    copyTree(path.join(CEF_DIR, "Release"), cefOut, CEF_SKIP);
    copyTree(path.join(CEF_DIR, "Resources"), cefOut);
    const helper = path.join(cefOut, "sgpu-web-helper.exe");
    if (built || mtime(helper) < Math.max(...helperUnits.map(u => mtime(u.obj)))) {
      const r = await run(ZIG, ["cc", ...TARGET, ...(release ? ["-s"] : ["-g"]), "-o", helper, ...helperUnits.map(u => u.obj), "-Wl,--subsystem,windows", "-luser32"]);
      if (r.code !== 0) { console.error("link sgpu-web-helper.exe failed"); process.exit(1); }
    }
  }
  // the precompiled physics kernels next to the dll (src/physics load_kernels looks in <dll dir>/sgpu-shaders/physics):
  // without them a player compiles all 69 with dxc at its first frame (a minute on a fresh cache)
  {
    const sources = [path.join(ROOT, "build", "shaders", "physics")];
    const from = sources.find(d => fs.existsSync(d) && fs.readdirSync(d).some(f => f.endsWith(".spv")));
    const to = path.join(BUILD, "sgpu-shaders", "physics");
    if (from && path.resolve(from) !== path.resolve(to)) {
      fs.mkdirSync(to, { recursive: true });
      for (const f of fs.readdirSync(from).filter(f => f.endsWith(".spv"))) {
        const s = path.join(from, f), d = path.join(to, f);
        if (!fs.existsSync(d) || mtime(d) < mtime(s)) fs.copyFileSync(s, d);
      }
    }
  }
  // Valve's Steam library (net_steam.c loads it from the runtime's folder), if it was put into the toolchain
  { const s = path.join(ROOT, ".toolchain", "steam", "steam_api64.dll"), d = path.join(BUILD, "steam_api64.dll"); if (fs.existsSync(s) && mtime(d) < mtime(s)) fs.copyFileSync(s, d); }
  // zig drops .pdb files next to outputs; keep only what we ship
  if (COPY_TO) {
    fs.mkdirSync(COPY_TO, { recursive: true });
    for (const f of ["sgpu.dll", "sgpu-player.exe", "sgpu.pdb", "sgpu-player.pdb"]) {
      const src = path.join(BUILD, f);
      if (!fs.existsSync(src)) continue;
      try { fs.copyFileSync(src, path.join(COPY_TO, f)); }
      catch (e) { console.warn(`couldn't copy ${f} to ${COPY_TO} (${e.code}); is it running?`); }
    }
    if (HAVE_CEF) try { copyTree(path.join(BUILD, "cef"), path.join(COPY_TO, "cef")); } catch (e) { console.warn(`couldn't copy cef to ${COPY_TO} (${e.code})`); }
  }
  log(`built ${built} unit(s) in ${((Date.now() - t0) / 1000).toFixed(1)}s → ${path.relative(ROOT, BUILD)}${COPY_TO ? " and " + COPY_TO : ""}`);
}

main().catch(e => { console.error(e); process.exit(1); });
