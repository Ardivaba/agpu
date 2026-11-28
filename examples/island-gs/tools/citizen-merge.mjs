// node examples/island-gs/tools/citizen-merge.mjs <citizen_head.dmx> <body.glb> <out.glb> [lod1.glb lod2.glb ...]
// The complete citizen as one glb on one skeleton: the head's DMX model (Valve KeyValues2 text, format "model":
// DmeModel > DmeDag/DmeMesh > DmeVertexData, DmeFaceSet, DmeVertexDeltaData morphs; the full skeleton with the face
// bones as DmeJoint/DmeTransform) converted from centimetres Z-up to metres Y-up ((x, z, -y) / 100, the frame FBX2glTF
// gave the body), the body meshes re-skinned onto that skeleton by bone name, every mesh of every LOD glb appended
// as its own mesh node. Materials keep their names; textures are resolved by the project separately.
import fs from 'node:fs';
import path from 'node:path';

const [dmxPath, bodyPath, outPath, ...lodPaths] = process.argv.slice(2);
if (!dmxPath || !bodyPath || !outPath) { console.error('usage: citizen-merge.mjs head.dmx body.glb out.glb [lod.glb...]'); process.exit(1); }

// ---------------------------------------------------------------- KeyValues2 text parser (DMX)
function parseKv2(text) {
  let i = 0; const n = text.length;
  const elements = new Map();   // id -> element
  function ws() { for (;;) { while (i < n && /\s/.test(text[i])) i++; if (text.startsWith('//', i)) { while (i < n && text[i] !== '\n') i++; } else break; } }
  function str() { ws(); if (text[i] !== '"') throw new Error('expected string at ' + i + ': ' + text.slice(i, i + 40)); i++; let s = ''; while (i < n && text[i] !== '"') { if (text[i] === '\\') { i++; } s += text[i++]; } i++; return s; }
  function peek() { ws(); return text[i]; }
  function element(typeName) {
    // after the type name: { attributes }
    ws(); if (text[i] !== '{') throw new Error('expected { at ' + i); i++;
    const el = { _type: typeName };
    for (;;) {
      if (peek() === '}') { i++; break; }
      const name = str();
      const kind = str();
      if (kind === 'element') {
        // an inline element: "name" "element" "id" -> reference, or "name" "DmeX" { ... }
        const ref = str(); el[name] = { _ref: ref };
      } else if (kind.endsWith('_array')) {
        el[name] = array(kind.slice(0, -6));
      } else if (kind === 'elementid') {
        el[name] = str(); if (name === 'id') elements.set(el.id, el);
      } else if (/^Dm/.test(kind)) {
        el[name] = element(kind);
      } else {
        el[name] = scalar(kind, str());
      }
    }
    return el;
  }
  function scalar(kind, s) {
    switch (kind) {
      case 'int': return parseInt(s, 10);
      case 'float': return parseFloat(s);
      case 'bool': return s === '1' || s === 'true';
      case 'vector2': case 'vector3': case 'vector4': case 'quaternion': case 'color': return s.trim().split(/\s+/).map(Number);
      default: return s;
    }
  }
  function array(kind) {
    ws(); if (text[i] !== '[') throw new Error('expected [ at ' + i); i++;
    const out = [];
    for (;;) {
      ws();
      if (text[i] === ']') { i++; break; }
      if (text[i] === ',') { i++; continue; }
      if (kind === 'element') {
        if (text[i] === '"') { const t = str(); if (t === 'element') out.push({ _ref: str() }); else out.push(element(t)); }
        else throw new Error('bad element array at ' + i);
      } else out.push(scalar(kind, str()));
    }
    return out;
  }
  // header comment, then the root element: "DmeElement" { ... }
  while (text.startsWith('<!--', i)) { i = text.indexOf('-->', i) + 3; }
  const rootType = str();
  const root = element(rootType);
  // the file goes on with every referenced element at top level: "DmeModel" { ... } ...
  for (let guard = 0; guard < 200000; guard++) { ws(); if (i >= n) break; const t = str(); element(t); }
  const resolve = v => v && v._ref !== undefined ? (elements.get(v._ref) || null) : v;
  return { root, elements, resolve };
}

