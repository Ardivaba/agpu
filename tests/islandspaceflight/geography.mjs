// Native GPU coverage and cache checks. --prepare-only performs no Vulkan work.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { BASE_RADIUS, WIDTH, ROWS, bake, cached, fields, rawHeight, slopeBound, coverage }
  from '../../examples/island-gs/tools/calibrate-geography.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), repo = path.resolve(here, '../..');
const out = path.join(here, 'out/geography'), fixture = path.join(out, 'fixture'), code = path.join(fixture, 'Code');
const source = path.join(repo, 'examples/island-gs/Code');
const tools = path.join(repo, '.toolchain');
const compiler = process.env.SGPU_GSC || path.join(repo, 'build/gsharp/gsc.exe');
const player = process.env.SGPU_TEST_PLAYER || path.join(repo, 'tests/out/spaceflight-build/sgpu-player.exe');
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
fs.mkdirSync(code, { recursive: true });
const sources = {};
for (const name of ['Isl.gs', 'CaveShelter.gs', 'IslandPlanet.gs', 'PlanetSpace.gs', 'PlanetGeography.gs']) {
  fs.copyFileSync(path.join(source, name), path.join(code, name));
  sources[name] = hash(path.join(code, name));
}
fs.copyFileSync(path.join(here, 'Code/GeographyProbe.gs'), path.join(code, 'GeographyProbe.gs'));
sources['GeographyProbe.gs'] = hash(path.join(code, 'GeographyProbe.gs'));
fs.writeFileSync(path.join(fixture, 'project.json'), JSON.stringify({ sgpu: { scene: 'scene.json', components: 'Code' } }, null, 2));
fs.writeFileSync(path.join(fixture, 'scene.json'), JSON.stringify({ schema: 1, entities: [
  { id: 1, components: [{ type: 'IslandPlanet' }] },
  { id: 2, components: [{ type: 'PlanetGeography' }] },
  { id: 3, components: [{ type: 'GeographyProbe' }] }
] }, null, 2));
const threshold = Number(/DefaultSeaThreshold = ([\d.]+)f/.exec(fs.readFileSync(path.join(code, 'PlanetGeography.gs'), 'utf8'))[1]);
const manifest = { sources, threshold, baseRadius: BASE_RADIUS, samples: 2048 * 1024, compiler, compilerSha256: hash(compiler) };
const compile = spawnSync(compiler, [code, '--out', path.join(out, 'gsc'), '--project', fixture], { encoding: 'utf8', windowsHide: true, timeout: 90000 });
fs.writeFileSync(path.join(out, 'compile.log'), (compile.stdout || '') + (compile.stderr || ''));
assert.equal(compile.status, 0, `GSharp compile failed; see ${path.join(out, 'compile.log')}`);
fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2));
if (process.argv.includes('--prepare-only')) {
  console.log(`Prepared and CPU-compiled geography fixture: ${fixture}. No GPU work performed.`);
  process.exit(0);
}

const processes = spawnSync('powershell.exe', ['-NoProfile', '-Command',
  "@(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -match '^sgpu-player$|^native.*_test$' } | Select-Object Id,ProcessName) | ConvertTo-Json -Compress"],
  { encoding: 'utf8', windowsHide: true });
assert.equal(processes.status, 0, 'Cannot establish that the GPU test lane is free.');
assert.ok(!processes.stdout.trim() || processes.stdout.trim() === '[]', `GPU/player process active: ${processes.stdout}`);
manifest.player = player;
manifest.playerSha256 = hash(player);
manifest.nativeSha256 = hash(path.join(path.dirname(player), 'sgpu.dll'));
fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2));
const dump = path.join(out, 'state.json');
if (fs.existsSync(dump)) fs.unlinkSync(dump);
const run = spawnSync(player, [fixture, '--headless', '--validation', '--tools', tools,
  '--width', '64', '--height', '36', '--frames', '4', '--dt', '.0166666667', '--dump-components', dump],
  { windowsHide: true, encoding: 'utf8', timeout: 240000,
    env: { ...process.env, SGPU_GSC: compiler, VK_ADD_LAYER_PATH: path.join(tools, 'vvl') } });
