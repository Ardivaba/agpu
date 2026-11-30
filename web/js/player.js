// The A&GPU web player: starts the WebAssembly runtime (sgpu.js/.wasm) on a WebGPU device, loads the game's files
// into its file system, runs frames on requestAnimationFrame and forwards input.
//   import { startGame } from "./js/player.js";
//   const game = await startGame({ canvas, base: "./", onStatus });   // throws NoWebGPU / a load error
// the build id: this module's own query ("?v=<build>", export.mjs), carried by every URL the player loads so a new
// deploy never mixes with files a browser kept from an old one
const V = new URL(import.meta.url).search;
// the JSPI build where the browser has JavaScript Promise Integration, else the Asyncify build
const jspi = typeof WebAssembly.Suspending === "function";
const runtime = (jspi ? "../sgpu.js" : "../sgpu-asyncify.js") + V;
import { translate, capLoops, withoutSubgroups } from "./spvweb/translate.js";
import * as naga from "./naga/index.js";
import { createNet, localSignalling, firebaseSignalling, serverSignalling, roomCode, parseJoinCode } from "./net.js";
export { parseJoinCode };

export class NoWebGPU extends Error {}
// {{NO_SUBGROUPS}} (export.mjs --no-subgroups): shaders translated in the page match the exported ones
const NO_SUBGROUPS = "{{NO_SUBGROUPS}}" === "1";

// runtime options from the page's query (see startGame); safe: after a device loss, less GPU work per submission
function webOptions(q, safe) {
  const o = {};
  const num = (k) => q.has(k) && q.get(k) !== "" && isFinite(+q.get(k)) ? +q.get(k) : undefined;
  if (num("gpuslow") > 1) o.sgpuGpuSlow = num("gpuslow");
  if (num("chunkms") !== undefined) o.sgpuChunkMs = num("chunkms");
  else if (safe) o.sgpuChunkMs = 20;
  if (q.get("indbound") === "cap") o.sgpuIndBound = "cap";
  else if (num("indbound") > 0) o.sgpuIndBound = num("indbound");
  if (q.has("solo")) o.sgpuSolo = true;
  if (num("tickbudget") > 0) o.sgpuTickBudgetMs = num("tickbudget");
  else if (safe) o.sgpuTickBudgetMs = 30;
  return o;
}

const WANT_FEATURES = ["timestamp-query", "float32-filterable", "float32-blendable", "subgroups", "shader-f16", "texture-formats-tier1",
  "texture-formats-tier2", "indirect-first-instance", "depth32float-stencil8", "texture-compression-bc",
  "rg11b10ufloat-renderable", "bgra8unorm-storage", "chromium-experimental-multi-draw-indirect"];

