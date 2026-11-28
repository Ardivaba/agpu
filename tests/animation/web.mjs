#!/usr/bin/env node
// Animation as code in a CpuComponent, in the browser: tests/animation/compare's PoseProbe (16 operations) and the
// root-motion probes as CpuComponents, exported for the web as a shipped game (cpu/export.mjs translates the native
// game.cpp, the animation library with it: sgpu_anim.glsl's SGPU_CPU_JS back end; the page runs it with
// cpu/runtime.js, whose lib.js sga* host reaches the wasm engine's scene_anim.c through comp_cpu.c's sgweb_anim_*).
// The page's own translation (dev mode) runs the same translate.js. After 60 frames at a fixed 1/60 s, every probe
// must match the native CPU run of the same 60 frames.
//
//   node tests/animation/web.mjs --runtime <dir of a web build> [--port 8104] [-v]
//   (a web build: node tools/web/build.mjs --out tests/animation/out/web-runtime --jobs 4)
//
// Under the team's build lock (it runs the native player and headless Chrome).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launch, serve } from "../../tools/web/browser.mjs";
import { exportCpu } from "../../web/playground/cpu/export.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const OUT = path.join(HERE, "out");
const PLAYER = path.join(ROOT, "build", process.platform === "win32" ? "sgpu-player.exe" : "sgpu-player");
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const runtime = path.resolve(opt("--runtime", path.join(OUT, "web-runtime")));
const port = +opt("--port", "8104");
const verbose = argv.includes("-v");
const FRAMES = 60, DT = "0.0166667";
const TOLERANCE = 0.02;   // inches, as the GPU / CPU comparison
const failures = [];
const check = (name, ok, detail = "") => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? (ok ? "  " : ": ") + detail : ""}`); if (!ok) failures.push(name); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// ---- the game: the compare scene as CPU components, self-contained (the fox and the generated clip file inside)
const game = path.join(OUT, "web-anim-game"), site = path.join(OUT, "web-anim-site");
fs.rmSync(game, { recursive: true, force: true });
fs.mkdirSync(path.join(game, "Code"), { recursive: true });
fs.mkdirSync(path.join(game, "models"), { recursive: true });
const src = path.join(HERE, "compare");
const scene = JSON.parse(fs.readFileSync(path.join(src, "scene.json"), "utf8"));
fs.copyFileSync(path.join(ROOT, "examples", "skinning", "Fox.glb"), path.join(game, "models", "Fox.glb"));
for (const m of scene.meshes) if (m.gltf) { m.gltf = "models/Fox.glb"; m.clips = ["models/travel.gltf"]; }
fs.writeFileSync(path.join(game, "scene.json"), JSON.stringify(scene));
fs.writeFileSync(path.join(game, "project.json"), JSON.stringify({ info: { name: "Animation on the web (CPU)" }, renderpass: [], sgpu: { scene: "scene.json", components: "Code" } }));
const cpu = (t) => t.replace(": GpuComponent", ": CpuComponent");
fs.writeFileSync(path.join(game, "Code", "PoseProbe.gs"), cpu(fs.readFileSync(path.join(src, "Code", "PoseProbe.gs"), "utf8")));
const root = cpu(fs.readFileSync(path.join(src, "Code", "RootProbe.gs"), "utf8"));
fs.writeFileSync(path.join(game, "Code", "RootProbe.gs"), root);
fs.writeFileSync(path.join(game, "Code", "InPlaceProbe.gs"), root.replace(/RootProbe/g, "InPlaceProbe").replace(", Animation( RootMotion = true )", ", Animation( Poses = 2 )"));
{
  // the run.mjs clip: "Travel" moves _rootJoint 50 m forward and 10 m up over 1 s
  const data = Buffer.from(new Float32Array([0, 1, 0, 0, 0, 0, 10, 50]).buffer);
  fs.writeFileSync(path.join(game, "models", "travel.gltf"), JSON.stringify({
    asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: "_rootJoint" }],
    buffers: [{ byteLength: data.length, uri: "data:application/octet-stream;base64," + data.toString("base64") }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 8 }, { buffer: 0, byteOffset: 8, byteLength: 24 }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 2, type: "SCALAR", min: [0], max: [1] }, { bufferView: 1, componentType: 5126, count: 2, type: "VEC3" }],
    animations: [{ name: "Travel", samplers: [{ input: 0, output: 1, interpolation: "LINEAR" }], channels: [{ sampler: 0, target: { node: 0, path: "translation" } }] }],
  }));
}

// ---- native: the same frames
const nativeDump = path.join(OUT, "web-anim-native.json");
{
  const r = spawnSync(PLAYER, [game, "--tools", path.join(ROOT, ".toolchain"), "--headless", "--frames", String(FRAMES), "--dt", DT, "--width", "320", "--height", "180",
    "--dump-components", nativeDump], { encoding: "utf8", timeout: 280000 });
  const log = (r.stdout || "") + (r.stderr || "");
  if (!/SGPU_RESULT/.test(log) || /didn't build|\berror:/.test(log)) { console.log(`the native player failed:\n${log.slice(-3000)}`); process.exit(1); }
}
const native = JSON.parse(fs.readFileSync(nativeDump, "utf8"));

// ---- the shipped game, exported twice as web.test.mjs does: the first export compiles the game natively for the web
// (filling its cache), the native game.cpp it leaves becomes game.js (cpu/export.mjs), the second export packs it
let translated;
for (const compile of [true, false]) {
  const r = spawnSync(process.execPath, [path.join(ROOT, "tools", "web", "export.mjs"), "--game", game, "--out", site, "--all", "--runtime", runtime, ...(compile ? ["--compile"] : [])], { encoding: "utf8" });
  if (r.status !== 0) { console.log(`the export failed:\n${r.stdout}\n${r.stderr}`); process.exit(1); }
  if (compile) {
    try { translated = exportCpu(game); } catch (e) { check("translate the native game.cpp", false, String(e.message).slice(0, 3000)); }
    if (translated) check("translate the native game.cpp", true, `${translated.bytes || ""} bytes of JavaScript`);
  }
}
const toolsModule = path.join(OUT, "web-anim-runtime.js");
fs.writeFileSync(toolsModule, `import { createCpuRuntime } from "/__cpu/runtime.js";
export default async () => ({ cpu: (window.__cpu = createCpuRuntime()) });
`);
const srv = await serve(site, { port, extra: { "/__tools.js": toolsModule }, mounts: [["/__cpu", path.join(ROOT, "web", "playground", "cpu")]] });
const browser = await launch({ width: 640, height: 360 });
const page = await browser.newPage();
const lines = [];
page.on("console", (m) => { const t = `[${m.type()}] ${m.text()}`; lines.push(t); if (verbose) console.log(t.slice(0, 1500)); });
page.on("pageerror", (e) => { lines.push(`[pageerror] ${e.stack || e.message}`); console.log(`[pageerror] ${e.stack || e.message}`); });
try {
  await page.evaluateOnNewDocument((u) => { window.__sgpuToolsModule = u; }, "/__tools.js");
  const t0 = Date.now();
  await page.goto(`${srv.url}/index.html?test=1&nohud=1&dt=${DT}&frames=${FRAMES}`);
  for (;;) {
    const s = await page.evaluate(() => ({ frame: window.__runner && window.__runner.frame, stopped: window.__runner && window.__runner.stopped, error: document.getElementById("error")?.textContent || (window.__runner && window.__runner.error) || "" }));
    if (s.error) throw new Error(`the page stopped: ${s.error}`);
    if (s.stopped && s.frame >= FRAMES) break;
    if (Date.now() - t0 > 240000) throw new Error(`timed out at frame ${s.frame}`);
    await sleep(50);
  }
  const log = await page.evaluate(() => (window.__sgpuLog || []).map((l) => l[1]));
  fs.writeFileSync(path.join(OUT, "web-anim-page.log"), log.join("\n") + "\n---- console\n" + lines.join("\n"));
  const errs = log.filter((l) => /error/i.test(l));
  check("the page loads the animating CPU components without errors", !errs.length, errs.join(" | ").slice(0, 1500));
  const web = await page.evaluate(async () => window.__runner.dumpComponents());
  const probes = (d) => Object.fromEntries(d.filter((c) => c.type === "PoseProbe").map((c) => [c.Mode, c]));
  const W = probes(web), N = probes(native);
  check(`16 probes on both, ${FRAMES} frames each`, Object.keys(W).length === 16 && Object.keys(N).length === 16 && W[0]?.Frames === FRAMES && N[0]?.Frames === FRAMES,
    `${Object.keys(W).length} / ${Object.keys(N).length}, frames ${W[0]?.Frames} / ${N[0]?.Frames}`);
  let worst = 0;
  for (const m of Object.keys(N)) {
    const w = W[m], n = N[m];
    if (!w) { check(`probe ${m}`, false, "missing on the web"); continue; }
    const d = Math.max(dist(w.Sum, n.Sum) / 24, dist(w.Head, n.Head), dist(w.Foot, n.Foot), dist(w.Tail, n.Tail), dist(w.Trail, n.Trail) / 180);
    worst = Math.max(worst, d);
    check(`probe ${m}: the web and native agree (${d.toFixed(6)} in)`, Number.isFinite(d) && d <= TOLERANCE, `head ${JSON.stringify(w.Head)} vs ${JSON.stringify(n.Head)}`);
  }
  console.log(`     largest web / native difference: ${worst.toFixed(6)} inches`);
  for (const type of ["RootProbe", "InPlaceProbe"]) {
    const w = web.find((c) => c.type === type), n = native.find((c) => c.type === type);
    check(`${type}: the web and native agree`, !!w && !!n && dist(w.Root, n.Root) < TOLERANCE && dist(w.Delta, n.Delta) < 0.1, `${JSON.stringify(w?.Root)} vs ${JSON.stringify(n?.Root)}`);
  }
  check("Clips.Length outside Animate on the web", Math.abs((W[0]?.OutsideLength ?? 0) - (N[0]?.OutsideLength ?? -1)) < 1e-6, `${W[0]?.OutsideLength} vs ${N[0]?.OutsideLength}`);
} catch (e) {
  check("runs", false, String(e.message).slice(0, 3000));
  console.log(lines.slice(-40).join("\n"));
} finally {
  await browser.close();
  srv.close();
}
console.log(failures.length ? `\n${failures.length} FAILED: ${failures.join("; ")}` : "\nall passed");
process.exit(failures.length ? 1 : 0);
