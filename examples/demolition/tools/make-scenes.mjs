// Generates Demolition's levels: four structures, each in two sizes, all made of boxes (no models, no textures).
//   node examples/demolition/tools/make-scenes.mjs
// Runtime format: meters, +Y up. Component values are in s&box space (inches, X forward, Y left, Z up).
//
// Every dynamic piece carries two components: BlastSensor (the per-piece blast logic; it knows the level's charges
// from its own properties, because a CPU component sees nothing but its own fields, time and keys) and BlastBody
// (always on the GPU: applies the sensor's impulse to the rigid body and keeps the piece's score flags).
// Members that are tied together (concrete, steel) get Weld entities: breakable ball joints of the physics engine.
import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const IN = 39.3700787;
const toS = ([x, y, z]) => [-z * IN, -x * IN, y * IN];              // a point, runtime -> s&box
const r3 = (v) => v.map((x) => Math.round(x * 1000) / 1000);
const r1 = (v) => v.map((x) => Math.round(x * 10) / 10);
const yaw = (a) => [0, Math.sin(a / 2), 0, Math.cos(a / 2)];        // rotation about +Y (runtime)
const hash = (n) => { let x = (n | 0) * 374761393 + 668265263; x = (x ^ (x >>> 13)) * 1274126177; return ((x ^ (x >>> 16)) >>> 0) / 4294967296; };

const MAT = {                                   // density kg/m3, friction, strength (kPa s of blast it takes to break), tint
  brick:    { density: 1900, friction: 0.8,  strength: 3,   tint: [0.62, 0.27, 0.19] },
  block:    { density: 1400, friction: 0.8,  strength: 1,   tint: [0.66, 0.63, 0.58] },
  concrete: { density: 2400, friction: 0.75, strength: 2.5,   tint: [0.62, 0.62, 0.60] },
  // steel members are drawn as solid boxes but stand for I-sections: about a tenth of the box is metal
  steel:    { density: 800,  friction: 0.5,  strength: 12,  tint: [0.25, 0.33, 0.42] },
};
const MAX_CHARGES = 16, MAX_GROUPS = 6;
// Every dynamic piece is a box body. `--hulls` gives each one to the physics engine as a convex hull of its eight
// corners instead: that was tried because in the WEB build on Apple GPUs (Chrome, Metal) box against box finds wrong
// contact points or none, so boxes sink through each other and the ground (27 Nov 2026; examples/scenes shows it
// too), and hull against hull and hull against box are right there. But tall hull stacks creep where box stacks rest
// (the 60-course chimney fell over by itself in 2 runs of 3) and fast hull debris can pass through the ground, so
// boxes stay the default until the web build's box contacts are fixed.
const BOXES = !process.argv.includes('--hulls');
const CORNERS = [-0.5, 0.5].flatMap((x) => [-0.5, 0.5].flatMap((y) => [-0.5, 0.5].map((z) => [x, y, z])));
const SHAPE = BOXES ? { shape: 'box', size: [1, 1, 1] } : { shape: 'hull', points: CORNERS };

