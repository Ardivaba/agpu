// node examples/basedefense/tools/build.mjs [--source-dir D:/Survival] [--scene-only]
// Base Defense's map: a round clearing in a pine wood at night, bare ground for the base to be built on. Every model
// is Synty's, from the owned packs read in place: converted to models/kit (committed, as the other Synty projects'
// converted data is) and laid out here into scene.json. BaseCamera looks down on it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeConverter } from './synty-convert.mjs';
import { paintGround, fbm, smooth, mix } from './ground.mjs';
import { layStronghold } from './stronghold.mjs';
import { files as soundFiles } from './make-sounds.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '..'), repo = path.resolve(root, '../..');
const option = name => { const i = process.argv.indexOf(name); return i < 0 ? null : process.argv[i + 1]; };
const source = path.resolve(option('--source-dir') || process.env.SURVIVAL_SOURCE_DIR || 'D:/Survival');
const KIT = 'models/kit';
const packs = {
  apoc: { dir: path.join(source, 'POLYGON_Apocalypse_SourceFiles_v4'), fbx: 'FBX', lists: ['MaterialList_PolygonApocalypse.txt'], prefix: 'apoc_' },
  waste: { dir: path.join(source, 'POLYGON_Apocalypse_Wasteland_SourceFiles_v4'), fbx: 'FBX', lists: ['MaterialList_PolygonApocalypseWasteland.txt'], prefix: 'waste_' },
  alpine: { dir: path.join(source, 'POLYGON_NatureBiomes_AlpineMountain_SourceFiles_v3'), fbx: 'FBX', lists: ['MaterialList_PNB_Alpine_Mountain.txt', 'MaterialList_PNB_Core.txt'], prefix: 'alp_' },
  mil: { dir: path.join(source, 'POLYGON_Military_SourceFiles_v5 (1)'), fbx: 'Fbx', lists: ['MaterialList_PolygonMilitary.txt'], prefix: 'mil_' },
  wood: { dir: path.join(source, 'POLYGON_Woodland_Apocalypse_Map_SourceFiles_v1', 'SourceFiles'), fbx: 'FBX', lists: [], prefix: 'wood_', fallback: ['apoc', 'waste', 'alpine'],
    // (the map's wrecks are painted with the Apocalypse pack's working files)
    fallbackAlias: { polygonapocalypse_texture_01_cleaned: 'polygonapocalypse_texture_01_a', land_vehicle_master_01: 'polygonapocalypse_veh_texture_01', polygonnaturebiomess2_texture_01: 'polygonnaturebiomess2_alpine_texture_01', lambert32: 'polygonapocalypse_veh_texture_01' } },
};
const kit = makeConverter({ root, repo, out: KIT, packs });

