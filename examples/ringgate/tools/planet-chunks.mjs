// The walkable planet's fracture (make-scene.mjs bakes it into the scene): a Voronoi fracture of its ball into a few
// dozen convex chunks, the same on every run. Everything in the planet's data frame (planet_trace.glsl: metres, centre
// at the origin, Ringgate axes x right, y up = the spin axis, z forward).
//
// Each chunk is a Voronoi cell of its seed clipped to the ball of radius OUTER (the highest ground and a margin): the
// planes it is cut by (n . x <= d, nearest first; the most a cell has is 22, MAX_PLANES 24), its centroid and bounding radius, and a point
// cloud of at most 32 points on its boundary (cell corners inside the ball, and points of the ball's surface inside
// the cell) for its convex-hull rigid body. Most seeds sit under the surface (wedges with land on top); a few deep
// ones make a core that is all cut faces.
const R = 1300;                  // the planet's radius (planet.bin)
const OUTER = 1300 + 214 + 16;   // above the highest ground (planet.bin: 214 m)
const MAX_PLANES = 24;

const add = (a, b) => a.map((x, i) => x + b[i]);
const sub = (a, b) => a.map((x, i) => x - b[i]);
const mul = (a, s) => a.map((x) => x * s);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(...a);
const norm = (a) => mul(a, 1 / len(a));

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function planetChunks({ surface = 30, core = 4, seed = 0x5eed } = {}) {
  const rand = rng(seed);
  const seeds = [];
  // surface seeds: a Fibonacci sphere, jittered, 0.5-0.8 R deep
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < surface; i++) {
    const y = 1 - (2 * (i + 0.5)) / surface;
    const r = Math.sqrt(1 - y * y);
    const a = golden * i + (rand() - 0.5) * 0.6;
    const d = norm(add([Math.cos(a) * r, y + (rand() - 0.5) * 0.15, Math.sin(a) * r], [0, 0, 0]));
    seeds.push(mul(d, R * (0.5 + 0.3 * rand())));
  }
  // the core
  for (let i = 0; i < core; i++) {
    const d = norm([rand() - 0.5, rand() - 0.5, rand() - 0.5]);
    seeds.push(mul(d, R * (0.12 + 0.12 * rand())));
  }

  const box = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].map((n) => ({ n, d: OUTER, box: true }));
  // surface sample points of the outer ball
  const ball = [];
  const NB = 6000;
  for (let i = 0; i < NB; i++) {
    const y = 1 - (2 * (i + 0.5)) / NB;
    const r = Math.sqrt(1 - y * y);
    const a = golden * i;
    ball.push([Math.cos(a) * r * OUTER, y * OUTER, Math.sin(a) * r * OUTER]);
  }

  return seeds.map((s, i) => {
    const planes = [];
    seeds.forEach((t, j) => {
      if (j === i) return;
      const n = norm(sub(t, s));
      planes.push({ n, d: dot(n, mul(add(s, t), 0.5)), j });
    });
    const all = [...planes, ...box];
    const inside = (p, eps = 1e-3) => all.every((q) => dot(q.n, p) <= q.d + eps);
    // the cell's corners: every three planes meeting inside all the others
    const corners = [];
    for (let a = 0; a < all.length; a++) for (let b = a + 1; b < all.length; b++) {
      const nab = cross(all[a].n, all[b].n);
      if (len(nab) < 1e-6) continue;
      for (let c = b + 1; c < all.length; c++) {
        const det = dot(all[c].n, nab);
        if (Math.abs(det) < 1e-6) continue;
        // x = (d_a (n_b x n_c) + d_b (n_c x n_a) + d_c (n_a x n_b)) / det
        const p = mul(add(add(mul(cross(all[b].n, all[c].n), all[a].d), mul(cross(all[c].n, all[a].n), all[b].d)), mul(nab, all[c].d)), 1 / det);
        if (inside(p)) corners.push({ p, on: [a, b, c] });
      }
    }
    // the planes that bound it (a face: three corners or more on it, or the ball's surface reaching it)
    const onPlane = (q, p) => Math.abs(dot(q.n, p) - q.d) < 0.05;
    const capPts = ball.filter((p) => inside(p, 0));
    const bound = planes.filter((q) => corners.filter((c) => onPlane(q, c.p)).length >= 3
      && (corners.some((c) => onPlane(q, c.p) && len(c.p) < OUTER) || (Math.abs(q.d) < OUTER && inside(mul(q.n, q.d), 0.05))));
    // nearest first (the ones that cut the most), at most MAX_PLANES
    bound.sort((a, b) => (a.d - dot(a.n, s)) - (b.d - dot(b.n, s)));
    const cut = bound.slice(0, MAX_PLANES);
    // boundary points: corners inside the ball, the ball's surface inside the cell, where the cell's edges cross it
    let pts = [...corners.map((c) => c.p).filter((p) => len(p) <= OUTER), ...capPts];
    if (pts.length < 4) pts = corners.map((c) => mul(norm(c.p), Math.min(len(c.p), OUTER)));
    // the centroid (of the points, near enough) and the radius round it
    let centroid = [0, 0, 0];
    pts.forEach((p) => { centroid = add(centroid, p); });
    centroid = mul(centroid, 1 / pts.length);
    const radius = Math.max(...pts.map((p) => len(sub(p, centroid))));
    // at most 32 for the hull: farthest first from the centroid
    const hull = [];
    let far = pts.reduce((a, p) => (len(sub(p, centroid)) > len(sub(a, centroid)) ? p : a), pts[0]);
    hull.push(far);
    const dmin = pts.map((p) => len(sub(p, far)));
    for (let k = 1; k < 32 && k < pts.length; k++) {
      let best = 0;
      for (let q = 1; q < pts.length; q++) if (dmin[q] > dmin[best]) best = q;
      hull.push(pts[best]);
      for (let q = 0; q < pts.length; q++) dmin[q] = Math.min(dmin[q], len(sub(pts[q], pts[best])));
    }
    return { seed: s, planes: cut.map((q) => [...q.n, q.d]), centroid, radius, hull, surface: capPts.length > 0 && len(s) > R * 0.3 };
  });
}
