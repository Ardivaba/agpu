// scene-tictac.mjs — storey 16, tic tac toe: a toy shop whose floor is the board (Code/Tictac.gs is its rule: N and
// CELL are Tictac.N and Tictac.Size). The play square is one dark matte sheet, a plate of it to a FloorPiece, flush
// with the wings; over every cell lies a tile, two tones in a checker, which TictacPiece keeps out of sight until
// its cell is open and then stands RAISED over the sheet, so the open board is a pale island that grows. A yellow
// rim runs round the square like the edge of a game's box. The wings are the shop: shelves of toys along the walls
// under the game's name in letters, giant blocks, dice, bears and a train on the carpet. Nothing hangs over the
// board: its light comes from warm-white lamps with no fitting, 12.5 m up.
import path from 'node:path';
import { HALF, BACK, MID, WING_MID, SIDE, WING } from './scene-building.mjs';
import { mergeGlb } from './merge-glb.mjs';

export const STOREY = 16, N = 13, CELL = 2, RAISED = 0.06, GAP = 0.05, RIM = 0.3;

const shop = name => 'shops:SM_' + name;
export const assets = {
  tt_block_1: 'town:SM_Prop_ToyBlock_01', tt_block_2: 'town:SM_Prop_ToyBlock_02', tt_block_3: 'town:SM_Prop_ToyBlock_03',
  tt_dice: 'casino:SM_Item_Dice_01', tt_cube: 'office:SM_Prop_PuzzleCube_01',
  tt_plush_1: 'pracer:SM_Prop_Plushie_01', tt_plush_2: 'pracer:SM_Prop_Plushie_02', tt_plush_3: 'pracer:SM_Prop_Plushie_03',
  tt_alpaca: 'palm:SM_Prop_Plush_Alpaca_01', tt_capybara: 'palm:SM_Prop_Plush_Capybara_01', tt_pineapple: 'palm:SM_Prop_Plush_Pineapple_01',
  tt_present_1: shop('Prop_Xmas_Present_01'), tt_present_2: shop('Prop_Xmas_Present_02'), tt_present_3: shop('Prop_Xmas_Present_03'),
  tt_basketball: shop('Prop_Sport_Basketball_01'), tt_chair: shop('Prop_Cafe_Chair_Child_01'), tt_table: shop('Prop_Cafe_Table_Small_01'),
  tt_letter_t: shop('Sign_3dText_Letter_T'), tt_letter_i: shop('Sign_3dText_Letter_I'), tt_letter_c: shop('Sign_3dText_Letter_C'),
  tt_letter_a: shop('Sign_3dText_Letter_A'), tt_letter_o: shop('Sign_3dText_Letter_O'), tt_letter_e: shop('Sign_3dText_Letter_E'),
  tt_letter_y: shop('Sign_3dText_Letter_Y'), tt_letter_s: shop('Sign_3dText_Letter_S'),
};

const WARM = [1, 0.93, 0.82], BULB = [1, 0.8, 0.55];
const SHEET = { color: [0.01, 0.014, 0.026], roughness: 1, name: 'tictac_sheet' };
const TONES = [[0.115, 0.126, 0.152], [0.052, 0.058, 0.074]], EDGE = [0.018, 0.021, 0.028];
const YELLOW = { color: [0.95, 0.68, 0.1], roughness: 0.5, name: 'tictac_rim' };

