// node examples/party/tools/ui-kit.mjs
// The interface's shapes, drawn here as vector paths and set on one sheet by a headless browser:
//   textures/ui-kit.png   the sheet (white on nothing: every piece takes a tint)
//   Code/UiKit.gs         where each piece is on it, by name (an img's uv)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from '../../../tools/web/browser.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHEET = 1024, TALL = 1280, GAP = 8;
const turn = (x, y, deg) => { const a = deg * Math.PI / 180; return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)]; };
const points = list => list.map(p => p.map(v => +v.toFixed(2)).join(',')).join(' ');

function burst(size, spikes, inner) {
  const list = [];
  for (let k = 0; k < spikes * 2; k++) { const r = (k % 2 ? inner : 1) * size / 2, [x, y] = turn(0, -r, k * 180 / spikes); list.push([size / 2 + x, size / 2 + y]); }
  return `<polygon points="${points(list)}"/>`;
}

function mine() {
  let spikes = '';
  for (let k = 0; k < 8; k++) spikes += `<polygon points="64,3 51,36 77,36" stroke="#fff" stroke-width="5" stroke-linejoin="round" transform="rotate(${k * 45} 64 64)"/>`;
  return `${spikes}<circle cx="64" cy="64" r="36"/>`;
}

function wave() {
  const line = y => `<path d="M12 ${y} q13 -22 26 0 t26 0 t26 0 t26 0" fill="none" stroke="#fff" stroke-width="15" stroke-linecap="round"/>`;
  return line(38) + line(68) + line(98);
}

function halftone(size) {
  let dots = '';
  const step = 22;
  for (let row = 0; row * step * 0.5 < size + step; row++)
    for (let col = -1; col * step < size + step; col++) {
      const x = col * step + (row % 2 ? step / 2 : 0), y = row * step * 0.5, r = 10.5 * Math.pow(Math.max(1 - y / size, 0), 0.8);
      if (r > 0.6) dots += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(2)}"/>`;
    }
  return dots;
}

function scorch() {
  const list = [], dots = [[14, 30, 7], [112, 22, 6], [118, 96, 8], [20, 108, 5], [66, 8, 4]];
  for (let k = 0; k < 26; k++) { const r = k % 2 ? 30 + 9 * Math.sin(k * 2.3) : 50 + 12 * Math.sin(k * 1.7 + 1), [x, y] = turn(0, -r, k * 360 / 26); list.push([64 + x, 64 + y]); }
  return `<polygon points="${points(list)}" stroke="#fff" stroke-width="4" stroke-linejoin="round"/>` + dots.map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}"/>`).join('');
}

function stripes() {
  let bars = '';
  for (let k = -2; k < 9; k++) bars += `<polygon points="${k * 32},32 ${k * 32 + 16},32 ${k * 32 + 48},0 ${k * 32 + 32},0"/>`;
  return bars;
}

// a pinball flipper at rest: its pivot at the left, its tip hanging down to the right (turned upside down it is fired)
function flipper() {
  const pivot = [32, 56], tip = [103.3, 87.7], big = 19, small = 9;
  const along = [tip[0] - pivot[0], tip[1] - pivot[1]], far = Math.hypot(...along), n = [-along[1] / far, along[0] / far];
  const edge = (p, r, s) => [p[0] + n[0] * r * s, p[1] + n[1] * r * s];
  return `<circle cx="${pivot[0]}" cy="${pivot[1]}" r="${big}"/><circle cx="${tip[0]}" cy="${tip[1]}" r="${small}"/><polygon points="${points([edge(pivot, big, -1), edge(tip, small, -1), edge(tip, small, 1), edge(pivot, big, 1)])}"/>`;
}

