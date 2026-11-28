// scene-hands.mjs — storey 24, rock paper scissors: a boxing gym at night, seen square (Code/Hands.gs is its rule:
// WIDE, DEEP, WIDE_LEAST and DEEP_LEAST are Hands.Wide, Hands.Deep, Hands.WideLeast and Hands.DeepLeast). The whole
// play square is one calm slate canvas in 2 m plates, a FloorPiece each, with the ring's last size taped on it. The
// ring is what HandsPiece moves: a padded kerb with a strip of light along its top on all four sides, three ropes over
// it on the back and the sides (none on the camera's side), a post at each corner, and outside it four dark rubber
// aprons that grow over the canvas as the ring closes: the floor ends at the light. Behind the ring a board leans
// toward the camera with the three signs in lights, left to right each one beating the next: rock, scissors, paper,
// rock. On the left the gym: heavy bags on a gallows, the dumbbells, the lockers and a bench on the wing. On the
// right, by the railing over the drop, the timekeeper's table with the bell. Nothing stands on the camera's side.
// The signs: Synty has no hand that makes a sign (its only hands are boxing gloves and a pointing foam finger), so
// the three are built here from plain shapes, a metre tall and shown GROWN times that, white with a black edge, a cuff in the seat's colour:
// a fist, a flat open hand, two fingers. One model a seat and a sign, out of sight until HandsPiece shows it.
// The light: four white lamps 12.5 m over the ring and a fill from over the camera; colour only off the canvas.
// Every lamp is under this storey's line in SyntyLights (below level + 13 m).
import path from 'node:path';
import { HALF, BACK, MID, WING_MID, SIDE, WING } from './scene-building.mjs';
import { mergeGlb, lathe } from './merge-glb.mjs';
import { COLOURS } from './scene-bell.mjs';

export const STOREY = 24, WIDE = 9.5, DEEP = 6.8, WIDE_LEAST = 3.8, DEEP_LEAST = 2.9, PLATE = 2;
export const ROCK = 0, PAPER = 1, SCISSORS = 2, EDGE = 0.028, GROWN = 1.3;
export const BOARD = { wide: 17, near: -7.9, far: -11.5, low: 0.3, high: 2.6 };
/** HandsPiece's kinds. */
const OF_SEAT = 0, BARRIER = 1, POST = 2, APRON = 3;

const shops = name => 'shops:SM_Prop_' + name;
export const assets = {
  rps_bag: shops('Gym_Boxing_Bag_01'), rps_glove_l: shops('Sport_BoxingGlove_l_01'), rps_glove_r: shops('Sport_BoxingGlove_r_01'),
  rps_pad: shops('Sport_Boxing_Pad_01'), rps_kick_pad: shops('Sport_Kick_Pad_01'), rps_dumbbells: shops('Gym_Dumbbell_Rack_01'), rps_kettle: shops('Gym_Kettle_Bell_02'), rps_kettle_b: shops('Gym_Kettle_Bell_04'),
  rps_duffle: shops('Sport_DuffleBag_01'), rps_squat: shops('Gym_Squat_Rack_01'), rps_swiss: shops('Gym_Swiss_Ball_01'),
};

