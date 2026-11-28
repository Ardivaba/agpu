// CPU reference/calibration for PlanetGeography.gs. Generation in the game remains entirely GSharp/GPU.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { height as islandHeight } from './island-height.mjs';
const here = path.dirname(fileURLToPath(import.meta.url));
export const WIDTH = 1024,
  ROWS = 512,
  BASE_RADIUS = 1300;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x)),
  mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const norm = (v) => {
  const l = Math.hypot(...v);
  return v.map((x) => x / l);
};
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const A = norm([-0.75, 0.1, 0.65]),
  B = norm([0.72, -0.18, -0.67]),
  C = norm([0.25, -0.85, 0.46]),
  BELT = norm([0.31, 0.72, 0.62]);
function hash(x) {
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d);
  x ^= x >>> 15;
  x = Math.imul(x, 0x846ca68b);
  return (x ^ (x >>> 16)) >>> 0;
}
function corner(x, y, z) {
  return (
    (hash(Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791) ^ 0x51a7d9e3) >>> 8) /
    16777216
  );
}
export function noise(p) {
  const [x, y, z] = p.map(Math.floor),
    f = [p[0] - x, p[1] - y, p[2] - z],
    u = f.map((t) => t * t * (3 - 2 * t));
  return mix(
    mix(
      mix(corner(x, y, z), corner(x + 1, y, z), u[0]),
      mix(corner(x, y + 1, z), corner(x + 1, y + 1, z), u[0]),
      u[1]
    ),
    mix(
      mix(corner(x, y, z + 1), corner(x + 1, y, z + 1), u[0]),
      mix(corner(x, y + 1, z + 1), corner(x + 1, y + 1, z + 1), u[0]),
      u[1]
    ),
    u[2]
  );
}
const n = (d, f, o) => noise(d.map((v, i) => v * f + o[i]));
export function fields(d) {
  const continents =
    Math.max(dot(d, A) - 0.5, dot(d, B) - 0.6, dot(d, C) - 0.79) +
    (n(d, 4, [3.2, 7.1, -1.4]) - 0.5) * 0.12 +
    (n(d, 11, [-5.4, 2.3, 8.7]) - 0.5) * 0.05;
  const islands =
    0.21 -
    Math.abs(dot(d, BELT) - 0.12) * 1.8 +
    (n(d, 25, [11.3, -2.7, 5.9]) - 0.5) * 0.14 +
    (n(d, 8, [-8.2, 4.1, 1.7]) - 0.5) * 0.1;
  return {
    continents,
    islands,
    ridge: 1 - Math.abs(2 * n(d, 9, [5.1, 12.3, -7.2]) - 1),
    moisture: clamp(0.3 + n(d, 5, [-13, 9, 2]) * 0.7 - Math.abs(d[1]) * 0.12, 0, 1)
  };
}
export function rawHeight(f, threshold) {
  const islandCoast = f.islands - threshold;
  return clamp(
    Math.max(
      (f.continents - threshold) * 110 + f.ridge * smooth(0.05, 0.25, f.continents - threshold) * 65,
      islandCoast * 110 + smooth(0, 0.065, islandCoast) * (8 + f.ridge * 16)
    ),
    -40,
    120
  );
}
export function direction(p, radius = BASE_RADIUS) {
  const s = Math.hypot(...p),
    a = Math.min(s / radius, Math.PI),
    k = s > 0.0001 ? Math.sin(a) / s : 1 / radius;
  return [p[0] * k, Math.cos(a), p[1] * k];
}
export function chart(d, radius = BASE_RADIUS) {
  const s = Math.acos(clamp(d[1], -1, 1)) * radius,
    h = Math.hypot(d[0], d[2]);
  return h > 1e-12 ? [(d[0] * s) / h, (d[2] * s) / h] : [s, 0];
}
export function merge(p, global, radius = BASE_RADIUS) {
  const s = Math.hypot(...p);
  if (s <= 280) return islandHeight(...p);
  if (s < 450) return mix(islandHeight(...p), -32, smooth(280, 450, s));
  // The exact antipode remains inside the chart, matching the production rim tolerance.
  if (s > Math.PI * radius + 0.01) return -40;
  return mix(-32, global, smooth(450, 650, s));
}
export function analytic(p, threshold, radius = BASE_RADIUS) {
  return merge(p, rawHeight(fields(direction(p, radius)), threshold), radius);
}
export function bake(threshold) {
  const values = new Float32Array(WIDTH * ROWS);
  for (let y = 0; y < ROWS; y++) {
    const v = (y / (ROWS - 1)) * 2 - 1,
      h = Math.sqrt(Math.max(1 - v * v, 0));
    for (let x = 0; x < WIDTH; x++) {
      const a = ((x + 0.5) / WIDTH - 0.5) * 2 * Math.PI;
      values[y * WIDTH + x] = rawHeight(fields([Math.cos(a) * h, v, Math.sin(a) * h]), threshold);
    }
  }
  return values;
}
export function sample(map, d) {
  const u = (Math.atan2(d[2], d[0]) / (2 * Math.PI) + 0.5) * WIDTH - 0.5,
    v = clamp((d[1] * 0.5 + 0.5) * (ROWS - 1), 0, ROWS - 1);
  const x = Math.floor(u),
    y = Math.min(Math.floor(v), ROWS - 2),
    fx = Math.round((u - x) * 256) / 256,
    fy = Math.round((v - y) * 256) / 256;
  const x0 = (x + WIDTH) % WIDTH,
    x1 = (x0 + 1) % WIDTH;
  return mix(
    mix(map[y * WIDTH + x0], map[y * WIDTH + x1], fx),
    mix(map[(y + 1) * WIDTH + x0], map[(y + 1) * WIDTH + x1], fx),
    fy
  );
}
export function cached(map, p, radius = BASE_RADIUS) {
  return merge(p, sample(map, direction(p, radius)), radius);
}
export function slopeBound(map, radius = BASE_RADIUS) {
  let bound = 0,
    at = null;
  for (let y = 0; y < ROWS - 1; y++) {
    const a = (y / (ROWS - 1)) * 2 - 1,
      b = ((y + 1) / (ROWS - 1)) * 2 - 1,
      sa = Math.sqrt(Math.max(1 - a * a, 0)),
      sb = Math.sqrt(Math.max(1 - b * b, 0));
    const sy = a <= 0 && b >= 0 ? 1 : Math.max(sa, sb);
    for (let x = 0; x < WIDTH; x++) {
      const nx = (x + 1) % WIDTH,
        aa = map[y * WIDTH + x],
        ab = map[y * WIDTH + nx],
        ba = map[(y + 1) * WIDTH + x],
        bb = map[(y + 1) * WIDTH + nx];
      const dx =
        (Math.max(sa > 0 ? Math.abs(ab - aa) / sa : 0, sb > 0 ? Math.abs(bb - ba) / sb : 0) * WIDTH) /
        (2 * Math.PI * radius);
      const dy = (Math.max(Math.abs(ba - aa), Math.abs(bb - ab)) * (ROWS - 1) * 0.5 * sy) / radius;
      const value = Math.hypot(dx, dy);
      if (value > bound) {
        bound = value;
        at = [x, y];
      }
    }
  }
  const transition = blendBound(map, radius).extraSlope;
  return { raw: bound, withProtectedBlend: bound + transition, runtimeBound: (bound + transition) * 1.01 + 0.001, at };
}
// Bilinear values stay within their four corners. Include every cell touching the transition cap.
export function blendBound(map, radius = BASE_RADIUS) {
  const low = Math.cos(650 / radius), high = Math.cos(450 / radius);
  let difference = 0, at = null;
  for (let y = 0; y < ROWS - 1; y++) {
    const a = y / (ROWS - 1) * 2 - 1, b = (y + 1) / (ROWS - 1) * 2 - 1;
    if (a > high || b < low) continue;
    for (let x = 0; x < WIDTH; x++) {
      const next = (x + 1) % WIDTH;
      const largest = Math.max(Math.abs(map[y * WIDTH + x] + 32), Math.abs(map[y * WIDTH + next] + 32),
        Math.abs(map[(y + 1) * WIDTH + x] + 32), Math.abs(map[(y + 1) * WIDTH + next] + 32));
      if (largest > difference) { difference = largest; at = [x, y]; }
    }
  }
  return { maximumHeightDifference: difference, extraSlope: difference * 1.5 / 200, at };
}
export function coverage(map, threshold, width = 2048, rows = 1024) {
  let land = 0,
    minimum = Infinity,
    maximum = -Infinity;
  for (let y = 0; y < rows; y++) {
    const v = ((y + 0.5) / rows) * 2 - 1,
      h = Math.sqrt(1 - v * v);
    for (let x = 0; x < width; x++) {
      const a = ((x + 0.5) / width - 0.5) * 2 * Math.PI,
        d = [Math.cos(a) * h, v, Math.sin(a) * h],
        p = chart(d);
      const height = merge(p, map ? sample(map, d) : rawHeight(fields(d), threshold));
      if (height > 0) land++;
      minimum = Math.min(minimum, height);
      maximum = Math.max(maximum, height);
    }
  }
  return {
    samples: width * rows,
    land,
    landFraction: land / (width * rows),
    waterFraction: 1 - land / (width * rows),
    minimum,
    maximum
  };
}
// Coarse topology diagnostic, separate from the high-resolution area measurement.
export function connectivity(map, width = 512, rows = 256) {
  const mask = new Uint8Array(width * rows), queue = new Uint32Array(mask.length);
  let land = 0;
  for (let y = 0; y < rows; y++) for (let x = 0; x < width; x++) {
    const vertical = (y + 0.5) / rows * 2 - 1;
    const horizontal = Math.sqrt(1 - vertical * vertical);
    const longitude = ((x + 0.5) / width - 0.5) * Math.PI * 2;
    const d = [Math.cos(longitude) * horizontal, vertical, Math.sin(longitude) * horizontal];
    if (merge(chart(d), sample(map, d)) > 0) { mask[y * width + x] = 1; land++; }
  }
  const poleLand = [cached(map, [Math.PI * BASE_RADIUS, 0]) > 0, cached(map, [0, 0]) > 0];
  const components = [];
  for (let seed = 0; seed < mask.length; seed++) {
    if (mask[seed] !== 1) continue;
    let head = 0, tail = 0;
    const add = index => { if (mask[index] === 1) { mask[index] = 2; queue[tail++] = index; } };
    add(seed);
    const visitedPole = [false, false];
    while (head < tail) {
      const index = queue[head++], x = index % width, y = Math.floor(index / width);
      add(y * width + (x + width - 1) % width);
      add(y * width + (x + 1) % width);
      if (y > 0) add(index - width);
      if (y + 1 < rows) add(index + width);
      // Dry pole points connect all dry cells on that edge regardless of longitude.
      const pole = y === 0 ? 0 : y === rows - 1 ? 1 : -1;
      if (pole >= 0 && poleLand[pole] && !visitedPole[pole]) {
        visitedPole[pole] = true;
        for (let px = 0; px < width; px++) add(y * width + px);
      }
    }
    components.push(tail);
  }
  components.sort((a, b) => b - a);
  return {
    width, rows, connectivity: 'Four-neighbor; longitude wraps; dry poles connect edge cells.',
    components: components.length,
    componentsAtLeastFourCells: components.filter(size => size >= 4).length,
    largest: components.slice(0, 12).map(cells => ({ cells, globeFraction: cells / mask.length, landFraction: cells / land }))
  };
}
function gentle(map) {
  for (let z = -2200; z <= 2200; z += 20)
    for (let x = -2200; x <= 2200; x += 20) {
      const r = Math.hypot(x, z);
      if (r < 700 || r > 2500) continue;
      const h = cached(map, [x, z]);
      if (h < 3 || h > 18) continue;
      const heights = [];
      for (let i = 0; i < 12; i++)
        heights.push(
          cached(map, [x + Math.cos((i * Math.PI) / 6) * 10, z + Math.sin((i * Math.PI) / 6) * 10])
        );
      const range = Math.max(...heights) - Math.min(...heights);
      if (range < 1.25) return { x, z, height: h, footprintRadius: 10, heightRange: range };
    }
  return null;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const source = fs.readFileSync(path.join(here, '../Code/PlanetGeography.gs'), 'utf8');
  let threshold = Number(/DefaultSeaThreshold = ([\d.]+)f/.exec(source)[1]);
  if (process.argv.includes('--calibrate')) {
    const values = [];
    let fixedLand = 0;
    const width = 1024,
      rows = 512;
    for (let y = 0; y < rows; y++) {
      const v = ((y + 0.5) / rows) * 2 - 1,
        h = Math.sqrt(1 - v * v);
      for (let x = 0; x < width; x++) {
        const a = ((x + 0.5) / width - 0.5) * Math.PI * 2,
          d = [Math.cos(a) * h, v, Math.sin(a) * h],
          p = chart(d),
          s = Math.hypot(...p);
        if (s < 450) {
          if (merge(p, -40) > 0) fixedLand++;
        } else values.push({ ...fields(d), fade: smooth(450, 650, s) });
      }
    }
    let lo = 0,
      hi = 0.4;
    for (let k = 0; k < 22; k++) {
      const mid = (lo + hi) * 0.5;
      let land = fixedLand;
      for (const f of values) if (mix(-32, rawHeight(f, mid), f.fade) > 0) land++;
      if (land / (width * rows) > 0.29) lo = mid;
      else hi = mid;
    }
    threshold = +(0.5 * (lo + hi)).toFixed(8);
  }
  const map = bake(threshold),
    result = {
      threshold,
      baseRadius: BASE_RADIUS,
      projection: 'Equal-area midpoint samples; actual protected island and 450-650 m blend included.',
      cachedCoverage: coverage(map, threshold),
      cachedSlopeBound: slopeBound(map),
      cachedBlendBound: blendBound(map),
      landConnectivity: connectivity(map),
      gentleLanding: gentle(map)
    };
  const out = path.resolve(here, '../../../tests/out/geography');
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'calibration.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
}
