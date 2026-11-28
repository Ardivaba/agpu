// Actual ship fixed-step/controller code; rendering and terrain art are omitted, with a flat sea-level collision oracle.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runPlayer } from './player-process.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), repo = path.resolve(here, '../..');
const source = path.join(repo, 'examples/island-gs/Code'), out = path.join(here, 'out/flight-assist');
const fixture = path.join(out, 'fixture'), code = path.join(fixture, 'Code');
const compiler = path.join(repo, 'build/gsharp/gsc.exe'), tools = path.join(repo, '.toolchain');
const player = process.env.SGPU_TEST_PLAYER || path.join(repo, 'tests/out/ground-final-build/sgpu-player.exe');
fs.mkdirSync(code, { recursive: true });
const original = fs.readFileSync(path.join(source, 'IslandShip.gs'), 'utf8');
const end = original.indexOf('\tpublic Vector3 ChartPosition()');
assert(end > original.indexOf('\tbool TryLand('), 'Cannot identify the complete production fixed-step controller.');
fs.writeFileSync(path.join(code, 'IslandShip.gs'), original.slice(0, end) + '}\n');
for (const name of ['PlanetBody.gs', 'PlanetSpace.gs', 'IslandPlanet.gs', 'Isl.gs'])
  fs.copyFileSync(path.join(source, name), path.join(code, name));
