// The casino's aquariums, alive (Code/PalmAquarium.gs). For every tank of the scene (the Casino pack's
// SM_Prop_Fishtank_01 as casino-rooms/gaming-main.mjs places it) this makes:
//
//   nav/aquarium.bin            what is in the tank, for the fish to find their way by: a field of signed distances
//                               (metres, to the nearest of the rocks, corals, plants, the sand, the glass and the
//                               surface; below zero inside them) with the way out of each cell, and under it the places
//                               worth going to and each tank's fish, a texel each (the layout: FIELD below)
//   models/palmcity/aquarium_school_<n>.glb
//                               tank n's fish as one mesh: every fish at rest in a cell of its own of a grid that
//                               fills the water, nose along +Z. The component finds a vertex's fish by the cell it is
//                               modelled in and swims it from there.
//
// The fish are Synty's: the Office pack's tank fish (SM_Prop_Fish_01), in its own colours and in others of its own
// palette, and the sea fish the island already has (models/palmcity/fish_*.glb, Pirate Realm). populate.mjs calls
// aquariums(); run alone, this bakes and prints what it found:
//   node examples/palm-island/tools/aquarium.mjs [--preview out.ppm]
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.join(HERE, '..');
const CELL = 0.025, REACH = 0.3, COLUMNS = 8, POINTS = 48, ACROSS = 4, UP = 2;
export const KIND = { school: 0, cruise: 1, hover: 2, lurk: 3, rest: 4 };

// ---- reading ----
function readGlb(file) {
  const b = fs.readFileSync(file), jsonLength = b.readUInt32LE(12);
  const g = JSON.parse(b.toString('utf8', 20, 20 + jsonLength)), bin = b.subarray(20 + jsonLength + 8);
  const read = (i, per) => {
    const a = g.accessors[i], v = g.bufferViews[a.bufferView], at = (v.byteOffset || 0) + (a.byteOffset || 0), n = a.count * per;
    const float = a.componentType === 5126, out = float ? new Float32Array(n) : new Uint32Array(n), step = v.byteStride || 0;
    for (let k = 0; k < n; k++) {
      const o = step ? at + Math.floor(k / per) * step + (k % per) * 4 : at + k * (float || a.componentType === 5125 ? 4 : 2);
      out[k] = float ? bin.readFloatLE(o) : a.componentType === 5125 ? bin.readUInt32LE(o) : bin.readUInt16LE(o);
    }
    return out;
  };
  return g.meshes[0].primitives.map(p => {
    const m = g.materials[p.material], tex = m.pbrMetallicRoughness?.baseColorTexture;
    return { pos: read(p.attributes.POSITION, 3), nor: read(p.attributes.NORMAL, 3), uv: read(p.attributes.TEXCOORD_0, 2), ix: read(p.indices, 1),
      material: m, image: tex ? g.images[g.textures[tex.index].source].uri : null };
  });
}

function readPng(file) {
  const b = fs.readFileSync(file);
  let at = 8, w = 0, h = 0, type = 0, palette = null;
  const idat = [];
  while (at < b.length) {
    const n = b.readUInt32BE(at), tag = b.toString('latin1', at + 4, at + 8), data = b.subarray(at + 8, at + 8 + n);
    if (tag === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); type = data[9]; if (data[8] !== 8 || data[12]) throw new Error('png format ' + file); }
    else if (tag === 'PLTE') palette = data; else if (tag === 'IDAT') idat.push(data);
    at += 12 + n;
  }
  const bpp = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type], raw = zlib.inflateSync(Buffer.concat(idat)), stride = w * bpp, px = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[dst + x - bpp] : 0, u = y ? px[dst + x - stride] : 0, c = x >= bpp && y ? px[dst + x - stride - bpp] : 0;
      let v = raw[src + x];
      if (f === 1) v += a; else if (f === 2) v += u; else if (f === 3) v += (a + u) >> 1;
      else if (f === 4) { const p = a + u - c, pa = Math.abs(p - a), pb = Math.abs(p - u), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? u : c; }
      px[dst + x] = v;
    }
  }
  const rgb = new Uint8Array(w * h * 3);
  for (let i = 0; i < w * h; i++) {
    if (type === 0 || type === 4) rgb.fill(px[i * bpp], i * 3, i * 3 + 3);
    else if (type === 3) rgb.set(palette.subarray(px[i] * 3, px[i] * 3 + 3), i * 3);
    else rgb.set(px.subarray(i * bpp, i * bpp + 3), i * 3);
  }
  return { w, h, rgb };
}

