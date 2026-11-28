#!/usr/bin/env node
// Actual GSharp ship, player and planet controller; fixed keyboard input, no production state writes.
// --prepare-only copies/compiles fixtures without starting Vulkan. The fixture omits unrelated island art.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const here = path.dirname(fileURLToPath(import.meta.url));
const native = path.resolve(here, "../..");
const repo = native;
const island = path.join(native, "examples/island-gs");
const output = path.join(here, "out/flight");
const fixture = path.join(output, "fixture");
const code = path.join(fixture, "Code");
const tools = path.join(native, ".toolchain");
const executable = process.env.SGPU_TEST_PLAYER || path.join(native, "build/sgpu-player.exe");
const prepareOnly = process.argv.includes("--prepare-only");
const orbitOnly = process.argv.includes("--orbit-only");
const remoteOnly = process.argv.includes("--remote-only");
const physicsOnly = process.argv.includes("--physics-only");
fs.mkdirSync(code, { recursive: true });
if (physicsOnly && fs.existsSync(path.join(code, "ShipMesh.gs"))) fs.unlinkSync(path.join(code, "ShipMesh.gs"));
for (const name of ["IslandShip.gs", "ShipMesh.gs", "IslandPlayer.gs", "PlanetBody.gs", "PlanetSpace.gs", "IslandPlanet.gs", "PlanetGeography.gs", "Isl.gs", "WalkableDeck.gs", "CaveShelter.gs"])
  if (!physicsOnly || name !== "ShipMesh.gs") fs.copyFileSync(path.join(island, "Code", name), path.join(code, name));
fs.copyFileSync(path.join(here, "Code/FlightProbe.gs"), path.join(code, "FlightProbe.gs"));
if (remoteOnly) {
  const playerPath = path.join(code, "IslandPlayer.gs");
  const original = fs.readFileSync(playerPath, "utf8");
  if (!original.includes("new Vector2( 69f, 61f )")) throw Error("The fixture must change only the player's initial preset position.");
  fs.writeFileSync(playerPath, original.replace("new Vector2( 69f, 61f )", "new Vector2( 349f, -2198f )"));
}
fs.writeFileSync(path.join(code, "Dependencies.gs"), `
public struct Env { public float Night; }
public static class PlanetRenderBridge { public static void SetFrame(float a,float b,Vector3 c,Vector3 d,Vector3 e,Vector3 f) {} }
public static class Weather { public static Env Read() => new Env(); }
public static class NuclearWarhead {
  public static Vector3 Irradiance(Vector3 world, Vector3 normal) => Vector3.Zero;
  public static Vector3 IrradianceOn(int body, Vector3 world, Vector3 normal) => Vector3.Zero;
}
public static class Light {
  public static Vector3 SunColor(Env e) => new Vector3(1f,1f,1f);
  public static Vector3 SkyEnvironment(Env e, Vector3 d) => new Vector3(.1f,.2f,.3f);
  public static Vector3 Fog(Env e, Vector3 c, float t, Vector3 d) => c;
}
public static class PlanetSky { public static Vector3 Background(Env e, Vector3 p, Vector3 d, float pixel) => new Vector3(.1f,.2f,.3f); }
public sealed class Prop : GpuComponent {
  [Property] public float CollisionRadius { get; set; }
  [Property] public float Height { get; set; }
}
public sealed class Ocean : GpuComponent {
  [State] public float Unused;
  public float WaterHeight(Vector2 p) => 0f;
}
`);
const mesh = path.resolve(island, "../ringgate/Assets/ringdata/ships.bin").replaceAll("\\", "/");
const scene = { schema: 1, camera: { position: [69, 6, 61], target: [60, 6, 59], fov: 72 }, entities: [
  { id: 101, components: [{ type: "PlanetBody", Home: true, Center: [0,-1300,0], Radius: 1300 }] },
  { id: 1, components: [{ type: "IslandPlanet" }] },
  { id: 2, components: [{ type: "IslandShip", Meshes: mesh, ShowControls: false, ...(remoteOnly ? { ParkXZ: [340,-2200] } : {}) }] },
  { id: 3, components: [{ type: "IslandPlayer" }] },
  { id: 4, components: [{ type: "FlightProbe" }] },
  { id: 5, components: [{ type: "PlanetGeography" }] }
] };
fs.writeFileSync(path.join(fixture, "scene.json"), JSON.stringify(scene));
fs.writeFileSync(path.join(fixture, "project.json"), JSON.stringify({ sgpu: { scene: "scene.json", components: "Code", tickRate: 60 } }));
const compile = spawnSync(path.join(repo, "build/gsharp/gsc.exe"), [code, "--out", path.join(output, "compiled"), "--project", fixture],
  { encoding: "utf8", windowsHide: true, timeout: 120000 });
