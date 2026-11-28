// [frontier] The site's first screen (the Frontier project, src/frontier.js) against the REAL build, headless Chrome
// with WebGPU, port 8107. Never opens a window; one browser at a time (a view after the other).
//   node test/frontier.mjs [--root dist-frontier] [--view desktop|portrait|landscape|missing] [--throttle] [--nofeat a,b] [--asyncify]
// Per view (desktop 1440x900 with keys and a mouse; a phone upright 390x844 and on its side 844x390, touch, 3x):
//   loads      the page opens with Frontier, playable, without the compiler; what the first visit downloaded
//   fits       no horizontal scroll, the canvas fills the window
//   walks      the stick (W on the desktop) moves the player: its position from the engine's component dump
//   looks      a drag on the picture (the locked mouse on the desktop) turns the view
//   jumps      the Jump button (Space) lifts the feet and they come down again
//   scenes     the picker opens, every scene loads from its thumbnail, its textures come from the shipped block chains;
//              the compound's drop from its key-art camera lands
//   reference  the picture is fetched only when the toggle is first used, shows, flips, and goes away
//   code       "Code" shows the playground with FpsCamera.gs, the compiler loads only then; an edit (the jump's speed) is
//              saved, the engine reloads it, and the jump is higher (the edit is in the code: a property's default
//              doesn't reach an instance that is already running, a hot reload keeps its values)
// --view missing: the screen a browser without WebGPU gets. --throttle: the same walk under 4x CPU throttling and a
// GPU made 4 times slower (?gpuslow=4), frames per second per scene. --nofeat: WebGPU features the page must do without
// (as on phones: subgroups, float32-filterable, texture-compression-bc, texture-formats-tier2, timestamp-query).
// Screenshots: test/shots-frontier/<view>/. Numbers: test/shots-frontier/numbers-<view>.json.
import puppeteer from "puppeteer-core";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "../tools/serve.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const root = path.resolve(opt("--root", path.join(here, "../dist-frontier")));
const THROTTLE = argv.includes("--throttle"), NOFEAT = opt("--nofeat", ""), ASYNCIFY = argv.includes("--asyncify");
const VIEWS = {
  desktop: { width: 1440, height: 900, deviceScaleFactor: 1, touch: false },
  portrait: { width: 390, height: 844, deviceScaleFactor: 3, touch: true },
  landscape: { width: 844, height: 390, deviceScaleFactor: 3, touch: true },
};
const PHONE_UA = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36";
const CHROME = [process.env.SGPU_BROWSER, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/google-chrome"].filter(Boolean).find((p) => fs.existsSync(p));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const wanted = opt("--view", "all");
const server = await serve({ root, port: 8107 });
const allProblems = [];
let passedAll = 0;

async function launch(v) {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: "new", protocolTimeout: 600000,
    args: ["--enable-unsafe-webgpu", "--ignore-gpu-blocklist", "--enable-gpu", `--window-size=${v.width},${v.height}`, "--disable-background-timer-throttling", "--disable-renderer-backgrounding"],
    defaultViewport: { width: v.width, height: v.height, deviceScaleFactor: v.deviceScaleFactor, isMobile: v.touch, hasTouch: v.touch } });
  const page = await browser.newPage();
  if (v.touch) await page.setUserAgent(PHONE_UA);
  // --asyncify: a browser without JSPI (WebAssembly.Suspending), which gets the Asyncify build of the runtime
  if (ASYNCIFY) await page.evaluateOnNewDocument(() => { try { delete WebAssembly.Suspending; } catch { } if (typeof WebAssembly.Suspending === "function") Object.defineProperty(WebAssembly, "Suspending", { value: undefined }); });
  return { browser, page };
}

