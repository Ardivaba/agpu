// scene-court.mjs — storey 20, the court: a squash court in a sports hall, seen square (Code/Court.gs is its rule:
// WIDE, DEEP, BALL, BALL_HIGH and BALLS are Court.Wide, Court.Deep, Court.Ball, Court.BallHigh and Court.Balls). The
// playing floor is pale sprung boards inside x -WIDE..WIDE and z -DEEP..DEEP, in 2 m plates, a FloorPiece each, with
// the lines painted in red: a line across the court SHORT either side of its middle (the balls after the first are
// served over their middles), a half court line and two service boxes on the camera's side, and a ring round the
// spot each ball is served over. Every wall's face stands exactly where the rule turns the ball: the front wall on
// the far side, WALL_HIGH tall, with its tin, its service line and the out line OUT up; the side walls, whose out
// line and top run down from the front wall's to SIDE_NEAR at the camera's end, as a squash court's do; and on the
// camera's side a kerb KERB high, low enough to hide nobody's feet. Behind the front wall is the spectators' gallery:
// a deck level with the wall's top behind a rail, Synty's bleachers and their crowd on it. The -x wing is the
// players' side: lockers, the vending machines and the water cooler along a partition under the scoreboard, benches,
// bags and rackets. Nothing hangs over the court: its lamps have no fitting, 12.5 m up.
// A ball is a rubber ball BALL in radius with a seam round it, built along +z (CourtPiece turns that the way it
// flies): one for nobody and one in every seat's colour for each ball of the round, out of sight until CourtPiece
// shows the one its ball wears. Each ball has a line from over the storey and a claw that holds it before its serve.
import path from 'node:path';
import { HALF, BACK, MID, WING_MID, SIDE, WING } from './scene-building.mjs';
import { mergeGlb, lathe, quad } from './merge-glb.mjs';
import { COLOURS } from './scene-bell.mjs';

export const STOREY = 20, WIDE = 11, DEEP = 7.5, BALL = 0.45, BALL_HIGH = 1.1, BALLS = 3;
export const WALL_HIGH = 5, OUT = 4.6, SIDE_NEAR = 2.2, KERB = 0.3, THICK = 0.3, SHORT = 2.5, BOX_X = 8, BOX_Z = 5.5, LINE = 0.1;
/** Where each ball is served over (Court.Serves has the same). */
export const SERVES = [[0, 0], [0, SHORT], [0, -SHORT]];
/** CourtPiece's kinds. */
const RUBBER = 0, CABLE = 1, CLAW = 2;

const shops = name => 'shops:SM_' + name;
export const assets = {
  ct_duffle: shops('Prop_Sport_DuffleBag_01'), ct_racket_bag: shops('Prop_Sport_Tennis_Racket_Bag_01'), ct_shuttle_bag: shops('Prop_Sport_Badminton_Racket_Bag_01'),
  ct_racket: shops('Prop_Sport_Tennis_Racket_01'), ct_racket_light: shops('Prop_Sport_Badminton_Racket_01'), ct_ball_rack_1: shops('Prop_Sport_BallRack_01'), ct_ball_rack_2: shops('Prop_Sport_BallRack_02'),
  ct_gym_bench: shops('Prop_Gym_Gym_Bench_01'), ct_bin: shops('Prop_Rubbish_Bin_01'), ct_towel_rail: shops('Prop_TowelRail_01'), ct_tennis_ball: shops('Prop_Sport_Tennis_Ball_01'),
  ct_sign_sports: [shops('Sign_3dText_Sports_01'), { glow: [2.5, 2.5, 2.5] }], ct_sign_gym: [shops('Sign_Large_Gym_01'), { glow: [1.6, 1.6, 1.6] }], ct_exit: [shops('Sign_Exit_01'), { glow: [2, 2, 2] }],
  ct_bottle: 'palm:SM_Prop_Drink_Bottle_01', ct_extinguisher: 'office:SM_Prop_Fire_Extinguisher_01', ct_wet_floor: 'office:SM_Prop_Sign_Wetfloor_01',
};

