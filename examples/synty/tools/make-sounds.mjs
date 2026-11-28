// make-sounds.mjs — the small sounds of people and things (footsteps, a thing picked up and put down, things knocking
// into each other), made with ElevenLabs' sound generation and cut into single sounds:
//   sounds/fx/<name>_<n>.wav   44.1 kHz mono 16 bit, one event each
//   Code/SyntySounds.gs        where each set is in project.json's sounds, and how many it has
// and listed in project.json's sounds before the voices (tools/make-voices.mjs keeps the voices last).
//
// A generated clip is several seconds of the thing happening again and again (steps, knocks). It is cut where the
// loudness rises out of a quiet stretch; each cut is one event: a few hundredths of a second before the rise to where
// it has died away, faded at both ends, and made as loud as the others of its set. A set already on disk is not asked
// for again; the key (ELEVEN_KEY_FILE) is only needed for a new one.
//   ELEVEN_KEY_FILE=... node examples/synty/tools/make-sounds.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const FFMPEG = path.join(ROOT, '..', '..', '.toolchain', 'ffmpeg', 'bin', 'ffmpeg.exe');
const RATE = 44100;

// [set, how many events to keep, the longest an event may be (s), seconds to generate, what to ask for]
// (0 events: the clip whole, its silence trimmed: a jingle, a riser, anything that is one sound all the way through)
const SETS = [
  // (a seventh, "alike": the set is one walk, so its sounds are all of one clip, made as a loop (the same shoe on the
  // same floor from its first step to its last), and of that clip's events only those that are the same sound again
  // (alike(), below): a step unlike the others is heard as another shoe, so the set is as many as were alike, up to
  // the count here. Each is cut whole, with the scuff after its knock.)
  ['step', 6, 0.4, 22, 'Very quiet, gentle footsteps of one person walking slowly indoors in soft-soled shoes on a carpeted floor: subtle dull muffled pats, barely there, every step the same, evenly spaced separate steps, clean studio recording, close and dry, no reverb, no hiss, no background noise, no scuffing, no squeaks, no clicks, no other sounds', 'alike'],
  ['pickup', 1, 0.45, 2, 'A hand quickly grabbing a small object off a wooden table: one short soft scrape and lift, a single sound, close and dry'],
  ['putdown', 1, 0.45, 2, 'A small object set down on a wooden table: one single soft knock, close and dry, nothing else'],
  ['hit', 4, 0.5, 6, 'A small hard plastic object knocked against a tiled floor, single separate knocks with a pause between each, close and dry, no reverb'],
  // a slot machine (Palm Island's PalmCasino): the pull, a reel's stop, a win, a loss, the reels' ticking, a button
  // The sounds are the reward: the pull is heavy, every reel lands with weight, a reel that matches the ones before
  // it rings (higher each time), two alike raise a riser under the rest, and a win is paid in sound first: a jingle, a
  // fanfare or the whole house, then the coins counted out one by one.
  ['slotspin', 0, 1.2, 2, 'A heavy satisfying slot machine lever pull: a deep mechanical ker-chunk followed by reels whirring up to speed, punchy, close, no music, no voice'],
  ['slotstop', 3, 0.3, 5, 'A mechanical slot machine reel stopping: single short heavy solid clunks with a pause between each, punchy, close and dry, no reverb, no music'],
  ['slotding', 0, 0.8, 2, 'One single bright sparkling casino bell ding, a clear high chime with a short shimmering tail, nothing else'],
  ['slotriser', 0, 2.4, 3, 'A casino slot machine anticipation riser: a shimmering tone and fast ticking that rise steadily in pitch and intensity for two seconds, building suspense, no resolution, no voice'],
  ['slotwin', 0, 2.4, 3, 'A slot machine win: a bright, joyful, bouncy arcade victory jingle with sparkling chimes, two seconds, triumphant ending, no voice'],
  ['slotbig', 0, 4, 4, 'A slot machine big win: an exciting triumphant fanfare with ringing bells, sparkling chimes and a cascade of coins pouring into a metal tray, four seconds, euphoric, no voice'],
  ['slotjackpot', 0, 6, 6, 'A slot machine jackpot: wild celebration, loud ringing bells, a rising siren, a huge triumphant fanfare and an endless shower of coins crashing into a metal tray, six seconds, ecstatic, no voice'],
  ['slotcoin', 3, 0.16, 5, 'Single shiny metal coins dropping one at a time into a metal tray, bright clear clinks with a pause between each, close and dry'],
  ['slotlose', 0, 0.7, 2, 'A slot machine losing spin: one short soft gentle descending two-note electronic blip, quiet and brief, nothing else'],
  ['slottick', 2, 0.08, 4, 'Slow separate single crisp mechanical clicks of a ratchet wheel, one click every second, close and dry'],
  ['click', 0, 0.15, 2, 'One single crisp satisfying plastic arcade button click, close and dry, nothing else'],
  // a door (Palm Island's PalmDoor): its latch as it comes open, shut again, its hinge as it swings
  // (a new building's doors: well hung, oiled, on soft seals. No hinge is heard.)
  ['dooropen', 2, 0.3, 5, 'A modern office door lever handle pressed down: single soft muted latch clicks, short and clean, with a pause between each, new well-oiled hardware, no creak, no squeak, no rattle, close and dry, no reverb, nothing else'],
  ['doorclose', 2, 1.0, 8, 'A modern interior door shut gently, twice, two seconds apart: each time one short soft low thud of the door meeting its rubber seal and a small latch click, then silence, no creak, no squeak, no rattle, close and dry, no reverb, nothing else'],
  // the backpack (Code/SyntyInventory.gsx): opened, a thing taken up and put in its place, a round pressed into a
  // magazine, a magazine pushed home, something eaten, drunk or injected
  ['packopen', 0, 0.9, 2, 'A canvas backpack being opened: one short zipper pull and a rustle of fabric, close and dry, nothing else'],
  ['packtake', 0, 0.45, 2, 'A small piece of gear picked up out of a canvas bag: one short soft rustle with a light metallic clink, half a second, close and dry, nothing else'],
  ['packput', 0, 0.45, 2, 'A small piece of gear set down into a canvas bag: one short soft padded thud, half a second, close and dry, nothing else'],
  ['packround', 3, 0.16, 5, 'Single pistol cartridges pressed into a magazine one at a time: short crisp metallic clicks with a pause between each, close and dry'],
  ['packmag', 0, 0.5, 2, 'A pistol magazine pushed into the grip until it locks: one solid metallic click, close and dry, nothing else'],
  ['packuse', 0, 0.8, 2, 'A small paper and plastic wrapper torn open quickly, close and dry, nothing else'],
  // (a seventh, "loop": one clip made as a loop, its end faded over its beginning so that it comes round without a seam)
  ['aquarium', 0, 8, 8, 'A large indoor aquarium: a soft steady stream of small bubbles and a gentle trickle of water with a low quiet filter hum, calm, constant, no music, no voices', 'loop'],
  // a note counter (Code/SyntyCounter.gs): its run, a loop, and the beep it stops with
  ['notecount', 0, 4, 4, 'A banknote counting machine running: a fast steady mechanical flutter of paper notes riffling through rollers with a soft motor whirr, constant, close and dry, no beeps, no voices', 'loop'],
  ['notebeep', 0, 0.35, 2, 'One short soft electronic double beep of an office machine finishing, close and dry, nothing else'],
  // a kitchen at work (Code/SyntyKitchen.gs): a knife on a board, a sink running, a microwave humming (loops), a plate taken up
  ['kchop', 0, 4, 4, 'A chef chopping vegetables on a wooden board with a kitchen knife: steady quick even chops, close and dry, no voices, no music', 'loop'],
  ['kwash', 0, 5, 5, 'Washing dishes in a steel kitchen sink: steady running tap water with soft clinks of plates, constant, no voices, no music', 'loop'],
  ['kheat', 0, 4, 4, 'A microwave oven running: a steady low electrical hum with a faint fan, constant, no beeps, no voices', 'loop'],
  ['ksizzle', 0, 5, 5, 'Fish and meat frying on a hot flat-top grill: a steady crackling sizzle of fat, constant, close and dry, no voices, no music', 'loop'],
  ['kstove', 0, 5, 5, 'A gas stove burner roaring steadily under a frying pan with a gentle sizzle of butter, constant, close and dry, no voices, no music', 'loop'],
  ['kignite', 0, 0.9, 2, 'A gas stove burner lit: two quick igniter clicks and a soft whoomp of flame catching, close and dry, nothing else'],
  ['kfridge', 0, 1.2, 2, 'A kitchen refrigerator door pulled open with its rubber seal and a soft rattle of bottles, then pushed shut with a low thump, close and dry, no voices, nothing else'],
  ['kmicro', 0, 0.8, 2, 'A microwave oven door clicked shut with one plastic clunk followed by two short button beeps, close and dry, nothing else'],
  ['kplate', 2, 0.3, 5, 'Single ceramic dinner plates picked up off a steel counter: short clear clinks with a pause between each, close and dry'],
  ['thud', 3, 0.6, 6, 'One heavy dull thud of a wooden chair leg hitting a floor, then silence, then the same thud again, four thuds two seconds apart, close and dry, no reverb, no scraping'],
  // a body dragged across a floor (Code/RagdollPlay.gs)
  ['drag', 0, 4, 4, 'A heavy limp body in clothes being dragged slowly across a smooth hard floor: a steady low scraping rustle of fabric and shoes sliding, constant, close and dry, no footsteps, no voices, no music', 'loop'],
  // a locked door tried (Palm Island's Code/PalmDoor.gs)
  ['locked', 0, 0.8, 1, 'A locked steel gate tried once: the handle pressed down and the gate rattling twice against its lock, short metallic clunks, close and dry, no reverb, no other sounds'],
  // the pistol with a suppressor on it (Code/SyntyGun.gs)
  ['silenced', 0, 0.45, 1, 'One single gunshot from a suppressed Glock 9mm pistol with a silencer fitted: a short dull muffled thump with the metallic clack of the slide cycling, close, dry, no echo, no reverb, no other sounds'],
  // somebody who roams (Code/SyntyRoamer.gs): the toilet, the tap, the coffee machine
  ['plop', 2, 0.7, 8, 'Four separate loud single plops, each a stone dropped into deep water in a toilet bowl, two seconds of silence between plops, a short deep wet plunk each, close and dry, no reverb, no other sounds'],
  ['flush', 0, 5, 5, 'A toilet flushing once in a small tiled washroom: the lever, the rush of water, the bowl refilling'],
  ['tap', 0, 4.5, 5, 'A bathroom tap turned on, water running into a ceramic basin while hands are washed under it, then the tap turned off, close'],
  ['brew', 0, 5.5, 6, 'A small office coffee machine making one cup: the pump humming, coffee pouring into a ceramic cup, the last drips, close and dry'],
  // (nothing plays these yet: thin hard knocks out of a walk made for the step once, kept for a walk in heels)
  ['heel', 4, 0.32, 12, 'Footsteps of one person walking at a steady pace on a hard tile floor in high heels, every step the same, evenly spaced sharp distinct knocks, close and dry, no reverb, no other sounds', 'alike'],
];

