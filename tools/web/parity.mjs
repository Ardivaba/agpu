// Native vs web parity: runs a game in lockstep (fixed dt, the same scripted input) in the native player and in a web
// export, dumps every GPU component's state at the last frame, and compares them field by field:
//   node tools/web/parity.mjs <web export dir> --game <project dir> [--frames 905] [--input "F:VK:DOWN;F:m:DX:DY;..."]
//        [--input-file f] [--run timeline.mjs:name] [--tol 0.01] [--ignore Type.Field,Type,...] [--player sgpu-player.exe]
//        [--size 640x360] [--out dir]
// --run takes a video timeline's run (tools/video/timelines): its project, frames and scripted input.
// The export must be of the same game sources (export.mjs --game <project dir> --compile). Exit 1 if a field differs.
// Physics with many contacts (a pile of boxes) isn't bit-repeatable even natively, and body ids / command slots come
// from GPU atomics whose order differs on the web: --ignore such fields. Discrete game state (cells, flags, counters)
// must match exactly; when it doesn't, look for math the drivers are free to compute differently (e.g. a sin hash).
//
// The Cube's video death run (laser death, dicing, respawn):
//   node tools/web/parity.mjs out/cube --game examples/cube --frames 1300 --ignore Gib.bodyPos,Gib.bodyRot,Gib.PieceBody,Gib.Command \
//        --input "5:87:DOWN;90:32:DOWN;94:32:UP;200:87:UP;840:m:0:200;866:1:DOWN;868:1:UP"
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const NATIVE = path.resolve(here, "..", "..");
const REPO = NATIVE;
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const web = path.resolve(argv[0] || "");
let run = {};
if (opt("--run")) {
  const [file, name] = opt("--run").split(/:(?=[^:\/]+$)/);
  run = (await import(pathToFileURL(path.resolve(file)).href)).default.runs[name];
  if (!run) { console.error(`parity: no run "${name}" in ${file}`); process.exit(2); }
}
const game = opt("--game", run.project && path.join(REPO, run.project));
if (!argv[0] || !game) { console.error("usage: parity.mjs <web export dir> --game <project dir> [--frames N] [--input ...]"); process.exit(2); }
const frames = opt("--frames", String(run.frames || 905)), dt = opt("--dt", "0.0166667"), size = opt("--size", "640x360"), tol = +opt("--tol", "0.01");
const input = opt("--input-file") ? fs.readFileSync(opt("--input-file"), "utf8").trim() : opt("--input", inputScript(run));

// a timeline run's scripted input as the player's input string (the same conversion as tools/video/render.mjs)
function inputScript(r) {
  const VK = { W: 87, A: 65, S: 83, D: 68, E: 69, F: 70, R: 82, Q: 81, Space: 32, Shift: 16, Ctrl: 17 }, DEG_PER_COUNT = 0.15;
  const vk = k => typeof k === "number" ? k : VK[k] ?? k.toUpperCase().charCodeAt(0);
  const ev = [], press = (k, a, b) => { ev.push([a, `${a}:${vk(k)}:DOWN`]); ev.push([b, `${b}:${vk(k)}:UP`]); };
  for (const c of r.script || []) {
    if (c.key) press(c.key, c.from, c.to);
    else if (c.tap && c.every) for (let f = c.from; f < c.to; f += c.every) press(c.tap, f, f + 4);
    else if (c.tap) press(c.tap, c.at, c.at + 4);
    else if (c.click != null) { ev.push([c.at, `${c.at}:${1000 + c.click}:DOWN`]); ev.push([c.at + 4, `${c.at + 4}:${1000 + c.click}:UP`]); }
    else if (c.look) {
      const n = c.to - c.from, e = x => x * x * (3 - 2 * x);
      let sx = 0, sy = 0;
      for (let k = 1; k <= n; k++) {
        const dx = Math.round(c.look[0] / DEG_PER_COUNT * e(k / n) - sx), dy = Math.round(c.look[1] / DEG_PER_COUNT * e(k / n) - sy);
        sx += dx; sy += dy;
        if (dx || dy) ev.push([c.from + k - 1, `${c.from + k - 1}:m:${dx}:${dy}`]);
      }
    }
  }
  ev.sort((a, b) => a[0] - b[0]);
  return [r.input || "", ...ev.map(e => e[1])].filter(Boolean).join(";");
}
const ignore = new Set((opt("--ignore", "") || "").split(",").filter(Boolean));
const out = path.resolve(opt("--out", path.join(NATIVE, "build", "parity")));
fs.mkdirSync(out, { recursive: true });
const fw = p => p.replace(/\\/g, "/");

