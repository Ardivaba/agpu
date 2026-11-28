// scene-sky.mjs — storey 7, the skyline: the play square is a model city on a model-maker's table, which the players
// fly over as helicopters. Its layout is tools/sky-table.mjs (the towers' ring, the spires, the places for cargo) and
// tools/sky-layout.mjs (the streets, the blocks and their lots); the base is printed by tools/sky-art.mjs on six by six
// plates. Every block of houses is one baked mesh, every seat's tower another, each a SkyPiece. The wings are the
// planning office and its exhibition. The table is lit by a grid of high lamps with no fitting, so the air over it is clear.
import fs from 'node:fs';
import path from 'node:path';
import { BACK, MID, WING_MID, SIDE, WING } from './scene-building.mjs';
import { mergeGlb, readGlb, lathe, quad } from './merge-glb.mjs';
import { HALF, ALTITUDE, ROOFS, PAD, SPIRES, DROPS } from './sky-table.mjs';
import { STOREY, SCALE, STREETS, STREET, ROADWAY, PLAZA, EDGE, PALETTE, rgb, RIM, LAMPS, TOWERS, SHAFT, SPIRE_HEIGHTS, BLOCKS, MASTERPLAN, BLUEPRINT, BLUEPRINTS, TITLE, SCREEN, ART, stamp, strayDrops } from './sky-layout.mjs';

export const PLATES = 6, PLATE = HALF * 2 / PLATES;
export { RIM, LAMPS, TOWERS, SPIRE_HEIGHTS };
/** The city's base: this material in every plate's mesh, at the storey's own level. */
export const GROUND = 'sky_ground';
/** A tower's pad is this material, its mark `sky_mark`; the deck its crates stand on hangs this far under the pad. */
export const PAD_MATERIAL = 'sky_pad', DECK = 1.5;

const city = (name, o) => o ? ['city:' + name, o] : 'city:' + name, town = name => 'town:' + name, palm = name => 'palm:' + name, build = name => 'build:' + name, office = name => 'office:' + name, pracer = name => 'pracer:' + name;
const many = (key, maker, stem, count) => Object.fromEntries(Array.from({ length: count }, (_, n) => [`${key}_${n + 1}`, maker(`${stem}_0${n + 1}`)]));
const LIT = { glow: [1.4, 1.4, 1.4] };
export const assets = {
  sk_office_octagon: city('SM_Bld_OfficeOctagon_01', LIT), ...many('sk_office_old_large', n => city(n, LIT), 'SM_Bld_OfficeOld_Large', 2), ...many('sk_office_old_small', n => city(n, LIT), 'SM_Bld_OfficeOld_Small', 2),
  ...many('sk_office_round', n => city(n, LIT), 'SM_Bld_OfficeRound', 4), ...many('sk_office_square', n => city(n, LIT), 'SM_Bld_OfficeSquare', 4),
  sk_cityhall: city('SM_Bld_CityHall_01', LIT), sk_city_spire: city('SM_Bld_Spire_01'), ...many('sk_station', n => city(n, LIT), 'SM_Bld_Station', 3),
  sk_apartment_stack_2: city('SM_Bld_Apartment_Stack_02', LIT), sk_apartment_stack_3: city('SM_Bld_Apartment_Stack_03', LIT), sk_shop_c: city('SM_Bld_Shop_03', LIT),
  sk_tree_3: city('SM_Env_Tree_03'), sk_billboard: city('SM_Prop_Billboard_01', LIT), sk_billboard_roof: city('SM_Prop_Billboard_Roof_01', LIT), sk_water_tower: city('SM_Prop_Water_Tower_01'),
  sk_roof_aircon: city('SM_Prop_Roof_Aircon_01'), sk_roof_access: city('SM_Bld_Roof_Access_01'), sk_satdish: city('SM_Prop_SatDish_01'), sk_car_ambo: city('SM_Veh_Car_Ambo_01', { glow: [3, 3, 3], scale: 0.01 }),
  sk_church: town('SM_Bld_Church_01'), ...many('sk_house', town, 'SM_Bld_House_Preset', 6), sk_town_fountain: town('SM_Prop_Fountain_01'),
  sk_bus: town('SM_Veh_Bus_01'), sk_schoolbus: town('SM_Veh_SchoolBus_01'), sk_firetruck: town('SM_Veh_Firetruck_01'), sk_truck: town('SM_Veh_Truck_01'), sk_toytrain: town('SM_Prop_ToyTrain_01'),
  sk_tree_large: town('SM_Env_Tree_Large_01'), sk_tree_pine: town('SM_Env_Tree_Pine_01'), sk_tree_tall: town('SM_Env_Tree_Tall_01'), sk_town_tree_1: town('SM_Env_Tree_01'), sk_streetlamp: town('SM_Prop_Streetlamp_01'),
  sk_playground_fort: town('SM_Prop_Playground_Fort_01'), sk_playground_slide: town('SM_Prop_Playground_Slide_01'), sk_playground_swing: town('SM_Prop_Playground_Swing_01'),
  sk_workbench: town('SM_Prop_Workbench_01'), sk_toolboard: town('SM_Prop_ToolBoard_01_Combined'), sk_toolcabinet: town('SM_Prop_ToolCabinet_01'), sk_toolbox: town('SM_Item_ToolBox_01'),
  sk_helipad: palm('SM_Prop_Helipad_01'), sk_ferris: palm('SM_Prop_Ferris_Wheel_01'), sk_lighthouse: palm('SM_Bld_Lighthouse_01'), sk_palm_fountain: palm('SM_Prop_Fountain_01'), sk_pavilion: palm('SM_Prop_Pavilion_01'),
  sk_palm_billboard: palm('SM_Prop_Billboard_01'), sk_palm_tree: palm('SM_Env_Tree_Palm_01'), sk_palm_lamp: palm('SM_Prop_Street_Lamp_01'),
  sk_crane: build('SM_Bld_Crane_01'), sk_crane_top: build('SM_Bld_Crane_Top_01'), sk_crane_section: build('SM_Bld_Crane_Section_01'), sk_crane_hook: build('SM_Bld_Crane_Hook_01'),
  ...many('sk_plans', build, 'SM_Prop_Plans', 6), sk_trestle: build('SM_Prop_Trestle_Table_01'), sk_survey: build('SM_Prop_Survey_Tool_01'), sk_spirit_level: build('SM_Item_Spirit_Level_01'), sk_tape_measure: build('SM_Item_Tape_Measure_01'),
  sk_paint_can: build('SM_Prop_Paint_Can_Open_White_01'), sk_paint_bucket: build('SM_Prop_Paint_Bucket_Open_01'), sk_paint_brush: build('SM_Item_Paint_Brush_01'), sk_build_poster: build('SM_Prop_Poster_01'),
  sk_drafting: office('SM_Prop_Table_Drafting_01'), sk_whiteboard_1: office('SM_Prop_Whiteboard_01'), sk_whiteboard_2: office('SM_Prop_Whiteboard_02'), ...many('sk_corkboard', office, 'SM_Prop_CorkBoard', 3),
  sk_chart: office('SM_Prop_Presentation_Chart_01'), sk_projector_screen: office('SM_Prop_ProjectorScreen_01'), sk_rolling_tv: office('SM_Prop_Rolling_TV_01'), sk_ruler: office('SM_Prop_Ruler_01'),
  sk_scissors: office('SM_Prop_Scissors_01'), sk_pencilcup: office('SM_Prop_PencilCup_01'), sk_stool: office('SM_Prop_Chair_08'), sk_sculpture: office('SM_Prop_Sculpture_01'), sk_printer_3d: office('SM_Prop_Printer_3D_01'),
  sk_tripod: office('SM_Prop_Camera_Tripod_01'), sk_paper_roll: office('SM_Prop_PaperRoll_01'), sk_table_conference: office('SM_Prop_Table_Conference_01'), sk_benchseat: office('SM_Prop_Benchseat_01'),
  sk_screen_1: pracer('SM_Prop_Screen_01'), sk_screen_2: pracer('SM_Prop_Screen_02'), sk_screenwall: pracer('SM_Prop_Screenwall_01'), sk_antenna_1: pracer('SM_Prop_Antenna_01'), sk_antenna_2: pracer('SM_Prop_Antenna_02'),
  sk_pr_spotlight: pracer('SM_Prop_Spotlight_01'), sk_pr_tower: pracer('SM_Bld_Tower_01'), sk_pr_watertower: pracer('SM_Bld_WaterTower_01'), sk_pr_bus: pracer('SM_Prop_Veh_Bus_01'), sk_pr_car: pracer('SM_Prop_Veh_Car_01'), sk_pr_taxi: pracer('SM_Prop_Veh_Taxi_01'),
};