function level(name, title) {
  const L = { name, title, id: 1, entities: [], pieces: [], welds: 0, charges: [], protectedCount: 0, focus: [0, 8, 0], eye: [30, 14, 30],
              safe: [-10, -10, 10, 10], bodies: 0 };
  const push = (e) => { e.id = L.id++; L.entities.push(e); return e; };
  L.visual = (nm, pos, size, tint, rot) => push({ name: nm, position: r3(pos), rotation: rot || [0, 0, 0, 1], scale: r3(size), mesh: 'cube', material: 'flat', tint: [...tint, 1] });
  L.fixed = (nm, pos, size, tint, opts = {}) => {
    const e = push({ name: nm, position: r3(pos), rotation: opts.rot || [0, 0, 0, 1], scale: r3(size), mesh: 'cube', material: opts.material || 'matte', tint: [...tint, 1],
                     body: { type: 'static', shape: 'box', size: [1, 1, 1], friction: 0.8, restitution: 0.02 } });
    L.bodies++;
    if (opts.protect) { e.components = [{ type: 'Protected', enabled: true, Half: r1(toS(size.map((s) => s / 2)).map(Math.abs)), Kind: opts.protect }]; L.protectedCount++; }
    return e;
  };
  // a dynamic piece of the structure
  L.piece = (nm, pos, size, mat, opts = {}) => {
    const m = MAT[mat], k = L.pieces.length;
    const shade = 0.86 + 0.28 * hash(k * 7 + 3);
    const e = push({ name: nm, position: r3(pos), rotation: opts.rot || [0, 0, 0, 1], scale: r3(size), mesh: 'cube', material: mat === 'steel' ? 'metal' : 'matte',
                     tint: [...(opts.tint || m.tint).map((c) => Math.min(1, c * shade)), 1],
                     body: { type: 'dynamic', ...SHAPE, density: m.density, friction: m.friction, restitution: 0.02,
                             linear_damping: 0.05, angular_damping: 0.6 } });
    e._mat = mat; e._size = size;
    L.pieces.push(e); L.bodies++;
    return e;
  };
  // one rigid body made of several boxes (a compound), drawn by one box each that follows it
  L.rigid = (nm, pos, parts, mat) => {
    const m = MAT[mat], k = L.pieces.length, shade = 0.86 + 0.28 * hash(k * 7 + 3);
    const e = push({ name: nm, position: r3(pos), rotation: [0, 0, 0, 1], scale: [1, 1, 1],
                     body: { type: 'dynamic', shape: 'compound', density: m.density, friction: m.friction, restitution: 0.02, linear_damping: 0.05, angular_damping: 0.6,
                             children: parts.map((c) => (BOXES ? { shape: 'box', size: r3(c.size), center: r3(c.at), rotation: c.rot || [0, 0, 0, 1] }
                               : { shape: 'hull', points: CORNERS.map((q) => r3(q.map((v, i) => v * c.size[i]))), center: r3(c.at), rotation: c.rot || [0, 0, 0, 1] })) } });
    const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
    for (const c of parts) { const reach = Math.hypot(...c.size) / 2; for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], c.at[i] - Math.min(reach, c.size[i] / 2 + (c.rot ? reach : 0))); hi[i] = Math.max(hi[i], c.at[i] + Math.min(reach, c.size[i] / 2 + (c.rot ? reach : 0))); } }
    e._mat = mat; e._size = hi.map((h, i) => h - lo[i]);
    e._area = parts.reduce((a, c) => a + (c.size[0] * c.size[1] + c.size[1] * c.size[2] + c.size[0] * c.size[2]) / 3, 0);
    L.pieces.push(e); L.bodies++;
    for (const c of parts) {
      const [qx, qy, qz, qw] = c.rot || [0, 0, 0, 1];
      push({ name: c.name || nm, position: r3(pos.map((v, i) => v + c.at[i])), rotation: c.rot || [0, 0, 0, 1], scale: r3(c.size), mesh: 'cube', material: mat === 'steel' ? 'metal' : 'matte',
             tint: [...m.tint.map((t) => Math.min(1, t * shade)), 1],
             components: [{ type: 'Follow', enabled: true, Target: e.id, Offset: r1(toS(c.at)), Turn: [-qz, -qx, qy, qw] }] });
    }
    return e;
  };
  // a breakable joint between two pieces (or a piece and a fixed body) at a world point
  L.welded = new Set();
  L.weld = (a, b, at, breakSpeed) => {
    L.welded.add(a.id); L.welded.add(b.id);
    push({ name: 'Weld', position: r3(at), rotation: [0, 0, 0, 1], scale: [1, 1, 1],
           components: [{ type: 'Weld', enabled: true, A: a.id, B: b.id, Slot: L.welds++, BreakSpeed: breakSpeed }] });
  };
  // a charge point of group g (the player arms groups 1..6; a group's points go off together)
  L.groups = [];
  L.group = (label) => { L.groups.push(label); return L.groups.length - 1; };
  L.charge = (g, pos, kg) => { L.charges.push({ g, pos, kg }); };
  return L;
}

