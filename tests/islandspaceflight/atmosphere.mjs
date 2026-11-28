// Actual production atmosphere functions: grazing rays, flat/fold onset, shell crossing and multi-body parity.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)), repo = path.resolve(here, '../..');
const source = path.join(repo, 'examples/island-gs/Code/PlanetSky.gs');
const out = path.join(here, 'out/atmosphere'), fixture = path.join(out, 'fixture'), code = path.join(fixture, 'Code');
const compiler = path.join(repo, 'build/gsharp/gsc.exe'), tools = path.join(repo, '.toolchain');
const player = process.env.SGPU_TEST_PLAYER || path.join(repo, 'tests/out/ground-final-build/sgpu-player.exe');
fs.mkdirSync(code, { recursive: true });
const text = fs.readFileSync(source, 'utf8');
function method(signature) {
  const start = text.indexOf(signature), open = text.indexOf('{', start);
  assert(start >= 0 && open > start, signature);
  let depth = 1, end = open + 1;
  for (; depth && end < text.length; end++) { if (text[end] === '{') depth++; else if (text[end] === '}') depth--; }
  assert.equal(depth, 0); return text.slice(start, end);
}
const methods = ['public static Vector3 BodyAir(', 'public static float Altitude(', 'public static float SkyBlend(',
  'public static bool ShellSpan(', 'public static Vector3 AirIn('].map(method).join('\n');
fs.writeFileSync(path.join(code, 'PlanetSky.gs'), 'using static Sandbox.Gpu.Glsl;\npublic static class PlanetSky {\n' + methods + '\n}\n');
fs.copyFileSync(path.join(here, 'Code/AtmosphereProbe.gs'), path.join(code, 'AtmosphereProbe.gs'));
fs.writeFileSync(path.join(code, 'Dependencies.gs'), `using static Sandbox.Gpu.Glsl;
public struct Env { public float RainAmount; public float Night; }
public static class PlanetSpace { public static Vector3 CanonicalSunDirection => new Vector3(0.7907f,0.3796f,0.4805f); }
public sealed class PlanetBody : GpuComponent {
 [Property] public Vector3 Center {get;set;}
 [Property] public float Radius {get;set;} = 1300f;
 public float SafeRadius() => max(Radius,10f);
}
`);
fs.writeFileSync(path.join(fixture, 'project.json'), JSON.stringify({ sgpu: { scene: 'scene.json', components: 'Code' } }));
fs.writeFileSync(path.join(fixture, 'scene.json'), JSON.stringify({ schema: 1, entities: [
  { id: 1, components: [{ type: 'AtmosphereProbe' }] },
  ...[10, 1300, 100000, 100000000].map((radius, i) => ({ id: 10 + i, components: [{ type: 'PlanetBody', Radius: radius, Center: [i * 5000, -radius, i * -3000] }] }))
] }));
const manifest = { sourceSha256: crypto.createHash('sha256').update(text).digest('hex'), samples: 16384, bodies: 4 };
fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2));
const compile = spawnSync(compiler, [code, '--out', path.join(out, 'compiled'), '--project', fixture], { windowsHide: true, encoding: 'utf8', timeout: 120000 });
fs.writeFileSync(path.join(out, 'compile.log'), (compile.stdout || '') + (compile.stderr || ''));
assert.equal(compile.status, 0, 'See atmosphere/out/compile.log');
if (process.argv.includes('--prepare-only')) { console.log('Atmosphere fixture CPU-compiled; no GPU launched.'); process.exit(0); }
const guard = spawnSync('powershell.exe', ['-NoProfile', '-Command', '@(Get-Process sgpu-player -ErrorAction SilentlyContinue).Count'], { windowsHide: true, encoding: 'utf8' });
assert.equal(guard.status, 0); assert.equal(Number(guard.stdout.trim()), 0, 'GPU lane occupied.');
const statePath = path.join(out, 'state.json');
const run = spawnSync(player, [fixture, '--headless', '--validation', '--tools', tools, '--width', '32', '--height', '18',
  '--frames', '2', '--dt', '.0166666667', '--dump-components', statePath], { windowsHide: true, encoding: 'utf8', timeout: 180000,
  env: { ...process.env, SGPU_GSC: compiler, VK_ADD_LAYER_PATH: path.join(tools, 'vvl') } });
const log = (run.stdout || '') + (run.stderr || ''); fs.writeFileSync(path.join(out, 'run.log'), log);
assert.equal(run.status, 0, run.error?.message || log); assert(!/\[error\]|\berror:/i.test(log), log);
const result = /SGPU_RESULT (\{.*\})/.exec(log); assert(result); assert.equal(JSON.parse(result[1]).validation_errors, 0);
const state = JSON.parse(fs.readFileSync(statePath, 'utf8')).find(c => c.type === 'AtmosphereProbe'); assert(state);
const value = bits => { const b = Buffer.alloc(4); b.writeUInt32LE(bits >>> 0); return b.readFloatLE(); };
const errors = Object.fromEntries(['OnsetErrorBits', 'HorizonErrorBits', 'ShellErrorBits', 'BodyErrorBits'].map(k => [k, value(state[k])]));
fs.writeFileSync(path.join(out, 'result.json'), JSON.stringify({ ...manifest, state, errors }, null, 2));
assert.equal(state.Samples, 16384); assert.equal(state.Invalid, 0); assert.equal(state.BlendErrors, 0);
// Separate call sites can differ by a few float32 ULPs after driver folding/FMA; the old onset jump was O(1).
assert(errors.OnsetErrorBits < .000002, 'First curvature step changes atmosphere beyond float32 rounding.');
assert(errors.HorizonErrorBits < .002, 'Near-horizontal plane direction is discontinuous.');
assert(errors.ShellErrorBits < .0001, 'Crossing the upper shell is discontinuous.');
assert.equal(state.BodySamples, 256); assert(errors.BodyErrorBits < .000002, 'Physical and active body atmosphere diverge.');
console.log('PASS atmosphere continuity/finite/multi-body checks: ' + JSON.stringify(errors));
