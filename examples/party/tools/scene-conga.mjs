// scene-conga.mjs — storey 23, the conga: the building's ballroom, seen square (Code/Conga.gs is its rule: WIDE and
// DEEP are Conga.Wide and Conga.Deep). The dance floor is sunk: dark tiles a metre square in two near tones inside
// x -WIDE..WIDE and z -DEEP..DEEP, a brass rosette in its middle, and all round it a carpeted step STEP high whose
// inner lip, LIP wide, is a strip of warm light: the floor ends at the light. The play square is 2 m plates, a
// FloorPiece each. Nothing stands on the camera's side of the floor but the step. Behind the floor is the stage:
// Synty's deck on its frames with the DJ's booth, the monitors and the dancing cages, the speaker stacks beside it, a
// goalpost of truss over its front edge with the stage lights and the hung speakers, streamers and swags under the
// beam, and a curtain with the club's signs behind. Two mirror balls hang from
// the beam over the stage's front corners (BALL), sparks of light on their facets: the picture has no place over
// the floor's middle that neither a dancer nor the round's bar covers. On the
// left the bar runs along the floor: counter, taps, fridges, signs and bunting on its back wall, stools on the step.
// On the right, sofas and high tables along a railing over the drop. Bunches of balloons stand all round (CongaPiece
// sways them, and lets go of the ones whose floor breaks); CongaPiece turns the mirror balls, and drops them with the beam.
// The light: four white lamps 12.5 m over the floor, spread so its corners get as much as its middle, a fill from
// over the camera on what faces it; colour only off the floor (the stage, the bar, the sofas), each lamp's range
// ending short of the lip. Every lamp is under this storey's line in SyntyLights (below level + 13 m).
import path from 'node:path';
import { HALF, BACK, MID, WING_MID, SIDE, WING } from './scene-building.mjs';
import { mergeGlb, lathe, quad, star } from './merge-glb.mjs';

export const STOREY = 23, WIDE = 11, DEEP = 7.5;
export const STEP = 0.2, LIP = 0.1, PLATE = 2;
export const STAGE = { half: 7.5, front: -8.3, deep: 5, high: 0.95 }, GOAL = { x: 8.6, z: -8.75, top: 7.5 };
export const BALL = { x: 7.1, high: 2.95, z: -8.6, radius: 0.6 }, BAR = -14, PANEL = -16.45;
/** CongaPiece's kinds. */
const TURNS = 0, FLOATS = 1;

const casino = name => 'casino:SM_Prop_' + name;
export const assets = { cg_balloon_1: casino('Balloon_01'), cg_balloon_2: casino('Balloon_02'), cg_champagne: casino('Champagne_Bucket_01') };

const WHITE = [1, 0.97, 0.92], MAGENTA = [1, 0.18, 0.72], CYAN = [0.15, 0.85, 1], VIOLET = [0.55, 0.3, 1], ROSE = [1, 0.45, 0.6], CANDLE = [1, 0.8, 0.6];
const TONES = { tile_a: { color: [0.035, 0.035, 0.042], roughness: 0.5, name: 'conga_tile_a' }, tile_b: { color: [0.06, 0.058, 0.068], roughness: 0.55, name: 'conga_tile_b' } };
const CARPET = { color: [0.085, 0.028, 0.05], roughness: 0.95, name: 'conga_carpet' }, GLOW = { color: [1, 0.9, 0.75], emissive: [1.8, 1.55, 1.15], roughness: 1, name: 'conga_lip' };
const UNDER = { color: [0.04, 0.04, 0.05], roughness: 0.9, name: 'conga_under' }, SKIRT = { color: [0.02, 0.02, 0.025], roughness: 0.9, name: 'conga_skirt' };
const BRASS = { color: [0.2, 0.15, 0.07], roughness: 0.45, name: 'conga_brass' }, INLAY = { color: [0.075, 0.066, 0.05], roughness: 0.5, name: 'conga_inlay' }, INLAY_DARK = { color: [0.028, 0.027, 0.03], roughness: 0.5, name: 'conga_inlay_dark' };
const STEEL = { color: [0.1, 0.1, 0.11], roughness: 0.5, metallic: 0.6, name: 'conga_steel' };
const PAPER = [
  { color: [0.9, 0.9, 0.86], emissive: [0.12, 0.12, 0.11], roughness: 0.7, twoSided: true, name: 'conga_paper_white' },
  { color: [0.85, 0.62, 0.2], roughness: 0.35, metallic: 0.6, twoSided: true, name: 'conga_paper_gold' },
  { color: [0.75, 0.77, 0.8], roughness: 0.3, metallic: 0.7, twoSided: true, name: 'conga_paper_silver' },
];

