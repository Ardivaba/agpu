// Checks any web export (tools/export.mjs --target web, tools/web/export.mjs) the way a visitor meets it, in headless
// Chrome:
//   node tools/web/site-test.mjs <export dir> | --url https://site  [--out <dir for pictures>] [--only desktop,phone,nogpu]
//                                [--play 4] [--timeout 180] [--max 240]
// --timeout: seconds a page may take to load; --max: the whole run (all three checks) in seconds. Past --max the run
// stops with "SGPU_SITE_TEST {ok:false, error:'gave up after N s while <step>'}" and exit 1; every call into the browser
// fails after 60 s. Nothing here waits on the browser or the network without a limit.
// desktop  1280x720: the page loads (seconds, bytes over the network until the first frames), the game runs --play
//          seconds while W A S D / arrows / Space are pressed and the mouse moves and clicks, the picture is not blank,
//          no console errors, no WebGPU errors, nothing 404
// phone    844x390 with a touch screen: loads, the canvas fills the screen, the page does not scroll, a tap on the
//          picture reaches the game as a mouse click, no console errors
// nogpu    a browser without WebGPU: the page says the game needs WebGPU
// Prints "SGPU_SITE_TEST {json}"; exit 1 when a check fails. Never opens a visible window.
import fs from "node:fs";
import path from "node:path";
import { launch, serve } from "./browser.mjs";

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const url = opt("--url");
const dir = url ? null : path.resolve(argv[0] || ".");
const out = path.resolve(opt("--out", dir ? path.join(dir, "..", path.basename(dir) + "-test") : "site-test"));
const only = opt("--only", "desktop,phone,nogpu").split(",");
const PLAY = +opt("--play", "4");
const TIMEOUT = +opt("--timeout", "180") * 1000;
fs.mkdirSync(out, { recursive: true });
const MAX = +opt("--max", "240") * 1000;
let stepNow = "starting the browser";
let browser = null;
const watchdog = setTimeout(async () => {
  console.log("SGPU_SITE_TEST " + JSON.stringify({ ok: false, target: url || dir, error: `gave up after ${MAX / 1000} s while ${stepNow}` }));
  console.error(`site-test: gave up after ${MAX / 1000} s while ${stepNow}`);
  try { if (browser) browser.process()?.kill("SIGKILL"); } catch { }
  process.exit(1);
}, MAX);
watchdog.unref();
const srv = url ? { url: url.replace(/\/(index\.html)?$/, ""), close() { } } : await serve(dir, { compress: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const report = { ok: true, target: url || dir, runs: {} };
const failures = [];
const check = (run, name, pass, detail = "") => { (report.runs[run].checks ||= {})[name] = pass ? "ok" : `FAILED ${detail}`; if (!pass) { report.ok = false; failures.push(`${run}: ${name} ${detail}`); } };
// console lines that are errors: the browser's own error level and the runtime's [error] / [sgpu error] lines
const isError = (type, text) => type === "error" || /\[sgpu error\]|^\[error\]/.test(text);

async function open(browser, name, { viewport, touch = false, noGpu = false }) {
  const page = await browser.newPage();
  const run = report.runs[name] = { console: [], errors: [], notFound: [] };
  await page.setViewport({ ...viewport, hasTouch: touch, isMobile: touch });
  if (noGpu) await page.evaluateOnNewDocument(() => { Object.defineProperty(Navigator.prototype, "gpu", { get: () => undefined, configurable: true }); });
  page.on("console", (m) => { const t = `[${m.type()}] ${m.text()}`; run.console.push(t); if (isError(m.type(), m.text())) run.errors.push(t.slice(0, 400)); });
  page.on("pageerror", (e) => run.errors.push(`[pageerror] ${String(e.message || e).slice(0, 400)}`));
  page.on("response", (r) => { if (r.status() >= 400) run.notFound.push(`${r.status()} ${r.url().replace(srv.url, "")}`); });
  const cdp = await page.createCDPSession();
  await cdp.send("Network.enable");
  let bytes = 0, requests = 0;
  const urls = new Map(), by = new Map();
  cdp.on("Network.requestWillBeSent", (e) => urls.set(e.requestId, e.request.url.replace(srv.url, "").replace(/\?.*$/, "")));
  cdp.on("Network.loadingFinished", (e) => { bytes += e.encodedDataLength; requests++; const u = urls.get(e.requestId) || "?"; by.set(u, (by.get(u) || 0) + e.encodedDataLength); });
  const t0 = Date.now();
  await page.goto(`${srv.url}/index.html?stats=1`, { waitUntil: "domcontentloaded", timeout: 60000 });
  // the biggest downloads, grouped by their first folder (game/, js/, sgpu-shaders/ ...) and by file
  const groups = () => { const g = {}; for (const [u, n] of by) { const k = u.split("/").filter(Boolean).slice(0, u.startsWith("/game/") ? 3 : 1).join("/"); g[k] = (g[k] || 0) + n; }
    return Object.fromEntries(Object.entries(g).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, n]) => [k, +(n / 1048576).toFixed(2)])); };
  return { page, run, t0, net: (detail) => ({ bytes, requests, MB: +(bytes / 1048576).toFixed(2), ...(detail ? { byFolder: groups() } : {}) }) };
}
const ready = async (page, t0) => {
  for (;;) {
    const s = await page.evaluate(() => ({ done: document.getElementById("loading").classList.contains("done"),
      error: document.getElementById("error").classList.contains("show") ? document.getElementById("error-title").textContent + ": " + document.getElementById("error-detail").textContent : "",
      status: document.getElementById("status").textContent, frame: window.__runner ? window.__runner.frame : -1, gameError: window.__runner && window.__runner.error }));
    if (s.error || s.gameError) return { error: s.error || s.gameError };
    if (s.done && s.frame >= 3) return { seconds: (Date.now() - t0) / 1000 };
    if (Date.now() - t0 > TIMEOUT) return { error: `not ready after ${TIMEOUT / 1000} s (${s.status}, frame ${s.frame})` };
    await sleep(100);
  }
};
const stats = (page) => page.evaluate(() => { const g = window.__runner;
  return { frame: g.frame, fps: +(g.fps || 0).toFixed(1), gpu: g.stats ? { render: +(g.stats.gpuRenderMs || 0).toFixed(2), tick: +(g.stats.gpuTickMs || 0).toFixed(2), quality: g.stats.quality } : null,
    webgpuErrors: g.errors.length, firstWebgpuError: g.errors[0] || null, stopped: !!g.stopped, error: g.error || null }; });
