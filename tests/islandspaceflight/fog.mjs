// Production prepared fog with an independent pre-refactor composition and distinct auxiliary/main-camera origins.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { hashFiles } from './summarize-timing.mjs';
const here = path.dirname(fileURLToPath(import.meta.url)), repo = path.resolve(here, '../..');
const source = path.join(repo, 'examples/island-gs/Code'), out = path.join(here, 'out/fog');
const fixture = path.join(out, 'fixture'), code = path.join(fixture, 'Code');
const compiler = path.join(repo, 'build/gsharp/gsc.exe'), tools = path.join(repo, '.toolchain');
const player = process.env.SGPU_TEST_PLAYER || path.join(repo, 'build/sgpu-player.exe');
fs.mkdirSync(code, { recursive: true });
for (const name of ['Isl.gs', 'CaveShelter.gs', 'IslandPlanet.gs', 'PlanetSpace.gs', 'PlanetBody.gs', 'PlanetRenderBridge.gs', 'planet_render_bridge.glsl'])
  fs.copyFileSync(path.join(source, name), path.join(code, name));
fs.copyFileSync(path.join(here, 'Code/FogProbe.gs'), path.join(code, 'FogProbe.gs'));
function method(text, signature) {
  const start = text.indexOf(signature); assert(start >= 0, 'Missing production method: ' + signature);
  const open = text.indexOf('{', start); let end = open + 1, depth = 1;
  while (depth && end < text.length) { if (text[end] === '{') depth++; if (text[end] === '}') depth--; end++; }
  assert.equal(depth, 0); return text.slice(start, end);
}
const weather = fs.readFileSync(path.join(source, 'Weather.gs'), 'utf8');
const atmosphere = fs.readFileSync(path.join(source, 'PlanetSky.gs'), 'utf8');
const env = method(weather, 'public struct Env');
const light = ['public static Vector3 SunColor(', 'static Vector3 SkyRadiance(', 'public static Vector3 FogIn(', 'static Vector3 MarineFogIn(']
  .map(signature => method(weather, signature)).join('\n').replace('static Vector3 SkyRadiance(', 'public static Vector3 SkyRadiance(');
fs.writeFileSync(path.join(code, 'Fog.gs'), 'using static Sandbox.Gpu.Glsl;\n' + env + '\npublic static class Light {\n' + light + '\n}\n');
const air = ['public static float Altitude(', 'public static bool ShellSpan(', 'public static Vector3 AirIn(']
  .map(signature => method(atmosphere, signature)).join('\n');
fs.writeFileSync(path.join(code, 'PlanetSky.gs'), 'using static Sandbox.Gpu.Glsl;\npublic static class PlanetSky {\n' + air + '\n}\n');
fs.writeFileSync(path.join(code, 'Dependencies.gs'), `
public sealed class IslandShip : GpuComponent { [State] public bool Ready; [State] public bool Piloting; [State] public Vector3 FlightPosition; }
public sealed class IslandPlayer : GpuComponent { [State] public bool CanonicalReady; [State] public Vector3 CanonicalFeet; }
public sealed class Sky : GpuComponent {
 [State] public bool Available;
 public Vector3 CloudOver(Vector3 color, Vector3 ray, float distance) => color * 0.97f + new Vector3(0.01f,0.015f,0.02f);
}
`);
fs.writeFileSync(path.join(fixture, 'project.json'), JSON.stringify({ sgpu: { scene: 'scene.json', components: 'Code' } }));
fs.writeFileSync(path.join(fixture, 'scene.json'), JSON.stringify({ schema: 1, entities: [
  { id: 1, components: [{ type: 'FogProbe' }] }, { id: 2, components: [{ type: 'Sky' }] }
] }));
const identity = hashFiles(['Weather.gs', 'PlanetSky.gs', 'PlanetSpace.gs'].map(name => path.join(source, name)));
fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify({ identity }, null, 2));
const compile = spawnSync(compiler, [code, '--out', path.join(out, 'compiled'), '--project', fixture], { windowsHide: true, encoding: 'utf8', timeout: 120000 });
fs.writeFileSync(path.join(out, 'compile.log'), (compile.stdout || '') + (compile.stderr || ''));
assert.equal(compile.status, 0, 'See fog/compile.log');
if (process.argv.includes('--prepare-only')) { console.log('Production fog/projection/air fixture compiled; no GPU launched.'); process.exit(0); }
const guard = spawnSync('powershell.exe', ['-NoProfile', '-Command', '@(Get-Process sgpu-player -ErrorAction SilentlyContinue).Count'], { windowsHide: true, encoding: 'utf8' });
assert.equal(guard.status, 0); assert.equal(Number(guard.stdout.trim()), 0, 'GPU/player active; preserve it.');
const statePath = path.join(out, 'state.json');
const run = spawnSync(player, [fixture, '--headless', '--validation', '--tools', tools, '--width', '32', '--height', '18',
  '--frames', '2', '--dt', '.0166666667', '--dump-components', statePath], { windowsHide: true, encoding: 'utf8', timeout: 180000,
  env: { ...process.env, SGPU_GSC: compiler, VK_ADD_LAYER_PATH: path.join(tools, 'vvl') } });
const log = (run.stdout || '') + (run.stderr || ''); fs.writeFileSync(path.join(out, 'run.log'), log);
assert.equal(run.status, 0, run.error?.message || log); assert.doesNotMatch(log, /\[error\]|\berror:/i);
const result = /SGPU_RESULT (\{.*\})/.exec(log); assert(result, log); assert.equal(JSON.parse(result[1]).validation_errors, 0);
const state = JSON.parse(fs.readFileSync(statePath, 'utf8')).find(c => c.type === 'FogProbe'); assert(state);
const fromBits = value => { const bytes = Buffer.alloc(4); bytes.writeUInt32LE(value); return bytes.readFloatLE(); };
const report = { ...state, parity: fromBits(state.ParityErrorBits), originSignal: fromBits(state.SplitOriginSignalBits),
  radiusSignal: fromBits(state.LiveRadiusSignalBits), foldJump: fromBits(state.FoldJumpBits) };
fs.writeFileSync(path.join(out, 'result.json'), JSON.stringify(report, null, 2));
assert.equal(state.Samples, 1024); assert.equal(state.FlatSamples, 512); assert.equal(state.CurvedSamples, 512);
assert.equal(state.ContinuitySamples, 1024); assert.equal(state.Invalid, 0);
assert.ok(report.parity < .00001, 'Prepared fog differs from its independent reference: ' + report.parity);
assert.ok(report.originSignal > .001 && report.radiusSignal > .001, 'Missing camera-origin or live-radius coverage.');
assert.ok(report.foldJump < .001, 'Fog discontinuity at the first nonzero bend: ' + report.foldJump);
assert.deepEqual(hashFiles(Object.keys(identity)), identity, 'Production source changed during the run.');
console.log('PASS: 1024 prepared-fog reference samples and 1024 flat-limit checks; separate camera/live-radius controls.', report);
