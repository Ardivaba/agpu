// The walker's kit on Palm Island: the inventory, the gun and its view models, the HUD, the vitals, the bags of what
// is put down, the bullets' emitters, and crates to search by the arrival beach. The components, models, icons and
// sounds are Palm City's (examples/synty): this copies what they need into this project and adds their
// entities to a scene. build-island.mjs calls addWalkerKit before it writes the scene; run on its own it applies the
// kit to the scene files as they are:
//   node examples/palm-island/tools/walker-kit.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const CITY = path.join(ROOT, '..', 'synty');
const KIT_IDS = id => (id >= 19 && id <= 39) || (id >= 57 && id <= 59) || id === 19990 || id === 19992;
const STASH_ID = 20000;

// crates ahead of the walker's start, by what they hold (SyntyStash.Loot): along its heading, left and right of it
const STASHES = [[4.5, -1.6, 0], [7.5, 1.8, 1], [10.5, -1.4, 2], [13.5, 2.0, 3]];

function glbImages(file) {
  const b = fs.readFileSync(file), n = b.readUInt32LE(12);
  return (JSON.parse(b.toString('utf8', 20, 20 + n)).images || []).map(i => i.uri).filter(Boolean);
}

/** Copies the kit's models (with the textures they name), the item icons and the sounds from Palm City. */
export function copyKitAssets(city) {
  const meshes = new Set();
  for (const e of city.entities) if ((KIT_IDS(e.id) || e.name === 'stash') && e.mesh) meshes.add(e.mesh);
  for (const name of meshes) {
    const m = city.meshes.find(x => x.name === name);
    const from = path.join(CITY, m.gltf), to = path.join(ROOT, m.gltf);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(from, to);
    for (const uri of glbImages(from)) {
      const image = path.join(path.dirname(to), uri);
      fs.mkdirSync(path.dirname(image), { recursive: true });
      if (!fs.existsSync(image)) fs.copyFileSync(path.join(path.dirname(from), uri), image);
    }
  }
  // the mouths of the voices' lines and the faces' controls (SyntyVoices, RagdollFigure)
  fs.mkdirSync(path.join(ROOT, 'ragdoll'), { recursive: true });
  for (const data of ['voice-mouth.bin', 'voice-text.bin', 'sidekick-face.bin']) if (fs.existsSync(path.join(CITY, 'ragdoll', data))) fs.copyFileSync(path.join(CITY, 'ragdoll', data), path.join(ROOT, 'ragdoll', data));
  fs.mkdirSync(path.join(ROOT, 'textures'), { recursive: true });
  for (const picture of ['items.png', 'ui-kit.png']) fs.copyFileSync(path.join(CITY, 'textures', picture), path.join(ROOT, 'textures', picture));
  const manifest = path.join(ROOT, 'project.json'), project = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  // the voices and the small sounds are Palm City's, whichever it has now
  project.sgpu.events.sounds = project.sgpu.events.sounds.filter(name => !name.startsWith('sounds/voice/') && !name.startsWith('sounds/fx/') && !name.startsWith('sounds/music/'));
  const sounds = project.sgpu.events.sounds, wanted = JSON.parse(fs.readFileSync(path.join(CITY, 'project.json'), 'utf8')).sgpu.events.sounds;
  // the gun's sounds are named by their place in the list: the lists must agree up to them
  for (let i = 0; i < wanted.length; i++) {
    if (i < sounds.length) { if (sounds[i] !== wanted[i]) throw new Error(`sound ${i} is ${sounds[i]} here and ${wanted[i]} in Palm City`); continue; }
    sounds.push(wanted[i]);
    fs.mkdirSync(path.dirname(path.join(ROOT, wanted[i])), { recursive: true });
    if (fs.existsSync(path.join(CITY, wanted[i]))) fs.copyFileSync(path.join(CITY, wanted[i]), path.join(ROOT, wanted[i]));   // (a record is there only where its pack is)
  }
  // the people's voices play in slots past the default 32
  const voices = JSON.parse(fs.readFileSync(path.join(CITY, 'project.json'), 'utf8')).sgpu.events.voices;
  if (voices) project.sgpu.events.voices = Math.max(project.sgpu.events.voices || 0, voices);
  fs.writeFileSync(manifest, JSON.stringify(project, null, 2) + '\n');
  return meshes;
}