const HALL = [1, 0.97, 0.9], TUBE = [0.9, 0.96, 1];
const WOODS = {
  wood_a: { color: [0.8, 0.62, 0.38], roughness: 0.38, name: 'court_wood_a' }, wood_b: { color: [0.765, 0.585, 0.35], roughness: 0.38, name: 'court_wood_b' }, wood_c: { color: [0.83, 0.655, 0.415], roughness: 0.38, name: 'court_wood_c' },
  line: { color: [0.7, 0.06, 0.05], roughness: 0.45, name: 'court_floor_line' }, apron: { color: [0.06, 0.1, 0.17], roughness: 0.75, name: 'court_apron' },
};
const PLASTER = { color: [0.8, 0.8, 0.77], roughness: 0.7, name: 'court_plaster' }, RED = { color: [0.74, 0.06, 0.05], roughness: 0.5, emissive: [0.1, 0.006, 0.005], name: 'court_out_line' };
const TIN = { color: [0.42, 0.45, 0.5], roughness: 0.35, metallic: 0.6, name: 'court_tin' }, UNDER = { color: [0.04, 0.04, 0.05], roughness: 0.9, name: 'court_under' };
const STEEL = { color: [0.1, 0.1, 0.11], roughness: 0.5, metallic: 0.5, name: 'court_steel' }, DECK = { color: [0.2, 0.21, 0.23], roughness: 0.9, name: 'court_deck' };
const BOARD_BACK = { color: [0.03, 0.03, 0.035], roughness: 0.6, name: 'court_board' }, DIGIT = { color: [1, 0.7, 0.2], roughness: 1, emissive: [7, 3.6, 0.5], name: 'court_digit' };
const GRIP = { color: [0.95, 0.72, 0.05], roughness: 0.5, emissive: [0.3, 0.2, 0], name: 'court_claw_grip' };

const chance = (a, b) => { const v = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453; return v - Math.floor(v); };
const PLATE = 2, BOARD = 0.25, JOINT = 0.5;
/** What the floor is at (x, z). */
function look(x, z) {
  const ax = Math.abs(x), h = LINE / 2;
  if (ax > WIDE || Math.abs(z) > DEEP) return 'apron';
  if (Math.abs(Math.abs(z) - SHORT) < h) return 'line';
  if (ax < h && z > SHORT) return 'line';
  if (Math.abs(ax - BOX_X) < h && z > SHORT && z < BOX_Z + h) return 'line';
  if (Math.abs(z - BOX_Z) < h && ax > BOX_X) return 'line';
  const board = Math.floor((x + WIDE) / BOARD + 1e-6) % 16, shift = Math.floor(chance(board, 3) * 4) * JOINT, part = Math.floor((z + DEEP + shift) / 2 + 1e-6) % 4;
  return ['wood_a', 'wood_b', 'wood_c'][Math.floor(chance(board, part + 9) * 3)];
}
const span = (from, to, by) => Array.from({ length: Math.round((to - from) / by) + 1 }, (_, k) => from + k * by);
const EDGES_X = [...span(-WIDE, WIDE, BOARD), ...[-1, 1].flatMap(s => [s * LINE / 2, s * (BOX_X - LINE / 2), s * (BOX_X + LINE / 2)])];
const EDGES_Z = [...span(-DEEP, DEEP, JOINT), ...[-1, 1].flatMap(s => [s * SHORT - LINE / 2, s * SHORT + LINE / 2]), BOX_Z - LINE / 2, BOX_Z + LINE / 2];