const WOOD = { color: rgb(PALETTE.wood), roughness: 0.6, name: 'sky_wood' }, DARK_WOOD = { color: [0.2, 0.125, 0.065], roughness: 0.55, name: 'sky_wood_dark' }, BRASS = { color: [0.72, 0.56, 0.24], roughness: 0.3, metallic: 0.8, name: 'sky_brass' };
const STEEL = { color: [0.55, 0.58, 0.62], roughness: 0.35, metallic: 0.7, name: 'sky_steel' }, CONCRETE = { color: [0.74, 0.73, 0.7], roughness: 0.85, name: 'sky_concrete' }, WHITE = { color: [1, 1, 1], roughness: 0.6, name: 'sky_mark' };
const PAD_TOP = { color: [0.2, 0.21, 0.23], roughness: 0.8, name: PAD_MATERIAL }, GLASS = { color: [0.35, 0.55, 0.7], roughness: 0.15, metallic: 0.4, emissive: [0.25, 0.4, 0.5], name: 'sky_glass' };
const WINDOW = { color: [1, 0.9, 0.6], roughness: 1, emissive: [3.2, 2.6, 1.4], name: 'sky_window' }, BULB = { color: [1, 0.86, 0.55], roughness: 1, emissive: [5, 3.8, 1.9], name: 'sky_bulb' }, COPPER = { color: [0.3, 0.56, 0.47], roughness: 0.55, name: 'sky_copper' };
const fix = v => +v.toFixed(3);
const S1 = Math.SQRT1_2;

