#!/usr/bin/env node
// run.mjs — the ragdoll regression test. Runs a few scenarios headless on the self-made humanoid fixture
// (tests/ragdoll/fixture/humanoid.glb, written by make-fixture.mjs when missing: no licensed content) with the engine's
// generated ragdoll, and the same on the licensed Sidekick soldier when its models are present (skipped cleanly when
// they are absent). Checks the engine-side numbers of lib.mjs (the solver's own joint limits) and the anatomy of the
// rendered skeleton is left to score.mjs.
//
//   editor-rs/tools/slot perl -e 'alarm 420; exec @ARGV' node tests/ragdoll/run.mjs [--soldier-only | --fixture-only]
//
// Exit code 0 = all checks passed. Results in tests/ragdoll/out/run/.
import fs from "node:fs";
import { runScenario, SOLDIER, FIXTURE } from "./lib.mjs";
import { makeFixture } from "./make-fixture.mjs";

const args = process.argv.slice(2);
if (!fs.existsSync(FIXTURE)) makeFixture(FIXTURE);
const START = 20;
const shots = [START + 4, START + 30, START + 90, START + 250].map(tick => ({ tick, camera: "threeq" }));
// Regression guards, set around what the solver does now (28 Nov: worst 32 deg in motion, a wrist of the fixture at a
// 1.5 m T-pose drop; at rest under 2.5; gaps up to 5 cm at a feet-first landing). The engine before the rework gave 60 to
// 140 deg and 10 to 20 cm. The acceptance targets of docs/ragdolls.md (5 deg in motion, 2 at rest, 2 cm) are what
// score.mjs reports; they are not met everywhere yet and are not gated here.
const LIMITS = { parts: 15, violation: 40, restViolation: 3, gap: 0.07, restGap: 0.005, speed: 15, angular: 40, restSeconds: 4 };
const cases = [];
const add = (model, name, sc) => cases.push({ model, sc: { name: `run/${model}-${name}`, model, ticks: 300, bones: [], shots, ...sc } });
for (const model of ["fixture", "soldier"]) {
	if (model === "fixture" && args.includes("--soldier-only")) continue;
	if (model === "soldier" && args.includes("--fixture-only")) continue;
	const anim = model === "soldier" ? { animation: { clip: "BL_Idle_Standing", loop: true } } : {};
	const clips = model === "soldier" ? ["locomotion"] : [];
	add(model, "drop", { clips, entity: { position: [0, 1.5, 0], ...anim }, actions: [{ tick: START, op: "start" }] });
	add(model, "push", { clips, entity: { ...anim }, actions: [{ tick: START, op: "start", impulse: [0, 15, -120], pointLocal: [0, 1.3, 0] }] });
	add(model, "hit-2sub", { clips, physics: { substeps: 2 }, entity: { ...anim }, actions: [{ tick: START, op: "start", impulse: [0, 33, -133], pointLocal: [0, 1.0, 0] }] });
}

let failed = 0, ran = 0;
const row = (name, ok, detail) => { console.log(`${ok ? "ok  " : "FAIL"} ${name}  ${detail}`); if (!ok) failed++; };
for (const { model, sc } of cases) {
	if (model === "soldier" && !fs.existsSync(SOLDIER)) { console.log(`skip ${sc.name}  (the licensed soldier models are absent)`); continue; }
	const r = runScenario(sc);
	ran++;
	if (!r.summary) { row(sc.name, false, `did not run (exit ${r.status})\n${(r.log || "").split("\n").slice(-10).join("\n")}`); continue; }
	const s = r.summary, v = [];
	const chk = (what, val, lim, less = true) => { if (less ? !(val <= lim) : !(val >= lim)) v.push(`${what} ${val} (limit ${lim})`); };
	chk("parts", s.parts, LIMITS.parts, false);
	chk("violation deg", s.maxViolationDeg, LIMITS.violation);
	chk("rest violation deg", s.restViolationDeg, LIMITS.restViolation);
	chk("gap m", s.maxGap, LIMITS.gap);
	chk("rest gap m", s.restGap, LIMITS.restGap);
	chk("speed m/s", s.maxSpeed, LIMITS.speed);
	chk("angular rad/s", s.maxAngular, LIMITS.angular);
	if (s.nonFinite) v.push("non-finite values");
	if (s.energyMax > s.energyStart * 1.02 + 1) v.push(`energy rose ${s.energyStart} -> ${s.energyMax}`);
	if (s.restSeconds === null || s.restSeconds > LIMITS.restSeconds) v.push(`not at rest in ${LIMITS.restSeconds} s (${s.restSeconds})`);
	if (r.result?.validation) v.push(`${r.result.validation} validation errors`);
	row(sc.name, v.length === 0, v.length ? v.join("; ") : `${s.parts} parts, violation ${s.maxViolationDeg} / rest ${s.restViolationDeg} deg, gap ${(s.maxGap * 100).toFixed(1)} / ${(s.restGap * 100).toFixed(2)} cm, rest ${s.restSeconds} s`);
}
console.log(failed ? `\n${failed} of ${ran} failed` : `\nall ${ran} passed`);
process.exit(failed ? 1 : 0);
