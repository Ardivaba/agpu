// Packs an A&GPU game for the web (WebGPU): the runtime (web/build/sgpu.js + .wasm), the player page, the game's
// files (gzipped) with a manifest, the runtime kernels, and the game's SPIR-V translated to WGSL ahead of time.
//
//   node tools/web/export.mjs --game <dir> --out <dir> [--title T] [--kernels dir] [--compile] [--pointer-lock]
//   node tools/web/export.mjs --from <native export folder> --out <dir> [--title T]
//
//   --game     a game folder (project.json and/or scene.json, with its .sgpu/cache SPIR-V)
//   --from     a native A&GPU export (what the editor's Export writes): uses its game/ and sgpu-shaders/
//   --project  a Shadertoy-style .json project with --assets-root <dir>: only the files it references ship
//   --compile  first run the native player headless with the shader compilers to fill <game>/.sgpu/cache
// What ships of a --game folder is its EXPORT SET (tools/export-set.mjs: what `agpu-assets export-set` finds the scenes
// to use, plus what the runtime reads by itself) and the game's dot folders (.sgpu/cache): unused assets, editor
// plugins, notes and tools stay out. That is the default for every --game export, with or without an assets.lock: the
// rule is about what a game ships, and unused files are in projects that never imported anything too. The export
// prints what it leaves out and the credits of what ships, and stops when a shipped asset's source says it is not
// redistributable.
//   --all      ship every file of the folder, as exports did before the export set (a file the game finds by a path
//              it builds at run time is better named in agpu.json "export": { "include": [...] })
//   --only FILE  ship exactly the game files listed in FILE (project-relative paths, one per line) plus the dot folders
//   --allow-non-redistributable  export although a shipped asset's source says it is not redistributable
//   --fresh    with --compile: empty <game>/.sgpu/cache first, so nothing from earlier versions of the sources ships
//              (the same sources and runtime then always give the same build id)
//   --player   the sgpu-player.exe --compile runs (default: build, then build)
//   --kernels  the runtime kernels folder (default: the native build's sgpu-shaders next to sgpu.dll)
//   --tools [dir]  also ship the compilers of the page's development mode (glslang.js/.wasm), see below
// project.json "sgpu.web": the web player's own settings (pointerLock, controls, arenaMB) and overrides of any other
// "sgpu" setting for the web, merged into the exported project.json (objects key by key, anything else replaced):
//   "sgpu": { "physics": { "maxBodies": 9216 }, "web": { "physics": { "maxBodies": 4096 }, "gpuInstances": 4096 } }
// Prints "SGPU_WEB_EXPORT {json}" at the end (files, bytes, shader translation results, build id) for tools that drive it.
//
// Updates reach players past their browser cache: the build id (a content hash of the bundle) is in every URL the page
// loads (?v=<build>: the runtime, js/ modules and their imports, naga, manifests, game files, shaders), version.json
// holds it for the page's update check (index.html), and deploy.mjs serves everything no-cache.
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { translate } from "../../web/spvweb/translate.js";
import { exportSet, printExportSet, nonRedistributableMessage } from "../export-set.mjs";
import * as naga from "naga-wasm";

const here = path.dirname(fileURLToPath(import.meta.url));
const NATIVE = path.resolve(here, "..", "..");
const REPO = NATIVE;

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const flag = (n) => argv.includes(n);
let gameDir = opt("--game");
let kernels = opt("--kernels");
const from = opt("--from");
const projectFile = opt("--project") ? path.resolve(opt("--project")) : null;
const assetsRoot = opt("--assets-root") ? path.resolve(opt("--assets-root")) : (projectFile ? path.dirname(projectFile) : null);
if (projectFile) gameDir = path.dirname(projectFile);
const out = path.resolve(opt("--out", "web-export"));
if (from) {
  gameDir = path.join(from, "game");
  if (!kernels && fs.existsSync(path.join(from, "sgpu-shaders"))) kernels = path.join(from, "sgpu-shaders");
}
if (!gameDir || !fs.existsSync(gameDir)) { console.error("export: --game <dir> or --from <export> is required"); process.exit(2); }
gameDir = path.resolve(gameDir);
// --out inside the game (or assets) folder would copy the export into itself until the disk is full
for (const src of [gameDir, assetsRoot].filter(Boolean)) {
  const rel = path.relative(path.resolve(src), out);
  if (!rel || (!rel.startsWith("..") && !path.isAbsolute(rel))) { console.error(`export: --out (${out}) must not be inside ${src}`); process.exit(2); }
}
// the runtime kernels (GPU physics) only ship when the game uses physics
const usesPhysics = (() => {
  const files = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { if (!/^\./.test(e.name)) walk(p); } else if (/\.(json|scene)$/i.test(p)) files.push(p); } };
  walk(gameDir);
  return files.some(f => /"(physics|bodies|body|rigidbody|collider)"/i.test(fs.readFileSync(f, "utf8")));
})();
// the physics module starts with every game (it reads its kernels at startup), so they ship unless --no-physics
if (!kernels && (usesPhysics || !flag("--no-physics"))) {
  // (web/build/sgpu-shaders: node tools/web/kernels.mjs, where the native build has no kernels folder)
  for (const k of [path.join(REPO, "build", "sgpu-shaders"), path.join(NATIVE, "build", "sgpu-shaders"), path.join(NATIVE, "web", "build", "sgpu-shaders")])
    if (fs.existsSync(k)) { kernels = k; break; }
}

