#!/usr/bin/env node
// Bake the starfighter's cockpit charm: a Synty skull on a short chain, hung from a suction cup on the canopy glass.
//   node examples/island-gs/tools/cockpit-charm.mjs [--source-dir <Downloads>]
// Needs the ufbx helper that synty-props.mjs builds (models/synty/.tools) and the fighter's models/ship/ships.bin
// (ship-assets.mjs). Writes Assets/ship/charm.bin (committed: Synty-derived data is committed in this project) and
// Assets/ship/charm.json (provenance and the numbers the G# side reads).
//
// charm.bin: 2048-wide RGBA32F texels after an 8-byte (width, height) header, the layout of ships.bin (ShipMesh.gs):
//   0: mesh count (3), first texel of the skull mesh, of the link mesh, of the suction-cup mesh
//   1: plane count, suction-cup anchor (ship frame, metres: x right, y up, z forward)
//   2: glass normal at the anchor (into the cockpit), first texel of the collision planes
//   3: link pitch (pivot to pivot), link count, skull hang (pivot to centre of mass), skull bounding radius
//   4: skull face offset (centre to the face particle), link bounding radius, link wire radius, cup height
//   5: the link as a smooth oval ring (the draw traces it exactly): half straight, bend radius, wire radius
//   6: the cup as revolved solids (traced exactly): disc radius, height, stem radius, eyelet radius
// The link and cup meshes give the draw their bounds and colours; the skull is traced through its BVH.
//   mesh blocks as ships.bin (metres, local frames): header (nodes, first triangle texel, radius, triangles),
//   threaded BVH nodes, triangles (v0, e1, e2 with the palette's linear RGB in their w's).
//   planes: the canopy glass's face planes within the charm's reach, n.xyz (into the cockpit) and d: inside is n.p >= d.
// The skull's local frame: pivot (where the last link holds it) at the origin, hanging along -y, its face along +z.
// A link's local frame: centred on the origin, its long axis along y (pivots at +-pitch/2), its loop in the xy plane.
// The cup's: its base on the glass at the origin, its axis +y into the cockpit, the knob (the first pivot) at cup height.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, ".."), repo = path.resolve(root, "../..");
const option = name => { const i = process.argv.indexOf(name); return i < 0 ? null : process.argv[i + 1]; };
const source = path.resolve(option("--source-dir") || process.env.SYNTY_SOURCE_DIR || path.join(os.homedir(), "Downloads"));
const ffmpeg = process.env.FFMPEG || path.join(repo, ".toolchain/ffmpeg/bin/ffmpeg.exe");
const helper = path.join(root, "models/synty/.tools", process.platform === "win32" ? "extract.exe" : "extract");
if (!fs.existsSync(helper)) throw new Error(`ufbx helper missing: ${helper}. Run tools/synty-props.mjs once first.`);
const shipsFile = path.join(root, "models/ship/ships.bin");
if (!fs.existsSync(shipsFile)) throw new Error(`Fighter data missing: ${shipsFile}. Run tools/ship-assets.mjs first.`);

const SKULL = { pack: "POLYGON_Pirate_Pack_SourceFiles_v5", fbx: "FBX/SM_Item_Skull_Attachment_01.fbx", albedo: "Textures/PolygonPirates_01_A.png", unit: 100, scale: 1 };
const CHAIN = { pack: "POLYGON_SciFi_City_SourceFiles_v5", fbx: "Source_Files/FBX/SM_Prop_Chain_01.fbx", albedo: "Source_Files/Textures/PolygonScifi_01_A.png", unit: 1, scale: 1 };
const LINKS = 8;
// Where the cup sits: the glass seen from the pilot's eye 14 degrees right of and 16 degrees above straight ahead.
const EYE = [0, 0.112, 0.055], MODEL_METRES = 10, LOOK_YAW = 14, LOOK_PITCH = 16, CUP_RADIUS = 0.026, CUP_HEIGHT = 0.026;

const sha = b => crypto.createHash("sha256").update(b).digest("hex");
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = a => mul(a, 1 / Math.hypot(...a));
const srgbToLinear = c => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };

