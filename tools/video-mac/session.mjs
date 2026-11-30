// Films one real cross-platform multiplayer session: the A&GPU editor hosts (Game view, Multiplayer chip), and a macOS
// player, headless Chrome on the web export, an Android emulator and an iOS simulator join the same room. Every view is
// recorded on its own machine-side recorder at the same time; wall-clock start times go to <take>/clock.json so the
// views can be lined up (then refined on a visual event).
//
//   node tools/video-mac/session.mjs --work ~/Desktop/vidwork/xplat --take take1 [--port 27015] [--seconds 150]
//        [--only editor,mac,web,android,ios] [--sim-at S --sim-target android --sim-preset "Bad mobile"]
//        [--leave ios --leave-at S] [--dry]
//
// Needs `node tools/video-mac/roles.mjs` first (role copies + builds). Never makes a sound: every player runs with the
// null audio backend (the macOS player's headless recording still renders the mix into its .mp4), Chrome --mute-audio,
// the emulator -no-audio, the simulator's app is launched with SGPU_AUDIO_BACKEND=null. The emulator and the simulator
// are booted only for the take (headless: no windows) and shut down at the end; only processes started here are
// stopped. The whole take holds every build slot (editor-rs/tools/slot --exclusive): the caller wraps it, see below.
//
//   editor-rs/tools/slot --exclusive perl -e 'alarm 900; exec @ARGV' node tools/video-mac/session.mjs ...
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { createInterface } from "node:readline";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const AGPU = path.resolve(HERE, "../..");
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(n); return i < 0 ? d : argv[i + 1]; };
const tilde = p => p.replace(/^~(?=$|\/)/, os.homedir());
const WORK = path.resolve(tilde(opt("--work", "~/Desktop/vidwork/xplat")));
const TAKE = path.join(WORK, "takes", opt("--take", "take1"));
const PORT = +opt("--port", "27015");
const SECONDS = +opt("--seconds", "150");
const ONLY = new Set(opt("--only", "editor,mac,web,android,ios").split(","));
const AVD = opt("--avd", "Medium_Phone_API_35");
const SIM_UDID = opt("--udid", "B0244198-39B4-4DF3-B20B-1696F9EF7B4A");   // "iPhone 17": not the iPhone 15 others use
const EMU_PORT = +opt("--emu-port", "5580"), SERIAL = `emulator-${EMU_PORT}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
fs.mkdirSync(TAKE, { recursive: true });
const logFile = fs.openSync(path.join(TAKE, "session.log"), "a");
const T0 = Date.now();
const log = (...a) => { const s = `[${((Date.now() - T0) / 1000).toFixed(1).padStart(6)}] ${a.join(" ")}`; console.log(s); fs.writeSync(logFile, s + "\n"); };
const clock = {};
const mark = (name, extra = {}) => { clock[name] = { ms: Date.now(), t: (Date.now() - T0) / 1000, ...extra }; fs.writeFileSync(path.join(TAKE, "clock.json"), JSON.stringify(clock, null, 1)); log("mark", name); };
const quietEnv = { ...process.env, SGPU_AUDIO_BACKEND: "null", SGPU_AUDIO_SILENT: "1", SGPU_NET_DEBUG: "1", SGPU_ROLLBACK_REPORT: "1" };
// replay mode (tools/video-mac/replay.mjs): the devices play the host's input log offline as a seat, no host
// --light: the live proof run: small pictures, no recordings but the device screens' if --record-devices
const LIGHT = argv.includes("--light"), REC_DEVICES = !LIGHT || argv.includes("--record-devices");
const REPLAY = opt("--replay", null), REPLAY_SEAT = opt("--replay-seat", "1");

// ---- the processes this take owns (stopped at the end, nothing else)
const owned = [];
function own(name, child, outFile) {
	owned.push({ name, child });
	// every line gets the wall clock of when it ARRIVED here (a player that buffers its stdout shows up late)
	if (outFile) {
		const f = fs.createWriteStream(outFile);
		for (const s of [child.stdout, child.stderr]) if (s) createInterface({ input: s }).on("line", l => f.write(`${new Date().toISOString().slice(11, 23)} ${l}\n`));
	}
	child.on("exit", code => log(`${name} exited ${code}`));
	child.on("error", e => log(`${name} failed: ${e.message}`));
	return child;
}
let emulatorStarted = false, simBooted = false;
async function cleanup() {
	for (const { name, child } of owned.reverse()) if (child.exitCode === null && child.signalCode === null) { log("stopping", name); try { child.kill("SIGINT"); } catch { } }
	await sleep(3000);
	for (const { child } of owned) if (child.exitCode === null && child.signalCode === null) { try { child.kill("SIGKILL"); } catch { } }
	// the editor's export.serve child outlives the editor: stop the one serving this work folder's export
	spawnSync("pkill", ["-f", `serve.mjs ${path.join(WORK, "builds", "web")}`]);
	if (emulatorStarted) { clockPair("clock-pair-end"); spawnSync(adbBin(), ["-s", SERIAL, "emu", "kill"], { timeout: 20000 }); log("emulator stopped"); }
	if (simBooted) { spawnSync("xcrun", ["simctl", "shutdown", SIM_UDID]); log("simulator shut down"); }
	fs.writeFileSync(path.join(TAKE, "clock.json"), JSON.stringify(clock, null, 1));
}
process.on("SIGINT", async () => { await cleanup(); process.exit(130); });
process.on("SIGTERM", async () => { await cleanup(); process.exit(143); });

// ---- addresses: the room code is the host's LAN IPv4 + port (web/js/net.js joinCode), the same on every device
function lanIp() {
	for (const [name, list] of Object.entries(os.networkInterfaces()).sort(([a], [b]) => (a === "en0" ? -1 : b === "en0" ? 1 : 0)))
		for (const a of list || []) if (a.family === "IPv4" && !a.internal && /^en/.test(name)) return a.address;
	return "127.0.0.1";
}
const SDK = await import(pathToFileURL(path.join(AGPU, "tools/android/sdk.mjs")).href);
const { joinCode } = await import(pathToFileURL(path.join(AGPU, "web/js/net.js")).href).catch(() => ({ joinCode: null }));
const IP = opt("--ip", lanIp());
const CODE = joinCode ? joinCode(IP, PORT) : `${IP}:${PORT}`;
log(`host ${IP}:${PORT} room code ${CODE}`);
fs.writeFileSync(path.join(TAKE, "room.json"), JSON.stringify({ ip: IP, port: PORT, code: CODE }));

// ---- Android / iOS helpers
let ADB = null;
function adbBin() {
	return ADB ??= SDK.adb();
}
const adb = (...a) => spawnSync(adbBin(), ["-s", SERIAL, ...a], { encoding: "utf8", timeout: 120000 });
// host/guest clock pair (logcat is on the guest's clock): the guest's time was read between beforeMs and afterMs
function clockPair(name) {
	const beforeMs = Date.now(), guest = (spawnSync(adbBin(), ["-s", SERIAL, "shell", "date", "+%s.%N"], { encoding: "utf8", timeout: 15000 }).stdout || "").trim();
	mark(name, { beforeMs, afterMs: Date.now(), guest: guest || null });
}
async function bootEmulator() {
	const { bin: emuBin, sdk } = SDK.emulator();
	const devs = spawnSync(adbBin(), ["devices"], { encoding: "utf8" }).stdout;
	if (devs.includes(SERIAL)) throw new Error(`${SERIAL} is already running (not ours): pick another --emu-port`);
	const emu = spawn(emuBin, ["-avd", AVD, "-port", String(EMU_PORT), "-no-window", "-no-audio", "-no-boot-anim", "-no-snapshot-save", "-gpu", "host", "-read-only"], { env: { ...process.env, ANDROID_SDK_ROOT: sdk, ANDROID_HOME: sdk }, stdio: ["ignore", "pipe", "pipe"] });
	own("emulator", emu, path.join(TAKE, "emulator.log"));
	emulatorStarted = true;
	for (let i = 0; i < 240; i++) {
		const r = adb("shell", "getprop", "sys.boot_completed");
		if ((r.stdout || "").trim() === "1") { log("emulator booted"); return; }
		await sleep(1000);
	}
	throw new Error("emulator did not boot in 4 minutes");
}
async function bootSim() {
	const state = spawnSync("xcrun", ["simctl", "list", "devices"], { encoding: "utf8" }).stdout.split("\n").find(l => l.includes(SIM_UDID)) || "";
	if (/Booted/.test(state)) throw new Error(`simulator ${SIM_UDID} is already booted (not ours)`);
	const r = spawnSync("xcrun", ["simctl", "boot", SIM_UDID], { encoding: "utf8" });
	if (r.status) throw new Error("simctl boot: " + r.stderr);
	simBooted = true;
	spawnSync("xcrun", ["simctl", "bootstatus", SIM_UDID], { timeout: 240000 });
	log("simulator booted");
}

// ---- the take
const builds = path.join(WORK, "builds"), roles = path.join(WORK, "roles");
const dry = argv.includes("--dry");
// what was run: proof.mjs proves nothing about a take without it
const sha = f => { try { return createHash("sha1").update(fs.readFileSync(f)).digest("hex").slice(0, 12); } catch { return null; } };
fs.writeFileSync(path.join(TAKE, "build.json"), JSON.stringify({
	when: new Date().toISOString(), command: process.argv.slice(1).join(" "),
	libsgpu: sha(path.join(AGPU, "build/libsgpu.dylib")), player: sha(path.join(AGPU, "build/sgpu-player")), editor: sha(path.join(AGPU, "editor-rs/target/debug/agpu-editor")),
	web: sha(path.join(builds, "web/sgpu.wasm")), apk: sha(path.join(builds, "android/Office Blast.apk")), ios: sha(path.join(builds, "ios/Office Blast.app/office-blast")),
	engine: spawnSync("git", ["-C", AGPU, "rev-parse", "--short", "HEAD"], { encoding: "utf8" }).stdout.trim(), roles: fs.existsSync(path.join(roles, "SOURCE.txt")) ? fs.readFileSync(path.join(roles, "SOURCE.txt"), "utf8").trim() : null }, null, 1));
try {
	// 1. devices first (slow), installed and ready before the host exists
	if (ONLY.has("android")) {
		await bootEmulator();
		const apk = fs.readdirSync(path.join(builds, "android")).find(f => f.endsWith(".apk"));
		const r = adb("install", "-r", path.join(builds, "android", apk));
		log("android install:", (r.stdout || r.stderr).trim().split("\n").pop());
		adb("shell", "cmd", "overlay", "enable", "com.android.internal.systemui.navbar.gestural");
		adb("shell", "settings", "put", "global", "policy_control", "immersive.full=*");
	}
	if (ONLY.has("ios")) {
		await bootSim();
		const app = path.join(builds, "ios", fs.readdirSync(path.join(builds, "ios")).find(f => f.endsWith(".app")));
		const r = spawnSync("xcrun", ["simctl", "install", SIM_UDID, app], { encoding: "utf8" });
		log("ios install:", r.status === 0 ? "ok" : r.stderr);
		// a clean status bar, as in marketing shots
		spawnSync("xcrun", ["simctl", "status_bar", SIM_UDID, "override", "--time", "9:41", "--batteryState", "charged", "--batteryLevel", "100", "--cellularBars", "4", "--wifiBars", "3"]);
	}
	// warm the shader caches: one launch without joining, then stopped (a cold first load spends 10-60 s creating pipelines)
	const warm = +opt("--warm", "45");
	if (warm > 0 && (ONLY.has("android") || ONLY.has("ios"))) {
		if (ONLY.has("android")) {
			own("android-warm-log", spawn(adbBin(), ["-s", SERIAL, "logcat", "-s", "sgpu:*", "AndroidRuntime:E", "DEBUG:*", "libc:*"], { stdio: ["ignore", "pipe", "pipe"] }), path.join(TAKE, "warm-android-logcat.txt"));
			adb("shell", "am", "start", "-n", "game.agpu.officeblast/android.app.NativeActivity", "--es", "args", "'--env SGPU_AUDIO_BACKEND=null'");
		}
		if (ONLY.has("ios")) spawnSync("xcrun", ["simctl", "launch", SIM_UDID, "game.agpu.officeblast"], { env: { ...process.env, SIMCTL_CHILD_SGPU_AUDIO_BACKEND: "null", SIMCTL_CHILD_SGPU_AUDIO_SILENT: "1" } });
		log(`warming the devices' shader caches for ${warm} s`);
		await sleep(warm * 1000);
		if (ONLY.has("android")) { spawnSync(adbBin(), ["-s", SERIAL, "exec-out", "screencap", "-p"], { timeout: 20000, stdio: ["ignore", fs.openSync(path.join(TAKE, "warm-android.png"), "w"), "ignore"] }); adb("shell", "am", "force-stop", "game.agpu.officeblast"); }
		if (ONLY.has("ios")) { spawnSync("xcrun", ["simctl", "io", SIM_UDID, "screenshot", path.join(TAKE, "warm-ios.png")], { timeout: 20000 }); spawnSync("xcrun", ["simctl", "terminate", SIM_UDID, "game.agpu.officeblast"]); }
	}
	if (LIGHT && emulatorStarted) { const emu = owned.find(o => o.name === "emulator"); if (emu) { spawnSync("renice", ["+10", "-p", String(emu.child.pid)]); for (const c of spawnSync("pgrep", ["-P", String(emu.child.pid)], { encoding: "utf8" }).stdout.split("\n").filter(Boolean)) spawnSync("renice", ["+10", "-p", c]); log("emulator reniced +10"); } }
	if (dry) throw new Error("dry run: devices ready, stopping");

	// 2. the editor hosts. Its script: Game view in game mode, the built-in recorder on, the session started.
	const E = { open: 0.5, game: 22, record: 24, start: 27 };
	const simAt = opt("--sim-at", null), simTarget = opt("--sim-target", "android"), simPreset = opt("--sim-preset", "Bad-mobile");
	const recDir = path.join(TAKE, "editor");
	fs.mkdirSync(recDir, { recursive: true });
	if (ONLY.has("editor")) {
		const steps = [
			`${E.game}:command:scene.mode game`,
			// the film layout: the bottom dock (assets, libraries, animation, export) closed so the Game view is tall
			...(opt("--editor-layout", "film") === "film" ? ["assets", "libraries", "animation", "export"].map((v, i) => `${E.game + 0.2 + i * 0.2}:command:view.close.editor/${v}`) : []),
			...(argv.includes("--no-editor-record") || LIGHT ? [] : [`${E.record}:command:editor.record`]),
			`${E.start - 1}:command:export.serve lan ${path.join(builds, "web")}`,
			`${E.start - 0.5}:command:net.clients 0`,
			`${E.start}:command:net.start`,
			`${E.start + 3}:command:net.report`,
		];
		for (let t = E.start + 10; t < E.start + SECONDS; t += 10) steps.push(`${t}:command:net.report`);
		if (simAt) steps.push(`${E.start + +simAt}:command:net.sim ${simTarget} ${simPreset}`, `${E.start + +simAt + 1}:command:net.report`);
		const end = E.start + SECONDS;
		if (!argv.includes("--no-editor-record") && !LIGHT) steps.push(`${end}:command:editor.record`);
		steps.push(`${end + 6}:quit`);
		const env = { ...quietEnv, AGPU_DATA_DIR: path.join(TAKE, "editor-user"), AGPU_LAYOUT_FILE: path.join(TAKE, "editor-layout.json"), AGPU_ASSETS_FILE: path.join(TAKE, "editor-assets.json"), AGPU_CONSOLE_STDERR: "1", AGPU_RECORD_DIR: recDir, SGPU_ROLLBACK_LOG: path.join(TAKE, "host-rollback.log") };
		fs.mkdirSync(env.AGPU_DATA_DIR, { recursive: true });
		const ed = spawn(path.join(AGPU, "editor-rs/target/debug/agpu-editor"), [path.join(roles, "host"), "--background", "--writable", "--size", opt("--editor-size", "1600x900"), "--script", steps.join(";")], { env, stdio: ["ignore", "pipe", "pipe"] });
		own("editor", ed, path.join(TAKE, "editor.log"));
		mark("editor-launch", { script: E });
		clock.editor_record_at = E.record; clock.editor_start_at = E.start;
	}
	// --player-host: a headless macOS player hosts instead of the editor (when the editor can't be filmed unattended)
	const startPlayerHost = () => {
		const p = spawn(path.join(AGPU, "build/sgpu-player"), [path.join(roles, "host"), "--headless", "--realtime", "--frames", "0", "--width", "640", "--height", "360", "--host", String(PORT), "--name", "HOST", "--event-log", path.join(TAKE, "host-events.txt")],
			{ env: { ...quietEnv, SGPU_ROLLBACK_LOG: path.join(TAKE, "host-rollback.log") }, stdio: ["ignore", "pipe", "pipe"] });
		own("host", p, path.join(TAKE, "host.log"));
		mark("host-launch");
	};
	// --clients-first: every client starts (and loads) first and keeps retrying the join; the host comes last
	const CLIENTS_FIRST = argv.includes("--clients-first");
	if (argv.includes("--player-host") && !CLIENTS_FIRST) startPlayerHost();
	// the host's simulated tick, from its log (the end and the leave can wait for a tick of the match)
	const hostTick = () => { try { const t = fs.readFileSync(path.join(TAKE, "host-rollback.log"), "utf8"); const m = t.slice(-4000).match(/\n(\d+) [0-9a-f]{16}/g); return m ? +m[m.length - 1].trim().split(" ")[0] : -1; } catch { return -1; } };
	// the tick the host's Begin (Office Blast's Ctl word, op 0 with a generation) entered the confirmed inputs
	const beginTick = () => { try { for (const line of fs.readFileSync(path.join(TAKE, "host-rollback.log"), "utf8").split("\n")) { const f = line.split(" "); if (!/^\d+$/.test(f[0]) || !f[2]) continue; const ctl = parseInt((f[2].split(":")[1] || "0,0").split(",")[1], 16) >>> 0; if (ctl && (ctl & 63) && ((ctl >> 6) & 3) === 0) return +f[0]; } } catch { } return -1; };
	const untilBegin = async (after, wallLimit) => { const end = Date.now() + wallLimit * 1000; let b = -1; while (Date.now() < end) { b = beginTick(); if (b >= 0 && hostTick() >= b + after) break; await sleep(2000); } log(`begin at tick ${b}, host tick ${hostTick()}`); mark("begin+" + after, { begin: b, tick: hostTick() }); };
	const untilTick = async (tick, wallLimit) => { const end = Date.now() + wallLimit * 1000; while (hostTick() < tick && Date.now() < end) await sleep(1000); log(`host tick ${hostTick()} (waited for ${tick})`); };
	const hostUp = REPLAY || CLIENTS_FIRST ? Date.now() : argv.includes("--player-host") ? Date.now() + 8000 : Date.now() + (E.start + 4) * 1000;
	const at = async (s) => { const w = hostUp + s * 1000 - Date.now(); if (w > 0) await sleep(w); };

	// 3. the clients, a few seconds apart, after the host is up
	const join = opt("--join-with", CODE);
	if (ONLY.has("mac")) {
		await at(+opt("--mac-at", "2"));
		const dir = path.join(TAKE, "mac"); fs.mkdirSync(dir, { recursive: true });
		const frames = (SECONDS - +opt("--mac-at", "2") + 2) * 60;   // ends by itself (the recording is finished on exit)
		const rec = argv.includes("--mac-record") ? ["--record-dir", dir, "--record-start", "0", "--record-stop", String(frames - 30), "--record-kbps", "16000"] : [];
		const p = spawn(path.join(AGPU, "build/sgpu-player"), [path.join(roles, "client"), "--headless", "--realtime", "--frames", rec.length ? String(frames) : "0", "--width", rec.length ? "1920" : "960", "--height", rec.length ? "1080" : "540",
			"--join", join, "--name", "MAC", "--event-log", path.join(dir, "events.txt"), ...rec], { env: { ...quietEnv, SGPU_ROLLBACK_LOG: path.join(dir, "rollback.log") }, stdio: ["ignore", "pipe", "pipe"] });
		own("mac", p, path.join(dir, "player.log"));
		mark("mac-launch");
	}
	if (ONLY.has("web")) {
		await at(+opt("--web-at", "5"));
		const dir = path.join(TAKE, "web"); fs.mkdirSync(dir, { recursive: true });
		// Chrome runs on this Mac: it opens the export served on localhost (a secure context, so WebGPU) with ?join=CODE
		const light = LIGHT ? ["--width", "640", "--height", "360", "--scale", "1", "--no-record"] : [];
		const p = spawn(process.execPath, [path.join(HERE, "web-take.mjs"), ...light, "--query", "rollbacklog=1", "--dir", path.join(builds, "web"), "--out", dir, "--join", join, "--name", "WEB", "--seconds", String(SECONDS)], { stdio: ["ignore", "pipe", "pipe"] });
		own("web", p, path.join(dir, "web.log"));
		mark("web-launch");
	}
	let androidRec = null, iosRec = null;
	if (ONLY.has("android")) {
		await at(+opt("--android-at", "8"));
		const dir = path.join(TAKE, "android"); fs.mkdirSync(dir, { recursive: true });
		if (REC_DEVICES) adb("shell", "rm", "-f", "/sdcard/take.mp4");
		if (REC_DEVICES) androidRec = spawn(adbBin(), ["-s", SERIAL, "shell", "screenrecord", "--bit-rate", "24000000", "--time-limit", "180", "/sdcard/take.mp4"], { stdio: ["ignore", "pipe", "pipe"] });
		if (androidRec) { own("android-rec", androidRec); mark("android-record"); }
		const logcat = spawn(adbBin(), ["-s", SERIAL, "logcat", "-s", "sgpu:*"], { stdio: ["ignore", "pipe", "pipe"] });
		own("android-log", logcat, path.join(dir, "logcat.txt"));
		let what = `--join ${join} --name ANDROID`;
		if (REPLAY) {   // the log goes into the app's files folder (run-as can write there)
			spawnSync(adbBin(), ["-s", SERIAL, "push", REPLAY, "/data/local/tmp/replay.log"]);
			adb("shell", "run-as", "game.agpu.officeblast", "cp", "/data/local/tmp/replay.log", "files/replay.log");
			what = `--env SGPU_ROLLBACK_REPLAY=/data/user/0/game.agpu.officeblast/files/replay.log --env SGPU_ROLLBACK_REPLAY_SEAT=${REPLAY_SEAT}`;
		}
		if (LIGHT) what += " --render-scale 0.35";
		const r = adb("shell", "am", "start", "-n", "game.agpu.officeblast/android.app.NativeActivity", "--es", "args", `'${what} --env SGPU_AUDIO_BACKEND=null --env SGPU_NET_DEBUG=1 --env SGPU_ROLLBACK_REPORT=1 --env SGPU_ROLLBACK_LOG=/data/user/0/game.agpu.officeblast/files/rollback.log'`);
		clockPair("clock-pair-start");
		mark("android-launch", { out: (r.stdout || "").trim().slice(0, 200) });
	}
	if (ONLY.has("ios")) {
		await at(+opt("--ios-at", "12"));
		const dir = path.join(TAKE, "ios"); fs.mkdirSync(dir, { recursive: true });
		if (REC_DEVICES) {
			iosRec = spawn("xcrun", ["simctl", "io", SIM_UDID, "recordVideo", "--codec", "h264", "--force", path.join(dir, "take.mov")], { stdio: ["ignore", "pipe", "pipe"] });
			own("ios-rec", iosRec, path.join(dir, "rec.log"));
			mark("ios-record");
		}
		const p = spawn("xcrun", ["simctl", "launch", "--terminate-running-process", `--stdout=${path.join(dir, "app.out")}`, `--stderr=${path.join(dir, "app.err")}`, SIM_UDID, "game.agpu.officeblast", ...(REPLAY ? [] : ["--join", join, "--name", "IPHONE"]), ...(LIGHT ? ["--render-scale", "0.35"] : [])],
			{ env: { ...process.env, SIMCTL_CHILD_SGPU_AUDIO_BACKEND: "null", SIMCTL_CHILD_SGPU_AUDIO_SILENT: "1", SIMCTL_CHILD_SGPU_NET_DEBUG: "1", SIMCTL_CHILD_SGPU_ROLLBACK_REPORT: "1", SIMCTL_CHILD_SGPU_ROLLBACK_LOG: path.join(dir, "rollback.log"), ...(REPLAY ? { SIMCTL_CHILD_SGPU_ROLLBACK_REPLAY: REPLAY, SIMCTL_CHILD_SGPU_ROLLBACK_REPLAY_SEAT: REPLAY_SEAT } : {}) }, stdio: ["ignore", "pipe", "pipe"] });
		own("ios-launch", p);
		mark("ios-launch");
	}
	if (CLIENTS_FIRST && argv.includes("--player-host")) { await at(+opt("--host-after", "90")); startPlayerHost(); }
	// 4. optional: one player leaves mid-match (a bot takes the seat)
	const leave = opt("--leave", null), leaveAt = +opt("--leave-at", "90");
	if (leave) {
		if (opt("--leave-after-begin", null)) await untilBegin(+opt("--leave-after-begin"), SECONDS); else if (opt("--leave-tick", null)) await untilTick(+opt("--leave-tick"), SECONDS); else await at(leaveAt);
		if (leave === "ios") spawnSync("xcrun", ["simctl", "terminate", SIM_UDID, "game.agpu.officeblast"]);
		else if (leave === "android") adb("shell", "am", "force-stop", "game.agpu.officeblast");
		else { const o = owned.find(x => x.name === leave); o?.child.kill("SIGINT"); }
		mark("leave", { who: leave });
	}
	// 5. run to the end, stop the device recorders cleanly, pull the files
	if (opt("--end-after-begin", null)) await untilBegin(+opt("--end-after-begin"), SECONDS); else if (opt("--end-tick", null)) await untilTick(+opt("--end-tick"), SECONDS); else await at(SECONDS - 2);
	if (androidRec) { androidRec.kill("SIGINT"); spawnSync(adbBin(), ["-s", SERIAL, "shell", "pkill", "-INT", "screenrecord"]); await sleep(2500); adb("pull", "/sdcard/take.mp4", path.join(TAKE, "android", "take.mp4"));
		spawnSync(adbBin(), ["-s", SERIAL, "exec-out", "run-as", "game.agpu.officeblast", "cat", "files/rollback.log"], { timeout: 30000, stdio: ["ignore", fs.openSync(path.join(TAKE, "android", "rollback.log"), "w"), "ignore"] }); adb("shell", "am", "force-stop", "game.agpu.officeblast"); mark("android-stop"); }
	if (iosRec) { iosRec.kill("SIGINT"); await sleep(2500); spawnSync("xcrun", ["simctl", "terminate", SIM_UDID, "game.agpu.officeblast"]); mark("ios-stop"); }
	// the editor stops its recording and quits by its script; wait for it
	const ed = owned.find(o => o.name === "editor");
	if (ed) for (let i = 0; i < 60 && ed.child.exitCode === null; i++) await sleep(1000);
	for (const name of ["mac", "web"]) { const o = owned.find(x => x.name === name); if (o) for (let i = 0; i < 180 && o.child.exitCode === null; i++) await sleep(1000); }
	mark("end");
} catch (e) {
	log("ERROR", e.stack || e.message);
} finally {
	await cleanup();
	log("take done:", TAKE);
}
