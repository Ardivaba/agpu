// Full-scene L-key / night illumination regression. Run only with an exclusive GPU lane.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runPlayer } from '../islandspaceflight/player-process.mjs';
import { summarizeFile } from '../islandspaceflight/summarize-timing.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const option = name => { const at = process.argv.indexOf(name); return at < 0 ? undefined : process.argv[at + 1]; };
const source = path.resolve(option('--source') || path.join(repo, 'examples/island-gs'));
const out = path.resolve(option('--out') || path.join(repo, 'tests/out/ship-searchlights'));
const project = path.join(out, 'project');
const player = path.resolve(option('--player') || path.join(repo, 'build/sgpu-player.exe'));
const cache = path.resolve(option('--cache') || path.join(repo, 'tests/out/solar-system-work/cache'));
const compiler = path.join(repo, 'build/gsharp/gsc.exe');
const tools = path.join(repo, '.toolchain');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const phases = [
  { name: 'off', input: '', on: false },
  // Holding L must create one edge, not toggle at fixed-update frequency.
  { name: 'held-on', input: '0:76:1', on: true },
  { name: 'off-again', input: '0:76:1;20:76:0;40:76:1;60:76:0', on: false }
];
if (!process.argv.includes('--run-only')) {
  for (const name of ['Code', 'solar', 'scene.json', 'project.json', 'present.glsl'])
    fs.cpSync(path.join(source, name), path.join(project, name), { recursive: true });
  for (const name of ['models', 'textures']) {
    const link = path.join(project, name);
    if (!fs.existsSync(link)) fs.symlinkSync(path.join(source, name), link, process.platform === 'win32' ? 'junction' : 'dir');
  }
  const scene = read(path.join(project, 'scene.json'));
  const ship = scene.entities.find(e => e.components?.some(c => c.type === 'IslandShip'));
  assert(ship?.components.some(c => c.type === 'WorldVehicleLights'), 'Searchlights must be attached to the ship.');
  const cases = (option('--case') || 'moon-searchlights,homeground,ganymede-searchlights').split(',');
  const jobs = [];
  for (const name of cases) for (const phase of phases) {
    const destination = path.join(out, name, phase.name);
    const args = [path.join(repo, 'tests/solarorbits/gallery.mjs'), '--prepare-only', '--benchmark', '--validation',
      '--project', project, '--assets-root', source, '--player', player, '--cache', cache,
      '--out', destination, '--case', name, '--width', '1600', '--height', '900', '--frames', '480', '--warmup', '120'];
    if (name === 'homeground') args.push('--set-component', '1153:SolarSystem:SunElevationTest=-14');
    if (phase.input) args.push('--input', phase.input);
    const prepared = spawnSync(process.execPath, args, { encoding: 'utf8', windowsHide: true });
    assert.equal(prepared.status, 0, prepared.stdout + prepared.stderr);
    const plan = read(path.join(destination, 'plan.json'));
    assert.equal(plan.cases.length, 1);
    jobs.push({ name, phase, ship: ship.id, ...plan.cases[0], plan: path.join(destination, 'plan.json') });
  }
  fs.writeFileSync(path.join(out, 'jobs.json'), JSON.stringify({ source, project, player, cache, jobs }, null, 2));
  console.log('Prepared full-scene searchlight captures:', out);
  if (!process.argv.includes('--run')) process.exit(0);
}
const jobs = read(path.join(out, 'jobs.json')).jobs;
const results = [];
for (const job of jobs) {
  const guard = spawnSync('powershell.exe', ['-NoProfile', '-Command', '@(Get-Process sgpu-player -ErrorAction SilentlyContinue).Count'], { windowsHide: true, encoding: 'utf8' });
  assert.equal(guard.status, 0); assert.equal(Number(guard.stdout.trim()), 0, 'GPU lane is occupied.');
  const env = { ...process.env, SGPU_GSC: compiler, SGPU_KERNEL_INDIRECT: '1', SGPU_COMPILE_TRACE: '1', VK_ADD_LAYER_PATH: path.join(tools, 'vvl') };
  delete env.SGPU_GPU_PROFILE; delete env.SGPU_PARTICLES_SKIP; delete env.SGPU_PARTICLES_PROFILE;
  console.log('Running', job.name, job.phase.name);
  const run = await runPlayer(player, job.args, { log: job.output.log, env, onProgress: console.log });
  assert.equal(run.status, 0, 'See ' + job.output.log);
  const log = fs.readFileSync(job.output.log, 'utf8');
  assert(!/can't parse glTF|mesh left empty|\[error\]|\berror:/i.test(log), 'Invalid capture: ' + job.output.log);
  const native = JSON.parse(/SGPU_RESULT (\{.*\})/.exec(log)[1]);
  assert(native.ok); assert.equal(native.validation_errors, 0);
  const states = read(job.output.states), lights = states.find(s => s.type === 'WorldVehicleLights');
  const ship = states.find(s => s.type === 'IslandShip'), planet = states.find(s => s.type === 'IslandPlanet');
  assert(ship?.Ready && ship.Piloting);
  assert.equal(planet.ActiveBodyId, job.expectedActiveBodyId);
  assert.equal(lights?.entity, job.ship);
  assert.equal(lights.SwitchedOn, job.phase.on, 'L must toggle exactly once per press.');
  assert.equal(lights.Brightness, job.phase.on ? 1 : 0, 'The lamp must settle fully on/off.');
  for (const field of ['LightPosition', 'Forward', 'Side']) assert(lights[field].every(Number.isFinite));
  const timing = summarizeFile(job.output.times, { warmup: 120, expectedFrames: 480 });
  results.push({ name: job.name, phase: job.phase.name, lights, timing, image: job.output.image, native });
  fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(results, null, 2));
  console.log('PASS', job.name, job.phase.name, timing.gpu.medianMs);
}
// Returning the lights to off must restore the complete rendered frame, including the HUD.
for (const name of new Set(jobs.map(j => j.name))) {
  const off = results.find(r => r.name === name && r.phase === 'off');
  const again = results.find(r => r.name === name && r.phase === 'off-again');
  assert(fs.readFileSync(off.image).equals(fs.readFileSync(again.image)), 'Off/on/off changed the final scene: ' + name);
  const on = results.find(r => r.name === name && r.phase === 'held-on');
  assert(!fs.readFileSync(off.image).equals(fs.readFileSync(on.image)), 'On capture did not change: ' + name);
}
console.log('L edge/hold, full disable and Vulkan checks passed. Inspect screenshots to judge illumination.');
