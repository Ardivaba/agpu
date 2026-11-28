// scene-skate.mjs — storey 10, the skatepark: a warehouse floor turned into an indoor park. The ground the skaters
// ride is tools/skate-table.mjs's `height( x, z )` and nothing else: every shape is a mesh sampled from it (a grid
// with a line at every edge and crease of every shape and one every 3.5 degrees round the pipes' curves, a wall
// wherever the height jumps), cut into pieces that are each a SkatePiece. The low shapes' tops wear the floor's own
// sheet from above; the pipes wear theirs unrolled; the faces that look at the camera have a sheet of their own.
// The copings and the rails are round bars along the table's RAILS at their heights. tools/skate-layout.mjs says
// where everything else is and why (what the play camera sees); the painted sheets are tools/skate-art.mjs's.
// The far wing is the grandstand behind the scoreboard, the side wing the shop, the lounge and the first aid.
import fs from 'node:fs';
import path from 'node:path';
import { BACK, MID, WING_MID, SIDE, WING } from './scene-building.mjs';
import { mergeGlb, readGlb } from './merge-glb.mjs';
import { HALF, SLOPE, ROUND, PYRAMID, SHAPES, height, rise } from './skate-table.mjs';
import { STOREY, PALETTE, rgb, BRANDS, seen, lipOf, arc, local, BOXES, RAIL_BOXES, RAIL, COPING, DECK_RAIL, PLATES, PLATE, SCREEN, FRAME, TOTEMS, RIG, SPOTLIGHTS, reaches, LAMPS, GRANDSTAND, OCCLUDERS,
  PIPES, FRONTS, FRONT_SCALE, FRONT_PIXELS, TITLE, SHOPSIGN, RULES, BOARD, MURAL, fills, ART, stamp, GROUND_MATERIAL, TOP_MATERIAL, PIPE_MATERIAL } from './skate-layout.mjs';

export { BOXES, RAIL_BOXES, SCREEN, SPOTLIGHTS, reaches, LAMPS, TOTEMS, RIG, GRANDSTAND, OCCLUDERS, GROUND_MATERIAL, TOP_MATERIAL, PIPE_MATERIAL, seen };

export const packs = ({ source }) => ({
  pracer: { dir: path.join(source, 'POLYGON_Pro_Racer_SourceFiles_v3', 'SourceFiles'), fbx: 'FBX', lists: ['MaterialList_PolygonProRacer.txt', 'MaterialList_PolygonGeneric.txt'], prefix: 'pracer_' },
  sracer: { dir: path.join(source, 'POLYGON_Street_Racer_SourceFiles_v3', 'SourceFiles'), fbx: 'FBX', lists: ['MaterialList_PolygonStreetRacer.txt'], prefix: 'sracer_' },
  mil: { dir: path.join(source, 'POLYGON_Military_SourceFiles_v5 (1)'), fbx: 'Fbx', lists: ['MaterialList_PolygonMilitary.txt'], prefix: 'mil_' },
});

const of = pack => name => `${pack}:SM_${name}`;
const palm = of('palm'), shops = of('shops'), pracer = of('pracer'), sracer = of('sracer'), mil = of('mil'), apoc = of('apoc');
const many = (key, maker, stem, list) => Object.fromEntries(list.map(n => [`${key}_${n}`, maker(`${stem}_${String(n).padStart(2, '0')}`)]));
const club = { polygonclub_mat_01_a: { tex: 'polygonclub_texture_01_a', emission: 'polygonclub_emissive_01_a' } };
export const assets = {
  ...many('pk_ramp_rail', palm, 'Env_Ramp_Rail', [1, 2, 6, 7]), pk_ramp_box_1: palm('Env_Ramp_Box_01'), pk_ramp_stairs: palm('Env_Ramp_Stairs_01'), ...many('pk_ramp_wood', palm, 'Env_Ramp_Wood', [1, 2, 3]),
  pk_skateboard: palm('Prop_Skateboard_01'), ...many('pk_longboard', palm, 'Prop_Longboard', [1, 2]), ...many('pk_helmet', palm, 'Chr_Attach_Helmet', [1, 2, 3]), pk_sign_skateboards: palm('Prop_Sign_SkateBoards_01'), pk_sign_skate: palm('Sign_Skateboard_01'),
  pk_bike_stand_1: palm('Prop_Bike_Stand_01'), ...many('pk_spray', palm, 'Prop_Spray_Can', [1, 2]), pk_stereo: palm('Prop_Stereo_01'), pk_couch: palm('Prop_Couch_01'), pk_outdoor_sofa: palm('Prop_Outdoor_Sofa_01'),
  ...many('pk_cone', palm, 'Prop_Cone', [1, 2]), ...many('pk_barrier', palm, 'Prop_Barrier', [2, 3]), pk_barrier_fence: palm('Prop_Barrier_Fence_01'), ...many('pk_bench_seat', palm, 'Prop_Bench_Seat', [1, 3]),
  pk_cooler: palm('Prop_Drinks_Cooler_01'), pk_trash_bin: palm('Prop_Trash_Bin_01'), pk_bunting: palm('Prop_Bunting_01'),
  pk_cash_register: palm('Prop_Cash_Register_01'), pk_cardboard: palm('Prop_Junk_Cardboard_01'), pk_table: palm('Prop_Table_01'), pk_chair: palm('Prop_Chair_01'), pk_sign_open: ['palm:SM_Prop_Sign_Open_01', { glow: [2.5, 2.5, 2.5] }],
  ...Object.fromEntries([10, 11].map(n => ['pk_sign_neon_' + n, [`palm:SM_Prop_Sign_Neon_${String(n).padStart(2, '0')}`, { glow: [3.5, 3.5, 3.5] }]])), pk_e_scooter: palm('Veh_E_Scooter_01'),
  ...many('pk_board', shops, 'Prop_Sport_Skateboard', [1, 2, 3, 4]), pk_scooter: shops('Prop_Sport_Scooter_01'), pk_sport_helmet: shops('Prop_Sport_Helmet_01'), ...many('pk_banner', shops, 'Sign_Canvas_Banner', [3, 4, 5, 6]),
  pk_wall_rack: shops('Prop_Shop_Wall_Rack_01'),
  pk_stage_spot: ['night:SM_Prop_Light_Stage_Spot_02', { slots: club, glow: [4, 4, 4] }],
  pk_bleachers: pracer('Prop_Bleachers_01'), ...many('pk_crowd_single', pracer, 'FX_Crowd_Single', [1, 2, 3, 4, 5, 6, 7, 8, 9]), ...many('pk_crowd_group', pracer, 'FX_Crowd_Group', [1, 2, 3, 4]),
  pk_speakers_tall: pracer('Prop_Speakers_Tall_02'), pk_stretcher: mil('Prop_Bed_Stretcher_01'), pk_medbox: mil('Prop_MedicalBox_01'), pk_sign_medical: mil('Prop_Sign_Medical_01'), pk_iv: mil('Prop_Medic_IV_01'),
  pk_crutch: apoc('Wep_Crutch_01'), pk_wheelchair: apoc('Prop_WheelChair_01'), pk_vending: 'office:SM_Prop_VendingMachine_01', pk_vending_2: 'casino:SM_Prop_Vending_Machine_01', pk_workbench: sracer('Prop_WorkBench_01_Preset'), pk_tool_wall: sracer('Prop_ToolWall_01'),
  pk_gantry: sracer('Prop_Gantry_01'), pk_gantry_support: sracer('Prop_Gantry_Support_01'),
};

