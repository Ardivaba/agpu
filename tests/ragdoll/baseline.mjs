#!/usr/bin/env node
// The developer's complaint in numbers: the Sidekick soldier with the ragdoll the engine gives it, in the showcase's
// situations (examples/animation-playground: a 137 N s hit at 2 substeps), plus a plain drop.
//   editor-rs/tools/slot perl -e 'alarm 420; exec @ARGV' node tests/ragdoll/baseline.mjs [name ...]
import fs from "node:fs";
import { runScenario, SOLDIER } from "./lib.mjs";

const SHOTS = [20, 26, 34, 46, 70, 110, 170, 300].map(tick => ({ tick, camera: "threeq" }));
const idle = { animation: { clip: "BL_Idle_Standing", loop: true } };
const scenarios = [
	{ name: "base-hit-2sub", model: "soldier", clips: ["locomotion"], ticks: 320, physics: { substeps: 2 }, entity: idle,
		actions: [{ tick: 20, op: "start", impulse: [0, 33, -133] }], shots: SHOTS },
	{ name: "base-hit-4sub", model: "soldier", clips: ["locomotion"], ticks: 320, entity: idle,
		actions: [{ tick: 20, op: "start", impulse: [0, 33, -133] }], shots: SHOTS },
	{ name: "base-drop-2sub", model: "soldier", clips: ["locomotion"], ticks: 320, physics: { substeps: 2 }, entity: { ...idle, position: [0, 2, 0] },
		actions: [{ tick: 20, op: "start" }], shots: SHOTS },
	{ name: "base-stop", model: "soldier", clips: ["locomotion"], ticks: 260, physics: { substeps: 2 },
		entity: { ...idle, body: { type: "kinematic", shape: "capsule", radius: 0.3, height: 1.8, center: [0, 0.9, 0] } },
		actions: [{ tick: 20, op: "start", impulse: [40, 10, 0] }, { tick: 180, op: "stop", fade: 0.7 }], shots: [{ tick: 178, camera: "threeq" }, { tick: 200, camera: "threeq" }, { tick: 250, camera: "threeq" }] },
];
if (!fs.existsSync(SOLDIER)) { console.log("ragdoll baseline: SKIPPED, the soldier models are absent"); process.exit(0); }
const only = process.argv.slice(2);
for (const sc of scenarios) {
	if (only.length && !only.includes(sc.name)) continue;
	const r = runScenario(sc);
	console.log(`== ${sc.name}: exit ${r.status} ${JSON.stringify(r.result)}`);
	console.log(JSON.stringify(r.summary, null, 1));
	if (!r.result) console.log(r.log.split("\n").slice(-25).join("\n"));
}
