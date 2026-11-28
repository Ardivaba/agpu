// Generates Hypercube's scene and assets:
//   scene.json                         the runtime scene (sgpu-player; internal space: metres, +Y up)
//   Assets/scenes/hypercube.scene      the s&box scene (the editor; s&box space: inches, X forward, Y left, Z up)
//   models/room.obj                    one room (the Cube's: an 8 in wall grid so the walls can follow Well(), tunnels,
//                                      shell, hatch doors), except that the four wall hatches sit at floor level, so you
//                                      walk from room to room; uv.x says which part a vertex is (Room.gs), uv.y its face
//   textures/digits.png, grime.png     the Cube's stencil digits and panel grime
//   textures/glyphs.png                a stencil font (space, A-Z, 0-9, - > <) for the room names (Room.Etch)
//
// The rooms are a flat 3 x 3 grid, 416 in apart, visited in a snake: 1 2 3 along +X, 4 5 6 back along the next row,
// 7 8 9 along +X again. Only the hatches between consecutive rooms open; the others stay shut (red). Sizes are Room.gs's
// constants (Half 192, Wall 12, HatchHalf 48, Pitch 416).
//   node examples/hypercube/tools/make-scene.mjs
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const INCH = 0.0254;
const HALF = 192, WALL = 12, HATCH = 48, PITCH = 416, GRID = 8;
const r6 = (x) => +x.toFixed(6);
const toInt = (p) => [-p[1], p[2], -p[0]].map((x) => r6(x * INCH));       // s&box point -> internal (metres)
const dirInt = (p) => [-p[1], p[2], -p[0]].map(r6);                        // s&box direction -> internal
const sizeInt = (s) => [s[1], s[2], s[0]].map((x) => r6(x * INCH));       // s&box extents -> internal

// ---------------------------------------------------------------- the rooms (the tour)
// name: what is etched on the walls (16 characters at most: space, A-Z, 0-9, - > <); show: the RoomShow component
// (Code/Rooms/<Show>.gs); soft: the Cube's membrane walls push the room's bodies (balls); solid: static colliders
// line the room (for rooms whose bodies are many: the solver does the walls; and so a dead visitor's ragdoll lands:
// every room that is neither soft nor a pit is solid); window: a wall that shows a view;
// pit: no floor (the visitor falls; the column under the room is still the room's); balls: spheres with gravity_scale 0
// (a soft room, or the show, gives them gravity)
const ROOMS = [
  { name: 'THE CELL',        show: 'Cell',        tint: [1.0, 0.62, 0.25], soft: true, dread: 0.55, balls: 16 },
  { name: 'THE FLOOD',       show: 'Flood',       tint: [0.2, 0.7, 1.0], solid: true },
  { name: 'THE SWARM',       show: 'Swarm',       tint: [0.75, 1.0, 0.3], solid: true },
  { name: 'THE REWIND',      show: 'Rewind',      tint: [1.0, 0.3, 0.75], soft: true, balls: 12 },
  { name: 'THE SHATTER',     show: 'Shatter',     tint: [1.0, 0.38, 0.12], solid: true, bricks: false },
  { name: 'THE INFINITE',    show: 'Infinite',    tint: [0.75, 0.85, 1.0], window: 0, view: 0, solid: true, floorGap: [-200, 200, 60, 130] },
  { name: 'THE FRACTAL',     show: 'Fractal',     tint: [0.62, 0.42, 1.0], pit: true, balls: 10 },
  { name: 'THE INSTRUMENT',  show: 'Instrument',  tint: [0.3, 1.0, 0.6], solid: true },
  { name: 'THE SINGULARITY', show: 'Singularity', tint: [1.0, 0.85, 0.7], solid: true },
];
const SNAKE = [[0, 0], [1, 0], [2, 0], [2, 1], [1, 1], [0, 1], [0, 2], [1, 2], [2, 2]];   // grid cell of room n (x, y)
// face codes (Room.Faces): 0 -X, 1 +X, 2 -Y, 3 +Y, 4 -Z, 5 +Z
const faceTo = (a, b) => b[0] > a[0] ? 1 : b[0] < a[0] ? 0 : b[1] > a[1] ? 3 : 2;
// The hatch plates show an equipment tag, never a room's name (the name shows only in the title card on arrival): the
// serial table (tag and risk line per room) is in Code/Room.gs (Tags, Risks), so the plates need no scene data.
const rooms = ROOMS.map((r, i) => {
  const cell = SNAKE[i];
  return {
    ...r, number: i + 1, cell, pos: [(cell[0] - 1) * PITCH, (cell[1] - 1) * PITCH, 0],
    next: i < 8 ? faceTo(cell, SNAKE[i + 1]) : -1, prev: i > 0 ? faceTo(cell, SNAKE[i - 1]) : -1,
  };
});

// the room names as numbers: 4 characters per float (base 40: 0 space, 1-26 A-Z, 27-36 0-9, 37 '-', 38 '>', 39 '<'),
// 16 characters in a Vector4 (Room.Title)
const CHARS = ' ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-><';
const encode = (s) => {
  if (s.length > 16) throw new Error(`name too long: ${s}`);
  const w = [0, 0, 0, 0];
  [...s].forEach((ch, i) => { const c = CHARS.indexOf(ch); if (c < 0) throw new Error(`no glyph for '${ch}'`); w[i >> 2] += c * 40 ** (i & 3); });
  return w;
};

