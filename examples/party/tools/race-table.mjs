// race-table.mjs — the kart hall's circuit, the one place its layout is written down: the rules (Code/RaceTable.gs,
// which this writes), the scenery (tools/scene-race.mjs imports it) and the effects read the same numbers. Metres on
// the storey's play square (x, z), heights above its floor.
//
// The circuit is a figure of eight driven one way: it passes its own middle twice, once on the floor and once in the
// air, off a ramp, over a gap in which the floor road runs, onto a ramp down. It is laid from straights and arcs: the
// two roads through the crossing are straight, the jump's for RUN metres either side of it, and each loop turns back
// on arcs no tighter than TIGHT. Its centre line is sampled every STEP metres; sample i runs to sample i + 1 and the
// last runs back to the first.
//
//   node examples/party/tools/race-table.mjs      writes Code/RaceTable.gs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const HALF = 13;
// half the road's width, the slow shoulder beyond it, then the tyre wall; a ramp is the road's width at its top and
// opens to the shoulders' over the FUNNEL metres above its foot
export const WIDE = 1.7, SHOULDER = 1.3, FUNNEL = 4.2;
export const STEP = 0.5;
// what a stretch of the circuit is
export const ROAD = 0, RAMP = 1, GAP = 2, BOOST = 3;
// the jump: the ramp up is RAMP_LONG metres to a lip LIP high, GAP_HALF short of the crossing; the ramp down starts
// GAP_HALF past it at LANDING high and is RAMP_LONG metres to the floor
export const RAMP_LONG = 8.5, GAP_HALF = 2.3, LIP = 2.4, LANDING = 1.7;
export const LAPS = 4;

// the figure: where it crosses itself, how far off the z axis both roads run through the crossing (degrees), the
// jump's straight either side of the crossing, and the arcs: the three that meet the long straights and the sweep
// out of the crossing on the floor
export const CROSS = [0, -1.1], SLANT = 29, RUN = 7, TIGHT = 4.05, SWEEP = 5.2;
const slant = SLANT * Math.PI / 180, sin = Math.sin(slant), cos = Math.cos(slant), round = Math.PI - slant;
const OUT = (RUN * sin + (TIGHT - SWEEP) * (1 + cos)) / sin, DOWN = (OUT + RUN) * cos - (SWEEP + TIGHT) * sin, BACK = 2 * (RUN * cos - TIGHT * sin);
// the pieces in the order driven, from the crossing on the floor: [metres] a straight, [radius, radians] an arc
// (above 0 to the right)
const PIECES = [[OUT], [SWEEP, round], [DOWN], [TIGHT, round], [2 * RUN], [TIGHT, -round], [BACK], [TIGHT, -round], [RUN]];
const LAID = [];
{
  let x = CROSS[0], z = CROSS[1], turn = slant, from = 0;
  for (const [a, b] of PIECES) {
    const long = b ? a * Math.abs(b) : a;
    LAID.push({ from, long, x, z, turn, radius: b ? a : 0, side: Math.sign(b || 0) });
    if (b) { const cx = x + Math.cos(turn) * a * Math.sign(b), cz = z - Math.sin(turn) * a * Math.sign(b); turn += b; x = cx - Math.cos(turn) * a * Math.sign(b); z = cz + Math.sin(turn) * a * Math.sign(b); }
    else { x += Math.sin(turn) * a; z += Math.cos(turn) * a; }
    from += long;
  }
}
export const LENGTH = LAID.at(-1).from + LAID.at(-1).long;
/** Where piece n of the circuit begins, metres along the lap. */
export const begins = n => LAID[n].from;
export const JUMP_AT = begins(4) + RUN;
// the start line, on the straight down the table's left; the grid stands behind it
export const START_AT = begins(7) - 0.5;
// boost pads: [metres along the lap, how long]; rows of item boxes: [metres along the lap, each box's metres across the road]
export const PADS = [[begins(3) - 3.1, 3], [JUMP_AT - RAMP_LONG - 3, 3], [begins(8) + 0.4, 3]];
export const BOX_ROWS = [[begins(2) + 0.3, [-1, 0, 1]], [JUMP_AT + RAMP_LONG + 1.2, [-1, 0, 1]], [begins(1) + SWEEP * round * 0.45, [-0.9, 0.9]], [begins(7) + TIGHT * round * 0.5, [-0.9, 0.9]]];

