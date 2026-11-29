// node check.mjs <dir with *.wgsl> [names...]: createComputePipeline (auto layout) on each WGSL in headless Chrome, report errors
import fs from "node:fs"; import path from "node:path";
const { launch, serve } = await import("/Users/ardivaba/workspace/agpu/tools/web/browser.mjs");
const [dir, ...names] = process.argv.slice(2);
const files = (names.length ? names.map(n => n.endsWith(".wgsl") ? n : n + ".wgsl") : fs.readdirSync(dir).filter(f => f.endsWith(".wgsl")));
const srv = await serve('/private/tmp/claude-501/-Users-ardivaba-sgpu-public/89eb7c67-14ce-43bd-8d28-1612ca524663/scratchpad/wgh');
const browser = await launch({ headless: true, protocolTimeout: 20 * 60 * 1000 });
const page = await browser.newPage();
await page.goto(srv.url + "/index.html");
for (const f of files) {
  let code = fs.readFileSync(path.join(dir, f), "utf8");
  code = code.split("\n//@@NODEPTH")[0];
  const stage = /\/\/@ stage (\w+)/.exec(code)?.[1] || "compute";
  const t0 = Date.now();
  const r = await page.evaluate(async (code, stage) => {
    const ad = await navigator.gpu.requestAdapter(); const dev = await ad.requestDevice({ requiredFeatures: [...ad.features].filter(f => ['subgroups','shader-f16','timestamp-query'].includes(f)), requiredLimits: { maxStorageBuffersPerShaderStage: ad.limits.maxStorageBuffersPerShaderStage, maxComputeWorkgroupStorageSize: ad.limits.maxComputeWorkgroupStorageSize } });
    const msgs = [];
    dev.pushErrorScope("validation"); dev.pushErrorScope("internal");
    const mod = dev.createShaderModule({ code });
    const info = await mod.getCompilationInfo(); for (const m of info.messages) if (m.type === "error") msgs.push("compile: " + m.message.slice(0, 200));
    try { if (stage === "compute") await dev.createComputePipelineAsync({ layout: "auto", compute: { module: mod } }); }
    catch (e) { msgs.push("pipeline: " + String(e.message).slice(0, 300)); }
    const e1 = await dev.popErrorScope(), e2 = await dev.popErrorScope();
    if (e1) msgs.push("internal: " + e1.message.slice(0, 300)); if (e2) msgs.push("validation: " + e2.message.slice(0, 300));
    dev.destroy();
    return msgs;
  }, code, stage);
  console.log(f, stage, `${((Date.now() - t0) / 1000).toFixed(1)}s`, r.length ? "FAIL " + r.join(" || ") : "ok");
}
await browser.close(); srv.close();
