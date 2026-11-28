// node examples/party/tools/characters.mjs [--source-dir <Downloads>] [--blender <blender.exe>] [--only bodies]
// The party-goers: every clothed character of the Sidekick packs we own (Modern Civilians, Starter, Modern Police,
// Apocalypse Survivors, Outlaws and Zombies, read in place from their Unity packages), on one rig, with the clips they
// are seen in. Any seat may wear any of them (Code/Look.gs); the first eight are the ones the seats start as.
// Written into models/characters (committed):
//   revelers.glb         the rig and every body under its own node (a scene mesh picks one with "node")
//   revelers-clips.glb   the rig and every clip, on a mesh of one triangle: the scene loads the clips once
//   textures/            a swatch map per body, its sixteen by sixteen swatches eight times side by side: a vertex's
//                        column says what it is part of (COLUMNS: its own colours, the outfit's top as shades of grey
//                        which Code/Revelers.gs paints in the seat's colour, skin, hair, what is worn below the waist,
//                        the footwear, the hat it comes with, what it comes with on its face), so that the game can
//                        recolour or leave out each part; a spectator's map is the two halves it always was
//   revelers.json        what the scene and the game need to know: bodies, clips, what goes on a head and a face
//   spectators.glb       the street's crowd (CROWD), on the same rig, so the same clips play on them
// and Code/revelers_data.glsl, the same for the shaders, and Code/LookTable.gs: how many choices each slot of a look
// has and the colours of each (SKINS, HAIRS, LEGS, SHOES below; HEADS and FACES are the things worn, Synty's own
// attachments, which tools/scene-revelers.mjs has converted and laid out).
// Where a part is on a Sidekick colour map is the same on every character (the map is the character creator's: 16 by
// 16 swatches, each a named colour of a named part): rows 0-4 are the torso (column 0), the arms (1, 2) and the hands
// (3, 4); rows 5-9 the hips (0), the legs (1, 2) and the feet (3, 4); rows 10-14 the skin (columns 0-2), teeth, eyes
// and lips, with the brows at row 10 columns 6, 7, the hair at row 11 column 6 and the beard at row 11 column 7. What
// is worn on the head and the face is weighted to the joints headAttach and faceAttach or coloured from column 5 (the
// head's) and column 6 (the face's) of rows 5-9; what is tied into a hairdo is row 14 column 6: more hair where it is the hair's colour, else a hat.
// The meshes are kept small (vertices that are the same made one, normals, uvs, joints and weights as bytes and shorts).
// Clips are Synty's own, made on the Sidekick skeleton (ANIMATION_Base_Locomotion, ANIMATION_Idles and
// ANIMATION_Emotes_And_Taunts, a masculine and a feminine take of each: clip 2 n is the masculine take of CLIPS[n],
// 2 n + 1 the feminine), and poses built here from the skeleton where no pack has one (sliding, sitting, the shove,
// the flailing fall, the winner's dive and landing, the heap's sprawls and getting up from them,
// the office's, Lights Out's, the arcade's and the war room's moves over a stride: Synty's walk, run, sprint and crouched
// walk below the hips, a built body above them, the arcade's own (flattened, thrown, the flipper fired, sliding down the
// table) and the war room's: the launcher carried on the right shoulder, sighted with both hands, and tipped up at a plane).
// The skatepark's riding and pushing are two Mixamo clips (models/characters/skate), put on the rig by the synty
// example's converter (../synty/tools/mixamo-clips.mjs) and then stood on the board: the front foot stays where it is
// on the deck, the deck's middle at the origin, its top at height 0 and its nose along +Z. The skater's other moves
// (the crouch, the pop and tuck, the flip, the grab, the grind, the landing, the balancing arms, the fist) are built
// on the ride's feet.
// The dirt track's rider is built on the bike's own measures (MOTO: its pegs and grips, as Code/MotoUnit.gs's MotoBike
// has them): the bike's own point at the origin, its nose along +Z, the feet on the pegs and the hands on the grips
// by reach. No pack we own has a motorbike clip.
// The floor that is lava has four of its own, built on the standing body: the jump (off the toes, tucked, reaching),
// the stomp it lands with, the pull-up over a ledge (the hands held on the edge by reach while Code/Lava.gs moves the
// body up the wall and in over it) and the reel after a knock. Its fall, its flailing and its squashing are older clips.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { v3, q, m4, GlbWriter, readGlb, readAccessor, pngDecode, pngEncode } from '../../island-gs/tools/ragdoll-lib.mjs';
import { mixamoClips } from '../../synty/tools/mixamo-clips.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '..');
const option = (name, otherwise) => { const i = process.argv.indexOf(name); return i < 0 ? otherwise : process.argv[i + 1]; };
const source = path.resolve(option('--source-dir', process.env.SYNTY_SOURCE_DIR || path.join(os.homedir(), 'Downloads')));
const BLENDER = option('--blender', process.env.BLENDER || 'C:/Program Files/Blender Foundation/Blender 5.2/blender.exe');
const BLENDER_CLIP = path.join(root, '../synty/tools/blender-clip.py');
const OUT = path.join(root, 'models/characters'), CACHE = path.join(OUT, '.cache');
const SWATCH = 256, RATE = 30, COARSE = 20;
const LOOSE = /_dyn_/;

// the Sidekick packs we own: [the pack's file, the set inside it, a character's name there, where the pack is]
const SURVIVAL = process.env.SURVIVAL_SOURCE_DIR || 'D:/Survival';
const KINDS = {
  civilian: ['Modern_Civilians', 'ModernCivilians', 'ModernCivilian', source], starter: ['Starter', 'Starter', 'Starter', source], police: ['Modern_Police', 'ModernPolice', 'ModernPolice', source],
  survivor: ['Apocalypse_Survivors', 'ApocalypseSurvivors', 'ApocalypseSurvivor', SURVIVAL], outlaw: ['Apocalypse_Outlaws', 'ApocalypseOutlaws', 'ApocalypseOutlaw', SURVIVAL],
  zombie: ['Apocalypse_Zombies', 'ApocalypseZombies', 'ApocalypseZombie', SURVIVAL],
};
const body = name => { const [kind, n] = name.split('_'), [pack, set, prefab, dir] = KINDS[kind]; return { name, pack, dir, set, prefab: `${prefab}_0${n}` }; };
// the bodies a seat may wear (Look.Body): seat k starts as BODIES[k]. Append only: a saved look names a body by its place here.
// (--cast a,b,...: others, to look at)
export const BODIES = option('--cast', 'civilian_1,civilian_2,civilian_3,civilian_4,civilian_5,civilian_6,starter_4,police_5,'
  + 'starter_1,starter_2,starter_3,police_1,police_2,police_3,police_4,police_6,police_7,police_8,police_9,'
  + 'survivor_1,survivor_2,survivor_3,survivor_4,survivor_5,outlaw_1,outlaw_2,outlaw_3,outlaw_4,outlaw_5,'
  + 'zombie_1,zombie_2,zombie_3,zombie_4,zombie_5').split(',').map(body);

