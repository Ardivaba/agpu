// node examples/party/tools/beat-art.mjs
// The nightclub's painted sheets, drawn by a headless browser in the game's own face:
//   models/kit/textures/beat_glass.png        a tile's frosted glass top: pale, its diffuser's cells faint under it
//   models/kit/textures/beat_pit.png          the pit's bottom, a chunk of two tiles by two seen from above: plant, ducts, a glow under every tile
//   models/kit/textures/beat_pit_wall.png     the pit's wall, eight metres of it: panels, cable trays, rungs, the glow at its foot
//   models/kit/textures/beat_rim.png          the rim's tread plate, four metres by one, a hazard band along the tiles' side
//   models/kit/textures/beat_sign_<key>.png   the neon signs (tools/beat-layout.mjs: SIGNS)
//   models/kit/textures/beat_poster_<n>.png   the posters (POSTERS)
// Run it again when tools/beat-layout.mjs changes what they are drawn from: the build says so.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from '../../../tools/web/browser.mjs';
import { PALETTE, NAME, SIGNS, POSTER, POSTERS, GLASS, PIT, PIT_FLOOR, PIT_WALL, RIM_SHEET, ART, stamp } from './beat-layout.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), kit = path.join(root, 'models/kit');
const face = fs.readFileSync(path.join(root, 'fonts/Anton-Regular.ttf')).toString('base64');

