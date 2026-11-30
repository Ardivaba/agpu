// Builds the web runtime: the sgpu C sources + vkweb (Vulkan on WebGPU) with emscripten into
// web/build/sgpu.js + sgpu.wasm (an ES module factory: `import createSgpu from "./sgpu.js"`).
//   node tools/web/build.mjs [--debug] [--profiling] [--clean] [-v] [--out DIR] [--jobs N]
// --out DIR: a private build (objects and sgpu.js/.wasm in DIR; export.mjs --runtime DIR packs it).
// SGPU_TOOLCHAIN=dir: the .toolchain to use (a copy of the sources elsewhere; emscripten erases its cache when
// it is reached through another path, so never link the toolchain folder into a copy).
// Needs `node tools/fetch-toolchain.mjs --web` and the native build's generated headers
// (`node build.mjs --shaders` writes build/gen/sg_engine_shaders.h).
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { NATIVE, TOOLCHAIN, PY, EMCC, emEnv } from "./emenv.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const args = new Set(argv);
const OUT = argv.includes("--out") ? path.resolve(argv[argv.indexOf("--out") + 1]) : path.join(NATIVE, "web", "build");
const OBJ = path.join(OUT, "obj");
// the engine sources this build is made from (tools/engine-runtime.mjs: exports use a web runtime only of the current
// sources; taken before compiling, so an edit during the build makes it out of date, as it is)
const { engineSources } = await import("../engine-runtime.mjs");
const SOURCES = engineSources().hash;

const debug = args.has("--debug");
// --profiling: keep function names in the .wasm (Chrome DevTools / CDP CPU profiles show C functions)
const profiling = args.has("--profiling");
const verbose = args.has("-v");
if (args.has("--clean")) fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OBJ, { recursive: true });

if (!fs.existsSync(EMCC)) { console.error("emsdk missing: run node tools/fetch-toolchain.mjs --web"); process.exit(1); }
// --gen DIR: the generated engine headers of a private native build (node build.mjs --build-dir X --shaders: X/gen)
const GEN = argv.includes("--gen") ? path.resolve(argv[argv.indexOf("--gen") + 1]) : path.join(NATIVE, "build", "gen");
if (!fs.existsSync(path.join(GEN, "sg_engine_shaders.h"))) { console.error("build/gen/sg_engine_shaders.h missing: run node build.mjs --shaders"); process.exit(1); }

const env = emEnv;
// --jobs N (or SGPU_JOBS): compiles at a time (default: the cores, 12 at most)
const JOBS = Math.max(1, +(argv.includes("--jobs") ? argv[argv.indexOf("--jobs") + 1] : process.env.SGPU_JOBS) || Math.min(os.cpus().length, 12));

function run(argv) {
  return new Promise((resolve) => {
    if (verbose) console.log(argv.join(" "));
    const p = spawn(PY, [EMCC, ...argv], { env, cwd: NATIVE, windowsHide: true });
    let out = "";
    p.stdout.on("data", d => out += d);
    p.stderr.on("data", d => out += d);
    p.on("close", code => resolve({ code, out }));
  });
}

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (p.endsWith(".c")) out.push(p);
  }
  return out;
}

const sources = [
  ...walk(path.join(NATIVE, "src")).filter(p => !p.includes(path.sep + "player" + path.sep)),
  path.join(NATIVE, "third_party", "cjson", "cJSON.c"),
  path.join(NATIVE, "third_party", "stb", "stb_impl.c"),
  path.join(NATIVE, "third_party", "volk", "volk.c"),
  path.join(NATIVE, "web", "compat", "windows_compat.c"),
  path.join(NATIVE, "web", "compat", "net_web.c"),
  path.join(NATIVE, "web", "compat", "tools_web.c"),
  ...walk(path.join(NATIVE, "web", "vkweb")),
  path.join(NATIVE, "web", "src", "web_main.c"),
];

const INCLUDES = [
  "web/compat", "web/vkweb", "include", "src", "src/core", "third_party/volk", "third_party/cjson", "third_party/stb", "third_party/miniaudio",
].map(p => "-I" + path.join(NATIVE, p)).concat(["-I" + path.join(TOOLCHAIN, "vulkan-headers", "include"), "-I" + GEN]);
const CFLAGS = ["-std=gnu11", debug ? "-O1" : "-O2", ...(debug ? ["-g"] : []), "-fno-strict-aliasing", "-DNOMINMAX",
  "-D_CRT_SECURE_NO_WARNINGS", "-DSGPU_WEB=1", "-include", path.join(NATIVE, "web", "compat", "sgpu_web_prelude.h"), "-Wno-unused-parameter", "-Wno-unused-function", "--use-port=emdawnwebgpu"];

const mtime = p => { try { return fs.statSync(p).mtimeMs; } catch { return 0; } };
function stale(obj, src, key) {
  const o = mtime(obj);
  if (!o || mtime(src) > o) return true;
  try { if (fs.readFileSync(obj + ".flags", "utf8") !== key) return true; } catch { return true; }
  let text;
  try { text = fs.readFileSync(obj.replace(/\.o$/, ".d"), "utf8"); } catch { return true; }
  const files = text.replace(/\\\r?\n/g, " ").split(/:\s/).slice(1).join(" ").split(/(?<!\\)\s+/).map(s => s.replace(/\\ /g, " ").trim()).filter(Boolean);
  return files.some(f => { const t = mtime(path.isAbsolute(f) ? f : path.join(NATIVE, f)); return !t || t > o; });
}

