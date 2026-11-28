// sky-layout.mjs — what the scenery adds to the model city's layout (tools/sky-table.mjs): the street grid, the
// blocks and their lots (what stands on each and how high it may be without hiding a place for cargo from the
// camera), the canal, the railway, the table's rim and the lamps. The art (tools/sky-art.mjs) and the scenery
// (tools/scene-sky.mjs) read it. Metres on the play square.
import crypto from 'node:crypto';
import { HALF, ALTITUDE, ROOFS, TOWER_RING, PAD, SPIRES, DROPS } from './sky-table.mjs';

export const STOREY = 7, Y = -STOREY * 14;
/** The model's scale: a 3 m storey of a Synty house is half a metre here. */
export const SCALE = 1 / 6;
/** The streets' middles (the same along x and along z), a street's whole width and its roadway's, the central square's radius. */
export const STREETS = [-7.2, 0, 7.2], STREET = 2.4, ROADWAY = 1.5, PLAZA = 3;
/** Along the table's far edges runs a canal, along the two toward the camera a railway: this wide. */
export const EDGE = 1.1;
export const PALETTE = { board: '#e9e4d6', pavement: '#d3cdbd', road: '#5d6068', line: '#f6f3e8', yellow: '#f2b632', plot: '#c9c1ad', grass: '#8fbf6a', grassDark: '#6ea653', water: '#5fb3d9', waterDark: '#3d8fbe',
  plaza: '#e3c9a0', plazaDark: '#c9a878', ballast: '#9a8f80', rail: '#4a4a50', sleeper: '#7a5a3c', ink: '#2b3440', blueprint: '#1f4f8f', blueprintDark: '#163d70', wood: '#8a5a2e', mark: '#ffffff' };
