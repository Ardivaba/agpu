// node examples/party/tools/build.mjs [--source-dir D:/Survival] [--scene-only] [--all]
// The party game's building: a skyscraper core at night, cut open toward the camera, three storeys 14 m apart (the
// roof, the freezer, the flood). Models are Synty's, converted from the owned packs into models/kit (committed) and
// laid out into scene.json by the tools/scene-<name>.mjs modules. A model is converted once; --all converts again.
// PARTY_GALLERY=<page> lays the converted models out in rows instead (to look at them), PARTY_FREECAM=1 leaves the
// camera component out so a picture's --camera stands.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeConverter } from './synty-convert.mjs';
import { files as soundFiles } from './make-sounds.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '..'), repo = path.resolve(root, '../..');
const option = name => { const i = process.argv.indexOf(name); return i < 0 ? null : process.argv[i + 1]; };
const source = path.resolve(option('--source-dir') || process.env.SURVIVAL_SOURCE_DIR || 'D:/Survival');
const KIT = 'models/kit';
const downloads = path.resolve(process.env.SYNTY_SOURCE_DIR || path.join(process.env.USERPROFILE || '', 'Downloads'));
const packs = {
  night: { dir: path.join(source, 'POLYGON_Nightclubs_SourceFiles_v3', 'SourceFiles'), fbx: 'FBX', lists: ['MaterialList_PolygonNightclubs.txt'], prefix: 'night_' },
  city: { dir: path.join(source, 'POLYGON_City_SourceFiles_v6'), fbx: 'FBX', lists: ['MaterialList_PolygonCity.txt'], prefix: 'city_', scale: 100 },
  build: { dir: path.join(source, 'POLYGON_Construction_SourceFiles_v5'), fbx: 'FBX', lists: ['MaterialList_PolygonConstruction.txt'], prefix: 'build_' },
  snow: { dir: path.join(source, 'POLYGON_Snow_Kit_SourceFiles_v4', 'SourceFiles'), fbx: 'FBX', lists: ['MaterialList_PolygonSnow.txt'], prefix: 'snow_' },
  apoc: { dir: path.join(source, 'POLYGON_Apocalypse_SourceFiles_v4'), fbx: 'FBX', lists: ['MaterialList_PolygonApocalypse.txt'], prefix: 'apoc_' },
  alpine: { dir: path.join(source, 'POLYGON_NatureBiomes_AlpineMountain_SourceFiles_v3'), fbx: 'FBX', lists: ['MaterialList_PNB_Alpine_Mountain.txt', 'MaterialList_PNB_Core.txt'], prefix: 'alp_' },
  palm: { dir: path.join(downloads, 'POLYGON_Palm_City_SourceFiles_v3', 'SourceFiles'), fbx: 'Models', lists: ['MaterialList_PolygonPalmCity.txt'], prefix: 'palm_' },
  shops: { dir: path.join(downloads, 'POLYGON_Shops_SourceFiles_v5', 'SourceFiles', 'Shops'), fbx: 'FBX', lists: ['MaterialList_PolygonShops.txt'], prefix: 'shops_' },
  office: { dir: path.join(downloads, 'POLYGON_Office_SourceFiles_v4', 'SourceFiles'), fbx: 'FBX', lists: ['MaterialList_PolygonOffice.txt'], prefix: 'office_' },
  casino: { dir: path.join(downloads, 'POLYGON_Casino_SourceFiles_v5'), fbx: 'FBX', lists: ['MaterialList_PolygonCasino.txt'], prefix: 'casino_' },
  adventure: { dir: path.join(downloads, 'POLYGON_Adventure_Pack_SourceFiles_v6'), fbx: 'FBX', lists: ['MaterialList_PolygonAdventure.txt'], prefix: 'adv_' },
};
const ASSETS = {};
// each storey and system lays out its own part of the scene: tools/scene-<name>.mjs may export `packs` and `assets`
// (merged into the tables above) and a default function, called with the tools below
const parts = [];
for (const file of fs.readdirSync(here).filter(f => /^scene-.+\.mjs$/.test(f)).sort()) {
  const part = await import('./' + file);
  Object.assign(packs, typeof part.packs === 'function' ? part.packs({ source, downloads }) : part.packs || {});
  Object.assign(ASSETS, part.assets || {});
  if (part.default) parts.push(part.default);
}
const catalogFile = path.join(root, KIT, 'catalog.json');
const saved = fs.existsSync(catalogFile) ? JSON.parse(fs.readFileSync(catalogFile, 'utf8')) : {};
const converting = !process.argv.includes('--scene-only'), kit = converting ? makeConverter({ root, repo, out: KIT, packs }) : null;
if (converting) {
  const all = process.argv.includes('--all'), kept = {};
  for (const [key, spec] of Object.entries(ASSETS)) {
    const pack = packs[String(Array.isArray(spec) ? spec[0] : spec).split(':')[0]], from = JSON.stringify(spec) + (pack?.scale ? ' x' + pack.scale : ''), had = saved[key];
    if (!all && had && had.from === from && had.parts.every(p => fs.existsSync(path.join(root, p.glb)))) { kept[key] = had; continue; }
    try { kept[key] = { ...kit.convert(key, spec), from }; } catch (e) { console.log(`build: ${key} (${from}) left out: ${e.message.split('\n')[0]}`); }
  }
  fs.writeFileSync(catalogFile, JSON.stringify(kept, null, 1));
}
const catalog = JSON.parse(fs.readFileSync(catalogFile, 'utf8'));

