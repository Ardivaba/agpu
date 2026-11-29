// Exports an A&GPU game as an Android APK (tools/export.mjs --target android runs this; it speaks the same protocol).
//
//   node tools/android/export.mjs <project dir> --out <dir> [--name "My Game"] [--package game.agpu.x] [--abi arm64-v8a|x86_64|all]
//        [--orientation landscape|portrait|...] [--version 1.0] [--version-code N] [--all] [--allow-non-redistributable]
//        [--no-physics] [--release --keystore F --ks-pass P --key-alias A --key-pass P] [--player <macOS sgpu-player>] [--json]
//
// 1. The Android runtime and player are built for the ABIs (node build.mjs --android, incremental).
// 2. The game's code is baked on this Mac exactly as the macOS export does it (tools/package.mjs --layout folder: the
//    export set, then the packaged player compiles every scene once with the compilers and checks the package runs
//    without them). SPIR-V is SPIR-V: the same cache entries serve the Android runtime, whose GLSL and keys are the same.
// 3. The APK: game/ (minus what only a Mac uses: the driver's pipelines.bin, CPU components' .dylib) and the physics
//    kernels as assets, the libraries, aapt2 + zipalign + apksigner (tools/android/apk.mjs).
// → <out>/<Name>.apk. Output with --json: AGPU_EXPORT lines (tools/export.mjs), the result has "apk", "package", "activity".
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { buildApk, slugPackage } from "./apk.mjs";
import { AndroidError, ndkRoot } from "./sdk.mjs";
import { engineRuntime, engineSources } from "../engine-runtime.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(here, "..", "..");
const argv = process.argv.slice(2);
const VALUE = new Set(["--out", "--name", "--package", "--abi", "--orientation", "--version", "--version-code", "--keystore", "--ks-pass", "--key-alias", "--key-pass", "--player", "--frames"]);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const flag = (n) => argv.includes(n);
const positional = argv.filter((a, i) => !a.startsWith("--") && !VALUE.has(argv[i - 1]));
const JSON_OUT = flag("--json");
const emit = (o) => { if (JSON_OUT) console.log("AGPU_EXPORT " + JSON.stringify(o)); };
const log = (m) => { if (JSON_OUT) emit({ event: "log", message: m }); else console.log(m); };
let stepNow = "start";
const step = (name, fraction, message) => { stepNow = name; if (JSON_OUT) emit({ event: "progress", step: name, fraction, message }); else console.log(`[${Math.round(fraction * 100)}%] ${message}`); };
const fail = (message, code = 1, extra = {}) => {
  if (JSON_OUT) { emit({ event: "error", message }); emit({ event: "result", ok: false, target: "android", step: stepNow, error: message, ...extra }); }
  else console.error("android export: " + message);
  process.exit(code);
};

