// The NPCs' voices (Code/SyntyVoices.gs): every line below spoken by every voice with ElevenLabs, written as
// sounds/voice/<voice>_<situation>_<n>.wav (44.1 kHz mono) and listed in project.json after the other sounds, with
//   Code/SyntyLines.gs      the lines' text (subtitles) and length, and where the voices start in the sound list
//   ragdoll/voice-mouth.bin the mouth through every line (SyntyVoices reads it, RagdollFigure shapes the face by it): a
//                           DataTexture, a row a line, a texel a 30th of a second: [open, round, wide, pressed], 0..1
// The mouth follows the words: ElevenLabs' forced alignment gives the time of every letter of a line in its recording
// (kept in tools/voice-align.json, so the key is only needed for new lines), a letter gives a mouth shape (a: open,
// o / u / w: round, e / i: wide, m / b / p: pressed shut, ...), and the loudness of the speech opens the jaw further
// (a scream is an open mouth whatever its letters).
// A line already on disk is not asked for again. The API key is read from the file ELEVEN_KEY_FILE names and goes
// only to api.elevenlabs.io.
// After those come the story's lines (tools/voice-story.mjs: the people by the start, their talk and what each says
// when something happens), each said once by the one whose line it is: sounds/voice/s_<hash of voice and text>.wav.
//   ELEVEN_KEY_FILE=... node examples/synty/tools/make-voices.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import { CAST, CALM, TOWARD, ACT, OWN_KINDS, OWN_COUNT, PAIR_COUNT, HOST, HOST_KINDS, GUEST, CHAT, GUARD, GUARD_KINDS, ROAMER, ROAMER_KINDS, ELDER, VISIT, COUPLES, coupleLines, TABLE, CREW, EVERYBODY, POKER, storyLines } from './voice-story.mjs';
import { CHAIRS as POKER_CHAIRS, NIGHT, STAKE, TALK, TALK_KINDS, talkLines, card as pokerCard, worth } from './poker-night.mjs';
import { STATIONS as SHIFT_STATIONS, WORK as SHIFT_WORK, SCRIPT, JOBS, SMALL, REMARKS, patters, ITEMS, SPOTS, CHOPS, GUESTS, TABLES } from './kitchen-shift.mjs';
import { ACTS } from './sidekick-clips.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
// [name, ElevenLabs voice, a woman's, only for the story (no crowd lines: these come last)]
const VOICES = [['chris', 'iP95p4xoKVk53GoZ742B', false], ['laura', 'FGY2WhTYpPnrIDTdsKH5', true], ['charlie', 'IKne3meq5aSn9XLyUdCD', false], ['bill', 'pqHfZKP75CvOlQylNhV4', false],
  ['sarah', 'EXAVITQu4vr4xnSDxMaL', true], ['jessica', 'cgSgspJ2msm6clMCkdW9', true], ['matilda', 'XrExE9yKIg1WjnnlVkGX', true], ['brian', 'nPczCjzI2devNBz1zQrb', false, true], ['george', 'JBFqnCBsd6RMkjVDRZzb', false, true],
  ['lily', 'pFZP5JQG7iQjIQuC4Bku', true, true], ['will', 'bIHbv24MWmeRgasZH58o', false, true],
  ['daniel', 'onwK4e9ZLuTAKqWW03F9', false, true], ['callum', 'N2lVS1w4EtoT3dr4eOWO', false, true],
  ['alice', 'Xb7hH8MSUJpSbSDYk0k2', true, true], ['liam', 'TX3LPaxmHKxFdv7VOQHJ', false, true],
  ['roger', 'CwhRBWXzGAHq8TQ4Fs17', false, true], ['aria', '9BWtsMINqrJLrRacOk9x', true, true], ['river', 'SAz9YHcvj6GT2YYXdXww', false, true],
  ['eric', 'cjVigY5qzO86Huf0OWal', false, true], ['charlotte', 'XB0fDUnXU5powFXDhCwa', true, true],
  ['eugene', 'QI6dMUTCXXVqw27WrlQs', false, true], ['harry', 'SOYHLrjzK2X1ezoPC6cr', false, true], ['bella', 'hpp4J3VqNfWAUOO0d1Us', true, true],
  ['james', 'MLIkmiLdb4tLTC6HYqlE', false, true], ['julian', '7p1Ofvcwsv7UBPoFNcpI', false, true],
  ['mrp', 'od84OdVweqzO3t6kKlWT', false, true], ['isabela', '1BxAZWANeDIxeyHKSJF2', true, true], ['gideon', 'Xq2dbIWNPChFB77imiDe', false, true]];
const CROWD = VOICES.filter(v => !v[3]);
const MODEL = 'eleven_v3', RATE = 44100, STEP = 30, COLUMNS = 256;
const ALIGN = path.join(ROOT, 'tools', 'voice-align.json');
// the speech comes as mp3 (plain PCM is a paid tier's) and is decoded by the toolchain's ffmpeg
const FFMPEG = path.join(ROOT, '..', '..', '.toolchain', 'ffmpeg', 'bin', 'ffmpeg.exe');

// situations in the order of SyntyVoices' constants; [tags] steer the delivery and are not shown
const LINES = {
  greet: ['Hey there. Nice day for it, huh?', 'Oh, hi! You new around here?', 'Hey. Welcome to Palm City.'],
  chatter: ['I swear the tide gets closer every year.', 'You hear about the casino? Somebody cleaned out the vault.', 'I could really go for a taco right now.'],
  aimed: ['[nervous] Whoa, whoa! Easy with that thing!', "[scared] Hey, don't point that at me, okay?", "[nervous] Okay, okay... let's all just calm down."],
  gunfire: ["[screaming] He's got a gun! Run!", '[panicked] Oh my god, oh my god!', '[shouting] Get down! Get down!'],
  leg: ['[screams in pain] Aaagh! My leg! You shot my leg!', "[groaning] Ahh! I can't... I can't walk!", '[crying out] My knee! Oh god, my knee!'],
  groin: ['[high-pitched scream] Oooh! Not there! Why would you do that?!', "[wheezing] Hhhh... oh no... oh, that's... that's so wrong...", '[screams] Aaah! Right in the... oh, you monster!'],
  torso: ["[gasping] Ugh! I'm hit... I'm hit...", "[coughing] Ah... my chest... can't breathe...", '[groaning] Oh god... it burns... it burns...'],
  arm: ['[yelps] Ow! My hand! My hand!', '[crying out] Aah! My arm! What is wrong with you?!', '[hissing in pain] Sss... you shot me! You actually shot me!'],
  plead: ["[weakly, crying] Please... please don't... I've got kids...", '[sobbing] Somebody help me... please...', "[weak] I don't wanna die here... not like this..."],
  witness: ['[horrified] You killed him! You actually killed him!', '[screaming] Murderer! Somebody call the cops!', "[shaking] Oh no... no no no... he's dead..."],
  relief: ['[shaky] Is... is it over? Are we okay?', '[exhales] Man... I need a drink.', "[nervous laugh] Ha... okay. Okay. I'm fine. I'm fine."],
  bumped: ['[annoyed] Hey! Watch it, pal!', "[angry] What's your problem?!", 'Ow! Seriously?'],
  reply: ['[chuckles] Ha. Tell me about it.', "Yeah? Well, you're not wrong.", '[amused] You say that every single day.'],
  witness_her: ['[horrified] You killed her! You actually killed her!', "[screaming] She's not moving! Somebody call the cops!", "[shaking] Oh no... no no no... she's dead..."],
};
const SITUATIONS = Object.keys(LINES), VARIANTS = 3;

