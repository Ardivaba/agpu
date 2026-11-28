// Smoke test of the deployed Demolition demo in headless Chrome: node test/live-demolition.mjs [url]
import puppeteer from "puppeteer-core";
const url = process.argv[2] || "https://sgpucpu.web.app/?demo=demolition";
const browser = await puppeteer.launch({ executablePath: process.env.SGPU_BROWSER || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: "new",
  args: ["--enable-unsafe-webgpu", "--ignore-gpu-blocklist", "--enable-gpu", "--window-size=1440,900"], defaultViewport: { width: 1440, height: 900 } });
const page = await browser.newPage();
const errors = [];
page.on("pageerror", e => errors.push(e.message));
page.on("console", m => { if (m.type() === "error" && !/favicon/.test(m.text())) errors.push(m.text().slice(0, 200)); });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let ok = true;
try {
  const t0 = Date.now();
  await page.goto(url, { waitUntil: "load" });
  await page.waitForFunction(() => (window.__playground && !document.body.classList.contains("booting")) || !document.getElementById("blocked").hidden, { timeout: 240000 });
  console.log(`started in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  await sleep(6000);
  const clicked = await page.evaluate(() => { const b = [...document.querySelectorAll("button")].find(x => /^Detonate$/.test(x.textContent.trim())); if (b) b.click(); return !!b; });
  console.log("Detonate button:", clicked ? "clicked" : "NOT FOUND"); ok &&= clicked;
  await sleep(7000);
  await page.screenshot({ path: process.argv[3] || "test/shots-real/live-demolition.png" });
  const text = await page.evaluate(() => document.body.innerText.match(/\d+ of \d+\s*\n?\s*pieces down[^\n]*/)?.[0] || "");
  console.log("readout:", text.replace(/\s+/g, " "));
} catch (e) { ok = false; console.log("FAILED: " + e.message); }
console.log(errors.length ? "errors:\n" + errors.join("\n") : "no page errors");
await browser.close();
process.exit(ok && !errors.length ? 0 : 1);
