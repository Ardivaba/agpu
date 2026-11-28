// Exercise the real Y targeting, flight and landing path in the complete solar project.
// Pose preparation is CPU-only; Vulkan starts only after the explicit prepare-only exit.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runPlayer } from '../islandspaceflight/player-process.mjs';
import { hashFile, summarizeFile } from '../islandspaceflight/summarize-timing.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../..');
const options = {};
for (let i = 2; i < process.argv.length; i++) {
  const raw = process.argv[i], split = raw.indexOf('=');
  const key = split < 0 ? raw : raw.slice(0, split);
  assert(['--project', '--player', '--cache', '--out', '--case', '--frames', '--prepare-only', '--help'].includes(key), 'Unknown option: ' + key);
  if (['--prepare-only', '--help'].includes(key)) {
    assert(split < 0, key + ' takes no value.'); options[key] = true; continue;
  }
  const value = split < 0 ? process.argv[++i] : raw.slice(split + 1);
  assert(value && !value.startsWith('--'), 'Missing value for ' + key); options[key] = value;
}
if (options['--help']) {
  console.log('node tests/shipautopilot/run.mjs [--project DIR] [--player EXE] [--cache DIR] [--out DIR] [--case NAME[,NAME...]] [--frames N] [--prepare-only]');
  console.log('Cases: moon-landing, moon-transfer, earth-landing, mars-landing, manual-cancel, toggle-cancel, held-thrust, gas-hover, mouse-cancel, no-target-control, no-target, sun-control, sun-rejected. Rejection cases automatically include their no-Y control.');
  process.exit(0);
}

