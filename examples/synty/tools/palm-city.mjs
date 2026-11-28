// node examples/synty/tools/palm-city.mjs [--source-dir <Downloads>] [--only <asset>] [--scene-only]
// POLYGON Palm City's beach (Synty's own Palm City screenshot: the lifeguard tower, the loungers, the surfboards, the
// quad bike, the palms, the yacht in the bay) as a flat A&GPU scene, from the locally owned source pack
// (POLYGON_Palm_City_SourceFiles_v3, read in place). Every asset is one Synty FBX converted to a glb with one
// primitive per material slot (the pack's MaterialList names each slot's texture; the palette atlases, the plaster
// and roof tiles, the leaf and bark cut-outs), the textures copied beside them at the engine's 1024 texture size;
// alpha cut-out slots (palm fronds, flowers, chain link) become their own glb so the scene gives them an alpha-tested,
// two-sided material. The beach itself is a generated heightfield (sand sloping into the sea, a far shore), the sea a
// plane. Writes models/palmcity/ (committed: a project decision, as the island's biomes) and scene.json.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ragdollEntities } from './palm-city-ragdolls.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '..'), repo = path.resolve(root, '../..');
const option = name => { const i = process.argv.indexOf(name); return i < 0 ? null : process.argv[i + 1]; };
const flag = name => process.argv.includes(name);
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
  for (const f of files(path.join(p.dir, 'Textures'))) if (/\.(png|tga)$/i.test(f)) p.textures.set(stemOf(f), f);
  p.models = new Map();
  for (const f of files(path.join(p.dir, p.fbx))) if (/\.fbx$/i.test(f) && !/collision/i.test(f)) p.models.set(stemOf(f), f);
  p.slotsOf = new Map();   // mesh node -> its slots in order: { name, albedo, maps }
  for (const list of p.lists) {
    let mesh = null, slot = null;
    for (const line of fs.readFileSync(path.join(p.dir, list), 'utf8').split(/\r?\n/)) {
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

// ---- the assets of the scene ----
// The dock kit's palette slot (its red paint) becomes the lifeguard tower's yellow: a flat colour, as the palette's own flats are.
const yellow = { slots: { polygonpalmcity_01_a: { color: [0.95, 0.72, 0.14, 1], roughness: 0.8 } } };
// The hut is the pack's beach shop (a hatch, a flat roof) repainted by palette cell: `paint` lists uv rectangles of the
// palette atlas (a triangle whose uv centroid falls in one takes that flat colour instead of the texture), so the
// walls go pink, the roof a lighter pink, the posts, counter and slab cream, as Synty's own screenshot paints it.
const pink = [0.85, 0.3, 0.42, 1], roofPink = [0.93, 0.46, 0.56, 1], cream = [0.96, 0.92, 0.82, 1];
const hutPaint = { paint: [
  { u: [0.30, 0.31], v: [0.87, 0.90], color: roofPink },                                   // the roof
  { u: [0.32, 0.34], v: [0.845, 0.90], color: pink },                                      // the walls
  { u: [0.255, 0.265], v: [0.845, 0.855], color: cream }, { u: [0.28, 0.29], v: [0.85, 0.875], color: cream },   // the posts, the counter
  { u: [0.225, 0.235], v: [0.79, 0.80], color: cream }, { u: [0.095, 0.105], v: [0.715, 0.725], color: cream },  // the counter top, the slab
] };
const assets = {
  tower_pillar: ['SM_Bld_Dock_Pillar_02', yellow], tower_floor: ['SM_Bld_Dock_Platform_01', yellow], tower_rail: ['SM_Bld_Dock_Railing_01', yellow], tower_rail_half: ['SM_Bld_Dock_Railing_Half_01', yellow],
  tower_post: ['SM_Bld_Dock_Railing_Pillar_01', yellow], tower_stairs: ['SM_Bld_Dock_Stairs_01', yellow], tower_stairs_half: ['SM_Bld_Dock_Stairs_Half_01', yellow],
  tower_stair_rail: ['SM_Bld_Dock_Railing_Stairs_01', yellow], tower_stair_rail_half: ['SM_Bld_Dock_Railing_Stairs_Half_01', yellow],
  hut: ['SM_Bld_Beach_Shop_02', hutPaint],
  lifeguard_flag: 'SM_Prop_Lifeguard_Flag_01', lifeguard_sign: 'SM_Sign_Lifeguard_01',
  surfboard_1: 'SM_Prop_Surfboard_01', surfboard_2: 'SM_Prop_Surfboard_02', surfboard_3: 'SM_Prop_Surfboard_01_Alt_01', windsurf: 'SM_Prop_WindSurf_Board_01',
  lounger_1: 'SM_Prop_Beach_Chair_01', lounger_2: 'SM_Prop_Beach_Chair_02', deck_chair: 'SM_Prop_Deck_Chair_01', towel: 'SM_Prop_Towel_01',
  stereo: 'SM_Prop_Stereo_01', cocktail: 'SM_Prop_Drink_Cocktail_01', cocktail_2: 'SM_Prop_Drink_Cocktail_02', ring: 'SM_Prop_Inflatable_02', beach_ball: 'SM_Prop_Beach_Ball_01',
  cooler: 'SM_Prop_Drinks_Cooler_01', sandcastle: 'SM_Prop_Sandcastle_01', bag: 'SM_Prop_Bag_01',
  // the quad in parts (the FBX's own nodes): the hull, one wheel (the front left serves all four, turned round on the right),
  // the handlebars, each about its own pivot (the wheel's hub, the stem's base) so Code/SyntyVehiclePart.gs can turn them
  quad: ['SM_Veh_Quad_Bike_01', { drop: '_Wheel_|_Steering' }],
  quad_wheel: ['SM_Veh_Quad_Bike_01', { keep: '_Wheel_FL$', origin: [0.415, 0.295, 0.725] }],
  quad_bars: ['SM_Veh_Quad_Bike_01', { keep: '_Steering_Wheel$', origin: [0, 0.85, 0.32] }],
  // the sedan the same way for Code/SyntyVehicle.gs: the hull with its doors and boot (its glass see-through), one wheel
  // (the front left serves all four), the steering wheel about its hub
  car: ['SM_Veh_Sedan_01', { drop: '_Wheel_|_SteeringW', slots: { glass_01: { color: [0.62, 0.82, 0.92, 1], roughness: 0.04, metallic: 0.25, translucent: true } } }],
  car_wheel: ['SM_Veh_Sedan_01', { keep: '_Wheel_FL$', origin: [0.855, 0.41, 1.74] }],
  car_steer: ['SM_Veh_Sedan_01', { keep: '_SteeringW$', origin: [0.415, 1.045, 0.45] }],
  // the supercar for Code/SyntyVehicle.gs (Id 2): the body with its doors (the glass see-through), a front and a rear wheel (the
  // rear ones are larger), the steering wheel about its hub
  supercar_drive: ['SM_Veh_Supercar_01', { drop: '_Wheel_|_Steering', slots: { glass_01: { color: [0.62, 0.82, 0.92, 1], roughness: 0.04, metallic: 0.25, translucent: true } } }],
  supercar_wheel_f: ['SM_Veh_Supercar_01', { keep: '_Wheel_FL$', origin: [0.985, 0.36, 1.595] }],
  supercar_wheel_r: ['SM_Veh_Supercar_01', { keep: '_Wheel_RL$', origin: [0.99, 0.405, -1.62] }],
  supercar_steer: ['SM_Veh_Supercar_01', { keep: '_Steering_W$', origin: [0.375, 0.81, 0.69] }],
  // the golf cart for Code/SyntyVehicle.gs (Id 6): the body with its see-through windscreen, one wheel for all four, the steering wheel
  cart: ['SM_Veh_Golf_Cart_01', { drop: '_Wheel_|_Steering', slots: { glass_01: { color: [0.62, 0.82, 0.92, 1], roughness: 0.04, metallic: 0.25, translucent: true } } }],
  cart_wheel: ['SM_Veh_Golf_Cart_01', { keep: '_Wheel_FL$', origin: [0.56, 0.315, 1.145] }],
  cart_steer: ['SM_Veh_Golf_Cart_01', { keep: '_Steering_Wheel$', origin: [0.315, 1.24, 0.2] }],
  // the dune buggy for Code/SyntyVehicle.gs (Id 7): the body, one of its big wheels for all four, the steering wheel
  buggy: ['SM_Veh_Buggy_01', { drop: '_Wheel_|_Steering' }],
  buggy_wheel: ['SM_Veh_Buggy_01', { keep: '_Wheel_FL$', origin: [0.88, 0.385, 1.23] }],
  buggy_steer: ['SM_Veh_Buggy_01', { keep: '_Steering_Wheel$', origin: [0.375, 1.075, 0.565] }],
  // the pickup for Code/SyntyVehicle.gs (Id 8): the body with its door glass see-through (its cab glass is a painted node, so it is
  // cut out as its own part and drawn with the glass material), one wheel for all four, the steering wheel
  pickup_drive: ['SM_Veh_Pickup_01', { drop: '_Wheel_|_Steering|_01_Glass$', slots: { glass_01: { color: [0.62, 0.82, 0.92, 1], roughness: 0.04, metallic: 0.25, translucent: true } } }],
  pickup_glass: ['SM_Veh_Pickup_01', { keep: '_01_Glass$' }],
  pickup_wheel: ['SM_Veh_Pickup_01', { keep: '_Wheel_FL$', origin: [1.02, 0.515, 2.36] }],
  pickup_steer: ['SM_Veh_Pickup_01', { keep: '_Steering_Wheel$', origin: [0.525, 1.35, 1.225] }],
  // the heavy APC from the Military pack for Code/SyntyVehicle.gs (Id 9): the hull, one wheel for all eight, the turret about its
  // ring, the cannon about its trunnion
  apc: ['military:SM_Veh_APC_Heavy_01', { drop: '_Wheel_|_Turret_|_Gun_' }],
  apc_wheel: ['military:SM_Veh_APC_Heavy_01', { keep: '_Wheel_fl_01$', origin: [1.15, 0.58, 1.99] }],
  apc_turret: ['military:SM_Veh_APC_Heavy_01', { keep: '_Turret_01$', origin: [0, 2.25, -0.94] }],
  apc_gun: ['military:SM_Veh_APC_Heavy_01', { keep: '_Gun_01$', origin: [-0.09, 2.64, -0.14] }],
  // the main battle tank from the Military pack for Code/SyntyTank.gs (Id 10): the hull with its tracks and reactive armour, one
  // road wheel for all fourteen, the idler and the sprocket, the turret with its hatches, the barrel
  tank: ['military:SM_Veh_Tank_USA_01', { drop: '_Track_Wheel_|_Turret' }],
  tank_wheel: ['military:SM_Veh_Tank_USA_01', { keep: '_Track_Wheel_L_02$', origin: [1.47, 0.42, 2.45] }],
  tank_idler: ['military:SM_Veh_Tank_USA_01', { keep: '_Track_Wheel_L_01$', origin: [1.47, 0.83, 3.36] }],
  tank_sprocket: ['military:SM_Veh_Tank_USA_01', { keep: '_Track_Wheel_L_09$', origin: [1.5, 0.88, -3.0] }],
  tank_turret: ['military:SM_Veh_Tank_USA_01', { keep: '_Turret_01$|_Turret_Hatch', origin: [0, 1.37, -0.05] }],
  tank_gun: ['military:SM_Veh_Tank_USA_01', { keep: '_Turret_Barrel_01$', origin: [-0.07, 1.93, 1.96] }],
  // the jet fighter for Code/SyntyJet.gs (Id 11): the airframe with its gear struts, pods and see-through canopy; the stick; the
  // stabilators, the flaps and the rudders about their hinges (the pack names the +X wing's flaps R, the rest L); the three wheels; its wreck
  jet: ['military:SM_Veh_Jet_01', { drop: '_Wheel_[FLR]$|_Stick$|_Flap_|_Tail_Wing_', slots: { polygonmilitary_glass_01: { color: [0.62, 0.82, 0.92, 1], roughness: 0.04, metallic: 0.25, translucent: true } } }],
  jet_stick: ['military:SM_Veh_Jet_01', { keep: '_Stick$', origin: [0.01, 0.21, 5.42] }],
  jet_stab_l: ['military:SM_Veh_Jet_01', { keep: '_Tail_Wing_L$', origin: [2.96, 0, -7.3] }],
  jet_stab_r: ['military:SM_Veh_Jet_01', { keep: '_Tail_Wing_R$', origin: [-2.96, 0, -7.3] }],
  jet_flap_l: ['military:SM_Veh_Jet_01', { keep: '_Flap_Wing_R_', origin: [3.66, 0.33, -4.22] }],
  jet_flap_r: ['military:SM_Veh_Jet_01', { keep: '_Flap_Wing_L_', origin: [-3.66, 0.33, -4.22] }],
  jet_rudder_l: ['military:SM_Veh_Jet_01', { keep: '_Flap_Tail_L$', origin: [1.69, 1.3, -7.01] }],
  jet_rudder_r: ['military:SM_Veh_Jet_01', { keep: '_Flap_Tail_R$', origin: [-1.69, 1.3, -7.01] }],
  jet_wheel_f: ['military:SM_Veh_Jet_01', { keep: '_Wheel_F$', origin: [0, -1.74, 3.25] }],
  jet_wheel_l: ['military:SM_Veh_Jet_01', { keep: '_Wheel_L$', origin: [1.47, -1.64, -2.09] }],
  jet_wheel_r: ['military:SM_Veh_Jet_01', { keep: '_Wheel_R$', origin: [-1.47, -1.64, -2.09] }],
  jet_wreck: ['military:SM_Veh_Jet_Destroyed_01'],
  // the wrecks the pack ships for the APC and the tank: drawn in place of every other part once the craft is dead (part 12)
  apc_wreck: ['military:SM_Veh_APC_Heavy_01_Destroyed'],
  tank_wreck: ['military:SM_Veh_Tank_USA_Destroyed_01'],
  // the motorbike for Code/SyntyBike.gs: the body with its exhaust, the two wheels about their hubs, the handlebars with the
  // fork about the steering head
  bike: ['SM_Veh_Motorbike_01', { drop: '_Wheel_|_HandleBars|_Shock' }],
  bike_wheel_front: ['SM_Veh_Motorbike_01', { keep: '_Wheel_Front_01$', origin: [0, 0.4, 1.2] }],
  bike_wheel_rear: ['SM_Veh_Motorbike_01', { keep: '_Wheel_Rear_01$', origin: [0, 0.395, -1.245] }],
  bike_bars: ['SM_Veh_Motorbike_01', { keep: '_HandleBars_01$|_Shock_01$', origin: [0, 1.0, 0.5] }],
  // the bicycle (the pack's e-bike) for Code/SyntyBike.gs (Id 7): the frame, the wheels about their hubs, the fork and bars about
  // the head, the crank about its axle, one pedal for both (the left is the right turned round)
  bicycle: ['SM_Veh_E_Bike_01', { drop: '_Wheel|_Front|_Pedal' }],
  bicycle_wheel_front: ['SM_Veh_E_Bike_01', { keep: '_Front_Wheel_F$', origin: [0, 0.40, 0.58] }],
  bicycle_wheel_rear: ['SM_Veh_E_Bike_01', { keep: '_Wheel_R$', origin: [0, 0.375, -0.705] }],
  bicycle_bars: ['SM_Veh_E_Bike_01', { keep: '_Front$', origin: [0, 0.95, 0.4] }],
  bicycle_crank: ['SM_Veh_E_Bike_01', { keep: '_Pedals$', origin: [0, 0.325, -0.15] }],
  bicycle_pedal: ['SM_Veh_E_Bike_01', { keep: '_Pedal_R$', origin: [-0.19, 0.325, 0.055] }],
  // the helicopter for Code/SyntyHeli.gs: the body with its doors, joysticks and see-through glass, the main rotor about its
  // mast (hub 3.36 m up), the tail rotor about its hub on the left of the boom; the blur discs dropped
  heli: ['SM_Veh_Helicopter_01', { drop: '_Blades_|_Joystick_', slots: { glass_01: { color: [0.62, 0.82, 0.92, 1], roughness: 0.04, metallic: 0.25, translucent: true } } }],
  heli_rotor: ['SM_Veh_Helicopter_01', { keep: '_Blades_01$', origin: [0, 3.36, -0.05] }],
  heli_tail: ['SM_Veh_Helicopter_01', { keep: '_Blades_02$', origin: [-0.1, 2.2, -7.15] }],
  heli_stick_r: ['SM_Veh_Helicopter_01', { keep: '_Joystick_R$', origin: [-0.4, 0.91, 2.71] }],   // the cockpit sticks lean with the cyclic
  heli_stick_l: ['SM_Veh_Helicopter_01', { keep: '_Joystick_L$', origin: [0.4, 0.91, 2.71] }],
  // the floatplane for Code/SyntyPlane.gs: the body with its floats, doors and see-through glass; the propeller about the nose
  // (the blur disc dropped); the ailerons, elevators and rudder about their hinges; the two yokes about their shafts
  plane: ['SM_Veh_Plane_01', { drop: '_Propeller_|_Flap_|_Steering_Wheel', slots: { glass_01: { color: [0.62, 0.82, 0.92, 1], roughness: 0.04, metallic: 0.25, translucent: true } } }],
  plane_prop: ['SM_Veh_Plane_01', { keep: '_Propeller_01$', origin: [0, 1.81, 3.66] }],
  plane_rudder: ['SM_Veh_Plane_01', { keep: '_Flap_Tail_01$', origin: [0, 2.9, -5.41] }],
  plane_aileron_l: ['SM_Veh_Plane_01', { keep: '_Flap_FL$', origin: [3.94, 2.72, 0.12] }],
  plane_aileron_r: ['SM_Veh_Plane_01', { keep: '_Flap_FR$', origin: [-3.94, 2.72, 0.12] }],
  plane_elevator_l: ['SM_Veh_Plane_01', { keep: '_Flap_RL$', origin: [1.13, 1.82, -4.97] }],
  plane_elevator_r: ['SM_Veh_Plane_01', { keep: '_Flap_RR$', origin: [-1.13, 1.82, -4.97] }],
  plane_yoke_l: ['SM_Veh_Plane_01', { keep: '_Steering_Wheel_L$', origin: [0.31, 1.85, 1.42] }],
  plane_yoke_r: ['SM_Veh_Plane_01', { keep: '_Steering_Wheel_R$', origin: [-0.31, 1.85, 1.42] }],
  // the jet ski the same way: the hull and its handlebars about the stem's base
  jetski: ['SM_Veh_Jetski_01', { drop: '_Steering' }],
  jetski_bars: ['SM_Veh_Jetski_01', { keep: '_Steering_Wheel$', origin: [0, 0.93, 0.15] }],
  // the super yacht for Code/SyntyBoat.gs (Id 5): its band of windows and its door panes see-through, the helm wheel about its hub
  yacht: ['SM_Veh_Super_Yacht_01', { drop: '_Water$|_SteeringW$', slots: { glass_02: { color: [0.62, 0.82, 0.92, 1], roughness: 0.04, metallic: 0.25, translucent: true } } }],
  yacht_wheel: ['SM_Veh_Super_Yacht_01', { keep: '_SteeringW$', origin: [0, 5.93, 1.73] }],
  // the boats in parts for Code/SyntyBoat.gs: the lifeguard RIB (its outboard swivels at the transom clamp, its propeller
  // spins on the motor), the power boat (its helm wheel turns about its hub; the roof stays with the hull)
  rib: ['SM_Veh_RIB_Boat_01', { drop: '_Motor$|_Propeller$' }],
  rib_motor: ['SM_Veh_RIB_Boat_01', { keep: '_Motor$', origin: [0, 0.55, -2.2] }],
  rib_prop: ['SM_Veh_RIB_Boat_01', { keep: '_Propeller$', origin: [0, -0.23, -2.27] }],
  boat: ['SM_Veh_Power_Boat_01', { drop: '_Steering_Wheel$', slots: { glass_01: { color: [0.62, 0.82, 0.92, 1], roughness: 0.04, metallic: 0.25, translucent: true } } }],   // its windows see-through
  boat_wheel: ['SM_Veh_Power_Boat_01', { keep: '_Steering_Wheel$', origin: [0.5, 1.045, -0.36] }],
  palm_1: 'SM_Env_Tree_Palm_01', palm_2: 'SM_Env_Tree_Palm_02', palm_3: 'SM_Env_Tree_Palm_03', palm_4: 'SM_Env_Tree_Palm_04', palm_5: 'SM_Env_Tree_Palm_05', palm_6: 'SM_Env_Tree_Palm_06',
  palm_small_1: 'SM_Env_Tree_Palm_Small_01', palm_small_2: 'SM_Env_Tree_Palm_Small_02', palm_small_3: 'SM_Env_Tree_Palm_Small_03', sapling_1: 'SM_Env_Tree_Palm_Sappling_01', sapling_2: 'SM_Env_Tree_Palm_Sappling_02',
  bush_1: 'SM_Env_Bush_01', bush_2: 'SM_Env_Bush_02', bush_3: 'SM_Env_Bush_03', grass: 'SM_Env_Grass_Clump_01',
  fence: ['SM_Bld_Dock_Railing_01', yellow], fence_post: ['SM_Bld_Dock_Railing_Pillar_01', yellow],
  cloud_ring: ['SM_Env_Cloud_Ring_01', { slots: { '*': { color: [1, 1, 1, 1], roughness: 1 } } }],
  phone: 'SM_Prop_Phone_01',   // the walker's hand light: the phone's torch (SyntyFlashlight)
  // the walker's weapons (SyntyGun, drawn by SyntyGunModel) and the crates that can be searched (SyntyStash): the Military pack
  rifle: 'military:SM_Wep_Preset_A_Rifle_01', pistol: 'military:SM_Wep_Pistol_01',
  pistol_slide: 'military:SM_Wep_Pistol_Slide_01', pistol_trigger: 'military:SM_Wep_Pistol_Trigger_01', pistol_mag: 'military:SM_Wep_Pistol_Mag_01',
  rifle_mag: 'military:SM_Wep_Preset_A_Rifle_01_Mag', rifle_charge: 'military:SM_Wep_Preset_A_Rifle_01_Charge', rifle_slide: 'military:SM_Wep_Preset_A_Rifle_01_Slide', rifle_trigger: 'military:SM_Wep_Preset_A_Rifle_01_Trigger', rifle_sight: 'military:SM_Wep_Preset_A_Rifle_01_Sight',
  // what the inventory's items are drawn from (tools/make-item-icons.mjs renders these into textures/items.png)
  pile: 'military:SM_Chr_Attach_Backpack_01',   // what was put down on the ground (SyntyPile)
  item_9mm: 'military:SM_Prop_Ammo_Bullet_Cases_01', item_556: 'military:SM_Prop_Ammo_Bullet_Cases_02', item_pistol_mag: 'military:SM_Wep_Pistol_Mag_01', item_rifle_mag: 'military:SM_Wep_Preset_A_Rifle_01_Mag',
  item_key: 'SM_Prop_Keys_01', item_silencer: 'military:SM_Wep_Mod_Silencer_01', item_mask: 'military:SM_Chr_Attach_Gas_Mask_01', item_syringe: 'SM_Prop_Syringe_01', item_water: 'SM_Prop_Drink_Bottle_01', item_can: 'military:SM_Item_Can_01', item_fuel: 'military:SM_Veh_Attach_Fuel_01', item_tool: 'military:SM_Chr_Attach_Tool_01',
  stash_ammo: 'military:SM_Prop_Crate_Ammo_01', stash_weapons: 'military:SM_Prop_Crate_Wood_01', stash_supplies: 'military:SM_Prop_Crate_Plastic_01', stash_mixed: 'military:SM_Prop_Crate_Cube_01',
  // the night alley (scene-alley.json): walls' fittings, the fence, the junk, the lights and the neon
  garage_door: ['SM_Bld_Wall_Door_Garage_01', { slots: { plaster_01_c: { color: [0.42, 0.4, 0.38, 1] }, plaster_03_a: { color: [0.42, 0.4, 0.38, 1] } } }], back_door: ['SM_Bld_Deco_Wall_Door_01', { slots: { plaster_01_a: { color: [0.4, 0.38, 0.36, 1] } } }], gutter: 'SM_Bld_Gutter_Pipe_01', gutter_end: 'SM_Bld_Gutter_Pipe_End_01',
  chain_fence: 'SM_Bld_Fence_01', chain_fence_post: 'SM_Bld_Fence_01_Pillar_01', danger_sign: 'SM_Sign_Sharks_01', warning_sign: 'SM_Sign_Warning_01',
  dumpster: 'SM_Prop_Trash_Bin_03', drum_bin: 'SM_Prop_Trash_Bin_04', trash_bin: 'SM_Prop_Trash_Bin_01', trash_bag: 'SM_Prop_Trash_Bag_01', trash_bag_open: 'SM_Prop_Trash_Bag_Open_01',
  burn_barrel: 'SM_Prop_Barrel_Burn_01', cardboard: 'SM_Prop_Junk_Cardboard_01', crate: 'SM_Prop_Crate_01', pizza_box: 'SM_Prop_Pizza_Box_01', newspaper: 'SM_Prop_Newspaper_01',
  can_crushed: 'SM_Prop_Drink_Can_Crushed_01', bottle: 'SM_Prop_Drink_Bottle_01', bottle_2: 'SM_Prop_Drink_Bottle_02', spray_can: 'SM_Prop_Spray_Can_01', cone: 'SM_Prop_Cone_01',
  neon_1: 'SM_Prop_Sign_Neon_01', neon_2: 'SM_Prop_Sign_Neon_02', neon_3: 'SM_Prop_Sign_Neon_03', neon_4: 'SM_Prop_Sign_Neon_04', neon_5: 'SM_Prop_Sign_Neon_05', neon_6: 'SM_Prop_Sign_Neon_06',
  neon_7: 'SM_Prop_Sign_Neon_07', neon_8: 'SM_Prop_Sign_Neon_08', neon_9: 'SM_Prop_Sign_Neon_09', neon_10: 'SM_Prop_Sign_Neon_10', neon_11: 'SM_Prop_Sign_Neon_11',
  street_lamp: 'SM_Prop_Street_Lamp_01', street_lamp_2: 'SM_Prop_Street_Lamp_02', wall_light: 'SM_Prop_Light_Wall_01', wall_light_2: 'SM_Prop_Light_Wall_02', power_box: 'SM_Prop_PowerBox_02', power_boxes: 'SM_Prop_PowerBoxes_01',
  manhole: 'SM_Prop_Manhole_01', mailbox: 'SM_Prop_Mailbox_01', hydrant: 'SM_Prop_Fire_Hydrant_01', awning: 'SM_Bld_Awning_01',
  poster_shark: ['SM_Prop_Sign_Poster_01', { slots: { posters_crab_01: { tex: 'posters_shark_01' } } }], poster_rock: ['SM_Prop_Sign_Poster_02', { slots: { posters_crab_01: { tex: 'posters_rock_01' } } }],
  poster_burger: ['SM_Prop_Sign_Poster_03', { slots: { posters_crab_01: { tex: 'posters_burger_01' } } }], poster_mj: ['SM_Prop_Sign_Poster_04', { slots: { posters_crab_01: { tex: 'posters_mj_01' } } }],
  poster_crab: 'SM_Prop_Sign_Poster_01',
  // the sea floor (the bay's reef shelf and wreck channel): POLYGON Pirate Realm, Pirate Pack and Tropical Jungle. The
  // Realm's props are metres (its fish are market-sized, 0.6 to 2 m: each species scaled to a school's 0.5 m); the
  // Jungle's corals and starfish are table-top pieces (x3, x2); the Pirate Pack's legacy files get the 100x unit
  // correction, its creatures none; the Realm's wrecks are galleon-sized (a 30 m section, 37 m masts) and come down to
  // the bay's scale at x0.5 with their standing masts dropped (a fallen mast is placed on its own).
  ...Object.fromEntries([
    ...[1, 2, 3, 4].map(i => ['coral_r' + i, ['realm:SM_Env_Coral_0' + i, { scale: i >= 3 ? 0.5 : 0.6 }]]),
    ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(i => ['coral_j' + i, ['jungle:SM_Prop_Coral_' + String(i).padStart(2, '0'), { scale: i <= 7 ? 3 : 2 }]]),
    ...[1, 2, 3].map(i => ['starfish_' + i, ['jungle:SM_Prop_Starfish_0' + i, { scale: i < 3 ? 1.5 : 1 }]]),
    ...[1, 2, 3].map(i => ['seaweed_j' + i, 'jungle:SM_Env_Seaweed_0' + i]), ['seaweed_beach', 'jungle:SM_Env_Seaweed_Beach_01'], ['seaweed_p', 'pirate:SM_Env_Seaweed_01'],
    ['kelp', ['realm:SM_Env_Kelp_01', { scale: 0.75 }]], ['kelp_group', ['realm:SM_Env_Kelp_Group_01', { scale: 0.7 }]], ['kelp_dead_1', 'realm:SM_Env_Kelp_Dead_01'], ['kelp_dead_2', 'realm:SM_Env_Kelp_Dead_02'],
    ['rock_basalt_1', 'realm:SM_Env_Rock_Basalt_01'], ['rock_basalt_2', 'realm:SM_Env_Rock_Basalt_02'],
    ...[1, 2, 3, 4].map(i => ['rock_huge_' + i, ['pirate:SM_Env_Rock_Huge_0' + i, { scale: 0.5 }]]), ...[1, 2, 3, 4].map(i => ['rock_large_' + i, 'pirate:SM_Env_Rock_Large_0' + i]),
    ['rock_arch', ['pirate:SM_Env_Rock_Arch_01', { scale: 0.6 }]], ['rock_skull', ['pirate:SM_Env_Rock_Skull_01', { scale: 0.4 }]],
    ['rock_cliff', ['jungle:SM_Env_Rock_Cliff_01', { scale: 0.6 }]], ['rock_round', 'jungle:SM_Env_Rock_Round_01'], ['rock_spike', 'jungle:SM_Env_Rock_Spike_01'], ['rock_flat', 'jungle:SM_Env_Rock_Flat_01'],
    ['rock_pile', ['jungle:SM_Env_Rock_Pile_01', { scale: 0.5 }]], ['rock_ground', ['jungle:SM_Env_Rock_Ground_01', { scale: 0.4 }]],
    ...['Front', 'Middle', 'Back', 'Chunk'].map(s => ['wreck_' + s.toLowerCase(), ['realm:SM_Prop_Wreck_Large_' + s + '_01', { scale: 0.5, drop: '_Mast' }]]),
    ...['Large', 'Medium', 'Small'].map(s => ['wreck_mast_' + s[0].toLowerCase(), ['realm:SM_Prop_Wreck_Mast_' + s + '_01', { scale: 0.5 }]]),
    ...['Front', 'Middle', 'Back'].map(s => ['wreck_small_' + s.toLowerCase(), ['realm:SM_Prop_Wreck_Small_' + s + '_01', { scale: 0.5 }]]),
    ['wreck_rowboat', 'realm:SM_Prop_Wreck_Rowboat_01'], ...[1, 2, 3].map(i => ['shipwreck_' + i, ['pirate:SM_Prop_Shipwreck_0' + i, { scale: 0.4 }]]),
    ...[1, 2, 3, 4, 5, 6].map(i => ['chest_' + i, 'realm:SM_Prop_Treasure_Chest_0' + i]), ...[1, 2, 3].map(i => ['chest_p' + i, 'pirate:SM_Prop_Chest_Treasure_0' + i]),
    ...[1, 2, 3, 4, 5].map(i => ['skeleton_' + i, 'realm:SM_Prop_Skeleton_0' + i]), ...[1, 2, 3].map(i => ['skeleton_ground_' + i, 'pirate:SM_Prop_Skeleton_Ground_0' + i]),
    ['skeleton_cage_1', 'pirate:SM_Prop_Skeleton_Cage_01'], ['skeleton_cage_2', 'pirate:SM_Prop_Skeleton_Cage_02'],
    ['anchor_1', 'realm:SM_Prop_Anchor_01'], ['anchor_2', 'realm:SM_Prop_Anchor_02'], ['anchor_p', 'pirate:SM_Prop_Anchor_01'], ['treasure_anchor', 'realm:SM_Prop_Treasure_Anchor_01'],
    ...[1, 2, 3, 4, 5, 6].map(i => ['net_' + i, 'realm:SM_Prop_Net_0' + i]),
    ...[1, 2, 3].map(i => ['barrel_r' + i, 'realm:SM_Prop_Barrel_0' + i]), ...[1, 2, 3].map(i => ['bottle_r' + i, 'realm:SM_Prop_Bottle_0' + i]),
    ['cannon', 'realm:SM_Wep_Cannon_01'], ['cannonball', 'realm:SM_Prop_Cannonball_01'],
    ...[[1, 0.3], [2, 0.6], [3, 0.5], [4, 0.8], [5, 0.75], [6, 0.6], [7, 0.4]].map(([i, s]) => ['fish_' + i, ['realm:SM_Prop_Fish_0' + i, { scale: s }]]),
    ['fish_p', ['pirate:SM_Fish_01', { scale: 0.6 }]], ['shark', 'pirate:SM_Shark_01'], ['eel', 'realm:SM_Prop_Eel_01'], ['giant_fish', 'realm:SM_Prop_Giant_Fish_01'],
  ]),
  // the night street (scene-street.json): the sidewalk kit, the wall kit's shops and villas, street furniture, the cars
  ...Object.fromEntries([
    ['sidewalk', 'SM_Env_Sidewalk_01'], ['sidewalk_edge', 'SM_Env_Sidewalk_Edge_01'], ['sidewalk_corner', 'SM_Env_Sidewalk_Corner_01'], ['sidewalk_half', 'SM_Env_Sidewalk_Half_01'],
    ['road_corner', 'SM_Env_Road_Corner_01'], ['road_trim', 'SM_Env_Road_Trim_01'], ['road_grate', 'SM_Env_Road_Grate_01'], ['divider', 'SM_Env_Divider_01'],
    ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(i => ['wall_' + i, 'SM_Bld_Wall_Trim_' + String(i).padStart(2, '0')]),
    ...[1, 2, 3, 4].map(i => ['wall_win_' + i, 'SM_Bld_Wall_Window_0' + i]), ['city_win_1', 'SM_Bld_Wall_City_Window_01'], ['city_win_2', 'SM_Bld_Wall_City_Window_02'],
    ['wall_ext', 'SM_Bld_Wall_Exterior_01'], ['door_glass', 'SM_Bld_Wall_Door_Glass_01'], ['door_folding', 'SM_Bld_Wall_Door_Folding_01'], ['garage_2', 'SM_Bld_Wall_Door_Garage_02'],
    ...[1, 2, 3, 4, 5, 6].map(i => ['deco_win_' + i, 'SM_Bld_Deco_Wall_Window_0' + i]), ...[2, 3, 4].map(i => ['deco_door_' + i, 'SM_Bld_Deco_Wall_Door_0' + i]), ['deco_door_double', 'SM_Bld_Deco_Wall_Door_Double_01'],
    ...[1, 2, 3, 4, 5].map(i => ['deco_sign_' + i, 'SM_Bld_Deco_Sign_0' + i]), ...[1, 2, 3, 4, 5].map(i => ['deco_awning_' + i, 'SM_Bld_Deco_Awning_0' + i]), ['awning_2', 'SM_Bld_Awning_02'], ['awning_3', 'SM_Bld_Awning_03'],
    ...[1, 2, 3, 4].map(i => ['roof_edge_' + i, 'SM_Bld_Roof_Edge_Straight_0' + i]), ['roof_corner', 'SM_Bld_Roof_Edge_Corner_01'], ['roof_flat', 'SM_Bld_Roof_Flat_01'], ['roof_trim_1', 'SM_Bld_Roof_Trim_01'], ['roof_trim_2', 'SM_Bld_Roof_Trim_02'],
    ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15].map(i => ['greeble_' + i, 'SM_Bld_Greeble_' + String(i).padStart(2, '0')]),
    ['balcony', 'SM_Bld_Balcony_01'], ['deco_balcony', 'SM_Bld_Deco_Balcony_01'], ['wall_pillar', 'SM_Bld_Wall_Trim_01_Pillar_01'], ['wall_tower', 'SM_Bld_Wall_Tower_01'], ...[1, 2, 3].map(i => ['pillar_' + i, 'SM_Bld_Pillar_0' + i]),
    ...[1, 2, 3].map(i => ['villa_win_' + i, 'SM_Bld_Villa_Wall_Window_0' + i]), ['villa_door', 'SM_Bld_Villa_Wall_Door_01'], ['villa_wall_1', 'SM_Bld_Villa_Wall_Trim_01'], ['villa_wall_2', 'SM_Bld_Villa_Wall_Trim_02'],
    ['villa_roof', 'SM_Bld_Villa_Roof_Straight_01'], ['villa_roof_corner', 'SM_Bld_Villa_Roof_Corner_Out_01'], ['villa_roof_edge', 'SM_Bld_Villa_Roof_Edge_Straight_01'], ['villa_roof_half', 'SM_Bld_Villa_Roof_Half_01'],
    ['villa_fence', 'SM_Bld_Villa_Fence_01'], ['villa_fence_post', 'SM_Bld_Villa_Fence_Pillar_01'], ['villa_balcony', 'SM_Bld_Villa_Balcony_01'], ['lighthouse', 'SM_Bld_Lighthouse_01'], ['lighthouse_plinth', 'SM_Bld_Lighthouse_Plinth_01'],
    ...[3, 4, 5, 6, 7, 8].map(i => ['street_lamp_' + i, 'SM_Prop_Street_Lamp_0' + i]), ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(i => ['street_sign_' + i, 'SM_Sign_Street_' + String(i).padStart(2, '0')]),
    ...[1, 2, 3, 4].map(i => ['sign_pole_' + i, 'SM_Prop_Sign_Pole_0' + i]), ...[1, 2, 3].map(i => ['bench_' + i, 'SM_Prop_Bench_Seat_0' + i]), ['bin_2', 'SM_Prop_Trash_Bin_02'],
    ...[1, 2, 3, 4].map(i => ['planter_' + i, 'SM_Prop_Planter_0' + i]), ['planter_bench', 'SM_Prop_Planter_Bench_01'], ...[1, 2, 3].map(i => ['powerpole_' + i, 'SM_Prop_Powerpole_0' + i]),
    ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map(i => ['powerline_' + i, 'SM_Prop_Powerline_0' + i]), ...[1, 2, 3, 4].map(i => ['powerline_bundle_' + i, 'SM_Prop_Powerline_Bundle_0' + i]),
    ...[1, 2, 3].map(i => ['bollard_' + i, 'SM_Prop_Bollard_0' + i]), ['parking_meter', 'SM_Prop_Parking_Meter_01'], ...[1, 2, 3, 4].map(i => ['traffic_light_' + i, 'SM_Prop_Traffic_Light_0' + i]), ['crossing_lights', 'SM_Prop_Crossing_Lights_01'],
    ['stop_sign', 'SM_Sign_Stop_01'], ['no_parking', 'SM_Sign_No_Parking_01'], ['billboard_1', 'SM_Prop_Billboard_01'], ['billboard_2', 'SM_Prop_Billboard_02'], ...[1, 2, 3].map(i => ['hanging_lights_' + i, 'SM_Prop_Hanging_Lights_0' + i]),
    ['lights_tree_1', 'SM_Env_Lights_Tree_01'], ['lights_tree_2', 'SM_Env_Lights_Tree_02'], ['hedge_1', 'SM_Env_Hedge_01'], ['hedge_2', 'SM_Env_Hedge_02'], ['atm', 'SM_Prop_ATM_01'], ['pay_phone', 'SM_Prop_Pay_Phone_01'], ['newspaper_stand', 'SM_Prop_Newspaper_Stand_01'],
    ['street_flag_1', 'SM_Prop_Street_Flag_Sign_01'], ['street_flag_2', 'SM_Prop_Street_Flag_Sign_02'], ['pizza_sign', 'SM_Sign_Pizza_01'], ['taxi_sign', 'SM_Sign_Taxi_01'], ['atm_sign', 'SM_Sign_ATM_01'],
    ...[1, 2, 3].map(i => ['shop_stand_' + i, 'SM_Prop_Shop_Stand_0' + i]), ['table_outdoor', 'SM_Prop_Table_Outdoor_01'], ['chair_1', 'SM_Prop_Chair_01'], ['umbrella_1', 'SM_Prop_Umbrella_01'], ['barrier_1', 'SM_Prop_Barrier_01'],
    ['hotdog_cart', 'SM_Veh_Hot_Dog_Cart_01'], ['juice_cart', 'SM_Veh_Juice_Cart_01'], ['sedan', 'SM_Veh_Sedan_01'], ['pickup', 'SM_Veh_Pickup_01'], ['supercar_1', 'SM_Veh_Supercar_01'], ['supercar_2', 'SM_Veh_Supercar_02'],
    ['motorbike', 'SM_Veh_Motorbike_01'], ['limousine', 'SM_Veh_Limousine_01'], ['suv', 'SM_Veh_Suv_01'], ['van', 'SM_Veh_Van_01'], ['moped', 'SM_Veh_Moped_01'], ['scooter', 'SM_Veh_Scooter_01'],
  ]),
};
// The street's buildings: the kit's wall pieces per building colour (their plaster slots repainted; the plain
// Wall_Window pieces are palette-grey and stay so), the window glass lit (a warm glow, strength 4 against the night's
// exposure 0.2) or dark. Shop fronts are always lit. The cars come in the pack's three palettes.
const buildingColors = { cream: [0.86, 0.8, 0.68], pink: [0.84, 0.5, 0.54], teal: [0.36, 0.66, 0.64], yellow: [0.88, 0.72, 0.38], white: [0.9, 0.9, 0.88] };
const litGlass = { color: [1, 0.78, 0.5, 1], emissive: [1, 0.68, 0.32], emissiveStrength: 2.5, roughness: 0.3 }, darkGlass = { color: [0.1, 0.13, 0.18, 1], roughness: 0.1, metallic: 0.5 };
const facadeKit = { win_a: 'SM_Bld_Deco_Wall_Window_02', win_b: 'SM_Bld_Deco_Wall_Window_04', win_c: 'SM_Bld_Deco_Wall_Window_05', win_d: 'SM_Bld_Villa_Wall_Window_02', win_e: 'SM_Bld_Wall_Window_04',
  shop: 'SM_Bld_Wall_Door_Glass_01', shop_fold: 'SM_Bld_Wall_Door_Folding_01', door: 'SM_Bld_Deco_Wall_Door_02', door_double: 'SM_Bld_Deco_Wall_Door_Double_01', villa_door: 'SM_Bld_Villa_Wall_Door_01' };
for (const [c, rgb] of Object.entries(buildingColors)) for (const [k, original] of Object.entries(facadeKit)) for (const lit of [true, false]) {
  if (!lit && /^(shop|door|villa_door)/.test(k)) continue;
  const wall = { color: [...rgb, 1], roughness: 0.9 };
  assets[`${k}_${c}${lit ? '_lit' : ''}`] = [original, { slots: { plaster_01_a: wall, plaster_02_a: wall, plaster_03_a: wall, plaster_white_01: wall, plaster_yellow_01: { color: [rgb[0] * 0.8, rgb[1] * 0.8, rgb[2] * 0.8, 1], roughness: 0.9 }, glass_01: lit ? litGlass : darkGlass } }];
}
Object.assign(assets, { sedan_b: 'SM_Veh_Sedan_01@B', sedan_c: 'SM_Veh_Sedan_01@C', pickup_c: 'SM_Veh_Pickup_01@C', suv_b: 'SM_Veh_Suv_01@B', van_c: 'SM_Veh_Van_01@C', supercar_1_b: 'SM_Veh_Supercar_01@B', supercar_2_c: 'SM_Veh_Supercar_02@C', limousine_b: 'SM_Veh_Limousine_01@B' });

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
    if (options.palette && r.tex && /^polygonpalmcity_(\d\d)_a$/.test(r.tex)) r = { ...r, tex: r.tex.replace(/_a$/, '_' + options.palette) };
    if (r.drop) continue;
    const v = part.vertices;
    if (r.palm || r.tree) {
      const [leaf, bark] = r.palm || r.tree;
      const leafTex = useTexture(leaf, pack), barkTex = bark ? useTexture(bark, pack) : null, leafFile = pk.textures.get(leaf);
      const leafMat = { name: slotName + ' fronds', uri: leafTex.uri, roughness: 0.9, twoSided: true };
      const barkMat = bark ? { name: slotName + ' trunk', uri: barkTex.uri, roughness: 0.95 } : { name: slotName + ' trunk', color: [0.42, 0.3, 0.2, 1], roughness: 0.95 };
      // fronds flutter, trunks don't: Synty's wind weights in the vertex colour (G, the detail flutter) tell them apart; a
      // triangle whose uv centroid is cut out of the leaf texture is trunk too (the leaf-alpha test alone painted trunks).
      // A Nature Biomes tree slot (`tree`) splits by the leaf texture's alpha alone, as the island's converter does.
      for (let i = 0; i < v.length; i += 36) {
        let u = 0, w = 0, g = 0; for (let k = 0; k < 3; k++) { u += v[i + k * 12 + 6] / 3; w += v[i + k * 12 + 7] / 3; g += v[i + k * 12 + 9] / 3; }
        const isLeaf = !bark || ((r.tree || g > 0.3) && opaqueAt(leafFile, u, w));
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
  let min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const g of groups.values()) for (let i = 0; i < g.prim.positions.length; i += 3) for (let c = 0; c < 3; c++) { min[c] = Math.min(min[c], g.prim.positions[i + c]); max[c] = Math.max(max[c], g.prim.positions[i + c]); }
  catalog[key] = { original, parts, tris, min, max, ...(pack !== 'palmcity' ? { pack } : {}) };
  console.log(`${key.padEnd(16)} ${String(tris).padStart(6)} tris  ${max.map((x, i) => (x - min[i]).toFixed(2)).join(' x ')} m  ${parts.length} glb`);
}

// ---- the beach: a heightfield of sand sloping into the sea, dunes behind, a sand spit across the bay ----
// The water's edge (sand at y 0, the sea plane's height) runs diagonally away from the walker, as Synty's screenshot
// has it: 1.6 m to the walker's right at the start, then 0.8 m further out per metre ahead.
const shore = x => 1.6 + 0.8 * Math.max(0, x) + 0.3 * Math.sin(0.4 * x + 1) + 0.15 * Math.sin(1.1 * x);
function noise2(x, z) { return Math.sin(x * 0.37 + 1.3) * Math.cos(z * 0.29 + 0.7) * 0.5 + Math.sin(x * 0.11 - z * 0.13) * 0.5; }
// the sand spit: a low bar across the bay in front of the yacht, from A to B, 3 m above water each side of its line
const spitA = [38, 20], spitB = [70, 56];
function spitDistance(x, z) {
  const dx = spitB[0] - spitA[0], dz = spitB[1] - spitA[1], t = Math.max(0, Math.min(1, ((x - spitA[0]) * dx + (z - spitA[1]) * dz) / (dx * dx + dz * dz)));
  return Math.hypot(x - spitA[0] - t * dx, z - spitA[1] - t * dz);
}
// The sea floor past the edge: the old -0.1/m slope for the first 4 m (the edge's foam band as the shot has it), then a
// reef shelf (-1.5 m at 10 m out, -3 m at 25 m) rippled by low noise, a drop at 25 to 34 m into a channel 9.5 to 12 m
// deep (a gentle trench crossing the bay in front of the spit, deepest at its middle), rising past 58 m back to the old
// -4 m floor by 80 m; the far shore, where the edge line wraps round, is untouched.
const smooth = t => { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); };
function bed(x, d) {
  let h;
  if (d < 4) h = -0.1 * d;
  else if (d < 10) h = -0.4 - 1.1 * smooth((d - 4) / 6);
  else if (d < 25) h = -1.5 - 1.5 * (d - 10) / 15;
  else if (d < 34) h = -3 - 6.5 * smooth((d - 25) / 9);
  else if (d < 58) h = -9.5 - 2.5 * Math.sin(Math.PI * (d - 34) / 24);
  else if (d < 80) h = -9.5 + 5.5 * smooth((d - 58) / 22);
  else h = -4;
  const ripple = (0.08 * Math.sin(0.9 * x + 0.4 * d) * Math.cos(0.7 * d - 0.3 * x) + 0.05 * noise2(x * 1.3, d * 1.7)) * Math.min(1, Math.max(0, (d - 4) / 6));
  return h + ripple;
}
function height(x, z) {
  const d = z - shore(x);   // seaward distance from the water's edge line
  let h;
  if (d < 0) h = 0.06 * Math.min(-d, 5) + 0.012 * Math.min(60, Math.max(0, -d - 5)) + 0.12 * noise2(x, z) * Math.min(1, -d / 8);
  else h = bed(x, d);
  const spit = 0.35 - 0.12 * spitDistance(x, z);
  return spit > -3 ? Math.max(h, spit) : h;   // the spit's cone stops at the shelf's depth: the channel runs clear in front of it
}
function writeBeach() {
  const x0 = -90, x1 = 170, z0 = -110, z1 = 150, step = 1;
  const nx = (x1 - x0) / step + 1, nz = (z1 - z0) / step + 1;
  const sand = useTexture('sand_01');
  const p = prim({ name: 'sand', uri: sand.uri, color: [1, 0.86, 0.62, 1], roughness: 0.95, metallic: 0 });
  const positions = p.positions, normals = p.normals, uvs = p.uvs, indices = p.indices;
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const x = x0 + i * step, z = z0 + j * step, h = height(x, z);
    const hx = (height(x + 0.5, z) - height(x - 0.5, z)), hz = (height(x, z + 0.5) - height(x, z - 0.5));
    const n = [-hx, 1, -hz], l = Math.hypot(...n);
    positions.push(x, h, z); normals.push(n[0] / l, n[1] / l, n[2] / l); uvs.push(x / 3, z / 3);
  }
  for (let j = 0; j + 1 < nz; j++) for (let i = 0; i + 1 < nx; i++) {
    const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
    indices.push(a, c, b, b, c, d);
  }
  writeGlb(path.join(out, 'beach.glb'), 'beach', [p]);
  console.log(`beach            ${indices.length / 3} tris`);
}

