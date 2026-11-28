// Capture the unmodified complete solar project using typed startup state, sharing its warmed cache.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runPlayer } from '../islandspaceflight/player-process.mjs';
import { summarizeFile } from '../islandspaceflight/summarize-timing.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), repo = path.resolve(here, '../..');
const defaults = path.join(repo, 'tests/out/solar-system-work');
const options = {};
const startupOverrides = [];
for (let i = 2; i < process.argv.length; i++) {
  const raw = process.argv[i], split = raw.indexOf('=');
  const key = split < 0 ? raw : raw.slice(0, split);
  assert(['--prepare-only', '--benchmark', '--profile', '--validation', '--record-motion', '--live-orbits', '--project', '--cache', '--assets-root', '--player', '--tools', '--out', '--case', '--timeout-ms', '--width', '--height', '--frames', '--warmup', '--set-component', '--terrain-route', '--input'].includes(key), 'Unknown option: ' + key);
  if (['--prepare-only', '--benchmark', '--profile', '--validation', '--record-motion', '--live-orbits'].includes(key)) { assert(split < 0); options[key] = true; continue; }
  const value = split < 0 ? process.argv[++i] : raw.slice(split + 1);
  assert(value && !value.startsWith('--'), 'Missing value: ' + key);
  if (key === '--set-component') {
    const match = /^(\d+):([A-Za-z_]\w*):([A-Za-z_]\w*)=(.+)$/.exec(value);
    assert(match, 'Expected entity:Type:Member=JSON for --set-component.');
    JSON.parse(match[4]); // The native typed schema additionally validates the entity, member and value.
    startupOverrides.push(value);
    continue;
  }
  options[key] = value;
}
const project = path.resolve(options['--project'] || path.join(defaults, 'project'));
const cache = path.resolve(options['--cache'] || path.join(defaults, 'cache'));
const assets = path.resolve(options['--assets-root'] || path.join(repo, 'examples/island-gs'));
const tools = path.resolve(options['--tools'] || path.join(repo, '.toolchain'));
const player = path.resolve(options['--player'] || process.env.SGPU_TEST_PLAYER || path.join(repo, 'build/sgpu-player.exe'));
const compiler = path.resolve(process.env.SGPU_GSC || path.join(repo, 'build/gsharp/gsc.exe'));
const out = path.resolve(options['--out'] || path.join(defaults, 'gallery', new Date().toISOString().replaceAll(':', '-')));
const timeoutMs = Number(options['--timeout-ms'] || 0);
assert(Number.isSafeInteger(timeoutMs) && timeoutMs >= 0, 'Invalid explicit timeout; default zero leaves cold compilation running.');
assert(!(options['--benchmark'] && options['--profile']), 'Choose benchmark or profile, not both.');
const profile = !!options['--profile'], benchmark = !!options['--benchmark'];
const warmup = Number(options['--warmup'] ?? (benchmark || profile ? 120 : 0));
const measured = benchmark || profile || warmup > 0;
const freezeOrbits = measured && !options['--live-orbits'];
const width = Number(options['--width'] ?? (measured ? 1600 : 960));
const height = Number(options['--height'] ?? (measured ? 900 : 540));
const frames = Number(options['--frames'] ?? (measured ? 480 : 8));
const validation = !!options['--validation'] || !measured;
assert([width, height].every(n => Number.isSafeInteger(n) && n >= 32 && n <= 8192), 'Resolution must be 32..8192 pixels.');
assert(Number.isSafeInteger(frames) && frames > 0 && frames <= 1000000, 'Invalid frame count.');
assert(Number.isSafeInteger(warmup) && warmup >= 0 && warmup < frames, 'Warmup must leave at least one measured frame.');
assert(!measured || warmup > 0, 'Timing runs require positive warmup for completed GPU timestamps.');
assert(!profile || frames - warmup >= 240, 'Profile runs need 240 frames after warmup to include a complete 120-frame GPU scope window.');
const relativeOutput = path.relative(project, out);
assert(relativeOutput.startsWith('..' + path.sep) || path.isAbsolute(relativeOutput), 'Capture output must be outside the live project.');
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
for (const file of [player, compiler]) assert(fs.existsSync(file), 'Missing tool: ' + file);
for (const dir of [tools, assets]) assert(fs.statSync(dir).isDirectory(), 'Missing directory: ' + dir);
const config = readJson(path.join(project, 'project.json'));
const scenePath = path.resolve(project, config.sgpu.scene), scene = readJson(scenePath);
// Native glTF mesh loading resolves beside the scene; --assets-root only supplies
// the component texture/data fallback. Missing meshes can otherwise yield a valid
// but incomplete scene and misleading performance results.
const meshFiles = (scene.meshes || []).flatMap(mesh => [mesh.gltf, mesh.virtualGeometry].filter(Boolean))
  .map(file => path.resolve(path.dirname(scenePath), file));
