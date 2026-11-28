#!/usr/bin/env node
// Full production sources and component layout; views use gameplay input or headless state overrides, never GS injection.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { hashFiles, summarizeFile } from './summarize-timing.mjs';
import { runPlayer } from './player-process.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), repo = path.resolve(here, '../..');
const project = path.join(repo, 'examples/island-gs'), prefix = 'examples/island-gs/';
const argv = process.argv.slice(2), flags = new Set(argv.filter(a => a.startsWith('--')));
const option = (name, fallback) => argv.find(a => a.startsWith('--' + name + '='))?.slice(name.length + 3) ?? fallback;
const help = [
  'node tests/islandspaceflight/performance.mjs [label] [--prepare-only | --profile | --benchmark]',
  '  --view=arrival,grove,cave,transition,orbit --baseline=<commit> --seed-cache',
  '  --width=1280 --height=768 --cache=<directory> --validation --timeout-ms=0',
  '  --order=baseline-first|current-first reverses paired A/B order without altering frozen fixtures.',
  '  --manifest=<prepared manifest.json> reuses frozen sources and view setup.',
  'SGPU_TEST_PLAYER and SGPU_GSC select the player and compiler. The player needs --set-component for flight views.',
  'Default prepares only. Profile: 128 frames with named GPU scopes. Benchmark: 360 frames, first 120 excluded.',
  'Sources, rendering quality, mesh counts and component types are unchanged. All views and A/B versions share one cache.',
  'Cold compilation has no default deadline; progress is reported every 30 seconds. An explicit timeout can interrupt it.'
].join('\n');
if (flags.has('--help')) { console.log(help); process.exit(0); }
for (const flag of flags) assert.ok(['--prepare-only', '--profile', '--benchmark', '--seed-cache', '--validation'].includes(flag)
  || /^--(?:view|baseline|width|height|cache|timeout-ms|manifest|order)=/.test(flag), 'Unknown option: ' + flag);
assert.ok([flags.has('--prepare-only'), flags.has('--profile'), flags.has('--benchmark')].filter(Boolean).length <= 1, 'Choose one run mode.');
assert.ok(argv.filter(a => !a.startsWith('--')).length <= 1, 'Only one label is accepted.');
const label = argv.find(a => !a.startsWith('--')) || 'production';
assert.match(label, /^[a-z0-9_-]+$/i);
const profile = flags.has('--profile'), benchmark = flags.has('--benchmark'), prepareOnly = !profile && !benchmark;
const frames = benchmark ? 360 : 128, warmup = benchmark ? 120 : 32;
const timeout = Number(option('timeout-ms', '0'));
assert.ok(Number.isInteger(timeout) && (timeout === 0 || timeout >= 1000 && timeout <= 86400000), 'Invalid timeout.');
const order = option('order', 'baseline-first');
assert.ok(['baseline-first', 'current-first'].includes(order), 'Invalid A/B order.');
const manifestPath = option('manifest', '');
const previous = manifestPath ? JSON.parse(fs.readFileSync(path.resolve(manifestPath), 'utf8')) : null;
if (previous) assert.equal(previous.schema, 1, 'Unsupported performance manifest.');
const views = option('view', previous?.views.join(',') || 'arrival').split(',');
assert.ok(views.length && new Set(views).size === views.length
  && views.every(v => ['arrival', 'grove', 'cave', 'transition', 'orbit'].includes(v)), 'Invalid/duplicate view.');
