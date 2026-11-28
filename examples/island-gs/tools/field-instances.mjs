// The field's placed instances (VegetationField + FieldInstances, docs/placed-instances.md): one scene entity per mesh,
// each a copied virtual-geometry mesh ("virtualCopies" = Copies, the most instances it draws in one frame: the largest on
// screen win). Reuses the prepared CC0 Quaternius meshes and their SGVG packages under the ignored models/ (cooking the
// missing ones with the virtual-geometry cooker), then rewrites the field_* entities and meshes of scene.json. Never
// downloads or changes the source assets.
//   node tools/field-instances.mjs
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const native = path.resolve(root, '../..');
// The prepared catalogs (ignored models/*/props.json), else the committed snapshot of the entries this tool uses
// (tools/field-instances-assets.json, written below; the converted Synty meshes and packages are committed).
const snapshotFile = path.join(root, 'tools/field-instances-assets.json');
function loadCatalog() {
  const snapshot = fs.existsSync(snapshotFile) ? JSON.parse(fs.readFileSync(snapshotFile, 'utf8')) : {};
  const prepared = Object.assign({}, ...['stylized', 'coastal', 'synty'].filter(folder => fs.existsSync(path.join(root, `models/${folder}/props.json`)))
    .map(folder => JSON.parse(fs.readFileSync(path.join(root, `models/${folder}/props.json`), 'utf8'))));
  return { ...snapshot, ...prepared };
}
let catalog = loadCatalog();
// species: VegetationField (0 palm, 1 broadleaf, 2 bush, 3 fern, 4 grass clump, 5 rock). Copies cover the plants within
// VegetationField.MeshRange at the densest the species grows (see planet-ground.md).
// Families (workstream E): the biome picks each plant's mesh family and its Variant carries it,
// Variant = (family + u) / Families( species ) (VegetationField.FamilyVariant): palm slot 5 families (palm, flat-top,
// dead, cactus, cypress), broadleaf slot 5 (broadleaf, pine, birch, swamp, snow pine), bush 2 (bush, bramble),
// grass clump 2 (lush, wispy). A mesh takes a variant range inside one family. Entity ids 1200..1219 are E's block.
const family = (species, f, a = 0, b = 1) => { const n = species <= 1 ? 5 : species === 2 || species === 4 ? 2 : 1; return [(f + a) / n, (f + b) / n]; };
const definitions = [
  // palm slot: palms (tropical coasts), flat-tops (savanna), dead trees (badlands, tundra, volcanic), cacti, cypresses
  { asset: 'qt_palm_3', name: 'field_palms', id: 40, species: 0, variants: family(0, 0, 0, 0.5), copies: 32768, scale: 1.5, shadows: true },
  { asset: 'qt_palm_1', name: 'field_palms_b', id: 1156, species: 0, variants: family(0, 0, 0.5, 1), copies: 32768, scale: 1.4, shadows: true },
  { asset: 'qt_twistedtree_1', name: 'field_flattop', id: 1200, species: 0, variants: family(0, 1), copies: 32768, scale: 0.42, shadows: true, leafMix: 0.85 },
  { asset: 'ad_dead_01', name: 'field_deadtree', id: 1201, species: 0, variants: family(0, 2), copies: 32768, scale: 1.1, shadows: true, leafMix: 0, snow: 0.8 },
  { asset: 'ad_cactus_03', name: 'field_cactus', id: 1206, species: 0, variants: family(0, 3), copies: 32768, scale: 1, shadows: true, leafMix: 0 },
  { asset: 'em_cypress_02', name: 'field_cypress', id: 1207, species: 0, variants: family(0, 4), copies: 32768, scale: 1.35, shadows: true, leafMix: 0 },
  // broadleaf slot: broadleaf (temperate, tropical), pines (boreal), birches (accent), swamp trees, snow-laden pines
  { asset: 'qt_commontree_5', name: 'field_canopy', id: 41, species: 1, variants: family(1, 0, 0, 0.55), copies: 32768, scale: 1.15, shadows: true },
  { asset: 'qt_commontree_1', name: 'field_canopy_b', id: 1157, species: 1, variants: family(1, 0, 0.55, 1), copies: 32768, scale: 1.1, shadows: true },
  { asset: 'am_pine_02', name: 'field_pine', id: 1202, species: 1, variants: family(1, 1, 0, 0.6), copies: 32768, scale: 0.95, shadows: true, leafMix: 0, snow: 0.6 },
  { asset: 'am_pine_01', name: 'field_pine_b', id: 1203, species: 1, variants: family(1, 1, 0.6, 1), copies: 32768, scale: 0.75, shadows: true, leafMix: 0, snow: 0.6 },
  { asset: 'adv_birch_02', name: 'field_birch', id: 1208, species: 1, variants: family(1, 2), copies: 32768, scale: 1.35, shadows: true, leafMix: 0 },
  { asset: 'sw_swamp_04', name: 'field_swamptree', id: 1209, species: 1, variants: family(1, 3), copies: 32768, scale: 1.3, shadows: true, leafMix: 0 },
  { asset: 'adv_pine_snow_03', name: 'field_snowpine', id: 1204, species: 1, variants: family(1, 4), copies: 32768, scale: 1.3, shadows: true, leafMix: 0, snow: 0.4 },
  // bush slot: leafy bushes, dry brambles
  { asset: 'qt_bush_common', name: 'field_bushes', id: 1158, species: 2, variants: family(2, 0), copies: 32768, scale: 1.2, shadows: false, leafMix: 0.94 },
  { asset: 'ad_bramble_01', name: 'field_bramble', id: 1210, species: 2, variants: family(2, 1), copies: 32768, scale: 0.9, shadows: false, leafMix: 0 },
  { asset: 'qt_rock_medium_2', name: 'field_rocks', id: 42, species: 5, variants: [0, 1], copies: 32768, scale: 0.8, shadows: true, snow: 1 },
  { asset: 'qt_fern_1', name: 'field_ferns', id: 43, species: 3, variants: [0, 1], copies: 32768, scale: 0.8, shadows: false },
  // grass clump slot: lush green grass (the island's grass, everywhere it is green), tall dry wispy grass (steppe,
  // savanna, tundra). Nanite instances like every other plant: no procedural blade field.
  // thin: FieldInstances.ThinStart, the distance where the meadow starts thinning (survivors widen to keep its cover):
  // about sqrt( copies / (2 x 7 per m^2 x 1.26 rad of view x 3.5) ) keeps a full meadow within the copies.
  { asset: 'qt_grass_common_short', name: 'field_grass', id: 1212, species: 4, variants: family(4, 0, 0, 0.65), copies: 16384, scale: 0.3, shadows: false, leafMix: 1, thin: 14 },
  { asset: 'qt_grass_common_tall', name: 'field_grass_tall', id: 1213, species: 4, variants: family(4, 0, 0.65, 1), copies: 16384, scale: 0.35, shadows: false, leafMix: 1, thin: 14 },
  { asset: 'qt_grass_wispy_tall', name: 'field_wispygrass', id: 1205, species: 4, variants: family(4, 1), copies: 16384, scale: 0.45, shadows: false, leafMix: 0, tone: [0.62, 0.55, 0.3], thin: 14 },
  // flowers: meadow glades (VegetationField.Flower)
  { asset: 'qt_flower_3_group', name: 'field_flowers', id: 1214, species: 7, variants: [0, 0.5], copies: 32768, scale: 0.27, shadows: false, leafMix: 0 },
  { asset: 'qt_flower_4_group', name: 'field_flowers_b', id: 1215, species: 7, variants: [0.5, 1], copies: 32768, scale: 0.22, shadows: false, leafMix: 0 },
  // stones (pebbles; on airless worlds the regolith field's boulders and stones, with field_rocks)
  { asset: 'qt_pebble_round_1', name: 'field_pebbles', id: 1211, species: 6, variants: [0, 1], copies: 32768, scale: 1, shadows: false, leafMix: 0, snow: 0.6 }
];

