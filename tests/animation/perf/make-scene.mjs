// Writes the performance scene: N soldiers (anim-game's converted content, git-ignored) each with the Crowd component.
//   node tests/animation/perf/make-scene.mjs <out dir> <count> [cpu] [reader]
// reader: each soldier also gets BoneReader (8 Bones.World / Velocity reads per frame of its own soldier).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..", "..");
export const MODELS = path.join(ROOT, "examples", "animation-playground", "models");

export function makeScene(out, count, cpu, reader = false, type = "Crowd") {
  const side = Math.ceil(Math.sqrt(count));
  const entities = [{ id: 1, name: "Ground", mesh: "ground", material: "ground" }, { id: 2, name: "Look target", mesh: "marker", material: "marker", position: [0, 1.6, side * 0.75 + 4] }];
  for (let i = 0; i < count; i++) {
    const x = (i % side - (side - 1) / 2) * 1.5, z = -(Math.floor(i / side)) * 1.5 + side * 0.75;
    entities.push({ id: 10 + i, name: "Soldier " + i, mesh: "soldier", position: [x, 0, z], components: [type === "Crowd" ? { type: "Crowd", Speed: 1 + (i % 9) * 0.5, LookTarget: 2 } : { type, Speed: 1 + (i % 9) * 0.5 }, ...(reader ? [{ type: "BoneReader" }] : [])] });
  }
  const scene = {
    schema: 1,
    camera: { position: [0, side * 0.9 + 3, side * 1.6 + 6], target: [0, 1, 0], fov: 50, far: 2000 },
    environment: { sky_top: [0.2, 0.38, 0.75], sky_horizon: [0.68, 0.78, 0.9], sun: { direction: [-0.4, -0.8, -0.45], intensity: 3 }, ambient: [0.25, 0.28, 0.33] },
    materials: [{ name: "ground", color: [0.35, 0.37, 0.34, 1], roughness: 0.9 }, { name: "marker", color: [1, 0.3, 0.1, 1] }],
    meshes: [
      { name: "ground", primitive: "plane", size: [side * 3 + 20, side * 3 + 20] },
      { name: "marker", primitive: "sphere", radius: 0.15 },
      { name: "soldier", gltf: path.join(MODELS, "soldiers", "ScifiSoldier_01.glb"), clips: ["locomotion", "idles", "emotes"].map(n => path.join(MODELS, "clips", n + ".glb")) },
    ],
    entities,
  };
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(out, "Code"), { recursive: true });
  fs.writeFileSync(path.join(out, "scene.json"), JSON.stringify(scene));
  let code = fs.readFileSync(path.join(HERE, "Code", type + ".gs"), "utf8");
  if (cpu) code = code.replace(": GpuComponent", ": CpuComponent");
  fs.writeFileSync(path.join(out, "Code", type + ".gs"), code);
  if (reader) {
    let r = fs.readFileSync(path.join(HERE, "Code", "BoneReader.gs"), "utf8");
    if (cpu) r = r.replace(": GpuComponent", ": CpuComponent");
    fs.writeFileSync(path.join(out, "Code", "BoneReader.gs"), r);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) makeScene(path.resolve(process.argv[2]), Number(process.argv[3] || 100), process.argv[4] === "cpu", process.argv.includes("reader"));
