// The macOS video pipeline's compositor: a timeline (JS module) of shots over the recordings of one session, rendered
// with ffmpeg; overlays (device frames, labels, captions, cards) are HTML rendered to transparent PNGs by headless Chrome.
//
//   node tools/video-mac/compose.mjs <timeline.mjs> [--stage voice|shots|mix|all] [--only 3,4] [--still SECONDS ...]
//        [--out FILE.mp4] [--draft]   (--draft: 1280x720, fast preset)
//
// Timeline (see timelines/xplat.mjs):
//   work, size [w, h], fps, sources { id: { file, start } }   start = the source's time (s) at session time 0
//   shots [{ id, dur, t (session time at the shot's start), speed?, layout(ctx) -> items, overlays?, audio? }]
//   voice { voice, model, stability, similarity, takes }, lines [{ id, shot, at (s into shot), text }]
//   music { prompt, gain }, sfx [{ name, prompt, at: [shot, s] , gain }]
// An item: { src, x, y, w, h, crop?: [x, y, w, h] (source px), frame?: "iphone"|"android"|"browser"|"mac", url?, r?,
//            zoom?: { from: [cx, cy, s], to: [cx, cy, s] } } ; overlays: [{ html, x, y, w, h, from, to, fade }]
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { overlays } from "./overlay.mjs";
import * as frames from "./frames.mjs";
import * as eleven from "./eleven.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(n); return i < 0 ? d : argv[i + 1]; };
const TL = (await import(pathToFileURL(path.resolve(argv[0])).href)).default;
const stage = opt("--stage", "all");
const draft = argv.includes("--draft");
const [W, H] = draft ? [1280, 720] : TL.size;
const SC = W / TL.size[0];   // layouts are written in timeline pixels
const FPS = TL.fps || 60;
const WORK = TL.work;
const DIR = path.join(WORK, draft ? "cut-draft" : "cut");
fs.mkdirSync(DIR, { recursive: true });
const ff = (args, what) => {
	const r = spawnSync("ffmpeg", ["-hide_banner", "-v", "error", "-y", ...args], { encoding: "utf8", maxBuffer: 1 << 28 });
	if (r.status) { console.error(`ffmpeg ${what} failed:\n${r.stderr.slice(-3000)}`); process.exit(1); }
	return r;
};
const probeDur = f => +spawnSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f], { encoding: "utf8" }).stdout.trim();
const hash = o => crypto.createHash("sha1").update(JSON.stringify(o)).digest("hex").slice(0, 12);

// ---- shot timing: each shot's start in the video
let acc = 0;
for (const s of TL.shots) { s.start = acc; acc += s.dur; }
const TOTAL = acc;
const shotById = Object.fromEntries(TL.shots.map(s => [s.id, s]));
const vt = (shot, at) => shotById[shot].start + at;   // video time of a moment in a shot