async function runView(name) {
  const v = VIEWS[name];
  const shots = path.join(here, "shots-frontier", name + (THROTTLE ? "-throttled" : "") + (NOFEAT ? "-nofeat" : ""));
  fs.rmSync(shots, { recursive: true, force: true }); fs.mkdirSync(shots, { recursive: true });
  const { browser, page } = await launch(v);
  const problems = []; let passed = 0; const logs = []; const requests = []; let bytes = 0;
  const numbers = { view: name, scenes: {} };
  page.on("pageerror", (e) => problems.push("page error: " + e.message));
  page.on("console", (m) => { const t = m.text(); logs.push(`[${m.type()}] ${t}`); if (/device lost/i.test(t)) problems.push("console: " + t.slice(0, 300)); else if (m.type() === "error" && !/favicon/.test(t)) problems.push("console error: " + t.slice(0, 300)); });
  const cdp = await page.createCDPSession();
  await cdp.send("Network.enable");
  const urlOf = new Map();
  cdp.on("Network.requestWillBeSent", (e) => { urlOf.set(e.requestId, e.request.url); requests.push(e.request.url.replace(/^http:\/\/localhost:\d+/, "")); });
  cdp.on("Network.loadingFinished", (e) => { bytes += e.encodedDataLength; });
  const check = (ok, what) => { if (ok) { passed++; console.log("  ok: " + what); } else { problems.push("FAILED: " + what); console.log("  FAILED: " + what); } return ok; };
  const until = async (fn, what, ms = 30000, ...args) => { try { await page.waitForFunction(fn, { timeout: ms, polling: 100 }, ...args); passed++; console.log("  ok: " + what); return true; } catch { problems.push("FAILED (timeout): " + what); console.log("  FAILED (timeout): " + what); return false; } };
  let shotN = 0;
  const shot = async (what) => { await page.screenshot({ path: path.join(shots, `${String(++shotN).padStart(2, "0")}-${what}.png`) }); };
  const player = () => page.evaluate(async () => { const c = (await window.__playground.game.componentsNow()).find((x) => x.type === "FpsCamera"); return c ? { feet: c.Feet, eye: c.Eye, awake: c.Awake, grounded: c.Grounded, height: c.Height, stand: c.StandHeight, falls: c.Falls } : null; });
  const state = () => page.evaluate(() => ({ ...window.__frontier.state }));
  const frames = (n) => page.evaluate(async (n) => { const g = window.__playground.game, f0 = g.frame; const t0 = performance.now(); while (g.frame < f0 + n && performance.now() - t0 < 20000) await new Promise((r) => setTimeout(r, 30)); return g.frame - f0; }, n);
  const centre = (sel) => page.evaluate((sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height, shown: r.width > 0 && getComputedStyle(document.querySelector(sel)).display !== "none" }; }, sel);
  const tap = async (sel) => { const c = await centre(sel); if (v.touch) await page.touchscreen.tap(c.x, c.y); else await page.mouse.click(c.x, c.y); };
  const stats = () => page.evaluate(() => { const s = window.__playground.game.stats(); return { fps: Math.round(s.fps), gpuMs: s.gpuMs == null ? null : +s.gpuMs.toFixed(2), cpuMs: +s.cpuMs.toFixed(2) }; });
  // walking: the stick pushed up (to its rim: run) for ms, or W held
  async function walk(ms, run = false) {
    if (v.touch) {
      const c = await centre("#stick");
      const t = await page.touchscreen.touchStart(c.x, c.y);
      await t.move(c.x, c.y - (run ? 60 : 30)); await sleep(ms); await t.end();
    } else { if (run) await page.keyboard.down("ShiftLeft"); await page.keyboard.down("KeyW"); await sleep(ms); await page.keyboard.up("KeyW"); if (run) await page.keyboard.up("ShiftLeft"); }
  }
  // a jump: the highest the feet got above where they stood
  async function jump() {
    const before = (await player()).feet[2];
    let top = before;
    if (v.touch) { const c = await centre(".fr-jump"); const t = await page.touchscreen.touchStart(c.x, c.y); await sleep(120); await t.end(); }
    else { await page.keyboard.down("Space"); await sleep(120); await page.keyboard.up("Space"); }
    for (let i = 0; i < 16; i++) { const p = await player(); top = Math.max(top, p.feet[2]); await sleep(40); }
    await sleep(1500);
    return { rise: top - before, after: (await player()).feet[2] - before };
  }

  try {
    console.log(`\n== ${name} ${v.width}x${v.height}${THROTTLE ? " (4x CPU throttling, GPU 4x slower)" : ""}${NOFEAT ? " (without " + NOFEAT + ")" : ""}`);
    if (THROTTLE) await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    const query = [THROTTLE ? "gpuslow=4" : "", NOFEAT ? "nofeat=" + NOFEAT : ""].filter(Boolean).join("&");
    const t0 = Date.now();
    await page.goto(server.url + "/" + (query ? "?" + query : ""), { waitUntil: "load" });
    await until(() => window.__playground && window.__frontier && !document.body.classList.contains("booting") && window.__playground.game.frame > 30, "the page opens with Frontier and the game runs", 180000);
    numbers.loadSeconds = +((Date.now() - t0) / 1000).toFixed(1);
    numbers.firstBytes = Math.round(bytes); numbers.firstRequests = requests.length;
    numbers.profile = (logs.find((l) => /loading profile/.test(l)) || "").replace(/^.*loading profile /, "");
    numbers.adapter = (logs.find((l) => /sgpu: adapter/.test(l)) || "").replace(/^.*adapter /, "");
    console.log(`  playable after ${numbers.loadSeconds} s, ${(bytes / 1048576).toFixed(1)} MB in ${requests.length} requests`);
    check(await page.evaluate(() => window.__playground.demo === "frontier" && document.body.classList.contains("fr-play")), "it is the Frontier demo, the game alone on the screen");
    check(!requests.some((r) => /\/gsc\//.test(r)), "the GPU# compiler was not downloaded for the start");
    if (ASYNCIFY) check(requests.some((r) => /sgpu-asyncify\.wasm/.test(r)) && !requests.some((r) => /\/sgpu\.wasm/.test(r)), "without JSPI the Asyncify build of the runtime is the one loaded");
    check(!requests.some((r) => /\/ref\//.test(r)), "no reference picture was downloaded for the start");
    check(bytes < 25 * 1048576, `the first scene is playable under 25 MB downloaded (${(bytes / 1048576).toFixed(1)} MB)`);
    const fit = await page.evaluate(() => { const c = document.getElementById("canvas").getBoundingClientRect(); return { sw: document.documentElement.scrollWidth, sh: document.documentElement.scrollHeight, iw: innerWidth, ih: innerHeight, cw: Math.round(c.width), ch: Math.round(c.height), px: [document.getElementById("canvas").width, document.getElementById("canvas").height] }; });
    check(fit.sw <= fit.iw && fit.sh <= fit.ih, `no scrolling (${fit.sw}x${fit.sh} in ${fit.iw}x${fit.ih})`);
    check(fit.cw === fit.iw && fit.ch === fit.ih, `the canvas fills the window (${fit.cw}x${fit.ch}), drawn at ${fit.px.join("x")}`);
    numbers.canvas = fit.px;
    const tex = () => logs.filter((l) => /textures encoded/.test(l)).map((l) => /(\d+) textures encoded in (\d+) ms \((\d+) from the cache/.exec(l)).filter(Boolean);
    check(tex().length > 0 && tex().every((m) => m[1] === m[3]), "every texture came from the shipped block chains");
    check(await page.evaluate((touch) => { const s = document.getElementById("stick"), j = document.querySelector(".fr-jump"); const on = (e) => getComputedStyle(e).display !== "none"; return on(s) === touch && on(j) === touch; }, v.touch), v.touch ? "the stick and Jump are on the screen" : "no touch controls with a mouse");
    await frames(60);
    await shot("camp");
    numbers.scenes.camp = await stats();

    // ---- walks, looks, jumps
    if (!v.touch) { const c = await centre("#canvas"); await page.mouse.click(c.x, c.y); await sleep(300); }
    const p0 = await player();
    check(p0 && p0.awake === 0, "the player waits at the key-art view");
    await walk(1500);
    await sleep(300);
    const p1 = await player();
    const moved = Math.hypot(p1.feet[0] - p0.feet[0], p1.feet[1] - p0.feet[1]);
    check(p1.awake === 1 && moved > 60, `${v.touch ? "the stick" : "W"} walks the player (${moved.toFixed(0)} in in 1.5 s)`);
    if (v.touch) {
      const x = v.width * 0.72, y = v.height * 0.45;
      const t = await page.touchscreen.touchStart(x, y);
      for (let i = 1; i <= 8; i++) { await t.move(x - i * 10, y); await sleep(20); }
      await t.end();
    } else {
      const locked = await page.evaluate(() => document.pointerLockElement === document.getElementById("canvas"));
      if (locked) { const c = await centre("#canvas"); for (let i = 1; i <= 8; i++) { await page.mouse.move(c.x + i * 12, c.y); await sleep(20); } }
      else await page.evaluate(() => window.__playground.game.Module._sgw_mouse_delta(-90, 0));   // headless Chrome may refuse the pointer lock
      numbers.pointerLock = locked;
    }
    await frames(6);
    const p2 = await player();
    check(Math.abs(p2.eye[1] - p1.eye[1]) > 3, `${v.touch ? "a drag on the picture" : "the mouse"} turns the view (${(p2.eye[1] - p1.eye[1]).toFixed(1)} degrees)`);
    await sleep(600);
    const j1 = await jump();
    check(j1.rise > 12 && Math.abs(j1.after) < 3, `${v.touch ? "Jump" : "Space"} jumps (${j1.rise.toFixed(1)} in up) and lands`);
    numbers.jump = +j1.rise.toFixed(1);
    if (!v.touch) { await page.keyboard.press("Escape"); await page.evaluate(() => document.exitPointerLock && document.exitPointerLock()); await sleep(200); }

    // ---- scenes: the picker, every scene from its card
    await tap(".fr-scenes");
    await until(() => !document.querySelector(".fr-sheet").hidden, "the Scenes button opens the picker");
    await sleep(700);
    const sheet = await page.evaluate(() => { const cards = [...document.querySelectorAll(".fr-card")].map((c) => { const r = c.getBoundingClientRect(); return { w: r.width, h: r.height, in: r.left >= 0 && r.right <= innerWidth + 0.5 && r.top >= 0 && r.bottom <= innerHeight + 0.5, img: !!c.querySelector("img") && c.querySelector("img").naturalWidth > 0, checked: c.getAttribute("aria-checked") }; }); return { cards, sw: document.documentElement.scrollWidth, iw: innerWidth }; });
    check(sheet.cards.length === 5 && sheet.cards.every((c) => c.w >= 48 && c.h >= 48 && c.in && c.img), `five scene cards with thumbnails, each at least 48 px and on the screen (${sheet.cards.map((c) => Math.round(c.w) + "x" + Math.round(c.h)).join(" ")})`);
    check(sheet.cards.filter((c) => c.checked === "true").length === 1 && sheet.cards[0].checked === "true" && sheet.sw <= sheet.iw, "the current scene is marked, nothing scrolls sideways");
    await shot("picker");
    const order = [1, 2, 3, 4, 0];
    for (const i of order) {
      const id = ["camp", "outpost", "harvest", "compound", "town"][i];
      if (await page.evaluate(() => document.querySelector(".fr-sheet").hidden)) { await tap(".fr-scenes"); await sleep(250); }
      const before = bytes, t1 = Date.now();
      await tap(`.fr-card[data-scene="${id}"]`);
      const ok = await until((i) => window.__frontier.state.current === i && window.__frontier.state.loading < 0, `${id} loads from its card`, 90000, i);
      if (!ok) { await shot(id + "-failed"); continue; }
      const seconds = (Date.now() - t1) / 1000;
      check(await page.evaluate(() => document.querySelector(".fr-sheet").hidden), "the picker closed itself");
      await frames(THROTTLE ? 30 : 90);
      await sleep(400);
      await shot(id);
      numbers.scenes[id] = { ...(await stats()), loadSeconds: +seconds.toFixed(1), bytes: Math.round(bytes - before) };
      console.log(`     ${id}: ${seconds.toFixed(1)} s, ${((bytes - before) / 1048576).toFixed(1)} MB more, ${JSON.stringify(numbers.scenes[id])}`);
      if (id === "compound") {
        // from the key-art camera 24 m up: the first step drops the player to the ground
        if (!v.touch) { await page.evaluate(() => document.getElementById("canvas").focus()); }
        await walk(1200); await sleep(3200);
        const p = await player();
        check(p.awake === 1 && p.grounded === 1 && Math.abs(p.feet[2]) < 20 && p.height === p.stand && p.falls === 0, `the compound's drop lands (feet at z ${p.feet[2].toFixed(1)}, grounded ${p.grounded})`);
        await shot("compound-ground");
      }
    }
    check(tex().every((m) => m[1] === m[3]), `every scene's textures came from the block chains (${tex().map((m) => m[1]).join(", ")})`);
    numbers.totalBytes = Math.round(bytes);
    check(bytes < 80 * 1048576, `all five scenes under 80 MB downloaded (${(bytes / 1048576).toFixed(1)} MB)`);
    numbers.memory = await page.evaluate(() => ({ wasmMB: Math.round(window.__playground.game.Module.HEAPU8.length / 1048576), jsMB: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null }));

    if (!THROTTLE) {
      // ---- the reference picture (the camp is loaded again by now)
      check(!requests.some((r) => /\/ref\//.test(r)), "still no reference picture downloaded");
      await walk(700); await sleep(200);
      await tap(".fr-scenes"); await sleep(250);
      await tap(".fr-ref");
      await until(() => window.__frontier.state.ref && window.__frontier.state.showRef && document.querySelector(".fr-ref-img.ready"), "Reference shows the scene's picture");
      await sleep(900);
      check(requests.filter((r) => /\/ref\//.test(r)).length === 1 && /ref\/camp\.jpg/.test(requests.find((r) => /\/ref\//.test(r))), "one picture was fetched, the camp's, at the first use");
      const pr = await player();
      check(pr.awake === 0, "the scene went back to its start view for the comparison");
      const geo = await page.evaluate(() => { const i = document.querySelector(".fr-ref-img").getBoundingClientRect(), c = document.getElementById("canvas").getBoundingClientRect(); return { ih: Math.round(i.height), ch: Math.round(c.height), mid: Math.abs((i.left + i.width / 2) - (c.left + c.width / 2)), label: document.querySelector(".fr-ref-pill b").textContent }; });
      check(geo.ih === geo.ch && geo.mid < 1 && geo.label === "Reference picture", "the picture is as tall as the game's and centred, and says what it is");
      await shot("reference-on");
      const c = await centre("#canvas");
      if (v.touch) await page.touchscreen.tap(c.x, c.y * 0.8); else await page.mouse.click(c.x, c.y * 0.8);
      await sleep(400);
      check(await page.evaluate(() => window.__frontier.state.ref && !window.__frontier.state.showRef && document.querySelector(".fr-ref-pill b").textContent === "Live render"), "a tap flips to the live render");
      await shot("reference-flipped");
      await tap(".fr-ref-pill .fr-x"); await sleep(300);
      check(await page.evaluate(() => !window.__frontier.state.ref && document.querySelector(".fr-ref-layer").hidden), "the cross leaves the comparison");

      // ---- the code: the playground around the game, an edit, a higher jump
      await tap(".fr-code");
      await until(() => !document.body.classList.contains("fr-play") && document.body.classList.contains("code-open") && window.__playground.S.file === "Code/FpsCamera.gs", "Code shows the playground with FpsCamera.gs open");
      check(requests.some((r) => /\/gsc\//.test(r)), "the compiler's download started with the code panel");
      check(await page.evaluate((touch) => { const s = document.getElementById("stick"), j = document.querySelector(".fr-jump"); const tabbed = document.documentElement.classList.contains("tabbed"); const off = (e) => getComputedStyle(e).display === "none"; return !tabbed || (off(s) && off(j)); }, v.touch), "the stick and Jump are away while the code has the screen");
      await sleep(600); await shot("code-loading");
      await until(() => window.__playground.game.compiler.state === "ready", "the compiler arrived", 120000);
      const edited = await page.evaluate(() => window.__playground.editor.replace("Grounded = 0; Rise = JumpSpeed; }", "Grounded = 0; Rise = JumpSpeed * 2f; }"));
      check(edited, "the jump's speed is edited in the source");
      await tap("#btn-save");
      await until(() => /reloaded/.test(document.getElementById("file-state").textContent), "Save: the engine reloaded the script", 60000);
      await sleep(500); await shot("code-saved");
      check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "the code panel doesn't scroll the page sideways");
      await tap("#fr-back");
      await until(() => document.body.classList.contains("fr-play"), "Play full screen comes back to the game");
      await sleep(500);
      if (!v.touch) await page.evaluate(() => document.getElementById("canvas").focus());
      await walk(900); await sleep(900);
      const pj = await player();
      const j2 = await jump();
      if (j2.rise <= j1.rise * 1.6) console.log("     before the jump: " + JSON.stringify(pj) + ", after: " + JSON.stringify(await player()));
      check(j2.rise > j1.rise * 1.6, `the jump is higher after the edit (${j2.rise.toFixed(1)} in, was ${j1.rise.toFixed(1)})`);
      numbers.jumpEdited = +j2.rise.toFixed(1);
      await shot("after-edit");
    }
  } catch (e) { problems.push("the test stopped: " + (e && e.stack || e)); }
  numbers.passed = passed; numbers.problems = problems;
  fs.writeFileSync(path.join(here, "shots-frontier", `numbers-${name}${THROTTLE ? "-throttled" : ""}${NOFEAT ? "-nofeat" : ""}.json`), JSON.stringify(numbers, null, 1));
  fs.writeFileSync(path.join(shots, "console.log"), logs.join("\n"));
  await browser.close();
  console.log(`  ${name}: ${passed} passed, ${problems.length} problem(s)`); for (const p of problems) console.log("   - " + p);
  passedAll += passed; allProblems.push(...problems.map((p) => `${name}: ${p}`));
}

// the screen without WebGPU: navigator.gpu taken away before the page's scripts run
async function runMissing() {
  const shots = path.join(here, "shots-frontier", "missing");
  fs.mkdirSync(shots, { recursive: true });
  for (const [name, ua] of [["android", PHONE_UA], ["iphone", "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1"]]) {
    const { browser, page } = await launch(VIEWS.portrait);
    await page.setUserAgent(ua);
    await page.evaluateOnNewDocument(() => { Object.defineProperty(Navigator.prototype, "gpu", { get: () => undefined, configurable: true }); });
    await page.goto(server.url + "/", { waitUntil: "load" });
    await sleep(1500);
    const r = await page.evaluate(() => ({ shown: !document.getElementById("blocked").hidden, title: document.getElementById("blocked-title").textContent, text: document.getElementById("blocked-text").innerText, report: !!document.querySelector("#blocked .report"), sw: document.documentElement.scrollWidth, iw: innerWidth }));
    await page.evaluate(() => { const d = document.querySelector("#blocked .report"); if (d) d.open = true; });
    await sleep(600);
    await page.screenshot({ path: path.join(shots, name + ".png") });
    const ok = r.shown && /needs WebGPU/.test(r.title) && (name === "iphone" ? /iOS 26/.test(r.text) : /Chrome/.test(r.text)) && r.report && r.sw <= r.iw;
    console.log(`  ${ok ? "ok" : "FAILED"}: without WebGPU (${name}) the page says so${name === "iphone" ? ", and names iOS 26" : ""}, with details to copy`);
    if (ok) passedAll++; else allProblems.push(`missing ${name}: ${JSON.stringify(r).slice(0, 400)}`);
    await browser.close();
  }
}

for (const name of Object.keys(VIEWS)) if (wanted === "all" || wanted === name) await runView(name);
if ((wanted === "all" && !THROTTLE && !NOFEAT) || wanted === "missing") { console.log("\n== without WebGPU"); await runMissing(); }
server.close();
console.log(`\n${passedAll} passed, ${allProblems.length} problem(s)`);
for (const p of allProblems) console.log(" - " + p);
process.exit(allProblems.length ? 1 : 0);