// ---- what the map is made of
const ASSETS = {
  // the wood
  pine_1: 'alpine:SM_Env_Pine_01', pine_2: 'alpine:SM_Env_Pine_02', pine_3: 'alpine:SM_Env_Pine_03', pine_4: 'alpine:SM_Env_Pine_04', pine_5: 'alpine:SM_Env_Pine_05',
  pine_bare: 'alpine:SM_Env_Pine_NoLeaves_01', pine_stump: 'alpine:SM_Env_Pine_Stump_01',
  shrub_a: 'alpine:SM_Env_Bush_01', shrub_b: 'alpine:SM_Env_Bush_02', shrub_flower: 'alpine:SM_Env_Bush_Flower_01',
  cover_a: 'alpine:SM_Env_GroundCover_01', cover_b: 'alpine:SM_Env_GroundCover_02', cover_c: 'alpine:SM_Env_GroundCover_03', meadow: 'alpine:SM_Env_Flowers_01',
  moss_a: 'alpine:SM_Env_Moss_Lumps_01', moss_b: 'alpine:SM_Env_Moss_Lumps_02',
  boulder_a: 'alpine:SM_Env_Rock_01', boulder_b: 'alpine:SM_Env_Rock_03', boulder_c: 'alpine:SM_Env_Rock_05', boulder_rough: 'alpine:SM_Env_Rock_Rough_01',
  pebbles_a: 'alpine:SM_Env_Rock_Pebbles_01', pebbles_b: 'alpine:SM_Env_Rock_Pebbles_03',
  branch_a: 'alpine:SM_Env_Branch_01', branch_b: 'alpine:SM_Env_Branch_03',
  wood_pile: 'alpine:SM_Prop_Wood_Pile_01', lookout: 'alpine:SM_Prop_Lookout_01',
  dead_tree: 'apoc:SM_Env_Tree_Dead_01', dead_tree_b: 'apoc:SM_Env_Tree_Dead_02',
  bush_a: 'apoc:SM_Env_Bushes_01', bush_b: 'apoc:SM_Env_Bushes_02', bush_c: 'apoc:SM_Env_Bushes_03',
  grass_a: 'apoc:SM_Env_GrassBlob_01', grass_b: 'apoc:SM_Env_GrassBlob_03', grass_c: 'apoc:SM_Env_GrassBlob_05', grass_d: 'apoc:SM_Env_GrassBlob_10',
  alpine_a: 'wood:SM_Env_Grass_Alpine_01', alpine_b: 'wood:SM_Env_Grass_Alpine_03',
  flowers_a: 'apoc:SM_Env_Flowers_Large_01', flowers_b: 'apoc:SM_Env_Flowers_Large_02',
  fern_a: 'waste:SM_Env_Fern_01', fern_b: 'waste:SM_Env_Fern_02',
  rock_a: 'apoc:SM_Env_Rock_01', rock_b: 'apoc:SM_Env_Rock_02', rock_c: 'apoc:SM_Env_Rock_03',
  stump_a: 'waste:SM_Env_Stump_01', stump_b: 'waste:SM_Env_Stump_03',
  logs: 'wood:SM_Prop_Log_Pile_02',
  // the frame
  deck_1x1: 'waste:SM_Bld_Platform_Wood_1x1_01',
  deck_1x2: 'waste:SM_Bld_Platform_Wood_1x2_01',
  deck_2x2: 'waste:SM_Bld_Platform_Wood_2x2_01',
  deck_2x4: 'waste:SM_Bld_Platform_Wood_2x4_01',
  deck_4x4: 'waste:SM_Bld_Platform_Wood_4x4_01',
  deck_metal: 'waste:SM_Bld_Platform_Metal_2x2_01',
  post_1: 'waste:SM_Bld_Platform_Wood_Pole_01',
  post_2: 'waste:SM_Bld_Platform_Wood_Pole_02',
  post_3: 'waste:SM_Bld_Platform_Wood_Pole_03',
  post_4: 'waste:SM_Bld_Platform_Wood_Pole_04',
  posts_1: 'waste:SM_Bld_Platform_Wood_Poles_01',
  posts_3: 'waste:SM_Bld_Platform_Wood_Poles_03',
  post_plank: 'waste:SM_Bld_Platform_Wood_Pole_Plank_01',
  stairs_1: 'waste:SM_Bld_Platform_Wood_Stairs_01',
  stairs_2: 'waste:SM_Bld_Platform_Wood_Stairs_02',
  stairs_3: 'waste:SM_Bld_Platform_Wood_Stairs_03',
  rail_1: 'waste:SM_Bld_Platform_Railing_01',
  rail_2: 'waste:SM_Bld_Platform_Railing_02',
  rail_3: 'waste:SM_Bld_Platform_Railing_03',
  rail_stick: 'waste:SM_Bld_Platform_Railing_Stick_01',
  board_1: 'waste:SM_Bld_Platform_Wood_Plank_01',
  board_4: 'waste:SM_Bld_Platform_Wood_Plank_04',
  ladder_1: 'waste:SM_Prop_Ladder_01',
  ladder_2: 'waste:SM_Prop_Ladder_02',
  ladder_3: 'waste:SM_Prop_Ladder_03',
  scaffold: 'apoc:SM_Prop_Scaffold_01',
  scaffold_wood: 'apoc:SM_Prop_Scaffold_Wood_01',
  scaffold_base: 'apoc:SM_Prop_Scaffold_Base_01',
  // walls and roofs
  wall_tin: 'apoc:SM_Bld_Bunker_Wall_Container_x1_01',
  wall_tin_2: 'apoc:SM_Bld_Bunker_Wall_Container_x2_01',
  wall_tin_door: 'apoc:SM_Bld_Bunker_Wall_Container_Door_01',
  wall_slab: 'apoc:SM_Bld_Bunker_Wall_Slab_x1_01',
  wall_slab_2: 'apoc:SM_Bld_Bunker_Wall_Slab_x2_01',
  roof_tin: 'apoc:SM_Bld_Bunker_Ceiling_Corrugated_01',
  roof_wood: 'apoc:SM_Bld_Bunker_Ceiling_Wood_01',
  floor_wood: 'apoc:SM_Bld_Bunker_Floor_Wood_01',
  floor_pallet: 'apoc:SM_Bld_Bunker_Floor_Pallet_01',
  beam_wood: 'apoc:SM_Bld_Bunker_Beam_Wood_01',
  junk_wall_1: 'apoc:SM_Prop_Wall_Junk_01',
  junk_wall_2: 'apoc:SM_Prop_Wall_Junk_02',
  junk_wall_3: 'apoc:SM_Prop_Wall_Junk_03',
  junk_wall_4: 'apoc:SM_Prop_Wall_Junk_04',
  junk_wall_5: 'apoc:SM_Prop_Wall_Junk_05',
  tarp_1: 'apoc:SM_Bld_Tarp_Generic_01',
  tarp_2: 'apoc:SM_Bld_Tarp_Generic_02',
  tarp_3: 'apoc:SM_Bld_Tarp_Generic_03',
  shelter_1: 'apoc:SM_Bld_Junk_Shelter_01',
  shelter_1_tarp: 'apoc:SM_Bld_Junk_Shelter_01_Tarp_01',
  shelter_2: 'apoc:SM_Bld_Junk_Shelter_02',
  shelter_2_tarp: 'apoc:SM_Bld_Junk_Shelter_02_Tarp_01',
  awning_1: 'waste:SM_Bld_Awning_01',
  awning_4: 'waste:SM_Bld_Awning_04',
  wood_post: 'apoc:SM_Prop_Wood_Pole_01',
  // what is in the rooms
  workbench: 'apoc:SM_Prop_Workbench_01',
  work_shelf: 'apoc:SM_Prop_WorkShelf_01',
  vice: 'apoc:SM_Prop_Vice_01',
  toolbox: 'apoc:SM_Prop_ToolBox_01',
  battery_table: 'apoc:SM_Prop_CarBattery_Table_01',
  lab_desk: 'waste:SM_Prop_Desk_01',
  computer_1: 'waste:SM_Prop_Computer_01',
  computer_2: 'waste:SM_Prop_Computer_02',
  chemical_1: 'apoc:SM_Prop_Chemical_01',
  chemical_2: 'apoc:SM_Prop_Chemical_02',
  laptop: 'apoc:SM_Item_Laptop_01',
  med_shelf: 'apoc:SM_Prop_Medical_Shelf_01',
  study_chair: 'apoc:SM_Prop_Study_Chair_01',
  metal_chair: 'apoc:SM_Prop_Chair_Metal_01',
  screen: 'mil:SM_Prop_Electronics_Screen_01',
  bunk: 'mil:SM_Prop_Bed_Military_Bunk_01',
  cot: 'mil:SM_Prop_Bed_Military_01',
  lockers: 'mil:SM_Prop_Lockers_01',
  gun_rack: 'mil:SM_Prop_Gunrack_01',
  gun_locker: 'mil:SM_Prop_Gunlocker_01',
  ammo_crate: 'mil:SM_Prop_Crate_Ammo_01',
  crate_stack: 'mil:SM_Prop_Crate_Stack_01',
  hospital_bed: 'apoc:SM_Prop_Bed_Hospital_01',
  iv_stand: 'apoc:SM_Prop_Medical_IVStand_01',
  radio: 'apoc:SM_Prop_Radio_01',
  antenna_1: 'waste:SM_Prop_Antenna_01',
  antenna_3: 'waste:SM_Prop_Antenna_03',
  dish: 'waste:SM_Prop_Satellite_Dish_01',
  searchlight: 'apoc:SM_Prop_SearchLight_01',
  searchlight_top: 'apoc:SM_Prop_SearchLight_Top_01',
  generator_big: 'waste:SM_Prop_Generator_Large_01',
  cage_light: 'waste:SM_Prop_Light_Cage_01',
  standing_light: 'waste:SM_Prop_Light_Standing_01',
  bunker_light: 'apoc:SM_Prop_Bunker_Light_01',
  strip_light: 'apoc:SM_Prop_Light_Flurecent_01',
  spotlight: 'waste:SM_Prop_Spotlight_01',
  water_tank: 'waste:SM_Prop_Water_Tank_01',
  camp_chair: 'apoc:SM_Prop_Camp_Chair_01',
  bedroll: 'mil:SM_Prop_Bed_SleepingBag_01',
  flag: 'waste:SM_Prop_Flag_01',
  // the camp
  house: ['apoc:SM_Bld_House_02', {}], house_glass: 'apoc:SM_Bld_House_02_Glass_01',
  water_tower: 'apoc:SM_Bld_WaterTower_01', gate_tower: 'waste:SM_Bld_Gate_Tower_01',
  tent: 'apoc:SM_Bld_Military_Tent_01', tent_dome: 'apoc:SM_Prop_Tent_Dome_01',
  container: 'wood:SM_Prop_Shipping_Container_01',
  sandbags_a: 'apoc:SM_Prop_Sandbag_Wall_01', sandbags_b: 'apoc:SM_Prop_Sandbag_Wall_02', sandbags_c: 'apoc:SM_Prop_Sandbag_Wall_03', sandbags_end: 'apoc:SM_Prop_Sandbag_Wall_End_01',
  barricade_a: 'apoc:SM_Prop_Barricade_01', barricade_b: 'apoc:SM_Prop_Barricade_03', barricade_c: 'apoc:SM_Prop_Barricade_05',
  barricade_concrete: 'apoc:SM_Prop_Barricade_Concrete_01', barricade_wired: 'apoc:SM_Prop_Barricade_Wired_01', barricade_metal: 'apoc:SM_Prop_Barricade_Corrugated_01',
  spikes_a: 'apoc:SM_Prop_SpikeWall_01', spikes_b: 'apoc:SM_Prop_SpikeWall_02', spikes_c: 'apoc:SM_Prop_SpikeWall_03',
  floodlights: 'apoc:SM_Prop_Floodlights_01', generator: 'apoc:SM_Prop_Generator_01', firepit: 'apoc:SM_Prop_FirePit_01',
  crate_a: 'apoc:SM_Prop_Crate_01', crate_b: 'apoc:SM_Prop_Crate_Large_01', crate_open: 'apoc:SM_Prop_Crate_Open_01', ammo: 'apoc:SM_Prop_Ammo_Box_01',
  barrel_a: 'apoc:SM_Prop_Barrel_01', barrel_b: 'apoc:SM_Prop_Barrel_Old_01', barrels: 'apoc:SM_Prop_BarrelStack_01',
  tires: 'apoc:SM_Prop_Tire_Pile_01', tire_wall: 'apoc:SM_Prop_TireWall_01', pallet: 'apoc:SM_Prop_Pallet_01',
  chair: 'apoc:SM_Prop_Chair_Folding_01', table: 'apoc:SM_Prop_Table_01',
  platform: 'waste:SM_Bld_Platform_Wood_2x2_01',
  gun: 'apoc:SM_Wep_Veh_MachineGun_01',
  // the road
  wreck_a: 'wood:SM_Prop_Truck_Wrecked_01', wreck_b: 'wood:SM_Prop_Truck_Wrecked_02', log_trailer: 'wood:SM_Prop_Trailer_Log_Single_01',
  fence_a: 'wood:SM_Prop_Fence_Wood_Damaged_01', fence_b: 'wood:SM_Prop_Fence_Wood_Damaged_02', chain_fence: 'wood:SM_Prop_Chain_Fence_Broken_01',
  sign: 'wood:SM_Prop_Nature_Sign_01',
};
const catalogFile = path.join(root, KIT, 'catalog.json');
if (!process.argv.includes('--scene-only')) {
  const only = option('--only');
  for (const [key, spec] of Object.entries(ASSETS)) if (!only || only === key) kit.convert(key, spec);
  const saved = only && fs.existsSync(catalogFile) ? JSON.parse(fs.readFileSync(catalogFile, 'utf8')) : {};
  fs.writeFileSync(catalogFile, JSON.stringify({ ...saved, ...kit.catalog }, null, 1));
}
const catalog = JSON.parse(fs.readFileSync(catalogFile, 'utf8'));
// ---- the floor, painted: litter under the trees, trodden dirt in the clearing (GROUND metres square about its centre)
const GROUND = { metres: 192, centre: [0, 0] }, CLEARING = 27;
const edge = (x, z) => Math.hypot(x, z) / CLEARING + (fbm(x * 0.07 + 40, z * 0.07) - 0.5) * 0.34 + (fbm(x * 0.3, z * 0.3 + 9) - 0.5) * 0.08;
{
  const wood = kit.loadPack('wood').textures, alpine = kit.loadPack('alpine').textures;
  paintGround({ ffmpeg: kit.ffmpeg, file: path.join(kit.texOut, 'ground_map.png'), size: 2048, ...GROUND,
    tiles: { dirt: wood.get('dirt_01'), debris: alpine.get('synty_alpine_ground_pine_basecolor'), pebbles: wood.get('dirt_01_peebles'), cracked: wood.get('dirt_01_cracked'), moss: alpine.get('synty_alpine_ground_grasspine_01_basecolor') },
    paint(x, z, sample) {
      const patch = fbm(x * 0.09, z * 0.09), fine = fbm(x * 0.9, z * 0.9);
      let c = mix(sample('debris', x, z, 6).map(v => v * 0.5), sample('moss', x, z, 7).map(v => v * 0.5), smooth(0.42, 0.62, patch));
      c = c.map((v, k) => v * (0.75 + 0.5 * fine) * [0.9, 1, 0.85][k]);
      const worn = mix(mix(sample('dirt', x, z, 4.5), sample('pebbles', x, z, 4), smooth(0.4, 0.7, fbm(x * 0.2 + 9, z * 0.2))), sample('cracked', x, z, 5), smooth(0.45, 0.7, fbm(x * 0.13 - 20, z * 0.13))).map(v => v * 0.6);
      return mix(worn, c, smooth(0.86, 1.04, edge(x, z)));
    } });
}

