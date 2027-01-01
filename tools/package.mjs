// Packages an A&GPU game as a native build that runs without the repository, compilers or the project folder.
//
//   node tools/package.mjs <project dir> --out <dir> [--name "My Game"] [--layout app|folder] [--platform macos|windows]
//                          [--all] [--allow-non-redistributable] [--no-physics] [--frames 30] [--no-verify]
//                          [--player <sgpu-player>] [--bundle-id com.you.game] [--json] [--keep-cpu-source]
//
// What goes in:
//   the player and the runtime   macOS: sgpu-player, libsgpu.dylib and MoltenVK (libMoltenVK.dylib beside libsgpu: the
//                                runtime loads it from there before anything installed; no Vulkan loader, so no layers
//                                and no validation). Windows: sgpu-player.exe, sgpu.dll.
//   the physics kernels          sgpu-shaders/physics/*.spv (macOS: compiled here with dxc, tools/web/kernels.mjs)
//   the game                     game/: exactly the project's export set (tools/export-set.mjs; --all: every file)
//   its compiled code            game/.sgpu/cache: the SPIR-V of every shader, the GLSL the GPU# compiler generated, the
//                                CPU components' library and the pipeline cache, all made by running the PACKAGED
//                                player on the PACKAGED game once per scene with the compilers ("warming").
// Then the package is checked: the player runs it headless without compilers, from another working directory, with the
// machine-wide shader cache off, and must finish without an error and without compiling anything.
//
// Layouts (macOS):
//   app (default)   <out>/<Name>.app   Contents/MacOS/<name> (a launcher) + sgpu-player, Contents/Frameworks/*.dylib,
//                                      Contents/Resources/{game, sgpu-shaders}; ad-hoc signed
//   folder          <out>/<Name>/      sgpu-player, *.dylib, game/, sgpu-shaders/, run.command
// Windows: <out>/<Name>/ sgpu-player.exe, sgpu.dll, sgpu-shaders/, game/, run.bat (the layout of the editor's native
// export and of examples/ringgate/tools/package.mjs).
//
// Arguments after the launcher's go to the player (--headless --frames N --screenshot f.png, --fullscreen, ...).
// --json: progress and the result as lines "AGPU_EXPORT {json}" (see tools/export.mjs, the editor's entry point).
// Exit: 0 fine, 1 failed, 2 usage, 3 stopped by a non-redistributable asset.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { exportSet, printExportSet, nonRedistributableMessage } from "./export-set.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(here, "..");
const argv = process.argv.slice(2);
const VALUE = new Set(["--out", "--name", "--layout", "--platform", "--frames", "--player", "--bundle-id", "--toolchain"]);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const flag = (n) => argv.includes(n);
const positional = argv.filter((a, i) => !a.startsWith("--") && !VALUE.has(argv[i - 1]));
const JSON_OUT = flag("--json");
const emit = (o) => { if (JSON_OUT) console.log("AGPU_EXPORT " + JSON.stringify(o)); };
const log = (m) => { if (JSON_OUT) emit({ event: "log", message: m }); else console.log(m); };
let stepNow = "start";
const step = (name, fraction, message) => { stepNow = name; if (JSON_OUT) emit({ event: "progress", step: name, fraction, message }); else console.log(`[${Math.round(fraction * 100)}%] ${message}`); };
const fail = (message, code = 1, extra = {}) => { if (JSON_OUT) emit({ event: "result", ok: false, target: PLATFORM, step: stepNow, error: message, ...extra }); else console.error("package: " + message); process.exit(code); };

let PLATFORM = opt("--platform", process.platform === "win32" ? "windows" : process.platform === "darwin" ? "macos" : process.platform);
if (!positional[0] || !opt("--out")) { console.error("usage: node tools/package.mjs <project dir> --out <dir> [--name N] [--layout app|folder] [--all] [--allow-non-redistributable] [--json]"); process.exit(2); }
if (PLATFORM !== "macos" && PLATFORM !== "windows") fail(`no native packaging for ${PLATFORM} (macos and windows are there)`, 2);
if ((PLATFORM === "macos") !== (process.platform === "darwin") || (PLATFORM === "windows") !== (process.platform === "win32"))
  fail(`a ${PLATFORM} package is made on ${PLATFORM}: the game's code is compiled by running the packaged player`, 2);
