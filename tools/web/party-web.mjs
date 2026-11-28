// The party game (examples/party, "Going Down": a rooftop lobby, twenty-four storeys, the street's finale) packed for
// the web as a hosted game that a phone can load: a web export (export.mjs) of a derived copy, with the download staged
// by storey.
//
//   node tools/web/party-web.mjs --out <dir> [--player <sgpu-player>] [--runtime <web build dir>] [--work <dir>]
//                                [--no-stage] [--films-scale 0.5] [--films-quality 62] [--music-kbps 80]
//
// The source folder is only read (the native player may fill its ignored .sgpu/cache with the texture chains).
// What is done to the copy (<repo>/build/party-web, kept between runs so that conversions are done once):
//   only what the scene uses   the models scene.json names and the image files their .glb point at (the kit folder
//                              holds 2784 models; the scene uses 2252 of them).
//   textures as blocks         as frontier-web.mjs does: each material texture is a 1024 x 1024 BC1 mip chain the
//                              runtime keeps in <project>/.sgpu/cache under the image file's hash. The chains made
//                              from the ORIGINAL images ship under the hash of a 256 px stand-in of each image, which
//                              ships in the image's place: the page never decodes or encodes a material texture.
//   sounds                     effects and loops as FLAC (lossless, so loops keep their seam), music and the films'
//                              sound as MP3. project.json keeps naming the .wav / .flac files: the runtime looks for a
//                              sound under its other extensions when the named file is not there.
//   tutorial films             a film is a sheet of 150 pictures, 7680 x 6480 BC1 (24.9 MB each, 23 of them). The web
//                              copy has them as JPEG at half size (2 MB each), and ONE film in memory at a time: every
//                              film property of the Tutorial component names textures/tutorial-film.jpg, and the page
//                              puts the next storey's film there while a storey is played (web/js/stream.js).
//   staged download            game/manifest.json (what the player loads before it starts) lists the code, the
//                              shaders, the rooftop and what every storey shares; game/stream.json lists the rest in
//                              the order a match needs it, storey by storey. Files not yet there are EMPTY files in
//                              the runtime's file system: the runtime shows nothing for an empty model, plays nothing
//                              for an empty sound, and takes each when the page has written it (sgw_assets_changed).
// Prints "SGPU_PARTY_WEB {json}" (sizes, what a first visit downloads, the build id).
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(here, "..", "..");
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
// --src DIR: the party project to pack (default examples/party; a copy keeps the native player's caches out of the example)
const SRC = fs.realpathSync(path.resolve(opt("--src", path.join(REPO, "examples", "party"))));
const flag = (n) => argv.includes(n);
const fail = (m) => { console.error("party-web: " + m); process.exit(1); };
if (!opt("--out")) fail("usage: node tools/web/party-web.mjs --out <dir> [--player <sgpu-player>] [--runtime <dir>] [--work <dir>] [--no-stage]");
const OUT = path.resolve(opt("--out"));
const WORK = path.resolve(opt("--work", path.join(REPO, "build", "party-web")));
const GAME = path.join(WORK, "game", "party");          // the derived copy the export packs
const CONV = path.join(WORK, "converted");               // sounds, films and stand-ins, kept between runs
const exe = process.platform === "win32" ? ".exe" : "";
const PLAYER = opt("--player") || path.join(REPO, "build", "sgpu-player" + exe);
if (!fs.existsSync(PLAYER)) fail("no native sgpu-player found (node build.mjs, or --player)");
const TEX_SIZE = 1024, STUB_SIZE = 256;
const FILM_SCALE = +opt("--films-scale", "0.5"), FILM_QUALITY = +opt("--films-quality", "62"), MUSIC_KBPS = +opt("--music-kbps", "80");
const STAGE = !flag("--no-stage");
const log = (m) => console.log("party-web: " + m);
const mb = (n) => (n / 1048576).toFixed(1) + " MB";
const rel = (p) => path.relative(SRC, p).split(path.sep).join("/");
const STOREYS = ["roof", "freezer", "pool", "office", "dark", "arcade", "war", "sky", "race", "beat", "skate", "moto", "lava", "diner", "soccer", "seesaw",
  "tictac", "lift", "bell", "carousel", "court", "cue", "alley", "conga", "hands", "street"];