const scene = {
  schema: 1, name: 'Party: the building',
  camera: { position: [26, 24, 26], target: [0, 1.5, 0], fov: 30, near: 0.5, far: 900 },
  environment: {
    sky_top: [0.006, 0.01, 0.028], sky_horizon: [0.05, 0.04, 0.085], sky_ground: [0.004, 0.005, 0.009],
    sun: { direction: [-0.5, -0.62, -0.38], color: [0.55, 0.68, 1], intensity: 0.5, size: 0.9, shadows: true },
    ambient: [0.03, 0.036, 0.062], exposure: 0.62, tonemap: 'agx', tonemapSaturation: 1.3, autoExposure: { enabled: false },
    fog: { color: [0.03, 0.028, 0.06], density: 0.0055, start: 40, heightFalloff: 0 },
    shadows: { distance: 120, bias: 0.04, normalBias: 0.06, softness: 1.4, strength: 1 },
    bloom: { enabled: true, intensity: 0.42, threshold: 0.8, knee: 0.5 },
  },
  materials: [
    { name: 'lamp_glow', color: [1, 0.95, 0.8, 1], emissive: [9, 8.4, 7], roughness: 1, metallic: 0 },
  ],
  meshes: [
    { name: 'glow', primitive: 'sphere', radius: 0.5, segments: 12 },
    { name: 'block', primitive: 'box', size: [1, 1, 1] },
    { name: 'disc', primitive: 'cylinder', radius: 0.5, height: 1, segments: 40 },
  ],
  entities: [],
};
let nextId = 100;
const round = v => +v.toFixed(3);
function quat(yaw, pitch = 0, roll = 0) {
  const [hy, hp, hr] = [yaw, pitch, roll].map(d => d * Math.PI / 360);
  const y = [0, Math.sin(hy), 0, Math.cos(hy)], p = [Math.sin(hp), 0, 0, Math.cos(hp)], r = [0, 0, Math.sin(hr), Math.cos(hr)];
  const mul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
  return mul(y, mul(p, r)).map(v => +v.toFixed(6));
}
const add = e => { scene.entities.push({ id: nextId++, ...e }); return e; };
const material = (name, definition) => { if (!scene.materials.some(m => m.name === name)) scene.materials.push({ name, ...definition }); return name; };
function meshOf(part) {
  const name = path.basename(part.glb, '.glb');
  if (!scene.meshes.some(m => m.name === name)) scene.meshes.push({ name, gltf: part.glb });
  if (part.cut) material('cut_' + part.cut, { texture: `${KIT}/textures/${part.cut}.png`, color: [1, 1, 1, 1], roughness: 0.9, alphaTest: true, twoSided: true });
  return name;
}
const missing = new Set();
const has = key => !!catalog[key];
/** A converted model at (x, z): o.y, o.scale (a number or [x, y, z]), o.pitch / o.roll (degrees), o.tint, o.material, o.components, o.shadows. */
function place(key, x, z, yaw = 0, o = {}) {
  const asset = catalog[key];
  if (!asset) { if (!missing.has(key)) { missing.add(key); console.log('build: no model ' + key + ', left out'); } return null; }
  const size = o.scale ?? 1, scale = Array.isArray(size) ? size : [size, size, size];
  asset.parts.forEach((part, k) => add({
    name: o.name || key, mesh: meshOf(part), ...(part.cut ? { material: 'cut_' + part.cut } : o.material ? { material: o.material } : {}), position: [round(x), round(o.y ?? 0), round(z)],
    rotation: o.rotation || quat(yaw, o.pitch, o.roll), scale, castShadows: o.shadows ?? true, ...(o.tint ? { tint: o.tint } : {}),
    ...(o.solid && k === 0 ? { body: { type: 'static', shape: 'mesh' } } : {}), ...(o.components ? { components: o.components.map(c => ({ ...c })) } : {}) }));
  return asset;
}
/** Plain architecture: a box of `size` metres centred at `at`. */
const box = (name, at, size, mat, o = {}) => add({ name, mesh: 'block', material: mat, position: at.map(round), rotation: quat(o.yaw || 0, o.pitch, o.roll), scale: size.map(round), castShadows: o.shadows ?? true,
  ...(o.tint ? { tint: o.tint } : {}), ...(o.components ? { components: o.components.map(c => ({ ...c })) } : {}) });
