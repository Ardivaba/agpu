// Additional owned Palm City assets for the independent gameplay island.
// node examples/palm-island/tools/import-assets.mjs [--only key]
// Reads the owned POLYGON_Palm_City_SourceFiles_v3 pack in place. Conversion is
// derived from synty/tools/palm-city.mjs: FBX slots become GLB primitives, alpha
// cut-outs become separate meshes, and textures retain the pack's palette.
// Only this copied project's models/palmcity and catalog.json are written.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { interiorAssets } from './interior-assets.mjs';
import { casinoAssets } from './casino-assets.mjs';
import { roomAssets } from './casino-room-set.mjs';
import { upperRoomAssets } from './casino-upper-room-set.mjs';
import { exteriorAssets } from './casino-exterior-assets.mjs';
import { liftAssets } from './casino-lift-assets.mjs';
import { mansionPalette } from './mansion-palette.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '..'), repo = path.resolve(root, '../..');
const option = name => { const i = process.argv.indexOf(name); return i < 0 ? null : process.argv[i + 1]; };
const downloads = path.resolve(option('--source-dir') || process.env.SYNTY_SOURCE_DIR || path.join(os.homedir(), 'Downloads'));
const source = path.join(downloads, 'POLYGON_Palm_City_SourceFiles_v3', 'SourceFiles');
if (!fs.existsSync(source)) throw new Error('Owned pack missing: ' + source);
const out = path.join(root, 'models', 'palmcity'), texOut = path.join(out, 'textures'), cache = path.join(out, '.cache');
for (const d of [out, texOut, cache]) fs.mkdirSync(d, { recursive: true });
const ffmpeg = process.env.FFMPEG || path.join(repo, '.toolchain/ffmpeg/bin/ffmpeg.exe');
const zig = process.env.ZIG || path.join(repo, '.toolchain/zig/zig.exe');
// The island's ufbx extractor (tools/synty-set.mjs builds it from pinned ufbx sources into models/synty/.tools).
const islandTools = path.join(repo, 'examples/island-gs/models/synty/.tools');
const helper = path.join(islandTools, process.platform === 'win32' ? 'extract.exe' : 'extract');
if (!fs.existsSync(helper)) {
  if (!fs.existsSync(path.join(islandTools, 'extract.c'))) throw new Error('No FBX extractor: run the island\'s tools/synty-set.mjs once (it fetches and builds ufbx).');
  execFileSync(zig, ['cc', '-O2', '-std=c99', path.join(islandTools, 'extract.c'), path.join(islandTools, 'ufbx.c'), '-o', helper], { stdio: 'inherit' });
}
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const files = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(path.join(dir, e.name)) : [path.join(dir, e.name)]);
const stemOf = f => path.win32.basename(f).replace(/\.[a-z0-9]+$/i, '').toLowerCase();

