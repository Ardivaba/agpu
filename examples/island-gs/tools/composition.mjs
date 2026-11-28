// Site templates -> GPU tables + scene entities (docs/sites.md, biomes.md "Placement model"; workstream F).
//   node examples/island-gs/tools/composition.mjs
// Reads every template in sites/*.json (authored in the A&GPU editor and exported by tools/site-export.mjs, or written
// by hand), resolves their parts against the converted asset catalogs (Assets/biomes, models/*), cooks any missing SGVG
// package, then writes:
//   Code/BiomeKits.gs   the templates as constant tables (tiers, suitability, footprint, paint, anchors, parts);
//   scene.json          one composed Prop entity per used asset (a copied virtual-geometry mesh), named compose_*,
//                       plus the PlacedSites entity (sites/placed.bin: tools/bake-sites.mjs). Idempotent.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const native = path.resolve(root, '../..');
const read = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const BIOMES = ['Ice', 'Tundra', 'Boreal', 'Temperate', 'Grassland', 'Desert', 'Savanna', 'Tropical', 'Wetland', 'Alpine', 'Beach', 'Mediterranean', 'Badlands', 'Oasis', 'Volcanic'];
// Tiers (sites.md) = BiomeComposition layers.
const TIERS = { major: 0, natural: 1, site: 2, minor: 3, formation: 4 };
const FLAGS = { landing: 1, shore: 2, outcrop: 4, lit: 8, ridge: 16, slope: 32 };
const SEATS = { ground: 0, sea: 1, flat: 2 };
const PAINT = { trodden: 0, flagstone: 1, sand: 2, snow: 3, path: 4 };
const MAX_PARTS = 48, MAX_PAINT = 8, MAX_LIGHTS = 4;

// Asset catalogs: the committed biome set first, then the island's prepared (regenerable) sets.
const catalogs = [['Assets/biomes', 'Assets/biomes/props.json'], ...['harbor', 'synty', 'stylized', 'coastal', 'cave'].map(f => [`models/${f}`, `models/${f}/props.json`])];
const assets = new Map();
for (const [dir, file] of catalogs) {
  const full = path.join(root, file);
  if (!fs.existsSync(full)) continue;
  for (const [key, a] of Object.entries(read(full))) if (!assets.has(key)) assets.set(key, { ...a, dir, key });
}
function sgvgOf(a) {
  if (a.dir === 'Assets/biomes') return `Assets/biomes/${a.key}.sgvg`;
  return `models/virtual/${a.key}.sgvg`;
}
function vertexCount(file) {
  const source = fs.readFileSync(file), jsonLength = source.readUInt32LE(12);
  const doc = JSON.parse(source.subarray(20, 20 + jsonLength));
  return doc.meshes.reduce((n, m) => n + m.primitives.reduce((k, p) => k + doc.accessors[p.attributes.POSITION].count, 0), 0);
}
function sgvgSourceVertices(file) { return fs.readFileSync(file).readUInt32LE(8 + 4 * 16 + 8 + 9 * 8 + 64 + 24); }

const templates = fs.readdirSync(path.join(root, 'sites')).filter(f => f.endsWith('.json')).sort()
  .map(f => ({ file: f, ...read(path.join(root, 'sites', f)) }));