export const rgb = hex => [1, 3, 5].map(i => +(parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(4));
/** The table's rim outside the play square: how wide and how high, and how far its apron hangs on the camera's sides. */
export const RIM = { wide: 0.6, high: 0.22, drop: 1.4 };
/** The lamps over the table: a grid of spots this high over it, no fitting under them. */
export const LAMPS = { high: 12.6, at: [-8.7, 0, 8.7].flatMap(x => [-8.7, 0, 8.7].map(z => [x, z])) };
/** Seat k's tower (Sky.TowerAt). */
export const TOWERS = Array.from({ length: 8 }, (_, k) => { const turn = 2 * Math.PI * (k * 3 % 8) / 8 + 0.3927; return [Math.sin(turn) * TOWER_RING, Math.cos(turn) * TOWER_RING]; });
/** A tower's shaft is this wide; its pad (radius PAD) overhangs it. */
export const SHAFT = 2.3;
/** How high each spire stands. */
export const SPIRE_HEIGHTS = [12.8, 11.2, 11.6, 12.4, 10.6];
/** The play camera looks down from +x +z; a lot may stand no higher than the line from a place for cargo to it. */
export const CAMERA_PITCH = 44, SIGHT_PITCH = 38;
/** Painted sheets: metres wide and high, and the pixels they are drawn at. */
export const MASTERPLAN = { wide: 9, high: 4.5, pixels: [2048, 1024] }, BLUEPRINT = { wide: 3, high: 2, pixels: [1200, 800] }, TITLE = { wide: 7.2, high: 1.2, pixels: [1800, 300] }, SCREEN = { wide: 6.2, high: 2.8, pixels: [1240, 560] };
export const ART = { ground: 'textures/sky_ground.png', masterplan: 'textures/sky_masterplan.png', blueprint: n => `textures/sky_blueprint_${n}.png`, title: 'textures/sky_title.png', screen: 'textures/sky_screen.png', apron: 'textures/sky_apron.png', stamp: 'textures/sky_art.json' };
export const BLUEPRINTS = 3;

const random = (() => { let s = 77031; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; })();
const half = STREET / 2;
/** The blocks' spans between the streets, the same along x and z. */
export const SPANS = [[-HALF + EDGE, STREETS[0] - half], [STREETS[0] + half, STREETS[1] - half], [STREETS[1] + half, STREETS[2] - half], [STREETS[2] + half, HALF - EDGE]].map(s => s.map(v => +v.toFixed(3)));
const nearRect = (x, z, r, lot) => Math.hypot(x - Math.max(lot.x0, Math.min(x, lot.x1)), z - Math.max(lot.z0, Math.min(z, lot.z1))) < r;
/** How high a lot may stand: under the sight lines from every place for cargo toward the camera. */
function sightCap(lot) {
  const rise = Math.tan(SIGHT_PITCH * Math.PI / 180) * Math.SQRT2;
  let cap = ROOFS - 0.1;
  for (const [dx, dz] of DROPS) for (const side of [-0.6, 0, 0.6]) {
    const ox = dx + side * Math.SQRT1_2, oz = dz - side * Math.SQRT1_2;
    const from = Math.max(lot.x0 - ox, lot.z0 - oz, 0), to = Math.min(lot.x1 - ox, lot.z1 - oz);
    if (from < to) cap = Math.min(cap, from * rise + 0.3);
  }
  return +cap.toFixed(2);
}
/** A lot cut back so that it clears every square of half-width `reach` about the given places: null when too little is left. */
function clip(lot, places, reach) {
  if (!lot) return null;
  for (const [x, z] of places) {
    if (lot.x1 <= x - reach || lot.x0 >= x + reach || lot.z1 <= z - reach || lot.z0 >= z + reach) continue;
    const cuts = [{ ...lot, x1: x - reach }, { ...lot, x0: x + reach }, { ...lot, z1: z - reach }, { ...lot, z0: z + reach }].filter(c => Math.min(c.x1 - c.x0, c.z1 - c.z0) >= 0.5);
    if (!cuts.length) return null;
    lot = cuts.reduce((best, c) => (c.x1 - c.x0) * (c.z1 - c.z0) > (best.x1 - best.x0) * (best.z1 - best.z0) ? c : best);
  }
  return { ...lot, x0: +lot.x0.toFixed(2), x1: +lot.x1.toFixed(2), z0: +lot.z0.toFixed(2), z1: +lot.z1.toFixed(2) };
}
const CORNERS = { '0,0': 'civic', '3,0': 'fair', '0,3': 'depot', '3,3': 'park' };
function split([a, b]) {
  const count = b - a > 4 ? 4 : 3, cuts = [a];
  for (let n = 1; n < count; n++) cuts.push(+(a + (b - a) * (n + (random() - 0.5) * 0.24) / count).toFixed(2));
  return [...cuts, b];
}
/** The sixteen blocks: i along x, j along z, their bounds and their lots { x0, z0, x1, z1, use, high }. */
export const BLOCKS = [];
for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
  const [x0, x1] = SPANS[i], [z0, z1] = SPANS[j], block = { i, j, x0, x1, z0, z1, kind: CORNERS[`${i},${j}`] || 'built', lots: [] };
  BLOCKS.push(block);
  if (block.kind !== 'built') { block.lots.push({ x0, x1, z0, z1, use: block.kind, high: 0 }); continue; }
  const xs = split(SPANS[i]), zs = split(SPANS[j]);
  for (let b = 0; b + 1 < zs.length; b++) for (let a = 0; a + 1 < xs.length; a++) {
    const lot = { x0: xs[a], x1: xs[a + 1], z0: zs[b], z1: zs[b + 1], use: 'office', high: 0 }, roll = random(), tall = random();
    const kept = clip(clip(lot, TOWERS, SHAFT / 2 + 0.1), SPIRES, 0.75);
    if (!kept) lot.use = TOWERS.some(([x, z]) => nearRect(x, z, SHAFT, lot)) ? 'tower' : 'spire';
    else if (nearRect(0, 0, PLAZA - 0.15, lot)) lot.use = 'plaza';
    else Object.assign(lot, kept);
    const cap = lot.cap = sightCap(lot);
    if (lot.use !== 'office') ;
    else if (cap < 1.15) lot.use = roll < 0.5 ? 'green' : 'parking';
    else {
      lot.faces = lot.x1 === x1 ? '+x' : lot.z1 === z1 ? '+z' : lot.z0 === z0 ? '-z' : lot.x0 === x0 ? '-x' : null;
      lot.use = roll < 0.07 ? 'green' : lot.faces && roll < 0.5 ? 'terrace' : roll < 0.78 ? 'office' : 'glass';
      lot.high = +Math.min(cap, 1.5 + tall * (ROOFS - 1.65)).toFixed(2);
    }
    block.lots.push(lot);
  }
  // two neighbours along x now and then stand as one wider house
  for (let n = 0; n + 1 < block.lots.length; n++) {
    const a = block.lots[n], b = block.lots[n + 1], built = l => l.high > 0 && l.use !== 'green';
    if (!built(a) || !built(b) || a.z0 !== b.z0 || a.x1 !== b.x0 || random() > 0.4) continue;
    block.lots.splice(n, 2, { ...a, x1: b.x1, high: Math.min(a.high, b.high), faces: b.faces || a.faces });
  }
}
/** Every place for cargo lies on a street or the central square. */
export const strayDrops = () => DROPS.filter(([x, z]) => Math.hypot(x, z) > PLAZA && !STREETS.some(s => Math.abs(x - s) < half - 0.3 || Math.abs(z - s) < half - 0.3));
/** What the art was drawn from: the scenery says when the city has moved since. */
export const stamp = () => crypto.createHash('sha1').update(JSON.stringify([HALF, ALTITUDE, ROOFS, TOWER_RING, PAD, SPIRES, DROPS, STREETS, STREET, ROADWAY, PLAZA, EDGE, PALETTE, BLOCKS, 1])).digest('hex').slice(0, 12);