// the key is asked for only when a line has to be spoken or aligned: with every recording on disk the tool runs without it
let secret = null;
const apiKey = () => {
  if (secret) return secret;
  const keyFile = process.env.ELEVEN_KEY_FILE;
  if (!keyFile || !fs.existsSync(keyFile)) throw new Error('a line is new: set ELEVEN_KEY_FILE to the file holding the ElevenLabs API key');
  return secret = fs.readFileSync(keyFile, 'utf8').trim();
};

// when each letter of text is said in a recording: [[letter, start, end], ...]
async function align(file, text) {
  for (let attempt = 0; ; attempt++) {
    const form = new FormData();
    form.append('file', new Blob([fs.readFileSync(file)], { type: 'audio/wav' }), 'line.wav');
    form.append('text', text);
    const r = await fetch('https://api.elevenlabs.io/v1/forced-alignment', { method: 'POST', headers: { 'xi-api-key': apiKey() }, body: form });
    if (r.ok) return (await r.json()).characters.map(c => [c.text, c.start, c.end]);
    const message = (await r.text()).slice(0, 200);
    if ((r.status === 429 || r.status >= 500) && attempt < 5) { await new Promise(done => setTimeout(done, 2500 * (attempt + 1))); continue; }
    throw new Error(`ElevenLabs alignment ${r.status}: ${message}`);
  }
}
// a letter's mouth: [open, round, wide, pressed]
const SHAPES = { a: [1, 0, 0.1, 0], e: [0.5, 0, 0.6, 0], i: [0.3, 0, 0.9, 0], y: [0.3, 0, 0.8, 0], o: [0.6, 0.85, 0, 0], u: [0.25, 1, 0, 0], w: [0.2, 1, 0, 0],
  m: [0, 0, 0, 1], b: [0, 0, 0, 1], p: [0, 0, 0, 1], f: [0.1, 0, 0.2, 0.5], v: [0.1, 0, 0.2, 0.5], r: [0.25, 0.4, 0, 0], l: [0.35, 0, 0.2, 0], h: [0.4, 0, 0.1, 0] };
const CONSONANT = [0.2, 0, 0.35, 0];
// the mouth through a line, a texel a frame: the letters' shapes at their times, smoothed, the jaw opened by the loudness
function shapes(letters, loud) {
  const fine = 4, n = COLUMNS * fine, raw = new Float32Array(n * 4);
  letters.forEach(([letter, start], k) => {
    const shape = /[a-z]/i.test(letter) ? SHAPES[letter.toLowerCase()] || CONSONANT : null;
    if (!shape) return;
    const until = Math.min(k + 1 < letters.length ? letters[k + 1][1] : start + 0.08, start + 0.22);
    for (let f = Math.floor(start * STEP * fine); f < Math.max(Math.floor(start * STEP * fine) + 1, until * STEP * fine) && f < n; f++) raw.set(shape, f * 4);
  });
  const out = new Float32Array(COLUMNS * 4), reach = 5;
  for (let c = 0; c < COLUMNS; c++) {
    for (let d = 0; d < 4; d++) { let sum = 0, count = 0; for (let f = c * fine - reach; f <= c * fine + reach; f++) if (f >= 0 && f < n) { sum += raw[f * 4 + d]; count++; } out[c * 4 + d] = sum / count; }
    const volume = c < loud.frames ? loud.open[c] : 0, pressed = out[c * 4 + 3];
    out[c * 4] = Math.min(1, Math.max(out[c * 4] * (0.45 + 0.55 * volume), volume * volume * 0.9) * (1 - pressed)) * (volume > 0.04 ? 1 : 0);
    if (volume <= 0.04) out[c * 4 + 1] = out[c * 4 + 2] = out[c * 4 + 3] = 0;
  }
  return out;
}

