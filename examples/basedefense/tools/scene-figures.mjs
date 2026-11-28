// scene-figures.mjs — the bodies Code/Figures.gs drives (tools/build.mjs calls this): a skinned body for every zombie
// Horde can hold and every survivor Squad can, a weapon for each survivor's hand, and one hidden body of every look
// and weapon, by whose mesh the others change theirs. The models are tools/characters.mjs's (models/people).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const IDS = { dead: 600000, living: 610000, arms: 620000, bodies: 640000, weapons: 641000 };
export const DEAD = 256, LIVING = 24;

export default function ({ scene, add }) {
  const file = path.join(root, 'models/people/people.json');
  if (!fs.existsSync(file) || !fs.existsSync(path.join(root, 'Code/Figures.gs'))) return;
  const people = JSON.parse(fs.readFileSync(file, 'utf8'));
  scene.meshes.push({ name: 'people_clips', gltf: 'models/people/clips.glb' });
  for (const b of people.bodies) for (const far of ['', '_far']) scene.meshes.push({ name: 'chr_' + b.name + far, gltf: 'models/people/people.glb', node: b.name + far });
  for (const a of people.arms) scene.meshes.push({ name: a.name, gltf: a.glb });

  const away = [0, -60, 0];
  add({ id: IDS.bodies - 1, name: 'figure clips', mesh: 'people_clips', position: away, visible: false, castShadows: false });
  people.bodies.forEach((b, k) => ['', '_far'].forEach((far, f) => add({ id: IDS.bodies + k * 2 + f, name: 'look ' + b.name + far, mesh: 'chr_' + b.name + far, position: away, visible: false, castShadows: false })));
  for (const a of people.arms) add({ id: IDS.weapons + a.kind, name: 'look ' + a.name, mesh: a.name, position: away, visible: false, castShadows: false });

  for (let i = 0; i < DEAD; i++) add({ id: IDS.dead + i, name: 'zombie', mesh: 'chr_zombie_1_far', position: away, visible: false, components: [{ type: 'Figure', Index: i, Living: false }] });
  for (let i = 0; i < LIVING; i++) {
    add({ id: IDS.living + i, name: 'survivor', mesh: 'chr_survivor_1', position: away, visible: false, components: [{ type: 'Figure', Index: i, Living: true }] });
    add({ id: IDS.arms + i, name: 'weapon', mesh: people.arms[0].name, position: away, visible: false, components: [{ type: 'FigureWeapon', Index: i }] });
  }
}
