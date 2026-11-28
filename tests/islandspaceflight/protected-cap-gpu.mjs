// Runs the actual production cap skip and inverse projection without compiling the full terrain renderer.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), repo = path.resolve(here, '../..');
const source = path.join(repo, 'examples/island-gs/Code');
const out = path.join(here, 'out/protected-cap-gpu'), fixture = path.join(out, 'fixture'), code = path.join(fixture, 'Code');
const compiler = path.join(repo, 'build/gsharp/gsc.exe'), tools = path.join(repo, '.toolchain');
const player = process.env.SGPU_TEST_PLAYER || path.join(repo, 'tests/out/pipeline-checkpoint-build/sgpu-player.exe');
fs.mkdirSync(code, { recursive: true });
for (const name of ['Isl.gs', 'CaveShelter.gs', 'IslandPlanet.gs', 'PlanetSpace.gs', 'PlanetBody.gs', 'PlanetRenderBridge.gs', 'planet_render_bridge.glsl'])
  fs.copyFileSync(path.join(source, name), path.join(code, name));
fs.copyFileSync(path.join(here, 'Code/ProtectedCapProbe.gs'), path.join(code, 'ProtectedCapProbe.gs'));
fs.writeFileSync(path.join(code, 'Dependencies.gs'), `
public sealed class IslandShip : GpuComponent { [State] public bool Ready; [State] public bool Piloting; [State] public Vector3 FlightPosition; }
public sealed class IslandPlayer : GpuComponent { [State] public bool CanonicalReady; [State] public Vector3 CanonicalFeet; }
`);
// Copy the exact production method, including guards and arithmetic; do not substitute a test implementation.
const terrain = fs.readFileSync(path.join(source, 'PlanetTerrain.gs'), 'utf8');
const constant = /const float ProtectedRadius = [\d.]+f;/.exec(terrain)?.[0];
const start = terrain.indexOf('public static float ProtectedExit(');
assert(constant && start >= 0, 'Cannot locate the production protected-cap method.');
const open = terrain.indexOf('{', start);
let depth = 1, end = open + 1;
for (; end < terrain.length && depth; end++) {
  if (terrain[end] === '{') depth++;
  else if (terrain[end] === '}') depth--;
}
assert.equal(depth, 0, 'Unterminated protected-cap method.');
const method = terrain.slice(start, end);
fs.writeFileSync(path.join(code, 'PlanetTerrain.gs'), `using static Sandbox.Gpu.Glsl;
public sealed class PlanetTerrain : GpuComponent {
  ${constant}
  ${method}
}
`);
fs.writeFileSync(path.join(fixture, 'project.json'), JSON.stringify({ sgpu: { scene: 'scene.json', components: 'Code' } }));
fs.writeFileSync(path.join(fixture, 'scene.json'), JSON.stringify({ schema: 1, entities: [{ id: 1, components: [{ type: 'ProtectedCapProbe' }] }] }));
const hash = text => crypto.createHash('sha256').update(text).digest('hex');
const manifest = { methodSha256: hash(method), projectionSha256: hash(fs.readFileSync(path.join(source, 'PlanetSpace.gs'))), samples: 65536 };
fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2));
const compile = spawnSync(compiler, [code, '--out', path.join(out, 'compiled'), '--project', fixture], { windowsHide: true, encoding: 'utf8', timeout: 120000 });
fs.writeFileSync(path.join(out, 'compile.log'), (compile.stdout || '') + (compile.stderr || ''));
assert.equal(compile.status, 0, `GSharp compile failed: ${compile.error || ''}\n${compile.stdout}\n${compile.stderr}`);
if (process.argv.includes('--prepare-only')) { console.log('CPU-compiled actual protected-cap and projection fixture; no GPU work.'); process.exit(0); }
const guard = spawnSync('powershell.exe', ['-NoProfile', '-Command', '@(Get-Process sgpu-player -ErrorAction SilentlyContinue).Count'], { windowsHide: true, encoding: 'utf8' });
assert.equal(guard.status, 0, 'Cannot check the GPU lane.');
assert.equal(Number(guard.stdout.trim()), 0, 'A player is active; leave its GPU time alone.');
const statePath = path.join(out, 'state.json');
const run = spawnSync(player, [fixture, '--headless', '--validation', '--tools', tools, '--width', '32', '--height', '18',
  '--frames', '2', '--dt', '.0166666667', '--dump-components', statePath], {
  windowsHide: true, encoding: 'utf8', timeout: 180000,
  env: { ...process.env, SGPU_GSC: compiler, VK_ADD_LAYER_PATH: path.join(tools, 'vvl') }
});
const log = (run.stdout || '') + (run.stderr || '');
fs.writeFileSync(path.join(out, 'run.log'), log);
const result = /SGPU_RESULT (\{.*\})/.exec(log);
assert.equal(run.status, 0, `Native fixture failed: ${run.error || ''}\n${log}`);
assert(result && !/\[error\]|\berror:/i.test(log), log);
assert.equal(JSON.parse(result[1]).validation_errors, 0);
const state = JSON.parse(fs.readFileSync(statePath, 'utf8')).find(component => component.type === 'ProtectedCapProbe');
assert(state, 'Probe state missing.');
assert.equal(state.Rays, 65536);
assert.equal(state.Invalid, 0, 'The production GPU skip reached remote geography.');
assert(state.SkippedRays > 1000 && state.Points === state.SkippedRays * 9, 'Insufficient protected ray coverage.');
const bits = new DataView(new ArrayBuffer(4));
bits.setUint32(0, state.MaximumChartBits, true);
const maximumDistance = bits.getFloat32(0, true);
assert(Number.isFinite(maximumDistance) && maximumDistance < 450);
fs.writeFileSync(path.join(out, 'result.json'), JSON.stringify({ passed: true, ...manifest, state, maximumDistance }, null, 2));
console.log(`PASS actual GPU protected-cap skip: ${state.Rays} rays, ${state.Points} skipped points, maximum chart radius ${maximumDistance} m; zero Vulkan validation errors.`);