const log = (...a) => console.log(...a);
// --runtime DIR: a web runtime built elsewhere (node tools/web/build.mjs --out DIR)
const runtimeDir = opt("--runtime") ? path.resolve(opt("--runtime")) : path.join(NATIVE, "web", "build");
for (const f of ["sgpu.js", "sgpu.wasm"]) if (!fs.existsSync(path.join(runtimeDir, f))) { console.error(`export: ${f} missing: run node tools/web/build.mjs`); process.exit(1); }

// ---- 1. compile (optional): the native player fills the SPIR-V cache
// --fresh: the game's cache folder is emptied first. A cache also holds what earlier versions of the sources compiled
// to (old SPIR-V, old generated GLSL), which would ship too: with --fresh the bundle, and its build id, depend on the
// sources alone. (The compile is not much slower: the machine-wide SPIR-V cache still serves glslang's work.)
if (flag("--fresh")) {
  if (!flag("--compile")) { console.error("export: --fresh goes with --compile (it empties the game's .sgpu/cache)"); process.exit(2); }
  fs.rmSync(path.join(gameDir, ".sgpu", "cache"), { recursive: true, force: true });
}
if (flag("--compile")) {
  const player = [opt("--player"), path.join(REPO, "build", "sgpu-player.exe"), path.join(NATIVE, "build", "sgpu-player.exe"),
    ...(process.platform === "win32" ? [] : [path.join(NATIVE, "build", "sgpu-player")])].filter(Boolean).find(fs.existsSync);
  if (!player) { console.error("export: sgpu-player.exe not found (build the native runtime)"); process.exit(1); }
  const r = spawnSync(player, [projectFile || gameDir, ...(projectFile ? ["--assets-root", assetsRoot] : []), "--headless", "--frames", "3", "--width", "320", "--height", "180", "--tools", path.join(NATIVE, ".toolchain")], { encoding: "utf8",
    // a player outside build (--player) doesn't find the GPU# compiler next to itself
    env: { ...process.env, SGPU_GSC: process.env.SGPU_GSC || path.join(REPO, "build", "gsharp", process.platform === "win32" ? "gsc.exe" : "gsc") } });
  const errors = `${r.stdout}\n${r.stderr}`.split("\n").filter(l => /^\[error\]/.test(l));
  if (r.status !== 0 || errors.length) { console.error(`export: compiling with ${player} failed:\n${r.status !== 0 ? `${r.stdout}\n${r.stderr}` : errors.join("\n")}`); process.exit(1); }
  log(`compiled ${path.basename(gameDir)} with the native player`);
}

// ---- 1b. the export set (after the compile: a first run may write Code/component-ids.json)
// --only: an explicit list; --all: everything; else, for a --game folder, the export set
const onlyFile = opt("--only");
let only = onlyFile ? new Set(fs.readFileSync(onlyFile, "utf8").split(/\r?\n/).map((s) => s.trim()).filter(Boolean)) : null;
let setReport = null;
if (!only && !flag("--all") && !projectFile && !from) {
  let set;
  try { set = exportSet(gameDir); } catch (e) { console.error(`export: ${e.message}`); process.exit(1); }
  printExportSet(set, log);
  if (set.nonRedistributable.length && !flag("--allow-non-redistributable")) { console.error(`export: ${nonRedistributableMessage(set)}`); process.exit(3); }
  only = new Set(set.files.map((f) => f.path));
  setReport = { files: set.files.length, bytes: set.bytes, leftOut: set.leftOut.map((f) => ({ path: f.path, why: f.why, size: f.size })), leftOutBytes: set.leftOutBytes,
    attribution: set.attribution, warnings: set.warnings, nonRedistributable: set.nonRedistributable.map((a) => ({ source: a.source, items: a.items })) };
}

