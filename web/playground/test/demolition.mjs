// [demolition] The Demolition demo against the REAL build, headless Chrome with WebGPU, port 8106. Never opens a window.
//   node test/demolition.mjs [--root dist-demolition] [--level 0] [--seconds 14]
// stands     the level (the chimney: 720 pieces) is left alone for 10 s: no piece moves more than 5 cm
// collapses  Detonate (the page's button): pieces are broken, bodies move, the score fields change
// modes      the page's switch moves the blast logic GPU -> CPU -> Mixed -> GPU: each time the level is reset and blown
//            again, it must still stand, still collapse, and the readout must say where the logic runs
// numbers    per side: fps, ms per frame, GPU ms per frame and per tick, CPU-component ms per frame, standing and
//            collapsing (test/shots-real/demolition-numbers.json), with screenshots before / during / after
// No device loss, no console errors, no page errors.
import puppeteer from "puppeteer-core";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "../tools/serve.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const root = path.resolve(opt("--root", path.join(here, "../dist-demolition")));
const SECONDS = +opt("--seconds", 14), LEVEL = +opt("--level", 0), BIG = argv.includes("--big");
const shots = path.join(here, "shots-real");
fs.mkdirSync(shots, { recursive: true });
const CHROME = [process.env.SGPU_BROWSER, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/google-chrome"].filter(Boolean).find((p) => fs.existsSync(p));
const server = await serve({ root, port: 8106 });
const browser = await puppeteer.launch({ executablePath: CHROME, headless: "new", protocolTimeout: 600000,
  args: ["--enable-unsafe-webgpu", "--ignore-gpu-blocklist", "--enable-gpu", "--window-size=1440,900", "--disable-background-timer-throttling", "--disable-renderer-backgrounding"], defaultViewport: { width: 1440, height: 900 } });
const page = await browser.newPage();
const problems = []; let passed = 0; const logs = [];
page.on("pageerror", (e) => problems.push("page error: " + e.message));
page.on("console", (m) => { const t = m.text(); logs.push(`[${m.type()}] ${t}`); if (/device lost|loop went around/i.test(t)) problems.push("console: " + t.slice(0, 200)); else if (m.type() === "error" && !/favicon/.test(t)) problems.push("console error: " + t.slice(0, 300)); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const check = (ok, what) => { if (ok) { passed++; console.log("  ok: " + what); } else { problems.push("FAILED: " + what); console.log("  FAILED: " + what); } };
const until = async (fn, what, ms = 30000, ...args) => { try { await page.waitForFunction(fn, { timeout: ms, polling: 200 }, ...args); passed++; console.log("  ok: " + what); return true; } catch { problems.push("FAILED (timeout): " + what); console.log("  FAILED (timeout): " + what); return false; } };
const now = () => page.evaluate(() => { const s = window.__playground.usage.now; return s ? { ...s } : null; });
const pieces = () => page.evaluate(async () => (await window.__playground.game.componentsNow()).filter((c) => c.type === "BlastBody").map((c) => ({ moved: c.Moved, speed: c.Speed, gone: c.Gone })));
const numbers = {};
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

// one round on one side: stand for `stand` s, detonate, watch for SECONDS, then reset
async function round(side, stand, first) {
  console.log(`${side.toUpperCase()}`);
  await until((k) => { const s = window.__playground.usage.now; return s && s.mode === k && !s.fired && s.steps > 30; }, `${side}: the readout says the blast logic runs on the ${side}`, 60000, side);
  await sleep(2500);                                       // past the samples that hold the compile
  const t0 = Date.now(), standing = [];
  while (Date.now() - t0 < stand * 1000) { const s = await now(); if (s) standing.push(s); await sleep(1000); }
  const before = await pieces();
  const far = Math.max(...before.map((p) => p.moved)), s0 = await now();
  check(before.length === s0.pieces && far < 0.05 && s0.down === 0 && !s0.fired, `${side}: ${before.length} pieces stand for ${stand} s (furthest ${(far * 100).toFixed(1)} cm, ${s0.awake} of ${s0.bodies} bodies awake, ${s0.pairs} touching pairs)`);
  if (first) await page.screenshot({ path: path.join(shots, "demolition-before.png") });
  await page.click("#demo-fire");
  await until(() => { const s = window.__playground.usage.now; return s && s.fired; }, `${side}: Detonate fires the armed charges`, 15000);
  const collapsing = []; let shot = false;
  for (const t1 = Date.now(); Date.now() - t1 < SECONDS * 1000;) {
    const s = await now();
    if (s && s.fired && !s.settled) collapsing.push(s);
    if (first && !shot && Date.now() - t1 > 3500) { shot = true; await page.screenshot({ path: path.join(shots, "demolition-during.png") }); }
    if (s && s.settled) break;
    await sleep(1000);
  }
  const after = await pieces(), s1 = await now();
  const moved = after.filter((p) => p.moved > 1 || p.gone).length;
  check(moved > after.length * 0.3 && s1.down > 0 && after.some((p) => p.gone), `${side}: it collapses: ${moved} of ${after.length} pieces moved over a metre or were broken up (down ${s1.down}, outside ${s1.outside}, against protected ${s1.touched}, score ${s1.score}${s1.settled ? ", settled" : ", still moving after " + SECONDS + " s"})`);
  if (first) await page.screenshot({ path: path.join(shots, "demolition-after.png") });
  const avg = (xs, k) => { const v = xs.map((s) => s[k]).filter((x) => x != null); return v.length ? +mean(v).toFixed(2) : null; };
  const row = (xs) => ({ samples: xs.length, fps: avg(xs, "fps"), frameMs: avg(xs, "frameMs"), gpuMs: avg(xs, "gpuMs"), gpuTickMs: avg(xs, "tickMs"), cpuMs: avg(xs, "cpuMs"), awake: avg(xs, "awake"), pairs: avg(xs, "pairs") });
  numbers[side] = { pieces: s0.pieces, bodies: s0.bodies, standing: row(standing.slice(1)), collapsing: row(collapsing.slice(1)) };
  for (const ph of ["standing", "collapsing"]) { const r = numbers[side][ph]; console.log(`    ${side} ${ph}: ${r.fps} fps, ${r.frameMs} ms per frame, GPU ${r.gpuMs} ms per frame / ${r.gpuTickMs} ms per tick, CPU components ${r.cpuMs} ms per frame, ${r.awake} awake, ${r.pairs} touching pairs (${r.samples} samples)`); }
  if (side === "cpu" || side === "mixed") check(numbers[side].collapsing.cpuMs > 0, `${side}: the CPU side's time is measured (${numbers[side].collapsing.cpuMs} ms per frame)`);
  if (side === "gpu") check(numbers[side].collapsing.cpuMs === 0, "gpu: no CPU-component time while the blast logic is on the GPU");
  await page.click("#demo-reset");
  await until(() => { const s = window.__playground.usage.now; return s && !s.fired && s.down === 0; }, `${side}: Reset puts the level back`, 60000);
}

try {
  await page.goto(server.url + "/?demo=demolition&view=full", { waitUntil: "load" });
  await until(() => window.__playground && window.__playground.demo === "demolition" && !document.body.classList.contains("booting"), "the page starts the Demolition demo", 180000);
  check(await page.evaluate(() => window.__playground.game.sources().includes("Code/BlastSensor.gs") && !document.getElementById("tab-usage").hidden && document.getElementById("tab-usage").textContent === "Demolition"), "its own project is loaded and its panel is there");
  check(await page.evaluate(() => !!document.querySelector("#demo-truth") && /solver runs on the/.test(document.querySelector("#demo-truth").textContent)), "the panel says what is and is not compared");
  await until(() => window.__playground.usage.now, "the readout has its first sample", 60000);
  if (LEVEL || BIG) {
    if (LEVEL) await page.click(`#demo-levels [data-level="${LEVEL}"]`);
    await until((l) => { const s = window.__playground.usage.now; return s && s.level === l && s.steps > 20; }, `level ${LEVEL} loads from its button`, 60000, LEVEL);
    if (BIG) { await page.click("#demo-size"); await until(() => { const s = window.__playground.usage.now; return s && s.big === 1 && s.steps > 20; }, "the big build loads", 90000); }
  }
  await round("gpu", 10, true);
  await page.click('#demo-modes [data-mode="cpu"]');
  await round("cpu", 4);
  check(await page.evaluate(() => /class BlastSensor : CpuComponent/.test(window.__playground.S.saved.get("Code/BlastSensor.gs"))), "cpu: the source is the same class with the base class word changed");
  await page.click('#demo-modes [data-mode="mixed"]');
  await round("mixed", 4);
  check(await page.evaluate(async () => (await window.__playground.game.componentsNow()).filter((c) => c.type === "BlastSensor").every((c) => c.Reported === 1)), "mixed: every sensor's GPU side reports its body to the CPU side");
  await page.click('#demo-modes [data-mode="gpu"]');
  await until(() => { const s = window.__playground.usage.now; return s && s.mode === "gpu"; }, "back on the GPU", 60000);
  await sleep(3000);                                       // past the reload: a button pressed while the page compiles is not seen
  // a charge button and the delay
  const armed0 = (await now()).armed;
  await page.click('#demo-charges [data-group="1"]');
  await until((a) => { const s = window.__playground.usage.now; return s && s.armed === (a ^ 2); }, "a charge button arms its group", 15000, armed0);
  const delay0 = (await now()).delay;
  await page.click("#demo-more");
  await until((d) => { const s = window.__playground.usage.now; return s && s.delay === d + 3; }, "the + button lengthens the delay", 15000, delay0);
  // another level from its button
  const other = LEVEL === 2 ? 1 : 2;
  await page.click(`#demo-levels [data-level="${other}"]`);
  await until((l) => { const s = window.__playground.usage.now; return s && s.level === l && s.steps > 20; }, "another level loads from its button", 60000, other);
  await sleep(1500);
  await page.screenshot({ path: path.join(shots, "demolition-level.png") });
  check(!logs.some((l) => /device lost/i.test(l)), "the GPU device was never lost");
  numbers.adapter = (logs.find((l) => /sgpu: adapter/.test(l)) || "").replace(/^.*adapter /, "");
  numbers.table = await page.evaluate(() => [...window.__playground.usage.measured].map(([k, a]) => ({ key: k, seconds: a.n, frameMs: +(a.frame / a.n).toFixed(2), gpuMs: a.gn ? +(a.gpu / a.gn).toFixed(2) : null, gpuTickMs: a.gn ? +(a.tick / a.gn).toFixed(2) : null, cpuMs: +(a.cpu / a.n).toFixed(2) })));
  fs.writeFileSync(path.join(shots, "demolition-numbers.json"), JSON.stringify(numbers, null, 1));
} catch (e) {
  problems.push("the test stopped: " + (e && e.message || e));
}
await browser.close();
await server.close();
if (problems.length) { console.log("\n" + problems.join("\n")); if (argv.includes("--log")) console.log(logs.slice(-60).join("\n")); }
console.log(`\n${passed} passed, ${problems.length} problem(s)`);
process.exit(problems.length ? 1 : 0);