/** A generator of the same numbers every time (mulberry32). */
function dice(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// ---- the tank: what of the model is casing, sand and decoration, and the water between ----
function tankParts(scale) {
  const tank = readGlb(path.join(ROOT, 'models', 'palmcity', 'main_fishtank.glb'))[0], glass = readGlb(path.join(ROOT, 'models', 'palmcity', 'main_fishtank__cut_glass.glb'))[0];
  // the glass is a box of panes: its inner faces are the second and the last but one of its coordinates along x and z
  const faces = axis => [...new Set(Array.from({ length: glass.pos.length / 3 }, (_, i) => glass.pos[i * 3 + axis].toFixed(4)))].map(Number).sort((a, b) => a - b);
  const gx = faces(0), gy = faces(1), gz = faces(2);
  if (gx.length !== 4 || gz.length !== 4) throw new Error('the tank glass is not the box of panes this expects');
  // the model's pieces (triangles joined by a shared corner)
  const n = tank.pos.length / 3, id = new Map(), of = new Int32Array(n);
  for (let i = 0; i < n; i++) { const k = `${tank.pos[i * 3].toFixed(4)},${tank.pos[i * 3 + 1].toFixed(4)},${tank.pos[i * 3 + 2].toFixed(4)}`; if (!id.has(k)) id.set(k, id.size); of[i] = id.get(k); }
  const parent = Int32Array.from({ length: id.size }, (_, i) => i);
  const find = a => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
  for (let t = 0; t < tank.ix.length; t += 3) { const a = find(of[tank.ix[t]]); parent[find(of[tank.ix[t + 1]])] = a; parent[find(of[tank.ix[t + 2]])] = a; }
  const pieces = new Map();
  for (let t = 0; t < tank.ix.length; t += 3) {
    const r = find(of[tank.ix[t]]);
    let p = pieces.get(r); if (!p) pieces.set(r, p = { tris: [], min: [1e9, 1e9, 1e9], max: [-1e9, -1e9, -1e9] });
    p.tris.push(t);
    for (let k = 0; k < 3; k++) for (let a = 0; a < 3; a++) { const v = tank.pos[tank.ix[t + k] * 3 + a]; p.min[a] = Math.min(p.min[a], v); p.max[a] = Math.max(p.max[a], v); }
  }
  let hood = Infinity;
  const sand = [], decor = [];
  for (const p of pieces.values()) {
    const wide = p.max[0] - p.min[0] > (gx[2] - gx[1]) * 0.9;
    if (wide && p.min[1] > (gy[0] + gy[gy.length - 1]) / 2) hood = Math.min(hood, p.min[1]);          // the hood: the water ends under it
    else if (wide && p.max[1] < gy[0] + 0.06) continue;                                                // the cabinet under the tank
    else if (wide) sand.push(...p.tris);
    else if (p.min[1] >= gy[0] - 0.05 && p.max[1] <= gy[gy.length - 1] + 0.05) decor.push(...p.tris);
  }
  if (!sand.length || !decor.length || !isFinite(hood)) throw new Error('the tank model has no sand, no decoration or no hood');
  const tri = list => { const out = new Float32Array(list.length * 9); list.forEach((t, k) => { for (let c = 0; c < 3; c++) for (let a = 0; a < 3; a++) out[k * 9 + c * 3 + a] = tank.pos[tank.ix[t + c] * 3 + a] * scale; }); return out; };
  return { sand: tri(sand), decor: tri(decor), min: [gx[1] * scale, gy[0] * scale, gz[1] * scale], max: [gx[2] * scale, (hood - 0.012) * scale, gz[2] * scale] };
}

/** The distance from every cell to the nearest of the triangles, no further than REACH. */
function distances(tris, grid) {
  const { nx, ny, nz, min } = grid, d = new Float32Array(nx * ny * nz).fill(REACH);
  for (let t = 0; t < tris.length; t += 9) {
    const ax = tris[t], ay = tris[t + 1], az = tris[t + 2], bx = tris[t + 3], by = tris[t + 4], bz = tris[t + 5], cx = tris[t + 6], cy = tris[t + 7], cz = tris[t + 8];
    const abx = bx - ax, aby = by - ay, abz = bz - az, acx = cx - ax, acy = cy - ay, acz = cz - az;
    const lo = a => Math.max(0, Math.floor((Math.min(tris[t + a], tris[t + 3 + a], tris[t + 6 + a]) - REACH - min[a]) / CELL));
    const hi = (a, m) => Math.min(m - 1, Math.floor((Math.max(tris[t + a], tris[t + 3 + a], tris[t + 6 + a]) + REACH - min[a]) / CELL));
    const x0 = lo(0), x1 = hi(0, nx), y0 = lo(1), y1 = hi(1, ny), z0 = lo(2), z1 = hi(2, nz);
    for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      const px = min[0] + (x + 0.5) * CELL, py = min[1] + (y + 0.5) * CELL, pz = min[2] + (z + 0.5) * CELL;
      // the nearest point of the triangle (Ericson, Real-Time Collision Detection 5.1.5)
      const apx = px - ax, apy = py - ay, apz = pz - az, d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
      let qx, qy, qz;
      if (d1 <= 0 && d2 <= 0) { qx = ax; qy = ay; qz = az; }
      else {
        const bpx = px - bx, bpy = py - by, bpz = pz - bz, d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
        if (d3 >= 0 && d4 <= d3) { qx = bx; qy = by; qz = bz; }
        else {
          const vc = d1 * d4 - d3 * d2;
          if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); qx = ax + abx * v; qy = ay + aby * v; qz = az + abz * v; }
          else {
            const cpx = px - cx, cpy = py - cy, cpz = pz - cz, d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
            if (d6 >= 0 && d5 <= d6) { qx = cx; qy = cy; qz = cz; }
            else {
              const vb = d5 * d2 - d1 * d6;
              if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); qx = ax + acx * w; qy = ay + acy * w; qz = az + acz * w; }
              else {
                const va = d3 * d6 - d5 * d4;
                if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / (d4 - d3 + d5 - d6); qx = bx + (cx - bx) * w; qy = by + (cy - by) * w; qz = bz + (cz - bz) * w; }
                else { const s = 1 / (va + vb + vc), v = vb * s, w = vc * s; qx = ax + abx * v + acx * w; qy = ay + aby * v + acy * w; qz = az + abz * v + acz * w; }
              }
            }
          }
        }
      }
      const far = Math.hypot(px - qx, py - qy, pz - qz), i = (y * nz + z) * nx + x;
      if (far < d[i]) d[i] = far;
    }
  }
  return d;
}

