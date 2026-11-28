// Authoring counterpart of Code/Isl.gs. Keep the shared collision/rendering height function in sync.
import { voidDistance } from "./cave-shape.mjs";
const fract = (x) => x - Math.floor(x);
function hash12(x, y) {
  let a = fract(x * 0.1031), b = fract(y * 0.1031), c = fract(x * 0.1031);
  const d = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33);
  a += d; b += d; c += d;
  return fract((a + b) * c);
}
const smooth = (t) => t * t * (3 - 2 * t);
function noise(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, ux = smooth(fx), uy = smooth(fy);
  const a = hash12(ix, iy), b = hash12(ix + 1, iy), c = hash12(ix, iy + 1), d = hash12(ix + 1, iy + 1);
  return (a + (b - a) * ux) * (1 - uy) + (c + (d - c) * ux) * uy;
}
function fbm(x, y, oct) {
  let s = 0, a = 0.5, n = 0;
  for (let i = 0; i < oct; i++) { s += a * noise(x, y); n += a; const nx = 1.6 * x - 1.2 * y, ny = 1.2 * x + 1.6 * y; x = nx; y = ny; a *= 0.5; }
  return s / n;
}
const sstep = (e0, e1, x) => { const t = Math.min(Math.max((x - e0) / (e1 - e0), 0), 1); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;
function height(x, y) {
  const qx = x * 0.0045, qy = y * 0.0045;
  const wx = fbm(qx + 1.7, qy + 9.2, 3) - 0.5, wy = fbm(qx + 8.3, qy + 2.8, 3) - 0.5;
  const r = Math.hypot(x + wx * 110, y * 1.25 + wy * 110);
  const d = r / 150;
  const hills = fbm(x * 0.011 + 4, y * 0.011 + 4, 5);
  const inland = 1 - sstep(0.12, 0.74, d);
  let h = mix(2.6, -2.2, sstep(0.58, 1, d));
  h += inland * inland * (3 + 30 * hills * hills);
  h -= 24 * sstep(1, 1.7, d);
  h += (fbm(x * 0.08, y * 0.08, 2) - 0.5) * 0.7 * sstep(1.05, 0.6, d);
  h += 14 * (1 - sstep(0.22, 1, Math.hypot((x + 28) / 48, (y + 12) / 28)));
  h += 7 * (1 - sstep(0.2, 1, Math.hypot((x - 30) / 30, (y + 64) / 22)));
  h -= 3.2 * (1 - sstep(0.35, 1, Math.hypot((x - 105) / 48, (y - 43) / 28))) * (1 - sstep(3, 5, h));
  const embankment = Math.hypot((x - 18) / 15, (y - 28) / 12);
  const crest = 16.8 + .38 * Math.sin(.19 * x + .6) * Math.sin(.23 * y - 1.1) + .16 * Math.sin(.37 * x - .21 * y);
  h = mix(h, Math.max(h, crest), 1 - sstep(0.35, 1, embankment));
  const approach = (1 - sstep(3.3, 5.5, Math.abs(x - 18))) * sstep(35.8, 39, y) * (1 - sstep(41.5, 45, y));
  h = mix(h, 10.2, approach);
  return h;
}
function pathDistance(x, y, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - ax - dx * t, y - ay - dy * t);
}
function clearing(x, y) {
  const d = Math.min(pathDistance(x,y,77,50,58,68),pathDistance(x,y,58,68,24,43),pathDistance(x,y,24,43,-20,5),pathDistance(x,y,-20,5,-19.5,-2.9),pathDistance(x,y,24,43,18,34));
  const trail = 1 - sstep(1.1, 2.4, d + (noise(x * .45, y * .45) - .5) * .5);
  const lookout = 1 - sstep(0, .8, Math.max(Math.abs(x + 19.5) - 1.6, Math.abs(y + 5) - 1.9) + (noise(x * .8, y * .8) - .5) * .12);
  return Math.max(trail, 1 - sstep(6.5, 9.5, Math.hypot(x - 58, y - 68)), 1 - sstep(0, 1.5, Math.max(Math.abs(x - 18) - 3.8, Math.abs(y - 38) - 3.5)), lookout);
}
// The authored CaveShelter at (18,10.2,31), facing into -Z; keep these dimensions with build-landing and CaveShelter.
function caveVoid(x, h, z) {
  return voidDistance(x - 18, h - 10.2, 31 - z);
}
const veg = (x, y, h) => sstep(3.2, 6, h + 2.5 * (fbm(x * 0.05, y * 0.05, 3) - 0.5)) * (1 - clearing(x, y)) * sstep(0, 0.18, caveVoid(x, h, y));
const slope = (x, y) => Math.hypot(height(x + 1, y) - height(x - 1, y), height(x, y + 1) - height(x, y - 1)) / 2;


export { height, veg, slope, sstep, mix };
