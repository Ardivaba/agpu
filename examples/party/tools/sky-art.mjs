// node examples/party/tools/sky-art.mjs
// The model city's printed sheets, drawn from its layout by a headless browser in the game's own face:
//   models/kit/textures/sky_ground.png        the city's base, the play square seen from above (-z up)
//   models/kit/textures/sky_masterplan.png    the master plan on the wall
//   models/kit/textures/sky_blueprint_N.png   blueprints: a tower, a pad, a spire
//   models/kit/textures/sky_title.png         the exhibition's title
//   models/kit/textures/sky_screen.png        the presentation screen
//   models/kit/textures/sky_apron.png         the table's apron
// Run it again when tools/sky-table.mjs or tools/sky-layout.mjs moves anything: the build says so.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from '../../../tools/web/browser.mjs';
import { HALF, ALTITUDE, PAD, SPIRES, DROPS } from './sky-table.mjs';
import { PALETTE, STREETS, STREET, ROADWAY, PLAZA, EDGE, BLOCKS, TOWERS, SHAFT, SPIRE_HEIGHTS, MASTERPLAN, BLUEPRINT, BLUEPRINTS, TITLE, SCREEN, ART, stamp } from './sky-layout.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), kit = path.join(root, 'models/kit');
const face = fs.readFileSync(path.join(root, 'fonts/Anton-Regular.ttf')).toString('base64');
const SIZE = 2048;