const disc = (name, at, radius, height, mat, o = {}) => add({ name, mesh: 'disc', material: mat, position: at.map(round), scale: [radius * 2, height, radius * 2].map(round), castShadows: o.shadows ?? false,
  ...(o.components ? { components: o.components.map(c => ({ ...c })) } : {}) });
const glow = (x, y, z, size, mat = 'lamp_glow', components) => add({ name: 'glow', mesh: 'glow', material: mat, position: [x, y, z].map(round), scale: Array.isArray(size) ? size : [size, size, size], castShadows: false, ...(components ? { components } : {}) });
/** A SyntyLamp: o.dir + o.cone (cosine of the outer half-angle) make it a spot. */
const lamp = (x, y, z, tint, intensity, range, o = {}) => add({ name: o.name || 'lamp', position: [x, y, z].map(round), components: [{ type: 'SyntyLamp', Tint: [...tint, 1], Intensity: intensity, Range: range, Shadows: o.shadows ?? true,
  SourceRadius: o.radius ?? 0.16, ...(o.dir ? { Direction: o.dir, Cone: o.cone ?? 0.7 } : {}), ...(o.flicker ? { Flicker: o.flicker } : {}) }, ...(o.components || [])] });
/** A pack's tiling texture, copied beside the models: the path a material names. */
function texture(pack, stem) {
  const file = `${KIT}/textures/${packs[pack].prefix}${stem}.png`;
  if (kit && !kit.useTexture(stem, pack)) throw new Error(`no texture ${stem} in ${pack}`);
  if (!fs.existsSync(path.join(root, file))) throw new Error(file + ' is missing: build once without --scene-only');
  return file;
}
const FACING = { '+z': 0, '+x': 90, '-z': 180, '-x': 270 };
/** A flat sheet with a tiling texture: facing 'up' (size = x by z) or a wall facing '+x', '-x', '+z', '-z' (size = length by height), a tile every `tile` metres. */
function sheet(name, facing, at, size, mat, tile = 4, o = {}) {
  const mesh = `sheet_${size[0]}x${size[1]}_${tile}`;
  if (!scene.meshes.some(m => m.name === mesh)) scene.meshes.push({ name: mesh, primitive: 'plane', size, uvScale: [+(size[0] / tile).toFixed(4), +(size[1] / tile).toFixed(4)] });
  return add({ name, mesh, material: mat, position: at.map(round), rotation: facing === 'up' ? quat(o.yaw || 0) : quat(FACING[facing], 90), castShadows: o.shadows ?? false, ...(o.tint ? { tint: o.tint } : {}),
    ...(o.components ? { components: o.components.map(c => ({ ...c })) } : {}) });
}
const rng = (() => { let s = 20261115; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; })();
const pick = list => list[Math.floor(rng() * list.length)];
const level = storey => -storey * 14;
const HALF = 13;

