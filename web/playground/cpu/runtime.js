// runtime.js — CPU components in a shipped web game: no translator, only lib.js and the game.js the export made
// (cpu/export.mjs writes it into the bundle's .sgpu/cache/cpu/<hash>/; comp_cpu.c finds it there).
//
//   Module.sgpuCpu = createCpuRuntime();     // before the runtime starts; the runtime binds its module itself
import { createLib, instantiate } from "./lib.js";

export function createCpuRuntime(Module = null, options = {}) {
  let M = Module, sg = null, next = 1;
  const libs = new Map();
  const memory = () => (M.HEAPU8 || M.HEAP8).buffer;
  const library = () => sg || (sg = createLib({ memory, log: options.log || ((t) => console.log(t)), loopLimit: Infinity, module: () => M }));
  return {
    bind(module) { if (module && module !== M) { M = module; sg = null; } },
    runtime(js) {
      const handle = next++;
      const entries = instantiate(js, library(), `sgpu-cpu/game-${handle}.js`);
      const names = Object.keys(entries);
      libs.set(handle, { js, names, fns: names.map((n) => entries[n]), error: "" });
      return handle;
    },
    index(handle, name) { const lib = libs.get(handle); return lib ? lib.names.indexOf(name) : -1; },
    call(handle, fn, framePtr, recordsPtr, count) {
      const lib = libs.get(handle), f = lib && lib.fns[fn];
      if (!f) return false;
      try { f(framePtr, recordsPtr, count); return true; } catch (e) { lib.error = `error: ${lib.names[fn]}: ${(e && e.message) || e}`; return false; }
    },
    error(handle) { const lib = libs.get(handle); return lib ? lib.error : ""; },
    text(handle) { const lib = libs.get(handle); return lib ? lib.js : ""; },
    free(handle) { libs.delete(handle); },
  };
}