let secret = null;
const apiKey = () => {
  if (secret) return secret;
  const keyFile = process.env.ELEVEN_KEY_FILE;
  if (!keyFile || !fs.existsSync(keyFile)) throw new Error('a sound is new: set ELEVEN_KEY_FILE to the file holding the ElevenLabs API key');
  return secret = fs.readFileSync(keyFile, 'utf8').trim();
};
async function generate(text, seconds, loop = false) {
  const r = await fetch('https://api.elevenlabs.io/v1/sound-generation', { method: 'POST', headers: { 'xi-api-key': apiKey(), 'content-type': 'application/json' },
    body: JSON.stringify({ text, duration_seconds: seconds, prompt_influence: 0.6, ...(loop ? { loop: true } : {}) }) });
  if (!r.ok) throw new Error(`ElevenLabs ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return execFileSync(FFMPEG, ['-loglevel', 'error', '-i', 'pipe:0', '-f', 's16le', '-ac', '1', '-ar', String(RATE), 'pipe:1'], { input: Buffer.from(await r.arrayBuffer()), maxBuffer: 64 << 20 });
}
function wav(samples) {
  const pcm = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i++) pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), i * 2);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + pcm.length, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(RATE, 24); head.writeUInt32LE(RATE * 2, 28);
  head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([head, pcm]);
}
/** A clip whole: its silence trimmed from both ends, faded, levelled; no longer than longest. */
function whole(pcm, longest) {
  const n = pcm.length >> 1;
  let peak = 0;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(pcm.readInt16LE(i * 2)));
  let a = 0, b = n - 1;
  while (a < n && Math.abs(pcm.readInt16LE(a * 2)) < peak * 0.03) a++;
  while (b > a && Math.abs(pcm.readInt16LE(b * 2)) < peak * 0.03) b--;
  b = Math.min(b + (RATE * 0.05 | 0), n - 1, a + (longest * RATE | 0));
  const samples = new Float32Array(Math.max(b - a + 1, 1)), fade = RATE * 0.08 | 0;
  for (let i = 0; i < samples.length; i++) samples[i] = pcm.readInt16LE((a + i) * 2) / (peak || 1) * 0.85 * Math.min(1, i / 200, (samples.length - 1 - i) / fade);
  return [{ samples, loud: 1 }];
}
/** The single events of a clip, loudest first: each from just before its rise to where it has died away (whole: to
 *  where it has been all but silent for 40 ms: a step keeps the scuff of the sole after its knock, and without that
 *  it is a tick). */
function events(pcm, longest, whole = false) {
  const n = pcm.length >> 1, hop = RATE / 200 | 0, env = [];
  for (let f = 0; f * hop < n; f++) { let s = 0; const end = Math.min(n, (f + 1) * hop); for (let i = f * hop; i < end; i++) { const v = pcm.readInt16LE(i * 2) / 32768; s += v * v; } env.push(Math.sqrt(s / hop)); }
  const peak = Math.max(...env), out = [];
  let quiet = 99;
  // (a clip that begins with its sound has it rise out of the quiet before the clip)
  for (let f = 0; f < env.length; f++) {
    if (env[f] > peak * 0.25 && (f === 0 || env[f - 1] <= peak * 0.25) && quiet > 14) {
      let end = f, still = 0;
      while (end < env.length - 1 && end - f < longest * 200) {
        if (whole) { still = env[end] < peak * 0.012 ? still + 1 : 0; if (still >= 8 && end - f > 16) { end -= 5; break; } }
        else if (env[end] < peak * 0.03 && end - f > 8) break;
        end++;
      }
      const a = Math.max(0, (f - 3) * hop), b = Math.min(n, end * hop), samples = new Float32Array(b - a);
      let loud = 0;
      for (let i = a; i < b; i++) { samples[i - a] = pcm.readInt16LE(i * 2) / 32768; loud = Math.max(loud, Math.abs(samples[i - a])); }
      const fadeIn = RATE * 0.004 | 0, fadeOut = Math.min(samples.length, RATE * 0.05 | 0);
      for (let i = 0; i < samples.length; i++) samples[i] *= Math.min(1, i / fadeIn, (samples.length - 1 - i) / fadeOut) * (0.8 / (loud || 1));
      out.push({ samples, loud, cut: end - f >= longest * 200 });
    }
    quiet = env[f] < peak * 0.1 ? quiet + 1 : 0;
  }
  return out.sort((x, y) => y.loud - x.loud);
}

// ---- what a sound is like to the ear, to tell the sounds of a set from one another
const BANDS = [0, 150, 300, 600, 1200, 2400, 4800, 9600, 22050];
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
  for (let len = 2; len <= n; len <<= 1) {
    const turn = -2 * Math.PI / len, wr = Math.cos(turn), wi = Math.sin(turn);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2, vr = re[b] * cr - im[b] * ci, vi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - vr; im[b] = im[a] - vi; re[a] += vr; im[a] += vi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
}
/** A sound's shape: how much of it is in each of eight bands (dB of the whole; nothing counts under -45), how bright
 *  (its centroid, six to the octave), how long (eight to the doubling) and how early its weight comes. */
function shape(samples) {
  const N = 16384, re = new Float64Array(N), im = new Float64Array(N);
  for (let i = 0; i < Math.min(samples.length, N); i++) re[i] = samples[i];
  fft(re, im);
  const bands = new Array(BANDS.length - 1).fill(0);
  let total = 0, centre = 0;
  for (let k = 1; k < N / 2; k++) { const f = k * RATE / N, p = re[k] * re[k] + im[k] * im[k]; total += p; centre += p * f; bands[BANDS.findIndex((edge, i) => i > 0 && f < edge) - 1] += p; }
  let all = 0, middle = 0;
  for (let i = 0; i < samples.length; i++) { const p = samples[i] * samples[i]; all += p; middle += p * i; }
  return [...bands.map(b => Math.max(10 * Math.log10(b / (total || 1) + 1e-12), -45)), Math.log2(centre / (total || 1)) * 6, Math.log2(samples.length / RATE) * 8, middle / (all || 1) / samples.length * 20];
}
/** How far two shapes are apart, on the whole. Measured on sounds the ear had judged: under 2 it is the same sound
 *  again (two steps of one shoe), 3 to 5 the same kind of sound, over 6 another sound. */
const apart = (a, b) => Math.hypot(...a.map((v, k) => v - b[k])) / Math.sqrt(a.length);
/** Of one clip's events, those most like each other: the count of them nearest one another (the tightest such set),
 *  and from that set whichever is furthest from another is taken out until no two are more than `within` apart,
 *  though never below `least`: what is unlike the rest is left out and not made up for. Levelled to one loudness;
 *  wide is how far apart the two least alike of them still are. */
function alike(found, count, within = 2, least = 4) {
  const full = found.filter(e => !e.cut);
  if (full.length < count) return null;
  const is = full.map(e => shape(e.samples)), furthest = (a, set) => Math.max(...set.map(b => apart(is[a], is[b]))), widest = set => Math.max(...set.map(a => furthest(a, set)));
  let best = null;
  for (let middle = 0; middle < full.length; middle++) {
    const set = full.map((_, i) => i).sort((a, b) => apart(is[middle], is[a]) - apart(is[middle], is[b])).slice(0, count), wide = widest(set);
    if (!best || wide < best.wide) best = { set, wide };
  }
  let set = best.set;
  while (set.length > least && widest(set) > within) { const odd = set.reduce((a, b) => furthest(a, set) >= furthest(b, set) ? a : b); set = set.filter(i => i !== odd); }
  const kept = set.map(i => { const s = full[i].samples; return { samples: s, loud: full[i].loud, rms: Math.sqrt(s.reduce((t, v) => t + v * v, 0) / s.length), seconds: s.length / RATE, bright: 2 ** (is[i][8] / 6) }; });
  const level = kept.map(e => e.rms).sort((a, b) => a - b)[kept.length >> 1];
  for (const e of kept) { const gain = Math.min(level / e.rms, 0.95 / 0.8); for (let i = 0; i < e.samples.length; i++) e.samples[i] *= gain; }
  return { kept, wide: widest(set), of: full.length };
}

/** A step made quiet and clean: nothing above about 4 kHz (twice through a one-pole low-pass), what is left of the
 *  recording's noise between and after the sound pressed down (it follows the sound's own loudness: under a tenth of
 *  its peak it fades with the square of what is there), a longer way out, and a level well under the other sounds'. */
function soft(event) {
  const from = event.samples, n = from.length, samples = new Float32Array(n), keep = Math.exp(-2 * Math.PI * 4000 / RATE);
  let one = 0, two = 0, peak = 0;
  for (let i = 0; i < n; i++) { one += (from[i] - one) * (1 - keep); two += (one - two) * (1 - keep); samples[i] = two; peak = Math.max(peak, Math.abs(two)); }
  let level = 0;
  const fall = Math.exp(-1 / (RATE * 0.012)), out = Math.min(n, RATE * 0.12 | 0);
  for (let i = 0; i < n; i++) {
    level = Math.max(Math.abs(samples[i]), level * fall);
    const open = Math.min(1, level / (peak * 0.1 || 1));
    samples[i] *= open * open * Math.min(1, (n - 1 - i) / out) * (0.5 / (peak || 1));
  }
  return { ...event, samples };
}

fs.mkdirSync(path.join(ROOT, 'sounds', 'fx'), { recursive: true });
const listed = [], sets = [];
for (const [name, count, longest, seconds, text, how] of SETS) {
  const made = k => `sounds/fx/${name}_${k + 1}.wav`, there = k => fs.existsSync(path.join(ROOT, made(k)));
  // (a walk's set is as many as were alike: what is on disk is the set, from two up)
  let size = count || 1;
  if (how === 'alike') { let have = 0; while (there(have)) have++; if (have >= 2) size = have; }
  let files = Array.from({ length: size }, (_, k) => made(k));
  if (!files.every((_, k) => there(k))) {
    let found = [];
    // a clip may hold fewer than are wanted: the events of up to four clips are pooled, the loudest kept
    if (how === 'alike') {
      // the best of four walks: the one with the most steps alike, and of those the one whose steps are nearest
      let best = null;
      for (let attempt = 0; attempt < 4; attempt++) {
        const walk = alike(events(await generate(text, seconds, true), longest, true), count);
        const middle = list => [...list].sort((a, b) => a - b)[list.length >> 1];
        console.log(`${name}: walk ${attempt + 1}: ${walk ? `${walk.kept.length} of ${walk.of} steps alike (the two least alike ${walk.wide.toFixed(2)} apart), ${middle(walk.kept.map(e => e.seconds)).toFixed(2)} s long, bright about ${Math.round(middle(walk.kept.map(e => e.bright)))} Hz` : 'too few whole steps'}`);
        if (walk && (!best || walk.kept.length > best.kept.length || (walk.kept.length === best.kept.length && walk.wide < best.wide))) best = walk;
      }
      if (!best) throw new Error(`${name}: no walk had ${count} whole steps`);
      found = best.kept.map(soft);
      files = found.map((_, k) => made(k));
      for (let k = found.length; there(k); k++) fs.rmSync(path.join(ROOT, made(k)));
    }
    else if (how === 'loop') {
      const pcm = await generate(text, seconds, true), n = pcm.length >> 1, over = RATE * 0.7 | 0, samples = new Float32Array(n - over);
      let peak = 0;
      for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(pcm.readInt16LE(i * 2)));
      // the last of it lies under the first, the one fading as the other comes (equal power): the end meets the beginning
      for (let i = 0; i < samples.length; i++) {
        const now = pcm.readInt16LE(i * 2) / (peak || 1);
        if (i < over) { const t = i / over * Math.PI / 2; samples[i] = (now * Math.sin(t) + pcm.readInt16LE((n - over + i) * 2) / (peak || 1) * Math.cos(t)) * 0.7; }
        else samples[i] = now * 0.7;
      }
      found = [{ samples, loud: 1 }];
      console.log(`${name}: a loop of ${(samples.length / RATE).toFixed(2)} s`);
    }
    else if (!count) { found = whole(await generate(text, seconds), longest); console.log(`${name}: ${(found[0].samples.length / RATE).toFixed(2)} s`); }
    for (let attempt = 0; attempt < 4 && found.length < files.length; attempt++) { found = [...found, ...events(await generate(text, seconds), longest)].sort((x, y) => y.loud - x.loud); console.log(`${name}: ${found.length} events so far (want ${count})`); }
    if (found.length < files.length) throw new Error(`${name}: only ${found.length} single sounds came out of four clips`);
    files.forEach((f, k) => fs.writeFileSync(path.join(ROOT, f), wav(found[k].samples)));
  }
  sets.push({ name, count: files.length, first: listed.length });
  listed.push(...files);
}

const manifest = path.join(ROOT, 'project.json'), project = JSON.parse(fs.readFileSync(manifest, 'utf8'));
const sounds = project.sgpu.events.sounds, plain = sounds.filter(s => !s.startsWith('sounds/voice/') && !s.startsWith('sounds/fx/')), voices = sounds.filter(s => s.startsWith('sounds/voice/'));
project.sgpu.events.sounds = [...plain, ...listed, ...voices];
fs.writeFileSync(manifest, JSON.stringify(project, null, 2) + '\n');

const title = name => name[0].toUpperCase() + name.slice(1);
fs.writeFileSync(path.join(ROOT, 'Code', 'SyntySounds.gs'), `// Generated by tools/make-sounds.mjs. Do not edit.

/// <summary>
/// The small sounds of people and things, by their place in project.json's sounds: a set is Count sounds from its
/// first (one is picked each time, so no two in a row are the same). Step: a footstep on a hard floor. Pickup / Putdown:
/// a thing taken in the hand and let go. Hit: a small thing knocking into something; Thud: a heavy one. Bell: the
/// counter bell's ring, what the bell says when it is knocked. Slot*: a slot machine's pull, a reel stopping, the ring of a
/// reel that matches, the riser under a near thing, a win, a big one and the jackpot, a coin paid out, a loss, the reels
/// going round. Click: a button. Pack*: the backpack opened, a thing taken up
/// and put down in it, a round into a magazine, a magazine home, something used. Aquarium: a tank's bubbles and pump, a loop (SyntyHum). Notecount, Notebeep: a
/// note counter running (a loop) and done. Kchop, Kwash, Kheat: a kitchen's knife, sink and microwave (loops); Ksizzle: what lies on the grill (a loop); Kstove: a pan on a lit burner (a loop); Kignite: the burner lit; Kplate: a plate taken up; Kfridge: the refrigerator opened and shut; Kmicro: the microwave shut on something. Dooropen, Doorclose: a
/// door's latch let go, the door shut. Heel: a step in heels (kept; nothing plays it yet).
/// </summary>
public static class SyntySounds
{
${sets.map(s => `	public const int ${title(s.name)} = ${plain.length + s.first}, ${title(s.name)}Count = ${s.count};`).join('\n')}
	public const int Bell = ${plain.indexOf('sounds/bell.wav')};
}
`);
console.log(`${listed.length} sounds in ${sets.length} sets at ${plain.length}..${plain.length + listed.length - 1}; the voices follow`);