const STOREY_HEIGHT = 14;

// ---------------------------------------------------------------- what the scene uses
const project = JSON.parse(fs.readFileSync(path.join(SRC, "project.json"), "utf8"));
const scene = JSON.parse(fs.readFileSync(path.join(SRC, project.sgpu.scene), "utf8"));
const isImage = (p) => /\.(png|jpe?g|tga|bmp)$/i.test(p);
function glbImages(file) {
  const b = fs.readFileSync(file);
  if (b.readUInt32LE(0) !== 0x46546c67) return [];
  const j = JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString("utf8"));
  return (j.images || []).filter((i) => i.uri && !i.uri.startsWith("data:")).map((i) => path.join(path.dirname(file), decodeURIComponent(i.uri)));
}
const inSrc = (s) => { const p = path.resolve(SRC, s); return p.startsWith(SRC + path.sep) && fs.existsSync(p) && fs.statSync(p).isFile() ? p : null; };
// a mesh's file and the image files it needs; a material's texture
const meshFile = new Map(), meshTextures = new Map(), materialTextures = new Map();
const models = new Set(), textures = new Set();
const glbTex = new Map();
for (const m of scene.meshes || []) {
  const f = m.gltf && inSrc(m.gltf);
  if (!f) continue;
  if (!glbTex.has(f)) glbTex.set(f, glbImages(f).filter((i) => fs.existsSync(i) || (console.warn(`party-web: ${rel(f)} names a missing image ${rel(i)}`), false)).map(rel));
  meshFile.set(m.name, rel(f)); meshTextures.set(m.name, glbTex.get(f));
  models.add(rel(f)); for (const t of glbTex.get(f)) textures.add(t);
}
for (const m of scene.materials || []) {
  const own = [];
  for (const k in m) if (typeof m[k] === "string" && isImage(m[k]) && inSrc(m[k])) own.push(rel(inSrc(m[k])));
  materialTextures.set(m.name, own); for (const t of own) textures.add(t);
}
// anything else the scene names that is a file (none today): shipped as it is, with the start
const others = new Set();
{
  const strings = [];
  const walk = (v) => { if (typeof v === "string") strings.push(v); else if (v && typeof v === "object") for (const k in v) walk(v[k]); };
  walk(scene);
  for (const s of strings) { if (s.length > 300 || !/[./]/.test(s)) continue; const p = inSrc(s); if (p && !models.has(rel(p)) && !textures.has(rel(p))) others.add(rel(p)); }
}
const sounds = (project.sgpu.events && project.sgpu.events.sounds) || [];
const bytesOf = (set) => [...set].reduce((n, f) => n + fs.statSync(path.join(SRC, f)).size, 0);
log(`the scene uses ${models.size} models (${mb(bytesOf(models))}), ${textures.size} material textures (${mb(bytesOf(textures))}), ${sounds.length} sounds (${mb(bytesOf(new Set(sounds)))})`);