// ---- the scene
const scene = {
  schema: 1, name: 'Base Defense: the clearing',
  camera: { position: [0, 38, 34], target: [0, 0, 0], fov: 30, near: 0.5, far: 500 },
  environment: {
    sky_top: [0.012, 0.02, 0.05], sky_horizon: [0.03, 0.045, 0.08], sky_ground: [0.012, 0.016, 0.022],
    sun: { direction: [0.5, -0.6, -0.45], color: [0.6, 0.72, 1], intensity: 2.1, size: 0.6, shadows: true },
    ambient: [0.065, 0.085, 0.135], exposure: 0.6, tonemap: 'agx', tonemapSaturation: 1.2, autoExposure: { enabled: false },
    fog: { color: [0.035, 0.05, 0.085], density: 0.008, start: 30, heightFalloff: 0.06 },
    shadows: { distance: 160, bias: 0.04, normalBias: 0.06, softness: 1.4, strength: 1 },
    bloom: { enabled: true, intensity: 0.3, threshold: 0.75, knee: 0.5 },
  },
  materials: [
    { name: 'ground_map', texture: `${KIT}/textures/ground_map.png`, color: [1, 1, 1, 1], roughness: 0.95, metallic: 0 },
    { name: 'beyond', color: [0.035, 0.05, 0.03, 1], roughness: 1, metallic: 0 },
    { name: 'ember', color: [1, 0.5, 0.12, 1], emissive: [6, 2.2, 0.4], roughness: 1, metallic: 0 },
    { name: 'lamp_glow', color: [1, 0.95, 0.8, 1], emissive: [9, 8.4, 7], roughness: 1, metallic: 0 },
  ],
  meshes: [
    { name: 'ground', primitive: 'plane', size: [GROUND.metres, GROUND.metres], uvScale: [1, 1] },
    { name: 'beyond', primitive: 'plane', size: [800, 800], uvScale: [1, 1] },
    { name: 'glow', primitive: 'sphere', radius: 0.5, segments: 12 },
  ],
  entities: [],
};
let nextId = 100;
const quat = yaw => { const h = yaw * Math.PI / 360; return [0, +Math.sin(h).toFixed(6), 0, +Math.cos(h).toFixed(6)]; };
const add = e => { scene.entities.push({ id: nextId++, ...e }); return e; };
function meshOf(part) {
  const name = path.basename(part.glb, '.glb');
  if (!scene.meshes.some(m => m.name === name)) scene.meshes.push({ name, gltf: part.glb });
  if (part.cut && !scene.materials.some(m => m.name === 'cut_' + part.cut))
    scene.materials.push({ name: 'cut_' + part.cut, texture: `${KIT}/textures/${part.cut}.png`, color: [1, 1, 1, 1], roughness: 0.9, alphaTest: true, twoSided: true });
  return name;
}
function place(key, x, z, yaw = 0, o = {}) {
  const asset = catalog[key]; if (!asset) throw new Error('no asset ' + key);
  const size = o.scale ?? 1;
  asset.parts.forEach((part, k) => add({
    name: key, mesh: meshOf(part), ...(part.cut ? { material: 'cut_' + part.cut } : {}), position: [+x.toFixed(3), o.y ?? 0, +z.toFixed(3)], rotation: quat(yaw), scale: [size, size, size], castShadows: o.shadows ?? true,
    ...(o.solid && k === 0 ? { body: { type: 'static', shape: 'mesh' } } : {}), ...(o.components ? { components: o.components.map(c => ({ ...c })) } : {}) }));
}
const rng = (() => { let s = 20261112; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; })();
const pick = list => list[Math.floor(rng() * list.length)];

