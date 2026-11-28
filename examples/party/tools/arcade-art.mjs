// node examples/party/tools/arcade-art.mjs
// The pinball table's printed art, drawn from the table's layout by a headless browser in the game's own face:
//   models/kit/textures/arcade_playfield.png        the playfield, the play square seen from above (-z up)
//   models/kit/textures/arcade_playfield_glow.png   its lamp windows alone, lit: the playfield's emissive map
//   models/kit/textures/arcade_backglass.png        the backbox's face
//   models/kit/textures/arcade_cabinet.png          the cabinet's side and front panels
//   Code/ArcadeArt.gs                               where the lamp windows are, for the code that lights them
// Run it again when tools/arcade-table.mjs moves anything: the build says so.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from '../../../tools/web/browser.mjs';
import { HALF, LANE, MIDDLE, BUMPERS, FLIPPERS, RAILS, TARGETS, DRAIN, PLUNGER } from './arcade-table.mjs';
import { PALETTE, SEATS, CLUSTER, PAD, BULLSEYE, SLINGS, BACKBOX, DISPLAY, INSERTS, ART, Y, stamp } from './arcade-layout.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), kit = path.join(root, 'models/kit');
const face = fs.readFileSync(path.join(root, 'fonts/Anton-Regular.ttf')).toString('base64');
const SIZE = 2048, GLASS = [2048, 768], PANEL = [1024, 256];