// ---------------------------------------------------------------- the copy
const put = (to, from) => { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.rmSync(to, { force: true }); fs.copyFileSync(from, to, fs.constants.COPYFILE_FICLONE); };
const fresh = (out, src) => { try { return fs.statSync(out).mtimeMs >= fs.statSync(src).mtimeMs && fs.statSync(out).size > 0; } catch { return false; } };
const cacheKeep = path.join(WORK, "pipelines.bin");
if (fs.existsSync(path.join(GAME, ".sgpu", "cache", "pipelines.bin"))) fs.copyFileSync(path.join(GAME, ".sgpu", "cache", "pipelines.bin"), cacheKeep);
fs.rmSync(path.join(WORK, "game"), { recursive: true, force: true });
fs.mkdirSync(path.join(GAME, ".sgpu", "cache"), { recursive: true });
if (fs.existsSync(cacheKeep)) fs.copyFileSync(cacheKeep, path.join(GAME, ".sgpu", "cache", "pipelines.bin"));
fs.cpSync(path.join(SRC, "Code"), path.join(GAME, "Code"), { recursive: true });
fs.cpSync(path.join(SRC, "fonts"), path.join(GAME, "fonts"), { recursive: true });
for (const f of fs.readdirSync(SRC)) if (/\.glsl$/.test(f)) put(path.join(GAME, f), path.join(SRC, f));
for (const f of [...models, ...others]) put(path.join(GAME, f), path.join(SRC, f));
// the pictures the passes and the interface show as they are (project.json's channels, the components' Texture properties)
const plain = new Set();
for (const p of project.renderpass || []) for (const i of p.inputs || []) if (i.src && inSrc(i.src)) plain.add(rel(inSrc(i.src)));
for (const f of fs.readdirSync(path.join(SRC, "Code"))) {
  if (!/\.gsx?$/.test(f)) continue;
  for (const m of fs.readFileSync(path.join(SRC, "Code", f), "utf8").matchAll(/public\s+Texture\s+\w+\s*\{[^}]*\}\s*=\s*"([^"]+)"/g)) {
    if (/tutorial-.*\.dds$/.test(m[1])) continue;
    if (inSrc(m[1])) plain.add(rel(inSrc(m[1])));
  }
}
for (const f of plain) put(path.join(GAME, f), path.join(SRC, f));

// ---- stand-ins of the material textures (python3 with Pillow, as frontier-web.mjs)
{
  const jobs = [...textures].map((t) => [path.join(SRC, t), path.join(CONV, "stubs", t)]).filter(([a, b]) => !fresh(b, a));
  for (const [, to] of jobs) fs.mkdirSync(path.dirname(to), { recursive: true });
  if (jobs.length) {
    const py = spawnSync("python3", ["-I", "-c", `
import json, sys
from PIL import Image
for src, dst in json.load(sys.stdin):
    im = Image.open(src)
    im = im.convert("RGBA" if im.mode in ("RGBA", "LA", "P") else "RGB")
    if max(im.size) > ${STUB_SIZE}: im = im.resize((${STUB_SIZE}, ${STUB_SIZE}), Image.LANCZOS)
    im.save(dst, "PNG", optimize=True)
`], { input: JSON.stringify(jobs), encoding: "utf8" });
    if (py.status !== 0) fail(`the texture stand-ins failed (python3 with Pillow is needed):\n${py.stderr}`);
  }
  for (const t of textures) put(path.join(GAME, t), path.join(CONV, "stubs", t));
  log(`${textures.size} texture stand-ins (${jobs.length} made now)`);
}

// ---- sounds: FLAC for effects and loops, MP3 for music and the films' sound
const soundOut = new Map();                                 // "sounds/x.wav" -> "sounds/x.flac" (what ships)
{
  let made = 0;
  for (const s of sounds) {
    const from = path.join(SRC, s);
    if (!fs.existsSync(from)) { console.warn(`party-web: ${s} is not there`); continue; }
    const long = /\/(music|films)\//.test(s);
    const shipped = s.replace(/\.[^.]+$/, long ? ".mp3" : ".flac");
    const to = path.join(CONV, shipped);
    if (!fresh(to, from)) {
      fs.mkdirSync(path.dirname(to), { recursive: true });
      const args = long ? ["-c:a", "libmp3lame", "-b:a", MUSIC_KBPS + "k", "-ar", "44100"] : ["-c:a", "flac", "-compression_level", "12", "-sample_fmt", "s16"];
      const r = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", from, "-map_metadata", "-1", ...args, to + ".tmp" + path.extname(to)], { encoding: "utf8" });
      if (r.status !== 0) fail(`ffmpeg failed on ${s}:\n${r.stderr}`);
      fs.renameSync(to + ".tmp" + path.extname(to), to);
      made++;
    }
    put(path.join(GAME, shipped), to);
    soundOut.set(s, shipped);
  }
  log(`${soundOut.size} sounds: ${mb(bytesOf(new Set(sounds)))} -> ${mb([...soundOut.values()].reduce((n, f) => n + fs.statSync(path.join(GAME, f)).size, 0))} (${made} converted now)`);
}

