// Builds the A&GPU web playground: one folder to put on Firebase Hosting.
//   node tools/web/playground.mjs --out <dir> [--project <game dir>] [--player <sgpu-player>] [--runtime <web build dir>]
//                                         [--page-only]
// What goes in:
//   the demo        web/playground/project (Code/*.gs + scene.json), exported by export.mjs --compile --tools
//                   from a scratch copy: the runtime (sgpu.js/.wasm), js/player.js, the game's files, glslang
//   the page        web/playground (index.html, src/, lessons/, vendor/) bundled into pg/<id>/app.js + style.css
//   the compiler    web/playground/gsc (gsc.js + _framework: `node web/playground/gsc/build.mjs` makes it)
//   the 2nd demo    web/playground/primes (the Prime finder: inside the page's bundle, swapped in at ?demo=primes)
//   the CPU side    web/playground/cpu (tools.js, translate.js, lib.js, runtime.js)
//   Frontier        examples/frontier, packed by frontier-web.mjs into <out>/frontier/: what the site opens with
//                   (--no-frontier leaves it out: the site then opens with the first demo, as it did before)
// Layout: the export stays at the root (so deploy.mjs takes the folder as it is: index.html, sgpu.wasm, version.json),
// the page's index.html replaces the player's, and everything of the page is under pg/<id>/,
// <id> being a hash of its content: deploy.mjs serves .js and .wasm as immutable, so a changed page must have new URLs.
// --page-only: no export (the engine is not rebuilt into <out>): the page alone, for looking at it with ?mock.
// Then: node tools/web/deploy.mjs <out> --project <firebase project> [--site <site>]
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const NATIVE = path.resolve(here, "..", "..");
const PG = path.join(NATIVE, "web", "playground");
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const fail = (m) => { console.error(m); console.log("SGPU_PLAYGROUND " + JSON.stringify({ ok: false, error: m })); process.exit(1); };
if (!opt("--out")) fail("usage: node tools/web/playground.mjs --out <dir> [--project <game dir>] [--player <sgpu-player>] [--runtime <dir>] [--page-only]");
const out = path.resolve(opt("--out"));
const project = path.resolve(opt("--project", path.join(PG, "project")));
const pageOnly = argv.includes("--page-only");
const exe = process.platform === "win32" ? ".exe" : "";
// the engine of the current sources (tools/engine-runtime.mjs: the repository's builds when current, else a cached build
// of these sources, made now): the player that compiles and the web runtime must match. --player / --runtime override.
let player = opt("--player"), RUNTIME = opt("--runtime") ? path.resolve(opt("--runtime")) : null;
if (!player && !RUNTIME && !argv.includes("--page-only")) {
  try {
    const rt = await (await import("../engine-runtime.mjs")).engineRuntime({ web: true, kernels: false, log: (m) => console.log("engine: " + m) });
    player = rt.player; RUNTIME = rt.runtime;
  } catch (e) { console.error(String(e.message || e)); console.log("SGPU_PLAYGROUND " + JSON.stringify({ ok: false, error: String(e.message || e) })); process.exit(1); }
}
if (!player) player = [path.join(NATIVE, "..", "build", "sgpu-player.exe"), path.join(NATIVE, "build", "sgpu-player" + exe)].find((p) => fs.existsSync(p));

let esbuild;
try { esbuild = createRequire(path.join(PG, "package.json"))("esbuild"); }
catch { fail(`esbuild is not installed: run \`npm install\` in ${PG}`); }
if (!fs.existsSync(path.join(PG, "vendor", "codemirror.js"))) fail("web/playground/vendor/codemirror.js is missing: `npm run vendor` in web/playground");
if (!pageOnly && !fs.existsSync(path.join(PG, "gsc", "_framework", "dotnet.js"))) fail("the compiler is not built: node web/playground/gsc/build.mjs");

const copyDir = (from, to, skip = () => false) => {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    if (e.name.startsWith(".") || e.name === "node_modules" || skip(e.name)) continue;   // Firebase doesn't upload dot files
    const a = path.join(from, e.name), b = path.join(to, e.name);
    if (e.isDirectory()) copyDir(a, b, skip); else fs.copyFileSync(a, b);
  }
};

