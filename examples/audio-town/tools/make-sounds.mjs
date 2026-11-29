// make-sounds.mjs — audio-town's sounds from tools/sounds.json, generated with ElevenLabs.
//
//   node examples/audio-town/tools/make-sounds.mjs [--no-generate] [--only a,b] [--analyse]
//
// 1. For each entry tools/sfx.mjs (repository root) writes sounds/<name>.<ext>, or <name>-1 .. -N for variants, at the
//    entry's RMS level; its cache makes a rerun free.
// 2. Sounds with a "group" (footsteps, doors, balls, small hits) are then matched to the group's impact loudness in
//    sounds.json "groups": the loudest 100 ms window, high-passed and lifted round 2-4 kHz like the ear hears it. RMS
//    over the whole file is not enough for short sounds: a crunchy gravel step and a soft carpet step of the same RMS
//    do not sound equally loud, and a long tail drags RMS down. The peak never passes -1 dBFS.
// 3. project.json's "sgpu.events.sounds" is set to the files in order and Code/Sfx.gs gets each sound's index
//    (Sfx.StepWood, Sfx.StepWoodCount ...) for Sound.PlayAt / Sound.Loop.
// --analyse: sounds/analysis/ gets a spectrogram per file and report.md (length, RMS, peak, impact, LUFS per file).
// The audio is git-ignored (ElevenLabs' terms forbid distributing it on its own): without it the game runs silently.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(HERE, "..");
const repo = path.resolve(root, "..", "..");
const { sounds, groups = {} } = JSON.parse(fs.readFileSync(path.join(HERE, "sounds.json"), "utf8"));
const files = [], constants = [], kinds = [];
const pascal = n => n.split("_").map(w => w[0].toUpperCase() + w.slice(1)).join("");
const only = (() => { const i = process.argv.indexOf("--only"); return i < 0 ? null : new Set(process.argv[i + 1].split(",")); })();
const generate = !process.argv.includes("--no-generate");

const ff = argv => execFileSync("ffmpeg", ["-hide_banner", "-nostdin", "-y", ...argv], { stdio: ["ignore", "pipe", "pipe"] });
const ffErr = argv => spawnSync("ffmpeg", ["-hide_banner", "-nostdin", ...argv], { encoding: "utf8" }).stderr || "";

// mono float samples at 48 kHz, optionally through a filter
function samples(file, filter) {
	const out = execFileSync("ffmpeg", ["-hide_banner", "-nostdin", "-i", file, ...(filter ? ["-af", filter] : []),
		"-ac", "1", "-ar", "48000", "-f", "f32le", "-"], { maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "ignore"] });
	return new Float32Array(out.buffer, out.byteOffset, out.length >> 2);
}
// the loudest 100 ms (dB), weighted roughly like K-weighting: what a short sound's loudness is heard as
function impact(file) {
	const x = samples(file, "highpass=f=80,equalizer=f=3000:t=q:w=1:g=4");
	const w = 4800; let sum = 0, best = 0;
	for (let i = 0; i < x.length; i++) {
		sum += x[i] * x[i];
		if (i >= w) sum -= x[i - w] * x[i - w];
		if (i >= Math.min(w, x.length) - 1) best = Math.max(best, sum / Math.min(w, i + 1));
	}
	return 10 * Math.log10(best + 1e-12);
}
function peak(file) { const m = /max_volume: (-?[\d.]+) dB/.exec(ffErr(["-i", file, "-af", "volumedetect", "-f", "null", "-"])); return m ? Number(m[1]) : 0; }
function gainInPlace(file, db) {
	const tmp = file.replace(/(\.[^.]+)$/, ".tmp$1");
	ff(["-i", file, "-af", `volume=${db.toFixed(2)}dB`, tmp]);
	fs.renameSync(tmp, file);
}