const lap = s => ((s % LENGTH) + LENGTH) % LENGTH;
/** The centre line at s metres along the lap: x, z and the way it runs (unit x, z). */
function line(s) {
  s = lap(s);
  const p = LAID.findLast(q => q.from <= s) || LAID[0], d = s - p.from;
  if (!p.radius) return { x: p.x + Math.sin(p.turn) * d, z: p.z + Math.cos(p.turn) * d, dx: Math.sin(p.turn), dz: Math.cos(p.turn) };
  const turn = p.turn + p.side * d / p.radius, cx = p.x + Math.cos(p.turn) * p.radius * p.side, cz = p.z - Math.sin(p.turn) * p.radius * p.side;
  return { x: cx - Math.cos(turn) * p.radius * p.side, z: cz + Math.sin(turn) * p.radius * p.side, dx: Math.sin(turn), dz: Math.cos(turn) };
}
export const COUNT = Math.round(LENGTH / STEP), SPACING = LENGTH / COUNT;
/** How far s is past the jump's middle, in metres, the short way round. */
export const pastJump = s => { let d = (s - JUMP_AT) % LENGTH; if (d > LENGTH / 2) d -= LENGTH; if (d < -LENGTH / 2) d += LENGTH; return d; };
const ease = t => t * t * (2 - t), smooth = t => { t = Math.min(Math.max(t, 0), 1); return t * t * (3 - 2 * t); };
/** The road's height at s metres along the lap (in the gap: the height a kart would need to be above to be flying it). */
export function height(s) {
  const d = pastJump(s);
  if (d <= -RAMP_LONG || d >= RAMP_LONG) return 0;
  if (d < -GAP_HALF) return LIP * ease((d + RAMP_LONG) / (RAMP_LONG - GAP_HALF));
  if (d > GAP_HALF) return LANDING * ease((RAMP_LONG - d) / (RAMP_LONG - GAP_HALF));
  return 0;
}
/** Half the width of what can be driven on at s: the road and its shoulders, on a ramp its deck (Code/Race.gs's Edge is this less a kart's girth). */
export const reach = s => WIDE + SHOULDER * smooth((Math.abs(pastJump(s)) - (RAMP_LONG - FUNNEL)) / FUNNEL);
export function kind(s) {
  const d = pastJump(s);
  if (Math.abs(d) < GAP_HALF) return GAP;
  if (Math.abs(d) < RAMP_LONG) return RAMP;
  for (const [from, long] of PADS) if (lap(s - from) < long) return BOOST;
  return ROAD;
}
/** The centre line at s metres along the lap: x, z, height, and the way it runs (unit x, z). */
export const at = s => ({ ...line(s), y: height(s) });
/** A point `across` metres to the right of the centre line at s. */
export const beside = (s, across) => { const c = at(s); return { ...c, x: c.x + c.dz * across, z: c.z - c.dx * across }; };
export const SAMPLES = Array.from({ length: COUNT }, (_, i) => { const s = i * SPACING, c = at(s); return [c.x, c.z, c.y, kind(s)]; });
export const BOXES = BOX_ROWS.flatMap(([s, row]) => row.map(across => { const c = beside(s, across); return [c.x, c.z, lap(s), across]; }));
// the grid: eight places in four rows behind the line, staggered
export const GRID = Array.from({ length: 8 }, (_, k) => { const s = START_AT - 1.4 - 1.7 * Math.floor(k / 2) - (k % 2 ? 0.85 : 0), c = beside(s, k % 2 ? 0.85 : -0.85); return [c.x, c.z, Math.atan2(c.dx, c.dz), s]; });

const f = v => (Number.isInteger(v) ? v.toFixed(1) : String(+v.toFixed(4))) + 'f';
const column = (rows, i) => rows.map(r => f(r[i])).join(', ');
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const tight = Math.min(...LAID.filter(p => p.radius).map(p => p.radius));
  const out = `// Generated by tools/race-table.mjs. Do not edit.

/// <summary>The kart hall's circuit: its centre line sampled every Spacing metres (sample i runs to i + 1, the last back to the first), what each stretch is, the item boxes and the grid.</summary>
public static class RaceTable
{
	public const int Count = ${COUNT}, Boxes = ${BOXES.length}, Laps = ${LAPS};
	public const int Road = ${ROAD}, Ramp = ${RAMP}, Gap = ${GAP}, Boost = ${BOOST};
	public const float Half = ${f(HALF)}, Length = ${f(LENGTH)}, Spacing = ${f(SPACING)}, Wide = ${f(WIDE)}, Shoulder = ${f(SHOULDER)}, Funnel = ${f(FUNNEL)}, StartAt = ${f(START_AT)}, JumpAt = ${f(JUMP_AT)}, GapHalf = ${f(GAP_HALF)}, RampLong = ${f(RAMP_LONG)}, Lip = ${f(LIP)}, Landing = ${f(LANDING)};
	public static readonly float[] X = { ${column(SAMPLES, 0)} };
	public static readonly float[] Z = { ${column(SAMPLES, 1)} };
	public static readonly float[] Y = { ${column(SAMPLES, 2)} };
	public static readonly int[] Kind = { ${SAMPLES.map(r => r[3]).join(', ')} };
	public static readonly float[] BoxX = { ${column(BOXES, 0)} };
	public static readonly float[] BoxZ = { ${column(BOXES, 1)} };
	public static readonly float[] BoxAt = { ${column(BOXES, 2)} };
	public static readonly float[] GridX = { ${column(GRID, 0)} };
	public static readonly float[] GridZ = { ${column(GRID, 1)} };
	public static readonly float[] GridTurn = { ${column(GRID, 2)} };
	public static readonly float[] GridAt = { ${column(GRID, 3)} };
}
`;
  fs.writeFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'Code', 'RaceTable.gs'), out);
  const xs = SAMPLES.map(r => r[0]), zs = SAMPLES.map(r => r[1]), past = LAID.at(-1), home = line(LENGTH - 1e-6);
  console.log(`race-table: a lap of ${LENGTH.toFixed(1)} m in ${COUNT} samples, tightest turn ${tight.toFixed(2)} m, reaching ${Math.max(...xs.map(Math.abs)).toFixed(1)} m out along x and z ${Math.min(...zs).toFixed(1)} to ${Math.max(...zs).toFixed(1)}, ` +
    `straight from ${(RUN - GAP_HALF).toFixed(1)} m before the lip to ${(RUN - GAP_HALF).toFixed(1)} m down the landing ramp, jump at ${JUMP_AT.toFixed(1)} m, start at ${START_AT.toFixed(1)} m, ${BOXES.length} item boxes; ` +
    `it closes to ${Math.hypot(home.x - CROSS[0], home.z - CROSS[1]).toFixed(3)} m; pieces ${LAID.map(p => p.long.toFixed(1)).join(' ')}`);
}
