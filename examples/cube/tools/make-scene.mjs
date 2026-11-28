// Generates The Cube's scene and assets:
//   scene.json                    the runtime scene (sgpu-player; internal space: metres, +Y up)
//   Assets/scenes/cube.scene      the s&box scene (the editor; s&box space: inches, X forward, Y left, Z up)
//   models/room.obj               one room: inward walls (an 8 in grid, so the walls can move), hatch tunnels, the outer
//                                 shell and the hatch doors; uv.x says which part a vertex is (Cube.gs), uv.y its face
//   textures/digits.png           a stencil font for the serial numbers on the hatch frames
//   textures/grime.png            tileable noise for the panels
//
// The lattice is 3 x 3 x 3 cells, 416 in apart; 20 of them hold rooms, 7 are empty so rooms can slide. Room sizes are
// Cube.gs's constants (Half 192, Wall 12, HatchHalf 48, Pitch 416).
//   node examples/cube/tools/make-scene.mjs
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const INCH = 0.0254;
const HALF = 192, WALL = 12, HATCH = 48, PITCH = 416, GRID = 8;   // GRID: fine enough that the mesh follows Well()'s ripple to under an inch
const r6 = (x) => +x.toFixed(6);
const toInt = (p) => [-p[1], p[2], -p[0]].map((x) => r6(x * INCH));       // s&box point -> internal (metres)
const dirInt = (p) => [-p[1], p[2], -p[0]].map(r6);                        // s&box direction -> internal

