#!/usr/bin/env node
// Actual ID/depth readback, including the editor's separate per-view Unrolled override.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const native = path.resolve(here, "../..");
const out = path.join(here, "out/culling");
const fixture = path.join(out, "fixture");
const code = path.join(fixture, "Code");
const build = path.dirname(path.resolve(process.env.SGPU_TEST_PLAYER || path.join(native, "tests/out/multiplanet-final-build/sgpu-player.exe")));
const tools = path.join(native, ".toolchain");
fs.mkdirSync(code, { recursive: true });
fs.copyFileSync(path.join(here, "Code/CullingMesh.gs"), path.join(code, "CullingMesh.gs"));
for (const name of ["PlanetSpace.gs", "PlanetBody.gs", "IslandPlanet.gs", "PlanetRenderBridge.gs", "planet_render_bridge.glsl"])
  fs.copyFileSync(path.join(native, "examples/island-gs/Code", name), path.join(code, name));
fs.writeFileSync(path.join(code, "Dependencies.gs"), `using static Sandbox.Gpu.Glsl;
public static class Isl {
  public const float Inch = .0254f;
  public static Vector3 FromSbox(Vector3 p) => sgFromSbox(p);
  public static Vector3 ToSbox(Vector3 p) => sgToSbox(p);
  public static Vector3 DirToSbox(Vector3 p) => sgDirToSbox(p);
  public static Vector3 DirFromSbox(Vector3 p) => sgDirFromSbox(p);
}
public sealed class IslandShip : GpuComponent { [State] public bool Ready; [State] public bool Piloting; [State] public Vector3 FlightPosition; }
public sealed class IslandPlayer : GpuComponent {
  [Property] public bool CanonicalReady { get; set; }
  [Property] public Vector3 CanonicalFeet { get; set; }
}
`);
const radius = 300;
const centre = [radius * Math.sin(400 / radius), radius * (Math.cos(400 / radius) - 1), 0];
const scene = { schema: 1, camera: { position: [centre[0], centre[1] + 8, 35], target: centre, fov: 35, near: .1, far: 200 },
  environment: { ambient: [0,0,0], sky_top: [0,0,0], sky_horizon: [0,0,0],
    sun: { direction: [-.4,-1,-.2], intensity: 1, shadows: true, shadow_distance: 80 }, fog: { density: 0 } },
  materials: [{ name: "red", color: [1,0,0,1] }],
  meshes: [{ name: "box", primitive: "box", size: [6,6,6] }],
  entities: [
    { id: 20, components: [{ type: "IslandPlayer" }] },
    { id: 21, components: [{ type: "IslandPlanet", PlanetRadius: radius, FlatAltitude: -1000, GlobeAltitude: -900 }] },
    { id: 22, mesh: "box", material: "red", position: [400,0,0], castsShadow: true, components: [{ type: "CullingMesh" }] },
    { id: 100, components: [{ type: "PlanetBody", Center: [0,-radius,0], Radius: radius, Home: true }] }
  ] };
fs.writeFileSync(path.join(fixture, "scene.json"), JSON.stringify(scene));
fs.writeFileSync(path.join(fixture, "project.json"), JSON.stringify({ sgpu: { scene: "scene.json", components: "Code" } }));
// The real traced ship must also honour a view override; unlike custom meshes its pose is cached by OnUpdate.
const shipFixture = path.join(out, "ship-fixture"), shipCode = path.join(shipFixture, "Code");
fs.mkdirSync(shipCode, { recursive: true });
for (const name of ["IslandShip.gs", "ShipMesh.gs", "PlanetSpace.gs", "PlanetBody.gs", "IslandPlanet.gs", "PlanetRenderBridge.gs", "planet_render_bridge.glsl", "Isl.gs"])
  fs.copyFileSync(path.join(native, "examples/island-gs/Code", name), path.join(shipCode, name));