function palette(file) {
  const raw = execFileSync(ffmpeg, ["-v", "error", "-i", file, "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"], { maxBuffer: 64 << 20 });
  const size = Math.round(Math.sqrt(raw.length / 3));
  return (u, v) => {
    const x = Math.min(size - 1, Math.max(0, Math.floor((u - Math.floor(u)) * size)));
    const y = Math.min(size - 1, Math.max(0, Math.floor((v - Math.floor(v)) * size)));
    const i = (y * size + x) * 3;
    return [srgbToLinear(raw[i]), srgbToLinear(raw[i + 1]), srgbToLinear(raw[i + 2])];
  };
}

// Triangles of one FBX (LOD0, transforms baked, metres), coloured from the palette under each triangle's UV centroid.
function load(asset) {
  const file = path.join(source, asset.pack, asset.fbx);
  if (!fs.existsSync(file)) throw new Error(`Owned pack file missing: ${file}. Supply --source-dir or SYNTY_SOURCE_DIR.`);
  const scene = JSON.parse(execFileSync(helper, [file], { maxBuffer: 256 << 20 }).toString());
  const sample = palette(path.join(source, asset.pack, asset.albedo)), s = asset.unit * asset.scale, tris = [];
  for (const part of scene.parts) {
    const v = part.vertices;
    for (let i = 0; i < v.length; i += 36) {
      const p = [0, 1, 2].map(k => [v[i + k * 12] * s, v[i + k * 12 + 1] * s, v[i + k * 12 + 2] * s]);
      const u = (v[i + 6] + v[i + 18] + v[i + 30]) / 3, w = (v[i + 7] + v[i + 19] + v[i + 31]) / 3;
      tris.push({ p, col: sample(u, w) });
    }
  }
  return { file, bytes: fs.statSync(file).size, sha256: sha(fs.readFileSync(file)), tris };
}

const bounds = tris => {
  const mn = [1e30, 1e30, 1e30], mx = [-1e30, -1e30, -1e30];
  for (const t of tris) for (const q of t.p) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], q[k]); mx[k] = Math.max(mx[k], q[k]); }
  return { mn, mx };
};

// ---- the skull: pivot at the top centre of its straps
const skull = load(SKULL);
{
  const { mx } = bounds(skull.tris);
  const top = skull.tris.flatMap(t => t.p).filter(q => q[1] > mx[1] - 0.004);
  const pivot = [0, mx[1] - 0.002, top.reduce((a, q) => a + q[2], 0) / top.length];
  for (const t of skull.tris) t.p = t.p.map(q => sub(q, pivot));
}
// ---- one chain link. The Synty chain's links are plain 12-triangle boxes, too crude a metre from the eye: the link is
// generated instead as a faceted oval ring in the same flat-shaded style, in the Synty chain's steel from its palette.
const chain = load(CHAIN);
const steel = chain.tris[0].col;
const LINK = { straight: 0.0063, bend: 0.0077, wire: 0.0036, bendSegments: 3, sides: 5 };
const pitch = 2 * (LINK.straight + LINK.bend - LINK.wire);   // pivot to pivot: the inner length, where the next link hangs
const link = [];
{
  // centre line: a stadium in the xy plane, long axis y; a ring of (2 * bendSegments + 2) segments
  const centre = [];
  for (const end of [1, -1]) for (let i = 0; i <= LINK.bendSegments; i++) {
    const a = Math.PI * i / LINK.bendSegments;
    centre.push([end * LINK.bend * Math.cos(a), end * (LINK.straight + LINK.bend * Math.sin(a)), 0]);
  }
  const ring = centre.map((c, i) => {
    const prev = centre[(i + centre.length - 1) % centre.length], next = centre[(i + 1) % centre.length];
    const t = norm(sub(next, prev)), out = norm(cross(t, [0, 0, 1]));
    return Array.from({ length: LINK.sides }, (_, k) => {
      const a = 2 * Math.PI * (k + 0.5) / LINK.sides;
      return add(c, add(mul(out, LINK.wire * Math.cos(a)), mul([0, 0, 1], LINK.wire * Math.sin(a))));
    });
  });
  for (let i = 0; i < ring.length; i++) for (let k = 0; k < LINK.sides; k++) {
    const a = ring[i][k], b = ring[(i + 1) % ring.length][k], c = ring[(i + 1) % ring.length][(k + 1) % LINK.sides], d = ring[i][(k + 1) % LINK.sides];
    link.push({ p: [a, b, c], col: steel }, { p: [a, c, d], col: steel });
  }
}
// ---- the suction cup on the glass: a rubber disc, a short stem and the eyelet the first link hangs from; axis +y into the cockpit
const RUBBER = [0.22, 0.3, 0.36];
const cup = [];
{
  const H = CUP_HEIGHT, profile = [[CUP_RADIUS, 0], [CUP_RADIUS * 0.96, 0.0025], [CUP_RADIUS * 0.62, 0.0065], [0.0075, 0.0095], [0.0055, 0.012], [0.0055, H - 0.005], [0.008, H - 0.0035], [0.008, H - 0.0012], [0.0045, H], [0, H]];
  const sides = 9;
  for (let i = 0; i + 1 < profile.length; i++) for (let k = 0; k < sides; k++) {
    const P = (j, s) => { const a = 2 * Math.PI * s / sides; return [profile[j][0] * Math.cos(a), profile[j][1], profile[j][0] * Math.sin(a)]; };
    const a = P(i, k), b = P(i, k + 1), c = P(i + 1, k + 1), d = P(i + 1, k);
    cup.push({ p: [a, b, c], col: RUBBER });
    if (profile[i + 1][0] > 0) cup.push({ p: [a, c, d], col: RUBBER });
  }
}