function finish(L, opts) {
  if (L.charges.length > MAX_CHARGES || L.groups.length > MAX_GROUPS) throw new Error(`${L.name}: ${L.charges.length} charges in ${L.groups.length} groups (at most ${MAX_CHARGES} in ${MAX_GROUPS})`);
  const flat = [];
  for (let k = 0; k < MAX_CHARGES; k++) {
    const c = L.charges[k];
    flat.push(...(c ? [...r1(toS(c.pos)), c.g * 100 + c.kg] : [0, 0, 0, 0]));      // w = group * 100 + kilograms
  }
  for (const e of L.pieces) {
    const [sx, sy, sz] = e._size, m = MAT[e._mat];
    const area = Math.round((e._area || (sx * sy + sy * sz + sx * sz) / 3) * 1000) / 1000;        // mean face, m2
    e.components = [
      { type: 'BlastSensor', enabled: true, Charges: flat, ChargeCount: L.charges.length, Armed: opts.armed, Half: r1(toS(e._size.map((q) => q / 2)).map(Math.abs)),
        Ground: Math.round((opts.safeY || 0) * IN * 10) / 10, Strength: m.strength, Gain: opts.gain || 0.3 },
      { type: 'BlastBody', enabled: true, Half: r1(toS(e._size.map((s) => s / 2)).map(Math.abs)) },
    ];
    delete e._mat; delete e._size; delete e._area;
  }
  L.charges.forEach((c, k) => {
    L.entities.push({ id: L.id++, name: `Charge ${k + 1}`, position: r3(c.pos), rotation: [0, 0, 0, 1], scale: [0.5, 0.5, 0.5], mesh: 'ball', material: 'glow',
                      tint: [1, 0.2, 0.1, 1], components: [{ type: 'ChargeMarker', enabled: true, Group: c.g }] });
  });
  const [x0, z0, x1, z1] = L.safe;
  // the safe drop zone: a painted rectangle on the ground (no body)
  L.entities.push({ id: L.id++, name: 'Safe zone', position: r3([(x0 + x1) / 2, (opts.safeY || 0) + 0.02, (z0 + z1) / 2]), rotation: [0, 0, 0, 1],
                    scale: r3([x1 - x0, 0.04, z1 - z0]), mesh: 'cube', material: 'flat', tint: [0.2, 0.62, 0.3, 1] });
  const a = toS([x0, 0, z0]), b = toS([x1, 0, z1]);
  L.entities.push({ id: L.id++, name: 'Demolition', position: r3(L.eye), rotation: [0, 0, 0, 1], scale: [1, 1, 1],
    components: [{ type: 'Demolition', enabled: true, Focus: r1(toS(L.focus)), Pieces: L.pieces.length, Welds: L.welds, Charges: L.charges.length, Groups: L.groups.length,
                   SafeMin: r1([Math.min(a[0], b[0]), Math.min(a[1], b[1])]), SafeMax: r1([Math.max(a[0], b[0]), Math.max(a[1], b[1])]),
                   Level: opts.index, Big: opts.big ? 1 : 0 }] });
  const scene = {
    schema: 1,
    camera: { position: L.eye, target: L.focus, fov: 55, near: 0.2, far: 800 },
    environment: {
      sky_top: [0.22, 0.4, 0.72], sky_horizon: [0.74, 0.82, 0.9], sky_ground: [0.3, 0.29, 0.27],
      sun: { direction: [-0.5, -0.8, -0.35], color: [1.0, 0.95, 0.86], intensity: 3, shadows: true },
      ambient: [0.3, 0.33, 0.38], fog: { color: [0.74, 0.82, 0.9], density: 0.0012 },
    },
    materials: [
      { name: 'matte', color: [1, 1, 1, 1], roughness: 0.9, metallic: 0 },
      { name: 'metal', color: [1, 1, 1, 1], roughness: 0.45, metallic: 0.6 },
      { name: 'flat', color: [1, 1, 1, 1], roughness: 1, metallic: 0 },
      { name: 'glow', color: [1, 1, 1, 1], roughness: 0.5, metallic: 0, emissive: [1, 0.25, 0.1] },
    ],
    meshes: [
      { name: 'cube', primitive: 'box', size: [1, 1, 1] },
      { name: 'ball', primitive: 'sphere', radius: 0.5, segments: 16 },
    ],
    entities: L.entities,
    lights: [],
  };
  const file = `${L.name}${opts.big ? '-big' : ''}.json`;
  writeFileSync(join(root, file), JSON.stringify(scene) + '\n');
  const info = { welded: L.welded, scene: file.replace('.json', ''), title: L.title, groups: L.groups, armed: opts.armed, pieces: L.pieces.length, welds: L.welds, charges: L.charges.length, bodies: L.bodies, entities: L.entities.length };
  console.log(`${file.padEnd(18)} ${String(info.pieces).padStart(5)} pieces  ${String(info.welds).padStart(5)} welds  ${info.charges} charges  ${info.bodies} bodies  ${info.entities} entities`);
  return info;
}

