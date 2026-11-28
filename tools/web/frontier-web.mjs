// The Frontier project (examples/frontier: five scenes, one walking player) packed for the web so that a phone
// can load it: a web export (export.mjs --tools) of a derived copy, with the download staged by scene.
//
//   node tools/web/frontier-web.mjs --out <dir> [--player <sgpu-player>] [--runtime <web build dir>] [--keep]
//
// The source folder is only read. What is done to the copy:
//   only what the scenes use   the models, terrain meshes and textures the five scene files name (a model's textures are
//                              the image files its .glb points at), the passes, the code. The folder itself holds
//                              hundreds of models and 270 MB of textures no scene uses.
//   textures as blocks         the runtime shows every material texture as a 1024 x 1024 BC1 mip chain it makes from the
//                              image file at load and keeps in <project>/.sgpu/cache under the file's hash. The native
//                              player makes those chains here, from the ORIGINAL images (so the picture is the native
//                              one), and they ship under the hash of a small stand-in of each image (256 px, a few KB)
//                              that ships in the image's place: the page downloads the stand-in and the chain, finds the
//                              chain in the cache and never decodes or encodes anything. (A chain is 0.7 MB, 20-200 KB
//                              gzipped; the largest source images are 12 MB each.) Should the cache ever miss, the
//                              stand-in is what gets encoded: a blurrier texture, not a broken one.
//   one download per scene     game/manifest.json (what the player loads before it starts) lists the project and the
//                              FIRST scene's files only; game/scenes.json lists every scene's own files, which the page
//                              fetches when that scene is picked (web/playground/src/frontier.js) and writes into
//                              the runtime's file system before it asks for the scene. Files with the same contents
//                              (the kit's atlases are copied into every scene's folder) are stored once.
//   reference pictures         ref/<scene>.jpg (1600 px, loaded only when the page's Reference toggle is first used) and
//                              thumb/<scene>.jpg (the scene picker), from the key art each scene recreates.
// Prints "SGPU_FRONTIER_WEB {json}" (sizes per scene, what a first visit downloads, the build id).
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const NATIVE = path.resolve(here, "..", "..");
const REPO = NATIVE;
const SRC = path.join(NATIVE, "examples", "frontier");
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const fail = (m) => { console.error("frontier-web: " + m); process.exit(1); };
if (!opt("--out")) fail("usage: node tools/web/frontier-web.mjs --out <dir> [--player <sgpu-player>] [--runtime <dir>] [--keep]");
const OUT = path.resolve(opt("--out"));
const exe = process.platform === "win32" ? ".exe" : "";
// the engine of the current sources (tools/engine-runtime.mjs); --player / --runtime override
let PLAYER = opt("--player"), RUNTIME = opt("--runtime") ? path.resolve(opt("--runtime")) : null;
if (!PLAYER && !RUNTIME) {
  try { const rt = await (await import("../engine-runtime.mjs")).engineRuntime({ web: true, kernels: false, log: (m) => console.log("frontier-web: engine: " + m) }); PLAYER = rt.player; RUNTIME = rt.runtime; }
  catch (e) { fail(String(e.message || e)); }
}
if (!PLAYER) PLAYER = [path.join(REPO, "build", "sgpu-player.exe"), path.join(NATIVE, "build", "sgpu-player" + exe)].find((p) => fs.existsSync(p));
if (!PLAYER) fail("no native sgpu-player found (node build.mjs, or --player)");
const NAMES = { camp: "Camp", outpost: "Outpost", harvest: "Harvest", compound: "Compound", town: "Town" };
// the key art each scene recreates (the page's Reference toggle)
const REFERENCE = { camp: "out/reference.png", outpost: "../frontier-outpost/out/reference.png", harvest: "out/harvest/reference.png", compound: "out/compound/reference.png", town: "out/town/reference.png" };
const TEX_SIZE = 1024, STUB_SIZE = 256;

