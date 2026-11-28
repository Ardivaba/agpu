// Compose the researched catalogue with the original island scene. Runtime motion stays in GSharp.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
function option(name, fallback) {
  const i = args.indexOf(name);
  return i < 0 ? fallback : args[i + 1];
}
const project = option('--project', path.join(here, '..'));
const base = option('--base', path.join(project, 'scene.json'));
const output = option('--out', path.join(project, 'scene.json'));
const manifest = JSON.parse(fs.readFileSync(option('--orbits', path.join(project, 'solar/orbits.json')), 'utf8'));
const data = JSON.parse(fs.readFileSync(path.join(here, 'solar-system-data.json'), 'utf8'));
const appearance = JSON.parse(fs.readFileSync(path.join(here, 'solar-system-appearance.json'), 'utf8'));
const scene = JSON.parse(fs.readFileSync(base, 'utf8'));
const sources = new Map([data.sun, ...data.planets, ...data.moons].map(body => [body.id, body]));
const palettes = new Map(appearance.bodies.map(body => [body.id, body.rendererHints]));
const home = scene.entities.find(e => e.components?.some(c => c.type === 'PlanetBody' && c.AuthoredLand));
assert(home, 'The base scene must retain the existing Earth/island entity.');
const homeId = home.id;
const existingBodies = new Map(scene.entities.flatMap(e => {
  const body = e.components?.find(c => c.type === 'PlanetBody');
  return Number.isInteger(body?.OrbitIndex) && body.OrbitIndex >= 0 ? [[body.OrbitIndex, e]] : [];
}));
const existingSystem = scene.entities.find(e => e.components?.some(c => c.type === 'SolarSystem'));
const existingHud = scene.entities.find(e => e.components?.some(c => c.type === 'WorldNavigationHud'));
let nextId = Math.max(...scene.entities.map(e => e.id)) + 1;
// Re-running the tool replaces the generated catalogue rather than duplicating it.
scene.entities = scene.entities.filter(e => !e.components?.some(c => ['PlanetBody', 'SolarSystem', 'WorldNavigationHud'].includes(c.type)));
// Ground is now one shared heightfield renderer. Keep the camp props, remove only the excavation.
scene.entities = scene.entities.filter(e => !e.components?.some(c => c.type === 'CaveShelter'));
for (const entity of scene.entities) {
  const prop = entity.components?.find(c => c.type === 'Prop');
  if (prop?.Albedo?.startsWith('models/cave/')) {
    prop.SnapToTerrain = true;
    prop.Sink = .015;
    prop.TerrainDrape = prop.Height < .35;
  }
}
const globeMesh = { name: 'planet-surface-globe', primitive: 'strips', count: 32768, levels: 1, size: [2, 2, 2] };
const groundMesh = scene.meshes.find(mesh => mesh.name === 'planet-ground');
assert(groundMesh, 'Missing shared near terrain mesh.');
// Packed atlas rectangles share one stream budget across all four representatives.
groundMesh.count = 193120; groundMesh.levels = 1;
const terrainPatch = scene.entities.find(e => e.components?.some(c => c.type === 'PlanetTerrainPatch'));
assert(terrainPatch, 'The shared terrain patch entity must remain in the scene.');
const vertexCaches = scene.entities.flatMap(e => (e.components ?? []).filter(c => c.type === 'WorldTerrainPatchCache').map(c => ({ entity: e, component: c })));
assert(vertexCaches.length <= 1 && (!vertexCaches.length || vertexCaches[0].entity === terrainPatch), 'WorldTerrainPatchCache belongs once on the shared terrain patch entity.');
if (!vertexCaches.length) terrainPatch.components.push({ type: 'WorldTerrainPatchCache' });
// The sea is OceanGlobe's virtual geometry (one Nanite sea): the Ocean entity keeps its kernels and draws no mesh.
scene.meshes = scene.meshes.filter(mesh => mesh.name !== 'sea');
for (const e of scene.entities) if (e.components?.some(c => c.type === 'Ocean')) { delete e.mesh; delete e.material; delete e.castShadows; }
scene.meshes = scene.meshes.filter(mesh => mesh.name !== globeMesh.name);
scene.meshes.push(globeMesh);

