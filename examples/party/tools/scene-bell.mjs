// scene-bell.mjs — storey 18, the bell: the top of a bell tower (Code/Bell.gs is its rule: RADIUS, RING_WIDE, RINGS
// and LEAST are Bell.Radius, Bell.RingWide, Bell.Rings and Bell.RadiusLeast). The floor is a disc of radial boards
// over the tower's shaft: RINGS rings of planks a RING_WIDE wide, ring 0 the outermost, in two tones turn about, each
// cut into arcs (PARTS) that are a BellPiece each, about a middle disc that never drops. Under it the shaft is a real
// drop: the middle stands on a post, eight bays of timber (a beam out from the post, a ring beam, a post down, braces)
// carry the rings and stand on the tower's round wall of stone: a drum far below on the camera's side, up to just
// under the floor on the far side, where it hides the street's shop fronts; a dim glow lies deep in it. The bell hangs
// over the middle from a beam across the storey, its lip LIP up, high enough that from the game's camera it lies
// beyond the floor's far edge; BellPiece swings it and its clapper about the pin they hang on. Its ropes come down on
// a landing in the far corner. Nothing else stands or hangs over the floor: its lamps have no fitting, 12.5 m up. The
// wings are the belfry: stone, louvres, lanterns on chains, barrels and ropes. Every seat has a ball (BALL is
// Bell.Ball, COLOURS Party.Colour): an open cage of hoops in its colour, which BellPiece puts round it and rolls.
import path from 'node:path';
import { HALF, BACK, MID, WING_MID, SIDE, WING } from './scene-building.mjs';
import { mergeGlb, lathe, extrude, kitFile } from './merge-glb.mjs';

export const STOREY = 18, RADIUS = 10, RING_WIDE = 1, RINGS = 8, LEAST = 2;
/** How many arcs ring n is cut into. */
export const PARTS = [16, 16, 16, 16, 12, 12, 8, 8];
/** The bell: how many times the model's size, the pin it hangs on over the floor, and its lip. */
export const BALL = 1, COLOURS = [[1, 0.26, 0.21], [0.13, 0.59, 0.95], [1, 0.76, 0.03], [0.3, 0.82, 0.35], [0.91, 0.25, 0.76], [1, 0.5, 0.1], [0.2, 0.9, 0.86], [0.62, 0.4, 1]];
export const BELL_SCALE = 1.7, PIN = 13.05, LIP = PIN - 1 * BELL_SCALE;

export const packs = ({ downloads }) => ({
  realm: { dir: path.join(downloads, 'POLYGON_Pirate_Realm_SourceFiles_v2'), fbx: 'FBX', lists: ['MaterialList_PolygonPirateRealm.txt'], prefix: 'realm_' },
});
const realm = name => 'realm:SM_' + name;
export const assets = {
  bl_bell_shell: [realm('Prop_Bell_01'), { keep: 'Shell' }], bl_bell_clapper: [realm('Prop_Bell_01'), { keep: 'Clapper' }], bl_bell_b: realm('Prop_Bell_02'),
  bl_lantern_1: [realm('Prop_Lantern_01'), { glow: [4, 4, 4] }], bl_lantern_2: [realm('Prop_Lantern_02'), { glow: [4, 4, 4] }], bl_lantern_3: [realm('Prop_Lantern_03'), { glow: [4, 4, 4] }],
  bl_ropes_1: realm('Prop_Ropes_01'), bl_ropes_2: realm('Prop_Ropes_02'), bl_ropes_3: realm('Prop_Ropes_03'), bl_ropes_4: realm('Prop_Ropes_04'), bl_ropes_5: realm('Prop_Ropes_05'), bl_ropes_6: realm('Prop_Ropes_06'),
  bl_barrel_1: realm('Prop_Barrel_01'), bl_barrel_2: realm('Prop_Barrel_02'), bl_barrel_3: realm('Prop_Barrel_03'),
  bl_crate_1: realm('Prop_Crate_01'), bl_crate_2: realm('Prop_Crate_02'), bl_crate_3: realm('Prop_Crate_03'),
  bl_sack_1: realm('Prop_Sack_01'), bl_sack_2: realm('Prop_Sack_02'), bl_sack_3: realm('Prop_Sack_03'),
  bl_ladder: realm('Prop_Ladder_01'), bl_torch: [realm('Prop_Wall_Torch_01'), { glow: [4, 4, 4] }],
  bl_chain: realm('Prop_Chain_01a'), bl_bucket: realm('Prop_Bucket_01'), bl_hook: realm('Prop_Wall_Hook_01'),
};

