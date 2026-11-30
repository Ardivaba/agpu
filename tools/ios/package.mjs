// Packages an A&GPU game as an iOS / iPadOS app: <out>/<Name>.app, for the simulator (signed ad hoc), a device (signed
// with your team's identity and provisioning profile) or Mac Catalyst (the same UIKit player on this Mac; no Xcode).
//
//   node tools/ios/package.mjs <project dir> --out <dir> [--sdk simulator|device|catalyst] [--name "My Game"]
//        [--bundle-id com.you.game] [--version 1.0] [--build 1] [--orientation any|landscape|portrait]
//        [--team TEAMID] [--identity "Apple Development: ..."] [--profile file.mobileprovision]     (device)
//        [--all] [--allow-non-redistributable] [--no-physics] [--player <ios sgpu-player>] [--json]
//
// How: a phone runs no compilers, so the game ships baked. tools/package.mjs makes the macOS folder package first: the
// export set, the game's code and shaders compiled into game/.sgpu/cache by running the macOS player (MoltenVK too, so
// the same SPIR-V), the physics kernels, and the check that it runs without compilers. This script then puts that game/
// and sgpu-shaders/ into the app bundle next to the iOS player (build.mjs --ios / --ios-sim / --ios-catalyst, built
// here when missing or older than the sources), writes Info.plist (UILaunchScreen, orientations from project.json
// "sgpu.orientation", iPhone + iPad), the icons (project.json "sgpu.icon": a square PNG; else a picture of the game
// itself, rendered headless) and signs it.
//
// Signing a device build: --identity (a "Apple Development" / "Apple Distribution" certificate in your keychain;
// `security find-identity -v -p codesigning` lists them) or --team TEAMID (then the first identity of that team), and
// --profile (a provisioning profile for the bundle id: Xcode > Settings > Accounts downloads them into
// ~/Library/Developer/Xcode/UserData/Provisioning Profiles; or $SGPU_IOS_PROFILE). Environment: SGPU_IOS_TEAM,
// SGPU_IOS_IDENTITY, SGPU_IOS_PROFILE. Nothing about identities is written into the repository.
//
// --json: progress and the result as "AGPU_EXPORT {json}" lines (tools/export.mjs). Result: {"event":"result","ok":true,
// "target":"ios","sdk":"simulator","out":"<dir>/<Name>.app","bundleId":"...","executable":"...","signed":"adhoc"|"<identity>",
// files, bytes, gameBytes, cacheBytes, verified (the macOS check), notes, exportSet}. Exit: 0, 1 failed, 2 usage, 3 not
// redistributable (as tools/package.mjs).
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(here, "..", "..");
const argv = process.argv.slice(2);
const VALUE = new Set(["--out", "--name", "--sdk", "--orientation", "--bundle-id", "--version", "--build", "--team", "--identity", "--profile", "--player", "--frames"]);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const flag = (n) => argv.includes(n);
const positional = argv.filter((a, i) => !a.startsWith("--") && !VALUE.has(argv[i - 1]));
const JSON_OUT = flag("--json");
const emit = (o) => { if (JSON_OUT) console.log("AGPU_EXPORT " + JSON.stringify(o)); };
const log = (m) => { if (JSON_OUT) emit({ event: "log", message: m }); else console.log(m); };
let stepNow = "start";
const step = (name, fraction, message) => { stepNow = name; if (JSON_OUT) emit({ event: "progress", step: name, fraction, message }); else console.log(`[${Math.round(fraction * 100)}%] ${message}`); };
const fail = (message, code = 1, extra = {}) => { if (JSON_OUT) emit({ event: "result", ok: false, target: "ios", step: stepNow, error: message, ...extra }); else console.error("ios package: " + message); process.exit(code); };
const run = (cmd, args, o = {}) => spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 1 << 28, ...o });
const walk = (dir, rel = "") => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name), rel + e.name + "/") : [rel + e.name]));
const sizeOf = (dir) => walk(dir).reduce((n, f) => n + fs.statSync(path.join(dir, f)).size, 0);
const mtime = (p) => { try { return fs.statSync(p).mtimeMs; } catch { return 0; } };