// the street's crowd: spectator k is CROWD[k % CROWD.length]
export const CROWD = 'starter_1,starter_2,starter_3,survivor_1,survivor_2,survivor_3,survivor_4,survivor_5,police_2,police_7'.split(',').map(body);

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
function packageOf(pack, dir) {
  const found = fs.readdirSync(dir).filter(f => f.startsWith(`SIDEKICK_${pack}_Unity`) && f.endsWith('.unitypackage')).sort();
  if (!found.length) throw new Error(`Owned pack missing: SIDEKICK_${pack}_Unity_*.unitypackage in ${dir}`);
  return path.join(dir, found[0]);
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
  const type = /BodyTypeValue: (-?[0-9.]+)/.exec(assets.get(`${dir}/${body.prefab}.sk`)?.toString('utf8') || '');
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
  return { rig, feminine: !!type && +type[1] > 0, position, normal, uv, weights, index, indices, map };
}
function cached(body, assetsOf) {
  const file = path.join(CACHE, body.name + '.json'), bin = path.join(CACHE, body.name + '.bin');
  if (!fs.existsSync(file)) {
    const c = convert(assetsOf(body.pack, body.dir), body);
    const parts = ['position', 'normal', 'uv', 'weights', 'index', 'indices'].map(k => ({ k, type: c[k].constructor.name, bytes: Buffer.from(c[k].buffer, c[k].byteOffset, c[k].byteLength) }));
    fs.mkdirSync(CACHE, { recursive: true });
    fs.writeFileSync(bin, Buffer.concat([...parts.map(p => p.bytes), Buffer.from(c.map.rgba)]));
    fs.writeFileSync(file, JSON.stringify({ rig: c.rig, feminine: c.feminine, parts: parts.map(p => ({ k: p.k, type: p.type, bytes: p.bytes.length })), map: { w: c.map.w, h: c.map.h } }));
    console.log(`${body.name}: ${c.position.length / 3} vertices, ${c.indices.length / 3} triangles, ${c.rig.length} joints, swatches ${c.map.w}x${c.map.h}`);
  }
  const J = JSON.parse(fs.readFileSync(file, 'utf8')), raw = fs.readFileSync(bin), out = { rig: J.rig, feminine: J.feminine };
  let at = 0;
  for (const p of J.parts) { const copy = new Uint8Array(raw.subarray(at, at + p.bytes)); out[p.k] = new globalThis[p.type](copy.buffer); at += p.bytes; }
  out.map = { w: J.map.w, h: J.map.h, rgba: Buffer.from(raw.subarray(at)) };
  return out;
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

// ---- a look: what each column of a body's map is (Code/Revelers.gs reads a pixel's column), where the colour map has
// each part, and the colours a part can be given. Choice 0 of every slot is the body as it comes; append only.
export const COLUMNS = 8, OWN = 0, TOPS = 1, SKIN = 2, HAIR = 3, LEGS = 4, SHOES = 5, HAT = 6, MASK = 7;
const GRID = 16;
const cells = (rows, columns) => new Set(rows.flatMap(row => columns.map(column => row * GRID + column)));
const SKIN_CELLS = new Set([...cells([10], [0, 1, 2]), ...cells([12, 13], [0, 1, 2]), ...cells([14], [1])]), HAIR_CELLS = new Set([...cells([10], [6, 7]), ...cells([11], [6, 7])]);
const LEG_CELLS = cells([5, 6, 7, 8, 9], [0, 1, 2]), SHOE_CELLS = cells([5, 6, 7, 8, 9], [3, 4]), HAT_CELLS = cells([5, 6, 7, 8, 9], [5]), TIED_CELLS = cells([14], [6, 7]), MASK_CELLS = cells([5, 6, 7, 8, 9], [6]);
export const SKINS = ['f6d7c0', 'eab38b', 'd9a070', 'bf9062', 'a8744c', '8f644a', '6f4a32', '553625', '3b2519', '86b56a', '7aa7e0', 'b58ad9'];
export const HAIRS = ['151515', '32281d', '5b3b21', '7a4a2a', '8a3324', 'c96a2b', 'd9b36c', 'efe3c2', '8d8d8d', 'e8e8e8', 'ff4fa3', '2f7fe0', '19c2b0', '54c247', '8a4fd6', 'd92b2b'];
export const LEGWEAR = ['3c5a8a', '232b45', '1d1d20', '45464c', '8a8a8a', 'a8946a', '5e4634', 'e6e3da', '5a6238', 'a8332f', '6d2738', 'd9792b', 'd9b23a', '2f8a4a', '2a8c8c', '6a3fa0', 'd95a9a'];
// a shirt's colours (Look.Shirt; choice 0 is the seat's own colour): neutrals, brights, pastels
export const SHIRTS = ['f2efe6', '1d1d20', '55565c', '9a9a9a', '2a3a66', 'c2302b', 'e07a2a', 'e8c22e', '3a9a48', '1fa8a0', '2b6fd6', '7440b8', 'e04fa0', '7a4a2a', 'f4b6c8', 'b8e0c0', 'b7d3f2', 'f3e3a0'];
export const FOOTWEAR = ['1c1c1e', 'ecebe6', '5e4028', 'b08a5a', '77787d', 'c2302b', '2b5fc2', 'e0b82e', '3a9a48', 'e062a2', '7440b8', 'e07a2a'];
// what a look can put on a head and on a face: Synty's attachments, by pack (tools/build.mjs's packs and
// scene-revelers.mjs's) and model. Choice 0 is the body as it comes, choice 1 nothing at all (what the body came with
// taken off), choice 2 + k the k-th of these: append only. They are made for the Polygon characters' heads and stand on
// the head joint: FIT is what puts one on a Sidekick head (its size, and how far up and forward of the joint, metres on
// a body of size 1). A hat hides the hair above its brim (CUT metres above the joint), a helmet all of it; a crown, a
// headset and the like hide none. The skatepark gives SKATE_HELMETS to the seats that wear nothing else; on the dirt
// track every seat rides in one of MOTO_HELMETS, whatever its look has on its head. A model named in full (SM_...)
// is not one of the Polygon characters' attachments: Snow Kit's bike helmets stand where a character's head is, so
// their fit brings them down to the joint.
const HEAD_FIT = [0.86, 0, 0], FACE_FIT = [0.86, -0.004, 0.022], BRIM = 0.11, ALL_HAIR = -1, NO_HAIR = 9;
const OPEN = /tiara|antlers|headset|ear_muffs|crown/, CLOSED = /palm_helmet_02|pracer_helmet|sracer_helmet|footballhelmet|helmet_bike/;
const BIKE_FIT = [0.86, -1.376, -0.01];
export const HEADS = ('palm:Hat_01,palm:Hat_02,palm:Hat_03,palm:Hat_04,palm:Hat_05,palm:Hat_06,palm:Hat_07,palm:Hat_08,palm:Hat_09,palm:Helmet_01,palm:Helmet_02,palm:Helmet_03,'
  + 'night:Hat_01,night:Beanie_01,casino:Hat_01,casino:Hat_03,casino:Hat_04,casino:Tiara_01,farm:CowboyHat_01,farm:Buckethat_01,farm:Cap_01,farm:ScarecrowHat_01,'
  + 'pracer:Hat_01,pracer:Hat_03,pracer:Hat_04,pracer:Headset_01,pracer:Helmet_01,pracer:Helmet_02,pracer:Ear_Muffs_01,office:Attachment_Antlers_01,build:Helmet_01,'
  + 'egypt:Crown_01,egypt:Crown_02,apoc:FootballHelmet_01,apoc:Sheriff_Male_Hat_01,apoc:Teen_Male_Hat_01,sracer:Beanie_01,sracer:Hat_Hiphop_01,sracer:Hat_Cap_01,sracer:Helmet_01,'
  + 'snow:SM_Attachment_Helmet_Bike_01,snow:SM_Attachment_Helmet_Bike_02')
  .split(',').map(item => attachment('head', item)).map(item => ({ ...item, fit: /helmet_bike/.test(item.name) ? BIKE_FIT : HEAD_FIT, cut: OPEN.test(item.name) ? NO_HAIR : CLOSED.test(item.name) ? ALL_HAIR : BRIM }));
export const FACES = ('palm:Sunglasses_01,palm:Sunglasses_02,palm:Sunglasses_03,palm:Sunglasses_04,palm:Sunglasses_05,palm:Sunglasses_06,palm:Sunglasses_07,palm:Sunglasses_08,palm:Sunglasses_09,'
  + 'night:Glasses_01,night:Glasses_02,night:Glasses_03,night:Glasses_Shutter_01,night:Glasses_Shutter_02,casino:Glasses_02,casino:Glasses_04,casino:Glasses_05,'
  + 'casino:Cigar_01,casino:Moustache_01,palm:Moustache_01,palm:Moustache_02,build:FilterMask_01,build:Goggles_01')
  .split(',').map(item => attachment('face', item)).map(item => ({ ...item, fit: FACE_FIT }));
export const SKATE_HELMETS = ['palm_helmet_01', 'palm_helmet_03'].map(name => HEADS.findIndex(item => item.name === name));
export const MOTO_HELMETS = ['snow_helmet_bike_01', 'snow_helmet_bike_02'].map(name => HEADS.findIndex(item => item.name === name));
function attachment(where, item) {
  const [pack, model] = item.split(':'), name = (pack + '_' + model.replace(/^(SM_)?Attachment_/, '').replace(/_Male|_Female/, '')).toLowerCase();
  return { name, key: `rv_${where}_${name}`, model: model.startsWith('SM_') ? item : `${pack}:SM_Chr_${model.startsWith('Attachment_') ? model : 'Attach_' + model}` };
}

// ---- the outfit's top: the swatches the torso wears that are not skin, which the game paints in the seat's colour
const TOP =/^(spine_0[123]|clavicle_[lr]|upperarm(_twist_01)?_[lr])$/, BOTTOM = /^(pelvis|thigh(_twist_01)?_[lr])$/, HAND = /^(hand_[lr]|(thumb|index|middle|ring|pinky)_0\d_[lr])$/;
function outfit(b, rig) {
  const W = b.map.w, H = b.map.h;
  const texel = v => Math.min(H - 1, Math.max(0, Math.floor(b.uv[v * 2 + 1] * H))) * W + Math.min(W - 1, Math.max(0, Math.floor(b.uv[v * 2] * W)));
  const bone = v => { let best = 0; for (let c = 1; c < 4; c++) if (b.weights[v * 4 + c] > b.weights[v * 4 + best]) best = c; return rig.joints[b.index[v * 4 + best]].src; };
  const colour = t => [b.map.rgba[t * 4], b.map.rgba[t * 4 + 1], b.map.rgba[t * 4 + 2]];
  const top = new Map(), bottom = new Map();
  for (let i = 0; i < b.indices.length; i += 3) {
    const tri = [b.indices[i], b.indices[i + 1], b.indices[i + 2]], bones = tri.map(bone);
    const P = tri.map(v => [b.position[v * 3], b.position[v * 3 + 1], b.position[v * 3 + 2]]);
    const area = v3.len(v3.cross(v3.sub(P[1], P[0]), v3.sub(P[2], P[0]))) / 2, t = texel(tri[0]);
    if (bones.every(n => TOP.test(n))) top.set(t, (top.get(t) || 0) + area);
    if (bones.every(n => BOTTOM.test(n))) bottom.set(t, (bottom.get(t) || 0) + area);
  }
  const sorted = m => [...m].sort((x, y) => y[1] - x[1]);
  // the skin: the colour map's own swatch of it (hands may be gloved, or missing)
  const bare = Math.floor((10 + 0.5) * H / GRID) * W + Math.floor(0.5 * W / GRID);
  const skin = colour(bare), like = (a, c) => Math.hypot(a[0] - c[0], a[1] - c[1], a[2] - c[2]) < 40;
  const clothOf = region => {
    const cloth = new Map();
    for (const [t, area] of region) if (!like(colour(t), skin)) { const key = colour(t).join(','), c = cloth.get(key) ?? cloth.set(key, { area: 0, texels: [] }).get(key); c.area += area; c.texels.push(t); }
    return cloth;
  };
  // a bare chest: the seat's colour goes on what the hips wear
  let cloth = clothOf(top);
  if ([...cloth.values()].reduce((sum, c) => sum + c.area, 0) < 0.1) cloth = clothOf(bottom);
  const worn = sorted([...cloth].map(([key, c]) => [key, c.area]));
  if (!worn.length) throw new Error(`${b.name}: nothing on the body but skin`);
  const picked = worn.filter(([, area]) => area >= worn[0][1] * 0.3).flatMap(([key]) => cloth.get(key).texels);
  const lum = t => { const c = colour(t); return 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2]; };
  const brightest = Math.max(...picked.map(lum), 1), tops = new Set(picked);

  // the parts a look recolours or leaves out, by where the colour map has them and which joint carries them
  const cell = t => (((t / W | 0) * GRID / H) | 0) * GRID + (((t % W) * GRID / W) | 0);
  const wears = [SKIN, HAIR, LEGS, SHOES].map(() => new Map()), carried = [0, 0], hair = colour(Math.floor((11 + 0.5) * H / GRID) * W + Math.floor((6 + 0.5) * W / GRID));
  const part = v => {
    const joint = bone(v), t = texel(v), c = cell(t);
    if (TIED_CELLS.has(c)) return like(colour(t), hair) ? HAIR : HAT;
    if (joint === 'headAttach' || HAT_CELLS.has(c)) return HAT;
    if (joint === 'faceAttach' || MASK_CELLS.has(c)) return MASK;
    if (tops.has(t)) return TOPS;
    if (SKIN_CELLS.has(c)) return SKIN;
    if (HAIR_CELLS.has(c)) return HAIR;
    if (LEG_CELLS.has(c) && !like(colour(t), skin)) return LEGS;
    if (SHOE_CELLS.has(c) && !like(colour(t), skin)) return SHOES;
    return OWN;
  };
  let split = 0;
  for (let i = 0; i < b.indices.length; i += 3) {
    const tri = [b.indices[i], b.indices[i + 1], b.indices[i + 2]], parts = tri.map(part);
    const P = tri.map(v => [b.position[v * 3], b.position[v * 3 + 1], b.position[v * 3 + 2]]);
    const area = v3.len(v3.cross(v3.sub(P[1], P[0]), v3.sub(P[2], P[0]))) / 2, t = texel(tri[0]);
    if (parts[0] !== parts[1] || parts[0] !== parts[2]) split++;
    if (parts[0] === HAT) carried[0] += area;
    if (parts[0] === MASK) carried[1] += area;
    const k = [SKIN, HAIR, LEGS, SHOES].indexOf(parts[0]);
    if (k >= 0) { const key = colour(t).join(','), w = wears[k].get(key) ?? wears[k].set(key, { area: 0, texels: [] }).get(key); w.area += area; w.texels.push(t); }
  }
  // legs and shoes: only the colours there is most of take a new colour (a belt, a stripe, a sole keep their own)
  const kept = [SKIN, HAIR, LEGS, SHOES].map((column, k) => {
    const by = [...wears[k]].sort((x, y) => y[1].area - x[1].area);
    if (!by.length) return { texels: new Set(), main: null, area: 0 };
    const most = column === LEGS || column === SHOES ? by.filter(([, w]) => w.area >= by[0][1].area * 0.3) : by;
    return { texels: new Set(most.flatMap(([, w]) => w.texels)), main: by[0][0].split(',').map(Number), area: most.reduce((sum, [, w]) => sum + w.area, 0) };
  });
  const column = v => { const p = part(v), k = [SKIN, HAIR, LEGS, SHOES].indexOf(p); return k >= 0 && !kept[k].texels.has(texel(v)) ? OWN : p; };
  const hex = c => c ? c.map(x => x.toString(16).padStart(2, '0')).join('') : 'none';
  return { picked: tops, shade: t => Math.max(0.62, lum(t) / brightest), column, main: kept.map(k => k.main), hat: carried[0], mask: carried[1], hair: wears[1].size ? [...wears[1].values()].reduce((sum, w) => sum + w.area, 0) : 0,
    report: worn.slice(0, 4).map(([key, area]) => `${key} ${(area * 1e4 | 0)}cm2${area >= worn[0][1] * 0.3 ? '*' : ''}`).join('  ') + `  skin ${skin.join(',')}`,
    parts: `skin ${hex(kept[0].main)} hair ${hex(kept[1].main)} legs ${hex(kept[2].main)} shoes ${hex(kept[3].main)}; its hat ${(carried[0] * 1e4 | 0)} cm2, on its face ${(carried[1] * 1e4 | 0)} cm2${split ? `, ${split} triangles across parts` : ''}` };
}
/** A body's bare skull above the brow, from its head joint (metres): half its width, how far it rises, how far it goes back and forward. */
function skullOf(b, rig) {
  const W = b.map.w, H = b.map.h, head = rig.byName.get('head'), at = head.pos;
  let wide = 0, top = 0, back = 0, front = 0;
  for (let v = 0; v < b.position.length / 3; v++) {
    let best = 0;
    for (let c = 1; c < 4; c++) if (b.weights[v * 4 + c] > b.weights[v * 4 + best]) best = c;
    const cx = Math.min(GRID - 1, Math.max(0, Math.floor(b.uv[v * 2] * GRID))), cy = Math.min(GRID - 1, Math.max(0, Math.floor(b.uv[v * 2 + 1] * GRID)));
    const p = [b.position[v * 3] - at[0], b.position[v * 3 + 1] - at[1], b.position[v * 3 + 2] - at[2]];
    if (b.index[v * 4 + best] !== head.j || !SKIN_CELLS.has(cy * GRID + cx) || p[1] < BROW) continue;
    wide = Math.max(wide, Math.abs(p[0])); top = Math.max(top, p[1]); back = Math.max(back, -p[2]); front = Math.max(front, p[2]);
  }
  return [wide, top, back, front];
}
const BROW = 0.13;
/** A crowd body's map twice as wide, the picked swatches as shades of grey on the right half, and the uvs to match. */
function dressed(b, rig) {
  const o = outfit(b, rig), W = b.map.w, H = b.map.h, scale = Math.max(1, Math.floor(SWATCH / Math.max(W, H)));
  const wide = W * scale * 2, tall = H * scale, big = Buffer.alloc(wide * tall * 4);
  for (let y = 0; y < tall; y++) for (let x = 0; x < W * scale; x++) {
    const t = (y / scale | 0) * W + (x / scale | 0), to = (y * wide + x) * 4, right = (y * wide + x + W * scale) * 4;
    b.map.rgba.copy(big, to, t * 4, t * 4 + 4);
    const grey = Math.round(255 * (o.picked.has(t) ? o.shade(t) : 1));
    big[right] = big[right + 1] = big[right + 2] = grey; big[right + 3] = 255;
  }
  const uv = new Float32Array(b.uv.length);
  for (let v = 0; v < uv.length / 2; v++) {
    const t = Math.min(H - 1, Math.max(0, Math.floor(b.uv[v * 2 + 1] * H))) * W + Math.min(W - 1, Math.max(0, Math.floor(b.uv[v * 2] * W)));
    uv[v * 2] = Math.min(Math.max(b.uv[v * 2], 0), 0.9999) * 0.5 + (o.picked.has(t) ? 0.5 : 0); uv[v * 2 + 1] = b.uv[v * 2 + 1];
  }
  return { png: pngEncode(wide, tall, big, 3), uv, report: o.report };
}
/** A mesh with the vertices that are the same in everything made one (a swatch's corners all have its middle's uv now). */
function welded(m) {
  const n = m.position.length / 3, parts = [[m.position, 3], [m.normal, 3], [m.uv, 2], [m.weights, 4], [m.index, 4]], seen = new Map(), to = new Uint32Array(n), keep = [];
  const bytes = parts.map(([a, size]) => [Buffer.from(a.buffer, a.byteOffset, a.byteLength), size * a.BYTES_PER_ELEMENT]);
  for (let v = 0; v < n; v++) {
    const key = bytes.map(([raw, size]) => raw.toString('latin1', v * size, v * size + size)).join('');
    if (!seen.has(key)) { seen.set(key, keep.length); keep.push(v); }
    to[v] = seen.get(key);
  }
  const taken = (a, size) => { const out = new a.constructor(keep.length * size); keep.forEach((v, k) => out.set(a.subarray(v * size, v * size + size), k * size)); return out; };
  return { position: taken(m.position, 3), normal: taken(m.normal, 3), uv: taken(m.uv, 2), weights: taken(m.weights, 4), index: taken(m.index, 4), indices: m.indices.map(v => to[v]) };
}
/** A body's map COLUMNS times side by side (the second as the top's shades of grey), every vertex at the middle of its swatch in the column of what it is part of. */
function tailored(b, rig) {
  const o = outfit(b, rig), W = b.map.w, H = b.map.h, sx = Math.max(1, Math.floor(1024 / (COLUMNS * W))), sy = Math.max(1, Math.floor(SWATCH / H));
  const wide = W * sx * COLUMNS, tall = H * sy, big = Buffer.alloc(wide * tall * 4);
  let uneven = 0;
  for (let cy = 0; cy < GRID; cy++) for (let cx = 0; cx < GRID; cx++) {
    const x0 = Math.floor(cx * W / GRID), x1 = Math.floor((cx + 1) * W / GRID), y0 = Math.floor(cy * H / GRID), y1 = Math.floor((cy + 1) * H / GRID), first = y0 * W + x0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (b.map.rgba.compare(b.map.rgba, first * 4, first * 4 + 3, (y * W + x) * 4, (y * W + x) * 4 + 3)) { uneven++; y = y1; break; }
  }
  for (let y = 0; y < tall; y++) for (let x = 0; x < W * sx; x++) {
    const t = (y / sy | 0) * W + (x / sx | 0), grey = Math.round(255 * (o.picked.has(t) ? o.shade(t) : 1));
    for (let column = 0; column < COLUMNS; column++) {
      const to = (y * wide + x + column * W * sx) * 4;
      if (column === TOPS) { big[to] = big[to + 1] = big[to + 2] = grey; big[to + 3] = 255; }
      else b.map.rgba.copy(big, to, t * 4, t * 4 + 4);
    }
  }
  const uv = new Float32Array(b.uv.length);
  for (let v = 0; v < uv.length / 2; v++) {
    const cx = Math.min(GRID - 1, Math.max(0, Math.floor(b.uv[v * 2] * GRID))), cy = Math.min(GRID - 1, Math.max(0, Math.floor(b.uv[v * 2 + 1] * GRID)));
    uv[v * 2] = (o.column(v) + (cx + 0.5) / GRID) / COLUMNS; uv[v * 2 + 1] = (cy + 0.5) / GRID;
  }
  // a triangle whose corners are of different parts: all of it goes to its first corner's (the corners that differ are doubled)
  const doubled = new Map(), extra = [], indices = b.indices.slice(), columns = [];
  for (let v = 0; v < uv.length / 2; v++) columns.push(o.column(v));
  for (let i = 0; i < indices.length; i += 3) for (let n = 1; n < 3; n++) {
    const v = indices[i + n], column = columns[indices[i]];
    if (columns[v] === column) continue;
    const key = v + ':' + column;
    if (!doubled.has(key)) { doubled.set(key, uv.length / 2 + extra.length); extra.push([v, column]); }
    indices[i + n] = doubled.get(key);
  }
  const grown = (from, n) => { const out = new from.constructor(from.length + extra.length * n); out.set(from); extra.forEach(([v], k) => out.set(from.subarray(v * n, v * n + n), from.length + k * n)); return out; };
  const mesh = { position: grown(b.position, 3), normal: grown(b.normal, 3), weights: grown(b.weights, 4), index: grown(b.index, 4), uv: grown(uv, 2), indices };
  extra.forEach(([v, column], k) => { mesh.uv[uv.length + k * 2] = uv[v * 2] + (column - columns[v]) / COLUMNS; });
  return { png: pngEncode(wide, tall, big, 3), mesh: welded(mesh), report: o.report, parts: o.parts + (uneven ? `, ${uneven} swatches of more than one colour` : ''), main: o.main, hat: o.hat, mask: o.mask, hair: o.hair };
}