// ---------------------------------------------------------------- the room mesh (OBJ, internal space)
// part codes in uv.x: 0 inner wall, 2 hatch tunnel, 3 outer shell, 10 / 11 door halves; uv.y = face (0 -X, 1 +X, 2 -Y,
// 3 +Y, 4 -Z, 5 +Z). The OBJ loader flips v, so v is written as 1 - face.
const V = [], VN = [], VT = [], F = [];
const vt = new Map(), vn = new Map();
const idx = (map, arr, key, val) => { if (!map.has(key)) { arr.push(val); map.set(key, arr.length); } return map.get(key); };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const quad = (corners, normal, part, face) => {
  const e1 = corners[1].map((x, i) => x - corners[0][i]), e2 = corners[2].map((x, i) => x - corners[0][i]);
  const c = cross(e1, e2);
  if (c[0] * normal[0] + c[1] * normal[1] + c[2] * normal[2] < 0) corners = [...corners].reverse();
  const n = idx(vn, VN, normal.join(), dirInt(normal));
  const t = idx(vt, VT, `${part},${face}`, [part, 1 - face]);
  F.push(corners.map((q) => { V.push(toInt(q)); return `${V.length}/${t}/${n}`; }));
};
// a face's own 2D axes (Room.gs FaceUv): X faces (y, z), Y faces (x, z), Z faces (x, y): walls keep v vertical
const UAX = [1, 0, 0], VAX = [2, 2, 1];
const facePoint = (a, d, u, v) => { const q = [0, 0, 0]; q[a] = d; q[UAX[a]] = u; q[VAX[a]] = v; return q; };
const rect = (a, d, u0, u1, v0, v1, out, part, face) => {
  const n = [0, 0, 0]; n[a] = out ? 1 : -1;
  quad([facePoint(a, d, u0, v0), facePoint(a, d, u1, v0), facePoint(a, d, u1, v1), facePoint(a, d, u0, v1)], n, part, face);
};
const OUT = HALF + WALL;
for (let a = 0; a < 3; a++) for (const s of [-1, 1]) {
  const face = a * 2 + (s > 0 ? 1 : 0);
  const hv = a < 2 ? HATCH - HALF : 0;                      // the hatch's centre along v: wall hatches sit on the floor
  for (let u = -HALF; u < HALF; u += GRID) for (let v = -HALF; v < HALF; v += GRID) {
    if (u >= -HATCH && u < HATCH && v >= hv - HATCH && v < hv + HATCH) continue;
    rect(a, s * HALF, u, u + GRID, v, v + GRID, s < 0, 0, face);
  }
  for (const [u0, u1, v0, v1] of [[-OUT, -HATCH, -OUT, OUT], [HATCH, OUT, -OUT, OUT], [-HATCH, HATCH, -OUT, hv - HATCH], [-HATCH, HATCH, hv + HATCH, OUT]])
    if (v1 > v0) rect(a, s * OUT, u0, u1, v0, v1, s > 0, 3, face);
  for (const [ax, side] of [[UAX[a], -1], [UAX[a], 1], [VAX[a], -1], [VAX[a], 1]]) {
    const other = ax === UAX[a] ? VAX[a] : UAX[a];
    const off = ax === VAX[a] ? hv : 0, ooff = other === VAX[a] ? hv : 0;
    const q = (k, along) => { const r = [0, 0, 0]; r[a] = along; r[ax] = off + side * HATCH; r[other] = ooff + k; return r; };
    const n = [0, 0, 0]; n[ax] = -side;
    quad([q(-HATCH, s * HALF), q(HATCH, s * HALF), q(HATCH, s * OUT), q(-HATCH, s * OUT)], n, 2, face);
  }
  const mid = s * (HALF + WALL / 2);
  for (const half of [0, 1]) {
    const u0 = half ? 0 : -HATCH, u1 = half ? HATCH : 0;
    rect(a, mid - 1.5 * s, u0, u1, hv - HATCH, hv + HATCH, s < 0, 10 + half, face);
    rect(a, mid + 1.5 * s, u0, u1, hv - HATCH, hv + HATCH, s > 0, 10 + half, face);
    const n = [0, 0, 0]; n[UAX[a]] = half ? -1 : 1;
    quad([facePoint(a, mid - 1.5, 0, hv - HATCH), facePoint(a, mid + 1.5, 0, hv - HATCH), facePoint(a, mid + 1.5, 0, hv + HATCH), facePoint(a, mid - 1.5, 0, hv + HATCH)], n, 10 + half, face);
  }
}
fs.mkdirSync(path.join(root, 'models'), { recursive: true });
fs.writeFileSync(path.join(root, 'models', 'room.obj'),
  '# Hypercube: one room (tools/make-scene.mjs). uv.x = part, 1 - uv.y = face.\n' +
  V.map((p) => `v ${p.join(' ')}`).join('\n') + '\n' + VN.map((n) => `vn ${n.join(' ')}`).join('\n') + '\n' +
  VT.map((t) => `vt ${t.join(' ')}`).join('\n') + '\n' + F.map((f) => `f ${f.join(' ')}`).join('\n') + '\n');

// the same room for the s&box editor (see the Cube's make-scene.mjs): Assets/models/hypercube_room.obj + .vmdl
const toSbox = (q, scale) => [-q[0], q[1], -q[2]].map((x) => r6(x * scale));
fs.mkdirSync(path.join(root, 'Assets', 'models'), { recursive: true });
fs.writeFileSync(path.join(root, 'Assets', 'models', 'hypercube_room.obj'),
  '# Hypercube: one room for the s&box editor, laid out for ModelDoc (Y-up OBJ import) (tools/make-scene.mjs). uv.x = part, 1 - uv.y = face.\n' +
  V.map((q) => `v ${toSbox(q, 1 / INCH).join(' ')}`).join('\n') + '\n' + VN.map((n) => `vn ${toSbox(n, 1).join(' ')}`).join('\n') + '\n' +
  VT.map((t) => `vt ${t.join(' ')}`).join('\n') + '\n' + F.map((f) => `f ${f.join(' ')}`).join('\n') + '\n');
