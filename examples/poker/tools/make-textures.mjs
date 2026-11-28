#!/usr/bin/env node
// Draws the textures of the poker example (white shapes on transparent: the UI tints them).
//   node examples/poker/tools/make-textures.mjs
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "textures");
fs.mkdirSync(OUT, { recursive: true });

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = buf => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const head = Buffer.alloc(8); head.writeUInt32BE(data.length, 0); head.write(type, 4, "latin1");
  const tail = Buffer.alloc(4); tail.writeUInt32BE(crc(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, tail]);
}
function png(file, size, pixel) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = pixel((x + 0.5) / size * 2 - 1, (y + 0.5) / size * 2 - 1);
      const i = y * (size * 4 + 1) + 1 + x * 4;
      raw[i] = Math.round(r * 255); raw[i + 1] = Math.round(g * 255); raw[i + 2] = Math.round(b * 255); raw[i + 3] = Math.round(Math.min(Math.max(a, 0), 1) * 255);
    }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  fs.writeFileSync(path.join(OUT, file), Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]));
  console.log(file);
}

// shapes as inside tests, supersampled into coverage
function shape(inside) {
  return (x, y) => {
    let hit = 0;
    const n = 4, step = 2 / 256 / n;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) if (inside(x + (i - 1.5) * step, y + (j - 1.5) * step)) hit++;
    return [1, 1, 1, hit / (n * n)];
  };
}
const circle = (x, y, cx, cy, r) => (x - cx) ** 2 + (y - cy) ** 2 < r * r;
const heart = (x, y) => { const u = x * 1.25, v = -y * 1.25 + 0.15; return (u * u + v * v - 1) ** 3 - u * u * v * v * v < 0; };
const stem = (x, y) => y > 0.1 && y < 0.92 && Math.abs(x) < 0.07 + Math.max(y - 0.45, 0) * 0.62;
png("heart.png", 256, shape((x, y) => heart(x * 1.08, y * 1.08)));
png("diamond.png", 256, shape((x, y) => Math.abs(x) * 1.28 + Math.abs(y) < 0.9));
png("spade.png", 256, shape((x, y) => heart(x * 1.12, -(y + 0.16) * 1.12) || stem(x, y)));
png("club.png", 256, shape((x, y) => circle(x, y, 0, -0.42, 0.36) || circle(x, y, -0.4, 0.14, 0.36) || circle(x, y, 0.4, 0.14, 0.36) || circle(x, y, 0, 0, 0.2) || stem(x, y)));

// the light over the table: bright in the middle, gone at the rim
png("light.png", 256, (x, y) => { const d = Math.hypot(x, y); return [1, 1, 1, Math.max(1 - d, 0) ** 1.6]; });
// a card's back: a lattice of small diamonds
png("back.png", 256, (x, y) => {
  const u = (x * 6 + 60) % 1 - 0.5, v = (y * 9 + 60) % 1 - 0.5;
  const d = Math.abs(u) + Math.abs(v);
  return [1, 1, 1, d < 0.3 ? 0.5 : d < 0.36 ? 0.5 * (0.36 - d) / 0.06 : 0.1];
});
// a chip seen from above: a ring of six inlays around a face
png("chip.png", 256, (x, y) => {
  const d = Math.hypot(x, y), a = Math.atan2(y, x);
  const edge = Math.min(Math.max((0.97 - d) * 60, 0), 1);
  const inlay = d > 0.72 && Math.cos(a * 6) > 0.35 ? 1 : 0;
  const ring = Math.abs(d - 0.62) < 0.035 ? 1 : 0;
  const shade = d > 0.72 ? (inlay ? 1 : 0.55) : ring ? 1 : 0.72 + 0.1 * (1 - d);
  return [shade, shade, shade, edge];
});