function paint(d) {
  const { P, HALF, ALTITUDE, PAD, SPIRES, DROPS, STREETS, STREET, ROADWAY, PLAZA, EDGE, BLOCKS, TOWERS, SHAFT, SPIRE_HEIGHTS, SIZE, MASTERPLAN, BLUEPRINT, BLUEPRINTS, TITLE, SCREEN } = d;
  let seed = 90417;
  const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const canvas = (w, h) => { const e = document.createElement('canvas'); e.width = w; e.height = h; return e; };
  const rgba = (hex, a) => `rgba(${[1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(',')},${a})`;
  let c;
  const cap = (() => { const m = canvas(8, 8).getContext('2d'); m.font = '1000px A'; return m.measureText('H').actualBoundingBoxAscent / 1000; })();
  const label = (text, x, z, high, o = {}) => {
    c.save(); c.translate(x, z); c.rotate((o.turn || 0) * Math.PI / 180); c.scale(high / (100 * cap), high / (100 * cap));
    c.font = '100px A'; c.textAlign = o.align || 'center'; c.textBaseline = 'alphabetic'; if ('letterSpacing' in c) c.letterSpacing = (o.spacing || 0) + 'px';
    c.fillStyle = o.fill || P.ink; c.fillText(text, 0, 50 * cap);
    c.restore();
  };
  const rect = (x0, z0, x1, z1, fill, round = 0) => { c.beginPath(); c.roundRect(x0, z0, x1 - x0, z1 - z0, round); c.fillStyle = fill; c.fill(); };
  const outline = (x0, z0, x1, z1, colour, wide, round = 0) => { c.beginPath(); c.roundRect(x0, z0, x1 - x0, z1 - z0, round); c.strokeStyle = colour; c.lineWidth = wide; c.setLineDash([]); c.stroke(); };
  const line = (x0, z0, x1, z1, colour, wide, dash) => { c.beginPath(); c.moveTo(x0, z0); c.lineTo(x1, z1); c.strokeStyle = colour; c.lineWidth = wide; c.lineCap = 'butt'; c.setLineDash(dash || []); c.stroke(); c.setLineDash([]); };
  const ring = (x, z, r, colour, wide, dash) => { c.beginPath(); c.arc(x, z, r, 0, 7); c.strokeStyle = colour; c.lineWidth = wide; c.setLineDash(dash || []); c.stroke(); c.setLineDash([]); };
  const disc = (x, z, r, fill) => { c.beginPath(); c.arc(x, z, r, 0, 7); c.fillStyle = fill; c.fill(); };
  const half = STREET / 2, road = ROADWAY / 2, shore = -HALF + EDGE, track = HALF - EDGE;
  const made = {};

  /** The city's plan: `ink` draws it as a plan in line only. */
  const city = ink => {
    const tone = (fill, alpha = 1) => ink ? rgba(P.ink, 0) : rgba(fill, alpha), pen = (colour, alpha = 1) => ink ? rgba(P.ink, 0.8) : rgba(colour, alpha);
    if (!ink) { c.fillStyle = P.pavement; c.fillRect(-HALF, -HALF, HALF * 2, HALF * 2); }
    // the blocks, a shade apart from the pavement round them
    for (const b of BLOCKS) { rect(b.x0 + 0.1, b.z0 + 0.1, b.x1 - 0.1, b.z1 - 0.1, tone(P.board), 0.12); outline(b.x0 + 0.1, b.z0 + 0.1, b.x1 - 0.1, b.z1 - 0.1, pen('#a79f8c', 0.9), 0.03, 0.12); }
    // the canal along the far edges, its quays
    for (const [x0, z0, x1, z1] of [[-HALF, -HALF, HALF, shore], [-HALF, -HALF, shore, HALF]]) rect(x0, z0, x1, z1, tone(P.water));
    if (!ink) for (let n = 0; n < 150; n++) { const t = (rnd() * 2 - 1) * HALF, e = -HALF + 0.12 + rnd() * (EDGE - 0.3), long = 0.25 + rnd() * 0.5, along = rnd() < 0.5; line(along ? t : e, along ? e : t, along ? t + long : e, along ? e : t + long, rgba('#ffffff', 0.35), 0.035); }
    line(shore, shore, HALF, shore, pen('#f4efe2'), 0.09); line(shore, shore, shore, HALF, pen('#f4efe2'), 0.09); line(shore + 0.06, shore + 0.06, HALF, shore + 0.06, pen(P.waterDark, 0.8), 0.03); line(shore + 0.06, shore + 0.06, shore + 0.06, HALF, pen(P.waterDark, 0.8), 0.03);
    // the railway along the two edges toward the camera: ballast, sleepers, rails
    for (const along of [0, 1]) {
      const at = (t, e) => along ? [e, t] : [t, e], mid = (track + HALF) / 2 + 0.05;
      if (!ink) { c.fillStyle = P.ballast; c.fillRect(...at(shore, track + 0.12), ...(along ? [EDGE - 0.12, HALF - shore] : [HALF - shore, EDGE - 0.12])); }
      for (let t = shore + 0.15; t < HALF; t += 0.3) line(...at(t, mid - 0.33), ...at(t, mid + 0.33), pen(P.sleeper), 0.1);
      for (const side of [-0.2, 0.2]) line(...at(shore, mid + side), ...at(HALF, mid + side), pen(P.rail), 0.05);
    }
    // the streets: asphalt between two pavements, a dashed middle line, kerbs
    for (const s of STREETS) for (const along of [0, 1]) {
      const at = (t, e) => along ? [e, t] : [t, e];
      if (!ink) { c.fillStyle = P.road; c.fillRect(...at(-HALF, s - road), ...(along ? [ROADWAY, HALF * 2] : [HALF * 2, ROADWAY])); }
      for (const side of [-road, road]) line(...at(-HALF, s + side), ...at(HALF, s + side), pen('#f7f4ea'), 0.045);
    }
    for (const s of STREETS) for (const along of [0, 1]) {
      const at = (t, e) => along ? [e, t] : [t, e];
      for (let n = 0; n <= STREETS.length; n++) {
        const from = n === 0 ? -HALF + 0.2 : STREETS[n - 1] + half + 0.55, to = n === STREETS.length ? HALF - 0.2 : STREETS[n] - half - 0.55;
        line(...at(from, s), ...at(to, s), pen(P.line, 0.95), 0.05, [0.32, 0.26]);
        // a crossing at each end of the stretch
        if (!ink) for (const end of [n === 0 ? null : from - 0.38, n === STREETS.length ? null : to + 0.38]) if (end !== null) for (let q = -road + 0.12; q < road - 0.05; q += 0.2) line(...at(end - 0.14, s + q), ...at(end + 0.14, s + q), rgba(P.line, 0.95), 0.1);
      }
    }
    // where the streets cross the canal and the railway: a bridge's parapets, a crossing's boards
    for (const s of STREETS) for (const along of [0, 1]) {
      const at = (t, e) => along ? [e, t] : [t, e];
      for (const side of [-road - 0.08, road + 0.08]) line(...at(-HALF, s + side), ...at(shore + 0.1, s + side), pen('#f4efe2'), 0.12);
      if (!ink) { c.fillStyle = '#6b5a45'; c.fillRect(...at(track + 0.2, s - road), ...(along ? [ROADWAY, EDGE - 0.3] : [EDGE - 0.3, ROADWAY])); }
    }
    // the central square: rings of paving round the landmark
    disc(0, 0, PLAZA, tone(P.plaza)); ring(0, 0, PLAZA, pen('#f7f4ea'), 0.07);
    for (let n = 1; n <= 4; n++) ring(0, 0, PLAZA * n / 5 + 0.3, pen(P.plazaDark, 0.8), 0.035);
    for (let n = 0; n < 24; n++) { const a = n * Math.PI / 12; line(Math.cos(a) * (SPIRES[0][2] + 0.1), Math.sin(a) * (SPIRES[0][2] + 0.1), Math.cos(a) * PLAZA, Math.sin(a) * PLAZA, pen(P.plazaDark, 0.55), 0.03); }
    // every lot by what stands on it
    for (const b of BLOCKS) for (const l of b.lots) {
      const g = 0.07, w = l.x1 - l.x0, h = l.z1 - l.z0, cx = (l.x0 + l.x1) / 2, cz = (l.z0 + l.z1) / 2;
      if (l.use === 'green' || l.use === 'park') {
        rect(l.x0 + 0.16, l.z0 + 0.16, l.x1 - 0.16, l.z1 - 0.16, tone(P.grass), 0.2); outline(l.x0 + 0.16, l.z0 + 0.16, l.x1 - 0.16, l.z1 - 0.16, pen(P.grassDark), 0.04, 0.2);
        if (!ink) for (let n = 0; n < w * h * 5; n++) disc(l.x0 + 0.3 + rnd() * (w - 0.6), l.z0 + 0.3 + rnd() * (h - 0.6), 0.08 + rnd() * 0.16, rgba(P.grassDark, 0.35));
        if (l.use === 'park') {
          c.beginPath(); c.moveTo(l.x0 + 0.16, cz + 0.5); c.bezierCurveTo(cx - 0.6, cz + 0.2, cx - 0.2, cz - 0.9, l.x1 - 0.16, cz - 0.4); c.strokeStyle = pen('#efe4c4'); c.lineWidth = 0.28; c.stroke();
          c.beginPath(); c.moveTo(cx - 0.3, l.z0 + 0.16); c.bezierCurveTo(cx + 0.5, cz - 0.5, cx - 0.6, cz + 0.4, cx + 0.4, l.z1 - 0.16); c.lineWidth = 0.24; c.stroke();
          c.beginPath(); c.ellipse(l.x0 + 1, l.z1 - 0.95, 0.62, 0.42, 0.3, 0, 7); c.fillStyle = tone(P.water); c.fill(); c.strokeStyle = pen(P.waterDark); c.lineWidth = 0.04; c.stroke();
        }
      } else if (l.use === 'parking' || l.use === 'depot') {
        rect(l.x0 + 0.14, l.z0 + 0.14, l.x1 - 0.14, l.z1 - 0.14, tone('#74777f'), 0.08);
        for (let t = l.x0 + 0.3; t < l.x1 - 0.2; t += l.use === 'depot' ? 0.62 : 0.4) { line(t, l.z0 + 0.2, t, l.z0 + (l.use === 'depot' ? 1.9 : 0.75), pen(P.line, 0.9), 0.035); if (l.use === 'depot') line(t, l.z1 - 0.2, t, l.z1 - 1.1, pen(P.yellow, 0.9), 0.035); }
      } else if (l.use === 'civic' || l.use === 'fair') {
        rect(l.x0 + 0.14, l.z0 + 0.14, l.x1 - 0.14, l.z1 - 0.14, tone(l.use === 'fair' ? '#ecd3b8' : P.plaza), 0.1);
        for (let t = 0.5; t < w - 0.3; t += 0.5) { line(l.x0 + t, l.z0 + 0.14, l.x0 + t, l.z1 - 0.14, pen(P.plazaDark, 0.5), 0.025); line(l.x0 + 0.14, l.z0 + t, l.x1 - 0.14, l.z0 + t, pen(P.plazaDark, 0.5), 0.025); }
        if (l.use === 'fair') for (const [x, z, r] of [[cx + 0.2, cz - 0.4, 1.15], [l.x0 + 0.8, l.z1 - 0.8, 0.5]]) { disc(x, z, r, tone('#f6e9d2')); ring(x, z, r, pen('#d9895b'), 0.05); }
      } else if (l.use === 'tower') {
        rect(l.x0 + g, l.z0 + g, l.x1 - g, l.z1 - g, tone('#dcd6c6'), 0.05);
      } else if (l.use === 'spire') {
        rect(l.x0 + g, l.z0 + g, l.x1 - g, l.z1 - g, tone(P.plaza), 0.05);
      } else if (l.use !== 'plaza') {
        rect(l.x0 + g, l.z0 + g, l.x1 - g, l.z1 - g, tone('#b9b2a0'), 0.04); outline(l.x0 + g, l.z0 + g, l.x1 - g, l.z1 - g, pen('#8f8876'), 0.03, 0.04);
        if (ink) { line(l.x0 + g, l.z0 + g, l.x1 - g, l.z1 - g, pen(P.ink), 0.015); line(l.x1 - g, l.z0 + g, l.x0 + g, l.z1 - g, pen(P.ink), 0.015); }
      }
    }
    // the eight towers' plots and the spires' feet
    TOWERS.forEach(([x, z], k) => {
      rect(x - SHAFT / 2 - 0.22, z - SHAFT / 2 - 0.22, x + SHAFT / 2 + 0.22, z + SHAFT / 2 + 0.22, tone('#efeadc'), 0.1); outline(x - SHAFT / 2 - 0.22, z - SHAFT / 2 - 0.22, x + SHAFT / 2 + 0.22, z + SHAFT / 2 + 0.22, pen('#8f8876'), 0.04, 0.1);
      ring(x, z, PAD, pen('#8f8876', 0.7), 0.03, [0.12, 0.1]);
      if (ink) label('T' + (k + 1), x, z, 0.5);
    });
    SPIRES.forEach(([x, z, r], n) => { if (n) { disc(x, z, r + 0.12, tone(P.plaza)); ring(x, z, r + 0.12, pen('#f7f4ea'), 0.05); } ring(x, z, r, pen(P.plazaDark, 0.9), 0.04, ink ? [] : [0.14, 0.1]); if (ink) { line(x - r, z, x + r, z, pen(P.ink), 0.02); line(x, z - r, x, z + r, pen(P.ink), 0.02); } });
    // a landing mark at every place for cargo: the same at all of them
    for (const [x, z] of DROPS) {
      disc(x, z, 0.62, ink ? rgba(P.ink, 0) : rgba(P.mark, 0.16)); ring(x, z, 0.62, pen(P.mark, 0.92), 0.06); ring(x, z, 0.4, pen(P.mark, 0.6), 0.03, [0.1, 0.08]);
      for (let n = 0; n < 4; n++) { const a = n * Math.PI / 2 + Math.PI / 4; line(x + Math.cos(a) * 0.62, z + Math.sin(a) * 0.62, x + Math.cos(a) * 0.86, z + Math.sin(a) * 0.86, pen(P.mark, 0.92), 0.06); }
    }
  };

  // ---- the city's base ----
  {
    const e = canvas(SIZE, SIZE), k = SIZE / (HALF * 2);
    c = e.getContext('2d'); c.setTransform(k, 0, 0, k, SIZE / 2, SIZE / 2);
    city(false);
    // the planner's hand: a faint survey grid, a number on every block
    for (let t = -HALF + 1; t < HALF; t += 2) { line(t, -HALF, t, HALF, rgba(P.ink, 0.05), 0.02); line(-HALF, t, HALF, t, rgba(P.ink, 0.05), 0.02); }
    BLOCKS.forEach((b, n) => label(String.fromCharCode(65 + b.i) + (b.j + 1), b.x0 + 0.34, b.z1 - 0.3, 0.16, { fill: rgba(P.ink, 0.5) }));
    made.ground = e.toDataURL('image/png');
  }

  const sheet = (w, h, fill) => { const e = canvas(w, h); c = e.getContext('2d'); c.fillStyle = fill; c.fillRect(0, 0, w, h); return e; };
  const frame = (w, h, colour, inset = 24) => { c.strokeStyle = colour; c.lineWidth = 5; c.setLineDash([]); c.strokeRect(inset, inset, w - inset * 2, h - inset * 2); c.lineWidth = 1.5; c.strokeRect(inset + 10, inset + 10, w - inset * 2 - 20, h - inset * 2 - 20); };
  // ---- the master plan: the city in ink on cream, its title block, its scale ----
  {
    const [w, h] = MASTERPLAN.pixels, e = sheet(w, h, '#f1ead6');
    frame(w, h, P.ink);
    const k = (h - 130) / (HALF * 2);
    c.save(); c.translate(70 + HALF * k, h / 2); c.scale(k, k); c.beginPath(); c.rect(-HALF, -HALF, HALF * 2, HALF * 2); c.clip(); c.fillStyle = '#f7f2e2'; c.fillRect(-HALF, -HALF, HALF * 2, HALF * 2); city(false); c.fillStyle = rgba('#f1ead6', 0.45); c.fillRect(-HALF, -HALF, HALF * 2, HALF * 2); city(true); c.restore();
    c.strokeStyle = P.ink; c.lineWidth = 4; c.strokeRect(70, 65, HALF * 2 * k, HALF * 2 * k);
    const left = 70 + HALF * 2 * k + 70, wide = w - left - 70;
    label('CITY OF', left + wide / 2, 150, 120); label('TOMORROW', left + wide / 2, 300, 120);
    c.fillStyle = P.ink; c.fillRect(left, 390, wide, 6);
    label('MASTER PLAN  ·  SHEET 01', left + wide / 2, 440, 34, { spacing: 4 }); label('SCALE 1 : 6', left + wide / 2, 500, 34, { spacing: 4 });
    ['EIGHT HOME TOWERS, A PAD ON EACH', 'FIVE SPIRES ABOVE THE FLIGHT LEVEL', 'TWELVE LANDING MARKS FOR CARGO', 'FLIGHT LEVEL ' + ALTITUDE + ' M'].forEach((text, n) => { c.fillStyle = P.ink; c.fillRect(left + 10, 575 + n * 62, 22, 22); label(text, left + 50, 586 + n * 62, 28, { align: 'left' }); });
    for (let n = 0; n < 5; n++) { c.fillStyle = n % 2 ? '#f1ead6' : P.ink; c.fillRect(left + n * wide / 5, h - 150, wide / 5, 20); } c.strokeStyle = P.ink; c.lineWidth = 3; c.strokeRect(left, h - 150, wide, 20);
    c.save(); c.translate(left + wide - 70, h - 250); c.beginPath(); c.moveTo(0, -60); c.lineTo(26, 40); c.lineTo(0, 18); c.lineTo(-26, 40); c.closePath(); c.fillStyle = P.ink; c.fill(); c.restore(); label('N', left + wide - 70, h - 335, 34);
    made.masterplan = e.toDataURL('image/png');
  }
  // ---- blueprints: white line on blue ----
  for (let n = 0; n < BLUEPRINTS; n++) {
    const [w, h] = BLUEPRINT.pixels, e = sheet(w, h, P.blueprint), white = 'rgba(235,244,255,0.92)', faint = 'rgba(235,244,255,0.16)';
    for (let t = 40; t < w; t += 40) { c.fillStyle = faint; c.fillRect(t, 0, 1.5, h); } for (let t = 40; t < h; t += 40) { c.fillStyle = faint; c.fillRect(0, t, w, 1.5); }
    frame(w, h, white, 20);
    c.strokeStyle = white; c.fillStyle = white; c.lineWidth = 3; c.lineJoin = 'miter';
    const dim = (x0, y0, x1, y1, text) => { c.lineWidth = 1.5; c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke(); for (const [x, y] of [[x0, y0], [x1, y1]]) { c.beginPath(); c.arc(x, y, 5, 0, 7); c.fill(); } label(text, (x0 + x1) / 2 + (x0 === x1 ? 44 : 0), (y0 + y1) / 2 - (x0 === x1 ? 0 : 20), 20, { fill: white }); c.lineWidth = 3; };
    if (n === 0) {
      const m = 86, base = h - 110, x = 330;
      c.strokeRect(x - SHAFT / 2 * m, base - (ALTITUDE - 0.3) * m, SHAFT * m, (ALTITUDE - 0.3) * m); c.strokeRect(x - PAD * m, base - ALTITUDE * m, PAD * 2 * m, 0.3 * m);
      for (let f = 1; f < 11; f++) { c.lineWidth = 1.2; c.beginPath(); c.moveTo(x - SHAFT / 2 * m, base - f * 0.52 * m); c.lineTo(x + SHAFT / 2 * m, base - f * 0.52 * m); c.stroke(); } for (let q = -3; q <= 3; q++) { c.beginPath(); c.moveTo(x + q * 0.29 * m, base); c.lineTo(x + q * 0.29 * m, base - (ALTITUDE - 0.3) * m); c.stroke(); } c.lineWidth = 3;
      c.beginPath(); c.moveTo(60, base); c.lineTo(w - 60, base); c.stroke();
      dim(x + PAD * m + 50, base, x + PAD * m + 50, base - ALTITUDE * m, ALTITUDE + ' M'); dim(x - PAD * m, base - ALTITUDE * m - 36, x + PAD * m, base - ALTITUDE * m - 36, 'PAD ' + PAD * 2 + ' M');
      c.beginPath(); c.arc(870, 330, PAD * m, 0, 7); c.stroke(); c.beginPath(); c.arc(870, 330, PAD * m * 0.8, 0, 7); c.setLineDash([10, 8]); c.stroke(); c.setLineDash([]);
      c.fillRect(870 - 62, 330 - 72, 26, 144); c.fillRect(870 + 36, 330 - 72, 26, 144); c.fillRect(870 - 62, 330 - 13, 124, 26);
      label('HOME TOWER', 870, h - 150, 46, { fill: white }); label('ELEVATION AND PAD', 870, h - 92, 24, { fill: white, spacing: 3 });
    } else if (n === 1) {
      const k = (h - 170) / (HALF * 2);
      c.save(); c.translate(60 + HALF * k, 70 + HALF * k); c.scale(k, k);
      c.lineWidth = 0.07; c.strokeRect(-HALF, -HALF, HALF * 2, HALF * 2);
      for (const s of STREETS) for (const side of [-STREET / 2, STREET / 2]) { c.lineWidth = 0.04; c.beginPath(); c.moveTo(s + side, -HALF); c.lineTo(s + side, HALF); c.moveTo(-HALF, s + side); c.lineTo(HALF, s + side); c.stroke(); }
      c.lineWidth = 0.09; for (const [x, z] of TOWERS) { c.beginPath(); c.arc(x, z, PAD, 0, 7); c.stroke(); c.fillRect(x - 0.3, z - 0.3, 0.6, 0.6); }
      for (const [x, z, r] of SPIRES) { c.beginPath(); c.arc(x, z, r, 0, 7); c.fill(); }
      c.lineWidth = 0.05; c.setLineDash([0.3, 0.25]); c.beginPath(); c.arc(0, 0, Math.hypot(...TOWERS[0]), 0, 7); c.stroke(); c.setLineDash([]);
      for (const [x, z] of DROPS) { c.beginPath(); c.moveTo(x - 0.4, z); c.lineTo(x + 0.4, z); c.moveTo(x, z - 0.4); c.lineTo(x, z + 0.4); c.stroke(); }
      c.restore();
      label('AIR TRAFFIC', 900, 150, 46, { fill: white }); label('TOWERS, SPIRES', 900, 215, 24, { fill: white, spacing: 3 }); label('AND LANDING MARKS', 900, 255, 24, { fill: white, spacing: 3 });
      c.beginPath(); c.arc(790, 380, 20, 0, 7); c.stroke(); label('HOME PAD', 830, 380, 22, { fill: white, align: 'left' }); c.beginPath(); c.arc(790, 440, 16, 0, 7); c.fill(); label('SPIRE', 830, 440, 22, { fill: white, align: 'left' });
      c.beginPath(); c.moveTo(772, 500); c.lineTo(808, 500); c.moveTo(790, 482); c.lineTo(790, 518); c.stroke(); label('CARGO', 830, 500, 22, { fill: white, align: 'left' });
    } else {
      const m = 46, base = h - 110;
      c.beginPath(); c.moveTo(60, base); c.lineTo(w - 60, base); c.stroke();
      SPIRES.forEach(([, , r], i) => {
        const x = 150 + i * 215, tall = SPIRE_HEIGHTS[i] * m, wide = Math.min(r, 0.95) * m;
        c.beginPath(); c.moveTo(x - wide, base); c.lineTo(x - wide * 0.8, base - tall * 0.72); c.lineTo(x - wide * 0.25, base - tall * 0.86); c.lineTo(x, base - tall); c.lineTo(x + wide * 0.25, base - tall * 0.86); c.lineTo(x + wide * 0.8, base - tall * 0.72); c.lineTo(x + wide, base); c.stroke();
        for (let f = 1; f < 12; f++) { c.lineWidth = 1.2; c.beginPath(); c.moveTo(x - wide * 0.85, base - f * tall * 0.06); c.lineTo(x + wide * 0.85, base - f * tall * 0.06); c.stroke(); c.lineWidth = 3; }
        label(SPIRE_HEIGHTS[i] + ' M', x, base - tall - 34, 22, { fill: white });
      });
      c.setLineDash([14, 10]); c.beginPath(); c.moveTo(60, base - ALTITUDE * m); c.lineTo(w - 60, base - ALTITUDE * m); c.stroke(); c.setLineDash([]);
      label('FLIGHT LEVEL', w - 70, base - ALTITUDE * m - 22, 20, { fill: white, align: 'right' }); label('THE FIVE SPIRES', w / 2, 96, 46, { fill: white });
    }
    made['blueprint' + n] = e.toDataURL('image/png');
  }
  // ---- the exhibition's title ----
  {
    const [w, h] = TITLE.pixels, e = sheet(w, h, '#f4eede');
    c.fillStyle = P.yellow; c.fillRect(0, 0, w, 26); c.fillRect(0, h - 26, w, 26);
    label('CITY OF TOMORROW', w / 2, h / 2 + 4, 150, { spacing: 10 });
    made.title = e.toDataURL('image/png');
  }
  // ---- the presentation screen: the skyline and a chart ----
  {
    const [w, h] = SCREEN.pixels, e = sheet(w, h, '#0f1b2e');
    const sky = c.createLinearGradient(0, 0, 0, h); sky.addColorStop(0, '#16335c'); sky.addColorStop(1, '#f08a4b'); c.fillStyle = sky; c.fillRect(0, 0, w, h);
    c.beginPath(); c.arc(w * 0.68, h * 0.72, 120, 0, 7); c.fillStyle = '#ffd98a'; c.fill();
    for (let n = 0; n < 34; n++) { const x = n * w / 34, tall = 80 + rnd() * 260 * (0.4 + 0.6 * Math.abs(Math.sin(n * 0.7))); c.fillStyle = '#0d1626'; c.fillRect(x, h - tall, w / 34 + 1, tall); for (let q = 0; q < tall / 22 - 1; q++) for (let p = 0; p < 3; p++) if (rnd() < 0.55) { c.fillStyle = '#ffd98a'; c.fillRect(x + 6 + p * 10, h - tall + 10 + q * 22, 5, 9); } }
    label('SKYLINE 2040', 60, 86, 76, { fill: '#ffffff', align: 'left', spacing: 6 }); label('EVERY ROOF A LANDING PAD', 60, 156, 30, { fill: '#ffd98a', align: 'left', spacing: 4 });
    made.screen = e.toDataURL('image/png');
  }
  // ---- the table's apron: wood with a brass plate now and then ----
  {
    const e = sheet(1024, 256, P.wood);
    for (let n = 0; n < 260; n++) { c.fillStyle = `rgba(${rnd() < 0.5 ? '40,22,8' : '190,140,90'},${0.05 + rnd() * 0.1})`; c.fillRect(rnd() * 1024, rnd() * 256, 80 + rnd() * 320, 1 + rnd() * 3); }
    c.fillStyle = 'rgba(30,16,6,0.5)'; c.fillRect(0, 0, 1024, 10); c.fillRect(0, 246, 1024, 10);
    c.fillStyle = '#c9a24a'; c.beginPath(); c.roundRect(332, 78, 360, 100, 8); c.fill(); c.strokeStyle = '#6e561f'; c.lineWidth = 3; c.stroke();
    label('CITY OF TOMORROW', 512, 112, 30, { fill: '#3b2d0e', spacing: 3 }); label('MODEL 1 : 6', 512, 152, 22, { fill: '#3b2d0e', spacing: 4 });
    made.apron = e.toDataURL('image/png');
  }
  return made;
}