// ---- the packs: Palm City (the scene's own) and the sea floor's three, each read in place from Downloads ----
// An asset spec names its pack as `realm:SM_Env_Coral_01` (the default is `palmcity:`). A pack has its FBX folder, its
// MaterialList file(s) and its Textures folder indexed by stem (loaded when an asset first names it). The lists differ:
// Palm City writes `Slot: Name (file)`, the pirate packs `Slot: Name` with an `Albedo: file.png` line under it, the
// Nature Biomes packs shader map lines (`_Leaf_Texture: file (_Leaf_Texture)`, `_Trunk_Texture`, `_Triplanar_Texture_Side`);
// one parser reads them all into { name, albedo, maps }. The Pirate Pack v5's legacy FBX files label centimetres but hold
// metre-sized coordinates (the island's known 100x authoring-unit correction, `scale`), except its v5 creatures (the
// shark, the fish), which are metres already (`metres`). A pack's `alias` names the texture for a slot its list leaves
// untextured or names by a file the pack does not ship; `flat` its composed slots (glass). Textures of a pack other than
// Palm City are copied as `<prefix><stem>.png` (sand_01, grass_01 and palm_bark_01 exist in two packs).
const packs = {
  casino: { dir: path.join(downloads,'POLYGON_Casino_SourceFiles_v5'), fbx:'FBX', lists:['MaterialList_PolygonCasino.txt'], prefix:'casino_',
    alias:Object.fromEntries(['spades','hearts','diamonds','clubs'].flatMap(s=>[['playingcards_'+s+'_01','playingcards_'+s],['cards_'+s+'_01','playingcards_'+s]])),
    flat: { glass_01:{color:[.55,.8,.9,1],roughness:.08,metallic:.1,translucent:true} } },
  office: { dir: path.join(downloads,'POLYGON_Office_SourceFiles_v4','SourceFiles'), fbx:'FBX', lists:['MaterialList_PolygonOffice.txt'], prefix:'office_',
    // the fish of the pack's tank is a particle effect's mesh there, its slot unnamed in the list
    alias: { lambert36: 'polygonoffice_texture_01_a' } },
  coffee: { dir: path.join(downloads,'POLYGON_Coffee_Shop_SourceFiles_v2'), fbx:'FBX', lists:['MaterialList_PolygonCoffeeShop.txt'], prefix:'coffee_' },
  // the Shops pack (a commercial kitchen's line, its tools and its food, raw and cooked) and the Farm pack (produce by the crate)
  shops: { dir: path.join(downloads,'POLYGON_Shops_SourceFiles_v5','SourceFiles','Shops'), fbx:'FBX', lists:['MaterialList_PolygonShops.txt'], prefix:'shops_' },
  farm: { dir: path.join(downloads,'POLYGON_Farm_SourceFiles_v6'), fbx:'FBX', lists:['MaterialList_PolygonFarm.txt'], prefix:'farm_' },
  palmcity: { dir: source, fbx: 'Models', lists: ['MaterialList_PolygonPalmCity.txt'], prefix: '' },
  realm: { dir: path.join(downloads, 'POLYGON_Pirate_Realm_SourceFiles_v2'), fbx: 'FBX', lists: ['MaterialList_PolygonPirateRealm.txt'], prefix: 'realm_',
    // the rocks' triplanar slots name Generic_Dirt (not shipped) or nothing; the chests' handles a Generic palette; a wreck's sails a custom shader
    alias: { generic_dirt: 'rock_wall_01', rock_triplanar_01: 'rock_wall_01', seacave_triplanar_01: 'cave_wall_01', generic_01_a: 'polygonpiraterealm_01_a', shipsails_01: 'sails_03' },
    flat: { generic_glass: { color: [0.55, 0.8, 0.9, 1], roughness: 0.12, metallic: 0.6 } } },
  pirate: { dir: path.join(downloads, 'POLYGON_Pirate_Pack_SourceFiles_v5'), fbx: 'FBX', lists: ['MaterialList_PolygonPirates.txt'], prefix: 'pirate_', scale: 100, metres: /^sm_(shark|fish)_01$/ },
  // the Military pack: the APC; its list reads like Palm City's (Slot: Name (file)), its atlases are PolygonMilitary_Land_Vehicles_NN
  military: { dir: path.join(downloads, 'POLYGON_Military_SourceFiles_v5', 'POLYGON_Military_SourceFiles_v4', 'SourceFiles'), fbx: 'Fbx', lists: ['MaterialList_PolygonMilitary.txt'], prefix: 'mil_' },
  jungle: { dir: path.join(downloads, 'POLYGON_NatureBiomes_TropicalJungle_SourceFiles_v3'), fbx: 'FBX', lists: ['MaterialList_PNB_Tropical_Jungle.txt', 'MaterialList_PNB_Core.txt'], prefix: 'jungle_',
    // the rocks' triplanar slot projects its tile in the shader; their uvs mean nothing (one patch of the tile stretched pink): a flat rock grey
    flat: { rock_triplanar_tropical: { color: [0.30, 0.28, 0.24, 1], roughness: 0.95 } } },
};
function loadPack(id) {
  const p = packs[id]; if (!p) throw new Error('no pack ' + id);
  if (p.textures) return p;
  if (!fs.existsSync(p.dir)) throw new Error('Owned pack missing: ' + p.dir);
  p.textures = new Map();
  for (const dir of p.textureDirs || [path.join(p.dir, 'Textures')]) for (const f of files(dir)) if (/\.(png|tga)$/i.test(f)) p.textures.set(stemOf(f), f);
  p.models = new Map();
  for (const f of p.modelPaths || files(path.join(p.dir, p.fbx))) if (/\.fbx$/i.test(f) && !/collision/i.test(f)) p.models.set(stemOf(f), f);
  p.slotsOf = new Map();   // mesh node -> its slots in order: { name, albedo, maps }
  for (const list of p.lists) {
    let mesh = null, slot = null;
    for (const line of fs.readFileSync(path.isAbsolute(list) ? list : path.join(p.dir, list), 'utf8').split(/\r?\n/)) {
      const m = /^\s*Mesh Name: (.+?)\s*$/.exec(line), s = /^\s*Slot: (.+?)(?: \((.*?)\))?\s*$/.exec(line), a = /^\s*Albedo: (\S+)/.exec(line), t = /^\s*(_\w+): (.+?) \((_\w+)\)\s*$/.exec(line);
      if (m) { mesh = []; slot = null; if (!p.slotsOf.has(m[1])) p.slotsOf.set(m[1], mesh); else mesh = null; }
      else if (s && mesh) { slot = { name: s[1], albedo: s[2] && !/^(No texture|Uses custom shader)$/i.test(s[2]) ? s[2] : null, maps: {} }; mesh.push(slot); }
      else if (a && slot) slot.albedo = a[1];
      else if (t && slot) slot.maps[t[1]] = t[2];
    }
  }
  return p;
}
const { textures, models, slotsOf } = loadPack('palmcity');
// The pack ships both opaque Terrain/Grass_01.png and the card atlas
// Environment/Grass_01.tga. Keep the latter distinct instead of resolving both
// by basename and accidentally painting solid rectangles onto grass clumps.
textures.set('grass_clump_01',path.join(source,'Textures','Environment','Grass_01.tga'));
// A pack's texture by name: the stem itself, the pack's alias for it, then the name's tokens in order inside a shipped
// stem (the shortest wins; never a normal, emissive or mask map); every substitution is printed once.
const found = new Map();
function findTexture(pack, name) {
  if (!name) return null;
  const p = loadPack(pack), want = stemOf(name), key = pack + '/' + want;
  if (p.textures.has(want)) return want;
  if (found.has(key)) return found.get(key);
  let best = p.alias?.[want] && p.textures.has(p.alias[want]) ? p.alias[want] : null;
  if (!best) {
    const tokens = want.split(/[^a-z0-9]+/).filter(Boolean);
    if (tokens.length) for (const s of p.textures.keys()) {
      if (/normal|emiss|emmis|metal|rough|occlusion|mask|height|_ao$/.test(s)) continue;
      let at = 0, ok = true;
      for (const t of tokens) { const i = s.indexOf(t, at); if (i < 0) { ok = false; break; } at = i + t.length; }
      if (ok && (!best || s.length < best.length)) best = s;
    }
  }
  found.set(key, best);
  console.log(best ? `  ${pack}: texture ${path.win32.basename(name)} -> ${path.win32.basename(p.textures.get(best))}` : `  ${pack}: texture ${path.win32.basename(name)}: not shipped`);
  return best;
}
// The FBX materials name the pack by its working title (Sunshine City) and some textures by older names.
const alias = {
  polygonsunshinecity_texture_01_a: 'polygonpalmcity_01_a', polygonsunshinecity_texture_01: 'polygonpalmcity_01_a', polygonsunshinecity_texture_01_b: 'polygonpalmcity_01_b',
  polygonsunshinecity_texture_01_c: 'polygonpalmcity_01_c', roof_tile_texture_01: 'roof_tiles_01', floorboards_01: 'floorboards_01', grass_02_tga: 'grass_01',
};
// Slots the pack's shaders compose rather than texture: a colour instead (linear), or special handling.
const flat = {
  generic_wood: [0.46, 0.30, 0.17], generic_plaster: [0.85, 0.82, 0.76], plaster_01_a: [0.85, 0.82, 0.76], concrete_overlay: [0.6, 0.6, 0.58],
  glass_01: { color: [0.55, 0.8, 0.9, 1], roughness: 0.12, metallic: 0.6 }, lit: { color: [1, 1, 1, 1], emissive: [1, 0.95, 0.8] },
};
const palms = { palmtree_01: ['palmleaf_01', 'palmbark_02'], palmtree_02: ['palmleaf_01', 'palmbark_02'], palmtree_03: ['palmleaf_02', 'palmbark_01'], palmtree_small_01: ['palmleaf_01', 'palmbark_02'], palmtree_small_02: ['palmleaf_02', 'palmbark_03'], fan_01: ['fan_01', null] };

