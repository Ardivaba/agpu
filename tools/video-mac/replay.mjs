// Films one platform's view of a recorded match as an offline replay of the host's input log (rollback's
// SGPU_ROLLBACK_REPLAY): the real player on the real platform (macOS player, Chrome, the Android emulator, the iOS
// simulator), no network, the seat that platform had in the live session. Each replay logs its own per-tick hashes
// (SGPU_ROLLBACK_LOG) so `node tools/video-mac/proof.mjs <take>` can show replay == live, tick by tick.
//
//   node tools/video-mac/replay.mjs --take <dir> --platform mac|web|android|ios --seat K [--seconds S]
//        (run inside editor-rs/tools/slot --exclusive; Android/iOS boot only for the replay and shut down after)
// Output: <take>/replay-<platform>/ (video + rollback.log + logs)
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const AGPU = path.resolve(HERE, "../..");
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(n); return i < 0 ? d : argv[i + 1]; };
const TAKE = path.resolve(opt("--take").replace(/^~(?=$|\/)/, os.homedir()));
const WORK = path.resolve(TAKE, "../..");
const P = opt("--platform"), SEAT = +opt("--seat");
const HOSTLOG = path.join(TAKE, "host-rollback.log");
const OUT = path.join(TAKE, `replay-${P}`);
fs.mkdirSync(OUT, { recursive: true });
const lines = fs.readFileSync(HOSTLOG, "utf8").trim().split("\n");
const ticks = lines.length - 1;
const SECONDS = +opt("--seconds", String(Math.ceil(ticks / 60) + 8));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = (...a) => { const s = `[replay ${P}] ${a.join(" ")}`; console.log(s); fs.appendFileSync(path.join(OUT, "replay.txt"), s + "\n"); };
const quiet = { ...process.env, SGPU_AUDIO_BACKEND: "null", SGPU_AUDIO_SILENT: "1" };
const roleDir = path.join(WORK, "roles", "replay");
log(`${ticks} ticks from ${HOSTLOG}, seat ${SEAT}`);

if (P === "mac") {
	// on the game clock (--dt), no wall clock: every tick is exactly one frame of the recording
	const frames = ticks + 120;
	const r = spawnSync(path.join(AGPU, "build/sgpu-player"), [roleDir, "--headless", "--frames", String(frames), "--width", "1920", "--height", "1080",
		"--record-dir", OUT, "--record-start", "0", "--record-stop", String(frames - 10), "--record-kbps", "24000", "--event-log", path.join(OUT, "events.txt")],
		{ env: { ...quiet, SGPU_ROLLBACK_REPLAY: HOSTLOG, SGPU_ROLLBACK_REPLAY_SEAT: String(SEAT), SGPU_ROLLBACK_LOG: path.join(OUT, "rollback.log") }, encoding: "utf8", maxBuffer: 1 << 26 });
	fs.writeFileSync(path.join(OUT, "player.log"), (r.stdout || "") + (r.stderr || ""));
	log("exit", r.status);
} else if (P === "web") {
	fs.copyFileSync(HOSTLOG, path.join(WORK, "builds", "web", "replay.log"));
	const r = spawnSync(process.execPath, [path.join(HERE, "web-take.mjs"), "--dir", path.join(WORK, "builds", "web"), "--out", OUT, "--name", "WEB", "--seconds", String(SECONDS), "--query", `replay=replay.log&replaySeat=${SEAT}`], { encoding: "utf8", maxBuffer: 1 << 26 });
	fs.writeFileSync(path.join(OUT, "web.log"), (r.stdout || "") + (r.stderr || ""));
	log("exit", r.status);
} else if (P === "android" || P === "ios") {
	// the device part of session.mjs, reused: boot, install, warm, then launch with the replay variables
	const args = [path.join(HERE, "session.mjs"), "--work", WORK, "--take", path.relative(path.join(WORK, "takes"), OUT), "--only", P, "--seconds", String(SECONDS), "--replay", HOSTLOG, "--replay-seat", String(SEAT)];
	const r = spawnSync(process.execPath, args, { stdio: "inherit" });
	log("exit", r.status);
}