add({ name: 'ground', mesh: 'ground', material: 'ground_map', position: [GROUND.centre[0], 0, GROUND.centre[1]], castShadows: false, body: { type: 'static', shape: 'mesh' } });
add({ name: 'beyond', mesh: 'beyond', material: 'beyond', position: [0, -0.05, 0], castShadows: false });

// ---- the wood: a ring round the clearing, thickest at its edge
const trees = ['pine_1', 'pine_2', 'pine_3', 'pine_4', 'pine_5', 'pine_1', 'pine_2', 'pine_3', 'pine_4', 'pine_5', 'pine_bare'];
const stood = [];
let planted = 0;
for (let n = 0; n < 20000 && planted < 760; n++) {
  const angle = rng() * Math.PI * 2, r = CLEARING * 0.8 + Math.pow(rng(), 1.5) * 68, x = Math.cos(angle) * r, z = Math.sin(angle) * r;
  if (edge(x, z) < 1.06) continue;
  // (none where the camera stands: south-east of the clearing)
  if (Math.abs(Math.atan2(z, x) - Math.PI / 4) < 0.62) continue;
  if (stood.some(t => Math.hypot(t[0] - x, t[1] - z) < 2.6)) continue;
  stood.push([x, z]);
  place(pick(trees), x, z, rng() * 360, { scale: 1.1 + rng() * 0.8 });
  planted++;
}