const project = path.resolve(options['--project'] || path.join(repo, 'examples/island-gs'));
const player = path.resolve(options['--player'] || process.env.SGPU_TEST_PLAYER || path.join(repo, 'build/sgpu-player.exe'));
const cache = path.resolve(options['--cache'] || path.join(repo, 'tests/out/solar-system-work/cache'));
const out = path.resolve(options['--out'] || path.join(repo, 'tests/out/shipautopilot', new Date().toISOString().replaceAll(':', '-')));
const compiler = path.resolve(process.env.SGPU_GSC || path.join(repo, 'build/gsharp/gsc.exe'));
const tools = path.join(repo, '.toolchain');
const assets = path.join(repo, 'examples/island-gs');
const gallery = path.join(repo, 'tests/solarorbits/gallery.mjs');
const warmup = 120, width = 640, height = 360;
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const saveJson = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
const relativeOut = path.relative(project, out);
assert(relativeOut.startsWith('..' + path.sep) || path.isAbsolute(relativeOut), 'Output must be outside the source project.');
const config = readJson(path.join(project, 'project.json'));
const scene = readJson(path.resolve(project, config.sgpu.scene));
const code = path.resolve(project, config.sgpu.components);
const component = (entity, type) => entity.components?.find(c => c.type === type);
const onlyEntity = type => {
  const found = scene.entities.filter(entity => component(entity, type));
  assert.equal(found.length, 1, 'Expected exactly one ' + type); return found[0];
};
const shipEntity = onlyEntity('IslandShip'), autopilotEntity = onlyEntity('WorldZShipAutopilot');
const walkerEntity = onlyEntity('IslandPlayer'), solarEntity = onlyEntity('SolarSystem');
assert.equal(autopilotEntity.id, shipEntity.id, 'WorldZShipAutopilot must be attached to the ship.');
const autopilotSource = fs.readFileSync(path.join(code, 'WorldZShipAutopilot.gs'), 'utf8');
for (const [type, member] of [['bool', 'Engaged'], ['int', 'Phase'], ['int', 'TargetBodyId'], ['Vector3', 'CommandVelocity'], ['bool', 'RequestLanding']]) {
  assert(new RegExp('\\bpublic\\s+' + type + '\\s+' + member + '\\b').test(autopilotSource), 'Missing autopilot contract field: ' + member);
}
const directory = readJson(path.join(project, 'solar/scene-bodies.json'));
const orbits = readJson(path.join(project, 'solar/orbits.json'));
const namedBody = name => {
  const entry = directory.find(body => body.name === name);
  assert(entry, 'Missing body: ' + name);
  const orbit = orbits.bodies.find(body => body.id === entry.catalogueId);
  const entity = scene.entities.find(entity => entity.id === entry.entityId);
  assert(orbit && component(entity, 'PlanetBody'), 'Incomplete body: ' + name);
  return { ...entry, ...orbit, scene: component(entity, 'PlanetBody') };
};
const earth = namedBody('Earth');
const boostInput = '60:87:1;110:66:1;150:66:0;240:87:0';
const definitions = [
  { name: 'moon-landing', pose: 'moonorbit', target: 'Moon', frames: 3600, input: '120:89:1;121:89:0', outcome: 'landed' },
  { name: 'moon-transfer', pose: 'home-moon-overview', target: 'Moon', frames: 7200, input: '120:89:1;121:89:0', outcome: 'landed', live: true, transfer: true },
  { name: 'earth-landing', pose: 'earthorbit', target: 'Earth', frames: 4800, input: '120:89:1;121:89:0', outcome: 'landed' },
  { name: 'mars-landing', pose: 'marsnear', target: 'Mars', frames: 4800, input: '120:89:1;121:89:0', outcome: 'landed' },
  { name: 'manual-cancel', pose: 'moonorbit', target: 'Moon', frames: 300, input: '120:89:1;121:89:0;180:87:1;181:87:0', outcome: 'cancelled' },
  { name: 'toggle-cancel', pose: 'moonorbit', target: 'Moon', frames: 300, input: '120:89:1;121:89:0;180:89:1;181:89:0', outcome: 'cancelled' },
  { name: 'held-thrust', pose: 'moonorbit', target: 'Moon', frames: 300, input: '119:87:1;120:89:1;121:89:0;150:87:0', outcome: 'engaged' },
  { name: 'gas-hover', pose: 'jupiter', target: 'Jupiter', frames: 3600, input: '120:89:1;121:89:0', outcome: 'hover' },
  { name: 'mouse-cancel', pose: 'moonorbit', target: 'Moon', frames: 300, input: '120:89:1;121:89:0;180:m:15:0', outcome: 'cancelled' },
  { name: 'no-target-control', pose: 'earth-sun-orbit', target: 'Earth', aim: 'empty', frames: 300, input: boostInput, outcome: 'manual' },
  { name: 'no-target', pose: 'earth-sun-orbit', target: 'Earth', aim: 'empty', frames: 300, input: boostInput + ';120:89:1;121:89:0', outcome: 'rejected', control: 'no-target-control' },
  { name: 'sun-control', pose: 'earth-sun-orbit', target: 'Sun', aim: 'sun', frames: 300, input: boostInput, outcome: 'manual' },
  { name: 'sun-rejected', pose: 'earth-sun-orbit', target: 'Sun', aim: 'sun', frames: 300, input: boostInput + ';120:89:1;121:89:0', outcome: 'rejected', control: 'sun-control' }
];
const selected = options['--case'] ? options['--case'].split(',') : definitions.map(c => c.name);
assert(new Set(selected).size === selected.length && selected.every(name => definitions.some(c => c.name === name)), 'Unknown or repeated --case.');
for (const definition of definitions.filter(c => selected.includes(c.name))) {
  if (definition.control && !selected.includes(definition.control)) selected.push(definition.control);
}
const frameOverride = options['--frames'] === undefined ? null : Number(options['--frames']);
assert(frameOverride === null || (Number.isSafeInteger(frameOverride) && frameOverride > 240 && frameOverride <= 1000000), '--frames must be an integer in 241..1000000.');
fs.mkdirSync(out, { recursive: true });