// ---- BVH (binned SAH, leaves of up to 4 here) laid out depth first with miss links, as ShipMesh.gs's MeshHit walks it
function buildBvh(input, leaf = 8) {
  const tri = input.map(t => {
    const mn = [0, 1, 2].map(k => Math.min(t.p[0][k], t.p[1][k], t.p[2][k])), mx = [0, 1, 2].map(k => Math.max(t.p[0][k], t.p[1][k], t.p[2][k]));
    return { ...t, mn, mx, ctr: mul(add(mn, mx), 0.5) };
  });
  const area = (mn, mx) => { const d = mx.map((x, i) => Math.max(x - mn[i], 0)); return 2 * (d[0] * d[1] + d[1] * d[2] + d[2] * d[0]); };
  const order = [], nodes = [];
  function build(list) {
    const node = { mn: [1e30, 1e30, 1e30], mx: [-1e30, -1e30, -1e30] };
    for (const t of list) for (let i = 0; i < 3; i++) { node.mn[i] = Math.min(node.mn[i], t.mn[i]); node.mx[i] = Math.max(node.mx[i], t.mx[i]); }
    nodes.push(node);
    let split = null;
    if (list.length > leaf) {
      const cmn = [1e30, 1e30, 1e30], cmx = [-1e30, -1e30, -1e30];
      for (const t of list) for (let i = 0; i < 3; i++) { cmn[i] = Math.min(cmn[i], t.ctr[i]); cmx[i] = Math.max(cmx[i], t.ctr[i]); }
      let best = Infinity;
      for (let ax = 0; ax < 3; ax++) {
        const ext = cmx[ax] - cmn[ax];
        if (ext < 1e-9) continue;
        for (let k = 1; k < 12; k++) {
          const cut = cmn[ax] + ext * k / 12, L = list.filter(t => t.ctr[ax] < cut), R = list.filter(t => t.ctr[ax] >= cut);
          if (!L.length || !R.length) continue;
          const bl = { mn: [1e30, 1e30, 1e30], mx: [-1e30, -1e30, -1e30] }, br = { mn: [1e30, 1e30, 1e30], mx: [-1e30, -1e30, -1e30] };
          for (const [b, s] of [[bl, L], [br, R]]) for (const t of s) for (let i = 0; i < 3; i++) { b.mn[i] = Math.min(b.mn[i], t.mn[i]); b.mx[i] = Math.max(b.mx[i], t.mx[i]); }
          const cost = L.length * area(bl.mn, bl.mx) + R.length * area(br.mn, br.mx);
          if (cost < best) { best = cost; split = [L, R]; }
        }
      }
      if (!split) { const half = list.length >> 1; split = [list.slice(0, half), list.slice(half)]; }
    }
    if (!split) { node.first = order.length; node.count = list.length; order.push(...list); }
    else { node.first = -1; build(split[0]); build(split[1]); }
    node.miss = nodes.length;
    return node;
  }
  build(tri);
  let radius = 0;
  for (const t of order) for (const q of t.p) radius = Math.max(radius, Math.hypot(...q));
  return { nodes, order, radius };
}

