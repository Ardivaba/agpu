// moto-layout.mjs — what the scenery adds to the dirt track's table (tools/moto-table.mjs): how the picture is taken,
// what scrolls and how fast, how the dirt is cut into tiles, where the fences, the gate, the arches, the distance
// boards, the grandstand, the scoreboard and the lamps are, and the painted sheets. The art (tools/moto-art.mjs), the
// scenery (tools/scene-moto.mjs) and the effects read it. Metres on the play square (x along the course, z across it,
// lane 0 at -z), heights above the storey's floor unless a line says otherwise.
//
// The play camera looks from +z toward -z, 24 degrees down, from about (0, 16.2, 30.5): at the lanes it sees x from
// -16 to 16, at the grandstand from -24 to 24, the ground from z = 10.5 (the picture's bottom edge; the HUD's badges
// cover it out to z = 6.9) to the far wall, and nothing higher than 7.3 m at the far edge of the square (the HUD's
// bar; 5.6 m at the back wall). `view( x, y, z )` says where in the picture a point is. The building is open at
// x > 13: the course, its fences and the grandstand run on past that edge while the race is on, and only then.
import crypto from 'node:crypto';
import { HALF, LANES, LANE, SPAN, LEAD, WALL, LENGTH, laneAt, PIECES, RAMP, DOUBLE, WHOOPS, MUD, OIL, COOLER, BOOSTER, rise } from './moto-table.mjs';

export const STOREY = 11, Y = -STOREY * 14, BACK = -22;
export const PALETTE = { dirt: '#b88a57', dirtLight: '#cda571', dirtDark: '#8f6438', apron: '#86603a', clay: '#a0592f', clayDark: '#6f3a1e', mud: '#50321a', chalk: '#f1ead8', grass: '#5d7d33', straw: '#d9b65a',
  ink: '#16151a', white: '#f6f2e6', red: '#e3342b', orange: '#ff7a1a', yellow: '#ffc928', lime: '#9bd23c', teal: '#12a6a0', cyan: '#27cfe8', blue: '#1f55d6', navy: '#16204a', pink: '#ff3f8e', violet: '#7a4dff', steel: '#8d939c' };