function replaceArgument(args, flag, value) {
  const index = args.indexOf(flag);
  if (index < 0) args.push(flag, String(value)); else args[index + 1] = String(value);
}
function currentIdentity(identity) {
  return Object.fromEntries(Object.keys(identity).sort().map(file => [file, hashFile(path.resolve(repo, file))]));
}
function verifyIdentity(identity) {
  assert.deepEqual(currentIdentity(identity), identity, 'Source, scene, compiler, harness or runtime changed after preparation.');
}
const dot = (a, b) => a.reduce((sum, x, i) => sum + x * b[i], 0);
const sub = (a, b) => a.map((x, i) => x - b[i]);
const norm = a => a.map(x => x / Math.hypot(...a));
function reaim(camera, aim) {
  let forward = norm(sub(namedBody('Sun').initialCenter, camera.eye));
  if (aim === 'empty') {
    // Pick a clear sky direction from the actual catalogue; do not disable targeting or inject HUD state.
    const bodies = directory.map(body => namedBody(body.name)), outward = norm(sub(camera.eye, earth.initialCenter));
    let best = -Infinity;
    for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) {
      if (!(x || y || z)) continue;
      const candidate = norm([x, y, z]);
      if (dot(candidate, outward) < 0) continue;
      const clearance = Math.min(...bodies.map(body => {
        const delta = sub(body.initialCenter, camera.eye), distance = Math.hypot(...delta);
        return Math.acos(Math.max(-1, Math.min(1, dot(norm(delta), candidate)))) - Math.asin(Math.min(body.radius / distance, 1));
      }));
      if (clearance > best) { best = clearance; forward = candidate; }
    }
    assert(best > .5, 'No deterministic empty-sky direction clears every body by half a radian.');
    camera.minimumBodyEdgeAngle = best;
  }
  const up = norm(sub(camera.up, forward.map(x => x * dot(camera.up, forward))));
  const position = camera.eye.map((x, i) => x - up[i] * 1.12 - forward[i] * .55);
  Object.assign(camera, { forward, up, position, target: camera.eye.map((x, i) => x + forward[i] * 1000),
    note: 'Existing orbital eye, physically reoriented toward ' + (aim === 'sun' ? 'the Sun centre.' : 'empty sky.') });
  const changed = { FlightPosition: position, PreviousPosition: position, FlightForward: forward, PreviousForward: forward, FlightUp: up, PreviousUp: up };
  Object.assign(camera.bootstrap, changed);
  for (let i = 0; i < camera.args.length - 1; i++) {
    if (camera.args[i] !== '--set-component') continue;
    for (const [member, value] of Object.entries(changed)) {
      const prefix = shipEntity.id + ':IslandShip:' + member + '=';
      if (camera.args[i + 1].startsWith(prefix)) camera.args[i + 1] = prefix + JSON.stringify(value);
    }
  }
  return camera;
}
const physicsMembers = Object.fromEntries(['IslandShip', 'IslandPlayer', 'IslandPlanet', 'SolarSystem'].map(type => {
  const source = fs.readFileSync(path.join(code, type + '.gs'), 'utf8');
  const fields = [...source.matchAll(/\[State\]\s+public\s+\w+\s+(\w+)/g)].map(match => match[1]);
  assert(fields.length > 0, 'Missing physics state declarations: ' + type);
  return [type, fields];
}));
const cases = [];
for (const definition of definitions.filter(c => selected.includes(c.name))) {
  const c = { ...definition, frames: frameOverride ?? definition.frames, targetBody: namedBody(definition.target) };
  const folder = path.join(out, c.name), prepared = path.join(folder, 'pose');
  const args = [gallery, '--prepare-only', '--benchmark', '--validation', '--project', project, '--player', player, '--cache', cache,
    '--assets-root', assets, '--tools', tools, '--out', prepared, '--case', c.pose, '--frames', String(c.frames), '--warmup', String(warmup),
    '--width', String(width), '--height', String(height), ...(c.live ? ['--live-orbits'] : [])];
  const result = spawnSync(process.execPath, args, { cwd: repo, windowsHide: true, encoding: 'utf8' });
  assert.equal(result.status, 0, 'Gallery preparation failed:\n' + (result.stdout || '') + (result.stderr || ''));
  const plan = readJson(path.join(prepared, 'plan.json'));
  assert.equal(plan.cases.length, 1);
  c.camera = c.aim ? reaim(plan.cases[0], c.aim) : plan.cases[0];
  c.initialActiveBodyId = c.camera.expectedActiveBodyId;
  c.output = { image: path.join(folder, 'final.png'), states: path.join(folder, 'state.json'), times: path.join(folder, 'times.txt'),
    log: path.join(folder, 'run.log'), metadata: path.join(folder, 'metadata.json') };
  c.args = [...c.camera.args];
  replaceArgument(c.args, '--input', c.input); // Replace the overview pose's RMB replay; never inject a target or landing state.
  replaceArgument(c.args, '--screenshot', c.output.image);
  replaceArgument(c.args, '--dump-components', c.output.states);
  replaceArgument(c.args, '--gpu-times', c.output.times);
  c.identity = { ...plan.identity };
  // Capture the compiler assembly as well as its apphost, and the code that prepares/runs this test.
  for (const file of [fileURLToPath(import.meta.url), gallery, path.join(repo, 'tests/islandspaceflight/player-process.mjs'),
    path.join(repo, 'tests/islandspaceflight/summarize-timing.mjs'), path.join(path.dirname(compiler), 'GSharp.Compiler.dll')]) {
    assert(fs.existsSync(file), 'Missing test/compiler dependency: ' + file);
    c.identity[path.relative(repo, file).replaceAll('\\', '/')] = hashFile(file);
  }
  c.identity = Object.fromEntries(Object.entries(c.identity).sort(([a], [b]) => a.localeCompare(b)));
  for (let i = 0; i < c.args.length; i++) {
    if (c.args[i] !== '--set-component') continue;
    assert(!c.args[i + 1].includes(':WorldZShipAutopilot:'), 'Tests must acquire their target through Y.');
    assert(!/:(?:LandingTick|LandedFeet|LandedCanonicalFeet)=/.test(c.args[i + 1]), 'Tests must land through the controller.');
  }
  c.orbitPolicy = plan.orbitPolicy;
  cases.push(c);
}
const manifest = { preparedAt: new Date().toISOString(), project, player, compiler, cache, out, resolution: [width, height], warmup,
  fixedDeltaSeconds: 1 / 60, validation: true, cases,
  qualification: 'The complete game is bootstrapped into a gallery pose, with documented camera orientation changes for rejected-target cases. Normal key/mouse input drives targeting, flight and landing. Rejected requests are compared exactly with paired no-Y physics states; their HUD screenshots intentionally differ. Final-state checks do not prove every intermediate frame was collision-free. Timing samples include validation and cover only these views.' };
