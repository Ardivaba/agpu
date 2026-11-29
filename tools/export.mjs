// "Export": one command line for the editor (and for anyone) that builds a game for a target and reports as JSON lines.
//
//   node tools/export.mjs <project dir> --target web|macos|windows|android|ios --out <dir>
//                         [--name "My Game"] [--all] [--allow-non-redistributable] [--no-physics]
//                         [--layout app|folder]          (macos)
//                         [--abi arm64-v8a|x86_64|all] [--package ID] [--orientation O] [--release --keystore ...]   (android)
//                         [--sdk simulator|device|catalyst] [--bundle-id ID] [--team T --identity I --profile P]   (ios)
//                         [--tools] [--fresh]            (web: ship the page's compilers; empty the shader cache first)
//                         [--physics]                    (web: ship the physics kernels although the game names no physics)
//                         [--serve [--port N] [--open]]  (web: then serve the folder on http://localhost until stopped)
//
//   web      -> <out>/            a static website (tools/web/export.mjs --compile): index.html, the runtime, game/, shaders/,
//               README.md (how to host it anywhere). --serve: after the result, serves it on localhost and prints
//               {"event":"serve","url":"http://localhost:8090/index.html"}; runs until SIGINT / SIGTERM (Ctrl-C), then exits 0.
//               --open also opens that URL in the default browser (never in tests). Deploy: any static host (README.md),
//               or `node tools/web/deploy.mjs <out> --project ID [--site SITE]` for Firebase Hosting.
//   macos    -> <out>/<Name>.app  (tools/package.mjs; --layout folder: <out>/<Name>/)
//   windows  -> <out>/<Name>/     (tools/package.mjs, on Windows)
//   android  -> <out>/<Name>.apk  (tools/android/export.mjs, on a Mac: baked like macos, then the NDK-built runtime,
//               aapt2, zipalign, apksigner; docs/android.md). Its result adds "apk", "package", "activity", "abis".
//               tools/android/run.mjs <apk> installs and starts it on a device or a headless emulator.
//   ios      -> <out>/<Name>.app  (tools/ios/package.mjs, on a Mac: baked like macos, then the iOS player (Xcode's SDK;
//               --sdk catalyst needs none), Info.plist, icons, signed ad hoc / with --identity + --profile for devices;
//               docs/ios.md). Its result adds "bundleId", "sdk", "signed". tools/ios/run.mjs <app> boots a simulator
//               headless, installs and starts it.
//
// Every target ships the project's export set (tools/export-set.mjs): what the scenes use. --all ships the whole folder.
//
// Output: stdout carries one JSON object per line, each line prefixed "AGPU_EXPORT " (other lines are tool noise and can
// be shown as a log or dropped):
//   {"event":"progress","step":"engine|export-set|compile|files|shaders|runtime|kernels|sign|verify|done","fraction":0.35,"message":"..."}
//       "engine": the engine sources changed since the last build, so the export builds the engine it runs with first
//       (tools/engine-runtime.mjs, ~30 s, cached by a hash of the sources in build/export-runtime/)
//   {"event":"log","message":"..."}                         a line worth showing (left-out lists, credits, warnings)
//   {"event":"result","ok":true,"target":"web","out":"<dir>","name":"...","files":N,"bytes":N, ...}       the last line (--serve: then one {"event":"serve","url"} line)
//       web adds:    "build" (the bundle's id), "open": "<out>/index.html", "shaders", "shaderFailures": []
//       native adds: "launcher" (what to start), "layout", "arch", "verified": [{scene, frames, gpu_ms, device, seconds}], "notes": []
//       both add:    "exportSet": {files, bytes, leftOut: [{path, why, size}], leftOutBytes, attribution: [{source, license, items, files}],
//                                  warnings: [], nonRedistributable: [{source, items}]}   (absent with --all)
//   {"event":"result","ok":false,"target":"...","step":"<where it stopped>","error":"<text>", "exportSet"?: {...}}
// Exit code: 0 fine, 1 failed, 2 usage, 3 stopped because a shipped asset's source says it is not redistributable (the
// result's exportSet.nonRedistributable names them; run again with --allow-non-redistributable once the user agrees).
// Cancel: kill the process (the output folder is then incomplete; an export always starts by emptying its own folder).
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const VALUE = new Set(["--target", "--out", "--name", "--layout", "--player", "--runtime", "--bundle-id", "--frames", "--port", "--kernels",
  "--abi", "--package", "--orientation", "--version", "--version-code", "--keystore", "--ks-pass", "--key-alias", "--key-pass",
  "--sdk", "--team", "--identity", "--profile", "--build"]);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const positional = argv.filter((a, i) => !a.startsWith("--") && !VALUE.has(argv[i - 1]));
const emit = (o) => console.log("AGPU_EXPORT " + JSON.stringify(o));
const target = opt("--target", "");
const usage = (m) => { emit({ event: "result", ok: false, target, step: "start", error: m }); process.exit(2); };
if (!positional[0]) usage("usage: node tools/export.mjs <project dir> --target web|macos|windows|android|ios --out <dir>");
if (!["web", "macos", "windows", "android", "ios"].includes(target)) usage("--target is web, macos, windows, android or ios");
if (!opt("--out")) usage("--out <dir> is required");
let project = path.resolve(positional[0]);
if (/\.json$/i.test(project)) project = path.dirname(project);
if (!fs.existsSync(project)) usage(`${project} does not exist`);
const out = path.resolve(opt("--out"));
const pass = (names) => names.flatMap((n) => (argv.includes(n) ? (VALUE.has(n) ? [n, opt(n)] : [n]) : []));

