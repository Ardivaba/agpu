// Exact nearest-filtered atlas from the committed Ringgate HUD masks; no external art dependency.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = fs.readFileSync(path.join(project, 'Code/RinggateHud.gs'), 'utf8');
const masks = [...source.matchAll(/if\s*\(\s*c\s*==\s*(\d+)\s*\)\s*return\s+(\d+)\s*;/g)].map(m => [+m[1], +m[2]]);
assert.equal(masks.length, 38);
const width = 128, height = 64, pixels = Buffer.alloc(width * height * 4);
for (const [code, bits] of masks) {
    const left = (code % 16) * 8 + 2, top = Math.floor(code / 16) * 8 + 1;
    for (let y = 0; y < 5; y++) for (let x = 0; x < 3; x++) {
        const at = ((top + y) * width + left + x) * 4;
        pixels[at] = pixels[at + 1] = pixels[at + 2] = 255;
        pixels[at + 3] = (bits >> ((4 - y) * 3 + (2 - x))) & 1 ? 255 : 0;
    }
    let decoded = 0;
    for (let row = 0; row < 5; row++) for (let x = 0; x < 3; x++)
        if (pixels[((top + 4 - row) * width + left + x) * 4 + 3]) decoded |= 1 << (row * 3 + 2 - x);
    assert.equal(decoded, bits, 'Atlas must preserve the exact Ringgate masks');
}
function crc32(bytes) {
    let crc = 0xffffffff;
    for (const byte of bytes) { crc ^= byte; for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0); }
    return (crc ^ 0xffffffff) >>> 0;
}
function chunk(kind, data) {
    const type = Buffer.from(kind), size = Buffer.alloc(4), crc = Buffer.alloc(4);
    size.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(Buffer.concat([type, data])));
    return Buffer.concat([size, type, data, crc]);
}
const header = Buffer.alloc(13); header.writeUInt32BE(width); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6;
const rows = Buffer.alloc((width * 4 + 1) * height);
for (let y = 0; y < height; y++) pixels.copy(rows, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
const dest = path.join(project, 'textures/ringgate-hud.png');
fs.mkdirSync(path.dirname(dest), { recursive: true });
fs.writeFileSync(dest, png);
console.log(`Wrote ${dest}: ${masks.length} exact glyphs, ${png.length} bytes.`);