if (!positional[0] || !opt("--out")) { console.error("usage: node tools/ios/package.mjs <project dir> --out <dir> [--sdk simulator|device|catalyst] [--name N] [--bundle-id ID] [--json]"); process.exit(2); }
const SDK = opt("--sdk", "simulator");
const BUILD_TARGET = { simulator: "ios-sim", device: "ios", catalyst: "ios-catalyst" }[SDK];
if (!BUILD_TARGET) fail("--sdk is simulator, device or catalyst", 2);
if (process.platform !== "darwin") fail("iOS apps are made on a Mac", 2);
let SRC = path.resolve(positional[0]);
if (/\.json$/i.test(SRC)) SRC = path.dirname(SRC);
if (!fs.existsSync(path.join(SRC, "project.json")) && !fs.existsSync(path.join(SRC, "scene.json"))) fail(`${SRC} has no project.json or scene.json`, 2);
const OUT = path.resolve(opt("--out"));
let projectJson = {};
try { projectJson = JSON.parse(fs.readFileSync(path.join(SRC, "project.json"), "utf8")); } catch { }
const sg = projectJson.sgpu || {};
const NAME = opt("--name") || projectJson.name || (projectJson.info && projectJson.info.name) || path.basename(SRC);
const SAFE = NAME.replace(/[\\/:*?"<>|]/g, "-").trim() || "Game";
const SLUG = SAFE.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "game";
const BUNDLE_ID = opt("--bundle-id", (sg.ios && sg.ios.bundleId) || "game.agpu." + SLUG);
if (!/^[A-Za-z0-9.-]+$/.test(BUNDLE_ID)) fail(`--bundle-id ${BUNDLE_ID}: letters, digits, '.' and '-' only`, 2);
const VERSION = String(opt("--version", projectJson.version || (projectJson.info && projectJson.info.version) || "1.0"));
const BUILD_NO = String(opt("--build", "1"));

// ---------------------------------------------------------------- 0. the toolchain and the iOS player
step("engine", 0.01, `the iOS player (${BUILD_TARGET})`);
const xcodeDir = (run("xcode-select", ["-p"]).stdout || "").trim();
if (SDK !== "catalyst" && !process.env.DEVELOPER_DIR && fs.existsSync("/Applications/Xcode.app/Contents/Developer") && run("xcrun", ["--sdk", "iphonesimulator", "--show-sdk-path"]).status !== 0)
  process.env.DEVELOPER_DIR = "/Applications/Xcode.app/Contents/Developer";   // xcode-select still on the Command Line Tools
if (SDK !== "catalyst") {
  const sdkName = SDK === "device" ? "iphoneos" : "iphonesimulator";
  const r = run("xcrun", ["--sdk", sdkName, "--show-sdk-path"]);
  if (/license/i.test(r.stderr || "")) fail("Xcode's license is not accepted yet: run `sudo xcodebuild -license accept` once (until then --sdk catalyst works with DEVELOPER_DIR=/Library/Developer/CommandLineTools)");
  if (r.status !== 0 || !r.stdout.trim()) fail(`Xcode is not installed: the ${sdkName} SDK is missing (xcode-select -p says ${xcodeDir || "nothing"}). Install Xcode from the App Store, then sudo xcode-select -s /Applications/Xcode.app. (--sdk catalyst works without it.)`);
}
let PLAYER = opt("--player") ? path.resolve(opt("--player")) : path.join(REPO, "build", BUILD_TARGET, "sgpu-player");
if (!opt("--player")) {
  // built when missing or older than any runtime / player source
  const newest = Math.max(...["src", "include", "ios/player", "mac/compat", "third_party/volk"].flatMap((d) => (fs.existsSync(path.join(REPO, d)) ? walk(path.join(REPO, d)).map((f) => mtime(path.join(REPO, d, f))) : [0])));
  if (mtime(PLAYER) < newest) {
    step("engine", 0.02, `building the runtime for ${BUILD_TARGET} (node build.mjs --${BUILD_TARGET})`);
    const r = run(process.execPath, [path.join(REPO, "build.mjs"), "--" + BUILD_TARGET], { cwd: REPO });
    if (r.status !== 0) fail(`node build.mjs --${BUILD_TARGET} failed:\n${(r.stdout + r.stderr).split("\n").filter((l) => /error|failed|missing/i.test(l)).slice(-20).join("\n")}`);
  }
}
if (!fs.existsSync(PLAYER)) fail(`${PLAYER} is missing`);

// ---------------------------------------------------------------- 1. the baked game: the macOS folder package
const STAGE = fs.mkdtempSync(path.join(os.tmpdir(), "agpu-ios-"));
process.on("exit", () => { try { fs.rmSync(STAGE, { recursive: true, force: true }); } catch { } });
const pass = (names) => names.flatMap((n) => (argv.includes(n) ? (VALUE.has(n) ? [n, opt(n)] : [n]) : []));
const macResult = await new Promise((resolve) => {
  const child = spawn(process.execPath, [path.join(REPO, "tools", "package.mjs"), SRC, "--out", STAGE, "--platform", "macos", "--layout", "folder",
    "--name", SAFE, "--json", "--keep-cpu-source", ...pass(["--all", "--allow-non-redistributable", "--no-physics", "--frames"])], { cwd: REPO });
  let last = null;
  const onLine = (l) => {
    if (!l.startsWith("AGPU_EXPORT ")) { if (l.trim() && !/^\(node:|^\(Use `node/.test(l)) log(l); return; }
    let o; try { o = JSON.parse(l.slice(12)); } catch { return; }
    if (o.event === "progress") step(o.step, 0.03 + 0.75 * (o.fraction || 0), o.message);
    else if (o.event === "log") log(o.message);
    else if (o.event === "result") last = o;
  };
  readline.createInterface({ input: child.stdout }).on("line", onLine);
  readline.createInterface({ input: child.stderr }).on("line", onLine);
  child.on("close", (code) => resolve({ code, result: last }));
});
if (!macResult.result || !macResult.result.ok) {
  const r = macResult.result || {};
  fail(`baking the game (tools/package.mjs) failed${r.step ? ` at ${r.step}` : ""}: ${r.error || "exit " + macResult.code}`, macResult.code === 3 ? 3 : 1, r.exportSet ? { exportSet: r.exportSet } : {});
}
const MAC = macResult.result.out;   // <stage>/<Name>/: sgpu-player, libsgpu.dylib, game/, sgpu-shaders/

// ---------------------------------------------------------------- 2. the bundle
step("files", 0.8, `the app bundle (${SDK})`);
const APP = path.join(OUT, SAFE + ".app");
fs.rmSync(APP, { recursive: true, force: true });
// iOS bundles are flat; Catalyst's is a Mac bundle
const C = SDK === "catalyst" ? { bin: path.join(APP, "Contents", "MacOS"), res: path.join(APP, "Contents", "Resources"), plist: path.join(APP, "Contents", "Info.plist") }
  : { bin: APP, res: APP, plist: path.join(APP, "Info.plist") };
fs.mkdirSync(C.bin, { recursive: true });
fs.mkdirSync(C.res, { recursive: true });
fs.cpSync(path.join(MAC, "game"), path.join(C.res, "game"), { recursive: true });
if (fs.existsSync(path.join(MAC, "sgpu-shaders"))) fs.cpSync(path.join(MAC, "sgpu-shaders"), path.join(C.res, "sgpu-shaders"), { recursive: true });
// the simulator's GPU (Metal family Apple 2) has no subgroup operations: the physics kernels that use them are made
// again without (physics.hlsl SGPU_NO_WAVE: an atomic per lane); a device keeps the subgroup kernels
if (SDK === "simulator" && fs.existsSync(path.join(C.res, "sgpu-shaders", "physics"))) {
  const dir = path.join(C.res, "sgpu-shaders", "physics");
  const usesWave = (f) => { const w = new Uint32Array(new Uint8Array(fs.readFileSync(f)).buffer); for (let i = 5; i < w.length;) { const op = w[i] & 0xffff, len = w[i] >>> 16; if (!len) break; if (op === 17 && w[i + 1] >= 61 && w[i + 1] <= 68) return true; if (op === 54) break; i += len; } return false; };
  const wave = fs.readdirSync(dir).filter((f) => f.endsWith(".spv") && usesWave(path.join(dir, f)));
  if (wave.length) {
    const dxc = process.env.SGPU_DXC || path.join(REPO, ".toolchain", "dxc", "bin", "x64", "dxc");
    const hlsl = path.join(REPO, "shaders", "physics");
    if (!fs.existsSync(dxc)) fail(`dxc is needed to make the simulator's physics kernels (${dxc}; set SGPU_DXC)`);
    for (const f of wave) {
      const k = f.replace(/\.spv$/, "");
      const r = run(dxc, ["-spirv", "-fspv-target-env=vulkan1.3", "-HV", "2021", "-O3", "-T", "cs_6_6", "-D", "SGPU_NO_WAVE=1", "-E", k, "-I", hlsl, "-Fo", path.join(dir, f), path.join(hlsl, "physics.hlsl")]);
      if (r.status !== 0) fail(`physics kernel ${k} without subgroups: ${(r.stderr || r.stdout).slice(-1500)}`);
    }
    log(`simulator: ${wave.length} physics kernel(s) without subgroup operations (${wave.map((f) => f.replace(/\.spv$/, "")).join(", ")})`);
  }
}
if (fs.existsSync(path.join(MAC, "CREDITS.txt"))) fs.copyFileSync(path.join(MAC, "CREDITS.txt"), path.join(C.res, "CREDITS.txt"));
const notes = [...(macResult.result.notes || [])];
// CPU components: the baked libraries are macOS code, and iOS loads no code at run time. Each one's C++ (kept by
// --keep-cpu-source) is compiled for the target here and linked into the player, registering itself under its hash
// (sgpu.h sg_cpu_register_static); the .dylib and the source leave the bundle.
const cache = path.join(C.res, "game", ".sgpu", "cache");
const cpuDirs = fs.existsSync(path.join(cache, "cpu")) ? fs.readdirSync(path.join(cache, "cpu")).filter((d) => /^[0-9a-f]{16}$/.test(d) && fs.existsSync(path.join(cache, "cpu", d, "game.cpp"))) : [];
const cpuObjects = [];
if (cpuDirs.length) {
  step("compile", 0.82, `the CPU components: ${cpuDirs.length} librar${cpuDirs.length === 1 ? "y" : "ies"} into the app`);
  const linkInfo = path.join(path.dirname(PLAYER), "link.json");
  if (!fs.existsSync(linkInfo)) fail(`${linkInfo} is missing: build the player again (node build.mjs --${BUILD_TARGET})`);
  const L = JSON.parse(fs.readFileSync(linkInfo, "utf8"));
  for (const hash of cpuDirs) {
    const dir = path.join(cache, "cpu", hash);
    const src = fs.readFileSync(path.join(dir, "game.cpp"), "utf8");
    const names = [...new Set([...src.matchAll(/\b(sgcpu_[A-Za-z0-9_]+)\s*\(/g)].map((m) => m[1]))];
    const unit = path.join(STAGE, `cpu_${hash}.cpp`), obj = path.join(STAGE, `cpu_${hash}.o`), lib = path.join(STAGE, `cpu_${hash}.lib.o`);
    fs.writeFileSync(unit, `${src}
// --- linked into the app by tools/ios/package.mjs: the entry points, registered under the library's hash
extern "C" int sg_cpu_register_static(unsigned long long hash, const char* const* names, void* const* fns, unsigned count);
static const char* const sg_cpu_names[] = { ${names.map((n) => `"${n}"`).join(", ")} };
static void* const sg_cpu_fns[] = { ${names.map((n) => `(void*)&${n}`).join(", ")} };
__attribute__((constructor)) static void sg_cpu_register() { sg_cpu_register_static(0x${hash}ull, sg_cpu_names, sg_cpu_fns, ${names.length}); }
`);
    let r = run(L.compile[0], [...L.compile.slice(1), "-x", "c++", "-std=c++20", "-O2", "-w", "-fvisibility=hidden", "-I" + dir, "-c", unit, "-o", obj]);
    if (r.status !== 0) fail(`the CPU components (cpu/${hash}) did not compile for ${BUILD_TARGET}:\n${(r.stderr || r.stdout).slice(-3000)}`);
    // one object that exports nothing: two libraries' sgcpu_* names never meet, the constructor still runs
    r = run(L.compile[0], [...L.compile.slice(1), "-r", "-nostdlib", "-Wl,-exported_symbols_list,/dev/null", obj, "-o", lib]);
    if (r.status !== 0) fail(`ld -r of cpu/${hash} failed: ${r.stderr}`);
    cpuObjects.push(lib);
    fs.rmSync(dir, { recursive: true, force: true });   // game.cpp, sgpu_cpu.hpp, game.dylib (macOS): none of it runs here
  }
  const linked = path.join(STAGE, "sgpu-player");
  const args = L.link.slice(1).map((a) => (a === L.output ? linked : a));
  const r = run(L.link[0], [...args, ...cpuObjects]);
  if (r.status !== 0) fail(`linking the player with the CPU components failed:\n${r.stderr.slice(-3000)}`);
  PLAYER = linked;
  log(`CPU components: ${cpuDirs.length} librar${cpuDirs.length === 1 ? "y" : "ies"} compiled for ${BUILD_TARGET} and linked into the app`);
}
fs.rmSync(path.join(cache, "pipelines.bin"), { force: true });   // the Mac GPU's pipeline cache: the phone makes its own
fs.copyFileSync(PLAYER, path.join(C.bin, SLUG));
fs.chmodSync(path.join(C.bin, SLUG), 0o755);
const mvkLicense = path.join(REPO, ".toolchain", "moltenvk", "LICENSE");
if (fs.existsSync(mvkLicense)) fs.copyFileSync(mvkLicense, path.join(C.res, "MoltenVK-LICENSE.txt"));

// ---------------------------------------------------------------- 3. icons
step("files", 0.85, "icons");
const iconFiles = [];
{
  let source = sg.icon ? path.resolve(SRC, sg.icon) : null;
  if (source && !fs.existsSync(source)) { notes.push(`sgpu.icon ${sg.icon} does not exist; the icon is a picture of the game`); source = null; }
  if (!source) {
    // a picture of the game: the baked macOS package rendered once, square
    const shot = path.join(STAGE, "icon.png");
    const r = run(path.join(MAC, "sgpu-player"), [path.join(MAC, "game"), "--headless", "--frames", "90", "--width", "1024", "--height", "1024", "--screenshot", shot],
      { env: { ...process.env, SGPU_PHYSICS_SHADER_DIR: path.join(MAC, "sgpu-shaders", "physics"), SGPU_TOOL_DIR: "", SGPU_GSC: "", SGPU_AUDIO_SILENT: "1" }, cwd: os.tmpdir() });
    if (fs.existsSync(shot)) source = shot; else notes.push(`no icon: the game did not render one (${(r.stderr || "").trim().split("\n").pop()})`);
  }
  if (source) {
    const sizes = SDK === "catalyst" ? [] : [["AppIcon60x60@2x.png", 120], ["AppIcon60x60@3x.png", 180], ["AppIcon76x76@2x~ipad.png", 152], ["AppIcon83.5x83.5@2x~ipad.png", 167]];
    for (const [file, px] of sizes) {
      const r = run("sips", ["-s", "format", "png", "-z", String(px), String(px), source, "--out", path.join(APP, file)]);
      if (r.status === 0) iconFiles.push(file);
    }
    if (SDK === "catalyst") { const r = run("sips", ["-s", "format", "icns", "-z", "512", "512", source, "--out", path.join(C.res, "AppIcon.icns")]); if (r.status === 0) iconFiles.push("AppIcon.icns"); }
  }
}

// ---------------------------------------------------------------- 3b. the launch screen's colour: black
// UILaunchScreen takes a colour only by name from the app's asset catalog: a catalog of one colour set, compiled by actool
let launchColor = null;
if (SDK !== "catalyst") {
  const cat = path.join(STAGE, "Launch.xcassets"), set = path.join(cat, "LaunchBlack.colorset");
  fs.mkdirSync(set, { recursive: true });
  fs.writeFileSync(path.join(cat, "Contents.json"), JSON.stringify({ info: { author: "xcode", version: 1 } }));
  fs.writeFileSync(path.join(set, "Contents.json"), JSON.stringify({ info: { author: "xcode", version: 1 },
    colors: [{ idiom: "universal", color: { "color-space": "srgb", components: { red: "0.000", green: "0.000", blue: "0.000", alpha: "1.000" } } }] }));
  const r = run("xcrun", ["actool", cat, "--compile", APP, "--platform", SDK === "device" ? "iphoneos" : "iphonesimulator", "--minimum-deployment-target", "16.0",
    "--target-device", "iphone", "--target-device", "ipad", "--output-partial-info-plist", path.join(STAGE, "actool.plist"), "--errors", "--warnings"]);
  if (r.status === 0 && fs.existsSync(path.join(APP, "Assets.car"))) launchColor = "LaunchBlack";
  else notes.push(`the launch screen stays the system's colour: actool failed (${((r.stderr || "") + (r.stdout || "")).trim().split("\n").pop()})`);
}

// ---------------------------------------------------------------- 4. Info.plist
const x = (s) => String(s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
const orient = String(opt("--orientation", sg.orientation || "any"));
const ORIENT = orient === "landscape" ? ["UIInterfaceOrientationLandscapeLeft", "UIInterfaceOrientationLandscapeRight"]
  : orient === "portrait" ? ["UIInterfaceOrientationPortrait", "UIInterfaceOrientationPortraitUpsideDown"]
  : ["UIInterfaceOrientationPortrait", "UIInterfaceOrientationPortraitUpsideDown", "UIInterfaceOrientationLandscapeLeft", "UIInterfaceOrientationLandscapeRight"];
const arr = (a) => `<array>${a.map((v) => typeof v === "number" ? `<integer>${v}</integer>` : `<string>${x(v)}</string>`).join("")}</array>`;
const sdkVersion = SDK === "catalyst" ? "" : (run("xcrun", ["--sdk", SDK === "device" ? "iphoneos" : "iphonesimulator", "--show-sdk-version"]).stdout || "").trim();
const sdkInfo = sdkVersion ? { version: sdkVersion } : null;
const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>${x(NAME.slice(0, 15))}</string>
  <key>CFBundleDisplayName</key><string>${x(NAME)}</string>
  <key>CFBundleIdentifier</key><string>${x(BUNDLE_ID)}</string>
  <key>CFBundleExecutable</key><string>${x(SLUG)}</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>CFBundleShortVersionString</key><string>${x(VERSION)}</string>
  <key>CFBundleVersion</key><string>${x(BUILD_NO)}</string>
  <key>CFBundleDevelopmentRegion</key><string>en</string>
  <key>LSApplicationCategoryType</key><string>public.app-category.games</string>
  <key>UIApplicationSceneManifest</key><dict>
    <key>UIApplicationSupportsMultipleScenes</key><false/>
    <key>UISceneConfigurations</key><dict><key>UIWindowSceneSessionRoleApplication</key><array><dict>
      <key>UISceneConfigurationName</key><string>Default</string>
      <key>UISceneDelegateClassName</key><string>SgSceneDelegate</string>
    </dict></array></dict>
  </dict>
  <key>ITSAppUsesNonExemptEncryption</key><false/>
${SDK === "catalyst" ? `  <key>CFBundleSupportedPlatforms</key>${arr(["MacOSX"])}
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>UIDeviceFamily</key>${arr([2, 6])}
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>LSUIElement</key><true/>` : `  <key>CFBundleSupportedPlatforms</key>${arr([SDK === "device" ? "iPhoneOS" : "iPhoneSimulator"])}
  <key>DTPlatformName</key><string>${SDK === "device" ? "iphoneos" : "iphonesimulator"}</string>
  ${sdkInfo ? `<key>DTPlatformVersion</key><string>${x(sdkInfo.version)}</string>
  <key>DTSDKName</key><string>${SDK === "device" ? "iphoneos" : "iphonesimulator"}${x(sdkInfo.version)}</string>` : ""}
  <key>MinimumOSVersion</key><string>16.0</string>
  <key>LSRequiresIPhoneOS</key><true/>
  <key>UIDeviceFamily</key>${arr([1, 2])}
  <key>UIRequiredDeviceCapabilities</key>${arr(["arm64", "metal"])}
  <key>NSLocalNetworkUsageDescription</key><string>Play with people on the same network.</string>
  <key>NSBonjourServices</key>${arr(["_sgpu._udp"])}
  <key>UILaunchScreen</key><dict>${launchColor ? `<key>UIColorName</key><string>${launchColor}</string>` : ""}</dict>
  <key>UIRequiresFullScreen</key><true/>
  <key>UIStatusBarHidden</key><true/>
  <key>UIApplicationSupportsIndirectInputEvents</key><true/>
  <key>UISupportedInterfaceOrientations</key>${arr(ORIENT)}
  <key>UISupportedInterfaceOrientations~ipad</key>${arr(ORIENT)}
${iconFiles.length ? `  <key>CFBundleIcons</key><dict><key>CFBundlePrimaryIcon</key><dict><key>CFBundleIconFiles</key>${arr(["AppIcon60x60"])}<key>CFBundleIconName</key><string>AppIcon</string></dict></dict>
  <key>CFBundleIcons~ipad</key><dict><key>CFBundlePrimaryIcon</key><dict><key>CFBundleIconFiles</key>${arr(["AppIcon60x60", "AppIcon76x76", "AppIcon83.5x83.5"])}<key>CFBundleIconName</key><string>AppIcon</string></dict></dict>` : ""}`}
</dict></plist>
`;
fs.writeFileSync(C.plist, plist);
fs.writeFileSync(path.join(SDK === "catalyst" ? path.join(APP, "Contents") : APP, "PkgInfo"), "APPL????");
{ const r = run("plutil", ["-lint", C.plist]); if (r.status !== 0) fail(`Info.plist is not valid: ${r.stdout}${r.stderr}`); }

// ---------------------------------------------------------------- 5. signing
step("sign", 0.92, SDK === "device" ? "signing for devices" : "signing (ad hoc)");
let signedAs = "adhoc";
if (SDK === "device") {
  const profile = opt("--profile", process.env.SGPU_IOS_PROFILE);
  let identity = opt("--identity", process.env.SGPU_IOS_IDENTITY);
  const team = opt("--team", process.env.SGPU_IOS_TEAM);
  if (!identity) {
    const ids = (run("security", ["find-identity", "-v", "-p", "codesigning"]).stdout || "").split("\n").map((l) => /"(.+)"/.exec(l)).filter(Boolean).map((m) => m[1]);
    identity = ids.find((i) => /Apple (Development|Distribution)|iPhone (Developer|Distribution)/.test(i) && (!team || i.includes(`(${team})`)));
    if (!identity) fail(`no code signing identity${team ? ` of team ${team}` : ""} in the keychain: sign in to your Apple account in Xcode (Settings > Accounts), or pass --identity`);
  }
  if (!profile || !fs.existsSync(profile)) fail("a device build needs --profile <file.mobileprovision> (or SGPU_IOS_PROFILE) for the bundle id " + BUNDLE_ID);
  fs.copyFileSync(profile, path.join(APP, "embedded.mobileprovision"));
  // the entitlements the profile grants (application-identifier, team, get-task-allow ...)
  const decoded = run("security", ["cms", "-D", "-i", profile]);
  if (decoded.status !== 0) fail(`can't read ${profile}: ${decoded.stderr}`);
  const profPlist = path.join(STAGE, "profile.plist"), ent = path.join(STAGE, "entitlements.plist");
  fs.writeFileSync(profPlist, decoded.stdout);
  const ex = run("/usr/libexec/PlistBuddy", ["-x", "-c", "Print :Entitlements", profPlist]);
  if (ex.status !== 0) fail("the provisioning profile has no Entitlements");
  fs.writeFileSync(ent, ex.stdout);
  const r = run("codesign", ["--force", "--sign", identity, "--entitlements", ent, "--timestamp=none", "--generate-entitlement-der", APP]);
  if (r.status !== 0) fail(`codesign failed: ${r.stderr}`);
  signedAs = identity;
} else {
  const r = run("codesign", ["--force", "--sign", "-", "--timestamp=none", APP]);
  if (r.status !== 0) fail(`codesign failed: ${r.stderr}`);
}
{ const r = run("codesign", ["--verify", "--deep", "--strict", APP]); if (r.status !== 0) fail(`the signature does not verify: ${r.stderr}`); }

// ---------------------------------------------------------------- 6. the result
const result = { event: "result", ok: true, target: "ios", sdk: SDK, name: NAME, out: APP, bundleId: BUNDLE_ID, executable: path.join(C.bin, SLUG),
  signed: signedAs, files: walk(APP).length, bytes: sizeOf(APP), gameBytes: macResult.result.gameBytes, cacheBytes: fs.existsSync(cache) ? sizeOf(cache) : 0,
  icons: iconFiles, orientation: orient, verified: macResult.result.verified, notes, ...(macResult.result.exportSet ? { exportSet: macResult.result.exportSet } : {}) };
step("done", 1, `${APP}: ${result.files} files, ${(result.bytes / 1048576).toFixed(1)} MB (${SDK}, ${signedAs === "adhoc" ? "ad hoc" : signedAs})`);
for (const n of notes) log(`note: ${n}`);
if (JSON_OUT) emit(result); else console.log("AGPU_PACKAGE " + JSON.stringify(result));
