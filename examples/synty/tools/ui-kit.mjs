// ui-kit.mjs — the interface's sprites: chosen pieces of Synty's INTERFACE Modern Menus pack (read where it was
// unpacked), each made the size it is drawn at and all of them packed onto one sheet:
//   textures/ui-kit.png   the sheet
//   Code/SyntyKit.gs      where each piece is on it, by name (an img's uv)
//   node examples/synty/tools/ui-kit.mjs [--pack <the pack's folder>]
// The pieces are pale and glossy and take a tint (the stylesheets give them their colours). The sheet and the table
// are committed: the pack is only needed to make them again, and with no pack there this does nothing.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const option = (name, otherwise) => { const i = process.argv.indexOf(name); return i < 0 ? otherwise : process.argv[i + 1]; };
const PACK = option('--pack', process.env.UI_PACK_DIR || 'C:/Users/Shadow/Downloads/INTERFACE_Modern_Menus_SourceFiles_v1');
const SHEET = 1024, GAP = 4;

// [name, the pack's file (under Sprites/), width, height on the sheet]
const PIECES = [
  ['Capsule', 'ModernMenus/SPR_ModernMenus_Bar_Capsule_01.png', 512, 128],
  ['Bar', 'ModernMenus/SPR_ModernMenus_Button_08.png', 512, 128],
  ['Banner', 'ModernMenus/SPR_ModernMenus_Banner_01.png', 512, 256],
  ['Brush', 'General/SPR_ModernMenus_Menu_Bar_Medium_01.png', 512, 128],
  ['Chip', 'ModernMenus/SPR_ModernMenus_Button_17_Background.png', 192, 192],
  ['Ring', 'ModernMenus/SPR_ModernMenus_Button_17.png', 192, 192],
  ['Badge', 'ModernMenus/SPR_ModernMenus_Box_Medium_04_Dark_Front.png', 192, 192],
  ['Box', 'ModernMenus/SPR_ModernMenus_Box_Medium_03_Front.png', 192, 192],
  ['Bracket', 'ModernMenus/SPR_ModernMenus_Box_Selected_01_Front.png', 192, 192],
  ['Coin', 'Icons_ModernMenus/SPR_ModernMenus_Icon_Currency_Coin_01_Ortho.png', 128, 128],
  ['Notes', 'Icons_ModernMenus/SPR_ModernMenus_Icon_Currency_Notes_01_Ortho.png', 128, 128],
  ['Back', 'Icons_ModernMenus/SPR_ModernMenus_Icon_Arrow_Back_01_Ortho.png', 128, 128],
  ['Plus', 'Icons_ModernMenus/SPR_ModernMenus_Icon_Plus_01_Ortho.png', 128, 128],
  ['Confirm', 'Icons_ModernMenus/SPR_ModernMenus_Icon_Confirm_01_Ortho.png', 128, 128],
  ['Cancel', 'Icons_ModernMenus/SPR_ModernMenus_Icon_Cancel_02_Ortho.png', 128, 128],
  ['Glow', 'FX/SPR_ModernMenus_FX_Glow_01.png', 128, 128],
  ['GlowWide', 'FX/SPR_ModernMenus_FX_Glow_Horizontal_01.png', 256, 256],
  ['Dial', 'General/SPR_ModernMenus_Menu_Ring_Loading_01.png', 128, 128],
  ['Crosshair', 'Cursors/SPR_ModernMenus_Cursor_Crosshair_01.png', 64, 64],
];

if (!fs.existsSync(path.join(PACK, 'Sprites'))) { console.log(`ui-kit: no pack at ${PACK}: the sheet is kept as it is`); process.exit(0); }

