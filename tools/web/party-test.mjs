// Checks a web build of the party game (tools/web/party-web.mjs) the way a visitor meets it, in headless Chrome:
//   node tools/web/party-test.mjs <export dir> | --url https://site  [--out <dir for pictures>] [--only desktop,phone,portrait,nogpu]
//                                 [--play 20] [--throttle <Mbit/s>]
// desktop   1280x720, mouse and keyboard: the page loads (how long, how many bytes until the first screen), the menu
//           renders, key 1 starts the match, W A S D / Space are held for --play seconds, the later packs arrive
//           (js/stream.js), no console errors, no WebGPU errors, no 404
// phone     844x390 with a touch screen: the menu, a tap on its first button, the on-screen stick and buttons press keys
// portrait  390x844: the picture keeps its shape (sgpu.web.minAspect) and the page says to turn the phone
// nogpu     a browser without WebGPU: the page says so
// Prints "SGPU_PARTY_TEST {json}"; exit 1 when a check fails.
import fs from "node:fs";
import path from "node:path";
import { launch, serve } from "./browser.mjs";

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const url = opt("--url");
const dir = url ? null : path.resolve(argv[0] || ".");
const out = path.resolve(opt("--out", "party-test"));
const only = (opt("--only", "desktop,phone,portrait,nogpu")).split(",");
const PLAY = +opt("--play", "20");
fs.mkdirSync(out, { recursive: true });
const srv = url ? { url: url.replace(/\/(index\.html)?$/, ""), close() { } } : await serve(dir);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const report = { ok: true, target: url || "local", runs: {} };
const failures = [];
const check = (run, name, pass, detail = "") => { (report.runs[run].checks ||= {})[name] = pass ? "ok" : `FAILED ${detail}`; if (!pass) { report.ok = false; failures.push(`${run}: ${name} ${detail}`); } };

async function open(browser, name, { viewport, touch = false, noGpu = false, query = "?stats=1" }) {
  const page = await browser.newPage();
  const run = report.runs[name] = { console: [], errors: [], notFound: [] };
  await page.setViewport({ ...viewport, hasTouch: touch, isMobile: touch });
  if (noGpu) await page.evaluateOnNewDocument(() => { Object.defineProperty(Navigator.prototype, "gpu", { get: () => undefined, configurable: true }); });
  page.on("console", (m) => { const t = `[${m.type()}] ${m.text()}`; run.console.push(t); if (m.type() === "error" || /\[sgpu error\]|^\[error\]/.test(m.text())) run.errors.push(t.slice(0, 400)); });
  page.on("pageerror", (e) => run.errors.push(`[pageerror] ${String(e.message || e).slice(0, 400)}`));
  page.on("response", (r) => { if (r.status() >= 400) run.notFound.push(`${r.status()} ${r.url().replace(srv.url, "")}`); });
  const cdp = await page.createCDPSession();
  await cdp.send("Network.enable");
  if (opt("--throttle")) { const bps = +opt("--throttle") * 125000; await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 40, downloadThroughput: bps, uploadThroughput: bps / 4 }); }
  let bytes = 0, requests = 0;
  cdp.on("Network.loadingFinished", (e) => { bytes += e.encodedDataLength; requests++; });
  const t0 = Date.now();
  await page.goto(`${srv.url}/index.html${query}`, { waitUntil: "domcontentloaded" });
  return { page, run, t0, net: () => ({ bytes, requests }) };
}
const ready = async (page, t0, timeout = 240000) => {
  for (;;) {
    const s = await page.evaluate(() => ({ done: document.getElementById("loading").classList.contains("done"), error: document.getElementById("error").classList.contains("show") ? document.getElementById("error-title").textContent + ": " + document.getElementById("error-detail").textContent : "",
      status: document.getElementById("status").textContent, frame: window.__runner ? window.__runner.frame : -1 }));
    if (s.error) return { error: s.error };
    if (s.done && s.frame >= 3) return { seconds: (Date.now() - t0) / 1000 };
    if (Date.now() - t0 > timeout) return { error: `not ready after ${timeout / 1000} s (${s.status}, frame ${s.frame})` };
    await sleep(100);
  }
};
const party = (page) => page.evaluate(async () => {
  try { const j = await window.__runner.component("Party"); const list = Array.isArray(j) ? j : j && (j.instances || j.components || j.Party); const p = list && list[0]; return p ? { Phase: p.Phase, Floor: p.Floor, Players: p.Players, Standing: p.Standing } : { raw: JSON.stringify(j).slice(0, 200) }; }
  catch (e) { return { error: String(e && e.message || e) }; }
});
const stats = (page) => page.evaluate(() => { const g = window.__runner, s = window.__sgpu && window.__sgpu.stream && window.__sgpu.stream.state;
  return { frame: g.frame, fps: +g.fps.toFixed(1), frameMs: +(g.frameMs || 0).toFixed(1), gpu: g.stats ? { render: +g.stats.gpuRenderMs.toFixed(1), tick: +g.stats.gpuTickMs.toFixed(1), quality: g.stats.quality } : null, webgpuErrors: g.errors.length, firstWebgpuError: g.errors[0] || null, stopped: g.stopped, error: g.error || null,
    stream: s ? { packs: s.packs, done: s.done, loadedMB: +(s.loaded / 1048576).toFixed(1), totalMB: +(s.bytes / 1048576).toFixed(1), level: s.level, finished: s.finished, errors: s.errors.slice(0, 3) } : null }; });

