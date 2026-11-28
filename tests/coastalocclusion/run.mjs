#!/usr/bin/env node
// Real CoastalOcclusion kernel and lookup, flat terrain and authored proxy metadata; no art assets required.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
const here = path.dirname(fileURLToPath(import.meta.url));
const native = path.resolve(here, "../..");
const out = path.join(here, "out"), fixture = path.join(out, "fixture"), tools = path.join(native, ".toolchain");
const player = process.env.SGPU_TEST_PLAYER || path.join(native, "build/sgpu-player.exe");
fs.mkdirSync(path.join(fixture, "Code"), { recursive: true });
fs.copyFileSync(path.join(native, "examples/island-gs/Code/CoastalOcclusion.gs"), path.join(fixture, "Code/CoastalOcclusion.gs"));
fs.copyFileSync(path.join(here, "Code/OcclusionProbe.gs"), path.join(fixture, "Code/OcclusionProbe.gs"));
fs.writeFileSync(path.join(fixture, "Code/Support.gs"), `using static Sandbox.Gpu.Glsl;
public static class Isl { public static Vector3 FromSbox( Vector3 p ) => sgFromSbox( p ); }
public sealed class Terrain : GpuComponent {
  [State] public int Unused;
  public float HeightAt( Vector2 p ) => 0f;
}
public sealed class Prop : GpuComponent {
  [Property] public int Kind { get; set; }
  [Property] public float Height { get; set; }
  [Property] public float FootprintRadius { get; set; }
  [Property] public float CollisionRadius { get; set; }
  [Property] public bool SnapToTerrain { get; set; } = true;
  [Property] public bool TerrainDrape { get; set; }
}
`);
fs.writeFileSync(path.join(fixture, "project.json"), JSON.stringify({ sgpu: { scene: "scene.json", components: "Code", tickRate: 60 } }));
const scene = { schema: 1, camera: { position: [0, 3, 8], target: [0, 0, 0] }, entities: [
  { id: 1, components: [{ type: "Terrain" }] }, { id: 2, components: [{ type: "CoastalOcclusion" }] },
  { id: 3, components: [{ type: "OcclusionProbe" }] }
] };
let id = 10;
function prop(position, overrides = {}) {
  scene.entities.push({ id: id++, position, components: [{ type: "Prop", Kind: 0, Height: 2, FootprintRadius: 1, CollisionRadius: .8, SnapToTerrain: true, ...overrides }] });
}
prop([0, 0, 0], { Kind: 1, Height: 8, FootprintRadius: .8 });
prop([0, 0, 24], { Kind: 1, Height: 8, FootprintRadius: .28 });
for (const x of [-24.5, -24, -23.5]) prop([x, 0, -24], { Kind: 1, Height: 8, FootprintRadius: .8 });
prop([24, 0, 0]);
prop([40, 0, 0], { SnapToTerrain: false, Height: 8, FootprintRadius: 2 });
prop([56, 0, 0], { Height: .15, FootprintRadius: 3 });
prop([72, 0, 0], { SnapToTerrain: false, Height: 2.5, FootprintRadius: 3 });
prop([88, 0, 0], { Height: 3, FootprintRadius: 2.5, CollisionRadius: 0 });
prop([104, 0, 0], { TerrainDrape: true });
prop([120, 3, 0]);
function assert(ok, message) { if (!ok) throw new Error(message); }
function run(name) {
  fs.writeFileSync(path.join(fixture, "scene.json"), JSON.stringify(scene));
  const dump = path.join(out, `${name}.json`);
  const child = spawnSync(player, [fixture, "--headless", "--validation", "--tools", tools, "--width", "64", "--height", "36",
    "--frames", "24", "--dt", "0.0166666667", "--dump-components", dump],
    { windowsHide: true, encoding: "utf8", timeout: 180000, env: { ...process.env, VK_ADD_LAYER_PATH: path.join(tools, "vvl"), SGPU_TOOL_DIR: tools } });
  const log = (child.stdout || "") + (child.stderr || "");
  fs.writeFileSync(path.join(out, `${name}.log`), log);
  const match = /SGPU_RESULT (\{.*\})/.exec(log);
  assert(!child.error && child.status === 0 && match && JSON.parse(match[1]).validation_errors === 0 && !/\[error\]|\berror:/i.test(log), `${name}: native failure\n${log}`);
  const data = JSON.parse(fs.readFileSync(dump, "utf8"));
  const probe = data.find(c => c.type === "OcclusionProbe"), field = data.find(c => c.type === "CoastalOcclusion");
  assert(probe?.Samples > 10, `${name}: probe must run after the actual field bake.`);
  console.log(name, JSON.stringify(probe));
  return { probe, field };
}
if (process.argv.includes("--prepare-only")) {
  fs.writeFileSync(path.join(fixture, "scene.json"), JSON.stringify(scene));
  console.log(`Prepared without GPU execution: ${fixture}`);
  process.exit(0);
}
const active = run("active"), a = active.probe;
assert(active.field.Bakes === 1 && active.field.BakeCount === 0 && active.field.Ready, "Field must bake once and stop dispatching after initialization.");
assert(a.Early === 1 && a.TreeGround > .62 && a.TreeGround < .95 && a.TreeMiddle < .98, "The initialized tree must occlude ground/skylight; startup must return neutral visibility.");
assert(a.TreeTop === 1 && a.DeckTop === 1 && a.BelowGround === 1, "Crown tops, elevated decks and below-heightfield cave interiors must stay unaffected.");
assert(a.Downward > a.TreeGround && a.PalmMiddle > a.TreeMiddle && a.DenseGrove >= .62 && a.DenseGrove < a.TreeGround,
  "Directional weighting, porous palms, overlapping crowns and the visibility floor must hold.");
assert(a.RockGround > .7 && a.RockGround < .95, "A seated solid footprint must contribute restrained ground contact.");
for (const key of ["FixedDetail", "FlatDetail", "Painting", "OpenFurniture", "DrapedDetail", "FloatingContact", "Outside", "Empty"])
  assert(a[key] === 1, `${key} must not create false ambient occlusion (${a[key]}).`);
scene.entities.find(e => e.id === 2).components[0].Active = false;
const disabled = run("disabled");
assert(disabled.field.Bakes === 0 && disabled.probe.TreeGround === 1 && disabled.probe.RockGround === 1, "Disabled field must be neutral and do no bake work.");
scene.entities = scene.entities.filter(e => e.id !== 2);
const absent = run("absent");
assert(absent.probe.TreeGround === 1 && absent.probe.RockGround === 1, "Missing field must use the static neutral fallback.");
console.log("PASS: native one-time coastal bake, height/normal response, porous canopy, exclusions and disabled/absent fallbacks; validation clean.");