function paint(d) {
  const { P, HALF, LANE, MIDDLE, BUMPERS, FLIPPERS, RAILS, TARGETS, DRAIN, PLUNGER, SEATS, CLUSTER, PAD, BULLSEYE, SLINGS, INSERTS, SIZE, GLASS, PANEL, BACKBOX, DISPLAY, FLOOR } = d;
  const css = c => `rgb(${c.map(v => Math.round(v * 255)).join(',')})`, mixed = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255), INK = hex(P.ink), CREAM = hex(P.cream);
  let seed = 20261115;
  const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const canvas = (w, h) => { const e = document.createElement('canvas'); e.width = w; e.height = h; return e; };
  let c;
  const cap = (() => { const m = canvas(8, 8).getContext('2d'); m.font = '1000px A'; return m.measureText('H').actualBoundingBoxAscent / 1000; })();
  const poly = (points, fill, stroke, wide = 0.08) => { c.beginPath(); points.forEach(([x, z], k) => k ? c.lineTo(x, z) : c.moveTo(x, z)); c.closePath(); if (fill) { c.fillStyle = fill; c.fill(); } if (stroke) { c.strokeStyle = stroke; c.lineWidth = wide; c.lineJoin = 'round'; c.stroke(); } };
  const disc = (x, z, r, fill, stroke, wide = 0.08) => { c.beginPath(); c.arc(x, z, r, 0, 7); if (fill) { c.fillStyle = fill; c.fill(); } if (stroke) { c.strokeStyle = stroke; c.lineWidth = wide; c.stroke(); } };
  const ring = (x, z, r0, r1, fill) => { c.beginPath(); c.arc(x, z, r1, 0, Math.PI * 2); c.closePath(); c.moveTo(x + r0, z); c.arc(x, z, r0, 0, Math.PI * 2, true); c.closePath(); c.fillStyle = fill; c.fill('evenodd'); };
  const line = (x0, z0, x1, z1, colour, wide, dash) => { c.beginPath(); c.moveTo(x0, z0); c.lineTo(x1, z1); c.strokeStyle = colour; c.lineWidth = wide; c.lineCap = 'round'; c.setLineDash(dash || []); c.stroke(); c.setLineDash([]); };
  /** Lettering `high` metres tall (its capitals), its middle at (x, z), turned by `turn` degrees. */
  const label = (text, x, z, high, o = {}) => {
    c.save(); c.translate(x, z); c.rotate((o.turn || 0) * Math.PI / 180); c.scale(high / (100 * cap), high / (100 * cap));
    c.font = '100px A'; c.textAlign = o.align || 'center'; c.textBaseline = 'alphabetic'; if ('letterSpacing' in c) c.letterSpacing = (o.spacing || 0) + 'px';
    const base = 50 * cap;
    if (o.shadow) { c.fillStyle = o.shadow; c.fillText(text, 9, base + 9); }
    if (o.stroke) { c.strokeStyle = o.stroke; c.lineWidth = o.wide || 10; c.lineJoin = 'round'; c.strokeText(text, 0, base); }
    c.fillStyle = o.fill || P.cream; c.fillText(text, 0, base);
    const wide = c.measureText(text).width * high / (100 * cap);
    c.restore();
    return wide;
  };
  const sparkle = (x, z, r, colour, turn = 0) => { const pts = []; for (let k = 0; k < 8; k++) { const a = turn + k * Math.PI / 4, q = k % 2 ? r * 0.26 : r; pts.push([x + Math.sin(a) * q, z - Math.cos(a) * q]); } poly(pts, colour); };
  const starPath = (x, z, r, colour, points = 5, inner = 0.45, turn = 0, stroke) => { const pts = []; for (let k = 0; k < points * 2; k++) { const a = turn + k * Math.PI / points, q = k % 2 ? r * inner : r; pts.push([x + Math.sin(a) * q, z - Math.cos(a) * q]); } poly(pts, colour, stroke, r * 0.12); };
  const chevron = (x, z, size, turn, colour, wide) => { c.save(); c.translate(x, z); c.rotate(turn); c.beginPath(); c.moveTo(-size, size * 0.45); c.lineTo(0, -size * 0.45); c.lineTo(size, size * 0.45); c.strokeStyle = colour; c.lineWidth = wide ?? size * 0.42; c.lineJoin = 'miter'; c.lineCap = 'butt'; c.stroke(); c.restore(); };
  const stripes = (clip, a, b, pitch = 0.5) => {
    c.save(); clip(); c.clip(); c.fillStyle = a; c.fillRect(-40, -40, 80, 80); c.fillStyle = b;
    for (let t = -60; t < 60; t += pitch * 2) { c.beginPath(); c.moveTo(t, -40); c.lineTo(t + pitch, -40); c.lineTo(t + pitch + 80, 40); c.lineTo(t + 80, 40); c.closePath(); c.fill(); }
    c.restore();
  };
  const liftButton = (x, z, r, lit) => {
    disc(x, z, r, P.yellow); disc(x, z, r * 0.8, lit ? '#000' : P.ink);
    c.save(); c.translate(x, z); c.beginPath(); c.moveTo(-r * 0.4, -r * 0.24); c.lineTo(r * 0.4, -r * 0.24); c.lineTo(0, r * 0.42); c.closePath(); c.fillStyle = P.yellow; c.strokeStyle = P.yellow; c.lineWidth = r * 0.16; c.lineJoin = 'round'; c.fill(); c.stroke(); c.restore();
  };
  const lockup = (x, z, high, turn = 0) => {
    c.save(); c.translate(x, z); c.rotate(turn * Math.PI / 180);
    const going = high * 0.42, tape = going * 3.6;
    c.save(); c.translate(-high * 1.45, -high * 0.08); c.rotate(-5 * Math.PI / 180);
    poly([[-tape / 2 + 0.06 * high, -going * 0.8 + 0.06 * high], [tape / 2 + 0.06 * high, -going * 0.86 + 0.06 * high], [tape / 2 + 0.1 * high, going * 0.8 + 0.06 * high], [-tape / 2 + 0.1 * high, going * 0.86 + 0.06 * high]], P.pink);
    poly([[-tape / 2, -going * 0.8], [tape / 2, -going * 0.86], [tape / 2 + 0.04 * high, going * 0.8], [-tape / 2 + 0.04 * high, going * 0.86]], P.yellow);
    label('GOING', 0, 0, going, { fill: P.ink, spacing: 8 });
    c.restore();
    label('DOWN', high * 1.25, 0, high, { fill: P.cream, shadow: P.pink, stroke: P.ink, wide: 14 });
    c.restore();
  };

  /** A lamp window: unlit plastic on the playfield, its full colour on the glow map. */
  const insert = (o, lit) => {
    const colour = lit ? css(o.colour) : css(mixed(o.colour, INK, 0.5)), rim = lit ? null : css(mixed(o.colour, CREAM, 0.35));
    c.save(); c.translate(o.x, o.z);
    if (o.kind === 'pad' || o.kind === 'floor') {
      disc(0, 0, o.r, colour, rim, 0.045);
      if (!lit) { disc(-o.r * 0.3, -o.r * 0.3, o.r * 0.28, 'rgba(255,255,255,0.22)'); }
      if (o.kind === 'floor') { c.restore(); label(String(o.of + 1), o.x, o.z, o.r * 0.95, { fill: lit ? '#000' : P.ink }); return; }
    } else if (o.kind === 'arrow') {
      c.rotate(o.turn);
      poly([[0, -o.r * 1.15], [o.r * 0.95, o.r * 0.75], [0, o.r * 0.35], [-o.r * 0.95, o.r * 0.75]], colour, rim, 0.045);
    } else if (o.kind === 'wedge') {
      const gap = 0.07, a0 = o.turn - Math.PI / 8 + gap - Math.PI / 2, a1 = o.turn + Math.PI / 8 - gap - Math.PI / 2;
      c.beginPath(); c.arc(0, 0, o.r, a0, a1); c.arc(0, 0, o.inner, a1, a0, true); c.closePath(); c.fillStyle = colour; c.fill();
      if (rim) { c.strokeStyle = rim; c.lineWidth = 0.045; c.stroke(); }
    } else if (o.kind === 'bullseye') {
      ring(0, 0, o.inner, o.r, lit ? css(o.colour) : css(mixed(o.colour, INK, 0.12)));
    } else if (o.kind === 'button') {
      c.restore(); liftButton(o.x, o.z, o.r, lit); return;
    }
    c.restore();
  };

  // ---- the playfield ----
  const made = {};
  const field = (lit) => {
    const e = canvas(SIZE, SIZE), k = SIZE / (HALF * 2);
    c = e.getContext('2d'); c.setTransform(k, 0, 0, k, SIZE / 2, SIZE / 2);
    c.fillStyle = lit ? '#000' : P.ink; c.fillRect(-HALF, -HALF, HALF * 2, HALF * 2);
    return e;
  };
  const m = MIDDLE, GROUND = 3.3;
  const play = field(false);
  {
    // the night: a glow behind the tower, rays from the lift's button, a halftone toward the top corners
    const sky = c.createRadialGradient(m, -4, 1, m, -4, 17); sky.addColorStop(0, '#3a2379'); sky.addColorStop(0.55, '#21174a'); sky.addColorStop(1, P.ink);
    c.fillStyle = sky; c.fillRect(-HALF, -HALF, HALF * 2, HALF + GROUND);
    for (let k = 0; k < 28; k += 2) { const a0 = k * Math.PI / 14, a1 = (k + 1) * Math.PI / 14; poly([[CLUSTER.x, CLUSTER.z], [CLUSTER.x + Math.sin(a0) * 30, CLUSTER.z - Math.cos(a0) * 30], [CLUSTER.x + Math.sin(a1) * 30, CLUSTER.z - Math.cos(a1) * 30]], 'rgba(120,80,220,0.13)'); }
    c.save(); c.beginPath(); c.rect(-HALF, GROUND, HALF * 2, HALF - GROUND); c.clip();
    const street = c.createRadialGradient(CLUSTER.x, CLUSTER.z, 1, CLUSTER.x, CLUSTER.z, 13); street.addColorStop(0, 'rgba(232,64,194,0.34)'); street.addColorStop(0.5, 'rgba(90,50,170,0.2)'); street.addColorStop(1, 'rgba(21,16,43,0)');
    c.fillStyle = street; c.fillRect(-HALF, GROUND, HALF * 2, HALF); c.restore();
    for (let row = 0; row < 26; row++) for (let col = 0; col < 60; col++) {
      const x = -HALF + col * 0.45 + (row % 2) * 0.225, z = -HALF + row * 0.39, far = Math.max(0, 1 - z / -HALF * -1 - 0.15) , r = 0.15 * Math.pow(Math.max(0, 1 - (z + HALF) / 9), 1.3) * (0.45 + 0.55 * Math.abs(x - m) / HALF);
      if (r > 0.012 && far >= 0) disc(x, z, r, 'rgba(232,64,194,0.3)');
    }
    // searchlights from the street, crossing behind the tower
    for (const [x, lean, colour] of [[m - 8.4, 0.5, 'rgba(51,230,219,0.13)'], [m + 8.4, -0.5, 'rgba(232,64,194,0.15)'], [m - 5, 0.95, 'rgba(255,194,8,0.08)'], [m + 5, -0.95, 'rgba(51,230,219,0.08)']]) {
      const far = 22, a = lean; poly([[x, GROUND], [x + Math.sin(a - 0.11) * far, GROUND - Math.cos(a - 0.11) * far], [x + Math.sin(a + 0.11) * far, GROUND - Math.cos(a + 0.11) * far]], colour);
    }
    // stars and confetti
    for (let k = 0; k < 70; k++) { const x = -HALF + rnd() * HALF * 2, z = -HALF + rnd() * (HALF + GROUND - 1), r = 0.09 + rnd() * rnd() * 0.3; sparkle(x, z, r, rnd() < 0.3 ? P.yellow : P.cream, rnd()); }
    for (let k = 0; k < 150; k++) {
      const a = rnd() * 7, far = 3.4 + rnd() * rnd() * 11, x = CLUSTER.x + Math.sin(a) * far, z = CLUSTER.z - Math.cos(a) * far * 0.8;
      if (z < GROUND + 0.3 || z > HALF) continue;
      c.save(); c.translate(x, z); c.rotate(rnd() * 7); c.fillStyle = [P.yellow, P.pink, P.teal, P.cream][k % 4]; c.globalAlpha = 0.85;
      if (k % 3) c.fillRect(-0.16, -0.06, 0.32, 0.12); else { c.beginPath(); c.moveTo(0, -0.15); c.lineTo(0.15, 0.12); c.lineTo(-0.15, 0.12); c.fill(); }
      c.restore();
    }
    // the skyline either side, and the tower up the middle of the table with the lift's shaft down it
    const block = (x0, x1, top, tone, lights) => {
      c.fillStyle = tone; c.fillRect(x0, top, x1 - x0, GROUND - top);
      for (let z = top + 0.5; z < GROUND - 0.6; z += 0.95) for (let x = x0 + 0.38; x < x1 - 0.6; x += 0.78) { const roll = rnd(); c.fillStyle = roll < lights ? P.yellow : roll < lights + 0.08 ? P.teal : 'rgba(255,255,255,0.05)'; c.fillRect(x, z, 0.42, 0.55); }
    };
    block(-12.7, -10.2, -3.4, '#1b1340', 0.25); block(-10.6, -7.6, -0.8, '#221850', 0.3); block(-7.9, -5.4, 0.6, '#1b1340', 0.3);
    block(8.3, LANE - 0.5, -2.6, '#1b1340', 0.25); block(5.6, 8.6, -0.2, '#221850', 0.3); block(3.4, 5.9, 1.2, '#1b1340', 0.3);
    const tower = c.createLinearGradient(0, -12, 0, GROUND); tower.addColorStop(0, '#4a34a0'); tower.addColorStop(1, '#2c2068');
    const outline = [[m - 3.4, GROUND], [m - 3.4, -8.4], [m - 2.5, -8.4], [m - 2.5, -11.1], [m - 0.5, -11.1], [m - 0.5, -11.9], [m + 0.5, -11.9], [m + 0.5, -11.1], [m + 2.5, -11.1], [m + 2.5, -8.4], [m + 3.4, -8.4], [m + 3.4, GROUND]];
    poly(outline, tower, P.cream, 0.11);
    for (let z = -10.6; z < GROUND - 0.7; z += 0.98) for (let col = -4; col <= 3; col++) {
      const x = m + col * 0.8 + 0.19, wide = z < -8.5 ? 2.3 : 3.2;
      if (Math.abs(x + 0.21 - m) > wide || (col === -1 || col === 0)) continue;
      const roll = rnd(); c.fillStyle = roll < 0.5 ? P.yellow : roll < 0.6 ? P.teal : roll < 0.68 ? P.pink : '#1f1650'; c.fillRect(x, z, 0.44, 0.6);
    }
    c.fillStyle = '#120d26'; c.fillRect(m - 0.62, -11, 1.24, GROUND + 11);
    line(m - 0.62, -11, m - 0.62, GROUND, P.cream, 0.05); line(m + 0.62, -11, m + 0.62, GROUND, P.cream, 0.05);
    for (let z = -10.3, k = 0; z < GROUND - 0.3; z += 0.82, k++) chevron(m, z, 0.3, Math.PI, k % 2 ? P.pink : P.yellow, 0.13);
    line(-HALF, GROUND, LANE, GROUND, P.cream, 0.09);
    sparkle(m, -12.25, 0.5, P.yellow);

    // each flipper's sweep in its seat's colour
    FLIPPERS.forEach(([x, z, rest, swing, long], k) => {
      const a0 = Math.min(rest, rest + swing), a1 = Math.max(rest, rest + swing), toCanvas = a => Math.PI / 2 - a;
      c.beginPath(); c.moveTo(x, z); c.arc(x, z, long + 0.15, toCanvas(a1), toCanvas(a0)); c.closePath();
      c.fillStyle = `rgba(${SEATS[k].map(v => Math.round(v * 255)).join(',')},0.3)`; c.fill(); c.strokeStyle = css(SEATS[k]); c.lineWidth = 0.07; c.setLineDash([0.28, 0.2]); c.stroke(); c.setLineDash([]);
    });

    // the plunger lane: a dark channel with arrows up it, and the turn into the field at its top
    c.fillStyle = '#0c0919'; c.fillRect(LANE, -HALF, HALF - LANE, HALF * 2);
    poly([[LANE, -HALF], [LANE - 2.6, -HALF], [LANE, -HALF + 4.6]], '#0c0919');
    for (let z = PLUNGER[1] - 2.4, k = 0; z > -8.6; z -= 1.25, k++) chevron((LANE + HALF) / 2, z, 0.5, 0, k % 2 ? P.cream : P.yellow, 0.2);
    chevron((LANE + HALF) / 2 - 0.5, -9.9, 0.5, -0.6, P.yellow, 0.2); chevron((LANE + HALF) / 2 - 1.5, -10.9, 0.5, -1.1, P.cream, 0.2);
    line(LANE, RAILS[2] ? RAILS[2][1] : -7.5, LANE, HALF, P.cream, 0.07);

    // lane guides: a line inside the walls, the inlanes down to the lower flippers
    c.beginPath(); c.moveTo(-HALF + 0.42, 7); c.lineTo(-HALF + 0.42, -8.83); c.lineTo(-8.83, -HALF + 0.42); c.lineTo(8.83, -HALF + 0.42);
    c.strokeStyle = P.cream; c.lineWidth = 0.08; c.lineJoin = 'round'; c.stroke();
    line(LANE - 0.42, -6.9, LANE - 0.42, 7, P.cream, 0.08);
    for (const r of RAILS.filter(r => !r[4] && Math.abs(r[0] - r[2]) > 2 && r[1] > 4)) {
      const [x0, z0, x1, z1] = r, far = Math.hypot(x1 - x0, z1 - z0), dx = (x1 - x0) / far, dz = (z1 - z0) / far, nx = dz * Math.sign(dx), nz = -Math.abs(dx);
      line(x0 + nx * 1.25 + dx * 0.8, z0 + nz * 1.25 + dz * 0.8, x1 + nx * 1.25 - dx * 1.6, z1 + nz * 1.25 - dz * 1.6, P.cream, 0.08, [0.5, 0.3]);
      for (let t = 1.6; t < far - 2.2; t += 1.5) chevron(x0 + dx * t + nx * 0.68, z0 + dz * t + nz * 0.68, 0.3, Math.atan2(dx, -dz), P.yellow, 0.13);
    }
    // the slingshots' beds
    for (const s of SLINGS) {
      const mx = (s.a[0] + s.b[0] + s.c[0]) / 3, mz = (s.a[1] + s.b[1] + s.c[1]) / 3, grown = [s.a, s.b, s.c].map(([x, z]) => [mx + (x - mx) * 1.32, mz + (z - mz) * 1.32]);
      poly(grown, P.pink, P.cream, 0.09);
      poly([s.a, s.b, s.c].map(([x, z]) => [mx + (x - mx) * 0.9, mz + (z - mz) * 0.9]), P.ink);
    }

    // the apron either side of the drain, the drain's mouth and its warnings
    const [dx0, dx1, dz] = [DRAIN[0] - DRAIN[1], DRAIN[0] + DRAIN[1], DRAIN[2]];
    const lower = RAILS.filter(r => !r[4] && Math.abs(r[0] - r[2]) > 2 && r[1] > 4).sort((a, b) => a[0] - b[0]);
    const aprons = [];
    if (lower.length === 2) {
      const [L, R] = lower;
      aprons.push([[L[0], L[1] + 0.3], [L[2], L[3] + 0.3], [dx0 - 0.55, dz - 0.1], [dx0 - 0.55, HALF], [-HALF, HALF]]);
      aprons.push([[R[0], R[1] + 0.3], [R[2], R[3] + 0.3], [dx1 + 0.55, dz - 0.1], [dx1 + 0.55, HALF], [LANE, HALF]]);
    }
    for (const a of aprons) { poly(a, P.cream, P.ink, 0.12); const mx = a.reduce((t, p) => t + p[0], 0) / a.length, mz = a.reduce((t, p) => t + p[1], 0) / a.length; poly(a.map(([x, z]) => [mx + (x - mx) * 0.93, mz + (z - mz) * 0.86 + 0.08]), null, P.pink, 0.07); }
    if (aprons.length === 2) {
      lockup((-HALF + dx0) / 2 - 0.9, 12.0, 1.1);
      const x0 = dx1 + 2.1; liftButton(x0, 12.02, 0.62, false);
      for (let k = 0; k < 5; k++) chevron(x0 + 1.5 + k * 0.85, 12.02, 0.3, Math.PI, k % 2 ? P.pink : P.ink, 0.14);
      starPath(x0 + 6.2, 11.95, 0.5, P.yellow, 5, 0.45, 0, P.ink); starPath(x0 + 7.3, 12.3, 0.3, P.pink, 5, 0.45, 0.3, P.ink);
    }
    const mouth = c.createLinearGradient(0, dz - 1.5, 0, dz + 0.3); mouth.addColorStop(0, 'rgba(0,0,0,0)'); mouth.addColorStop(0.75, '#000'); mouth.addColorStop(1, '#000');
    c.fillStyle = mouth; c.fillRect(dx0, dz - 1.5, dx1 - dx0, HALF - dz + 1.5);
    for (const x of [dx0 - 0.55, dx1]) stripes(() => { c.beginPath(); c.rect(x, dz - 1.2, 0.55, HALF - dz + 1.2); }, P.yellow, P.ink, 0.28);
    stripes(() => { c.beginPath(); c.rect(dx0, dz - 0.34, dx1 - dx0, 0.34); }, P.yellow, P.ink, 0.28);
    for (let k = 0; k < 3; k++) chevron(DRAIN[0], dz - 2.9 + k * 0.62, 0.95 - k * 0.12, Math.PI, [P.yellow, P.pink, P.yellow][k], 0.2);

    // a bullseye under every bumper, a plate under every rollover pad, the cluster's plate
    BUMPERS.forEach(([x, z, r], i) => {
      const tone = [P.pink, P.teal, P.yellow][i % 3];
      disc(x, z, r * BULLSEYE.plate, P.ink, P.cream, 0.08);
      for (let k = 0; k < 24; k++) { const a = k * Math.PI / 12; line(x + Math.sin(a) * r * 1.47, z - Math.cos(a) * r * 1.47, x + Math.sin(a) * r * 1.57, z - Math.cos(a) * r * 1.57, tone, 0.07); }
      ring(x, z, r * 1.02, r * 1.2, tone); disc(x, z, r * 1.0, '#0a0716');
    });
    TARGETS.forEach(([x, z], i) => {
      disc(x, z, PAD.plate, P.ink, [P.teal, P.pink, P.yellow][i % 3], 0.09);
      disc(x, z, PAD.ring - PAD.lamp - 0.1, '#241a4a', P.cream, 0.05);
    });
    disc(CLUSTER.x, CLUSTER.z, CLUSTER.wedge[1] + 0.2, P.ink, P.cream, 0.09);
    {
      const a = (TARGETS.length / 2 + 0.25) * CLUSTER.sweep * Math.PI / 180, r0 = CLUSTER.arc - CLUSTER.lamp - 0.14, r1 = CLUSTER.arc + CLUSTER.lamp + 0.14;
      c.beginPath(); c.arc(CLUSTER.x, CLUSTER.z, r1, -Math.PI / 2 - a, -Math.PI / 2 + a); c.arc(CLUSTER.x, CLUSTER.z, r0, -Math.PI / 2 + a, -Math.PI / 2 - a, true); c.closePath();
      c.fillStyle = P.ink; c.fill(); c.strokeStyle = P.cream; c.lineWidth = 0.07; c.stroke();
    }

    // what each is worth, set where there is room for it
    const taken = [...BUMPERS.map(([x, z, r]) => [x, z, r * BULLSEYE.plate]), ...TARGETS.map(([x, z]) => [x, z, PAD.plate]), [CLUSTER.x, CLUSTER.z, CLUSTER.arc + 0.5], ...FLIPPERS.map(f => [f[0], f[1], 1.2]), ...INSERTS.filter(o => o.kind === 'arrow').map(o => [o.x, o.z, 0.5])];
    const worth = (x, z, r, text, high, tone) => {
      const wide = text.length * high * 0.52;
      for (const [ox, oz] of [[0, 1], [0, -1], [1, 0.45], [-1, 0.45], [1, -0.45], [-1, -0.45], [1, 0], [-1, 0]]) {
        const tx = x + ox * (r + wide / 2 + 0.25), tz = z + oz * (r + high / 2 + 0.3);
        if (Math.abs(tx) + wide / 2 > (tx > 0 ? LANE : HALF) - 0.6 || tz < -HALF + 0.9) continue;
        if (taken.some(([px, pz, pr]) => (px !== x || pz !== z) && Math.abs(px - tx) < pr + wide / 2 + 0.1 && Math.abs(pz - tz) < pr + high / 2 + 0.1)) continue;
        label(text, tx, tz, high, { fill: P.cream, shadow: tone, stroke: P.ink, wide: 16 }); taken.push([tx, tz, wide / 2]);
        return;
      }
    };
    BUMPERS.forEach(([x, z, r], i) => worth(x, z, r * BULLSEYE.plate, r >= 1.2 ? '1000' : r >= 1 ? '750' : '500', r >= 1.2 ? 0.82 : 0.66, [P.pink, P.teal, P.yellow][i % 3] === P.yellow ? P.pink : [P.pink, P.teal, P.yellow][i % 3]));
    TARGETS.forEach(([x, z]) => worth(x, z, PAD.plate, '250', 0.5, P.pink));
    label('5000', CLUSTER.x, CLUSTER.z + CLUSTER.wedge[1] + 0.95, 0.8, { fill: P.yellow, shadow: P.pink, stroke: P.ink, wide: 16 });

    for (const o of INSERTS) insert(o, false);
    made.playfield = play.toDataURL('image/png');
  }
  const glow = field(true);
  for (const o of INSERTS) insert(o, true);
  made.glow = glow.toDataURL('image/png');

  // ---- the backglass: the city at night, the tower with the party coming down it, the title over the display ----
  {
    const [W, H] = GLASS, e = canvas(W, H), k = W / BACKBOX.wide, high = BACKBOX.high;
    c = e.getContext('2d'); c.setTransform(k, 0, 0, k, W / 2, 0);
    const half = BACKBOX.wide / 2, sky = c.createLinearGradient(0, 0, 0, high); sky.addColorStop(0, '#0f0b22'); sky.addColorStop(0.5, '#2c1b66'); sky.addColorStop(1, '#7a2c9c');
    c.fillStyle = sky; c.fillRect(-half, 0, half * 2, high);
    for (let i = 0; i < 32; i += 2) { const a0 = -Math.PI / 2 + i * Math.PI / 32 * 2 - Math.PI, a1 = a0 + Math.PI / 16; poly([[0, 3.2], [Math.cos(a0) * 40, 3.2 + Math.sin(a0) * 40], [Math.cos(a1) * 40, 3.2 + Math.sin(a1) * 40]], 'rgba(232,64,194,0.12)'); }
    for (let i = 0; i < 120; i++) sparkle(-half + rnd() * half * 2, rnd() * high * 0.7, 0.04 + rnd() * rnd() * 0.22, rnd() < 0.3 ? P.yellow : P.cream, rnd());
    for (const [x, lean, colour] of [[-9.5, 0.45, 'rgba(51,230,219,0.16)'], [9.5, -0.45, 'rgba(255,194,8,0.14)'], [-5.5, 0.8, 'rgba(232,64,194,0.14)'], [5.5, -0.8, 'rgba(51,230,219,0.12)']])
      poly([[x, high], [x + Math.sin(lean - 0.09) * 30, high - Math.cos(lean - 0.09) * 30], [x + Math.sin(lean + 0.09) * 30, high - Math.cos(lean + 0.09) * 30]], colour);
    let x = -half;
    while (x < half) {
      const wide = 0.9 + rnd() * 1.5, tall = 1.2 + rnd() * 3.4;
      c.fillStyle = rnd() < 0.5 ? '#1a1240' : '#231856'; c.fillRect(x, high - tall, wide, tall);
      for (let z = high - tall + 0.25; z < high - 0.2; z += 0.42) for (let u = x + 0.16; u < x + wide - 0.3; u += 0.36) { const roll = rnd(); c.fillStyle = roll < 0.4 ? P.yellow : roll < 0.48 ? P.teal : 'rgba(255,255,255,0.05)'; c.fillRect(u, z, 0.2, 0.26); }
      x += wide;
    }
    // the display's bay and the speakers either side of it
    const top = high - (DISPLAY.centre[1] - FLOOR + DISPLAY.size[1] / 2), bay = [DISPLAY.size[0] / 2 + 0.5, DISPLAY.size[1] + 1];
    c.fillStyle = P.ink; c.fillRect(-half, top - 0.5, half * 2, high - top + 0.5);
    stripes(() => { c.beginPath(); c.rect(-half, top - 0.5, half * 2, 0.22); }, P.yellow, P.ink, 0.22);
    for (const side of [-1, 1]) {
      const sx = side * (bay[0] + (half - bay[0]) / 2), sz = top + DISPLAY.size[1] / 2;
      disc(sx, sz, 1.5, '#0b0818', P.yellow, 0.1);
      for (let ring0 = 0; ring0 < 7; ring0++) for (let i = 0; i < 6 + ring0 * 6; i++) { const a = i / (6 + ring0 * 6) * Math.PI * 2, r = ring0 * 0.2 + 0.1; disc(sx + Math.cos(a) * r, sz + Math.sin(a) * r, 0.055, '#3b2f6e'); }
      disc(sx, sz, 0.1, '#3b2f6e');
    }
    // the tower, its storeys lit a colour each, and the title
    const tw = 2.3, tt = 0.55;
    poly([[-tw, top - 0.5], [-tw, tt + 1.1], [-tw + 0.5, tt + 1.1], [-tw + 0.5, tt], [tw - 0.5, tt], [tw - 0.5, tt + 1.1], [tw, tt + 1.1], [tw, top - 0.5]], '#3d2a8c', P.cream, 0.07);
    const storeys = [P.yellow, P.teal, '#3aa0ff', P.cream, '#ff4136', P.pink];
    storeys.forEach((tone, s) => {
      const z0 = tt + 0.35 + s * (top - 0.5 - tt - 0.45) / storeys.length, tall = (top - 0.5 - tt - 0.45) / storeys.length - 0.16, wide = s === 0 ? tw - 0.75 : tw - 0.22;
      c.fillStyle = '#150f30'; c.fillRect(-wide, z0, wide * 2, tall);
      for (let u = -wide + 0.1; u < wide - 0.2; u += 0.36) { if (Math.abs(u + 0.12) < 0.3) continue; c.fillStyle = rnd() < 0.8 ? tone : '#2a2060'; c.fillRect(u, z0 + 0.09, 0.24, tall - 0.18); }
    });
    c.fillStyle = '#0b0818'; c.fillRect(-0.3, tt + 0.3, 0.6, top - 0.8 - tt);
    for (let z = tt + 0.6, i = 0; z < top - 0.8; z += 0.42, i++) chevron(0, z, 0.16, Math.PI, i % 2 ? P.pink : P.yellow, 0.07);
    sparkle(0, tt - 0.2, 0.42, P.yellow);
    const titleZ = (tt + top - 0.5) / 2;
    c.save(); c.translate(-5.7, titleZ + 0.1); c.rotate(-4 * Math.PI / 180); c.scale(0.8, 0.8);
    const tape = [[-3.5, -1.05], [3.5, -1.2], [3.6, 1.05], [-3.4, 1.2]];
    poly(tape.map(([u, v]) => [u + 0.16, v + 0.16]), P.pink); poly(tape, P.yellow);
    label('GOING', 0.05, 0.02, 1.62, { fill: P.ink, spacing: 10 });
    c.restore();
    [...'DOWN'].forEach((letter, i) => label(letter, tw + 1.25 + i * 1.72, titleZ - 0.45 + i * 0.3, 2.05, { fill: P.cream, shadow: P.pink, stroke: P.ink, wide: 12, turn: 3 }));
    // score reels in the top corners, a seat's colour over each
    for (const side of [-1, 1]) for (let reel = 0; reel < 2; reel++) {
      const rx = side * (half - 1.75), rz = 0.6 + reel * 0.95, seat = (side < 0 ? 0 : 2) + reel;
      c.fillStyle = P.ink; c.fillRect(rx - 1.45, rz - 0.36, 2.9, 0.72); c.strokeStyle = css(SEATS[seat]); c.lineWidth = 0.07; c.strokeRect(rx - 1.45, rz - 0.36, 2.9, 0.72);
      [...['012500', '008750', '004250', '000500'][seat]].forEach((digit, i) => { c.fillStyle = P.cream; c.fillRect(rx - 1.35 + i * 0.46, rz - 0.27, 0.4, 0.54); label(digit, rx - 1.15 + i * 0.46, rz, 0.36, { fill: P.ink }); });
    }
    made.backglass = e.toDataURL('image/png');
  }

  // ---- the cabinet's panels: ink with the stripes of the title's tape ----
  {
    const [W, H] = PANEL, e = canvas(W, H);
    c = e.getContext('2d'); c.setTransform(H / 2, 0, 0, H / 2, 0, 0);
    c.fillStyle = P.ink; c.fillRect(0, 0, 8, 2);
    for (let i = 0; i < 12; i++) { poly([[i * 0.8 - 0.9, 2], [i * 0.8 - 0.5, 2], [i * 0.8 + 0.7, 0.9], [i * 0.8 + 0.3, 0.9]], [P.pink, P.yellow, P.teal][i % 3]); }
    c.fillStyle = P.ink; c.fillRect(0, 0, 8, 1.02);
    c.fillStyle = P.cream; c.fillRect(0, 0.92, 8, 0.07);
    for (let i = 0; i < 9; i++) starPath(0.45 + i * 0.9, 0.46, 0.2, i % 2 ? P.yellow : P.cream, 5, 0.45, 0);
    made.cabinet = e.toDataURL('image/png');
  }
  return made;
}