const GRASS = [0.36, 0.44, 0.3], ASPHALT = [0.2, 0.2, 0.22], HOUSE = [0.86, 0.82, 0.72], ROOF = [0.55, 0.22, 0.18];
function ground(L, y = 0, size = 300) { L.fixed('Ground', [0, y - 1, 0], [size, 2, size], GRASS); }
function house(L, x, z, w = 6, d = 5, h = 4, base = 0) {
  L.fixed('House', [x, base + h / 2, z], [w, h, d], HOUSE, { protect: 1 });
  L.fixed('Roof', [x, base + h + 0.4, z], [w + 0.6, 0.8, d + 0.6], ROOF, { protect: 1 });
}
// a round masonry shaft: rings of boxes in running bond, tapering from r0 to r1
function shaft(L, name, cx, cz, base, height, r0, r1, wall, course, perRing, mat) {
  const courses = Math.round(height / course);
  for (let c = 0; c < courses; c++) {
    const t = (c + 0.5) / courses, R = r0 + (r1 - r0) * t;                   // outer radius of this course
    const mid = R - wall / 2;
    const len = 2 * (R - wall) * Math.tan(Math.PI / perRing) * 0.985;          // the inner corners just don't touch
    for (let k = 0; k < perRing; k++) {
      const a = (k + (c % 2) * 0.5) / perRing * Math.PI * 2;
      L.piece(name, [cx + Math.cos(a) * mid, base + (c + 0.5) * course, cz + Math.sin(a) * mid], [wall, course, len], mat, { rot: yaw(-a) });
    }
  }
  return courses * perRing;
}

// ------------------------------------------------------------------ 1. the chimney
function chimney(big, index) {
  const L = level('chimney', 'Brick chimney');
  ground(L);
  const H = 30, r0 = 2.0, r1 = 1.45, wall = 0.6;
  shaft(L, 'Brick', 0, 0, 0, H, r0, r1, wall, 0.5, big ? 32 : 12, 'brick');
  // what must not be hit: a row of houses, and the road
  for (let i = 0; i < 5; i++) house(L, -12 + i * 9, -15);
  house(L, -13, 4, 5, 6, 4);
  L.fixed('Road', [8, 0.03, 15], [70, 0.06, 6], ASPHALT, { protect: 2, material: 'flat' });
  L.safe = [-3, -9, 40, 9];
  const rin = r0 - wall - 0.25, y = 1.1;
  // a felling cut is a wedge of drilled holes, not one charge: five on the side it is to fall to, three on the others
  const hole = (g, deg, hy, kg) => L.charge(g, [Math.cos(deg * Math.PI / 180) * rin, hy, Math.sin(deg * Math.PI / 180) * rin], kg);
  let g = L.group('base, east side (towards the drop zone)');
  for (const [deg, hy] of [[-32, 0.9], [0, 0.9], [32, 0.9], [-16, 1.7], [16, 1.7]]) hole(g, deg, hy, 7);
  g = L.group('base, south side (towards the road)');
  for (const deg of [65, 90, 115]) hole(g, deg, y, 9);
  g = L.group('base, west side');
  for (const deg of [155, 180, 205]) hole(g, deg, y, 9);
  g = L.group('base, north side (towards the houses)');
  for (const deg of [245, 270, 295]) hole(g, deg, y, 9);
  L.charge(L.group('inside the flue, 12 m up'), [0, 12, 0], 9);
  L.charge(L.group('centre of the base'), [0, 0.8, 0], 14);
  L.focus = [6, 11, 0]; L.eye = [10, 16, 46];
  return finish(L, { big, index, armed: 1 });
}