// ---------------------------------------------------------------- what the scenes use
const project = JSON.parse(fs.readFileSync(path.join(SRC, "project.json"), "utf8"));
const sceneFiles = project.sgpu.scenes;                      // { camp: "camp.json", ... } in index order
const sceneIds = Object.keys(sceneFiles);
const first = project.sgpu.scene || sceneIds[0];
const isImage = (p) => /\.(png|jpe?g|tga|bmp)$/i.test(p);
const rel = (p) => path.relative(SRC, p).split(path.sep).join("/");
function glbImages(file) {
  const b = fs.readFileSync(file);
  if (b.readUInt32LE(0) !== 0x46546c67) return [];
  const j = JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString("utf8"));
  return (j.images || []).filter((i) => i.uri && !i.uri.startsWith("data:")).map((i) => path.join(path.dirname(file), decodeURIComponent(i.uri)));
}
const uses = {};                                             // scene -> { files: Set(rel), textures: Set(rel) }
for (const id of sceneIds) {
  const u = uses[id] = { files: new Set(), textures: new Set() };
  const strings = [];
  const walk = (v) => { if (typeof v === "string") strings.push(v); else if (v && typeof v === "object") for (const k in v) walk(v[k]); };
  walk(JSON.parse(fs.readFileSync(path.join(SRC, sceneFiles[id]), "utf8")));
  for (const s of strings) {
    if (s.length > 300 || !/[./]/.test(s)) continue;
    const p = path.resolve(SRC, s);
    if (!p.startsWith(SRC + path.sep) || !fs.existsSync(p) || !fs.statSync(p).isFile()) continue;
    if (isImage(p)) { u.textures.add(rel(p)); continue; }
    u.files.add(rel(p));
    if (/\.(glb|gltf)$/i.test(p)) for (const img of glbImages(p)) { if (fs.existsSync(img)) u.textures.add(rel(img)); else console.warn(`frontier-web: ${rel(p)} names a missing image ${rel(img)}`); }
  }
}
const allFiles = new Set(sceneIds.flatMap((id) => [...uses[id].files]));
const allTextures = new Set(sceneIds.flatMap((id) => [...uses[id].textures]));
const sources = fs.readdirSync(SRC).filter((f) => /\.(glsl|json)$/.test(f));     // the passes, project.json, the scene files
const bytesOf = (set) => [...set].reduce((n, f) => n + fs.statSync(path.join(SRC, f)).size, 0);
console.log(`frontier-web: ${allFiles.size} models/meshes (${(bytesOf(allFiles) / 1048576).toFixed(1)} MB) and ${allTextures.size} textures (${(bytesOf(allTextures) / 1048576).toFixed(1)} MB) are used by the ${sceneIds.length} scenes`);