/** Adds the kit's entities to a scene (replacing a kit added before). heightAt( x, z ) is the ground there. */
export function addWalkerKit(scene, heightAt) {
  const city = JSON.parse(fs.readFileSync(path.join(CITY, 'scene.json'), 'utf8'));
  const meshes = copyKitAssets(city);
  scene.entities = scene.entities.filter(e => !KIT_IDS(e.id) && e.name !== 'stash');
  for (const name of meshes) if (!scene.meshes.some(m => m.name === name)) scene.meshes.push(structuredClone(city.meshes.find(m => m.name === name)));
  const count = {};
  const add = e => { const k = count[e.name] = (count[e.name] ?? -1) + 1; e.editorId = `generated:${e.name}#${k}`; scene.entities.push(e); };
  for (const e of city.entities) if (KIT_IDS(e.id)) add(structuredClone(e));

  const shells = scene.entities.find(e => e.components?.some(c => c.type === 'SyntyShells'));
  const theirs = city.entities.find(e => e.components?.some(c => c.type === 'SyntyShells')).components.find(c => c.type === 'SyntyShells');
  if (!shells) throw new Error('the scene has no SyntyShells: the gun needs it');
  Object.assign(shells.components.find(c => c.type === 'SyntyShells'), { BulletFlash: theirs.BulletFlash, BulletDust: theirs.BulletDust, BulletSparks: theirs.BulletSparks, Casing: theirs.Casing });

  const walker = scene.entities.find(e => e.components?.some(c => c.type === 'FlatWalker')).components.find(c => c.type === 'FlatWalker');
  const yaw = walker.StartYaw * Math.PI / 180, ahead = [Math.sin(yaw), Math.cos(yaw)], side = [Math.cos(yaw), -Math.sin(yaw)];
  const samples = city.entities.filter(e => e.name === 'stash');
  STASHES.forEach(([along, across, loot], index) => {
    const src = samples.find(e => e.components.some(c => c.type === 'SyntyStash' && c.Loot === loot));
    const x = walker.Start[0] + ahead[0] * along + side[0] * across, z = walker.Start[2] + ahead[1] * along + side[1] * across;
    const turn = (walker.StartYaw + 20 + index * 35) * Math.PI / 360;
    add({ ...structuredClone(src), id: STASH_ID + index, position: [+x.toFixed(3), +heightAt(x, z).toFixed(3), +z.toFixed(3)], rotation: [0, +Math.sin(turn).toFixed(5), 0, +Math.cos(turn).toFixed(5)],
      components: [{ type: 'SyntyStash', Index: index, Loot: loot }] });
  });
  // the slot machine's screen (Code/PalmSlots.gsx), where there is a casino to play in
  scene.entities = scene.entities.filter(e => !e.components?.some(c => c.type === 'PalmSlots' || c.type === 'PalmSeat' || c.type === 'PalmPoker'));
  // (and the keys of its seats: Code/PalmSeat.gsx)
  if (scene.entities.some(e => e.components?.some(c => c.type === 'PalmCasino'))) {
    add({ id: 19991, name: 'slots screen', position: [0, 0, 0], components: [{ type: 'PalmSlots' }] });
    add({ id: 19993, name: 'seat keys', position: [0, 0, 0], components: [{ type: 'PalmSeat' }] });
    add({ id: 19994, name: 'poker place', position: [0, 0, 0], components: [{ type: 'PalmPoker' }] });
  }
  scene.entities.sort((a, b) => a.id - b.id);
  return scene;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { createWorld } = await import('./world.mjs');
  const world = createWorld();
  for (const name of ['scene.json', 'scene.generated.json']) {
    const file = path.join(ROOT, name);
    const scene = addWalkerKit(JSON.parse(fs.readFileSync(file, 'utf8')), world.height);
    const before = fs.readFileSync(file, 'utf8'), text = JSON.stringify(scene, null, 2) + '\n';
    fs.writeFileSync(file, before.includes('\r\n') ? text.replace(/\n/g, '\r\n') : text);
    console.log(name, scene.entities.length, 'entities');
  }
}
