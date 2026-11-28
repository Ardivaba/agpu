// Precompiles the GPU physics kernels (HLSL -> SPIR-V with dxc) for web exports on machines whose native build has no
// sgpu-shaders folder (macOS: the native runtime compiles them on first use into the user's cache instead).
//   node tools/web/kernels.mjs [--out DIR] [--force]      -> DIR/physics/<Kernel>.spv (default web/build/sgpu-shaders)
// export.mjs looks in web/build/sgpu-shaders after the native folders (or --kernels DIR).
// The dxc arguments are those of shaders/physics/build.mjs (and src/core/compile.c sg_compile_hlsl).
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { KERNELS } from "../../shaders/physics/build.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const NATIVE = path.resolve(here, "..", "..");
const argv = process.argv.slice(2);
const OUT = path.join(argv.includes("--out") ? path.resolve(argv[argv.indexOf("--out") + 1]) : path.join(NATIVE, "web", "build", "sgpu-shaders"), "physics");
const HLSL = path.join(NATIVE, "shaders", "physics");
const DXC = process.env.SGPU_DXC || path.join(NATIVE, ".toolchain", "dxc", "bin", "x64", process.platform === "win32" ? "dxc.exe" : "dxc");
if (!fs.existsSync(DXC)) { console.error(`dxc not found at ${DXC} (set SGPU_DXC)`); process.exit(1); }
fs.mkdirSync(OUT, { recursive: true });
const newest = Math.max(...fs.readdirSync(HLSL).filter(f => /\.(hlsl|hlsli|h)$/.test(f)).map(f => fs.statSync(path.join(HLSL, f)).mtimeMs));
const todo = KERNELS.filter(k => { const spv = path.join(OUT, k + ".spv"); return argv.includes("--force") || !fs.existsSync(spv) || fs.statSync(spv).mtimeMs < newest; });
const t0 = Date.now();
let failed = 0, next = 0;
await Promise.all(Array.from({ length: Math.min(+process.env.SGPU_JOBS || os.cpus().length, todo.length) }, async () => {
  while (next < todo.length) {
    const k = todo[next++], spv = path.join(OUT, k + ".spv");
    const r = await new Promise((resolve) => {
      const p = spawn(DXC, ["-spirv", "-fspv-target-env=vulkan1.3", "-HV", "2021", "-O3", "-T", "cs_6_6", "-E", k, "-I", HLSL, "-Fo", spv + ".tmp", path.join(HLSL, "physics.hlsl")], { windowsHide: true });
      let out = "";
      p.stdout.on("data", d => out += d); p.stderr.on("data", d => out += d);
      p.on("error", e => resolve({ code: -1, out: String(e) })); p.on("close", code => resolve({ code, out }));
    });
    if (r.code !== 0) { failed++; console.error(`${k}:\n${r.out}`); fs.rmSync(spv + ".tmp", { force: true }); continue; }
    fs.renameSync(spv + ".tmp", spv);
  }
}));
if (failed) { console.error(`physics kernels: ${failed} failed`); process.exit(1); }
console.log(`physics kernels: ${todo.length}/${KERNELS.length} compiled in ${((Date.now() - t0) / 1000).toFixed(1)} s -> ${OUT}`);
