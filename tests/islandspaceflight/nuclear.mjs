// Actual candidate projectile/impact/arsenal/particle hooks. Only expensive world rendering is replaced.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../..');
const source = path.resolve(process.env.SGPU_NUCLEAR_SOURCE || path.join(repo, 'examples/island-gs/Code'));
const assets = path.join(repo, 'examples/island-gs');
const out = path.join(here, 'out/nuclear'), fixture = path.join(out, 'fixture'), code = path.join(fixture, 'Code');
const tools = path.join(repo, '.toolchain'), compiler = path.join(repo, 'build/gsharp/gsc.exe');
const player = process.env.SGPU_TEST_PLAYER || path.join(repo, 'tests/out/spaceflight-build/sgpu-player.exe');
const prepareOnly = process.argv.includes('--prepare-only');
const selected = process.argv.find(value => value.startsWith('--case='))?.slice(7);
fs.mkdirSync(code, { recursive: true });
// Ship rendering belongs to the visual suite; keep its expensive fragment pipeline out of lifecycle tests.
if (fs.existsSync(path.join(code, 'ShipMesh.gs'))) fs.unlinkSync(path.join(code, 'ShipMesh.gs'));
for (const name of ['NuclearWarhead.gs', 'NuclearArsenal.gs', 'IslandShip.gs', 'IslandPlayer.gs', 'PlanetBody.gs', 'PlanetSpace.gs', 'IslandPlanet.gs', 'PlanetGeography.gs', 'Isl.gs', 'WalkableDeck.gs', 'CaveShelter.gs']) {
  let text = fs.readFileSync(path.join(source, name), 'utf8');
  if (name === 'PlanetBody.gs') text = text.replace('public sealed class PlanetBody', 'public sealed partial class PlanetBody');
  fs.writeFileSync(path.join(code, name), text);
}
fs.copyFileSync(path.join(repo, 'tests/islandspaceflight/Code/NuclearProbe.gs'), path.join(code, 'NuclearProbe.gs'));
fs.copyFileSync(path.join(here, 'Code/NuclearSalvoProbe.gs'), path.join(code, 'NuclearSalvoProbe.gs'));
fs.copyFileSync(path.join(here, 'Code/particle_queue_probe.glsl'), path.join(code, 'particle_queue_probe.glsl'));
fs.writeFileSync(path.join(code, 'Dependencies.gs'), `
public struct Env { public float Night; }
public static class PlanetRenderBridge { public static void SetFrame(float a,float b,Vector3 c,Vector3 d,Vector3 e,Vector3 f) {} }
public static class Weather { public static Env Read() => new Env(); }
public static class Light {
 public static Vector3 SunColor(Env e) => Vector3.One;
 public static Vector3 SkyEnvironment(Env e, Vector3 d) => new Vector3(.1f,.2f,.3f);
 public static Vector3 Fog(Env e, Vector3 c, float t, Vector3 d) => c;
 public static float F_Schlick(float a,float b)=>0f;
 public static float D_GGX(float a,float b)=>0f;
 public static float V_SmithGGX(float a,float b,float c)=>0f;
}
public static class PlanetSky {
 public static Vector3 Background(Env e, Vector3 p, Vector3 d, float pixel)=>new Vector3(.1f,.2f,.3f);
 public static bool ShellSpan(Vector3 p,Vector3 d,float r,float h,out float a,out float b){a=0f;b=0f;return false;}
}
public sealed class Prop : GpuComponent {
 [Property] public float CollisionRadius {get;set;}
 [Property] public float Height {get;set;}
}
public sealed class Ocean : GpuComponent { [State] public float Unused; public float WaterHeight(Vector2 p)=>0f; }
public sealed partial class NuclearWarhead {
 [Local] public int FixtureVolumeWork;
 void PrepareVolume() { FixtureVolumeWork = Stage == 2 && !VolumeHidden ? 1 : 0; }
}
`);
fs.copyFileSync(path.join(assets, 'present.glsl'), path.join(fixture, 'present.glsl'));
fs.writeFileSync(path.join(fixture, 'project.json'), JSON.stringify({
  renderpass: [{ type: 'image', name: 'Image', file: 'present.glsl', inputs: [{ channel: 0, type: 'scene' }] }],
  sgpu: { scene: 'scene.json', components: 'Code', tickRate: 60, particles: { capacity: 8192 } }
}));
const compile = spawnSync(compiler, [code, '--out', path.join(out, 'compiled'), '--project', fixture], { encoding: 'utf8', windowsHide: true, timeout: 120000 });
fs.writeFileSync(path.join(out, 'compile.log'), (compile.stdout || '') + (compile.stderr || ''));
assert.equal(compile.status, 0, 'GSharp compile failed; see tests/out/compile.log');

