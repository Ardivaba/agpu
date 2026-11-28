// node examples/party/tools/race-art.mjs
// The kart hall's painted sheets, drawn from the circuit's own table by a headless browser in the game's own face:
//   models/kit/textures/race_ground.png       the hall's floor with the circuit on it, seen from above (-z up), GX either way
//   models/kit/textures/race_ramp_up.png      the deck of the ramp up to the lip seen from above, its foot at the top; race_ramp_down.png the landing's
//   models/kit/textures/race_hazard.png       yellow and black, a metre a tile
//   models/kit/textures/race_title.png        GRAND PRIX
//   models/kit/textures/race_map.png          the track map, race_records.png the lap records
//   models/kit/textures/race_boards_N.png     the sponsors' boards, three a sheet
//   models/kit/textures/race_screen.png       the pit wall's timing screen
//   models/kit/textures/race_concrete.png     the wings' floor, a slab a tile
// Every sheet is square, a metre as many pixels across as down (a long one is saved in the top left of a square): the
// renderer blurs any other.
// Run it again when tools/race-table.mjs or tools/race-layout.mjs moves anything: the build says so.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from '../../../tools/web/browser.mjs';
import { HALF, WIDE, SHOULDER, FUNNEL, LENGTH, START_AT, GRID, BOXES, ROAD, RAMP, GAP, BOOST, LAPS, at, kind, reach } from './race-table.mjs';
import { GX, JUMP_AT, FLOOR_FROM, FLOOR_TO, PALETTE, SPONSORS, RAMPS, PITS, GROUND, RAMP_DECK, TITLE, MAP, RECORDS, BOARD, SCREEN, ART, stamp, clear, bend } from './race-layout.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), kit = path.join(root, 'models/kit');
const face = fs.readFileSync(path.join(root, 'fonts/Anton-Regular.ttf')).toString('base64');

// the centre line every eighth of a metre: x, z, the way it runs, what the stretch is, how it bends, whether each edge of the road is clear of the other stretches, and half the width of what is driven on
const H = LENGTH / Math.round(LENGTH / 0.125), M = Math.round(LENGTH / H);
const LINE = Array.from({ length: M }, (_, i) => {
  const s = i * H, c = at(s), k = kind(s), edge = side => +clear(c.x + c.dz * side * WIDE, c.z - c.dx * side * WIDE, s, 7, { floor: true }).toFixed(2);
  return [+c.x.toFixed(4), +c.z.toFixed(4), +c.dx.toFixed(4), +c.dz.toFixed(4), k, +bend(s).toFixed(4), edge(-1), edge(1), +reach(s).toFixed(3)];
});