// ---------------------------------------------------------------- the room mesh (OBJ, internal space)
// part codes in uv.x: 0 inner wall, 2 hatch tunnel, 3 outer shell, 10 / 11 door halves; uv.y = face (0 -X, 1 +X, 2 -Y,
// 3 +Y, 4 -Z, 5 +Z). The OBJ loader flips v, so v is written as 1 - face.
const V = [], VN = [], VT = [], F = [];
const vt = new Map(), vn = new Map();
const idx = (map, arr, key, val) => { if (!map.has(key)) { arr.push(val); map.set(key, arr.length); } return map.get(key); };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const quad = (corners, normal, part, face) => {
  // corners in order around the quad; flipped if needed so they wind counter-clockwise seen from the normal's side
  const e1 = corners[1].map((x, i) => x - corners[0][i]), e2 = corners[2].map((x, i) => x - corners[0][i]);
  const c = cross(e1, e2);
  if (c[0] * normal[0] + c[1] * normal[1] + c[2] * normal[2] < 0) corners = [...corners].reverse();
  const n = idx(vn, VN, normal.join(), dirInt(normal));
  const t = idx(vt, VT, `${part},${face}`, [part, 1 - face]);
  F.push(corners.map((q) => { V.push(toInt(q)); return `${V.length}/${t}/${n}`; }));
};
// a face's own 2D axes (Cube.gs FaceUv): X faces (y, z), Y faces (x, z), Z faces (x, y): walls keep v vertical
const UAX = [1, 0, 0], VAX = [2, 2, 1];
const facePoint = (a, d, u, v) => { const q = [0, 0, 0]; q[a] = d; q[UAX[a]] = u; q[VAX[a]] = v; return q; };
// a rectangle in a face's plane (a = d), u0..u1 x v0..v1, facing +a (out) or -a (in)
const rect = (a, d, u0, u1, v0, v1, out, part, face) => {
  const n = [0, 0, 0]; n[a] = out ? 1 : -1;
  quad([facePoint(a, d, u0, v0), facePoint(a, d, u1, v0), facePoint(a, d, u1, v1), facePoint(a, d, u0, v1)], n, part, face);
};
const OUT = HALF + WALL;
for (let a = 0; a < 3; a++) for (const s of [-1, 1]) {
  const face = a * 2 + (s > 0 ? 1 : 0);
  // inner wall, a GRID-inch grid with the hatch left open; facing the room (-s)
  for (let u = -HALF; u < HALF; u += GRID) for (let v = -HALF; v < HALF; v += GRID) {
    if (u >= -HATCH && u < HATCH && v >= -HATCH && v < HATCH) continue;
    rect(a, s * HALF, u, u + GRID, v, v + GRID, s < 0, 0, face);
  }
  // outer shell: a frame around the hatch; facing out (+s)
  for (const [u0, u1, v0, v1] of [[-OUT, -HATCH, -OUT, OUT], [HATCH, OUT, -OUT, OUT], [-HATCH, HATCH, -OUT, -HATCH], [-HATCH, HATCH, HATCH, OUT]])
    rect(a, s * OUT, u0, u1, v0, v1, s > 0, 3, face);
  // hatch tunnel: four sides from the inner wall to the shell, facing the hatch's axis
  for (const [ax, side] of [[UAX[a], -1], [UAX[a], 1], [VAX[a], -1], [VAX[a], 1]]) {
    const other = ax === UAX[a] ? VAX[a] : UAX[a];
    const q = (k, along) => { const r = [0, 0, 0]; r[a] = along; r[ax] = side * HATCH; r[other] = k; return r; };
    const n = [0, 0, 0]; n[ax] = -side;
    quad([q(-HATCH, s * HALF), q(HATCH, s * HALF), q(HATCH, s * OUT), q(-HATCH, s * OUT)], n, 2, face);
  }
  // the door: two halves in the middle of the tunnel (split along u), 3 in thick, both sides and the meeting edge
  const mid = s * (HALF + WALL / 2);
  for (const half of [0, 1]) {
    const u0 = half ? 0 : -HATCH, u1 = half ? HATCH : 0;
    rect(a, mid - 1.5 * s, u0, u1, -HATCH, HATCH, s < 0, 10 + half, face);
    rect(a, mid + 1.5 * s, u0, u1, -HATCH, HATCH, s > 0, 10 + half, face);
    const n = [0, 0, 0]; n[UAX[a]] = half ? -1 : 1;
    quad([facePoint(a, mid - 1.5, 0, -HATCH), facePoint(a, mid + 1.5, 0, -HATCH), facePoint(a, mid + 1.5, 0, HATCH), facePoint(a, mid - 1.5, 0, HATCH)], n, 10 + half, face);
  }
}
fs.mkdirSync(path.join(root, 'models'), { recursive: true });
fs.writeFileSync(path.join(root, 'models', 'room.obj'),
  '# The Cube: one room (tools/make-scene.mjs). uv.x = part, 1 - uv.y = face.\n' +
  V.map((p) => `v ${p.join(' ')}`).join('\n') + '\n' + VN.map((n) => `vn ${n.join(' ')}`).join('\n') + '\n' +
  VT.map((t) => `vt ${t.join(' ')}`).join('\n') + '\n' + F.map((f) => `f ${f.join(' ')}`).join('\n') + '\n');

// the same room for the s&box editor: Assets/models/cube_room.obj (inches) and a ModelDoc model importing it, so the
// rooms' ModelRenderers show the walls in the Scene view and editor Play exports them (the UVs carry Cube.gs's part /
// face codes unchanged). Internal (a, b, c) m is s&box (-c, -a, b) / INCH; ModelDoc imports an OBJ as Y-up, so a file
// point (x, y, z) lands at s&box (z, x, y): the file holds s&box (y, z, x) = (-a, b, -c) / INCH
const toSbox = (q, scale) => [-q[0], q[1], -q[2]].map((x) => r6(x * scale));
fs.mkdirSync(path.join(root, 'Assets', 'models'), { recursive: true });
fs.writeFileSync(path.join(root, 'Assets', 'models', 'cube_room.obj'),
  '# The Cube: one room for the s&box editor, laid out for ModelDoc (Y-up OBJ import) (tools/make-scene.mjs; models/room.obj is the runtime copy). uv.x = part, 1 - uv.y = face.\n' +
  V.map((q) => `v ${toSbox(q, 1 / INCH).join(' ')}`).join('\n') + '\n' + VN.map((n) => `vn ${toSbox(n, 1).join(' ')}`).join('\n') + '\n' +
  VT.map((t) => `vt ${t.join(' ')}`).join('\n') + '\n' + F.map((f) => `f ${f.join(' ')}`).join('\n') + '\n');