const clicks = frames => frames.flatMap(frame => [`${frame}:1000:1`, `${frame + 1}:1000:0`]);
const keys = (frames, key) => frames.flatMap(frame => [`${frame}:${key}:1`, `${frame + 1}:${key}:0`]);
const cases = [
  { name: 'land', site: [-1450, 1250], clearance: 60, dir: [0, -1, 0], frames: 200 },
  { name: 'ocean', site: [700, 0], clearance: 60, dir: [0, -1, 0], frames: 200 },
  { name: 'coast', site: [60, 59], clearance: 60, dir: [0, -1, 0], frames: 200 },
  { name: 'air', site: [-1450, 1250], clearance: 120, dir: [0, 0, 1], frames: 200, extra: keys([18], 82) },
  { name: 'flat-vacuum', site: [0, 0], clearance: 1500, dir: [0, 1, 0], frames: 180, extra: [...keys([12], 85), ...keys([110], 82)] },
  { name: 'body-anchor', site: [60, 59], clearance: 120, dir: [0, 0, 1], frames: 180, changeBody: true, extra: [...keys([18], 82), ...keys([70,110], 85)] },
  { name: 'inactive-blast', site: [60, 59], clearance: 120, dir: [0, 0, 1], frames: 180, deactivate: true, lifetime: 2, extra: keys([18], 82) },
  { name: 'inactive-flight', site: [0, 0], clearance: 300, dir: [0, 1, 0], frames: 790, deactivate: true },
  { name: 'rearm', site: [700, 0], clearance: 60, dir: [0, -1, 0], frames: 2120, extra: [...clicks([2010]), ...keys([2020], 82)] },
  { name: 'pool-latest-busy', pool: true, site: [0, 0], clearance: 300, dir: [0, 1, 0], frames: 120,
    input: [...clicks([5, 7, 9, 11, 13]), ...keys([18, 20, 22, 24], 82), ...clicks([26])] },
  { name: 'pool-reuse', pool: true, site: [0, 0], clearance: 300, dir: [0, 1, 0], frames: 2120,
    input: [...clicks([5, 7, 9, 11, 13]), ...keys([18, 20, 22, 24], 82), ...clicks([2010]), ...keys([2020], 82)] }
].filter(item => !selected || item.name === selected);
assert.ok(cases.length, 'Unknown --case.');
const emitter = { type: 'ParticleEmitter', Rate: 0, Burst: 0, Lifetime: [9, 9], Speed: [0, 0], Gravity: [0, 0, 0],
  Size: [12, 12, 8, 1], Sprite: 'builtin:soft', Blend: 'Alpha', Brightness: 1, Lighting: 0, Shadows: 0, Reserve: 768 };