function paint(d) {
  const { P, LINE, M, H, HALF, GX, WIDE, SHOULDER, FUNNEL, PITS, LENGTH, START_AT, GRID, BOXES, JUMP_AT, FLOOR_FROM, FLOOR_TO, RAMPS, KIND, SPONSORS, GROUND, RAMP_DECK, TITLE, MAP, RECORDS, BOARD, SCREEN, LAPS } = d;
  let seed = 51873;
  const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const canvas = (w, h) => { const e = document.createElement('canvas'); e.width = w; e.height = h; return e; };
  const rgba = (hex, a) => `rgba(${[1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(',')},${a})`;
  let c;
  const cap = (() => { const m = canvas(8, 8).getContext('2d'); m.font = '1000px A'; return m.measureText('H').actualBoundingBoxAscent / 1000; })();
  /** Text `high` metres (or pixels) tall about (x, z): o.turn degrees, o.align, o.fill, o.spacing, o.skew, o.stroke + o.strokeWide. */
  const label = (text, x, z, high, o = {}) => {
    c.save(); c.translate(x, z); c.rotate((o.turn || 0) * Math.PI / 180); if (o.skew) c.transform(1, 0, -o.skew, 1, 0, 0); c.scale(high / (100 * cap), high / (100 * cap));
    c.font = '100px A'; c.textAlign = o.align || 'center'; c.textBaseline = 'alphabetic'; if ('letterSpacing' in c) c.letterSpacing = (o.spacing || 0) + 'px';
    if (o.stroke) { c.strokeStyle = o.stroke; c.lineWidth = o.strokeWide || 10; c.lineJoin = 'round'; c.strokeText(text, 0, 50 * cap); }
    c.fillStyle = o.fill || P.ink; c.fillText(text, 0, 50 * cap);
    c.restore();
  };
  const disc = (x, z, r, fill) => { c.beginPath(); c.arc(x, z, r, 0, 7); c.fillStyle = fill; c.fill(); };
  const ring = (x, z, r, colour, wide, dash) => { c.beginPath(); c.arc(x, z, r, 0, 7); c.strokeStyle = colour; c.lineWidth = wide; c.setLineDash(dash || []); c.stroke(); c.setLineDash([]); };
  const made = {};
  const idx = i => ((i % M) + M) % M, pt = (i, a) => { const q = LINE[idx(i)]; return [q[0] + q[3] * a, q[1] - q[2] * a]; };
  const trace = (i0, i1, a) => { c.beginPath(); for (let i = i0; i <= i1; i++) { const [x, z] = pt(i, a); if (i === i0) c.moveTo(x, z); else c.lineTo(x, z); } };
  /** The band between two distances from the centre line, from sample i0 to i1. */
  const band = (i0, i1, a0, a1, fill) => { c.beginPath(); for (let i = i0; i <= i1; i++) { const [x, z] = pt(i, a0); if (i === i0) c.moveTo(x, z); else c.lineTo(x, z); } for (let i = i1; i >= i0; i--) c.lineTo(...pt(i, a1)); c.closePath(); c.fillStyle = fill; c.fill(); };
  /** Draws in the frame of the centre line at sample i: x across to the right, y along the way it runs. */
  const framed = (i, draw) => { const q = LINE[idx(i)]; c.save(); c.transform(q[3], -q[2], q[2], q[3], q[0], q[1]); draw(); c.restore(); };
  const hatch = (base, stroke, tile, wide = 0.3) => {
    const e = canvas(64, 64), m = e.getContext('2d'); m.fillStyle = base; m.fillRect(0, 0, 64, 64); m.strokeStyle = stroke; m.lineWidth = 64 * wide; m.lineCap = 'square';
    for (const o of [-64, 0, 64]) { m.beginPath(); m.moveTo(o - 8, 72); m.lineTo(o + 72, -8); m.stroke(); }
    const p = c.createPattern(e, 'repeat'); p.setTransform(new DOMMatrix().scale(tile / 64)); return p;
  };
  const chequer = (x0, z0, cols, rows, cell, a = 1) => { for (let r = 0; r < rows; r++) for (let q = 0; q < cols; q++) { c.fillStyle = (r + q) % 2 ? rgba(P.ink, a) : rgba(P.white, a); c.fillRect(x0 + q * cell, z0 + r * cell, cell + 0.002, cell + 0.002); } };
  const iF0 = Math.ceil(FLOOR_FROM / H), iF1 = Math.floor(FLOOR_TO / H), at = s => Math.round(s / H);
  const FACING = 0;

  // ---- the hall's floor and the circuit on it ----
  {
    const w = GROUND.side, e = canvas(w, w), k = w / (GX * 2);
    c = e.getContext('2d'); c.fillStyle = P.concrete; c.fillRect(0, 0, w, w); c.setTransform(k, 0, 0, k, w / 2, w / 2);
    // polished concrete: slabs, a grain, old stains
    c.fillStyle = P.concrete; c.fillRect(-GX, -HALF, GX * 2, HALF * 2);
    for (let n = 0; n < 9000; n++) { const x = (rnd() * 2 - 1) * GX, z = (rnd() * 2 - 1) * HALF; c.fillStyle = rnd() < 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(40,36,30,0.05)'; c.fillRect(x, z, 0.03 + rnd() * 0.12, 0.03 + rnd() * 0.12); }
    for (let n = 0; n < 40; n++) { const x = (rnd() * 2 - 1) * GX, z = (rnd() * 2 - 1) * HALF, r = 0.5 + rnd() * 1.6, g = c.createRadialGradient(x, z, 0, x, z, r); g.addColorStop(0, 'rgba(60,54,46,0.07)'); g.addColorStop(1, 'rgba(60,54,46,0)'); c.fillStyle = g; c.fillRect(x - r, z - r, r * 2, r * 2); }
    c.strokeStyle = rgba(P.concreteDark, 0.9); c.lineWidth = 0.035;
    for (let t = -HALF; t <= HALF + 0.01; t += HALF / 3) { c.beginPath(); c.moveTo(t, -HALF); c.lineTo(t, HALF); c.moveTo(-GX, t); c.lineTo(GX, t); c.stroke(); }
    // a chequered band along the near and the far edge
    chequer(-GX, HALF - 0.56, Math.ceil(GX * 2 / 0.28), 2, 0.28); chequer(-GX, -HALF, Math.ceil(GX * 2 / 0.28), 2, 0.28);

    // the two infields: a painted paddock each
    [[1, 0, JUMP_AT, P.yellow, P.orange, 'PIT A'], [-1, JUMP_AT, LENGTH, P.cyan, P.teal, 'PIT B']].forEach(([side, s0, s1, tone, deep, name], n) => {
      const a = side * (WIDE + SHOULDER + 0.5), from = Math.round((s0 + 3.4) / H), to = Math.round((s1 - 3.4) / H);
      trace(from, to, a); c.closePath(); c.save(); c.clip();
      c.fillStyle = tone; c.fillRect(-GX, -HALF, GX * 2, HALF * 2);
      c.fillStyle = hatch(tone, rgba(deep, 0.55), 1.1, 0.5); c.fillRect(-GX, -HALF, GX * 2, HALF * 2);
      const { x: mx, z: mz } = PITS[n];
      disc(mx, mz, 1.25, P.white); ring(mx, mz, 1.25, P.ink, 0.1); ring(mx, mz, 1.04, deep, 0.07, [0.22, 0.14]);
      label(name, mx, mz, 0.62, { turn: FACING, fill: P.ink });
      c.restore();
      trace(from, to, a); c.closePath(); c.strokeStyle = P.white; c.lineWidth = 0.12; c.lineJoin = 'round'; c.stroke();
      trace(from, to, a + side * 0.22); c.closePath(); c.strokeStyle = rgba(P.ink, 0.85); c.lineWidth = 0.05; c.stroke();
    });
    // the hall's own roundel in front, a chequered one behind, the sponsors in the corners
    disc(0, 10.3, 2.05, P.navy); ring(0, 10.3, 2.05, P.yellow, 0.16); ring(0, 10.3, 1.78, P.white, 0.05, [0.2, 0.12]);
    label('GRAND', 0, 9.82, 0.86, { turn: FACING, fill: P.yellow, skew: 0.2 }); label('PRIX', 0, 10.86, 0.86, { turn: FACING, fill: P.white, skew: 0.2 });
    c.save(); c.beginPath(); c.arc(0, -11.3, 1.5, 0, 7); c.clip(); c.translate(0, -11.3); c.rotate(Math.PI / 4); chequer(-2.4, -2.4, 12, 12, 0.4); c.restore();
    ring(0, -11.3, 1.5, P.red, 0.14); disc(0, -11.3, 0.8, P.red); label('GP', 0, -11.3, 0.7, { turn: FACING, fill: P.white });
    [[11.5, 10.9, 0, P.pink, P.white], [-12.2, 11.3, 1, P.yellow, P.ink]].forEach(([x, z, n, tone, ink]) => {
      c.save(); c.translate(x, z); c.rotate(FACING * Math.PI / 180); c.beginPath(); c.roundRect(-2.1, -0.62, 4.2, 1.24, 0.3); c.fillStyle = tone; c.fill(); c.strokeStyle = P.ink; c.lineWidth = 0.08; c.stroke(); c.restore();
      label(SPONSORS[n], x, z, 0.62, { turn: FACING, fill: ink, spacing: 3 });
    });
    [[-5.6, 11.75, 4, P.teal], [5.6, 11.75, 5, P.red]].forEach(([x, z, n, tone]) => { c.beginPath(); c.roundRect(x - 1.75, z - 0.42, 3.5, 0.84, 0.2); c.fillStyle = tone; c.fill(); label(SPONSORS[n], x, z, 0.46, { fill: P.white, spacing: 3 }); });

    // under the ramps: nobody drives here
    for (const r of RAMPS) {
      const i0 = Math.ceil((JUMP_AT + r.from) / H), i1 = Math.floor((JUMP_AT + r.to) / H);
      c.beginPath(); for (let i = i0; i <= i1; i++) { const [x, z] = pt(i, -LINE[idx(i)][8] - 0.3); if (i === i0) c.moveTo(x, z); else c.lineTo(x, z); } for (let i = i1; i >= i0; i--) c.lineTo(...pt(i, LINE[idx(i)][8] + 0.3));
      c.closePath(); c.fillStyle = hatch(P.ink, P.yellow, 0.8, 0.42); c.fill();
    }
    // the floor road: the shoulder's green under it, asphalt on top
    c.lineJoin = 'round'; c.lineCap = 'butt';
    trace(iF0, iF1, 0); c.strokeStyle = hatch(P.shoulder, P.shoulderDark, 0.5, 0.34); c.lineWidth = (WIDE + SHOULDER) * 2; c.stroke();
    trace(iF0, iF1, 0); c.strokeStyle = P.asphalt; c.lineWidth = WIDE * 2; c.stroke();
    for (let n = 0; n < 7000; n++) { const i = iF0 + Math.floor(rnd() * (iF1 - iF0)), [x, z] = pt(i, (rnd() * 2 - 1) * (WIDE - 0.05)); c.fillStyle = rnd() < 0.6 ? 'rgba(255,255,255,0.045)' : 'rgba(0,0,0,0.12)'; c.fillRect(x, z, 0.03 + rnd() * 0.07, 0.03 + rnd() * 0.07); }
    // rubber laid down through the turns
    for (let n = 0; n < 26; n++) {
      const i0 = iF0 + Math.floor(rnd() * (iF1 - iF0 - 60)), long = 24 + Math.floor(rnd() * 50), a = (rnd() * 2 - 1) * (WIDE - 0.7), drift = (rnd() - 0.5) * 0.9;
      if (Math.abs(LINE[idx(i0 + (long >> 1))][5]) < 0.1) continue;
      for (const wheel of [-0.38, 0.38]) { c.beginPath(); for (let i = 0; i <= long; i++) { const [x, z] = pt(i0 + i, a + wheel + drift * i / long); if (i) c.lineTo(x, z); else c.moveTo(x, z); } c.strokeStyle = 'rgba(8,8,10,0.22)'; c.lineWidth = 0.11; c.stroke(); }
    }
    // boost pads: a bright striped plate set in the road
    for (let i = iF0; i <= iF1; i++) {
      if (LINE[idx(i)][4] !== KIND.BOOST || LINE[idx(i - 1)][4] === KIND.BOOST) continue;
      let j = i; while (LINE[idx(j + 1)][4] === KIND.BOOST) j++;
      const a = WIDE - 0.3;
      band(i, j, -a, a, P.orange);
      c.save(); trace(i, j, -a); for (let q = j; q >= i; q--) c.lineTo(...pt(q, a)); c.closePath(); c.clip();
      // chevrons square to the road where each lies: their tips ahead on the centre line
      const chevron = (q, colour, wide) => framed(q, () => { c.beginPath(); c.moveTo(-a - 0.2, -0.375); c.lineTo(0, 0.625); c.lineTo(a + 0.2, -0.375); c.strokeStyle = colour; c.lineWidth = wide; c.lineJoin = 'miter'; c.stroke(); });
      for (let q = i - 8; q <= j + 4; q += 6) { chevron(q, P.yellow, 0.3); chevron(q + 2, P.white, 0.07); }
      c.restore();
      for (const side of [-a, a]) { trace(i, j, side); c.strokeStyle = P.cyan; c.lineWidth = 0.1; c.stroke(); }
      for (const end of [i, j]) framed(end, () => { c.fillStyle = P.cyan; c.fillRect(-a - 0.05, -0.05, a * 2 + 0.1, 0.1); });
    }
    // the edge lines (not across the other stretch at the crossing), a dashed middle line
    for (const side of [-1, 1]) for (let i = iF0; i < iF1; i++) {
      if (LINE[idx(i)][side < 0 ? 6 : 7] < WIDE + 0.15 || LINE[idx(i + 1)][side < 0 ? 6 : 7] < WIDE + 0.15) continue;
      c.beginPath(); c.moveTo(...pt(i, side * (WIDE - 0.14))); c.lineTo(...pt(i + 1, side * (WIDE - 0.14))); c.strokeStyle = P.white; c.lineWidth = 0.1; c.lineCap = 'round'; c.stroke(); c.lineCap = 'butt';
    }
    for (let i = iF0; i < iF1; i += 16) { if (LINE[idx(i)][4] === KIND.BOOST || LINE[idx(i + 6)][4] === KIND.BOOST) continue; trace(i, i + 6, 0); c.strokeStyle = rgba(P.white, 0.4); c.lineWidth = 0.07; c.stroke(); }
    // kerbs on the inside of the turns: red and white, half on the road and half off it
    for (const side of [-1, 1]) for (let i = iF0; i < iF1; i++) {
      const q = LINE[idx(i)];
      if (q[5] * side < 0.15 || q[side < 0 ? 6 : 7] < WIDE + 0.75) continue;
      band(i, i + 1, side * (WIDE - 0.06), side * (WIDE + 0.36), Math.floor(i / 4) % 2 ? P.red : P.white);
    }
    // the start line, chequered, and the grid's boxes behind it
    framed(at(START_AT), () => { chequer(-WIDE, -0.3, Math.round(WIDE * 2 / 0.2), 3, 0.2); c.fillStyle = P.white; c.fillRect(-WIDE, -0.36, WIDE * 2, 0.06); c.fillRect(-WIDE, 0.3, WIDE * 2, 0.06); });
    GRID.forEach(([x, z, turn], n) => {
      c.save(); c.translate(x, z); c.rotate(Math.atan2(Math.sin(turn), -Math.cos(turn)));
      c.strokeStyle = P.white; c.lineWidth = 0.08; c.lineJoin = 'miter'; c.beginPath(); c.moveTo(-0.62, -0.25); c.lineTo(-0.62, -0.95); c.lineTo(0.62, -0.95); c.lineTo(0.62, -0.25); c.stroke();
      c.fillStyle = P.yellow; c.fillRect(-0.62, -1.06, 1.24, 0.07);
      c.restore();
      label(String(n + 1), x - Math.sin(turn) * 0.1, z - Math.cos(turn) * 0.1, 0.5, { turn: FACING, fill: rgba(P.white, 0.9) });
    });
    // arrows down the road, bars before the ramp, a mark under every item box
    for (let s = FLOOR_FROM + 3; s < FLOOR_TO - 6; s += 5.5) {
      const i = at(s), q = LINE[idx(i)];
      if (q[4] === KIND.BOOST || LINE[idx(i + 12)][4] === KIND.BOOST || LINE[idx(i - 12)][4] === KIND.BOOST || q[6] < WIDE + 1.5 || q[7] < WIDE + 1.5 || Math.abs(s % LENGTH - START_AT) < 9) continue;
      framed(i, () => { c.beginPath(); c.moveTo(-0.5, -0.3); c.lineTo(0, 0.3); c.lineTo(0.5, -0.3); c.strokeStyle = rgba(P.white, 0.5); c.lineWidth = 0.16; c.lineJoin = 'miter'; c.stroke(); });
    }
    for (let n = 0; n < 4; n++) framed(iF1 - 3 - n * 5, () => { c.fillStyle = P.yellow; c.fillRect(-WIDE + 0.25, -0.09, WIDE * 2 - 0.5, 0.18 - n * 0.025); });
    for (const [x, z] of BOXES) { disc(x, z, 0.4, rgba(P.ink, 0.55)); ring(x, z, 0.4, P.yellow, 0.07); ring(x, z, 0.27, rgba(P.white, 0.8), 0.035, [0.1, 0.07]); }
    made.ground = e.toDataURL('image/png');
  }

  const sheet = (w, h, fill) => { const e = canvas(w, h); c = e.getContext('2d'); c.fillStyle = fill; c.fillRect(0, 0, w, h); return e; };
  /** A sheet in the top left of a square of its longer side. */
  const squared = e => { const side = Math.max(e.width, e.height), q = canvas(side, side), m = q.getContext('2d'); m.fillStyle = P.ink; m.fillRect(0, 0, side, side); m.drawImage(e, 0, 0); return q.toDataURL('image/png'); };
  // ---- the ramps' decks from above: the ramp's middle down the sheet's, its foot at the top, a metre as many pixels either way ----
  for (const r of RAMPS) {
    const w = RAMP_DECK.side, e = sheet(w, w, P.asphaltLight), up = r.sign < 0, k = w / RAMP_DECK.metres, mid = w / 2, road = WIDE * k;
    const smooth = v => { v = Math.min(Math.max(v, 0), 1); return v * v * (3 - 2 * v); }, half = y => (WIDE + SHOULDER * smooth((FUNNEL - y / k) / FUNNEL)) * k;
    for (let n = 0; n < 16000; n++) { c.fillStyle = rnd() < 0.6 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.14)'; c.fillRect(rnd() * w, rnd() * w, 2 + rnd() * 3, 2 + rnd() * 3); }
    for (let y = 0; y < w; y += 37) { c.fillStyle = 'rgba(0,0,0,0.22)'; c.fillRect(0, y, w, 3); }
    // the shoulders of its foot: hatched, they close in to the road
    for (const side of [-1, 1]) {
      c.beginPath(); c.moveTo(mid + side * road, 0); for (let y = 0; y <= w; y += 8) c.lineTo(mid + side * (half(y) + 6), y); c.lineTo(mid + side * road, w); c.closePath();
      c.save(); c.clip(); c.fillStyle = rgba(P.ink, 0.35); c.fillRect(0, 0, w, w); c.strokeStyle = rgba(P.yellow, 0.85); c.lineWidth = 16;
      for (let o = -w; o < w * 2; o += 70) { c.beginPath(); c.moveTo(mid + side * o, 0); c.lineTo(mid + side * (o - w), w); c.stroke(); }
      c.restore();
    }
    for (let y = 170; y < w - 150; y += 210) {
      const tip = up ? 66 : -66, lead = up ? 52 : -52, in0 = mid - road + 76, in1 = mid + road - 76;
      c.beginPath(); c.moveTo(in0, y - tip); c.lineTo(mid, y + tip); c.lineTo(in1, y - tip); c.strokeStyle = up ? P.orange : P.white; c.lineWidth = 37; c.lineJoin = 'miter'; c.stroke();
      c.beginPath(); c.moveTo(in0, y - tip + lead); c.lineTo(mid, y + tip + lead); c.lineTo(in1, y - tip + lead); c.strokeStyle = up ? P.yellow : rgba(P.white, 0.45); c.lineWidth = 11; c.stroke();
    }
    c.fillStyle = P.white; c.fillRect(mid - road + 15, 0, 17, w); c.fillRect(mid + road - 32, 0, 17, w);
    for (const side of [-1, 1]) { c.beginPath(); for (let y = 0; y <= w; y += 8) { const x = mid + side * (half(y) - 22); if (y) c.lineTo(x, y); else c.moveTo(x, y); } c.strokeStyle = P.white; c.lineWidth = 17; c.stroke(); }
    c.save(); c.beginPath(); c.rect(mid - road, w - 82, road * 2, 82); c.clip();
    for (let x = mid - road - 90; x < mid + road + 40; x += 70) { c.beginPath(); c.moveTo(x, w); c.lineTo(x + 35, w); c.lineTo(x + 35 + 82, w - 82); c.lineTo(x + 82, w - 82); c.closePath(); c.fillStyle = P.yellow; c.fill(); c.beginPath(); c.moveTo(x + 35, w); c.lineTo(x + 70, w); c.lineTo(x + 70 + 82, w - 82); c.lineTo(x + 35 + 82, w - 82); c.closePath(); c.fillStyle = P.ink; c.fill(); }
    c.restore();
    c.fillStyle = P.yellow; c.fillRect(0, 0, w, 15);
    made[up ? 'rampUp' : 'rampDown'] = e.toDataURL('image/png');
  }
  // ---- yellow and black ----
  {
    const e = sheet(256, 256, P.yellow);
    c.strokeStyle = P.ink; c.lineWidth = 64 * Math.SQRT1_2; c.lineCap = 'square';
    for (const o of [-256, -128, 0, 128, 256]) { c.beginPath(); c.moveTo(o - 40, 296); c.lineTo(o + 296, -40); c.stroke(); }
    made.hazard = e.toDataURL('image/png');
  }
  // ---- the wings' concrete: the floor's own, a slab a tile ----
  {
    const e = sheet(512, 512, P.concrete);
    for (let n = 0; n < 1500; n++) { c.fillStyle = rnd() < 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(40,36,30,0.05)'; c.fillRect(rnd() * 512, rnd() * 512, 4 + rnd() * 12, 4 + rnd() * 12); }
    c.fillStyle = rgba(P.concreteDark, 0.9); c.fillRect(0, 0, 512, 2); c.fillRect(0, 0, 2, 512); c.fillRect(0, 510, 512, 2); c.fillRect(510, 0, 2, 512);
    made.concrete = e.toDataURL('image/png');
  }
  // ---- the title ----
  {
    const [w, h] = TITLE.pixels, e = sheet(w, h, P.navy);
    for (const x0 of [0, w - 240]) for (let r = 0; r < 10; r++) for (let q = 0; q < 6; q++) { c.fillStyle = (r + q) % 2 ? P.ink : P.white; c.fillRect(x0 + q * 40, r * 40, 40, 40); }
    c.fillStyle = P.red; c.fillRect(240, 0, w - 480, 22); c.fillRect(240, h - 22, w - 480, 22); c.fillStyle = P.yellow; c.fillRect(240, 22, w - 480, 8); c.fillRect(240, h - 30, w - 480, 8);
    label('GRAND PRIX', w / 2 + 8, h / 2 - 22, 236, { fill: P.pink, skew: 0.22, spacing: 10 }); label('GRAND PRIX', w / 2, h / 2 - 30, 236, { fill: P.yellow, skew: 0.22, spacing: 10, stroke: P.ink, strokeWide: 12 });
    label('THE GOING DOWN CUP   ·   EIGHT KARTS   ·   ' + LAPS + ' LAPS   ·   ONE JUMP', w / 2, h - 66, 34, { fill: P.white, spacing: 6 });
    made.title = squared(e);
  }
  // ---- the track map ----
  {
    const [w, h] = MAP.pixels, e = sheet(w, h, P.cream), k = (w - 160) / (GX * 2), cx = w / 2, cz = h / 2 + 50;
    c.strokeStyle = P.ink; c.lineWidth = 6; c.strokeRect(18, 18, w - 36, h - 36);
    label('THE FIGURE OF EIGHT', w / 2, 86, 76, { spacing: 5 }); label(Math.round(LENGTH) + ' M A LAP   ·   ' + LAPS + ' LAPS', w / 2, 156, 28, { fill: P.red, spacing: 5 });
    c.save(); c.translate(cx, cz); c.scale(k, k); c.lineJoin = 'round';
    trace(0, M, 0); c.strokeStyle = P.ink; c.lineWidth = WIDE * 2 + 0.7; c.stroke(); trace(0, M, 0); c.strokeStyle = '#5a5d66'; c.lineWidth = WIDE * 2; c.stroke();
    for (let i = 0; i < M; i++) if (LINE[i][4] === KIND.BOOST) { trace(i, i + 1, 0); c.strokeStyle = P.orange; c.lineWidth = WIDE * 2; c.stroke(); }
    for (const r of RAMPS) { trace(Math.ceil((JUMP_AT + r.from) / H), Math.floor((JUMP_AT + r.to) / H), 0); c.strokeStyle = P.ink; c.lineWidth = WIDE * 2 + 0.7; c.stroke(); trace(Math.ceil((JUMP_AT + r.from) / H), Math.floor((JUMP_AT + r.to) / H), 0); c.strokeStyle = P.yellow; c.lineWidth = WIDE * 2; c.stroke(); }
    framed(Math.round(START_AT / H), () => { c.fillStyle = P.white; c.fillRect(-WIDE, -0.35, WIDE * 2, 0.7); c.fillStyle = P.ink; for (let q = 0; q < 6; q++) c.fillRect(-WIDE + q * WIDE / 3, q % 2 ? 0 : -0.35, WIDE / 3, 0.35); });
    for (let s = 4; s < LENGTH; s += 8) framed(Math.round(s / H), () => { c.beginPath(); c.moveTo(-0.55, -0.45); c.lineTo(0, 0.45); c.lineTo(0.55, -0.45); c.strokeStyle = P.white; c.lineWidth = 0.22; c.stroke(); });
    for (const [x, z] of BOXES) { c.beginPath(); c.arc(x, z, 0.42, 0, 7); c.fillStyle = P.cyan; c.fill(); c.strokeStyle = P.ink; c.lineWidth = 0.1; c.stroke(); }
    c.restore();
    const key = (x, tone, text) => { c.fillStyle = tone; c.fillRect(x, h - 78, 44, 30); c.strokeStyle = P.ink; c.lineWidth = 3; c.strokeRect(x, h - 78, 44, 30); label(text, x + 58, h - 63, 26, { align: 'left' }); };
    key(70, P.yellow, 'THE JUMP'); key(330, P.orange, 'BOOST'); key(560, P.cyan, 'ITEMS'); label('START', cx + LINE[Math.round(START_AT / H)][0] * k - 96, cz + LINE[Math.round(START_AT / H)][1] * k, 30, { fill: P.red, turn: -90 });
    made.map = squared(e);
  }
  // ---- the lap records ----
  {
    const [w, h] = RECORDS.pixels, e = sheet(w, h, '#1b1f2b');
    c.strokeStyle = P.yellow; c.lineWidth = 8; c.strokeRect(16, 16, w - 32, h - 32);
    label('LAP RECORDS', w / 2, 92, 82, { fill: P.yellow, spacing: 4 }); c.fillStyle = P.red; c.fillRect(60, 150, w - 120, 8);
    [['B. NANA', '0:13.82'], ['T. URBO', '0:14.05'], ['S. KIDD', '0:14.31'], ['O. YLE', '0:14.77'], ['R. OCKET', '0:15.02'], ['P. ITTS', '0:15.48'], ['D. RIFT', '0:15.90'], ['L. APPED', '0:16.66']].forEach(([name, time], n) => {
      const y = 222 + n * 76; if (n % 2 === 0) { c.fillStyle = 'rgba(255,255,255,0.06)'; c.fillRect(48, y - 34, w - 96, 68); }
      label(String(n + 1), 96, y, 44, { fill: n < 3 ? P.yellow : P.white }); label(name, 160, y, 44, { fill: P.white, align: 'left', spacing: 3 }); label(time, w - 70, y, 44, { fill: P.cyan, align: 'right', spacing: 3 });
    });
    made.records = squared(e);
  }
  // ---- the sponsors' boards, stacked down square sheets ----
  const boards = SPONSORS.map((name, n) => {
    const [w, h] = BOARD.pixels, tones = [[P.pink, P.white], [P.yellow, P.ink], [P.cyan, P.ink], [P.red, P.white], [P.teal, P.white], [P.orange, P.ink]][n], e = sheet(w, h, tones[0]);
    c.fillStyle = tones[1]; c.fillRect(0, 0, w, 16); c.fillRect(0, h - 16, w, 16);
    for (let q = 0; q < 5; q++) { c.beginPath(); c.moveTo(28 + q * 26, h - 44); c.lineTo(52 + q * 26, 44); c.lineTo(64 + q * 26, 44); c.lineTo(40 + q * 26, h - 44); c.closePath(); c.fillStyle = rgba(tones[1] === P.ink ? P.ink : P.white, 0.8 - q * 0.14); c.fill(); }
    c.font = '100px A'; if ('letterSpacing' in c) c.letterSpacing = '4px';
    const long = c.measureText(name).width * 118 / (100 * cap);
    label(name, w / 2 + 70, h / 2, 118 * Math.min(1, (w - 230) / long), { fill: tones[1], skew: 0.18, spacing: 4 });
    return e;
  });
  made.boards = [];
  for (let n = 0; n < boards.length; n += BOARD.stack) {
    const [w, h] = BOARD.pixels, e = sheet(w, w, P.ink);
    boards.slice(n, n + BOARD.stack).forEach((board, row) => c.drawImage(board, 0, row * h));
    made.boards.push(e.toDataURL('image/png'));
  }
  // ---- the pit wall's timing screen ----
  {
    const [w, h] = SCREEN.pixels, e = sheet(w, h, '#081018');
    c.fillStyle = P.red; c.fillRect(0, 0, w, 70); label('LIVE TIMING', 26, 37, 40, { fill: P.white, align: 'left', spacing: 4 }); label('LAP 3 / ' + LAPS, w - 26, 37, 40, { fill: P.yellow, align: 'right', spacing: 3 });
    ['#ff4d4d', '#4da3ff', '#ffd23f', '#5fe07a', '#ff8ad1', '#ff9a3d', '#b98cff', '#e9e9e9'].forEach((tone, n) => {
      const y = 104 + n * 46; c.fillStyle = tone; c.fillRect(22, y - 16, 12, 32); label(String(n + 1), 62, y, 28, { fill: P.white }); c.fillStyle = 'rgba(255,255,255,0.12)'; c.fillRect(96, y - 12, 380, 24); c.fillStyle = tone; c.fillRect(96, y - 12, 380 - n * 34 - rnd() * 20, 24);
      label('+' + (n * 0.61 + rnd() * 0.3).toFixed(2), w - 30, y, 28, { fill: n ? P.cyan : P.yellow, align: 'right' });
    });
    made.screen = squared(e);
  }
  return made;
}

const browser = await launch({ width: 800, height: 600 });
const page = await browser.newPage();
await page.setContent(`<style>@font-face { font-family: A; src: url(data:font/ttf;base64,${face}); } body { margin: 0; font-family: A; }</style>x`);
await page.evaluate(() => document.fonts.load('100px A'));
const made = await page.evaluate(paint, { P: PALETTE, LINE, M, H, HALF, GX, WIDE, SHOULDER, FUNNEL, PITS, LENGTH, START_AT, GRID, BOXES, JUMP_AT, FLOOR_FROM, FLOOR_TO, RAMPS, KIND: { ROAD, RAMP, GAP, BOOST }, SPONSORS, GROUND, RAMP_DECK, TITLE, MAP, RECORDS, BOARD, SCREEN, LAPS });
await browser.close();
fs.mkdirSync(path.join(kit, 'textures'), { recursive: true });
const write = (file, data) => fs.writeFileSync(path.join(kit, file), Buffer.from(data.split(',')[1], 'base64'));
write(ART.ground, made.ground); write(ART.ramp(-1), made.rampUp); write(ART.ramp(1), made.rampDown); write(ART.hazard, made.hazard); write(ART.title, made.title); write(ART.map, made.map); write(ART.records, made.records); write(ART.screen, made.screen); write(ART.concrete, made.concrete);
made.boards.forEach((data, n) => write(ART.boards(n), data));
fs.writeFileSync(path.join(kit, ART.stamp), JSON.stringify({ stamp: stamp() }));
console.log(`race-art: ${9 + made.boards.length} sheets, stamp ${stamp()}`);
