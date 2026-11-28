// Bakes the composed sites of Earth into placed content: sites/placed.bin (PlacedSites; docs/one-world.md).
//   node examples/island-gs/tools/bake-sites.mjs [--player <sgpu-player.exe>] [--tools <toolchain>] [--cache <dir>]
//        [--work <dir>] [--keep]
// The game never decides a site: this tool builds a temporary copy of the project with the offline site judgement
// (tools/site-bake: SiteJudge, SiteBake), runs it headless once (the same G# planet code the game runs, so the sites
// sit on exactly its terrain), reads the decided sites, roads and parts from a component dump, sorts the parts by mesh
// and writes the data file. Re-run it after changing sites/*.json (and tools/composition.mjs), the planet's geography or
// its seed. Output (RGBA float32 texels, width 1024): see Code/PlacedSites.gs.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const project = path.resolve(here, '..');
const repo = path.resolve(project, '../..');
const option = (name, fallback) => { const i = process.argv.indexOf(name); return i < 0 ? fallback : process.argv[i + 1]; };
const player = option('--player', process.env.SGPU_PLAYER || '');
const tools = option('--tools', path.join(repo, '.toolchain'));
const work = path.resolve(option('--work', path.join(os.tmpdir(), 'sgpu-site-bake')));
const cache = path.resolve(option('--cache', path.join(work, '..', 'sgpu-site-bake-cache')));
if (!player || !fs.existsSync(player)) throw new Error('Pass --player <sgpu-player.exe> (or set SGPU_PLAYER).');

// ---- the bake project: the game's code and scene, plus the offline judgement and one SiteBake entity -------------------
const LINKED = ['Assets', 'art', 'models', 'textures', 'sites', 'solar'];
// Remove the work folder without ever following its links into the project's real asset folders.
function clean() {
  if (!fs.existsSync(work)) return;
  for (const d of LINKED) { const p = path.join(work, d); try { if (fs.lstatSync(p)) fs.rmdirSync(p); } catch { try { fs.unlinkSync(p); } catch {} } }
  for (const d of LINKED) if (fs.existsSync(path.join(work, d))) throw new Error('could not unlink ' + path.join(work, d));
  fs.rmSync(work, { recursive: true, force: true });
}
clean();
fs.mkdirSync(work, { recursive: true });
fs.cpSync(path.join(project, 'Code'), path.join(work, 'Code'), { recursive: true });
for (const f of fs.readdirSync(path.join(here, 'site-bake'))) if (f.endsWith('.gs')) fs.copyFileSync(path.join(here, 'site-bake', f), path.join(work, 'Code', f));
for (const f of ['project.json', 'island-gs.sbproj', 'present.glsl']) fs.copyFileSync(path.join(project, f), path.join(work, f));
for (const d of LINKED) {
  if (!fs.existsSync(path.join(project, d))) continue;
  if (process.platform === 'win32') execFileSync('cmd', ['/c', 'mklink', '/J', path.join(work, d), path.join(project, d)], { stdio: 'ignore' });
  else fs.symlinkSync(path.join(project, d), path.join(work, d), 'dir');
}
const scene = JSON.parse(fs.readFileSync(path.join(project, 'scene.json'), 'utf8'));
scene.entities.push({ id: 990000, name: 'site bake', components: [{ type: 'SiteBake' }] });
fs.writeFileSync(path.join(work, 'scene.json'), JSON.stringify(scene));

// ---- one headless run, then the component dump ---------------------------------------------------------------------
const dumpFile = path.join(work, 'dump.json');
console.log('baking sites (headless; the first run compiles shaders)...');
const run = spawnSync(player, [work, '--tools', tools, '--headless', '--frames', '240', '--width', '320', '--height', '180',
  '--cache', cache, '--dump-components', dumpFile], { encoding: 'utf8', windowsHide: true, maxBuffer: 64 << 20,
  env: { ...process.env, SGPU_KERNEL_INDIRECT: '1' } });
