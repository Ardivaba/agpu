// acoustic-check.mjs: the reverberation time the simulation measures at each place's spot (headless, no player: the
// listener is the scene camera), from the engine's SGPU_AUDIO_REPORT. One line per place: T60 at 500 Hz / 1 kHz / 4 kHz,
// the share of listener rays that escaped (open air), and the acoustic triangles.
//
//   node examples/audio-town/tools/acoustic-check.mjs [place ...]
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, ".."), REPO = path.resolve(ROOT, "../..");
const scene = JSON.parse(fs.readFileSync(path.join(ROOT, "scenes", "town.json"), "utf8"));
const places = JSON.parse(fs.readFileSync(path.join(HERE, "places.json"), "utf8")).places;
scene.entities = scene.entities.filter(e => !(e.components || []).some(c => c.type === "Town"));
const project = JSON.parse(fs.readFileSync(path.join(ROOT, "project.json"), "utf8"));
project.sgpu.scenes = { shot: "scenes/shot.json" }; project.sgpu.scene = "shot";
fs.writeFileSync(path.join(ROOT, "project-shot.json"), JSON.stringify(project, null, 1));
fs.mkdirSync(path.join(HERE, "out"), { recursive: true });
const want = process.argv.slice(2);
for (const p of places) {
	if (want.length && !want.includes(p.key)) continue;
	if (!p.spot) continue;
	const at = [p.spot[0], p.spot[1] + 1.63, p.spot[2]];
	scene.camera = { position: at, target: [at[0] + (p.look?.[0] ?? 0), at[1], at[2] + (p.look?.[1] ?? -1)], fov: 75, near: 0.05, far: 1500 };
	fs.writeFileSync(path.join(ROOT, "scenes", "shot.json"), JSON.stringify(scene));
	const rep = path.join(HERE, "out", `report-${p.key}.jsonl`);
	try {
		execFileSync(path.join(REPO, "build", "sgpu-player"), [path.join(ROOT, "project-shot.json"), "--headless", "--frames", "150", "--width", "320", "--height", "180"],
			{ env: { ...process.env, SGPU_AUDIO_REPORT: rep }, stdio: "ignore", timeout: 300000 });
		const lines = fs.readFileSync(rep, "utf8").trim().split("\n"), last = JSON.parse(lines[lines.length - 1]);
		const t = last.listener.t60, f = v => v.toFixed(2).padStart(5);
		console.log(`${p.key.padEnd(10)} ${p.name.padEnd(22)} T60 500 Hz ${f(t[3])}  1 kHz ${f(t[4])}  4 kHz ${f(t[6])}   escape ${f(last.listener.escape)}   tris ${last.geometry.tris}`);
	} catch (e) { console.log(p.key, "FAILED", String(e.message).slice(0, 200)); }
}