// ---- 2. files
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
const NO_GZ = /\.(png|jpe?g|gz|mp3|ogg|webp|ktx2)$/i;
// physics QueryRun, Narrowphase, CcdClamp: the web build runs smaller variants instead (src/physics/physics.c:
// narrow_variants, dispatch_query_run)
// Files named ".*" (.gitignore, ...) never ship: Firebase Hosting doesn't upload them (deploy.mjs), so a manifest entry
// would 404. Dot folders do (.sgpu/cache holds the game's SPIR-V).
const DOTFILE = /(^|[\\/])\.[^\\/]*$/;
// What a native run leaves in the cache that the web has no use for, and that differs from machine to machine or run to
// run (so it must not be in the bundle, whose hash is the build id): the GPU# compiler's stamp (its files' times), the
// native CPU component library with its header, compile scratch.
// (.sgpu/libraries.json and .sgpu/assets hold this machine's paths: the resolver's library roots, the importers' hash cache)
const NATIVE_ONLY = /^\.sgpu[\\/](libraries\.json$|assets[\\/])|(^|[\\/])compiler\.stamp$|\.dylib$|\.so$|(^|[\\/])cpu[\\/][0-9a-f]+[\\/]sgpu_cpu\.hpp$|\.(miss|failed)\.glsl$/i;
const SKIP =/(^|[\\/])physics[\\/](QueryRun|Narrowphase|CcdClamp)\.spv$|(^|[\\/])(\.git|\.sbox|\.vs|\.vscode|node_modules|obj|tmp)([\\/]|$)|\.tmp$|pipelines\.bin$|\.sgpu-play\.json$|\.(pdb|exe|dll)$/i;
const manifest = { project: "/game", assetsRoot: "", files: [] };
let totalBytes = 0, storedBytes = 0;
// sgpu.web overrides (see the top): the project.json the web build gets
const WEB_OWN = new Set(["pointerLock", "mouseLook", "controls", "arenaMB", "touch", "minAspect", "notice"]);
const projectPath = path.resolve(projectFile || path.join(gameDir, "project.json"));
const webOverrides = [];
function webProject(data) {
  let j;
  try { j = JSON.parse(data.toString("utf8")); } catch { return data; }
  const web = j && j.sgpu && j.sgpu.web;
  if (!web || typeof web !== "object") return data;
  const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);
  const merge = (dst, src, at) => {
    for (const k of Object.keys(src)) {
      if (isObj(dst[k]) && isObj(src[k])) merge(dst[k], src[k], at + k + ".");
      else { dst[k] = src[k]; webOverrides.push(at + k); }
    }
  };
  for (const k of Object.keys(web)) {
    if (WEB_OWN.has(k)) continue;
    if (isObj(j.sgpu[k]) && isObj(web[k])) merge(j.sgpu[k], web[k], "sgpu." + k + ".");
    else { j.sgpu[k] = web[k]; webOverrides.push("sgpu." + k); }
  }
  return webOverrides.length ? Buffer.from(JSON.stringify(j, null, 2)) : data;
}
// GPU# output is cached under a hash that covers project.json (src/components/comp_gsharp.c prepare): a project.json
// the overrides rewrite no longer names what the native player generated, and the page has no compiler
const hasGpuSharp = (dir) => fs.readdirSync(dir, { withFileTypes: true }).some((e) => !e.name.startsWith(".") && (e.isDirectory() ? hasGpuSharp(path.join(dir, e.name)) : /\.gsx?$/.test(e.name)));
const readGameFile = (p) => path.resolve(p) === projectPath ? webProject(fs.readFileSync(p)) : fs.readFileSync(p);
function addFile(p, root, vfsRoot, urlRoot) {
  if (DOTFILE.test(p)) return;
  const rel = path.relative(root, p).split(path.sep).join("/");
  const data = readGameFile(p);
  const gz = data.length > 1024 && !NO_GZ.test(p);
  const body = gz ? zlib.gzipSync(data, { level: 9 }) : data;
  const url = `${urlRoot}/${rel}${gz ? ".gz" : ""}`;
  const dest = path.join(out, url);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, body);
  manifest.files.push({ path: `${vfsRoot}/${rel}`, url, size: data.length });
  totalBytes += data.length; storedBytes += body.length;
}
let leftOut = 0;
function addTree(src, vfsRoot, urlRoot, only = null) {
  const walk = (dir) => {
    // (sorted: the manifest, and with it the build id, must not depend on the order a file system lists in)
    for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const p = path.join(dir, e.name);
      const rel = path.relative(src, p).split(path.sep).join("/");
      if (SKIP.test(rel) || NATIVE_ONLY.test(rel)) continue;
      if (e.isDirectory()) { walk(p); continue; }
      if (DOTFILE.test(rel)) continue;
      if (only && !rel.startsWith(".") && !only.has(rel)) { leftOut++; continue; }
      const data = readGameFile(p);
      const gz = data.length > 1024 && !NO_GZ.test(p);
      const body = gz ? zlib.gzipSync(data, { level: 9 }) : data;
      const url = `${urlRoot}/${rel}${gz ? ".gz" : ""}`;
      const dest = path.join(out, url);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, body);
      manifest.files.push({ path: `${vfsRoot}/${rel}`, url, size: data.length });
      totalBytes += data.length; storedBytes += body.length;
    }
  };
  walk(src);
}
if (projectFile) {
  // the project, its SPIR-V cache and every file under the assets root it names (strings that resolve to files;
  // .sound files are followed to their audio)
  const refs = new Set();
  const visit = (file) => {
    if (refs.has(file)) return;
    refs.add(file);
    if (!/\.(json|sound)$/i.test(file)) return;
    let j; try { j = JSON.parse(fs.readFileSync(file, "utf8")); } catch { return; }
    const strings = [];
    const walk = (v) => { if (typeof v === "string") strings.push(v); else if (v && typeof v === "object") for (const k in v) walk(v[k]); };
    walk(j);
    for (let str of strings) {
      if (str.length > 300 || str.includes("\n")) continue;
      str = str.replace(/^data:/, "");
      for (const base of [assetsRoot, path.dirname(file)]) {
        const p = path.resolve(base, str);
        if (p.startsWith(assetsRoot) && fs.existsSync(p) && fs.statSync(p).isFile()) { visit(p); break; }
      }
    }
  };
  visit(projectFile);
  const cache = path.join(path.dirname(projectFile), ".sgpu", "cache");
  if (fs.existsSync(cache)) for (const f of fs.readdirSync(cache)) if (f.endsWith(".spv")) refs.add(path.join(cache, f));
  for (const f of refs) addFile(f, assetsRoot, "/game", "game");
  manifest.project = "/game/" + path.relative(assetsRoot, projectFile).split(path.sep).join("/");
  manifest.assetsRoot = "/game";
} else addTree(gameDir, "/game", "game", only);
if (only) log(`${onlyFile ? "--only" : "export set"}: ${only.size} listed, ${leftOut} files of the folder left out`);
// the credits go with the game
if (setReport && setReport.attribution.length) {
  const text = "This game includes assets from:\n\n" + setReport.attribution.map((a) => { const l = a.license || {}; return `${a.source}: ${l.name || l.id || "licence not stated"}${l.url ? ` <${l.url}>` : ""}\n${l.attribution ? `  ${l.attribution}\n` : ""}  ${a.items.join(", ")}\n`; }).join("\n");
  fs.writeFileSync(path.join(out, "CREDITS.txt"), text);
}
if (webOverrides.length) log(`web overrides (project.json sgpu.web): ${webOverrides.join(", ")}`);
if (webOverrides.length && !flag("--tools") && !projectFile && hasGpuSharp(gameDir))
  console.warn("export: WARNING: sgpu.web overrides change project.json, which the GPU# cache key covers: this bundle will not find its generated GLSL. Put the overrides into the project.json the native player compiles (a copy of the project for the web), or ship the compilers (--tools).");
