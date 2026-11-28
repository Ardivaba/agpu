// scene-crowd.mjs — the street's spectators (tools/build.mjs calls this): a skinned body each, of tools/characters.mjs's
// CROWD in turn, its top in a colour of its own (Spectator), and the Crowd that stands and animates them. They play
// the players' clips (scene-revelers.mjs loads those).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const IDS = { bodies: 701000 };
export const COUNT = 32;
const TOPS = [[0.85, 0.2, 0.22], [0.16, 0.36, 0.7], [0.93, 0.78, 0.25], [0.2, 0.55, 0.36], [0.82, 0.82, 0.8], [0.55, 0.3, 0.68], [0.95, 0.5, 0.2], [0.14, 0.15, 0.2], [0.3, 0.7, 0.75], [0.9, 0.45, 0.6], [0.5, 0.56, 0.3]];

export default function ({ scene, add }) {
  const file = path.join(root, 'models/characters/revelers.json');
  if (!fs.existsSync(file) || !fs.existsSync(path.join(root, 'Code/Crowd.gs'))) return;
  const crowd = JSON.parse(fs.readFileSync(file, 'utf8')).crowd || [];
  if (!crowd.length) return;
  for (const b of crowd) scene.meshes.push({ name: 'spectator_' + b.name, gltf: 'models/characters/spectators.glb', node: b.name });
  for (let i = 0; i < COUNT; i++) {
    const b = crowd[i % crowd.length];
    add({ id: IDS.bodies + i, name: 'spectator ' + i, mesh: 'spectator_' + b.name, position: [0, -400, 0], visible: false, components: [{ type: 'Spectator', Which: i, Tint: [...TOPS[(i * 7 + 3) % TOPS.length], 1] }] });
  }
  add({ name: 'crowd', position: [0, 0, 0], components: [{ type: 'Crowd' }] });
}