function decode(file) {
  const buf = fs.readFileSync(file);
  let pos = 8, w = 0, h = 0, depth = 0, kind = 0, palette = null, clear = null;
  const data = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos), type = buf.toString('ascii', pos + 4, pos + 8), chunk = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') { w = chunk.readUInt32BE(0); h = chunk.readUInt32BE(4); depth = chunk[8]; kind = chunk[9]; if (chunk[12]) throw new Error('interlaced: ' + file); }
    else if (type === 'PLTE') palette = chunk; else if (type === 'tRNS') clear = chunk; else if (type === 'IDAT') data.push(chunk);
    pos += 12 + len;
  }
  if (depth !== 8 && depth !== 16) throw new Error(`${depth} bits a channel: ${file}`);
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[kind], wide = depth / 8, bpp = channels * wide, stride = w * bpp;
  const raw = zlib.inflateSync(Buffer.concat(data)), px = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    const filter = raw[y * (stride + 1)], row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)), out = px.subarray(y * stride, (y + 1) * stride), up = y ? px.subarray((y - 1) * stride, y * stride) : null;
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? out[i - bpp] : 0, b = up ? up[i] : 0, c = up && i >= bpp ? up[i - bpp] : 0;
      let add = 0;
      if (filter === 1) add = a; else if (filter === 2) add = b; else if (filter === 3) add = (a + b) >> 1;
      else if (filter === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      out[i] = (row[i] + add) & 255;
    }
  }
  const rgba = new Float32Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const at = k => px[(i * channels + k) * wide];
    if (kind === 3) { const p = px[i]; rgba.set([palette[p * 3], palette[p * 3 + 1], palette[p * 3 + 2], clear && p < clear.length ? clear[p] : 255], i * 4); }
    else if (kind === 0 || kind === 4) rgba.set([at(0), at(0), at(0), kind === 4 ? at(1) : 255], i * 4);
    else rgba.set([at(0), at(1), at(2), kind === 6 ? at(3) : 255], i * 4);
  }
  return { w, h, rgba };
}
function encode(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) for (let i = 0; i < w * 4; i++) raw[y * (w * 4 + 1) + 1 + i] = rgba[y * w * 4 + i];
  const chunk = (type, data) => { const out = Buffer.alloc(12 + data.length); out.writeUInt32BE(data.length, 0); out.write(type, 4, 'ascii'); data.copy(out, 8); out.writeUInt32BE(zlib.crc32(out.subarray(4, 8 + data.length)), 8 + data.length); return out; };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
/** A picture made smaller: each new pixel what lies under it, colour weighed by how solid it is (no dark fringe). */
function shrunk(image, w, h) {
  const out = new Uint8Array(w * h * 4), sx = image.w / w, sy = image.h / h;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let r = 0, g = 0, b = 0, a = 0, n = 0;
    for (let v = Math.floor(y * sy); v < Math.max(Math.floor(y * sy) + 1, Math.ceil((y + 1) * sy)); v++) for (let u = Math.floor(x * sx); u < Math.max(Math.floor(x * sx) + 1, Math.ceil((x + 1) * sx)); u++) {
      const i = (Math.min(v, image.h - 1) * image.w + Math.min(u, image.w - 1)) * 4, solid = image.rgba[i + 3];
      r += image.rgba[i] * solid; g += image.rgba[i + 1] * solid; b += image.rgba[i + 2] * solid; a += solid; n++;
    }
    out.set(a > 0 ? [r / a, g / a, b / a, a / n] : [255, 255, 255, 0], (y * w + x) * 4);
  }
  return out;
}

// the tallest first, on shelves
const sheet = new Uint8Array(SHEET * SHEET * 4), placed = [];
for (let i = 0; i < SHEET * SHEET; i++) sheet.set([255, 255, 255, 0], i * 4);
let x = GAP, y = GAP, shelf = 0;
for (const [name, file, w, h] of [...PIECES].sort((a, b) => b[3] - a[3] || b[2] - a[2])) {
  const from = path.join(PACK, 'Sprites', file);
  if (!fs.existsSync(from)) throw new Error('ui-kit: the pack has no ' + file);
  if (x + w + GAP > SHEET) { x = GAP; y += shelf + GAP; shelf = 0; }
  if (y + h + GAP > SHEET) throw new Error('ui-kit: the sheet is full');
  const small = shrunk(decode(from), w, h);
  for (let v = 0; v < h; v++) sheet.set(small.subarray(v * w * 4, (v + 1) * w * 4), ((y + v) * SHEET + x) * 4);
  placed.push({ name, x, y, w, h });
  x += w + GAP; shelf = Math.max(shelf, h);
}
fs.mkdirSync(path.join(ROOT, 'textures'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'textures', 'ui-kit.png'), encode(SHEET, SHEET, sheet));

const order = PIECES.map(p => placed.find(q => q.name === p[0])), f = v => (v / SHEET).toFixed(5) + 'f';
fs.writeFileSync(path.join(ROOT, 'Code', 'SyntyKit.gs'), `// Generated by tools/ui-kit.mjs. Do not edit.

/// <summary>
/// The interface's sprites (Synty's INTERFACE Modern Menus), on one sheet (textures/ui-kit.png): At( piece ) is a
/// piece's part of it, for an img's uv. The pieces are pale and take a tint. ${order.map(p => `${p.name} ${p.w} x ${p.h}`).join(', ')}.
/// </summary>
public static class SyntyKit
{
	public const int ${order.map((p, k) => `${p.name} = ${k}`).join(', ')};
	static readonly float[] Uv = { ${order.map(p => [p.x, p.y, p.x + p.w, p.y + p.h].map(f).join(', ')).join(',  ')} };
	public static Vector4 At( int piece ) => new Vector4( Uv[piece * 4], Uv[piece * 4 + 1], Uv[piece * 4 + 2], Uv[piece * 4 + 3] );
}
`);
console.log(`ui-kit: ${placed.length} pieces on a ${SHEET} x ${SHEET} sheet, ${y + shelf} rows used`);
