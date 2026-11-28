// The page against the REAL engine: a folder built by tools/web/playground.mjs, in headless Chrome with WebGPU
// (never a window), port 8104. A shorter run than test/run.mjs: start, edit + save + reload, the base class switch,
// a compile error, a new script and a new object.
//   node test/real.mjs [--root dist] [--shots test/shots-real]
import puppeteer from "puppeteer-core";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "../tools/serve.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const root = path.resolve(opt("--root", path.join(here, "../dist")));
const shots = path.resolve(opt("--shots", path.join(here, "shots-real")));
fs.mkdirSync(shots, { recursive: true });
const CHROME = [process.env.SGPU_BROWSER, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/google-chrome"].filter(Boolean).find((p) => fs.existsSync(p));
const server = await serve({ root, port: 8104 });
const browser = await puppeteer.launch({ executablePath: CHROME, headless: "new", protocolTimeout: 600000,
  args: ["--enable-unsafe-webgpu", "--ignore-gpu-blocklist", "--enable-gpu", "--window-size=1280,800", "--disable-background-timer-throttling", "--disable-renderer-backgrounding"], defaultViewport: { width: 1280, height: 800 } });
const page = await browser.newPage();
const problems = []; let passed = 0;
const logs = [];
page.on("pageerror", (e) => problems.push("page error: " + e.message));
page.on("console", (m) => { logs.push(`[${m.type()}] ${m.text()}`); if (m.type() === "error" && !/favicon|sgpu: components: (reload failed|the CPU components)/.test(m.text())) problems.push("console error: " + m.text().slice(0, 300)); });
const requested = [];
page.on("request", (r) => { if (r.url().startsWith("http://localhost")) requested.push(r.url().replace(/^http:\/\/localhost:\d+/, "")); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = async (name) => { await sleep(500); await page.screenshot({ path: path.join(shots, name + ".png") }); };
const until = async (fn, what, ms = 30000, ...args) => { try { await page.waitForFunction(fn, { timeout: ms, polling: 200 }, ...args); passed++; console.log("  ok: " + what); return true; } catch { problems.push("FAILED (timeout): " + what); console.log("  FAILED (timeout): " + what); return false; } };
const check = (ok, what) => { if (ok) { passed++; console.log("  ok: " + what); } else { problems.push("FAILED: " + what); console.log("  FAILED: " + what); } };
const text = (sel) => page.$eval(sel, (e) => e.textContent).catch(() => "");
const edit = (file, find, replace) => page.evaluate((file, find, replace) => { const pg = window.__playground; pg.openCode(true); pg.showFile(file); const ok = pg.editor.replace(find, replace); pg.save(); return ok; }, file, find, replace);
const value = (type, field) => page.evaluate(async (type, field) => ((await window.__playground.game.componentsNow()).find((c) => c.type === type) || {})[field], type, field);
try {
  const t0 = Date.now();
  await page.goto(server.url + "/?demo=main" /* [frontier] the site opens with Frontier now: the first demo has its own address */, { waitUntil: "load" });
  await page.evaluate(() => localStorage.clear());
  await page.goto(server.url + "/?demo=main" /* [frontier] the site opens with Frontier now: the first demo has its own address */, { waitUntil: "load" });
  await sleep(1500); await shot("01-loading");
  if (!(await until(() => (window.__playground && !document.body.classList.contains("booting")) || !document.getElementById("blocked").hidden, "the page starts with the real engine", 180000))) throw new Error("no start");
  if (await page.evaluate(() => !document.getElementById("blocked").hidden)) throw new Error("blocked: " + (await text("#blocked")));
  console.log(`  started in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  check(await page.evaluate(() => !window.__playground.game.mock), "it is the real engine, not the mock");
  await sleep(1500); await shot("02-started");
  const o = await page.evaluate(() => { const g = window.__playground.game, x = g.outputs(); return { spinner: x.kind("Spinner"), bouncer: x.kind("Bouncer"), comet: x.kind("Comet"), js: !!x.cpu("Spinner"), sources: g.sources() }; });
  console.log("  " + JSON.stringify(o));
  check(o.bouncer === "gpu" && o.spinner === "cpu" && o.comet === "mixed", "the generated GLSL is read from the engine's cache");
  check(o.js, "the CPU side's JavaScript of Spinner is there");
  const s0 = await value("Spinner", "Spun"); await sleep(1000); const s1 = await value("Spinner", "Spun");
  check(s1 > s0, `the CPU component runs (Spun ${s0} -> ${s1})`);
  const c0 = await value("Comet", "Speed");
  check(typeof c0 === "number", "the mixed component has values: Speed " + c0);

  await page.evaluate(() => window.__playground.openCode(true)); await sleep(800); await shot("03-code");
  check(await edit("Code/Bouncer.gs", "float up = 4f * Phase", "float up = 2f * Phase"), "edit Bouncer (GPU)");
  await until(() => /reloaded/.test(document.getElementById("file-state").textContent), "save -> the engine reloaded a GPU component");
  await until(() => /\(2\.0 \* Phase\)/.test(document.getElementById("out-body").innerText), "the GLSL pane shows the edit");
  await shot("04-gpu-edit-reloaded");

  check(await edit("Code/Spinner.gs", "Rotation.FromYaw( Speed * Time.Delta )", "Rotation.FromYaw( Speed * 4 * Time.Delta )"), "edit Spinner (CPU)");
  await until(() => /reloaded/.test(document.getElementById("file-state").textContent), "save -> the engine reloaded a CPU component");
  const s2 = await value("Spinner", "Spun");
  check(s2 > s1, `state kept across the reload (Spun ${s1} -> ${s2})`);
  await until(() => /4/.test(document.querySelector("#out-body .gen.cpu") ? document.querySelector("#out-body .gen.cpu").innerText.split("sgRotationFromYaw")[1] || "" : ""), "the JavaScript pane shows the edit");
  await shot("05-cpu-edit-reloaded");

  await edit("Code/Spinner.gs", "Spun += Speed * Time.Delta;", "Spun += Speed * Time.Delta");
  await until(() => !document.getElementById("problems").hidden && !!document.querySelector("#src .cm-lintRange-error"), "a compile error shows under the code and on the line");
  console.log("  log: " + (await text("#log")).slice(0, 160));
  await shot("06-error");
  await edit("Code/Spinner.gs", "Spun += Speed * Time.Delta\n", "Spun += Speed * Time.Delta;\n");
  await until(() => document.getElementById("problems").hidden && /reloaded/.test(document.getElementById("file-state").textContent), "fixing it reloads");

  await page.evaluate(() => window.__playground.showFile("Code/Bouncer.gs"));
  await page.click('#switch [data-base="CpuComponent"]');
  await until(() => /JavaScript.*CPU/.test(document.getElementById("out-title").textContent) && /self\.Phase/.test(document.getElementById("out-body").innerText), "Bouncer -> CpuComponent: the pane flips to JavaScript");
  const p0 = await value("Bouncer", "Phase"); await sleep(700); const p1 = await value("Bouncer", "Phase");
  check(p0 !== p1, `Bouncer runs on the CPU (Phase ${p0} -> ${p1})`);
  await shot("07-bouncer-cpu");
  await page.click('#switch [data-base="GpuComponent"]');
  await until(() => /GLSL.*GPU/.test(document.getElementById("out-title").textContent), "and back to GLSL");

  await page.evaluate(() => { const pg = window.__playground; pg.createScript("gpu", "Wobbler"); });
  await until(() => window.__playground.game.outputs().kind("Wobbler") === "gpu", "a new script compiles");
  await page.evaluate(() => { const pg = window.__playground; pg.createObject({ shape: "cylinder", color: "#34c759", position: [-1.5, 1, 2], component: "Wobbler" }); pg.openDock(true, "scene"); });
  await until(() => { const d = document.querySelector('#objects [data-type="Wobbler"] dd[data-k="Phase"]'); return d && +d.textContent > 0; }, "a new object with it runs (setScene)");
  await shot("08-new-object");
  if (await page.evaluate(() => window.__playground.game.hasWgsl)) {
    await page.evaluate(() => window.__playground.showFile("Code/Bouncer.gs")); await sleep(600);
    console.log("  wgsl programs: " + JSON.stringify(await page.evaluate(() => window.__playground.game.wgsl("Bouncer").map((w) => [w.name, w.code.length]))) + " all: " + JSON.stringify(await page.evaluate(() => Object.keys(window.__playground.game.Module.sgpuPrograms || {}))));
    const has = await page.$('#out-tabs [data-out="wgsl"]');
    if (has) { await page.click('#out-tabs [data-out="wgsl"]'); await until(() => /WGSL/.test(document.getElementById("out-title").textContent) && /struct |var<|@group|fn /.test(document.getElementById("out-body").innerText), "the WGSL tab shows real WGSL", 15000); await shot("09-wgsl"); }
    else check(false, "the WGSL tab is offered");
  }
  check(await page.evaluate(() => document.getElementById("game-error").hidden), "the game is still running without errors");
  // deploy.mjs serves scripts, wasm and data immutable for a year: every such URL the page loaded must be versioned
  const unversioned = requested.filter((u) => /\.(js|mjs|wasm|gz|bin|spv|wgsl|png|jpg|data)(\?|$)/.test(u) && !/\/pg\/[0-9a-f]{12}\//.test(u) && !/[?&]v=[0-9a-f]+/.test(u));
  check(unversioned.length === 0, `all ${requested.length} URLs loaded are under pg/<hash>/, carry ?v=<build>, or are served no-cache` + (unversioned.length ? ": NOT " + unversioned.join(", ") : ""));
} catch (e) { problems.push("the test stopped: " + (e && e.message || e)); await page.screenshot({ path: path.join(shots, "_stopped.png") }).catch(() => {}); }
fs.writeFileSync(path.join(shots, "console.log"), logs.join("\n"));
await browser.close(); server.close();
console.log(`\n${passed} checks passed, ${problems.length} problem(s)`);
for (const p of problems) console.log("  " + p);
process.exit(problems.length ? 1 : 0);
