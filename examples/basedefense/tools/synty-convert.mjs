// synty-convert.mjs — owned Synty source packs (read in place) to glbs the scene loads: one primitive per material
// slot, textures copied beside them at 1024, alpha cut-out slots in a glb of their own (the scene gives those an
// alpha-tested, two-sided material). The same conversion as examples/synty/tools/palm-city.mjs, for any packs.
//
//   const { convert, catalog } = makeConverter({ root, out: 'models/kit', packs: { apoc: { dir, fbx: 'FBX', lists: [..], prefix: 'apoc_' } } })
//   convert('pine_a', 'wood:SM_Env_Pine_Large_01')                 // -> catalog.pine_a = { parts: [{ glb, cut? }], min, max, tris }
//   convert('house', ['apoc:SM_Bld_House_02', { drop: '_Glass_' }]) // options: drop / keep (node name patterns), scale, slots
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

export function makeConverter({ root, repo, out: outRel, packs }) {
  const out = path.join(root, outRel), texOut = path.join(out, 'textures'), cache = path.join(out, '.cache');
  for (const d of [out, texOut, cache]) fs.mkdirSync(d, { recursive: true });
  const ffmpeg = process.env.FFMPEG || path.join(repo, '.toolchain/ffmpeg/bin/ffmpeg.exe');
  const zig = process.env.ZIG || path.join(repo, '.toolchain/zig/zig.exe');
  // the island's ufbx extractor (island-gs/tools/synty-set.mjs fetches and builds it from pinned ufbx sources)
  const islandTools = path.join(repo, 'examples/island-gs/models/synty/.tools');
  const helper = path.join(islandTools, process.platform === 'win32' ? 'extract.exe' : 'extract');
  if (!fs.existsSync(helper)) {
    if (!fs.existsSync(path.join(islandTools, 'extract.c'))) throw new Error('No FBX extractor: run examples/island-gs/tools/synty-set.mjs once (it fetches and builds ufbx).');
    execFileSync(zig, ['cc', '-O2', '-std=c99', path.join(islandTools, 'extract.c'), path.join(islandTools, 'ufbx.c'), '-o', helper], { stdio: 'inherit' });
  }
  const sha = b => crypto.createHash('sha256').update(b).digest('hex');
  const files = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(path.join(dir, e.name)) : [path.join(dir, e.name)]);
  const stemOf = f => path.win32.basename(f).replace(/\.[a-z0-9]+$/i, '').toLowerCase();

  function loadPack(id) {
    const p = packs[id]; if (!p) throw new Error('no pack ' + id);
    if (p.textures) return p;
    if (!fs.existsSync(p.dir)) throw new Error('Owned pack missing: ' + p.dir);
    p.textures = new Map();
    for (const f of files(path.join(p.dir, 'Textures'))) if (/\.(png|tga)$/i.test(f) && !p.textures.has(stemOf(f))) p.textures.set(stemOf(f), f);
    p.models = new Map();
    for (const f of files(path.join(p.dir, p.fbx))) if (/\.fbx$/i.test(f) && !/collision/i.test(f) && !p.models.has(stemOf(f))) p.models.set(stemOf(f), f);
    p.slotsOf = new Map();   // mesh node -> its slots in order: { name, albedo, emission }
    for (const list of p.lists || []) {
      let mesh = null, slot = null;
      for (const line of fs.readFileSync(path.join(p.dir, list), 'utf8').split(/\r?\n/)) {
        const m = /^\s*Mesh Name: (.+?)\s*$/.exec(line), s = /^\s*Slot: (.+?)(?: \((.*?)\))?\s*$/.exec(line), a = /^\s*Albedo: (\S+)/.exec(line), e = /^\s*Emission: (\S+)/.exec(line), t = /^\s*(_\w+): (.+?) \((_\w+)\)\s*$/.exec(line);
        if (m) { mesh = []; slot = null; if (!p.slotsOf.has(m[1])) p.slotsOf.set(m[1], mesh); else mesh = null; }
        else if (s && mesh) { slot = { name: s[1], albedo: s[2] && !/^(No texture|Uses custom shader)$/i.test(s[2]) ? s[2] : null, emission: null, maps: {} }; mesh.push(slot); }
        else if (a && slot) slot.albedo = a[1];
        else if (e && slot) slot.emission = e[1];
        else if (t && slot) slot.maps[t[1]] = t[2];
      }
    }
    return p;
  }
  // a pack's texture by name: the stem itself, the pack's alias for it, then the name's tokens in order inside a
  // shipped stem (the shortest wins; never a normal, emissive or mask map)
  const found = new Map();
  function findTexture(pack, name) {
    if (!name) return null;
    const p = loadPack(pack), want = stemOf(name), key = pack + '/' + want;
    if (p.textures.has(want)) return want;
    if (found.has(key)) return found.get(key);
    let best = p.alias?.[want] && p.textures.has(p.alias[want]) ? p.alias[want] : null;
    if (!best) {
      const tokens = want.split(/[^a-z0-9]+/).filter(Boolean);
      if (tokens.length) for (const s of p.textures.keys()) {
        if (/normal|emiss|emmis|metal|rough|occlusion|mask|height|_ao$/.test(s)) continue;
        let at = 0, ok = true;
        for (const t of tokens) { const i = s.indexOf(t, at); if (i < 0) { ok = false; break; } at = i + t.length; }
        if (ok && (!best || s.length < best.length)) best = s;
      }
    }
    found.set(key, best);
    return best;
  }
  const alphaCache = new Map();
  function alphaShare(file) {
    if (alphaCache.has(file)) return alphaCache.get(file);
    const b = execFileSync(ffmpeg, ['-v', 'error', '-i', file, '-vf', 'scale=64:64', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'], { maxBuffer: 1 << 20 });
    let n = 0; for (let i = 3; i < b.length; i += 4) if (b[i] < 128) n++;
    const share = n / (b.length / 4); alphaCache.set(file, share); return share;
  }
  const copied = new Map();
  function useTexture(stem, pack) {
    const p = loadPack(pack), src = p.textures.get(stem); if (!src) return null;
    const key = p.prefix + stem, dst = path.join(texOut, key + '.png');
    if (!copied.has(key)) {
      if (!fs.existsSync(dst) || fs.statSync(dst).mtimeMs < fs.statSync(src).mtimeMs)
        execFileSync(ffmpeg, ['-y', '-v', 'error', '-i', src, '-vf', "scale='min(1024,iw)':-1:flags=lanczos", '-pix_fmt', 'rgba', dst]);
      copied.set(key, { uri: 'textures/' + key + '.png', alpha: alphaShare(src) > 0.02, key });
    }
    return copied.get(key);
  }
  const missing = new Set();
  function resolveSlot(pack, slot, fbxMat) {
    const p = loadPack(pack), name = slot?.name || fbxMat.name, key = name.toLowerCase();
    if (/^fx_/.test(key)) return { drop: true };
    if (p.flat?.[key]) return { ...p.flat[key] };
    // a Nature Biomes tree slot: a leaf texture and another for the trunk, which the pack's shader picks between
    const maps = slot?.maps || {};
    if (maps._Leaf_Texture && maps._Trunk_Texture && stemOf(maps._Leaf_Texture) !== stemOf(maps._Trunk_Texture)) {
      const leaf = findTexture(pack, maps._Leaf_Texture), trunk = findTexture(pack, maps._Trunk_Texture);
      if (leaf && trunk) return { tree: [leaf, trunk] };
    }
    const stem = findTexture(pack, slot?.albedo || maps._Leaf_Texture || maps._Base_Albedo || maps._Albedo_Map) || findTexture(pack, name) || findTexture(pack, fbxMat.albedo ? path.win32.basename(fbxMat.albedo) : null);
    if (stem) return { tex: stem, emission: findEmission(pack, slot, stem) };
    // (a map pack's models are painted with the textures of the packs the map is built from)
    for (const other of p.fallback || []) {
      const known = p.fallbackAlias?.[stemOf(fbxMat.albedo || '')] || p.fallbackAlias?.[key];
      const theirs = (known && loadPack(other).textures.has(known) ? known : null) || findTexture(other, slot?.albedo) || findTexture(other, fbxMat.albedo ? path.win32.basename(fbxMat.albedo) : null) || findTexture(other, name);
      if (theirs) return { tex: theirs, texPack: other, emission: findEmission(other, slot, theirs) };
    }
    // (a slot the pack's shader blends from rock and moss by which way the face looks, with no picture of its own)
    if (/triplanar|moss/.test(key)) return { color: /moss(?!rock)/.test(key) ? [0.1, 0.16, 0.07, 1] : [0.2, 0.21, 0.2, 1], roughness: 0.95 };
    if (!missing.has(pack + key)) { missing.add(pack + key); console.log(`  ${pack}: slot ${name} (${path.win32.basename(fbxMat.albedo || '-')}): no texture, flat colour`); }
    return { color: [...fbxMat.diffuse, 1] };
  }
  function findEmission(pack, slot, stem) {
    const p = loadPack(pack), named = slot?.emission ? stemOf(slot.emission) : null;
    if (named && p.textures.has(named)) return named;
    for (const guess of [stem + '_emissive', stem.replace(/_a$/, '') + '_emissive', stem.replace(/_\d\d(_a)?$/, '') + '_emissive']) if (p.textures.has(guess)) return guess;
    return null;
  }

  function writeGlb(file, name, prims) {
    const buffers = [], views = [], accessors = [], materials = [], images = [], textures = [], primitives = [];
    let offset = 0;
    const view = (arr, target) => { const b = Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength); views.push({ buffer: 0, byteOffset: offset, byteLength: b.length, target }); buffers.push(b); offset += b.length; const pad = (4 - b.length % 4) % 4; if (pad) { buffers.push(Buffer.alloc(pad)); offset += pad; } return views.length - 1; };
    const imageOf = new Map();
    for (const p of prims) {
      const pos = new Float32Array(p.positions), nor = new Float32Array(p.normals), uv = new Float32Array(p.uvs), ix = new Uint32Array(p.indices);
      const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < pos.length; i += 3) for (let c = 0; c < 3; c++) { min[c] = Math.min(min[c], pos[i + c]); max[c] = Math.max(max[c], pos[i + c]); }
      const a0 = accessors.push({ bufferView: view(pos, 34962), componentType: 5126, count: pos.length / 3, type: 'VEC3', min, max }) - 1;
      const a1 = accessors.push({ bufferView: view(nor, 34962), componentType: 5126, count: nor.length / 3, type: 'VEC3' }) - 1;
      const a2 = accessors.push({ bufferView: view(uv, 34962), componentType: 5126, count: uv.length / 2, type: 'VEC2' }) - 1;
      const a3 = accessors.push({ bufferView: view(ix, 34963), componentType: 5125, count: ix.length, type: 'SCALAR' }) - 1;
      const m = p.material, mat = { name: m.name, doubleSided: !!m.twoSided, pbrMetallicRoughness: { baseColorFactor: m.color || [1, 1, 1, 1], metallicFactor: m.metallic ?? 0, roughnessFactor: m.roughness ?? 0.85 } };
      if (m.emissive) mat.emissiveFactor = m.emissive;
      const tex = uri => { if (!imageOf.has(uri)) { images.push({ uri }); textures.push({ source: images.length - 1, sampler: 0 }); imageOf.set(uri, textures.length - 1); } return { index: imageOf.get(uri) }; };
      if (m.uri) mat.pbrMetallicRoughness.baseColorTexture = tex(m.uri);
      if (m.emissiveUri) { mat.emissiveTexture = tex(m.emissiveUri); if (!mat.emissiveFactor) mat.emissiveFactor = [1, 1, 1]; }
      materials.push(mat);
      primitives.push({ attributes: { POSITION: a0, NORMAL: a1, TEXCOORD_0: a2 }, indices: a3, material: materials.length - 1 });
    }
    const g = { asset: { version: '2.0', generator: 'A&GPU owned Synty pack importer' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, name }], buffers: [{ byteLength: offset }], bufferViews: views, accessors, materials, meshes: [{ name, primitives }] };
    if (images.length) { g.images = images; g.textures = textures; g.samplers = [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }]; }
    let json = Buffer.from(JSON.stringify(g)); json = Buffer.concat([json, Buffer.alloc((4 - json.length % 4) % 4, 32)]);
    const bin = Buffer.concat(buffers), head = Buffer.alloc(12), jh = Buffer.alloc(8), bh = Buffer.alloc(8);
    head.writeUInt32LE(0x46546c67); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + json.length + bin.length, 8);
    jh.writeUInt32LE(json.length); jh.writeUInt32LE(0x4e4f534a, 4); bh.writeUInt32LE(bin.length); bh.writeUInt32LE(0x004e4942, 4);
    fs.writeFileSync(file, Buffer.concat([head, jh, json, bh, bin]));
  }
  // a cut-out texture's opaque pixels at 128 x 128: a tree's triangles are leaf where their middle is opaque in the leaf texture
  const maskCache = new Map();
  function opaqueAt(file, u, v) {
    if (!maskCache.has(file)) maskCache.set(file, execFileSync(ffmpeg, ['-v', 'error', '-i', file, '-vf', 'scale=128:128', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'], { maxBuffer: 1 << 20 }));
    const b = maskCache.get(file), x = Math.min(127, Math.max(0, Math.floor((u - Math.floor(u)) * 128))), y = Math.min(127, Math.max(0, Math.floor((v - Math.floor(v)) * 128)));
    return b[(y * 128 + x) * 4 + 3] > 127;
  }
  const prim = material => ({ material, positions: [], normals: [], uvs: [], indices: [], dedup: new Map(), tris: 0 });
  function pushTri(p, v, i) {
    for (let k = 0; k < 3; k++) {
      const o = i + k * 12, key = v.slice(o, o + 8).map(x => x.toFixed(5)).join(',');
      let ix = p.dedup.get(key);
      if (ix === undefined) { ix = p.positions.length / 3; p.dedup.set(key, ix); p.positions.push(v[o], v[o + 1], v[o + 2]); p.normals.push(v[o + 3], v[o + 4], v[o + 5]); p.uvs.push(v[o + 6], v[o + 7]); }
      p.indices.push(ix);
    }
    p.tris++;
  }

  const catalog = {};
  function convert(key, spec) {
    let [original, options = {}] = Array.isArray(spec) ? spec : [spec, {}];
    const named = /^([a-z]+):(.+)$/i.exec(original);
    if (!named || !packs[named[1]]) throw new Error(`${key}: name the pack, as apoc:${original}`);
    const pack = named[1]; original = named[2];
    const pk = loadPack(pack), fbx = pk.models.get(original.toLowerCase());
    if (!fbx) throw new Error(`${key}: no FBX named ${original} in ${pack}`);
    const cacheFile = path.join(cache, key + '.json'), fingerprint = sha(fs.readFileSync(fbx));
    let data = null;
    if (fs.existsSync(cacheFile)) { const saved = JSON.parse(fs.readFileSync(cacheFile)); if (saved.fingerprint === fingerprint) data = saved.data; }
    if (!data) { data = JSON.parse(execFileSync(helper, [fbx], { maxBuffer: 512 * 1024 * 1024 })); fs.writeFileSync(cacheFile, JSON.stringify({ fingerprint, data })); }
    const scale = (pk.scale || 1) * (options.scale || 1);
    if (scale !== 1) for (const part of data.parts) for (let i = 0; i < part.vertices.length; i += 12) for (let c = 0; c < 3; c++) part.vertices[i + c] *= scale;
    const groups = new Map();
    const group = (material, cutStem) => {
      const sig = JSON.stringify({ ...material, cut: cutStem || null });
      if (!groups.has(sig)) groups.set(sig, { material, cut: cutStem || null, prim: prim(material) });
      return groups.get(sig).prim;
    };
    let tris = 0;
    // (a model with levels of detail: only its finest)
    const lods = data.parts.some(part => /_LOD0$/i.test(part.node));
    for (const part of data.parts) {
      if (lods && /_LOD[1-9]$/i.test(part.node)) continue;
      if (options.drop && new RegExp(options.drop, 'i').test(part.node)) continue;
      if (options.keep && !new RegExp(options.keep, 'i').test(part.node)) continue;
      const fbxMat = data.materials[part.material] || { name: 'none', albedo: '', diffuse: [0.8, 0.8, 0.8] };
      const listed = pk.slotsOf.get(part.node) || pk.slotsOf.get(part.node.replace(/_LOD\d$/, ''));
      const slot = listed?.[part.localSlot], slotName = slot?.name || fbxMat.name;
      const r = options.slots?.[slotName.toLowerCase()] || options.slots?.['*'] || resolveSlot(pack, slot, fbxMat);
      if (r.drop) continue;
      const v = part.vertices;
      if (r.tree) {
        const [leaf, bark] = r.tree, leafTex = useTexture(leaf, pack), barkTex = useTexture(bark, pack), leafFile = pk.textures.get(leaf);
        const leafMat = { name: slotName + ' needles', uri: leafTex.uri, roughness: 0.9, twoSided: true }, barkMat = { name: slotName + ' trunk', uri: barkTex.uri, roughness: 0.95 };
        // (a triangle whose middle is opaque in the leaf texture is foliage; leafByWind asks for Synty's wind weight too)
        for (let i = 0; i < v.length; i += 36) {
          let u = 0, w = 0, g = 0; for (let k = 0; k < 3; k++) { u += v[i + k * 12 + 6] / 3; w += v[i + k * 12 + 7] / 3; g += v[i + k * 12 + 9] / 3; }
          // (a trunk's triangles are painted from a swatch of the palette: next to no area in the picture. A card of
          // foliage covers a piece of the leaf picture, opaque in its middle or not.)
          const ax = v[i + 18] - v[i + 6], ay = v[i + 19] - v[i + 7], bx = v[i + 30] - v[i + 6], by = v[i + 31] - v[i + 7];
          const spread = Math.abs(ax * by - ay * bx) * 0.5;
          const isLeaf = (!options.leafByWind || g > 0.3) && (spread > 0.0004 || opaqueAt(leafFile, u, w)) && spread > 1e-7;
          pushTri(isLeaf ? group(leafMat, leafTex.key) : group(barkMat, null), v, i);
        }
        tris += v.length / 36;
        continue;
      }
      let material, cut = null;
      if (r.tex) {
        const from = r.texPack || pack;
        const t = useTexture(r.tex, from);
        material = { name: slotName, uri: t.uri, roughness: r.roughness ?? 0.88, metallic: r.metallic ?? 0 };
        const em = r.emission ? useTexture(r.emission, from) : null;
        if (em) { material.emissiveUri = em.uri; material.emissive = options.glow || [1, 1, 1]; }
        if (/glass/i.test(slotName)) { material = { name: slotName, color: [0.16, 0.2, 0.24, 1], roughness: 0.15, metallic: 0.5 }; }
        else if (t.alpha) { material.twoSided = true; cut = t.key; }
      } else {
        material = { name: slotName, color: r.color, roughness: r.roughness ?? 0.88, metallic: r.metallic ?? 0 };
        if (r.emissive) material.emissive = r.emissive;
      }
      const p = group(material, cut);
      for (let i = 0; i < v.length; i += 36) pushTri(p, v, i);
      tris += v.length / 36;
    }
    const opaque = [...groups.values()].filter(g => !g.cut).map(g => g.prim), cuts = new Map();
    for (const g of groups.values()) if (g.cut) { if (!cuts.has(g.cut)) cuts.set(g.cut, []); cuts.get(g.cut).push(g.prim); }
    const parts = [], rel = outRel.replaceAll('\\', '/');
    if (opaque.length) { writeGlb(path.join(out, key + '.glb'), key, opaque); parts.push({ glb: `${rel}/${key}.glb` }); }
    for (const [stem, prims] of cuts) { const f = `${key}__cut_${stem}`; writeGlb(path.join(out, f + '.glb'), f, prims); parts.push({ glb: `${rel}/${f}.glb`, cut: stem }); }
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (const g of groups.values()) for (let i = 0; i < g.prim.positions.length; i += 3) for (let c = 0; c < 3; c++) { min[c] = Math.min(min[c], g.prim.positions[i + c]); max[c] = Math.max(max[c], g.prim.positions[i + c]); }
    catalog[key] = { original, pack, parts, tris, min, max };
    console.log(`${key.padEnd(18)} ${String(tris).padStart(6)} tris  ${max.map((x, i) => (x - min[i]).toFixed(2)).join(' x ')} m  ${parts.length} glb`);
    return catalog[key];
  }
  return { convert, catalog, useTexture, loadPack, texOut, ffmpeg };
}