fs.writeFileSync(path.join(root, 'Assets', 'models', 'cube_room.vmdl'), [
  '<!-- kv3 encoding:text:version{e21c7f3c-8a33-41c5-9977-a76d3a32aa0d} format:modeldoc29:version{3cec427c-1b0e-4d48-a90a-0436f33a6041} -->',
  '{', '\trootNode = ', '\t{', '\t\t_class = "RootNode"', '\t\tchildren = ', '\t\t[', '\t\t\t{', '\t\t\t\t_class = "RenderMeshList"',
  '\t\t\t\tchildren = ', '\t\t\t\t[', '\t\t\t\t\t{', '\t\t\t\t\t\t_class = "RenderMeshFile"', '\t\t\t\t\t\tfilename = "models/cube_room.obj"',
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
// stencil digits 0-9, 5 x 7 cells each (gaps in the strokes, as a stencil has), 32 x 48 px per glyph
const GLYPHS = [
  ['.###.', '#...#', '#...#', '.....', '#...#', '#...#', '.###.'],
  ['..#..', '.##..', '..#..', '.....', '..#..', '..#..', '.###.'],
  ['.###.', '#...#', '....#', '..##.', '.#...', '#....', '#####'],
  ['####.', '....#', '....#', '.###.', '....#', '....#', '####.'],
  ['#..#.', '#..#.', '#..#.', '#####', '...#.', '...#.', '...#.'],
  ['#####', '#....', '####.', '.....', '....#', '#...#', '.###.'],
  ['.###.', '#....', '#....', '####.', '#...#', '#...#', '.###.'],
  ['#####', '....#', '...#.', '.....', '..#..', '..#..', '..#..'],
  ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'],
  ['.###.', '#...#', '#...#', '.####', '....#', '....#', '.###.'],
];
{
  const GW = 32, GH = 48, W = GW * 10, H = GH;
  const px = Buffer.alloc(W * H * 4);
  for (let g = 0; g < 10; g++) for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
    const cx = Math.floor((x - 3) / 5.2), cy = Math.floor((y - 3) / 6);
    const on = cx >= 0 && cx < 5 && cy >= 0 && cy < 7 && GLYPHS[g][cy][cx] === '#';
    const o = (y * W + g * GW + x) * 4;
    px[o] = px[o + 1] = px[o + 2] = on ? 255 : 0; px[o + 3] = 255;
  }
  writePng(path.join(root, 'textures', 'digits.png'), W, H, px);
}
{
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
  writePng(path.join(root, 'textures', 'grime.png'), N, N, px);
}

// ---------------------------------------------------------------- the lattice
const TRAP = { Safe: 0, Laser: 1, Gravity: 2 };
// home (1,1,1) has nothing above or below it, so its floor and ceiling hatches stay shut and its balls stay in
const empty = new Set(['0,0,2', '2,2,0', '2,0,1', '0,2,0', '1,2,2', '2,1,2', '0,1,1', '1,1,0', '1,1,2']);
const rnd = (() => { let s = 1234567; return () => ((s = Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9 | 0) >>> 0) / 4294967296; })();
// the film's rooms: amber and white "safe" rooms, red traps, blue and green ones that play with gravity
const tints = {
  Safe: [[1.0, 0.62, 0.25], [0.85, 0.9, 1.0], [0.55, 1.0, 0.45]],
  Laser: [[1.0, 0.16, 0.08], [1.0, 0.3, 0.12]],
  Gravity: [[0.2, 0.45, 1.0], [0.15, 0.85, 0.9]],
};
const kindOf = (x, y, z) => {
  if (x === 1 && y === 1 && z === 1) return 'Safe';
  const k = ['Safe', 'Laser', 'Gravity'][(x * 7 + y * 5 + z * 3) % 3];
  return k;
};
const sides = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]];
const rooms = [];
for (let z = 0; z < 3; z++) for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) {
  if (empty.has(`${x},${y},${z}`)) continue;
  const kind = kindOf(x, y, z);
  const tint = tints[kind][rooms.length % tints[kind].length];
  rooms.push({
    name: `Room ${x}${y}${z}`, cell: [x, y, z], pos: [(x - 1) * PITCH, (y - 1) * PITCH, (z - 1) * PITCH], kind, tint,
    serial: [100 + Math.floor(rnd() * 900), 100 + Math.floor(rnd() * 900), 100 + Math.floor(rnd() * 900)],
    side: sides[rooms.length % 4], danger: +(rnd() * 0.6).toFixed(2),
  });
}
const home = rooms.find((r) => r.cell.join() === '1,1,1');
// the room next to home (towards +X) starts close to firing its lasers: walk through its hatch and wait a few seconds
const nextDoor = rooms.find((r) => r.cell.join() === '2,1,1');
nextDoor.kind = 'Laser'; nextDoor.tint = tints.Laser[0]; nextDoor.danger = 0.7; nextDoor.side = [-1, 0, 0];   // sweeps towards the hatch from home
// the room to the left of the start view (+Y) plays with gravity
const left = rooms.find((r) => r.cell.join() === '1,2,1');
left.kind = 'Gravity'; left.tint = tints.Gravity[0]; left.danger = 0.3; left.side = [0, 1, 0];