let SRC = path.resolve(positional[0]);
if (/\.json$/i.test(SRC)) SRC = path.dirname(SRC);
if (!fs.existsSync(SRC) || !fs.statSync(SRC).isDirectory()) fail(`${SRC} is not a project folder`, 2);
SRC = fs.realpathSync(SRC);
const OUT = path.resolve(opt("--out"));
{ const rel = path.relative(SRC, OUT); if (!rel || (!rel.startsWith("..") && !path.isAbsolute(rel))) fail(`--out (${OUT}) must not be inside the project`, 2); }
let projectJson = {};
try { projectJson = JSON.parse(fs.readFileSync(path.join(SRC, "project.json"), "utf8")); } catch { }
const NAME = opt("--name") || projectJson.name || (projectJson.info && projectJson.info.name) || path.basename(SRC);
const SAFE = NAME.replace(/[\\/:*?"<>|]/g, "-").trim() || "Game";
const SLUG = SAFE.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "game";
const LAYOUT = PLATFORM === "macos" ? opt("--layout", "app") : "folder";
if (LAYOUT !== "app" && LAYOUT !== "folder") fail("--layout is app or folder", 2);
const FRAMES = String(Math.max(2, +opt("--frames", "30") || 30));
const exe = PLATFORM === "windows" ? ".exe" : "";
const BUILD = path.join(REPO, "build");
// the engine of the current sources (tools/engine-runtime.mjs: the repository's build when it is current, else a cached
// build of these sources, made now when missing); --player names one explicitly
let engineKernels = null;
let PLAYER = opt("--player") ? path.resolve(opt("--player")) : null;
if (!PLAYER) {
  try {
    const { engineRuntime } = await import("./engine-runtime.mjs");
    const rt = await engineRuntime({ web: false, kernels: !flag("--no-physics") && process.platform === "darwin",
      log: (m) => log("engine: " + m), progress: (f, m) => step("engine", 0.01 + 0.01 * f, m) });
    PLAYER = rt.player;
    if (rt.source === "cache") engineKernels = rt.kernels;
  } catch (e) { fail(String(e.message || e)); }
}
const RUNTIME = path.join(path.dirname(PLAYER), PLATFORM === "windows" ? "sgpu.dll" : "libsgpu.dylib");
const TOOLCHAIN = path.resolve(opt("--toolchain", process.env.SGPU_TOOLCHAIN || path.join(REPO, ".toolchain")));
for (const f of [PLAYER, RUNTIME]) if (!fs.existsSync(f)) fail(`${f} is missing: build the native runtime (node build.mjs)`);
const run = (cmd, args, o = {}) => spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 1 << 28, ...o });
const mb = (n) => (n / 1048576).toFixed(1) + " MB";
const walk = (dir, rel = "") => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name), rel + e.name + "/") : [rel + e.name]));
const sizeOf = (dir) => walk(dir).reduce((n, f) => n + fs.statSync(path.join(dir, f)).size, 0);
const copy = (from, to) => { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, to); };

// ---------------------------------------------------------------- 1. what ships
step("export-set", 0.02, "working out what the scenes use");
let files, setReport = null;
// what never ships from a project folder, whatever the list says (as tools/web/export.mjs)
const SKIP = /(^|\/)(\.git|\.sbox|\.vs|\.vscode|node_modules|obj|tmp)(\/|$)|\.tmp$|\.sgpu-play\.json$|\.(pdb|exe|dll)$|(^|\/)\.[^/]*$/i;
if (flag("--all")) {
  const all = (dir, rel = "") => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.name.startsWith(".") ? [] : e.isDirectory() ? all(path.join(dir, e.name), rel + e.name + "/") : [rel + e.name]));
  files = all(SRC).filter((f) => !SKIP.test(f));
  log(`--all: every file of the folder ships (${files.length})`);
} else {
  let set;
  try { set = exportSet(SRC); } catch (e) { fail(e.message); }
  printExportSet(set, log);
  setReport = { files: set.files.length, bytes: set.bytes, leftOut: set.leftOut.map((f) => ({ path: f.path, why: f.why, size: f.size })), leftOutBytes: set.leftOutBytes,
    attribution: set.attribution, warnings: set.warnings, nonRedistributable: set.nonRedistributable.map((a) => ({ source: a.source, items: a.items })) };
  if (set.nonRedistributable.length && !flag("--allow-non-redistributable")) fail(nonRedistributableMessage(set), 3, { exportSet: setReport });
  files = set.files.map((f) => f.path).filter((f) => !SKIP.test(f));
}
if (!files.length) fail("nothing to ship: the project has no project.json or scene the export set can start from");