const WARM = [1, 0.9, 0.72], FLAME = [1, 0.62, 0.26], EMBER = [1, 0.5, 0.18];
const PLANKS = 'textures/realm_ship_planks_01.png', SHACK = 'textures/realm_wood_shack_01.png', MOSS = 'textures/realm_stone_wall_moss_01.png';
const TONES = [
  { uri: PLANKS, color: [1, 0.86, 0.66], roughness: 0.8, name: 'bell_board_light', rows: [0, 2, 4, 8, 3, 7] },
  { uri: PLANKS, color: [0.56, 0.42, 0.31], roughness: 0.8, name: 'bell_board_deep', rows: [1, 5, 6, 9, 3] },
];
const JOIST = { color: [0.1, 0.07, 0.05], roughness: 0.9, name: 'bell_joist' };
const TIMBER = { uri: SHACK, tile: 0.5, color: [0.6, 0.46, 0.34], roughness: 0.85, name: 'bell_timber' };
const STONE = { uri: MOSS, tile: 0.3, color: [0.6, 0.57, 0.55], roughness: 0.95, name: 'bell_stone' };
const IRON = { color: [0.06, 0.055, 0.05], roughness: 0.95, name: 'bell_iron' };
const ROPE = { color: [0.62, 0.5, 0.32], roughness: 1, name: 'bell_rope' }, SALLY_RED = { color: [0.7, 0.1, 0.08], roughness: 1, name: 'bell_sally_red' }, SALLY_WHITE = { color: [0.88, 0.85, 0.78], roughness: 1, name: 'bell_sally_white' };
const NIGHT = { color: [0.02, 0.03, 0.06], roughness: 1, emissive: [0.035, 0.06, 0.15], name: 'bell_night' };

const chance = (a, b) => { const v = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453; return v - Math.floor(v); };
const rad = deg => deg * Math.PI / 180;
/** Where a point `far` metres out at `deg` degrees is, for an entity turned `deg` about the middle. */
const round = (far, deg) => [far * Math.cos(rad(deg)), -far * Math.sin(rad(deg))];

/** A hoop round the y axis whose outside is `outer` metres from it, of a tube `thick` metres in radius, `high` up the axis. */
function hoop(outer, thick, high = 0, around = 48, sides = 6) {
  const positions = [], normals = [], uvs = [], indices = [], middle = outer - thick;
  for (let i = 0; i <= around; i++) for (let j = 0; j <= sides; j++) {
    const u = i / around * Math.PI * 2, v = j / sides * Math.PI * 2, out = Math.cos(v), up = Math.sin(v);
    positions.push((middle + thick * out) * Math.cos(u), high + thick * up, (middle + thick * out) * Math.sin(u));
    normals.push(out * Math.cos(u), up, out * Math.sin(u)); uvs.push(i / around, j / sides);
  }
  for (let i = 0; i < around; i++) for (let j = 0; j < sides; j++) { const q = i * (sides + 1) + j; indices.push(q, q + 1, q + sides + 2, q, q + sides + 2, q + sides + 1); }
  return { positions, normals, uvs, indices };
}

/**
 * An arc of radial boards from `inner` to `outer` metres, `arc` radians wide, about the point `about` metres out on
 * its middle line: each board its own slab with a row of the planks' picture on top, on a dark underside.
 */
