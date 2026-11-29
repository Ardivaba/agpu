// Runs an iOS app made by tools/ios/package.mjs: on an iOS simulator booted headless (no Simulator.app window), or a
// Mac Catalyst build on this Mac. Streams the app's output, can take a screenshot, reports as JSON lines.
//
//   node tools/ios/run.mjs <App.app> [--udid U | --device "iPhone 16 Pro"] [--screenshot out.png] [--seconds N]
//                          [--background-at S] [--keep-booted] [-- app arguments...]
//
//   simulator   xcrun simctl: picks --udid, else the device named --device, else a booted iPhone, else the newest
//               iPhone of the newest iOS runtime; boots it when needed (headless), installs, launches with
//               its stdout / stderr through files and streams them. --screenshot: `simctl io screenshot` after --seconds (default
//               5) or when the app prints its SGPU_RESULT. --background-at S: at S seconds the app goes to the background
//               (Settings is opened) and comes back 2 s later (lifecycle check). At the end the app is terminated and
//               a simulator this script booted is shut down (--keep-booted leaves it).
//   catalyst    the executable inside the bundle runs here; --screenshot is the engine's own (--screenshot to the app).
//
// SGPU_* environment variables are passed on to the app (both kinds).
// App arguments after "--" go to the player (--scene NAME, --orientation landscape, --quit-after N, --log-fps ...).
// App files written with relative paths (--dump-components d.json, --screenshot s.png) land in <container>/Documents:
// the result's "container" names the app's data folder.
// Output: "AGPU_EXPORT {json}" lines: {"event":"log","message"} for each line the app prints, progress lines, then
// {"event":"result","ok":true,"udid","device","runtime","bundleId","pid","screenshot","seconds"} or ok:false with "error".
// Without --seconds / SGPU_RESULT the app runs until SIGINT / SIGTERM. Exit 0 / 1 / 2 (usage).
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";

const all = process.argv.slice(2);
const dd = all.indexOf("--");
const argv = dd >= 0 ? all.slice(0, dd) : all;
const appArgs = dd >= 0 ? all.slice(dd + 1) : [];
const VALUE = new Set(["--udid", "--device", "--screenshot", "--seconds", "--background-at"]);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const positional = argv.filter((a, i) => !a.startsWith("--") && !VALUE.has(argv[i - 1]));
const emit = (o) => console.log("AGPU_EXPORT " + JSON.stringify(o));
let stepNow = "start";
const progress = (step, message) => { stepNow = step; emit({ event: "progress", step, message }); };
const fail = (error, code = 1) => { emit({ event: "result", ok: false, target: "ios", step: stepNow, error }); cleanup(); process.exit(code); };
const run = (cmd, args, o = {}) => spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 1 << 26, ...o });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let bootedByUs = null, child = null, udid = null, bundleId = null;
function cleanup() {
  if (child && child.exitCode === null) { try { child.kill("SIGTERM"); } catch { } }
  if (udid && bundleId) run("xcrun", ["simctl", "terminate", udid, bundleId]);
  if (bootedByUs && !argv.includes("--keep-booted")) run("xcrun", ["simctl", "shutdown", bootedByUs]);
  bootedByUs = null;
}

