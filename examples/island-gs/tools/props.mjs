// Fetches the island's scanned props (Poly Haven, CC0) and prepares them for the GPU# Prop component:
//   models/<name>.glb          one mesh per prop (a set's nodes become separate props), node and texture transforms
//                              applied, simplified with meshoptimizer; TEXCOORD_0.u carries the material slot (u + 1000 x slot)
//   models/<set>_albedo.png    2 x 2 atlas (one tile per material): rgb albedo (sRGB), a = alpha (leaves, fronds)
//   models/<set>_normal.png    2 x 2 atlas: rg normal (OpenGL), b roughness, a ambient occlusion
//   models/props.json          what was made: per prop its set, kind, size (bounds) for placement
// Usage: node examples/island-gs/tools/props.mjs   (needs npm install in tools/ and the toolchain's ffmpeg)
// The outputs are not committed (see .gitignore).
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dilateFile } from "./dilate-atlases.mjs";
import { MeshoptSimplifier } from "meshoptimizer";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const repo = path.resolve(root, "../..");
const ffmpeg = path.join(repo, ".toolchain/ffmpeg/bin/ffmpeg.exe");
const out = path.join(root, "models");
const srcDir = path.join(out, "src");
fs.mkdirSync(srcDir, { recursive: true });

// kind: rock | tree | plant.  keep: fraction of triangles kept per material (by its name's suffix, or "*").
const SETS = [
  { id: "island_tree_01", res: "2k", kind: "tree", keep: { leaves: 0.07, branches: 0.08, "*": 0.5 } },
  { id: "island_tree_02", res: "2k", kind: "tree", keep: { leaves: 0.07, branches: 0.08, "*": 0.5 } },
  { id: "island_tree_03", res: "2k", kind: "tree", keep: { leaves: 0.05, branches: 0.06, "*": 0.4 } },
  { id: "coast_rocks_05", res: "2k", kind: "rock", keep: { "*": 0.05 } },
  { id: "boulder_01", res: "2k", kind: "rock", keep: { "*": 0.5 } },
  { id: "rock_moss_set_02", res: "2k", kind: "rock", split: true, keep: { "*": 1 } },
  { id: "fern_02", res: "1k", kind: "plant", split: true, keep: { "*": 1 } },
  { id: "calathea_orbifolia_01", res: "1k", kind: "plant", split: true, keep: { "*": 1 } },
  { id: "anthurium_botany_01", res: "1k", kind: "plant", split: true, keep: { "*": 0.6 } },
  { id: "shrub_sorrel_01", res: "1k", kind: "plant", keep: { "*": 1 } },
  { id: "pachira_aquatica_01", res: "1k", kind: "plant", keep: { "*": 0.7 } },
];

async function getJson(url) { const r = await fetch(url); if (!r.ok) throw new Error(`${url}: ${r.status}`); return r.json(); }
async function download(url, file) {
  if (fs.existsSync(file) && fs.statSync(file).size > 0) return file;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
  return file;
}
function ff(args) { execFileSync(ffmpeg, ["-y", "-loglevel", "error", ...args], { stdio: "inherit" }); }

