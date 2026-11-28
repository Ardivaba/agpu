#!/usr/bin/env node
// CPU replay of the procedural virtual-grid contract (scene_vg_select.glsl tiles + comp_codegen.c vertex snap).
// Selects a cut of the whole octahedral sphere with adversarial refine predicates, computes every drawn tile's
// neighbour-cut edge record exactly as the GPU does, snaps its boundary lattice points, and checks that the drawn
// surface is watertight: every boundary segment, identified through the octahedral border fold, is shared by
// exactly two tiles. Run: node tests/virtualgeometry/procedural-grid.mjs
import assert from 'node:assert/strict';

function run({ tile, levels, roots, refine, name }) {
  const maxK = Math.log2(tile);
  const code = (d, x, y) => `${d},${x},${y}`;
  // Traversal (stage TRAVERSE, kind 2): refine while the predicate holds, else draw.
  const drawn = [];
  const queue = [];
  for (let r = 0; r < roots * roots; r++) queue.push([0, r % roots, Math.floor(r / roots)]);
  while (queue.length) {
    const [d, x, y] = queue.pop();
    if (d + 1 < levels && refine(d, x, y)) for (let c = 0; c < 4; c++) queue.push([d + 1, 2 * x + (c & 1), 2 * y + (c >> 1)]);
    else drawn.push([d, x, y]);
  }
  const refined = (d, x, y) => d + 1 < levels && refine(d, x, y);
  // sgVgTileEdges
  function edges(d, x, y) {
    const n = roots << d; let result = 0;
    for (let e = 0; e < 4; e++) {
      let nx = x + (e === 0 ? -1 : e === 1 ? 1 : 0), ny = y + (e === 2 ? -1 : e === 3 ? 1 : 0);
      if (nx < 0) { nx = 0; ny = n - 1 - ny; } else if (nx >= n) { nx = n - 1; ny = n - 1 - ny; }
      else if (ny < 0) { ny = 0; nx = n - 1 - nx; } else if (ny >= n) { ny = n - 1; nx = n - 1 - nx; }
      let k = 0;
      for (let j = 0; j < d; j++) {
        const s = d - j, ax = nx >> s, ay = ny >> s;
        if (ax === x >> s && ay === y >> s) continue;
        if (!refined(j, ax, ay)) { k = d - j; break; }
      }
      result |= Math.min(k, maxK) << (3 * e);
    }
    return result;
  }
  // Vertex snap: returns the lattice point at the finest level (common resolution) for exact comparison.
  const finest = roots * tile << (levels - 1);
  function vertex(d, x, y, lx, ly, aux) {
    let lv = d, g = [x * tile + lx, y * tile + ly];
    const ku = lx === 0 ? aux & 7 : lx === tile ? (aux >> 3) & 7 : 0;
    const kv = ly === 0 ? (aux >> 6) & 7 : ly === tile ? (aux >> 9) & 7 : 0;
    const k = Math.max(ku, kv);
    if (k > 0) {
      const s = 1 << k, axis = ku >= kv ? 1 : 0, a = g[axis], r = a & (s - 1);
      let b = a - r;
      if (r * 2 > s || (r * 2 === s && ((b >> k) & 1) !== 0)) b += s;
      if (r !== 0) g[axis] = b;
      g = [g[0] >> k, g[1] >> k]; lv -= k;
    }
    const scale = finest / ((roots * tile) << lv);
    return [g[0] * scale, g[1] * scale, lv];
  }
  // Octahedral Direction() numerator on integers (N = finest): fold identification without rounding.
  function key([gx, gy]) {
    const N = finest, px = 2 * gx - N, py = 2 * gy - N;
    let v = [px, N - Math.abs(px) - Math.abs(py), py];
    if (v[1] < 0) v = [(N - Math.abs(py)) * (px >= 0 ? 1 : -1), v[1], (N - Math.abs(px)) * (py >= 0 ? 1 : -1)];
    return v.join(',');
  }
  const segments = new Map();
  let maxJump = 0, clamped = 0;
  for (const [d, x, y] of drawn) {
    const aux = edges(d, x, y);
    for (let e = 0; e < 4; e++) maxJump = Math.max(maxJump, (aux >> (3 * e)) & 7);
    const ring = [];
    for (let i = 0; i < tile; i++) ring.push([i, 0]);
    for (let i = 0; i < tile; i++) ring.push([tile, i]);
    for (let i = tile; i > 0; i--) ring.push([i, tile]);
    for (let i = tile; i > 0; i--) ring.push([0, i]);
    const points = ring.map(([lx, ly]) => key(vertex(d, x, y, lx, ly, aux)));
    for (let i = 0; i < points.length; i++) {
      const a = points[i], b = points[(i + 1) % points.length];
      if (a === b) continue;
      const k = a < b ? a + '|' + b : b + '|' + a;
      segments.set(k, (segments.get(k) || 0) + 1);
    }
  }
  // Every refine decision that needs a jump beyond the tile's own lattice is clamped (k <= log2 tile).
  for (const [d, x, y] of drawn) for (let e = 0; e < 4; e++) if (((edges(d, x, y) >> (3 * e)) & 7) === maxK) clamped++;
  const open = [...segments.values()].filter(c => c !== 2).length;
  console.log(JSON.stringify({ name, tiles: drawn.length, segments: segments.size, open, maxJump, edgesAtClamp: clamped }));
  return { open, maxJump, drawn: drawn.length };
}