// ---- tutorial films: half-size JPEG sheets, one of them in memory at a time
const films = {};                                           // storey name -> "textures/films/<name>.jpg" (outside the manifest's start)
const tutorial = (scene.entities || []).flatMap((e) => (e.components || []).filter((c) => c.type === "Tutorial"))[0];
{
  const source = fs.readFileSync(path.join(SRC, "Code", "Tutorial.gsx"), "utf8");
  const props = [...source.matchAll(/public\s+Texture\s+(\w+)\s*\{[^}]*\}\s*=\s*"(textures\/tutorial-(\w+)\.dds)"/g)];
  const jobs = [];
  for (const [, prop, file, name] of props) {
    const from = path.join(SRC, file), to = path.join(CONV, "films", name + ".jpg");
    if (!fs.existsSync(from)) { console.warn(`party-web: ${file} is not there`); continue; }
    if (!fresh(to, from) || !fs.existsSync(to + `.${FILM_SCALE}-${FILM_QUALITY}`)) jobs.push([from, to]);
    films[name] = { prop, file: `textures/films/${name}.jpg` };
  }
  if (jobs.length) {
    fs.mkdirSync(path.join(CONV, "films"), { recursive: true });
    const py = spawnSync("python3", ["-I", "-c", `
import json, sys
from PIL import Image
Image.MAX_IMAGE_PIXELS = None
for src, dst in json.load(sys.stdin):
    im = Image.open(src).convert("RGB")
    w, h = im.size
    im = im.resize((round(w * ${FILM_SCALE}), round(h * ${FILM_SCALE})), Image.LANCZOS)
    im.save(dst, "JPEG", quality=${FILM_QUALITY}, optimize=True)
`], { input: JSON.stringify(jobs), encoding: "utf8", maxBuffer: 1 << 26 });
    if (py.status !== 0) fail(`the films failed (python3 with Pillow is needed):\n${py.stderr}`);
    for (const [, to] of jobs) { for (const f of fs.readdirSync(path.dirname(to))) if (f.startsWith(path.basename(to) + ".")) fs.rmSync(path.join(path.dirname(to), f)); fs.writeFileSync(to + `.${FILM_SCALE}-${FILM_QUALITY}`, ""); }
  }
  for (const name in films) put(path.join(GAME, films[name].file), path.join(CONV, "films", name + ".jpg"));
  // the film in memory: textures/tutorial-film.jpg, the first storey's to begin with
  const first = STOREYS.slice(1).find((n) => films[n]);
  if (first) put(path.join(GAME, "textures", "tutorial-film.jpg"), path.join(CONV, "films", first + ".jpg"));
  if (tutorial) for (const name in films) tutorial[films[name].prop] = "textures/tutorial-film.jpg";
  log(`${Object.keys(films).length} films as JPEG x${FILM_SCALE} (${mb(Object.values(films).reduce((n, f) => n + fs.statSync(path.join(GAME, f.file)).size, 0))}; ${jobs.length} made now)`);
}

// ---- project.json and scene.json of the copy
{
  const web = project.sgpu.web = project.sgpu.web || {};
  if (!web.controls) web.controls = [["W / A / S / D", "move"], ["Space", "act"], ["T", "taunt / second action"], ["Esc", "menu"]];
  // fingers: a stick for the move keys and two buttons (web/js/touch.js)
  // a phone held upright: the picture stays at least this wide for its height
  if (!web.minAspect) web.minAspect = 1.5;
  if (!web.touch) web.touch = { stick: [87, 65, 83, 68], buttons: [{ label: "ACT", key: 32, main: true }, { label: "T", key: 84 }], menu: 27, pointer: true };
  // the player's settings and look outlast the page (Profile keeps itself in save slot 1)
  if (!project.sgpu.saves) project.sgpu.saves = [{ slot: 1, component: "Profile", fields: ["SavedA1", "SavedB1", "SavedC1", "SavedX1", "", "", ""] }];
  fs.writeFileSync(path.join(GAME, "project.json"), JSON.stringify(project, null, 2));
  fs.writeFileSync(path.join(GAME, project.sgpu.scene), JSON.stringify(scene));
}

