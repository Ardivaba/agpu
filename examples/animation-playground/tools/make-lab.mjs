// make-lab.mjs — writes lab.json, the ragdoll lab: a row of soldiers, a flight of stairs with a soldier on top, a
// group that gets piled up, crates, and the lab's director (Code/RagdollLab.gs, LabSoldier.gs, LabCrate.gs).
//
//   node examples/animation-playground/tools/make-lab.mjs [--row 6] [--pile 8] [--out <project folder>] [--start <command>]
//
// The environment, the soldier meshes and the ragdoll description are taken from scene.json (tools/make-scene.mjs), so
// the lab's soldiers are the playground's. Deterministic. --start n: the lab plays command n when it loads (captures).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const option = (name, dflt) => { const i = process.argv.indexOf(name); return i < 0 ? dflt : process.argv[i + 1]; };
const root = path.resolve(option("--out", path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")));
const ROW = +option("--row", "6"), PILE = +option("--pile", "8"), CRATES = 8, START = +option("--start", "-1");
const base = JSON.parse(fs.readFileSync(path.join(root, "scene.json"), "utf8"));
const soldiers = base.meshes.filter(m => /^soldier\d+$/.test(m.name));
if (!soldiers.length) throw new Error("scene.json has no soldier meshes: run tools/make-scene.mjs first");
const capsule = { type: "kinematic", shape: "capsule", radius: 0.3, height: 1.8, center: [0, 0.9, 0] };
const limp = base.ragdolls?.sidekick ? { ragdoll: "sidekick" } : {};
const round = v => +v.toFixed(3);
// The lab's code works in the engine's inch space (X = -scene Z, Y = -scene X, Z = scene Y); here everything is scene
// metres: the row along X facing +Z, the stairs at X = +8.4 going down towards +Z, the pile at X = -8.4.
const SPACING = 1.7, STAIRS_X = 8.4, PILE_X = -8.4, STEP_H = 0.2, STEP_D = 0.3, STEPS = 8, TOP = STEP_H * STEPS;
const soldier = (id, k, name, position) => ({ id, name, mesh: soldiers[k % soldiers.length].name, position: position.map(round), body: capsule, ...limp, components: [{ type: "LabSoldier", Index: k }] });

const scene = {
	schema: 1,
	camera: { position: [0, 2.2, 8], target: [0, 1, 0], fov: 50 },
	environment: base.environment,
	materials: [...base.materials.filter(m => ["ground", "crate"].includes(m.name)), { name: "step", color: [0.5, 0.48, 0.45, 1], roughness: 0.8 }],
	meshes: [{ name: "ground", primitive: "box", size: [400, 2, 400] }, { name: "crate", primitive: "box", size: [0.42, 0.42, 0.42] }, { name: "block", primitive: "box", size: [1, 1, 1] }, ...soldiers],
	...(base.ragdolls ? { ragdolls: base.ragdolls } : {}),
	entities: [
		{ id: 1, name: "Ground", mesh: "ground", material: "ground", position: [0, -1, 0], body: { type: "static", shape: "box", size: [400, 2, 400] } },
		{ id: 2, name: "Lab", position: [0, 0, 0], components: [{ type: "RagdollLab", Row: ROW, Crates: CRATES, Ground: 1, GroundThickness: 2, StartWith: START + 1 }] },
	],
};
// the row: scene X = -(inch Y), so soldier k of RagdollLab.Spot stands at X = -(k - (ROW - 1) / 2) * SPACING
for (let k = 0; k < ROW; k++) scene.entities.push(soldier(10 + k, k, `Row ${k + 1}`, [-(k - (ROW - 1) / 2) * SPACING, 0, 0]));
// the stairs: a platform and eight steps down towards +Z, each a solid block from the ground up
const block = (id, name, position, size) => ({ id, name, mesh: "block", material: "step", position: position.map(round), scale: size.map(round), body: { type: "static", shape: "box", size: [1, 1, 1] } });
scene.entities.push(block(40, "Platform", [STAIRS_X, TOP / 2, -1.2], [2.4, TOP, 2.4]));
for (let s = 1; s < STEPS; s++) { const h = TOP - STEP_H * s; scene.entities.push(block(40 + s, `Step ${s}`, [STAIRS_X, h / 2, STEP_D * (s - 0.5)], [2.4, h, STEP_D])); }
scene.entities.push(soldier(10 + ROW, ROW, "Stairs", [STAIRS_X, TOP, -0.35]));
// the pile's soldiers wait in two ranks behind the spot they are dropped on
for (let k = 0; k < PILE; k++) scene.entities.push(soldier(11 + ROW + k, ROW + 1 + k, `Pile ${k + 1}`, [PILE_X + ((k % 4) - 1.5) * 1.1, 0, -1.6 - Math.floor(k / 4) * 1.1]));
// crates, stacked out of the way behind the row
for (let k = 0; k < CRATES; k++) scene.entities.push({ id: 60 + k, name: `Crate ${k + 1}`, mesh: "crate", material: "crate", position: [round(((k % 4) - 1.5) * 0.46), round(0.21 + Math.floor(k / 4) * 0.43), -4],
	body: { type: "dynamic", shape: "box", size: [0.42, 0.42, 0.42], mass: 14, friction: 0.6, restitution: 0.15 }, components: [{ type: "LabCrate", Index: k }] });

fs.writeFileSync(path.join(root, "lab.json"), JSON.stringify(scene, null, "\t").replace(/\[\n\t+(-?[\d.e-]+),\n\t+(-?[\d.e-]+),\n\t+(-?[\d.e-]+)\n\t+\]/g, "[$1, $2, $3]") + "\n");
console.log(`wrote ${path.join(root, "lab.json")}: ${ROW} in the row, ${PILE} for the pile, ${CRATES} crates, ${scene.entities.length} entities${limp.ragdoll ? ", authored ragdoll" : ", generated ragdoll"}`);