const browser = await launch({ width: 800, height: 600 });
const page = await browser.newPage();
await page.setContent(`<style>@font-face { font-family: A; src: url(data:font/ttf;base64,${face}); } body { margin: 0; font-family: A; }</style>x`);
await page.evaluate(() => document.fonts.load('100px A'));
const made = await page.evaluate(paint, { P: PALETTE, HALF, ALTITUDE, PAD, SPIRES, DROPS, STREETS, STREET, ROADWAY, PLAZA, EDGE, BLOCKS, TOWERS, SHAFT, SPIRE_HEIGHTS, SIZE, MASTERPLAN, BLUEPRINT, BLUEPRINTS, TITLE, SCREEN });
await browser.close();
fs.mkdirSync(path.join(kit, 'textures'), { recursive: true });
const write = (file, data) => fs.writeFileSync(path.join(kit, file), Buffer.from(data.split(',')[1], 'base64'));
write(ART.ground, made.ground); write(ART.masterplan, made.masterplan); write(ART.title, made.title); write(ART.screen, made.screen); write(ART.apron, made.apron);
for (let n = 0; n < BLUEPRINTS; n++) write(ART.blueprint(n), made['blueprint' + n]);
fs.writeFileSync(path.join(kit, ART.stamp), JSON.stringify({ stamp: stamp() }));
console.log(`sky-art: ${4 + BLUEPRINTS + 1} sheets, stamp ${stamp()}`);