// ---- clips
// [name, where from, the clip there, how it repeats]: 'loop' a clip made to loop, 'round' one made to be played once,
// its end brought back to its start so it can be held, 'once' played once and left on its last pose.
// BL: Base Locomotion, IDL: Idles, EMOT: Emotes And Taunts; MADE: a pose built below.
const CLIPS = [
  ['idle', 'MADE', 'idle', 'loop'], ['walk', 'BL', 'Walk_F', 'loop'], ['run', 'BL', 'Run_F', 'loop'], ['sprint', 'BL', 'Sprint_F', 'loop'],
  ['slide', 'MADE', 'slide', 'loop'], ['sit', 'MADE', 'sit', 'loop'], ['sit_cheer', 'MADE', 'sit_cheer', 'loop'], ['lunge', 'MADE', 'lunge', 'once'],
  ['stun', 'IDL', 'Sway_Drunk_Loop', 'loop'], ['flail', 'MADE', 'flail', 'loop'], ['land', 'BL', 'Land_IdleHard', 'once'],
  ['taunt_0', 'EMOT', 'Taunt_LaughAndPoint', 'round'], ['taunt_1', 'EMOT', 'Taunt_Raspberry', 'round'], ['taunt_2', 'EMOT', 'Celebrate_Dab', 'round'], ['taunt_3', 'EMOT', 'Sporty_Flex_Biceps', 'round'],
  ['dance_0', 'EMOT', 'Dance_ChestPump', 'round'], ['dance_1', 'EMOT', 'Dance_Twist', 'round'], ['dance_2', 'EMOT', 'Dance_RunningStep', 'round'], ['dance_3', 'EMOT', 'Dance_GreasedLightnin', 'round'],
  ['cheer_0', 'EMOT', 'Happy_ArmsRaised', 'round'], ['cheer_1', 'EMOT', 'Happy_FistPump', 'round'], ['clap', 'EMOT', 'Celebrate_Clapping_Polite', 'round'],
  ['slump', 'IDL', 'Posture_Slumped_Loop', 'loop'], ['cry', 'EMOT', 'Sad_Crying', 'round'],
  // the street: coming down the shaft, the heap, getting up
  ['fall', 'BL', 'InAir_FallLarge', 'loop'], ['hero', 'MADE', 'hero', 'loop'], ['land_hero', 'MADE', 'land_hero', 'once'],
  ['sprawl_0', 'MADE', 'sprawl_0', 'loop'], ['sprawl_1', 'MADE', 'sprawl_1', 'loop'], ['sprawl_2', 'MADE', 'sprawl_2', 'loop'], ['sprawl_3', 'MADE', 'sprawl_3', 'loop'],
  ['getup_0', 'MADE', 'getup_0', 'once'], ['getup_1', 'MADE', 'getup_1', 'once'], ['getup_2', 'MADE', 'getup_2', 'once'], ['getup_3', 'MADE', 'getup_3', 'once'],
  ['sit_ground', 'MADE', 'sit_ground', 'loop'], ['dust', 'EMOT', 'Celebrate_DustShoulder', 'round'],
  // the podium
  ['backflip', 'EMOT', 'Sporty_Backflip', 'round'], ['bow', 'EMOT', 'Greet_Bow', 'round'], ['flex', 'EMOT', 'Sporty_Flex_Combo', 'round'], ['guns', 'EMOT', 'Celebrate_FingerGuns_Double', 'round'],
  ['kiss', 'EMOT', 'Affection_BlowKiss', 'round'], ['guitar', 'EMOT', 'Celebrate_AirGuitar', 'round'], ['chest', 'EMOT', 'Celebrate_BeatChest', 'round'], ['skitter', 'EMOT', 'Celebrate_AmpedSkitter', 'round'],
  ['spin', 'EMOT', 'Dance_Spin_Slick', 'round'], ['point', 'IDL', 'PointHand_Index_F', 'round'], ['look_up', 'IDL', 'Look_Up', 'round'], ['thumbs', 'EMOT', 'Happy_TwoThumbs_Bold', 'round'],
  ['wave', 'EMOT', 'Greet_Wave', 'round'], ['nod', 'EMOT', 'Happy_Nodding_Confident', 'round'], ['thumb', 'EMOT', 'Happy_ThumbsUp', 'round'], ['heart', 'EMOT', 'Celebrate_HandOnHeart', 'round'],
  // the heap's feelings
  ['facepalm', 'EMOT', 'Sad_Facepalm', 'round'], ['fist', 'EMOT', 'Angry_ShakeFist', 'round'], ['slowclap', 'EMOT', 'Taunt_SlowClap', 'round'], ['tantrum', 'EMOT', 'Angry_Tantrum', 'round'],
  ['shrug', 'EMOT', 'Sad_Shrug', 'round'], ['grumpy', 'IDL', 'ArmsFolded_Grumpy_Loop', 'loop'], ['headshake', 'IDL', 'HeadShake_Disappointed', 'round'], ['kick', 'IDL', 'Bored_KickGround', 'round'],
  ['thumbdown', 'EMOT', 'Sad_ThumbsDown', 'round'], ['tired', 'EMOT', 'Sad_Tired', 'round'],
  // the crowd
  ['film', 'IDL', 'UsePhone_OneHand_Video_Loop', 'loop'], ['photo', 'IDL', 'UsePhone_OneHand_Photo', 'round'], ['scared_l', 'IDL', 'Look_L_Scared', 'round'], ['scared_r', 'IDL', 'Look_R_Scared', 'round'],
  ['jump', 'BL', 'Jump_Idle', 'round'], ['wave_both', 'IDL', 'Wave_Double_Loop', 'loop'], ['wave_big', 'IDL', 'Wave_Large_Loop', 'loop'], ['folded', 'IDL', 'ArmsFolded_Casual_Loop', 'loop'],
  ['shift', 'IDL', 'WeightShift_L', 'round'], ['hips', 'IDL', 'HandsOnHips_Base_Loop', 'loop'],
  // the office: a bomb set down, an item picked up, and the same done on the run; running from a blast
  ['lay', 'MADE', 'lay', 'once'], ['pump', 'MADE', 'pump', 'once'],
  ['lay_run', 'OVER', 'Run_F:lay', 'loop'], ['lay_sprint', 'OVER', 'Sprint_F:lay', 'loop'],
  ['pump_run', 'OVER', 'Run_F:pump', 'loop'], ['pump_sprint', 'OVER', 'Sprint_F:pump', 'loop'],
  ['panic_run', 'OVER', 'Run_F:panic', 'loop'], ['panic_sprint', 'OVER', 'Sprint_F:panic', 'loop'],
  // lights out: the lamp carried in the left hand, hiding, sneaking, being it, the shock and the roar, the tag and the skip away, the lights coming back on
  ['lamp_idle', 'MADE', 'lamp_idle', 'loop'], ['lamp_walk', 'OVER', 'Walk_F:lamp', 'loop'], ['lamp_run', 'OVER', 'Run_F:lamp', 'loop'], ['lamp_sprint', 'OVER', 'Sprint_F:lamp', 'loop'],
  ['hide', 'MADE', 'hide', 'loop'], ['sneak', 'OVER', 'Crouch_FwdStrafeF:low', 'loop'],
  ['prowl', 'MADE', 'prowl', 'loop'], ['it_run', 'OVER', 'Run_F:it', 'loop'], ['it_sprint', 'OVER', 'Sprint_F:it', 'loop'],
  ['shock', 'MADE', 'shock', 'loop'], ['roar', 'MADE', 'roar', 'once'], ['roar_run', 'OVER', 'Run_F:roar', 'loop'], ['roar_sprint', 'OVER', 'Sprint_F:roar', 'loop'],
  ['tag', 'MADE', 'tag', 'once'], ['tag_run', 'OVER', 'Run_F:tag', 'loop'], ['tag_sprint', 'OVER', 'Sprint_F:tag', 'loop'],
  ['glee_run', 'OVER', 'Run_F:glee', 'loop'], ['glee_sprint', 'OVER', 'Sprint_F:glee', 'loop'],
  ['dazzled', 'MADE', 'dazzled', 'once'],
  // the arcade: flattened by a ball, thrown by a flipper, the relief after a near miss, the flipper fired (standing, in the dash, on the run), sliding down the tilted table
  ['splat', 'MADE', 'splat', 'loop'], ['windmill', 'MADE', 'windmill', 'loop'],
  ['phew', 'MADE', 'phew', 'once'], ['phew_run', 'OVER', 'Run_F:phew', 'loop'], ['phew_sprint', 'OVER', 'Sprint_F:phew', 'loop'],
  ['flip', 'MADE', 'flip', 'once'], ['flip_lunge', 'MADE', 'flip_lunge', 'once'], ['flip_run', 'OVER', 'Run_F:flip', 'loop'], ['flip_sprint', 'OVER', 'Sprint_F:flip', 'loop'],
  ['skid', 'MADE', 'skid', 'loop'],
  // the war room: the launcher on the right shoulder (Revelers.gs holds it there), carried, sighted, and tipped up at a locked plane
  ['arm_idle', 'MADE', 'arm_idle', 'loop'], ['arm_walk', 'OVER', 'Walk_F:arm', 'loop'], ['arm_run', 'OVER', 'Run_F:arm', 'loop'], ['arm_sprint', 'OVER', 'Sprint_F:arm', 'loop'],
  ['aim', 'MADE', 'aim', 'loop'], ['aim_run', 'OVER', 'Run_F:aim', 'loop'], ['aim_sprint', 'OVER', 'Sprint_F:aim', 'loop'],
  ['lock', 'MADE', 'lock', 'loop'], ['lock_run', 'OVER', 'Run_F:lock', 'loop'], ['lock_sprint', 'OVER', 'Sprint_F:lock', 'loop'],
  // the skatepark: riding and one push of the foot (Mixamo's, SKATE), and on the ride's feet the crouch before an ollie, the pop and
  // tuck in the air, the feet lifted off a flipping board, a hand to the board, the grind, the landing, arms out for balance, a fist up
  ['skate_ride', 'SKATE', 'Skateboarding', 'loop'], ['skate_push', 'SKATE', 'SkateboardingAndKickingForwardWithLeg', 'once'],
  ['skate_crouch', 'MADE', 'skate_crouch', 'once'], ['skate_air', 'MADE', 'skate_air', 'once'], ['skate_flip', 'MADE', 'skate_flip', 'loop'], ['skate_grab', 'MADE', 'skate_grab', 'loop'],
  ['skate_grind', 'MADE', 'skate_grind', 'loop'], ['skate_land', 'MADE', 'skate_land', 'once'], ['skate_balance', 'MADE', 'skate_balance', 'loop'], ['skate_cheer', 'MADE', 'skate_cheer', 'once'],
  // the dirt track: up on the pegs, wide open with the weight back, in the air nose up and nose down, soaking up a landing, sat fanning a stalled
  // engine, a kick to either side, reeling from one, a wobble with the feet off the pegs, a fist up, astride at the gate, and getting back on
  ['moto_ride', 'MADE', 'moto_ride', 'loop'], ['moto_open', 'MADE', 'moto_open', 'loop'], ['moto_air_up', 'MADE', 'moto_air_up', 'loop'], ['moto_air_down', 'MADE', 'moto_air_down', 'loop'],
  ['moto_land', 'MADE', 'moto_land', 'once'], ['moto_stall', 'MADE', 'moto_stall', 'loop'], ['moto_kick_l', 'MADE', 'moto_kick_l', 'once'], ['moto_kick_r', 'MADE', 'moto_kick_r', 'once'],
  ['moto_kicked_l', 'MADE', 'moto_kicked_l', 'once'], ['moto_kicked_r', 'MADE', 'moto_kicked_r', 'once'], ['moto_wobble', 'MADE', 'moto_wobble', 'loop'], ['moto_pump', 'MADE', 'moto_pump', 'once'],
  ['moto_gate', 'MADE', 'moto_gate', 'loop'], ['moto_mount', 'MADE', 'moto_mount', 'once'],
  // the floor that is lava: the jump (off the toes, the knees tucked, the arms out for a ledge), the two-footed stomp of a landing, the pull-up over a ledge (0..1 s is the whole of it), reeling from a knock
  ['lava_jump', 'MADE', 'lava_jump', 'once'], ['lava_stomp', 'MADE', 'lava_stomp', 'once'], ['lava_climb', 'MADE', 'lava_climb', 'once'], ['lava_reel', 'MADE', 'lava_reel', 'loop'],
];
const SKATE_DIR = path.join(OUT, 'skate');
const BORROWED = [['IDL', 'Base'], ['BL', 'Idle_Crouching'], ['BL', 'Crouch_FwdStrafeF'], ['BL', 'Crouch_FwdStrafeF_RM']];
const PACED = { walk: 'Walk_F_RM', run: 'Run_F_RM', sprint: 'Sprint_F_RM' };
const PACKS = { BL: 'ANIMATION_Base_Locomotion', IDL: 'ANIMATION_Idles', EMOT: 'ANIMATION_Emotes_And_Taunts' };
const TAKES = ['Masc', 'Femn'];
const TAR = path.join(process.env.SystemRoot || 'C:/Windows', 'System32', 'tar.exe');

function sourceGlbs(cache) {
  fs.mkdirSync(cache, { recursive: true });
  const wanted = [...CLIPS.filter(c => c[1] !== 'MADE' && c[1] !== 'OVER' && c[1] !== 'SKATE').map(c => [c[1], c[2]]), ...BORROWED, ...Object.values(PACED).map(n => ['BL', n])];
  const files = new Map(), fbx = [], listings = {};
  for (const [pack, name] of wanted) for (const take of TAKES) {
    const base = `A_MOD_${pack}_${name}_${take}`, file = path.join(cache, base + '.glb');
    files.set(`${pack}:${name}:${take}`, file);
    if (fs.existsSync(file)) continue;
    const zip = fs.readdirSync(source).filter(f => f.toLowerCase().startsWith(PACKS[pack].toLowerCase() + '_sourcefiles') && f.toLowerCase().endsWith('.zip')).sort().pop();
    if (!zip) throw new Error(`Owned pack missing: ${PACKS[pack]}_SourceFiles_*.zip in ${source}`);
    listings[zip] ??= execFileSync(TAR, ['-tf', path.join(source, zip)], { maxBuffer: 64 << 20 }).toString().split(/\r?\n/);
    const member = listings[zip].find(m => m.includes('/Sidekick/') && m.endsWith('/' + base + '.fbx'));
    if (!member) throw new Error(`${base}.fbx is not in ${zip}`);
    execFileSync(TAR, ['-xf', path.join(source, zip), '-C', cache, member]);
    fbx.push(path.join(cache, member));
  }
  if (fbx.length) console.log(`blender: ${fbx.length} clips`);
  for (let i = 0; i < fbx.length; i += 12) execFileSync(BLENDER, ['-b', '--python', BLENDER_CLIP, '--', cache, ...fbx.slice(i, i + 12)], { stdio: 'ignore' });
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
const nlerp = (a, b, t) => { const s = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0 ? -1 : 1; return q.norm([0, 1, 2, 3].map(c => a[c] + (s * b[c] - a[c]) * t)); };
const mixed = (x, y, w) => ({ local: x.local.map((r, j) => nlerp(r, y.local[j], w)), pelvis: v3.lerp(x.pelvis, y.pelvis, w) });
const smooth = (a, b, x) => { const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); };
const LEFT = [1, 0, 0], UP = [0, 1, 0], AHEAD = [0, 0, 1], SIDES = [['L', 1], ['R', -1]];

/** A pose taken in hand: joints turned in the body's own space (left +X, up +Y, ahead +Z), limbs pointed along directions. */
function shaping(rig, from) {
  const pose = { local: from.local.slice(), pelvis: from.pelvis.slice() }, J = n => rig.byName.get(n), pelvis = J('pelvis');
  const turn = (name, by) => { const w = forward(rig, pose), jt = J(name); pose.local[jt.j] = q.norm(q.mul(q.conj(w.r[jt.parent]), q.mul(by, w.r[jt.j]))); };
  const point = (name, toward, along) => { const w = forward(rig, pose); turn(name, between(v3.norm(v3.sub(w.p[J(toward).j], w.p[J(name).j])), v3.norm(along))); };
  const level = (name, pitch = 0) => { const w = forward(rig, pose), jt = J(name); pose.local[jt.j] = q.norm(q.mul(q.conj(w.r[jt.parent]), q.mul(axisAngle(LEFT, pitch), jt.rot))); };
  const lift = by => { const w = forward(rig, pose); pose.pelvis = v3.add(pose.pelvis, q.rotate(q.conj(w.r[pelvis.parent]), by)); };
  const stand = () => { const w = forward(rig, pose); lift([0, Math.max(...SIDES.map(([s]) => J('ankle_' + s).pos[1] - w.p[J('ankle_' + s).j][1])), 0]); };
  const limb = (upper, lower, end, side, a, b) => { point(upper + side, lower + side, a); point(lower + side, end + side, b); };
  return { pose, turn, point, level, lift, stand, world: () => forward(rig, pose), J,
    arm: (side, a, b) => limb('arm_upper_', 'arm_lower_', 'hand_', side, a, b), leg: (side, a, b) => limb('leg_upper_', 'leg_lower_', 'ankle_', side, a, b) };
}

