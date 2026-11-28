#!/usr/bin/env node
// Isolated full-island tide captures, or a warmed ABBA GPU comparison. Never modifies the source project.
// node examples/island-gs/tools/review-tide.mjs <label> [--bench] [--quick] [--720p] [--prepare-only] [--shared-gpu]
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repo = path.resolve(project, "../..");
const flags = new Set(process.argv.slice(2).filter(arg => arg.startsWith("--")));
const labels = process.argv.slice(2).filter(arg => !arg.startsWith("--"));
const help = `Usage: node tools/review-tide.mjs <label> [--bench] [--quick] [--720p] [--prepare-only] [--shared-gpu]
Default: HD day arrival, night arrival, night pier, wake at frame 540 and fade at frame 840.
--quick: only the night wake capture. --bench: four 960-frame runs, enabled/disabled/disabled/enabled.
--prepare-only: prepare isolated fixtures and manifest without launching Vulkan.
--shared-gpu: explicitly allow a concurrent native player; benchmark results are marked provisional.
SGPU_TEST_PLAYER overrides the player; SGPU_GPU_DRIVER records a manually supplied driver version.`;
if (flags.has("--help")) { console.log(help); process.exit(0); }
for (const flag of flags) if (!["--bench", "--quick", "--720p", "--prepare-only", "--shared-gpu"].includes(flag)) throw new Error(`Unknown option ${flag}\n${help}`);
const label = labels[0] || "tide-review";
if (labels.length > 1 || !/^[a-z0-9_-]+$/i.test(label)) throw new Error(`Invalid label.\n${help}`);
if (flags.has("--bench") && flags.has("--quick")) throw new Error("--quick selects one visual capture; benchmark always runs all four ABBA cases.");
const bench = flags.has("--bench");
const width = flags.has("--720p") ? 1280 : 1920, height = flags.has("--720p") ? 720 : 1080;
const tools = path.join(repo, ".toolchain");
const player = path.resolve(process.env.SGPU_TEST_PLAYER || path.join(repo, "build/sgpu-player.exe"));
const out = path.join(repo, "tests/out/island-tide", label);
const snapshot = `${new Date().toISOString().replace(/[:.]/g, "-")}-${process.pid}`;
const fixtureRoot = path.join(out, "fixtures", snapshot);
const slash = p => p.replaceAll("\\", "/");
const digest = data => crypto.createHash("sha256").update(data).digest("hex");
const inputPier = [...Array.from({ length: 6 }, (_, i) => `${2 + i * 2}:86:1;${3 + i * 2}:86:0`), "14:m:-461.501178:0"].join(";");
// Native mouse motion converts Y before GSharp reads iMouseDelta: positive input tilts this camera down.
const inputWake = `${inputPier};240:87:1;500:87:0;515:m:-1427.996661:109.090909`;
const clearWeather = "0:49:1;1:49:0";
const assetExtension = /\.(?:png|jpe?g|tga|hdr|exr|ktx2?|dds|glb|gltf|wav|ogg|mp3)$/i;
const sourceHashes = {}, assetPaths = new Set();

