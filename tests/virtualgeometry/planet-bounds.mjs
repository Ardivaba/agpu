import assert from 'node:assert/strict';

// Exercise the geometric guarantee, not a fixed list of outputs: every sampled
// point of a physical sphere and UV heightfield rectangle must remain inside its
// returned render-space sphere. The reference map uses polar coordinates directly.
const add = (a, b) => a.map((v, i) => v + b[i]);
const sub = (a, b) => a.map((v, i) => v - b[i]);
const mul = (a, s) => a.map(v => v * s);
const length = a => Math.hypot(...a);
const unit = a => mul(a, 1 / length(a));
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
let seed = 0x51be6287;
const random = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) / 4294967296; };
const direction = () => {
  const y = random() * 2 - 1, a = random() * Math.PI * 2;
  return [Math.sqrt(1 - y * y) * Math.cos(a), y, Math.sqrt(1 - y * y) * Math.sin(a)];
};
function map(point, physical, curvature) {
  const distance = length(point), h = distance - physical;
  if (curvature === physical) return sub(point, [0, physical, 0]);
  const horizontal = Math.hypot(point[0], point[2]);
  const theta = Math.atan2(horizontal, point[1]);
  const chart = horizontal > 1e-12 ? [point[0] / horizontal, point[2] / horizontal] : [1, 0];
  if (!curvature) return [chart[0] * theta * physical, h, chart[1] * theta * physical];
  const angle = theta * physical / curvature, radial = curvature + h;
  return [chart[0] * radial * Math.sin(angle), h - 2 * radial * Math.sin(angle / 2) ** 2, chart[1] * radial * Math.sin(angle)];
}
function sphereBound(centre, radius, physical, curvature) {
  const projected = map(centre, physical, curvature);
  if (curvature === physical) return { centre: projected, radius: radius * 1.0001 + .01 };
  const distance = length(centre), height = Math.abs(distance - physical) + radius;
  const whole = () => ({ centre: [0, 0, 0], radius: (height + Math.PI * physical * (curvature > 0 ? 1 + height / curvature : 1)) * 1.0001 + .01 });
  if (distance <= radius + .001) return whole();
  const theta = Math.atan2(Math.hypot(centre[0], centre[2]), centre[1]);
  const maxAngle = theta + Math.asin(clamp(radius / distance, 0, 1));
  if (maxAngle >= Math.PI - .0001) return whole();
  const angular = maxAngle < .001 ? 1.000001 : maxAngle / Math.sin(maxAngle);
  const inverse = Math.max(1, physical * angular / (distance - radius));
  const forward = curvature > 0 ? Math.max(1, 1 + height / curvature) : 1;
  return { centre: projected, radius: radius * inverse * forward * 1.0001 + .01 };
}
function octa(uv) {
  const x = uv[0] * 2 - 1, z = uv[1] * 2 - 1, y = 1 - Math.abs(x) - Math.abs(z);
  return unit(y >= 0 ? [x, y, z] : [(1 - Math.abs(z)) * (x >= 0 ? 1 : -1), y, (1 - Math.abs(x)) * (z >= 0 ? 1 : -1)]);
}
let points = 0, maxRatio = 0;
function enclosed(bound, p, label) {
  assert(Number.isFinite(bound.radius) && bound.radius >= 0 && bound.centre.every(Number.isFinite), label + ': non-finite bound');
  const distance = length(sub(p, bound.centre));
  assert(distance <= bound.radius + 1e-7, `${label}: point escaped by ${distance - bound.radius}`);
  maxRatio = Math.max(maxRatio, distance / bound.radius); points++;
}
for (let test = 0; test < 6000; test++) {
  const physical = 10 ** (-1 + random() * 5.5);
  const curvature = test % 3 === 0 ? 0 : test % 3 === 1 ? physical : physical * (1 + random() * 1000);
  const n = test % 10 === 0 ? unit([.00001, -1, .00001]) : direction();
  const centre = mul(n, physical * (.5 + random()));
  const radius = physical * 10 ** (-6 + random() * 6.2);
  const bound = sphereBound(centre, radius, physical, curvature);
  for (let sample = 0; sample < 48; sample++) {
    const point = add(centre, mul(direction(), radius * (sample % 2 ? 1 : random())));
    if (length(point) > 1e-9) enclosed(bound, map(point, physical, curvature), 'sphere ' + test);
  }
}
for (let test = 0; test < 4000; test++) {
  const lo = [random(), random()], hi = lo.map(v => v + random() * (1 - v));
  // Include narrow fold-crossing rectangles and atlas-edge cells deliberately.
  if (test % 4 === 0) { lo[0] = .5 - .0001; hi[0] = .5 + .0001; }
  if (test % 5 === 0) { lo[1] = 0; hi[1] = .001; }
  const uv = lo.map((v, i) => (v + hi[i]) / 2);
  const halfDiagonal = Math.hypot(hi[0] - lo[0], hi[1] - lo[1]) / 2;
  const physical = 10 ** (random() * 4.5), envelope = Math.min(120, physical * .3);
  const height = (random() * 2 - 1) * envelope;
  const gradient = [random() * envelope * 10, random() * envelope * 10];
  const variation = Math.min(2 * envelope, Math.hypot(...gradient) * halfDiagonal + .01);
  const centre = mul(octa(uv), physical + height);
  const radius = Math.min(2, 4 * Math.sqrt(3) * halfDiagonal) * (physical + envelope) + variation;
  const curvature = test % 3 === 0 ? 0 : test % 3 === 1 ? physical : physical * (1 + random() * 200);
  const bound = sphereBound(centre, radius, physical, curvature);
  for (let sample = 0; sample < 48; sample++) {
    const at = lo.map((v, i) => v + (hi[i] - v) * (sample < 4 ? ((sample >> i) & 1) : random()));
    const h = clamp(height + gradient[0] * (at[0] - uv[0]) + gradient[1] * (at[1] - uv[1]), -envelope, envelope);
    enclosed(bound, map(mul(octa(at), physical + h), physical, curvature), 'UV rectangle ' + test);
  }
}
function chartRelative(p, physical) {
  const distance = Math.hypot(p[0], p[2]), angle = distance / physical;
  const scale = distance > 1e-12 ? (physical + p[1]) * Math.sin(angle) / distance : 1 + p[1] / physical;
  return [p[0] * scale, (physical + p[1]) * Math.cos(angle), p[2] * scale];
}
for (let test = 0; test < 2000; test++) {
  const physical = 100 + random() * 10000, curvature = test % 3 === 0 ? 0 : test % 3 === 1 ? physical : physical * 50;
  const centre = [random() * 800 - 400, random() * 100 - 40, random() * 800 - 400];
  const radius = .01 + random() * 30, originY = centre[1] - random() * 30;
  const height = .05 + random() * 30, sway = random() * 3, strength = random() * 20;
  const wind = [random() * .2 - .1, random() * .2 - .1], coefficient = test % 2 ? 1.4 : .8;
  const drape = test % 4 === 0, chartCentre = [...centre];
  let chartRadius = radius;
  if (drape) {
    const low = Math.max(centre[1] - radius - originY, 0), high = Math.max(centre[1] + radius - originY, 0);
    chartCentre[1] = (low + high) / 2 + .012;
    chartRadius = Math.hypot(radius, 120 + (high - low) / 2);
  } else {
    const h = Math.max(centre[1] + radius - originY, 0) / Math.max(height, .1);
    const lean = Math.hypot(...wind) * coefficient * h * h * sway * Math.max(height, .3);
    const vertical = .25 * lean * lean / Math.max(height, .3);
    const flutter = Math.abs(.004 + .0015 * strength) * h * sway * Math.sqrt(2.36);
    chartRadius += Math.hypot(lean, vertical) + flutter;
  }
  const firstStretch = Math.max(1, 1 + (Math.abs(chartCentre[1]) + chartRadius) / physical);
  const bound = sphereBound(chartRelative(chartCentre, physical), chartRadius * firstStretch, physical, curvature);
  for (let sample = 0; sample < 48; sample++) {
    const p = add(centre, mul(direction(), radius * (sample % 2 ? random() : 1)));
    let q;
    if (drape) q = [p[0], (random() * 2 - 1) * 120 + Math.max(p[1] - originY, 0) + .012, p[2]];
    else {
      const h = Math.max(p[1] - originY, 0) / Math.max(height, .1);
      const lean = mul(wind, coefficient * h * h * sway * Math.max(height, .3));
      const flutter = Math.sin(random() * Math.PI * 2) * (.004 + .0015 * strength) * h * sway;
      q = add(p, [lean[0] + flutter, -.25 * length(lean) ** 2 / Math.max(height, .3) + flutter * .6, lean[1] - flutter]);
    }
    enclosed(bound, map(chartRelative(q, physical), physical, curvature), 'deformed prop ' + test);
  }
}
console.log(JSON.stringify({ passed: true, points, maxRadiusFraction: maxRatio, qualification: 'CPU geometric envelope sampling. GPU draw/culling integration requires the separate native rendering acceptance tests.' }));
