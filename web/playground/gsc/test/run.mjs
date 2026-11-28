// Tests gsc in the page against native gsc, in headless Chrome (never a window).
//
//   node web/playground/gsc/test/run.mjs [--all | --only a,b] [--native <dir with gsc(.dll)>] [--port 8102] [--no-build-native]
//
// 1. builds native gsc from the same sources into a private folder (not build/gsharp), unless --native names one
// 2. serves web/playground/gsc under a nested path with no special headers and loads gsc.js in headless Chrome
// 3. compiles examples/cpu-components and examples/scenes (--all: every example with GPU# sources) both ways and
//    compares every <Type>.glsl, manifest.json and diagnostics.txt byte for byte
// 4. compiles sources with errors and compares the diagnostics (file, line, column, message) with native gsc's
// 5. measures start-up and compile times
// Exit code 0 when everything matched.
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const here = path.dirname(fileURLToPath(import.meta.url));
const gscDir = path.dirname(here);
const repo = path.resolve(gscDir, "../../..");
const examples = path.join(repo, "examples");
const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const port = +opt("--port", 8102);

// ---------------------------------------------------------------- tools
function findDotnet() {
  if (process.env.DOTNET) return process.env.DOTNET;
  const home = path.join(os.homedir(), ".dotnet", process.platform === "win32" ? "dotnet.exe" : "dotnet");
  return fs.existsSync(home) ? home : "dotnet";
}
function findBrowser() {
  const c = [process.env.SGPU_BROWSER, "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
    "/usr/bin/google-chrome", "/usr/bin/chromium", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].filter(Boolean);
  for (const p of c) if (fs.existsSync(p)) return p;
  throw new Error("no Chromium-based browser found (set SGPU_BROWSER)");
}
async function findPuppeteer() {
  for (const from of [here, path.join(repo, "tools/web")]) {
    try { return (await import(createRequire(path.join(from, "x.js")).resolve("puppeteer-core"))).default; } catch { }
  }
  throw new Error("puppeteer-core is missing: run `npm install` in web/playground/gsc/test");
}

// ---------------------------------------------------------------- native gsc
const dotnet = findDotnet();
let nativeDir = opt("--native", null);
if (!nativeDir) {
  nativeDir = path.join(os.tmpdir(), "sgpu-gsc-web-test", "native-gsc");
  if (!flag("--no-build-native") || !fs.existsSync(path.join(nativeDir, "gsc.dll"))) {
    console.log("building native gsc ->", nativeDir);
    const r = spawnSync(dotnet, ["build", path.join(repo, "tools/gsharp/gsc"), "-c", "Release", "-o", nativeDir, "-nologo", "-v", "q"], { encoding: "utf8" });
    if (r.status !== 0) { console.error(r.stdout, r.stderr); process.exit(2); }
  }
}
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "sgpu-gsc-web-"));
let runs = 0;

// native gsc on a project folder laid out from `files` -> { glsl: {Type: text}, manifest, diagnostics }
function nativeCompile(files, code) {
  const dir = path.join(scratch, "p" + runs++, "project");
  for (const [rel, text] of Object.entries(files)) {
    const f = path.join(dir, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, text);
  }
  const out = path.join(dir, ".out");
  const r = spawnSync(dotnet, [path.join(nativeDir, "gsc.dll"), path.join(dir, code), "--out", out, "--shown-prefix", code + "/", "--project", dir], { encoding: "utf8" });
  if (r.status !== 0 && r.status !== 1) throw new Error("native gsc failed: " + r.stdout + r.stderr);
  const glsl = {};
  for (const n of fs.readdirSync(out)) if (n.endsWith(".glsl")) glsl[n.slice(0, -5)] = fs.readFileSync(path.join(out, n), "utf8");
  return { glsl, manifest: fs.readFileSync(path.join(out, "manifest.json"), "utf8"), diagnostics: fs.readFileSync(path.join(out, "diagnostics.txt"), "utf8") };
}

