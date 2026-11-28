// Execute the actual ship interpolation helper on the GPU against an independent double-precision arc oracle.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runPlayer } from '../islandspaceflight/player-process.mjs';
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const opt = name => { const i = process.argv.indexOf(name); return i < 0 ? undefined : process.argv[i + 1]; };
const source = path.resolve(opt('--source') || path.join(repo, 'examples/island-gs'));
const out = path.resolve(opt('--out') || path.join(repo, 'tests/out/ship-interpolation/probe'));
const project = path.join(out, 'project'), code = path.join(project, 'Code');
const player = path.resolve(opt('--player') || path.join(repo, 'build/sgpu-player.exe'));
const compiler = path.join(repo, 'build/gsharp/gsc.exe'), tools = path.join(repo, '.toolchain');
const input = path.join(source, 'Code/IslandShip.gs');
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const add = (a, b) => a.map((v, i) => v + b[i]), sub = (a, b) => a.map((v, i) => v - b[i]);
const mul = (a, s) => a.map(v => v * s), dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const norm = a => mul(a, 1 / Math.hypot(...a));
const mix = (a, b, t) => a.map((v, i) => v * (1 - t) + b[i] * t);
const f32 = a => a.map(Math.fround);
if (!process.argv.includes('--run-only')) {
  fs.mkdirSync(code, { recursive: true });
  const ship = fs.readFileSync(input, 'utf8');
  const start = ship.indexOf('public static Vector3 BlendFlightPosition('), open = ship.indexOf('{', start);
  assert(start > 0 && open > start);
  let depth = 1, end = open + 1;
  for (; depth; end++) { assert(end < ship.length); if (ship[end] === '{') depth++; if (ship[end] === '}') depth--; }
  const helper = ship.slice(start, end);
  fs.writeFileSync(path.join(code, 'FlightInterpolation.gs'), `using static Sandbox.Gpu.Glsl;\npublic static class FlightInterpolation {\n${helper}\n}\n`);
  fs.writeFileSync(path.join(code, 'FlightInterpolationProbe.gs'), `using static Sandbox.Gpu.Glsl;
public sealed class FlightInterpolationProbe : GpuComponent {
 [Property] public Vector3 Previous {get;set;}
 [Property] public Vector3 Current {get;set;}
 [Property] public Vector3 Center {get;set;}
 [Property] public float Alpha {get;set;}
 [Property] public float Follow {get;set;}
 [State] public Vector3 Actual;
 [State] public Vector3 Linear;
 protected override void OnFixedUpdate() {
  Actual=FlightInterpolation.BlendFlightPosition(Previous,Current,Center,Alpha,Follow);
  Linear=mix(Previous,Current,Alpha);
 }
}
`);
  const cases = [];
  function append(name, radius, angle, alpha, follow, centre = [13, -34, 57], climb = 0) {
    cases.push({ name, Previous: f32(add(centre, [0, radius, 0])),
      Current: f32(add(centre, [0, (radius + climb) * Math.cos(angle), (radius + climb) * Math.sin(angle)])),
      Center: f32(centre), Alpha: Math.fround(alpha), Follow: Math.fround(follow) });
  }
  const catalogue = read(path.join(source, 'solar/orbits.json')).bodies;
  for (const body of catalogue) for (const alpha of [0, .1, .25, .5, .75, 1])
    append(body.name, body.radius + 5, Math.min(1.2, 14049 / 60 / (body.radius + 5)), alpha, 1);
  for (const follow of [0, .1, .5, .9, 1]) for (const alpha of [.1, .25, .5, .75, .9])
    append('mercury-blend', 508, 14049 / 60 / 508, alpha, follow);
  for (const angle of [0, 1e-7, .1, 1, Math.PI - 1e-4, Math.PI]) {
    append('climbing', 500, angle, .4, 1, [0, 0, 0], 30);
    append('rebased', 500, angle, .5, 1, [8192, -8192, 4096]);
  }
  append('stationary', 533, 0, .5, 1);
  cases.push({ name: 'zero-radius', Previous: [0, 0, 0], Current: [0, 0, 30], Center: [0, 0, 0], Alpha: .5, Follow: 1 });
  cases.forEach((c, i) => c.entity = i + 1);
  fs.writeFileSync(path.join(project, 'project.json'), JSON.stringify({ sgpu: { scene: 'scene.json', components: 'Code' } }));
  fs.writeFileSync(path.join(project, 'scene.json'), JSON.stringify({ schema: 1, entities: cases.map(c => ({ id: c.entity,
    components: [{ type: 'FlightInterpolationProbe', ...Object.fromEntries(['Previous', 'Current', 'Center', 'Alpha', 'Follow'].map(k => [k, c[k]])) }] })) }));
  const compile = spawnSync(compiler, [code, '--out', path.join(out, 'gsc'), '--project', project], { encoding: 'utf8', windowsHide: true });
  fs.writeFileSync(path.join(out, 'compile.log'), compile.stdout + compile.stderr);
  assert.equal(compile.status, 0, 'See compile.log');
  fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify({ sourceHash: hash(input), helper, cases }, null, 2));
  console.log('Prepared', cases.length, 'GPU interpolation cases.');
  if (!process.argv.includes('--run')) process.exit(0);
}
const manifest = read(path.join(out, 'manifest.json'));
assert.equal(hash(input), manifest.sourceHash, 'Source changed after preparation.');
const guard = spawnSync('powershell.exe', ['-NoProfile', '-Command', '@(Get-Process sgpu-player -ErrorAction SilentlyContinue).Count'], { encoding: 'utf8', windowsHide: true });
assert.equal(guard.status, 0); assert.equal(Number(guard.stdout.trim()), 0, 'GPU lane occupied.');
const dump = path.join(out, 'state.json'), log = path.join(out, 'native.log');
const run = await runPlayer(player, [project, '--headless', '--validation', '--tools', tools, '--cache', path.join(out, 'cache'),
  '--width', '32', '--height', '18', '--frames', '4', '--dump-components', dump],
  { log, env: { ...process.env, SGPU_GSC: compiler, SGPU_COMPILE_TRACE: '1', VK_ADD_LAYER_PATH: path.join(tools, 'vvl') }, onProgress: console.log });