saveJson(path.join(out, 'plan.json'), manifest);
console.log(JSON.stringify({ prepared: true, cases: cases.map(c => c.name), plan: path.join(out, 'plan.json'), gpuLaunched: false }));
if (options['--prepare-only']) process.exit(0);

const env = { ...process.env, SGPU_GSC: compiler, SGPU_KERNEL_INDIRECT: '1', SGPU_COMPILE_TRACE: '1', VK_ADD_LAYER_PATH: path.join(tools, 'vvl') };
for (const key of ['SGPU_GPU_PROFILE', 'SGPU_PARTICLES_SKIP', 'SGPU_PARTICLES_PROFILE']) delete env[key];
function checkGpuLane() {
  const result = spawnSync('powershell.exe', ['-NoProfile', '-Command', '@(Get-Process sgpu-player -ErrorAction SilentlyContinue).Count'],
    { windowsHide: true, encoding: 'utf8' });
  assert.equal(result.status, 0, 'Cannot inspect the GPU lane.');
  assert.equal(Number(result.stdout.trim()), 0, 'GPU lane occupied; no test player was launched.');
}
const vector = (value, label) => assert(Array.isArray(value) && value.length === 3 && value.every(Number.isFinite), 'Invalid vector: ' + label);
function finite(value, label) {
  if (typeof value === 'number') assert(Number.isFinite(value), 'Nonfinite number: ' + label);
  else if (Array.isArray(value)) value.forEach((x, i) => finite(x, label + '[' + i + ']'));
  else if (value && typeof value === 'object') for (const [name, field] of Object.entries(value)) finite(field, label + '.' + name);
}
function checkState(c, states) {
  const find = (type, entity) => states.find(state => state.type === type && (entity === undefined || state.entity === entity));
  const ship = find('IslandShip', shipEntity.id), autopilot = find('WorldZShipAutopilot', shipEntity.id);
  const walker = find('IslandPlayer', walkerEntity.id), planet = find('IslandPlanet'), solar = find('SolarSystem', solarEntity.id);
  const target = find('PlanetBody', c.targetBody.entityId), home = find('PlanetBody', earth.entityId);
  for (const [name, state] of Object.entries({ ship, autopilot, walker, planet, solar, target, home })) {
    assert(state, 'Missing state: ' + name); finite(state, name);
  }
  assert(ship.Ready && solar.Ready && target.Active, 'Ship, solar system or destination was not ready.');
  const expectedTarget = c.outcome === 'manual' || c.aim === 'empty' ? -1 : c.targetBody.entityId;
  assert.equal(autopilot.TargetBodyId, expectedTarget, 'Unexpected acquired/retained target.');
  assert(Number.isInteger(autopilot.Phase) && autopilot.Phase >= 0 && autopilot.Phase <= 8, 'Invalid autopilot phase.');
  for (const member of ['FlightPosition', 'FlightForward', 'FlightUp', 'Velocity', 'OrbitalVelocity']) vector(ship[member], 'ship.' + member);
  vector(autopilot.CommandVelocity, 'autopilot.CommandVelocity'); vector(target.Center, 'target.Center');
  const axisError = Math.max(Math.abs(Math.hypot(...ship.FlightForward) - 1), Math.abs(Math.hypot(...ship.FlightUp) - 1),
    Math.abs(dot(ship.FlightForward, ship.FlightUp)));
  assert(axisError < .003, 'Ship orientation lost its orthonormal frame.');
  const altitude = Math.hypot(...sub(ship.FlightPosition, target.Center)) - target.Radius;
  const speed = Math.hypot(...ship.Velocity);
  const initialTargetRange = Math.hypot(...sub(c.camera.position, c.targetBody.initialCenter)) - c.targetBody.radius;
  if (c.live) assert(solar.TimeScale > 0, 'Live-orbit case was frozen.');
  else assert.equal(solar.TimeScale, 0, 'Frozen-orbit case unexpectedly advanced its orbits.');
  if (c.outcome === 'landed') {
    assert.equal(autopilot.Phase, 5, 'Autopilot did not finish landing; inspect Phase and site-search state.');
    assert.equal(autopilot.Engaged, false, 'Landed autopilot is still engaged.');
    assert.equal(autopilot.RequestLanding, false, 'Landing request was not cleared after arrival.');
    assert.equal(ship.Piloting, false, 'Actual ship-to-walker landing did not occur.');
    assert(ship.LandingTick >= warmup && ship.LandingTick <= c.frames, 'Missing actual landing tick.');
    assert.equal(ship.BodyId, c.targetBody.entityId, 'Ship landed on the wrong body.');
    assert.equal(planet.ActiveBodyId, c.targetBody.entityId, 'Observer frame did not reach the target.');
    assert.equal(walker.LastLandingTick, ship.LandingTick, 'Walker did not consume the landing handoff.');
    assert(walker.Placed && walker.CanonicalReady && walker.OnGround, 'Walker did not settle after landing.');
    assert.equal(walker.BodyId, c.targetBody.entityId, 'Walker landed on the wrong body.');
    for (const member of ['CanonicalFeet', 'Heading', 'CanonicalVelocity', 'Feet', 'Vel']) vector(walker[member], 'walker.' + member);
    assert(Math.hypot(...walker.CanonicalVelocity) < .05 && speed < .05, 'Landed actors did not stop.');
    assert(Math.hypot(...sub(walker.CanonicalFeet, ship.FlightPosition)) < 30, 'Walker exit is too far from the parked ship.');
  } else if (c.outcome === 'cancelled') {
    assert.equal(autopilot.Phase, 7, 'Manual/Y input did not cancel autopilot.');
    assert.equal(autopilot.Engaged, false, 'Cancelled autopilot is still engaged.');
    assert.equal(ship.Piloting, true, 'Cancellation unexpectedly landed or exited the ship.');
    assert.equal(ship.LandingTick, -1, 'Cancellation path performed an unexpected landing.');
  } else if (c.outcome === 'engaged') {
    assert.equal(autopilot.Engaged, true, 'Thrust held before Y incorrectly cancelled autopilot.');
    assert(autopilot.Phase >= 1 && autopilot.Phase <= 4, 'Held-thrust case did not remain in active flight.');
    assert.equal(ship.Piloting, true, 'Held-thrust case unexpectedly exited the ship.');
    assert.equal(ship.LandingTick, -1, 'Held-thrust case performed an unexpected landing.');
  } else if (c.outcome === 'manual' || c.outcome === 'rejected') {
    assert.equal(autopilot.Phase, c.outcome === 'manual' ? 0 : 8, 'Invalid-target request was not rejected cleanly.');
    assert.equal(autopilot.Engaged, false, 'Invalid target engaged autopilot.');
    assert.equal(autopilot.RequestLanding, false, 'Invalid target requested landing.');
    assert.equal(autopilot.CancelTick, -1, 'Rejected request incorrectly triggered a manual takeover.');
    assert.equal(ship.Piloting, true, 'Rejected request unexpectedly exited the ship.');
    assert.equal(ship.LandingTick, -1, 'Rejected request unexpectedly landed.');
    const hud = find('WorldNavigationHud');
    assert(hud, 'Missing actual target acquisition state.');
    if (c.aim === 'empty') assert.equal(hud.VisibleCandidates, 0, 'Empty-sky pose acquired a body.');
    else {
      assert(hud.VisibleCandidates > 0, 'Sun pose lost its target.');
      assert.equal(hud.FocusBodyId, c.targetBody.entityId, 'Sun rejection did not aim at the real Sun.');
    }
    assert(Math.hypot(...sub(ship.FlightPosition, c.camera.position)) > 100, 'Rejected-request comparison did not exercise moving flight.');
  } else {
    assert.equal(target.Kind, 3, 'Hover case requires a gas giant.');
    assert.equal(autopilot.Phase, 6, 'Gas arrival did not enter hover.');
    assert.equal(autopilot.Engaged, true, 'Gas hover must retain control to follow a moving destination.');
    assert.equal(ship.Piloting, true, 'Gas arrival incorrectly exited the ship.');
    assert.equal(ship.LandingTick, -1, 'Gas giant incorrectly acquired a solid landing.');
    assert.equal(ship.BodyId, c.targetBody.entityId, 'Gas hover selected the wrong body.');
    assert(altitude > 0 && altitude < initialTargetRange * .5, 'Gas hover did not approach a safe altitude above the cloud-top radius.');
  }
  let transfer = null;
  if (c.transfer) {
    assert.equal(c.initialActiveBodyId, earth.entityId, 'Transfer must begin in the Earth frame.');
    const initialRelative = sub(c.targetBody.initialCenter, earth.initialCenter), finalRelative = sub(target.Center, home.Center);
    const targetOrbitalTravelMetres = Math.hypot(...sub(finalRelative, initialRelative));
    assert(targetOrbitalTravelMetres > 1, 'The destination did not move relative to Earth.');
    assert.notEqual(ship.BodyId, c.initialActiveBodyId, 'Transfer never switched body.');
    transfer = { initialBodyId: c.initialActiveBodyId, finalBodyId: ship.BodyId, targetOrbitalTravelMetres,
      finalOriginSector: solar.OriginSector, finalOriginOffset: solar.OriginOffset,
      initialTargetCenter: c.targetBody.initialCenter, finalTargetCenter: target.Center };
  }
  return { shipState: ship, autopilotState: autopilot, walkerState: walker, planetState: planet, solarState: solar, targetState: target,
    finalAltitudeMetres: altitude, finalSpeedMetresPerSecond: speed, maxAxisError: axisError, transfer };
}

