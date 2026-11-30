// ElevenLabs client for the macOS video pipeline: TTS, STT (take checks), music, sound effects.
// The key comes from the macOS Keychain (`security find-generic-password -s elevenlabs-api-key -w`) or
// ELEVENLABS_API_KEY, is kept in memory only and sent only to api.elevenlabs.io as the xi-api-key header.
//
//   node eleven.mjs models                     newest TTS models on the account
//   node eleven.mjs tts VOICE MODEL OUT "text"  one take
//   node eleven.mjs stt FILE                   transcript
import { execFileSync } from "node:child_process";
import fs from "node:fs";

const API = "https://api.elevenlabs.io";
let cached = null;
function key() {
	if (cached) return cached;
	cached = process.env.ELEVENLABS_API_KEY || execFileSync("security", ["find-generic-password", "-s", "elevenlabs-api-key", "-w"], { encoding: "utf8" }).trim();
	return cached;
}

async function call(url, init, what, binary = true) {
	for (let attempt = 0; ; attempt++) {
		const r = await fetch(`${API}${url}`, { ...init, headers: { "xi-api-key": key(), ...(init.headers || {}) } });
		if (r.ok) return binary ? Buffer.from(await r.arrayBuffer()) : r.json();
		const msg = (await r.text()).slice(0, 300);
		if ((r.status === 429 || r.status >= 500) && attempt < 5) { await new Promise(res => setTimeout(res, 2500 * (attempt + 1))); continue; }
		const e = new Error(`ElevenLabs ${what} ${r.status}: ${msg}`); e.status = r.status; e.body = msg; throw e;
	}
}

export async function tts({ text, voice, model, stability = 0.45, similarity = 0.75, previous, next, seed }) {
	const body = { text, model_id: model, voice_settings: { stability, similarity_boost: similarity } };
	if (previous) body.previous_text = previous;
	if (next) body.next_text = next;
	if (seed != null) body.seed = seed;
	try {
		return await call(`/v1/text-to-speech/${voice}?output_format=mp3_44100_192`, { method: "POST", headers: { "content-type": "application/json", accept: "audio/mpeg" }, body: JSON.stringify(body) }, "tts");
	} catch (e) {
		if (e.status === 400 && (body.previous_text || body.next_text)) { delete body.previous_text; delete body.next_text; return tts({ text, voice, model, stability, similarity, seed }); }
		throw e;
	}
}

export async function stt(file) {
	const fd = new FormData();
	fd.append("model_id", process.env.ELEVEN_STT_MODEL || "scribe_v1");
	fd.append("file", new Blob([fs.readFileSync(file)], { type: "audio/mpeg" }), "take.mp3");
	const j = await call(`/v1/speech-to-text`, { method: "POST", body: fd }, "stt", false);
	return j.text || "";
}

export const music = (prompt, ms) => call("/v1/music?output_format=mp3_44100_192", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prompt, music_length_ms: ms, model_id: "music_v1" }) }, "music");
export const models = () => call("/v1/models", { method: "GET" }, "models", false);
export const voices = () => call("/v1/voices", { method: "GET" }, "voices", false);

// share of script words heard in order, minus words heard that are not in the script (tags removed, digits as words)
export function matchScore(script, heard) {
	const ones = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
	const tens = "_ _ twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
	const num = n => n < 20 ? ones[n] : tens[Math.floor(n / 10)] + (n % 10 ? " " + ones[n % 10] : "");
	const words = s => s.replace(/\[[^\]]*\]/g, " ").replace(/\b\d{1,2}\b/g, d => num(+d)).toLowerCase().replace(/[-–—]/g, " ").replace(/[^a-z0-9' ]+/g, " ").replace(/'/g, "").split(/\s+/).filter(Boolean);
	// spelled letters ("G P U") match the word heard ("GPU")
	const join = w => w.reduce((o, x) => { if (x.length === 1 && x !== "a" && o.length && o[o.length - 1].spelled) { o[o.length - 1].w += x; } else o.push({ w: x, spelled: x.length === 1 && x !== "a" }); return o; }, []).map(o => o.w);
	const a = join(words(script)), b = join(words(heard));
	const dp = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
	for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) dp[i][j] = a[i - 1] === b[j - 1] ? dp[i - 1][j - 1] + 1 : Math.max(dp[i - 1][j], dp[i][j - 1]);
	const extra = Math.max(0, b.length - dp[a.length][b.length]);
	return Math.max(0, (dp[a.length][b.length] - extra) / Math.max(1, a.length));
}

if (process.argv[1] && process.argv[1].endsWith("eleven.mjs")) {
	const [cmd, ...rest] = process.argv.slice(2);
	if (cmd === "models") for (const m of await models()) { if (m.can_do_text_to_speech) console.log(m.model_id, "|", m.name); }
	else if (cmd === "voices") for (const v of (await voices()).voices) console.log(v.voice_id, "|", v.name, "|", v.category, "|", JSON.stringify(v.labels || {}));
	else if (cmd === "tts") { const [voice, model, out, text] = rest; fs.writeFileSync(out, await tts({ text, voice, model })); }
	else if (cmd === "stt") console.log(await stt(rest[0]));
	else console.log("usage: node eleven.mjs models | voices | tts VOICE MODEL OUT TEXT | stt FILE");
}
