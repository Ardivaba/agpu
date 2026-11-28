// Native regression for real physical controllers. Constant per-body ground isolates navigation;
// the separate geography suite validates terrain sampling. No render art or production state mutation.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const source = path.join(root, 'examples/island-gs/Code');
const out = path.join(here, 'out/canonical');
const fixture = path.join(out, 'fixture');
const code = path.join(fixture, 'Code');
const compiler = path.join(root, 'build/gsharp/gsc.exe');
const player = process.env.SGPU_TEST_PLAYER || path.join(root, 'tests/out/multiplanet-final-build/sgpu-player.exe');
const tools = path.join(root, '.toolchain');
const prepareOnly = process.argv.includes('--prepare-only');
const selected = process.argv.find(a => a.startsWith('--case='))?.slice(7);
assert.ok(!selected || ['inactive', 'antipode', 'boarding', 'landing', 'fold', 'transit'].includes(selected), 'Unknown --case.');
fs.mkdirSync(code, { recursive: true });
for (const name of ['IslandShip.gs', 'IslandPlayer.gs', 'PlanetBody.gs', 'PlanetSpace.gs', 'IslandPlanet.gs', 'Isl.gs']) {
  let text = fs.readFileSync(path.join(source, name), 'utf8');
  if (name === 'IslandPlayer.gs') text = text.replace('public sealed class IslandPlayer', 'public sealed partial class IslandPlayer');
  fs.writeFileSync(path.join(code, name), text);
}
fs.copyFileSync(path.join(here, 'Code/CanonicalControllerProbe.gs'), path.join(code, 'Probe.gs'));
fs.writeFileSync(path.join(code, 'Dependencies.gs'), `
public static class PlanetRenderBridge { public static void SetFrame(float a,float b,Vector3 c,Vector3 d,Vector3 e,Vector3 f) {} }
public static class PlanetGeography {
 public static float HeightOn(PlanetBody b, Vector3 p) => 5f + b.Seed * .1f;
}
public static class WalkableDeck {
 public static float GroundOn(PlanetBody b, Vector2 p, float h) => PlanetGeography.HeightOn(b,Vector3.Zero);
}
public static class CaveShelter { public static Vector3 ResolveMovement(Vector3 next,Vector3 previous)=>next; public static float VoidDistance(Vector3 p)=>1e6f; }
public sealed class Prop : GpuComponent { [Property] public float CollisionRadius {get;set;} [Property] public float Height {get;set;} }
public sealed class Ocean : GpuComponent { [State] public float Unused; public float WaterHeight(Vector2 p)=>0f; }
`);
const baseScene = { schema: 1, camera: { position: [0, 5, 0], target: [0, 5, 1], fov: 72 }, entities: [
  { id: 1, components: [{ type: 'IslandPlanet', FoldSeconds: .2 }] },
  { id: 2, components: [{ type: 'IslandShip', ShowControls: false,
    Meshes: path.join(root, 'examples/island-gs/models/ship/ships.bin').replaceAll('\\', '/') }] },
  { id: 3, components: [{ type: 'IslandPlayer' }] },
  { id: 4, components: [{ type: 'CanonicalStart' }] },
  { id: 5, components: [{ type: 'CanonicalProbe' }] },
  { id: 101, components: [{ type: 'PlanetBody', Home: true, Center: [0,-1300,0], Radius: 1300, Seed: 0 }] },
  { id: 7007, components: [{ type: 'PlanetBody', Center: [9000,300,-2000], Radius: 300, Seed: 7 }] },
  { id: 92341, components: [{ type: 'PlanetBody', Center: [-6000,-800,5000], Radius: 740, Seed: 13 }] }
] };
fs.writeFileSync(path.join(fixture, 'scene.json'), JSON.stringify(baseScene));
fs.writeFileSync(path.join(fixture, 'project.json'), JSON.stringify({ sgpu: { scene: 'scene.json', components: 'Code', tickRate: 60 } }));
const compiled = spawnSync(compiler, [code, '--out', path.join(out, 'compiled'), '--project', fixture], { encoding: 'utf8', windowsHide: true, timeout: 120000 });
fs.writeFileSync(path.join(out, 'compile.log'), (compiled.stdout || '') + (compiled.stderr || ''));
assert.equal(compiled.status, 0, 'GSharp fixture compile failed; see compile.log');
if (prepareOnly) { console.log(`CPU compiled canonical controller fixture: ${fixture}`); process.exit(0); }
const identityFiles = [...fs.readdirSync(code).map(name => path.join(code, name)), compiler,
  path.join(path.dirname(compiler), 'GSharp.Compiler.dll'), player, path.join(path.dirname(player), 'sgpu.dll')];