const hash = filename => crypto.createHash('sha256').update(fs.readFileSync(filename)).digest('hex');
function requireFreeGpu() {
  const active = spawnSync('powershell.exe', ['-NoProfile', '-Command',
    "@(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -match '^sgpu-player$|^native.*_test$' } | Select-Object Id,ProcessName) | ConvertTo-Json -Compress"],
    { encoding: 'utf8', windowsHide: true });
  assert.equal(active.status, 0);
  assert.ok(!active.stdout.trim() || active.stdout.trim() === '[]', `Leave active GPU jobs untouched: ${active.stdout}`);
}
const identityFiles = [...fs.readdirSync(code).map(name => path.join(code, name)), compiler, path.join(path.dirname(compiler), 'GSharp.Compiler.dll')].filter(fs.existsSync);
if (!prepareOnly) identityFiles.push(player, path.join(path.dirname(player), 'sgpu.dll'));
const identity = Object.fromEntries(identityFiles.map(filename => [filename, hash(filename)]));
fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify({ source, player, identity, cases }, null, 2));
if (prepareOnly) { console.log(`CPU compiled actual weapon/arsenal/particles; prepared ${cases.length} cases, no GPU launch.`); process.exit(0); }
const summaries = [];
for (const item of cases) {
  requireFreeGpu();
  const scene = { schema: 1, camera: { position: [0, 120, 200], target: [0, 0, 0], fov: 60 }, entities: [
    { id: 101, components: [{ type: 'PlanetBody', Home: true, Center: [0,-1300,0], Radius: 1300 }] },
    { id: 9077, components: [{ type: 'PlanetBody', Center: [5000,-400,2000], Radius: 400, Seed: 17 }] },
    { id: 1, components: [{ type: 'IslandPlanet' }] },
    { id: 2, components: [{ type: 'IslandShip', Meshes: path.join(assets, 'models/ship/ships.bin').replaceAll('\\', '/'), ShowControls: false }] },
    { id: 3, components: [{ type: 'IslandPlayer' }] },
    { id: 4, components: [{ type: 'PlanetGeography' }] },
    { id: 6, components: [{ type: 'NuclearStart', Site: item.site, Clearance: item.clearance, Direction: item.dir,
      ChangeBody: !!item.changeBody, DeactivateBodies: !!item.deactivate }] },
    { id: 7, components: [{ type: 'NuclearProbe' }, { type: 'NuclearSalvoProbe' }] },
    // Reserve the living tide's 4096 slots as well, so four emitters cannot silently borrow its capacity.
    { id: 50, components: [{ type: 'ParticleEmitter', Rate: 0, Burst: 4096, Reserve: 4096, Lifetime: [0, 0], Size: [0, 0, 0, 0], Gravity: [0, 0, 0], Speed: [0, 0] }] }
  ] };
  for (let slot = 0; slot < (item.pool ? 4 : 1); slot++)
    scene.entities.push({ id: 30 + slot, components: [{ type: 'NuclearWarhead', Slot: slot, ...(item.lifetime ? { Lifetime: item.lifetime } : {}) }, structuredClone(emitter)] });
  if (item.pool) scene.entities.push({ id: 34, components: [{ type: 'NuclearArsenal', FireInterval: 0, ShowControls: false }] });
  fs.writeFileSync(path.join(fixture, 'scene.json'), JSON.stringify(scene));
  const dump = path.join(out, item.name + '.json');
  if (fs.existsSync(dump)) fs.unlinkSync(dump);
  const env = { ...process.env, SGPU_GSC: compiler, SGPU_KERNEL_INDIRECT: '1', VK_ADD_LAYER_PATH: path.join(tools, 'vvl') };
  delete env.SGPU_GPU_PROFILE;
  const run = spawnSync(player, [fixture, '--headless', '--validation', '--tools', tools, '--cache', path.join(out, 'cache'),
    '--width', '32', '--height', '18', '--frames', String(item.frames), '--dt', '.0166666667',
    '--input', (item.input || [...clicks([5]), ...(item.extra || [])]).join(';'), '--dump-components', dump],
    { encoding: 'utf8', windowsHide: true, timeout: 300000, maxBuffer: 32 * 1024 * 1024, env });
  const log = (run.stdout || '') + (run.stderr || '');
  fs.writeFileSync(path.join(out, item.name + '.log'), log);
  const marker = /SGPU_RESULT (\{.*\})/.exec(log);
  assert.ok(run.status === 0 && marker && !/\[error\]|\berror:/i.test(log), `${item.name}: native failure; see log`);
  const stats = JSON.parse(marker[1]);
  assert.equal(stats.validation_errors, 0); assert.equal(stats.frames, item.frames); assert.equal(stats.ticks, item.frames);
  assert.equal(stats.sound_events, 0); assert.equal(stats.sound_frames, 0, 'Blast audio must remain absent.');
  const states = JSON.parse(fs.readFileSync(dump, 'utf8'));
  const probe = states.find(x => x.type === 'NuclearProbe'), salvo = states.find(x => x.type === 'NuclearSalvoProbe');
  const weapons = states.filter(x => x.type === 'NuclearWarhead'), arsenal = states.find(x => x.type === 'NuclearArsenal');
  assert.equal(weapons.length, item.pool ? 4 : 1);
  assert.ok(probe && salvo); assert.equal(probe.Invalid, 0); assert.equal(salvo.Invalid, 0);
  assert.ok(probe.FlightTicks > 0 && (item.name === 'inactive-flight' || probe.BlastTicks > 0)); assert.ok(probe.RemapError < .01);
  if (item.name !== 'inactive-flight') assert.ok(salvo.MaxLiveDebris > 0, 'Actual particle hook/emitter must run.');
  assert.equal(salvo.DroppedParticles, 0);
  assert.ok(salvo.ValidEmitterTicks > 0, 'Gameplay must see the native emitter map alongside the UI module.');
  assert.equal(salvo.QueueMap[2], 4096, 'The reserved living-tide stand-in must remain alive during the salvo.');
  if (item.pool) {
    assert.ok(arsenal); assert.equal(arsenal.FireInterval, 0); assert.equal(arsenal.RejectedCooldown, 0);
    assert.equal(salvo.MaxFlights, 4); assert.equal(salvo.MaxBlasts, 4);
    const reused = item.name === 'pool-reuse';
    assert.equal(salvo.TotalShots, reused ? 5 : 4); assert.equal(salvo.TotalDetonations, reused ? 5 : 4);
    assert.equal(salvo.DetonationOrder, reused ? 43211 : 4321, 'R must detonate newest remaining flight first.');
    assert.deepEqual(salvo.ShotsBySlot, reused ? [2, 1, 1, 1] : [1, 1, 1, 1]);
    assert.equal(arsenal.Fired, reused ? 5 : 4); assert.equal(arsenal.RejectedFull, reused ? 1 : 2);
    assert.ok(salvo.MaxLiveDebris >= 380, 'Four separate airburst emitters must coexist alongside 4096 reserved particles.');
  } else {
    assert.equal(probe.Shots, item.name === 'rearm' ? 2 : 1);
    assert.equal(probe.Detonations, item.name === 'inactive-flight' ? 0 : item.name === 'rearm' ? 2 : 1);
    if (item.name === 'land') assert.ok(probe.Water < .02 && probe.Coupling > .2 && probe.BurstHeight < .6);
    if (item.name === 'ocean') assert.ok(probe.Water > .98 && probe.Coupling > .8 && probe.BurstHeight < .6);
    if (item.name === 'coast') assert.ok(probe.Water > .05 && probe.Water < .95 && probe.Coupling > .2);
    if (item.name === 'air') assert.ok(probe.BurstHeight > 90 && probe.Coupling === 0);
    if (item.name === 'flat-vacuum') {
      assert.ok(probe.Density < .001 && probe.Coupling === 0);
      assert.equal(weapons[0].LastRadius, 1300); assert.ok(salvo.FlatBlastTicks > 20);
    }
    if (item.name === 'body-anchor') {
      assert.equal(weapons[0].BodyId, 101, 'A blast remains attached to its original physical planet.');
      assert.equal(states.find(x => x.type === 'IslandShip').BodyId, 9077);
      assert.equal(states.find(x => x.type === 'IslandPlanet').ActiveBodyId, 9077);
      assert.ok(probe.MaxBlastDrift < .002, 'Changing the observer body cannot move an existing blast.');
    }
    if (item.deactivate) {
      assert.ok(states.filter(x => x.type === 'PlanetBody').every(x => x.Active === false), 'The fixture must actually deactivate every physical body.');
      assert.equal(weapons[0].Stage, 0, 'Losing the physical body must not prevent projectile/blast timeout.');
      assert.equal(weapons[0].FixtureVolumeWork, 0, 'Inactive volumes must retire their scheduled work.');
    }
  }
  assert.deepEqual(Object.fromEntries(identityFiles.map(filename => [filename, hash(filename)])), identity, 'Fixture/native/compiler changed during run.');
  const summary = { name: item.name, probe, salvo, arsenal, stats };
  summaries.push(summary); console.log(JSON.stringify(summary));
  fs.writeFileSync(path.join(out, 'summary.json'), JSON.stringify(summaries, null, 2));
}