// 64-bit FNV-1a of the SPIR-V words, as hex (the export's WGSL cache key)
function spirvHash(words) {
  let h1 = 0x811c9dc5 | 0, h2 = 0x01000193 | 0;
  for (let i = 0; i < words.length; i++) {
    h1 = Math.imul(h1 ^ words[i], 16777619);
    h2 = Math.imul(h2 ^ (words[i] + i), 16777619);
  }
  return (h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0");
}

const FS_stat = (M, p) => M.FS.stat(p);
async function fetchBytes(url) {
  const res = await fetch(url + V);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  if (url.endsWith(".gz")) {
    const ds = res.body.pipeThrough(new DecompressionStream("gzip"));
    return new Uint8Array(await new Response(ds).arrayBuffer());
  }
  return new Uint8Array(await res.arrayBuffer());
}

// fixedDt: seconds per frame instead of wall time (tests); input: scripted keys as the native player's --input
// ("F:KEY:DOWN;..." — at frame F key KEY goes down (1) or up (0); keys 1000-1002 are mouse buttons; "F:m:DX:DY" raw
// motion; "F:p:X:Y" the pointer at canvas pixel X, Y from the top left).
// onStatus(text, progress, stage): loading steps, progress 0..1 (download, then the pipelines the browser compiles;
// stage "download" | "shaders" | "start");
// onError(message): a frame failed after the start; onDeviceLost(info): the WebGPU device was lost (reason "unknown":
// the browser's GPU process restarted, e.g. after Windows reset a GPU that ran one submission for over ~2 s), else
// onError. safe: start with the settings for weak GPUs (index.html, after a device loss).
// Query options (tests and diagnosis): ?gpuslow=k simulates a GPU k times slower (vkweb spins after each submission),
// ?chunkms=n splits submissions at about n ms of GPU time (0: never), ?indbound=cap|n runs emulated indirect
// dispatches at their capacity / n workgroups, ?tickbudget=ms the GPU time a frame's fixed ticks may take,
// ?quality=full no automatic resolution scaling.
// tools: the page's compilers (Module.sgpuTools: { gsc, run, cpu }, web/playground/CONTRACT.md). With it the
// runtime is in development mode: it polls the project's component files, compiles what changed in the page and hot
// reloads it, state kept. `run` defaults to glslang as WebAssembly from <base>glslang/ (export.mjs --tools), so
// `tools: {}` is enough for .glsl components; .gs sources need tools.gsc, CPU components tools.cpu.
// cpu: Module.sgpuCpu, what runs a shipped game's CPU components without a translator (src/components/comp_cpu.c).
// onLog(level, text): every log line of the runtime (0 debug, 1 info, 2 warning, 3 error), reload messages and compile
// errors included.
// The result also has the page bridge (see "the page bridge" below): fs, setScene, reset, pause, captureInput,
// dumpComponents, wgsl.
export async function startGame({ canvas, base = "./", onStatus = () => {}, onError = () => {}, onDeviceLost = null, scale = 1, stats = false, maxPixels = 1920 * 1200, fixedDt = 0, input = "", maxFrames = 0, net = null, safe = false, tools = null, onLog = null, cpu = null } = {}) {
  const script = (input || "").split(";").filter(Boolean).map(s => s.split(":"))
    .map(([frame, key, a, b]) => key === "m" ? { frame: +frame, motion: true, dx: +a, dy: +b }
      : key === "p" ? { frame: +frame, point: true, x: +a, y: +b }
      : { frame: +frame, key: +key, down: /^down$/i.test(a) ? 1 : /^up$/i.test(a) ? 0 : +a });
  if (!navigator.gpu) throw new NoWebGPU("This browser has no WebGPU.");
  // loading profile: seconds per phase (game.loadProfile; the page adds the first frames)
  const loadProfile = {}; let phaseT = performance.now();
  const phase = (name) => { const t = performance.now(); loadProfile[name] = +((t - phaseT) / 1000).toFixed(2); phaseT = t; };
  onStatus("Starting WebGPU", 0.01);
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter) throw new NoWebGPU("WebGPU is there, but no GPU adapter is available (disabled or blocklisted?).");
  const ai = adapter.info || {};
  const adapterInfo = { vendor: ai.vendor || "", architecture: ai.architecture || "", device: ai.device || "", description: ai.description || "",
    fallback: !!(ai.isFallbackAdapter || adapter.isFallbackAdapter), maxBufferMB: Math.round(adapter.limits.maxBufferSize / 1048576) };
  console.log("sgpu: adapter " + JSON.stringify(adapterInfo));
  // ?nofeat=subgroups,float32-filterable,...: the page does without those features, as on a GPU that lacks them (most
  // phones lack some: tests/phones)
  const without = (new URLSearchParams(location.search).get("nofeat") || "").split(",").filter(Boolean);
  const requiredFeatures = WANT_FEATURES.filter(f => adapter.features.has(f) && !without.includes(f));
  console.log("sgpu: features " + requiredFeatures.join(" ") + "; missing: " + (WANT_FEATURES.filter(f => !requiredFeatures.includes(f) && !/^chromium-/.test(f)).join(" ") || "none")
    + `; limits: ${adapter.limits.maxStorageBuffersPerShaderStage} storage buffers, ${adapter.limits.maxStorageTexturesPerShaderStage} storage textures, ${adapter.limits.maxSampledTexturesPerShaderStage} textures a stage, ${adapter.limits.maxComputeInvocationsPerWorkgroup} invocations a workgroup`);
  const requiredLimits = {};
  for (const k in adapter.limits) if (typeof adapter.limits[k] === "number") requiredLimits[k] = adapter.limits[k];
  // (a browser that refuses its own adapter's limits as a request, or one of the features after all: the game still
  // gets a device, with the default limits, and says so)
  let device;
  try { device = await adapter.requestDevice({ requiredFeatures, requiredLimits }); }
  catch (e) {
    console.warn("sgpu: requestDevice with the adapter's limits failed (" + (e && e.message || e) + "): asking again with the default limits");
    try { device = await adapter.requestDevice({ requiredFeatures }); }
    catch (e2) { throw new NoWebGPU("WebGPU is there, but the browser gave no device: " + (e2 && e2.message || e2)); }
  }
  const errors = [];
  device.addEventListener("uncapturederror", (e) => {
    errors.push(e.error.message);
    if (errors.length <= 20) console.error("WebGPU: " + e.error.message);
  });
  let game = null;
  device.lost.then((info) => {
    const m = `WebGPU device lost: ${info.reason} ${info.message}`;
    let where = "";
    try { if (game) where = `, frame ${game.frame}, GPU ms: render ${game.Module._sgw_stat(19).toFixed(1)} tick ${game.Module._sgw_stat(20).toFixed(1)} longest submission ${game.Module._sgw_stat(23).toFixed(0)}`; } catch { }
    console.error(m + " (adapter " + JSON.stringify(adapterInfo) + where + ")");
    if (game) game.stopped = true;
    if (info.reason === "destroyed") return;
    if (onDeviceLost) onDeviceLost({ reason: info.reason, message: info.message, text: m, adapter: adapterInfo });
    else onError(m);
  });

  phase("webgpu");
  onStatus("Loading the shader translator", 0.02);
  await naga.init({ module_or_path: new URL("./naga/wasm/naga_bg.wasm" + V, import.meta.url) });
  let wgslCache = {};
  try { wgslCache = JSON.parse(new TextDecoder().decode(await fetchBytes(base + "shaders/wgsl.json.gz"))); } catch { }
  const translated = { cached: 0, live: 0, ms: 0 };

  // multiplayer: net = { mode: "host" | "join", room, signalling: "direct" | "local" | "firebase", databaseURL, ice, name }
  // (joining a native host by code / address needs no provider: net.js directSignalling)
  let sgpuNet = null;
  if (net && net.mode) {
    const makeSignalling = net.signalling === "local" ? (room) => localSignalling(room)
      : net.signalling === "server" ? (room) => serverSignalling(net.server, room, (s) => console.log("sgpu net: " + s))
      : net.signalling === "firebase" ? (room) => firebaseSignalling(net.databaseURL, room)
      : () => { throw new Error("hosting from a page needs a signalling provider (?net=local, or Firebase in net.json)"); };
    // the developer's signalling server also answers STUN on its UDP port: server-reflexive candidates for internet play
    const ice = [...(net.ice || [])];
    if (net.server) {
      try {
        const u = new URL(/^wss?:\/\//.test(net.server) ? net.server : "ws://" + net.server);
        ice.push({ urls: net.stun || `stun:${u.hostname}:${u.port && u.protocol === "ws:" ? u.port : 27100}` });
      } catch { }
    }
    sgpuNet = createNet({ makeSignalling, ice, name: net.name || "", log: (s) => console.log("sgpu net: " + s) });
  }

  phase("translator");
  // development mode: the page's tools, with glslang (WebAssembly) as the default process runner
  let sgpuTools = null, glslang = null;
  if (tools) {
    let run = tools.run;
    if (typeof run !== "function") {
      onStatus("Loading the shader compiler", 0.03);
      const toolsModule = "./tools.js";   // (a variable: export.mjs adds the build id to literal import specifiers)
      const { loadGlslang, processRunner } = await import(toolsModule + V);
      glslang = await loadGlslang(new URL(base + "glslang/", document.baseURI).href, { query: V });
      run = processRunner({ glslang, FS: () => Module.FS });
    }
    sgpuTools = { ...tools, run };
    phase("tools");
  }
  onStatus("Loading the runtime", 0.04);
  const createSgpu = (await import(runtime)).default;
  const Module = await createSgpu({
    sgpuNet,
    ...(sgpuTools ? { sgpuTools } : {}),
    ...(onLog ? { sgpuLog: onLog } : {}),
    ...(cpu ? { sgpuCpu: cpu } : {}),   // a shipped game's CPU components (playground/cpu/runtime.js createCpuRuntime())
    sgpuDevice: device,
    sgpuProfile: new URLSearchParams(location.search).has("profile"),
    ...webOptions(new URLSearchParams(location.search), safe),
    sgpuAdapterInfo: adapter.info,
    sgpuTranslate: (words) => {
      const cap = +new URLSearchParams(location.search).get("loopcap") || 0;
      const wgsl = Module.sgpuTranslateRaw(words);
      // ?mute=635,595 (debugging): kernels of that many KB of WGSL return at once
      const mute = (new URLSearchParams(location.search).get("mute") || "").split(",").filter(Boolean);
      if (wgsl && mute.includes(String(Math.floor(wgsl.length / 1024)))) return wgsl.replace(/^(fn main\(.*\{)$/m, "$1\n    if (true) { return; }");
      // ?cut=<function name prefix>&cutkb=635: that (void) function of those kernels returns at once
      const cut = new URLSearchParams(location.search).get("cut"), cutkb = (new URLSearchParams(location.search).get("cutkb") || "").split(",");
      if (wgsl && cut && (!cutkb[0] || cutkb.includes(String(Math.floor(wgsl.length / 1024))))) return wgsl.split("\n").map((l) => cut.split(",").some((c) => l.startsWith("fn " + c)) && l.endsWith("{") && !l.includes("->") ? l + " if (true) { return; }" : l).join("\n");
      // ?cutat=<function name prefix>:<n>: that (void) function returns after its n-th top-level statement
      const cutat = (new URLSearchParams(location.search).get("cutat") || "").split(":");
      if (wgsl && cutat[1]) {
        const lines = wgsl.split("\n");
        for (let i = 0; i < lines.length; i++) {
          if (!lines[i].startsWith("fn " + cutat[0]) || lines[i].includes("->")) continue;
          for (let k = i + 1, n = 0; k < lines.length && lines[k] !== "}"; k++) {
            if (!/^ {4}\S.*[;}]$/.test(lines[k]) || /^ {4}var /.test(lines[k])) continue;
            if (++n === +cutat[1]) { lines[k] += "\n    if (true) { return; }"; break; }
          }
        }
        return lines.join("\n");
      }
      return cap > 0 && wgsl ? capLoops(wgsl, cap) : wgsl;
    },
    // a GPU without the "subgroups" feature (phones): every invocation is a subgroup of its own, written into the WGSL
    // (spvweb/translate.js withoutSubgroups); the shaders stay correct, the physics kernels do a little more work
    sgpuTranslateRaw: (words) => {
      const wgsl = Module.sgpuTranslateFeatures(words);
      return wgsl && !device.features.has("subgroups") ? withoutSubgroups(wgsl) : wgsl;
    },
    sgpuTranslateFeatures: (words) => {
      const key = spirvHash(words);
      // the export translated with up to 16 storage buffers per stage (spvweb "slots" mode); fewer here: again
      const maxBufs = device.limits.maxStorageBuffersPerShaderStage;
      const maxStor = device.limits.maxStorageTexturesPerShaderStage;
      const fits = (w) => (w.match(/^\/\/@ sbuf /gm) || []).length <= maxBufs && (w.split("//@@NODEPTH")[0].match(/^\/\/@ stor /gm) || []).length <= maxStor;
      const q = new URLSearchParams(location.search);
      if (wgslCache[key] && fits(wgslCache[key]) && !q.has("atomics")) { translated.cached++; return wgslCache[key]; }
      const t0 = performance.now();
      const r = translate(words, naga, { fakeAtomics: q.has("fakeatomics"), subgroups: !NO_SUBGROUPS && device.features.has("subgroups"), maxSlotBindings: maxBufs, maxStorageTextures: maxStor, atomicMode: q.get("atomics") || undefined });
      translated.ms += performance.now() - t0;
      translated.live++;
      if (q.has("stats")) console.log(`sgpu: translated in the page: ${Math.floor(r.wgsl.length / 1024)} KB (the export used ${wgslCache[key] ? (wgslCache[key].match(/^\/\/@ sbuf /gm) || []).length : "no"} storage buffers, this device allows ${maxBufs})`);
      return r.wgsl;
    },
    locateFile: (f) => base + f + V,
    preRun: [(M) => {
      const qp = new URLSearchParams(location.search);
      if (qp.has("dumpmisses")) M.ENV.SGPU_DUMP_MISSES = "1";
      if (qp.has("debugwaits")) M.ENV.SGPU_DEBUG_WAITS = "1";
      // ?replay=<log next to the page>&replaySeat=k: rollback's offline replay of a recorded session (the log is fetched
      // into /replay.log below, before the game starts); ?rollbackLog: also write this run's own log (console: /rollback.log)
      if (qp.get("replay")) { M.ENV.SGPU_ROLLBACK_REPLAY = "/replay.log"; M.ENV.SGPU_ROLLBACK_REPLAY_SEAT = qp.get("replaySeat") || "0"; }
      if (qp.has("rollbacklog")) M.ENV.SGPU_ROLLBACK_LOG = "/rollback.log";
    }],
    print: (s) => console.log(s),
    printErr: (s) => console.warn(s),
  });
  // ?dumpmisses (tools/web/misses.mjs): the runtime stays reachable when the start fails, which is when its misses matter
  if (new URLSearchParams(location.search).has("dumpmisses")) window.__sgpuModule = Module;

  phase("runtime");
  onStatus("Downloading", 0.03, "download");
  const manifest = await (await fetch(base + "game/manifest.json" + V)).json();
  let done = 0, bytes = 0;
  const missing = [];
  const total = manifest.files.reduce((a, f) => a + (f.size || 0), 0);
  const queue = manifest.files.slice();
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (queue.length) {
      const f = queue.shift();
      // a file the server doesn't have is a warning: the game may not need it (it reports what it misses at start)
      let data;
      try { data = await fetchBytes(base + f.url); }
      catch (e) { if (!/HTTP 404/.test(e.message)) throw e; missing.push(f.url); console.warn(`sgpu: ${f.url} is missing on the server (skipped)`); continue; }
      const dir = f.path.slice(0, f.path.lastIndexOf("/"));
      if (dir) Module.FS.mkdirTree(dir);
      Module.FS.writeFile(f.path, data);
      done++; bytes += f.size || data.length;
      onStatus(`Downloading ${(bytes / 1048576).toFixed(1)} / ${(total / 1048576).toFixed(1)} MB`, 0.03 + 0.07 * bytes / Math.max(1, total), "download");
    }
  }));
  // ?rollbacklog: window.__rollbackLog() returns this run's rollback log (record / replay proof, read by test tools)
  if (new URLSearchParams(location.search).has("rollbacklog"))
    window.__rollbackLog = () => { try { return new TextDecoder().decode(Module.FS.readFile("/rollback.log")); } catch { return ""; } };
  // rollback replay (?replay=): the recorded session's log, where the runtime reads it at start
  { const rp = new URLSearchParams(location.search).get("replay"); if (rp) Module.FS.writeFile("/replay.log", await fetchBytes(new URL(rp, location.href).href)); }
  // a staged download (manifest "pending", js/stream.js): what comes later is there as empty files, which the runtime
  // takes as "on its way"
  for (const p of manifest.pending || []) {
    try { FS_stat(Module, p); } catch { const dir = p.slice(0, p.lastIndexOf("/")); if (dir) Module.FS.mkdirTree(dir); Module.FS.writeFile(p, new Uint8Array(0)); }
  }
  phase("download");

  // saves (project.json sgpu.saves: [{ slot, component, fields: [seven property names, "" to skip] }]): what the game
  // kept in localStorage last time is written into its components in the scene before it starts
  try {
    const root = manifest.project || "/game";
    const project = JSON.parse(new TextDecoder().decode(Module.FS.readFile(root + "/project.json")));
    const saves = project.sgpu && project.sgpu.saves;
    if (Array.isArray(saves) && saves.length) {
      const file = root + "/" + (project.sgpu.scene || "scene.json");
      const scene = JSON.parse(new TextDecoder().decode(Module.FS.readFile(file)));
      let kept = 0;
      for (const save of saves) {
        const text = localStorage.getItem("sgpu-save:" + location.pathname + ":" + save.slot);
        if (!text) continue;
        const values = text.trim().split(/\s+/).map(Number);
        if (values.length < 7 || values.some((v) => !isFinite(v))) continue;
        for (const e of scene.entities || []) for (const c of e.components || []) {
          if (c.type !== save.component) continue;
          save.fields.forEach((name, k) => { if (name) c[name] = values[k]; });
          kept++;
        }
      }
      if (kept) Module.FS.writeFile(file, new TextEncoder().encode(JSON.stringify(scene)));
    }
  } catch (e) { console.warn("sgpu: saves were not restored: " + e.message); }

  const dpr = Math.min(window.devicePixelRatio || 1, 2) * scale;
  // automatic quality (no ?scale, not a test): the resolution drops when the GPU is slow (adjustQuality), 1 .. 0.5
  const autoQuality = scale === 1 && !fixedDt && new URLSearchParams(location.search).get("quality") !== "full";
  let quality = autoQuality && safe ? 0.7 : 1;
  // at most maxPixels (default about 1920x1200; ?scale overrides): a 4K screen at DPR 2 would cost 4x the GPU time
  const size = () => {
    let w = canvas.clientWidth * dpr, h = canvas.clientHeight * dpr;
    const k = (scale === 1 && w * h > maxPixels ? Math.sqrt(maxPixels / (w * h)) : 1) * quality;
    return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
  };
  [canvas.width, canvas.height] = size();
  if (!canvas.id) canvas.id = "sgpu-canvas";

  // the browser compiles the pipelines in the background (minutes on a first visit with D3D12; cached later)
  let compiled = 0;
  const compileStatus = () => {
    // by estimated compile cost (WGSL size, atomics), not count: the last few big shaders take most of the time
    const started = Module._sgw_stat(9), done = Module._sgw_stat(10), cs = Module._sgw_stat(16), cd = Module._sgw_stat(17);
    compiled = Math.max(compiled, cs > 0 ? cd / cs : 0);
    onStatus(started > done ? `Preparing shaders ${done} / ${started}` : "Starting", 0.1 + 0.88 * compiled, started > done ? "shaders" : "start");
    return started <= done;
  };
  compileStatus();
  const compileTimer = setInterval(compileStatus, 100);
  const t0 = performance.now();
  const rc = await Module.ccall("sgw_start", "number", ["string", "string", "string", "number", "number"],
    [manifest.project || "/game", manifest.assetsRoot || "", "#" + canvas.id, canvas.width, canvas.height], { async: true });
  clearInterval(compileTimer);
  if (rc !== 0) {
    const msg = Module.UTF8ToString(Module._sgw_error());
    throw new Error((msg || `sgw_start failed (${rc})`) + (missing.length ? ` (missing on the server: ${missing.slice(0, 5).join(", ")})` : ""));
  }
  let room = null;
  if (sgpuNet) {
    if (net.name) Module.ccall("sgw_net_set_name", null, ["string"], [net.name]);
    if (net.mode === "host") {
      room = net.room || roomCode();
      sgpuNet.host(room);
      if (Module._sgw_net_host(0) !== 0) console.error("sgpu: hosting failed: " + Module.UTF8ToString(Module._sgw_error()));
    } else {
      room = net.room;
      if (Module.ccall("sgw_net_join", "number", ["string", "number"], [room, 0]) !== 0) console.error("sgpu: joining failed: " + Module.UTF8ToString(Module._sgw_error()));
    }
  }
  phase("start");
  Object.assign(loadProfile, { translateMs: Math.round(Module._sgw_stat(11)), shaderModuleMs: Math.round(Module._sgw_stat(12)), waitMs: Math.round(Module._sgw_stat(13)), fenceMs: Math.round(Module._sgw_stat(18)), pipelines: Module._sgw_stat(9), compiled: Module._sgw_stat(10) });
  console.log(`sgpu: started in ${((performance.now() - t0) / 1000).toFixed(2)} s; shaders: ${translated.cached} cached, ${translated.live} translated live (${translated.ms.toFixed(0)} ms)`);

  // ---- input
  const call = (name, ...a) => Module["_" + name](...a);
  // ---- the display (docs/touch.md, sg_view_set_display): canvas pixels per CSS pixel, the safe area in canvas pixels,
  // the orientation; and whether the main pointer is a finger (Input.HasTouchScreen), live: device mode flips both
  const probe = document.createElement("div");
  probe.style.cssText = "position:fixed;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none;" +
    "padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)";
  document.body.append(probe);
  const display = () => {
    if (typeof Module._sgw_display !== "function") return;
    const r = canvas.getBoundingClientRect();
    const k = r.width > 0 ? canvas.width / r.width : 1;
    const cs = getComputedStyle(probe);
    const px = (v) => (parseFloat(v) || 0) * k;
    call("sgw_display", k, px(cs.paddingLeft), px(cs.paddingTop), px(cs.paddingRight), px(cs.paddingBottom), innerHeight > innerWidth ? 1 : 2);
  };
  const coarse = window.matchMedia ? window.matchMedia("(pointer: coarse)") : null;
  const pointerKind = () => { if (coarse && typeof Module._sgw_touch_screen === "function") call("sgw_touch_screen", coarse.matches ? 1 : 0); };
  if (coarse) { if (coarse.addEventListener) coarse.addEventListener("change", pointerKind); else if (coarse.addListener) coarse.addListener(pointerKind); }
  pointerKind();
  display();
  window.addEventListener("orientationchange", () => setTimeout(display, 50));
  const keyOf = (e) => e.keyCode || 0;
  // captureInput(false): the page has the keyboard and the mouse (an editor is focused); the game gets nothing
  let capture = true;
  const onKey = (down) => (e) => {
    if (!capture) return;
    if (e.repeat) return;
    if (e.keyCode === 27) {
      // Esc: the keydown is the browser's (it releases the pointer lock); the game gets a whole press on the keyup,
      // held for a frame so both the frame and the tick passes see it (sgKeyPressed(27): pause, back, close)
      if (!down) { call("sgw_key", 27, 1); requestAnimationFrame(() => requestAnimationFrame(() => call("sgw_key", 27, 0))); }
      return;
    }
    call("sgw_key", keyOf(e), down ? 1 : 0);
    if (!e.metaKey && !(e.ctrlKey && e.keyCode !== 17)) e.preventDefault();
  };
  window.addEventListener("keydown", onKey(true));
  window.addEventListener("keyup", onKey(false));
  window.addEventListener("blur", () => call("sgw_focus_lost"));
  const pos = (e) => {
    const r = canvas.getBoundingClientRect();
    return [(e.clientX - r.left) * canvas.width / r.width, canvas.height - (e.clientY - r.top) * canvas.height / r.height];
  };
  canvas.addEventListener("mousemove", (e) => {
    if (!capture) return;
    if (document.pointerLockElement === canvas) call("sgw_mouse_delta", e.movementX, e.movementY);
    else { const [x, y] = pos(e); call("sgw_mouse_move", x, y); }
  });
  canvas.addEventListener("mousedown", (e) => {
    if (!capture) return;
    const [x, y] = pos(e);
    if (document.pointerLockElement !== canvas) call("sgw_mouse_move", x, y);
    call("sgw_mouse_button", e.button === 2 ? 1 : e.button === 1 ? 2 : 0, 1);
  });
  window.addEventListener("mouseup", (e) => call("sgw_mouse_button", e.button === 2 ? 1 : e.button === 1 ? 2 : 0, 0));
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  document.addEventListener("pointerlockchange", () => call("sgw_pointer_lock", document.pointerLockElement === canvas ? 1 : 0));

  // ---- the page bridge (the web playground; web/playground/CONTRACT.md)
  // Files are the project's, paths relative to its folder ("Code/Spinner.gs", "scene.json",
  // ".sgpu/cache/gsharp/<hash>/Spinner.glsl"). Writing a component file is all a hot reload needs: the runtime polls
  // them twice a second (development mode, startGame({ tools })).
  // Calls that enter the runtime and may wait for the GPU (setScene, reset, dumpComponents) run between two frames and
  // return a promise; the others are immediate.
  const projectDir = /\.json$/i.test(manifest.project || "") ? manifest.project.slice(0, manifest.project.lastIndexOf("/")) : (manifest.project || "/game");
  const inProject = (p) => projectDir + "/" + String(p || "").replace(/^[\\/]+/, "").replace(/\\/g, "/");
  const FS = Module.FS;
  const between = [];   // work for the gap between two frames
  const betweenFrames = (fn) => new Promise((resolve, reject) => {
    const job = async () => { try { resolve(await fn()); } catch (e) { reject(e); } };
    if (!game || game.stopped) job(); else between.push(job);
  });
  const check = (rc, what) => { if (rc !== 0) throw new Error(Module.UTF8ToString(Module._sgw_error()) || `${what} failed (${rc})`); };
  const removeTree = (p) => {
    let st;
    try { st = FS.stat(p); } catch { return; }
    if (!FS.isDir(st.mode)) { FS.unlink(p); return; }
    for (const n of FS.readdir(p)) if (n !== "." && n !== "..") removeTree(p + "/" + n);
    FS.rmdir(p);
  };
  const bridge = {
    tools: sgpuTools, glslang,
    fs: {
      read(path) { try { return FS.readFile(inProject(path), { encoding: "utf8" }); } catch { return null; } },
      write(path, text) {
        const p = inProject(path), dir = p.slice(0, p.lastIndexOf("/"));
        FS.mkdirTree(dir);
        FS.writeFile(p, typeof text === "string" ? text : new Uint8Array(text));
      },
      list(dir) { try { return FS.readdir(inProject(dir || "")).filter((n) => n !== "." && n !== ".."); } catch { return []; } },
      remove(path) { try { removeTree(inProject(path)); } catch { } },
      // (not in the contract) { size, mtime (ms), dir } or null; the newest entry of a folder ("" when it is empty):
      // fs.newest(".sgpu/cache/gsharp") is the generated GLSL in use, fs.newest(".sgpu/cache/cpu") the CPU side
      stat(path) { try { const st = FS.stat(inProject(path)); return { size: st.size, mtime: +st.mtime, dir: FS.isDir(st.mode) }; } catch { return null; } },
      newest(dir) {
        let best = "", t = -1;
        for (const n of this.list(dir)) { const st = this.stat((dir ? dir + "/" : "") + n); if (st && st.mtime > t) { t = st.mtime; best = n; } }
        return best;
      },
    },
    // replaces the scene (the JSON of a scene file) and starts the game over in it
    setScene(jsonText) { return betweenFrames(async () => check(await Module.ccall("sgw_set_scene", "number", ["string"], [String(jsonText)], { async: true }), "setScene")); },
    reset() { return betweenFrames(async () => check(await Module.ccall("sgw_reset", "number", [], [], { async: true }), "reset")); },
    pause(on) { Module._sgw_pause(on ? 1 : 0); },
    captureInput(on) {
      capture = !!on;
      if (!capture) { call("sgw_focus_lost"); if (document.pointerLockElement === canvas) document.exitPointerLock(); }
    },
    // what the engine costs now: { fps, cpuMs: ms of a frame on the page's thread (the runtime's work, CPU components
    // included), gpuMs: GPU ms of a frame (rendering and ticks, a moving average; null until measured), gpuPeakMs: the
    // longest recent frame on the GPU, gpuRenderMs / gpuTickMs: its split (ticks are what remains above the cheapest
    // frame), timestamps: true when the GPU's own clock measures (timestamp queries), false: submit-to-done wall time }
    stats() {
      const n = (i) => { const v = Module._sgw_stat(i); return v >= 0 ? v : null; };
      return { fps: game.fps, cpuMs: game.frameMs || 0, gpuMs: n(29), gpuPeakMs: n(24), gpuRenderMs: n(19), gpuTickMs: n(20), timestamps: Module._sgw_stat(27) === 1,
        frame: game.frame, tick: Module._sgw_stat(1) };
    },
    // every component instance's values, read back from the GPU: [{ type, entity, alive, enabled, started, ...fields }]
    dumpComponents() {
      return betweenFrames(async () => {
        const file = "/tmp/sgpu-components.json";
        FS.mkdirTree("/tmp");
        check(await Module.ccall("sgw_dump_components", "number", ["string"], [file], { async: true }), "dumpComponents");
        return JSON.parse(FS.readFile(file, { encoding: "utf8" }));
      });
    },
    // one component type's instances, read back from the GPU (two small readbacks: a few times a second at most)
    component(type) {
      return betweenFrames(async () => {
        const p = await Module.ccall("sgw_component_json", "number", ["string"], [String(type)], { async: true });
        return p ? JSON.parse(Module.UTF8ToString(p)) : null;
      });
    },
    // files written after the start (streamed assets): the runtime takes them, as one batch
    filesChanged(paths) {
      return betweenFrames(async () => {
        for (const p of paths) check(await Module.ccall("sgw_file_changed", "number", ["string"], [String(p)], { async: true }), "filesChanged");
        check(await Module.ccall("sgw_file_changed", "number", ["string"], [""], { async: true }), "filesChanged");
      });
    },
    // the staged download's later packs (null: this game has none); onStream(state) as they arrive
    async startStream(onStream) {
      if (!manifest.pending || !manifest.pending.length) return null;
      const streamModule = "./stream.js";
      const { startStream } = await import(streamModule + V);
      return startStream({ game, base, fetchBytes, query: V, onProgress: onStream });
    },
    // the WGSL the browser compiles for a component type's programs: { "Spinner.OnFixedUpdate": "...wgsl...", ... }
    // (from the SPIR-V of the programs last compiled or loaded, through the same translation the runtime uses)
    wgsl(type) {
      const out = {};
      for (const [name, p] of Object.entries(Module.sgpuPrograms || {})) {
        if (type && name.split(".")[0] !== type) continue;
        try {
          const b = FS.readFile(p.spv);
          out[name] = Module.sgpuTranslateRaw(new Uint32Array(b.buffer, b.byteOffset, b.byteLength >> 2));
        } catch (e) { out[name] = "// " + String(e && e.message || e); }
      }
      return out;
    },
  };

  // ---- frames
  game = {
    Module, device, errors, frame: 0, room, net: sgpuNet && sgpuNet.status, stopped: false, translated, name: Module.UTF8ToString(Module._sgw_name()),
    adapter: adapterInfo, get quality() { return quality; },
    fps: 0, lockPointer: () => canvas.requestPointerLock && canvas.requestPointerLock(),
    // browsers start audio only after a user gesture: call from a click or key handler
    resumeAudio() { const ma = window.miniaudio; if (ma && ma.devices) for (const d of ma.devices) if (d && d.webaudio && d.webaudio.state !== "running") d.webaudio.resume().catch(() => {}); },
    // loading isn't over until the pipelines the first frames created are compiled: true when they are
    compileStatus, loadProfile,
    stop() { this.stopped = true; },
    ...bridge,
  };
  let last = performance.now(), fpsT = last, fpsN = 0;
  let busy = false;
  // at most two frames of GPU work queued: without it a slow GPU falls further behind every frame (vkweb waits only
  // for submissions that read back), and the time between frames no longer tells how slow the GPU is
  const inflight = [];
  // automatic quality: after the start, a GPU that needs more than ~40 ms for a frame (vkweb timestamps: rendering
  // plus one tick; web_main.c caps the ticks) gets a lower resolution, in steps down to half
  // (after the first 300 frames, whose pipelines may still compile; two slow checks in a row)
  let qualityT = 0, slowChecks = 0;
  const adjustQuality = (now) => {
    if (!autoQuality || game.frame < 300 || now - qualityT < 2000) return;
    qualityT = now;
    const render = Module._sgw_stat(19), tick = Module._sgw_stat(20);
    if (render < 0) return;
    const frame = render + Math.max(0, tick);
    slowChecks = frame > 40 ? slowChecks + 1 : 0;
    if (slowChecks >= 2 && quality > 0.5) {
      slowChecks = 0;
      quality = Math.max(0.5, quality * 0.8);
      console.log(`sgpu: the GPU needs ${frame.toFixed(0)} ms a frame (render ${render.toFixed(1)}, tick ${tick.toFixed(1)}): resolution x${quality.toFixed(2)}`);
    }
  };
  // animation frames; while the page is hidden (a host in a background tab) timers keep the game and its network going
  let lastTick = performance.now();
  let rafPending = false;
  const schedule = () => { if (!rafPending) { rafPending = true; requestAnimationFrame((t) => { rafPending = false; tick(t); }); } };
  // no animation frames for a while (a hidden tab, a background page): a timer keeps the game and its network going
  setInterval(() => { if (!game.stopped && performance.now() - lastTick > 100) tick(performance.now()); }, 20);
  const tick = async (now) => {
    if (game.stopped) return;
    lastTick = performance.now();
    schedule();
    if (busy) return;
    busy = true;
    try {
      const [w, h] = size();
      if (w !== canvas.width || h !== canvas.height) { canvas.width = w; canvas.height = h; call("sgw_resize", w, h); display(); }
      const dt = fixedDt > 0 ? fixedDt : Math.min(Math.max((now - last) / 1000, 0), 0.1);
      last = now;
      for (const s of script) if (s.frame === game.frame) {
        if (s.motion) call("sgw_mouse_delta", s.dx, s.dy);
        else if (s.point) call("sgw_mouse_move", s.x, canvas.height - s.y);
        else if (s.key >= 1000 && s.key <= 1002) call("sgw_mouse_button", s.key - 1000, s.down);
        else call("sgw_key", s.key, s.down);
      }
      while (inflight.length >= 2) await inflight.shift();
      if (game.stopped) return;
      while (between.length) await between.shift()();   // the page bridge's calls into the runtime
      const tf = performance.now();
      const r = await Module.ccall("sgw_frame", "number", ["number"], [dt], { async: true });
      inflight.push(device.queue.onSubmittedWorkDone().catch(() => {}));
      adjustQuality(tf);
      game.frameMs = (game.frameMs || 0) * 0.95 + (performance.now() - tf) * 0.05;
      if (r !== 0) {
        game.stopped = true;
        game.error = Module.UTF8ToString(Module._sgw_error());
        console.error("sgpu: " + game.error);
        onError(game.error);
        return;
      }
      game.frame++;
      fpsN++;
      if (maxFrames && game.frame >= maxFrames) game.stopped = true;
      if (now - fpsT > 500) { game.fps = fpsN * 1000 / (now - fpsT); fpsT = now; fpsN = 0; }
      if (stats || sgpuNet) game.stats = { players: Module._sgw_stat(6), netRole: Module._sgw_stat(7), rtt: Module._sgw_stat(8), frame: Module._sgw_stat(0), tick: Module._sgw_stat(1), gpuMs: Module._sgw_stat(2), soundFrames: Module._sgw_stat(4), bodies: Module._sgw_stat(5),
        gpuRenderMs: Module._sgw_stat(19), gpuTickMs: Module._sgw_stat(20), tickCap: Module._sgw_stat(21), cappedFrames: Module._sgw_stat(22), longestChunkMs: Module._sgw_stat(23),
        longestFrameMs: Module._sgw_stat(24), chunks: Module._sgw_stat(25), splits: Module._sgw_stat(26), timestamps: Module._sgw_stat(27), quality };
    } catch (e) {
      game.stopped = true;
      game.error = String(e && e.stack || e);
      console.error(e);
      onError(String(e && e.message || e));
    } finally {
      busy = false;
    }
  };
  schedule();
  return game;
}