try {
  const libs = (JSON.parse(fs.readFileSync(path.join(gameDir, ".sgpu", "libraries.json"), "utf8")).libraries || []).filter((l) => l && l.code);
  if (libs.length && !projectFile) console.warn(`export: WARNING: the project uses libraries with game code (${libs.map((l) => l.name).join(", ")}). The runtime finds that code through absolute paths on this machine (.sgpu/libraries.json), which a web bundle does not have: their components will be missing in the page.`);
} catch { }
if (kernels) addTree(kernels, "/sgpu-shaders", "sgpu-shaders");   // physics looks in <module dir>/sgpu-shaders; the module dir is "" on the web
fs.writeFileSync(path.join(out, "game", "manifest.json"), JSON.stringify(manifest));

// ---- 3. SPIR-V -> WGSL ahead of time (the page translates what isn't here)
function spirvHash(words) {
  let h1 = 0x811c9dc5 | 0, h2 = 0x01000193 | 0;
  for (let i = 0; i < words.length; i++) {
    h1 = Math.imul(h1 ^ words[i], 16777619);
    h2 = Math.imul(h2 ^ (words[i] + i), 16777619);
  }
  return (h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0");
}
const wgsl = {};
const failures = [];
const spvFiles = [];
// (SKIP is tested on the path inside the game / kernels folder, as addTree does: a parent folder named tmp or obj is fine)
const collect = (dir, root = dir) => { if (!fs.existsSync(dir)) return; for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) collect(p, root); else if (p.endsWith(".spv") && !SKIP.test(path.relative(path.dirname(root), p))) spvFiles.push(p); } };
collect(path.join(gameDir, ".sgpu", "cache"));
if (kernels) collect(path.join(kernels, "physics"));
for (const f of spvFiles) {
  const b = fs.readFileSync(f);
  const words = new Uint32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  try { wgsl[spirvHash(words)] = translate(words, naga, { fakeAtomics: flag("--fake-atomics"), subgroups: !flag("--no-subgroups") }).wgsl; }
  catch (e) { failures.push(`${path.relative(gameDir, f)}: ${String(e.message || e).split("\n")[0]}`); }
}
fs.mkdirSync(path.join(out, "shaders"), { recursive: true });
fs.writeFileSync(path.join(out, "shaders", "wgsl.json.gz"), zlib.gzipSync(JSON.stringify(wgsl), { level: 9 }));
log(`shaders: ${Object.keys(wgsl).length}/${spvFiles.length} translated to WGSL${failures.length ? ` (${failures.length} failed; the page will report them if the game uses them)` : ""}`);
for (const f of failures.slice(0, 20)) log(`  ${f}`);

