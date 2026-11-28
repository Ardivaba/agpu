// scene-cue.mjs — storey 21, eight ball: a pool table the size of a hall, seen square (Code/Cue.gs is its rule: WIDE,
// DEEP, BALL, BALLS, POCKETS and the spots are Cue.Wide, Cue.Deep, Cue.Ball, Cue.Balls, Cue.Pockets and Cue.SpotAt).
// The reading is one: this is a real table in a bar and the players are its balls, so everything beside it is as much
// too big as the balls are. The cloth is the playing surface exactly, x -WIDE..WIDE and z -DEEP..DEEP, in plates that
// are a FloorPiece each, with the head string and the spots marked on it. The cushions' faces stand exactly where the
// rule banks, on all four sides, RAIL_HIGH tall, low enough that from the game's camera the near one hides no ball;
// behind them the wooden rail with its diamond sights, an apron, and legs down to the bar's carpet PIT below. The
// cushions and the rail are whole: a pocket is laid over them. It is cut in quarters, each a CuePiece that Cue.Pocket
// scales: flat black quarters with a brass rim on the cloth, the pocket's radius wide, and raised black quarters over
// the cushion and the rail, the pocket's radius along the cushion and never deeper than the rail is, whose rim covers
// the cushion to where the rule has it end. Every seat has a ball in its colour with its number in a white circle on
// two sides; the table's six are the white (red spots) and five striped ones in dark bands, each with eight more
// looks whose band is the colour of a seat, shown while that seat owns it. The cue that breaks is Synty's, far too
// big, its tip on the white. A rig of three green shades hangs over the table, high enough to hide none of it. The
// wings are the bar's counter beside the table: Synty's pool balls in their triangle, a bottle and glasses, chalk, a
// second cue, the bar's signs on the wall.
import path from 'node:path';
import { HALF, BACK, MID, WING_MID, SIDE, WING } from './scene-building.mjs';
import { mergeGlb, readGlb, lathe, kitFile } from './merge-glb.mjs';
import { COLOURS } from './scene-bell.mjs';

export const STOREY = 21, WIDE = 11, DEEP = 5.5, BALL = 0.7, BALLS = 6, POCKETS = 6;
export const RAIL_HIGH = 0.6, CUSHION = 0.6, RAIL = 1.6, PIT = 7.5, DIAMOND = 2.75, RIM = 1.1, PLUG = 0.64, NUDGE = 0.02;
export const SPOTS = [[0, 0], [-4.4, 0], [4.4, 0], [-7.6, 0], [7.6, 0]], HEAD = -WIDE / 2, WHITE = [-WIDE + 2.2, 0];
/** The cue: how long, how thick at its butt, how far its butt is raised (degrees). */
export const CUE_LONG = 9.5, CUE_THICK = 0.85, CUE_TILT = 7;
/** CuePiece's kinds, and how a pocket's quarter is scaled (the pocket's radius both ways, along x only, along z only, neither). */
const SEAT = 0, ORB = 1, HOLE = 2, STICK = 3, ROUND = 0, ALONG_X = 1, ALONG_Z = 2, SQUARE = 3;

const casino = name => 'casino:SM_' + name, office = name => 'office:SM_' + name, shops = name => 'shops:SM_' + name;
export const assets = {
  cu_cue: casino('Prop_PoolCue_01'), cu_triangle: office('Prop_PoolTriangle_01'), cu_bottle: casino('Prop_Bar_Bottle_01'), cu_bottle_2: casino('Prop_Bar_Bottle_02'),
  cu_glass: casino('Prop_Bar_Glass_01'), cu_glass_2: casino('Prop_Bar_Glass_02'),
  cu_sign_bar: [shops('Sign_3dText_Bar_01'), { glow: [2.5, 2.5, 2.5] }], cu_sign_open: [shops('Sign_Neon_Open_01'), { glow: [3, 3, 3] }],
  ...Object.fromEntries(Array.from({ length: 16 }, (_, k) => ['cu_ball_' + (k + 1), casino('Prop_PoolBall_' + String(k + 1).padStart(2, '0'))])),
};

