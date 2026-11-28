// make-sounds.mjs — the game's sounds, made with ElevenLabs' sound generation, each one clip trimmed of its silence
// and levelled:
//   sounds/<name>_<n>.wav   44.1 kHz mono 16 bit
//   Code/BaseSounds.gs      where each set is in project.json's sounds, and how many it has
// A sound already on disk is not asked for again; the key (ELEVEN_KEY_FILE) is only needed for a new one. New clips
// are kept aside until every one is made, then moved in together with BaseSounds.gs, so the list and the files never
// disagree. The wavs are committed; tools/build.mjs lists sounds/ into project.json in the order BaseSounds has them
// (files()), the music's records (tools/make-music.mjs, sounds/music/music.json) after the sets.
//   ELEVEN_KEY_FILE=... node examples/basedefense/tools/make-sounds.mjs [--redo Place,Click]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const FFMPEG = path.join(ROOT, '..', '..', '.toolchain', 'ffmpeg', 'bin', 'ffmpeg.exe');
const RATE = 44100;
const DRY = 'close and dry, no music, no voice';
const ZOMBIE = 'horror game creature voice, close and dry, no music, no words';

// [set, how many takes, the longest it may be (s), seconds to generate, what to ask for, 'loop' for one that goes round]
export const SETS = [
  ['Shot', 3, 0.55, 1, 'One single gunshot from a heavy .50 caliber M2 machine gun: a deep punchy boom with a sharp mechanical crack, outdoors in a forest clearing, short tail, close, no echo, a single shot only'],
  ['ImpactDirt', 3, 0.45, 1, 'One single heavy bullet striking dirt ground: a short dull thump with a spray of soil and small stones, close and dry, a single impact only'],
  ['ImpactWood', 2, 0.45, 1, 'One single heavy bullet striking a tree trunk: a sharp woody crack with splinters, close and dry, a single impact only'],
  ['Place', 3, 0.8, 1, `A heavy timber beam slammed into place on a wooden frame: one deep solid satisfying thunk with a tight metallic latch click right after it, punchy, a single sound, ${DRY}`],
  ['Upgrade', 2, 1.5, 2, `A satisfying construction upgrade flourish: a power drill burst, two quick hammer strikes on steel, then one bright heavy metallic lock-in clunk that rings briefly, punchy and rewarding, ${DRY}`],
  ['Remove', 1, 1.1, 1, `A wooden frame knocked down: planks cracking apart and a sheet of corrugated metal clattering to the ground, short and weighty, ${DRY}`],
  ['Mount', 1, 1.0, 1, `A heavy machine gun dropped onto a steel pintle mount: a weighty metallic clank, then its charging handle racked back and released with a sharp snap, ${DRY}`],
  ['Hover', 1, 0.1, 0.5, 'One tiny soft high tactical interface tick, a single very short subtle muted click like a fingernail on glass, nothing else, dry'],
  ['Click', 2, 0.22, 0.5, 'One crisp tactile military equipment switch click: a short firm mechanical toggle with a faint tight electronic chirp, a single sound, nothing else, dry'],
  ['Deny', 1, 0.32, 0.5, 'One short low muted double buzz of a locked military console refusing a command, soft and dull, a single sound, nothing else, dry'],
  ['Overheat', 1, 2.2, 3, `An overheated heavy machine gun barrel: one sharp metallic clunk as the action locks up, then hot steel hissing and sizzling as it cools, the hiss fading away, ${DRY}`],
  ['Cooled', 1, 0.3, 0.5, 'One short clean bright metallic tick with a small ping, a gun barrel ready again, a single sound, nothing else, dry'],

  ['Pistol', 3, 0.45, 1, 'One single 9mm pistol gunshot outdoors: a sharp tight crack with a short punchy body, close, short tail, no echo, a single shot only'],
  ['Rifle', 3, 0.6, 1, 'One single assault rifle gunshot outdoors: a loud sharp crack with a punchy low thump and a brief metallic action, close, short tail, a single shot only'],
  ['GrenadeLaunch', 2, 0.6, 1, 'One single grenade launcher firing: a hollow deep thoomp from a wide tube with a short mechanical clack, close and dry, a single shot only'],
  ['RocketLaunch', 2, 1.5, 2, 'One shoulder-fired rocket launcher firing: a sharp bang of ignition then a fierce roaring whoosh of the rocket flying away, close, a single launch only'],
  ['Explosion', 4, 2.6, 3, 'One powerful grenade explosion outdoors in a forest clearing: a sharp heavy blast with deep sub bass punch, then falling dirt and debris and a short rumbling tail, close, a single explosion only'],
  ['ExplosionBig', 2, 3.4, 4, 'One huge rocket warhead explosion outdoors: a violent cracking blast with an enormous deep bass boom, a rolling rumble and debris raining down, close, a single explosion only'],
  ['ImpactFlesh', 3, 0.35, 0.5, 'One single bullet hitting a body: a short wet meaty thud with a small splat, close and dry, a single impact only'],
  ['Repair', 3, 0.7, 1, `Two quick hammer blows driving a nail into a wooden plank, firm and workmanlike, ${DRY}`],
  ['Recruit', 1, 1.2, 2, `A soldier readying up: a quick rustle of webbing and gear, a magazine slapped into a rifle and the bolt racked, confident and crisp, ${DRY}`],

  ['WalkerGroan', 4, 2.0, 2, `One slow hungry zombie groan: a hoarse rasping low moan from a rotten throat, ${ZOMBIE}`],
  ['WalkerAttack', 3, 0.9, 1, `One zombie lunging to bite: a short vicious rasping snarl with a wet snap of teeth, ${ZOMBIE}`],
  ['WalkerDeath', 3, 1.3, 2, `One zombie dying: a choked gurgling rasp that collapses into a wet exhale, ${ZOMBIE}`],
  ['RunnerScreech', 3, 1.3, 2, `One fast feral infected sprinting at its prey: a high frantic rabid shriek, breathless and furious, ${ZOMBIE}`],
  ['RunnerAttack', 2, 0.7, 1, `One feral infected attacking: a short savage high-pitched snarling bark with a clawing swipe, ${ZOMBIE}`],
  ['RunnerDeath', 2, 1.0, 1, `One feral infected dying: a shrill shriek cut short into a rattling gasp, ${ZOMBIE}`],
  ['BruteRoar', 3, 2.2, 3, `One enormous hulking mutant zombie roaring: a very deep thunderous guttural bellow from a huge chest, slow and menacing, ${ZOMBIE}`],
  ['BruteAttack', 2, 1.0, 1, `One enormous mutant zombie smashing with its fists: a deep heavy grunt of effort with a massive thudding slam, ${ZOMBIE}`],
  ['BruteDeath', 2, 2.2, 3, `One enormous mutant zombie dying: a deep bellowing groan that sinks into a long rattling collapse and a heavy body hitting the ground, ${ZOMBIE}`],
  ['SpitterHiss', 3, 1.4, 2, `One bloated acid-spitting zombie: a wet bubbling gargling hiss with clicking in the throat, ${ZOMBIE}`],
  ['SpitterAttack', 2, 0.8, 1, `One zombie spitting a glob of acid: a sharp wet retching hawk and a spit, then a brief sizzle, ${ZOMBIE}`],
  ['SpitterDeath', 2, 1.2, 2, `One bloated acid zombie dying: a gurgling shriek and a wet bursting splat with a hiss of acid, ${ZOMBIE}`],
  ['StructureHit', 4, 0.6, 1, `One heavy fist pounding hard on a barricade of wooden planks and sheet metal: a single dull splintering bang with a metallic rattle, ${DRY}`],
  ['StructureBreak', 2, 1.8, 2, `A fortified wooden barricade smashed apart and collapsing: beams cracking, planks splintering and sheet metal crashing down, heavy, ${DRY}`],

  ['Research', 2, 0.9, 1, `A satisfying purchase confirmation for a military tech upgrade: a heavy ratchet click into a bright rising two-note electronic confirm tone with a solid low thump, short, rewarding, dry`],
  ['Scrap', 3, 0.5, 0.5, `A handful of scrap metal pieces, bolts and coins dropped into a metal tin: a short bright clinking rattle, ${DRY}`],
  ['Select', 1, 0.25, 0.5, 'One short soft tactical radio select blip, a single rounded mid-pitched electronic pip with a faint squelch, nothing else, dry'],
  ['Order', 1, 0.5, 0.5, 'One short military targeting confirmation: two quick rising electronic pips like a laser rangefinder locking on, clean, nothing else, dry'],
  ['PanelOpen', 1, 0.5, 0.5, 'A rugged military field computer screen sliding open: a short servo whir up with a soft latch click and a faint power-on hum, nothing else, dry'],
  ['PanelClose', 1, 0.45, 0.5, 'A rugged military field computer screen sliding shut: a short servo whir down ending in a firm latch click, nothing else, dry'],
  ['WaveStart', 1, 4.0, 4, 'A hand-cranked air raid siren winding up once in the distance at night over one deep ominous war drum hit, tense and foreboding, cinematic, no voice'],
  ['WaveCleared', 1, 3.0, 3, 'A short triumphant but weary cinematic sting: a low warm brass swell resolving on a major chord over a deep soft drum, relief after a battle, no voice'],
  ['Lost', 1, 5.0, 5, 'A dark cinematic defeat sting: one huge deep sub boom, a falling dissonant low string drone and a distant hollow wind, bleak and final, no voice'],
  ['CardDeal', 3, 0.3, 0.5, 'One single stiff playing card flicked and slapped down flat onto a wooden table: a quick papery flick into a crisp tight snap, a single card only, nothing else, close and dry'],
  ['Reward', 1, 1.4, 2, 'A deck of stiff worn cards riffled quickly and slapped down hard onto a wooden ammunition crate, with one deep muffled war drum thud underneath, gritty, tense, military field camp at night, no music, no melody, no chime, no synth, no voice, close and dry'],
  ['CardTake', 2, 0.9, 1, 'One heavy steel ammunition box lid slammed shut and latched: a deep weighty metallic thunk with a solid low thud and a tight latch clack, gritty and real, a single impact, no chime, no tone, no ring, no synth, close and dry'],
  ['Shine', 1, 1.1, 1.5, 'One bright sparkling metallic shimmer: a clean glassy bell chime with a quick glittering sweep upward, precious and rare, a single short sound, no voice, dry'],
  ['Swish', 1, 0.35, 0.5, 'Several playing cards swept quickly off a table: one short soft papery whoosh, a single sound, nothing else, close and dry'],
  ['Stamp', 2, 0.4, 0.5, 'One heavy rubber ink stamp slammed down hard onto thick paper on a wooden desk: a single deep dull thud with a short woody knock, close and dry, no ring, no tone, a single impact only'],
  ['Scrape', 1, 0.45, 0.5, 'A heavy steel plate slid quickly across a concrete floor: one short gritty metallic scrape ending in a stop, a single sound, no ring, no tone, close and dry'],
  ['Klaxon', 1, 1.4, 2, 'A military base alarm klaxon sounding two short harsh blasts, an old mechanical air horn, urgent, no music, no voice, dry'],
  ['Tally', 1, 0.08, 0.5, 'One tiny dry mechanical counter click, a single short tick of a hand tally counter, nothing else, close and dry'],
  ['Rank', 1, 1.6, 2, 'One huge deep war drum hit with a heavy canvas flag snapping taut in the wind right after it, solemn and powerful, short, no melody, no brass, no voice, dry'],

  ['NightForest', 1, 20, 22, 'Night wind deep in a pine forest: a soft low cold wind moving through pine needles and branches, gentle rustling, dark and slightly eerie, continuous even bed, no insects, no crickets, no birds, no whistling, no tones, no music, no voices, no footsteps', 'loop'],
  ['Campfire', 1, 10, 11, 'A campfire burning steadily close by: constant gentle crackling and popping of wood with a soft low roar of flames, continuous and even, no music, no voices, no wind', 'loop'],
];