// arms out for balance on bent knees; lean is -1..1, which arm rides high
function sliding(rig, base, lean) {
  const s = shaping(rig, base);
  s.turn('spine_0', axisAngle(LEFT, 0.3)); s.turn('spine_1', axisAngle(AHEAD, -0.16 * lean)); s.turn('spine_2', axisAngle(UP, 0.12 * lean)); s.turn('neck_0', axisAngle(LEFT, -0.26));
  for (const [side, x] of SIDES) {
    const high = 0.34 * lean * x;
    s.leg(side, [0.3 * x, -0.82, 0.48 + 0.08 * lean * x], [0.1 * x, -0.9, -0.42]); s.level('ankle_' + side);
    s.arm(side, [0.8 * x, -0.38 + high * 1.4, 0.26], [0.72 * x, 0.1 + high * 2.4, 0.6]);
  }
  s.stand();
  return s.pose;
}
// sat on a bench, knees up, hands by the knees; the origin is the bench under the hips, the feet a shin below it
function sitting(rig, base, sway, cheer) {
  const s = shaping(rig, base);
  s.turn('pelvis', axisAngle(LEFT, -0.22));
  s.turn('spine_0', axisAngle(LEFT, 0.2)); s.turn('spine_1', axisAngle(LEFT, 0.14)); s.turn('spine_1', axisAngle(AHEAD, -0.05 * sway)); s.turn('neck_0', axisAngle(LEFT, -0.1));
  for (const [side, x] of SIDES) {
    s.leg(side, [0.2 * x, 0.34, 0.92], [0.04 * x, -0.82, 0.57]); s.level('ankle_' + side, -0.2);
    if (cheer) { const wave = 0.3 * sway * x; s.arm(side, [0.5 * x, 0.84, 0.15], [0.22 * x + wave, 0.95, 0.1]); }
    else s.arm(side, [0.34 * x, -0.5, 0.8], [-0.08 * x, 0.06 + 0.04 * sway * x, 1]);
  }
  const w = s.world(), pelvis = w.p[s.J('pelvis').j];
  s.lift([-pelvis[0], 0.13 - pelvis[1], -pelvis[2] - 0.05]);
  return s.pose;
}
// the shove: thrown forward onto the left foot, both hands out
function lunging(rig, base) {
  const s = shaping(rig, base);
  s.turn('spine_0', axisAngle(LEFT, 0.34)); s.turn('spine_1', axisAngle(LEFT, 0.16)); s.turn('neck_0', axisAngle(LEFT, -0.34));
  s.leg('L', [0.1, -0.7, 0.71], [0.05, -0.98, -0.18]); s.level('ankle_L');
  s.leg('R', [-0.12, -0.84, -0.53], [-0.05, -0.74, -0.67]); s.level('ankle_R', 0.6);
  for (const [side, x] of SIDES) { s.arm(side, [0.2 * x, 0.2, 0.96], [0.02 * x, 0.34, 0.94]); s.turn('hand_' + side, axisAngle(LEFT, -0.7)); }
  s.lift([0, 0, 0.2]);
  const w = s.world();
  s.lift([0, s.J('ankle_L').pos[1] - w.p[s.J('ankle_L').j][1], 0]);
  return s.pose;
}
// falling: limbs thrown wide, one side up as the other comes down
function flailing(rig, base, lean) {
  const s = shaping(rig, base);
  s.turn('spine_1', axisAngle(LEFT, -0.22)); s.turn('spine_1', axisAngle(AHEAD, 0.12 * lean)); s.turn('neck_0', axisAngle(LEFT, -0.25));
  for (const [side, x] of SIDES) {
    const up = lean * x;
    s.arm(side, [0.78 * x, 0.25 + 0.5 * up, 0.25], [0.5 * x, 0.6 + 0.4 * up, 0.5 - 0.3 * up]);
    s.leg(side, [0.36 * x, -0.82, 0.1 + 0.5 * up], [0.22 * x, -0.72, -0.55 + 0.45 * up]);
  }
  return s.pose;
}
// coming down the shaft feet first: a fist up, a knee up, the other arm thrown back
function diving(rig, base, sway) {
  const s = shaping(rig, base);
  s.turn('spine_0', axisAngle(LEFT, 0.12)); s.turn('spine_2', axisAngle(UP, 0.2 + 0.06 * sway)); s.turn('neck_0', axisAngle(LEFT, 0.3));
  s.arm('R', [-0.18, 0.97, 0.12 + 0.05 * sway], [-0.05, 1, 0.1]);
  s.arm('L', [0.45, -0.75, -0.45 - 0.08 * sway], [0.4, -0.85, -0.3]);
  s.leg('L', [0.12, -0.25, 0.95], [0.08, -0.95, -0.25 + 0.1 * sway]);
  s.leg('R', [-0.1, -0.97, -0.2 - 0.06 * sway], [-0.08, -0.85, -0.5]);
  return s.pose;
}
// the landing on three points: a knee and a fist down, the other arm flung back; look 0..1 raises the head
function touchdown(rig, base, look) {
  const s = shaping(rig, base);
  s.turn('pelvis', axisAngle(LEFT, 0.35)); s.turn('spine_0', axisAngle(LEFT, 0.25)); s.turn('spine_1', axisAngle(LEFT, 0.2)); s.turn('neck_0', axisAngle(LEFT, 0.45 - 0.95 * look));
  s.leg('L', [0.28, -0.1, 0.95], [0.05, -0.99, 0.1]); s.level('ankle_L');
  s.leg('R', [-0.2, -0.95, 0.1], [-0.05, -0.15, -0.99]); s.level('ankle_R', 1.2);
  s.arm('R', [-0.15, -0.8, 0.55], [-0.05, -0.97, 0.25]);
  s.arm('L', [0.75, 0.25, -0.6], [0.6, 0.5, -0.6]);
  s.stand();
  return s.pose;
}
// a lying or kneeling pose put on the ground: the lowest of the joints named at this height, the body over the origin
function settle(s, low, height) {
  const w = s.world(), P = n => w.p[s.J(n).j], mid = ['head', 'pelvis', 'ankle_L', 'ankle_R'].map(P);
  s.lift([-mid.reduce((sum, p) => sum + p[0], 0) / 4, height - Math.min(...low.map(n => P(n)[1])), -mid.reduce((sum, p) => sum + p[2], 0) / 4]);
}
// flat out on the street: 0 face down, 1 on the back, 2 curled on a side, 3 on the face with the knees under
function sprawled(rig, base, kind, stir) {
  const s = shaping(rig, base), d = 0.05 * stir;
  if (kind === 0) {
    s.turn('pelvis', axisAngle(LEFT, 1.52)); s.turn('neck_0', axisAngle(AHEAD, 0.5)); s.turn('head', axisAngle(AHEAD, 0.6 + d));
    s.arm('L', [0.75, 0.03, 0.65], [0.25, 0.03, 0.96 + d]); s.arm('R', [-0.97, 0.03, -0.1], [-0.55, 0.02, -0.83 + d]);
    s.leg('L', [0.36, 0, -0.93], [0.22, 0.04, -0.97]); s.leg('R', [-0.16, 0, -0.98], [-0.5, 0.2 + d, -0.84]);
    for (const [side] of SIDES) s.level('ankle_' + side, 2.9);
    settle(s, ['pelvis'], 0.13);
  } else if (kind === 1) {
    s.turn('pelvis', axisAngle(LEFT, -1.5)); s.turn('head', axisAngle(AHEAD, 0.5 + d));
    s.arm('L', [0.6, 0.03, -0.8], [0.15, 0.04, -0.99]); s.arm('R', [-0.92, 0.03, -0.3 + d], [-0.75, 0.05, 0.6]);
    s.leg('L', [0.3, 0.02, 0.95], [0.34, 0, 0.94]); s.leg('R', [-0.2, 0.62, 0.76], [-0.12, -0.6, 0.79 + d]); s.level('ankle_R');
    settle(s, ['pelvis'], 0.11);
  } else if (kind === 2) {
    s.turn('pelvis', axisAngle(AHEAD, 1.5)); s.turn('spine_0', axisAngle(UP, 0.3)); s.turn('spine_1', axisAngle(UP, 0.25)); s.turn('neck_0', axisAngle(UP, 0.3 + d));
    s.leg('R', [0.75, 0, 0.66], [0.9, 0, -0.44]); s.leg('L', [0.45, -0.2, 0.87], [0.85, -0.02, -0.52 + d]);
    s.arm('R', [-0.3, 0, 0.95], [-0.8, 0.02, 0.6]); s.arm('L', [-0.1, -0.5, 0.86], [0.3, -0.6, 0.74 + d]);
    settle(s, ['pelvis'], 0.17);
  } else {
    s.turn('pelvis', axisAngle(LEFT, 2.15)); s.turn('spine_1', axisAngle(LEFT, -0.15)); s.turn('neck_0', axisAngle(LEFT, -0.95)); s.turn('head', axisAngle(UP, 0.5 + d));
    for (const [side, x] of SIDES) {
      s.leg(side, [0.14 * x, -0.97, 0.2], [0.06 * x, -0.08, -0.99]); s.level('ankle_' + side, 2.9);
      s.arm(side, [0.4 * x, -0.3, -0.87], [0.3 * x, -0.02, -0.95 + d * x]);
    }
    settle(s, ['leg_lower_L', 'leg_lower_R'], 0.07);
  }
  return s.pose;
}
// half way up from a sprawl: sat up with the hands behind (from the back), else on hands and knees
function propped(rig, base, kind) {
  const s = shaping(rig, base);
  if (kind === 1) {
    s.turn('pelvis', axisAngle(LEFT, -0.35)); s.turn('spine_0', axisAngle(LEFT, 0.2)); s.turn('neck_0', axisAngle(LEFT, 0.2));
    for (const [side, x] of SIDES) { s.leg(side, [0.2 * x, 0.45, 0.87], [0.05 * x, -0.58, 0.81]); s.level('ankle_' + side); s.arm(side, [0.3 * x, -0.75, -0.6], [0.2 * x, -0.9, -0.4]); }
    settle(s, ['pelvis'], 0.12);
  } else {
    s.turn('pelvis', axisAngle(LEFT, 1.3)); s.turn('neck_0', axisAngle(LEFT, -0.5));
    for (const [side, x] of SIDES) { s.leg(side, [0.12 * x, -0.98, 0.15], [0.05 * x, -0.06, -0.99]); s.level('ankle_' + side, 2.9); s.arm(side, [0.12 * x, -0.97, 0.2], [0.1 * x, -0.99, 0.1]); }
    settle(s, ['leg_lower_L', 'leg_lower_R'], 0.07);
  }
  return s.pose;
}
// sat on the street with the knees up, the forearms on them and the head hanging
function dejected(rig, base, sway) {
  const s = shaping(rig, base);
  s.turn('pelvis', axisAngle(LEFT, -0.25)); s.turn('spine_0', axisAngle(LEFT, 0.35)); s.turn('spine_1', axisAngle(LEFT, 0.3)); s.turn('neck_0', axisAngle(LEFT, 0.45)); s.turn('head', axisAngle(UP, 0.3 * sway));
  for (const [side, x] of SIDES) { s.leg(side, [0.22 * x, 0.5, 0.84], [0.05 * x, -0.6, 0.8]); s.level('ankle_' + side, -0.15); s.arm(side, [0.25 * x, -0.35, 0.9], [-0.35 * x, -0.25, 0.9]); }
  settle(s, ['pelvis'], 0.12);
  return s.pose;
}
// what the body above the hips does over a stride it is given: 'lay' stoops and sets a thing down by the right foot,
// 'pump' punches the right fist up, 'panic' throws both arms up and looks back over a shoulder; sway is -1..1
function carried(rig, from, kind, sway) {
  const s = shaping(rig, from);
  if (kind === 'lay') {
    s.turn('spine_0', axisAngle(LEFT, 0.6)); s.turn('spine_1', axisAngle(LEFT, 0.45)); s.turn('spine_2', axisAngle(LEFT, 0.2)); s.turn('neck_0', axisAngle(LEFT, -0.45));
    s.arm('R', [-0.22, -0.85, 0.48], [-0.08, -0.97, 0.22]); s.arm('L', [0.6, -0.05, -0.8], [0.5, 0.35, -0.79]);
  } else if (kind === 'pump') {
    s.turn('spine_1', axisAngle(LEFT, -0.16)); s.turn('neck_0', axisAngle(LEFT, -0.2));
    s.arm('R', [-0.3, 0.93, 0.2], [-0.12, 0.99, 0.05 + 0.08 * sway]);
  } else if (kind === 'panic') {
    s.turn('spine_1', axisAngle(LEFT, -0.14)); s.turn('spine_2', axisAngle(UP, 0.3 * sway)); s.turn('neck_0', axisAngle(UP, 0.5 * sway)); s.turn('head', axisAngle(UP, 0.55 * sway));
    for (const [side, x] of SIDES) { const up = sway * x; s.arm(side, [0.5 * x, 0.84, 0.12 + 0.3 * up], [0.18 * x - 0.4 * up * x, 0.96, 0.1 - 0.25 * up]); }
  } else if (kind === 'lamp') {
    s.arm('L', [0.3, -0.7, 0.52], [-0.06, 0.36 + 0.05 * sway, 0.93]);
  } else if (kind === 'low') {
    s.turn('neck_0', axisAngle(UP, 0.22 * sway)); s.turn('head', axisAngle(UP, 0.2 * sway));
    s.arm('L', [0.24, -0.86, 0.3], [-0.42, -0.2 + 0.03 * sway, 0.84]); s.arm('R', [-0.24, -0.84, 0.34], [0.46, -0.08 + 0.03 * sway, 0.82]);
  } else if (kind === 'it') {
    s.turn('spine_0', axisAngle(LEFT, 0.2)); s.turn('spine_1', axisAngle(LEFT, 0.14)); s.turn('neck_0', axisAngle(LEFT, -0.3));
    s.arm('R', [-0.26, 0.04 + 0.08 * sway, 0.95], [-0.02 + 0.14 * sway, 0.22, 0.97]); s.turn('hand_R', axisAngle(LEFT, -0.5));
    s.arm('L', [0.52, -0.68, 0.28], [0.3, -0.06, 0.95]);
  } else if (kind === 'roar') {
    s.turn('spine_1', axisAngle(LEFT, -0.26)); s.turn('spine_2', axisAngle(LEFT, -0.12)); s.turn('neck_0', axisAngle(LEFT, -0.3)); s.turn('head', axisAngle(LEFT, -0.16));
    for (const [side, x] of SIDES) s.arm(side, [0.86 * x, -0.18, -0.12], [0.74 * x, 0.62 + 0.06 * sway * x, 0.22]);
  } else if (kind === 'tag') {
    s.turn('spine_1', axisAngle(LEFT, 0.16)); s.turn('spine_2', axisAngle(UP, 0.5)); s.turn('neck_0', axisAngle(UP, -0.3));
    s.arm('R', [0.05, 0.08, 1], [0.34, 0.1, 0.94]); s.turn('hand_R', axisAngle(LEFT, -0.6));
    s.arm('L', [0.42, -0.84, -0.2], [0.2, -0.4, 0.89]);
  } else if (kind === 'glee') {
    s.turn('spine_1', axisAngle(LEFT, -0.12)); s.turn('spine_1', axisAngle(AHEAD, -0.1 * sway)); s.turn('neck_0', axisAngle(LEFT, -0.16));
    for (const [side, x] of SIDES) { const up = 0.5 + 0.5 * sway * x; s.arm(side, v3.lerp([0.36 * x, -0.48, 0.5], [0.32 * x, 0.86, 0.2], up), v3.lerp([0.1 * x, 0.62, 0.76], [0.1 * x, 1, 0.06], up)); }
  } else if (kind === 'phew') {
    const wipe = 0.5 + 0.5 * sway;
    s.turn('spine_0', axisAngle(LEFT, 0.14)); s.turn('spine_1', axisAngle(LEFT, 0.12)); s.turn('neck_0', axisAngle(LEFT, 0.2)); s.turn('head', axisAngle(UP, -0.25 + 0.5 * wipe));
    s.arm('R', [-0.4, 0.42, 0.8], v3.lerp([0.78, 0.6, 0.16], [0.2, 0.72, 0.5], wipe));
    s.arm('L', [0.3, -0.92, 0.1], [0.24, -0.9, 0.3]);
  } else if (kind === 'flip') {
    s.turn('spine_1', axisAngle(LEFT, -0.1)); s.turn('spine_2', axisAngle(UP, 0.42)); s.turn('neck_0', axisAngle(UP, -0.3));
    s.arm('R', [-0.16, 0.62, 0.77], [-0.02, 0.86, 0.5 + 0.06 * sway]);
    s.arm('L', [0.52, -0.66, -0.54], [0.4, -0.2, -0.9]);
  } else if (kind === 'arm') {
    s.arm('R', [-0.25, -0.75, 0.6], [-0.1, 0.85, 0.5]);
  } else if (kind === 'aim') {
    s.turn('spine_2', axisAngle(UP, -0.28)); s.turn('neck_0', axisAngle(UP, 0.2)); s.turn('head', axisAngle(AHEAD, -0.16));
    s.arm('R', [-0.25, -0.75, 0.6], [-0.1, 0.85, 0.5]); s.arm('L', [-0.35, -0.25, 0.9], [-0.55, 0.3 + 0.02 * sway, 0.75]);
  } else if (kind === 'lock') {
    s.turn('spine_1', axisAngle(LEFT, -0.24)); s.turn('spine_2', axisAngle(LEFT, -0.14)); s.turn('spine_2', axisAngle(UP, -0.28)); s.turn('neck_0', axisAngle(LEFT, -0.3));
    s.arm('R', [-0.25, -0.5, 0.82], [-0.1, 0.92, 0.38]); s.arm('L', [-0.35, 0.12, 0.93], [-0.5, 0.62 + 0.02 * sway, 0.6]);
  } else throw new Error('no way to carry ' + kind);
  return s.pose;
}
// flattened: on the back, arms and legs thrown out in a star
function splatted(rig, base, stir) {
  const s = shaping(rig, base), d = 0.04 * stir;
  s.turn('pelvis', axisAngle(LEFT, -1.52)); s.turn('head', axisAngle(AHEAD, 0.3 * stir));
  for (const [side, x] of SIDES) {
    s.arm(side, [0.86 * x, 0.02, -0.5 + d * x], [0.8 * x, 0.02, -0.6 - d * x]);
    s.leg(side, [0.46 * x, 0.02, 0.89], [0.5 * x, 0.02, 0.87 + d * x]);
  }
  settle(s, ['pelvis'], 0.11);
  return s.pose;
}
// thrown into the air: the arms going round like sails, one a half turn behind the other, the legs pedalling; part is 0..1 of a turn
function windmilling(rig, base, part) {
  const s = shaping(rig, base), a = 2 * Math.PI * part;
  s.turn('spine_1', axisAngle(LEFT, -0.24)); s.turn('spine_2', axisAngle(AHEAD, 0.14 * Math.sin(a))); s.turn('neck_0', axisAngle(LEFT, -0.2));
  for (const [side, x] of SIDES) {
    const at = a + (x > 0 ? 0 : Math.PI), lag = at - 0.5;
    s.arm(side, [0.42 * x, Math.sin(at), Math.cos(at)], [0.3 * x, Math.sin(lag), Math.cos(lag)]);
    s.leg(side, [0.24 * x, -0.86, 0.45 * Math.sin(at)], [0.16 * x, -0.72, -0.5 + 0.4 * Math.cos(at)]);
  }
  return s.pose;
}
// down the tilted table on its backside: leant back, the legs out ahead, the arms up; sway -1..1 is which arm is higher
function skidding(rig, base, sway) {
  const s = shaping(rig, base);
  s.turn('pelvis', axisAngle(LEFT, -0.5)); s.turn('spine_0', axisAngle(LEFT, 0.16)); s.turn('spine_1', axisAngle(AHEAD, 0.1 * sway)); s.turn('neck_0', axisAngle(LEFT, 0.34));
  for (const [side, x] of SIDES) {
    const up = sway * x;
    s.leg(side, [0.24 * x, 0.16 + 0.1 * up, 0.96], [0.12 * x, -0.2 - 0.12 * up, 0.97]); s.level('ankle_' + side, -0.5);
    s.arm(side, [0.7 * x, 0.6 + 0.25 * up, -0.2], [0.5 * x, 0.84, 0.14 + 0.3 * up]);
  }
  settle(s, ['pelvis'], 0.12);
  return s.pose;
}
/** A pose put back on the ground: the lower ankle at the height it stands at. */
function grounded(rig, pose) { const s = shaping(rig, pose); s.stand(); return s.pose; }
// a current through the body: every limb thrown out stiff, up on the toes; twitch -1..1 is which way it jerks
function shocked(rig, base, twitch) {
  const s = shaping(rig, base), d = 0.16 * twitch;
  s.turn('spine_1', axisAngle(LEFT, -0.28)); s.turn('spine_2', axisAngle(AHEAD, 0.12 * twitch)); s.turn('neck_0', axisAngle(LEFT, -0.34)); s.turn('head', axisAngle(AHEAD, -0.22 * twitch));
  for (const [side, x] of SIDES) {
    s.arm(side, [0.82 * x, 0.34 + d * x, 0.12], [0.62 * x, 0.72 - d * x, 0.2 + d]);
    s.leg(side, [0.3 * x, -0.94, 0.08 + d * x], [0.26 * x, -0.96, -0.06]); s.level('ankle_' + side, 0.5);
  }
  s.stand();
  return s.pose;
}
// the tag: a step onto the left foot and the free hand slapped out ahead
function tagging(rig, base) {
  const s = shaping(rig, carried(rig, base, 'tag', 0));
  s.leg('L', [0.1, -0.78, 0.62], [0.05, -0.98, -0.14]); s.level('ankle_L');
  s.leg('R', [-0.12, -0.88, -0.46], [-0.05, -0.8, -0.6]); s.level('ankle_R', 0.5);
  s.lift([0, 0, 0.16]);
  const w = s.world();
  s.lift([0, s.J('ankle_L').pos[1] - w.p[s.J('ankle_L').j][1], 0]);
  return s.pose;
}
// the lights come back on: the head thrown up at them, the free hand over the eyes, the lamp let hang; sway -1..1 turns the head
function dazzled(rig, base, sway) {
  const s = shaping(rig, base);
  s.turn('spine_1', axisAngle(LEFT, -0.16)); s.turn('neck_0', axisAngle(LEFT, -0.36)); s.turn('head', axisAngle(LEFT, -0.22)); s.turn('head', axisAngle(UP, 0.2 * sway));
  s.arm('R', [-0.42, 0.5, 0.72], [0.62, 0.62 + 0.04 * sway, 0.3]);
  s.arm('L', [0.26, -0.92, 0.06], [0.14, -0.9, 0.36]);
  return s.pose;
}
// the head's turns over a long idle: [when (a fraction of the loop), to the left (radians), down]
const LOOKS = [[0, 0, 0], [0.1, 0.55, 0.04], [0.26, 0.55, 0.04], [0.36, 0, 0], [0.52, -0.5, -0.08], [0.66, -0.5, -0.08], [0.76, 0, 0.12], [0.86, 0, 0.12], [0.94, 0, 0], [1, 0, 0]];
function looking(rig, pose, part) {
  let k = 0;
  while (k < LOOKS.length - 2 && part >= LOOKS[k + 1][0]) k++;
  const a = LOOKS[k], b = LOOKS[k + 1], w = smooth(a[0], b[0], part), yaw = a[1] + (b[1] - a[1]) * w, pitch = a[2] + (b[2] - a[2]) * w;
  const s = shaping(rig, pose);
  for (const [name, share] of [['spine_2', 0.2], ['neck_0', 0.3], ['head', 0.5]]) { s.turn(name, axisAngle(UP, yaw * share)); s.turn(name, axisAngle(LEFT, pitch * share)); }
  return s.pose;
}