const STEEL = { color: [0.62, 0.64, 0.68], roughness: 0.28, metallic: 0.85, name: 'skate_steel' }, IRON = { color: [0.16, 0.165, 0.18], roughness: 0.5, metallic: 0.5, name: 'skate_iron' }, DARK = { color: [0.05, 0.052, 0.06], roughness: 0.6, metallic: 0.2, name: 'skate_dark' };
const SLAB = { color: [0.2, 0.2, 0.21], roughness: 0.9, name: 'skate_slab' }, TOP = { uri: ART.ground, roughness: 0.6, name: TOP_MATERIAL };
const SIDES = { concrete: { uri: ART.concrete, roughness: 0.82, name: 'skate_concrete', tile: 2 }, ply: { uri: ART.ply, roughness: 0.75, name: 'skate_ply', tile: 2.4 }, ledge: { color: rgb(PALETTE.navy), roughness: 0.6, name: 'skate_ledge_side', tile: 1 } };
const FRONT = { uri: ART.fronts, roughness: 0.78, name: 'skate_fronts' };
const paintOf = hex => ({ color: rgb(hex), roughness: 0.35, metallic: 0.3, name: 'skate_rail_' + hex.slice(1) });
const RAIL_PAINT = [PALETTE.yellow, PALETTE.red, PALETTE.cyan, PALETTE.orange];
const fix = v => +v.toFixed(3);
const sub = (a, b) => a.map((v, i) => v - b[i]), cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], unit = v => { const l = Math.hypot(...v) || 1; return v.map(x => x / l); };

/** A shape for mergeGlb's `prim`: flat faces, square beams and round bars between two points, and triangles with normals of their own. */
class Solid {
  positions = []; normals = []; uvs = []; indices = [];
  face(points, toward, uv = () => [0, 0]) {
    let n = cross(sub(points[1], points[0]), sub(points[2], points[0]));
    const flip = n[0] * toward[0] + n[1] * toward[1] + n[2] * toward[2] < 0;
    n = unit(n.map(v => flip ? -v : v));
    const base = this.positions.length / 3;
    points.forEach((p, k) => { this.positions.push(...p); this.normals.push(...n); this.uvs.push(...uv(p, k)); });
    for (let k = 1; k + 1 < points.length; k++) this.indices.push(base, base + (flip ? k + 1 : k), base + (flip ? k : k + 1));
    return this;
  }
  /** A triangle or a quad with a normal and a texture coordinate a corner. */
  smooth(points, normals, uvs) {
    const g = cross(sub(points[1], points[0]), sub(points[2], points[0])), flip = g[0] * normals[0][0] + g[1] * normals[0][1] + g[2] * normals[0][2] < 0, base = this.positions.length / 3;
    points.forEach((p, k) => { this.positions.push(...p); this.normals.push(...normals[k]); this.uvs.push(...uvs[k]); });
    for (let k = 1; k + 1 < points.length; k++) this.indices.push(base, base + (flip ? k + 1 : k), base + (flip ? k : k + 1));
    return this;
  }
  frame(a, b) { const d = unit(sub(b, a)); let side = [d[2], 0, -d[0]]; side = Math.hypot(...side) < 1e-5 ? [1, 0, 0] : unit(side); return { d, side, up: cross(side, d) }; }
  /** A beam from a to b, `wide` across and `high` up its section. */
  bar(a, b, wide, high = wide) {
    const { d, side, up } = this.frame(a, b), corner = (p, i, j) => p.map((v, c) => v + side[c] * i * wide / 2 + up[c] * j * high / 2);
    for (const [i, j] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const out = side.map((v, c) => v * i + up[c] * j), [p, q] = i ? [[i, -1], [i, 1]] : [[-1, j], [1, j]];
      this.face([corner(a, ...p), corner(a, ...q), corner(b, ...q), corner(b, ...p)], out);
    }
    this.face([corner(a, -1, -1), corner(a, 1, -1), corner(a, 1, 1), corner(a, -1, 1)], d.map(v => -v)); this.face([corner(b, -1, -1), corner(b, 1, -1), corner(b, 1, 1), corner(b, -1, 1)], d);
    return this;
  }
  /** A round bar from a to b. */
  tube(a, b, radius, sides = 12) {
    const { d, side, up } = this.frame(a, b), round = k => { const t = k / sides * Math.PI * 2; return side.map((v, c) => v * Math.cos(t) + up[c] * Math.sin(t)); };
    for (let k = 0; k < sides; k++) { const n0 = round(k), n1 = round(k + 1), at = (p, n) => p.map((v, c) => v + n[c] * radius); this.smooth([at(a, n0), at(b, n0), at(b, n1), at(a, n1)], [n0, n0, n1, n1], [[k / sides, 0], [k / sides, 1], [(k + 1) / sides, 1], [(k + 1) / sides, 0]]); }
    const ring = p => Array.from({ length: sides }, (_, k) => p.map((v, c) => v + round(k)[c] * radius));
    this.face(ring(a), d.map(v => -v)); this.face(ring(b), d);
    return this;
  }
}

/**
 * The park's ground as meshes: every piece of every shape, in the storey's own metres. A piece is { shape, cut, x0, x1, z0, z1,
 * skins: Map( material's name -> { material, solid } ) }; `tops` are the triangles that are ridden (for checking them against the table).
 */
