// scene-diner.mjs — storey 13, the diner. The play square is a checkered tile floor, a 2 m plate of it to a
// FloorPiece, with a red kerb on the two open sides; eight plates stand on it where Diner.Plate has them, each on a
// rim in its seat's colour (a material a seat), and the forty layers of the burgers wait out of sight for
// DinerPiece to move them: a mesh a kind (tools/merge-glb.mjs bakes the pack's model 3 m across, its underside at
// its origin, as tall as Diner.Tall says). The -z wing is the kitchen: the grill line along the wall under its
// extractors, the pass before it with the menu screens over it and the stools along it, the sign on the wall. The
// -x wing is the booths, with tables down its middle; a giant burger turns the corner between them. Nothing hangs
// over the play square: its light comes from warm lamps with no fitting, 12.5 m up.
import path from 'node:path';
import { HALF, BACK, MID, WING_MID, SIDE, WING } from './scene-building.mjs';
import { mergeGlb, lathe } from './merge-glb.mjs';

export const STOREY = 13, CELL = 2, N = HALF * 2 / CELL, RAIL = 5.4, KERB = 0.25;
/** Diner's own numbers: Ring, PlateRadius, Wide, Tall, Layers, Copies. */
export const RING = 10, PLATE_RADIUS = 1.9, WIDE = 1.5, TALL = [0.6, 0.4, 0.1, 0.2, 0.75], COPIES = 8;
/** Seat k's plate. Diner.Plate is the rule; this is it to the letter. */
export function plate(k) {
  const eighth = [0, 4, 2, 6, 1, 5, 3, 7][k], turn = Math.PI / 4 * eighth + Math.PI / 8;
  return [Math.sin(turn) * RING, Math.cos(turn) * RING];
}
/** A burger's layers, bottom bun first: the model, how wide it is baked (metres) and how tall (Diner.Tall, but for the lettuce, whose frills stand higher than the layer over it sits). */
export const LAYERS = [
  { key: 'dn_bun_bottom', wide: WIDE * 2, tall: TALL[0] }, { key: 'dn_patty', wide: WIDE * 2 - 0.1, tall: TALL[1] }, { key: 'dn_cheese', wide: 2.75, tall: TALL[2] + 0.04 },
  { key: 'dn_lettuce', wide: WIDE * 2 + 0.3, tall: 0.34 }, { key: 'dn_bun_top', wide: WIDE * 2, tall: TALL[4] },
];
/** The plate's rim, the seat's colour: metres from the plate's middle. */
export const RIM = { inner: PLATE_RADIUS - 0.08, outer: PLATE_RADIUS + 0.4, high: 0.1 };

