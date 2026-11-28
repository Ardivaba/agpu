// Compiles WGSL files in headless Chromium's WebGPU (Tint) and reports errors: the browser's own verdict on what
// spvweb + naga wrote.   node tools/web/wgsl-check.mjs <dir|file>... [--verbose]
import fs from "node:fs";
import path from "node:path";
import { launch, serve } from "./browser.mjs";

const args = process.argv.slice(2);
const verbose = args.includes("--verbose");
const files = [];
for (const p of args.filter(a => !a.startsWith("--"))) {
  if (fs.statSync(p).isDirectory()) for (const f of fs.readdirSync(p)) { if (f.endsWith(".wgsl")) files.push(path.join(p, f)); }
  else files.push(p);
}
const srv = await serve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, "$1")), { extra: { "/blank.html": process.argv[1] } });
const browser = await launch();
const page = await browser.newPage();
await page.goto(`${srv.url}/blank.html`).catch(() => {});
await page.setContent("<p>wgsl-check</p>");
const setup = await page.evaluate(async () => {
  const a = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
  const req = ["subgroups", "shader-f16", "float32-filterable", "float32-blendable", "texture-formats-tier2"].filter(f => a.features.has(f));
  const limits = {};
  for (const k of ["maxStorageBuffersPerShaderStage", "maxStorageBufferBindingSize", "maxBufferSize", "maxBindingsPerBindGroup", "maxSampledTexturesPerShaderStage", "maxStorageTexturesPerShaderStage", "maxComputeWorkgroupStorageSize", "maxComputeInvocationsPerWorkgroup"]) limits[k] = a.limits[k];
  window.dev = await a.requestDevice({ requiredFeatures: req, requiredLimits: limits });
  return req.join(" ");
});
console.log(`features: ${setup}`);
let ok = 0;
const errs = new Map();
for (const f of files) {
  const full = fs.readFileSync(f, "utf8");
  const r = [];
  for (const code of full.split("\n//@@NODEPTH\n")) r.push(...await page.evaluate(async (code) => {
    dev.pushErrorScope("validation");
    const m = dev.createShaderModule({ code });
    const info = await m.getCompilationInfo();
    const e = await dev.popErrorScope();
    const msgs = info.messages.filter(x => x.type === "error").map(x => `${x.lineNum}:${x.linePos} ${x.message}`);
    if (msgs.length) for (const x of info.messages) if (x.type !== "error") msgs.push(`  (${x.type}) ${x.lineNum}:${x.linePos} ${x.message}`);
    if (e && !msgs.length) msgs.push(e.message);
    return msgs;
  }, code));
  if (!r.length) { ok++; continue; }
  if (verbose) console.log(`${path.basename(f)}: ${r.join("\n  ")}`);
  const key = r[0].replace(/^\d+:\d+ /, "").replace(/'[^']*'/g, "'X'").replace(/\d+/g, "N").slice(0, 150);
  if (!errs.has(key)) errs.set(key, []);
  errs.get(key).push(path.basename(f));
}
console.log(`${ok}/${files.length} compile in the browser`);
for (const [k, v] of [...errs].sort((a, b) => b[1].length - a[1].length)) console.log(`${v.length}  ${k}   e.g. ${v.slice(0, 3).join(" ")}`);
await browser.close();
srv.close();
