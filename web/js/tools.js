// The page's compilers for the runtime's development mode (the web playground): what Module.sgpuTools.run is made of.
//   import { loadGlslang } from "./js/tools.js";
//   const glslang = await loadGlslang(base + "glslang/");      // glslang.js + glslang.wasm (tools/web/build-glslang.mjs)
//   glslang.run(argv, FS) -> { code, output }                  // synchronous; FS: the runtime's file system (Module.FS)
// glslang here is the standalone command-line compiler built to WebAssembly, so the runtime's own command lines work
// as they are ("glslang -V --target-env vulkan1.3 -S comp -o out.spv in.comp", src/core/compile.c). It has its own
// virtual file system: the files a command names (and the folders of -I) are copied in before the run and the -o file
// is copied back after it.
// One instance serves every run. A command-line tool leaves its globals as main() left them, so before each run the
// instance's memory is put back as it was before the first one (the heap's start included): every main() starts as in
// a new process. (An instance per run can't be made here: the runtime calls from C and can't wait for a promise.)
// No SPIRV-Tools optimizer is built in: an -O run fails at once, which the runtime takes as "keep the plain module".

const dirOf = (p) => { const i = p.lastIndexOf("/"); return i > 0 ? p.slice(0, i) : i === 0 ? "/" : ""; };

export async function loadGlslang(base, { query = "", wasmBinary = null } = {}) {
  const createGlslang = (await import(base + "glslang.js" + query)).default;
  let lines = [];
  const G = await createGlslang({
    locateFile: (f) => base + f + query,
    ...(wasmBinary ? { wasmBinary } : {}),
    noInitialRun: true,
    print: (s) => lines.push(s),
    printErr: (s) => lines.push(s),
  });
  // the built-in symbol tables of the versions and stages the runtime compiles, once (web/glslang/warm.cpp): they are
  // part of the memory every run starts from
  const warmT = performance.now();
  if (G._sgpu_glslang_warm) G._sgpu_glslang_warm();
  const warmMs = performance.now() - warmT;
  const top0 = G._sbrk(0), sp0 = G.stackSave();
  const snapshot = G.HEAPU8.slice(0, top0);
  const fresh = () => {
    const top = G._sbrk(0);
    G.HEAPU8.set(snapshot);
    if (top > top0) G.HEAPU8.fill(0, top0, top);   // what the last run allocated: zero again, as new memory is
    G.stackRestore(sp0);
  };
  const exists = (FS, p) => { try { return FS.analyzePath(p).exists; } catch { return false; } };
  const isFile = (FS, p) => { try { return FS.isFile(FS.stat(p).mode); } catch { return false; } };
  let runs = 0, ms = 0;

  function run(argv, FS) {
    const t0 = performance.now();
    const args = argv.slice(1);
    // -O needs the SPIRV-Tools optimizer, which this build leaves out
    if (args.includes("-O") || args.includes("-Os")) return { code: 1, output: "glslang (web): no optimizer in this build\n" };
    lines = [];
    fresh();
    const copied = [];
    let outPath = null;
    const put = (p) => { const d = dirOf(p); if (d) G.FS.mkdirTree(d); G.FS.writeFile(p, FS.readFile(p)); copied.push(p); };
    const putTree = (dir) => {
      let names;
      try { names = FS.readdir(dir); } catch { return; }
      for (const n of names) {
        if (n === "." || n === "..") continue;
        const p = dir.replace(/\/$/, "") + "/" + n;
        if (isFile(FS, p)) put(p); else putTree(p);
      }
    };
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === "-o") { outPath = args[++i]; const d = dirOf(outPath || ""); if (d) G.FS.mkdirTree(d); continue; }
      if (a.startsWith("-I")) { putTree(a.length > 2 ? a.slice(2) : args[++i]); continue; }
      if (a[0] !== "-" && isFile(FS, a)) put(a);
    }
    let code;
    try { code = G.callMain(args); }
    catch (e) {
      if (e && e.name === "ExitStatus") code = e.status;
      else { code = 1; lines.push("glslang (web): " + String(e && e.message || e)); }
    }
    try { G._fflush(0); } catch { }
    if (outPath && exists(G.FS, outPath)) {
      if (code === 0) { const d = dirOf(outPath); if (d) FS.mkdirTree(d); FS.writeFile(outPath, G.FS.readFile(outPath)); }
      try { G.FS.unlink(outPath); } catch { }
    }
    for (const p of copied) { try { G.FS.unlink(p); } catch { } }
    runs++; ms += performance.now() - t0;
    return { code: code | 0, output: lines.length ? lines.join("\n") + "\n" : "" };
  }
  return { run, warmMs, get stats() { return { runs, ms, warmMs }; } };
}

// Module.sgpuTools.run for a page: the runtime's command lines by the name of their program. FS: () => Module.FS.
export function processRunner({ glslang, FS }) {
  return (argv) => {
    const name = String(argv[0] || "").split(/[\\/]/).pop().replace(/\.exe$/i, "");
    if (name === "glslang" || name === "glslangValidator") return glslang.run(argv, FS());
    // dxc (physics kernels), c++ (native CPU components): not in a page. -1: "could not be started"
    return { code: -1, output: `${name}: not available in the page\n` };
  };
}