async function speak(voice, text) {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voice}?output_format=mp3_44100_128`, {
      method: 'POST', headers: { 'xi-api-key': apiKey(), 'content-type': 'application/json' }, body: JSON.stringify({ text, model_id: MODEL }) });
    if (r.ok) return execFileSync(FFMPEG, ['-loglevel', 'error', '-i', 'pipe:0', '-f', 's16le', '-ac', '1', '-ar', String(RATE), 'pipe:1'], { input: Buffer.from(await r.arrayBuffer()), maxBuffer: 64 << 20 });
    const message = (await r.text()).slice(0, 200);
    if ((r.status === 429 || r.status >= 500) && attempt < 5) { await new Promise(done => setTimeout(done, 2500 * (attempt + 1))); continue; }
    throw new Error(`ElevenLabs ${r.status}: ${message}`);
  }
}
function wav(pcm) {
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + pcm.length, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(RATE, 24); head.writeUInt32LE(RATE * 2, 28);
  head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([head, pcm]);
}
// silence trimmed off both ends, a short fade at each, so a line starts when it is played
function trimmed(pcm) {
  const n = pcm.length >> 1, quiet = 500;
  let a = 0, b = n - 1;
  while (a < n && Math.abs(pcm.readInt16LE(a * 2)) < quiet) a++;
  while (b > a && Math.abs(pcm.readInt16LE(b * 2)) < quiet) b--;
  a = Math.max(0, a - RATE * 0.02 | 0); b = Math.min(n - 1, b + RATE * 0.08 | 0);
  const out = Buffer.from(pcm.subarray(a * 2, (b + 1) * 2)), m = out.length >> 1, fade = RATE * 0.01 | 0;
  for (let i = 0; i < Math.min(fade, m); i++) { out.writeInt16LE(out.readInt16LE(i * 2) * i / fade | 0, i * 2); const j = m - 1 - i; out.writeInt16LE(out.readInt16LE(j * 2) * i / fade | 0, j * 2); }
  return out;
}
// the mouth through a line: per 30th of a second, loudness (open) and the share of sign changes (hiss: wide lips)
function mouth(pcm) {
  const n = pcm.length >> 1, hop = RATE / STEP | 0, frames = Math.min(COLUMNS, Math.ceil(n / hop)), open = [], wide = [];
  let peak = 1;
  for (let f = 0; f < frames; f++) {
    let sum = 0, cross = 0, last = 0;
    const end = Math.min(n, (f + 1) * hop);
    for (let i = f * hop; i < end; i++) { const s = pcm.readInt16LE(i * 2); sum += s * s; if ((s >= 0) !== (last >= 0)) cross++; last = s; }
    const rms = Math.sqrt(sum / Math.max(1, end - f * hop));
    open.push(rms); wide.push(cross / hop);
    peak = Math.max(peak, rms);
  }
  return { open: open.map(v => Math.min(1, Math.pow(v / peak, 0.6) * 1.15)), wide: wide.map(v => Math.min(1, v * 6)), frames };
}

fs.mkdirSync(path.join(ROOT, 'sounds', 'voice'), { recursive: true });
const files = [], texts = [], seconds = [], tracks = [], voiceOf = new Map();
const aligned = fs.existsSync(ALIGN) ? JSON.parse(fs.readFileSync(ALIGN, 'utf8')) : {};
for (const [name, id] of CROWD) for (const situation of SITUATIONS) for (let v = 0; v < VARIANTS; v++) {
  const rel = `sounds/voice/${name}_${situation}_${v + 1}.wav`, file = path.join(ROOT, rel), text = LINES[situation][v];
  voiceOf.set(rel, name);
  if (!fs.existsSync(file)) { fs.writeFileSync(file, wav(trimmed(await speak(id, text)))); console.log('spoke', rel); }
  const pcm = fs.readFileSync(file).subarray(44);
  files.push(rel);
  texts.push(text.replace(/\[[^\]]*\]\s*/g, '').trim());
  seconds.push(+((pcm.length >> 1) / RATE).toFixed(2));
  const said = text.replace(/\[[^\]]*\]\s*/g, '').trim();
  if (!aligned[rel]) { aligned[rel] = await align(file, said); console.log('aligned', rel); }
  tracks.push(shapes(aligned[rel], mouth(pcm)));
}
const generic = files.length;
const story = storyLines();
for (const line of story) {
  const person = line.who <= -400 ? ROAMER : line.who <= -300 ? POKER[-300 - line.who] : line.who <= -200 ? EVERYBODY[-200 - line.who] : line.who <= -100 ? TABLE.people[-100 - line.who] : line.who <= -5 ? COUPLES[(-5 - line.who) >> 1][(-5 - line.who) & 1 ? 'b' : 'a'] : line.who === -4 ? ELDER : line.who === -3 ? GUARD : line.who === -2 ? GUEST : line.who < 0 ? HOST : CAST[line.who], voice = VOICES.find(v => v[0] === person.voice);
  const rel = `sounds/voice/s_${crypto.createHash('sha1').update(person.voice + '|' + line.text).digest('hex').slice(0, 10)}.wav`, file = path.join(ROOT, rel);
  voiceOf.set(rel, person.voice);
  if (!fs.existsSync(file)) { fs.writeFileSync(file, wav(trimmed(await speak(voice[1], line.text)))); console.log('spoke', person.name, line.text.slice(0, 50)); }
  const pcm = fs.readFileSync(file).subarray(44);
  const said = line.text.replace(/\[[^\]]*\]\s*/g, '').trim();
  files.push(rel);
  texts.push(`${person.name}: ${said}`);
  seconds.push(+((pcm.length >> 1) / RATE).toFixed(2));
  if (!aligned[rel]) { aligned[rel] = await align(file, said); console.log('aligned', rel); }
  tracks.push(shapes(aligned[rel], mouth(pcm)));
}
// recordings of lines since rewritten
const kept = new Set(files);
for (const name of fs.readdirSync(path.join(ROOT, 'sounds', 'voice'))) if (!kept.has('sounds/voice/' + name)) { fs.rmSync(path.join(ROOT, 'sounds', 'voice', name)); delete aligned['sounds/voice/' + name]; console.log('removed', name); }
for (const rel of Object.keys(aligned)) if (!kept.has(rel)) delete aligned[rel];
fs.writeFileSync(ALIGN, JSON.stringify(aligned) + '\n');

// Every voice at one loudness. A recording comes as loud as its voice happens to be (the loudest of them 13 dB over
// the quietest: one of a table's three drowned the other two), so each voice is turned up or down, all its lines by
// the one amount: what is speech in them comes to LEVEL dB on the whole, and a line said under the breath is still
// under the breath. tools/voice-levels.json keeps what each voice was turned by and which recordings have been.
{
  const LEVELS = path.join(ROOT, 'tools', 'voice-levels.json'), LEVEL = -17, MOST = 12;
  const levels = fs.existsSync(LEVELS) ? JSON.parse(fs.readFileSync(LEVELS, 'utf8')) : { gains: {}, levelled: [] };
  const done = new Set(levels.levelled.filter(rel => kept.has(rel)));
  // what is speech in a recording: its frames (a thirtieth of a second) within 20 dB of its loudest; their power, and how many
  const speech = pcm => {
    const n = pcm.length >> 1, hop = RATE / STEP | 0, frames = [];
    for (let f = 0; f + hop <= n; f += hop) { let sum = 0; for (let i = f; i < f + hop; i++) { const s = pcm.readInt16LE(i * 2) / 32768; sum += s * s; } frames.push(sum / hop); }
    const top = Math.max(...frames, 1e-9), loud = frames.filter(v => v > top * 0.01);
    return [loud.reduce((a, b) => a + b, 0), loud.length];
  };
  const fresh = new Map();
  for (const rel of files) if (!done.has(rel)) { const voice = voiceOf.get(rel); if (!fresh.has(voice)) fresh.set(voice, new Set()); fresh.get(voice).add(rel); }
  for (const [voice, rels] of fresh) {
    if (levels.gains[voice] === undefined) {
      let power = 0, count = 0;
      for (const rel of rels) { const [p, c] = speech(fs.readFileSync(path.join(ROOT, rel)).subarray(44)); power += p; count += c; }
      levels.gains[voice] = +Math.max(-MOST, Math.min(MOST, LEVEL - 10 * Math.log10(power / Math.max(1, count)))).toFixed(1);
    }
    const gain = 10 ** (levels.gains[voice] / 20);
    for (const rel of rels) {
      const whole = fs.readFileSync(path.join(ROOT, rel)), pcm = whole.subarray(44);
      // what would go over the top is rounded off under it
      for (let i = 0; i < pcm.length; i += 2) { let s = pcm.readInt16LE(i) / 32768 * gain; const a = Math.abs(s); if (a > 0.8) s = Math.sign(s) * (0.8 + 0.19 * Math.tanh((a - 0.8) / 0.19)); pcm.writeInt16LE(Math.round(s * 32767), i); }
      fs.writeFileSync(path.join(ROOT, rel), whole);
      done.add(rel);
    }
    console.log(`levelled ${voice}: ${rels.size} recordings by ${levels.gains[voice] > 0 ? '+' : ''}${levels.gains[voice]} dB`);
  }
  levels.levelled = [...done].sort();
  fs.writeFileSync(LEVELS, JSON.stringify(levels, null, 1) + '\n');
}

// project.json: the voices after every other sound, in the order above
const manifest = path.join(ROOT, 'project.json'), project = JSON.parse(fs.readFileSync(manifest, 'utf8'));
const others = project.sgpu.events.sounds.filter(s => !s.startsWith('sounds/voice/'));
project.sgpu.events.sounds = [...others, ...files];
project.sgpu.events.voices = Math.max(project.sgpu.events.voices || 32, 70 + GUESTS.length + 4);   // the kitchen's and the floor's, then the jukebox's and the poker table's
fs.writeFileSync(manifest, JSON.stringify(project, null, 2) + '\n');

// the mouth tracks: a row a line
const head = Buffer.alloc(8); head.writeInt32LE(COLUMNS, 0); head.writeInt32LE(tracks.length, 4);
fs.mkdirSync(path.join(ROOT, 'ragdoll'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'ragdoll', 'voice-mouth.bin'), Buffer.concat([head, ...tracks.map(t => Buffer.from(t.buffer))]));

// the texts: a row a line (the first voice's crowd lines, then the story's: SubtitleText is the row). A text is up to
// three parts of at most 128 characters (a long line is shown a part at a time, as it is said): texel 0 the parts'
// lengths and how many there are, then 16 texels a part, two characters a float, eight a texel
// (Code/synty_text.glsl, Code/SyntySubtitles.gsx)
{
  const shown = [...texts.slice(0, SITUATIONS.length * VARIANTS), ...texts.slice(generic)], wide = 49, rows = new Float32Array(shown.length * wide * 4);
  shown.forEach((text, row) => {
    const said = [...text].map(c => c === '\u2019' ? "'" : c === '\u2026' ? '...' : c).join('');
    const parts = [];
    for (let rest = said, left = Math.ceil(said.length / 118); rest.length; left--) {
      if (left <= 1 || rest.length <= 128) { parts.push(rest.slice(0, 128)); break; }
      let cut = rest.lastIndexOf(' ', Math.min(Math.ceil(rest.length / left) + 12, 126));
      if (cut < 20) cut = Math.min(rest.length, 126);
      parts.push(rest.slice(0, cut)); rest = rest.slice(cut + 1);
      if (parts.length === 3) break;
    }
    if (parts.join(' ').length < said.length) console.log('cut', said.slice(0, 40));
    rows[row * wide * 4 + 3] = parts.length;
    parts.forEach((part, p) => {
      rows[row * wide * 4 + p] = part.length;
      for (let i = 0; i < part.length; i++) {
        const code = part.charCodeAt(i) < 256 ? part.charCodeAt(i) : 63, at = (row * wide + 1 + p * 16 + (i >> 3)) * 4 + ((i >> 1) & 3);
        rows[at] += i & 1 ? code * 256 : code;
      }
    });
  });
  const top = Buffer.alloc(8); top.writeInt32LE(wide, 0); top.writeInt32LE(shown.length, 4);
  fs.writeFileSync(path.join(ROOT, 'ragdoll', 'voice-text.bin'), Buffer.concat([top, Buffer.from(rows.buffer)]));
}

// the talk's turns, with where a subject ends
const calm = [];
for (const turn of CALM) { if (turn) calm.push({ who: turn[0], pause: false }); else if (calm.length) calm[calm.length - 1].pause = true; }
const chat = [];
{ let of = 0; for (const turn of CHAT) { if (turn) chat.push({ who: turn[0], of }); else of++; } }
if (ACT.length !== calm.length) throw new Error(`ACT has ${ACT.length} entries, the talk ${calm.length} turns`);
const actOf = name => { if (!name) return -1; const n = ACTS.findIndex(a => a[0] === name); if (n < 0) throw new Error('no act ' + name); return n; };
if (TOWARD.length !== calm.length) throw new Error(`TOWARD has ${TOWARD.length} entries, the talk ${calm.length} turns`);
if (OWN_KINDS.reduce((n, k) => n + k[1], 0) !== OWN_COUNT) throw new Error('OWN_COUNT');
// the couples' scripts, laid end to end
const pairs = [];
{
  let first = calm.length + CAST.length * (OWN_COUNT + PAIR_COUNT) + HOST_KINDS.reduce((n, h) => n + h[1], 0) + chat.length + GUARD_KINDS.reduce((n, h) => n + h[1], 0) + 2 * VISIT.won.length + VISIT.report.length + VISIT.banter.flat().length;
  let base = 0, fromBase = 0;
  for (const couple of COUPLES) {
    const lines = coupleLines(couple), from = couple.talk.reduce((f, t) => [...f, f[f.length - 1] + t.length], [0]);
    pairs.push({ first, base, lines, opening: couple.opening.filter(i => i[0] !== null).length, talks: couple.talk.length, mind: couple.mind.length, resume: couple.resume.length, fromBase, from });
    first += lines.length; base += lines.length; fromBase += from.length;
  }
}
const quote = s => '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
const perVoice = SITUATIONS.length * VARIANTS;
fs.writeFileSync(path.join(ROOT, 'Code', 'SyntyLines.gs'), `// Generated by tools/make-voices.mjs: the NPCs' lines. Do not edit; change the lines in the tool and run it.