fs.writeFileSync(path.join(root, 'Assets', 'models', 'hypercube_room.vmdl'), [
  '<!-- kv3 encoding:text:version{e21c7f3c-8a33-41c5-9977-a76d3a32aa0d} format:modeldoc29:version{3cec427c-1b0e-4d48-a90a-0436f33a6041} -->',
  '{', '\trootNode = ', '\t{', '\t\t_class = "RootNode"', '\t\tchildren = ', '\t\t[', '\t\t\t{', '\t\t\t\t_class = "RenderMeshList"',
  '\t\t\t\tchildren = ', '\t\t\t\t[', '\t\t\t\t\t{', '\t\t\t\t\t\t_class = "RenderMeshFile"', '\t\t\t\t\t\tfilename = "models/hypercube_room.obj"',
  '\t\t\t\t\t\timport_translation = [ 0.0, 0.0, 0.0 ]', '\t\t\t\t\t\timport_rotation = [ 0.0, 0.0, 0.0 ]', '\t\t\t\t\t\timport_scale = 1.0',
  '\t\t\t\t\t\talign_origin_x_type = "None"', '\t\t\t\t\t\talign_origin_y_type = "None"', '\t\t\t\t\t\talign_origin_z_type = "None"',
  '\t\t\t\t\t\tparent_bone = ""', '\t\t\t\t\t\timport_filter = ', '\t\t\t\t\t\t{', '\t\t\t\t\t\t\texclude_by_default = false',
  '\t\t\t\t\t\t\texception_list = [  ]', '\t\t\t\t\t\t}', '\t\t\t\t\t},', '\t\t\t\t]', '\t\t\t},', '\t\t]', '\t\tmodel_archetype = ""',
  '\t\tprimary_associated_entity = ""', '\t\tanim_graph_name = ""', '\t\tbase_model_name = ""', '\t}', '}', '',
].join('\r\n'));

// ---------------------------------------------------------------- textures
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
// stencil glyphs, 5 x 7 cells each (gaps in the strokes, as a stencil has), 32 x 48 px per glyph
const FONT = {
  ' ': ['.....', '.....', '.....', '.....', '.....', '.....', '.....'],
  A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'], B: ['####.', '#...#', '#...#', '####.', '#...#', '#...#', '####.'],
  C: ['.####', '#....', '#....', '#....', '#....', '#....', '.####'], D: ['####.', '#...#', '#...#', '#...#', '#...#', '#...#', '####.'],
  E: ['#####', '#....', '#....', '####.', '#....', '#....', '#####'], F: ['#####', '#....', '#....', '####.', '#....', '#....', '#....'],
  G: ['.####', '#....', '#....', '#.###', '#...#', '#...#', '.###.'], H: ['#...#', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  I: ['.###.', '..#..', '..#..', '..#..', '..#..', '..#..', '.###.'], J: ['..###', '...#.', '...#.', '...#.', '...#.', '#..#.', '.##..'],
  K: ['#...#', '#..#.', '#.#..', '##...', '#.#..', '#..#.', '#...#'], L: ['#....', '#....', '#....', '#....', '#....', '#....', '#####'],
  M: ['#...#', '##.##', '#.#.#', '#...#', '#...#', '#...#', '#...#'], N: ['#...#', '##..#', '#.#.#', '#..##', '#...#', '#...#', '#...#'],
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'], P: ['####.', '#...#', '#...#', '####.', '#....', '#....', '#....'],
  Q: ['.###.', '#...#', '#...#', '#...#', '#.#.#', '#..#.', '.##.#'], R: ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
  S: ['.####', '#....', '#....', '.###.', '....#', '....#', '####.'], T: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
  U: ['#...#', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'], V: ['#...#', '#...#', '#...#', '#...#', '#...#', '.#.#.', '..#..'],
  W: ['#...#', '#...#', '#...#', '#...#', '#.#.#', '##.##', '#...#'], X: ['#...#', '#...#', '.#.#.', '..#..', '.#.#.', '#...#', '#...#'],
  Y: ['#...#', '#...#', '.#.#.', '..#..', '..#..', '..#..', '..#..'], Z: ['#####', '....#', '...#.', '..#..', '.#...', '#....', '#####'],
  0: ['.###.', '#...#', '#..##', '#.#.#', '##..#', '#...#', '.###.'], 1: ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  2: ['.###.', '#...#', '....#', '..##.', '.#...', '#....', '#####'], 3: ['####.', '....#', '....#', '.###.', '....#', '....#', '####.'],
  4: ['#..#.', '#..#.', '#..#.', '#####', '...#.', '...#.', '...#.'], 5: ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'],
  6: ['.###.', '#....', '#....', '####.', '#...#', '#...#', '.###.'], 7: ['#####', '....#', '...#.', '..#..', '..#..', '..#..', '..#..'],
  8: ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'], 9: ['.###.', '#...#', '#...#', '.####', '....#', '....#', '.###.'],
  '-': ['.....', '.....', '.....', '#####', '.....', '.....', '.....'], '>': ['#....', '.#...', '..#..', '...#.', '..#..', '.#...', '#....'],
  '<': ['....#', '...#.', '..#..', '.#...', '..#..', '...#.', '....#'],
};
const glyphSheet = (file, chars) => {
  const GW = 32, GH = 48, W = GW * chars.length, H = GH;
  const px = Buffer.alloc(W * H * 4);
  [...chars].forEach((ch, g) => {
    const rows = FONT[ch];
    for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
      const cx = Math.floor((x - 3) / 5.2), cy = Math.floor((y - 3) / 6);
      // stencil bridges: a thin gap across each stroke every few cells
      const bridge = (y - 3) % 6 === 5 && cy === 3;
      const on = cx >= 0 && cx < 5 && cy >= 0 && cy < 7 && rows[cy][cx] === '#' && !bridge;
      const o = (y * W + g * GW + x) * 4;
      px[o] = px[o + 1] = px[o + 2] = on ? 255 : 0; px[o + 3] = 255;
    }
  });
  writePng(path.join(root, 'textures', file), W, H, px);
};
glyphSheet('glyphs.png', CHARS);
// the Cube's digits (Room.Stencil reads them for the serial numbers)
{
  const OLD = [
    ['.###.', '#...#', '#...#', '.....', '#...#', '#...#', '.###.'], ['..#..', '.##..', '..#..', '.....', '..#..', '..#..', '.###.'],
    ['.###.', '#...#', '....#', '..##.', '.#...', '#....', '#####'], ['####.', '....#', '....#', '.###.', '....#', '....#', '####.'],
    ['#..#.', '#..#.', '#..#.', '#####', '...#.', '...#.', '...#.'], ['#####', '#....', '####.', '.....', '....#', '#...#', '.###.'],
    ['.###.', '#....', '#....', '####.', '#...#', '#...#', '.###.'], ['#####', '....#', '...#.', '.....', '..#..', '..#..', '..#..'],
    ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'], ['.###.', '#...#', '#...#', '.####', '....#', '....#', '.###.'],
  ];
  const GW = 32, GH = 48, W = GW * 10, H = GH;
  const px = Buffer.alloc(W * H * 4);
  for (let g = 0; g < 10; g++) for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
    const cx = Math.floor((x - 3) / 5.2), cy = Math.floor((y - 3) / 6);
    const on = cx >= 0 && cx < 5 && cy >= 0 && cy < 7 && OLD[g][cy][cx] === '#';
    const o = (y * W + g * GW + x) * 4;
    px[o] = px[o + 1] = px[o + 2] = on ? 255 : 0; px[o + 3] = 255;
  }
  writePng(path.join(root, 'textures', 'digits.png'), W, H, px);
}

