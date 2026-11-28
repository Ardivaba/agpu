// lava-layout.mjs — what the scenery adds to the floor that is lava (tools/lava-table.mjs): how a block is built and
// painted, the grating over the pit, the lava's surface and where it runs off, the foundry on the wings (furnaces,
// their channels, crucibles on chains, the catwalk, the control cabin), the lamps and the painted sheets. The art
// (tools/lava-art.mjs), the scenery (tools/scene-lava.mjs), the blocks' code (Code/LavaPiece.gs) and the effects read
// it. Metres on the play square (x, z), heights above the storey's floor unless a line says otherwise.
//
// The play camera looks square-on from +z, 44 degrees down, from about (0, 36.4, 39.9): `view( x, y, z )` says where
// in the picture a point is and `seen( z, h )` whether it is in it. It sees the floor, the -x wing to any height, and
// of the -z wing only what is low (6.6 m at the floor's far edge, 2.6 m at the back wall, under the HUD's bar). A
// thing h metres high hides the ground h metres behind it: nothing stands on the +z or +x side, nothing hangs over
// the floor, and the blocks come down out of the dark above the picture (CHUTE).
import crypto from 'node:crypto';
import { HALF, N, CELL, LAYER, PIECES, KINDS, TURNS, SHAPES, TONES, cellAt, reach } from './lava-table.mjs';