// ---- the canopy: the cup's anchor on the glass and the glass's face planes within the charm's reach (ship metres)
function cockpit() {
  const data = fs.readFileSync(shipsFile), T = (i, c) => data.readFloatLE(8 + i * 16 + c * 4);
  const base = Math.round(T(0, 2)), count = T(base, 3), offset = T(base, 1), tris = [];
  for (let j = 0; j < count; j++) {
    const b = base + offset + 3 * j, v0 = [0, 1, 2].map(c => T(b, c) * MODEL_METRES);
    const e1 = [0, 1, 2].map(c => T(b + 1, c) * MODEL_METRES), e2 = [0, 1, 2].map(c => T(b + 2, c) * MODEL_METRES);
    tris.push({ v0, e1, e2, glass: T(b, 3) < 0 });
  }
  const cast = (o, d) => {
    let best = Infinity, hit = null;
    for (const t of tris) {
      const pv = cross(d, t.e2), det = dot(t.e1, pv);
      if (Math.abs(det) < 1e-14) continue;
      const tv = sub(o, t.v0), u = dot(tv, pv) / det;
      if (u < 0 || u > 1) continue;
      const q = cross(tv, t.e1), v = dot(d, q) / det;
      if (v < 0 || u + v > 1) continue;
      const tt = dot(t.e2, q) / det;
      if (tt > 1e-6 && tt < best) { best = tt; hit = t; }
    }
    return hit && { t: best, tri: hit, p: add(o, mul(d, best)) };
  };
  const eye = mul(EYE, MODEL_METRES), yaw = LOOK_YAW * Math.PI / 180, pitchA = LOOK_PITCH * Math.PI / 180;
  const look = [Math.sin(yaw) * Math.cos(pitchA), Math.sin(pitchA), Math.cos(yaw) * Math.cos(pitchA)];
  const h = cast(eye, look);
  if (!h || !h.tri.glass) throw new Error("The anchor ray must meet the canopy glass.");
  let normal = norm(cross(h.tri.e1, h.tri.e2));
  if (dot(normal, look) > 0) normal = mul(normal, -1);
  const anchor = h.p;
  // every face the charm can reach (from below the anchor, within its full length and a margin)
  const reach = CUP_HEIGHT + LINKS * pitch + 0.2, probe = add(anchor, [0, -0.1, 0]), seen = new Map();
  const N = 72;
  for (let i = 0; i < N; i++) for (let j = 0; j < 2 * N; j++) {
    const th = Math.PI * (i + 0.5) / N, ph = Math.PI * j / N;
    const d = [Math.sin(th) * Math.cos(ph), Math.cos(th), Math.sin(th) * Math.sin(ph)];
    const hit = cast(probe, d);
    if (hit && hit.t < reach) seen.set(hit.tri, hit.tri);
  }
  const planes = [];
  for (const t of seen.values()) {
    let n = norm(cross(t.e1, t.e2)), d = dot(n, t.v0);
    if (dot(n, probe) < d) { n = mul(n, -1); d = -d; }
    if (planes.some(p => dot(p.n, n) > 0.99999 && Math.abs(p.d - d) < 1e-4)) continue;
    planes.push({ n, d, glass: t.glass });
  }
  if (planes.some(p => !p.glass)) console.warn("Note: a non-glass face is within reach; it is kept as a plane.");
  return { anchor, normal, planes };
}

const skullBvh = buildBvh(skull.tris, 4), linkBvh = buildBvh(link, 4), cupBvh = buildBvh(cup, 4), canopy = cockpit();
const { mn: smn, mx: smx } = bounds(skull.tris);
const skullCentre = [0, (smn[1] + smx[1]) / 2, (smn[2] + smx[2]) / 2];
const hang = -skullCentre[1], face = smx[2] - skullCentre[2];
let skullRadius = 0;
for (const t of skull.tris) for (const q of t.p) skullRadius = Math.max(skullRadius, Math.hypot(...sub(q, skullCentre)));