const glow = (x, y, z, size, material = 'lamp_glow', components) => add({ name: 'glow', mesh: 'glow', material, position: [x, y, z], scale: [size, size, size], castShadows: false, ...(components ? { components } : {}) });
layStronghold({ place, add, glow });

for (const file of fs.readdirSync(here).filter(f => /^scene-.+\.mjs$/.test(f)).sort()) (await import('./' + file)).default({ scene, add, place, glow, catalog });
for (const name of ['Profile', 'Game', 'Horde', 'Squad', 'Figures', 'Ordnance', 'Audio', 'TechTree', 'RankTree', 'Blood', 'Dread', 'Marks', 'Works', 'Events', 'GameHud', 'Pointer', 'Menu', 'Settings', 'Medals', 'Ledger'])
  if (fs.existsSync(path.join(root, 'Code', name + '.gs')) || fs.existsSync(path.join(root, 'Code', name + '.gsx'))) add({ name: name.toLowerCase(), position: [0, 0, 0], components: [{ type: name }] });

add({ name: 'camera', position: [0, 0, 0], components: [{ type: 'BaseCamera', Reach: CLEARING + 6, StartDistance: 46 }] });
add({ name: 'lamps', position: [0, 0, 0], components: [{ type: 'SyntyLights' }] });
add({ name: 'ambient occlusion', position: [0, 0, 0], components: [{ type: 'SyntyAmbientOcclusion' }] });
add({ name: 'haze', position: [0, 0, 0], components: [{ type: 'SyntyVolumetrics', Density: 0.02, HazeTop: 3, HeightScale: 7, Range: 110, Near: 2, Strength: 1 }] });
add({ name: 'effects', position: [0, 0, 0], components: [{ type: 'SyntyEffects' }] });

