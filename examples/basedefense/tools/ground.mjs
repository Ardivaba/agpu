// ground.mjs — the map's floor as one picture (models/kit/textures/ground_map.png): the wood's litter, the road's
// dirt and the camp's trodden yard run into one another along ragged edges, with the wear of feet and wheels in them.
// Painted from the packs' own tiling textures by where each pixel is on the map.
import { execFileSync } from 'node:child_process';

/** tiles: { name: source file }; paint(x, z, sample) -> [r, g, b] 0..1, where sample(name, x, z, metresATile) reads a tile. */
export function paintGround({ ffmpeg, file, size, metres, centre, tiles, paint }) {
  const T = 256, read = {};
  for (const [name, src] of Object.entries(tiles))
    read[name] = execFileSync(ffmpeg, ['-v', 'error', '-i', src, '-vf', `scale=${T}:${T}:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { maxBuffer: 1 << 22 });
  const sample = (name, x, z, span) => {
    const b = read[name], u = ((x / span) % 1 + 1) % 1, v = ((z / span) % 1 + 1) % 1, i = (Math.floor(v * T) * T + Math.floor(u * T)) * 3;
    return [(b[i] / 255) ** 2.2, (b[i + 1] / 255) ** 2.2, (b[i + 2] / 255) ** 2.2];
  };
  const out = Buffer.alloc(size * size * 3);
  for (let py = 0; py < size; py++) for (let px = 0; px < size; px++) {
    const x = centre[0] + (px / size - 0.5) * metres, z = centre[1] + (py / size - 0.5) * metres;
    const c = paint(x, z, sample);
    for (let k = 0; k < 3; k++) out[(py * size + px) * 3 + k] = Math.round(Math.max(0, Math.min(1, c[k])) ** (1 / 2.2) * 255);
  }
  execFileSync(ffmpeg, ['-y', '-v', 'error', '-f', 'rawvideo', '-pixel_format', 'rgb24', '-video_size', `${size}x${size}`, '-i', 'pipe:0', '-frames:v', '1', file], { input: out, maxBuffer: 1 << 20 });
}

/** Smooth noise, 0..1, the same everywhere for the same place. */
export function noise(x, z) {
  const h = (i, j) => { let n = Math.imul(i, 374761393) ^ Math.imul(j, 668265263); n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
  const xi = Math.floor(x), zi = Math.floor(z), fx = x - xi, fz = z - zi, sx = fx * fx * (3 - 2 * fx), sz = fz * fz * (3 - 2 * fz);
  return (h(xi, zi) * (1 - sx) + h(xi + 1, zi) * sx) * (1 - sz) + (h(xi, zi + 1) * (1 - sx) + h(xi + 1, zi + 1) * sx) * sz;
}
export const fbm = (x, z) => noise(x, z) * 0.55 + noise(x * 2.3 + 7, z * 2.3 - 3) * 0.3 + noise(x * 5.1 - 11, z * 5.1 + 5) * 0.15;
export const smooth = (a, b, t) => { const k = Math.max(0, Math.min(1, (t - a) / (b - a))); return k * k * (3 - 2 * k); };
export const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