if (!positional[0]) { emit({ event: "result", ok: false, target: "ios", step: "start", error: "usage: node tools/ios/run.mjs <App.app> [--udid U | --device NAME] [--screenshot out.png] [--seconds N] [-- app args]" }); process.exit(2); }
const APP = path.resolve(positional[0]);
if (!fs.existsSync(APP)) fail(`${APP} does not exist`, 2);
const SECONDS = opt("--seconds") ? +opt("--seconds") : null;
const SHOT = opt("--screenshot") ? path.resolve(opt("--screenshot")) : null;
const catalyst = fs.existsSync(path.join(APP, "Contents", "Info.plist"));
const plist = catalyst ? path.join(APP, "Contents", "Info.plist") : path.join(APP, "Info.plist");
const read = (key) => (run("plutil", ["-extract", key, "raw", "-o", "-", plist]).stdout || "").trim();
bundleId = read("CFBundleIdentifier");
if (!bundleId) fail(`${plist}: no CFBundleIdentifier`);
const t0 = Date.now();
let finished = false, lastResult = null;
const onLine = (l) => {
  if (!l.trim()) return;
  emit({ event: "log", message: l });
  if (/^SGPU_RESULT /.test(l)) { try { lastResult = JSON.parse(l.slice(12)); } catch { } finished = true; }
};
process.on("SIGINT", () => { cleanup(); process.exit(0); });
process.on("SIGTERM", () => { cleanup(); process.exit(0); });

if (catalyst) {
  // ---------------------------------------------------------------- Mac Catalyst: run the executable here
  const exe = path.join(APP, "Contents", "MacOS", read("CFBundleExecutable"));
  progress("launch", `${exe} (Mac Catalyst)`);
  // the engine's own picture: before --quit-after when there is one, else after --seconds' worth of frames
  const qa = appArgs.indexOf("--quit-after") >= 0 ? +appArgs[appArgs.indexOf("--quit-after") + 1] : 0;
  const shotFrame = qa > 2 ? qa - 1 : Math.max(2, Math.round((SECONDS || 3) * 60));
  const args = [...appArgs, ...(SHOT && !appArgs.includes("--screenshot") ? ["--screenshot", SHOT, "--frames", String(shotFrame)] : [])];
  // `open -g`: launched without being brought to the front (the bundle is an agent app, LSUIElement): nobody's typing
  // lands in it. Its output comes back through two files.
  const outFile = path.join(path.dirname(APP), `.${path.basename(APP)}.out`), errFile = outFile.replace(/\.out$/, ".err");
  for (const f of [outFile, errFile]) fs.writeFileSync(f, "");
  child = spawn("open", ["-g", "-n", "-W", "--stdout", outFile, "--stderr", errFile, "--env", `SGPU_AUDIO_SILENT=${process.env.SGPU_AUDIO_SILENT ?? "1"}`,
    ...Object.entries(process.env).filter(([k]) => /^SGPU_/.test(k) && k !== "SGPU_AUDIO_SILENT").flatMap(([k, v]) => ["--env", `${k}=${v}`]), APP, "--args", ...args], { stdio: "ignore" });
  const tails = [outFile, errFile].map((f) => { let at = 0, rest = ""; return () => { const b = fs.readFileSync(f); if (b.length > at) { const t = rest + b.subarray(at).toString("utf8"); at = b.length; const ls = t.split("\n"); rest = ls.pop(); ls.forEach(onLine); } }; });
  const poll = setInterval(() => tails.forEach((t) => t()), 200);
  child.on("close", () => { clearInterval(poll); tails.forEach((t) => t()); for (const f of [outFile, errFile]) fs.rmSync(f, { force: true }); });
  // the app is open's child's sibling, not its child: stop it by its executable path
  const stopApp = () => { run("pkill", ["-TERM", "-f", exe]); try { child.kill("SIGTERM"); } catch { } };
  process.removeAllListeners("SIGINT"); process.removeAllListeners("SIGTERM");
  process.on("SIGINT", () => { stopApp(); process.exit(0); });
  process.on("SIGTERM", () => { stopApp(); process.exit(0); });
  const timer = SECONDS ? setTimeout(stopApp, SECONDS * 1000) : null;
  const code = await new Promise((r) => child.on("close", r));
  if (timer) clearTimeout(timer);
  const shotOk = SHOT && fs.existsSync(SHOT);
  emit({ event: "result", ok: (code === 0 || code === null || code === 143) && (!SHOT || shotOk), target: "ios", sdk: "catalyst", bundleId, pid: child.pid, exit: code,
    screenshot: shotOk ? SHOT : null, seconds: (Date.now() - t0) / 1000, ...(lastResult ? { stats: lastResult } : {}) });
  process.exit(shotOk || !SHOT ? 0 : 1);
}

