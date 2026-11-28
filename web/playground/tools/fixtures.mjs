// Compiles, with the NATIVE compiler, every source the page can lead someone to: the playground's project, each
// lesson's steps, the new-script templates and the one-word base class switches. Two results:
//   1. the check that every lesson's code really compiles (and that the lessons' deliberate errors really are errors);
//   2. src/mock-fixtures.json: the generated GLSL, the CPU side and the compiler's own messages per file, which the
//      mock engine (?mock) serves instead of compiling.
//   node tools/fixtures.mjs [--player <sgpu-player>] [--keep]
// Runs in scratch copies under the system temp folder, never in the project or the examples.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { lessons } from "../lessons/lessons.js";
import { templates, fillTemplate } from "../lessons/templates.js";
import { cpuPart, kindOfGlsl, parseDiagnostics, typesOf } from "../src/tidy.js";
import { addObject } from "../src/scene-edit.js";
import { fixtureKey, withoutName } from "../src/mock.js";
import { writeDemos } from "./demos.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
// the CPU side's JavaScript is made by the real translator (cpu-web, web/playground/cpu/) from the native game.cpp
const { translate } = await import("../cpu/translate.js").catch((e) => { console.error(`the CPU translator is missing (web/playground/cpu/translate.js): ${e.message}`); process.exit(1); });
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const player = path.resolve(opt("--player", path.join(root, "../../build", process.platform === "win32" ? "sgpu-player.exe" : "sgpu-player")));
if (!fs.existsSync(player)) { console.error(`no native player at ${player} (build it: node build.mjs, or pass --player)`); process.exit(1); }

// ---- the project
const base = { "scene.json": fs.readFileSync(path.join(root, "project/scene.json"), "utf8") };
for (const f of fs.readdirSync(path.join(root, "project/Code")).sort()) if (f.endsWith(".gs")) base["Code/" + f] = fs.readFileSync(path.join(root, "project/Code", f), "utf8");

// the second demo: the Prime finder (the same source on the GPU and on the CPU, but for the base class)
const primes = writeDemos().primes.files;

// ---- the variants
const variants = [{ name: "base", files: { ...base } }];
const edit = (files, e, where) => {
  if (!(e.file in files)) throw new Error(`${where}: ${e.file} is not in the project at that step`);
  if (!files[e.file].includes(e.find)) throw new Error(`${where}: "${e.find}" is not in ${e.file}`);
  return { ...files, [e.file]: files[e.file].replace(e.find, e.replace) };
};
for (const lesson of lessons) {
  let files = lesson.demo === "primes" ? { ...primes } : { ...base };
  for (const [p, t] of Object.entries((lesson.start && lesson.start.files) || {})) { if (t === null) delete files[p]; else files[p] = t; }
  if (lesson.start) variants.push({ name: `${lesson.id}: start`, files: { ...files } });
  lesson.steps.forEach((step, i) => {
    const where = `lesson ${lesson.id}, step ${i + 1}`;
    if (!step.edits && !step.action) return;
    for (const e of step.edits || []) files = edit(files, e, where);
    const a = step.action || {};
    if (a.newScript) files = { ...files, [`Code/${a.newScript.name}.gs`]: fillTemplate(a.newScript.template, a.newScript.name) };
    if (a.newObject) files = { ...files, "scene.json": addObject(files["scene.json"], a.newObject).text };
    variants.push({ name: where, files: { ...files }, expectError: !!step.expectError });
  });
}
const flips = { GpuComponent: ["CpuComponent", "MixedComponent"], CpuComponent: ["GpuComponent", "MixedComponent"], MixedComponent: ["GpuComponent", "CpuComponent"] };
// what the page's switch offers is decided in src/switch.js; here every switch is compiled, and the errors of the ones
// that don't compile are kept (someone can always type the word)
const flipAll = (files, file, label) => {
  const t = typesOf(files[file])[0];
  for (const to of flips[t.base]) variants.push({ name: `${label}: ${t.base} -> ${to}`, files: { ...files, [file]: files[file].replace(`${t.name} : ${t.base}`, `${t.name} : ${to}`) }, mayFail: true });
};
for (const f of Object.keys(base)) if (f.endsWith(".gs")) flipAll(base, f, f);
for (const t of templates) {
  const file = `Code/${t.defaultName}.gs`;
  const files = { ...base, [file]: fillTemplate(t.id, t.defaultName) };
  files["scene.json"] = addObject(files["scene.json"], { shape: "sphere", component: t.defaultName, position: [1.5, 1, 2] }).text;
  variants.push({ name: `template ${t.id}`, files });
  flipAll(files, file, `template ${t.id}`);
}
variants.push({ name: "primes demo", files: { ...primes } });
variants.push({ name: "primes demo: GpuComponent -> CpuComponent", files: { ...primes, "Code/PrimeFinder.gs": primes["Code/PrimeFinder.gs"].replace("PrimeFinder : GpuComponent", "PrimeFinder : CpuComponent") } });

