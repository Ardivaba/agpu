// node examples/party/tools/skate-art.mjs
// The skatepark's painted sheets, drawn from the park's own table by a headless browser in the game's own face; the
// graffiti is Synty's (POLYGON Palm City's decals), sprayed on:
//   models/kit/textures/skate_ground.png      the floor seen from above (-z up): sealed concrete, wheel lines, the lines
//                                             through the park, the start row, and the low shapes' tops where they stand
//   models/kit/textures/skate_pipe_N_K.png    a quarter pipe's surface unrolled, its foot at the bottom, its deck at the top: a square a piece of the pipe
//   models/kit/textures/skate_fronts.png      the faces that look at the camera, a strip each
//   models/kit/textures/skate_concrete.png    cast concrete, two metres a tile; skate_ply.png plywood on a frame, 2.4 m a tile
//   models/kit/textures/skate_wing.png        the wings' floor, a slab a tile
//   models/kit/textures/skate_mural_0.png     the side wall's graffiti, skate_title.png the far wall's name
//   models/kit/textures/skate_shop.png        the shop's sign, skate_rules.png the park's rules, skate_boards.png the makers' boards
// Every sheet is square, a metre as many pixels across as down (a long sheet is saved in the top left of a square): the renderer blurs any other.
// Run it again when tools/skate-table.mjs or tools/skate-layout.mjs moves anything: the build says so.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { launch } from '../../../tools/web/browser.mjs';
import { HALF, ROUND, SLOPE, PYRAMID, BOX, SHAPES, RAILS, SPAWN } from './skate-table.mjs';
import { PALETTE, PARK, SHOP, BRANDS, BOXES, lipOf, GROUND, PIPES, FRONTS, FRONT_SCALE, FRONT_PIXELS, TITLE, SHOPSIGN, RULES, BOARD, MURAL, GRAFFITI, ART, stamp } from './skate-layout.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), repo = path.resolve(root, '../..'), kit = path.join(root, 'models/kit');
const face = fs.readFileSync(path.join(root, 'fonts/Anton-Regular.ttf')).toString('base64');
const ffmpeg = process.env.FFMPEG || path.join(repo, '.toolchain/ffmpeg/bin/ffmpeg.exe');
const decalDir = path.join(path.resolve(process.env.SYNTY_SOURCE_DIR || path.join(process.env.USERPROFILE || '', 'Downloads')), 'POLYGON_Palm_City_SourceFiles_v3', 'SourceFiles', 'Textures', 'Decals');
const decals = Object.fromEntries(GRAFFITI.map(name => [name, 'data:image/png;base64,' + execFileSync(ffmpeg, ['-v', 'error', '-i', path.join(decalDir, name + '.png'), '-vf', `scale=${/Big/.test(name) ? 1536 : 768}:-1:flags=lanczos`, '-pix_fmt', 'rgba', '-f', 'image2pipe', '-vcodec', 'png', 'pipe:1'],
  { maxBuffer: 1 << 26 }).toString('base64')]));

