// node examples/basedefense/tools/characters.mjs [--source-dir D:/Survival] [--blender <blender.exe>] [--only bodies|clips]
// The people of Base Defense: Synty's Sidekick Apocalypse Zombies and Survivors (read in place from their Unity
// packages), on one rig, with the clips they are seen in. Written into models/people (committed):
//   people.glb    the rig and every body under its own node (a scene mesh picks one with "node"), each with a far
//                 body of a fraction of its triangles (<name>_far)
//   clips.glb     the rig and every clip (people-clips.mjs: Goblin Locomotion for the dead, Base Locomotion and poses
//                 built here for the living), on a mesh of one triangle: the scene loads the clips once
//   textures/     a swatch map per body
//   people.json   what the scene and the game need to know: bodies, clips, how a weapon lies in a hand
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { makeConverter } from './synty-convert.mjs';
import { v3, q, m4, GlbWriter, readGlb, readAccessor, pngDecode, pngEncode } from '../../island-gs/tools/ragdoll-lib.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '..');
const option = (name, otherwise) => { const i = process.argv.indexOf(name); return i < 0 ? otherwise : process.argv[i + 1]; };
const source = path.resolve(option('--source-dir', process.env.SURVIVAL_SOURCE_DIR || 'D:/Survival'));
const BLENDER = option('--blender', process.env.BLENDER || 'C:/Program Files/Blender Foundation/Blender 5.2/blender.exe');
const OUT = path.join(root, 'models/people'), CACHE = path.join(OUT, '.cache');
const SWATCH = 256, RATE = 30;
const LOOSE = /_dyn_/;

export const BODIES = [
  ...[1, 2, 3, 4, 5].map(n => ({ name: `zombie_${n}`, pack: 'Zombies', set: 'ApocalypseZombies', prefab: `ApocalypseZombie_0${n}` })),
  ...[1, 2, 3, 4, 5].map(n => ({ name: `survivor_${n}`, pack: 'Survivors', set: 'ApocalypseSurvivors', prefab: `ApocalypseSurvivor_0${n}` })),
];
export const FAR_TRIANGLES = 2600;

// ---- a Unity package: a gzipped tar of <guid>/pathname + <guid>/asset
function readPackage(file) {
  const tar = zlib.gunzipSync(fs.readFileSync(file), { maxOutputLength: 2 ** 31 - 1 });
  const members = new Map();
  for (let at = 0; at + 512 <= tar.length;) {
    const name = tar.toString('utf8', at, at + 100).replace(/\0.*$/, '');
    if (!name) break;
    const size = parseInt(tar.toString('ascii', at + 124, at + 136).replace(/\0.*$/, '').trim() || '0', 8);
    if (tar[at + 156] === 0x30 || tar[at + 156] === 0) members.set(name.replace(/^\.\//, ''), tar.subarray(at + 512, at + 512 + size));
    at += 512 + Math.ceil(size / 512) * 512;
  }
  const assets = new Map();
  for (const [name, data] of members) if (name.endsWith('/pathname')) { const asset = members.get(name.replace(/pathname$/, 'asset')); if (asset) assets.set(data.toString('utf8').split('\n')[0].trim(), asset); }
  return assets;
}
function packageOf(pack) {
  const found = fs.readdirSync(source).filter(f => f.startsWith(`SIDEKICK_Apocalypse_${pack}_Unity`) && f.endsWith('.unitypackage')).sort();
  if (!found.length) throw new Error(`Owned pack missing: SIDEKICK_Apocalypse_${pack}_Unity_*.unitypackage in ${source}`);
  return path.join(source, found[found.length - 1]);
}

// ---- Unity YAML, as far as a mesh and a prefab need it
const num = (text, key) => { const m = new RegExp(`${key}: (-?[0-9.eE+-]+)`).exec(text); return m ? +m[1] : 0; };
const vec = text => { const m = /\{x: ([^,]+),\s*y: ([^,]+),\s*z: ([^,}]+)(?:,\s*w: ([^}]+))?\}/.exec(text); return m[4] === undefined ? [+m[1], +m[2], +m[3]] : [+m[1], +m[2], +m[3], +m[4]]; };
function section(lines, key, from = 0) {
  let a = -1;
  for (let i = from; i < lines.length; i++) if (lines[i].startsWith(key)) { a = i; break; }
  if (a < 0) throw new Error('no ' + key.trim());
  const indent = key.length - key.trimStart().length;
  let b = a + 1;
  while (b < lines.length && (lines[b].length - lines[b].trimStart().length > indent || lines[b].startsWith(' '.repeat(indent) + '- '))) b++;
  return { a, b };
}
function readMesh(text) {
  const lines = text.split(/\r?\n/);
  const data = section(lines, '  m_VertexData:');
  const count = num(lines.slice(data.a, data.a + 4).join('\n'), 'm_VertexCount');
  const channels = [];
  for (let i = data.a; i < data.b; i++) if (/^\s*- stream: \d+$/.test(lines[i])) channels.push({ stream: +lines[i].split(': ')[1], offset: +lines[i + 1].split(': ')[1], format: +lines[i + 2].split(': ')[1], dimension: +lines[i + 3].split(': ')[1] });
  const raw = Buffer.from(lines.slice(data.a, data.b).find(l => l.trim().startsWith('_typelessdata:')).split(': ')[1].trim(), 'hex');
  const bytesOf = c => { if (c.format !== 0 && c.format !== 10 && c.format !== 11) throw new Error('vertex format ' + c.format); return 4 * c.dimension; };
  const strides = [], starts = [];
  for (const c of channels) if (c.dimension) strides[c.stream] = Math.max(strides[c.stream] || 0, c.offset + bytesOf(c));
  for (let s = 0, at = 0; s < strides.length; s++) { starts[s] = at; at += (strides[s] || 0) * count; at = Math.ceil(at / 16) * 16; }
  const channel = (k, int) => {
    const c = channels[k];
    if (!c || !c.dimension) return null;
    const out = int ? new Uint32Array(count * c.dimension) : new Float32Array(count * c.dimension);
    for (let v = 0; v < count; v++) for (let d = 0; d < c.dimension; d++) { const o = starts[c.stream] + v * strides[c.stream] + c.offset + d * 4; out[v * c.dimension + d] = int ? raw.readUInt32LE(o) : raw.readFloatLE(o); }
    return { array: out, dimension: c.dimension };
  };
  const format = num(text, 'm_IndexFormat');
  const ib = Buffer.from(lines.find(l => l.startsWith('  m_IndexBuffer:')).split(': ')[1].trim(), 'hex');
  const indices = new Uint32Array(ib.length / (format ? 4 : 2));
  for (let i = 0; i < indices.length; i++) indices[i] = format ? ib.readUInt32LE(i * 4) : ib.readUInt16LE(i * 2);
  const bind = section(lines, '  m_BindPose:'), poses = [];
  for (let i = bind.a + 1; i < bind.b; i += 16) {
    const m = new Array(16);
    for (let k = 0; k < 16; k++) { const mm = /e(\d)(\d): (\S+)/.exec(lines[i + k]); m[+mm[2] * 4 + +mm[1]] = +mm[3]; }
    poses.push(m);
  }
  return { count, position: channel(0).array, normal: channel(1).array, uv: channel(4).array, weights: channel(12).array, joints: channel(13, true).array, indices, poses };
}
function readPrefab(text) {
  const objects = new Map(), transforms = new Map();
  let bones = null;
  for (const doc of text.split(/^--- /m).slice(1)) {
    const head = /^!u!(\d+) &(-?\d+)/.exec(doc);
    if (!head) continue;
    const id = head[2];
    if (head[1] === '1') objects.set(id, /m_Name: (.*)/.exec(doc)[1].trim());
    else if (head[1] === '4') transforms.set(id, { object: /m_GameObject: \{fileID: (-?\d+)\}/.exec(doc)[1], father: /m_Father: \{fileID: (-?\d+)\}/.exec(doc)[1],
      local: m4.trs(vec(/m_LocalPosition: (\{[^}]*\})/.exec(doc)[1]), vec(/m_LocalRotation: (\{[^}]*\})/.exec(doc)[1]), vec(/m_LocalScale: (\{[^}]*\})/.exec(doc)[1])) });
    else if (head[1] === '137') bones = [.../m_Bones:\s*\n((?:\s*- \{fileID: -?\d+\}\s*\n)+)/.exec(doc)[1].matchAll(/fileID: (-?\d+)/g)].map(m => m[1]);
  }
  if (!bones) throw new Error('the prefab has no skinned renderer');
  for (const t of transforms.values()) t.name = objects.get(t.object);
  return { transforms, bones };
}