if (compile.status !== 0) throw new Error((compile.stdout || "") + (compile.stderr || ""));
if (prepareOnly) {
  console.log(`CPU compiled actual flight fixture: ${fixture}`);
  process.exit(0);
}
const activePlayers = spawnSync("powershell.exe", ["-NoProfile", "-Command",
  "@(Get-Process sgpu-player -ErrorAction SilentlyContinue).Count"], { encoding: "utf8", windowsHide: true });
if (activePlayers.status || Number(activePlayers.stdout.trim())) throw Error("GPU lane occupied; preserve the running preview.");

function assert(value, message) { if (!value) throw new Error(message); }
function run(name, frames, input) {
  const dump = path.join(output, `${name}.json`);
  const result = spawnSync(executable, [fixture, "--headless", "--validation", "--tools", tools,
    "--width", "96", "--height", "54", "--frames", String(frames), "--dt", "0.0166666667",
    "--input", input.join(";"), "--dump-components", dump],
  { encoding: "utf8", windowsHide: true, timeout: 240000,
    env: { ...process.env, SGPU_GSC: path.join(repo, "build/gsharp/gsc.exe"), SGPU_TOOL_DIR: tools, VK_ADD_LAYER_PATH: path.join(tools, "vvl") } });
  const log = (result.stdout || "") + (result.stderr || "");
  fs.writeFileSync(path.join(output, `${name}.log`), log);
  const match = /SGPU_RESULT (\{.*\})/.exec(log);
  assert(result.status === 0 && match && !JSON.parse(match[1]).validation_errors, `${name}: native failure\n${log}`);
  const dumpData = JSON.parse(fs.readFileSync(dump, "utf8"));
  const probe = dumpData.find(c => c.type === "FlightProbe");
  const ship = dumpData.find(c => c.type === "IslandShip");
  const player = dumpData.find(c => c.type === "IslandPlayer");
  assert(probe && ship && player && probe.Ticks >= frames - 2 && probe.CameraSamples >= frames - 2, "Actual controllers/probe must run every frame.");
  assert(probe.Invalid === 0 && probe.MaxAxisError < .002 && probe.MaxCameraAxisError < .002, "Ship and camera axes must remain finite and orthonormal.");
  assert(probe.MaxFeetError < .002 && probe.MaxRemapResidual < .08, "Walker and ship must share the chart, with no fold teleport beyond actual velocity.");
  assert(probe.MinimumClearance >= 3.28, "The actual ship must never penetrate planetary ground or sea clearance.");
  console.log(name, JSON.stringify({ probe, ship: { Piloting: ship.Piloting, Velocity: ship.Velocity, Altitude: ship.Altitude }, player: { Feet: player.Feet, OnGround: player.OnGround } }));
  return { probe, ship, player };
}

