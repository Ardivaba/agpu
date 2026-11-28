// Generate the raw takes with ElevenLabs SFX v3. Skips takes that exist. Key from ELEVEN_KEY_FILE, sent only as xi-api-key.
//   node gen.mjs [--only id,id] [--rooms a,b] [--dry] [--pri 1]      (SFX_WORK: where the raw takes go)
import fs from "node:fs";
import path from "node:path";
import { SPEC } from "./spec.mjs";

const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const PROJECT = path.resolve(HERE, "../..");                                  // examples/hypercube
const WORK = process.env.SFX_WORK || "C:/Users/Shadow/sfxdev";                // raw takes and temp files (not committed)
const ROOT = path.join(WORK, "raw");
const args = process.argv.slice(2);
const only = args.includes("--only") ? args[args.indexOf("--only") + 1].split(",") : null;
const pri = args.includes("--pri") ? +args[args.indexOf("--pri") + 1] : 9;
const dry = args.includes("--dry");
const rooms = args.includes("--rooms") ? args[args.indexOf("--rooms") + 1].split(",") : null;
const key = () => fs.readFileSync(process.env.ELEVEN_KEY_FILE, "utf8").trim();

const jobs = [];
for (const s of SPEC) {
  if (only && !only.includes(s.id)) continue;
  if (s.pri > pri) continue;
  if (rooms && !rooms.includes(s.room)) continue;
  for (let t = 1; t <= s.takes; t++) {
    const out = path.join(ROOT, s.room, `${s.id}_t${t}`);
    if (fs.existsSync(out + ".wav") || fs.existsSync(out + ".mp3")) continue;
    jobs.push({ s, t, out });
  }
}
const secs = jobs.reduce((a, j) => a + j.s.secs, 0);
console.log(`${jobs.length} takes, ${secs.toFixed(1)} s, ~${Math.round(secs * 11)} credits (SFX v3 on the Creator plan, measured ~11 per second)`);
if (dry) process.exit(0);

// candidates past the first three spread prompt_influence (0.6, 0.75, 0.45, ...) so the pool isn't one sound three ways
const influence = (s, t) => s.loop ? 0.4 : t <= 3 ? 0.6 : [0.6, 0.75, 0.45][t % 3];
async function one({ s, t, out }) {
  fs.mkdirSync(path.dirname(out), { recursive: true });
  // loops: WAV is documented for non-looping effects only, so loops come as MP3 if WAV is refused
  for (const fmt of ["wav_48000", "mp3_44100_192", "mp3_44100_128"]) {
    const body = { text: s.prompt, duration_seconds: s.secs, prompt_influence: influence(s, t), model_id: "eleven_text_to_sound_v3" };
    if (s.loop) body.loop = true;
    for (let attempt = 0; attempt < 4; attempt++) {
      const r = await fetch(`https://api.elevenlabs.io/v1/sound-generation?output_format=${fmt}`, {
        method: "POST", headers: { "xi-api-key": key(), "content-type": "application/json" }, body: JSON.stringify(body) });
      if (r.ok) {   // written whole, then renamed: a crash never leaves a half take that counts as done
        const f = out + (fmt.startsWith("wav") ? ".wav" : ".mp3");
        fs.writeFileSync(f + ".part", Buffer.from(await r.arrayBuffer()));
        fs.renameSync(f + ".part", f);
        return fmt;
      }
      const msg = (await r.text()).slice(0, 200);
      if (r.status === 429 || r.status >= 500) { await new Promise(res => setTimeout(res, 3000 * (attempt + 1))); continue; }
      console.log(`  ${path.basename(out)} ${fmt}: ${r.status} ${msg}`);
      break;
    }
  }
  return null;
}

let next = 0, done = 0;
await Promise.all(Array.from({ length: +(process.env.SFX_JOBS || 4) }, async () => {
  while (next < jobs.length) {
    const j = jobs[next++];
    const fmt = await one(j);
    console.log(`${++done}/${jobs.length} ${j.s.room}/${path.basename(j.out)} ${fmt || "FAILED"}`);
  }
}));
