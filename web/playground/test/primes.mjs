// The Prime finder demo against the REAL build (dist/), headless Chrome with WebGPU, port 8104: 75 s on the GPU and
// 75 s on the CPU with the readout's values recorded, the switch mid-ramp both ways, and every finder's counters
// checked against primes computed here. Screenshots at 10, 40 and 70 s of each side in test/shots-real/.
//   node test/primes.mjs [--root dist] [--seconds 75]
import puppeteer from "puppeteer-core";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "../tools/serve.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const root = path.resolve(opt("--root", path.join(here, "../dist")));
const SECONDS = +opt("--seconds", 75);
const shots = path.join(here, "shots-real");
fs.mkdirSync(shots, { recursive: true });
const CHROME = [process.env.SGPU_BROWSER, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/google-chrome"].filter(Boolean).find((p) => fs.existsSync(p));
const server = await serve({ root, port: 8104 });
const browser = await puppeteer.launch({ executablePath: CHROME, headless: "new", protocolTimeout: 600000,
  args: ["--enable-unsafe-webgpu", "--ignore-gpu-blocklist", "--enable-gpu", "--window-size=1280,800", "--disable-background-timer-throttling", "--disable-renderer-backgrounding"], defaultViewport: { width: 1280, height: 800 } });
const page = await browser.newPage();
const problems = []; let passed = 0; const logs = [];
page.on("pageerror", (e) => problems.push("page error: " + e.message));
page.on("console", (m) => { const t = m.text(); logs.push(`[${m.type()}] ${t}`); if (/device lost|loop went around/i.test(t)) problems.push("console: " + t.slice(0, 200)); else if (m.type() === "error" && !/favicon/.test(t)) problems.push("console error: " + t.slice(0, 300)); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const check = (ok, what) => { if (ok) { passed++; console.log("  ok: " + what); } else { problems.push("FAILED: " + what); console.log("  FAILED: " + what); } };
const until = async (fn, what, ms = 30000, ...args) => { try { await page.waitForFunction(fn, { timeout: ms, polling: 200 }, ...args); passed++; console.log("  ok: " + what); return true; } catch { problems.push("FAILED (timeout): " + what); console.log("  FAILED (timeout): " + what); return false; } };
const last = () => page.evaluate(() => window.__playground.usage.samples.at(-1) || null);
const isPrime = (n) => { if (n < 2 || n % 2 === 0) return n === 2; for (let k = 3; k * k <= n; k += 2) if (n % k === 0) return false; return true; };
// every finder's Tested / Primes / Largest against the primes of its block, computed here
async function verify(side) {
  const dump = (await page.evaluate(async () => (await window.__playground.game.componentsNow()).filter((c) => c.type === "PrimeFinder").map((c) => [c.Block, c.Tested, c.Primes, c.Largest])));
  let wrong = 0, primes = 0;
  for (const [block, tested, found, largest] of dump) {
    const PER = 1000, first = 1000001 + 2000 * block, pre = [0];
    for (let i = 0; i < PER; i++) pre.push(pre[i] + (isPrime(first + 2 * i) ? 1 : 0));
    const want = Math.floor(tested / PER) * pre[PER] + pre[tested % PER];
    let big = 0; for (let i = (tested >= PER ? PER : tested) - 1; i >= 0; i--) if (pre[i + 1] > pre[i]) { big = first + 2 * i; break; }
    if (found !== want || largest !== big) { if (wrong++ < 3) console.log(`    block ${block}: tested ${tested}, primes ${found} (want ${want}), largest ${largest} (want ${big})`); }
    primes += found;
  }
  check(dump.length === 4096 && wrong === 0, `${side}: the counters of all ${dump.length} finders are right: ${primes} primes found, every one a prime (${wrong} wrong)`);
}
// run one side for SECONDS of its ramp, with screenshots; returns the samples
async function runSide(side) {
  await until((k) => { const s = window.__playground.usage.samples.at(-1); return s && s.kind === k && (s.phase === "ramp") && s.elapsed < 8; }, `${side}: the ramp starts`, 40000, side);
  const start = await page.evaluate(() => window.__playground.usage.samples.at(-1).t);
  const marks = [10, 40, 70].filter((m) => m < SECONDS);
  for (;;) {
    const s = await last();
    if (!s || s.kind !== side) { await sleep(300); continue; }
    if (marks.length && s.elapsed >= marks[0]) { const m = marks.shift(); await page.screenshot({ path: path.join(shots, `primes-${side}-${m}s.png`) }); console.log(`    ${side} at ${m} s: load ${(s.load * 100).toFixed(0)} %, ${Math.round(s.testsPerSec)} tests/s, ${s.fps.toFixed(0)} fps, frame ${s.frameMs.toFixed(1)} ms, cpu ${s.cpuMs.toFixed(1)} ms, gpu ${s.gpuMs == null ? "n/a" : s.gpuMs.toFixed(1) + " ms"}, work ${s.work.toFixed(0)} of ${s.full.toFixed(0)}`); }
    if (s.elapsed >= SECONDS) break;
    await sleep(400);
  }
  const samples = (await page.evaluate((t) => window.__playground.usage.samples.filter((s) => s.t >= t), start)).filter((s) => s.kind === side);
  console.log("    game.stats(): " + JSON.stringify(await page.evaluate(() => window.__playground.game.stats())));
  if (side === "gpu") check(samples.some((s) => s.gpuMs > 1), "gpu: the readout has the GPU's ms per frame (the engine's timestamps)");
  const at = (lo, hi) => { const x = samples.filter((s) => s.phase !== "measuring" && s.load >= lo && s.load <= hi); return x.reduce((a, s) => a + s.testsPerSec, 0) / Math.max(1, x.length); };
  const early = at(0.1, 0.3), late = at(0.7, 0.9), full = samples.filter((s) => s.phase === "full");
  check(late > early * 2, `${side}: numbers tested per second rises with the ramp (${Math.round(early)} at 10-30 %, ${Math.round(late)} at 70-90 %)`);
  const worst = Math.max(...samples.filter((s) => s.phase !== "measuring").map((s) => s.frameMs));
  check(worst < 150, `${side}: frames stay under the safety target's reach (slowest ${worst.toFixed(0)} ms per frame on a half-second average)`);
  if (full.length) { const f = full.slice(-10); const avg = (k) => f.reduce((a, s) => a + (s[k] || 0), 0) / f.length;
    console.log(`    ${side} AT FULL LOAD: ${Math.round(avg("testsPerSec"))} tests/s, ${avg("fps").toFixed(1)} fps, frame ${avg("frameMs").toFixed(1)} ms, cpu ${avg("cpuMs").toFixed(1)} ms, gpu ${f[0].gpuMs == null ? "n/a" : avg("gpuMs").toFixed(1) + " ms"}, work per finder ${avg("work").toFixed(0)}`);
    results[side] = { testsPerSec: Math.round(avg("testsPerSec")), fps: +avg("fps").toFixed(1), frameMs: +avg("frameMs").toFixed(1), cpuMs: +avg("cpuMs").toFixed(1), gpuMs: f[0].gpuMs == null ? null : +avg("gpuMs").toFixed(1), work: Math.round(avg("work")) }; }
  else check(false, `${side}: the ramp reached full load`);
  results[side + "Samples"] = samples.map((s) => ({ t: +s.t.toFixed(1), load: +s.load.toFixed(3), phase: s.phase, testsPerSec: Math.round(s.testsPerSec), fps: +s.fps.toFixed(1), frameMs: +s.frameMs.toFixed(1), cpuMs: +s.cpuMs.toFixed(2), gpuMs: s.gpuMs == null ? null : +s.gpuMs.toFixed(2), work: Math.round(s.work), full: Math.round(s.full) }));
  await verify(side);
}
const results = {};
const flip = async (base) => { await page.evaluate(() => window.__playground.openCode(true)); await page.click(`#switch [data-base="${base}"]`); };
try {
  await page.goto(server.url + "/?demo=primes", { waitUntil: "load" });
  await page.evaluate(() => localStorage.clear());
  const t0 = Date.now();
  await page.goto(server.url + "/?demo=primes", { waitUntil: "load" });
  if (!(await until(() => window.__playground && !document.body.classList.contains("booting"), "the Prime finder demo starts on the real engine", 180000))) throw new Error("no start");
  console.log(`    started in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  check(await page.evaluate(() => !window.__playground.game.mock && window.__playground.game.sources().join() === "Code/PrimeFinder.gs"), "real engine, the demo's own project");
  await page.evaluate(() => window.__playground.openCode(true));
  await runSide("gpu");
  await flip("CpuComponent");
  await runSide("cpu");
  // the switch mid-ramp, both ways
  await flip("GpuComponent");
  await until(() => { const s = window.__playground.usage.samples.at(-1); return s.kind === "gpu" && s.phase === "ramp" && s.elapsed > 12; }, "back on the GPU, 12 s into a new ramp", 60000);
  const g = await last();
  await flip("CpuComponent");
  await until(() => { const s = window.__playground.usage.samples.at(-1); return s.kind === "cpu" && s.phase === "ramp" && s.elapsed > 12; }, "switched to the CPU mid-ramp: a new ramp runs there", 60000);
  const c = await last();
  check(c.load < 0.4 && c.testsPerSec > 0, `mid-ramp GPU -> CPU: load restarted (${(c.load * 100).toFixed(0)} %), ${Math.round(c.testsPerSec)} tests/s (GPU had ${Math.round(g.testsPerSec)} at ${(g.load * 100).toFixed(0)} %)`);
  await page.screenshot({ path: path.join(shots, "primes-switch-mid-ramp.png") });
  await flip("GpuComponent");
  await until(() => { const s = window.__playground.usage.samples.at(-1); return s.kind === "gpu" && s.phase === "ramp" && s.elapsed > 5; }, "switched to the GPU mid-ramp: a new ramp runs there", 60000);
  await verify("gpu after the switches");
  check(await page.evaluate(() => document.getElementById("game-error").hidden && !window.__playground.game.stopped), "the game is running, no error shown");
} catch (e) { problems.push("the test stopped: " + (e && e.message || e)); await page.screenshot({ path: path.join(shots, "primes-_stopped.png") }).catch(() => {}); }
fs.writeFileSync(path.join(shots, "primes-console.log"), logs.join("\n"));
fs.writeFileSync(path.join(shots, "primes-samples.json"), JSON.stringify(results, null, 1));
await browser.close(); server.close();
console.log(`\n${passed} checks passed, ${problems.length} problem(s)`);
for (const p of problems) console.log("  " + p);
process.exit(problems.length ? 1 : 0);