/** The tank's field and its places, in the tank's own metres from its corner (the scene's scale applied). */
function bakeTank(scale) {
  const parts = tankParts(scale), pad = 2;
  const min = parts.min.map(v => v - pad * CELL), n = parts.max.map((v, a) => Math.ceil((v - parts.min[a]) / CELL) + 2 * pad);
  const grid = { nx: n[0], ny: n[1], nz: n[2], min }, { nx, ny, nz } = grid, count = nx * ny * nz;
  const at = i => { const x = i % nx, z = Math.floor(i / nx) % nz, y = Math.floor(i / (nx * nz)); return [min[0] + (x + 0.5) * CELL, min[1] + (y + 0.5) * CELL, min[2] + (z + 0.5) * CELL]; };
  const sand = distances(parts.sand, grid), decor = distances(parts.decor, grid);
  // the glass and the surface: the water's box
  const glass = new Float32Array(count), solid = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const p = at(i);
    glass[i] = Math.min(p[0] - parts.min[0], parts.max[0] - p[0], p[2] - parts.min[2], parts.max[2] - p[2]);
    solid[i] = Math.min(sand[i], decor[i], glass[i], parts.max[1] - p[1], p[1] - parts.min[1]);
  }
  // the water: what can be reached from under the middle of the surface without passing through anything
  const open = new Uint8Array(count), block = CELL * 0.6;
  const seed = (Math.floor(ny - pad - 5) * nz + Math.floor(nz / 2)) * nx + Math.floor(nx / 2);
  if (solid[seed] < block) throw new Error('the tank has no open water under its surface');
  const queue = [seed]; open[seed] = 1;
  for (let q = 0; q < queue.length; q++) {
    const i = queue[q], x = i % nx, z = Math.floor(i / nx) % nz, y = Math.floor(i / (nx * nz));
    const step = (ok, j) => { if (ok && !open[j] && solid[j] >= block) { open[j] = 1; queue.push(j); } };
    step(x > 0, i - 1); step(x < nx - 1, i + 1); step(z > 0, i - nx); step(z < nz - 1, i + nx); step(y > 0, i - nx * nz); step(y < ny - 1, i + nx * nz);
  }
  // signed: below zero where the water does not reach, save the cells that touch it (the skin of whatever is there)
  const signed = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const x = i % nx, z = Math.floor(i / nx) % nz, y = Math.floor(i / (nx * nz));
    const wet = open[i] || (x > 0 && open[i - 1]) || (x < nx - 1 && open[i + 1]) || (z > 0 && open[i - nx]) || (z < nz - 1 && open[i + nx]) || (y > 0 && open[i - nx * nz]) || (y < ny - 1 && open[i + nx * nz]);
    signed[i] = wet ? Math.max(solid[i], 0) : -Math.max(Math.abs(solid[i]), CELL * 0.5);
  }
  const way = (f, i) => {
    const x = i % nx, z = Math.floor(i / nx) % nz, y = Math.floor(i / (nx * nz));
    const g = [f[x < nx - 1 ? i + 1 : i] - f[x > 0 ? i - 1 : i], f[y < ny - 1 ? i + nx * nz : i] - f[y > 0 ? i - nx * nz : i], f[z < nz - 1 ? i + nx : i] - f[z > 0 ? i - nx : i]];
    const l = Math.hypot(...g);
    return l > 1e-6 ? g.map(v => v / l) : [0, 1, 0];
  };
  // ---- the places: spread wide by taking the candidate furthest from those taken so far ----
  const spread = (list, want, roll) => {
    if (!list.length) return [];
    const taken = [list[Math.floor(roll() * list.length)]], far = list.map(() => Infinity);
    while (taken.length < Math.min(want, list.length)) {
      const last = at(taken[taken.length - 1]);
      let best = 0, bestFar = -1;
      list.forEach((i, k) => { const p = at(i); far[k] = Math.min(far[k], Math.hypot(p[0] - last[0], p[1] - last[1], p[2] - last[2])); if (far[k] > bestFar) { bestFar = far[k]; best = k; } });
      taken.push(list[best]);
    }
    return taken;
  };
  const roll = dice(7), cells = Array.from({ length: count }, (_, i) => i).filter(i => open[i]);
  const covered = i => { for (let j = i + nx * nz, k = 0; j < count && k < 18; j += nx * nz, k++) if (decor[j] < CELL) return true; return false; };
  const turnTo = i => { const g = way(decor, i); return Math.atan2(-g[0], -g[2]); };
  const openWater = spread(cells.filter(i => signed[i] >= 0.17), POINTS, roll).map(i => [...at(i), 0]);
  const hover = spread(cells.filter(i => decor[i] >= 0.1 && decor[i] <= 0.15 && glass[i] >= 0.16 && sand[i] >= 0.12 && signed[i] >= 0.09), POINTS, roll).map(i => [...at(i), turnTo(i)]);
  const low = cells.filter(i => sand[i] >= 0.06 && sand[i] <= 0.2 && decor[i] >= 0.07 && decor[i] <= 0.13 && glass[i] >= 0.1 && signed[i] >= 0.06);
  const lurk = [...spread(low.filter(covered), 8, roll), ...spread(low.filter(i => !covered(i)), 8, roll)].map(i => [...at(i), turnTo(i) + Math.PI]);
  const rest = spread(cells.filter(i => sand[i] >= 0.035 && sand[i] <= 0.06 && decor[i] >= 0.1 && glass[i] >= 0.12), 16, roll).map(i => [...at(i), roll() * Math.PI * 2]);
  for (const [name, list] of Object.entries({ openWater, hover, lurk, rest })) if (list.length < 4) throw new Error(`the tank has only ${list.length} places for ${name}`);
  return { grid, signed, way: i => way(signed, i), water: [parts.min, parts.max], wet: cells.length * CELL ** 3, places: [openWater, hover, lurk, rest], sandTop: Math.max(...Array.from({ length: parts.sand.length / 3 }, (_, k) => parts.sand[k * 3 + 1])) };
}

