// node examples/party/tools/moto-art.mjs
// The dirt track's painted sheets, drawn from its layout by a headless browser in the game's own face; the crowd is
// Synty's (POLYGON Pro Racer's crowd sheets, a pose a figure):
//   models/kit/textures/moto_ground_N.png   the dirt from above (-z up), two tiles of the course side by side: the lanes'
//                                           chalk, the ruts, the aprons either side of the fences, tufts and stones
//   models/kit/textures/moto_mound.png      a mound's top, a lane a tile: clay, the lane's ruts, its chalk at the edges
//   models/kit/textures/moto_side.png       a mound's cut side
//   models/kit/textures/moto_mud.png        wet mud; moto_cool.png a cooler's plate; moto_boost.png a booster's
//   models/kit/textures/moto_boards.png     the sponsors' boards (four metres by one) and the near fence's low banners
//   models/kit/textures/moto_banners.png    the start's, the finish's and the arches' long banners
//   models/kit/textures/moto_numbers.png    the distance boards' faces
//   models/kit/textures/moto_crowd.png      three strips of the crowd, five metres long
// Every sheet is square, a metre as many pixels across as down: the renderer blurs any other.
// Run it again when tools/moto-layout.mjs changes what they are drawn from: the build says so.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from '../../../tools/web/browser.mjs';
import { readGlb } from './merge-glb.mjs';
import { PALETTE, EVENT, BRANDS, TILE, GROUND, REPEAT, BOARD, BANNER, MARKERS, CROWD, LANES, LANE, WALL, laneAt, ART, stamp } from './moto-layout.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), kit = path.join(root, 'models/kit');
const face = fs.readFileSync(path.join(root, 'fonts/Anton-Regular.ttf')).toString('base64');
const catalog = JSON.parse(fs.readFileSync(path.join(kit, 'catalog.json'), 'utf8'));
/** A crowd model's sheet and the part of it its card shows (the sheet holds four poses, two by two; the card's own coordinates are over the whole of it). */
const figure = (group, index) => {
  const name = `crowd_${group ? 'group' : 'single'}_${index + 1}`, a = catalog['mx_' + name] || catalog['pk_' + name], cut = a?.parts.find(p => p.cut);
  if (!cut) throw new Error(`moto-art: no ${name} in the kit: build once (node tools/build.mjs)`);
  const p = readGlb(path.join(root, cut.glb))[0], u = [], v = [];
  for (let i = 0; i < p.uvs.length; i += 2) { u.push(p.uvs[i]); v.push(p.uvs[i + 1]); }
  return { sheet: cut.cut, rect: [Math.min(...u), Math.min(...v), Math.max(...u), Math.max(...v)] };
};
const figures = CROWD.strips.map(row => row.map(f => ({ ...f, ...figure(f.group, f.index) })));
const sheets = Object.fromEntries([...new Set(figures.flat().map(f => f.sheet))].map(name => [name, 'data:image/png;base64,' + fs.readFileSync(path.join(kit, 'textures', name + '.png')).toString('base64')]));