/// <summary>
/// What the NPCs say (SyntyVoices): a line is voice * PerVoice + situation * Variants + variant; its sound is
/// FirstSound + line in project.json's list, its row in ragdoll/voice-mouth.bin is line.
/// </summary>
public static class SyntyLines
{
	public const int Voices = ${CROWD.length}, Situations = ${SITUATIONS.length}, Variants = ${VARIANTS}, PerVoice = ${perVoice}, Count = ${files.length};
	/// <summary>
	/// The story (tools/voice-story.mjs): the first Cast people are these, each with a voice and somebody they are close
	/// to. A story line s is line StoryFirst + s and text StoryText + s. The talk is lines 0 .. CalmCount - 1, turn n
	/// said by CalmSpeaker[n], a longer pause after it where CalmBreak[n] is 1. Then each person's own lines, OwnFirst +
	/// person * OwnCount + (0..2 panic, 3..4 aimed at, 5..6 afterwards, 7..9 hurt: leg, body, arm, 10..11 pleading), and
	/// each person's lines about their other, PairFirst + person * PairCount + kind (the kinds are listed in the tool).
	/// </summary>
	public const int Cast = ${CAST.length}, StoryFirst = ${generic}, StoryText = ${perVoice}, StoryCount = ${story.length};
	public const int CalmCount = ${calm.length}, OwnFirst = ${calm.length}, OwnCount = ${OWN_COUNT}, PairFirst = ${calm.length + CAST.length * OWN_COUNT}, PairCount = ${PAIR_COUNT};
	/// <summary>The host's lines (SyntyHost): story lines HostFirst + kind + variant, the kinds starting at these.</summary>
	public const int HostFirst = ${calm.length + CAST.length * (OWN_COUNT + PAIR_COUNT)};
	public const int ${HOST_KINDS.map(([kind], k) => `Host${kind[0].toUpperCase() + kind.slice(1)} = ${HOST_KINDS.slice(0, k).reduce((n, h) => n + h[1], 0)}`).join(', ')};
	public const int ${HOST_KINDS.map(([kind, n]) => `Host${kind[0].toUpperCase() + kind.slice(1)}Count = ${n}`).join(', ')};
	/// <summary>The small talk (SyntyChat): story lines ChatFirst + turn; who says each (0 the guest, 1 the host) and
	/// which of the Chats exchanges it belongs to.</summary>
	public const int ChatFirst = ${calm.length + CAST.length * (OWN_COUNT + PAIR_COUNT) + HOST_KINDS.reduce((n, h) => n + h[1], 0)}, ChatCount = ${chat.length}, Chats = ${chat.length ? chat[chat.length - 1].of + 1 : 0};
	/// <summary>A roamer's lines (SyntyRoamer): story lines RoamFirst + kind + variant, the kinds starting at these, and how many ways each has.</summary>
	public const int RoamFirst = ${story.length - ROAMER_KINDS.reduce((n, h) => n + h[1], 0)};
	public const int ${ROAMER_KINDS.map(([kind], k) => `Roam${kind[0].toUpperCase() + kind.slice(1)} = ${ROAMER_KINDS.slice(0, k).reduce((n, h) => n + h[1], 0)}`).join(', ')};
	public const int ${ROAMER_KINDS.map(([kind, n]) => `Roam${kind[0].toUpperCase() + kind.slice(1)}Count = ${n}`).join(', ')};
	/// <summary>The guard's lines (SyntyGuard): story lines GuardFirst + kind + variant, the kinds starting at these.</summary>
	public const int GuardFirst = ${calm.length + CAST.length * (OWN_COUNT + PAIR_COUNT) + HOST_KINDS.reduce((n, h) => n + h[1], 0) + chat.length};
	public const int ${GUARD_KINDS.map(([kind], k) => `Guard${kind[0].toUpperCase() + kind.slice(1)} = ${GUARD_KINDS.slice(0, k).reduce((n, h) => n + h[1], 0)}`).join(', ')};
	/// <summary>The visit (SyntyVisit): story lines VisitFirst + turn for somebody who has won, VisitFirst + VisitTurns +
	/// turn for somebody who has not; who says each (0 the guest, 1 the one playing).</summary>
	public const int VisitFirst = ${calm.length + CAST.length * (OWN_COUNT + PAIR_COUNT) + HOST_KINDS.reduce((n, h) => n + h[1], 0) + chat.length + GUARD_KINDS.reduce((n, h) => n + h[1], 0)}, VisitTurns = ${VISIT.won.length};
	public static readonly int[] VisitSpeaker = { ${VISIT.won.map(t => t[0]).join(', ')} };
	/// <summary>What is said when the guest is back: story lines VisitFirst + 2 * VisitTurns + turn. Then the exchanges
	/// side by side: exchange b is story lines BanterFirst + BanterFrom[b] .. BanterFirst + BanterFrom[b + 1], and
	/// BanterSpeaker says who has each of them.</summary>
	public const int BanterFirst = ${calm.length + CAST.length * (OWN_COUNT + PAIR_COUNT) + HOST_KINDS.reduce((n, h) => n + h[1], 0) + chat.length + GUARD_KINDS.reduce((n, h) => n + h[1], 0) + 2 * VISIT.won.length + VISIT.report.length}, BanterCount = ${VISIT.banter.length};
	public static readonly int[] BanterFrom = { ${VISIT.banter.reduce((from, b) => [...from, from[from.length - 1] + b.length], [0]).join(', ')} };
	public static readonly int[] BanterSpeaker = { ${VISIT.banter.flat().map(t => t[0]).join(', ')} };
	/// <summary>The couples (SyntyCouple; a script each, Set): set k's lines are story lines DuoFirst[k] on, and in the
	/// tables below DuoBase[k] on: DuoOpening[k] lines of the opening, then the DuoTalks[k] exchanges (exchange c is
	/// lines DuoFrom[DuoFromBase[k] + c] .. DuoFrom[DuoFromBase[k] + c + 1] after the opening), then DuoMind[k] lines
	/// for somebody listening, then DuoResume[k] that pick the talk up. Per line: who says it (0 the first of the two,
	/// 1 the second), the pause after it (seconds, besides the usual) and the beat it ends on (0: none).</summary>
	public const int DuoSets = ${COUPLES.length};
	public static readonly int[] DuoFirst = { ${pairs.map(p => p.first).join(', ')} };
	public static readonly int[] DuoBase = { ${pairs.map(p => p.base).join(', ')} };
	public static readonly int[] DuoOpening = { ${pairs.map(p => p.opening).join(', ')} };
	public static readonly int[] DuoTalks = { ${pairs.map(p => p.talks).join(', ')} };
	public static readonly int[] DuoMind = { ${pairs.map(p => p.mind).join(', ')} };
	public static readonly int[] DuoResume = { ${pairs.map(p => p.resume).join(', ')} };
	public static readonly int[] DuoFromBase = { ${pairs.map(p => p.fromBase).join(', ')} };
	public static readonly int[] DuoFrom = { ${pairs.flatMap(p => p.from).join(', ')} };
	public static readonly int[] DuoSpeaker = { ${pairs.flatMap(p => p.lines.map(l => l.who)).join(', ')} };
	public static readonly float[] DuoPause = { ${pairs.flatMap(p => p.lines.map(l => l.pause + 'f')).join(', ')} };
	public static readonly int[] DuoBeat = { ${pairs.flatMap(p => p.lines.map(l => l.beat)).join(', ')} };
	/// <summary>The blackjack table (SyntyBlackjack): story lines TableFirst + a kind's first + variant.</summary>
	public const int TableFirst = ${pairs.length ? pairs[pairs.length - 1].first + pairs[pairs.length - 1].lines.length : 0};
	public const int ${TABLE.kinds.map(([kind, , said], k) => { const name = 'Table' + kind[0].toUpperCase() + kind.slice(1); return `${name} = ${TABLE.kinds.slice(0, k).reduce((n, t) => n + t[2].length, 0)}, ${name}Count = ${said.length}`; }).join(', ')};
	public const int ReportTurns = ${VISIT.report.length};
	public static readonly int[] ReportSpeaker = { ${VISIT.report.map(t => t[0]).join(', ')} };
	public static readonly int[] ChatSpeaker = { ${chat.map(t => t.who).join(', ')} };
	public static readonly int[] ChatOf = { ${chat.map(t => t.of).join(', ')} };
	public static readonly string[] CastName = { ${CAST.map(c => quote(c.name)).join(', ')} };
	public static readonly int[] CastVoice = { ${CAST.map(c => VOICES.findIndex(v => v[0] === c.voice)).join(', ')} };
	public static readonly int[] Partner = { ${CAST.map(c => c.partner).join(', ')} };
	public static readonly int[] CalmSpeaker = { ${calm.map(t => t.who).join(', ')} };
	/// <summary>Whom turn n is said to (-1: whoever spoke before).</summary>
	public static readonly int[] CalmToward = { ${calm.map((t, n) => TOWARD[n]).join(', ')} };
	/// <summary>What turn n is said with (a SyntyActs act; -1: nothing) and how each of the cast stands.</summary>
	public static readonly int[] CalmAct = { ${calm.map((t, n) => actOf(ACT[n])).join(', ')} };
	/// <summary>What each of the cast does when the shooting starts: 0 runs, 1 joins the one they are close to, 2 stands.</summary>
	public static readonly int[] CastNerve = { ${CAST.map(c => ({ runs: 0, joins: 1, stands: 2 })[c.nerve]).join(', ')} };
	public static readonly int[] CastStance = { ${CAST.map(c => actOf(c.stance)).join(', ')} };
	public static readonly int[] CalmBreak = { ${calm.map(t => t.pause ? 1 : 0).join(', ')} };
	public const int FirstSound = ${others.length};
	/// <summary>The voices that are women's: bit v for voice v.</summary>
	public const int Feminine = ${CROWD.reduce((mask, v, k) => mask | (v[2] ? 1 << k : 0), 0)};
	/// <summary>The mouth tracks (ragdoll/voice-mouth.bin): texels a line and texels a second.</summary>
	public const int MouthSamples = ${COLUMNS};
	public const float MouthRate = ${STEP}f;
	/// <summary>The words of a situation's variants (the same for every voice), Text[situation * Variants + variant], then the story's.</summary>
	/// <summary>Seconds each line lasts: Seconds[line].</summary>
	public static readonly float[] Seconds = { ${seconds.map(s => s + 'f').join(', ')} };
}
`);
// the kitchen as tables (Code/SyntyKitchen.gs): the script's beats (the story, then the routines) and the jobs', a
// beat a verb, whom it is about, its argument, its seconds
{
  const VERBS = ['go', 'arrive', 'say', 'call', 'until', 'wait', 'face', 'do', 'work', 'take', 'put', 'on', 'bell', 'beat', 'hide', 'cook', 'patter', 'remark', 'mark', 'ready', 'unless', 'lift', 'set', 'home'];
  const item = key => { const i = ITEMS.findIndex(t => t[0] === key); if (i < 0) throw new Error('kitchen-shift: no item ' + key); return i; };
  const spot = name => { const i = SPOTS.indexOf(name); if (i < 0) throw new Error('kitchen-shift: no spot ' + name); return i; };
  const seat = key => { const k = CREW.findIndex(c => c.key === key); if (k < 0) throw new Error('kitchen-shift: nobody of the crew called ' + key); return k; };
  // anybody: the crew's seats, then the floor's (a guest speaks, turns and gestures: nothing else)
  const anybody = key => { const k = EVERYBODY.findIndex(c => c.key === key); if (k < 0) throw new Error('kitchen-shift: nobody called ' + key); return k; };
  const station = name => { const k = SHIFT_STATIONS.indexOf(name); if (k < 0) throw new Error('kitchen-shift: no station ' + name); return k; };
  if (ITEMS.length > 32 || SPOTS.length > 64 || SHIFT_STATIONS.length > 32) throw new Error('kitchen-shift: too many items, spots or stations');
  const groups = Object.keys(REMARKS), asides = patters();
  if (asides.length > 16) throw new Error('kitchen-shift: too many kinds of asides');
  let said = 0;
  const row = beat => {
    const [name, a, b, c] = beat, verb = VERBS.indexOf(name);
    if (verb < 0) throw new Error('kitchen-shift: no verb ' + name);
    let who = 0, arg = 0, secs = 0;
    if (name === 'go') { who = seat(a); arg = station(b); }
    else if (name === 'until') who = anybody(a);
    else if (name === 'arrive' || name === 'home') who = seat(a);
    else if (name === 'patter') { who = seat(a); arg = asides.findIndex(p => p[0] === a && p[1] === (b || '')); if (arg < 0) throw new Error(`kitchen-shift: ${a} has no asides${b ? ' of the kind ' + b : ''}`); }
    else if (name === 'say' || name === 'call') { who = anybody(a); arg = said++; }
    else if (name === 'wait') secs = a;
    else if (name === 'face') { who = anybody(a); arg = anybody(b); }
    else if (name === 'do') { who = anybody(a); arg = actOf(b); }
    else if (name === 'work') { who = seat(a); arg = SHIFT_WORK.indexOf(b) + 1; secs = c; if (arg < 1) throw new Error('kitchen-shift: no work ' + b); }
    else if (name === 'take') { who = seat(a); arg = item(b); }
    else if (name === 'put') { who = seat(a); arg = item(b) * 64 + spot(c); }
    else if (name === 'on') { who = seat(a); arg = item(b) * 64 + item(c); }
    else if (name === 'beat') arg = a;
    else if (name === 'hide' || name === 'cook' || name === 'ready') arg = item(a);
    else if (name === 'remark') { who = seat(a); arg = groups.indexOf(b); if (arg < 0) throw new Error('kitchen-shift: no remarks ' + b); }
    else if (name === 'unless') { arg = spot(a); secs = b; }
    else if (name === 'lift') { who = seat(a); arg = spot(b); secs = c; }
    else if (name === 'set') { who = seat(a); arg = spot(b); }
    return { verb, who, arg, secs };
  };
  const script = SCRIPT.map(part => part.map(row)), lines = said, rows = script.flat();
  const jobs = CREW.map(c => (JOBS[c.key] || []).map(beat => { const r = row(beat); if (r.who !== seat(c.key) && ['go', 'arrive', 'do', 'work', 'take', 'put', 'on', 'patter', 'remark', 'lift', 'set', 'home', 'face'].includes(beat[0])) throw new Error(`kitchen-shift: ${c.key}'s job has a beat of somebody else's`); return r; }));
  if (said !== lines) throw new Error('kitchen-shift: a job that speaks');
  const talks = [...SMALL, ...groups.flatMap(g => REMARKS[g])], from = lists => lists.reduce((f, l) => [...f, f[f.length - 1] + l.length], [0]);
  // the floor: the tables in the order the guests name them, each table's exchanges together
  const tables = [...new Set(GUESTS.map(g => g.table))], floor = tables.flatMap(t => TABLES.filter(x => x[0] === t));
  if (floor.length !== TABLES.length) throw new Error('kitchen-shift: table talk at a table nobody sits at');
  if (EVERYBODY.length > 18 || tables.length > 8) throw new Error('kitchen-shift: too many guests or tables');
  const first = (pairs.length ? pairs[pairs.length - 1].first + pairs[pairs.length - 1].lines.length : 0) + TABLE.kinds.reduce((n, t) => n + t[2].length, 0);
  const chop = c => CHOPS[c.key], washer = CREW.findIndex(c => (JOBS[c.key] || []).some(beat => beat[0] === 'set' && beat[2] === 'sink'));
  fs.writeFileSync(path.join(ROOT, 'Code', 'SyntyShift.gs'), `// Generated by tools/make-voices.mjs from tools/kitchen-shift.mjs. Do not edit.

