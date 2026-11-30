#!/usr/bin/env node
// Precompiles every GPU physics kernel (one entry point of physics.hlsl each) to SPIR-V so shipped games never need
// DXC:  build/shaders/physics/<Entry>.spv, copied to build/sgpu-shaders/physics/.
//
//   node shaders/physics/build.mjs            compile changed kernels (all if any source changed)
//   node shaders/physics/build.mjs --force    recompile everything
//   node shaders/physics/build.mjs --no-copy  don't copy to build/sgpu-shaders
//
// The DXC arguments match src/core/compile.c (sg_compile_hlsl), which the runtime uses as the dev fallback.
// The entry list must match SGP_KERNELS in src/physics/physics.c (tests/physics checks it).
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const NATIVE = path.resolve(HERE, "..", "..");
const DXC = path.join(NATIVE, ".toolchain", "dxc", "bin", "x64", process.platform === "win32" ? "dxc.exe" : "dxc");
const OUT = path.join(NATIVE, "build", "shaders", "physics");
const SHIP = path.join(NATIVE, "build", "sgpu-shaders", "physics");
const SOURCE = path.join(HERE, "physics.hlsl");

export const KERNELS = [
  "CmdAppendHost", "QueryAppendHost", "CmdPrep", "CmdApply", "CmdWakeRegions", "CmdFinish",
  "ResetCounters", "BroadCount", "ScanBlocks", "ScanSums", "ScanAdd", "BroadScatter", "BroadPairs", "PairArgs",
  "Narrowphase", "IslandInit", "IslandHook", "IslandJump", "IslandMinSleep", "IslandApply", "IntegrateVelocitiesK", "IntegratePositionsK", "CcdClamp", "Finalize", "HashClear", "HashStoreK",
  "JacobiBodyList", "JacobiPrepare", "JacobiWarm", "JacobiSolve", "JacobiRestitution", "JacobiApply",
  "ColorRound", "ColorOverflow", "ColorArgs", "GsPrepare", "GsWarm", "GsSolve", "GsRestitution",
  "GsOverflowClear", "GsOverflowList", "GsOverflowApply", "ColorPropose",
  "JointRecolorClear", "JointColorRound", "JointColorFinish", "JointArgs", "JointWake", "JointSolveColor", "JointSolveOverflow",
  "QueryPrep", "QueryRun", "QueryFinish", "ExportTransforms", "QueryRunRay", "QueryRunCast", "QueryRunOverlap",
  "RagdollCommands", "RagdollTick", "RagdollTrack", "RagdollExport",
  "NarrowphasePrim", "NarrowphaseHull", "NarrowphaseMesh", "NarrowphaseVox", "CcdClampWeb",
  "EventClear", "EventContacts", "EventStops",
  "GsFusedBias", "GsFusedRelax", "GsFusedRestitution",
  "PairSort", "PairSortLocal", "EventClaim", "CmdApplyDet", "HashPack", "HashUnpack",
];

const args = new Set(process.argv.slice(2));

function run(cmd, argv) {
  return new Promise((resolve) => {
    const p = spawn(cmd, argv, { windowsHide: true });
    let out = "";
    p.stdout.on("data", d => out += d);
    p.stderr.on("data", d => out += d);
    p.on("error", e => resolve({ code: -1, out: String(e) }));
    p.on("close", code => resolve({ code, out }));
  });
}

async function main() {
  if (!fs.existsSync(DXC)) { console.error(`dxc not found at ${DXC}`); process.exit(1); }
  fs.mkdirSync(OUT, { recursive: true });
  const sources = fs.readdirSync(HERE).filter(f => /\.(hlsl|hlsli|h)$/.test(f)).map(f => path.join(HERE, f));
  const newest = Math.max(...sources.map(f => fs.statSync(f).mtimeMs), fs.statSync(fileURLToPath(import.meta.url)).mtimeMs);
  const todo = KERNELS.filter(k => {
    const spv = path.join(OUT, k + ".spv");
    return args.has("--force") || !fs.existsSync(spv) || fs.statSync(spv).mtimeMs < newest;
  });
  const t0 = Date.now();
  let failed = 0;
  let next = 0;
  const workers = Array.from({ length: Math.min(os.cpus().length, todo.length) }, async () => {
    while (next < todo.length) {
      const k = todo[next++];
      const spv = path.join(OUT, k + ".spv");
      const r = await run(DXC, ["-spirv", "-fspv-target-env=vulkan1.3", "-HV", "2021", "-O3", "-T", "cs_6_6", "-E", k,
        "-I", HERE, "-Fo", spv + ".tmp", SOURCE]);
      if (r.code !== 0) {
        failed++;
        console.error(`${k}:\n${r.out}`);
        try { fs.unlinkSync(spv + ".tmp"); } catch { }
        continue;
      }
      fs.renameSync(spv + ".tmp", spv);
      if (r.out.trim() && args.has("-v")) console.log(`${k}: ${r.out}`);
    }
  });
  await Promise.all(workers);
  if (failed) { console.error(`physics shaders: ${failed} kernel(s) failed`); process.exit(1); }
  if (!args.has("--no-copy")) {
    fs.mkdirSync(SHIP, { recursive: true });
    for (const k of KERNELS) fs.copyFileSync(path.join(OUT, k + ".spv"), path.join(SHIP, k + ".spv"));
  }
  console.log(`physics shaders: ${todo.length}/${KERNELS.length} compiled in ${((Date.now() - t0) / 1000).toFixed(1)}s` +
    (args.has("--no-copy") ? "" : ` → ${path.relative(NATIVE, SHIP)}`));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main().catch(e => { console.error(e); process.exit(1); });
