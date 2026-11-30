// Prepares the per-role copies of a game for a filmed multiplayer session (Office Blast by default) and exports the
// client builds from them. Footage and copies live in the work folder (never in a repository).
//
//   node tools/video-mac/roles.mjs --work ~/Desktop/vidwork/xplat [--game ~/workspace/office-blast] [--port 27015]
//        [--seed 4242] [--seats 8] [--wins 2] [--players 5] [--export web,android,ios] [--no-sync]
//
// <work>/roles/host    the editor's copy: hosts on --port, starts the match once --players are in (seed, seats, wins
//                      fixed), its own seat on autopilot, per-tick hashes logged (user event 2001)
// <work>/roles/client  every client's copy: its seat on autopilot, hashes logged
// <work>/builds/{web,android,ios}   exports of the client copy (engine exporter, baked shaders)
// Exports run inside editor-rs/tools/slot --exclusive (they bake shaders and are heavy).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const AGPU = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(n); return i < 0 ? d : argv[i + 1]; };
const tilde = p => p.replace(/^~(?=$|\/)/, os.homedir());
const WORK = path.resolve(tilde(opt("--work", "~/Desktop/vidwork/xplat")));
const GAME = path.resolve(tilde(opt("--game", "~/workspace/office-blast")));
const startDelay = +opt("--start-delay", "25");
const port = +opt("--port", "27015"), seed = +opt("--seed", "4242"), seats = +opt("--seats", "8"), wins = +opt("--wins", "2"), players = +opt("--players", "5");
const exportsWanted = opt("--export", "web,android,ios").split(",").filter(Boolean);

function setProps(dir, role) {
	const scene = JSON.parse(fs.readFileSync(path.join(dir, "scene.json"), "utf8"));
	for (const e of scene.entities) for (const c of e.components || []) {
		if (c.type === "Match") Object.assign(c, { LogHash: true, TestSeed: seed });
		if (c.type === "Lobby") {
			Object.assign(c, { Autopilot: true });
			if (role === "host") Object.assign(c, { StartWhen: players, StartDelay: startDelay, StartSeed: seed, StartSeats: seats, StartWins: wins });
		}
	}
	fs.writeFileSync(path.join(dir, "scene.json"), JSON.stringify(scene, null, 1));
	const project = JSON.parse(fs.readFileSync(path.join(dir, "project.json"), "utf8"));
	project.sgpu.net = { ...(project.sgpu.net || {}), port };
	fs.writeFileSync(path.join(dir, "project.json"), JSON.stringify(project, null, 2));
}

for (const role of ["host", "client", "replay"]) {
	const dir = path.join(WORK, "roles", role);
	if (!argv.includes("--no-sync")) {
		fs.mkdirSync(dir, { recursive: true });
		const r = spawnSync("rsync", ["-a", "--delete", "--exclude", ".git", "--exclude", "dist", "--exclude", ".sgpu", "--exclude", "out", "--exclude", "scene-shot-*", "--exclude", "project-shot-*", GAME + "/", dir + "/"], { stdio: "inherit" });
		if (r.status) process.exit(1);
	}
	setProps(dir, role);
	console.log(`roles: ${role} -> ${dir}`);
}
const rev = spawnSync("git", ["-C", GAME, "rev-parse", "--short", "HEAD"], { encoding: "utf8" }).stdout.trim();
const dirty = spawnSync("git", ["-C", GAME, "status", "--short", "Code"], { encoding: "utf8" }).stdout.trim();
fs.writeFileSync(path.join(WORK, "roles", "SOURCE.txt"), `game ${GAME} @ ${rev}${dirty ? " (+ uncommitted Code changes)" : ""}\nengine ${spawnSync("git", ["-C", AGPU, "rev-parse", "--short", "HEAD"], { encoding: "utf8" }).stdout.trim()} (+ working tree)\n${new Date().toISOString()}\n`);

const targets = { web: ["--target", "web"], android: ["--target", "android"], ios: ["--target", "ios", "--sdk", "simulator"] };
for (const t of exportsWanted) {
	const out = path.join(WORK, "builds", t);
	fs.rmSync(out, { recursive: true, force: true });
	console.log(`roles: exporting ${t} ...`);
	const r = spawnSync(path.join(AGPU, "editor-rs/tools/slot"), ["--exclusive", "perl", "-e", "alarm 2400; exec @ARGV", process.execPath, path.join(AGPU, "tools/export.mjs"), path.join(WORK, "roles", "client"), ...targets[t], "--out", out, "--name", "Office Blast"], { encoding: "utf8", maxBuffer: 1 << 28 });
	const result = (r.stdout || "").split("\n").filter(l => l.startsWith("AGPU_EXPORT ") && l.includes('"result"')).pop();
	console.log(`roles: ${t}: exit ${r.status} ${result ? result.slice(12, 400) : (r.stderr || "").slice(-600)}`);
	if (r.status) process.exit(1);
}