fs.copyFileSync(path.join(here, 'Code/FlightAssistProbe.gs'), path.join(code, 'FlightAssistProbe.gs'));
fs.writeFileSync(path.join(code, 'Dependencies.gs'), `
public sealed class IslandPlayer : GpuComponent {
 [State] public bool Placed; [State] public bool CanonicalReady; [State] public Vector3 CanonicalFeet;
}
public sealed class Prop : GpuComponent { [Property] public float CollisionRadius {get;set;} }
public static class PlanetGeography { public const float MaximumHeight = 120f; public static float HeightOn(PlanetBody body, Vector3 p) => 0f; }
public static class PlanetRenderBridge { public static void SetFrame(float a,float b,Vector3 c,Vector3 d,Vector3 e,Vector3 f) {} }
public static class CaveShelter { public static float VoidDistance(Vector3 p) => 1e6f; }
`);
fs.writeFileSync(path.join(fixture, 'project.json'), JSON.stringify({ sgpu: { scene: 'scene.json', components: 'Code', tickRate: 60 } }));
const mesh = path.join(repo, 'examples/island-gs/models/ship/ships.bin').replaceAll('\\', '/');
function sceneFor(c) {
  return { schema: 1, entities: [
    { id: 11, components: [{ type: 'PlanetBody', Center: c.center, Radius: c.radius, Home: false }] },
    { id: 431, components: [{ type: 'PlanetBody', Center: c.handoff ? [10000, 0, 0] : [1e7, 0, 0], Radius: 1300 }] },
    { id: 912, components: [{ type: 'PlanetBody', Center: [-1e7, 0, 0], Radius: 40 }] },
    { id: 1, components: [{ type: 'IslandPlanet' }] },
    { id: 2, components: [{ type: 'IslandShip', Meshes: mesh, ShowControls: false, Sensitivity: .36 }] },
    { id: 3, components: [{ type: 'IslandPlayer' }] },
    { id: 4, components: [{ type: 'FlightAssistProbe', InitialAltitude: c.altitude,
      ExpectedPitch: Math.sin(c.pitch || 0), ExpectedUp: Math.cos(c.pitch || 0) * Math.cos(c.roll || 0) }] }
  ] };
}
const defaults = { center: [0, 0, 0], radius: 1300, altitude: 80, speed: 60, pitch: 0, roll: 0, frames: 600, input: ['0:87:down'] };
const cases = [
  { name: 'level-small', radius: 10, altitude: 20, speed: 20, frames: 1200, level: .08 },
  { name: 'level-translated', center: [12000, -500, 3000], roll: .55, level: .25 },
  { name: 'level-large', radius: 10000, center: [-20000, 6000, 9000], level: .5 },
  { name: 'intentional-climb', altitude: 60, pitch: .25, roll: .4, speed: 30, frames: 120, input: [], climb: true },
  { name: 'fast-ground', altitude: 3.5, pitch: -.2, speed: 20, frames: 300, input: ['0:87:down', '0:66:down'], ground: true },
  { name: 'space-normal', altitude: 10000, frames: 300, input: ['0:87:down', '20:68:down', '120:68:up'] },
  { name: 'space-fast', altitude: 10000, frames: 300, input: ['0:87:down', '20:68:down', '120:68:up', '60:66:down', '180:66:up'], reference: 'space-normal', boost: 40 },
  { name: 'space-shift', altitude: 10000, frames: 300, input: ['0:87:down', '0:16:down', '20:69:down', '120:69:up'] },
  { name: 'space-shift-fast', altitude: 10000, frames: 300, input: ['0:87:down', '0:16:down', '20:69:down', '120:69:up', '60:66:down', '180:66:up'], reference: 'space-shift', boost: 10 },
  { name: 'space-toggle', altitude: 10000, frames: 300, input: ['0:87:down', '100:16:down', '200:16:up'] },
  { name: 'space-toggle-fast', altitude: 10000, frames: 300, input: ['0:87:down', '100:16:down', '200:16:up', '60:66:down', '180:66:up', '210:66:down', '240:66:up'], reference: 'space-toggle', boost: 40 },
  { name: 'body-handoff', altitude: 2200, speed: 800, frames: 400, handoff: true,
    position: [3500, 0, 0], forward: [1, 0, 0], up: [0, 1, 0], input: ['0:87:down', '0:66:down'] }
].map(c => ({ ...defaults, ...c }));
fs.writeFileSync(path.join(fixture, 'scene.json'), JSON.stringify(sceneFor(cases[0])));
const compiled = spawnSync(compiler, [code, '--out', path.join(out, 'compiled'), '--project', fixture], { windowsHide: true, encoding: 'utf8', timeout: 120000 });
fs.writeFileSync(path.join(out, 'compile.log'), (compiled.stdout || '') + (compiled.stderr || ''));
assert.equal(compiled.status, 0, 'See flight-assist/out/compile.log');
if (process.argv.includes('--prepare-only')) { console.log('Prepared actual flight controller and assist/boost fixtures; no GPU launched.'); process.exit(0); }
const results = {};
const distance = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
for (const c of cases) {
  const guard = spawnSync('powershell.exe', ['-NoProfile', '-Command', '@(Get-Process sgpu-player -ErrorAction SilentlyContinue).Count'], { windowsHide: true, encoding: 'utf8' });
  assert.equal(guard.status, 0); assert.equal(Number(guard.stdout.trim()), 0, 'GPU lane occupied.');
  fs.writeFileSync(path.join(fixture, 'scene.json'), JSON.stringify(sceneFor(c)));
  const forward = c.forward || [Math.cos(c.pitch), Math.sin(c.pitch), 0];
  const up = c.up || [-Math.sin(c.pitch) * Math.cos(c.roll), Math.cos(c.pitch) * Math.cos(c.roll), Math.sin(c.roll)];
  const position = c.position || c.center.map((v, i) => v + (i === 1 ? c.radius + c.altitude : 0));
  const bootstrap = { Ready: true, Piloting: true, FlightPosition: position, FlightForward: forward, FlightUp: up,
    Velocity: forward.map(v => v * c.speed), FastBoost: 1, PreviousPosition: position, PreviousForward: forward, PreviousUp: up };
  const log = path.join(out, c.name + '.log'), state = path.join(out, c.name + '.json');
  const run = await runPlayer(player, [fixture, '--headless', '--validation', '--tools', tools, '--cache', path.join(out, 'cache'),
    '--width', '32', '--height', '18', '--frames', String(c.frames), '--dt', '.0166666667', '--input', c.input.join(';'),
    '--dump-components', state, ...Object.entries(bootstrap).flatMap(([name, value]) => ['--set-component', '2:IslandShip:' + name + '=' + JSON.stringify(value)])],
    { log, env: { ...process.env, SGPU_GSC: compiler, VK_ADD_LAYER_PATH: path.join(tools, 'vvl') }, onProgress: console.log });
  const text = fs.readFileSync(log, 'utf8'), native = /SGPU_RESULT (\{.*\})/.exec(text);
  assert.equal(run.status, 0, text); assert(native && !/\[error\]|\berror:/i.test(text), text);
  assert.equal(JSON.parse(native[1]).validation_errors, 0);
  const components = JSON.parse(fs.readFileSync(state, 'utf8'));
  const probe = components.find(x => x.type === 'FlightAssistProbe'), ship = components.find(x => x.type === 'IslandShip');
  assert(probe && ship && probe.Samples >= c.frames - 1, c.name + ': controller did not run');
  assert.equal(probe.Invalid, 0); assert(probe.MaximumAxesError < .002); assert(probe.MinimumClearance > 3.27, c.name + ': penetrated sea level');
  if (c.level) {
    assert(probe.MaximumAltitudeError < c.level, c.name + ': level flight gained altitude');
    assert(probe.MaximumPitchError < .002 && probe.MaximumUpError < .002, c.name + ': changed local pitch or roll');
  }
  if (c.climb) { assert(probe.MaximumAltitude > c.altitude + 5); assert(probe.MaximumPitchError < .002 && probe.MaximumUpError < .002, 'Assist fought intentional pitch/roll'); }
  if (c.reference) {
    const reference = results[c.reference].probe;
    assert.equal(probe.Boost90, c.boost); assert.equal(probe.Boost181, 1); assert.equal(probe.Boost241, 1);
    assert(distance(probe.Sample90.map(v => v / c.boost), reference.Sample90) < .02, 'B did not scale ordinary velocity');
    assert(distance(probe.Sample181, reference.Sample181) < .02 && distance(probe.Sample241, reference.Sample241) < .02, 'Boost momentum remained after release');
    assert(distance(probe.FinalNormalizedVelocity, reference.FinalNormalizedVelocity) < .02, 'B changed normal thrust/Shift dynamics');
    assert(distance(probe.FinalForward, reference.FinalForward) < .002 && distance(probe.FinalUp, reference.FinalUp) < .002, 'B changed manual steering');
  }
  if (c.handoff) assert(probe.BodyChanges > 0, 'Nearest-body handoff was not exercised');
  results[c.name] = { probe, ship: { Velocity: ship.Velocity, FastBoost: ship.FastBoost, Altitude: ship.Altitude } };
  fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(results, null, 2));
  console.log('PASS', c.name, JSON.stringify({ samples: probe.Samples, altitudeError: probe.MaximumAltitudeError, pitchError: probe.MaximumPitchError, bodyChanges: probe.BodyChanges }));
}
console.log('PASS: surface-frame transport, climb/roll, speed-scaled collision steps, B release, Shift interaction and body handoff.');