fs.writeFileSync(path.join(root, 'scene.json'), JSON.stringify(scene));
const project = {
  info: { name: 'Base Defense', description: 'Hold the camp. A base-building wave defence on Synty\'s apocalypse packs.' },
  renderpass: [{ type: 'image', name: 'Image', file: 'present.glsl', inputs: [{ channel: 0, type: 'scene', sampler: { filter: 'linear', wrap: 'clamp' } },
    { channel: 1, type: 'texture', src: 'textures/loading.png', sampler: { filter: 'linear', wrap: 'clamp' } }] }],
  sgpu: { ui: { deferred: true, fonts: ['fonts/Anton-Regular.ttf'] }, tickRate: 60, scene: 'scene.json', components: 'Code', physics: { maxMeshTriangles: 524288, maxMeshes: 1024 }, events: { sounds: soundFiles() },
    // where each save slot goes back to when the game starts in a browser (web/js/player.js; launch.ps1 does it natively)
    saves: [
      { slot: 0, component: 'Game', fields: ['SavedPrestige', 'SavedPoints', 'SavedPerks', 'SavedMore0', 'SavedMore1', 'SavedMore2', 'SavedBest'] },
      { slot: 1, component: 'Profile', fields: ['SavedA1', 'SavedB1', 'SavedC1', 'SavedX1', '', '', ''] },
      { slot: 2, component: 'Profile', fields: ['SavedA2', 'SavedB2', 'SavedC2', 'SavedX2', 'SavedY2', 'SavedZ2', 'SavedW2'] },
      { slot: 3, component: 'Profile', fields: ['SavedA3', 'SavedB3', 'SavedC3', 'SavedX3', 'SavedY3', 'SavedZ3', 'SavedW3'] },
    ],
    // the browser build: room for the buffers kernels update with atomics (the blood field, the horde, the squad)
    web: { arenaMB: 256 } },
};
fs.writeFileSync(path.join(root, 'project.json'), JSON.stringify(project, null, 2));
console.log(`scene.json: ${scene.entities.length} entities, ${scene.meshes.length} meshes, ${scene.materials.length} materials, ${planted} trees`);