function boards(inner, outer, arc, about, tone, seed) {
  const mid = (inner + outer) / 2, count = Math.max(2, Math.round(arc * mid / 0.5)), gap = 0.022 / mid, edge = 0.012;
  const at = (r, turn) => [r * Math.cos(turn) - about, r * Math.sin(turn)];
  const sweep = (r, from, to, steps) => Array.from({ length: steps + 1 }, (_, k) => at(r, from + (to - from) * k / steps));
  const steps = Math.max(2, Math.ceil(arc / rad(6)));
  const items = [{ prim: extrude([...sweep(outer - edge, -arc / 2, arc / 2, steps), ...sweep(inner + edge, arc / 2, -arc / 2, steps)], -0.2, -0.05, { bottom: true }), at: [0, 0, 0], ...JOIST }];
  for (let j = 0; j < count; j++) {
    const from = -arc / 2 + arc * j / count + gap / 2, to = -arc / 2 + arc * (j + 1) / count - gap / 2;
    const row = tone.rows[Math.floor(chance(seed, j) * tone.rows.length)], along = chance(seed + 7, j) * 0.6;
    const uv = (x, z) => { const r = Math.hypot(x + about, z), turn = Math.atan2(z, x + about); return [along + (r - inner) * 0.3, (row + 0.16 + 0.68 * (turn - from) / (to - from)) / 10]; };
    items.push({ prim: extrude([...sweep(outer - edge, from, to, 2), ...sweep(inner + edge, to, from, 2)], -0.06, 0, { uv }), at: [0, 0, 0], uri: tone.uri, color: tone.color, roughness: tone.roughness, name: tone.name });
  }
  return items;
}