const missingMeshes = meshFiles.filter(file => !fs.existsSync(file));
assert.equal(missingMeshes.length, 0, 'Missing scene mesh assets. Copy or link the models directory into the isolated project before capturing:\n' + missingMeshes.join('\n'));
const code = path.resolve(project, config.sgpu.components);
const directoryPath = path.join(project, 'solar/scene-bodies.json'), orbitPath = path.join(project, 'solar/orbits.json');
const directory = readJson(directoryPath), orbits = readJson(orbitPath);
assert.equal(directory.length, 32); assert.equal(orbits.bodies.length, 32);
assert.equal(new Set(directory.map(b => b.entityId)).size, 32);
const component = (entity, type) => entity.components?.find(c => c.type === type);
const onlyEntity = type => {
  const found = scene.entities.filter(e => component(e, type));
  assert.equal(found.length, 1, 'Expected exactly one ' + type); return found[0];
};
const ship = onlyEntity('IslandShip'), walker = onlyEntity('IslandPlayer'), solar = onlyEntity('SolarSystem'); onlyEntity('IslandPlanet');
const bodies = new Map(directory.map(entry => {
  const orbit = orbits.bodies.find(b => b.id === entry.catalogueId);
  const entity = scene.entities.find(e => e.id === entry.entityId), body = component(entity || {}, 'PlanetBody');
  assert(orbit && body && orbit.orbitIndex === entry.orbitIndex && body.OrbitIndex === entry.orbitIndex, 'Body mapping mismatch: ' + entry.name);
  assert(Math.abs(body.Radius - orbit.radius) < 1e-6, 'Body radius mismatch: ' + entry.name);
  assert(Math.hypot(...body.Center.map((v, i) => v - orbit.initialCenter[i])) < 1e-6, 'Initial frame mismatch: ' + entry.name);
  return [entry.name, { ...entry, ...orbit, scene: body }];
}));
const source = fs.readFileSync(path.join(code, 'IslandShip.gs'), 'utf8');
// Reflection manifests list types only. Validate writable fields from actual GSharp declarations;
// the native player performs its own generated-schema validation before ticking.
const fields = new Map([...source.matchAll(/\[(Property|State|Local)\]\s+public\s+(\w+)\s+(\w+)/g)].map(m => [m[3], { scope: m[1], type: m[2] }]));
const walkerSource = fs.readFileSync(path.join(code, 'IslandPlayer.gs'), 'utf8');
const walkerFields = new Map([...walkerSource.matchAll(/\[(Property|State|Local)\]\s+public\s+(\w+)\s+(\w+)/g)].map(m => [m[3], { scope: m[1], type: m[2] }]));
if (measured) assert(/\[Property\]\s+public\s+float\s+TimeScale\b/.test(fs.readFileSync(path.join(code, 'SolarSystem.gs'), 'utf8')), 'SolarSystem.TimeScale must remain a writable float.');
assert(/Camera\.Set\([^;]*4e10f\s*\)/s.test(source), 'Ship camera must retain the 4e10-inch far range.');
const nativeParser = fs.readFileSync(path.join(repo, 'src/player/main.c'), 'utf8');
const flags = ['--headless', '--validation', '--assets-root', '--tools', '--cache', '--width', '--height', '--frames', '--dt', '--screenshot', '--dump-components', '--gpu-times', '--set-component'];
for (const flag of flags) assert(nativeParser.includes('"' + flag + '"'), 'Unsupported native flag: ' + flag);
const add = (a, b) => a.map((v, i) => v + b[i]), sub = (a, b) => a.map((v, i) => v - b[i]);
const mul = (a, k) => a.map(v => v * k), dot = (a, b) => a.reduce((n, v, i) => n + v * b[i], 0);
const norm = a => { const n = Math.hypot(...a); assert(n > 1e-12); return mul(a, 1 / n); };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const trackPath = path.resolve(project, component(solar, 'SolarSystem').Orbits || 'solar/orbits.bin');
const trackBytes = fs.readFileSync(trackPath);
function initialOrbitVelocity(body) {
  if (freezeOrbits) return [0, 0, 0];
  const texel = index => Array.from({ length: 4 }, (_, channel) => trackBytes.readFloatLE(8 + (index * 4 + channel) * 4));
  const header = texel(0);
  assert(header[0] === 314159 && header[1] === 1 && header[2] === directory.length, 'Unknown baked orbit table format.');
  const scale = component(solar, 'SolarSystem').TimeScale;
  assert(Number.isFinite(scale) && scale >= 0, 'Live orbital time scale must be explicit.');
  let velocity = [0, 0, 0], index = body.orbitIndex;
  const visited = new Set();
  while (index >= 0) {
    assert(Number.isInteger(index) && index < header[2] && !visited.has(index), 'Invalid parent chain in orbit table.');
    visited.add(index);
    const row = texel(1 + index * 2);
    if (row[1] > 0) {
      // At phase zero, cubic Hermite's derivative is the segment's initial tangent.
      // Tangents are scaled by segment duration; convert back to metres per game second.
      const tangent = texel(row[1] + 3).slice(0, 3);
      velocity = add(velocity, mul(tangent, 2 ** row[3] * row[2] * scale));
    }
    index = row[0];
  }
  assert(velocity.every(Number.isFinite));
  return velocity;
}
const orthogonal = (normal, hint) => {
  let value = sub(hint, mul(normal, dot(hint, normal)));
  if (Math.hypot(...value) < 1e-6) value = cross(normal, Math.abs(normal[1]) < .9 ? [0, 1, 0] : [1, 0, 0]);
  return norm(value);
};
const sun = bodies.get('Sun');
const sunDirection = body => norm(sub(sun.initialCenter, body.initialCenter));
function pose(name, body, eye, target, upHint, note, subjects = [body.name]) {
  const forward = norm(sub(target, eye)), up = orthogonal(forward, upHint);
  // CockpitEye is (0,.112,.055) at ModelMetres=10. Offset the ship so the desired camera eye is exact.
  assert(/ModelMetres\s*=\s*10f/.test(source) && /CockpitEye[^;]*0\.112f,\s*0\.055f/.test(source));
  const position = sub(sub(eye, mul(up, 1.12)), mul(forward, .55));
  return { name, subjects: subjects.map(n => ({ name: n, entityId: bodies.get(n).entityId, orbitIndex: bodies.get(n).orbitIndex })),
    ...(body.scene.Kind >= 0 && body.scene.Kind <= 2 ? { expectedActiveBodyId: body.entityId } : {}),
    eye, target, forward, up, position, radius: body.radius,
    centreDistanceInRadii: Math.hypot(...sub(eye, body.initialCenter)) / body.radius,
    sunlightCosine: dot(norm(sub(eye, body.initialCenter)), sunDirection(body)), note };
}
function orbitPose(name, nameOfBody) {
  const body = bodies.get(nameOfBody), light = sunDirection(body), lateral = orthogonal(light, body.axis);
  const normal = norm(add(light, mul(lateral, .22)));
  return pose(name, body, add(body.initialCenter, mul(normal, body.radius * 3.5)), body.initialCenter, body.axis,
    'Lit hemisphere at 3.5 body radii; actual ship camera and automatic IslandPlanet frame.');
}
function surfacePose(name, nameOfBody) {
  const body = bodies.get(nameOfBody), light = sunDirection(body), lateral = orthogonal(light, body.axis);
  const normal = norm(add(light, mul(lateral, 1.4)));
  const tangent = orthogonal(normal, body.axis);
  const altitude = Math.max(25, body.radius * .035);
  const targetNormal = norm(add(normal, mul(tangent, Math.min(80 / body.radius, .3))));
  const eye = add(body.initialCenter, mul(normal, body.radius + altitude));
  const target = add(body.initialCenter, mul(targetNormal, body.radius));
  return pose(name, body, eye, target, normal,
    `Low ${altitude.toFixed(2)} m hover above the mean sphere, oblique sunlight and a grazing terrain view. Actual radius is unchanged.`);
}
const earth = bodies.get('Earth');
function homeCanonical([x, y, z]) {
  const r = earth.radius, s = Math.hypot(x, z), angle = s / r, k = s > 0 ? Math.sin(angle) / angle : 1;
  return add(earth.initialCenter, [x * k * (1 + y / r), (r + y) * Math.cos(angle), z * k * (1 + y / r)]);
}
const homeEye = homeCanonical([69, 6, 61]);
function footPose(name, nameOfBody, sunLateral = 1.4, awayFromSun = false) {
  const body = bodies.get(nameOfBody), light = sunDirection(body), lateral = orthogonal(light, body.axis);
  const normal = norm(add(light, mul(lateral, sunLateral))), heading = orthogonal(normal, awayFromSun ? mul(light, -1) : body.axis);
  const feet = add(body.initialCenter, mul(normal, body.radius)), pitch = -.28;
  const eye = add(feet, mul(normal, 1.65));
  const forward = add(mul(heading, Math.cos(pitch)), mul(normal, Math.sin(pitch)));
  const horizontal = Math.hypot(normal[0], normal[2]), angle = Math.atan2(horizontal, normal[1]);
  const chart = horizontal > 1e-10 ? [normal[0] / horizontal * angle * body.radius, 0, normal[2] / horizontal * angle * body.radius] : [0, 0, 0];
  const result = pose(name, body, eye, add(eye, mul(forward, 20)), normal,
    'Actual IslandPlayer camera, mean-radius feet followed by normal gravity/grounding. Initial eye is nominal; final walker state records settling. Ship remains parked on Earth.');
  result.onFoot = true;
  result.walkerBootstrap = { Placed: true, CanonicalReady: true, BodyId: body.entityId, CanonicalFeet: feet,
    Feet: chart, Heading: heading, OnGround: true, Pitch: pitch, Vel: [0, 0, 0], CanonicalVelocity: [0, 0, 0] };
  return result;
}
const footCases = [footPose('moonfoot', 'Moon'), footPose('titanfoot', 'Titan'), footPose('europafoot', 'Europa'),
  footPose('marsfoot', 'Mars'), footPose('ganymedefoot', 'Ganymede')];
