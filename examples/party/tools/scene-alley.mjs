// scene-alley.mjs — storey 22, the alley: a bowling lane seen square from its pin end (Code/Alley.gs is its rule: WIDE,
// FRONT, DECK, FAR, BODY, BALLS, PINS and spot() are Alley.Wide, Alley.Front, Alley.Back, Alley.Far, Alley.Body,
// Alley.Balls, Alley.Pins and Alley.SpotAt). The reading is one: this is a real lane and the players are its pins, so
// the lane, its balls and its neighbours are all as much too big as the pins are. The lane is polished boards between
// x -WIDE and WIDE from the far end to the deck's back, in 2 m plates that are a FloorPiece each, with the foul line,
// the dots and the arrows of a lane and the ten spots of the rack marked on it. A bumper rail runs along each side:
// the rule turns a ball when its middle is half its radius short of WIDE, so the rail is a tube RAIL_OUT from the
// middle whose side a ball of any size just meets. Behind the deck is the pit, PIT_DEEP lower, black, with nothing in
// it that stands: it is nearest the camera. Outside the rails a gutter, the capping between two lanes, and a
// neighbouring lane either side with its own rack of ten standing; the left one runs on into the wing. At the far
// end, across the wing, stands the machine the balls come out of: a dark mouth MOUTH_HIGH tall for each lane under a
// lintel, Synty's bowling pin and bowling ball signs on its roof. Along the wing's wall: Synty's bowling balls on a
// rack, the arcade's bowling machine, shoes, the signs. Nothing hangs over the lane: its lamps have no fitting.
// A ball is one metre in radius (AlleyPiece makes it as big as its ball) with three finger holes and a maker's ring:
// black for nobody's, and one in every seat's colour for each of the BALLS that roll at once. A pin stands on its
// base, TALL high and BODY in radius at its belly: a seat's has its neck stripes, its crown and its base in the
// seat's colour, and a second look that glows for while nothing can knock it down; the lane's own are white with red
// stripes. All of them are out of sight until AlleyPiece shows them.
import path from 'node:path';
import { HALF, BACK, MID, SIDE } from './scene-building.mjs';
import { mergeGlb, lathe } from './merge-glb.mjs';
import { COLOURS } from './scene-bell.mjs';

export const STOREY = 22, WIDE = 5.5, FRONT = 2, DECK = 11, FAR = -12, BODY = 0.4, TALL = 2.2, BALLS = 3, PINS = 8;
export const BOARD = 0.275, RAIL_OUT = 6, RAIL_THICK = 0.3, RAIL_UP = 0.33, GUTTER = 6.3, CAP = 6.8, NEXT = 13.1, PIT_DEEP = 0.35, PLATE = 2;
export const MOUTH = -14.2, MOUTH_HIGH = 4.6, ROOF = 5.7, FOUL = -10, DOTS = -8.6, ARROWS = -4.6;
/** Where spot s of the rack is (Alley.SpotAt). */
export const spot = s => { const row = s < 1 ? 0 : s < 3 ? 1 : s < 6 ? 2 : 3, along = s - [0, 1, 3, 6][row]; return [(along - row * 0.5) * 2.5, FRONT + 1.6 + row * 2.1]; };
/** AlleyPiece's kinds. */
const BALL = 0, SEAT = 1, LANE = 2;

const shops = name => 'shops:SM_' + name;
export const assets = {
  al_sign_pin: ['city:SM_Prop_LargeSign_BowlingPin_01', { glow: [1.4, 1.4, 1.4] }], al_sign_ball: ['city:SM_Prop_LargeSign_BowlingBall_01', { glow: [1.4, 1.4, 1.4] }],
  al_ball: shops('Prop_Arcade_Bowling_Ball_01'), al_machine: [shops('Prop_Arcade_Bowling_01'), { glow: [1.2, 1.2, 1.2] }], al_shoe: shops('Prop_Clothes_Shoe_04'), al_shoe_2: shops('Prop_Clothes_Shoe_06'),
  al_sign_open: [shops('Sign_Neon_Open_03'), { glow: [3, 3, 3] }],
};

