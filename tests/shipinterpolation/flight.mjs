// Full-game OnUpdate integration at a fractional physics tick. Default mode only prepares an isolated snapshot.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runPlayer } from '../islandspaceflight/player-process.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const options = {};
for (let i = 2; i < process.argv.length; i++) {
  const key = process.argv[i];
  assert(['--source', '--out', '--player', '--cache', '--run', '--run-only'].includes(key), 'Unknown option: ' + key);
  if (key === '--run' || key === '--run-only') { options[key] = true; continue; }
  const value = process.argv[++i]; assert(value && !value.startsWith('--'), 'Missing value: ' + key); options[key] = value;
}
assert(!(options['--run'] && options['--run-only']), 'Choose --run or --run-only.');
const source = path.resolve(options['--source'] || path.join(repo, 'examples/island-gs'));
const out = path.resolve(options['--out'] || path.join(repo, 'tests/out/ship-interpolation/flight'));
const project = path.join(out, 'project'), planPath = path.join(out, 'flight-plan.json');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const add = (a, b) => a.map((value, i) => value + b[i]), sub = (a, b) => a.map((value, i) => value - b[i]);
const mul = (a, scale) => a.map(value => value * scale), dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);
const length = a => Math.hypot(...a), norm = a => { assert(length(a) > 1e-12); return mul(a, 1 / length(a)); };
const mix = (a, b, alpha) => a.map((value, i) => value * (1 - alpha) + b[i] * alpha);
const clamp = value => Math.max(-1, Math.min(1, value));
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const smoothstep = (lo, hi, value) => { const t = Math.max(0, Math.min(1, (value - lo) / (hi - lo))); return t * t * (3 - 2 * t); };

if (!options['--run-only']) {
  assert(!fs.existsSync(planPath), 'Preserve the prepared snapshot; use --run-only or a fresh --out.');
  const relative = path.relative(source, out);
  assert(relative.startsWith('..' + path.sep) || path.isAbsolute(relative), 'Output must be outside the source project.');
  fs.mkdirSync(project, { recursive: true });
  for (const name of ['Code', 'solar', 'scene.json', 'project.json', 'present.glsl'])
    fs.cpSync(path.join(source, name), path.join(project, name), { recursive: true });
  for (const name of ['models', 'textures']) fs.symlinkSync(path.join(source, name), path.join(project, name), 'junction');
  const shipSource = fs.readFileSync(path.join(project, 'Code/IslandShip.gs'), 'utf8');
  assert(shipSource.includes('DisplayPosition = InterpolatedPosition( a );'), 'Actual OnUpdate must use the position helper.');
  assert(shipSource.includes('DisplayForward = mix( PreviousForward, FlightForward, a ).Normal;'), 'Update alpha inference when forward interpolation changes.');
  assert.equal(read(path.join(project, 'project.json')).sgpu.tickRate, 60, 'Fixture assumes 60 Hz physics.');
  const frames = 121, dt = '0.008333333333333333';
  const player = path.resolve(options['--player'] || path.join(repo, 'build/sgpu-player.exe'));
  const cache = path.resolve(options['--cache'] || path.join(repo, 'tests/out/solar-system-work/cache'));
  const galleryOut = path.join(out, 'gallery');
  const prepare = spawnSync(process.execPath, [path.join(repo, 'tests/solarorbits/gallery.mjs'), '--project', project,
    '--player', player, '--cache', cache, '--assets-root', source, '--out', galleryOut, '--case', 'mercurysurface',
    '--prepare-only', '--benchmark', '--validation', '--width', '960', '--height', '540', '--frames', String(frames), '--warmup', '1'],
    { windowsHide: true, encoding: 'utf8' });
  fs.writeFileSync(path.join(out, 'prepare.log'), (prepare.stdout || '') + (prepare.stderr || ''));
  assert.equal(prepare.status, 0, 'See prepare.log');
  const gallery = read(path.join(galleryOut, 'plan.json')), capture = gallery.cases[0];
  const directory = read(path.join(project, 'solar/scene-bodies.json'));
  const mercury = directory.find(body => body.name === 'Mercury'); assert(mercury);
  const scene = read(path.join(project, 'scene.json'));
  const body = scene.entities.find(entity => entity.id === mercury.entityId).components.find(component => component.type === 'PlanetBody');
  const ship = scene.entities.find(entity => entity.components?.some(component => component.type === 'IslandShip'));
  const planet = scene.entities.find(entity => entity.components?.some(component => component.type === 'IslandPlanet'));
  const solar = scene.entities.find(entity => entity.components?.some(component => component.type === 'SolarSystem'));
  const up = norm(sub(capture.eye, body.Center));
  const forward = norm(sub(capture.forward, mul(up, dot(capture.forward, up))));
  const altitude = 55, position = add(body.Center, mul(up, body.Radius + altitude));
  const bootstrap = { FlightPosition: position, PreviousPosition: position, FlightForward: forward, PreviousForward: forward,
    FlightUp: up, PreviousUp: up, Velocity: mul(forward, 14049), OrbitalVelocity: [0, 0, 0], FastBoost: 400,
    Spool: [1, 0], BodyId: mercury.entityId, BodyCenter: body.Center, LastRadius: body.Radius };
  const args = [...capture.args];
  const setArgument = (name, value) => { const index = args.indexOf(name); assert(index >= 0); args[index + 1] = String(value); };
  const setComponent = (entity, type, name, value) => {
    const prefix = `${entity}:${type}:${name}=`;
    const index = args.findIndex((argument, i) => i > 0 && args[i - 1] === '--set-component' && argument.startsWith(prefix));
    const setting = prefix + JSON.stringify(value);
    if (index < 0) args.push('--set-component', setting); else args[index] = setting;
  };
  setArgument('--dt', dt);
  for (const [name, value] of Object.entries(bootstrap)) setComponent(ship.id, 'IslandShip', name, value);
  setComponent(solar.id, 'SolarSystem', 'TimeScale', 0);
  args.push('--input', '0:78:1;0:87:1');
  const manifest = { project, player, cache, source, frames, dt, resolution: gallery.resolution, identity: gallery.identity,
    compiler: gallery.compiler, tools: args[args.indexOf('--tools') + 1], output: capture.output, args, bootstrap,
    shipEntity: ship.id, planetEntity: planet.id, solarEntity: solar.id, mercuryEntity: mercury.entityId,
    initialMeanAltitude: altitude, note: 'Unmodified full project; native typed startup/input only. Fixed 60 Hz physics and 120 Hz render updates; final odd frame should expose tick alpha 0.5. Timing is not a performance benchmark.' };
  fs.writeFileSync(planPath, JSON.stringify(manifest, null, 2));
  console.log('Prepared complete-asset fractional-tick Mercury flight:', planPath);
  if (!options['--run']) process.exit(0);
}