// ---- one body out of its package, in metres, Y up, facing +Z, its left hand at +X (Unity's x negated)
const mirror = m => { const o = m.slice(); for (const k of [1, 2, 3, 4, 8, 12]) o[k] = -o[k]; return o; };
function convert(assets, body) {
  const dir = `Assets/Synty/SidekickCharacters/Characters/${body.set}/${body.prefab}`;
  const mesh = readMesh(assets.get(`${dir}/Meshes/${body.prefab}.asset`).toString('utf8'));
  const prefab = readPrefab(assets.get(`${dir}/${body.prefab}.prefab`).toString('utf8'));
  const jointOf = new Map(), joints = [];
  prefab.bones.forEach((id, k) => {
    if (!LOOSE.test(prefab.transforms.get(id).name) && !jointOf.has(id)) { jointOf.set(id, joints.length); joints.push({ id, name: prefab.transforms.get(id).name, world: mirror(m4.invert(mesh.poses[k])) }); }
  });
  const slot = prefab.bones.map(id => {
    while (LOOSE.test(prefab.transforms.get(id).name)) id = prefab.transforms.get(id).father;
    if (!jointOf.has(id)) { jointOf.set(id, joints.length); joints.push({ id, name: prefab.transforms.get(id).name, world: null }); }
    return jointOf.get(id);
  });
  const under = id => { for (let p = id; prefab.transforms.has(p); p = prefab.transforms.get(p).father) if (prefab.transforms.get(p).name === 'root') return true; return false; };
  for (const [id, t] of prefab.transforms) if (!jointOf.has(id) && under(id) && !LOOSE.test(t.name)) { jointOf.set(id, joints.length); joints.push({ id, name: t.name, world: null }); }
  for (const jt of joints) { const father = prefab.transforms.get(jt.id).father; jt.parent = jointOf.has(father) ? jointOf.get(father) : -1; }
  const stand = jt => { if (jt.world) return jt.world; const local = mirror(prefab.transforms.get(jt.id).local); return jt.world = jt.parent < 0 ? local : m4.mul(stand(joints[jt.parent]), local); };
  joints.forEach(stand);
  const depth = jt => { let d = 0; for (let p = jt.parent; p >= 0; p = joints[p].parent) d++; return d; };
  const order = joints.map((jt, j) => j).sort((a, b) => depth(joints[a]) - depth(joints[b]) || (joints[a].name < joints[b].name ? -1 : 1));
  const place = new Array(joints.length); order.forEach((j, k) => { place[j] = k; });

  const n = mesh.count;
  const position = new Float32Array(n * 3), normal = new Float32Array(n * 3), uv = new Float32Array(n * 2), weights = new Float32Array(n * 4), index = new Uint16Array(n * 4);
  for (let v = 0; v < n; v++) {
    position.set([-mesh.position[v * 3], mesh.position[v * 3 + 1], mesh.position[v * 3 + 2]], v * 3);
    normal.set([-mesh.normal[v * 3], mesh.normal[v * 3 + 1], mesh.normal[v * 3 + 2]], v * 3);
    uv.set([mesh.uv[v * 2], 1 - mesh.uv[v * 2 + 1]], v * 2);
    let sum = 0;
    for (let c = 0; c < 4; c++) sum += mesh.weights[v * 4 + c];
    for (let c = 0; c < 4; c++) { const w = mesh.weights[v * 4 + c] / (sum || 1); weights[v * 4 + c] = w; index[v * 4 + c] = w > 0 ? place[slot[mesh.joints[v * 4 + c]]] : 0; }
  }
  const indices = new Uint32Array(mesh.indices.length);
  for (let i = 0; i < indices.length; i += 3) { indices[i] = mesh.indices[i]; indices[i + 1] = mesh.indices[i + 2]; indices[i + 2] = mesh.indices[i + 1]; }
  const rig = order.map(j => ({ name: joints[j].name, parent: joints[j].parent < 0 ? -1 : place[joints[j].parent], world: joints[j].world }));
  const map = pngDecode(assets.get(`${dir}/Textures/T_${body.prefab}ColorMap.png`));
  return { rig, position, normal, uv, weights, index, indices, map };
}
function cached(body, assetsOf) {
  const file = path.join(CACHE, body.name + '.json'), bin = path.join(CACHE, body.name + '.bin');
  if (!fs.existsSync(file)) {
    const c = convert(assetsOf(body.pack), body);
    const parts = ['position', 'normal', 'uv', 'weights', 'index', 'indices'].map(k => ({ k, type: c[k].constructor.name, bytes: Buffer.from(c[k].buffer, c[k].byteOffset, c[k].byteLength) }));
    fs.mkdirSync(CACHE, { recursive: true });
    fs.writeFileSync(bin, Buffer.concat([...parts.map(p => p.bytes), Buffer.from(c.map.rgba)]));
    fs.writeFileSync(file, JSON.stringify({ rig: c.rig, parts: parts.map(p => ({ k: p.k, type: p.type, bytes: p.bytes.length })), map: { w: c.map.w, h: c.map.h } }));
    console.log(`${body.name}: ${c.position.length / 3} vertices, ${c.indices.length / 3} triangles, ${c.rig.length} joints, swatches ${c.map.w}x${c.map.h}`);
  }
  const J = JSON.parse(fs.readFileSync(file, 'utf8')), raw = fs.readFileSync(bin), out = { rig: J.rig };
  let at = 0;
  for (const p of J.parts) { const copy = new Uint8Array(raw.subarray(at, at + p.bytes)); out[p.k] = new globalThis[p.type](copy.buffer); at += p.bytes; }
  out.map = { w: J.map.w, h: J.map.h, rgba: Buffer.from(raw.subarray(at)) };
  return out;
}