const WHITE = [1, 0.97, 0.92], WARM = [1, 0.75, 0.5], COOL = [0.55, 0.75, 1];
const CANVAS = { color: [0.13, 0.145, 0.17], roughness: 0.85, name: 'hands_canvas' }, TAPE = { color: [0.3, 0.32, 0.36], roughness: 0.7, name: 'hands_tape' };
const RUBBER = { color: [0.035, 0.035, 0.04], roughness: 0.9, name: 'hands_rubber' }, PAD = { color: [0.05, 0.06, 0.09], roughness: 0.6, name: 'hands_pad' };
const LIGHT = { color: [1, 0.9, 0.75], emissive: [2.2, 1.9, 1.4], roughness: 1, name: 'hands_lip' }, STEEL = { color: [0.1, 0.1, 0.11], roughness: 0.5, metallic: 0.6, name: 'hands_steel' };
const ROPE_RED = { color: [0.5, 0.06, 0.06], roughness: 0.7, name: 'hands_rope_red' }, ROPE_WHITE = { color: [0.8, 0.8, 0.78], roughness: 0.7, name: 'hands_rope_white' };
const GLOVE = { color: [0.93, 0.93, 0.9], emissive: [0.3, 0.3, 0.29], roughness: 0.6, name: 'hands_glove' }, INK = { color: [0.004, 0.004, 0.005], roughness: 1, name: 'hands_edge' };
const PANEL = { color: [0.03, 0.032, 0.04], roughness: 0.8, name: 'hands_board' }, FACE = { color: [0.08, 0.085, 0.1], roughness: 0.7, name: 'hands_board_face' };
const RIM = { color: [1, 0.95, 0.85], emissive: [3, 2.7, 2.2], roughness: 1, name: 'hands_board_rim' }, AMBER = { color: [1, 0.6, 0.15], emissive: [4, 2.2, 0.4], roughness: 1, name: 'hands_board_arrow' };
const BRASS = { color: [0.55, 0.4, 0.14], roughness: 0.4, metallic: 0.7, name: 'hands_brass' };

const rad = deg => deg * Math.PI / 180;
const plus = (a, b) => a.map((v, i) => v + b[i]), minus = (a, b) => a.map((v, i) => v - b[i]), times = (a, s) => a.map(v => v * s);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = a => { const long = Math.hypot(...a) || 1; return a.map(v => v / long); };

/** A shape for mergeGlb's `prim` with its own normals: smooth where a point is shared. */
class Form {
  positions = []; normals = []; uvs = []; indices = [];
  point(p, n) { this.positions.push(...p); this.normals.push(...n); this.uvs.push(0, 0); return this.positions.length / 3 - 1; }
  tri(a, b, c) {
    const P = k => this.positions.slice(k * 3, k * 3 + 3), N = k => this.normals.slice(k * 3, k * 3 + 3);
    const [pa, pb, pc] = [P(a), P(b), P(c)], n = cross(minus(pb, pa), minus(pc, pa)), m = [0, 1, 2].map(i => N(a)[i] + N(b)[i] + N(c)[i]);
    if (n[0] * m[0] + n[1] * m[1] + n[2] * m[2] < 0) this.indices.push(a, c, b); else this.indices.push(a, b, c);
    return this;
  }
  face(points, toward) { const n = unit(toward), ids = points.map(p => this.point(p, n)); for (let k = 1; k + 1 < ids.length; k++) this.tri(ids[0], ids[k], ids[k + 1]); return this; }
  rows(ids) {
    for (let i = 0; i + 1 < ids.length; i++) for (let j = 0; j + 1 < ids[i].length; j++) { this.tri(ids[i][j], ids[i + 1][j], ids[i + 1][j + 1]); this.tri(ids[i][j], ids[i + 1][j + 1], ids[i][j + 1]); }
    return this;
  }
  /** A rod from a to b, r thick, with round ends. */
  rod(a, b, r, around = 14, caps = 4) {
    const d = unit(minus(b, a)), u = unit(cross(d, Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0])), v = cross(d, u);
    const rings = [...Array.from({ length: caps + 1 }, (_, i) => [a, -Math.PI / 2 + Math.PI / 2 * i / caps]), ...Array.from({ length: caps + 1 }, (_, i) => [b, Math.PI / 2 * i / caps])];
    return this.rows(rings.map(([c, lift]) => Array.from({ length: around + 1 }, (_, j) => {
      const t = j / around * Math.PI * 2, n = plus(times(d, Math.sin(lift)), times(plus(times(u, Math.cos(t)), times(v, Math.sin(t))), Math.cos(lift)));
      return this.point(plus(c, times(n, r)), n);
    })));
  }
  /** A rounded block about c: `radii` out along each axis, squarer as `square` falls from 1 (an egg) toward 0 (a box). */
  lump(c, radii, square = 1, rings = 12, around = 18) {
    const bent = (x, p) => Math.sign(x) * Math.abs(x) ** p;
    return this.rows(Array.from({ length: rings + 1 }, (_, i) => Array.from({ length: around + 1 }, (_, j) => {
      const a = Math.PI * i / rings, b = j / around * Math.PI * 2, s = [Math.sin(a) * Math.cos(b), Math.cos(a), Math.sin(a) * Math.sin(b)];
      return this.point(c.map((v, k) => v + radii[k] * bent(s[k], square)), unit(s.map((v, k) => bent(v, 2 - square) / radii[k])));
    })));
  }
  /** The same shape seen from inside: what is left of it round a smaller copy is an edge drawn round that copy. */
  inside() { this.normals = this.normals.map(v => -v); for (let k = 0; k < this.indices.length; k += 3) [this.indices[k + 1], this.indices[k + 2]] = [this.indices[k + 2], this.indices[k + 1]]; return this; }
  /** Every point through `to` (a turn and a move, no stretch but `big`). */
  set(to, big = 1) {
    for (let k = 0; k < this.positions.length; k += 3) {
      const p = to(this.positions.slice(k, k + 3).map(v => v * big), true), n = to(this.normals.slice(k, k + 3), false);
      for (let c = 0; c < 3; c++) { this.positions[k + c] = p[c]; this.normals[k + c] = n[c]; }
    }
    return this;
  }
}

