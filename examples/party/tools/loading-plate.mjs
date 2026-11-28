// node examples/party/tools/loading-plate.mjs
// The title's lettering, set in the game's own face by a headless browser: textures/loading.png, 2048x1536, twice the
// size it is drawn at 1080p. The loading screen (present.glsl) and the title (Code/Menu.gsx) both put its pieces
// together, so the title stands where the loading screen left it. Each piece carries its own printed shadow.
//   GOING on its tape   (8, 8)       760 x 280
//   D  O  W  N          (8 + 508 k, 300)   500 x 540 each
//   the lift's button   (8, 860)     300 x 300
//   0123456789          (8 + 120 k, 1180)  120 x 200 each, white
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from '../../../tools/web/browser.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const face = fs.readFileSync(path.join(root, 'fonts/Anton-Regular.ttf')).toString('base64');
const browser = await launch({ width: 2048, height: 1536 });
const page = await browser.newPage();
await page.setContent(`<style>@font-face { font-family: A; src: url(data:font/ttf;base64,${face}); } body { margin: 0; font-family: A; }</style><canvas id="c" width="2048" height="1536"></canvas>x`);
await page.evaluate(() => document.fonts.load('100px A'));
const made = await page.evaluate(() => {
  const INK = '#15102b', CREAM = '#fff4dc', PINK = '#e840c2', GOLD = '#ffc208';
  const c = document.getElementById('c').getContext('2d');
  c.font = '1000px A';
  const cap = c.measureText('H').actualBoundingBoxAscent / 1000;
  const set = size => { c.font = `${size / cap}px A`; };
  const widths = [];

  c.save();
  c.translate(8 + 380, 8 + 140); c.rotate(-5 * Math.PI / 180);
  const tape = (dx, dy, colour) => { c.fillStyle = colour; c.beginPath(); c.moveTo(-300 + dx, -78 + dy); c.lineTo(296 + dx, -84 + dy); c.lineTo(302 + dx, 80 + dy); c.lineTo(-294 + dx, 86 + dy); c.closePath(); c.fill(); };
  tape(14, 14, PINK); tape(0, 0, GOLD);
  set(112); c.fillStyle = INK; c.textAlign = 'center'; c.textBaseline = 'alphabetic';
  if ('letterSpacing' in c) c.letterSpacing = '10px';
  c.fillText('GOING', 5, 57);
  c.restore();

  if ('letterSpacing' in c) c.letterSpacing = '0px';
  set(480); c.textAlign = 'left';
  [...'DOWN'].forEach((letter, k) => {
    const m = c.measureText(letter), x = 8 + 508 * k + 10 + m.actualBoundingBoxLeft, y = 300 + 10 + 480;
    c.fillStyle = PINK; c.fillText(letter, x + 24, y + 24);
    c.fillStyle = CREAM; c.fillText(letter, x, y);
    widths.push(Math.ceil(m.actualBoundingBoxLeft + m.actualBoundingBoxRight));
  });

  const disc = (x, y, r, colour) => { c.fillStyle = colour; c.beginPath(); c.arc(x, y, r, 0, 7); c.fill(); };
  disc(8 + 142 + 14, 860 + 142 + 14, 132, PINK); disc(8 + 142, 860 + 142, 132, GOLD); disc(8 + 142, 860 + 142, 112, INK);
  c.fillStyle = GOLD; c.strokeStyle = GOLD; c.lineWidth = 22; c.lineJoin = 'round';
  c.beginPath(); c.moveTo(8 + 142 - 56, 860 + 106); c.lineTo(8 + 142 + 56, 860 + 106); c.lineTo(8 + 142, 860 + 192); c.closePath(); c.fill(); c.stroke();

  set(150); c.fillStyle = '#fff'; c.textAlign = 'center';
  [...'0123456789'].forEach((digit, k) => c.fillText(digit, 8 + 120 * k + 60, 1180 + 175));
  return { png: document.getElementById('c').toDataURL('image/png'), widths };
});
await browser.close();
fs.mkdirSync(path.join(root, 'textures'), { recursive: true });
fs.writeFileSync(path.join(root, 'textures/loading.png'), Buffer.from(made.png.split(',')[1], 'base64'));
console.log(`loading-plate: textures/loading.png, the letters of DOWN are ${made.widths.join(', ')} wide`);