// ---- the shore past the street's end (the night street): sand from the road's end sloping into the sea ----
function writeShore() {
  const x0 = 140, x1 = 420, z0 = -170, z1 = 170, step = 4, nx = (x1 - x0) / step + 1, nz = (z1 - z0) / step + 1;
  const h = (x, z) => x < 152 ? 0 : Math.max(-7, -0.04 * (x - 152)) + 0.08 * noise2(x * 0.5, z * 0.5) * Math.min(1, (x - 152) / 10);
  const sand = useTexture('sand_01');
  const p = prim({ name: 'sand', uri: sand.uri, color: [1, 0.86, 0.62, 1], roughness: 0.95, metallic: 0 });
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const x = x0 + i * step, z = z0 + j * step, hx = h(x + 1, z) - h(x - 1, z), hz = h(x, z + 1) - h(x, z - 1), n = [-hx / 2, 1, -hz / 2], l = Math.hypot(...n);
    p.positions.push(x, h(x, z), z); p.normals.push(n[0] / l, n[1] / l, n[2] / l); p.uvs.push(x / 3, z / 3);
  }
  for (let j = 0; j + 1 < nz; j++) for (let i = 0; i + 1 < nx; i++) { const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1; p.indices.push(a, c, b, b, c, d); }
  writeGlb(path.join(out, 'shore.glb'), 'shore', [p]);
}

// ---- a catalog: node tools/palm-city.mjs --catalog SM_A SM_B@C ... : the named assets in a row, 4 m apart, facing the walker ----
if (flag('--catalog')) {
  const names = process.argv.slice(process.argv.indexOf('--catalog') + 1).filter(a => !a.startsWith('--'));
  const cat = {};
  for (const [i, n] of names.entries()) { const key = 'cat_' + i; convert(key, n); cat[key] = catalog[key]; }
  const sc = { schema: 1, name: 'catalog', camera: { position: [0, 2, 0], target: [10, 1, 0], fov: 60, near: 0.05, far: 500 },
    environment: { sky_top: [0.3, 0.5, 0.9], sky_horizon: [0.75, 0.85, 0.95], sky_ground: [0.5, 0.5, 0.5], sun: { direction: [0.4, -0.8, 0.3], intensity: 3, shadows: true }, ambient: [0.4, 0.45, 0.55], exposure: 1 },
    materials: [{ name: 'floor', color: [0.75, 0.7, 0.6, 1], roughness: 0.9 }], meshes: [{ name: 'floor', primitive: 'plane', size: [400, 400] }], entities: [{ id: 1, name: 'floor', mesh: 'floor', material: 'floor' }] };
  let id = 100; const cutSeen = new Set();
  for (const [i, key] of Object.keys(cat).entries()) for (const part of cat[key].parts) {
    const mesh = path.basename(part.glb, '.glb'); sc.meshes.push({ name: mesh, gltf: part.glb });
    if (part.cut && !cutSeen.has(part.cut)) { cutSeen.add(part.cut); sc.materials.push({ name: 'cut_' + part.cut, texture: 'models/palmcity/textures/' + part.cut + '.png', roughness: 0.9, alphaTest: true, twoSided: true }); }
    const size = Math.max(...cat[key].max.map((v, c) => v - cat[key].min[c]));
    const e = { id: id++, name: names[i], mesh, position: [8 + Math.max(0, size - 3) * 1.5, 0, (i - (names.length - 1) / 2) * 3.2], rotation: quat(180) };
    if (part.cut) e.material = 'cut_' + part.cut; sc.entities.push(e);
  }
  sc.entities.push({ id: 10, name: 'Walker', position: [0, 0, 0], components: [{ type: 'FlatWalker', Start: [8 - Math.max(4, names.length * 1.6 / 1.4 + 1), 0, 0], StartYaw: 90, StartPitch: 4, EyeHeight: 2.2, FieldOfView: 70 }] });
  fs.writeFileSync(path.join(root, 'scene-catalog.json'), JSON.stringify(sc, null, 1) + '\n');
  const pj = JSON.parse(fs.readFileSync(path.join(root, 'project.json'), 'utf8')); pj.sgpu.scene = 'scene-catalog.json'; pj.info.name += ' catalog';
  fs.writeFileSync(path.join(root, 'project-catalog.json'), JSON.stringify(pj, null, 2) + '\n');
  console.log('catalog: ' + names.join(', '));
  process.exit(0);
}

// ---- the scene ----
const only = option('--only');
if (!flag('--scene-only')) {
  // --only reconverts one asset into the existing catalog (every other entry kept)
  if (only && fs.existsSync(path.join(out, 'catalog.json'))) Object.assign(catalog, JSON.parse(fs.readFileSync(path.join(out, 'catalog.json'), 'utf8')));
  for (const [key, spec] of Object.entries(assets)) if (!only || only === key) convert(key, spec);
  if (!only) { writeBeach(); writeShore(); }
  fs.writeFileSync(path.join(out, 'catalog.json'), JSON.stringify(catalog, null, 1));
} else Object.assign(catalog, JSON.parse(fs.readFileSync(path.join(out, 'catalog.json'), 'utf8')));

