// "Export": one command line for the editor (and for anyone) that builds a game for a target and reports as JSON lines.
//
//   node tools/export.mjs <project dir> --target web|macos|windows --out <dir>
//                         [--name "My Game"] [--all] [--allow-non-redistributable] [--no-physics]
//                         [--layout app|folder]          (macos)
//                         [--tools] [--fresh]            (web: ship the page's compilers; empty the shader cache first)
//
//   web      -> <out>/            a web bundle (tools/web/export.mjs --compile): index.html, the runtime, game/, shaders/
//               serve it with `node tools/web/serve.mjs <out>`, deploy it with `node tools/web/deploy.mjs <out> --project ID --site SITE`
//   macos    -> <out>/<Name>.app  (tools/package.mjs; --layout folder: <out>/<Name>/)
//   windows  -> <out>/<Name>/     (tools/package.mjs, on Windows)
//
// Every target ships the project's export set (tools/export-set.mjs): what the scenes use. --all ships the whole folder.
//
// Output: stdout carries one JSON object per line, each line prefixed "AGPU_EXPORT " (other lines are tool noise and can
// be shown as a log or dropped):
//   {"event":"progress","step":"export-set|compile|files|shaders|runtime|kernels|sign|verify|done","fraction":0.35,"message":"..."}
//   {"event":"log","message":"..."}                         a line worth showing (left-out lists, credits, warnings)
//   {"event":"result","ok":true,"target":"web","out":"<dir>","name":"...","files":N,"bytes":N, ...}       the last line
//       web adds:    "build" (the bundle's id), "open": "<out>/index.html", "shaders", "shaderFailures": []
//       native adds: "launcher" (what to start), "layout", "arch", "verified": [{scene, frames, gpu_ms, device, seconds}], "notes": []
//       both add:    "exportSet": {files, bytes, leftOut: [{path, why, size}], leftOutBytes, attribution: [{source, license, items, files}],
//                                  warnings: [], nonRedistributable: [{source, items}]}   (absent with --all)
//   {"event":"result","ok":false,"target":"...","step":"<where it stopped>","error":"<text>", "exportSet"?: {...}}
// Exit code: 0 fine, 1 failed, 2 usage, 3 stopped because a shipped asset's source says it is not redistributable (the
// result's exportSet.nonRedistributable names them; run again with --allow-non-redistributable once the user agrees).
// Cancel: kill the process (the output folder is then incomplete; an export always starts by emptying its own folder).
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const VALUE = new Set(["--target", "--out", "--name", "--layout", "--player", "--runtime", "--bundle-id", "--frames"]);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const positional = argv.filter((a, i) => !a.startsWith("--") && !VALUE.has(argv[i - 1]));
const emit = (o) => console.log("AGPU_EXPORT " + JSON.stringify(o));
const target = opt("--target", "");
const usage = (m) => { emit({ event: "result", ok: false, target, step: "start", error: m }); process.exit(2); };
if (!positional[0]) usage("usage: node tools/export.mjs <project dir> --target web|macos|windows --out <dir>");
if (!["web", "macos", "windows"].includes(target)) usage("--target is web, macos or windows");
if (!opt("--out")) usage("--out <dir> is required");
let project = path.resolve(positional[0]);
if (/\.json$/i.test(project)) project = path.dirname(project);
if (!fs.existsSync(project)) usage(`${project} does not exist`);
const out = path.resolve(opt("--out"));
const pass = (names) => names.flatMap((n) => (argv.includes(n) ? (VALUE.has(n) ? [n, opt(n)] : [n]) : []));

function lines(child, onLine) {
  return new Promise((resolve) => {
    let open = 2;
    const done = () => { if (--open === 0) child.on("close", resolve); };
    for (const s of [child.stdout, child.stderr]) readline.createInterface({ input: s }).on("line", onLine).on("close", done);
  });
}

if (target !== "web") {
  // tools/package.mjs speaks the protocol itself
  const child = spawn(process.execPath, [path.join(here, "package.mjs"), project, "--out", out, "--platform", target, "--json",
    ...pass(["--name", "--layout", "--all", "--allow-non-redistributable", "--no-physics", "--player", "--bundle-id", "--frames", "--no-verify"])]);
  let last = null;
  const code = await lines(child, (l) => {
    if (l.startsWith("AGPU_EXPORT ")) { try { const o = JSON.parse(l.slice(12)); if (o.event === "result") last = o; } catch { } console.log(l); }
    else if (l.trim() && !/^\(node:|^Reparsing|^To eliminate|^\(Use `node/.test(l)) emit({ event: "log", message: l });
  });
  if (!last) emit({ event: "result", ok: false, target, step: "start", error: `the packager stopped without a result (exit ${code})` });
  process.exit(code ?? 1);
}

// ---- web: tools/web/export.mjs prints text; its lines become progress
emit({ event: "progress", step: "compile", fraction: 0.05, message: "compiling the game's code and shaders with the native player" });
const child = spawn(process.execPath, [path.join(here, "web", "export.mjs"), "--game", project, "--out", out, "--compile",
  ...(opt("--name") ? ["--title", opt("--name")] : []), ...pass(["--all", "--allow-non-redistributable", "--no-physics", "--tools", "--fresh", "--player", "--runtime"])]);
let result = null, step = "compile";
const tail = [];
const progress = (s, fraction, message) => { step = s; emit({ event: "progress", step: s, fraction, message }); };
const code = await lines(child, (l) => {
  if (/^\(node:|^Reparsing|^To eliminate|^\(Use `node/.test(l) || !l.trim()) return;
  tail.push(l); if (tail.length > 40) tail.shift();
  if (l.startsWith("SGPU_WEB_EXPORT ")) { try { result = JSON.parse(l.slice(16)); } catch { } return; }
  if (/^compiled .* with the native player/.test(l)) progress("export-set", 0.45, "working out what the scenes use");
  else if (/^(export set|--only): \d+ listed/.test(l)) progress("shaders", 0.6, "translating the shaders to WGSL");
  else if (/^shaders: /.test(l)) progress("runtime", 0.9, l);
  else if (/^-> /.test(l)) progress("done", 1, l.slice(3));
  else emit({ event: "log", message: l });
});
if (code === 0 && result) {
  emit({ event: "result", ok: true, target, out: result.out, name: result.title, build: result.build, open: path.join(result.out, "index.html"), files: result.files, bytes: result.bytes,
    gameBytes: result.gameBytes, shaders: result.shaders, shaderFailures: result.shaderFailures, ...(result.exportSet ? { exportSet: result.exportSet } : {}) });
  process.exit(0);
}
const errors = tail.filter((l) => /^export: /.test(l));
emit({ event: "result", ok: false, target, step, error: (errors.length ? tail.slice(tail.indexOf(errors[0])) : tail.slice(-12)).join("\n").replace(/^export: /, "") });
process.exit(code || 1);
