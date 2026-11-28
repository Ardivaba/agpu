// The export set of a project for the exporters (tools/web/export.mjs, tools/package.mjs): "a game ships only what its
// scenes use". The list comes from `agpu-assets export-set <project> --json` (editor-rs/crates/agpu-assets: the asset
// browser's reference index followed from project.json, the start scene and the GPU# sources, the project's
// agpu.json export.include / export.exclude, the licences of assets.lock). On top of it this module adds what the
// RUNTIME reads whether or not anything references it, so a build made from the list starts:
//   - every input of the GPU# cache key (src/components/comp_gsharp.c: the .gs / .gsx / .glsl / .css files of the
//     components folder, ProjectSettings/Input.config): a shipped game finds its generated code by that hash, so one
//     missing .css means "no generated GLSL for the GPU# sources of this project";
//   - <components folder>/component-ids.json (the stable type ids saves and the network use);
//   - what shipped files name that the index does not follow: #include "x" of a shipped .glsl, files named by strings
//     of a shipped .json / .scene / .gltf / .sound (a scene's .sgvg, a pass's "data:file.bin"), the external images
//     and buffers of a shipped .glb.
// Files an export.exclude pattern removes stay out.
//
//   import { exportSet, printExportSet } from "../export-set.mjs";
//   const set = exportSet(projectDir);         // throws Error (with .code) when agpu-assets is missing or fails
//   set.files: [{ path, type, size, why }]     set.leftOut: [{ path, type, size, why }]   (why: unused | not-game | excluded)
//   set.attribution: [{ source, license: { id, name?, url?, redistributable?, attribution? }, items: [names], files }]
//   set.nonRedistributable: [{ source, license, items }]   set.warnings: [text]   set.bytes, set.leftOutBytes
//
//   node tools/export-set.mjs <project> [--json]     prints it (the same lists the exporters print)
// AGPU_ASSETS=<path>: the agpu-assets binary (default: editor-rs/target/release, then debug).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(here, "..");

export function findAgpuAssets() {
  const exe = process.platform === "win32" ? ".exe" : "";
  const candidates = [process.env.AGPU_ASSETS, path.join(REPO, "editor-rs", "target", "release", "agpu-assets" + exe), path.join(REPO, "editor-rs", "target", "debug", "agpu-assets" + exe)].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p)) || null;
}

const err = (code, message) => Object.assign(new Error(message), { code });
const posix = (p) => p.split(path.sep).join("/");
const DOT = /(^|\/)\./;

