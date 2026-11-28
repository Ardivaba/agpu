// node examples/party/tools/soccer-art.mjs
// The pitch's painted sheets, drawn from the pitch's own numbers by a headless browser in the game's own face:
//   models/kit/textures/soccer_turf.png     the pitch seen from above (-z up), GROUND.reach either way: the mown rings, the eight-sided touchline, the centre circle, a box before each goal, the track round it
//   models/kit/textures/soccer_boards.png   the sponsors' boards, a side's strip every BOARD.row metres down the sheet
//   models/kit/textures/soccer_score.png    the scoreboard's face
// Run it again when tools/soccer-layout.mjs moves anything: the build says so.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from '../../../tools/web/browser.mjs';
import { APOTHEM, SIDE, PALETTE, GROUND, MOW, LINE, CIRCLE, BOX, BOARD, SPONSORS, SCORE, ART, stamp } from './soccer-layout.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), kit = path.join(root, 'models/kit');
const face = fs.readFileSync(path.join(root, 'fonts/Anton-Regular.ttf')).toString('base64');

function paint(d) {
  const { P, APOTHEM, SIDE, GROUND, MOW, LINE, CIRCLE, BOX, BOARD, SPONSORS, SCORE } = d;
  let seed = 90417;
  const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const canvas = (w, h) => { const e = document.createElement('canvas'); e.width = w; e.height = h; return e; };
  let c;
  const cap = (() => { const m = canvas(8, 8).getContext('2d'); m.font = '1000px A'; return m.measureText('H').actualBoundingBoxAscent / 1000; })();
  /** Text `high` tall about (x, z), never wider than o.fit. */
  const label = (text, x, z, high, o = {}) => {
    c.save(); c.translate(x, z); c.font = '100px A';
    const k = high / (100 * cap), wide = c.measureText(text).width * k, squeeze = o.fit && wide > o.fit ? o.fit / wide : 1;
    c.scale(k * squeeze, k); c.textAlign = 'center'; c.textBaseline = 'alphabetic'; c.fillStyle = o.fill || P.ink; c.fillText(text, 0, 50 * cap);
    c.restore();
  };
  /** The eight sides at an apothem. */
  const eight = a => { const r = a / Math.cos(Math.PI / 8); c.beginPath(); for (let n = 0; n < 8; n++) { const t = Math.PI / 8 + n * Math.PI / 4; c[n ? 'lineTo' : 'moveTo'](Math.sin(t) * r, Math.cos(t) * r); } c.closePath(); };
  const made = {};

  // ---- the turf ----
  {
    const S = GROUND.pixels, R = GROUND.reach, e = canvas(S, S);
    c = e.getContext('2d'); c.setTransform(S / (2 * R), 0, 0, S / (2 * R), S / 2, S / 2);
    c.fillStyle = P.track; c.fillRect(-R, -R, 2 * R, 2 * R);
    for (let n = 0; n < 26000; n++) { c.fillStyle = rnd() < 0.5 ? 'rgba(0,0,0,0.07)' : 'rgba(255,220,190,0.06)'; c.fillRect((rnd() * 2 - 1) * R, (rnd() * 2 - 1) * R, 0.05 + rnd() * 0.08, 0.05 + rnd() * 0.08); }
    for (const a of [APOTHEM + 1.1, APOTHEM + 2.1]) { eight(a); c.strokeStyle = P.lane; c.globalAlpha = 0.55; c.lineWidth = 0.06; c.stroke(); c.globalAlpha = 1; }
    for (let n = 0, a = APOTHEM; a > 0; n++, a -= MOW) { eight(a); c.fillStyle = n % 2 ? P.mown : P.turf; c.fill(); }
    c.save(); eight(APOTHEM); c.clip();
    for (let n = 0; n < 60000; n++) { c.fillStyle = rnd() < 0.5 ? 'rgba(0,30,0,0.08)' : 'rgba(220,255,160,0.07)'; c.fillRect((rnd() * 2 - 1) * APOTHEM * 1.1, (rnd() * 2 - 1) * APOTHEM * 1.1, 0.03 + rnd() * 0.05, 0.06 + rnd() * 0.12); }
    c.restore();
    c.strokeStyle = P.line; c.lineWidth = LINE; c.lineJoin = 'miter';
    eight(APOTHEM - LINE / 2); c.stroke();
    c.beginPath(); c.arc(0, 0, CIRCLE, 0, 7); c.stroke();
    c.beginPath(); c.arc(0, 0, 0.2, 0, 7); c.fillStyle = P.line; c.fill();
    for (let n = 0; n < 8; n++) {
      c.save(); c.rotate(-n * Math.PI / 4); c.translate(0, APOTHEM - LINE / 2);
      c.strokeRect(-BOX.wide, -BOX.deep, BOX.wide * 2, BOX.deep);
      c.beginPath(); c.arc(0, -BOX.deep, 1.2, Math.PI, 2 * Math.PI); c.stroke();
      c.restore();
    }
    made.turf = e.toDataURL('image/png');
  }

  // ---- the boards: a strip a side ----
  {
    const S = BOARD.pixels, per = S / BOARD.long, e = canvas(S, S), long = SIDE * 2;
    c = e.getContext('2d'); c.setTransform(per, 0, 0, per, 0, 0);
    c.fillStyle = '#101216'; c.fillRect(0, 0, BOARD.long, BOARD.long);
    SPONSORS.forEach((s, n) => {
      const top = n * BOARD.row, mid = top + BOARD.high / 2;
      c.fillStyle = s.ground; c.fillRect(0, top, BOARD.long, BOARD.high);
      c.fillStyle = s.ink; c.fillRect(0, top + 0.05, BOARD.long, 0.03); c.fillRect(0, top + BOARD.high - 0.08, BOARD.long, 0.03);
      label(s.words[0], 1.08, mid, 0.4, { fill: s.ink, fit: 1.8 }); label(s.words[1], long / 2, mid, 0.44, { fill: s.ink, fit: 4.2 }); label(s.words[2], long - 1.08, mid, 0.4, { fill: s.ink, fit: 1.8 });
    });
    made.boards = e.toDataURL('image/png');
  }

  // ---- the scoreboard ----
  {
    const [W, H] = SCORE.pixels, e = canvas(W, H);
    c = e.getContext('2d'); c.setTransform(W / SCORE.wide, 0, 0, H / SCORE.high, 0, 0);
    c.fillStyle = '#07090d'; c.fillRect(0, 0, SCORE.wide, SCORE.high);
    c.fillStyle = '#ffc208'; c.fillRect(0, 0, SCORE.wide, 0.12); c.fillRect(0, SCORE.high - 0.12, SCORE.wide, 0.12);
    label('THE PITCH', SCORE.wide / 2, 0.75, 0.62, { fill: '#ffc208' });
    label('HOME', 1.7, 1.55, 0.36, { fill: P.cream }); label('AWAY', SCORE.wide - 1.7, 1.55, 0.36, { fill: P.cream });
    label('8', 1.7, 2.65, 1.3, { fill: '#ff5a3c' }); label('8', SCORE.wide - 1.7, 2.65, 1.3, { fill: '#33e6db' }); label('90:00', SCORE.wide / 2, 2.5, 0.9, { fill: P.cream });
    label('EIGHT GOALS  ·  TWO BALLS', SCORE.wide / 2, 3.5, 0.3, { fill: '#9aa3b5' });
    made.score = e.toDataURL('image/png');
  }
  return made;
}

const browser = await launch({ width: 800, height: 600 });
const page = await browser.newPage();
await page.setContent(`<style>@font-face { font-family: A; src: url(data:font/ttf;base64,${face}); } body { margin: 0; font-family: A; }</style>x`);
await page.evaluate(() => document.fonts.load('100px A'));
const made = await page.evaluate(paint, { P: PALETTE, APOTHEM, SIDE, GROUND, MOW, LINE, CIRCLE, BOX, BOARD, SPONSORS, SCORE });
await browser.close();
fs.mkdirSync(path.join(kit, 'textures'), { recursive: true });
for (const key of ['turf', 'boards', 'score']) fs.writeFileSync(path.join(kit, ART[key]), Buffer.from(made[key].split(',')[1], 'base64'));
fs.writeFileSync(path.join(kit, ART.stamp), JSON.stringify({ stamp: stamp() }));
console.log(`soccer-art: three sheets, stamp ${stamp()}`);