const WARM = [1, 0.93, 0.8], ROSE = [1, 0.25, 0.6], ICE = [0.3, 0.75, 1];
const WOODS = {
  wood_a: { color: [0.8, 0.6, 0.34], roughness: 0.2, name: 'alley_wood_a' }, wood_b: { color: [0.75, 0.55, 0.3], roughness: 0.2, name: 'alley_wood_b' }, wood_c: { color: [0.84, 0.65, 0.39], roughness: 0.2, name: 'alley_wood_c' },
  gutter: { color: [0.05, 0.05, 0.06], roughness: 0.35, name: 'alley_gutter' },
};
const UNDER = { color: [0.04, 0.04, 0.05], roughness: 0.9, name: 'alley_under' }, PIT = { color: [0.012, 0.012, 0.014], roughness: 1, name: 'alley_pit' };
const CAPPING = { color: [0.07, 0.1, 0.22], roughness: 0.4, name: 'alley_capping' }, STEEL = { color: [0.55, 0.57, 0.6], roughness: 0.3, metallic: 0.8, name: 'alley_rail' };
const INLAY = { color: [0.16, 0.09, 0.05], roughness: 0.25, name: 'alley_inlay' }, SPOT = { color: [0.1, 0.06, 0.04], roughness: 0.3, name: 'alley_spot' };
const IVORY = [0.93, 0.92, 0.87], RED = [0.72, 0.05, 0.05];

const rad = deg => deg * Math.PI / 180;
const chance = (a, b) => { const v = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453; return v - Math.floor(v); };
const LANES = [0, -NEXT, NEXT];
/** What the floor is at x: a board of one of the lanes, the capping between two (null: a box stands there), or a gutter. */
function look(x) {
  for (const [n, c] of LANES.entries()) if (Math.abs(x - c) < WIDE) return ['wood_a', 'wood_b', 'wood_c'][Math.floor(chance(Math.floor((x - c + WIDE) / BOARD + 1e-6), n + 3) * 3)];
  return Math.abs(x) > GUTTER && Math.abs(x) < CAP ? null : 'gutter';
}
const EDGES = [...LANES.flatMap(c => Array.from({ length: Math.round(WIDE * 2 / BOARD) + 1 }, (_, k) => c - WIDE + k * BOARD)), -CAP, -GUTTER, GUTTER, CAP];
const cuts = (from, to) => [from, ...[...new Set(EDGES.map(v => +v.toFixed(3)))].filter(v => v > from + 1e-6 && v < to - 1e-6).sort((a, b) => a - b), to];

