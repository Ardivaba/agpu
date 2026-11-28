#!/usr/bin/env node
// CPU components for a shipped web game: the page of a shipped game has no translator, so the JavaScript is made
// here, in node, and travels in the game's cache as the SPIR-V does.
//
//   node web/playground/cpu/export.mjs <game folder>
//
// Reads the newest <game>/.sgpu/cache/cpu/*/game.cpp (what the native player compiled: `export.mjs --compile` runs it)
// and writes <game>/.sgpu/cache/cpu/<hash>/game.js, where the web runtime looks for it (comp_cpu.c cpu_web_load: the
// hash is of the source alone). The page gives the runtime `Module.sgpuCpu = createCpuRuntime()` (cpu/runtime.js).
// Prints "SGPU_CPU_EXPORT {json}". From a script: import { exportCpu } from ".../cpu/export.mjs".
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { translate, TranslateError } from "./translate.js";

const MASK = (1n << 64n) - 1n;
const rotl = (x, r) => ((x << r) | (x >> (64n - r))) & MASK;
/** sg_hash64 (src/core/files.c) */
export function hash64(bytes, seed) {
  const c1 = 0x87c37b91114253d5n, c2 = 0x4cf5ad432745937fn;
  const size = bytes.length;
  let h = (seed ^ ((BigInt(size) * c1) & MASK)) & MASK, i = 0;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (; i + 8 <= size; i += 8) {
    let k = view.getBigUint64(i, true);
    k = (k * c1) & MASK; k = rotl(k, 31n); k = (k * c2) & MASK;
    h ^= k; h = (rotl(h, 27n) * 5n + 0x52dce729n) & MASK;
  }
  let k = 0n;
  for (let j = 0; i + j < size; j++) k |= BigInt(bytes[i + j]) << BigInt(8 * j);
  k = (k * c1) & MASK; k = rotl(k, 31n); k = (k * c2) & MASK; h ^= k;
  h ^= h >> 33n; h = (h * 0xff51afd7ed558ccdn) & MASK; h ^= h >> 33n; h = (h * 0xc4ceb9fe1a85ec53n) & MASK; h ^= h >> 33n;
  return h;
}
/** The folder name comp_cpu.c gives the JavaScript of this source (CPU_WEB_VERSION, then the source). */
export function webHash(source) {
  const enc = new TextEncoder();
  const h = hash64(enc.encode("sgpu-cpu-js-1"), 1469598103934665603n);
  return hash64(enc.encode(source), h).toString(16).padStart(16, "0");
}

/** Translates the game's newest native game.cpp. Returns { file, types, bytes }, or null when the game has no CPU components. */
export function exportCpu(gameDir) {
  const cache = path.join(gameDir, ".sgpu", "cache", "cpu");
  if (!fs.existsSync(cache)) return null;
  const sources = fs.readdirSync(cache).map((d) => path.join(cache, d, "game.cpp")).filter((p) => fs.existsSync(p))
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  if (!sources.length) return null;
  const source = fs.readFileSync(sources[0], "utf8");
  const t = translate(source);   // (a record's size is not needed: the runtime calls once per instance)
  const dir = path.join(cache, webHash(source));
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "game.js");
  fs.writeFileSync(file, t.js);
  return { file, from: sources[0], types: t.types.map((x) => x.name), bytes: t.js.length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = process.argv[2];
  if (!dir) { console.error("usage: node export.mjs <game folder>"); process.exit(2); }
  try {
    const r = exportCpu(path.resolve(dir));
    console.log(r ? `${r.types.join(", ")} -> ${r.file} (${r.bytes} bytes)` : "no CPU components in this game's cache (run it natively first: export.mjs --compile)");
    console.log("SGPU_CPU_EXPORT " + JSON.stringify(r));
  } catch (e) {
    console.error(e instanceof TranslateError ? e.message : e.stack || String(e));
    process.exit(1);
  }
}