const shop = name => 'shops:SM_' + name, lit = (name, glow = 3) => ['shops:SM_' + name, { glow: [glow, glow, glow] }];
export const assets = {
  dn_bun_bottom: shop('Prop_Food_Bun_Bottom_01'), dn_patty: shop('Prop_Food_Meat_Patty_Cooked_01'), dn_cheese: shop('Prop_Food_Cheese_Slice_01'), dn_lettuce: shop('Prop_Food_Lettuce_Leaves_01'), dn_bun_top: shop('Prop_Food_Bun_Top_01'),
  dn_plate: shop('Prop_Food_Plate_01'),
  dn_counter: shop('Prop_Kitchen_Counter_01'), dn_counter_2: shop('Prop_Kitchen_Counter_02'), dn_counter_section: shop('Prop_Kitchen_Counter_Section_01'),
  dn_grill: shop('Prop_Kitchen_Grill_01'), dn_fryer: shop('Prop_Kitchen_Deep_Fryer_01'), dn_fries_station: shop('Prop_Kitchen_Fries_Station_01'), dn_prep_1: shop('Prop_Kitchen_Prep_Table_01'), dn_prep_2: shop('Prop_Kitchen_Prep_Table_02'),
  dn_prep_3: shop('Prop_Kitchen_Prep_Table_03'), dn_prep_4: shop('Prop_Kitchen_Prep_Table_04'), dn_stove: shop('Prop_Kitchen_Stove_Oven_01'), dn_serving_shelf: shop('Prop_Kitchen_ServingShelf_01'), dn_extractor: shop('Prop_Kitchen_Extractor_01'),
  dn_sink: shop('Prop_Kitchen_Sink_01'), dn_drinks_machine: shop('Prop_Kitchen_Drinks_Machine_01'), dn_menu_screen: lit('Prop_Kitchen_Menu_Screen_01', 2), dn_self_serve: shop('Prop_Kitchen_Self_Serve_Machine_01'), dn_pot: shop('Prop_Kitchen_Pot_01'), dn_pan: shop('Prop_Kitchen_Pan_01'),
  dn_booth_double: shop('Prop_Cafe_Booth_Wall_Seat_Double_01'), dn_booth_seat_2: shop('Prop_Cafe_Booth_Seat_02'),
  dn_table_large: shop('Prop_Cafe_Table_Large_01'), dn_table_small: shop('Prop_Cafe_Table_Small_01'), dn_stool: shop('Prop_Bar_Stool_01'), dn_chair: shop('Prop_Cafe_Chair_01'),
  dn_drinks_fridge: shop('Prop_Market_Drinks_Fridge_01'), dn_drinks_fridge_goods: shop('Prop_Market_Drinks_Fridge_01_Insert_01'), dn_register: shop('Prop_Shop_Cash_Register_01'), dn_bin: shop('Prop_Cafe_Bin_01'),
  dn_sign_burger: lit('Sign_Large_Burger_01', 4), dn_text_burger: lit('Sign_3dText_Burger_01', 4), dn_text_joint: lit('Sign_3dText_Joint_01', 4), dn_neon_open: lit('Sign_Neon_Open_01', 4), dn_drive_menu: lit('Prop_Drive_Thru_Menu_01', 2),
  dn_burger: shop('Prop_Food_Burger_01'), dn_fries: shop('Prop_Food_Fries_01'), dn_tray_food: shop('Prop_Food_Tray_01_Food_01'), dn_ketchup: shop('Prop_Food_Sauce_Ketchup_01'), dn_mustard: shop('Prop_Food_Sauce_Mustard_01'), dn_cup: shop('Prop_Food_Cup_Full_01'),
  dn_napkins: shop('Prop_Cafe_Napkin_Dispenser_01'), dn_pendant: shop('Prop_Lighting_Ceiling_Shaded_03'),
};

/** The seats' colours. Party.Colour is the rule. */
const SEATS = [[1, 0.26, 0.21], [0.13, 0.59, 0.95], [1, 0.76, 0.03], [0.3, 0.82, 0.35], [0.91, 0.25, 0.76], [1, 0.5, 0.1], [0.2, 0.9, 0.86], [0.62, 0.4, 1]];
const WARM = [1, 0.84, 0.62], BULB = [1, 0.72, 0.42];

