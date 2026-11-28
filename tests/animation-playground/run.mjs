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
const PROJECT = path.join(ROOT, "examples", "animation-playground"), OUT = path.join(HERE, "out");
const PLAYER = process.env.SGPU_TEST_PLAYER || path.join(ROOT, "build", process.platform === "win32" ? "sgpu-player.exe" : "sgpu-player");
const QUICK = process.argv.includes("--quick");
// [frame, what the tour shows there, the most GPU ms a frame may cost on average over the run]
const STOPS = [
	[240, "the scene the project opens with: ten soldiers, a cheer", 40, "scene.json", "5:71:1;8:71:0"],
	[330, "200 soldiers, a cheer rippling out from the player", 60],
	[620, "the stadium wave crossing the crowd", 40],
	[1100, "1000 soldiers, the dance spreading", 80],
	[2300, "crates thrown into the crowd: knock-downs and sparks", 80],
];

if (!fs.existsSync(path.join(PROJECT, "models", "clips.json")) || !fs.existsSync(path.join(PROJECT, "models", "soldiers"))) {
	console.log("animation-playground: SKIPPED, the converted models are absent (the Synty packs are licensed and not in the repository).\n  With the packs in ~/Downloads: node examples/animation-playground/tools/build-assets.mjs");
	process.exit(0);
}
if (!fs.existsSync(PLAYER)) { console.error(`animation-playground: ${PLAYER} is missing (node build.mjs)`); process.exit(1); }
fs.mkdirSync(OUT, { recursive: true });

let failed = 0, previous = null;
const check = (name, ok, detail) => { if (!ok) failed++; console.log(`  ${ok ? "ok  " : "FAIL"} ${name}${detail !== undefined ? `  (${detail})` : ""}`); };
for (const [frame, what, bound, scene = "crowd", input = "5:84:1;8:84:0"] of QUICK ? STOPS.slice(0, 3) : STOPS) {
	console.log(`frame ${frame}: ${what}`);
	const shot = path.join(OUT, `${scene === "crowd" ? "tour" : "parade"}-${String(frame).padStart(4, "0")}.png`), dump = shot.replace(/png$/, "json");
	fs.rmSync(shot, { force: true }); fs.rmSync(dump, { force: true });
	// T at frame 5 starts the tour
	const r = spawnSync(PLAYER, [PROJECT, "--scene", scene, "--headless", "--validation", "--frames", String(frame), "--width", "1280", "--height", "720", "--input", input, "--dump-components", dump, "--screenshot", shot],
		{ encoding: "utf8", timeout: 600000, maxBuffer: 64 << 20 });
	const log = (r.stdout || "") + (r.stderr || "");
	const m = /SGPU_RESULT (\{.*\})/.exec(log), result = m ? JSON.parse(m[1]) : null;
	const errors = log.split("\n").filter(l => /\[sgpu error\]|error:/.test(l));
	check("the run finished", r.status === 0 && !!result, r.status !== 0 ? `exit ${r.status}` : undefined);
	check("no errors in the log", errors.length === 0, errors.slice(0, 3).join(" | ").slice(0, 400) || undefined);
	if (!result) continue;
	check("no validation errors", result.validation_errors === 0, result.validation_errors);
	check(`GPU frame under ${bound} ms`, result.gpu_ms < bound, `${result.gpu_ms.toFixed(1)} ms`);
	// feet on the ground: the soldiers report their lower ankle's height over the ground's visible top, inches (an ankle
	// stands about 3 in up; a stride lifts the lower one a little, a cheer's jump both by a hand), the crates their centre's (half a crate: 8.27 in)
	if (fs.existsSync(dump)) {
		const values = JSON.parse(fs.readFileSync(dump, "utf8"));
		const director = values.find(v => v.type === "Playground");
		const out = values.filter(v => v.type === "Soldier" && v.Index <= director.Active), standing = out.filter(v => v.Mode !== 4);
		const feet = standing.map(v => v.FootAbove), low = Math.min(...feet), high = Math.max(...feet);
		check("soldiers are out", out.length === director.Active + 1 && standing.length > 0, `${out.length} out, ${out.length - standing.length} knocked down`);
		check("every standing soldier's feet are on the ground", low > -1.5 && high < 14, `lower ankle ${low.toFixed(1)} to ${high.toFixed(1)} in above it`);
		const crates = values.filter(v => v.type === "Crate").map(v => v.Above);
		check("the crates rest on the ground, none under it", Math.min(...crates) > 7.2 && Math.min(...crates) < 9.5, `lowest centre ${Math.min(...crates).toFixed(1)} in`);
	} else check("the components were dumped", false);
	if (!fs.existsSync(shot)) { check("a screenshot was written", false); continue; }
	const png = pngDecode(fs.readFileSync(shot));
	// soldiers on screen: quantised colours outside the panel (the left third); ground and sky alone give a few dozen
	const seen = new Set(), sample = new Uint8Array(64 * 36 * 3);
	for (let y = 0; y < png.h; y += 2) for (let x = Math.floor(png.w / 3); x < png.w; x += 2) { const o = (y * png.w + x) * 4; seen.add((png.rgba[o] >> 4) << 8 | (png.rgba[o + 1] >> 4) << 4 | png.rgba[o + 2] >> 4); }
	for (let y = 0; y < 36; y++) for (let x = 0; x < 64; x++) { const o = (Math.floor(y * png.h / 36) * png.w + Math.floor(x * png.w / 64)) * 4; sample.set(png.rgba.subarray(o, o + 3), (y * 64 + x) * 3); }
	check("soldiers are on screen", seen.size > 300, `${seen.size} colours`);
	if (previous && scene === "crowd") { let d = 0; for (let i = 0; i < sample.length; i++) d += Math.abs(sample[i] - previous[i]); check("the picture moved since the last stop", d / sample.length > 2, `mean difference ${(d / sample.length).toFixed(1)}`); }
	if (scene === "crowd") previous = sample;
	console.log(`  ${path.relative(ROOT, shot)}  ${result.gpu_ms.toFixed(1)} ms GPU a frame`);
}
console.log(failed ? `animation-playground: ${failed} check(s) FAILED` : "animation-playground: all checks passed");
process.exit(failed ? 1 : 0);
