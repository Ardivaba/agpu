#!/usr/bin/env node
// Renders the inventory's item icons from the Synty models into one atlas (textures/items.png): 8 x 6 cells of 128 px,
// an item's icon covering as many cells as the item does in a grid (Code/SyntyInventory.gsx: AtlasX, AtlasY). The
// models are the ones tools/palm-city.mjs converts (models/palmcity/<key>.glb, textures by uri): each is turned
// (yaw about +Y, then pitch about +X, then roll about the view axis, degrees), fitted to its cells, and drawn by a
// small software rasteriser (orthographic, a depth buffer, 3 x 3 samples a pixel, one key light) with a dark edge.
//   node examples/synty/tools/palm-city.mjs && node examples/synty/tools/make-item-icons.mjs
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const MODELS = path.join(ROOT, "models", "palmcity");
const CELL = 128, COLS = 8, ROWS = 6, W = CELL * COLS, H = CELL * ROWS, SS = 3, MARGIN = 9;

// kind order of SyntyInventory.Names; cell: where in the atlas, size: cells; copies: the model repeated along screen x;
// with: more models about the same origin (the pistol's slide and magazine)
const ITEMS = [
  { key: "item_9mm", cell: [0, 0], size: [1, 1], turn: [0, -90, 0], copies: 3, gap: 1.5, fill: 0.62 },
  { key: "item_9mm", cell: [1, 0], size: [1, 1], turn: [0, -90, 0], copies: 3, gap: 1.2, fill: 0.86, tint: [0.78, 0.8, 0.84] },
  { key: "item_pistol_mag", cell: [2, 0], size: [1, 1], turn: [62, 8, 0] },
  { key: "item_rifle_mag", cell: [3, 0], size: [1, 2], turn: [62, 8, 0] },
  { key: "pistol", with: ["pistol_slide", "pistol_mag"], cell: [4, 0], size: [2, 1], turn: [74, 10, 0] },
  { key: "rifle", cell: [0, 2], size: [4, 2], turn: [76, 10, 0] },
  { key: "item_mask", cell: [4, 1], size: [2, 2], turn: [-30, 8, 0] },
  { key: "item_syringe", cell: [6, 0], size: [1, 1], turn: [80, 10, 40] },
  { key: "item_water", cell: [7, 0], size: [1, 2], turn: [25, 12, 0] },
  { key: "item_can", cell: [6, 1], size: [1, 1], turn: [25, 16, 0] },
  { key: "item_fuel", cell: [4, 3], size: [2, 2], turn: [-60, 12, 0] },
  { key: "item_tool", cell: [6, 2], size: [2, 1], turn: [15, 0, 90] },
  // money and chips: Palm Island's casino has the models (from: another project's models/palmcity)
  { key: "office_cash", from: "palm-island", cell: [0, 1], size: [1, 1], turn: [30, 25, 0] },
  { key: "main_chips", from: "palm-island", cell: [1, 1], size: [1, 1], turn: [20, 25, 0] },
  { key: "item_silencer", cell: [6, 3], size: [2, 1], turn: [74, 10, 0] },
  { key: "item_key", cell: [2, 1], size: [1, 1], turn: [70, 15, 30] },
];

// ---- PNG reading (8 bit grey, RGB, palette, RGBA; not interlaced) ----
function readPng(file) {
  const b = fs.readFileSync(file);
  let at = 8, w = 0, h = 0, type = 0, palette = null, alpha = null;
  const idat = [];
  while (at < b.length) {
    const n = b.readUInt32BE(at), tag = b.toString("latin1", at + 4, at + 8), data = b.subarray(at + 8, at + 8 + n);
    if (tag === "IHDR") { w = data.readUInt32BE(0); h = data.readUInt32BE(4); type = data[9]; if (data[8] !== 8 || data[12]) throw new Error("png format " + file); }
    else if (tag === "PLTE") palette = data;
    else if (tag === "tRNS") alpha = data;
    else if (tag === "IDAT") idat.push(data);
    at += 12 + n;
  }
  const bpp = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type], raw = zlib.inflateSync(Buffer.concat(idat)), stride = w * bpp;
  const px = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[dst + x - bpp] : 0, u = y ? px[dst + x - stride] : 0, c = x >= bpp && y ? px[dst + x - stride - bpp] : 0;
      let v = raw[src + x];
      if (f === 1) v += a; else if (f === 2) v += u; else if (f === 3) v += (a + u) >> 1;
      else if (f === 4) { const p = a + u - c, pa = Math.abs(p - a), pb = Math.abs(p - u), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? u : c; }
      px[dst + x] = v;
    }
  }
  const rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    let r, g, bl, al = 255;
    if (type === 0) r = g = bl = px[i];
    else if (type === 2) { r = px[i * 3]; g = px[i * 3 + 1]; bl = px[i * 3 + 2]; }
    else if (type === 3) { const k = px[i]; r = palette[k * 3]; g = palette[k * 3 + 1]; bl = palette[k * 3 + 2]; if (alpha && k < alpha.length) al = alpha[k]; }
    else if (type === 4) { r = g = bl = px[i * 2]; al = px[i * 2 + 1]; }
    else { r = px[i * 4]; g = px[i * 4 + 1]; bl = px[i * 4 + 2]; al = px[i * 4 + 3]; }
    rgba.set([r, g, bl, al], i * 4);
  }
  return { w, h, rgba };
}

