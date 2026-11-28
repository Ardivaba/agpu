#!/usr/bin/env node
// Native GPU movement regression for the island landing: real player input and state, without graphics or props.
// node tests/islandlanding/run.mjs
// Exercises unmodified IslandPlayer/Isl/WalkableDeck/CaveShelter sources. It does not verify visuals or prop collision.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const here = path.dirname(fileURLToPath(import.meta.url));
const native = path.resolve(here, "../..");
const repo = native;
const island = path.join(native, "examples/island-gs");
const out = path.join(here, "out");
const fixture = path.join(out, "fixture");
const tools = path.join(native, ".toolchain");
const player = process.env.SGPU_TEST_PLAYER || path.join(native, "build/sgpu-player.exe");
const compiler = path.join(repo, "build/gsharp/gsc.exe");
const env = { ...process.env, SGPU_GSC: compiler, VK_ADD_LAYER_PATH: path.join(tools, "vvl"), SGPU_TOOL_DIR: tools };
fs.mkdirSync(path.join(fixture, "Code"), { recursive: true });
for (const file of ["IslandPlayer.gs", "Isl.gs", "WalkableDeck.gs", "CaveShelter.gs", "PlanetBody.gs", "PlanetSpace.gs", "IslandPlanet.gs"])
  fs.copyFileSync(path.join(island, "Code", file), path.join(fixture, "Code", file));
fs.copyFileSync(path.join(here, "Code/LandingProbe.gs"), path.join(fixture, "Code/LandingProbe.gs"));
fs.copyFileSync(path.join(here, "Code/CaveProbe.gs"), path.join(fixture, "Code/CaveProbe.gs"));
fs.copyFileSync(path.join(here, "Code/ApproachProbe.gs"), path.join(fixture, "Code/ApproachProbe.gs"));
// These cases only cover the protected Tidewatch area, where global geography exactly preserves Isl.Height.
fs.writeFileSync(path.join(fixture, "Code/PlanetGeography.gs"), `public static class PlanetGeography {
  public static float Height(Vector2 p) => Isl.Height(p);
  public static float HeightOn(PlanetBody body, Vector3 canonical) {
    var chart = body.ToChart(canonical); return Isl.Height(new Vector2(chart.x,chart.z));
  }
}`);
fs.writeFileSync(path.join(fixture, "Code/PlanetRenderBridge.gs"), `public static class PlanetRenderBridge {
  public static void SetFrame(float a,float b,Vector3 c,Vector3 d,Vector3 e,Vector3 f) {}
}`);
// No instances are placed: satisfy optional player queries without importing graphics and texture dependencies.
fs.writeFileSync(path.join(fixture, "Code/Prop.gs"), `public sealed class Prop : GpuComponent {
  [Property] public float CollisionRadius { get; set; }
  [Property] public float Height { get; set; }
}`);
fs.writeFileSync(path.join(fixture, "Code/Ocean.gs"), `public sealed class Ocean : GpuComponent {
  [State] public float Unused;
  public float WaterHeight( Vector2 p ) => 0f;
}`);
fs.writeFileSync(path.join(fixture, "Code/IslandShip.gs"), `public sealed class IslandShip : GpuComponent {
  [State] public bool Piloting;
  [State] public bool Ready;
  [State] public int BodyId;
  [State] public Vector3 FlightPosition;
  [State] public int LandingTick = -1;
  [State] public Vector3 LandedFeet;
  [State] public float LandedYaw;
  [State] public Vector3 LandedCanonicalFeet;
  [State] public Vector3 LandedHeading;
  public Vector3 ChartPosition() => Vector3.Zero;
}`);
fs.writeFileSync(path.join(fixture, "project.json"), JSON.stringify({ sgpu: { scene: "scene.json", components: "Code", tickRate: 60 } }));
const scene = {
  schema: 1,
  camera: { position: [91, 3.45, 50], target: [77, 1, 50], fov: 72 },
  entities: [
    { id: 1, components: [{ type: "IslandPlayer" }, { type: "LandingProbe" }] },
    { id: 2, position: [77, 1.8, 50], components: [{ type: "WalkableDeck", Direction: [1, 0], Length: 19, Width: 3, RampLength: 3, Rise: 1, StairSteps: 6 }] },
    { id: 9000, components: [{ type: "PlanetBody", Home: true, Center: [0,-1300,0], Radius: 1300 }] },
    { id: 9001, components: [{ type: "IslandPlanet" }] }
  ]
};
fs.writeFileSync(path.join(fixture, "scene.json"), JSON.stringify(scene));
const compile = spawnSync(compiler, [path.join(fixture, "Code"), "--out", path.join(out, "movement-compiled"), "--project", fixture],
  { encoding: "utf8", windowsHide: true, timeout: 120000 });
