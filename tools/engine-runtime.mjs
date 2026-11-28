// The engine an export runs with, always built from the engine sources as they are now.
//
// A web export compiles the game with the native player and ships the web runtime: both must come from the same
// sources, or the page asks for SPIR-V the native compile never made ("no precompiled SPIR-V ... no glslang") and the
// game's components are missing. Nobody should have to remember to rebuild either, so:
//   1. a hash of the engine sources (src, include, shaders, third_party, mac, web/src, web/vkweb, web/compat: names and
//      contents, ~0.2 s) names the set;
//   2. the repository's own builds are used when they are of these sources (web/build/sources.json, written by
//      tools/web/build.mjs; the native build and the kernels by file times);
//   3. otherwise build/export-runtime/<hash>/ is used, and built when missing (native player + libsgpu, the web runtime,
//      the physics kernels: ~30 s on an M1 Pro). The last three sets are kept.
// No team lock is taken here: whoever runs the export runs a heavy process and holds a slot of the team's build lock
// for all of it (editor-rs/tools/slot; a nested lock would wait for itself). Only this folder is written, never build/
// itself, so no --exclusive is needed. Two exports building the same set meet at <hash>.building (the second waits).
//
//   import { engineRuntime } from "./engine-runtime.mjs";
//   const rt = await engineRuntime({ log, progress, web: true, kernels: true });
//   rt = { hash, player, runtime (web build dir), kernels (dir with physics/), built: bool, source: "repo" | "cache" }
//   node tools/engine-runtime.mjs [--json]      prints which set an export would use (building it if needed)
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const REPO = path.resolve(here, "..");
const SOURCE_DIRS = ["src", "include", "shaders", "third_party", "mac", "web/src", "web/vkweb", "web/compat"];
const SOURCE_EXT = /\.(c|h|m|mm|cpp|hpp|inl|glsl|hlsl|hlsli|comp|frag|vert|json|mjs)$/i;
const exe = process.platform === "win32" ? ".exe" : "";
const LIB = process.platform === "win32" ? "sgpu.dll" : process.platform === "darwin" ? "libsgpu.dylib" : "libsgpu.so";

function sourceFiles() {
  const out = [];
  const walk = (dir, rel) => {
    let list;
    try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of list.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (e.name.startsWith(".") || e.name === "node_modules" || e.name === "build" || e.name === "obj") continue;
      const p = path.join(dir, e.name), r = rel + "/" + e.name;
      if (e.isDirectory()) walk(p, r);
      else if (SOURCE_EXT.test(e.name)) out.push([r, p]);
    }
  };
  for (const d of SOURCE_DIRS) walk(path.join(REPO, d), d);
  return out;
}

/** { hash, newest: { t, file } } of the engine sources now. */
export function engineSources() {
  const h = crypto.createHash("sha256");
  let newest = { t: 0, file: "" };
  for (const [r, p] of sourceFiles()) {
    h.update(r + "\0"); h.update(fs.readFileSync(p)); h.update("\0");
    const t = fs.statSync(p).mtimeMs;
    if (t > newest.t) newest = { t, file: r };
  }
  return { hash: h.digest("hex").slice(0, 16), newest };
}

const run = (cmd, args, env, onLine) => new Promise((resolve) => {
  const p = spawn(cmd, args, { cwd: REPO, env: { ...process.env, ...env } });
  let text = "";
  const take = (d) => { text += d; for (const l of String(d).split("\n")) if (l.trim() && onLine) onLine(l); };
  p.stdout.on("data", take); p.stderr.on("data", take);
  p.on("error", (e) => resolve({ code: -1, text: text + String(e) }));
  p.on("close", (code) => resolve({ code, text }));
});

/**
 * The player, web runtime and kernels of the current engine sources; builds them when no set matches.
 * opts: { log(text), progress(fraction 0..1, text), web: true (needs the web runtime), kernels: true }
 */
