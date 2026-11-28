#!/usr/bin/env node
// Generates a sound effect with ElevenLabs' sound-effects API and saves it.
//
//   node tools/sfx.mjs "<prompt>" --out <file.wav|.ogg|.mp3|.flac> [--duration 0.5..30] [--influence 0..1] [--loop]
//                      [--variants N] [--model id] [--raw] [--peak dBFS] [--level dB RMS] [--xfade seconds]
//
// Every sound is edited after generation (ffmpeg), unless --raw:
//   one-shot: silence cut from the start (onset kept with 5 ms of lead-in) and the end, a 10 ms fade-out, peak
//             normalised to --peak dBFS (default -1);
//   --loop:   made seamless: the last --xfade seconds (default 8 % of the length, 50..500 ms) are crossfaded with an
//             equal-power curve into the first, so the end flows into the start; then peak normalised.
//
// Licence (ElevenLabs terms, paid plans): commercial use in games is allowed, but generated audio may not be sold or
// distributed on its own (as loose audio files or sample packs). So keep generated files out of public repositories:
// track the prompts, git-ignore the audio, regenerate with this tool.
//
// The API key is read from ELEVENLABS_API_KEY, else from the macOS Keychain
// (`security find-generic-password -s elevenlabs-api-key -w`). It is never written anywhere.
// Results are cached by prompt + options under ~/Library/Caches/agpu/sfx, so asking again costs nothing.
// --variants N writes name-1.ext .. name-N.ext (different generations of the same prompt, e.g. footsteps).
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const args = process.argv.slice(2);
const opt = { duration: null, influence: 0.3, loop: false, variants: 1, out: null, model: null, raw: false, peak: -1, xfade: null, level: null };
let prompt = null;
for (let i = 0; i < args.length; i++) {
	const a = args[i];
	if (a === "--out") opt.out = args[++i];
	else if (a === "--duration") opt.duration = Number(args[++i]);
	else if (a === "--influence") opt.influence = Number(args[++i]);
	else if (a === "--loop") opt.loop = true;
	else if (a === "--model") opt.model = args[++i];
	else if (a === "--raw") opt.raw = true;
	else if (a === "--peak") opt.peak = Number(args[++i]);
	else if (a === "--level") opt.level = Number(args[++i]);
	else if (a === "--xfade") opt.xfade = Number(args[++i]);
	else if (a === "--variants") opt.variants = Math.max(1, Number(args[++i]) | 0);
	else if (!prompt) prompt = a;
	else { console.error(`unknown argument: ${a}`); process.exit(64); }
}
if (!prompt || !opt.out) {
	console.error('usage: node tools/sfx.mjs "<prompt>" --out <file.mp3|.wav> [--duration s] [--influence 0..1] [--loop] [--variants N]');
	process.exit(64);
}

function apiKey() {
	if (process.env.ELEVENLABS_API_KEY) return process.env.ELEVENLABS_API_KEY;
	try { return execFileSync("security", ["find-generic-password", "-s", "elevenlabs-api-key", "-w"], { encoding: "utf8" }).trim(); }
	catch { console.error("no ElevenLabs key: set ELEVENLABS_API_KEY or add it to the Keychain as service 'elevenlabs-api-key'"); process.exit(2); }
}

// What is asked of ElevenLabs: lossless 48 kHz PCM for one-shots; MP3 for loops (it does not loop 48 kHz WAV). The file
// is then edited locally with ffmpeg and written in whatever format --out names (.wav .ogg .mp3 .flac).
const format = opt.loop ? "mp3_44100_128" : "pcm_48000";
const cacheDir = path.join(os.homedir(), "Library", "Caches", "agpu", "sfx");
fs.mkdirSync(cacheDir, { recursive: true });

function wavFromPcm16(pcm, rate) {
	const h = Buffer.alloc(44);
	h.write("RIFF", 0); h.writeUInt32LE(36 + pcm.length, 4); h.write("WAVE", 8); h.write("fmt ", 12);
	// ElevenLabs' sound effects come as interleaved STEREO 16-bit PCM (writing them as mono played them an octave low at
	// half speed, twice as long as asked)
	const ch = 2;
	h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(ch, 22); h.writeUInt32LE(rate, 24);
	h.writeUInt32LE(rate * 2 * ch, 28); h.writeUInt16LE(2 * ch, 32); h.writeUInt16LE(16, 34); h.write("data", 36); h.writeUInt32LE(pcm.length, 40);
	return Buffer.concat([h, pcm]);
}

const MODELS = ["eleven_text_to_sound_v5", "eleven_text_to_sound_v4", "eleven_text_to_sound_v3"];
const latestFile = path.join(cacheDir, "latest-model.json");
function latestKnown() { try { const j = JSON.parse(fs.readFileSync(latestFile, "utf8")); if (Date.now() - j.at < 86400e3) return j.model; } catch {} return null; }

