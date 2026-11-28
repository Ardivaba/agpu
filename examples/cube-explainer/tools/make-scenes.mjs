// Generates the explainer projects of the Cube showcase video (examples/cube-explainer):
//   premise/   two rooms and the bus between them, then one big GPU room (Code/Premise.gs ...)
// A project gets: scene.json (runtime scene: metres, +Y up), models/chamber.obj (a room's inner walls as a
// 64 x 64 grid per face, so the vertex shader can stretch it, fold it and sink holes in it), textures/glyphs.png (the
// Cube's stencil font: 0-9 then A-Z) and textures/grime.png (the Cube's panel noise).
//   node examples/cube-explainer/tools/make-scenes.mjs
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const INCH = 0.0254;
const r6 = (x) => +x.toFixed(6);
const toInt = (p) => [-p[1], p[2], -p[0]].map((x) => r6(x * INCH));   // s&box point (inches, Z up) -> internal (m, Y up)
const dirInt = (p) => [-p[1], p[2], -p[0]].map(r6);

// ---------------------------------------------------------------- the chamber mesh
// One room's six inner walls, facing in, built at MESH_HALF inches (the biggest any room gets, so culling never drops
// a stretched room); Chamber.gs maps a vertex to the room's current box. uv.x = part (0 wall), uv.y = face
// (0 -X, 1 +X, 2 -Y, 3 +Y, 4 -Z, 5 +Z), written as 1 - face because the OBJ loader flips v.
const MESH_HALF = 1000, GRID = 64;
function chamberObj() {
  const V = [], VN = [], VT = [], F = [];
  const vt = new Map(), vn = new Map();
  const idx = (map, arr, key, val) => { if (!map.has(key)) { arr.push(val); map.set(key, arr.length); } return map.get(key); };
  const UAX = [1, 0, 0], VAX = [2, 2, 1];
  const pt = (a, d, u, v) => { const q = [0, 0, 0]; q[a] = d; q[UAX[a]] = u; q[VAX[a]] = v; return q; };
  for (let a = 0; a < 3; a++) for (const s of [-1, 1]) {
    const face = a * 2 + (s > 0 ? 1 : 0);
    const n = [0, 0, 0]; n[a] = -s;                         // facing into the room
    const ni = idx(vn, VN, n.join(), dirInt(n));
    const ti = idx(vt, VT, `0,${face}`, [0, 1 - face]);
    const step = 2 * MESH_HALF / GRID;
    for (let i = 0; i < GRID; i++) for (let j = 0; j < GRID; j++) {
      const u0 = -MESH_HALF + i * step, v0 = -MESH_HALF + j * step;
      let c = [pt(a, s * MESH_HALF, u0, v0), pt(a, s * MESH_HALF, u0 + step, v0), pt(a, s * MESH_HALF, u0 + step, v0 + step), pt(a, s * MESH_HALF, u0, v0 + step)];
      const e1 = c[1].map((x, k) => x - c[0][k]), e2 = c[2].map((x, k) => x - c[0][k]);
      const cr = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
      if (cr[0] * n[0] + cr[1] * n[1] + cr[2] * n[2] < 0) c = c.reverse();
      F.push(c.map((q) => { V.push(toInt(q)); return `${V.length}/${ti}/${ni}`; }));
    }
  }
  return '# cube-explainer: one chamber (tools/make-scenes.mjs). uv.x = part, 1 - uv.y = face.\n' +
    V.map((p) => `v ${p.join(' ')}`).join('\n') + '\n' + VN.map((q) => `vn ${q.join(' ')}`).join('\n') + '\n' +
    VT.map((t) => `vt ${t.join(' ')}`).join('\n') + '\n' + F.map((f) => `f ${f.join(' ')}`).join('\n') + '\n';
}

