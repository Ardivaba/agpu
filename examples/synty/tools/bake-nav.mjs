// bake-nav.mjs — where people can walk, baked from a scene's own geometry (Code/SyntyGround.gs reads it).
//
//   import { bakeNav } from '.../synty/tools/bake-nav.mjs'
//   bakeNav({ root, scene, origin: [x, z], along, across, cell, floor, seeds: [[x, z]], goals: [[x, z]], out, preview })
//
// The ground is a grid of cell-metre cells, along (x) by across (z) of them from origin, on one floor (its height:
// floor). Every mesh of the scene that reaches into the grid is laid over it, triangle by triangle, at half a cell:
// a column of the fine grid has floor where an upward face lies within a step of the floor's height, and is blocked
// where anything at all is between shin and head above it. A cell is ground when everything within a body's width of
// its middle has floor and is not blocked, and when it can be reached from a seed (so nothing shut inside a wall or a
// counter is ground). Doors and what swings with them are left out: a doorway is open. So are light loose things.
//
// For every goal (a post, a home: somewhere people go back to) the way there is baked too: each cell's distance to it
// in metres along the ground, so getting there is walking downhill.
//
// The file is a float texture, along wide: rows 0 .. across - 1 are the ground [1 where ground, the floor's height, 0,
// 0], and every four goals have across rows more, a goal a channel: metres to it (1e6: no way). The preview is the same as a picture:
// ground light, blocked dark red, no floor black, the seeds green, the goals blue with their distance as a tint.
import fs from 'node:fs';
import path from 'node:path';
import { m4, readGlb, readAccessor, nodeWorlds, pngEncode } from '../../island-gs/tools/ragdoll-lib.mjs';

const STEP = 0.35, SHIN = 0.14, HEAD = 1.8, BODY = 0.25, LIGHT = 5;

function clip(poly, axis, bound, keepLess) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], ina = keepLess ? a[axis] <= bound : a[axis] >= bound, inb = keepLess ? b[axis] <= bound : b[axis] >= bound;
    if (ina) out.push(a);
    if (ina !== inb) { const t = (bound - a[axis]) / (b[axis] - a[axis]); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]); }
  }
  return out;
}

/** A ground with nothing on it (a scene nobody has baked yet). */
export function emptyNav(out, along, across) {
  const head = Buffer.alloc(8); head.writeInt32LE(along, 0); head.writeInt32LE(across, 4);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, Buffer.concat([head, Buffer.alloc(along * across * 16)]));
}