// One command end to end: prepare what is missing (the free Quaternius pack is downloaded by stylized-props.mjs; the
// Synty vegetation is converted from the locally owned packs in Downloads by synty-props.mjs --only-vegetation).
const ready = d => catalog[d.asset] && fs.existsSync(path.join(root, catalog[d.asset].mesh));
const missing = definitions.filter(d => !ready(d));
const prepare = (script, args) => {
  console.log(`preparing with ${script} ${args.join(' ')}`);
  const r = spawnSync(process.execPath, [path.join(root, 'tools', script), ...args], { cwd: root, stdio: 'inherit', windowsHide: true });
  if (r.status !== 0) throw Error(`${script} failed`);
};
if (missing.some(d => d.asset.startsWith('qt_') && !catalog[d.asset]?.mesh.includes('coastal'))) prepare('stylized-props.mjs', []);
if (missing.some(d => /^(ad|adv|am|em|sw)_/.test(d.asset))) prepare('synty-props.mjs', ['--only-vegetation']);
catalog = loadCatalog();

function vertexCount(file) {
  const source = fs.readFileSync(file);
  const jsonLength = source.readUInt32LE(12);
  const document = JSON.parse(source.subarray(20, 20 + jsonLength));
  if (document.meshes.length !== 1 || document.meshes[0].primitives.length !== 1)
    throw Error(`${file}: expected the already flattened single-primitive prepared mesh.`);
  return document.accessors[document.meshes[0].primitives[0].attributes.POSITION].count;
}
function sgvgSourceVertices(file) { return fs.readFileSync(file).readUInt32LE(8 + 4 * 16 + 8 + 9 * 8 + 64 + 24); }

