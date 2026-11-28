// Actual GSharp displaced mesh, native ID readback, and GPU triangle/continuous-height agreement.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const here = path.dirname(fileURLToPath(import.meta.url));
const native = path.resolve(here, "../..");
const repo = native;
const out = path.join(here, "out/patch");
const fixture = path.join(out, "fixture"), code = path.join(fixture, "Code");
const tools = path.join(native, ".toolchain");
const build = path.dirname(process.env.SGPU_TEST_PLAYER || path.join(native, "tests/out/spaceflight-build/sgpu-player.exe"));
fs.mkdirSync(code, { recursive: true });
for (const name of ["PlanetSpace.gs", "IslandPlanet.gs", "PlanetGeography.gs", "PlanetTerrain.gs", "PlanetTerrainPatch.gs", "Isl.gs"])
  fs.copyFileSync(path.join(native, "examples/island-gs/Code", name), path.join(code, name));
fs.copyFileSync(path.join(here, "Code/PatchProbe.gs"), path.join(code, "PatchProbe.gs"));
fs.writeFileSync(path.join(code, "Dependencies.gs"), `using static Sandbox.Gpu.Glsl;
public struct Env { public float Night; }
public struct Surf { public Vector3 Albedo; public Vector3 N; }
public static class Weather { public static Env Read() => new Env(); }
public static class CaveShelter { public static float VoidDistance(Vector3 p) => 1e20f; }
public static class Light {
 public static Vector3 SunColor(Env e) => new Vector3(1f);
 public static Vector3 SunDirection(Vector3 p) => PlanetSpace.DirectionToLocal(p, Isl.SunDir);
 public static Vector3 SkyIrradiance(Env e, Vector3 n) => new Vector3(.2f);
 public static Vector3 Fog(Env e, Vector3 c, float t, Vector3 d) => c;
}
public sealed class Terrain : GpuComponent {
 [State] public int Unused;
 public Surf RemoteMaterial(Vector3 p, Vector3 n, Vector3 ray, float t, float pixel, Vector4 biome) => new Surf { Albedo = new Vector3(.5f), N = PlanetSpace.NormalToLocal(p,n) };
 public static Vector3 LightSurface(Env e, Vector3 p, Surf s, Vector3 v, float a, float b) => s.Albedo;
}
public static class PlanetSky {
 public static float Altitude(Vector3 p, float r) => PlanetSpace.ToLocalAt(p,r).y;
 public static bool ShellSpan(Vector3 p, Vector3 d, float r, float h, out float first, out float last) {
  float b=dot(p,d)+r*d.y, c=dot(p,p)+2f*r*p.y-h*(2f*r+h), disc=b*b-c;
  first=1e30f; last=-1e30f; if(disc<0f)return false;
  float s=sqrt(disc);first=-b-s;last=-b+s;return last>0f;
 }
}
`);
const scene = { schema: 1, camera: { position: [0,10,0], target: [0,0,1] },
  materials: [{ name: "ground", color: [1,1,1,1] }],
  meshes: [{ name: "patch", primitive: "strips", count: 2048, levels: 32, size: [20000,20000,20000] }],
  entities: [
    { id: 1, components: [{ type: "IslandPlanet" }] },
    { id: 2, components: [{ type: "PatchProbe" }] },
    { id: 3, components: [{ type: "Terrain" }] },
    { id: 27, components: [{ type: "PlanetGeography" }] },
    { id: 28, components: [{ type: "PlanetTerrain", Visible: false }] },
    { id: 29, mesh: "patch", material: "ground", castShadows: false, components: [{ type: "PlanetTerrainPatch" }] }
  ] };
fs.writeFileSync(path.join(fixture, "scene.json"), JSON.stringify(scene));
fs.writeFileSync(path.join(fixture, "project.json"), JSON.stringify({ sgpu: { scene: "scene.json", components: "Code" } }));

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { windowsHide: true, encoding: "utf8", timeout: 180000, ...options });
  if (result.status !== 0) throw Error((result.stdout || "") + (result.stderr || "") + String(result.error || ""));
  return result.stdout || "";
}
run(path.join(repo, "build/gsharp/gsc.exe"), [code, "--out", path.join(out, "compiled"), "--project", fixture]);
if (process.argv.includes("--prepare-only")) { console.log(`Prepared patch fixture: ${fixture}`); process.exit(0); }
const flags = JSON.parse(fs.readFileSync(path.join(build, "obj/src/game/program.o.flags"), "utf8")).filter(x => x !== "-Werror");
const zig = path.join(tools, "zig/zig.exe"), object = path.join(out, "patch_test.o"), executable = path.join(out, "patch_test.exe");
run(zig, ["cc", ...flags, "-c", path.join(here, "patch_test.c"), "-o", object]);
const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]);
const objects = walk(path.join(build, "obj")).filter(p => p.endsWith(".o") && !p.includes(path.sep + "player" + path.sep));
run(zig, ["cc", "-target", "x86_64-windows-gnu", "-g", "-o", executable, object, ...objects, "-luser32", "-lgdi32", "-lws2_32", "-lwinmm", "-lole32", "-lshell32"]);
const active = run("powershell.exe", ["-NoProfile", "-Command", "@(Get-Process sgpu-player -ErrorAction SilentlyContinue).Count"]);
if (Number(active.trim())) throw Error("GPU lane occupied; preserve the preview.");
const log = run(executable, [tools, fixture, out], { env: { ...process.env,
  SGPU_GSC: path.join(repo, "build/gsharp/gsc.exe"), VK_ADD_LAYER_PATH: path.join(tools, "vvl") } });
fs.writeFileSync(path.join(out, "patch.log"), log);
console.log(log);
const probe = JSON.parse(fs.readFileSync(path.join(out, "patch.json"), "utf8")).find(x => x.type === "PatchProbe");
const float = bits => new Float32Array(new Uint32Array([bits]).buffer)[0];
const result = { samples: probe?.Samples, invalid: probe?.Invalid,
  maximumError: float(probe?.MaximumErrorBits), maximumCloseError: float(probe?.MaximumCloseErrorBits) };
console.log(result);
if (!probe || result.samples < 63488 || result.invalid || result.maximumCloseError > .1 || result.maximumError > 1)
  throw Error("Raster height must stay close to the real walking surface, particularly within eight metres of the player.");
console.log("PASS: native raster ground visibility, disabled negative control, and GPU triangle/height agreement.");
