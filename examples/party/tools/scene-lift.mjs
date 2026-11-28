// scene-lift.mjs — storey 17, the lift: a hotel's lift lobby, seen square (Code/Lift.gs is its rule: WIDE, NEAR,
// FRONT and DEEP are Lift.Wide, Lift.Near, Lift.Front and Lift.Deep, TAKES and AT_X Lift.Takes and Lift.CarAt). Five
// platform lifts stand in a row along a wall built across the far side of the play square, each as wide as the seats
// it takes. The play square is one floor of 2 m plates, a FloorPiece each: marble in two tones, carpet from the
// seats' start up a runner to a hall before the lifts and a finger of it, as wide as its lift, to each platform; a
// platform is a calm dark green inside a brass kerb line. The floor ends NEAR toward the camera, and its rows from
// EDGE_LEAST on are LiftPiece's, which drops them a strip at a time as Lift.Edge comes in; a glow comes up the drop. A lift is a panel on the wall under a header with a lamp
// for every seat it takes (always lit) and its call lamp over that, two thin posts at its front corners with a beam
// each back to the wall, and a gate of bars round its front and sides, which LiftPiece keeps sunk in the floor and
// raises as the lift shuts. The call lamp is a dark globe with four lit twins (amber, green, red, dim amber), and a
// lit twin of the panel shows while the lift is open: LiftPiece shows each in its state. The wall stands in
// 2 m lengths, a FloorPiece each. The wings are the lobby: the front desk, luggage, sofas and plants. Nothing hangs
// over the play square: its lamps have no fitting, 12.5 m up.
import path from 'node:path';
import { HALF, BACK, MID, WING_MID, SIDE, WING } from './scene-building.mjs';
import { mergeGlb, lathe, quad } from './merge-glb.mjs';

export const STOREY = 17, WIDE = 12.4, NEAR = 12, STRIP = 4, EDGE_LEAST = -4, FRONT = 9, DEEP = 1.7, PLATE = 2, TAKES = [2, 1, 3, 1, 2], AT_X = [-7.55, -4, 0, 4, 7.55];
export const widthOf = i => TAKES[i] * 0.9 + 0.6;
/** The gate's rail is GATE_HIGH over the floor when the lift is shut and LiftPiece.Sinks lower when it is not; the wall is WALL_HIGH. */
export const GATE_HIGH = 0.8, WALL_HIGH = 7, KERB_LINE = 0.14;
/** LiftPiece's states, a bit each in a lamp's Shows. */
const COMING = 2, OPEN = 4, CLOSING = 8, SHUT = 16;

const casino = name => 'casino:SM_' + name;
export const assets = {
  lf_luggage_1: casino('Prop_Luggage_01'), lf_luggage_2: casino('Prop_Luggage_02'), lf_luggage_3: casino('Prop_Luggage_03'), lf_luggage_4: casino('Prop_Luggage_04'), lf_luggage_5: casino('Prop_Luggage_05'),
  lf_luggage_cart: casino('Prop_Luggage_Cart_01'), lf_bell: casino('Prop_Reception_Bell_01'), lf_reception_sign: casino('Prop_Reception_Sign_01'),
  lf_front_desk: casino('Prop_Front_Desk_01'),
  lf_couch: casino('Prop_Couch_Suite_01'), lf_chair: casino('Prop_Chair_Suite_02'), lf_table: casino('Prop_Table_Suite_01'), lf_coffee_table: casino('Prop_Coffee_Table_01'),
  lf_pot_1: casino('Prop_Pot_Plants_01'), lf_pot_3: casino('Prop_Pot_Plants_03'), lf_pot_4: casino('Prop_Pot_Plants_04'), lf_plant_tall_1: casino('Env_Plant_Tall_01'),
  lf_chandelier: [casino('Prop_Chandelier_01'), { glow: [3, 3, 3] }], lf_lamp_1: [casino('Prop_Lamp_01'), { glow: [3, 3, 3] }], lf_lamp_2: [casino('Prop_Lamp_02'), { glow: [3, 3, 3] }],
  lf_picture_1: casino('Prop_Picture_01'), lf_picture_2: casino('Prop_Picture_02'), lf_picture_3: casino('Prop_Picture_03'), lf_picture_4: casino('Prop_Picture_04'), lf_picture_5: casino('Prop_Picture_05'),
  lf_pillar: casino('Prop_Pillar_01'), lf_phone: casino('Prop_Hotel_Phone_01'), lf_sofa: casino('Prop_Sofa_01'),
  lf_text: ['shops:SM_Sign_Text_Elevator_01', { glow: [3, 3, 3] }],
};

