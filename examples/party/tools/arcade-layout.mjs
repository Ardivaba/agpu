// arcade-layout.mjs — what the scenery adds to the pinball table's layout (tools/arcade-table.mjs): the playfield's
// lamp windows (INSERTS), the backbox and its display, the slingshots' triangles. The art (tools/arcade-art.mjs),
// the scenery (tools/scene-arcade.mjs) and the lamps' code (Code/ArcadeArt.gs, written by the art tool) all read it.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { HALF, LANE, MIDDLE, BALL, BUMPERS, FLIPPERS, RAILS, TARGETS, DRAIN, PLUNGER } from './arcade-table.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const STOREY = 5, Y = -STOREY * 14;
export const PALETTE = { ink: '#15102b', cream: '#fff4dc', yellow: '#ffc208', pink: '#e840c2', teal: '#33e6db' };
export const rgb = hex => [1, 3, 5].map(i => +(parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(4));

/** The seats' colours, as Party.Colour has them. */
export const SEATS = (() => {
  const text = fs.readFileSync(path.join(root, 'Code/Party.gs'), 'utf8'), body = /Vector3 Colour\( int who \) =>([\s\S]*?);/.exec(text);
  const found = body ? [...body[1].matchAll(/new Vector3\( ([\d.]+)f?, ([\d.]+)f?, ([\d.]+)f? \)/g)].map(m => [+m[1], +m[2], +m[3]]) : [];
  return found.length === 8 ? found : [[1, 0.26, 0.21], [0.13, 0.59, 0.95], [1, 0.76, 0.03], [0.3, 0.82, 0.35], [0.91, 0.25, 0.76], [1, 0.5, 0.1], [0.2, 0.9, 0.86], [0.62, 0.4, 1]];
})();

/** The middle of the lower table: the lift's button, a wedge a seat round it, an arc of floor lamps (one a rollover pad) above. */
export const CLUSTER = { x: MIDDLE, z: 6, button: 1.05, wedge: [1.3, 2], arc: 2.55, lamp: 0.3, sweep: 25 };
/** A rollover pad: its star button, the ring of lamps round it, the painted plate under both. */
export const PAD = { button: 0.62, ring: 1.1, lamp: 0.22, lamps: 8, plate: 1.42 };
/** A bumper's bullseye, in bumper radii: the ring that flashes, the painted plate. */
export const BULLSEYE = { ring: [1.25, 1.42], plate: 1.62 };
/** A slingshot's triangle: its kicking face (the rail) and the corner behind it. */
export const SLINGS = RAILS.map((r, i) => ({ rail: i, a: [r[0], r[1]], b: [r[2], r[3]], c: [r[0], r[3]] })).filter(s => RAILS[s.rail][4]);

/** The backbox on the -z wing: its face looks down the table (+z). */
export const BACKBOX = { x: 0, wide: 24, high: 9, deep: 1.3, face: -HALF - 1.4 };
/**
 * The dot-matrix display at the backbox's foot, on the face of the playfield's top wall and as high again above it:
 * its middle, its size (along +x, up), the way it faces, its material and entity. The play camera sees nothing
 * higher there under the HUD's bar, and from further back the wall hides everything under its cap.
 */
export const DISPLAY = { centre: [0, Y + 1.7, -HALF + 0.1], size: [16, 3], normal: [0, 0, 1], right: [1, 0, 0], up: [0, 1, 0], material: 'arcade_display', entity: 'arcade display' };

const COLOURS = [rgb(PALETTE.teal), rgb(PALETTE.pink), rgb(PALETTE.yellow)];
function inserts() {
  const list = [], C = CLUSTER;
  TARGETS.forEach(([x, z], i) => {
    for (let k = 0; k < PAD.lamps; k++) { const a = (k + 0.5) * 2 * Math.PI / PAD.lamps; list.push({ kind: 'pad', of: i, index: k, x: x + Math.sin(a) * PAD.ring, z: z - Math.cos(a) * PAD.ring, r: PAD.lamp, turn: a, colour: COLOURS[i % 3] }); }
  });
  BUMPERS.forEach(([x, z, r], i) => list.push({ kind: 'bullseye', of: i, index: 0, x, z, r: r * BULLSEYE.ring[1], inner: r * BULLSEYE.ring[0], turn: 0, colour: rgb(PALETTE.cream) }));
  list.push({ kind: 'button', of: 0, index: 0, x: C.x, z: C.z, r: C.button, turn: 0, colour: rgb(PALETTE.yellow) });
  for (let k = 0; k < 8; k++) list.push({ kind: 'wedge', of: k, index: k, x: C.x, z: C.z, r: C.wedge[1], inner: C.wedge[0], turn: (k + 0.5) * Math.PI / 4, colour: SEATS[k] });
  TARGETS.forEach((_, i) => {
    const a = (i - (TARGETS.length - 1) / 2) * C.sweep * Math.PI / 180;
    list.push({ kind: 'floor', of: i, index: i, x: C.x + Math.sin(a) * C.arc, z: C.z - Math.cos(a) * C.arc, r: C.lamp, turn: a, colour: rgb(PALETTE.teal) });
  });

  // chains of arrows along the shot lines: from the button to the pads nearest it, from each pad to the bumpers nearest it
  const features = [...BUMPERS.map(([x, z, r]) => ({ x, z, clear: r * BULLSEYE.plate + 0.3 })), ...TARGETS.map(([x, z]) => ({ x, z, clear: PAD.plate + 0.3 })), { x: C.x, z: C.z, clear: C.arc + C.lamp + 0.3 }];
  const bumper = i => features[i], pad = i => features[BUMPERS.length + i], hub = features[features.length - 1];
  const nearest = (from, many, count) => many.map((f, i) => [Math.hypot(f.x - from.x, f.z - from.z), i]).sort((a, b) => a[0] - b[0]).slice(0, count).map(e => many[e[1]]);
  const links = [], linked = new Set();
  const link = (a, b) => { const [lo, hi] = a.z > b.z ? [a, b] : [b, a], key = features.indexOf(lo) + ':' + features.indexOf(hi); if (!linked.has(key)) { linked.add(key); links.push([lo, hi]); } };
  for (const p of nearest(hub, TARGETS.map((_, i) => pad(i)), 3)) link(hub, p);
  TARGETS.forEach((_, i) => { for (const b of nearest(pad(i), BUMPERS.map((_, k) => bumper(k)), 2)) link(pad(i), b); });
  const solid = [...FLIPPERS.map(f => ({ x: f[0], z: f[1], clear: 1.1 }))];
  const railClear = (x, z) => RAILS.every(([x0, z0, x1, z1]) => { const dx = x1 - x0, dz = z1 - z0, t = Math.max(0, Math.min(1, ((x - x0) * dx + (z - z0) * dz) / (dx * dx + dz * dz))); return Math.hypot(x - x0 - dx * t, z - z0 - dz * t) > 0.75; });
  let chain = 0;
  for (const [from, to] of links) {
    const far = Math.hypot(to.x - from.x, to.z - from.z), dx = (to.x - from.x) / far, dz = (to.z - from.z) / far, room = far - from.clear - to.clear, count = Math.floor(room / 0.95);
    let placed = 0;
    for (let k = 0; k < count; k++) {
      const along = from.clear + (room - (count - 1) * 0.95) / 2 + k * 0.95, x = from.x + dx * along, z = from.z + dz * along;
      if (![...features, ...solid].every(f => f === from || f === to || Math.hypot(f.x - x, f.z - z) > f.clear + 0.3) || !railClear(x, z)) continue;
      if (list.some(o => o.kind === 'arrow' && Math.hypot(o.x - x, o.z - z) < 0.85)) continue;
      list.push({ kind: 'arrow', of: chain, index: placed++, x, z, r: 0.34, turn: Math.atan2(dx, -dz), colour: COLOURS[(chain + 2) % 3] });
    }
    if (placed) chain++;
  }
  return list.map(o => ({ ...o, x: +o.x.toFixed(3), z: +o.z.toFixed(3), turn: +o.turn.toFixed(4) }));
}
/** The playfield's lamp windows: kind (pad, bullseye, button, wedge, floor, arrow), of (the pad, bumper, seat or chain), index, x, z, r, turn, colour. */
export const INSERTS = inserts();

/** What the art was drawn from: the scenery says when the table has moved since. */
export const stamp = () => crypto.createHash('sha1').update(JSON.stringify([HALF, LANE, MIDDLE, BALL, BUMPERS, FLIPPERS, RAILS, TARGETS, DRAIN, PLUNGER, CLUSTER, PAD, BULLSEYE, BACKBOX, DISPLAY, SEATS])).digest('hex').slice(0, 12);
export const ART = { playfield: 'textures/arcade_playfield.png', glow: 'textures/arcade_playfield_glow.png', backglass: 'textures/arcade_backglass.png', apron: 'textures/arcade_cabinet.png', stamp: 'textures/arcade_art.json' };
