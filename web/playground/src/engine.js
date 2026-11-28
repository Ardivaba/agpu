// Starts the engine for the page: the real one (the A&GPU runtime in WebAssembly, with the GPU# compiler and the CPU
// side's JavaScript backend given to it as tools) or, with ?mock, the stand-in of src/mock.js. Both give the page the
// same thing: the bridge of CONTRACT.md ("The page bridge") plus what was learnt on the way (outputs()).
//
// WHERE THE REAL PARTS PLUG IN (all of it is in startReal below):
//   web-build   <engine>js/player.js      startGame({ canvas, base, tools, onLog, onStatus, onError }) -> the bridge
//               <engine>glslang/           the shader compiler the runtime's "run" tool uses (export.mjs --tools)
//   gsc-web     <gsc>gsc.js               loadCompiler({ base, onProgress }) -> { compileJson(filesJson) -> json }
//   cpu-web     <cpu>tools.js             createCpuTools() -> Module.sgpuTools.cpu ({ load, call, free, text, latest })
// <engine>, <gsc>, <cpu> come from window.SGPU_PLAYGROUND (written into index.html by tools/web/playground.mjs);
// in the source tree they default to ./engine/, ./gsc/ and ./cpu/ next to index.html.
import { cpuPart, kindOfGlsl, parseDiagnostics } from "./tidy.js";

export class NoWebGPU extends Error {}
export class NotBuilt extends Error {}

// [frontier] which demo the address names: "main" (the four components), "primes", "demolition", "frontier". A built
// site that has the Frontier export opens with it; the page served from its sources, the mock and a build without it
// open with the first demo, as before.
export function demoOf() {
  const c = (typeof window !== "undefined" && window.SGPU_PLAYGROUND) || {};
  const q = new URLSearchParams(location.search), d = q.get("demo"), mock = q.has("mock");
  if (d === "primes") return "primes";
  if (d === "demolition" && !mock && c.demolition) return "demolition";
  if ((d === "frontier" || !d) && !mock && c.frontier) return "frontier";
  return "main";
}
export const engineBase = () => config().engine;
export const engineBuild = () => config().build;

const config = () => {
  const c = (typeof window !== "undefined" && window.SGPU_PLAYGROUND) || {};
  const abs = (p) => new URL(p, document.baseURI).href;
  // [demolition] ?demo=demolition runs an export of its own (tools/web/playground.mjs puts it in demolition/)
  // [frontier] so does the Frontier project (frontier/), which is what the site opens with: no ?demo, or ?demo=frontier
  const demo = demoOf();
  const own = demo === "demolition" ? c.demolition : demo === "frontier" ? c.frontier : "";
  return { build: (own && (demo === "demolition" ? c.demolitionBuild : c.frontierBuild)) || c.build || "", engine: abs(own || c.engine || "./engine/"), gsc: abs(c.gsc || "./gsc/"), cpu: abs(c.cpu || "./cpu/") };
};

// level as the engine logs it (0 debug, 1 info, 2 warning, 3 error; or the word)
const isError = (level, text) => (typeof level === "number" ? level >= 3 : /err/i.test(String(level))) || /\berror\b/.test(text);

export async function startEngine({ canvas, mock, onStatus = () => {}, onLog = () => {}, onError = () => {}, maxPixels, compilerWait, onCompiler, lazyCompiler = false }) {
  const captured = { gsc: null, cpu: null, cpuMs: 0 };     // the page's tools, and the last result that went through them
  const log = (level, text) => onLog(isError(level, String(text)), String(text));
  // [responsive] ?mock&compiler=fail | slow: the mock plays a compiler that didn't load (Try again brings it) or is late
  const test = mock && new URLSearchParams(location.search).get("compiler");
  if (test) {
    const c = captured.comp = { state: test === "fail" ? "failed" : "loading", loaded: 0, total: 40, error: test === "fail" ? "the download failed (a test: ?compiler=fail)" : "", onChange: null };
    const tell = () => { try { c.onChange && c.onChange(c); } catch { } };
    const arrive = (ms) => { c.state = "loading"; c.loaded = 0; tell(); const t = setInterval(() => { c.loaded += 4; if (c.loaded >= c.total) { clearInterval(t); c.state = "ready"; } tell(); }, ms / 10); };
    c.retry = () => arrive(1200);
    if (test === "slow") arrive(5000);
  }
  const game = mock ? await (await import("./mock.js")).startGame({ canvas, onStatus, onLog: log })
    : await startReal({ canvas, onStatus, onLog: log, onError, captured, maxPixels, compilerWait, onCompiler, lazyCompiler });
  return wrap(game, captured);
}