const WARM = [1, 0.93, 0.82], BULB = [1, 0.8, 0.55];
const BRASS = { color: [0.8, 0.55, 0.16], roughness: 0.45, metallic: 0.3, name: 'lift_brass' }, DARK = { color: [0.05, 0.05, 0.06], roughness: 0.7, name: 'lift_dark' };
const WOOD = { color: [0.17, 0.09, 0.05], roughness: 0.55, name: 'lift_wood' }, KERB = { color: [0.1, 0.105, 0.12], roughness: 0.6, metallic: 0.3, name: 'lift_kerb' };
const RED = { color: [0.86, 0.09, 0.07], roughness: 0.4, emissive: [0.55, 0.04, 0.03], name: 'lift_door' }, BRIGHT = { color: [1, 0.66, 0.12], roughness: 0.4, emissive: [1.8, 0.9, 0.1], name: 'lift_door_rail' };
const GLOBE = { color: [0.09, 0.08, 0.07], roughness: 0.25, metallic: 0.2, name: 'lift_globe' }, TAKEN = { color: [1, 0.95, 0.8], roughness: 1, emissive: [6.5, 5.8, 4.2], name: 'lift_takes' };
const STEEL = { uri: 'textures/casino_tile_tex_01.png', tile: 0.5, color: [0.86, 0.8, 0.7], roughness: 0.4, metallic: 0.5, name: 'lift_panel' };
const PAPER = { uri: 'textures/casino_wallpaper_tex_01.png', tile: 0.5, color: [0.85, 0.85, 0.85], roughness: 0.8, name: 'lift_paper' };
const LOOKS = {
  car: { color: [0.04, 0.115, 0.11], roughness: 0.8, name: 'lift_floor_car' }, brass: { color: [0.62, 0.4, 0.1], roughness: 0.6, name: 'lift_floor_brass' }, band: { color: [0.045, 0.045, 0.055], roughness: 0.8, name: 'lift_floor_band' },
  carpet: { uri: 'textures/casino_carpet_tex_03.png', color: [0.5, 0.5, 0.56], roughness: 0.95, name: 'lift_floor_carpet' },
  light: { uri: 'textures/casino_marble_tex_01.png', color: [0.17, 0.16, 0.15], roughness: 0.45, name: 'lift_floor_light' }, deep: { uri: 'textures/casino_marble_tex_01.png', color: [0.08, 0.08, 0.095], roughness: 0.45, name: 'lift_floor_deep' },
};

/** The carpet, as [x0, x1, z0, z1]: a finger to each lift, the hall before them, the runner, the seats' start. */
const HALL = [-8.4, -5.2, -3.4], CARPET = [...AT_X.map((x, i) => [x - widthOf(i) / 2, x + widthOf(i) / 2, -FRONT + KERB_LINE, HALL[1]]), [-9.2, 9.2, HALL[1], HALL[2]], [-1.65, 1.65, HALL[2], 7.4], [-8, 8, 7.4, 9.6]];
const within = (x, z, [x0, x1, z0, z1], more = 0) => x > x0 - more && x < x1 + more && z > z0 - more && z < z1 + more;
/** What the floor is at (x, z). */
function look(x, z) {
  if (z < -(FRONT + DEEP) || Math.abs(x) > WIDE || z > NEAR) return 'band';
  for (let i = 0; i < 5; i++) if (z < -FRONT + KERB_LINE && Math.abs(x - AT_X[i]) < widthOf(i) / 2 + KERB_LINE) return z < -FRONT && Math.abs(x - AT_X[i]) < widthOf(i) / 2 ? 'car' : 'brass';
  if (CARPET.some(r => within(x, z, r))) return 'carpet';
  if (CARPET.some(r => within(x, z, r, KERB_LINE))) return 'brass';
  return (Math.floor((x + HALF) / PLATE) + Math.floor((z + HALF) / PLATE)) % 2 ? 'deep' : 'light';
}
const EDGES_X = [-WIDE, WIDE, ...CARPET.flatMap(r => [r[0], r[1], r[0] - KERB_LINE, r[1] + KERB_LINE])], EDGES_Z = [-(FRONT + DEEP), -FRONT, NEAR, ...CARPET.flatMap(r => [r[2], r[3], r[2] - KERB_LINE, r[3] + KERB_LINE])];

