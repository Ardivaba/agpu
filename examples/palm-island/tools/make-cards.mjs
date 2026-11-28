// A deck of cards for the tables: models/palmcity/cards/card_<suit>_<rank>.glb, 52 of them, from the Casino pack's own
// playing cards (FBX/Items/SM_Item_Playing_Card_<rank>.fbx: one model a rank, its uvs on a sheet that is one suit;
// Textures/Cards/playingCards_<Suit>.png are the four sheets).
//   node examples/palm-island/tools/make-cards.mjs [--source-dir <Downloads>] [--blender <blender.exe>]
// A card lies flat at the origin (metres, Y up, its long side along Z), as the pack has it, with the node's turn and
// scale taken into the vertices. Blender makes glTF of the FBXs (tools/sbox-cloud/fbx-to-gltf.py).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.join(HERE, '..'), REPO = path.resolve(ROOT, '..', '..');
const option = (name, dflt) => { const i = process.argv.indexOf(name); return i < 0 ? dflt : process.argv[i + 1]; };
const PACK = path.join(option('--source-dir', process.env.SYNTY_SOURCE_DIR || path.join(os.homedir(), 'Downloads')), 'POLYGON_Casino_SourceFiles_v5');
const BLENDER = option('--blender', process.env.BLENDER || 'C:/Program Files/Blender Foundation/Blender 5.2/blender.exe');
export const RANKS = ['01_Ace', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11_Jack', '12_Queen', '13_King'];
export const SUITS = ['Spades', 'Hearts', 'Clubs', 'Diamonds'];
/** The mesh of a card (0..51: suit * 13 + rank, the ace first). */
export const cardMesh = card => `card_${SUITS[card / 13 | 0].toLowerCase()}_${RANKS[card % 13].slice(0, 2)}`;

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!fs.existsSync(PACK)) throw new Error('Owned pack missing: ' + PACK);
  const out = path.join(ROOT, 'models', 'palmcity', 'cards'), work = fs.mkdtempSync(path.join(os.tmpdir(), 'cards-'));
  fs.mkdirSync(path.join(out, 'textures'), { recursive: true });
  for (const suit of SUITS) fs.copyFileSync(path.join(PACK, 'Textures', 'Cards', `playingCards_${suit}.png`), path.join(out, 'textures', `cards_${suit.toLowerCase()}.png`));
  for (const rank of RANKS) {
    const gltf = path.join(work, rank + '.gltf');
    execFileSync(BLENDER, ['-b', '--python', path.join(REPO, 'tools', 'sbox-cloud', 'fbx-to-gltf.py'), '--', path.join(PACK, 'FBX', 'Items', `SM_Item_Playing_Card_${rank}.fbx`), gltf], { stdio: 'ignore' });
    const g = JSON.parse(fs.readFileSync(gltf, 'utf8')), bin = fs.readFileSync(path.join(work, g.buffers[0].uri));
    const node = g.nodes.find(n => n.mesh !== undefined), prim = g.meshes[node.mesh].primitives[0];
    const view = i => { const a = g.accessors[i], v = g.bufferViews[a.bufferView]; return { a, at: (v.byteOffset || 0) + (a.byteOffset || 0), stride: v.byteStride }; };
    const [qx, qy, qz, qw] = node.rotation || [0, 0, 0, 1], s = (node.scale || [1, 1, 1])[0];
    const turn = ([x, y, z]) => {
      const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
      return [x + qw * tx + qy * tz - qz * ty, y + qw * ty + qz * tx - qx * tz, z + qw * tz + qx * ty - qy * tx];
    };
    const P = view(prim.attributes.POSITION), N = view(prim.attributes.NORMAL), T = view(prim.attributes.TEXCOORD_0), I = view(prim.indices);
    const n = P.a.count, pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2), idx = new Uint32Array(I.a.count);
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < n; i++) {
      const p = turn([0, 1, 2].map(k => bin.readFloatLE(P.at + i * (P.stride || 12) + k * 4) * s)), m = turn([0, 1, 2].map(k => bin.readFloatLE(N.at + i * (N.stride || 12) + k * 4)));
      pos.set(p, i * 3); nor.set(m, i * 3);
      uv[i * 2] = bin.readFloatLE(T.at + i * (T.stride || 8)); uv[i * 2 + 1] = bin.readFloatLE(T.at + i * (T.stride || 8) + 4);
      for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], p[k]); max[k] = Math.max(max[k], p[k]); }
    }
    for (let i = 0; i < idx.length; i++) idx[i] = I.a.componentType === 5125 ? bin.readUInt32LE(I.at + i * 4) : bin.readUInt16LE(I.at + i * 2);
    for (const suit of SUITS) {
      const name = `card_${suit.toLowerCase()}_${rank.slice(0, 2)}`, parts = [pos, nor, uv, idx].map(a => Buffer.from(a.buffer, a.byteOffset, a.byteLength));
      const offsets = []; let at = 0;
      for (const p of parts) { offsets.push(at); at += p.length; }
      const json = { asset: { version: '2.0', generator: 'make-cards.mjs' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name, mesh: 0 }],
        meshes: [{ name, primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, material: 0 }] }],
        materials: [{ name: 'cards_' + suit.toLowerCase(), doubleSided: true, pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0, roughnessFactor: 0.6 } }],
        textures: [{ source: 0, sampler: 0 }], samplers: [{ magFilter: 9729, minFilter: 9987 }], images: [{ uri: `textures/cards_${suit.toLowerCase()}.png` }],
        buffers: [{ byteLength: at }],
        bufferViews: parts.map((p, k) => ({ buffer: 0, byteOffset: offsets[k], byteLength: p.length, ...(k === 3 ? { target: 34963 } : { target: 34962 }) })),
        accessors: [{ bufferView: 0, componentType: 5126, count: n, type: 'VEC3', min, max }, { bufferView: 1, componentType: 5126, count: n, type: 'VEC3' },
          { bufferView: 2, componentType: 5126, count: n, type: 'VEC2' }, { bufferView: 3, componentType: 5125, count: idx.length, type: 'SCALAR' }] };
      let text = Buffer.from(JSON.stringify(json));
      text = Buffer.concat([text, Buffer.alloc((4 - text.length % 4) % 4, 0x20)]);
      const body = Buffer.concat(parts), head = Buffer.alloc(20), mid = Buffer.alloc(8);
      head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + text.length + body.length, 8); head.writeUInt32LE(text.length, 12); head.writeUInt32LE(0x4e4f534a, 16);
      mid.writeUInt32LE(body.length, 0); mid.writeUInt32LE(0x004e4942, 4);
      fs.writeFileSync(path.join(out, name + '.glb'), Buffer.concat([head, text, mid, body]));
    }
    if (rank === RANKS[0]) console.log(`a card: ${(max[0] - min[0]).toFixed(3)} x ${(max[1] - min[1]).toFixed(4)} x ${(max[2] - min[2]).toFixed(3)} m, y ${min[1].toFixed(4)} .. ${max[1].toFixed(4)}`);
  }
  fs.rmSync(work, { recursive: true, force: true });
  console.log(`52 cards in ${path.relative(REPO, out)}`);
}