// ---- glb reading: the primitives' positions, normals, uvs, indices and materials ----
const images = new Map();
function readGlb(file) {
  const b = fs.readFileSync(file), jsonLength = b.readUInt32LE(12);
  const g = JSON.parse(b.toString("utf8", 20, 20 + jsonLength)), bin = b.subarray(20 + jsonLength + 8);
  const floats = i => { const a = g.accessors[i], v = g.bufferViews[a.bufferView], n = a.count * { VEC3: 3, VEC2: 2, SCALAR: 1 }[a.type]; return new Float32Array(bin.buffer, bin.byteOffset + (v.byteOffset || 0), n); };
  const indices = i => { const a = g.accessors[i], v = g.bufferViews[a.bufferView]; return new Uint32Array(bin.buffer, bin.byteOffset + (v.byteOffset || 0), a.count); };
  return g.meshes[0].primitives.map(p => {
    const m = g.materials[p.material], pbr = m.pbrMetallicRoughness || {};
    let image = null;
    if (pbr.baseColorTexture) {
      const uri = g.images[g.textures[pbr.baseColorTexture.index].source].uri, at = path.join(path.dirname(file), uri);
      if (!images.has(at)) images.set(at, readPng(at));
      image = images.get(at);
    }
    return { pos: floats(p.attributes.POSITION), nor: floats(p.attributes.NORMAL), uv: floats(p.attributes.TEXCOORD_0), ix: indices(p.indices), color: pbr.baseColorFactor || [1, 1, 1, 1], image };
  });
}

// ---- the render ----
const px = new Float32Array(W * H * 4);
const LIGHT = (() => { const v = [-0.45, 0.7, 0.55], n = Math.hypot(...v); return v.map(c => c / n); })();

function turner([yaw, pitch, roll]) {
  const r = Math.PI / 180, cy = Math.cos(yaw * r), sy = Math.sin(yaw * r), cp = Math.cos(pitch * r), sp = Math.sin(pitch * r), cr = Math.cos(roll * r), sr = Math.sin(roll * r);
  return (x, y, z) => {
    const x1 = x * cy + z * sy, z1 = -x * sy + z * cy;
    const y2 = y * cp - z1 * sp, z2 = y * sp + z1 * cp;
    return [x1 * cr - y2 * sr, x1 * sr + y2 * cr, z2];
  };
}