const hash = filename => crypto.createHash('sha256').update(fs.readFileSync(filename)).digest('hex');
const identity = Object.fromEntries(identityFiles.map(filename => [filename, hash(filename)]));
fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify({ player, constantGroundFixture: true, identity }, null, 2));

function run(name, mode, body, frames, input, angle = 0) {
  const active = spawnSync('powershell.exe', ['-NoProfile', '-Command', "@(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -match '^sgpu-player$|^native.*_test$' }).Count"], { encoding: 'utf8', windowsHide: true });
  assert.equal(active.status, 0); assert.equal(Number(active.stdout.trim()), 0, 'Keep active GPU jobs untouched.');
  const scene = structuredClone(baseScene);
  if (mode === 4) {
    scene.entities.find(e => e.id === 101).components[0].Center = [-8000,-1300,0];
    scene.entities.find(e => e.id === 7007).components[0].Center = [0,-300,0];
    Object.assign(scene.entities.find(e => e.id === 92341).components[0], { Center: [0,-300,1800], Radius: 300 });
  }
  if (mode < 0) for (const entity of scene.entities) for (const component of entity.components)
    if (component.type === 'PlanetBody') component.Active = false;
  Object.assign(scene.entities[3].components[0], { Mode: mode, Body: body, BoardAngle: angle });
  fs.writeFileSync(path.join(fixture, 'scene.json'), JSON.stringify(scene));
  const dump = path.join(out, `${name}.json`);
  if (fs.existsSync(dump)) fs.unlinkSync(dump);
  const result = spawnSync(player, [fixture, '--headless', '--validation', '--tools', tools, '--width', '32', '--height', '18',
    '--frames', String(frames), '--dt', '0.0166666667', '--input', input.join(';'), '--dump-components', dump],
  { encoding: 'utf8', windowsHide: true, timeout: 240000, env: { ...process.env, SGPU_GSC: compiler, VK_ADD_LAYER_PATH: path.join(tools, 'vvl') } });
  const log = (result.stdout || '') + (result.stderr || '');
  fs.writeFileSync(path.join(out, `${name}.log`), log);
  const marker = /SGPU_RESULT (\{.*\})/.exec(log);
  assert.equal(result.status, 0, `${name}: ${log}`); assert.ok(marker, `${name}: missing native result`);
  assert.equal(JSON.parse(marker[1]).validation_errors, 0);
  assert.equal(JSON.parse(marker[1]).frames, frames); assert.equal(JSON.parse(marker[1]).ticks, frames);
  assert.deepEqual(Object.fromEntries(identityFiles.map(filename => [filename, hash(filename)])), identity,
    'Source/compiler/native identity cannot change during the suite.');
  const values = JSON.parse(fs.readFileSync(dump, 'utf8'));
  const probe = values.find(v => v.type === 'CanonicalProbe');
  const ship = values.find(v => v.type === 'IslandShip');
  const walker = values.find(v => v.type === 'IslandPlayer');
  assert.ok(probe && ship && walker, 'Actual controllers must exist.');
  if (mode < 0) {
    assert.ok(probe.NoBodyFrames >= frames - 2 && !ship.Ready && !walker.CanonicalReady);
    assert.ok([...ship.FlightPosition, ...walker.CanonicalFeet].every(Number.isFinite));
    return { probe, ship, walker };
  }
  assert.ok(probe.Ticks >= frames - 3, 'Actual controllers must execute.');
  assert.equal(probe.Invalid, 0); assert.ok(probe.MaxAxisError < .002 && probe.MaxCameraError < .002);
  assert.equal(probe.ActiveBody, mode === 4 ? 92341 : body); assert.equal(walker.BodyId, mode === 4 ? 92341 : body);
  assert.ok(probe.MaxGroundError < .003, `Body-specific contact error ${probe.MaxGroundError}`);
  console.log(name, JSON.stringify(probe));
  return { probe, ship, walker };
}
const summary = {};
if (!selected || selected === 'inactive') summary.inactive = run('all-inactive', -1, 0, 24, []);
if (!selected || selected === 'antipode') {
  const r = run('antipode', 0, 7007, 240, ['2:87:1', '235:87:0']);
  assert.ok(r.probe.PathLength > 10 && r.probe.MaxStep < .06 && r.probe.MinHeadingAgreement > .9999);
  assert.ok(r.walker.Feet[2] < -900, 'Walk must cross the geographic antipode, not stop or reflect.');
  summary.antipode = r;
}
if (!selected || selected === 'boarding') {
  for (let n = 0; n < 8; n++) {
    const r = run(`board-${n}`, 1, n < 4 ? 7007 : 92341, 24, ['2:70:1', '3:70:0'], n * Math.PI / 4);
    assert.ok(r.ship.Piloting && r.probe.FlightTicks >= 20, 'F must board from each surrounding direction.');
    summary[`board-${n}`] = r;
  }
}
if (!selected || selected === 'landing') {
  const r = run('landing-third-body', 3, 92341, 180, ['2:70:1', '3:70:0', '10:87:1', '170:87:0']);
  assert.equal(r.probe.Landings, 1); assert.equal(r.ship.Piloting, false);
  assert.ok(r.walker.OnGround && r.probe.WalkingTicks > 170);
  const delta = r.walker.CanonicalFeet.map((x,i) => x - r.ship.LandedCanonicalFeet[i]);
  assert.ok(Math.hypot(...delta) > 6, 'Walk must continue after landing on a non-home body.');
  summary.landing = r;
}
if (!selected || selected === 'fold') {
  const controls = ['2:87:1', '180:87:0', '20:32:1', '90:32:0'];
  const a = run('flight-reference', 2, 7007, 240, controls);
  const b = run('flight-folded', 2, 7007, 240, [...controls, '30:85:1', '31:85:0', '130:85:1', '131:85:0']);
  assert.deepEqual(a.ship.FlightPosition, b.ship.FlightPosition, 'U cannot alter canonical flight position.');
  assert.deepEqual(a.ship.Velocity, b.ship.Velocity, 'U cannot alter physical velocity.');
  assert.ok(b.probe.FlatFrames > 30 && b.probe.CurvedFrames > 30);
  summary.fold = { reference: a, toggled: b };
}
if (!selected || selected === 'transit') {
  const controls = ['2:87:1', '2:16:1', '290:87:0', '290:16:0'];
  const a = run('transit-reference', 4, 7007, 300, controls);
  const b = run('transit-folded', 4, 7007, 300, [...controls, '80:85:1', '81:85:0', '220:85:1', '221:85:0']);
  assert.equal(a.probe.BodyChanges, 1); assert.equal(b.probe.BodyChanges, 1);
  assert.ok(a.probe.MaxFlightResidual < .0001 && b.probe.MaxFlightResidual < .0001,
    'Flight motion must remain within the explicit FP32 substep error bound.');
  assert.ok(a.probe.MaxCanonicalCameraError < .02 && b.probe.MaxCanonicalCameraError < .02);
  assert.ok(a.probe.MinCameraAgreement > .9998 && b.probe.MinCameraAgreement > .9998,
    'Canonical camera orientation must remain continuous across body selection and fold transitions.');
  assert.deepEqual(a.ship.FlightPosition, b.ship.FlightPosition, 'Body handoff and projection cannot remap physical position.');
  assert.deepEqual(a.ship.Velocity, b.ship.Velocity, 'Body handoff and projection cannot remap physical velocity.');
  assert.ok(b.probe.FlatFrames > 30 && b.probe.CurvedFrames > 30);
  summary.transit = { reference: a, toggled: b };
}
fs.writeFileSync(path.join(out, 'summary.json'), JSON.stringify(summary, null, 2));
console.log(`PASS: ${selected || 'full canonical controller suite'}; all executed native cases passed.`);