function lines(child, onLine) {
  return new Promise((resolve) => {
    let open = 2;
    const done = () => { if (--open === 0) child.on("close", resolve); };
    for (const s of [child.stdout, child.stderr]) readline.createInterface({ input: s }).on("line", onLine).on("close", done);
  });
}

if (target !== "web") {
  // tools/package.mjs (and tools/android/export.mjs) speak the protocol themselves
  const child = target === "ios"
    ? spawn(process.execPath, [path.join(here, "ios", "package.mjs"), project, "--out", out, "--json",
      ...pass(["--name", "--all", "--allow-non-redistributable", "--no-physics", "--player", "--frames", "--sdk", "--bundle-id", "--orientation", "--version",
        "--build", "--team", "--identity", "--profile"])])
    : target === "android"
    ? spawn(process.execPath, [path.join(here, "android", "export.mjs"), project, "--out", out, "--json",
      ...pass(["--name", "--all", "--allow-non-redistributable", "--no-physics", "--player", "--frames", "--abi", "--package", "--orientation", "--version",
        "--version-code", "--release", "--keystore", "--ks-pass", "--key-alias", "--key-pass"])])
    : spawn(process.execPath, [path.join(here, "package.mjs"), project, "--out", out, "--platform", target, "--json",
      ...pass(["--name", "--layout", "--all", "--allow-non-redistributable", "--no-physics", "--player", "--bundle-id", "--frames", "--no-verify"])]);
  let last = null;
  const code = await lines(child, (l) => {
    if (l.startsWith("AGPU_EXPORT ")) { try { const o = JSON.parse(l.slice(12)); if (o.event === "result") last = o; } catch { } console.log(l); }
    else if (l.trim() && !/^\(node:|^Reparsing|^To eliminate|^\(Use `node/.test(l)) emit({ event: "log", message: l });
  });
  if (!last) emit({ event: "result", ok: false, target, step: "start", error: `the packager stopped without a result (exit ${code})` });
  process.exit(code ?? 1);
}

// ---- web: tools/web/export.mjs prints text; its lines become progress
emit({ event: "progress", step: "compile", fraction: 0.05, message: "compiling the game's code and shaders with the native player" });
const child = spawn(process.execPath, [path.join(here, "web", "export.mjs"), "--game", project, "--out", out, "--compile",
  ...(opt("--name") ? ["--title", opt("--name")] : []), ...pass(["--all", "--allow-non-redistributable", "--no-physics", "--physics", "--allow-stale-runtime", "--tools", "--fresh", "--player", "--runtime", "--kernels"])]);
let result = null, step = "compile", engineAt = 0;
const tail = [];
const progress = (s, fraction, message) => { step = s; emit({ event: "progress", step: s, fraction, message }); };
const code = await lines(child, (l) => {
  if (/^\(node:|^Reparsing|^To eliminate|^\(Use `node/.test(l) || !l.trim()) return;
  tail.push(l); if (tail.length > 40) tail.shift();
  if (l.startsWith("SGPU_WEB_EXPORT ")) { try { result = JSON.parse(l.slice(16)); } catch { } return; }
  if (/^engine: /.test(l)) { const m = /^engine: (?:\[(\d+)%\] )?(.*)$/.exec(l); if (m[1]) engineAt = +m[1] / 100; progress("engine", 0.02 + 0.03 * engineAt, m[2]); return; }
  if (/^compiled .* with the native player/.test(l)) progress("export-set", 0.45, "working out what the scenes use");
  else if (/^(export set|--only): \d+ listed/.test(l)) progress("shaders", 0.6, "translating the shaders to WGSL");
  else if (/^shaders: /.test(l)) progress("runtime", 0.9, l);
  else if (/^-> /.test(l)) progress("done", 1, l.slice(3));
  else emit({ event: "log", message: l });
});
if (code === 0 && result) {
  emit({ event: "result", ok: true, target, out: result.out, name: result.title, build: result.build, open: path.join(result.out, "index.html"), files: result.files, bytes: result.bytes,
    gameBytes: result.gameBytes, shaders: result.shaders, shaderFailures: result.shaderFailures, ...(result.exportSet ? { exportSet: result.exportSet } : {}) });
  if (!argv.includes("--serve")) process.exit(0);
  // --serve: the folder on localhost, compressed as a static host would, until stopped
  const { serve } = await import("./web/browser.mjs");
  let srv = null;
  for (let port = +opt("--port", "8090"), tries = 0; !srv && tries < 20; port++, tries++) { try { srv = await serve(result.out, { port, compress: true }); } catch { } }
  if (!srv) { emit({ event: "log", message: "--serve: no free port from " + opt("--port", "8090") }); process.exit(1); }
  const url = `${srv.url}/index.html`;
  emit({ event: "serve", url, out: result.out });
  console.error(`serving ${result.out} at ${url} (Ctrl-C stops)`);
  if (argv.includes("--open")) spawn(process.platform === "win32" ? "cmd" : process.platform === "darwin" ? "open" : "xdg-open", process.platform === "win32" ? ["/c", "start", "", url] : [url], { detached: true, stdio: "ignore" }).unref();
  const stop = () => { srv.close(); process.exit(0); };
  process.on("SIGINT", stop); process.on("SIGTERM", stop);
  await new Promise(() => { });
}
const errors = tail.filter((l) => /^export: /.test(l));
emit({ event: "result", ok: false, target, step, error: (errors.length ? tail.slice(tail.indexOf(errors[0])) : tail.slice(-12)).join("\n").replace(/^export: /, "") });
process.exit(code || 1);