// ---- a far body: the vertices of each small cube of space that share a swatch become one
function far(body, wanted) {
  const n = body.position.length / 3, tris = body.indices.length / 3;
  let best = null;
  for (let cell = 0.012; cell < 0.2; cell *= 1.12) {
    const of = new Map(), to = new Int32Array(n), members = [];
    for (let v = 0; v < n; v++) {
      const key = `${Math.floor(body.position[v * 3] / cell)},${Math.floor(body.position[v * 3 + 1] / cell)},${Math.floor(body.position[v * 3 + 2] / cell)},${Math.floor(body.uv[v * 2] * 64)},${Math.floor(body.uv[v * 2 + 1] * 64)}`;
      let c = of.get(key);
      if (c === undefined) { c = members.length; of.set(key, c); members.push([]); }
      members[c].push(v); to[v] = c;
    }
    const seen = new Set(), kept = [];
    for (let t = 0; t < tris; t++) {
      const a = to[body.indices[t * 3]], b = to[body.indices[t * 3 + 1]], c = to[body.indices[t * 3 + 2]];
      if (a === b || b === c || a === c) continue;
      const key = [a, b, c].sort((x, y) => x - y).join(',');
      if (seen.has(key)) continue;
      seen.add(key); kept.push(a, b, c);
    }
    best = { members, kept };
    if (kept.length / 3 <= wanted) break;
  }
  const used = new Map(), m = best.members;
  const position = [], normal = [], uv = [], weights = [], index = [], indices = [];
  for (const c of best.kept) {
    if (!used.has(c)) {
      used.set(c, position.length / 3);
      const p = [0, 0, 0], nn = [0, 0, 0], w = new Map();
      for (const v of m[c]) {
        for (let k = 0; k < 3; k++) { p[k] += body.position[v * 3 + k]; nn[k] += body.normal[v * 3 + k]; }
        for (let k = 0; k < 4; k++) if (body.weights[v * 4 + k] > 0) w.set(body.index[v * 4 + k], (w.get(body.index[v * 4 + k]) || 0) + body.weights[v * 4 + k]);
      }
      const top = [...w].sort((a, b) => b[1] - a[1]).slice(0, 4), sum = top.reduce((s, e) => s + e[1], 0) || 1, first = m[c][0];
      position.push(...p.map(x => x / m[c].length)); normal.push(...v3.norm(nn)); uv.push(body.uv[first * 2], body.uv[first * 2 + 1]);
      for (let k = 0; k < 4; k++) { index.push(top[k] ? top[k][0] : 0); weights.push(top[k] ? top[k][1] / sum : 0); }
    }
    indices.push(used.get(c));
  }
  return { position: new Float32Array(position), normal: new Float32Array(normal), uv: new Float32Array(uv), weights: new Float32Array(weights), index: new Uint16Array(index), indices: new Uint32Array(indices) };
}

// ---- the rig all of them stand on: the first body's, the others' joints by name
function rigOf(first) {
  const joints = first.rig.map((jt, j) => ({ j, src: jt.name, name: rename(jt.name), parent: jt.parent, pos: [jt.world[12], jt.world[13], jt.world[14]], rot: q.fromMat(jt.world) }));
  for (const jt of joints) {
    if (jt.parent < 0) { jt.localT = jt.pos; jt.localR = jt.rot; continue; }
    const P = joints[jt.parent];
    jt.localT = q.rotate(q.conj(P.rot), v3.sub(jt.pos, P.pos));
    jt.localR = q.norm(q.mul(q.conj(P.rot), jt.rot));
  }
  return { joints, byName: new Map(joints.map(jt => [jt.name, jt])), bySrc: new Map(joints.map(jt => [jt.src, jt])), order: joints.map(jt => jt.j) };
}
const SK_RENAME = { spine_01: 'spine_0', spine_02: 'spine_1', spine_03: 'spine_2', neck_01: 'neck_0', upperarm: 'arm_upper', lowerarm: 'arm_lower', thigh: 'leg_upper', calf: 'leg_lower', foot: 'ankle' };
function rename(name) {
  const m = /^(.*?)(_[lr])?$/.exec(name), side = m[2] ? m[2].toUpperCase() : '';
  const finger = /^(thumb|index|middle|ring|pinky)_0(\d)$/.exec(m[1]), twist = /^(upperarm|lowerarm|thigh|calf)_twist_01$/.exec(m[1]);
  if (finger) return `finger_${finger[1]}_${finger[2] - 1}${side}`;
  if (twist) return `${SK_RENAME[twist[1]]}${side}_twist0`;
  return (SK_RENAME[m[1]] ?? m[1]) + side;
}

// ---- clips
// [name, where from, the clip there, loops]. GBL: Goblin Locomotion (D:/Survival), on the Sidekick skeleton itself.
// BL / IDL: Synty's Base Locomotion and Idles, the masculine take. MIXAMO: retargeted by the synty project's tool.
const SOURCES = [
  ['z_walk', 'GBL', 'Walk_F', true], ['z_run', 'GBL', 'Run_F', true], ['z_sprint', 'GBL', 'Sprint_F', true], ['z_idle', 'GBL', 'Idle_Standing', true],
  ['z_attack', 'GBL', 'Idle_Fidget_Swipe', true, [0.17, 1.47]], ['z_menace', 'GBL', 'Idle_Fidget_Menacing', true], ['z_hit', 'MIXAMO', 'Reaction', false], ['z_die', 'MIXAMO', 'Dying', false, [0.4, 3]],
  ['s_idle', 'IDL', 'Base', true], ['s_walk', 'BL', 'Run_F', true], ['s_crouch', 'BL', 'Idle_Crouching', true],
];
// the swipe lands this far into z_attack (seconds), and the living run at this pace (Synty's own figure for Run_F)
const STRIKE = 0.75 - 0.17, RUN_PACE = 2.36;
const PACED = { z_walk: 'Walk_F_RM', z_run: 'Run_F_RM', z_sprint: 'Sprint_F_RM' };
const TAR = path.join(process.env.SystemRoot || 'C:/Windows', 'System32', 'tar.exe');
const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]);

