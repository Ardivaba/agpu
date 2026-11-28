#!/usr/bin/env node
// How long a tick of the demo's Spinner takes through the generated JavaScript, in node (V8, as Chrome):
//
//   node web/playground/cpu/test/bench.mjs [--guard]
//
// One call per instance, as the runtime's loop makes them (comp_module.c cpu_run), and all instances in one call.
// (The runtime adds its own work per instance around each call, and the WebAssembly -> JavaScript call itself:
// web.test.mjs measures those in the page.)
import fs from "node:fs";
import path from "node:path";
import { NATIVE } from "./harness.mjs";
import { translatePieces } from "../translate.js";
import { createLib, instantiate, FRAME } from "../lib.js";

// the demo's Spinner as gsc writes it (examples/cpu-components/Code/Spinner.gs)
const code = `void OnFixedUpdate() {
    Rotation = sgRotationMul(sgRotationFromYaw((Speed * sgDeltaTime())), Rotation);
    Spun += Speed * sgDeltaTime();
    int laps = 0;
    for (float a = Spun; a >= 360.0f; a -= 360.0f) { laps++; }
    Laps = laps; }`;
const SIZE = 96;
const t = translatePieces([{ name: "Spinner", file: "Code/Spinner.gs", size: SIZE, events: { OnFixedUpdate: "OnFixedUpdate" }, code,
  fields: [{ name: "Speed", type: "float", offset: 16, length: 0 }, { name: "Spun", type: "float", offset: 20, length: 0 }, { name: "Laps", type: "int", offset: 24, length: 0 }] }],
  { loopGuard: process.argv.includes("--guard") });
const N = 10000;
const buffer = new ArrayBuffer(1 << 21), F = new Float32Array(buffer);
const fn = instantiate(t.js, createLib({ memory: () => buffer })).sgcpu_Spinner_OnFixedUpdate;
const frame = 64, recs = 4096;
const reset = () => { F.fill(0); F[(frame + FRAME.delta) >> 2] = 1 / 60; F[(frame + FRAME.rotation + 12) >> 2] = 1; for (let i = 0; i < N; i++) F[(recs + i * SIZE + 16) >> 2] = 30 + (i % 50); };
// The game's first second (60 ticks) at a time, from the start each time (Spinner's own loop gets longer as Spun
// grows). The fastest of many rounds: on a busy machine the others measure the machine.
const TICKS = 60;
const timed = (rounds, body) => { let best = Infinity; for (let r = 0; r < rounds; r++) { reset(); const t0 = performance.now(); for (let k = 0; k < TICKS; k++) body(); best = Math.min(best, performance.now() - t0); } return best / TICKS; };
const each = (count, rounds) => timed(rounds, () => { for (let i = 0; i < count; i++) fn(frame, recs + i * SIZE, 1); });
const batch = (count, rounds) => timed(rounds, () => fn(frame, recs, count));
each(N, 20); batch(N, 20);   // warm up
const one = each(1, 5000);
const many = each(N, 60);
const all = batch(N, 60);
console.log(`Spinner, ms per tick${process.argv.includes("--guard") ? " (with the loop guard)" : ""}:`);
console.log(`  1 instance              ${one.toFixed(6)} ms  (${(one * 1e6).toFixed(0)} ns)`);
console.log(`  10,000, a call each     ${many.toFixed(3)} ms  (${(many / N * 1e6).toFixed(0)} ns an instance)`);
console.log(`  10,000 in one call      ${all.toFixed(3)} ms  (${(all / N * 1e6).toFixed(0)} ns an instance)`);
