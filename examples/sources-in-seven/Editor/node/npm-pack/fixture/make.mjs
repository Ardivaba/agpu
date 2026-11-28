// Writes fixture/tiny-pack-1.0.0.tgz: a package tarball as `npm pack` makes one (every entry under `package/`),
// with files of four types in two folders. Run once: `npm run fixture` (the tarball is committed; times are fixed
// so that it comes out the same every time).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import * as tar from "tar";

const HERE = path.dirname(fileURLToPath(import.meta.url));

function crc32(bytes) {
  let crc = ~0;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return ~crc >>> 0;
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const out = Buffer.alloc(8 + data.length + 4);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), 8 + data.length);
  return out;
}

/** An 8 x 8 RGB checkerboard. */
function checker() {
  const size = 8;
  const rows = [];
  for (let y = 0; y < size; y++) {
    const row = Buffer.alloc(1 + size * 3);
    for (let x = 0; x < size; x++) row.fill((x + y) % 2 ? 0xe8 : 0x30, 1 + x * 3, 4 + x * 3);
    rows.push(row);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))]);
}

/** A tenth of a second of a 440 Hz tone: 8 kHz, 8 bit, mono. */
function beep() {
  const samples = Buffer.alloc(800);
  for (let i = 0; i < samples.length; i++) samples[i] = 128 + Math.round(60 * Math.sin((2 * Math.PI * 440 * i) / 8000));
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "latin1");
  header.writeUInt32LE(36 + samples.length, 4);
  header.write("WAVEfmt ", 8, "latin1");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(8000, 24);
  header.writeUInt32LE(8000, 28);
  header.writeUInt16LE(1, 32);
  header.writeUInt16LE(8, 34);
  header.write("data", 36, "latin1");
  header.writeUInt32LE(samples.length, 40);
  return Buffer.concat([header, samples]);
}

const files = {
  "package.json": JSON.stringify({ name: "tiny-pack", version: "1.0.0", description: "A tiny asset pack for the npm-pack source's tests", license: "CC0-1.0", author: "A&GPU examples" }, null, 2) + "\n",
  "textures/checker.png": checker(),
  "textures/checker.json": JSON.stringify({ texture: "checker.png", tiles: 8 }, null, 2) + "\n",
  "extras/beep.wav": beep(),
  "extras/glow.glsl": "// A soft glow around the centre of the screen.\nvoid mainImage(out vec4 color, in vec2 at) {\n    vec2 uv = at / iResolution.xy - 0.5;\n    color = vec4(vec3(0.02 / dot(uv, uv)), 1.0);\n}\n",
};

const work = mkdtempSync(path.join(tmpdir(), "tiny-pack-"));
try {
  for (const [name, data] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(work, "package", name)), { recursive: true });
    writeFileSync(path.join(work, "package", name), data);
  }
  await tar.create({ file: path.join(HERE, "tiny-pack-1.0.0.tgz"), cwd: work, gzip: true, portable: true, mtime: new Date("2026-11-28T00:00:00Z") },
    Object.keys(files).map((name) => `package/${name}`));
  console.log(`wrote ${path.join(HERE, "tiny-pack-1.0.0.tgz")} (${Object.keys(files).length} files)`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