const browser = await launch({ width: 1280, height: 720, headless: true });
try {
  if (only.includes("desktop")) {
    const { page, run, t0, net } = await open(browser, "desktop", { viewport: { width: 1280, height: 720, deviceScaleFactor: 1 } });
    const r = await ready(page, t0);
    Object.assign(run, { ready: r, firstLoad: { ...net(), MB: +(net().bytes / 1048576).toFixed(2) } });
    check("desktop", "loads", !r.error, r.error || "");
    if (!r.error) {
      run.loadProfile = await page.evaluate(() => window.__runner.loadProfile);
      await sleep(2500);
      await page.screenshot({ path: path.join(out, "desktop-1-menu.png") });
      run.title = await party(page);
      await page.mouse.move(640, 360);
      await page.keyboard.press("Digit1");
      await sleep(1500);
      run.afterGo = await party(page);
      check("desktop", "key 1 starts the match (Party.Phase leaves 0)", run.afterGo && run.afterGo.Phase > 0, JSON.stringify(run.afterGo));
      await page.screenshot({ path: path.join(out, "desktop-2-lobby.png") });
      const tPlay = Date.now(); let n = 0;
      run.samples = [];
      while (Date.now() - tPlay < PLAY * 1000) {
        const k = ["KeyW", "KeyD", "KeyS", "KeyA"][n % 4];
        await page.keyboard.down(k); await sleep(700); await page.keyboard.press("Space"); await sleep(500); await page.keyboard.up(k);
        if (n % 4 === 3) run.samples.push({ t: +((Date.now() - tPlay) / 1000).toFixed(0), ...(await stats(page)), party: await party(page) });
        n++;
      }
      await page.screenshot({ path: path.join(out, "desktop-3-play.png") });
      run.end = { ...(await stats(page)), party: await party(page), net: { ...net(), MB: +(net().bytes / 1048576).toFixed(1) } };
      check("desktop", "the game keeps running", !run.end.stopped && !run.end.error, run.end.error || "");
      check("desktop", "no WebGPU errors", run.end.webgpuErrors === 0, `${run.end.webgpuErrors}: ${run.end.firstWebgpuError}`);
      check("desktop", "the stream delivers packs", !run.end.stream || run.end.stream.done > 0 || run.end.stream.finished, JSON.stringify(run.end.stream));
    }
    check("desktop", "no console errors", run.errors.length === 0, run.errors.slice(0, 5).join(" | "));
    check("desktop", "nothing missing on the server", run.notFound.length === 0, run.notFound.slice(0, 5).join(", "));
    fs.writeFileSync(path.join(out, "desktop-console.log"), run.console.join("\n")); delete run.console;
    await page.close();
  }
  if (only.includes("phone")) {
    const { page, run, t0, net } = await open(browser, "phone", { viewport: { width: 844, height: 390, deviceScaleFactor: 2 }, touch: true });
    const r = await ready(page, t0);
    Object.assign(run, { ready: r, firstLoad: { ...net(), MB: +(net().bytes / 1048576).toFixed(2) } });
    check("phone", "loads", !r.error, r.error || "");
    if (!r.error) {
      await sleep(2500);
      await page.screenshot({ path: path.join(out, "phone-1-menu.png") });
      const controls = await page.evaluate(() => ({ layer: !!document.querySelector(".sg-touch.on"), stick: !!document.querySelector(".sg-stick"), buttons: document.querySelectorAll(".sg-button").length, legendHidden: getComputedStyle(document.getElementById("controls")).display === "none",
        scroll: document.documentElement.scrollWidth > innerWidth || document.documentElement.scrollHeight > innerHeight }));
      run.controls = controls;
      check("phone", "the touch controls are on", controls.layer && controls.stick && controls.buttons >= 1, JSON.stringify(controls));
      check("phone", "the page does not scroll", !controls.scroll);
      // the menu's first button: the interface is laid out on 1920 x 1080, fitted to the picture's height
      const box = await page.evaluate(() => { const r = document.getElementById("canvas").getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
      const k = box.h / 1080, tap = { x: box.x + (104 + 226) * k, y: box.y + (612 + 43) * k };
      await page.touchscreen.tap(tap.x, tap.y);
      await sleep(1500);
      run.afterTap = await party(page);
      if (!(run.afterTap && run.afterTap.Phase > 0)) { await page.touchscreen.tap(box.x + (104 + 226) * k, box.y + (566 + 43) * k); await sleep(1500); run.afterTap = await party(page); }
      check("phone", "a tap on the first menu button starts the match", run.afterTap && run.afterTap.Phase > 0, JSON.stringify(run.afterTap));
      // the stick pushed up and right holds W and D; the main button holds Space
      const stick = await page.evaluate(() => { const r = document.querySelector(".sg-stick").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
      await page.touchscreen.touchStart(stick.x, stick.y); await page.touchscreen.touchMove(stick.x + 40, stick.y - 40);
      await sleep(600);
      run.stickKeys = await page.evaluate(() => [...window.__sgpu.touch.sent.keys]);
      await page.screenshot({ path: path.join(out, "phone-2-play.png") });
      await page.touchscreen.touchEnd();
      await sleep(200);
      const released = await page.evaluate(() => [...window.__sgpu.touch.sent.keys]);
      check("phone", "the stick holds W and D, and lets go", run.stickKeys.includes(87) && run.stickKeys.includes(68) && released.length === 0, JSON.stringify({ held: run.stickKeys, released }));
      await sleep(3000);
      run.end = { ...(await stats(page)), party: await party(page) };
      check("phone", "no WebGPU errors", run.end.webgpuErrors === 0, `${run.end.webgpuErrors}: ${run.end.firstWebgpuError}`);
    }
    check("phone", "no console errors", run.errors.length === 0, run.errors.slice(0, 5).join(" | "));
    fs.writeFileSync(path.join(out, "phone-console.log"), run.console.join("\n")); delete run.console;
    await page.close();
  }
  if (only.includes("portrait")) {
    const { page, run, t0 } = await open(browser, "portrait", { viewport: { width: 390, height: 844, deviceScaleFactor: 2 }, touch: true });
    const r = await ready(page, t0);
    run.ready = r;
    check("portrait", "loads", !r.error, r.error || "");
    if (!r.error) {
      await sleep(2500);
      await page.screenshot({ path: path.join(out, "portrait.png") });
      run.layout = await page.evaluate(() => { const r = document.getElementById("canvas").getBoundingClientRect(); return { w: r.width, h: r.height, top: r.top, aspect: +(r.width / r.height).toFixed(2), rotate: document.getElementById("rotate").classList.contains("show") }; });
      check("portrait", "the picture keeps its shape and the page says to turn the phone", run.layout.aspect >= 1.3 && run.layout.rotate, JSON.stringify(run.layout));
    }
    check("portrait", "no console errors", run.errors.length === 0, run.errors.slice(0, 5).join(" | "));
    delete run.console;
    await page.close();
  }
  if (only.includes("nogpu")) {
    const { page, run } = await open(browser, "nogpu", { viewport: { width: 390, height: 844, deviceScaleFactor: 2 }, touch: true, noGpu: true });
    await sleep(2000);
    run.message = await page.evaluate(() => ({ shown: document.getElementById("error").classList.contains("show"), title: document.getElementById("error-title").textContent, text: document.getElementById("error-text").textContent.slice(0, 300) }));
    await page.screenshot({ path: path.join(out, "nogpu.png") });
    check("nogpu", "the page says the game needs WebGPU", run.message.shown && /WebGPU/.test(run.message.title), JSON.stringify(run.message));
    delete run.console;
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
console.log("SGPU_PARTY_TEST " + JSON.stringify(report, null, 1));
process.exit(report.ok ? 0 : 1);