// ---- 4. runtime + page
const copy = (src, dest) => { fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.copyFileSync(src, dest); };
copy(path.join(runtimeDir, "sgpu.js"), path.join(out, "sgpu.js"));
copy(path.join(runtimeDir, "sgpu.wasm"), path.join(out, "sgpu.wasm"));
for (const f of ["sgpu-asyncify.js", "sgpu-asyncify.wasm"]) if (fs.existsSync(path.join(runtimeDir, f))) copy(path.join(runtimeDir, f), path.join(out, f));
for (const f of fs.readdirSync(path.join(NATIVE, "web", "js"))) if (f.endsWith(".js")) copy(path.join(NATIVE, "web", "js", f), path.join(out, "js", f));
fs.writeFileSync(path.join(out, "js", "player.js"), fs.readFileSync(path.join(out, "js", "player.js"), "utf8").replace('"{{NO_SUBGROUPS}}" ===', `"${flag("--no-subgroups") ? 1 : 0}" ===`));
for (const f of fs.readdirSync(path.join(NATIVE, "web", "spvweb"))) if (f.endsWith(".js")) copy(path.join(NATIVE, "web", "spvweb", f), path.join(out, "js", "spvweb", f));
// --tools [dir]: the compilers for development mode in the page (the web playground; index.html?dev): glslang as
// WebAssembly (node tools/web/build-glslang.mjs; default web/build/glslang)
if (flag("--tools")) {
  const next = argv[argv.indexOf("--tools") + 1];
  const dir = next && !next.startsWith("--") ? path.resolve(next) : path.join(NATIVE, "web", "build", "glslang");
  for (const f of ["glslang.js", "glslang.wasm"]) {
    if (!fs.existsSync(path.join(dir, f))) { console.error(`export: ${path.join(dir, f)} missing: run node tools/web/build-glslang.mjs`); process.exit(1); }
    copy(path.join(dir, f), path.join(out, "glslang", f));
  }
}
const nagaDist = path.join(here, "node_modules", "naga-wasm", "dist");
for (const f of ["index.js", "version.js", "wasm/naga.js", "wasm/naga_bg.wasm"]) copy(path.join(nagaDist, f), path.join(out, "js", "naga", f));