const WARM = [1, 0.9, 0.72];
const CARPET = 'textures/shops_polygonshops_building_carpet_03.png', PLANKS = 'textures/realm_ship_planks_01.png';
const BAIZE = { uri: CARPET, tile: 0.7, color: [0.075, 0.42, 0.23], roughness: 0.97, name: 'cue_baize' };
const CLOTH = { color: [0.045, 0.3, 0.16], roughness: 0.95, name: 'cue_cushion' }, CLOTH_FACE = { color: [0.035, 0.24, 0.125], roughness: 0.95, name: 'cue_cushion_face' };
const WOOD = { uri: PLANKS, tile: 0.25, color: [0.5, 0.25, 0.13], roughness: 0.75, name: 'cue_wood' }, WOOD_DARK = { color: [0.1, 0.05, 0.03], roughness: 0.6, name: 'cue_wood_dark' };
const BED = { color: [0.03, 0.03, 0.035], roughness: 0.9, name: 'cue_bed' }, CHALKED = { color: [0.62, 0.74, 0.62], roughness: 1, emissive: [0.05, 0.06, 0.05], name: 'cue_chalk_line' };
const PEARL = { color: [0.95, 0.9, 0.74], roughness: 0.3, emissive: [0.3, 0.28, 0.2], name: 'cue_pearl' };
const BRASS = { color: [0.8, 0.58, 0.22], roughness: 0.3, metallic: 0.85, emissive: [0.1, 0.065, 0.015], name: 'cue_brass' };
const HOLLOW = { color: [0.012, 0.012, 0.013], roughness: 1, name: 'cue_hollow' };
const IVORY = [0.93, 0.91, 0.84], BANDS = [[0.03, 0.03, 0.035], [0.3, 0.02, 0.05], [0.04, 0.06, 0.26], [0.02, 0.17, 0.08], [0.24, 0.11, 0.03]];
const SHADE = { color: [0.02, 0.2, 0.09], roughness: 0.35, name: 'cue_shade' }, SHADE_LIT = { color: [1, 0.93, 0.75], roughness: 1, emissive: [7, 6, 3.6], name: 'cue_shade_lit' };

const rad = deg => deg * Math.PI / 180;
/** Where (x, z) is once turned by `yaw` degrees, as an entity's rotation turns it. */
const turned = (yaw, [x, z]) => [x * Math.cos(rad(yaw)) + z * Math.sin(rad(yaw)), -x * Math.sin(rad(yaw)) + z * Math.cos(rad(yaw))];

