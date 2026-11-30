// Lines up the recordings of one take: each source's time at session time 0, first from the wall clock (clock.json),
// then refined by cross-correlating the frame-brightness change of each view against the reference view (the macOS
// player, whose recording is on the game clock). All views show the same match, so flashes (blasts, the lobby closing,
// round cards) happen on the same tick everywhere.
//
//   node tools/video-mac/sync.mjs <take dir> [--ref mac] [--window 6] [--from S --to S]   -> <take>/sync.json
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(n); return i < 0 ? d : argv[i + 1]; };
const TAKE = path.resolve(argv[0]);
const RATE = 30, WIN = +opt("--window", "15");
const clock = JSON.parse(fs.readFileSync(path.join(TAKE, "clock.json"), "utf8"));
const S0 = clock["editor-launch"].ms + clock.editor_start_at * 1000;   // session time 0: the editor's net.start (scripted)

function findFile(dir, re) { const d = path.join(TAKE, dir); if (!fs.existsSync(d)) return null; const f = fs.readdirSync(d).filter(x => re.test(x)).sort().pop(); return f ? path.join(d, f) : null; }
// the recordings and their wall-clock start (ms) as far as the clock knows
const src = {
	editor: { file: findFile("editor", /\.(mp4|mov)$/), wall: clock["editor-launch"].ms + clock.editor_record_at * 1000 },
	mac: { file: findFile("mac", /\.mp4$/), wall: clock["mac-launch"]?.ms },
	web: { file: findFile("web", /take\.webm$/), wall: JSON.parse(fs.existsSync(path.join(TAKE, "web/web-clock.json")) ? fs.readFileSync(path.join(TAKE, "web/web-clock.json"), "utf8") : "{}").recordStartMs },
	android: { file: findFile("android", /take\.mp4$/), wall: clock["android-record"]?.ms },
	ios: { file: findFile("ios", /take\.mov$/), wall: clock["ios-record"]?.ms },
};

function luma(file, crop) {
	const vf = `${crop ? `crop=${crop},` : ""}fps=${RATE},scale=16:9,format=gray`;
	const r = spawnSync("ffmpeg", ["-v", "error", "-i", file, "-vf", vf, "-f", "rawvideo", "-"], { maxBuffer: 1 << 30 });
	const b = r.stdout, n = Math.floor(b.length / 144), out = new Float64Array(n);
	for (let i = 0; i < n; i++) { let s = 0; for (let k = 0; k < 144; k++) s += b[i * 144 + k]; out[i] = s / 144; }
	return out;
}
const diff = a => { const d = new Float64Array(a.length); for (let i = 1; i < a.length; i++) d[i] = Math.abs(a[i] - a[i - 1]); return d; };

const ref = opt("--ref", "mac");
const result = {};
for (const [k, s] of Object.entries(src)) if (s.file) { s.start = s.wall != null ? (S0 - s.wall) / 1000 : 0; result[k] = { file: s.file, start: +s.start.toFixed(3), from: "clock" }; }
if (src[ref]?.file) {
	const R = diff(luma(src[ref].file));
	for (const [k, s] of Object.entries(src)) {
		if (!s.file || k === ref) continue;
		const crop = k === "editor" ? opt("--editor-crop", null) : null;   // the Game view's area of the editor's window
		const V = diff(luma(s.file, crop));
		// offset d (frames) such that V[i + d] ~ R[i + r0]: search around the clock estimate
		const base = Math.round((s.start - src[ref].start) * RATE);
		let best = { score: -1, d: 0 };
		for (let d = base - WIN * RATE; d <= base + WIN * RATE; d++) {
			let sum = 0, n = 0, sa = 0, sb = 0, saa = 0, sbb = 0;
			for (let i = 0; i < R.length; i++) { const j = i + d; if (j < 1 || j >= V.length || i < 1) continue; const a = R[i], b = V[j]; sum += a * b; sa += a; sb += b; saa += a * a; sbb += b * b; n++; }
			if (n < RATE * 10) continue;
			const cov = sum / n - (sa / n) * (sb / n), va = saa / n - (sa / n) ** 2, vb = sbb / n - (sb / n) ** 2;
			const score = cov / Math.sqrt(va * vb + 1e-9);
			if (score > best.score) best = { score, d };
		}
		const start = src[ref].start + best.d / RATE;
		result[k] = { file: s.file, start: +start.toFixed(3), from: "correlation", score: +best.score.toFixed(3), clockStart: +s.start.toFixed(3), shift: +(start - s.start).toFixed(3) };
	}
}
fs.writeFileSync(path.join(TAKE, "sync.json"), JSON.stringify(result, null, 1));
console.log(JSON.stringify(result, null, 1));