function wav(samples) {
  const pcm = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i++) pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), i * 2);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + pcm.length, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(RATE, 24); head.writeUInt32LE(RATE * 2, 28);
  head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([head, pcm]);
}
/** A clip from where its loudest stretch begins: silence trimmed, faded out, levelled; no longer than longest. */
function trimmed(pcm, longest) {
  const n = pcm.length >> 1;
  let peak = 0;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(pcm.readInt16LE(i * 2)));
  let a = 0;
  while (a < n && Math.abs(pcm.readInt16LE(a * 2)) < peak * 0.06) a++;
  a = Math.max(0, a - 80);
  let b = Math.min(n - 1, a + (longest * RATE | 0));
  while (b > a && Math.abs(pcm.readInt16LE(b * 2)) < peak * 0.02) b--;
  b = Math.min(b + (RATE * 0.04 | 0), n - 1, a + (longest * RATE | 0));
  const samples = new Float32Array(Math.max(b - a + 1, 1)), fade = Math.min(Math.max(RATE * 0.08, samples.length * 0.22) | 0, samples.length >> 1);
  for (let i = 0; i < samples.length; i++) samples[i] = pcm.readInt16LE((a + i) * 2) / (peak || 1) * 0.9 * Math.min(1, i / 40, (samples.length - 1 - i) / fade);
  return samples;
}
/** A bed that goes round: its last second and a half laid under its first, equal power, so there is no seam; levelled by loudness. */
function looped(pcm, longest) {
  const n = Math.min(pcm.length >> 1, longest * RATE | 0), cross = Math.min(RATE * 1.5 | 0, n >> 2), length = n - cross, samples = new Float32Array(length);
  let energy = 0, peak = 0;
  for (let i = 0; i < length; i++) {
    const k = i < cross ? i / cross : 1;
    samples[i] = pcm.readInt16LE(i * 2) / 32768 * Math.sqrt(k) + (i < cross ? pcm.readInt16LE((length + i) * 2) / 32768 * Math.sqrt(1 - k) : 0);
    energy += samples[i] * samples[i]; peak = Math.max(peak, Math.abs(samples[i]));
  }
  const gain = Math.min(0.12 / Math.sqrt(energy / length || 1), 0.9 / (peak || 1));
  for (let i = 0; i < length; i++) samples[i] *= gain;
  return samples;
}
async function generate(text, seconds) {
  const keyFile = process.env.ELEVEN_KEY_FILE;
  if (!keyFile || !fs.existsSync(keyFile)) throw new Error('a sound is new: set ELEVEN_KEY_FILE to the file holding the ElevenLabs API key');
  for (let attempt = 0; ; attempt++) {
    const r = await fetch('https://api.elevenlabs.io/v1/sound-generation', { method: 'POST', headers: { 'xi-api-key': fs.readFileSync(keyFile, 'utf8').trim(), 'content-type': 'application/json' },
      body: JSON.stringify({ text, duration_seconds: seconds, prompt_influence: 0.6 }) });
    if ((r.status === 429 || r.status >= 500) && attempt < 5) { await new Promise(done => setTimeout(done, 4000 * (attempt + 1))); continue; }
    if (!r.ok) throw new Error(`ElevenLabs ${r.status}: ${(await r.text()).slice(0, 200)}`);
    return execFileSync(FFMPEG, ['-loglevel', 'error', '-i', 'pipe:0', '-f', 's16le', '-ac', '1', '-ar', String(RATE), 'pipe:1'], { input: Buffer.from(await r.arrayBuffer()), maxBuffer: 64 << 20 });
  }
}

