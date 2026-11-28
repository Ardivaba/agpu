// Builds glslang's standalone compiler (the command-line tool, the version of the native binary: 16.6.0 sources in
// .toolchain/glslang-src) to WebAssembly: web/build/glslang/glslang.js + glslang.wasm.
//   node tools/web/build-glslang.mjs [--out DIR] [--clean] [-v]
// The web playground runs it in the page for the runtime's own glslang command lines (web/js/tools.js: one
// instance, its memory put back before every run, so each main() starts as in a new process).
// No SPIRV-Tools optimizer (ENABLE_OPT=0) and no HLSL front end: `-O` runs fail, which the runtime takes as "keep the
// plain module" (src/core/compile.c), and physics kernels (HLSL, dxc) always come from the exported cache.
// No cmake: the sources are compiled directly, as build.mjs does, so it works the same on Windows and macOS.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NATIVE, TOOLCHAIN, PY, emEnv, emTool } from "./emenv.mjs";

const argv = process.argv.slice(2);
const OUT = argv.includes("--out") ? path.resolve(argv[argv.indexOf("--out") + 1]) : path.join(NATIVE, "web", "build", "glslang");
const OBJ = path.join(OUT, "obj"), GEN = path.join(OUT, "gen");
const SRC = path.join(TOOLCHAIN, "glslang-src");
const verbose = argv.includes("-v");
if (!fs.existsSync(path.join(SRC, "StandAlone", "StandAlone.cpp"))) { console.error("glslang sources missing: run node tools/fetch-toolchain.mjs --web"); process.exit(1); }
if (argv.includes("--clean")) fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OBJ, { recursive: true });
fs.mkdirSync(path.join(GEN, "glslang"), { recursive: true });

// the two generated headers cmake would make
const py = (script, args) => { const r = spawnSync(PY, [path.join(SRC, script), ...args], { env: emEnv, encoding: "utf8", windowsHide: true }); if (r.status !== 0) { console.error(`${script} failed\n${r.stdout}${r.stderr}`); process.exit(1); } };
if (!fs.existsSync(path.join(GEN, "glslang", "build_info.h")))
  py("build_info.py", [SRC, "-i", path.join(SRC, "build_info.h.tmpl"), "-o", path.join(GEN, "glslang", "build_info.h")]);
if (!fs.existsSync(path.join(GEN, "glslang", "glsl_intrinsic_header.h")))
  py("gen_extension_headers.py", ["-i", path.join(SRC, "glslang", "ExtensionHeaders"), "-o", path.join(GEN, "glslang", "glsl_intrinsic_header.h")]);

const cpp = (dir) => fs.readdirSync(path.join(SRC, dir)).filter(f => f.endsWith(".cpp")).map(f => path.join(SRC, dir, f));
const sources = [
  ...cpp("glslang/MachineIndependent"), ...cpp("glslang/MachineIndependent/preprocessor"), ...cpp("glslang/GenericCodeGen"),
  ...cpp("glslang/ResourceLimits"), path.join(SRC, "glslang", "OSDependent", "Unix", "ossource.cpp"),
  ...cpp("SPIRV"), path.join(SRC, "StandAlone", "StandAlone.cpp"),
  path.join(NATIVE, "web", "glslang", "warm.cpp"),   // sgpu_glslang_warm: the built-in tables, built once (see the file)
];
const objOf = (src) => path.join(OBJ, (src.startsWith(SRC) ? path.relative(SRC, src) : "sgpu_" + path.basename(src)).replace(/[\\/]/g, "_").replace(/\.cpp$/, ".o"));
const CFLAGS = ["-std=c++17", "-O2", "-DENABLE_OPT=0", "-DENABLE_SPIRV=1", "-DNDEBUG", "-fno-exceptions", "-fno-rtti", "-w",
  "-I" + SRC, "-I" + GEN, "-I" + path.join(SRC, "External")];

function run(tool, args) {
  return new Promise((resolve) => {
    if (verbose) console.log(tool, args.join(" "));
    const p = spawn(PY, [emTool(tool), ...args], { env: emEnv, windowsHide: true });
    let out = "";
    p.stdout.on("data", d => out += d); p.stderr.on("data", d => out += d);
    p.on("close", code => resolve({ code, out }));
  });
}
const t0 = Date.now();
const jobs = sources.map(src => ({ src, obj: objOf(src) }))
  .filter(j => !fs.existsSync(j.obj) || fs.statSync(j.obj).mtimeMs < fs.statSync(j.src).mtimeMs);
let next = 0, failed = false;
await Promise.all(Array.from({ length: Math.max(1, Math.min(os.cpus().length, 12)) }, async () => {
  while (next < jobs.length) {
    const j = jobs[next++];
    const r = await run("em++", ["-c", j.src, "-o", j.obj, ...CFLAGS]);
    if (r.code !== 0) { failed = true; console.error(`FAILED ${j.src}\n${r.out}`); }
  }
}));
if (failed) process.exit(1);
console.log(`glslang: compiled ${jobs.length} files in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
const objs = sources.map(objOf);
// _sbrk, stackSave/stackRestore: tools.js runs main() many times in one instance by putting the memory back as it was
// before the first run (the factory is asynchronous, a process call from C is not, so instances can't be made per run).
const r = await run("em++", [...objs, "-o", path.join(OUT, "glslang.js"), "-O2", "-fno-exceptions",
  "-sMODULARIZE", "-sEXPORT_ES6", "-sEXPORT_NAME=createGlslang", "-sENVIRONMENT=web,node",
  "-sALLOW_MEMORY_GROWTH", "-sINITIAL_MEMORY=32MB", "-sSTACK_SIZE=4MB", "-sFORCE_FILESYSTEM", "-sINVOKE_RUN=0", "-sEXIT_RUNTIME=0",
  "-sEXPORTED_FUNCTIONS=_main,_sbrk,_fflush,_sgpu_glslang_warm", "-sEXPORTED_RUNTIME_METHODS=FS,callMain,stackSave,stackRestore,HEAPU8"]);
const out = r.out.split("\n").filter(l => l.trim() && !/INFO/.test(l)).join("\n");
if (r.code !== 0) { console.error(`glslang: link failed\n${out}`); process.exit(1); }
if (out) console.log(out);
console.log(`-> ${path.join(OUT, "glslang.js")} (+ glslang.wasm, ${(fs.statSync(path.join(OUT, "glslang.wasm")).size / 1048576).toFixed(1)} MB) in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