// ---- the fish ----
// [the model, its colours, how many, its sort, nose to tail (metres), how fast it goes (metres a second), how quickly it turns]
const SHOALS = [
  [['main_fish', null, 9, 'school', 0.1, 0.15, 3.2], ['main_fish', 'blue', 9, 'school', 0.085, 0.17, 3.6],
    ['fish_2', null, 1, 'cruise', 0.23, 0.13, 1.3], ['fish_5', null, 2, 'hover', 0.14, 0.06, 1.6], ['fish_4', null, 1, 'lurk', 0.19, 0.08, 1.8], ['fish_7', null, 1, 'rest', 0.16, 0.04, 1.2]],
  [['main_fish', 'red', 9, 'school', 0.095, 0.16, 3.4], ['main_fish', 'silver', 9, 'school', 0.08, 0.17, 3.6],
    ['fish_1', null, 1, 'cruise', 0.25, 0.14, 1.3], ['fish_5', null, 1, 'hover', 0.15, 0.06, 1.6], ['fish_6', null, 1, 'hover', 0.13, 0.05, 1.4], ['fish_3', null, 1, 'lurk', 0.18, 0.07, 1.8], ['fish_7', null, 1, 'rest', 0.15, 0.04, 1.2]],
];
// the tank fish in other colours of its own palette: what its body (orange) and its fins (yellow) become; its eye stays
const COLOURS = {
  blue: { body: [0.11, 0.36, 0.82], fins: [0.96, 0.8, 0.16] },
  red: { body: [0.78, 0.1, 0.1], fins: [0.95, 0.93, 0.88] },
  silver: { body: [0.8, 0.84, 0.88], fins: [0.9, 0.3, 0.1] },
};