/// <summary>
/// The upstairs kitchen (SyntyKitchen plays it). The script: Count beats in Parts parts (part p is the beats
/// PartFrom[p] .. PartFrom[p + 1]: the night's story first, then the routines), beat b's verb (${VERBS.map((v, k) => k + ' ' + v).join(', ')}), whom it is
/// about (a seat), its argument (a station, a line: story line First + it, a seat, an act, a job 1..${SHIFT_WORK.length}: ${SHIFT_WORK.join(', ')}; an item, an
/// item * 64 + a spot, an item * 64 + the item it is set on, a beat's number, a group of remarks, a spot) and its seconds (for unless: how many
/// beats; for lift: how many things). Stations, in order: ${SHIFT_STATIONS.join(', ')}.
/// </summary>
public static class SyntyShift
{
	public const int Count = ${rows.length}, First = ${first}, Lines = ${lines}, Stations = ${SHIFT_STATIONS.length}, Parts = ${script.length};
	public static readonly int[] PartFrom = { ${from(script).join(', ')} };
	public static readonly int[] Verb = { ${rows.map(r => r.verb).join(', ')} };
	public static readonly int[] Who = { ${rows.map(r => r.who).join(', ')} };
	public static readonly int[] Arg = { ${rows.map(r => r.arg).join(', ')} };
	public static readonly float[] Secs = { ${rows.map(r => r.secs + 'f').join(', ')} };
	/// <summary>What each is at when the script has nothing for them: seat s's job is the beats JobFrom[s] ..
	/// JobFrom[s + 1] of these (all of them about s), round and round.</summary>
	public static readonly int[] JobFrom = { ${from(jobs).join(', ')} };
	public static readonly int[] JobVerb = { ${jobs.flat().map(r => r.verb).join(', ')} };
	public static readonly int[] JobArg = { ${jobs.flat().map(r => r.arg).join(', ')} };
	public static readonly float[] JobSecs = { ${jobs.flat().map(r => r.secs + 'f').join(', ')} };
	/// <summary>What is said between them besides: Talks exchanges, exchange e the lines TalkFrom[e] .. TalkFrom[e + 1]
	/// (line SmallFirst + it, said by seat TalkSpeaker[it]). The first SmallCount are what the kitchen says to itself
	/// in a lull; after them the chef's remarks, group g the exchanges RemarkFrom[g] .. RemarkFrom[g + 1].</summary>
	public const int SmallFirst = ${lines}, SmallCount = ${SMALL.length}, Talks = ${talks.length}, Remarks = ${groups.length};
	public static readonly int[] TalkFrom = { ${from(talks).join(', ')} };
	public static readonly int[] TalkSpeaker = { ${talks.flat().map(t => seat(t[0])).join(', ')} };
	public static readonly int[] RemarkFrom = { ${from(groups.map(g => REMARKS[g])).map(n => n + SMALL.length).join(', ')} };
	/// <summary>The asides, by kind (${asides.map(p => p[0] + (p[1] ? ' ' + p[1] : '')).join(', ')}): kind k has the lines PatterFirst + PatterFrom[k] ..
	/// PatterFirst + PatterFrom[k + 1] (a patter beat's argument is the kind).</summary>
	public const int PatterFirst = ${lines + talks.flat().length};
	public static readonly int[] PatterFrom = { ${from(asides.map(p => p[2])).join(', ')} };
	/// <summary>The floor: Guests of them (${GUESTS.map(g => g.key).join(', ')}; guest g is seat ${CREW.length} + g), the table each sits at (${tables.join(', ')}:
	/// GuestTable, and the station a server stands at for it: TableStation) and the spot their plate is set at. What
	/// the tables say among themselves: FloorTalks exchanges, exchange e the lines FloorFrom[e] .. FloorFrom[e + 1] (line
	/// FloorFirst + it, said by seat FloorSpeaker[it]); table t's are the exchanges TableFrom[t] .. TableFrom[t + 1], and
	/// exchange e may be had once the story has come to its beat FloorAfter[e].</summary>
	public const int Guests = ${GUESTS.length}, Tables = ${tables.length}, FloorFirst = ${lines + talks.flat().length + asides.reduce((n, p) => n + p[2].length, 0)}, FloorTalks = ${floor.length};
	public static readonly int[] GuestTable = { ${GUESTS.map(g => tables.indexOf(g.table)).join(', ')} };
	public static readonly int[] GuestSpot = { ${GUESTS.map(g => spot(g.spot)).join(', ')} };
	public static readonly int[] TableStation = { ${tables.map(t => station(t)).join(', ')} };
	public static readonly int[] TableFrom = { ${from(tables.map(t => floor.filter(x => x[0] === t))).join(', ')} };
	public static readonly int[] FloorFrom = { ${from(floor.map(x => x[2])).join(', ')} };
	public static readonly int[] FloorAfter = { ${floor.map(x => x[1]).join(', ')} };
	public static readonly int[] FloorSpeaker = { ${floor.flatMap(x => x[2].map(l => anybody(l[0]))).join(', ')} };
	/// <summary>The things: Items of them (${ITEMS.map(t => t[0]).join(', ')}), where each begins (a spot; -1: nowhere, in the
	/// fridge or a crate), how far above its own foot what is set on it lies, whether it is to eat, and whose job's it is
	/// (0: the script's; else the seat + 1). The spots, in order: ${SPOTS.join(', ')}.</summary>
	public const int Items = ${ITEMS.length}, Spots = ${SPOTS.length}, SpotDirty = ${spot('dirty')}, SpotSink = ${spot('sink')}, SpotMicro = ${spot('micro')};
	public const int SpotGrill = ${spot('grill_a')}, GrillSpots = ${SPOTS.filter(n => n.startsWith('grill_')).length}, SpotStove = ${spot('stove_a')}, StoveSpots = ${SPOTS.filter(n => n.startsWith('stove_')).length};
	public static readonly int[] ItemStart = { ${ITEMS.map(t => t[2] ? spot(t[2]) : -1).join(', ')} };
	public static readonly float[] ItemRise = { ${ITEMS.map(t => t[1] === 'plate' ? '0.022f' : '0f').join(', ')} };
	public static readonly int[] ItemFood = { ${ITEMS.map(t => t[1] === 'fish' || t[1] === 'steak' ? 1 : 0).join(', ')} };
	public static readonly int[] ItemJob = { ${ITEMS.map(t => t[3] ? seat(t[3]) + 1 : 0).join(', ')} };
	/// <summary>A job's thing that lies where it was laid when its job is dropped (a menu left on a table): the others go back where they begin.</summary>
	public static readonly int[] ItemStays = { ${ITEMS.map(t => t[1] === 'menu' ? 1 : 0).join(', ')} };
	/// <summary>Who chops: what lies on seat s's board to be cut (-1: they do not chop) and at which spot. And who
	/// washes up (what they leave in the sink when called away goes back on the dirty pile).</summary>
	public static readonly int[] ChopItem = { ${CREW.map(c => chop(c) ? item(chop(c)[0]) : -1).join(', ')} };
	public static readonly int[] ChopSpot = { ${CREW.map(c => chop(c) ? spot(chop(c)[1]) : -1).join(', ')} };
	public const int Washer = ${washer};
}
`);
  console.log(`the kitchen: ${rows.length} beats in ${script.length} parts, ${jobs.flat().length} of jobs, ${lines} + ${talks.flat().length} + ${asides.reduce((n, p) => n + p[2].length, 0)} lines`);
}
// the poker night as tables (Code/SyntyPoker.gs): a beat a verb, the chair it is about, its argument, its seconds
{
  const VERBS = ['hand', 'ante', 'say', 'wait', 'peek', 'bet', 'all', 'check', 'fold', 'flop', 'turn', 'river', 'show', 'win', 'do'];
  const chair = key => { const c = POKER_CHAIRS.indexOf(key); if (c < 0) throw new Error('poker-night: no chair for ' + key); return c; };
  const sits = POKER_CHAIRS.map(key => POKER.some(p => p.key === key));
  // the dealer's is the last chair: it has no cards and no chips; the cards go round the others in their order
  const house = POKER_CHAIRS.length - 1, plays = POKER_CHAIRS.map((key, s) => s !== house);
  if (!POKER.find(p => p.key === POKER_CHAIRS[house])?.house || POKER.some(p => p.house && p.key !== POKER_CHAIRS[house])) throw new Error('poker-night: the last chair is the dealer\'s, and only that one');
  const hands = [], rows = [];
  let said = 0, now = null;
  const stack = POKER_CHAIRS.map((_, s) => plays[s] ? STAKE : 0), out = POKER_CHAIRS.map(() => 0);
  let pot = 0;
  const gathered = () => { pot += out.reduce((a, b) => a + b, 0); out.fill(0); };
  NIGHT.forEach((beat, k) => {
    const [name, a, b, c] = beat, verb = VERBS.indexOf(name), fail = why => { throw new Error(`poker-night: beat ${k} (${beat.slice(0, 2).join(' ')}): ${why}`); };
    if (verb < 0) fail('no such verb');
    let who = 0, arg = 0, secs = 0;
    if (name === 'hand') {
      who = house; arg = hands.length;
      const holes = POKER_CHAIRS.slice(0, house).map(key => { if (!a[key] || a[key].length !== 2) fail('no two cards for ' + key); return a[key].map(pokerCard); }), board = b.map(pokerCard);
      if (board.length !== 5 || new Set([...holes.flat(), ...board]).size !== house * 2 + 5) fail('a card twice, or not five on the board');
      gathered();
      now = { holes, board, shown: 0, folded: POKER_CHAIRS.map(() => false), up: POKER_CHAIRS.map(() => false) };
      hands.push(now);
    }
    else if (name === 'ante') POKER_CHAIRS.forEach((_, s) => { if (sits[s] && plays[s]) { stack[s] -= 1; out[s] += 1; } });
    else if (name === 'say') { who = chair(a); if (!sits[who]) fail('the empty chair does not speak'); arg = said++; }
    else if (name === 'wait') secs = a;
    else if (name === 'do') { who = chair(a); arg = actOf(b); }
    else if (name === 'flop' || name === 'turn' || name === 'river') { if (!now || now.shown !== (name === 'flop' ? 0 : name === 'turn' ? 3 : 4)) fail('out of turn'); now.shown += name === 'flop' ? 3 : 1; gathered(); }
    else {
      who = chair(a);
      if (!now) fail('no hand has been dealt');
      if (!plays[who]) fail('the dealer has no hand');
      if (name === 'bet') { arg = b; if (!sits[who] || now.folded[who] || b > stack[who]) fail('cannot bet that'); stack[who] -= b; out[who] += b; }
      else if (name === 'all') { if (!sits[who] || now.folded[who]) fail('cannot'); out[who] += stack[who]; stack[who] = 0; }
      else if (name === 'fold') { if (now.folded[who]) fail('folded already'); now.folded[who] = true; }
      else if (name === 'show') now.up[who] = true;
      else if (name === 'win') {
        if (now.folded[who]) fail('they folded');
        // at a showdown whoever takes it has the best of what was shown and not thrown away
        const live = POKER_CHAIRS.map((_, s) => s).filter(s => sits[s] && plays[s] && !now.folded[s]);
        if (live.length > 1) {
          if (now.shown !== 5) fail('more than one left and the board is not out');
          const value = s => worth([...now.holes[s], ...now.board]), better = (x, y) => { for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0); return false; };
          for (const s of live) if (s !== who && !better(value(who), value(s))) fail(`${POKER_CHAIRS[s]} has as good a hand`);
        }
        gathered(); stack[who] += pot; pot = 0;
      }
    }
    if (stack.some(s => s < 0)) fail('somebody has less than nothing');
    rows.push({ verb, who, arg, secs });
  });
  const talked = talkLines().length, first = story.length - said - talked - ROAMER_KINDS.reduce((n, h) => n + h[1], 0);
  // the table played for real: where chair c's ways of saying kind k begin (after the night's lines) and how many there are
  const talkAt = [], talkCount = [];
  { let at = said; POKER_CHAIRS.forEach(key => TALK_KINDS.forEach(kind => { const n = (TALK[key]?.[kind] || []).length; talkAt.push(n ? at : -1); talkCount.push(n); at += n; })); }
  if (said + talked !== story.filter(l => l.who <= -300 && l.who > -400).length) throw new Error('poker-night: the lines and the beats do not agree');
  fs.writeFileSync(path.join(ROOT, 'Code', 'SyntyPokerNight.gs'), `// Generated by tools/make-voices.mjs from tools/poker-night.mjs. Do not edit.

