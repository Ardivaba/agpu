// Original luminous glass inserts for the landing's lantern; no source mesh or texture is copied.
// node examples/island-gs/tools/lantern-light.mjs
// The insert shares realm_lantern's bottom pivot, scale and yaw. Its light centre is local y=.26m.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "models/lighting");
fs.mkdirSync(out, { recursive: true });
const name = "harbor_lantern_light", positions = [], normals = [], uvs = [], indices = [];
const boundary = [[.08, 0], [.92, 0], [1, .065], [1, .935], [.92, 1], [.08, 1], [0, .935], [0, .065]];
function panel(axis, side, plane, centre, halfWidth) {
  const base = positions.length / 3;
  const normal = axis === 0 ? [side, 0, 0] : [0, 0, side];
  for (const [u, v] of [[.5, .5], ...boundary]) {
    const lateral = centre + (u * 2 - 1) * halfWidth, y = .158 + v * .204;
    positions.push(...(axis === 0 ? [plane, y, lateral] : [lateral, y, plane]));
    normals.push(...normal);
    uvs.push(u, 1 - v);
  }
  for (let i = 0; i < 8; i++) {
    const a = base, b = base + 1 + i, c = base + 1 + (i + 1) % 8;
    const p = [a, b, c].map(k => positions.slice(k * 3, k * 3 + 3));
    const d = p[1].map((v, k) => v - p[0][k]), e = p[2].map((v, k) => v - p[0][k]);
    const cross = [d[1] * e[2] - d[2] * e[1], d[2] * e[0] - d[0] * e[2], d[0] * e[1] - d[1] * e[0]];
    indices.push(...(cross.reduce((s, v, k) => s + v * normal[k], 0) > 0 ? [a, b, c] : [a, c, b]));
  }
}
// Recessed behind the metal rails (x/z≈.1136), 2.5mm outside the opaque source glass.
panel(0, 1, .1015, .0083, .068);
panel(0, -1, -.0960, .0083, .068);
panel(2, 1, .1062, .00275, .072);
panel(2, -1, -.0896, .00275, .072);

function crc(buffer) {
  let c = 0xffffffff;
  for (const value of buffer) {
    c ^= value;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ ((c & 1) ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]), header = Buffer.alloc(4), footer = Buffer.alloc(4);
  header.writeUInt32BE(data.length); footer.writeUInt32BE(crc(body));
  return Buffer.concat([header, body, footer]);
}
function png(file, rgba, size) {
  const header = Buffer.alloc(13); header.writeUInt32BE(size); header.writeUInt32BE(size, 4); header[8] = 8; header[9] = 6;
  const rows = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) rgba.copy(rows, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", zlib.deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]));
}
const size = 128, albedo = Buffer.alloc(size * size * 4), normal = Buffer.alloc(albedo.length);
for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
  const u = (x + .5) / size, v = 1 - (y + .5) / size;
  const width = .085 + .105 * (1 - v);
  const flame = Math.exp(-(((u - .5 - .055 * v * v) / width) ** 2) - ((v - .43) / .34) ** 2);
  const glass = .15 + .8 * flame + .035 * Math.sin(u * 19 + v * 7) * Math.sin(v * 23 - u * 4);
  const tint = [.28 + .55 * glass, .17 + .5 * glass, .055 + .3 * glass];
  const i = (y * size + x) * 4;
  for (let c = 0; c < 3; c++) albedo[i + c] = Math.round(Math.max(0, Math.min(1, tint[c])) * 255);
  albedo[i + 3] = 255;
  normal.set([128, 128, 220, 255], i);
}
png(path.join(out, `${name}_albedo.png`), albedo, size);
png(path.join(out, `${name}_normal.png`), normal, size);

const min = [0, 1, 2].map(k => Math.min(...positions.filter((_, i) => i % 3 === k)));
const max = [0, 1, 2].map(k => Math.max(...positions.filter((_, i) => i % 3 === k)));
const arrays = [new Float32Array(positions), new Float32Array(normals), new Float32Array(uvs), new Uint16Array(indices)];
const views = [], parts = []; let offset = 0;
for (let i = 0; i < arrays.length; i++) {
  const bytes = Buffer.from(arrays[i].buffer);
  views.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length, target: i === 3 ? 34963 : 34962 });
  parts.push(bytes); offset += bytes.length;
  const padding = (4 - offset % 4) % 4; if (padding) { parts.push(Buffer.alloc(padding)); offset += padding; }
}
const binary = Buffer.concat(parts);
const document = { asset: { version: "2.0", generator: "Original Tidewatch lantern glass inserts" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
  buffers: [{ byteLength: binary.length }], bufferViews: views,
  accessors: [{ bufferView: 0, componentType: 5126, count: positions.length / 3, type: "VEC3", min, max },
    { bufferView: 1, componentType: 5126, count: normals.length / 3, type: "VEC3" }, { bufferView: 2, componentType: 5126, count: uvs.length / 2, type: "VEC2" },
    { bufferView: 3, componentType: 5123, count: indices.length, type: "SCALAR" }],
  materials: [{ doubleSided: true, pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: .86 } }],
  meshes: [{ name, primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, material: 0 }] }] };
let json = Buffer.from(JSON.stringify(document)); json = Buffer.concat([json, Buffer.alloc((4 - json.length % 4) % 4, 32)]);
const header = Buffer.alloc(12), jsonHeader = Buffer.alloc(8), binHeader = Buffer.alloc(8);
header.writeUInt32LE(0x46546c67); header.writeUInt32LE(2, 4); header.writeUInt32LE(28 + json.length + binary.length, 8);
jsonHeader.writeUInt32LE(json.length); jsonHeader.writeUInt32LE(0x4e4f534a, 4); binHeader.writeUInt32LE(binary.length); binHeader.writeUInt32LE(0x004e4942, 4);
fs.writeFileSync(path.join(out, `${name}.glb`), Buffer.concat([header, jsonHeader, json, binHeader, binary]));

const item = { name, kind: "architecture", min, max, mesh: `models/lighting/${name}.glb`, albedo: `models/lighting/${name}_albedo.png`, normal: `models/lighting/${name}_normal.png`,
  multi: false, leafMaterials: 0, alphaCutoff: 0, rootRadius: 0, footprintRadius: 0, tris: indices.length / 3, vertices: positions.length / 3,
  anchor: "Shares realm_lantern bottom pivot. Use the same transform; do not ground-snap independently.", lightCentre: [0, .26, 0],
  emissiveMaterials: 1, emissive: [4.8, 2.1, .4, 1], original: "Original recessed amber lantern glass", license: "Original geometry and pixels authored for this project; no downloaded content" };
fs.writeFileSync(path.join(out, "props.json"), JSON.stringify({ [name]: item }, null, 2) + "\n");
console.log(`${name}: ${item.tris} triangles, ${item.vertices} vertices; same transform as realm_lantern, light local y=.26m.`);