function read(relative) {
  const data = fs.readFileSync(path.join(project, relative));
  sourceHashes[slash(relative)] = digest(data);
  return data.toString("utf8");
}
function absoluteAsset(value) {
  if (!assetExtension.test(value) || /^(?:image|builtin|https?|data):/i.test(value)) return value;
  const candidates = [path.resolve(project, value)];
  let parent = project;
  for (let i = 0; i < 4; i++) { parent = path.dirname(parent); candidates.push(path.resolve(parent, value)); }
  const resolved = candidates.find(p => fs.existsSync(p) && fs.statSync(p).isFile());
  if (!resolved) throw new Error(`Missing island asset: ${value}. Prepare the README's asset catalogs first.`);
  assetPaths.add(resolved);
  return slash(resolved);
}
function rewriteJson(value) {
  if (typeof value === "string") return absoluteAsset(value);
  if (Array.isArray(value)) return value.map(rewriteJson);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, rewriteJson(child)]));
  return value;
}
function sourceTree(relative) {
  const files = {};
  for (const entry of fs.readdirSync(path.join(project, relative), { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const name = path.join(relative, entry.name);
    if (entry.isDirectory()) Object.assign(files, sourceTree(name));
    else if (/\.(gs|glsl)$/i.test(name)) files[name] = read(name).replace(/"([^"\r\n]+)"/g, (literal, value) => `"${absoluteAsset(value)}"`);
  }
  return files;
}
// Keep the read API used by Ocean, but remove all simulation, kernels and emitter references in the off fixture.
// Merely removing the scene entity leaves the engine's text-based particle detection active.
const disabledTide = `public sealed class BioTide : GpuComponent
{
  [State] public int Unused;
  [Property] public bool Active { get; set; }
  [Property] public float Gain { get; set; }
  public Vector3 Emission( Env e, Vector2 p, float depth, float distance ) => Vector3.Zero;
  public float GlowAt( Vector2 p ) => 0f;
  public Vector4 FieldAt( Vector2 p ) => Vector4.Zero;
  public Vector2 Current( Vector2 p ) => Vector2.Zero;
}
`;

const originalProject = JSON.parse(read("project.json"));
const originalScene = rewriteJson(JSON.parse(read("scene.json")));
const sourceFiles = sourceTree("Code");
for (const pass of originalProject.renderpass || []) if (pass.file) sourceFiles[pass.file] = read(pass.file);
const bioFile = Object.keys(sourceFiles).find(name => /(?:^|[\\/])BioTide\.gs$/.test(name));
const tideEntities = originalScene.entities.filter(e => e.components?.some(c => c.type === "BioTide"));
if (!bioFile || tideEntities.length !== 1) throw new Error("Expected one BioTide source and scene entity. Finish the tide implementation before running this tool.");
// Night comes from the real Sun alone (Weather.NightAt): there is no sun override; night captures run the orbits (hold 9).
fs.mkdirSync(fixtureRoot, { recursive: true });

function prepare(name, night, enabled) {
  const dir = path.join(fixtureRoot, name);
  const scene = structuredClone(originalScene), config = structuredClone(originalProject);
  const files = { ...sourceFiles };
  let weather = 0;
  for (const entity of scene.entities) for (const component of entity.components || []) {
    if (component.type === "SolarSystem") weather++;
    if (component.type === "BioTide") component.Active = true;
  }
  if (weather !== 1) throw new Error("Expected exactly one SolarSystem component.");
  if (!enabled) {
    scene.entities = scene.entities.filter(e => !e.components?.some(c => c.type === "BioTide"));
    delete config.sgpu.particles;
    files[bioFile] = disabledTide;
    if (Object.values(files).some(text => /Particles\.|sgParticle|ParticleEmitter/.test(text)))
      throw new Error("The off fixture still activates native particle detection; its baseline would not measure the full feature cost.");
    if (scene.entities.some(e => e.components?.some(c => c.type === "ParticleEmitter")))
      throw new Error("Another emitter remains in the off fixture; review the benchmark scope.");
  }
  config.sgpu.scene = "scene.json";
  config.sgpu.components = "Code";
  for (const [name, text] of Object.entries(files)) {
    const destination = path.join(dir, name);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, text);
  }
  fs.writeFileSync(path.join(dir, "scene.json"), JSON.stringify(scene, null, 2) + "\n");
  fs.writeFileSync(path.join(dir, "project.json"), JSON.stringify(config, null, 2) + "\n");
  return { dir, night, enabled, codeHashes: Object.fromEntries(Object.entries(files).map(([name, text]) => [slash(name), digest(text)])) };
}
const fixtures = { on: prepare("night-on", true, true) };
if (bench) fixtures.off = prepare("night-off", true, false);
else if (!flags.has("--quick")) fixtures.day = prepare("day-on", false, true);
function competingPlayers() {
  if (process.platform !== "win32") return [];
  const command = "Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'sgpu-player.exe' } | Select-Object ProcessId,ExecutablePath,CommandLine | ConvertTo-Json -Compress";
  const query = spawnSync("powershell.exe", ["-NoProfile", "-Command", command], { windowsHide: true, encoding: "utf8", timeout: 15000 });
  if (query.status !== 0 || query.error) throw new Error("Could not inspect competing native players before the benchmark.");
  const data = query.stdout.trim() ? JSON.parse(query.stdout) : [];
  return Array.isArray(data) ? data : [data];
}
const sharedGpu = flags.has("--shared-gpu");
const initialCompetitors = bench && !flags.has("--prepare-only") ? competingPlayers() : [];
if (initialCompetitors.length && !sharedGpu) throw new Error(`Concurrent native player(s): ${initialCompetitors.map(p => p.ProcessId).join(", ")}. Close them yourself or explicitly use --shared-gpu for provisional measurements.`);
const manifest = {
  snapshot, mode: bench ? "benchmark" : "capture", source: project, sourceHashes, fixtures,
  assets: [...assetPaths].sort(), resolution: [width, height], dt: 1 / 60, warmupFrames: 240,
  player, playerSha256: fs.existsSync(player) ? digest(fs.readFileSync(player)) : null,
  platform: `${os.platform()} ${os.release()}`, driver: process.env.SGPU_GPU_DRIVER || "not recorded (set SGPU_GPU_DRIVER)",
  gpuContext: { shared: sharedGpu, competingNativePlayers: initialCompetitors,
    qualification: sharedGpu ? "Contended/provisional: concurrent interactive rendering can affect both timing and paired deltas. This is not an isolated frame-budget measurement." : "No competing native player detected; ordinary desktop GPU activity is not controlled." },
  baseline: "BioTide entity and sgpu.particles removed; BioTide source replaced by a zero-return read-API stub. Other code, scene and night settings match.",
  aggregation: "Comparison values are arithmetic means of the two run medians/p95 values; per-run windows remain available below.",
  input: `${clearWeather};${inputWake}`, results: []
};
const manifestPath = path.join(out, `${bench ? "benchmark" : "capture"}-${snapshot}.json`);
const save = () => fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
save();
if (flags.has("--prepare-only")) { console.log(`Prepared fixtures only: ${manifestPath}`); process.exit(0); }
if (!fs.existsSync(player)) throw new Error(`Player not found: ${player}`);