export function surfaces() {
  const E = 1e-4, lines = { x: [], z: [] }, cuts = [];
  const mark = (way, v) => lines[way].push(v - E, v + E);
  for (const b of BOXES) {
    const s = SHAPES[b.index], A = b.way, C = A === 'x' ? 'z' : 'x', sign = A === 'x' ? s[3] : s[4], mid = A === 'x' ? s[1] : s[2], foot = mid - sign * s[5] / 2;
    mark('x', b.x0); mark('x', b.x1); mark('z', b.z0); mark('z', b.z1);
    if (b.kind === PYRAMID) { for (const v of [-s[5] / 2, s[5] / 2]) mark(A, mid + v); for (const v of [-s[6], s[6]]) mark(C, (A === 'x' ? s[2] : s[1]) + v); }
    else if (b.kind === SLOPE) mark(A, foot + sign * s[8]);
    else if (b.kind === ROUND) { const lip = lipOf(s), top = Math.asin(lip / s[8]), n = Math.ceil(top / (3.5 * Math.PI / 180)); for (let k = 1; k < n; k++) lines[A].push(foot + sign * s[8] * Math.sin(top * k / n)); mark(A, foot + sign * lip); }
    for (let k = 1; k < b.cuts; k++) { const v = b[C + '0'] + k * (b[C + '1'] - b[C + '0']) / b.cuts; mark(C, v); cuts.push({ way: C, v, shape: b.index }); }
  }
  // a pyramid's hips run corner to corner of its skirt: every line that crosses the skirt gets its like on the other three sides, so the cells a hip crosses are square and it runs through their corners
  for (let pass = 0; pass < 2; pass++) for (const b of BOXES.filter(b => b.kind === PYRAMID)) {
    const s = SHAPES[b.index], half = { [b.way]: s[5] / 2, [b.way === 'x' ? 'z' : 'x']: s[6] }, mid = { x: s[1], z: s[2] };
    const out = ['x', 'z'].flatMap(w => lines[w].map(v => Math.abs(v - mid[w]) - half[w])).filter(d => d > 1e-7 && d < s[8] - 1e-7);
    for (const d of out) for (const w of ['x', 'z']) lines[w].push(mid[w] - half[w] - d, mid[w] + half[w] + d);
  }
  const sorted = list => [...list].sort((a, b) => a - b).filter((v, i, all) => !i || v - all[i - 1] > 1e-7), X = sorted(lines.x), Z = sorted(lines.z);
  const owner = (x, z) => { let best = -1, most = 1e-6; SHAPES.forEach((s, i) => { const r = rise(s, x, z); if (r > most) { most = r; best = i; } }); return best; };
  const pieces = new Map(), tops = [];
  const pieceOf = (i, x, z) => {
    const b = BOXES[i], s = SHAPES[i], cut = b.cuts === 1 ? 0 : Math.min(b.cuts - 1, Math.max(0, Math.floor(local(s, x, z).across / (s[6] * 2 / b.cuts)))), key = `${i}_${cut}`;
    if (!pieces.has(key)) {
      const C = b.way === 'x' ? 'z' : 'x', span = (b[C + '1'] - b[C + '0']) / b.cuts, flipped = (b.way === 'x' ? s[3] : -s[4]) < 0, from = flipped ? b[C + '1'] - (cut + 1) * span : b[C + '0'] + cut * span;
      pieces.set(key, { shape: i, cut, x0: b.x0, x1: b.x1, z0: b.z0, z1: b.z1, [C + '0']: from, [C + '1']: from + span, skins: new Map() });
    }
    return pieces.get(key);
  };
  const skin = (piece, material) => { if (!piece.skins.has(material.name)) piece.skins.set(material.name, { material, solid: new Solid() }); return piece.skins.get(material.name).solid; };
  const pipe = i => PIPES.find(p => p.shape === i);
  const topSkin = (i, cut) => pipe(i) ? { uri: ART.pipe(i, cut), roughness: 0.55, name: PIPE_MATERIAL(i, cut) } : TOP;
  const topUv = (i, cut, x, z) => { const p = pipe(i); if (!p) return [(x + HALF) / (HALF * 2), (z + HALF) / (HALF * 2)]; const l = local(SHAPES[i], x, z); return [(l.across - cut * p.span) / p.side, (p.deep - arc(SHAPES[i], l.along)) / p.side]; };
  const normalAt = (x, z, e) => unit([-(height(x + e, z) - height(x - e, z)) / (2 * e), 1, -(height(x, z + e) - height(x, z - e)) / (2 * e)]);
  const top = (xa, xb, za, zb) => {
    const at = [[xa, za], [xb, za], [xb, zb], [xa, zb]], h = at.map(([x, z]) => height(x, z));
    if (Math.max(...h) < 1e-5) return;
    const cx = (xa + xb) / 2, cz = (za + zb) / 2;
    let o = owner(cx, cz); for (let k = 0; o < 0 && k < 4; k++) o = owner(...at[k]);
    if (o < 0) return;
    const piece = pieceOf(o, cx, cz), into = skin(piece, topSkin(o, piece.cut)), p = at.map(([x, z], k) => [x, h[k], z]), uv = at.map(([x, z]) => topUv(o, piece.cut, x, z)), mid = height(cx, cz), d0 = (h[0] + h[2]) / 2, d1 = (h[1] + h[3]) / 2;
    if (Math.abs(d0 - d1) < 1e-5) {
      const e = Math.min(0.004, (xb - xa) * 0.2, (zb - za) * 0.2), n = at.map(([x, z]) => normalAt(x + Math.sign(cx - x) * e * 1.5, z + Math.sign(cz - z) * e * 1.5, e));
      into.smooth(p, n, uv); tops.push([p[0], p[1], p[2]], [p[0], p[2], p[3]]);
    } else {
      // a crease runs corner to corner (a hip of the funbox): the two triangles that meet along it, each flat
      const order = Math.abs(d0 - mid) <= Math.abs(d1 - mid) ? [[0, 1, 2], [0, 2, 3]] : [[1, 2, 3], [1, 3, 0]];
      for (const t of order) { const q = t.map(k => p[k]); let n = unit(cross(sub(q[1], q[0]), sub(q[2], q[0]))); if (n[1] < 0) n = n.map(v => -v); into.smooth(q, [n, n, n], t.map(k => uv[k])); tops.push(q); }
    }
  };
  /** A wall where the ground jumps across a line: `way` the axis the line is on, b where, [ta, tb] the stretch of it. */
  const wall = (way, b, ta, tb) => {
    const spot = (side, t) => way === 'x' ? [b + side * E, t] : [t, b + side * E], rises = side => [ta, tb].map(t => height(...spot(side, t)));
    const low = rises(-1), up = rises(1);
    if (Math.max(Math.abs(low[0] - up[0]), Math.abs(low[1] - up[1])) < 1e-3) {
      const tm = (ta + tb) / 2, cut = cuts.find(c => c.way === way && Math.abs(c.v - b) < 1e-6 && owner(...spot(-1, tm)) === c.shape);
      if (!cut) return way === 'x' ? top(b - E, b + E, ta, tb) : top(ta, tb, b - E, b + E);
      if (Math.max(...low) < 1e-4) return;
      // where a shape is cut in pieces: each piece is closed by an end of its own
      for (const side of [-1, 1]) {
        const o = cut.shape, piece = pieceOf(o, ...(way === 'x' ? [b + side * 0.01, tm] : [tm, b + side * 0.01])), m = SIDES[BOXES[o].skin], point = (t, y) => way === 'x' ? [b, y, t] : [t, y, b];
        skin(piece, m).face([point(ta, 0), point(tb, 0), point(tb, low[1]), point(ta, low[0])], way === 'x' ? [-side, 0, 0] : [0, 0, -side], q => [(way === 'x' ? q[2] : q[0]) / m.tile, -q[1] / m.tile]);
      }
      return;
    }
    const high = low[0] + low[1] > up[0] + up[1] ? -1 : 1, hi = high < 0 ? low : up, lo = high < 0 ? up : low, tm = (ta + tb) / 2, o = owner(...spot(high, tm));
    if (o < 0) return;
    const piece = pieceOf(o, ...(way === 'x' ? [b + high * 0.01, tm] : [tm, b + high * 0.01])), point = (t, y) => way === 'x' ? [b, y, t] : [t, y, b], toward = way === 'x' ? [-high, 0, 0] : [0, 0, -high];
    const front = way === 'z' && high < 0 ? FRONTS.find(f => f.shape === o) : null, m = front ? FRONT : SIDES[BOXES[o].skin];
    const uv = front ? q => [(front.at[0] + (q[0] - front.x0) * FRONT_SCALE) / FRONT_PIXELS[0], (front.at[1] + (front.high - q[1]) * FRONT_SCALE) / FRONT_PIXELS[1]] : q => [(way === 'x' ? q[2] : q[0]) / m.tile, -q[1] / m.tile];
    skin(piece, m).face([point(ta, lo[0]), point(tb, lo[1]), point(tb, hi[1]), point(ta, hi[0])], toward, uv);
  };
  for (let i = 0; i + 1 < X.length; i++) for (let j = 0; j + 1 < Z.length; j++) {
    const thinX = X[i + 1] - X[i] < 3 * E, thinZ = Z[j + 1] - Z[j] < 3 * E;
    if (thinX && thinZ) continue;
    if (thinX) wall('x', (X[i] + X[i + 1]) / 2, Z[j], Z[j + 1]); else if (thinZ) wall('z', (Z[j] + Z[j + 1]) / 2, X[i], X[i + 1]); else top(X[i], X[i + 1], Z[j], Z[j + 1]);
  }
  // closed from below, for when it is thrown
  for (const piece of pieces.values()) skin(piece, SIDES[BOXES[piece.shape].skin]).face([[piece.x0, 0.003, piece.z0], [piece.x1, 0.003, piece.z0], [piece.x1, 0.003, piece.z1], [piece.x0, 0.003, piece.z1]], [0, -1, 0]);
  return { pieces: [...pieces.values()], tops };
}