export const rgb = hex => [1, 3, 5].map(i => +(parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(4));
/** Names invented for the event and the boards' sponsors. */
export const EVENT = 'MUD CUP', BRANDS = ['MUDSLIDE COLA', 'KNOBBLY TYRES', 'BIG AIR BRAKES', 'THROTTLE JUICE', 'GRAVEL & SONS', 'WHOOPS INSURANCE', 'ROOST BOOTS', 'HOLESHOT ENERGY'];

// ---- the picture ----
/** The play camera as Code/PartyCamera.gs holds it over the dirt track (MotoPitch, MotoLift and its frame). */
export const CAMERA = { eye: [0, 16.2, 30.5], pitch: 24, fov: 30, aspect: 16 / 9 };
/** Where a point is in the picture: u, v from -1 (left, bottom) to 1 (right, top); the HUD's badges lie under v = -0.7, its bar over v = 0.84. */
export const view = (x, y, z) => {
  const p = CAMERA.pitch * Math.PI / 180, lens = Math.tan(CAMERA.fov * Math.PI / 360), r = [x - CAMERA.eye[0], y - CAMERA.eye[1], z - CAMERA.eye[2]];
  const deep = -r[1] * Math.sin(p) - r[2] * Math.cos(p), up = r[1] * Math.cos(p) - r[2] * Math.sin(p);
  return { u: r[0] / (deep * lens * CAMERA.aspect), v: up / (deep * lens), deep };
};
export const HUD = { badges: -0.7, bar: 0.84 };

// ---- what scrolls ----
/** How fast each layer slides beside the course (1: with it): the dirt, its fences and the aprons either side at the course's own speed, the grandstand slower, the walls, the scoreboard and the lamps not at all. */
export const PARALLAX = { course: 1, fence: 1, apron: 1, far: 0.4, wall: 0 };
/** The stretch of x the picture can hold of the course (Code/MotoPiece.gs shows nothing outside it), and the building's open edge. */
export const WINDOW = { low: -22, high: 22.5 }, EDGE = HALF;
/** Where a thing `at` metres along a layer is across the picture when the course has scrolled `scroll` metres (Code/MotoPiece.Shown). */
export const shown = (at, scroll, rate = 1, every = 0, around = 0) => { const x = at - rate * scroll; return every > 0 ? x - every * Math.floor((x - around) / every + 0.5) : x; };

/**
 * The dirt: tiles `wide` along the course, the whole square across, cut in `cuts` plates across (each falls on its own when the storey breaks).
 * Tile i lies from i * wide to (i + 1) * wide metres along the course and wears variant i mod `variants`; a slot of entities shows every `slots`-th tile.
 */
export const TILE = { wide: 13, z0: -HALF, z1: HALF, cuts: 4, slots: 8, variants: 4 };
/** The fences: their faces toward the lanes are this far from the track's middle; the far one is `far` high, the near one `near` (anything higher there hides the riders of lane 3). */
export const FENCE = { z: WALL + 0.12, far: 1.0, near: 0.45, board: 4 };

// ---- along the course ----
/** The start gate, metres along the course (the front row waits at -LEAD): a gantry across the track and a hoarding on the far fence. */
export const GATE = { s: -LEAD + 1.25, high: 4.8, hoarding: { wide: 8, high: 1, up: 1.25 } };
/** The start's three lamps, in a row along the course on the hoarding's post: [metres along the course, height, z]. */
export const START_LAMPS = [-0.82, 0, 0.82].map(d => [GATE.s + 3 + d, 3.3, -FENCE.z - 1.3]);
/** A sponsor's arch stands slantwise over the track every so often, from `first` metres on; the chequered one at the course's end. */
export const ARCH = { first: 110, every: 150, slant: 32, high: 6.3 }, FINISH = { s: LENGTH };
/** A distance board on the far fence every `every` metres. */
export const MARKERS = { every: 50, count: Math.floor(LENGTH / 50), z: -FENCE.z - 1.4, wide: 1.5, high: 1.1, up: 2.35, grid: 6 };
/** A floodlight pole on the far apron every `every` metres, its head `high` up: these ride with the course (x = shown( first + k * every, scroll )). */
export const POLES = { first: TILE.wide / 2, every: TILE.wide, z: -11.9, high: 5.7 };

/** A cooler is a gate of blue light this high over its lanes; a booster and a cooler lie on plates this proud of the dirt. */
export const COOLER_GATE = 3.4, PLATE = 0.02;
/** Every piece of the course as the others find it: metres along it, its lanes' edges across, its height. */
const KIND_NAME = { [RAMP]: 'ramp', [DOUBLE]: 'double', [WHOOPS]: 'whoops', [MUD]: 'mud', [OIL]: 'oil', [COOLER]: 'cooler', [BOOSTER]: 'booster' };
export const TONE = { [RAMP]: PALETTE.orange, [DOUBLE]: PALETTE.red, [WHOOPS]: PALETTE.yellow, [MUD]: PALETTE.clayDark, [OIL]: PALETTE.ink, [COOLER]: PALETTE.cyan, [BOOSTER]: PALETTE.lime };
export const PIECE_BOXES = PIECES.map(([kind, at, long, high, lanes], index) => {
  const inside = [...Array(LANES).keys()].filter(l => lanes >> l & 1);
  return { index, kind, name: KIND_NAME[kind], s0: at, s1: at + long, long, high: kind === COOLER ? COOLER_GATE : high, lanes: inside, z0: laneAt(inside[0]) - LANE / 2, z1: laneAt(inside[inside.length - 1]) + LANE / 2, every: inside.length === LANES };
});
/** Whoops are drawn with this many straight pieces a bump. */
export const BUMP_STEPS = 16;

// ---- the far wing: the grandstand, which slides by at PARALLAX.far ----
/** Synty's bleachers side by side, half as big again, boards along their feet: `foot` the z of their front, `rows` where the crowd stands ([height, z behind the front]); block `booth` of the `slots` is the commentators' box instead. */
export const STAND = { block: 7.5, slots: 8, scale: 1.5, foot: -13.45, back: -21.85, high: 5.85, rows: [[0.78, 2.2], [1.575, 3.63], [2.415, 5.23], [3.225, 6.89], [3.8, 8.0]], figure: 1.2, booth: 5, window: { low: -22, high: 25.5 } };

// ---- what stands still: the scoreboard, the floodlights, the lamps ----
/** The scoreboard: a plain glowing panel hung under the beam at the far edge of the square, facing the camera over the far apron. `centre` is in the world; `lean` is how many degrees its top is tipped away from +z. */
export const SCREEN = (() => { const lean = 14, a = lean * Math.PI / 180; return { centre: [0, Y + 5.75, -13.3], size: [7.6, 2.5], lean, normal: [0, +Math.sin(a).toFixed(4), +Math.cos(a).toFixed(4)], right: [1, 0, 0], up: [0, +Math.cos(a).toFixed(4), -Math.sin(a).toFixed(4)], material: 'moto_screen', entity: 'moto screen' }; })();
/** The truss it hangs from, along the far edge under the beam, and the floodlight banks on that truss: where the light leaves each. */
export const RIG = { z: -13.35, high: 7.55, x0: -12.6, x1: 12.6 };
export const FLOODLIGHTS = [-11, -6.4, 6.4, 11].map(x => [x, RIG.high - 0.55, RIG.z + 0.5]);
const WARM = [1, 0.9, 0.72], GOLD = [1, 0.78, 0.45], COOL = [0.75, 0.86, 1];
/** The real lamps (none has a fitting in the picture): warm keys straight down over the track so a shadow lies under whoever is in the air, two wide fills from the open side for the faces that look at the camera, a wash on the crowd. */
export const LAMPS = [
  ...[-18, -9, 0, 9, 18].map(x => ({ at: [x, 12.5, 2.4], tint: WARM, intensity: 2.25, range: 27, dir: [0, -0.955, -0.296], cone: 0.3, shadows: Math.abs(x) < 10, radius: 0.3 })),
  ...[-10, 10].map(x => ({ at: [x, 9, 17.5], tint: [1, 0.93, 0.84], intensity: 1.7, range: 42, dir: [0, -0.5, -0.866], cone: 0.3, radius: 0.3 })),
  ...[-19, -6.5, 6.5, 19].map(x => ({ at: [x, 7.6, -11.6], tint: GOLD, intensity: 1.8, range: 16, dir: [0, -0.35, -0.937], cone: 0.2, radius: 0.3 })),
  { at: [0, 3.4, -9.5], tint: COOL, intensity: 0.7, range: 9 },
];

/**
 * What can hide a rider from the play camera (it looks from +z, so only what stands nearer than the rider): where across the track, how high, and how it moves.
 * `rate` 1 rides with the course (`at` metres along it and `wide` long, coming round `every`; no `at`: all along it); the mounds are PIECE_BOXES' own (a mound hides whoever rides low in a lane behind it).
 * Nothing on the near apron is higher than 1 m; the far side's tents, poles and tower stand behind every rider.
 */
export const OCCLUDERS = [
  { name: 'near fence', z0: FENCE.z, z1: FENCE.z + 0.1, low: 0, high: FENCE.near, rate: 1 },
  { name: 'near apron (a camera, cones, bales, tyres)', z0: 5.6, z1: 8, low: 0, high: 1, rate: 1 },
  { name: 'start gate', z0: -5.4, z1: 5.4, low: 0, high: GATE.high, rate: 1, at: GATE.s + 0.9, wide: 1 },
  { name: 'arch', z0: -5.6, z1: 5.6, low: 0, high: ARCH.high, rate: 1, at: ARCH.first, every: ARCH.every, wide: 7.6 },
  ...PIECE_BOXES.filter(b => b.high > 0).map(b => ({ name: b.name, z0: b.z0, z1: b.z1, low: b.kind === COOLER ? COOLER_GATE - 0.2 : 0, high: b.high, rate: 1, at: b.s0, wide: b.long })),
  { name: 'scoreboard', x0: SCREEN.centre[0] - SCREEN.size[0] / 2, x1: SCREEN.centre[0] + SCREEN.size[0] / 2, z0: RIG.z, z1: RIG.z + 0.6, low: 4.4, high: 7.1, rate: 0 },
];

// ---- the painted sheets (every one square, a metre as many pixels across as down) ----
/** The dirt from above, -z up: a sheet is two tiles side by side. */
export const GROUND = { pixels: 2048, side: TILE.wide * 2 };
/** Sheets that repeat: metres a side. */
export const REPEAT = { mound: LANE, side: LANE, mud: LANE, cool: LANE, boost: LANE };
/** The boards: `board` metres long and a metre high, two columns by eight rows on one sheet; a cell of the second column holds two low banners for the near fence. */
export const BOARD = { wide: FENCE.board, high: 1, cols: 2, rows: 8, sheet: 2048 };
/** The long banners: the start's, the finish's and the arches', a row each, eight times as long as high. */
export const BANNER = { rows: 8, sheet: 2048, names: ['START', 'FINISH', ...BRANDS.slice(0, 6)] };
/** Synty's crowd (POLYGON Pro Racer), a pose a figure, in strips `wide` metres long: strips 0 and 1 packed shoulder to shoulder (a card is wider than its figure, so they overlap), strip 2 spaced out (a figure can be cut from it alone). */
export const FIGURES = { single: [[1.36, 2.13], [0.94, 2.04], [1.06, 2.11], [0.88, 1.95], [1.01, 1.93], [1.11, 2.15], [0.86, 1.92], [0.91, 1.88], [1.18, 2.13]], group: [[3.09, 2.2], [3.76, 2.1], [2.82, 2.24], [1.87, 1.92]] };
export const CROWD = (() => {
  const wide = 5, scale = 0.75, high = 2.2 * scale, strips = [];
  for (let s = 0; s < 3; s++) {
    const row = [];
    for (let x = 0.05, n = s * 5; x < wide - 0.4; n++) {
      const group = s < 2 && (n * 7 + s) % 5 === 0, index = group ? n % 4 : (n * 4 + s * 3) % 9, [w, h] = (group ? FIGURES.group : FIGURES.single)[index];
      if (s === 2 && x + w * scale > wide) break;
      row.push({ group, index, pose: (n * 3 + s) % 4, x: +x.toFixed(3), wide: +(w * scale).toFixed(3), high: +(h * scale).toFixed(3) });
      x += w * scale * (s === 2 ? 0.7 : group ? 0.9 : 0.5) + (s === 2 ? 0.1 : 0);
    }
    strips.push(row);
  }
  return { wide, scale, high, strips, sheet: 2048 };
})();
export const ART = { ground: n => `textures/moto_ground_${n}.png`, mound: 'textures/moto_mound.png', side: 'textures/moto_side.png', mud: 'textures/moto_mud.png', cool: 'textures/moto_cool.png', boost: 'textures/moto_boost.png',
  boards: 'textures/moto_boards.png', banners: 'textures/moto_banners.png', numbers: 'textures/moto_numbers.png', crowd: 'textures/moto_crowd.png', stamp: 'textures/moto_art.json' };
/** What the art was drawn from: the scenery says when it has changed since. */
export const stamp = () => crypto.createHash('sha1').update(JSON.stringify([PALETTE, EVENT, BRANDS, TILE, FENCE, GROUND, REPEAT, BOARD, BANNER, MARKERS, CROWD, LANES, LANE, WALL, 2])).digest('hex').slice(0, 12);
export const GROUND_MATERIAL = n => `moto_ground_${n}`;
export { HALF, LANES, LANE, SPAN, LEAD, WALL, LENGTH, laneAt, PIECES, rise };