async function startReal({ canvas, onStatus, onLog, onError, captured, maxPixels = 1920 * 1200, compilerWait = 45000, onCompiler = () => {}, lazyCompiler = false }) {
  if (!navigator.gpu) throw new NoWebGPU("This browser has no WebGPU.");
  const cfg = config();
  // The Prime finder regulates its load on the frame time it is given (Time.Delta). The web runtime caps that time
  // when a frame's GPU work is long (its guard for games whose fixed ticks pile up: ?tickbudget), which would hide
  // the slow frames from the very script that is there to react to them. That demo has no fixed-tick work, so the
  // budget is lifted for it; the runtime reads it from the address.
  const here = new URL(location.href);
  if (here.searchParams.get("demo") === "primes" && !here.searchParams.has("tickbudget")) { here.searchParams.set("tickbudget", "100000"); history.replaceState(null, "", here.href); }
  else if (here.searchParams.get("demo") !== "primes" && here.searchParams.get("tickbudget") === "100000") { here.searchParams.delete("tickbudget"); history.replaceState(null, "", here.href); }
  const v = cfg.build ? "?v=" + cfg.build : "";
  let player;
  if (!lazyCompiler) onStatus("Loading the compiler", 0, "compiler");
  try { player = await import(cfg.engine + "js/player.js" + v); }
  catch (e) { throw new NotBuilt(`The engine is not next to this page (${cfg.engine}js/player.js: ${e.message}).`); }

  // ---- gsc-web: the GPU# compiler (about 4 MB compressed). The runtime calls tools.gsc synchronously.
  // [responsive] It no longer blocks the start: it downloads beside the engine. The page waits for it at most
  // `compilerWait` ms (0 for a first visit: the exported project is compiled already, so the game can start at once;
  // long when the page has to compile something before it shows anything: a saved project, the other demo). Until it
  // is there, or if its download fails, tools.gsc throws and the runtime keeps running what it has; the page shows
  // "editing is off" with a retry (captured.comp: { state, loaded, total, error, retry(), promise, onChange }).
  // ?compiler=fail (the first try fails) and ?compiler=slow (it takes 12 s) are for the tests.
  let compiler = null;
  const test = new URLSearchParams(location.search).get("compiler");
  const comp = captured.comp = { state: "loading", loaded: 0, total: 0, error: "", tries: 0, onChange: null, retry: null };
  const tell = () => { try { comp.onChange && comp.onChange(comp); } catch { } };
  const loadComp = async () => {
    comp.state = "loading"; comp.error = ""; comp.tries++; tell();
    try {
      if (test === "fail" && comp.tries === 1) throw new Error("the download failed (a test: ?compiler=fail)");
      if (test === "slow") await new Promise((r) => setTimeout(r, 9000));
      const { loadCompiler } = await import(cfg.gsc + "gsc.js" + v);
      compiler = await loadCompiler({ base: cfg.gsc, onProgress: (loaded, total) => { comp.loaded = loaded; comp.total = total; tell(); if (!comp.started) onStatus(`Loading the compiler: file ${loaded} of ${total}`, total ? loaded / total : 0, "compiler"); } });
      captured.compiler = compiler; comp.state = "ready";
    } catch (e) { comp.state = "failed"; comp.error = String(e && e.message || e); }
    tell();
    return comp.state === "ready";
  };
  comp.retry = () => (comp.state === "loading" ? comp.promise : (comp.promise = loadComp()));
  // [frontier] lazyCompiler: nothing of the compiler (14 MB of files, about 4 MB on the wire) is fetched until the page
  // asks for it (comp.retry(): the code panel is opened, or a save needs it). comp.state is "idle" until then.
  if (lazyCompiler) { comp.state = "idle"; comp.promise = Promise.resolve(false); }
  else comp.promise = loadComp();
  onCompiler(comp);
  if (compilerWait > 0 && !lazyCompiler) await Promise.race([comp.promise, new Promise((r) => setTimeout(r, compilerWait))]);
  comp.started = true;
  if (!lazyCompiler) onStatus(comp.state === "ready" ? "The compiler is ready" : comp.state === "failed" ? "The compiler didn't load: starting the game without it" : "Starting the game; the compiler keeps downloading beside it", 1, "compiler");

  // ---- cpu-web: CPU and Mixed components as JavaScript
  let cpu = null;
  try { cpu = (await import(cfg.cpu + "tools.js" + v)).createCpuTools(); }
  catch (e) { onLog(2, `CPU components are not available in this build (${e.message})`); }
  captured.cpu = cpu;

  const tools = {
    gsc(filesJson) {
      if (!compiler) throw new Error(comp.state === "failed" ? "the GPU# compiler didn't load" : comp.state === "idle" ? "the GPU# compiler is not loaded yet (it comes with the code panel)" : "the GPU# compiler is still loading");   // [responsive]
      const out = compiler.compileJson(filesJson);
      try { captured.gsc = JSON.parse(out); } catch { }
      return out;
    },
  };
  // the CPU side's time: around the runtime's calls into the generated JavaScript (the usage readout shows it)
  if (cpu) tools.cpu = new Proxy(cpu, { get: (t, k) => (k === "call" ? (...a) => { const t0 = performance.now(); try { return t.call(...a); } finally { captured.cpuMs += performance.now() - t0; } } : typeof t[k] === "function" ? t[k].bind(t) : t[k]), set: (t, k, v) => { t[k] = v; return true; } });
  // tools.run (glslang and the other "processes") is web-build's: startGame adds it to what the page passes.

  try {
    return await player.startGame({
      canvas, base: cfg.engine, tools, onLog, maxPixels,   // [responsive] maxPixels: the canvas's resolution cap (phones)
      onStatus: (text, progress, stage) => onStatus(text, progress, stage || "engine"),
      onError,
    });
  } catch (e) {
    if (player.NoWebGPU && e instanceof player.NoWebGPU) throw new NoWebGPU(e.message);
    throw e;
  }
}