const meshes = [], meshIndex = new Map();
const useMesh = key => {
  if (meshIndex.has(key)) return meshIndex.get(key);
  const a = assets.get(key);
  if (!a) throw Error(`unknown asset "${key}" (convert it with synty-props.mjs --set tools/biome-assets.json)`);
  meshIndex.set(key, meshes.length); meshes.push(a); return meshes.length - 1;
};
const kits = [], parts = [], paints = [], lights = [];
const deg = d => (d || 0) * Math.PI / 180;
for (const t of templates) {
  if (!(t.tier in TIERS)) throw Error(`${t.file}: tier must be one of ${Object.keys(TIERS)}`);
  const req = t.requirements || {}, fp = t.footprint || {}, an = t.anchors || {};
  let biomes = 0;
  for (const b of t.biomes || []) { const i = BIOMES.indexOf(b); if (i < 0) throw Error(`${t.file}: unknown biome ${b}`); biomes |= 1 << i; }
  let flags = 0;
  if (an.landing) flags |= FLAGS.landing;
  if (req.shore) flags |= FLAGS.shore;
  if (t.outcrop) flags |= FLAGS.outcrop;
  if ((an.lights || []).length) flags |= FLAGS.lit;
  if (req.ridge) flags |= FLAGS.ridge;
  if (req.wantsSlope) flags |= FLAGS.slope;
  const first = parts.length;
  // Variant groups: one part of each named group survives per site (the seed picks).
  const groups = new Map();
  for (const p of t.parts) if (p.group) groups.set(p.group, (groups.get(p.group) || 0) + 1);
  const groupIds = [...groups.keys()], seen = new Map();
  for (const p of t.parts) {
    const mesh = useMesh(p.asset), a = meshes[mesh];
    const g = p.group ? groupIds.indexOf(p.group) + 1 : 0, gi = p.group ? (seen.set(p.group, (seen.get(p.group) || 0) + 1).get(p.group) - 1) : 0;
    const j = p.jitter || {};
    parts.push({ mesh, x: p.at[0], y: p.at[1] || 0, z: p.at[2], yaw: deg(p.yaw), scale: p.scale || 1,
      jitterAt: j.at || 0, jitterYaw: deg(j.yaw), jitterScale: j.scale || 0, keep: p.optional ?? 1,
      group: g, groupIndex: gi, groupCount: p.group ? groups.get(p.group) : 1, seat: SEATS[p.seat || 'ground'], tilt: p.tilt ? 1 : 0 });
  }
  if (parts.length - first > MAX_PARTS) throw Error(`${t.file}: ${parts.length - first} parts (max ${MAX_PARTS})`);
  const paintFirst = paints.length;
  for (const p of t.paint || []) {
    const from = p.from || p.at, to = p.to || p.at;
    paints.push({ x0: from[0], z0: from[1], x1: to[0], z1: to[1], width: p.width || p.radius || 2, type: PAINT[p.type || 'trodden'] });
  }
  if (paints.length - paintFirst > MAX_PAINT) throw Error(`${t.file}: too many paint strokes`);
  const lightFirst = lights.length;
  for (const l of an.lights || []) lights.push({ x: l.at[0], y: l.at[1], z: l.at[2], color: l.color || [1, 0.6, 0.3], range: l.range || 8 });
  if (lights.length - lightFirst > MAX_LIGHTS) throw Error(`${t.file}: too many lights`);
  kits.push({ id: t.id, file: t.file, tier: TIERS[t.tier], biomes, weight: req.weight ?? 1, flags,
    clearing: fp.clearing || 20, core: fp.core || (fp.clearing || 20) * 0.5, flatten: fp.flatten ?? (fp.clearing || 20) * 0.75,
    skirt: fp.skirt ?? 14, maxTerraform: fp.maxTerraform ?? 4, minHeight: req.height?.[0] ?? 1.2, maxHeight: req.height?.[1] ?? 110,
    maxSlope: req.slope ?? 0.12, landing: Array.isArray(an.landing) ? an.landing : [0, 0], first, count: parts.length - first,
    paintFirst, paintCount: paints.length - paintFirst, lightFirst, lightCount: lights.length - lightFirst, name: t.name || t.id,
    feature: (t.names?.feature || [t.name || t.id]) });
}
const f = v => { const s = Number(v).toFixed(4).replace(/\.?0+$/, ''); return (s === '-0' ? '0' : s) + 'f'; };
const v4 = (a, b, c, d) => `new Vector4( ${f(a)}, ${f(b)}, ${f(c)}, ${f(d)} )`;
const list = (items, per = 4) => items.length ? items.map((x, i) => (i % per === 0 ? '\n\t\t' : ' ') + x + ',').join('') + '\n\t' : ' new Vector4( 0f, 0f, 0f, 0f ) ';
const ints = items => items.length ? items.join(', ') : '0';
const out = `using static Sandbox.Gpu.Glsl;

// GENERATED by tools/composition.mjs from sites/*.json: do not edit (edit the templates and rerun the tool).
/// <summary>The site templates (sites.md) as constant tables: per kit its tier (BiomeComposition layer), biome mask,
/// suitability (height band, slope, flags), footprint (clearing, no-decor core, flatten radius and skirt, the most
/// terraforming it may do), landing anchor, paint strokes, lights and parts; per part its mesh (a composed Prop
/// entity), local placement (x right, z forward = the approach, y above its seat), jitter, keep probability, variant
/// group, seat and draw range.</summary>
public static class BiomeKits
{
	public const int KitCount = ${kits.length};
	public const int PartCount = ${parts.length};
	public const int MeshCount = ${meshes.length};
	public const int MaxParts = ${MAX_PARTS};
	public const int FlagLanding = ${FLAGS.landing};
	public const int FlagShore = ${FLAGS.shore};
	public const int FlagOutcrop = ${FLAGS.outcrop};
	public const int FlagLit = ${FLAGS.lit};
	public const int FlagRidge = ${FLAGS.ridge};
	public const int FlagSlope = ${FLAGS.slope};
	public const int SeatGround = 0;
	public const int SeatSea = 1;
	public const int SeatFlat = 2;
	public const int PaintTrodden = 0;
	public const int PaintFlagstone = 1;
	public const int PaintSand = 2;
	public const int PaintSnow = 3;
	public const int PaintPath = 4;
	// ${kits.map((k, i) => `${i} ${k.id}`).join(', ')}
	public static readonly int[] KitLayer = { ${ints(kits.map(k => k.tier))} };
	public static readonly int[] KitBiomes = { ${ints(kits.map(k => k.biomes))} };
	public static readonly int[] KitFlags = { ${ints(kits.map(k => k.flags))} };
	public static readonly float[] KitWeight = { ${kits.map(k => f(k.weight)).join(', ')} };
	/// <summary>x clearing radius, y min height, z max height, w max slope.</summary>
	public static readonly Vector4[] KitShape = {${list(kits.map(k => v4(k.clearing, k.minHeight, k.maxHeight, k.maxSlope)))}};
	/// <summary>x no-decor core radius, y flatten radius, z skirt, w max terraform (m of height change).</summary>
	public static readonly Vector4[] KitFootprint = {${list(kits.map(k => v4(k.core, k.flatten, k.skirt, k.maxTerraform)))}};
	/// <summary>xy landing anchor (local x, z; 0,0 = none), z first paint stroke, w paint strokes.</summary>
	public static readonly Vector4[] KitAnchors = {${list(kits.map(k => v4(k.landing[0], k.landing[1], k.paintFirst, k.paintCount)))}};
	public static readonly int[] KitFirst = { ${ints(kits.map(k => k.first))} };
	public static readonly int[] KitParts = { ${ints(kits.map(k => k.count))} };
	public static readonly int[] KitLightFirst = { ${ints(kits.map(k => k.lightFirst))} };
	public static readonly int[] KitLights = { ${ints(kits.map(k => k.lightCount))} };
	/// <summary>Per part: mesh index (Prop.ComposeMesh).</summary>
	public static readonly int[] PartMesh = { ${ints(parts.map(p => p.mesh))} };
	/// <summary>x, z local position (m), y yaw (radians), w scale.</summary>
	public static readonly Vector4[] PartPlace = {${list(parts.map(p => v4(p.x, p.yaw, p.z, p.scale)))}};
	/// <summary>x height above the seat (m), y position jitter (m), z yaw jitter (radians), w keep probability.</summary>
	public static readonly Vector4[] PartExtra = {${list(parts.map(p => v4(p.y, p.jitterAt, p.jitterYaw, p.keep)))}};
	/// <summary>x variant group (0 none), y index in it, z group size, w unused (a part draws while it covers a pixel).</summary>
	public static readonly Vector4[] PartGroup = {${list(parts.map(p => v4(p.group, p.groupIndex, p.groupCount, 0)))}};
	/// <summary>x seat (0 ground, 1 sea level, 2 the site's flat height), y tilt to the ground, z scale jitter.</summary>
	public static readonly Vector4[] PartSeat = {${list(parts.map(p => v4(p.seat, p.tilt, p.jitterScale, 0)))}};
	/// <summary>Paint strokes: xy from, zw to (local x, z).</summary>
	public static readonly Vector4[] PaintLine = {${list(paints.map(p => v4(p.x0, p.z0, p.x1, p.z1)))}};
	/// <summary>x width (radius for a dab), y type (PaintTrodden...).</summary>
	public static readonly Vector4[] PaintInfo = {${list(paints.map(p => v4(p.width, p.type, 0, 0)))}};
	/// <summary>Lights: xyz local position, w range (m); colour in LightColor.</summary>
	public static readonly Vector4[] LightPlace = {${list(lights.map(l => v4(l.x, l.y, l.z, l.range)))}};
	public static readonly Vector4[] LightColor = {${list(lights.map(l => v4(l.color[0], l.color[1], l.color[2], 0)))}};

	/// <summary>Discovery names: each kit's feature words (sites.md name grammar).</summary>
	public static readonly string[] Features = { ${kits.flatMap(k => k.feature).map(w => JSON.stringify(w)).join(', ')} };
	public static readonly int[] KitFeatureFirst = { ${ints(kits.map((k, i) => kits.slice(0, i).reduce((n, q) => n + q.feature.length, 0)))} };
	public static readonly int[] KitFeatureCount = { ${ints(kits.map(k => k.feature.length))} };

	public static float KitFlatten( int kit ) => KitFootprint[kit].y > 0f ? 1f : 0f;
	/// <summary>The best-scoring template of a layer for a biome and height (score = weight, randomised by the seed's
	/// roll for ties); -1 when none fits.</summary>
	public static int Pick( int layer, int biome, float height, float roll )
	{
		int best = -1;
		float bestScore = 0f;
		for ( int k = 0; k < Loop.Rolled( KitCount ); k++ )
		{
			if ( KitLayer[k] != layer || (KitBiomes[k] & (1 << biome)) == 0 ) continue;
			var shape = KitShape[k];
			if ( height < shape.y || height > shape.z ) continue;
			float score = KitWeight[k] * (0.5f + Random.Float( Random.Hash( (uint)(k + 1) * 0x9E3779B1u ^ floatBitsToUint( roll ) ) ));
			if ( score > bestScore ) { bestScore = score; best = k; }
		}
		return best;
	}
}
`;
const codeFile = path.join(root, 'Code/BiomeKits.gs');
if (!fs.existsSync(codeFile) || fs.readFileSync(codeFile, 'utf8') !== out) fs.writeFileSync(codeFile, out);