function quat(yawDeg, pitchDeg = 0, rollDeg = 0) {   // yaw about +Y, then pitch about +X, then roll about +Z (local)
  const y = yawDeg * Math.PI / 360, p = pitchDeg * Math.PI / 360, r = rollDeg * Math.PI / 360;
  const qy = [0, Math.sin(y), 0, Math.cos(y)], qp = [Math.sin(p), 0, 0, Math.cos(p)], qr = [0, 0, Math.sin(r), Math.cos(r)];
  const mul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
  return mul(mul(qy, qp), qr).map(v => +v.toFixed(6));
}
let scene = {
  schema: 1,
  name: 'Palm City Beach',
  camera: { position: [0, 1.7, 0], target: [10, 1.2, 0], fov: 70, near: 0.05, far: 3000 },
  environment: {
    sky_top: [0.12, 0.38, 0.92], sky_horizon: [0.62, 0.8, 0.97], sky_ground: [0.45, 0.6, 0.72],
    // the sun high over the bay, behind and to the right of the walker: the shadows fall toward the walker's left, as in Synty's screenshot
    sun: { direction: [-0.15, -0.85, -0.5], color: [1, 0.93, 0.8], intensity: 4.5, size: 0.8, shadows: true },
    ambient: [0.33, 0.42, 0.56], exposure: 0.95, tonemap: 'agx', tonemapSaturation: 1.25,
    autoExposure: { enabled: true, key: 0.36, minEv: -1.5, maxEv: 1.5, speedUp: 1.5, speedDown: 2.5, darkAdapt: 0.4 },
    fog: { color: [0.72, 0.86, 0.98], density: 0.0035, start: 30, heightFalloff: 0.02 },
    shadows: { distance: 120, bias: 0.035, normalBias: 0.05, softness: 1.1, strength: 1 },
    bloom: { enabled: true, intensity: 0.08, threshold: 0.9, knee: 0.4 },
  },
  materials: [
    { name: 'cloud', color: [1, 1, 1, 1], roughness: 1, metallic: 0, emissive: [0.55, 0.6, 0.7] },   // the undersides stay bright against the sky
  ],
  meshes: [
    { name: 'beach', gltf: 'models/palmcity/beach.glb' },
  ],
  entities: [
    { id: 1, name: 'beach', mesh: 'beach', position: [0, 0, 0], castShadows: true, body: { type: 'static', shape: 'mesh' } },   // the ground physics bodies land on
    // the sea: the lead's per-pixel water component (Code/SyntySea.gs) at the beach's water level
    { id: 2, name: 'sea', position: [0, 0, 0], components: [{ type: 'SyntySea', Level: 0 }] },
  ],
};
// a placed asset's glbs join the scene's meshes on first use (a scene lists only what it places), each cut-out texture as
// an alpha-tested two-sided material
function useMesh(sc, part) {
  const name = path.basename(part.glb, '.glb');
  if (!sc.meshes.some(m => m.name === name)) sc.meshes.push({ name, gltf: part.glb });
  if (part.cut === 'glass' && !sc.materials.some(m => m.name === 'cut_glass'))
    sc.materials.push(/Street|Alley/.test(sc.name)
      // at night there is no sun to put a highlight on a pane and the lamp grid doesn't light the translucent pass, so a pale
      // see-through pane vanishes: the night scenes get smoky glass with a faint glow of the sky, which reads as glass
      ? { name: 'cut_glass', color: [0.5, 0.66, 0.84, 1], opacity: 0.6, roughness: 0.05, metallic: 0.3, emissive: [0.08, 0.11, 0.16], translucent: true, twoSided: true }
      : { name: 'cut_glass', color: [0.62, 0.82, 0.92, 1], opacity: 0.32, roughness: 0.04, metallic: 0.25, translucent: true, twoSided: true });   // a boat's windows: see-through, glossy
  else if (part.cut && !sc.materials.some(m => m.name === 'cut_' + part.cut))
    sc.materials.push({ name: 'cut_' + part.cut, texture: `models/palmcity/textures/${part.cut}.png`, color: [1, 1, 1, 1], roughness: 0.9, alphaTest: true, twoSided: true });
  return name;
}
// The shells' particle emitters (Code/SyntyShells.gs): s&box units (inches, Z up); Rate 0, bursts and emits from the code,
// Reserve the pool room kept for them. Big is the tank's round, small the APC's.
function shellEntities() {
  const E = (id, name, e) => ({ id, name, position: [0, 0, 0], components: [Object.assign({ type: 'ParticleEmitter', Rate: 0 }, e)] });
  const fireball = (radius, speed, size, reserve) => ({ Lifetime: [0.35, 0.75], Shape: 'Sphere', Radius: radius, Direction: [0, 0, 0], Speed: speed, Drag: 2.5, Gravity: [0, 0, 90], Turbulence: 250, TurbulenceSize: 60,
    Size: size, SizeRandom: 0.4, Sprite: 'builtin:smoke', StartRotation: [0, 360], Spin: [-120, 120], Blend: 'Additive', Brightness: 5, Lighting: 0, Softness: 24,
    Color0: [1, 0.75, 0.4, 1], Color1: [1, 0.45, 0.1, 0.9], Color2: [0.6, 0.12, 0.02, 0.5], Color3: [0.2, 0.03, 0, 0], ColorTimes: [0, 0.22, 0.6, 1], Reserve: reserve });
  const smoke = (radius, speed, size, life, reserve) => ({ Lifetime: life, Shape: 'Sphere', Radius: radius, Direction: [0, 0, 0], Speed: speed, Drag: 1.3, Gravity: [0, 0, 28], Turbulence: 140, TurbulenceSize: 90, TurbulenceSpeed: 0.7,
    Size: size, SizeRandom: 0.3, Sprite: 'builtin:smoke', StartRotation: [0, 360], Spin: [-18, 18], Blend: 'Alpha', Lighting: 1, Softness: 40,
    Color0: [0.9, 0.45, 0.2, 0.3], Color1: [0.22, 0.2, 0.18, 0.8], Color2: [0.36, 0.35, 0.34, 0.55], Color3: [0.5, 0.5, 0.5, 0], ColorTimes: [0, 0.1, 0.5, 1], Reserve: reserve });
  return [
    E(40, 'shell tracer', { Lifetime: [0.08, 0.12], Shape: 'Point', Speed: [0, 0], Size: [9, 8, 6, 3], Sprite: 'builtin:spark', Orientation: 'Velocity', Stretch: 0.025, Blend: 'Additive', Brightness: 16, Lighting: 0,
      Color0: [1, 0.95, 0.75, 1], Color1: [1, 0.8, 0.45, 1], Color2: [1, 0.55, 0.2, 0.8], Color3: [1, 0.3, 0.1, 0], Reserve: 512 }),
    E(41, 'shell fireball', fireball(30, [200, 700], [90, 240, 330, 350], 200)),
    E(42, 'shell fireball (small)', fireball(12, [120, 380], [40, 100, 140, 150], 100)),
    E(43, 'shell smoke', smoke(30, [80, 260], [120, 280, 400, 480], [4, 8], 160)),
    E(44, 'shell smoke (small)', smoke(12, [60, 180], [50, 120, 170, 200], [2.5, 5], 80)),
    E(45, 'shell dust', { Lifetime: [1.6, 3.2], Shape: 'Ring', Radius: 70, RingThickness: 0.35, Direction: [0, 0, 0], Speed: [500, 1000], Drag: 2.8, Gravity: [0, 0, -15], Size: [80, 200, 300, 320], SizeRandom: 0.3,
      Sprite: 'builtin:smoke', StartRotation: [0, 360], Spin: [-30, 30], Blend: 'Alpha', Lighting: 1, Softness: 30,
      Color0: [0.6, 0.55, 0.45, 0.5], Color1: [0.58, 0.53, 0.44, 0.55], Color2: [0.55, 0.52, 0.46, 0.3], Color3: [0.5, 0.5, 0.48, 0], ColorTimes: [0, 0.15, 0.6, 1], Reserve: 200 }),
    E(53, 'shell dust (small)', { Lifetime: [1.2, 2.4], Shape: 'Ring', Radius: 30, RingThickness: 0.35, Direction: [0, 0, 0], Speed: [300, 600], Drag: 2.8, Gravity: [0, 0, -15], Size: [40, 100, 150, 160], SizeRandom: 0.3,
      Sprite: 'builtin:smoke', StartRotation: [0, 360], Spin: [-30, 30], Blend: 'Alpha', Lighting: 1, Softness: 30,
      Color0: [0.6, 0.55, 0.45, 0.5], Color1: [0.58, 0.53, 0.44, 0.55], Color2: [0.55, 0.52, 0.46, 0.3], Color3: [0.5, 0.5, 0.48, 0], ColorTimes: [0, 0.15, 0.6, 1], Reserve: 100 }),
    E(46, 'shell sparks', { Lifetime: [0.5, 1.6], Shape: 'Point', Direction: [0, 0, 1], ConeAngle: 65, Speed: [500, 2000], VelocityRandom: 0.3, Gravity: [0, 0, -386], Drag: 0.6, Size: [3.5, 3, 2.2, 0.6],
      Sprite: 'builtin:spark', Orientation: 'Velocity', Stretch: 0.045, Blend: 'Additive', Brightness: 12, Lighting: 0,
      Color0: [1, 0.9, 0.6, 1], Color1: [1, 0.6, 0.2, 1], Color2: [1, 0.35, 0.1, 0.9], Color3: [0.7, 0.12, 0.04, 0], CollideDepth: true, Bounce: 0.4, Friction: 0.3, CollisionRadius: 1, Reserve: 640 }),
    E(47, 'shell debris', { Lifetime: [1.5, 3.2], Shape: 'Point', Direction: [0, 0, 1], ConeAngle: 55, Speed: [400, 1500], Gravity: [0, 0, -386], Drag: 0.25, Size: [10, 10, 9, 8], SizeRandom: 0.5,
      Sprite: 'builtin:soft', StartRotation: [0, 360], Spin: [-400, 400], Blend: 'Alpha', Lighting: 1,
      Color0: [0.3, 0.25, 0.18, 1], Color1: [0.3, 0.25, 0.18, 1], Color2: [0.3, 0.25, 0.18, 1], Color3: [0.3, 0.25, 0.18, 0], ColorTimes: [0, 0.3, 0.85, 1], CollideDepth: true, Bounce: 0.3, Friction: 0.5, CollisionRadius: 2, Reserve: 240 }),
    E(48, 'gun smoke', { Lifetime: [1.6, 3], Shape: 'Point', Direction: [0, 0, 1], ConeAngle: 20, Speed: [200, 700], VelocityRandom: 0.3, Drag: 3.5, Gravity: [0, 0, 18], Turbulence: 70, TurbulenceSize: 40,
      Size: [36, 90, 140, 170], SizeRandom: 0.35, Sprite: 'builtin:smoke', StartRotation: [0, 360], Spin: [-40, 40], Blend: 'Alpha', Lighting: 1, Softness: 20,
      Color0: [0.85, 0.8, 0.72, 0.6], Color1: [0.75, 0.73, 0.7, 0.45], Color2: [0.7, 0.7, 0.7, 0.22], Color3: [0.7, 0.7, 0.7, 0], ColorTimes: [0, 0.2, 0.6, 1], Reserve: 160 }),
    E(49, 'barrel wisp', { Lifetime: [0.9, 1.6], Shape: 'Point', Speed: [0, 0], Drag: 1.8, Gravity: [0, 0, 22], Turbulence: 40, TurbulenceSize: 30, Size: [16, 40, 64, 76], Sprite: 'builtin:smoke', StartRotation: [0, 360], Spin: [-30, 30],
      Blend: 'Alpha', Lighting: 1, Color0: [0.7, 0.7, 0.7, 0.5], Color1: [0.7, 0.7, 0.7, 0.4], Color2: [0.7, 0.7, 0.7, 0.2], Color3: [0.7, 0.7, 0.7, 0], Reserve: 320 }),
    E(52, 'muzzle flash', { Lifetime: [0.05, 0.08], Shape: 'Point', Speed: [0, 0], Size: [20, 40, 30, 10], SizeRandom: 0.3, Sprite: 'builtin:soft', StartRotation: [0, 360], Blend: 'Additive', Brightness: 4, Lighting: 0,
      Color0: [1, 0.8, 0.45, 1], Color1: [1, 0.6, 0.25, 1], Color2: [1, 0.4, 0.12, 0.7], Color3: [0.8, 0.2, 0.05, 0], Reserve: 32 }),
    E(50, 'shell splash', { Lifetime: [1, 2.2], Shape: 'Point', Direction: [0, 0, 1], ConeAngle: 22, Speed: [500, 1500], VelocityRandom: 0.3, Gravity: [0, 0, -386], Drag: 0.9, Size: [18, 40, 55, 45], SizeRandom: 0.4,
      Sprite: 'builtin:smoke', StartRotation: [0, 360], Blend: 'Alpha', Lighting: 1, Softness: 16,
      Color0: [0.9, 0.95, 1, 0.9], Color1: [0.85, 0.9, 0.95, 0.8], Color2: [0.8, 0.85, 0.9, 0.4], Color3: [0.8, 0.85, 0.9, 0], ColorTimes: [0, 0.2, 0.7, 1], Reserve: 200 }),
    E(56, 'jet flame', { Lifetime: [0.08, 0.16], Shape: 'Point', Speed: [0, 0], Drag: 2, Size: [16, 30, 22, 8], SizeRandom: 0.3, Sprite: 'builtin:smoke', StartRotation: [0, 360], Spin: [-200, 200],
      Blend: 'Additive', Brightness: 8, Lighting: 0, Softness: 10, Color0: [0.55, 0.7, 1, 1], Color1: [1, 0.6, 0.25, 0.9], Color2: [1, 0.3, 0.1, 0.4], Color3: [0.5, 0.1, 0, 0], ColorTimes: [0, 0.25, 0.6, 1], Reserve: 400 }),
    E(54, 'vehicle fire', { Lifetime: [0.35, 0.7], Shape: 'Point', Speed: [0, 0], Drag: 1, Gravity: [0, 0, 70], Turbulence: 90, TurbulenceSize: 24, Size: [22, 38, 30, 10], SizeRandom: 0.4,
      Sprite: 'builtin:smoke', StartRotation: [0, 360], Spin: [-90, 90], Blend: 'Additive', Brightness: 4, Lighting: 0, Softness: 12,
      Color0: [1, 0.65, 0.2, 1], Color1: [1, 0.4, 0.08, 0.9], Color2: [0.7, 0.15, 0.02, 0.5], Color3: [0.3, 0.05, 0, 0], ColorTimes: [0, 0.3, 0.7, 1], Reserve: 600 }),
    E(55, 'vehicle smoke', { Lifetime: [2.5, 4], Shape: 'Point', Speed: [0, 0], Drag: 0.6, Gravity: [0, 0, 40], Turbulence: 60, TurbulenceSize: 50, Size: [20, 55, 95, 125], SizeRandom: 0.35,
      Sprite: 'builtin:smoke', StartRotation: [0, 360], Spin: [-20, 20], Blend: 'Alpha', Lighting: 1, Softness: 30,
      Color0: [0.08, 0.08, 0.08, 0.45], Color1: [0.08, 0.08, 0.08, 0.5], Color2: [0.1, 0.1, 0.1, 0.3], Color3: [0.14, 0.14, 0.14, 0], ColorTimes: [0, 0.15, 0.6, 1], Reserve: 500 }),
    // the gun's casings: thrown to the right, they fall, bounce and lie a moment
    E(38, 'casing', { Lifetime: [1.4, 2.2], Shape: 'Point', Speed: [0, 0], Gravity: [0, 0, -386], Drag: 0.25, Size: [0.9, 0.9, 0.9, 0.8], SizeRandom: 0.1,
      Sprite: 'builtin:spark', Orientation: 'Velocity', Stretch: 0.012, Blend: 'Alpha', Lighting: 1,
      Color0: [0.86, 0.66, 0.26, 1], Color1: [0.86, 0.66, 0.26, 1], Color2: [0.8, 0.6, 0.24, 1], Color3: [0.8, 0.6, 0.24, 0], ColorTimes: [0, 0.5, 0.9, 1],
      CollideDepth: true, Bounce: 0.45, Friction: 0.5, CollisionRadius: 0.5, Reserve: 96 }),
    // the walker's bullets (SyntyGun): the flash at the muzzle, the puff of dust and the sparks where one strikes
    E(57, 'bullet flash', { Lifetime: [0.03, 0.05], Shape: 'Point', Speed: [0, 0], Size: [1.6, 4.2, 3.2, 1], SizeRandom: 0.35, Sprite: 'builtin:soft', StartRotation: [0, 360], Blend: 'Additive', Brightness: 5, Lighting: 0,
      Color0: [1, 0.85, 0.55, 1], Color1: [1, 0.65, 0.3, 1], Color2: [1, 0.4, 0.12, 0.6], Color3: [0.8, 0.2, 0.05, 0], Reserve: 32 }),
    E(58, 'bullet dust', { Lifetime: [0.5, 1.1], Shape: 'Point', Direction: [0, 0, 1], ConeAngle: 35, Speed: [20, 90], Drag: 3, Gravity: [0, 0, 6], Turbulence: 20, TurbulenceSize: 14, Size: [3, 9, 14, 17], SizeRandom: 0.3,
      Sprite: 'builtin:smoke', StartRotation: [0, 360], Spin: [-40, 40], Blend: 'Alpha', Lighting: 1, Softness: 8,
      Color0: [0.62, 0.58, 0.52, 0.5], Color1: [0.62, 0.58, 0.52, 0.38], Color2: [0.62, 0.58, 0.52, 0.18], Color3: [0.62, 0.58, 0.52, 0], Reserve: 120 }),
    E(59, 'bullet sparks', { Lifetime: [0.15, 0.5], Shape: 'Point', Direction: [0, 0, 1], ConeAngle: 50, Speed: [120, 600], VelocityRandom: 0.4, Gravity: [0, 0, -386], Drag: 1, Size: [1.3, 1.1, 0.8, 0.25],
      Sprite: 'builtin:spark', Orientation: 'Velocity', Stretch: 0.04, Blend: 'Additive', Brightness: 10, Lighting: 0,
      Color0: [1, 0.92, 0.7, 1], Color1: [1, 0.7, 0.3, 1], Color2: [1, 0.4, 0.12, 0.9], Color3: [0.7, 0.15, 0.05, 0], CollideDepth: true, Bounce: 0.35, Friction: 0.3, CollisionRadius: 0.5, Reserve: 240 }),
    { id: 51, name: 'shells', position: [0, 0, 0], components: [{ type: 'SyntyShells', Tracer: 40, FireballBig: 41, FireballSmall: 42, SmokeBig: 43, SmokeSmall: 44, Dust: 45, Sparks: 46, Debris: 47, GunSmoke: 48, BarrelWisp: 49, Splash: 50, MuzzleFlash: 52, DustSmall: 53, Flames: 54, BurnSmoke: 55,
      BulletFlash: 57, BulletDust: 58, BulletSparks: 59, Casing: 38 }] },
  ];
}
// The riders (Code/SyntyRider.gs): a Palm City character in every craft's seat, posed from the pack's seated clip with the hands
// on the grips and the feet on the pedals: the seat (hips) and the feet in the hull's frame, the hands in a control part's frame
// (model metres), per craft. Craft as SyntyVehiclePart; the bodies cycle through the pack's characters.
const riderBodies = ['surfer_male_01', 'city_male_01', 'rich_female_01', 'goon_01', 'detective_male_01', 'surfer_female_01', 'salesman_01', 'gang_female_01', 'seacaptain_male_01', 'rich_male_01', 'city_female_01', 'surfer_male_02', 'surfer_female_02'];
const riderPoses = {
  'SyntyVehicle:1': { Seat: [0, 0.57, -0.32], HandsPart: 4, HandL: [0.45, 0.2, 0], HandR: [-0.45, 0.2, 0], FootL: [0.32, 0.28, 0.12], FootR: [-0.32, 0.28, 0.12], Lean: 10 },
  'SyntyVehicle:2': { Seat: [0.375, 0.32, 0.13], HandsPart: 4, HandL: [0.19, 0.06, 0.04], HandR: [-0.19, 0.06, 0.04], FootL: [0.5, 0.24, 0.75], FootR: [0.25, 0.24, 0.75], Lean: -4 },
  'SyntyVehicle:5': { Seat: [0.4, 0.47, 0.03], HandsPart: 4, HandL: [0.19, 0.06, 0.04], HandR: [-0.19, 0.06, 0.04], FootL: [0.53, 0.3, 0.68], FootR: [0.27, 0.3, 0.68], Lean: -3 },
  'SyntyVehicle:6': { Seat: [0.32, 0.7, -0.02], HandsPart: 4, HandL: [0.22, 0.06, 0.04], HandR: [-0.22, 0.06, 0.04], FootL: [0.45, 0.35, 0.5], FootR: [0.19, 0.35, 0.5], Lean: -2 },
  'SyntyVehicle:7': { Seat: [0.38, 0.6, 0.08], HandsPart: 4, HandL: [0.19, 0.06, 0.04], HandR: [-0.19, 0.06, 0.04], FootL: [0.51, 0.4, 0.65], FootR: [0.25, 0.4, 0.65], Lean: -3 },
  'SyntyVehicle:8': { Seat: [0.52, 1.0, 0.78], HandsPart: 4, HandL: [0.22, 0.06, 0.04], HandR: [-0.22, 0.06, 0.04], FootL: [0.65, 0.55, 1.3], FootR: [0.39, 0.55, 1.3], Lean: -3 },
  'SyntyVehicle:9': { Seat: [0.5, 1.85, 2.2], Stand: true, HandsPart: -1, HandL: [0.85, 2.62, 2.55], HandR: [0.15, 2.62, 2.55], FootL: [0.62, 0.9, 2.2], FootR: [0.38, 0.9, 2.2], Lean: 5 },
  'SyntyTank:10': { Seat: [-0.6, 1.22, -0.15], SeatPart: 10, Stand: true, HandsPart: 10, HandL: [-0.3, 1.36, 0.15], HandR: [-0.9, 1.36, 0.15], FootL: [-0.48, 0.3, -0.15], FootR: [-0.72, 0.3, -0.15], Lean: 6 },
  'SyntyBike:6': { Seat: [0, 0.75, -0.45], HandsPart: 4, HandL: [0.42, 0.05, 0.05], HandR: [-0.42, 0.05, 0.05], FootL: [0.26, 0.35, -0.15], FootR: [-0.26, 0.35, -0.15], Lean: 22 },
  'SyntyBike:7': { Seat: [0, 0.86, -0.3], HandsPart: 4, HandL: [0.35, 0.15, 0.05], HandR: [-0.35, 0.15, 0.05], FeetPart: 7, Lean: 24 },
  'SyntyJetSki:2': { Seat: [0, 0.75, -0.57], HandsPart: 4, HandL: [0.4, 0.25, 0], HandR: [-0.4, 0.25, 0], FootL: [0.3, 0.35, -0.3], FootR: [-0.3, 0.35, -0.3], Lean: 15 },
  'SyntyBoat:3': { Seat: [0, 0.5, -0.1], HandsPart: 4, HandL: [0.2, 0.08, 0.02], HandR: [-0.2, 0.08, 0.02], FootL: [0.15, 0.05, 0.35], FootR: [-0.15, 0.05, 0.35], Lean: 4 },
  'SyntyBoat:4': { Seat: [0.5, 0.95, -1.02], HandsPart: 4, HandL: [0.2, 0.08, 0.02], HandR: [-0.2, 0.08, 0.02], FootL: [0.62, 0.5, -0.5], FootR: [0.38, 0.5, -0.5], Lean: 0 },
  'SyntyBoat:5': { Seat: [0, 5.85, 0.6], Stand: true, HandsPart: 4, HandL: [0.3, 0.1, 0.02], HandR: [-0.3, 0.1, 0.02], FootL: [0.15, 4.9, 0.6], FootR: [-0.15, 4.9, 0.6], Lean: 4 },
  'SyntyHeli:7': { Seat: [-0.45, 1.03, 1.93], HandsPart: 4, HandL: [0.8, 0.55, 0], HandR: [0, 0.6, 0], FootL: [-0.3, 0.6, 2.55], FootR: [-0.6, 0.6, 2.55], Lean: 2 },
  'SyntyJet:11': { Seat: [0, 0.35, 4.6], HandsPart: 4, HandL: [0.3, 0.25, -0.1], HandR: [0, 0.5, 0], FootL: [0.15, -0.3, 6.0], FootR: [-0.15, -0.3, 6.0], Lean: 0 },
  'SyntyPlane:8': { Seat: [0.32, 1.5, 0.63], HandsPart: 4, HandL: [0.18, 0, 0], HandR: [-0.18, 0, 0], FootL: [0.47, 1.05, 1.25], FootR: [0.17, 1.05, 1.25], Lean: 0 },
};
const craftOf = { SyntyVehicle: 0, SyntyJetSki: 1, SyntyBoat: 2, SyntyBike: 3, SyntyHeli: 4, SyntyPlane: 5, SyntyTank: 6, SyntyJet: 7 };
function addRiders(sc, firstId) {
  let id = firstId, slot = 0;
  const manifest = path.join(root, 'models/synty-chr/palmcity.json');
  if (!fs.existsSync(manifest)) return;
  const synty = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  for (const e of [...sc.entities]) {
    const craft = (e.components || []).find(c => craftOf[c.type] !== undefined && e.body);
    if (!craft) continue;
    const pose = riderPoses[craft.type + ':' + craft.Id];
    if (!pose) throw new Error('no rider pose for ' + craft.type + ' ' + craft.Id);
    const body = riderBodies[slot % riderBodies.length];
    if (!sc.meshes.some(m => m.name === 'chr_' + body)) sc.meshes.push({ name: 'chr_' + body, gltf: 'models/synty-chr/' + synty.glb, node: body });
    sc.entities.push({ id: id++, name: 'rider of ' + e.name, mesh: 'chr_' + body, position: e.position.slice(), castShadows: true,
      components: [Object.assign({ type: 'SyntyRider', Vehicle: craft.Id, Craft: craftOf[craft.type], Slot: slot++ }, pose)] });
  }
}
// Soot (Code/SyntyVehicleSoot.gs) on every opaque piece of every craft, not on a wreck or the glass (a surface shader would make
// the glass opaque; the pieces of one asset share their component array, so the piece gets its own copy)
function addSoot(sc) {
  for (const e of sc.entities) {
    const part = (e.components || []).find(c => c.type === 'SyntyVehiclePart');
    if (!part || part.Part === 12 || e.material === 'cut_glass') continue;
    e.components = [...e.components, { type: 'SyntyVehicleSoot', Vehicle: part.Vehicle, Craft: part.Craft || 0 }];
  }
}
let nextId = 100, ground = height;   // ground(x, z): the sand's height on the beach, the floor in the alley
// The walker's gun (Code/SyntyGun.gs), the weapons it is drawn as (Code/SyntyGunModel.gs: Turn lays a mesh's barrel along the
// view, Offset puts its grip at the hold point) and the HUD (Code/SyntyHud.gsx).
// (on the view model's muzzle bone: how far from it, and how big the pack's suppressor, made for rifles, is on a pistol)
const SUPPRESSOR_AT = [0, 0, 0], SUPPRESSOR_SIZE = 0.7;
const gunFit = { pistol: { Turn: [0, 180, 0], Offset: [0, 0, 0] }, rifle: { Turn: [0, 180, 0], Offset: [0, 0, 0] } };
function addGun(sc) {
  sc.entities.push({ id: 20, name: 'gun', position: [0, 0, 0], components: [{ type: 'SyntyGun' }] });
  sc.entities.push({ id: 21, name: 'hud', position: [0, 0, 0], components: [{ type: 'SyntyHud' }] });
  sc.entities.push({ id: 19992, name: 'subtitles', position: [0, 0, 0], components: [{ type: 'SyntySubtitles' }] });   // what is being said (Code/SyntySubtitles.gsx)
  const people = path.join(root, 'models/synty-chr/sidekick.json'), bodies = fs.existsSync(people) ? JSON.parse(fs.readFileSync(people, 'utf8')).bodies.filter(b => !b.placed) : [];
  sc.entities.push({ id: 28, name: 'voices', position: [0, 0, 0], components: [{ type: 'SyntyVoices', Bodies: bodies.length, FeminineBodies: bodies.reduce((mask, b, k) => mask | (b.feminine ? 1 << k : 0), 0) }] });   // what the people say (Code/SyntyVoices.gs; the lines are tools/make-voices.mjs)
  sc.entities.push({ id: 19990, name: 'steps', position: [0, 0, 0], components: [{ type: 'SyntySteps' }] });   // footsteps (Code/SyntySteps.gs; the sounds are tools/make-sounds.mjs)
  sc.entities.push({ id: 29, name: 'nav', position: [0, 0, 0], components: [{ type: 'SyntyNav' }] });   // where the story's people can go (Code/SyntyNav.gs)
  sc.entities.push({ id: 39, name: 'vitals', position: [0, 0, 0], components: [{ type: 'SyntyVitals' }] });   // the walker's health, stamina, water and food (Code/SyntyVitals.gs)
  for (let p = 0; p < 8; p++) sc.entities.push({ id: 30 + p, name: 'pile', mesh: useMesh(sc, catalog.pile.parts[0]), castShadows: true, position: [0, -5, 0], components: [{ type: 'SyntyPile', Index: p }] });
  let id = 22;
  // the view models (arms holding the weapon, with clips): models/viewmodel/*.glb, built by tools/sbox-cloud from
  // s&box's first-person rigs. They are downloaded assets and are not in the repository: where they are missing the
  // weapons are drawn as the pack's bare models (below).
  id = 26;
  for (const [key, weapon, o] of [['vm_pistol', 4, { ReloadClip: 2, ReloadEmptyClip: 2.03, DeployClip: 1.5 }], ['vm_rifle', 5, { ReloadClip: 2.33, ReloadEmptyClip: 3, DeployClip: 1.17, FireHold: 0.14 }]]) {
    if (!fs.existsSync(path.join(root, 'models/viewmodel', key + '.glb'))) continue;
    if (!sc.meshes.some(m => m.name === key)) sc.meshes.push({ name: key, gltf: 'models/viewmodel/' + key + '.glb' });
    sc.entities.push({ id: id++, name: 'view model', mesh: key, castShadows: false, position: [0, -50, 0], animation: { clip: 'idle', speed: 1, loop: true }, components: [Object.assign({ type: 'SyntyViewModel', Weapon: weapon }, o)] });
  }
  id = 22;
  // the pack's pistol is three models about one origin: the frame, the slide and the magazine
  for (const [key, weapon, piece] of [['pistol', 4, 0], ['pistol_slide', 4, 2], ['pistol_mag', 4, 1], ['rifle', 5, 0]]) for (const part of catalog[key].parts)
    sc.entities.push({ id: id++, name: key, mesh: useMesh(sc, part), castShadows: false, position: [0, -5, 0], components: [Object.assign({ type: 'SyntyGunModel', Weapon: weapon, Part: piece }, gunFit[weapon === 4 ? 'pistol' : 'rifle'])] });
  // the suppressor on the pistol's muzzle (the inventory's muzzle slot: SyntyInventory.Silenced)
  for (const part of catalog.item_silencer.parts)
    sc.entities.push({ id: id++, name: 'pistol_suppressor', mesh: useMesh(sc, part), castShadows: false, position: [0, -5, 0], scale: [SUPPRESSOR_SIZE, SUPPRESSOR_SIZE, SUPPRESSOR_SIZE], components: [{ type: 'SyntyGunModel', Weapon: 4, Part: 3, Turn: [0, 180, 0], Offset: SUPPRESSOR_AT }] });
}
// A crate that can be searched (Code/SyntyStash.gs): its container's index in the inventory and what it is filled with
// (0 ammunition, 1 weapons, 2 supplies, 3 a bit of everything).
function stash(x, z, yaw, index, loot) {
  const key = ['stash_ammo', 'stash_weapons', 'stash_supplies', 'stash_mixed'][loot];
  place(key, x, z, yaw, { name: 'stash', body: staticBox(key), components: [{ type: 'SyntyStash', Index: index, Loot: loot }] });
}
function place(key, x, z, yaw = 0, o = {}) {
  const a = catalog[key]; if (!a) throw new Error('no asset ' + key);
  const y = o.y ?? ground(x, z) + (o.lift ?? 0);
  for (const part of a.parts) {
    if (part.cut && o.body) continue;   // a physics body's entity keeps its opaque part only (its mesh is hidden; the drawn parts carry the cut-outs)
    useMesh(scene, part);
    const e = { id: nextId++, name: o.name || key, mesh: path.basename(part.glb, '.glb'), position: [+x.toFixed(3), +y.toFixed(3), +z.toFixed(3)], rotation: quat(yaw, o.pitch, o.roll), castShadows: o.shadows ?? true };
    if (o.scale) e.scale = Array.isArray(o.scale) ? o.scale : [o.scale, o.scale, o.scale];
    if (part.cut) e.material = 'cut_' + part.cut; else if (o.material) e.material = o.material;
    if (o.body) e.body = o.body;   // a physics body (the engine's dynamic bodies: a sphere or box from the catalog bounds)
    // a ridden craft's body carries category bit 14: the shells' blasts push it through its own handle (Code/SyntyShells.gs)
    if (o.body && (o.components || []).some(c => /^Synty(Vehicle|Bike|Tank|Boat|JetSki|Heli|Plane)$/.test(c.type))) e.body = Object.assign({}, o.body, { category: (o.body.category ?? 1) | 16384 });
    if (o.components) e.components = o.components;   // components on the entity: a vehicle on its body, a vehicle part on every piece of a drawn hull (the glass too)
    scene.entities.push(e);
  }
}
// A dynamic body for a prop: a sphere (radius = half the largest extent) or a box of the catalog bounds; mass in kg.
function dynamic(key, mass, shape = 'box') {
  const a = catalog[key]; const size = a.max.map((v, i) => v - a.min[i]);
  // damping: the sand slopes to the sea and a sphere has no rolling resistance, so without it the ball rolls off into
  // the water on its own; the ring and the cooler get a little so they settle
  return shape === 'sphere' ? { type: 'dynamic', shape: 'sphere', radius: +(Math.max(...size) / 2).toFixed(3), mass, friction: 0.5, restitution: 0.4, linear_damping: 1, angular_damping: 4 }
    : { type: 'dynamic', shape: 'box', size: size.map(v => +v.toFixed(3)), mass, friction: 0.6, restitution: 0.15, linear_damping: 0.2, angular_damping: 0.5 };
}
// A static box for a parked prop (a car at the kerb): the catalog's bounds, so the ridden vehicles stop at it instead of
// driving through (and the chase camera never ends up inside it).
function staticBox(key) {
  const a = catalog[key]; const size = a.max.map((v, i) => +(v - a.min[i]).toFixed(3)), center = a.max.map((v, i) => +((v + a.min[i]) / 2).toFixed(3));
  return { type: 'static', shape: 'box', size, center, friction: 0.6, restitution: 0.1 };
}
// The layout follows Synty's Palm City screenshot from the walker's start (-3.5, 0) looking along +x: the lifeguard
// tower close on the left, the sun beds and the stereo at its feet, the fence with the surfboards under the tower,
// the quad behind the fence, the palms along the water's edge on the right, the sand spit and the yacht in the bay.
// The lifeguard tower: a 2 x 3 pier deck (x along the view, z across it) on braced post pairs, the pink hut on its
// back left, yellow slat railings along the front and the sides, a stair run down the right side toward the walker.
const T = [6, -9], deck = 2.35;   // the deck's front-left corner (the walker's side, the far-left edge), its floor height
for (const dz of [0.45, 3.75, 7.05]) place('tower_pillar', T[0] + 2.5, T[1] + dz, 0, { y: deck + 0.1 - 4.57 });   // the side frames
place('tower_pillar', T[0] + 0.45, T[1] + 2.5, 90, { y: deck + 0.1 - 4.57 });                                        // the front frame with its brace
for (let i = 0; i < 2; i++) for (let j = 0; j < 3; j++) place('tower_floor', T[0] + i * 2.5, T[1] + j * 2.5, 0, { y: deck });
// the hut's hatch is its local -x face: yaw 0 turns it to the walker; stretched across (z) so it reads as a cabin, not a kiosk
place('hut', T[0] + 1.3, T[1] + 0.5, 0, { y: deck + 0.19, scale: [0.9, 0.95, 1.15] });
for (let j = 1; j <= 3; j++) place('tower_rail', T[0], T[1] + j * 2.5, 90, { y: deck + 0.2 });                // the front (the walker's side)
for (const dz of [0, 2.5, 5, 7.5]) place('tower_post', T[0], T[1] + dz, 0, { y: deck + 0.2 });
for (let i = 0; i < 2; i++) place('tower_rail', T[0] + i * 2.5, T[1], 0, { y: deck + 0.2 });                  // the left side
place('tower_rail', T[0], T[1] + 7.5, 0, { y: deck + 0.2 });                                                   // the right side, up to the stairs
for (const dx of [2.5, 5]) place('tower_post', T[0] + dx, T[1], 0, { y: deck + 0.2 });
for (const dx of [2.5, 5]) place('tower_post', T[0] + dx, T[1] + 7.5, 0, { y: deck + 0.2 });
// the stairs: a half flight at the top, a full flight to the sand, outside the deck's right edge, rails on both sides
const stairTop = T[0] + 4.3, stairZ = T[1] + 7.5;
place('tower_stairs_half', stairTop - 1.52, stairZ, 0, { y: deck - 0.81 });
place('tower_stairs', stairTop - 1.52 - 2.76, stairZ, 0, { y: deck - 2.31 });
for (const side of [0, 2.47]) { place('tower_stair_rail_half', stairTop - 1.52, stairZ + side, 0, { y: deck - 0.81 }); place('tower_stair_rail', stairTop - 1.52 - 2.76, stairZ + side, 0, { y: deck - 2.31 }); }
// the foreground: the stereo on the sand, the two sun beds (foot to the sea), the ring at the near bed's foot, the
// cooler with the cocktail at its head
place('stereo', -0.6, -2.3, 112, { scale: 0.7 });
place('deck_chair', -0.2, -0.5, 162, { name: 'sun bed (near)' });
place('deck_chair', 1.0, 0.3, 162, { name: 'sun bed (far)' });
place('ring', -0.55, -0.35, 15, { pitch: 70, scale: 0.65, lift: 0.35, body: dynamic('ring', 0.6) });
place('cooler', 0.2, -2.9, 20, { body: dynamic('cooler', 6) });
place('beach_ball', 4.6, -2.4, 0, { lift: 0.27, body: dynamic('beach_ball', 0.3, 'sphere') });   // a ball to kick, carry (E) and float: on the flat sand behind the fence (the edge's slope rolls it into the sea)
place('cocktail', 0.2, -2.9, 0, { lift: 0.59 });
place('cocktail_2', 1.6, -1.3, 0, { lift: 0.0 });
// the fence: yellow slats running diagonally from the near left (beside the sun beds' heads) to the tower's right front
// corner, as the screenshot has it, then a second run past the stairs' foot toward the quad; the surfboards lean on
// the first run's near end. A panel extends 2.5 m along (cos yaw, 0, -sin yaw) from its pivot.
const F0 = [1.6, -6.9], fenceYaw = -56, fd = [Math.cos(fenceYaw * Math.PI / 180), -Math.sin(fenceYaw * Math.PI / 180)];
const fenceAt = s => [F0[0] + s * fd[0], F0[1] + s * fd[1]];
for (const s of [0, 2.5, 5]) { const [x, z] = fenceAt(s); place('fence', x, z, fenceYaw, { name: 'fence' }); }
for (const s of [0, 2.5, 5, 7.5]) { const [x, z] = fenceAt(s); place('fence_post', x, z, fenceYaw, { name: 'fence post' }); }
for (const z of [1.3, 3.8]) place('fence', T[0] - 0.4, z, -90, { name: 'fence' });
for (const z of [1.3, 3.8, 6.3]) place('fence_post', T[0] - 0.4, z, 0, { name: 'fence post' });
for (const [i, s] of [1.0, 1.9, 2.8].entries()) {
  const [x, z] = fenceAt(s), board = ['surfboard_2', 'surfboard_1', 'surfboard_3'][i];
  place(board, x - 0.45 * fd[1], z + 0.45 * fd[0], fenceYaw + 180, { pitch: -72, lift: 0.35, scale: i ? 1.0 : 0.85 });   // leaning back onto the slats
}
// the quad behind the fence, nose to the tower; the plants; the palms along the water's edge and behind the tower
// the quad: a dynamic box (the hull between the tyres, its centre the mass centre: low, 0.5 m up) driven by Code/SyntyVehicle.gs on
// four raycast wheels; V next to it rides it (the model's wheels: centres 0.44 m up, radius 0.44, track 0.89, wheelbase 1.4)
place('quad', 6.9, 3.0, 200, {
  body: { type: 'dynamic', shape: 'box', size: [1.1, 0.6, 2.2], center: [0, 0.5, 0], mass: 320, friction: 0.6, restitution: 0.1, linear_damping: 0, angular_damping: 0.3 },
  components: [{ type: 'SyntyVehicle', Id: 1, MaxHealth: 70, BurnAt: [0, 0.6, 0.3], Wreck: false }],
});
// its drawn hull, wheels and handlebars: their own entities, moved every frame by Code/SyntyVehiclePart.gs from the one pose
// the vehicle snapshots in its tick (the body entity's own mesh stays hidden: drawn from the physics export it shook against them)
place('quad', 6.9, 3.0, 200, { name: 'quad hull', components: [{ type: 'SyntyVehiclePart', Part: 5, Vehicle: 1 }] });
for (const [i, w] of ['front left', 'front right', 'rear left', 'rear right'].entries())
  place('quad_wheel', 6.9, 3.0, 200, { lift: 0.3, name: 'quad wheel ' + w, components: [{ type: 'SyntyVehiclePart', Part: i, Vehicle: 1 }] });