// ---- voice: takes per line, checked by transcript, the one nearest the median length kept
async function voiceStage() {
	const V = TL.voice, out = [];
	for (let i = 0; i < TL.lines.length; i++) {
		const L = TL.lines[i];
		const key = hash([L.text, V.voice, V.model, V.stability, V.similarity]);
		const dir = path.join(WORK, "voice", key);
		fs.mkdirSync(dir, { recursive: true });
		const chosenFile = path.join(dir, "chosen.json");
		if (!fs.existsSync(chosenFile)) {
			const takes = [];
			for (let k = 0; k < (V.takes || 3); k++) {
				const f = path.join(dir, `take${k}.mp3`);
				if (!fs.existsSync(f)) fs.writeFileSync(f, await eleven.tts({ text: L.text, voice: V.voice, model: V.model, stability: V.stability, similarity: V.similarity, previous: TL.lines[i - 1]?.text, next: TL.lines[i + 1]?.text }));
				const heard = await eleven.stt(f);
				// trimmed copy: silence off both ends
				const t = path.join(dir, `take${k}.wav`);
				ff(["-i", f, "-af", "silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.02,areverse,silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.08,areverse", "-ar", "48000", "-ac", "2", t], "trim");
				takes.push({ file: t, heard, score: eleven.matchScore(L.text, heard), dur: probeDur(t) });
			}
			const good = takes.filter(t => t.score >= 0.92);
			let pick;
			if (good.length) { const med = good.map(t => t.dur).sort((a, b) => a - b)[Math.floor(good.length / 2)]; pick = good.sort((a, b) => Math.abs(a.dur - med) - Math.abs(b.dur - med))[0]; }
			else { pick = takes.sort((a, b) => b.score - a.score)[0]; console.log(`WARNING line ${L.id}: no take matched (best ${pick.score.toFixed(2)}: "${pick.heard}")`); }
			fs.writeFileSync(chosenFile, JSON.stringify({ text: L.text, pick: pick.file, takes }, null, 1));
		}
		const c = JSON.parse(fs.readFileSync(chosenFile, "utf8"));
		const dur = probeDur(c.pick);
		out.push({ id: L.id, text: L.text, file: c.pick, start: vt(L.shot, L.at), dur });
	}
	// the rules: no overlap (0.25 s), no line across a chapter boundary, lines inside the video
	const report = [];
	let bad = 0;
	for (let i = 0; i < out.length; i++) {
		const a = out[i], b = out[i + 1];
		const end = a.start + a.dur;
		let note = "";
		if (b && end + 0.25 > b.start) { note += ` OVERLAPS next by ${(end + 0.25 - b.start).toFixed(2)}s`; bad++; }
		const chap = TL.shots.find(s => s.chapter && s.start > a.start + 0.01 && s.start < end);
		if (chap) { note += ` CROSSES chapter "${chap.chapter}"`; bad++; }
		const L = TL.lines[i];
		if (L.until != null && end > vt(L.shot, L.until) + 0.05) { note += ` OUTLASTS its event by ${(end - vt(L.shot, L.until)).toFixed(2)}s`; bad++; }
		report.push(`${a.start.toFixed(2).padStart(7)} - ${end.toFixed(2).padStart(7)}  ${a.id.padEnd(10)} ${a.text}${note}`);
	}
	fs.writeFileSync(path.join(DIR, "narration_report.txt"), report.join("\n") + `\n\ntotal ${TOTAL.toFixed(2)} s, ${bad} violation(s)\n`);
	console.log(report.join("\n"));
	console.log(`voice: ${out.length} lines, ${bad} violation(s)`);
	fs.writeFileSync(path.join(DIR, "voice.json"), JSON.stringify(out, null, 1));
	if (bad && !argv.includes("--allow-overlap")) { console.error("narration rules broken (see narration_report.txt); --allow-overlap to render anyway"); if (stage === "voice") process.exit(1); }
	return out;
}

// ---- overlays to PNG (cached by content)
let OV = null;
async function png(html, w, h) {
	w = Math.round(w * SC); h = Math.round(h * SC);
	const f = path.join(WORK, "overlays", hash([html, w, h, SC]) + ".png");
	if (fs.existsSync(f)) return f;
	OV ??= await overlays();
	const scaled = SC === 1 ? html : `<div style="transform:scale(${SC});transform-origin:0 0;width:${w / SC}px;height:${h / SC}px">${html}</div>`;
	await OV.png(scaled, w, h, f);
	return f;
}
const roundMask = async (w, h, r) => png(`<div style="width:${w}px;height:${h}px;border-radius:${r}px;background:#fff"></div>`, w, h);