// how varied the screenshot is: a blank or one-colour picture has a spread near 0
async function picture(page, file) {
  await page.screenshot({ path: file });
  const data = "data:image/png;base64," + fs.readFileSync(file).toString("base64");
  return page.evaluate(async (u) => {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = u; });
    const c = new OffscreenCanvas(img.width, img.height), x = c.getContext("2d"); x.drawImage(img, 0, 0);
    const d = x.getImageData(0, 0, img.width, img.height).data;
    let n = 0, s = 0, s2 = 0; const colours = new Set();
    for (let i = 0; i < d.length; i += 4 * 7) { const l = 0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2]; s += l; s2 += l * l; n++; if (colours.size < 64) colours.add((d[i] >> 4) << 8 | (d[i + 1] >> 4) << 4 | d[i + 2] >> 4); }
    const mean = s / n;
    return { mean: +mean.toFixed(1), spread: +Math.sqrt(Math.max(0, s2 / n - mean * mean)).toFixed(1), colours: colours.size };
  }, data);
}
const finish = (name, run) => { fs.writeFileSync(path.join(out, `${name}-console.log`), run.console.join("\n")); delete run.console; };

browser = await launch({ width: 1280, height: 720, headless: true, protocolTimeout: 60000 });
try {
  if (only.includes("desktop")) {
    stepNow = "the desktop check";
    const { page, run, t0, net } = await open(browser, "desktop", { viewport: { width: 1280, height: 720, deviceScaleFactor: 1 } });
    const r = await ready(page, t0);
    Object.assign(run, { ready: r, firstLoad: net(true) });
    check("desktop", "loads", !r.error, r.error || "");
    if (!r.error) {
      run.loadProfile = await page.evaluate(() => window.__runner.loadProfile);
      await sleep(1000);
      run.start = await picture(page, path.join(out, "desktop-1.png"));
      await page.mouse.move(640, 360);
      await page.mouse.down(); await sleep(80); await page.mouse.up();
      const tPlay = Date.now(); let n = 0;
      while (Date.now() - tPlay < PLAY * 1000) {
        const k = ["KeyW", "KeyD", "KeyS", "KeyA", "ArrowUp", "ArrowRight"][n % 6];
        await page.keyboard.down(k); await page.mouse.move(640 + 120 * Math.sin(n), 360 + 60 * Math.cos(n), { steps: 4 }); await sleep(250); await page.keyboard.press("Space"); await sleep(150); await page.keyboard.up(k);
        n++;
      }
      run.play = await picture(page, path.join(out, "desktop-2.png"));
      run.end = { ...(await stats(page)), net: net() };
      check("desktop", "the game keeps running", !run.end.stopped && !run.end.error && run.end.frame > 30, run.end.error || `frame ${run.end.frame}`);
      check("desktop", "the picture is not blank", run.play.spread > 2 || run.play.colours > 3 || run.start.spread > 2, JSON.stringify(run.play));
      check("desktop", "no WebGPU errors", run.end.webgpuErrors === 0, `${run.end.webgpuErrors}: ${run.end.firstWebgpuError}`);
    }
    check("desktop", "no console errors", run.errors.length === 0, run.errors.slice(0, 5).join(" | "));
    check("desktop", "nothing missing on the server", run.notFound.length === 0, run.notFound.slice(0, 5).join(", "));
    finish("desktop", run);
    await page.close();
  }
  if (only.includes("phone")) {
    stepNow = "the phone check";
    const { page, run, t0, net } = await open(browser, "phone", { viewport: { width: 844, height: 390, deviceScaleFactor: 2 }, touch: true });
    const r = await ready(page, t0);
    Object.assign(run, { ready: r, firstLoad: net() });
    check("phone", "loads", !r.error, r.error || "");
    if (!r.error) {
      await sleep(1000);
      run.layout = await page.evaluate(() => { const r = document.getElementById("canvas").getBoundingClientRect();
        return { canvas: [Math.round(r.width), Math.round(r.height)], view: [innerWidth, innerHeight], scroll: document.documentElement.scrollWidth > innerWidth || document.documentElement.scrollHeight > innerHeight }; });
      check("phone", "the canvas fills the screen and the page does not scroll", !run.layout.scroll && run.layout.canvas[0] >= run.layout.view[0] - 1 && run.layout.canvas[1] >= Math.min(run.layout.view[1], run.layout.view[0] / 3) - 1, JSON.stringify(run.layout));
      // a tap is the game's mouse: count the buttons the runtime receives
      await page.evaluate(() => { const M = window.__runner.Module; const f = M._sgw_mouse_button; window.__taps = 0; M._sgw_mouse_button = (...a) => { if (a[1]) window.__taps++; return f(...a); }; });
      await page.touchscreen.tap(422, 195);
      await sleep(600);
      run.taps = await page.evaluate(() => window.__taps);
      check("phone", "a tap reaches the game as a click", run.taps >= 1, `taps ${run.taps}`);
      run.picture = await picture(page, path.join(out, "phone.png"));
      run.end = await stats(page);
      check("phone", "no WebGPU errors", run.end.webgpuErrors === 0, `${run.end.webgpuErrors}: ${run.end.firstWebgpuError}`);
    }
    check("phone", "no console errors", run.errors.length === 0, run.errors.slice(0, 5).join(" | "));
    finish("phone", run);
    await page.close();
  }
  if (only.includes("nogpu")) {
    stepNow = "the no-WebGPU check";
    const { page, run } = await open(browser, "nogpu", { viewport: { width: 390, height: 844, deviceScaleFactor: 2 }, touch: true, noGpu: true });
    await sleep(1500);
    run.message = await page.evaluate(() => ({ shown: document.getElementById("error").classList.contains("show"), title: document.getElementById("error-title").textContent, text: document.getElementById("error-text").textContent.slice(0, 200) }));
    await page.screenshot({ path: path.join(out, "nogpu.png") });
    check("nogpu", "the page says the game needs WebGPU", run.message.shown && /WebGPU/.test(run.message.title), JSON.stringify(run.message));
    finish("nogpu", run);
    await page.close();
  }
} catch (e) {
  report.ok = false; failures.push(String(e && e.stack || e));
} finally {
  await browser.close();
  srv.close();
}
report.failures = failures;
report.pictures = out;
console.log("SGPU_SITE_TEST " + JSON.stringify(report));
process.exit(report.ok ? 0 : 1);