// ---------------------------------------------------------------- the native player compiles the copy
{
  const t0 = Date.now();
  const env = { ...process.env, SGPU_GSC: process.env.SGPU_GSC || path.join(REPO, "build", "gsharp", "gsc" + exe) };
  const r = spawnSync(PLAYER, [GAME, "--headless", "--frames", "3", "--width", "320", "--height", "180", "--tools", path.join(REPO, ".toolchain")], { encoding: "utf8", env, maxBuffer: 1 << 28 });
  const text = `${r.stdout}\n${r.stderr}`;
  const errors = text.split("\n").filter((l) => /^\[error\]|\[sgpu error\]/.test(l));
  if (r.status !== 0 || errors.length) fail(`the native player failed on the copy:\n${r.status !== 0 ? text.slice(-3000) : errors.join("\n")}`);
  log(`compiled with the native player (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
}

// ---- the chains of the original images, under the hashes of their stand-ins
// sg_hash64 (src/core/files.c), the hash the runtime names a texture's cached chain by
const M = (1n << 64n) - 1n, C1 = 0x87c37b91114253d5n, C2 = 0x4cf5ad432745937fn;
const rotl = (x, r) => ((x << BigInt(r)) | (x >> BigInt(64 - r))) & M;
function hash64(buf, seed) {
  let h = (seed ^ ((BigInt(buf.length) * C1) & M)) & M, i = 0;
  const mix = (k) => { k = (k * C1) & M; k = rotl(k, 31); return (k * C2) & M; };
  for (; i + 8 <= buf.length; i += 8) { h ^= mix(buf.readBigUInt64LE(i)); h = (rotl(h, 27) * 5n + 0x52dce729n) & M; }
  let k = 0n;
  for (let j = 0; i + j < buf.length; j++) k |= BigInt(buf[i + j]) << BigInt(8 * j);
  h ^= mix(k);
  h ^= h >> 33n; h = (h * 0xff51afd7ed558ccdn) & M; h ^= h >> 33n; h = (h * 0xc4ceb9fe1a85ec53n) & M; h ^= h >> 33n;
  return h.toString(16).padStart(16, "0");
}
// scene_mesh.c tex_job_run: the seed says the map's kind (0 base and emissive, 1 normal, 2 ORM), its flags and the size
const seedOf = (kind, flags) => BigInt(0x53475055 + kind * 977 + flags * 31 + TEX_SIZE);
const KINDS = [[0, 0], [1, 0], [1, 1], [2, 0]];
const webCache = path.join(GAME, ".sgpu", "cache");
const chains = {};                                           // texture (rel) -> [cache file names]
{
  const hqCache = path.join(SRC, ".sgpu", "cache");
  const names = (t, buf) => KINDS.map(([kind, flags]) => `tex-${hash64(buf, seedOf(kind, flags))}-k${kind}-v2.bc`);
  const origNames = new Map([...textures].map((t) => [t, names(t, fs.readFileSync(path.join(SRC, t)))]));
  const have = (t) => origNames.get(t).some((n) => fs.existsSync(path.join(hqCache, n)));
  if ([...textures].some((t) => !have(t))) {
    // the chains of the original images: the native player makes them in the source folder's (ignored) cache
    const t0 = Date.now();
    const env = { ...process.env, SGPU_GSC: process.env.SGPU_GSC || path.join(REPO, "build", "gsharp", "gsc" + exe) };
    const r = spawnSync(PLAYER, [SRC, "--headless", "--frames", "3", "--width", "320", "--height", "180", "--tools", path.join(REPO, ".toolchain")], { encoding: "utf8", env, maxBuffer: 1 << 28 });
    if (r.status !== 0) fail(`the native player failed on ${SRC}:\n${`${r.stdout}\n${r.stderr}`.slice(-3000)}`);
    log(`the original textures' chains made by the native player (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  }
  let count = 0, missing = 0;
  for (const t of textures) {
    const stubNames = names(t, fs.readFileSync(path.join(GAME, t)));
    chains[t] = [];
    origNames.get(t).forEach((from, k) => {
      if (!fs.existsSync(path.join(hqCache, from))) return;
      if (!fs.existsSync(path.join(webCache, stubNames[k]))) return;      // a kind the copy's run didn't ask for
      fs.copyFileSync(path.join(hqCache, from), path.join(webCache, stubNames[k]));
      chains[t].push(stubNames[k]); count++;
    });
    // (a chain the copy made from the stand-in and the original has none of: it ships as it is, blurrier)
    stubNames.forEach((n) => { if (fs.existsSync(path.join(webCache, n)) && !chains[t].includes(n)) { chains[t].push(n); missing++; } });
  }
  log(`${textures.size} textures -> ${count} block chains from the original images${missing ? ` (${missing} from stand-ins)` : ""}`);
}

// ---------------------------------------------------------------- the export
const args = [path.join(here, "export.mjs"), "--game", GAME, "--out", OUT, "--title", "Going Down", "--no-physics", "--all",
  ...(opt("--runtime") ? ["--runtime", path.resolve(opt("--runtime"))] : [])];
const ex = spawnSync(process.execPath, args, { encoding: "utf8", maxBuffer: 1 << 26 });
const exported = /SGPU_WEB_EXPORT (\{.*\})/.exec(ex.stdout || "");
if (ex.status !== 0 || !exported) fail(`the export failed:\n${ex.stdout}\n${ex.stderr}`);
const result = JSON.parse(exported[1]);
if (result.shaderFailures.length) fail(`shaders that didn't translate to WGSL:\n${result.shaderFailures.join("\n")}`);
log(`exported: build ${result.build}, ${result.shaders} shaders`);

// ---------------------------------------------------------------- the download, staged by storey
const manifest = JSON.parse(fs.readFileSync(path.join(OUT, "game", "manifest.json"), "utf8"));
const vfs = (r) => "/game/" + r;
const byPath = new Map(manifest.files.map((f) => [f.path, f]));
for (const f of manifest.files) f.stored = fs.statSync(path.join(OUT, f.url)).size;
// the same contents once: later copies point at the first file's URL
{
  const byHash = new Map();
  for (const f of manifest.files) {
    const p = path.join(OUT, f.url), h = crypto.createHash("sha1").update(fs.readFileSync(p)).digest("hex");
    if (byHash.has(h)) { fs.rmSync(p); f.url = byHash.get(h); } else byHash.set(h, f.url);
  }
}
const stored = (list) => { const seen = new Set(); let n = 0; for (const f of list) if (!seen.has(f.url)) { seen.add(f.url); n += f.stored; } return n; };
const entry = (f) => ({ path: f.path, url: f.url, size: f.size });

// which storey first needs a file: a model by the entities that show it (their height in the building), a texture by
// its models and materials, a sound by the storey its name belongs to
const need = new Map();                                      // vfs path -> the first storey (index) that needs it
const want = (r, storey) => { const p = vfs(r); if (!byPath.has(p)) return; if (!need.has(p) || need.get(p) > storey) need.set(p, storey); };
const storeyOf = (e) => {
  for (const c of e.components || []) if (typeof c.Storey === "number") return Math.max(0, Math.min(STOREYS.length - 1, c.Storey));
  const y = (e.position || [0, 0, 0])[1];
  return Math.max(0, Math.min(STOREYS.length - 1, Math.round(-y / STOREY_HEIGHT)));
};
const materialByName = new Map((scene.materials || []).map((m) => [m.name, m]));
const usedBy = new Map();                                    // mesh name -> first storey
for (const e of scene.entities || []) {
  const k = storeyOf(e);
  const mesh = typeof e.mesh === "string" ? e.mesh : null;
  if (mesh && (!usedBy.has(mesh) || usedBy.get(mesh) > k)) usedBy.set(mesh, k);
  for (const name of [e.material, ...(Array.isArray(e.materials) ? e.materials : [])]) {
    if (typeof name !== "string" || !materialTextures.has(name)) continue;
    for (const t of materialTextures.get(name)) { want(t, k); for (const c of chains[t] || []) want(".sgpu/cache/" + c, k); }
  }
}
for (const [mesh, file] of meshFile) {
  // a mesh no entity shows is one the code places (a pooled piece): with the start
  const k = usedBy.has(mesh) ? usedBy.get(mesh) : 0;
  want(file, k);
  for (const t of meshTextures.get(mesh) || []) { want(t, k); for (const c of chains[t] || []) want(".sgpu/cache/" + c, k); }
}
// materials no entity names directly (a mesh's own, or set by code): with the start
for (const [name, list] of materialTextures) for (const t of list) { if (!need.has(vfs(t))) { want(t, 0); for (const c of chains[t] || []) want(".sgpu/cache/" + c, 0); } }
// sounds: sounds/music/music<storey>, sounds/films/film<storey>, and the storey's own effects by the order Sounds.gs
// lists them in (six a storey after the shared ones); what can't be placed comes with the first storey
const ALIAS = { desks: "office", flood: "pool" };
const soundStorey = (s) => {
  const m = /\/(music|film)(\w+)\./.exec(s);
  if (m) { const n = ALIAS[m[2]] || m[2]; const k = STOREYS.indexOf(n); return k < 0 ? 1 : m[1] === "film" ? Math.max(0, k - 1) : k; }
  return -1;
};
const soundNeeds = {};
for (const s of sounds) {
  const shipped = soundOut.get(s);
  if (!shipped) continue;
  soundNeeds[shipped] = soundStorey(s);
}
// effects: between the music of two storeys in project.json's list order there is no marker, so they are placed by the
// storey prefix table below (a sound's name starts with its storey's word) or shared
const PREFIX = [["roof", 0], ["hatch", 0], ["join", 0], ["colour", 0], ["glass", 0], ["crowdmurmur", 0], ["freezer", 1], ["ice", 1], ["skatescrape", 1], ["tilesplash", 1], ["bodyslap", 1],
  ["motor", 2], ["hull", 2], ["capsize", 2], ["gurgle", 2], ["paddle", 2], ["cratepop", 2], ["bomb", 3], ["fuse", 3], ["office", 3], ["desk", 3], ["sprinkler", 3], ["ceiling", 3], ["firealarm", 3]];
for (const shipped in soundNeeds) {
  if (soundNeeds[shipped] >= 0) { want(shipped, soundNeeds[shipped]); continue; }
  const base = path.basename(shipped);
  const hit = PREFIX.find(([p]) => base.startsWith(p));
  const k = STOREYS.findIndex((n, i) => i > 0 && base.startsWith(n));
  want(shipped, hit ? hit[1] : k > 0 ? k : -2);
}
// films: the storey before shows it
STOREYS.forEach((n, k) => { if (films[n]) want(films[n].file, Math.max(0, k - 1)); });

const report = { ok: true, out: OUT, build: result.build };
if (STAGE) {
  // the start: everything no storey claims, the roof (storey 0) and the first storey; shared effects (-2) too, but
  // after the start, in the background, before the storeys
  const START = 0;
  const startFiles = [], later = [];
  const packs = STOREYS.map(() => []);
  const shared = [];
  for (const f of manifest.files) {
    const k = need.has(f.path) ? need.get(f.path) : -1;
    if (k === -2) shared.push(f);
    else if (k <= START) startFiles.push(f);
    else packs[k].push(f);
  }
  const sentry = (f) => ({ path: f.path, url: f.url, size: f.size, stored: f.stored });
  const stream = { build: result.build, storeys: STOREYS, follow: { component: "Party", field: "Floor" }, film: "/game/textures/tutorial-film.jpg",
    films: Object.fromEntries(Object.entries(films).map(([n, f]) => [n, vfs(f.file)])),
    packs: [{ name: "shared", storey: 0, files: shared.map(sentry), bytes: stored(shared) },
      ...packs.map((files, k) => ({ name: STOREYS[k], storey: k, files: files.map(sentry), bytes: stored(files) })).filter((p) => p.files.length)] };
  // what is not there at the start exists as an empty file: the runtime knows a file that will come from one that never will
  const pending = stream.packs.flatMap((p) => p.files.map((f) => f.path));
  fs.writeFileSync(path.join(OUT, "game", "manifest.json"), JSON.stringify({ project: manifest.project, assetsRoot: manifest.assetsRoot, files: startFiles.map(entry), pending }));
  fs.writeFileSync(path.join(OUT, "game", "stream.json"), JSON.stringify(stream));
  report.startGameBytes = stored(startFiles);
  report.packs = stream.packs.map((p) => ({ name: p.name, files: p.files.length, bytes: p.bytes }));
} else {
  fs.writeFileSync(path.join(OUT, "game", "manifest.json"), JSON.stringify({ project: manifest.project, assetsRoot: manifest.assetsRoot, files: manifest.files.map(entry) }));
  report.startGameBytes = stored(manifest.files);
}

// ---------------------------------------------------------------- what it weighs
const size = (dir) => fs.readdirSync(dir, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? size(path.join(dir, e.name)) : fs.statSync(path.join(dir, e.name)).size), 0);
const gz = (f) => zlib.gzipSync(fs.readFileSync(path.join(OUT, f)), { level: 9 }).length;      // Firebase Hosting compresses .js / .wasm / .json itself
const jsFiles = (dir) => fs.readdirSync(path.join(OUT, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? jsFiles(dir + "/" + e.name) : [dir + "/" + e.name]));
const page = ["sgpu.js", "sgpu.wasm", ...jsFiles("js").filter((f) => !/naga_bg\.wasm$/.test(f) || true)].reduce((n, f) => n + gz(f), 0) + fs.statSync(path.join(OUT, "shaders", "wgsl.json.gz")).size;
const all = stored(manifest.files);
const kinds = {};
for (const f of new Map(manifest.files.map((f) => [f.url, f])).values()) {
  const k = /\.glb(\.gz)?$/.test(f.url) ? "models" : /\.bc(\.gz)?$/.test(f.url) ? "texture chains" : /\/sounds\/music\//.test(f.url) ? "music" : /\/sounds\//.test(f.url) ? "sounds" : /\/films\//.test(f.url) || /tutorial-film/.test(f.url) ? "films"
    : /\.spv(\.gz)?$/.test(f.url) ? "SPIR-V" : /gsharp\//.test(f.url) ? "generated GLSL" : "other";
  kinds[k] = (kinds[k] || 0) + f.stored;
}
Object.assign(report, { runtimeBytes: page, firstBytes: page + report.startGameBytes, gameBytes: all, totalBytes: page + all, folderBytes: size(OUT), kinds });
log(`a first visit downloads ${mb(report.firstBytes)} before the lobby (runtime and shaders ${mb(page)}, the game's start ${mb(report.startGameBytes)}); the whole game: ${mb(report.totalBytes)}`);
for (const k of Object.keys(kinds).sort((a, b) => kinds[b] - kinds[a])) log(`  ${k.padEnd(16)} ${mb(kinds[k]).padStart(9)}`);
if (report.packs) for (const p of report.packs) log(`  pack ${p.name.padEnd(9)} ${String(p.files).padStart(4)} files ${mb(p.bytes).padStart(9)}`);
log(`the folder: ${mb(report.folderBytes)} (both runtime builds: a browser takes one), build ${result.build}`);
console.log("SGPU_PARTY_WEB " + JSON.stringify(report));