async function generate(index) {
	// Always the newest sound-effects model (the developer's choice). /v1/models does not list sound models, so the tool
	// asks for the next version first and steps down when the API says that model does not exist; a model that does not
	// exist costs nothing. Add a newer name at the front of MODELS when ElevenLabs announces one.
	const body = { text: prompt, prompt_influence: opt.influence, model_id: opt.model || MODELS[0] };
	if (opt.duration) body.duration_seconds = opt.duration;
	if (opt.loop) body.loop = true;
	if (!opt.model && latestKnown()) body.model_id = latestKnown();
	const key = createHash("sha256").update(JSON.stringify({ body, format, index })).digest("hex").slice(0, 24);
	const cached = path.join(cacheDir, `${key}.${format}`);
	if (fs.existsSync(cached)) return { bytes: fs.readFileSync(cached), cached: true };
	let res;
	for (;;) {
		res = await fetch(`https://api.elevenlabs.io/v1/sound-generation?output_format=${format}`, {
			method: "POST",
			headers: { "xi-api-key": apiKey(), "content-type": "application/json", "user-agent": "agpu-sfx" },
			body: JSON.stringify(body),
		});
		if (res.ok) break;
		const text = await res.text();
		const next = MODELS[MODELS.indexOf(body.model_id) + 1];
		if (!opt.model && next && res.status >= 400 && res.status < 500 && /model/i.test(text) && !/loop/i.test(text)) { body.model_id = next; continue; }
		console.error(`ElevenLabs ${res.status} (${body.model_id}): ${text.slice(0, 400)}`); process.exit(1);
	}
	if (!opt.model) fs.writeFileSync(latestFile, JSON.stringify({ model: body.model_id, at: Date.now() }));
	const bytes = Buffer.from(await res.arrayBuffer());
	fs.writeFileSync(cached, bytes);
	return { bytes, cached: false };
}

for (let v = 1; v <= opt.variants; v++) {
	const { bytes, cached } = await generate(v);
	const target = opt.variants > 1 ? opt.out.replace(/(\.[^.]+)$/, `-${v}$1`) : opt.out;
	fs.mkdirSync(path.dirname(path.resolve(target)), { recursive: true });
	const rawFile = path.join(os.tmpdir(), `agpu-sfx-${process.pid}-${v}${format.startsWith("pcm") ? ".wav" : ".mp3"}`);
	fs.writeFileSync(rawFile, format.startsWith("pcm") ? wavFromPcm16(bytes, 48000) : bytes);
	const info = edit(rawFile, target);
	fs.rmSync(rawFile, { force: true });
	console.log(`${cached ? "cached" : "generated"} ${target}${info ? ` (${info})` : ""}`);
}

function ff(argv) { return execFileSync("ffmpeg", ["-hide_banner", "-nostdin", "-y", ...argv], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }); }
// ffmpeg prints its analysis (volumedetect) on stderr, also when it succeeds
function ffErr(argv) { return spawnSync("ffmpeg", ["-hide_banner", "-nostdin", ...argv], { encoding: "utf8" }).stderr || ""; }
function duration(file) {
	const out = execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], { encoding: "utf8" });
	return Number(out.trim());
}
// The sound as it was generated, cleaned up for a game (see the top of the file).
function edit(input, target) {
	let have = true;
	try { execFileSync("ffmpeg", ["-version"], { stdio: "ignore" }); } catch { have = false; }
	if (!have) { fs.copyFileSync(input, target); return "no ffmpeg: written unedited"; }
	if (opt.raw) { ff(["-i", input, target]); return "unedited"; }
	const mid = target + ".tmp" + path.extname(input) + ".wav";
	let note;
	if (opt.loop) {
		const len = duration(input);
		const x = Math.min(len / 3, opt.xfade ?? Math.max(0.05, Math.min(0.5, len * 0.08)));
		// the file opened twice, head from one and body from the other: one input pad used twice (or split with asplit)
		// gave ffmpeg 7.1 an empty file, so every loop came out silent
		ff(["-i", input, "-i", input, "-filter_complex",
			`[1]atrim=0:${x},asetpts=PTS-STARTPTS[head];[0]atrim=${x},asetpts=PTS-STARTPTS[body];[body][head]acrossfade=d=${x}:c1=qsin:c2=qsin`,
			"-ar", "48000", mid]);
		note = `seamless loop, ${(len - x).toFixed(2)} s, crossfade ${(x * 1000).toFixed(0)} ms`;
	} else {
		const trim = "silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.005,areverse," +
			"silenceremove=start_periods=1:start_threshold=-55dB:start_silence=0.02,afade=t=in:d=0.01,areverse";
		ff(["-i", input, "-af", trim, "-ar", "48000", mid]);
		note = `trimmed ${(duration(input) - duration(mid)).toFixed(2)} s of silence, ${duration(mid).toFixed(2)} s`;
	}
	const stats = ffErr(["-i", mid, "-af", "volumedetect", "-f", "null", "-"]);
	const max = /max_volume: (-?[\d.]+) dB/.exec(stats), mean = /mean_volume: (-?[\d.]+) dB/.exec(stats);
	// --level: the sound's average (RMS) level in dBFS, so sounds of one kind sit together in the mix whatever their
	// peaks (a crunchy gravel step peaks like a soft grass step but is far louder); the peak still never passes --peak.
	// Without --level: peak-normalised to --peak, as before.
	let gain = max ? opt.peak - Number(max[1]) : 0;
	if (opt.level != null && mean) gain = Math.min(opt.level - Number(mean[1]), gain);
	ff(["-i", mid, "-af", `volume=${gain.toFixed(2)}dB`, target]);
	fs.rmSync(mid, { force: true });
	return opt.level != null ? `${note}, level ${(Number(mean?.[1] ?? 0) + gain).toFixed(1)} dB RMS` : `${note}, peak ${opt.peak} dBFS`;
}