// ---------------------------------------------------------------- what is in the rooms
const rnd = (() => { let s = 1234567; return () => ((s = Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9 | 0) >>> 0) / 4294967296; })();
const BALLS = [{ r: 8, mat: 'rubber' }, { r: 12, mat: 'chrome' }, { r: 16, mat: 'bone' }, { r: 10, mat: 'rubber' }];
const props = [];
// ---- room 2, The Flood (the Flood agent's list): floaters, bobbers and sinkers by density relative to water, and
// crates (wood floats, steel sinks). The room is solid, so they feel the world's gravity; Flood.OnPhysicsStep floats them.
const WATER = 0.016387;
const floodProps = [];
{
  const r2 = rooms[1].pos;
  const ball = (name, at, r, rel, mat) => floodProps.push({ name, pos: at.map((x, a) => x + r2[a]), mesh: `fball${r}`, r, mat,
    body: { type: 'dynamic', shape: 'sphere', radius: r6(r * INCH), mass: +(WATER * rel * (4 / 3) * Math.PI * r ** 3).toFixed(3), friction: 0.5, restitution: 0.4 } });
  const crate = (name, at, half, rel, mat, yaw) => floodProps.push({ name, pos: at.map((x, a) => x + r2[a]), mesh: `crate_${half.join('x')}`, half, mat, yaw,
    body: { type: 'dynamic', shape: 'box', size: sizeInt(half.map((h) => h * 2)), mass: +(WATER * rel * 8 * half[0] * half[1] * half[2]).toFixed(3), friction: 0.6, restitution: 0.2 } });
  ball('Float 1', [60, -40, -170], 12, 0.3, 'rubber');
  ball('Float 2', [90, 60, -176], 10, 0.3, 'rubber');
  ball('Float 3', [-40, 110, -178], 8, 0.25, 'rubber');
  ball('Float 4', [130, -120, -172], 12, 0.3, 'rubber');
  ball('Bob 1', [-90, -100, -176], 10, 0.8, 'buoy');
  ball('Bob 2', [20, 140, -178], 8, 0.85, 'buoy');
  ball('Bob 3', [140, 20, -176], 10, 0.75, 'buoy');
  ball('Sink 1', [-130, 30, -180], 8, 3.0, 'chrome');
  ball('Sink 2', [40, -140, -180], 10, 1.4, 'stone');
  crate('Crate 1', [-60, -150, -176], [16, 16, 16], 0.45, 'wood', 20);
  crate('Crate 2', [100, 130, -180], [12, 18, 12], 0.5, 'wood', -35);
  crate('Crate 3', [-150, -40, -180], [12, 12, 12], 2.5, 'steel', 10);
}
// ---- room 6, The Infinite (the Infinite agent's lines go here)
const infiniteBlocks = [];
{
  // room 6, The Infinite (Code/Rooms/Infinite.gs, InfiniteBlock.gs): boxes in room axes (min, max), centre 0, floor z -192
  const r6room = rooms[5];
  const block = (name, lo, hi, extra = {}) => {
    const size = hi.map((h, a) => +(h - lo[a]).toFixed(2));
    infiniteBlocks.push({ name: `Infinite ${name}`, pos: lo.map((l, a) => +((l + hi[a]) / 2 + r6room.pos[a]).toFixed(2)), mesh: `iblock_${size.join('x')}`,
      material: 'panel', iblockSize: size, comps: [{ type: 'InfiniteBlock', Room: { ref: 'Room 6' }, ...extra }] });
  };
  // the corridor along the -Y wall: x -170..70 inside, its ends are portals onto each other (views 1 and 2)
  block('Corridor Wall L', [-192, -128, -192], [-72, -120, -80]);
  block('Corridor Wall R', [-28, -128, -192], [78, -120, -80]);
  block('Corridor Lintel', [-72, -128, -100], [-28, -120, -80]);
  block('Corridor Roof', [-192, -192, -88], [78, -120, -80], { Style: 1 });
  block('Corridor End A', [70, -192, -192], [78, -128, -88], { View: 1, Front: [-1, 0, 0] });
  block('Corridor End B', [-178, -192, -192], [-170, -128, -88], { View: 2, Front: [1, 0, 0] });
  // the door on the floor (view 3), across y: walk through it towards +y. Its twin (view 4) hangs 250 in up near the
  // +Y wall, turned round: you come out of it facing back into the room
  // the twin's blocks ride along y with Infinite.TwinY (Drift; their scene place is y 170): you drop out of it (PUZZLES.md 6)
  for (const [tag, y, z, drift] of [['', 16, 0, false], [' High', 166, 250, true]]) {
    block(`Door${tag} Post L`, [-68, y, -192 + z], [-60, y + 8, -88 + z], { Style: 2, Drift: drift });
    block(`Door${tag} Post R`, [-4, y, -192 + z], [4, y + 8, -88 + z], { Style: 2, Drift: drift });
    block(`Door${tag} Lintel`, [-60, y, -96 + z], [-4, y + 8, -88 + z], { Style: 2, Drift: drift });
  }
  block('Door High Sill', [-68, 166, 50], [4, 174, 58], { Style: 2, Drift: true });
  // each portal block sits just past the other door's clip plane (views draw portal surfaces black)
  block('Door Portal', [-60, 20.25, -192], [-4, 21.25, -96], { View: 3, Front: [0, -1, 0], Hollow: true });
  block('Door High Portal', [-60, 170.25, 58], [-4, 171.25, 154], { View: 4, Front: [0, -1, 0], Hollow: true, Drift: true });
  // the chasm (FloorGap y 60..130): a glass rail on its near side, taller than his jump; the twin's track of light on the ceiling
  block('Chasm Rail', [-192, 52, -192], [192, 60, -40], { Style: 4 });
  block('Twin Track', [-36, -70, 190], [-28, 170, 192], { Style: 5, Front: [0, 0, -1] });
  // the window pane over the shell's window (face 0): it looks into The Fractal (InfiniteBlock Style 3)
  block('Window Pane', [-191.6, -132, -64], [-190.6, 132, 168], { Style: 3, Front: [1, 0, 0] });
}
rooms.forEach((r, i) => {
  for (let k = 0; k < (r.balls || 0); k++) {
    const b = BALLS[(i + k) % BALLS.length];
    const x = r.number === 1 ? 40 + (k % 4) * 36 : (rnd() - 0.5) * 240;
    const y = r.number === 1 ? -40 - Math.floor(k / 4) * 36 : (rnd() - 0.5) * 240;
    props.push({ name: `Ball ${r.number}.${k + 1}`, pos: [r.pos[0] + x, r.pos[1] + y, r.pos[2] - HALF + b.r + 1 + (k % 3) * 40], ...b });
  }
});
// The Shatter's teaser: a brick wall across the room between its two hatches (running bond, 12 x 10)
// the brick: 12 x 24 x 12 in (s&box; the mesh is 24 x 12 x 12 internal). Rooms 4 and 5 find the 'brick' mesh by its size
// and draw their GPU-spawned bodies with it, so it stays in the scene even with no teaser bricks.
const BRICK = [12, 24, 12];
const bricks = [];
if (rooms.some((q) => q.bricks)) {
  const r = rooms.find((q) => q.bricks);
  const along = r.next < 2 || r.prev < 2 ? 1 : 0;               // the wall runs across the path between the hatches
  const BX = 12, BY = 24, BZ = 12;
  for (let row = 0; row < 10; row++) for (let k = 0; k < 13; k++) {
    const t = -156 + k * BY + (row % 2 ? BY / 2 : 0);
    if (t > 160) continue;
    const local = along ? [0, t, -HALF + BZ / 2 + row * BZ + 0.05] : [t, 0, -HALF + BZ / 2 + row * BZ + 0.05];
    bricks.push({ name: `Brick ${row}.${k}`, pos: local.map((x, a) => x + r.pos[a]), size: along ? [BX, BY, BZ] : [BY, BX, BZ] });
  }
}
// static colliders lining a solid room: floor, ceiling and four walls (a doorway left in each open hatch)
const statics = [];
rooms.filter((r) => r.solid).forEach((r) => {
  const T = 24, S = HALF + T / 2, L = 2 * HALF + 2 * T;
  const add = (name, c, s) => statics.push({ name: `${r.name} ${name}`, pos: c.map((x, a) => x + r.pos[a]), size: s });
  // the floor, split round a floor gap (a band across y, full width): no invisible floor under the chasm
  if (r.floorGap) {
    const [, , y0, y1] = r.floorGap, lo = -L / 2, hi = L / 2;
    if (y0 > lo) add('floor a', [0, (lo + y0) / 2, -S], [L, y0 - lo, T]);
    if (y1 < hi) add('floor b', [0, (y1 + hi) / 2, -S], [L, hi - y1, T]);
  } else add('floor', [0, 0, -S], [L, L, T]);
  add('ceiling', [0, 0, S], [L, L, T]);
  [0, 1, 2, 3].forEach((f) => {
    const a = f < 2 ? 0 : 1, s = f % 2 ? 1 : -1, o = 1 - a;
    const at = (along, z, width, height) => { const c = [0, 0, z]; c[a] = s * S; c[o] = along; const sz = [0, 0, height]; sz[a] = T; sz[o] = width; return [c, sz]; };
    if (f === r.next || f === r.prev) {
      // a doorway: the wall either side of the hatch, and above it (the hatch spans -HATCH..HATCH along, floor to 2 HATCH up)
      const w = L / 2 - HATCH, top = -HALF + 2 * HATCH;
      for (const [n, [c, sz]] of [['l', at(-(HATCH + w / 2), 0, w, L)], ['r', at(HATCH + w / 2, 0, w, L)],
        ['top', at(0, (top + L / 2) / 2, 2 * HATCH, L / 2 - top)]]) add(`wall ${f}${n}`, c, sz);
    } else {
      const [c, sz] = at(0, 0, L, L);
      add(`wall ${f}`, c, sz);
    }
  });
});

