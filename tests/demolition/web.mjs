#!/usr/bin/env node
// examples/demolition in headless Chrome (WebGPU), the engine's own web page with the compilers (no playground page):
// what a detonation costs with the blast logic on the GPU, on the CPU and as the Mixed build, per level and blast detail.
//
//   node tests/demolition/web.mjs [--levels chimney,chimney-big] [--details 2,4,8] [--modes gpu,cpu,mixed] [--runtime <web build dir>]
//
// Per run (real time, not lockstep): the level stands for 4 s, the detail is set (J / K / L), Space detonates. Then
//   blast     from the detonation until the armed charges have finished sounding (the game's own tick counter):
//             frames per second, GPU ms per frame (the engine's timestamps), ms inside the CPU components per frame
//   collapse  the 6 s after that: the same numbers while only physics is working
// and the level must have stood before and come down after. Output: tests/demolition/out/web.json and a table.
// Never opens a window. Port 8108.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const NATIVE = path.resolve(HERE, "..", "..");
const EXAMPLE = path.join(NATIVE, "examples", "demolition");
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const levels = opt("--levels", "chimney,chimney-big").split(","), details = opt("--details", "2,4,8").split(",").map(Number), modes = opt("--modes", "gpu,cpu,mixed").split(",");
const { launch, serve } = await import(pathToFileURL(path.join(NATIVE, "tools", "web", "browser.mjs")).href);
const { variants } = await import(pathToFileURL(path.join(EXAMPLE, "tools", "make-variants.mjs")).href);
const sources = variants(fs.readFileSync(path.join(EXAMPLE, "Code", "BlastSensor.gs"), "utf8").replace(/: (Cpu|Gpu)Component/, ": GpuComponent"));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "sgpu-demolition-web-"));
// the page's tools: the GPU# compiler and the CPU side's JavaScript backend of the playground; the time inside the
// CPU components is measured around the runtime's calls into the generated JavaScript, as the playground does
const toolsFile = path.join(scratch, "tools.js");
fs.writeFileSync(toolsFile, `import { loadCompiler } from "/pg/gsc/gsc.js"; import { createCpuTools } from "/pg/cpu/tools.js";
export default async () => { const cpu = createCpuTools(); window.__cpuMs = 0;
  return { gsc: (await loadCompiler()).compileJson, cpu: new Proxy(cpu, { get: (t, k) => (k === "call" ? (...a) => { const t0 = performance.now(); try { return t.call(...a); } finally { window.__cpuMs += performance.now() - t0; } } : typeof t[k] === "function" ? t[k].bind(t) : t[k]), set: (t, k, v) => { t[k] = v; return true; } }) }; };`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DETAIL_KEY = { 2: 74, 4: 75, 8: 76 };
const rows = [], failures = [];

for (const level of levels) for (const mode of modes) {
  // an export of the project with this build of the sensor, starting in this level
  const game = path.join(scratch, `${level}-${mode}`, "demolition"), out = path.join(scratch, `${level}-${mode}`, "web");
  fs.cpSync(EXAMPLE, game, { recursive: true, filter: (p) => !/[\\/](out|\.sgpu|tools|variants)$/.test(p) });
  fs.writeFileSync(path.join(game, "Code", "BlastSensor.gs"), sources[mode]);
  const project = JSON.parse(fs.readFileSync(path.join(game, "project.json"), "utf8"));
  project.sgpu.scene = level;
  fs.writeFileSync(path.join(game, "project.json"), JSON.stringify(project, null, 2));
  const ex = spawnSync(process.execPath, [path.join(NATIVE, "tools", "web", "export.mjs"), "--game", game, "--out", out, "--compile", "--fresh", "--tools", ...(opt("--runtime") ? ["--runtime", path.resolve(opt("--runtime"))] : [])], { encoding: "utf8" });
  if (ex.status !== 0) { failures.push(`${level} ${mode}: the export failed\n${ex.stdout}${ex.stderr}`); continue; }
  const srv = await serve(out, { port: 8108, mounts: [["/pg", path.join(NATIVE, "web", "playground")]], extra: { "/__tools.js": toolsFile } });
  for (const detail of mode === "mixed" ? details.filter((d) => d === 4 || details.length === 1) : details) {
    const browser = await launch({ width: 1280, height: 720, headless: true });
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e.message).slice(0, 200)));
    page.on("console", (m) => { if (m.type() === "error" || /device lost/i.test(m.text())) errors.push(m.text().slice(0, 200)); });
    await page.evaluateOnNewDocument(() => { window.__sgpuToolsModule = "/__tools.js"; });
    try {
      await page.goto(`${srv.url}/index.html?test=1&stats=1&nohud=1&dev=1`);
      await page.waitForFunction(() => window.__runner && window.__runner.frame > 30, { timeout: 240000, polling: 200 });
      const read = () => page.evaluate(() => { const g = window.__runner, M = g.Module; return { t: performance.now(), frame: g.frame, tick: M._sgw_stat(1), gpu: M._sgw_stat(29), cpu: window.__cpuMs || 0 }; });
      const dump = async () => JSON.parse(await page.evaluate(async () => { const M = window.__runner.Module; await M.ccall("sgw_dump_components", "number", ["string"], ["/tmp/dump.txt"], { async: true }); return M.FS.readFile("/tmp/dump.txt", { encoding: "utf8" }); }));
      const key = async (code, ms) => { await page.evaluate((c) => window.__runner.Module._sgw_key(c, 1), code); await sleep(ms); await page.evaluate((c) => window.__runner.Module._sgw_key(c, 0), code); };
      await sleep(4000);
      await key(DETAIL_KEY[detail], 400);
      await sleep(600);
      const before = (await dump()).find((c) => c.type === "Demolition");
      const far = Math.max(...(await dump()).filter((c) => c.type === "BlastBody").map((c) => c.Moved));
      if (before.Detail !== detail || before.Fired || far > 0.15) throw new Error(`before the detonation: detail ${before.Detail} (wanted ${detail}), fired ${before.Fired}, furthest piece ${far.toFixed(2)} m`);
      // the same window for every side: from the key going down until the game has ticked through the blast
      const span = async (ticks, seconds) => {
        const a = await read(); let b = a; const gpu = [];
        for (;;) { await sleep(50); b = await read(); if (b.gpu > 0) gpu.push(b.gpu); if (ticks ? b.tick - a.tick >= ticks : b.t - a.t >= seconds * 1000) break; if (b.t - a.t > 120000) break; }
        const frames = b.frame - a.frame, s = (b.t - a.t) / 1000;
        return { seconds: +s.toFixed(2), frames, ticks: b.tick - a.tick, fps: +(frames / s).toFixed(1), frameMs: +(s * 1000 / Math.max(1, frames)).toFixed(1), gpuMs: gpu.length ? +(gpu.reduce((x, y) => x + y, 0) / gpu.length).toFixed(1) : null,
          cpuMs: +((b.cpu - a.cpu) / Math.max(1, frames)).toFixed(2) };
      };
      const idle = await span(0, 2);
      await page.evaluate(() => window.__runner.Module._sgw_key(32, 1));
      const blast = await span(before.BlastTicks + 4, 0);
      await page.evaluate(() => window.__runner.Module._sgw_key(32, 0));
      const collapse = await span(0, 6);
      const after = (await dump()).find((c) => c.type === "Demolition");
      if (!after.Fired || after.Down < after.Pieces * 0.2) throw new Error(`after the detonation: fired ${after.Fired}, down ${after.Down} of ${after.Pieces}`);
      if (errors.length) throw new Error("the page reported: " + errors.slice(0, 3).join(" | "));
      const sensors = (await dump()).filter((c) => c.type === "BlastSensor").length;
      rows.push({ level, mode, detail, pieces: after.Pieces, sensors, charges: before.Charges, blastTicks: before.BlastTicks, idle, blast, collapse, down: after.Down, broken: after.BrokenPieces });
      const r = rows[rows.length - 1];
      console.log(`${level.padEnd(12)} ${mode.padEnd(5)} detail ${detail}  ${String(r.pieces).padStart(4)} pieces | standing ${String(idle.fps).padStart(5)} fps | BLAST ${String(blast.fps).padStart(5)} fps, ${String(blast.frameMs).padStart(6)} ms/frame, GPU ${String(blast.gpuMs).padStart(5)} ms, CPU components ${String(blast.cpuMs).padStart(7)} ms/frame (${blast.seconds} s for ${blast.ticks} ticks) | collapse ${String(collapse.fps).padStart(5)} fps, GPU ${collapse.gpuMs} ms | down ${r.down}, broken ${r.broken}`);
    } catch (e) {
      failures.push(`${level} ${mode} detail ${detail}: ${e.message}`);
      console.log(`${level} ${mode} detail ${detail}: FAILED: ${e.message}`);
    }
    await browser.close();
  }
  await srv.close();
}
fs.mkdirSync(path.join(HERE, "out"), { recursive: true });
fs.writeFileSync(path.join(HERE, "out", "web.json"), JSON.stringify({ when: new Date().toISOString(), rows, failures }, null, 1));
fs.rmSync(scratch, { recursive: true, force: true });
console.log(failures.length ? `\n${failures.length} failed:\n${failures.join("\n")}` : `\nall ${rows.length} runs stood, detonated and came down`);
process.exit(failures.length ? 1 : 0);