place('quad_bars', 6.9, 3.0, 200, { lift: 0.85, name: 'quad handlebars', components: [{ type: 'SyntyVehiclePart', Part: 4, Vehicle: 1 }] });
// the bicycle (the pack's e-bike) on the sand just behind the start (Code/SyntyBike.gs sized to a bicycle, Id 7): silent, 9 m/s,
// the pedals turning with the rear wheel, a small lamp on L; V rides it
{
  place('bicycle', -6, -3, 90, { lift: 0, body: { type: 'dynamic', shape: 'box', size: [0.3, 0.45, 1.6], center: [0, 0.65, -0.18], mass: 95, friction: 0.6, restitution: 0.05, linear_damping: 0, angular_damping: 0.2 }, components: [{ type: 'SyntyBike', Id: 7, MaxHealth: 30, BurnAt: [0, 0.5, -0.2], BodyCenter: [0, 0.65, -0.18], FrontAxle: 0.58, RearAxle: 0.705, HubHeight: 0.39, WheelRadius: 0.39, HeadPivot: [0, 0.95, 0.4], HeadAxis: [0, 0.94, -0.34],
    Travel: 0.12, RestFraction: 0.45, Stiffness: 0.9, Damping: 0.6, Grip: 1.0, PeakSlip: 0.12, PeakAngle: 0.14, WheelInertia: 0.15,
    DriveTorque: 60, TopSpeed: 9, ReverseSpeed: 1, BrakeTorque: 70, RearBrakeTorque: 90, AirDrag: 0.45,
    MaxSteer: 40, HighSpeedSteer: 1.5, SteerFade: 4, SteerRate: 140, MaxLean: 23, LeanRate: 1600, LeanDamping: 120, YawDamping: 10,
    MountRange: 2, ChaseDistance: 3.5, ChaseHeight: 1.5, ChasePeriod: 0.35, SeatEye: [0, 1.38, -0.25], SeatLean: 0.9, EngineSound: -1, StartSound: -1, Voice: 28,
    CrankAt: [0, 0.325, -0.15], CrankRadius: 0.2, CrankRatio: 0.45,
    HeadlightAt: [0, 0.95, 0.6], HeadlightTilt: 8, HeadIntensity: 3, HeadRange: 12, HeadCone: 0.8, TailAt: [0, 0.85, -1.0], TailIntensity: 0.8, BrakeIntensity: 2, IndicatorAt: [0, 0, 0], IndicatorIntensity: 0 }] });
  place('bicycle', -6, -3, 90, { lift: 0, name: 'bicycle frame', components: [{ type: 'SyntyVehiclePart', Part: 5, Vehicle: 7, Craft: 3 }] });
  place('bicycle_wheel_front', -6, -3, 90, { lift: 0.40, name: 'bicycle front wheel', components: [{ type: 'SyntyVehiclePart', Part: 0, Vehicle: 7, Craft: 3 }] });
  place('bicycle_wheel_rear', -6, -3, 90, { lift: 0.375, name: 'bicycle rear wheel', components: [{ type: 'SyntyVehiclePart', Part: 1, Vehicle: 7, Craft: 3 }] });
  place('bicycle_bars', -6, -3, 90, { lift: 0.95, name: 'bicycle fork', components: [{ type: 'SyntyVehiclePart', Part: 4, Vehicle: 7, Craft: 3 }] });
  place('bicycle_crank', -6, -3, 90, { lift: 0.325, name: 'bicycle crank', components: [{ type: 'SyntyVehiclePart', Part: 6, Vehicle: 7, Craft: 3 }] });
  for (const part of [7, 8]) place('bicycle_pedal', -6, -3, 90, { lift: 0.325, name: 'bicycle pedal', components: [{ type: 'SyntyVehiclePart', Part: part, Vehicle: 7, Craft: 3 }] });
}
// the motorbike beside the quad (Code/SyntyBike.gs, Id 6): its box is the frame above the wheels (its bottom half a metre up), not the
// whole height, so its lower corner clears the ground at full lean (a box reaching down to the wheels dug in at 28 degrees and flipped it): a narrow dynamic box on two raycast wheels, leaned into its turns
// by a righting torque; V rides it; its body, wheels and bars drawn as parts (Craft 3) like the quad's
place('bike', 3.6, 1.4, 200, { body: { type: 'dynamic', shape: 'box', size: [0.4, 0.5, 2.6], center: [0, 0.75, 0], mass: 220, friction: 0.6, restitution: 0.05, linear_damping: 0, angular_damping: 0.2 }, components: [{ type: 'SyntyBike', Id: 6, MaxHealth: 50, BurnAt: [0, 0.6, 0.1], BodyCenter: [0, 0.75, 0] }] });
place('bike', 3.6, 1.4, 200, { name: 'bike body', components: [{ type: 'SyntyVehiclePart', Part: 5, Vehicle: 6, Craft: 3 }] });
place('bike_wheel_front', 3.6, 1.4, 200, { lift: 0.4, name: 'bike front wheel', components: [{ type: 'SyntyVehiclePart', Part: 0, Vehicle: 6, Craft: 3 }] });
place('bike_wheel_rear', 3.6, 1.4, 200, { lift: 0.395, name: 'bike rear wheel', components: [{ type: 'SyntyVehiclePart', Part: 1, Vehicle: 6, Craft: 3 }] });
place('bike_bars', 3.6, 1.4, 200, { lift: 1.0, name: 'bike handlebars', components: [{ type: 'SyntyVehiclePart', Part: 4, Vehicle: 6, Craft: 3 }] });
// the main battle tank beyond the APC at the far west end, nose along the beach (Code/SyntyTank.gs, Id 10): 55 t on fourteen
// bogies, skid steered by its two tracks, the turret following the camera and the cannon on the left mouse button
{
  place('tank', -62, -1, 90, { lift: 0, body: { type: 'dynamic', shape: 'box', size: [3.6, 1.5, 7.8], center: [0, 1.0, 0], mass: 55000, friction: 0.7, restitution: 0.02, linear_damping: 0, angular_damping: 0.5 }, components: [{ type: 'SyntyTank', Id: 10, MaxHealth: 1000, BurnAt: [0, 1.8, -1.8], Wreck: true }] });
  place('tank', -62, -1, 90, { lift: 0, name: 'tank hull', components: [{ type: 'SyntyVehiclePart', Part: 5, Vehicle: 10, Craft: 6 }] });
  for (let i = 0; i < 14; i++) place('tank_wheel', -62, -1, 90, { lift: 0.42, name: 'tank road wheel', components: [{ type: 'SyntyVehiclePart', Part: 20 + i, Vehicle: 10, Craft: 6 }] });
  for (const [part, name] of [[34, 'idler'], [35, 'idler'], [36, 'sprocket'], [37, 'sprocket']])
    place(part < 36 ? 'tank_idler' : 'tank_sprocket', -62, -1, 90, { lift: 0.85, name: 'tank ' + name, components: [{ type: 'SyntyVehiclePart', Part: part, Vehicle: 10, Craft: 6 }] });
  place('tank_turret', -62, -1, 90, { lift: 1.37, name: 'tank turret', components: [{ type: 'SyntyVehiclePart', Part: 10, Vehicle: 10, Craft: 6 }] });
  place('tank_gun', -62, -1, 90, { lift: 1.93, name: 'tank gun', components: [{ type: 'SyntyVehiclePart', Part: 11, Vehicle: 10, Craft: 6 }] });
  place('tank_wreck', -62, -1, 90, { lift: 0, name: 'tank wreck', components: [{ type: 'SyntyVehiclePart', Part: 12, Vehicle: 10, Craft: 6 }] });
}
// the heavy APC on the sand at the far west end, nose along the beach (Code/SyntyVehicle.gs with its turret, Id 9): 12 t on
// eight wheels, four of them the suspension's, a turret that follows the camera and a cannon the left mouse button fires
{
  place('apc', -46, -12, 90, { lift: 0, body: { type: 'dynamic', shape: 'box', size: [2.9, 1.6, 7.4], center: [0, 1.17, 0], mass: 12000, friction: 0.7, restitution: 0.02, linear_damping: 0, angular_damping: 0.6 }, components: [{ type: 'SyntyVehicle', Id: 9, MaxHealth: 450, BurnAt: [0, 2.0, 2.2], Wreck: true, BodyCenter: [0, 1.17, 0], TrackHalf: 1.15, FrontAxle: 1.99, RearAxle: 1.94, InnerFrontAxle: 0.71, InnerRearAxle: 0.69, HubHeight: 0.58, WheelRadius: 0.59,
    Travel: 0.3, RestFraction: 0.45, Stiffness: 1.2, Damping: 0.7, AntiRoll: 0.8, Grip: 1.0, DriveTorque: 14000, FrontDrive: 0.5, TopSpeed: 22, ReverseSpeed: 5,
    BrakeTorque: 12000, HandbrakeTorque: 20000, AirDrag: 3, MaxSteer: 28, HighSpeedSteer: 8, SteerRate: 70, WheelInertia: 8,
    MountRange: 4, ChaseDistance: 10, ChaseHeight: 3.5, ChasePeriod: 0.5, SeatEye: [0.5, 2.75, 2.2], SeatLean: 0.3, EnginePitch: 1.0, EngineSound: 6, StartSound: -1, Voice: 8,
    BarsPivot: [0, 0, 0], BarsAxis: [0, 1, 0], BarsRatio: 0,
    Turret: true, TurretPivot: [0, 2.25, -0.94], GunPivot: [-0.09, 2.64, -0.14], MuzzleLength: 2.2, TurretRate: 60, GunRate: 40, GunMin: -8, GunMax: 25, FireInterval: 0.2, RecoilImpulse: 1500,
    HeadlightAt: [1.0, 1.3, 3.6], HeadlightTilt: 6, HeadIntensity: 18, HeadRange: 34, HeadCone: 0.85,
    TailAt: [1.1, 1.4, -3.9], TailIntensity: 3, BrakeIntensity: 8, ReverseAt: [0.8, 1.4, -3.9], ReverseIntensity: 3,
    IndicatorFrontAt: [0, 0, 0], IndicatorRearAt: [0, 0, 0], IndicatorIntensity: 0 }] });
  place('apc', -46, -12, 90, { lift: 0, name: 'apc hull', components: [{ type: 'SyntyVehiclePart', Part: 5, Vehicle: 9 }] });
  for (const [i, w] of ['front left', 'front right', 'rear left', 'rear right', 'inner front left', 'inner front right', 'inner rear left', 'inner rear right'].entries())
    place('apc_wheel', -46, -12, 90, { lift: 0.58, name: 'apc wheel ' + w, components: [{ type: 'SyntyVehiclePart', Part: i < 4 ? i : i + 2, Vehicle: 9 }] });
  place('apc_turret', -46, -12, 90, { lift: 2.25, name: 'apc turret', components: [{ type: 'SyntyVehiclePart', Part: 10, Vehicle: 9 }] });
  place('apc_wreck', -46, -12, 90, { lift: 0, name: 'apc wreck', components: [{ type: 'SyntyVehiclePart', Part: 12, Vehicle: 9 }] });
  place('apc_gun', -46, -12, 90, { lift: 2.64, name: 'apc gun', components: [{ type: 'SyntyVehiclePart', Part: 11, Vehicle: 9 }] });
}
// the supercar on the sand between the bicycle and the golf cart, nose along the beach (Code/SyntyVehicle.gs sized to it, Id 2):
// 1.4 t, rear-wheel drive to 55 m/s on stiff springs, the full set of lights, its glass see-through; V drives it
{
  place('supercar_drive', -17, -1, 80, { lift: 0, body: { type: 'dynamic', shape: 'box', size: [2.5, 0.95, 5.5], center: [0, 0.7, 0.1], mass: 1400, friction: 0.6, restitution: 0.05, linear_damping: 0, angular_damping: 0.5 }, components: [{ type: 'SyntyVehicle', Id: 2, MaxHealth: 110, BurnAt: [0, 0.9, -1.2], Wreck: false, BodyCenter: [0, 0.7, 0.1], TrackHalf: 0.99, FrontAxle: 1.595, RearAxle: 1.62, HubHeight: 0.36, WheelRadius: 0.36, RearWheelRadius: 0.405,
    Travel: 0.12, RestFraction: 0.45, Stiffness: 1.7, Damping: 0.8, AntiRoll: 1.3, Grip: 1.35, DriveTorque: 2800, FrontDrive: 0, TopSpeed: 55, ReverseSpeed: 7,
    BrakeTorque: 3400, HandbrakeTorque: 5000, AirDrag: 0.45, MaxSteer: 30, HighSpeedSteer: 5, SteerRate: 150, WheelInertia: 1.3,
    MountRange: 3, ChaseDistance: 7.5, ChaseHeight: 2.3, ChasePeriod: 0.4, SeatEye: [0.375, 1.0, 0.25], SeatLean: 0.4, EnginePitch: 1.15, Voice: 14,
    BarsPivot: [0.375, 0.81, 0.69], BarsAxis: [0, 0.5, -0.87], BarsRatio: 6,
    HeadlightAt: [0.8, 0.72, 2.8], HeadlightTilt: 5, HeadIntensity: 18, HeadRange: 36, HeadCone: 0.85,
    TailAt: [0.85, 0.9, -2.6], TailIntensity: 3, BrakeIntensity: 8, ReverseAt: [0.6, 0.9, -2.6], ReverseIntensity: 5,
    IndicatorFrontAt: [1.05, 0.7, 2.7], IndicatorRearAt: [1.05, 0.9, -2.6], IndicatorIntensity: 3.5 }] });
  place('supercar_drive', -17, -1, 80, { lift: 0, name: 'supercar hull', components: [{ type: 'SyntyVehiclePart', Part: 5, Vehicle: 2 }] });
  for (const [i, w] of ['front left', 'front right', 'rear left', 'rear right'].entries())
    place(i < 2 ? 'supercar_wheel_f' : 'supercar_wheel_r', -17, -1, 80, { lift: i < 2 ? 0.36 : 0.405, name: 'supercar wheel ' + w, components: [{ type: 'SyntyVehiclePart', Part: i, Vehicle: 2 }] });
  place('supercar_steer', -17, -1, 80, { lift: 0.81, name: 'supercar steering wheel', components: [{ type: 'SyntyVehiclePart', Part: 4, Vehicle: 2 }] });
}
// the jet fighter parked at the east end of the sand's flat back strip, nose west down 190 m of beach (Code/SyntyJet.gs, Id 11):
// V by the left wing root, W the throttle, the mouse the stick, Space the brakes, the left button the cannon
{
  place('jet', 100, -25, -90, { lift: 2.06, body: { type: 'dynamic', shape: 'box', size: [3, 2.2, 15], center: [0, 0.4, -1.6], mass: 12000, friction: 0.5, restitution: 0.02, linear_damping: 0, angular_damping: 0.3 }, components: [{ type: 'SyntyJet', Id: 11, MaxHealth: 300, BurnAt: [0, 0.6, -5], Flame: 56 }] });
  place('jet', 100, -25, -90, { lift: 2.06, name: 'jet airframe', components: [{ type: 'SyntyVehiclePart', Part: 5, Vehicle: 11, Craft: 7 }] });
  for (const [key, part, oy, name] of [['jet_stick', 4, 0.21, 'stick'], ['jet_stab_l', 6, 0, 'left stabilator'], ['jet_stab_r', 7, 0, 'right stabilator'], ['jet_flap_l', 8, 0.33, 'left flaps'], ['jet_flap_r', 9, 0.33, 'right flaps'],
    ['jet_rudder_l', 14, 1.3, 'left rudder'], ['jet_rudder_r', 15, 1.3, 'right rudder'], ['jet_wheel_f', 20, -1.74, 'nose wheel'], ['jet_wheel_l', 21, -1.64, 'left wheel'], ['jet_wheel_r', 22, -1.64, 'right wheel'], ['jet_wreck', 12, 0, 'wreck']])
    place(key, 100, -25, -90, { lift: 2.06 + oy, name: 'jet ' + name, components: [{ type: 'SyntyVehiclePart', Part: part, Vehicle: 11, Craft: 7 }] });
}
// the pickup truck on the sand at the far west, nose along the beach (Code/SyntyVehicle.gs sized to a truck, Id 8): 2.2 t,
// four-wheel drive to 32 m/s, the full set of lights, the cab's glass see-through; V drives it
{
  place('pickup_drive', -32, -5, 80, { lift: 0, body: { type: 'dynamic', shape: 'box', size: [2.2, 1.2, 6.2], center: [0, 0.95, 0], mass: 2200, friction: 0.6, restitution: 0.05, linear_damping: 0, angular_damping: 0.5 }, components: [{ type: 'SyntyVehicle', Id: 8, MaxHealth: 160, BurnAt: [0, 1.2, 2.0], Wreck: false, BodyCenter: [0, 0.95, 0], TrackHalf: 1.02, FrontAxle: 2.36, RearAxle: 1.94, HubHeight: 0.515, WheelRadius: 0.515,
    Travel: 0.22, RestFraction: 0.45, Stiffness: 1.1, Damping: 0.65, AntiRoll: 0.7, Grip: 1.1, DriveTorque: 3200, FrontDrive: 0.4, TopSpeed: 32, ReverseSpeed: 6,
    BrakeTorque: 3500, HandbrakeTorque: 6000, AirDrag: 1.1, MaxSteer: 32, HighSpeedSteer: 8, SteerRate: 110, WheelInertia: 2.2,
    MountRange: 3.2, ChaseDistance: 8.5, ChaseHeight: 3, ChasePeriod: 0.45, SeatEye: [0.52, 1.75, 0.9], SeatLean: 0.4, EnginePitch: 0.6, EngineSound: 0, StartSound: 1, Voice: 10,
    BarsPivot: [0.525, 1.35, 1.225], BarsAxis: [0, 0.5, -0.87], BarsRatio: 6,
    HeadlightAt: [0.85, 1.0, 3.4], HeadlightTilt: 6, HeadIntensity: 20, HeadRange: 36, HeadCone: 0.85,
    TailAt: [0.95, 1.05, -3.4], TailIntensity: 3, BrakeIntensity: 8, ReverseAt: [0.7, 1.05, -3.4], ReverseIntensity: 5,
    IndicatorFrontAt: [1.05, 0.95, 3.3], IndicatorRearAt: [1.05, 1.05, -3.4], IndicatorIntensity: 3.5 }] });
  place('pickup_drive', -32, -5, 80, { lift: 0, name: 'pickup hull', components: [{ type: 'SyntyVehiclePart', Part: 5, Vehicle: 8 }] });
  place('pickup_glass', -32, -5, 80, { lift: 0, name: 'pickup hull', material: 'cut_glass', components: [{ type: 'SyntyVehiclePart', Part: 5, Vehicle: 8 }] });   // the cab's glass is a plain painted node in the pack: cut out and given the glass
  for (const [i, w] of ['front left', 'front right', 'rear left', 'rear right'].entries())
    place('pickup_wheel', -32, -5, 80, { lift: 0.515, name: 'pickup wheel ' + w, components: [{ type: 'SyntyVehiclePart', Part: i, Vehicle: 8 }] });
  place('pickup_steer', -32, -5, 80, { lift: 1.35, name: 'pickup steering wheel', components: [{ type: 'SyntyVehiclePart', Part: 4, Vehicle: 8 }] });
}
// the dune buggy on the sand further west, nosed toward the dunes (Code/SyntyVehicle.gs sized to a buggy, Id 7): long-travel
// suspension, 900 N m at the rear to 25 m/s, the quad's note pitched down; headlights, tail, brake and reverse lights on L
{
  place('buggy', -22, -14, 60, { lift: 0, body: { type: 'dynamic', shape: 'box', size: [1.5, 0.9, 3.4], center: [0, 0.75, 0], mass: 700, friction: 0.6, restitution: 0.05, linear_damping: 0, angular_damping: 0.4 }, components: [{ type: 'SyntyVehicle', Id: 7, MaxHealth: 90, BurnAt: [0, 0.8, -0.9], Wreck: false, BodyCenter: [0, 0.75, 0], TrackHalf: 0.88, FrontAxle: 1.23, RearAxle: 1.195, HubHeight: 0.385, WheelRadius: 0.385,
    Travel: 0.25, RestFraction: 0.45, Stiffness: 0.9, Damping: 0.55, AntiRoll: 0.4, Grip: 1.2, DriveTorque: 900, FrontDrive: 0, TopSpeed: 25, ReverseSpeed: 5,
    BrakeTorque: 1200, HandbrakeTorque: 2500, AirDrag: 0.6, MaxSteer: 32, HighSpeedSteer: 10, SteerRate: 140, WheelInertia: 1.0,
    MountRange: 2.8, ChaseDistance: 6.5, ChaseHeight: 2.5, ChasePeriod: 0.4, SeatEye: [0.38, 1.35, 0.2], SeatLean: 0.4, EnginePitch: 0.85, EngineSound: 0, StartSound: 1, Voice: 12,
    BarsPivot: [0.375, 1.075, 0.565], BarsAxis: [0, 0.5, -0.87], BarsRatio: 5,
    HeadlightAt: [0.6, 0.95, 1.95], HeadlightTilt: 5, HeadIntensity: 14, HeadRange: 28, HeadCone: 0.85,
    TailAt: [0.7, 0.9, -1.95], TailIntensity: 2.5, BrakeIntensity: 6, ReverseAt: [0.4, 0.9, -1.95], ReverseIntensity: 3,
    IndicatorFrontAt: [0.85, 0.9, 1.9], IndicatorRearAt: [0.85, 0.9, -1.95], IndicatorIntensity: 0 }] });
  place('buggy', -22, -14, 60, { lift: 0, name: 'buggy hull', components: [{ type: 'SyntyVehiclePart', Part: 5, Vehicle: 7 }] });
  for (const [i, w] of ['front left', 'front right', 'rear left', 'rear right'].entries())
    place('buggy_wheel', -22, -14, 60, { lift: 0.385, name: 'buggy wheel ' + w, components: [{ type: 'SyntyVehiclePart', Part: i, Vehicle: 7 }] });
  place('buggy_steer', -22, -14, 60, { lift: 1.075, name: 'buggy steering wheel', components: [{ type: 'SyntyVehiclePart', Part: 4, Vehicle: 7 }] });
}
// the golf cart on the flat sand west of the start, nose along the beach (Code/SyntyVehicle.gs sized to a cart, Id 6): an
// electric cart, 8 m/s, a see-through windscreen, headlights and tail lights on L; V rides it
{
  place('cart', -12, -8, 90, { lift: 0, body: { type: 'dynamic', shape: 'box', size: [1.3, 0.9, 2.8], center: [0, 0.75, 0], mass: 450, friction: 0.6, restitution: 0.05, linear_damping: 0, angular_damping: 0.5 }, components: [{ type: 'SyntyVehicle', Id: 6, MaxHealth: 60, BurnAt: [0, 0.6, -0.8], Wreck: false, BodyCenter: [0, 0.75, 0], TrackHalf: 0.56, FrontAxle: 1.145, RearAxle: 0.95, HubHeight: 0.315, WheelRadius: 0.315,
    Travel: 0.12, RestFraction: 0.45, Stiffness: 1.0, Damping: 0.6, AntiRoll: 0.5, Grip: 1.0, DriveTorque: 260, FrontDrive: 0, TopSpeed: 8, ReverseSpeed: 3,
    BrakeTorque: 500, HandbrakeTorque: 800, AirDrag: 0.5, MaxSteer: 35, HighSpeedSteer: 20, SteerRate: 150, WheelInertia: 0.6,
    MountRange: 2.5, ChaseDistance: 5.5, ChaseHeight: 2.2, ChasePeriod: 0.4, SeatEye: [0.32, 1.45, 0.1], SeatLean: 0.3, EnginePitch: 1.2, EngineSound: 4, StartSound: -1, Voice: 16,
    BarsPivot: [0.315, 1.24, 0.2], BarsAxis: [0, 0.6, -0.8], BarsRatio: 4,
    HeadlightAt: [0.5, 0.72, 1.5], HeadlightTilt: 5, HeadIntensity: 8, HeadRange: 18, HeadCone: 0.85,
    TailAt: [0.5, 0.75, -1.5], TailIntensity: 1.5, BrakeIntensity: 4, ReverseAt: [0.3, 0.75, -1.5], ReverseIntensity: 0,
    IndicatorFrontAt: [0.6, 0.7, 1.4], IndicatorRearAt: [0.6, 0.75, -1.5], IndicatorIntensity: 0 }] });
  place('cart', -12, -8, 90, { lift: 0, name: 'golf cart hull', components: [{ type: 'SyntyVehiclePart', Part: 5, Vehicle: 6 }] });
  for (const [i, w] of ['front left', 'front right', 'rear left', 'rear right'].entries())
    place('cart_wheel', -12, -8, 90, { lift: 0.315, name: 'golf cart wheel ' + w, components: [{ type: 'SyntyVehiclePart', Part: i, Vehicle: 6 }] });
  place('cart_steer', -12, -8, 90, { lift: 1.24, name: 'golf cart steering wheel', components: [{ type: 'SyntyVehiclePart', Part: 4, Vehicle: 6 }] });
}
// the helicopter on the flat sand behind the tower (Code/SyntyHeli.gs, Id 7): the cabin a dynamic box, V flies it; its body,
// main rotor and tail rotor drawn as parts (Craft 4)
place('heli', 30, -14, 0, { body: { type: 'dynamic', shape: 'box', size: [2.4, 2.4, 7.0], center: [0, 1.25, -0.05], mass: 1600, friction: 0.8, restitution: 0.05, linear_damping: 0.05, angular_damping: 0.2 }, components: [{ type: 'SyntyHeli', Id: 7, MaxHealth: 250, BurnAt: [0, 2.2, 0] }] });
place('heli', 30, -14, 0, { name: 'heli body', components: [{ type: 'SyntyVehiclePart', Part: 5, Vehicle: 7, Craft: 4 }] });
place('heli_rotor', 30, -14, 0, { lift: 3.36, name: 'heli rotor', components: [{ type: 'SyntyVehiclePart', Part: 6, Vehicle: 7, Craft: 4 }] });
place('heli_tail', 30, -14, 0, { lift: 2.2, name: 'heli tail rotor', components: [{ type: 'SyntyVehiclePart', Part: 7, Vehicle: 7, Craft: 4 }] });
place('heli_stick_r', 30, -14, 0, { lift: 0.91, name: 'heli stick', components: [{ type: 'SyntyVehiclePart', Part: 4, Vehicle: 7, Craft: 4 }] });
place('heli_stick_l', 30, -14, 0, { lift: 0.91, name: 'heli stick', components: [{ type: 'SyntyVehiclePart', Part: 8, Vehicle: 7, Craft: 4 }] });
// the floatplane afloat off the start, nose along the bay (Code/SyntyPlane.gs, Id 8): a slab of a box about its floats, its
// collision category bit 15 set so the sea's generic buoyancy leaves it to its own floats; V flies it; its parts Craft 5
{
  const px = 0, pz = 16, pyaw = 270, pbody = { type: 'dynamic', shape: 'box', size: [3.8, 0.5, 7.8], center: [0, -0.21, 0.2], mass: 1100, friction: 0.6, restitution: 0.05, linear_damping: 0, angular_damping: 0.1, category: 32769, mask: 65535 };
  place('plane', px, pz, pyaw, { y: 0.23, body: pbody, components: [{ type: 'SyntyPlane', Id: 8, MaxHealth: 200, BurnAt: [0, 1.4, 2.6] }] });
  place('plane', px, pz, pyaw, { y: 0.23, name: 'plane body', components: [{ type: 'SyntyVehiclePart', Part: 5, Vehicle: 8, Craft: 5 }] });
  for (const [key, part, oy, name] of [['plane_prop', 6, 1.81, 'propeller'], ['plane_rudder', 7, 2.9, 'rudder'], ['plane_aileron_l', 8, 2.72, 'left aileron'], ['plane_aileron_r', 9, 2.72, 'right aileron'],
    ['plane_elevator_l', 11, 1.82, 'left elevator'], ['plane_elevator_r', 12, 1.82, 'right elevator'], ['plane_yoke_r', 4, 1.85, 'yoke'], ['plane_yoke_l', 10, 1.85, 'yoke']])
    place(key, px, pz, pyaw, { y: 0.23 + oy, name: 'plane ' + name, components: [{ type: 'SyntyVehiclePart', Part: part, Vehicle: 8, Craft: 5 }] });
}
// the jet ski: afloat in the shallows off the start, a dynamic box the sea's buoyancy carries, driven by Code/SyntyJetSki.gs
// (thrust at the stern along the steered nose, a keel, planing lift, a lean into turns); V next to it (wading or
// swimming) rides it; its drawn hull and handlebars are parts as the quad's are
{
  const jx = 16, jz = shore(16) + 4.5;   // 4.5 m out from the water's edge: the bed about half a metre down
  place('jetski', jx, jz, 8, {
    y: 0.15, name: 'jetski',
    body: { type: 'dynamic', shape: 'box', size: [1.3, 0.7, 3.3], center: [0, 0.45, 0], mass: 350, friction: 0.5, restitution: 0.1, linear_damping: 0, angular_damping: 1.5 },
    components: [{ type: 'SyntyJetSki', Id: 2, MaxHealth: 60, BurnAt: [0, 0.6, -0.6] }],
  });
  place('jetski', jx, jz, 8, { y: 0.15, name: 'jetski hull', components: [{ type: 'SyntyVehiclePart', Part: 5, Vehicle: 2, Craft: 1 }] });
  place('jetski_bars', jx, jz, 8, { y: 1.08, name: 'jetski handlebars', components: [{ type: 'SyntyVehiclePart', Part: 4, Vehicle: 2, Craft: 1 }] });
  // the lifeguard RIB a little further along the shallows (Code/SyntyBoat.gs, Id 3): an outboard that swings with the wheel
  const rx = 26, rz = shore(26) + 9.5;   // 9.5 m out: the bed over a metre down under the whole hull (at 6 m its inner corner scraped the sand)
  const ribBody = { type: 'dynamic', shape: 'box', size: [2.4, 0.9, 4.6], center: [0, 0.2, 0], mass: 520, friction: 0.5, restitution: 0.1, linear_damping: 0, angular_damping: 1.5 };
  const rib = { type: 'SyntyBoat', Id: 3, MaxHealth: 150, BurnAt: [0, 0.8, -2.4], BodyCenter: [0, 0.2, 0], Outboard: true, MotorPivot: [0, 0.55, -2.2], PropPivot: [0, -0.23, -2.27], Stern: [0, -0.2, -2.3], Draught: 0.4,
    CornerX: 0.9, CornerZ: 1.7, Thrust: 9000, ReverseThrust: 3000, TopSpeed: 16, Lean: 8, Righting: 9000, RightingDamping: 1400, YawDamping: 900,
    WheelPivot: [0, 0.6, 0.3], WheelAxis: [0, 0.4, -0.92], SeatEye: [0, 1.25, -0.1], ChaseDistance: 7, ChaseHeight: 2.6, EnginePitch: 0.85, WakeWidth: 1.0,
    HeadlightAt: [0, 0.55, 2.0], NavAt: [1.0, 0.55, 0.8] };
  place('rib', rx, rz, 8, { y: 0.1, name: 'rib', body: ribBody, components: [rib] });
  place('rib', rx, rz, 8, { y: 0.1, name: 'rib hull', components: [{ type: 'SyntyVehiclePart', Part: 5, Vehicle: 3, Craft: 2 }] });
  place('rib_motor', rx, rz, 8, { y: 0.65, name: 'rib motor', components: [{ type: 'SyntyVehiclePart', Part: 6, Vehicle: 3, Craft: 2 }] });
  place('rib_prop', rx, rz, 8, { y: -0.13, name: 'rib propeller', components: [{ type: 'SyntyVehiclePart', Part: 7, Vehicle: 3, Craft: 2 }] });
  // the power boat moored out in the bay (Id 4): the helm wheel turns about its hub, the roof rides with the hull
  const bx = 34, bz = shore(34) + 14;
  const boatBody = { type: 'dynamic', shape: 'box', size: [3.0, 1.6, 10.0], center: [0, 0.5, 0], mass: 4200, friction: 0.5, restitution: 0.05, linear_damping: 0, angular_damping: 1.5 };
  const boat = { type: 'SyntyBoat', Id: 4, MaxHealth: 200, BurnAt: [0, 0.9, -2.8], BodyCenter: [0, 0.5, 0], Outboard: false, Stern: [0, -0.3, -4.9], Draught: 0.6,
    CornerX: 1.4, CornerZ: 4.5, Thrust: 60000, ReverseThrust: 20000, TopSpeed: 14, Lean: 4, Righting: 60000, RightingDamping: 12000, YawDamping: 12000, Keel: 2.5, Planing: 40,
    WheelPivot: [0.5, 1.045, -0.36], WheelAxis: [0, 0.4, -0.92], WheelRatio: 4, SeatEye: [0.5, 1.9, -0.9], ChaseDistance: 14, ChaseHeight: 5, ChasePeriod: 0.6, EnginePitch: 0.6, WakeWidth: 1.8, MountRange: 4.5,
    HeadlightAt: [0, 1.2, 5.0], HeadIntensity: 24, HeadRange: 45, NavAt: [1.4, 1.3, 3.5], NavRange: 6 };
  place('boat', bx, bz, 20, { y: 0.4, name: 'power boat', body: boatBody, components: [boat] });
  place('boat', bx, bz, 20, { y: 0.4, name: 'power boat hull', components: [{ type: 'SyntyVehiclePart', Part: 5, Vehicle: 4, Craft: 2 }] });
  place('boat_wheel', bx, bz, 20, { y: 1.45, name: 'power boat wheel', components: [{ type: 'SyntyVehiclePart', Part: 4, Vehicle: 4, Craft: 2 }] });
}
place('sapling_2', 0.4, -6.2, 40); place('bush_2', 0.6, -4.9, 120); place('sapling_1', 3.6, -2.7, 70); place('bush_1', 3.2, -0.6, 30);
place('bush_1', 12, 7, 200); place('bush_2', 20, 11.5, 50); place('bush_3', 9, 5.5, 10); place('bush_2', 13, -9.5, 300);
place('grass', 4.2, -9.4); place('grass', 4.6, -3.2, 40); place('grass', 5.2, 5.5, 70); place('grass', 11, 4.6, 20); place('grass', 16, 9, 90); place('grass', 2.6, -4.6, 150);
place('palm_small_2', 0.5, -9.5, 120);                                                                          // its fronds over the top left
place('palm_3', 13, -9, 20); place('palm_1', 14, -3.5, 200); place('palm_small_2', 12.5, -0.5, 300); place('palm_4', 20, -7, 80);
place('palm_5', 8, 6.5, 250); place('palm_6', 14, 10, 130); place('palm_2', 20, 12, 30); place('palm_1', 27, 15, 90); place('palm_4', 34, 19, 300); place('palm_3', 45, 24, 160); place('palm_small_1', 11, 8.5, 60);
// the super yacht moored out on the open shelf west of the start, bow to the open sea (Code/SyntyBoat.gs, Id 5): a 41 m displacement hull
// the sea's buoyancy carries (a 10 x 3 x 36 m box, 150 t), the helm wheel on the bridge turning about its hub, a band
// of see-through windows; swim out to its side and press V within 22 m of its middle; L a searchlight and the nav lights
{
  const yx = -30, yz = 100, yyaw = 270;   // the open shelf west of the bay (a 4 m floor from x -85 to 20 at z 80..140): a 41 m hull needs the room; east of it the reef shelf grounds it
  const yachtBody = { type: 'dynamic', shape: 'box', size: [10, 3.0, 36], center: [0, 0.34, 0], mass: 150000, friction: 0.5, restitution: 0.02, linear_damping: 0, angular_damping: 1.5 };
  const yacht = { type: 'SyntyBoat', Id: 5, MaxHealth: 600, BurnAt: [0, 2.2, -8], Voice: 18, BodyCenter: [0, 0.34, 0], Outboard: false, Stern: [0, -0.6, -19.5], Draught: 1.4, KeelDepth: 1.16,
    CornerX: 4.6, CornerZ: 16, Thrust: 900000, ReverseThrust: 300000, TopSpeed: 12, Lean: 1, Righting: 2500000, RightingDamping: 500000, YawDamping: 2500000, Keel: 2.5, Planing: 0,
    MaxSteer: 25, SteerRate: 14, WheelPivot: [0, 5.93, 1.73], WheelAxis: [0, 0, 1], WheelRatio: 3, SeatEye: [0, 6.75, 0.7], ChaseDistance: 48, ChaseHeight: 16, ChasePeriod: 0.9, EnginePitch: 0.4, WakeWidth: 5, MountRange: 22,
    HeadlightAt: [0, 9.5, 19.5], HeadlightTilt: 8, HeadIntensity: 34, HeadRange: 70, NavAt: [5.6, 3.6, 10], NavRange: 10 };
  place('yacht', yx, yz, yyaw, { y: 0, name: 'super yacht', body: yachtBody, components: [yacht] });
  place('yacht', yx, yz, yyaw, { y: 0, name: 'super yacht hull', components: [{ type: 'SyntyVehiclePart', Part: 5, Vehicle: 5, Craft: 2 }] });
  place('yacht_wheel', yx, yz, yyaw, { y: 5.93, name: 'super yacht wheel', components: [{ type: 'SyntyVehiclePart', Part: 4, Vehicle: 5, Craft: 2 }] });
}
place('cloud_ring', -110, 0, 0, { y: 40, scale: 1.3, shadows: false, material: 'cloud', name: 'clouds' });   // its front arc 75 m ahead, its blobs 66 to 100 m up: above the helicopter's ceiling (its blobs are solid; a craft inside one is hidden)
// ---- the sea floor: the reef shelf and the wreck channel, dressed from the three sea packs (seeded: the same bay every run) ----
// A point is (x, d): d metres out from the water's edge at x (`seaAt`). The shelf (d 6..24) gets coral clusters round
// rock bases, seaweed and starfish, the small wreck off the spit's end; the channel (d 34..58) the kelp forest, the
// large wreck's four sections with its spilled cargo and crew, the sharks; its walls (the drop at d 26..32, the far rise
// at d 58..64) the pirate packs' huge and basalt rocks. Everything sits on the bed (`place` seats on `height`); the
// plants cast no shadow (alpha cut-outs are the shadow pass's costly ones).
{
  let s = 0x5ea0f1;
  const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  const between = (a, b) => a + (b - a) * rnd(), pick = arr => arr[Math.floor(rnd() * arr.length)], deg = () => +(rnd() * 360).toFixed(1);
  const seaAt = (x, d) => [x, shore(x) + d];
  const plant = (key, x, d, o = {}) => { const [px, pz] = seaAt(x, d); place(key, px, pz, deg(), { scale: +between(0.8, 1.3).toFixed(2), shadows: false, ...o }); };
  const prop = (key, x, d, yaw = deg(), o = {}) => { const [px, pz] = seaAt(x, d); place(key, px, pz, yaw, o); };
  const counts = { coral: 0, kelp: 0, seaweed: 0, starfish: 0, rock: 0, fish: 0 };
  // the reef: 14 clusters along the shelf, each a rock base with 6 to 10 corals round it (the Realm's reef chunks and
  // the Jungle's pieces mixed) and a starfish or two; loose corals between them
  const reefRock = ['rock_pile', 'rock_round', 'rock_flat', 'rock_basalt_1', 'rock_basalt_2', 'rock_spike'];
  const corals = ['coral_r1', 'coral_r2', 'coral_r3', 'coral_r4', ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(i => 'coral_j' + i)];
  const stars = ['starfish_1', 'starfish_2', 'starfish_3'];
  for (let c = 0; c < 14; c++) {
    const cx = -30 + c * 10.5 + between(-3, 3), cd = between(14, 21);   // the bed 1.9 m down or more: the corals stay under
    prop(pick(reefRock), cx, cd, deg(), { lift: -0.3, name: 'reef rock' }); counts.rock++;
    const n = 6 + Math.floor(rnd() * 5);
    for (let i = 0; i < n; i++) { const a = rnd() * Math.PI * 2, r = between(1.5, 4); plant(pick(corals), cx + Math.cos(a) * r, cd + Math.sin(a) * r, { shadows: true, name: 'coral' }); counts.coral++; }
    for (let i = 0; i < 1 + Math.floor(rnd() * 2); i++) { plant(pick(stars), cx + between(-5, 5), cd + between(-4, 4), { name: 'starfish' }); counts.starfish++; }
  }
  for (let i = 0; i < 20; i++) { plant(pick(corals), between(-35, 120), between(12, 23), { shadows: true, name: 'coral' }); counts.coral++; }
  // seaweed (2.2 m, the pirate pack's 3 m) scaled to 1.1 to 1.8 m where the bed is 1.7 m down or more: tips at the surface at most
  for (let i = 0; i < 80; i++) { const k = pick(['seaweed_j1', 'seaweed_j2', 'seaweed_j3', 'seaweed_j1', 'seaweed_p']); plant(k, between(-35, 120), between(12, 24), { scale: +between(k === 'seaweed_p' ? 0.4 : 0.5, k === 'seaweed_p' ? 0.6 : 0.8).toFixed(2), name: 'seaweed' }); counts.seaweed++; }
  for (let i = 0; i < 30; i++) { plant(pick(stars), between(-35, 120), between(5, 24), { name: 'starfish' }); counts.starfish++; }
  // the channel's walls: the Pirate Pack's large rocks, the Realm's basalt and the Jungle's cliff down the drop and up the far rise
  const wallRock = ['rock_large_1', 'rock_large_2', 'rock_large_3', 'rock_large_4', 'rock_basalt_1', 'rock_basalt_2', 'rock_cliff', 'rock_round', 'rock_huge_4'];
  for (let i = 0; i < 16; i++) { prop(pick(wallRock), between(-30, 115), between(26, 32), deg(), { lift: -0.6, pitch: +between(-12, 12).toFixed(1), roll: +between(-12, 12).toFixed(1), name: 'channel wall' }); counts.rock++; }
  for (let i = 0; i < 12; i++) { prop(pick(wallRock), between(-30, 115), between(58, 64), deg(), { lift: -0.6, pitch: +between(-12, 12).toFixed(1), roll: +between(-12, 12).toFixed(1), name: 'channel wall' }); counts.rock++; }
  prop('rock_arch', 92, 61, 20, { lift: -0.8, name: 'rock arch' }); prop('rock_huge_1', -38, 40, 70, { lift: -2, name: 'sea stack' }); counts.rock += 2;
  // the kelp forest in the channel, clear of the wreck's reach (x 28..78); dead kelp lying between
  for (let i = 0; i < 90; i++) { plant(i % 4 === 0 ? 'kelp_group' : 'kelp', pick([between(-30, 24), between(82, 115)]), between(36, 56), { scale: +between(0.8, 1.2).toFixed(2), name: 'kelp' }); counts.kelp++; }
  for (let i = 0; i < 10; i++) { plant(pick(['kelp_dead_1', 'kelp_dead_2']), between(-30, 115), between(34, 58), { name: 'dead kelp' }); counts.kelp++; }
  // the large wreck: a galleon broken in four, lying along the channel (yaw 90 turns a section's length, its local +z,
  // onto +x), the keel a metre into the bed, each section heeled its own way; two masts fallen beside it, nets draped
  const W = 46;   // the channel's centre line
  prop('wreck_front', 72, W + 2, 96, { lift: 1, roll: 18, name: 'wreck bow' });
  prop('wreck_middle', 56, W, 90, { lift: 1, roll: 24, name: 'wreck midships' });
  prop('wreck_back', 38, W - 3, 84, { lift: 1, roll: 12, name: 'wreck stern' });
  prop('wreck_chunk', 62, W + 11, 150, { lift: 0.6, roll: -30, pitch: 10, name: 'wreck chunk' });
  prop('wreck_mast_m', 47, W + 9, 20, { lift: 1.2, pitch: 82, name: 'fallen mast' });
  prop('wreck_mast_s', 30, W - 10, 300, { lift: 0.8, pitch: 86, name: 'fallen mast' });
  for (const [k, x, dd, yaw, o] of [['net_3', 60, W - 6, 40, { pitch: 75, lift: 2.4 }], ['net_5', 66, W + 6, 200, { pitch: 80, lift: 3 }], ['net_1', 50, W + 7, 0, { pitch: 90, lift: 0.1 }], ['net_6', 42, W + 5, 120, { pitch: 90, lift: 0.1 }]]) prop(k, x, dd, yaw, { name: 'net', ...o });
  // the spilled cargo and crew: chests, skeletons, the anchors, barrels, bottles, a cannon and its balls
  for (const [k, x, dd, yaw, o] of [
    ['chest_1', 59, W - 7, 30, {}], ['chest_3', 44, W + 6, 200, { roll: 15 }], ['chest_5', 68, W + 8, 100, {}], ['chest_p1', 36, W - 8, 70, {}], ['chest_2', 75, W - 5, 0, { pitch: 20 }],
    ['skeleton_1', 63, W + 7, 150, {}], ['skeleton_3', 41, W - 7, 260, {}], ['skeleton_ground_1', 52, W + 9, 20, {}], ['skeleton_4', 70, W - 8, 330, {}], ['skeleton_cage_1', 34, W + 8, 0, { pitch: 100, lift: 0.5 }],
    ['anchor_2', 80, W + 4, 60, { pitch: 100, lift: 1.5 }], ['anchor_1', 33, W + 2, 200, { pitch: 95, lift: 0.6 }],
    ['barrel_r1', 54, W - 9, 0, { pitch: 90, lift: 0.45 }], ['barrel_r2', 57, W + 10, 40, {}], ['barrel_r3', 47, W - 6, 0, { pitch: 90, roll: 30, lift: 0.4 }],
    ['bottle_r1', 61, W - 5, 0, { pitch: 90 }], ['bottle_r2', 45, W + 4, 0, {}], ['bottle_r3', 65, W + 9, 0, { pitch: 80 }],
    ['cannon', 58, W + 8, 250, { roll: -25, lift: 0.2 }], ['cannonball', 59, W + 9, 0, {}], ['cannonball', 57.4, W + 9.5, 0, {}], ['cannonball', 60, W + 6.8, 0, {}],
  ]) prop(k, x, dd, yaw, { name: k.replace(/_.*/, ''), ...o });
  prop('shipwreck_3', 102, 50, 130, { lift: 0.5, roll: 20, name: 'old wreck' });
  // the small wreck on the shelf off the spit's end, its ribs just breaking the surface, a rowboat and its scatter beside it
  prop('wreck_small_front', 76, 16, 130, { lift: 0.7, roll: 22, name: 'small wreck bow' });
  prop('wreck_small_middle', 70, 20, 124, { lift: 0.6, roll: 30, name: 'small wreck midships' });
  prop('wreck_small_back', 64, 24, 118, { lift: 0.6, roll: 20, pitch: -8, name: 'small wreck stern' });
  prop('wreck_rowboat', 58, 14, 40, { lift: 0.1, roll: 160, name: 'rowboat' });
  for (const [k, x, dd, yaw] of [['chest_4', 73, 19, 20], ['skeleton_5', 67, 17, 200], ['anchor_p', 62, 21, 0], ['barrel_r1', 71, 23, 0], ['bottle_r2', 69, 15, 0], ['net_2', 66, 22, 90]]) prop(k, x, dd, yaw, { name: k.replace(/_.*/, ''), ...(k.startsWith('net') ? { pitch: 90, lift: 0.1 } : {}) });
  for (let i = 0; i < 5; i++) prop('seaweed_beach', between(28, 60), between(-1.5, -0.6), deg(), { name: 'wrack', shadows: false, scale: +between(0.8, 1.2).toFixed(2) });   // wrack on the sand past the palms
  // the fish: entities for the lead's SyntyFish (Code/SyntyFish.gs moves its own GameObject round the spawn): six
  // schools of one species each over the shelf and in the channel, two sharks cruising the channel, an eel in the
  // wreck, the giant fish deep. The turtle rig is skinned: not converted. YawOffset turns a species' own forward onto
  // +Z (a model long along X swims nose-first with 90): read from the catalog's bounds.
  const fish = (key, school, speed, radius, x, d, up, name) => {
    const [px, pz] = seaAt(x, d), y = Math.min(-0.8, height(px, pz) + up), a = catalog[key];
    const yawOffset = a.max[0] - a.min[0] > a.max[2] - a.min[2] ? 90 : 0;
    // Belly: the pivot to the model's underside, so the component's bed ray starts under the fish, not inside it
    scene.entities.push({ id: nextId++, name, mesh: useMesh(scene, a.parts[0]), castShadows: false, position: [+px.toFixed(3), +y.toFixed(3), +pz.toFixed(3)], rotation: quat(deg()), components: [{ type: 'SyntyFish', School: school, Speed: speed, Radius: radius, YawOffset: yawOffset, Belly: +(Math.max(0, -a.min[1]) + 0.05).toFixed(3) }] });
    counts.fish++;
  };
  const schools = [['fish_2', 10, 14], ['fish_4', 40, 18], ['fish_5', 75, 11], ['fish_6', 20, 42], ['fish_p', 60, 50], ['fish_3', 95, 24]];
  for (const [i, [key, cx, cd]] of schools.entries()) {
    const n = 10 + Math.floor(rnd() * 7), speed = +between(0.6, 1.2).toFixed(2), radius = +between(5, 9).toFixed(1), channel = cd > 30;
    for (let k = 0; k < n; k++) { const a = rnd() * Math.PI * 2, r = radius * 0.5 * Math.sqrt(rnd()); fish(key, i, speed, radius, cx + Math.cos(a) * r, cd + Math.sin(a) * r, channel ? between(2, 5) : between(1, 3), `${key} school ${i}`); }
  }
  fish('shark', 10, 1.6, 14, 30, 44, 5, 'shark'); fish('shark', 11, 1.6, 14, 88, 50, 6, 'shark');
  fish('eel', 12, 0.4, 3, 55, W + 1, 0.8, 'eel'); fish('giant_fish', 13, 0.5, 10, 8, 48, 2.5, 'giant fish');
  console.log(`sea floor: ${counts.coral} corals, ${counts.kelp} kelp, ${counts.seaweed} seaweed, ${counts.starfish} starfish, ${counts.rock} rocks, ${counts.fish} fish`);
}
// The ragdolls (the island's solver, brain and figures with the Synty characters as their skin): tools/palm-city-ragdolls.mjs
const ragdolls = ragdollEntities(repo, root, [9.5, height(9.5, 2.5), 2.5]);
scene.entities.push(...ragdolls.entities); scene.meshes.push(...ragdolls.meshes);
// the walker: on the sand at the origin, looking along +x over the sun beds to the tower and the bay; the screenshot's
// low, wide shot (the eye at sitting height, the horizon high in the frame; FieldOfView is the vertical angle)
// The walker: a Synty person's eye level (their eyes sit at 1.62 m; the world is metres, nothing is scaled). Synty's
// screenshot was framed from 0.8 m with the camera pitched 9 degrees up: set EyeHeight 0.8 / StartPitch -9 for that shot.
scene.entities.push({ id: 10, name: 'Walker', position: [0, 0, 0], components: [{ type: 'FlatWalker', Start: [-3.5, +height(-3.5, 0).toFixed(3), 0], StartYaw: 90, StartPitch: 0, EyeHeight: 1.62, FieldOfView: 60 }] });
scene.entities.push({ id: 11, name: 'ambient occlusion', position: [0, 0, 0], components: [{ type: 'SyntyAmbientOcclusion' }] });   // Code/SyntyAmbientOcclusion.gs
scene.entities.push({ id: 12, name: 'water reflections', position: [0, 0, 0], components: [{ type: 'SyntyWaterReflections' }] });   // Code/SyntyWaterReflections.gs
scene.entities.push({ id: 13, name: 'hand light', mesh: useMesh(scene, catalog.phone.parts[0]), castShadows: false, position: [0, -5, 0], components: [{ type: 'SyntyFlashlight' }] });   // the phone's torch in the walker's hand, L toggles (Code/SyntyFlashlight.gs)
scene.entities.push({ id: 14, name: 'buoyancy', position: [0, 0, 0], components: [{ type: 'SyntyBuoyancy' }] });   // the sea floats every dynamic body (Code/SyntyBuoyancy.gs)
scene.entities.push({ id: 15, name: 'carry', position: [0, 0, 0], components: [{ type: 'SyntyCarry' }] });   // E picks up and drops physics bodies (Code/SyntyCarry.gs)
scene.entities.push({ id: 19, name: 'inventory', position: [0, 0, 0], components: [{ type: 'SyntyInventory' }] });   // Tab: the backpack, the loadout and what is nearby (Code/SyntyInventory.gsx)
scene.entities.push({ id: 16, name: 'effects', position: [0, 0, 0], components: [{ type: 'SyntyEffects' }] });   // F1: the effects panel, every pass's switch (Code/SyntyEffects.gs)
scene.entities.push({ id: 17, name: 'volumetrics', position: [0, 0, 0], components: [{ type: 'SyntyVolumetrics' }] });   // the lamps' light in the air (Code/SyntyVolumetrics.gs)
scene.entities.push({ id: 18, name: 'trails', position: [0, 0, 0], components: [{ type: 'SyntyTrails', Surface: /Beach/.test(scene.name) ? 0 : 1 }] });   // tyre tracks and footprints: pressed sand on the beach, wet marks and skids on the asphalt (Code/SyntyTrails.gs)
addSoot(scene);
addRiders(scene, 60);
scene.entities.push(...shellEntities());   // the cannons' shells, their blasts and the guns' smoke (Code/SyntyShells.gs)
stash(0.2, 1.7, 15, 0, 0); stash(2.8, 2.3, -20, 1, 1); stash(5.4, 1.6, 40, 2, 2); stash(-6.5, 1.8, 80, 3, 3);
addGun(scene);
fs.writeFileSync(path.join(root, 'scene.json'), JSON.stringify(scene, null, 1) + '\n');
console.log(`scene.json: ${scene.meshes.length} meshes, ${scene.entities.length} entities, ${scene.materials.length} materials`);

