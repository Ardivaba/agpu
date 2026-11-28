// Compare all HDR/depth/entity-ID readbacks across two native builds, including empty traced types and continuations.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const here = path.dirname(fileURLToPath(import.meta.url)), native = path.resolve(here, '../..');
const option = name => process.argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3);
const before = option('before-player'), after = option('after-player');
assert.ok(before && after, 'Specify --before-player=... and --after-player=...');
const out = path.join(here, 'out', `pipeline-compare-${Date.now()}`), tools = path.join(native, '.toolchain');
fs.mkdirSync(out, { recursive: true });
const env = { ...process.env, SGPU_GSC: path.resolve(native, '../build/gsharp/gsc.exe'),
  VK_ADD_LAYER_PATH: path.join(tools, 'vvl'), SGPU_KERNEL_INDIRECT: '1' };
function run(exe, args, label, extraEnv = env) {
  const result = spawnSync(exe, args, { windowsHide: true, encoding: 'utf8', timeout: 240000, env: extraEnv });
  const log = (result.stdout ?? '') + (result.stderr ?? '');
  fs.writeFileSync(path.join(out, label + '.log'), log);
  assert.equal(result.status, 0, `${label} failed: ${result.error ?? ''}\n${log.slice(-8000)}`);
}
for (const [label, player] of [['before', before], ['after', after]]) {
  run(process.execPath, [path.join(here, 'run.mjs'), '--build-only'], label + '-build', { ...env, SGPU_TEST_PLAYER: path.resolve(player) });
  fs.copyFileSync(path.join(here, 'out/opaque_test.exe'), path.join(out, label + '.exe'));
}
const fixture = path.join(here, 'out/fixture'), continuation = path.join(here, 'out/continuation');
const multi = path.join(out, 'multi'), capped = path.join(out, 'capped');
fs.cpSync(fixture, multi, { recursive: true });
fs.writeFileSync(path.join(multi, 'Code/EmptyTrace.glsl'), `//@ order -100
bool OnRenderPixel(vec3 ro, vec3 rd, inout float hitT, inout vec3 color) { return false; }
`);
fs.cpSync(fixture, capped, { recursive: true });
const probe = path.join(capped, 'Code/DepthProbe.gs');
fs.writeFileSync(probe, '[Order( -101 )]\n' + fs.readFileSync(probe, 'utf8'));
for (let i = 0; i < 66; i++) {
  // DepthProbe plus the first 63 empty types render; the last three types are beyond the scheduler's cap.
  // No instances are needed: loaded render types still participate in sorting and resolve ownership.
  fs.writeFileSync(path.join(capped, `Code/Empty${String(i).padStart(2, '0')}.glsl`), `//@ order -100
bool OnRenderPixel(vec3 ro, vec3 rd, inout float hitT, inout vec3 color) { return false; }
`);
}
if (process.argv.includes('--prepare-only')) {
  console.log(`Prepared comparison executables and fixtures without GPU work: ${out}`);
  process.exit(0);
}
const guard = spawnSync('powershell.exe', ['-NoProfile', '-Command', '@(Get-Process sgpu-player -ErrorAction SilentlyContinue).Count'],
  { windowsHide: true, encoding: 'utf8' });
assert.ok(guard.status === 0 && Number(guard.stdout.trim()) === 0, 'GPU lane occupied');
const comparisons = [];
for (const [name, project] of [['single', fixture], ['multi-empty', multi], ['capped-empty', capped]]) {
  for (const label of ['before', 'after']) {
    const snapshots = path.join(out, `${name}-${label}.bin`);
    run(path.join(out, label + '.exe'), [tools, project, continuation, out, snapshots], `${name}-${label}`);
  }
  const a = fs.readFileSync(path.join(out, `${name}-before.bin`));
  const b = fs.readFileSync(path.join(out, `${name}-after.bin`));
  assert.ok(a.length > 0 && a.equals(b), `${name}: HDR/depth/ID buffers differ between builds`);
  comparisons.push({ name, bytes: a.length, sha256: createHash('sha256').update(a).digest('hex'), identical: true });
}
fs.writeFileSync(path.join(out, 'result.json'), JSON.stringify({ before: path.resolve(before), after: path.resolve(after), comparisons }, null, 2));
console.log(`PASS: bit-identical HDR, reverse-Z depth and entity IDs across native builds. ${out}`);
