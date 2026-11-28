// Generates the Ringgate example's scene from Ringgate's own numbers (../shaders/Showcase/ringgate/common.glsl):
//   scene.json                       the runtime scene (sgpu-player; internal space: metres, +Y up)
//   Assets/scenes/ringgate.scene     the s&box scene (the editor; s&box space: inches, X forward, Y left, Z up)
//
// Ringgate's units are 10 m; its space is x right, y up, z forward. A Ringgate vector v is s&box (v.z, -v.x, v.y)
// (right, up and forward stay so: the baked rings and meshes look as they did), times 393.7 in per unit. System A
// (Sol) is centred on the origin; system B (Gargantua) 12,000 units off in Ringgate's direction to it (it is 107,600
// there: nearer keeps floats precise to half an inch). The two are joined only by the wormhole.
//   node examples/ringgate/tools/make-scene.mjs
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { planetChunks } from './planet-chunks.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const U = 393.700787;                        // inches per Ringgate unit
const INCH = 0.0254;

// ---------------------------------------------------------------- vectors, matrices (columns), quaternions
const add = (a, b) => a.map((x, i) => x + b[i]);
const sub = (a, b) => a.map((x, i) => x - b[i]);
const mul = (a, s) => a.map((x) => x * s);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => mul(a, 1 / Math.hypot(...a));
const V = (v) => [v[2], -v[0], v[1]];                         // Ringgate -> s&box (a vector)
const VT = (v) => [-v[1], v[2], v[0]];                        // s&box -> Ringgate
const matCols = (c0, c1, c2) => [c0, c1, c2];                 // a 3x3 as its columns
const matVec = (m, v) => add(add(mul(m[0], v[0]), mul(m[1], v[1])), mul(m[2], v[2]));
const matMul = (a, b) => b.map((c) => matVec(a, c));
const fromGlsl = (f) => [f.slice(0, 3), f.slice(3, 6), f.slice(6, 9)];   // GLSL mat3(...) is column-major
const rotX = (a) => fromGlsl([1, 0, 0, 0, Math.cos(a), Math.sin(a), 0, -Math.sin(a), Math.cos(a)]);
const rotZ = (a) => fromGlsl([Math.cos(a), Math.sin(a), 0, -Math.sin(a), Math.cos(a), 0, 0, 0, 1]);
const transpose = (m) => [0, 1, 2].map((i) => [m[0][i], m[1][i], m[2][i]]);
// a Ringgate rotation (columns: the object's Ringgate axes in the system's) as an s&box rotation: V R V^T
const sboxRot = (R) => matCols(...[[1, 0, 0], [0, 1, 0], [0, 0, 1]].map((e) => V(matVec(R, VT(e)))));
const quatFromMat = (m) => {
  const [c0, c1, c2] = m;     // m[col][row]
  const m00 = c0[0], m10 = c0[1], m20 = c0[2], m01 = c1[0], m11 = c1[1], m21 = c1[2], m02 = c2[0], m12 = c2[1], m22 = c2[2];
  const tr = m00 + m11 + m22;
  let q;
  if (tr > 0) { const s = Math.sqrt(tr + 1) * 2; q = [(m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s, 0.25 * s]; }
  else if (m00 > m11 && m00 > m22) { const s = Math.sqrt(1 + m00 - m11 - m22) * 2; q = [0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s]; }
  else if (m11 > m22) { const s = Math.sqrt(1 + m11 - m00 - m22) * 2; q = [(m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s]; }
  else { const s = Math.sqrt(1 + m22 - m00 - m11) * 2; q = [(m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s]; }
  return mul(q, 1 / Math.hypot(...q));
};
// an s&box rotation looking along f (X) with up near u (Z)
const lookRot = (f, u) => { f = norm(f); const l = norm(cross(u, f)); return quatFromMat(matCols(f, l, cross(f, l))); };
const ident = [0, 0, 0, 1];

// ---------------------------------------------------------------- Ringgate's systems
const SYS_B = mul(norm([64000, 9000, -86000]), 12000);         // system B's centre (Ringgate units, system A's frame)
const at = (p, sysB = false) => mul(V(sysB ? add(p, SYS_B) : p), U);   // a system point -> s&box inches
const R_RING = 2546.479 / 10;                                  // ring radius (units)
const orbitA = (a, phase) => [Math.cos(phase) * a, Math.sin(phase) * a * 0.03, Math.sin(phase) * a];
const rings = [
  { name: 'Ring A', sysB: false, C: [2450, 380, 1260], A: [0.431672, 0.330350, -0.839362], E0: [0.742855, 0.397659, 0.538548],
    E1: [-0.511689, 0.856000, 0.073745], data: 'Assets/ringdata/ring_a.bin', sun: [1, 0.96, 0.9], sunI: 2.7 },
  { name: 'Ring B', sysB: true, C: [-302.440612, 469.813066, 681.033757], A: [-0.820703, -0.570562, 0.030075],
    E0: [-0.189403, 0.321346, 0.927827], E1: [0.539048, -0.755775, 0.371796], data: 'Assets/ringdata/ring_b.bin', sun: [1, 0.8, 0.6], sunI: 2.5 },
];
// the ring component's frame: local X = E1, local Y = -A, local Z = -E0 (axis local Y, lowest point local -Z)
const ringRot = (r) => quatFromMat(matCols(V(r.E1), mul(V(r.A), -1), mul(V(r.E0), -1)));
// a place on a ring's floor (u metres along it, h metres up), and the frame there, at time 0
const ringPlace = (r, u, h) => {
  const th = u / 2546.479;
  const rho = add(mul(r.E0, Math.cos(th)), mul(r.E1, Math.sin(th)));
  const F = add(mul(r.E0, -Math.sin(th)), mul(r.E1, Math.cos(th)));
  return { pos: at(add(r.C, mul(rho, R_RING - h / 10)), r.sysB), up: V(mul(rho, -1)), fwd: V(F), across: V(r.A) };
};
const mouthRotA = fromGlsl([0.939372713, 0.0, -0.342897807, 0.0205615263, 0.998200540, 0.0563285514, 0.342280777, -0.0599640065, 0.937682349]);
const mouthRotB = fromGlsl([-0.513850863, 0.472594212, 0.715969274, 0.387311433, 0.872482925, -0.297931872, -0.765471844, 0.124210536, -0.631367245]);
const diskRot = transpose(matMul(rotZ(0.12), rotX(-0.1)));       // the hole's frame: toDisk's inverse
const SATURN_AXIS = norm([0.35, 1.0, 0.25]);

// ---------------------------------------------------------------- the GameObjects
const objects = [];
const obj = (name, pos, rot, comps, extra = {}) => { const o = { name, pos, rot: rot || ident, comps, ...extra }; objects.push(o); return o; };
const ref = (name) => ({ ref: name });

obj('Sky (Sol)', [0, 0, 0], ident, [{ type: 'SpaceSky', Look: 0, Brightness: 0.6, Radius: 0 }]);
obj('Sky (Gargantua)', at([0, 0, 0], true), ident, [{ type: 'SpaceSky', Look: 1, Brightness: 0.6, Radius: 8000 * U }]);

obj('Sol', [0, 0, 0], ident, [{ type: 'Star', StarRadius: 150 * U }]);
obj('FPS Counter', [0, 0, 0], ident, [{ type: 'FpsCounter' }]);
const planetsA = [
  ['Mercury', 0, orbitA(480, 1.3), 2.6], ['Earth', 1, orbitA(1000, 0.25), 6.4], ['Moon', 2, add(orbitA(1000, 0.25), [26, 0, 0]), 1.75],
  ['Mars', 3, orbitA(1450, 4.4), 3.4], ['Jupiter', 4, orbitA(1900, 2.2), 30], ['Saturn', 5, [2350, 40, 830], 26],
];
for (const [name, kind, p, r] of planetsA)
  obj(name, at(p), kind === 5 ? lookRot(cross(V(SATURN_AXIS), [0, 1, 0]), V(SATURN_AXIS)) : ident,
    [{ type: 'Planet', Kind: kind, PlanetRadius: r * U, Star: ref('Sol'), SunColor: [1, 1, 1], SunIntensity: 1.3 }]);

obj('Gargantua', at([0, 0, 0], true), quatFromMat(sboxRot(diskRot)), [{ type: 'BlackHole' }]);
const planetsB = [['Miller', 6, [0.6, 0.02, 760], 14], ['Mann', 7, [3.6, -0.04, 1800], 10], ['Edmunds', 8, [2.1, 0.05, 2700], 16]];
for (const [name, kind, [a, y, d], r] of planetsB)
  obj(name, at([Math.cos(a) * d, y * d, Math.sin(a) * d], true), ident,
    [{ type: 'Planet', Kind: kind, PlanetRadius: r * U, Star: ref('Gargantua'), SunColor: [1, 0.8, 0.58], SunIntensity: 1.4 }]);

// the planet you can land on (Ringgate's planet.json): 1.3 km round, its spin axis tilted
const PLANET_C = [-1250, -200, 300];
const planetAxis = norm([0.3, 1.0, -0.18]);
const planetPos = at(PLANET_C, true);
const planetRot = lookRot(cross(V(planetAxis), [0, 0, 1]), V(planetAxis));
obj('Planet (walkable)', planetPos, planetRot,
  [{ type: 'TerrainPlanet', World: 'Assets/ringdata/planet.bin', DayLength: 1200, Star: ref('Gargantua'), SunColor: [1, 0.8, 0.6], SunIntensity: 2.5 }]);
// its fracture (tools/planet-chunks.mjs): one GameObject per chunk, at the planet's centre in its frame (each chunk's
// planes and hull in the planet's data frame), its rigid body a convex hull that follows the planet until it shatters
// (a data-frame point (x, y, z) is the GameObject's internal-space local (x, y, -z))
planetChunks().forEach((c, i) => {
  const pad = (a, n) => [...a, ...Array(Math.max(n - a.length, 0)).fill([0, 0, 0, -1e9])].slice(0, n);
  const planes = pad(c.planes, 24);
  obj(`Planet Chunk ${i + 1}`, planetPos, planetRot,
    [{ type: 'PlanetChunk', Planet: ref('Planet (walkable)'), PlaneCount: c.planes.length, Planes: planes.slice(0, 16).flat(),
       Planes2: planes.slice(16, 24).flat(), Centroid: [...c.centroid, c.radius] }],
    { bodyRadius: c.radius, body: { type: 'kinematic', shape: 'hull', points: c.hull.map(([x, y, z]) => [x, y, -z].map((v) => +v.toFixed(3))),
              gravity_scale: 0, density: 2.5, friction: 0.8, angular_damping: 0.05 } });
});

for (const r of rings)
  obj(r.name, at(r.C, r.sysB), ringRot(r), [{ type: 'Ringworld', World: r.data, DayLength: 1200,
    Star: ref(r.sysB ? 'Gargantua' : 'Sol'), SunColor: r.sun, SunIntensity: r.sunI }]);

obj('Wormhole (Sol)', at([2120, 130, 960]), quatFromMat(sboxRot(mouthRotA)), [{ type: 'WormholeMouth', Exit: ref('Wormhole (Gargantua)'), ExitLook: 1 }]);
obj('Wormhole (Gargantua)', at([-820, 110, 700], true), quatFromMat(sboxRot(mouthRotB)), [{ type: 'WormholeMouth', Exit: ref('Wormhole (Sol)'), ExitLook: 0 }]);

// view points (keys 1-9 on the Fly Camera)
const view = (key, name, pos, rot) => obj(`View ${key}: ${name}`, pos, rot, [{ type: 'ViewPoint', Key: key }]);
const spawnA = ringPlace(rings[0], 1000, 30);
view(1, "Ring A's land", spawnA.pos, lookRot(spawnA.fwd, spawnA.up));
{
  // (in the ring's frame: 1.6 km past its edge, 1.5 km in from its rim, looking in over its wall at the land and the arch)
  const r = rings[0];
  const ringPt = (e1, a, e0) => at(add(add(add(r.C, mul(r.E1, e1)), mul(r.A, a)), mul(r.E0, e0)));
  const eye = ringPt(-76.2, -157.5, 153);
  view(2, 'Beside Ring A', eye, lookRot(sub(ringPt(76.2, 0, 178.4), eye), V(mul(r.E0, -1))));
}
{
  const eye = at([3300, 900, 2300]);
  view(3, "Sol's system", eye, lookRot(sub(at([2100, 150, 900]), eye), [0, 0, 1]));
}
{
  // where, looking through mouth A, you see Gargantua: a ray entering A along -n (A's frame) leaves B along -(-n) = n
  // turned antipodal, i.e. B's -n (wormhole.glsl): so look in from A's -nB side
  const m = [2120, 130, 960];
  const nB = norm(matVec(transpose(mouthRotB), sub([0, 0, 0], [-820, 110, 700])));
  const eye = at(add(m, mul(matVec(mouthRotA, nB), -75)));
  view(4, 'The wormhole', eye, lookRot(sub(at(m), eye), [0, 0, 1]));
  // (testing: RG_TEST_OFFSET="x,y,z" adds a start point that far from view 4, in Ringgate units, facing the mouth)
  // (testing: RG_TEST_NEAR=f adds a start point that fraction of view 4's distance from the mouth, facing it)
  if (process.env.RG_TEST_NEAR) {
    const te = at(add(m, mul(matVec(mouthRotA, nB), -75 * +process.env.RG_TEST_NEAR)));
    obj('Test Start', te, lookRot(sub(at(m), te), [0, 0, 1]), []);
  }
  // (testing: RG_TEST_DUEL=D adds a start point D units from view 4 towards the mouth, facing back at it, where slot 1
  // starts flying (allowing for its 32 m side offset) when RG_START is set: two ships nose to nose)
  if (process.env.RG_TEST_DUEL) {
    const f = norm(sub(at(m), eye));
    const back = mul(f, -1);
    const left = norm(cross([0, 0, 1], back));
    const pos = add(add(eye, mul(f, Number(process.env.RG_TEST_DUEL) * U)), mul(left, 32 / INCH));
    obj("Duel Start", pos, lookRot(back, [0, 0, 1]), []);
  }
  if (process.env.RG_TEST_OFFSET) {
    const te = at(add(add(m, mul(matVec(mouthRotA, nB), -75)), process.env.RG_TEST_OFFSET.split(',').map(Number)));
    obj('Test Start', te, lookRot(sub(at(m), eye), [0, 0, 1]), []);
  }
}
{
  const eye = at([0, 140, 1500], true);
  view(5, 'Gargantua', eye, lookRot(sub(at([0, 0, 0], true), eye), [0, 0, 1]));
}
{
  const eye = at([-1700, 900, 2000], true);
  view(6, "Gargantua's system", eye, lookRot(sub(at([-500, 250, 600], true), eye), [0, 0, 1]));
}
// (testing: RG_TEST_PLANET=1 adds a start point 200 m over the planet's sea, level, facing along its ground)
if (process.env.RG_TEST_NET) {
  const c = at(PLANET_C, true);
  const pq = lookRot(cross(V(planetAxis), [0, 0, 1]), V(planetAxis));
  const rq = (q, v) => { const [x, y, z, w] = q; const t = mul(cross([x, y, z], v), 2); return add(add(v, mul(t, w)), cross([x, y, z], t)); };
  // (RG_TEST_NET="x,y,z,tx,ty,tz": eye and target in the net's local metres; else over the whole net)
  const m = process.env.RG_TEST_NET.includes(',') ? process.env.RG_TEST_NET.split(',').map(Number).map((x) => x / 0.0254) : [0, 0, 330000, 0, 0, 0];
  const eye = add(c, rq(pq, m.slice(0, 3)));
  view(9, 'Planet net (test)', eye, lookRot(sub(add(c, rq(pq, m.slice(3, 6))), eye), rq(pq, [0, 0, 1])));
}
if (process.env.RG_TEST_PLANET) {
  // (face0: over the land at the middle of its +x face, the planet's own frame (Ringgate's x is local -Y) at time 0)
  const pq = lookRot(cross(V(planetAxis), [0, 0, 1]), V(planetAxis));
  const rq = (q, v) => { const [x, y, z, w] = q; const t = mul(cross([x, y, z], v), 2); return add(add(v, mul(t, w)), cross([x, y, z], t)); };
  const dir = process.env.RG_TEST_PLANET === 'face0' ? norm(VT(rq(pq, [0, -1, 0]))) : norm(process.env.RG_TEST_PLANET.includes(',') ? process.env.RG_TEST_PLANET.split(',').map(Number) : [0.3, 0.5, 0.8]);
  const up = V(dir);
  const te = at(add(PLANET_C, mul(dir, 150)), true);
  obj('Test Start', te, lookRot(cross(up, [0, 0, 1]), up), []);
}
const spawnB = ringPlace(rings[1], 1000, 30);
view(7, "Ring B's land", spawnB.pos, lookRot(spawnB.fwd, spawnB.up));
{
  const eye = at(add(PLANET_C, [260, 60, 300]), true);
  view(8, "The planet", eye, lookRot(sub(at(PLANET_C, true), eye), [0, 0, 1]));
}

// (testing: RG_TEST_UNROLLED=1 adds view 9 over Ring A's unrolled strip, as the editor's Unrolled view lays it out)
if (process.env.RG_TEST_UNROLLED) {
  const r = rings[0];
  const q = ringRot(r);
  const rotq = (v) => { const [x, y, z, w] = q; const t = mul(cross([x, y, z], v), 2); return add(add(v, mul(t, w)), cross([x, y, z], t)); };
  const local = (lx, ly, lz) => add(at(r.C), rotq([lx, ly, lz]));
  const eye = local(-400 * 39.37, 600 * 39.37, -100255 + 350 * 39.37);
  view(9, 'Ring A unrolled (test)', eye, lookRot(sub(local(1500 * 39.37, 0, -100255), eye), rotq([0, 0, 1])));
}

// cargo pods (raster boxes, depth tested against the traced worlds) floating by view 2
const pods = [];
{
  const r = rings[0];
  const base = add(add(add(r.C, mul(r.E1, -50)), mul(r.A, -128)), mul(r.E0, 158));
  [[0, 0, 0, 40], [6, 3, -4, 25], [-5, -2, 7, 30]].forEach(([x, y, z, s], i) =>
    pods.push(obj(`Cargo Pod ${i + 1}`, at(add(base, [x * 3, y * 3, z * 3])), lookRot([1, 0.3 * i, 0.2], [0, 0, 1]), [],
      { box: s * 39.37, tint: [[0.75, 0.12, 0.08, 1], [0.08, 0.25, 0.7, 1], [0.85, 0.6, 0.05, 1]][i] })));
}

// one Starfighter (ship and pilot) and its Weapons per player slot: slot 0 is the host's (or the only player's); a slot nobody plays
// is parked out of sight. They start side by side by Ring A's gate.
for (let slot = 0; slot < 8; slot++)
  obj(slot === 0 ? 'Starfighter' : `Starfighter (player ${slot + 1})`, spawnA.pos, lookRot(spawnA.fwd, spawnA.up),
    [{ type: 'Starfighter', Slot: slot, StartRing: ref('Ring A'), StartAlong: 1000, ...(process.env.RG_START ? { StartFlyingAt: ref(process.env.RG_TEST_DUEL && slot === 1 ? 'Duel Start' : process.env.RG_START) } : {}) },
     { type: 'Weapons', Slot: slot }]);   // (its guns, missiles, flares, hull and score: Code/Weapons*.gs)
obj('Camera', spawnA.pos, lookRot(spawnA.fwd, spawnA.up), [{ type: 'FlyCamera', StartView: 0 }], { camera: true });

// ---------------------------------------------------------------- ids, references
objects.forEach((o, i) => { o.id = i + 1; });
const byName = Object.fromEntries(objects.map((o) => [o.name, o]));
const guid = (s) => {
  const h = createHash('md5').update('sgpu-ringgate:' + s).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};
const r6 = (x) => +x.toFixed(6);

// ---------------------------------------------------------------- runtime scene.json (internal space)
const toInt = (p) => [-p[1], p[2], -p[0]].map((x) => r6(x * INCH));
const qInt = (q) => [-q[1], q[2], -q[0], q[3]].map(r6);
const compJson = (c, resolve) => Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v && v.ref ? resolve(v.ref) : Array.isArray(v) ? v.map(r6) : v]));
const runtime = {
  schema: 1,
  camera: { position: toInt(spawnA.pos), rotation: qInt(lookRot(spawnA.fwd, spawnA.up)), fov: 75, near: 0.1, far: 0 },
  environment: {
    sky_top: [0, 0, 0], sky_horizon: [0, 0, 0], sky_ground: [0, 0, 0],
    // the raster meshes' light: as Sol shines on Ring A (the direction it travels, internal space)
    sun: { direction: toInt(norm(V(rings[0].C))).map((x) => r6(x / INCH)), color: [1, 0.92, 0.8], intensity: 2.5, shadows: false },
    ambient: [0.05, 0.055, 0.07], exposure: 1,
  },
  materials: pods.map((p, i) => ({ name: `pod${i}`, color: p.tint, roughness: 0.6 })),
  meshes: [{ name: 'box', primitive: 'box', size: [1, 1, 1] }],
  entities: objects.map((o) => {
    const e = { id: o.id, name: o.name, position: toInt(o.pos), rotation: qInt(o.rot) };
    if (o.body) e.body = o.body;
    if (o.box) Object.assign(e, { mesh: 'box', material: `pod${pods.indexOf(o)}`, scale: [o.box, o.box, o.box].map((s) => r6(s * INCH)) });
    if (o.comps.length) e.components = o.comps.map((c) => ({ ...compJson(c, (n) => byName[n].id), enabled: true }));
    return e;
  }),
};
writeFileSync(join(root, 'scene.json'), JSON.stringify(runtime, null, 2) + '\n');