const dmxText = fs.readFileSync(dmxPath, 'utf8');
const dmx = parseKv2(dmxText);
const R = dmx.resolve;
const model = R(dmx.root.model);
if (!model) throw new Error('no DmeModel');
const toM = v => [v[0] * 0.01, v[2] * 0.01, -v[1] * 0.01];           // cm Z-up -> m Y-up
const toDir = v => [v[0], v[2], -v[1]];
const toQuat = q => [q[0], q[2], -q[1], q[3]];                        // the same axis permutation for a rotation

// ---------------------------------------------------------------- the skeleton from the DMX joints (full citizen with the face)
const joints = [];           // { name, parent, t, r } in glb frame
const jointIndex = new Map();
function walkJoint(el, parent) {
  el = R(el); if (!el || el._type !== 'DmeJoint') return;
  const tr = R(el.transform);
  const idx = joints.length;
  joints.push({ name: el.name, parent, t: toM(tr.position), r: toQuat(tr.orientation) });
  jointIndex.set(el.name, idx);
  for (const c of el.children || []) walkJoint(c, idx);
}
// the model's jointList holds every joint in skinning order; the hierarchy comes from children
const jointList = (model.jointList || []).map(R);
for (const c of model.children || []) walkJoint(c, -1);
if (!joints.length) for (const j of jointList) walkJoint(j, -1);
console.log('skeleton', joints.length, 'joints; first', joints.slice(0, 6).map(j => j.name).join(' '));
const skinOrder = jointList.map(j => jointIndex.get(j.name));   // DMX blendindices refer to jointList positions

// world matrices (column-major 4x4) of the bind pose for inverse bind matrices
function quatToMat(q) { const [x, y, z, w] = q; return [1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w), 0, 2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w), 0, 2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y), 0, 0, 0, 0, 1]; }
function mul(a, b) { const o = new Array(16).fill(0); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; }
function trs(t, q) { const m = quatToMat(q); m[12] = t[0]; m[13] = t[1]; m[14] = t[2]; return m; }
function invert(m) {
  const inv = new Array(16), a = m;
  inv[0] = a[5] * a[10] * a[15] - a[5] * a[11] * a[14] - a[9] * a[6] * a[15] + a[9] * a[7] * a[14] + a[13] * a[6] * a[11] - a[13] * a[7] * a[10];
  inv[4] = -a[4] * a[10] * a[15] + a[4] * a[11] * a[14] + a[8] * a[6] * a[15] - a[8] * a[7] * a[14] - a[12] * a[6] * a[11] + a[12] * a[7] * a[10];
  inv[8] = a[4] * a[9] * a[15] - a[4] * a[11] * a[13] - a[8] * a[5] * a[15] + a[8] * a[7] * a[13] + a[12] * a[5] * a[11] - a[12] * a[7] * a[9];
  inv[12] = -a[4] * a[9] * a[14] + a[4] * a[10] * a[13] + a[8] * a[5] * a[14] - a[8] * a[6] * a[13] - a[12] * a[5] * a[10] + a[12] * a[6] * a[9];
  inv[1] = -a[1] * a[10] * a[15] + a[1] * a[11] * a[14] + a[9] * a[2] * a[15] - a[9] * a[3] * a[14] - a[13] * a[2] * a[11] + a[13] * a[3] * a[10];
  inv[5] = a[0] * a[10] * a[15] - a[0] * a[11] * a[14] - a[8] * a[2] * a[15] + a[8] * a[3] * a[14] + a[12] * a[2] * a[11] - a[12] * a[3] * a[10];
  inv[9] = -a[0] * a[9] * a[15] + a[0] * a[11] * a[13] + a[8] * a[1] * a[15] - a[8] * a[3] * a[13] - a[12] * a[1] * a[11] + a[12] * a[3] * a[9];
  inv[13] = a[0] * a[9] * a[14] - a[0] * a[10] * a[13] - a[8] * a[1] * a[14] + a[8] * a[2] * a[13] + a[12] * a[1] * a[10] - a[12] * a[2] * a[9];
  inv[2] = a[1] * a[6] * a[15] - a[1] * a[7] * a[14] - a[5] * a[2] * a[15] + a[5] * a[3] * a[14] + a[13] * a[2] * a[7] - a[13] * a[3] * a[6];
  inv[6] = -a[0] * a[6] * a[15] + a[0] * a[7] * a[14] + a[4] * a[2] * a[15] - a[4] * a[3] * a[14] - a[12] * a[2] * a[7] + a[12] * a[3] * a[6];
  inv[10] = a[0] * a[5] * a[15] - a[0] * a[7] * a[13] - a[4] * a[1] * a[15] + a[4] * a[3] * a[13] + a[12] * a[1] * a[7] - a[12] * a[3] * a[5];
  inv[14] = -a[0] * a[5] * a[14] + a[0] * a[6] * a[13] + a[4] * a[1] * a[14] - a[4] * a[2] * a[13] - a[12] * a[1] * a[6] + a[12] * a[2] * a[5];
  inv[3] = -a[1] * a[6] * a[11] + a[1] * a[7] * a[10] + a[5] * a[2] * a[11] - a[5] * a[3] * a[10] - a[9] * a[2] * a[7] + a[9] * a[3] * a[6];
  inv[7] = a[0] * a[6] * a[11] - a[0] * a[7] * a[10] - a[4] * a[2] * a[11] + a[4] * a[3] * a[10] + a[8] * a[2] * a[7] - a[8] * a[3] * a[6];
  inv[11] = -a[0] * a[5] * a[11] + a[0] * a[7] * a[9] + a[4] * a[1] * a[11] - a[4] * a[3] * a[9] - a[8] * a[1] * a[7] + a[8] * a[3] * a[5];
  inv[15] = a[0] * a[5] * a[10] - a[0] * a[6] * a[9] - a[4] * a[1] * a[10] + a[4] * a[2] * a[9] + a[8] * a[1] * a[6] - a[8] * a[2] * a[5];
  let det = a[0] * inv[0] + a[1] * inv[4] + a[2] * inv[8] + a[3] * inv[12]; det = 1 / det;
  return inv.map(v => v * det);
}
const worldM = joints.map(() => null);
for (let j = 0; j < joints.length; j++) { const local = trs(joints[j].t, joints[j].r); worldM[j] = joints[j].parent < 0 ? local : mul(worldM[joints[j].parent], local); }
const ibm = worldM.map(invert);

