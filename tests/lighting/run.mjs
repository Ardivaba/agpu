#!/usr/bin/env node
// Prepare isolated island projects; GPU work requires --bench, --captures or --accept.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const here = path.dirname(fileURLToPath(import.meta.url));
const native = path.resolve(here, "../.."), repo = native;
const project = path.join(native, "examples/island-gs"), prefix = "examples/island-gs/";
const argv = process.argv.slice(2), flags = new Set(argv.filter(a => a.startsWith("--")));
const label = argv.find(a => !a.startsWith("--")) || "lighting";
const option = (name, fallback) => argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3) || fallback;
const baselineRef = option("baseline", "af5927a82"), pair = option("pair", "both");
const resumeFile = option("resume", ""), frozenFile = option("manifest", "") || resumeFile;
const resumed = frozenFile ? JSON.parse(fs.readFileSync(path.resolve(frozenFile), "utf8")) : null;
const requestedView = option("view", ""), bench = flags.has("--bench"), captures = flags.has("--captures"), acceptance = flags.has("--accept");
const prepareOnly = flags.has("--prepare-only") || (!bench && !captures && !acceptance);
const validation = !flags.has("--no-validation");
const kernelIndirect = acceptance ? 1 : process.env.SGPU_KERNEL_INDIRECT === "0" ? 0 : 1;
const shared = flags.has("--shared-gpu"), width = Number(option("width", flags.has("--720p") ? "1280" : "1920"));
const height = Number(option("height", String(width * 9 / 16)));
const frames = 720, warmup = 240;
const player = path.resolve(process.env.SGPU_TEST_PLAYER || resumed?.player || path.join(native, "build/sgpu-player.exe"));
const dll = path.join(path.dirname(player), "sgpu.dll"), tools = path.join(native, ".toolchain");
const compiler = path.resolve(process.env.SGPU_GSC || path.join(repo, "build/gsharp/gsc.exe"));
const cache = path.join(here, "out/shared-spv");
const help = `node tests/lighting/run.mjs [label] [--prepare-only | --bench | --captures | --accept]
  --pair=both|bloom|all  --view=arrival|pier|grove|lamp|wake|cave-entry|cave-interior
  --width=1280 --height=768  --shared-gpu --no-validation
  --baseline=af5927a82  SGPU_TEST_PLAYER overrides build/sgpu-player.exe.
  --resume=<manifest.json> resumes unfinished captures from their immutable snapshot.
  --manifest=<manifest.json> uses an existing frozen snapshot for --accept.
  --accept tests day arrival, night wake and both cave views (or --view), returning exit 2 on any warmed GPU/wall overrun.
Default only prepares fixtures. --bench runs a separate ABBA for each selected comparison,
using the night lamp view unless --view changes it; --captures saves matched review views.
The baseline retains the committed bioluminescent tide. No production files are modified.`;
if (flags.has("--help")) { console.log(help); process.exit(0); }
for (const arg of flags) if (!["--prepare-only", "--bench", "--captures", "--accept", "--shared-gpu", "--720p", "--no-validation"].includes(arg)
  && !/^--(?:baseline|pair|view|resume|manifest|width|height)=/.test(arg)) throw new Error(`Unknown option ${arg}\n${help}`);
if (![width, height].every(n => Number.isInteger(n) && n >= 32 && n <= 8192)) throw new Error("Invalid capture dimensions.");
if (!/^[a-z0-9_-]+$/i.test(label) || !["both", "bloom", "all"].includes(pair)
  || (requestedView && !["arrival", "pier", "grove", "lamp", "wake", "cave-entry", "cave-interior"].includes(requestedView))) throw new Error(help);
if ([bench, captures, acceptance].filter(Boolean).length > 1) throw new Error("Run captures, benchmarks and acceptance separately.");
if (resumed && (resumed.player !== player || (!acceptance && (!captures || resumed.resolution[0] !== width || resumed.resolution[1] !== height))))
  throw new Error("Frozen snapshots require the recorded player; capture resume also requires its original resolution.");
