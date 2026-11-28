// make-scene.mjs — writes scene.json: the parade ground, the player's soldier, the camera, the director and the crowd.
//
//   node examples/animation-playground/tools/make-scene.mjs [--small 10] [--crowd 1000] [--out <project folder>]
//
// Two scenes (project.json "sgpu.scenes"): scene.json, "parade", what the project opens with: the player and --small
// soldiers (10), light enough for the editor; and crowd.json, "crowd": --crowd of them (1000), loaded on request (the
// panel's button, the tour, the tests).
// The crowd is laid out on a jittered grid round the player, nearest first, so the director's crowd size (the first n
// soldiers) grows outward. Soldier k uses body k % 6 (the six ScifiSoldier models; the first also carries the clips).
// Deterministic: the same arguments write the same file.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const option = (name, dflt) => { const i = process.argv.indexOf(name); return i < 0 ? dflt : process.argv[i + 1]; };
// --out <dir>: write the two scene files into another folder (a copy of the project, for measurements)
const root = path.resolve(option("--out", path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")));
const SMALL = +option("--small", "10"), BIG = +option("--crowd", "1000"), SPACING = 2.1, BODIES = 6, CRATES = 24;
const capsule = { type: "kinematic", shape: "capsule", radius: 0.3, height: 1.8, center: [0, 0.9, 0] };
const round = v => +v.toFixed(3);

function write(file, CROWD, START) {
let seed = 12345;
const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };

// spots on a grid, nearest the middle first, the middle left free for the player
const spots = [];
const half = Math.ceil(Math.sqrt(CROWD * 1.3) / 2) + 2;
for (let ix = -half; ix <= half; ix++) for (let iz = -half; iz <= half; iz++) {
	const x = ix * SPACING + (rnd() - 0.5) * 1.1, z = iz * SPACING + (rnd() - 0.5) * 1.1;
	if (Math.hypot(x, z) < 3.2) continue;
	spots.push({ x, z, yaw: rnd() * 360 });
}
spots.sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z));
const yawQuat = deg => { const a = deg * Math.PI / 360; return [0, round(Math.sin(a)), 0, round(Math.cos(a))]; };

const scene = {
	schema: 1,
	camera: { position: [0, 2.2, -6.5], target: [0, 1.1, 0], fov: 55 },
	environment: {
		sky_top: [0.16, 0.3, 0.62], sky_horizon: [0.7, 0.78, 0.88],
		sun: { direction: [-0.45, -0.75, 0.5], color: [1, 0.93, 0.82], intensity: 3.2, shadows: true },
		ambient: [0.3, 0.33, 0.38],
		shadows: { distance: 70, bias: 0.05, normalBias: 0.04, softness: 1, strength: 1 },
	},
	materials: [
		{ name: "ground", color: [0.33, 0.35, 0.33, 1], roughness: 0.92 },
		{ name: "crate", color: [0.78, 0.52, 0.2, 1], roughness: 0.7 },
	],
	meshes: [
		{ name: "ground", primitive: "box", size: [400, 2, 400] },
		{ name: "crate", primitive: "box", size: [0.42, 0.42, 0.42] },
		...Array.from({ length: BODIES }, (_, k) => ({ name: `soldier${k}`, gltf: `models/soldiers/ScifiSoldier_0${k + 1}.glb` })),
	],
	entities: [
		// the ground is a slab whose top is y = 0: an entity stands where its body's centre is, so the visual and the collider are one box
		{ id: 1, name: "Ground", mesh: "ground", material: "ground", position: [0, -1, 0], body: { type: "static", shape: "box", size: [400, 2, 400] } },
		{ id: 2, name: "Director", position: [0, 0, 0], components: [{ type: "Playground", Crowd: Math.min(START, CROWD), MaxCrowd: CROWD, Player: 10, Ground: 1, GroundThickness: 2, Dust: 4, Sparks: 5, Crates: CRATES }] },
		{ id: 3, name: "Camera", position: [0, 0, 0], components: [{ type: "OrbitCamera", Target: 10, Director: 2 }] },
		// burst-only emitters: soldiers and crates ask for particles where their bones and contacts are
		{ id: 4, name: "Dust", position: [0, 0, 0], components: [{ type: "ParticleEmitter", Rate: 0, Lifetime: [0.5, 1.1], Shape: "Sphere", Radius: 3, Direction: [0, 0, 1], ConeAngle: 70,
			Speed: [10, 45], Gravity: [0, 0, 18], Drag: 2.2, Size: [3, 9, 14, 18], Color0: [0.62, 0.58, 0.5, 0.0], Color1: [0.62, 0.58, 0.5, 0.42], Color2: [0.6, 0.57, 0.5, 0.22], Color3: [0.6, 0.57, 0.5, 0],
			ColorTimes: [0, 0.15, 0.6, 1], Blend: "Alpha", Lighting: 1, Brightness: 1 }] },
		{ id: 5, name: "Sparks", position: [0, 0, 0], components: [{ type: "ParticleEmitter", Rate: 0, Lifetime: [0.35, 0.9], Shape: "Sphere", Radius: 1, Direction: [0, 0, 1], ConeAngle: 55,
			Speed: [120, 420], Gravity: [0, 0, -500], Drag: 0.6, Size: [2.4, 2, 1.4, 0.6], Color0: [1, 0.95, 0.7, 1], Color1: [1, 0.7, 0.25, 1], Color2: [1, 0.4, 0.1, 0.8], Color3: [0.8, 0.2, 0.05, 0],
			ColorTimes: [0, 0.2, 0.6, 1], Blend: "Additive", Lighting: 0, Brightness: 6, CollidePlane: true, PlaneHeight: 0, Bounce: 0.4, Friction: 0.3, CollisionRadius: 0.5 }] },
		{ id: 10, name: "Player", mesh: "soldier0", position: [0, 0, 0], body: capsule, components: [{ type: "Soldier", Index: 0 }] },
	],
};
for (let k = 0; k < CROWD; k++) {
	const s = spots[k];
	scene.entities.push({ id: 100 + k, name: `Soldier ${k + 1}`, mesh: `soldier${(k + 1) % BODIES}`, position: [round(s.x), 0, round(s.z)], rotation: yawQuat(s.yaw), body: capsule,
		components: [{ type: "Soldier", Index: k + 1 }] });
}
// crates to throw, stacked beside the start
for (let k = 0; k < CRATES; k++) {
	const layer = Math.floor(k / 9), i = k % 9;
	scene.entities.push({ id: 60 + k, name: `Crate ${k + 1}`, mesh: "crate", material: "crate", position: [round(-2.2 + (i % 3) * 0.44), round(0.21 + layer * 0.425), round(-1.6 - Math.floor(i / 3) * 0.44)],
		body: { type: "dynamic", shape: "box", size: [0.42, 0.42, 0.42], mass: 14, friction: 0.6, restitution: 0.15 }, components: [{ type: "Crate", Index: k }] });
}
fs.writeFileSync(path.join(root, file), JSON.stringify(scene, null, 1).replace(/\n\s+(?=[-\d\]"}])(?![^\n]*\{)/g, " ") + "\n");
console.log(`wrote ${file}: ${CROWD} soldiers and the player, ${scene.meshes.length} meshes`);
}
write("scene.json", SMALL, SMALL);
write("crowd.json", BIG, 200);