// ---------------------------------------------------------------- entities (s&box space), then the two scene files
const objects = [];
const obj = (o) => { objects.push(o); return o; };
rooms.forEach((r, i) => {
  r.light = i;
  obj({ name: `Room ${r.number}`, pos: r.pos, mesh: 'room', material: 'panel', room: r,
    comps: [
      { type: 'Room', Number: r.number, Title: encode(r.name), Tint: [...r.tint, 1], Serial: [100 + Math.floor(rnd() * 900), 100 + Math.floor(rnd() * 900), 100 + Math.floor(rnd() * 900)],
        Light: i, Next: r.next, Prev: r.prev, Soft: !!r.soft, Dread: r.dread || 0, Window: r.window ?? -1, WindowView: r.view ?? 0, Pit: !!r.pit,
        // every room is a survival puzzle (PUZZLES.md): its next hatch stays shut until the show solves it; floorGap:
        // [xmin, xmax, ymin, ymax] (room axes) takes the floor away there (a chasm: falling 300 in is death)
        Puzzle: r.puzzle ?? true, FloorGap: r.floorGap ?? [0, 0, 0, 0] },
      { type: r.show },
    ] });
});
props.forEach((p) => obj({ name: p.name, pos: p.pos, mesh: `ball${p.r}`, material: p.mat, prop: p }));
floodProps.forEach((p) => obj({ name: `Flood ${p.name}`, pos: p.pos, mesh: p.mesh, material: p.mat, floodProp: p }));
infiniteBlocks.forEach((b) => obj(b));
bricks.forEach((b) => obj({ name: b.name, pos: b.pos, mesh: 'brick', material: 'brick', brick: b }));
statics.forEach((s) => obj({ name: s.name, pos: s.pos, solid: s }));
// the visitors: Terry, the s&box citizen, standing in room 1 (the GameObject is at the feet)
const home = rooms[0];
for (let slot = 0; slot < 4; slot++) {
  const off = [[-122, 0], [-122, 40], [-150, -30], [-150, 30]][slot];   // the arrival spot: in room 1's safe spot (PACING: the room engages on his first step out)
  obj({ name: slot === 0 ? 'Visitor' : `Visitor (player ${slot + 1})`, pos: [home.pos[0] + off[0], home.pos[1] + off[1], home.pos[2] - HALF + 1],
    mesh: 'citizen', material: 'jumpsuit', visitor: true, comps: [{ type: 'Visitor', Slot: slot, Home: { ref: 'Room 1' } }] });
}
// the narrator: June on the intercom (Code/Narrator.gs, STORY.md)
obj({ name: 'Narrator', pos: home.pos, comps: [{ type: 'Narrator' }, { type: 'NarratorSubtitles0' }, { type: 'NarratorSubtitles1' }, { type: 'NarratorSubtitles2' }] });   // the subtitles, in three parts (Code/NarratorSubtitles.gs)
// parallel helpers for rooms 4 and 5: a GPU# show runs on one GPU thread, so each crew instance takes 1/N of the bodies
for (let k = 0; k < 32; k++) obj({ name: `Rewind Crew ${k}`, pos: rooms[3].pos, comps: [{ type: 'RewindCrew', Index: k }] });
for (let k = 0; k < 64; k++) obj({ name: `Shatter Crew ${k}`, pos: rooms[4].pos, comps: [{ type: 'ShatterCrew', Index: k }] });
objects.forEach((o, i) => { o.id = i + 1; });
const byName = Object.fromEntries(objects.map((o) => [o.name, o]));