function summarize(rows, from, to) {
  const selected = rows.filter(r => r[0] >= from && r[0] < to && r[1] > 0);
  if (selected.length < (to - from) * 0.9) throw new Error(`Insufficient GPU timestamps in [${from}, ${to}).`);
  const quantile = (column, q) => {
    const values = selected.map(r => r[column]).sort((a, b) => a - b);
    const index = (values.length - 1) * q, low = Math.floor(index);
    return values[low] + (values[Math.ceil(index)] - values[low]) * (index - low);
  };
  return { from, to, samples: selected.length, gpuMedianMs: quantile(1, .5), gpuP95Ms: quantile(1, .95), wallMedianMs: quantile(2, .5), wallP95Ms: quantile(2, .95) };
}
function run(name, fixture, frames, input, screenshot) {
  const concurrentPlayers = bench ? competingPlayers() : [];
  if (concurrentPlayers.length && !sharedGpu) throw new Error(`Another native player started before ${name}; benchmark stopped without changing that process.`);
  const prefix = path.join(out, `${snapshot}-${name}`);
  const args = [fixture.dir, "--tools", tools, "--headless", "--validation", "--frames", String(frames),
    "--dt", "0.0166666667", "--width", String(width), "--height", String(height),
    "--input", `${clearWeather};${input}`, "--gpu-times", `${prefix}-times.txt`, "--dump-components", `${prefix}-state.json`];
  if (screenshot) args.push("--screenshot", `${prefix}.png`);
  console.log(`${name}: ${frames} frames at ${width}x${height}`);
  const env = { ...process.env, VK_ADD_LAYER_PATH: path.join(tools, "vvl"), SGPU_TOOL_DIR: tools };
  // A diagnostic skip/profiling override inherited from a developer shell must not alter either measured case.
  delete env.SGPU_PARTICLES_SKIP;
  delete env.SGPU_PARTICLES_PROFILE;
  const child = spawnSync(player, args, { windowsHide: true, encoding: "utf8", timeout: 600000, maxBuffer: 16 * 1024 * 1024, env });
  const log = (child.stdout || "") + (child.stderr || "");
  fs.writeFileSync(`${prefix}.log`, log);
  const match = /SGPU_RESULT (\{.*\})/.exec(log), stats = match ? JSON.parse(match[1]) : null;
  if (child.error || child.status !== 0 || !stats || stats.validation_errors !== 0 || stats.ok === false || /\[error\]|\berror:/i.test(log)
    || (screenshot && !fs.existsSync(`${prefix}.png`))) throw child.error || new Error(`${name} failed: see ${prefix}.log\n${log.slice(-4000)}`);
  const components = JSON.parse(fs.readFileSync(`${prefix}-state.json`, "utf8"));
  const walker = components.find(c => c.type === "IslandPlayer");
  if (!walker || !Array.isArray(walker.Feet) || walker.Feet.length !== 3 || walker.Feet.some(n => !Number.isFinite(n)))
    throw new Error(`${name}: missing or invalid player state.`);
  if (input === inputWake && (Math.abs(walker.Feet[0] - 91) > .2 || Math.abs(walker.Feet[2] - 61.7) > 1 || walker.Feet[1] > .3))
    throw new Error(`${name}: scripted wading route ended outside its expected shallows: ${walker.Feet}`);
  if (input === inputWake && (!Number.isFinite(walker.Pitch) || Math.abs(walker.Pitch + .28) > .01))
    throw new Error(`${name}: wake camera must look downward at pitch -0.28, received ${walker.Pitch}.`);
  const playerState = Object.fromEntries(["Feet", "Swim", "OnGround", "Yaw", "Pitch"].map(key => [key, walker[key]]));
  const result = { name, enabled: fixture.enabled, night: fixture.night, frames, stats, playerState, concurrentPlayers, log: `${prefix}.log`, screenshot: screenshot ? `${prefix}.png` : null };
  if (bench) {
    if (manifest.results.some(r => r.stats.device !== stats.device)) throw new Error("GPU device changed between benchmark runs.");
    if (manifest.results.some(r => r.playerState.Feet.some((value, axis) => Math.abs(value - walker.Feet[axis]) > .005)))
      throw new Error("Enabled and disabled runs followed different movement paths.");
    const rows = fs.readFileSync(`${prefix}-times.txt`, "utf8").trim().split(/\r?\n/).map(line => line.trim().split(/\s+/).map(Number));
    if (rows.some(row => row.length !== 3 || row.some(n => !Number.isFinite(n)))) throw new Error(`Invalid timestamp rows: ${prefix}-times.txt`);
    result.windows = Object.fromEntries(Object.entries({ warmed: [240, 960], moving: [300, 500], lingering: [540, 780], late: [840, 960] })
      .map(([key, range]) => [key, summarize(rows, ...range)]));
  }
  manifest.results.push(result); save();
  console.log(`${name}: ${stats.device}; validation=${stats.validation_errors}${bench ? `; warmed median=${result.windows.warmed.gpuMedianMs.toFixed(3)} ms` : `; ${prefix}.png`}`);
}