// The bridge, with the few things the page asks of it in one place
function wrap(game, captured) {
  const fs = game.fs;
  const time = (path) => (typeof fs.stat === "function" ? (fs.stat(path) || {}).mtime : typeof fs.mtime === "function" ? fs.mtime(path) : undefined) || 0;
  // the newest folder of a cache that holds `file` (the native editor's newest_subdir), by the file's time
  function newest(dir, file) {
    const names = (fs.list(dir) || []).filter((n) => fs.read(`${dir}/${n}/${file}`) !== null);
    if (!names.length) return null;
    return names.map((n) => [time(`${dir}/${n}/${file}`), n]).sort((a, b) => a[0] - b[0]).pop()[1];
  }
  let dump = [], dumping = false;
  // With the compiler in the page, the generated GLSL of the saved sources is asked of the compiler itself (the same
  // one the runtime calls, with the same input, so the same text and the same cache folder): a cache folder's time
  // doesn't tell which one is in use after going back to a source that was compiled before.
  let asked = "", good = null;
  function compiled() {
    if (!captured.compiler) return null;
    const files = {};
    for (const n of fs.list("Code") || []) if (/\.(gs|gsx|glsl)$/.test(n)) files["Code/" + n] = fs.read("Code/" + n) || "";
    const project = fs.read("project.json");
    if (project !== null) files["project.json"] = project;
    const sig = JSON.stringify(files);
    if (sig !== asked) {
      asked = sig;
      try { const r = JSON.parse(captured.compiler.compileJson(JSON.stringify({ ...files, "?": { code: "Code" } }))); if (r && r.ok !== false && Array.isArray(r.outputs) && r.outputs.length) good = { hash: r.hash, glsl: Object.fromEntries(r.outputs.map((o) => [o.type, o.glsl])) }; } catch { }
    }
    return good;
  }
  const out = {
    // { key (changes when anything generated changes), glsl(type), kind(type), cpu(type): the type's part of game.js }
    outputs() {
      const mine = compiled();
      const g = mine ? null : newest(".sgpu/cache/gsharp", "manifest.json");
      const c = newest(".sgpu/cache/cpu", "game.js");
      // the CPU side's JavaScript: the newest load that went through the page's tool, else what is in the cache
      const latest = captured.cpu && captured.cpu.latest && captured.cpu.latest.js;
      const cpuAll = latest || (c ? fs.read(`.sgpu/cache/cpu/${c}/game.js`) : null);
      const glsl = (type) => (mine ? mine.glsl[type] || null : g ? fs.read(`.sgpu/cache/gsharp/${g}/${type}.glsl`) : null);
      return { key: `${mine ? mine.hash : g + ":" + (g ? time(`.sgpu/cache/gsharp/${g}/manifest.json`) : 0)}|${c}|${cpuAll ? cpuAll.length : 0}|${captured.cpu && captured.cpu.latest ? captured.cpu.latest.handle : 0}`,
        glsl, kind: (type) => kindOfGlsl(glsl(type)), cpu: (type) => cpuPart(cpuAll, type) };
    },
    // the WGSL of a type's programs, when the bridge offers it: [{ name: "Spinner.OnFixedUpdate", code }]
    wgsl(type) {
      try {
        const w = typeof game.wgsl === "function" ? game.wgsl(type) : null;
        if (!w) return [];
        if (typeof w === "string") return [{ name: type, code: w }];
        return Object.entries(w).filter(([, code]) => typeof code === "string" && code.trim()).map(([name, code]) => ({ name, code })).sort((a, b) => a.name.localeCompare(b.name));
      } catch { return []; }
    },
    hasWgsl: typeof game.wgsl === "function",
    sources() { return (fs.list("Code") || []).filter((n) => n.endsWith(".gs")).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" })).map((n) => "Code/" + n); },
    // the bridge's calls into the runtime run between two frames and answer later: the page shows the last answer
    components() {
      if (!dumping) { dumping = true; Promise.resolve().then(() => game.dumpComponents()).then((r) => { dump = Array.isArray(r) ? r : []; }, () => {}).finally(() => { dumping = false; }); }
      return dump;
    },
    // what the engine measured: frames run, ms spent in CPU components so far, a frame's GPU ms (null: not offered;
    // gpuExact: from timestamp queries, else the wall time of the frame's submission)
    usage() {
      if (typeof game.mockUsage === "function") return game.mockUsage();
      let gpuMs = null, gpuExact = false;
      // web-build's game.stats(): gpuMs is a whole frame's GPU time (a moving average; null while there is none yet)
      try { const st = typeof game.stats === "function" ? game.stats() : null; if (st && typeof st.gpuMs === "number") { gpuMs = st.gpuMs; gpuExact = !!st.timestamps; } } catch { }
      return { frame: game.frame || 0, cpuMs: captured.cpuMs, gpuMs, gpuExact };
    },
    async componentsNow() { dump = (await game.dumpComponents()) || []; return dump; },
    setScene(text) { return Promise.resolve().then(() => game.setScene(text)); },
    reset() { return Promise.resolve().then(() => game.reset()); },
    diagnostics: parseDiagnostics,
    // [responsive] the compiler's download: { state: "loading" | "ready" | "failed", loaded, total, error, retry() }; null in the mock
    compiler: captured.comp || null,
  };
  // everything else (fs, pause, captureInput, lockPointer, fps...) is the bridge's own
  return new Proxy(game, { get: (t, k) => (k in out ? out[k] : typeof t[k] === "function" ? t[k].bind(t) : t[k]), set: (t, k, v) => { t[k] = v; return true; } });
}