// ------------------------------------------------------------------ 2. the bridge
function bridge(big, index) {
  const L = level('bridge', 'Three-span bridge');
  // two banks and a river bed between them
  const bed = -7, span = 14, spans = 3, half = span * spans / 2, width = 6;
  L.fixed('River bed', [0, bed - 1, 0], [span * spans + 0.0, 2, 300], [0.3, 0.38, 0.42]);
  L.fixed('West bank', [-half - 60, -4.5 + 0.5, 0], [120, 9 - 1 + 2, 300], GRASS);      // top at y = 0
  L.fixed('East bank', [half + 60, -4.5 + 0.5, 0], [120, 9 - 1 + 2, 300], GRASS);
  const deckT = 0.3, deckY = -deckT / 2, girderH = 0.8, girderY = -deckT - girderH / 2, seat = -deckT - girderH;   // deck top level with the banks
  const segs = big ? 7 : 4, segLen = span / segs, strips = big ? 3 : 2, stripW = width / strips;
  const girderZ = [-width / 2 + 1.1, width / 2 - 1.1];
  // piers: two legs of stacked concrete blocks under a cap beam, welded to each other
  const pierXs = [-half + span, -half + 2 * span];
  const pierTop = seat - 0.5;                                                                // under the cap beam
  const capOf = [];
  for (const px of pierXs) {
    const blocks = big ? 6 : 3, bh = (pierTop - bed) / blocks;
    const legs = [-width / 2 + 0.9, width / 2 - 0.9], tops = [];
    for (const lz of legs) {
      let below = null;
      for (let b = 0; b < blocks; b++) {
        const p = L.piece('Pier', [px, bed + (b + 0.5) * bh, lz], [1.2, bh, 1.2], 'concrete');
        if (below) for (const [dx, dz] of [[-0.45, -0.45], [0.45, 0.45], [-0.45, 0.45], [0.45, -0.45]]) L.weld(below, p, [px + dx, bed + b * bh, lz + dz], 2.5);
        below = p;
      }
      tops.push(below);
    }
    const cap = L.piece('Cap beam', [px, pierTop + 0.25, 0], [1.6, 0.5, width], 'concrete');
    tops.forEach((t, i) => { for (const dx of [-0.45, 0.45]) L.weld(t, cap, [px + dx, pierTop, legs[i]], 2.5); });
    capOf.push(cap);
  }
  // each span: two steel girders from support to support, and the deck slabs on them; every bearing is a weld
  const west = L.fixed('West abutment', [-half - 0.5, seat - 0.5, 0], [1.6, 1, width + 1], [0.5, 0.5, 0.5]);
  const east = L.fixed('East abutment', [half + 0.5, seat - 0.5, 0], [1.6, 1, width + 1], [0.5, 0.5, 0.5]);
  const supports = [west, ...capOf, east];
  for (let sp = 0; sp < spans; sp++) {
    const x0 = -half + sp * span, girders = [];
    for (const gz of girderZ) {
      const gdr = L.piece('Girder', [x0 + span / 2, girderY, gz], [span - 0.04, girderH, 0.5], 'steel');
      for (const dz of [-0.2, 0.2]) {
        L.weld(supports[sp], gdr, [x0 + 0.3, seat, gz + dz], 4);
        L.weld(gdr, supports[sp + 1], [x0 + span - 0.3, seat, gz + dz], 4);
      }
      girders.push(gdr);
    }
    for (let st = 0; st < strips; st++) for (let i = 0; i < segs; i++) {
      const x = x0 + (i + 0.5) * segLen, z = -width / 2 + (st + 0.5) * stripW;
      const slab = L.piece('Deck', [x, deckY, z], [segLen - 0.02, deckT, stripW - 0.02], 'concrete', { tint: [0.5, 0.5, 0.52] });
      const gi = z < 0 ? 0 : 1, gz = Math.max(z - stripW / 2 + 0.1, Math.min(z + stripW / 2 - 0.1, girderZ[gi]));
      for (const dx of [-segLen / 2 + 0.2, segLen / 2 - 0.2]) L.weld(girders[gi], slab, [x + dx, -deckT, gz], 3);
    }
  }
  // steel railings on both sides, welded to the deck every post (big size only: it doubles the joints)
  // what must not be hit: the new bridge next to it, and a boat house on the west bank
  L.fixed('New bridge', [0, -0.4, 12], [span * spans + 4, 0.8, 5], [0.72, 0.74, 0.78], { protect: 3 });
  for (const px of pierXs) L.fixed('New pier', [px, (bed - 0.8) / 2, 12], [1.5, -bed - 0.8, 4], [0.7, 0.72, 0.76], { protect: 3 });
  house(L, -half - 9, -9, 6, 5, 4);
  house(L, half + 10, -10, 6, 5, 4);
  L.safe = [-half + 0.5, -8, half - 0.5, 6];
  const legZ = [-width / 2 + 0.9, width / 2 - 0.9];
  let g = L.group('feet of the west pier');
  for (const lz of legZ) L.charge(g, [pierXs[0] + 0.75, bed + 0.9, lz], 9);
  g = L.group('feet of the east pier');
  for (const lz of legZ) L.charge(g, [pierXs[1] - 0.75, bed + 0.9, lz], 9);
  g = L.group('top of the west pier');
  for (const lz of legZ) L.charge(g, [pierXs[0] + 0.75, pierTop - 0.6, lz], 9);
  g = L.group('top of the east pier');
  for (const lz of legZ) L.charge(g, [pierXs[1] - 0.75, pierTop - 0.6, lz], 9);
  L.charge(L.group('under the middle of the centre span'), [0, seat - 0.3, 0], 10);
  g = L.group('under the two side spans');
  L.charge(g, [-half + span / 2, seat - 0.3, 0], 10);
  L.charge(g, [half - span / 2, seat - 0.3, 0], 10);
  L.focus = [0, -3, 0]; L.eye = [-6, 9, -42];
  return finish(L, { big, index, armed: 0b000011, safeY: bed });
}

