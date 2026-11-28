// race-layout.mjs — what the scenery adds to the kart hall's circuit (tools/race-table.mjs): the floor's extent, where
// the tyre walls can stand (not where another stretch of the circuit runs), the ramps' rails and legs, the start
// gantry and its five lamps, the grandstand, the lamps and the painted sheets. The art (tools/race-art.mjs), the
// scenery (tools/scene-race.mjs) and the effects read it. Metres on the play square, heights above the storey's floor.
import crypto from 'node:crypto';
import { HALF, WIDE, SHOULDER, FUNNEL, RAMP_LONG, GAP_HALF, LIP, LANDING, LENGTH, JUMP_AT, START_AT, GRID, BOXES, SAMPLES, ROAD, RAMP, GAP, BOOST, at, beside, height, kind, reach } from './race-table.mjs';

export const STOREY = 8, Y = -STOREY * 14;
/** The circuit's shoulders reach past the play square along x: the painted floor is this wide either way (and HALF along z). */
export const GX = 14.6;
export { JUMP_AT };
/** The floor road runs from the landing ramp's foot round to the first ramp's foot. */
export const FLOOR_FROM = JUMP_AT + RAMP_LONG, FLOOR_TO = JUMP_AT - RAMP_LONG + LENGTH;
export const PALETTE = { concrete: '#b8b2a6', concreteDark: '#9d978b', asphalt: '#2b2d33', asphaltLight: '#3a3c44', shoulder: '#2f8a57', shoulderDark: '#27734a', white: '#f5f2e8', red: '#e23a2e', yellow: '#ffc531', orange: '#ff7a1a',
  cyan: '#27d3e6', pink: '#ff3d8b', ink: '#15161a', navy: '#1c2540', teal: '#16a3a0', cream: '#f4ead2' };