async function paint(d) {
  const { P, EVENT, BRANDS, TILE, GROUND, REPEAT, BOARD, BANNER, MARKERS, CROWD, LANE, WALL, lanes, figures } = d;
  let seed = 1116;
  const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const between = (a, b) => a + (b - a) * rnd();
  const canvas = (w, h) => { const e = document.createElement('canvas'); e.width = w; e.height = h; return e; };
  const rgba = (hex, a) => `rgba(${[1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(',')},${a})`;
  let c;
  const cap = (() => { const m = canvas(8, 8).getContext('2d'); m.font = '1000px A'; return m.measureText('H').actualBoundingBoxAscent / 1000; })();
  /** Text `high` tall about (x, y): o.align, o.fill, o.spacing, o.skew, o.stroke + o.strokeWide (hundredths of the height), o.fit (squeezed to this width). */
  const label = (text, x, y, high, o = {}) => {
    c.save(); c.translate(x, y); if (o.skew) c.transform(1, 0, -o.skew, 1, 0, 0);
    c.font = '100px A'; if ('letterSpacing' in c) c.letterSpacing = (o.spacing || 0) + 'px';
    const k = high / (100 * cap), wide = c.measureText(text).width * k;
    c.scale(k * (o.fit && wide > o.fit ? o.fit / wide : 1), k);
    c.textAlign = o.align || 'center'; c.textBaseline = 'alphabetic';
    if (o.stroke) { c.strokeStyle = o.stroke; c.lineWidth = o.strokeWide || 10; c.lineJoin = 'round'; c.strokeText(text, 0, 50 * cap); }
    c.fillStyle = o.fill || P.ink; c.fillText(text, 0, 50 * cap);
    c.restore();
  };
  const specks = (x, y, w, h, unit, each, light = 'rgba(255,236,196,0.07)', dark = 'rgba(52,30,12,0.08)') => { for (let n = Math.round(w * h * each); n > 0; n--) { c.fillStyle = rnd() < 0.5 ? light : dark; c.fillRect(x + rnd() * w, y + rnd() * h, unit * between(0.3, 1.3), unit * between(0.3, 1.3)); } };
  const stains = (x, y, w, h, unit, count, tone = '60,38,18', a = 0.1) => { for (let n = 0; n < count; n++) { const px = x + rnd() * w, py = y + rnd() * h, r = unit * between(0.5, 2.1), g = c.createRadialGradient(px, py, 0, px, py, r); g.addColorStop(0, `rgba(${tone},${a})`); g.addColorStop(1, `rgba(${tone},0)`); c.fillStyle = g; c.fillRect(px - r, py - r, r * 2, r * 2); } };
  const chequer = (x0, y0, cols, rows, cell) => { for (let r = 0; r < rows; r++) for (let q = 0; q < cols; q++) { c.fillStyle = (r + q) % 2 ? P.ink : P.white; c.fillRect(x0 + q * cell, y0 + r * cell, cell + 0.02, cell + 0.02); } };
  /** A chevron pointing along +x, its notch at x. */
  const chevron = (x, mid, half, long, thick, fill) => { c.beginPath(); c.moveTo(x, mid - half); c.lineTo(x + thick, mid - half); c.lineTo(x + thick + long, mid); c.lineTo(x + thick, mid + half); c.lineTo(x, mid + half); c.lineTo(x + long, mid); c.closePath(); c.fillStyle = fill; c.fill(); };
  /** A sheet that repeats: `side` metres drawn on `pixels`, whatever crosses an edge drawn again across the other. */
  const repeating = (pixels, side, draw) => { const e = canvas(pixels, pixels); c = e.getContext('2d'); const kept = seed; for (const ox of [0, -side, side]) for (const oy of [0, -side, side]) { c.setTransform(pixels / side, 0, 0, pixels / side, ox * pixels / side, oy * pixels / side); seed = kept; draw(); } return e; };
  const made = {};

  // ---- the dirt: two tiles a sheet ----
  const tile = variant => {
    const W = TILE.wide, Z0 = TILE.z0, D = TILE.z1 - TILE.z0, track = WALL - 0.25;
    seed = 4000 + variant * 977;
    c.fillStyle = P.dirt; c.fillRect(0, Z0, W, D);
    c.fillStyle = P.apron; c.fillRect(0, Z0, W, -WALL - Z0);
    c.fillStyle = '#7b6753'; c.fillRect(0, WALL, W, TILE.z1 - WALL);
    stains(0, Z0, W, D, 1.7, 46, '60,38,18', 0.12); stains(0, Z0, W, D, 1.9, 30, '255,226,170', 0.09);
    c.fillStyle = rgba(P.dirtLight, 0.3); c.fillRect(0, -track, W, track * 2);
    specks(0, Z0, W, D, 0.07, 24);
    // grass creeping in on the aprons
    for (let n = 0; n < 30; n++) {
      const far = n < 21, x = between(0.9, W - 0.9), z = far ? between(Z0 + 0.3, -WALL - 1.7) : between(WALL + 2.2, TILE.z1 - 0.4), r = between(0.3, 1.1), g = c.createRadialGradient(x, z, 0, x, z, r);
      g.addColorStop(0, rgba(P.grass, 0.62)); g.addColorStop(0.7, rgba(P.grass, 0.3)); g.addColorStop(1, rgba(P.grass, 0)); c.fillStyle = g; c.fillRect(x - r, z - r, r * 2, r * 2);
      c.strokeStyle = rgba('#89a84a', 0.55); c.lineWidth = 0.025;
      for (let b = 0; b < 16; b++) { const bx = x + between(-r, r) * 0.7, bz = z + between(-r, r) * 0.7; c.beginPath(); c.moveTo(bx, bz); c.lineTo(bx + between(-0.06, 0.06), bz - between(0.06, 0.16)); c.stroke(); }
    }
    // service tracks across the far apron, straw by the bales
    for (const z of [-9.6, -8.4]) { c.strokeStyle = 'rgba(44,28,14,0.22)'; c.lineWidth = 0.34; c.beginPath(); for (let x = 0; x <= W + 0.01; x += 0.25) c.lineTo(x, z + 0.16 * Math.sin(x / W * Math.PI * 2 * 2 + variant)); c.stroke(); }
    c.strokeStyle = rgba(P.straw, 0.5); c.lineWidth = 0.02;
    for (let n = 0; n < 260; n++) { const x = between(0.1, W - 0.1), z = -WALL - between(0.1, 1.9) ** 1.4, a = between(0, 3.14); c.beginPath(); c.moveTo(x, z); c.lineTo(x + Math.cos(a) * 0.12, z + Math.sin(a) * 0.12); c.stroke(); }
    c.fillStyle = 'rgba(40,24,10,0.28)'; c.fillRect(0, -WALL - 1.25, W, 1.25); c.fillRect(0, WALL, W, 0.85);
    // the lanes: two ruts each, worn dark, a lighter ridge thrown up beside them, the knobbles' prints along them
    for (const mid of lanes) for (const off of [-0.3, 0.3]) {
      const waves = 1 + Math.floor(rnd() * 3), phase = rnd() * 6.28, sway = between(0.03, 0.07), at = x => mid + off + sway * Math.sin(x / W * Math.PI * 2 * waves + phase);
      const line = (shift, style, wide, dash) => { c.strokeStyle = style; c.lineWidth = wide; c.setLineDash(dash || []); c.beginPath(); for (let x = 0; x <= W + 0.01; x += 0.1) c.lineTo(x, at(x) + shift); c.stroke(); c.setLineDash([]); };
      line(0, 'rgba(66,40,18,0.5)', 0.17); line(-0.11, 'rgba(255,228,176,0.22)', 0.05); line(0, 'rgba(36,20,8,0.3)', 0.12, [0.05, 0.08]);
    }
    for (let n = 0; n < 5; n++) { const x = between(0.5, W - 4), z0 = lanes[Math.floor(rnd() * lanes.length)], z1 = z0 + (rnd() < 0.5 ? -LANE : LANE); if (Math.abs(z1) > track) continue; c.strokeStyle = 'rgba(66,40,18,0.26)'; c.lineWidth = 0.14; c.beginPath(); c.moveTo(x, z0); c.bezierCurveTo(x + 1.2, z0, x + 2, z1, x + 3.4, z1); c.stroke(); }
    // chalk: the track's edges whole, the lanes' lines dashed, a line across at every tile's start
    const chalk = (z, dash, a) => { c.strokeStyle = rgba(P.chalk, a); c.lineWidth = dash ? 0.1 : 0.13; c.setLineDash(dash || []); c.beginPath(); c.moveTo(0, z); c.lineTo(W, z); c.stroke(); c.setLineDash([]); };
    chalk(-track, null, 0.92); chalk(track, null, 0.92);
    for (let l = 1; l < lanes.length; l++) chalk((lanes[l - 1] + lanes[l]) / 2, [1.3, 1.3], 0.82);
    c.fillStyle = rgba(P.chalk, 0.5); c.fillRect(0, -track, 0.12, track * 2);
    for (const z of [-track, track]) c.fillRect(W / 2 - 0.05, z - 0.35, 0.1, 0.7);
    for (let n = 0; n < 420; n++) { const z = [-track, track, ...lanes.slice(1).map((v, l) => (lanes[l] + v) / 2)][n % (lanes.length + 1)]; c.fillStyle = rgba(rnd() < 0.5 ? P.dirt : P.dirtLight, 0.8); c.fillRect(between(0, W), z + between(-0.08, 0.04), between(0.03, 0.14), between(0.02, 0.06)); }
    // stones, and the tufts along the fences
    for (let n = 0; n < 40; n++) {
      const apron = n < 30, x = between(0.3, W - 0.3), z = apron ? (rnd() < 0.75 ? between(Z0 + 0.3, -WALL - 1.4) : between(WALL + 1, TILE.z1 - 0.3)) : between(-track, track), r = apron ? between(0.05, 0.16) : between(0.025, 0.05);
      c.fillStyle = 'rgba(30,18,8,0.4)'; c.beginPath(); c.ellipse(x + r * 0.3, z + r * 0.35, r, r * 0.75, 0, 0, 7); c.fill();
      c.fillStyle = ['#9a948a', '#b3ab9d', '#7f786c'][n % 3]; c.beginPath(); c.ellipse(x, z, r, r * 0.75, between(0, 3), 0, 7); c.fill();
    }
    c.strokeStyle = 'rgba(244,238,224,0.5)'; c.lineWidth = 0.1; c.setLineDash([2.6, 2.6]); c.beginPath(); c.moveTo(0, 8.6); c.lineTo(W, 8.6); c.stroke(); c.setLineDash([]);
  };
  for (let n = 0; n < TILE.variants / 2; n++) {
    const e = canvas(GROUND.pixels, GROUND.pixels), k = GROUND.pixels / GROUND.side; c = e.getContext('2d');
    for (let half = 0; half < 2; half++) { c.save(); c.setTransform(k, 0, 0, k, half * TILE.wide * k, -TILE.z0 * k); c.beginPath(); c.rect(0, TILE.z0, TILE.wide, TILE.z1 - TILE.z0); c.clip(); tile(n * 2 + half); c.restore(); }
    made['ground' + n] = e.toDataURL('image/png');
  }

  // ---- a mound's top, a lane a tile (across the lane down the sheet) ----
  seed = 77;
  made.mound = repeating(512, REPEAT.mound, () => {
    const S = REPEAT.mound;
    c.fillStyle = P.clay; c.fillRect(0, 0, S, S); stains(0, 0, S, S, 0.55, 16, '60,26,8', 0.2); stains(0, 0, S, S, 0.5, 12, '255,200,150', 0.14); specks(0, 0, S, S, 0.05, 110);
    // the lane's two ruts, worn soft (a hard line here reads as a plank's edge), clods thrown up beside them
    for (const off of [-0.3, 0.3]) for (const [wide, a] of [[0.3, 0.1], [0.2, 0.12], [0.1, 0.14]]) { c.strokeStyle = `rgba(52,24,10,${a})`; c.lineWidth = wide; c.beginPath(); for (let x = 0; x <= S + 1e-6; x += S / 42) c.lineTo(x, S / 2 + off + 0.035 * Math.sin(x / S * Math.PI * 2 * (off < 0 ? 1 : 2) + off * 9)); c.stroke(); }
    for (let n = 0; n < 60; n++) { const x = between(0, S), y = between(0.12, S - 0.12), r = between(0.012, 0.04); c.fillStyle = n % 2 ? 'rgba(44,20,8,0.4)' : 'rgba(226,160,110,0.32)'; c.beginPath(); c.ellipse(x, y, r, r * 0.7, between(0, 3), 0, 7); c.fill(); }
    c.fillStyle = rgba(P.chalk, 0.85); for (let x = 0.12; x < S; x += S / 2) { c.fillRect(x, -0.045, 0.62, 0.09); c.fillRect(x, S - 0.045, 0.62, 0.09); }
  }).toDataURL('image/png');
  // ---- a mound's cut side: the ground at the sheet's bottom ----
  seed = 78;
  made.side = repeating(512, REPEAT.side, () => {
    const S = REPEAT.side, tones = ['#7a4423', '#8a4f29', '#6d3a1d', '#96582e', '#80472a', '#70401f'];
    c.fillStyle = tones[0]; c.fillRect(0, 0, S, S);
    for (let b = 0; b < 12; b++) { const y0 = b * S / 12, waves = 1 + (b % 3), ph = b * 1.7; c.fillStyle = tones[b % tones.length]; c.beginPath(); c.moveTo(0, S + 0.01); for (let x = 0; x <= S + 0.06; x += 0.05) c.lineTo(x, y0 + 0.03 * Math.sin(x / S * Math.PI * 2 * waves + ph)); c.lineTo(S + 0.06, S + 0.01); c.closePath(); c.fill(); }
    stains(0, 0, S, S, 0.4, 10, '40,18,6', 0.18); specks(0, 0, S, S, 0.04, 70);
    for (let n = 0; n < 16; n++) { const x = between(0.1, S - 0.1), y = between(0.1, S - 0.1), r = between(0.02, 0.06); c.fillStyle = ['#a59c8e', '#8c8474'][n % 2]; c.beginPath(); c.ellipse(x, y, r, r * 0.7, 0, 0, 7); c.fill(); }
  }).toDataURL('image/png');
  seed = 79;
  made.mud = repeating(512, REPEAT.mud, () => {
    const S = REPEAT.mud;
    c.fillStyle = P.mud; c.fillRect(0, 0, S, S); stains(0, 0, S, S, 0.45, 12, '120,84,44', 0.22); stains(0, 0, S, S, 0.4, 10, '24,12,2', 0.3);
    for (let n = 0; n < 16; n++) { const y = between(0.05, S - 0.05), x = between(0, S), l = between(0.3, 1.1); c.strokeStyle = n % 3 ? 'rgba(14,8,2,0.6)' : 'rgba(190,170,140,0.3)'; c.lineWidth = between(0.03, 0.09); c.lineCap = 'round'; c.beginPath(); c.moveTo(x, y); c.quadraticCurveTo(x + l / 2, y + between(-0.05, 0.05), x + l, y); c.stroke(); }
    for (let n = 0; n < 22; n++) { c.fillStyle = 'rgba(214,200,178,0.32)'; c.beginPath(); c.ellipse(between(0, S), between(0, S), between(0.015, 0.05), between(0.008, 0.02), 0, 0, 7); c.fill(); }
  }).toDataURL('image/png');
  made.cool = repeating(512, REPEAT.cool, () => {
    const S = REPEAT.cool;
    c.fillStyle = '#0a2f86'; c.fillRect(0, 0, S, S);
    for (let x = 0; x < S - 0.01; x += S / 2) { chevron(x + 0.1, S / 2, 0.72, 0.42, 0.26, P.cyan); chevron(x + 0.5, S / 2, 0.72, 0.42, 0.12, P.white); }
    c.fillStyle = P.white; c.fillRect(0, -0.04, S, 0.08); c.fillRect(0, S - 0.04, S, 0.08); c.fillStyle = P.cyan; c.fillRect(0, 0.08, S, 0.07); c.fillRect(0, S - 0.15, S, 0.07);
  }).toDataURL('image/png');
  made.boost = repeating(512, REPEAT.boost, () => {
    const S = REPEAT.boost;
    c.fillStyle = '#17130d'; c.fillRect(0, 0, S, S);
    for (let x = 0, n = 0; x < S - 0.01; x += S / 3, n++) chevron(x + 0.06, S / 2, 0.74, 0.36, 0.3, [P.yellow, P.orange, P.red][n]);
    c.fillStyle = P.lime; c.fillRect(0, -0.05, S, 0.1); c.fillRect(0, S - 0.05, S, 0.1);
  }).toDataURL('image/png');

  // ---- the boards: a brand a row, the whole board in the first column, two low banners in the second ----
  const TONES = [[P.red, P.white], [P.ink, P.yellow], [P.blue, P.white], [P.lime, P.ink], [P.orange, P.ink], [P.navy, P.cyan], [P.yellow, P.ink], [P.pink, P.white]];
  {
    const e = canvas(BOARD.sheet, BOARD.sheet), cw = BOARD.sheet / BOARD.cols, ch = BOARD.sheet / BOARD.rows; c = e.getContext('2d');
    const board = (x, y, w, h, name, [back, ink], stripes) => {
      c.save(); c.setTransform(1, 0, 0, 1, x, y); c.beginPath(); c.rect(0, 0, w, h); c.clip();
      c.fillStyle = back; c.fillRect(0, 0, w, h); c.fillStyle = ink; c.fillRect(0, 0, w, h * 0.06); c.fillRect(0, h * 0.94, w, h * 0.06);
      if (stripes) for (let q = 0; q < 4; q++) { c.beginPath(); c.moveTo(w * 0.02 + q * h * 0.2, h * 0.86); c.lineTo(w * 0.02 + q * h * 0.2 + h * 0.3, h * 0.14); c.lineTo(w * 0.02 + q * h * 0.2 + h * 0.42, h * 0.14); c.lineTo(w * 0.02 + q * h * 0.2 + h * 0.12, h * 0.86); c.closePath(); c.fillStyle = rgba(ink, 0.9 - q * 0.2); c.fill(); }
      label(name, w / 2 + (stripes ? h * 0.42 : 0), h / 2, h * 0.46, { fill: ink, skew: 0.14, spacing: 3, fit: w * (stripes ? 0.68 : 0.9) });
      c.restore();
    };
    BRANDS.forEach((name, r) => {
      const tones = TONES[r % TONES.length];
      board(0, r * ch, cw, ch, name, tones, true);
      board(cw, r * ch, cw, ch / 2, name, [tones[1], tones[0]], false);
      c.save(); c.setTransform(1, 0, 0, 1, cw, r * ch + ch / 2); c.fillStyle = r % 2 ? P.white : P.ink; c.fillRect(0, 0, cw, ch / 2); chequer(0, 0, 4, 4, ch / 8); chequer(cw - ch / 2, 0, 4, 4, ch / 8); label(EVENT + '  ·  ' + EVENT, cw / 2, ch / 4, ch * 0.24, { fill: r % 2 ? P.red : P.yellow, spacing: 6 }); c.restore();
    });
    made.boards = e.toDataURL('image/png');
  }
  // ---- the long banners ----
  {
    const e = canvas(BANNER.sheet, BANNER.sheet), w = BANNER.sheet, h = BANNER.sheet / BANNER.rows; c = e.getContext('2d');
    BANNER.names.forEach((name, r) => {
      c.save(); c.setTransform(1, 0, 0, 1, 0, r * h); c.beginPath(); c.rect(0, 0, w, h); c.clip();
      if (r === 0) { c.fillStyle = P.white; c.fillRect(0, 0, w, h); chequer(0, 0, 6, 4, h / 4); chequer(w - h * 1.5, 0, 6, 4, h / 4); c.fillStyle = P.red; c.fillRect(h * 1.5, 0, w - h * 3, h * 0.1); c.fillRect(h * 1.5, h * 0.9, w - h * 3, h * 0.1); label(name, w / 2, h / 2, h * 0.56, { fill: P.ink, spacing: 26 }); }
      else if (r === 1) { chequer(0, 0, 32, 4, h / 4); c.fillStyle = P.red; c.fillRect(w * 0.3, h * 0.08, w * 0.4, h * 0.84); label(name, w / 2, h / 2, h * 0.54, { fill: P.white, spacing: 22 }); }
      else { const [back, ink] = TONES[(r + 1) % TONES.length]; c.fillStyle = back; c.fillRect(0, 0, w, h); c.fillStyle = ink; c.fillRect(0, 0, w, h * 0.07); c.fillRect(0, h * 0.93, w, h * 0.07); for (const x of [w * 0.22, w * 0.78]) label(name, x, h / 2, h * 0.46, { fill: ink, skew: 0.14, spacing: 3, fit: w * 0.36 }); c.fillStyle = ink; c.beginPath(); c.arc(w / 2, h / 2, h * 0.36, 0, 7); c.fill(); label(EVENT, w / 2, h / 2, h * 0.17, { fill: back, fit: h * 0.6 }); }
      c.restore();
    });
    made.banners = e.toDataURL('image/png');
  }
  // ---- the distance boards ----
  {
    const side = 1024, cell = side / MARKERS.grid, e = canvas(side, side), bw = cell, bh = cell * MARKERS.high / MARKERS.wide; c = e.getContext('2d');
    for (let n = 0; n < MARKERS.count; n++) {
      c.save(); c.setTransform(1, 0, 0, 1, (n % MARKERS.grid) * cell, Math.floor(n / MARKERS.grid) * cell);
      c.fillStyle = P.ink; c.fillRect(0, 0, bw, bh); c.fillStyle = n % 2 ? P.white : P.yellow; c.fillRect(bw * 0.04, bh * 0.055, bw * 0.92, bh * 0.89);
      label(String((n + 1) * MARKERS.every), bw * 0.44, bh * 0.52, bh * 0.56, { fill: P.ink, fit: bw * 0.66 }); label('M', bw * 0.87, bh * 0.66, bh * 0.2, { fill: P.red });
      c.restore();
    }
    made.numbers = e.toDataURL('image/png');
  }
  // ---- the crowd ----
  {
    const side = CROWD.sheet, k = side / CROWD.wide, strip = Math.floor(side / CROWD.strips.length), e = canvas(side, side), imgs = {}; c = e.getContext('2d');
    for (const [name, url] of Object.entries(d.sheets)) { const im = new Image(); im.src = url; await im.decode(); imgs[name] = im; }
    figures.forEach((row, s) => { c.save(); c.beginPath(); c.rect(0, s * strip, side, strip); c.clip();
      for (const f of row) {
        const im = imgs[f.sheet], col = f.pose % 2, line = (f.pose >> 1) % 2, sx = (f.rect[0] * 0.5 + col * 0.5) * im.width, sy = (f.rect[1] * 0.5 + line * 0.5) * im.height, sw = (f.rect[2] - f.rect[0]) * 0.5 * im.width, sh = (f.rect[3] - f.rect[1]) * 0.5 * im.height;
        for (const shift of [0, -side]) c.drawImage(im, sx, sy, sw, sh, f.x * k + shift, (s + 1) * strip - 2 - f.high * k, f.wide * k, f.high * k);
      }
      c.restore(); });
    made.crowd = e.toDataURL('image/png');
  }
  return made;
}

