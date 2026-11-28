// palm-city-ragdolls.mjs — the ragdoll entities of the beach scene (tools/palm-city.mjs calls ragdollEntities).
//
// The ragdolls as the island has them (the solver, brain, skin, the 128 figures and the playtest: docs/
// ragdoll-port.md), copied from the island's scene with the crowd on the sand by the water's edge, facing out. Their
// skin is the Synty Palm City characters (tools/synty-character.mjs: models/synty-chr/palmcity.glb, one body per
// node, and ragdoll/synty-*.bin for the solver, the joint model and the skin map); the figures cycle through the
// bodies the manifest lists. Without the Synty files (the tool not run yet) the citizen stays the skin.
import fs from 'node:fs';
import path from 'node:path';

/** The ragdoll entities and the meshes they use: repo = the repository root, root = the synty project, crowd = the
 *  chart point [x, y above ground, z] the standing crowd gathers at. */
export function ragdollEntities(repo, root, crowd) {
  const island = JSON.parse(fs.readFileSync(path.join(repo, 'examples/island-gs/scene.json'), 'utf8'));
  // Sidekick's characters when they are built (they have faces), else the pack's
  const sidekick = path.join(root, 'models/synty-chr/sidekick.json');
  const faces = fs.existsSync(sidekick);
  const prefix = faces ? 'sidekick' : 'synty';
  const manifest = faces ? sidekick : path.join(root, 'models/synty-chr/palmcity.json');
  const synty = fs.existsSync(manifest) ? JSON.parse(fs.readFileSync(manifest, 'utf8')) : null;
  const bodies = synty ? synty.bodies.filter(b => !b.placed) : [];
  const entities = [], meshes = [], used = new Set();
  for (const e of island.entities) {
    if (!(e.components || []).some(c => /^Ragdoll/.test(c.type))) continue;
    const copy = JSON.parse(JSON.stringify(e));
    for (const c of copy.components) {
      if (c.type === 'RagdollPlay') { c.BeachCount = 0; c.CityCount = 0; /* nobody at start: the developer spawns them (T, Y) */ c.CityChart = crowd; c.CityRadius = 1.8; if (faces) c.NearCount = bodies.length; }
      if (c.type === 'RagdollFigure') {
        c.ChartPosition = crowd;
        if (bodies.length) {
          const body = bodies[((c.Ragdoll ?? 0) + bodies.length) % bodies.length];
          copy.mesh = `chr_${body.name}`; copy.name = `${body.name}_${c.Ragdoll}`; c.Lods = false; used.add(body.name);
          if (faces) c.Body = bodies.indexOf(body);
        }
      }
      if (synty && c.type === 'Ragdoll') { c.Build = `ragdoll/${prefix}-build.bin`; c.JointModel = `ragdoll/${prefix}-joints.bin`; }
      if (synty && c.type === 'RagdollBrain') c.JointModel = `ragdoll/${prefix}-joints.bin`;   // the brain's own copy (RagdollCharacter.gs)
      if (synty && c.type === 'RagdollSkin') c.Skin = `ragdoll/${prefix}-skin.bin`;
    }
    entities.push(copy);
  }
  if (synty) for (const b of bodies) if (used.has(b.name)) meshes.push({ name: `chr_${b.name}`, gltf: `models/synty-chr/${synty.glb}`, node: b.node });
  else {
    const citizen = new Set(entities.map(e => e.mesh).filter(Boolean));
    for (const m of island.meshes || []) if (citizen.has(m.name) || /^citizen_lod/.test(m.name)) meshes.push(m);
  }
  return { entities, meshes, bodies: [...used] };
}