function render(item) {
  const prims = [item.key, ...(item.with || [])].flatMap(k => readGlb(path.join(item.from ? path.join(ROOT, "..", item.from, "models", "palmcity") : MODELS, k + ".glb"))), turn = turner(item.turn);
  const tris = [];
  const min = [Infinity, Infinity], max = [-Infinity, -Infinity];
  for (const p of prims) {
    const v = [], n = [];
    for (let i = 0; i < p.pos.length; i += 3) { v.push(turn(p.pos[i], p.pos[i + 1], p.pos[i + 2])); n.push(turn(p.nor[i], p.nor[i + 1], p.nor[i + 2])); }
    for (const q of v) for (let c = 0; c < 2; c++) { min[c] = Math.min(min[c], q[c]); max[c] = Math.max(max[c], q[c]); }
    for (let i = 0; i < p.ix.length; i += 3) tris.push({ p, a: p.ix[i], b: p.ix[i + 1], c: p.ix[i + 2], v, n });
  }
  const copies = item.copies || 1, step = (max[0] - min[0]) * (item.gap || 1);
  const wide = (max[0] - min[0]) + step * (copies - 1), tall = max[1] - min[1];
  const cw = item.size[0] * CELL, ch = item.size[1] * CELL, sw = cw * SS, sh = ch * SS;
  const scale = Math.min((cw - 2 * MARGIN) / wide, (ch - 2 * MARGIN) / tall) * (item.fill || 1) * SS;
  const ox = sw / 2 - (min[0] + wide / 2) * scale, oy = sh / 2 + (min[1] + tall / 2) * scale;
  const color = new Float32Array(sw * sh * 4), depth = new Float32Array(sw * sh).fill(-Infinity);
  const tint = item.tint || [1, 1, 1];
  for (let copy = 0; copy < copies; copy++) for (const t of tris) {
    const A = t.v[t.a], B = t.v[t.b], C = t.v[t.c], shift = copy * step * scale;
    const ax = ox + A[0] * scale + shift, ay = oy - A[1] * scale, bx = ox + B[0] * scale + shift, by = oy - B[1] * scale, cx = ox + C[0] * scale + shift, cy = oy - C[1] * scale;
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (Math.abs(area) < 1e-9) continue;
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))), x1 = Math.min(sw - 1, Math.ceil(Math.max(ax, bx, cx)));
    const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy))), y1 = Math.min(sh - 1, Math.ceil(Math.max(ay, by, cy)));
    const uv = t.p.uv, nA = t.n[t.a], nB = t.n[t.b], nC = t.n[t.c], img = t.p.image, base = t.p.color;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const qx = x + 0.5, qy = y + 0.5;
      const w0 = ((bx - qx) * (cy - qy) - (by - qy) * (cx - qx)) / area, w1 = ((cx - qx) * (ay - qy) - (cy - qy) * (ax - qx)) / area, w2 = 1 - w0 - w1;
      if (w0 < 0 || w1 < 0 || w2 < 0) continue;
      const z = A[2] * w0 + B[2] * w1 + C[2] * w2, i = y * sw + x;
      if (z <= depth[i]) continue;
      depth[i] = z;
      let nx = nA[0] * w0 + nB[0] * w1 + nC[0] * w2, ny = nA[1] * w0 + nB[1] * w1 + nC[1] * w2, nz = nA[2] * w0 + nB[2] * w1 + nC[2] * w2;
      const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
      if (nz < 0) { nx = -nx; ny = -ny; nz = -nz; }
      const lit = 0.6 + 0.85 * Math.max(0, nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2]) + 0.25 * (1 - nz);
      let r = base[0], g = base[1], b = base[2];
      if (img) {
        const u = uv[t.a * 2] * w0 + uv[t.b * 2] * w1 + uv[t.c * 2] * w2, vv = uv[t.a * 2 + 1] * w0 + uv[t.b * 2 + 1] * w1 + uv[t.c * 2 + 1] * w2;
        const tx = Math.min(img.w - 1, Math.floor((u - Math.floor(u)) * img.w)), ty = Math.min(img.h - 1, Math.floor((vv - Math.floor(vv)) * img.h)), k = (ty * img.w + tx) * 4;
        r *= img.rgba[k] / 255; g *= img.rgba[k + 1] / 255; b *= img.rgba[k + 2] / 255;
      }
      // lifted: the pack's gun metal is near black, and the icons sit on a dark grid
      const lift = v => Math.pow(Math.min(1, v), 0.72);
      color.set([lift(r * lit * tint[0]), lift(g * lit * tint[1]), lift(b * lit * tint[2]), 1], i * 4);
    }
  }
  // down to the cell's pixels, then a dark edge: where the icon is not, the nearest of it within three pixels
  const small = new Float32Array(cw * ch * 4);
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) { const k = ((y * SS + sy) * sw + x * SS + sx) * 4; if (color[k + 3] > 0) { r += color[k]; g += color[k + 1]; b += color[k + 2]; a++; } }
    if (a) small.set([r / a, g / a, b / a, a / (SS * SS)], (y * cw + x) * 4);
  }
  const X0 = item.cell[0] * CELL, Y0 = item.cell[1] * CELL;
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
    const k = (y * cw + x) * 4;
    let edge = 0;
    for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
      const xx = x + dx, yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= cw || yy >= ch) continue;
      const far = Math.hypot(dx, dy);
      if (far <= 3) edge = Math.max(edge, small[(yy * cw + xx) * 4 + 3] * Math.min(1, 3.2 - far));
    }
    const a = small[k + 3], under = edge * 0.85, out = a + under * (1 - a), o = ((Y0 + y) * W + X0 + x) * 4;
    if (out <= 0) continue;
    const dark = [0.04, 0.05, 0.07];
    for (let c = 0; c < 3; c++) px[o + c] = (small[k + c] * a + dark[c] * under * (1 - a)) / out;
    px[o + 3] = out;
  }
  console.log(item.key.padEnd(16), item.size.join("x"), "cells", tris.length, "tris");
}
for (const item of ITEMS) render(item);

// ---- PNG writing ----
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = buf => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => {
  const head = Buffer.alloc(8); head.writeUInt32BE(data.length, 0); head.write(type, 4, "latin1");
  const tail = Buffer.alloc(4); tail.writeUInt32BE(crc(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, tail]);
};
const raw = Buffer.alloc(H * (W * 4 + 1));
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const i = (y * W + x) * 4, o = y * (W * 4 + 1) + 1 + x * 4;
  for (let c = 0; c < 4; c++) raw[o + c] = Math.round(Math.min(1, Math.max(0, px[i + c])) * 255);
}
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 6;
const out = path.join(ROOT, "textures", "items.png");
fs.writeFileSync(out, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]));
console.log(out);