// [name, width, height, the piece's SVG, drawn in white]
const PIECES = [
  ['Plate', 512, 96, `<polygon points="26,0 512,0 486,96 0,96"/>`],
  ['Tape', 512, 96, `<polygon points="0,9 507,0 512,88 4,96"/>`],
  ['Burst', 192, 192, burst(192, 14, 0.74)],
  ['Arrow', 128, 128, `<polygon points="18,30 110,30 64,104" stroke="#fff" stroke-width="18" stroke-linejoin="round"/>`],
  ['Pointer', 128, 128, `<polygon points="34,18 34,110 104,64" stroke="#fff" stroke-width="18" stroke-linejoin="round"/>`],
  ['Crown', 128, 128, `<polygon points="14,104 8,40 40,66 64,22 88,66 120,40 114,104" stroke="#fff" stroke-width="10" stroke-linejoin="round"/><circle cx="8" cy="34" r="8"/><circle cx="64" cy="16" r="9"/><circle cx="120" cy="34" r="8"/>`],
  ['Boost', 128, 128, `<polygon points="76,8 26,72 58,72 46,120 104,52 70,52" stroke="#fff" stroke-width="8" stroke-linejoin="round"/>`],
  ['Mine', 128, 128, mine()],
  ['Wave', 128, 128, wave()],
  ['Anchor', 128, 128, `<g fill="none" stroke="#fff" stroke-width="14" stroke-linecap="round" stroke-linejoin="round"><circle cx="64" cy="24" r="12"/><path d="M64 38 V112"/><path d="M40 56 H88"/><path d="M18 78 Q22 112 64 112 Q106 112 110 78"/></g><polygon points="18,62 4,88 32,88"/><polygon points="110,62 96,88 124,88"/>`],
  ['Magnet', 128, 128, `<g fill="none" stroke="#fff" stroke-width="30"><path d="M29 42 V70 A35 35 0 0 0 99 70 V42"/><path d="M29 10 V32"/><path d="M99 10 V32"/></g>`],
  ['Mark0', 128, 128, `<polygon points="20,28 108,28 64,104" stroke="#fff" stroke-linejoin="round" stroke-width="6"/>`],
  ['Mark1', 128, 128, `<circle cx="64" cy="64" r="42"/>`],
  ['Mark2', 128, 128, `<polygon points="64,18 110,64 64,110 18,64" stroke="#fff" stroke-linejoin="round" stroke-width="6"/>`],
  ['Mark3', 128, 128, `<rect x="26" y="26" width="76" height="76" stroke="#fff" stroke-linejoin="round" stroke-width="6"/>`],
  ['Rim0', 128, 128, `<polygon points="20,28 108,28 64,104" stroke="#fff" stroke-linejoin="round" stroke-width="24"/>`],
  ['Rim1', 128, 128, `<circle cx="64" cy="64" r="51"/>`],
  ['Rim2', 128, 128, `<polygon points="64,18 110,64 64,110 18,64" stroke="#fff" stroke-linejoin="round" stroke-width="24"/>`],
  ['Rim3', 128, 128, `<rect x="26" y="26" width="76" height="76" stroke="#fff" stroke-linejoin="round" stroke-width="24"/>`],
  ['Halftone', 384, 384, halftone(384)],
  ['Drop', 128, 128, `<polygon points="46,12 82,12 82,58 110,58 64,114 18,58 46,58" stroke="#fff" stroke-width="14" stroke-linejoin="round"/>`],
  ['Bomb', 128, 128, `<circle cx="56" cy="76" r="44"/><rect x="76" y="20" width="30" height="26" rx="5" transform="rotate(42 91 33)"/><path d="M100 22 Q106 6 122 10" fill="none" stroke="#fff" stroke-width="9" stroke-linecap="round"/>`],
  ['Flame', 128, 128, `<path d="M66 6 C74 34 108 50 108 84 C108 108 88 122 64 122 C40 122 20 108 20 84 C20 66 30 56 38 42 C42 54 48 60 56 60 C52 40 56 22 66 6 Z"/>`],
  ['Chevron', 128, 128, `<path d="M40 18 L90 64 L40 110" fill="none" stroke="#fff" stroke-width="30" stroke-linecap="round" stroke-linejoin="round"/>`],
  ['Boot', 128, 128, `<path d="M38 12 H80 V58 Q114 62 120 90 V114 H76 V102 H60 V114 H34 Z" stroke="#fff" stroke-width="10" stroke-linejoin="round"/>`],
  ['Scorch', 128, 128, scorch()],
  ['Spike', 192, 192, burst(192, 10, 0.51)],
  ['EyeShut', 128, 128, `<g fill="none" stroke="#fff" stroke-width="13" stroke-linecap="round"><path d="M14 50 Q64 100 114 50"/><path d="M34 80 L24 100"/><path d="M64 90 V112"/><path d="M94 80 L104 100"/></g>`],
  ['Stripes', 256, 32, stripes()],
  ['Flipper', 128, 112, flipper()],
  ['Drain', 128, 112, `<g fill="none" stroke="#fff" stroke-width="14" stroke-linecap="round" stroke-linejoin="round"><path d="M10 14 L40 58 V104"/><path d="M118 14 L88 58 V104"/></g><polygon points="58,8 70,8 70,62 80,62 64,84 48,62 58,62" stroke="#fff" stroke-width="6" stroke-linejoin="round"/>`],
  ['Shine', 128, 56, `<path d="M38 50 A26 26 0 0 1 56 36" fill="none" stroke="#fff" stroke-width="9" stroke-linecap="round"/>`],
  // the war room: the three kinds, what each fires, the barrage, a change that saved its seat, a lock's bracket
  ['Soldier', 128, 128, `<path d="M26 50 A38 38 0 0 1 102 50 L112 60 H16 Z"/><rect x="40" y="62" width="48" height="20" rx="8"/><path d="M22 126 V112 Q22 88 46 88 H82 Q106 88 106 112 V126 Z"/>`],
  ['Tank', 128, 128, `<rect x="6" y="84" width="116" height="36" rx="18"/><polygon points="18,80 28,62 104,62 114,80"/><path d="M40 58 V44 Q40 34 50 34 H80 Q90 34 90 44 V58 Z"/><rect x="88" y="38" width="38" height="11" rx="3"/>`],
  ['Plane', 128, 128, `<polygon points="64,4 74,32 76,52 124,86 124,98 76,88 73,106 92,118 92,126 64,120 36,126 36,118 55,106 52,88 4,98 4,86 52,52 54,32" stroke="#fff" stroke-width="4" stroke-linejoin="round"/>`],
  ['Airbomb', 128, 128, `<g transform="rotate(35 64 64)"><path d="M64 124 C40 104 38 70 46 48 H82 C90 70 88 104 64 124 Z"/><polygon points="50,42 78,42 90,8 64,20 38,8"/></g>`],
  ['Shell', 128, 128, `<g transform="rotate(40 64 64)"><path d="M42 74 V50 Q42 18 64 4 Q86 18 86 50 V74 Z"/><rect x="42" y="82" width="44" height="42" rx="4"/></g>`],
  ['Missile', 128, 128, `<g transform="rotate(45 64 64)"><path d="M52 104 V34 Q52 12 64 0 Q76 12 76 34 V104 Z"/><polygon points="52,44 30,70 52,66"/><polygon points="76,44 98,70 76,66"/><polygon points="52,88 34,118 52,110"/><polygon points="76,88 94,118 76,110"/><polygon points="56,110 72,110 64,128"/></g>`],
  ['Rocket', 128, 128, `<g transform="rotate(45 64 64)"><polygon points="64,0 86,30 64,60 42,30" stroke="#fff" stroke-width="6" stroke-linejoin="round"/><rect x="56" y="58" width="16" height="52" rx="3"/><polygon points="56,96 40,126 88,126 72,96"/></g>`],
  ['Barrage', 128, 128, [[24, 6], [64, 34], [104, 14]].map(([x, y]) => `<path d="M${x - 14} ${y} H${x + 14} V${y + 46} L${x} ${y + 78} L${x - 14} ${y + 46} Z"/>`).join('')],
  ['Shield', 128, 128, `<path d="M64 6 L114 24 V62 Q114 102 64 124 Q14 102 14 62 V24 Z" stroke="#fff" stroke-width="4" stroke-linejoin="round"/>`],
  ['Bracket', 64, 128, `<path d="M52 12 H14 V116 H52" fill="none" stroke="#fff" stroke-width="18" stroke-linecap="square" stroke-linejoin="miter"/>`],
];