// ---------------------------------------------------------------- 2. the layout
const ROOT = path.join(OUT, LAYOUT === "app" ? SAFE + ".app" : SAFE);
const D = LAYOUT === "app"
  ? { bin: path.join(ROOT, "Contents", "MacOS"), lib: path.join(ROOT, "Contents", "Frameworks"), res: path.join(ROOT, "Contents", "Resources") }
  : { bin: ROOT, lib: ROOT, res: ROOT };
const GAME = path.join(D.res, "game"), KERNELS = path.join(D.res, "sgpu-shaders");
const playerOut = path.join(D.bin, "sgpu-player" + exe);
const LAUNCHER = PLATFORM === "windows" ? path.join(ROOT, "run.bat") : LAYOUT === "app" ? path.join(D.bin, SLUG) : path.join(ROOT, "run.command");
step("runtime", 0.08, `the player and the runtime -> ${ROOT}`);
// (a game still running from the folder holds its files: say so before deleting anything)
if (PLATFORM === "windows" && fs.existsSync(playerOut)) { try { fs.closeSync(fs.openSync(playerOut, "r+")); } catch { fail(`${playerOut} is in use: close the game running from ${ROOT} first`); } }
fs.rmSync(ROOT, { recursive: true, force: true });
for (const d of Object.values(D)) fs.mkdirSync(d, { recursive: true });
copy(PLAYER, playerOut);
copy(RUNTIME, path.join(D.lib, path.basename(RUNTIME)));
// Steam (sgpu.net.steam): Valve's library next to the runtime, which loads it from there
const STEAM = path.join(path.dirname(RUNTIME), "steam_api64.dll");
if (PLATFORM === "windows" && projectJson.sgpu?.net?.steam) { if (fs.existsSync(STEAM)) copy(STEAM, path.join(D.lib, "steam_api64.dll")); else fail(`the project plays through Steam (sgpu.net.steam), but ${STEAM} is missing`); }
const notes = [];
if (PLATFORM === "macos") {
  // MoltenVK: $SGPU_MOLTENVK, next to the runtime, Homebrew
  const mvk = [process.env.SGPU_MOLTENVK, path.join(path.dirname(RUNTIME), "libMoltenVK.dylib"), "/opt/homebrew/lib/libMoltenVK.dylib", "/usr/local/lib/libMoltenVK.dylib"].filter(Boolean).find((p) => fs.existsSync(p));
  if (!mvk) fail("libMoltenVK.dylib not found (brew install molten-vk, or SGPU_MOLTENVK=<file>)");
  const mvkOut = path.join(D.lib, "libMoltenVK.dylib");
  copy(fs.realpathSync(mvk), mvkOut);
  fs.chmodSync(mvkOut, 0o755);
  // every library the three load must be the system's or one of ours
  for (const f of [playerOut, path.join(D.lib, "libsgpu.dylib"), mvkOut]) {
    const deps = run("otool", ["-L", f]).stdout.split("\n").slice(1).map((l) => l.trim().split(" ")[0]).filter(Boolean);
    const foreign = deps.filter((d) => !/^(\/System\/|\/usr\/lib\/|@rpath\/libsgpu\.dylib$)/.test(d) && path.basename(d) !== path.basename(f));
    if (foreign.length) fail(`${path.basename(f)} depends on libraries that are not in the package: ${foreign.join(", ")}`);
  }
  run("install_name_tool", ["-id", "@rpath/libMoltenVK.dylib", mvkOut]);
  if (LAYOUT === "app") run("install_name_tool", ["-add_rpath", "@executable_path/../Frameworks", playerOut]);
  fs.chmodSync(playerOut, 0o755);
  const sh = (lines) => "#!/bin/sh\n" + lines.join("\n") + "\n";
  const rel = LAYOUT === "app" ? "$here/../Resources" : "$here";
  // (the physics module finds its kernels through this variable: on macOS it does not look next to the runtime yet)
  fs.writeFileSync(LAUNCHER, sh(['here="$(cd "$(dirname "$0")" && pwd)"', `export SGPU_PHYSICS_SHADER_DIR="${rel}/sgpu-shaders/physics"`, `exec "$here/sgpu-player" "${rel}/game" "$@"`]));
  fs.chmodSync(LAUNCHER, 0o755);
  if (LAYOUT === "app") {
    const x = (s) => String(s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
    const version = String(projectJson.version || (projectJson.info && projectJson.info.version) || "1.0");
    fs.writeFileSync(path.join(ROOT, "Contents", "Info.plist"), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>${x(NAME)}</string>
  <key>CFBundleDisplayName</key><string>${x(NAME)}</string>
  <key>CFBundleIdentifier</key><string>${x(opt("--bundle-id", "game.agpu." + SLUG))}</string>
  <key>CFBundleExecutable</key><string>${x(SLUG)}</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>${x(version)}</string>
  <key>CFBundleVersion</key><string>${x(version)}</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>LSApplicationCategoryType</key><string>public.app-category.games</string>
  <key>NSHighResolutionCapable</key><true/>
</dict></plist>
`);
  }
} else {
  fs.writeFileSync(LAUNCHER, `@echo off\r\ncd /d "%~dp0"\r\nstart "" "%~dp0sgpu-player.exe" "%~dp0game" --vsync %*\r\n`);
}

// ---------------------------------------------------------------- 3. the game's files
step("files", 0.15, `${files.length} game files`);
let gameBytes = 0;
for (const f of files) { copy(path.join(SRC, f), path.join(GAME, f)); gameBytes += fs.statSync(path.join(GAME, f)).size; }
// fingers (and device motion: readsMotion, which turns a phone's sensors on): whether the game's own code reads them (then the first finger is not also the mouse) is a build-time fact the
// runtime reads from .sgpu/touch.json (src/game/touch.c): GPU# sources are baked and a phone can't list packed files
{
  const TOUCH_NAMES = /sgTouch|Input\.(Touches|Tap|Swipe|Pinch|Pan|LongPress)\b/;
  const MOTION_NAMES = /sgGravity|sgAcceleration|sgRotationRate|sgTilt|sgHasMotion|Input\.(Tilt|RotationRate|Acceleration|HasMotion)\b/;
  const scan = (dir, depth, names = TOUCH_NAMES) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return false; }
    for (const e of entries) {
      if (e.name.startsWith(".") || ["node_modules", "build", "out"].includes(e.name)) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { if (depth > 0 && scan(full, depth - 1, names)) return true; }
      else if (/\.(gs|glsl|gsx|cs|hpp|comp|frag)$/.test(e.name)) { try { if (names.test(fs.readFileSync(full, "utf8"))) return true; } catch { } }
    }
    return false;
  };
  fs.mkdirSync(path.join(GAME, ".sgpu"), { recursive: true });
  fs.writeFileSync(path.join(GAME, ".sgpu", "touch.json"), JSON.stringify({ readsTouches: scan(SRC, 2), readsMotion: scan(SRC, 2, MOTION_NAMES) }) + "\n");
}
if (setReport && setReport.attribution.length) {
  fs.writeFileSync(path.join(D.res, "CREDITS.txt"), "This game includes assets from:\n\n" + setReport.attribution.map((a) => { const l = a.license || {}; return `${a.source}: ${l.name || l.id || "licence not stated"}${l.url ? ` <${l.url}>` : ""}\n${l.attribution ? `  ${l.attribution}\n` : ""}  ${a.items.join(", ")}\n`; }).join("\n"));
}
// libraries: their game code is found through absolute paths in <project>/.sgpu/libraries.json
let libraries = [];
try { libraries = (JSON.parse(fs.readFileSync(path.join(SRC, ".sgpu", "libraries.json"), "utf8")).libraries || []).filter((l) => l && l.code); } catch { }
if (libraries.length) {
  copy(path.join(SRC, ".sgpu", "libraries.json"), path.join(GAME, ".sgpu", "libraries.json"));
  notes.push(`the project uses libraries with game code (${libraries.map((l) => l.name).join(", ")}): the runtime finds that code through absolute paths, so this package only runs where those folders exist`);
}

// ---------------------------------------------------------------- 4. the physics kernels
const usesPhysics = !flag("--no-physics");
if (usesPhysics) {
  step("kernels", 0.25, "the physics kernels");
  const built = path.join(BUILD, "sgpu-shaders");
  if (engineKernels && fs.existsSync(path.join(engineKernels, "physics"))) fs.cpSync(engineKernels, KERNELS, { recursive: true });
  else if (fs.existsSync(path.join(built, "physics"))) fs.cpSync(built, KERNELS, { recursive: true });
  else {
    const dxc = process.env.SGPU_DXC || path.join(TOOLCHAIN, "dxc", "bin", "x64", "dxc" + exe);
    const r = run(process.execPath, [path.join(here, "web", "kernels.mjs")], { env: { ...process.env, SGPU_DXC: dxc, SGPU_JOBS: process.env.SGPU_JOBS || "4" } });
    if (r.status !== 0) fail(`the physics kernels did not compile:\n${(r.stdout + r.stderr).slice(-2000)}\n(--no-physics packages a game that has no physics without them)`);
    fs.cpSync(path.join(REPO, "web", "build", "sgpu-shaders"), KERNELS, { recursive: true });
  }
  // the web-only variants stay out (the QueryRun* ones stay in: the native player loads them too, physics.c kernel_wanted)
  for (const f of fs.readdirSync(path.join(KERNELS, "physics"))) if (/^(Narrowphase(Prim|Hull|Mesh|Vox)|CcdClampWeb)\.spv$/.test(f)) fs.rmSync(path.join(KERNELS, "physics", f));
}

// ---------------------------------------------------------------- 5. sign (macOS), then warm the caches with the packaged player
if (PLATFORM === "macos") {
  step("sign", 0.3, "signing (ad hoc)");
  for (const f of [path.join(D.lib, "libMoltenVK.dylib"), path.join(D.lib, "libsgpu.dylib"), playerOut]) {
    const r = run("codesign", ["--force", "--sign", "-", f]);
    if (r.status !== 0) fail(`codesign failed on ${f}: ${r.stderr}`);
  }
}
const scenes = projectJson.sgpu && projectJson.sgpu.scenes && typeof projectJson.sgpu.scenes === "object" ? Object.keys(projectJson.sgpu.scenes) : [null];
const kernelEnv = usesPhysics ? { SGPU_PHYSICS_SHADER_DIR: path.join(KERNELS, "physics") } : {};
const errorsOf = (text) => text.split("\n").filter((l) => /^\[error\]|\[sgpu error\]|^sgpu-player: /.test(l));
function play(label, scene, env, args = []) {
  const r = run(playerOut, [GAME, "--headless", "--frames", FRAMES, "--width", "640", "--height", "360", ...(scene ? ["--scene", scene] : []), ...args], { env: { ...process.env, ...kernelEnv, ...env }, cwd: os.tmpdir() });
  const text = `${r.stdout || ""}\n${r.stderr || ""}`;
  const result = /SGPU_RESULT (\{.*\})/.exec(text);
  const errors = errorsOf(text);
  if (r.status !== 0 || !result || errors.length) fail(`${label}${scene ? ` (scene ${scene})` : ""} failed (exit ${r.status}):\n${(errors.length ? errors.join("\n") : text.slice(-3000)).trim()}`);
  return { result: JSON.parse(result[1]), text };
}
const gsc = process.env.SGPU_GSC || path.join(BUILD, "gsharp", "gsc" + exe);
let rays = false;   // this PC's card traces rays: the pack is made and checked for cards that don't, as well
scenes.forEach((scene, i) => {
  step("compile", 0.35 + 0.35 * (i / scenes.length), `compiling the game's code and shaders${scene ? `: scene ${scene}` : ""}`);
  // SGPU_AUTOTUNE_FINISH: every plain-or-optimised decision is finished here, so players never compile both
  // SGPU_DATA_DIR=0: this step fills the bundle's own cache (a player of the .app never writes into it: it keeps what a
  // run makes in ~/Library/Application Support/<bundle id>, sgpu.h sg_set_file_system)
  const made = play("compiling with the packaged player", scene, { SGPU_GSC: gsc, SGPU_AUTOTUNE_FINISH: "1", SGPU_DATA_DIR: "0" }, ["--tools", TOOLCHAIN]);
  // a program that traces rays is another one on a card without ray tracing, and a player can't compile it: once more as such a card (only those few are new)
  if (/device: .*, ray query/.test(made.text)) { rays = true; play("compiling for cards without ray tracing", scene, { SGPU_GSC: gsc, SGPU_AUTOTUNE_FINISH: "1", SGPU_DATA_DIR: "0", SGPU_RAY_QUERY: "0" }, ["--tools", TOOLCHAIN]); }
});
// what the compile leaves behind that a player has no use for
const CACHE = path.join(GAME, ".sgpu", "cache");
const SCRATCH = /\.(miss|failed)\.glsl$|\.tmp(\.|$)|(^|\/)cpu\/[0-9a-f]+\/(game\.cpp|sgpu_cpu\.hpp)$|(^|\/)compiler\.stamp$/;
// (--keep-cpu-source: the CPU components' C++ stays, for a platform that compiles it into the app: tools/ios/package.mjs)
const keepCpu = (f) => flag("--keep-cpu-source") && /(^|\/)cpu\/[0-9a-f]+\/(game\.cpp|sgpu_cpu\.hpp)$/.test(f);
if (fs.existsSync(CACHE)) for (const f of walk(CACHE)) if (SCRATCH.test(f) && !keepCpu(f)) fs.rmSync(path.join(CACHE, f));
fs.rmSync(path.join(GAME, ".sgpu", "assets"), { recursive: true, force: true });
if (PLATFORM === "macos") {
  // CPU components: the library the compile made is code too
  if (fs.existsSync(CACHE)) for (const f of walk(CACHE)) if (/\.dylib$/.test(f)) run("codesign", ["--force", "--sign", "-", path.join(CACHE, f)]);
  if (LAYOUT === "app") { const r = run("codesign", ["--force", "--sign", "-", ROOT]); if (r.status !== 0) notes.push(`the bundle as a whole is not signed (${r.stderr.trim().split("\n").pop()}); its binaries are`); }
}

// ---------------------------------------------------------------- 6. the check: no compilers, another directory, no machine cache
const verify = [];
// the check runs as a player would (baked-only, the bundle read-only) with its writable data in a folder of its own
const verifyData = fs.mkdtempSync(path.join(os.tmpdir(), "agpu-verify-"));
if (!flag("--no-verify")) {
  // macOS: the whole bundle stays as it was, byte for byte (its signature): the player keeps what it makes in its data
  // folder (sgpu.h sg_set_file_system); Windows: the cache, apart from what a run updates
  const stamp = (f) => { const st = fs.statSync(f); return `${st.size}:${st.mtimeMs}`; };
  const listing = () => PLATFORM === "macos"
    ? walk(ROOT).sort().map((f) => `${f} ${stamp(path.join(ROOT, f))}`).join("\n")
    : (fs.existsSync(CACHE) ? walk(CACHE).filter((f) => !/pipelines\.bin$|(^|\/)autotune/.test(f)).sort().join("\n") : "");
  scenes.flatMap((scene) => (rays ? [[scene, {}], [scene, { SGPU_RAY_QUERY: "0" }]] : [[scene, {}]])).forEach(([scene, card], i, all) => {
    step("verify", 0.75 + 0.2 * (i / all.length), `checking the package without compilers${card.SGPU_RAY_QUERY ? ", as on a card without ray tracing" : ""}${scene ? `: scene ${scene}` : ""}`);
    const before = listing();
    const t0 = Date.now();
    const cmd = PLATFORM === "windows" ? null : LAUNCHER;
    // through the launcher where there is one (macOS), as a player starts it
    const r = cmd
      ? run(cmd, ["--headless", "--frames", FRAMES, "--width", "640", "--height", "360", "--baked", ...(scene ? ["--scene", scene] : [])], { env: { ...process.env, SGPU_TOOL_DIR: "", SGPU_GSC: "", SGPU_SHARED_CACHE: "0", ...card, SGPU_PHYSICS_SHADER_DIR: "", SGPU_VULKAN_LIB: "", SGPU_DATA_DIR: verifyData }, cwd: os.tmpdir() })
      : run(playerOut, [GAME, "--headless", "--frames", FRAMES, ...(scene ? ["--scene", scene] : [])], { env: { ...process.env, SGPU_TOOL_DIR: "", SGPU_GSC: "", SGPU_SHARED_CACHE: "0", ...card }, cwd: os.tmpdir() });
    const text = `${r.stdout || ""}\n${r.stderr || ""}`;
    const result = /SGPU_RESULT (\{.*\})/.exec(text), errors = errorsOf(text);
    if (r.status !== 0 || !result || errors.length) fail(`the packaged game does not run by itself${card.SGPU_RAY_QUERY ? " on a card without ray tracing" : ""}${scene ? ` (scene ${scene})` : ""} (exit ${r.status}):\n${(errors.length ? errors.join("\n") : text.slice(-3000)).trim()}`);
    const after = listing();
    if (after !== before) { const was = new Set(before.split("\n")); fail(`the packaged game ${PLATFORM === "macos" ? "wrote into its bundle" : "compiled something"} when it ran without compilers${scene ? ` (scene ${scene})` : ""}: ${after.split("\n").filter((f) => !was.has(f)).slice(0, 8).join(", ")}`); }
    const made = fs.existsSync(verifyData) ? walk(verifyData).filter((f) => /\.spv$|\.glsl$|\.dylib$/.test(f)) : [];
    if (made.length) fail(`the packaged game compiled something when it ran without compilers${scene ? ` (scene ${scene})` : ""}: ${made.slice(0, 8).join(", ")}`);
    verify.push({ scene, seconds: (Date.now() - t0) / 1000, ...JSON.parse(result[1]) });
  });
}

// ---------------------------------------------------------------- 7. the result
const result = { event: "result", ok: true, target: PLATFORM, layout: LAYOUT, name: NAME, out: ROOT, launcher: LAUNCHER, arch: os.arch(),
  files: walk(ROOT).length, bytes: sizeOf(ROOT), gameFiles: files.length, gameBytes, cacheBytes: fs.existsSync(CACHE) ? sizeOf(CACHE) : 0,
  runtimeBytes: sizeOf(D.lib === ROOT ? D.bin : D.lib) - (D.lib === ROOT ? sizeOf(GAME) + (usesPhysics ? sizeOf(KERNELS) : 0) : 0), scenes: scenes.filter(Boolean), verified: verify, notes,
  ...(setReport ? { exportSet: setReport } : {}) };
step("done", 1, `${ROOT}: ${result.files} files, ${mb(result.bytes)} (the game ${mb(gameBytes)}, its compiled code ${mb(result.cacheBytes)})`);
for (const n of notes) log(`note: ${n}`);
for (const v of verify) log(`verified${v.scene ? ` ${v.scene}` : ""}: ${v.frames} frames headless on ${v.device}, ${v.gpu_ms} ms GPU a frame, no compilers`);
if (JSON_OUT) emit(result); else console.log("AGPU_PACKAGE " + JSON.stringify(result));