const browser = await launch({ width: 800, height: 600 });
const page = await browser.newPage();
await page.setContent(`<style>@font-face { font-family: A; src: url(data:font/ttf;base64,${face}); } body { margin: 0; font-family: A; }</style>x`);
await page.evaluate(() => document.fonts.load('100px A'));
const made = await page.evaluate(paint, { P: PALETTE, EVENT, BRANDS, TILE, GROUND, REPEAT, BOARD, BANNER, MARKERS, CROWD, LANE, WALL, lanes: [...Array(LANES).keys()].map(laneAt), figures, sheets });
await browser.close();
fs.mkdirSync(path.join(kit, 'textures'), { recursive: true });
const write = (file, data) => fs.writeFileSync(path.join(kit, file), Buffer.from(data.split(',')[1], 'base64'));
for (let n = 0; n < TILE.variants / 2; n++) write(ART.ground(n), made['ground' + n]);
for (const name of ['mound', 'side', 'mud', 'cool', 'boost', 'boards', 'banners', 'numbers', 'crowd']) write(ART[name], made[name]);
fs.writeFileSync(path.join(kit, ART.stamp), JSON.stringify({ stamp: stamp() }));
console.log(`moto-art: ${9 + TILE.variants / 2} sheets, stamp ${stamp()}`);
