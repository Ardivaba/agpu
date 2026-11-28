// Audition reel: every variation of every event, in manifest order, with silent gaps; loops play twice (the seam is
// heard in the middle). Writes the MP3 and a cue list (time -> file).
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { SPEC } from "./spec.mjs";

const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const PROJECT = path.resolve(HERE, "../..");                                  // examples/hypercube
const WORK = process.env.SFX_WORK || "C:/Users/Shadow/sfxdev";                // raw takes and temp files (not committed)
const FF = process.env.FFMPEG || path.resolve(PROJECT, "../../.toolchain/ffmpeg/bin/ffmpeg.exe");
const SFX = process.env.SFX_OUT || path.join(PROJECT, "sounds/sfx"), TMP = path.join(WORK, "tmp");
//   node reel.mjs [out.mp3] [room,room... | all] [id,id...]   (the rooms and events to include; default all)
const OUT = process.argv[2] || "C:/Users/Shadow/Desktop/Hypercube_Drafts/sfx_audition.mp3";
const ROOMS = process.argv[3] && process.argv[3] !== "all" ? process.argv[3].split(",") : null;
const IDS = process.argv[4] ? process.argv[4].split(",") : null;
const SR = 48000;
const man = JSON.parse(fs.readFileSync(path.join(SFX, "manifest.json"), "utf8"));
const chunks = [], cues = [];
let t = 0;
const silence = s => { chunks.push(new Float32Array(Math.round(s * SR) * 2)); t += s; };
const fmt = s => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;
silence(0.5);
let room = "";
const decode = file => {
  const dec = path.join(TMP, "reel.f32");
  execFileSync(FF, ["-v", "error", "-y", "-i", path.join(SFX, file), "-ac", "2", "-ar", String(SR), "-f", "f32le", dec]);
  const b = fs.readFileSync(dec);
  return new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4).slice();
};
const repitch = (pcm, q) => { const L = pcm.length / 2, M = Math.floor((L - 1) / q), o = new Float32Array(M * 2); for (let i = 0; i < M; i++) { const x = i * q, i0 = Math.floor(x), f = x - i0; for (let c = 0; c < 2; c++) o[i * 2 + c] = pcm[i0 * 2 + c] * (1 - f) + pcm[(i0 + 1) * 2 + c] * f; } return o; };
const events = SPEC.map(x => [x.id, man.events[x.id]]).filter(([id, e]) => e && (!ROOMS || ROOMS.includes(e.room)) && (!IDS || IDS.includes(id)));
for (const [id, e] of events) {
  if (e.room !== room) { room = e.room; cues.push(`\n== ${room} ==`); silence(1.0); }
  cues.push(`${fmt(t)}  ${id}  (${e.category}${e.loop ? ", loop x2" : ""}${e.positional ? ", mono" : ""}; ${e.files.length} variation${e.files.length > 1 ? "s" : ""})`);
  for (const f of e.files) {
    let pcm = decode(f.file);
    if (e.loop) { const two = new Float32Array(pcm.length * 2); two.set(pcm); two.set(pcm, pcm.length); pcm = two.slice(0, Math.min(two.length, 16 * SR * 2)); }
    chunks.push(pcm); t += pcm.length / 2 / SR;
    silence(e.loop ? 1.0 : 0.6);
  }
  if (e.reversed) {
    cues.push(`${fmt(t)}  ${id} reversed  (${e.reversed.length}: what the Rewind plays while the tape runs back)`);
    for (const f of e.reversed) { const pcm = decode(f); chunks.push(pcm); t += pcm.length / 2 / SR; silence(0.5); }
  }
  if (e.baseHz && ["marimba", "piano", "glass_ball"].includes(id)) {
    // the sampler: the Instrument's D minor pentatonic (her dad's F 40 cents flat), from variation 1
    cues.push(`${fmt(t)}  ${id} as the sampler plays it (D minor pentatonic)`);
    const base = decode(e.files[0].file), root = id === "glass_ball" ? 587.33 : 146.83;
    for (const semis of [0, 3 - 0.4, 5, 7, 10, 12, 10, 7]) {
      const hz = root * 2 ** (semis / 12), q = hz / e.baseHz, pcm = repitch(base, q);
      const n = Math.min(pcm.length, Math.round(0.42 * SR) * 2);
      const cut = pcm.slice(0, n); for (let i = 0; i < 400; i++) for (let c = 0; c < 2; c++) cut[n - 2 - i * 2 + c] *= i / 400;
      chunks.push(cut); t += n / 2 / SR;
    }
    silence(0.8);
  }
  silence(0.8);
}
const all = new Float32Array(chunks.reduce((a, c) => a + c.length, 0));
let o = 0; for (const c of chunks) { all.set(c, o); o += c.length; }
const raw = path.join(TMP, "reel_all.f32");
fs.writeFileSync(raw, Buffer.from(all.buffer));
fs.mkdirSync(path.dirname(OUT), { recursive: true });
execFileSync(FF, ["-v", "error", "-y", "-f", "f32le", "-ac", "2", "-ar", String(SR), "-i", raw, "-b:a", "192k", OUT]);
fs.writeFileSync(OUT.replace(/\.mp3$/, ".txt"), `Hypercube SFX audition (${fmt(t)}). Draft: ElevenLabs SFX v3 takes, trimmed, loudness-matched per category.\n` + cues.join("\n") + "\n");
console.log(OUT, fmt(t));
