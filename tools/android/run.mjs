// Installs an APK made by the Android export and runs it on a device, or on a headless emulator it starts itself.
//
//   node tools/android/run.mjs <file.apk> [--serial S] [--avd NAME] [--gpu host|swiftshader_indirect|auto]
//        [--args "--scene town --frames 600 ..."] [--screenshot out.png [--after SECONDS]] [--seconds N] [--stop-emulator]
//
// Device: --serial, else the one adb device attached, else a headless emulator (-no-window, -no-audio; --avd, default
// the first AVD) that it boots and leaves running for the next run unless --stop-emulator (an emulator this command
// started is stopped then, never one it found running). Then: adb install -r, am start (the player's extras: --args,
// see android/player/main.c), and the game's log (logcat tag "sgpu") as AGPU_EXPORT {"event":"log","line":...} lines
// until the game stops, --seconds pass, or SIGINT / SIGTERM (which also stops the game).
// --screenshot: after --after seconds (default 8), the screen (adb exec-out screencap -p) into that file.
// Errors: AGPU_EXPORT {"event":"error","message":...} and a non-zero exit (1 failed, 2 usage). The last line is a
// {"event":"result","ok":...,"serial","package","screenshot"?} line.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AndroidError, adb as findAdb, buildTools, emulator as findEmulator } from "./sdk.mjs";