const sceneFile = path.join(root, 'scene.json');
const before = fs.readFileSync(sceneFile, 'utf8');
const scene = JSON.parse(before);
const entities = [], meshes = [];
for (const d of definitions) {
  const asset = catalog[d.asset];
  if (!asset || !fs.existsSync(path.join(root, asset.mesh))) throw Error(`Missing asset ${d.asset}: stylized-props.mjs / coastal-props.mjs / synty-props.mjs --only-vegetation could not prepare it.`);
  // Plants get their own foliage packages (cards may merge and drop in coarse levels); rocks the island's own.
  const foliage = d.species !== 5 && d.species !== 6, file = foliage ? `models/virtual/foliage/${d.asset}.sgvg` : `models/virtual/${d.asset}.sgvg`;
  const glb = path.join(root, asset.mesh), sgvg = path.join(root, file);
  if (foliage || !fs.existsSync(sgvg)) {
    const r = spawnSync(process.execPath, [path.join(native, 'tools/virtual-geometry/build.mjs'), glb, sgvg, ...(foliage ? ['--foliage'] : [])], { cwd: native, encoding: 'utf8', windowsHide: true });
    if (r.status !== 0) throw Error(`cooking ${d.asset} failed:\n${r.stdout}${r.stderr}`);
  }
  const vertices = vertexCount(glb), source = sgvgSourceVertices(sgvg);
  if (vertices !== source) throw Error(`${d.asset}: SGVG has ${source} source vertices, the mesh ${vertices}.`);
  meshes.push({ name: d.name, gltf: asset.mesh, virtualGeometry: file, virtualCopies: d.copies });
  entities.push({ id: d.id, name: d.name, position: [0, 0, 0], mesh: d.name, material: 'prop', castShadows: d.shadows,
    components: [{ type: 'FieldInstances', Species: d.species, VariantMin: d.variants[0], VariantMax: d.variants[1],
      Copies: d.copies, VerticesPerCopy: vertices, BaseScale: d.scale, AssetHeight: asset.max[1] - asset.min[1],
      RootRadius: asset.rootRadius, Albedo: asset.albedo, Normal: asset.normal, Atlas: asset.multi,
      LeafMaterials: asset.leafMaterials, AlphaCutoff: asset.alphaCutoff, LeafMix: d.leafMix ?? 0.7, LodBias: d.lodBias ?? 1, SnowDust: d.snow ?? 0, Tone: d.tone ?? [1, 1, 1],
      Shadows: d.shadows, ThinStart: d.thin ?? 0 }] });
}
const isField = name => typeof name === 'string' && name.startsWith('field_');
let at = scene.entities.findIndex(e => isField(e.name));
scene.entities = scene.entities.filter(e => !isField(e.name));
scene.entities.splice(at < 0 ? scene.entities.length : at, 0, ...entities);
at = scene.meshes.findIndex(m => isField(m.name));
scene.meshes = scene.meshes.filter(m => !isField(m.name));
scene.meshes.splice(at < 0 ? scene.meshes.length : at, 0, ...meshes);
let text = JSON.stringify(scene, null, 2) + '\n';
if (before.includes('\r\n')) text = text.replace(/\n/g, '\r\n');
if (text !== before) fs.writeFileSync(sceneFile, text);
// The committed snapshot of the catalog entries used here (a checkout with the committed meshes needs no packs).
const snapshot = Object.fromEntries(definitions.map(d => [d.asset, catalog[d.asset]]));
fs.writeFileSync(snapshotFile, JSON.stringify(snapshot, null, 2) + '\n');
console.log(JSON.stringify(definitions.map(d => ({ name: d.name, species: d.species, copies: d.copies })), null, 1));