const WRIST = [0, 0.26, 0];
/** A sign's hand without its cuff: it stands on its wrist at the origin, a little over a metre tall, its palm to +z. `fat` is added to every thickness. */
export function hand(which, fat = 0) {
  const f = new Form(), from = (at, deg, long) => [at[0] + Math.sin(rad(deg)) * long, at[1] + Math.cos(rad(deg)) * long, at[2]];
  const grown = (p, by) => plus(WRIST, times(minus(p, WRIST), by));
  f.rod([0, 0.12, 0], [0, 0.3, 0], 0.115 + fat);
  if (which === PAPER) {
    f.lump([0, 0.47, 0], [0.235 + fat, 0.215 + fat, 0.085 + fat], 0.55);
    [[-0.168, -20, 0.31], [-0.056, -7, 0.4], [0.056, 7, 0.42], [0.168, 20, 0.36]].forEach(([x, deg, long]) => f.rod([x, 0.6, 0], from([x, 0.6, 0], deg, long), 0.058 + fat));
    f.rod([0.17, 0.4, 0.01], from([0.17, 0.4, 0.01], 58, 0.33), 0.066 + fat);
  } else if (which === ROCK) {
    const by = 1.2;
    f.lump(grown([0, 0.5, 0], by), [0.27, 0.24, 0.2].map(v => v * by + fat), 0.75);
    for (const x of [-0.195, -0.065, 0.065, 0.195]) f.rod(grown([x, 0.66, 0.1], by), grown([x, 0.44, 0.19], by), 0.072 * by + fat);
    f.rod(grown([0.25, 0.5, 0.08], by), grown([0, 0.36, 0.23], by), 0.075 * by + fat);
  } else {
    f.lump([0, 0.46, 0], [0.24 + fat, 0.2 + fat, 0.18 + fat], 0.75);
    for (const x of [-0.08, 0.08]) f.rod([x, 0.5, 0.12], [x, 0.36, 0.17], 0.066 + fat);
    f.rod([0.2, 0.44, 0.1], [-0.02, 0.34, 0.2], 0.07 + fat);
    for (const s of [-1, 1]) f.rod([s * 0.07, 0.56, 0], from([s * 0.07, 0.56, 0], s * 17, 0.52), 0.068 + fat);
  }
  return f;
}
const cuff = (fat = 0) => lathe([[0, -fat], [0.15 + fat, -fat], [0.165 + fat, 0.025], [0.165 + fat, 0.15], [0.15 + fat, 0.175 + fat], [0, 0.175 + fat]], 20);
/** The items of a seat's hand: white, with a black edge round it, its cuff in a look. */
export const signed = (which, band) => [
  { prim: hand(which), at: [0, 0, 0], ...GLOVE }, { prim: cuff(), at: [0, 0, 0], scale: [1, 1, 0.82], ...band },
  { prim: hand(which, EDGE).inside(), at: [0, 0, 0], ...INK }, { prim: inward(cuff(EDGE)), at: [0, 0, 0], scale: [1, 1, 0.82], ...INK },
];
function inward(shape) { shape.normals = shape.normals.map(v => -v); for (let k = 0; k < shape.indices.length; k += 3) [shape.indices[k + 1], shape.indices[k + 2]] = [shape.indices[k + 2], shape.indices[k + 1]]; return shape; }