// ---- one shot to an intermediate file (video + the game's audio from TL.audioSource)
async function shotStage(s, i) {
	const items = s.layout({ W: TL.size[0], H: TL.size[1], shot: s });
	const key = hash([items.map(it => ({ ...it, html: undefined })), s.t, s.dur, s.speed, s.overlays?.map(o => [o.html, o.x, o.y, o.w, o.h, o.from, o.to, o.fade]), W, H, TL.sources, s.bg, s.audio, s.fadeIn, s.fadeOut, s.v]);
	const out = path.join(DIR, `shot_${String(i).padStart(2, "0")}_${s.id}.mp4`);
	const keyFile = out + ".key";
	if (fs.existsSync(out) && fs.existsSync(keyFile) && fs.readFileSync(keyFile, "utf8") === key && !argv.includes("--force")) return out;
	const speed = s.speed || 1;
	const args = [], filt = [];
	let n = 0;
	// background
	const bg = await png(s.bg || TL.bg || `<div style="width:100%;height:100%;background:radial-gradient(ellipse at 50% 40%,#2a2f3a,#0d0f14 75%)"></div>`, TL.size[0], TL.size[1]);
	args.push("-loop", "1", "-framerate", String(FPS), "-t", String(s.dur), "-i", bg); const bgIn = n++;
	filt.push(`[${bgIn}:v]scale=${W}:${H},format=yuva420p,setsar=1[base0]`);
	let last = "base0";
	for (let k = 0; k < items.length; k++) {
		const it = items[k];
		if (it.src) {
			const src = TL.sources[it.src];
			const st = src.start + s.t;   // source time at the shot's start
			const need = s.dur * speed + 0.5;
			args.push("-ss", Math.max(0, st).toFixed(3), "-t", need.toFixed(3), "-i", src.file); const vin = n++;
			const x = Math.round(it.x * SC), y = Math.round(it.y * SC), w = Math.round(it.w * SC) & ~1, h = Math.round(it.h * SC) & ~1;
			let chain = `[${vin}:v]setpts=(PTS-STARTPTS)/${speed},fps=${FPS}`;
			if (st < 0) chain += `,tpad=start_duration=${(-st).toFixed(3)}:color=black`;
			if (it.crop) { const [cx, cy, cw, ch] = it.crop.map(Math.round); chain += `,crop=${cw}:${ch}:${cx}:${cy}`; }
			if (it.zoom) {
				// animated zoom: centre (cx, cy in 0..1 of the cropped source) and scale over the shot (eased)
				const [cx0, cy0, z0] = it.zoom.from, [cx1, cy1, z1] = it.zoom.to, d = s.dur;
				const e = `(1-cos(PI*min(t/${d},1)))/2`;
				const zz = `(${z0}+(${z1}-${z0})*${e})`, cx = `(${cx0}+(${cx1}-${cx0})*${e})`, cy = `(${cy0}+(${cy1}-${cy0})*${e})`;
				chain += `,scale=${w * 2}:${h * 2},crop=w='${w * 2}/${zz}':h='${h * 2}/${zz}':x='max(0,min(iw-ow,${cx}*iw-ow/2))':y='max(0,min(ih-oh,${cy}*ih-oh/2))'`;
			}
			chain += `,scale=${w}:${h}:flags=lanczos,format=yuva420p,setsar=1`;
			const isPhone = /^(iphone|android)/.test(it.frame || "");
			if (it.r || isPhone) {
				const fr = isPhone ? frames.phone(it.frame, it.w, it.h) : null;
				const m = await roundMask(it.w, it.h, it.r ?? fr.screen.r);
				args.push("-loop", "1", "-framerate", String(FPS), "-t", String(s.dur), "-i", m); const mi = n++;
				filt.push(`[${mi}:v]scale=${w}:${h},format=gray[m${k}]`);
				filt.push(`${chain}[v${k}a]`, `[v${k}a][m${k}]alphamerge[v${k}]`);
			} else filt.push(`${chain}[v${k}]`);
			// the device frame around it
			let fr = null;
			if (isPhone) fr = frames.phone(it.frame, it.w, it.h);
			else if (it.frame === "browser") fr = frames.browser(it.w, it.h, it.url || "");
			else if (it.frame === "mac") fr = frames.macwin(it.w, it.h, it.title || "Office Blast");
			if (it.opacity != null) filt.push(`[v${k}]colorchannelmixer=aa=${it.opacity}[v${k}o]`);
			const vlabel = it.opacity != null ? `v${k}o` : `v${k}`;
			filt.push(`[${last}][${vlabel}]overlay=${x}:${y}:eof_action=repeat:shortest=0[b${k}]`); last = `b${k}`;
			if (fr) {
				const pad = 200;
				const f = await png(`<div style="position:absolute;left:${pad}px;top:${pad}px">${fr.html}</div>`, fr.w + 2 * pad, fr.h + 2 * pad);
				args.push("-loop", "1", "-framerate", String(FPS), "-t", String(s.dur), "-i", f); const fi = n++;
				const fx = Math.round((it.x - fr.screen.x - pad) * SC), fy = Math.round((it.y - fr.screen.y - pad) * SC);
				filt.push(`[${fi}:v]format=yuva420p${it.opacity != null ? `,colorchannelmixer=aa=${it.opacity}` : ""}[f${k}]`, `[${last}][f${k}]overlay=${fx}:${fy}[c${k}]`); last = `c${k}`;
			}
		}
	}
	// overlays: labels, captions, cards, with fades
	for (let k = 0; k < (s.overlays || []).length; k++) {
		const o = s.overlays[k];
		const f = await png(o.html, o.w, o.h);
		args.push("-loop", "1", "-framerate", String(FPS), "-t", String(s.dur), "-i", f); const oi = n++;
		const from = o.from ?? 0, to = o.to ?? s.dur, fade = o.fade ?? 0.25;
		let ch = `[${oi}:v]format=yuva420p`;
		if (fade > 0) { ch += `,fade=t=in:st=${from}:d=${fade}:alpha=1`; if (to < s.dur) ch += `,fade=t=out:st=${Math.max(from, to - fade)}:d=${fade}:alpha=1`; }
		filt.push(`${ch}[o${k}]`, `[${last}][o${k}]overlay=${Math.round(o.x * SC)}:${Math.round(o.y * SC)}:enable='between(t,${from},${to})'[p${k}]`); last = `p${k}`;
	}
	let vf = `[${last}]trim=duration=${s.dur},format=yuv420p`;
	if (s.fadeIn) vf += `,fade=t=in:st=0:d=${s.fadeIn}`;
	if (s.fadeOut) vf += `,fade=t=out:st=${s.dur - s.fadeOut}:d=${s.fadeOut}`;
	filt.push(`${vf}[vout]`);
	// the game's audio: from the audio source at the same session time (speed changes pitch it, as slow motion does)
	const asrc = s.audio === false ? null : TL.sources[s.audio || TL.audioSource];
	if (asrc) {
		const st = asrc.start + s.t;
		args.push("-ss", Math.max(0, st).toFixed(3), "-t", (s.dur * speed + 0.5).toFixed(3), "-i", asrc.file); const ai = n++;
		const rate = 48000;
		filt.push(`[${ai}:a]aresample=${rate},asetrate=${rate}/${speed},aresample=${rate}${st < 0 ? `,adelay=${Math.round(-st * 1000)}:all=1` : ""},apad,atrim=duration=${s.dur},aformat=channel_layouts=stereo[aout]`);
	} else {
		args.push("-f", "lavfi", "-t", String(s.dur), "-i", "anullsrc=r=48000:cl=stereo"); const ai = n++;
		filt.push(`[${ai}:a]atrim=duration=${s.dur}[aout]`);
	}
	ff([...args, "-filter_complex", filt.join(";"), "-map", "[vout]", "-map", "[aout]", "-r", String(FPS), "-c:v", "libx264", "-preset", draft ? "veryfast" : "slow", "-crf", draft ? "23" : "15", "-pix_fmt", "yuv420p", "-c:a", "pcm_s16le", "-ar", "48000", out.replace(/\.mp4$/, ".mov")], `shot ${s.id}`);
	fs.renameSync(out.replace(/\.mp4$/, ".mov"), out);
	fs.writeFileSync(keyFile, key);
	console.log(`shot ${i} ${s.id}: ${s.dur}s`);
	return out;
}