async function paint(d) {
  const { P, HALF, KIND, SHAPES, RAILS, SPAWN, BOXES, LIPS, PARK, SHOP, BRANDS, GROUND, PIPES, FRONTS, FRONT_SCALE, FRONT_PIXELS, TITLE, SHOPSIGN, RULES, BOARD, MURAL } = d;
  let seed = 90210;
  const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const between = (a, b) => a + (b - a) * rnd();
  const canvas = (w, h) => { const e = document.createElement('canvas'); e.width = w; e.height = h; return e; };
  const rgba = (hex, a) => `rgba(${[1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(',')},${a})`;
  let c;
  const cap = (() => { const m = canvas(8, 8).getContext('2d'); m.font = '1000px A'; return m.measureText('H').actualBoundingBoxAscent / 1000; })();
  /** Text `high` tall about (x, y): o.turn degrees, o.align, o.fill, o.spacing, o.skew, o.stroke + o.strokeWide (hundredths of the height). */
  const label = (text, x, y, high, o = {}) => {
    c.save(); c.translate(x, y); c.rotate((o.turn || 0) * Math.PI / 180); if (o.skew) c.transform(1, 0, -o.skew, 1, 0, 0); c.scale(high / (100 * cap), high / (100 * cap));
    c.font = '100px A'; c.textAlign = o.align || 'center'; c.textBaseline = 'alphabetic'; if ('letterSpacing' in c) c.letterSpacing = (o.spacing || 0) + 'px';
    if (o.stroke) { c.strokeStyle = o.stroke; c.lineWidth = o.strokeWide || 10; c.lineJoin = 'round'; c.strokeText(text, 0, 50 * cap); }
    c.fillStyle = o.fill || P.ink; c.fillText(text, 0, 50 * cap);
    c.restore();
  };
  const imgs = {};
  for (const [name, url] of Object.entries(d.decals)) { const im = new Image(); im.src = url; await im.decode(); imgs[name] = im; }
  const graffiti = n => imgs[`Decal_Graffiti_${String(n).padStart(2, '0')}`], big = n => imgs[`Decal_Graffiti_Big_0${n}`];
  /** A decal sprayed about (x, y): `size` its longer side, turned `turn` degrees. */
  const spray = (im, x, y, size, turn = 0, alpha = 0.94) => { const k = size / Math.max(im.width, im.height); c.save(); c.translate(x, y); c.rotate(turn * Math.PI / 180); c.globalAlpha = alpha; c.drawImage(im, -im.width * k / 2, -im.height * k / 2, im.width * k, im.height * k); c.restore(); };
  /** Grain over a rectangle: specks `unit` across, so many a square unit. */
  const specks = (x, y, w, h, unit, each, light = 'rgba(255,255,255,0.05)', dark = 'rgba(40,36,30,0.05)') => { for (let n = Math.round(w * h * each); n > 0; n--) { c.fillStyle = rnd() < 0.5 ? light : dark; c.fillRect(x + rnd() * w, y + rnd() * h, unit * between(0.3, 1.2), unit * between(0.3, 1.2)); } };
  const stains = (x, y, w, h, unit, count, tone = '60,54,46', a = 0.07) => { for (let n = 0; n < count; n++) { const px = x + rnd() * w, py = y + rnd() * h, r = unit * between(0.5, 2.1), g = c.createRadialGradient(px, py, 0, px, py, r); g.addColorStop(0, `rgba(${tone},${a})`); g.addColorStop(1, `rgba(${tone},0)`); c.fillStyle = g; c.fillRect(px - r, py - r, r * 2, r * 2); } };
  /** Cast concrete over a rectangle in metres. */
  const concrete = (x, y, w, h, base = P.concrete) => { c.fillStyle = base; c.fillRect(x, y, w, h); specks(x, y, w, h, 0.1, 14); stains(x, y, w, h, 1, Math.ceil(w * h / 16)); };
  /** Plywood sheets over a rectangle in metres: 1.22 m sheets across x (or y), seams and screws. */
  const ply = (x, y, w, h, alongX = true) => {
    c.fillStyle = P.ply; c.fillRect(x, y, w, h);
    for (let n = Math.round(w * h * 30); n > 0; n--) { const px = x + rnd() * w, py = y + rnd() * h, long = between(0.15, 0.7); c.fillStyle = rnd() < 0.5 ? 'rgba(255,236,190,0.06)' : 'rgba(90,56,20,0.07)'; if (alongX) c.fillRect(px, py, long, 0.012); else c.fillRect(px, py, 0.012, long); }
    stains(x, y, w, h, 0.5, Math.ceil(w * h / 3), '80,50,20', 0.08);
    c.fillStyle = rgba(P.plyDark, 0.9);
    const run = alongX ? h : w, len = alongX ? w : h;
    for (let t = 1.22; t < run - 0.05; t += 1.22) { if (alongX) c.fillRect(x, y + t - 0.008, w, 0.016); else c.fillRect(x + t - 0.008, y, 0.016, h); }
    for (let row = 0; row * 1.22 < run; row++) for (let t = (row % 2 ? 1.2 : 2.4); t < len - 0.05; t += 2.4) { if (alongX) c.fillRect(x + t - 0.008, y + row * 1.22, 0.016, Math.min(1.22, run - row * 1.22)); else c.fillRect(x + row * 1.22, y + t - 0.008, Math.min(1.22, run - row * 1.22), 0.016); }
    c.fillStyle = 'rgba(40,36,34,0.55)';
    for (let t = 0.11; t < run; t += 0.5) for (let q = 0.3; q < len; q += 0.6) { c.beginPath(); c.arc(alongX ? x + q : x + t, alongX ? y + t : y + q, 0.014, 0, 7); c.fill(); }
  };
  const steel = (x, y, w, h) => { c.fillStyle = P.steel; c.fillRect(x, y, w, h); c.fillStyle = 'rgba(255,255,255,0.18)'; c.fillRect(x, y, w, Math.min(h, w) * 0.25); c.fillStyle = 'rgba(0,0,0,0.25)'; for (let t = 0.15; t < Math.max(w, h); t += 0.3) { c.beginPath(); c.arc(w > h ? x + t : x + w / 2, w > h ? y + h / 2 : y + t, Math.min(w, h) * 0.16, 0, 7); c.fill(); } };
  /** Points along a smooth line through `points`, a tenth of a metre apart. */
  const dense = (points, step = 0.1) => {
    const out = [], p = [points[0], ...points, points[points.length - 1]];
    for (let i = 1; i + 2 < p.length; i++) { const n = Math.max(2, Math.ceil(Math.hypot(p[i + 1][0] - p[i][0], p[i + 1][1] - p[i][1]) / step)); for (let k = 0; k < n; k++) { const t = k / n, t2 = t * t, t3 = t2 * t;
      out.push([0, 1].map(a => 0.5 * (2 * p[i][a] + (p[i + 1][a] - p[i - 1][a]) * t + (2 * p[i - 1][a] - 5 * p[i][a] + 4 * p[i + 1][a] - p[i + 2][a]) * t2 + (3 * p[i][a] - p[i - 1][a] - 3 * p[i + 1][a] + p[i + 2][a]) * t3))); } }
    out.push(points[points.length - 1]);
    return out;
  };
  const trace = (pts, ox = 0, oy = 0) => { c.beginPath(); pts.forEach(([x, y], i) => { if (i) c.lineTo(x + ox, y + oy); else c.moveTo(x + ox, y + oy); }); };
  const hatch = (base, stroke, tile, wide = 0.3) => {
    const e = canvas(64, 64), m = e.getContext('2d'); m.fillStyle = base; m.fillRect(0, 0, 64, 64); m.strokeStyle = stroke; m.lineWidth = 64 * wide; m.lineCap = 'square';
    for (const o of [-64, 0, 64]) { m.beginPath(); m.moveTo(o - 8, 72); m.lineTo(o + 72, -8); m.stroke(); }
    const p = c.createPattern(e, 'repeat'); p.setTransform(new DOMMatrix().scale(tile / 64)); return p;
  };
  const chequer = (x0, y0, cols, rows, cell, a = 1) => { for (let r = 0; r < rows; r++) for (let q = 0; q < cols; q++) { c.fillStyle = (r + q) % 2 ? rgba(P.ink, a) : rgba(P.white, a); c.fillRect(x0 + q * cell, y0 + r * cell, cell + 0.002, cell + 0.002); } };
  const round = (x, y, w, h, r, fill, stroke, wide) => { c.beginPath(); c.roundRect(x, y, w, h, r); if (fill) { c.fillStyle = fill; c.fill(); } if (stroke) { c.strokeStyle = stroke; c.lineWidth = wide; c.stroke(); } };
  const disc = (x, y, r, fill) => { c.beginPath(); c.arc(x, y, r, 0, 7); c.fillStyle = fill; c.fill(); };
  const ring = (x, y, r, colour, wide, dash) => { c.beginPath(); c.arc(x, y, r, 0, 7); c.strokeStyle = colour; c.lineWidth = wide; c.setLineDash(dash || []); c.stroke(); c.setLineDash([]); };
  /** The park's mark: a board dropping in over a roundel. */
  const mark = (x, y, r, tone = P.teal) => {
    disc(x, y, r, tone); ring(x, y, r, P.ink, r * 0.07); ring(x, y, r * 0.86, P.white, r * 0.035, [r * 0.12, r * 0.08]);
    c.save(); c.translate(x, y - r * 0.02); c.rotate(-0.42); round(-r * 0.72, -r * 0.1, r * 1.44, r * 0.2, r * 0.1, P.ink); round(-r * 0.66, -r * 0.065, r * 1.32, r * 0.13, r * 0.065, P.yellow);
    for (const s of [-0.42, 0.42]) { disc(s * r, r * 0.17, r * 0.085, P.ink); disc(s * r, r * 0.17, r * 0.04, P.white); } c.restore();
    label(PARK, x, y + r * 0.52, r * 0.3, { fill: P.white, spacing: 3 });
  };
  const made = {};
  /** A sheet in the top left of a square of its longer side. */
  const squared = e => { const side = Math.max(e.width, e.height), q = canvas(side, side), m = q.getContext('2d'); m.fillStyle = P.ink; m.fillRect(0, 0, side, side); m.drawImage(e, 0, 0); return q.toDataURL('image/png'); };
  const scuffs = (x, y, w, h, count, long, alongX, a = 0.14) => { for (let n = 0; n < count; n++) { const px = x + rnd() * w, py = y + rnd() * h, l = between(0.4, 1) * long; c.strokeStyle = `rgba(22,20,18,${between(0.4, 1) * a})`; c.lineWidth = between(0.015, 0.04); c.beginPath(); c.moveTo(px, py); if (alongX) c.lineTo(px + l, py + between(-0.1, 0.1) * l); else c.lineTo(px + between(-0.1, 0.1) * l, py + l); c.stroke(); } };

  // ---- the floor ----
  {
    const w = GROUND.pixels, e = canvas(w, w), k = w / (HALF * 2);
    c = e.getContext('2d'); c.setTransform(k, 0, 0, k, w / 2, w / 2);
    concrete(-HALF, -HALF, HALF * 2, HALF * 2);
    stains(-HALF, -HALF, HALF * 2, HALF * 2, 2.2, 26, '255,250,240', 0.06);
    c.strokeStyle = rgba(P.concreteDark, 0.85); c.lineWidth = 0.03;
    for (let t = -HALF; t <= HALF + 0.01; t += HALF / 3) { c.beginPath(); c.moveTo(t, -HALF); c.lineTo(t, HALF); c.moveTo(-HALF, t); c.lineTo(HALF, t); c.stroke(); }
    // the open sides: yellow and black along the building's edge
    c.fillStyle = hatch(P.yellow, P.ink, 0.5, 0.36); c.fillRect(-HALF, HALF - 0.3, HALF * 2, 0.3); c.fillRect(HALF - 0.3, -HALF, 0.3, HALF * 2);
    // the dead corners nobody drops into: where no shape stands against the back walls
    c.save(); c.beginPath(); c.rect(-HALF, -HALF, HALF * 2, HALF * 2); for (const b of BOXES) c.rect(b.x0, b.z0, b.x1 - b.x0, b.z1 - b.z0);
    const far = BOXES.filter(b => b.kind === KIND.ROUND && b.way === 'z'), left = BOXES.filter(b => b.kind === KIND.ROUND && b.way === 'x');
    if (far.length && left.length && left[0].z0 > far[0].z0 + 0.5 && far[0].x0 > left[0].x0 + 0.5) {
      const x0 = -HALF, x1 = far[0].x0, z0 = -HALF, z1 = left[0].z0;
      c.fillStyle = hatch(P.concreteDark, rgba(P.yellow, 0.85), 0.7, 0.3); c.fillRect(x0, z0, x1 - x0, z1 - z0);
      label('MIND', (x0 + x1) / 2, (z0 + z1) / 2 - 0.42, 0.52, { fill: P.ink }); label('THE GAP', (x0 + x1) / 2, (z0 + z1) / 2 + 0.3, 0.52, { fill: P.ink });
    }
    c.restore();

    // the lines through the park: where wheels have polished and marked the concrete
    const LINES = [
      [[0, 11.2], [3.6, 6.2], [6.6, 1], [7, -5], [4.2, -8.6], [2, -9.6]], [[-4, 11.2], [-7, 6.6], [-8.2, 1.2], [-9.6, -2]], [[-9.6, 3], [-6.4, 1.6], [-4, 0.5], [0, 0.5], [4, 0.5], [6.6, 0.2], [8.8, 0]],
      [[-4, -9.6], [-5.2, -7.6], [-6.2, -6.1], [-6.2, -3.9], [-5.6, 2.6], [-3.5, 7.9]], [[6, 11.2], [5.6, 7.2], [8.6, 7.1], [9.3, 5.8], [8.8, 3.4]], [[-9.6, 7.6], [-8.6, 6.4], [-5.8, 3.6], [-4.2, 2.2]],
      [[0, -8.2], [2.2, -5.4], [4.4, -5.2], [6.8, -5.2], [8, -5], [8.8, -3.6]], [[-9.4, -8.4], [-3, -8.2], [3, -8.4], [9.2, -8.2]], [[-8.6, -7], [-8.2, -1], [-8.5, 5], [-8.2, 9]], [[-8, 11.6], [0, 10.4], [8, 11.4]],
    ].map(l => dense(l));
    for (const line of LINES) { trace(line); c.strokeStyle = 'rgba(255,252,244,0.05)'; c.lineCap = 'round'; c.lineJoin = 'round'; for (const wide of [2.2, 1.4, 0.7]) { c.lineWidth = wide; c.stroke(); } }
    for (const line of LINES) for (let n = 0; n < 12; n++) {
      const from = Math.floor(rnd() * line.length * 0.6), to = Math.min(line.length, from + 20 + Math.floor(rnd() * line.length * 0.6)), ox = between(-0.55, 0.55), oy = between(-0.55, 0.55);
      trace(line.slice(from, to), ox, oy); c.strokeStyle = `rgba(24,22,20,${between(0.05, 0.17)})`; c.lineWidth = between(0.018, 0.045); c.stroke();
    }
    // the turns at the pipes' feet: arcs that leave the foot and come back to it
    for (const b of BOXES.filter(b => b.kind === KIND.ROUND)) for (let n = 0; n < 34; n++) {
      const s = SHAPES[b.index], span = between(1.2, 3.4), deep = between(0.5, 2.2), q = between(0.3, s[6] * 2 - 0.3 - span);
      c.save(); c.transform(s[3], s[4], -s[4], s[3], s[1] - s[5] / 2 * s[3] + s[6] * s[4], s[2] - s[5] / 2 * s[4] - s[6] * s[3]);
      c.beginPath(); c.moveTo(0, q); c.bezierCurveTo(-deep, q + span * 0.15, -deep, q + span * 0.85, 0, q + span); c.strokeStyle = `rgba(24,22,20,${between(0.05, 0.16)})`; c.lineWidth = between(0.02, 0.045); c.stroke(); c.restore();
    }

    // painted: three coloured lines to follow, dashed, an arrowhead now and then
    [[LINES[0], P.orange], [LINES[2], P.teal], [LINES[4], P.pink], [LINES[3], P.violet]].forEach(([line, tone]) => {
      trace(line); c.strokeStyle = rgba(tone, 0.82); c.lineWidth = 0.13; c.lineCap = 'butt'; c.setLineDash([0.9, 0.55]); c.stroke(); c.setLineDash([]);
      for (let i = 24; i + 4 < line.length; i += 46) { const [x, y] = line[i], [nx, ny] = line[i + 3], a = Math.atan2(ny - y, nx - x); c.save(); c.translate(x, y); c.rotate(a); c.beginPath(); c.moveTo(0.42, 0); c.lineTo(-0.22, -0.34); c.lineTo(-0.06, 0); c.lineTo(-0.22, 0.34); c.closePath(); c.fillStyle = tone; c.fill(); c.restore(); }
    });
    // the park's mark, big, on the open floor between the funbox and the bank; a second in front of the left pipe
    mark(6.3, 3.7, 1.9, P.teal);
    c.save(); c.translate(-7.1, -0.2); round(-1.5, -1.9, 3, 3.8, 0.25, rgba(P.navy, 0.9), P.white, 0.07); label('NO', 0, -1.15, 0.8, { fill: P.yellow }); label('BRAKES', 0, -0.2, 0.62, { fill: P.white });
    c.beginPath(); c.moveTo(0, 1.55); c.lineTo(-0.62, 0.72); c.lineTo(-0.24, 0.72); c.lineTo(-0.24, 0.32); c.lineTo(0.24, 0.32); c.lineTo(0.24, 0.72); c.lineTo(0.62, 0.72); c.closePath(); c.fillStyle = P.orange; c.fill(); c.restore();
    // stencils at the pipes' feet
    for (const b of BOXES.filter(b => b.kind === KIND.ROUND)) { const s = SHAPES[b.index]; for (const q of [0.22, 0.5, 0.78]) { const x = s[1] - (s[5] / 2 + 0.75) * s[3] + (q * 2 - 1) * s[6] * -s[4], z = s[2] - (s[5] / 2 + 0.75) * s[4] + (q * 2 - 1) * s[6] * s[3];
      label('DROP IN', x, z, 0.44, { fill: rgba(P.white, 0.8), turn: s[3] ? 90 * s[3] : 0, spacing: 4 }); } }
    // a game of letters taped out by the ledge, tape crosses where tricks were filmed from
    c.save(); c.translate(-8, 9.6); c.strokeStyle = rgba(P.yellow, 0.9); c.lineWidth = 0.06; c.strokeRect(-1.5, -0.55, 3, 1.1); 'SKATE'.split('').forEach((ch, i) => { label(ch, -1.2 + i * 0.6, 0, 0.56, { fill: rgba(P.white, 0.9) }); if (i < 3) { c.strokeStyle = P.red; c.lineWidth = 0.07; c.beginPath(); c.moveTo(-1.42 + i * 0.6, 0.3); c.lineTo(-0.98 + i * 0.6, -0.3); c.stroke(); } }); c.restore();
    [[2.6, 9.2, P.cyan], [-2.2, 5.4, P.pink], [7.6, -1.8, P.yellow], [-5.2, -8.2, P.cyan], [3.2, -7.4, P.pink], [-9, 8.6, P.lime], [10.6, 9.2, P.orange], [0.6, 5.6, P.yellow]].forEach(([x, z, tone]) => {
      c.save(); c.translate(x, z); c.rotate(between(0, 3)); c.fillStyle = rgba(tone, 0.9); c.fillRect(-0.3, -0.035, 0.6, 0.07); c.fillRect(-0.035, -0.3, 0.07, 0.6); c.restore(); });
    // the start row: a chequered line, a box and a number a seat
    chequer(-9.2, 10.36, Math.round(18.4 / 0.14), 2, 0.14, 0.9); c.fillStyle = P.white; c.fillRect(-9.2, 10.3, 18.4, 0.05); c.fillRect(-9.2, 10.65, 18.4, 0.05);
    SPAWN.forEach(([x, z], n) => { c.strokeStyle = rgba(P.white, 0.85); c.lineWidth = 0.06; c.beginPath(); c.moveTo(x - 0.62, z - 0.35); c.lineTo(x - 0.62, z + 0.62); c.lineTo(x + 0.62, z + 0.62); c.lineTo(x + 0.62, z - 0.35); c.stroke(); label(String(n + 1), x, z + 1.02, 0.5, { fill: rgba(P.white, 0.9) }); });
    label('START', -11.1, 10.5, 0.5, { fill: P.white, spacing: 4 });
    // paint wears: the concrete shows through
    specks(-HALF, -HALF, HALF * 2, HALF * 2, 0.06, 26, rgba(P.concrete, 0.5), rgba(P.concreteDark, 0.35));

    // every shape's foot: a shadow in the corner, and on the low shapes their own tops
    for (const b of BOXES) { c.strokeStyle = 'rgba(20,18,16,0.07)'; for (const wide of [0.9, 0.5, 0.22]) { c.lineWidth = wide; c.strokeRect(b.x0, b.z0, b.x1 - b.x0, b.z1 - b.z0); } }
    for (const b of BOXES.filter(b => b.kind !== KIND.ROUND)) {
      const s = SHAPES[b.index], long = s[5], wide = s[6] * 2, run = s[8];
      c.save(); c.beginPath(); c.rect(b.x0, b.z0, b.x1 - b.x0, b.z1 - b.z0); c.clip();
      // (its own frame: x along the way it rises from its foot, y across it)
      c.transform(s[3], s[4], -s[4], s[3], s[1] - long / 2 * s[3] + s[6] * s[4], s[2] - long / 2 * s[4] - s[6] * s[3]);
      if (b.kind === KIND.PYRAMID) {
        ply(-run, -run, long + run * 2, wide + run * 2, true);
        scuffs(-run, 0, run, wide, 26, 1.4, true); scuffs(long, 0, run, wide, 26, 1.4, true); scuffs(0, -run, long, run, 26, 1.4, false); scuffs(0, wide, long, run, 26, 1.4, false);
        // hips of steel, a painted top
        c.strokeStyle = P.steel; c.lineWidth = 0.09; for (const [x, y, ex, ey] of [[0, 0, -run, -run], [long, 0, long + run, -run], [0, wide, -run, wide + run], [long, wide, long + run, wide + run]]) { c.beginPath(); c.moveTo(x, y); c.lineTo(ex, ey); c.stroke(); }
        c.fillStyle = P.teal; c.fillRect(0, 0, long, wide); specks(0, 0, long, wide, 0.06, 60, 'rgba(255,255,255,0.1)', 'rgba(0,0,0,0.12)'); c.strokeStyle = P.steel; c.lineWidth = 0.1; c.strokeRect(0, 0, long, wide);
        c.strokeStyle = P.white; c.lineWidth = 0.05; c.strokeRect(0.2, 0.2, long - 0.4, wide - 0.4);
        c.strokeStyle = P.orange; c.lineWidth = 0.2; c.strokeRect(-run + 0.12, -run + 0.12, long + run * 2 - 0.24, wide + run * 2 - 0.24);
        c.save(); c.translate(long / 2, wide / 2); c.rotate(-Math.atan2(s[4], s[3])); label(PARK, 0, -0.62, 0.42, { fill: P.white, spacing: 3 }); label('FUNBOX', 0, 0.66, 0.42, { fill: P.yellow, spacing: 3 }); c.restore();
      } else if (b.skin === 'concrete') {
        concrete(0, 0, long, wide, P.concreteLight);
        c.strokeStyle = rgba(P.concreteDark, 0.9); c.lineWidth = 0.03; for (let q = 2.4; q < wide; q += 2.4) { c.beginPath(); c.moveTo(0, q); c.lineTo(long, q); c.stroke(); }
        scuffs(0, 0, run, wide, 90, 1.6, true);
        const turn = -Math.atan2(s[4], s[3]) * 180 / Math.PI;
        [[4, 0.14], [12, 0.38], [10, 0.62], [15, 0.86]].forEach(([n, q]) => spray(graffiti(n), run * 0.52, wide * q, Math.min(run * 0.96, 2.5), turn, 0.9));
        steel(run - 0.05, 0, 0.1, wide); c.fillStyle = rgba(P.ink, 0.55); c.fillRect(run + 0.05, 0, long - run - 0.05, wide); c.fillStyle = hatch(P.yellow, P.ink, 0.4, 0.36); c.fillRect(long - 0.16, 0, 0.16, wide);
        steel(0, 0, 0.14, wide);
      } else if (b.kind === KIND.BOX) {
        c.fillStyle = P.pink; c.fillRect(0, 0, long, wide); c.fillStyle = P.cream; c.fillRect(0, wide * 0.36, long, wide * 0.28); c.fillStyle = P.navy; c.fillRect(0, wide * 0.36, long, 0.03); c.fillRect(0, wide * 0.64 - 0.03, long, 0.03);
        specks(0, 0, long, wide, 0.05, 70, 'rgba(255,255,255,0.1)', 'rgba(0,0,0,0.1)');
        for (const y of [0, wide - 0.2]) { const g = c.createLinearGradient(0, y, 0, y + 0.2); g.addColorStop(y ? 1 : 0, 'rgba(30,26,22,0.6)'); g.addColorStop(y ? 0 : 1, 'rgba(30,26,22,0)'); c.fillStyle = g; c.fillRect(0, y, long, 0.2); }
        scuffs(0, 0, long, 0.16, 40, 0.9, true, 0.3); scuffs(0, wide - 0.16, long, 0.16, 40, 0.9, true, 0.3);
        steel(0, 0, long, 0.06); steel(0, wide - 0.06, long, 0.06);
        c.save(); c.translate(long / 2, wide / 2); c.rotate(-Math.atan2(s[4], s[3])); label('WAX ON  ·  WAX OFF', 0, 0, 0.26, { fill: P.navy, spacing: 5 }); c.restore();
      } else {
        ply(0, 0, long, wide, true);
        for (let x = 0.45; x < run - 0.2; x += 0.62) { c.beginPath(); c.moveTo(x - 0.28, 0.14); c.lineTo(x, wide / 2); c.lineTo(x - 0.28, wide - 0.14); c.strokeStyle = (Math.round(x / 0.62) % 2 ? P.orange : P.yellow); c.lineWidth = 0.17; c.lineJoin = 'miter'; c.stroke(); }
        scuffs(0, 0, long, wide, 46, 1.5, true, 0.2);
        steel(0, 0, 0.16, wide); steel(long - 0.07, 0, 0.07, wide); c.fillStyle = P.steel; c.fillRect(0, 0, long, 0.05); c.fillRect(0, wide - 0.05, long, 0.05);
      }
      c.restore();
    }
    made.ground = e.toDataURL('image/png');
  }

  const sheet = (w, h, fill) => { const e = canvas(w, h); c = e.getContext('2d'); c.fillStyle = fill; c.fillRect(0, 0, w, h); return e; };
  // ---- the quarter pipes, unrolled: the deck at the top, the lip under it, the curve down to the foot ----
  PIPES.forEach((p, n) => {
    const D = p.pixels / p.side, w = Math.round(p.wide * D), h = Math.round(p.deep * D), e = canvas(w, h), s = SHAPES[p.shape], deck = s[5] - LIPS[p.shape], turn = s[3] ? 90 * -s[3] : s[4] > 0 ? 180 : 0;
    c = e.getContext('2d'); c.setTransform(D, 0, 0, D, 0, 0);
    concrete(0, 0, p.wide, p.deep, P.concreteLight);
    c.strokeStyle = rgba(P.concreteDark, 0.9); c.lineWidth = 0.03; for (let x = 2.4; x < p.wide; x += 2.4) { c.beginPath(); c.moveTo(x, deck); c.lineTo(x, p.deep); c.stroke(); }
    c.beginPath(); c.moveTo(0, deck + (p.deep - deck) * 0.52); c.lineTo(p.wide, deck + (p.deep - deck) * 0.52); c.stroke();
    // Synty's graffiti along it, the big pieces first, upright for the camera
    const room = p.deep - deck - 0.75, mid = deck + 0.5 + room / 2, pieces = [big(1), graffiti(10), graffiti(8), big(2), graffiti(12), graffiti(16), graffiti(3), big(3), graffiti(11), graffiti(5), graffiti(17), graffiti(7)];
    for (let x = 1.9 + n * 0.7, i = n * 5; x < p.wide - 1.2; i++) { const im = pieces[i % pieces.length], size = im.width > 1000 ? room * 1.22 : room * 1.02; spray(im, x, mid + between(-0.12, 0.12), size, turn + between(-4, 4), 0.93); x += size * 0.82 + between(0.2, 0.9); }
    // wheels: lines that climb, turn under the lip and come back down; a dark band where trucks have ground the lip
    for (let i = 0; i < p.wide * 5; i++) { const x = between(0, p.wide), span = between(0.8, 3.2) * (rnd() < 0.5 ? -1 : 1), top = deck + between(0.05, 1.6); c.beginPath(); c.moveTo(x, p.deep); c.bezierCurveTo(x + span * 0.2, top, x + span * 0.8, top, x + span, p.deep); c.strokeStyle = `rgba(24,22,20,${between(0.05, 0.16)})`; c.lineWidth = between(0.018, 0.04); c.stroke(); }
    { const g = c.createLinearGradient(0, deck, 0, deck + 0.7); g.addColorStop(0, 'rgba(28,26,24,0.5)'); g.addColorStop(1, 'rgba(28,26,24,0)'); c.fillStyle = g; c.fillRect(0, deck, p.wide, 0.7); }
    scuffs(0, deck, p.wide, 0.3, p.wide * 14, 0.5, true, 0.3);
    // the deck: dark, gritty, a yellow line before its back edge; steel at the lip
    c.fillStyle = '#4a4c52'; c.fillRect(0, 0, p.wide, deck); specks(0, 0, p.wide, deck, 0.05, 160, 'rgba(255,255,255,0.08)', 'rgba(0,0,0,0.14)');
    c.fillStyle = P.yellow; c.fillRect(0, 0.17, p.wide, 0.07); c.fillStyle = hatch(P.yellow, P.ink, 0.3, 0.36); c.fillRect(0, 0, p.wide, 0.1);
    steel(0, deck - 0.16, p.wide, 0.2);
    { const g = c.createLinearGradient(0, p.deep - 0.5, 0, p.deep); g.addColorStop(0, 'rgba(28,26,24,0)'); g.addColorStop(1, 'rgba(28,26,24,0.2)'); c.fillStyle = g; c.fillRect(0, p.deep - 0.5, p.wide, 0.5); }
    steel(0, p.deep - 0.14, p.wide, 0.14);
    for (let cut = 0; cut < p.cuts; cut++) { const q = canvas(p.pixels, p.pixels), m = q.getContext('2d'); m.fillStyle = P.concreteLight; m.fillRect(0, 0, p.pixels, p.pixels); m.drawImage(e, -Math.round(cut * p.span * D), 0); made[`pipe${p.shape}_${cut}`] = q.toDataURL('image/png'); }
  });

  // ---- the faces that look at the camera ----
  {
    const e = sheet(FRONT_PIXELS[0], FRONT_PIXELS[1], P.concrete);
    FRONTS.forEach((f, n) => {
      const b = BOXES[f.shape], s = SHAPES[f.shape];
      c.setTransform(FRONT_SCALE, 0, 0, FRONT_SCALE, f.at[0], f.at[1]);
      c.save(); c.beginPath(); c.rect(0, 0, f.wide, f.high); c.clip();
      // (the thick end of a face is where its shape is high: left if it rises toward -x)
      const tall = s[3] < 0 ? 0.3 : s[3] > 0 ? 0.7 : 0.5;
      if (b.skin === 'concrete') {
        concrete(0, 0, f.wide, f.high, P.concreteLight);
        spray(graffiti(b.kind === KIND.ROUND ? 2 : 13), f.wide * tall, f.high * 0.54, f.high * 0.98, 0, 0.96);
        if (b.kind === KIND.ROUND) spray(graffiti(14), f.wide * (tall < 0.5 ? 0.66 : 0.34), f.high * 0.72, f.high * 0.5, 0, 0.9);
        c.fillStyle = 'rgba(28,26,24,0.25)'; c.fillRect(0, f.high - 0.1, f.wide, 0.1);
      } else if (b.kind === KIND.BOX) {
        c.fillStyle = P.navy; c.fillRect(0, 0, f.wide, f.high); c.fillStyle = P.pink; c.fillRect(0, 0, f.wide, 0.07);
        for (let x = 0.3; x < f.wide; x += 2) { label(SHOP, x + 0.7, f.high * 0.56, f.high * 0.42, { fill: P.cream, spacing: 4 }); disc(x - 0.02 + 1.72, f.high * 0.56, 0.06, P.yellow); }
        specks(0, 0, f.wide, f.high, 0.04, 80, 'rgba(255,255,255,0.08)', 'rgba(0,0,0,0.2)');
      } else {
        // a frame of studs under the plywood, a board over it with the maker's name
        c.fillStyle = '#3a2a1a'; c.fillRect(0, 0, f.wide, f.high);
        c.fillStyle = P.plyDark; for (let x = 0.04; x < f.wide; x += 0.56) c.fillRect(x, 0, 0.09, f.high); c.fillRect(0, f.high - 0.09, f.wide, 0.09);
        c.save(); c.translate(f.wide * tall, f.high * 0.56); round(-0.72, -0.2, 1.44, 0.4, 0.05, n % 2 ? P.yellow : P.orange, P.ink, 0.03); label(BRANDS[n % BRANDS.length], 0, 0.005, 0.2, { fill: P.ink, spacing: 2 }); c.restore();
      }
      c.restore();
    });
    made.fronts = e.toDataURL('image/png');
  }

  // ---- tiles: cast concrete (2 m), plywood on a frame (2.4 m), the wings' slab ----
  { const e = canvas(512, 512); c = e.getContext('2d'); c.setTransform(256, 0, 0, 256, 0, 0); concrete(0, 0, 2, 2, P.concrete); c.fillStyle = rgba(P.concreteDark, 0.8); c.fillRect(0, 0, 2, 0.012); c.fillRect(0, 0, 0.012, 2);
    for (const [x, y] of [[0.5, 0.5], [1.5, 0.5], [0.5, 1.5], [1.5, 1.5]]) disc(x, y, 0.035, 'rgba(40,36,30,0.3)'); made.concrete = e.toDataURL('image/png'); }
  { const e = canvas(512, 512); c = e.getContext('2d'); c.setTransform(512 / 2.4, 0, 0, 512 / 2.4, 0, 0); ply(0, 0, 2.4, 2.4, true); made.ply = e.toDataURL('image/png'); }
  { const e = sheet(512, 512, P.concreteDark); c.setTransform(512 / 4.3334, 0, 0, 512 / 4.3334, 0, 0); concrete(0, 0, 4.34, 4.34, '#9a9488'); c.setTransform(1, 0, 0, 1, 0, 0); c.fillStyle = 'rgba(60,56,50,0.9)'; c.fillRect(0, 0, 512, 2); c.fillRect(0, 0, 2, 512); c.fillRect(0, 510, 512, 2); c.fillRect(510, 0, 2, 512); made.wing = e.toDataURL('image/png'); }

  // ---- the side wall: years of paint ----
  {
    const [w, h] = MURAL.pixels, e = canvas(w, h); c = e.getContext('2d'); c.setTransform(w / MURAL.wide, 0, 0, h / MURAL.high, 0, 0);
    c.fillStyle = '#d8d0bf'; c.fillRect(0, 0, MURAL.wide, MURAL.high); c.strokeStyle = 'rgba(90,84,72,0.35)'; c.lineWidth = 0.012;
    for (let y = 0, row = 0; y < MURAL.high; y += 0.2, row++) { c.beginPath(); c.moveTo(0, y); c.lineTo(MURAL.wide, y); c.stroke(); for (let x = row % 2 ? 0.2 : 0; x < MURAL.wide; x += 0.4) { c.beginPath(); c.moveTo(x, y); c.lineTo(x, y + 0.2); c.stroke(); } }
    stains(0, 0, MURAL.wide, MURAL.high, 1.4, 30);
    spray(big(2), 2.4, 2.35, 4.7); spray(big(1), 13.6, 2.3, 4.8); spray(big(3), 8, 2.5, 4.4, 0, 0.6);
    [[6, 5.4, 1.2, 1.9], [9, 10.6, 1.25, 1.9], [1, 0.9, 3.6, 1.5], [17, 15.2, 3.5, 1.7], [13, 6.2, 3.7, 1.5], [14, 10, 3.75, 1.4]].forEach(([n, x, y, size]) => spray(graffiti(n), x, y, size, between(-5, 5)));
    label(PARK, MURAL.wide / 2 + 0.06, 2.46, 1.5, { fill: P.ink, skew: 0.16, spacing: 6 }); label(PARK, MURAL.wide / 2, 2.4, 1.5, { fill: P.yellow, skew: 0.16, spacing: 6, stroke: P.ink, strokeWide: 9 });
    c.fillStyle = 'rgba(30,28,26,0.85)'; c.fillRect(0, MURAL.high - 0.3, MURAL.wide, 0.3);
    made.mural0 = squared(e);
  }
  // ---- the far wall's name ----
  {
    const [w, h] = TITLE.pixels, e = sheet(w, h, P.navy);
    c.fillStyle = hatch(P.yellow, P.ink, 26, 0.36); c.fillRect(0, 0, w, 14); c.fillRect(0, h - 14, w, 14);
    c.setTransform(w / 1600, 0, 0, h / 400, 0, 0);
    label(PARK, 808, 188, 230, { fill: P.pink, skew: 0.2, spacing: 12 }); label(PARK, 800, 180, 230, { fill: P.yellow, skew: 0.2, spacing: 12, stroke: P.ink, strokeWide: 10 });
    label('INDOOR SKATEPARK   ·   FLOOR 10   ·   HELMETS OPTIONAL, GRAVITY NOT', 800, 338, 32, { fill: P.white, spacing: 5 });
    made.title = squared(e);
  }
  // ---- the shop's sign ----
  {
    const [w, h] = SHOPSIGN.pixels, e = sheet(w, h, P.ink);
    c.setTransform(w / 1040, 0, 0, h / 260, 0, 0);
    round(8, 8, 1024, 244, 26, null, P.pink, 8); label(SHOP, 520, 108, 140, { fill: P.yellow, spacing: 8, skew: 0.12 }); label('BOARDS  ·  WHEELS  ·  BAD IDEAS', 520, 214, 34, { fill: P.cyan, spacing: 6 });
    made.shop = squared(e);
  }
  // ---- the rules ----
  {
    const [w, h] = RULES.pixels, e = sheet(w, h, P.cream);
    c.fillStyle = P.red; c.fillRect(0, 0, w, 120); label('PARK RULES', w / 2, 62, 72, { fill: P.white, spacing: 4 });
    ['HELMETS ARE A SUGGESTION', 'GRAVITY IS NOT', 'NO SNAKING THE LINE', 'LAND IT OR LAUGH IT OFF', 'BAILS COST NOTHING', 'EXCEPT THE COMBO', 'THE FLOOR IS TEMPORARY'].forEach((line, n) => { disc(60, 190 + n * 92, 24, P.ink); label(String(n + 1), 60, 190 + n * 92, 26, { fill: P.cream }); label(line, 104, 190 + n * 92, 38, { align: 'left', spacing: 2 }); });
    c.strokeStyle = P.ink; c.lineWidth = 10; c.strokeRect(5, 5, w - 10, h - 10); label('FIRST AID: THAT WAY', w / 2, h - 52, 34, { fill: P.red, spacing: 3 });
    made.rules = squared(e);
  }
  // ---- the makers' boards along the decks' rails ----
  const boards = sheet(BOARD.sheet, BOARD.sheet, P.ink);
  BRANDS.forEach((name, n) => {
    const [w, h] = BOARD.pixels, tones = [[P.pink, P.white], [P.yellow, P.ink], [P.cyan, P.ink], [P.red, P.white], [P.teal, P.white], [P.orange, P.ink]][n % 6], D = BOARD.sheet / BOARD.side;
    c.setTransform(BOARD.wide * D / w, 0, 0, BOARD.high * D / h, 0, n * BOARD.high * D);
    c.fillStyle = tones[0]; c.fillRect(0, 0, w, h); c.fillStyle = tones[1]; c.fillRect(0, 0, w, 14); c.fillRect(0, h - 14, w, 14);
    for (let q = 0; q < 4; q++) { c.beginPath(); c.moveTo(24 + q * 24, h - 40); c.lineTo(46 + q * 24, 40); c.lineTo(58 + q * 24, 40); c.lineTo(36 + q * 24, h - 40); c.closePath(); c.fillStyle = rgba(tones[1] === P.ink ? P.ink : P.white, 0.8 - q * 0.16); c.fill(); }
    label(name, w / 2 + 56, h / 2, 100, { fill: tones[1], skew: 0.16, spacing: 3 });
  });
  made.boards = boards.toDataURL('image/png');
  return made;
}