const rad = deg => deg * Math.PI / 180;
/** What the play square is at (x, z): a tile of the dance floor, the lip of light round it, or the step's carpet. */
function look(x, z) {
  const ax = Math.abs(x), az = Math.abs(z);
  if (ax < WIDE && az < DEEP) return (Math.floor(x + WIDE + 1e-6) + Math.floor(z + DEEP + 1e-6)) % 2 ? 'tile_a' : 'tile_b';
  return ax < WIDE + LIP && az < DEEP + LIP ? 'lip' : 'carpet';
}
const span = (from, to, by) => Array.from({ length: Math.round((to - from) / by) + 1 }, (_, k) => from + k * by);
const EDGES_X = [...span(-WIDE, WIDE, 1), -WIDE - LIP, WIDE + LIP], EDGES_Z = [...span(-DEEP, DEEP, 1), -DEEP - LIP, DEEP + LIP];
const cuts = (edges, from, to) => [from, ...[...new Set(edges.map(v => +v.toFixed(3)))].filter(v => v > from + 1e-6 && v < to - 1e-6).sort((a, b) => a - b), to];
const flat = (corners, toward) => quad(corners, corners.map(() => [0, 0]), toward);

/** A band between two rows of points, for mergeGlb's `prim`. */
function strip(a, b) {
  const s = { positions: [], normals: [], uvs: [], indices: [] };
  for (let k = 0; k < a.length; k++) {
    const i = Math.min(k, a.length - 2), e = a[i + 1].map((v, c) => v - a[i][c]), f = b[k].map((v, c) => v - a[k][c]);
    const n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]], long = Math.hypot(...n) || 1;
    s.positions.push(...a[k], ...b[k]); s.normals.push(...n.map(v => v / long), ...n.map(v => v / long)); s.uvs.push(0, 0, 0, 0);
    if (k + 1 < a.length) s.indices.push(2 * k, 2 * k + 1, 2 * k + 3, 2 * k, 2 * k + 3, 2 * k + 2);
  }
  return s;
}
/** A paper swag `wide` tall from a to b, hanging `sag` metres in its middle. */
function swag(a, b, sag, wide, parts = 14) {
  const top = Array.from({ length: parts + 1 }, (_, k) => { const t = k / parts; return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - 4 * sag * t * (1 - t), a[2] + (b[2] - a[2]) * t]; });
  return strip(top, top.map(p => [p[0], p[1] - wide, p[2]]));
}
/** A streamer hanging `long` metres from a point, `wide` across, turning `twists` times on the way down. */
function tail(at, long, wide, twists, parts = 16) {
  const row = side => Array.from({ length: parts + 1 }, (_, k) => { const t = k / parts, a = t * twists * Math.PI * 2 + at[0] * 3; return [at[0] + side * Math.cos(a) * wide / 2, at[1] - t * long, at[2] + side * Math.sin(a) * wide / 2]; });
  return strip(row(1), row(-1));
}