// ---- 1. the demo, exported from a scratch copy (the compile writes .sgpu/cache next to the sources)
let build = "";
if (!pageOnly) {
  if (!player) fail("no native sgpu-player found (node build.mjs, or --player)");
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "sgpu-playground-"));
  const game = path.join(scratch, "playground");
  copyDir(project, game);
  const args = [path.join(here, "export.mjs"), "--game", game, "--out", out, "--compile", "--fresh", "--tools", "--all", "--player", player, "--title", "A&GPU playground",
    ...(RUNTIME ? ["--runtime", RUNTIME] : [])];
  console.log("> node " + args.join(" "));
  const r = spawnSync(process.execPath, args, { stdio: "inherit" });
  fs.rmSync(scratch, { recursive: true, force: true });
  if (r.status !== 0) fail("the export failed");
  try { build = JSON.parse(fs.readFileSync(path.join(out, "version.json"), "utf8")).build; } catch { fail(`${out} has no version.json after the export`); }
  if (fs.existsSync(path.join(out, "index.html"))) fs.renameSync(path.join(out, "index.html"), path.join(out, "player.html"));
} else fs.mkdirSync(out, { recursive: true });

// ---- 1b. [demolition] the third demo is a project of its own (several scenes, physics capacities and joints in its
// project.json, which a project swapped into the running engine cannot bring): examples/demolition, exported
// the same way into <out>/demolition/. The page starts the engine from there for ?demo=demolition (src/engine.js).
let demolitionBuild = "";
if (!pageOnly && !argv.includes("--no-demolition")) {
  const src = path.join(NATIVE, "examples", "demolition");
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "sgpu-playground-demolition-"));
  const game = path.join(scratch, "demolition");
  fs.mkdirSync(game, { recursive: true });
  copyDir(path.join(src, "Code"), path.join(game, "Code"));
  for (const f of fs.readdirSync(src)) if (f.endsWith(".json")) fs.copyFileSync(path.join(src, f), path.join(game, f));
  const dest = path.join(out, "demolition");
  fs.rmSync(dest, { recursive: true, force: true });
  const args = [path.join(here, "export.mjs"), "--game", game, "--out", dest, "--compile", "--fresh", "--tools", "--all", "--player", player, "--title", "A&GPU playground: Demolition",
    ...(RUNTIME ? ["--runtime", RUNTIME] : [])];
  console.log("> node " + args.join(" "));
  const r = spawnSync(process.execPath, args, { stdio: "inherit" });
  fs.rmSync(scratch, { recursive: true, force: true });
  if (r.status !== 0) fail("the export of the demolition demo failed");
  try { demolitionBuild = JSON.parse(fs.readFileSync(path.join(dest, "version.json"), "utf8")).build; } catch { fail(`${dest} has no version.json after the export`); }
  // the page is the playground's: the export's own page and version file are not shipped (as for the first demo)
  for (const f of ["index.html", "version.json"]) fs.rmSync(path.join(dest, f), { force: true });
}

// ---- 1c. [frontier] the site's first screen is a project of its own too: examples/frontier, packed for phones by
// frontier-web.mjs (only what its five scenes use, textures as ready block chains, one download per scene) into
// <out>/frontier/. The page starts the engine from there when the address names no demo (src/engine.js demoOf).
let frontierBuild = "";
if (!pageOnly && !argv.includes("--no-frontier")) {
  const dest = path.join(out, "frontier");
  fs.rmSync(dest, { recursive: true, force: true });
  const args = [path.join(here, "frontier-web.mjs"), "--out", dest, "--player", player, ...(RUNTIME ? ["--runtime", RUNTIME] : [])];
  console.log("> node " + args.join(" "));
  const r = spawnSync(process.execPath, args, { stdio: "inherit" });
  if (r.status !== 0) fail("the export of the Frontier project failed");
  try { frontierBuild = JSON.parse(fs.readFileSync(path.join(dest, "version.json"), "utf8")).build; } catch { fail(`${dest} has no version.json after the export`); }
  for (const f of ["index.html", "version.json"]) fs.rmSync(path.join(dest, f), { force: true });
}