fs.writeFileSync(path.join(out, "movement-compile.log"), (compile.stdout || "") + (compile.stderr || ""));
if (compile.status !== 0) throw Error("GSharp movement fixture failed; see movement-compile.log");
if (process.argv.includes("--prepare-only")) {
  console.log(`CPU compiled movement fixture: ${fixture}`);
  process.exit(0);
}

function run(name, frames, input) {
  const active = spawnSync("powershell.exe", ["-NoProfile", "-Command",
    "@(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -match '^sgpu-player$|^native.*_test$' }).Count"],
    { encoding: "utf8", windowsHide: true });
  if (active.status || Number(active.stdout.trim())) throw Error("Preserve active GPU jobs; request the lane first.");
  const runtimeScene = structuredClone(scene);
  if (!runtimeScene.entities.some(entity => entity.id === 9000))
    runtimeScene.entities.push({ id: 9000, components: [{ type: "PlanetBody", Home: true, Center: [0,-1300,0], Radius: 1300 }] },
      { id: 9001, components: [{ type: "IslandPlanet" }] });
  fs.writeFileSync(path.join(fixture, "scene.json"), JSON.stringify(runtimeScene));
  const dump = path.join(out, `${name}.json`);
  if (fs.existsSync(dump)) fs.unlinkSync(dump);
  const result = spawnSync(player, [fixture, "--headless", "--validation", "--tools", tools,
    "--width", "64", "--height", "36", "--dt", "0.0166666667", "--frames", String(frames),
    "--input", input.join(";"), "--dump-components", dump], { env, windowsHide: true, encoding: "utf8", timeout: 180000 });
  const log = (result.stdout || "") + (result.stderr || "");
  fs.writeFileSync(path.join(out, `${name}.log`), log);
  const stats = /SGPU_RESULT (\{.*\})/.exec(log);
  if (result.status !== 0 || !stats || JSON.parse(stats[1]).validation_errors || /\berror:/i.test(log))
    throw new Error(`${name}: native run failed (${result.status}): ${log}`);
  const data = JSON.parse(fs.readFileSync(dump, "utf8"));
  const actual = data.find(x => x.type === "IslandPlayer");
  if (!actual?.CanonicalReady || actual.BodyId !== 9000 || JSON.parse(stats[1]).ticks !== frames)
    throw Error(`${name}: actual canonical home player must run every requested tick.`);
  return { player: data.find(x => x.type === "IslandPlayer"), probe: data.find(x => x.type === "LandingProbe"), cave: data.find(x => x.type === "CaveProbe"), approach: data.find(x => x.type === "ApproachProbe") };
}
function assert(ok, message) { if (!ok) throw new Error(message); }
function preset(view) {
  const input = [];
  for (let i = 0; i < view; i++) input.push(`${2 + i * 2}:86:down`, `${3 + i * 2}:86:up`);
  return input;
}
function look(frame, currentYaw, targetYaw) { return `${frame}:m:${(currentYaw - targetYaw) / 0.0022}:0`; }

// Pier preset -> walk west down every stair to the beach -> reverse and ascend -> cross all four modules.
const walk = run("walk", 800, [...preset(6), look(14, Math.atan2(-29, 18), -Math.PI / 2),
  "15:87:down", "345:87:up", "370:83:down", "790:83:up"]);
console.log("walk", JSON.stringify(walk));
assert(walk.probe.MinWalkX < 77 && walk.probe.MaxWalkX > 95, "Walk must reach the beach and cross all four pier sections.");
assert(walk.probe.WalkTicks > 400 && walk.probe.MaxFootError < 0.002, "Grounded feet must follow the actual walking surface.");
assert(walk.probe.AscendedTreads === 63, "Actual player must make grounded contact with all six stair treads while ascending.");
assert(walk.player.Feet[1] > 1.79 && walk.player.Feet[1] < 1.81 && walk.player.OnGround, "Player must finish on the upper deck.");
for (let i = 0; i < 6; i++) {
  const expected = Math.max(walk.probe.Terrain[i], 0.8 + (i + 1) / 6);
  assert(Math.abs(walk.probe.Treads[i] - expected) < 0.002, `Tread ${i + 1} must match the generated stair mesh.`);
}
assert(walk.probe.OutsideError < 0.002 && walk.probe.UnderGroundError < 0.002, "Outside and below the deck must retain the island's ground height.");