// ---------------------------------------------------------------- glb output builder
const bufs = [], views = [], accessors = [];
let binLength = 0;
function addBuffer(buf, target) { while (buf.length % 4) buf = Buffer.concat([buf, Buffer.alloc(1)]); const v = { buffer: 0, byteOffset: binLength, byteLength: buf.length }; if (target) v.target = target; bufs.push(buf); views.push(v); binLength += buf.length; return views.length - 1; }
function addAccessor(view, componentType, count, type, extra) { accessors.push({ bufferView: view, componentType, count, type, ...extra }); return accessors.length - 1; }
function f32(arr) { const b = Buffer.alloc(arr.length * 4); arr.forEach((v, i) => b.writeFloatLE(v, i * 4)); return b; }
function u16(arr) { const b = Buffer.alloc(arr.length * 2); arr.forEach((v, i) => b.writeUInt16LE(v, i * 2)); return b; }
function u32(arr) { const b = Buffer.alloc(arr.length * 4); arr.forEach((v, i) => b.writeUInt32LE(v, i * 4)); return b; }
function minmax(arr, lanes) { const mn = new Array(lanes).fill(Infinity), mx = new Array(lanes).fill(-Infinity); for (let i = 0; i < arr.length; i += lanes) for (let k = 0; k < lanes; k++) { mn[k] = Math.min(mn[k], arr[i + k]); mx[k] = Math.max(mx[k], arr[i + k]); } return { min: mn, max: mx }; }
const outMeshes = [], outNodes = [], materials = [], materialIndex = new Map();
// the citizen's textures (the addon's skin folder, copied beside the output): colour, normal and roughness per material
const images = [], textures = [], imageIndex = new Map();
function image(file) { if (!imageIndex.has(file)) { imageIndex.set(file, textures.length); images.push({ uri: 'textures/' + file }); textures.push({ source: images.length - 1 }); } return imageIndex.get(file); }
const textureSets = {
  citizen_skin: { color: 'citizen_skin_color.png', normal: 'citizen_skin_normal.png' },
  citizen_eyes: { color: 'citizen_eyes_color.png', rough: 'citizen_eyes_rough.png' },
  citizen_eyeao: { color: 'citizen_skin_ao.png' },
};
function material(name) {
  if (!materialIndex.has(name)) {
    materialIndex.set(name, materials.length);
    const set = textureSets[name] || textureSets[Object.keys(textureSets).find(k => name.startsWith(k))] || null;
    const m = { name, pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 0.8 } };
    if (set) { if (set.color) m.pbrMetallicRoughness.baseColorTexture = { index: image(set.color) }; if (set.normal) m.normalTexture = { index: image(set.normal) }; if (set.rough) m.pbrMetallicRoughness.metallicRoughnessTexture = { index: image(set.rough) }; }
    materials.push(m);
  }
  return materialIndex.get(name);
}
function addMeshNode(name, prims) { outMeshes.push({ name, primitives: prims }); outNodes.push({ name, mesh: outMeshes.length - 1 }); }
function primitive(positions, normals, uvs, jointsArr, weightsArr, indices, mat, targets) {
  const pv = addBuffer(f32(positions), 34962), nv = addBuffer(f32(normals), 34962), uv = addBuffer(f32(uvs), 34962);
  const jv = addBuffer(u16(jointsArr), 34962), wv = addBuffer(f32(weightsArr), 34962), iv = addBuffer(u32(indices), 34963);
  const count = positions.length / 3;
  const prim = { attributes: {
    POSITION: addAccessor(pv, 5126, count, 'VEC3', minmax(positions, 3)), NORMAL: addAccessor(nv, 5126, count, 'VEC3'),
    TEXCOORD_0: addAccessor(uv, 5126, count, 'VEC2'), JOINTS_0: addAccessor(jv, 5123, count, 'VEC4'), WEIGHTS_0: addAccessor(wv, 5126, count, 'VEC4') },
    indices: addAccessor(iv, 5125, indices.length, 'SCALAR'), material: mat };
  if (targets && targets.length) prim.targets = targets.map(t => ({ POSITION: addAccessor(addBuffer(f32(t), 34962), 5126, count, 'VEC3', minmax(t, 3)) }));
  return prim;
}

