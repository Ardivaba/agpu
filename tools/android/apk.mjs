// Packs the Android player and a game into an installable APK, without Gradle: a NativeActivity app with no Java code
// (android:hasCode="false"), linked with aapt2, the native libraries stored uncompressed and 16 KB page aligned,
// zipaligned and signed with apksigner (the debug keystore ~/.android/debug.keystore, made when missing; or --keystore).
//
//   node tools/android/apk.mjs --assets <dir> --out <file.apk> [--libs build/android] [--abi arm64-v8a,x86_64]
//                              [--name "My Game"] [--package game.agpu.mygame] [--version 1.0] [--version-code 1]
//                              [--orientation unspecified|landscape|portrait|sensorLandscape|sensorPortrait|fullSensor]
//                              [--icon square.png] [--release] [--keystore F --ks-pass P --key-alias A --key-pass P]
//
// <assets> holds what the player extracts (android/player/main.c): game/ (the project with its baked .sgpu/cache) and
// sgpu-shaders/physics/. The APK gets them under assets/, plus assets/sgpu-files.txt (the list: AAssetManager cannot
// list folders) and assets/sgpu-build.txt (a hash of the contents: a changed game is extracted again).
// Debug builds (the default) are debuggable (adb run-as works); --release is not, and needs a real --keystore (never in
// the repository; passwords as "env:VAR" / "file:PATH" keep them out of the process list).
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AndroidError, buildTools, debugKeystore, platformJar } from "./sdk.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(here, "..", "..");
export const MIN_SDK = 28;

const walk = (dir, rel = "") => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name), rel + e.name + "/") : [rel + e.name]));
const xml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

export function slugPackage(name) {
  const slug = String(name).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "game";
  return "game.agpu." + (/^[a-z]/.test(slug) ? slug : "g" + slug);
}

function run(cmd, args, what) {
  const r = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 1 << 26 });
  if (r.status !== 0) throw new AndroidError(`${what} failed (exit ${r.status}):\n${(r.stderr || "") + (r.stdout || "")}`.trim());
  return r;
}

export function manifest({ pkg, name, versionCode, versionName, orientation, debuggable, targetApi, icon }) {
  return `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="${xml(pkg)}"
    android:versionCode="${versionCode}" android:versionName="${xml(versionName)}">
  <uses-sdk android:minSdkVersion="${MIN_SDK}" android:targetSdkVersion="${targetApi}" />
  <!-- the runtime needs a Vulkan 1.3 driver (stores Play filters by it; adb install does not check it) -->
  <uses-feature android:name="android.hardware.vulkan.version" android:version="0x403000" android:required="true" />
  <uses-feature android:name="android.hardware.touchscreen" android:required="false" />
  <uses-feature android:name="android.hardware.gamepad" android:required="false" />
  <!-- multiplayer (src/net): UDP / WebRTC peers, the browser signalling a host serves, LAN discovery by broadcast -->
  <uses-permission android:name="android.permission.INTERNET" />
  <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />
  <uses-permission android:name="android.permission.ACCESS_WIFI_STATE" />
  <uses-permission android:name="android.permission.CHANGE_WIFI_MULTICAST_STATE" />
  <application android:label="${xml(name)}" android:hasCode="false" android:extractNativeLibs="false"
      android:isGame="true" android:appCategory="game"${icon ? ' android:icon="@mipmap/ic_launcher"' : ""}${debuggable ? ' android:debuggable="true"' : ""}>
    <activity android:name="android.app.NativeActivity" android:exported="true" android:launchMode="singleTask"
        android:theme="@style/SgpuTheme" android:screenOrientation="${xml(orientation)}"
        android:resizeableActivity="true"
        android:configChanges="orientation|screenSize|smallestScreenSize|screenLayout|keyboard|keyboardHidden|navigation|uiMode|density">
      <meta-data android:name="android.app.lib_name" android:value="sgpu-player" />
      <intent-filter>
        <action android:name="android.intent.action.MAIN" />
        <category android:name="android.intent.category.LAUNCHER" />
      </intent-filter>
    </activity>
  </application>
</manifest>
`;
}