const plan = read(planPath);
const checkIdentity = () => {
  for (const [file, digest] of Object.entries(plan.identity)) assert.equal(hash(path.resolve(repo, file)), digest, 'Prepared input changed: ' + file);
};
checkIdentity();
assert(!fs.existsSync(plan.output.states), 'Preserve existing native evidence; prepare a fresh --out.');
const guard = spawnSync('powershell.exe', ['-NoProfile', '-Command',
  '@(Get-Process sgpu-player,scene_readback,sunlens_test -ErrorAction SilentlyContinue).Count'], { windowsHide: true, encoding: 'utf8' });
assert.equal(guard.status, 0); assert.equal(Number(guard.stdout.trim()), 0, 'GPU lane occupied.');
const env = { ...process.env, SGPU_GSC: plan.compiler, SGPU_COMPILE_TRACE: '1', SGPU_KERNEL_INDIRECT: '1', VK_ADD_LAYER_PATH: path.join(plan.tools, 'vvl') };
for (const key of ['SGPU_GPU_PROFILE', 'SGPU_PARTICLES_SKIP', 'SGPU_PARTICLES_PROFILE']) delete env[key];
const run = await runPlayer(plan.player, plan.args, { env, log: plan.output.log, onProgress: console.log });
const text = fs.readFileSync(plan.output.log, 'utf8');
assert.equal(run.status, 0, text.slice(-12000)); assert(!/\[error\]|\berror:/i.test(text), 'See native log.');
assert(!/\[warn\].*(?:can't parse glTF|mesh left empty)/i.test(text), 'Incomplete scene assets.');
const native = JSON.parse(/SGPU_RESULT (\{.*\})/.exec(text)[1]); assert(native.ok); assert.equal(native.validation_errors, 0);
checkIdentity();
const states = read(plan.output.states), find = (type, entity) => states.find(value => value.type === type && value.entity === entity);
const ship = find('IslandShip', plan.shipEntity), planet = find('IslandPlanet', plan.planetEntity);
const body = find('PlanetBody', plan.mercuryEntity), solar = find('SolarSystem', plan.solarEntity);
assert(ship?.Ready && ship.Piloting && body && planet && solar);
assert.equal(ship.BodyId, plan.mercuryEntity); assert.equal(planet.ActiveBodyId, plan.mercuryEntity);
assert.equal(ship.RenderBodyId, plan.mercuryEntity); assert.equal(ship.FastBoost, 400); assert.equal(solar.TimeScale, 0);
for (const name of ['PreviousPosition', 'FlightPosition', 'DisplayPosition', 'PreviousForward', 'FlightForward', 'DisplayForward'])
  assert(ship[name]?.length === 3 && ship[name].every(Number.isFinite), 'Missing/invalid native state or local field: ' + name);
const f0 = norm(ship.PreviousForward), f1 = norm(ship.FlightForward), displayed = norm(ship.DisplayForward);
const forwardCosine = clamp(dot(f0, f1)), tangent = norm(sub(f1, mul(f0, forwardCosine)));
const forwardAngle = Math.atan2(length(cross(f0, f1)), forwardCosine);
const displayedAngle = Math.atan2(dot(displayed, tangent), dot(displayed, f0));
// Invert normalized linear interpolation, retaining the endpoints' float-length differences.
const numerator = length(ship.PreviousForward) * Math.sin(displayedAngle);
const alpha = numerator / (length(ship.FlightForward) * Math.sin(forwardAngle - displayedAngle) + numerator);
assert(forwardAngle > .05 && forwardAngle < Math.PI - .01, 'Forward endpoints do not expose a useful fractional tick.');
assert(Math.abs(alpha - .5) < .001, 'Final OnUpdate did not expose the expected half tick: ' + alpha);
assert(length(sub(displayed, norm(mix(ship.PreviousForward, ship.FlightForward, alpha)))) < .00001, 'Displayed forward is outside its endpoint plane.');
const previous = sub(ship.PreviousPosition, body.Center), current = sub(ship.FlightPosition, body.Center);
const r0 = length(previous), r1 = length(current), u = norm(previous), v = norm(current);
const theta = Math.atan2(length(cross(u, v)), clamp(dot(u, v)));
assert(theta > .05 && theta < Math.PI - .01, 'Position endpoints do not expose meaningful chord sag.');
const radius = r0 * (1 - alpha) + r1 * alpha;
const direction = add(mul(u, Math.sin((1 - alpha) * theta) / Math.sin(theta)), mul(v, Math.sin(alpha * theta) / Math.sin(theta)));
const scale = body.OrbitIndex >= 0 ? Math.min(1, Math.max(body.Radius, .1) / 1300) : 1;
const endpointAltitude = Math.max(r0, r1) - body.Radius;
const follow = 1 - smoothstep(planet.FlatAltitude * scale, Math.max(planet.GlobeAltitude, planet.FlatAltitude + 1) * scale, endpointAltitude);
assert(follow > .99999, 'Fixture left full physical assistance: ' + follow);
const linear = mix(ship.PreviousPosition, ship.FlightPosition, alpha);
const expected = mix(linear, add(body.Center, mul(direction, radius)), follow);
const positionError = length(sub(ship.DisplayPosition, expected));
const radialError = Math.abs(length(sub(ship.DisplayPosition, body.Center)) - radius);
const chordSag = radius - length(sub(linear, body.Center));
const tolerance = Math.max(.005, radius * 3e-6);
const result = { native, resolution: plan.resolution, alpha, follow, forwardAngle, theta, meanRadius: radius,
  endpointAltitudes: [r0 - body.Radius, r1 - body.Radius], speed: length(ship.Velocity), chordSag,
  positionError, radialError, tolerance, screenshot: plan.output.image, sourceIdentity: plan.identity };
fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(result, null, 2));
assert(chordSag > 5, 'Fixture did not reproduce substantial old linear-interpolation sinking.');
assert(positionError < tolerance, 'Actual OnUpdate display position differs from the independent arc oracle.');
assert(radialError < tolerance, 'Actual OnUpdate display position lost its expected radius.');
console.log('PASS full-game fractional-tick flight:', JSON.stringify({ alpha, follow, chordSag, positionError, radialError, speed: result.speed }));