// ---- 2. the page, its compiler and its CPU side, under pg/<hash of all of it>/
(await import(pathToFileURL(path.join(PG, "tools", "demos.mjs")).href)).writeDemos();
const stage = path.join(out, "pg", "_new");
fs.rmSync(path.join(out, "pg"), { recursive: true, force: true });
await esbuild.build({
  entryPoints: { app: path.join(PG, "src", "main.js") }, outdir: stage, bundle: true, splitting: true, format: "esm", minify: true, target: "es2022",
  chunkNames: "chunk-[hash]", legalComments: "none", logLevel: "warning",
  // --stamp <text>: a comment in the bundle, so two builds of the same sources differ (the update test)
  ...(opt("--stamp") ? { banner: { js: `/* ${String(opt("--stamp")).replace(/[^\w .-]/g, "")} */` } } : {}),
});
fs.copyFileSync(path.join(PG, "src", "style.css"), path.join(stage, "style.css"));
if (!pageOnly) {
  copyDir(path.join(PG, "gsc"), path.join(stage, "gsc"), (n) => n === "test" || n === "build.mjs" || n === "obj" || n === "bin");
  copyDir(path.join(PG, "cpu"), path.join(stage, "cpu"), (n) => n === "test");
}
const hash = crypto.createHash("sha256");
const walk = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p); else { hash.update(path.relative(stage, p)); hash.update(fs.readFileSync(p)); } } };
walk(stage);
const id = hash.update(build).update(demolitionBuild /* [demolition] */).update(frontierBuild /* [frontier] */).digest("hex").slice(0, 12);
const pg = path.join(out, "pg", id);
fs.renameSync(stage, pg);

// ---- 3. index.html: the page's, pointing at pg/<id>/ and at the export at the root
// version.json names the site's version: the engine's build AND the page's (a deploy that only changes the page must
// be noticed by open pages too). The player's own page would take that for a new build of itself: it is not shipped.
const version = build ? `${build}.${id}` : "";
if (build) fs.writeFileSync(path.join(out, "version.json"), JSON.stringify({ build: version, engine: build, page: id }));
fs.rmSync(path.join(out, "player.html"), { force: true });
const config = { build, version, engine: "./", gsc: `pg/${id}/gsc/`, cpu: `pg/${id}/cpu/`, ...(demolitionBuild ? { demolition: "demolition/", demolitionBuild } : {}) /* [demolition] */,
  ...(frontierBuild ? { frontier: "frontier/", frontierBuild } : {}) /* [frontier] */ };
let html = fs.readFileSync(path.join(PG, "index.html"), "utf8");
const swap = (a, b) => { if (!html.includes(a)) fail(`index.html no longer has ${a}`); html = html.replace(a, b); };
swap('<link rel="stylesheet" href="src/style.css">', `<link rel="stylesheet" href="pg/${id}/style.css">`);
swap("<!--PLAYGROUND_CONFIG-->", `<script>window.SGPU_PLAYGROUND = ${JSON.stringify(config)};</script>`);
swap('<script type="module" src="src/main.js"></script>', `<script type="module" src="pg/${id}/app.js"></script>`);
fs.writeFileSync(path.join(out, "index.html"), html);

let files = 0, bytes = 0;
const count = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) count(p); else { files++; bytes += fs.statSync(p).size; } } };
count(out);
console.log(`\nplayground: ${out}  (${files} files, ${(bytes / 1048576).toFixed(1)} MB; page pg/${id}${build ? ", engine build " + build : ", page only: no engine"})`);
if (!pageOnly) console.log(`deploy:     node tools/web/deploy.mjs ${out} --project <firebase project> [--site <site>]`);
console.log("SGPU_PLAYGROUND " + JSON.stringify({ ok: true, out, page: id, build, files, bytes, pageOnly }));