const models = new Map(), sheets = new Map();
const model = name => { if (!models.has(name)) models.set(name, readGlb(path.join(ROOT, 'models', 'palmcity', name + '.glb'))[0]); return models.get(name); };
const sheet = uri => { if (!sheets.has(uri)) sheets.set(uri, readPng(path.join(ROOT, 'models', 'palmcity', uri))); return sheets.get(uri); };
/** Where on a palette sheet a colour is, as a uv: the middle of the most even patch nearest to it. */
function swatch(image, [r, g, b]) {
  const key = [r, g, b].map(v => Math.round(v * 255)).join(',');
  image.found ??= new Map();
  if (image.found.has(key)) return image.found.get(key);
  let best = null, bestCost = Infinity;
  for (let y = 3; y < image.h - 3; y += 2) for (let x = 3; x < image.w - 3; x += 2) {
    const k = (y * image.w + x) * 3, dr = image.rgb[k] / 255 - r, dg = image.rgb[k + 1] / 255 - g, db = image.rgb[k + 2] / 255 - b;
    let cost = dr * dr + dg * dg + db * db;
    if (cost >= bestCost) continue;
    for (const [ox, oy] of [[-3, 0], [3, 0], [0, -3], [0, 3]]) { const j = ((y + oy) * image.w + x + ox) * 3; cost += 0.5 * (Math.abs(image.rgb[j] - image.rgb[k]) + Math.abs(image.rgb[j + 1] - image.rgb[k + 1]) + Math.abs(image.rgb[j + 2] - image.rgb[k + 2])) / 255; }
    if (cost < bestCost) { bestCost = cost; best = [(x + 0.5) / image.w, (y + 0.5) / image.h]; }
  }
  image.found.set(key, best);
  return best;
}

