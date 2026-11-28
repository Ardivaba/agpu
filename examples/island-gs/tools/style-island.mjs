// Replace the scanned prop collection with authored stylized assets, retaining scene identities and placements.
// Run stylized-props.mjs first, then: node examples/island-gs/tools/style-island.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const catalog = JSON.parse(fs.readFileSync(path.join(root, "models/stylized/props.json"), "utf8"));
const scenePath = path.join(root, "scene.json");
const original = fs.readFileSync(scenePath, "utf8");
const scene = JSON.parse(original);
const trees = ["qt_commontree_1", "qt_commontree_2", "qt_commontree_3", "qt_twistedtree_1", "qt_twistedtree_3"];
const rocks = ["qt_rock_medium_1", "qt_rock_medium_2", "qt_rock_medium_3"];
const plants = ["qt_fern_1", "qt_plant_1_big", "qt_fern_1", "qt_bush_common", "qt_plant_1", "qt_plant_1"];
const used = new Set();
let count = 0;
for (const entity of scene.entities) {
  const prop = entity.components?.find(c => c.type === "Prop");
  if (!prop) continue;
  const choices = prop.Kind === 1 ? trees : prop.Kind === 0 ? rocks : plants;
  const name = choices[entity.id % choices.length];
  const asset = catalog[name];
  if (!asset || !fs.existsSync(path.join(root, asset.mesh))) throw new Error(`Missing prepared asset ${name}.`);
  // The imported meshes are grounded at y=0. Keep tree/rock heights; cap undergrowth at human scale.
  const height = prop.Kind === 2 ? Math.min(Math.max(prop.Height || 1, 0.35), 1.2) : Math.max(prop.Height || 1, 0.1);
  const scale = height / Math.max(asset.max[1] - asset.min[1], 0.01);
  entity.mesh = name;
  entity.name = `${asset.original} ${entity.id}`;
  entity.scale = [scale, scale, scale];
  entity.castShadows = true;
  Object.assign(prop, { Albedo: asset.albedo, Normal: asset.normal, Atlas: asset.multi,
    LeafMaterials: asset.leafMaterials, AlphaCutoff: asset.alphaCutoff,
    Height: height, LeafPalette: [0.065 + (entity.id % 3) * 0.012, 0.19, 0.045, 0.94],
    Sway: prop.Kind === 1 ? 0.4 : prop.Kind === 2 ? 0.65 : 0 });
  used.add(name);
  count++;
}
// Generated palms use the same cutout in the native shadow fragment and visible pass.
const palms = scene.entities.find(e => e.components?.some(c => c.type === "Palms"));
if (palms) palms.castShadows = true;
const referenced = new Set(scene.entities.map(e => e.mesh).filter(Boolean));
scene.meshes = scene.meshes.filter(m => referenced.has(m.name) && !used.has(m.name));
scene.meshes.push(...[...used].sort().map(name => ({ name, gltf: catalog[name].mesh })));
// Keep a local recovery copy once; subsequent runs are deterministic and do not destroy the original placement.
const backup = path.join(root, ".sgpu/before-stylized-scene.json");
fs.mkdirSync(path.dirname(backup), { recursive: true });
if (!fs.existsSync(backup)) fs.writeFileSync(backup, original);
fs.writeFileSync(scenePath, JSON.stringify(scene, null, 2) + "\n");
console.log(`Styled ${count} existing props using ${used.size} meshes; preserved positions, rotations and IDs.`);