/** A limb of two bones bent so that its end is at a point (as near as it reaches), in the plane it is already bent in. */
function reach(s, upper, lower, end, target) {
  const w = s.world(), H = w.p[s.J(upper).j], K = w.p[s.J(lower).j], A = w.p[s.J(end).j];
  const l1 = v3.len(v3.sub(K, H)), l2 = v3.len(v3.sub(A, K)), to = v3.sub(target, H), axis = v3.norm(to);
  const d = Math.min(Math.max(v3.len(to), Math.abs(l1 - l2) + 1e-3), l1 + l2 - 1e-3), along = (l1 * l1 - l2 * l2 + d * d) / (2 * d), out = Math.sqrt(Math.max(l1 * l1 - along * along, 0));
  let pole = v3.sub(v3.sub(K, H), v3.scale(axis, v3.dot(v3.sub(K, H), axis)));
  if (v3.len(pole) < 1e-5) pole = AHEAD;
  const knee = v3.add(H, v3.add(v3.scale(axis, along), v3.scale(v3.norm(pole), out)));
  s.point(upper, lower, v3.sub(knee, H)); s.point(lower, end, v3.sub(v3.add(H, v3.scale(axis, d)), knee));
}
/** The two Mixamo clips on the rig and on the board: { ride, push }, each { dur, at(t) -> pose }. */
function skating(rig, cache) {
  const joints = { name: rig.joints.map(jt => jt.name), parentOf: rig.joints.map(jt => jt.parent), rest: rig.joints.map(jt => ({ r: jt.rot, p: jt.pos })) };
  const names = CLIPS.filter(c => c[1] === 'SKATE').map(c => c[2]), got = mixamoClips(joints, names, RATE, { dirs: [SKATE_DIR], cache, blender: BLENDER });
  const J = n => rig.byName.get(n).j, frame = (rec, f) => ({ local: rec.rots.map(r => Array.from(r.subarray(f * 4, f * 4 + 4))), pelvis: Array.from(rec.pelvisT.subarray(f * 3, f * 3 + 3)) });
  const ride = got.get(names[0]);
  // how high the deck is under the front foot, over the ride
  let deck = -rig.byName.get('ankle_L').pos[1];
  for (let f = 0; f < ride.frames; f++) deck += forward(rig, frame(ride, f)).p[J('ankle_L')][1] / ride.frames;
  const boarded = rec => {
    const first = forward(rig, frame(rec, 0)), from = first.p[J('ankle_L')];
    const middle = [0, 2].map(c => ['ankle_L', 'ball_L', 'ankle_R', 'ball_R'].reduce((sum, n) => sum + first.p[J(n)][c] / 4, 0));
    const poses = Array.from({ length: rec.frames }, (_, f) => { const s = shaping(rig, frame(rec, f)), at = s.world().p[J('ankle_L')]; s.lift([-(at[0] - from[0] + middle[0]), -deck, -(at[2] - from[2] + middle[1])]); return s.pose; });
    return { dur: rec.dur, at: t => { const x = Math.min(Math.max(t, 0), rec.dur) * RATE, f = Math.min(Math.floor(x), rec.frames - 2); return mixed(poses[f], poses[f + 1], Math.min(x - f, 1)); } };
  };
  console.log(`skate: the deck ${(deck * 100).toFixed(1)} cm under the soles; ${names.map(n => `${n} ${got.get(n).frames} frames`).join(', ')}`);
  return { ride: boarded(ride), push: boarded(got.get(names[1])) };
}
/** A skating pose taken in hand: the hips moved by sink, each ankle brought back to where it stood on the deck (or feet[side] away from there), and the hips' own frame to shape the rest in. */
function skater(rig, from, sink, feet = {}) {
  const s = shaping(rig, from), w0 = s.world();
  const held = SIDES.map(([side]) => ({ side, at: v3.add(w0.p[s.J('ankle_' + side).j], feet[side] || [0, 0, 0]), turn: w0.r[s.J('ankle_' + side).j] }));
  s.lift(sink);
  for (const h of held) { reach(s, 'leg_upper_' + h.side, 'leg_lower_' + h.side, 'ankle_' + h.side, h.at); const jt = s.J('ankle_' + h.side); s.pose.local[jt.j] = q.norm(q.mul(q.conj(s.world().r[jt.parent]), h.turn)); }
  const pelvis = s.J('pelvis'), faces = q.rotate(q.mul(s.world().r[pelvis.j], q.conj(pelvis.rot)), AHEAD), ahead = v3.norm([faces[0], 0, faces[2]]), left = v3.cross(UP, ahead);
  return { s, way: (x, y, z) => v3.add(v3.add(v3.scale(left, x), [0, y, 0]), v3.scale(ahead, z)), bend: (name, angle) => s.turn(name, axisAngle(left, angle)) };
}
// the skater's moves on the ride's feet; the board's nose is +Z, the front foot the left; sway is -1..1
function skated(rig, ride, kind, sway = 0) {
  const d = 0.12 * sway;
  if (kind === 'crouch' || kind === 'land') {
    const deep = kind === 'land', k = skater(rig, ride, [0, deep ? -0.19 : -0.14, 0]);
    k.bend('spine_0', deep ? 0.4 : 0.3); k.bend('spine_1', 0.22); k.bend('neck_0', deep ? -0.42 : -0.34);
    for (const [side, x] of SIDES) k.s.arm(side, deep ? k.way(0.62 * x, -0.42, 0.55) : k.way(0.5 * x, -0.6, 0.4), deep ? k.way(0.5 * x, -0.08, 0.82) : k.way(0.34 * x, -0.25, 0.88));
    return k.s.pose;
  }
  if (kind === 'pop') {
    const k = skater(rig, ride, [0, 0.1, 0], { L: [0, 0.1, 0.02] });
    k.bend('spine_1', -0.08); k.s.arm('L', [0.3, 0.5, 0.8], [0.2, 0.75, 0.6]); k.s.arm('R', [-0.35, 0.55, -0.75], [-0.25, 0.8, -0.5]);
    return k.s.pose;
  }
  if (kind === 'tuck' || kind === 'flip') {
    const off = kind === 'flip', k = skater(rig, ride, [0, off ? -0.03 : -0.13, 0], off ? { L: [0.02, 0.2, 0.05], R: [0.02, 0.2, -0.05] } : {});
    k.bend('spine_0', 0.2); k.bend('neck_0', -0.15);
    k.s.arm('L', [0.25, 0.22 + d, 0.94], [0.15, 0.45 + d, 0.88]); k.s.arm('R', [-0.35, 0.32 - d, -0.88], [-0.2, 0.6 - d, -0.77]);
    return k.s.pose;
  }
  if (kind === 'grab') {
    const k = skater(rig, ride, [0, -0.3, 0]);
    k.bend('spine_0', 0.45); k.bend('spine_1', 0.35); k.bend('spine_2', 0.15); k.bend('neck_0', -0.5);
    reach(k.s, 'arm_upper_R', 'arm_lower_R', 'hand_R', [-0.2, 0.03, -0.04]);
    k.s.arm('L', [0.2, 0.72 + d, 0.65], [0.1, 0.9, 0.4 + d]);
    return k.s.pose;
  }
  if (kind === 'grind') {
    const k = skater(rig, ride, [0, -0.1, 0]);
    k.bend('spine_0', 0.16); k.s.turn('spine_1', axisAngle(AHEAD, 0.1 * sway));
    k.s.arm('L', [0.15, 0.1 + 2 * d, 0.98], [0.1, 0.24 + 2 * d, 0.96]); k.s.arm('R', [-0.15, 0.1 - 2 * d, -0.98], [-0.1, 0.24 - 2 * d, -0.96]);
    return k.s.pose;
  }
  const s = shaping(rig, ride);
  if (kind === 'balance') {
    s.turn('spine_1', axisAngle(AHEAD, 0.08 * sway));
    s.arm('L', [0.2, 0.15 + 2.5 * d, 0.95], [0.15, 0.3 + 3 * d, 0.92]); s.arm('R', [-0.2, 0.15 - 2.5 * d, -0.95], [-0.15, 0.3 - 3 * d, -0.92]);
  } else if (kind === 'cheer') {
    s.turn('neck_0', axisAngle(LEFT, -0.2));
    s.arm('R', [-0.3, 0.93, -0.15], [-0.12, 0.99, -0.05 + 0.6 * d]);
  } else throw new Error('no skating ' + kind);
  return s.pose;
}

// ---- the dirt track. The bike's measures, in its own metres (Code/MotoUnit.gs's MotoBike): the top of a foot peg and a grip, on the left.
const MOTO = { peg: [0.2, 0.376, -0.11], grip: [0.33, 1.18, 0.24] };
/**
 * A rider on the bike. o.hips is where the pelvis is; tilt and bend lean the hips and the spine forward, sway leans
 * the spine to the right, twist and yaw turn the chest and the whole body to the left, neck, look and nod are the
 * head's. A foot stands on its peg and a hand holds its grip unless o.feet / o.hands say otherwise for its side:
 * { at } is where the ankle or the wrist goes (toe: how far the toes point down), { free: [upper, lower] } points
 * the limb.
 */