// ---- the night alley (scene-alley.json, project-alley.json): Synty's own Palm City back-alley shot ----
// A dark alley at night: brick walls with graffiti and posters, a chain-link fence with a DANGER sign across the back,
// a dumpster and trash bags, a burning barrel, red neon on the left wall, a purple light from the right, a wet floor
// strewn with cardboard and junk, a sodium street lamp at the mouth. The walker starts at the mouth looking in (+x);
// the alley is 5.5 m wide (z -2.75 .. 2.75) and 20 m deep. The characters are the ragdoll teammate's.
const alleyTex = stem => { const t = useTexture(stem); if (!t) throw new Error('no texture ' + stem); return 'models/palmcity/' + t.uri; };
scene = {
  schema: 1, name: 'Palm City Alley',
  camera: { position: [-3, 1.6, 0], target: [10, 1.2, 0], fov: 60, near: 0.05, far: 500 },
  environment: {
    sky_top: [0.015, 0.02, 0.06], sky_horizon: [0.05, 0.05, 0.11], sky_ground: [0.02, 0.02, 0.03],
    sun: { direction: [0.3, -0.8, 0.4], color: [0.5, 0.6, 1], intensity: 0.15, size: 0.5, shadows: true },   // a dim blue moon
    ambient: [0.025, 0.03, 0.06], exposure: 0.2, tonemap: 'agx', tonemapSaturation: 1.15,
    autoExposure: { enabled: false },   // a fixed low exposure: the night stays dark, the lights carry the scene
    fog: { color: [0.03, 0.03, 0.06], density: 0.012, start: 4, heightFalloff: 0.1 },
    shadows: { distance: 60, bias: 0.03, normalBias: 0.05, softness: 1.2, strength: 1 },
    bloom: { enabled: true, intensity: 0.22, threshold: 0.7, knee: 0.5 },
  },
  materials: [
    { name: 'asphalt', texture: alleyTex('sidewalk_02'), color: [0.2, 0.2, 0.23, 1], roughness: 0.15, metallic: 0 },   // wet: the lights reflect in it
    { name: 'bricks', texture: alleyTex('bricks_02'), color: [0.42, 0.34, 0.3, 1], roughness: 0.85, metallic: 0 },
    { name: 'bricks_dark', texture: alleyTex('bricks_04'), color: [0.3, 0.28, 0.28, 1], roughness: 0.85, metallic: 0 },
    { name: 'concrete', texture: alleyTex('concrete_triplaner_01'), color: [0.24, 0.24, 0.26, 1], roughness: 0.9, metallic: 0 },   // the back wall: dark under the moon, not a pale block
    { name: 'fire', color: [1, 0.55, 0.15, 1], emissive: [1, 0.45, 0.1], emissiveIntensity: 6, unlit: true, roughness: 1 },
    ...['decal_graffiti_01', 'decal_graffiti_03', 'decal_graffiti_05', 'decal_graffiti_08', 'decal_graffiti_12', 'decal_graffiti_big_01', 'decal_graffiti_big_02', 'decal_posters_01', 'decal_grunge_01']
      .map(d => ({ name: d, texture: alleyTex(d), color: [1, 1, 1, 1], roughness: 0.85, metallic: 0, alphaTest: true })),
  ],
  meshes: [
    { name: 'floor', primitive: 'plane', size: [40, 16], uvScale: [20, 8] },
    { name: 'wall', primitive: 'plane', size: [26, 9], uvScale: [65, 22.5] },
    { name: 'wall_back', primitive: 'plane', size: [6, 9], uvScale: [15, 22.5] },
    { name: 'decal', primitive: 'plane', size: [1.8, 1.8], uvScale: [1, 1] },
    { name: 'decal_big', primitive: 'plane', size: [3.4, 3.4], uvScale: [1, 1] },
    { name: 'flame', primitive: 'sphere', radius: 0.2 },
  ],
  entities: [
    { id: 1, name: 'floor', mesh: 'floor', material: 'asphalt', position: [8, 0, 0], castShadows: false, body: { type: 'static', shape: 'mesh' } },
    // the walls: a plane's normal is +y; pitch 90 turns it to +z (the left wall faces into the alley), yaw 180 pitch 90 to -z, yaw -90 pitch 90 to -x
    { id: 3, name: 'wall left', mesh: 'wall', material: 'bricks', position: [10, 4.5, -2.75], rotation: quat(0, 90), castShadows: true },
    { id: 4, name: 'wall right', mesh: 'wall', material: 'bricks_dark', position: [10, 4.5, 2.75], rotation: quat(180, 90), castShadows: true },
    { id: 5, name: 'wall back', mesh: 'wall_back', material: 'concrete', position: [19.5, 4.5, 0], rotation: quat(-90, 90), castShadows: true },
  ],
  lights: [
    { type: 'point', position: [5.5, 1.3, -1.6], color: [1, 0.45, 0.12], intensity: 3, range: 7, name: 'fire barrel' },
    { type: 'point', position: [4.5, 3.2, -2.0], color: [1, 0.15, 0.4], intensity: 2.5, range: 6, name: 'neon' },
    { type: 'point', position: [8.5, 2.8, -2.0], color: [1, 0.25, 0.35], intensity: 1.5, range: 5, name: 'neon 2' },
    { type: 'point', position: [12.5, 2.8, 2.0], color: [0.45, 0.3, 1], intensity: 3, range: 9, name: 'purple' },
    { type: 'spot', position: [-1.5, 4.6, 2.3], direction: [0.2, -1, -0.3], color: [1, 0.68, 0.3], intensity: 4, range: 14, outerAngle: 55, innerAngle: 30, name: 'sodium street lamp' },
    { type: 'point', position: [14.5, 3.0, 0], color: [0.5, 0.65, 1], intensity: 2, range: 9, name: 'over the fence' },
  ],
};
ground = () => 0;
const decal = (name, x, y, z, side, big = false, yaw = 0) => scene.entities.push({ id: nextId++, name, mesh: big ? 'decal_big' : 'decal', material: name, position: [x, y, side < 0 ? -2.72 : 2.72], rotation: quat(side < 0 ? yaw : 180 - yaw, 90), castShadows: false });
// the left wall: red neon, graffiti, posters, a door, a gutter pipe
// A wall-mounted sign, poster or light has its back at its local z = 0 and its face toward local +z (catalog.json: neon
// signs x +-0.86, y 0..0.74, z 0.01..0.06), so on the left wall (z -2.75, its normal +z) it stands with yaw 0, its
// back a centimetre off the wall, and on the right wall with yaw 180; yaw -90 turned a sign's width into the wall.
// A wall kit piece runs along its local +x with its front at -z: yaw 180 on the left wall, 0 on the right.
place('neon_11', 4.5, -2.74, 0, { y: 3.2, scale: 2.2, name: 'neon' });
place('neon_7', 8.5, -2.74, 0, { y: 2.8, scale: 2, name: 'neon 2' });
place('back_door', 12.5, -2.75, 180, { y: 0 });
place('gutter', 2.0, -2.6, -90, { y: 0 });
place('wall_light', 11.5, -2.72, 0, { y: 3.2 });
decal('decal_graffiti_big_01', 6.5, 1.6, 0, -1, true); decal('decal_graffiti_03', 2.4, 1.3, 0, -1); decal('decal_graffiti_08', 14.5, 1.8, 0, -1); decal('decal_posters_01', 9.8, 1.7, 0, -1);
place('poster_shark', 3.2, -2.74, 0, { y: 1.9 }); place('poster_rock', 14.2, -2.74, 0, { y: 1.6 });
// the right wall: the purple wall light, the garage door, power boxes, graffiti, posters
place('garage_door', 12.5, 2.75, 0, { y: 0 });
place('wall_light_2', 12.5, 2.72, 180, { y: 2.8 });
place('power_boxes', 7.5, 2.86, 180, { y: 0 });
place('gutter', 15.3, 2.6, 90, { y: 0 });
decal('decal_graffiti_big_02', 4.5, 1.7, 0, 1, true); decal('decal_graffiti_05', 10, 1.4, 0, 1); decal('decal_graffiti_12', 13, 1.6, 0, 1); decal('decal_grunge_01', 9, 0.6, 0, 1);
place('poster_burger', 5.5, 2.74, 180, { y: 1.8 }); place('poster_mj', 11, 2.6, 180, { y: 1.5 });
// the back: the chain-link fence with the danger sign, junk behind it
for (const z of [-2.5, 0]) place('chain_fence', 16, z, -90, { y: 0 });
for (const z of [-2.5, 0, 2.5]) place('chain_fence_post', 16, z, 0, { y: 0 });
place('danger_sign', 15.95, 0.3, -90, { y: 1.5, scale: 2 });   // its face toward the walker (-x)
place('crate', 17.5, -1.2, 20); place('crate', 17.6, -1.2, 70, { y: 0.9 }); place('trash_bag', 17.5, 1.5, 0); place('cone', 18.5, 0.6, 0); place('drum_bin', 18.2, -2.0, 0);
// the dumpster and the trash on the right, the burning barrel on the left, the junk on the floor
place('dumpster', 9, 1.6, 90);
place('trash_bag', 7.4, 1.9, 30); place('trash_bag_open', 10.6, 1.8, 160); place('trash_bag', 10.9, 1.1, 250); place('trash_bin', 6.2, 2.2, 160);
place('burn_barrel', 5.5, -1.6, 0);
scene.entities.push({ id: nextId++, name: 'fire', mesh: 'flame', material: 'fire', position: [5.5, 1.05, -1.6], castShadows: false });
place('cardboard', 3.2, -1.7, 110); place('cardboard', 12.2, -0.8, 20); place('crate', 14.5, -2.1, 10); place('pizza_box', 8.2, -0.6, 70);
place('newspaper', 6.8, 0.4, 20); place('newspaper', 13, 1.4, 200); place('can_crushed', 4.2, 0.3, 0); place('can_crushed', 9.6, -1.4, 50); place('bottle', 7.6, -2.3, 0); place('bottle_2', 11.3, 0.9, 0); place('spray_can', 6.9, -2.2, 0, { pitch: 90, lift: 0.05 });
place('manhole', 10, 0.2, 0, { y: 0.005 });
// the mouth: the sodium street lamp, a hydrant and a mailbox on the sidewalk; the powerline bundle across the alley
place('street_lamp', -1.5, 2.3, 0);
place('hydrant', -1.5, -2.2, 0); place('mailbox', -2.5, 3.5, 90);
scene.entities.push({ id: 10, name: 'Walker', position: [0, 0, 0], components: [{ type: 'FlatWalker', Start: [-3, 0, 0.3], StartYaw: 90, StartPitch: 2, EyeHeight: 1.6, FieldOfView: 60 }] });
// The scene's point and spot lights become SyntyLamps (Code/SyntyLights.gs): binned by cell, shadowed by ray queries, a
// flame flickers; the engine's own light list keeps only directionals (its lights are unshadowed and evaluated per
// pixel for every light).
function lampsFromLights(sc) {
  if (!sc.lights || !sc.lights.length) return;
  let id = 7000;
  sc.entities.push({ id: id++, name: 'lights', position: [0, 0, 0], components: [{ type: 'SyntyLights' }] });
  for (const l of sc.lights) {
    if (l.type !== 'point' && l.type !== 'spot') continue;
    const c = { type: 'SyntyLamp', Tint: [...l.color.slice(0, 3), 1], Intensity: l.intensity, Range: l.range };   // a Color property reads four components
    if (l.type === 'spot') { c.Direction = l.direction; c.Cone = +Math.cos((l.angle ?? l.outerAngle ?? 30) * Math.PI / 180).toFixed(4); }
    if (/fire|flame|barrel|candle/i.test(l.name || '')) c.Flicker = 0.8;
    if (l.shadows === false || (l.range || 0) < 7) c.Shadows = false;   // small fills (neon, windows) cast no shadow ray: the street's hundreds stay cheap
    sc.entities.push({ id: id++, name: l.name || 'lamp', position: l.position, components: [c] });
  }
  sc.lights = sc.lights.filter(l => l.type !== 'point' && l.type !== 'spot');
}
lampsFromLights(scene);
{
  // the ragdolls (the same block as the beach's): a crowd of three in the alley past the barrel
  const rag = ragdollEntities(repo, root, [7.5, 0, 0.4]);
  scene.entities.push(...rag.entities); scene.meshes.push(...rag.meshes);
}
scene.entities.push({ id: 11, name: 'ambient occlusion', position: [0, 0, 0], components: [{ type: 'SyntyAmbientOcclusion' }] });
scene.entities.push({ id: 12, name: 'water reflections', position: [0, 0, 0], components: [{ type: 'SyntyWaterReflections' }] });   // the wet asphalt reflects too (roughness 0.15)
scene.entities.push({ id: 13, name: 'hand light', mesh: useMesh(scene, catalog.phone.parts[0]), castShadows: false, position: [0, -5, 0], components: [{ type: 'SyntyFlashlight' }] });
scene.entities.push({ id: 14, name: 'buoyancy', position: [0, 0, 0], components: [{ type: 'SyntyBuoyancy' }] });   // the sea floats every dynamic body (Code/SyntyBuoyancy.gs)
scene.entities.push({ id: 15, name: 'carry', position: [0, 0, 0], components: [{ type: 'SyntyCarry' }] });   // E picks up and drops physics bodies (Code/SyntyCarry.gs)
scene.entities.push({ id: 19, name: 'inventory', position: [0, 0, 0], components: [{ type: 'SyntyInventory' }] });   // Tab: the backpack, the loadout and what is nearby (Code/SyntyInventory.gsx)
scene.entities.push({ id: 16, name: 'effects', position: [0, 0, 0], components: [{ type: 'SyntyEffects' }] });   // F1: the effects panel, every pass's switch (Code/SyntyEffects.gs)
scene.entities.push({ id: 17, name: 'volumetrics', position: [0, 0, 0], components: [{ type: 'SyntyVolumetrics' }] });   // the lamps' light in the air (Code/SyntyVolumetrics.gs)
scene.entities.push({ id: 18, name: 'trails', position: [0, 0, 0], components: [{ type: 'SyntyTrails', Surface: /Beach/.test(scene.name) ? 0 : 1 }] });   // tyre tracks and footprints: pressed sand on the beach, wet marks and skids on the asphalt (Code/SyntyTrails.gs)
scene.entities.push(...shellEntities());   // the gun's bullets (Code/SyntyShells.gs)
stash(0.6, -1.9, 5, 0, 0); stash(5.6, 1.9, 185, 1, 1); stash(9.6, -1.9, -8, 2, 2);
addGun(scene);
fs.writeFileSync(path.join(root, 'scene-alley.json'), JSON.stringify(scene, null, 1) + '\n');
{
  const pj = JSON.parse(fs.readFileSync(path.join(root, 'project.json'), 'utf8')); pj.sgpu.scene = 'scene-alley.json'; pj.info.name = 'Palm City Alley (Synty)';
  fs.writeFileSync(path.join(root, 'project-alley.json'), JSON.stringify(pj, null, 2) + '\n');
}
console.log(`scene-alley.json: ${scene.meshes.length} meshes, ${scene.entities.length} entities, ${scene.lights.length} lights`);