// ---------------------------------------------------------------- 1. a copy with the original textures; the native player fills its caches
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "sgpu-frontier-web-"));
const HQ = path.join(scratch, "hq", "frontier"), WEB = path.join(scratch, "web", "frontier");
const put = (root, r, from = path.join(SRC, r)) => { const to = path.join(root, r); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, to); };
for (const f of sources) put(HQ, f);
fs.cpSync(path.join(SRC, "Code"), path.join(HQ, "Code"), { recursive: true });
for (const f of [...allFiles, ...allTextures]) put(HQ, f);
const env = { ...process.env, SGPU_GSC: process.env.SGPU_GSC || path.join(REPO, "build", "gsharp", "gsc" + exe) };
for (const id of sceneIds) {
  const t0 = Date.now();
  const r = spawnSync(PLAYER, [HQ, "--scene", id, "--headless", "--frames", "3", "--width", "320", "--height", "180", "--tools", path.join(NATIVE, ".toolchain")], { encoding: "utf8", env, maxBuffer: 1 << 26 });
  const text = `${r.stdout}\n${r.stderr}`;
  const errors = text.split("\n").filter((l) => /^\[error\]|\[sgpu error\]/.test(l));
  if (r.status !== 0 || errors.length) fail(`the native player failed on ${id}:\n${r.status !== 0 ? text.slice(-3000) : errors.join("\n")}`);
  console.log(`frontier-web: compiled ${id} with the native player (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
}

// ---------------------------------------------------------------- 2. the web copy: stand-ins for the images, the chains under their hashes
for (const f of sources) put(WEB, f);
fs.cpSync(path.join(SRC, "Code"), path.join(WEB, "Code"), { recursive: true });
for (const f of allFiles) put(WEB, f);
// the stand-ins (python3 with Pillow, which the project's own scene tools need as well)
const jobs = [...allTextures].map((t) => [path.join(SRC, t), path.join(WEB, t)]);
for (const [, to] of jobs) fs.mkdirSync(path.dirname(to), { recursive: true });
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
const hqCache = path.join(HQ, ".sgpu", "cache"), webCache = path.join(WEB, ".sgpu", "cache");
fs.mkdirSync(webCache, { recursive: true });
for (const e of fs.readdirSync(hqCache, { withFileTypes: true })) {
  if (e.isDirectory()) { if (e.name === "gsharp") fs.cpSync(path.join(hqCache, e.name), path.join(webCache, e.name), { recursive: true }); }
  else if (e.name.endsWith(".spv")) fs.copyFileSync(path.join(hqCache, e.name), path.join(webCache, e.name));
}
const chains = {};                                           // texture (rel) -> [cache file names]
let chainCount = 0;
for (const t of allTextures) {
  const orig = fs.readFileSync(path.join(SRC, t)), stub = fs.readFileSync(path.join(WEB, t));
  chains[t] = [];
  for (const [kind, flags] of [[0, 0], [1, 0], [1, 1], [2, 0]]) {
    const from = path.join(hqCache, `tex-${hash64(orig, seedOf(kind, flags))}-k${kind}-v2.bc`);
    if (!fs.existsSync(from)) continue;
    const name = `tex-${hash64(stub, seedOf(kind, flags))}-k${kind}-v2.bc`;
    fs.copyFileSync(from, path.join(webCache, name));
    chains[t].push(name); chainCount++;
  }
  if (!chains[t].length) console.warn(`frontier-web: no encoded chain was found for ${t} (the page will encode its stand-in)`);
}
console.log(`frontier-web: ${allTextures.size} textures -> ${chainCount} block chains from the original images`);

// ---------------------------------------------------------------- 3. the export
const args = [path.join(here, "export.mjs"), "--game", WEB, "--out", OUT, "--tools", "--all", "--title", "Frontier", ...(RUNTIME ? ["--runtime", RUNTIME] : [])];
const ex = spawnSync(process.execPath, args, { encoding: "utf8", maxBuffer: 1 << 26 });
const exported = /SGPU_WEB_EXPORT (\{.*\})/.exec(ex.stdout || "");
if (ex.status !== 0 || !exported) fail(`the export failed:\n${ex.stdout}\n${ex.stderr}`);
const result = JSON.parse(exported[1]);
if (result.shaderFailures.length) fail(`shaders that didn't translate to WGSL:\n${result.shaderFailures.join("\n")}`);

// ---------------------------------------------------------------- 4. the download, staged by scene
const manifest = JSON.parse(fs.readFileSync(path.join(OUT, "game", "manifest.json"), "utf8"));
const vfs = (r) => "/game/" + r;
const own = {};                                              // scene -> Set(vfs paths of its files)
for (const id of sceneIds) {
  own[id] = new Set([vfs(sceneFiles[id]), ...[...uses[id].files].map(vfs), ...[...uses[id].textures].flatMap((t) => [vfs(t), ...chains[t].map((c) => vfs(".sgpu/cache/" + c))])]);
}
const ofScene = new Set(sceneIds.flatMap((id) => [...own[id]]));
// the same contents once: later copies point at the first file's URL
const byHash = new Map();
let saved = 0;
for (const f of manifest.files) {
  const p = path.join(OUT, f.url), h = crypto.createHash("sha1").update(fs.readFileSync(p)).digest("hex");
  f.stored = fs.statSync(p).size;
  if (byHash.has(h)) { saved += f.stored; fs.rmSync(p); f.url = byHash.get(h); } else byHash.set(h, f.url);
}
const entry = (f) => ({ path: f.path, url: f.url, size: f.size });
const core = manifest.files.filter((f) => !ofScene.has(f.path));
const pack = (id) => manifest.files.filter((f) => own[id].has(f.path));
const stored = (list) => { const seen = new Set(); let n = 0; for (const f of list) if (!seen.has(f.url)) { seen.add(f.url); n += f.stored; } return n; };
const firstFiles = [...core, ...pack(first)];
fs.writeFileSync(path.join(OUT, "game", "manifest.json"), JSON.stringify({ project: manifest.project, assetsRoot: manifest.assetsRoot, files: firstFiles.map(entry) }));

// reference pictures and the picker's thumbnails
fs.mkdirSync(path.join(OUT, "ref"), { recursive: true }); fs.mkdirSync(path.join(OUT, "thumb"), { recursive: true });
const pics = sceneIds.filter((id) => REFERENCE[id] && fs.existsSync(path.join(SRC, REFERENCE[id])));
const py2 = spawnSync("python3", ["-I", "-c", `
import json, sys
from PIL import Image
for src, ref, thumb in json.load(sys.stdin):
    im = Image.open(src).convert("RGB")
    w, h = im.size
    r = im.resize((1600, round(1600 * h / w)), Image.LANCZOS) if w > 1600 else im
    r.save(ref, "JPEG", quality=84, optimize=True, progressive=True)
    im.resize((320, round(320 * h / w)), Image.LANCZOS).save(thumb, "JPEG", quality=78, optimize=True)
`], { input: JSON.stringify(pics.map((id) => [path.join(SRC, REFERENCE[id]), path.join(OUT, "ref", id + ".jpg"), path.join(OUT, "thumb", id + ".jpg")])), encoding: "utf8" });
if (py2.status !== 0) fail(`the reference pictures failed:\n${py2.stderr}`);

const firstUrls = new Set(firstFiles.map((f) => f.url));
const scenes = sceneIds.map((id, index) => {
  const files = pack(id);
  return { id, index, name: NAMES[id] || id, file: sceneFiles[id], files: files.map(entry),
    bytes: stored(files), extraBytes: id === first ? 0 : stored(files.filter((f) => !firstUrls.has(f.url))),
    ref: pics.includes(id) ? `ref/${id}.jpg` : null, thumb: pics.includes(id) ? `thumb/${id}.jpg` : null };
});
fs.writeFileSync(path.join(OUT, "game", "scenes.json"), JSON.stringify({ first, build: result.build, scenes }));

// ---------------------------------------------------------------- 5. what it weighs
const size = (dir) => fs.readdirSync(dir, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? size(path.join(dir, e.name)) : fs.statSync(path.join(dir, e.name)).size), 0);
const gz = (f) => zlib.gzipSync(fs.readFileSync(path.join(OUT, f)), { level: 9 }).length;      // Firebase Hosting compresses .js / .wasm / .json itself
const jsFiles = (dir) => fs.readdirSync(path.join(OUT, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? jsFiles(dir + "/" + e.name) : [dir + "/" + e.name]));
const page = ["sgpu.js", "sgpu.wasm", ...jsFiles("js"), "glslang/glslang.js", "glslang/glslang.wasm"].reduce((n, f) => n + gz(f), 0) + fs.statSync(path.join(OUT, "shaders", "wgsl.json.gz")).size;
const firstGame = stored(firstFiles);
const all = [...new Map(manifest.files.map((f) => [f.url, f.stored])).values()].reduce((a, b) => a + b, 0);
const report = { ok: true, out: OUT, build: result.build, first,
  runtimeBytes: page, firstGameBytes: firstGame, firstBytes: page + firstGame, gameBytes: all, totalBytes: page + all,
  folderBytes: size(OUT), sharedBytesSaved: saved,
  scenes: Object.fromEntries(scenes.map((s) => [s.id, { files: s.files.length, bytes: s.bytes, extraBytes: s.extraBytes }])) };
const mb = (n) => (n / 1048576).toFixed(1) + " MB";
console.log(`frontier-web: a first visit downloads ${mb(report.firstBytes)} (runtime, shaders and tools ${mb(page)}; the project and ${first} ${mb(firstGame)}); every scene: ${mb(report.totalBytes)}`);
for (const s of scenes) console.log(`  ${s.id.padEnd(9)} ${String(s.files.length).padStart(3)} files  ${mb(s.bytes).padStart(8)}${s.id === first ? "  (with the first download)" : "  (" + mb(s.extraBytes) + " more when picked)"}`);
console.log(`  the folder: ${mb(report.folderBytes)} (both runtime builds: a browser takes one), build ${result.build}`);
if (argv.includes("--keep")) console.log(`frontier-web: the copies are kept in ${scratch}`); else fs.rmSync(scratch, { recursive: true, force: true });
console.log("SGPU_FRONTIER_WEB " + JSON.stringify(report));