export async function engineRuntime({ log = () => {}, progress = () => {}, web = true, kernels = true } = {}) {
  const { hash, newest } = engineSources();
  const repoWeb = path.join(REPO, "web", "build"), repoKernels = path.join(REPO, "web", "build", "sgpu-shaders");
  const repoPlayer = path.join(REPO, "build", "sgpu-player" + exe), repoLib = path.join(REPO, "build", LIB);
  const mtime = (f) => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };
  const stampOf = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, "sources.json"), "utf8")).hash; } catch { return null; } };
  // the newest physics source decides whether kernels are current
  const physNewest = sourceFiles().filter(([r]) => r.startsWith("shaders/physics/")).reduce((t, [, p]) => Math.max(t, mtime(p)), 0);
  const kernelsFresh = (dir) => { try { const d = path.join(dir, "physics"); const l = fs.readdirSync(d).filter((f) => f.endsWith(".spv")); return l.length > 0 && l.every((f) => mtime(path.join(d, f)) >= physNewest); } catch { return false; } };

  // 2. the repository's builds
  const repoNative = fs.existsSync(repoPlayer) && Math.min(mtime(repoPlayer), mtime(repoLib)) >= newest.t;
  const repoWebOk = !web || stampOf(repoWeb) === hash;
  const repoKernelsOk = !kernels || kernelsFresh(repoKernels);
  if (repoNative && repoWebOk && repoKernelsOk)
    return { hash, player: repoPlayer, runtime: repoWeb, kernels: repoKernels, built: false, source: "repo" };

  // 3. a cached set of these sources, or a new one
  const root = path.join(REPO, "build", "export-runtime"), dir = path.join(root, hash);
  const set = { hash, player: path.join(dir, "native", "sgpu-player" + exe), runtime: path.join(dir, "web"), kernels: path.join(dir, "kernels"), source: "cache" };
  const ok = (f) => fs.existsSync(path.join(dir, f));
  if (ok("native.ok") && (!web || ok("web.ok")) && (!kernels || ok("kernels.ok"))) { fs.utimesSync(dir, new Date(), new Date()); return { ...set, built: false }; }
  // one builder per set: another export building the same sources holds <dir>.building (mkdir is atomic); wait for it
  // (at most 5 minutes), then use what it built. A stale marker (over 10 minutes old: a killed build) is taken over.
  const marker = dir + ".building";
  fs.mkdirSync(root, { recursive: true });
  for (const t0 = Date.now(); ;) {
    try { fs.mkdirSync(marker); break; } catch { }
    if (Date.now() - mtime(marker) > 10 * 60 * 1000) { fs.rmSync(marker, { recursive: true, force: true }); continue; }
    if (Date.now() - t0 > 5 * 60 * 1000) throw new Error(`another export has been building the engine in ${path.relative(REPO, dir)} for over 5 minutes`);
    progress(0.05, "waiting for another export that is building the same engine");
    await new Promise((r) => setTimeout(r, 2000));
  }
  try {
    if (ok("native.ok") && (!web || ok("web.ok")) && (!kernels || ok("kernels.ok"))) return { ...set, built: false };
    return await buildSet();
  } finally { fs.rmSync(marker, { recursive: true, force: true }); }

  async function buildSet() {
  const why = [!repoNative && `the native player is older than ${newest.file}`, !repoWebOk && "the web runtime was built from other sources",
    !repoKernelsOk && "the physics kernels are older than their sources"].filter(Boolean).join("; ");
  log(`building the engine for this export (${why}) -> ${path.relative(REPO, dir)}`);
  fs.mkdirSync(dir, { recursive: true });
  const toolchain = process.env.SGPU_TOOLCHAIN || (fs.existsSync(path.join(REPO, ".toolchain")) ? fs.realpathSync(path.join(REPO, ".toolchain")) : "");
  const env = toolchain ? { SGPU_TOOLCHAIN: toolchain } : {};
  const t0 = Date.now();
  const fail = (what, r) => { throw new Error(`building the engine (${what}) failed; the engine sources may be mid-edit:\n${r.text.split("\n").filter((l) => /error|Error|failed/.test(l)).slice(0, 12).join("\n") || r.text.slice(-1500)}`); };
  if (!ok("native.ok")) {
    progress(0.1, "building the native engine");
    const r = await run(process.execPath, ["build.mjs", "--build-dir", path.join(dir, "native")], env);
    if (r.code !== 0) fail("native", r);
    fs.writeFileSync(path.join(dir, "native.ok"), "");
  }
  if (web && !ok("web.ok")) {
    progress(0.4, "building the web runtime");
    const r = await run(process.execPath, ["tools/web/build.mjs", "--jobs", process.env.SGPU_JOBS || "4", "--out", set.runtime, "--gen", path.join(dir, "native", "gen")], env);
    if (r.code !== 0) fail("web runtime", r);
    fs.writeFileSync(path.join(dir, "web.ok"), "");
  }
  if (kernels && !ok("kernels.ok")) {
    progress(0.8, "compiling the physics kernels");
    const r = await run(process.execPath, ["tools/web/kernels.mjs", "--out", set.kernels], { ...env, SGPU_JOBS: process.env.SGPU_JOBS || "4" });
    if (r.code !== 0) fail("physics kernels", r);
    fs.writeFileSync(path.join(dir, "kernels.ok"), "");
  }
  log(`engine built in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  // keep the three newest sets; never one used or built in the last hour (another export may be running from it)
  try {
    const old = fs.readdirSync(root).filter((n) => /^[0-9a-f]{16}$/.test(n)).map((n) => path.join(root, n)).filter((p) => fs.statSync(p).isDirectory())
      .sort((a, b) => mtime(b) - mtime(a)).slice(3).filter((p) => Date.now() - mtime(p) > 60 * 60 * 1000 && !fs.existsSync(p + ".building"));
    for (const p of old) fs.rmSync(p, { recursive: true, force: true });
  } catch { }
  return { ...set, built: true };
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const rt = await engineRuntime({ log: (m) => console.error(m), progress: (f, m) => console.error(`[${Math.round(f * 100)}%] ${m}`) });
    console.log(process.argv.includes("--json") ? JSON.stringify(rt) : `${rt.source} ${rt.hash}\n  player  ${rt.player}\n  runtime ${rt.runtime}\n  kernels ${rt.kernels}`);
  } catch (e) { console.error(String(e.message || e)); process.exit(1); }
}