const width = Number(option('width', previous?.resolution[0] ?? '1280'));
const height = Number(option('height', previous?.resolution[1] ?? '768'));
assert.ok([width, height].every(n => Number.isInteger(n) && n >= 32 && n <= 8192), 'Invalid resolution.');
const player = path.resolve(process.env.SGPU_TEST_PLAYER || previous?.player || path.join(repo, 'build/sgpu-player.exe'));
const compiler = path.resolve(process.env.SGPU_GSC || previous?.compiler || path.join(repo, 'build/gsharp/gsc.exe'));
const tools = path.join(repo, '.toolchain');
const cache = path.resolve(option('cache', previous?.cache || path.join(here, 'out/performance/cache')));
const validation = flags.has('--validation');
const slash = value => value.replaceAll('\\', '/');
const hash = data => crypto.createHash('sha256').update(data).digest('hex');
function git(args, encoding = 'utf8') {
  const result = spawnSync('git', args, { cwd: repo, encoding, windowsHide: true, maxBuffer: 32 * 1024 * 1024 });
  assert.equal(result.status, 0, 'git ' + args[0] + ': ' + result.stderr);
  return result.stdout;
}
function walk(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => entry.isDirectory()
    ? walk(path.join(directory, entry.name)) : entry.isFile() ? [path.join(directory, entry.name)] : []);
}
function sourceVersion(ref) {
  const names = ref
    ? git(['ls-tree', '-r', '--name-only', ref, '--', prefix + 'Code']).trim().split(/\r?\n/).filter(Boolean).map(n => n.slice(prefix.length))
    : walk(path.join(project, 'Code')).map(file => slash(path.relative(project, file)));
  for (const name of ['project.json', 'scene.json', 'present.glsl']) names.push(name);
  const files = Object.fromEntries(names.map(name => [name, ref
    ? git(['show', ref + ':' + prefix + name], null) : fs.readFileSync(path.join(project, name))]));
  return { files, hashes: Object.fromEntries(Object.entries(files).map(([name, data]) => [name, hash(data)])) };
}
function assetsFor(version) {
  const files = new Set(), extension = /\.(?:glb|gltf|bin|png|jpe?g|dds|ktx2?|hdr|wav|ogg|mp3)$/i;
  function add(value, base = project) {
    if (typeof value !== 'string' || !extension.test(value) || value.startsWith('data:')) return;
    const file = path.resolve(base, value);
    if (files.has(file)) return;
    assert.ok(fs.existsSync(file), 'Referenced production asset is missing: ' + file);
    files.add(file);
    if (file.endsWith('.gltf')) {
      const gltf = JSON.parse(fs.readFileSync(file, 'utf8'));
      for (const item of [...(gltf.buffers || []), ...(gltf.images || [])]) add(item.uri, path.dirname(file));
    }
  }
  function visit(value) {
    if (typeof value === 'string') add(value);
    else if (value && typeof value === 'object') Object.values(value).forEach(visit);
  }
  visit(JSON.parse(version.files['scene.json']));
  for (const [name, source] of Object.entries(version.files)) if (name.endsWith('.gs'))
    for (const match of source.toString('utf8').matchAll(/"([^"\r\n]+\.(?:glb|gltf|bin|png|jpe?g|dds|ktx2?|hdr|wav|ogg|mp3))"/gi)) add(match[1]);
  return [...files];
}
function assertFrozen(fixture) {
  const code = path.join(fixture.dir, 'Code');
  assert.deepEqual(walk(code).sort(), fixture.files.filter(file => file.startsWith(code + path.sep)).sort(), 'Frozen Code file list changed.');
  assert.deepEqual(hashFiles(fixture.files), fixture.hashes, 'Frozen fixture changed: ' + fixture.dir);
}
const pressV = count => Array.from({ length: count }, (_, i) => (2 + i * 2) + ':86:1;' + (3 + i * 2) + ':86:0').join(';');
const normalize = v => { const length = Math.hypot(...v); assert.ok(length > 1e-8); return v.map(x => x / length); };
const dot = (a, b) => a.reduce((sum, x, i) => sum + x * b[i], 0);
function vector(value, label, unit = false) {
  assert.ok(Array.isArray(value) && value.length === 3 && value.every(Number.isFinite), label + ' is not a finite vector.');
  if (unit) assert.ok(Math.abs(Math.hypot(...value) - 1) < .001, label + ' is not normalized.');
}
function flightSetup(scene, view) {
  const all = scene.entities.flatMap(entity => (entity.components || []).map(component => ({ entity: entity.id, component })));
  const ships = all.filter(x => x.component.type === 'IslandShip'), bodies = all.filter(x => x.component.type === 'PlanetBody');
  assert.equal(ships.length, 1, 'Flight presets require exactly one production IslandShip.');
  const body = bodies.find(x => x.component.Home && x.component.Active !== false);
  assert.ok(body, 'Flight presets require an active home body.');
  const radius = Math.max(body.component.Radius ?? 1300, 10), center = body.component.Center ?? [0, -1300, 0];
  const altitude = view === 'orbit' ? 1900 : 520, radial = view === 'orbit' ? normalize([.25, .86, .44]) : [0, 1, 0];
  const position = center.map((x, i) => x + radial[i] * (radius + altitude));
  const forward = view === 'orbit' ? radial.map(x => -x) : normalize([1, -.4, .25]);
  const reference = Math.abs(forward[1]) > .95 ? [0, 0, 1] : [0, 1, 0];
  const up = normalize(reference.map((x, i) => x - forward[i] * dot(reference, forward)));
  const values = { Ready: true, Piloting: true, Chase: false, Blend: 0, FlightPosition: position, FlightForward: forward,
    FlightUp: up, PreviousPosition: position, PreviousForward: forward, PreviousUp: up, Velocity: [0, 0, 0],
    Turn: [0, 0, 0], AngularAcceleration: [0, 0, 0], MouseRate: [0, 0], Spool: [0, 0] };
  return { body: body.entity, radius, altitude, position, forward, up,
    overrides: Object.entries(values).map(([field, value]) => ships[0].entity + ':IslandShip:' + field + '=' + JSON.stringify(value)) };
}
function prepareFixture(version, name, view, out) {
  const dir = path.join(out, 'fixtures', name, view), scene = JSON.parse(version.files['scene.json']);
  for (const [relative, data] of Object.entries(version.files)) {
    const dest = path.join(dir, relative);
    fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.writeFileSync(dest, data);
  }
  // Asset lookup uses the original project; only scene mesh paths become absolute, never shader literals.
  for (const mesh of scene.meshes || []) if (mesh.gltf) mesh.gltf = slash(path.resolve(project, mesh.gltf));
  fs.writeFileSync(path.join(dir, 'scene.json'), JSON.stringify(scene));
  const flight = ['orbit', 'transition'].includes(view) ? flightSetup(scene, view) : null;
  const fixture = { version: name, view, dir, input: pressV(view === 'grove' ? 4 : view === 'cave' ? 7 : 0), flight,
    files: Object.keys(version.files).map(relative => path.join(dir, relative)) };
  fixture.hashes = hashFiles(fixture.files);
  for (const [relative, expected] of Object.entries(version.hashes))
    if (relative !== 'scene.json') assert.equal(hash(fs.readFileSync(path.join(dir, relative))), expected, 'Snapshot changed production source: ' + relative);
  return fixture;
}
let manifest, out;
if (previous) {
  assert.deepEqual(views, previous.views, 'A frozen manifest retains its prepared views.');
  assert.deepEqual([width, height], previous.resolution, 'A frozen manifest retains its resolution.');
  assert.ok(!option('baseline', ''), '--baseline cannot replace a frozen manifest.');
  manifest = previous; out = path.dirname(path.resolve(manifestPath));
} else {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-') + '-' + process.pid;
  out = path.join(here, 'out/performance', label, stamp); fs.mkdirSync(out, { recursive: true });
  const baseline = option('baseline', '') ? git(['rev-parse', '--verify', option('baseline', '') + '^{commit}']).trim() : null;
  const versions = { ...(baseline ? { baseline: sourceVersion(baseline) } : {}), current: sourceVersion(null) };
  manifest = { schema: 1, stamp, source: project, views, resolution: [width, height], baseline,
    currentHead: git(['rev-parse', 'HEAD']).trim(), currentStatus: git(['status', '--short']),
    player, compiler, cache, sourceHashes: Object.fromEntries(Object.entries(versions).map(([name, version]) => [name, version.hashes])),
    assets: hashFiles([...new Set(Object.values(versions).flatMap(assetsFor))]),
    fixtures: Object.entries(versions).flatMap(([name, version]) => views.map(view => prepareFixture(version, name, view, out))),
    qualification: 'Full production sources and component layout; view selection never edits GS or inserts a component. Baseline A/B uses the same current assets, player and compiler.' };
}
const outputManifest = path.join(out, 'manifest.json');
fs.writeFileSync(outputManifest, JSON.stringify(manifest, null, 2));
for (const fixture of manifest.fixtures) assertFrozen(fixture);
if (manifest.assets) assert.deepEqual(hashFiles(Object.keys(manifest.assets)), manifest.assets, 'Referenced production assets changed.');
if (flags.has('--seed-cache')) {
  assert.ok(!fs.existsSync(cache), '--seed-cache requires a new destination; existing compilation progress is never overwritten.');
  fs.cpSync(path.join(project, '.sgpu/cache'), cache, { recursive: true });
}
if (prepareOnly) { console.log('Prepared production snapshots; no GPU launched.\n' + outputManifest); process.exit(0); }
function guard() {
  const query = spawnSync('powershell.exe', ['-NoProfile', '-Command',
    '@(Get-Process sgpu-player -ErrorAction SilentlyContinue).Count'], { encoding: 'utf8', windowsHide: true, timeout: 15000 });
  assert.equal(query.status, 0, 'Could not inspect active players.');
  assert.equal(Number(query.stdout.trim()), 0, 'Another sgpu-player is active; close it normally before benchmarking.');
}
const binaryFiles = [player, path.join(path.dirname(player), 'sgpu.dll'), ...fs.readdirSync(path.dirname(compiler))
  .filter(name => /\.(exe|dll|json)$/i.test(name)).map(name => path.join(path.dirname(compiler), name))];