function paint(d) {
  const { P, NAME, SIGNS, POSTER, POSTERS, GLASS, PIT, PIT_FLOOR, PIT_WALL, RIM_SHEET } = d;
  let seed = 90210;
  const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const rgba = (hex, a) => `rgba(${[1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(',')},${a})`;
  let c;
  const sheet = (w, h, fill) => { const e = document.createElement('canvas'); e.width = w; e.height = h; c = e.getContext('2d'); c.fillStyle = fill; c.fillRect(0, 0, w, h); return e; };
  const cap = (() => { const m = document.createElement('canvas').getContext('2d'); m.font = '1000px A'; return m.measureText('H').actualBoundingBoxAscent / 1000; })();
  const font = (high, spacing = 0) => { c.font = `${high / cap}px A`; c.textAlign = 'center'; c.textBaseline = 'alphabetic'; if ('letterSpacing' in c) c.letterSpacing = spacing + 'px'; };
  const wide = (text, high, spacing = 0) => { font(high, spacing); return c.measureText(text).width; };
  /** Text `high` pixels tall with its middle at (x, y). */
  const label = (text, x, y, high, fill, spacing = 0) => { font(high, spacing); c.fillStyle = fill; c.fillText(text, x, y + high / 2); };
  /** The same as a neon tube: a wide soft glow, the tube, its white core. */
  const neon = (text, x, y, high, tone, spacing = 0, tube = 0.085) => {
    font(high, spacing); c.lineJoin = 'round'; c.lineCap = 'round';
    for (const [blur, wideness, colour] of [[high * 0.5, tube * 1.5, rgba(tone, 0.55)], [high * 0.16, tube, tone], [0, tube * 0.34, '#ffffff']]) {
      c.shadowColor = tone; c.shadowBlur = blur; c.strokeStyle = colour; c.lineWidth = high * wideness; c.strokeText(text, x, y + high / 2);
    }
    c.shadowBlur = 0;
  };
  const tubeLine = (points, tone, thick) => {
    c.lineJoin = 'round'; c.lineCap = 'round';
    for (const [blur, wideness, colour] of [[thick * 5, 1.5, rgba(tone, 0.55)], [thick * 1.6, 1, tone], [0, 0.34, '#ffffff']]) {
      c.shadowColor = tone; c.shadowBlur = blur; c.strokeStyle = colour; c.lineWidth = thick * wideness; c.beginPath(); points.forEach(([x, y], k) => k ? c.lineTo(x, y) : c.moveTo(x, y)); c.stroke();
    }
    c.shadowBlur = 0;
  };
  const speckle = (w, h, count, light, dark, most = 3) => { for (let n = 0; n < count; n++) { c.fillStyle = rnd() < 0.5 ? light : dark; c.fillRect(rnd() * w, rnd() * h, 1 + rnd() * most, 1 + rnd() * most); } };
  const glowAt = (x, y, r, tone, a) => { const g = c.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, rgba(tone, a)); g.addColorStop(1, rgba(tone, 0)); c.fillStyle = g; c.fillRect(x - r, y - r, r * 2, r * 2); };
  const made = {};

  // ---- a tile's glass: frosted, the diffuser's cells and their fixings faint under it, a shade toward the frame ----
  {
    const [w, h] = GLASS.pixels, e = sheet(w, h, '#d3d7e1'), cell = w / GLASS.cells;
    speckle(w, h, 5000, 'rgba(255,255,255,0.10)', 'rgba(110,116,140,0.06)', 2);
    for (let j = 0; j < GLASS.cells; j++) for (let i = 0; i < GLASS.cells; i++) {
      const g = c.createRadialGradient((i + 0.5) * cell, (j + 0.5) * cell, cell * 0.1, (i + 0.5) * cell, (j + 0.5) * cell, cell * 0.75);
      g.addColorStop(0, 'rgba(255,255,255,0.16)'); g.addColorStop(1, 'rgba(255,255,255,0)'); c.fillStyle = g; c.fillRect(i * cell, j * cell, cell, cell);
    }
    c.strokeStyle = 'rgba(126,132,156,0.42)'; c.lineWidth = 3;
    for (let k = 1; k < GLASS.cells; k++) { c.beginPath(); c.moveTo(k * cell, 0); c.lineTo(k * cell, h); c.moveTo(0, k * cell); c.lineTo(w, k * cell); c.stroke(); }
    c.fillStyle = 'rgba(112,118,142,0.5)'; for (let j = 1; j < GLASS.cells; j++) for (let i = 1; i < GLASS.cells; i++) { c.beginPath(); c.arc(i * cell, j * cell, 5, 0, 7); c.fill(); }
    const edge = 26; for (const [x0, y0, x1, y1] of [[0, 0, 0, edge], [0, h, 0, h - edge], [0, 0, edge, 0], [w, 0, w - edge, 0]]) { const g = c.createLinearGradient(x0, y0, x1, y1); g.addColorStop(0, 'rgba(70,74,96,0.42)'); g.addColorStop(1, 'rgba(70,74,96,0)'); c.fillStyle = g; c.fillRect(0, 0, w, h); }
    made.glass = e.toDataURL('image/png');
  }

  // ---- the pit's bottom: a chunk seen from above (it tiles): a slab, ducts and cable runs, a grating and a glow under every tile ----
  {
    const [w, h] = PIT_FLOOR.pixels, e = sheet(w, h, P.ink), m = w / PIT.chunk;
    speckle(w, h, 2600, 'rgba(120,100,170,0.06)', 'rgba(0,0,0,0.3)', 5);
    c.strokeStyle = 'rgba(70,60,110,0.5)'; c.lineWidth = 3;
    for (let k = 0; k <= 8; k++) { c.beginPath(); c.moveTo(k * m, 0); c.lineTo(k * m, h); c.moveTo(0, k * m); c.lineTo(w, k * m); c.stroke(); }
    // ducts along the seams' lines, a pipe run beside each
    for (const t of [0, 4, 8]) {
      c.fillStyle = '#1b1530'; c.fillRect(t * m - 0.42 * m, 0, 0.84 * m, h); c.fillRect(0, t * m - 0.42 * m, w, 0.84 * m);
      c.fillStyle = 'rgba(138,77,255,0.3)'; c.fillRect(t * m - 0.03 * m, 0, 0.06 * m, h); c.fillRect(0, t * m - 0.03 * m, w, 0.06 * m);
      c.fillStyle = '#0d0a18'; for (let k = 0; k < 16; k++) { c.fillRect(t * m - 0.42 * m, (k + 0.5) * m * 0.5 - 2, 0.84 * m, 4); c.fillRect((k + 0.5) * m * 0.5 - 2, t * m - 0.42 * m, 4, 0.84 * m); }
    }
    // under each tile: a grating over a lit well
    [[2, 2, P.magenta], [6, 2, P.violet], [2, 6, P.violet], [6, 6, P.magenta]].forEach(([x, z, tone]) => {
      const r = 1.25 * m, cx = x * m, cz = z * m;
      glowAt(cx, cz, 2.3 * m, tone, 0.55);
      c.save(); c.beginPath(); c.rect(cx - r, cz - r, r * 2, r * 2); c.clip();
      const g = c.createRadialGradient(cx, cz, 0, cx, cz, r * 1.3); g.addColorStop(0, '#ffffff'); g.addColorStop(0.25, tone); g.addColorStop(1, rgba(tone, 0.35)); c.fillStyle = g; c.fillRect(cx - r, cz - r, r * 2, r * 2);
      c.strokeStyle = 'rgba(7,5,13,0.92)'; c.lineWidth = 0.075 * m; for (let k = -6; k <= 6; k++) { c.beginPath(); c.moveTo(cx + k * 0.21 * m, cz - r); c.lineTo(cx + k * 0.21 * m, cz + r); c.stroke(); }
      c.lineWidth = 0.12 * m; for (const k of [-0.62, 0, 0.62]) { c.beginPath(); c.moveTo(cx - r, cz + k * r); c.lineTo(cx + r, cz + k * r); c.stroke(); }
      c.restore();
      c.strokeStyle = '#2a2140'; c.lineWidth = 0.1 * m; c.strokeRect(cx - r, cz - r, r * 2, r * 2);
      // a fan housing and a cable off to the duct
      c.fillStyle = '#16112a'; c.beginPath(); c.arc(cx + 1.62 * m, cz - 1.62 * m, 0.3 * m, 0, 7); c.fill(); c.strokeStyle = rgba(P.cyan, 0.5); c.lineWidth = 0.03 * m; c.beginPath(); c.arc(cx + 1.62 * m, cz - 1.62 * m, 0.2 * m, 0, 7); c.stroke();
      c.strokeStyle = '#05040a'; c.lineWidth = 0.05 * m; c.beginPath(); c.moveTo(cx - r, cz + r * 0.5); c.bezierCurveTo(cx - r - 0.3 * m, cz + r * 0.5, cx - 1.7 * m, cz + r, cx - 2 * m, cz + r * 1.2); c.stroke();
    });
    made.pit = e.toDataURL('image/png');
  }

  // ---- the pit's wall: panels, a hazard band under the rim, cable trays, rungs, the glow at its foot ----
  {
    const [w, h] = PIT_WALL.pixels, e = sheet(w, h, '#0c0916'), m = w / PIT.chunk;
    speckle(w, h, 2400, 'rgba(130,110,180,0.05)', 'rgba(0,0,0,0.3)', 5);
    c.strokeStyle = 'rgba(60,50,95,0.7)'; c.lineWidth = 3; for (let k = 0; k <= 4; k++) { c.beginPath(); c.moveTo(k * 2 * m, 0); c.lineTo(k * 2 * m, h); c.stroke(); }
    for (const y of [1.2, 3.4, 5.4]) { c.beginPath(); c.moveTo(0, y * m); c.lineTo(w, y * m); c.stroke(); }
    // the band under the rim
    c.save(); c.beginPath(); c.rect(0, 0.42 * m, w, 0.26 * m); c.clip(); c.fillStyle = '#d9a514'; c.fillRect(0, 0, w, m);
    c.fillStyle = '#0b0912'; for (let x = -m; x < w + m; x += 0.5 * m) { c.beginPath(); c.moveTo(x, 0.68 * m); c.lineTo(x + 0.25 * m, 0.68 * m); c.lineTo(x + 0.5 * m, 0.42 * m); c.lineTo(x + 0.25 * m, 0.42 * m); c.closePath(); c.fill(); }
    c.restore();
    // trays of cable
    for (const [y, tones] of [[1.75, ['#1d2c66', '#5a1d57', '#16161c']], [3.9, ['#15504f', '#16161c', '#5a1d57', '#1d2c66']]]) {
      c.fillStyle = '#211a35'; c.fillRect(0, y * m - 0.03 * m, w, 0.32 * m);
      tones.forEach((tone, n) => { c.fillStyle = tone; c.fillRect(0, y * m + n * 0.065 * m, w, 0.05 * m); });
      c.fillStyle = '#322850'; for (let x = 0.5 * m; x < w; x += m) c.fillRect(x - 0.04 * m, y * m - 0.08 * m, 0.08 * m, 0.42 * m);
    }
    // rungs down one panel, a lamp in a cage on the others
    c.fillStyle = '#4a4466'; for (let y = 0.9; y < 6.8; y += 0.32) c.fillRect(0.72 * m, y * m, 0.56 * m, 0.035 * m);
    c.fillRect(0.7 * m, 0.8 * m, 0.03 * m, 6.1 * m); c.fillRect(1.27 * m, 0.8 * m, 0.03 * m, 6.1 * m);
    [[3, P.magenta], [5, P.cyan], [7, P.violet]].forEach(([x, tone]) => { glowAt(x * m, 2.75 * m, 1.1 * m, tone, 0.4); c.fillStyle = '#ffffff'; c.fillRect(x * m - 0.09 * m, 2.7 * m, 0.18 * m, 0.1 * m); c.strokeStyle = '#322850'; c.lineWidth = 3; c.strokeRect(x * m - 0.13 * m, 2.64 * m, 0.26 * m, 0.22 * m); });
    label(NAME + ' · SUB LEVEL', 5 * m, 4.75 * m, 0.24 * m, 'rgba(190,170,240,0.4)', 6);
    const g = c.createLinearGradient(0, h, 0, h - 2.6 * m); g.addColorStop(0, rgba(P.magenta, 0.75)); g.addColorStop(0.4, rgba(P.violet, 0.3)); g.addColorStop(1, rgba(P.violet, 0)); c.fillStyle = g; c.fillRect(0, 0, w, h);
    made.pitWall = e.toDataURL('image/png');
  }

  // ---- the rim: tread plate, a hazard band along the tiles' side (the sheet's top), a seam at either end ----
  {
    const [w, h] = RIM_SHEET.pixels, e = sheet(w, h, '#23242c'), m = h;
    for (let y = 0.26 * m; y < h; y += 0.06 * m) for (let x = ((y / (0.06 * m)) % 2) * 0.05 * m; x < w; x += 0.1 * m) { c.fillStyle = 'rgba(150,156,176,0.22)'; c.fillRect(x, y, 0.045 * m, 0.012 * m); }
    speckle(w, h, 1500, 'rgba(255,255,255,0.04)', 'rgba(0,0,0,0.2)', 4);
    c.save(); c.beginPath(); c.rect(0, 0.05 * m, w, 0.13 * m); c.clip(); c.fillStyle = '#e0aa18'; c.fillRect(0, 0, w, m);
    c.fillStyle = '#0c0b10'; for (let x = -m; x < w + m; x += 0.25 * m) { c.beginPath(); c.moveTo(x, 0.18 * m); c.lineTo(x + 0.125 * m, 0.18 * m); c.lineTo(x + 0.25 * m, 0.05 * m); c.lineTo(x + 0.125 * m, 0.05 * m); c.closePath(); c.fill(); }
    c.restore();
    c.fillStyle = '#8b90a2'; c.fillRect(0, 0, w, 0.045 * m); c.fillStyle = '#0c0b10'; c.fillRect(0, 0, 3, h); c.fillRect(w - 3, 0, 3, h);
    c.fillStyle = '#6b7084'; for (const x of [0.2 * m, 2 * m, w - 0.2 * m]) for (const y of [0.3 * m, 0.9 * m]) { c.beginPath(); c.arc(x, y, 0.022 * m, 0, 7); c.fill(); }
    made.rim = e.toDataURL('image/png');
  }

  // ---- the neon signs: tubes on a black board, a line under the name ----
  SIGNS.filter(s => s.text).forEach(s => {
    const [w, h] = s.pixels, e = sheet(w, h, '#06040b'), tone = P[s.tone], second = P[s.second];
    c.strokeStyle = '#1c1630'; c.lineWidth = 6; c.strokeRect(3, 3, w - 6, h - 6);
    for (const [x, y] of [[18, 18], [w - 18, 18], [18, h - 18], [w - 18, h - 18]]) { c.fillStyle = '#2c2444'; c.beginPath(); c.arc(x, y, 6, 0, 7); c.fill(); }
    const spacing = h * 0.03, high = Math.min(h * 0.5, (w * 0.86) * (h * 0.5) / wide(s.text, h * 0.5, spacing));
    neon(s.text, w / 2, h * 0.46, high, tone, spacing);
    const long = Math.min(w * 0.43, wide(s.text, high, spacing) / 2);
    tubeLine([[w / 2 - long, h * 0.86], [w / 2 + long, h * 0.86]], second, h * 0.028);
    if (s.key === 'name') { tubeLine([[w * 0.035, h * 0.3], [w * 0.035, h * 0.72], [w * 0.06, h * 0.82]], second, h * 0.022); tubeLine([[w * 0.965, h * 0.3], [w * 0.965, h * 0.72], [w * 0.94, h * 0.82]], second, h * 0.022); }
    made['sign_' + s.key] = e.toDataURL('image/png');
  });

  // ---- the posters ----
  POSTERS.filter(p => p.head).forEach(p => {
    const [w, h] = POSTER.pixels, tones = [[P.magenta, P.cyan], [P.cyan, P.amber], [P.amber, P.magenta], [P.violet, P.cyan]][p.key % 4], e = sheet(w, h, P.night);
    const g = c.createLinearGradient(0, 0, w, h); g.addColorStop(0, rgba(tones[0], 0.5)); g.addColorStop(1, rgba(P.plum, 0.9)); c.fillStyle = g; c.fillRect(0, 0, w, h);
    // a floor of tiles running off to a horizon, some of them gone
    c.save(); c.translate(w / 2, h * 0.5);
    for (let j = 0; j < 7; j++) for (let i = -6; i < 6; i++) {
      const y0 = 30 + j * j * 6.2, y1 = 30 + (j + 1) * (j + 1) * 6.2, k0 = 0.22 + y0 / 300, k1 = 0.22 + y1 / 300;
      if ((i * 7 + j * 3 + p.key * 5) % 5 === 0) continue;
      c.fillStyle = (i + j) % 2 ? rgba(tones[1], 0.85) : rgba(tones[0], 0.85);
      c.beginPath(); c.moveTo(i * 90 * k0 + 3, y0 + 2); c.lineTo((i + 1) * 90 * k0 - 3, y0 + 2); c.lineTo((i + 1) * 90 * k1 - 3, y1 - 2); c.lineTo(i * 90 * k1 + 3, y1 - 2); c.closePath(); c.fill();
    }
    c.restore();
    // a mirror ball over it
    const bx = w / 2, by = h * 0.36, br = w * 0.2;
    c.save(); c.beginPath(); c.arc(bx, by, br, 0, 7); c.clip(); c.fillStyle = '#c9c4e6'; c.fillRect(bx - br, by - br, br * 2, br * 2);
    for (let j = -5; j <= 5; j++) for (let i = -5; i <= 5; i++) { c.fillStyle = (i * 3 + j * 5 + 40) % 4 === 0 ? '#ffffff' : (i + j + 20) % 2 ? '#8f88bc' : '#5d5690'; c.fillRect(bx + i * br / 5 + 1, by + j * br / 5 + 1, br / 5 - 2, br / 5 - 2); }
    c.restore(); c.strokeStyle = P.white; c.lineWidth = 3; c.beginPath(); c.moveTo(bx, 0); c.lineTo(bx, by - br); c.stroke();
    c.fillStyle = P.ink; c.fillRect(0, 0, w, h * 0.115); c.fillRect(0, h * 0.86, w, h * 0.14);
    const fit = (text, most, room) => Math.min(most, room * most / wide(text, most, 2));
    label(p.head, w / 2, h * 0.058, fit(p.head, h * 0.07, w * 0.86), P.white, 2); label(p.foot, w / 2, h * 0.9, fit(p.foot, h * 0.05, w * 0.8), tones[1], 2);
    label(NAME + ' · FLOOR 9', w / 2, h * 0.96, h * 0.022, 'rgba(246,241,255,0.7)', 3);
    c.strokeStyle = P.white; c.lineWidth = 6; c.strokeRect(3, 3, w - 6, h - 6);
    made['poster_' + p.key] = e.toDataURL('image/png');
  });
  return made;
}