const browser = await launch({ width: 800, height: 600 });
const page = await browser.newPage();
await page.setContent(`<style>@font-face { font-family: A; src: url(data:font/ttf;base64,${face}); } body { margin: 0; font-family: A; }</style>x`);
await page.evaluate(() => document.fonts.load('100px A'));
const made = await page.evaluate(paint, { P: PALETTE, HALF, LANE, MIDDLE, BUMPERS, FLIPPERS, RAILS, TARGETS, DRAIN, PLUNGER, SEATS, CLUSTER, PAD, BULLSEYE, SLINGS, INSERTS, SIZE, GLASS, PANEL, BACKBOX, DISPLAY, FLOOR: Y });
await browser.close();
const save = (file, data) => fs.writeFileSync(path.join(kit, file), Buffer.from(data.split(',')[1], 'base64'));
fs.mkdirSync(path.join(kit, 'textures'), { recursive: true });
save(ART.playfield, made.playfield); save(ART.glow, made.glow); save(ART.backglass, made.backglass); save(ART.apron, made.cabinet);
fs.writeFileSync(path.join(kit, ART.stamp), JSON.stringify({ stamp: stamp() }));

const f = v => (Number.isInteger(v) ? v.toFixed(1) : String(+v.toFixed(4))) + 'f';
fs.writeFileSync(path.join(root, 'Code/ArcadeArt.gs'), `// Generated by tools/arcade-art.mjs. Do not edit.

/// <summary>Where the playfield's lamp windows are (tools/arcade-layout.mjs): the lift's button with a wedge a seat round it and an arc of floor lamps above, a ring of lamps round every rollover pad, a ring under every bumper.</summary>
public static class ArcadeArt
{
	public const float ClusterX = ${f(CLUSTER.x)}, ClusterZ = ${f(CLUSTER.z)}, Button = ${f(CLUSTER.button)}, WedgeIn = ${f(CLUSTER.wedge[0])}, WedgeOut = ${f(CLUSTER.wedge[1])}, Arc = ${f(CLUSTER.arc)}, ArcLamp = ${f(CLUSTER.lamp)}, ArcSweep = ${f(CLUSTER.sweep)};
	public const float PadPlate = ${f(PAD.plate)}, PadRing = ${f(PAD.ring)}, PadLamps = ${f(PAD.lamps)}, PadButton = ${f(PAD.button)}, Bullseye = ${f(BULLSEYE.plate)};
}
`);
console.log(`arcade-art: ${INSERTS.length} lamp windows, stamp ${stamp()}`);