/** A shape for mergeGlb's `prim` with its own normals: smooth where a point is shared. */
class Form {
  positions = []; normals = []; uvs = []; indices = [];
  point(p, n) { this.positions.push(...p); this.normals.push(...n); this.uvs.push(0, 0); return this.positions.length / 3 - 1; }
  tri(a, b, c) {
    const P = k => this.positions.slice(k * 3, k * 3 + 3), N = k => this.normals.slice(k * 3, k * 3 + 3);
    const [pa, pb, pc] = [P(a), P(b), P(c)], e = pb.map((v, i) => v - pa[i]), f = pc.map((v, i) => v - pa[i]);
    const n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]], m = [0, 1, 2].map(i => N(a)[i] + N(b)[i] + N(c)[i]);
    if (n[0] * m[0] + n[1] * m[1] + n[2] * m[2] < 0) this.indices.push(a, c, b); else this.indices.push(a, b, c);
    return this;
  }
  face(points, toward) {
    const long = Math.hypot(...toward) || 1, n = toward.map(v => v / long), ids = points.map(p => this.point(p, n));
    for (let k = 1; k + 1 < ids.length; k++) this.tri(ids[0], ids[k], ids[k + 1]);
    return this;
  }
  grid(rows, cols, at) {
    const ids = [];
    for (let i = 0; i <= rows; i++) for (let j = 0; j <= cols; j++) { const [p, n] = at(i / rows, j / cols); ids.push(this.point(p, n)); }
    for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) { const q = i * (cols + 1) + j; this.tri(q, q + 1, q + cols + 2); this.tri(q, q + cols + 2, q + cols + 1); }
    return this;
  }
}
/** A ball's skin, one metre in radius. */
const skin = (rings = 22, around = 44) => new Form().grid(rings, around, (i, j) => {
  const a = Math.PI * i, b = j * Math.PI * 2, n = [Math.sin(a) * Math.cos(b), Math.cos(a), Math.sin(a) * Math.sin(b)];
  return [n, n];
});
/** Where the flat point (u, v) from the +z pole of a ball one metre in radius lies on it, `lift` proud of its skin. */
const onBall = (lift, u, v) => { const n = [u, v, Math.sqrt(Math.max(1 - u * u - v * v, 0))]; return [n.map(c => c * (1 + lift)), n]; };
/** A round patch on the ball about (u, v), from `inner` to `outer` in radius. */
const patch = (lift, u, v, outer, inner = 0) => new Form().grid(inner ? 1 : 3, 22, (i, j) => onBall(lift, u + Math.cos(j * Math.PI * 2) * (inner + (outer - inner) * i), v + Math.sin(j * Math.PI * 2) * (inner + (outer - inner) * i)));
const HOLES = [[-0.15, 0.17, 0.085], [0.15, 0.17, 0.085], [0, -0.2, 0.1]];

/** A pin's outline, as a real one's: [inches up, inches out], 15 inches tall. */
const OUTLINE = [[0, 1.02], [0.75, 1.41], [2.25, 1.95], [3.375, 2.26], [4.5, 2.383], [5.875, 2.28], [7.25, 1.98], [8.625, 1.48], [9.375, 1.14], [10, 0.9], [10.875, 0.94], [11.75, 1.04], [12.625, 1.19], [13.5, 1.273], [14.2, 1.14], [14.65, 0.82], [14.9, 0.45], [15, 0]];
const UP = TALL / 15, OUT = BODY / 2.383;
function out(h) {
  const k = Math.min(OUTLINE.findIndex(p => p[0] > h) < 0 ? OUTLINE.length - 1 : OUTLINE.findIndex(p => p[0] > h), OUTLINE.length - 1), [h0, r0] = OUTLINE[Math.max(k - 1, 0)], [h1, r1] = OUTLINE[k];
  return (r0 + (r1 - r0) * Math.min(Math.max((h - h0) / Math.max(h1 - h0, 1e-6), 0), 1)) * OUT;
}
/** A pin's skin between two heights (inches). */
const turned = (from, to) => new Form().grid(Math.ceil((to - from) * 2.5) + 1, 28, (i, j) => {
  const h = from + (to - from) * i, a = j * Math.PI * 2, lo = Math.max(h - 0.35, 0), hi = Math.min(h + 0.35, 15), slope = (out(hi) - out(lo)) / ((hi - lo) * UP), long = Math.hypot(1, slope);
  return [[out(h) * Math.cos(a), h * UP, out(h) * Math.sin(a)], [Math.cos(a) / long, -slope / long, Math.sin(a) / long]];
});
const foot = () => new Form().face(Array.from({ length: 28 }, (_, j) => [out(0) * Math.cos(j * Math.PI / 14), 0, out(0) * Math.sin(j * Math.PI / 14)]), [0, -1, 0]);
/** A pin from its bands: [from, to, look] up it, in inches. */
const pin = bands => [...bands.map(([from, to, look]) => ({ prim: turned(from, to), at: [0, 0, 0], ...look })), { prim: foot(), at: [0, 0, 0], ...bands[0][2] }];
const plainPin = (white, stripe) => pin([[0, 9.9, white], [9.9, 10.5, stripe], [10.5, 11.3, white], [11.3, 11.9, stripe], [11.9, 15, white]]);
const seatPin = (white, colour) => pin([[0, 1, colour], [1, 9.4, white], [9.4, 10.6, colour], [10.6, 11.1, white], [11.1, 12.3, colour], [12.3, 13.4, white], [13.4, 15, colour]]);

