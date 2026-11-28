// Canonical organic excavation, kept numerically aligned with Code/CaveShelter.gs.
// Local metres: origin=floor datum, +Z inward. Default scene yaw180 maps +Z to world -Z.
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const centreX = z => .35 * Math.sin(.6 * z + .8) + .18 * Math.sin(1.4 * z - .7);
export const halfWidth = z => 3.65 + .55 * Math.sin(.72 * z + .5) + .22 * Math.sin(1.63 * z - 1);
export const shoulder = z => 1.95 + .3 * Math.sin(.73 * z + .4);
export const crown = z => 4.2 + .5 * Math.sin(.6 * z - .6) + .18 * Math.sin(1.4 * z + .7);
export const localFloor = (x, z) => (.045 * Math.sin(.72 * x + .35 * z) + .035 * Math.sin(1.27 * z - .33 * x)
  + .02 * Math.sin(1.5 * x - 1.1 * z)) * smoothstep(-10.5, -7, z);
const flankWidth = (y, z) => halfWidth(z) * (.88 + .12 * clamp(y / shoulder(z), 0, 1))
  + .18 * Math.sin(1.4 * z + .7 * y) + .1 * Math.sin(2.2 * z - 1.1 * y);
const leanCentre = (y, z) => centreX(z) + .08 * y * Math.sin(.5 * z);
export function wallX(side, y, z) {
  const v = Math.max(y - shoulder(z), 0) / (crown(z) - shoulder(z));
  return leanCentre(y, z) + side * flankWidth(y, z) * Math.sqrt(Math.max(0, 1 - v * v));
}
export const backZ = (x, y) => 3.4 + .45 * Math.sin(.78 * x + .5) + .25 * Math.sin(1.25 * y - .5 * x)
  - .13 * x * x - .09 * (y - 1.5) ** 2;
export function voidDistance(x, y, z) {
  if (Array.isArray(x)) [x, y, z] = x;
  const width = flankWidth(y, z), rise = crown(z) - shoulder(z);
  const arch = Math.hypot((x - leanCentre(y, z)) / width, Math.max(y - shoulder(z), 0) / rise);
  const sides = (arch - 1) * Math.min(width, rise) * .5;
  return Math.max(sides, (z - backZ(x, y)) * .45, (localFloor(x, z) - y) * .8, (-10.5 - z) * .8);
}
// Gradient points from the empty room into solid rock; move decals opposite it to offset into the room.
export function boundaryNormal(x, y, z) {
  const e = .002;
  const n = [voidDistance(x + e, y, z) - voidDistance(x - e, y, z),
    voidDistance(x, y + e, z) - voidDistance(x, y - e, z), voidDistance(x, y, z + e) - voidDistance(x, y, z - e)];
  const len = Math.hypot(...n) || 1;
  return n.map(v => v / len);
}
