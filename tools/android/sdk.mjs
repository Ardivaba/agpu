// Where the Android tools are: the SDK (build-tools, platforms, platform-tools, emulator), the NDK, Java, the debug
// keystore. Shared by tools/android/apk.mjs, run.mjs and export.mjs.
//
// The SDK is the first of $ANDROID_HOME, $ANDROID_SDK_ROOT, ~/Library/Android/sdk, ~/Android/Sdk that has what is asked
// for (Homebrew's android-commandlinetools sets ANDROID_HOME to a folder with only the command-line tools: the
// components live in ~/Library/Android/sdk on this kind of machine).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = os.homedir();
export const SDK_ROOTS = [...new Set([process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT, path.join(home, "Library", "Android", "sdk"),
  path.join(home, "Android", "Sdk")].filter(Boolean))];

const byVersion = (a, b) => {
  const x = a.split(/[.-]/).map(Number), y = b.split(/[.-]/).map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (y[i] || 0) - (x[i] || 0);
  return 0;
};
const versions = (dir, re = /^\d+(\.\d+)*$/) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((v) => re.test(v)).sort(byVersion) : []);

export class AndroidError extends Error {}

export function sdkRoot(need = "platform-tools") {
  const r = SDK_ROOTS.find((s) => fs.existsSync(path.join(s, need)));
  if (!r) throw new AndroidError(`no Android SDK with ${need} (looked in ${SDK_ROOTS.join(", ")}): install it with sdkmanager --sdk_root=~/Library/Android/sdk "${need === "platform-tools" ? "platform-tools" : need}"`);
  return r;
}

// the newest build-tools / platform of any SDK root
export function buildTools() {
  const all = SDK_ROOTS.flatMap((s) => versions(path.join(s, "build-tools")).map((v) => ({ s, v }))).sort((a, b) => byVersion(a.v, b.v));
  for (const { s, v } of all) {
    const d = path.join(s, "build-tools", v);
    if (["aapt2", "zipalign", "apksigner"].every((t) => fs.existsSync(path.join(d, t)))) return { dir: d, version: v, aapt2: path.join(d, "aapt2"), zipalign: path.join(d, "zipalign"), apksigner: path.join(d, "apksigner") };
  }
  throw new AndroidError('no Android build-tools with aapt2, zipalign and apksigner: sdkmanager --sdk_root=~/Library/Android/sdk "build-tools;35.0.0"');
}

export function platformJar(min = 28) {
  const all = SDK_ROOTS.flatMap((s) => versions(path.join(s, "platforms"), /^android-\d+$/).map((p) => ({ s, p, api: +p.slice(8) }))).sort((a, b) => b.api - a.api);
  for (const { s, p, api } of all) if (api >= min && fs.existsSync(path.join(s, "platforms", p, "android.jar"))) return { jar: path.join(s, "platforms", p, "android.jar"), api };
  throw new AndroidError('no Android platform (android.jar): sdkmanager --sdk_root=~/Library/Android/sdk "platforms;android-35"');
}

export function ndkRoot() {
  const roots = [process.env.ANDROID_NDK_HOME, process.env.ANDROID_NDK_ROOT].filter(Boolean);
  for (const s of SDK_ROOTS) roots.push(...versions(path.join(s, "ndk")).map((v) => path.join(s, "ndk", v)));
  const r = roots.find((d) => fs.existsSync(path.join(d, "toolchains", "llvm", "prebuilt")));
  if (!r) throw new AndroidError('no Android NDK: sdkmanager --sdk_root=~/Library/Android/sdk "ndk;30.0.16248370" (or set ANDROID_NDK_HOME)');
  return r;
}

export function adb() {
  for (const s of [path.join(home, "Library", "Android", "sdk"), ...SDK_ROOTS]) { const p = path.join(s, "platform-tools", "adb"); if (fs.existsSync(p)) return p; }
  const r = spawnSync("which", ["adb"], { encoding: "utf8" });
  if (r.status === 0 && r.stdout.trim()) return r.stdout.trim();
  throw new AndroidError('no adb: sdkmanager --sdk_root=~/Library/Android/sdk "platform-tools"');
}

export function emulator() {
  for (const s of SDK_ROOTS) { const p = path.join(s, "emulator", "emulator"); if (fs.existsSync(p)) return { bin: p, sdk: s }; }
  throw new AndroidError('no Android emulator: sdkmanager --sdk_root=~/Library/Android/sdk "emulator"');
}

// keytool: next to java, or $JAVA_HOME
export function keytool() {
  const java = spawnSync("which", ["java"], { encoding: "utf8" }).stdout.trim();
  const cands = [process.env.JAVA_HOME && path.join(process.env.JAVA_HOME, "bin", "keytool"), java && path.join(path.dirname(fs.realpathSync(java)), "keytool"),
    "/opt/homebrew/opt/openjdk@21/bin/keytool", "/opt/homebrew/opt/openjdk/bin/keytool", "/usr/bin/keytool"].filter(Boolean);
  for (const c of cands) if (fs.existsSync(c)) { const r = spawnSync(c, ["-help"], { encoding: "utf8" }); if (r.status === 0 || /Key and Certificate/.test(r.stdout + r.stderr)) return c; }
  throw new AndroidError("no keytool (a Java JDK): brew install openjdk@21, or set JAVA_HOME");
}

// The debug keystore: Android's usual ~/.android/debug.keystore (made here when missing, never inside the repository)
export function debugKeystore() {
  const ks = path.join(home, ".android", "debug.keystore");
  if (!fs.existsSync(ks)) {
    fs.mkdirSync(path.dirname(ks), { recursive: true });
    const r = spawnSync(keytool(), ["-genkeypair", "-v", "-keystore", ks, "-storepass", "android", "-alias", "androiddebugkey", "-keypass", "android",
      "-keyalg", "RSA", "-keysize", "2048", "-validity", "10000", "-dname", "CN=Android Debug,O=Android,C=US"], { encoding: "utf8" });
    if (r.status !== 0) throw new AndroidError(`could not create the debug keystore: ${r.stderr || r.stdout}`);
  }
  return { path: ks, storePass: "android", alias: "androiddebugkey", keyPass: "android" };
}