// the files of an example project the compiler reads, path -> text
function projectFiles(dir) {
  const files = {};
  let code = "Code";
  const pj = path.join(dir, "project.json");
  if (fs.existsSync(pj)) {
    files["project.json"] = fs.readFileSync(pj, "utf8");
    try { code = JSON.parse(files["project.json"]).sgpu?.components || code; } catch { }
  }
  const ic = path.join(dir, "ProjectSettings/Input.config");
  if (fs.existsSync(ic)) files["ProjectSettings/Input.config"] = fs.readFileSync(ic, "utf8");
  const walk = (sub) => {
    for (const e of fs.readdirSync(path.join(dir, sub), { withFileTypes: true })) {
      if (e.name.startsWith(".")) continue;
      const rel = sub + "/" + e.name, full = path.join(dir, rel);
      if (fs.statSync(full).isDirectory()) walk(rel);
      else if (/\.(gs|gsx|glsl|css)$/i.test(e.name)) files[rel] = fs.readFileSync(full, "utf8");
    }
  };
  if (fs.existsSync(path.join(dir, code))) walk(code);
  return { files, code };
}

// ---------------------------------------------------------------- page
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".wasm": "application/wasm" };
const MOUNT = "/some/nested/path/gsc/";   // a static host, any path, no COOP/COEP headers
let bytesServed = 0;
const server = http.createServer((req, res) => {
  const u = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (!u.startsWith(MOUNT)) { res.writeHead(404); res.end(); return; }
  let file = path.join(gscDir, u.slice(MOUNT.length));
  if (!path.resolve(file).startsWith(gscDir)) { res.writeHead(403); res.end(); return; }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); res.end("not found"); return; }
    bytesServed += data.length;
    res.writeHead(200, { "content-type": TYPES[path.extname(file).toLowerCase()] || "application/octet-stream", "cache-control": "no-cache" });
    res.end(data);
  });
});
await new Promise((ok, no) => { server.once("error", no); server.listen(port, "127.0.0.1", ok); });

const puppeteer = await findPuppeteer();
const browser = await puppeteer.launch({ executablePath: findBrowser(), headless: "new", args: ["--disable-background-timer-throttling", "--disable-renderer-backgrounding"], protocolTimeout: 10 * 60 * 1000 });
let failed = 0;
const fail = (m) => { failed++; console.log("  FAIL " + m); };
const firstDiff = (a, b) => {
  const la = a.split("\n"), lb = b.split("\n");
  for (let i = 0; i < Math.max(la.length, lb.length); i++) if (la[i] !== lb[i]) return `line ${i + 1}:\n      native: ${JSON.stringify(lb[i])}\n      web:    ${JSON.stringify(la[i])}`;
  return "(same lines, different line ends?)";
};

async function openPage() {
  const page = await browser.newPage();
  page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") console.log("  [page " + m.type() + "]", m.text()); });
  page.on("pageerror", (e) => console.log("  [page error]", e.message));
  await page.goto(`http://localhost:${port}${MOUNT}test/index.html`);
  await page.waitForFunction("window.gscReady === true");
  return page;
}
const compileIn = (page, files) => page.evaluate((f) => {
  const json = JSON.stringify(f);
  const t = performance.now();
  const out = window.gsc.compileJson(json);     // synchronous: no await
  const ms = performance.now() - t;
  return { ms, r: JSON.parse(out) };
}, files);