// ---------------------------------------------------------------- the simulator
progress("simulator", "finding a simulator");
if (!process.env.DEVELOPER_DIR && fs.existsSync("/Applications/Xcode.app/Contents/Developer") && run("xcrun", ["simctl", "help"]).status !== 0)
  process.env.DEVELOPER_DIR = "/Applications/Xcode.app/Contents/Developer";   // xcode-select still on the Command Line Tools
{
  const r = run("xcrun", ["simctl", "help"]);
  if (/license/i.test(r.stderr || "")) fail("Xcode's license is not accepted yet: run `sudo xcodebuild -license accept` once");
  if (r.status !== 0) fail(`Xcode is not installed: xcrun simctl is missing (xcode-select -p says ${(run("xcode-select", ["-p"]).stdout || "").trim() || "nothing"}). Install Xcode, then sudo xcode-select -s /Applications/Xcode.app.`);
}
const list = JSON.parse(run("xcrun", ["simctl", "list", "-j", "devices", "available"]).stdout || "{}").devices || {};
const devices = Object.entries(list).flatMap(([rt, ds]) => ds.map((d) => ({ ...d, runtime: rt })));
const iosVersion = (rt) => { const m = /iOS-(\d+)-(\d+)/.exec(rt); return m ? +m[1] * 100 + +m[2] : -1; };
let dev = null;
if (opt("--udid")) dev = devices.find((d) => d.udid === opt("--udid"));
else if (opt("--device")) dev = devices.filter((d) => d.name === opt("--device")).sort((a, b) => iosVersion(b.runtime) - iosVersion(a.runtime))[0];
else dev = devices.find((d) => d.state === "Booted" && /iPhone/.test(d.name))
  || devices.filter((d) => /iPhone/.test(d.name) && iosVersion(d.runtime) > 0).sort((a, b) => iosVersion(b.runtime) - iosVersion(a.runtime) || /Pro/.test(b.name) - /Pro/.test(a.name))[0];
if (!dev) fail(`no simulator ${opt("--udid") || opt("--device") || "iPhone"} (xcrun simctl list devices; Xcode > Settings > Components installs iOS runtimes)`);
udid = dev.udid;
const runtime = dev.runtime.replace(/^com\.apple\.CoreSimulator\.SimRuntime\./, "");
if (dev.state !== "Booted") {
  progress("boot", `booting ${dev.name} (${runtime}) headless`);
  const r = run("xcrun", ["simctl", "boot", udid]);
  if (r.status !== 0 && !/current state: Booted/.test(r.stderr)) fail(`simctl boot: ${r.stderr.trim()}`);
  bootedByUs = udid;
  const b = run("xcrun", ["simctl", "bootstatus", udid, "-b"], { timeout: 300000 });
  if (b.status !== 0) fail(`the simulator did not finish booting: ${(b.stderr || "").trim()}`);
}
progress("install", `installing ${bundleId} on ${dev.name}`);
{ const r = run("xcrun", ["simctl", "install", udid, APP]); if (r.status !== 0) fail(`simctl install: ${r.stderr.trim()}`); }
progress("launch", `launching ${bundleId}`);
// the app's stdout / stderr go to two files on this Mac (simctl launch --stdout/--stderr), followed here; simctl
// itself prints "<bundle id>: <pid>" and returns
// (inside the app's data container: the simulator writes there, not to any folder of this Mac)
const container = (run("xcrun", ["simctl", "get_app_container", udid, bundleId, "data"]).stdout || "").trim();
if (!container) fail(`simctl get_app_container ${bundleId}: not installed?`);
fs.mkdirSync(path.join(container, "tmp"), { recursive: true });
const outFile = path.join(container, "tmp", "sgpu-run.out"), errFile = path.join(container, "tmp", "sgpu-run.err");
for (const f of [outFile, errFile]) fs.writeFileSync(f, "");
// SGPU_* variables reach the app (simctl passes SIMCTL_CHILD_<name> on as <name>)
for (const [k, v] of Object.entries(process.env)) if (/^SGPU_/.test(k)) process.env["SIMCTL_CHILD_" + k] = v;
child = spawn("xcrun", ["simctl", "launch", "--terminate-running-process", `--stdout=${outFile}`, `--stderr=${errFile}`, udid, bundleId, ...appArgs], { stdio: ["ignore", "pipe", "pipe"] });
let pid = null;
const onSimLine = (l) => { const m = /^[\w.-]+: (\d+)$/.exec(l.trim()); if (!pid && m) { pid = +m[1]; return; } if (l.trim()) emit({ event: "log", message: l }); };
readline.createInterface({ input: child.stdout }).on("line", onSimLine);
readline.createInterface({ input: child.stderr }).on("line", onSimLine);
const tails = [outFile, errFile].map((f) => { let at = 0, rest = ""; return () => { let b; try { b = fs.readFileSync(f); } catch { return; } if (b.length > at) { const t = rest + b.subarray(at).toString("utf8"); at = b.length; const ls = t.split("\n"); rest = ls.pop(); ls.forEach((l) => onLine(l.replace(/\r$/, ""))); } }; });
const poll = setInterval(() => tails.forEach((t) => t()), 200);
const appAlive = () => pid && run("xcrun", ["simctl", "spawn", udid, "launchctl", "list"]).stdout.includes(bundleId);
let exited = false, lastCheck = 0;