// ---- texels
const texels = [];
const put = (i, v) => { while (texels.length <= i) texels.push([0, 0, 0, 0]); texels[i] = v; };
function block(start, bvh) {
  const nodeCount = bvh.nodes.length, triStart = 1 + 2 * nodeCount;
  put(start, [nodeCount, triStart, bvh.radius, bvh.order.length]);
  bvh.nodes.forEach((n, i) => {
    put(start + 1 + 2 * i, [...n.mn, n.miss]);
    put(start + 2 + 2 * i, [...n.mx, n.first >= 0 ? n.first * 16 + n.count : -1]);
  });
  bvh.order.forEach((t, j) => {
    const b = start + triStart + 3 * j, e1 = sub(t.p[1], t.p[0]), e2 = sub(t.p[2], t.p[0]);
    put(b, [...t.p[0], t.col[0]]);
    put(b + 1, [...e1, t.col[1]]);
    put(b + 2, [...e2, t.col[2]]);
  });
  return start + triStart + 3 * bvh.order.length;
}
const skullBase = 8, linkBase = block(skullBase, skullBvh), cupBase = block(linkBase, linkBvh), planeBase = block(cupBase, cupBvh);
canopy.planes.forEach((p, i) => put(planeBase + i, [...p.n, p.d]));
put(0, [3, skullBase, linkBase, cupBase]);
put(1, [canopy.planes.length, ...canopy.anchor]);
put(2, [...canopy.normal, planeBase]);
put(3, [pitch, LINKS, hang, skullRadius]);
put(4, [face, linkBvh.radius, LINK.wire, CUP_HEIGHT]);
put(5, [LINK.straight, LINK.bend, LINK.wire, 0]);
put(6, [CUP_RADIUS, CUP_HEIGHT, 0.0055, 0.008]);
const width = 2048, height = Math.ceil(texels.length / width);
const out = Buffer.alloc(8 + width * height * 16);
out.writeInt32LE(width, 0);
out.writeInt32LE(height, 4);
texels.forEach((v, i) => v.forEach((x, c) => out.writeFloatLE(x, 8 + i * 16 + c * 4)));
const target = path.join(root, "Assets/ship/charm.bin");
fs.mkdirSync(path.dirname(target), { recursive: true });
fs.writeFileSync(target, out);
const r4 = v => Array.isArray(v) ? v.map(r4) : Math.round(v * 1e4) / 1e4;
fs.writeFileSync(path.join(path.dirname(target), "charm.json"), JSON.stringify({
  creator: "Synty Studios",
  license: "Synty POLYGON packs owned by the project owner (Pirate Pack, Sci-Fi City); converted data committed by the owner's decision.",
  sources: [skull, chain].map(s => ({ file: path.relative(source, s.file).replaceAll("\\", "/"), bytes: s.bytes, sha256: s.sha256 })),
  importer: "tools/cockpit-charm.mjs with the ufbx helper of tools/synty-props.mjs; per-triangle palette colour (linear RGB).",
  skull: { scale: SKULL.scale * SKULL.unit, triangles: skullBvh.order.length, nodes: skullBvh.nodes.length, hang: r4(hang), face: r4(face), radius: r4(skullRadius) },
  link: { generated: LINK, colourFrom: CHAIN.fbx, triangles: linkBvh.order.length, nodes: linkBvh.nodes.length, pitch: r4(pitch), count: LINKS, radius: r4(linkBvh.radius) },
  cup: { radius: CUP_RADIUS, height: CUP_HEIGHT, triangles: cupBvh.order.length },
  anchor: r4(canopy.anchor), glassNormal: r4(canopy.normal), planes: canopy.planes.length,
  output: { file: "Assets/ship/charm.bin", width, height, bytes: out.length, sha256: sha(out) }
}, null, 2) + "\n");
console.log(`Cockpit charm: ${target} (${out.length} bytes): skull ${skullBvh.order.length} triangles, link ${linkBvh.order.length} (pitch ${(pitch * 100).toFixed(2)} cm) x ${LINKS}, ${canopy.planes.length} glass planes, anchor ${canopy.anchor.map(x => x.toFixed(3))}.`);
