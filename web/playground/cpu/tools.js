// tools.js — CPU components for the web runtime: Module.sgpuTools.cpu (web/playground/CONTRACT.md).
//
//   import { createCpuTools } from "./cpu/tools.js";
//   const game = await startGame({ canvas, tools: { gsc, cpu: createCpuTools() }, ... });
//
// The runtime (src/components/comp_cpu.c, the __EMSCRIPTEN__ part) hands over the project's CPU-side source, the
// text native compiles as game.cpp; it is translated to JavaScript here (translate.js), run against lib.js on the
// wasm heap, and the runtime calls its entry points once per instance, as it calls the native library's.
//
//   load(source, typesJson) -> handle      throws an Error whose message is the diagnostics (file:line: error: ...)
//   index(handle, name) -> fn              "sgcpu_Spinner_OnFixedUpdate" -> its number for call, or -1
//   call(handle, fn, framePtr, recordsPtr, count) -> true, or false when the code threw (error(handle) says what)
//   text(handle) -> the generated JavaScript; map(handle) -> its lines' sources; error(handle); free(handle)
//   latest -> { handle, js, map, entries, types, source } of the newest load (for the page's "transpiled" pane)
//   runtime(js) -> handle                  a game.js made earlier (export.mjs), no translator needed
// Also here: typeSection(js, "Spinner") (one type's part of the text) and sourceOf(map, line) (its source line).
//   bind(Module)                           the runtime does this itself before its first call
import { translate, sourceOf } from "./translate.js";
import { createLib, instantiate } from "./lib.js";

/**
 * Module: the emscripten module (or nothing: the runtime binds itself).
 * options: loopLimit (default 50 million turns in one call, then the component stops with an error; 0: no guard),
 *          contract (default true: fused multiply-adds as native arm64), log(text) for sgLogText.
 */
export function createCpuTools(Module = null, options = {}) {
  const loopLimit = options.loopLimit === undefined ? 50e6 : options.loopLimit;
  let M = Module, sg = null, next = 1;
  const libs = new Map();
  const memory = () => {
    if (!M) throw new Error("CPU components: the runtime's module is not bound (cpu.bind(Module))");
    return (M.HEAPU8 || M.HEAP8).buffer;   // read at every call: a grown heap is another buffer
  };
  const say = (text) => (options.log ? options.log(text) : M && typeof M.sgpuLog === "function" ? M.sgpuLog(1, text) : console.log(text));
  const library = () => sg || (sg = createLib({ memory, log: say, loopLimit: loopLimit || Infinity, module: () => M }));
  const add = (js, extra) => {
    const handle = next++;
    const url = `sgpu-cpu/game-${handle}.js`;
    const entries = instantiate(js, library(), url);
    const names = Object.keys(entries);
    const lib = { handle, js, url, names, fns: names.map((n) => entries[n]), error: "", map: [], types: [], source: "", ...extra };
    libs.set(handle, lib);
    cpu.latest = { handle, js, map: lib.map, entries: names, types: lib.types, source: lib.source };
    return handle;
  };
  // where in the component's own file an exception came from: the stack names the generated file's line
  const where = (lib, e) => {
    const m = new RegExp(lib.url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ":(\\d+)").exec(String((e && e.stack) || ""));
    const src = m ? sourceOf(lib.map, Number(m[1])) : null;
    return src ? `${src.file}:${src.line}: ` : "";
  };
  const cpu = {
    latest: null,
    bind(module) { if (module && module !== M) { M = module; sg = null; } },
    load(source, typesJson) {
      const t = translate(source, { types: typesJson, contract: options.contract !== false, loopGuard: loopLimit > 0 });
      return add(t.js, { map: t.map, types: t.types, source });
    },
    runtime(js) { return add(js, {}); },
    index(handle, name) { const lib = libs.get(handle); return lib ? lib.names.indexOf(name) : -1; },
    call(handle, fn, framePtr, recordsPtr, count) {
      const lib = libs.get(handle);
      const f = lib && lib.fns[typeof fn === "string" ? lib.names.indexOf(fn) : fn];
      if (!f) return false;
      try { f(framePtr, recordsPtr, count); return true; }
      catch (e) {
        const name = lib.names[lib.fns.indexOf(f)] || "";
        lib.error = `${where(lib, e)}error: ${name.replace(/^sgcpu_/, "").replace("_", ".")}: ${(e && e.message) || e}`;
        // (the runtime logs it too, to the console; this is the page's log: startGame's onLog)
        if (M && typeof M.sgpuLog === "function") M.sgpuLog(3, `components: the CPU components stopped (they run again after the next change):\n${lib.error}`);
        return false;
      }
    },
    error(handle) { const lib = libs.get(handle); return lib ? lib.error : ""; },
    text(handle) { const lib = libs.get(handle); return lib ? lib.js : ""; },
    map(handle) { const lib = libs.get(handle); return lib ? lib.map : []; },
    free(handle) { libs.delete(handle); },
  };
  return cpu;
}


export { sourceOf };

/**
 * One type's part of the generated JavaScript (the page shows it next to that type's source):
 * { text, line (where it starts in js, from 1) }, or null when the type has no CPU side.
 */
export function typeSection(js, typeName) {
  const lines = String(js || "").split("\n");
  const start = lines.findIndex((l) => l.startsWith(`// ---------------------------------------------------------------- ${typeName} (`));
  if (start < 0) return null;
  let end = start + 1;
  while (end < lines.length && lines[end] !== "}") end++;
  return { text: lines.slice(start, end + 1).join("\n"), line: start + 1 };
}
