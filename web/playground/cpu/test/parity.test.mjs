#!/usr/bin/env node
// Parity with native: the same CPU components run by the native player (C++ against sgpu_cpu.hpp) and by the
// generated JavaScript (translate.js + lib.js) in node, compared field by field after the same number of ticks.
//
//   node web/playground/cpu/test/parity.test.mjs [--ticks 150] [--no-contract]
//
// demo    examples/cpu-components with Bouncer as a CpuComponent too: Spinner, Bouncer, Comet (mixed: its [Cpu] fields)
// echo    tests/cpu/echo (mixed): the CPU side copies a GPU-owned field; the GPU's value is fed in here
// probe   test/probe: every built-in and helper of sgpu_cpu.hpp, control flow, whole numbers, ref / out, a mixed one
//
// Passes when every whole-number field is the same and every float is within TOLERANCE float32 steps of native.
import fs from "node:fs";
import path from "node:path";
import { NATIVE, HERE, OUT, runNative, runJs, compare, table } from "./harness.mjs";

const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : fallback; };
const TICKS = Number(arg("--ticks", 150));
const contract = !process.argv.includes("--no-contract");
const TOLERANCE = 64;   // float32 steps: sin/cos/pow differ from the C library's in the last bit, and the probe accumulates

fs.mkdirSync(OUT, { recursive: true });
let failed = 0;
const summary = [];

function project(name, dir, { edit, feed, skip, expect } = {}) {
  console.log(`\n${name}: ${path.relative(NATIVE, dir)}, ${TICKS} ticks`);
  let native;
  try { native = runNative(dir, name, TICKS, { edit }); }
  catch (e) { console.log(String(e.message)); failed++; return; }
  const js = runJs(native.dir, native.source, TICKS, { feed, options: { contract } });
  fs.writeFileSync(path.join(OUT, name + ".game.js"), js.translated.js);
  fs.writeFileSync(path.join(OUT, name + ".js.json"), JSON.stringify(js.instances, null, 1));
  // a mixed component's GPU-owned fields are not the CPU's to compare
  const gpuOwned = (t, f) => t.mixed && !f.name.startsWith("sgCpu") && !/\bCpu\b/.test((t.declared[f.name] || {}).attributes || "") && !/\bProperty\b/.test((t.declared[f.name] || {}).attributes || "");
  const rows = compare(native.dump, js, { skip: (t, f) => gpuOwned(t, f) || (skip && skip(t, f)) });
  console.log(table(rows));
  const worst = rows.reduce((a, r) => (r.ulps > a.ulps ? r : a), { ulps: 0 });
  const exact = rows.filter((r) => r.ulps === 0).length;
  const bad = rows.filter((r) => !(r.ulps <= TOLERANCE));
  if (expect) for (const msg of expect(native, js)) { console.log("  FAIL " + msg); failed++; }
  console.log(`  ${rows.length} fields: ${exact} the same bits, largest difference ${worst.ulps} float32 step(s)${worst.ulps ? ` (${worst.type}.${worst.field}, ${worst.abs.toExponential(2)})` : ""}`);
  if (bad.length) { console.log(`  FAIL ${bad.map((r) => r.type + "." + r.field).join(", ")}`); failed++; }
  summary.push({ name, fields: rows.length, exact, worst });
}

project("demo", path.join(NATIVE, "examples", "cpu-components"), {
  edit: (dir) => {
    const p = path.join(dir, "Code", "Bouncer.gs");
    fs.writeFileSync(p, fs.readFileSync(p, "utf8").replace(/: GpuComponent\b/, ": CpuComponent"));
  },
});
project("echo", path.join(NATIVE, "tests", "cpu", "echo"), {
  // the GPU side counts ticks; the CPU side sees the count a few frames late natively, so Seen can't be compared by value
  feed: (t, inst, tick) => { if (t.name === "Echo") inst.put("GpuTicks", tick + 1); },
  skip: (t, f) => t.name === "Echo" && f.name === "Seen",
  expect: (native, js) => {
    const n = native.dump.find((c) => c.type === "Echo"), j = js.instances.find((c) => c.type === "Echo");
    console.log(`  Echo.Seen: js ${j.Seen} (the value fed: ${TICKS}), native ${n.Seen} (the GPU's count ${n.GpuTicks}, read back ${n.GpuTicks - n.Seen} ticks late)`);
    return j.Seen === TICKS && n.Seen > TICKS - 12 && n.Seen <= TICKS ? [] : [`Echo.Seen: js ${j.Seen}, native ${n.Seen}`];
  },
});
project("probe", path.join(HERE, "probe"));

console.log("");
for (const s of summary) console.log(`${s.name.padEnd(6)} ${s.fields} fields, ${s.exact} the same bits, largest difference ${s.worst.ulps} float32 step(s)`);
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