const motionCases = [];
// An explicit body-fixed location makes sharp real geology reproducible without replacing the ship controller.
// The route's height is a sampled starting surface height, not a synthetic collision plane.
const terrainRoute = options['--terrain-route'] ? readJson(path.resolve(options['--terrain-route'])) : null;
if (terrainRoute) {
  const body = bodies.get(terrainRoute.body);
  assert(body && body.scene.Kind >= 0 && body.scene.Kind <= 2, 'Terrain route requires a solid body.');
  for (const key of ['direction', 'heading']) assert(Array.isArray(terrainRoute[key]) && terrainRoute[key].length === 3
    && terrainRoute[key].every(Number.isFinite) && Math.hypot(...terrainRoute[key]) > 1e-8, 'Invalid terrain route ' + key);
  assert(Number.isFinite(terrainRoute.surfaceHeight) && Math.abs(terrainRoute.surfaceHeight) < body.radius,
    'Terrain route needs its finite sampled surface height.');
  const normal = norm(terrainRoute.direction), heading = orthogonal(normal, terrainRoute.heading);
  const clearance = terrainRoute.cameraClearance ?? 6;
  assert(Number.isFinite(clearance) && clearance >= 4.5 && clearance <= 30, 'Terrain route camera clearance must be 4.5..30 metres.');
  const eye = add(body.initialCenter, mul(normal, body.radius + terrainRoute.surfaceHeight + clearance));
  const traverse = pose(body.name.toLowerCase() + 'traverse', body, eye, add(eye, mul(heading, 20)), normal,
    'Real-controller low flight from a sampled sharp-terrain location. Pulsed ordinary W thrust; no boost, forced camera path or terrain-height override. Surface clearance may change with the actual terrain.');
  traverse.motion = 'traverse'; traverse.routeDirection = normal;
  traverse.shipOverrides = { OrbitalVelocity: initialOrbitVelocity(body), ShowControls: true };
  motionCases.push(traverse);
  const altitude = 1150 * Math.min(1, body.radius / 1300);
  const entryEye = add(body.initialCenter, mul(normal, body.radius + altitude));
  const entry = pose(body.name.toLowerCase() + 'entry', body, entryEye,
    add(entryEye, mul(heading, 20)), normal,
    'Actual Ctrl descent through projection blending at the same body-fixed sharp-terrain location used by the traverse.');
  entry.motion = 'descent'; entry.initialAltitude = altitude;
  entry.shipOverrides = { OrbitalVelocity: initialOrbitVelocity(body), ShowControls: true };
  motionCases.push(entry);
}
for (const nameOfBody of ['Mars', 'Ganymede']) {
  const prefix = nameOfBody.toLowerCase(), body = bodies.get(nameOfBody);
  const walk = footPose(prefix + 'walk', nameOfBody);
  walk.motion = 'walk'; walk.note += ' After warmup, W is held for four seconds, then released for settling.';
  motionCases.push(walk);
  const normal = norm(sub(walk.walkerBootstrap.CanonicalFeet, body.initialCenter));
  const heading = walk.walkerBootstrap.Heading;
  // Start below the relief envelope so normal collision lifts the ship to its landing clearance.
  // F still runs the real footprint/exit tests; a rejected landing is a test failure, never a synthetic handoff.
  const heightLimit = Math.min(120, body.radius * Math.max(body.scene.Relief, .1));
  const landEye = add(body.initialCenter, mul(normal, body.radius - heightLimit));
  const land = pose(prefix + 'land', body, landEye, add(landEye, mul(heading, 20)), normal,
    'Real collision places the ship at surface clearance; F then attempts actual landing and leaves its exterior next to the walker.');
  land.lands = true; land.motion = 'land';
  motionCases.push(land);
  const scale = Math.min(1, body.radius / 1300), altitude = 1150 * scale;
  const descentEye = add(body.initialCenter, mul(normal, body.radius + altitude));
  const descent = pose(prefix + 'descent', body, descentEye, add(descentEye, mul(norm(add(heading, mul(normal, -.12))), 20)), normal,
    'Ctrl descent from above the full-globe altitude through automatic projection blending, using the real ship controller.');
  descent.motion = 'descent'; descent.initialAltitude = altitude; descent.flatAltitude = 160 * scale;
  descent.shipOverrides = { OrbitalVelocity: initialOrbitVelocity(body) };
  descent.note += ' Initial orbital velocity follows the phase-zero baked Hermite derivative and all parent tracks, scaled by the scene clock; thrust velocity remains zero.';
  motionCases.push(descent);
  const flyEye = add(body.initialCenter, mul(normal, body.radius + 20));
  const fly = pose(prefix + 'fly', body, flyEye, add(flyEye, mul(heading, 20)), normal,
    'Ordinary W-only tangent flight near terrain; no Shift, B, or N. Exercises moving projection frames while all live orbital carry remains available.');
  fly.motion = 'fly'; motionCases.push(fly);
  const boostEye = add(body.initialCenter, mul(normal, body.radius + 20));
  const boost = pose(prefix + '-nburst', body, boostEye, add(boostEye, mul(heading, 20)), normal,
    'Stress reproduction: N held near terrain with an inherited 1.1-million-m/s tangent velocity, as can follow high-altitude fast travel. Bounded short-run benchmark; not ordinary walking.');
  boost.motion = 'boost';
  boost.shipOverrides = { Velocity: mul(heading, 1100000), FastBoost: 400, Spool: [1, 0] };
  motionCases.push(boost);
}
function nearShipPose(name, nameOfBody, away = false) {
  const result = footPose(name, nameOfBody), body = bodies.get(nameOfBody);
  const relative = sub(result.walkerBootstrap.CanonicalFeet, body.initialCenter);
  const parked = add(relative, mul(result.walkerBootstrap.Heading, 8));
  const normal = norm(parked), horizontal = Math.hypot(normal[0], normal[2]);
  const angle = Math.atan2(horizontal, normal[1]);
  result.nearShip = { bodyId: body.entityId,
    parkXZ: horizontal > 1e-10 ? [normal[0] / horizontal * angle * body.radius, normal[2] / horizontal * angle * body.radius] : [0, 0] };
  if (away) {
    result.walkerBootstrap.Heading = mul(result.walkerBootstrap.Heading, -1);
    const up = norm(relative), pitch = result.walkerBootstrap.Pitch;
    result.forward = add(mul(result.walkerBootstrap.Heading, Math.cos(pitch)), mul(up, Math.sin(pitch)));
    result.up = orthogonal(result.forward, up);
    result.target = add(result.eye, mul(result.forward, 20));
  }
  result.note = `Actual walker with the real ship parked eight tangent metres ${away ? 'behind' : 'ahead'} on ${nameOfBody}; exercises exterior ship tracing after landing.`;
  return result;
}
for (const body of ['Mars', 'Ganymede']) {
  const prefix = body.toLowerCase();
  footCases.push(nearShipPose(prefix + 'foot-ship', body), nearShipPose(prefix + 'foot-away', body, true));
}
const saturn = bodies.get('Saturn'), saturnSun = sunDirection(saturn), saturnAxis = norm(saturn.axis);
const ringSide = dot(saturnAxis, saturnSun) < 0 ? -1 : 1;
const ringNormal = norm(add(orthogonal(saturnAxis, saturnSun), mul(saturnAxis, ringSide)));
const neptune = bodies.get('Neptune'), triton = bodies.get('Triton');
const tritonOut = norm(sub(triton.initialCenter, neptune.initialCenter));
const tritonSide = orthogonal(tritonOut, sunDirection(triton));
const tritonEye = add(triton.initialCenter, mul(add(mul(tritonOut, 3), mul(tritonSide, 2)), triton.radius));
const toNeptune = norm(sub(neptune.initialCenter, tritonEye)), toTriton = norm(sub(triton.initialCenter, tritonEye));
const groupForward = norm(add(toNeptune, toTriton));
const previewCases = [
  pose('homeground', earth, homeEye, homeCanonical([95, 3, 44]), sub(homeEye, earth.initialCenter), 'Six-metre hover by the original landing area, automatically flat presentation.'),
  orbitPose('earthorbit', 'Earth'), orbitPose('marsnear', 'Mars'),
  orbitPose('moonorbit', 'Moon'), surfacePose('moonsurface', 'Moon'), surfacePose('marssurface', 'Mars'),
  surfacePose('titansurface', 'Titan'), surfacePose('venussurface', 'Venus'), surfacePose('europasurface', 'Europa'),
  surfacePose('ganymedesurface', 'Ganymede'),
  { ...pose('home-moon-overview', earth, homeEye, bodies.get('Moon').initialCenter, sub(homeEye, earth.initialCenter),
    'Starting island location aimed at the physically scaled Moon; RMB held to inspect celestial overview.', ['Moon']), input: '0:1001:1' },
  pose('saturnrings', saturn, add(saturn.initialCenter, mul(ringNormal, saturn.radius * 4)), saturn.initialCenter, saturnAxis,
    'Four body radii, 45 degrees above the sunlit ring plane; horizontal frame includes the main ring system.'),
  orbitPose('jupiter', 'Jupiter'),
  pose('neptune-triton', triton, tritonEye, add(tritonEye, mul(groupForward, 10000)), cross(toTriton, toNeptune),
    'Triton foreground at 3.61 moon radii with Neptune behind; their separation is placed horizontally. No body sizes changed.', ['Neptune', 'Triton'])
];
// Optional physical-Sun views for the existing-pass lens A/B. They leave ordinary gallery defaults unchanged.
function sunPose(name, body, eye, note, offset = .22) {
  const towardSun = norm(sub(sun.initialCenter, eye)), up = norm(sub(eye, body.initialCenter));
  const side = orthogonal(towardSun, cross(towardSun, up));
  const forward = norm(add(towardSun, mul(side, offset)));
  return pose(name, body, eye, add(eye, mul(forward, 1000)), up, note, [body.name, 'Sun']);
}
const earthLight = sunDirection(earth), earthSunSide = orthogonal(earthLight, earth.axis);
const moon = bodies.get('Moon'), moonLight = sunDirection(moon), moonSunSide = orthogonal(moonLight, moon.axis);
const moonSunNormal = norm(add(mul(moonLight, .2), moonSunSide));
const sunCases = [
  sunPose('home-sun', earth, homeEye, 'Authored island hover looking toward the real Sun; flat terrain frame and cached Earth clouds.'),
  sunPose('earth-sun-orbit', earth, add(earth.initialCenter, mul(earthLight, earth.radius * 3.5)),
    'Sun-facing orbit at 3.5 Earth radii; fully rolled frame, offset stellar disc and two subtle lens ghosts.'),
  sunPose('moon-sun-horizon', moon, add(moon.initialCenter, mul(moonSunNormal, moon.radius + 35)),
    'Low airless hover with the Sun near the horizon; tests opaque terrain occlusion without Earth clouds.'),
  sunPose('earth-sun-eclipse', earth, add(earth.initialCenter, add(mul(earthLight, -earth.radius * 4), mul(earthSunSide, earth.radius))),
    'Night-side Earth orbit with the planet partially overlapping the physical Sun; neither radius is modified.'),
  sunPose('home-sun-edge', earth, homeEye, 'Physical Sun near the horizontal screen edge; checks its localized fade.', 1.08)
];
function gasPose(name, nameOfBody, layer, night = false) {
  const body = bodies.get(nameOfBody);
  assert.equal(body.scene.Kind, 3, 'Gas case requires an actual gas giant: ' + nameOfBody);
  const scale = Math.max(.0001, Math.min(body.radius * .0025, 45));
  const light = sunDirection(body), side = orthogonal(light, body.axis);
  const normal = night ? mul(light, -1) : norm(add(light, mul(side, .9)));
  const tangent = orthogonal(normal, body.axis), altitude = scale * layer;
  const eye = add(body.initialCenter, mul(normal, body.radius + altitude));
  const forward = norm(add(tangent, mul(normal, layer > 10 ? -.5 : -.08)));
  const result = pose(name, body, eye, add(eye, mul(forward, scale * 8)), normal,
    `Gas deck at ${layer} cloud scales (${altitude.toFixed(2)} m) above mean radius; ${night ? 'night hemisphere' : 'oblique daylight'}, ${layer > 10 ? 'entry fade' : 'tangent fly-through'} view. No solid surface.`);
  result.gas = { cloudScaleMetres: scale, altitudeInCloudScales: layer, altitudeMetres: altitude, night };
  result.expectedActiveBodyId = body.entityId;
  const closest = [...bodies.values()].sort((a, b) => Math.abs(Math.hypot(...sub(result.position, a.initialCenter)) - a.radius)
    - Math.abs(Math.hypot(...sub(result.position, b.initialCenter)) - b.radius))[0];
  assert.equal(closest.entityId, body.entityId, 'Gas pose starts closer to a different body: ' + name);
  return result;
}
const gasSourcePath = path.join(code, 'PlanetGasSurface.gs');
const gasCases = [];
if (fs.existsSync(gasSourcePath)) {
  assert(/CloudScale\( float radius \) => clamp\( radius \* 0\.0025f, 0\.0001f, 45f \)/.test(fs.readFileSync(gasSourcePath, 'utf8')), 'Gas cloud scale changed; update capture altitudes deliberately.');
  for (const name of ['Jupiter', 'Saturn', 'Uranus', 'Neptune']) {
    const prefix = name.toLowerCase();
    gasCases.push(orbitPose(prefix + '-orbit', name), gasPose(prefix + '-entry', name, 30), gasPose(prefix + '-clouds', name, 1.25));
  }
  gasCases.push(gasPose('jupiter-deep', 'Jupiter', -3), gasPose('neptune-night', 'Neptune', 1.25, true));
}
// Physical night sides, with the real ship aimed toward nearby terrain. L can be replayed through --input.
const lightCases = ['Moon', 'Ganymede'].map(name => {
  const body = bodies.get(name), up = mul(sunDirection(body), -1), tangent = orthogonal(up, body.axis);
  const eye = add(body.initialCenter, mul(up, body.radius + 35));
  const forward = norm(add(tangent, mul(up, -.5)));
  return pose(name.toLowerCase() + '-searchlights', body, eye, add(eye, mul(forward, 100)), up,
    'True night hemisphere, thirty-five metres above mean radius, with the ship aimed down toward the ground.');
});
// Optional dry-regolith views; keep the default solar gallery unchanged.
const dustCases = [surfacePose('mercurysurface', 'Mercury'), footPose('mercuryfoot', 'Mercury')];
// Optional low-Sun ground view: actual body/Sun geometry, no lighting override.
const shadowCases = [footPose('moonshadowfoot', 'Moon', 4.9, true)];
const allCases = [...previewCases, ...gasCases, ...footCases, ...motionCases, ...sunCases, ...lightCases, ...dustCases, ...shadowCases];
const selected = options['--case'] ? options['--case'].split(',') : previewCases.map(c => c.name);
assert(new Set(selected).size === selected.length && selected.every(name => allCases.some(c => c.name === name)), 'Unknown/duplicate case. Available: ' + allCases.map(c => c.name).join(','));
const cases = allCases.filter(c => selected.includes(c.name));
function validateBootstrap(values, declarations = fields, entity = ship, type = 'IslandShip') {
  assert(Object.keys(values).length <= 64 && Number.isInteger(entity.id) && entity.id >= 0 && entity.id <= 0xffffffff);
  for (const [name, value] of Object.entries(values)) {
    const field = declarations.get(name); assert(field && field.scope !== 'Local', 'Invalid writable field: ' + type + '.' + name);
    const valid = field.type === 'bool' ? typeof value === 'boolean' : ['Vector2', 'Vector3'].includes(field.type)
      ? Array.isArray(value) && value.length === Number(field.type.slice(-1)) && value.every(Number.isFinite)
      : field.type === 'float' ? Number.isFinite(value) : field.type === 'int' && Number.isInteger(value);
    assert(valid, 'Bootstrap type mismatch: ' + name);
  }
}
function hashes() {
  const files = [scenePath, path.join(project, 'project.json'), path.join(project, 'present.glsl'), directoryPath, orbitPath,
    path.join(project, 'solar/orbits.bin'), player, path.join(path.dirname(player), 'sgpu.dll'), compiler, ...meshFiles,
    ...fs.readdirSync(code).filter(n => /\.(gs|glsl)$/.test(n)).map(n => path.join(code, n))];
  return Object.fromEntries(files.sort().map(file => [path.relative(repo, file).replaceAll('\\', '/'), crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')]));
}
const identity = hashes();
fs.mkdirSync(out, { recursive: true });
for (const c of cases) {
  assert(Math.abs(dot(c.forward, c.up)) < 1e-10);
  c.bootstrap = { Ready: true, Piloting: true, Chase: false, Blend: 0, FlightPosition: c.position,
    PreviousPosition: c.position, FlightForward: c.forward, PreviousForward: c.forward, FlightUp: c.up,
    PreviousUp: c.up, Velocity: [0, 0, 0], OrbitalVelocity: [0, 0, 0], ShowControls: false };
  if (c.shipOverrides) Object.assign(c.bootstrap, c.shipOverrides);
  if (c.onFoot) {
    assert(frames >= 360, 'On-foot cases need settling time; use --benchmark --frames 600 --warmup 240.');
    assert(/EyeHeight\s*=\s*1\.65f/.test(fs.readFileSync(path.join(code, 'Isl.gs'), 'utf8')), 'Walker eye height changed.');
    assert(/Camera\.Set\([^;]*4e10f\s*\)/s.test(walkerSource), 'Walker camera must retain the 4e10-inch far range.');
    assert(/LastLandingTick\s*=\s*-1/.test(walkerSource), 'Walker landing bootstrap assumption changed.');
    const parked = homeCanonical([60, 6, 59]);
    Object.assign(c.bootstrap, { Piloting: false, LandingTick: -1, FlightPosition: parked, PreviousPosition: parked,
      FlightForward: [0, 0, -1], PreviousForward: [0, 0, -1], FlightUp: [0, 1, 0], PreviousUp: [0, 1, 0],
      BodyId: earth.entityId, BodyCenter: earth.initialCenter, LastRadius: earth.radius });
    if (c.nearShip) Object.assign(c.bootstrap, { Ready: false, ParkBodyId: c.nearShip.bodyId, ParkXZ: c.nearShip.parkXZ, ParkYaw: 0 });
    validateBootstrap(c.walkerBootstrap, walkerFields, walker, 'IslandPlayer');
  }
  validateBootstrap(c.bootstrap);
  if (c.motion === 'walk') {
    assert(frames >= warmup + 360, 'Walking needs 240 moving frames plus 120 settling frames after warmup.');
    c.input = `${warmup}:87:1;${warmup + 240}:87:0`;
  } else if (c.motion === 'land') {
    assert(frames >= 360, 'Landing needs at least 360 frames.');
    c.input = '120:70:1;121:70:0';
  } else if (c.motion === 'descent') {
    assert(frames >= warmup + 900, 'Descent needs at least 900 frames after warmup; use --frames 1200 --warmup 120.');
    c.input = `${warmup}:17:1;${frames - 1}:17:0`;
  } else if (c.motion === 'boost') {
    assert(frames >= 8, 'Fast-travel stress requires at least eight frames.');
    c.input = '0:78:1;0:87:1';
  } else if (c.motion === 'fly') {
    assert(frames >= warmup + 240, 'Normal low flight needs at least four seconds after warmup.');
    c.input = `${warmup}:87:1`;
  } else if (c.motion === 'traverse') {
    assert(frames >= warmup + 360, 'Terrain traverse needs at least six seconds after warmup.');
    const events = [];
    for (let frame = warmup; frame < frames - 1; frame += 30) {
      events.push(`${frame}:87:1`, `${Math.min(frame + 20, frames - 1)}:87:0`);
    }
    c.input = events.join(';');
  }
  c.output = { image: path.join(out, c.name + '.png'), states: path.join(out, c.name + '-state.json'),
    times: path.join(out, c.name + '-times.txt'), log: path.join(out, c.name + '.log') };
  c.args = [project, '--headless', ...(validation ? ['--validation'] : []), '--assets-root', assets, '--tools', tools, '--cache', cache,
    '--width', String(width), '--height', String(height), '--frames', String(frames), '--dt', '.0166666667', '--screenshot', c.output.image,
    '--dump-components', c.output.states, '--gpu-times', c.output.times,
    ...Object.entries(c.bootstrap).flatMap(([name, value]) => ['--set-component', ship.id + ':IslandShip:' + name + '=' + JSON.stringify(value)])];
  assert(!(c.input && options['--input']), 'Explicit input cannot replace a case-required input sequence.');
  if (c.input || options['--input']) c.args.push('--input', c.input || options['--input']);
  if (options['--record-motion']) {
    assert(c.motion, '--record-motion requires a walking, landing or descent case.');
    c.output.recording = path.join(out, c.name + '-recording');
    fs.mkdirSync(c.output.recording, { recursive: true });
    c.args.push('--record-dir', c.output.recording, '--record-start', String(c.lands ? 90 : warmup), '--record-stop', String(frames - 1));
  }
  if (c.onFoot) c.args.push(...Object.entries(c.walkerBootstrap).flatMap(([name, value]) => ['--set-component', walker.id + ':IslandPlayer:' + name + '=' + JSON.stringify(value)]));
  if (freezeOrbits) c.args.push('--set-component', solar.id + ':SolarSystem:TimeScale=0');
  c.args.push(...startupOverrides.flatMap(value => ['--set-component', value]));
}
const plan = { preparedAt: new Date().toISOString(), project, cache, assets, player, compiler, out, timeoutMs,
  virtualGeometry: { disabled: !!process.env.SGPU_VG_DISABLE && process.env.SGPU_VG_DISABLE !== '0', assets: (scene.meshes || []).filter(mesh => mesh.virtualGeometry).length },
  ...(terrainRoute ? { terrainRoute } : {}),
  resolution: [width, height], frames, warmup, mode: profile ? 'profile' : measured ? 'benchmark' : 'preview', cameraFarInches: 4e10, validation,
  orbitPolicy: freezeOrbits ? 'SolarSystem.TimeScale=0 via startup state; stationary orbital tracks keep the view stable. Cloud/weather animation remains active.' : 'Live orbital tracks, no time override.',
  timingScope: measured ? 'Fixed 60-Hz simulation. GPU timestamps and frame wall time are reported separately after explicit warmup. Named GPU scopes are inclusive; profiling adds timestamp instrumentation.' : 'Short preview only; raw timings do not establish steady performance.',
  bootstrapValidation: 'Actual GSharp Property/State declarations and native argument parser; native schema rechecks at startup.',
  note: 'No source or scene edits. Captures remain visually unreviewed until inspected. GPU percentiles describe this observed interval, not a whole-game guarantee. Motion recordings add encoder/copy overhead and are not headline performance runs.', identity, cases };
fs.writeFileSync(path.join(out, 'plan.json'), JSON.stringify(plan, null, 2));
console.log(JSON.stringify({ prepared: true, cases: cases.map(c => c.name), plan: path.join(out, 'plan.json'), cache }));
if (options['--prepare-only']) process.exit(0);
const env = { ...process.env, SGPU_GSC: compiler, SGPU_KERNEL_INDIRECT: '1', VK_ADD_LAYER_PATH: path.join(tools, 'vvl') };
for (const key of ['SGPU_GPU_PROFILE', 'SGPU_PARTICLES_SKIP', 'SGPU_PARTICLES_PROFILE']) delete env[key];
if (profile) env.SGPU_GPU_PROFILE = '1';
function summarizeProfile(log) {
  const records = [...log.matchAll(/SGPU_PROFILE (\{[^\r\n]*\})/g)].map(m => JSON.parse(m[1]));
  const windows = records.filter(r => Number.isInteger(r.frames) && Number.isInteger(r.frame_end))
    .map(r => ({ ...r, firstFrame: r.frame_end - r.frames + 1 }))
    .filter(r => r.firstFrame >= warmup && r.frame_end < frames)
    .map(r => ({ ...r, scopes: records.filter(s => s.frame_end === r.frame_end && typeof s.scope === 'string').sort((a, b) => b.mean_ms - a.mean_ms) }));
  assert(windows.length, 'No fully warmed GPU profile window; inspect player profiler support/log.');
  return { windows, qualification: 'Native GPU timestamps in complete 120-frame windows wholly after warmup. Scope durations are inclusive and must not be summed. Profile timings include instrumentation overhead.' };
}
const results = [];
for (const c of cases) {
  const guard = spawnSync('powershell.exe', ['-NoProfile', '-Command', '@(Get-Process sgpu-player -ErrorAction SilentlyContinue).Count'], { windowsHide: true, encoding: 'utf8' });
  assert.equal(guard.status, 0); assert.equal(Number(guard.stdout.trim()), 0, 'GPU lane occupied; no player was launched.');
  assert.deepEqual(hashes(), identity, 'Project or binary changed after preparation.');
  const metadata = { name: c.name, status: 'starting', started: new Date().toISOString(), pose: c, player, cache };
  const metaPath = path.join(out, c.name + '-metadata.json');
  const save = () => fs.writeFileSync(metaPath, JSON.stringify(metadata, null, 2));
  save();
  const run = await runPlayer(player, c.args, { env, log: c.output.log, timeoutMs,
    onStart: info => { Object.assign(metadata, info, { status: 'running' }); save(); console.log(JSON.stringify({ name: c.name, ...info })); },
    onProgress: info => { metadata.progress = info; save(); console.log(JSON.stringify({ name: c.name, ...info })); } });
  Object.assign(metadata, { run, finished: new Date().toISOString(), status: run.status === 0 ? 'captured' : 'failed' }); save();
  const text = fs.readFileSync(c.output.log, 'utf8'), match = /SGPU_RESULT (\{.*\})/.exec(text);
  assert(!/\[warn\].*(?:can't parse glTF|mesh left empty)/i.test(text), 'Native mesh loading failed; this capture does not represent the complete scene. See ' + c.output.log);
  assert.equal(run.status, 0, text.slice(-12000)); assert(match, 'Missing native completion result: ' + c.output.log);
  const result = JSON.parse(match[1]); assert.equal(result.validation_errors, 0);
  assert(!/\[error\]|\berror:/i.test(text), text.slice(-12000));
  assert.deepEqual(hashes(), identity, 'Source, scene or binary changed during capture.');
  for (const file of [c.output.image, c.output.states, c.output.times]) assert(fs.statSync(file).size > 0, 'Missing/empty capture output: ' + file);
  const states = readJson(c.output.states), shipState = states.find(s => s.type === 'IslandShip'), planetState = states.find(s => s.type === 'IslandPlanet');
  assert(shipState?.Ready && shipState.Piloting === !(c.onFoot || c.lands), c.lands ? 'Actual F landing was rejected at this site.' : 'Ship bootstrap did not persist.');
  assert(shipState.FlightPosition.every(Number.isFinite) && shipState.FlightForward.every(Number.isFinite));
  assert(planetState && directory.some(b => b.entityId === planetState.ActiveBodyId), 'Automatic frame selected no catalogued body.');
  if (c.expectedActiveBodyId !== undefined) assert.equal(planetState.ActiveBodyId, c.expectedActiveBodyId, 'Capture pose selected the wrong body.');
  const walkerState = states.find(s => s.type === 'IslandPlayer');
  if (c.onFoot || c.lands) {
    if (c.lands) assert(shipState.LandingTick >= 120 && walkerState.LastLandingTick === shipState.LandingTick, 'Real ship-to-walker landing handoff did not occur.');
    else assert.equal(shipState.LandingTick, -1, 'Unexpected ship landing override.');
    assert(walkerState?.Placed && walkerState.CanonicalReady && walkerState.OnGround, 'Walker did not settle onto the ground.');
    assert.equal(walkerState.BodyId, c.expectedActiveBodyId, 'Walker selected the wrong physical body.');
    for (const field of ['Feet', 'CanonicalFeet', 'Heading', 'Vel', 'CanonicalVelocity']) assert(walkerState[field]?.length === 3 && walkerState[field].every(Number.isFinite), 'Invalid walker vector: ' + field);
    assert(Math.hypot(...walkerState.CanonicalVelocity) < .05, 'Walker is still moving; increase settling frames/warmup.');
    assert(Math.abs(walkerState.Pitch - (c.lands ? 0 : c.walkerBootstrap.Pitch)) < 1e-5, 'Walker view pitch changed.');
    if (c.nearShip) {
      assert.equal(shipState.BodyId, c.expectedActiveBodyId, 'Nearby ship parked on the wrong physical body.');
      assert.equal(shipState.RenderBodyId, c.expectedActiveBodyId, 'Nearby exterior ship uses the wrong render body.');
      assert(Math.hypot(...sub(shipState.FlightPosition, walkerState.CanonicalFeet)) < 30, 'Nearby ship did not remain close to the walker.');
    }
  }
  let motionState = null;
  if (c.motion) {
    const bodyState = states.find(s => s.type === 'PlanetBody' && s.entity === c.expectedActiveBodyId);
    assert(bodyState?.Center?.every(Number.isFinite), 'Motion case has no final body centre.');
    motionState = { kind: c.motion, finalBend: planetState.Bend, finalCurvature: planetState.CurrentRadius,
      landingTick: shipState.LandingTick, finalShipAltitude: Math.hypot(...sub(shipState.FlightPosition, bodyState.Center)) - bodyState.Radius };
    if (c.motion === 'walk') {
      const body = [...bodies.values()].find(b => b.entityId === c.expectedActiveBodyId);
      const first = norm(sub(c.walkerBootstrap.CanonicalFeet, body.initialCenter));
      const last = norm(sub(walkerState.CanonicalFeet, bodyState.Center));
      motionState.walkedArcMetres = Math.atan2(Math.hypot(...cross(first, last)), dot(first, last)) * bodyState.Radius;
      assert(motionState.walkedArcMetres > 2, 'Scripted walker did not traverse enough ground to exercise a moving terrain frame.');
    }
    if (c.motion === 'descent') {
      assert(motionState.finalShipAltitude < c.initialAltitude * .5, 'Scripted descent did not traverse the altitude range.');
      assert(planetState.Bend < .15, 'Scripted descent did not reach the flat end of automatic projection blending.');
    }
    if (c.motion === 'boost') {
      motionState.finalSpeed = Math.hypot(...shipState.Velocity);
      assert.equal(shipState.FastBoost, 400, 'N fast-travel multiplier did not persist.');
      assert(motionState.finalSpeed > 100000, 'Fast-travel stress unexpectedly lost its inherited velocity.');
    }
    if (c.motion === 'traverse') {
      const last = norm(sub(shipState.FlightPosition, bodyState.Center));
      motionState.traversedArcMetres = Math.atan2(Math.hypot(...cross(c.routeDirection, last)), dot(c.routeDirection, last)) * bodyState.Radius;
      motionState.finalSpeed = Math.hypot(...shipState.Velocity);
      motionState.finalSurfaceClearance = shipState.Altitude;
      assert(motionState.traversedArcMetres > 5, 'Terrain traverse did not move far enough to cross detail boundaries.');
      assert(planetState.Bend < .05, 'Terrain traverse unexpectedly escaped the flat projection region.');
      assert.equal(shipState.FastBoost, 1, 'Terrain traverse must not use boosted motion.');
    }
    if (options['--record-motion']) {
      motionState.recordings = fs.readdirSync(c.output.recording).filter(n => n.endsWith('.mp4')).map(n => path.join(c.output.recording, n));
      assert(motionState.recordings.length > 0 && motionState.recordings.every(file => fs.statSync(file).size > 0), 'Missing motion video.');
    }
  }
  const solarDump = states.find(s => s.type === 'SolarSystem');
  if (freezeOrbits) assert.equal(solarDump?.TimeScale, 0, 'Orbital time freeze did not apply.');
  else if (options['--live-orbits']) assert.equal(solarDump?.TimeScale, component(solar, 'SolarSystem').TimeScale, 'Live orbital time scale changed.');
  // Keep the full native dump as the original artifact; do not duplicate eight 4096-entry buffers in metadata.
  const solarKeys = ['type', 'entity', 'alive', 'enabled', 'Running', 'TimeScale', 'Ready', 'HasSun', 'InitialFrame',
    'TrackCount', 'ShiftTick', 'OriginSector', 'OriginOffset', 'RebaseDelta'];
  const solarState = solarDump ? Object.fromEntries(solarKeys.filter(key => key in solarDump).map(key => [key, solarDump[key]])) : null;
  const timing = measured ? summarizeFile(c.output.times, { warmup, expectedFrames: frames }) : null;
  const gpuProfile = profile ? summarizeProfile(text) : null;
  Object.assign(metadata, { result, status: 'captured-unreviewed', shipState, walkerState, planetState, solarState, motionState, timing, gpuProfile }); save();
  results.push({ name: c.name, result, metadata: metaPath, image: c.output.image, motionState, timing, gpuProfile, visualReview: 'pending' });
  fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(results, null, 2));
  console.log('CAPTURED (visual review pending): ' + c.output.image);
  if (timing) console.log(`GPU: median ${timing.gpu.medianMs.toFixed(3)} ms, p95 ${timing.gpu.p95Ms.toFixed(3)} ms, max ${timing.gpu.maxMs.toFixed(3)} ms; frame wall median ${timing.wall.medianMs.toFixed(3)} ms.`);
}