export const STOREY = 12, Y = -STOREY * 14, BACK = -22;
/** Half the square the cells fill. */
export const FLOOR = N * CELL / 2;
export const PALETTE = { ink: '#0b0907', soot: '#1a1512', iron: '#2b2622', steel: '#4a4642', plate: '#35302c', hazard: '#f2b705', black: '#12100e', cream: '#f3e9d2', ember: '#ff5a12', molten: '#ffb21e', red: '#d6321c', white: '#fff6e0' };
export const rgb = hex => [1, 3, 5].map(i => +(parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(4));

// ---- the picture ----
export const CAMERA = { eye: [0, 36.4, 39.9], pitch: 44, fov: 30, aspect: 16 / 9 };
/** Where a point is in the picture: u, v from -1 (left, bottom) to 1 (right, top); the HUD's bar lies over v = 0.84. */
export const view = (x, y, z) => {
  const p = CAMERA.pitch * Math.PI / 180, lens = Math.tan(CAMERA.fov * Math.PI / 360), r = [x - CAMERA.eye[0], y - CAMERA.eye[1], z - CAMERA.eye[2]];
  const deep = -r[1] * Math.sin(p) - r[2] * Math.cos(p), up = r[1] * Math.cos(p) - r[2] * Math.sin(p);
  return { u: r[0] / (deep * lens * CAMERA.aspect), v: up / (deep * lens), deep };
};
/** Whether the play camera has (z, h) in its picture under the HUD's bar (any x on the floor or the wings). */
export const seen = (z, h) => { const at = view(0, h, z); return at.v > -1 && at.v < 0.84; };

// ---- the blocks ----
/**
 * A block: four cells of CELL, LAYER thick, every cell a bevelled cube of its own (`bevel` wide and deep), so a deep
 * groove runs between the cells, its top a raised rim (`rim` wide) round a panel sunk by `sunk`. It is lit by the room: `glow` is the little of its own colour it gives off. A mesh a shape and turn (BLOCK_MESH), its origin under the corner cell's outer corner.
 * Code/LavaPiece.gs paints it by where on the mesh a pixel is (its u): the top in the kind's colour (TONES), lighter
 * the higher the block rests (`lift` a layer toward `liftTo`, brighter by `gain` a layer), the bevels darker
 * (`seam`), and every side wall the same on every layer: the kind's colour darkened (`wall`) under a pale band over
 * its top `band` (as a fraction of the wall), a dark line along its foot (`foot`). A wall's v runs 0 at its foot to
 * 1 at its top. A layer of the pile is one dark stripe and one pale one.
 */
export const BLOCK = { bevel: 0.2, rim: 0.2, slope: 0.07, sunk: 0.07, lift: 0.02, liftTo: 0.14, gain: 0.03, seam: 0.5, wall: 0.4, band: 0.3, foot: 0.07, glow: 0.2, u: { top: 0.06, rim: 0.19, bevel: 0.375, wall: 0.5 } };
export const BLOCK_MESH = (kind, turn) => `lava_block_${kind}_${turn}`;
/** Entity ids (Code/LavaPiece.gs: LavaIds): block i of the pool, and the rack that holds one of every mesh at kind * 4 + turn. */
export const IDS = { blocks: 720000, rack: 720200 };
/** Where the blocks start: their undersides this high over the floor, above the picture's top. */
export const CHUTE = 17;

// ---- the floor before the lava: a grating over the pit ----
/** The grating: plates of `plate` cells a side, each cell framed (`frame` wide) round square holes `hole` wide every `pitch`; I-beams `beam` wide and `deep` under every cells' line. Code/LavaPiece.gs cuts the holes. */
export const GRATE = { plate: 2, frame: 0.14, pitch: 0.43, bar: 0.11, hole: 0.32, beam: 0.16, deep: 0.3, thick: 0.05 };
/** The pit under it: this deep; the lava stands at Lava.Level (-1 before it rises). The rim round it out to the play square's edge is steel plate. */
export const PIT = { deep: 1.25 }, RIM = { wide: HALF - FLOOR, thick: 0.4 };
/**
 * The lava's surface: one sheet from the back walls to the open edges, at Lava.Level: under the grating first, then
 * over the floor and over the wings. At the open edges (x = HALF, z = HALF) it runs off in a curtain `fall` long.
 */
export const LAVA = { x0: BACK, x1: HALF, z0: BACK, z1: HALF, fall: 6, least: -PIT.deep + 0.2 };

// ---- the foundry ----
/** The furnaces along the far wall (Ancient Empire's forge, `scale` times): the middle of each, and the middle of its mouth, which faces +z. */
export const FURNACE = { scale: 1.55, z: -19.9, x: [-9, 0, 9] };
export const FURNACES = FURNACE.x.map(x => ({ at: [x, 0, FURNACE.z], mouth: [x, 1.05 * FURNACE.scale, FURNACE.z + 0.9 * FURNACE.scale], facing: [0, 0, 1], radius: 0.45 * FURNACE.scale }));
/** A channel of molten metal runs from every furnace's mouth to a drain at the play square's edge: `wide` between its kerbs, its surface `up`. */
export const CHANNEL = { wide: 0.7, up: 0.2, kerb: 0.14, z0: FURNACE.z + 1.05 * FURNACE.scale, z1: -HALF - 0.75 };
export const CHANNELS = FURNACE.x.map(x => ({ x, z0: CHANNEL.z0, z1: CHANNEL.z1, up: CHANNEL.up, wide: CHANNEL.wide }));
export const DRAINS = FURNACE.x.map(x => ({ at: [x, 0.03, -HALF - 0.38], size: [1.3, 0.6] }));
/** The crucibles (Ancient Egypt's smelting pot, `scale` times) on chains: where each hangs from (`pivot`), how far under that its rim is; they sway. `molten` is the middle of what is in it. */
export const CRUCIBLE = { scale: 3, drop: 4.6, high: 1.05, radius: 0.62 };
export const CRUCIBLES = [[-4.5, -15.6], [4.5, -15.6], [-15.6, 6.4]].map(([x, z]) => ({ pivot: [x, 2.5 + CRUCIBLE.drop, z], rim: [x, 2.5, z], molten: [x, 2.42, z], radius: CRUCIBLE.radius }));
/** A fourth furnace on the side wing, its mouth to +x, with its own channel to a drain at the square's edge; beams fresh from it glow on the floor beside it (HOT: their middles). */
export const SIDE_FURNACE = { at: [-19.9, 0, 1.2], x0: -19.9 + 1.05 * FURNACE.scale, x1: -HALF - 0.75, z: 1.2, drain: [-HALF - 0.38, 1.2] };
FURNACES.push({ at: SIDE_FURNACE.at, mouth: [SIDE_FURNACE.at[0] + 0.9 * FURNACE.scale, 1.05 * FURNACE.scale, SIDE_FURNACE.z], facing: [1, 0, 0], radius: 0.45 * FURNACE.scale });
export const HOT = [[-17.6, 4.3, 80], [-19.4, 5.2, 96], [-15.3, -9.5, 85], [8.2, -16.4, 5], [-8.4, -16.2, -8]];
/** The control cabin (Construction's portable office). */
export const CABIN = { x: -18.6, z: -8.4, top: 3.57, door: [-17.05, 1.2, -9] };
/** The alarm's horn, on the cabin's roof. */
export const ALARM = { at: [-17.4, CABIN.top + 0.9, -6.2] };
/** The floodlight stand at the side wing's open end. */
export const FLOODLIGHT = { at: [-14.9, 0, 11.6], head: [-14.9, 3.7, 11.6] };

const toward = (at, aim) => { const d = aim.map((v, i) => v - at[i]), long = Math.hypot(...d); return d.map(v => +(v / long).toFixed(4)); };
/**
 * The real lamps: [x, height, z], tint, intensity, range, and for a spot its direction and cone. The ones that
 * `follow` are the lava's own glow: Code/LavaPiece.gs keeps each `over` metres above Lava.Level (never under `least`),
 * and Code/SyntyLights.gs (circuit 3) makes them stronger the higher the lava stands, breathing, and red and pulsing in the last ten seconds.
 */
export const GLOW = { over: 1.6, least: 0.9, circuit: 3 };
export const LAMPS = [
  ...[[-6, -5], [6, -5], [-6, 6], [6, 6]].map(([x, z]) => ({ at: [x, 13, z], tint: [1, 0.9, 0.78], intensity: 3.8, range: 27, dir: [0, -1, 0], cone: 0.42, shadows: true, name: 'overhead' })),
  ...FURNACES.map(f => ({ at: [f.mouth[0] + 0.9 * f.facing[0], f.mouth[1] - 0.2, f.mouth[2] + 0.9 * f.facing[2]], tint: [1, 0.42, 0.1], intensity: 3.4, range: 9, flicker: 0.5, name: 'furnace' })),
  { at: FLOODLIGHT.head, tint: [1, 0.9, 0.78], intensity: 2, range: 30, dir: toward(FLOODLIGHT.head, [0, 0, 2]), cone: 0.55, shadows: true, name: 'floodlight' },
  { at: [CABIN.x + 2.1, 2.5, CABIN.z], tint: [0.7, 0.95, 1], intensity: 1, range: 5, name: 'cabin' },
  ...[-9, 0, 9].flatMap(x => [-9, 0, 9].map(z => [x, z])).concat([[-18, -10], [-18, 0], [-18, 10], [-9, -18], [9, -18], [-18, -18]]).map(([x, z]) => ({ at: [x, GLOW.least, z], tint: [1, 0.42, 0.1], intensity: 3, range: 15, follow: true, name: 'lava glow' })),
];

/** What can hide a player from the play camera (it looks from +z: only what stands nearer than the player). Nothing does: the pile's own blocks are the only cover, and Code/LavaDrop.gs has those. */
export const OCCLUDERS = [];

// ---- the painted sheets (every one square) ----
/** Names invented for the works. */
export const NAME = 'MOLTEN CORE', WORKS = 'FOUNDRY 12';
/** The painted signs: text, metres wide and high, and where: the wall ('x' the side wall, 'z' the far wall, or a free [x, z] with a yaw), how far along, how high its foot. */
export const SIGNS = [
  { key: 'name', head: NAME, foot: WORKS + ' · POURING SINCE THE ROOF FELL IN', wide: 6, high: 3, wall: 'x', t: 9.6, up: 3.4, kind: 'name' },
  { key: 'floor', head: 'THE FLOOR IS LAVA', foot: 'NO, REALLY', wide: 4, high: 2, at: [-17.3, -1.4], yaw: 0, up: 1.2, post: true, kind: 'danger' },
  { key: 'days', head: '0', foot: 'DAYS SINCE THE LAST POUR', wide: 1.6, high: 1.6, at: [-16.3, -4.4], yaw: 0, up: 1, post: true, kind: 'count' },
  { key: 'climb', head: 'KEEP CLIMBING', foot: 'HIGH GROUND IS POLICY', wide: 3.2, high: 1.6, wall: 'z', t: -15.4, up: 0.5, kind: 'notice' },
  { key: 'pour', head: 'DO NOT STAND', foot: 'UNDER THE FALLING BLOCKS', wide: 3.2, high: 1.6, wall: 'z', t: 4.5, up: 0.5, kind: 'danger' },
  { key: 'hot', head: 'HOT', foot: 'ALSO HOT   ↓', wide: 1.6, high: 1.6, wall: 'z', t: -4.5, up: 0.5, kind: 'danger' },
];
export const ART = { hazard: 'textures/lava_hazard.png', plate: 'textures/lava_plate.png', wall: 'textures/lava_wall.png', sign: key => `textures/lava_sign_${key}.png`, stamp: 'textures/lava_art.json' };
/** Sheets that repeat: metres a side. */
export const REPEAT = { hazard: 1.2, plate: 2, wall: 4 };
export const SHEET = 1024;
/** What the art was drawn from: the scenery says when it has changed since. */
export const stamp = () => crypto.createHash('sha1').update(JSON.stringify([PALETTE, NAME, WORKS, SIGNS, REPEAT, SHEET, 1])).digest('hex').slice(0, 12);
export { HALF, N, CELL, LAYER, PIECES, KINDS, TURNS, SHAPES, TONES, cellAt, reach };