// ---- glTF reading ------------------------------------------------------------------------------------------------
function accessor(g, bin, i) {
  const a = g.accessors[i], bv = g.bufferViews[a.bufferView];
  const comps = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type];
  const size = { 5126: 4, 5125: 4, 5123: 2, 5121: 1 }[a.componentType];
  const stride = bv.byteStride || comps * size;
  const base = (bv.byteOffset || 0) + (a.byteOffset || 0);
  const outA = new Float64Array(a.count * comps);
  for (let k = 0; k < a.count; k++)
    for (let c = 0; c < comps; c++) {
      const o = base + k * stride + c * size;
      let v = a.componentType === 5126 ? bin.readFloatLE(o) : a.componentType === 5125 ? bin.readUInt32LE(o) : a.componentType === 5123 ? bin.readUInt16LE(o) : bin.readUInt8(o);
      if (a.normalized) v /= a.componentType === 5123 ? 65535 : 255;
      outA[k * comps + c] = v;
    }
  return outA;
}
function mat4(n) {
  if (n.matrix) return n.matrix.slice();
  const [tx, ty, tz] = n.translation || [0, 0, 0];
  const [qx, qy, qz, qw] = n.rotation || [0, 0, 0, 1];
  const [sx, sy, sz] = n.scale || [1, 1, 1];
  const xx = qx * qx, yy = qy * qy, zz = qz * qz, xy = qx * qy, xz = qx * qz, yz = qy * qz, wx = qw * qx, wy = qw * qy, wz = qw * qz;
  return [(1 - 2 * (yy + zz)) * sx, 2 * (xy + wz) * sx, 2 * (xz - wy) * sx, 0,
          2 * (xy - wz) * sy, (1 - 2 * (xx + zz)) * sy, 2 * (yz + wx) * sy, 0,
          2 * (xz + wy) * sz, 2 * (yz - wx) * sz, (1 - 2 * (xx + yy)) * sz, 0, tx, ty, tz, 1];
}
function mul(a, b) { const o = new Array(16).fill(0); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; }

// ---- simplification -----------------------------------------------------------------------------------------------
function simplify(pos, idx, keep) {
  if (keep >= 0.999) return idx;
  const p32 = new Float32Array(pos);
  const i32 = new Uint32Array(idx);
  const target = Math.max(3, Math.floor((i32.length / 3) * keep) * 3);
  let [res] = MeshoptSimplifier.simplify(i32, p32, 3, target, 0.02, []);
  if (res.length > target * 1.5) [res] = MeshoptSimplifier.simplify(i32, p32, 3, target, 1.0, []);   // no error bound: as far as topology allows
  return Array.from(res);
}

// ---- GLB writing --------------------------------------------------------------------------------------------------
function writeGlb(file, pos, nrm, uv, idx) {
  const n = pos.length / 3;
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) { min[c] = Math.min(min[c], pos[i * 3 + c]); max[c] = Math.max(max[c], pos[i * 3 + c]); }
  const P = Buffer.from(new Float32Array(pos).buffer), N = Buffer.from(new Float32Array(nrm).buffer);
  const U = Buffer.from(new Float32Array(uv).buffer), I = Buffer.from(new Uint32Array(idx).buffer);
  const bin = Buffer.concat([P, N, U, I]);
  const json = {
    asset: { version: "2.0", generator: "island-gs props.mjs" },
    scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.8 }, doubleSided: true }],
    buffers: [{ byteLength: bin.length }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: P.length, target: 34962 },
      { buffer: 0, byteOffset: P.length, byteLength: N.length, target: 34962 },
      { buffer: 0, byteOffset: P.length + N.length, byteLength: U.length, target: 34962 },
      { buffer: 0, byteOffset: P.length + N.length + U.length, byteLength: I.length, target: 34963 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: n, type: "VEC3", min, max },
      { bufferView: 1, componentType: 5126, count: n, type: "VEC3" },
      { bufferView: 2, componentType: 5126, count: n, type: "VEC2" },
      { bufferView: 3, componentType: 5125, count: idx.length, type: "SCALAR" },
    ],
  };
  let js = Buffer.from(JSON.stringify(json));
  if (js.length % 4) js = Buffer.concat([js, Buffer.alloc(4 - (js.length % 4), 0x20)]);
  const binP = bin.length % 4 ? Buffer.concat([bin, Buffer.alloc(4 - (bin.length % 4))]) : bin;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0); header.writeUInt32LE(2, 4); header.writeUInt32LE(12 + 8 + js.length + 8 + binP.length, 8);
  const c0 = Buffer.alloc(8); c0.writeUInt32LE(js.length, 0); c0.writeUInt32LE(0x4e4f534a, 4);
  const c1 = Buffer.alloc(8); c1.writeUInt32LE(binP.length, 0); c1.writeUInt32LE(0x004e4942, 4);
  fs.writeFileSync(file, Buffer.concat([header, c0, js, c1, binP]));
  return { min, max };
}

