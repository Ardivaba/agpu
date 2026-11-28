// [demolition] Screenshots and a walk through the simple first screen: node test/simple-shot.mjs [--root dist-demolition]
import puppeteer from "puppeteer-core";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "../tools/serve.mjs";
const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2), opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const root = path.resolve(opt("--root", path.join(here, "../dist-demolition")));
const server = await serve({ root, port: 8107 });
const browser = await puppeteer.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: "new", protocolTimeout: 600000,
  args: ["--enable-unsafe-webgpu", "--ignore-gpu-blocklist", "--enable-gpu", "--disable-background-timer-throttling", "--disable-renderer-backgrounding"] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = []; let ok = true;
const check = (c, what) => { console.log((c ? "  ok: " : "  FAILED: ") + what); if (!c) ok = false; };
for (const [name, w, h, touch] of [["desktop", 1440, 900, false], ["phone", 390, 844, true]]) {
  const page = await browser.newPage();
  await page.setViewport({ width: w, height: h, deviceScaleFactor: touch ? 2 : 1, hasTouch: touch, isMobile: touch });
  page.on("pageerror", (e) => errors.push(name + ": " + e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/favicon/.test(m.text())) errors.push(name + ": " + m.text().slice(0, 200)); });
  await page.goto(server.url + "/?demo=demolition", { waitUntil: "load" });
  await page.evaluate(() => localStorage.clear());
  await page.goto(server.url + "/?demo=demolition", { waitUntil: "load" });
  await page.waitForFunction(() => window.__demolitionSimple && !document.body.classList.contains("booting"), { timeout: 240000 });
  await sleep(5000);
  await page.screenshot({ path: path.join(here, `shots-real/simple-${name}-1-first.png`) });
  check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name + ": no sideways scrolling");
  if (name === "desktop") {
    await page.evaluate(() => window.__demolitionSimple.blow()); await sleep(6000);
    await page.screenshot({ path: path.join(here, "shots-real/simple-desktop-2-gpu.png") });
    await page.waitForFunction(() => window.__playground.usage?.now?.settled || true, { timeout: 1000 }).catch(() => {});
    await sleep(14000);
    console.log("  verdict after GPU: " + await page.$eval(".ds-verdict", (e) => e.textContent));
    await page.evaluate(() => window.__demolitionSimple.choose("cpu")); await sleep(1500);
    check(await page.evaluate(() => window.__demolitionSimple.side === "cpu"), "switched to the processor");
    await page.evaluate(() => window.__demolitionSimple.blow()); await sleep(7000);
    await page.screenshot({ path: path.join(here, "shots-real/simple-desktop-3-cpu.png") });
    await sleep(14000);
    const v = await page.$eval(".ds-verdict", (e) => e.textContent);
    console.log("  verdict after both: " + v);
    check(/times faster|About the same/.test(v), "a verdict from this machine's own runs is shown");
    await page.screenshot({ path: path.join(here, "shots-real/simple-desktop-4-verdict.png") });
    await page.click(".ds-more"); await sleep(1200);
    check(await page.evaluate(() => !document.body.classList.contains("demo-simple") && getComputedStyle(document.getElementById("bar")).display !== "none"), "More shows the full playground");
    await page.screenshot({ path: path.join(here, "shots-real/simple-desktop-5-more.png") });
    await page.click("#demo-simple-back"); await sleep(800);
    check(await page.evaluate(() => document.body.classList.contains("demo-simple")), "Simple view comes back");
  }
  await page.close();
}
console.log(errors.length ? "errors:\n" + errors.join("\n") : "no page errors");
await browser.close(); server.close?.();
process.exit(ok && !errors.length ? 0 : 1);