const musicFile = path.join(ROOT, 'sounds', 'music', 'music.json');
export const music = () => fs.existsSync(musicFile) ? JSON.parse(fs.readFileSync(musicFile, 'utf8')) : [];
export const files = () => [
  ...SETS.flatMap(([name, count]) => Array.from({ length: count }, (_, k) => `sounds/${name.toLowerCase()}_${k + 1}.wav`)),
  ...music().flatMap(piece => [piece.calm, piece.drive]),
];

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  fs.mkdirSync(path.join(ROOT, 'sounds'), { recursive: true });
  const redoAt = process.argv.indexOf('--redo'), redo = redoAt < 0 ? [] : process.argv[redoAt + 1].split(',');
  const aside = fs.mkdtempSync(path.join(os.tmpdir(), 'sounds-')), wanted = [];
  for (const [name, count, longest, seconds, text, kind] of SETS) for (let k = 0; k < count; k++) {
    const base = `${name.toLowerCase()}_${k + 1}.wav`;
    if (!fs.existsSync(path.join(ROOT, 'sounds', base)) || redo.includes(name)) wanted.push({ base, longest, seconds, text, kind });
  }
  let next = 0;
  await Promise.all(Array.from({ length: 3 }, async () => {
    while (next < wanted.length) {
      const { base, longest, seconds, text, kind } = wanted[next++];
      const pcm = await generate(text, seconds), samples = kind === 'loop' ? looped(pcm, longest) : trimmed(pcm, longest);
      fs.writeFileSync(path.join(aside, base), wav(samples));
      console.log(`${base}  ${(samples.length / RATE).toFixed(2)} s`);
    }
  }));
  for (const { base } of wanted) fs.copyFileSync(path.join(aside, base), path.join(ROOT, 'sounds', base));
  fs.rmSync(aside, { recursive: true, force: true });
  let at = 0;
  const lines = SETS.map(([name, count]) => { const line = `\tpublic const int ${name} = ${at}, ${name}Count = ${count};`; at += count; return line; });
  const pieces = music();
  lines.push(`\tpublic const int Music = ${at}, MusicPieces = ${pieces.length};`);
  lines.push(`\tpublic static readonly float[] MusicSeconds = { ${pieces.length ? pieces.map(p => p.seconds.toFixed(3) + 'f').join(', ') : '0f'} };`);
  fs.writeFileSync(path.join(ROOT, 'Code', 'BaseSounds.gs'), `// Generated by tools/make-sounds.mjs. Do not edit.\n\npublic static class BaseSounds\n{\n${lines.join('\n')}\n}\n`);
  console.log(`make-sounds: ${at} sounds, ${pieces.length} pieces of music (a piece is two records: Music + piece * 2 calm, + 1 driving)`);
}
