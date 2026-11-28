// Downloads the island's terrain materials (CC0, Poly Haven) and packs them into atlases of four tiles each:
//   textures/<set>_albedo.png  rgb = albedo (sRGB), a = roughness
//   textures/<set>_normal.png  rg = tangent-space normal xy (OpenGL), b = height (displacement), a = ambient occlusion
// terrain  (4K tiles, 8192 atlas): 0 dry beach, large scale (aerial_beach_01, 30 m) | 1 sand grain, close up (dense_sand, 1.8 m)
//                                  2 wet sand (damp_beach_sand, 2 m)                 | 3 jungle floor (forest_leaves_02, 3 m)
// ground   (2K tiles, 4096 atlas): 0 rock (mossy_rock, 3 m)                           | 1 grassland from above (aerial_grass_rock, 15 m)
//                                  2 soil under the grass (forrest_ground_01, 2 m)    | 3 cliffs, large scale (aerial_rocks_02, 50 m)
// Usage: node examples/island/tools/fetch-textures.mjs   (needs the toolchain's ffmpeg; ~400 MB of downloads)
// The textures are not committed (see .gitignore); run this once after checkout.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const repo = path.resolve(root, "../..");
const ffmpeg = path.join(repo, ".toolchain/ffmpeg/bin/ffmpeg.exe");
const out = path.join(root, "textures");
const src = path.join(out, "src");
const SETS = [
  { name: "terrain", res: "4k", px: 4096, tiles: ["aerial_beach_01", "dense_sand", "damp_beach_sand", "forest_leaves_02"] },
  { name: "ground", res: "2k", px: 2048, tiles: ["mossy_rock", "aerial_grass_rock", "forrest_ground_01", "aerial_rocks_02"] },
];
const force = process.argv.includes("--force");
// what to fetch for each map, in order of preference (normals and height lossless)
const MAPS = { Diffuse: ["jpg", "png"], Rough: ["jpg", "png"], AO: ["jpg", "png"], nor_gl: ["png", "jpg"], Displacement: ["png", "jpg"] };

async function getJson(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
}
async function download(url, file) {
  if (fs.existsSync(file) && fs.statSync(file).size > 0) return;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  const buf = Buffer.from(await r.arrayBuffer());
  fs.writeFileSync(file, buf);
  console.log(`  ${path.basename(file)}  ${(buf.length / 1e6).toFixed(1)} MB`);
}

fs.mkdirSync(src, { recursive: true });
const files = {};
async function fetchSet(set) {
for (const id of set.tiles) {
  console.log(id);
  const j = await getJson(`https://api.polyhaven.com/files/${id}`);
  files[id] = {};
  for (const [map, prefs] of Object.entries(MAPS)) {
    const e = j[map]?.[set.res];
    if (!e) throw new Error(`${id}: no ${set.res} ${map}`);
    const fmt = prefs.find((f) => e[f]);
    const file = path.join(src, set.res === "4k" ? `${id}_${map}.${fmt}` : `${id}_${set.res}_${map}.${fmt}`);
    await download(e[fmt].url, file);
    files[id][map] = file;
  }
}
}

function run(args) { execFileSync(ffmpeg, ["-y", "-loglevel", "error", ...args], { stdio: "inherit" }); }

// one atlas: four tiles, each built from its maps by mergeplanes (inputs as planar gbrp / gray)
function atlas(set, name, perTile, mapping) {
  const file = path.join(out, name);
  if (!force && fs.existsSync(file)) { console.log(`${name} exists (--force to rebuild)`); return; }
  const P = set.px;
  const inputs = [];
  const chains = [];
  set.tiles.forEach((id, t) => {
    const maps = perTile(id);
    const labels = maps.map((m, k) => {
      inputs.push("-i", m.file);
      const idx = inputs.filter((x) => x === "-i").length - 1;
      chains.push(`[${idx}:v]scale=${P}:${P}:flags=lanczos,setsar=1,format=${m.fmt}[t${t}m${k}]`);
      return `[t${t}m${k}]`;
    });
    chains.push(`${labels.join("")}mergeplanes=${mapping}:format=gbrap[tile${t}]`);
  });
  chains.push(`[tile0][tile1][tile2][tile3]xstack=inputs=4:layout=0_0|${P}_0|0_${P}|${P}_${P}[out]`);
  console.log(`packing ${name}`);
  run([...inputs, "-filter_complex", chains.join(";"), "-map", "[out]", "-frames:v", "1", "-pix_fmt", "rgba", file]);
  console.log(`  ${(fs.statSync(file).size / 1e6).toFixed(0)} MB`);
}

for (const set of SETS) {
await fetchSet(set);
// albedo (G, B, R planes) + roughness → gbrap: out G = diffuse G, B = diffuse B, R = diffuse R, A = rough
atlas(set, `${set.name}_albedo.png`, (id) => [
  { file: files[id].Diffuse, fmt: "gbrp" },
  { file: files[id].Rough, fmt: "gray" },
], "0x00010210");
// normal (R = x, G = y) + height + AO → gbrap: out G = normal G, B = height, R = normal R, A = AO
atlas(set, `${set.name}_normal.png`, (id) => [
  { file: files[id].nor_gl, fmt: "gbrp" },
  { file: files[id].Displacement, fmt: "gray" },
  { file: files[id].AO, fmt: "gray" },
], "0x00100220");
}
console.log("done");