export default function ({ scene, add, place, box, sheet, lamp, glow, material, texture, level, catalog, quat, root, KIT }) {
  const Y = level(STOREY);
  if (!catalog.dn_bun_bottom) { console.log('build: the shops pack\'s food is not converted, the diner is left out'); return; }

  /** A model by its bounds: (cx, cz) is the middle of its footprint (o.back: of its back face), o.up its foot over the floor. */
  const origin = (key, cx, cz, yaw, o) => {
    const a = catalog[key], s = Array.isArray(o.scale) ? o.scale : [o.scale ?? 1, o.scale ?? 1, o.scale ?? 1], turn = yaw * Math.PI / 180;
    const mx = (a.min[0] + a.max[0]) / 2 * s[0], mz = (o.back ? a.min[2] : (a.min[2] + a.max[2]) / 2) * s[2];
    return [cx - (mx * Math.cos(turn) + mz * Math.sin(turn)), (o.up ?? 0) - a.min[1] * s[1], cz - (-mx * Math.sin(turn) + mz * Math.cos(turn))];
  };
  const put = (key, cx, cz, yaw = 0, o = {}) => { if (!catalog[key]) return place(key, 0, 0); const [x, y, z] = origin(key, cx, cz, yaw, o); return place(key, x, z, yaw, { ...o, y: Y + y }); };
  const mesh = (name, items) => {
    const file = `${KIT}/${name}.glb`;
    mergeGlb(path.join(root, file), name, items.filter(Boolean));
    scene.meshes.push({ name, gltf: file });
    return name;
  };
  const piece = [{ type: 'FloorPiece', Storey: STOREY }], falls = () => piece.map(c => ({ ...c }));

  material('dn_wing', { texture: texture('shops', 'polygonshops_building_tile_01'), color: [0.82, 0.7, 0.58, 1], roughness: 0.45 });
  material('dn_kitchen', { texture: texture('shops', 'polygonshops_building_tile_01'), color: [0.62, 0.64, 0.68, 1], roughness: 0.4 });
  material('dn_wall', { texture: texture('shops', 'polygonshops_building_brick_white_01'), color: [0.95, 0.86, 0.74, 1], roughness: 0.6 });
  material('dn_red', { color: [0.62, 0.07, 0.06, 1], roughness: 0.4 });
  material('dn_chrome', { color: [0.72, 0.74, 0.78, 1], roughness: 0.22, metallic: 0.9 });
  material('dn_neon_pink', { color: [1, 0.25, 0.45, 1], emissive: [7, 1.2, 2.6], roughness: 1 });
  material('dn_neon_teal', { color: [0.2, 1, 0.9, 1], emissive: [0.8, 5.5, 5], roughness: 1 });
  material('dn_bulb', { color: [1, 0.85, 0.6, 1], emissive: [9, 6.4, 3.2], roughness: 1 });
  material('rail', { color: [0.3, 0.33, 0.38, 1], roughness: 0.5, metallic: 0.7 });

  // the floor: checks a metre across, cool against the food's warm colours, four to a plate of floor; the wings' tiles
  const centre = n => (n + 0.5) * CELL - HALF;
  const DARK = [0.1, 0.2, 0.27], PALE = [0.5, 0.63, 0.68], SEAM = [0.05, 0.07, 0.09];
  const check = (x, z, tone) => ({ box: [CELL / 2 - 0.02, 0.02, CELL / 2 - 0.02], at: [x * CELL / 4, -0.01, z * CELL / 4], color: tone, roughness: 0.3 });
  const tile = mesh('dn_set_tile', [{ box: [CELL, 0.3, CELL], at: [0, -0.16, 0], color: SEAM, roughness: 0.8 }, check(-1, -1, DARK), check(1, 1, DARK), check(1, -1, PALE), check(-1, 1, PALE)]);
  for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) add({ name: 'diner floor', mesh: tile, position: [centre(x), Y, centre(z)], rotation: quat(0), scale: [1, 1, 1], castShadows: false, components: falls() });
  sheet('diner floor', 'up', [WING_MID, Y, MID], [WING, SIDE], 'dn_wing', 2);
  sheet('kitchen floor', 'up', [0, Y, WING_MID], [HALF * 2, WING], 'dn_kitchen', 2);

  // the open sides: a red kerb under a chrome strip
  const kerb = mesh('dn_set_kerb', [
    { box: [CELL, 1, 0.36], at: [0, KERB - 0.5, 0], color: [0.62, 0.07, 0.06], roughness: 0.4 },
    { box: [CELL, 0.05, 0.42], at: [0, KERB + 0.025, 0], color: [0.72, 0.74, 0.78], roughness: 0.22, metallic: 0.9 },
  ]);
  for (let n = 0; n < N; n++) {
    add({ name: 'diner kerb', mesh: kerb, position: [HALF + 0.18, Y, centre(n)], rotation: quat(90), scale: [1, 1, 1], castShadows: false, components: falls() });
    add({ name: 'diner kerb', mesh: kerb, position: [centre(n), Y, HALF + 0.18], rotation: quat(0), scale: [1, 1, 1], castShadows: false, components: falls() });
  }
  box('diner kerb', [HALF + 0.18, Y + KERB - 0.5, HALF + 0.18], [0.42, 1.05, 0.42], 'dn_chrome', { shadows: false, components: piece });

  // the plates, each on its seat's rim, and the layers out of sight until DinerPiece has them
  const a = catalog.dn_plate, across = PLATE_RADIUS * 2 / (a.max[0] - a.min[0]);
  const dish = mesh('dn_set_plate', [{ glb: path.join(root, a.parts[0].glb), at: [-(a.min[0] + a.max[0]) / 2 * across, -a.min[1] * 4.5, -(a.min[2] + a.max[2]) / 2 * across], scale: [across, 4.5, across] }]);
  const rim = mesh('dn_set_rim', [{ prim: lathe([[RIM.outer, 0], [RIM.outer, RIM.high * 0.6], [RIM.outer - 0.1, RIM.high], [RIM.inner, RIM.high]], 48), at: [0, 0, 0], color: [1, 1, 1], roughness: 0.35 }]);
  for (let k = 0; k < COPIES; k++) {
    const [x, z] = plate(k);
    add({ name: 'diner plate', mesh: dish, position: [x, Y + 0.02, z], rotation: quat(0), scale: [1, 1, 1], castShadows: true, components: [{ type: 'DinerPiece', Kind: 1, Index: k }] });
    material('dn_seat_' + k, { color: [...SEATS[k], 1], emissive: SEATS[k].map(v => v * 0.2), roughness: 0.35 });
    add({ name: 'diner plate rim', mesh: rim, material: 'dn_seat_' + k, position: [x, Y, z], rotation: quat(0), scale: [1, 1, 1], castShadows: false, components: [{ type: 'DinerPiece', Kind: 2, Index: k }] });
  }
  LAYERS.forEach((layer, kind) => {
    const m = catalog[layer.key], sx = layer.wide / (m.max[0] - m.min[0]), sy = layer.tall / (m.max[1] - m.min[1]);
    const baked = mesh('dn_set_layer_' + kind, [{ glb: path.join(root, m.parts[0].glb), at: [-(m.min[0] + m.max[0]) / 2 * sx, -m.min[1] * sy, -(m.min[2] + m.max[2]) / 2 * sx], scale: [sx, sy, sx] }]);
    for (let copy = 0; copy < COPIES; copy++)
      add({ name: 'diner layer', mesh: baked, position: [0, Y - 80, 0], rotation: quat(0), scale: [1, 1, 1], castShadows: true, components: [{ type: 'DinerPiece', Kind: 0, Index: kind * COPIES + copy }] });
  });

  // the back walls: cream brick over a red dado and its chrome strip, two lines of neon
  sheet('diner wall', '+x', [BACK + 0.02, Y + 3, MID], [SIDE, 6], 'dn_wall', 3);
  sheet('diner wall', '+z', [MID, Y + 3, BACK + 0.02], [SIDE, 6], 'dn_wall', 3);
  for (const [up, high, mat, proud] of [[0.6, 1.2, 'dn_red', 0.05], [1.24, 0.08, 'dn_chrome', 0.07], [5.3, 0.07, 'dn_neon_pink', 0.08], [5.55, 0.07, 'dn_neon_teal', 0.08]]) {
    box('diner wall', [BACK + proud / 2 + 0.02, Y + up, MID], [proud, high, SIDE], mat, { shadows: false });
    box('diner wall', [MID, Y + up, BACK + proud / 2 + 0.02], [SIDE, high, proud], mat, { shadows: false });
  }

  // rails across the wings with the pendant lamps
  const TOP = Y + RAIL, drop = catalog.dn_pendant ? catalog.dn_pendant.max[1] - catalog.dn_pendant.min[1] : 1.2;
  const pendant = (x, z) => { put('dn_pendant', x, z, 0, { up: RAIL - drop, shadows: false }); glow(x, TOP - drop + 0.12, z, 0.22, 'dn_bulb'); };
  [-18.5, -12.5, -6.5, -0.5, 5.5, 11.2].forEach((z, n) => {
    box('rail', [WING_MID, TOP + 0.05, z], [WING, 0.1, 0.1], 'rail', { shadows: false }); pendant(-19.6, z); pendant(-15.4, z);
    lamp(WING_MID, TOP - drop - 0.2, z, BULB, 1.9, 12, { shadows: n % 2 === 0, radius: 0.35 });
  });
  [-8, -2, 4, 10.4].forEach((x, n) => {
    box('rail', [x, TOP + 0.05, WING_MID], [0.1, 0.1, WING], 'rail', { shadows: false }); pendant(x, -19.6); pendant(x, -15.4);
    lamp(x, TOP - drop - 0.2, WING_MID, BULB, 1.9, 12, { shadows: n % 2 === 1, radius: 0.35 });
  });

  // the play square's light: four warm lamps with no fitting high over it, two more raking in from the walls
  for (const [x, z] of [[-5.5, -5.5], [5.5, -5.5], [-5.5, 5.5], [5.5, 5.5]]) lamp(x, Y + 12.5, z, WARM, 1.6, 24, { dir: [0, -1, 0], cone: 0.3, radius: 0.5 });
  lamp(BACK + 1.2, Y + 9.5, 6, WARM, 0.9, 38, { dir: [0.85, -0.45, -0.25], cone: 0.7, radius: 0.35, shadows: false });
  lamp(6, Y + 9.5, BACK + 1.2, WARM, 0.9, 38, { dir: [-0.25, -0.45, 0.85], cone: 0.7, radius: 0.35, shadows: false });

  // the kitchen, the -z wing: the grill line along the wall under its extractors
  const LINE = BACK + 0.3, line = (key, x, o = {}) => put(key, x, LINE, 0, { back: true, ...o });
  line('dn_sink', -11.4); line('dn_prep_1', -8.9); line('dn_stove', -6.9); line('dn_grill', -5); line('dn_grill', -3.1); line('dn_fryer', -0.9); line('dn_fries_station', 1.6);
  line('dn_prep_3', 3.9); line('dn_prep_4', 5.8); line('dn_drinks_fridge', 7.5); line('dn_drinks_fridge_goods', 7.5, { back: false }); line('dn_drinks_fridge', 8.55); line('dn_drinks_fridge_goods', 8.55, { back: false });
  line('dn_serving_shelf', 10.1); line('dn_prep_2', 11.8);
  for (const x of [-6.9, -5, -3.1]) put('dn_extractor', x, BACK + 0.1, 0, { back: true, up: 2.35, scale: [1.2, 1, 1] });
  put('dn_pot', -6.9, LINE + 0.55, 20, { up: 1.21 }); put('dn_pan', -8.9, LINE + 0.5, 140, { up: 1.05 }); put('dn_pot', 3.9, LINE + 0.5, 0, { up: 1.05, scale: 0.8 });
  for (const x of [-5.4, -4.8, -3.4, -2.8]) put('dn_burger', x, LINE + 0.55, x * 70, { up: 1.0, scale: 1.6 });
  lamp(-4, Y + 2.2, LINE + 1.2, [1, 0.55, 0.25], 1.4, 5, { shadows: false });

  // the pass: counters end to end facing the play square, what is on them, the stools along them, the menu screens over them
  const PASS = -15.1, COUNTERS = ['dn_counter_section', 'dn_counter_section', 'dn_counter', 'dn_counter_2', 'dn_counter', 'dn_counter_section', 'dn_counter_section'];
  COUNTERS.forEach((key, n) => { const c = catalog[key]; place(key, -8.75 + n * 2.5, PASS - (c ? c.max[2] : 0), 0, { y: Y }); });
  const TOPS = 0.91, on = (key, x, yaw = 0, o = {}) => put(key, x, PASS - 0.45, yaw, { up: TOPS, ...o });
  on('dn_register', -8, 0); on('dn_tray_food', -6.6, 10); on('dn_napkins', -5.6, 0); on('dn_cup', -5.2, 0); on('dn_ketchup', -4.6, 30, { scale: 2 }); on('dn_mustard', -4.3, -20, { scale: 2 });
  on('dn_tray_food', 4.4, -15); on('dn_cup', 5.3, 0); on('dn_fries', 5.7, 0, { scale: 1.4 }); on('dn_burger', 6.2, 0, { scale: 1.4 }); on('dn_register', 7.8, 0); on('dn_napkins', 6.9, 0);
  put('dn_drinks_machine', 9.6, PASS - 0.5, 0);
  for (let x = -8.2; x < 8.5; x += 1.28) put('dn_stool', x, PASS + 0.75, 0);
  box('rail', [0, Y + 3.95, PASS - 0.4], [13, 0.08, 0.08], 'rail', { shadows: false });
  for (const x of [-5.2, -2.6, 0, 2.6, 5.2]) put('dn_menu_screen', x, PASS - 0.4, 0, { up: 2.9, scale: 1.4, shadows: false });
  box('pass neon', [0, Y + 0.5, PASS + 0.07], [17.5, 0.06, 0.05], 'dn_neon_teal', { shadows: false });

  // the signs: the script on the kitchen's wall, the letters on the booths', the giant burger on its post in the corner
  put('dn_sign_burger', -1, BACK + 0.1, 0, { back: true, up: 3.35, scale: 1.25, shadows: false });
  put('dn_text_burger', BACK + 0.14, 5.2, 90, { up: 3.3, scale: 2.2, shadows: false }); put('dn_text_joint', BACK + 0.14, -1.6, 90, { up: 3.3, scale: 2.2, shadows: false });
  put('dn_neon_open', BACK + 0.1, -8.2, 90, { up: 2.6, scale: 2.4, shadows: false });
  const CORNER = -17.6;
  box('sign post', [CORNER, Y + 1.6, CORNER], [0.36, 3.2, 0.36], 'dn_chrome'); box('sign post', [CORNER, Y + 0.1, CORNER], [1.3, 0.2, 1.3], 'dn_red');
  put('st_large_burger', CORNER, CORNER, 45, { up: 3.1, scale: 1.5 });
  lamp(CORNER + 2.6, Y + 5.2, CORNER + 2.6, WARM, 1.6, 9, { shadows: false });

  // the booths, the -x wing: seats back to back along the wall with a table between each pair, small tables down the middle
  const BOOTH = BACK + 1.25, PITCH = 3.6;
  for (let n = 0; n < 7; n++) {
    const z = -10.6 + n * PITCH;
    put('dn_booth_double', BOOTH, z, 0);
    if (n === 6) break;
    put('dn_table_large', BOOTH, z + PITCH / 2, 0);
    if (n % 2 === 0) { put('dn_tray_food', BOOTH - 0.2, z + PITCH / 2, 80, { up: 1.1 }); put('dn_cup', BOOTH + 0.5, z + PITCH / 2 + 0.2, 0, { up: 1.1 }); }
    else { put('dn_napkins', BOOTH - 0.6, z + PITCH / 2, 90, { up: 1.1 }); put('dn_ketchup', BOOTH + 0.2, z + PITCH / 2 - 0.1, 40, { up: 1.1, scale: 2 }); put('dn_burger', BOOTH + 0.5, z + PITCH / 2 + 0.2, 0, { up: 1.1, scale: 1.4 }); }
  }
  [-8.6, -3.4, 1.8, 7, 11.4].forEach((z, n) => {
    put('dn_table_small', -16, z, n * 30); put('dn_chair', -16.8, z, 90); put('dn_chair', -15.2, z, 270);
    put(n % 2 ? 'dn_cup' : 'dn_fries', -16.1, z + 0.1, 0, { up: 0.86, scale: n % 2 ? 1 : 1.4 });
  });
  put('dn_booth_seat_2', BACK + 1.2, -13.4, 90); put('dn_self_serve', -14, -12.2, 90); put('dn_self_serve', -14, -11.2, 90); put('dn_drive_menu', -13.9, -14.6, 60); put('dn_bin', -13.8, 12.2, 270); put('dn_bin', 12.2, -13.7, 0);
}
