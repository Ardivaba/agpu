#!/usr/bin/env node
// Terrain-only cavity regression. The complete island shader sources and real height bake run without any meshes.
// Requires prepared island textures; node tests/islandlanding/cavity.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { voidDistance } from "../../examples/island-gs/tools/cave-shape.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const native = path.resolve(here, "../..");
const island = path.join(native, "examples/island-gs");
const out = path.join(here, "out");
const fixture = path.join(out, "terrain-cavity");
const tools = path.join(native, ".toolchain");
const player = process.env.SGPU_TEST_PLAYER || path.join(native, "build/sgpu-player.exe");
fs.mkdirSync(fixture, { recursive: true });
fs.cpSync(path.join(island, "Code"), path.join(fixture, "Code"), { recursive: true });
fs.copyFileSync(path.join(here, "Code/TerrainCavityProbe.gs"), path.join(fixture, "Code/TerrainCavityProbe.gs"));
fs.writeFileSync(path.join(fixture, "project.json"), JSON.stringify({ sgpu: { scene: "scene.json", components: "Code", tickRate: 60 } }));
const texture = file => path.resolve(island, file).replaceAll("\\", "/");
const terrain = { type: "Terrain",
  SandAlbedo: texture("../island/textures/terrain_albedo.png"), SandNormal: texture("../island/textures/terrain_normal.png"),
  GroundAlbedo: texture("../island/textures/ground_albedo.png"), GroundNormal: texture("../island/textures/ground_normal.png"),
  CaveRockAlbedo: texture("models/cave/shelter_albedo.png"), CaveRockNormal: texture("models/cave/shelter_normal.png") };
for (const value of Object.values(terrain).slice(1)) if (!fs.existsSync(value)) throw new Error(`Prepare island textures first: ${value}`);
const scene = {
  schema: 1, camera: { position: [18, 11.85, 39], target: [18, 11.85, 29], fov: 65 },
  environment: { sky_top: [0.12, 0.33, 0.78], sky_horizon: [0.62, 0.78, 0.92], exposure: 0.85 },
  entities: [{ id: 1, components: [{ type: "Weather" }] }, { id: 2, components: [terrain] }, { id: 4, components: [{ type: "TerrainCavityProbe" }] }]
};
function run(name) {
  fs.writeFileSync(path.join(fixture, "scene.json"), JSON.stringify(scene));
  const dump = path.join(out, `${name}.json`);
  const result = spawnSync(player, [fixture, "--headless", "--validation", "--tools", tools, "--frames", "4", "--dt", "0.0166666667",
    "--width", "960", "--height", "540", "--screenshot", path.join(out, `${name}.png`), "--dump-components", dump],
    { windowsHide: true, encoding: "utf8", timeout: 240000, env: { ...process.env, VK_ADD_LAYER_PATH: path.join(tools, "vvl"), SGPU_TOOL_DIR: tools } });
  const log = (result.stdout || "") + (result.stderr || "");
  fs.writeFileSync(path.join(out, `${name}.log`), log);
  const stats = /SGPU_RESULT (\{.*\})/.exec(log);
  if (result.status !== 0 || !stats || JSON.parse(stats[1]).validation_errors || /\[error\]|\berror:/i.test(log)) throw new Error(`${name}: ${log}`);
  const probe = JSON.parse(fs.readFileSync(dump, "utf8")).find(x => x.type === "TerrainCavityProbe");
  if (!probe || probe.Samples < 1) throw new Error("Terrain probe did not run after the real GPU bake.");
  console.log(name, JSON.stringify(probe));
  return probe;
}
const solid = run("cavity-solid");
scene.entities.push({ id: 3, position: [18, 10.2, 31], components: [{ type: "CaveShelter" }] });
const carved = run("cavity-carved");
function assert(condition, message) { if (!condition) throw new Error(message); }
assert(solid.InteriorAir < -1 && carved.InteriorAir > .5, "Excavation must replace actual terrain solid with interior air.");
assert(carved.RoofSolid < -0.2 && carved.FloorSolid < -0.05, "Excavation must retain a solid roof and floor.");
function boundaryDistance(origin, direction, maxDistance) {
  let a = 0, b = 0;
  for (let t = .02; t <= maxDistance; t += .02) {
    if (voidDistance(...origin.map((v, i) => v + direction[i] * t)) >= 0) { b = t; break; }
    a = t;
  }
  if (!b) return -1;
  for (let i = 0; i < 20; i++) { const m = (a + b) * .5; if (voidDistance(...origin.map((v, k) => v + direction[k] * m)) >= 0) b = m; else a = m; }
  return (a + b) * .5;
}
assert(solid.EnterRay < 3 && carved.EnterRay > 9 && Math.abs(carved.EnterRay - boundaryDistance([0, 1.65, -7], [0, 0, 1], 20)) < .06,
  "Entrance ray must pass through the hillside and hit the organic back wall shared with the authoring tools.");
assert(carved.ExitRay < 0, "A ray from inside must see out through the entrance.");
assert(Math.abs(carved.FloorRay - 1.8) < 0.04 && Math.abs(carved.CeilingRay - boundaryDistance([0, 1.8, 0], [0, 1, 0], 7)) < .05,
  "Interior rays must hit the carved uneven floor and ceiling.");
assert(Math.abs(carved.RoofRay - (20 - carved.RoofWalk)) < 0.05, "A downward ray above the cave must still hit the outer hill roof.");
assert(Math.abs(carved.FloorWalk - 10.2) < 0.002 && carved.RoofWalk > 16, "Walking must distinguish cave floor from hilltop at the same XZ.");
assert(Math.max(...carved.Widths) - Math.min(...carved.Widths) > 1.5 && Math.max(...carved.Crowns) - Math.min(...carved.Crowns) > .7
  && Math.max(...carved.Floors) - Math.min(...carved.Floors) > .06, "The actual GPU chamber must vary substantially in width, ceiling and floor along its depth.");
assert(carved.EntranceVegetation === 0, "Grass must not grow on the removed entrance surface.");
assert(carved.BroadPhaseMismatches === 0, "Conservative cave bounds must preserve inside/outside classification.");
assert(carved.RimNear > .9 && carved.RimFar === 0 && carved.RimRoof === 0, "Rock blending must remain near the cave rim and leave distant terrain and the hill crest unchanged.");
scene.camera = { position: [18, 11.85, 32], target: [18, 11.85, 27], fov: 75 };
run("cavity-interior");
console.log("PASS: actual terrain CSG, inside/outside ray traversal, roof/floor solidity, layered walking and vegetation; no lining meshes present, validation clean.");