// ---------------------------------------------------------------- s&box .scene
const vec = (v) => v.map(r6).join(',');
const sceneObjects = objects.map((o) => {
  const comps = [];
  if (o.box)
    comps.push({ __type: 'Sandbox.ModelRenderer', __guid: guid(`${o.name}/model`), BodyGroups: '__ALL_BODY_GROUPS__',
                 MaterialOverride: 'materials/default.vmat', Model: 'models/dev/box.vmdl', RenderType: 'On', Tint: vec(o.tint) });
  if (o.camera)
    comps.push({ __type: 'Sandbox.CameraComponent', __guid: guid(`${o.name}/camera`), BackgroundColor: '0,0,0,1', ClearFlags: 'All',
                 FieldOfView: 75, IsMainCamera: true, Orthographic: false, OrthographicHeight: 1204, Priority: 1, RenderExcludeTags: '',
                 RenderTags: '', TargetEye: 'None', Viewport: '0,0,1,1', ZFar: 400000000, ZNear: 4 });
  o.comps.forEach((c, i) => {
    const { type, ...values } = c;
    const fields = Object.fromEntries(Object.entries(values).map(([k, v]) =>
      [k, v && v.ref ? { _type: 'gameobject', go: guid(v.ref) } : Array.isArray(v) ? v.map(r6) : v]));
    comps.push({ __type: 'Sandbox.GpuComponent', __guid: guid(`${o.name}/gpu/${i}`), __enabled: true, Flags: 0, ComponentType: type, ...fields });
  });
  // convex-hull bodies (the planet chunks): a HullCollider of points + a Rigidbody, which the editor's scene exporter turns
  // back into this body ("shape": "hull") for Play and published games. Hull points are internal-space local metres
  // (a, b, c) = s&box local (-c, -a, b) / INCH; kinematic = motion disabled; mass = density x a sphere of the chunk's
  // radius (only velocities are ever set on them, so mass doesn't change the shatter)
  if (o.body && o.body.shape === 'hull') {
    const b = o.body;
    comps.push({ __type: 'Sandbox.HullCollider', __guid: guid(`${o.name}/hull`), __enabled: true, Flags: 0, Type: 'Points',
                 Points: b.points.map(([a, bb, c]) => vec([-c / INCH, -a / INCH, bb / INCH])), Center: '0,0,0',
                 Friction: b.friction ?? null, Elasticity: null, IsTrigger: false, Static: false });
    comps.push({ __type: 'Sandbox.Rigidbody', __guid: guid(`${o.name}/rigidbody`), __enabled: true, Flags: 0,
                 MotionEnabled: b.type !== 'kinematic', Gravity: (b.gravity_scale ?? 1) !== 0, GravityScale: b.gravity_scale ?? 1,
                 LinearDamping: b.linear_damping ?? 0, AngularDamping: b.angular_damping ?? 0,
                 MassOverride: o.bodyRadius ? r6((b.density ?? 1000) * (4 / 3) * Math.PI * o.bodyRadius ** 3) : 0,
                 StartAsleep: false, EnhancedCcd: false });
  }
  return { __guid: guid(o.name), Flags: 0, Name: o.name, Position: vec(o.pos), Rotation: vec(o.rot),
           ...(o.box ? { Scale: vec([o.box / 50, o.box / 50, o.box / 50]) } : {}), Enabled: true, Components: comps };
});
// the raster meshes' light (the runtime scene has it as its environment's sun): Sol shining on Ring A
const sunDir = norm(V(rings[0].C));
sceneObjects.unshift({ __guid: guid('Sun'), Flags: 0, Name: 'Sun (raster light)', Position: '0,0,0', Rotation: vec(lookRot(sunDir, [0, 0, 1])), Enabled: true,
  Components: [{ __type: 'Sandbox.DirectionalLight', __guid: guid('Sun/light'), FogMode: 'Enabled', FogStrength: 1, LightColor: '1,0.92,0.8,1', Shadows: false, SkyColor: '0.02,0.02,0.03,1' }] });
const scene = {
  __guid: guid('scene'),
  GameObjects: sceneObjects,
  SceneProperties: { FixedUpdateFrequency: 60, MaxFixedUpdates: 5, NetworkFrequency: 30, NetworkInterpolation: true,
                     ThreadedAnimation: true, TimeScale: 1, UseFixedUpdate: true, NavMesh: { Enabled: false } },
  Title: 'ringgate', Description: "Ringgate's two star systems: Sol with its planets and Ring A, Gargantua with its planets and Ring B, joined by the wormhole.",
  ResourceVersion: 1, __references: [], __version: 1,
};
mkdirSync(join(root, 'Assets', 'scenes'), { recursive: true });
writeFileSync(join(root, 'Assets', 'scenes', 'ringgate.scene'),
  JSON.stringify(scene, null, 2).replace(/"__ALL_BODY_GROUPS__"/g, '18446744073709551615') + '\n');
console.log(`ringgate: ${objects.length} objects -> scene.json, Assets/scenes/ringgate.scene`);