// ---- the night street (scene-street.json, project-street.json): three blocks of Palm City at night, built to stress the engine at scale ----
// A main street along +x (the road z -6..6, kerbed sidewalks out to the facade line |z| 10) crossed by three side
// streets (centred x -6, 56, 118, their road 12 m wide, their blocks reaching |z| 40): eight blocks of shops, flats
// and villas, each building a box body of its colour with the wall kit's pieces hung on its street faces (windows lit
// or dark, shop fronts with awnings, neon and blade signs, cornices, parapets, balconies, rooftop signs), the kerb
// and sidewalk tiles of the road kit, the sand and the sea past the far end with a lighthouse on the shore. The
// lamps: a sodium street lamp every 11 m on both sidewalks, a neon on every shop, a warm lamp in every lit window on
// the street faces, the parked cars' headlights, strings of lights across the street, the lighthouse's beam. The
// walker starts on the first corner looking down the street; the ragdoll crowd gathers on the north sidewalk.
const ST = { road: 6, walk: 10, x0: -40, x1: 150, cross: [-6, 56, 118], crossZ: 40, kerb: 0.15 };
const onRoad = (x, z) => (Math.abs(z) <= ST.road && x >= ST.x0 && x <= ST.x1) || ST.cross.some(cx => Math.abs(x - cx) <= ST.road && Math.abs(z) <= ST.crossZ + 6);
const rng = (() => { let s = 20251107; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; })();   // deterministic: the same street every run
const pick = arr => arr[Math.floor(rng() * arr.length)], chance = p => rng() < p, between = (a, b) => a + rng() * (b - a);
scene = {
  schema: 1, name: 'Palm City Street',
  camera: { position: [0, 1.6, 8], target: [20, 1.4, 4], fov: 60, near: 0.05, far: 800 },
  environment: {
    sky_top: [0.015, 0.02, 0.06], sky_horizon: [0.05, 0.05, 0.11], sky_ground: [0.02, 0.02, 0.03],
    sun: { direction: [0.3, -0.8, 0.4], color: [0.5, 0.6, 1], intensity: 0.12, size: 0.5, shadows: true },   // a dim blue moon
    ambient: [0.025, 0.03, 0.06], exposure: 0.2, tonemap: 'agx', tonemapSaturation: 1.15,
    autoExposure: { enabled: false },
    fog: { color: [0.03, 0.03, 0.06], density: 0.004, start: 15, heightFalloff: 0.05 },   // low: the far end of the street still reads
    shadows: { distance: 80, bias: 0.03, normalBias: 0.05, softness: 1.2, strength: 1 },
    bloom: { enabled: true, intensity: 0.22, threshold: 0.7, knee: 0.5 },
  },
  materials: [
    { name: 'asphalt', texture: alleyTex('road_grey_01'), color: [0.14, 0.14, 0.17, 1], roughness: 0.42, metallic: 0 },   // damp after rain: the lamps and the neon reflect in it
    { name: 'line_yellow', color: [0.9, 0.75, 0.2, 1], roughness: 0.6, metallic: 0 }, { name: 'line_white', color: [0.85, 0.85, 0.8, 1], roughness: 0.6, metallic: 0 },
    ...Object.entries(buildingColors).map(([c, rgb]) => ({ name: 'body_' + c, color: [rgb[0] * 0.9, rgb[1] * 0.9, rgb[2] * 0.9, 1], roughness: 0.9, metallic: 0 })),
  ],
  meshes: [
    { name: 'road', primitive: 'plane', size: [ST.x1 - ST.x0 + 20, 12], uvScale: [(ST.x1 - ST.x0 + 20) / 4, 3] },
    { name: 'cross_road', primitive: 'plane', size: [12, 2 * ST.crossZ + 32], uvScale: [3, (2 * ST.crossZ + 32) / 4] },
    { name: 'box', primitive: 'box', size: [1, 1, 1] },
    { name: 'strip', primitive: 'plane', size: [1, 1] },   // scaled per use: the road markings
    { name: 'shore', gltf: 'models/palmcity/shore.glb' },
  ],
  entities: [], lights: [],
};
nextId = 20000;
ground = (x, z) => onRoad(x, z) ? 0 : ST.kerb;
const E = e => scene.entities.push({ id: nextId++, castShadows: false, ...e });
const lamp = l => scene.lights.push(l);
E({ name: 'road', mesh: 'road', material: 'asphalt', position: [(ST.x0 + ST.x1) / 2 - 5, -0.004, 0] });
for (const cx of ST.cross) E({ name: 'cross road', mesh: 'cross_road', material: 'asphalt', position: [cx, -0.008, 0] });
// the street's physics: static boxes under the road (top at 0), the cross streets and the two main sidewalks (top at
// the kerb), so the quad drives on them; the lamps' shadows and the walker use the ray scene as before
const roadLen = ST.x1 - ST.x0 + 20, roadMid = (ST.x0 + ST.x1) / 2 - 5;
E({ name: 'road body', position: [roadMid, -0.5, 0], body: { type: 'static', shape: 'box', size: [roadLen, 1, 12] } });
for (const cx of ST.cross) E({ name: 'cross road body', position: [cx, -0.5, 0], body: { type: 'static', shape: 'box', size: [12, 1, 2 * ST.crossZ + 32] } });
for (const side of [1, -1]) E({ name: 'sidewalk body', position: [roadMid, ST.kerb - 0.5, side * (ST.road + (ST.walk - ST.road) / 2)], body: { type: 'static', shape: 'box', size: [roadLen, 1, ST.walk - ST.road] } });
E({ name: 'shore', mesh: 'shore', position: [0, 0, 0], castShadows: true, body: { type: 'static', shape: 'mesh' } });   // the sand past the road's end is solid: a vehicle flat out off the end lands on it instead of falling through to the sea
E({ name: 'sea', position: [0, 0, 0], components: [{ type: 'SyntySea', Level: -0.9 }] });
// the road markings: a dashed centre line (not through the intersections), zebra crossings on every intersection arm
const dash = (x, z, yaw, len, w, material) => E({ name: 'marking', mesh: 'strip', material, position: [x, 0.012, z], rotation: quat(yaw), scale: [len, 1, w] });
for (let x = ST.x0 + 2; x < ST.x1 - 2; x += 5) if (!ST.cross.some(cx => Math.abs(x - cx) < 8)) dash(x, 0, 0, 2.2, 0.14, 'line_yellow');
for (const cx of ST.cross) for (let z = -ST.crossZ - 4; z < ST.crossZ + 4; z += 5) if (Math.abs(z) > 8) dash(cx, z, 90, 2.2, 0.14, 'line_yellow');
for (const cx of ST.cross) for (const s of [-1, 1]) {
  for (let k = 0; k < 8; k++) { dash(cx + s * 7.5, -5.25 + k * 1.5, 0, 2.4, 0.7, 'line_white'); dash(cx - 5.25 + k * 1.5, s * 7.5, 90, 2.4, 0.7, 'line_white'); }   // across the main street, across the side street
}

