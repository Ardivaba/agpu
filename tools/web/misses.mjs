// Why a web export misses shaders: runs it in headless Chromium with ?dumpmisses, which makes the runtime write the
// source of every shader it found no SPIR-V for, and saves those sources.
//   node tools/web/misses.mjs <export dir> --out <dir> [--frames 30] [--timeout 300]
// Compare them with the native player's text for the same shaders (the cache key is a hash of that text).
import fs from "node:fs";
import path from "node:path";
import { launch, serve } from "./browser.mjs";

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const dir = path.resolve(argv[0] || "."), out = path.resolve(opt("--out", "misses")), frames = +opt("--frames", "30"), timeout = +opt("--timeout", "300") * 1000;
const srv = await serve(dir);
const browser = await launch({ width: 640, height: 360, headless: true });
const page = await browser.newPage();
await page.goto(`${srv.url}/index.html?test=1&nohud=1&dumpmisses=1`);
const t0 = Date.now();
for (;;) {
  const s = await page.evaluate(() => ({ frame: window.__runner ? window.__runner.frame : -1, error: document.getElementById("error")?.textContent }));
  if (s.frame >= frames || s.error || Date.now() - t0 > timeout) break;
  await new Promise(r => setTimeout(r, 250));
}
const files = await page.evaluate(() => {
  const M = (window.__runner && window.__runner.Module) || window.__sgpuModule;
  if (!M) return [];
  const found = [];
  const walk = (d) => { for (const n of M.FS.readdir(d)) { if (n === "." || n === "..") continue; const p = d + "/" + n; const st = M.FS.stat(p);
    if (M.FS.isDir(st.mode)) walk(p); else if (n.endsWith(".miss.glsl")) found.push([n, new TextDecoder().decode(M.FS.readFile(p))]); } };
  try { walk("/game/.sgpu"); } catch (e) { }
  return found;
});
fs.mkdirSync(out, { recursive: true });
for (const [name, text] of files) fs.writeFileSync(path.join(out, name), text);
console.log(`${files.length} missed shader sources -> ${out}`);
await browser.close();
srv.close();