function sourceGlbs({ source, cache, blender, animDir }) {
  fs.mkdirSync(cache, { recursive: true });
  const goblin = path.join(source, 'ANIMATION_Goblin_Locomotion_SourceFiles_v2', 'SourceFiles', 'Animations', 'Sidekick', 'Neutral');
  const borrowed = path.join(root, '../synty/models/synty-chr/.src/clips');
  const wanted = [...SOURCES.filter(s => s[1] !== 'MIXAMO').map(s => [s[1], s[2]]), ...Object.values(PACED).map(n => ['GBL', n])], files = new Map(), fbx = [];
  let listing = null;
  for (const [pack, name] of wanted) {
    const base = pack === 'GBL' ? `A_MOD_GBL_${name}_Neut` : `A_MOD_${pack}_${name}_Masc`, file = path.join(cache, base + '.glb');
    files.set(pack + ':' + name, file);
    if (fs.existsSync(file)) continue;
    if (pack !== 'GBL' && fs.existsSync(path.join(borrowed, base + '.glb'))) { fs.copyFileSync(path.join(borrowed, base + '.glb'), file); continue; }
    if (pack === 'GBL') {
      listing ??= walk(goblin);
      const found = listing.find(f => path.basename(f) === base + '.fbx');
      if (!found) throw new Error(`${base}.fbx is not under ${goblin}`);
      fbx.push(found);
    } else {
      const packName = pack === 'IDL' ? 'ANIMATION_Idles' : 'ANIMATION_Base_Locomotion';
      const zip = fs.readdirSync(animDir).filter(f => f.toLowerCase().startsWith(packName.toLowerCase() + '_sourcefiles') && f.toLowerCase().endsWith('.zip')).sort().pop();
      if (!zip) throw new Error(`Owned pack missing: ${packName}_SourceFiles_*.zip in ${animDir}`);
      const member = execFileSync(TAR, ['-tf', path.join(animDir, zip)], { maxBuffer: 64 << 20 }).toString().split(/\r?\n/).find(m => m.includes('/Sidekick/') && m.endsWith('/' + base + '.fbx'));
      if (!member) throw new Error(`${base}.fbx is not in ${zip}`);
      execFileSync(TAR, ['-xf', path.join(animDir, zip), '-C', cache, member]);
      fbx.push(path.join(cache, member));
    }
  }
  if (fbx.length) console.log(`blender: ${fbx.length} clips`);
  for (let i = 0; i < fbx.length; i += 12) execFileSync(blender, ['-b', '--python', path.join(root, '../synty/tools/blender-clip.py'), '--', cache, ...fbx.slice(i, i + 12)], { stdio: 'ignore' });
  fs.rmSync(path.join(cache, 'SourceFiles'), { recursive: true, force: true });
  for (const f of files.values()) if (!fs.existsSync(f)) throw new Error('Blender did not write ' + f);
  return files;
}

function track(tr, t, n) {
  const { times, values } = tr, k = times.length;
  if (k === 1 || t <= times[0]) return Array.from(values.subarray(0, n));
  if (t >= times[k - 1]) return Array.from(values.subarray((k - 1) * n, k * n));
  let lo = 0, hi = k - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (times[mid] <= t) lo = mid; else hi = mid; }
  const a = values.subarray(lo * n, lo * n + n), b = values.subarray(hi * n, hi * n + n), w = (t - times[lo]) / (times[hi] - times[lo]);
  if (n === 4) { const flip = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0 ? -1 : 1; return q.norm([0, 1, 2, 3].map(c => a[c] + (flip * b[c] - a[c]) * w)); }
  return [0, 1, 2].map(c => a[c] + (b[c] - a[c]) * w);
}
// a pose: every joint's rotation in its parent, and where the pelvis is in its
function restPose(rig) { return { local: rig.joints.map(jt => jt.localR), pelvis: rig.byName.get('pelvis').localT }; }
function forward(rig, pose) {
  const r = [], p = [], pelvis = rig.byName.get('pelvis');
  for (const jt of rig.joints) {
    const lt = jt === pelvis ? pose.pelvis : jt.localT;
    if (jt.parent < 0) { r[jt.j] = pose.local[jt.j]; p[jt.j] = lt; }
    else { r[jt.j] = q.norm(q.mul(r[jt.parent], pose.local[jt.j])); p[jt.j] = v3.add(p[jt.parent], q.rotate(r[jt.parent], lt)); }
  }
  return { r, p };
}
/** A clip file on the rig: { dur, at(t) -> pose, travel (how far its root goes, metres) }. */
function onRig(rig, file) {
  const glb = readGlb(file), J = glb.json, anim = J.animations[0], tracks = new Map();
  let dur = 0;
  for (const ch of anim.channels) {
    if (ch.target.path !== 'translation' && ch.target.path !== 'rotation') continue;
    const s = anim.samplers[ch.sampler], times = readAccessor(glb, s.input).array, values = readAccessor(glb, s.output).array;
    dur = Math.max(dur, times[times.length - 1]);
    (tracks.get(ch.target.node) ?? tracks.set(ch.target.node, {}).get(ch.target.node))[ch.target.path] = { times, values };
  }
  const parent = new Map();
  J.nodes.forEach((n, i) => { for (const c of n.children || []) parent.set(c, i); });
  const byName = new Map(J.nodes.map((n, i) => [n.name, i])), has = rig.joints.map(jt => byName.has(jt.src)), pelvis = rig.byName.get('pelvis');
  const worldAt = t => {
    const W = new Array(J.nodes.length);
    const at = i => {
      if (W[i]) return W[i];
      const n = J.nodes[i], tr = tracks.get(i);
      const local = m4.trs(tr?.translation ? track(tr.translation, t, 3) : n.translation || [0, 0, 0], tr?.rotation ? track(tr.rotation, t, 4) : n.rotation || [0, 0, 0, 1], n.scale || [1, 1, 1]);
      return W[i] = parent.has(i) ? m4.mul(at(parent.get(i)), local) : local;
    };
    return at;
  };
  const at = t => {
    const w = worldAt(Math.min(Math.max(t, 0), dur)), wr = [], wp = [], local = [];
    let hips = pelvis.localT;
    for (const jt of rig.joints) {
      const j = jt.j, par = jt.parent;
      if (has[j]) { const W = w(byName.get(jt.src)); wr[j] = q.fromMat(W); wp[j] = [W[12], W[13], W[14]]; }
      else { wr[j] = par < 0 ? jt.rot : q.norm(q.mul(wr[par], jt.localR)); wp[j] = par < 0 ? jt.pos : v3.add(wp[par], q.rotate(wr[par], jt.localT)); }
      local[j] = par < 0 ? wr[j] : q.norm(q.mul(q.conj(wr[par]), wr[j]));
      if (jt === pelvis && par >= 0) hips = q.rotate(q.conj(wr[par]), v3.sub(wp[j], wp[par]));
    }
    return { local, pelvis: hips };
  };
  const rootNode = byName.get('root');
  const place = t => { const W = worldAt(t)(rootNode); return [W[12], W[13], W[14]]; };
  return { dur, at, travel: rootNode === undefined ? 0 : v3.len(v3.sub(place(dur), place(0))) };
}

const axisAngle = (axis, angle) => { const s = Math.sin(angle / 2), a = v3.norm(axis); return [a[0] * s, a[1] * s, a[2] * s, Math.cos(angle / 2)]; };
function between(a, b) {
  const d = v3.dot(a, b);
  if (d < -0.999999) { let ax = v3.cross([1, 0, 0], a); if (v3.len(ax) < 1e-6) ax = v3.cross([0, 1, 0], a); ax = v3.norm(ax); return [ax[0], ax[1], ax[2], 0]; }
  const c = v3.cross(a, b);
  return q.norm([c[0], c[1], c[2], 1 + d]);
}
const frame = (f, n) => { const x = v3.norm(f), y = v3.norm(v3.sub(n, v3.scale(x, v3.dot(n, x)))); return q.fromBasis(x, y, v3.cross(x, y)); };
const nlerp = (a, b, t) => { const s = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0 ? -1 : 1; return q.norm([0, 1, 2, 3].map(c => a[c] + (s * b[c] - a[c]) * t)); };
const UP = [0, 1, 0], LEFT = [1, 0, 0], AHEAD = [0, 0, 1];
const pitched = (v, down) => q.rotate(axisAngle(LEFT, down), v);