function writeGlb(file, name, prims) {
  const parts = [], views = [], accessors = [], meshPrims = [], materials = [], images = [], textures = [];
  let at = 0;
  const push = (array, target) => { const b = Buffer.from(array.buffer, array.byteOffset, array.byteLength); views.push({ buffer: 0, byteOffset: at, byteLength: b.length, target }); parts.push(b); at += b.length; const pad = (4 - at % 4) % 4; if (pad) { parts.push(Buffer.alloc(pad)); at += pad; } return views.length - 1; };
  for (const p of prims) {
    const n = p.pos.length / 3, min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < p.pos.length; i++) { min[i % 3] = Math.min(min[i % 3], p.pos[i]); max[i % 3] = Math.max(max[i % 3], p.pos[i]); }
    const first = accessors.length;
    accessors.push({ bufferView: push(p.pos, 34962), componentType: 5126, count: n, type: 'VEC3', min, max }, { bufferView: push(p.nor, 34962), componentType: 5126, count: n, type: 'VEC3' },
      { bufferView: push(p.uv, 34962), componentType: 5126, count: n, type: 'VEC2' }, { bufferView: push(p.ix, 34963), componentType: 5125, count: p.ix.length, type: 'SCALAR' });
    images.push({ uri: p.image }); textures.push({ source: images.length - 1, sampler: 0 });
    materials.push({ ...p.material, pbrMetallicRoughness: { ...p.material.pbrMetallicRoughness, baseColorTexture: { index: textures.length - 1 } } });
    meshPrims.push({ attributes: { POSITION: first, NORMAL: first + 1, TEXCOORD_0: first + 2 }, indices: first + 3, material: materials.length - 1 });
  }
  const json = { asset: { version: '2.0', generator: 'aquarium.mjs' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name, mesh: 0 }], meshes: [{ name, primitives: meshPrims }],
    materials, textures, samplers: [{ magFilter: 9729, minFilter: 9987 }], images, buffers: [{ byteLength: at }], bufferViews: views, accessors };
  let text = Buffer.from(JSON.stringify(json));
  text = Buffer.concat([text, Buffer.alloc((4 - text.length % 4) % 4, 0x20)]);
  const body = Buffer.concat(parts), head = Buffer.alloc(20), mid = Buffer.alloc(8);
  head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + text.length + body.length, 8); head.writeUInt32LE(text.length, 12); head.writeUInt32LE(0x4e4f534a, 16);
  mid.writeUInt32LE(body.length, 0); mid.writeUInt32LE(0x004e4942, 4);
  fs.writeFileSync(file, Buffer.concat([head, text, mid, body]));
}

/** Tank n's fish: the mesh of them at rest and who each is. */
function shoal(n, tank) {
  const roll = dice(101 + n * 37), fish = [];
  let school = 0;
  for (const [name, colours, count, sort, length, speed, turn] of SHOALS[n % SHOALS.length]) {
    for (let k = 0; k < count; k++) fish.push({ name, colours, kind: KIND[sort], length: length * (0.9 + 0.2 * roll()), speed: speed * (0.92 + 0.16 * roll()), turn, school: sort === 'school' ? school : -1 });
    if (sort === 'school') school++;
  }
  const deep = Math.ceil(fish.length / (ACROSS * UP)), [lo, hi] = tank.water, floor = tank.sandTop + 0.02;
  const cell = [(hi[0] - lo[0]) / ACROSS, (hi[1] - floor) / UP, (hi[2] - lo[2]) / deep], restMin = [lo[0], floor, lo[2]];
  // the big ones first: they take the cells along the grid's edges last, so the mesh's bounds are the water's
  const byImage = new Map();
  fish.forEach((f, k) => {
    const m = model(f.name), size = [0, 1, 2].map(a => { let mn = Infinity, mx = -Infinity; for (let i = a; i < m.pos.length; i += 3) { mn = Math.min(mn, m.pos[i]); mx = Math.max(mx, m.pos[i]); } return [mn, mx]; });
    const s = f.length / (size[2][1] - size[2][0]), mid = size.map(([a, b]) => (a + b) / 2);
    f.girth = Math.max(size[0][1] - size[0][0], (size[1][1] - size[1][0]) * 0.6) * s * 0.5 + 0.008;
    f.half = (size[1][1] - size[1][0]) * s * 0.5;
    if (f.length > cell[2] - 0.01 || (size[1][1] - size[1][0]) * s > cell[1] - 0.01 || (size[0][1] - size[0][0]) * s > cell[0] - 0.01) throw new Error(`${f.name} does not fit a cell of the rest grid`);
    const ix = k % ACROSS, iy = Math.floor(k / ACROSS) % UP, iz = Math.floor(k / (ACROSS * UP));
    const centre = [restMin[0] + (ix + 0.5) * cell[0], restMin[1] + (iy + 0.5) * cell[1], restMin[2] + (iz + 0.5) * cell[2]];
    let into = byImage.get(m.image); if (!into) byImage.set(m.image, into = { pos: [], nor: [], uv: [], ix: [], material: m.material, image: m.image });
    const first = into.pos.length / 3, image = COLOURS[f.colours] ? sheet(m.image) : null;
    for (let i = 0; i < m.pos.length / 3; i++) {
      for (let a = 0; a < 3; a++) { into.pos.push((m.pos[i * 3 + a] - mid[a]) * s + centre[a]); into.nor.push(m.nor[i * 3 + a]); }
      let u = m.uv[i * 2], v = m.uv[i * 2 + 1];
      if (image) {
        const k3 = (Math.min(image.h - 1, Math.floor((v - Math.floor(v)) * image.h)) * image.w + Math.min(image.w - 1, Math.floor((u - Math.floor(u)) * image.w))) * 3;
        const r = image.rgb[k3] / 255, g = image.rgb[k3 + 1] / 255, b = image.rgb[k3 + 2] / 255, bright = Math.max(r, g, b);
        if (bright > 0.3 && bright - Math.min(r, g, b) > 0.15) {
          // the fins are the yellow of it (more green in them than in the body's orange); the shade it had is kept
          const to = COLOURS[f.colours][g > r * 0.72 ? 'fins' : 'body'], shade = 0.75 + 0.25 * Math.min(1, bright / 0.9);
          [u, v] = swatch(image, to.map(c => c * shade));
        }
      }
      into.uv.push(u, v);
    }
    for (const i of m.ix) into.ix.push(first + i);
  });
  const prims = [...byImage.values()].map(p => ({ pos: new Float32Array(p.pos), nor: new Float32Array(p.nor), uv: new Float32Array(p.uv), ix: new Uint32Array(p.ix), material: p.material, image: p.image }));
  return { fish, prims, restMin, cell, deep };
}

