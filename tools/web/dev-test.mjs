// Hot reload in the page (the web playground's development mode), in headless Chrome:
//   node tools/web/dev-test.mjs <export dir (export.mjs --tools)> --file Code/Spinner.glsl
//        --edit "FROM=>TO" --break "FROM=>TO" [--type Spinner --field Spun] [--tools-module URL-or-file.js] [--shot out.png]
// 1. starts the page with ?dev (compilers in the page), waits for frames, dumps the components
// 2. writes --file with --edit applied through game.fs.write: expects the "components: reloaded" log line, the state
//    kept (--field of --type goes on from where it was, not from 0) and the new behaviour (it now changes at another rate)
// 3. writes --file with --break applied (a syntax error): expects the "reload failed, previous version keeps running"
//    log line with the error, and the field still changing
// --tools-module: an ES module whose default export is async (page) => tools ({ gsc, cpu }), loaded in the page before
// the game (the playground's real compilers); without it only glslang is there (.glsl components).
// Prints "SGPU_DEV_TEST {json}" (timings: load, the reload round trip); exit 1 when an expectation fails.
import fs from "node:fs";
import path from "node:path";
import { launch, serve } from "./browser.mjs";

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const dir = path.resolve(argv[0] || ".");
const file = opt("--file", "Code/Spinner.glsl"), type = opt("--type", "Spinner"), field = opt("--field", "Spun");
const edit = opt("--edit", "").split("=>"), brk = opt("--break", "").split("=>");
const toolsModule = opt("--tools-module");
const extra = {};
let toolsUrl = "";
if (toolsModule) {
  if (/^https?:/.test(toolsModule)) toolsUrl = toolsModule;
  else { extra["/__tools.js"] = path.resolve(toolsModule); toolsUrl = "/__tools.js"; }
}
// --mount /url=dir: more folders on the test server (a tools module's own files)
const mounts = [];
for (let i = 0; i < argv.length; i++) if (argv[i] === "--mount") { const [u, d] = argv[i + 1].split("="); mounts.push([u.replace(/\/$/, ""), path.resolve(d)]); }
const srv = await serve(dir, { port: +opt("--port", "8101"), extra, mounts });
const browser = await launch({ width: 960, height: 540 });
const page = await browser.newPage();
const logs = [];
page.on("console", m => { const t = `[${m.type()}] ${m.text()}`; logs.push(t); if (argv.includes("-v") || /error|warn/.test(m.type())) console.log(t.slice(0, 2000)); });
page.on("pageerror", e => console.log(`[pageerror] ${e.stack || e.message}`));
const result = { ok: false, steps: [] };
const fail = (m) => { throw new Error(m); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
try {
  if (toolsUrl) await page.evaluateOnNewDocument((u) => { window.__sgpuToolsModule = u; }, toolsUrl);
  const t0 = Date.now();
  await page.goto(`${srv.url}/index.html?dev=1&test=1&stats=1&nohud=1${opt("--query", "")}`);
  const waitFor = async (what, fn, ms = 180000) => {
    const t = Date.now();
    for (;;) {
      const v = await page.evaluate(fn);
      if (v) return v;
      const err = await page.evaluate(() => document.getElementById("error")?.textContent || (window.__runner && window.__runner.error) || "");
      if (err) fail(`${what}: the page stopped: ${err}`);
      if (Date.now() - t > ms) fail(`${what}: timed out`);
      await sleep(25);
    }
  };
  await waitFor("start", () => window.__runner && window.__runner.frame >= 30);
  result.loadSeconds = (Date.now() - t0) / 1000;
  result.loadProfile = await page.evaluate(() => window.__runner.loadProfile);
  const value = async () => {
    // (the dump runs between two frames and its promise resolves before the next one: the tick read is the dump's)
    const { d, tick } = await page.evaluate(async () => { const d = await window.__runner.dumpComponents(); return { d, tick: window.__runner.Module._sgw_stat(1) }; });
    const c = d.find(c => c.type === type) || fail(`no ${type} instance in the dump`);
    return { v: c[field], tick, all: c };
  };
  const rate = async () => { const a = await value(); await waitFor("ticks", `window.__runner.Module._sgw_stat(1) >= ${a.tick + 20}`); const b = await value(); return { rate: (b.v - a.v) / (b.tick - a.tick), last: b }; };
  const logCount = () => page.evaluate(() => (window.__sgpuLog || []).length);
  const logsSince = (n) => page.evaluate((n) => (window.__sgpuLog || []).slice(n).map(l => l[1]), n);
  const source = await page.evaluate((f) => window.__runner.fs.read(f), file);
  if (source === null) fail(`${file} is not in the bundle`);
  const before = await rate();
  result.steps.push({ step: "running", rate: before.rate, value: before.last.v });
  if (!(Math.abs(before.rate) > 0)) fail(`${type}.${field} doesn't change: nothing to test`);

  // ---- an edit
  if (!source.includes(edit[0])) fail(`--edit: "${edit[0]}" is not in ${file}`);
  let n = await logCount();
  const t1 = Date.now();
  await page.evaluate((f, text) => window.__runner.fs.write(f, text), file, source.replace(edit[0], edit[1]));
  await waitFor("reload", `(window.__sgpuLog || []).slice(${n}).some(l => /components: reloaded|reload failed/.test(l[1]))`, 120000);
  let lines = await logsSince(n);
  result.reloadSeconds = (Date.now() - t1) / 1000;
  if (!lines.some(l => /components: reloaded/.test(l))) fail("the edit didn't reload:\n" + lines.join("\n"));
  const mid = await value();
  if (!(Math.abs(mid.v) >= Math.abs(before.last.v) * 0.5)) fail(`state was not kept: ${field} ${before.last.v} -> ${mid.v}`);
  const after = await rate();
  result.steps.push({ step: "edited", log: lines.filter(l => /reload/.test(l)), rate: after.rate, value: after.last.v, seconds: result.reloadSeconds });
  if (Math.abs(after.rate - before.rate) < Math.abs(before.rate) * 0.2) fail(`the behaviour didn't change: rate ${before.rate} -> ${after.rate}`);

  // ---- a syntax error
  if (brk[0]) {
    if (!source.includes(brk[0])) fail(`--break: "${brk[0]}" is not in ${file}`);
    n = await logCount();
    await page.evaluate((f, text) => window.__runner.fs.write(f, text), file, source.replace(edit[0], edit[1]).replace(brk[0], brk[1]));
    await waitFor("error", `(window.__sgpuLog || []).slice(${n}).some(l => /components: reloaded|reload failed/.test(l[1]))`, 120000);
    lines = await logsSince(n);
    const err = lines.find(l => /reload failed, previous version keeps running/.test(l));
    if (!err) fail("the broken file didn't report an error:\n" + lines.join("\n"));
    await sleep(1500);
    const again = (await logsSince(n)).filter(l => /reload failed/.test(l)).length;
    if (again !== 1) fail(`the broken file was compiled ${again} times (once is right: nothing changed after it)`);
    const still = await rate();
    result.steps.push({ step: "broken", log: err, rate: still.rate, value: still.last.v });
    if (Math.abs(still.rate - after.rate) > Math.abs(after.rate) * 0.05) fail(`the previous version is not running: rate ${after.rate} -> ${still.rate}`);
    // and back to a good file
    n = await logCount();
    const t2 = Date.now();
    await page.evaluate((f, text) => window.__runner.fs.write(f, text), file, source);
    await waitFor("fix", `(window.__sgpuLog || []).slice(${n}).some(l => /components: reloaded|reload failed/.test(l[1]))`, 120000);
    lines = await logsSince(n);
    if (!lines.some(l => /components: reloaded/.test(l))) fail("the fixed file didn't reload:\n" + lines.join("\n"));
    const fixed = await rate();
    result.steps.push({ step: "fixed", rate: fixed.rate, seconds: (Date.now() - t2) / 1000 });
    if (Math.abs(fixed.rate - before.rate) > Math.abs(before.rate) * 0.05) fail(`the original behaviour is not back: rate ${before.rate} -> ${fixed.rate}`);
  }
  if (opt("--shot")) await page.screenshot({ path: opt("--shot") });
  result.glslang = await page.evaluate(() => window.__runner.glslang ? window.__runner.glslang.stats : null);
  result.webgpuErrors = await page.evaluate(() => window.__runner.errors.length);
  result.ok = true;
} catch (e) {
  result.error = String(e.message || e);
} finally {
  await browser.close();
  srv.close();
}
console.log("SGPU_DEV_TEST " + JSON.stringify(result, null, 1));
process.exit(result.ok ? 0 : 1);