function linear(hex) {
  return [1, 3, 5].map(i => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;
  });
}
// Deliberately artistic optical thickness and relief, separate from sourced sizes and orbital elements.
function atmosphere(name) {
  if (name === 'Earth') return [1, .22];
  if (name === 'Venus') return [3, .12];
  if (name === 'Mars') return [.12, .10];
  if (name === 'Titan') return [1.8, .16];
  if (name === 'Triton') return [.015, .025];
  if (['Jupiter', 'Saturn', 'Uranus', 'Neptune'].includes(name)) return [.65, .035];
  return [0, 0];
}
const records = [];
for (const orbit of manifest.bodies) {
  const source = sources.get(orbit.id), hints = palettes.get(orbit.id);
  assert(source && hints && Number.isInteger(orbit.orbitIndex), `Missing body data for ${orbit.name}.`);
  const isHome = orbit.name === 'Earth';
  const [density, height] = atmosphere(orbit.name);
  const props = {
    type: 'PlanetBody', Active: true, AuthoredLand: isHome, Center: orbit.initialCenter,
    Radius: orbit.radius, Seed: isHome ? 0 : orbit.id, OrbitIndex: orbit.orbitIndex,
    Kind: hints.kind, MaterialStyle: orbit.name === 'Jupiter' ? 2 : orbit.name === 'Titan' ? 4 : orbit.name === 'Venus' ? 5 : hints.materialStyle,
    Tint: hints.paletteSrgb.length ? linear(hints.paletteSrgb[0]) : [1, 1, 1],
    Axis: orbit.axis, AtmosphereDensity: density, AtmosphereHeight: height,
    Relief: ['Phobos', 'Deimos', 'Amalthea', 'Proteus', 'Larissa', 'Galatea'].includes(orbit.name) ? .12 : .02
  };
  if (orbit.name === 'Saturn') {
    props.RingInnerRadius = data.rings.Saturn.mainVisibleInnerRadiusKm * data.scalePolicy.gameMetersPerPhysicalKm;
    props.RingOuterRadius = data.rings.Saturn.mainVisibleOuterRadiusKm * data.scalePolicy.gameMetersPerPhysicalKm;
    props.RingOpacity = .8;
  }
  const previous = existingBodies.get(orbit.orbitIndex);
  const entity = isHome ? { ...home } : previous ? { ...previous } : { id: nextId++, name: orbit.name };
  entity.name = isHome ? 'Earth — Tidewatch Landing' : orbit.name;
  entity.components = [...(isHome ? home.components.filter(c => !['PlanetBody', 'PlanetGlobeTerrain'].includes(c.type)) : []), props];
  if (props.Kind <= 2) {
    entity.components.push({ type: 'PlanetGlobeTerrain', Map: `image:planet-surface-${orbit.id}:512x512` });
    entity.mesh = globeMesh.name;
    entity.material = 'grass'; // The GSharp surface shader supplies all materials.
    entity.castShadows = false;
    const bound = orbit.radius * 4.2 + 120;
    entity.scale = [bound, bound, bound];
  }
  scene.entities.push(entity);
  records.push({ name: orbit.name, catalogueId: orbit.id, entityId: entity.id, orbitIndex: orbit.orbitIndex });
}
scene.entities.push({ id: existingSystem?.id ?? nextId++, name: 'Precomputed Solar System', components: [
  { type: 'SolarSystem', Running: true, TimeScale: 120, Orbits: 'solar/orbits.bin' }
] });
scene.entities.push(existingHud ?? { id: nextId++, name: 'Ringgate solar navigation HUD', components: [{ type: 'WorldNavigationHud' }] });
const lightingCaches = scene.entities.filter(e => e.components?.some(c => c.type === 'PlanetTerrainLighting'));
assert(lightingCaches.length <= 1, 'The active observer needs exactly one terrain-lighting cache.');
if (!lightingCaches.length) scene.entities.push({ id: nextId++, name: 'Terrain sky visibility cache', components: [{ type: 'PlanetTerrainLighting' }] });
const weather = scene.entities.find(e => e.id === 1 && e.components?.some(c => c.type === 'Weather'));
assert(weather, 'The shared Weather entity 1 must remain in the scene.');
const sunLenses = scene.entities.flatMap(e => (e.components ?? []).filter(c => c.type === 'WorldSunLens').map(c => ({ entity: e, component: c })));
assert(sunLenses.length <= 1 && (!sunLenses.length || sunLenses[0].entity === weather), 'WorldSunLens belongs once on Weather entity 1.');
if (!sunLenses.length) weather.components.push({ type: 'WorldSunLens', SunFlareStrength: 0.3 });
else if (sunLenses[0].component.SunFlareStrength === undefined) sunLenses[0].component.SunFlareStrength = 0.3;
const materialTerrain = scene.entities.find(e => e.components?.some(c => c.type === 'Terrain'));
assert(materialTerrain, 'Missing shared Terrain entity.');
const materialBindings = scene.entities.flatMap(e => (e.components ?? []).filter(c => c.type === 'WorldTerrainMaterials').map(c => ({ entity: e, component: c })));
assert(materialBindings.length <= 1 && (!materialBindings.length || materialBindings[0].entity === materialTerrain), 'WorldTerrainMaterials belongs once on the shared Terrain entity.');
if (!materialBindings.length) materialTerrain.components.push({ type: 'WorldTerrainMaterials' });
scene.camera.far = 4e10;
assert.equal(new Set(scene.entities.map(e => e.id)).size, scene.entities.length, 'Duplicate scene entity ID.');
assert.equal(records.filter(e => e.name === 'Earth')[0].entityId, homeId);
assert.equal(records.length, 32);
assert.deepEqual(scene.entities.find(e => e.id === homeId).components.find(c => c.type === 'PlanetBody').Center, [0, -1300, 0]);
fs.mkdirSync(path.dirname(output), { recursive: true });
fs.mkdirSync(path.join(path.dirname(output), 'solar'), { recursive: true });
fs.writeFileSync(output, JSON.stringify(scene, null, 2) + '\n');
fs.writeFileSync(path.join(path.dirname(output), 'solar/scene-bodies.json'), JSON.stringify(records, null, 2) + '\n');
console.log(`Composed ${records.length} solar bodies; preserved Earth entity ${homeId}. ${output}`);