// ---- the sidewalks: the kit's kerb tiles (the kerb face at local z 2.2, a gutter strip beyond it), corner tiles with
// the rounded corner at local (+x, +z), plain tiles behind; the pavement sits on the kerb's height (0.15) ----
const kerbRun = (x0, z0, ax, az, len, fx, fz, name = 'kerb') => {   // (ax, az) along the kerb line, (fx, fz) toward the road
  const yaw = Math.atan2(fx, fz) * 180 / Math.PI, lx = Math.cos(yaw * Math.PI / 180), lz = -Math.sin(yaw * Math.PI / 180);   // the tile's local +x in the world
  const forward = Math.abs(lx * ax + lz * az - 1) < 1e-3, n = Math.max(1, Math.round(len / 2.5)), sc = len / (n * 2.5);
  for (let k = 0; k < n; k++) { const s = (forward ? k : k + 1) * 2.5 * sc; place('sidewalk_edge', x0 + ax * s - fx * 2.2, z0 + az * s - fz * 2.2, yaw, { y: ST.kerb, scale: [sc, 1, 1], name, shadows: false }); }
};
const tileRun = (x0, z0, ax, az, len, px, pz, depth, name = 'pavement') => {   // plain tiles from (x0, z0) along (ax, az); (px, pz) the row's depth direction
  const yaw = Math.atan2(px, pz) * 180 / Math.PI, lx = Math.cos(yaw * Math.PI / 180), lz = -Math.sin(yaw * Math.PI / 180);
  const forward = Math.abs(lx * ax + lz * az - 1) < 1e-3, n = Math.max(1, Math.round(len / 2.5)), sc = len / (n * 2.5), key = depth > 1.5 ? 'sidewalk' : 'sidewalk_half', sz = depth / (depth > 1.5 ? 2.5 : 1.25);
  for (let k = 0; k < n; k++) { const s = (forward ? k : k + 1) * 2.5 * sc; place(key, x0 + ax * s, z0 + az * s, yaw, { y: ST.kerb, scale: [sc, 1, sz], name, shadows: false }); }
};
const cornerTile = (cx, cz, sx, sz) => {   // the kerb corner at (cx, cz); (sx, sz) the direction from the tile's body to its rounded corner
  const yaw = sx > 0 ? (sz > 0 ? 0 : 90) : (sz > 0 ? -90 : 180), r = yaw * Math.PI / 180;
  place('sidewalk_corner', cx - (2.2 * Math.cos(r) + 2.2 * Math.sin(r)), cz - (-2.2 * Math.sin(r) + 2.2 * Math.cos(r)), yaw, { y: ST.kerb, name: 'kerb corner', shadows: false });
};
// the blocks: kerb ranges along x between the cross streets' roads; the facade line 4 m behind the kerbs
const blocks = [[-40, -12], [0, 50], [62, 112], [124, 150]];
for (const [bx0, bx1] of blocks) for (const s of [1, -1]) {   // s: +1 north of the main street, -1 south
  const kz = s * ST.road, hasW = bx0 > ST.x0, hasE = bx1 < ST.x1;   // a cross street at the block's west / east end
  const x0 = hasW ? bx0 + 2.2 : bx0, x1 = hasE ? bx1 - 2.2 : bx1;
  kerbRun(x0, kz, 1, 0, x1 - x0, 0, -s);                                           // the main street's kerb
  tileRun(x0, s * 8.2, 1, 0, x1 - x0, 0, s, 1.8);                                   // the pavement behind it, to the facade line
  if (hasE) { cornerTile(bx1, kz, 1, -s); kerbRun(bx1, s * 8.2, 0, s, ST.crossZ - 8.2, 1, 0); tileRun(bx1 - 2.2, s * 10, 0, s, ST.crossZ - 10, -1, 0, 1.8); }
  if (hasW) { cornerTile(bx0, kz, -1, -s); kerbRun(bx0, s * 8.2, 0, s, ST.crossZ - 8.2, -1, 0); tileRun(bx0 + 2.2, s * 10, 0, s, ST.crossZ - 10, 1, 0, 1.8); }
}

// ---- the buildings ----
const neonColors = [[1, 0.15, 0.5], [1, 0.2, 0.2], [0.3, 0.5, 1], [0.2, 1, 0.4], [0.2, 0.9, 1], [1, 0.5, 0.1], [0.8, 0.3, 1]];
const warm = [1, 0.8, 0.55];
let buildings = 0, lamps = { street: 0, neon: 0, window: 0, headlight: 0, string: 0, other: 0 };
/** One building: its facade starts at (x, z) on the facade line and runs `w` modules of 2.5 m along (ax, az), facing
 *  (az, -ax) toward the street; `floors` of 3 m; a body box of `color` behind; style shop | flats | villa; `lit`: the
 *  face's lit windows get lamps. Wall pieces run along local +x with their front at -z (wall yaw); the attachments
 *  (awnings, trims, signs, balconies, wall lights) project along their local +z, so they take the opposite yaw and a
 *  pivot at the module's far end. */
function building(x, z, ax, az, w, o) {
  const fx = az, fz = -ax, wallYaw = Math.atan2(-az, ax) * 180 / Math.PI, attachYaw = wallYaw + 180, H = o.floors * 3, c = o.color, depth = o.depth ?? 12, base = ST.kerb;
  const at = (s, out = 0) => [x + ax * s + fx * out, z + az * s + fz * out];
  const [bx, bz] = at(w * 1.25, -(depth / 2 + 0.12));
  // the building's box is a static physics body too (the unit box scaled by the entity: the quad can't drive through a facade)
  E({ name: 'body ' + o.style, mesh: 'box', material: 'body_' + c, position: [+bx.toFixed(3), base + H / 2, +bz.toFixed(3)], rotation: quat(wallYaw), scale: [w * 2.5, H, depth], castShadows: true, body: { type: 'static', shape: 'box', size: [1, 1, 1] } });
  const shop = o.style === 'shop', villa = o.style === 'villa', doorAt = Math.floor(w / 2), fold = shop && w >= 5 && chance(0.5);
  const upper = villa ? 'win_d' : pick(shop ? ['win_a', 'win_b', 'win_c'] : ['win_a', 'win_b', 'win_c', 'win_d']);
  for (let f = 0; f < o.floors; f++) for (let i = 0; i < w; i++) {
    const [px, pz] = at(i * 2.5), y = base + f * 3;
    let key, lit;
    if (f === 0) {
      if (fold && (i === doorAt || i === doorAt + 1)) { if (i === doorAt + 1) continue; key = `shop_fold_${c}_lit`; lit = true; }
      else if (i === doorAt) { key = shop ? `shop_${c}_lit` : villa ? `villa_door_${c}_lit` : (w >= 4 ? `door_double_${c}_lit` : `door_${c}_lit`); lit = true; }
      else if (shop) { key = `win_e_${c}_lit`; lit = true; }
      else { lit = chance(o.litP); key = `${villa ? 'win_d' : 'win_e'}_${c}${lit ? '_lit' : ''}`; }
    } else { lit = chance(o.litP); key = `${upper}_${c}${lit ? '_lit' : ''}`; }
    place(key, px, pz, wallYaw, { y, name: o.style + ' wall', shadows: f === 0 });
    if (lit && o.lit && f > 0 && f <= 2 && !(fold && i === doorAt)) { const [lx, lz] = at(i * 2.5 + 1.25, 0.45); lamp({ type: 'point', position: [+lx.toFixed(2), y + 1.9, +lz.toFixed(2)], color: warm, intensity: 2.2, range: 3.5, shadows: false, name: 'window' }); lamps.window++; }
    if (f > 0 && !villa && !shop && chance(0.25)) { const [ex, ez] = at((i + 1) * 2.5); place('deco_balcony', ex, ez, attachYaw, { y, name: 'balcony', shadows: false }); }
  }
  // the ground floor's fittings: a shop's awnings over every module, its neon over the door, a blade sign at an edge,
  // a marquee on the big ones; wall lights by a door; a cornice over the ground floor on every shop or flat
  if (shop) {
    const awning = pick(['awning_2', 'deco_awning_2', 'awning_2', 'deco_awning_3']);
    for (let i = 0; i < w; i++) { const [ex, ez] = at((i + 1) * 2.5); place(awning, ex, ez, attachYaw, { y: base + 2.55, name: 'awning', shadows: false }); }
    const k = 1 + Math.floor(rng() * 11), col = neonColors[k % neonColors.length], [nx, nz] = at(doorAt * 2.5 + 1.25 + (fold ? 1.25 : 0), 0.16), [lx, lz] = at(doorAt * 2.5 + 1.25 + (fold ? 1.25 : 0), 0.55);
    place('neon_' + k, nx, nz, attachYaw, { y: base + 3.45, scale: 1.5, name: 'neon', shadows: false });
    lamp({ type: 'point', position: [+lx.toFixed(2), base + 4.0, +lz.toFixed(2)], color: col, intensity: between(8, 14), range: between(6, 9), name: 'neon' }); lamps.neon++;
    if (chance(0.45)) { const edge = chance(0.5) ? 0 : w, [sx, sz] = at(edge * 2.5 + (edge ? -0.12 : 0.12), 0.14); place('deco_sign_2', sx, sz, attachYaw, { y: base + 3.1, name: 'blade sign', shadows: false }); }
    if (w >= 5 && o.floors >= 3 && chance(0.3)) { const [mx, mz] = at(w * 1.25, 0.2); place('deco_sign_5', mx, mz, attachYaw, { y: base + 3.3, name: 'marquee', shadows: false }); }
  } else {
    for (const d of [-1.1, 1.1]) { const [wx, wz] = at(doorAt * 2.5 + 1.25 + d, 0.17); place('wall_light', wx, wz, attachYaw, { y: base + 2.3, name: 'wall light', shadows: false }); }
    if (o.lit) { const [lx, lz] = at(doorAt * 2.5 + 1.25, 0.5); lamp({ type: 'point', position: [+lx.toFixed(2), base + 2.3, +lz.toFixed(2)], color: [1, 0.85, 0.65], intensity: 4, range: 5.5, shadows: false, name: 'door light' }); lamps.other++; }
  }
  if (!villa) for (let i = 0; i < w; i++) { const [ex, ez] = at((i + 1) * 2.5); place(pick(['wall_6', 'wall_7', 'wall_10']), ex, ez, attachYaw, { y: base + 3.0, name: 'cornice', shadows: false }); }
  // the roof line: the parapet, a rooftop sign or a billboard on some tall ones
  const parapet = villa ? 'villa_roof_edge' : pick(['roof_edge_1', 'roof_edge_2', 'roof_edge_3']);
  for (let i = 0; i < w; i++) { const [px, pz] = at(i * 2.5); place(parapet, px, pz, wallYaw, { y: base + H, name: 'parapet', shadows: false }); }
  if (!villa && o.floors >= 3 && o.lit) {
    if (chance(0.2)) { const [sx, sz] = at(w * 1.25, -2.4), col = pick(neonColors); place('deco_sign_3', sx, sz, attachYaw, { y: base + H, name: 'rooftop sign', shadows: false }); lamp({ type: 'point', position: [+sx.toFixed(2), base + H + 4, +sz.toFixed(2)], color: col, intensity: 14, range: 9, name: 'rooftop neon' }); lamps.neon++; }
    else if (w >= 4 && chance(0.2)) { const [sx, sz] = at(w * 1.25, -1.2); place('billboard_1', sx, sz, attachYaw, { y: base + H, name: 'billboard', shadows: false }); lamp({ type: 'spot', position: [+(sx + fx * 2.2).toFixed(2), base + H + 0.6, +(sz + fz * 2.2).toFixed(2)], direction: [-fx * 0.6, 0.5, -fz * 0.6], angle: 50, color: [1, 0.95, 0.85], intensity: 10, range: 7, name: 'billboard light' }); lamps.other++; }
  }
  buildings++;
}
/** A block face: from (x, z) along (ax, az) for `len` metres, split into buildings; the corner buildings take the
 *  block's corner specs so the two faces meeting at a corner share a height and colour. */
function face(x, z, ax, az, len, o) {
  const n = Math.round(len / 2.5), widths = [];
  let left = n;
  while (left > 0) { let w = left <= 7 ? left : pick([3, 4, 4, 5, 6]); if (left - w < 3 && left - w > 0) w = left; widths.push(w); left -= w; }
  let s = 0;
  for (const [k, w] of widths.entries()) {
    const spec = k === 0 && o.startCorner ? o.startCorner : k === widths.length - 1 && o.endCorner ? o.endCorner : { floors: pick(o.floors), color: pick(Object.keys(buildingColors)), style: pick(o.styles) };
    building(x + ax * s, z + az * s, ax, az, w, { ...spec, lit: o.lit, litP: o.litP, depth: o.depth });
    s += w * 2.5;
  }
}
const cornerSpec = styles => ({ floors: pick([2, 3, 3, 4]), color: pick(Object.keys(buildingColors)), style: pick(styles) });
for (const [bx0, bx1] of blocks) for (const s of [1, -1]) {
  const fx0 = bx0 > ST.x0 ? bx0 + 4 : bx0, fx1 = bx1 < ST.x1 ? bx1 - 4 : bx1, near = s * ST.walk, far = s * ST.crossZ, beach = bx1 >= ST.x1;
  const mainStyles = beach ? ['shop', 'villa', 'flats'] : ['shop', 'shop', 'shop', 'flats'], sideStyles = ['flats', 'shop', 'villa', 'flats'];
  const C = { nearW: cornerSpec(mainStyles), nearE: cornerSpec(mainStyles), farW: cornerSpec(['flats']), farE: cornerSpec(['flats']) };
  const main = { floors: [2, 3, 3, 4], styles: mainStyles, lit: true, litP: 0.45 }, side = { floors: [2, 3, 3], styles: sideStyles, lit: true, litP: 0.35 }, back = { floors: [2, 3, 4], styles: ['flats'], lit: false, litP: 0.2 };
  if (s > 0) {
    face(fx0, near, 1, 0, fx1 - fx0, { ...main, startCorner: C.nearW, endCorner: C.nearE });              // on the main street, facing -z
    if (bx1 < ST.x1) face(fx1, near, 0, 1, far - near, { ...side, startCorner: C.nearE, endCorner: C.farE });   // the east face, facing +x
    else face(fx1, near, 0, 1, far - near, { ...side, styles: ['villa', 'villa', 'shop'], startCorner: C.nearE, endCorner: C.farE });   // the beach face, facing +x
    if (bx0 > ST.x0) face(fx0, far, 0, -1, far - near, { ...side, startCorner: C.farW, endCorner: C.nearW });  // the west face, facing -x
    face(fx1, far, -1, 0, fx1 - fx0, { ...back, startCorner: C.farE, endCorner: C.farW });                 // the back, facing +z
  } else {
    face(fx1, near, -1, 0, fx1 - fx0, { ...main, startCorner: C.nearE, endCorner: C.nearW });             // on the main street, facing +z
    if (bx1 < ST.x1) face(fx1, far, 0, 1, near - far, { ...side, startCorner: C.farE, endCorner: C.nearE });    // the east face, facing +x
    else face(fx1, far, 0, 1, near - far, { ...side, styles: ['villa', 'villa', 'shop'], startCorner: C.farE, endCorner: C.nearE });
    if (bx0 > ST.x0) face(fx0, near, 0, -1, near - far, { ...side, startCorner: C.nearW, endCorner: C.farW }); // the west face, facing -x
    face(fx0, far, 1, 0, fx1 - fx0, { ...back, startCorner: C.farW, endCorner: C.farE });                  // the back, facing -z
  }
  // corner columns hide the seams where two faces meet
  for (const [cx, cz, spec] of [[fx0, near, C.nearW], [fx1, near, C.nearE], [fx0, far, C.farW], [fx1, far, C.farE]]) for (let f = 0; f < spec.floors; f++) place('pillar_2', cx, cz, 0, { y: ST.kerb + f * 3, name: 'corner column', shadows: f === 0 });
}

// ---- the street furniture, the lamps, the palms and the parked cars along the main street ----
const vehicles = ['sedan', 'sedan_b', 'sedan_c', 'pickup', 'pickup_c', 'suv', 'suv_b', 'van', 'van_c', 'supercar_1', 'supercar_1_b', 'supercar_2', 'supercar_2_c', 'limousine', 'limousine_b'];
const palmKeys = ['palm_1', 'palm_2', 'palm_3', 'palm_4', 'palm_5', 'palm_6'];
for (const [bx0, bx1] of blocks) for (const s of [1, -1]) {
  const x0 = bx0 > ST.x0 ? bx0 + 2.2 : bx0 + 2, x1 = bx1 < ST.x1 ? bx1 - 2.2 : bx1 - 2;
  // the street lamps every 11 m (the arm over the road), a palm between each pair, benches, bins, meters, planters
  for (let x = x0 + 3.5, k = 0; x < x1 - 2; x += 11, k++) {
    place('street_lamp', x, s * 7.0, s > 0 ? 180 : 0, { name: 'street lamp' });
    lamp({ type: 'spot', position: [x, 5.15, +(s * 7.0 - s * 1.45).toFixed(2)], direction: [0, -1, -s * 0.12], angle: 55, color: [1, 0.68, 0.3], intensity: 14, range: 12, name: 'sodium street lamp' }); lamps.street++;
    if (x + 5.5 < x1 - 1) place(pick(palmKeys), x + 5.5, s * 7.4, between(0, 360), { scale: between(0.8, 1.05), name: 'palm' });
    if (k % 2 === 0) place(pick(['bench_1', 'bench_2']), x + 2.4, s * 8.9, s > 0 ? 180 : 0, { name: 'bench', shadows: false });
    else place(pick(['planter_1', 'planter_2', 'planter_4']), x + 2.6, s * 9.0, s > 0 ? 180 : 0, { name: 'planter', shadows: false });
    place(pick(['trash_bin', 'bin_2', 'drum_bin']), x - 1.1, s * 8.9, between(-20, 20) + (s > 0 ? 180 : 0), { name: 'bin', shadows: false });
    if (k % 3 === 1) place('hydrant', x + 7.5, s * 6.9, 0, { name: 'hydrant', shadows: false });
    if (k % 3 === 2) place(pick(['pay_phone', 'newspaper_stand', 'mailbox', 'atm']), x + 8, s * 9.2, s > 0 ? 180 : 0, { name: 'street prop', shadows: false });
  }
  // parked cars along the kerb (nose along the street, some reversed), their headlights on when just parked
  for (let x = x0 + 4; x < x1 - 5; x += between(8.5, 11)) {
    const key = pick(vehicles), long = /limousine/.test(key) ? 10.3 : /pickup|van|suv/.test(key) ? 6.4 : 5.6;
    if (x + long > x1 - 2) break;
    const rev = chance(0.4), yaw = rev ? -90 : 90, dir = rev ? -1 : 1, cx = x + long / 2;
    place(key, cx, s * 4.6, yaw, { name: 'parked ' + key, shadows: true, body: staticBox(key) });   // a static box: the quad, the bike and the car stop at it
    place('parking_meter', x + long / 2, s * 6.7, 0, { name: 'parking meter', shadows: false });
    if (chance(0.4)) {
      for (const side of [-0.75, 0.75]) { lamp({ type: 'spot', position: [+(cx + dir * (long / 2 - 0.3)).toFixed(2), 0.72, +(s * 4.6 + side).toFixed(2)], direction: [dir, -0.18, 0], angle: 38, color: [1, 0.95, 0.85], intensity: 9, range: 7, name: 'headlight' }); lamps.headlight++; }
    }
    x += long - 5.6;
  }
  // scooters and a motorbike on the pavement, a cafe's tables in front of one shop, a cart on the corner
  if (chance(0.7)) place(pick(['moped', 'scooter', 'motorbike']), x0 + between(6, 20), s * 6.9, between(60, 120) * s, { name: 'bike', shadows: false });
  if (chance(0.8)) { const tx = x0 + between(15, 30); place('table_outdoor', tx, s * 8.7, 0, { name: 'cafe table', shadows: false }); place('umbrella_1', tx, s * 8.7, between(0, 360), { name: 'cafe umbrella', shadows: false }); place('chair_1', tx - 1.1, s * 8.7, 90, { name: 'cafe chair', shadows: false }); place('chair_1', tx + 1.1, s * 8.7, -90, { name: 'cafe chair', shadows: false }); }
  // the corners: a street-name sign on a pole with a crossing light, bollards, a cart
  if (bx1 < ST.x1) {
    place('sign_pole_1', bx1 - 1.0, s * 7.0, 0, { name: 'sign pole', shadows: false });
    place('street_sign_' + (1 + Math.floor(rng() * 12)), bx1 - 1.0, s * 7.0, 90, { y: 2.45, name: 'street sign', shadows: false });
    place('street_sign_' + (1 + Math.floor(rng() * 12)), bx1 - 1.0, s * 7.0, 0, { y: 2.15, name: 'street sign', shadows: false });
    place('crossing_lights', bx1 - 1.0, s * 7.0, 90, { y: 1.5, name: 'crossing light', shadows: false });
    if (chance(0.5)) place('stop_sign', bx1 - 1.0, s * 7.0, 0, { y: 1.3, name: 'stop sign', shadows: false });
  }
  if (bx0 > ST.x0) for (const d of [0, 1.2, 2.4]) place('bollard_1', bx0 + 1.0 + d, s * 7.0, 0, { name: 'bollard', shadows: false });
  if (bx0 >= 50 && chance(0.7)) place(pick(['hotdog_cart', 'juice_cart']), bx0 + 9, s * 4.4, 90, { name: 'food truck', shadows: true });   // the pack's carts are food trucks (9.7 m long, 5.4 m tall): parked in the lane on the far blocks
}
// strings of lights across the main street every 25 m or so, three small lamps each
for (let x = 10; x < ST.x1 - 10; x += 25) {
  if (ST.cross.some(cx => Math.abs(x - cx) < 9)) continue;
  place('hanging_lights_3', x, 0, 90, { y: 6.4, scale: [2, 1, 1], name: 'string lights', shadows: false });
  for (const z of [-5, 0, 5]) { lamp({ type: 'point', position: [x, 6.1, z], color: [1, 0.85, 0.6], intensity: 3.5, range: 4.5, shadows: false, name: 'string light' }); lamps.string++; }
}
// powerpoles at the back of the south sidewalk with wires along the street
{
  const poleX = []; for (let x = ST.x0 + 8; x < ST.x1 - 4; x += 23) if (!ST.cross.some(cx => Math.abs(x - cx) < 7)) poleX.push(x);
  for (const [i, x] of poleX.entries()) {
    place(pick(['powerpole_1', 'powerpole_2']), x, -9.3, 90, { name: 'powerpole' });
    if (i + 1 < poleX.length) { const span = poleX[i + 1] - x; for (const dz of [-0.85, 0, 0.85]) place('powerline_3', x, -9.3 + dz, 90, { y: 8.35, scale: [1, 1, span / 7.7], name: 'powerline', shadows: false }); }
  }
}
// the cross streets' lamps: a sodium lamp every 11 m on both of their sidewalks
for (const cx of ST.cross) for (const s of [1, -1]) for (let z = 14; z < ST.crossZ - 3; z += 11) for (const sg of [1, -1]) {
  const lx = cx + s * 7.0;   // the arm toward the road: local +z -> -s x, so yaw = atan2(-s, 0)
  place('street_lamp', lx, sg * z, s > 0 ? -90 : 90, { name: 'street lamp' });
  lamp({ type: 'spot', position: [+(lx - s * 1.45).toFixed(2), 5.15, sg * z], direction: [-s * 0.12, -1, 0], angle: 55, color: [1, 0.68, 0.3], intensity: 14, range: 12, name: 'sodium street lamp' }); lamps.street++;
  if (sg > 0 && chance(0.6)) place(pick(palmKeys), cx + s * 7.5, sg * z + 5.5, between(0, 360), { scale: between(0.8, 1.0), name: 'palm' });
}
// the lighthouse on the shore past the street's end, its beam back along the street
place('lighthouse_plinth', 176, -28, 0, { y: 3.4, name: 'lighthouse plinth' });
place('lighthouse', 176, -28, 0, { y: 3.9, name: 'lighthouse' });
lamp({ type: 'spot', position: [174.5, 31.5, -27.4], direction: [-1, -0.08, 0.17], angle: 9, color: [1, 0.95, 0.8], intensity: 60, range: 60, name: 'lighthouse beam' }); lamps.other++;
lamp({ type: 'point', position: [176, 31.5, -28], color: [1, 0.95, 0.8], intensity: 8, range: 9, name: 'lighthouse lamp' }); lamps.other++;
for (const [x, z] of [[160, 10], [168, 22], [158, -14], [172, -8], [181, 2]]) place(pick(palmKeys), x, z, between(0, 360), { y: 0, scale: between(0.85, 1.05), name: 'shore palm' });

// the walker on the first corner's north pavement looking down the street; the crowd on that pavement, Y drops 24 at a time
scene.entities.push({ id: 10, name: 'Walker', position: [0, 0, 0], components: [{ type: 'FlatWalker', Start: [1.5, ST.kerb, 8.2], StartYaw: 90, StartPitch: 0, EyeHeight: 1.62, FieldOfView: 60 }] });
// a quad parked at the kerb by the start, nosed out toward the road (the parked cars are solid now) (Code/SyntyVehicle.gs, its parts as on the beach): V rides it
place('quad', 4.5, 4.2, 120, {
  y: 0, body: { type: 'dynamic', shape: 'box', size: [1.1, 0.6, 2.2], center: [0, 0.5, 0], mass: 320, friction: 0.6, restitution: 0.1, linear_damping: 0, angular_damping: 0.3 },
  components: [{ type: 'SyntyVehicle', Id: 1, MaxHealth: 70, BurnAt: [0, 0.6, 0.3], Wreck: false }],
});
place('quad', 4.5, 4.2, 120, { y: 0, name: 'quad hull', components: [{ type: 'SyntyVehiclePart', Part: 5, Vehicle: 1 }] });
for (const [i, w] of ['front left', 'front right', 'rear left', 'rear right'].entries())
  place('quad_wheel', 4.5, 4.2, 120, { y: 0.3, name: 'quad wheel ' + w, components: [{ type: 'SyntyVehiclePart', Part: i, Vehicle: 1 }] });
