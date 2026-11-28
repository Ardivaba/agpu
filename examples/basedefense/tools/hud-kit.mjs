// hud-kit.mjs — the interface's sprites: chosen pieces of Synty's INTERFACE Military Combat HUD (the Unity package,
// unpacked: a folder a file, each with its 'pathname' and its 'asset'), each made the size it is drawn at and all of
// them packed onto one sheet:
//   textures/hud-kit.png   the sheet
//   Code/HudKit.gs         where each piece is on it, by name (an img's uv)
//   node examples/basedefense/tools/hud-kit.mjs [--pack D:/Survival/_hud_unity]
// The sheet and the table are committed: the pack is only needed to make them again.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const option = (name, otherwise) => { const i = process.argv.indexOf(name); return i < 0 ? otherwise : process.argv[i + 1]; };
const PACK = option('--pack', process.env.HUD_PACK_DIR || 'D:/Survival/_hud_unity');
const SHEET = 2048, GAP = 4;

// [name, the pack's file (under Assets/Synty/), width on the sheet] (the height keeps the sprite's shape)
const PIECES = [
  ['Panel', 'InterfaceMilitaryCombatHUD/Sprites/HUD/SPR_HUD_MilitaryCombat_Background_DogEar_02_Gradient.png', 512],
  ['Frame', 'InterfaceMilitaryCombatHUD/Sprites/HUD/SPR_HUD_MilitaryCombat_Frame_DogEar_02_Thin.png', 512],
  ['Button', 'InterfaceMilitaryCombatHUD/Sprites/HUD/SPR_HUD_MilitaryCombat_Bar_DogEar_01_Clean.png', 384],
  ['Tab', 'InterfaceMilitaryCombatHUD/Sprites/HUD/SPR_HUD_MilitaryCombat_Bar_Trapezoid_01_Clean.png', 384],
  ['Octagon', 'InterfaceMilitaryCombatHUD/Sprites/HUD/SPR_HUD_MilitaryCombat_Background_Octagon_01.png', 192],
  ['OctagonFrame', 'InterfaceMilitaryCombatHUD/Sprites/HUD/SPR_HUD_MilitaryCombat_Frame_Octagon_01.png', 192],
  ['Header', 'InterfaceMilitaryCombatHUD/Sprites/HUD/SPR_HUD_MilitaryCombat_Header_Techy_03.png', 512],
  ['Bracket', 'InterfaceMilitaryCombatHUD/Sprites/HUD/SPR_HUD_MilitaryCombat_Reticle_Bracket_Medium_01.png', 192],
  ['Ring', 'InterfaceMilitaryCombatHUD/Sprites/HUD/SPR_HUD_MilitaryCombat_Ring_Large_02_Clean.png', 256],
  ['Angled', 'InterfaceMilitaryCombatHUD/Sprites/HUD/SPR_HUD_MilitaryCombat_Background_Angled_01.png', 512],
  ['Home', 'InterfaceMilitaryCombatHUD/Sprites/Icons_Map/ICON_MilitaryCombat_Map_Home_02_Clean.png', 144],
  ['Lab', 'InterfaceMilitaryCombatHUD/Sprites/Icons_Inventory/ICON_MilitaryCombat_Inventory_Chemistry_01_Clean.png', 144],
  ['Workshop', 'InterfaceMilitaryCombatHUD/Sprites/Icons_Inventory/ICON_MilitaryCombat_Inventory_Crafting_01_Clean.png', 144],
  ['Barracks', 'InterfaceMilitaryCombatHUD/Sprites/Icons_Inventory/ICON_MilitaryCombat_Inventory_Helmets_01_Clean.png', 144],
  ['Build', 'InterfaceMilitaryCombatHUD/Sprites/Icons_Inventory/ICON_MilitaryCombat_Inventory_Repair_01_Clean.png', 144],
  ['Gun', 'InterfaceMilitaryCombatHUD/Sprites/Icons_Inventory/ICON_MilitaryCombat_Inventory_HeavyWeapons_01_Clean.png', 144],
  ['Range', 'InterfaceMilitaryCombatHUD/Sprites/Icons_Stats/ICON_MilitaryCombat_Stat_Accuracy_01_Clean.png', 144],
  ['Up', 'InterfaceMilitaryCombatHUD/Sprites/Icons_Status/ICON_MilitaryCombat_Status_Up_01_Clean.png', 144],
  ['Down', 'InterfaceMilitaryCombatHUD/Sprites/Icons_Status/ICON_MilitaryCombat_Status_Down_01_Clean.png', 144],
  ['Comms', 'InterfaceMilitaryCombatHUD/Sprites/Icons_Inventory/ICON_MilitaryCombat_Inventory_Comms_01_Clean.png', 144],
  ['Guard', 'InterfaceMilitaryCombatHUD/Sprites/Icons_Status/ICON_MilitaryCombat_Status_Defense_01_Clean.png', 144],
  ['MachineGun', 'InterfaceMilitaryCombatHUD/Sprites/Icons_Weapons/ICON_SM_Wep_MachineGun_USA_01_Military_Clean.png', 336],
  ['Pointer', 'InterfaceMilitaryCombatHUD/Sprites/Cursors/SPR_MouseCursor_MilitaryCombat_Pointer_01.png', 64],
  ['Pistol', 'InterfaceMilitaryCombatHUD/Sprites/Icons_Inventory/ICON_MilitaryCombat_Inventory_Handguns_01_Clean.png', 144],
  ['Rifle', 'InterfaceMilitaryCombatHUD/Sprites/Icons_Inventory/ICON_MilitaryCombat_Inventory_Rifles_01_Clean.png', 144],
  ['Grenade', 'InterfaceMilitaryCombatHUD/Sprites/Icons_Inventory/ICON_MilitaryCombat_Inventory_Grenade_01_Clean.png', 144],
  ['Rocket', 'InterfaceMilitaryCombatHUD/Sprites/Icons_Inventory/ICON_MilitaryCombat_Inventory_Ammo_RPG_01_Clean.png', 144],
  ['Lock', 'InterfaceMilitaryCombatHUD/Sprites/Icons_Map/ICON_MilitaryCombat_Map_Lock_01_Clean.png', 144],
  ['Target', 'InterfaceMilitaryCombatHUD/Sprites/Icons_Map/ICON_MilitaryCombat_Map_Target_01_Clean.png', 144],
  ['Rank', 'InterfaceMilitaryCombatHUD/Sprites/Icons_Status/ICON_MilitaryCombat_Status_XP_01_Clean.png', 144],
  ['Scrap', 'InterfaceMilitaryCombatHUD/Sprites/Icons_Inventory/ICON_MilitaryCombat_Inventory_Minerals_01_Clean.png', 144],
  ['Skull', 'InterfaceMilitaryCombatHUD/Sprites/Icons_Map/ICON_MilitaryCombat_Map_Skull_01_Clean.png', 144],
  ['Armor', 'InterfaceMilitaryCombatHUD/Sprites/Icons_Status/ICON_MilitaryCombat_Status_Armour_01_Clean.png', 144],
  ['Damage', 'InterfaceMilitaryCombatHUD/Sprites/Icons_Status/ICON_MilitaryCombat_Status_Attack_01_Clean.png', 144],
  ['Speed', 'InterfaceMilitaryCombatHUD/Sprites/Icons_Stats/ICON_MilitaryCombat_Stat_Speed_01_Clean.png', 144],
  ['Crit', 'InterfaceMilitaryCombatHUD/Sprites/Icons_Status/ICON_MilitaryCombat_Status_Critical_01_Clean.png', 144],
  ['Explosive', 'InterfaceMilitaryCombatHUD/Sprites/Icons_Inventory/ICON_MilitaryCombat_Inventory_Explosive_01_Clean.png', 144],
  ['Clock', 'InterfaceMilitaryCombatHUD/Sprites/Icons_Status/ICON_MilitaryCombat_Status_Time_01_Clean.png', 144],
  ['Fire', 'InterfaceMilitaryCombatHUD/Sprites/Icons_Status/ICON_MilitaryCombat_Status_Burning_01_Clean.png', 144],
  ['Bullets', 'InterfaceMilitaryCombatHUD/Sprites/Icons_Inventory/ICON_MilitaryCombat_Inventory_Ammo_Bullets_01_Clean.png', 144],
  ['Light', 'InterfaceMilitaryCombatHUD/Sprites/Icons_Map/ICON_MilitaryCombat_Map_Lightning_01_Clean.png', 144],
  ['Danger', 'InterfaceMilitaryCombatHUD/Sprites/Icons_Map/ICON_MilitaryCombat_Map_Danger_01_Clean.png', 144],
  ['Star', 'InterfaceMilitaryCombatHUD/Sprites/Icons_Map/ICON_MilitaryCombat_Map_Star_01_Clean.png', 144],
  ['Health', 'InterfaceMilitaryCombatHUD/Sprites/Icons_Stats/ICON_MilitaryCombat_Stat_Health_01_Clean.png', 144],
  ['Flag', 'InterfaceMilitaryCombatHUD/Sprites/Icons_Map/ICON_MilitaryCombat_Map_Flag_01_Clean.png', 144],
  ['Percent', 'InterfaceMilitaryCombatHUD/Sprites/Icons_Stats/ICON_MilitaryCombat_Stat_Percentage_01_Clean.png', 144],
  ['Crate', 'InterfaceMilitaryCombatHUD/Sprites/Icons_Inventory/ICON_MilitaryCombat_Inventory_Items_01_Clean.png', 144],
  ['Medic', 'InterfaceMilitaryCombatHUD/Sprites/Icons_Inventory/ICON_MilitaryCombat_Inventory_Healing_01_Clean.png', 144],
  ['Glow', 'InterfaceMilitaryCombatHUD/Sprites/FX/SPR_FX_MilitaryCombat_Glow_01.png', 256],
  ['GlowWide', 'InterfaceMilitaryCombatHUD/Sprites/FX/SPR_FX_MilitaryCombat_Glow_Horizontal_01.png', 512],
  ['Hazard', 'InterfaceMilitaryCombatHUD/Sprites/HUD/SPR_HUD_MilitaryCombat_Background_HazardStripes_01.png', 512],
  ['Money', 'InterfaceMilitaryCombatHUD/Sprites/Icons_Inventory/ICON_MilitaryCombat_Inventory_Currency_01_Clean.png', 144],
  ['Strength', 'InterfaceMilitaryCombatHUD/Sprites/Icons_Stats/ICON_MilitaryCombat_Stat_Strength_01_Clean.png', 144],
  ['Mine', 'InterfaceMilitaryCombatHUD/Sprites/Icons_Inventory/ICON_MilitaryCombat_Inventory_Ammo_Mines_01_Clean.png', 144],
];

