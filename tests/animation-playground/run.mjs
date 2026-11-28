#!/usr/bin/env node
// The animation playground (examples/animation-playground), headless: its tour, unattended, at set frames.
//
//   node tests/animation-playground/run.mjs [--quick]
//
// Needs build/sgpu-player and the project's converted models (examples/animation-playground/tools/build-assets.mjs,
// from the developer's Synty packs): without them the test says so and passes as skipped.
// Each stop of the tour is one headless run to that frame (the player's clock is fixed at 60 Hz, so a run to frame n
// always shows the same moment), with a screenshot in tests/animation-playground/out/. Checked per stop: the run ends
// without errors or validation errors, the GPU frame cost is under a bound, soldiers are on screen (the picture has
// far more colours than ground and sky alone), the picture differs from the previous stop's (things move), and from
// the components' values after the run (--dump-components): every soldier that is not knocked down has its lower
// ankle within a hand of the ground's visible surface, and no crate is under the ground or all of them above it.
// The first stop is the scene the project opens with (ten soldiers), without the tour.
// --quick: the first three stops only.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pngDecode } from "../../examples/island-gs/tools/ragdoll-lib.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, "..", "..");
// --project DIR: run another copy of the project (a working copy, before its files go into the shipped one)
const PROJECT = process.argv.includes("--project") ? path.resolve(process.argv[process.argv.indexOf("--project") + 1]) : path.join(ROOT, "examples", "animation-playground"), OUT = path.join(HERE, "out");
const PLAYER = process.env.SGPU_TEST_PLAYER || path.join(ROOT, "build", process.platform === "win32" ? "sgpu-player.exe" : "sgpu-player");
const QUICK = process.argv.includes("--quick");
// [frame, what the tour shows there, the most GPU ms a frame may cost on average over the run]
// the player run in eight directions relative to the camera (W A S D SA SD WA WD: a loop that keeps him off the drill yard), 100 frames each: he turns to face
// where he goes, and nothing about the way he faces may bend his trunk or turn his head round
const DIRS = (() => { let f = 20, s = []; for (const keys of [[87], [65], [83], [68], [83, 65], [83, 68], [87, 65], [87, 68]]) { for (const k of keys) s.push(`${f}:${k}:1`, `${f + 100}:${k}:0`); f += 100; } return s.join(";"); })();
const STOPS = [
	[240, "the scene the project opens with: ten soldiers, a cheer", 40, "parade", "5:71:1;8:71:0"],
	[830, "the player run in eight directions: trunk upright, head only where he faces", 40, "dirs", DIRS],
	[330, "200 soldiers, a cheer rippling out from the player", 60],
	[620, "the stadium wave crossing the crowd", 40],
	[1100, "1000 soldiers, the dance spreading", 80],
	[2300, "crates thrown into the crowd: knock-downs and sparks", 80],
	[110, "the ragdoll lab (M): the row pushed over from the front (2)", 40, "lab", "30:50:1;32:50:0"],
];

if (!fs.existsSync(path.join(PROJECT, "models", "clips.json")) || !fs.existsSync(path.join(PROJECT, "models", "soldiers"))) {
	console.log("animation-playground: SKIPPED, the converted models are absent (the Synty packs are licensed and not in the repository).\n  With the packs in ~/Downloads: node examples/animation-playground/tools/build-assets.mjs");
	process.exit(0);
}
if (!fs.existsSync(PLAYER)) { console.error(`animation-playground: ${PLAYER} is missing (node build.mjs)`); process.exit(1); }
fs.mkdirSync(OUT, { recursive: true });

