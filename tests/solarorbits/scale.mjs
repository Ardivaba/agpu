// Independent catalogue-to-runtime size checks. Distances may be compressed; radii must not be.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const option = name => { const i = process.argv.indexOf(name); return i < 0 ? undefined : process.argv[i + 1]; };
const project = path.resolve(option('--project') ?? path.join(here, '../../examples/island-gs'));
const catalog = JSON.parse(fs.readFileSync(path.join(project, 'tools/solar-system-data.json'), 'utf8'));
const manifest = JSON.parse(fs.readFileSync(path.join(project, 'solar/orbits.json'), 'utf8'));
const scene = JSON.parse(fs.readFileSync(path.join(project, 'scene.json'), 'utf8'));
const texture = fs.readFileSync(path.join(project, 'solar/orbits.bin'));
const bodies = [catalog.sun, ...catalog.planets, ...catalog.moons];
const earth = bodies.find(b => b.id === 399), moon = bodies.find(b => b.id === 301);
assert(earth && moon, 'Earth and Moon must be present.');
assert.equal(earth.meanRadiusKm, 6371.0084, 'JPL volumetric mean Earth radius, km.');
assert.equal(moon.meanRadiusKm, 1737.4, 'NASA lunar volumetric mean radius, km.');
assert.equal(earth.gameRadiusMeters, 1300, 'Keep the existing island scale.');
const scale = earth.gameRadiusMeters / earth.meanRadiusKm;
const near = (a, b, tolerance, label) => assert(Math.abs(a - b) <= tolerance, `${label}: ${a} != ${b}`);
let checks = 0;
for (const source of bodies) {
  const expected = source.meanRadiusKm * scale;
  const orbit = manifest.bodies.find(b => b.id === source.id);
  assert(orbit, source.name + ': missing orbit entry');
  const entities = scene.entities.flatMap(e => (e.components ?? []).filter(c => c.type === 'PlanetBody' && c.OrbitIndex === orbit.orbitIndex));
  assert.equal(entities.length, 1, source.name + ': must have one runtime body');
  const body = entities[0];
  near(source.gameRadiusMeters, expected, 1e-7, source.name + ' catalogue radius');
  near(orbit.radius, expected, 1e-7, source.name + ' orbit radius');
  near(body.Radius, expected, 1e-7, source.name + ' scene radius');
  // Orbit texture metadata stores float32 radii independently of the scene properties.
  const texel = 2 + orbit.orbitIndex * 2;
  assert.equal(texture.readFloatLE(8 + texel * 16), source.id, source.name + ' texture ID');
  assert.equal(texture.readFloatLE(8 + texel * 16 + 4), Math.fround(expected), source.name + ' texture radius');
  assert(body.Radius >= 0.1, source.name + ': runtime minimum radius must not inflate this body');
  checks += 6;
}
for (const planet of catalog.planets) {
  const moons = catalog.moons.filter(m => m.parentId === planet.id);
  assert(moons.length <= 5, planet.name + ': five-moon cap');
  if (planet.id === 399) assert.deepEqual(moons.map(m => m.id), [301]);
  if (planet.id === 499) assert.deepEqual(moons.map(m => m.id).sort(), [401, 402]);
}
const moonOrbit = manifest.bodies.find(b => b.id === 301), earthOrbit = manifest.bodies.find(b => b.id === 399);
const distance = Math.hypot(...moonOrbit.initialCenter.map((v, k) => v - earthOrbit.initialCenter[k]));
const ratio = moon.meanRadiusKm / earth.meanRadiusKm;
near(moon.gameRadiusMeters / earth.gameRadiusMeters, ratio, 1e-12, 'Moon/Earth radius ratio');
console.log(JSON.stringify({
  passed: true, bodies: bodies.length, checks, earthRadiusMeters: earth.gameRadiusMeters,
  moonRadiusMeters: moon.gameRadiusMeters, moonEarthRadiusRatio: ratio,
  initialMoonDistanceMeters: distance,
  initialAngularDiameterDegreesAtEarthCenter: 2 * Math.asin(moon.gameRadiusMeters / distance) * 180 / Math.PI,
  sources: ['https://ssd.jpl.nasa.gov/planets/phys_par.html', 'https://nssdc.gsfc.nasa.gov/planetary/factsheet/moonfact.html']
}, null, 2));