export default function ({ scene, add, place, box, sheet, lamp, material, level, catalog, quat, root, KIT }) {
  const Y = level(STOREY);
  const stamped = path.join(root, KIT, ART.stamp);
  if (!fs.existsSync(stamped)) { console.log('build: the skatepark has no art yet (node tools/skate-art.mjs), the skatepark is left out'); return; }
  if (JSON.parse(fs.readFileSync(stamped, 'utf8')).stamp !== stamp()) console.log('build: the park has moved since its art was drawn: node tools/skate-art.mjs');

  const mesh = (name, items) => {
    if (scene.meshes.some(m => m.name === name)) return name;
    const file = `${KIT}/${name}.glb`;
    mergeGlb(path.join(root, file), name, items.flat(4).filter(Boolean));
    scene.meshes.push({ name, gltf: file });
    return name;
  };
  const FALLS = [{ type: 'FloorPiece', Storey: STOREY }], THROWN = [{ type: 'SkatePiece' }], HEAVY = [{ type: 'SkatePiece', Heavy: true }];
  /** A custom mesh at (x, z), `y` over the floor: thrown when the storey breaks if o.components says so. */
  const part = (name, meshName, x, y, z, o = {}) => add({ name, mesh: meshName, position: [fix(x), fix(Y + y), fix(z)], rotation: quat(0), scale: [1, 1, 1], castShadows: o.shadows ?? true,
    ...(o.material ? { material: o.material } : {}), ...(o.components ? { components: o.components.map(c => ({ ...c })) } : {}) });
  const solid = key => (catalog[key]?.parts || []).filter(p => !p.cut).map(p => path.join(root, p.glb));
  const missing = key => { if (!catalog[key]) place(key, 0, 0); return !catalog[key]; };
  const scaleOf = o => Array.isArray(o.scale) ? o.scale : [o.scale ?? 1, o.scale ?? 1, o.scale ?? 1];
  /** A model as items of a baked mesh, by its bounds: (cx, cz) the middle of its footprint (o.back: of its back face), o.up its foot over the floor, o.scale. */
  const item = (key, cx, cz, yaw = 0, o = {}) => {
    if (missing(key)) return [];
    const a = catalog[key], s = scaleOf(o), turn = yaw * Math.PI / 180, mx = (a.min[0] + a.max[0]) / 2 * s[0], mz = (o.back ? a.min[2] : (a.min[2] + a.max[2]) / 2) * s[2];
    return solid(key).map(glb => ({ glb, at: [cx - (mx * Math.cos(turn) + mz * Math.sin(turn)), (o.up ?? 0) - a.min[1] * s[1], cz - (-mx * Math.sin(turn) + mz * Math.cos(turn))], yaw, scale: s, ...(o.tint ? { tint: o.tint } : {}) }));
  };
  /** A model as items at its own origin, turned any way. */
  const raw = (key, x, y, z, o = {}) => missing(key) ? [] : solid(key).map(glb => ({ glb, at: [x, y, z], yaw: o.yaw || 0, pitch: o.pitch || 0, roll: o.roll || 0, scale: scaleOf(o), ...(o.tint ? { tint: o.tint } : {}) }));
  /** A model stretched to a box: `size` metres along its own x, y, z, its middle at (cx, cz), its foot at y0, turned by yaw. */
  const fitted = (key, cx, cz, yaw, size, y0 = 0) => {
    if (missing(key)) return [];
    const a = catalog[key], turn = yaw * Math.PI / 180, s = [0, 1, 2].map(c => size[c] / (a.max[c] - a.min[c])), mx = (a.min[0] + a.max[0]) / 2 * s[0], mz = (a.min[2] + a.max[2]) / 2 * s[2];
    return solid(key).map(glb => ({ glb, at: [cx - (mx * Math.cos(turn) + mz * Math.sin(turn)), y0 - a.min[1] * s[1], cz - (-mx * Math.sin(turn) + mz * Math.cos(turn))], yaw, scale: s }));
  };
  const top = (key, s = 1) => catalog[key] ? catalog[key].max[1] * s : 0.8;
  /** Items about an origin: what a piece's mesh is baked from. */
  const about = (ox, oz, items) => items.flat(4).filter(Boolean).map(it => ({ ...it, at: [it.at[0] - ox, it.at[1], it.at[2] - oz] }));
  const prim = (s, m) => s.positions.length ? { prim: s, at: [0, 0, 0], ...m } : null;
  const painted = (uri, o = {}) => ({ uri, roughness: o.roughness ?? 0.8, ...(o.glow ? { emissive: [o.glow, o.glow, o.glow], emissiveUri: uri } : {}), name: o.name });
  /** A flat painted sheet through four corners (bottom left, bottom right, top right, top left as it is read); `part` is the piece of its square the picture fills: [across, down], or [left, top, right, bottom]. */
  const print = (corners, toward, part = [1, 1]) => { const [u0, v0, u1, v1] = part.length === 4 ? part : [0, 0, ...part]; return new Solid().face(corners, toward, (p, k) => [[u0, v1], [u1, v1], [u1, v0], [u0, v0]][k]); };

  // ---- the floor: six by six plates printed with their square of the park ----
  for (let j = 0; j < PLATES; j++) for (let i = 0; i < PLATES; i++) {
    const x0 = -HALF + i * PLATE, z0 = -HALF + j * PLATE, cx = x0 + PLATE / 2, cz = z0 + PLATE / 2, u = x => (x + cx + HALF) / (HALF * 2), v = z => (z + cz + HALF) / (HALF * 2), h = PLATE / 2;
    part('skate floor', mesh(`skate_set_plate_${i}${j}`, [{ box: [PLATE, 0.3, PLATE], at: [0, -0.16, 0], ...SLAB },
      { prim: new Solid().face([[-h, 0, -h], [h, 0, -h], [h, 0, h], [-h, 0, h]], [0, 1, 0], p => [u(p[0]), v(p[2])]), at: [0, 0, 0], uri: ART.ground, roughness: 0.6, name: GROUND_MATERIAL }]), cx, 0, cz, { shadows: false, components: FALLS });
  }

  // ---- the park: every piece of every shape from the table's own heights; the coping, the deck's rail and the makers' boards ride with their length of pipe ----
  const way = s => [s[3], s[4]], right = s => [-s[4], s[3]];
  /** A spot in a shape's own frame (metres in from its foot, metres across from its left) on the floor. */
  const spot = (s, along, across) => [s[1] + (along - s[5] / 2) * s[3] + (across - s[6]) * -s[4], s[2] + (along - s[5] / 2) * s[4] + (across - s[6]) * s[3]];
  const railOn = { piece: new Map(), own: [] };
  RAIL_BOXES.forEach((r, n) => {
    if (r.coping >= 0) return;
    const b = r.on >= 0 ? BOXES[r.on] : null;
    if (b && b.cuts === 1) { if (!railOn.piece.has(r.on)) railOn.piece.set(r.on, []); railOn.piece.get(r.on).push(r); } else railOn.own.push(r);
  });
  /** A rail: a round bar with its top at the rail's height on square posts down to the ground under it; the edge of a ledge is an angle of steel. */
  const railItems = r => {
    const [x0, z0] = r.from, [x1, z1] = r.to, long = Math.hypot(x1 - x0, z1 - z0), d = [(x1 - x0) / long, (z1 - z0) / long], paint = paintOf(RAIL_PAINT[(r.index - SHAPES.length) % RAIL_PAINT.length]);
    if (r.on >= 0 && Math.abs(SHAPES[r.on][7] - r.top) < 0.02) return [prim(new Solid().bar([x0, r.top - 0.02, z0], [x1, r.top - 0.02, z1], 0.07, 0.06), STEEL)];
    const y = r.top - RAIL.radius, bar = new Solid().tube([x0, y, z0], [x1, y, z1], RAIL.radius), posts = new Solid(), feet = new Solid(), count = Math.max(2, Math.round(long / RAIL.every) + 1);
    for (let k = 0; k < count; k++) {
      const t = 0.14 + (long - 0.28) * k / (count - 1), x = x0 + d[0] * t, z = z0 + d[1] * t, ground = height(x, z);
      posts.bar([x, ground, z], [x, y - RAIL.radius * 0.6, z], RAIL.post);
      const flat = Math.abs(height(x + 0.1, z) - ground) + Math.abs(height(x, z + 0.1) - ground) < 0.01;
      if (flat) feet.bar([x, ground + 0.008, z - RAIL.foot / 2], [x, ground + 0.008, z + RAIL.foot / 2], RAIL.foot, 0.016);
    }
    return [prim(bar, paint), prim(posts, paint), prim(feet, IRON)];
  };
  const { pieces } = surfaces();
  let rails = 0;
  for (const piece of pieces) {
    const b = BOXES[piece.shape], s = SHAPES[piece.shape], ox = (piece.x0 + piece.x1) / 2, oz = (piece.z0 + piece.z1) / 2, items = [...piece.skins.values()].map(k => prim(k.solid, k.material));
    if (b.kind === ROUND) {
      const q0 = Math.min(local(s, piece.x0, piece.z0).across, local(s, piece.x1, piece.z1).across), q1 = Math.max(local(s, piece.x0, piece.z0).across, local(s, piece.x1, piece.z1).across), r = RAIL_BOXES.find(c => c.coping === piece.shape);
      if (r) {
        const a = local(s, ...r.from), z = local(s, ...r.to), from = Math.max(Math.min(a.across, z.across), q0), to = Math.min(Math.max(a.across, z.across), q1), y = r.top - COPING.radius + 0.02;
        if (to > from) items.push(prim(new Solid().tube([...spot(s, a.along, from)].toSpliced(1, 0, y), [...spot(s, a.along, to)].toSpliced(1, 0, y), COPING.radius, 14), STEEL));
      }
      // Synty's ramp railing along the deck's back, a maker's board on every other length of it
      const back = s[5] - DECK_RAIL.inset, count = Math.round((q1 - q0) / DECK_RAIL.piece), each = (q1 - q0) / count, yaw = Math.atan2(right(s)[0], right(s)[1]) * 180 / Math.PI, model = catalog.pk_ramp_rail_6;
      for (let k = 0; k < count && model; k++) {
        const [x, z] = spot(s, back, q0 + k * each);
        items.push(raw('pk_ramp_rail_6', x, b.high - model.min[1], z, { yaw, scale: [1, 1, each / (model.max[2] - model.min[2])] }));
        if ((k + piece.cut) % 2) continue;
        const n = (k + piece.cut * 3 + piece.shape) % BRANDS.length, [mx, mz] = spot(s, back - 0.1, q0 + (k + 0.5) * each), [rx, rz] = right(s), half = Math.min(BOARD.wide, each - 0.1) / 2, lo = b.high + 0.22, hi = lo + BOARD.high * half * 2 / BOARD.wide;
        items.push({ prim: print([[mx - rx * half, lo, mz - rz * half], [mx + rx * half, lo, mz + rz * half], [mx + rx * half, hi, mz + rz * half], [mx - rx * half, hi, mz - rz * half]], [-s[3], 0, -s[4]], [0, n * BOARD.high / BOARD.side, BOARD.wide / BOARD.side, (n + 1) * BOARD.high / BOARD.side]), at: [0, 0, 0], ...painted(ART.boards, { roughness: 0.5, name: 'skate_boards' }) });
        items.push({ prim: new Solid().bar([mx - rx * half + s[3] * 0.02, (lo + hi) / 2, mz - rz * half + s[4] * 0.02], [mx + rx * half + s[3] * 0.02, (lo + hi) / 2, mz + rz * half + s[4] * 0.02], 0.03, hi - lo + 0.04), at: [0, 0, 0], ...DARK });
      }
    }
    for (const r of railOn.piece.get(piece.shape) || []) items.push(railItems(r));
    part(`skate ${b.name}`, mesh(`skate_set_${b.name.replace(/\W+/g, '_')}_${piece.cut}`, about(ox, oz, items)), ox, 0, oz, { components: b.skin === 'concrete' ? HEAVY : THROWN });
  }
  for (const r of railOn.own) { const ox = (r.from[0] + r.to[0]) / 2, oz = (r.from[1] + r.to[1]) / 2; part(`skate ${r.name}`, mesh(`skate_set_rail_${rails++}`, about(ox, oz, railItems(r))), ox, 0, oz, { components: THROWN }); }

  // ---- the scoreboard in the side wing: a glowing panel tipped back toward the camera on a frame of Synty's truss ----
  {
    const [w, h] = SCREEN.size, [cx, , cz] = SCREEN.centre, mid = SCREEN.centre[1] - Y, n = SCREEN.normal, up = SCREEN.up;
    /** A spot on the panel's plane: `a` across from its middle, `b` up its face, `out` proud of it. */
    const on = (a, b, out = 0) => [cx + a, mid + up[1] * b + n[1] * out, cz + up[2] * b + n[2] * out];
    const face = (wide, high, out) => new Solid().face([on(-wide / 2, -high / 2, out), on(wide / 2, -high / 2, out), on(wide / 2, high / 2, out), on(-wide / 2, high / 2, out)], n);
    const casing = face(w + 0.36, h + 0.36, -0.02), struts = new Solid();
    for (const [a, b, toward] of [[0, -(h + 0.36) / 2, up.map(v => -v)], [0, (h + 0.36) / 2, up], [-(w + 0.36) / 2, 0, [-1, 0, 0]], [(w + 0.36) / 2, 0, [1, 0, 0]]]) {
      const along = a ? [0, (h + 0.36) / 2] : [(w + 0.36) / 2, 0], ends = [-1, 1].map(s => [a + along[0] * s, b + along[1] * s]);
      casing.face([on(...ends[0], -0.02), on(...ends[1], -0.02), on(...ends[1], -0.26), on(...ends[0], -0.26)], toward);
    }
    for (const side of [-1, 1]) for (const b of [-h * 0.3, h * 0.3]) struts.bar(on(side * FRAME.x, b, -0.2), [cx + side * FRAME.x, on(0, b)[1], FRAME.z], 0.1);
    part('skate scoreboard frame', mesh('skate_set_score', [
      [-1, 1].map(side => fitted('pk_gantry_support', cx + side * FRAME.x, FRAME.z, 0, [FRAME.section, FRAME.top, FRAME.section])),
      fitted('pk_gantry', cx, FRAME.z, 0, [FRAME.x * 2 + FRAME.section, FRAME.section, FRAME.section], FRAME.top - FRAME.section),
      prim(casing, DARK), prim(struts, IRON),
      [-1, 1].map(side => ({ box: [0.8, 0.1, 0.8], at: [cx + side * FRAME.x, 0.05, FRAME.z], ...IRON })),
    ]), 0, 0, 0);
    part(SCREEN.entity, mesh('skate_set_screen', [prim(face(w, h, 0), { color: [0.014, 0.014, 0.02], emissive: [0.02, 0.022, 0.03], roughness: 0.35, name: SCREEN.material })]), 0, 0, 0, { shadows: false });
  }

  // ---- the spotlights: six under the beam along the far edge, a pair on each of the side wing's totems ----
  {
    const bar = new Solid().tube([RIG.x0, RIG.high, RIG.z], [RIG.x1, RIG.high, RIG.z], 0.05), hangers = new Solid();
    for (let x = RIG.x0 + 0.5; x <= RIG.x1; x += 3) hangers.bar([x, RIG.high, RIG.z], [x, 12.62, RIG.z - 0.2], 0.05);
    const arms = new Solid();
    for (const t of TOTEMS) { arms.bar([t.x, t.high + 0.38, t.z], [t.x + 0.3, t.high + 0.38, t.z], 0.07); arms.tube([t.x + 0.3, t.high + 0.38, t.z - 0.6], [t.x + 0.3, t.high + 0.38, t.z + 0.6], 0.035); arms.bar([t.x, t.high, t.z], [t.x, t.high + 0.42, t.z], 0.1); }
    part('skate spotlights', mesh('skate_set_rig', [
      prim(bar, IRON), prim(hangers, IRON), prim(arms, IRON),
      SPOTLIGHTS.map(l => raw('pk_stage_spot', l.at[0], l.at[1] + 0.4, l.at[2], { yaw: Math.atan2(l.dir[0], l.dir[2]) * 180 / Math.PI })),
      TOTEMS.map(t => [fitted('pk_gantry_support', t.x, t.z, 0, [0.42, t.high, 0.42]), { box: [0.8, 0.08, 0.8], at: [t.x, 0.04, t.z], ...IRON }]),
    ]), 0, 0, 0);
  }

  // ---- the hall: painted block walls, the wings' slab; the side wall is graffiti from the corner to the camera ----
  material('skate_wall', { color: [0.6, 0.57, 0.5, 1], roughness: 0.9 }); material('skate_dado', { color: [0.1, 0.1, 0.11, 1], roughness: 0.8 }); material('skate_band', { color: rgb(PALETTE.teal).concat(1), roughness: 0.6 });
  material('skate_wing', { texture: `${KIT}/${ART.wing}`, color: [1, 1, 1, 1], roughness: 0.6 });
  sheet('skate floor', 'up', [WING_MID, Y, MID], [WING, SIDE], 'skate_wing', PLATE); sheet('skate floor', 'up', [0, Y, WING_MID], [HALF * 2, WING], 'skate_wing', PLATE);
  sheet('skate wall', '+x', [BACK + 0.02, Y + 3, MID], [SIDE, 6], 'skate_wall', 6); sheet('skate wall', '+z', [MID, Y + 3, BACK + 0.02], [SIDE, 6], 'skate_wall', 6);
  box('skate dado', [BACK + 0.05, Y + 0.45, MID], [0.06, 0.9, SIDE], 'skate_dado', { shadows: false }); box('skate dado', [MID, Y + 0.45, BACK + 0.05], [SIDE, 0.9, 0.06], 'skate_dado', { shadows: false });
  box('skate band', [BACK + 0.05, Y + 5.8, MID], [0.05, 0.4, SIDE], 'skate_band', { shadows: false }); box('skate band', [MID, Y + 5.8, BACK + 0.05], [SIDE, 0.4, 0.05], 'skate_band', { shadows: false });
  /** A painted sheet as items, framed: facing +z on the -z wall or +x on the -x wall (or free-standing with `at`), `t` along it, `up` its foot. */
  const hung = (uri, name, wide, high, wall, t, up, glow, at = BACK + 0.1) => {
    const part = fills({ wide, high }), face = wall === 'z' ? print([[t - wide / 2, up, at + 0.06], [t + wide / 2, up, at + 0.06], [t + wide / 2, up + high, at + 0.06], [t - wide / 2, up + high, at + 0.06]], [0, 0, 1], part)
      : print([[at + 0.06, up, t + wide / 2], [at + 0.06, up, t - wide / 2], [at + 0.06, up + high, t - wide / 2], [at + 0.06, up + high, t + wide / 2]], [1, 0, 0], part);
    return [{ prim: face, at: [0, 0, 0], ...painted(uri, { glow, name }) }, { box: wall === 'z' ? [wide + 0.16, high + 0.16, 0.1] : [0.1, high + 0.16, wide + 0.16], at: wall === 'z' ? [t, up + high / 2, at] : [at, up + high / 2, t], ...DARK }];
  };
  part('skate walls', mesh('skate_set_walls', [
    hung(ART.mural(0), 'skate_mural_0', MURAL.wide, MURAL.high, 'x', HALF - MURAL.wide / 2, 0.92, 0), hung(ART.title, 'skate_title', TITLE.wide, TITLE.high, 'z', -4.5, 3.2, 0.5),
    hung(ART.shop, 'skate_shop', SHOPSIGN.wide, SHOPSIGN.high, 'x', 6.2, 4.2, 1.1, BACK + 0.22),
  ]), 0, 0, 0, { shadows: false });

  // ---- the side wing, from the camera back: the shop, the lounge, the first aid ----
  const WALL = BACK + 0.12;
  // boards on the wall rack, their painted sides out; a row more on the floor rack
  const RACK = -20.9, hungBoard = (key, z, up, tilt = 0) => raw(key, RACK + 0.3, up, z, { pitch: -90, yaw: 90, roll: tilt });
  part('skate shop', mesh('skate_set_shop', [
    [8.3, 10.8].map(z => [item('pk_wall_rack', RACK, z, 90, { back: true, up: 0.3 }), { box: [0.1, 2.3, 0.1], at: [RACK - 0.06, 1.15, z - 1.2], ...IRON }, { box: [0.1, 2.3, 0.1], at: [RACK - 0.06, 1.15, z + 1.2], ...IRON }]),
    ['pk_board_1', 'pk_board_2', 'pk_skateboard', 'pk_board_3', 'pk_board_4', 'pk_longboard_1', 'pk_board_2', 'pk_board_1', 'pk_longboard_2', 'pk_board_4', 'pk_skateboard'].map((key, n) => hungBoard(key, 7.35 + n * 0.44, 1.3 + (n % 2) * 0.1)),
    item('pk_sign_skateboards', RACK + 0.1, 9.55, 90, { back: true, up: 2.85, scale: 1.3 }), item('pk_sign_neon_10', WALL + 0.12, 5.2, 90, { back: true, up: 3.3 }), item('pk_sign_neon_11', WALL + 0.12, 2.6, 90, { back: true, up: 3.6 }), item('pk_sign_open', RACK + 0.1, 9.55, 90, { back: true, up: 2.35 }),
    item('pk_workbench', WALL + 0.62, 5.9, 90), item('pk_tool_wall', WALL, 5.9, 90, { back: true, up: 1.55 }),
    raw('pk_board_2', WALL + 0.62, top('pk_workbench') + 0.2, 5.2, { roll: 180, yaw: 70 }), item('pk_helmet_1', WALL + 0.55, 6.5, 40, { up: top('pk_workbench') }), item('pk_sport_helmet', WALL + 0.7, 7.1, 200, { up: top('pk_workbench') }),
    item('pk_spray_1', WALL + 0.4, 4.5, 0, { up: top('pk_workbench') }), item('pk_spray_2', WALL + 0.52, 4.65, 0, { up: top('pk_workbench') }),
    item('pk_table', -18.1, 9.6, 90), item('pk_chair', -19.1, 9.6, 90), item('pk_cash_register', -18.1, 10.2, 90, { up: top('pk_table') }), item('pk_helmet_2', -18.1, 9.5, 120, { up: top('pk_table') }), item('pk_helmet_3', -18.05, 9, 60, { up: top('pk_table') }),
    item('pk_bike_stand_1', -16.2, 11.6, 0), item('pk_scooter', -16.8, 11.6, 0), item('pk_e_scooter', -15.7, 11.55, 0), raw('pk_longboard_2', -16.25, 0.75, 11.75, { pitch: -72 }),
    item('pk_bench_seat_3', -15.9, 6.6, 90), raw('pk_board_4', -15.85, top('pk_bench_seat_3') + 0.0, 6.2, { yaw: 12 }), raw('pk_skateboard', -15.95, top('pk_bench_seat_3'), 7.3, { yaw: -20 }),
    item('pk_sign_skate', TOTEMS[1].x, TOTEMS[1].z + 0.26, 0, { up: 2.1, scale: 1.8 }), item('pk_cone_1', -14.2, 10.4, 0, { scale: 0.8 }), item('pk_cone_1', -14.2, 12.6, 0, { scale: 0.8 }), item('pk_barrier_fence', -13.55, 11.5, 90),
  ]), 0, 0, 0);
  part('skate lounge', mesh('skate_set_lounge', [
    item('pk_vending', WALL + 0.45, 3.3, 90), item('pk_vending_2', WALL + 0.55, 1.9, 90), item('pk_trash_bin', -20.4, -0.4, 90),
    item('pk_couch', -19.3, -1.9, 90), item('pk_couch', -17.6, -4.3, 20), item('pk_outdoor_sofa', -16.4, 1.9, 200), item('pk_table', -17.5, -1.6, 0, { scale: 0.8 }),
    item('pk_stereo', -17.5, -1.6, 30, { up: top('pk_table', 0.8) }), item('pk_cooler', -16.1, -3.3, 15), item('pk_cardboard', -15.3, -0.4, 30), item('pk_spray_1', -15.6, -0.9, 0), item('pk_spray_2', -15.2, -0.2, 0),
    raw('pk_board_1', -18.4, 0.02, -0.3, { yaw: 50 }), raw('pk_board_3', -16.7, 0.02, 0.6, { yaw: -30, roll: 180 }).map(it => ({ ...it, at: [it.at[0], 0.2, it.at[2]] })), item('pk_helmet_1', -19.3, -1.2, 0, { up: 0.52 }),
    item('pk_speakers_tall', -20.3, -2.6, 110, { scale: 0.9 }),
  ]), 0, 0, 0);
  part('skate first aid', mesh('skate_set_aid', [
    item('pk_stretcher', -16.6, -9.6, 25), item('pk_wheelchair', -18.3, -8.2, 130), item('pk_iv', -15.3, -10.9, 60), item('pk_medbox', -17.6, -11, 20), item('pk_medbox', -17.56, -10.96, 50, { up: 0.18 }),
    raw('pk_crutch', -17.1, 0.56, -9.3, { yaw: -65 }), raw('pk_crutch', -19.2, 0.14, -9.9, { yaw: 20 }), item('pk_helmet_3', -16.4, -8.9, 0, { up: 0.52 }), raw('pk_board_1', -15.4, 0.02, -8.2, { yaw: 100, roll: 180 }).map(it => ({ ...it, at: [it.at[0], 0.2, it.at[2]] })),
    item('pk_sign_medical', TOTEMS[0].x, TOTEMS[0].z + 0.26, 0, { up: 2.1, scale: 2 }), item('pk_bench_seat_1', -19.7, -11.6, 60), item('pk_cone_2', -14.4, -7.4, 0), item('pk_cone_2', -14.4, -11.8, 0),
    // the rules, on a stand of their own
    (() => { const x = -19.6, z = -6.2, w = RULES.wide * 0.8, h = RULES.high * 0.8, turn = 55 * Math.PI / 180, r = [Math.cos(turn), -Math.sin(turn)], f = [Math.sin(turn), Math.cos(turn)], at = (a, y, out = 0) => [x + r[0] * a + f[0] * out, y, z + r[1] * a + f[1] * out];
      return [{ prim: print([at(-w / 2, 0.5, 0.04), at(w / 2, 0.5, 0.04), at(w / 2, 0.5 + h, 0.04), at(-w / 2, 0.5 + h, 0.04)], [f[0], 0, f[1]], fills(RULES)), at: [0, 0, 0], ...painted(ART.rules, { name: 'skate_rules' }) },
        prim(new Solid().bar(at(-w / 2, 0.5 + h / 2), at(w / 2, 0.5 + h / 2), 0.05, h + 0.1).bar(at(-w / 2 + 0.2, 0), at(-w / 2 + 0.2, 0.5, -0.03), 0.07).bar(at(w / 2 - 0.2, 0), at(w / 2 - 0.2, 0.5, -0.03), 0.07), DARK)]; })(),
  ]), 0, 0, 0);
  // the store in the far corner: Synty's own wooden ramps and concrete blocks, waiting for the next rebuild
  part('skate store', mesh('skate_set_store', [
    item('pk_ramp_wood_3', -19.6, -18.9, 45), item('pk_ramp_wood_1', -16.2, -19.6, 0), item('pk_ramp_wood_2', -19.8, -15.3, 90), item('pk_ramp_box_1', -16.4, -16.2, 70), item('pk_ramp_stairs', -14.6, -15.2, 180, { up: 0.76 }),
    item('pk_ramp_rail_1', -17.6, -14.2, 80), item('pk_ramp_rail_2', -15.2, -17.9, 20), item('pk_barrier_2', -14.3, -20.6, 0), item('pk_barrier_3', -17.2, -21.2, 0), item('pk_cone_1', -18.1, -16.8, 0), item('pk_cone_1', -17.6, -17.3, 0),
    item('pk_speakers_tall', -12.2, -14.7, 25, { scale: 0.9 }), item('pk_speakers_tall', 12.2, -14.7, -25, { scale: 0.9 }),
  ]), 0, 0, 0);

  // ---- the far wing: Synty's bleachers and their crowd, a pose cut from each of its sheets ----
  {
    const rows = [[0.52, -1.1], [1.05, -2.05], [1.61, -3.12], [2.15, -4.22]], sheets = new Map(), S = 0.72;   // the model's own footboards: height, depth from its front
    const stand = (key, x, up, z, n) => {
      const a = catalog[key], cut = a?.parts.find(p => p.cut); if (!cut) return missing(key);
      // (Synty's sheets hold four poses, two by two, for a shader that steps through them: a quad here shows one)
      const p = readGlb(path.join(root, cut.glb))[0], uvs = Float32Array.from(p.uvs, (v, i) => v * 0.5 + (i % 2 ? (n >> 1) % 2 : n % 2) * 0.5);
      if (!sheets.has(cut.cut)) sheets.set(cut.cut, []);
      sheets.get(cut.cut).push({ prim: { positions: p.positions, normals: p.normals, uvs, indices: p.indices }, at: [x, up - a.min[1] * S, z], scale: S, uri: `textures/${cut.cut}.png`, twoSided: true, name: 'cut_' + cut.cut });
    };
    let n = 0;
    for (let k = 0; k < 5; k++) {
      const x = GRANDSTAND.x0 + k * 5, z = GRANDSTAND.z1 - 0.37;
      place('pk_bleachers', x, z, 0, { y: Y });
      rows.forEach(([up, deep], row) => { for (let at = 0.1 + ((k + row) % 3) * 0.15; at < 4.2; n++) { const group = (n * 7 + row) % 5 === 0, key = group ? `pk_crowd_group_${n % 4 + 1}` : `pk_crowd_single_${(n * 4 + row) % 9 + 1}`, wide = (catalog[key]?.max[0] ?? 1) * S; if (at + wide > 4.95) break; stand(key, x + at, up, z + deep, n * 3 + row); at += wide * (group ? 0.98 : 0.86); } });
    }
    let m = 0;
    for (const [cut, items] of sheets) part('skate crowd', mesh(`skate_set_crowd_${m++}`, items), 0, 0, 0, { shadows: false, material: material('cut_' + cut, { texture: `${KIT}/textures/${cut}.png`, color: [1, 1, 1, 1], roughness: 0.9, alphaTest: true, twoSided: true }) });
  }
  // bunting along the far deck's back and along the side wall, Synty's banners on the totems
  {
    const strung = ([x0, y0, z0], [x1, y1, z1]) => { const long = Math.hypot(x1 - x0, z1 - z0), count = Math.max(1, Math.round(long / 2.6)), yaw = Math.atan2(-(z1 - z0), x1 - x0) * 180 / Math.PI;
      return Array.from({ length: count }, (_, k) => { const t = k / count; return raw('pk_bunting', x0 + (x1 - x0) * t, y0 + (y1 - y0) * t - Math.sin((t + 0.5 / count) * Math.PI) * 0.35, z0 + (z1 - z0) * t, { yaw, scale: [long / count / 2.5, 1.5, 1] }); }); };
    part('skate bunting', mesh('skate_set_bunting', [
      strung([-12.8, 5.2, -14.1], [0, 5.6, -14.1]), strung([0, 5.6, -14.1], [12.8, 5.2, -14.1]), strung([TOTEMS[0].x, TOTEMS[0].high, TOTEMS[0].z], [TOTEMS[1].x, TOTEMS[1].high, TOTEMS[1].z]),
      TOTEMS.map((t, k) => [raw(`pk_banner_${3 + k * 2}`, t.x + 0.24, 4.2, t.z, { yaw: 90, scale: 1.3 }), raw(`pk_banner_${4 + k * 2}`, t.x, 4.2, t.z + 0.24, { yaw: 0, scale: 1.3 })]),
    ]), 0, 0, 0, { shadows: false });
  }

  // ---- the light ----
  for (const l of LAMPS) lamp(l.at[0], Y + l.at[1], l.at[2], l.tint, l.intensity, l.range, { shadows: !!l.shadows, radius: l.radius ?? 0.16, ...(l.dir ? { dir: l.dir, cone: l.cone } : {}), name: 'skate lamp' });
}