/** A hoop round the y axis whose outside is `outer` metres from it, of a tube `thick` metres in radius. */
function hoop(outer, thick, around = 32, sides = 6) {
  const positions = [], normals = [], uvs = [], indices = [], middle = outer - thick;
  for (let i = 0; i <= around; i++) for (let j = 0; j <= sides; j++) {
    const u = i / around * Math.PI * 2, v = j / sides * Math.PI * 2, out = Math.cos(v), up = Math.sin(v);
    positions.push((middle + thick * out) * Math.cos(u), thick * up, (middle + thick * out) * Math.sin(u));
    normals.push(out * Math.cos(u), up, out * Math.sin(u)); uvs.push(i / around, j / sides);
  }
  for (let i = 0; i < around; i++) for (let j = 0; j < sides; j++) { const q = i * (sides + 1) + j; indices.push(q, q + 1, q + sides + 2, q, q + sides + 2, q + sides + 1); }
  return { positions, normals, uvs, indices };
}
const sphere = (r, rings = 12, segments = 24) => lathe(Array.from({ length: rings + 1 }, (_, k) => [Math.sin(k * Math.PI / rings) * r, -Math.cos(k * Math.PI / rings) * r]), segments);
const flat = (corners, toward) => quad(corners, corners.map(() => [0, 0]), toward);