/** A shape for mergeGlb's `prim` with its own normals: smooth where a point is shared. */
class Form {
  positions = []; normals = []; uvs = []; indices = [];
  point(p, n) { this.positions.push(...p); this.normals.push(...n); this.uvs.push(0, 0); return this.positions.length / 3 - 1; }
  /** A triangle of three points already added, wound to face the way their normals do. */
  tri(a, b, c) {
    const P = k => this.positions.slice(k * 3, k * 3 + 3), N = k => this.normals.slice(k * 3, k * 3 + 3);
    const [pa, pb, pc] = [P(a), P(b), P(c)], e = pb.map((v, i) => v - pa[i]), f = pc.map((v, i) => v - pa[i]);
    const n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]], m = [0, 1, 2].map(i => N(a)[i] + N(b)[i] + N(c)[i]);
    if (n[0] * m[0] + n[1] * m[1] + n[2] * m[2] < 0) this.indices.push(a, c, b); else this.indices.push(a, b, c);
    return this;
  }
  /** A flat face through `points`, facing `toward`. */
  face(points, toward) {
    const long = Math.hypot(...toward) || 1, n = toward.map(v => v / long), ids = points.map(p => this.point(p, n));
    for (let k = 1; k + 1 < ids.length; k++) this.tri(ids[0], ids[k], ids[k + 1]);
    return this;
  }
  /** A grid of points rows by columns, joined. */
  grid(rows, cols, at) {
    const ids = [];
    for (let i = 0; i <= rows; i++) for (let j = 0; j <= cols; j++) { const [p, n] = at(i / rows, j / cols); ids.push(this.point(p, n)); }
    for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) { const q = i * (cols + 1) + j; this.tri(q, q + 1, q + cols + 2); this.tri(q, q + cols + 2, q + cols + 1); }
    return this;
  }
}
/** A ball's skin between two angles from its top (radians), about the y axis. */
const skin = (r, from, to, rings = 10, around = 36) => new Form().grid(rings, around, (i, j) => {
  const a = from + (to - from) * i, b = j * Math.PI * 2, n = [Math.sin(a) * Math.cos(b), Math.cos(a), Math.sin(a) * Math.sin(b)];
  return [n.map(v => v * r), n];
});
/** Where the flat point (u, v) metres from a ball's +z pole lies on it, `lift` proud of its skin. */
const onBall = (r, lift, u, v) => { const n = [u / r, v / r, Math.sqrt(Math.max(1 - (u * u + v * v) / (r * r), 0))]; return [n.map(c => c * (r + lift)), n]; };
/** A round patch on a ball's +z pole, `wide` metres in radius. */
const patch = (r, lift, wide) => new Form().grid(4, 28, (i, j) => onBall(r, lift, Math.cos(j * Math.PI * 2) * wide * i, Math.sin(j * Math.PI * 2) * wide * i));
const DIGITS = {
  0: [[0, 1], [-0.38, 0.8], [-0.52, 0.3], [-0.52, -0.3], [-0.38, -0.8], [0, -1], [0.38, -0.8], [0.52, -0.3], [0.52, 0.3], [0.38, 0.8], [0, 1]],
  1: [[-0.3, 0.55], [0.08, 1], [0.08, -1]],
  2: [[-0.5, 0.6], [-0.3, 0.92], [0.1, 1], [0.42, 0.82], [0.5, 0.5], [0.3, 0.1], [-0.52, -1], [0.56, -1]],
  3: [[-0.5, 0.8], [-0.1, 1], [0.32, 0.9], [0.5, 0.55], [0.32, 0.15], [-0.08, 0.04], [0.36, -0.08], [0.56, -0.42], [0.44, -0.8], [0.08, -1], [-0.3, -0.94], [-0.55, -0.7]],
  4: [[0.3, -1], [0.3, 1], [-0.56, -0.35], [0.6, -0.35]],
  5: [[0.48, 1], [-0.4, 1], [-0.5, 0.1], [-0.05, 0.28], [0.36, 0.14], [0.55, -0.32], [0.42, -0.78], [0.02, -1], [-0.34, -0.94], [-0.55, -0.7]],
  6: [[0.44, 0.84], [0.1, 1], [-0.28, 0.8], [-0.5, 0.3], [-0.55, -0.4], [-0.36, -0.85], [0, -1], [0.36, -0.85], [0.53, -0.45], [0.36, -0.03], [0, 0.12], [-0.36, -0.03], [-0.53, -0.36]],
  7: [[-0.55, 1], [0.55, 1], [-0.12, -1]],
  8: [[0, 0.05], [-0.34, 0.2], [-0.45, 0.55], [-0.3, 0.9], [0, 1], [0.3, 0.9], [0.45, 0.55], [0.34, 0.2], [0, 0.05], [0.4, -0.15], [0.55, -0.5], [0.38, -0.88], [0, -1], [-0.38, -0.88], [-0.55, -0.5], [-0.4, -0.15], [0, 0.05]],
};
DIGITS[9] = DIGITS[6].map(([x, y]) => [-x, -y]);
/** A number written on a ball's +z pole: `high` metres tall, strokes `thick` metres wide. */
function written(r, lift, text, high, thick) {
  const form = new Form(), chars = String(text).split(''), pitch = high * 0.72, half = high / 2 * (chars.length > 1 ? 0.86 : 1);
  const dot = (u, v) => { const ids = Array.from({ length: 9 }, (_, k) => form.point(...onBall(r, lift, u + (k ? Math.cos(k * Math.PI / 4) * thick / 2 : 0), v + (k ? Math.sin(k * Math.PI / 4) * thick / 2 : 0)))); for (let k = 1; k <= 8; k++) form.tri(ids[0], ids[k], ids[k % 8 + 1]); };
  chars.forEach((c, n) => {
    const line = DIGITS[c].map(([x, y]) => [(n - (chars.length - 1) / 2) * pitch * (chars.length > 1 ? 0.86 : 1) + x * half * 0.62, y * half]);
    for (let k = 0; k + 1 < line.length; k++) {
      const [a, b] = [line[k], line[k + 1]], long = Math.hypot(b[0] - a[0], b[1] - a[1]), across = [-(b[1] - a[1]) / long * thick / 2, (b[0] - a[0]) / long * thick / 2], steps = Math.max(1, Math.ceil(long / 0.07));
      for (let s = 0; s < steps; s++) {
        const p = t => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], [p0, p1] = [p(s / steps), p((s + 1) / steps)];
        const ids = [[p0, 1], [p0, -1], [p1, -1], [p1, 1]].map(([q, side]) => form.point(...onBall(r, lift, q[0] + across[0] * side, q[1] + across[1] * side)));
        form.tri(ids[0], ids[1], ids[2]); form.tri(ids[0], ids[2], ids[3]);
      }
      dot(...a);
    }
    dot(...line[line.length - 1]);
  });
  return form;
}
/** A length along x of the outline `profile` ([out, up]: metres out from the playing edge, which is the plane z = 0, and up), closed at both ends. */
function length(profile, x0, x1) {
  const form = new Form(), n = profile.length, mid = [profile.reduce((t, p) => t + p[0], 0) / n, profile.reduce((t, p) => t + p[1], 0) / n];
  for (let k = 0; k < n; k++) {
    const [a, b] = [profile[k], profile[(k + 1) % n]], out = [(a[0] + b[0]) / 2 - mid[0], (a[1] + b[1]) / 2 - mid[1]], edge = [b[0] - a[0], b[1] - a[1]];
    let normal = [-edge[1], edge[0]]; if (normal[0] * out[0] + normal[1] * out[1] < 0) normal = [edge[1], -edge[0]];
    form.face([[x0, a[1], -a[0]], [x1, a[1], -a[0]], [x1, b[1], -b[0]], [x0, b[1], -b[0]]], [0, normal[1], -normal[0]]);
  }
  for (const [x, way] of [[x0, -1], [x1, 1]]) form.face(profile.map(p => [x, p[1], -p[0]]), [way, 0, 0]);
  return form;
}
/** A flat sector about the y axis facing up: from `inner` to `outer`, between two angles (degrees, from +x toward +z), `up` high. */
const sector = (inner, outer, from, to, up, steps = 16) => new Form().grid(1, steps, (i, j) => { const a = rad(from + (to - from) * j), r = inner + (outer - inner) * i; return [[Math.cos(a) * r, up, Math.sin(a) * r], [0, 1, 0]]; });