assert.equal(run.status, 0, 'See native.log');
const text = fs.readFileSync(log, 'utf8');
assert(!/\[error\]|\berror:/i.test(text));
const native = JSON.parse(/SGPU_RESULT (\{.*\})/.exec(text)[1]); assert(native.ok); assert.equal(native.validation_errors, 0);
const states = read(dump);
let maxRelativeRadiusError = 0, maxRelativeArcError = 0, reproducedChordSag = 0;
for (const c of manifest.cases) {
  const actual = states.find(s => s.entity === c.entity && s.type === 'FlightInterpolationProbe');
  assert(actual && actual.Actual.every(Number.isFinite));
  // Native JSON prints decimal floats; compare their underlying float32 values, not parser rounding in double.
  actual.Actual = f32(actual.Actual); actual.Linear = f32(actual.Linear);
  const a = sub(c.Previous, c.Center), b = sub(c.Current, c.Center), r0 = Math.hypot(...a), r1 = Math.hypot(...b);
  const desiredRadius = r0 * (1 - c.Alpha) + r1 * c.Alpha, tolerance = Math.max(.005, desiredRadius * 3e-6);
  if (c.Alpha === 0) assert.deepEqual(actual.Actual, c.Previous);
  else if (c.Alpha === 1) assert.deepEqual(actual.Actual, c.Current);
  if (c.Follow === 0 || Math.min(r0, r1) < .0001 || c.Previous.every((v, i) => v === c.Current[i])) {
    assert.deepEqual(actual.Actual, actual.Linear); continue;
  }
  if (c.Follow === 1) {
    const error = Math.abs(Math.hypot(...sub(actual.Actual, c.Center)) - desiredRadius);
    maxRelativeRadiusError = Math.max(maxRelativeRadiusError, error / desiredRadius);
    assert(error < tolerance, `${c.name}: radial error ${error}`);
  }
  const u = norm(a), v = norm(b), theta = Math.acos(Math.max(-1, Math.min(1, dot(u, v))));
  // Independent sine-weight form, avoiding the implementation's tangent construction.
  if (theta > 1e-5 && theta < Math.PI - 1e-3) {
    const direction = add(mul(u, Math.sin((1 - c.Alpha) * theta) / Math.sin(theta)), mul(v, Math.sin(c.Alpha * theta) / Math.sin(theta)));
    const expected = mix(mix(c.Previous, c.Current, c.Alpha), add(c.Center, mul(direction, desiredRadius)), c.Follow);
    const error = Math.hypot(...sub(expected, actual.Actual));
    maxRelativeArcError = Math.max(maxRelativeArcError, error / desiredRadius);
    assert(error < tolerance, `${c.name}: arc error ${error}`);
  }
  if (c.name === 'mercury-blend' && c.Alpha === .5 && c.Follow === 1)
    reproducedChordSag = desiredRadius - Math.hypot(...sub(actual.Linear, c.Center));
}
assert(reproducedChordSag > 13, 'Fixture must reproduce the fast-flight chord sinking.');
const result = { cases: manifest.cases.length, native, maxRelativeRadiusError, maxRelativeArcError, reproducedChordSag };
fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(result, null, 2)); console.log('PASS', result);