// rows from the top left; a piece shorter than its row leaves a pocket under it that later pieces fill first
let x = GAP, y = GAP, tall = 0;
const pockets = [];
const placed = PIECES.map(([name, w, h, svg]) => {
  const pocket = pockets.find(p => p.w >= w && p.h >= h);
  if (pocket) { const at = { name, x: pocket.x, y: pocket.y, w, h, svg }; pocket.y += h + GAP; pocket.h -= h + GAP; return at; }
  if (x + w + GAP > SHEET) { x = GAP; y += tall + GAP; tall = 0; }
  const at = { name, x, y, w, h, svg };
  if (h + GAP < tall) pockets.push({ x, y: y + h + GAP, w, h: tall - h - GAP });
  x += w + GAP; tall = Math.max(tall, h);
  return at;
});
if (y + tall + GAP > TALL) throw new Error('the sheet is full');

const html = `<style>html, body { margin: 0; background: transparent; }</style><svg xmlns="http://www.w3.org/2000/svg" width="${SHEET}" height="${TALL}" fill="#fff">${
  placed.map(p => `<svg x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" viewBox="0 0 ${p.w} ${p.h}">${p.svg}</svg>`).join('')}</svg>`;
const browser = await launch({ width: SHEET, height: TALL });
const page = await browser.newPage();
await page.setContent(html);
fs.mkdirSync(path.join(root, 'textures'), { recursive: true });
await page.screenshot({ path: path.join(root, 'textures/ui-kit.png'), omitBackground: true, clip: { x: 0, y: 0, width: SHEET, height: TALL } });
await browser.close();

const f = (v, of = SHEET) => (v / of).toFixed(5) + 'f';
fs.writeFileSync(path.join(root, 'Code/UiKit.gs'), `// Generated by tools/ui-kit.mjs. Do not edit.

/// <summary>
/// The interface's shapes on one sheet (textures/ui-kit.png): At( piece ) is a piece's part of it, for an img's uv.
/// Every piece is white and takes a tint. ${placed.map(p => `${p.name} ${p.w} x ${p.h}`).join(', ')}.
/// </summary>
public static class UiKit
{
	public const int ${placed.map((p, k) => `${p.name} = ${k}`).join(', ')};
	static readonly float[] Uv = { ${placed.map(p => [f(p.x + 0.5), f(p.y + 0.5, TALL), f(p.x + p.w - 0.5), f(p.y + p.h - 0.5, TALL)].join(', ')).join(',  ')} };
	public static Vector4 At( int piece ) => new Vector4( Uv[piece * 4], Uv[piece * 4 + 1], Uv[piece * 4 + 2], Uv[piece * 4 + 3] );
}
`);
console.log(`ui-kit: textures/ui-kit.png, ${placed.length} pieces`);