export function bakeNav({ root, scene, origin, along, across, cell, floor, seeds, goals = [], out, preview }) {
  const fine = cell / 2, W = along * 2, H = across * 2;
  const top = new Float32Array(W * H).fill(-1e9), blocked = new Uint8Array(W * H);
  const x0 = origin[0], z0 = origin[1], x1 = x0 + along * cell, z1 = z0 + across * cell;
  const doors = new Set(scene.entities.filter(e => e.components?.some(c => c.type === 'PalmDoor')).map(e => e.id));
  const meshes = new Map(scene.meshes.map(m => [m.name, m])), glbs = new Map();
  const triangles = file => {
    if (glbs.has(file)) return glbs.get(file);
    const glb = readGlb(file), { worlds } = nodeWorlds(glb.json), list = [];
    glb.json.nodes.forEach((node, n) => {
      if (node.mesh === undefined) return;
      for (const prim of glb.json.meshes[node.mesh].primitives) {
        if (prim.mode !== undefined && prim.mode !== 4) continue;
        const pos = readAccessor(glb, prim.attributes.POSITION).array, index = prim.indices !== undefined ? readAccessor(glb, prim.indices).array : null;
        const count = index ? index.length : pos.length / 3, points = new Float32Array(count * 3);
        for (let i = 0; i < count; i++) { const v = index ? index[i] : i, p = m4.point(worlds[n], [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]]); points.set(p, i * 3); }
        list.push(points);
      }
    });
    glbs.set(file, list);
    return list;
  };
  let laid = 0, faces = 0;
  for (const e of scene.entities) {
    if (!e.mesh || !e.position || e.mesh.startsWith('chr_')) continue;
    if (doors.has(e.id) || e.components?.some(c => c.type === 'PalmPropPart' && doors.has(c.Root))) continue;
    if (e.body?.type === 'dynamic' && (e.body.mass ?? 0) < LIGHT) continue;
    const mesh = meshes.get(e.mesh);
    if (!mesh?.gltf) continue;
    // a quick reject by distance: nothing in the scene is longer than this
    if (e.position[0] < x0 - 40 || e.position[0] > x1 + 40 || e.position[2] < z0 - 40 || e.position[2] > z1 + 40) continue;
    const world = m4.trs(e.position, e.rotation || [0, 0, 0, 1], e.scale || [1, 1, 1]);
    let any = false;
    for (const points of triangles(path.join(root, mesh.gltf))) {
      for (let t = 0; t + 9 <= points.length; t += 9) {
        const a = m4.point(world, [points[t], points[t + 1], points[t + 2]]), b = m4.point(world, [points[t + 3], points[t + 4], points[t + 5]]), c = m4.point(world, [points[t + 6], points[t + 7], points[t + 8]]);
        const lowX = Math.min(a[0], b[0], c[0]), highX = Math.max(a[0], b[0], c[0]), lowZ = Math.min(a[2], b[2], c[2]), highZ = Math.max(a[2], b[2], c[2]);
        const lowY = Math.min(a[1], b[1], c[1]), highY = Math.max(a[1], b[1], c[1]);
        if (highX < x0 || lowX > x1 || highZ < z0 || lowZ > z1 || highY < floor - STEP || lowY > floor + HEAD) continue;
        const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, long = Math.hypot(nx, ny, nz);
        if (long < 1e-12) continue;
        const level = Math.abs(ny) / long > 0.7;
        any = true; faces++;
        const i0 = Math.max(0, Math.floor((lowX - x0) / fine)), i1 = Math.min(W - 1, Math.floor((highX - x0) / fine));
        const j0 = Math.max(0, Math.floor((lowZ - z0) / fine)), j1 = Math.min(H - 1, Math.floor((highZ - z0) / fine));
        for (let j = j0; j <= j1; j++) {
          const row = clip(clip([a, b, c], 2, z0 + j * fine, false), 2, z0 + (j + 1) * fine, true);
          if (row.length < 3) continue;
          for (let i = i0; i <= i1; i++) {
            const part = clip(clip(row, 0, x0 + i * fine, false), 0, x0 + (i + 1) * fine, true);
            if (part.length < 3) continue;
            let low = Infinity, high = -Infinity;
            for (const p of part) { low = Math.min(low, p[1]); high = Math.max(high, p[1]); }
            const k = j * W + i;
            if (level && high > floor - STEP && high < floor + STEP) top[k] = Math.max(top[k], high);
            if (high > floor + SHIN && low < floor + HEAD) blocked[k] = 1;
          }
        }
      }
    }
    if (any) laid++;
  }

  // a cell's middle is a corner of the fine grid: ground when every fine column within a body's width of it is clear
  const reach = Math.ceil(BODY / fine), open = new Uint8Array(along * across);
  for (let v = 0; v < across; v++) for (let u = 0; u < along; u++) {
    let clear = true;
    for (let dj = -reach; dj < reach && clear; dj++) for (let di = -reach; di < reach && clear; di++) {
      const i = 2 * u + 1 + di, j = 2 * v + 1 + dj;
      if (Math.hypot(di + 0.5, dj + 0.5) * fine > BODY) continue;
      if (i < 0 || j < 0 || i >= W || j >= H || blocked[j * W + i] || top[j * W + i] < -1e8) clear = false;
    }
    open[v * along + u] = clear ? 1 : 0;
  }
  const cellOf = ([x, z]) => {
    const u = Math.floor((x - x0) / cell), v = Math.floor((z - z0) / cell);
    let best = -1, bestFar = Infinity;
    for (let dv = -6; dv <= 6; dv++) for (let du = -6; du <= 6; du++) {
      const a = u + du, b = v + dv;
      if (a < 0 || b < 0 || a >= along || b >= across || !open[b * along + a]) continue;
      const far = Math.hypot(du, dv);
      if (far < bestFar) { bestFar = far; best = b * along + a; }
    }
    return best;
  };
  // the ways from a cell: its eight neighbours, a diagonal only when both cells beside it are open (no corner is cut)
  const ways = (c, grid, visit) => {
    const u = c % along, v = (c - u) / along;
    for (let dv = -1; dv <= 1; dv++) for (let du = -1; du <= 1; du++) {
      if (!du && !dv) continue;
      const a = u + du, b = v + dv;
      if (a < 0 || b < 0 || a >= along || b >= across || !grid[b * along + a]) continue;
      if (du && dv && (!grid[v * along + a] || !grid[b * along + u])) continue;
      visit(b * along + a, du && dv ? Math.SQRT2 : 1);
    }
  };
  const ground = new Uint8Array(along * across), queue = [];
  for (const seed of seeds) { const c = cellOf(seed); if (c < 0) throw new Error(`bake-nav: no ground near the seed ${seed}`); if (!ground[c]) { ground[c] = 1; queue.push(c); } }
  for (let head = 0; head < queue.length; head++) ways(queue[head], open, n => { if (!ground[n]) { ground[n] = 1; queue.push(n); } });

  const layers = 1 + Math.ceil(goals.length / 4);
  const texture = new Float32Array(along * across * layers * 4).fill(1e6);
  for (let c = 0; c < along * across; c++) {
    const u = c % along, v = (c - u) / along;
    texture[c * 4] = ground[c]; texture[c * 4 + 2] = 0; texture[c * 4 + 3] = 0;
    texture[c * 4 + 1] = ground[c] ? Math.max(top[(2 * v) * W + 2 * u], top[(2 * v + 1) * W + 2 * u + 1]) : floor;
  }
  const fields = [];
  goals.forEach((goal, g) => {
    const from = cellOf(goal);
    if (from < 0 || !ground[from]) throw new Error(`bake-nav: goal ${g} (${goal}) is not on the ground the seeds reach`);
    const far = new Float32Array(along * across).fill(1e6), done = new Uint8Array(along * across);
    far[from] = 0;
    // (the grid is small: the nearest open cell is found by looking, a few thousand times)
    const heap = [from];
    while (heap.length) {
      let at = 0;
      for (let k = 1; k < heap.length; k++) if (far[heap[k]] < far[heap[at]]) at = k;
      const c = heap[at]; heap[at] = heap[heap.length - 1]; heap.pop();
      if (done[c]) continue;
      done[c] = 1;
      ways(c, ground, (n, cost) => { if (far[c] + cost * cell < far[n]) { far[n] = far[c] + cost * cell; heap.push(n); } });
    }
    for (let c = 0; c < along * across; c++) texture[((1 + (g >> 2)) * along * across + c) * 4 + (g & 3)] = far[c];
    fields.push(far);
  });
  const head = Buffer.alloc(8); head.writeInt32LE(along, 0); head.writeInt32LE(across * layers, 4);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, Buffer.concat([head, Buffer.from(texture.buffer)]));

  if (preview) {
    const zoom = 4, w = along * zoom, h = across * zoom, rgb = Buffer.alloc(w * h * 4, 255);
    let longest = 1;
    for (const far of fields) for (const d of far) if (d < 1e5) longest = Math.max(longest, d);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const u = x / zoom | 0, v = y / zoom | 0, c = v * along + u, i = 2 * u + (x % zoom >= zoom / 2 ? 1 : 0), j = 2 * v + (y % zoom >= zoom / 2 ? 1 : 0), k = j * W + i;
      let color = top[k] < -1e8 ? [0, 0, 0] : blocked[k] ? [120, 30, 30] : [70, 70, 78];
      if (ground[c]) { const d = fields.length ? fields[0][c] / longest : 0; color = [225 - 130 * d, 225 - 60 * d, 225]; }
      else if (open[c]) color = [150, 120, 40];
      rgb.set(color, (y * w + x) * 4);
    }
    const dot = ([x, z], color) => { const px = Math.round((x - x0) / cell * zoom), py = Math.round((z - z0) / cell * zoom); for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) { const X = px + dx, Y = py + dy; if (X >= 0 && Y >= 0 && X < w && Y < h) rgb.set(color, (Y * w + X) * 4); } };
    seeds.forEach(s => dot(s, [20, 200, 60]));
    goals.forEach(g => dot(g, [30, 80, 255]));
    fs.writeFileSync(preview, pngEncode(w, h, rgb, 3));
  }
  const count = ground.reduce((n, g) => n + g, 0);
  console.log(`bake-nav: ${laid} meshes, ${faces} faces over ${along} x ${across} cells of ${cell} m; ${count} cells of ground (${(count * cell * cell).toFixed(0)} m2), ${goals.length} goals -> ${path.relative(root, out)}`);
  return { ground, count };
}