if (remoteOnly) {
  const remote = run("remote-landing", 1100, ["2:70:down", "3:70:up", "5:32:down", "185:32:up",
    "210:17:down", "750:17:up", "800:70:down", "801:70:up", "850:87:down", "1050:87:up"]);
  assert(remote.probe.FlightTicks > 750 && remote.probe.MaximumAltitude > 4 && remote.probe.Landings === 1,
    "Remote dry land must allow actual boarding, ascent, descent and F landing.");
  assert(!remote.ship.Piloting && remote.player.OnGround && remote.probe.WalkTicks > 250,
    "The actual walker must resume after landing on the remote continent.");
  assert(remote.probe.MinimumWalkingChartRadius > 2000 && remote.probe.MaxGroundError < .03,
    "Remote walking must use the shared continent height without the old 650 m island clamp.");
  assert(Math.hypot(remote.player.Feet[0] - remote.ship.LandedFeet[0], remote.player.Feet[2] - remote.ship.LandedFeet[2]) > 4,
    "The walker must move several metres after leaving the ship.");
  console.log("PASS: real remote boarding, gentle-ground landing and walking on the persistent global geography.");
  process.exit(0);
}

if (!orbitOnly) {
  const roundtrip = run("roundtrip", 1960, ["2:70:down", "3:70:up", "5:32:down", "605:32:up",
    "70:85:down", "71:85:up", "200:85:down", "201:85:up", "610:70:down", "611:70:up",
    "620:17:down", "1800:17:up", "1900:70:down", "1901:70:up"]);
  assert(roundtrip.probe.FlightTicks > 1000 && roundtrip.probe.MaximumAltitude > 45 && roundtrip.probe.HighLandRejects === 1,
    "Boarding, liftoff and rejected high-altitude exit must be exercised.");
  assert(roundtrip.probe.FlatTicks > 30, "Low-altitude flight must use the local flat presentation.");
  assert(roundtrip.probe.Landings === 1 && !roundtrip.ship.Piloting && roundtrip.player.OnGround,
    "Return must land and restore the real walking controller.");

  const vertical = run("vertical", 260, ["2:70:down", "3:70:up", "5:38:down", "190:38:up", "30:67:down", "31:67:up", "200:67:down", "201:67:up"]);
  assert(vertical.probe.FlightTicks > 250 && vertical.ship.Piloting, "Vertical camera rotation and cockpit/chase transitions must execute in flight.");
  assert(vertical.probe.MaxVerticalForward > .99, "Camera stability must be checked while the ship actually points through vertical.");
}

// Genuine space altitude, a complete U cycle while above 2 km, then descend to the original dry landing site.
const orbit = run("orbit-return", 6000, ["2:70:down", "3:70:up", "5:32:down", "2105:32:up",
  "2120:85:down", "2121:85:up", "2250:85:down", "2251:85:up", "2300:70:down", "2301:70:up",
  "2350:17:down", "5800:17:up", "5900:70:down", "5901:70:up"]);
assert(orbit.probe.MaximumAltitude >= 2000 && orbit.probe.SpaceTicks > 200 && orbit.probe.SpaceFlatTicks > 30 && orbit.probe.SpaceCurvedTicks > 60,
  "Flight must reach real space altitude and complete flat/spherical projection there.");
assert(orbit.probe.HighLandRejects === 1 && orbit.probe.LowestAfterSpace < 3.4 && orbit.probe.Landings === 1 && !orbit.ship.Piloting && orbit.player.OnGround,
  "Spaceflight must reject high exits, descend to ground and restore walking at the island.");

// A fast tangent pass from the day hemisphere toward the night hemisphere. No position/state injection.
const hemisphere = run("hemisphere", 2900, ["2:70:down", "3:70:up", "5:32:down", "1905:32:up",
  "1950:87:down", "1950:16:down", "2700:87:up", "2700:16:up"]);
assert(hemisphere.probe.MaximumAltitude >= 2000 && hemisphere.probe.MaximumChartRadius > 650 && hemisphere.probe.PathLength > 3000,
  "Spaceflight must travel beyond the walking island extent without a hidden chart clamp.");
assert(hemisphere.probe.MaximumSunCosine > .2 && hemisphere.probe.MinimumSunCosine < -.1,
  "Actual flight must traverse radial directions on both day and night hemispheres.");
console.log("PASS: actual boarding, orbital ascent, space fold/unfold, hemisphere transit, ground clearance, landing return and stable flight camera.");
