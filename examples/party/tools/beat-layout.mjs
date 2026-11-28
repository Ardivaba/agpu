// beat-layout.mjs — what the scenery adds to the dance floor (tools/beat-table.mjs): a tile's body and how far it drops,
// the pit under the floor, the rim and the wings' raised deck, the stage with its booth, screen and speakers, the rig
// over the floor with its moving heads, the lasers, the mirror ball, the real lamps and the painted signs. The art
// (tools/beat-art.mjs), the scenery (tools/scene-beat.mjs), the tiles' code (Code/BeatPiece.gs) and the effects read it.
// Metres on the play square (x, z), heights above the storey's floor unless a line says otherwise.
//
// The play camera looks square-on from +z, 44 degrees down, from about (0, 36, 40): it sees the floor, the -x wing
// to any height, and of the -z wing only what is under a line from 7 m up at the floor's far edge to 2 m up at the
// back wall; the terrace of the storey above hides the side wing's wall and its last metre and a half from z = -3
// back. `seen( z, h )` says whether a point is under that line.
import crypto from 'node:crypto';
import { HALF, N, TILE, GAP } from './beat-table.mjs';

export const STOREY = 9, Y = -STOREY * 14;
/** Half the square the tiles fill. */
export const FLOOR = N * TILE / 2;
export const BACK = -22;
export const PALETTE = { ink: '#07050d', night: '#120b22', plum: '#2b1649', magenta: '#ff2bd0', cyan: '#22e6ff', violet: '#8a4dff', amber: '#ffb02e', white: '#f6f1ff', steel: '#5d6270' };
export const rgb = hex => [1, 3, 5].map(i => +(parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(4));
export const MAGENTA = [1, 0.17, 0.82], CYAN = [0.13, 0.9, 1], VIOLET = [0.54, 0.3, 1], AMBER = [1, 0.69, 0.18];

/** Whether the play camera has (z, h) in its picture (any x on the floor or the wings). */
export const seen = (z, h) => { const r = (36.4 - h) / (39.9 - z); return r > 0.554 && r < 1.66; };

/** The middle of tile i (row by row from -x, -z), as Beat.TileAt has it. */
export const tileAt = i => [(i % N - (N - 1) / 2) * TILE, (Math.floor(i / N) - (N - 1) / 2) * TILE];
/** A tile: a light box this wide and deep with a steel frame round a glass top; the top is flush with the storey's floor. */
export const TILE_BODY = { wide: TILE - GAP, deep: 0.34, frame: 0.11, glass: TILE - GAP - 0.22 };
/** The glass top is this material: pale and plain, for the light drawn onto it. */
export const TILE_MATERIAL = 'beat_glass';
/** A tile that has dropped all the way (Beat.Tile[i].z = 1) is this far under the floor, tipped this many degrees (Code/BeatPiece.gs: Depth, Tumble). */
export const DROP = { depth: 6.5, tumble: 16 };
/** The pit: its bottom this far down; girders under every seam (this wide, this deep, their tops where the tiles rest), a second run of them `mid` down, a column at every crossing. Built in chunks of two tiles by two. */
export const PIT = { deep: 7, chunk: TILE * 2, beam: 0.2, beamDeep: 0.5, mid: 3.4, column: 0.3 };
/** The rim round the tiles, out to the play square's edge: a steel walkway; a low kerb on the two open sides. */
export const RIM = { wide: HALF - FLOOR, thick: 0.4, kerb: 0.12 };
/** The wings' floor is raised: one step up from the rim, the deck from `from` outward. */
export const DECK = { high: 0.3, step: 0.15, from: HALF + 0.35 };

/** The stage on the far wing: its box, its top. */
export const STAGE = { x0: -8.75, x1: 8.75, z0: -19.9, z1: -14.9, top: DECK.high + 0.58 };
/** The DJ's booth (Synty's, scaled) at the stage's front edge, the DJ behind it. */
export const BOOTH = { x: 0, z: -15.35, scale: 1.25, top: STAGE.top + 1.26 }, DJ = { x: 0, z: -16.2, high: 1.9, riser: 0.3 };
/** The cages at the stage's ends, a dancer in each. */
export const CAGES = [-7.45, 7.45].map(x => ({ x, z: -15.75 }));
/** The LED wall right behind the DJ, facing the floor: a plain panel for the equaliser and the count. It stands on the stage and no higher than the play camera sees under the HUD's round bar (4.4 m at this depth), the DJ before its middle and the count in each half. `centre` is in the world (as the arcade's DISPLAY); `size` is across and up. */
export const SCREEN = { centre: [0, Y + STAGE.top + 0.07 + 1.75, -16.7], size: [16, 3.5], normal: [0, 0, 1], right: [1, 0, 0], up: [0, 1, 0], material: 'beat_screen', entity: 'beat screen' };
/** The mirror ball: its middle and radius. (Three metres toward the stage from the floor's middle, so the play camera has it over the DJ and not over the tiles.) */
export const DISCO_BALL = { at: [0, 12, -3], radius: 0.61 };
/** The rig: a truss 13 m up, two booms from the far beam out over the floor and a cross truss between their ends. */
export const RIG = { high: 13.1, section: 0.6, x: 8, back: -13.4, front: -3 };
/** The totems: truss towers on the deck either side of the stage. */
export const TOTEMS = [-9.5, 9.5].map(x => ({ x, z: -14.35, high: 4.8 }));

const toward = (at, aim) => { const d = aim.map((v, i) => v - at[i]), long = Math.hypot(...d); return d.map(v => +(v / long).toFixed(4)); };
const emitter = (at, aim, on) => ({ at, aim, dir: toward(at, aim), on });
/** The moving heads: where the light leaves each (`at`), the spot on the floor it points at when at rest (`aim`), the unit way from one to the other, what it hangs on. */
export const SPOTS = [
  ...[-5.5, -2.5, 2.5, 5.5].map(x => emitter([x, RIG.high - 0.72, RIG.front], [x * 1.3, 0, 3], 'cross')),
  ...[-1, 1].flatMap(side => [-5.5, -8.5, -11.5].map(z => emitter([side * RIG.x, RIG.high - 1, z], [side * -3.5, 0, z + 5.5], 'boom'))),
  ...TOTEMS.flatMap(t => [emitter([t.x, DECK.high + t.high + 0.5, t.z], [-t.x * 0.45, 0, -2], 'totem'), emitter([t.x - Math.sign(t.x) * 0.5, DECK.high + 2.9, t.z + 0.1], [-t.x * 0.9, 0, 6], 'totem')]),
];
/** The lasers: on the screen's top edge and high on the side wall; `aim` is the middle of the fan each draws on the floor. */
export const LASERS = [
  ...[-6, -2, 2, 6].map(x => emitter([x, SCREEN.centre[1] - Y + SCREEN.size[1] / 2 + 0.35, SCREEN.centre[2] + 0.2], [x * 1.4, 0, 4], 'screen')),
  ...[-6, 5].map(z => emitter([BACK + 0.45, 5.4, z], [4, 0, z * 0.6], 'wall')),
];
/** The strobes: on the totems and at the ends of the screen's top edge. */
export const STROBES = [...TOTEMS.map(t => ({ at: [t.x, DECK.high + 4.2, t.z + 0.42], on: 'totem' })), ...[-7.9, 7.9].map(x => ({ at: [x, SCREEN.centre[1] - Y + SCREEN.size[1] / 2 + 0.4, SCREEN.centre[2] + 0.1], on: 'screen' }))];
/** The speakers: the middle of each cabinet's front, the way it faces, its cone's radius. The stacks stand either side of the stage, the subwoofers in a row before it. */
export const STACKS = [-11.1, 11.1].map(x => ({ x, z: -15.3, scale: 1.6 }));
export const SUBS = { z: -14.25, x: [-6.3, -4.5, -2.7, -0.9, 0.9, 2.7, 4.5, 6.3], scale: 2.2 };
export const SPEAKERS = [
  ...STACKS.flatMap(s => [-0.5, 0.5].flatMap(across => [0, 1].map(up => ({ at: [s.x + across, DECK.high + (up + 0.5) * 1.46 * s.scale, s.z + 0.27 * s.scale + 0.02], facing: [0, 0, 1], radius: 0.36, kind: 'stack' })))),
  ...SUBS.x.map(x => ({ at: [x, DECK.high + 0.56, SUBS.z + 0.55], facing: [0, 0, 1], radius: 0.36, kind: 'sub' })),
];
/** The bar along the side wall: its counter's line, from z0 to z1. */
export const BAR = { x: -19.7, z0: -6.25, z1: 6.25, top: DECK.high + 1.06 };
/** The railing along the side wing's edge: runs [z0, z1] with the ways down between them. */
export const RAILING = { x: -HALF - 0.5, runs: [[-12.5, -5], [-2.5, 5], [7.5, 12.5]] };

/** The real lamps (few: the show is the effects'): [x, height, z], tint, intensity, range, and for a spot its direction and cone. */
export const LAMPS = [
  { at: [-5, 12.4, 3], tint: [0.8, 0.72, 1], intensity: 0.9, range: 24, dir: [0, -1, 0], cone: 0.5, shadows: true },
  { at: [5, 12.4, 3], tint: [0.8, 0.72, 1], intensity: 0.9, range: 24, dir: [0, -1, 0], cone: 0.5, shadows: true },
  { at: [-5, 4.4, -14.2], tint: MAGENTA, intensity: 1.8, range: 9 }, { at: [5, 4.4, -14.2], tint: CYAN, intensity: 1.6, range: 9 },
  { at: [0, 3.4, -15.1], tint: [1, 0.86, 0.7], intensity: 1.3, range: 4.5 },
  { at: [-11.6, 2.6, -16.6], tint: MAGENTA, intensity: 1.2, range: 5 }, { at: [11.6, 2.6, -16.6], tint: CYAN, intensity: 1.2, range: 5 },
  { at: [-18.4, 2.7, -3.8], tint: AMBER, intensity: 1.4, range: 6.5 }, { at: [-18.4, 2.7, 0], tint: MAGENTA, intensity: 1.3, range: 6.5 }, { at: [-18.4, 2.7, 3.8], tint: AMBER, intensity: 1.4, range: 6.5 },
  { at: [-18.6, 2.6, -10], tint: VIOLET, intensity: 1.6, range: 7 }, { at: [-18.4, 2.4, 9.8], tint: [1, 0.55, 0.3], intensity: 1.2, range: 6 }, { at: [-17.6, 2.8, -18.2], tint: [1, 0.8, 0.6], intensity: 1.3, range: 7 },
  { at: [-16.5, 6.4, -4], tint: MAGENTA, intensity: 1.1, range: 11 },
  ...[[-6, -6], [6, -6], [-6, 6], [6, 6]].map(([x, z], n) => ({ at: [x, -0.9, z], tint: n % 2 ? VIOLET : MAGENTA, intensity: 0.7, range: 10, dir: [0, -1, 0], cone: 0.2, pit: true })),
];

/** Names invented for the club. */
export const NAME = 'DOWNBEAT';
/** The painted neon signs: text, metres wide and high, tube colours, and where: the wall it hangs on ('x' the side wall, 'z' the far wall, or a free [x, z] with a yaw), how far along, how high its foot, how far it stands proud of the wall (on the columns that stand 1.3 and -10.3 along either wall: nothing flat on a wall may cross those). */
export const SIGNS = [
  { key: 'name', text: NAME, wide: 10.4, high: 2.6, tone: 'magenta', second: 'cyan', pixels: [1664, 416], wall: 'x', t: 1.3, up: 5.6, proud: 0.9 },
  { key: 'name', wall: 'z', t: 0, up: 6.4, proud: 0.9 },
  { key: 'bar', text: 'LOW END BAR', wide: 6, high: 1.2, tone: 'amber', second: 'magenta', pixels: [1500, 300], wall: 'x', t: 1.3, up: 4, proud: 0.9 },
  { key: 'coat', text: 'COAT CHECK', wide: 2.6, high: 0.6, tone: 'cyan', second: 'white', pixels: [1040, 240], at: [-17.6, -19.15], up: 2.45 },
  { key: 'vip', text: 'VIP', wide: 1.9, high: 1.1, tone: 'violet', second: 'white', pixels: [608, 352], wall: 'x', t: -8.6, up: 2.9 },
  { key: 'drop', text: 'MIND THE DROP', wide: 5.2, high: 0.9, tone: 'cyan', second: 'magenta', pixels: [1560, 270], wall: 'x', t: -6.6, up: 4.6 },
  { key: 'level', text: 'BASS LEVEL 9', wide: 4.4, high: 0.9, tone: 'violet', second: 'cyan', pixels: [1320, 270], wall: 'z', t: -15.6, up: 4.4 },
];
/** The painted posters: metres wide and high, where on the side wall and how high their feet. */
export const POSTER = { wide: 1.3, high: 1.84, pixels: [520, 736] };
export const POSTERS = [
  { key: 0, head: 'DJ FLOORLESS', foot: 'DROPS EVERY BAR', wall: 'x', t: 8.6, up: 1.5 }, { key: 1, head: 'MC GRAVITY', foot: 'ALWAYS WINS', wall: 'x', t: 10.2, up: 1.5 },
  { key: 2, head: 'LAST ONE DANCING', foot: 'FRIDAYS ON 9', wall: 'x', t: -13.75, up: 1.5 }, { key: 3, head: 'THE BIG DROP', foot: 'TILE BY TILE', wall: 'z', t: -11.4, up: 1.4 },
  { key: 1, wall: 'z', t: 9.4, up: 1.4 }, { key: 0, wall: 'z', t: 10.9, up: 1.4 },
];

/** Painted sheets: the files, and the pixels they are drawn at. */
export const ART = { glass: 'textures/beat_glass.png', pit: 'textures/beat_pit.png', pitWall: 'textures/beat_pit_wall.png', rim: 'textures/beat_rim.png', sign: key => `textures/beat_sign_${key}.png`, poster: n => `textures/beat_poster_${n}.png`, stamp: 'textures/beat_art.json' };
export const GLASS = { pixels: [512, 512], cells: 4 }, PIT_FLOOR = { pixels: [1024, 1024] }, PIT_WALL = { pixels: [1024, 896] }, RIM_SHEET = { pixels: [1024, 256] };
/** What the art was drawn from: the scenery says when it has moved since. */
export const stamp = () => crypto.createHash('sha1').update(JSON.stringify([N, TILE, GAP, TILE_BODY, PIT, RIM, PALETTE, NAME, SIGNS, POSTER, POSTERS, GLASS, PIT_FLOOR, PIT_WALL, RIM_SHEET, 1])).digest('hex').slice(0, 12);