const argv = process.argv.slice(2);
const VALUE = new Set(["--serial", "--avd", "--gpu", "--args", "--screenshot", "--after", "--seconds"]);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const positional = argv.filter((a, i) => !a.startsWith("--") && !VALUE.has(argv[i - 1]));
const emit = (o) => console.log("AGPU_EXPORT " + JSON.stringify(o));
const fail = (message, code = 1) => { emit({ event: "error", message }); emit({ event: "result", ok: false, error: message }); stopStarted(); process.exit(code); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let started = null;   // the emulator process this command started
function stopStarted() {
  if (!started || !argv.includes("--stop-emulator")) return;
  try { spawnSync(ADB, ["-s", started.serial, "emu", "kill"], { timeout: 10000 }); } catch { }
}

if (!positional[0]) fail("usage: node tools/android/run.mjs <file.apk> [--serial S] [--avd NAME] [--args ...] [--screenshot out.png]", 2);
const APK = path.resolve(positional[0]);
if (!fs.existsSync(APK)) fail(`${APK} does not exist`, 2);
let ADB;
try { ADB = findAdb(); } catch (e) { fail(e.message); }
const adb = (args, o = {}) => spawnSync(ADB, args, { encoding: "utf8", maxBuffer: 1 << 26, timeout: o.timeout || 120000, ...o });

// the package of the APK (aapt2 dump badging)
let PKG = null;
try {
  const r = spawnSync(buildTools().aapt2, ["dump", "packagename", APK], { encoding: "utf8" });
  PKG = r.status === 0 ? r.stdout.trim() : null;
} catch { }
if (!PKG) fail(`could not read the package name of ${APK}`);

function devices() {
  const r = adb(["devices"]);
  return (r.stdout || "").split("\n").slice(1).map((l) => l.trim().split(/\s+/)).filter((p) => p[1] === "device").map((p) => p[0]);
}

async function bootEmulator() {
  let emu;
  try { emu = findEmulator(); } catch (e) { fail(e.message); }
  const avds = spawnSync(emu.bin, ["-list-avds"], { encoding: "utf8" }).stdout.split("\n").map((s) => s.trim()).filter(Boolean);
  const avd = opt("--avd", avds[0]);
  if (!avd) fail('no device attached and no AVD: create one with avdmanager (docs/android.md), or plug in a phone with USB debugging');
  if (!avds.includes(avd)) fail(`no AVD named ${avd} (have: ${avds.join(", ") || "none"})`);
  const before = new Set(devices());
  const gpu = opt("--gpu", "auto");
  emit({ event: "log", line: `starting the emulator ${avd} (headless, -gpu ${gpu})` });
  const child = spawn(emu.bin, ["-avd", avd, "-no-window", "-no-audio", "-no-boot-anim", "-no-snapshot-save", "-gpu", gpu],
    { env: { ...process.env, ANDROID_SDK_ROOT: emu.sdk, ANDROID_HOME: emu.sdk }, stdio: "ignore", detached: true });
  child.unref();
  const t0 = Date.now();
  let serial = null;
  while (Date.now() - t0 < 180000) {
    await sleep(2000);
    if (child.exitCode !== null) fail(`the emulator exited (code ${child.exitCode})`);
    serial = serial || devices().find((d) => !before.has(d) && d.startsWith("emulator-"));
    if (serial && adb(["-s", serial, "shell", "getprop", "sys.boot_completed"], { timeout: 10000 }).stdout?.trim() === "1") {
      started = { serial, pid: child.pid };
      emit({ event: "log", line: `emulator ${serial} booted in ${((Date.now() - t0) / 1000).toFixed(0)} s` });
      return serial;
    }
  }
  fail("the emulator did not boot within 3 minutes");
}

const list = devices();
let SERIAL = opt("--serial");
if (SERIAL && !list.includes(SERIAL)) fail(`no device ${SERIAL} (attached: ${list.join(", ") || "none"})`);
if (!SERIAL) SERIAL = list.length === 1 ? list[0] : list.length > 1 ? fail(`several devices attached (${list.join(", ")}): pick one with --serial`) : await bootEmulator();
const on = (args, o) => adb(["-s", SERIAL, ...args], o);

emit({ event: "log", line: `installing ${path.basename(APK)} on ${SERIAL}` });
{
  const r = on(["install", "-r", "-t", APK], { timeout: 300000 });
  if (r.status !== 0 || !/Success/.test(r.stdout)) fail(`adb install failed: ${(r.stdout + r.stderr).trim()}`);
}
on(["shell", "am", "force-stop", PKG]);
on(["logcat", "-c"]);
const extras = opt("--args");
// the extras string goes through the device's shell: single quotes keep it one argument
const startArgs = ["shell", "am", "start", "-W", "-n", `${PKG}/android.app.NativeActivity`, ...(extras ? ["--es", "args", `'${extras.replace(/'/g, "'\\''")}'`] : [])];
{
  const r = on(startArgs);
  if (r.status !== 0 || /Error/.test(r.stdout)) fail(`am start failed: ${(r.stdout + r.stderr).trim()}`);
}
emit({ event: "log", line: `started ${PKG}` });

// the log, until the game process is gone
// only this game's process (other games' players log with the same tag); a crash's tombstone comes from crash_dump/DEBUG
let pid = "";
for (let i = 0; i < 20 && !pid; i++) { pid = on(["shell", "pidof", "-s", PKG], { timeout: 10000 }).stdout.trim(); if (!pid) await sleep(250); }
const logcat = spawn(ADB, ["-s", SERIAL, "logcat", "-v", "brief", ...(pid ? ["--pid", pid] : []), "-s", "sgpu:*", "AndroidRuntime:E", "DEBUG:*", "libc:F"]);
let buf = "";
let gameError = null, stoppedAt = 0;
logcat.stdout.on("data", (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, i).replace(/\r$/, "");
    buf = buf.slice(i + 1);
    if (!line.trim() || line.startsWith("-----")) continue;
    emit({ event: "log", line });
    if (/^E\/sgpu/.test(line) && !gameError) gameError = line.replace(/^E\/sgpu\s*\(\s*\d+\):\s*/, "");
    if (/A&GPU player stopped/.test(line)) stoppedAt = Date.now();   /* the activity finished (Android may keep the process) */
  }
});
const finish = (ok, extra = {}) => {
  logcat.kill();
  emit({ event: "result", ok, serial: SERIAL, package: PKG, ...extra, ...(gameError ? { gameError } : {}) });
  stopStarted();
  process.exit(ok ? 0 : 1);
};
const stop = () => { on(["shell", "am", "force-stop", PKG]); finish(true, { stopped: true }); };
process.on("SIGINT", stop);
process.on("SIGTERM", stop);

let shot = null;
if (opt("--screenshot")) {
  const out = path.resolve(opt("--screenshot"));
  setTimeout(() => {
    const r = spawnSync(ADB, ["-s", SERIAL, "exec-out", "screencap", "-p"], { maxBuffer: 1 << 28 });
    if (r.status === 0 && r.stdout.length > 100) { fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, r.stdout); shot = out; emit({ event: "log", line: `screenshot: ${out}` }); }
    else emit({ event: "error", message: "screencap failed" });
  }, (+opt("--after", "8") || 8) * 1000);
}
const t0 = Date.now();
const limit = +opt("--seconds", "0") || 0;
await sleep(3000);
for (;;) {
  await sleep(1000);
  const alive = on(["shell", "pidof", PKG], { timeout: 10000 }).stdout.trim();
  if (!alive || (stoppedAt && Date.now() - stoppedAt > 300)) { await sleep(500); finish(!gameError, { exited: true, ...(shot ? { screenshot: shot } : {}) }); }
  if (limit && Date.now() - t0 > limit * 1000) { if (opt("--screenshot") && !shot) continue; finish(!gameError, { ...(shot ? { screenshot: shot } : {}) }); }
}