// ------------------------------------------------------------------ 3. the tower block
function tower(big, index) {
  const L = level('tower', 'Tower block');
  ground(L);
  const bx = 3, bz = big ? 3 : 2, storeys = big ? 14 : 8, bay = 5, sh = 3.0, slabT = 0.3, col = 0.6;
  const X0 = -bx * bay / 2, Z0 = -bz * bay / 2, colH = sh - slabT;
  const ground0 = L.entities[0];
  let below = null;                                    // slabs of the storey below, [ix][iz]
  for (let s = 0; s < storeys; s++) {
    const y0 = s * sh;
    const cols = [];
    for (let ix = 0; ix <= bx; ix++) {
      cols.push([]);
      for (let iz = 0; iz <= bz; iz++) {
        const x = X0 + ix * bay, z = Z0 + iz * bay;
        const c = L.piece('Column', [x, y0 + colH / 2, z], [col, colH, col], 'concrete');
        cols[ix].push(c);
        // foot: onto the ground, or onto every slab of the storey below that meets here
        if (!below) { for (const [dx, dz] of [[-0.2, -0.2], [0.2, 0.2]]) L.weld(ground0, c, [x + dx, y0, z + dz], 3); }
        else for (const [jx, jz] of [[ix - 1, iz - 1], [ix, iz - 1], [ix - 1, iz], [ix, iz]])
          if (jx >= 0 && jz >= 0 && jx < bx && jz < bz) L.weld(below[jx][jz], c, [x + (jx < ix ? -0.2 : 0.2), y0, z + (jz < iz ? -0.2 : 0.2)], 3);
      }
    }
    const slabs = [];
    for (let ix = 0; ix < bx; ix++) {
      slabs.push([]);
      for (let iz = 0; iz < bz; iz++) {
        const x = X0 + (ix + 0.5) * bay, z = Z0 + (iz + 0.5) * bay;
        const slab = L.piece('Floor', [x, y0 + colH + slabT / 2, z], [bay - 0.02, slabT, bay - 0.02], 'concrete', { tint: [0.55, 0.56, 0.58] });
        slabs[ix].push(slab);
        for (const [cx, cz] of [[ix, iz], [ix + 1, iz], [ix, iz + 1], [ix + 1, iz + 1]])
          L.weld(cols[cx][cz], slab, [X0 + cx * bay + (cx === ix ? 0.2 : -0.2), y0 + colH, Z0 + cz * bay + (cz === iz ? 0.2 : -0.2)], 3);
      }
    }
    below = slabs;
  }
  const hw = bx * bay / 2, hd = bz * bay / 2;
  // neighbours on three sides, a street on the fourth
  house(L, -hw - 9, 0, 6, 8, 7);
  house(L, hw + 9, 0, 6, 8, 7);
  house(L, 0, -hd - 9, 10, 6, 5);
  L.fixed('Street', [0, 0.03, hd + 11], [80, 0.06, 6], ASPHALT, { protect: 2, material: 'flat' });
  L.safe = [-hw - 5, -hd - 5, hw + 5, hd + 6];
  // charges: one at the foot of every ground-floor column, a group per row (west to east); the small tower also has
  // the two core columns of the third floor and of the floor halfway up
  const rows = bx + 1;
  for (let ix = 0; ix < rows; ix++) {
    const g = L.group(`ground floor, column row ${ix + 1} (west to east)`);
    for (let iz = 0; iz <= bz; iz++) L.charge(g, [X0 + ix * bay + 0.55, 0.9, Z0 + iz * bay], 8);
  }
  if (rows * (bz + 1) + 4 <= MAX_CHARGES) for (const s of [2, Math.floor(storeys / 2)]) {
    const g = L.group(`floor ${s + 1}, the two core columns`);
    for (const ix of [1, 2]) L.charge(g, [X0 + ix * bay + 0.55, s * sh + 0.9, 0], 8);
  }
  L.focus = [0, storeys * sh * 0.45, 0]; L.eye = [storeys * 2.6 + 14, storeys * sh * 0.6, storeys * 2.2 + 16];
  return finish(L, { big, index, armed: 0b000110 });
}

