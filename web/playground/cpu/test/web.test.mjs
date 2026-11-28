#!/usr/bin/env node
// CPU components in the real web runtime, in headless Chrome (WebGPU): examples/cpu-components exported with the
// compilers in the page (gsc.web, glslang.wasm, and this folder's translator as Module.sgpuTools.cpu).
//
//   node web/playground/cpu/test/web.test.mjs --runtime <dir of a web build> [--port 8103] [--keep] [-v]
//
// runs      the CPU side is JavaScript made in the page; Spinner, Bouncer (as a CpuComponent here) and Comet tick
// parity    after T ticks the CPU-owned fields are what the native player has after T ticks
// shown     .sgpu/cache/cpu/<hash>/game.js is in the project's cache, readable through game.fs
// reload    an edit of Spinner.gs is picked up: new JavaScript, state kept, new behaviour
// switch    Spinner as GpuComponent, then MixedComponent (OnCpuFixedUpdate), then CpuComponent again
// errors    code the CPU side can't have: the reload fails with the error at Code/Spinner.gs and its line, the loaded
//           version runs on, and the next good edit reloads
// runaway   a loop that never ends stops with an error instead of freezing the page
// speed     ms per tick for 1 and for 10,000 Spinner instances (the scene replaced through game.setScene)
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { NATIVE, HERE, OUT, runNative, distance } from "./harness.mjs";
import { launch, serve } from "../../../../tools/web/browser.mjs";
import { exportCpu } from "../export.mjs";

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const verbose = argv.includes("-v");
const runtime = opt("--runtime");
const port = +opt("--port", "8103");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const failures = [];
const check = (name, ok, detail = "") => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? (ok ? "  " : ": ") + detail : ""}`); if (!ok) failures.push(name); };

// ---- the game: the example with Bouncer on the CPU as well, exported with the page's tools
const game = path.join(OUT, "web-game"), site = path.join(OUT, "web-site");
fs.rmSync(game, { recursive: true, force: true });
fs.mkdirSync(game, { recursive: true });
const EXAMPLE = path.join(NATIVE, "examples", "cpu-components");
fs.cpSync(path.join(EXAMPLE, "Code"), path.join(game, "Code"), { recursive: true });
fs.copyFileSync(path.join(EXAMPLE, "scene.json"), path.join(game, "scene.json"));
{
  const p = path.join(game, "Code", "Bouncer.gs");
  fs.writeFileSync(p, fs.readFileSync(p, "utf8").replace(/: GpuComponent\b/, ": CpuComponent"));
}
let shippedJs = null;
for (const compile of [true, false]) {
  // twice: the first export compiles the game natively, which leaves the CPU side's source in its cache; from it the
  // JavaScript of a shipped game is made (cpu/export.mjs), and the second export packs it
  const r = spawnSync(process.execPath, [path.join(NATIVE, "tools", "web", "export.mjs"), "--game", game, "--out", site, ...(compile ? ["--compile"] : []), "--tools",
    ...(runtime ? ["--runtime", path.resolve(runtime)] : [])], { encoding: "utf8" });
  if (r.status !== 0) { console.log(`the export failed:\n${r.stdout}\n${r.stderr}`); process.exit(1); }
  if (compile) shippedJs = exportCpu(game);
}
const toolsModule = path.join(OUT, "web-tools.js");
fs.writeFileSync(toolsModule, `import { loadCompiler } from "/__gsc/gsc.js";
import { createCpuTools } from "/__cpu/tools.js";
export default async () => {
  const gsc = await loadCompiler({ base: "/__gsc/" });
  const cpu = createCpuTools(null, { loopLimit: 20e6 });
  window.__cpu = cpu;
  return { gsc: gsc.compileJson, cpu };
};
`);

// a shipped game's page: no compilers, only the library (cpu/runtime.js) for the game.js in the bundle
const runtimeModule = path.join(OUT, "web-runtime-tools.js");
fs.writeFileSync(runtimeModule, `import { createCpuRuntime } from "/__cpu/runtime.js";
export default async () => ({ cpu: (window.__cpu = createCpuRuntime()) });
`);

const srv = await serve(site, { port, extra: { "/__tools.js": toolsModule, "/__runtime-tools.js": runtimeModule }, mounts: [["/__gsc", path.join(NATIVE, "web", "playground", "gsc")], ["/__cpu", path.resolve(HERE, "..")]] });
const browser = await launch({ width: 640, height: 360 });
let page = await browser.newPage();
const consoleLines = [];
page.on("console", (m) => { const t = `[${m.type()}] ${m.text()}`; consoleLines.push(t); if (verbose) console.log(t.slice(0, 1500)); });
page.on("pageerror", (e) => { consoleLines.push(`[pageerror] ${e.stack || e.message}`); console.log(`[pageerror] ${e.stack || e.message}`); });

const waitFor = async (what, fn, ms = 120000) => {
  const t = Date.now();
  for (;;) {
    const v = await page.evaluate(fn);
    if (v) return v;
    const err = await page.evaluate(() => document.getElementById("error")?.textContent || (window.__runner && window.__runner.error) || "");
    if (err) throw new Error(`${what}: the page stopped: ${err}`);
    if (Date.now() - t > ms) throw new Error(`${what}: timed out`);
    await sleep(25);
  }
};
const dump = () => page.evaluate(async () => { const d = await window.__runner.dumpComponents(); return { d, tick: window.__runner.Module._sgw_stat(1) }; });
const logCount = () => page.evaluate(() => (window.__sgpuLog || []).length);
const logsSince = (n) => page.evaluate((n) => (window.__sgpuLog || []).slice(n).map((l) => l[1]), n);
const read = (f) => page.evaluate((f) => window.__runner.fs.read(f), f);
const write = (f, text) => page.evaluate((f, text) => window.__runner.fs.write(f, text), f, text);
const newestJs = () => page.evaluate(() => {
  const fs_ = window.__runner.fs, dirs = fs_.list(".sgpu/cache/cpu") || [];
  let best = null;
  for (const d of dirs) { const t = fs_.read(`.sgpu/cache/cpu/${d}/game.js`); if (t !== null) best = { dir: d, text: t, count: dirs.length }; }
  return { ...best, latest: window.__cpu.latest && window.__cpu.latest.js };
});
/** Writes the file and waits for the reload's log lines (or for `until`, a regular expression, in the log). */
const edit = async (file, text, until = /components: reloaded|reload failed|didn't build/) => {
  const n = await logCount();
  const t = Date.now();
  await write(file, text);
  await waitFor("reload", `(window.__sgpuLog || []).slice(${n}).some(l => ${until}.test(l[1]))`, 120000);
  await sleep(300);
  return { lines: await logsSince(n), seconds: (Date.now() - t) / 1000 };
};
const instance = (d, type) => d.find((c) => c.type === type);

try {
  await page.evaluateOnNewDocument((u) => { window.__sgpuToolsModule = u; }, "/__tools.js");
  const t0 = Date.now();
  await page.goto(`${srv.url}/index.html?dev=1&test=1&stats=1&nohud=1&dt=0.0166667`);
  await waitFor("start", () => window.__runner && window.__runner.frame >= 90, 240000);
  console.log(`the page runs (${((Date.now() - t0) / 1000).toFixed(1)} s to frame 90)`);
  const startLog = await logsSince(0);
  check("runs", startLog.some((l) => /CPU components ready/.test(l)), (startLog.find((l) => /CPU components/.test(l)) || startLog.filter((l) => /error/i.test(l)).join(" | ")).trim());

  // ---- parity with native at the same tick
  {
    const web = await dump();
    const native = runNative(game, "web-native", web.tick);
    const rows = [];
    for (const type of ["Spinner", "Bouncer", "Comet"]) {
      const w = instance(web.d, type), n = instance(native.dump, type);
      const fields = Object.keys(n).filter((k) => !["type", "entity", "alive", "enabled", "started"].includes(k));
      for (const k of fields) {
        const a = [].concat(n[k]).map(Number), b = [].concat(w[k]).map(Number);
        let worst = 0;
        a.forEach((x, i) => { worst = Math.max(worst, distance(Math.fround(x), Math.fround(b[i])).ulps); });
        rows.push({ name: `${type}.${k}`, worst, native: n[k], web: w[k] });
      }
    }
    const bad = rows.filter((r) => r.worst > 4);
    check("parity", bad.length === 0 && rows.length > 15, `${rows.length} fields at tick ${web.tick}: ${rows.filter((r) => r.worst === 0).length} the same bits, largest difference ${Math.max(...rows.map((r) => r.worst))} float32 step(s)`
      + bad.map((r) => `\n     ${r.name}: native ${JSON.stringify(r.native)} web ${JSON.stringify(r.web)}`).join(""));
  }

  // ---- the JavaScript is in the project's cache
  const first = await newestJs();
  check("shown", !!first.text && first.text === first.latest && /function OnFixedUpdate\(\)/.test(first.text) && /self\.Spun \+= self\.Speed \* sgDeltaTime\(\)/.test(first.text),
    first.text ? `.sgpu/cache/cpu/${first.dir}/game.js, ${first.text.length} bytes` : "no game.js in .sgpu/cache/cpu");

  // ---- an edit: twice as fast, state kept
  const spinner = await read("Code/Spinner.gs");
  {
    const before = instance((await dump()).d, "Spinner");
    const r = await edit("Code/Spinner.gs", spinner.replace("Spun += Speed * Time.Delta;", "Spun += Speed * Time.Delta * 4f;"));
    const a = await dump();
    await waitFor("ticks", `window.__runner.Module._sgw_stat(1) >= ${a.tick + 30}`);
    const b = await dump();
    const rate = (instance(b.d, "Spinner").Spun - instance(a.d, "Spinner").Spun) / (b.tick - a.tick), js = await newestJs();
    check("reload", r.lines.some((l) => /components: reloaded/.test(l)) && instance(a.d, "Spinner").Spun >= before.Spun && Math.abs(rate - 120 / 60 * 4) < 0.01 && /\* 4\b/.test(js.latest),
      `${r.seconds.toFixed(2)} s; Spun ${before.Spun.toFixed(1)} -> ${instance(a.d, "Spinner").Spun.toFixed(1)}, then ${rate.toFixed(3)} a tick (8 expected)` + (r.lines.some((l) => /reloaded/.test(l)) ? "" : "\n" + r.lines.join("\n")));
  }

  // ---- the same class on the GPU, on both, and on the CPU again
  {
    const rateOf = async () => { const a = await dump(); await waitFor("ticks", `window.__runner.Module._sgw_stat(1) >= ${a.tick + 30}`); const b = await dump(); return (instance(b.d, "Spinner").Spun - instance(a.d, "Spinner").Spun) / (b.tick - a.tick); };
    const gpu = await edit("Code/Spinner.gs", spinner.replace(": CpuComponent", ": GpuComponent"));
    const gpuRate = await rateOf();
    const mixedSource = spinner.replace(": CpuComponent", ": MixedComponent").replace("[State] public float Spun;", "[Cpu] public float Spun;").replace("[State] public int Laps;", "[Cpu] public int Laps;")
      .replace("protected override void OnFixedUpdate()", "protected override void OnCpuFixedUpdate()");
    const mixed = await edit("Code/Spinner.gs", mixedSource);
    const mixedRate = await rateOf(), mixedJs = (await newestJs()).latest;
    const cpu = await edit("Code/Spinner.gs", spinner);
    const cpuRate = await rateOf();
    const ok = [gpu, mixed, cpu].every((r) => r.lines.some((l) => /components: reloaded/.test(l)));
    check("switch", ok && [gpuRate, mixedRate, cpuRate].every((r) => Math.abs(r - 2) < 0.01) && /function OnCpuFixedUpdate\(\)/.test(mixedJs),
      `Spun per tick as GpuComponent ${gpuRate.toFixed(3)}, MixedComponent ${mixedRate.toFixed(3)}, CpuComponent ${cpuRate.toFixed(3)} (2 expected); reloads ${gpu.seconds.toFixed(2)} / ${mixed.seconds.toFixed(2)} / ${cpu.seconds.toFixed(2)} s`
      + (ok ? "" : "\n" + [...gpu.lines, ...mixed.lines, ...cpu.lines].join("\n")));
  }

  // ---- what the CPU side can't have: the reload fails with the error at the file and line, the loaded version runs on
  {
    const rateOf = async () => { const a = await dump(); await waitFor("ticks", `window.__runner.Module._sgw_stat(1) >= ${a.tick + 20}`); const b = await dump(); return (instance(b.d, "Spinner").Spun - instance(a.d, "Spinner").Spun) / (b.tick - a.tick); };
    const bad = await edit("Code/Spinner.gs", spinner.replace("Laps = laps;", "Laps = laps;\n\t\tif ( laps > 100000 ) Scene.Load( 0 );").replace("Speed * Time.Delta;", "Speed * Time.Delta * 3f;"),
      /didn't build|reload failed|components: reloaded/);
    const err = bad.lines.find((l) => /reload failed, previous version keeps running:\s+Code\/Spinner\.gs:\d+: error: 'sgLoadScene' is not available to CPU code/.test(l));
    const broken = await rateOf();
    const good = await edit("Code/Spinner.gs", spinner);
    const fixed = await rateOf();
    check("errors", !!err && Math.abs(broken - 2) < 0.01 && Math.abs(fixed - 2) < 0.01 && good.lines.some((l) => /components: reloaded/.test(l)),
      err ? `${err.trim().split("\n").find((l) => /Spinner\.gs/.test(l))}; the previous version runs on (${broken.toFixed(3)} a tick), and the fixed file reloads (${fixed.toFixed(3)})` : "no error line:\n" + bad.lines.join("\n"));
  }

  // ---- a loop that never ends
  {
    const r = await edit("Code/Spinner.gs", spinner.replace("a -= 360f", "a -= 0f"), /the CPU components stopped|didn't build|reload failed/);
    const err = r.lines.find((l) => /the CPU components stopped/.test(l));
    await sleep(300);
    const alive = await page.evaluate(() => window.__runner.frame);
    await sleep(500);
    const later = await page.evaluate(() => window.__runner.frame);
    const good = await edit("Code/Spinner.gs", spinner);
    check("runaway", !!err && /Code\/Spinner\.gs:15: error: Spinner\.OnFixedUpdate: a loop went around more than/.test(err) && later > alive && good.lines.some((l) => /components: reloaded/.test(l)),
      err ? err.trim().split("\n").pop() + `; the page goes on (frame ${alive} -> ${later})` : "no error:\n" + r.lines.join("\n"));
  }

  // ---- speed: the scene with n Spinners (no meshes: only the components' own cost), the frame's CPU time
  {
    const scene = JSON.parse(await read("scene.json"));
    const measure = async (n) => {
      const s = { ...scene, entities: Array.from({ length: n }, (_, i) => ({ id: 100 + i, name: "s" + i, position: [i % 100, 0, Math.floor(i / 100)], components: [{ type: "Spinner", Speed: 30 + (i % 50) }] })) };
      await page.evaluate((t) => window.__runner.setScene(t), JSON.stringify(s));
      await waitFor("scene", `window.__runner.frame > 0`);
      const a = await dump();
      await waitFor("ticks", `window.__runner.Module._sgw_stat(1) >= ${a.tick + 60}`);
      // The runtime's loop over the instances, timed from the page: its calls of one tick come in a row (the frame
      // block says which tick), so the time from the first call's start to the last call's end is the loop's:
      // the C side's work per instance, the WebAssembly -> JavaScript calls and the JavaScript. Two clock reads a tick.
      return page.evaluate(async (n) => {
        const cpu = window.__cpu, call = cpu.call, M = window.__runner.Module;
        const spans = [];
        let tick = -1, seen = 0, t0 = 0, calls = 0;
        cpu.call = function (h, f, fr, r, c) {
          const now = M.HEAP32[(fr + 16) >> 2];
          if (now !== tick) { tick = now; seen = 0; t0 = performance.now(); }
          const v = call.call(cpu, h, f, fr, r, c);
          calls++;
          if (++seen === n) spans.push(performance.now() - t0);
          return v;
        };
        const first = M._sgw_stat(1);
        while (M._sgw_stat(1) < first + 240) await new Promise((r) => setTimeout(r, 10));
        cpu.call = call;
        const d = await window.__runner.dumpComponents();
        spans.sort((a, b) => a - b);
        return { n, ticks: spans.length, calls, best: spans[0], median: spans[spans.length >> 1], instances: d.filter((c) => c.type === "Spinner").length, moving: d.filter((c) => c.type === "Spinner" && c.Spun > 0).length };
      }, n);
    };
    const one = await measure(1), many = await measure(10000);
    // without the timer in the way: the same calls from JavaScript on records in the wasm heap
    const bench = await page.evaluate(() => {
      const cpu = window.__cpu, M = window.__runner.Module, h = cpu.latest.handle, fn = cpu.index(h, "sgcpu_Spinner_OnFixedUpdate");
      const size = cpu.latest.types.find((t) => t.name === "Spinner").size, n = 10000;
      const recs = M._malloc(n * size), frame = M._malloc(136);
      M.HEAPU8.fill(0, recs, recs + n * size); M.HEAPU8.fill(0, frame, frame + 136);
      const F = () => M.HEAPF32;
      for (let i = 0; i < n; i++) F()[(recs + i * size + 16) >> 2] = 30 + (i % 50);
      F()[(frame + 4) >> 2] = 1 / 60; F()[(frame + 60) >> 2] = 1;
      // the fastest of many short rounds: on a busy machine the others measure the machine
      const best = (rounds, body) => { let b = Infinity; for (let r = 0; r < rounds; r++) { const t = performance.now(); body(); b = Math.min(b, performance.now() - t); } return b; };
      const reset = () => { for (let i = 0; i < n; i++) { F()[(recs + i * size + 20) >> 2] = 0; } };
      const each = (count) => { for (let i = 0; i < count; i++) cpu.call(h, fn, frame, recs + i * size, 1); };
      for (let k = 0; k < 50; k++) each(n);
      const out = { one: 0, many: 0, batch: 0 };
      reset(); out.one = best(300, () => { for (let k = 0; k < 2000; k++) each(1); }) / 2000;
      reset(); out.many = best(200, () => each(n));
      reset(); out.batch = best(200, () => cpu.call(h, fn, frame, recs, n));
      M._free(recs); M._free(frame);
      return out;
    });
    check("speed", one.instances === 1 && many.instances === 10000 && many.moving === 10000 && many.ticks > 100,
      `the calls from JavaScript (fastest round): 1 Spinner ${(bench.one * 1e6).toFixed(0)} ns a tick, 10,000 one by one ${bench.many.toFixed(3)} ms, 10,000 in one call ${bench.batch.toFixed(3)} ms; `
      + `in the running game, the runtime's whole loop over 10,000 Spinners: ${many.best.toFixed(2)} ms a tick at best, ${many.median.toFixed(2)} ms the median of ${many.ticks} ticks`);
    fs.writeFileSync(path.join(OUT, "web-speed.json"), JSON.stringify({ one, many, bench }, null, 1));
  }
  const gpuErrors = await page.evaluate(() => window.__runner.errors.length);
  check("no WebGPU errors", gpuErrors === 0, `${gpuErrors}`);

  // ---- shipped: a page without the translator runs the game.js the export made
  {
    await page.close();
    page = await browser.newPage();
    page.on("console", (m) => { const t = `[${m.type()}] ${m.text()}`; consoleLines.push(t); if (verbose) console.log(t.slice(0, 1500)); });
    await page.evaluateOnNewDocument((u) => { window.__sgpuToolsModule = u; }, "/__runtime-tools.js");
    await page.goto(`${srv.url}/index.html?dev=1&test=1&stats=1&nohud=1&dt=0.0166667`);
    await waitFor("start", () => window.__runner && window.__runner.frame >= 60, 240000);
    const log = await logsSince(0), d = await dump();
    const s = instance(d.d, "Spinner"), c = instance(d.d, "Comet");
    const ran = await page.evaluate(() => ({ translator: typeof window.__cpu.load, js: window.__cpu.text(1).length }));
    check("shipped", !!shippedJs && ran.translator === "undefined" && ran.js === shippedJs.bytes && Math.abs(s.Spun - 2 * d.tick) < 0.01 && c.sgCpuMoved === 1,
      `${shippedJs ? path.relative(game, shippedJs.file) : "no game.js"} (${ran.js} bytes) runs without the translator: Spinner.Spun ${s.Spun} at tick ${d.tick}`
      + (log.some((l) => /didn't build/.test(l)) ? "\n" + log.filter((l) => /CPU|error/.test(l)).join("\n") : ""));
  }
} catch (e) {
  console.log(String(e.stack || e.message || e));
  console.log(consoleLines.filter((l) => /error|pageerror/i.test(l)).slice(-15).join("\n"));
  try { console.log((await logsSince(0)).slice(-25).join("\n")); } catch { }
  failures.push("run");
} finally {
  await browser.close();
  srv.close();
  if (!argv.includes("--keep")) { fs.rmSync(site, { recursive: true, force: true }); }
}
console.log(failures.length ? `\n${failures.length} failed: ${failures.join(", ")}` : "\nall passed");
process.exit(failures.length ? 1 : 0);
