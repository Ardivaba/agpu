// node examples/party/tools/war-art.mjs
// The war room's painted sheets, drawn from the sand table's layout by a headless browser in the game's own face:
//   models/kit/textures/war_terrain.png      the sand table, the play square seen from above (-z up)
//   models/kit/textures/war_wallmap.png      the theatre map on the wall, its pins and strings
//   models/kit/textures/war_blackboard.png   the attack plan in chalk
//   models/kit/textures/war_banner.png       the room's banner
//   models/kit/textures/war_scope.png        a radar scope
//   models/kit/textures/war_panel.png        the table's stencilled apron
// Run it again when tools/war-table.mjs moves anything: the build says so.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from '../../../tools/web/browser.mjs';
import { HALF, COVER, SPAWN_RING } from './war-table.mjs';
import { PALETTE, GRID, WALLMAP, BOARD, BANNER, SCOPE, PANEL, ART, stamp } from './war-layout.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), kit = path.join(root, 'models/kit');
const face = fs.readFileSync(path.join(root, 'fonts/Anton-Regular.ttf')).toString('base64');
const SIZE = 2048;

function paint(d) {
  const { P, HALF, COVER, GRID, SIZE, WALLMAP, BOARD, BANNER, SCOPE, PANEL } = d;
  let seed = 61184;
  const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const canvas = (w, h) => { const e = document.createElement('canvas'); e.width = w; e.height = h; return e; };
  const rgba = (hex, a) => `rgba(${[1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(',')},${a})`;
  let c;
  const cap = (() => { const m = canvas(8, 8).getContext('2d'); m.font = '1000px A'; return m.measureText('H').actualBoundingBoxAscent / 1000; })();
  const label = (text, x, z, high, o = {}) => {
    c.save(); c.translate(x, z); c.rotate((o.turn || 0) * Math.PI / 180); c.scale(high / (100 * cap), high / (100 * cap));
    c.font = '100px A'; c.textAlign = o.align || 'center'; c.textBaseline = 'alphabetic'; if ('letterSpacing' in c) c.letterSpacing = (o.spacing || 0) + 'px';
    if (o.stroke) { c.strokeStyle = o.stroke; c.lineWidth = o.wide || 10; c.lineJoin = 'round'; c.strokeText(text, 0, 50 * cap); }
    c.fillStyle = o.fill || P.ink; c.fillText(text, 0, 50 * cap);
    c.restore();
  };
  const blob = (x, z, r, colour, alpha, squash = 1, turn = 0) => {
    c.save(); c.translate(x, z); c.rotate(turn); c.scale(1, squash);
    const g = c.createRadialGradient(0, 0, 0, 0, 0, r); g.addColorStop(0, rgba(colour, alpha)); g.addColorStop(0.55, rgba(colour, alpha * 0.7)); g.addColorStop(1, rgba(colour, 0));
    c.fillStyle = g; c.beginPath(); c.arc(0, 0, r, 0, 7); c.fill(); c.restore();
  };
  const smooth = points => { c.beginPath(); c.moveTo(...points[0]); for (let i = 1; i < points.length - 1; i++) c.quadraticCurveTo(...points[i], (points[i][0] + points[i + 1][0]) / 2, (points[i][1] + points[i + 1][1]) / 2); c.lineTo(...points[points.length - 1]); };
  const stroke = (colour, wide, dash) => { c.strokeStyle = colour; c.lineWidth = wide; c.lineCap = 'round'; c.lineJoin = 'round'; c.setLineDash(dash || []); c.stroke(); c.setLineDash([]); };
  const line = (x0, z0, x1, z1, colour, wide, dash) => { c.beginPath(); c.moveTo(x0, z0); c.lineTo(x1, z1); stroke(colour, wide, dash); };
  /** A staff officer's arrow: a broad curved shaft from a, bent toward k, with its head at b. */
  const arrow = (a, k, b, colour, wide = 0.5, alpha = 0.72) => {
    const dx = b[0] - k[0], dz = b[1] - k[1], far = Math.hypot(dx, dz), ux = dx / far, uz = dz / far, neck = [b[0] - ux * wide * 2.1, b[1] - uz * wide * 2.1];
    c.save(); c.globalAlpha = alpha;
    c.beginPath(); c.moveTo(...a); c.quadraticCurveTo(...k, ...neck); c.strokeStyle = colour; c.lineWidth = wide; c.lineCap = 'butt'; c.stroke();
    c.beginPath(); c.moveTo(...b); c.lineTo(neck[0] - uz * wide * 1.35, neck[1] + ux * wide * 1.35); c.lineTo(neck[0] + uz * wide * 1.35, neck[1] - ux * wide * 1.35); c.closePath(); c.fillStyle = colour; c.fill();
    c.restore();
  };
  /** A unit's map symbol: a frame with a cross (foot), an oval (armour) or a wing (air), its size ticks over it. */
  const unit = (x, z, kind, colour, turn = 0, size = 1) => {
    c.save(); c.translate(x, z); c.rotate(turn * Math.PI / 180); c.scale(size, size);
    c.fillStyle = rgba(P.cream, 0.82); c.fillRect(-0.7, -0.45, 1.4, 0.9); c.strokeStyle = colour; c.lineWidth = 0.09; c.lineJoin = 'miter'; c.strokeRect(-0.7, -0.45, 1.4, 0.9);
    c.beginPath();
    if (kind === 0) { c.moveTo(-0.7, -0.45); c.lineTo(0.7, 0.45); c.moveTo(0.7, -0.45); c.lineTo(-0.7, 0.45); }
    else if (kind === 1) c.ellipse(0, 0, 0.45, 0.24, 0, 0, 7);
    else { c.moveTo(-0.5, 0.18); c.quadraticCurveTo(0, -0.42, 0.5, 0.18); c.moveTo(0, -0.12); c.lineTo(0, 0.3); }
    c.stroke();
    for (const t of [-0.16, 0.16]) { c.beginPath(); c.moveTo(t, -0.56); c.lineTo(t, -0.78); c.stroke(); }
    c.restore();
  };
  const made = {};

  // ---- the sand table ----
  {
    const e = canvas(SIZE, SIZE), k = SIZE / (HALF * 2);
    c = e.getContext('2d'); c.setTransform(k, 0, 0, k, SIZE / 2, SIZE / 2);
    c.fillStyle = P.sand; c.fillRect(-HALF, -HALF, HALF * 2, HALF * 2);
    // the ground: earth and dry grass in broad patches, greener toward two corners
    for (let n = 0; n < 90; n++) { const x = (rnd() * 2 - 1) * HALF, z = (rnd() * 2 - 1) * HALF, green = (x - z) / (HALF * 2) * (rnd() < 0.5 ? 1 : -1) > 0.1 || rnd() < 0.25; blob(x, z, 1.6 + rnd() * 3.4, green ? (rnd() < 0.5 ? P.grass : P.olive) : P.earth, 0.2 + rnd() * 0.25, 0.5 + rnd() * 0.5, rnd() * 3); }
    for (const [x, z, r] of [[8.6, -9.6, 5.2], [-9, 9.4, 5], [-9.6, -9.4, 3.6], [9.4, 9.2, 3.4]]) blob(x, z, r, P.grass, 0.5, 0.8, 0.6);
    // two hills by their contours
    for (const [x, z, r, turn] of [[8.8, -9.7, 3.3, 0.5], [-9.2, 9.6, 3.1, 2.2]]) for (let ring = 0; ring < 4; ring++) {
      const pts = Array.from({ length: 13 }, (_, n) => { const a = n / 12 * Math.PI * 2, q = r * (1 - ring * 0.23) * (1 + 0.14 * Math.sin(a * 3 + turn + ring) + 0.08 * Math.sin(a * 5 + ring * 2)); return [x + Math.cos(a) * q * 1.15, z + Math.sin(a) * q * 0.85]; });
      blob(x, z, r * (1 - ring * 0.23), '#b8a878', 0.1, 0.8, 0); smooth(pts); stroke(rgba('#5d4a2e', 0.5), 0.045);
    }
    // ploughed fields and an orchard
    const field = (x, z, w, h, turn, a, b, pitch = 0.3) => {
      c.save(); c.translate(x, z); c.rotate(turn); c.beginPath(); c.rect(-w / 2, -h / 2, w, h); c.clip(); c.fillStyle = a; c.fillRect(-w, -h, w * 2, h * 2);
      for (let t = -w; t < w; t += pitch) { c.fillStyle = b; c.fillRect(t, -h, pitch * 0.45, h * 2); }
      c.restore(); c.save(); c.translate(x, z); c.rotate(turn); c.strokeStyle = rgba('#4a3d26', 0.55); c.lineWidth = 0.07; c.strokeRect(-w / 2, -h / 2, w, h); c.restore();
    };
    field(-9.3, -10.3, 4.6, 3, 0.12, '#8b7446', '#75603a'); field(-11.2, -6.6, 2.4, 2.8, 0.12, '#77803f', '#687238', 0.24); field(9.9, 9.9, 4.2, 3.6, -0.2, '#8f7a4a', '#7a6640');
    field(3.6, -11.2, 3, 2.4, 1.62, '#7d8442', '#6c7439', 0.26); field(-3.4, 11.3, 3.2, 2.4, 0.05, '#8b7446', '#74603a', 0.26);
    for (let i = 0; i < 5; i++) for (let j = 0; j < 4; j++) { const x = 9.6 + i * 0.62 + (j % 2) * 0.2, z = 2.3 + j * 0.62; blob(x, z, 0.3, '#3f4f2a', 0.85); }
    // the dry riverbed: cracked pale silt between darker banks, stones in it
    const river = [[-13.4, -3.3], [-10.6, -3], [-8, -2.5], [-5.2, -3.4], [-3, -2.2], [-2.9, 1.6], [-2.2, 4.2], [0.4, 6.6], [2.9, 7.6], [3.9, 10], [4.4, 11.8], [5.6, 13.4]];
    smooth(river); stroke(rgba('#5a4930', 0.75), 1.75); smooth(river); stroke('#b3a57e', 1.3); smooth(river); stroke(rgba('#c9bd97', 0.8), 0.7, [1.3, 0.35]);
    for (let n = 0; n < 80; n++) { const i = 1 + Math.floor(rnd() * (river.length - 2)), t = rnd(), x = river[i][0] + (river[i + 1][0] - river[i][0]) * t + (rnd() - 0.5) * 0.9, z = river[i][1] + (river[i + 1][1] - river[i][1]) * t + (rnd() - 0.5) * 0.9; c.beginPath(); c.ellipse(x, z, 0.05 + rnd() * 0.09, 0.04 + rnd() * 0.05, rnd() * 3, 0, 7); c.fillStyle = rgba(rnd() < 0.5 ? '#8a7f66' : '#6f6650', 0.8); c.fill(); }
    // dirt roads to the village in the middle, their ruts, a bridge where each crosses the riverbed
    const roads = [[[-13.4, 3.6], [-9, 3.5], [-5.2, 2.2], [-2.4, 0.4], [0, 0]], [[0, 0], [2.6, -0.5], [5.4, -2.3], [9, -3.5], [13.4, -3.6]], [[-3.6, -13.4], [-3.5, -9.4], [-2.6, -5.6], [-0.9, -2.6], [0, 0]], [[0, 0], [0.9, 2.6], [2.6, 5.4], [3.3, 9.4], [3.6, 13.4]], [[5.4, -2.3], [7.6, -6.4], [8.2, -9.4], [8.6, -13.4]], [[-5.2, 2.2], [-7.8, 6.4], [-8.2, 9.6], [-8.6, 13.4]]];
    for (const r of roads) { smooth(r); stroke(rgba('#5b4a31', 0.7), 1.28); }
    for (const r of roads) { smooth(r); stroke('#a39062', 1.05); }
    for (const r of roads) for (const side of [-0.26, 0.26]) { smooth(r.map(([x, z], i) => { const q = r[Math.min(i + 1, r.length - 1)], p = r[Math.max(i - 1, 0)], dx = q[0] - p[0], dz = q[1] - p[1], far = Math.hypot(dx, dz) || 1; return [x - dz / far * side, z + dx / far * side]; })); stroke(rgba('#6a573a', 0.55), 0.11, [0.9, 0.16]); }
    for (const [x, z, turn] of [[-2.75, 0.7, 0.6], [2.85, 6.6, -0.9]]) { c.save(); c.translate(x, z); c.rotate(turn); c.fillStyle = '#8d8672'; c.fillRect(-1.05, -0.62, 2.1, 1.24); c.strokeStyle = '#3d382c'; c.lineWidth = 0.09; c.strokeRect(-1.05, -0.62, 2.1, 1.24); for (let t = -0.8; t < 0.9; t += 0.3) { c.beginPath(); c.moveTo(t, -0.62); c.lineTo(t, 0.62); c.lineWidth = 0.03; c.stroke(); } c.restore(); }
    // the village: a paved square round the ruin, the plots of the houses that stood on it
    c.beginPath(); c.arc(0, 0, 3.1, 0, 7); c.fillStyle = '#958c74'; c.fill(); stroke(rgba('#4a4436', 0.8), 0.09);
    for (let ring = 1; ring <= 3; ring++) { c.beginPath(); c.arc(0, 0, ring * 0.95, 0, 7); stroke(rgba('#5d5646', 0.35), 0.03); }
    for (let n = 0; n < 16; n++) { const a = n * Math.PI / 8; line(Math.cos(a) * 1.9, Math.sin(a) * 1.9, Math.cos(a) * 3.05, Math.sin(a) * 3.05, rgba('#5d5646', 0.3), 0.03); }
    for (const [x, z, w, h, turn] of [[-4.3, -1.2, 1.5, 1.1, 0.3], [-3.2, 3.2, 1.3, 1, -0.5], [4.2, 1.5, 1.5, 1.1, 0.2], [3.3, -3.3, 1.2, 1, 0.8], [-1.2, 4.3, 1.1, 1.3, 0.1], [1.4, -4.4, 1.3, 1, -0.15], [4.6, -0.6, 0.9, 0.8, 0.25], [-4.4, 0.8, 0.9, 0.8, -0.2]]) {
      c.save(); c.translate(x, z); c.rotate(turn); c.fillStyle = '#6e6654'; c.fillRect(-w / 2, -h / 2, w, h); c.strokeStyle = '#37322a'; c.lineWidth = 0.07; c.strokeRect(-w / 2, -h / 2, w, h); c.beginPath(); c.moveTo(-w / 2, -h / 2); c.lineTo(w / 2, h / 2); c.moveTo(w / 2, -h / 2); c.lineTo(-w / 2, h / 2); c.lineWidth = 0.035; c.stroke(); c.restore();
    }
    // trampled, rubble-strewn earth under every piece of cover, and a trench zigzagging off the ends of the low walls
    for (const [x, z, hx, hz, high] of COVER) {
      c.save(); c.translate(x, z); const g = 0.75; c.beginPath(); c.roundRect(-hx - g, -hz - g, (hx + g) * 2, (hz + g) * 2, 0.7); c.fillStyle = rgba('#5c4d36', 0.55); c.fill(); c.beginPath(); c.roundRect(-hx - 0.2, -hz - 0.2, (hx + 0.2) * 2, (hz + 0.2) * 2, 0.25); c.fillStyle = rgba('#3e3527', 0.7); c.fill(); c.restore();
      for (let n = 0; n < 26; n++) { const px = x + (rnd() * 2 - 1) * (hx + 0.9), pz = z + (rnd() * 2 - 1) * (hz + 0.9); c.beginPath(); c.ellipse(px, pz, 0.05 + rnd() * 0.1, 0.04 + rnd() * 0.07, rnd() * 3, 0, 7); c.fillStyle = rgba(rnd() < 0.5 ? '#a59c86' : '#4c4436', 0.8); c.fill(); }
      if (high < 2 && Math.abs(hx - hz) > 0.5) for (const end of [-1, 1]) {
        const along = hx > hz ? [1, 0] : [0, 1], across = [-along[1], along[0]], from = [x + along[0] * end * Math.max(hx, hz), z + along[1] * end * Math.max(hx, hz)], pts = [from];
        for (let n = 1; n <= 5; n++) pts.push([from[0] + along[0] * end * n * 0.62 + across[0] * (n % 2 ? 0.34 : -0.34), from[1] + along[1] * end * n * 0.62 + across[1] * (n % 2 ? 0.34 : -0.34)]);
        c.beginPath(); pts.forEach((p, i) => i ? c.lineTo(...p) : c.moveTo(...p)); stroke(rgba('#b5a67c', 0.85), 0.44); c.beginPath(); pts.forEach((p, i) => i ? c.lineTo(...p) : c.moveTo(...p)); stroke('#3a3023', 0.18);
      }
    }
    // shell-scarred ground: scorched patches with the rings of old craters
    const clear = (x, z, r) => COVER.every(([cx, cz, hx, hz]) => Math.abs(x - cx) > hx + r || Math.abs(z - cz) > hz + r);
    for (let n = 0, put = 0; n < 200 && put < 22; n++) {
      const x = (rnd() * 2 - 1) * (HALF - 1.2), z = (rnd() * 2 - 1) * (HALF - 1.2), r = 0.45 + rnd() * 0.75;
      if (!clear(x, z, r + 0.4) || Math.hypot(x, z) < 3.6) continue;
      put++; blob(x, z, r * 1.9, '#2f281d', 0.5, 0.8 + rnd() * 0.2, rnd() * 3);
      c.beginPath(); c.ellipse(x, z, r * 0.62, r * 0.55, rnd() * 3, 0, 7); c.fillStyle = rgba('#3b3124', 0.75); c.fill(); stroke(rgba('#b9aa82', 0.75), 0.07);
      for (let ray = 0; ray < 9; ray++) { const a = rnd() * 7, r0 = r * 0.7, r1 = r * (1.1 + rnd() * 0.9); line(x + Math.cos(a) * r0, z + Math.sin(a) * r0, x + Math.cos(a) * r1, z + Math.sin(a) * r1, rgba('#2b241a', 0.4), 0.04); }
    }
    // the grain of sand over it all
    for (let n = 0; n < 26000; n++) { const x = (rnd() * 2 - 1) * HALF, z = (rnd() * 2 - 1) * HALF; c.fillStyle = rnd() < 0.5 ? 'rgba(255,244,210,0.09)' : 'rgba(30,24,14,0.1)'; c.fillRect(x, z, 0.03 + rnd() * 0.05, 0.03 + rnd() * 0.05); }

    // ---- the staff's ink: map squares lettered and numbered, a border, a compass rose, a scale ----
    const squares = Math.round(HALF * 2 / GRID);
    for (let n = 0; n <= squares; n++) { const t = -HALF + n * GRID; line(t, -HALF, t, HALF, rgba(P.ink, n % 5 === 0 ? 0.5 : 0.32), n % 5 === 0 ? 0.05 : 0.03); line(-HALF, t, HALF, t, rgba(P.ink, n % 5 === 0 ? 0.5 : 0.32), n % 5 === 0 ? 0.05 : 0.03); }
    c.strokeStyle = rgba(P.ink, 0.8); c.lineWidth = 0.1; c.strokeRect(-HALF + 0.22, -HALF + 0.22, HALF * 2 - 0.44, HALF * 2 - 0.44); c.lineWidth = 0.03; c.strokeRect(-HALF + 0.36, -HALF + 0.36, HALF * 2 - 0.72, HALF * 2 - 0.72);
    for (let n = 0; n < squares; n++) {
      const t = -HALF + (n + 0.5) * GRID, letter = String.fromCharCode(65 + n), number = String(n + 1);
      for (const edge of [-HALF + 0.8, HALF - 0.8]) { label(letter, t, edge, 0.36, { fill: rgba(P.ink, 0.85), stroke: rgba(P.cream, 0.55), wide: 14 }); label(number, edge, t, 0.36, { fill: rgba(P.ink, 0.85), stroke: rgba(P.cream, 0.55), wide: 14 }); }
    }
    for (let i = 1; i < squares; i++) for (let j = 1; j < squares; j++) if ((i + j) % 2 === 0) { const x = -HALF + i * GRID, z = -HALF + j * GRID; line(x - 0.12, z, x + 0.12, z, rgba(P.ink, 0.6), 0.045); line(x, z - 0.12, x, z + 0.12, rgba(P.ink, 0.6), 0.045); }
    {
      const [x, z, r] = [10.4, -11, 1.25];
      c.beginPath(); c.arc(x, z, r, 0, 7); c.fillStyle = rgba(P.cream, 0.55); c.fill(); stroke(rgba(P.ink, 0.85), 0.06); c.beginPath(); c.arc(x, z, r * 0.78, 0, 7); stroke(rgba(P.ink, 0.6), 0.03);
      for (let n = 0; n < 32; n++) { const a = n * Math.PI / 16; line(x + Math.cos(a) * r * 0.78, z + Math.sin(a) * r * 0.78, x + Math.cos(a) * r * (n % 4 ? 0.88 : 1), z + Math.sin(a) * r * (n % 4 ? 0.88 : 1), rgba(P.ink, 0.8), 0.03); }
      for (let n = 0; n < 8; n++) { const a = n * Math.PI / 4, long = n % 2 ? r * 0.5 : r * 0.95, side = a + Math.PI / 2; c.beginPath(); c.moveTo(x + Math.sin(a) * long, z - Math.cos(a) * long); c.lineTo(x + Math.sin(side) * r * 0.13, z - Math.cos(side) * r * 0.13); c.lineTo(x - Math.sin(side) * r * 0.13, z + Math.cos(side) * r * 0.13); c.closePath(); c.fillStyle = n === 0 ? P.red : n % 2 ? rgba(P.ink, 0.55) : P.ink; c.fill(); }
      label('N', x, z - r - 0.34, 0.42, { fill: P.red, stroke: rgba(P.cream, 0.7), wide: 14 });
    }
    {
      const [x, z] = [-11.6, 11.45];
      for (let n = 0; n < 4; n++) { c.fillStyle = n % 2 ? P.cream : P.ink; c.fillRect(x + n, z, 1, 0.16); } c.strokeStyle = P.ink; c.lineWidth = 0.03; c.strokeRect(x, z, 4, 0.16);
      label('SHEET 6', 9.6, 12.02, 0.34, { fill: rgba(P.ink, 0.85), stroke: rgba(P.cream, 0.55), wide: 14, spacing: 6 }); label('HILL 84', 8.9, -8.2, 0.3, { fill: rgba(P.ink, 0.8), stroke: rgba(P.cream, 0.5), wide: 14, turn: -8 }); label('HILL 70', -9.3, 8.1, 0.3, { fill: rgba(P.ink, 0.8), stroke: rgba(P.cream, 0.5), wide: 14, turn: 6 });
    }
    // the plan: the attack's arrows, the lines to hold, the units' symbols, the objective ringed
    c.beginPath(); c.arc(0, 0, 3.75, 0, 7); stroke(rgba(P.red, 0.8), 0.11, [0.5, 0.28]);
    smooth([[-12.6, -7.4], [-9.6, -8.2], [-6.4, -7.6], [-3.2, -8.6], [1.6, -7.7], [4, -9.4]]); stroke(rgba(P.blue, 0.75), 0.09, [0.7, 0.3]);
    smooth([[12.6, 7.4], [9.6, 8], [6.6, 7.5], [5, 8.6], [1, 8.4], [-2.6, 9.4], [-4, 9.2]]); stroke(rgba(P.red, 0.75), 0.09, [0.7, 0.3]);
    arrow([-11.4, -11.6], [-7.4, -11.4], [-5.2, -8.9], P.blue); arrow([-8.6, -5.2], [-8.2, -2.4], [-5.6, -0.9], P.blue, 0.42); arrow([3.2, -11.9], [2.4, -7.2], [1.6, -4.4], P.blue, 0.42);
    arrow([11.4, 11.6], [7.6, 11.6], [5.4, 9.2], P.red); arrow([8.8, 4.2], [8, 2.2], [5.4, 0.9], P.red, 0.42); arrow([-3.2, 11.9], [-2.2, 7.6], [-1.5, 4.6], P.red, 0.42);
    unit(-11.2, -9, 1, P.blue, -4); unit(-7, -4.1, 0, P.blue, 5, 0.85); unit(6.2, -11.3, 2, P.blue, 3, 0.85); unit(1.9, -12, 0, P.blue, 0, 0.8);
    unit(11.2, 6.2, 1, P.red, 4); unit(7.2, 3.3, 0, P.red, -6, 0.85); unit(-6.6, 11.6, 2, P.red, -3, 0.85); unit(-1.4, 12, 0, P.red, 0, 0.8);
    made.terrain = e.toDataURL('image/png');
  }

  // ---- the wall map: the theatre on a sheet of khaki paper, its fronts, pins and strings ----
  {
    const [W, H] = WALLMAP.pixels, e = canvas(W, H), k = W / WALLMAP.wide, w = WALLMAP.wide, h = WALLMAP.high;
    c = e.getContext('2d'); c.setTransform(k, 0, 0, k, 0, 0);
    c.fillStyle = '#b9ad84'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#8fa39a'; c.fillRect(0.25, 0.25, w - 0.5, h - 0.5);
    const land = pts => { smooth([...pts, pts[0], pts[1]]); c.closePath(); c.fillStyle = '#b3a678'; c.fill(); stroke('#4a4230', 0.035); };
    land([[0.25, 0.6], [2.4, 0.5], [4.2, 1.1], [5.1, 2.2], [4.3, 3.3], [4.9, 4.4], [3.2, 4.75], [0.25, 4.75]]); land([[6.3, 0.4], [9.2, 0.25], [11.75, 0.5], [11.75, 3.1], [10.2, 3.6], [8.6, 2.9], [7.2, 3.3], [6.1, 2.1]]); land([[6.6, 4.1], [8, 3.8], [9.4, 4.3], [8.8, 4.75], [6.9, 4.75]]);
    for (let n = 0; n < 40; n++) blob(0.4 + rnd() * (w - 0.8), 0.4 + rnd() * (h - 0.8), 0.3 + rnd() * 0.7, rnd() < 0.5 ? '#7d8650' : '#9a8a5c', 0.22);
    for (let x = 0.25; x < w; x += 0.5) line(x, 0.25, x, h - 0.25, rgba(P.ink, 0.22), 0.012); for (let z = 0.25; z < h; z += 0.5) line(0.25, z, w - 0.25, z, rgba(P.ink, 0.22), 0.012);
    smooth([[1.2, 4.6], [2, 3.4], [3.3, 2.6], [3.2, 1.4], [4, 0.7]]); stroke(rgba(P.blue, 0.9), 0.07); smooth([[7, 0.4], [7.6, 1.5], [8.9, 2.1], [9.6, 3.2], [10.9, 3.4]]); stroke(rgba(P.red, 0.9), 0.07);
    arrow([1.3, 1.6], [2.6, 1.3], [3.6, 2], P.blue, 0.2, 0.85); arrow([1.6, 3.8], [3, 4.2], [4.1, 3.6], P.blue, 0.2, 0.85); arrow([10.6, 1.2], [9.2, 0.9], [8.1, 1.6], P.red, 0.2, 0.85); arrow([10.9, 2.6], [9.9, 2.3], [9.3, 2.8], P.red, 0.16, 0.85); arrow([4.6, 2.7], [5.6, 2.9], [6.4, 2.5], P.blue, 0.26, 0.85);
    const pins = [[1.6, 1.2], [2.9, 2.2], [1.1, 3.4], [3.9, 3.9], [4.6, 1.6], [6.9, 1.3], [8.2, 0.9], [9.5, 1.9], [10.8, 0.9], [10.3, 3], [7.6, 4.3], [8.7, 2.5], [5.6, 2.6]];
    for (const [a, b] of [[0, 1], [1, 4], [1, 3], [2, 3], [4, 12], [12, 5], [5, 6], [6, 7], [7, 8], [7, 9], [11, 9], [12, 10]]) { line(...pins[a], ...pins[b], 'rgba(20,10,8,0.35)', 0.035); line(pins[a][0], pins[a][1] - 0.02, pins[b][0], pins[b][1] - 0.02, a < 5 && b < 5 ? '#d8d2c0' : '#c4352a', 0.018); }
    pins.forEach(([x, z], n) => { c.beginPath(); c.arc(x + 0.03, z + 0.04, 0.07, 0, 7); c.fillStyle = 'rgba(0,0,0,0.35)'; c.fill(); c.beginPath(); c.arc(x, z, 0.07, 0, 7); c.fillStyle = n < 5 ? '#2c62c8' : n === 12 ? '#f0c020' : '#d62f22'; c.fill(); c.beginPath(); c.arc(x - 0.02, z - 0.02, 0.022, 0, 7); c.fillStyle = 'rgba(255,255,255,0.7)'; c.fill(); });
    for (const [x, z, kind, colour] of [[2.1, 0.9, 1, P.blue], [0.9, 2.5, 0, P.blue], [2.6, 3.5, 2, P.blue], [9.9, 0.7, 1, P.red], [11, 2, 0, P.red], [8.2, 3.4, 2, P.red]]) unit(x, z, kind, colour, 0, 0.3);
    c.fillStyle = '#b9ad84'; c.fillRect(0.4, 4.05, 2.3, 0.6); c.strokeStyle = P.ink; c.lineWidth = 0.02; c.strokeRect(0.4, 4.05, 2.3, 0.6); label('THEATRE 84', 1.55, 4.27, 0.2, { spacing: 6 }); for (let n = 0; n < 4; n++) { c.fillStyle = n % 2 ? P.cream : P.ink; c.fillRect(0.75 + n * 0.4, 4.48, 0.4, 0.06); }
    made.wallmap = e.toDataURL('image/png');
  }

  // ---- the blackboard: the attack in chalk ----
  {
    const [W, H] = BOARD.pixels, e = canvas(W, H), k = W / BOARD.wide, w = BOARD.wide, h = BOARD.high;
    c = e.getContext('2d'); c.setTransform(k, 0, 0, k, 0, 0);
    c.fillStyle = '#1d2a23'; c.fillRect(0, 0, w, h);
    for (let n = 0; n < 60; n++) blob(rnd() * w, rnd() * h, 0.3 + rnd() * 0.8, '#3a4a40', 0.16, 0.4, rnd() * 3);
    const chalk = (a = 0.9) => rgba(P.chalk, a), pink = 'rgba(240,150,140,0.9)', sky = 'rgba(150,200,240,0.9)';
    c.strokeStyle = chalk(0.8); c.lineWidth = 0.035; c.strokeRect(0.5, 0.45, 2.9, 2.1);
    for (let n = 1; n < 4; n++) { line(0.5 + n * 0.725, 0.45, 0.5 + n * 0.725, 2.55, chalk(0.25), 0.012); line(0.5, 0.45 + n * 0.525, 3.4, 0.45 + n * 0.525, chalk(0.25), 0.012); }
    c.beginPath(); c.rect(1.75, 1.3, 0.4, 0.4); stroke(chalk(), 0.04); line(1.75, 1.3, 2.15, 1.7, chalk(), 0.03); line(2.15, 1.3, 1.75, 1.7, chalk(), 0.03);
    for (const [x, z] of [[0.8, 0.75], [1.2, 0.95], [0.85, 1.6], [1.1, 2.2], [1.6, 0.7]]) { c.beginPath(); c.arc(x, z, 0.09, 0, 7); stroke(sky, 0.035); }
    for (const [x, z] of [[3.1, 2.25], [2.8, 1.9], [3.1, 1.2], [2.6, 2.3], [2.9, 0.8]]) { line(x - 0.08, z - 0.08, x + 0.08, z + 0.08, pink, 0.035); line(x + 0.08, z - 0.08, x - 0.08, z + 0.08, pink, 0.035); }
    arrow([0.9, 0.75], [1.4, 1], [1.7, 1.3], sky, 0.05, 0.9); arrow([0.95, 1.6], [1.3, 1.6], [1.68, 1.5], sky, 0.05, 0.9); arrow([1.2, 2.2], [1.9, 2.3], [2.05, 1.78], sky, 0.05, 0.9); arrow([1.7, 0.7], [2.5, 0.55], [2.75, 0.78], sky, 0.05, 0.9);
    arrow([3, 2.2], [2.6, 1.9], [2.2, 1.65], pink, 0.05, 0.9); arrow([3.05, 1.2], [2.6, 1.2], [2.25, 1.42], pink, 0.05, 0.9);
    label('H-HOUR 0600', 4.4, 0.65, 0.2, { fill: chalk(), spacing: 5 }); line(3.7, 0.84, 5.1, 0.84, chalk(0.8), 0.025);
    [['I', 'FOOT', sky], ['II', 'ARMOUR', chalk()], ['III', 'AIR', pink]].forEach(([n, text, colour], i) => { label(n, 3.85, 1.25 + i * 0.42, 0.17, { fill: colour, align: 'left' }); label(text, 4.3, 1.25 + i * 0.42, 0.17, { fill: chalk(0.85), align: 'left', spacing: 4 }); });
    for (const [a, b] of [[[4.0, 2.45], [4.55, 2.45]], [[4.55, 2.45], [4.82, 2.2]], [[4.82, 2.2], [4.27, 2.2]]]) arrow(a, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + 0.001], b, chalk(0.8), 0.03, 0.9);
    for (let n = 0; n < 5; n++) blob(0.6 + rnd() * 4.4, 2.7 + rnd() * 0.2, 0.4, '#8f9a8f', 0.12, 0.3);
    made.board = e.toDataURL('image/png');
  }

  // ---- the banner: olive and red, a star in its ring ----
  {
    const [W, H] = BANNER.pixels, e = canvas(W, H), k = W / BANNER.wide, w = BANNER.wide, h = BANNER.high;
    c = e.getContext('2d'); c.setTransform(k, 0, 0, k, 0, 0);
    c.fillStyle = '#3d4a28'; c.fillRect(0, 0, w, h); c.fillStyle = '#8e2a20'; c.fillRect(0, 0, w, 0.5); c.fillRect(0, h - 0.62, w, 0.2); c.fillStyle = P.brass; c.fillRect(0, 0.5, w, 0.06); c.fillRect(0, h - 0.68, w, 0.05); c.fillRect(0, h - 0.42, w, 0.05);
    c.beginPath(); c.arc(w / 2, 1.5, 0.46, 0, 7); stroke(P.cream, 0.07);
    c.beginPath(); for (let n = 0; n < 10; n++) { const a = n * Math.PI / 5, r = n % 2 ? 0.14 : 0.34; c.lineTo(w / 2 + Math.sin(a) * r, 1.5 - Math.cos(a) * r); } c.closePath(); c.fillStyle = P.cream; c.fill();
    label('VI', w / 2, 2.3, 0.3, { fill: P.cream, spacing: 8 });
    made.banner = e.toDataURL('image/png');
  }

  // ---- a radar scope ----
  {
    const S = SCOPE.pixels, e = canvas(S, S);
    c = e.getContext('2d'); c.setTransform(S / 2, 0, 0, S / 2, S / 2, S / 2);
    c.fillStyle = '#020503'; c.fillRect(-1, -1, 2, 2);
    c.beginPath(); c.arc(0, 0, 0.94, 0, 7); c.fillStyle = '#04170b'; c.fill();
    const sweep = c.createConicGradient(-0.6, 0, 0); sweep.addColorStop(0, 'rgba(60,255,120,0)'); sweep.addColorStop(0.8, 'rgba(60,255,120,0.05)'); sweep.addColorStop(1, 'rgba(90,255,140,0.75)');
    c.beginPath(); c.arc(0, 0, 0.94, 0, 7); c.fillStyle = sweep; c.fill();
    for (let r = 1; r <= 4; r++) { c.beginPath(); c.arc(0, 0, r * 0.235, 0, 7); stroke('rgba(90,255,140,0.75)', 0.012); }
    for (let n = 0; n < 12; n++) { const a = n * Math.PI / 6; line(0, 0, Math.cos(a) * 0.94, Math.sin(a) * 0.94, 'rgba(90,255,140,0.35)', 0.008); }
    for (const [x, z, r] of [[0.3, -0.42, 0.045], [-0.5, -0.1, 0.035], [0.12, 0.55, 0.04], [-0.3, 0.38, 0.03], [0.62, 0.2, 0.035]]) { blob(x, z, r * 3, '#78ff9c', 0.6); c.beginPath(); c.arc(x, z, r, 0, 7); c.fillStyle = '#c8ffd4'; c.fill(); }
    made.scope = e.toDataURL('image/png');
  }

  // ---- the table's apron: olive drab, a brass line, stencilled numbers ----
  {
    const [W, H] = PANEL.pixels, e = canvas(W, H);
    c = e.getContext('2d'); c.setTransform(H / 2, 0, 0, H / 2, 0, 0);
    c.fillStyle = '#39442a'; c.fillRect(0, 0, 8, 2);
    for (let n = 0; n < 300; n++) { c.fillStyle = rnd() < 0.5 ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,220,0.04)'; c.fillRect(rnd() * 8, rnd() * 2, 0.3 + rnd() * 1.2, 0.012); }
    c.fillStyle = P.brass; c.fillRect(0, 0.16, 8, 0.05); c.fillStyle = '#2a3320'; c.fillRect(0, 1.72, 8, 0.28);
    label('WR-6', 1.1, 0.98, 0.5, { fill: rgba(P.cream, 0.8), spacing: 10 }); label('0-84', 5.1, 0.98, 0.5, { fill: rgba(P.cream, 0.8), spacing: 10 });
    for (const x of [3.1, 7.1]) { c.beginPath(); c.moveTo(x, 0.62); c.lineTo(x + 0.42, 1.34); c.lineTo(x - 0.42, 1.34); c.closePath(); stroke(rgba(P.cream, 0.8), 0.07); }
    for (const x of [0.12, 2.12, 4.12, 6.12]) for (const z of [0.42, 1.52]) { c.beginPath(); c.arc(x, z, 0.045, 0, 7); c.fillStyle = '#1e2516'; c.fill(); }
    made.panel = e.toDataURL('image/png');
  }
  return made;
}

const browser = await launch({ width: 800, height: 600 });
const page = await browser.newPage();
await page.setContent(`<style>@font-face { font-family: A; src: url(data:font/ttf;base64,${face}); } body { margin: 0; font-family: A; }</style>x`);
await page.evaluate(() => document.fonts.load('100px A'));
const made = await page.evaluate(paint, { P: PALETTE, HALF, COVER, SPAWN_RING, GRID, SIZE, WALLMAP, BOARD, BANNER, SCOPE, PANEL });
await browser.close();
fs.mkdirSync(path.join(kit, 'textures'), { recursive: true });
for (const key of ['terrain', 'wallmap', 'board', 'banner', 'scope', 'panel']) fs.writeFileSync(path.join(kit, ART[key]), Buffer.from(made[key].split(',')[1], 'base64'));
fs.writeFileSync(path.join(kit, ART.stamp), JSON.stringify({ stamp: stamp() }));
console.log(`war-art: six sheets, stamp ${stamp()}`);