const log = (run.stdout || '') + (run.stderr || '');
fs.writeFileSync(path.join(out, 'run.log'), log);
const marker = /SGPU_RESULT (\{.*\})/.exec(log);
assert.equal(run.status, 0, `Native player failed; see ${path.join(out, 'run.log')}`);
assert.ok(marker && !/\berror:/i.test(log), 'Missing result or shader error.');
const stats = JSON.parse(marker[1]);
assert.equal(stats.validation_errors, 0, 'Vulkan validation error.');
const state = JSON.parse(fs.readFileSync(dump, 'utf8'));
const geography = state.find(component => component.type === 'PlanetGeography');
const probe = state.find(component => component.type === 'GeographyProbe');
assert.ok(geography && probe, 'Actual geography/probe components are missing.');
assert.equal(probe.Samples, manifest.samples);
assert.equal(probe.Invalid, 0);
assert.equal(probe.ProtectedSamples, 2048);
assert.equal(probe.ProtectedErrorBits, 0, 'Protected home height changed.');
assert.equal(probe.ObservedBakes, 1, 'Static geography must bake exactly once.');
assert.equal(geography.Bakes, 1);
assert.equal(geography.BakeCount, 0);
assert.ok(probe.ObservedReady && geography.Ready);
assert.ok(!probe.BeforeBakeReady, 'Fixture did not exercise the unbaked fallback.');
assert.ok(Math.abs(probe.BeforeBakeHeight - probe.BeforeBakeExpected) < 0.0001);
assert.equal(probe.SeamError, 0);
assert.equal(probe.PoleRowError, 0);
assert.ok(probe.SouthPoleError < 0.001, `Antipode discontinuity: ${probe.SouthPoleError}`);
assert.equal(probe.OutsideHeight, -40);

const map = bake(threshold), cpu = coverage(map, threshold), bound = slopeBound(map);
const landFraction = probe.Land / probe.Samples;
assert.ok(Math.abs(landFraction - 0.29) < 0.002, `Land coverage ${landFraction} misses the target.`);
assert.ok(Math.abs(landFraction - cpu.landFraction) < 0.0001, 'GPU and CPU equal-area coverage differ.');
assert.ok(Math.abs(probe.RawSlope - bound.raw) < 0.002, 'Baked GPU slope reduction differs from CPU.');
assert.ok(probe.ObservedSlope >= probe.RawSlope && probe.ObservedSlope < 3, 'Invalid baked slope bound.');
const vector = value => Array.isArray(value) ? value : [value.x, value.y, value.z, value.w];
let rawError = 0, filteredError = 0, analyticError = 0;
assert.equal(probe.RawTexels.length, 128);
assert.equal(probe.FilteredSamples.length, 128);
assert.equal(probe.AnalyticSamples.length, 128);
for (const value of probe.RawTexels) {
  const [x, y, actual] = vector(value);
  rawError = Math.max(rawError, Math.abs(actual - map[y * WIDTH + x]));
}
for (const value of probe.FilteredSamples) {
  const [x, z, actual] = vector(value);
  // Home preservation is checked bitwise on the GPU; this comparison targets the spherical cache.
  if (Math.hypot(x, z) >= 650) filteredError = Math.max(filteredError, Math.abs(actual - cached(map, [x, z])));
}
for (const value of probe.AnalyticSamples) {
  const [x, y, z, actual] = vector(value);
  analyticError = Math.max(analyticError, Math.abs(actual - rawHeight(fields([x, y, z]), threshold)));
}
assert.ok(rawError < 0.002 && analyticError < 0.002, `GPU field mismatch: raw=${rawError}, analytic=${analyticError}`);
// Fractional sampler weights may quantize at adjacent 1/256 bins after FP32 coordinate evaluation.
assert.ok(filteredError < 0.03, `Filtered height differs by ${filteredError} m.`);
const result = { status: 'PASS', validationErrors: 0, samples: probe.Samples, landFraction,
  waterFraction: 1 - landFraction, cpuLandFraction: cpu.landFraction, bakes: geography.Bakes,
  rawSlope: probe.RawSlope, conservativeSlope: probe.ObservedSlope, protectedSamples: probe.ProtectedSamples,
  rawError, filteredError, analyticError, seamError: probe.SeamError, poleError: probe.SouthPoleError };
fs.writeFileSync(path.join(out, 'result.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