export default function ({ scene, add, place, box, sheet, lamp, material, texture, level, catalog, quat, root, KIT }) {
  const Y = level(STOREY);
  const mesh = (name, items) => { const file = `${KIT}/${name}.glb`; mergeGlb(path.join(root, file), name, items.filter(Boolean)); scene.meshes.push({ name, gltf: file }); return name; };
  const falls = () => [{ type: 'FloorPiece', Storey: STOREY }];
  const onSquare = (x, z) => x > -HALF && z > -HALF;
  const extent = (key, axis) => catalog[key] ? catalog[key].max[axis] - catalog[key].min[axis] : 0;
  const origin = (key, cx, cz, yaw, o) => {
    const a = catalog[key], s = Array.isArray(o.scale) ? o.scale : [o.scale ?? 1, o.scale ?? 1, o.scale ?? 1], turn = rad(yaw);
    const mx = (a.min[0] + a.max[0]) / 2 * s[0], mz = (o.back ? a.min[2] : (a.min[2] + a.max[2]) / 2) * s[2];
    return [cx - (mx * Math.cos(turn) + mz * Math.sin(turn)), (o.up ?? 0) - a.min[1] * s[1], cz - (-mx * Math.sin(turn) + mz * Math.cos(turn))];
  };
  /** A model by its bounds: (cx, cz) is the middle of its footprint (o.back: of its back face), o.up its foot over the floor. What stands on the play square goes with the floor. */
  const put = (key, cx, cz, yaw = 0, o = {}) => { if (!catalog[key]) return place(key, 0, 0); const [x, y, z] = origin(key, cx, cz, yaw, o); return place(key, x, z, yaw, { ...(onSquare(cx, cz) ? { components: falls() } : {}), ...o, y: Y + y }); };
  const part = (name, meshName, x, z, o = {}) => add({ name, mesh: meshName, position: [+x.toFixed(4), Y + (o.up ?? 0), +z.toFixed(4)], rotation: quat(o.yaw ?? 0), scale: [1, 1, 1], castShadows: o.shadows ?? true, components: o.components ?? falls() });

  material('hands_rubber', { color: [...RUBBER.color, 1], roughness: RUBBER.roughness });
  material('hands_wall', { texture: texture('shops', 'polygonshops_building_brick_white_01'), color: [0.2, 0.17, 0.16, 1], roughness: 0.9 });
  material('hands_band', { color: [0.5, 0.06, 0.06, 1], roughness: 0.6 });

  // ---- the canvas: a plate every PLATE metres; the ring's last size and its middle taped on it ----
  const plate = mesh('hands_set_plate', [{ box: [PLATE, 0.3, PLATE], at: [0, -0.15, 0], ...CANVAS }]);
  for (let j = 0; j < HALF * 2 / PLATE; j++) for (let i = 0; i < HALF * 2 / PLATE; i++) part('hands floor', plate, -HALF + i * PLATE + PLATE / 2, -HALF + j * PLATE + PLATE / 2, { shadows: false });
  part('hands tape', mesh('hands_set_tape', [
    ...[-1, 1].flatMap(s => [{ box: [WIDE_LEAST * 2 + 0.07, 0.004, 0.07], at: [0, 0.004, s * DEEP_LEAST], ...TAPE }, { box: [0.07, 0.004, DEEP_LEAST * 2 + 0.07], at: [s * WIDE_LEAST, 0.004, 0], ...TAPE }]),
    { prim: lathe([[1.2, 0.004], [1.13, 0.004]], 64), at: [0, 0, 0], ...TAPE },
  ]), 0, 0, { shadows: false });

  // ---- the ring, which HandsPiece moves: a kerb with a strip of light and three ropes a side (the camera's side has the kerb alone), a post a corner, an apron a side ----
  const kerb = [{ box: [2, 0.17, 0.34], at: [0, 0.085, 0], ...PAD }, { box: [2, 0.03, 0.1], at: [0, 0.185, 0], ...LIGHT }];
  const rope = (up, look) => ({ prim: lathe([[0.035, -1], [0.035, 1]], 8), at: [0, up, 0], roll: 90, ...look });
  const roped = mesh('hands_set_barrier', [...kerb, rope(0.55, ROPE_RED), rope(0.92, ROPE_WHITE), rope(1.29, ROPE_RED)]), bare = mesh('hands_set_kerb', kerb);
  const moved = (name, meshName, at, yaw, component, shadows = false) => add({ name, mesh: meshName, position: [at[0], Y, at[1]], rotation: quat(yaw), scale: [1, 1, 1], castShadows: shadows, components: [{ type: 'HandsPiece', ...component }] });
  moved('hands barrier', roped, [-WIDE, 0], 90, { Kind: BARRIER, Which: 0 }); moved('hands barrier', roped, [WIDE, 0], 90, { Kind: BARRIER, Which: 1 });
  moved('hands barrier', roped, [0, -DEEP], 0, { Kind: BARRIER, Which: 2 }); moved('hands barrier', bare, [0, DEEP], 0, { Kind: BARRIER, Which: 3 });
  const post = mesh('hands_set_post', [
    { prim: lathe([[0.1, 0], [0.1, 1.5], [0.14, 1.5], [0.14, 1.57], [0, 1.57]], 16), at: [0, 0, 0], ...STEEL }, { prim: lathe([[0.14, 1.57], [0.1, 1.63], [0, 1.63]], 16), at: [0, 0, 0], ...BRASS },
    { box: [0.32, 0.95, 0.32], at: [0, 0.92, 0], ...ROPE_RED },
  ]);
  for (let c = 0; c < 4; c++) moved('hands post', post, [(c & 1 ? 1 : -1) * WIDE, (c & 2 ? 1 : -1) * DEEP], 0, { Kind: POST, Which: c }, true);
  const apron = mesh('hands_set_apron', [{ box: [1, 0.06, 1], at: [0, 0.03, 0], ...RUBBER }]);
  for (let s = 0; s < 4; s++) moved('hands apron', apron, s < 2 ? [(s ? 1 : -1) * (HALF + WIDE) / 2, 0] : [0, (s & 1 ? 1 : -1) * (HALF + DEEP) / 2], 0, { Kind: APRON, Which: s });

  // ---- the signs: a model a seat and a sign ----
  COLOURS.forEach((colour, k) => [ROCK, PAPER, SCISSORS].forEach(which => add({
    name: 'hands sign', mesh: mesh(`hands_set_sign_${which}_${k}`, signed(which, { color: colour, emissive: colour.map(c => c * 0.6), roughness: 0.4, name: 'hands_cuff_' + k })),
    position: [0, Y - 600, 0], rotation: quat(0), scale: [GROWN, GROWN, GROWN], castShadows: false, components: [{ type: 'HandsPiece', Kind: OF_SEAT, Seat: k, Which: which }],
  })));

  // ---- the board behind the ring: rock, scissors, paper, rock in lights, an arrow from each to the one it beats ----
  const run = BOARD.near - BOARD.far, rise = BOARD.high - BOARD.low, LONG = Math.hypot(run, rise), TILT = Math.atan2(rise, run), middle = [0, (BOARD.low + BOARD.high) / 2, (BOARD.near + BOARD.far) / 2];
  const on = ([x, y, z]) => [x, middle[1] + y * Math.cos(TILT) - z * Math.sin(TILT), middle[2] + y * Math.sin(TILT) + z * Math.cos(TILT)], lean = TILT * 180 / Math.PI;
  const laid = (item, at) => ({ ...item, at: on(at), pitch: lean });
  const SPACED = 4.4, DISC = 1.5, BIG = 2.2, shown = [ROCK, SCISSORS, PAPER, ROCK];
  const flatways = (p, moves) => [p[0], p[2] + (moves ? 0.22 * BIG : 0), -p[1] + (moves ? 0.56 * BIG : 0)];
  part('hands board', mesh('hands_set_board', [
    laid({ box: [BOARD.wide, 0.14, LONG], ...PANEL }, [0, -0.07, 0]),
    ...[-1, 1].flatMap(s => [laid({ box: [BOARD.wide, 0.05, 0.07], ...AMBER }, [0, 0.025, s * (LONG / 2 - 0.1)]), laid({ box: [0.07, 0.05, LONG - 0.2], ...AMBER }, [s * (BOARD.wide / 2 - 0.1), 0.025, 0])]),
    ...shown.flatMap((which, n) => {
      const x = (n - 1.5) * SPACED;
      return [
        laid({ prim: lathe([[DISC, 0.02], [0, 0.02]], 48), ...FACE }, [x, 0, 0]), laid({ prim: lathe([[DISC + 0.12, 0.035], [DISC, 0.035]], 48), ...RIM }, [x, 0, 0]),
        laid({ prim: hand(which).set(flatways, BIG), ...GLOVE }, [x, 0.04, 0]), laid({ prim: new Form().lump([0, 0, 0], [0.42, 0.32, 0.2], 0.6), ...BRASS }, [x, 0.5, (0.56 - 0.09) * BIG]),
      ];
    }),
    ...[-1, 0, 1].flatMap(n => { const x = n * SPACED; return [laid({ prim: new Form().face([[-0.1, 0, -0.42], [0.48, 0, 0], [-0.1, 0, 0.42]], [0, 1, 0]), ...AMBER }, [x, 0.03, 0]), laid({ box: [0.5, 0.03, 0.22], ...AMBER }, [x - 0.33, 0.03, 0])]; }),
    ...[-7.4, -2.5, 2.5, 7.4].flatMap(x => { const top = on([x, -0.14, -LONG / 2 + 0.4]); return [{ box: [0.16, top[1], 0.16], at: [x, top[1] / 2, top[2]], ...STEEL }, { box: [0.12, 0.12, run - 0.6], at: [x, 0.06, middle[2]], ...STEEL }]; }),
  ]), 0, 0, { shadows: false });
  for (const s of [-1, 1]) { put('speaker_large', s * 9.6, -9.6, s * -20, { scale: 1.5 }); put('bt_stage_spot', s * 9.2, -8, s * 150, { up: 0.42 }); }

  // ---- the wings: rubber on the floor, brick on the walls' lowest six metres, the gym's sign ----
  box('hands wing', [WING_MID, Y + 0.03, MID], [WING, 0.06, SIDE], 'hands_rubber', { shadows: false });
  box('hands wing', [0, Y + 0.03, WING_MID], [HALF * 2, 0.06, WING], 'hands_rubber', { shadows: false });
  sheet('hands wall', '+x', [BACK + 0.02, Y + 3, MID], [SIDE, 6], 'hands_wall', 4); sheet('hands wall', '+z', [MID, Y + 3, BACK + 0.02], [SIDE, 6], 'hands_wall', 4);
  box('hands wall band', [BACK + 0.06, Y + 5.85, MID], [0.08, 0.3, SIDE], 'hands_band', { shadows: false }); box('hands wall band', [MID, Y + 5.85, BACK + 0.06], [SIDE, 0.3, 0.08], 'hands_band', { shadows: false });
  put('ct_sign_gym', BACK + 0.14, 0, 90, { back: true, up: 3.2, shadows: false });

  // ---- the left: heavy bags on a gallows beside the ring, the weights, the lockers and a bench on the wing ----
  const HUNG = 3.3, ROW = -11.7;
  part('hands gallows', mesh('hands_set_gallows', [
    ...[-4.7, 4.7].map(z => ({ box: [0.14, HUNG, 0.14], at: [0, HUNG / 2, z], ...STEEL })), { box: [0.14, 0.14, 9.54], at: [0, HUNG, 0], ...STEEL },
    ...[-4.7, 4.7].map(z => ({ box: [0.9, 0.06, 0.5], at: [0, 0.03, z], ...STEEL })),
  ]), ROW, -1);
  if (catalog.rps_bag) [-4, -1, 2].forEach((z, n) => put('rps_bag', ROW, z, n * 70, { up: Math.max(HUNG - 0.07 - extent('rps_bag', 1), 0.2) }));
  else console.log('build: rps_bag is not converted (run build.mjs without --scene-only): the gallows has no bags');
  put('rps_dumbbells', ROW, 6.2, 90); put('rps_kettle', ROW + 0.5, 4.6, 30); put('rps_kettle_b', ROW - 0.3, 4.4, 200); put('rps_swiss', ROW + 0.2, -8, 0);
  [-6.4, -4.1, -1.8].forEach(z => put('wr_lockers', -15.6, z, 90));
  put('ct_gym_bench', -14.6, 2.6, 0); put('rps_glove_l', -14.7, 2.3, 40, { up: extent('ct_gym_bench', 1) }); put('rps_glove_r', -14.5, 2.9, 110, { up: extent('ct_gym_bench', 1) });
  put('rps_duffle', -14.4, 4.3, 60); put('rps_squat', -15.4, 7.4, 90); put('rps_kick_pad', -13.7, -3, 15);
  lamp(-13.6, Y + 4.2, -1, WARM, 1.3, 4, { shadows: false }); lamp(-13.6, Y + 4.2, 5, WARM, 1, 4, { shadows: false });

  // ---- the right, by the railing over the drop: the timekeeper's table with the bell, two chairs, the corner's things ----
  for (let n = 0; n < 10; n++) place('railing', HALF - 0.1, HALF - n * 2.5, 90, { y: Y - 0.07, components: falls() });
  put('table_a', 11.7, -1, 0); put('lf_bell', 11.7, -1, 0, { up: extent('table_a', 1), scale: 2.4 }); put('ct_bottle', 11.95, -0.75, 0, { up: extent('table_a', 1) });
  put('wr_chair_folding', 11.9, 0.4, 250); put('wr_chair_folding', 11.9, -2.5, 290);
  put('towel', 11.5, 3.6, 25, { scale: 0.55, up: 0.062 }); put('rps_pad', 11.3, 5, 70); put('ct_bottle', 11.2, 3.1, 0); put('ct_bottle', 11.5, 2.9, 0);
  lamp(12.2, Y + 3, -1, COOL, 1, 2.6, { shadows: false });

  // ---- the light: four lamps over the ring, a fill from over the camera, the board's own ----
  for (const [x, z] of [[-5.2, -3.4], [5.2, -3.4], [-5.2, 3.6], [5.2, 3.6]]) lamp(x, Y + 12.5, z, WHITE, 0.66, 30, { dir: [0, -1, 0], cone: 0.3, radius: 0.5 });
  lamp(0, Y + 11.5, 17, WHITE, 1.1, 42, { dir: [0, -0.56, -0.83], cone: 0.62, radius: 0.35, shadows: false });
  lamp(0, Y + 6.5, -6, WARM, 0.8, 9, { dir: [0, -0.75, -0.66], cone: 0.55, radius: 0.3, shadows: false });
}