// → { apk, package, bytes, abis }
export function buildApk(o) {
  const tools = buildTools();
  const platform = platformJar(MIN_SDK);
  const libsRoot = path.resolve(o.libs || path.join(REPO, "build", "android"));
  const abis = (o.abis && o.abis.length ? o.abis : ["arm64-v8a", "x86_64"]).filter((a) => fs.existsSync(path.join(libsRoot, a, "libsgpu-player.so")));
  if (!abis.length) throw new AndroidError(`no Android player in ${libsRoot}/<abi>/: build it with node build.mjs --android`);
  const assets = path.resolve(o.assets);
  if (!fs.existsSync(path.join(assets, "game"))) throw new AndroidError(`${assets}/game is missing`);
  const name = o.name || "A&GPU game";
  const pkg = o.package || slugPackage(name);
  if (!/^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/.test(pkg)) throw new AndroidError(`--package ${pkg}: not a valid application id (e.g. game.agpu.mygame)`);
  const out = path.resolve(o.out);
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "agpu-apk-"));
  try {
    // the asset list and the build stamp
    // aapt2 leaves out every file or folder whose name starts with "." (and folders starting with "_"): the game's
    // .sgpu/cache is the baked code, so such names are stored as "dot-<name>" (and "_x" folders as "us-x"), and the list
    // says where each one goes: "<asset path>\t<path>" when the two differ
    // A file ending in ".bc" anywhere in an APK is RenderScript bitcode to the package manager, which then allows only
    // 32-bit ABIs (INSTALL_FAILED_NO_MATCHING_ABIS): the runtime's BC-texture cache entries are stored as "<name>.bc.asset".
    const assetName = (f) => f.split("/").map((seg, i, all) => (seg.startsWith(".") ? "dot-" + seg.slice(1) : i < all.length - 1 && seg.startsWith("_") ? "us-" + seg.slice(1) : seg)).join("/")
      .replace(/\.bc$/i, ".bc.asset");
    const files = walk(assets).filter((f) => f !== "sgpu-files.txt" && f !== "sgpu-build.txt").sort();
    const h = crypto.createHash("sha256");
    for (const f of files) { h.update(f + "\0"); h.update(fs.readFileSync(path.join(assets, f))); }
    for (const a of abis) {
      h.update(fs.readFileSync(path.join(libsRoot, a, "libsgpu.so")));
      for (const extra of (o.extraLibs && o.extraLibs[a]) || []) h.update(fs.readFileSync(extra));
    }
    const build = h.digest("hex").slice(0, 16);
    const stagedAssets = path.join(work, "assets");
    for (const f of files) {
      const to = path.join(stagedAssets, assetName(f));
      fs.mkdirSync(path.dirname(to), { recursive: true });
      try { fs.linkSync(path.join(assets, f), to); } catch { fs.copyFileSync(path.join(assets, f), to); }
    }
    fs.writeFileSync(path.join(stagedAssets, "sgpu-files.txt"), files.map((f) => (assetName(f) === f ? f : assetName(f) + "\t" + f)).join("\n") + "\n");
    fs.writeFileSync(path.join(stagedAssets, "sgpu-build.txt"), build);

    // resources: the theme (full screen, drawing into a display cutout's short edges: the game gets the cutout as safe-area
    // insets) and the launcher icon (o.icon: a square PNG, scaled per density with sips)
    const res = path.join(work, "res");
    fs.mkdirSync(path.join(res, "values"), { recursive: true });
    fs.writeFileSync(path.join(res, "values", "styles.xml"), `<?xml version="1.0" encoding="utf-8"?>
<resources>
  <style name="SgpuTheme" parent="@android:style/Theme.NoTitleBar.Fullscreen">
    <item name="android:windowLayoutInDisplayCutoutMode">shortEdges</item>
    <item name="android:windowBackground">@android:color/black</item>
  </style>
</resources>
`);
    let icon = false;
    if (o.icon && fs.existsSync(o.icon)) {
      for (const [dpi, px] of [["mdpi", 48], ["hdpi", 72], ["xhdpi", 96], ["xxhdpi", 144], ["xxxhdpi", 192]]) {
        const dir = path.join(res, `mipmap-${dpi}`);
        fs.mkdirSync(dir, { recursive: true });
        const r = spawnSync("sips", ["-s", "format", "png", "-z", String(px), String(px), o.icon, "--out", path.join(dir, "ic_launcher.png")], { encoding: "utf8" });
        if (r.status !== 0) throw new AndroidError(`the icon ${o.icon} could not be scaled: ${r.stderr}`);
      }
      icon = true;
    }
    const flat = path.join(work, "res.zip");
    run(tools.aapt2, ["compile", "--dir", res, "-o", flat], "aapt2 compile");
    const man = path.join(work, "AndroidManifest.xml");
    fs.writeFileSync(man, manifest({ pkg, name, versionCode: +o.versionCode || 1, versionName: o.version || "1.0", orientation: o.orientation || "unspecified",
      debuggable: !o.release, targetApi: platform.api, icon }));
    const base = path.join(work, "base.apk");
    // assets go in compressed (AAssetManager streams them), except what is already compressed
    run(tools.aapt2, ["link", "--manifest", man, "-I", platform.jar, "-o", base, "-A", stagedAssets, flat, "--min-sdk-version", String(MIN_SDK),
      "--target-sdk-version", String(platform.api), "-0", "png", "-0", "ogg", "-0", "mp3", "-0", "ktx2"], "aapt2 link");
    // the libraries: stored (extractNativeLibs=false maps them straight from the APK)
    const libStage = path.join(work, "stage");
    for (const a of abis) {
      fs.mkdirSync(path.join(libStage, "lib", a), { recursive: true });
      for (const so of ["libsgpu.so", "libsgpu-player.so"]) fs.copyFileSync(path.join(libsRoot, a, so), path.join(libStage, "lib", a, so));
      // more libraries for this ABI (the game's CPU components: libsgcpu_<hash>.so)
      for (const extra of (o.extraLibs && o.extraLibs[a]) || []) fs.copyFileSync(extra, path.join(libStage, "lib", a, path.basename(extra)));
    }
    const r = spawnSync("zip", ["-0", "-r", "-q", base, "lib"], { cwd: libStage, encoding: "utf8" });
    if (r.status !== 0) throw new AndroidError(`zip failed: ${r.stderr}`);
    const aligned = path.join(work, "aligned.apk");
    run(tools.zipalign, ["-f", "-P", "16", "4", base, aligned], "zipalign");
    // release: a real keystore is required (a store refuses debug-signed apps); passwords as apksigner takes them:
    // "env:VAR" or "file:PATH" keep them off the command line, anything else is the password itself
    if (o.release && !o.keystore) throw new AndroidError("--release needs --keystore F --ks-pass P --key-alias A (a store does not take a debug-signed app)");
    if (o.keystore && (!fs.existsSync(o.keystore) || !o.ksPass || !o.keyAlias)) throw new AndroidError(`--keystore ${o.keystore}: needs an existing file, --ks-pass and --key-alias`);
    const secret = (v) => (/^(env|file|pass|stdin):/.test(v) ? v : "pass:" + v);
    const ks = o.keystore ? { path: o.keystore, storePass: o.ksPass, alias: o.keyAlias, keyPass: o.keyPass || o.ksPass } : debugKeystore();
    fs.mkdirSync(path.dirname(out), { recursive: true });
    run(tools.apksigner, ["sign", "--ks", ks.path, "--ks-pass", secret(ks.storePass), "--ks-key-alias", ks.alias, "--key-pass", secret(ks.keyPass),
      "--out", out, aligned], "apksigner sign");
    try { fs.rmSync(out + ".idsig", { force: true }); } catch { }
    return { apk: out, package: pkg, activity: "android.app.NativeActivity", bytes: fs.statSync(out).size, abis, build, files: files.length };
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------- CLI
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
  if (!opt("--assets") || !opt("--out")) { console.error("usage: node tools/android/apk.mjs --assets <dir> --out <file.apk> [--name N] [--package P] [--abi a,b] [--orientation O] [--release]"); process.exit(2); }
  try {
    const r = buildApk({ assets: opt("--assets"), out: opt("--out"), libs: opt("--libs"), abis: opt("--abi") ? opt("--abi").split(",") : null, name: opt("--name"),
      package: opt("--package"),
      // --extra-libs DIR: DIR/<abi>/*.so go in beside the runtime (the game's CPU components)
      extraLibs: opt("--extra-libs") ? Object.fromEntries(fs.readdirSync(opt("--extra-libs")).map((abi) => [abi, fs.readdirSync(path.join(opt("--extra-libs"), abi)).filter((f) => f.endsWith(".so")).map((f) => path.join(opt("--extra-libs"), abi, f))])) : null, version: opt("--version"), versionCode: opt("--version-code"), orientation: opt("--orientation"), release: argv.includes("--release"),
      icon: opt("--icon"),
      keystore: opt("--keystore"), ksPass: opt("--ks-pass"), keyAlias: opt("--key-alias"), keyPass: opt("--key-pass") });
    console.log(`${r.apk}: ${(r.bytes / 1048576).toFixed(1)} MB, ${r.package}, ${r.abis.join(" + ")}, ${r.files} game files`);
  } catch (e) { console.error("apk: " + (e.message || e)); process.exit(1); }
}
