// node examples/party/tools/lava-art.mjs
// The foundry's painted sheets, drawn by a headless browser in the game's own face, every one square:
//   models/kit/textures/lava_hazard.png       hazard stripes, yellow and black, worn (it tiles)
//   models/kit/textures/lava_plate.png        steel tread plate, two metres of it (it tiles)
//   models/kit/textures/lava_wall.png         the walls' sooted steel panels, four metres of them (it tiles)
//   models/kit/textures/lava_sign_<key>.png   the signs (tools/lava-layout.mjs: SIGNS), drawn squeezed onto a square
// Run it again when tools/lava-layout.mjs changes what they are drawn from: the build says so.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from '../../../tools/web/browser.mjs';
import { PALETTE, SIGNS, SHEET, ART, stamp } from './lava-layout.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), kit = path.join(root, 'models/kit');
const face = fs.readFileSync(path.join(root, 'fonts/Anton-Regular.ttf')).toString('base64');

function paint(d) {
  const { P, SIGNS, S } = d;
  let seed = 121212;
  const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  let c;
  const sheet = fill => { const e = document.createElement('canvas'); e.width = S; e.height = S; c = e.getContext('2d'); c.fillStyle = fill; c.fillRect(0, 0, S, S); return e; };
  const cap = (() => { const m = document.createElement('canvas').getContext('2d'); m.font = '1000px A'; return m.measureText('H').actualBoundingBoxAscent / 1000; })();
  const font = (high, spacing = 0) => { c.font = `${high / cap}px A`; c.textAlign = 'center'; c.textBaseline = 'alphabetic'; if ('letterSpacing' in c) c.letterSpacing = spacing + 'px'; };
  const wide = (text, high, spacing = 0) => { font(high, spacing); return c.measureText(text).width; };
  const label = (text, x, y, high, fill, spacing = 0) => { font(high, spacing); c.fillStyle = fill; c.fillText(text, x, y + high / 2); };
  const fit = (text, most, room, spacing = 0) => Math.min(most, room * most / wide(text, most, spacing));
  const speckle = (count, light, dark, most = 3) => { for (let n = 0; n < count; n++) { c.fillStyle = rnd() < 0.5 ? light : dark; c.fillRect(rnd() * S, rnd() * S, 1 + rnd() * most, 1 + rnd() * most); } };
  const made = {};

  // ---- hazard stripes: four yellow and four black across the sheet, slanted, scuffed ----
  {
    const e = sheet(P.hazard), step = S / 4;
    c.fillStyle = P.black;
    for (let k = -4; k < 8; k++) { c.beginPath(); c.moveTo(k * step, S); c.lineTo(k * step + step / 2, S); c.lineTo(k * step + step / 2 + S, 0); c.lineTo(k * step + S, 0); c.closePath(); c.fill(); }
    speckle(2600, 'rgba(255,240,190,0.10)', 'rgba(20,14,8,0.22)', 6);
    made.hazard = e.toDataURL('image/png');
  }

  // ---- tread plate: dark steel, raised lozenges in a herringbone, plates' seams at the sheet's edges ----
  {
    const e = sheet(P.plate), step = S / 16;
    speckle(5000, 'rgba(160,150,140,0.06)', 'rgba(0,0,0,0.2)', 4);
    for (let j = 0; j < 16; j++) for (let i = 0; i < 16; i++) {
      c.save(); c.translate((i + 0.5) * step, (j + 0.5) * step); c.rotate((i + j) % 2 ? Math.PI / 4 : -Math.PI / 4);
      c.fillStyle = 'rgba(0,0,0,0.35)'; c.fillRect(-step * 0.32 + 2, -step * 0.09 + 3, step * 0.64, step * 0.18);
      c.fillStyle = '#5a534c'; c.fillRect(-step * 0.32, -step * 0.09, step * 0.64, step * 0.18);
      c.fillStyle = 'rgba(255,230,200,0.16)'; c.fillRect(-step * 0.32, -step * 0.09, step * 0.64, step * 0.05);
      c.restore();
    }
    c.strokeStyle = 'rgba(8,6,5,0.8)'; c.lineWidth = 8; c.strokeRect(0, 0, S, S);
    c.fillStyle = '#211d1a'; for (const [x, y] of [[26, 26], [S - 26, 26], [26, S - 26], [S - 26, S - 26]]) { c.beginPath(); c.arc(x, y, 9, 0, 7); c.fill(); }
    made.plate = e.toDataURL('image/png');
  }

  // ---- the walls: riveted panels two by two, soot running down them, a rust line at each seam ----
  {
    const e = sheet(P.iron), half = S / 2;
    speckle(7000, 'rgba(120,100,90,0.07)', 'rgba(0,0,0,0.25)', 5);
    for (let n = 0; n < 60; n++) { const x = rnd() * S, y = rnd() * S * 0.7, long = 80 + rnd() * 260, g = c.createLinearGradient(0, y, 0, y + long); g.addColorStop(0, 'rgba(5,4,3,0.4)'); g.addColorStop(1, 'rgba(5,4,3,0)'); c.fillStyle = g; c.fillRect(x, y, 6 + rnd() * 22, long); }
    for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
      c.strokeStyle = 'rgba(6,5,4,0.85)'; c.lineWidth = 6; c.strokeRect(i * half + 3, j * half + 3, half - 6, half - 6);
      c.strokeStyle = 'rgba(150,70,30,0.25)'; c.lineWidth = 3; c.strokeRect(i * half + 9, j * half + 9, half - 18, half - 18);
      c.fillStyle = '#4b443e';
      for (let k = 0; k < 8; k++) for (const [x, y] of [[i * half + 26 + k * (half - 52) / 7, j * half + 24], [i * half + 26 + k * (half - 52) / 7, (j + 1) * half - 24], [i * half + 24, j * half + 26 + k * (half - 52) / 7], [(i + 1) * half - 24, j * half + 26 + k * (half - 52) / 7]]) { c.beginPath(); c.arc(x, y, 5, 0, 7); c.fill(); }
    }
    made.wall = e.toDataURL('image/png');
  }

  // ---- the signs: drawn as wide as they hang, squeezed onto the square ----
  SIGNS.forEach(s => {
    const e = sheet(P.black), w = S * Math.max(1, s.wide / s.high), h = S * Math.max(1, s.high / s.wide);
    c.save(); c.scale(S / w, S / h);
    const danger = s.kind === 'danger', count = s.kind === 'count', name = s.kind === 'name';
    c.fillStyle = name ? P.soot : danger ? P.hazard : P.cream; c.fillRect(0, 0, w, h);
    if (name) {
      const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#2a1208'); g.addColorStop(1, '#0b0907'); c.fillStyle = g; c.fillRect(0, 0, w, h);
      // a pour of metal under the name
      const pour = c.createLinearGradient(0, h * 0.62, 0, h * 0.74); pour.addColorStop(0, P.molten); pour.addColorStop(1, P.ember); c.fillStyle = pour; c.fillRect(w * 0.08, h * 0.63, w * 0.84, h * 0.07);
      for (let k = 0; k < 7; k++) { const x = w * (0.12 + 0.12 * k + 0.03 * rnd()), long = h * (0.05 + 0.1 * rnd()); c.beginPath(); c.moveTo(x - 14, h * 0.7); c.lineTo(x + 14, h * 0.7); c.lineTo(x + 5, h * 0.7 + long); c.arc(x, h * 0.7 + long, 9, 0, Math.PI); c.closePath(); c.fill(); }
      label(s.head, w / 2, h * 0.34, fit(s.head, h * 0.36, w * 0.84, 6), P.molten, 6);
      label(s.foot, w / 2, h * 0.9, fit(s.foot, h * 0.06, w * 0.84, 3), P.cream, 3);
      c.strokeStyle = P.ember; c.lineWidth = 10; c.strokeRect(14, 14, w - 28, h - 28);
    } else if (count) {
      c.fillStyle = P.red; c.fillRect(0, 0, w, h * 0.2); label('SAFETY FIRST', w / 2, h * 0.1, fit('SAFETY FIRST', h * 0.1, w * 0.8, 3), P.white, 3);
      c.fillStyle = P.black; c.fillRect(w * 0.3, h * 0.26, w * 0.4, h * 0.4); label(s.head, w / 2, h * 0.46, h * 0.3, P.ember);
      label(s.foot, w / 2, h * 0.8, fit(s.foot, h * 0.09, w * 0.86, 2), P.black, 2);
      c.strokeStyle = P.black; c.lineWidth = 12; c.strokeRect(6, 6, w - 12, h - 12);
    } else {
      const band = h * 0.14;
      c.save(); c.beginPath(); c.rect(0, 0, w, band); c.rect(0, h - band, w, band); c.clip();
      c.fillStyle = danger ? P.black : P.hazard; c.fillRect(0, 0, w, h); c.fillStyle = danger ? P.hazard : P.black;
      for (let x = -h; x < w + h; x += band * 1.6) { c.beginPath(); c.moveTo(x, h); c.lineTo(x + band * 0.8, h); c.lineTo(x + band * 0.8 + h, 0); c.lineTo(x + h, 0); c.closePath(); c.fill(); }
      c.restore();
      label(s.head, w / 2, h * 0.42, fit(s.head, h * 0.34, w * 0.86, 4), danger ? P.black : P.red, 4);
      label(s.foot, w / 2, h * 0.72, fit(s.foot, h * 0.12, w * 0.86, 3), P.black, 3);
    }
    c.restore();
    speckle(1500, 'rgba(255,240,200,0.05)', 'rgba(10,8,6,0.16)', 5);
    made['sign_' + s.key] = e.toDataURL('image/png');
  });
  return made;
}

const browser = await launch({ width: 800, height: 600 });
const page = await browser.newPage();
await page.setContent(`<style>@font-face { font-family: A; src: url(data:font/ttf;base64,${face}); } body { margin: 0; font-family: A; }</style>x`);
await page.evaluate(() => document.fonts.load('100px A'));
const made = await page.evaluate(paint, { P: PALETTE, SIGNS, S: SHEET });
await browser.close();
fs.mkdirSync(path.join(kit, 'textures'), { recursive: true });
const write = (file, data) => fs.writeFileSync(path.join(kit, file), Buffer.from(data.split(',')[1], 'base64'));
write(ART.hazard, made.hazard); write(ART.plate, made.plate); write(ART.wall, made.wall);
for (const s of SIGNS) write(ART.sign(s.key), made['sign_' + s.key]);
fs.writeFileSync(path.join(kit, ART.stamp), JSON.stringify({ stamp: stamp() }));
console.log(`lava-art: ${3 + SIGNS.length} sheets, stamp ${stamp()}`);