const tools = { scene, add, place, glow, catalog, level, source, downloads, box, disc, sheet, texture, lamp, material, has, rng, pick, quat, HALF, KIT, root, repo, packs };
const gallery = process.env.PARTY_GALLERY;
if (gallery === undefined) {
  for (const part of parts) part(tools);
  add({ name: 'party', position: [0, 0, 0], components: [{ type: 'Party' }] });
  if (!process.env.PARTY_FREECAM) add({ name: 'camera', position: [0, 0, 0], components: [{ type: 'PartyCamera' }] });
  add({ name: 'lamps', position: [0, 0, 0], components: [{ type: 'SyntyLights', LampClearance: 0.7 }] });
  if (fs.existsSync(path.join(root, 'Code', 'PartyLights.gs'))) add({ name: 'party lights', position: [0, 0, 0], components: [{ type: 'PartyLights' }] });
  add({ name: 'ambient occlusion', position: [0, 0, 0], components: [{ type: 'SyntyAmbientOcclusion' }] });
  add({ name: 'haze', position: [0, 0, 0], components: [{ type: 'SyntyVolumetrics', Density: 0.016, HazeTop: 3, HeightScale: 7, Range: 110, Near: 2, Strength: 1 }] });
  add({ name: 'effects', position: [0, 0, 0], components: [{ type: 'SyntyEffects' }] });
  add({ name: 'sound desk', position: [0, 0, 0], components: [{ type: 'SoundDesk' }] });
} else {
  // the converted models in rows, eight to a row and forty to a page, each on its own 6 m square (big ones shrunk to fit)
  const filter = new RegExp(process.env.PARTY_GALLERY_KEYS || '.'), keys = Object.keys(catalog).filter(k => filter.test(k)), page = +gallery || 0, COLS = 8, ROWS = 5, CELL = 6;
  Object.assign(scene.environment, { sky_top: [0.3, 0.45, 0.8], sky_horizon: [0.6, 0.7, 0.85], sky_ground: [0.3, 0.3, 0.3], ambient: [0.5, 0.5, 0.55], exposure: 0.8, fog: { color: [0.6, 0.7, 0.85], density: 0, start: 0, heightFalloff: 0 } });
  scene.environment.sun = { direction: [-0.4, -0.8, -0.45], color: [1, 0.95, 0.85], intensity: 2.6, size: 0.6, shadows: true };
  material('gallery_floor', { color: [0.34, 0.36, 0.4, 1], roughness: 0.9 }); material('gallery_line', { color: [0.9, 0.2, 0.2, 1], roughness: 0.9 });
  box('floor', [COLS * CELL / 2, -0.05, ROWS * CELL / 2], [COLS * CELL + 4, 0.1, ROWS * CELL + 4], 'gallery_floor', { shadows: false });
  keys.slice(page * COLS * ROWS, (page + 1) * COLS * ROWS).forEach((key, n) => {
    const a = catalog[key], col = n % COLS, row = Math.floor(n / COLS), wide = Math.max(a.max[0] - a.min[0], a.max[2] - a.min[2], (a.max[1] - a.min[1]) * 0.8), scale = Math.min(1, 5 / wide);
    const x = col * CELL + CELL / 2, z = row * CELL + CELL / 2;
    place(key, x, z, 0, { scale });
    box('pivot', [x, 0.02, z], [0.5, 0.04, 0.08], 'gallery_line', { shadows: false }); box('pivot', [x, 0.02, z], [0.08, 0.04, 0.5], 'gallery_line', { shadows: false });
    console.log(`${String(row)}.${col} ${key.padEnd(22)} x ${a.min[0].toFixed(2)}..${a.max[0].toFixed(2)}  y ${a.min[1].toFixed(2)}..${a.max[1].toFixed(2)}  z ${a.min[2].toFixed(2)}..${a.max[2].toFixed(2)}  shown x${scale.toFixed(2)}`);
  });
}

whole(path.join(root, 'scene.json'), JSON.stringify(scene));
const project = {
  info: { name: 'Party', description: 'Going Down: a party game for the Partybox jam. A rooftop party falls through a skyscraper, one minigame a storey.' },
  renderpass: [{ type: 'image', name: 'Image', file: 'present.glsl', inputs: [{ channel: 0, type: 'scene', sampler: { filter: 'linear', wrap: 'clamp' } },
    ...(fs.existsSync(path.join(root, 'textures/loading.png')) ? [{ channel: 1, type: 'texture', src: 'textures/loading.png', sampler: { filter: 'linear', wrap: 'clamp' } }] : [])] }],
  sgpu: { ui: { deferred: true, fonts: ['fonts/Anton-Regular.ttf'] }, tickRate: 60, scene: 'scene.json', components: 'Code', events: { sounds: soundFiles() } },
};
whole(path.join(root, 'project.json'), JSON.stringify(project, null, 2));
console.log(`scene.json: ${scene.entities.length} entities, ${scene.meshes.length} meshes, ${scene.materials.length} materials`);

// a game starting at this moment reads the old file or the new one, never half of one
function whole(file, text) {
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text) return;
  fs.writeFileSync(file + '.new', text);
  fs.renameSync(file + '.new', file);
}
