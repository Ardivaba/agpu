// Writes primes/scene.json: the Prime finder demo's grid of boxes, one PrimeFinder each (Block = its number).
//   node tools/primes-scene.mjs [--side 32]
// 64 x 64 = 4096 instances. The GPU runs one thread per instance, and one thread of long loops is slow: the GPU's
// speed is how many run at once. Measured on an M1 Pro in Chrome, 1024 finders gave the GPU only 2.6 times the CPU's
// numbers per second: most of the GPU sat idle. On the CPU the count hardly matters (the same work cut into more
// calls), but every call costs a little, so tens of thousands would spend the frame on calling.
// The same scene serves both sides, so the switch stays one word.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { formatScene } from "../src/scene-edit.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const i = process.argv.indexOf("--side");
const side = i >= 0 ? +process.argv[i + 1] : 64;
const step = 0.3, size = 0.2;
const shades = 8;
const scene = {
  schema: 1,
  camera: { position: [0, 13, 19.5], target: [0, 0.3, 1.2], fov: 50, near: 0.1, far: 200 },
  environment: { sky_top: [0.2, 0.38, 0.72], sky_horizon: [0.7, 0.8, 0.9], sky_ground: [0.3, 0.28, 0.26],
    sun: { direction: [-0.45, -0.8, -0.4], color: [1, 0.94, 0.82], intensity: 3, shadows: true }, ambient: [0.25, 0.28, 0.33] },
  materials: [{ name: "floor", color: [0.3, 0.31, 0.33, 1], roughness: 0.9 },
    ...Array.from({ length: shades }, (_, k) => { const t = k / (shades - 1); return { name: "c" + k, color: [+(0.1 + 0.8 * t).toFixed(3), +(0.55 - 0.25 * t).toFixed(3), +(0.9 - 0.75 * t).toFixed(3), 1], roughness: 0.5 }; })],
  meshes: [{ name: "floor", primitive: "plane", size: [40, 40] }, { name: "box", primitive: "box", size: [size, size, size] }],
  entities: [{ id: 1, name: "Floor", mesh: "floor", material: "floor", position: [0, 0, 0] }],
};
for (let z = 0; z < side; z++) for (let x = 0; x < side; x++) {
  const block = z * side + x;
  scene.entities.push({ id: 10 + block, name: "Finder " + block, mesh: "box", material: "c" + Math.floor((z / side) * shades),
    position: [+((x - (side - 1) / 2) * step).toFixed(3), size / 2, +((z - (side - 1) / 2) * step).toFixed(3)], components: [{ type: "PrimeFinder", Block: block }] });
}
fs.writeFileSync(path.join(here, "../primes/scene.json"), formatScene(scene));
console.log(`primes/scene.json: ${side * side} finders`);