export default function ({ scene, add, place, box, sheet, lamp, glow, material, texture, level, catalog, quat, root, KIT }) {
  const Y = level(STOREY);
  const mesh = (name, items) => { const file = `${KIT}/${name}.glb`; mergeGlb(path.join(root, file), name, items); scene.meshes.push({ name, gltf: file }); return name; };
  const falls = () => [{ type: 'FloorPiece', Storey: STOREY }];
  const origin = (key, cx, cz, yaw, o) => {
    const a = catalog[key], s = Array.isArray(o.scale) ? o.scale : [o.scale ?? 1, o.scale ?? 1, o.scale ?? 1], turn = rad(yaw);
    const mx = (a.min[0] + a.max[0]) / 2 * s[0], mz = (o.back ? a.min[2] : (a.min[2] + a.max[2]) / 2) * s[2];
    return [cx - (mx * Math.cos(turn) + mz * Math.sin(turn)), (o.up ?? 0) - (o.hung ? a.max[1] : a.min[1]) * s[1], cz - (-mx * Math.sin(turn) + mz * Math.cos(turn))];
  };
  /** A model by its bounds: (cx, cz) is the middle of its footprint (o.back: of its back face), o.up its foot over the floor (o.hung: its head). */
  const put = (key, cx, cz, yaw = 0, o = {}) => { if (!catalog[key]) return place(key, 0, 0); const [x, y, z] = origin(key, cx, cz, yaw, o); return place(key, x, z, yaw, { components: falls(), ...o, y: Y + y }); };
  const tall = (key, scale = 1) => catalog[key] ? (catalog[key].max[1] - catalog[key].min[1]) * scale : 0;

  texture('realm', 'ship_planks_01'); texture('realm', 'wood_shack_01'); texture('realm', 'stone_wall_moss_01');
  material('bell_wing_floor', { texture: `${KIT}/${SHACK}`, color: [0.62, 0.5, 0.4, 1], roughness: 0.9 });
  material('bell_wall', { texture: `${KIT}/${MOSS}`, color: [0.66, 0.62, 0.6, 1], roughness: 0.95 });
  material('bell_timber', { texture: `${KIT}/${SHACK}`, color: [...TIMBER.color, 1], roughness: 0.85 });
  material('bell_flame', { color: [1, 0.8, 0.5, 1], emissive: [9, 5, 1.6], roughness: 1 });

  // ---- the floor: the rings' arcs, and the middle that stays ----
  for (let n = 0; n < RINGS; n++) {
    const outer = RADIUS - n * RING_WIDE, inner = outer - RING_WIDE, mid = (outer + inner) / 2, parts = PARTS[n];
    const arc = mesh('bell_set_ring_' + n, boards(inner, outer, Math.PI * 2 / parts, mid, TONES[n % 2], n + 1));
    for (let i = 0; i < parts; i++) {
      const deg = (i + (n % 2) * 0.5) * 360 / parts, [x, z] = round(mid, deg);
      add({ name: 'bell planks', mesh: arc, position: [+x.toFixed(4), Y, +z.toFixed(4)], rotation: quat(deg), scale: [1, 1, 1], castShadows: false, components: [{ type: 'BellPiece', Kind: 0, Ring: n, Part: i, Of: parts }] });
    }
  }
  const HUB = 0.42, middle = mesh('bell_set_middle', [
    ...Array.from({ length: 4 }, (_, k) => boards(HUB, LEAST, Math.PI / 2, 0, TONES[RINGS % 2], 40 + k).map(item => ({ ...item, yaw: k * 90 }))).flat(),
    { prim: lathe([[HUB + 0.03, -0.06], [HUB + 0.03, 0.012], [HUB - 0.08, 0.035], [0, 0.035]], 20), at: [0, 0, 0], ...IRON },
  ]);
  add({ name: 'bell middle', mesh: middle, position: [0, Y, 0], rotation: quat(0), scale: [1, 1, 1], castShadows: false, components: falls() });

  // ---- under the floor: the post, eight bays of timber, the drum of stone they stand on, the glow ----
  const DRUM_TOP = -7, DEEP = -13.9, CORNER = 11 / Math.cos(rad(22.5)), BAY = 7;
  const post = mesh('bell_set_post', [
    { prim: lathe([[0, DEEP], [0.8, DEEP], [0.8, -2.4], [1.75, -0.8], [1.75, -0.2], [0, -0.2]], 8), at: [0, 0, 0], color: TIMBER.color.map(v => v * 0.75), roughness: 0.85, name: 'bell_post' },
    ...[-4.2, -8.6].map(y => ({ prim: lathe([[0.8, y - 0.12], [0.86, y - 0.12], [0.86, y + 0.12], [0.8, y + 0.12]], 8), at: [0, 0, 0], ...IRON })),
  ]);
  add({ name: 'bell post', mesh: post, position: [0, Y, 0], rotation: quat(0), scale: [1, 1, 1], components: falls() });
  const bay = mesh('bell_set_bay', [
    { box: [CORNER - 0.6, 0.4, 0.36], at: [(CORNER + 0.6) / 2 - BAY, -0.8, 0], ...TIMBER },
    { box: [0.36, 0.4, 2 * 11 * Math.tan(rad(22.5)) + 0.2], at: [11 * Math.cos(rad(22.5)) - BAY, -1.8, -11 * Math.sin(rad(22.5))], yaw: 22.5, ...TIMBER },
    { box: [0.46, -0.6 - DRUM_TOP, 0.46], at: [CORNER - BAY, (DRUM_TOP - 0.6) / 2, 0], ...TIMBER },
    { box: [5.8, 0.3, 0.3], at: [2.7 - BAY, -3.1, 0], roll: 46.4, ...TIMBER },
    { box: [3.6, 0.28, 0.28], at: [CORNER - 1.25 - BAY, -2.25, 0], roll: 135, ...TIMBER },
    { box: [0.6, 0.12, 0.6], at: [CORNER - BAY, DRUM_TOP + 0.06, 0], ...IRON },
  ]);
  for (let k = 0; k < 8; k++) { const [x, z] = round(BAY, k * 45); add({ name: 'bell bay', mesh: bay, position: [+x.toFixed(4), Y, +z.toFixed(4)], rotation: quat(k * 45), scale: [1, 1, 1], components: falls() }); }
  const BLOCKS = 24, DRUM = 12.8, THICK = 1.2, WALL_TOP = -0.9, CAP = { uri: MOSS, tile: 0.3, color: [0.42, 0.4, 0.39], roughness: 0.95, name: 'bell_stone_cap' };
  const course = (name, top) => mesh(name, [
    { box: [THICK, top - DEEP, 2 * (DRUM + THICK / 2) * Math.tan(Math.PI / BLOCKS)], at: [0, (top + DEEP) / 2, 0], ...STONE },
    { box: [THICK + 0.2, 0.3, 2 * (DRUM + THICK / 2 + 0.1) * Math.tan(Math.PI / BLOCKS)], at: [0, top - 0.15, 0], ...CAP },
  ]);
  const low = course('bell_set_block', DRUM_TOP), high = course('bell_set_wall', WALL_TOP);
  for (let k = 0; k < BLOCKS; k++) {
    const deg = (k + 0.5) * 360 / BLOCKS, [x, z] = round(DRUM, deg), far = (x + z) / DRUM * Math.SQRT1_2 < 0.3;
    add({ name: 'bell drum', mesh: far ? high : low, position: [+x.toFixed(4), Y, +z.toFixed(4)], rotation: quat(deg), scale: [1, 1, 1], components: falls() });
  }
  const embers = mesh('bell_set_embers', [[0.8, 3.5, 1], [3.5, 6.5, 0.5], [6.5, 9.5, 0.22], [9.5, DRUM - THICK / 2, 0.08]].map(([inner, outer, lit], k) => (
    { prim: lathe([[outer, 0], [inner, 0]], 32), at: [0, 0, 0], color: [0.02, 0.008, 0.004], emissive: [0.34, 0.085, 0.01].map(v => v * lit), roughness: 1, name: 'bell_embers_' + k })));
  add({ name: 'bell embers', mesh: embers, position: [0, Y - 10.5, 0], rotation: quat(0), scale: [1, 1, 1], castShadows: false, components: falls() });
  for (const [x, z] of [[0, 6], [5.5, -3], [-5.5, -3]]) lamp(x, Y - 7.5, z, EMBER, 1.5, 20, { shadows: false, radius: 0.6 });
  box('ringers landing', [-HALF, Y - 0.6, -HALF], [9.3, 0.12, 9.3], 'bell_wing_floor', { yaw: 45, shadows: false, components: falls() });

  // ---- the bell: the beam across the storey, the strut back to the far corner, the ropes, and the bell on its pin ----
  const ropes = [[-10.7, -10.7], [-11.7, -11.7]].flatMap(([x, z]) => [
    { box: [0.07, PIN + 0.5, 0.07], at: [x, (PIN - 0.5) / 2 + 0.25, z], ...ROPE },
    ...Array.from({ length: 5 }, (_, k) => ({ box: [0.15, 0.26, 0.15], at: [x, 0.9 + k * 0.26, z], ...(k % 2 ? SALLY_WHITE : SALLY_RED) })),
  ]);
  const gantry = mesh('bell_set_gantry', [
    { box: [(HALF + 0.2) * 2 * Math.SQRT2, 0.46, 0.5], at: [0, PIN + 0.25, 0], yaw: 45, ...TIMBER },
    { box: [(HALF + 0.4) * Math.SQRT2, 0.4, 0.44], at: [-(HALF + 0.4) / 2, PIN + 0.24, -(HALF + 0.4) / 2], yaw: -45, ...TIMBER },
    { box: [1.5, 0.12, 0.62], at: [0, PIN + 0.02, 0], yaw: 45, ...IRON }, { box: [0.62, 0.5, 0.12], at: [0, PIN + 0.25, 0], yaw: -45, ...IRON },
    { box: [4.8, 0.26, 0.26], at: [0, PIN + 0.2, -2.4], ...TIMBER }, { box: [0.26, 0.26, 4.8], at: [-2.4, PIN + 0.2, 0], ...TIMBER },
    ...ropes,
  ]);
  add({ name: 'bell beam', mesh: gantry, position: [0, Y, 0], rotation: quat(0), scale: [1, 1, 1], castShadows: false, components: falls() });
  for (const [key, kind] of [['bl_bell_shell', 1], ['bl_bell_clapper', 2]]) {
    if (!catalog[key]) { console.log('build: ' + key + ' is not converted, the tower has no bell'); continue; }
    const hung = mesh('bell_set_' + key.slice(3), [{ glb: kitFile(root, catalog[key].parts[0]), at: [0, -1.9 * BELL_SCALE, 0], scale: BELL_SCALE }]);
    add({ name: 'the bell', mesh: hung, position: [0, Y + PIN, 0], rotation: quat(45), scale: [1, 1, 1], castShadows: false, components: [{ type: 'BellPiece', Kind: kind }] });
  }
  const rope = mesh('bell_set_rope', [{ box: [0.14, 1, 0.14], at: [0, 0, 0], ...ROPE }]);
  add({ name: 'bell rope', mesh: rope, position: [0, Y + PIN, 0], rotation: quat(0), scale: [1, 1, 1], castShadows: false, components: [{ type: 'BellPiece', Kind: 4 }] });
  const shade = mesh('bell_set_shade', [{ prim: lathe([[2.6, 0], [2.25, 0]], 40), at: [0, 0, 0], color: [0.3, 0.03, 0.02], emissive: [1.6, 0.16, 0.08], roughness: 1, name: 'bell_shade' }]);
  add({ name: 'bell shade', mesh: shade, position: [0, Y + 0.03, 0], rotation: quat(0), scale: [1, 1, 1], castShadows: false, components: [{ type: 'BellPiece', Kind: 5 }] });

  // ---- a ball a seat: an equator, three meridians and two lighter parallels, out of sight until BellPiece has them ----
  COLOURS.forEach((colour, k) => {
    const look = { color: colour, emissive: colour.map(v => v * 0.2), roughness: 0.5, name: 'bell_ball_' + k }, slim = 0.02, lean = rad(38);
    const ball = mesh('bell_set_ball_' + k, [
      { prim: hoop(BALL, 0.032), at: [0, 0, 0], ...look },
      ...[0, 60, 120].map(yaw => ({ prim: hoop(BALL, 0.032), at: [0, 0, 0], pitch: 90, yaw, ...look })),
      ...[-1, 1].map(side => ({ prim: hoop((BALL - slim) * Math.cos(lean) + slim, slim, side * (BALL - slim) * Math.sin(lean), 40, 5), at: [0, 0, 0], ...look })),
    ]);
    add({ name: 'bell ball', mesh: ball, position: [0, Y - 600, 0], rotation: quat(0), scale: [1, 1, 1], components: [{ type: 'BellPiece', Kind: 3, Seat: k }] });
  });

  // ---- the light: four lamps over the floor, two raking in from the walls ----
  for (const [x, z] of [[-5.5, -5.5], [5.5, -5.5], [-5.5, 5.5], [5.5, 5.5]]) lamp(x, Y + 12.5, z, WARM, 1.7, 24, { dir: [0, -1, 0], cone: 0.3, radius: 0.5 });
  lamp(BACK + 1.2, Y + 9.5, 6, WARM, 0.8, 38, { dir: [0.85, -0.45, -0.25], cone: 0.7, radius: 0.35, shadows: false });
  lamp(6, Y + 9.5, BACK + 1.2, WARM, 0.8, 38, { dir: [-0.25, -0.45, 0.85], cone: 0.7, radius: 0.35, shadows: false });

  // ---- the belfry in the wings: boards underfoot, stone to the top, a timber rail, louvres with the night behind ----
  const WALL = BACK + 0.06, HIGH = 13.3;
  sheet('belfry floor', 'up', [WING_MID, Y, MID], [WING, SIDE], 'bell_wing_floor', 3);
  sheet('belfry floor', 'up', [0, Y, WING_MID], [HALF * 2, WING], 'bell_wing_floor', 3);
  sheet('belfry wall', '+x', [BACK + 0.03, Y + HIGH / 2, MID], [SIDE, HIGH], 'bell_wall', 4);
  sheet('belfry wall', '+z', [MID, Y + HIGH / 2, BACK + 0.03], [SIDE, HIGH], 'bell_wall', 4);
  for (const [up, high, deep] of [[0.3, 0.6, 0.16], [6.5, 0.4, 0.3]]) {
    box('belfry rail', [BACK + 0.03 + deep / 2, Y + up, MID], [deep, high, SIDE], 'bell_timber', { shadows: false });
    box('belfry rail', [MID, Y + up, BACK + 0.03 + deep / 2], [SIDE, high, deep], 'bell_timber', { shadows: false });
  }
  const louvre = mesh('bell_set_louvre', [
    { box: [2.5, 4.5, 0.05], at: [0, 3.35, 0.025], ...NIGHT },
    ...[-1.38, 1.38].map(x => ({ box: [0.3, 4.9, 0.36], at: [x, 3.35, 0.18], ...TIMBER })),
    { box: [3.3, 0.36, 0.42], at: [0, 5.8, 0.21], ...TIMBER }, { box: [3.3, 0.26, 0.5], at: [0, 0.98, 0.25], ...TIMBER },
    ...Array.from({ length: 13 }, (_, k) => ({ box: [2.46, 0.05, 0.42], at: [0, 1.38 + k * 0.335, 0.2], pitch: 35, color: TIMBER.color.map(v => v * 0.8), uri: SHACK, tile: 0.5, roughness: 0.85, name: 'bell_slat' })),
  ]);
  for (const t of [-15.8, -4.5, 7]) {
    add({ name: 'louvre', mesh: louvre, position: [t, Y, WALL], rotation: quat(0), scale: [1, 1, 1], castShadows: false, components: falls() });
    add({ name: 'louvre', mesh: louvre, position: [WALL, Y, t], rotation: quat(90), scale: [1, 1, 1], castShadows: false, components: falls() });
  }

  /** A lantern on a chain from a hook in the wall: `along` is where on the wall, `onX` which wall (the -x one). */
  const hangs = (along, onX, key = 'bl_lantern_1') => {
    const out = 0.48, HOOK = 4.3, size = 1.5, x = onX ? WALL + out : along, z = onX ? along : WALL + out, yaw = onX ? 90 : 0;
    put('bl_hook', onX ? WALL : along, onX ? along : WALL, yaw, { back: true, up: HOOK - 0.17, shadows: false });
    put('bl_chain', x, z, 0, { hung: true, up: HOOK + 0.1, shadows: false });
    put(key, x, z, yaw, { hung: true, up: HOOK - 1.45, scale: size, shadows: false });
    glow(x, Y + HOOK - 1.45 - tall(key, size) * 0.55, z, 0.2, 'bell_flame', falls());
    lamp(x + (onX ? 0.5 : 0), Y + HOOK - 1.9, z + (onX ? 0 : 0.5), FLAME, 1.5, 9, { shadows: false, radius: 0.25, flicker: 0.12 });
  };
  hangs(-12.9, false); hangs(-7.6, false, 'bl_lantern_2'); hangs(4.2, false, 'bl_lantern_3');
  hangs(-12.9, true, 'bl_lantern_2'); hangs(-7.6, true); hangs(4.2, true, 'bl_lantern_3');
  /** A torch on the column that stands `along` a wall. */
  const torch = (along, onX) => {
    const face = BACK + 0.87, x = onX ? face : along, z = onX ? along : face;
    put('bl_torch', x, z, onX ? 90 : 0, { back: true, up: 2.6, scale: 1.6, shadows: false });
    lamp(x + (onX ? 0.6 : 0), Y + 3.5, z + (onX ? 0 : 0.6), FLAME, 1.1, 7, { shadows: false, radius: 0.2, flicker: 0.2 });
  };
  /** A lantern stood on the boards, or on whatever is `up` under it. */
  const stands = (x, z, key, up = 0) => { put(key, x, z, 30, { up, scale: 1.4, shadows: false }); lamp(x, Y + up + 0.7, z, FLAME, 0.9, 6, { shadows: false, radius: 0.2, flicker: 0.12 }); };

  // ---- the -z wing: barrels and crates, the ladder, rope ----
  put('bl_barrel_1', 9.6, -20.6, 0, { scale: 1.3 }); put('bl_barrel_2', 10.9, -20.2, 50, { scale: 1.3 }); put('bl_barrel_3', 10, -19.2, 110, { scale: 1.3 }); put('bl_barrel_1', 12, -19.3, 200, { scale: 1.3 });
  stands(10.9, -20.2, 'bl_lantern_1', tall('bl_barrel_2', 1.3));
  put('bl_crate_1', -8.6, -20.6, 10, { scale: 1.6 }); put('bl_crate_2', -7, -20.7, -8, { scale: 1.6 }); put('bl_crate_3', -8.3, -20.5, 35, { scale: 1.5, up: tall('bl_crate_1', 1.6) }); put('bl_crate_1', -7.6, -19, 40, { scale: 1.6 });
  put('bl_ropes_5', -7, -20.3, 0, { scale: 1.2, up: tall('bl_crate_2', 1.6) + 0.02, shadows: false });
  put('bl_sack_1', -5.4, -20.9, 20, { scale: 1.4 }); put('bl_sack_2', -4.6, -20.8, -30, { scale: 1.4 }); put('bl_sack_3', -5, -19.8, 70, { scale: 1.4 });
  put('bl_ladder', 10.6, BACK + 0.75, 0, { scale: 1.7, pitch: -14 });
  put('bl_ropes_1', 5.6, -19.6, 0, { scale: 1.7, up: 0.01, shadows: false }); put('bl_ropes_3', -1.2, -20.6, 40, { scale: 1.5, up: 0.01, shadows: false }); put('bl_ropes_2', -11.3, -17.2, 0, { scale: 1.6, up: 0.01, shadows: false });
  put('bl_bucket', 6.9, -20.8, 0, { scale: 1.3 }); put('bl_bell_b', -1.6, WALL, 0, { back: true, up: 2.3, scale: 1.8 });
  torch(-10.3, false); torch(1.3, false);
  stands(-3, -16.2, 'bl_lantern_3'); put('bl_barrel_3', 0.8, -15.4, 0, { scale: 1.3 }); put('bl_sack_1', 1.8, -15.6, 80, { scale: 1.4 });

  // ---- the -x wing: the ringers' corner, more stores ----
  put('bl_barrel_2', -20.6, -8.4, 0, { scale: 1.3 }); put('bl_barrel_1', -20.3, -7.1, 70, { scale: 1.3 }); put('bl_barrel_3', -19.3, -8.2, 20, { scale: 1.3 });
  put('bl_crate_2', -20.6, 5.2, 90, { scale: 1.6 }); put('bl_crate_1', -20.6, 7, 80, { scale: 1.6 }); put('bl_crate_3', -20.5, 5.6, 100, { scale: 1.5, up: tall('bl_crate_2', 1.6) }); put('bl_crate_2', -19, 8.6, 30, { scale: 1.6 });
  stands(-20.6, 7, 'bl_lantern_2', tall('bl_crate_1', 1.6));
  put('bl_sack_2', -20.8, 10.2, 0, { scale: 1.4 }); put('bl_sack_1', -20.7, 11.2, 60, { scale: 1.4 }); put('bl_sack_3', -19.6, 10.8, 30, { scale: 1.4 });
  put('bl_ropes_3', -19.4, -1.8, 0, { scale: 1.6, up: 0.01, shadows: false }); put('bl_ropes_1', -17, -11.6, 0, { scale: 1.7, up: 0.01, shadows: false }); put('bl_ropes_2', -16.4, 3.2, 70, { scale: 1.5, up: 0.01, shadows: false });
  put('bl_ropes_6', -20.5, 5.3, 90, { scale: 1.2, up: tall('bl_crate_2', 1.6) + tall('bl_crate_3', 1.5) + 0.02, shadows: false });
  put('bl_bucket', -20.7, -3.6, 0, { scale: 1.3 }); put('bl_bell_b', WALL, -1.6, 90, { back: true, up: 2.3, scale: 1.8 });
  torch(-10.3, true); torch(1.3, true);
  stands(-16, -4.4, 'bl_lantern_1'); put('bl_barrel_1', -15.3, 11.8, 0, { scale: 1.3 }); put('bl_crate_1', -16.6, 11.9, 20, { scale: 1.6 });

  // ---- the corner between the wings ----
  put('bl_barrel_2', -20.4, -20.4, 0, { scale: 1.5 }); put('bl_barrel_1', -18.8, -20.6, 40, { scale: 1.5 }); put('bl_crate_1', -20.5, -18.6, 15, { scale: 1.8 }); put('bl_sack_2', -19.2, -19.2, 45, { scale: 1.5 });
  stands(-20.5, -18.6, 'bl_lantern_3', tall('bl_crate_1', 1.8));
}