export const rgb = hex => [1, 3, 5].map(i => +(parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(4));
/** Sponsors invented for the hall. */
export const SPONSORS = ['NITRO NOODLE', 'BANANA OIL', 'SPARK SODA', 'PIT STOP PIZZA', 'TURBO TOAST', 'ZOOMY TYRES'];

const lap = s => ((s % LENGTH) + LENGTH) % LENGTH;
/** How far apart two places on the lap are, the short way. */
export const apart = (a, b) => { const d = lap(a - b); return Math.min(d, LENGTH - d); };
const FINE = 0.25, LINE = Array.from({ length: Math.round(LENGTH / FINE) }, (_, i) => { const s = i * LENGTH / Math.round(LENGTH / FINE), c = at(s), k = kind(s); return { s, x: c.x, z: c.z, floor: k === ROAD || k === BOOST }; });
/** How far (x, z) is from the centre line of the circuit's other stretches: those more than `skip` metres round the lap from s; o.floor: the floor road only, o.raised: the ramps and the gap only. */
export function clear(x, z, s, skip = 7, o = {}) {
  let best = 1e9;
  for (const p of LINE) { if ((o.floor && !p.floor) || (o.raised && p.floor) || apart(p.s, s) < skip) continue; best = Math.min(best, Math.hypot(p.x - x, p.z - z)); }
  return best;
}
/** How sharply the circuit turns at s (1 / metres): above 0 to the side `beside` calls positive. */
export const bend = s => { const a = at(s - 0.4), b = at(s + 0.4); return -Math.atan2(a.dx * b.dz - a.dz * b.dx, a.dx * b.dx + a.dz * b.dz) / 0.8; };

/** The tyre wall: its middle this far from the centre line, a piece this long, high and thick. */
export const WALL = { across: WIDE + SHOULDER + 0.24, long: 1.29, high: 0.48, thick: 0.46 };
/** The wall's pieces round the floor road, both sides: { x, z, yaw (degrees), side, s, run }. A run is unbroken; none stands where another stretch passes. */
export const WALLS = [];
{
  let run = 0;
  for (const side of [-1, 1]) {
    const edge = s => beside(s, side * WALL.across);
    let from = edge(FLOOR_FROM), fromS = FLOOR_FROM, open = false;
    for (let s = FLOOR_FROM; s < FLOOR_TO; s += 0.02) {
      const p = edge(s);
      if (Math.hypot(p.x - from.x, p.z - from.z) < WALL.long) continue;
      const mid = edge((s + fromS) / 2), free = [from, mid, p].every(q => clear(q.x, q.z, (s + fromS) / 2, 7, { floor: true }) > WIDE + SHOULDER + 0.5 && clear(q.x, q.z, (s + fromS) / 2, 7, { raised: true }) > WIDE + 0.75);
      if (free) { if (!open) { run++; open = true; } WALLS.push({ x: (from.x + p.x) / 2, z: (from.z + p.z) / 2, yaw: Math.atan2(p.x - from.x, p.z - from.z) * 180 / Math.PI, side, s: (s + fromS) / 2, run }); }
      else open = false;
      from = p; fromS = s;
    }
    run++;
  }
}
/** The ramps: `sign` -1 the way up to the lip, 1 the way down from the landing. d is metres past the jump's middle. */
export const RAMPS = [{ sign: -1, from: -RAMP_LONG, to: -GAP_HALF, top: LIP }, { sign: 1, from: GAP_HALF, to: RAMP_LONG, top: LANDING }];
/** A ramp's deck is this thick; its rails stand this far outside the deck's edge and this high over it. */
export const DECK = 0.14, RAIL = { out: 0.08, high: 0.42 };
/** Half the width of a ramp's deck d metres past the jump's middle: the road's at its top, the shoulders' at its foot. */
export const span = d => reach(JUMP_AT + d);
/** The deck's height d metres past the jump's middle (the table's own, to the very edge of the gap). */
export const deck = d => height(JUMP_AT + Math.sign(d) * Math.max(Math.abs(d), GAP_HALF + 1e-4));
/** May a leg stand at (x, z) beside the ramp at s: clear of the floor road and its shoulder. */
export const footing = (x, z, s) => clear(x, z, s, 9, { floor: true }) > WIDE + SHOULDER + 0.3;

/** The start gantry: over the line, its legs outside the tyre walls, its beam between `under` and `top`. */
const line = at(START_AT);
export const GANTRY = { s: START_AT, x: line.x, z: line.z, yaw: Math.atan2(line.dx, line.dz) * 180 / Math.PI, legs: [-1, 1].map(side => { const p = beside(START_AT, side * (WALL.across + 0.7)); return [p.x, p.z]; }), under: 2.55, top: 3.1, section: 0.55 };
/** The five start lamps under the beam, seen from the grid: [x, height, z], the way they face (unit x, z) and a lamp's radius. */
export const START_LAMPS = [-1.3, -0.65, 0, 0.65, 1.3].map(across => { const p = beside(START_AT, across); return [+(p.x - line.dx * 0.34).toFixed(3), 2.2, +(p.z - line.dz * 0.34).toFixed(3)]; });
export const START_LAMP_FACING = [-line.dx, -line.dz], START_LAMP_RADIUS = 0.13;
/** The lamps' housing: a board this wide and high about the middle lamp, this thick. */
export const START_BOARD = { wide: 3.5, high: 0.62, thick: 0.16 };

/** The grandstand on the far wing, its crowd facing the circuit: the box it fills. */
export const GRANDSTAND = { x0: -12.5, x1: 12.5, z0: -21.7, z1: -16.1, high: 3.9 };
/** The key lamps over the circuit: spots this high, no fitting under them. */
export const LAMPS = { high: 12.4, at: [-9.6, 0, 9.6].flatMap(x => [-5.6, 5.6].map(z => [x, z])) };
/** The light poles along the circuit's far sides (bunting runs between their heads): [x, z], and how high their heads are. */
export const POLES = { high: 5.1, far: [-12.6, -4.2, 4.2, 12.6].map(x => [x, -13.4]), side: [-9.6, -3.2, 3.2, 9.6].map(z => [-15.9, z]) };
/** What stands tall enough to hide a kart from the play camera (it looks from +z, square on): boxes x0, z0, x1, z1 and their height. */
export const OCCLUDERS = [
  { name: 'gantry beam', x0: Math.min(...GANTRY.legs.map(l => l[0])), x1: Math.max(...GANTRY.legs.map(l => l[0])), z0: GANTRY.z - 0.4, z1: GANTRY.z + 0.4, low: GANTRY.under - START_BOARD.high, high: GANTRY.top },
  { name: 'tyre wall', high: WALL.high }, { name: 'ramp rail', high: RAIL.high },
  { name: 'grandstand', ...GRANDSTAND },
];

/** The middle of each loop's infield, where its pit stands: the spot furthest from the road, and how far that is. */
export const PITS = [1, -1].map(side => {
  let best = { x: side * 5, z: 0, room: 0 };
  for (let x = 2; x < 9; x += 0.1) for (let z = -6; z < 4; z += 0.1) { const room = Math.min(...LINE.map(p => Math.hypot(p.x - side * x, p.z - z))); if (room > best.room) best = { x: +(side * x).toFixed(2), z: +z.toFixed(2), room }; }
  return best;
});
/**
 * Painted sheets: metres wide and high, and the pixels they are drawn at. Every sheet is saved square, a metre as
 * many pixels across as down, the picture in its top left: the renderer blurs any other. The floor's covers GX
 * either way along x and z; a ramp's deck is seen from above, its foot at the top of the sheet and its middle down
 * the sheet's; the sponsors' boards are stacked three a sheet.
 */
export const GROUND = { side: 3072 }, RAMP_DECK = { metres: RAMP_LONG - GAP_HALF, side: 1024 };
export const TITLE = { wide: 10.4, high: 2.08, pixels: [2000, 400] }, MAP = { wide: 6.4, high: 4.4, pixels: [1280, 880] }, RECORDS = { wide: 4.2, high: 4.4, pixels: [840, 880] }, BOARD = { wide: 2.6, high: 0.8, pixels: [832, 256], stack: 3 }, SCREEN = { wide: 2.2, high: 1.2, pixels: [880, 480] };
/** The part of its square a sheet's picture fills: [across, down]. */
export const filled = sheet => { const side = Math.max(...sheet.pixels); return [sheet.pixels[0] / side, sheet.pixels[1] / side]; };
export const ART = { ground: 'textures/race_ground.png', ramp: sign => `textures/race_ramp_${sign < 0 ? 'up' : 'down'}.png`, hazard: 'textures/race_hazard.png', title: 'textures/race_title.png', map: 'textures/race_map.png', records: 'textures/race_records.png',
  boards: n => `textures/race_boards_${n}.png`, screen: 'textures/race_screen.png', concrete: 'textures/race_concrete.png', stamp: 'textures/race_art.json' };
/** What the art was drawn from: the scenery says when the circuit has moved since. */
export const stamp = () => crypto.createHash('sha1').update(JSON.stringify([SAMPLES, BOXES, GRID, START_AT, WIDE, SHOULDER, RAMP_LONG, GAP_HALF, LIP, LANDING, GX, PALETTE, SPONSORS, WALL, FUNNEL, PITS, 2])).digest('hex').slice(0, 12);
/** The floor's painted top is this material (the storey's own level); the ramps' decks are these. */
export const GROUND_MATERIAL = 'race_ground', RAMP_MATERIAL = sign => `race_ramp_${sign < 0 ? 'up' : 'down'}`;