const bgAt = opt("--background-at") ? +opt("--background-at") : null;
let bgDone = false;
const until = SECONDS ?? (SHOT ? 5 : null);
for (;;) {
  await sleep(250);
  const s = (Date.now() - t0) / 1000;
  if (bgAt !== null && !bgDone && s >= bgAt) {
    bgDone = true;
    progress("lifecycle", "to the background (Settings opens), back in 2 s");
    run("xcrun", ["simctl", "launch", udid, "com.apple.Preferences"]);
    await sleep(2000);
    run("xcrun", ["simctl", "launch", udid, bundleId]);   // brings the running app back to the foreground
  }
  if (pid && s - lastCheck > 2) { lastCheck = s; if (!appAlive()) exited = true; }   // the app ended (or crashed)
  if (finished || exited || (until !== null && s >= until)) break;
}
let shot = null;
if (SHOT) {
  progress("screenshot", SHOT);
  fs.mkdirSync(path.dirname(SHOT), { recursive: true });
  const r = run("xcrun", ["simctl", "io", udid, "screenshot", "--type=png", SHOT]);
  if (r.status === 0 && fs.existsSync(SHOT)) shot = SHOT; else emit({ event: "log", message: `screenshot failed: ${r.stderr.trim()}` });
}
const died = exited && !finished;   // ended without its SGPU_RESULT: a crash, or the system ended it
const result = { event: "result", container, ok: (!SHOT || !!shot) && !died, ...(died ? { error: "the app ended on its own (a crash? see the log lines and ~/Library/Logs/DiagnosticReports)" } : {}), target: "ios", sdk: "simulator", udid, device: dev.name, runtime, bundleId, pid, screenshot: shot,
  seconds: (Date.now() - t0) / 1000, ...(lastResult ? { stats: lastResult } : {}) };
if (until === null && !finished && !exited) {
  emit({ event: "log", message: "running; Ctrl-C stops" });
  while (appAlive()) await sleep(2000);
}
tails.forEach((t) => t());
clearInterval(poll);
for (const f of [outFile, errFile]) fs.rmSync(f, { force: true });
cleanup();
emit(result);
process.exit(result.ok ? 0 : 1);