for (const s of sounds) {
	const ext = s.ext || "wav", out = path.join(root, "sounds", `${s.name}.${ext}`);
	const n = s.variants || 1;
	const outs = Array.from({ length: n }, (_, v) => path.join(root, "sounds", `${s.name}${n > 1 ? `-${v + 1}` : ""}.${ext}`));
	// "from": made here from another entry's file, no generation: "repeat" strikes "gap" seconds apart (the bell on the hour)
	if (s.from && generate && (!only || only.has(s.name))) {
		const src = path.join(root, "sounds", `${s.from}.wav`);
		if (fs.existsSync(src)) {
			const n = s.repeat || 1, ins = [], pads = [];
			for (let k = 0; k < n; k++) { ins.push("-i", src); pads.push(`[${k}]adelay=${Math.round(k * (s.gap || 3) * 1000)}:all=1[d${k}]`); }
			ff([...ins, "-filter_complex", `${pads.join(";")};${Array.from({ length: n }, (_, k) => `[d${k}]`).join("")}amix=inputs=${n}:normalize=0,alimiter=limit=0.89`, out]);
			console.log(`made ${path.basename(out)} from ${s.from} (${n} x, ${s.gap} s apart)`);
		} else console.log(`${s.name}: needs sounds/${s.from}.wav first`);
	} else if (generate && (!only || only.has(s.name))) {
		const args = [path.join(repo, "tools", "sfx.mjs"), s.prompt, "--out", out];
		if (s.duration) args.push("--duration", String(s.duration));
		if (s.influence != null) args.push("--influence", String(s.influence));
		if (s.level != null) args.push("--level", String(s.level));
		if (s.loop) args.push("--loop");
		if (n > 1) args.push("--variants", String(n));
		try { execFileSync(process.execPath, args, { stdio: "inherit" }); }
		catch { console.log(`${s.name}: generation failed (the game plays without it)`); }
		// "filter": an ffmpeg filter for this entry's files (the jump landing came with a sub-bass thump below 60 Hz
		// that the impact measure does not see and that boomed in every room)
		if (s.filter) for (const f of outs) {
			if (!fs.existsSync(f)) continue;
			const tmp = f.replace(/(\.[^.]+)$/, ".tmp$1");
			ff(["-i", f, "-af", s.filter, tmp]);
			fs.renameSync(tmp, f);
		}
		// "compress": squeeze a loop's range (a TV's gunshots over its dialogue) the way a small speaker's set does, then
		// back to the entry's RMS level
		if (s.compress) for (const f of outs) {
			if (!fs.existsSync(f)) continue;
			const tmp = f.replace(/(\.[^.]+)$/, ".tmp$1");
			ff(["-i", f, "-af", "acompressor=threshold=0.03:ratio=8:attack=2:release=150:makeup=1,alimiter=limit=0.5", tmp]);
			fs.renameSync(tmp, f);
			const mean = Number(/mean_volume: (-?[\d.]+)/.exec(ffErr(["-i", f, "-af", "volumedetect", "-f", "null", "-"]))[1]);
			const g = Math.min((s.level ?? mean) - mean, -1 - peak(f));
			gainInPlace(f, g);
			console.log(`  ${path.basename(f)}: compressed, ${g >= 0 ? "+" : ""}${g.toFixed(1)} dB to ${s.level} dB RMS`);
		}
		const target = s.group != null ? groups[s.group] : null;
		if (target != null) for (const f of outs) {
			if (!fs.existsSync(f)) continue;
			const g = Math.min(target - impact(f), -1 - peak(f));
			gainInPlace(f, g);
			console.log(`  ${path.basename(f)}: matched to group ${s.group} (${target} dB impact), ${g >= 0 ? "+" : ""}${g.toFixed(1)} dB`);
		}
	}
	constants.push(`\tpublic const int ${pascal(s.name)} = ${files.length}, ${pascal(s.name)}Count = ${n};`);
	for (const f of outs) { files.push(path.relative(root, f)); kinds.push(s); }
}
const missing = files.filter(f => !fs.existsSync(path.join(root, f)) || fs.statSync(path.join(root, f)).size < 2000);
if (missing.length) console.log(`${missing.length} sound file(s) missing or empty (the game plays without them): ${missing.join(", ")}`);

const pj = path.join(root, "project.json");
if (fs.existsSync(pj)) {
	const project = JSON.parse(fs.readFileSync(pj, "utf8"));
	project.sgpu = project.sgpu || {};
	project.sgpu.events = { ...(project.sgpu.events || {}), sounds: files, voices: 40, preload: true };
	fs.writeFileSync(pj, JSON.stringify(project, null, 2) + "\n");
} else console.log("no project.json yet: the sound list goes in when it exists (rerun with --no-generate)");
fs.mkdirSync(path.join(root, "Code"), { recursive: true });
fs.writeFileSync(path.join(root, "Code", "Sfx.gs"), `// Generated by tools/make-sounds.mjs from tools/sounds.json. Do not edit.

/// <summary>Each sound's index in project.json's sound list (the first variant) and how many variants it has.</summary>
public static class Sfx
{
${constants.join("\n")}
}
`);
console.log(`${files.length} sounds, Code/Sfx.gs written`);

if (process.argv.includes("--analyse")) {
	const dir = path.join(root, "sounds", "analysis");
	fs.mkdirSync(dir, { recursive: true });
	const rows = ["| file | kind | s | RMS dBFS | peak dBFS | impact dB | LUFS (I) | LRA |", "|---|---|---|---|---|---|---|---|"];
	files.forEach((f, i) => {
		const file = path.join(root, f);
		if (!fs.existsSync(file)) return;
		const s = kinds[i];
		const vd = ffErr(["-i", file, "-af", "volumedetect", "-f", "null", "-"]);
		const rms = /mean_volume: (-?[\d.]+)/.exec(vd)?.[1], pk = /max_volume: (-?[\d.]+)/.exec(vd)?.[1];
		const eb = ffErr(["-i", file, "-af", "apad=pad_dur=0.5,ebur128", "-f", "null", "-"]);
		const lufs = [...eb.matchAll(/I:\s+(-?[\d.]+) LUFS/g)].pop()?.[1], lra = [...eb.matchAll(/LRA:\s+(-?[\d.]+) LU/g)].pop()?.[1];
		const len = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], { encoding: "utf8" }));
		rows.push(`| ${path.basename(f)} | ${s.group || (s.loop ? "loop" : "one-shot")} | ${len.toFixed(2)} | ${rms} | ${pk} | ${impact(file).toFixed(1)} | ${lufs} | ${lra} |`);
		ff(["-i", file, "-lavfi", "showspectrumpic=s=800x300:legend=1:scale=log:fscale=log", path.join(dir, path.basename(f).replace(/\.[^.]+$/, ".png"))]);
	});
	fs.writeFileSync(path.join(dir, "report.md"), `# audio-town sounds: loudness per file\n\nimpact = the loudest 100 ms, ear-weighted (what make-sounds matches groups by).\n\n${rows.join("\n")}\n`);
	console.log(`analysis: ${path.relative(repo, dir)}/report.md and a spectrogram per file`);
}