// Lagoon preset -> swim diagonally through the pier footprint, approaching underneath its seaward end.
const swim = run("swim", 970, [...preset(3), look(9, Math.atan2(-42, -3), Math.atan2(-28, -7)), "10:87:down"]);
console.log("swim", JSON.stringify(swim));
assert(swim.probe.UnderTicks > 100 && swim.probe.UnderBadTicks === 0, "Swimmer must pass under the pier without snapping up or becoming grounded.");
assert(swim.player.Feet[0] > 80 && swim.player.Feet[0] < 96 && Math.abs(swim.player.Feet[2] - 50) < 1.5,
  "Swimmer must finish inside the pier footprint.");
assert(swim.player.Feet[1] < 0 && swim.player.Swim > 0.99 && !swim.player.OnGround, "Player must finish swimming beneath the deck.");
console.log("PASS: native stair ascent, deck traversal, footprint boundaries and swimming underneath; Vulkan validation clean.");

// The same controller walks into a cave side wall, jumps near its lower arch and then slides toward the mouth.
scene.entities = [{ id: 1, components: [{ type: "IslandPlayer" }, { type: "CaveProbe" }] },
  { id: 3, position: [18, 10.2, 31], components: [{ type: "CaveShelter" }] }];
fs.writeFileSync(path.join(fixture, "scene.json"), JSON.stringify(scene));
const cave = run("cave", 260, [...preset(8), look(18, Math.PI, Math.PI / 2),
  "19:87:down", "100:32:down", "102:32:up", "140:68:down", "230:87:up", "230:68:up"]);
console.log("cave", JSON.stringify(cave));
const c = cave.cave;
const near = (a, b, epsilon = 0.003) => Math.abs(a - b) < epsilon;
assert(near(c.Entry[0], 18, .03) && near(c.Entry[2], 31, .03), "Open entrance must admit a movement through the mouth.");
assert(c.Side[0] > 20 && c.Side[0] < 23.5 && c.SideClearance > -.02 && c.SideClearance < .04,
  "Long sweep must contact the actual organic side instead of tunnelling through the hill.");
assert(c.Back[2] > 26 && c.Back[2] < 30 && c.BackClearance > -.02, "Curved back wall must stop a long inward movement.");
assert(c.Slide[0] > 20 && c.Slide[0] < 23.5 && c.Slide[2] > 31.5, "Organic side-wall collision must preserve tangential movement.");
assert(near(c.OutsideFront[0], 82) && near(c.OutsideFront[2], 55), "Movement outside the entrance must stay unchanged.");
assert(c.Ceiling[1] > 12 && c.Ceiling[1] < 13 && c.CeilingClearance > -.02 && near(c.Above[1], 21),
  "Jumping head must stop at the organic ceiling; points above the hill must stay above.");
assert(near(c.InsideSky, 0.24) && c.EntranceSky > 0.9 && near(c.OutsideSky, 1) && near(c.RoofSky, 1), "Ambient shelter must fade through the mouth and leave outdoors/roof unaffected.");
assert(c.MaxPlayerX > 20 && c.MaxPlayerX < 23.5 && c.MaxPlayerY > 10.3 && c.MaxPlayerY < 12.5 && c.MinPlayerClearance > -.025 && c.WallContacts > 30,
  "Actual controller must contact the organic wall, jump and slide without penetrating its body clearance.");
assert(cave.player.Feet[2] > 33 && cave.player.OnGround, "Actual controller must slide along the curved side toward the entrance.");
console.log("PASS: native organic cave entry, back/side collision, sliding, ceiling and ambient shelter; actual player exercised.");

scene.entities = [{ id: 1, components: [{ type: "IslandPlayer" }, { type: "ApproachProbe" }] },
  { id: 3, position: [18, 10.2, 31], components: [{ type: "CaveShelter" }] }];
fs.writeFileSync(path.join(fixture, "scene.json"), JSON.stringify(scene));
// Walk from the arrival viewpoint into the cut approach, turn sideways and keep pushing into its terrain wall.
const approach = run("approach", 330, [...preset(7), look(16, Math.atan2(-1, -13), Math.PI), "17:87:down", "117:87:up",
  look(150, Math.PI, Math.PI / 2), "152:87:down"]);
console.log("approach", JSON.stringify(approach));
assert(approach.approach.Samples > 200 && approach.approach.MinZ < 37.1 && approach.approach.MinZ > 36.7,
  "Player must enter the cut approach before testing its side wall.");
assert(approach.approach.MaxX > 20.5 && approach.approach.MaxX < 23.5 && approach.approach.MaxY < 10.31 && approach.approach.MinY > 10.09,
  "Sideways movement from the excavated approach must stop at its wall without teleporting to the hill roof.");
console.log("PASS: actual player remains on the cave approach floor when walking into the terrain cut's side wall.");
