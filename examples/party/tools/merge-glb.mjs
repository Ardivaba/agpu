// merge-glb.mjs — several converted models (and plain boxes) baked into one glb, one primitive a material: a cell's
// furnishing is then a single entity. The glbs read are tools/synty-convert.mjs's own (float positions, normals,
// uvs, 32-bit indices, textures by uri beside them).
import fs from 'node:fs';
import path from 'node:path';

const cache = new Map();
export function readGlb(file) {
  if (cache.has(file)) return cache.get(file);
  const b = fs.readFileSync(file), jsonLength = b.readUInt32LE(12), g = JSON.parse(b.subarray(20, 20 + jsonLength).toString('utf8')), bin = b.subarray(20 + jsonLength + 8);
  const read = (index, Type, width) => { const a = g.accessors[index], v = g.bufferViews[a.bufferView], at = bin.byteOffset + (v.byteOffset || 0) + (a.byteOffset || 0); return new Type(bin.buffer.slice(at, at + a.count * width * Type.BYTES_PER_ELEMENT)); };
  const uriOf = t => t ? g.images[g.textures[t.index].source].uri : null;
  const prims = g.meshes[0].primitives.map(p => {
    const m = g.materials[p.material], pbr = m.pbrMetallicRoughness || {};
    return {
      material: { name: m.name, color: pbr.baseColorFactor || [1, 1, 1, 1], roughness: pbr.roughnessFactor ?? 0.85, metallic: pbr.metallicFactor ?? 0, uri: uriOf(pbr.baseColorTexture), emissive: m.emissiveFactor || null, emissiveUri: uriOf(m.emissiveTexture), twoSided: !!m.doubleSided },
      positions: read(p.attributes.POSITION, Float32Array, 3), normals: read(p.attributes.NORMAL, Float32Array, 3), uvs: read(p.attributes.TEXCOORD_0, Float32Array, 2), indices: read(p.indices, Uint32Array, 1),
    };
  });
  cache.set(file, prims);
  return prims;
}