// ---------------------------------------------------------------- textures (PNG writer as in examples/cube)
const CRC = (() => { const t = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } return t; })();
const crc32 = (buf) => { let c = -1; for (const b of buf) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
const chunk = (name, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const nd = Buffer.concat([Buffer.from(name, 'latin1'), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(nd)); return Buffer.concat([len, nd, crc]); };
const writePng = (file, w, h, rgba) => {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
};

// The Cube's stencil font (5 x 7 cells, gaps in the strokes as a stencil has), digits as in examples/cube, plus capitals.
// Glyph g sits at x = g * 32 of a 36 * 32 x 48 atlas: 0-9 are digits, 10 + k is the letter 'A' + k.
const FONT = {
  0: ['.###.', '#...#', '#...#', '.....', '#...#', '#...#', '.###.'],
  1: ['..#..', '.##..', '..#..', '.....', '..#..', '..#..', '.###.'],
  2: ['.###.', '#...#', '....#', '..##.', '.#...', '#....', '#####'],
  3: ['####.', '....#', '....#', '.###.', '....#', '....#', '####.'],
  4: ['#..#.', '#..#.', '#..#.', '#####', '...#.', '...#.', '...#.'],
  5: ['#####', '#....', '####.', '.....', '....#', '#...#', '.###.'],
  6: ['.###.', '#....', '#....', '####.', '#...#', '#...#', '.###.'],
  7: ['#####', '....#', '...#.', '.....', '..#..', '..#..', '..#..'],
  8: ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'],
  9: ['.###.', '#...#', '#...#', '.####', '....#', '....#', '.###.'],
  A: ['.###.', '#...#', '#...#', '.....', '#####', '#...#', '#...#'],
  B: ['####.', '#...#', '#...#', '####.', '#...#', '#...#', '####.'],
  C: ['.####', '#....', '#....', '.....', '#....', '#....', '.####'],
  D: ['####.', '#...#', '#...#', '.....', '#...#', '#...#', '####.'],
  E: ['#####', '#....', '#....', '####.', '#....', '#....', '#####'],
  F: ['#####', '#....', '#....', '####.', '#....', '#....', '#....'],
  G: ['.####', '#....', '#....', '..###', '#...#', '#...#', '.###.'],
  H: ['#...#', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  I: ['.###.', '..#..', '..#..', '.....', '..#..', '..#..', '.###.'],
  J: ['..###', '...#.', '...#.', '.....', '...#.', '#..#.', '.##..'],
  K: ['#...#', '#..#.', '#.#..', '##...', '#.#..', '#..#.', '#...#'],
  L: ['#....', '#....', '#....', '.....', '#....', '#....', '#####'],
  M: ['#...#', '##.##', '#.#.#', '.....', '#...#', '#...#', '#...#'],
  N: ['#...#', '##..#', '#.#.#', '.....', '#.#.#', '#..##', '#...#'],
  O: ['.###.', '#...#', '#...#', '.....', '#...#', '#...#', '.###.'],
  P: ['####.', '#...#', '#...#', '####.', '#....', '#....', '#....'],
  Q: ['.###.', '#...#', '#...#', '.....', '#.#.#', '#..#.', '.##.#'],
  R: ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
  S: ['.####', '#....', '#....', '.###.', '....#', '....#', '####.'],
  T: ['#####', '..#..', '..#..', '.....', '..#..', '..#..', '..#..'],
  U: ['#...#', '#...#', '#...#', '.....', '#...#', '#...#', '.###.'],
  V: ['#...#', '#...#', '#...#', '.....', '#...#', '.#.#.', '..#..'],
  W: ['#...#', '#...#', '#...#', '.....', '#.#.#', '##.##', '#...#'],
  X: ['#...#', '.#.#.', '..#..', '.....', '..#..', '.#.#.', '#...#'],
  Y: ['#...#', '#...#', '.#.#.', '.....', '..#..', '..#..', '..#..'],
  Z: ['#####', '....#', '...#.', '.....', '.#...', '#....', '#####'],
};
const ORDER = [...'0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
function glyphsPng(file) {
  const GW = 32, GH = 48, W = GW * ORDER.length, H = GH;
  const px = Buffer.alloc(W * H * 4);
  ORDER.forEach((ch, g) => {
    for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
      const cx = Math.floor((x - 3) / 5.2), cy = Math.floor((y - 3) / 6);
      const on = cx >= 0 && cx < 5 && cy >= 0 && cy < 7 && FONT[ch][cy][cx] === '#';
      const o = (y * W + g * GW + x) * 4;
      px[o] = px[o + 1] = px[o + 2] = on ? 255 : 0; px[o + 3] = 255;
    }
  });
  writePng(file, W, H, px);
}
function grimePng(file) {
  const N = 256;
  const hash = (x, y, s) => { let h = (x * 374761393 + y * 668265263 + s * 2147483647) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
  const sm = (t) => t * t * (3 - 2 * t);
  const noise = (x, y, period, seed) => {
    const x0 = Math.floor(x), y0 = Math.floor(y), fx = sm(x - x0), fy = sm(y - y0);
    const v = (i, j) => hash(((x0 + i) % period + period) % period, ((y0 + j) % period + period) % period, seed);
    return (v(0, 0) * (1 - fx) + v(1, 0) * fx) * (1 - fy) + (v(0, 1) * (1 - fx) + v(1, 1) * fx) * fy;
  };
  const px = Buffer.alloc(N * N * 4);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) for (let c = 0; c < 4; c++) {
    let v = 0, amp = 0.5, total = 0;
    for (let o = 0; o < 5; o++) { const period = 4 << o; v += amp * noise(x * period / N, y * period / N, period, c * 31 + o); total += amp; amp *= 0.55; }
    px[(y * N + x) * 4 + c] = Math.round(255 * v / total);
  }
  writePng(file, N, N, px);
}

// ---------------------------------------------------------------- shared project bits
const rnd = (() => { let s = 7654321; return () => ((s = Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9 | 0) >>> 0) / 4294967296; })();
const MATERIALS = [
  { name: 'panel', color: [0.32, 0.33, 0.34, 1], roughness: 0.45, metallic: 0.6 },
  { name: 'chrome', color: [0.9, 0.9, 0.88, 1], roughness: 0.12, metallic: 1 },
  { name: 'rubber', color: [0.85, 0.12, 0.05, 1], roughness: 0.5, emissive: [0.08, 0.01, 0.0] },
  { name: 'bone', color: [0.85, 0.82, 0.74, 1], roughness: 0.45, emissive: [0.03, 0.03, 0.025] },
  { name: 'glass', color: [0.7, 1.0, 0.8, 1], roughness: 0.05, metallic: 0.2 },
];
const ENV = {
  sky_top: [0, 0, 0], sky_horizon: [0, 0, 0], sky_ground: [0, 0, 0],
  sun: { direction: [0, -1, 0], color: [0, 0, 0], intensity: 0, shadows: false },
  ambient: [0.012, 0.013, 0.016],
  fog: { color: [0.003, 0.005, 0.004], density: 0.02, start: 4, heightFalloff: 0 },
  exposure: 1.2,
};
function writeProject(dir, info, scene, physics) {
  fs.mkdirSync(path.join(dir, 'models'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'models', 'chamber.obj'), chamberObj());
  glyphsPng(path.join(dir, 'textures', 'glyphs.png'));
  grimePng(path.join(dir, 'textures', 'grime.png'));
  const project = {
    info, renderpass: [],
    sgpu: { tickRate: 60, players: 1, scene: 'scene.json', components: 'Code', physics },
  };
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify(project, null, 2) + '\n');
  const line = (x) => JSON.stringify(x);
  const block = (o) => Object.entries(o).map(([k, v]) => `  ${line(k)}: ${Array.isArray(v) ? `[\n${v.map((e) => '    ' + line(e)).join(',\n')}\n  ]` : line(v)}`);
  fs.writeFileSync(path.join(dir, 'scene.json'), `{\n${block(scene).join(',\n')}\n}\n`);
}
const entity = (id, name, pos, extra) => ({ id, name, position: toInt(pos), rotation: [0, 0, 0, 1], ...extra });
const comp = (type, fields) => ({ type, ...fields, enabled: true });

// ---------------------------------------------------------------- beat A: the premise
// s&box inches. Room A (the CPU) and room B (the GPU) are 300 in cubes 860 in apart, joined at floor level by a glass
// tube, the bus. Premise.gs (the director) scripts everything from its clock; the numbers here only place things.
{
  const dir = path.join(root, 'premise');
  const A = [-430, 0, 0], B = [430, 0, 0], HALF = 150;
  const entities = [];
  let id = 1;
  entities.push(entity(id++, 'Director', [0, 0, 0], {
    body: { type: 'kinematic', shape: 'sphere', radius: 0.1, category: 2, mask: 0 },
    components: [comp('Premise', {})] }));
  entities.push(entity(id++, 'Room A (CPU)', A, {
    mesh: 'chamber', material: 'panel', castShadows: false,
    body: { type: 'kinematic', shape: 'sphere', radius: 0.1, category: 2, mask: 0 },
    components: [comp('Chamber', { Which: 0, Tint: [1, 0.55, 0.22, 1], Light: 0 })] }));
  entities.push(entity(id++, 'Room B (GPU)', B, {
    mesh: 'chamber', material: 'panel', castShadows: false,
    body: { type: 'kinematic', shape: 'sphere', radius: 0.1, category: 2, mask: 0 },
    components: [comp('Chamber', { Which: 1, Tint: [0.5, 1, 0.45, 1], Light: 1 })] }));
  // balls. Kind 0: the game state in room A (radius 9-11: one fits the bus at a time); kind 1: already delivered to B;
  // kind 2: parked far above, poured in when the mail is skipped
  const ballMesh = (r) => `ball${r}`;
  const mats = ['rubber', 'bone', 'chrome'];
  const balls = [];
  for (let k = 0; k < 260; k++) {
    const r = [9, 10, 11][k % 3];
    const gx = k % 9, gy = Math.floor(k / 9) % 9, gz = Math.floor(k / 81);
    balls.push({ kind: 0, r, mat: mats[(k * 7) % 3], pos: [A[0] - 120 + gx * 30 + rnd() * 4, A[1] - 120 + gy * 30 + rnd() * 4, A[2] - HALF + 12 + gz * 34 + (gx + gy) % 3 * 4] });
  }
  // parcels already on their way through the bus (kind 0 too: they are still the CPU's state)
  for (let k = 0; k < 26; k++) {
    const r = [10, 9, 10][k % 3];
    balls.push({ kind: 0, r, mat: mats[(k * 5 + 2) % 3], pos: [-268 + k * 21, 0, -150 + 13.5] });
  }
  for (let k = 0; k < 3; k++) {
    const r = [9, 10, 11][k % 3];
    balls.push({ kind: 1, r, mat: mats[(k * 5 + 1) % 3], pos: [B[0] + 40 + k * 45, B[1] + 90, B[2] - HALF + r + 1] });
  }
  for (let k = 0; k < 520; k++) {
    const r = [10, 12, 14, 16, 12, 10][k % 6];
    balls.push({ kind: 2, r, mat: mats[(k * 11) % 3], pos: [(k % 20) * 40 - 400, Math.floor(k / 20) * 40 - 520, 6000], index: k });
  }
  balls.forEach((b, i) => {
    entities.push(entity(id++, `Ball ${i + 1}`, b.pos, {
      mesh: ballMesh(b.r), material: b.mat,
      body: { type: 'dynamic', shape: 'sphere', radius: r6(b.r * INCH), mass: b.r * 1.5, friction: 0.4, restitution: 0.45, gravity_scale: 0 },
      components: [comp('Ball', { Kind: b.kind, Index: b.index ?? i, Radius: b.r })] }));
  });
  // the bus's glass: 48 shards parked below the world until the tube breaks (Shard.gs puts them on the tube)
  const SHARDS = [[1.2, 14, 9], [1.2, 10, 12], [1.2, 8, 6]];   // s&box full extents: thin along local X (the tube's radius)
  const shardSize = (k) => toInt(SHARDS[k % 3]).map(Math.abs);
  for (let k = 0; k < 48; k++) {
    entities.push(entity(id++, `Shard ${k + 1}`, [0, 0, -8000 - k * 40], {
      mesh: `shard${k % 3}`, material: 'glass', castShadows: false,
      body: { type: 'dynamic', shape: 'box', size: shardSize(k), mass: 3, friction: 0.5, restitution: 0.3, gravity_scale: 0 },
      components: [comp('Shard', { Index: k })] }));
  }
  const lights = [
    { type: 'point', position: toInt(A), color: [1, 0.55, 0.22], intensity: 3, range: r6(320 * INCH) },
    { type: 'point', position: toInt(B), color: [0.5, 1, 0.45], intensity: 3, range: r6(320 * INCH) },
    { type: 'point', position: toInt([0, 0, -120]), color: [1, 0.6, 0.3], intensity: 0, range: r6(260 * INCH) },
  ];
  for (let k = 0; k < 6; k++) lights.push({ type: 'point', position: toInt([(k % 3 - 1) * 500, Math.floor(k / 3) * 500 - 100, 300]), color: [0.5, 1, 0.45], intensity: 0, range: r6(700 * INCH) });
  const scene = {
    schema: 1,
    camera: { position: toInt([-560, -560, 40]), target: toInt([-430, 0, -60]), fov: 50, near: 0.05, far: 0 },
    environment: ENV,
    materials: MATERIALS,
    meshes: [
      { name: 'chamber', obj: 'models/chamber.obj' },
      ...[8, 9, 10, 11, 12, 16].map((r) => ({ name: `ball${r}`, primitive: 'sphere', radius: r6(r * INCH), segments: 28 })),
      ...[0, 1, 2].map((k) => ({ name: `shard${k}`, primitive: 'box', size: shardSize(k) })),
    ],
    entities,
    lights,
  };
  writeProject(dir, {
    name: 'Cube explainer: the premise',
    description: 'Most engines mail every frame from the CPU to the GPU. Two Cube rooms and a glass bus between them, a traffic jam of balls, then the bus breaks and everything pours into one GPU room. All GPU#.',
  }, scene, { maxBodies: 1024, gravity: [0, 0, 0], sleep: false });
  console.log(`premise: ${entities.length} entities, ${balls.length} balls`);
}