const results = [];
const completedPhysics = new Map();
for (const c of cases) {
  checkGpuLane(); verifyIdentity(c.identity);
  const metadata = { name: c.name, status: 'starting', started: new Date().toISOString(), project, player, cache, case: c,
    qualification: manifest.qualification };
  const save = () => saveJson(c.output.metadata, metadata);
  save();
  try {
    const run = await runPlayer(player, c.args, { env, log: c.output.log, timeoutMs: 0,
      onStart: info => { Object.assign(metadata, info, { status: 'running' }); save(); console.log(JSON.stringify({ name: c.name, ...info })); },
      onProgress: info => { metadata.progress = info; save(); console.log(JSON.stringify({ name: c.name, ...info })); } });
    Object.assign(metadata, { run, finished: new Date().toISOString() }); save();
    assert.equal(run.status, 0, 'Native player failed; see ' + c.output.log);
    const log = fs.readFileSync(c.output.log, 'utf8'), match = /SGPU_RESULT (\{[^\r\n]*\})/.exec(log);
    assert(match, 'Missing native completion result.');
    const result = JSON.parse(match[1]); metadata.result = result; save();
    assert.equal(result.ok, true); assert.equal(result.validation_errors, 0); assert.equal(result.frames, c.frames);
    assert(!/\[error\]|\berror:/i.test(log), 'Error in ' + c.output.log);
    assert(!/\[warn\].*(?:can't parse glTF|mesh left empty)/i.test(log), 'Incomplete mesh loading in ' + c.output.log);
    verifyIdentity(c.identity);
    for (const file of [c.output.image, c.output.states, c.output.times]) assert(fs.statSync(file).size > 0, 'Missing artifact: ' + file);
    const states = readJson(c.output.states);
    // Preserve the actual final states even when an outcome assertion fails.
    metadata.finalStates = states.filter(s => ['IslandShip', 'WorldZShipAutopilot', 'IslandPlayer', 'IslandPlanet', 'SolarSystem'].includes(s.type));
    save();
    if (c.outcome === 'manual' || c.outcome === 'rejected') {
      const physics = Object.fromEntries(Object.entries(physicsMembers).map(([type, members]) => {
        const state = states.find(s => s.type === type);
        assert(state && members.every(member => Object.hasOwn(state, member)), 'Missing persistent physics state: ' + type);
        return [type, Object.fromEntries(members.map(member => [member, state[member]]))];
      }));
      if (c.control) {
        assert(completedPhysics.has(c.control), 'Missing paired no-Y control: ' + c.control);
        metadata.physicsEquivalence = { control: c.control, exact: false, members: physicsMembers }; save();
        assert.deepEqual(physics, completedPhysics.get(c.control), 'Rejected Y changed physics relative to ' + c.control);
        metadata.physicsEquivalence.exact = true;
      }
      completedPhysics.set(c.name, physics);
    }
    const checked = checkState(c, states);
    const timing = summarizeFile(c.output.times, { warmup, expectedFrames: c.frames });
    Object.assign(metadata, checked, { timing, status: 'passed', screenshotReview: 'pending' }); save();
    results.push({ name: c.name, status: 'passed', metadata: c.output.metadata, phase: checked.autopilotState.Phase,
      targetBodyId: checked.autopilotState.TargetBodyId, landingTick: checked.shipState.LandingTick, timing });
    console.log('PASS ' + c.name + ': ' + JSON.stringify({ phase: checked.autopilotState.Phase, landingTick: checked.shipState.LandingTick,
      bodyId: checked.shipState.BodyId, altitudeMetres: checked.finalAltitudeMetres, gpuMedianMs: timing.gpu.medianMs }));
  } catch (error) {
    Object.assign(metadata, { status: 'failed', finished: new Date().toISOString(), failure: error.message }); save();
    results.push({ name: c.name, status: 'failed', metadata: c.output.metadata, failure: error.message });
    saveJson(path.join(out, 'results.json'), { complete: false, passed: false, results });
    throw error;
  }
}
saveJson(path.join(out, 'results.json'), { complete: true, passed: true, results });
console.log('PASS: ' + cases.length + ' autopilot case(s); ' + path.join(out, 'results.json'));
