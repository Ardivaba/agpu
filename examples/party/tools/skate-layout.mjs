// skate-layout.mjs — what the scenery adds to the skatepark's table (tools/skate-table.mjs): how each shape is cut
// into pieces and skinned, how thick the rails and the coping are, the decks' back rails, the scoreboard, the
// spotlights and the real lamps, the wings' furniture and the painted sheets. The art (tools/skate-art.mjs), the
// scenery (tools/scene-skate.mjs) and the effects read it. Metres on the play square (x, z), heights above the
// storey's floor unless a line says otherwise.
//
// The play camera looks square-on from +z, 44 degrees down, from about (0, 36, 40): it sees the square, the -x wing
// to any height (its wall only from z = -3 toward the camera: the terrace above hides the rest), and of the -z wing
// only what is under a line from 7 m up at the square's far edge to 2 m up at the back wall. `seen( z, h )` says
// whether a point is under that line. The storey above is the nightclub: its pit hangs to 7 m over this floor
// inside |x|, |z| < 12 until it has fallen, so nothing here stands higher than that inside it.
import crypto from 'node:crypto';
import { HALF, BOX, SLOPE, ROUND, PYRAMID, SHAPES, RAILS, SPAWN, height, rise } from './skate-table.mjs';

export const STOREY = 10, Y = -STOREY * 14, BACK = -22;
export const PALETTE = { concrete: '#bdb6a8', concreteDark: '#a39c8e', concreteLight: '#cfc8ba', ply: '#c79a5e', plyDark: '#a67c45', steel: '#8d939c', ink: '#17161b', white: '#f6f2e6', red: '#e8392f', orange: '#ff7a1a', yellow: '#ffc928',
  teal: '#12a6a0', cyan: '#27cfe8', pink: '#ff3f8e', violet: '#7a4dff', lime: '#9bd23c', navy: '#1b2340', cream: '#f3e8cf' };