const BOX = [[[1, 0, 0], [0, 1, 0], [0, 0, -1]], [[-1, 0, 0], [0, 1, 0], [0, 0, 1]], [[0, 1, 0], [0, 0, 1], [-1, 0, 0]], [[0, -1, 0], [0, 0, 1], [1, 0, 0]], [[0, 0, 1], [0, 1, 0], [1, 0, 0]], [[0, 0, -1], [0, 1, 0], [-1, 0, 0]]];
/** A unit box as a primitive: a face's texture runs `tile` times across a metre of it (0: once a face). */
function boxPrim(size, tile) {
  const positions = [], normals = [], uvs = [], indices = [];
  for (const [n, up, right] of BOX) {
    const base = positions.length / 3, wide = Math.abs(right[0] * size[0] + right[1] * size[1] + right[2] * size[2]), high = Math.abs(up[0] * size[0] + up[1] * size[1] + up[2] * size[2]);
    for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      positions.push(...[0, 1, 2].map(c => (n[c] + right[c] * u + up[c] * v) * 0.5));
      normals.push(...n); uvs.push(tile ? (u + 1) / 2 * wide * tile : (u + 1) / 2, tile ? (1 - v) / 2 * high * tile : (1 - v) / 2);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  return { positions: new Float32Array(positions), normals: new Float32Array(normals), uvs: new Float32Array(uvs), indices: new Uint32Array(indices) };
}

/**
 * Writes `file` from `items` and returns its bounds. An item is a model { glb, at: [x, y, z], yaw, pitch, roll, scale, tint, glow }
 * (at: its origin), a box { box: [x, y, z] size, at: its centre, yaw, pitch, roll, color, roughness, metallic, emissive, uri, tile, name: its material's }
 * or a shape { prim: one of the shapes below, at: its origin, yaw, pitch, roll, scale, and a box's material fields (emissiveUri, twoSided too) }.
 */
export function mergeGlb(file, name, items) {
  const groups = new Map(), min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const item of items) {
    const [hy, hp, hr] = [item.yaw || 0, item.pitch || 0, item.roll || 0].map(d => d * Math.PI / 180);
    const size = item.box || (Array.isArray(item.scale) ? item.scale : [item.scale ?? 1, item.scale ?? 1, item.scale ?? 1]);
    const turn = ([x, y, z]) => {
      [x, y] = [x * Math.cos(hr) - y * Math.sin(hr), x * Math.sin(hr) + y * Math.cos(hr)];
      [y, z] = [y * Math.cos(hp) - z * Math.sin(hp), y * Math.sin(hp) + z * Math.cos(hp)];
      return [x * Math.cos(hy) + z * Math.sin(hy), y, -x * Math.sin(hy) + z * Math.cos(hy)];
    };
    const plain = { name: item.name || 'box', color: [...(item.color || [1, 1, 1]), 1], roughness: item.roughness ?? 0.9, metallic: item.metallic ?? 0, uri: item.uri || null, emissive: item.emissive || null, emissiveUri: item.emissiveUri || null, twoSided: !!item.twoSided };
    const prims = item.box ? [{ ...boxPrim(item.box, item.tile || 0), material: plain }] : item.prim ? [{ ...item.prim, material: plain }] : readGlb(item.glb);
    for (const p of prims) {
      const material = { ...p.material };
      if (item.tint) material.color = material.color.map((v, i) => v * (item.tint[i] ?? 1));
      if (item.glow && material.uri) { material.emissive = item.glow; material.emissiveUri = material.uri; }
      const key = JSON.stringify(material);
      if (!groups.has(key)) groups.set(key, { material, positions: [], normals: [], uvs: [], indices: [] });
      const to = groups.get(key), base = to.positions.length / 3;
      for (let i = 0; i < p.positions.length; i += 3) {
        const at = turn([p.positions[i] * size[0], p.positions[i + 1] * size[1], p.positions[i + 2] * size[2]]).map((v, c) => v + item.at[c]);
        const n = turn([p.normals[i] / size[0], p.normals[i + 1] / size[1], p.normals[i + 2] / size[2]]), long = Math.hypot(...n) || 1;
        to.positions.push(...at); to.normals.push(n[0] / long, n[1] / long, n[2] / long);
        for (let c = 0; c < 3; c++) { min[c] = Math.min(min[c], at[c]); max[c] = Math.max(max[c], at[c]); }
      }
      for (const uv of p.uvs) to.uvs.push(uv);
      for (const index of p.indices) to.indices.push(base + index);
    }
  }
  const buffers = [], views = [], accessors = [], materials = [], images = [], textures = [], primitives = [], imageOf = new Map();
  let offset = 0;
  const view = (arr, target) => { const b = Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength); views.push({ buffer: 0, byteOffset: offset, byteLength: b.length, target }); buffers.push(b); offset += b.length; return views.length - 1; };
  const tex = uri => { if (!imageOf.has(uri)) { images.push({ uri }); textures.push({ source: images.length - 1, sampler: 0 }); imageOf.set(uri, textures.length - 1); } return { index: imageOf.get(uri) }; };
  for (const g of groups.values()) {
    const pos = new Float32Array(g.positions), lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < pos.length; i += 3) for (let c = 0; c < 3; c++) { lo[c] = Math.min(lo[c], pos[i + c]); hi[c] = Math.max(hi[c], pos[i + c]); }
    const a0 = accessors.push({ bufferView: view(pos, 34962), componentType: 5126, count: pos.length / 3, type: 'VEC3', min: lo, max: hi }) - 1;
    const a1 = accessors.push({ bufferView: view(new Float32Array(g.normals), 34962), componentType: 5126, count: pos.length / 3, type: 'VEC3' }) - 1;
    const a2 = accessors.push({ bufferView: view(new Float32Array(g.uvs), 34962), componentType: 5126, count: pos.length / 3, type: 'VEC2' }) - 1;
    const a3 = accessors.push({ bufferView: view(new Uint32Array(g.indices), 34963), componentType: 5125, count: g.indices.length, type: 'SCALAR' }) - 1;
    const m = g.material, mat = { name: m.name, doubleSided: m.twoSided, pbrMetallicRoughness: { baseColorFactor: m.color.map(v => +v.toFixed(4)), metallicFactor: m.metallic, roughnessFactor: m.roughness } };
    if (m.uri) mat.pbrMetallicRoughness.baseColorTexture = tex(m.uri);
    if (m.emissive) mat.emissiveFactor = m.emissive;
    if (m.emissiveUri) mat.emissiveTexture = tex(m.emissiveUri);
    materials.push(mat);
    primitives.push({ attributes: { POSITION: a0, NORMAL: a1, TEXCOORD_0: a2 }, indices: a3, material: materials.length - 1 });
  }
  const g = { asset: { version: '2.0', generator: 'A&GPU owned Synty pack importer' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, name }], buffers: [{ byteLength: offset }], bufferViews: views, accessors, materials, meshes: [{ name, primitives }] };
  if (images.length) { g.images = images; g.textures = textures; g.samplers = [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }]; }
  let json = Buffer.from(JSON.stringify(g)); json = Buffer.concat([json, Buffer.alloc((4 - json.length % 4) % 4, 32)]);
  const bin = Buffer.concat(buffers), head = Buffer.alloc(12), jh = Buffer.alloc(8), bh = Buffer.alloc(8);
  head.writeUInt32LE(0x46546c67); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + json.length + bin.length, 8);
  jh.writeUInt32LE(json.length); jh.writeUInt32LE(0x4e4f534a, 4); bh.writeUInt32LE(bin.length); bh.writeUInt32LE(0x004e4942, 4);
  const whole = Buffer.concat([head, jh, json, bh, bin]);
  if (!fs.existsSync(file) || !fs.readFileSync(file).equals(whole)) { fs.writeFileSync(file + '.new', whole); fs.renameSync(file + '.new', file); }
  return { min, max };
}
export const kitFile = (root, part) => path.join(root, part.glb);