// Deterministic hash noise for data-adaptive (non-monotone) refine decisions.
const hash = (a, b, c) => { let h = (a * 73856093) ^ (b * 19349663) ^ (c * 83492791) ^ 0x51a7d9e3; h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d); h = Math.imul(h ^ (h >>> 12), 0x297a2d39); return ((h ^ (h >>> 15)) >>> 0) / 4294967296; };
function distanceRefine(tile, roots, eye, scale, noise = 0) {
  return (d, x, y) => {
    const n = roots << d, u = (x + .5) / n, v = (y + .5) / n;
    const dist = Math.hypot(u - eye[0], v - eye[1]) + 1e-4;
    const error = (1 / n) * (noise ? .25 + 1.5 * hash(d, x, y) : 1);
    return error / dist > scale;
  };
}
const cases = [
  { name: 'distance', tile: 16, levels: 7, roots: 1, refine: distanceRefine(16, 1, [.37, .61], .08) },
  { name: 'distance-fold-corner', tile: 16, levels: 7, roots: 1, refine: distanceRefine(16, 1, [.002, .998], .05) },
  { name: 'distance-border', tile: 16, levels: 7, roots: 1, refine: distanceRefine(16, 1, [.5, .001], .05) },
  { name: 'adaptive-noise', tile: 16, levels: 7, roots: 1, refine: distanceRefine(16, 1, [.6, .45], .06, 1) },
  { name: 'tile8-roots2', tile: 8, levels: 6, roots: 2, refine: distanceRefine(8, 2, [.25, .8], .06, 1) },
];
for (const c of cases) {
  const r = run(c);
  assert.equal(r.open, 0, c.name + ': drawn surface has open (cracked) boundary segments');
  assert.ok(r.maxJump >= 1, c.name + ': case does not exercise stitching');
}
// A random (non-spatial) predicate creates level jumps beyond the tile lattice; within log2(tile) it must still close.
const random = run({ name: 'random-shallow', tile: 16, levels: 5, roots: 1, refine: (d, x, y) => hash(d, x, y) < .82 });
assert.equal(random.open, 0, 'random-shallow: open segments');
console.log('procedural grid stitching: watertight');

// Incremental cut (scene_vg_select.glsl sgVgCutSeed / SG_VG_WORK_TILE_SEED / sgVgCutResolve): seeded from any previous
// partition, every previous-tree tile is decided once (a leaf decides itself and the ancestors of which it is the
// low-corner leaf), each leaf merges into its first stopping ancestor (emitted by that ancestor's low-corner leaf),
// stays, or splits (its children continue as ordinary traversal). The result must equal the full traversal exactly.
function leaves(levels, roots, refine, seeds) {
  const stops = (d, x, y) => !(d + 1 < levels && refine(d, x, y));
  const out = [], queue = [];
  if (!seeds) for (let r = 0; r < roots * roots; r++) queue.push([0, r % roots, Math.floor(r / roots)]);
  else {
    const decided = new Map(), key = (d, x, y) => d + ',' + x + ',' + y;
    for (const [d, x, y] of seeds) {
      const z = Math.min(d, (x | y) === 0 ? d : Math.log2((x | y) & -(x | y)));
      for (let i = 0; i <= z; i++) {
        const k = key(d - i, x >> i, y >> i);
        assert.ok(!decided.has(k), 'a previous-tree tile is decided twice: ' + k);
        decided.set(k, stops(d - i, x >> i, y >> i));
      }
    }
    for (const [d, x, y] of seeds) {
      let m = d;
      for (let j = 0; j < d; j++) {
        const k = key(j, x >> (d - j), y >> (d - j));
        assert.ok(decided.has(k), 'an ancestor was not decided: ' + k);
        if (decided.get(k)) { m = j; break; }
      }
      if (m < d) { if (((x | y) & ((1 << (d - m)) - 1)) === 0) out.push([m, x >> (d - m), y >> (d - m)]); }
      else if (decided.get(key(d, x, y))) out.push([d, x, y]);
      else for (let c = 0; c < 4; c++) queue.push([d + 1, 2 * x + (c & 1), 2 * y + (c >> 1)]);
    }
  }
  while (queue.length) {
    const [d, x, y] = queue.pop();
    if (stops(d, x, y)) out.push([d, x, y]);
    else for (let c = 0; c < 4; c++) queue.push([d + 1, 2 * x + (c & 1), 2 * y + (c >> 1)]);
  }
  return out;
}
let transitions = 0;
const sorted = l => l.map(t => t.join(',')).sort();
for (const [levels, roots, eyes] of [[7, 1, [[.37, .61], [.38, .6], [.5, .5], [.002, .998], [.9, .1]]], [6, 2, [[.25, .8], [.27, .78], [.7, .3]]]]) {
  const preds = eyes.flatMap(e => [distanceRefine(16, roots, e, .06), distanceRefine(16, roots, e, .06, 1)]);
  preds.push((d, x, y) => hash(d, x, y) < .8, (d, x, y) => hash(d + 7, x, y) < .85);
  for (const a of preds) for (const b of preds) {
    const prev = leaves(levels, roots, a), full = leaves(levels, roots, b), next = leaves(levels, roots, b, prev);
    assert.deepEqual(sorted(next), sorted(full), 'incremental cut differs from the full traversal');
    transitions++;
  }
}
console.log('incremental cut: ' + transitions + ' transitions equal the full traversal');