// Scene entities: one copied-VG mesh per used asset.
const sceneFile = path.join(root, 'scene.json');
const before = fs.readFileSync(sceneFile, 'utf8');
const scene = JSON.parse(before);
const entities = [], sceneMeshes = [];
let id = 3000;
for (let i = 0; i < meshes.length; i++) {
  const a = meshes[i], sgvg = sgvgOf(a), glb = path.join(root, a.mesh);
  const foliage = !!a.foliage;
  if (!fs.existsSync(path.join(root, sgvg))) {
    const r = spawnSync(process.execPath, [path.join(native, 'tools/virtual-geometry/build.mjs'), glb, path.join(root, sgvg), ...(foliage ? ['--foliage'] : [])], { cwd: native, encoding: 'utf8', windowsHide: true });
    if (r.status !== 0) throw Error(`cooking ${a.key} failed:\n${r.stdout}${r.stderr}`);
  }
  const vertices = vertexCount(glb), source = sgvgSourceVertices(path.join(root, sgvg));
  if (vertices !== source) throw Error(`${a.key}: SGVG has ${source} source vertices, the mesh ${vertices}.`);
  // Copies: the ceiling of this mesh's instances in view at once (Prop.MaxCopies); only the live ones cost anything.
  const copies = 1024;
  const name = `compose_${a.key}`;
  const height = a.max[1] - a.min[1];
  const extent = Math.max(...a.max.map((v, k) => v - a.min[k]));
  sceneMeshes.push({ name, gltf: a.mesh, virtualGeometry: sgvg, virtualCopies: copies });
  entities.push({ id: id++, name, position: [0, 0, 0], mesh: name, material: 'prop', castShadows: true,
    components: [{ type: 'Prop', ComposeMesh: i, Copies: copies, VerticesPerCopy: vertices, Height: height, Extent: Math.round(extent * 1000) / 1000, Kind: 0, Sway: 0,
      SnapToTerrain: false, Albedo: a.albedo, Normal: a.normal, Atlas: !!a.multi, LeafMaterials: a.leafMaterials || 0,
      TriplanarMaterials: a.triplanarMaterials || 0, AlphaCutoff: a.alphaCutoff ?? 0.001, LodBias: 1 }] });
}
entities.push({ id: 2999, name: 'compose_sites', position: [0, 0, 0], components: [{ type: 'PlacedSites' }, { type: 'SiteDiscovery' }] });
const isCompose = n => typeof n === 'string' && n.startsWith('compose_');
let at = scene.entities.findIndex(e => isCompose(e.name));
scene.entities = scene.entities.filter(e => !isCompose(e.name));
scene.entities.splice(at < 0 ? scene.entities.length : at, 0, ...entities);
at = scene.meshes.findIndex(m => isCompose(m.name));
scene.meshes = scene.meshes.filter(m => !isCompose(m.name));
scene.meshes.splice(at < 0 ? scene.meshes.length : at, 0, ...sceneMeshes);
let text = JSON.stringify(scene, null, 2) + '\n';
if (before.includes('\r\n')) text = text.replace(/\n/g, '\r\n');
if (text !== before) fs.writeFileSync(sceneFile, text);
console.log(`${kits.length} templates, ${parts.length} parts, ${meshes.length} meshes`);
for (const k of kits) console.log(`  ${k.id}: tier ${Object.keys(TIERS)[k.tier]}, ${k.count} parts, biomes ${BIOMES.filter((b, i) => k.biomes & (1 << i)).join('/')}`);