export default function ({ scene, add, place, box, sheet, lamp, glow, material, texture, level, catalog, quat, root, KIT }) {
  const Y = level(STOREY);
  const meshes = new Map();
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

  texture('casino', 'carpet_tex_03'); texture('casino', 'marble_tex_01'); texture('casino', 'tile_tex_01');
  material('lift_carpet', { texture: texture('casino', 'carpet_tex_04'), color: [0.75, 0.75, 0.8, 1], roughness: 0.95 });
  material('lift_wall', { texture: texture('casino', 'wallpaper_tex_01'), color: [0.85, 0.85, 0.85, 1], roughness: 0.8 });
  material('lift_wood', { color: [...WOOD.color, 1], roughness: 0.55 });
  material('lift_brass', { color: [...BRASS.color, 1], roughness: 0.35, metallic: 0.7 });
  material('lift_lamp_coming', { color: [1, 0.7, 0.2, 1], emissive: [11, 5.5, 0.5], roughness: 1 });
  material('lift_lamp_open', { color: [0.3, 1, 0.4, 1], emissive: [1, 10, 2], roughness: 1 });
  material('lift_lamp_closing', { color: [1, 0.2, 0.15, 1], emissive: [9, 0.15, 0.08], roughness: 1 });
  material('lift_lamp_rode', { color: [0.6, 0.36, 0.08, 1], emissive: [1.5, 0.7, 0.06], roughness: 1 });
  material('lift_panel_lit', { color: [0.9, 0.78, 0.55, 1], emissive: [0.75, 0.6, 0.36], roughness: 1 });

  // ---- the floor: a plate every PLATE metres, cut where the pattern changes ----
  const cuts = (edges, from, to) => [from, ...[...new Set(edges.map(v => +v.toFixed(3)))].filter(v => v > from + 1e-6 && v < to - 1e-6).sort((a, b) => a - b), to];
  const ROWS = [-HALF, -10, -8, -6, ...Array.from({ length: (NEAR - EDGE_LEAST) / PLATE + 1 }, (_, k) => EDGE_LEAST + k * PLATE)];
  for (let j = 0; j + 1 < ROWS.length; j++) for (let i = 0; i < HALF * 2 / PLATE; i++) {
    const x0 = -HALF + i * PLATE, z0 = ROWS[j], deep = ROWS[j + 1] - z0, cx = x0 + PLATE / 2, cz = z0 + deep / 2, xs = cuts(EDGES_X, x0, x0 + PLATE), zs = cuts(EDGES_Z, z0, z0 + deep);
    const items = [{ box: [PLATE, 0.3, deep], at: [0, -0.155, 0], ...DARK }], uv = (x, z) => [(x - x0) / PLATE, (z - z0) / PLATE];
    let print = '';
    for (let b = 0; b + 1 < zs.length; b++) for (let a = 0; a + 1 < xs.length; a++) {
      const [xa, xb, za, zb] = [xs[a], xs[a + 1], zs[b], zs[b + 1]], what = look((xa + xb) / 2, (za + zb) / 2);
      print += `${what}:${[xa - cx, xb - cx, za - cz, zb - cz].map(v => v.toFixed(3))};`;
      items.push({ prim: quad([[xa - cx, 0, za - cz], [xb - cx, 0, za - cz], [xb - cx, 0, zb - cz], [xa - cx, 0, zb - cz]], [uv(xa, za), uv(xb, za), uv(xb, zb), uv(xa, zb)], [0, 1, 0]), at: [0, 0, 0], ...LOOKS[what] });
    }
    if (!meshes.has(print)) meshes.set(print, mesh('lift_set_plate_' + meshes.size, items));
    add({ name: 'lobby floor', mesh: meshes.get(print), position: [cx, Y, cz], rotation: quat(0), scale: [1, 1, 1], castShadows: false, components: cz > EDGE_LEAST ? [{ type: 'LiftPiece', Kind: 2 }] : falls() });
  }
  lamp(0, Y - 6, 4, [1, 0.55, 0.2], 1.2, 22, { shadows: false, radius: 0.6 });

  // ---- the wall the lifts are in: a length to a plate, paper over a wainscot ----
  const WALL_Z = -(FRONT + DEEP), length = mesh('lift_set_wall', [
    { box: [PLATE, WALL_HIGH, 0.3], at: [0, WALL_HIGH / 2, -0.15], ...PAPER }, { box: [PLATE, 1.1, 0.05], at: [0, 0.55, 0.025], ...WOOD },
    { box: [PLATE, 0.08, 0.09], at: [0, 1.14, 0.045], ...BRASS }, { box: [PLATE, 0.22, 0.42], at: [0, WALL_HIGH + 0.11, -0.15], ...BRASS },
  ]);
  for (let n = 0; n < HALF * 2 / PLATE; n++) add({ name: 'lift wall', mesh: length, position: [-HALF + (n + 0.5) * PLATE, Y, WALL_Z], rotation: quat(0), scale: [1, 1, 1], components: falls() });

  // ---- the lifts: the panel, header and posts about the middle of each platform; its gate; its lamps' lit twins ----
  const ball = (r, segments = 16) => lathe(Array.from({ length: 9 }, (_, k) => [Math.sin(k * Math.PI / 8) * r, -Math.cos(k * Math.PI / 8) * r]), segments);
  const BACK_Z = -DEEP / 2, FRONT_Z = DEEP / 2, PANEL_HIGH = 3.2, HEADER = 1.5, TAKES_HIGH = PANEL_HIGH + 0.62, CALL_HIGH = PANEL_HIGH + HEADER + 0.65, POST_HIGH = 2.9, POST = 0.07;
  for (let i = 0; i < 5; i++) {
    const w = widthOf(i), cx = AT_X[i], cz = -(FRONT + DEEP / 2), edge = w / 2 + POST / 2 + 0.02;
    const items = [
      { box: [w + 0.2, PANEL_HIGH, 0.07], at: [0, PANEL_HIGH / 2, BACK_Z + 0.035], ...STEEL }, { box: [w + 0.44, HEADER, 0.12], at: [0, PANEL_HIGH + HEADER / 2, BACK_Z + 0.06], ...KERB },
      { box: [w + 0.5, 0.08, 0.16], at: [0, PANEL_HIGH, BACK_Z + 0.08], ...BRASS }, { box: [w + 0.5, 0.1, 0.18], at: [0, PANEL_HIGH + HEADER + 0.05, BACK_Z + 0.09], ...BRASS },
      { box: [0.6, 0.7, 0.1], at: [0, CALL_HIGH - 0.25, BACK_Z + 0.05], ...BRASS }, { prim: ball(0.42), scale: [1, 1, 0.5], at: [0, CALL_HIGH, BACK_Z + 0.14], ...GLOBE },
      ...Array.from({ length: TAKES[i] }, (_, k) => ({ prim: ball(0.25), scale: [1, 1, 0.45], at: [(k - (TAKES[i] - 1) / 2) * 0.68, TAKES_HIGH, BACK_Z + 0.14], ...TAKEN })),
      ...Array.from({ length: TAKES[i] }, (_, k) => ({ box: [0.6, 0.6, 0.03], at: [(k - (TAKES[i] - 1) / 2) * 0.68, TAKES_HIGH, BACK_Z + 0.125], ...DARK })),
    ];
    for (const s of [-1, 1]) items.push(
      { box: [0.1, PANEL_HIGH, 0.1], at: [s * (w / 2 + 0.15), PANEL_HIGH / 2, BACK_Z + 0.05], ...BRASS },
      { box: [POST, POST_HIGH, POST], at: [s * edge, POST_HIGH / 2, FRONT_Z + POST / 2], ...BRASS }, { prim: ball(0.085, 10), at: [s * edge, POST_HIGH + 0.08, FRONT_Z + POST / 2], ...BRASS },
      { box: [0.05, 0.05, DEEP], at: [s * edge, POST_HIGH - 0.05, 0.02], ...BRASS });
    add({ name: 'lift', mesh: mesh('lift_set_car_' + i, items), position: [cx, Y, cz], rotation: quat(0), scale: [1, 1, 1], components: falls() });

    const bars = (long, alongX, x, z) => { const gaps = Math.max(2, Math.round(long / 0.3)); return Array.from({ length: gaps + 1 }, (_, k) => ({ box: [0.05, GATE_HIGH - 0.08, 0.05], at: [x + (alongX ? (k / gaps - 0.5) * (long - 0.1) : 0), (GATE_HIGH - 0.08) / 2, z + (alongX ? 0 : (k / gaps - 0.5) * (long - 0.1))], ...RED })); };
    const gate = mesh('lift_set_gate_' + TAKES[i], [
      { box: [w - 0.02, 0.11, 0.1], at: [0, GATE_HIGH - 0.055, FRONT_Z + POST / 2], ...BRIGHT }, ...bars(w - 0.02, true, 0, FRONT_Z + POST / 2),
      ...[-1, 1].flatMap(s => [{ box: [0.08, 0.11, DEEP - 0.04], at: [s * edge, GATE_HIGH - 0.055, -0.02], ...BRIGHT }, ...bars(DEEP - 0.04, false, s * edge, -0.02)]),
    ]);
    add({ name: 'lift gate', mesh: gate, position: [cx, Y, cz], rotation: quat(0), scale: [1, 1, 1], components: [{ type: 'LiftPiece', Kind: 0, Car: i }] });
    for (const [mat, shows] of [['lift_lamp_coming', COMING], ['lift_lamp_open', OPEN], ['lift_lamp_closing', CLOSING], ['lift_lamp_rode', SHUT]])
      glow(cx, Y + CALL_HIGH, cz + BACK_Z + 0.16, [0.96, 0.96, 0.5], mat, [{ type: 'LiftPiece', Kind: 1, Car: i, Shows: shows }]);
    box('lift lit', [cx, Y + 1.55, cz + BACK_Z + 0.085], [w - 0.1, 2.5, 0.03], 'lift_panel_lit', { shadows: false, components: [{ type: 'LiftPiece', Kind: 1, Car: i, Shows: OPEN | CLOSING }] });
    lamp(cx, Y + 3, cz + 0.3, WARM, 0.5, 5, { shadows: false, radius: 0.3 });
  }

  // ---- the light: four lamps over the lobby, two raking in from the walls ----
  for (const [x, z] of [[-5.5, -5.5], [5.5, -5.5], [-5.5, 5.5], [5.5, 5.5]]) lamp(x, Y + 12.5, z, WARM, 1.5, 24, { dir: [0, -1, 0], cone: 0.3, radius: 0.5 });
  lamp(BACK + 1.2, Y + 9.5, 6, WARM, 0.7, 38, { dir: [0.85, -0.45, -0.25], cone: 0.7, radius: 0.35, shadows: false });
  lamp(6, Y + 9.5, BACK + 1.2, WARM, 0.7, 38, { dir: [-0.25, -0.45, 0.85], cone: 0.7, radius: 0.35, shadows: false });

  // ---- the wings' floor and walls: carpet, deco paper over a dark wainscot ----
  sheet('lobby carpet', 'up', [WING_MID, Y, MID], [WING, SIDE], 'lift_carpet', 4);
  sheet('lobby carpet', 'up', [0, Y, WING_MID], [HALF * 2, WING], 'lift_carpet', 4);
  sheet('lobby wall', '+x', [BACK + 0.02, Y + 3, MID], [SIDE, 6], 'lift_wall', 3);
  sheet('lobby wall', '+z', [MID, Y + 3, BACK + 0.02], [SIDE, 6], 'lift_wall', 3);
  for (const [up, high, deep, mat] of [[0.55, 1.1, 0.08, 'lift_wood'], [1.14, 0.08, 0.12, 'lift_brass'], [5.9, 0.2, 0.12, 'lift_brass']]) {
    box('lobby wall', [BACK + 0.02 + deep / 2, Y + up, MID], [deep, high, SIDE], mat, { shadows: false });
    box('lobby wall', [MID, Y + up, BACK + 0.02 + deep / 2], [SIDE, high, deep], mat, { shadows: false });
  }
  const hung = (x, z, shadows) => {
    const size = 1.5, foot = Y + 4.3, head = foot + tall('lf_chandelier', size);
    put('lf_chandelier', x, z, 0, { up: 4.3, scale: size, shadows: false });
    box('chandelier rod', [x, (head + Y + 13.4) / 2, z], [0.06, Y + 13.4 - head, 0.06], 'lift_brass', { shadows: false });
    lamp(x, foot - 0.4, z, BULB, 1.9, 13, { shadows, radius: 0.4 });
  };
  hung(WING_MID, -7, true); hung(WING_MID, 6.5, false); hung(-7, WING_MID, false); hung(6.5, WING_MID, true); hung(WING_MID, WING_MID, false);

  // ---- the -z wing: the front desk, the luggage, the lift's name on the wall ----
  const WALL = BACK + 0.14;
  put('lf_front_desk', 6.2, -18.6, 0); put('lf_front_desk', 8.7, -18.6, 0);
  put('lf_bell', 7.6, -18.3, 0, { up: tall('lf_front_desk'), scale: 1.6 }); put('lf_reception_sign', 9.4, -18.3, 0, { up: tall('lf_front_desk'), scale: 1.8 }); put('lf_phone', 6, -18.4, 200, { up: tall('lf_front_desk'), scale: 0.8 });
  put('lf_lamp_2', 5.3, -18.4, 0, { up: tall('lf_front_desk'), shadows: false });
  put('lf_picture_4', 8.2, WALL, 0, { back: true, up: 2.2 }); put('of_clock_1', 11.6, WALL, 0, { back: true, up: 3.2, scale: 3 });
  for (const x of [5, 6.3, 7.6, 8.9]) { put('st_stanchion', x, -15.6, 0); if (x < 8.9 && catalog.st_stanchion_rope) place('st_stanchion_rope', x, -15.6, 0, { y: Y + 0.98, shadows: false }); }
  put('lf_text', 0, WALL, 0, { back: true, up: 4.3, scale: 2.6, shadows: false });
  put('lf_sofa', 0, -20.9, 0); put('lf_pot_3', -2.2, -21, 0); put('lf_pot_3', 2.2, -21, 40);
  put('lf_luggage_cart', -7.4, -16.6, 25); put('lf_luggage_1', -9, -15.9, 70); put('lf_luggage_2', -8.7, -17.6, -20); put('lf_luggage_3', -6, -17.8, 10);
  put('lf_luggage_5', -5.8, -15.7, 35); put('lf_luggage_4', -5.8, -15.7, 60, { up: tall('lf_luggage_5') }); put('lf_luggage_5', -10.3, -17, -40);
  put('lf_picture_5', -7.5, WALL, 0, { back: true, up: 2.3 }); put('lf_pot_4', -11.6, -20.6, 0); put('lf_pot_1', 12, -20.8, 0); put('lf_pot_1', 3.6, -16, 60);
  put('lf_pillar', -4.2, -21.5, 0); put('lf_pillar', 4.2, -21.5, 0);

  // ---- the -x wing: two lounges under pictures, the lift's name again ----
  put('lf_text', WALL, 0, 90, { back: true, up: 4.3, scale: 2.6, shadows: false });
  put('lf_pillar', -21.5, 4.2, 0); put('lf_pillar', -21.5, -4.2, 0);
  put('of_rug_1', -17.6, 7.6, 0, { up: 0.005, shadows: false, scale: 1.3 });
  put('lf_couch', -20, 7.6, 90); put('lf_chair', -17.6, 10.2, 180); put('lf_chair', -17.6, 5, 0); put('lf_table', -17.6, 7.6, 0);
  put('lf_lamp_1', -17.6, 7.6, 0, { up: tall('lf_table'), shadows: false }); put('lf_picture_1', WALL, 7.6, 90, { back: true, up: 2.2 });
  put('lf_pot_4', -20.8, 11.4, 0); put('lf_luggage_2', -15.2, 10.8, 120); put('lf_luggage_5', -15.3, 9.6, 80);
  put('lf_sofa', -20.9, -8, 90); put('lf_coffee_table', -19.2, -8, 0); put('lf_lamp_2', -19.2, -8, 0, { up: tall('lf_coffee_table'), shadows: false });
  put('lf_pot_3', -21, -10.2, 0); put('lf_pot_3', -21, -5.8, 70); put('lf_picture_2', WALL, -8, 90, { back: true, up: 2.2 });
  put('lf_chair', -17.4, -9.6, 215); put('lf_chair', -17.4, -6.4, -35); put('lf_picture_3', WALL, 1.8, 90, { back: true, up: 2.5 }); put('lf_picture_3', WALL, -1.8, 90, { back: true, up: 2.5 });
  put('lf_pot_1', -20.6, -13.4, 0); put('lf_plant_tall_1', -14.6, 12, 0, { up: 0.1 });

  // ---- the corner between the wings ----
  put('lf_pot_4', -19.6, -19.6, 45, { scale: 1.4 }); put('palm_pot', -20.6, -17.2, 0); put('palm_pot', -17.2, -20.6, 90); put('lf_pot_1', -18, -18, 20);
}
