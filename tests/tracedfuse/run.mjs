#!/usr/bin/env node
// The fused traced pass on the island (comp_codegen.c "fused traced programs"): its GPU# traced types must compile
// into one fused program (a gsc change that breaks the per-type renaming silently falls back to one pass per type,
// which this catches), and the image must match one pass per type (=0) whether the continuation levels are fused
// (default), the camera level too (=all) or the camera level in groups (=groups). Trace bounds (TraceBounds screen
// culling, comp.h) must be on for the island's bounded types and leave every mode's image as SGPU_TRACE_BOUNDS=0 draws it.
// Vulkan validation on.
//
//   node tests/tracedfuse/run.mjs    (SGPU_TEST_PLAYER = the sgpu-player.exe, default build; SGPU_GSC)
//
// The first run compiles the whole island into out/cache (minutes); later runs are warm.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import zlib from "node:zlib";

const here = path.dirname(fileURLToPath(import.meta.url));
const native = path.resolve(here, "../..");
const repo = native;
const island = process.env.SGPU_TEST_ISLAND || path.join(native, "examples/island-gs");
const out = path.join(here, "out");
const tools = path.join(native, ".toolchain");
const player = process.env.SGPU_TEST_PLAYER || path.join(native, "build/sgpu-player.exe");
const gsc = process.env.SGPU_GSC || path.join(repo, "build/gsharp/gsc.exe");
fs.mkdirSync(out, { recursive: true });

// RGBA8 / RGB8 PNG (the player's screenshots) -> raw rows; differing bytes and the largest difference
function pngRows(buf) {
  let pos = 8, width = 0, height = 0, bpp = 0;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos), name = buf.toString("latin1", pos + 4, pos + 8), data = buf.subarray(pos + 8, pos + 8 + len);
    if (name === "IHDR") { width = data.readUInt32BE(0); height = data.readUInt32BE(4); bpp = data[9] === 6 ? 4 : 3; }
    if (name === "IDAT") idat.push(data);
    pos += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat)), stride = width * bpp, rows = [];
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)], line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? line[x - bpp] : 0, b = prev[x], c = x >= bpp ? prev[x - bpp] : 0;
      let v = line[x];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      line[x] = v & 255;
    }
    rows.push(line);
    prev = line;
  }
  return { rows, total: stride * height };
}
function pixelDiff(a, b) {
  const A = pngRows(a), B = pngRows(b);
  let count = 0, max = 0;
  for (let y = 0; y < A.rows.length; y++)
    for (let x = 0; x < A.rows[y].length; x++) { const d = Math.abs(A.rows[y][x] - B.rows[y][x]); if (d) { count++; if (d > max) max = d; } }
  return { count, max, total: A.total };
}

let fail = 0;
const check = (ok, what) => { console.log(`  ${ok ? "ok  " : "FAIL"} ${what}`); if (!ok) fail++; };

function run(label, fuse, bounds) {
  const env = { ...process.env, SGPU_GSC: gsc, SGPU_TOOL_DIR: tools, VK_ADD_LAYER_PATH: path.join(tools, "vvl") };
  delete env.SGPU_TRACE_FUSE;
  delete env.SGPU_TRACE_BOUNDS;
  if (fuse !== undefined) env.SGPU_TRACE_FUSE = fuse;
  if (bounds !== undefined) env.SGPU_TRACE_BOUNDS = bounds;
  const png = path.join(out, `${label}.png`);
  fs.rmSync(png, { force: true });
  const r = spawnSync(player, [island, "--tools", tools, "--cache", path.join(out, "cache"), "--width", "320", "--height", "180",
    "--headless", "--frames", "40", "--dt", "0.0166667", "--validation", "--screenshot", png], { env, encoding: "utf8", maxBuffer: 1 << 28 });
  const log = (r.stdout || "") + (r.stderr || "");
  fs.writeFileSync(path.join(out, `${label}.log`), log);
  const res = /SGPU_RESULT (\{.*\})/.exec(log);
  const result = res ? JSON.parse(res[1]) : null;
  check(r.status === 0 && result && result.ok, `${label}: ran (exit ${r.status})`);
  check(result && result.validation_errors === 0, `${label}: 0 validation errors (${result ? result.validation_errors : "?"})`);
  return { log, png: fs.existsSync(png) ? fs.readFileSync(png) : null };
}

console.log("fused traced pass (island)");
const fused = run("fused");
const built = /fused traced pass built \((\d+) types/.exec(fused.log);
check(built && +built[1] >= 2, `the fused program builds (${built ? built[1] + " types" : "not built"})`);
check(!/fused traced pass not built/.test(fused.log), "no fallback to one pass per type");
const all = run("fused-all", "all");
const groups = run("fused-groups", "groups");
const separate = run("separate", "0");
const separate2 = run("separate-again", "0");
// The island is not bit-reproducible run to run (a few bytes, 1-2 LSB, with or without fusion), so every mode is held
// to the unfused path's own run-to-run noise (at least 1 LSB, at most 0.1% of the bytes). Where the island is
// reproducible the fused modes match exactly (the per-type code is the same; in a bigger program the driver may still
// contract / schedule its floating point differently, which the same bound covers).
const noise = separate.png && separate2.png ? pixelDiff(separate.png, separate2.png) : { count: 0, max: 0, total: 1 };
console.log(`  (one pass per type, run to run: ${noise.count} bytes differ, max ${noise.max})`);
const bound = Math.max(1, noise.max);
for (const [what, r] of [["continuation levels fused (default)", fused], ["every level fused", all], ["camera level in groups", groups]]) {
  const d = r.png && separate.png ? pixelDiff(r.png, separate.png) : null;
  check(d && d.max <= bound && d.count <= d.total / 1000,
        `${what}: matches one pass per type (${d ? `${d.count} bytes differ, max ${d.max}` : "no image"}; noise bound ${bound})`);
}
// trace bounds (TraceBounds screen culling): exact, the image of every mode is SGPU_TRACE_BOUNDS=0's. This short run
// isn't bit-reproducible (above), so each mode is held to the same noise bound; where runs are reproducible (the island
// settled at 720p, 240 frames) the images are byte-identical.
check(/trace bounds on \([^)]*IslandShip/.test(fused.log) && /trace bounds on \([^)]*PlanetBodiesDraw/.test(fused.log),
      `trace bounds on (${(/trace bounds on \(([^)]*)\)/.exec(fused.log) || [, "not on"])[1]})`);
for (const [what, fuse, on] of [["continuation levels fused (default)", undefined, fused], ["every level fused", "all", all],
                                ["one pass per type", "0", separate]]) {
  const off = run(`bounds-off${fuse ? "-" + fuse : ""}`, fuse, "0");
  if (!fuse) check(!/trace bounds on/.test(off.log), "SGPU_TRACE_BOUNDS=0 turns them off");
  const d = on.png && off.png ? pixelDiff(on.png, off.png) : null;
  check(d && d.max <= bound && d.count <= d.total / 1000,
        `trace bounds, ${what}: matches SGPU_TRACE_BOUNDS=0 (${d ? `${d.count} bytes differ, max ${d.max}` : "no image"}; noise bound ${bound})`);
}
console.log(`  (${/fused group/.test(groups.log) ? groups.log.match(/fused group [^\n]*/g).join("; ") : "no group decisions logged"})`);
console.log(fail ? `FAILED (${fail})` : "all fused traced pass tests passed");
process.exit(fail ? 1 : 0);
