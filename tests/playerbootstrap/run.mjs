#!/usr/bin/env node
// Headless state initialization must happen before the first tick without changing the compiled component layout.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)), repo = path.resolve(here, '../..');
const out = path.join(here, 'out'), fixture = path.join(out, 'fixture'), code = path.join(fixture, 'Code');
const player = process.env.SGPU_TEST_PLAYER || path.join(repo, 'build/sgpu-player.exe');
const compiler = process.env.SGPU_GSC || path.join(repo, 'build/gsharp/gsc.exe'), tools = path.join(repo, '.toolchain');
fs.mkdirSync(code, { recursive: true });
fs.writeFileSync(path.join(code, 'Bootstrap.gs'), `public sealed class Bootstrap : GpuComponent {
 [State] public bool Ready;
 [State] public Vector3 ProbePosition;
 [State] public int Seed;
 [Property] public float Factor { get; set; } = 1f;
 [State] public int Ticks;
 [State] public bool Observed;
 [State] public Vector3 FirstPosition;
 [State] public float FirstValue;
 [State] public int Starts;
 [State] public bool StartObserved;
 [State] public float StartValue;
 [Local] public float Scratch;
 protected override void OnStart() { Starts++; StartObserved = Ready; StartValue = Seed * Factor; }
 protected override void OnFixedUpdate() {
  if (Ticks == 0) { Observed = Ready; FirstPosition = ProbePosition; FirstValue = Seed * Factor; }
  Ticks++;
 }
}
`);
fs.writeFileSync(path.join(fixture, 'project.json'), JSON.stringify({ sgpu: { scene: 'scene.json', components: 'Code' } }));
fs.writeFileSync(path.join(fixture, 'scene.json'), JSON.stringify({ schema: 1, entities: [{ id: 7, components: [{ type: 'Bootstrap' }] }] }));
const compile = spawnSync(compiler, [code, '--out', path.join(out, 'compiled'), '--project', fixture],
  { encoding: 'utf8', windowsHide: true, timeout: 120000 });
fs.writeFileSync(path.join(out, 'compile.log'), (compile.stdout || '') + (compile.stderr || ''));
assert.equal(compile.status, 0, 'See playerbootstrap/out/compile.log');
if (process.argv.includes('--prepare-only')) { console.log('Bootstrap fixture compiled; no GPU launched.'); process.exit(0); }
const guard = () => {
  const query = spawnSync('powershell.exe', ['-NoProfile', '-Command', '@(Get-Process sgpu-player -ErrorAction SilentlyContinue).Count'],
    { windowsHide: true, encoding: 'utf8', timeout: 15000 });
  assert.equal(query.status, 0); assert.equal(Number(query.stdout.trim()), 0, 'GPU/player active; preserve the existing player.');
};
const env = { ...process.env, SGPU_GSC: compiler, VK_ADD_LAYER_PATH: path.join(tools, 'vvl') };
function run(name, args, expected, pattern) {
  guard();
  const result = spawnSync(player, args, { windowsHide: true, encoding: 'utf8', timeout: 180000, maxBuffer: 8 * 1024 * 1024, env });
  const log = (result.stdout || '') + (result.stderr || '');
  fs.writeFileSync(path.join(out, name + '.log'), log);
  assert.equal(result.status, expected, result.error?.message || log); assert.match(log, pattern);
  guard(); return log;
}
// CLI failures are rejected before Vulkan initialization.
run('window-rejected', ['--set-component', '7:Bootstrap:Ready=true'], 1, /requires --headless/);
run('overflow-rejected', ['--headless', '--set-component', '4294967296:Bootstrap:Ready=true'], 1, /bad --set-component/);
run('limit-rejected', ['--headless', ...Array.from({ length: 65 }, () => ['--set-component', '7:Bootstrap:Ready=true']).flat()], 1, /at most 64/);
const dump = path.join(out, 'state.json');
const base = [fixture, '--headless', '--validation', '--tools', tools, '--cache', path.join(out, 'cache'),
  '--width', '32', '--height', '32', '--frames', '3', '--dt', '.0166666667'];
const overrides = ['7:Bootstrap:Ready=true', '7:Bootstrap:ProbePosition=[1.25,-2,3.5]', '7:Bootstrap:Seed=17', '7:Bootstrap:Factor=2.5'];
const log = run('valid', [...base, '--dump-components', dump, ...overrides.flatMap(value => ['--set-component', value])], 0, /SGPU_RESULT /);
assert.equal(JSON.parse(/SGPU_RESULT (\{.*\})/.exec(log)[1]).validation_errors, 0);
const state = JSON.parse(fs.readFileSync(dump, 'utf8')).find(s => s.type === 'Bootstrap');
assert.ok(state.Observed && state.Ticks >= 2, 'Bootstrap values were not observed by the first simulation tick.');
assert.deepEqual(state.FirstPosition, [1.25, -2, 3.5]); assert.equal(state.FirstValue, 42.5);
assert.equal(state.Starts, 1, 'OnStart must still run exactly once after initialization.');
assert.equal(state.StartObserved, true); assert.equal(state.StartValue, 42.5);
run('unknown-field', [...base, '--set-component', '7:Bootstrap:Missing=1'], 1, /Bootstrap has no field 'Missing'/);
run('invalid-json', [...base, '--set-component', '7:Bootstrap:Ready={'], 1, /invalid JSON value/);
run('local-rejected', [...base, '--set-component', '7:Bootstrap:Scratch=1'], 1, /is \[Local\]/);
console.log('PASS: state/property bootstrap precedes the first tick; invalid, unknown and local values are rejected.');