// compares the page's result with native gsc's for the same files
function compare(name, web, nat) {
  let bad = 0;
  const no = (m) => { bad++; fail(`${name}: ${m}`); };
  if (web.manifest !== nat.manifest) no("manifest.json differs, " + firstDiff(web.manifest, nat.manifest));
  if (web.diagnosticsText !== nat.diagnostics) no("diagnostics differ, " + firstDiff(web.diagnosticsText, nat.diagnostics));
  const types = Object.keys(nat.glsl).sort(), got = web.outputs.map((o) => o.type).sort();
  if (types.join() !== got.join()) no(`types differ: native [${types}] web [${got}]`);
  for (const o of web.outputs) if (nat.glsl[o.type] !== undefined && nat.glsl[o.type] !== o.glsl) no(`${o.type}.glsl differs, ` + firstDiff(o.glsl, nat.glsl[o.type]));
  return bad === 0;
}

try {
  // ---- start-up
  let page = await openPage();
  bytesServed = 0;
  const load = await page.evaluate(() => window.gscLoad({ warm: false }));
  console.log(`load: ${load.ms.toFixed(0)} ms from localhost (${(bytesServed / 1048576).toFixed(2)} MB raw, ${load.progress} progress calls, last ${load.last}); ` +
    `version ${load.version}; crossOriginIsolated=${load.isolated}, SharedArrayBuffer=${load.sab}`);
  if (load.isolated) fail("the test page is cross-origin isolated: the test proves nothing about plain hosts");

  // ---- the demo: first and repeated compiles
  const demo = projectFiles(path.join(examples, "cpu-components"));
  const first = await compileIn(page, demo.files);
  const again = [];
  for (let i = 0; i < 12; i++) {
    // an edit each time, as hot reload sees it
    const edited = { ...demo.files, "Code/Spinner.gs": demo.files["Code/Spinner.gs"] + `\n// edit ${i}\n` };
    again.push((await compileIn(page, edited)).ms);
  }
  const same = [];
  for (let i = 0; i < 5; i++) same.push((await compileIn(page, demo.files)).ms);
  const med = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
  console.log(`compile cpu-components (${Object.keys(demo.files).length} files): first ${first.ms.toFixed(0)} ms (no warm-up), ` +
    `after an edit: ${again.slice(0, 3).map((x) => x.toFixed(0)).join(", ")} ... median ${med(again).toFixed(0)} ms, min ${Math.min(...again).toFixed(0)} ms; unchanged: median ${med(same).toFixed(0)} ms`);
  await page.close();

  // ---- start-up with the warm-up compile (the default), in a fresh page
  page = await openPage();
  const warmLoad = await page.evaluate(() => window.gscLoad());
  const warmFirst = await compileIn(page, demo.files);
  console.log(`load with warm-up: ${warmLoad.ms.toFixed(0)} ms (runtime ${warmLoad.timings.load.toFixed(0)} + warm-up ${warmLoad.timings.warm.toFixed(0)}); first compile of the demo after it: ${warmFirst.ms.toFixed(0)} ms`);

  // ---- same output as native
  let projects = ["cpu-components", "scenes"];
  if (opt("--only", null)) projects = opt("--only").split(",");
  else if (flag("--all")) projects = fs.readdirSync(examples).filter((n) => fs.statSync(path.join(examples, n)).isDirectory()).sort();
  let compared = 0, typeCount = 0;
  for (const name of projects) {
    const { files, code } = projectFiles(path.join(examples, name));
    if (!Object.keys(files).some((f) => /\.(gs|gsx)$/i.test(f))) continue;
    const nat = nativeCompile(files, code);
    const web = (await compileIn(page, files)).r;
    const ok = compare(name, web, nat);
    compared++; typeCount += web.outputs.length;
    if (!flag("--all") || !ok) console.log(`  ${ok ? "same" : "DIFFERENT"}: ${name} (${web.outputs.length} types, ok=${web.ok}${web.diagnosticsText ? ", diagnostics: " + web.diagnosticsText.trim().split("\n").length : ""})`);
  }
  console.log(`native comparison: ${compared} projects, ${typeCount} component types`);

  // ---- errors: the diagnostics match native gsc's, and name the file, line and message
  const spinner = demo.files["Code/Spinner.gs"];
  const cases = {
    "type error": { ...demo.files, "Code/Spinner.gs": spinner.replace(/\n}\s*$/, "\n\tfloat Broken() { return \"text\"; }\n}\n") },
    "syntax error": { ...demo.files, "Code/Extra.gs": "public class Extra : GpuComponent\n{\n\t[State] public float A { get; set; }\n\tprotected override void OnFixedUpdate()\n\t{\n\t\tA = 1f\n\t}\n}\n" },
    "double literal": { ...demo.files, "Code/Extra.gs": "public class Extra : GpuComponent\n{\n\t[State] public float A { get; set; }\n\tprotected override void OnFixedUpdate()\n\t{\n\t\tA = 1.5;\n\t}\n}\n" },
    "GPU# rule (recursion)": { ...demo.files, "Code/Extra.gs": "public class Extra : GpuComponent\n{\n\t[State] public float A { get; set; }\n\tfloat F( float x ) { return x > 0f ? F( x - 1f ) : 0f; }\n\tprotected override void OnFixedUpdate()\n\t{\n\t\tA = F( 3f );\n\t}\n}\n" },
    "unknown scene": { ...projectFiles(path.join(examples, "scenes")).files, "Code/Extra.gs": "public class Extra : GpuComponent\n{\n\tprotected override void OnFixedUpdate()\n\t{\n\t\tScene.Load( \"nowhere\" );\n\t}\n}\n" },
  };
  for (const [name, files] of Object.entries(cases)) {
    const nat = nativeCompile(files, "Code");
    const web = (await compileIn(page, files)).r;
    const ok = compare(name, web, nat);
    const d = web.diagnostics[0];
    if (web.ok || !d) fail(`${name}: expected an error`);
    else {
      if (!d.file.startsWith("Code/") || !(d.line > 0) || !d.message || d.severity !== "error") fail(`${name}: diagnostic lacks file/line/message: ${JSON.stringify(d)}`);
      if (web.outputs.length) fail(`${name}: outputs with errors`);
      console.log(`  ${ok ? "same" : "DIFFERENT"}: ${name}: ${d.file}:${d.line}:${d.column}: ${d.severity}: ${d.message}`);
    }
  }
  const typeErr = (await compileIn(page, cases["type error"])).r.diagnostics[0];
  const wantLine = cases["type error"]["Code/Spinner.gs"].split("\n").findIndex((l) => l.includes("Broken")) + 1;
  if (typeErr.file !== "Code/Spinner.gs" || typeErr.line !== wantLine || !/CS0029/.test(typeErr.message)) fail(`type error: expected Code/Spinner.gs:${wantLine} CS0029, got ${JSON.stringify(typeErr)}`);

  // ---- still fine after the errors, and input the compiler must survive
  const after = (await compileIn(page, demo.files)).r;
  if (!after.ok || after.outputs.length !== first.r.outputs.length || JSON.stringify(after.outputs) !== JSON.stringify(first.r.outputs)) fail("the demo compiles differently after the error cases");
  const empty = (await compileIn(page, {})).r;
  if (!empty.ok || empty.outputs.length) fail("no files: expected ok with no outputs, got " + JSON.stringify(empty).slice(0, 200));
  const junk = await page.evaluate(() => JSON.parse(window.gsc.compileJson("not json")));
  if (junk.ok || !junk.diagnostics.length) fail("bad JSON: expected an error result, got " + JSON.stringify(junk).slice(0, 200));
  const viaSync = await page.evaluate((f) => window.gsc.compileSync(f), demo.files);
  if (JSON.stringify(viaSync.outputs) !== JSON.stringify(first.r.outputs)) fail("compileSync and compileJson disagree");
} finally {
  await browser.close();
  server.close();
  fs.rmSync(scratch, { recursive: true, force: true });
}
console.log(failed ? `FAILED: ${failed}` : "ok: gsc in the page matches native gsc");
process.exit(failed ? 1 : 0);