// ---- textures: copied beside the models at the engine's 1024 size (tga -> png, alpha kept); alpha share measured once ----
const alphaCache = new Map();
function alphaShare(file) {
  if (alphaCache.has(file)) return alphaCache.get(file);
  const b = execFileSync(ffmpeg, ['-v', 'error', '-i', file, '-vf', 'scale=64:64', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'], { maxBuffer: 1 << 20 });
  let n = 0; for (let i = 3; i < b.length; i += 4) if (b[i] < 128) n++;
  const share = n / (b.length / 4); alphaCache.set(file, share); return share;
}
const copied = new Map();
function useTexture(stem, pack = 'palmcity') {
  const p = loadPack(pack), src = p.textures.get(stem); if (!src) return null;
  const key = p.prefix + stem, dst = path.join(texOut, key + '.png');   // key: the copied file's stem, the cut-out material's name
  if (!copied.has(key)) {
    if (!fs.existsSync(dst) || fs.statSync(dst).mtimeMs < fs.statSync(src).mtimeMs)
      execFileSync(ffmpeg, ['-y', '-v', 'error', '-i', src, '-vf', "scale='min(1024,iw)':-1:flags=lanczos", '-pix_fmt', 'rgba', dst]);
    copied.set(key, { uri: 'textures/' + key + '.png', alpha: alphaShare(src) > 0.02, key });
  }
  return copied.get(key);
}
function resolveSlot(name, fbxMat) {
  const key = name.toLowerCase();
  if (palms[key]) return { palm: palms[key] };
  if (/^fx_/.test(key)) return { drop: true };
  if (flat[key]) return Array.isArray(flat[key]) ? { color: [...flat[key], 1] } : { ...flat[key] };
  let stem = alias[key] || key;
  if (!textures.has(stem)) { const fb = stemOf(fbxMat.albedo || ''); stem = alias[fb] || fb; }
  if (textures.has(stem)) return { tex: stem };
  console.log(`  slot ${name} (${path.win32.basename(fbxMat.albedo || '-')}): no texture, flat colour`);
  return { color: [...fbxMat.diffuse, 1] };
}
// A slot of one of the sea packs: the list's albedo (or the shader's leaf, triplanar side or base map), else the slot's
// name as a texture stem, else the FBX material's file; a Nature Biomes tree slot (a leaf and a different trunk texture,
// the pack's shader picks per pixel) is split by the leaf texture's alpha as the palms are.
function resolvePackSlot(pack, slot, fbxMat) {
  const p = loadPack(pack), name = slot?.name || fbxMat.name, key = name.toLowerCase(), maps = slot?.maps || {};
  if (/^fx_/.test(key)) return { drop: true };
  if (p.flat?.[key]) return { ...p.flat[key] };
  if (maps._Leaf_Texture && maps._Trunk_Texture && stemOf(maps._Leaf_Texture) !== stemOf(maps._Trunk_Texture)) {
    const leaf = findTexture(pack, maps._Leaf_Texture), trunk = findTexture(pack, maps._Trunk_Texture);
    if (leaf && trunk) return { tree: [leaf, trunk] };
  }
  const listed = slot?.albedo || maps._Leaf_Texture || maps._Triplanar_Texture_Side || maps._Base_Albedo || maps._Albedo || maps._Albedo_Map || null;
  const stem = findTexture(pack, listed) || findTexture(pack, name) || findTexture(pack, fbxMat.albedo ? path.win32.basename(fbxMat.albedo) : null);
  if (stem) return { tex: stem };
  console.log(`  ${pack}: slot ${name} (${path.win32.basename(fbxMat.albedo || '-')}): no texture, flat colour`);
  return { color: [...fbxMat.diffuse, 1] };
}

// ---- glb writing: one primitive per material, images by uri ----
function writeGlb(file, name, prims) {
  const buffers = [], views = [], accessors = [], materials = [], images = [], textures = [], primitives = [], extensions = new Set();
  let offset = 0;
  const view = (arr, target) => { const b = Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength); views.push({ buffer: 0, byteOffset: offset, byteLength: b.length, target }); buffers.push(b); offset += b.length; const pad = (4 - b.length % 4) % 4; if (pad) { buffers.push(Buffer.alloc(pad)); offset += pad; } return views.length - 1; };
  const imageOf = new Map();
  for (const p of prims) {
    const pos = new Float32Array(p.positions), nor = new Float32Array(p.normals), uv = new Float32Array(p.uvs), ix = new Uint32Array(p.indices);
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < pos.length; i += 3) for (let c = 0; c < 3; c++) { min[c] = Math.min(min[c], pos[i + c]); max[c] = Math.max(max[c], pos[i + c]); }
    const a0 = accessors.push({ bufferView: view(pos, 34962), componentType: 5126, count: pos.length / 3, type: 'VEC3', min, max }) - 1;
    const a1 = accessors.push({ bufferView: view(nor, 34962), componentType: 5126, count: nor.length / 3, type: 'VEC3' }) - 1;
    const a2 = accessors.push({ bufferView: view(uv, 34962), componentType: 5126, count: uv.length / 2, type: 'VEC2' }) - 1;
    const a3 = accessors.push({ bufferView: view(ix, 34963), componentType: 5125, count: ix.length, type: 'SCALAR' }) - 1;
    const m = p.material, mat = { name: m.name, doubleSided: !!m.twoSided, pbrMetallicRoughness: { baseColorFactor: m.color || [1, 1, 1, 1], metallicFactor: m.metallic ?? 0, roughnessFactor: m.roughness ?? 0.85 } };
    if (m.emissive) mat.emissiveFactor = m.emissive;
    if (m.emissiveStrength && m.emissiveStrength !== 1) { mat.extensions = { KHR_materials_emissive_strength: { emissiveStrength: m.emissiveStrength } }; extensions.add('KHR_materials_emissive_strength'); }
    const tex = uri => { if (!imageOf.has(uri)) { images.push({ uri }); textures.push({ source: images.length - 1, sampler: 0 }); imageOf.set(uri, textures.length - 1); } return { index: imageOf.get(uri) }; };
    if (m.uri) mat.pbrMetallicRoughness.baseColorTexture = tex(m.uri);
    if (m.emissiveUri) { mat.emissiveTexture = tex(m.emissiveUri); if (!mat.emissiveFactor) mat.emissiveFactor = [1, 1, 1]; }
    materials.push(mat);
    primitives.push({ attributes: { POSITION: a0, NORMAL: a1, TEXCOORD_0: a2 }, indices: a3, material: materials.length - 1 });
  }
  const g = { asset: { version: '2.0', generator: 'A&GPU Palm City importer (owned Synty pack)' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, name }], buffers: [{ byteLength: offset }], bufferViews: views, accessors, materials, meshes: [{ name, primitives }] };
  if (images.length) { g.images = images; g.textures = textures; g.samplers = [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }]; }
  if (extensions.size) g.extensionsUsed = [...extensions];
  let json = Buffer.from(JSON.stringify(g)); json = Buffer.concat([json, Buffer.alloc((4 - json.length % 4) % 4, 32)]);
  const bin = Buffer.concat(buffers), head = Buffer.alloc(12), jh = Buffer.alloc(8), bh = Buffer.alloc(8);
  head.writeUInt32LE(0x46546c67); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + json.length + bin.length, 8);
  jh.writeUInt32LE(json.length); jh.writeUInt32LE(0x4e4f534a, 4); bh.writeUInt32LE(bin.length); bh.writeUInt32LE(0x004e4942, 4);
  fs.writeFileSync(file, Buffer.concat([head, jh, json, bh, bin]));
}
// A primitive accumulator: vertices deduplicated by their 8 floats.
function prim(material) { return { material, positions: [], normals: [], uvs: [], indices: [], dedup: new Map(), tris: 0 }; }
function pushTri(p, v, i) {   // v: the part's vertex floats (12 per vertex), i: the first vertex's offset of the triangle
  for (let k = 0; k < 3; k++) {
    const o = i + k * 12, key = v.slice(o, o + 8).map(x => x.toFixed(5)).join(',');
    let ix = p.dedup.get(key);
    if (ix === undefined) { ix = p.positions.length / 3; p.dedup.set(key, ix); p.positions.push(v[o], v[o + 1], v[o + 2]); p.normals.push(v[o + 3], v[o + 4], v[o + 5]); p.uvs.push(v[o + 6], v[o + 7]); }
    p.indices.push(ix);
  }
  p.tris++;
}
// A cut-out texture's opaque pixels at 128x128, for splitting a palm into fronds and trunk by the triangle's uv centroid.
const maskCache = new Map();
function opaqueAt(file, u, v) {   // file: the texture's source path
  if (!maskCache.has(file)) {
    const b = execFileSync(ffmpeg, ['-v', 'error', '-i', file, '-vf', 'scale=128:128', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'], { maxBuffer: 1 << 20 });
    maskCache.set(file, b);
  }
  const b = maskCache.get(file), x = Math.min(127, Math.max(0, Math.floor((u - Math.floor(u)) * 128))), y = Math.min(127, Math.max(0, Math.floor((v - Math.floor(v)) * 128)));
  return b[(y * 128 + x) * 4 + 3] > 127;
}

// ---- convert one asset: its FBX parts grouped by resolved material; cut-outs to their own glb(s) ----
const catalog = {};
function convert(key, spec) {
  let [original, options = {}] = Array.isArray(spec) ? spec : [spec, {}];
  let pack = 'palmcity';
  const named = /^([a-z]+):(.+)$/i.exec(original);
  if (named && packs[named[1]]) { pack = named[1]; original = named[2]; }
  const pk = loadPack(pack);
  const variant = /@([A-C])$/i.exec(original);
  if (variant) { original = original.slice(0, -2); options = { ...options, palette: variant[1].toLowerCase() }; }
  const fbx = pk.models.get(original.toLowerCase());
  if (!fbx) throw new Error(`${key}: no FBX named ${original} in ${pack}`);
  const cacheFile = path.join(cache, key + '.json'), fingerprint = sha(fs.readFileSync(fbx));
  let data = null;
  if (fs.existsSync(cacheFile)) { const saved = JSON.parse(fs.readFileSync(cacheFile)); if (saved.fingerprint === fingerprint) data = saved.data; }
  if (!data) { data = JSON.parse(execFileSync(helper, [fbx], { maxBuffer: 256 * 1024 * 1024 })); fs.writeFileSync(cacheFile, JSON.stringify({ fingerprint, data })); }
  // the pack's authoring-unit correction and the asset's own `scale`, baked into the vertices: the catalog's bounds show the final size
  const unit = pk.scale && !pk.metres?.test(original.toLowerCase()) ? pk.scale : 1, scale = unit * (options.scale || 1);
  if (scale !== 1) {
    for (const part of data.parts) for (let i = 0; i < part.vertices.length; i += 12) for (let c = 0; c < 3; c++) part.vertices[i + c] *= scale;
    console.log(`  ${key}: x${scale}${unit !== 1 ? ` (the ${pack} pack's ${unit}x authoring units)` : ''}`);
  }
  // `origin`: the part's own pivot (model metres), subtracted so a wheel or a handlebar turns about itself (`keep` picks its nodes)
  if (options.origin) for (const part of data.parts) for (let i = 0; i < part.vertices.length; i += 12) for (let c = 0; c < 3; c++) part.vertices[i + c] -= options.origin[c];
  // Recover exact modular boundaries from FBX conversion noise, without
  // changing topology, UVs or details outside the 20-micrometre tolerance.
  if (options.snapGrid) for (const part of data.parts) for (let i = 0; i < part.vertices.length; i += 12) for (let c = 0; c < 3; c++) {
    const grid = options.snapGrid[c]; if (!grid) continue;
    const snapped = Math.round(part.vertices[i + c] / grid) * grid;
    if (Math.abs(part.vertices[i + c] - snapped) < .00002) part.vertices[i + c] = snapped;
  }
  const groups = new Map();   // material signature -> { material, prim, cut }
  const group = (material, cutStem) => {
    const sig = JSON.stringify({ ...material, cut: cutStem || null });
    if (!groups.has(sig)) groups.set(sig, { material, cut: cutStem || null, prim: prim(material) });
    return groups.get(sig).prim;
  };
  let tris = 0;
  for (const part of data.parts) {
    if (options.drop && new RegExp(options.drop, 'i').test(part.node)) continue;
    if (options.keep && !new RegExp(options.keep, 'i').test(part.node)) continue;
    const fbxMat = data.materials[part.material] || { name: 'none', albedo: '', diffuse: [0.8, 0.8, 0.8] };
    const listed = pk.slotsOf.get(part.node) || pk.slotsOf.get(part.node.replace(/_LOD\d$/, ''));
    const slot = listed?.[part.localSlot], slotName = slot?.name || fbxMat.name;
    let r = options.slots?.[slotName.toLowerCase()] || options.slots?.['*'] || (pack === 'palmcity' ? resolveSlot(slotName, fbxMat) : resolvePackSlot(pack, slot, fbxMat));
      if(options.glassNodes && new RegExp(options.glassNodes).test(part.node))r={color:[.9,.97,1,1],roughness:.06,translucent:true};
    if (options.palette && r.tex && /^polygonpalmcity_(\d\d)_a$/.test(r.tex)) r = { ...r, tex: r.tex.replace(/_a$/, '_' + options.palette) };
    if (r.drop) continue;
    const v = part.vertices;
    // Large plaster faces share smoothed normals with the arched reveals in the
    // source FBX. Flatten only planar wall triangles, retaining curved reveals.
    if(r.planarWallNormals)for(let i=0;i<v.length;i+=36){
      const z=[v[i+2],v[i+14],v[i+26]];
      if(Math.max(...z)-Math.min(...z)>.00001)continue;
      const facing=(v[i+12]-v[i])*(v[i+25]-v[i+1])-(v[i+13]-v[i+1])*(v[i+24]-v[i]);
      if(Math.abs(facing)<1e-10)continue;
      for(let k=0;k<3;k++){v[i+k*12+3]=0;v[i+k*12+4]=0;v[i+k*12+5]=Math.sign(facing);}
    }
    if (r.palm || r.tree) {
      const [leaf, bark] = r.palm || r.tree;
      const leafTex = useTexture(leaf, pack), barkTex = bark ? useTexture(bark, pack) : null, leafFile = pk.textures.get(leaf);
      const leafMat = { name: slotName + ' fronds', uri: leafTex.uri, roughness: 0.9, twoSided: true };
      const barkMat = bark ? { name: slotName + ' trunk', uri: barkTex.uri, roughness: 0.95 } : { name: slotName + ' trunk', color: [0.42, 0.3, 0.2, 1], roughness: 0.95 };
      // Palm City's blue vertex channel is its binary leaf mask: every frond
      // vertex has B=1, every trunk vertex B=0. Green is a varying wind weight,
      // not a material selector. A transparent UV centroid still belongs to a
      // leaf: assigning that triangle bark created the solid brown canopy shards.
      for (let i = 0; i < v.length; i += 36) {
        let u = 0, w = 0, blue = 0; for (let k = 0; k < 3; k++) { u += v[i + k * 12 + 6] / 3; w += v[i + k * 12 + 7] / 3; blue += v[i + k * 12 + 10] / 3; }
        const isLeaf = !bark || (r.palm ? blue > 0.5 : opaqueAt(leafFile, u, w));
        pushTri(isLeaf ? group(leafMat, leafTex.key) : group(barkMat, null), v, i);
      }
      tris += v.length / 36;
      continue;
    }
    let material;
    if (r.tex) {
      const t = useTexture(r.tex, pack);
      material = { name: slotName, uri: t.uri, roughness: r.roughness ?? 0.85, metallic: r.metallic ?? 0 };
      const em = pack === 'palmcity' && textures.has(r.tex + '_emissive') ? useTexture(r.tex + '_emissive') : null;   // the palette's emissive map: neon, lit windows (the sea packs need none)
      if (em) { material.emissiveUri = em.uri; material.emissive = r.emissive || [1, 1, 1]; }
      if (r.tint) material.color = [...r.tint, 1];
      if (t.alpha) material.twoSided = true;
      const p = group(material, t.alpha ? t.key : null);
      const paints = (options.paint || []).map((q, n) => ({ ...q, prim: group({ name: `${slotName} paint ${n}`, color: q.color, roughness: q.roughness ?? 0.85, metallic: 0 }, null) }));
      for (let i = 0; i < v.length; i += 36) {
        let target = p;
        if (paints.length) {
          let u = 0, w = 0; for (let k = 0; k < 3; k++) { u += v[i + k * 12 + 6] / 3; w += v[i + k * 12 + 7] / 3; }
          target = paints.find(q => u >= q.u[0] && u <= q.u[1] && w >= q.v[0] && w <= q.v[1])?.prim || p;
        }
        pushTri(target, v, i);
      }
    } else {
      material = { name: slotName, color: r.color, roughness: r.roughness ?? 0.85, metallic: r.metallic ?? 0 };
      if (r.emissive) material.emissive = r.emissive;
      if (r.emissiveStrength) material.emissiveStrength = r.emissiveStrength;
      // a translucent slot (a boat's windows) goes to its own glb, as the cut-outs do, and the scene gives it a glass material
      const p = group(material, r.translucent ? 'glass' : null);
      for (let i = 0; i < v.length; i += 36) pushTri(p, v, i);
    }
    tris += v.length / 36;
  }
  // the opaque primitives in one glb; each cut-out texture's primitives in their own (the scene gives them a tested material)
  const opaque = [...groups.values()].filter(g => !g.cut).map(g => g.prim), cuts = new Map();
  for (const g of groups.values()) if (g.cut) { if (!cuts.has(g.cut)) cuts.set(g.cut, []); cuts.get(g.cut).push(g.prim); }
  const parts = [];
  if (opaque.length) { writeGlb(path.join(out, key + '.glb'), key, opaque); parts.push({ glb: `models/palmcity/${key}.glb` }); }
  for (const [stem, prims] of cuts) { const f = `${key}__cut_${stem}`; writeGlb(path.join(out, f + '.glb'), f, prims); parts.push({ glb: `models/palmcity/${f}.glb`, cut: stem }); }
  // Reuse the source emissive mask to extract only real lamp glass/bulbs.
  // This companion mesh gets a day/night material in the scene; metal stays textured.
  let glow;
  if(options.glow){
    const mask=pk.textures.get(options.glow);if(!mask)throw new Error('Missing source lamp mask: '+options.glow);
    const pixels=execFileSync(ffmpeg,['-v','error','-i',mask,'-vf','scale=128:128','-f','rawvideo','-pix_fmt','rgba','pipe:1']);
    const prims=opaque.map(p=>{
      const indices=[];
      for(let i=0;i<p.indices.length;i+=3){
        const tri=p.indices.slice(i,i+3),u=tri.reduce((s,j)=>s+p.uvs[j*2],0)/3,v=tri.reduce((s,j)=>s+p.uvs[j*2+1],0)/3;
        const x=Math.min(127,Math.floor((u-Math.floor(u))*128)),y=Math.min(127,Math.floor((v-Math.floor(v))*128)),at=(y*128+x)*4;
        if(Math.max(pixels[at],pixels[at+1],pixels[at+2])>40)indices.push(...tri);
      }
      return {positions:p.positions.map((v,i)=>v+p.normals[i]*.002),normals:p.normals,uvs:p.uvs,indices,
        material:{name:'Synty source lamp glass',color:[1,1,1,1],roughness:.4}};
    }).filter(p=>p.indices.length);
    if(!prims.length)throw new Error('Source mask has no luminous geometry: '+key);
    glow=`models/palmcity/${key}__glow.glb`;writeGlb(path.join(root,glow),key+' luminous glass',prims);
  }
  let min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const g of groups.values()) for (let i = 0; i < g.prim.positions.length; i += 3) for (let c = 0; c < 3; c++) { min[c] = Math.min(min[c], g.prim.positions[i + c]); max[c] = Math.max(max[c], g.prim.positions[i + c]); }
  catalog[key] = { original, parts, tris, min, max, ...(glow?{glow}:{}), ...(pack !== 'palmcity' ? { pack } : {}) };
  console.log(`${key.padEnd(16)} ${String(tris).padStart(6)} tris  ${max.map((x, i) => (x - min[i]).toFixed(2)).join(' x ')} m  ${parts.length} glb`);
}


const extras = { ...interiorAssets, ...casinoAssets, ...roomAssets, ...upperRoomAssets, ...exteriorAssets, ...liftAssets, rescue_buoy:'SM_Prop_Rescue_Buoy_01', parked_bicycle:'SM_Veh_E_Bike_01',
 harbour_bike_stand:'SM_Prop_Bike_Stand_01', harbour_shelter:'SM_Prop_Shelter_01',
 harbour_pallet:'office:SM_Prop_Pallet_01', harbour_parking_stop:'SM_Prop_Parking_Divider_01',
 harbour_bike_sign:'SM_Sign_Bike_01', harbour_parking_sign:'SM_Sign_Parking_01',
 grass:['SM_Env_Grass_Clump_01',{slots:{'*':{tex:'grass_clump_01'}}}],
 mansion_door_deco:['SM_Bld_Deco_Door_01',{glassNodes:'_Glass$'}],
 mansion_door_casino:'casino:SM_Bld_Base_Door_01',
 win_d_yellow:['SM_Bld_Villa_Wall_Window_02',{slots:{
   glass_01:{color:[.9,.97,1,1],roughness:.06,metallic:0,translucent:true},
   plaster_02_a:{color:mansionPalette.plaster,roughness:.9,planarWallNormals:true},
   plaster_03_a:{color:mansionPalette.plaster,roughness:.9,planarWallNormals:true},
 }}],
 couch:'SM_Prop_Couch_01', smalltable:'SM_Prop_Table_02', toilet:'SM_Prop_Toilet_01', chair2:'SM_Prop_Chair_02', sofa:'SM_Prop_Outdoor_Sofa_01',
 dock_floor:'SM_Bld_Dock_Platform_01', dock_floor_2:'SM_Bld_Dock_Platform_02', dock_pillar:'SM_Bld_Dock_Pillar_02', dock_post:'SM_Bld_Dock_Railing_Pillar_01', dock_rail:'SM_Bld_Dock_Railing_01', dock_rail_half:'SM_Bld_Dock_Railing_Half_01', dock_stairs:'SM_Bld_Dock_Stairs_01', dock_stairs_half:'SM_Bld_Dock_Stairs_Half_01', dock_pole:'SM_Bld_Dock_Pole_01',
 pavilion:'SM_Prop_Pavilion_01', pool_ladder:'SM_Prop_Pool_Ladder_02', pool_chair:'SM_Pro_Pool_Chair_01', sailboat:'SM_Veh_Sailboat_01', party_boat:'SM_Veh_Party_Boat_01', pier_lamp:'SM_Prop_Pier_Lamp_01', pier_bench:'SM_Prop_Pier_Bench_01', volleyball_net:'SM_Prop_VolleyBall_Net_01', volleyball:'SM_Prop_VolleyBall_01', beach_shower:'SM_Prop_Beach_Shower_01', umbrella_2:'SM_Prop_Umbrella_02', umbrella_3:'SM_Prop_Umbrella_03',
 villa_angle:'SM_Bld_Villa_Wall_Angle_01', villa_roof_in:'SM_Bld_Villa_Roof_Corner_In_01', villa_roof_quarter:'SM_Bld_Villa_Roof_Quarter_01', villa_railing:'SM_Bld_Villa_Railing_01', villa_railing_corner:'SM_Bld_Villa_Railing_01_Corner_01', villa_gate:'SM_Bld_Villa_Fence_Gate_01', villa_roof_trim:'SM_Bld_Villa_Roof_Trim_01', villa_chimney:'SM_Bld_Villa_Chimney_01',
 beach_shop:'SM_Bld_Beach_Shop_01', beach_shop_3:'SM_Bld_Beach_Shop_03', bar_stool:'SM_Prop_Bar_Stool_01',
 interior_sink:'SM_Prop_Sink_01', interior_mirror:'SM_Prop_Mirror_01',
 dining_table:'SM_Prop_Table_03', table_4:'SM_Prop_Table_04', table_5:'SM_Prop_Table_05', table_6:'SM_Prop_Table_06',
 mansion_bed:'military:SM_Prop_Bed_Big_01', mansion_bed_2:'military:SM_Prop_Bed_Big_02',
 mansion_pillow:'military:SM_Prop_Bed_Pillow_01', bedside_table:'military:SM_Prop_Bedside_Table_01',
 bedside_lamp:'military:SM_Prop_Lamp_01', bedside_lamp_2:'military:SM_Prop_Lamp_02',
 study_desk:'military:SM_Prop_Desk_01', study_drawer:'military:SM_Prop_Desk_Drawer_01',
 cabinet_large:'military:SM_Prop_Cabinet_01', cabinet_small:'military:SM_Prop_Cabinet_Small_01',
 book_closed:'military:SM_Prop_Book_01', book_closed_2:'military:SM_Prop_Book_02', book_open:'military:SM_Prop_Book_Open_01',
 mansion_rug:'military:SM_Prop_Rug_01', mansion_rug_2:'military:SM_Prop_Rug_02', mansion_rug_3:'military:SM_Prop_Rug_03'
};
const catalogFile=path.join(out,'catalog.json');
const initialCatalog=fs.existsSync(catalogFile)?JSON.parse(fs.readFileSync(catalogFile,'utf8')):{};
Object.assign(catalog,initialCatalog);
const ownedId=option('--catalog-asset');
let ownedKey=null;
let ownedPackId=null;
if(ownedId){
  const owned=JSON.parse(fs.readFileSync(path.join(repo,'tools/synty-assets/catalog.json'),'utf8'));
  const asset=owned.assets.find(a=>a.id===ownedId&&a.kind==='model');
  if(!asset)throw new Error('Owned model not found: '+ownedId);
  const pack=owned.packs.find(p=>p.id===asset.pack);
  ownedPackId=pack.id;
  const candidate=asset.sources.filter(s=>s.format==='fbx'&&!s.archive).sort((a,b)=>Number(/unreal/i.test(a.path))-Number(/unreal/i.test(b.path)))[0];
  if(!candidate||!fs.existsSync(path.join(downloads,candidate.path)))throw new Error('Extract this source pack to Downloads first; no loose FBX is available for '+asset.name);
  const aliases={casino:/casino/i,office:/office/i,coffee:/coffee.shop/i,palmcity:/palm.city/i,realm:/pirate.realm/i,pirate:/pirate.pack/i,military:/military/i,jungle:/tropical.jungle/i};
  let alias=Object.keys(aliases).find(k=>aliases[k].test(pack.id));
  if(!alias){alias='editorowned';packs[alias]={dir:downloads,fbx:'',lists:pack.materialLists.map(p=>path.join(downloads,p)),textureDirs:pack.textureDirectories.map(p=>path.join(downloads,p)).filter(p=>fs.existsSync(p)),modelPaths:[path.join(downloads,candidate.path)],prefix:'owned_'+sha(Buffer.from(pack.id)).slice(0,10)+'_'};}
  else {
    // Some packs contain distinct FBX files with the same basename in different
    // folders. Honor the catalog's chosen source, not the last directory entry.
    loadPack(alias).models.set(asset.name.toLowerCase(),path.join(downloads,candidate.path));
  }
  // Catalogue identity includes the pack, so identical Synty filenames never collide.
  ownedKey='editor_'+sha(Buffer.from(ownedId)).slice(0,16);
  extras[ownedKey]=alias+':'+asset.name;
}
const only=ownedKey?[ownedKey]:option('--only')?.split(',');
const selected=process.argv.includes('--interiors')?Object.keys(interiorAssets):only||Object.keys(extras);
for(const key of selected){
  const spec=extras[key]||(catalog[key]?.pack?catalog[key].pack+':'+catalog[key].original:catalog[key]?.original);
  if(!spec)throw new Error('Unknown asset '+key);
  convert(key,spec);
  if(ownedId)Object.assign(catalog[key],{sourceAssetId:ownedId,sourcePack:ownedPackId});
}
// Preserve entries imported by another worker while this conversion was running.
// Concurrent changes to this same key require a retry instead of being lost.
const latestCatalog=fs.existsSync(catalogFile)?JSON.parse(fs.readFileSync(catalogFile,'utf8')):{};
for(const key of selected){
  if(JSON.stringify(latestCatalog[key])!==JSON.stringify(initialCatalog[key])&&JSON.stringify(latestCatalog[key])!==JSON.stringify(catalog[key]))
    throw new Error('Catalog entry changed during import: '+key+'. Retry the import to preserve the other changes.');
  latestCatalog[key]=catalog[key];
}
const temporary=catalogFile+'.'+crypto.randomUUID()+'.tmp';
const handle=fs.openSync(temporary,'wx');
try{fs.writeFileSync(handle,JSON.stringify(latestCatalog,null,1)+'\n');fs.fsyncSync(handle);}finally{fs.closeSync(handle);}
if(fs.existsSync(catalogFile))fs.copyFileSync(catalogFile,catalogFile+'.bak');
fs.renameSync(temporary,catalogFile);
console.log('Island catalog saved: '+Object.keys(latestCatalog).length+' assets.');