function astride(rig, base, o) {
  const s = shaping(rig, base), J = s.J, tilt = o.tilt ?? 0.25, bend = o.bend ?? 0.55, sole = J('ankle_L').pos[1] + 0.012;
  s.turn('pelvis', axisAngle(LEFT, tilt));
  s.turn('spine_0', axisAngle(LEFT, bend * 0.4)); s.turn('spine_1', axisAngle(LEFT, bend * 0.35)); s.turn('spine_2', axisAngle(LEFT, bend * 0.25));
  if (o.sway) { s.turn('spine_0', axisAngle(AHEAD, o.sway * 0.5)); s.turn('spine_1', axisAngle(AHEAD, o.sway * 0.5)); }
  if (o.twist) s.turn('spine_2', axisAngle(UP, o.twist));
  s.turn('neck_0', axisAngle(LEFT, o.neck ?? -0.7 * (tilt + bend)));
  if (o.look) { s.turn('neck_0', axisAngle(UP, o.look * 0.4)); s.turn('head', axisAngle(UP, o.look * 0.6)); }
  if (o.nod) s.turn('head', axisAngle(LEFT, o.nod));
  if (o.yaw) s.turn('pelvis', axisAngle(UP, o.yaw));
  s.lift(v3.sub(o.hips, s.world().p[J('pelvis').j]));
  for (const [side, x] of SIDES) {
    const foot = o.feet?.[side] ?? {}, hand = o.hands?.[side] ?? {};
    if (foot.free) s.leg(side, ...foot.free);
    else {
      s.leg(side, [0.25 * x, -0.3, 0.92], [0.05 * x, -0.95, -0.3]);
      reach(s, 'leg_upper_' + side, 'leg_lower_' + side, 'ankle_' + side, foot.at ?? [MOTO.peg[0] * x, MOTO.peg[1] + sole, MOTO.peg[2] - 0.08]);
      s.level('ankle_' + side, foot.toe ?? 0);
    }
    if (hand.free) s.arm(side, ...hand.free);
    else {
      s.arm(side, [0.7 * x, -0.1, 0.5], [-0.1 * x, -0.5, 0.8]);
      reach(s, 'arm_upper_' + side, 'arm_lower_' + side, 'hand_' + side, hand.at ?? [MOTO.grip[0] * x, MOTO.grip[1] + 0.03, MOTO.grip[2] - 0.04]);
    }
  }
  return s.pose;
}
/** The rider's poses; sway is -1..1 (a bob, a wave, which way the head is turned). */
function riding(rig, base, kind, sway = 0) {
  const d = 0.012 * sway, ground = rig.byName.get('ankle_L').pos[1];
  if (kind === 'ride') return astride(rig, base, { hips: [0, 1.13 + d, -0.24], tilt: 0.3, bend: 0.5, nod: -0.15 });
  if (kind === 'open') return astride(rig, base, { hips: [0, 0.99 + d, -0.44], tilt: 0.4, bend: 0.6 });
  if (kind === 'air_up') return astride(rig, base, { hips: [0, 1 + d, -0.5], tilt: 0.1, bend: 0.4, neck: -0.2 });
  if (kind === 'air_down') return astride(rig, base, { hips: [0, 1.2 + d, -0.12], tilt: 0.4, bend: 0.5, nod: -0.2 });
  if (kind === 'land') return astride(rig, base, { hips: [0, 0.95, -0.4], tilt: 0.45, bend: 0.45, nod: -0.25 });
  if (kind === 'sat') return astride(rig, base, { hips: [0, 0.97, -0.24], tilt: -0.05, bend: 0.35 });
  if (kind === 'stall') return astride(rig, base, { hips: [0, 0.97, -0.24], tilt: -0.05, bend: 0.4, twist: -0.2, look: -0.5, nod: 0.35, hands: { R: { free: [[-0.4, -0.75, 0.5], [-0.25 + 0.3 * sway, -0.7, 0.65]] } } });
  if (kind === 'gate') return astride(rig, base, { hips: [-0.06, 0.95, -0.22], tilt: 0, bend: 0.3, neck: -0.25, feet: { R: { at: [-0.37, ground + 0.09, -0.06], toe: 0.6 } } });
  if (kind === 'kick_r') return astride(rig, base, { hips: [0.1, 1.08, -0.3], bend: 0.45, sway: -0.45, look: -0.5, twist: -0.35, feet: { R: { free: [[-0.76, 0.28, -0.5], [-0.78, 0.32, -0.54]] } } });
  if (kind === 'kick_l') return astride(rig, base, { hips: [-0.1, 1.08, -0.3], bend: 0.45, sway: 0.45, look: 0.5, twist: 0.35, feet: { L: { free: [[0.66, 0.5, -0.48], [0.66, 0.56, -0.48]] } } });
  if (kind === 'kicked_r') return astride(rig, base, { hips: [-0.07, 1, -0.32], bend: 0.4, sway: 0.45, look: 0.6, hands: { L: { free: [[0.5, 0.7, 0.1], [0.2, 0.95, 0.2]] } } });
  if (kind === 'kicked_l') return astride(rig, base, { hips: [0.07, 1, -0.32], bend: 0.4, sway: -0.45, look: -0.6, hands: { R: { free: [[-0.5, 0.7, 0.1], [-0.2, 0.95, 0.2]] } } });
  if (kind === 'wobble') {
    const side = sway < 0 ? 'L' : 'R', x = sway < 0 ? 1 : -1, out = Math.abs(sway);
    return astride(rig, base, { hips: [-0.05 * x * out, 1 + d, -0.32], bend: 0.45, sway: 0.28 * x * out, feet: out > 0.25 ? { [side]: { free: [[0.6 * x, -0.65, 0.35], [0.55 * x, -0.8, -0.1]] } } : {} });
  }
  if (kind === 'pump') return astride(rig, base, { hips: [0, 1.2, -0.2], tilt: 0.02, bend: 0.12, neck: -0.15, hands: { R: { free: [[-0.25, 0.93, 0.25], [-0.15, 0.97, 0.15 + 0.1 * sway]] } } });
  if (kind === 'heave') return astride(rig, base, { hips: [0.34, 0.62, -0.15], yaw: -1.2, tilt: 0.5, bend: 0.9, feet: { L: { at: [0.42, ground, 0.05] }, R: { at: [0.42, ground, -0.4] } }, hands: { L: { free: [[-0.6, -0.6, 0.3], [-0.8, -0.5, 0.3]] }, R: { free: [[-0.6, -0.6, -0.1], [-0.8, -0.5, -0.1]] } } });
  if (kind === 'beside') return astride(rig, base, { hips: [0.3, 0.9, -0.22], yaw: -0.35, tilt: 0.2, bend: 0.5, feet: { L: { at: [0.46, ground, -0.25] }, R: { at: [0.26, ground, -0.15] } } });
  if (kind === 'swing') return astride(rig, base, { hips: [0.1, 1.08, -0.24], tilt: 0.3, bend: 0.5, sway: 0.25, feet: { L: { at: [0.3, ground + 0.1, -0.2], toe: 0.5 }, R: { free: [[-0.7, 0.25, -0.5], [-0.75, -0.25, -0.6]] } } });
  throw new Error('no riding ' + kind);
}
/** A clip of the dirt track: bake(seconds, loops, t -> pose). */
function motoClip(rig, still, kind, bake) {
  const wave = (t, period) => Math.sin(2 * Math.PI * t / period), ride = sway => riding(rig, still, 'ride', sway), a = ride(-1), b = ride(1), bob = (t, period = 0.6) => mixed(a, b, 0.5 + 0.5 * wave(t, period));
  const swaying = (name, period) => { const x = riding(rig, still, name, -1), y = riding(rig, still, name, 1); bake(period, true, t => mixed(x, y, 0.5 + 0.5 * wave(t, period))); };
  const struck = (name, dur, rise, from, sway = 0) => { const out = riding(rig, still, name, sway); bake(dur, false, t => mixed(bob(t), out, smooth(0, rise, t) * (1 - smooth(from, dur, t)))); };
  if (kind === 'ride') bake(0.6, true, t => bob(t));
  else if (kind === 'open') swaying('open', 0.3);
  else if (kind === 'air_up' || kind === 'air_down') swaying(kind, 0.8);
  else if (kind === 'land') { const low = riding(rig, still, 'land'); bake(0.6, false, t => mixed(low, bob(t), smooth(0.12, 0.56, t))); }
  else if (kind === 'stall') swaying('stall', 0.34);
  else if (kind === 'kick_l' || kind === 'kick_r') struck(kind, 0.34, 0.07, 0.2);
  else if (kind === 'kicked_l' || kind === 'kicked_r') struck(kind, 0.6, 0.06, 0.3);
  else if (kind === 'wobble') bake(0.5, true, t => riding(rig, still, 'wobble', wave(t, 0.5)));
  else if (kind === 'pump') bake(0.9, false, t => mixed(bob(t), riding(rig, still, 'pump', wave(t, 0.3)), smooth(0, 0.12, t) * (1 - smooth(0.6, 0.9, t))));
  else if (kind === 'gate') {
    // the head: up at the lights (ahead on the far side, tools/moto-layout.mjs), round at whoever waits on the near side, and back
    const sat = riding(rig, still, 'gate'), turns = [[0, 0.55, -0.3], [0.4, 0.55, -0.3], [0.5, -0.7, 0], [0.64, -0.7, 0], [0.74, 0.55, -0.3], [1, 0.55, -0.3]];
    bake(3.2, true, t => {
      const part = t / 3.2; let k = 0;
      while (k < turns.length - 2 && part >= turns[k + 1][0]) k++;
      const w = smooth(turns[k][0], turns[k + 1][0], part), yaw = turns[k][1] + (turns[k + 1][1] - turns[k][1]) * w, pitch = turns[k][2] + (turns[k + 1][2] - turns[k][2]) * w, s = shaping(rig, sat);
      s.turn('neck_0', axisAngle(UP, yaw * 0.4)); s.turn('head', axisAngle(UP, yaw * 0.6)); s.turn('head', axisAngle(LEFT, pitch));
      return s.pose;
    });
  }
  else if (kind === 'mount') {
    const heave = riding(rig, still, 'heave'), beside = riding(rig, still, 'beside'), swing = riding(rig, still, 'swing'), sat = riding(rig, still, 'sat');
    bake(0.45, false, t => mixed(mixed(mixed(heave, beside, smooth(0.02, 0.16, t)), swing, smooth(0.14, 0.28, t)), sat, smooth(0.27, 0.44, t)));
  }
  else throw new Error('no dirt track clip ' + kind);
}

// ---- the floor that is lava
// the jump: 'launch' stretched off the toes with the arms thrown up, 'tuck' the knees up under it, 'reach' the arms out ahead for a ledge and the legs let down; sway is -1..1
function leaping(rig, base, kind, sway = 0) {
  const s = shaping(rig, base), d = 0.06 * sway;
  if (kind === 'launch') {
    s.turn('spine_0', axisAngle(LEFT, -0.12)); s.turn('neck_0', axisAngle(LEFT, -0.2));
    for (const [side, x] of SIDES) { s.arm(side, [0.3 * x, 0.9, 0.25], [0.15 * x, 0.98, 0.1]); s.leg(side, [0.1 * x, -0.99, 0.05], [0.06 * x, -0.98, -0.18]); s.level('ankle_' + side, 0.7); }
  } else if (kind === 'tuck') {
    s.turn('spine_0', axisAngle(LEFT, 0.25)); s.turn('neck_0', axisAngle(LEFT, -0.3));
    for (const [side, x] of SIDES) { s.arm(side, [0.55 * x, 0.7 + d * x, 0.4], [0.3 * x, 0.9, 0.3]); s.leg(side, [0.22 * x, -0.25, 0.94], [0.1 * x, -0.9, -0.42]); s.level('ankle_' + side, 0.3); }
  } else {
    s.turn('spine_0', axisAngle(LEFT, 0.3)); s.turn('spine_1', axisAngle(LEFT, 0.15)); s.turn('neck_0', axisAngle(LEFT, -0.5));
    for (const [side, x] of SIDES) { s.arm(side, [0.25 * x, 0.55 + d * x, 0.8], [0.12 * x, 0.72, 0.68]); s.leg(side, [0.14 * x, -0.93, x > 0 ? 0.33 : -0.08], [0.08 * x, -0.9, -0.42]); s.level('ankle_' + side, 0.5); }
  }
  return s.pose;
}
// the landing that shakes a block: down on both feet, wide and deep in the knees, the arms slammed out and down
function slamming(rig, base) {
  const s = shaping(rig, base);
  s.turn('pelvis', axisAngle(LEFT, 0.3)); s.turn('spine_0', axisAngle(LEFT, 0.3)); s.turn('spine_1', axisAngle(LEFT, 0.2)); s.turn('neck_0', axisAngle(LEFT, -0.6));
  for (const [side, x] of SIDES) {
    s.leg(side, [0.62 * x, -0.45, 0.64], [0.1 * x, -0.97, -0.22]); s.level('ankle_' + side);
    s.arm(side, [0.9 * x, -0.25, 0.3], [0.8 * x, -0.55, 0.25]);
  }
  s.stand();
  return s.pose;
}
// the ledge as the body has it at the start of a pull-up, in the body's own metres: its edge this far over the feet and this far ahead, the hands this far either side; the body ends this far in over it
const LEDGE = { rise: 0.96, wall: 0.34, apart: 0.22, inward: 0.48 };
// up a ledge, part 0..1 of it: hung on straight arms against the wall, pulled up (Code/Lava.gs has the feet at the edge's height by 0.7) with the right knee thrown over, then in over the edge; the hands stay on the edge by reach
function climbing(rig, base, part) {
  const s = shaping(rig, base), up = smooth(0, 0.7, part), inward = smooth(0.5, 1, part), lean = 0.55 * smooth(0.12, 0.55, part), knee = smooth(0.25, 0.6, part), dangle = 1 - smooth(0.15, 0.5, part);
  s.turn('spine_0', axisAngle(LEFT, 0.08 + lean)); s.turn('spine_1', axisAngle(LEFT, 0.5 * lean)); s.turn('neck_0', axisAngle(LEFT, -0.4 - 0.5 * lean));
  s.leg('L', [0.1, -0.98, 0.1 - 0.16 * dangle], [0.06, -0.97, -0.2 + 0.12 * dangle]); s.level('ankle_L', 0.5 * dangle);
  s.leg('R', [-0.12, -0.95 + 0.9 * knee, 0.15 + 0.85 * knee], [-0.06, -0.95, -0.25 - 0.3 * knee]); s.level('ankle_R', 0.5 * dangle);
  for (const [side, x] of SIDES) {
    s.arm(side, [0.45 * x, 0.2, 0.85], [0.05 * x, 0.75, 0.65]);
    reach(s, 'arm_upper_' + side, 'arm_lower_' + side, 'hand_' + side, [LEDGE.apart * x, s.J('ankle_L').pos[1] + LEDGE.rise * (1 - up), LEDGE.wall - LEDGE.inward * inward]);
  }
  return s.pose;
}
// knocked: staggering on its heels with the arms going round; part is 0..1 of a turn
function reeling(rig, base, part) {
  const s = shaping(rig, base), a = 2 * Math.PI * part;
  s.turn('pelvis', axisAngle(LEFT, -0.16)); s.turn('spine_0', axisAngle(LEFT, -0.22)); s.turn('spine_1', axisAngle(AHEAD, 0.14 * Math.sin(a))); s.turn('neck_0', axisAngle(LEFT, 0.25));
  for (const [side, x] of SIDES) {
    const at = a + (x > 0 ? 0 : Math.PI), lag = at - 0.6, step = Math.max(0, Math.sin(at));
    s.arm(side, [0.5 * x, 0.8 * Math.sin(at) + 0.2, 0.8 * Math.cos(at)], [0.35 * x, Math.sin(lag), Math.cos(lag)]);
    s.leg(side, [0.2 * x, -0.95 + 0.25 * step, 0.2 + 0.45 * step], [0.1 * x, -0.95, -0.15 - 0.3 * step]); s.level('ankle_' + side, -0.25 * (1 - step));
  }
  s.stand();
  return s.pose;
}