/**
 * Every tank of the scene gets its fish: the field and the meshes are written, and the scene gets a mesh and an entity
 * a tank (ids from `id`). Returns what it made, for whoever prints it.
 */
export function aquariums({ scene, id = 716000 }) {
  const tanks = scene.entities.filter(e => e.mesh === 'main_fishtank');
  if (!tanks.length) return null;
  const scale = tanks[0].scale?.[0] ?? 1;
  for (const t of tanks) {
    if ((t.scale ?? [1, 1, 1]).some(s => Math.abs(s - scale) > 1e-6)) throw new Error('the tanks are not all of one size: ' + t.name);
    if (t.rotation && (Math.abs(t.rotation[3]) < 0.999999)) throw new Error('a turned tank: ' + t.name + ' (the fish swim in the island\'s own axes)');
  }
  const tank = bakeTank(scale), { nx, ny, nz } = tank.grid, rows = Math.ceil(ny / COLUMNS);
  const shoals = tanks.map((_, n) => shoal(n, tank));
  // FIELD: the field's slices (one a height, COLUMNS across), then the places (four rows), then two rows a tank
  const width = Math.max(COLUMNS * nx, 64), placesRow = rows * nz, rosterRow = placesRow + tank.places.length, height = rosterRow + 2 * tanks.length;
  const data = new Float32Array(width * height * 4);
  for (let i = 0; i < nx * ny * nz; i++) {
    const x = i % nx, z = Math.floor(i / nx) % nz, y = Math.floor(i / (nx * nz)), o = ((Math.floor(y / COLUMNS) * nz + z) * width + (y % COLUMNS) * nx + x) * 4;
    data.set([...tank.way(i), tank.signed[i]], o);
  }
  tank.places.forEach((list, row) => list.forEach((p, k) => data.set([p[0], p[1], p[2], p[3]], ((placesRow + row) * width + k) * 4)));
  shoals.forEach((s, n) => s.fish.forEach((f, k) => {
    data.set([f.kind, f.length, f.speed, f.school], ((rosterRow + n * 2) * width + k) * 4);
    data.set([f.girth, f.turn, f.half, 0], ((rosterRow + n * 2 + 1) * width + k) * 4);
  }));
  const head = Buffer.alloc(8); head.writeInt32LE(width, 0); head.writeInt32LE(height, 4);
  fs.mkdirSync(path.join(ROOT, 'nav'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'nav', 'aquarium.bin'), Buffer.concat([head, Buffer.from(data.buffer)]));
  tanks.forEach((t, n) => {
    const s = shoals[n], mesh = `aquarium_school_${n + 1}`;
    writeGlb(path.join(ROOT, 'models', 'palmcity', mesh + '.glb'), mesh, s.prims);
    if (!scene.meshes.some(m => m.name === mesh)) scene.meshes.push({ name: mesh, gltf: `models/palmcity/${mesh}.glb` });
    scene.entities.push({ id: id + n, name: t.name + ' / fish', mesh, castShadows: true, position: t.position.slice(), rotation: [0, 0, 0, 1], scale: [1, 1, 1], editorId: `populated:${t.name}:fish`,
      components: [{ type: 'PalmAquarium', Field: 'nav/aquarium.bin', Origin: t.position.slice(), FieldMin: tank.grid.min, Cell: CELL, Nx: nx, Ny: ny, Nz: nz, Columns: COLUMNS,
        PlacesRow: placesRow, Open: tank.places[0].length, Hover: tank.places[1].length, Lurk: tank.places[2].length, Rest: tank.places[3].length,
        Roster: rosterRow + n * 2, Count: s.fish.length, Schools: s.fish.reduce((m, f) => Math.max(m, f.school + 1), 0),
        WaterMin: [tank.water[0][0], tank.sandTop, tank.water[0][2]], WaterMax: tank.water[1], RestMin: s.restMin, RestCell: s.cell, RestAcross: ACROSS, RestUp: UP, Seed: 1 + n * 977 }] });
  });
  return { tank, shoals, width, height };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const scene = JSON.parse(fs.readFileSync(path.join(ROOT, 'scene.json'), 'utf8'));
  const made = aquariums({ scene });
  if (!made) throw new Error('the scene has no tank');
  const { tank, shoals, width, height } = made, { nx, ny, nz } = tank.grid;
  console.log(`the water: ${tank.water[0].map(v => v.toFixed(3)).join(' ')} .. ${tank.water[1].map(v => v.toFixed(3)).join(' ')} m, ${(tank.wet * 1000).toFixed(0)} litres open, the sand up to ${tank.sandTop.toFixed(3)}`);
  console.log(`the field: ${nx} x ${ny} x ${nz} cells of ${CELL * 1000} mm in ${width} x ${height} texels; places: ${tank.places.map(p => p.length).join(', ')} (open water, by the decoration, low and under cover, on the sand)`);
  shoals.forEach((s, n) => console.log(`tank ${n + 1}: ${s.fish.length} fish, ${s.prims.reduce((t, p) => t + p.ix.length / 3, 0)} triangles, rest cells ${s.cell.map(v => v.toFixed(3)).join(' x ')} m (${ACROSS} x ${UP} x ${s.deep})`));
  const out = process.argv.indexOf('--preview');
  if (out >= 0) {
    // the field from the front, a slice a third of the way back and one two thirds: solid dark, the water by its distance, the places as dots
    const zs = [Math.floor(nz / 3), Math.floor(nz * 2 / 3)], w = nx * 4, h = ny * 4 * zs.length, px = Buffer.alloc(w * h * 3);
    zs.forEach((z, s) => { for (let y = 0; y < ny * 4; y++) for (let x = 0; x < w; x++) {
      const d = tank.signed[((ny - 1 - (y >> 2)) * nz + z) * nx + (x >> 2)], o = ((s * ny * 4 + y) * w + x) * 3;
      px.set(d < 0 ? [40, 30, 30] : [Math.round(40 + 600 * Math.min(d, 0.3)), Math.round(90 + 500 * Math.min(d, 0.3)), 230], o);
    } });
    tank.places.forEach((list, kind) => list.forEach(p => zs.forEach((z, s) => {
      if (Math.abs((p[2] - tank.grid.min[2]) / CELL - z) > nz / 6) return;
      const x = Math.round((p[0] - tank.grid.min[0]) / CELL * 4), y = Math.round((ny - (p[1] - tank.grid.min[1]) / CELL) * 4) + s * ny * 4;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (x + dx >= 0 && x + dx < w && y + dy >= 0 && y + dy < h) px.set([[255, 255, 255], [255, 220, 0], [255, 60, 60], [60, 255, 60]][kind], ((y + dy) * w + x + dx) * 3);
    })));
    fs.writeFileSync(process.argv[out + 1], Buffer.concat([Buffer.from(`P6\n${w} ${h}\n255\n`), px]));
    console.log(process.argv[out + 1]);
  }
}