if (bench) {
  for (const [index, key] of ["on", "off", "off", "on"].entries()) run(`${index + 1}-${key}`, fixtures[key], 960, inputWake, false);
  manifest.comparison = Object.fromEntries(["warmed", "moving", "lingering", "late"].map(window => {
    const average = (enabled, field) => manifest.results.filter(r => r.enabled === enabled).reduce((sum, r) => sum + r.windows[window][field], 0) / 2;
    const on = average(true, "gpuMedianMs"), off = average(false, "gpuMedianMs");
    return [window, { enabledMedianMs: on, disabledMedianMs: off, deltaMs: on - off, deltaPercent: (on - off) / off * 100,
      enabledP95Ms: average(true, "gpuP95Ms"), disabledP95Ms: average(false, "gpuP95Ms") }];
  }));
  save(); console.log(JSON.stringify(manifest.comparison, null, 2));
} else if (flags.has("--quick")) run("wake", fixtures.on, 540, inputWake, true);
else {
  run("clear-arrival", fixtures.day, 300, "", true);
  run("night-arrival", fixtures.on, 300, "", true);
  run("night-pier", fixtures.on, 300, inputPier, true);
  run("wake", fixtures.on, 540, inputWake, true);
  run("fade", fixtures.on, 840, inputWake, true);
}
console.log(`Review manifest: ${manifestPath}`);