export function exportSet(projectDir, { assets = findAgpuAssets() } = {}) {
  const dir = fs.realpathSync(path.resolve(projectDir));
  if (!assets) throw err("no-agpu-assets", "the export set needs the agpu-assets tool: build it (cd editor-rs && cargo build -j 4 -p agpu-assets), name it with AGPU_ASSETS=<path>, or export every file of the folder with --all");
  const r = spawnSync(assets, ["export-set", dir, "--json"], { encoding: "utf8", maxBuffer: 1 << 28 });
  let j = null;
  try { j = JSON.parse(r.stdout); } catch { }
  if (!j || !Array.isArray(j.files)) throw err("export-set-failed", `agpu-assets export-set failed (exit ${r.status}):\n${(r.stderr || r.stdout || "").trim().slice(-2000)}`);

  const ship = new Map(j.files.map((f) => [f.path, f]));
  const left = new Map(j.leftOut.map((f) => [f.path, f]));
  const isFile = (rel) => { try { return fs.statSync(path.join(dir, rel)).isFile(); } catch { return false; } };
  const queue = [...ship.keys()];
  const add = (rel, why) => {
    rel = posix(path.normalize(rel));
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel) || DOT.test(rel) || ship.has(rel) || !isFile(rel)) return;
    const was = left.get(rel);
    if (was && was.why === "excluded") return;
    left.delete(rel);
    ship.set(rel, { path: rel, type: was ? was.type : "file", size: fs.statSync(path.join(dir, rel)).size, why });
    queue.push(rel);
  };

  // ---- what the runtime reads by itself
  let project = null;
  try { project = JSON.parse(fs.readFileSync(path.join(dir, "project.json"), "utf8")); } catch { }
  const comp = project && project.sgpu && project.sgpu.components;
  const codeRel = typeof comp === "string" && comp ? comp : comp && typeof comp === "object" && typeof comp.dir === "string" ? comp.dir : "Code";
  if (!path.isAbsolute(codeRel)) {
    const walk = (rel) => {
      let list = [];
      try { list = fs.readdirSync(path.join(dir, rel), { withFileTypes: true }); } catch { return; }
      for (const e of list) {
        if (e.name.startsWith(".")) continue;
        const r = rel + "/" + e.name;
        if (e.isDirectory()) walk(r);
        else if (/\.(gs|gsx|glsl|css)$/i.test(e.name)) add(r, "runtime: code");
      }
    };
    walk(posix(path.normalize(codeRel)));
    add(codeRel + "/component-ids.json", "runtime: component ids");
  }
  add("ProjectSettings/Input.config", "runtime: input bindings");

  // ---- what shipped files name
  const refs = (rel) => {
    const full = path.join(dir, rel), base = path.dirname(rel);
    const out = [];
    const strings = (v) => { if (typeof v === "string") { if (v.length <= 300 && !v.includes("\n") && /[./]/.test(v)) out.push(decodeURIComponentSafe(v.replace(/^data:/, ""))); } else if (v && typeof v === "object") for (const k in v) strings(v[k]); };
    if (/\.(json|scene|gltf|sound)$/i.test(rel)) { try { strings(JSON.parse(fs.readFileSync(full, "utf8"))); } catch { } }
    else if (/\.glsl$/i.test(rel)) { for (const m of fs.readFileSync(full, "utf8").matchAll(/^\s*#\s*include\s*["<]([^">]+)[">]/gm)) out.push(m[1]); }
    else if (/\.glb$/i.test(rel)) {
      try {
        const fd = fs.openSync(full, "r");
        const head = Buffer.alloc(20);
        fs.readSync(fd, head, 0, 20, 0);
        if (head.readUInt32LE(0) === 0x46546c67) {
          const text = Buffer.alloc(head.readUInt32LE(12));
          fs.readSync(fd, text, 0, text.length, 20);
          const g = JSON.parse(text.toString("utf8"));
          for (const x of [...(g.images || []), ...(g.buffers || [])]) if (x.uri && !x.uri.startsWith("data:")) out.push(decodeURIComponentSafe(x.uri));
        }
        fs.closeSync(fd);
      } catch { }
    }
    // (a sound named under one extension is looked for under the others: src/audio/audio.c)
    for (const s of [...out]) if (/\.(wav|mp3|flac|ogg)$/i.test(s)) for (const e of ["wav", "mp3", "flac", "ogg"]) out.push(s.replace(/[^.]+$/, e));
    return [...new Set(out)].flatMap((s) => (path.isAbsolute(s) || /^[a-z]+:/i.test(s) ? [] : [posix(path.join(base, s)), s]));
  };
  while (queue.length) { const rel = queue.pop(); for (const to of refs(rel)) add(to, `named by ${rel}`); }

  const files = [...ship.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const leftOut = [...left.values()];
  const attribution = j.attribution || [];
  return {
    project: dir, files, leftOut, attribution, warnings: j.warnings || [],
    nonRedistributable: attribution.filter((a) => a.license && a.license.redistributable === false),
    bytes: files.reduce((n, f) => n + (f.size || 0), 0), leftOutBytes: leftOut.reduce((n, f) => n + (f.size || 0), 0),
  };
}
function decodeURIComponentSafe(s) { try { return decodeURIComponent(s); } catch { return s; } }

const size = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1) + " MB" : n >= 1024 ? (n / 1024).toFixed(1) + " KB" : n + " B");
// The lists an export prints: what stays out (and why), the credits, the warnings. max: lines per list.
export function printExportSet(set, log = console.log, { max = 40 } = {}) {
  const added = set.files.filter((f) => /^(runtime|named by)/.test(f.why));
  log(`export set: ${set.files.length} files ship (${size(set.bytes)})${added.length ? `, ${added.length} of them because the runtime reads them` : ""}; ${set.leftOut.length} left out (${size(set.leftOutBytes)})`);
  const groups = { unused: [], excluded: [], "not-game": [] };
  for (const f of set.leftOut) (groups[f.why] || (groups[f.why] = [])).push(f);
  for (const why of Object.keys(groups)) {
    const list = groups[why];
    if (!list.length) continue;
    log(`left out, ${why} (${list.length}, ${size(list.reduce((n, f) => n + (f.size || 0), 0))}):`);
    for (const f of list.slice(0, max)) log(`  ${f.path}`);
    if (list.length > max) log(`  ... and ${list.length - max} more (agpu-assets export-set <project> --left-out)`);
  }
  if (set.attribution.length) {
    log("attribution (what ships came from):");
    for (const a of set.attribution) {
      const l = a.license || {};
      log(`  ${a.source}: ${l.name || l.id || "licence not stated"}${l.url ? ` <${l.url}>` : ""}${l.redistributable === false ? " [NOT redistributable]" : ""}, ${a.files} file(s): ${a.items.slice(0, 8).join(", ")}${a.items.length > 8 ? `, ... (${a.items.length} items)` : ""}`);
      if (l.attribution) log(`    credit: ${l.attribution}`);
    }
  } else log("attribution: nothing that ships came from a recorded source (no assets.lock entries)");
  for (const w of set.warnings) log(`warning: ${w}`);
}
// The message of an export that stops because a shipped asset's source says it must not be redistributed.
export function nonRedistributableMessage(set) {
  return "these shipped assets come from sources that say they are NOT redistributable:\n"
    + set.nonRedistributable.map((a) => `  ${a.source} (${(a.license && (a.license.name || a.license.id)) || "licence not stated"}): ${a.items.join(", ")}`).join("\n")
    + "\nRemove them from the scenes, exclude them (agpu.json export.exclude), or, if your licence does allow shipping them inside a built game, pass --allow-non-redistributable.";
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const dir = args.find((a) => !a.startsWith("--"));
  if (!dir) { console.error("usage: node tools/export-set.mjs <project> [--json]"); process.exit(2); }
  try {
    const set = exportSet(dir);
    if (args.includes("--json")) console.log(JSON.stringify(set, null, 2)); else printExportSet(set);
    process.exit(set.nonRedistributable.length ? 1 : 0);
  } catch (e) { console.error(e.message); process.exit(1); }
}