export default function ({ scene, add, place, box, sheet, lamp, material, texture, level, catalog, quat, root, KIT }) {
  const Y = level(STOREY);
  const mesh = (name, items) => { const file = `${KIT}/${name}.glb`; mergeGlb(path.join(root, file), name, items); scene.meshes.push({ name, gltf: file }); return name; };
  const falls = () => [{ type: 'FloorPiece', Storey: STOREY }];
  const part = (name, meshName, x, z, yaw = 0, o = {}) => add({ name, mesh: meshName, position: [+x.toFixed(4), Y + (o.up ?? 0), +z.toFixed(4)], rotation: quat(yaw), scale: [1, 1, 1], castShadows: o.shadows ?? true, components: o.components ?? falls() });
  const origin = (key, cx, cz, yaw, o) => {
    const a = catalog[key], s = Array.isArray(o.scale) ? o.scale : [o.scale ?? 1, o.scale ?? 1, o.scale ?? 1], turn = rad(yaw);
    const mx = (a.min[0] + a.max[0]) / 2 * s[0], mz = (o.back ? a.min[2] : (a.min[2] + a.max[2]) / 2) * s[2];
    return [cx - (mx * Math.cos(turn) + mz * Math.sin(turn)), (o.up ?? 0) - a.min[1] * s[1], cz - (-mx * Math.sin(turn) + mz * Math.cos(turn))];
  };
  /** A model by its bounds: (cx, cz) is the middle of its footprint (o.back: of its back face), o.up its foot over the storey's level. */
  const put = (key, cx, cz, yaw = 0, o = {}) => { if (!catalog[key]) return place(key, 0, 0); const [x, y, z] = origin(key, cx, cz, yaw, o); return place(key, x, z, yaw, { ...o, y: Y + y }); };
  const extent = (key, axis) => catalog[key] ? catalog[key].max[axis] - catalog[key].min[axis] : 0;

  texture('shops', 'polygonshops_building_carpet_03'); texture('realm', 'ship_planks_01');
  material('cue_counter', { texture: `${KIT}/${PLANKS}`, color: [0.34, 0.2, 0.12, 1], roughness: 0.55 });
  material('cue_wall', { color: [0.05, 0.11, 0.08, 1], roughness: 0.9 });
  material('cue_panel', { texture: `${KIT}/${PLANKS}`, color: [0.2, 0.1, 0.06, 1], roughness: 0.6 });
  material('cue_pit', { color: [0.045, 0.014, 0.018, 1], roughness: 1 });

  // ---- the cloth: a plate every DIAMOND metres; the head string and the spots chalked on it ----
  const plate = mesh('cue_set_plate', [{ box: [DIAMOND, 0.4, DIAMOND], at: [0, -0.2, 0], ...BAIZE }]);
  for (let j = 0; j < DEEP * 2 / DIAMOND; j++) for (let i = 0; i < WIDE * 2 / DIAMOND; i++) part('cue cloth', plate, -WIDE + (i + 0.5) * DIAMOND, -DEEP + (j + 0.5) * DIAMOND, 0, { shadows: false });
  part('cue marks', mesh('cue_set_marks', [
    { box: [0.05, 0.004, DEEP * 2], at: [HEAD, 0.008, 0], ...CHALKED },
    ...SPOTS.map(([x, z]) => ({ prim: sector(0, 0.1, 0, 360, 0.01, 20), at: [x, 0, z], ...CHALKED })),
  ]), 0, 0, 0, { shadows: false });

  // ---- the cushions and the rail, a length to a diamond; the corners; the legs; the carpet far below ----
  const cushion = [[0, 0.22], [0, RAIL_HIGH], [CUSHION, RAIL_HIGH], [CUSHION, 0], [0.3, 0]], top = RAIL_HIGH + 0.02;
  const wood = [[CUSHION, -0.4], [CUSHION, top], [RAIL - 0.1, top], [RAIL, top - 0.1], [RAIL, -0.4]];
  const sight = x => ({ prim: new Form().face([[x - 0.17, top + 0.006, -1.1], [x, top + 0.006, -1.2], [x + 0.17, top + 0.006, -1.1], [x, top + 0.006, -1]], [0, 1, 0]), at: [0, 0, 0], ...PEARL });
  const rails = [false, true].map(sighted => mesh('cue_set_rail_' + (sighted ? 'sight' : 'plain'), [
    { prim: length(cushion, -DIAMOND / 2, DIAMOND / 2), at: [0, 0, 0], ...CLOTH }, { box: [DIAMOND, RAIL_HIGH - 0.22, 0.006], at: [0, (RAIL_HIGH + 0.22) / 2, 0.003], ...CLOTH_FACE },
    { prim: length(wood, -DIAMOND / 2, DIAMOND / 2), at: [0, 0, 0], ...WOOD }, { box: [DIAMOND, 0.4, CUSHION], at: [0, -0.2, -CUSHION / 2], ...BED },
    { box: [DIAMOND, 1.5, 0.2], at: [0, -1.15, -RAIL + 0.1], ...WOOD }, { box: [DIAMOND, 0.06, 0.24], at: [0, -1.87, -RAIL + 0.1], ...BRASS },
    ...(sighted ? [sight(DIAMOND / 2)] : []),
  ]));
  for (let i = 0; i < 8; i++) {
    const x = -WIDE + (i + 0.5) * DIAMOND;
    part('cue rail', rails[i % 4 < 3 ? 1 : 0], x, -DEEP, 0); part('cue rail', rails[i % 4 > 0 ? 1 : 0], x, DEEP, 180);
  }
  for (let j = 0; j < 4; j++) {
    const z = -DEEP + (j + 0.5) * DIAMOND;
    part('cue rail', rails[j > 0 ? 1 : 0], -WIDE, z, 90); part('cue rail', rails[j < 3 ? 1 : 0], WIDE, z, -90);
  }
  const corner = mesh('cue_set_corner', [
    { box: [RAIL, top + 0.4, RAIL], at: [RAIL / 2, (top - 0.4) / 2, -RAIL / 2], ...WOOD },
    { box: [RAIL, 1.5, 0.2], at: [RAIL / 2, -1.15, -RAIL + 0.1], ...WOOD }, { box: [0.2, 1.5, RAIL], at: [RAIL - 0.1, -1.15, -RAIL / 2], ...WOOD },
    { box: [RAIL + 0.04, 0.06, 0.24], at: [RAIL / 2, -1.87, -RAIL + 0.1], ...BRASS }, { box: [0.24, 0.06, RAIL + 0.04], at: [RAIL - 0.1, -1.87, -RAIL / 2], ...BRASS },
  ]);
  [[WIDE, -DEEP, 0], [-WIDE, -DEEP, 90], [-WIDE, DEEP, 180], [WIDE, DEEP, -90]].forEach(([x, z, yaw]) => part('cue rail corner', corner, x, z, yaw));
  const leg = mesh('cue_set_leg', [
    { prim: lathe([[1.15, -PIT], [1.25, -PIT + 0.3], [0.8, -PIT + 0.9], [0.62, -PIT + 2.4], [0.95, -3.4], [1.2, -2.6], [1.05, -1.9], [1.45, -1.5], [1.45, -0.4]], 20), at: [0, 0, 0], ...WOOD },
    { prim: lathe([[1.27, -PIT + 0.3], [1.3, -PIT + 0.42], [0.82, -PIT + 0.9]], 20), at: [0, 0, 0], ...BRASS },
  ]);
  for (const x of [-WIDE + 0.6, WIDE - 0.6]) for (const z of [-DEEP + 0.4, DEEP - 0.4]) part('cue leg', leg, x, z);
  for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) box('bar carpet', [-HALF + (i + 0.5) * HALF / 2, Y - PIT - 0.1, -HALF + (j + 0.5) * HALF / 2], [HALF / 2, 0.2, HALF / 2], 'cue_pit', { shadows: false, components: falls() });

  // ---- the pockets: flat quarters on the cloth, raised quarters over the cushion and the rail, a brass rim round both ----
  const quarter = raised => {
    const up = raised ? PLUG : 0.012, items = [{ prim: sector(0, 1, 0, 90, up), at: [0, 0, 0], ...HOLLOW }, { prim: sector(1, RIM, 0, 90, up + (raised ? 0.012 : 0.006)), at: [0, 0, 0], ...BRASS }];
    if (raised) items.push({ prim: new Form().face([[0, 0, 0], [1, 0, 0], [1, PLUG, 0], [0, PLUG, 0]], [0, 0, -1]).face([[0, 0, 0], [0, 0, 1], [0, PLUG, 1], [0, PLUG, 0]], [-1, 0, 0]), at: [0, 0, 0], ...HOLLOW },
      { prim: new Form().face([[1, 0.2, 0], [RIM, 0.2, 0], [RIM, PLUG + 0.012, 0], [1, PLUG + 0.012, 0]], [0, 0, -1]).face([[0, 0.2, 1], [0, 0.2, RIM], [0, PLUG + 0.012, RIM], [0, PLUG + 0.012, 1]], [-1, 0, 0]), at: [0, 0, 0], ...BRASS });
    return mesh(raised ? 'cue_set_pocket_raised' : 'cue_set_pocket_flat', items);
  };
  const flat = quarter(false), raised = quarter(true);
  /** A pocket's quarters as they lie for a pocket whose cloth is toward +x and +z (a corner) or toward +z (a side): yaw, how it is scaled, which way it is nudged onto the cloth. */
  const CORNER = [[flat, 0, ROUND, [0, 0]], [raised, 90, ALONG_Z, [0, NUDGE]], [raised, -90, ALONG_X, [NUDGE, 0]], [raised, 180, SQUARE, [0, 0]]];
  const SIDE_POCKET = [[flat, 0, ROUND, [0, 0]], [flat, -90, ROUND, [0, 0]], [raised, 90, ALONG_Z, [0, NUDGE]], [raised, 180, ALONG_X, [0, NUDGE]]];
  const pocketAt = p => p < 4 ? [(p & 1) === 0 ? -WIDE : WIDE, p < 2 ? -DEEP : DEEP] : [0, p === 4 ? -DEEP : DEEP], pocketYaw = [0, -90, 90, 180, 0, 180];
  for (let p = 0; p < POCKETS; p++) for (const [quarterMesh, yaw, wide, nudge] of p < 4 ? CORNER : SIDE_POCKET) {
    const [x, z] = pocketAt(p), [nx, nz] = turned(pocketYaw[p], nudge);
    add({ name: 'cue pocket', mesh: quarterMesh, position: [x + nx, Y, z + nz], rotation: quat(yaw + pocketYaw[p]), scale: [1, 1, 1], castShadows: false, components: [{ type: 'CuePiece', Kind: HOLE, Which: p, Grows: wide }] });
  }

  // ---- the balls: a seat's in its colour with its number; the table's white and five striped, each in nine looks ----
  const hidden = (name, meshName, component) => add({ name, mesh: meshName, position: [0, Y - 600, 0], rotation: quat(0), scale: [1, 1, 1], components: [{ type: 'CuePiece', ...component }] });
  const INK = { color: [0.02, 0.02, 0.025], roughness: 0.3, name: 'cue_ball_ink' }, EYE = { color: IVORY, emissive: IVORY.map(v => v * 0.08), roughness: 0.15, name: 'cue_ball_eye' };
  const numbered = (text, wide = 0.34) => [0, 180].flatMap(yaw => [{ prim: patch(BALL, 0.012, wide), at: [0, 0, 0], yaw, ...EYE }, { prim: written(BALL, 0.022, text, wide * 1.12, 0.07), at: [0, 0, 0], yaw, ...INK }]);
  COLOURS.forEach((colour, k) => hidden('cue seat ball', mesh('cue_set_seat_' + k, [
    { prim: skin(BALL, 0, Math.PI, 20), at: [0, 0, 0], color: colour.map(v => v * 0.6), emissive: colour.map(v => v * 0.12), roughness: 0.3, name: 'cue_seat_' + k }, ...numbered(k + 1),
  ]), { Kind: SEAT, Seat: k }));
  const BAND = rad(52), pale = { color: IVORY, emissive: IVORY.map(v => v * 0.04), roughness: 0.14, name: 'cue_ball_ivory' };
  const owned = v => ({ color: COLOURS[v - 1], emissive: COLOURS[v - 1].map(c => c * 0.3), roughness: 0.14, name: 'cue_ball_owned_' + v });
  for (let b = 0; b < BALLS; b++) for (let v = 0; v <= COLOURS.length; v++) {
    const band = v ? owned(v) : { color: BANDS[Math.max(b - 1, 0)], roughness: 0.14, name: 'cue_ball_band_' + b };
    const items = b === 0 ? [
      { prim: skin(BALL, 0, Math.PI, 20), at: [0, 0, 0], ...pale },
      ...[[0, 0], [90, 0], [180, 0], [-90, 0], [0, 90], [0, -90]].map(([yaw, pitch]) => ({ prim: patch(BALL, 0.012, 0.085), at: [0, 0, 0], yaw, pitch, color: [0.7, 0.05, 0.04], roughness: 0.2, name: 'cue_ball_spot' })),
      ...(v ? [-1, 1].map(side => ({ prim: skin(BALL + 0.01, Math.PI / 2 + side * 0.5 - 0.07, Math.PI / 2 + side * 0.5 + 0.07, 2), at: [0, 0, 0], ...band })) : []),
    ] : [
      { prim: skin(BALL, 0, BAND, 8), at: [0, 0, 0], ...pale }, { prim: skin(BALL, BAND, Math.PI - BAND, 10), at: [0, 0, 0], ...band }, { prim: skin(BALL, Math.PI - BAND, Math.PI, 8), at: [0, 0, 0], ...pale },
      ...numbered(8 + b, 0.3),
    ];
    hidden('cue ball', mesh(`cue_set_ball_${b}_${v}`, items), { Kind: ORB, Which: b, Wears: v });
  }

  // ---- the cue that breaks: Synty's, its tip at the entity's origin, lying back along -x with its butt raised ----
  const cueItems = (long, thick) => {
    const a = catalog.cu_cue; if (!a) return null;
    const size = [0, 1, 2].map(c => a.max[c] - a.min[c]), axis = size.indexOf(Math.max(...size)), others = [0, 1, 2].filter(c => c !== axis), mid = [0, 1, 2].map(c => (a.min[c] + a.max[c]) / 2);
    const girth = [0, 0];
    for (const prim of readGlb(kitFile(root, a.parts[0]))) for (let i = 0; i < prim.positions.length; i += 3) {
      const along = (prim.positions[i + axis] - a.min[axis]) / size[axis], end = along < 0.04 ? 0 : along > 0.96 ? 1 : -1;
      if (end >= 0) girth[end] = Math.max(girth[end], Math.hypot(...others.map(c => prim.positions[i + c] - mid[c])));
    }
    const tipHigh = girth[1] < girth[0], scale = [0, 1, 2].map(c => c === axis ? long / size[c] : thick / Math.max(...others.map(o => size[o])));
    const turn = axis === 0 ? { yaw: tipHigh ? 0 : 180 } : axis === 1 ? { roll: tipHigh ? -90 : 90 } : { yaw: tipHigh ? 90 : -90 };
    let tip = [0, 1, 2].map(c => (c === axis ? (tipHigh ? a.max[c] : a.min[c]) : mid[c]) * scale[c]);
    const hr = rad(turn.roll || 0), hy = rad(turn.yaw || 0);
    tip = [tip[0] * Math.cos(hr) - tip[1] * Math.sin(hr), tip[0] * Math.sin(hr) + tip[1] * Math.cos(hr), tip[2]];
    tip = [tip[0] * Math.cos(hy) + tip[2] * Math.sin(hy), tip[1], -tip[0] * Math.sin(hy) + tip[2] * Math.cos(hy)];
    return [{ glb: kitFile(root, a.parts[0]), at: tip.map(v => -v), scale, ...turn }];
  };
  const stick = cueItems(CUE_LONG, CUE_THICK);
  if (stick) add({ name: 'cue stick', mesh: mesh('cue_set_stick', stick), position: [0, Y - 600, 0], rotation: quat(0, 0, -CUE_TILT), scale: [1, 1, 1], components: [{ type: 'CuePiece', Kind: STICK }] });
  else console.log('build: cu_cue is not converted, the break has no cue');

  // ---- the light: three green shades on a brass bar over the table, a lamp under each; two raking in from the walls ----
  const RIG = 10.9, SHADES = [-7, 0, 7];
  part('cue lamp rig', mesh('cue_set_rig', [
    { box: [17, 0.14, 0.14], at: [0, 1.5, 0], ...BRASS },
    ...SHADES.flatMap(x => [
      { prim: lathe([[1.75, 0], [1.72, 0.08], [0.55, 0.95], [0.3, 1.15], [0, 1.15]], 28), at: [x, 0, 0], ...SHADE }, { prim: sector(0, 1.7, 0, 360, -0.03, 28), at: [x, 0, 0], pitch: 180, ...SHADE_LIT },
      { box: [0.08, 0.4, 0.08], at: [x, 1.32, 0], ...BRASS },
    ]),
    ...[-5, 5].map(x => ({ box: [0.07, 13.4 - RIG - 1.5, 0.07], at: [x, 1.5 + (13.4 - RIG - 1.5) / 2, 0], ...BRASS })),
  ]), 0, 0, 0, { up: RIG, shadows: false });
  for (const x of SHADES) lamp(x, Y + RIG - 0.3, 0, WARM, 1.4, 26, { dir: [0, -1, 0], cone: 0.25, radius: 0.6 });
  lamp(BACK + 1.2, Y + 9.5, 6, WARM, 0.6, 38, { dir: [0.85, -0.45, -0.25], cone: 0.7, radius: 0.35, shadows: false });
  lamp(6, Y + 9.5, BACK + 1.2, WARM, 0.6, 38, { dir: [-0.25, -0.45, 0.85], cone: 0.7, radius: 0.35, shadows: false });

  // ---- the wings: the bar's counter beside the table, panelled walls ----
  sheet('bar counter', 'up', [WING_MID, Y, MID], [WING, SIDE], 'cue_counter', 6);
  sheet('bar counter', 'up', [0, Y, WING_MID], [HALF * 2, WING], 'cue_counter', 6);
  sheet('bar wall', '+x', [BACK + 0.02, Y + 3, MID], [SIDE, 6], 'cue_wall', 3);
  sheet('bar wall', '+z', [MID, Y + 3, BACK + 0.02], [SIDE, 6], 'cue_wall', 3);
  for (const [up, high, deep] of [[1.1, 2.2, 0.08], [5.85, 0.3, 0.14]]) {
    box('bar panel', [BACK + 0.02 + deep / 2, Y + up, MID], [deep, high, SIDE], 'cue_panel', { shadows: false });
    box('bar panel', [MID, Y + up, BACK + 0.02 + deep / 2], [SIDE, high, deep], 'cue_panel', { shadows: false });
  }

  // ---- on the counter behind the table: Synty's balls in their triangle, a bottle and glasses, chalk, the signs ----
  const GIANT = catalog.cu_ball_1 ? BALL * 2 / extent('cu_ball_1', 1) : 24;
  const RACK = [-5.5, -17.8], rows = [[1], [2, 3], [4, 8, 5], [6, 7, 9, 10], [11, 12, 13, 14, 15]];
  rows.forEach((row, r) => row.forEach((n, i) => put('cu_ball_' + n, RACK[0] + (i - r / 2) * BALL * 2.02, RACK[1] + (r - 2) * BALL * 1.76, (n * 67) % 360, { scale: GIANT })));
  if (catalog.cu_triangle) {
    const fits = BALL * 2 * 6.15 / Math.max(extent('cu_triangle', 0), extent('cu_triangle', 2));
    put('cu_triangle', RACK[0], RACK[1] - BALL * 0.5, -90, { scale: [fits, GIANT * 0.7, fits] });
  }
  put('cu_ball_16', 2.6, -15.4, 40, { scale: GIANT });
  put('cu_bottle', 8.8, -18.6, 20, { scale: GIANT * 0.75 }); put('cu_glass', 5.4, -17.2, 0, { scale: GIANT * 0.75 }); put('cu_glass_2', 11.2, -15.6, 0, { scale: GIANT * 0.75 });
  const chalk = mesh('cue_set_chalk', [
    { box: [0.62, 0.5, 0.62], at: [0, 0.25, 0], color: [0.75, 0.72, 0.62], roughness: 0.9, name: 'cue_chalk_paper' },
    { box: [0.56, 0.1, 0.56], at: [0, 0.55, 0], color: [0.1, 0.3, 0.75], roughness: 1, name: 'cue_chalk' }, { prim: lathe([[0.2, 0.602], [0.12, 0.57], [0, 0.56]], 16), at: [0, 0, 0], color: [0.06, 0.2, 0.55], roughness: 1, name: 'cue_chalk_worn' },
  ]);
  for (const [x, z, yaw] of [[-0.6, -14.6, 25], [0.4, -15.5, -40], [-15.2, 4.6, 15], [-16.4, -5.2, 70]]) part('chalk', chalk, x, z, yaw, { components: [] });
  put('cu_sign_bar', -4.5, BACK + 0.14, 0, { back: true, up: 2.6, scale: 3, shadows: false }); put('cu_sign_open', 8.5, BACK + 0.14, 0, { back: true, up: 3, scale: 3, shadows: false });
  lamp(-4.5, Y + 4.2, BACK + 2.5, [1, 0.35, 0.3], 1, 14, { shadows: false, radius: 0.4 }); lamp(8.5, Y + 4.2, BACK + 2.5, [0.3, 0.6, 1], 0.8, 12, { shadows: false, radius: 0.4 });

  // ---- the -x wing: a second cue lying along the counter, the balls nobody racked ----
  const spare = cueItems(CUE_LONG * 1.5, CUE_THICK);
  if (spare) add({ name: 'spare cue', mesh: mesh('cue_set_spare', spare), position: [-18.6, Y + CUE_THICK * 0.3, 12], rotation: quat(-96), scale: [1, 1, 1] });
  put('cu_ball_9', -16.2, -9.6, 110, { scale: GIANT }); put('cu_ball_12', -17.5, -10.9, 200, { scale: GIANT }); put('cu_ball_3', -15.4, 8.8, 300, { scale: GIANT });
  put('cu_bottle_2', -19.4, -15.8, 0, { scale: GIANT * 0.75 }); put('cu_glass', -16.6, -17.6, 0, { scale: GIANT * 0.75 });
  lamp(WING_MID, Y + 6.2, -8, WARM, 0.9, 16, { shadows: false, radius: 0.4 }); lamp(WING_MID, Y + 6.2, 7, WARM, 0.9, 16, { shadows: false, radius: 0.4 });
}