// ---- one set ------------------------------------------------------------------------------------------------------
await MeshoptSimplifier.ready;
const catalog = fs.existsSync(path.join(out, "props.json")) ? JSON.parse(fs.readFileSync(path.join(out, "props.json"), "utf8")) : {};
for (const set of SETS) {
  console.log(set.id);
  const files = await getJson(`https://api.polyhaven.com/files/${set.id}`);
  const entry = files.gltf[set.res];
  const dir = path.join(srcDir, set.id);
  const gfile = await download(entry.gltf.url, path.join(dir, path.basename(entry.gltf.url)));
  for (const [rel, inc] of Object.entries(entry.gltf.include)) await download(inc.url, path.join(dir, rel));
  const g = JSON.parse(fs.readFileSync(gfile, "utf8"));
  const bin = fs.readFileSync(path.join(dir, g.buffers[0].uri));

  // materials → atlas slots (at most 4) and their maps
  const T = set.res === "2k" ? 2048 : 1024;
  const mats = g.materials.slice(0, 4).map((m, slot) => {
    const img = (ti) => (ti ? path.join(dir, g.images[g.textures[ti.index].source].uri) : null);
    const pbr = m.pbrMetallicRoughness || {};
    const suffix = m.name.startsWith(set.id + "_") ? m.name.slice(set.id.length + 1) : "";
    const alphaKey = suffix ? `${suffix}_alpha` : "Alpha";
    const xf = pbr.baseColorTexture?.extensions?.KHR_texture_transform;
    return { slot, name: m.name, suffix, diff: img(pbr.baseColorTexture), nor: img(m.normalTexture), arm: img(pbr.metallicRoughnessTexture),
             alphaUrl: m.alphaMode && files[alphaKey]?.[set.res]?.png?.url, xf };
  });
  for (const m of mats) if (m.alphaUrl) m.alpha = await download(m.alphaUrl, path.join(dir, `alpha_${m.slot}.png`));

  // atlases: one tile per material (a 2 x 2 grid when there is more than one)
  const multi = mats.length > 1;
  const A = multi ? 2 * T : T;
  const albedoFile = path.join(out, `${set.id}_albedo.png`), normalFile = path.join(out, `${set.id}_normal.png`);
  if (!fs.existsSync(albedoFile) || !fs.existsSync(normalFile)) {
    for (const [file, kind] of [[albedoFile, "albedo"], [normalFile, "normal"]]) {
      const inputs = [], chains = [];
      const add = (f) => { inputs.push("-i", f); return inputs.filter((x) => x === "-i").length - 1; };
      const solid = (c) => { inputs.push("-f", "lavfi", "-i", `color=c=${c}:s=${T}x${T}`); return inputs.filter((x) => x === "-i").length - 1; };
      mats.forEach((m, t) => {
        const fit = `scale=${T}:${T}:flags=lanczos,setsar=1`;
        if (kind === "albedo") {
          const a = add(m.diff), b = m.alpha ? add(m.alpha) : solid("white");
          chains.push(`[${a}:v]${fit},format=gbrp[d${t}]`, `[${b}:v]${fit},format=gray[a${t}]`, `[d${t}][a${t}]mergeplanes=0x00010210:format=gbrap[t${t}]`);
        } else {
          const n = m.nor ? add(m.nor) : solid("0x8080ff"), r = m.arm ? add(m.arm) : solid("0x00cc00");
          chains.push(`[${n}:v]${fit},format=gbrp[n${t}]`, `[${r}:v]${fit},format=gbrp,split[r${t}a][r${t}b]`,
                      `[r${t}a]extractplanes=g[ro${t}]`, `[r${t}b]extractplanes=r[ao${t}]`,
                      `[n${t}][ro${t}][ao${t}]mergeplanes=0x00100220:format=gbrap[t${t}]`);
        }
      });
      if (multi) {
        for (let t = mats.length; t < 4; t++) { const s = solid("black"); chains.push(`[${s}:v]format=gbrap[t${t}]`); }
        chains.push(`[t0][t1][t2][t3]xstack=inputs=4:layout=0_0|${T}_0|0_${T}|${T}_${T}[out]`);
      } else chains.push(`[t0]null[out]`);
      ff([...inputs, "-filter_complex", chains.join(";"), "-map", "[out]", "-frames:v", "1", "-pix_fmt", "rgba", file]);
      if (kind === "albedo") dilateFile(file);   // one cut-out convention: colour bleeds past the alpha edge
      console.log(`  ${path.basename(file)} ${A}x${A}`);
    }
  }

  // meshes: per node (split) or all nodes together; world transforms, texture transforms, simplification
  const worlds = [];
  const walk = (ni, parent) => { const m = mul(parent, mat4(g.nodes[ni])); worlds.push([ni, m]); for (const c of g.nodes[ni].children || []) walk(c, m); };
  const I4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  for (const r of g.scenes[g.scene || 0].nodes) walk(r, I4);
  const groups = set.split ? worlds.filter(([ni]) => g.nodes[ni].mesh !== undefined).map((w) => [w]) : [worlds.filter(([ni]) => g.nodes[ni].mesh !== undefined)];
  groups.forEach((group, gi) => {
    const pos = [], nrm = [], uv = [], idx = [];
    for (const [ni, M] of group) {
      // split props sit at their own origin: drop the node's translation
      const W = set.split ? [...M.slice(0, 12), 0, 0, 0, 1] : M;
      for (const p of g.meshes[g.nodes[ni].mesh].primitives) {
        const P = accessor(g, bin, p.attributes.POSITION), Nn = p.attributes.NORMAL !== undefined ? accessor(g, bin, p.attributes.NORMAL) : null;
        const UV = accessor(g, bin, p.attributes.TEXCOORD_0), IX = accessor(g, bin, p.indices);
        const m = mats[Math.min(p.material ?? 0, mats.length - 1)];
        const keep = set.keep[m.suffix] ?? set.keep["*"] ?? 1;
        const local = Array.from(P);
        const simp = simplify(local, Array.from(IX), keep);
        // compact: only the vertices the simplified triangles use
        const remap = new Map();
        const base = pos.length / 3;
        for (const v of simp) {
          if (!remap.has(v)) {
            remap.set(v, base + remap.size);
            const x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2];
            pos.push(W[0] * x + W[4] * y + W[8] * z + W[12], W[1] * x + W[5] * y + W[9] * z + W[13], W[2] * x + W[6] * y + W[10] * z + W[14]);
            let nx = 0, ny = 1, nz = 0;
            if (Nn) { const a = Nn[v * 3], b = Nn[v * 3 + 1], c = Nn[v * 3 + 2]; nx = W[0] * a + W[4] * b + W[8] * c; ny = W[1] * a + W[5] * b + W[9] * c; nz = W[2] * a + W[6] * b + W[10] * c; }
            const l = Math.hypot(nx, ny, nz) || 1;
            nrm.push(nx / l, ny / l, nz / l);
            let u = UV[v * 2], w = UV[v * 2 + 1];
            if (m.xf) { const s = m.xf.scale || [1, 1], o = m.xf.offset || [0, 0]; u = u * s[0] + o[0]; w = w * s[1] + o[1]; }
            uv.push(u + 1000 * m.slot, w);
          }
          idx.push(remap.get(v));
        }
      }
    }
    const name = set.split ? `${set.id}_${gi}` : set.id;
    const b = writeGlb(path.join(out, `${name}.glb`), pos, nrm, uv, idx);
    catalog[name] = { set: set.id, kind: set.kind, min: b.min, max: b.max, tris: idx.length / 3, multi, slots: mats.map((m) => m.suffix || "main") };
    console.log(`  ${name}.glb  ${idx.length / 3} tris  ${(b.max[1] - b.min[1]).toFixed(2)} m tall`);
  });
}
fs.writeFileSync(path.join(out, "props.json"), JSON.stringify(catalog, null, 1));
console.log("done");