export default function ({ scene, add, place, box, lamp, material, level, catalog, quat, root, KIT }) {
  const Y = level(STOREY);
  const mesh = (name, items) => { const file = `${KIT}/${name}.glb`; mergeGlb(path.join(root, file), name, items.filter(Boolean)); scene.meshes.push({ name, gltf: file }); return name; };
  const falls = () => [{ type: 'FloorPiece', Storey: STOREY }];
  const onSquare = (x, z) => x > -HALF && z > -HALF;
  const extent = (key, axis) => catalog[key] ? catalog[key].max[axis] - catalog[key].min[axis] : 0;
  const sized = (key, high) => high / Math.max(extent(key, 1), 0.01);
  const origin = (key, cx, cz, yaw, o) => {
    const a = catalog[key], s = Array.isArray(o.scale) ? o.scale : [o.scale ?? 1, o.scale ?? 1, o.scale ?? 1], turn = rad(yaw);
    const mx = (a.min[0] + a.max[0]) / 2 * s[0], mz = (o.back ? a.min[2] : (a.min[2] + a.max[2]) / 2) * s[2];
    return [cx - (mx * Math.cos(turn) + mz * Math.sin(turn)), (o.up ?? 0) - a.min[1] * s[1], cz - (-mx * Math.sin(turn) + mz * Math.cos(turn))];
  };
  /** A model by its bounds: (cx, cz) is the middle of its footprint (o.back: of its back face), o.up its foot over the step. What stands on the play square goes with the floor. */
  const put = (key, cx, cz, yaw = 0, o = {}) => { if (!catalog[key]) return place(key, 0, 0); const [x, y, z] = origin(key, cx, cz, yaw, o); return place(key, x, z, yaw, { ...(onSquare(cx, cz) ? { components: falls() } : {}), ...o, y: Y + STEP + y }); };
  /** A model by its own origin, `up` over the step. */
  const set = (key, x, up, z, yaw = 0, o = {}) => place(key, x, z, yaw, { ...(onSquare(x, z) ? { components: falls() } : {}), ...o, y: Y + STEP + up });
  /** The same two, as items of a merged mesh whose own origin is (bx, bz) on the step's foot. */
  const glb = key => path.join(root, catalog[key].parts[0].glb);
  const fit = (key, cx, up, cz, yaw = 0, o = {}, bx = 0, bz = 0) => { if (!catalog[key]) return null; const [x, y, z] = origin(key, cx, cz, yaw, { ...o, up }); return { glb: glb(key), at: [x - bx, y + STEP, z - bz], yaw, ...(o.scale ? { scale: o.scale } : {}), ...(o.pitch ? { pitch: o.pitch } : {}) }; };
  const raw = (key, x, up, z, yaw = 0, o = {}, bx = 0, bz = 0) => catalog[key] ? { glb: glb(key), at: [x - bx, up + STEP, z - bz], yaw, ...o } : null;
  const part = (name, meshName, x, z, o = {}) => add({ name, mesh: meshName, position: [+x.toFixed(4), Y, +z.toFixed(4)], rotation: quat(0), scale: [1, 1, 1], castShadows: o.shadows ?? true, components: o.components ?? falls() });

  material('conga_carpet', { color: [...CARPET.color, 1], roughness: CARPET.roughness });

  // ---- the play square: a plate every PLATE metres; the dance floor's tiles, the lip of light, the carpeted step ----
  const plates = new Map();
  for (let j = 0; j < HALF * 2 / PLATE; j++) for (let i = 0; i < HALF * 2 / PLATE; i++) {
    const x0 = -HALF + i * PLATE, z0 = -HALF + j * PLATE, cx = x0 + PLATE / 2, cz = z0 + PLATE / 2;
    const danced = x0 < WIDE + LIP && x0 + PLATE > -WIDE - LIP && z0 < DEEP + LIP && z0 + PLATE > -DEEP - LIP;
    const xs = danced ? cuts(EDGES_X, x0, x0 + PLATE) : [x0, x0 + PLATE], zs = danced ? cuts(EDGES_Z, z0, z0 + PLATE) : [z0, z0 + PLATE];
    const items = [{ box: [PLATE, 0.3, PLATE], at: [0, -0.155, 0], ...UNDER }];
    let print = '';
    for (let b = 0; b + 1 < zs.length; b++) for (let a = 0; a + 1 < xs.length; a++) {
      const [xa, xb, za, zb] = [xs[a], xs[a + 1], zs[b], zs[b + 1]], what = look((xa + xb) / 2, (za + zb) / 2);
      print += `${what}:${[xa - cx, xb - cx, za - cz, zb - cz].map(v => v.toFixed(3))};`;
      if (TONES[what]) items.push({ prim: flat([[xa - cx, 0, za - cz], [xb - cx, 0, za - cz], [xb - cx, 0, zb - cz], [xa - cx, 0, zb - cz]], [0, 1, 0]), at: [0, 0, 0], ...TONES[what] });
      else items.push({ box: [xb - xa, STEP, zb - za], at: [(xa + xb) / 2 - cx, STEP / 2, (za + zb) / 2 - cz], ...(what === 'lip' ? GLOW : CARPET) });
    }
    if (!plates.has(print)) plates.set(print, mesh('conga_set_plate_' + plates.size, items));
    part('conga floor', plates.get(print), cx, cz, { shadows: false });
  }
  const rosette = star(8, 2.6, 1.05, Math.PI / 8);
  part('conga rosette', mesh('conga_set_rosette', [
    { prim: lathe([[3.1, 0.01], [3.02, 0.01]], 72), at: [0, 0, 0], ...BRASS }, { prim: lathe([[0.42, 0.011], [0, 0.011]], 32), at: [0, 0, 0], ...BRASS },
    ...rosette.map((p, k) => { const q = rosette[(k + 1) % rosette.length]; return { prim: flat([[0, 0.01, 0], [p[0], 0.01, p[1]], [q[0], 0.01, q[1]]], [0, 1, 0]), at: [0, 0, 0], ...(k % 2 ? INLAY : INLAY_DARK) }; }),
  ]), 0, 0, { shadows: false });

  // ---- the wings: the step's carpet runs on over them ----
  box('conga wing', [WING_MID, Y + STEP / 2, MID], [WING, STEP, SIDE], 'conga_carpet', { shadows: false });
  box('conga wing', [0, Y + STEP / 2, WING_MID], [HALF * 2, STEP, WING], 'conga_carpet', { shadows: false });

  // ---- the light: four lamps over the floor, a fill from over the camera, a rake from the bar's side ----
  for (const [x, z] of [[-7.5, -5], [7.5, -5], [-7.5, 5], [7.5, 5]]) lamp(x, Y + 12.5, z, WHITE, 0.62, 30, { dir: [0, -1, 0], cone: 0.3, radius: 0.5 });
  lamp(0, Y + 11.5, 17, WHITE, 1.1, 42, { dir: [0, -0.56, -0.83], cone: 0.62, radius: 0.35, shadows: false });
  lamp(BACK + 1.2, Y + 9.5, 2, WHITE, 0.25, 38, { dir: [0.86, -0.5, -0.1], cone: 0.7, radius: 0.35, shadows: false });

  // ---- the stage: Synty's deck on its frames, a column of it to a piece; the booth, the monitors, the cages ----
  const H = STAGE.high, back = STAGE.front - STAGE.deep;
  if (catalog.stage_floor && catalog.stage_frame) {
    const column = mesh('conga_set_stage', [
      { glb: glb('stage_floor'), at: [0, STEP + H, 0] }, { glb: glb('stage_floor'), at: [0, STEP + H, 2.5] }, { glb: glb('stage_frame'), at: [0, STEP - 0.08, STAGE.deep - 0.1] },
      { box: [2.5, H - 0.1, 0.06], at: [1.25, STEP + (H - 0.1) / 2, STAGE.deep - 0.28], ...SKIRT },
    ]);
    for (let i = 0; i < STAGE.half * 2 / 2.5; i++) part('conga stage', column, -STAGE.half + i * 2.5, back);
    const end = mesh('conga_set_stage_end', [0, 1].flatMap(k => [{ glb: glb('stage_frame'), at: [0, STEP - 0.08, 2.5 + k * 2.5], yaw: 90 }, { box: [0.06, H - 0.1, 2.5], at: [0, STEP + (H - 0.1) / 2, 1.25 + k * 2.5], ...SKIRT }]));
    for (const s of [-1, 1]) part('conga stage end', end, s * (STAGE.half - 0.12), back);
  } else console.log('build: the stage is not converted, the conga has none');
  const BOOTH = -10.4;
  set('dj_booth', 0, H, BOOTH, 0, { scale: 1.25 });
  for (const s of [-1, 1]) set('turntable', s * 0.85, H + 1.27, BOOTH - 0.05, 0, { scale: 1.2 });
  set('dj_deck', 0, H + 1.27, BOOTH - 0.05, 90, { scale: 1.2 }); set('laptop_stand', 1.9, H, BOOTH - 0.6, -20); put('bt_mic_stand', -2.3, -9.5, 0, { up: H });
  for (const s of [-1, 1]) {
    set('speaker', s * 3.5, H, -9.1, s * -20, { scale: 1.3 }); set('smoke_machine', s * 5.3, H + 0.55, -8.9, 0);
    put('bt_laser', s * 6.6, -8.9, 0, { up: H }); put('bt_cage', s * 5.9, -11.6, 0, { up: H });
    set('speaker_large', s * 9.2, 0, -9.3, s * -12, { scale: 1.9 }); set('speaker_large', s * 9.2, 2.77, -9.3, s * -12, { scale: 1.9 }); set('speaker_large', s * 10.5, 0, -9, s * -22, { scale: 1.9 });
  }

  // ---- the goalpost over the stage's front edge: two towers, the beam with the stage lights and the hung speakers, the paper under it ----
  if (catalog.gantry) {
    const tower = mesh('conga_set_tower', [...[0, 1, 2].map(n => ({ glb: glb('gantry'), at: [0, STEP + n * 2.5, 0], pitch: -90 })), raw('gantry_end', 0, GOAL.top + 0.3, 0)]);
    for (const s of [-1, 1]) part('conga tower', tower, s * GOAL.x, GOAL.z);
    const LONG = (GOAL.x * 2 - 0.6) / 7;
    part('conga beam', mesh('conga_set_beam', [
      ...Array.from({ length: 7 }, (_, n) => ({ glb: glb('gantry'), at: [-GOAL.x + 0.3 + n * LONG, STEP + GOAL.top + 0.3, 0], yaw: 90, scale: [1, 1, LONG / 2.5] })),
      ...[-6, -3.6, -1.2, 1.2, 3.6, 6].map((x, n) => raw(n % 2 ? 'stage_spot_a' : 'stage_light_b', x, GOAL.top, 0, n % 2 ? 180 : 0)),
      ...[-1, 1].map(s => raw('speaker_hung', s * 7.5, GOAL.top + 0.2, 0, 0, { scale: 1.1 })),
      ...[-1, 1].map(s => ({ box: [0.05, GOAL.top + STEP - BALL.high - BALL.radius, 0.05], at: [s * BALL.x, (GOAL.top + STEP + BALL.high + BALL.radius) / 2, BALL.z - GOAL.z], ...STEEL })),
    ]), 0, GOAL.z, { shadows: false });
    const under = GOAL.top + STEP - 0.05, hung = [];
    for (let n = 0; n < 6; n++) { const a = -GOAL.x + 0.5 + n * (GOAL.x * 2 - 1) / 6, b = a + (GOAL.x * 2 - 1) / 6; hung.push({ prim: swag([a, under, 0.32], [b, under, 0.32], 0.9, 0.16), at: [0, 0, 0], ...PAPER[n % 3] }, { prim: swag([a, under, -0.32], [b, under, -0.32], 0.55, 0.12), at: [0, 0, 0], ...PAPER[(n + 1) % 3] }); }
    for (let n = 0; n < 22; n++) { const x = -GOAL.x + 0.7 + n * (GOAL.x * 2 - 1.4) / 21; hung.push({ prim: tail([x, under, n % 2 ? 0.2 : -0.2], 1.1 + (n * 7 % 5) * 0.28, 0.09, 2.5 + n % 3), at: [0, 0, 0], ...PAPER[(n * 2 + 1) % 3] }); }
    part('conga streamers', mesh('conga_set_streamers', hung), 0, GOAL.z, { shadows: false });
  }

  // ---- behind the stage, on the wing: the curtain and the club's signs; the mirror balls under the beam ----
  const CURTAIN = -13.3, DRAPE = 1.5;
  add({ name: 'conga backdrop', mesh: mesh('conga_set_backdrop', [
    ...Array.from({ length: 8 }, (_, n) => raw('bt_curtain_closed', -10 + n * 2.5, 0, CURTAIN - 0.3, 0, { scale: [1, DRAPE, 1] })),
    raw('sign_moon', 0, 3.3, CURTAIN + 0.05, 0, { scale: 1.8 }), raw('sign_club', 0, 1.75, CURTAIN + 0.05, 0, { scale: 1.5 }),
    raw('neon_a', -4.6, 3.2, CURTAIN + 0.05, 0, { scale: 1.8 }), raw('neon_d', 4.6, 3.2, CURTAIN + 0.05, 0, { scale: 2 }), raw('neon_f', -7.6, 2.6, CURTAIN + 0.05, 0, { scale: 1.6 }), raw('neon_g', 7.6, 2.6, CURTAIN + 0.05, 0, { scale: 1.6 }),
  ]), position: [0, Y, 0], rotation: quat(0), scale: [1, 1, 1], castShadows: false });
  if (catalog.disco_ball) {
    const R = 0.34, glints = [];
    for (let n = 0; n < 56; n++) {
      const up = 1 - 2 * (n + 0.5) / 56, round = Math.sqrt(1 - up * up), a = n * 2.39996, N = [Math.cos(a) * round, up, Math.sin(a) * round], U = [-Math.sin(a), 0, Math.cos(a)], V = [N[1] * U[2] - N[2] * U[1], N[2] * U[0] - N[0] * U[2], N[0] * U[1] - N[1] * U[0]], h = 0.02 + (n * 7 % 3) * 0.006;
      const corner = (i, j) => N.map((c, k) => c * (R + 0.004) + U[k] * h * i + V[k] * h * j);
      glints.push({ prim: flat([corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)], N), at: [0, 0, 0], color: [1, 1, 1], emissive: n % 3 ? [5, 5, 5.6] : [6, 5, 3.6], roughness: 1, name: n % 3 ? 'conga_glint' : 'conga_glint_warm' });
    }
    const ball = mesh('conga_set_ball', [{ glb: glb('disco_ball'), at: [0, 0, 0] }, ...glints]);
    for (const s of [-1, 1]) {
      add({ name: 'conga mirror ball', mesh: ball, position: [s * BALL.x, Y + BALL.high, BALL.z], rotation: quat(s * 40), scale: [BALL.radius / R, BALL.radius / R, BALL.radius / R], castShadows: false, components: [{ type: 'CongaPiece', Kind: TURNS, Which: s < 0 ? 0 : 1 }] });
      lamp(s * 5.2, Y + GOAL.top + STEP - 0.4, GOAL.z + 0.3, s < 0 ? [1, 0.95, 0.85] : [0.85, 0.92, 1], 5, 6, { dir: [s * (BALL.x - 5.2), BALL.high - (GOAL.top + STEP - 0.4), BALL.z - GOAL.z - 0.3], cone: 0.97, radius: 0.2, shadows: false });
    }
  }
  lamp(-4, Y + STEP + H + 2.6, -11.2, MAGENTA, 2, 4.6, { shadows: false }); lamp(4, Y + STEP + H + 2.6, -11.2, CYAN, 1.7, 4.6, { shadows: false }); lamp(0, Y + STEP + H + 3.2, -12.4, VIOLET, 2, 5, { shadows: false });
  for (const s of [-1, 1]) lamp(s * 9.8, Y + 3.4, -10.6, s < 0 ? CYAN : MAGENTA, 1.4, 3.8, { shadows: false });

  // ---- the bar along the floor's left side, on the wing: the counter and what stands on it, the fridges, the back wall with its signs and bunting ----
  const TOP = 1.06, COUNTER = BAR + 0.4, LENGTHS = [6, 3.5, 1, -1.5, -4];
  add({ name: 'conga bar', mesh: mesh('conga_set_bar', [
    ...LENGTHS.map(z => raw('bar', BAR, 0, z, 90)),
    raw('bar_taps', COUNTER, TOP, -1, 90), raw('martini_pyramid', COUNTER, TOP, 2.2, 90), raw('ice_bucket', COUNTER, TOP, -3.4, 0), fit('cg_champagne', COUNTER, TOP, 4.7, 30),
    raw('bottle_a', COUNTER - 0.1, TOP, 0.9, 0), raw('bottle_b', COUNTER + 0.05, TOP, 0.6, 0), raw('bottle_a', COUNTER - 0.05, TOP, -5.3, 0), raw('bt_bottle_3', COUNTER, TOP, 3.4, 0), raw('bt_bottle_6', COUNTER + 0.1, TOP, 3.1, 0),
    ...[5.4, 4.1, 1.5, -0.2, -2.4, -4.4, -5.9].map((z, n) => fit(n % 2 ? 'cu_glass' : 'cu_glass_2', COUNTER + 0.18, TOP, z, n * 70)),
    ...[5, 2.5, -2.5].map(z => raw('drinks_fridge', PANEL + 0.2, 0, z, 90)), fit('drinks_shelves', PANEL + 0.75, 0, -0.9, 90), fit('drinks_shelves', PANEL + 0.75, 0, -5.9, 90),
    ...[[-15.6, -7.4], [-14.9, -7.7], [-15.3, -8.3], [-14.6, -8.5]].map(([x, z], n) => raw(n % 2 ? 'keg_b' : 'keg', x, 0, z, n * 40)), raw('keg', -15.25, 0.83, -7.85, 0), raw('box_stack', -16, 0, -7.9, 10),
    { box: [0.25, 3.3, 13], at: [PANEL - 0.125, STEP + 1.65, -0.25], color: [0.035, 0.03, 0.045], roughness: 0.8, name: 'conga_panel' },
    raw('sign_tiki', PANEL + 0.02, 2.35, 3.6, 90, { scale: 1.4 }), raw('sign_flamingo', PANEL + 0.02, 2.3, -0.4, 90, { scale: 1.15 }), raw('sign_cola', PANEL + 0.02, 2.35, -4.4, 90, { scale: 1.05 }),
    ...Array.from({ length: 15 }, (_, n) => raw(n % 2 ? 'st_triangle_flag_b' : 'st_triangle_flag', PANEL + 0.06, 3.02, 5.7 - n * 0.85, 90)),
  ]), position: [0, Y, 0], rotation: quat(0), scale: [1, 1, 1] });
  [5.2, 3.8, 2.4, 1, -0.4, -1.8, -3.2, -4.6, -6].forEach((z, n) => put(n % 2 ? 'stool_b' : 'stool', -12.5, z, n * 50));
  for (const z of [4.6, 0, -4.6]) lamp(BAR - 0.8, Y + 2.7, z, ROSE, 1.4, 4.4, { shadows: false });
  lamp(PANEL + 1, Y + 1.5, 0.5, CYAN, 1, 3.6, { shadows: false });

  // ---- the right side: a railing over the drop, sofas with their backs to it, high tables with the champagne ----
  for (let n = 0; n < 10; n++) set('railing', HALF - 0.1, -0.07, HALF - n * 2.5, 90);
  for (const z of [-6.2, -3.7, 0.9, 3.4]) set('sofa_straight', HALF - 0.25, 0, z, 270);
  for (const z of [-0.15, 6.7]) {
    put('table_a', 12.15, z, 0); const high = extent('table_a', 1);
    put('cg_champagne', 12.15, z, 40, { up: high }); put('cu_glass_2', 11.9, z + 0.3, 0, { up: high }); put('cu_glass', 12.4, z - 0.25, 120, { up: high });
  }
  for (const z of [-3.7, 3.4]) lamp(12.6, Y + 2.4, z, CANDLE, 0.8, 2.6, { shadows: false });

  // ---- the balloons: bunches all round the floor, each on its own string; those on the play square let go when it breaks ----
  const BUNCHES = [[12.5, -0.9, 0], [12.25, 7.5, 0], [11.9, -7.4, 0], [-12.2, 6.6, 0], [-12.1, -7.2, 0], [-11.6, -10.7, 0], [11.7, -10.9, 0], [-13.6, 6.9, 0], [-14.2, -9.6, 0]];
  const KINDS = ['cg_balloon_1', 'cg_balloon_2', 'cr_balloon_heart', 'st_balloon_shapes'].filter(key => catalog[key]);
  if (!catalog.cg_balloon_1) console.log('build: cg_balloon_1 and cg_balloon_2 are not converted (run build.mjs without --scene-only): the bunches are hearts and shapes only');
  // Synty's plain balloons have no string: each is baked on one, STRUNG tall in all, its foot the mesh's origin
  const STRUNG = 2.5, BLOWN = 1.5, strung = {};
  for (const key of ['cg_balloon_1', 'cg_balloon_2']) if (catalog[key]) {
    const body = extent(key, 1) * BLOWN;
    strung[key] = mesh('conga_set_' + key.slice(3), [{ glb: glb(key), at: [0, STRUNG - body - catalog[key].min[1] * BLOWN, 0], scale: BLOWN }, { box: [0.014, STRUNG - body + 0.03, 0.014], at: [0, (STRUNG - body + 0.03) / 2, 0], color: [0.82, 0.82, 0.8], roughness: 0.8, name: 'conga_string' }]);
  }
  BUNCHES.forEach(([x, z, up], n) => [0, 1, 2].forEach(m => {
    const key = KINDS[(n + m) % KINDS.length], a = (n * 2.4 + m * 2.1), high = 2.5 + ((n * 5 + m * 3) % 4) * 0.28, yaw = n * 47 + m * 120;
    const at = [x + Math.cos(a) * 0.22, z + Math.sin(a) * 0.22], components = [{ type: 'CongaPiece', Kind: FLOATS, Which: n * 3 + m, Holds: !onSquare(x, z) }];
    if (strung[key]) add({ name: 'conga balloon', mesh: strung[key], position: [+at[0].toFixed(3), Y + STEP + up, +at[1].toFixed(3)], rotation: quat(yaw), scale: [high / STRUNG, high / STRUNG, high / STRUNG], castShadows: false, components });
    else put(key, at[0], at[1], yaw, { up, scale: sized(key, high), shadows: false, components });
  }));
}