export const rgb = hex => [1, 3, 5].map(i => +(parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(4));
/** Names invented for the park, its shop and the boards' makers. */
export const PARK = 'THE DROP', SHOP = 'GRIND HOUSE', BRANDS = ['WOBBLE WHEELS', 'KNEE DEEP', 'GNAR JUICE', 'SLAM DUNK PADS', 'OLLIE OATS', 'BAIL BROS'];

/** Whether the play camera has (z, h) in its picture (any x on the floor or the wings). */
export const seen = (z, h) => { const r = (36.4 - h) / (39.9 - z); return r > 0.554 && r < 1.66; };

// ---- the shapes: their boxes, how they are skinned, how they are cut ----
const axis = s => { if (Math.abs(Math.abs(s[3]) + Math.abs(s[4]) - 1) > 1e-6 || Math.abs(s[3] * s[4]) > 1e-6) throw new Error(`skate-layout: the ${s[9]} does not rise along x or z`); return s[3] ? 'x' : 'z'; };
/** Where a shape's curve ends and its flat top begins, metres in from its foot. */
export const lipOf = s => s[0] === ROUND ? Math.sqrt(Math.max(s[8] * s[8] - (s[8] - Math.min(s[7], s[8])) ** 2, 0)) : s[0] === SLOPE ? s[8] : 0;
/** The length of a shape's surface from its foot to t metres in. */
export const arc = (s, t) => { const run = s[8], lip = lipOf(s), in_ = Math.min(Math.max(t, 0), lip); return (s[0] === ROUND ? run * Math.asin(in_ / run) : s[0] === SLOPE ? in_ * Math.hypot(1, s[7] / run) : 0) + Math.max(t - lip, 0); };
/** A shape's own frame at (x, z): `along` from its foot (0) to its back (long), `across` from its left to its right as it is looked at from its foot (0 .. 2 wide). */
export const local = (s, x, z) => ({ along: (x - s[1]) * s[3] + (z - s[2]) * s[4] + s[5] / 2, across: (x - s[1]) * -s[4] + (z - s[2]) * s[3] + s[6] });
const skinOf = s => s[0] === ROUND || (s[0] === SLOPE && s[6] >= 3) ? 'concrete' : s[0] === BOX ? 'ledge' : 'ply';
/** Every shape as the others find it: its name, its number (Skate.Spot), its box on the floor and its height; `skin` is what it is made of, `cuts` how many pieces it is. */
export const BOXES = SHAPES.map((s, index) => {
  const way = axis(s), reach = s[0] === PYRAMID ? s[8] : 0, a = s[5] / 2 + reach, b = s[6] + reach;
  const box = way === 'x' ? { x0: s[1] - a, x1: s[1] + a, z0: s[2] - b, z1: s[2] + b } : { x0: s[1] - b, x1: s[1] + b, z0: s[2] - a, z1: s[2] + a };
  return { name: s[9], index, kind: s[0], ...box, high: s[7], way, skin: skinOf(s), cuts: s[0] === PYRAMID || s[6] * 2 < 8 ? 1 : Math.round(s[6] * 2 / 5.6) };
});
const under = (x, z) => SHAPES.findIndex(s => [[0, 0], [0.06, 0], [-0.06, 0], [0, 0.06], [0, -0.06]].some(([a, b]) => rise(s, x + a, z + b) > 0.05));
/** Every rail likewise: its number follows the shapes'; `coping` is the pipe whose lip it lies on, `on` the shape it stands on (-1: none, the floor). `top` is the height that is ground on; the bar's middle is `RAIL.radius` under it. */
export const RAIL_BOXES = RAILS.map((r, i) => ({ name: r[5], index: SHAPES.length + i, from: [r[0], r[1]], to: [r[2], r[3]], top: r[4], x0: Math.min(r[0], r[2]) - 0.12, x1: Math.max(r[0], r[2]) + 0.12, z0: Math.min(r[1], r[3]) - 0.12, z1: Math.max(r[1], r[3]) + 0.12,
  coping: SHAPES.findIndex(s => s[0] === ROUND && Math.abs(rise(s, (r[0] + r[2]) / 2, (r[1] + r[3]) / 2) - r[4]) < 0.02 && Math.abs(r[4] - s[7]) < 0.02), on: under((r[0] + r[2]) / 2, (r[1] + r[3]) / 2) }));
/** A rail is a round bar this thick on square posts; a pipe's coping is a thicker one lying on its lip. */
export const RAIL = { radius: 0.035, post: 0.05, every: 1.5, foot: 0.16 }, COPING = { radius: 0.045 };
/** The decks' back rails: Synty's ramp railing, a piece this long, this far in from the deck's back edge. */
export const DECK_RAIL = { piece: 2.5, high: 1.09, inset: 0.09 };
/** The floor: six plates by six. */
export const PLATES = 6, PLATE = HALF * 2 / PLATES;

// ---- the scoreboard, the spotlights, the lamps ----
/** The scoreboard: a plain glowing panel on a truss frame in the side wing, over the lounge, tipped back to face the play camera (behind the far deck the HUD's round bar lies across it and the picture's top edge cuts it). `centre` is in the world; `size` across and up its face; `lean` is how many degrees its top is tipped away from +z. */
export const SCREEN = (() => { const lean = 30, a = lean * Math.PI / 180; return { centre: [-17.3, Y + 3.5, -3.7], size: [5.7, 1.9], lean, normal: [0, +Math.sin(a).toFixed(4), +Math.cos(a).toFixed(4)], right: [1, 0, 0], up: [0, +Math.cos(a).toFixed(4), -Math.sin(a).toFixed(4)], material: 'skate_screen', entity: 'skate screen' }; })();
/** Its frame: two legs of truss behind it, `x` either side of its middle, and a beam between their tops. */
export const FRAME = { x: 1.9, z: SCREEN.centre[2] - 0.85, top: 4.7, section: 0.4 };
/** Truss totems on the side wing, a spotlight pair on each. */
export const TOTEMS = [-6.2, 7.4].map(z => ({ x: -14.9, z, high: 6 }));
const toward = (at, aim) => { const d = aim.map((v, i) => v - at[i]), long = Math.hypot(...d); return d.map(v => +(v / long).toFixed(4)); };
const emitter = (at, aim, on, swing) => ({ at, aim, dir: toward(at, aim), on, swing });
/** The bar the overhead spotlights hang on: under the beam that carries the storey above, along the far edge. */
export const RIG = { z: -12.72, high: 12.5, x0: -11, x1: 11 };
/** The spotlights: where the light leaves each (`at`), the spot on the floor it points at when at rest (`aim`), the unit way between them, what it hangs on, and how many degrees off that way it can turn (each reaches the whole square). */
export const SPOTLIGHTS = [
  ...[-9.5, -5.7, -1.9, 1.9, 5.7, 9.5].map(x => emitter([x, RIG.high - 0.42, RIG.z], [x * 0.85, 0, -3 + Math.abs(x) * 0.25], 'rig', 75)),
  ...TOTEMS.flatMap(t => [-0.32, 0.32].map(off => emitter([t.x + 0.3, t.high - 0.05, t.z + off], [-3.5 + off * 14, 0, t.z * 0.7 + off * 9], 'totem', 60))),
];
/** May a spotlight be turned onto (x, z) of the floor. */
export const reaches = (spot, x, z, h = 0) => { const d = toward(spot.at, [x, h, z]); return d[0] * spot.dir[0] + d[1] * spot.dir[1] + d[2] * spot.dir[2] > Math.cos(spot.swing * Math.PI / 180); };
const WARM = [1, 0.93, 0.8], AMBER = [1, 0.66, 0.24], PINK = [1, 0.3, 0.6], CYAN = [0.3, 0.85, 1], LIME = [0.7, 1, 0.35];
/** The real lamps: the key is a skylight's worth of warm spots straight down from 12.4 m, one over every place skaters leave the ground, so a shadow lies under whoever is in the air; the rest fill the faces that look at the camera and colour the wings, without shadows. */
export const LAMPS = [
  ...[[-7.5, -11.4], [0.5, -11.4], [8.5, -11.4], [-11.4, -3.6], [-11.4, 5.4], [1, 2.6], [8.6, 3.2]].map(([x, z]) => ({ at: [x, 12.4, z], tint: WARM, intensity: 1.3, range: 21, dir: [0, -1, 0], cone: 0.64, shadows: true, radius: 0.3 })),
  // (nothing straight overhead lights a face that looks at the camera: two wide lamps out past the open side do, without a fitting and without shadows)
  ...[-7, 7].map(x => ({ at: [x, 9, 16.5], tint: [1, 0.95, 0.88], intensity: 0.85, range: 38, dir: [0, -0.5, -0.866], cone: 0.36, radius: 0.3 })),
  { at: [0, 2.6, -14.9], tint: PINK, intensity: 1.2, range: 7 }, { at: [-9, 4.6, -15.4], tint: WARM, intensity: 1.3, range: 9 }, { at: [9, 4.6, -15.4], tint: WARM, intensity: 1.3, range: 9 },
  { at: [-18.6, 3, 8.4], tint: AMBER, intensity: 1.6, range: 8 }, { at: [-18.4, 2.8, 1.2], tint: CYAN, intensity: 1.3, range: 7.5 }, { at: [-17.6, 2.6, -8.6], tint: [1, 0.5, 0.45], intensity: 1.2, range: 6.5 },
  { at: [-17.4, 3.4, -17.4], tint: LIME, intensity: 1.1, range: 8 },
];
/** The grandstand on the far wing: Synty's bleachers side by side. */
export const GRANDSTAND = { x0: -12.5, x1: 12.5, z0: -21.7, z1: -16.1, high: 3.9 };
/** What stands tall enough to hide something from the play camera: every shape (its box and height), the decks' rails, the scoreboard and the totems. */
export const OCCLUDERS = [
  ...BOXES.map(b => ({ name: b.name, x0: b.x0, z0: b.z0, x1: b.x1, z1: b.z1, low: 0, high: b.high })),
  ...BOXES.filter(b => b.kind === ROUND).map(b => ({ name: b.name + ' deck rail', ...(b.way === 'z' ? { x0: b.x0, x1: b.x1, z0: -HALF, z1: -HALF + 0.2 } : { x0: -HALF, x1: -HALF + 0.2, z0: b.z0, z1: b.z1 }), low: b.high, high: b.high + DECK_RAIL.high })),
  { name: 'scoreboard', x0: SCREEN.centre[0] - SCREEN.size[0] / 2 - 0.2, x1: SCREEN.centre[0] + SCREEN.size[0] / 2 + 0.2, z0: FRAME.z - 0.3, z1: SCREEN.centre[2] + SCREEN.size[1] / 2, low: SCREEN.centre[1] - Y - SCREEN.size[1] / 2 - 0.1, high: FRAME.top },
  ...TOTEMS.map(t => ({ name: 'totem', x0: t.x - 0.3, x1: t.x + 0.3, z0: t.z - 0.3, z1: t.z + 0.3, low: 0, high: t.high + 0.7 })),
  { name: 'grandstand', ...GRANDSTAND, low: 0 },
];

// ---- the painted sheets ----
/** The floor's sheet covers the square, seen from above with -z up; the tops of the low shapes (not the pipes) are painted on it where they stand, and wear the same picture. */
export const GROUND = { pixels: 3072 };
/**
 * A pipe's surface unrolled, its length across and from its foot (bottom) over the lip to the deck's back (top): `wide` by `deep` metres, painted as one and
 * cut into a square sheet a piece of the pipe, `side` metres a side with the piece in its top left. (Every sheet here is square, a metre as many pixels across
 * as down: the renderer picks a sheet's sharpness as if it were, and a long one comes out blurred.)
 */
export const PIPES = SHAPES.map((s, i) => { if (s[0] !== ROUND) return null; const deep = arc(s, s[5]), span = s[6] * 2 / BOXES[i].cuts; return { shape: i, wide: s[6] * 2, deep, cuts: BOXES[i].cuts, span, side: Math.max(span, deep), pixels: 1024 }; }).filter(Boolean);
/** The faces that look at the camera (+z): one sheet for them all, each face a strip `wide` by `high` metres at `at` pixels in it. */
export const FRONT_SCALE = 160;
export const FRONTS = (() => { let y = 0; return BOXES.filter(b => b.kind !== PYRAMID && b.z1 < HALF - 0.01 && (b.way === 'x' || SHAPES[b.index][4] > 0)).map(b => { const f = { shape: b.index, x0: b.x0, wide: b.x1 - b.x0, high: b.high, at: [0, y] }; y += Math.ceil(b.high * FRONT_SCALE) + 8; return f; }); })();
export const FRONT_PIXELS = [1024, 2 ** Math.ceil(Math.log2(FRONTS.reduce((m, f) => Math.max(m, f.at[1] + f.high * FRONT_SCALE), 0)))];
/** The hung sheets: metres wide and high and the pixels they are drawn at; each is saved in the top left of a square of its longer side. */
export const TITLE = { wide: 9, high: 2.25, pixels: [1024, 256] }, SHOPSIGN = { wide: 5.2, high: 1.3, pixels: [1024, 256] }, RULES = { wide: 2.2, high: 3, pixels: [660, 900] }, MURAL = { wide: 16, high: 4.6, pixels: [2048, 589] };
/** The makers' boards: one a maker, stacked down one square sheet `side` metres a side. */
export const BOARD = { wide: 2.4, high: 0.7, pixels: [768, 224], side: Math.max(2.4, 0.7 * BRANDS.length), sheet: 1024 };
/** The part of its square a hung sheet fills: [across, down]. */
export const fills = s => [s.wide / Math.max(s.wide, s.high), s.high / Math.max(s.wide, s.high)];
/** Synty's own graffiti (POLYGON Palm City's decals), sprayed onto the sheets. */
export const GRAFFITI = [...Array.from({ length: 17 }, (_, n) => `Decal_Graffiti_${String(n + 1).padStart(2, '0')}`), 'Decal_Graffiti_Big_01', 'Decal_Graffiti_Big_02', 'Decal_Graffiti_Big_03'];
export const ART = { ground: 'textures/skate_ground.png', pipe: (i, cut) => `textures/skate_pipe_${i}_${cut}.png`, fronts: 'textures/skate_fronts.png', concrete: 'textures/skate_concrete.png', ply: 'textures/skate_ply.png',
  title: 'textures/skate_title.png', shop: 'textures/skate_shop.png', rules: 'textures/skate_rules.png', boards: 'textures/skate_boards.png', mural: n => `textures/skate_mural_${n}.png`, wing: 'textures/skate_wing.png',
  stamp: 'textures/skate_art.json' };
/** What the art was drawn from: the scenery says when the park has moved since. */
export const stamp = () => crypto.createHash('sha1').update(JSON.stringify([SHAPES, RAILS, SPAWN, PALETTE, PARK, SHOP, BRANDS, GROUND, PIPES, FRONTS, TITLE, SHOPSIGN, RULES, BOARD, MURAL, GRAFFITI, 2])).digest('hex').slice(0, 12);
/** The floor's painted top is this material (the storey's own level); the low shapes' tops wear the same picture under another name, the pipes their own. */
export const GROUND_MATERIAL = 'skate_ground', TOP_MATERIAL = 'skate_top', PIPE_MATERIAL = (i, cut) => `skate_pipe_${i}_${cut}`;
export { HALF, SHAPES, RAILS, SPAWN, height };