// ------------------------------------------------------------------ 4. the factory
function factory(big, index) {
  const L = level('factory', 'Factory hall');
  ground(L);
  const len = 24, dep = 12, bl = big ? 1.0 : 1.5, bh = big ? 0.5 : 0.75, bt = 0.6, wallH = 6;
  const courses = Math.round(wallH / bh);
  // four block walls in running bond; the corners interlock (long walls own the corner on even courses)
  const wall = (x0, z0, x1, z1, c, own) => {
    const along = Math.hypot(x1 - x0, z1 - z0), ux = (x1 - x0) / along, uz = (z1 - z0) / along;
    const start = own ? -bt / 2 : bt / 2, end = own ? along + bt / 2 : along - bt / 2;
    const n = Math.max(1, Math.round((end - start) / bl)), l = (end - start) / n;
    const odd = c % 2 === 1;
    const cuts = [start];
    for (let i = 1; i < n; i++) cuts.push(start + i * l - (odd ? l / 2 : 0));
    if (odd) cuts.push(end - l / 2);
    cuts.push(end);
    for (let i = 0; i + 1 < cuts.length; i++) {
      const a = cuts[i], b = cuts[i + 1], m = (a + b) / 2;
      if (b - a < 0.05) continue;
      L.piece('Block', [x0 + ux * m, (c + 0.5) * bh, z0 + uz * m], [Math.abs(ux) * (b - a - 0.004) + Math.abs(uz) * bt, bh, Math.abs(uz) * (b - a - 0.004) + Math.abs(ux) * bt], 'block');
    }
  };
  const hx = len / 2, hz = dep / 2;
  for (let c = 0; c < courses; c++) {
    const own = c % 2 === 0;
    wall(-hx, -hz, hx, -hz, c, own); wall(-hx, hz, hx, hz, c, own);
    wall(-hx, -hz, -hx, hz, c, !own); wall(hx, -hz, hx, hz, c, !own);
  }
  // steel roof trusses on the long walls. A welded truss is stiff: each one is ONE rigid body, a compound of three
  // boxes (the tie beam and two rafters), resting on the wall tops under its own weight
  const trusses = big ? 7 : 5, rise = 2.2, rl = Math.hypot(hz + 0.3, rise), ang = Math.atan2(rise, hz + 0.3);
  const rollX = (a) => [Math.sin(a / 2), 0, 0, Math.cos(a / 2)];           // rotation about +X
  for (let t = 0; t < trusses; t++) {
    const x = -hx + 1.2 + t * (len - 2.4) / (trusses - 1), y = wallH + 0.15;
    L.rigid('Truss', [x, y, 0], [
      { name: 'Tie beam', at: [0, 0, 0], size: [0.5, 0.3, dep + 0.9] },
      { name: 'Rafter', at: [0, 0.15 + rise / 2, -(hz + 0.3) / 2], size: [0.25, 0.25, rl], rot: rollX(-ang) },
      { name: 'Rafter', at: [0, 0.15 + rise / 2, (hz + 0.3) / 2], size: [0.25, 0.25, rl], rot: rollX(ang) },
    ], 'steel');
  }
  // the works chimney at the east end
  shaft(L, 'Brick', hx + 4, 0, 0, 18, 1.5, 1.2, 0.5, big ? 0.4 : 0.6, big ? 14 : 10, 'brick');
  // neighbours: an office block north, a row of houses south-east, the road west
  house(L, -4, -hz - 10, 14, 6, 6);
  house(L, hx + 14, 9, 6, 5, 4);
  house(L, hx + 14, -9, 6, 5, 4);
  L.fixed('Road', [-hx - 9, 0.03, 0], [6, 0.06, 80], ASPHALT, { protect: 2, material: 'flat' });
  L.safe = [-hx - 4, -hz - 4, hx + 9, hz + 12];
  let g = L.group('north wall');
  for (const x of [-9.6, -4.8, 0, 4.8, 9.6]) L.charge(g, [x, 1.0, -hz + 0.85], 30);
  g = L.group('south wall');
  for (const x of [-9.6, -4.8, 0, 4.8, 9.6]) L.charge(g, [x, 1.0, hz - 0.85], 30);
  g = L.group('west gable');
  for (const z of [-2.6, 2.6]) L.charge(g, [-hx + 0.85, 1.0, z], 30);
  g = L.group('east gable');
  for (const z of [-2.6, 2.6]) L.charge(g, [hx - 0.85, 1.0, z], 30);
  L.charge(L.group('under the roof, centre'), [0, wallH - 0.6, 0], 10);
  L.charge(L.group('chimney base, west side (towards the hall)'), [hx + 4 - 0.7, 1.0, 0], 12);
  L.focus = [2, 4, 0]; L.eye = [-20, 17, 34];
  return finish(L, { big, index, armed: 0b100011 });
}

