// Runs a web export in headless Chromium (WebGPU) and saves a screenshot:
//   node tools/web/run.mjs <export dir> | --url https://site [--frames 120] [--shot out.png] [--size 960x540] [--keys "39@10-80,32@40"]
//                                              [--timeout 120] [--headed] [--dt 0.016666] [--input "F:KEY:DOWN;..."]
//                                              [--dev] [--tools-module tools.js] [--mount /url=dir]
// Prints the page's console, then "SGPU_WEB_RESULT {json}" (frames, fps, errors, WebGPU errors). Exit 1 on errors.
import fs from "node:fs";
import path from "node:path";
import { launch, serve } from "./browser.mjs";

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const dir = path.resolve(argv[0] || ".");
const frames = +opt("--frames", "120");
const shot = opt("--shot");
const [w, h] = opt("--size", "960x540").split("x").map(Number);
const timeout = +opt("--timeout", "180") * 1000;
const keys = (opt("--keys", "") || "").split(",").filter(Boolean).map(s => {
  const [code, when] = s.split("@");
  const [a, b] = when.split("-").map(Number);
  return { code: +code, a, b: b || a + 1, down: false };
});

// --url: a deployed page instead of a local export (e.g. the Firebase Hosting URL)
// --dev: development mode (index.html?dev: compilers in the page, export.mjs --tools). --tools-module file.js: an ES
// module whose default export is async () => tools (the playground's gsc and cpu), --mount /url=dir: its files.
const toolsModule = opt("--tools-module");
const mounts = [];
for (let i = 0; i < argv.length; i++) if (argv[i] === "--mount") { const [u, d] = argv[i + 1].split("="); mounts.push([u.replace(/\/$/, ""), path.resolve(d)]); }
const srv = opt("--url") ? { url: opt("--url").replace(/\/(index\.html)?$/, ""), close() { } }
  : await serve(dir, { mounts, extra: toolsModule ? { "/__tools.js": path.resolve(toolsModule) } : {} });
const browser = await launch({ width: w, height: h, headless: !argv.includes("--headed") });
const page = await browser.newPage();
const logs = [];
page.on("console", m => { const t = `[${m.type()}] ${m.text()}`; logs.push(t); console.log(t); });
page.on("pageerror", e => { const t = `[pageerror] ${e.stack || e.message}`; logs.push(t); console.log(t); });
const t0 = Date.now();
const query = new URLSearchParams({ test: "1", stats: "1", nohud: "1" });
if (opt("--dt")) query.set("dt", opt("--dt"));
if (argv.includes("--dev") || toolsModule) query.set("dev", "1");
if (toolsModule) await page.evaluateOnNewDocument(() => { window.__sgpuToolsModule = "/__tools.js"; });
if (opt("--input")) query.set("input", opt("--input"));
if (opt("--dt")) query.set("frames", String(frames));   // lockstep runs stop exactly at --frames
await page.goto(`${srv.url}/index.html?${query}${opt("--query", "")}`);
let result = { ok: false };
try {
  for (;;) {
    const s = await page.evaluate(() => ({ status: document.getElementById("status")?.textContent, error: document.getElementById("error")?.textContent,
      frame: window.__runner ? window.__runner.frame : -1, gameError: window.__runner && window.__runner.error }));
    if (s.error) { result.error = s.error; break; }
    if (s.gameError) { result.error = s.gameError; break; }
    if (s.frame >= 0) {
      for (const k of keys) {
        if (!k.down && s.frame >= k.a && s.frame < k.b) { k.down = true; await page.evaluate((c) => window.__runner.Module._sgw_key(c, 1), k.code); }
        if (k.down && s.frame >= k.b) { k.down = false; await page.evaluate((c) => window.__runner.Module._sgw_key(c, 0), k.code); }
      }
      if (s.frame >= frames) { result.ok = true; await new Promise(r => setTimeout(r, 100)); break; }
    }
    if (Date.now() - t0 > timeout) { result.error = `timed out (status: ${s.status}, frame ${s.frame})`; break; }
    await new Promise(r => setTimeout(r, 30));
  }
  const info = await page.evaluate(() => {
    const g = window.__runner;
    if (g && g.Module._sgw_profile_report && new URLSearchParams(location.search).has("profile")) { g.Module._sgw_profile_report(); console.log((g.Module.sgpuProfileLines || []).join("\n")); }
    const ma = window.miniaudio; const audio = ma && ma.devices ? ma.devices.filter(Boolean).map(d => d.webaudio ? d.webaudio.state : "?") : [];
    return g ? { frame: g.frame, fps: g.fps, frameMs: g.frameMs, stats: g.stats, audio, webgpuErrors: g.errors.slice(0, 20), webgpuErrorCount: g.errors.length, translated: g.translated, name: g.name } : null;
  });
  Object.assign(result, info || {}, { seconds: (Date.now() - t0) / 1000 });
  if (opt("--dump")) {
    const text = await page.evaluate(async () => { const M = window.__runner.Module; await M.ccall("sgw_dump_components", "number", ["string"], ["/tmp/dump.txt"], { async: true }); try { return M.FS.readFile("/tmp/dump.txt", { encoding: "utf8" }); } catch (e) { return "dump failed: " + e; } });
    fs.writeFileSync(opt("--dump"), text);
  }
  if (shot) {
    fs.mkdirSync(path.dirname(path.resolve(shot)), { recursive: true });
    await page.screenshot({ path: shot });
    result.shot = path.resolve(shot);
    const ref = opt("--compare");
    if (ref) {
      // mean / max channel difference against a reference PNG (e.g. the native player's --screenshot)
      const toUrl = (f) => "data:image/png;base64," + fs.readFileSync(f).toString("base64");
      result.compare = await page.evaluate(async (a, b) => {
        const load = (u) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = u; });
        const [ia, ib] = await Promise.all([load(a), load(b)]);
        const w = Math.min(ia.width, ib.width), h = Math.min(ia.height, ib.height);
        const px = (img) => { const c = new OffscreenCanvas(w, h); const x = c.getContext("2d"); x.drawImage(img, 0, 0); return x.getImageData(0, 0, w, h).data; };
        const da = px(ia), db = px(ib);
        let sum = 0, max = 0, bad = 0;
        for (let i = 0; i < da.length; i += 4) {
          let d = 0;
          for (let k = 0; k < 3; k++) d = Math.max(d, Math.abs(da[i + k] - db[i + k]));
          sum += d; if (d > max) max = d; if (d > 8) bad++;
        }
        return { width: w, height: h, mean: sum / (w * h), max, pixelsOver8: bad };
      }, toUrl(path.resolve(shot)), toUrl(path.resolve(ref)));
    }
  }
} catch (e) {
  result.error = String(e.message || e);
} finally {
  await browser.close();
  srv.close();
}
if (result.webgpuErrorCount) result.ok = false;
console.log("SGPU_WEB_RESULT " + JSON.stringify(result));
process.exit(result.ok ? 0 : 1);