const jobs = [];
for (const src of sources) {
  const rel = path.relative(NATIVE, src).replace(/[\\/]/g, "_");
  const obj = path.join(OBJ, rel.replace(/\.c$/, ".o"));
  const extra = [];
  if (src.endsWith("volk.c")) extra.push("-DvolkInitialize=volk_unused_initialize", "-DVK_USE_PLATFORM_WIN32_KHR");
  // the UDP transport's sockets go to the WebRTC datagram layer (web/compat/net_web.h)
  if (src.endsWith(path.join("net", "net_udp.c"))) extra.push("-include", path.join(NATIVE, "web", "compat", "net_web.h"));
  const key = [...CFLAGS, ...extra].join(" ");
  if (!stale(obj, src, key)) continue;
  jobs.push({ src, obj, argv: ["-c", src, "-o", obj, "-MMD", "-MF", obj.replace(/\.o$/, ".d"), ...CFLAGS, ...extra, ...INCLUDES], key });
}

let failed = false;
const t0 = Date.now();
let next = 0;
await Promise.all(Array.from({ length: JOBS }, async () => {
  while (next < jobs.length) {
    const j = jobs[next++];
    const r = await run(j.argv);
    const out = r.out.split("\n").filter(l => l.trim() && !/^cache:INFO|^ports:INFO|^system_libs:INFO|^shared:INFO/.test(l)).join("\n");
    if (r.code !== 0) { failed = true; console.error(`FAILED ${path.relative(NATIVE, j.src)}\n${out}`); }
    else {
      if (out && verbose) console.log(out);
      fs.writeFileSync(j.obj + ".flags", j.key);
    }
  }
}));
if (failed) process.exit(1);
console.log(`compiled ${jobs.length} files in ${((Date.now() - t0) / 1000).toFixed(1)} s`);

const objs = sources.map(src => path.join(OBJ, path.relative(NATIVE, src).replace(/[\\/]/g, "_").replace(/\.c$/, ".o")));
const exportsList = ["_sgw_start", "_sgw_frame", "_sgw_resize", "_sgw_key", "_sgw_mouse_move", "_sgw_mouse_button", "_sgw_mouse_delta",
  "_sgw_pointer_lock", "_sgw_focus_lost", "_sgw_touch", "_sgw_motion", "_sgw_display", "_sgw_touch_screen", "_sgw_error", "_sgw_name", "_sgw_stat", "_sgw_profile_report", "_sgw_net_host", "_sgw_net_join", "_sgw_net_set_name", "_sgw_dump_components", "_sgw_set_scene", "_sgw_reset", "_sgw_pause", "_sgw_file_changed", "_sgw_component_json", "_main", "_malloc", "_free"];
// two builds of the same objects: JSPI (Chrome/Edge 137+: the runtime's GPU waits suspend the WebAssembly stack) and
// Asyncify (everywhere else, bigger and a little slower); the page picks one (js/player.js)
const linkFor = (name, async) => [
  ...objs, "-o", path.join(OUT, name + ".js"), "--use-port=emdawnwebgpu", "-sDEFAULT_TO_CXX",
  debug ? "-O1" : "-O2", ...(debug ? ["-g"] : []), ...(profiling ? ["--profiling-funcs"] : []),
  ...(async === "jspi" ? ["-sJSPI", "-sJSPI_EXPORTS=sgw_start,sgw_frame,sgw_dump_components,sgw_set_scene,sgw_reset,sgw_file_changed,sgw_component_json"] : ["-sASYNCIFY", "-sASYNCIFY_STACK_SIZE=1048576"]),
  "-sMODULARIZE", "-sEXPORT_ES6", "-sEXPORT_NAME=createSgpu", "-sENVIRONMENT=web",
  "-sALLOW_MEMORY_GROWTH", "-sINITIAL_MEMORY=128MB", "-sMAXIMUM_MEMORY=4GB", "-sSTACK_SIZE=8MB",
  "-sFORCE_FILESYSTEM", "-sINVOKE_RUN=0",
  `-sEXPORTED_FUNCTIONS=${exportsList.join(",")}`,
  "-sEXPORTED_RUNTIME_METHODS=FS,ccall,cwrap,UTF8ToString,stringToUTF8,lengthBytesUTF8,HEAPU8,HEAPU32,HEAP32,HEAP16,HEAPU16,HEAPF32,HEAPF64,WebGPU,ENV",
];
const results = JOBS < 8 ? [await run(linkFor("sgpu", "jspi")), await run(linkFor("sgpu-asyncify", "asyncify"))] : await Promise.all([run(linkFor("sgpu", "jspi")), run(linkFor("sgpu-asyncify", "asyncify"))]);
for (const r of results) {
  const out = r.out.split("\n").filter(l => l.trim() && !/INFO/.test(l)).join("\n");
  if (r.code !== 0) { console.error(`link failed\n${out}`); process.exit(1); }
  if (out) console.log(out);
}
fs.writeFileSync(path.join(OUT, "sources.json"), JSON.stringify({ hash: SOURCES, built: new Date().toISOString() }));
const size = fs.statSync(path.join(OUT, "sgpu.wasm")).size;
console.log(`-> ${path.relative(process.cwd(), path.join(OUT, "sgpu.js"))} (+ sgpu.wasm, ${(size / 1048576).toFixed(1)} MB) in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