// ---- compile each
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "sgpu-playground-fixtures-"));
const entries = {};
let failed = 0, jsHeader = "", jsFooter = "";
const newest = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).map((d) => path.join(dir, d)).filter((d) => fs.statSync(d).isDirectory()).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0] : null);
variants.forEach((v, n) => {
  const dir = path.join(scratch, "v" + n);
  for (const [p, t] of Object.entries(v.files)) { fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true }); fs.writeFileSync(path.join(dir, p), t); }
  const r = spawnSync(player, [dir, "--headless", "--frames", "30", "--dump-components", path.join(dir, "dump.json")], { encoding: "utf8" });
  const out = (r.stdout || "") + (r.stderr || "");
  const diags = parseDiagnostics(out.replace(/^\[sgpu \w+\] (module )?components: /gm, "")).filter((d) => d.severity === "error");
  const errored = /^\[sgpu error\]/m.test(out) || r.status !== 0;
  const gs = newest(path.join(dir, ".sgpu/cache/gsharp"));
  const cpuDir = newest(path.join(dir, ".sgpu/cache/cpu"));
  const cpp = cpuDir && fs.existsSync(path.join(cpuDir, "game.cpp")) ? fs.readFileSync(path.join(cpuDir, "game.cpp"), "utf8") : null;
  let js = null;
  if (cpp) try { js = translate(cpp).js; } catch (e) { if (!errored) throw e; }
  if (js && v.name === "base") { jsHeader = js.slice(0, js.search(/^\/\/ -{16,}/m)); jsFooter = js.slice(js.lastIndexOf("\nreturn entries;")); }
  let status = errored ? (v.expectError || v.mayFail ? "error (as expected)" : "FAILED") : v.expectError ? "FAILED: compiled, but the lesson expects an error" : "ok";
  if (errored && !diags.length && !(v.mayFail || v.expectError)) status = "FAILED";
  if (status.startsWith("FAILED")) { failed++; console.log(out); }
  // an instance of every component the scene uses must exist (a lesson object nobody spawned is a broken lesson)
  if (!errored) {
    const dump = JSON.parse(fs.readFileSync(path.join(dir, "dump.json"), "utf8"));
    for (const e of JSON.parse(v.files["scene.json"]).entities) for (const c of e.components || [])
      if (!dump.some((d) => d.entity === e.id && d.type === c.type)) { failed++; status = `FAILED: no ${c.type} instance on entity ${e.id}`; }
  }
  console.log(`${String(n + 1).padStart(2)}/${variants.length}  ${status.padEnd(20)} ${v.name}${errored && diags[0] ? `\n         ${diags[0].file}:${diags[0].line}: ${diags[0].message}` : ""}`);
  for (const [file, text] of Object.entries(v.files)) {
    if (!file.endsWith(".gs")) continue;
    const { key, name } = fixtureKey(file, text);
    const mine = diags.filter((d) => d.file === file);
    if (errored && !mine.length) continue;          // another file's error: nothing was learnt about this one
    const entry = { types: [], diagnostics: mine.map(({ line, column, severity, message }) => ({ line, column, severity, message })) };
    if (!mine.length) for (const t of typesOf(text)) {
      const g = gs && path.join(gs, t.name + ".glsl");
      if (!g || !fs.existsSync(g)) continue;
      const glsl = fs.readFileSync(g, "utf8");
      const kind = kindOfGlsl(glsl);
      const part = kind === "gpu" ? null : cpuPart(js, t.name);
      // a mixed component whose CPU side is empty (the base class switched, nothing renamed yet) has no JavaScript
      if (kind === "cpu" && !part) throw new Error(`${v.name}: no JavaScript for ${t.name}`);
      entry.types.push({ name: t.name, kind, glsl, js: part ? `// ---------------------------------------------------------------- ${t.name} (${file})\n${part}` : null });
    }
    const packed = JSON.parse(withoutName(JSON.stringify(entry), name));
    if (entries[key] && JSON.stringify(entries[key]) !== JSON.stringify(packed)) {
      // the same source gave another result in another project: only a real difference when it reads other types
      if (JSON.stringify(entries[key].types.map((t) => t.kind)) !== JSON.stringify(packed.types.map((t) => t.kind))) throw new Error(`${v.name}: ${file} compiled differently before`);
      if (entries[key].diagnostics.length && !packed.diagnostics.length) continue;
    }
    entries[key] = packed;
  }
});
if (!argv.includes("--keep")) fs.rmSync(scratch, { recursive: true, force: true }); else console.log("kept " + scratch);
if (failed) { console.error(`\n${failed} variant(s) FAILED: nothing written`); process.exit(1); }
const outFile = path.join(root, "src/mock-fixtures.json");
fs.writeFileSync(outFile, JSON.stringify({ about: "Generated by tools/fixtures.mjs with the native compiler: do not edit.", base: { files: base }, jsHeader, jsFooter, entries }, null, 1));
console.log(`\n${variants.length} variants compiled natively, ${Object.keys(entries).length} sources -> ${path.relative(process.cwd(), outFile)} (${(fs.statSync(outFile).size / 1024).toFixed(0)} KB)`);