/**
 * The hands on a weapon. The weapon's grip is at `grip`, it points along `aim` with `up` over it; the right hand's
 * palm (the rig's prop joint) is on the grip, the left hand where `support` says (ahead of the grip along the weapon,
 * above it, to its left), or left alone. The arms reach by two-bone IK, the fingers close.
 */
function hold(rig, pose, { lean = 0, grip, aim, up, support, wrap, loose }) {
  const J = n => rig.byName.get(n), out = { local: pose.local.slice(), pelvis: pose.pelvis };
  const turn = (name, by) => { const w = forward(rig, out), jt = J(name); out.local[jt.j] = q.norm(q.mul(q.conj(w.r[jt.parent]), q.mul(by, w.r[jt.j]))); };
  if (lean) { turn('spine_1', axisAngle(LEFT, lean * 0.3)); turn('spine_2', axisAngle(LEFT, lean * 0.3)); turn('neck_0', axisAngle(LEFT, lean * 0.3)); }
  let w = forward(rig, out);
  const shoulder = w.p[J('arm_upper_R').j], chest = v3.scale(v3.add(shoulder, w.p[J('arm_upper_L').j]), 0.5);
  const left = v3.cross(up, aim), at = loose ? shoulder : v3.add(grip.from === 'chest' ? chest : shoulder, v3.add(v3.scale(left, grip?.left ?? 0), v3.add(v3.scale(aim, grip?.ahead ?? 0), v3.scale(up, grip?.up ?? 0))));
  const arm = (side, palmAt, fingers, palm, pole) => {
    const upper = J('arm_upper_' + side), lower = J('arm_lower_' + side), hand = J('hand_' + side), prop = J('prop_' + side), twist = J('arm_lower_' + side + '_twist0');
    const rest = frame(v3.sub(J('finger_middle_0_' + side).pos, hand.pos), [0, -1, 0]);
    const handR = q.norm(q.mul(q.mul(frame(fingers, palm), q.conj(rest)), hand.rot));
    const wrist = v3.sub(palmAt, q.rotate(handR, prop.localT));
    const S = w.p[upper.j], l1 = v3.len(lower.localT), l2 = v3.len(hand.localT);
    let to = v3.sub(wrist, S), d = Math.min(Math.max(v3.len(to), Math.abs(l1 - l2) + 1e-3), l1 + l2 - 1e-3);
    const axis = v3.norm(to), along = (l1 * l1 - l2 * l2 + d * d) / (2 * d), side2 = Math.sqrt(Math.max(l1 * l1 - along * along, 0));
    const bend = v3.norm(v3.sub(pole, v3.scale(axis, v3.dot(pole, axis))));
    const elbow = v3.add(S, v3.add(v3.scale(axis, along), v3.scale(bend, side2))), end = v3.add(S, v3.scale(axis, d));
    const upperR = q.norm(q.mul(between(q.rotate(w.r[upper.j], v3.norm(lower.localT)), v3.norm(v3.sub(elbow, S))), w.r[upper.j]));
    const lowerWas = q.norm(q.mul(upperR, out.local[lower.j]));
    const lowerR = q.norm(q.mul(between(q.rotate(lowerWas, v3.norm(hand.localT)), v3.norm(v3.sub(end, elbow))), lowerWas));
    out.local[upper.j] = q.norm(q.mul(q.conj(w.r[upper.parent]), upperR));
    out.local[lower.j] = q.norm(q.mul(q.conj(upperR), lowerR));
    out.local[hand.j] = q.norm(q.mul(q.conj(lowerR), handR));
    const along2 = v3.norm(hand.localT), h = out.local[hand.j], dot = h[0] * along2[0] + h[1] * along2[1] + h[2] * along2[2];
    out.local[twist.j] = q.mul(nlerp([0, 0, 0, 1], q.norm([along2[0] * dot, along2[1] * dot, along2[2] * dot, h[3]]), 0.5), twist.localR);
    return handR;
  };
  const close = (side, by) => {
    for (const finger of ['index', 'middle', 'ring', 'pinky', 'thumb']) for (let k = 0; k < 3; k++) {
      const jt = J(`finger_${finger}_${k}_${side}`), next = J(`finger_${finger}_${Math.min(k + 1, 2)}_${side}`), from = k < 2 ? jt : J(`finger_${finger}_1_${side}`);
      const along = v3.norm(v3.sub(next.pos, from.pos)), about = q.rotate(q.conj(jt.rot), v3.norm(v3.cross(along, [0, -1, 0])));
      out.local[jt.j] = q.norm(q.mul(jt.localR, axisAngle(about, by * (finger === 'thumb' ? 0.35 : [0.95, 1.25, 0.8][k]))));
    }
  };
  let rightR = null;
  if (!loose) {
    rightR = arm('R', at, v3.norm(v3.add(v3.scale(aim, 0.94), v3.scale(up, 0.34))), left, v3.add(v3.scale(UP, -1), v3.add(v3.scale(LEFT, -0.55), v3.scale(AHEAD, -0.2))));
    if (support) {
      const palmAt = v3.add(at, v3.add(v3.scale(aim, support.ahead), v3.add(v3.scale(up, support.up), v3.scale(left, support.left || 0))));
      if (wrap) arm('L', palmAt, v3.norm(v3.add(v3.scale(aim, 0.9), v3.scale(up, 0.3))), v3.scale(left, -1), v3.add(v3.scale(UP, -1), v3.scale(LEFT, 0.5)));
      else arm('L', palmAt, v3.norm(v3.add(v3.scale(left, -0.75), v3.scale(aim, 0.6))), up, v3.add(v3.scale(UP, -1), v3.scale(LEFT, 0.45)));
      close('L', wrap ? 0.9 : 0.75);
    }
  }
  close('R', 1);
  w = forward(rig, out);
  const handR = rightR || w.r[J('hand_R').j];
  return { pose: out, grip: { at: J('prop_R').localT, aim: q.rotate(q.conj(handR), aim), up: q.rotate(q.conj(handR), up) } };
}