// balls (chrome, rubber, bone): the room walls are Cube.gs's analytic membrane, which they bounce off; a handful in every
// room, more in the gravity rooms, and 16 in home, in front of the start view, for the bouncy holes
const BALLS = [{ r: 8, mat: 'rubber' }, { r: 12, mat: 'chrome' }, { r: 16, mat: 'bone' }, { r: 10, mat: 'rubber' }];
const props = [];
rooms.forEach((r, i) => {
  const n = r === home ? 16 : r.kind === 'Gravity' ? 9 : 3 + (i % 3);
  for (let k = 0; k < n; k++) {
    const b = BALLS[(i + k) % BALLS.length];
    const x = r === home ? 64 + (k % 4) * 36 : (rnd() - 0.5) * 260;   // home: a 4 x 4 cluster, front right of the start view
    const y = r === home ? -64 - Math.floor(k / 4) * 36 : (rnd() - 0.5) * 260;
    const p = [r.pos[0] + x, r.pos[1] + y, r.pos[2] - HALF + b.r + 1 + (r === home ? 0 : (k % 4) * 30)];
    props.push({ name: `Ball ${props.length + 1}`, pos: p, ...b });
  }
});

// ---------------------------------------------------------------- entities (s&box space), then the two scene files
const objects = [];
const obj = (o) => { objects.push(o); return o; };
rooms.forEach((r, i) => {
  r.light = i;
  obj({ name: r.name, pos: r.pos, mesh: 'room', material: 'panel', room: true,
    comps: [{ type: 'Cube', Kind: TRAP[r.kind], Tint: [...r.tint, 1], Serial: r.serial, Side: r.side, StartDanger: r.danger, Light: i }] });
});
props.forEach((p) => obj({ name: p.name, pos: p.pos, mesh: `ball${p.r}`, material: p.mat, prop: p }));
// the prisoners: Terry, the s&box citizen (models/citizen.glb, from models/citizen/citizen.vmdl), standing on the home
// floor (the GameObject is at the feet; the capsule's centre 36 in above). Each has a pool of GIBS hidden pieces
// (Code/Gib.gs) for when the laser grid dices him, parked under the lattice.
const GIBS = 160;   // Prisoner.MaxPieces
const prisoners = [];
for (let slot = 0; slot < 4; slot++) {
  const off = [[-60, -40], [-60, 40], [-120, -40], [-120, 40]][slot];
  prisoners.push(obj({ name: slot === 0 ? 'Prisoner' : `Prisoner (player ${slot + 1})`, pos: [home.pos[0] + off[0], home.pos[1] + off[1], home.pos[2] - HALF + 1],
    mesh: 'citizen', material: 'jumpsuit', prisoner: true, comps: [{ type: 'Prisoner', Slot: slot, Home: { ref: home.name } }] }));
}
prisoners.forEach((p, slot) => {
  for (let k = 0; k < GIBS; k++)
    obj({ name: `Gib ${slot + 1}.${k}`, pos: [0, 0, -12000 - slot * 300], mesh: 'citizen', material: 'jumpsuit', gib: true, owner: p.name,
      comps: [{ type: 'Gib', Owner: { ref: p.name }, Index: k }] });
});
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
    { name: 'jumpsuit', color: [0.85, 0.32, 0.06, 1], roughness: 0.8 },
  ],
  meshes: [
    { name: 'room', obj: 'models/room.obj' },
    ...[8, 10, 12, 16].map((r) => ({ name: `ball${r}`, primitive: 'sphere', radius: r6(r * INCH), segments: 28 })),
    { name: 'citizen', gltf: 'models/citizen.glb' },
  ],
  entities: objects.map((o) => {
    const e = { id: o.id, name: o.name, position: toInt(o.pos), rotation: [0, 0, 0, 1], mesh: o.mesh, material: o.material };
    // a room's body only carries it (kinematic) and runs its OnPhysicsStep: it collides with nothing (mask 0)
    if (o.room) Object.assign(e, { body: { type: 'kinematic', shape: 'sphere', radius: 0.1, category: 2, mask: 0 }, castShadows: false });
    if (o.prop) e.body = { type: 'dynamic', shape: 'sphere', radius: r6(o.prop.r * INCH), mass: o.prop.r * 1.5, friction: 0.5, restitution: 0.5, gravity_scale: 0 };
    if (o.prisoner) Object.assign(e, {
      body: { type: 'kinematic', shape: 'capsule', radius: r6(14 * INCH), height: r6(72 * INCH), center: [0, r6(36 * INCH), 0] },
      animation: { clip: 'citizen/idle', speed: 1, loop: true, time: 0 } });
    if (o.gib) Object.assign(e, { visible: false, castShadows: false });
    if (o.comps) e.components = o.comps.map((c) => ({
      ...Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v && v.ref ? byName[v.ref].id : v])), enabled: true }));
    return e;
  }),
  lights: rooms.map((r) => ({ type: 'point', position: toInt(r.pos), color: r.tint, intensity: 3, range: r6(300 * INCH) })),
};
const line = (x) => JSON.stringify(x);
const block = (o) => Object.entries(o).map(([k, v]) => `  ${line(k)}: ${Array.isArray(v) ? `[\n${v.map((e) => '    ' + line(e)).join(',\n')}\n  ]` : line(v)}`);
fs.writeFileSync(path.join(root, 'scene.json'), `{\n${block(runtime).join(',\n')}\n}\n`);