export default function ({ scene, add, place, box, sheet, lamp, material, texture, level, catalog, quat, root, KIT }) {
  const Y = level(STOREY);
  const mesh = (name, items) => { const file = `${KIT}/${name}.glb`; mergeGlb(path.join(root, file), name, items); scene.meshes.push({ name, gltf: file }); return name; };
  const falls = () => [{ type: 'FloorPiece', Storey: STOREY }];
  const part = (name, meshName, x, z, o = {}) => add({ name, mesh: meshName, position: [+x.toFixed(4), Y + (o.up ?? 0), +z.toFixed(4)], rotation: quat(o.yaw ?? 0), scale: [1, 1, 1], castShadows: o.shadows ?? true, components: o.components ?? falls() });
  const origin = (key, cx, cz, yaw, o) => {
    const a = catalog[key], s = Array.isArray(o.scale) ? o.scale : [o.scale ?? 1, o.scale ?? 1, o.scale ?? 1], turn = rad(yaw);
    const mx = (a.min[0] + a.max[0]) / 2 * s[0], mz = (o.back ? a.min[2] : (a.min[2] + a.max[2]) / 2) * s[2];
    return [cx - (mx * Math.cos(turn) + mz * Math.sin(turn)), (o.up ?? 0) - a.min[1] * s[1], cz - (-mx * Math.sin(turn) + mz * Math.cos(turn))];
  };
  /** A model by its bounds: (cx, cz) is the middle of its footprint (o.back: of its back face), o.up its foot over the storey's level. */
  const put = (key, cx, cz, yaw = 0, o = {}) => { if (!catalog[key]) return place(key, 0, 0); const [x, y, z] = origin(key, cx, cz, yaw, o); return place(key, x, z, yaw, { ...o, y: Y + y }); };
  const extent = (key, axis) => catalog[key] ? catalog[key].max[axis] - catalog[key].min[axis] : 0;

  material('alley_carpet', { texture: texture('shops', 'polygonshops_building_carpet_03'), color: [0.1, 0.08, 0.2, 1], roughness: 0.97 });
  material('alley_wall', { color: [0.05, 0.06, 0.13, 1], roughness: 0.9 });
  material('alley_band', { color: [0.5, 0.08, 0.3, 1], roughness: 0.6 });
  material('alley_housing', { color: [0.06, 0.07, 0.15, 1], roughness: 0.5 });
  material('alley_dark', { color: [0.008, 0.008, 0.01, 1], roughness: 1 });
  material('alley_boards', { color: [0.78, 0.58, 0.32, 1], roughness: 0.2 });
  material('alley_neon_warm', { color: [1, 0.7, 0.3, 1], emissive: [6, 3.4, 1], roughness: 1 });
  material('alley_neon_rose', { color: [1, 0.25, 0.6, 1], emissive: [5, 0.9, 2.6], roughness: 1 });
  material('alley_neon_ice', { color: [0.3, 0.75, 1, 1], emissive: [1, 3.2, 5], roughness: 1 });

  // ---- the floor: a plate every PLATE metres, cut at every board; the rail, the capping and the gutters on the plates they cross; the pit's row lower ----
  const railOn = x0 => [-RAIL_OUT, RAIL_OUT].filter(x => x > x0 && x < x0 + PLATE), capOn = x0 => [-(GUTTER + CAP) / 2, (GUTTER + CAP) / 2].filter(x => x > x0 && x < x0 + PLATE);
  for (let i = 0; i < HALF * 2 / PLATE; i++) {
    const x0 = -HALF + i * PLATE, cx = x0 + PLATE / 2, xs = cuts(x0, x0 + PLATE);
    const fittings = low => [
      ...railOn(x0).flatMap(x => [{ prim: lathe([[RAIL_THICK, -PLATE / 2], [RAIL_THICK, PLATE / 2]], 14), at: [x - cx, RAIL_UP, 0], pitch: 90, ...STEEL }, ...[-0.5, 0.5].map(z => ({ box: [0.12, RAIL_UP + low, 0.12], at: [x - cx, (RAIL_UP - low) / 2 - 0.1, z], ...STEEL }))]),
      ...capOn(x0).map(x => ({ box: [CAP - GUTTER, 0.3 + low, PLATE], at: [x - cx, (0.3 - low) / 2, 0], ...CAPPING })),
    ];
    const boards = [{ box: [PLATE, 0.5, PLATE], at: [0, -0.255, 0], ...UNDER }, ...fittings(0)];
    for (let a = 0; a + 1 < xs.length; a++) {
      const what = look((xs[a] + xs[a + 1]) / 2);
      if (what) boards.push({ prim: new Form().face([[xs[a] - cx, 0, -PLATE / 2], [xs[a + 1] - cx, 0, -PLATE / 2], [xs[a + 1] - cx, 0, PLATE / 2], [xs[a] - cx, 0, PLATE / 2]], [0, 1, 0]), at: [0, 0, 0], ...WOODS[what] });
    }
    const lane = mesh('alley_set_plate_' + i, boards), pit = mesh('alley_set_pit_' + i, [{ box: [PLATE, 0.4, PLATE], at: [0, -PIT_DEEP - 0.2, 0], ...PIT }, ...fittings(PIT_DEEP)]);
    for (let j = 0; j < HALF * 2 / PLATE; j++) { const z0 = -HALF + j * PLATE; part('alley floor', z0 >= DECK ? pit : lane, cx, z0 + PLATE / 2, { shadows: false }); }
  }

  // ---- the lane's marks: the foul line, the dots, the arrows, the rack's ten spots ----
  const disc = (x, z, r, lookOf, up = 0.008) => ({ prim: lathe([[r, up], [0, up]], 24), at: [x, 0, z], ...lookOf });
  const arrow = (x, z) => ({ prim: new Form().face([[x - 0.2, 0.008, z - 1.1], [x + 0.2, 0.008, z - 1.1], [x, 0.008, z]], [0, 1, 0]), at: [0, 0, 0], ...INLAY });
  const GUIDES = [3, 5, 8, 11, 14].map(n => WIDE - (n * 1.41 / 5 - 0.14));
  part('alley marks', mesh('alley_set_marks', [
    { box: [WIDE * 2, 0.004, 0.14], at: [0, 0.008, FOUL], ...INLAY },
    ...[-1, 1].flatMap(s => GUIDES.map(x => disc(s * x, DOTS, 0.09, INLAY))), ...[-1, 1].flatMap(s => GUIDES.slice(1).map(x => disc(s * x, FAR - 0.4, 0.09, INLAY))),
    ...[-3, -2, -1, 0, 1, 2, 3].map(n => arrow(n * 1.41, ARROWS - Math.abs(n) * 0.75)),
    ...Array.from({ length: 10 }, (_, s) => spot(s)).flatMap(([x, z]) => [disc(x, z, 0.22, SPOT), { prim: lathe([[0.5, 0.008], [0.44, 0.008]], 32), at: [x, 0, z], ...SPOT }]),
  ]), 0, 0, { shadows: false });

  // ---- the neighbours' racks: ten plain pins on each lane beside ours (the right one's as far as the storey goes) ----
  const WHITE = { color: IVORY, emissive: IVORY.map(v => v * 0.14), roughness: 0.25, name: 'alley_pin_white' }, STRIPE = { color: RED, roughness: 0.3, name: 'alley_pin_red' };
  const stand = at => plainPin(WHITE, STRIPE).map(item => ({ ...item, at }));
  part('alley rack', mesh('alley_set_rack', Array.from({ length: 10 }, (_, s) => spot(s)).flatMap(([x, z]) => stand([x, 0, z]))), -NEXT, 0);
  part('alley rack', mesh('alley_set_rack_cut', Array.from({ length: 10 }, (_, s) => spot(s)).filter(([x]) => x + NEXT < HALF - BODY).flatMap(([x, z]) => stand([x, 0, z]))), NEXT, 0);

  // ---- the balls: nobody's black one and one a seat for each ball that rolls at once ----
  const hidden = (name, meshName, component) => add({ name, mesh: meshName, position: [0, Y - 600, 0], rotation: quat(0), scale: [1, 1, 1], components: [{ type: 'AlleyPiece', ...component }] });
  const BORE = { color: [0.006, 0.006, 0.008], roughness: 1, name: 'alley_ball_bore' };
  const balls = [null, ...COLOURS].map((colour, v) => {
    const body = colour ? { color: colour.map(c => c * 0.75), emissive: colour.map(c => c * 0.22), roughness: 0.12, name: 'alley_ball_' + v } : { color: [0.022, 0.022, 0.028], roughness: 0.1, name: 'alley_ball_black' };
    const mark = colour ? { color: [0.97, 0.97, 0.95], emissive: [0.2, 0.2, 0.19], roughness: 0.3, name: 'alley_ball_mark' } : { color: [0.62, 0.63, 0.66], emissive: [0.05, 0.05, 0.055], roughness: 0.3, name: 'alley_ball_mark_grey' };
    return mesh('alley_set_ball_' + v, [
      { prim: skin(), at: [0, 0, 0], ...body },
      ...HOLES.flatMap(([u, w, wide]) => [{ prim: patch(0.004, u, w, wide + 0.03, wide), at: [0, 0, 0], pitch: -50, ...mark }, { prim: patch(0.004, u, w, wide), at: [0, 0, 0], pitch: -50, ...BORE }]),
      { prim: patch(0.004, 0, 0, 0.27, 0.22), at: [0, 0, 0], yaw: 180, pitch: 20, ...mark }, { prim: patch(0.004, 0, 0, 0.07), at: [0, 0, 0], yaw: 180, pitch: 20, ...mark },
      { prim: patch(0.004, 0, 0, 0.05), at: [0, 0, 0], yaw: 90, ...mark }, { prim: patch(0.004, 0, 0, 0.05), at: [0, 0, 0], yaw: -90, ...mark },
    ]);
  });
  for (let b = 0; b < BALLS; b++) balls.forEach((ball, v) => hidden('alley ball', ball, { Kind: BALL, Which: b, Wears: v }));

  // ---- the pins: a seat's in two looks (plain, and the one that glows), the lane's own ----
  const GLOW = { color: [1, 1, 0.97], emissive: [1.5, 1.5, 1.4], roughness: 0.3, name: 'alley_pin_glow' };
  COLOURS.forEach((colour, k) => {
    hidden('alley seat pin', mesh('alley_set_seat_' + k, seatPin(WHITE, { color: colour, emissive: colour.map(c => c * 0.55), roughness: 0.3, name: 'alley_seat_' + k })), { Kind: SEAT, Seat: k, Wears: 0 });
    hidden('alley seat pin', mesh('alley_set_seat_glow_' + k, seatPin(GLOW, { color: colour, emissive: colour.map(c => c * 2.4), roughness: 0.3, name: 'alley_seat_glow_' + k })), { Kind: SEAT, Seat: k, Wears: 1 });
  });
  const own = mesh('alley_set_pin', plainPin(WHITE, STRIPE));
  for (let p = 0; p < PINS; p++) hidden('alley pin', own, { Kind: LANE, Which: p });

  // ---- the light: four lamps down the lane, two raking in from the walls, the mouth's own, the neighbours' in colour ----
  for (const z of [-9.5, -3, 3.5, 8.5]) lamp(0, Y + 12.5, z, WARM, 1.7, 24, { dir: [0, -1, 0], cone: 0.3, radius: 0.5 });
  lamp(BACK + 1.2, Y + 9.5, 6, WARM, 0.55, 38, { dir: [0.85, -0.45, -0.25], cone: 0.7, radius: 0.35, shadows: false });
  lamp(6, Y + 9.5, BACK + 1.2, WARM, 0.55, 38, { dir: [-0.25, -0.45, 0.85], cone: 0.7, radius: 0.35, shadows: false });
  lamp(0, Y + 3.2, MOUTH - 2.2, [1, 0.4, 0.25], 1.1, 9, { shadows: false, radius: 0.5 });
  for (const z of [-7, 5]) { lamp(-NEXT, Y + 7.5, z, ROSE, 0.7, 15, { shadows: false, radius: 0.4 }); lamp(HALF - 3, Y + 7.5, z, ICE, 0.7, 13, { shadows: false, radius: 0.4 }); }

  // ---- the far end: the machine the balls come out of, a mouth for each lane; Synty's signs on its roof ----
  const DEEP = MOUTH - BACK, JAMBS = [[BACK, -NEXT - WIDE + 0.2], [-NEXT + WIDE - 0.2, -WIDE + 0.2], [WIDE - 0.2, NEXT - WIDE + 0.2]];
  for (const [from, to] of JAMBS) box('alley machine', [(from + to) / 2, Y + MOUTH_HIGH / 2, MOUTH - 0.3], [to - from, MOUTH_HIGH, 0.6], 'alley_housing');
  box('alley machine', [(BACK + HALF) / 2, Y + (MOUTH_HIGH + ROOF) / 2, MOUTH - 0.3], [HALF - BACK, ROOF - MOUTH_HIGH, 0.6], 'alley_housing');
  box('alley machine roof', [(BACK + HALF) / 2, Y + ROOF - 0.15, MOUTH - DEEP / 2], [HALF - BACK, 0.3, DEEP], 'alley_housing');
  box('alley machine back', [(BACK + HALF) / 2, Y + MOUTH_HIGH / 2, MOUTH - 4.4], [HALF - BACK, MOUTH_HIGH, 0.2], 'alley_dark', { shadows: false });
  box('alley machine floor', [(BACK + HALF) / 2, Y + 0.005, MOUTH - 2.2], [HALF - BACK, 0.02, 4.4], 'alley_dark', { shadows: false });
  box('alley machine end', [HALF - 0.1, Y + MOUTH_HIGH / 2, MOUTH - 2.2], [0.2, MOUTH_HIGH, 4.4], 'alley_dark', { shadows: false });
  for (const c of LANES) if (c - WIDE < HALF) { const to = Math.min(c + WIDE, HALF); box('alley run', [(c - WIDE + to) / 2, Y + 0.01, (MOUTH - HALF) / 2 - 0.4], [to - c + WIDE, 0.02, -HALF - MOUTH + 0.8], 'alley_boards', { shadows: false }); }
  box('alley neon', [0, Y + MOUTH_HIGH + 0.16, MOUTH + 0.04], [WIDE * 2 - 0.4, 0.12, 0.08], 'alley_neon_warm', { shadows: false });
  box('alley neon', [-NEXT, Y + MOUTH_HIGH + 0.16, MOUTH + 0.04], [WIDE * 2 - 0.4, 0.12, 0.08], 'alley_neon_rose', { shadows: false });
  box('alley neon', [(NEXT - WIDE + 0.2 + HALF) / 2, Y + MOUTH_HIGH + 0.16, MOUTH + 0.04], [HALF - NEXT + WIDE - 0.2, 0.12, 0.08], 'alley_neon_ice', { shadows: false });
  for (const [key, x, high] of [['al_sign_pin', -6.6, 4.6], ['al_sign_ball', 6.6, 3]]) if (catalog[key]) put(key, x, MOUTH - 2.4, 0, { up: ROOF, scale: high / Math.max(extent(key, 1), 0.01), shadows: false });
  else console.log(`build: ${key} is not converted, the machine's roof has no sign there`);

  // ---- the left wing: the neighbour's lane runs on over it; a strip of carpet along the wall ----
  const AISLE = -NEXT - WIDE - 0.8, wing = [];
  { const xs = cuts(BACK, -HALF);
    for (let a = 0; a + 1 < xs.length; a++) {
      const mid = (xs[a] + xs[a + 1]) / 2, what = mid < AISLE ? null : look(mid);
      if (what) wing.push({ prim: new Form().face([[xs[a], 0.012, -HALF], [xs[a + 1], 0.012, -HALF], [xs[a + 1], 0.012, DECK], [xs[a], 0.012, DECK]], [0, 1, 0]), at: [0, 0, 0], ...WOODS[what] });
    }
    wing.push({ box: [-HALF - AISLE, 0.012, HALF - DECK], at: [(AISLE - HALF) / 2, 0.006, (DECK + HALF) / 2], ...PIT }); }
  part('alley wing lane', mesh('alley_set_wing', wing), 0, 0, { shadows: false, components: [] });
  sheet('alley carpet', 'up', [(BACK + AISLE) / 2, Y + 0.012, 0], [AISLE - BACK, HALF * 2], 'alley_carpet', 5);
  sheet('alley wall', '+x', [BACK + 0.02, Y + 3, MID], [SIDE, 6], 'alley_wall', 3);
  box('alley wall band', [BACK + 0.06, Y + 5.85, MID], [0.08, 0.3, SIDE], 'alley_band', { shadows: false });
  box('alley wall neon', [BACK + 0.1, Y + 5.6, 0], [0.08, 0.1, HALF * 2], 'alley_neon_rose', { shadows: false });

  // ---- along the wall: Synty's bowling balls on a rack, the arcade's bowling machine, shoes, the signs ----
  const WALL = BACK + 0.14, ROW = (BACK + AISLE) / 2, GIANT = catalog.al_ball ? 2.3 / Math.max(extent('al_ball', 1), 0.01) : 1;
  part('ball rack', mesh('alley_set_ball_rack', [
    ...[-0.7, 0.7].map(x => ({ box: [0.16, 0.16, 8.4], at: [x, 0.62, 0], ...STEEL })), ...[-3.9, 0, 3.9].flatMap(z => [-0.7, 0.7].map(x => ({ box: [0.16, 0.62, 0.16], at: [x, 0.31, z], ...STEEL }))),
  ]), ROW, -6, { components: [] });
  for (let n = 0; n < 3; n++) put('al_ball', ROW, -8.7 + n * 2.7, 40 + n * 110, { up: 0.5, scale: GIANT });
  if (catalog.al_machine) put('al_machine', ROW + 0.2, 4.6, 0, { scale: 1.45 });
  for (const [key, x, z, yaw] of [['al_shoe', ROW - 0.4, 0.2, 60], ['al_shoe', ROW + 0.5, 0.9, 80], ['al_shoe_2', ROW, 9.6, -30], ['al_shoe_2', ROW + 0.9, 10.3, -55]]) if (catalog[key]) put(key, x, z, yaw, { scale: 1.6 / Math.max(extent(key, 0), extent(key, 2), 0.01) });
  put('al_sign_open', WALL, 4.6, 90, { back: true, up: 4.6, scale: 3, shadows: false });
  lamp(ROW, Y + 4.4, -6, ROSE, 0.6, 9, { shadows: false, radius: 0.4 }); lamp(ROW, Y + 4.4, 5, ICE, 0.5, 9, { shadows: false, radius: 0.4 });
}
