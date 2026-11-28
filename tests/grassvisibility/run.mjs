#!/usr/bin/env node
// Real Grass + terrain kernels: cache invalidation and pixel equality against per-frame recomputation.
// Optional --reference old/Grass.gs also checks the exact previous single-pass implementation.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
const here = path.dirname(fileURLToPath(import.meta.url)), native = path.resolve(here, "../..");
const island = path.join(native, "examples/island-gs"), out = path.join(here, "out"), tools = path.join(native, ".toolchain");
const player = process.env.SGPU_TEST_PLAYER || path.join(native, "build/sgpu-player.exe");
const prepareOnly = process.argv.includes("--prepare-only");
const referenceIndex = process.argv.indexOf("--reference"), reference = referenceIndex >= 0 ? fs.readFileSync(process.argv[referenceIndex + 1], "utf8") : null;
const original = Object.fromEntries(fs.readdirSync(path.join(island, "Code")).filter(n => /\.(gs|glsl)$/.test(n)).map(n => [n, fs.readFileSync(path.join(island, "Code", n), "utf8")]));
function paths(source) { return source.replace(/"([^"\r\n]+\.(?:png|jpg|tga))"/gi, (_, name) => `"${path.resolve(island, name).replaceAll("\\", "/")}"`); }
// Script authored changes inside their owning components; GSharp deliberately prohibits foreign-field writes.
function instrument(file, source) {
  const marker = /(protected override void OnFixedUpdate\(\)\s*\{)/;
  if (file === "CaveShelter.gs") {
    const changes = `
    if (Time.Tick == 20) Width += 0.4f;
    if (Time.Tick == 24) WorldPosition += Isl.ToSbox(new Vector3(1f,0f,0f));
    if (Time.Tick == 32) ApproachLength += 0.5f;
    if (Time.Tick == 36) { Direction = new Vector2(0.1f,-1f); Height += 0.2f; }
    `;
    return marker.test(source) ? source.replace(marker, `$1${changes}`) : source.replace(/\}\s*$/, `protected override void OnFixedUpdate() {${changes}}\n}\n`);
  }
  if (file === "Terrain.gs") return source.replace(marker, "$1\nif (Time.Tick == 28) { BakeCount = 2048*2048; BiomeCount = 1024*1024; Ticks = 0; }");
  if (file === "Weather.gs") return source.replace(marker, "$1\nif (Time.Tick == 54) Clock += 120f;");
  return source;
}
function assert(ok, message) { if (!ok) throw new Error(message); }
function run(name, cached, oldSource = null, palms = false) {
  const fixture = path.join(out, name);
  fs.mkdirSync(path.join(fixture, "Code"), { recursive: true });
  for (const [file, source] of Object.entries(original)) fs.writeFileSync(path.join(fixture, "Code", file), paths(instrument(file, file === "Grass.gs" && oldSource ? oldSource : source)));
  if (palms) fs.writeFileSync(path.join(fixture, "Code/Palms.gs"), `public sealed class Palms : GpuComponent {
    public const int Count = 1;
    [Local, Size(1)] public Vector4[] Trees;
    protected override void OnFixedUpdate() { Trees[0] = new Vector4(18f,36f,0f,0f); if (Time.Tick == 10) Enabled = false; }
  }`);
  fs.copyFileSync(path.join(here, "Code/VisibilityProbe.gs"), path.join(fixture, "Code/VisibilityProbe.gs"));
  fs.copyFileSync(path.join(here, "Code/VisibilityAudit.gs"), path.join(fixture, "Code/VisibilityAudit.gs"));
  fs.writeFileSync(path.join(fixture, "project.json"), JSON.stringify({ sgpu: { scene: "scene.json", components: "Code", tickRate: 60, particles: { capacity: 4096 } } }));
  const scene = { schema: 1, camera: { position: [18, 11.85, 36], target: [18, 11.85, 30] }, entities: [
    { id: 1, components: [{ type: "Weather" }] }, { id: 2, components: [{ type: "Terrain" }] },
    { id: 3, components: [{ type: "Grass", ...(oldSource ? {} : { CacheTerrainShadows: cached }) }] },
    { id: 4, position: [18, 10.2, 31], components: [{ type: "CaveShelter" }] },
    { id: 5, components: [{ type: "VisibilityProbe" }] }
  ] };
  if (cached && !oldSource) scene.entities.push(
    { id: 6, components: [{ type: "Grass", CacheTerrainShadows: false, SunVis: "image:reference-sunvis:512x512", TerrainSunVis: "image:reference-terrain-sun:512x512" }] },
    { id: 7, components: [{ type: "VisibilityAudit" }] });
  if (palms) scene.entities.push({ id: 8, components: [{ type: "Palms" }] });
  fs.writeFileSync(path.join(fixture, "scene.json"), JSON.stringify(scene));
  if (prepareOnly) return null;
  const dump = path.join(out, `${name}.json`), screenshot = path.join(out, `${name}.png`);
  const child = spawnSync(player, [fixture, "--headless", "--validation", "--tools", tools, "--frames", "64", "--dt", "0.0166666667",
    "--width", "128", "--height", "128", "--dump-components", dump, "--screenshot", screenshot],
    { windowsHide: true, encoding: "utf8", timeout: 240000, env: { ...process.env, VK_ADD_LAYER_PATH: path.join(tools, "vvl"), SGPU_TOOL_DIR: tools } });
  const log = (child.stdout || "") + (child.stderr || ""); fs.writeFileSync(path.join(out, `${name}.log`), log);
  const match = /SGPU_RESULT (\{.*\})/.exec(log);
  assert(!child.error && child.status === 0 && match && JSON.parse(match[1]).validation_errors === 0 && !/\[error\]|\berror:/i.test(log), `${name}: native failure\n${log.slice(-5000)}`);
  const data = JSON.parse(fs.readFileSync(dump, "utf8")), grass = data.find(c => c.type === "Grass"), probe = data.find(c => c.type === "VisibilityProbe"), audit = data.find(c => c.type === "VisibilityAudit");
  assert(probe?.Samples === 64, `${name}: every scripted tick must run.`);
  if (cached && !oldSource) assert(audit?.Frames === 64 && audit.Mismatches === 0, `${name}: every shadow pixel must exactly match full recomputation on all 64 frames: ${JSON.stringify(audit)}`);
  console.log(name, JSON.stringify({ bakes: grass.TerrainShadowBakes, fullBakes: grass.TerrainShadowFullBakes, texels: grass.TerrainShadowTexels, count: grass.TerrainShadowCount, probe, audit }));
  return { grass, probe, png: fs.readFileSync(screenshot) };
}
function palmsRemoval() {
  const result = run("palms-removal", true, null, true);
  if (!prepareOnly) assert(result.grass.TerrainShadowBakes === 23 && result.grass.TerrainShadowFullBakes === 18,
    "Legacy palms must update live, then immediately clear their cached AO when disabled.");
}
if (process.argv.includes("--palms-only")) { palmsRemoval(); process.exit(0); }
const cached = run("cached", true), live = run("live", false);
if (prepareOnly) {
  if (reference) run("original", false, reference);
  console.log(`Prepared Grass reference fixtures under ${out}; no GPU work performed.`);
  process.exit(0);
}
assert(cached.grass.TerrainShadowBakes === 13 && cached.grass.TerrainShadowFullBakes === 8 && cached.grass.TerrainShadowCount === 0,
  "Cache must fully rebuild on initialization, authored/terrain edits and teleports (8 total), and scroll on five normal snaps in all four directions plus a diagonal.");
assert(cached.grass.TerrainShadowTexels === 2129856, "Only exposed strips must march during ordinary movement, counting a diagonal's shared corner once.");
assert(live.grass.TerrainShadowBakes === 64, "Reference must rebuild on every frame.");
assert(Math.abs(cached.probe.BeforeCloudChange - cached.probe.AfterCloudChange) > .001, "Moving clouds must still change visibility without rebuilding static shadows.");
assert(cached.png.equals(live.png), "Cached and live shadow maps must produce byte-identical PNGs after authored changes and cloud movement.");
if (reference) assert(cached.png.equals(run("original", false, reference).png), "Cached map must exactly match the previous single-pass implementation.");
palmsRemoval();
console.log("PASS: exact cached/live shadow pixels, authored invalidation, camera-snap behavior and live clouds; Vulkan validation clean.");