place('quad_bars', 4.5, 4.2, 120, { y: 0.85, name: 'quad handlebars', components: [{ type: 'SyntyVehiclePart', Part: 4, Vehicle: 1 }] });
// the bicycle on the north pavement a few metres along from the start (Id 7): V rides it
{
  place('bicycle', 5.5, 7.8, 90, { y: ST.kerb, body: { type: 'dynamic', shape: 'box', size: [0.3, 0.45, 1.6], center: [0, 0.65, -0.18], mass: 95, friction: 0.6, restitution: 0.05, linear_damping: 0, angular_damping: 0.2 }, components: [{ type: 'SyntyBike', Id: 7, MaxHealth: 30, BurnAt: [0, 0.5, -0.2], BodyCenter: [0, 0.65, -0.18], FrontAxle: 0.58, RearAxle: 0.705, HubHeight: 0.39, WheelRadius: 0.39, HeadPivot: [0, 0.95, 0.4], HeadAxis: [0, 0.94, -0.34],
    Travel: 0.12, RestFraction: 0.45, Stiffness: 0.9, Damping: 0.6, Grip: 1.0, PeakSlip: 0.12, PeakAngle: 0.14, WheelInertia: 0.15,
    DriveTorque: 60, TopSpeed: 9, ReverseSpeed: 1, BrakeTorque: 70, RearBrakeTorque: 90, AirDrag: 0.45,
    MaxSteer: 40, HighSpeedSteer: 1.5, SteerFade: 4, SteerRate: 140, MaxLean: 23, LeanRate: 1600, LeanDamping: 120, YawDamping: 10,
    MountRange: 2, ChaseDistance: 3.5, ChaseHeight: 1.5, ChasePeriod: 0.35, SeatEye: [0, 1.38, -0.25], SeatLean: 0.9, EngineSound: -1, StartSound: -1, Voice: 28,
    CrankAt: [0, 0.325, -0.15], CrankRadius: 0.2, CrankRatio: 0.45,
    HeadlightAt: [0, 0.95, 0.6], HeadlightTilt: 8, HeadIntensity: 3, HeadRange: 12, HeadCone: 0.8, TailAt: [0, 0.85, -1.0], TailIntensity: 0.8, BrakeIntensity: 2, IndicatorAt: [0, 0, 0], IndicatorIntensity: 0 }] });
  place('bicycle', 5.5, 7.8, 90, { y: ST.kerb, name: 'bicycle frame', components: [{ type: 'SyntyVehiclePart', Part: 5, Vehicle: 7, Craft: 3 }] });
  place('bicycle_wheel_front', 5.5, 7.8, 90, { y: ST.kerb + 0.40, name: 'bicycle front wheel', components: [{ type: 'SyntyVehiclePart', Part: 0, Vehicle: 7, Craft: 3 }] });
  place('bicycle_wheel_rear', 5.5, 7.8, 90, { y: ST.kerb + 0.375, name: 'bicycle rear wheel', components: [{ type: 'SyntyVehiclePart', Part: 1, Vehicle: 7, Craft: 3 }] });
  place('bicycle_bars', 5.5, 7.8, 90, { y: ST.kerb + 0.95, name: 'bicycle fork', components: [{ type: 'SyntyVehiclePart', Part: 4, Vehicle: 7, Craft: 3 }] });
  place('bicycle_crank', 5.5, 7.8, 90, { y: ST.kerb + 0.325, name: 'bicycle crank', components: [{ type: 'SyntyVehiclePart', Part: 6, Vehicle: 7, Craft: 3 }] });
  for (const part of [7, 8]) place('bicycle_pedal', 5.5, 7.8, 90, { y: ST.kerb + 0.325, name: 'bicycle pedal', components: [{ type: 'SyntyVehiclePart', Part: part, Vehicle: 7, Craft: 3 }] });
}
// the motorbike parked at the kerb in the gap past the van, nosed out toward the road (Code/SyntyBike.gs, Id 6, its parts Craft 3): V rides it
place('bike', 14.4, 4.4, 120, { y: 0, body: { type: 'dynamic', shape: 'box', size: [0.4, 0.5, 2.6], center: [0, 0.75, 0], mass: 220, friction: 0.6, restitution: 0.05, linear_damping: 0, angular_damping: 0.2 }, components: [{ type: 'SyntyBike', Id: 6, MaxHealth: 50, BurnAt: [0, 0.6, 0.1], BodyCenter: [0, 0.75, 0] }] });
place('bike', 14.4, 4.4, 120, { y: 0, name: 'bike body', components: [{ type: 'SyntyVehiclePart', Part: 5, Vehicle: 6, Craft: 3 }] });
place('bike_wheel_front', 14.4, 4.4, 120, { y: 0.4, name: 'bike front wheel', components: [{ type: 'SyntyVehiclePart', Part: 0, Vehicle: 6, Craft: 3 }] });
place('bike_wheel_rear', 14.4, 4.4, 120, { y: 0.395, name: 'bike rear wheel', components: [{ type: 'SyntyVehiclePart', Part: 1, Vehicle: 6, Craft: 3 }] });
place('bike_bars', 14.4, 4.4, 120, { y: 1.0, name: 'bike handlebars', components: [{ type: 'SyntyVehiclePart', Part: 4, Vehicle: 6, Craft: 3 }] });
// the helicopter set down in the middle of the third cross street (Code/SyntyHeli.gs, Id 7, its parts Craft 4): V flies it
place('heli', 118, 28, 0, { y: 0, body: { type: 'dynamic', shape: 'box', size: [2.4, 2.4, 7.0], center: [0, 1.25, -0.05], mass: 1600, friction: 0.8, restitution: 0.05, linear_damping: 0.05, angular_damping: 0.2 }, components: [{ type: 'SyntyHeli', Id: 7, MaxHealth: 250, BurnAt: [0, 2.2, 0] }] });
place('heli', 118, 28, 0, { y: 0, name: 'heli body', components: [{ type: 'SyntyVehiclePart', Part: 5, Vehicle: 7, Craft: 4 }] });
place('heli_rotor', 118, 28, 0, { y: 3.36, name: 'heli rotor', components: [{ type: 'SyntyVehiclePart', Part: 6, Vehicle: 7, Craft: 4 }] });
place('heli_tail', 118, 28, 0, { y: 2.2, name: 'heli tail rotor', components: [{ type: 'SyntyVehiclePart', Part: 7, Vehicle: 7, Craft: 4 }] });
place('heli_stick_r', 118, 28, 0, { y: 0.91, name: 'heli stick', components: [{ type: 'SyntyVehiclePart', Part: 4, Vehicle: 7, Craft: 4 }] });
place('heli_stick_l', 118, 28, 0, { y: 0.91, name: 'heli stick', components: [{ type: 'SyntyVehiclePart', Part: 8, Vehicle: 7, Craft: 4 }] });
// a sedan parked in the near lane a little down the street (Code/SyntyVehicle.gs sized to a car, Id 5): V drives it; L the
// headlights, the tail lights flare under the brakes, white reverse lights while backing, the arrow keys the indicators
{
  const carBody = { type: 'dynamic', shape: 'box', size: [1.9, 1.0, 5.4], center: [0, 0.75, 0], mass: 1300, friction: 0.6, restitution: 0.05, linear_damping: 0, angular_damping: 0.5 };
  const car = { type: 'SyntyVehicle', Id: 5, MaxHealth: 120, BurnAt: [0, 0.95, 1.6], Wreck: false, BodyCenter: [0, 0.75, 0], TrackHalf: 0.87, FrontAxle: 1.74, RearAxle: 1.57, HubHeight: 0.41, WheelRadius: 0.41,
    Travel: 0.2, RestFraction: 0.45, Stiffness: 1.1, Damping: 0.7, AntiRoll: 0.8, Grip: 1.1, DriveTorque: 1900, FrontDrive: 0.4, TopSpeed: 30, ReverseSpeed: 6,
    BrakeTorque: 2600, HandbrakeTorque: 4500, AirDrag: 0.9, MaxSteer: 34, HighSpeedSteer: 9, SteerRate: 120, WheelInertia: 1.6,
    MountRange: 3, ChaseDistance: 7.5, ChaseHeight: 2.6, ChasePeriod: 0.45, SeatEye: [0.4, 1.22, 0.15], SeatLean: 0.4, EnginePitch: 0.7, Voice: 14,
    BarsPivot: [0.415, 1.045, 0.45], BarsAxis: [0, 0.5, -0.87], BarsRatio: 6,
    HeadlightAt: [0.72, 0.78, 2.72], HeadlightTilt: 6, HeadIntensity: 18, HeadRange: 34, HeadCone: 0.85,
    TailAt: [0.75, 0.9, -2.74], TailIntensity: 3, BrakeIntensity: 8, ReverseAt: [0.55, 0.9, -2.74], ReverseIntensity: 5,
    IndicatorFrontAt: [0.95, 0.75, 2.6], IndicatorRearAt: [0.9, 0.9, -2.7], IndicatorIntensity: 3.5 };
  place('car', 14, -3, 90, { y: 0, body: carBody, components: [car] });
  place('car', 14, -3, 90, { y: 0, name: 'car hull', components: [{ type: 'SyntyVehiclePart', Part: 5, Vehicle: 5 }] });
  for (const [i, w] of ['front left', 'front right', 'rear left', 'rear right'].entries())
    place('car_wheel', 14, -3, 90, { y: 0.41, name: 'car wheel ' + w, components: [{ type: 'SyntyVehiclePart', Part: i, Vehicle: 5 }] });
  place('car_steer', 14, -3, 90, { y: 1.045, name: 'car steering wheel', components: [{ type: 'SyntyVehiclePart', Part: 4, Vehicle: 5 }] });
}
// the main battle tank in the third cross street's southern arm, nose to the main street (Id 10): V in, A/D skid steer, the mouse aims, the left button fires
{
  place('tank', 118, -28, 0, { y: 0, body: { type: 'dynamic', shape: 'box', size: [3.6, 1.5, 7.8], center: [0, 1.0, 0], mass: 55000, friction: 0.7, restitution: 0.02, linear_damping: 0, angular_damping: 0.5 }, components: [{ type: 'SyntyTank', Id: 10, MaxHealth: 1000, BurnAt: [0, 1.8, -1.8], Wreck: true }] });
  place('tank', 118, -28, 0, { y: 0, name: 'tank hull', components: [{ type: 'SyntyVehiclePart', Part: 5, Vehicle: 10, Craft: 6 }] });
  for (let i = 0; i < 14; i++) place('tank_wheel', 118, -28, 0, { y: 0.42, name: 'tank road wheel', components: [{ type: 'SyntyVehiclePart', Part: 20 + i, Vehicle: 10, Craft: 6 }] });
  for (const [part, name] of [[34, 'idler'], [35, 'idler'], [36, 'sprocket'], [37, 'sprocket']])
    place(part < 36 ? 'tank_idler' : 'tank_sprocket', 118, -28, 0, { y: 0.85, name: 'tank ' + name, components: [{ type: 'SyntyVehiclePart', Part: part, Vehicle: 10, Craft: 6 }] });
  place('tank_turret', 118, -28, 0, { y: 1.37, name: 'tank turret', components: [{ type: 'SyntyVehiclePart', Part: 10, Vehicle: 10, Craft: 6 }] });
  place('tank_gun', 118, -28, 0, { y: 1.93, name: 'tank gun', components: [{ type: 'SyntyVehiclePart', Part: 11, Vehicle: 10, Craft: 6 }] });
  place('tank_wreck', 118, -28, 0, { y: 0, name: 'tank wreck', components: [{ type: 'SyntyVehiclePart', Part: 12, Vehicle: 10, Craft: 6 }] });
}
// the heavy APC in the second cross street's southern arm, nose to the main street (Id 9): V drives it, the mouse aims, the left button fires
{
  place('apc', 56, -25, 0, { y: 0, body: { type: 'dynamic', shape: 'box', size: [2.9, 1.6, 7.4], center: [0, 1.17, 0], mass: 12000, friction: 0.7, restitution: 0.02, linear_damping: 0, angular_damping: 0.6 }, components: [{ type: 'SyntyVehicle', Id: 9, MaxHealth: 450, BurnAt: [0, 2.0, 2.2], Wreck: true, BodyCenter: [0, 1.17, 0], TrackHalf: 1.15, FrontAxle: 1.99, RearAxle: 1.94, InnerFrontAxle: 0.71, InnerRearAxle: 0.69, HubHeight: 0.58, WheelRadius: 0.59,
    Travel: 0.3, RestFraction: 0.45, Stiffness: 1.2, Damping: 0.7, AntiRoll: 0.8, Grip: 1.0, DriveTorque: 14000, FrontDrive: 0.5, TopSpeed: 22, ReverseSpeed: 5,
    BrakeTorque: 12000, HandbrakeTorque: 20000, AirDrag: 3, MaxSteer: 28, HighSpeedSteer: 8, SteerRate: 70, WheelInertia: 8,
    MountRange: 4, ChaseDistance: 10, ChaseHeight: 3.5, ChasePeriod: 0.5, SeatEye: [0.5, 2.75, 2.2], SeatLean: 0.3, EnginePitch: 1.0, EngineSound: 6, StartSound: -1, Voice: 8,
    BarsPivot: [0, 0, 0], BarsAxis: [0, 1, 0], BarsRatio: 0,
    Turret: true, TurretPivot: [0, 2.25, -0.94], GunPivot: [-0.09, 2.64, -0.14], MuzzleLength: 2.2, TurretRate: 60, GunRate: 40, GunMin: -8, GunMax: 25, FireInterval: 0.2, RecoilImpulse: 1500,
    HeadlightAt: [1.0, 1.3, 3.6], HeadlightTilt: 6, HeadIntensity: 18, HeadRange: 34, HeadCone: 0.85,
    TailAt: [1.1, 1.4, -3.9], TailIntensity: 3, BrakeIntensity: 8, ReverseAt: [0.8, 1.4, -3.9], ReverseIntensity: 3,
    IndicatorFrontAt: [0, 0, 0], IndicatorRearAt: [0, 0, 0], IndicatorIntensity: 0 }] });
  place('apc', 56, -25, 0, { y: 0, name: 'apc hull', components: [{ type: 'SyntyVehiclePart', Part: 5, Vehicle: 9 }] });
  for (const [i, w] of ['front left', 'front right', 'rear left', 'rear right', 'inner front left', 'inner front right', 'inner rear left', 'inner rear right'].entries())
    place('apc_wheel', 56, -25, 0, { y: 0.58, name: 'apc wheel ' + w, components: [{ type: 'SyntyVehiclePart', Part: i < 4 ? i : i + 2, Vehicle: 9 }] });
  place('apc_turret', 56, -25, 0, { y: 2.25, name: 'apc turret', components: [{ type: 'SyntyVehiclePart', Part: 10, Vehicle: 9 }] });
  place('apc_wreck', 56, -25, 0, { y: 0, name: 'apc wreck', components: [{ type: 'SyntyVehiclePart', Part: 12, Vehicle: 9 }] });
  place('apc_gun', 56, -25, 0, { y: 2.64, name: 'apc gun', components: [{ type: 'SyntyVehiclePart', Part: 11, Vehicle: 9 }] });
}
// the supercar stopped in the far lane past the second cross street, nose toward the start (Id 2): V drives it
{
  place('supercar_drive', 80, 1.4, -90, { y: 0, body: { type: 'dynamic', shape: 'box', size: [2.5, 0.95, 5.5], center: [0, 0.7, 0.1], mass: 1400, friction: 0.6, restitution: 0.05, linear_damping: 0, angular_damping: 0.5 }, components: [{ type: 'SyntyVehicle', Id: 2, MaxHealth: 110, BurnAt: [0, 0.9, -1.2], Wreck: false, BodyCenter: [0, 0.7, 0.1], TrackHalf: 0.99, FrontAxle: 1.595, RearAxle: 1.62, HubHeight: 0.36, WheelRadius: 0.36, RearWheelRadius: 0.405,
    Travel: 0.12, RestFraction: 0.45, Stiffness: 1.7, Damping: 0.8, AntiRoll: 1.3, Grip: 1.35, DriveTorque: 2800, FrontDrive: 0, TopSpeed: 55, ReverseSpeed: 7,
    BrakeTorque: 3400, HandbrakeTorque: 5000, AirDrag: 0.45, MaxSteer: 30, HighSpeedSteer: 5, SteerRate: 150, WheelInertia: 1.3,
    MountRange: 3, ChaseDistance: 7.5, ChaseHeight: 2.3, ChasePeriod: 0.4, SeatEye: [0.375, 1.0, 0.25], SeatLean: 0.4, EnginePitch: 1.15, Voice: 14,
    BarsPivot: [0.375, 0.81, 0.69], BarsAxis: [0, 0.5, -0.87], BarsRatio: 6,
    HeadlightAt: [0.8, 0.72, 2.8], HeadlightTilt: 5, HeadIntensity: 18, HeadRange: 36, HeadCone: 0.85,
    TailAt: [0.85, 0.9, -2.6], TailIntensity: 3, BrakeIntensity: 8, ReverseAt: [0.6, 0.9, -2.6], ReverseIntensity: 5,
    IndicatorFrontAt: [1.05, 0.7, 2.7], IndicatorRearAt: [1.05, 0.9, -2.6], IndicatorIntensity: 3.5 }] });
  place('supercar_drive', 80, 1.4, -90, { y: 0, name: 'supercar hull', components: [{ type: 'SyntyVehiclePart', Part: 5, Vehicle: 2 }] });
  for (const [i, w] of ['front left', 'front right', 'rear left', 'rear right'].entries())
    place(i < 2 ? 'supercar_wheel_f' : 'supercar_wheel_r', 80, 1.4, -90, { y: i < 2 ? 0.36 : 0.405, name: 'supercar wheel ' + w, components: [{ type: 'SyntyVehiclePart', Part: i, Vehicle: 2 }] });
  place('supercar_steer', 80, 1.4, -90, { y: 0.81, name: 'supercar steering wheel', components: [{ type: 'SyntyVehiclePart', Part: 4, Vehicle: 2 }] });
}
// the jet fighter at the east end of the main street, nose west down the road (Id 11): the street is its runway
{
  place('jet', 136, 0, -90, { y: 2.06, body: { type: 'dynamic', shape: 'box', size: [3, 2.2, 15], center: [0, 0.4, -1.6], mass: 12000, friction: 0.5, restitution: 0.02, linear_damping: 0, angular_damping: 0.3 }, components: [{ type: 'SyntyJet', Id: 11, MaxHealth: 300, BurnAt: [0, 0.6, -5], Flame: 56 }] });
  place('jet', 136, 0, -90, { y: 2.06, name: 'jet airframe', components: [{ type: 'SyntyVehiclePart', Part: 5, Vehicle: 11, Craft: 7 }] });
  for (const [key, part, oy, name] of [['jet_stick', 4, 0.21, 'stick'], ['jet_stab_l', 6, 0, 'left stabilator'], ['jet_stab_r', 7, 0, 'right stabilator'], ['jet_flap_l', 8, 0.33, 'left flaps'], ['jet_flap_r', 9, 0.33, 'right flaps'],
    ['jet_rudder_l', 14, 1.3, 'left rudder'], ['jet_rudder_r', 15, 1.3, 'right rudder'], ['jet_wheel_f', 20, -1.74, 'nose wheel'], ['jet_wheel_l', 21, -1.64, 'left wheel'], ['jet_wheel_r', 22, -1.64, 'right wheel'], ['jet_wreck', 12, 0, 'wreck']])
    place(key, 136, 0, -90, { y: 2.06 + oy, name: 'jet ' + name, components: [{ type: 'SyntyVehiclePart', Part: part, Vehicle: 11, Craft: 7 }] });
}
// the pickup at the kerb in the long gap before the third cross street, nosed out toward the road (Id 8): V drives it
{
  place('pickup_drive', 106, 4.3, 120, { y: 0, body: { type: 'dynamic', shape: 'box', size: [2.2, 1.2, 6.2], center: [0, 0.95, 0], mass: 2200, friction: 0.6, restitution: 0.05, linear_damping: 0, angular_damping: 0.5 }, components: [{ type: 'SyntyVehicle', Id: 8, MaxHealth: 160, BurnAt: [0, 1.2, 2.0], Wreck: false, BodyCenter: [0, 0.95, 0], TrackHalf: 1.02, FrontAxle: 2.36, RearAxle: 1.94, HubHeight: 0.515, WheelRadius: 0.515,
    Travel: 0.22, RestFraction: 0.45, Stiffness: 1.1, Damping: 0.65, AntiRoll: 0.7, Grip: 1.1, DriveTorque: 3200, FrontDrive: 0.4, TopSpeed: 32, ReverseSpeed: 6,
    BrakeTorque: 3500, HandbrakeTorque: 6000, AirDrag: 1.1, MaxSteer: 32, HighSpeedSteer: 8, SteerRate: 110, WheelInertia: 2.2,
    MountRange: 3.2, ChaseDistance: 8.5, ChaseHeight: 3, ChasePeriod: 0.45, SeatEye: [0.52, 1.75, 0.9], SeatLean: 0.4, EnginePitch: 0.6, EngineSound: 0, StartSound: 1, Voice: 10,
    BarsPivot: [0.525, 1.35, 1.225], BarsAxis: [0, 0.5, -0.87], BarsRatio: 6,
    HeadlightAt: [0.85, 1.0, 3.4], HeadlightTilt: 6, HeadIntensity: 20, HeadRange: 36, HeadCone: 0.85,
    TailAt: [0.95, 1.05, -3.4], TailIntensity: 3, BrakeIntensity: 8, ReverseAt: [0.7, 1.05, -3.4], ReverseIntensity: 5,
    IndicatorFrontAt: [1.05, 0.95, 3.3], IndicatorRearAt: [1.05, 1.05, -3.4], IndicatorIntensity: 3.5 }] });
  place('pickup_drive', 106, 4.3, 120, { y: 0, name: 'pickup hull', components: [{ type: 'SyntyVehiclePart', Part: 5, Vehicle: 8 }] });
  place('pickup_glass', 106, 4.3, 120, { y: 0, name: 'pickup hull', material: 'cut_glass', components: [{ type: 'SyntyVehiclePart', Part: 5, Vehicle: 8 }] });   // the cab's glass is a plain painted node in the pack: cut out and given the glass
  for (const [i, w] of ['front left', 'front right', 'rear left', 'rear right'].entries())
    place('pickup_wheel', 106, 4.3, 120, { y: 0.515, name: 'pickup wheel ' + w, components: [{ type: 'SyntyVehiclePart', Part: i, Vehicle: 8 }] });
  place('pickup_steer', 106, 4.3, 120, { y: 1.35, name: 'pickup steering wheel', components: [{ type: 'SyntyVehiclePart', Part: 4, Vehicle: 8 }] });
}
// the dune buggy at the kerb past the sedan, nosed out toward the road (Id 7): V rides it
{
  place('buggy', 40, 4.3, 120, { y: 0, body: { type: 'dynamic', shape: 'box', size: [1.5, 0.9, 3.4], center: [0, 0.75, 0], mass: 700, friction: 0.6, restitution: 0.05, linear_damping: 0, angular_damping: 0.4 }, components: [{ type: 'SyntyVehicle', Id: 7, MaxHealth: 90, BurnAt: [0, 0.8, -0.9], Wreck: false, BodyCenter: [0, 0.75, 0], TrackHalf: 0.88, FrontAxle: 1.23, RearAxle: 1.195, HubHeight: 0.385, WheelRadius: 0.385,
    Travel: 0.25, RestFraction: 0.45, Stiffness: 0.9, Damping: 0.55, AntiRoll: 0.4, Grip: 1.2, DriveTorque: 900, FrontDrive: 0, TopSpeed: 25, ReverseSpeed: 5,
    BrakeTorque: 1200, HandbrakeTorque: 2500, AirDrag: 0.6, MaxSteer: 32, HighSpeedSteer: 10, SteerRate: 140, WheelInertia: 1.0,
    MountRange: 2.8, ChaseDistance: 6.5, ChaseHeight: 2.5, ChasePeriod: 0.4, SeatEye: [0.38, 1.35, 0.2], SeatLean: 0.4, EnginePitch: 0.85, EngineSound: 0, StartSound: 1, Voice: 12,
    BarsPivot: [0.375, 1.075, 0.565], BarsAxis: [0, 0.5, -0.87], BarsRatio: 5,
    HeadlightAt: [0.6, 0.95, 1.95], HeadlightTilt: 5, HeadIntensity: 14, HeadRange: 28, HeadCone: 0.85,
    TailAt: [0.7, 0.9, -1.95], TailIntensity: 2.5, BrakeIntensity: 6, ReverseAt: [0.4, 0.9, -1.95], ReverseIntensity: 3,
    IndicatorFrontAt: [0.85, 0.9, 1.9], IndicatorRearAt: [0.85, 0.9, -1.95], IndicatorIntensity: 0 }] });
  place('buggy', 40, 4.3, 120, { y: 0, name: 'buggy hull', components: [{ type: 'SyntyVehiclePart', Part: 5, Vehicle: 7 }] });
  for (const [i, w] of ['front left', 'front right', 'rear left', 'rear right'].entries())
    place('buggy_wheel', 40, 4.3, 120, { y: 0.385, name: 'buggy wheel ' + w, components: [{ type: 'SyntyVehiclePart', Part: i, Vehicle: 7 }] });
  place('buggy_steer', 40, 4.3, 120, { y: 1.075, name: 'buggy steering wheel', components: [{ type: 'SyntyVehiclePart', Part: 4, Vehicle: 7 }] });
}
// the golf cart at the kerb in the gap between the supercar and the sedan, nosed out toward the road (Id 6): V rides it
{
  place('cart', 26, 4.3, 120, { y: 0, body: { type: 'dynamic', shape: 'box', size: [1.3, 0.9, 2.8], center: [0, 0.75, 0], mass: 450, friction: 0.6, restitution: 0.05, linear_damping: 0, angular_damping: 0.5 }, components: [{ type: 'SyntyVehicle', Id: 6, MaxHealth: 60, BurnAt: [0, 0.6, -0.8], Wreck: false, BodyCenter: [0, 0.75, 0], TrackHalf: 0.56, FrontAxle: 1.145, RearAxle: 0.95, HubHeight: 0.315, WheelRadius: 0.315,
    Travel: 0.12, RestFraction: 0.45, Stiffness: 1.0, Damping: 0.6, AntiRoll: 0.5, Grip: 1.0, DriveTorque: 260, FrontDrive: 0, TopSpeed: 8, ReverseSpeed: 3,
    BrakeTorque: 500, HandbrakeTorque: 800, AirDrag: 0.5, MaxSteer: 35, HighSpeedSteer: 20, SteerRate: 150, WheelInertia: 0.6,
    MountRange: 2.5, ChaseDistance: 5.5, ChaseHeight: 2.2, ChasePeriod: 0.4, SeatEye: [0.32, 1.45, 0.1], SeatLean: 0.3, EnginePitch: 1.2, EngineSound: 4, StartSound: -1, Voice: 16,
    BarsPivot: [0.315, 1.24, 0.2], BarsAxis: [0, 0.6, -0.8], BarsRatio: 4,
    HeadlightAt: [0.5, 0.72, 1.5], HeadlightTilt: 5, HeadIntensity: 8, HeadRange: 18, HeadCone: 0.85,
    TailAt: [0.5, 0.75, -1.5], TailIntensity: 1.5, BrakeIntensity: 4, ReverseAt: [0.3, 0.75, -1.5], ReverseIntensity: 0,
    IndicatorFrontAt: [0.6, 0.7, 1.4], IndicatorRearAt: [0.6, 0.75, -1.5], IndicatorIntensity: 0 }] });
  place('cart', 26, 4.3, 120, { y: 0, name: 'golf cart hull', components: [{ type: 'SyntyVehiclePart', Part: 5, Vehicle: 6 }] });
  for (const [i, w] of ['front left', 'front right', 'rear left', 'rear right'].entries())
    place('cart_wheel', 26, 4.3, 120, { y: 0.315, name: 'golf cart wheel ' + w, components: [{ type: 'SyntyVehiclePart', Part: i, Vehicle: 6 }] });
  place('cart_steer', 26, 4.3, 120, { y: 1.24, name: 'golf cart steering wheel', components: [{ type: 'SyntyVehiclePart', Part: 4, Vehicle: 6 }] });
}
lampsFromLights(scene);
{
  const rag = ragdollEntities(repo, root, [16, ST.kerb, 8.0]);
  for (const e of rag.entities) for (const c of e.components || []) if (c.type === 'RagdollPlay') c.GroupSize = 24;
  scene.entities.push(...rag.entities); scene.meshes.push(...rag.meshes);
}
scene.entities.push({ id: 11, name: 'ambient occlusion', position: [0, 0, 0], components: [{ type: 'SyntyAmbientOcclusion' }] });
scene.entities.push({ id: 12, name: 'water reflections', position: [0, 0, 0], components: [{ type: 'SyntyWaterReflections' }] });   // the sea and the damp road
scene.entities.push({ id: 13, name: 'hand light', mesh: useMesh(scene, catalog.phone.parts[0]), castShadows: false, position: [0, -5, 0], components: [{ type: 'SyntyFlashlight' }] });
scene.entities.push({ id: 14, name: 'buoyancy', position: [0, 0, 0], components: [{ type: 'SyntyBuoyancy' }] });   // the sea floats every dynamic body (Code/SyntyBuoyancy.gs)
scene.entities.push({ id: 15, name: 'carry', position: [0, 0, 0], components: [{ type: 'SyntyCarry' }] });   // E picks up and drops physics bodies (Code/SyntyCarry.gs)
scene.entities.push({ id: 19, name: 'inventory', position: [0, 0, 0], components: [{ type: 'SyntyInventory' }] });   // Tab: the backpack, the loadout and what is nearby (Code/SyntyInventory.gsx)
scene.entities.push({ id: 16, name: 'effects', position: [0, 0, 0], components: [{ type: 'SyntyEffects' }] });   // F1: the effects panel, every pass's switch (Code/SyntyEffects.gs)
scene.entities.push({ id: 17, name: 'volumetrics', position: [0, 0, 0], components: [{ type: 'SyntyVolumetrics' }] });   // the lamps' light in the air (Code/SyntyVolumetrics.gs)
scene.entities.push({ id: 18, name: 'trails', position: [0, 0, 0], components: [{ type: 'SyntyTrails', Surface: /Beach/.test(scene.name) ? 0 : 1 }] });   // tyre tracks and footprints: pressed sand on the beach, wet marks and skids on the asphalt (Code/SyntyTrails.gs)
addSoot(scene);
addRiders(scene, 60);
scene.entities.push(...shellEntities());
stash(4.5, 9.3, 10, 0, 0); stash(7.2, 7.7, -25, 1, 1); stash(10.4, 9.3, 30, 2, 2); stash(-2.5, 9.2, 95, 3, 3);
addGun(scene);
fs.writeFileSync(path.join(root, 'scene-street.json'), JSON.stringify(scene, null, 1) + '\n');
{
  const pj = JSON.parse(fs.readFileSync(path.join(root, 'project.json'), 'utf8')); pj.sgpu.scene = 'scene-street.json'; pj.info.name = 'Palm City Street (Synty)';
  fs.writeFileSync(path.join(root, 'project-street.json'), JSON.stringify(pj, null, 2) + '\n');
}
{
  // the lamp pass bins every lamp into the 4 m cells its range reaches, twelve a cell: report the fullest cells
  const lampEnts = scene.entities.filter(e => e.components?.[0]?.type === 'SyntyLamp'), cells = new Map();
  for (const e of lampEnts) { const r = e.components[0].Range, [x, , z] = e.position; for (let cz = Math.floor((z - r) / 4); cz <= Math.floor((z + r) / 4); cz++) for (let cx = Math.floor((x - r) / 4); cx <= Math.floor((x + r) / 4); cx++) { const k = cx + ',' + cz; cells.set(k, (cells.get(k) || 0) + 1); } }
  const counts = [...cells.values()], over = counts.filter(n => n > 20).length;   // SyntyLights.Slots: 20 lamps a cell
  console.log(`scene-street.json: ${scene.meshes.length} meshes, ${scene.entities.length} entities, ${buildings} buildings, ${lampEnts.length} lamps (${Object.entries(lamps).map(([k, v]) => k + ' ' + v).join(', ')}); cells: max ${Math.max(...counts)} lamps, ${over} of ${counts.length} over the 20-slot budget`);
}