const browser = await launch({ width: 800, height: 600 });
const page = await browser.newPage();
await page.setContent(`<style>@font-face { font-family: A; src: url(data:font/ttf;base64,${face}); } body { margin: 0; font-family: A; }</style>x`);
await page.evaluate(() => document.fonts.load('100px A'));
const made = await page.evaluate(paint, { P: PALETTE, NAME, SIGNS, POSTER, POSTERS, GLASS, PIT, PIT_FLOOR, PIT_WALL, RIM_SHEET });
await browser.close();
fs.mkdirSync(path.join(kit, 'textures'), { recursive: true });
const write = (file, data) => fs.writeFileSync(path.join(kit, file), Buffer.from(data.split(',')[1], 'base64'));
write(ART.glass, made.glass); write(ART.pit, made.pit); write(ART.pitWall, made.pitWall); write(ART.rim, made.rim);
const signs = SIGNS.filter(s => s.text), posters = POSTERS.filter(p => p.head);
for (const s of signs) write(ART.sign(s.key), made['sign_' + s.key]);
for (const p of posters) write(ART.poster(p.key), made['poster_' + p.key]);
fs.writeFileSync(path.join(kit, ART.stamp), JSON.stringify({ stamp: stamp() }));
console.log(`beat-art: ${4 + signs.length + posters.length} sheets, stamp ${stamp()}`);