export default function ({ scene, add, place, box, sheet, lamp, glow, material, texture, level, catalog, quat, root, KIT }) {
  const Y = level(STOREY);
  const mesh = (name, items) => { const file = `${KIT}/${name}.glb`; mergeGlb(path.join(root, file), name, items); scene.meshes.push({ name, gltf: file }); return name; };
  const falls = () => [{ type: 'FloorPiece', Storey: STOREY }];
  /** A model by its bounds: (cx, cz) is the middle of its footprint (o.back: of its back face), o.up its foot over the floor. */
  const origin = (key, cx, cz, yaw, o) => {
    const a = catalog[key], s = Array.isArray(o.scale) ? o.scale : [o.scale ?? 1, o.scale ?? 1, o.scale ?? 1], turn = yaw * Math.PI / 180;
    const mx = (a.min[0] + a.max[0]) / 2 * s[0], mz = (o.back ? a.min[2] : (a.min[2] + a.max[2]) / 2) * s[2];
    return [cx - (mx * Math.cos(turn) + mz * Math.sin(turn)), (o.up ?? 0) - a.min[1] * s[1], cz - (-mx * Math.sin(turn) + mz * Math.cos(turn))];
  };
  const put = (key, cx, cz, yaw = 0, o = {}) => { if (!catalog[key]) return place(key, 0, 0); const [x, y, z] = origin(key, cx, cz, yaw, o); return place(key, x, z, yaw, { ...o, y: Y + y }); };
  const tall = (key, scale = 1) => catalog[key] ? (catalog[key].max[1] - catalog[key].min[1]) * scale : 0;
  /** Scale that makes a model `metres` across its widest side. */
  const sized = (key, metres) => { const a = catalog[key]; return a ? metres / Math.max(a.max[0] - a.min[0], a.max[2] - a.min[2]) : 1; };

  material('tictac_carpet', { texture: texture('shops', 'polygonshops_building_carpet_squares_01'), color: [0.6, 0.6, 0.64, 1], roughness: 0.95 });
  material('tictac_wall', { texture: texture('shops', 'polygonshops_building_brick_white_01'), color: [0.98, 0.92, 0.8, 1], roughness: 0.7 });
  material('tictac_red', { color: [0.78, 0.13, 0.1, 1], roughness: 0.5 });
  material('tictac_blue', { color: [0.1, 0.36, 0.78, 1], roughness: 0.5 });
  material('tictac_yellow', { color: [...YELLOW.color, 1], roughness: 0.5 });
  material('tictac_green', { color: [0.16, 0.6, 0.26, 1], roughness: 0.5 });
  material('tictac_bulb', { color: [1, 0.9, 0.7, 1], emissive: [8, 6.6, 4.2], roughness: 1 });
  [[1, 0.2, 0.14], [1, 0.72, 0.08], [0.16, 0.5, 1], [0.2, 0.85, 0.3]].forEach((c, n) => material('tictac_letter_' + n, { color: [...c, 1], emissive: c.map(v => v * 1.6), roughness: 0.5 }));
  material('rail', { color: [0.3, 0.33, 0.38, 1], roughness: 0.5, metallic: 0.7 });

  // ---- the board: the dark sheet, a plate a cell, and the tiles TictacPiece raises over it ----
  const centre = n => (n + 0.5) * CELL - HALF;
  const plate = mesh('tictac_set_sheet', [{ box: [CELL, 0.3, CELL], at: [0, -0.15, 0], ...SHEET }]);
  const WIDE = CELL - GAP * 2, tiles = TONES.map((tone, k) => mesh('tictac_set_tile_' + k, [
    { box: [WIDE, 0.34, WIDE], at: [0, RAISED - 0.022 - 0.17, 0], color: EDGE, roughness: 0.8, name: 'tictac_tile_edge' },
    { box: [WIDE - 0.07, 0.022, WIDE - 0.07], at: [0, RAISED - 0.011, 0], color: tone, roughness: 0.9, name: 'tictac_tile_' + k },
  ]));
  for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) {
    add({ name: 'board sheet', mesh: plate, position: [centre(x), Y, centre(z)], rotation: quat(0), scale: [1, 1, 1], castShadows: false, components: falls() });
    add({ name: 'board tile', mesh: tiles[(x + z) % 2], position: [centre(x), Y, centre(z)], rotation: quat(0), scale: [1, 1, 1], castShadows: false, components: [{ type: 'TictacPiece', Cell: x + z * N }] });
  }
  const rim = mesh('tictac_set_rim', [{ box: [CELL, 0.4, RIM], at: [0, -0.1, 0], ...YELLOW }]);
  for (let n = 0; n < N; n++) {
    add({ name: 'board rim', mesh: rim, position: [HALF + RIM / 2, Y, centre(n)], rotation: quat(90), scale: [1, 1, 1], castShadows: false, components: falls() });
    add({ name: 'board rim', mesh: rim, position: [centre(n), Y, HALF + RIM / 2], rotation: quat(0), scale: [1, 1, 1], castShadows: false, components: falls() });
  }
  box('board rim', [HALF + RIM / 2, Y - 0.1, HALF + RIM / 2], [RIM, 0.4, RIM], 'tictac_red', { shadows: false, components: falls() });
  box('board rim', [-HALF - RIM / 2, Y + 0.05, 0], [RIM, 0.1, HALF * 2], 'tictac_yellow', { shadows: false });
  box('board rim', [0, Y + 0.05, -HALF - RIM / 2], [HALF * 2, 0.1, RIM], 'tictac_yellow', { shadows: false });
  box('board rim', [-HALF - RIM / 2, Y + 0.05, -HALF - RIM / 2], [RIM, 0.1, RIM], 'tictac_red', { shadows: false });

  // ---- the shop's floor and walls: carpet squares, cream brick over bands of toy colours ----
  sheet('toy shop floor', 'up', [WING_MID, Y, MID], [WING, SIDE], 'tictac_carpet', 6);
  sheet('toy shop floor', 'up', [0, Y, WING_MID], [HALF * 2, WING], 'tictac_carpet', 6);
  sheet('toy shop wall', '+x', [BACK + 0.02, Y + 3, MID], [SIDE, 6], 'tictac_wall', 3);
  sheet('toy shop wall', '+z', [MID, Y + 3, BACK + 0.02], [SIDE, 6], 'tictac_wall', 3);
  for (const [up, high, mat] of [[0.2, 0.4, 'tictac_blue'], [5.15, 0.22, 'tictac_red'], [5.4, 0.22, 'tictac_yellow'], [5.65, 0.22, 'tictac_blue']]) {
    box('toy shop wall', [BACK + 0.05, Y + up, MID], [0.06, high, SIDE], mat, { shadows: false });
    box('toy shop wall', [MID, Y + up, BACK + 0.05], [SIDE, high, 0.06], mat, { shadows: false });
  }

  // ---- the light: four lamps over the board, two raking in from the walls, bulbs on rails over the wings ----
  for (const [x, z] of [[-5.5, -5.5], [5.5, -5.5], [-5.5, 5.5], [5.5, 5.5]]) lamp(x, Y + 12.5, z, WARM, 1.45, 24, { dir: [0, -1, 0], cone: 0.3, radius: 0.5 });
  lamp(BACK + 1.2, Y + 9.5, 6, WARM, 0.7, 38, { dir: [0.85, -0.45, -0.25], cone: 0.7, radius: 0.35, shadows: false });
  lamp(6, Y + 9.5, BACK + 1.2, WARM, 0.7, 38, { dir: [-0.25, -0.45, 0.85], cone: 0.7, radius: 0.35, shadows: false });
  const TOP = Y + 5.6;
  [-18.5, -12, -5.5, 1, 7.5].forEach((z, n) => {
    box('rail', [WING_MID, TOP + 0.05, z], [WING, 0.1, 0.1], 'rail', { shadows: false });
    for (const x of [-19.8, -17.5, -15.2]) { box('rail', [x, TOP - 0.35, z], [0.03, 0.7, 0.03], 'rail', { shadows: false }); glow(x, TOP - 0.8, z, 0.3, 'tictac_bulb'); }
    lamp(WING_MID, TOP - 1.2, z, BULB, 1.8, 12, { shadows: n % 2 === 0, radius: 0.35 });
  });
  [-7.5, -1, 5.5, 11].forEach((x, n) => {
    box('rail', [x, TOP + 0.05, WING_MID], [0.1, 0.1, WING], 'rail', { shadows: false });
    for (const z of [-19.8, -17.5, -15.2]) { box('rail', [x, TOP - 0.35, z], [0.03, 0.7, 0.03], 'rail', { shadows: false }); glow(x, TOP - 0.8, z, 0.3, 'tictac_bulb'); }
    lamp(x, TOP - 1.2, WING_MID, BULB, 1.8, 12, { shadows: n % 2 === 1, radius: 0.35 });
  });

  // ---- the far wall (-z wing): the game's name over shelves of toys ----
  const spell = (word, at, up, size, along) => {
    const keys = [...word].map(c => c === ' ' ? null : 'tt_letter_' + c), wide = k => k && catalog[k] ? (catalog[k].max[0] - catalog[k].min[0]) * size : size * 0.45;
    const total = keys.reduce((sum, k) => sum + wide(k) + size * 0.12, 0);
    let t = -total / 2, n = 0;
    for (const k of keys) {
      const w = wide(k), mid = at + t + w / 2;
      if (k && along === 'x') put(k, mid, BACK + 0.2, 0, { up, scale: size, shadows: false, material: 'tictac_letter_' + n++ % 4 });
      if (k && along === 'z') put(k, BACK + 0.2, -mid, 90, { up, scale: size, shadows: false, material: 'tictac_letter_' + n++ % 4 });
      t += w + size * 0.12;
    }
  };
  const letter = catalog.tt_letter_t ? 1.15 / tall('tt_letter_t') : 1;
  spell('tic tac toe', -4.5, 3.2, letter, 'x');
  spell('toys', 4.5, 3.2, letter * 1.3, 'z');

  const TOYS = ['tt_plush_1', 'tt_cube', 'tt_plush_2', 'su_cargo_teddy', 'tt_block_1', 'tt_plush_3', 'tt_capybara', 'tt_block_2', 'tt_alpaca', 'tt_dice', 'tt_pineapple', 'tt_block_3', 'tt_present_2', 'sk_toytrain'];
  /** The racks' own ledges: height, and how far from the rack's back their middle is. */
  const LEDGES = { ar_shelf_a: [[0.6, 0.27], [2.15, 0.2], [2.52, 0.17]], ar_shelf_b: [[0.6, 0.27]] };
  /** A shelf against a wall with a toy on each of its boards: `t` is along the wall, `wall` the axis it stands on. */
  const shelf = (key, t, wall, n) => {
    const wide = catalog[key] ? catalog[key].max[0] - catalog[key].min[0] : 2.5, count = Math.round(wide / 0.62);
    if (wall === 'z') put(key, t, BACK + 0.12, 0, { back: true }); else put(key, BACK + 0.12, t, 90, { back: true });
    LEDGES[key].forEach(([up, deep], row) => { for (let i = 0; i < count; i++) {
      const toy = TOYS[(n * 5 + row * 3 + i * 2 + (i * row) % 3) % TOYS.length], s = sized(toy, (row ? 0.3 : 0.4) + ((n + row + i) % 3) * 0.05), along = t + (i + 0.5 - count / 2) * (wide / count);
      if (wall === 'z') put(toy, along, BACK + 0.12 + deep, (i * 37 + row * 20) % 50 - 25, { up, scale: s, shadows: false });
      else put(toy, BACK + 0.12 + deep, along, 90 + (i * 37 + row * 20) % 50 - 25, { up, scale: s, shadows: false });
    } });
  };
  [-8.3, -5.7, -3.1, -0.5, 3.3, 5.9, 8.5, 11.1].forEach((x, n) => shelf(n % 3 === 1 ? 'ar_shelf_b' : 'ar_shelf_a', x, 'z', n));
  [-8.2, -5.6, -3, -0.4, 3.4, 6, 8.6].forEach((z, n) => shelf(n % 3 === 2 ? 'ar_shelf_b' : 'ar_shelf_a', z, 'x', n + 3));

  // ---- the -z wing's floor: the counter, tables of toys, giant blocks and dice ----
  const giant = (key, x, z, yaw, metres, o = {}) => put(key, x, z, yaw, { scale: sized(key, metres), ...o });
  const stack = (x, z, yaw, keys, metres) => { let up = 0; keys.forEach((key, n) => { const s = sized(key, metres * (1 - n * 0.14)); put(key, x + n * 0.07, z - n * 0.05, yaw + n * 23, { up, scale: s }); up += tall(key, s); }); };
  put('ar_desk', 9.2, -16.2, 0); put('ar_desk', 11, -16.2, 0); put('ar_register', 9.2, -16.2, 180, { up: tall('ar_desk') }); put('ar_gumball', 12.3, -15.2, 0); put('ar_gumball', 12.3, -14.5, 0, { scale: 0.8 });
  put('tt_plush_2', 11, -16.2, 200, { up: tall('ar_desk'), scale: sized('tt_plush_2', 0.5) });
  stack(-10.2, -16.2, 15, ['tt_block_1', 'tt_block_3', 'tt_block_2'], 1.5); stack(-8.2, -15.4, -20, ['tt_block_2', 'tt_block_1'], 1.2); giant('tt_block_3', -9, -17.6, 40, 1.1);
  giant('tt_dice', -3.6, -15.6, 25, 1.5, { up: 0 }); giant('tt_dice', -2.2, -17, -15, 1.1, { up: 0 }); giant('tt_cube', 1.6, -15.8, 30, 1.4, { up: 0 });
  put('rug', 5.2, -16.4, 0, { up: 0.005, shadows: false, scale: 0.9 }); put('tt_table', 5.2, -16.4, 0); put('tt_chair', 4.3, -16.4, 90); put('tt_chair', 6.1, -16.4, 270); put('tt_chair', 5.2, -15.5, 0);
  put('tt_block_1', 5.05, -16.5, 20, { up: tall('tt_table'), scale: sized('tt_block_1', 0.22) }); put('tt_block_2', 5.35, -16.3, 50, { up: tall('tt_table'), scale: sized('tt_block_2', 0.22) });
  put('rh_balloon_1', -12, -14.4, 30); put('st_balloon_shapes', -5.6, -14.6, 10);

  // ---- the corner between the wings: the giant bear on its presents ----
  const CORNER = -17.8;
  giant('tt_present_1', CORNER, CORNER, 45, 2.4, { up: 0 }); const seat = tall('tt_present_1', sized('tt_present_1', 2.4));
  giant('su_cargo_teddy', CORNER + 0.15, CORNER + 0.15, 45, 2.6, { up: seat });
  giant('tt_present_2', CORNER + 2.4, CORNER - 0.6, 20, 1.3, { up: 0 }); giant('tt_present_3', CORNER - 0.6, CORNER + 2.4, 70, 1.3, { up: 0 }); giant('tt_present_3', CORNER + 2.2, CORNER + 2.2, 45, 0.9, { up: 0 });
  put('rh_balloon_2', CORNER - 2.2, CORNER - 2.6, 45); put('rh_balloon_1', CORNER - 2.8, CORNER - 1.6, 60);
  lamp(CORNER + 2.8, Y + 5, CORNER + 2.8, WARM, 1.6, 9, { shadows: false });

  // ---- the -x wing's floor: the train on its circle, the robot, the claw machines, a pile of plush ----
  const LOOP = [-17.5, 4.6], TRACK = 2.5;
  put('rug', LOOP[0], LOOP[1], 0, { up: 0.005, shadows: false, scale: 1.75 });
  for (let n = 0; n < 4; n++) { const turn = 0.5 + n * 0.56; giant('sk_toytrain', LOOP[0] + Math.sin(turn) * TRACK, LOOP[1] + Math.cos(turn) * TRACK, turn * 180 / Math.PI + 90, 1.35, { up: 0 }); }
  giant('tt_alpaca', LOOP[0], LOOP[1], 60, 1.5, { up: 0 }); giant('tt_capybara', LOOP[0] + 1.2, LOOP[1] - 0.9, 110, 1, { up: 0 }); giant('tt_pineapple', LOOP[0] - 1, LOOP[1] - 1, 20, 0.8, { up: 0 });
  put('ar_robot', -15, -10.6, 90); put('ar_claw', -14.4, -7.4, 90); put('ar_claw', -14.4, -6.1, 90);
  put('tt_basketball', -15.5, -1.3, 0, { up: 0, scale: 1.6 }); put('sc_ball', -14.9, -0.6, 0, { up: 0, scale: 1.6 });
  stack(-15.2, 10.4, 30, ['tt_block_3', 'tt_block_2', 'tt_block_1'], 1.4); giant('tt_block_1', -16.9, 11.3, -10, 1.1); giant('tt_dice', -14.8, 8.4, 50, 0.9, { up: 0 });
  giant('tt_plush_1', -19.4, 10.6, 120, 1.4, { up: 0 }); giant('tt_plush_3', -18.4, 11.8, 150, 1.1, { up: 0 });
  put('beanbag', -19.6, -12.2, 60); put('beanbag_b', -18.2, -13.4, 20); put('st_balloon_shapes', -14.4, 12.2, 80); put('rh_balloon_2', -14.2, -12.2, 0);
}