export default function ({ scene, add, place, box, sheet, lamp, material, texture, level, catalog, quat, root, KIT }) {
  const Y = level(STOREY);
  const meshes = new Map();
  const mesh = (name, items) => { const file = `${KIT}/${name}.glb`; mergeGlb(path.join(root, file), name, items); scene.meshes.push({ name, gltf: file }); return name; };
  const falls = () => [{ type: 'FloorPiece', Storey: STOREY }];
  const inside = (x, z) => x > -HALF && z > -HALF - 1.5;
  /** A model by its bounds: (cx, cz) is the middle of its footprint (o.back: of its back face), o.up its foot over the floor. What stands on the play square or the gallery goes with the floor. */
  const origin = (key, cx, cz, yaw, o) => {
    const a = catalog[key], s = Array.isArray(o.scale) ? o.scale : [o.scale ?? 1, o.scale ?? 1, o.scale ?? 1], turn = yaw * Math.PI / 180;
    const mx = (a.min[0] + a.max[0]) / 2 * s[0], mz = (o.back ? a.min[2] : (a.min[2] + a.max[2]) / 2) * s[2];
    return [cx - (mx * Math.cos(turn) + mz * Math.sin(turn)), (o.up ?? 0) - a.min[1] * s[1], cz - (-mx * Math.sin(turn) + mz * Math.cos(turn))];
  };
  const put = (key, cx, cz, yaw = 0, o = {}) => { if (!catalog[key]) return place(key, 0, 0); const [x, y, z] = origin(key, cx, cz, yaw, o); return place(key, x, z, yaw, { ...(inside(cx, cz) ? { components: falls() } : {}), ...o, y: Y + y }); };
  const tall = (key, scale = 1) => catalog[key] ? (catalog[key].max[1] - catalog[key].min[1]) * scale : 0;
  const wide = (key, scale = 1) => catalog[key] ? (catalog[key].max[0] - catalog[key].min[0]) * scale : 0;
  const part = (name, meshName, x, z, components = falls(), shadows = true) => add({ name, mesh: meshName, position: [x, Y, z], rotation: quat(0), scale: [1, 1, 1], castShadows: shadows, components });

  material('court_vinyl', { color: [0.07, 0.12, 0.2, 1], roughness: 0.7 });
  material('court_block', { texture: texture('shops', 'polygonshops_building_brick_white_01'), color: [0.62, 0.66, 0.72, 1], roughness: 0.9 });
  material('court_white', { color: [0.74, 0.74, 0.72, 1], roughness: 0.75 });
  material('court_band', { color: [0.08, 0.2, 0.42, 1], roughness: 0.6 });
  material('court_cable', { color: [0.05, 0.05, 0.06, 1], roughness: 0.5, metallic: 0.6 });

  // ---- the floor: a plate every PLATE metres, cut at every board, joint and line ----
  const cuts = (edges, from, to) => [from, ...[...new Set(edges.map(v => +v.toFixed(3)))].filter(v => v > from + 1e-6 && v < to - 1e-6).sort((a, b) => a - b), to];
  for (let j = 0; j < HALF * 2 / PLATE; j++) for (let i = 0; i < HALF * 2 / PLATE; i++) {
    const x0 = -HALF + i * PLATE, z0 = -HALF + j * PLATE, cx = x0 + PLATE / 2, cz = z0 + PLATE / 2, played = Math.abs(cx) < WIDE && Math.abs(cz) < DEEP + PLATE / 2;
    const xs = played ? cuts(EDGES_X, x0, x0 + PLATE) : [x0, x0 + PLATE], zs = played ? cuts([...EDGES_Z, -DEEP, DEEP], z0, z0 + PLATE) : [z0, z0 + PLATE];
    const items = [{ box: [PLATE, 0.3, PLATE], at: [0, -0.155, 0], ...UNDER }];
    let print = '';
    for (let b = 0; b + 1 < zs.length; b++) for (let a = 0; a + 1 < xs.length; a++) {
      const [xa, xb, za, zb] = [xs[a], xs[a + 1], zs[b], zs[b + 1]], what = look((xa + xb) / 2, (za + zb) / 2);
      print += `${what}:${[xa - cx, xb - cx, za - cz, zb - cz].map(v => v.toFixed(3))};`;
      items.push({ prim: flat([[xa - cx, 0, za - cz], [xb - cx, 0, za - cz], [xb - cx, 0, zb - cz], [xa - cx, 0, zb - cz]], [0, 1, 0]), at: [0, 0, 0], ...WOODS[what] });
    }
    if (!meshes.has(print)) meshes.set(print, mesh('court_set_plate_' + meshes.size, items));
    part('court floor', meshes.get(print), cx, cz, falls(), false);
  }
  const ring = (x, z, outer) => ({ prim: lathe([[outer, 0.012], [outer - LINE, 0.012]], 40), at: [x, 0, z], ...WOODS.line });
  part('court marks', mesh('court_set_marks', [ring(0, 0, 1.5), ring(0, SHORT, 0.75), ring(0, -SHORT, 0.75)]), 0, 0, falls(), false);

  // ---- the front wall, a length to a plate: plaster, the tin, the service line, the out line; behind it the gallery's deck and rail ----
  const GALLERY_DEEP = 6.6, RAIL = 1.05, proud = 0.012;
  const band = (from, to, look) => ({ box: [PLATE, to - from, proud], at: [0, (from + to) / 2, proud / 2], ...look });
  const front = mesh('court_set_front', [
    { box: [PLATE, WALL_HIGH, 0.4], at: [0, WALL_HIGH / 2, -0.2], ...PLASTER },
    band(0, 0.48, TIN), band(0.48, 0.58, RED), band(2, 2.1, RED), band(OUT, OUT + 0.12, RED),
    { box: [PLATE, 0.3, GALLERY_DEEP], at: [0, WALL_HIGH - 0.15, -0.4 - GALLERY_DEEP / 2], ...DECK },
    { box: [PLATE, 0.07, 0.07], at: [0, WALL_HIGH + RAIL, -0.2], ...STEEL }, { box: [PLATE, 0.04, 0.04], at: [0, WALL_HIGH + RAIL * 0.5, -0.2], ...STEEL },
    ...[-0.5, 0.5].map(x => ({ box: [0.06, RAIL, 0.06], at: [x, WALL_HIGH + RAIL / 2, -0.2], ...STEEL })),
  ]);
  for (let x = -WIDE + PLATE / 2; x < WIDE; x += PLATE) part('court front wall', front, x, -DEEP);
  const end = mesh('court_set_gallery_end', [{ box: [THICK, WALL_HIGH, GALLERY_DEEP + 0.4], at: [0, WALL_HIGH / 2, -(GALLERY_DEEP + 0.4) / 2], ...PLASTER }, { box: [THICK, 0.12, GALLERY_DEEP + 0.4], at: [0, WALL_HIGH + RAIL, -(GALLERY_DEEP + 0.4) / 2], ...STEEL },
    ...span(-GALLERY_DEEP, -0.4, 1.24).map(z => ({ box: [0.06, RAIL, 0.06], at: [0, WALL_HIGH + RAIL / 2, z], ...STEEL }))]);
  for (const s of [-1, 1]) part('court gallery end', end, s * (WIDE + THICK / 2), -DEEP);

  // ---- the side walls, six lengths a side: the top and the out line run down toward the camera ----
  const LENGTHS = 6, LONG = DEEP * 2 / LENGTHS, topAt = z => WALL_HIGH + (SIDE_NEAR + WALL_HIGH - OUT - WALL_HIGH) * (z + DEEP) / (DEEP * 2), DROP = WALL_HIGH - OUT;
  for (const o of [-1, 1]) for (let k = 0; k < LENGTHS; k++) {
    const cz = -DEEP + (k + 0.5) * LONG, z0 = -LONG / 2, z1 = LONG / 2, h0 = topAt(cz + z0), h1 = topAt(cz + z1), out = o * THICK, lip = -o * proud;
    const side = mesh(`court_set_side_${o < 0 ? 'l' : 'r'}_${k}`, [
      { prim: flat([[0, 0, z0], [0, 0, z1], [0, h1, z1], [0, h0, z0]], [-o, 0, 0]), at: [0, 0, 0], ...PLASTER },
      { prim: flat([[out, 0, z0], [out, 0, z1], [out, h1, z1], [out, h0, z0]], [o, 0, 0]), at: [0, 0, 0], ...PLASTER },
      { prim: flat([[0, 0, z0], [out, 0, z0], [out, h0, z0], [0, h0, z0]], [0, 0, -1]), at: [0, 0, 0], ...PLASTER },
      { prim: flat([[0, 0, z1], [out, 0, z1], [out, h1, z1], [0, h1, z1]], [0, 0, 1]), at: [0, 0, 0], ...PLASTER },
      { prim: flat([[0, h0, z0], [0, h1, z1], [out, h1, z1], [out, h0, z0]], [0, 1, 0]), at: [0, 0, 0], ...RED },
      { prim: flat([[lip, h0 - DROP, z0], [lip, h1 - DROP, z1], [lip, h1 - DROP + 0.12, z1], [lip, h0 - DROP + 0.12, z0]], [-o, 0, 0]), at: [0, 0, 0], ...RED },
    ]);
    part('court side wall', side, o * WIDE, cz);
  }

  // ---- the kerb on the camera's side ----
  const kerb = mesh('court_set_kerb', [{ box: [PLATE, KERB, 0.2], at: [0, KERB / 2, 0.1], ...PLASTER }, { box: [PLATE, 0.02, 0.2], at: [0, KERB + 0.01, 0.1], ...RED }]);
  for (let x = -WIDE + PLATE / 2; x < WIDE; x += PLATE) part('court kerb', kerb, x, DEEP, falls(), false);
  for (const s of [-1, 1]) box('court kerb end', [s * (WIDE + THICK / 2), Y + SIDE_NEAR / 2 + 0.2, DEEP + 0.1], [THICK, SIDE_NEAR + 0.4, 0.2], 'court_white', { components: falls() });

  // ---- the balls: one for nobody and one a seat for every ball of the round; each ball's line and claw ----
  const seam = (r, look) => [{ prim: hoop(r + 0.012, 0.03), at: [0, 0, 0], ...look }, { prim: hoop(r + 0.012, 0.03), at: [0, 0, 0], roll: 90, ...look }];
  const balls = [[0.8, 0.8, 0.78], ...COLOURS].map((colour, v) => mesh('court_set_ball_' + v, [
    { prim: sphere(BALL), at: [0, 0, 0], color: colour, emissive: colour.map(c => c * (v ? 0.9 : 0.3)), roughness: 0.45, name: 'court_ball_' + v },
    ...seam(BALL, v ? { color: [0.97, 0.97, 0.95], emissive: [0.35, 0.35, 0.33], roughness: 0.5, name: 'court_ball_seam' } : { color: [0.1, 0.1, 0.12], roughness: 0.5, name: 'court_ball_seam_dark' }),
  ]));
  const claw = mesh('court_set_claw', [
    { prim: lathe([[0, BALL + 0.02], [0.2, BALL + 0.02], [0.2, BALL + 0.11], [0.05, BALL + 0.16], [0, BALL + 0.16]], 12), at: [0, 0, 0], ...STEEL },
    ...[0, 120, 240].flatMap(yaw => [
      { box: [0.07, 0.05, BALL + 0.08], at: [Math.sin(yaw * Math.PI / 180) * (BALL + 0.08) / 2, BALL + 0.05, Math.cos(yaw * Math.PI / 180) * (BALL + 0.08) / 2], yaw, ...STEEL },
      { box: [0.07, BALL + 0.1, 0.05], at: [Math.sin(yaw * Math.PI / 180) * (BALL + 0.055), BALL / 2, Math.cos(yaw * Math.PI / 180) * (BALL + 0.055)], yaw, ...STEEL },
      { box: [0.1, 0.12, 0.08], at: [Math.sin(yaw * Math.PI / 180) * (BALL + 0.05), 0, Math.cos(yaw * Math.PI / 180) * (BALL + 0.05)], yaw, ...GRIP },
    ]),
  ]);
  for (let b = 0; b < BALLS; b++) {
    balls.forEach((ball, v) => add({ name: 'court ball', mesh: ball, position: [0, Y - 600, 0], rotation: quat(0), scale: [1, 1, 1], components: [{ type: 'CourtPiece', Kind: RUBBER, Which: b, Wears: v }] }));
    add({ name: 'court claw', mesh: claw, position: [0, Y - 600, 0], rotation: quat(b * 40), scale: [1, 1, 1], components: [{ type: 'CourtPiece', Kind: CLAW, Which: b }] });
    add({ name: 'court line', mesh: 'block', material: 'court_cable', position: [0, Y - 600, 0], rotation: quat(0), scale: [0.045, 1, 0.045], castShadows: false, components: [{ type: 'CourtPiece', Kind: CABLE, Which: b }] });
  }

  // ---- the light: four lamps over the court, two raking in from the walls, the gallery's and the players' side's own ----
  for (const [x, z] of [[-5.5, -3.75], [5.5, -3.75], [-5.5, 3.75], [5.5, 3.75]]) lamp(x, Y + 12.5, z, HALL, 1.7, 24, { dir: [0, -1, 0], cone: 0.3, radius: 0.5 });
  lamp(BACK + 1.2, Y + 9.5, 6, HALL, 0.7, 38, { dir: [0.85, -0.45, -0.25], cone: 0.7, radius: 0.35, shadows: false });
  lamp(6, Y + 9.5, BACK + 1.2, HALL, 0.7, 38, { dir: [-0.25, -0.45, 0.85], cone: 0.7, radius: 0.35, shadows: false });
  for (const x of [-5.5, 5.5]) lamp(x, Y + WALL_HIGH + 5.2, -DEEP - 2.6, HALL, 1, 13, { shadows: false, radius: 0.4 });
  for (const z of [-2.5, 7]) lamp(WING_MID, Y + 5.6, z, TUBE, 1.1, 14, { shadows: false, radius: 0.4 });

  // ---- the gallery: Synty's bleachers on the deck, the crowd on their rows ----
  const ROWS = [[0.52, -1.1], [1.05, -2.05], [1.61, -3.12], [2.15, -4.22]], STAND = -DEEP - 1.3, front_z = STAND - (catalog.rh_bleachers_1 ? catalog.rh_bleachers_1.max[2] : 0.37);
  for (let n = 0; n < 4; n++) {
    const x = -10 + n * 5;
    place('rh_bleachers_1', x, front_z, 0, { y: Y + WALL_HIGH, components: falls() });
    ROWS.forEach(([up, deep], k) => [0, 1].forEach(half => {
      if ((n * 3 + k * 5 + half * 7) % 5 === 0) return;
      const key = `rh_crowd_group_${(n + k + half * 2) % 4 + 1}`, across = wide(key, 0.72) || 2.2;
      place(key, x + 0.15 + half * 2.45 + ((n * 7 + k * 3 + half) % 3) * 0.5 * Math.max(2.3 - across, 0), front_z + deep, 0, { y: Y + WALL_HIGH + up, scale: 0.72, shadows: false, components: falls() });
    }));
  }

  // ---- the wings' floor and walls: vinyl underfoot, painted block with a band ----
  sheet('hall floor', 'up', [WING_MID, Y, MID], [WING, SIDE], 'court_vinyl', 4);
  sheet('hall floor', 'up', [0, Y, WING_MID], [HALF * 2, WING], 'court_vinyl', 4);
  sheet('hall wall', '+x', [BACK + 0.02, Y + 3, MID], [SIDE, 6], 'court_block', 3);
  sheet('hall wall', '+z', [MID, Y + 3, BACK + 0.02], [SIDE, 6], 'court_block', 3);
  for (const [up, high, deep] of [[0.6, 1.2, 0.05], [5.9, 0.2, 0.08]]) {
    box('hall band', [BACK + 0.02 + deep / 2, Y + up, MID], [deep, high, SIDE], 'court_band', { shadows: false });
    box('hall band', [MID, Y + up, BACK + 0.02 + deep / 2], [SIDE, high, deep], 'court_band', { shadows: false });
  }

  // ---- the players' side, the -x wing: a partition with the lockers, the machines and the scoreboard; benches, bags, rackets ----
  const WALL = BACK + 0.14, SCREEN = -6.6, FACE = SCREEN + 0.16, LEFT = BACK + 0.3, RIGHT = -HALF - 0.5, ACROSS = RIGHT - LEFT, AT = (LEFT + RIGHT) / 2;
  box('hall partition', [AT, Y + 3, SCREEN], [ACROSS, 6, 0.3], 'court_white');
  box('hall partition band', [AT, Y + 0.6, FACE], [ACROSS, 1.2, 0.04], 'court_band', { shadows: false });
  put('wr_lockers', -20.3, FACE, 0, { back: true }); put('wr_lockers', -18.05, FACE, 0, { back: true }); put('of_vending', -16.2, FACE, 0, { back: true }); put('pk_vending_2', -14.85, FACE, 0, { back: true });
  put('of_water_cooler', -13.85, FACE + 0.1, 0, { back: true }); put('ct_bin', -15.55, FACE + 0.9, 0); put('ct_extinguisher', -17.1, FACE + 0.1, 0, { back: true });
  lamp(-15.5, Y + 2.3, FACE + 1.2, TUBE, 0.6, 5, { shadows: false, radius: 0.3 });
  const seg = (x, y, w, h) => ({ box: [w, h, 0.03], at: [x, y, 0.075], ...DIGIT });
  const nought = (x, y, w, h, t = 0.13) => [seg(x, y + h / 2 - t / 2, w, t), seg(x, y - h / 2 + t / 2, w, t), seg(x - w / 2 + t / 2, y, t, h), seg(x + w / 2 - t / 2, y, t, h)];
  const BOARD_WIDE = 5.2, BOARD_HIGH = 2;
  const board = mesh('court_set_scoreboard', [
    { box: [BOARD_WIDE, BOARD_HIGH, 0.12], at: [0, 0, 0], ...BOARD_BACK }, { box: [BOARD_WIDE + 0.16, 0.08, 0.16], at: [0, BOARD_HIGH / 2, 0], ...STEEL }, { box: [BOARD_WIDE + 0.16, 0.08, 0.16], at: [0, -BOARD_HIGH / 2, 0], ...STEEL },
    ...nought(-1.45, 0.12, 0.8, 1.3), ...nought(1.45, 0.12, 0.8, 1.3), seg(0, 0.4, 0.14, 0.14), seg(0, -0.16, 0.14, 0.14),
    ...COLOURS.map((colour, k) => ({ box: [0.3, 0.1, 0.03], at: [(k - 3.5) * 0.56, -0.8, 0.075], color: colour, emissive: colour.map(c => c * 1.6), roughness: 1, name: 'court_board_seat_' + k })),
  ]);
  add({ name: 'scoreboard', mesh: board, position: [AT, Y + 4.3, FACE], rotation: quat(0), scale: [1, 1, 1], castShadows: false });
  for (const x of [-20.6, -17.5, -14.4]) put('ar_bench', x, -3.6, 0);
  put('ct_duffle', -20.4, -3.6, 20, { up: tall('ar_bench') }); put('towel', -17.9, -3.6, 90, { up: tall('ar_bench') + 0.005, scale: 0.42, shadows: false }); put('ct_bottle', -17, -3.6, 0, { up: tall('ar_bench') });
  put('ct_racket_bag', -13.6, -3.4, 80); put('ct_racket', -15.2, -2.9, 30, { up: 0.01, pitch: 90 }); put('ct_shuttle_bag', -19.3, -2.7, -25); put('ct_duffle', -16.3, -2.6, 100);
  put('ct_tennis_ball', -18.6, -2.3, 0); put('ct_tennis_ball', -15.9, -1.6, 0); put('ct_bottle', -20.9, -2.8, 0);
  put('ct_ball_rack_1', WALL, 0.4, 90, { back: true, up: 1.1, scale: 1.5 }); put('ct_ball_rack_2', WALL, 9, 90, { back: true, up: 1.1, scale: 1.5 }); put('ct_towel_rail', WALL, 7.6, 90, { back: true, up: 1.3, scale: 1.5 });
  put('ct_gym_bench', -19.6, 2.2, 0); put('ct_gym_bench', -17.4, 2.2, 0); put('ct_racket_light', -18.5, 3.3, 60, { up: 0.01, pitch: 90 }); put('ct_duffle', -20.6, 3.6, -40);
  for (const x of [-20.6, -17.5]) put('ar_bench', x, 8.2, 0);
  put('ct_racket_bag', -21.2, 8.6, 95); put('ct_bottle', -17.2, 8.2, 0, { up: tall('ar_bench') }); put('ct_duffle', -18.9, 9.2, 15); put('ct_wet_floor', -15.2, 9.6, 20);
  put('ct_sign_gym', WALL, 4.4, 90, { back: true, up: 3.6, scale: 0.8, shadows: false }); put('ct_exit', WALL, -4.2, 90, { back: true, up: 3.1, shadows: false }); put('of_clock_1', WALL, -1.2, 90, { back: true, up: 3.3, scale: 3 });
  put('wr_locker', WALL + 0.4, 10.2, 90); put('wr_locker', WALL + 0.4, 10.9, 90); put('wr_locker', WALL + 0.4, 11.6, 90);

  // ---- the -z wing behind the gallery: the hall's name on the wall, what is stored under the stand ----
  put('ct_sign_sports', -4.5, WALL, 0, { back: true, up: 1.2, scale: 1.6, shadows: false });
  put('wr_lockers', 8.4, WALL + 0.4, 0); put('wr_lockers', 10.7, WALL + 0.4, 0); put('ar_bench', 9.5, -19.6, 0);

  // ---- beside the court on the play square: the players' benches along the kerb on the camera's side ----
  for (const x of [-7, 7]) { put('ar_bench', x, 10.4, 0); put('ct_duffle', x + 1.6, 10.6, 30); put('ct_bottle', x - 0.5, 10.4, 0, { up: tall('ar_bench') }); }
  put('ct_racket_bag', -5.2, 10.9, 70); put('towel', 7.3, 10.4, 90, { up: tall('ar_bench') + 0.005, scale: 0.42, shadows: false }); put('ct_racket', 5.1, 10.9, 140, { up: 0.01, pitch: 90 });
}