export default function ({ scene, add, place, box, sheet, lamp, material, level, catalog, quat, root, KIT }) {
  const Y = level(STOREY);
  const stamped = path.join(root, KIT, ART.stamp);
  if (!fs.existsSync(stamped)) { console.log('build: the skyline has no art yet (node tools/sky-art.mjs), the skyline is left out'); return; }
  if (JSON.parse(fs.readFileSync(stamped, 'utf8')).stamp !== stamp()) console.log('build: the model city has moved since its art was drawn: node tools/sky-art.mjs');
  for (const [x, z] of strayDrops()) console.log(`build: the place for cargo at ${x}, ${z} is not on a street of the model city (tools/sky-layout.mjs)`);

  const random = (() => { let s = 40977; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; })();
  const any = list => list[Math.floor(random() * list.length)];
  const mesh = (name, items) => {
    if (scene.meshes.some(m => m.name === name)) return name;
    const file = `${KIT}/${name}.glb`;
    mergeGlb(path.join(root, file), name, items.filter(Boolean));
    scene.meshes.push({ name, gltf: file });
    return name;
  };
  const FALLS = [{ type: 'FloorPiece', Storey: STOREY }], THROWN = [{ type: 'SkyPiece' }];
  /** A custom mesh at (x, z), `y` over the table, thrown when the storey breaks unless o.components says otherwise. */
  const part = (name, meshName, x, y, z, yaw = 0, o = {}) => add({ name, mesh: meshName, position: [fix(x), fix(Y + y), fix(z)], rotation: quat(yaw), scale: [1, 1, 1], castShadows: o.shadows ?? true,
    ...(o.components === null ? {} : { components: (o.components || THROWN).map(c => ({ ...c })) }) });
  const solid = key => (catalog[key]?.parts || []).filter(p => !p.cut).map(p => path.join(root, p.glb));
  const missing = key => { if (!catalog[key]) place(key, 0, 0); return !catalog[key]; };
  /** A model as items of a baked mesh, stretched to a box: `size` metres along x, y, z about (cx, cz), its foot at y0. */
  const fitted = (key, cx, cz, yaw, size, y0 = 0, o = {}) => {
    if (missing(key)) return [];
    const a = catalog[key], turned = Math.round(yaw / 90) % 2 !== 0, turn = yaw * Math.PI / 180;
    const s = [(turned ? size[2] : size[0]) / (a.max[0] - a.min[0]), size[1] / (a.max[1] - a.min[1]), (turned ? size[0] : size[2]) / (a.max[2] - a.min[2])];
    const mx = (a.min[0] + a.max[0]) / 2 * s[0], mz = (a.min[2] + a.max[2]) / 2 * s[2];
    return shaped(key, [cx - (mx * Math.cos(turn) + mz * Math.sin(turn)), y0 - a.min[1] * s[1], cz - (-mx * Math.sin(turn) + mz * Math.cos(turn))], yaw, s, o);
  };
  /** A model as items at its own origin (x, z), scaled evenly, its foot at y0. */
  const scaled = (key, x, z, yaw, s, y0 = 0, o = {}) => missing(key) ? [] : shaped(key, [x, y0 - Math.max(catalog[key].min[1], -0.02 / s) * s, z], yaw, [s, s, s], o);
  /** o.lit: every window of the model's own texture lit this bright (the night pack's towers, dim as they come). */
  const shaped = (key, at, yaw, s, o) => solid(key).flatMap(glb => o.lit
    ? readGlb(glb).map(p => ({ prim: p, at, yaw, scale: s, name: `${p.material.name}_lit`, color: p.material.color.slice(0, 3).map(v => v * (o.shade ?? 1)), roughness: 0.3, metallic: 0.2, uri: p.material.uri, emissive: [o.lit, o.lit, o.lit * 0.9], emissiveUri: p.material.emissiveUri || p.material.uri }))
    : [{ glb, at, yaw, scale: s, ...(o.tint ? { tint: o.tint } : {}) }]);
  /** Items gathered about an origin: what a block's or a street's mesh is baked from. */
  const group = (ox, oz) => { const items = []; return { items, put: list => { for (const item of [].concat(list)) if (item) items.push({ ...item, at: [item.at[0] - ox, item.at[1], item.at[2] - oz] }); } }; };
  const clearOf = (x, z, places, reach) => places.every(([px, pz]) => Math.hypot(x - px, z - pz) > reach);

  // ---- the base: six by six plates, each printed with its square of the city ----
  for (let j = 0; j < PLATES; j++) for (let i = 0; i < PLATES; i++) {
    const h = PLATE / 2, u0 = i / PLATES, u1 = (i + 1) / PLATES, v0 = j / PLATES, v1 = (j + 1) / PLATES;
    const plate = mesh(`sky_set_plate_${i}${j}`, [
      { box: [PLATE, 0.3, PLATE], at: [0, -0.16, 0], ...DARK_WOOD },
      { prim: quad([[-h, 0, -h], [h, 0, -h], [h, 0, h], [-h, 0, h]], [[u0, v0], [u1, v0], [u1, v1], [u0, v1]], [0, 1, 0]), at: [0, 0, 0], uri: ART.ground, roughness: 0.82, name: GROUND },
    ]);
    part('sky table', plate, -HALF + (i + 0.5) * PLATE, 0, -HALF + (j + 0.5) * PLATE, 0, { shadows: false, components: FALLS });
  }

  // ---- the blocks: every lot's house inside its lot and under its height, a block one mesh ----
  const TALL = ['sk_office_square_1', 'sk_office_square_3', 'sk_office_old_small_2', 'sk_office_round_1', 'sk_office_round_3', 'sk_office_old_large_2'], SQUAT = ['sk_office_square_2', 'sk_office_square_4'];
  const SHOPS = ['st_shop_a', 'st_shop_b', 'st_shop_d', 'st_shop_e', 'st_shop_f'], STACKS = ['st_apartment_stack', 'sk_apartment_stack_2', 'sk_apartment_stack_3'], FLATS = ['st_apartment_a', 'st_apartment_c'];
  const TREES = ['sk_tree_3', 'sk_town_tree_1', 'sk_tree_pine', 'st_tree'], CARS = ['sk_pr_car', 'sk_pr_taxi', 'sk_pr_car', 'sk_pr_taxi', 'sk_pr_car', 'sk_pr_bus'], TINTS = [[1, 1, 1], [1, 0.55, 0.5], [0.55, 0.75, 1], [1, 0.9, 0.5], [0.6, 0.95, 0.7], [0.9, 0.9, 0.95]];
  const tree = (x, z, size = 1) => scaled(any(TREES), x, z, random() * 360, SCALE * size * (0.85 + random() * 0.4));
  const car = (x, z, yaw, key = any(CARS)) => scaled(key, x, z, yaw, SCALE, 0, /taxi|bus/.test(key) ? {} : { tint: any(TINTS) });
  const YAW = { '+z': 0, '+x': 90, '-z': 180, '-x': 270 };
  const house = lot => {
    const g = 0.07, w = lot.x1 - lot.x0 - g * 2, d = lot.z1 - lot.z0 - g * 2, cx = (lot.x0 + lot.x1) / 2, cz = (lot.z0 + lot.z1) / 2, high = lot.high, spare = Math.min(lot.cap, ROOFS - 0.1) - high, out = [];
    if (lot.use === 'green') { for (let n = 0; n < Math.max(2, Math.round(w * d * 1.6)); n++) out.push(...tree(lot.x0 + 0.3 + random() * (w - 0.5), lot.z0 + 0.3 + random() * (d - 0.5), lot.cap < 1 ? 0.7 : 1)); return out; }
    if (lot.use === 'parking') { for (let x = lot.x0 + 0.5; x < lot.x1 - 0.3; x += 0.4) if (random() < 0.7) out.push(...car(x, lot.z0 + 0.52, random() < 0.5 ? 0 : 180)); return out; }
    if (lot.use === 'office') {
      const squat = high < 2.7, key = any(squat ? SQUAT : TALL), floors = squat && high > 1.7 ? 2 : 1;
      for (let n = 0; n < floors; n++) out.push(...fitted(key, cx, cz, Math.floor(random() * 4) * 90, [w, high / floors, d], n * high / floors));
      if (squat) out.push({ box: [w - 0.04, 0.04, d - 0.04], at: [cx, high - 0.02, cz], ...CONCRETE });
      const roll = random();
      if (spare > 0.56 && roll < 0.35) out.push(...scaled('sk_billboard_roof', cx, cz, any([0, 90]), SCALE, high));
      else if (spare > 0.95 && roll < 0.5) out.push(...scaled('sk_water_tower', cx + w * 0.18, cz - d * 0.18, 0, SCALE, high));
      else if (spare > 0.5 && roll < 0.75) out.push(...scaled('sk_roof_access', cx - w * 0.15, cz, any([0, 90, 180]), SCALE, high));
      if (spare > 0.12) out.push(...scaled('sk_roof_aircon', cx + w * 0.2, cz + d * 0.2, any([0, 90]), SCALE, high), ...scaled('sk_roof_aircon', cx - w * 0.22, cz + d * 0.24, 0, SCALE, high));
      return out;
    }
    if (lot.use === 'glass') {
      out.push(...fitted(any(TALL), cx, cz, Math.floor(random() * 4) * 90, [w, high, d], 0, { tint: any([[0.5, 0.72, 1], [0.55, 0.9, 0.95], [0.75, 0.8, 1]]) }));
      if (spare > 0.3) out.push(...scaled('sk_satdish', cx, cz, random() * 360, SCALE, high));
      return out;
    }
    // a terrace: shops under flats, a house every five of the model's metres along the street it faces
    const yaw = YAW[lot.faces] ?? 0, alongX = yaw % 180 === 0, front = alongX ? w : d, deep = alongX ? d : w, count = Math.max(1, Math.round(front / (5.4 * SCALE))), each = front / count;
    const shop = 3.1 * SCALE, roof = 0.5 * SCALE, floors = Math.max(1, Math.round((high - shop - roof) / (3 * SCALE))), rise = (high - shop - roof) / floors;
    for (let n = 0; n < count; n++) {
      const t = -front / 2 + (n + 0.5) * each, x = alongX ? cx + t : cx, z = alongX ? cz : cz + t, size = h => alongX ? [each, h, deep] : [deep, h, each];
      out.push(...fitted(any(SHOPS), x, z, yaw, size(shop)));
      let up = shop;
      for (let f = floors; f > 0;) { const three = f >= 3; out.push(...fitted(any(three ? STACKS : FLATS), x, z, yaw, size(rise * (three ? 3 : 1)), up)); up += rise * (three ? 3 : 1); f -= three ? 3 : 1; }
      out.push(...fitted('st_apartment_roof', x, z, yaw, size(roof), up));
    }
    return out;
  };
  const corner = block => {
    const cx = (block.x0 + block.x1) / 2, cz = (block.z0 + block.z1) / 2, out = [];
    if (block.kind === 'park') {
      out.push(...scaled('sk_pavilion', cx + 0.5, cz - 0.6, 30, SCALE), ...scaled('sk_playground_fort', cx - 0.9, cz - 1.0, 0, SCALE), ...scaled('sk_playground_slide', cx - 0.3, cz - 1.25, 90, SCALE), ...scaled('sk_playground_swing', cx - 1.2, cz - 0.3, 20, SCALE));
      for (let n = 0; n < 14; n++) { const x = block.x0 + 0.35 + random() * 2.8, z = block.z0 + 0.35 + random() * 2.8; if (Math.hypot(x - (block.x0 + 1), z - (block.z1 - 0.95)) > 0.75 && Math.hypot(x - cx - 0.5, z - cz + 0.6) > 0.9 && Math.hypot(x - cx + 0.8, z - cz + 0.9) > 0.7) out.push(...tree(x, z, 0.9)); }
      for (const [x, z, yaw] of [[cx + 0.9, cz + 0.5, 200], [cx - 0.4, cz + 0.1, 120]]) out.push(...scaled('st_park_bench', x, z, yaw, SCALE));
    } else if (block.kind === 'civic') {
      out.push(...fitted('sk_church', block.x0 + 0.95, cz - 0.35, 0, [1.5, 2.7, 2.2]), ...fitted('sk_cityhall', block.x1 - 1.0, block.z1 - 0.95, 0, [1.75, 0.95, 1.5]), ...scaled('sk_palm_fountain', block.x1 - 0.95, block.z0 + 0.8, 0, SCALE));
      for (const [x, z] of [[block.x0 + 0.4, block.z1 - 0.4], [block.x0 + 1.1, block.z1 - 0.35], [block.x1 - 0.3, block.z0 + 1.6], [block.x1 - 1.7, block.z0 + 0.35]]) out.push(...tree(x, z));
    } else if (block.kind === 'fair') {
      out.push(...fitted('sk_ferris', cx + 0.2, cz - 0.45, 20, [3.0, 3.5, 1.25]), ...scaled('st_hotdog_stand', block.x0 + 0.6, block.z1 - 0.55, 150, SCALE), ...scaled('st_food_trailer', block.x0 + 1.5, block.z1 - 0.5, 180, SCALE), ...scaled('st_hotdog_stand', block.x1 - 0.5, block.z1 - 0.5, 200, SCALE));
      for (const [x, z] of [[block.x0 + 0.35, block.z0 + 0.4], [block.x1 - 0.35, block.z0 + 0.35], [block.x0 + 0.4, cz + 0.4]]) out.push(...tree(x, z));
    } else {
      out.push(...fitted('sk_station_3', cx, block.z1 - 0.75, 180, [2.6, 1.0, 1.0]), ...scaled('sk_water_tower', block.x1 - 0.45, block.z1 - 0.5, 0, SCALE));
      ['sk_pr_bus', 'sk_schoolbus', 'sk_pr_bus', 'sk_firetruck', 'sk_pr_bus'].forEach((key, n) => { out.push(...scaled(key, block.x0 + 0.61 + n * 0.62, block.z0 + 1.1, n % 2 ? 0 : 180, SCALE)); });
    }
    return out;
  };
  for (const block of BLOCKS) {
    const cx = (block.x0 + block.x1) / 2, cz = (block.z0 + block.z1) / 2, g = group(cx, cz);
    if (block.kind === 'built') for (const lot of block.lots) g.put(house(lot)); else g.put(corner(block));
    if (g.items.length) part('sky block', mesh(`sky_set_block_${block.i}${block.j}`, g.items), cx, 0, cz);
  }

  // ---- the streets: lamps and trees along the pavements, traffic on the roadways, parapets where they cross the canal; a street's half one mesh ----
  const KERB = ROADWAY / 2 + 0.24, LANE = ROADWAY / 4 + 0.02, shore = -HALF + EDGE, track = HALF - EDGE;
  const lampPost = (x, z, yaw) => [...scaled('sk_streetlamp', x, z, yaw, SCALE), { box: [0.06, 0.035, 0.06], at: [x + Math.sin(yaw * Math.PI / 180) * 1.5 * SCALE, 4.25 * SCALE, z + Math.cos(yaw * Math.PI / 180) * 1.5 * SCALE], ...BULB }];
  let vehicles = 0;
  for (const s of STREETS) for (const along of [0, 1]) for (const end of [-1, 1]) {
    const at = (t, e) => along ? [e, t] : [t, e], origin = at(end * HALF / 2, s), g = group(...origin);
    const from = end < 0 ? shore + 0.2 : 0.01, to = end < 0 ? -0.01 : track - 0.2;
    const open = (x, z, reach) => Math.hypot(x, z) > PLAZA + reach && clearOf(x, z, DROPS, 0.75 + reach) && STREETS.every(q => Math.abs((along ? z : x) - q) > STREET / 2 + reach);
    for (let t = from + 0.5, n = 0; t < to; t += 1.15, n++) {
      const side = n % 2 ? 1 : -1, [x, z] = at(t, s + side * KERB);
      if (!open(x, z, 0.1)) continue;
      g.put(n % 3 === 2 ? tree(x, z, 0.8) : lampPost(x, z, (along ? 90 : 0) + (side > 0 ? 180 : 0) + (along ? 180 : 0)));
    }
    for (let t = from + 1.2; t < to - 0.6; t += 1.5 + random() * 1.6) {
      const lane = random() < 0.5 ? 1 : -1, [x, z] = at(t, s + lane * LANE);
      if (!open(x, z, 0.75) || random() < 0.25) continue;
      const heading = (along ? 0 : 90) + (lane > 0 === !!along ? 180 : 0);
      g.put(vehicles++ % 9 === 4 ? scaled(any(['st_car_police', 'sk_car_ambo', 'st_car_van']), x, z, heading, SCALE) : car(x, z, heading));
    }
    if (end < 0) for (const side of [-1, 1]) g.put({ box: along ? [0.1, 0.16, EDGE] : [EDGE, 0.16, 0.1], at: [...at(-HALF + EDGE / 2, s + side * (ROADWAY / 2 + 0.08)).slice(0, 1), 0.08, ...at(-HALF + EDGE / 2, s + side * (ROADWAY / 2 + 0.08)).slice(1)], ...CONCRETE });
    if (g.items.length) part('sky street', mesh(`sky_set_street_${STREETS.indexOf(s)}${along}${end < 0 ? 'a' : 'b'}`, g.items), origin[0], 0, origin[1]);
  }
  // a train on each of the two lines
  const RAIL = (track + HALF) / 2 + 0.05, train = [0, 1, 2].flatMap(n => scaled('sk_toytrain', 0, (n - 1) * 1.02, 0, 2.5, 0.02));
  part('sky train', mesh('sky_set_train', train), 3.6, 0, RAIL, 90); part('sky train', mesh('sky_set_train', train), RAIL, 0, -3.2, 0);

  // ---- the eight towers: a seat's home, its shaft under a round pad at the flying height, the seat's colour worn by SkyPiece ----
  const SHAFTS = ['sk_office_square_1', 'sk_office_round_1', 'sk_office_old_large_2', 'sk_office_square_2', 'sk_office_square_3', 'sk_office_round_3', 'sk_office_old_small_2', 'sk_office_old_small_1'];
  const ROOF = ALTITUDE - 0.3, DECK_AT = SHAFT / 2 * Math.SQRT2 + 0.05, CRATE = 0.27;
  TOWERS.forEach(([tx, tz], k) => {
    const round = /round|octagon/.test(SHAFTS[k]), items = [];
    if (SHAFTS[k] === 'sk_office_square_2') for (let n = 0; n < 4; n++) items.push(...fitted(n % 2 ? 'sk_office_square_4' : SHAFTS[k], 0, 0, n * 90, [SHAFT, ROOF / 4, SHAFT], n * ROOF / 4));
    else items.push(...fitted(SHAFTS[k], 0, 0, k * 90, [SHAFT + (round ? 0.3 : 0), ROOF, SHAFT + (round ? 0.3 : 0)]));
    // the seat's colour at full strength: white fins up the shaft, a white band under the pad, the pad's ring and its H
    if (!round) for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) items.push({ box: [0.2, ROOF, 0.2], at: [sx * (SHAFT / 2), ROOF / 2, sz * (SHAFT / 2)], ...WHITE });
    else for (let n = 0; n < 8; n++) { const a = n * Math.PI / 4 + 0.39; items.push({ box: [0.16, ROOF, 0.16], at: [Math.sin(a) * (SHAFT / 2 + 0.16), ROOF / 2, Math.cos(a) * (SHAFT / 2 + 0.16)], yaw: a * 180 / Math.PI, ...WHITE }); }
    items.push({ prim: lathe([[SHAFT * 0.62, ROOF - 0.5], [SHAFT * 0.78, ROOF - 0.5], [SHAFT * 0.78, ROOF - 0.12], [SHAFT * 0.62, ROOF - 0.12]], round ? 32 : 4), at: [0, 0, 0], yaw: round ? 0 : 45, ...WHITE });
    items.push({ prim: lathe([[0, ROOF], [SHAFT * 0.6, ROOF], [PAD, ALTITUDE - 0.1], [PAD, ALTITUDE], [0, ALTITUDE]], 40), at: [0, 0, 0], ...PAD_TOP });
    items.push({ prim: lathe([[PAD - 0.08, ALTITUDE + 0.006], [PAD - 0.26, ALTITUDE + 0.006]], 40), at: [0, 0, 0], ...WHITE });
    for (const [x, z, w, d] of [[-0.42, 0, 0.2, 1.24], [0.42, 0, 0.2, 1.24], [0, 0, 0.84, 0.2]]) items.push({ box: [w, 0.012, d], at: [(x * S1 + z * S1), ALTITUDE + 0.008, (-x * S1 + z * S1)], yaw: 45, ...WHITE });
    // a mast on the pad's far side (thin: the only thing over the flying height), the deck its crates are stacked on toward the camera
    items.push({ box: [0.035, 1.0, 0.035], at: [-S1 * (PAD - 0.12), ALTITUDE + 0.5, -S1 * (PAD - 0.12)], ...STEEL }, { box: [0.09, 0.09, 0.09], at: [-S1 * (PAD - 0.12), ALTITUDE + 1.04, -S1 * (PAD - 0.12)], ...STEEL });
    items.push({ box: [1.3, 0.08, 0.62], at: [S1 * (DECK_AT + 0.26), ALTITUDE - DECK - 0.04, S1 * (DECK_AT + 0.26)], yaw: 45, ...STEEL }, { box: [1.3, 0.3, 0.05], at: [S1 * (DECK_AT + 0.56), ALTITUDE - DECK + 0.15, S1 * (DECK_AT + 0.56)], yaw: 45, ...WHITE });
    for (const side of [-0.6, 0.6]) items.push({ box: [0.06, 0.06, 0.9], at: [S1 * DECK_AT + side * S1, ALTITUDE - DECK - 0.3, S1 * DECK_AT - side * S1], yaw: 45, pitch: 35, ...STEEL });
    part(`sky tower ${k}`, mesh(`sky_set_tower_${k}`, items), tx, 0, tz, 0, { components: [{ type: 'SkyPiece', Kind: 1, Seat: k }] });
    [[-1, 0, 1], [0, 0, 3], [1, 0, 5], [-0.5, 1, 8], [0.5, 1, 12]].forEach(([across, row, needs]) => {
      const f = DECK_AT + 0.24, x = tx + S1 * f + S1 * across * (CRATE + 0.04), z = tz + S1 * f - S1 * across * (CRATE + 0.04);
      place('st_build_crate', x, z, 45 + across * 9, { y: Y + ALTITUDE - DECK + row * CRATE, scale: CRATE / 0.82, name: `sky tally ${k}`, components: [{ type: 'SkyPiece', Kind: 2, Seat: k, Needs: needs }] });
    });
  });

  // ---- the five spires: taller than the flying height, each inside its radius there, slender above it ----
  const spire = (n, items) => part('sky spire', mesh(`sky_set_spire_${n}`, items), SPIRES[n][0], 0, SPIRES[n][1]);
  const lit = (y0, y1, r, segments = 24) => ({ prim: lathe([[r, y0], [r, y1]], segments), at: [0, 0, 0], ...WINDOW });
  /** A slab of glass from y0 to y1: steel at every floor, a floor lit here and there. */
  const slab = (cx, cz, w, d, y0, y1, seed = 0) => { const out = [{ box: [w, y1 - y0, d], at: [cx, (y0 + y1) / 2, cz], ...GLASS }, { box: [w + 0.04, 0.06, d + 0.04], at: [cx, y1, cz], ...STEEL }]; for (let y = y0 + 0.5, n = seed; y < y1 - 0.2; y += 0.5, n++) out.push({ box: [w + 0.03, 0.035, d + 0.03], at: [cx, y, cz], ...STEEL }, (n * 7 + seed) % 3 === 0 ? { box: [w + 0.012, 0.2, d + 0.012], at: [cx, y + 0.25, cz], ...WINDOW } : null); return out; };
  /** The same, round, narrowing from r0 to r1. */
  const column = (r0, r1, y0, y1) => { const out = [{ prim: lathe([[r0, y0], [r1, y1]], 28), at: [0, 0, 0], ...GLASS }]; for (let y = y0 + 0.5, n = 0; y < y1; y += 0.5, n++) { const r = r0 + (r1 - r0) * (y - y0) / (y1 - y0); out.push({ prim: lathe([[r + 0.015, y], [r + 0.015, y + 0.04]], 28), at: [0, 0, 0], ...STEEL }, n % 3 === 1 ? lit(y + 0.14, y + 0.36, r + 0.008, 28) : null); } return out; };
  if (SPIRES.length >= 5) {
    const [H0, H1, H2, H3, H4] = SPIRE_HEIGHTS, R = SPIRES.map(s => s[2]);
    // the landmark in the middle: a round tower on a podium, a saucer deck, a needle
    spire(0, [...fitted('sk_office_octagon', 0, 0, 0, [R[0] * 1.9, 1.4, R[0] * 1.9]), ...[0, 1].flatMap(n => fitted('sk_office_round_1', 0, 0, n * 45, [R[0] * 1.35, (H0 - 5.2) / 2, R[0] * 1.35], 1.4 + n * (H0 - 5.2) / 2)),
      { prim: lathe([[R[0] * 0.55, H0 - 4.2], [R[0] * 0.95, H0 - 3.85], [R[0] * 0.95, H0 - 3.7], [R[0] * 0.5, H0 - 3.4], [0, H0 - 3.4]], 32), at: [0, 0, 0], ...STEEL }, lit(H0 - 3.84, H0 - 3.72, R[0] * 0.96, 32),
      ...fitted('sk_city_spire', 0, 0, 0, [0.5, 3.4, 0.5], H0 - 3.4), lit(1.4, 1.5, R[0] * 0.97, 8)]);
    // a clock tower: brick, four faces, a copper roof
    const face = SCALE * 5.2;
    spire(1, [...fitted('sk_office_old_small_2', 0, 0, 0, [R[1] * 1.3, H1 - 3.1, R[1] * 1.3]), { box: [R[1] * 1.45, 1.5, R[1] * 1.45], at: [0, H1 - 2.35, 0], color: [0.86, 0.8, 0.68], roughness: 0.8, name: 'sky_stone' },
      ...[0, 90, 180, 270].flatMap(yaw => fitted('wr_clock_1', Math.sin(yaw * Math.PI / 180) * (R[1] * 0.725 + 0.03), Math.cos(yaw * Math.PI / 180) * (R[1] * 0.725 + 0.03), yaw, yaw % 180 ? [0.06, face, face] : [face, face, 0.06], H1 - 2.35 - face / 2)),
      { prim: lathe([[R[1] * 1.08, H1 - 1.6], [0.06, H1 - 0.3], [0.03, H1], [0, H1]], 4), at: [0, 0, 0], yaw: 45, ...COPPER }]);
    // twin slabs of glass with two bridges between them
    spire(2, [{ box: [R[2] * 1.75, 0.5, R[2] * 1.0], at: [0, 0.25, 0], ...CONCRETE }, ...slab(-R[2] * 0.44, 0, R[2] * 0.7, R[2] * 0.8, 0.5, H2, 0), ...slab(R[2] * 0.44, 0, R[2] * 0.7, R[2] * 0.8, 0.5, H2 - 1.4, 1),
      { box: [R[2] * 0.3, 0.26, R[2] * 0.4], at: [0, H2 * 0.62, 0], ...GLASS }, { box: [R[2] * 0.3, 0.26, R[2] * 0.4], at: [0, H2 * 0.8, 0], ...GLASS }, { box: [0.03, 0.9, 0.03], at: [-R[2] * 0.44, H2 + 0.45, 0], ...STEEL }]);
    // a tower going up: bare floors on columns, a crane over it
    const floors = [], bare = R[3] * 1.2, top = 7.2, mast = R[3] * 0.52;
    for (let y = 0.6; y <= top; y += 0.6) floors.push({ box: [bare, 0.07, bare], at: [-0.1, y, -0.1], ...CONCRETE });
    for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1], [0, 0]]) floors.push({ box: [0.09, top, 0.09], at: [-0.1 + sx * (bare / 2 - 0.08), top / 2, -0.1 + sz * (bare / 2 - 0.08)], ...CONCRETE });
    floors.push(...slab(-0.1, -0.1, bare * 0.9, bare * 0.9, 0, 3.6, 2));
    spire(3, [...floors, ...fitted('sk_crane', mast, mast, 0, [0.42, H3 - 1.1, 0.42]), ...scaled('sk_crane_top', mast, mast, 215, 0.085, H3 - 1.1 + 1.1 * 0.085)]);
    // a needle of glass under a steel crown
    spire(4, [...column(R[4] * 0.68, R[4] * 0.6, 0, H4 - 2), { prim: lathe([[R[4] * 0.66, H4 - 2], [R[4] * 0.8, H4 - 1.7], [R[4] * 0.5, H4 - 1.2], [0.1, H4 - 1], [0.04, H4], [0, H4]], 24), at: [0, 0, 0], ...STEEL }, lit(H4 - 1.72, H4 - 1.62, R[4] * 0.81)]);
  }

  // ---- the rim: wood with a brass edge; on the camera's two sides the table's apron hangs under it ----
  const apron = (long, z) => ({ prim: quad([[-long / 2, -RIM.drop, z], [long / 2, -RIM.drop, z], [long / 2, 0, z], [-long / 2, 0, z]], [[0, 1], [1, 1], [1, 0], [0, 0]], [0, 0, 1]), at: [0, 0, 0], uri: ART.apron, roughness: 0.6, name: 'sky_apron' });
  const rim = (long, open) => mesh(`sky_set_rim_${open ? 'open' : 'room'}`, [
    { box: [long, RIM.high, RIM.wide], at: [0, RIM.high / 2, 0], ...WOOD }, { box: [long, 0.025, 0.08], at: [0, RIM.high + 0.012, -RIM.wide / 2 + 0.06], ...BRASS }, { box: [long, 0.025, 0.08], at: [0, RIM.high + 0.012, RIM.wide / 2 - 0.06], ...BRASS },
    ...(open ? [{ box: [long, RIM.drop, RIM.wide - 0.1], at: [0, -RIM.drop / 2, -0.05], ...DARK_WOOD }, apron(long, RIM.wide / 2 - 0.098), { box: [long, 0.08, RIM.wide + 0.06], at: [0, -RIM.drop + 0.04, 0], ...STEEL }] : []),
  ]);
  const OUT = HALF + RIM.wide / 2;
  for (let k = 0; k < PLATES; k++) {
    const t = -HALF + (k + 0.5) * PLATE;
    part('sky rim', rim(PLATE, true), t, 0, OUT, 0, { components: FALLS }); part('sky rim', rim(PLATE, true), OUT, 0, t, 90, { components: FALLS });
    part('sky rim', rim(PLATE, false), t, 0, -OUT, 180, { components: FALLS }); part('sky rim', rim(PLATE, false), -OUT, 0, t, 270, { components: FALLS });
  }
  const post = open => mesh(`sky_set_rim_corner_${open ? 'open' : 'room'}`, [{ box: [RIM.wide + 0.08, RIM.high + 0.05, RIM.wide + 0.08], at: [0, (RIM.high + 0.05) / 2, 0], ...DARK_WOOD }, { box: [RIM.wide + 0.14, 0.035, RIM.wide + 0.14], at: [0, RIM.high + 0.07, 0], ...BRASS },
    ...(open ? [{ box: [RIM.wide + 0.08, RIM.drop, RIM.wide + 0.08], at: [0, -RIM.drop / 2, 0], ...DARK_WOOD }] : [])]);
  for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) part('sky rim corner', post(sx > 0 || sz > 0), sx * OUT, 0, sz * OUT, 0, { components: FALLS });
  material('sky_steel_dark', { color: [0.16, 0.17, 0.19, 1], roughness: 0.45, metallic: 0.7 });
  for (let n = 0; n < 4; n++) box('corner post', [OUT, Y - RIM.drop - (14 - RIM.drop) / 8 - n * (14 - RIM.drop) / 4, OUT], [0.7, (14 - RIM.drop) / 4, 0.7], 'sky_steel_dark', { components: FALLS });

  // ---- the planning office on the wings: a pale floor, white walls, the master plan and the blueprints, the drawing boards, the model-makers' benches ----
  material('sky_floor', { color: [0.3, 0.29, 0.27, 1], roughness: 0.4 });
  material('sky_wall', { color: [0.62, 0.61, 0.58, 1], roughness: 0.9 });
  material('sky_skirting', { color: [0.2, 0.125, 0.065, 1], roughness: 0.6 });
  material('sky_carpet', { color: [0.1, 0.2, 0.36, 1], roughness: 0.95 });
  material('sky_screen_glow', { color: [0.5, 0.7, 1, 1], emissive: [1.6, 2.2, 3.2], roughness: 1 });
  sheet('sky floor', 'up', [WING_MID, Y, MID], [WING, SIDE], 'sky_floor', 4);
  sheet('sky floor', 'up', [0, Y, WING_MID], [HALF * 2, WING], 'sky_floor', 4);
  sheet('sky wall', '+x', [BACK + 0.02, Y + 3, MID], [SIDE, 6], 'sky_wall', 6);
  sheet('sky wall', '+z', [MID, Y + 3, BACK + 0.02], [SIDE, 6], 'sky_wall', 6);
  box('sky skirting', [BACK + 0.05, Y + 0.12, MID], [0.06, 0.24, SIDE], 'sky_skirting', { shadows: false }); box('sky skirting', [MID, Y + 0.12, BACK + 0.05], [SIDE, 0.24, 0.06], 'sky_skirting', { shadows: false });
  // the visitors' carpet round the table, inside the ropes
  box('sky carpet', [-HALF - 1.55, Y + 0.006, MID - 0.6], [1.7, 0.012, SIDE - 2.2], 'sky_carpet', { shadows: false }); box('sky carpet', [MID - 0.6, Y + 0.006, -HALF - 1.55], [SIDE - 2.2, 0.012, 1.7], 'sky_carpet', { shadows: false });

  const scaleOf = o => Array.isArray(o.scale) ? o.scale : [o.scale ?? 1, o.scale ?? 1, o.scale ?? 1];
  /** A model by its bounds: (cx, cz) is the middle of its footprint (o.back: of its back face), o.up its foot over the floor. */
  const put = (key, cx, cz, yaw = 0, o = {}) => {
    if (!catalog[key]) return place(key, 0, 0);
    const a = catalog[key], s = scaleOf(o), turn = yaw * Math.PI / 180, mx = (a.min[0] + a.max[0]) / 2 * s[0], mz = (o.back ? a.min[2] : (a.min[2] + a.max[2]) / 2) * s[2];
    return place(key, cx - (mx * Math.cos(turn) + mz * Math.sin(turn)), cz - (-mx * Math.sin(turn) + mz * Math.cos(turn)), yaw, { ...o, y: Y + (o.up ?? 0) - (o.sunk ? 0 : a.min[1] * s[1]) });
  };
  const top = key => catalog[key] ? catalog[key].max[1] : 0.8;
  // a painted sheet on a wall, framed: facing +z on the -z wall or +x on the -x wall, `t` along it, `up` its foot
  const hung = (name, uri, wide, high, wall, t, up, o = {}) => {
    const sheetMesh = mesh(name, [
      { prim: quad([[-wide / 2, 0, 0], [wide / 2, 0, 0], [wide / 2, high, 0], [-wide / 2, high, 0]], [[0, 1], [1, 1], [1, 0], [0, 0]], [0, 0, 1]), at: [0, 0, 0.05], uri, roughness: o.roughness ?? 0.85, ...(o.glow ? { emissive: [o.glow, o.glow, o.glow], emissiveUri: uri } : {}), name: name + '_face' },
      { box: [wide + 0.2, high + 0.2, 0.08], at: [0, high / 2, 0], ...(o.metal ? STEEL : DARK_WOOD) }, ...[[0, -0.05, wide + 0.2, 0.1], [0, high + 0.05, wide + 0.2, 0.1], [-wide / 2 - 0.05, high / 2, 0.1, high], [wide / 2 + 0.05, high / 2, 0.1, high]].map(([x, y, w, h]) => ({ box: [w, h, 0.13], at: [x, y, 0.03], ...(o.metal ? STEEL : WOOD) })),
    ]);
    return add({ name: name.replace(/_/g, ' '), mesh: sheetMesh, position: wall === 'z' ? [fix(t), fix(Y + up), BACK + 0.1] : [BACK + 0.1, fix(Y + up), fix(t)], rotation: quat(wall === 'z' ? 0 : 90), scale: [1, 1, 1], castShadows: false });
  };
  const PLAN_X = -6.2, SCREEN_X = 6.6;
  hung('sky_set_masterplan', ART.masterplan, MASTERPLAN.wide, MASTERPLAN.high, 'z', PLAN_X, 1.25, { glow: 0.25 });
  hung('sky_set_title', ART.title, TITLE.wide, TITLE.high, 'z', PLAN_X, 6.15, { glow: 0.3, metal: true });
  hung('sky_set_screen', ART.screen, SCREEN.wide, SCREEN.high, 'z', SCREEN_X, 1.9, { glow: 1.5, metal: true, roughness: 0.2 });
  for (let n = 0; n < BLUEPRINTS; n++) hung(`sky_set_blueprint_${n}`, ART.blueprint(n), BLUEPRINT.wide, BLUEPRINT.high, 'x', -9.6 + n * 3.9, 2.1, { glow: 0.3, metal: true });
  hung('sky_set_blueprint_0', ART.blueprint(0), BLUEPRINT.wide, BLUEPRINT.high, 'x', -17.6, 2.1, { glow: 0.3, metal: true });
  put('sk_corkboard_1', BACK + 0.06, 3.4, 90, { back: true, up: 2 }); put('sk_corkboard_2', BACK + 0.06, 11.2, 90, { back: true, up: 2 }); put('sk_corkboard_3', -15.2, BACK + 0.06, 0, { back: true, up: 2 }); put('sk_whiteboard_1', -19.6, BACK + 0.06, 0, { back: true, up: 2.3, scale: 1.6 });

  // the drawing boards under the blueprints, a stool and a lamp at each
  const board = top('sk_drafting');
  [-10.4, -7.6, -4.8, -2].forEach((z, n) => {
    put('sk_drafting', BACK + 1.5, z, 90); put('sk_stool', BACK + 2.5, z + (n % 2 ? 0.2 : -0.15), 270 + (n * 37 % 40 - 20));
    put(`sk_plans_${n % 6 + 1}`, BACK + 1.5, z, 90 + (n * 23 % 16 - 8), { up: board * 0.86, shadows: false }); if (n % 2 === 0) put('wr_desklamp_1', BACK + 1.15, z + 0.6, 120, { up: board * 0.8 });
  });
  put('sk_paper_roll', BACK + 0.9, -11.6, 30, { scale: 2.2 }); put('sk_paper_roll', BACK + 1.1, -11.9, 80, { scale: 2.2 }); put('sk_chart', BACK + 1.6, -0.1, 70); put('sk_whiteboard_2', BACK + 1.2, 1.5, 100);
  // the model-makers' benches: plans, tools, paint, spare houses waiting for their lots
  const tiny = (key, x, z, up, high, yaw = 0) => { const a = catalog[key]; if (a) put(key, x, z, yaw, { up, scale: high / a.max[1] }); };
  [[-17.4, 4.6, 6], [-16.2, 9.2, -8]].forEach(([x, z, yaw], n) => {
    const t = top('sk_trestle');
    put('sk_trestle', x, z, yaw);
    put(`sk_plans_${n * 3 + 1}`, x, z - 0.9, 20 + yaw, { up: t, shadows: false }); put(`sk_plans_${n * 3 + 2}`, x + 0.05, z + 0.2, -15 + yaw, { up: t, shadows: false }); put('sk_spirit_level', x - 0.3, z + 0.9, 80 + yaw, { up: t }); put('sk_tape_measure', x + 0.3, z + 1.1, 40, { up: t });
    put(n ? 'sk_paint_can' : 'sk_paint_bucket', x + 0.25, z - 0.3, 10, { up: t }); put('sk_paint_brush', x - 0.2, z - 0.25, 60, { up: t }); put('sk_ruler', x - 0.25, z + 0.4, 5 + yaw, { up: t + 0.01 }); put('sk_scissors', x + 0.1, z + 0.7, 130, { up: t }); put('sk_pencilcup', x - 0.35, z - 1.2, 0, { up: t });
    tiny(n ? 'city_small_b' : 'city_e', x + 0.28, z - 1.15, t, 0.62); tiny(n ? 'sk_house_2' : 'city_simple', x - 0.05, z + 1.3, t, n ? 0.3 : 0.45, 30); tiny('sk_office_round_2', x + 0.3, z + 0.55, t, 0.22);
  });
  put('sk_workbench', BACK + 0.75, 7.2, 90); put('sk_toolboard', BACK + 0.06, 7.2, 90, { back: true, up: 2.7 }); put('sk_toolcabinet', BACK + 0.5, 5.4, 90, { scale: 1.6 }); put('sk_toolbox', BACK + 0.7, 7.5, 70, { up: top('sk_workbench') }); put('sk_printer_3d', BACK + 0.7, 6.7, 90, { up: top('sk_workbench') });
  put('sk_paint_bucket', BACK + 0.6, 9.1, 0); put('sk_paint_can', BACK + 0.95, 9.4, 50); put('sk_survey', -15.1, 11.7, 220); put('st_build_crate', -19.6, 11.6, 20); put('st_build_crate', -18.7, 11.9, 50, { scale: 0.8 });
  // the presentation: the screen's audience, the conference table with the next phase's plans, a camera on its tripod
  const conf = top('sk_table_conference');
  put('sk_table_conference', SCREEN_X, BACK + 3.4, 0); put('sk_plans_6', SCREEN_X - 0.8, BACK + 3.4, 15, { up: conf, shadows: false }); put('sk_plans_3', SCREEN_X + 0.7, BACK + 3.2, -20, { up: conf, shadows: false }); tiny('city_round', SCREEN_X + 0.1, BACK + 3.6, conf, 0.55);
  for (let n = 0; n < 4; n++) { put('of_chair_4', SCREEN_X - 1.5 + n, BACK + 4.75, 180 + (n * 31 % 30 - 15)); if (n % 3 === 0) put('of_chair_4', SCREEN_X - 1.5 + n, BACK + 2.1, (n * 17 % 30 - 15)); }
  put('sk_rolling_tv', 11.6, BACK + 1.2, -25); put('sk_tripod', 2.3, BACK + 5.4, 150); put('sk_sculpture', -13.6, -19.4, 0, { scale: 0.8 }); put('of_plant_12', -20.6, -20.6, 0); put('of_plant_6', 12.2, BACK + 0.9, 0); put('of_plant_12', BACK + 0.9, 12.2, 90);
  put('sk_benchseat', -12.2, BACK + 0.6, 0); put('sk_benchseat', -1.0, BACK + 0.6, 0); put('sk_benchseat', BACK + 0.6, -14.6, 90);
  // the visitors' ropes round the table's two inner sides, floodlights on stands at the corners (under 5 m, well clear of the square)
  const ROPE = -HALF - 2.5, GAP = 1.54 * 1.25;
  for (let n = 0; n * GAP < HALF * 2 + 2.6; n++) {
    const t = HALF - n * GAP, more = (n + 1) * GAP < HALF * 2 + 2.6;
    put('st_stanchion', ROPE, t, 0); put('st_stanchion', t, ROPE, 0);
    if (more) { place('st_stanchion_rope', ROPE, t, 90, { y: Y + 0.97, scale: [1.54, 1, 1], shadows: false }); place('st_stanchion_rope', t, ROPE, 180, { y: Y + 0.97, scale: [1.54, 1, 1], shadows: false }); }
  }
  put('st_floodlights', -17.6, -17.2, 45); put('st_floodlights', -18.4, 12.2, 110); put('st_floodlights', 12.2, -18.4, -20);
  for (let n = 0; n < 4; n++) { put('wr_railing', HALF - 0.12, BACK + 1.2 + n * 1.93, 90); put('wr_railing', BACK + 1.2 + n * 1.93, HALF - 0.12, 0); }

  // ---- the light: a grid of studio lamps high over the table, warm and hard, no fitting under them; the room dim, the screen and the plans their own glow ----
  const KEY = [1, 0.95, 0.84], WARM = [1, 0.78, 0.5], COOL = [0.55, 0.72, 1];
  for (const [x, z] of LAMPS.at) lamp(x, Y + LAMPS.high, z, KEY, 1.5, 21, { dir: [0, -1, 0], cone: 0.66, radius: 0.14 });
  lamp(SCREEN_X, Y + 3.3, BACK + 2.2, COOL, 1.3, 8, { shadows: false }); lamp(PLAN_X - 2.4, Y + 5.6, BACK + 1.6, WARM, 1.2, 7.5, { shadows: false }); lamp(PLAN_X + 2.4, Y + 5.6, BACK + 1.6, WARM, 1.2, 7.5, { shadows: false });
  lamp(BACK + 1.7, Y + 3.6, -8.8, WARM, 1.1, 7, { shadows: false }); lamp(BACK + 1.7, Y + 3.6, -3.2, WARM, 1.1, 7, { shadows: false }); lamp(-17, Y + 3.4, 7, WARM, 1.2, 8, { shadows: false });
}
