// Downloads CC0 Poly Haven ground materials for the planet's climate biomes and packs them into 2x2 atlases,
// exactly like the island's atlases (../island/tools/fetch-textures.mjs):
//   textures/planet/biome-<set>-albedo.png  rgb = albedo (sRGB), a = roughness
//   textures/planet/biome-<set>-normal.png  rg = tangent-space normal xy (OpenGL), b = height (displacement), a = ambient occlusion
// Each atlas is 2048² with four 1024² tiles; tile t sits at x = (t & 1) * 1024, y = (t >> 1) * 1024.
// cold: 0 fresh snow, close up (snow_02)          | 1 snow field from above, wind and bare patches (snow_field_aerial)
//       2 tundra: moss over stony ground (aerial_grass_rock) | 3 boreal floor: fallen pine needles (forrest_ground_03)
// dry:  0 warm desert sand (sandy_gravel_02)       | 1 cracked dry mud (mud_cracked_dry_03)
//       2 dry steppe / savanna grass (withered_grass) | 3 red laterite soil (red_laterite_soil_stones)
// Writes textures/planet/biome-manifest.json: per tile id, authors, url, real-world size, mean linear albedo and mean
// roughness (the far-distance averages the shader blends to), plus source and output SHA256.
// Usage (from the repository root): node examples/island-gs/tools/build-biome-materials.mjs [--force] [--keep-src]
// Downloads (1k maps, ~40 MB) go to textures/planet/src-biome/ (gitignored); they are deleted afterwards when they
// exceed 50 MB unless --keep-src. Outputs exist → nothing to do (--force rebuilds). Same sources + ffmpeg → same bytes.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const project = path.resolve(here, '..');
const ffmpeg = path.resolve(here, '../../../.toolchain/ffmpeg/bin/ffmpeg.exe');
const out = path.join(project, 'textures/planet');
const src = path.join(out, 'src-biome');
const force = process.argv.includes('--force');
const keepSrc = process.argv.includes('--keep-src');
const RES = '1k';
const P = 1024; // tile size
const SETS = [
  { name: 'cold', tiles: [
    { id: 'snow_02', role: 'fresh snow, close up' },
    { id: 'snow_field_aerial', role: 'snow field from above: wind texture, thin cover, bare patches' },
    { id: 'aerial_grass_rock', role: 'tundra: low olive moss over stony ground' },
    { id: 'forrest_ground_03', role: 'boreal forest floor: fallen pine needles' },
  ] },
  { name: 'dry', tiles: [
    { id: 'sandy_gravel_02', role: 'warm orange desert sand' },
    { id: 'mud_cracked_dry_03', role: 'cracked dry mud' },
    { id: 'withered_grass', role: 'dry steppe / savanna grass' },
    { id: 'red_laterite_soil_stones', role: 'red laterite soil with small stones' },
  ] },
];
// what to fetch for each map, in order of preference (normals and height lossless)
const MAPS = { Diffuse: ['jpg', 'png'], Rough: ['jpg', 'png'], AO: ['jpg', 'png'], nor_gl: ['png', 'jpg'], Displacement: ['png', 'jpg'] };
const outputNames = SETS.flatMap((s) => [`biome-${s.name}-albedo.png`, `biome-${s.name}-normal.png`]);
const manifestFile = path.join(out, 'biome-manifest.json');

if (!force && [...outputNames, 'biome-manifest.json'].every((f) => fs.existsSync(path.join(out, f)))) {
  console.log('biome atlases exist (--force to rebuild)');
  process.exit(0);
}
if (!fs.existsSync(ffmpeg)) throw new Error('Missing toolchain ffmpeg: ' + ffmpeg);

const sha = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const md5 = (bytes) => crypto.createHash('md5').update(bytes).digest('hex');
async function getJson(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
}
async function download(entry, file) {
  if (fs.existsSync(file) && fs.statSync(file).size === entry.size && md5(fs.readFileSync(file)) === entry.md5) return;
  const r = await fetch(entry.url);
  if (!r.ok) throw new Error(`${entry.url}: ${r.status}`);
  const buf = Buffer.from(await r.arrayBuffer());
  if (md5(buf) !== entry.md5) throw new Error(`${entry.url}: md5 mismatch`);
  fs.writeFileSync(file, buf);
  console.log(`  ${path.basename(file)}  ${(buf.length / 1e6).toFixed(1)} MB`);
}

fs.mkdirSync(src, { recursive: true });
const files = {};
const info = {};
for (const set of SETS) {
  for (const { id } of set.tiles) {
    console.log(id);
    const [j, meta] = [await getJson(`https://api.polyhaven.com/files/${id}`), await getJson(`https://api.polyhaven.com/info/${id}`)];
    info[id] = meta;
    files[id] = {};
    for (const [map, prefs] of Object.entries(MAPS)) {
      const e = j[map]?.[RES];
      if (!e) throw new Error(`${id}: no ${RES} ${map}`);
      const fmt = prefs.find((f) => e[f]);
      const file = path.join(src, `${id}_${RES}_${map}.${fmt}`);
      await download(e[fmt], file);
      files[id][map] = file;
    }
  }
}

function run(args) { execFileSync(ffmpeg, ['-y', '-loglevel', 'error', ...args], { stdio: 'inherit', windowsHide: true }); }

