// shot.mjs: pictures of the town from fixed viewpoints, headless (level's eyes):
//
//   node examples/audio-town/tools/shot.mjs [name | "x,y,z:dx,dy,dz" ...]      (no names: every view below)
//
// writes scenes/shot.json (scenes/town.json without the player, the camera set) and project-shot.json beside
// project.json (both git-ignored), renders each view with build/sgpu-player into tools/out/<name>.png.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, ".."), REPO = path.resolve(ROOT, "../..");
const VIEWS = {
	overview: { at: [60, 70, 90], look: [-0.4, -0.55, -1], fov: 60 },
	north: { at: [-10, 60, -150], look: [0.15, -0.5, 1], fov: 60 },
	top: { at: [0, 220, 0], look: [0, -1, -0.001], fov: 50 },
	start: { at: [1.5, 1.63, 62], look: [0, 0, -1] },
	street: { at: [0, 1.63, 30], look: [0, 0, -1] },
	diner: { at: "diner", look: [1, -0.05, 0] },
	boarding: { at: "hall", look: [-1, -0.05, 0.2] },
	bedroom: { at: "bedroom", look: [0.3, -0.1, -1] },
	church: { at: "church", look: [-1, 0.1, 0] },
	square: { at: [-24, 1.63, -55], look: [-1, 0, -0.1] },
	tunnel: { at: [0, 1.63, -80], look: [0, 0, -1] },
	workshop: { at: [12, 1.63, -9], look: [1, -0.05, -0.7] },
	parlour: { at: "parlour", look: [0.3, -0.05, -1] },
	greenhouse: { at: [20.2, 1.63, 11], look: [1, 0, -1] },
	garage: { at: [3, 1.63, 28], look: [1, 0, 0] },
	shaft: { at: [26, 1.63, 23.5], look: [1, -0.6, 0.3] },
	corridor: { at: [24, -7.37, 26.25], look: [-1, 0, 0] },
	bunker: { at: [6.25, -7.37, -8.5], look: [0, -0.05, -1] },
};
const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(VIEWS);
const scene = JSON.parse(fs.readFileSync(path.join(ROOT, "scenes", process.env.SHOT_SCENE || "town.json"), "utf8"));   // SHOT_SCENE=preview.json for a --preview build
const places = JSON.parse(fs.readFileSync(path.join(HERE, "places.json"), "utf8")).places;
scene.entities = scene.entities.filter(e => !(e.components || []).some(c => c.type === "Town"));
const project = JSON.parse(fs.readFileSync(path.join(ROOT, "project.json"), "utf8"));
project.sgpu.scenes = { shot: "scenes/shot.json" }; project.sgpu.scene = "shot";
fs.writeFileSync(path.join(ROOT, "project-shot.json"), JSON.stringify(project, null, 1));
fs.mkdirSync(path.join(HERE, "out"), { recursive: true });
let k = 0;
for (const n of names) {
	const v = VIEWS[n] || { at: n.split(":")[0].split(",").map(Number), look: n.split(":")[1].split(",").map(Number) };
	let at = v.at;
	if (typeof at === "string") { const p = places.find(q => q.key === at); at = [p.spot[0], p.spot[1] + 1.63, p.spot[2]]; }
	const l = v.look.length === 2 ? [v.look[0], 0, v.look[1]] : v.look;
	scene.camera = { position: at, target: at.map((c, i) => c + l[i] * 10), fov: v.fov || 75, near: 0.05, far: 1500 };
	fs.writeFileSync(path.join(ROOT, "scenes", "shot.json"), JSON.stringify(scene));
	const out = path.join(HERE, "out", (VIEWS[n] ? n : "view" + k++) + ".png");
	try {
		const log = execFileSync(path.join(REPO, "build", "sgpu-player"), [path.join(ROOT, "project-shot.json"), "--headless", "--frames", "8", "--width", "1920", "--height", "1080", "--screenshot", out],
			{ encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 300000 });
		const bad = log.split("\n").filter(l => /error|fail|static world/i.test(l)).slice(0, 6);
		console.log(n, "->", out, bad.length ? "\n  " + bad.join("\n  ") : "");
	} catch (e) { console.log(n, "FAILED", String(e.stdout || "").split("\n").filter(l => /error|fail/i.test(l)).slice(0, 5).join("\n"), String(e.stderr || e.message).split("\n").slice(-8).join("\n")); }
}