if (!positional[0] || !opt("--out")) { if (!JSON_OUT) console.error("usage: node tools/android/export.mjs <project dir> --out <dir> [--name N] [--abi arm64-v8a|x86_64|all]"); fail("usage: <project dir> --out <dir>", 2); }
let SRC = path.resolve(positional[0]);
if (/\.json$/i.test(SRC)) SRC = path.dirname(SRC);
if (!fs.existsSync(path.join(SRC, "project.json")) && !fs.existsSync(path.join(SRC, "scene.json"))) fail(`${SRC} has no project.json or scene.json`, 2);
const OUT = path.resolve(opt("--out"));
let projectJson = {};
try { projectJson = JSON.parse(fs.readFileSync(path.join(SRC, "project.json"), "utf8")); } catch { }
const android = (projectJson.sgpu && projectJson.sgpu.android) || {};
const NAME = opt("--name") || android.name || projectJson.name || (projectJson.info && projectJson.info.name) || path.basename(SRC);
const SAFE = NAME.replace(/[\\/:*?"<>|]/g, "-").trim() || "Game";
const abiArg = opt("--abi", android.abi || "arm64-v8a");
const ABIS = abiArg === "all" ? ["arm64-v8a", "x86_64"] : abiArg.split(",");
if (process.platform !== "darwin") fail("the Android export bakes the game's shaders with the macOS player: run it on a Mac (Windows and Linux hosts are not wired yet)", 2);
try { ndkRoot(); } catch (e) { fail(e.message); }

function lines(child, onLine) {
  return new Promise((resolve) => {
    let open = 2;
    const done = () => { if (--open === 0) child.on("close", resolve); };
    for (const s of [child.stdout, child.stderr]) readline.createInterface({ input: s }).on("line", onLine).on("close", done);
  });
}

// ---------------------------------------------------------------- 1. + 2. the Android runtime and the bake, from one source state
// The cache keys hash the GLSL the runtime generates, which follows the engine sources: the Android libraries and the
// macOS player that bakes must be built from the same sources. Teammates edit the tree while an export runs, so the
// sources are hashed before the Android build and after the bake; when they moved, both are done again.
const work = fs.mkdtempSync(path.join(os.tmpdir(), "agpu-android-"));
const cleanup = () => fs.rmSync(work, { recursive: true, force: true });
process.on("exit", cleanup);
const pass = (names) => names.flatMap((n) => (argv.includes(n) ? (VALUE.has(n) ? [n, opt(n)] : [n]) : []));
let baked = null;
for (let attempt = 1; ; attempt++) {
  const before = engineSources().hash;
  step("runtime", 0.02, `the Android runtime (${ABIS.join(", ")})`);
  {
    const r = spawnSync(process.execPath, [path.join(REPO, "build.mjs"), "--android", "--abi", ABIS.join(",")], { cwd: REPO, encoding: "utf8", maxBuffer: 1 << 26 });
    if (r.status !== 0) fail(`node build.mjs --android failed:\n${((r.stdout || "") + (r.stderr || "")).split("\n").filter((l) => /error|failed/.test(l)).slice(0, 30).join("\n")}`);
  }
  step("compile", 0.1, "baking the game's code and shaders (the macOS packager)");
  fs.rmSync(path.join(work, "bake"), { recursive: true, force: true });
  const pk = spawn(process.execPath, [path.join(REPO, "tools", "package.mjs"), SRC, "--out", path.join(work, "bake"), "--platform", "macos", "--layout", "folder", "--json", "--name", SAFE, "--keep-cpu-source",
    ...pass(["--all", "--allow-non-redistributable", "--no-physics", "--player", "--frames"])]);
  let bakeError = null;
  baked = null;
  const code = await lines(pk, (l) => {
    if (!l.startsWith("AGPU_EXPORT ")) { if (l.trim() && !/^\(node:|^Reparsing|^To eliminate|^\(Use `node/.test(l)) log(l); return; }
    let o; try { o = JSON.parse(l.slice(12)); } catch { return; }
    if (o.event === "progress") step(o.step === "done" ? "compile" : o.step, 0.1 + 0.6 * (o.fraction || 0), o.message);
    else if (o.event === "log") log(o.message);
    else if (o.event === "result") { if (o.ok) baked = o; else bakeError = o; }
  });
  if (!baked) {
    if (bakeError) { stepNow = bakeError.step || "compile"; fail(`baking failed: ${bakeError.error}`, code === 3 ? 3 : 1, bakeError.exportSet ? { exportSet: bakeError.exportSet } : {}); }
    fail(`the packager stopped without a result (exit ${code})`);
  }
  if (opt("--player") || engineSources().hash === before) break;
  if (attempt >= 3) fail("the engine sources kept changing during the export (someone is editing src/ or shaders/): the Android runtime and the baked shaders would not match; export again when the tree is quiet");
  log(`the engine sources changed during the export: building and baking again (${attempt + 1}/3)`);
}

// ---------------------------------------------------------------- 3. the assets and the APK
step("files", 0.75, "the game's files");
const bakedRoot = baked.out;
const assets = path.join(work, "assets");
fs.cpSync(path.join(bakedRoot, "game"), path.join(assets, "game"), { recursive: true });
if (fs.existsSync(path.join(bakedRoot, "sgpu-shaders"))) {
  // every kernel: the macOS package leaves out the per-kind query variants (QueryRunRay, ...), which the native runtime
  // also loads; on Android they come from the same engine build the package's came from
  let full = null;
  if (!flag("--no-physics")) {
    try { const rt = await engineRuntime({ web: false, kernels: true, log: (m) => log("engine: " + m) }); full = rt.kernels; } catch (e) { log(`note: ${e.message || e}`); }
  }
  const from = full && fs.existsSync(path.join(full, "physics")) ? full : path.join(bakedRoot, "sgpu-shaders");
  fs.cpSync(from, path.join(assets, "sgpu-shaders"), { recursive: true });
}
const notes = [...(baked.notes || [])];
const cache = path.join(assets, "game", ".sgpu", "cache");
const walk = (dir, rel = "") => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name), rel + e.name + "/") : [rel + e.name])) : []);
for (const f of walk(cache)) if (/(^|\/)pipelines\.bin$/.test(f)) fs.rmSync(path.join(cache, f));   // the Mac driver's: Android's driver makes its own
// CPU components: each baked library (cpu/<hash>/game.cpp, kept by --keep-cpu-source) is compiled for every ABI with the
// NDK's clang++ into libsgcpu_<hash>.so, shipped in lib/<abi>/ (the runtime dlopens it by name: comp_cpu.c); the folder
// itself (the C++, the macOS .dylib) stays out of the APK
const extraLibs = {};
const cpuRoot = path.join(cache, "cpu");
const cpuDirs = fs.existsSync(cpuRoot) ? fs.readdirSync(cpuRoot).filter((d) => /^[0-9a-f]{16}$/.test(d) && fs.existsSync(path.join(cpuRoot, d, "game.cpp"))) : [];
if (cpuDirs.length) {
  step("compile", 0.78, `the CPU components for Android (${cpuDirs.length} librar${cpuDirs.length === 1 ? "y" : "ies"} x ${ABIS.length} ABI)`);
  const bin = path.join(ndkRoot(), "toolchains", "llvm", "prebuilt", fs.readdirSync(path.join(ndkRoot(), "toolchains", "llvm", "prebuilt"))[0], "bin");
  const triple = { "arm64-v8a": "aarch64-linux-android", "x86_64": "x86_64-linux-android" };
  for (const hash of cpuDirs) {
    const dir = path.join(cpuRoot, hash);
    for (const abi of ABIS) {
      const out = path.join(work, "cpu", abi, `libsgcpu_${hash}.so`);
      fs.mkdirSync(path.dirname(out), { recursive: true });
      // the flags of comp_cpu.c's CPU_FLAGS, for the device; the C++ library linked in statically (no libc++_shared.so)
      const r = spawnSync(path.join(bin, `${triple[abi]}28-clang++`), ["-std=c++20", "-O2", "-shared", "-fPIC", "-w", "-static-libstdc++",
        `-Wl,-soname,libsgcpu_${hash}.so`, "-Wl,-z,max-page-size=16384", "-o", out, path.join(dir, "game.cpp")], { cwd: dir, encoding: "utf8", maxBuffer: 1 << 26 });
      if (r.status !== 0) fail(`the CPU components (cpu/${hash}) did not compile for ${abi}:\n${(r.stderr || r.stdout).slice(-3000)}`);
      (extraLibs[abi] = extraLibs[abi] || []).push(out);
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
  log(`CPU components: ${cpuDirs.length} librar${cpuDirs.length === 1 ? "y" : "ies"} compiled for ${ABIS.join(", ")} (lib/<abi>/libsgcpu_<hash>.so)`);
}
for (const f of walk(cache)) if (/\.dylib$/.test(f)) fs.rmSync(path.join(cache, f));
// the launcher icon: project.json "sgpu.icon" (a square PNG), else a picture of the game (the baked macOS package
// rendered once, square), as the iOS export does
let iconFile = null;
{
  const sg = projectJson.sgpu || {};
  if (sg.icon) {
    const f = path.resolve(SRC, sg.icon);
    if (fs.existsSync(f)) iconFile = f; else notes.push(`sgpu.icon ${sg.icon} does not exist; the icon is a picture of the game`);
  }
  if (!iconFile) {
    const shot = path.join(work, "icon.png");
    spawnSync(path.join(bakedRoot, "sgpu-player"), [path.join(bakedRoot, "game"), "--headless", "--frames", "90", "--width", "512", "--height", "512", "--screenshot", shot],
      { env: { ...process.env, SGPU_PHYSICS_SHADER_DIR: path.join(bakedRoot, "sgpu-shaders", "physics"), SGPU_TOOL_DIR: "", SGPU_GSC: "", SGPU_AUDIO_SILENT: "1", SGPU_AUDIO_BACKEND: "null" },
        cwd: os.tmpdir(), encoding: "utf8", timeout: 120000 });
    if (fs.existsSync(shot)) iconFile = shot; else notes.push("no icon: the game did not render one");
  }
}
step("sign", 0.85, "the APK: aapt2, zipalign, apksigner");
let apk;
try {
  apk = buildApk({ assets, extraLibs, icon: iconFile, out: path.join(OUT, SAFE + ".apk"), abis: ABIS, name: NAME, package: opt("--package", android.package || slugPackage(NAME)),
    version: opt("--version", String(projectJson.version || (projectJson.info && projectJson.info.version) || "1.0")), versionCode: opt("--version-code", android.versionCode || 1),
    orientation: opt("--orientation", android.orientation || "unspecified"), release: flag("--release"),
    keystore: opt("--keystore"), ksPass: opt("--ks-pass"), keyAlias: opt("--key-alias"), keyPass: opt("--key-pass") });
} catch (e) { fail(e instanceof AndroidError ? e.message : String(e.stack || e)); }
const mb = (n) => (n / 1048576).toFixed(1) + " MB";
step("done", 1, `${apk.apk}: ${mb(apk.bytes)} (${apk.abis.join(" + ")}, ${apk.files} game files)`);
for (const n of notes) log(`note: ${n}`);
const result = { event: "result", ok: true, target: "android", name: NAME, out: apk.apk, apk: apk.apk, package: apk.package, activity: apk.activity, abis: apk.abis,
  files: apk.files, bytes: apk.bytes, build: apk.build, launcher: apk.apk, verified: baked.verified || [], notes, ...(baked.exportSet ? { exportSet: baked.exportSet } : {}) };
if (JSON_OUT) emit(result); else console.log("AGPU_PACKAGE " + JSON.stringify(result));