if (!fs.existsSync(PACK)) { console.log(`hud-kit: no pack at ${PACK}: the sheet is kept as it is`); process.exit(0); }
const where = new Map();
for (const dir of fs.readdirSync(PACK)) {
  const name = path.join(PACK, dir, 'pathname');
  if (fs.existsSync(name)) where.set(fs.readFileSync(name, 'utf8').split('\n')[0].trim(), path.join(PACK, dir, 'asset'));
}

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
const sized = PIECES.map(([name, file, w]) => {
  const from = where.get('Assets/Synty/' + file);
  if (!from) throw new Error('hud-kit: the pack has no ' + file);
  const image = decode(from);
  return [name, image, w, Math.round(w * image.h / image.w)];
});
for (const [name, image, w, h] of [...sized].sort((a, b) => b[3] - a[3] || b[2] - a[2])) {
  if (x + w + GAP > SHEET) { x = GAP; y += shelf + GAP; shelf = 0; }
  if (y + h + GAP > SHEET) throw new Error('hud-kit: the sheet is full');
  const small = shrunk(image, w, h);
  for (let v = 0; v < h; v++) sheet.set(small.subarray(v * w * 4, (v + 1) * w * 4), ((y + v) * SHEET + x) * 4);
  placed.push({ name, x, y, w, h });
  x += w + GAP; shelf = Math.max(shelf, h);
}
fs.mkdirSync(path.join(ROOT, 'textures'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'textures', 'hud-kit.png'), encode(SHEET, SHEET, sheet));

const order = PIECES.map(p => placed.find(q => q.name === p[0])), f = v => (v / SHEET).toFixed(5) + 'f';
fs.writeFileSync(path.join(ROOT, 'Code', 'HudKit.gs'), `// Generated by tools/hud-kit.mjs. Do not edit.

/// <summary>
/// The interface's sprites (Synty's INTERFACE Military Combat HUD), on one sheet (textures/hud-kit.png): At( piece ) is a
/// piece's part of it, for an img's uv. The pieces are pale and take a tint. ${order.map(p => `${p.name} ${p.w} x ${p.h}`).join(', ')}.
/// </summary>
public static class HudKit
{
	public const int ${order.map((p, k) => `${p.name} = ${k}`).join(', ')};
	static readonly float[] Uv = { ${order.map(p => [p.x, p.y, p.x + p.w, p.y + p.h].map(f).join(', ')).join(',  ')} };
	public static Vector4 At( int piece ) => new Vector4( Uv[piece * 4], Uv[piece * 4 + 1], Uv[piece * 4 + 2], Uv[piece * 4 + 3] );
}
`);
console.log(`hud-kit: ${placed.length} pieces on a ${SHEET} x ${SHEET} sheet, ${y + shelf} rows used`);