const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : '';
const makers = [chimney, bridge, tower, factory].filter((m) => !only || m.name === only);
const made = [];
for (const big of [false, true]) makers.forEach((m) => made.push(m(big, [chimney, bridge, tower, factory].indexOf(m))));
if (!only) writeFileSync(join(root, 'levels.json'), JSON.stringify({ levels: made.map(({ welded, ...rest }) => rest) }, null, 1) + '\n');

// ------------------------------------------------------------------ settling
// The solver's contacts are springs (30 Hz with four substeps), so a tall stack comes to rest a little lower than it
// was drawn: the 30 m chimney by 0.38 m at the top. Each level is therefore run in the real engine for 15 s and
// saved as it came to rest, so a level starts at rest and stays there. `--no-settle` skips this.
if (!process.argv.includes('--no-settle')) {
  const native = join(root, '..', '..');
  const player = process.env.SGPU_TEST_PLAYER || join(native, 'build', process.platform === 'win32' ? 'sgpu-player.exe' : 'sgpu-player');
  if (!existsSync(player)) { console.log(`no player at ${player}: the levels are left as drawn (not settled)`); process.exit(0); }
  mkdirSync(join(root, 'out'), { recursive: true });
  for (const info of made) {
    const dump = join(root, 'out', `settle-${info.scene}.json`);
    const r = spawnSync(player, [root, '--tools', join(native, '.toolchain'), '--scene', info.scene, '--headless', '--frames', '900', '--dt', '0.0166667',
      '--width', '320', '--height', '180', '--dump-components', dump], { encoding: 'utf8' });
    if (!existsSync(dump)) throw new Error(`${info.scene}: the player failed\n${r.stdout}${r.stderr}`);
    const bodies = new Map(JSON.parse(readFileSync(dump, 'utf8')).filter((c) => c.type === 'BlastBody').map((c) => [c.entity, c]));
    const file = join(root, info.scene + '.json'), scene = JSON.parse(readFileSync(file, 'utf8'));
    let worst = 0, moving = 0;
    for (const e of scene.entities) {
      const b = bodies.get(e.id);
      if (!b || info.welded.has(e.id)) continue;      // welded members stay as drawn: their welds are made where they stand
      worst = Math.max(worst, b.Moved); if (b.Speed > 0.01) moving++;
      const [x, y, z] = b.Here, [qx, qy, qz, qw] = b.Turn;
      e.position = [-y * 0.0254, z * 0.0254, -x * 0.0254].map((v) => Math.round(v * 1e5) / 1e5);
      e.rotation = [-qy, qz, -qx, qw].map((v) => Math.round(v * 1e6) / 1e6);
    }
    if (worst > 1) throw new Error(`${info.scene}: a piece moved ${worst.toFixed(2)} m while settling: the structure does not stand`);
    writeFileSync(file, JSON.stringify(scene) + '\n');
    console.log(`${info.scene.padEnd(14)} settled: the furthest loose piece sank ${(worst * 100).toFixed(1)} cm${moving ? `, ${moving} STILL MOVING after 15 s` : ''}`);
  }
}