const browser = await launch({ width: 800, height: 600 });
const page = await browser.newPage();
await page.setContent(`<style>@font-face { font-family: A; src: url(data:font/ttf;base64,${face}); } body { margin: 0; font-family: A; }</style>x`);
await page.evaluate(() => document.fonts.load('100px A'));
const made = await page.evaluate(paint, { P: PALETTE, HALF, KIND: { BOX, SLOPE, ROUND, PYRAMID }, SHAPES, RAILS, SPAWN, BOXES, LIPS: SHAPES.map(lipOf), PARK, SHOP, BRANDS, GROUND, PIPES, FRONTS, FRONT_SCALE, FRONT_PIXELS, TITLE, SHOPSIGN, RULES, BOARD, MURAL, decals });
await browser.close();
fs.mkdirSync(path.join(kit, 'textures'), { recursive: true });
const write = (file, data) => fs.writeFileSync(path.join(kit, file), Buffer.from(data.split(',')[1], 'base64'));
write(ART.ground, made.ground); PIPES.forEach(p => { for (let cut = 0; cut < p.cuts; cut++) write(ART.pipe(p.shape, cut), made[`pipe${p.shape}_${cut}`]); }); write(ART.fronts, made.fronts); write(ART.concrete, made.concrete); write(ART.ply, made.ply); write(ART.wing, made.wing);
write(ART.mural(0), made.mural0); write(ART.title, made.title); write(ART.shop, made.shop); write(ART.rules, made.rules); write(ART.boards, made.boards);
fs.writeFileSync(path.join(kit, ART.stamp), JSON.stringify({ stamp: stamp() }));
console.log(`skate-art: ${11 + PIPES.reduce((n, p) => n + p.cuts, 0)} sheets, stamp ${stamp()}`);