// ---- music and effects
async function asset(name, make) {
	const f = path.join(WORK, "audio", name);
	if (fs.existsSync(f)) return f;
	fs.mkdirSync(path.dirname(f), { recursive: true });
	await make(f);
	return f;
}

async function mixStage(shotFiles, lines) {
	// video + game audio: concat the shots
	const list = path.join(DIR, "shots.txt");
	fs.writeFileSync(list, shotFiles.map(f => `file '${f}'`).join("\n"));
	const joined = path.join(DIR, "joined.mov");
	ff(["-f", "concat", "-safe", "0", "-i", list, "-c", "copy", joined], "concat");
	const inputs = ["-i", joined], filt = [];
	let n = 1;
	// narration
	const vo = [];
	for (const L of lines) { inputs.push("-i", L.file); filt.push(`[${n}:a]aresample=48000,aformat=channel_layouts=stereo,adelay=${Math.round(L.start * 1000)}:all=1,volume=${TL.voice.gain ?? 1}[n${n}]`); vo.push(`[n${n}]`); n++; }
	filt.push(`${vo.join("")}amix=inputs=${vo.length}:normalize=0:dropout_transition=0,apad,atrim=duration=${TOTAL}[voice]`, `[voice]asplit=3[voice1][sc1][sc2]`);
	// game audio, ducked under the voice
	filt.push(`[0:a]volume=${TL.gameGain ?? 0.5},apad,atrim=duration=${TOTAL}[game0]`, `[game0][sc1]sidechaincompress=threshold=0.02:ratio=6:attack=20:release=400[game]`);
	const mixIn = ["[voice1]", "[game]"];
	if (TL.music) {
		const mf = await asset(`music-${hash(TL.music.prompt)}.mp3`, async f => fs.writeFileSync(f, await eleven.music(TL.music.prompt, Math.ceil(TOTAL + 5) * 1000)));
		inputs.push("-i", mf);
		filt.push(`[${n}:a]aresample=48000,aformat=channel_layouts=stereo,volume=${TL.music.gain ?? 0.2},afade=t=in:d=1.5,apad,atrim=duration=${TOTAL},afade=t=out:st=${TOTAL - 3}:d=3[mus0]`, `[mus0][sc2]sidechaincompress=threshold=0.02:ratio=4:attack=30:release=600[mus]`);
		mixIn.push("[mus]"); n++;
	}
	for (const [k, e] of (TL.sfx || []).entries()) {
		const f = await asset(`sfx-${hash([e.prompt, e.duration])}.wav`, async f => {
			const r = spawnSync(process.execPath, [path.join(HERE, "../sfx.mjs"), e.prompt, "--out", f, ...(e.duration ? ["--duration", String(e.duration)] : [])], { encoding: "utf8" });
			if (r.status) throw new Error("sfx: " + r.stderr);
		});
		const t = vt(e.at[0], e.at[1]);
		inputs.push("-i", f);
		filt.push(`[${n}:a]aresample=48000,aformat=channel_layouts=stereo,volume=${e.gain ?? 0.5},adelay=${Math.round(t * 1000)}:all=1,apad,atrim=duration=${TOTAL}[s${k}]`);
		mixIn.push(`[s${k}]`); n++;
	}
	filt.push(`${mixIn.join("")}amix=inputs=${mixIn.length}:normalize=0:dropout_transition=0,alimiter=limit=0.89,loudnorm=I=-15:TP=-1.5:LRA=11[aout]`);
	const outFile = path.resolve(opt("--out", path.join(DIR, "cut.mp4")));
	ff([...inputs, "-filter_complex", filt.join(";"), "-map", "0:v", "-map", "[aout]", "-c:v", "libx264", "-preset", draft ? "veryfast" : "slow", "-crf", draft ? "23" : "17", "-profile:v", "high", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-c:a", "aac", "-b:a", "256k", "-ar", "48000", "-t", String(TOTAL), outFile], "mix");
	console.log(`video: ${outFile} (${TOTAL.toFixed(2)} s)`);
	return outFile;
}

// ---- sheets: per narration line, frames at its start, middle and end with the words burned in
function sheets(video, lines) {
	const sd = path.join(DIR, "sheets"); fs.rmSync(sd, { recursive: true, force: true }); fs.mkdirSync(sd, { recursive: true });
	for (const [i, L] of lines.entries()) {
		const ts = [L.start + 0.05, L.start + L.dur / 2, L.start + L.dur - 0.05];
		const parts = ts.map((t, k) => { const f = path.join(sd, `l${i}_${k}.png`); ff(["-ss", t.toFixed(3), "-i", video, "-frames:v", "1", "-vf", "scale=640:-2", f], "sheet"); return f; });
		const txt = path.join(sd, `l${i}.txt`); fs.writeFileSync(txt, `${L.start.toFixed(1)}s ${L.id}: ${L.text.replace(/\[[^\]]*\]\s*/g, "")}`);
		ff([...parts.flatMap(p => ["-i", p]), "-filter_complex", `hstack=3,pad=iw:ih+60:0:60:black,drawtext=textfile='${txt}':x=10:y=18:fontsize=22:fontcolor=white`, path.join(sd, `sheet_${String(i).padStart(2, "0")}_${L.id}.png`)], "sheet");
		for (const p of parts) fs.rmSync(p);
	}
}

// ---- sources normalised once: constant 60 fps, one size (web recordings change size, phone recordings are VFR)
function normalise() {
	for (const [id, src] of Object.entries(TL.sources)) {
		if (src.raw) continue;
		const probe = spawnSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", src.file], { encoding: "utf8" }).stdout.trim().split("\n").pop().split(",").map(Number);
		const [w, h] = src.size || probe;
		const out = path.join(WORK, "norm", `${id}-${hash([src.file, fs.statSync(src.file).size, w, h])}.mp4`);
		if (!fs.existsSync(out)) {
			fs.mkdirSync(path.dirname(out), { recursive: true });
			console.log(`normalising ${id} (${w}x${h}) ...`);
			ff(["-i", src.file, "-vf", `scale=${w}:${h}:flags=lanczos,fps=${FPS},setsar=1`, "-c:v", "libx264", "-preset", "fast", "-crf", "12", "-g", "60", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "256k", "-ar", "48000", out.replace(/\.mp4$/, ".tmp.mp4")], `normalise ${id}`);
			fs.renameSync(out.replace(/\.mp4$/, ".tmp.mp4"), out);
		}
		src.file = out; src.raw = true;
	}
}

// ---- run
normalise();
const only = opt("--only", null)?.split(",").map(Number);
let lines = [];
if (["voice", "all", "mix"].includes(stage)) lines = await voiceStage();
if (stage === "voice") process.exit(0);
// a cut that uses a match needs the take's proof (proof.mjs --need ...); a timeline without a match says match: false
if (TL.match !== false) {
	const f = path.join(TL.take || "", "proof.json");
	if (!TL.take || !fs.existsSync(f) || !JSON.parse(fs.readFileSync(f, "utf8")).proven) { console.error(`compose: no proven match behind this cut (${f})`); process.exit(1); }
}
const files = [];
for (const [i, s] of TL.shots.entries()) {
	if (only && !only.includes(i)) continue;
	files.push(await shotStage(s, i));
}
await OV?.close();
if (argv.includes("--still")) {
	for (let i = 0; i < argv.length; i++) if (argv[i] === "--still") {
		const t = +argv[i + 1];
		const s = TL.shots.find(x => t >= x.start && t < x.start + x.dur);
		const f = path.join(DIR, `shot_${String(TL.shots.indexOf(s)).padStart(2, "0")}_${s.id}.mp4`);
		ff(["-ss", (t - s.start).toFixed(3), "-i", f, "-frames:v", "1", path.join(DIR, `still_${t.toFixed(1)}.png`)], "still");
		console.log("still: " + path.join(DIR, `still_${t.toFixed(1)}.png`));
	}
}
if ((stage === "all" || stage === "mix") && !only) {
	const v = await mixStage(files, lines);
	if (!draft || argv.includes("--sheets")) sheets(v, lines);
}