/** Shapes for mergeGlb's `prim`: metres, +y up, flat faces. */
class Shape {
  positions = []; normals = []; uvs = []; indices = [];
  /** A flat face through `points` ([x, y, z], in order round it) facing `toward`; uv gives a point's texture coordinate. */
  face(points, toward, uv = () => [0, 0]) {
    const [a, b, c] = points, e = b.map((v, i) => v - a[i]), f = c.map((v, i) => v - a[i]);
    let n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]];
    const long = Math.hypot(...n) || 1, flip = n[0] * toward[0] + n[1] * toward[1] + n[2] * toward[2] < 0;
    n = n.map(v => (flip ? -v : v) / long);
    const base = this.positions.length / 3;
    for (const p of points) { this.positions.push(...p); this.normals.push(...n); this.uvs.push(...uv(p)); }
    for (let k = 1; k + 1 < points.length; k++) this.indices.push(base, base + (flip ? k + 1 : k), base + (flip ? k : k + 1));
    return this;
  }
}

/** A solid of revolution round the y axis: profile is [radius, y] from the bottom up; smooth round the axis, a crease at every profile point. */
export function lathe(profile, segments = 24) {
  const s = new Shape();
  for (let k = 0; k + 1 < profile.length; k++) {
    const [r0, y0] = profile[k], [r1, y1] = profile[k + 1], slope = Math.hypot(r1 - r0, y1 - y0) || 1, out = (y1 - y0) / slope, up = (r0 - r1) / slope;
    if (r0 < 1e-6 && r1 < 1e-6) continue;
    const base = s.positions.length / 3;
    for (let i = 0; i <= segments; i++) {
      const a = i / segments * Math.PI * 2, c = Math.cos(a), d = Math.sin(a);
      s.positions.push(r0 * c, y0, r0 * d, r1 * c, y1, r1 * d); s.normals.push(out * c, up, out * d, out * c, up, out * d); s.uvs.push(i / segments, 1, i / segments, 0);
    }
    for (let i = 0; i < segments; i++) { const q = base + i * 2; s.indices.push(q, q + 1, q + 3, q, q + 3, q + 2); }
  }
  return s;
}

/** An outline ([x, z] round it, seen from its middle) raised from y0 to y1, with a top; o.uv( x, z ) maps the top, o.bottom closes it below. */
export function extrude(outline, y0, y1, o = {}) {
  const s = new Shape(), n = outline.length, mx = outline.reduce((t, p) => t + p[0], 0) / n, mz = outline.reduce((t, p) => t + p[1], 0) / n;
  const uv = o.uv ? p => o.uv(p[0], p[2]) : undefined;
  for (let k = 0; k < n; k++) {
    const [ax, az] = outline[k], [bx, bz] = outline[(k + 1) % n];
    s.face([[mx, y1, mz], [ax, y1, az], [bx, y1, bz]], [0, 1, 0], uv);
    if (o.bottom) s.face([[mx, y0, mz], [ax, y0, az], [bx, y0, bz]], [0, -1, 0]);
    s.face([[ax, y0, az], [bx, y0, bz], [bx, y1, bz], [ax, y1, az]], [(ax + bx) / 2 - mx, 0, (az + bz) / 2 - mz]);
  }
  return s;
}

/** A flat sheet through four points with its own texture coordinates: corners [x, y, z] and their [u, v], facing `toward`. */
export function quad(corners, uvs, toward) {
  const at = new Map(corners.map((p, k) => [p, uvs[k]]));
  return new Shape().face(corners, toward, p => at.get(p));
}

/** A star's outline: points, outer and inner radius, turned by `turn` radians. */
export function star(points, outer, inner, turn = 0) {
  return Array.from({ length: points * 2 }, (_, k) => { const a = turn + k * Math.PI / points, r = k % 2 ? inner : outer; return [Math.sin(a) * r, -Math.cos(a) * r]; });
}