/// <summary>
/// The private poker game's night (SyntyPoker plays it): Count beats, beat b's verb (${VERBS.map((v, k) => k + ' ' + v).join(', ')}), the
/// chair it is about (${POKER_CHAIRS.join(', ')}: the last is the dealer's), its argument (a hand's number, a line: story line First + it,
/// dollars, an act) and its seconds. Hand h's cards: place c's two are Holes[h * ${house * 2} + c * 2] and the one after, the
/// board's five Board[h * 5] on. Every place begins a night with Stake dollars. When the table is played for real, what
/// there is to say (${TALK_KINDS.map((k, n) => n + ' ' + k).join(', ')}): chair c's ways of
/// saying kind k are TalkCount[c * Kinds + k] lines from story line First + TalkAt[c * Kinds + k] (none: -1).
/// </summary>
public static class SyntyPokerNight
{
	public const int Count = ${rows.length}, First = ${first}, Lines = ${said}, Hands = ${hands.length}, Stake = ${STAKE}, Kinds = ${TALK_KINDS.length};
	public static readonly int[] Verb = { ${rows.map(r => r.verb).join(', ')} };
	public static readonly int[] Who = { ${rows.map(r => r.who).join(', ')} };
	public static readonly int[] Arg = { ${rows.map(r => r.arg).join(', ')} };
	public static readonly float[] Secs = { ${rows.map(r => r.secs + 'f').join(', ')} };
	public static readonly int[] Holes = { ${hands.flatMap(h => h.holes.flat()).join(', ')} };
	public static readonly int[] Board = { ${hands.flatMap(h => h.board).join(', ')} };
	public static readonly int[] TalkAt = { ${talkAt.join(', ')} };
	public static readonly int[] TalkCount = { ${talkCount.join(', ')} };
}
`);
  console.log(`the poker night: ${rows.length} beats, ${hands.length} hands, ${said} lines; they end with ${POKER_CHAIRS.map((key, s) => key + ' ' + stack[s]).join(', ')}`);
}
console.log(`${files.length} lines, ${VOICES.length} voices; sounds ${others.length}..${others.length + files.length - 1}; longest ${Math.max(...seconds)} s`);