let projectJson = {};
try { projectJson = JSON.parse(fs.readFileSync(projectFile || path.join(gameDir, "project.json"), "utf8")); } catch { }
const title = opt("--title") || projectJson.name || projectJson.info?.name || path.basename(from || gameDir);
const pointerLock = flag("--pointer-lock") || !!(projectJson.sgpu && (projectJson.sgpu.pointerLock || projectJson.sgpu.mouseLook || (projectJson.sgpu.web && projectJson.sgpu.web.pointerLock)));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
// the corner legend: project.json sgpu.web.controls ([["W / A / S / D", "move"], ...]) or --controls "W / A / S / D=move|Mouse=look"
const web = (projectJson.sgpu && projectJson.sgpu.web) || {};
const controls = opt("--controls") ? opt("--controls").split("|").map(s => s.split("=")) : Array.isArray(web.controls) ? web.controls
  : pointerLock ? [["Mouse", "look"], ["Esc", "free the mouse"]] : [];
let page = fs.readFileSync(path.join(NATIVE, "web", "index.html"), "utf8");
// --loading <file>: the game's own loading screen, an HTML fragment (its <style> and elements; #bar, #status and #note are
// the ones the page drives) in place of the default card
if (opt("--loading")) {
  const own = fs.readFileSync(opt("--loading"), "utf8");
  const from = page.indexOf("<div class=\"card\">", page.indexOf("<div id=\"loading\"")), to = page.indexOf("<div id=\"hint\"");
  page = page.slice(0, from) + own + "\n</div>\n" + page.slice(to);
}
page = page.replaceAll("{{TITLE}}", esc(title)).replace("{{CONTROLS}}", JSON.stringify(controls).replace(/</g, "\u003c")).replace("{{CONFIG}}", JSON.stringify({ pointerLock, ...(web.touch ? { touch: web.touch } : {}), ...(web.minAspect ? { minAspect: +web.minAspect } : {}), ...(web.notice ? { notice: String(web.notice) } : {}) }).replace(/</g, "\\u003c"));

// ---- 5. build id: a hash of every file of the bundle (and the page), the same for the same contents
const files = (dir, rel = "") => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(path.join(dir, e.name), rel + e.name + "/") : [rel + e.name]);
const hash = crypto.createHash("sha256");
for (const f of files(out).sort()) { hash.update(f + "\0"); hash.update(fs.readFileSync(path.join(out, f))); }
hash.update(page);
const build = hash.digest("hex").slice(0, 12);
// static imports can't get a query at run time, so the js/ modules' relative specifiers get it here (a module is
// fetched once per URL: every import of a file must name the same one)
const versioned = (src) => src.replace(/(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(["'])(\.\.?\/[^"'?]+\.js)\2/g, (m, a, q, p) => `${a}${q}${p}?v=${build}${q}`);
for (const f of files(path.join(out, "js"))) if (f.endsWith(".js")) {
  const p = path.join(out, "js", f);
  fs.writeFileSync(p, versioned(fs.readFileSync(p, "utf8")));
}
fs.writeFileSync(path.join(out, "index.html"), page.replaceAll("{{BUILD}}", build));
fs.writeFileSync(path.join(out, "version.json"), JSON.stringify({ build, title, exported: new Date().toISOString() }));
log(`build ${build}`);

const count = (dir) => fs.readdirSync(dir, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? count(path.join(dir, e.name)) : 1), 0);
const size = (dir) => fs.readdirSync(dir, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? size(path.join(dir, e.name)) : fs.statSync(path.join(dir, e.name)).size), 0);
const result = { out, title, build, files: count(out), bytes: size(out), gameBytes: totalBytes, gameStored: storedBytes, shaders: Object.keys(wgsl).length, shaderFailures: failures,
  ...(setReport ? { exportSet: setReport } : {}) };
log(`-> ${out}: ${result.files} files, ${(result.bytes / 1048576).toFixed(1)} MB`);
console.log("SGPU_WEB_EXPORT " + JSON.stringify(result));
