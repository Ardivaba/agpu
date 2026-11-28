// A new deploy and a browser that cached the old one. Two builds of the site (the second with --stamp, so its page
// differs), served with the Cache-Control headers tools/web/deploy.mjs gives Firebase (scripts, wasm and data
// immutable for a year; everything else no-cache), one browser profile throughout. Mock engine (the check is the
// page's, not the engine's), headless Chrome, port 8104.
//   node test/update.mjs --a <build 1> --b <build 2>
import puppeteer from "puppeteer-core";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { serve } from "../tools/serve.mjs";

const argv = process.argv.slice(2);
const opt = (n) => path.resolve(argv[argv.indexOf(n) + 1]);
const A = opt("--a"), B = opt("--b");
const version = (d) => JSON.parse(fs.readFileSync(path.join(d, "version.json"), "utf8")).build;
if (version(A) === version(B)) { console.error("the two builds have the same version"); process.exit(1); }
let root = A;
const requests = [];
const IMMUTABLE = /\.(js|mjs|wasm|gz|bin|spv|wgsl|png|jpg|ttf|otf|wav|mp3|ogg|glb|data)$/;
const server = await serve({ root: () => root, port: 8104, cache: (u) => { requests.push(u); return /^\/(manifest|version|net|firebase)\.json$/.test(u) ? "no-cache" : IMMUTABLE.test(u) ? "public, max-age=31536000, immutable" : "no-cache"; } });
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "sgpu-playground-profile-"));
const CHROME = [process.env.SGPU_BROWSER, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/google-chrome"].filter(Boolean).find((p) => fs.existsSync(p));
const browser = await puppeteer.launch({ executablePath: CHROME, headless: "new", userDataDir: profile, defaultViewport: { width: 1280, height: 800 } });
const page = await browser.newPage();
const problems = []; let passed = 0;
const check = (ok, what) => { if (ok) { passed++; console.log("  ok: " + what); } else { problems.push(what); console.log("  FAILED: " + what); } };
const started = () => page.waitForFunction(() => window.__playground && !document.body.classList.contains("booting"), { timeout: 30000 });
const ver = () => page.evaluate(() => window.SGPU_PLAYGROUND.version);
try {
  await page.goto(server.url + "/?mock", { waitUntil: "load" }); await started();
  check((await ver()) === version(A), "the first build is loaded: " + version(A));
  // every URL the page asked for that is served immutable must be versioned: under pg/<hash>/ or with ?v=
  const pinned = [...new Set(requests)].filter((u) => IMMUTABLE.test(u) && !/^\/pg\/[0-9a-f]{12}\//.test(u));
  check(pinned.length === 0, "every immutable URL of the page is under its content-hashed folder" + (pinned.length ? ": NOT " + pinned.join(", ") : ""));

  // 1. an untouched page, a new deploy: it reloads by itself into the new build, past its cache
  root = B;
  await new Promise((r) => setTimeout(r, 5500));   // the page asks at most every 5 s
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.waitForFunction((v) => window.SGPU_PLAYGROUND && window.SGPU_PLAYGROUND.version === v && window.__playground && !document.body.classList.contains("booting"), { timeout: 30000 }, version(B)).then(() => check(true, "untouched page: reloaded into the new build " + version(B)), () => check(false, "untouched page reloads into the new build"));
  check(await page.evaluate(() => [...document.scripts].some((s) => /pg\/[0-9a-f]{12}\/app\.js/.test(s.src)) && performance.getEntriesByType("resource").every((r) => !/\/pg\//.test(r.name) || r.name.includes(document.querySelector('script[type="module"]').src.split("/pg/")[1].split("/")[0]))), "and everything it loaded is the new build's");

  // 2. a page with a saved edit and an unsaved one, a new deploy (back to the first build): a bar, no reload
  await page.evaluate(() => { const pg = window.__playground; pg.openCode(true); pg.showFile("Code/Spinner.gs"); pg.editor.replace("= 90;", "= 91;"); pg.save(); pg.editor.replace("= 91;", "= 92;"); });
  await new Promise((r) => setTimeout(r, 1500));
  root = A;
  await new Promise((r) => setTimeout(r, 5500));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.waitForSelector("#version-bar", { timeout: 15000 }).then(() => check(true, "edited page: the bar offers the reload"), () => check(false, "edited page shows the bar"));
  check((await ver()) === version(B) && await page.evaluate(() => window.__playground.editor.text().includes("= 92;")), "and nothing was reloaded: the unsaved edit is still in the editor");
  page.on("dialog", (d) => d.accept());
  await page.click("#version-bar button.primary");
  await page.waitForFunction((v) => window.SGPU_PLAYGROUND && window.SGPU_PLAYGROUND.version === v && window.__playground && !document.body.classList.contains("booting"), { timeout: 30000 }, version(A)).then(() => check(true, "Reload loads the other build"), () => check(false, "Reload loads the other build"));
  check(await page.evaluate(() => window.__playground.S.saved.get("Code/Spinner.gs").includes("= 91;")), "the saved project survived the reload");

  // 3. a returning visitor who never edited gets the new default files; one who did keeps theirs
  check(await page.evaluate(() => { const s = JSON.parse(localStorage.getItem("sgpu-playground:v1:mock")); return !!s.files && !!s.base; }), "an edited project is stored with the mark of the defaults it started from");
  await page.evaluate(() => { localStorage.clear(); }); await page.reload({ waitUntil: "load" }); await started();
  await new Promise((r) => setTimeout(r, 800));
  check(await page.evaluate(() => JSON.parse(localStorage.getItem("sgpu-playground:v1:mock")).files === null), "an untouched project is not stored at all: the next visit gets whatever the deploy has");
} catch (e) { problems.push("stopped: " + (e && e.message || e)); }
await browser.close(); server.close();
fs.rmSync(profile, { recursive: true, force: true });
console.log(`\n${passed} checks passed, ${problems.length} problem(s)`); for (const p of problems) console.log("  " + p);
process.exit(problems.length ? 1 : 0);