function buildClips(rig, rate, cache) {
  const files = sourceGlbs(cache), clips = [], skate = skating(rig, cache);
  const bake = (name, dur, loops, at, pace = 0, rate = RATE) => {
    const frames = Math.max(2, Math.ceil(dur * rate - 1e-6) + 1), times = new Float32Array(frames), rots = rig.joints.map(() => new Float32Array(frames * 4)), pelvisT = new Float32Array(frames * 3);
    for (let f = 0; f < frames; f++) {
      const t = Math.min(f / rate, dur); times[f] = t;
      const pose = at(loops && f === frames - 1 ? 0 : t);
      rig.joints.forEach((jt, j) => rots[j].set(q.canon(pose.local[j]), f * 4));
      pelvisT.set(pose.pelvis, f * 3);
    }
    for (const r of rots) for (let f = 1; f < frames; f++) { const a = f * 4 - 4, b = f * 4; if (r[a] * r[b] + r[a + 1] * r[b + 1] + r[a + 2] * r[b + 2] + r[a + 3] * r[b + 3] < 0) for (let c = 0; c < 4; c++) r[b + c] = -r[b + c]; }
    clips.push({ name, frames, dur, loops, times, rots, pelvisT, pace });
  };
  const wave = (t, period) => Math.sin(2 * Math.PI * t / period);
  for (const [name, pack, clip, repeats] of CLIPS) TAKES.forEach((take, feminine) => {
    const label = `${name}_${feminine ? 'f' : 'm'}`, base = onRig(rig, files.get(`IDL:Base:${take}`)), still = base.at(0);
    if (pack === 'MADE') {
      if (clip === 'idle') { const turns = Math.max(1, Math.round(11 / base.dur)), dur = base.dur * turns; bake(label, dur, true, t => looking(rig, base.at(t % base.dur), t / dur)); }
      else if (clip === 'slide') { const a = sliding(rig, still, -1), b = sliding(rig, still, 1); bake(label, 1.6, true, t => mixed(a, b, 0.5 + 0.5 * wave(t, 1.6) * (0.8 + 0.2 * wave(t, 0.8)))); }
      else if (clip === 'sit') { const a = sitting(rig, still, -1, false), b = sitting(rig, still, 1, false); bake(label, 3.2, true, t => mixed(a, b, 0.5 + 0.5 * wave(t, 3.2))); }
      else if (clip === 'sit_cheer') { const a = sitting(rig, still, -1, true), b = sitting(rig, still, 1, true); bake(label, 0.7, true, t => mixed(a, b, 0.5 + 0.5 * wave(t, 0.7))); }
      else if (clip === 'lunge') { const out = lunging(rig, still); bake(label, 0.55, false, t => mixed(still, out, smooth(0, 0.08, t) * (1 - smooth(0.3, 0.55, t)))); }
      else if (clip === 'hero') { const a = diving(rig, still, -1), b = diving(rig, still, 1); bake(label, 0.5, true, t => mixed(a, b, 0.5 + 0.5 * wave(t, 0.5))); }
      else if (clip === 'land_hero') { const down = touchdown(rig, still, 0), up = touchdown(rig, still, 1); bake(label, 1.9, false, t => mixed(mixed(down, up, smooth(0.4, 0.7, t)), still, smooth(0.9, 1.75, t))); }
      else if (/^sprawl_\d$/.test(clip)) { const kind = +clip.at(-1), a = sprawled(rig, still, kind, -1), b = sprawled(rig, still, kind, 1); bake(label, 2.4, true, t => mixed(a, b, 0.5 + 0.5 * wave(t, 2.4))); }
      else if (/^getup_\d$/.test(clip)) {
        const kind = +clip.at(-1), down = sprawled(rig, still, kind, -1), half = propped(rig, still, kind), low = onRig(rig, files.get(`BL:Idle_Crouching:${take}`)).at(0);
        bake(label, 1.9, false, t => mixed(mixed(mixed(down, half, smooth(0.1, 0.65, t)), low, smooth(0.65, 1.2, t)), still, smooth(1.15, 1.85, t)));
      }
      else if (clip === 'sit_ground') { const a = dejected(rig, still, -1), b = dejected(rig, still, 1); bake(label, 4, true, t => mixed(a, b, 0.5 + 0.5 * wave(t, 4))); }
      else if (clip === 'lay') { const low = carried(rig, onRig(rig, files.get(`BL:Idle_Crouching:${take}`)).at(0), 'lay', 0); bake(label, 0.46, false, t => mixed(still, low, smooth(0, 0.1, t) * (1 - smooth(0.24, 0.46, t)))); }
      else if (clip === 'pump') { const high = carried(rig, still, 'pump', 0); bake(label, 0.5, false, t => mixed(still, high, smooth(0, 0.1, t) * (1 - smooth(0.3, 0.5, t)))); }
      else if (clip === 'lamp_idle') { const turns = Math.max(1, Math.round(11 / base.dur)), dur = base.dur * turns; bake(label, dur, true, t => carried(rig, looking(rig, base.at(t % base.dur), t / dur), 'lamp', wave(t, dur / 5))); }
      else if (clip === 'hide') {
        const crouch = onRig(rig, files.get(`BL:Idle_Crouching:${take}`)), turns = Math.max(1, Math.round(6.4 / crouch.dur)), dur = crouch.dur * turns;
        bake(label, dur, true, t => { const s = shaping(rig, carried(rig, looking(rig, crouch.at(t % crouch.dur), t / dur), 'low', 0)); s.turn('spine_1', axisAngle(LEFT, 0.1 + 0.035 * wave(t, dur / 3))); return s.pose; });
      }
      else if (clip === 'prowl') { const low = onRig(rig, files.get(`BL:Idle_Crouching:${take}`)).at(0), bent = mixed(still, low, 0.45), a = grounded(rig, carried(rig, bent, 'it', -1)), b = grounded(rig, carried(rig, bent, 'it', 1)); bake(label, 1.6, true, t => mixed(a, b, 0.5 + 0.5 * wave(t, 1.6))); }
      else if (clip === 'shock') { const a = shocked(rig, still, -1), b = shocked(rig, still, 1); bake(label, 0.4, true, t => mixed(a, b, 0.5 + 0.5 * wave(t, 0.1333))); }
      else if (clip === 'roar') { const low = onRig(rig, files.get(`BL:Idle_Crouching:${take}`)).at(0), out = grounded(rig, carried(rig, mixed(still, low, 0.3), 'roar', 0)); bake(label, 0.7, false, t => mixed(still, out, smooth(0, 0.12, t) * (1 - smooth(0.5, 0.7, t)))); }
      else if (clip === 'tag') { const out = tagging(rig, still); bake(label, 0.45, false, t => mixed(still, out, smooth(0, 0.07, t) * (1 - smooth(0.24, 0.45, t)))); }
      else if (clip === 'dazzled') { const a = dazzled(rig, still, -1), b = dazzled(rig, still, 1); bake(label, 1.6, false, t => mixed(still, mixed(a, b, 0.5 + 0.5 * wave(t, 1.6)), smooth(0, 0.16, t))); }
      else if (clip === 'splat') { const a = splatted(rig, still, -1), b = splatted(rig, still, 1); bake(label, 2.4, true, t => mixed(a, b, 0.5 + 0.5 * wave(t, 2.4))); }
      else if (clip === 'windmill') bake(label, 0.5, true, t => windmilling(rig, still, t / 0.5));
      else if (clip === 'phew') { const low = mixed(still, onRig(rig, files.get(`BL:Idle_Crouching:${take}`)).at(0), 0.2); bake(label, 0.9, false, t => mixed(still, grounded(rig, carried(rig, low, 'phew', 2 * smooth(0.12, 0.6, t) - 1)), smooth(0, 0.1, t) * (1 - smooth(0.62, 0.9, t)))); }
      else if (clip === 'flip') { const out = carried(rig, still, 'flip', 0); bake(label, 0.46, false, t => mixed(still, out, smooth(0, 0.07, t) * (1 - smooth(0.26, 0.46, t)))); }
      else if (clip === 'flip_lunge') { const out = carried(rig, lunging(rig, still), 'flip', 0); bake(label, 0.55, false, t => mixed(still, out, smooth(0, 0.08, t) * (1 - smooth(0.3, 0.55, t)))); }
      else if (clip === 'skid') { const a = skidding(rig, still, -1), b = skidding(rig, still, 1); bake(label, 0.6, true, t => mixed(a, b, 0.5 + 0.5 * wave(t, 0.6))); }
      else if (clip === 'arm_idle') { const turns = Math.max(1, Math.round(11 / base.dur)), dur = base.dur * turns; bake(label, dur, true, t => carried(rig, looking(rig, base.at(t % base.dur), t / dur), 'arm', 0)); }
      else if (clip === 'aim' || clip === 'lock') bake(label, base.dur, true, t => carried(rig, base.at(t), clip, wave(t, base.dur)));
      else if (clip === 'skate_crouch') { const stood = skate.ride.at(0), low = skated(rig, stood, 'crouch'); bake(label, 0.45, false, t => mixed(stood, low, smooth(0, 0.4, t))); }
      else if (clip === 'skate_air') { const stood = skate.ride.at(0), up = skated(rig, stood, 'pop'), a = skated(rig, stood, 'tuck', -1), b = skated(rig, stood, 'tuck', 1); bake(label, 1.6, false, t => mixed(up, mixed(a, b, 0.5 + 0.5 * wave(t, 0.8)), smooth(0.03, 0.3, t))); }
      else if (clip === 'skate_flip' || clip === 'skate_grab' || clip === 'skate_grind') { const kind = clip.slice(6), stood = skate.ride.at(0), a = skated(rig, stood, kind, -1), b = skated(rig, stood, kind, 1), dur = kind === 'flip' ? 0.5 : 0.9; bake(label, dur, true, t => mixed(a, b, 0.5 + 0.5 * wave(t, dur))); }
      else if (clip === 'skate_land') { const stood = skate.ride.at(0), low = skated(rig, stood, 'land'); bake(label, 0.6, false, t => mixed(low, stood, smooth(0.1, 0.58, t))); }
      else if (clip === 'skate_balance') bake(label, skate.ride.dur, true, t => skated(rig, skate.ride.at(t), 'balance', wave(t, skate.ride.dur)));
      else if (clip === 'skate_cheer') bake(label, 0.75, false, t => mixed(skate.ride.at(t), skated(rig, skate.ride.at(t), 'cheer', wave(t, 0.25)), smooth(0, 0.12, t) * (1 - smooth(0.5, 0.75, t))));
      else if (clip.startsWith('moto_')) motoClip(rig, still, clip.slice(5), (dur, loops, at) => bake(label, dur, loops, at));
      else if (clip === 'lava_jump') { const up = leaping(rig, still, 'launch'), a = leaping(rig, still, 'tuck', -1), b = leaping(rig, still, 'tuck', 1), out = leaping(rig, still, 'reach'); bake(label, 0.9, false, t => mixed(mixed(mixed(still, up, smooth(0, 0.06, t)), mixed(a, b, 0.5 + 0.5 * wave(t, 0.5)), smooth(0.07, 0.24, t)), out, smooth(0.3, 0.5, t))); }
      else if (clip === 'lava_stomp') { const low = slamming(rig, still); bake(label, 0.55, false, t => mixed(low, still, smooth(0.14, 0.52, t))); }
      else if (clip === 'lava_climb') { const low = onRig(rig, files.get(`BL:Idle_Crouching:${take}`)).at(0); bake(label, 1, false, t => mixed(mixed(climbing(rig, still, t), low, smooth(0.66, 0.84, t)), still, smooth(0.84, 1, t))); }
      else if (clip === 'lava_reel') bake(label, 0.56, true, t => reeling(rig, still, t / 0.56));
      else if (clip === 'flail') { const a = flailing(rig, still, -1), b = flailing(rig, still, 1); bake(label, 0.64, true, t => mixed(a, b, 0.5 + 0.5 * wave(t, 0.64))); }
      else throw new Error('no pose ' + clip);
      return;
    }
    if (pack === 'SKATE') { const src = name === 'skate_ride' ? skate.ride : skate.push; bake(label, src.dur, repeats === 'loop', src.at); return; }
    if (pack === 'OVER') {
      const [stride, kind] = clip.split(':'), gait = onRig(rig, files.get(`BL:${stride}:${take}`)), paced = onRig(rig, files.get(`BL:${stride}_RM:${take}`));
      bake(label, gait.dur, true, t => carried(rig, gait.at(t), kind, wave(t, gait.dur)), paced.travel / paced.dur);
      return;
    }
    const src = onRig(rig, files.get(`${pack}:${clip}:${take}`));
    const hz = pack !== 'BL' && src.dur > 2 ? COARSE : RATE;
    if (repeats === 'round') { const close = Math.min(0.35, src.dur * 0.25); bake(label, src.dur, true, t => mixed(src.at(t), src.at(0), smooth(src.dur - close, src.dur, t)), 0, hz); }
    else { const paced = PACED[name] ? onRig(rig, files.get(`BL:${PACED[name]}:${take}`)) : null; bake(label, src.dur, repeats === 'loop', src.at, paced ? paced.travel / paced.dur : 0, hz); }
  });
  return clips;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const packages = new Map();
  const assetsOf = (pack, dir) => { if (!packages.has(pack)) packages.set(pack, readPackage(packageOf(pack, dir))); return packages.get(pack); };
  const bodies = BODIES.map(b => ({ ...b, ...cached(b, assetsOf) })), crowd = CROWD.map(b => ({ ...b, ...cached(b, assetsOf) }));
  const rig = rigOf(bodies[0]);
  fs.rmSync(path.join(OUT, 'textures'), { recursive: true, force: true }); fs.mkdirSync(path.join(OUT, 'textures'), { recursive: true });
  for (const b of [...bodies, ...crowd]) {
    let drift = 0;
    const remap = b.rig.map(jt => { const own = rig.bySrc.get(jt.name); if (!own) throw new Error(`${b.name}: joint ${jt.name} is not in the rig`); drift = Math.max(drift, Math.hypot(jt.world[12] - own.pos[0], jt.world[13] - own.pos[1], jt.world[14] - own.pos[2])); return own.j; });
    for (let i = 0; i < b.index.length; i++) b.index[i] = remap[b.index[i]];
    let lo = Infinity, hi = -Infinity;
    for (let v = 1; v < b.position.length; v += 3) { lo = Math.min(lo, b.position[v]); hi = Math.max(hi, b.position[v]); }
    b.height = hi - lo;
    const seated = bodies.includes(b), worn = seated ? tailored(b, rig) : dressed(b, rig);
    if (seated) Object.assign(b, { main: worn.main, hat: worn.hat, mask: worn.mask, hair: worn.hair, skull: skullOf(b, rig) });
    if (seated) Object.assign(b, worn.mesh); else b.uv = worn.uv;
    b.texture = seated ? b.name : 'crowd_' + b.name;
    fs.writeFileSync(path.join(OUT, 'textures', b.texture + '.png'), worn.png);
    console.log(`  ${b.name.padEnd(12)} ${b.feminine ? 'f' : 'm'} ${b.position.length / 3} vertices ${b.indices.length / 3} triangles, ${b.rig.length} joints, height ${b.height.toFixed(2)} m, rig drift ${(drift * 1000).toFixed(1)} mm; top: ${worn.report}`);
    if (seated) console.log(`  ${''.padEnd(12)} ${worn.parts}; skull ${b.skull.map(v => v.toFixed(3)).join(' ')}`);
  }

  let ibm, roots;
  const written = (file, cast) => {
  const g = new GlbWriter(), J = g.json;
  J.asset.generator = 'party characters.mjs';
  J.samplers = [{ magFilter: 9728, minFilter: 9728, wrapS: 33071, wrapT: 33071 }];
  J.images = []; J.textures = []; J.materials = []; J.meshes = [];
  const nodes = rig.joints.map(jt => ({ name: jt.name, translation: jt.localT.map(v => +v.toFixed(7)), rotation: jt.localR.map(v => +v.toFixed(7)) }));
  for (const jt of rig.joints) if (jt.parent >= 0) (nodes[jt.parent].children ??= []).push(jt.j);
  roots = rig.joints.filter(jt => jt.parent < 0).map(jt => jt.j);
  cast.forEach((b, k) => {
    J.images.push({ uri: `textures/${b.texture}.png` }); J.textures.push({ sampler: 0, source: k });
    J.materials.push({ name: b.name, pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], baseColorTexture: { index: k }, metallicFactor: 0, roughnessFactor: 0.8 }, doubleSided: false });
    // kept small: normals as bytes (a fourth pads each to four), uvs and weights as shorts, joints as bytes, indices as shorts where they fit
    const n = b.position.length / 3, normal = new Int8Array(n * 4), uv = Uint16Array.from(b.uv, v => Math.round(Math.min(Math.max(v, 0), 1) * 65535)), weights = Uint16Array.from(b.weights, v => Math.round(v * 65535));
    for (let v = 0; v < n; v++) for (let c = 0; c < 3; c++) normal[v * 4 + c] = Math.round(Math.min(Math.max(b.normal[v * 3 + c], -1), 1) * 127);
    const view = g.view(normal, 34962);
    J.bufferViews[view].byteStride = 4;
    J.accessors.push({ bufferView: view, componentType: 5120, normalized: true, count: n, type: 'VEC3' });
    const normals = J.accessors.length - 1;
    J.meshes.push({ name: b.name, primitives: [{ mode: 4, material: k, indices: n < 65536 ? g.accessor(Uint16Array.from(b.indices), 'SCALAR', 5123, { target: 34963 }) : g.accessor(b.indices, 'SCALAR', 5125, { target: 34963 }), attributes: {
      POSITION: g.accessor(b.position, 'VEC3', 5126, { target: 34962, minmax: true }), NORMAL: normals, TEXCOORD_0: g.accessor(uv, 'VEC2', 5123, { target: 34962, normalized: true }),
      JOINTS_0: g.accessor(Uint8Array.from(b.index), 'VEC4', 5121, { target: 34962 }), WEIGHTS_0: g.accessor(weights, 'VEC4', 5123, { target: 34962, normalized: true }) } }] });
    nodes.push({ name: b.name + '_mesh', mesh: J.meshes.length - 1, skin: 0 });
    nodes.push({ name: b.name, children: [nodes.length - 1] });
    roots.push(nodes.length - 1);
  });
  J.nodes = nodes;
  J.scenes = [{ name: 'revelers', nodes: roots }]; J.scene = 0;
  ibm = new Float32Array(rig.joints.length * 16);
  rig.joints.forEach((jt, j) => ibm.set(m4.invert(m4.trs(jt.pos, jt.rot, [1, 1, 1])), j * 16));
  J.skins = [{ name: 'revelers', joints: rig.joints.map(jt => jt.j), skeleton: roots[0], inverseBindMatrices: g.accessor(ibm, 'MAT4', 5126) }];
  g.write(path.join(OUT, file));
  console.log(`${file}: ${cast.length} bodies, ${rig.joints.length} joints, ${(fs.statSync(path.join(OUT, file)).size / 1048576).toFixed(1)} MB`);
  };
  written('spectators.glb', crowd);
  written('revelers.glb', bodies);
  const kept = fs.existsSync(path.join(OUT, 'revelers.json')) ? JSON.parse(fs.readFileSync(path.join(OUT, 'revelers.json'), 'utf8')) : null;
  let clips = kept?.clips;
  if (option('--only') === 'bodies' && !clips) throw new Error('--only bodies keeps the clips of an earlier run: there is none');
  if (option('--only') !== 'bodies') {
  const made = buildClips(rig, RATE, path.join(CACHE, 'clips'));
  for (const x of made) if (x.name.endsWith('_m')) console.log(`  ${x.name.padEnd(14)} ${x.frames} frames ${x.dur.toFixed(2)} s${x.pace ? `, ${x.pace.toFixed(2)} m/s` : ''}`);
  const c = new GlbWriter(), C = c.json;
  C.asset.generator = 'party characters.mjs';
  C.nodes = rig.joints.map(jt => ({ name: jt.name, translation: jt.localT.map(v => +v.toFixed(7)), rotation: jt.localR.map(v => +v.toFixed(7)) }));
  for (const jt of rig.joints) if (jt.parent >= 0) (C.nodes[jt.parent].children ??= []).push(jt.j);
  const pelvis = rig.byName.get('pelvis');
  const speck = { position: new Float32Array([0, 0, 0, 0.001, 0, 0, 0, 0.001, 0]), normal: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]), index: new Uint16Array(12).fill(pelvis.j), weights: new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]), indices: new Uint32Array([0, 1, 2]) };
  C.meshes = [{ name: 'speck', primitives: [{ mode: 4, indices: c.accessor(speck.indices, 'SCALAR', 5125, { target: 34963 }), attributes: {
    POSITION: c.accessor(speck.position, 'VEC3', 5126, { target: 34962, minmax: true }), NORMAL: c.accessor(speck.normal, 'VEC3', 5126, { target: 34962 }),
    JOINTS_0: c.accessor(speck.index, 'VEC4', 5123, { target: 34962 }), WEIGHTS_0: c.accessor(speck.weights, 'VEC4', 5126, { target: 34962 }) } }] }];
  C.nodes.push({ name: 'speck', mesh: 0, skin: 0 });
  C.scenes = [{ name: 'clips', nodes: [...roots.filter(r => r < rig.joints.length), C.nodes.length - 1] }]; C.scene = 0;
  C.skins = [{ name: 'revelers', joints: rig.joints.map(jt => jt.j), skeleton: roots[0], inverseBindMatrices: c.accessor(ibm, 'MAT4', 5126) }];
  C.animations = made.map(clip => {
    const out = { name: clip.name, channels: [], samplers: [] };
    const input = c.accessor(clip.times, 'SCALAR', 5126, { minmax: true });
    const channel = (j, pathName, values, type) => { out.samplers.push({ input, output: c.accessor(values, type, 5126), interpolation: 'LINEAR' }); out.channels.push({ sampler: out.samplers.length - 1, target: { node: j, path: pathName } }); };
    rig.joints.forEach((jt, j) => { channel(j, 'rotation', clip.rots[j], 'VEC4'); if (jt === pelvis) channel(j, 'translation', clip.pelvisT, 'VEC3'); });
    return out;
  });
  c.write(path.join(OUT, 'revelers-clips.glb'));
  console.log(`revelers-clips.glb: ${made.length} clips, ${made.reduce((s, x) => s + x.frames, 0)} frames, ${(fs.statSync(path.join(OUT, 'revelers-clips.glb')).size / 1048576).toFixed(1)} MB`);
  clips = made.map(x => ({ name: x.name, seconds: +x.dur.toFixed(4), loops: !!x.loops, pace: +(x.pace || 0).toFixed(3) }));
  }

  // a look's numbers: a colour as the screen shows it (0..1), what a body's own parts are, how its skull stands to the first body's
  const shown = hex => [0, 2, 4].map(k => +(parseInt(hex.slice(k, k + 2), 16) / 255).toFixed(3)), own = c => c ? c.map(v => +(v / 255).toFixed(3)) : [0, 0, 0];
  const linear = v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4, light = c => c ? 0.2126 * linear(c[0] / 255) + 0.7152 * linear(c[1] / 255) + 0.0722 * linear(c[2] / 255) : 0;
  const first = bodies[0].skull;
  const people = {
    joints: rig.joints.map(jt => jt.name),
    bodies: bodies.map(b => ({ name: b.name, feminine: b.feminine, height: +b.height.toFixed(3), triangles: b.indices.length / 3,
      skin: own(b.main[0]), hair: own(b.main[1]), legs: own(b.main[2]), shoes: own(b.main[3]), hat: b.hat > 0.01, mask: b.mask > 0.01,
      skull: [b.skull[0] / first[0], b.skull[1] - first[1], b.skull[3] - first[3]].map(v => +v.toFixed(4)) })),
    crowd: crowd.map(b => ({ name: b.name, feminine: b.feminine, height: +b.height.toFixed(3), triangles: b.indices.length / 3 })),
    heads: HEADS.map(item => item.name), faces: FACES.map(item => item.name),
    clips,
  };
  fs.writeFileSync(path.join(OUT, 'revelers.json'), JSON.stringify(people, null, 1) + '\n');
  const f = v => { const t = String(+(+v).toFixed(6)); return /[.e]/.test(t) ? t : t + '.0'; };
  const list = (type, values) => `${type}[](${values.join(', ')})`;
  const vec4 = v => `vec4(${v.map(f).join(', ')})`;
  fs.writeFileSync(path.join(root, 'Code', 'revelers_data.glsl'), [
    '// Generated by tools/characters.mjs from models/characters. Do not edit.',
    '#ifndef REVELERS_DATA_GLSL', '#define REVELERS_DATA_GLSL',
    `#define RV_CLIPS ${people.clips.length}`,
    ...CLIPS.map((x, k) => `#define RV_${x[0].toUpperCase()} ${k * 2}`),
    `#define RV_HEAD ${people.joints.indexOf('head')}u`, `#define RV_PELVIS ${people.joints.indexOf('pelvis')}u`, `#define RV_HAND_L ${people.joints.indexOf('hand_L')}u`, `#define RV_ELBOW_L ${people.joints.indexOf('arm_lower_L')}u`, `#define RV_ARM_R ${people.joints.indexOf('arm_upper_R')}u`, `#define RV_HAND_R ${people.joints.indexOf('hand_R')}u`, `#define RV_HEAD_TOP ${people.joints.indexOf('headAttach')}u`, `#define RV_EYE_L ${people.joints.indexOf('eye_L')}u`, `#define RV_EYE_R ${people.joints.indexOf('eye_R')}u`, `#define RV_BODIES ${people.bodies.length}`, `#define RV_CROWD ${people.crowd.length}`,
    `#define RV_COLUMNS ${COLUMNS}`, `#define RV_HEADS ${HEADS.length}`, `#define RV_FACES ${FACES.length}`,
    `const float RV_SECONDS[RV_CLIPS] = ${list('float', people.clips.map(x => f(x.seconds)))};`,
    `const float RV_PACE[RV_CLIPS] = ${list('float', people.clips.map(x => f(x.pace)))};`,
    `const float RV_HEIGHT[RV_BODIES] = ${list('float', people.bodies.map(b => f(b.height)))};`,
    `const int RV_FEMININE[RV_BODIES] = ${list('int', people.bodies.map(b => b.feminine ? 1 : 0))};`,
    `const int RV_CROWD_FEMININE[RV_CROWD] = ${list('int', people.crowd.map(b => b.feminine ? 1 : 0))};`,
    '/* a body: how light its own skin, hair, legs and shoes are (linear; 0: it has none), and its skull beside the first body\'s (size, higher, further forward) */',
    `const vec4 RV_LIGHT[RV_BODIES] = ${list('vec4', bodies.map(b => vec4(b.main.map(light))))};`,
    `const vec4 RV_SKULL[RV_BODIES] = ${list('vec4', people.bodies.map(b => vec4([...b.skull, 0])))};`,
    '/* what is worn on a head and a face: its size, how far up and forward of the head joint it stands, and (a head\'s) the height above which it hides the hair */',
    `const vec4 RV_HEAD_FIT[RV_HEADS] = ${list('vec4', HEADS.map(item => vec4([...item.fit, item.cut])))};`,
    `const vec4 RV_FACE_FIT[RV_FACES] = ${list('vec4', FACES.map(item => vec4([...item.fit, 0])))};`,
    '#endif', ''].join('\n'));

  const floats = values => values.map(v => f(v) + 'f').join(', ');
  const tones = palette => floats([[0, 0, 0], ...palette.map(shown)].flat()), owns = key => floats(people.bodies.flatMap(b => b[key]));
  fs.writeFileSync(path.join(root, 'Code', 'LookTable.gs'), `// Generated by tools/characters.mjs. Do not edit.
using static Sandbox.Gpu.Glsl;

/// <summary>
/// What a look can be made of (Look.Body, Skin, Hair, Legs, Shoes, Head, Face, Shirt): how many choices each slot has, and the
/// colours to show them by, as the screen has them (red, green, blue, 0..1). Choice 0 of every slot is the body as it
/// comes: its own colours are BodySkin, BodyHair, BodyLegs and BodyShoes (three numbers a body; all 0: it has none to
/// change); a shirt's choice 0 is the seat's own colour. Head and Face: choice 1 is nothing at all, choice 2 + k the k-th hat (Heads) or thing on the face (Faces).
/// </summary>
public static class LookTable
{
	public const int Bodies = ${people.bodies.length}, Skins = ${SKINS.length + 1}, Hairs = ${HAIRS.length + 1}, Legwear = ${LEGWEAR.length + 1}, Footwear = ${FOOTWEAR.length + 1}, Shirts = ${SHIRTS.length + 1}, Heads = ${HEADS.length}, Faces = ${FACES.length};
	public const int AsItComes = 0, Bare = 1, Worn = 2;
	public static readonly int[] Choices = { Bodies, Skins, Hairs, Legwear, Footwear, Heads + Worn, Faces + Worn, Shirts };
	public static readonly float[] SkinTone = { ${tones(SKINS)} };
	public static readonly float[] HairTone = { ${tones(HAIRS)} };
	public static readonly float[] LegsTone = { ${tones(LEGWEAR)} };
	public static readonly float[] ShoeTone = { ${tones(FOOTWEAR)} };
	public static readonly float[] ShirtTone = { ${tones(SHIRTS)} };
	public static readonly float[] BodySkin = { ${owns('skin')} };
	public static readonly float[] BodyHair = { ${owns('hair')} };
	public static readonly float[] BodyLegs = { ${owns('legs')} };
	public static readonly float[] BodyShoes = { ${owns('shoes')} };
	/// <summary>1 where a body comes with something on its head, 2 with something on its face, 3 with both.</summary>
	public static readonly int[] BodyWears = { ${people.bodies.map(b => (b.hat ? 1 : 0) + (b.mask ? 2 : 0)).join(', ')} };
	/// <summary>The skatepark's helmets, as Heads.</summary>
	public static readonly int[] SkateHelmets = { ${SKATE_HELMETS.join(', ')} };
	/// <summary>The dirt track's helmets, as Heads.</summary>
	public static readonly int[] MotoHelmets = { ${MOTO_HELMETS.join(', ')} };

	/// <summary>The colour to show a choice of Skin, Hair, Legs, Shoes or Shirt by on a body (choice 0: the body's own; a shirt's: the first seat's colour, where the seat's own is meant).</summary>
	public static Vector3 Swatch( int slot, int body, int choice )
	{
		int b = clamp( body, 0, Bodies - 1 ) * 3, k = max( choice, 0 ) * 3;
		if ( slot == Look.Shirt ) { k = min( k, Shirts * 3 - 3 ); return choice <= 0 ? Party.Colour( 0 ) : new Vector3( ShirtTone[k], ShirtTone[k + 1], ShirtTone[k + 2] ); }
		if ( slot == Look.Skin ) { k = min( k, Skins * 3 - 3 ); return choice <= 0 ? new Vector3( BodySkin[b], BodySkin[b + 1], BodySkin[b + 2] ) : new Vector3( SkinTone[k], SkinTone[k + 1], SkinTone[k + 2] ); }
		if ( slot == Look.Hair ) { k = min( k, Hairs * 3 - 3 ); return choice <= 0 ? new Vector3( BodyHair[b], BodyHair[b + 1], BodyHair[b + 2] ) : new Vector3( HairTone[k], HairTone[k + 1], HairTone[k + 2] ); }
		if ( slot == Look.Legs ) { k = min( k, Legwear * 3 - 3 ); return choice <= 0 ? new Vector3( BodyLegs[b], BodyLegs[b + 1], BodyLegs[b + 2] ) : new Vector3( LegsTone[k], LegsTone[k + 1], LegsTone[k + 2] ); }
		k = min( k, Footwear * 3 - 3 );
		return choice <= 0 ? new Vector3( BodyShoes[b], BodyShoes[b + 1], BodyShoes[b + 2] ) : new Vector3( ShoeTone[k], ShoeTone[k + 1], ShoeTone[k + 2] );
	}
}
`);
  console.log(`LookTable.gs: ${people.bodies.length} bodies, ${SKINS.length} skins, ${HAIRS.length} hair colours, ${LEGWEAR.length} for the legs, ${FOOTWEAR.length} for the feet, ${HEADS.length} for the head, ${FACES.length} for the face`);
}