// what the living hold: where the grip is, and the same thing lowered when nothing is aimed at
const HOLDS = {
  rifle: { aimed: { grip: { from: 'shoulder', left: 0.1, ahead: 0.27, up: -0.09 }, support: { ahead: 0.3, up: 0.02 } }, ready: { grip: { from: 'shoulder', left: 0.16, ahead: 0.2, up: -0.3 }, support: { ahead: 0.28, up: 0.02 }, down: 0.75, across: 0.5 }, kick: 0.028, rise: 0.05, beat: 0.2 },
  pistol: { aimed: { grip: { from: 'chest', left: 0, ahead: 0.44, up: 0.06 }, support: { ahead: 0.012, up: -0.03, left: 0.02 }, wrap: true }, ready: { grip: { from: 'chest', left: 0, ahead: 0.24, up: -0.28 }, support: { ahead: 0.012, up: -0.03, left: 0.02 }, wrap: true, down: 0.9, across: 0 }, kick: 0.04, rise: 0.2, beat: 0.5 },
  tube: { aimed: { grip: { from: 'shoulder', left: 0.06, ahead: 0.24, up: -0.04 }, support: { ahead: 0.24, up: 0 } }, ready: { grip: { from: 'shoulder', left: 0.16, ahead: 0.18, up: -0.3 }, support: { ahead: 0.24, up: 0 }, down: 0.7, across: 0.45 }, kick: 0.08, rise: 0.1, beat: 1.4 },
};
export const PITCHES = [0, 0.38, 0.76];
// what each kind of survivor (Squad.Kind 1..5) carries: the model, which way it points and what is up in its own
// space, the point of it that lies in the palm, and where a shot leaves it
const ARMS = [
  { kind: 1, hold: 'pistol', key: 'wep_pistol', model: 'apoc:SM_Wep_Pistol_01', ahead: [1, 0, 0], up: [0, 1, 0], palm: [0, -0.035, 0], muzzle: [0.21, 0.045, 0] },
  { kind: 2, hold: 'rifle', key: 'wep_rifle', model: 'mil:SM_Wep_Preset_A_Rifle_01', ahead: [0, 0, 1], up: [0, 1, 0], palm: [0, -0.04, 0], muzzle: [0, 0.06, 0.72] },
  { kind: 3, hold: 'rifle', key: 'wep_launcher', model: 'mil:SM_Wep_Preset_A_Rifle_02', ahead: [0, 0, 1], up: [0, 1, 0], palm: [0, -0.04, 0], muzzle: [0, -0.02, 0.6] },
  { kind: 4, hold: 'tube', key: 'wep_rpg', model: 'mil:SM_Wep_RPG_01', ahead: [0, 0, 1], up: [0, 1, 0], palm: [0, -0.06, 0], muzzle: [0, 0.07, 0.3] },
  { kind: 5, hold: 'tool', key: 'wep_wrench', model: 'apoc:SM_Wep_Wrench_01', ahead: [1, 0, 0], up: [0, 1, 0], palm: [-0.2, 0, 0], muzzle: [0.3, 0, 0] },
];

