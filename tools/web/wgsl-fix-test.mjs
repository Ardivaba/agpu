// Applies fixUniformity to WGSL files with the browser's compiler: node tools/web/wgsl-fix-test.mjs <files...>
import fs from "node:fs";
import path from "node:path";
import { launch, serve } from "./browser.mjs";
import { fixUniformity } from "../../web/spvweb/uniformity.js";
const files = process.argv.slice(2);
const srv = await serve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, "$1")));
const browser = await launch();
const page = await browser.newPage();
await page.goto(`${srv.url}/package.json`).catch(() => {});
await page.setContent("<p>fix</p>");
await page.evaluate(async () => {
  const a = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
  const req = ["subgroups", "shader-f16", "float32-filterable", "float32-blendable", "texture-formats-tier2"].filter(f => a.features.has(f));
  const limits = {};
  for (const k in a.limits) if (typeof a.limits[k] === "number") limits[k] = a.limits[k];
  window.dev = await a.requestDevice({ requiredFeatures: req, requiredLimits: limits });
  window.mods = [];
});
const compile = (code) => page.evaluate(async (code) => {
  const m = dev.createShaderModule({ code });
  mods.push(m);
  const info = await m.getCompilationInfo();
  return info.messages.map(x => ({ type: x.type, lineNum: x.lineNum, linePos: x.linePos, message: x.message }));
}, code);
for (const f of files) {
  const r = await fixUniformity(fs.readFileSync(f, "utf8"), compile);
  console.log(`${path.basename(f)}: ${r.ok ? "ok" : "FAILED " + r.error} after ${r.fixes} fixes`);
}
await browser.close();
srv.close();