// one atlas: four tiles, each built from its maps by mergeplanes (inputs as planar gbrp / gray)
function atlas(set, name, perTile, mapping) {
  const file = path.join(out, name);
  const inputs = [];
  const chains = [];
  set.tiles.forEach(({ id }, t) => {
    const labels = perTile(id).map((m, k) => {
      const idx = inputs.length / 2;
      inputs.push('-i', m.file);
      chains.push(`[${idx}:v]scale=${P}:${P}:flags=lanczos,setsar=1,format=${m.fmt}[t${t}m${k}]`);
      return `[t${t}m${k}]`;
    });
    chains.push(`${labels.join('')}mergeplanes=${mapping}:format=gbrap[tile${t}]`);
  });
  chains.push(`[tile0][tile1][tile2][tile3]xstack=inputs=4:layout=0_0|${P}_0|0_${P}|${P}_${P}[out]`);
  console.log(`packing ${name}`);
  run([...inputs, '-filter_complex', chains.join(';'), '-map', '[out]', '-frames:v', '1', '-map_metadata', '-1',
    '-pix_fmt', 'rgba', '-pred', 'mixed', '-compression_level', '9', file]);
  const raw = execFileSync(ffmpeg, ['-v', 'error', '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'],
    { maxBuffer: 4 * P * P * 4 + 65536, windowsHide: true });
  if (raw.length !== 4 * P * P * 4) throw new Error(`${name}: unexpected size`);
  console.log(`  ${(fs.statSync(file).size / 1e6).toFixed(1)} MB`);
  return { file: 'textures/planet/' + name, raw };
}

// exact sRGB → linear
const toLinear = Array.from({ length: 256 }, (_, i) => { const c = i / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
function tileMeans(raw, t, linear) {
  const x0 = (t & 1) * P, y0 = (t >> 1) * P, W = 2 * P;
  const s = [0, 0, 0, 0];
  for (let y = y0; y < y0 + P; y++) {
    for (let x = x0; x < x0 + P; x++) {
      const i = (y * W + x) * 4;
      for (let c = 0; c < 4; c++) s[c] += c < 3 && linear ? toLinear[raw[i + c]] : raw[i + c] / 255;
    }
  }
  return s.map((v) => Math.round((v / (P * P)) * 1e4) / 1e4);
}

const outputs = [];
const tiles = [];
for (const set of SETS) {
  // albedo (G, B, R planes) + roughness → gbrap: out G = diffuse G, B = diffuse B, R = diffuse R, A = rough
  const albedo = atlas(set, `biome-${set.name}-albedo.png`, (id) => [
    { file: files[id].Diffuse, fmt: 'gbrp' },
    { file: files[id].Rough, fmt: 'gray' },
  ], '0x00010210');
  // normal (R = x, G = y) + height + AO → gbrap: out G = normal G, B = height, R = normal R, A = AO
  const normal = atlas(set, `biome-${set.name}-normal.png`, (id) => [
    { file: files[id].nor_gl, fmt: 'gbrp' },
    { file: files[id].Displacement, fmt: 'gray' },
    { file: files[id].AO, fmt: 'gray' },
  ], '0x00100220');
  for (const [o, channels] of [[albedo, ['sRGB R', 'sRGB G', 'sRGB B', 'roughness']], [normal, ['normal X', 'normal Y', 'height', 'AO']]]) {
    const abs = path.join(project, o.file);
    outputs.push({ file: o.file, width: 2 * P, height: 2 * P, channels, rawRgbaSha256: sha(o.raw),
      fileSha256: sha(fs.readFileSync(abs)), bytes: fs.statSync(abs).size });
  }
  set.tiles.forEach(({ id, role }, t) => {
    const a = tileMeans(albedo.raw, t, true);
    const n = tileMeans(normal.raw, t, false);
    const meta = info[id];
    tiles.push({
      atlas: set.name, tile: t, rect: [(t & 1) * P, (t >> 1) * P, P, P], id, role,
      name: meta.name, authors: Object.keys(meta.authors || {}), url: `https://polyhaven.com/a/${id}`,
      sizeMeters: (meta.dimensions || []).map((d) => Math.round(d / 10) / 100),
      meanLinearAlbedo: a.slice(0, 3), meanRoughness: a[3], meanHeight: n[2], meanAO: n[3],
    });
  });
}

const sources = Object.values(files).flatMap((m) => Object.values(m)).sort()
  .map((f) => ({ file: path.basename(f), sha256: sha(fs.readFileSync(f)) }));
const manifest = {
  version: 1, generator: 'tools/build-biome-materials.mjs', license: 'CC0-1.0', sourceLicense: 'https://polyhaven.com/license',
  resolution: RES, tileSize: P, layout: 'tile t at x = (t & 1) * 1024, y = (t >> 1) * 1024',
  albedoNote: 'meanLinearAlbedo: exact sRGB decode of the packed atlas, averaged over the tile; meanRoughness/meanHeight/meanAO in 0..1',
  tiles, sources, outputs: outputs.map(({ file, width, height, channels, rawRgbaSha256, fileSha256, bytes }) =>
    ({ file, width, height, channels, rawRgbaSha256, fileSha256, bytes })),
};
fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n');

const srcBytes = fs.readdirSync(src).reduce((s, f) => s + fs.statSync(path.join(src, f)).size, 0);
if (srcBytes > 50e6 && !keepSrc) {
  fs.rmSync(src, { recursive: true, force: true });
  console.log(`removed downloads (${(srcBytes / 1e6).toFixed(0)} MB; --keep-src keeps them)`);
}
console.log(JSON.stringify(tiles.map((t) => ({ atlas: t.atlas, tile: t.tile, id: t.id, albedo: t.meanLinearAlbedo, rough: t.meanRoughness })), null, 0));
console.log('done');