// ---------------------------------------------------------------- the head's DMX meshes
let headVerts = 0, headTris = 0, morphNames = new Set();
function dmxMesh(dag) {
  const mesh = R(dag.shape); if (!mesh || mesh._type !== 'DmeMesh') return;
  const vd = R(mesh.currentState) || R(mesh.bindState); if (!vd) return;
  const fmt = vd.vertexFormat || [];
  const pos = vd['position$0'] || vd.positions, nrm = vd['normal$0'] || vd.normals, tex = vd['texcoord$0'] || vd.textureCoordinates;
  const bw = vd['blendweights$0'] || vd.jointWeights, bi = vd['blendindices$0'] || vd.jointIndices;
  const posI = vd['position$0Indices'] || vd.positionsIndices, nrmI = vd['normal$0Indices'] || vd.normalsIndices, texI = vd['texcoord$0Indices'] || vd.textureCoordinatesIndices;
  const jc = vd.jointCount || 0;
  const flipV = vd.flipVCoordinates;
  // a unique vertex per (position index, normal index, uv index): skin weights follow the position index
  const vmap = new Map(); const P = [], N = [], UV = [], J = [], W = [];
  function vertex(k) {
    const pi = posI ? posI[k] : k, ni = nrmI ? nrmI[k] : k, ti = texI ? texI[k] : k;
    const key = pi + ',' + ni + ',' + ti;
    if (vmap.has(key)) return vmap.get(key);
    const id = P.length / 3;
    const p = toM(pos[pi]); P.push(p[0], p[1], p[2]);
    const nn = nrm && nrm[ni] ? toDir(nrm[ni]) : [0, 1, 0]; N.push(nn[0], nn[1], nn[2]);
    const t = tex && tex[ti] ? tex[ti] : [0, 0]; UV.push(t[0], flipV ? 1 - t[1] : t[1]);
    const js = [0, 0, 0, 0], ws = [0, 0, 0, 0];
    for (let c = 0; c < Math.min(jc, 4); c++) { const li = bi ? bi[pi * jc + c] : 0; const g = skinOrder[li]; js[c] = g === undefined ? 0 : g; ws[c] = bw ? bw[pi * jc + c] : (c === 0 ? 1 : 0); }
    const sum = ws[0] + ws[1] + ws[2] + ws[3]; if (sum > 0) for (let c = 0; c < 4; c++) ws[c] /= sum; else ws[0] = 1;
    J.push(...js); W.push(...ws); vmap.set(key, id); return id;
  }
  // morph deltas: per target, dense position deltas over the unique vertices (by position index)
  const deltas = (mesh.deltaStates || []).map(R).filter(Boolean);
  const perTarget = deltas.map(() => null);
  const prims = [];
  for (const fsEl of (mesh.faceSets || []).map(R)) {
    if (!fsEl) continue;
    const mat = R(fsEl.material); const matName = mat ? (mat.mtlName || mat.name || 'citizen') : 'citizen';
    const faces = fsEl.faces || []; const idx = [];
    let poly = [];
    for (const f of faces) { if (f === -1) { for (let k = 1; k + 1 < poly.length; k++) idx.push(vertex(poly[0]), vertex(poly[k]), vertex(poly[k + 1])); poly = []; } else poly.push(f); }
    if (!idx.length) continue;
    prims.push({ idx, mat: material(path.basename(matName)) });
    headTris += idx.length / 3;
  }
  // deltas need the final unique vertex list: rebuild per target now that P is known
  const targets = [];
  const uniqueByPos = new Map();   // position index -> unique vertex ids
  for (const [key, id] of vmap) { const pi = +key.split(',')[0]; if (!uniqueByPos.has(pi)) uniqueByPos.set(pi, []); uniqueByPos.get(pi).push(id); }
  for (const d of deltas) {
    const dp = d['position$0'] || d.positions, di = d['position$0Indices'] || d.positionsIndices; if (!dp || !di) continue;
    const arr = new Array(P.length).fill(0);
    for (let k = 0; k < di.length; k++) { const v = toM(dp[k]); for (const id of uniqueByPos.get(di[k]) || []) { arr[id * 3] = v[0]; arr[id * 3 + 1] = v[1]; arr[id * 3 + 2] = v[2]; } }
    targets.push({ name: d.name, arr }); morphNames.add(d.name);
  }
  headVerts += P.length / 3;
  const glPrims = prims.map(pr => primitive(P, N, UV, J, W, pr.idx, pr.mat, targets.map(t => t.arr)));
  const m = { name: dag.name || mesh.name, primitives: glPrims };
  if (targets.length) m.extras = { targetNames: targets.map(t => t.name) };
  outMeshes.push(m); outNodes.push({ name: m.name, mesh: outMeshes.length - 1 });
}
function walkDag(el) { el = R(el); if (!el) return; if (el._type === 'DmeDag' || el._type === 'DmeMesh' || el.shape) dmxMesh(el); for (const c of el.children || []) walkDag(c); }
for (const c of model.children || []) walkDag(c);
console.log('head: meshes', outMeshes.length, 'vertices', headVerts, 'triangles', headTris, 'morph targets', morphNames.size);

