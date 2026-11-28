// bc1.mjs — BC1 (DXT1) for big flipbook sheets: rgb24 pixels to a .dds the engine keeps compressed on the GPU (an
// eighth of RGBA8), and back for checking. Each 4x4 block: endpoints at the extremes of its colours along their
// principal axis, then two least-squares refits against the chosen indices.
import fs from 'node:fs';

const to565 = (r, g, b) => (Math.round(r * 31 / 255) << 11) | (Math.round(g * 63 / 255) << 5) | Math.round(b * 31 / 255);
const from565 = c => { const r = c >> 11, g = (c >> 5) & 63, b = c & 31; return [(r << 3) | (r >> 2), (g << 2) | (g >> 4), (b << 3) | (b >> 2)]; };
const clamp8 = v => v < 0 ? 0 : v > 255 ? 255 : v;

/** rgb24 pixels (width and height multiples of 4) as BC1 blocks. */
export function encode(rgb, width, height) {
  const out = Buffer.alloc(width * height / 2), px = new Float64Array(48), index = new Uint8Array(16), pal = new Float64Array(12);
  const weight = [1, 0, 2 / 3, 1 / 3];
  let o = 0;
  for (let by = 0; by < height; by += 4)
    for (let bx = 0; bx < width; bx += 4) {
      let mr = 0, mg = 0, mb = 0;
      for (let y = 0; y < 4; y++) {
        const row = ((by + y) * width + bx) * 3;
        for (let i = 0; i < 12; i++) px[y * 12 + i] = rgb[row + i];
      }
      for (let i = 0; i < 48; i += 3) { mr += px[i]; mg += px[i + 1]; mb += px[i + 2]; }
      mr /= 16; mg /= 16; mb /= 16;
      let xx = 0, xy = 0, xz = 0, yy = 0, yz = 0, zz = 0;
      for (let i = 0; i < 48; i += 3) {
        const r = px[i] - mr, g = px[i + 1] - mg, b = px[i + 2] - mb;
        xx += r * r; xy += r * g; xz += r * b; yy += g * g; yz += g * b; zz += b * b;
      }
      let ax = 0.6, ay = 1, az = 0.5;
      for (let k = 0; k < 6; k++) {
        const nx = xx * ax + xy * ay + xz * az, ny = xy * ax + yy * ay + yz * az, nz = xz * ax + yz * ay + zz * az, n = Math.hypot(nx, ny, nz);
        if (n < 1e-6) break;
        ax = nx / n; ay = ny / n; az = nz / n;
      }
      let lo = 1e9, hi = -1e9;
      for (let i = 0; i < 48; i += 3) { const d = (px[i] - mr) * ax + (px[i + 1] - mg) * ay + (px[i + 2] - mb) * az; if (d < lo) lo = d; if (d > hi) hi = d; }
      let a = [mr + ax * hi, mg + ay * hi, mb + az * hi], b = [mr + ax * lo, mg + ay * lo, mb + az * lo], c0 = 0, c1 = 0;
      for (let pass = 0; pass < 3; pass++) {
        c0 = to565(clamp8(a[0]), clamp8(a[1]), clamp8(a[2])); c1 = to565(clamp8(b[0]), clamp8(b[1]), clamp8(b[2]));
        const e0 = from565(c0), e1 = from565(c1);
        for (let k = 0; k < 4; k++) for (let ch = 0; ch < 3; ch++) pal[k * 3 + ch] = e0[ch] * weight[k] + e1[ch] * (1 - weight[k]);
        for (let i = 0; i < 16; i++) {
          let best = 0, least = 1e18;
          for (let k = 0; k < 4; k++) {
            const dr = px[i * 3] - pal[k * 3], dg = px[i * 3 + 1] - pal[k * 3 + 1], db = px[i * 3 + 2] - pal[k * 3 + 2], d = dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11;
            if (d < least) { least = d; best = k; }
          }
          index[i] = best;
        }
        if (pass == 2) break;
        let aa = 0, ab = 0, bb = 0;
        const ra = [0, 0, 0], rb = [0, 0, 0];
        for (let i = 0; i < 16; i++) {
          const w = weight[index[i]], v = 1 - w;
          aa += w * w; ab += w * v; bb += v * v;
          for (let ch = 0; ch < 3; ch++) { ra[ch] += w * px[i * 3 + ch]; rb[ch] += v * px[i * 3 + ch]; }
        }
        const det = aa * bb - ab * ab;
        if (Math.abs(det) < 1e-6) break;
        a = ra.map((v, ch) => (v * bb - rb[ch] * ab) / det); b = rb.map((v, ch) => (rb[ch] * aa - ra[ch] * ab) / det);
      }
      let bits = 0;
      if (c0 == c1) { if (c0 == 0) c0 = 1; else c1 = c0 - 1; bits = 0; if (c0 == 1 && c1 == 0 && px[0] + px[1] + px[2] < 12) bits = 0x55555555; }
      else {
        const swap = c0 < c1, turn = [1, 0, 3, 2];
        if (swap) { const t = c0; c0 = c1; c1 = t; }
        for (let i = 15; i >= 0; i--) bits = (bits << 2 | (swap ? turn[index[i]] : index[i])) >>> 0;
      }
      out.writeUInt16LE(c0, o); out.writeUInt16LE(c1, o + 2); out.writeUInt32LE(bits >>> 0, o + 4);
      o += 8;
    }
  return out;
}

/** BC1 blocks back as rgb24 pixels. */
export function decode(blocks, width, height) {
  const rgb = Buffer.alloc(width * height * 3);
  let o = 0;
  for (let by = 0; by < height; by += 4)
    for (let bx = 0; bx < width; bx += 4) {
      const c0 = blocks.readUInt16LE(o), c1 = blocks.readUInt16LE(o + 2), bits = blocks.readUInt32LE(o + 4), e0 = from565(c0), e1 = from565(c1);
      o += 8;
      const pal = c0 > c1 ? [e0, e1, e0.map((v, i) => (2 * v + e1[i]) / 3), e0.map((v, i) => (v + 2 * e1[i]) / 3)] : [e0, e1, e0.map((v, i) => (v + e1[i]) / 2), [0, 0, 0]];
      for (let i = 0; i < 16; i++) {
        const c = pal[(bits >>> (i * 2)) & 3], at = ((by + (i >> 2)) * width + bx + (i & 3)) * 3;
        rgb[at] = Math.round(c[0]); rgb[at + 1] = Math.round(c[1]); rgb[at + 2] = Math.round(c[2]);
      }
    }
  return rgb;
}

/** A .dds of one BC1 level. */
export function write(file, blocks, width, height) {
  const head = Buffer.alloc(128);
  head.write('DDS ', 0, 'latin1');
  head.writeUInt32LE(124, 4); head.writeUInt32LE(0x1 | 0x2 | 0x4 | 0x1000 | 0x80000, 8);
  head.writeUInt32LE(height, 12); head.writeUInt32LE(width, 16); head.writeUInt32LE(blocks.length, 20);
  head.writeUInt32LE(1, 28);
  head.writeUInt32LE(32, 76); head.writeUInt32LE(0x4, 80); head.write('DXT1', 84, 'latin1');
  head.writeUInt32LE(0x1000, 108);
  fs.writeFileSync(file, Buffer.concat([head, blocks]));
}

export function read(file) {
  const bytes = fs.readFileSync(file);
  return { height: bytes.readUInt32LE(12), width: bytes.readUInt32LE(16), blocks: bytes.subarray(128) };
}
