// Builds gsc for the page: publishes tools/gsharp/gsc.web (.NET WebAssembly, no wasm workload needed) and puts
// its runtime files into ./_framework, next to gsc.js.
//
//   node web/playground/gsc/build.mjs [--no-trim-roslyn] [--keep]
//
// --no-trim-roslyn keeps Roslyn and the compiler whole (IL trimming still cuts the framework): bigger, for checking a
// suspected trimming problem. --keep leaves the publish folder (printed) in place.
// Needs the .NET 10 SDK: $DOTNET, ~/.dotnet/dotnet or `dotnet` on the PATH. Test the result with test/run.mjs.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../..");
const project = path.join(repo, "tools/gsharp/gsc.web/gsc.web.csproj");
const args = process.argv.slice(2);

function findDotnet() {
  if (process.env.DOTNET) return process.env.DOTNET;
  const home = path.join(os.homedir(), ".dotnet", process.platform === "win32" ? "dotnet.exe" : "dotnet");
  return fs.existsSync(home) ? home : "dotnet";
}

const out = fs.mkdtempSync(path.join(os.tmpdir(), "sgpu-gsc-web-publish-"));
const t0 = Date.now();
const r = spawnSync(findDotnet(), ["publish", project, "-c", "Release", "-o", out, "-nologo", "-v", "q",
  `-p:GscTrimRoslyn=${args.includes("--no-trim-roslyn") ? "false" : "true"}`], { stdio: "inherit" });
if (r.status !== 0) { console.error("gsc.web: publish failed"); process.exit(r.status ?? 1); }

const from = path.join(out, "wwwroot", "_framework");
if (!fs.existsSync(path.join(from, "dotnet.js"))) { console.error("gsc.web: no _framework/dotnet.js in " + out); process.exit(1); }
const to = path.join(here, "_framework");
fs.rmSync(to, { recursive: true, force: true });
fs.mkdirSync(to, { recursive: true });
let raw = 0, gz = 0, br = 0;
const rows = [];
for (const name of fs.readdirSync(from).sort()) {
  if (/\.(br|gz|map|pdb|symbols)$/.test(name)) continue;   // the host compresses; no debug files
  const data = fs.readFileSync(path.join(from, name));
  fs.writeFileSync(path.join(to, name), data);
  const g = zlib.gzipSync(data, { level: 9 }).length;
  const b = zlib.brotliCompressSync(data, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: data.length } }).length;
  raw += data.length; gz += g; br += b;
  rows.push([name, data.length, g, b]);
}
if (!args.includes("--keep")) fs.rmSync(out, { recursive: true, force: true });
else console.log("publish folder:", out);

const mb = (n) => (n / 1048576).toFixed(2).padStart(6) + " MB";
for (const [name, a, g, b] of rows.sort((x, y) => y[1] - x[1]).slice(0, 8)) console.log(`  ${name.padEnd(40)} ${mb(a)}  gzip ${mb(g)}  brotli ${mb(b)}`);
console.log(`gsc.web -> ${path.relative(repo, to)}: ${rows.length} files, ${mb(raw)} raw, ${mb(gz)} gzip, ${mb(br)} brotli (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