// ---------------------------------------------------------------- the body glbs re-skinned by bone name
function readGlb(p) { const b = fs.readFileSync(p); const jl = b.readUInt32LE(12); return { doc: JSON.parse(b.subarray(20, 20 + jl).toString('utf8')), bin: b.subarray(20 + jl + 8) }; }
function accessorData(g, ai) {
  const a = g.doc.accessors[ai], bv = g.doc.bufferViews[a.bufferView]; const lanes = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type];
  const size = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }[a.componentType]; const stride = bv.byteStride || lanes * size;
  const out = new Array(a.count * lanes); const base = (bv.byteOffset || 0) + (a.byteOffset || 0);
  for (let i = 0; i < a.count; i++) for (let k = 0; k < lanes; k++) { const o = base + i * stride + k * size;
    out[i * lanes + k] = a.componentType === 5126 ? g.bin.readFloatLE(o) : a.componentType === 5125 ? g.bin.readUInt32LE(o) : a.componentType === 5123 ? g.bin.readUInt16LE(o) : a.componentType === 5121 ? g.bin.readUInt8(o) : a.componentType === 5122 ? g.bin.readInt16LE(o) : g.bin.readInt8(o); }
  return out;
}
let bodyMeshes = 0, missing = new Set();
function addBody(p, suffix) {
  const g = readGlb(p);
  for (const node of g.doc.nodes) {
    if (node.mesh === undefined || node.skin === undefined) continue;
    const skin = g.doc.skins[node.skin]; const map = skin.joints.map(j => { const nm = g.doc.nodes[j].name; const u = jointIndex.get(nm); if (u === undefined) missing.add(nm); return u === undefined ? 0 : u; });
    const mesh = g.doc.meshes[node.mesh];
    const prims = mesh.primitives.map(pr => {
      const P = accessorData(g, pr.attributes.POSITION), N = pr.attributes.NORMAL !== undefined ? accessorData(g, pr.attributes.NORMAL) : new Array(P.length).fill(0);
      const UV = pr.attributes.TEXCOORD_0 !== undefined ? accessorData(g, pr.attributes.TEXCOORD_0) : new Array(P.length / 3 * 2).fill(0);
      const J = accessorData(g, pr.attributes.JOINTS_0).map(v => map[v]), W = accessorData(g, pr.attributes.WEIGHTS_0);
      const I = pr.indices !== undefined ? accessorData(g, pr.indices) : Array.from({ length: P.length / 3 }, (_, i) => i);
      const matName = pr.material !== undefined ? (g.doc.materials[pr.material].name || 'citizen') : 'citizen';
      return primitive(P, N, UV, J, W, I, material(matName));
    });
    outMeshes.push({ name: (mesh.name || node.name) + suffix, primitives: prims }); outNodes.push({ name: (mesh.name || node.name) + suffix, mesh: outMeshes.length - 1 }); bodyMeshes++;
  }
}
addBody(bodyPath, '');
lodPaths.forEach((p, i) => addBody(p, '_LOD' + (i + 1)));
if (missing.size) console.log('bones of the body not in the head skeleton:', [...missing].join(' '));
console.log('body meshes', bodyMeshes);

