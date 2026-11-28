// Offline ephemeris preparation. Runtime only interpolates these parent-relative tracks on the GPU.
// This is a periodic two-body approximation at the catalog epoch, not a numerical JPL ephemeris.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const CELL = 1024;
export const WIDTH = 2048;
export const SAMPLE_BITS = 13;
export const SAMPLES = 1 << SAMPLE_BITS;
const TAU = 2 * Math.PI;
const DEG = Math.PI / 180;
const add = (a, b) => a.map((v, i) => v + b[i]);
const sub = (a, b) => a.map((v, i) => v - b[i]);
const mul = (a, s) => a.map(v => v * s);
const dot = (a, b) => a.reduce((v, x, i) => v + x * b[i], 0);
const cross = (a, b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
const unit = a => mul(a, 1 / Math.hypot(...a));

export function split(p) {
  const sector = p.map(v => Math.floor((v + CELL * .5) / CELL));
  return { sector, offset: p.map((v, i) => v - sector[i] * CELL) };
}

function kepler(orbit, phase, scale) {
  const a = orbit.semiMajorAxisKm * scale;
  const e = orbit.eccentricity;
  const mean = orbit.meanAnomalyDeg * DEG + phase * TAU;
  let eccentric = mean;
  for (let i = 0; i < 16; i++) {
    const step = (eccentric - e * Math.sin(eccentric) - mean) / (1 - e * Math.cos(eccentric));
    eccentric -= step;
    if (Math.abs(step) < 1e-14) break;
  }
  const n = orbit.ascendingNodeDeg * DEG, w = orbit.argumentPeriapsisDeg * DEG, inc = orbit.inclinationDeg * DEG;
  const P = [Math.cos(n)*Math.cos(w)-Math.sin(n)*Math.sin(w)*Math.cos(inc), Math.sin(n)*Math.cos(w)+Math.cos(n)*Math.sin(w)*Math.cos(inc), Math.sin(w)*Math.sin(inc)];
  const Q = [-Math.cos(n)*Math.sin(w)-Math.sin(n)*Math.cos(w)*Math.cos(inc), -Math.sin(n)*Math.sin(w)+Math.cos(n)*Math.cos(w)*Math.cos(inc), Math.cos(w)*Math.sin(inc)];
  const root = Math.sqrt(1-e*e), c = Math.cos(eccentric), s = Math.sin(eccentric);
  return {
    position: add(mul(P, a*(c-e)), mul(Q, a*root*s)),
    // Derivative with respect to a complete orbital cycle, not elapsed seconds.
    tangent: mul(add(mul(P, -a*s), mul(Q, a*root*c)), TAU/(1-e*c))
  };
}

export function prepareCatalog(catalog) {
  const bodies = [catalog.sun, ...catalog.planets, ...catalog.moons];
  const scale = catalog.scalePolicy.gameMetersPerPhysicalKm;
  const indexes = new Map(bodies.map((b, i) => [b.id, i]));
  if (indexes.size !== bodies.length) throw new Error('Duplicate catalog body ID');
  const earthIndex = indexes.get(399);
  if (earthIndex === undefined) throw new Error('The home Earth body is missing');
  const rawToYUp = v => [v[0], v[2], -v[1]];
  const earthRaw = kepler(bodies[earthIndex].orbit, 0, scale*catalog.scalePolicy.planetOrbitExtraDistanceFactor).position;
  const from = unit(mul(rawToYUp(earthRaw), -1)), to = unit([.7907, .3796, .4805]);
  const axis = cross(from, to), cosine = dot(from, to);
  // One rigid coordinate rotation preserves every orbit inclination and the original island's dawn light.
  const rotate = v => {
    v = rawToYUp(v);
    return add(add(v, cross(axis, v)), mul(cross(axis, cross(axis, v)), 1/(1+cosine)));
  };
  const tracks = bodies.map((body, index) => {
    const parent = body.parentId === null ? -1 : indexes.get(body.parentId);
    if (parent === undefined) throw new Error(`Missing parent for ${body.name}`);
    const distanceFactor = parent === 0 ? catalog.scalePolicy.planetOrbitExtraDistanceFactor : catalog.scalePolicy.moonOrbitExtraDistanceFactor;
    const period = body.orbit ? (body.orbit.periodSeconds ?? body.siderealOrbitalPeriodYears*365.25*86400) : 0;
    if (body.orbit && (!(period > 0) || !(body.orbit.eccentricity >= 0 && body.orbit.eccentricity < 1))) throw new Error(`Invalid orbit for ${body.name}`);
    const evaluate = phase => {
      if (!body.orbit) return { position: [0,0,0], tangent: [0,0,0] };
      const k = kepler(body.orbit, phase, scale*distanceFactor);
      return { position: rotate(k.position), tangent: rotate(k.tangent) };
    };
    const pole = body.axialOrientation?.northPoleEclipticJ2000;
    // The sidereal rotation (IAU pole, signed: Venus and Uranus turn backwards). Moons without one turn synchronously.
    const rotationDays = body.siderealRotationDaysSigned ?? (body.orbit && parent > 0 ? period / 86400 : 0);
    const spin = rotationDays ? 1 / (rotationDays * 86400) : 0;
    return { body, index, parent, period, evaluate, spin, axis: Array.isArray(pole) ? unit(rotate(pole)) : [0,1,0] };
  });
  for (const track of tracks) {
    let parent = track.parent;
    for (let guard = 0; parent >= 0; guard++) {
      if (guard >= tracks.length || parent === track.index) throw new Error(`Orbit parent cycle at ${track.body.name}`);
      parent = tracks[parent].parent;
    }
  }
  const absoluteAt = (index, phase = 0) => {
    let p = [0,0,0];
    for (let guard=0; index>=0 && guard<tracks.length; guard++) {
      p = add(p, tracks[index].evaluate(phase).position);
      index = tracks[index].parent;
    }
    return p;
  };
  const origin = add(absoluteAt(earthIndex), [0, bodies[earthIndex].gameRadiusMeters, 0]);
  return { tracks, earthIndex, origin, absoluteAt, coordinateBasis: [[1,0,0],[0,1,0],[0,0,1]].map(rotate) };
}

export function bake(catalog) {
  const prepared = prepareCatalog(catalog), { tracks } = prepared;
  const headerTexels = 1 + tracks.length*2;
  const texelCount = headerTexels + tracks.reduce((n,t) => n + (t.period > 0 ? SAMPLES*5 : 0), 0);
  const height = Math.ceil(texelCount/WIDTH);
  if (height > 16384) throw new Error('Orbit texture exceeds the portable image dimension limit');
  const data = new Float32Array(WIDTH*height*4);
  const put = (i, v) => data.set(v, i*4);
  put(0, [314159, 1, tracks.length, CELL]);
  let cursor = headerTexels;
  const directory = [];
  for (const t of tracks) {
    const start = t.period > 0 ? cursor : 0;
    put(1+t.index*2, [t.parent, start, t.period > 0 ? 1/t.period : 0, SAMPLE_BITS]);
    put(2+t.index*2, [t.body.id, t.body.gameRadiusMeters, t.period, t.spin]);
    if (t.period > 0) for (let i=0; i<SAMPLES; i++) {
      const a = t.evaluate(i/SAMPLES), b = t.evaluate(((i+1)%SAMPLES)/SAMPLES);
      const p = split(a.position);
      put(cursor++, [...p.sector, 0]);
      put(cursor++, [...p.offset, 0]);
      put(cursor++, [...sub(b.position, a.position), 0]);
      put(cursor++, [...mul(a.tangent, 1/SAMPLES), 0]);
      put(cursor++, [...mul(b.tangent, 1/SAMPLES), 0]);
    }
    directory.push({ name:t.body.name, id:t.body.id, orbitIndex:t.index, parentIndex:t.parent,
      radius:t.body.gameRadiusMeters, periodSeconds:t.period, siderealRotationSeconds:t.spin ? 1/t.spin : 0, segmentStart:start,
      initialCenter:sub(prepared.absoluteAt(t.index), prepared.origin), axis:t.axis });
  }
  const bytes = Buffer.alloc(8 + data.byteLength);
  bytes.writeInt32LE(WIDTH, 0); bytes.writeInt32LE(height, 4);
  for(let i=0;i<data.length;i++) bytes.writeFloatLE(data[i], 8+i*4);
  return { bytes, data, prepared, manifest:{ schema:1, interpolation:'periodic parent-relative cubic Hermite',
    approximation:'Two-body orbit elements frozen at catalog epoch; no runtime N-body integration.',
    epochJulianDateTdb:catalog.scalePolicy.epochJulianDateTdb, width:WIDTH, height, cellSize:CELL,
    samplesPerOrbit:SAMPLES, sampleBits:SAMPLE_BITS, homeOrbitIndex:prepared.earthIndex,
    coordinateBasisEclipticToCanonical:prepared.coordinateBasis, initialOrigin:split(prepared.origin), bodies:directory } };
}

// Float32 reference of the shader's interpolation, kept independent of the analytic orbital solver.
export function sampleTrack(data, index, phase) {
  const f = Math.fround;
  const read = i => Array.from(data.subarray(i*4, i*4+3));
  const header = (1+index*2)*4, start = data[header+1];
  if (start === 0) return { sector:[0,0,0], offset:[0,0,0] };
  const segment = ((phase%1+1)%1)*SAMPLES;
  const i = Math.floor(segment), u = f(segment-i), u2 = f(u*u), u3 = f(u2*u);
  const h01 = f(f(3*u2)-f(2*u3)), h10 = f(f(u3-f(2*u2))+u), h11 = f(u3-u2);
  const base = start+i*5, sector = read(base), residual = read(base+1), delta = read(base+2), ta = read(base+3), tb = read(base+4);
  const offset = residual.map((v,k) => f(v+f(f(f(delta[k]*h01)+f(ta[k]*h10))+f(tb[k]*h11))));
  for(let k=0;k<3;k++) { const carry=Math.floor(f(f(offset[k]+512)/CELL)); sector[k]+=carry; offset[k]=f(offset[k]-carry*CELL); }
  return { sector, offset };
}

export function verifyBake(result) {
  let maximumPositionError=0, worstBody='', checked=0, maximumSeamError=0;
  for (const t of result.prepared.tracks) {
    for (let i=0; i<300; i++) {
      const phase=(i*.6180339887498949)%1;
      const actual=sampleTrack(result.data,t.index,phase), expected=t.evaluate(phase).position;
      const error=Math.hypot(...actual.offset.map((v,k)=>v+actual.sector[k]*CELL-expected[k]));
      if(error>maximumPositionError) { maximumPositionError=error; worstBody=t.body.name; }
      checked++;
    }
    const a=sampleTrack(result.data,t.index,0), b=sampleTrack(result.data,t.index,1);
    maximumSeamError=Math.max(maximumSeamError,Math.hypot(...a.offset.map((v,k)=>v-b.offset[k]+(a.sector[k]-b.sector[k])*CELL)));
  }
  if (maximumPositionError > .015 || maximumSeamError !== 0) throw new Error(`Orbit precision failed: ${maximumPositionError}m at ${worstBody}, seam=${maximumSeamError}`);
  return { checked, maximumPositionErrorMeters:maximumPositionError, worstBody, maximumSeamErrorMeters:maximumSeamError };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const here=path.dirname(fileURLToPath(import.meta.url));
  const arg=name=>{const i=process.argv.indexOf(name);return i<0?undefined:process.argv[i+1];};
  const catalog=JSON.parse(fs.readFileSync(arg('--catalog')??path.join(here,'solar-system-data.json'),'utf8'));
  const out=path.resolve(arg('--out')??path.join(here,'../solar'));
  const result=bake(catalog), verification=verifyBake(result);
  fs.mkdirSync(out,{recursive:true});
  fs.writeFileSync(path.join(out,'orbits.bin'),result.bytes);
  fs.writeFileSync(path.join(out,'orbits.json'),JSON.stringify({...result.manifest,verification},null,2)+'\n');
  console.log(JSON.stringify({out,bytes:result.bytes.length,bodies:result.manifest.bodies.length,...verification},null,2));
}