if (acceptance && shared) throw new Error("Strict frame-budget acceptance requires an uncontended native-player lane.");
const slash = p => p.replaceAll("\\", "/");
const hash = data => crypto.createHash("sha256").update(data).digest("hex");
const fileHash = file => hash(fs.readFileSync(file));
const ensure = (ok, message) => { if (!ok) throw new Error(message); };
const compilerFiles = () => Object.fromEntries(fs.readdirSync(path.dirname(compiler)).filter(n => /\.(dll|exe|json)$/i.test(n)).sort()
  .map(n => [n, fileHash(path.join(path.dirname(compiler), n))]));
function git(args) {
  const r = spawnSync("git", args, { cwd: repo, windowsHide: true, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`git ${args[0]} failed: ${r.stderr}`);
  return r.stdout;
}
const baseline = resumed?.baseline || git(["rev-parse", "--verify", `${baselineRef}^{commit}`]).trim();
const stamp = resumed?.stamp || `${new Date().toISOString().replace(/[:.]/g, "-")}-${process.pid}`;
const out = resumed ? path.dirname(path.resolve(frozenFile)) : path.join(here, "out", label, stamp);
fs.mkdirSync(out, { recursive: true });
const assetPaths = new Set();
const extension = /\.(?:png|jpe?g|tga|hdr|exr|ktx2?|dds|glb|gltf|wav|ogg|mp3)$/i;
function asset(value) {
  if (!extension.test(value) || /^(?:image|builtin|https?|data):/i.test(value)) return value;
  const candidates = [path.resolve(project, value)];
  let parent = project;
  for (let i = 0; i < 4; i++) { parent = path.dirname(parent); candidates.push(path.resolve(parent, value)); }
  const found = candidates.find(p => fs.existsSync(p) && fs.statSync(p).isFile());
  if (!found) throw new Error(`Missing prepared asset: ${value}`);
  assetPaths.add(found);
  return slash(found);
}
function rewrite(value) {
  if (typeof value === "string") return asset(value);
  if (Array.isArray(value)) return value.map(rewrite);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, rewrite(v)]));
  return value;
}
function readVersion(ref) {
  const hashes = {};
  const read = relative => {
    const text = ref ? git(["show", `${ref}:${prefix}${slash(relative)}`]) : fs.readFileSync(path.join(project, relative), "utf8");
    hashes[slash(relative)] = hash(text);
    return text;
  };
  const walk = dir => fs.readdirSync(path.join(project, dir), { withFileTypes: true }).flatMap(e =>
    e.isDirectory() && !e.name.startsWith(".") ? walk(path.join(dir, e.name)) : e.isFile() ? [path.join(dir, e.name)] : []);
  const names = ref ? git(["ls-tree", "-r", "--name-only", ref, "--", `${prefix}Code`]).trim().split(/\r?\n/).map(p => p.slice(prefix.length)) : walk("Code");
  const config = JSON.parse(read("project.json")), scene = rewrite(JSON.parse(read("scene.json"))), files = {};
  for (const name of names.filter(n => /\.(?:gs|glsl)$/i.test(n)))
    files[name] = read(name).replace(/"([^"\r\n]+)"/g, (_, value) => `"${asset(value)}"`);
  for (const pass of config.renderpass || []) if (pass.file) files[pass.file] = read(pass.file);
  return { config, scene, files, hashes };
}
const current = resumed ? null : readVersion(null), previous = resumed ? null : readVersion(baseline);
const versions = { current, "bloom-off": current, baseline: previous };
const fixtures = resumed?.fixtures || {};
function prepare(variant, night, closeLamp) {
  const key = `${variant}-${night ? "night" : "day"}${closeLamp ? "-lamp" : ""}`;
  if (fixtures[key]) return fixtures[key];
  const source = versions[variant], config = structuredClone(source.config), scene = structuredClone(source.scene);
  const files = { ...source.files }, dir = path.join(out, "fixtures", key);
  scene.environment ||= {};
  if (variant === "current") scene.environment.bloom = { intensity: .12, threshold: .75, knee: .375, ...scene.environment.bloom, enabled: true };
  else scene.environment.bloom = { ...scene.environment.bloom, enabled: false };
  let weather = 0;
  for (const entity of scene.entities) for (const component of entity.components || [])
    if (component.type === "SolarSystem") { component.SunElevationTest = night ? -14 : 35; weather++; }
  if (weather !== 1) throw new Error(`${variant}: expected one SolarSystem component.`);
  if (closeLamp) {
    const name = Object.keys(files).find(n => /(?:^|[\\/])IslandPlayer\.gs$/.test(n));
    const branch = /else if \( view == 6 \) \{[^\r\n]*\}/;
    if (!name || !branch.test(files[name])) throw new Error(`${variant}: cannot locate the authored pier viewpoint.`);
    files[name] = files[name].replace(branch,
      "else if ( view == 6 ) { p = new Vector2( 86.4f, 49.4f ); target = new Vector2( 84.15f, 51.05f ); pitch = -0.25f; }");
  }
  config.sgpu.scene = "scene.json"; config.sgpu.components = "Code";
  for (const [name, text] of Object.entries(files)) {
    const dest = path.join(dir, name); fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.writeFileSync(dest, text);
  }
  fs.writeFileSync(path.join(dir, "project.json"), JSON.stringify(config, null, 2));
  fs.writeFileSync(path.join(dir, "scene.json"), JSON.stringify(scene, null, 2));
  return fixtures[key] = { variant, night, closeLamp, dir, bloom: scene.environment.bloom,
    sceneSha256: hash(fs.readFileSync(path.join(dir, "scene.json"))), projectSha256: hash(fs.readFileSync(path.join(dir, "project.json"))),
    codeHashes: Object.fromEntries(Object.entries(files).map(([name, text]) => [slash(name), hash(text)])) };
}
for (const variant of Object.keys(versions)) { prepare(variant, true, false); prepare(variant, false, false); prepare(variant, true, true); }
const pressV = count => Array.from({ length: count }, (_, i) => `${2 + i * 2}:86:1;${3 + i * 2}:86:0`).join(";");
const pier = pressV(6), wake = `${pier};14:m:-461.501178:0;240:87:1;500:87:0;515:m:-1427.996661:109.090909`;
const views = {
  arrival: { input: "", closeLamp: false }, pier: { input: pier, closeLamp: false },
  grove: { input: pressV(4), closeLamp: false }, lamp: { input: pier, closeLamp: true }, wake: { input: wake, closeLamp: false },
  "cave-entry": { input: pressV(7), closeLamp: false }, "cave-interior": { input: pressV(8), closeLamp: false }
};
const manifest = resumed || {
  stamp, baseline, source: project, mode: prepareOnly ? "prepare" : bench ? "benchmark" : acceptance ? "acceptance" : "captures", resolution: [width, height], validation,
  gpuContext: { shared, qualification: shared ? "Provisional: concurrent rendering is explicitly allowed." : "Competing players, native tests and managed test hosts are rejected; desktop GPU activity is not controlled." },
  player, playerSha256: fs.existsSync(player) ? hash(fs.readFileSync(player)) : null,
  dll, dllSha256: fs.existsSync(dll) ? hash(fs.readFileSync(dll)) : null,
  platform: `${os.platform()} ${os.release()}`, driver: process.env.SGPU_GPU_DRIVER || "not recorded",
  currentSourceHashes: current.hashes, baselineSourceHashes: previous.hashes, fixtures,
  assets: [...assetPaths].sort().map(file => ({ file, bytes: fs.statSync(file).size, modified: fs.statSync(file).mtime.toISOString(), sha256: fileHash(file) })),
  compiler, compilerHashes: compilerFiles(), shaderCache: cache,
  dt: 1 / 60, frames, warmup, comparisons: {}, results: [],
  scope: "Bloom: identical current sources and scene, only environment.bloom.enabled differs. All lighting: exact committed project/scene/GSharp/present sources from the baseline versus current. Tide remains in every case; all use the same native player and DLL.",
  timing: "GPU samples are the latest completed timestamp. Warmed window median/p95/p99, then arithmetic mean of the two run statistics per variant; no screenshot readback during benchmark. Fixed dt=1/60 performs one 60Hz simulation tick per rendered frame, more tick work than typical 120Hz render/60Hz simulation."
};
if (resumed) {
  manifest.gpuContext.resumedWithSharedGpu = shared;
  manifest.gpuContext.qualification = shared ? "Provisional: remaining captures explicitly allow concurrent rendering." : "Competing players, native tests and managed test hosts are rejected.";
}
const manifestFile = path.join(out, "manifest.json"), save = () => fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2));
// Earlier frozen manifests recorded code hashes but not rewritten scene/config hashes. Seal those once when
// adopting a clone, before its first strengthened run; never reinterpret an existing acceptance result as checked.
for (const fixture of Object.values(fixtures)) {
  for (const [name, expected] of Object.entries(fixture.codeHashes)) ensure(fileHash(path.join(fixture.dir, name)) === expected, `Frozen source changed: ${name}`);
  for (const [name, key] of [["scene.json", "sceneSha256"], ["project.json", "projectSha256"]]) {
    const actual = fileHash(path.join(fixture.dir, name));
    if (fixture[key]) ensure(fixture[key] === actual, `Frozen ${name} changed: ${fixture.dir}`);
    else { fixture[key] = actual; manifest.configurationSealedAt = new Date().toISOString(); }
  }
}
if (!manifest.compilerHashes) { manifest.compiler = compiler; manifest.compilerHashes = compilerFiles(); }
ensure(JSON.stringify(compilerFiles()) === JSON.stringify(manifest.compilerHashes), "GPU# compiler changed since snapshot; prepare a new manifest.");
manifest.shaderCache = cache;
manifest.lastKernelIndirectMode = kernelIndirect;
save();
console.log(`Prepared ${Object.keys(fixtures).length} fixtures: ${manifestFile}`);
if (prepareOnly) process.exit(0);
if (!manifest.playerSha256 || !manifest.dllSha256) throw new Error("Build native player/DLL first.");
function competitors() {
  if (process.platform !== "win32") return [];
  const query = spawnSync("powershell.exe", ["-NoProfile", "-Command",
    "Get-CimInstance Win32_Process | Where-Object { $_.Name -in @('sgpu-player.exe','sbox.exe') -or $_.Name -match '^(testhost(?:\\.x86)?|[a-z0-9_-]+_test)\\.exe$' } | Select-Object Name,ProcessId,ExecutablePath,CommandLine | ConvertTo-Json -Compress"],
    { windowsHide: true, encoding: "utf8", timeout: 15000 });
  if (query.status !== 0 || query.error) throw new Error("Cannot verify the GPU lane is free.");
  const value = query.stdout.trim() ? JSON.parse(query.stdout) : [];
  return Array.isArray(value) ? value : [value];
}
function summarize(rows, from = warmup, to = frames) {
  const window = rows.filter(r => r[0] >= from && r[0] < to && r[1] > 0);
  if (window.length < (to - from) * .9) throw new Error("Insufficient GPU samples.");
  const quantile = (column, q) => {
    const v = window.map(r => r[column]).sort((a, b) => a - b), at = (v.length - 1) * q;
    return v[Math.floor(at)] + (v[Math.ceil(at)] - v[Math.floor(at)]) * (at - Math.floor(at));
  };
  return { from, to, samples: window.length, gpuMedianMs: quantile(1, .5), gpuP95Ms: quantile(1, .95), gpuP99Ms: quantile(1, .99),
    maxGpuMs: quantile(1, 1), overBudgetFrames: window.filter(r => r[1] > 1000 / 120).length,
    wallOverBudgetFrames: window.filter(r => r[2] > 1000 / 120).length, budgetMs: 1000 / 120,
    wallMedianMs: quantile(2, .5), wallP95Ms: quantile(2, .95), wallP99Ms: quantile(2, .99), maxWallMs: quantile(2, 1) };
}
function verifyFixture(fixture) {
  for (const [name, expected] of Object.entries({ ...fixture.codeHashes, "scene.json": fixture.sceneSha256, "project.json": fixture.projectSha256 }))
    ensure(fileHash(path.join(fixture.dir, name)) === expected, `Frozen fixture changed: ${name}`);
  const scene = JSON.parse(fs.readFileSync(path.join(fixture.dir, "scene.json"), "utf8"));
  const config = JSON.parse(fs.readFileSync(path.join(fixture.dir, "project.json"), "utf8"));
  ensure(config.sgpu?.tickRate === 60 && config.sgpu?.particles?.capacity === 4096, "Expected 60 Hz island simulation and 4096-particle pool.");
  ensure((config.sgpu?.resolutionScale ?? config.resolutionScale ?? 1) === 1, "Acceptance requires native render resolution.");
  ensure(config.renderpass?.some(p => p.type === "image" && p.file === "present.glsl"), "Island presentation pass is missing.");
  ensure(scene.environment?.sun?.shadows === true && scene.environment?.shadows?.distance === 180, "Authored native shadows must remain enabled at 180 m.");
  ensure(fixture.variant !== "current" || (scene.environment?.bloom?.enabled === true && scene.environment.bloom.intensity === .12), "Current lighting must retain the authored bloom settings.");
  const authored = scene.entities.filter(e => e.enabled !== false).flatMap(e => (e.components || []).filter(c => c.enabled !== false).map(c => ({ ...c, entity: e.id })));
  const counts = {};
  for (const c of authored) counts[c.type] = (counts[c.type] || 0) + 1;
  for (const type of ["Terrain", "Grass", "Sky", "Ocean", "Sand", "Weather", "IslandPlayer", "BioTide", "CaveShelter", "WalkableDeck"])
    ensure(counts[type] === 1, `Expected one active ${type}, found ${counts[type] || 0}.`);
  if (fixture.variant !== "baseline") for (const type of ["CoastalOcclusion", "IslandLamp"]) ensure(counts[type] === 1, `Missing ${type}.`);
  ensure(counts.Prop >= 100 && Object.keys(scene.meshes || {}).length >= 40, "Full authored prop/mesh scene is required.");
  const emitters = authored.filter(c => c.type === "ParticleEmitter");
  ensure(emitters.length === 1 && emitters[0].Burst === 4096 && emitters[0].Reserve === 4096, "The living tide particle emitter is missing or changed.");
  for (const a of manifest.assets) ensure(fs.statSync(a.file).size === a.bytes && (a.sha256 ? fileHash(a.file) === a.sha256 : fs.statSync(a.file).mtime.toISOString() === a.modified), `Prepared asset changed: ${a.file}`);
  return { scene, config, authored, counts };
}
function verifyState(components, fixture, specification, viewName, night, count, stats, log) {
  ensure(stats.frames === count && stats.ticks === count && Math.abs(stats.time - count / 60) < .001, "Native frame/tick/time count differs from requested fixed-step run.");
  ensure(/particles: pool of 4096 particles[^\r\n]*1 emitter\(s\)/.test(log), "Native tide particle pool/emitter was not loaded.");
  const active = components.filter(c => c.alive && c.enabled), get = type => active.find(c => c.type === type), actualCounts = {};
  for (const c of active) actualCounts[c.type] = (actualCounts[c.type] || 0) + 1;
  for (const [type, expected] of Object.entries(specification.counts)) if (type !== "ParticleEmitter")
    ensure(actualCounts[type] === expected, `Runtime ${type}: expected ${expected} active components, found ${actualCounts[type] || 0}.`);
  const same = (a, b) => typeof b === "number" ? Number.isFinite(a) && Math.abs(a - b) <= Math.max(1e-4, Math.abs(b) * 1e-5)
    : Array.isArray(b) ? Array.isArray(a) && a.length === b.length && b.every((v, i) => same(a[i], v))
    : typeof b === "string" ? slash(String(a)).toLowerCase() === slash(b).toLowerCase() : a === b;
  for (const authored of specification.authored) {
    if (authored.type === "ParticleEmitter") continue;
    const actual = active.find(c => c.type === authored.type && c.entity === authored.entity);
    for (const [key, value] of Object.entries(authored)) {
      if (["type", "entity", "enabled"].includes(key) || typeof value === "string" && value.startsWith("image:")) continue;
      ensure(key in actual && same(actual[key], value), `Runtime setting changed: ${authored.type}#${authored.entity}.${key}`);
    }
  }
  const weather = get("Weather"), terrain = get("Terrain"), tide = get("BioTide"), ao = get("CoastalOcclusion");
  ensure(Math.abs(weather.NightBlend - (night ? 1 : 0)) < .001 && weather.Mode === 1, "Requested clear day/night (sun elevation) did not take effect.");
  ensure(terrain.Ticks === count && terrain.BakeCount === 0 && terrain.BiomeCount === 0, "Terrain did not complete its bake/simulation.");
  ensure(tide.Active && tide.NaturalExcitation && tide.Steps === count && tide.WorkCount === 512 * 512, "Living tide is not active at its full field size.");
  const cave = get("CaveShelter");
  if ("CacheRenderProfile" in cave) {
    const expectedProfile = specification.authored.find(c => c.type === "CaveShelter").CacheRenderProfile !== false;
    if (expectedProfile) ensure(cave.CacheRenderProfile === true && cave.ProfileReady && cave.ProfileBakes >= 1 && cave.ProfileBakeCount === 0,
      "The authored cave profile cache must be enabled, baked and idle during warmed acceptance.");
    else ensure(cave.CacheRenderProfile === false && cave.ProfileReady === false && cave.ProfileBakes === 0 && cave.ProfileBakeCount === 0,
      "The authored analytic cave must leave its profile cache disabled, unready and unbaked.");
  }
  if (fixture.variant !== "baseline") {
    ensure(ao.Active && ao.Ready && ao.Bakes === 1 && ao.BakeCount === 0, "Coastal ambient field did not complete its bake.");
  }
  const poses = {
    arrival: [0, 69, 61, Math.atan2(17, -11), -.04], pier: [6, 91, 50, Math.atan2(-29, 18), -.04],
    grove: [4, 33, 57, Math.atan2(-18, -14), .06], lamp: [6, 86.4, 49.4, Math.atan2(-2.25, 1.65), -.25],
    wake: [6, 91, 61.61036, Math.PI, -.28], "cave-entry": [7, 19, 42, Math.atan2(-1, -13), .08], "cave-interior": [8, 18, 32, Math.PI, .02]
  };
  const walker = get("IslandPlayer"), pose = poses[viewName];
  ensure(walker && Array.isArray(walker.Feet) && walker.Feet.every(Number.isFinite) && walker.Placed, "No valid placed player.");
  ensure(walker.View === pose[0] && Math.abs(walker.Feet[0] - pose[1]) < .02 && Math.abs(walker.Feet[2] - pose[2]) < .02
    && Math.abs(Math.atan2(Math.sin(walker.Yaw - pose[3]), Math.cos(walker.Yaw - pose[3]))) < .0002 && Math.abs(walker.Pitch - pose[4]) < .0002,
    `Requested ${viewName} camera was not reached: ${JSON.stringify({ Feet: walker.Feet, Yaw: walker.Yaw, Pitch: walker.Pitch, View: walker.View })}`);
  if (["pier", "lamp"].includes(viewName)) ensure(Math.abs(walker.Feet[1] - 1.8) < .01, "Pier camera must stand on the deck.");
  if (viewName === "wake") ensure(Math.abs(walker.Feet[1] + .22857) < .03, "Wake camera missed the expected wading endpoint.");
  return { walker, counts: actualCounts, nightBlend: weather.NightBlend, terrainTicks: terrain.Ticks, tideSteps: tide.Steps };
}
function run(name, variant, viewName, night, capture) {
  const concurrent = competitors();
  if (concurrent.length && !shared) throw new Error(`GPU lane occupied by ${concurrent.map(p => p.ProcessId).join(", ")}; no process was stopped.`);
  if (hash(fs.readFileSync(player)) !== manifest.playerSha256 || hash(fs.readFileSync(dll)) !== manifest.dllSha256)
    throw new Error("Native binaries changed after preparation; restart to keep comparisons matched.");
  ensure(JSON.stringify(compilerFiles()) === JSON.stringify(manifest.compilerHashes), "GPU# compiler changed during the review.");
  const view = views[viewName], fixture = prepare(variant, night, view.closeLamp), specification = verifyFixture(fixture);
  const dest = path.join(out, acceptance ? "acceptance" : "", name);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const count = capture ? viewName === "wake" ? 540 : 300 : frames;
  const args = [fixture.dir, "--tools", tools, "--cache", cache, "--headless", "--frames", String(count), "--dt", ".0166666667",
    "--width", String(width), "--height", String(height), "--input", `0:49:1;1:49:0;${view.input}`, "--dump-components", `${dest}-state.json`];
  if (validation) args.push("--validation");
  if (capture) args.push("--screenshot", `${dest}.png`); else args.push("--gpu-times", `${dest}-times.txt`);
  const env = { ...process.env, VK_ADD_LAYER_PATH: path.join(tools, "vvl"), SGPU_TOOL_DIR: tools,
    SGPU_GSC: compiler, SGPU_KERNEL_INDIRECT: String(kernelIndirect) };
  delete env.SGPU_PARTICLES_SKIP; delete env.SGPU_PARTICLES_PROFILE;
  delete env.SGPU_GPU_PROFILE; // instrumentation is for separate diagnosis, never a frame-budget measurement
  const identity = hash(JSON.stringify({ revision: 2, player: manifest.playerSha256, dll: manifest.dllSha256,
    compiler: manifest.compilerHashes, code: fixture.codeHashes, scene: fixture.sceneSha256, config: fixture.projectSha256,
    resolution: [width, height], count, validation, kernelIndirect, viewName, night, input: args[args.indexOf("--input") + 1] }));
  const resultFile = `${dest}.json`;
  if (acceptance && fs.existsSync(resultFile)) {
    const prior = JSON.parse(fs.readFileSync(resultFile, "utf8"));
    ensure(prior.identity === identity && prior.budget, `Stale acceptance result: ${resultFile}. Use a new snapshot/output directory.`);
    for (const [file, digest] of Object.entries(prior.outputHashes || {})) ensure(fileHash(file) === digest, `Acceptance evidence changed: ${file}`);
    console.log(`${name}: verified existing result (${prior.budget.passed ? "PASS" : "FAIL"}).`);
    return prior;
  }
  console.log(`${name}: ${count} frames, ${width}x${height}`);
  const r = spawnSync(player, args, { windowsHide: true, encoding: "utf8", timeout: 600000, maxBuffer: 16 * 1024 * 1024, env });
  const log = (r.stdout || "") + (r.stderr || ""); fs.writeFileSync(`${dest}.log`, log);
  const match = /SGPU_RESULT (\{.*\})/.exec(log), stats = match ? JSON.parse(match[1]) : null;
  if (r.error || r.status !== 0 || !stats || stats.validation_errors !== 0 || stats.ok === false || /\[error\]|\berror:/i.test(log))
    throw r.error || new Error(`${name} failed: ${dest}.log\n${log.slice(-3000)}`);
  const components = JSON.parse(fs.readFileSync(`${dest}-state.json`, "utf8"));
  const checked = verifyState(components, fixture, specification, viewName, night, count, stats, log), walker = checked.walker;
  const result = { name, identity, variant, view: viewName, night, resolution: [width, height], frames: count, concurrent, stats, validation,
    profiling: false, kernelIndirect, runtimeChecks: { counts: checked.counts, nightBlend: checked.nightBlend, terrainTicks: checked.terrainTicks, tideSteps: checked.tideSteps },
    player: Object.fromEntries(["Feet", "Yaw", "Pitch", "Swim"].map(k => [k, walker[k]])), log: `${dest}.log`, screenshot: capture ? `${dest}.png` : null };
  if (!capture) {
    const rows = fs.readFileSync(`${dest}-times.txt`, "utf8").trim().split(/\r?\n/).map(line => line.trim().split(/\s+/).map(Number));
    if (rows.some(row => row.length !== 3 || row.some(v => !Number.isFinite(v)))) throw new Error(`${name}: invalid timing data.`);
    ensure(rows.length === count && rows.every((row, i) => row[0] === i), `${name}: timing rows must cover every requested frame exactly once.`);
    ensure(rows.slice(warmup).every(row => row[1] > 0 && row[2] > 0), `${name}: missing warmed GPU/wall samples.`);
    result.warmed = summarize(rows);
    result.windows = { startup: summarize(rows, 0, 120), moving: summarize(rows, 240, 500), late: summarize(rows, 500, frames) };
    result.budget = { targetFps: 120, limitMs: 1000 / 120, from: warmup, to: count,
      gpuPassed: result.warmed.overBudgetFrames === 0, wallPassed: result.warmed.wallOverBudgetFrames === 0,
      passed: result.warmed.overBudgetFrames === 0 && result.warmed.wallOverBudgetFrames === 0,
      qualification: "Every warmed observed GPU sample and wall frame must meet 8.333 ms. GPU samples identify the latest completed frame; this finite run is not a guarantee for untested views or workloads." };
  }
  result.outputHashes = Object.fromEntries([`${dest}.log`, `${dest}-state.json`, ...(!capture ? [`${dest}-times.txt`] : [`${dest}.png`])].map(file => [file, fileHash(file)]));
  if (acceptance) fs.writeFileSync(resultFile, JSON.stringify(result, null, 2));
  manifest.results.push(result); save();
  console.log(`${name}: ${validation ? "validation0" : "validation disabled"}${result.warmed ? `, median ${result.warmed.gpuMedianMs.toFixed(3)} ms` : ""}`);
  return result;
}
if (acceptance) {
  const cases = requestedView ? [requestedView] : ["arrival", "wake", "cave-entry", "cave-interior"];
  let passed = true;
  for (const view of cases) {
    const result = run(`strict-${view}-${width}x${height}`, "current", view, ["wake", "lamp"].includes(view), false);
    passed = passed && result.budget.passed;
    console.log(JSON.stringify({ view, resolution: result.resolution, budget: result.budget, warmed: result.warmed }, null, 2));
  }
  manifest.acceptance ||= {};
  manifest.acceptance[`${width}x${height}:${cases.join(",")}`] = { passed, views: cases, completedAt: new Date().toISOString() };
  save();
  console.log(`Strict acceptance ${passed ? "PASS" : "FAIL"}: ${manifestFile}`);
  process.exit(passed ? 0 : 2);
}
const pairs = pair === "both" ? ["bloom", "all"] : [pair];
if (bench) for (const comparison of pairs) {
  const baselineVariant = comparison === "bloom" ? "bloom-off" : "baseline", view = requestedView || "lamp", results = [];
  for (const [index, variant] of ["current", baselineVariant, baselineVariant, "current"].entries())
    results.push(run(`${comparison}-${index + 1}-${variant}`, variant, view, true, false));
  const reference = results[0];
  for (const result of results) {
    if (result.stats.device !== reference.stats.device || result.player.Feet.some((v, i) => Math.abs(v - reference.player.Feet[i]) > .005)
      || Math.abs(result.player.Yaw - reference.player.Yaw) > .0001 || Math.abs(result.player.Pitch - reference.player.Pitch) > .0001)
      throw new Error(`${comparison}: camera/controller/device mismatch; results cannot be compared.`);
  }
  const mean = (variant, field) => results.filter(r => r.variant === variant).reduce((sum, r) => sum + r.warmed[field], 0) / 2;
  const on = mean("current", "gpuMedianMs"), off = mean(baselineVariant, "gpuMedianMs");
  manifest.comparisons[comparison] = { view, currentMedianMs: on, baselineMedianMs: off, deltaMs: on - off,
    currentP95Ms: mean("current", "gpuP95Ms"), baselineP95Ms: mean(baselineVariant, "gpuP95Ms"),
    currentP99Ms: mean("current", "gpuP99Ms"), baselineP99Ms: mean(baselineVariant, "gpuP99Ms") };
  save(); console.log(JSON.stringify(manifest.comparisons[comparison], null, 2));
}
if (captures) {
  const variants = ["current", ...(pairs.includes("bloom") ? ["bloom-off"] : []), ...(pairs.includes("all") ? ["baseline"] : [])];
  const requested = requestedView ? [{ view: requestedView, night: true }] : [
    { view: "lamp", night: true }, { view: "arrival", night: false }, { view: "arrival", night: true },
    { view: "pier", night: true }, { view: "wake", night: true }, { view: "grove", night: false }
  ];
  for (const { view, night } of requested) for (const variant of variants) {
    const name = `${night ? "night" : "day"}-${view}-${variant}`;
    if (!manifest.results.some(result => result.name === name)) run(name, variant, view, night, true);
  }
}
console.log(`Lighting review: ${manifestFile}`);