// ---------------------------------------------------------------- skeleton nodes, skin, document
const nodeBase = outNodes.length;
const skelNodes = joints.map((j, idx) => ({ name: j.name, translation: j.t, rotation: j.r, children: [] }));
joints.forEach((j, idx) => { if (j.parent >= 0) skelNodes[j.parent].children.push(nodeBase + idx); });
skelNodes.forEach(n => { if (!n.children.length) delete n.children; });
const roots = joints.map((j, idx) => j.parent < 0 ? nodeBase + idx : -1).filter(v => v >= 0);
const ibmView = addBuffer(f32(ibm.flat()));
const skin = { name: 'citizen', joints: joints.map((j, idx) => nodeBase + idx), inverseBindMatrices: addAccessor(ibmView, 5126, joints.length, 'MAT4'), skeleton: roots[0] };
const meshNodeIds = outNodes.map((n, i) => { n.skin = 0; return i; });
const doc = {
  asset: { version: '2.0', generator: 'citizen-merge.mjs' },
  buffers: [{ byteLength: binLength }], bufferViews: views, accessors, materials, images, textures,
  meshes: outMeshes, nodes: [...outNodes, ...skelNodes], skins: [skin],
  scenes: [{ nodes: [...meshNodeIds, ...roots] }], scene: 0,
};
let json = Buffer.from(JSON.stringify(doc)); while (json.length % 4) json = Buffer.concat([json, Buffer.from(' ')]);
const bin = Buffer.concat(bufs);
const head = Buffer.alloc(20); head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(20 + json.length + 8 + bin.length, 8); head.writeUInt32LE(json.length, 12); head.writeUInt32LE(0x4e4f534a, 16);
const bh = Buffer.alloc(8); bh.writeUInt32LE(bin.length, 0); bh.writeUInt32LE(0x004e4942, 4);
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, Buffer.concat([head, json, bh, bin]));
console.log('wrote', outPath, (fs.statSync(outPath).size / 1048576).toFixed(1), 'MB;', outMeshes.length, 'meshes,', joints.length, 'joints, materials', materials.map(m => m.name).join(', '));