// native: the headless player with the GPU# compiler (as export.mjs --compile runs it)
const player = [opt("--player"), path.join(REPO, "build", "sgpu-player.exe"), path.join(NATIVE, "build", "sgpu-player.exe"),
  ...(process.platform === "win32" ? [] : [path.join(NATIVE, "build", "sgpu-player")])].filter(Boolean).find(fs.existsSync);
if (!player) { console.error("parity: sgpu-player.exe not found (--player)"); process.exit(2); }
fs.writeFileSync(path.join(out, "input.txt"), input);
const [w, h] = size.split("x");
const nat = spawnSync(player, [path.resolve(game), "--headless", "--frames", frames, "--dt", dt, "--width", w, "--height", h,
  // (the macOS player takes the script on its command line only)
  ...(input ? (process.platform === "win32" ? ["--input-file", fw(path.join(out, "input.txt"))] : ["--input", input]) : []), "--dump-components", fw(path.join(out, "native.json")), "--tools", path.join(NATIVE, ".toolchain")],
  { encoding: "utf8", maxBuffer: 1 << 28, env: { ...process.env, SGPU_GSC: process.env.SGPU_GSC || path.join(REPO, "build", "gsharp", process.platform === "win32" ? "gsc.exe" : "gsc") } });
fs.writeFileSync(path.join(out, "native.log"), `${nat.stdout}\n${nat.stderr}`);
if (nat.status !== 0) { console.error(`parity: native player failed (exit ${nat.status}), see ${path.join(out, "native.log")}`); process.exit(1); }

// web: the export in headless Chrome, same frames, dt and input
const wr = spawnSync(process.execPath, [path.join(here, "run.mjs"), web, "--frames", frames, "--dt", dt, "--size", size, "--timeout", "600",
  ...(input ? ["--input", input] : []), "--dump", path.join(out, "web.json")], { encoding: "utf8", maxBuffer: 1 << 28 });
fs.writeFileSync(path.join(out, "web.log"), `${wr.stdout}\n${wr.stderr}`);
if (wr.status !== 0) { console.error(`parity: web run failed (exit ${wr.status}), see ${path.join(out, "web.log")}`); process.exit(1); }

// compare: numbers (and booleans) per component and field; strings (asset paths) are skipped
const load = f => JSON.parse(fs.readFileSync(path.join(out, f), "utf8"));
const [a, b] = [load("native.json"), load("web.json")];
const flat = (v, o = []) => { if (typeof v === "number") o.push(v); else if (typeof v === "boolean") o.push(+v); else if (Array.isArray(v)) v.forEach(x => flat(x, o)); return o; };
const bad = {};
if (a.length !== b.length) bad["#count"] = { n: 1, max: Infinity, ex: `${a.length} components natively, ${b.length} on the web` };
for (let i = 0; i < Math.min(a.length, b.length); i++) {
  const A = a[i], B = b[i];
  if (A.type !== B.type) { bad[`#${i}.type`] = { n: 1, max: Infinity, ex: `${A.type} vs ${B.type}` }; continue; }
  if (ignore.has(A.type)) continue;
  for (const k in A) {
    if (typeof A[k] === "string" || ignore.has(`${A.type}.${k}`)) continue;
    const x = flat(A[k]), y = flat(B[k]);
    let d = x.length !== y.length ? Infinity : 0;
    for (let j = 0; j < Math.min(x.length, y.length); j++) d = Math.max(d, Math.abs(x[j] - y[j]));
    if (!(d <= tol)) {
      const e = bad[`${A.type}.${k}`] ||= { n: 0, max: 0, ex: "" };
      e.n++;
      if (!(d <= e.max)) { e.max = d; e.ex = `#${i}: native ${JSON.stringify(A[k]).slice(0, 100)} web ${JSON.stringify(B[k]).slice(0, 100)}`; }
    }
  }
}
const types = {}; for (const c of a) types[c.type] = (types[c.type] || 0) + 1;
console.log(`frame ${frames}: ${JSON.stringify(types)}`);
for (const [k, v] of Object.entries(bad)) console.log(`DIFF ${k}: ${v.n} differ, max ${v.max.toPrecision(3)}  ${v.ex}`);
const ok = !Object.keys(bad).length;
console.log(`SGPU_PARITY ${JSON.stringify({ ok, frames: +frames, tol, differ: Object.keys(bad), out })}`);
process.exit(ok ? 0 : 1);
