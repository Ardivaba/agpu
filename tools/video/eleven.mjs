// ElevenLabs narration for render.mjs: text to speech (Eleven v4) and speech to text (to reject takes whose words
// don't match the script). The API key is read from the file named by ELEVEN_KEY_FILE and sent only to
// api.elevenlabs.io as the xi-api-key header; it is never logged or written anywhere.
//
//   node eleven.mjs tts VOICE_ID MODEL OUT.mp3 "text"     (one take, for auditions)
//   node eleven.mjs stt FILE.mp3                         (prints the transcript)
import fs from "node:fs";

const API = "https://api.elevenlabs.io";

function key() {
  const f = process.env.ELEVEN_KEY_FILE;
  if (!f || !fs.existsSync(f)) throw new Error("set ELEVEN_KEY_FILE to the file holding the ElevenLabs API key");
  return fs.readFileSync(f, "utf8").trim();
}

// one take: { text, voice, model, stability, similarity, previous, next } → mp3 bytes
export async function tts({ text, voice, model = "eleven_v4", stability = 0.4, similarity = 0.75, previous, next, seed }) {
  const body = { text, model_id: model, voice_settings: { stability, similarity_boost: similarity } };
  if (previous) body.previous_text = previous;
  if (next) body.next_text = next;
  if (seed != null) body.seed = seed;
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(`${API}/v1/text-to-speech/${voice}?output_format=mp3_44100_128`, {
      method: "POST", headers: { "xi-api-key": key(), "content-type": "application/json", accept: "audio/mpeg" }, body: JSON.stringify(body),
    });
    if (r.ok) return Buffer.from(await r.arrayBuffer());
    const msg = (await r.text()).slice(0, 300);
    // previous/next text isn't accepted by every model: retry without it
    if (r.status === 400 && (body.previous_text || body.next_text) && /previous|next|context/i.test(msg)) { delete body.previous_text; delete body.next_text; continue; }
    if ((r.status === 429 || r.status >= 500) && attempt < 4) { await new Promise(res => setTimeout(res, 2000 * (attempt + 1))); continue; }
    throw new Error(`ElevenLabs TTS ${r.status}: ${msg}`);
  }
}

async function post(url, body, what) {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(`${API}${url}`, { method: "POST", headers: { "xi-api-key": key(), "content-type": "application/json", accept: "audio/mpeg" }, body: JSON.stringify(body) });
    if (r.ok) return Buffer.from(await r.arrayBuffer());
    if ((r.status === 429 || r.status >= 500) && attempt < 4) { await new Promise(res => setTimeout(res, 3000 * (attempt + 1))); continue; }
    throw new Error(`ElevenLabs ${what} ${r.status}: ${(await r.text()).slice(0, 300)}`);
  }
}

// a music bed from a prompt (ElevenLabs music), mp3
export const music = (prompt, ms) => post("/v1/music?output_format=mp3_44100_128", { prompt, music_length_ms: ms, model_id: "music_v1" }, "music");

// a sound effect from a prompt, mp3
export const sfx = (text, seconds) => post("/v1/sound-generation?output_format=mp3_44100_128", { text, ...(seconds ? { duration_seconds: seconds } : {}), prompt_influence: 0.5 }, "sfx");

export async function stt(file) {
  const fd = new FormData();
  fd.append("model_id", "scribe_v1");
  fd.append("file", new Blob([fs.readFileSync(file)], { type: "audio/mpeg" }), "take.mp3");
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(`${API}/v1/speech-to-text`, { method: "POST", headers: { "xi-api-key": key() }, body: fd });
    if (r.ok) return (await r.json()).text || "";
    if ((r.status === 429 || r.status >= 500) && attempt < 4) { await new Promise(res => setTimeout(res, 2000 * (attempt + 1))); continue; }
    throw new Error(`ElevenLabs STT ${r.status}: ${(await r.text()).slice(0, 300)}`);
  }
}

// how well a transcript matches the script (audio tags removed): share of script words found in order, 0..1
export function matchScore(script, heard) {
  // numbers as words, so "73" matches "seventy-three"
  const ones = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
  const tens = "_ _ twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
  const num = n => n < 20 ? ones[n] : n < 100 ? tens[Math.floor(n / 10)] + (n % 10 ? " " + ones[n % 10] : "") : String(n);
  const words = s => s.replace(/\[[^\]]*\]/g, " ").replace(/\b\d{1,2}\b/g, d => num(+d)).toLowerCase().replace(/[^a-z0-9' ]+/g, " ").split(/\s+/).filter(Boolean);
  const a = words(script), b = words(heard);
  // longest common subsequence over words
  const dp = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) dp[i][j] = a[i - 1] === b[j - 1] ? dp[i - 1][j - 1] + 1 : Math.max(dp[i - 1][j], dp[i][j - 1]);
  const extra = Math.max(0, b.length - dp[a.length][b.length]);   // spoken words not in the script (e.g. a tag read aloud)
  return Math.max(0, (dp[a.length][b.length] - extra) / Math.max(1, a.length));
}

if (process.argv[1] && process.argv[1].endsWith("eleven.mjs")) {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === "tts") { const [voice, model, out, text] = rest; fs.writeFileSync(out, await tts({ text, voice, model })); }
  else if (cmd === "stt") console.log(await stt(rest[0]));
  else console.log("usage: node eleven.mjs tts VOICE MODEL OUT.mp3 TEXT | stt FILE");
}
