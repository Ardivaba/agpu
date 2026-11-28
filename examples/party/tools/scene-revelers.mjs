// scene-revelers.mjs — the bodies Code/Revelers.gs drives (tools/build.mjs calls this): a skinned body per seat, each
// with the Reveler that paints it as the seat's look says (Code/Look.gs), the clips they share, and the Revelers that
// moves them. The models are tools/characters.mjs's (models/characters). A seat wears any body: one of each hangs out
// of sight on a rack (IDS.rack + its place in BODIES), and Revelers gives a seat's entity the mesh of the one it wears.
// What goes on a head and a face is the same: Synty's own attachments (characters.mjs's HEADS and FACES), one of each
// on a rack (IDS.headRack, IDS.faceRack), and an entity per seat for each (IDS.heads, IDS.faces) that takes the mesh of
// what the seat wears and is held on the head. The skatepark's helmets are two of the HEADS.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HEADS, FACES } from './characters.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const IDS = { bodies: 700000, clips: 699999, lamps: 700100, rack: 700400, headRack: 700500, faceRack: 700600, heads: 700700, faces: 700800 };
export const SEATS = 8;
export const packs = ({ downloads }) => ({
  farm: { dir: path.join(downloads, 'POLYGON_Farm_SourceFiles_v6'), fbx: 'FBX', lists: ['MaterialList_PolygonFarm.txt'], prefix: 'farm_' },
  egypt: { dir: path.join(downloads, 'POLYGON_AncientEgypt_SourceFiles_v3'), fbx: 'FBX', lists: ['MaterialList_PolygonAncientEgypt.txt'], prefix: 'egypt_' },
});
// the torch every seat carries in the dark (Revelers.gs holds it in the left hand), and what a look puts on a head and a face
export const assets = { rv_torch: 'apoc:SM_Prop_Flashlight_01', ...Object.fromEntries([...HEADS, ...FACES].map(item => [item.key, item.model])) };

export default function ({ scene, add, catalog }) {
  const file = path.join(root, 'models/characters/revelers.json');
  if (!fs.existsSync(file) || !fs.existsSync(path.join(root, 'Code/Revelers.gs'))) return;
  const people = JSON.parse(fs.readFileSync(file, 'utf8'));
  scene.meshes.push({ name: 'reveler_clips', gltf: 'models/characters/revelers-clips.glb' });
  for (const b of people.bodies) scene.meshes.push({ name: 'reveler_' + b.name, gltf: 'models/characters/revelers.glb', node: b.name });

  const away = [0, -400, 0];
  add({ id: IDS.clips, name: 'reveler clips', mesh: 'reveler_clips', position: away, visible: false, castShadows: false });
  for (let seat = 0; seat < SEATS; seat++) add({ id: IDS.bodies + seat, name: 'reveler ' + seat, mesh: 'reveler_' + people.bodies[seat].name, position: away, visible: false, components: [{ type: 'Reveler', Seat: seat }] });
  people.bodies.forEach((b, k) => add({ id: IDS.rack + k, name: 'body ' + b.name, mesh: 'reveler_' + b.name, position: away, visible: false, castShadows: false }));
  const torch = catalog.rv_torch?.parts[0];
  if (torch) {
    scene.meshes.push({ name: 'reveler_torch', gltf: torch.glb });
    for (let seat = 0; seat < SEATS; seat++) add({ id: IDS.lamps + seat, name: 'torch ' + seat, mesh: 'reveler_torch', position: away, visible: false, castShadows: false });
  }
  for (const [items, rack, worn, what] of [[HEADS, IDS.headRack, IDS.heads, 'head'], [FACES, IDS.faceRack, IDS.faces, 'face']]) {
    let first = null;
    items.forEach((item, k) => {
      const part = catalog[item.key]?.parts[0];
      if (!part) { console.log(`build: no ${item.model} for a ${what}: nothing is worn for choice ${k + 2}`); return; }
      scene.meshes.push({ name: item.key, gltf: part.glb });
      add({ id: rack + k, name: item.key, mesh: item.key, position: away, visible: false, castShadows: false });
      first ??= item.key;
    });
    if (first) for (let seat = 0; seat < SEATS; seat++) add({ id: worn + seat, name: `${what} ${seat}`, mesh: first, position: away, visible: false, castShadows: false });
  }
  add({ name: 'revelers', position: [0, 0, 0], components: [{ type: 'Revelers' }] });
}