async function buildClips({ rig, rate, source, cache, blender, animDir }) {
  const files = sourceGlbs({ source, cache, blender, animDir }), clips = [], from = new Map(), holds = {};
  const bake = (name, dur, loops, at, more = {}) => {
    const frames = Math.max(2, Math.ceil(dur * rate - 1e-6) + 1), times = new Float32Array(frames), rots = rig.joints.map(() => new Float32Array(frames * 4)), pelvisT = new Float32Array(frames * 3);
    for (let f = 0; f < frames; f++) {
      const t = Math.min(f / rate, dur); times[f] = t;
      const pose = at(loops && f === frames - 1 ? 0 : t);
      rig.joints.forEach((jt, j) => rots[j].set(q.canon(pose.local[j]), f * 4));
      pelvisT.set(pose.pelvis, f * 3);
    }
    for (const r of rots) for (let f = 1; f < frames; f++) { const a = f * 4 - 4, b = f * 4; if (r[a] * r[b] + r[a + 1] * r[b + 1] + r[a + 2] * r[b + 2] + r[a + 3] * r[b + 3] < 0) for (let c = 0; c < 4; c++) r[b + c] = -r[b + c]; }
    clips.push({ name, frames, dur, loops, times, rots, pelvisT, speed: 0, ...more });
  };
  const { mixamoClips } = await import('../../synty/tools/mixamo-clips.mjs');
  for (const [name, pack, clip, loops, cut] of SOURCES) {
    if (pack === 'MIXAMO') {
      const described = { name: rig.joints.map(jt => jt.name), parentOf: rig.joints.map(jt => jt.parent), rest: rig.joints.map(jt => ({ r: jt.rot, p: jt.pos })) };
      const record = mixamoClips(described, [clip], rate, { dirs: ['D:/Mixamo/clips', 'D:/Mixamo', animDir], cache: path.join(cache, 'mixamo'), blender }).get(clip);
      const at = t => { const f = Math.min(Math.round(t * rate), record.frames - 1); return { local: rig.joints.map((jt, j) => Array.from(record.rots[j].subarray(f * 4, f * 4 + 4))), pelvis: Array.from(record.pelvisT.subarray(f * 3, f * 3 + 3)) }; };
      from.set(name, { dur: record.dur, at });
      if (cut) bake(name, cut[1] - cut[0], loops, t => at(cut[0] + t)); else bake(name, record.dur, loops, at);
      continue;
    }
    const src = onRig(rig, files.get(pack + ':' + clip));
    from.set(name, src);
    const paced = PACED[name] ? onRig(rig, files.get('GBL:' + PACED[name])) : null;
    if (cut) {
      const [a, b] = cut, close = 0.3;
      const mixed = (x, y, w) => ({ local: x.local.map((r, j) => nlerp(r, y.local[j], w)), pelvis: v3.lerp(x.pelvis, y.pelvis, w) });
      bake(name, b - a, loops, t => { const w = Math.min(Math.max((t - (b - a - close)) / close, 0), 1); return mixed(src.at(a + t), src.at(a), w * w * (3 - 2 * w)); });
    } else bake(name, src.dur, loops, src.at, { speed: paced ? paced.travel / paced.dur : name === 's_walk' ? RUN_PACE : 0 });
  }
  const idle = from.get('s_idle'), stride = from.get('s_walk'), crouch = from.get('s_crouch');
  for (const [kind, H] of Object.entries(HOLDS)) {
    const ready = pose => { const aim = q.rotate(axisAngle(UP, H.ready.across), pitched(AHEAD, H.ready.down)), up = v3.norm(v3.sub(UP, v3.scale(aim, v3.dot(UP, aim)))); return hold(rig, pose, { ...H.ready, aim, up }); };
    holds[kind] = ready(idle.at(0)).grip;
    bake(`${kind}_idle`, idle.dur, true, t => ready(idle.at(t)).pose);
    bake(`${kind}_walk`, stride.dur, true, t => ready(stride.at(t)).pose);
    PITCHES.forEach((down, k) => bake(`${kind}_fire_${k}`, H.beat, true, t => {
      const kick = Math.exp(-t * 16) * (1 - Math.exp(-t * 90)), aim = pitched(AHEAD, down - kick * H.rise), up = pitched(UP, down - kick * H.rise);
      return hold(rig, idle.at(0), { ...H.aimed, lean: down * 0.9 - kick * 0.03, aim, up, grip: { ...H.aimed.grip, ahead: H.aimed.grip.ahead - kick * H.kick } }).pose;
    }));
  }
  // the engineer: a tool in a fist, and a hammering crouch
  holds.tool = hold(rig, idle.at(0), { loose: true, aim: AHEAD, up: UP }).grip;
  { const hand = rig.byName.get('hand_R'); holds.tool.aim = q.rotate(q.conj(hand.rot), AHEAD); holds.tool.up = q.rotate(q.conj(hand.rot), [1, 0, 0]); }
  bake('tool_idle', idle.dur, true, t => hold(rig, idle.at(t), { loose: true, aim: AHEAD, up: UP }).pose);
  bake('tool_walk', stride.dur, true, t => hold(rig, stride.at(t), { loose: true, aim: AHEAD, up: UP }).pose);
  bake('tool_repair', 0.7, true, t => {
    const swing = 0.5 - 0.5 * Math.cos(Math.PI * 2 * Math.pow(t / 0.7, 1.6)), tilt = -0.7 + swing * 1.2;
    return hold(rig, crouch.at(0), { grip: { from: 'shoulder', left: 0.08, ahead: 0.32, up: -0.05 - swing * 0.25 }, aim: pitched(AHEAD, tilt), up: pitched(UP, tilt), lean: 0.2 + swing * 0.1 }).pose;
  });
  return { clips, holds };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const packages = new Map();
  const assetsOf = pack => { if (!packages.has(pack)) packages.set(pack, readPackage(packageOf(pack))); return packages.get(pack); };
  const bodies = BODIES.map(b => ({ ...b, ...cached(b, assetsOf) }));
  const rig = rigOf(bodies[0]);
  for (const b of bodies) {
    let drift = 0;
    const remap = b.rig.map(jt => { const own = rig.bySrc.get(jt.name); if (!own) throw new Error(`${b.name}: joint ${jt.name} is not in the rig`); drift = Math.max(drift, Math.hypot(jt.world[12] - own.pos[0], jt.world[13] - own.pos[1], jt.world[14] - own.pos[2])); return own.j; });
    if (b.rig.length !== rig.joints.length) throw new Error(`${b.name}: ${b.rig.length} joints, the rig has ${rig.joints.length}`);
    for (let i = 0; i < b.index.length; i++) b.index[i] = remap[b.index[i]];
    b.drift = drift;
    b.far = far(b, FAR_TRIANGLES);
    let lo = Infinity, hi = -Infinity;
    for (let v = 1; v < b.position.length; v += 3) { lo = Math.min(lo, b.position[v]); hi = Math.max(hi, b.position[v]); }
    b.height = hi - lo;
    console.log(`  ${b.name.padEnd(12)} ${b.position.length / 3} vertices ${b.indices.length / 3} triangles, far ${b.far.indices.length / 3}, height ${b.height.toFixed(2)} m, rig drift ${(drift * 1000).toFixed(1)} mm`);
  }

  fs.mkdirSync(path.join(OUT, 'textures'), { recursive: true });
  const g = new GlbWriter(), J = g.json;
  J.asset.generator = 'basedefense characters.mjs';
  J.samplers = [{ magFilter: 9728, minFilter: 9728, wrapS: 33071, wrapT: 33071 }];
  J.images = []; J.textures = []; J.materials = []; J.meshes = [];
  const nodes = rig.joints.map(jt => ({ name: jt.name, translation: jt.localT.map(v => +v.toFixed(7)), rotation: jt.localR.map(v => +v.toFixed(7)) }));
  for (const jt of rig.joints) if (jt.parent >= 0) (nodes[jt.parent].children ??= []).push(jt.j);
  const roots = rig.joints.filter(jt => jt.parent < 0).map(jt => jt.j);
  const prim = (m, material) => ({ mode: 4, material, indices: g.accessor(m.indices, 'SCALAR', 5125, { target: 34963 }), attributes: {
    POSITION: g.accessor(m.position, 'VEC3', 5126, { target: 34962, minmax: true }), NORMAL: g.accessor(m.normal, 'VEC3', 5126, { target: 34962 }), TEXCOORD_0: g.accessor(m.uv, 'VEC2', 5126, { target: 34962 }),
    JOINTS_0: g.accessor(m.index, 'VEC4', 5123, { target: 34962 }), WEIGHTS_0: g.accessor(m.weights, 'VEC4', 5126, { target: 34962 }) } });
  bodies.forEach((b, k) => {
    const scale = Math.max(1, Math.floor(SWATCH / Math.max(b.map.w, b.map.h))), big = Buffer.alloc(b.map.w * scale * b.map.h * scale * 4);
    for (let y = 0; y < b.map.h * scale; y++) for (let x = 0; x < b.map.w * scale; x++) { const from = ((y / scale | 0) * b.map.w + (x / scale | 0)) * 4; b.map.rgba.copy(big, (y * b.map.w * scale + x) * 4, from, from + 4); }
    fs.writeFileSync(path.join(OUT, 'textures', b.name + '.png'), pngEncode(b.map.w * scale, b.map.h * scale, big, 3));
    J.images.push({ uri: `textures/${b.name}.png` }); J.textures.push({ sampler: 0, source: k });
    J.materials.push({ name: b.name, pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], baseColorTexture: { index: k }, metallicFactor: 0, roughnessFactor: 0.85 }, doubleSided: false });
    for (const [name, m] of [[b.name, b], [b.name + '_far', b.far]]) {
      J.meshes.push({ name, primitives: [prim(m, k)] });
      nodes.push({ name: name + '_mesh', mesh: J.meshes.length - 1, skin: 0 });
      nodes.push({ name, children: [nodes.length - 1] });
      roots.push(nodes.length - 1);
    }
  });
  J.nodes = nodes;
  J.scenes = [{ name: 'people', nodes: roots }]; J.scene = 0;
  const ibm = new Float32Array(rig.joints.length * 16);
  rig.joints.forEach((jt, j) => ibm.set(m4.invert(m4.trs(jt.pos, jt.rot, [1, 1, 1])), j * 16));
  J.skins = [{ name: 'people', joints: rig.joints.map(jt => jt.j), skeleton: roots[0], inverseBindMatrices: g.accessor(ibm, 'MAT4', 5126) }];
  g.write(path.join(OUT, 'people.glb'));
  console.log(`people.glb: ${bodies.length} bodies, ${rig.joints.length} joints, ${(fs.statSync(path.join(OUT, 'people.glb')).size / 1048576).toFixed(1)} MB`);

  if (option('--only') === 'bodies') process.exit(0);
  const made = await buildClips({ rig, rate: RATE, source, cache: path.join(CACHE, 'clips'), blender: BLENDER, animDir: path.resolve(option('--anim-dir', path.join(os.homedir(), 'Downloads'))) });
  for (const x of made.clips) console.log(`  ${x.name.padEnd(14)} ${x.frames} frames ${x.dur.toFixed(2)} s${x.speed ? `, ${x.speed.toFixed(2)} m/s` : ''}`);
  if (process.argv.includes('--probe')) for (const x of made.clips) {
    const w = forward(rig, { local: rig.joints.map((jt, j) => Array.from(x.rots[j].subarray(0, 4))), pelvis: Array.from(x.pelvisT.subarray(0, 3)) });
    const p = n => w.p[rig.byName.get(n).j].map(v => v.toFixed(2)).join(' ');
    console.log(`  ${x.name.padEnd(14)} head ${p('head')} | R shoulder ${p('arm_upper_R')} elbow ${p('arm_lower_R')} hand ${p('hand_R')} palm ${p('prop_R')} | L elbow ${p('arm_lower_L')} hand ${p('hand_L')} palm ${p('prop_L')}`);
  }
  const c = new GlbWriter(), C = c.json;
  C.asset.generator = 'basedefense characters.mjs';
  C.nodes = rig.joints.map(jt => ({ name: jt.name, translation: jt.localT.map(v => +v.toFixed(7)), rotation: jt.localR.map(v => +v.toFixed(7)) }));
  for (const jt of rig.joints) if (jt.parent >= 0) (C.nodes[jt.parent].children ??= []).push(jt.j);
  const pelvis = rig.byName.get('pelvis');
  const speck = { position: new Float32Array([0, 0, 0, 0.001, 0, 0, 0, 0.001, 0]), normal: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]), index: new Uint16Array(12).fill(pelvis.j), weights: new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]), indices: new Uint32Array([0, 1, 2]) };
  C.meshes = [{ name: 'speck', primitives: [{ mode: 4, indices: c.accessor(speck.indices, 'SCALAR', 5125, { target: 34963 }), attributes: {
    POSITION: c.accessor(speck.position, 'VEC3', 5126, { target: 34962, minmax: true }), NORMAL: c.accessor(speck.normal, 'VEC3', 5126, { target: 34962 }),
    JOINTS_0: c.accessor(speck.index, 'VEC4', 5123, { target: 34962 }), WEIGHTS_0: c.accessor(speck.weights, 'VEC4', 5126, { target: 34962 }) } }] }];
  C.nodes.push({ name: 'speck', mesh: 0, skin: 0 });
  C.scenes = [{ name: 'clips', nodes: [...roots.filter(r => r < rig.joints.length), C.nodes.length - 1] }]; C.scene = 0;
  C.skins = [{ name: 'people', joints: rig.joints.map(jt => jt.j), skeleton: roots[0], inverseBindMatrices: c.accessor(ibm, 'MAT4', 5126) }];
  C.animations = made.clips.map(clip => {
    const out = { name: clip.name, channels: [], samplers: [] };
    const input = c.accessor(clip.times, 'SCALAR', 5126, { minmax: true });
    const channel = (j, pathName, values, type) => { out.samplers.push({ input, output: c.accessor(values, type, 5126), interpolation: 'LINEAR' }); out.channels.push({ sampler: out.samplers.length - 1, target: { node: j, path: pathName } }); };
    rig.joints.forEach((jt, j) => { channel(j, 'rotation', clip.rots[j], 'VEC4'); if (jt === pelvis) channel(j, 'translation', clip.pelvisT, 'VEC3'); });
    return out;
  });
  c.write(path.join(OUT, 'clips.glb'));
  console.log(`clips.glb: ${made.clips.length} clips, ${made.clips.reduce((s, x) => s + x.frames, 0)} frames, ${(fs.statSync(path.join(OUT, 'clips.glb')).size / 1048576).toFixed(1)} MB`);

  fs.writeFileSync(path.join(OUT, 'people.json'), JSON.stringify({
    joints: rig.joints.map(jt => jt.name),
    bodies: bodies.map(b => ({ name: b.name, height: +b.height.toFixed(3), triangles: b.indices.length / 3, far: b.far.indices.length / 3 })),
    clips: made.clips.map(x => ({ name: x.name, seconds: +x.dur.toFixed(4), loops: !!x.loops, pace: +(x.speed || 0).toFixed(3) })),
    arms: (() => {
      const repo = path.resolve(root, '../..');
      const kit = makeConverter({ root, repo, out: 'models/people', packs: {
        apoc: { dir: path.join(source, 'POLYGON_Apocalypse_SourceFiles_v4'), fbx: 'FBX', lists: ['MaterialList_PolygonApocalypse.txt'], prefix: 'apoc_' },
        mil: { dir: path.join(source, 'POLYGON_Military_SourceFiles_v5 (1)'), fbx: 'Fbx', lists: ['MaterialList_PolygonMilitary.txt'], prefix: 'mil_' } } });
      return ARMS.map(a => {
        kit.convert(a.key, a.model);
        const H = made.holds[a.hold], turn = q.norm(q.mul(frame(H.aim, H.up), q.conj(frame(a.ahead, a.up)))), at = v3.sub(H.at, q.rotate(turn, a.palm));
        return { kind: a.kind, hold: a.hold, name: a.key, glb: kit.catalog[a.key].parts[0].glb, at: at.map(v => +v.toFixed(5)), turn: turn.map(v => +v.toFixed(6)), muzzle: v3.add(at, q.rotate(turn, a.muzzle)).map(v => +v.toFixed(5)) };
      });
    })(),
    pitches: PITCHES,
  }, null, 1) + '\n');

  const people = JSON.parse(fs.readFileSync(path.join(OUT, 'people.json'), 'utf8'));
  const f = v => { const t = String(+(+v).toFixed(6)); return /[.e]/.test(t) ? t : t + '.0'; };
  const list = (type, values) => `${type}[](${values.join(', ')})`, index = name => people.clips.findIndex(x => x.name === name);
  const perKind = (type, key, none) => list(type, [0, 1, 2, 3, 4, 5].map(k => `${type}(${(people.arms.find(a => a.kind === k)?.[key] || none).map(f).join(', ')})`));
  fs.writeFileSync(path.join(root, 'Code', 'figures_data.glsl'), [
    '// Generated by tools/characters.mjs from models/people. Do not edit.',
    '#ifndef FIGURES_DATA_GLSL', '#define FIGURES_DATA_GLSL',
    `#define FG_CLIPS ${people.clips.length}`,
    ...people.clips.filter(x => /^[zs]_/.test(x.name)).map(x => `#define FG_${x.name.toUpperCase()} ${index(x.name)}`),
    ...['rifle', 'pistol', 'tube', 'tool'].map(h => `#define FG_HOLD_${h.toUpperCase()} ${index(h + '_idle')}`),
    `#define FG_STRIKE ${f(STRIKE)}`, `#define FG_HAND ${people.joints.indexOf('hand_R')}u`, `#define FG_BODIES ${people.bodies.length}`,
    `const float FG_SECONDS[FG_CLIPS] = ${list('float', people.clips.map(x => f(x.seconds)))};`,
    `const float FG_PACE[FG_CLIPS] = ${list('float', people.clips.map(x => f(x.pace)))};`,
    `const float FG_HEIGHT[FG_BODIES] = ${list('float', people.bodies.map(b => f(b.height)))};`,
    `const float FG_PITCH[${PITCHES.length}] = ${list('float', PITCHES.map(f))};`,
    `const vec3 FG_GRIP_AT[6] = ${perKind('vec3', 'at', [0, 0, 0])};`,
    `const vec4 FG_GRIP_TURN[6] = ${perKind('vec4', 'turn', [0, 0, 0, 1])};`,
    `const vec3 FG_MUZZLE[6] = ${perKind('vec3', 'muzzle', [0, 0, 0])};`,
    '#endif', ''].join('\n'));
}