const runtime = {
  schema: 1,
  camera: { position: toInt([home.pos[0] - 150, home.pos[1], home.pos[2] - 120]), target: toInt([home.pos[0] + 200, home.pos[1], home.pos[2] - 100]), fov: 80, near: 0.05, far: 0 },
  environment: {
    sky_top: [0, 0, 0], sky_horizon: [0, 0, 0], sky_ground: [0, 0, 0],
    sun: { direction: [0, -1, 0], color: [0, 0, 0], intensity: 0, shadows: false },
    ambient: [0.012, 0.012, 0.016],
    fog: { color: [0.004, 0.005, 0.007], density: 0.045, start: 2, heightFalloff: 0 },
    exposure: 1.2,
  },
  materials: [
    { name: 'panel', color: [0.32, 0.33, 0.34, 1], roughness: 0.45, metallic: 0.6 },
    { name: 'chrome', color: [0.9, 0.9, 0.88, 1], roughness: 0.12, metallic: 1 },
    { name: 'rubber', color: [0.85, 0.12, 0.05, 1], roughness: 0.5, emissive: [0.08, 0.01, 0.0] },
    { name: 'bone', color: [0.85, 0.82, 0.74, 1], roughness: 0.45, emissive: [0.03, 0.03, 0.025] },
    { name: 'brick', color: [0.75, 0.4, 0.25, 1], roughness: 0.7, emissive: [0.12, 0.04, 0.015] },
    { name: 'jumpsuit', color: [0.85, 0.32, 0.06, 1], roughness: 0.8 },
    { name: 'buoy', color: [0.95, 0.75, 0.1, 1], roughness: 0.4, emissive: [0.05, 0.035, 0] },
    { name: 'stone', color: [0.35, 0.36, 0.38, 1], roughness: 0.85 },
    { name: 'wood', color: [0.55, 0.36, 0.18, 1], roughness: 0.75 },
    { name: 'steel', color: [0.55, 0.57, 0.6, 1], roughness: 0.3, metallic: 1 },
  ],
  meshes: [
    { name: 'room', obj: 'models/room.obj' },
    ...[8, 10, 12, 16].map((r) => ({ name: `ball${r}`, primitive: 'sphere', radius: r6(r * INCH), segments: 28 })),
    ...[...new Set(floodProps.map((p) => p.mesh))].map((m) => {
      const p = floodProps.find((q) => q.mesh === m);
      return p.half ? { name: m, primitive: 'box', size: sizeInt(p.half.map((h) => h * 2)) } : { name: m, primitive: 'sphere', radius: r6(p.r * INCH), segments: 32 };
    }),
    ...[...new Set(infiniteBlocks.map((b) => b.mesh))].map((m) => ({ name: m, primitive: 'box', size: sizeInt(infiniteBlocks.find((b) => b.mesh === m).iblockSize) })),
    { name: 'brick', primitive: 'box', size: sizeInt(BRICK) },
    { name: 'citizen', gltf: 'models/citizen.glb' },
  ],
  entities: objects.map((o) => {
    const e = { id: o.id, name: o.name, position: toInt(o.pos), rotation: [0, 0, 0, 1] };
    if (o.mesh) Object.assign(e, { mesh: o.mesh, material: o.material });
    // a room's body only carries it (kinematic) and runs its OnPhysicsStep: it collides with nothing (mask 0)
    if (o.room) Object.assign(e, { body: { type: 'kinematic', shape: 'sphere', radius: 0.1, category: 2, mask: 0 }, castShadows: false });
    // the soft rooms' balls feel their room's gravity (Room.OnPhysicsStep), not the world's
    if (o.floodProp) {
      e.body = o.floodProp.body;
      if (o.floodProp.yaw) { const a = (o.floodProp.yaw * Math.PI) / 360; e.rotation = [0, r6(Math.sin(a)), 0, r6(Math.cos(a))]; }
    }
    if (o.prop) e.body = { type: 'dynamic', shape: 'sphere', radius: r6(o.prop.r * INCH), mass: o.prop.r * 1.5, friction: 0.5, restitution: 0.5, gravity_scale: 0 };
    if (o.brick) Object.assign(e, {
      body: { type: 'dynamic', shape: 'box', size: sizeInt(o.brick.size), mass: 4, friction: 0.7, restitution: 0.05 } });
    if (o.solid) e.body = { type: 'static', shape: 'box', size: sizeInt(o.solid.size), friction: 0.7, restitution: 0.1 };
    if (o.visitor) Object.assign(e, {
      body: { type: 'kinematic', shape: 'capsule', radius: r6(14 * INCH), height: r6(72 * INCH), center: [0, r6(36 * INCH), 0] },
      animation: { clip: 'citizen/idle', speed: 1, loop: true, time: 0 } });
    if (o.comps) e.components = o.comps.map((c) => ({
      ...Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v && v.ref ? byName[v.ref].id : v])), enabled: true }));
    return e;
  }),
  lights: rooms.map((r) => ({ type: 'point', position: toInt(r.pos), color: r.tint, intensity: 3, range: r6(300 * INCH) })),
};
const line = (x) => JSON.stringify(x);
const block = (o) => Object.entries(o).map(([k, v]) => `  ${line(k)}: ${Array.isArray(v) ? `[\n${v.map((e) => '    ' + line(e)).join(',\n')}\n  ]` : line(v)}`);
fs.writeFileSync(path.join(root, 'scene.json'), `{\n${block(runtime).join(',\n')}\n}\n`);