const binaries = hashFiles(binaryFiles);
const runDir = path.join(out, (profile ? 'profile-' : 'benchmark-') + Date.now());
fs.mkdirSync(runDir, { recursive: true });
const report = { mode: profile ? 'profile' : 'benchmark', frames, warmup, dt: 1 / 60, resolution: [width, height],
  validation, binaries, compiler, player, cache, manifest: outputManifest, assets: manifest.assets,
  assetsQualification: manifest.assets ? 'Shared referenced assets are content-hashed before and after every run.' : 'Older manifest: assets were not hashed.',
  order, timeoutMs: timeout, results: [],
  startupPolicy: timeout ? 'Explicit total-run deadline; interrupted driver compilation may need to restart.'
    : 'No automatic deadline: cold shader compilation is allowed to finish; progress is reported every 30 seconds.',
  gpuGuard: 'Checks native players before and after each run; desktop and other applications are not controlled.',
  timingScope: profile ? 'Named profiling includes initialization and camera selection; use benchmark mode for warmed timing.'
    : '360 fixed-step frames, first 120 excluded. Each rendered frame advances one 60-Hz simulation tick.',
  comparisons: [] };
const save = () => fs.writeFileSync(path.join(runDir, 'report.json'), JSON.stringify(report, null, 2));
save();
const versionOrder = order === 'baseline-first' ? ['baseline', 'current'] : ['current', 'baseline'];
const schedule = views.flatMap(view => versionOrder.flatMap(version => manifest.fixtures.filter(f => f.view === view && f.version === version)));
for (const fixture of schedule) {
  guard();
  assertFrozen(fixture);
  if (manifest.assets) assert.deepEqual(hashFiles(Object.keys(manifest.assets)), manifest.assets, 'Referenced production assets changed.');
  assert.deepEqual(hashFiles(binaryFiles), binaries, 'Player/compiler changed during the comparison.');
  const dest = path.join(runDir, fixture.version + '-' + fixture.view);
  const args = [fixture.dir, '--headless', '--tools', tools, '--assets-root', project, '--cache', cache,
    '--width', String(width), '--height', String(height), '--frames', String(frames), '--dt', '.0166666667',
    '--gpu-times', dest + '-times.txt', '--dump-components', dest + '-state.json'];
  if (fixture.input) args.push('--input', fixture.input);
  if (profile) args.push('--screenshot', dest + '.png');
  if (validation) args.push('--validation');
  for (const override of fixture.flight?.overrides || []) args.push('--set-component', override);
  const env = { ...process.env, SGPU_GSC: compiler, SGPU_KERNEL_INDIRECT: '1', SGPU_COMPILE_TRACE: '1',
    VK_ADD_LAYER_PATH: path.join(tools, 'vvl') };
  delete env.SGPU_PARTICLES_SKIP; delete env.SGPU_PARTICLES_PROFILE;
  if (profile) env.SGPU_GPU_PROFILE = '1'; else delete env.SGPU_GPU_PROFILE;
  const start = Date.now();
  const result = { version: fixture.version, view: fixture.view, args, status: 'starting', log: dest + '.log', passed: false };
  report.results.push(result); save();
  const run = await runPlayer(player, args, { env, log: result.log, timeoutMs: timeout,
    onStart: ({ pid }) => {
      result.pid = pid; result.status = 'running'; save();
      console.log('Started ' + fixture.version + '/' + fixture.view + ' PID ' + pid + ': ' + result.log);
    },
    onProgress: progress => {
      result.progress = progress; save();
      console.log(fixture.version + '/' + fixture.view + ' ' + progress.seconds.toFixed(0) + ' s: ' + (progress.latest || 'waiting for startup output'));
    } });
  Object.assign(result, run, { seconds: (Date.now() - start) / 1000 }); save();
  const log = fs.readFileSync(result.log, 'utf8');
  assert.equal(run.status, 0, log.slice(-12000) || result.error);
  const match = /SGPU_RESULT (\{.*\})/.exec(log);
  assert.ok(match && !/\[error\]|\berror:/i.test(log), log.slice(-12000));
  result.engine = JSON.parse(match[1]); assert.equal(result.engine.validation_errors, 0);
  guard();
  assertFrozen(fixture);
  if (manifest.assets) assert.deepEqual(hashFiles(Object.keys(manifest.assets)), manifest.assets, 'Referenced production assets changed during the run.');
  assert.deepEqual(hashFiles(binaryFiles), binaries, 'Player/compiler changed during the run.');
  const states = JSON.parse(fs.readFileSync(dest + '-state.json', 'utf8'));
  const walker = states.find(s => s.type === 'IslandPlayer'), ship = states.find(s => s.type === 'IslandShip');
  const planet = states.find(s => s.type === 'IslandPlanet');
  assert.ok(walker && ship && planet, 'Missing production controller state.');
  if (fixture.flight) {
    assert.ok(ship.Ready && ship.Piloting, 'Flight bootstrap did not take effect.');
    for (const field of ['FlightPosition', 'PreviousPosition', 'DisplayPosition', 'CameraEye']) vector(ship[field], field);
    for (const field of ['FlightForward', 'FlightUp', 'DisplayForward', 'DisplayUp', 'CameraForward', 'CameraUp']) vector(ship[field], field, true);
    assert.ok(Math.hypot(...ship.FlightPosition.map((x, i) => x - fixture.flight.position[i])) < .1, 'Stationary flight preset drifted.');
    assert.ok(Math.hypot(...ship.DisplayPosition.map((x, i) => x - ship.FlightPosition[i])) < .1, 'Rendered ship pose drifted.');
    assert.ok(Math.abs(dot(ship.FlightForward, ship.FlightUp)) < .001, 'Flight axes are not orthogonal.');
    assert.ok(Math.abs(dot(ship.CameraForward, ship.CameraUp)) < .99, 'Projected camera axes are degenerate.');
    if (fixture.flight.forward) assert.ok(dot(ship.FlightForward, fixture.flight.forward) > .9999, 'Stationary flight orientation changed.');
    assert.equal(planet.ActiveBodyId, fixture.flight.body);
    assert.ok(fixture.view === 'orbit' ? planet.Bend > .999 : planet.Bend > .05 && planet.Bend < .95, 'Wrong projection phase.');
  } else {
    assert.ok(!ship.Piloting, 'Ground preset unexpectedly boarded the ship.');
    assert.equal(walker.View, fixture.view === 'grove' ? 4 : fixture.view === 'cave' ? 7 : 0, 'V viewpoint did not apply.');
  }
  result.controllers = { walker: { view: walker.View, feet: walker.Feet }, ship: { piloting: ship.Piloting, position: ship.FlightPosition,
    forward: ship.FlightForward, up: ship.FlightUp, displayPosition: ship.DisplayPosition, cameraEye: ship.CameraEye,
    cameraForward: ship.CameraForward, cameraUp: ship.CameraUp },
    planet: { body: planet.ActiveBodyId, bend: planet.Bend, radius: planet.CurrentRadius } };
  result.timing = summarizeFile(dest + '-times.txt', { warmup, expectedFrames: frames });
  result.profile = [...log.matchAll(/SGPU_PROFILE (\{[^\r\n]*\})/g)].map(m => JSON.parse(m[1]));
  result.pipelines = [...log.matchAll(/\[pipeline\] complete (.+?) \((.+?)\) in ([\d.]+) ms/g)]
    .map(m => ({ name: m[1], variant: m[2], ms: Number(m[3]) }));
  result.pipelineCreationMs = result.pipelines.reduce((sum, item) => sum + item.ms, 0);
  result.passed = true; save();
  console.log(fixture.version + '/' + fixture.view + ': GPU median ' + result.timing.gpu.medianMs.toFixed(3) + ' ms; p95 '
    + result.timing.gpu.p95Ms.toFixed(3) + ' ms');
}
for (const view of views) {
  const before = report.results.find(r => r.version === 'baseline' && r.view === view);
  const after = report.results.find(r => r.version === 'current' && r.view === view);
  if (before && after) report.comparisons.push({ view, baselineMedianMs: before.timing.gpu.medianMs,
    currentMedianMs: after.timing.gpu.medianMs, speedup: before.timing.gpu.medianMs / after.timing.gpu.medianMs,
    qualification: 'One baseline/current pair; repeat in reversed order before treating small differences as significant.' });
}
save();
console.log(path.join(runDir, 'report.json'));