if (run.status !== 0 || !fs.existsSync(dumpFile)) throw new Error(`bake run failed (${run.status}):\n${(run.stdout || '').slice(-3000)}\n${(run.stderr || '').slice(-3000)}`);
const dump = JSON.parse(fs.readFileSync(dumpFile, 'utf8'));
const bake = (Array.isArray(dump) ? dump : dump.components || []).find(c => c.type === 'SiteBake' || c.Type === 'SiteBake' || c.component === 'SiteBake');
if (!bake) throw new Error('no SiteBake in the dump');
const field = name => { const v = bake[name] ?? bake.fields?.[name] ?? bake.values?.[name]; if (v === undefined) throw new Error(`dump: SiteBake.${name} missing (keys: ${Object.keys(bake).join(', ')})`); return v; };
if (field('Phase') !== 4) throw new Error(`the bake did not finish (phase ${field('Phase')}): run more frames`);
if (field('Overflow') > 0) throw new Error(`the bake overflowed its lists by ${field('Overflow')}`);
const vec = v => Array.isArray(v) ? v : [v.x, v.y, v.z, v.w];
const siteCount = field('SiteCount'), partCount = field('PartCount'), radius = field('Radius'), seed = field('Seed');
const layerFirst = field('LayerFirst'), layerHalf = field('LayerHalf'), totalCells = field('TotalCells');
const sites = [];
for (let i = 0; i < siteCount; i++) {
  const d = vec(field('SiteDirection')[i]), info = vec(field('SiteInfo')[i]), l = vec(field('SiteLanding')[i]), e = vec(field('SiteExtra')[i]);
  sites.push({ d, info, l, e, layer: info[3], cell: e[3], old: i });
}
// The catalogue first (major to minor tiers), then formations; a stable order (layer, cell) for reproducible files.
sites.sort((a, b) => (a.layer >= 4) - (b.layer >= 4) || a.layer - b.layer || a.cell - b.cell);
const remap = new Map(sites.map((s, i) => [s.old, i]));
const catalogue = sites.filter(s => s.layer <= 3).length;
const parts = [];
for (let i = 0; i < partCount; i++) {
  const d = vec(field('PartDirection')[i]), info = vec(field('PartInfo')[i]);
  parts.push({ d, info: [info[0], info[1], info[2], remap.get(info[3])], mesh: field('PartMesh')[i] });
}
parts.sort((a, b) => a.mesh - b.mesh || a.info[3] - b.info[3] || a.d[0] - b.d[0] || a.d[1] - b.d[1] || a.d[2] - b.d[2]);
const meshCount = Math.max(-1, ...parts.map(p => p.mesh)) + 1;
const meshes = Array.from({ length: meshCount }, () => [0, 0]);
parts.forEach((p, i) => { const m = meshes[p.mesh]; if (m[1] === 0) m[0] = i; m[1]++; });

// ---- the data texture ----------------------------------------------------------------------------------------------
const W = 1024, header = 8;
const cellTexels = Math.ceil(totalCells / 4);
const cellBase = header, siteBase = cellBase + cellTexels, meshBase = siteBase + sites.length * 4, partBase = meshBase + meshCount;
const texels = partBase + parts.length * 2;
const H = Math.ceil(texels / W);
const data = new Float32Array(W * H * 4);
const put = (t, v) => { for (let c = 0; c < 4; c++) data[t * 4 + c] = v[c] ?? 0; };
put(0, [totalCells, sites.length, parts.length, meshCount]);
put(1, [radius, seed, catalogue, 5]);
put(2, layerFirst.slice(0, 4)); put(3, [layerFirst[4], 0, 0, 0]);
put(4, layerHalf.slice(0, 4)); put(5, [layerHalf[4], 0, 0, 0]);
put(6, [cellBase, siteBase, meshBase, partBase]);
for (let c = 0; c < totalCells; c++) data[cellBase * 4 + c] = -1;
sites.forEach((s, i) => {
  data[cellBase * 4 + s.cell] = i;
  put(siteBase + i * 4, s.d); put(siteBase + i * 4 + 1, s.info); put(siteBase + i * 4 + 2, s.l); put(siteBase + i * 4 + 3, s.e);
});
meshes.forEach((m, i) => put(meshBase + i, [m[0], m[1], 0, 0]));
parts.forEach((p, i) => { put(partBase + i * 2, p.d); put(partBase + i * 2 + 1, p.info); });
const out = Buffer.alloc(8 + data.byteLength);
out.writeInt32LE(W, 0); out.writeInt32LE(H, 4);
Buffer.from(data.buffer).copy(out, 8);
const file = path.join(project, 'sites/placed.bin');
fs.writeFileSync(file, out);
console.log(`sites/placed.bin: ${sites.length} sites (${catalogue} catalogued), ${parts.length} parts of ${meshes.filter(m => m[1]).length} meshes, ${W}x${H} texels, ${(out.length / 1048576).toFixed(1)} MB`);
if (!process.argv.includes('--keep')) clean();