fs.writeFileSync(path.join(shipCode, "Dependencies.gs"), `
public struct Env { public float Night; }
public static class Weather { public static Env Read() => new Env(); }
public static class NuclearWarhead {
  public static Vector3 Irradiance(Vector3 world, Vector3 normal) => Vector3.Zero;
  public static Vector3 IrradianceOn(int bodyId, Vector3 world, Vector3 normal) => Vector3.Zero;
}
public static class Light {
  public static Vector3 SunColor(Env e) => new Vector3(1f);
  public static Vector3 Fog(Env e, Vector3 color, float distance, Vector3 ray) => color;
}
public static class PlanetSky { public static Vector3 Background(Env e, Vector3 p, Vector3 d, float pixel) => new Vector3(.1f,.2f,.3f); }
public static class PlanetGeography {
  public static float Height(Vector2 p) => 0f;
  public static float HeightOn(PlanetBody body, Vector3 p) => 0f;
}
public static class CaveShelter { public static float VoidDistance(Vector3 p) => 1e20f; }
public sealed class IslandPlayer : GpuComponent {
  [State] public bool Placed; [State] public Vector3 Feet;
  [State] public bool CanonicalReady; [State] public Vector3 CanonicalFeet;
}
public sealed class Prop : GpuComponent { [Property] public float CollisionRadius { get; set; } }
`);
const shipScene = structuredClone(scene);
shipScene.entities = [
  { id: 21, components: [{ type: "IslandPlanet", PlanetRadius: 300, FlatAltitude: -1000, GlobeAltitude: -900 }] },
  { id: 22, components: [{ type: "IslandShip", ParkXZ: [400,0], ParkYaw: 0, ShowControls: false,
    Meshes: path.resolve(native, "examples/ringgate/Assets/ringdata/ships.bin").replaceAll("\\", "/") }] },
  { id: 100, components: [{ type: "PlanetBody", Center: [0,-300,0], Radius: 300, Home: true }] }
];
fs.writeFileSync(path.join(shipFixture, "scene.json"), JSON.stringify(shipScene));
fs.writeFileSync(path.join(shipFixture, "project.json"), JSON.stringify({ sgpu: { scene: "scene.json", components: "Code" } }));
if (process.argv.includes("--prepare-only")) {
  console.log(`Prepared: ${fixture}`);
  process.exit(0);
}
function run(command, args, extra = {}) {
  const r = spawnSync(command, args, { windowsHide: true, stdio: "inherit", ...extra });
  if (r.status !== 0) throw new Error(`${command} exited ${r.status}`);
}
const flags = JSON.parse(fs.readFileSync(path.join(build, "obj/src/game/program.o.flags"), "utf8")).filter(x => x !== "-Werror");
const zig = path.join(tools, "zig/zig.exe");
const obj = path.join(out, "culling_test.o");
const executable = path.join(out, "culling_test.exe");
run(zig, ["cc", ...flags, "-c", path.join(here, "culling_test.c"), "-o", obj]);
const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]);
const objects = walk(path.join(build, "obj")).filter(file => file.endsWith(".o") && !file.includes(path.sep + "player" + path.sep));
run(zig, ["cc", "-target", "x86_64-windows-gnu", "-g", "-o", executable, obj, ...objects, "-luser32", "-lgdi32", "-lws2_32", "-lwinmm", "-lole32", "-lshell32"]);
if (process.argv.includes("--build-only")) process.exit(0);
const guard = spawnSync("powershell.exe", ["-NoProfile", "-Command", "@(Get-Process sgpu-player -ErrorAction SilentlyContinue).Count"], { encoding: "utf8", windowsHide: true });
if (guard.status || Number(guard.stdout.trim())) throw new Error("GPU lane occupied; preserve existing preview.");
const checked = spawnSync(executable, [tools, fixture, out, shipFixture], { windowsHide: true, encoding: "utf8", timeout: 240000, env: { ...process.env,
  SGPU_GSC: path.resolve(native, "../build/gsharp/gsc.exe"), VK_ADD_LAYER_PATH: path.join(tools, "vvl") } });
const log = (checked.stdout || "") + (checked.stderr || "");
fs.writeFileSync(path.join(out, "run.log"), log);
process.stdout.write(log);
if (checked.error || checked.status !== 0) throw checked.error || new Error(`Culling regression exited ${checked.status}`);
