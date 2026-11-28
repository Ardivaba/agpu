// Smoke test of a deployed playground in headless Chrome: node test/live.mjs [url]
import puppeteer from "puppeteer-core";
const url = process.argv[2] || "https://sgpucpu.web.app/";
const browser = await puppeteer.launch({ executablePath: process.env.SGPU_BROWSER || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: "new",
  args: ["--enable-unsafe-webgpu", "--ignore-gpu-blocklist", "--enable-gpu", "--window-size=1280,800"], defaultViewport: { width: 1280, height: 800 } });
const page = await browser.newPage();
const errors = [];
page.on("pageerror", e => errors.push(e.message));
page.on("console", m => { if (m.type() === "error" && !/favicon/.test(m.text())) errors.push(m.text().slice(0, 200)); });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let ok = true;
try {
  const t0 = Date.now();
  await page.goto(url, { waitUntil: "load" });
  await page.waitForFunction(() => (window.__playground && !document.body.classList.contains("booting")) || !document.getElementById("blocked").hidden, { timeout: 180000 });
  console.log(`started in ${((Date.now() - t0) / 1000).toFixed(1)} s, mock: ${await page.evaluate(() => !!window.__playground.game.mock)}`);
  const value = (type, field) => page.evaluate(async (type, field) => ((await window.__playground.game.componentsNow()).find(c => c.type === type) || {})[field], type, field);
  const a = await value("Spinner", "Spun"); await sleep(1000); const b = await value("Spinner", "Spun");
  console.log(`CPU Spinner.Spun ${a} -> ${b}`, b > a ? "ok" : "FAILED"); ok &&= b > a;
  await page.evaluate(() => { const pg = window.__playground; pg.openCode(true); pg.showFile("Code/Bouncer.gs"); pg.editor.replace("GpuComponent", "CpuComponent"); pg.save(); });
  await page.waitForFunction(() => /reloaded/.test(document.getElementById("file-state").textContent), { timeout: 60000 });
  const head = await page.$eval("#out-head", e => e.textContent).catch(() => "");
  console.log("Bouncer -> CpuComponent reloaded; pane:", head.slice(0, 60));
  await sleep(800); await page.screenshot({ path: process.argv[3] || "test/shots-real/live.png" });
} catch (e) { ok = false; console.log("FAILED: " + e.message); }
console.log(errors.length ? "errors:\n" + errors.join("\n") : "no page errors");
await browser.close();
process.exit(ok && !errors.length ? 0 : 1);
