// CPU grazing-ray check against a dense 0.5 m reference, using the actual calibrated geography texture.
// This complements native visual checks; it does not claim to execute the generated terrain shader.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bake, cached, slopeBound, blendBound } from "../../examples/island-gs/tools/calibrate-geography.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const override = process.argv.find(x => x.startsWith("--source="))?.slice(9);
const source = fs.readFileSync(override || path.resolve(here, "../../examples/island-gs/Code/PlanetTerrain.gs"), "utf8");
const geography = fs.readFileSync(path.resolve(here, "../../examples/island-gs/Code/PlanetGeography.gs"), "utf8");
const patch = fs.readFileSync(path.resolve(here, "../../examples/island-gs/Code/PlanetTerrainPatch.gs"), "utf8");
const patchStart = Number(/TraceStart = ([\d.]+)f/.exec(patch)?.[1]);
const traceOnly = process.argv.includes("--trace-only");
const steps = Number(/for \( int i = 0; i < (\d+);/.exec(source)?.[1]);
const threshold = Number(/DefaultSeaThreshold = ([\d.]+)f/.exec(geography)?.[1]);
if (!steps || !threshold) throw Error("Cannot read production trace limit and geography threshold.");
const radius = 1300;
const map = bake(threshold);
const slope = (slopeBound(map).raw + blendBound(map).extraSlope) * 1.01 + .001;
const stepScale = .8 / Math.hypot(1, slope);
const imageHeight = Number(process.argv.find(x => x.startsWith("--height="))?.slice(9) || 1080);
const pixelAngle = 2 * Math.tan(36 * Math.PI / 180) / imageHeight;
const eyeHeight = Number(process.argv.find(x => x.startsWith("--eye="))?.slice(6) || 1.65);
const add = (a, b, scale = 1) => a.map((x, i) => x + b[i] * scale);
const dot = (a, b) => a.reduce((sum, x, i) => sum + x * b[i], 0);
const normalize = a => a.map(x => x / Math.hypot(...a));
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

function chart(p) {
  const q = [p[0], p[1] + radius, p[2]];
  const horizontal = Math.hypot(p[0], p[2]);
  const scale = horizontal > 1e-9 ? Math.atan2(horizontal, q[1]) * radius / horizontal : 1;
  return [p[0] * scale, Math.hypot(...q) - radius, p[2] * scale];
}

function distance(p) {
  const c = chart(p);
  return c[1] - (Math.hypot(c[0], c[2]) < 450 ? -40 : cached(map, [c[0], c[2]]));
}

function sphereSpan(origin, direction, height) {
  const b = dot(origin, direction) + radius * direction[1];
  const c = dot(origin, origin) + 2 * radius * origin[1] - height * (2 * radius + height);
  const discriminant = b * b - c;
  return discriminant < 0 ? null : [-b - Math.sqrt(discriminant), -b + Math.sqrt(discriminant)];
}

const result = { rays: 0, landHits: 0, meshCovered: 0, missedLand: 0, largestIterations: 0, largestDepthError: 0, iterationLimit: steps, imageHeight, eyeHeight, slopeBound: slope };
const failures = [];
for (let view = 0; view < 12; view++) {
  const angle = (view % 6) * Math.PI / 3;
  const up = normalize([Math.cos(angle), .35, Math.sin(angle)]);
  const surface = up.map((x, i) => x * radius - (i === 1 ? radius : 0));
  const surfaceChart = chart(surface);
  const cameraHeight = view < 6 ? 2000 : Math.max(cached(map, [surfaceChart[0], surfaceChart[2]]), 0) + eyeHeight;
  const origin = up.map((x, i) => x * (radius + cameraHeight) - (i === 1 ? radius : 0));
  const tangent = normalize([-up[2], 0, up[0]]);
  const forward = view < 6 ? up.map(x => -x) : normalize(add(tangent, up, -.12));
  const right = view < 6 ? tangent : normalize(cross(forward, up));
  const vertical = cross(right, forward);
  for (let y = -12; y <= 12; y++) {
    for (let x = -12; x <= 12; x++) {
      const ray = normalize(add(add(forward, right, x / 12 * .45), vertical, y / 12 * .45));
      const outer = sphereSpan(origin, ray, 121);
      const sea = sphereSpan(origin, ray, -.65);
      if (!outer) continue;
      const first = Math.max(.02, outer[0]);
      const last = sea && sea[0] > 0 ? Math.min(outer[1], sea[0]) : outer[1];
      if (last < first) continue;
      result.rays++;

      // Independent reference: uniformly scan the shell, rather than following the distance estimator.
      let reference = -1;
      for (let t = first; t <= last; t += .5) {
        if (distance(add(origin, ray, t)) <= 0) { reference = t; break; }
      }

      let traceStart = first;
      if (view >= 6 && !traceOnly) {
        const axis = Math.abs(up[1]) < .9 ? [0,1,0] : [0,0,1];
        const patchRight = normalize(cross(up, axis)), patchForward = normalize(cross(patchRight, up));
        const denominator = radius * Math.max(Math.abs(dot(ray, patchRight)), Math.abs(dot(ray, patchForward))) - patchStart * dot(ray, up);
        const exit = denominator > 0 ? patchStart * (radius + cameraHeight) / denominator : Infinity;
        traceStart = Math.max(traceStart, exit);
      }
      let t = traceStart, hit = -1, iterations = 0;
      for (; iterations < steps; iterations++) {
        if (t > last) break;
        const d = distance(add(origin, ray, t));
        const tolerance = Math.max(.025, Math.min(t * pixelAngle * .15, .5));
        if (d < tolerance) { hit = t; break; }
        if (t >= last) break;
        t = Math.min(t + Math.max(d * stepScale, tolerance * .5), last);
      }
      result.largestIterations = Math.max(result.largestIterations, iterations);
      if (reference < 0) continue;
      const point = chart(add(origin, ray, reference));
      if (Math.hypot(point[0], point[2]) < 450 || point[1] < -.6) continue;
      result.landHits++;
      // The separately GPU-verified triangle patch covers the inner conical window, with16m overlap.
      if (reference < traceStart && !traceOnly) { result.meshCovered++; continue; }
      if (hit < 0) {
        result.missedLand++;
        failures.push({ view, x, y, reference, iterations });
      } else result.largestDepthError = Math.max(result.largestDepthError, Math.abs(hit - reference));
    }
  }
}
console.log(JSON.stringify(result, null, 2));
if (result.landHits < 800 || result.missedLand) throw Error(`Global terrain missed dense-reference land rays: ${JSON.stringify(failures.slice(0, 8))}`);
console.log("PASS: raster coverage plus bounded distant traversal retains dense-reference hits from six orbital and six near-ground views.");
