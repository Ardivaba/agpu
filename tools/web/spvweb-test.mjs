// Translates every .spv under the given folders with spvweb (lowering + naga) and tallies the failures.
//   node tools/web/spvweb-test.mjs <dir|file>... [--out dir] [--verbose]
import fs from "node:fs";
import path from "node:path";
import { translate } from "../../web/spvweb/translate.js";
import * as naga from "naga-wasm";

const args = process.argv.slice(2);
const outDir = args.includes("--out") ? args[args.indexOf("--out") + 1] : null;
const verbose = args.includes("--verbose");
const inputs = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--out");
const files = [];
for (const p of inputs) {
  if (fs.statSync(p).isDirectory()) for (const f of fs.readdirSync(p)) { if (f.endsWith(".spv")) files.push(path.join(p, f)); }
  else files.push(p);
}
if (outDir) fs.mkdirSync(outDir, { recursive: true });
const errs = new Map();
let ok = 0;
const t0 = Date.now();
for (const f of files) {
  const b = fs.readFileSync(f);
  const words = new Uint32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  try {
    const r = translate(words, naga);
    ok++;
    if (outDir) fs.writeFileSync(path.join(outDir, path.basename(f).replace(/\.spv$/, ".wgsl")), r.wgsl);
  } catch (e) {
    const msg = String(e.message || e);
    if (verbose) console.log(`${path.basename(f)}: ${msg.slice(0, 2000)}`);
    const key = msg.split("\n")[0].replace(/\d+/g, "N").slice(0, 160);
    if (!errs.has(key)) errs.set(key, []);
    errs.get(key).push(path.basename(f));
  }
}
console.log(`${ok}/${files.length} translated in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
for (const [k, v] of [...errs].sort((a, b) => b[1].length - a[1].length)) console.log(`${v.length}  ${k}   e.g. ${v.slice(0, 3).join(" ")}`);