// the s&box scene: the same GameObjects with their GPU components (see the Cube's make-scene.mjs)
const guid = (s) => {
  const h = createHash('md5').update('sgpu-hypercube:' + s).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};
const vec = (v) => v.map(r6).join(',');
const sceneObjects = objects.map((o) => {
  const comps = [];
  if (o.prop) {
    const s = o.prop.r / 25;
    comps.push({ __type: 'Sandbox.ModelRenderer', __guid: guid(`${o.name}/model`), BodyGroups: '__ALL_BODY_GROUPS__',
      MaterialOverride: 'materials/default.vmat', Model: 'models/dev/sphere.vmdl', RenderType: 'On', Tint: '0.42,0.36,0.28,1' });
    comps.push({ __type: 'Sandbox.SphereCollider', __guid: guid(`${o.name}/collider`), Radius: 25, Center: '0,0,0', Static: false, IsTrigger: false });
    comps.push({ __type: 'Sandbox.Rigidbody', __guid: guid(`${o.name}/rigidbody`), Gravity: false, MotionEnabled: true, StartAsleep: false, MassOverride: 0 });
    o.sboxScale = [s, s, s];
  }
  if (o.brick) {
    comps.push({ __type: 'Sandbox.ModelRenderer', __guid: guid(`${o.name}/model`), BodyGroups: '__ALL_BODY_GROUPS__',
      MaterialOverride: 'materials/default.vmat', Model: 'models/dev/box.vmdl', RenderType: 'On', Tint: '0.42,0.2,0.12,1' });
    comps.push({ __type: 'Sandbox.BoxCollider', __guid: guid(`${o.name}/collider`), Scale: '50,50,50', Center: '0,0,0', Static: false, IsTrigger: false });
    comps.push({ __type: 'Sandbox.Rigidbody', __guid: guid(`${o.name}/rigidbody`), Gravity: true, MotionEnabled: true, StartAsleep: false, MassOverride: 4 });
    o.sboxScale = o.brick.size.map((x) => x / 50);
  }
  if (o.solid)
    comps.push({ __type: 'Sandbox.BoxCollider', __guid: guid(`${o.name}/collider`), Scale: vec(o.solid.size), Center: '0,0,0', Static: true, IsTrigger: false });
  if (o.room) {
    comps.push({ __type: 'Sandbox.ModelRenderer', __guid: guid(`${o.name}/model`), BodyGroups: '__ALL_BODY_GROUPS__',
      MaterialOverride: 'materials/default.vmat', Model: 'models/hypercube_room.vmdl', RenderType: 'On', Tint: '0.32,0.33,0.34,1' });
    comps.push({ __type: 'Sandbox.SphereCollider', __guid: guid(`${o.name}/collider`), Radius: r6(0.1 / INCH), Center: '0,0,0', Static: false, IsTrigger: true });
    comps.push({ __type: 'Sandbox.Rigidbody', __guid: guid(`${o.name}/rigidbody`), Gravity: false, MotionEnabled: false, StartAsleep: false, MassOverride: 0 });
    comps.push({ __type: 'Sandbox.PointLight', __guid: guid(`${o.name}/light`), LightColor: `${vec(o.room.tint)},1`, Intensity: 3, Radius: 300, Shadows: false });
  }
  if (o.visitor) {
    comps.push({ __type: 'Sandbox.SkinnedModelRenderer', __guid: guid(`${o.name}/model`), AnimationGraph: null,
      BodyGroups: 341, BoneMergeTarget: null, CreateAttachments: false, CreateBoneObjects: false, Model: 'models/citizen/citizen.vmdl',
      PlaybackRate: 1, RenderType: 'On', Tint: '1,1,1,1', UseAnimGraph: false });
    comps.push({ __type: 'Sandbox.CapsuleCollider', __guid: guid(`${o.name}/collider`), Start: '0,0,14', End: '0,0,58', Radius: 14,
      Static: false, IsTrigger: false, Friction: 0, Elasticity: 0 });
    comps.push({ __type: 'Sandbox.Rigidbody', __guid: guid(`${o.name}/rigidbody`), Gravity: false, MotionEnabled: false,
      StartAsleep: false, MassOverride: 80 });
  }
  (o.comps || []).forEach((c, i) => {
    const { type, ...values } = c;
    const fields = Object.fromEntries(Object.entries(values).map(([k, v]) =>
      [k, v && v.ref ? { _type: 'gameobject', go: guid(v.ref) } : Array.isArray(v) ? vec(v) : v]));
    comps.push({ __type: 'Sandbox.GpuComponent', __guid: guid(`${o.name}/gpu/${i}`), __enabled: true, Flags: 0, ComponentType: type, ...fields });
  });
  return { __guid: guid(o.name), Flags: 0, Name: o.name, Position: vec(o.pos), Rotation: '0,0,0,1',
    ...(o.sboxScale ? { Scale: vec(o.sboxScale) } : {}), Enabled: true, Components: comps };
});
sceneObjects.unshift({ __guid: guid('Camera'), Flags: 0, Name: 'Main Camera', Position: vec([home.pos[0] - 150, home.pos[1], home.pos[2] - 120]), Rotation: '0,0,0,1', Enabled: true,
  Components: [{ __type: 'Sandbox.CameraComponent', __guid: guid('Camera/camera'), BackgroundColor: '0,0,0,1', ClearFlags: 'All', FieldOfView: 80, IsMainCamera: true,
    Orthographic: false, OrthographicHeight: 1204, Priority: 1, RenderExcludeTags: '', RenderTags: '', TargetEye: 'None', Viewport: '0,0,1,1', ZFar: 20000, ZNear: 2 }] });
const scene = {
  __guid: guid('scene'), GameObjects: sceneObjects,
  SceneProperties: { FixedUpdateFrequency: 60, MaxFixedUpdates: 5, NetworkFrequency: 30, NetworkInterpolation: true, ThreadedAnimation: true, TimeScale: 1, UseFixedUpdate: true, NavMesh: { Enabled: false } },
  Title: 'hypercube', Description: 'Hypercube: nine GPU showcase rooms in a 3 x 3 grid, walked through hatches.', ResourceVersion: 1, __references: [], __version: 1,
};
fs.mkdirSync(path.join(root, 'Assets', 'scenes'), { recursive: true });
fs.writeFileSync(path.join(root, 'Assets', 'scenes', 'hypercube.scene'), JSON.stringify(scene, null, 2).replace(/"__ALL_BODY_GROUPS__"/g, '18446744073709551615') + '\n');
console.log(`hypercube: ${rooms.length} rooms, ${props.length} balls, ${bricks.length} bricks, ${statics.length} static colliders, ${F.length} quads per room`);