let failed = 0, previous = null;
const check = (name, ok, detail) => { if (!ok) failed++; console.log(`  ${ok ? "ok  " : "FAIL"} ${name}${detail !== undefined ? `  (${detail})` : ""}`); };
// kind: "parade" (the ten, idle player), "dirs" (the player through eight directions), "tour" (T at frame 5: the tour,
// which grows the crowd to 200 and then 1000 by cloning the scene's ten at run time)
for (const [frame, what, bound, kind = "tour", input = "5:84:1;8:84:0"] of QUICK ? STOPS.slice(0, 3) : STOPS) {
	console.log(`frame ${frame}: ${what}`);
	const shot = path.join(OUT, `${kind}-${String(frame).padStart(4, "0")}.png`), dump = shot.replace(/png$/, "json");
	fs.rmSync(shot, { force: true }); fs.rmSync(dump, { force: true });
	// T at frame 5 starts the tour
	const r = spawnSync(PLAYER, [PROJECT, "--scene", kind === "lab" ? "lab" : "scene.json", "--headless", "--validation", "--frames", String(frame), "--width", "1280", "--height", "720", "--input", input, "--dump-components", dump, "--screenshot", shot],
		{ encoding: "utf8", timeout: 600000, maxBuffer: 64 << 20 });
	const log = (r.stdout || "") + (r.stderr || "");
	const m = /SGPU_RESULT (\{.*\})/.exec(log), result = m ? JSON.parse(m[1]) : null;
	const errors = log.split("\n").filter(l => /\[sgpu error\]|error:/.test(l));
	check("the run finished", r.status === 0 && !!result, r.status !== 0 ? `exit ${r.status}` : undefined);
	check("no errors in the log", errors.length === 0, errors.slice(0, 3).join(" | ").slice(0, 400) || undefined);
	if (!result) continue;
	check("no validation errors", result.validation_errors === 0, result.validation_errors);
	check(`GPU frame under ${bound} ms`, result.gpu_ms < bound, `${result.gpu_ms.toFixed(1)} ms`);
	if (kind === "lab") { console.log(`  ${path.relative(ROOT, shot)}  ${result.gpu_ms.toFixed(1)} ms GPU a frame (the lab's own checks: tests/ragdoll)`); continue; }
	// feet on the ground: the soldiers report their lower ankle's height over the ground's visible top, inches (an ankle
	// stands about 3 in up; a stride lifts the lower one a little, a cheer's jump both by a hand), the crates their centre's (half a crate: 8.27 in)
	if (fs.existsSync(dump)) {
		const values = JSON.parse(fs.readFileSync(dump, "utf8"));
		const director = values.find(v => v.type === "Playground");
		const out = values.filter(v => v.type === "Soldier" && v.Index <= director.Active), standing = out.filter(v => v.Mode !== 4);
		const feet = standing.map(v => v.FootAbove), low = Math.min(...feet), high = Math.max(...feet);
		check("soldiers are out", out.length === director.Active + 1 && standing.length > 0, `${out.length} out, ${out.length - standing.length} knocked down`);
		check("every standing soldier's feet are on the ground", low > -1.5 && high < 14, `lower ankle ${low.toFixed(1)} to ${high.toFixed(1)} in above it`);
		// no bouncing: the mesh stays on its GameObject (clip root motion on top of the code's movement carried it up to
		// 70 in ahead and snapped it back every stride), and no soldier keeps jerking back against its own steps
		const drift = Math.max(...standing.map(v => v.Drift ?? Infinity)), seconds = frame / 60;
		const reversals = Math.max(...out.map(v => v.Reversals ?? Infinity));
		check("every mesh stays on its soldier (no root motion on top)", drift < 20, `pelvis at most ${drift.toFixed(1)} in off`);
		check("no soldier oscillates", reversals / seconds < 0.5, `at most ${reversals} reversal(s) in ${seconds.toFixed(0)} s`);
		const player = out.find(v => v.Index === 0);
		if (kind === "dirs") {
			// the trunk (pelvis to neck) in the body's own frame over the whole run, and the look's turn off the facing
			const p = player || {};
			check("the player's trunk stays upright in every direction", p.SideTilt < 10 && p.BackTilt < 10 && p.FwdTilt < 22,
				`side ${p.SideTilt?.toFixed(1)}, back ${p.BackTilt?.toFixed(1)}, forward ${p.FwdTilt?.toFixed(1)} degrees at most`);
			check("and leans into a turn or a start without folding over", p.TurnTilt < 24, `${p.TurnTilt?.toFixed(1)} degrees at most`);
			check("the player's head never turns round to what is behind him", p.LookOff < 65, `${p.LookOff?.toFixed(1)} degrees x weight at most`);
		} else if (kind === "parade") {
			const p = player, at = p && p.LastAt ? Math.hypot(p.LastAt[0], p.LastAt[1]) : Infinity;
			check("the idle player stays put", at < 1 && p.Reversals === 0, `${at.toFixed(2)} in from the start, ${p?.Reversals} reversal(s)`);
		}
		const crates = values.filter(v => v.type === "Crate").map(v => v.Above);
		check("the crates rest on the ground, none under it", Math.min(...crates) > 7.2 && Math.min(...crates) < 9.5, `lowest centre ${Math.min(...crates).toFixed(1)} in`);
	} else check("the components were dumped", false);
	if (!fs.existsSync(shot)) { check("a screenshot was written", false); continue; }
	const png = pngDecode(fs.readFileSync(shot));
	// soldiers on screen: quantised colours outside the panel (the left third); ground and sky alone give a few dozen
	const seen = new Set(), sample = new Uint8Array(64 * 36 * 3);
	for (let y = 0; y < png.h; y += 2) for (let x = Math.floor(png.w / 3); x < png.w; x += 2) { const o = (y * png.w + x) * 4; seen.add((png.rgba[o] >> 4) << 8 | (png.rgba[o + 1] >> 4) << 4 | png.rgba[o + 2] >> 4); }
	for (let y = 0; y < 36; y++) for (let x = 0; x < 64; x++) { const o = (Math.floor(y * png.h / 36) * png.w + Math.floor(x * png.w / 64)) * 4; sample.set(png.rgba.subarray(o, o + 3), (y * 64 + x) * 3); }
	check("soldiers are on screen", seen.size > (kind === "tour" ? 300 : 180), `${seen.size} colours`);
	if (previous && kind === "tour") { let d = 0; for (let i = 0; i < sample.length; i++) d += Math.abs(sample[i] - previous[i]); check("the picture moved since the last stop", d / sample.length > 2, `mean difference ${(d / sample.length).toFixed(1)}`); }
	if (kind === "tour") previous = sample;
	console.log(`  ${path.relative(ROOT, shot)}  ${result.gpu_ms.toFixed(1)} ms GPU a frame`);
}
console.log(failed ? `animation-playground: ${failed} check(s) FAILED` : "animation-playground: all checks passed");
process.exit(failed ? 1 : 0);