// the s&box scene: the same GameObjects with their GPU components; rooms draw Assets/models/cube_room.vmdl (models/room.obj's twin)
const guid = (s) => {
  const h = createHash('md5').update('sgpu-cube:' + s).digest('hex');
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
  if (o.room) {
    // the room mesh (Assets/models/cube_room.vmdl) in the panel colour; its body only carries it and runs its
    // OnPhysicsStep: a trigger (collides with nothing - the exporter writes "mask": 0) on a kinematic rigidbody
    comps.push({ __type: 'Sandbox.ModelRenderer', __guid: guid(`${o.name}/model`), BodyGroups: '__ALL_BODY_GROUPS__',
      MaterialOverride: 'materials/default.vmat', Model: 'models/cube_room.vmdl', RenderType: 'On', Tint: '0.32,0.33,0.34,1' });
    comps.push({ __type: 'Sandbox.SphereCollider', __guid: guid(`${o.name}/collider`), Radius: r6(0.1 / INCH), Center: '0,0,0', Static: false, IsTrigger: true });
    comps.push({ __type: 'Sandbox.Rigidbody', __guid: guid(`${o.name}/rigidbody`), Gravity: false, MotionEnabled: false, StartAsleep: false, MassOverride: 0 });
    // its light (scene.json "lights"): the room's tint, 300 in range
    const r = rooms.find((q) => q.name === o.name);
    if (r) comps.push({ __type: 'Sandbox.PointLight', __guid: guid(`${o.name}/light`), LightColor: `${vec(r.tint)},1`, Intensity: 3, Radius: 300, Shadows: false });
  }
  if (o.prisoner || o.gib) {
    // the gibs' renderers start disabled: exported with their mesh, hidden (Gib.gs shows them); the same model and body
    // groups as the prisoners', so both share one exported mesh, 'citizen' (its clips and joint ids: SG_CLIP_citizen_*)
    comps.push({ __type: 'Sandbox.SkinnedModelRenderer', __guid: guid(`${o.name}/model`), ...(o.gib ? { __enabled: false } : {}), AnimationGraph: null,
      BodyGroups: 341, BoneMergeTarget: null, CreateAttachments: false, CreateBoneObjects: false, Model: 'models/citizen/citizen.vmdl',
      PlaybackRate: 1, RenderType: 'On', Tint: '1,1,1,1', UseAnimGraph: false });
  }
  if (o.prisoner) {
    // the capsule from the floor to 72 in (Prisoner.Height), radius 14; kinematic: Prisoner.gs moves it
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
// the gibs live under one folder object in the editor's hierarchy
{
  const gibs = sceneObjects.filter((g, i) => objects[i].gib);
  for (const g of gibs) sceneObjects.splice(sceneObjects.indexOf(g), 1);
  sceneObjects.push({ __guid: guid('Remains'), Flags: 0, Name: 'Remains (laser pieces)', Position: '0,0,0', Rotation: '0,0,0,1', Enabled: true,
    Components: [], Children: gibs });
}
sceneObjects.unshift({ __guid: guid('Camera'), Flags: 0, Name: 'Main Camera', Position: vec([home.pos[0] - 150, home.pos[1], home.pos[2] - 120]), Rotation: '0,0,0,1', Enabled: true,
  Components: [{ __type: 'Sandbox.CameraComponent', __guid: guid('Camera/camera'), BackgroundColor: '0,0,0,1', ClearFlags: 'All', FieldOfView: 80, IsMainCamera: true,
    Orthographic: false, OrthographicHeight: 1204, Priority: 1, RenderExcludeTags: '', RenderTags: '', TargetEye: 'None', Viewport: '0,0,1,1', ZFar: 20000, ZNear: 2 }] });
const scene = {
  __guid: guid('scene'), GameObjects: sceneObjects,
  SceneProperties: { FixedUpdateFrequency: 60, MaxFixedUpdates: 5, NetworkFrequency: 30, NetworkInterpolation: true, ThreadedAnimation: true, TimeScale: 1, UseFixedUpdate: true, NavMesh: { Enabled: false } },
  Title: 'cube', Description: 'The Cube: a lattice of rooms that shift, trap and turn gravity around; one GPU# script.', ResourceVersion: 1, __references: [], __version: 1,
};
fs.mkdirSync(path.join(root, 'Assets', 'scenes'), { recursive: true });
fs.writeFileSync(path.join(root, 'Assets', 'scenes', 'cube.scene'), JSON.stringify(scene, null, 2).replace(/"__ALL_BODY_GROUPS__"/g, '18446744073709551615') + '\n');
console.log(`cube: ${rooms.length} rooms, ${props.length} props, ${F.length} quads per room -> scene.json, Assets/scenes/cube.scene, models/room.obj, textures/`);
