// node examples/party/tools/beat-song.mjs <audio file> [more files] [--beats] [--grid BPM,OFFSET] [--bpm lo-hi] [--bar N] [--from s] [--to s]
// node examples/party/tools/beat-song.mjs <recording> --against <the song's file>
// Where a song's beat is: the file is decoded to mono with the repo's ffmpeg, its kick band (under 160 Hz) is turned
// into an envelope of energy and that into its rises (the onsets), and from those come
//   the tempo     the kick's period by autocorrelation (--bpm 80-180), then a least-squares line through every kick
//                 found (time = offset + n * 60 / bpm), so the tempo is known to a thousandth of a beat a minute
//   the offset    seconds into the file of beat 0, the first beat at or after the file's start. A beat is where a
//                 kick's attack is (the click that is heard), which comes some tens of milliseconds before its bass
//                 swells: the sharpest rise of the song's top shortly before the bass's
//   how steady    each attack's distance from the beat, and the line through the first third against the last third
//   the bars      which beat of BAR the bars begin on (where the song's big changes land), and for every bar its four
//                 kicks' strength (0..9) and the level of its bass, its whole and its top: a rule is drawn where the
//                 song changes, which is where its sections are
// --beats lists every beat. --grid BPM,OFFSET measures a file against a beat that is already known instead of finding
// one. --against says where in a recording of the game (tools/shot.mjs --video keeps its sound) the song begins: the
// shift at which the song's file lies best on the recording (their bass first, then sample by sample), whatever else
// sounds over it. The rules count the beat from the round's start, so that shift is how late the game plays the song. The numbers chosen go into tools/beat-table.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const FFMPEG = process.env.FFMPEG || path.join(REPO, '.toolchain/ffmpeg/bin/ffmpeg.exe');
const RATE = 44100, HOP = 21, STEP = HOP / RATE;          // the envelope: a value every 0.476 ms
const WINDOW = 0.012, REACH = 0.045;                     // seconds of energy in a value; how far from the line a kick is looked for
const SNAP = 0.003, LEAD = 0.07;                         // the same for a kick's attack; how long before its bass it is looked for

const flags = ['--beats'], valued = ['--against', '--grid', '--bpm', '--bar', '--from', '--to'];
const option = (name, otherwise) => { const i = process.argv.indexOf(name); return i < 0 ? otherwise : process.argv[i + 1]; };
const inputs = process.argv.slice(2).filter((a, i, all) => !flags.includes(a) && !valued.includes(a) && !valued.includes(all[i - 1]));

function decode(file) {
  const pcm = execFileSync(FFMPEG, ['-loglevel', 'error', '-i', file, '-f', 's16le', '-ac', '1', '-ar', String(RATE), 'pipe:1'], { maxBuffer: 1 << 30 });
  const x = new Float64Array(pcm.length >> 1);
  for (let i = 0; i < x.length; i++) x[i] = pcm.readInt16LE(i * 2) / 32768;
  return x;
}

// a second-order Butterworth low-pass run forwards and then backwards: nothing is delayed
function lowpass(x, hz) {
  const k = Math.tan(Math.PI * hz / RATE), norm = 1 / (1 + Math.SQRT2 * k + k * k);
  const b0 = k * k * norm, b1 = 2 * b0, a1 = 2 * (k * k - 1) * norm, a2 = (1 - Math.SQRT2 * k + k * k) * norm;
  const once = (from, step) => {
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let n = 0, i = from; n < x.length; n++, i += step) {
      const v = y[i], out = b0 * v + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2;
      x2 = x1; x1 = v; y2 = y1; y1 = out; y[i] = out;
    }
  };
  const y = Float64Array.from(x);
  once(0, 1); once(x.length - 1, -1);
  return y;
}

// the mean square of x around every step, a window long and centred
function energy(x, window = WINDOW) {
  const sums = new Float64Array(x.length + 1);
  for (let i = 0; i < x.length; i++) sums[i + 1] = sums[i] + x[i] * x[i];
  const half = Math.round(window * RATE / 2), e = new Float64Array(Math.floor(x.length / HOP));
  for (let k = 0; k < e.length; k++) {
    const a = Math.max(0, k * HOP - half), b = Math.min(x.length, k * HOP + half);
    e[k] = (sums[b] - sums[a]) / Math.max(b - a, 1);
  }
  return e;
}

// how fast the energy rises at every step: what it is half a window later less what it was half a window before,
// which for a sound that begins at once is greatest exactly where it begins
function rises(e, window = WINDOW) {
  const d = Math.max(1, Math.round(window / 2 / STEP)), r = new Float64Array(e.length);
  for (let k = d; k < e.length - d; k++) r[k] = Math.max(0, e[k + d] - e[k - d]);
  return r;
}

const at = (r, seconds) => { const k = Math.round(seconds / STEP); return k >= 0 && k < r.length ? r[k] : 0; };

// the greatest rise within REACH of a moment (or from so long before it to so long after): when (to a fraction of a
// step) and how great
function kick(r, seconds, before = REACH, after = REACH) {
  const mid = Math.round(seconds / STEP);
  let best = -1, value = 0;
  for (let k = Math.max(1, mid - Math.round(before / STEP)); k <= Math.min(r.length - 2, mid + Math.round(after / STEP)); k++) if (r[k] > value) { value = r[k]; best = k; }
  if (best < 0) return { time: seconds, value: 0 };
  const a = r[best - 1], b = r[best], c = r[best + 1], bend = a - 2 * b + c;
  return { time: (best + (bend < 0 ? 0.5 * (a - c) / bend : 0)) * STEP, value };
}

// the period the kick comes round in: the autocorrelation of the rises, summed over one to four periods, and of the
// periods that score nearly as well as the best the shortest (two beats score as well as one)
function period(r, lo, hi) {
  const group = 4, coarse = new Float64Array(Math.floor(r.length / group)), step = STEP * group;
  for (let k = 0; k < coarse.length; k++) for (let j = 0; j < group; j++) coarse[k] += r[k * group + j];
  const ac = lag => { let sum = 0; for (let k = 0; k + lag < coarse.length; k++) sum += coarse[k] * coarse[k + lag]; return sum / (coarse.length - lag); };
  const scores = [];
  for (let lag = Math.floor(60 / hi / step); lag <= Math.ceil(60 / lo / step); lag++) scores.push([lag * step, ac(lag) + ac(2 * lag) + ac(3 * lag) + ac(4 * lag)]);
  const best = Math.max(...scores.map(s => s[1]));
  const peaks = scores.filter((s, i) => (i === 0 || s[1] >= scores[i - 1][1]) && (i === scores.length - 1 || s[1] >= scores[i + 1][1]));
  return peaks.find(s => s[1] >= best * 0.9)[0];
}

// the line through the kicks: from a rough period, the period and phase whose beats gather the most rise, then least
// squares through the kicks found near them, three times over
function line(r, rough, seconds) {
  let best = [-1, rough, 0];
  for (let p = rough * 0.985; p <= rough * 1.015; p += rough * 0.0002)
    for (let phase = 0; phase < p; phase += 0.001) {
      let sum = 0;
      for (let t = phase; t < seconds; t += p) sum += at(r, t);
      if (sum > best[0]) best = [sum, p, phase];
    }
  let [, p, phase] = best, kicks = [];
  for (let pass = 0; pass < 3; pass++) {
    kicks = [];
    for (let n = 0; phase + n * p < seconds; n++) kicks.push({ n, ...kick(r, phase + n * p) });
    const fitted = fit(strong(kicks));
    if (!fitted) break;
    [p, phase] = fitted;
  }
  return [p, phase];
}

// with the period known: the phase whose beats gather the most rise
function phaseOf(r, p, seconds) {
  let best = [-1, 0];
  for (let phase = 0; phase < p; phase += STEP) {
    let sum = 0;
    for (let t = phase; t < seconds; t += p) sum += at(r, t);
    if (sum > best[0]) best = [sum, phase];
  }
  return best[1];
}

const sorted = values => [...values].sort((a, b) => a - b);
const median = values => { const s = sorted(values); return s.length ? s[s.length >> 1] : 0; };
// what a kick of this song is worth: a tenth from the top of them all
const full = kicks => { const s = sorted(kicks.map(k => k.value)); return s[Math.floor(s.length * 0.9)] || 1; };
const strong = kicks => { const top = full(kicks); return kicks.filter(k => k.value >= top * 0.25); };
function fit(kicks) {
  if (kicks.length < 4) return null;
  let sn = 0, st = 0, snn = 0, snt = 0;
  for (const k of kicks) { sn += k.n; st += k.time; snn += k.n * k.n; snt += k.n * k.time; }
  const p = (kicks.length * snt - sn * st) / (kicks.length * snn - sn * sn);
  return [p, (st - p * sn) / kicks.length];
}

// where the song begins in a recording: the shift (seconds, -0.2 .. 0.5) at which the two agree best
function begins(recording, song) {
  const agree = (a, b, shift, stride) => { let sum = 0; for (let i = Math.max(0, -shift); i < b.length && i + shift < a.length; i += stride) sum += a[i + shift] * b[i]; return sum; };
  const a = lowpass(recording, 300), b = lowpass(song, 300), coarse = 10;
  let best = [-Infinity, 0];
  for (let shift = Math.round(-0.2 * RATE); shift <= 0.5 * RATE; shift += coarse) { const v = agree(a, b, shift, coarse); if (v > best[0]) best = [v, shift]; }
  const near = best[1];
  best = [-Infinity, 0];
  for (let shift = near - 2 * coarse; shift <= near + 2 * coarse; shift++) { const v = agree(recording, song, shift, 1); if (v > best[0]) best = [v, shift]; }
  let power = 0, own = 0;
  for (let i = 0; i < song.length && i + best[1] < recording.length; i++) { if (i + best[1] < 0) continue; power += recording[i + best[1]] ** 2; own += song[i] ** 2; }
  return { seconds: best[1] / RATE, likeness: best[0] / Math.sqrt(power * own || 1) };
}

const db = v => 10 * Math.log10(v + 1e-12);
const pad = (v, n) => String(v).padStart(n);

function measure(file) {
  const all = decode(file), from = Math.round(+option('--from', 0) * RATE), to = option('--to') ? Math.round(+option('--to') * RATE) : all.length;
  const x = all.subarray(from, to), seconds = x.length / RATE;
  const bass = lowpass(x, 160), top = new Float64Array(x.length);
  for (let i = 1; i < x.length; i++) top[i] = x[i] - x[i - 1];
  const low = energy(bass), whole = energy(x), high = energy(top), r = rises(low);
  let peak = 0, last = 0;
  for (let i = 0; i < x.length; i++) { const v = Math.abs(x[i]); if (v > peak) peak = v; }
  for (let i = x.length - 1; i > 0; i--) if (Math.abs(x[i]) > peak * 0.01) { last = i; break; }

  const given = option('--grid'), [lo, hi] = option('--bpm', '80-180').split('-').map(Number);
  // the bass of a kick swells some tens of milliseconds after its attack, the click that is heard as the beat: the
  // attack is the sharpest rise of the song's top within LEAD before the bass's
  const snap = rises(energy(top, SNAP), SNAP), attack = k => kick(snap, k.time, LEAD, 0.01).time;
  let p, swell;
  if (given) { p = 60 / +given.split(',')[0]; swell = phaseOf(r, p, seconds); }
  else [p, swell] = line(r, period(r, lo, hi), seconds);
  const rough = [];
  for (let n = 0; swell + n * p < seconds - 0.02; n++) rough.push({ n, ...kick(r, swell + n * p) });
  const lead = median(strong(rough).map(k => k.time - attack(k)));
  let phase = given ? +given.split(',')[1] : swell - lead;
  if (!given) phase -= Math.floor((phase + 0.02) / p) * p;
  swell -= Math.round((swell - lead - phase) / p) * p;
  const kicks = [];
  for (let n = 0; swell + n * p < seconds - 0.02; n++) { const k = { n, ...kick(r, swell + n * p) }; kicks.push({ ...k, attack: attack(k) }); }
  const worth = full(kicks), sure = strong(kicks), clean = sure.filter(k => Math.abs(k.time - k.attack - lead) < 0.004);
  const stats = values => { const mean = values.reduce((a, b) => a + b, 0) / Math.max(values.length, 1); return { mean, median: median(values), spread: Math.sqrt(values.reduce((a, b) => a + (b - mean) * (b - mean), 0) / Math.max(values.length, 1)), worst: Math.max(...values.map(Math.abs), 0) }; };
  const off = stats(clean.map(k => (k.attack - (phase + k.n * p)) * 1000)), body = stats(sure.map(k => (k.time - (swell + k.n * p)) * 1000));
  const third = Math.ceil(kicks.length / 3), early = fit(sure.filter(k => k.n < third)), late = fit(sure.filter(k => k.n >= kicks.length - third));
  // between the beats: the same search half a beat on, to tell a kick on every beat from a busy bass
  const between = kicks.map(k => kick(r, swell + (k.n + 0.5) * p).value);
  const signed = v => (v >= 0 ? '+' : '') + v.toFixed(2);

  console.log(`\n${path.basename(file)}${from || to < all.length ? `  [${(from / RATE).toFixed(2)} s .. ${(to / RATE).toFixed(2)} s]` : ''}`);
  console.log(`  ${seconds.toFixed(3)} s, sounding to ${(last / RATE).toFixed(3)} s; ${given ? 'the beat given' : 'the beat found'}: ${(60 / p).toFixed(3)} bpm (a beat ${(p * 1000).toFixed(3)} ms), beat 0 at ${phase.toFixed(4)} s, ${kicks.length} beats, the last at ${(phase + (kicks.length - 1) * p).toFixed(3)} s`);
  console.log(`  kicks: ${sure.length} of ${kicks.length} beats have one (${(100 * sure.length / kicks.length).toFixed(0)}%); the bass swells ${(lead * 1000).toFixed(1)} ms after the attack (in ${clean.length} of them)`);
  console.log(`  attacks from the beat: ${signed(off.mean)} ms on average (median ${signed(off.median)}), spread ${off.spread.toFixed(2)} ms, worst ${off.worst.toFixed(2)} ms; the bass from its own line: spread ${body.spread.toFixed(2)} ms, worst ${body.worst.toFixed(2)} ms`);
  if (early && late) console.log(`  steady: the first third runs at ${(60 / early[0]).toFixed(3)} bpm, the last at ${(60 / late[0]).toFixed(3)}; the first third's line is ${(((early[1] + (kicks.length - 1) * early[0]) - (late[1] + (kicks.length - 1) * late[0])) * 1000).toFixed(2)} ms off the last third's at the song's end`);
  console.log(`  the kick stands ${db(worth / (median(between) || 1e-12)).toFixed(1)} dB above what falls between the beats (the higher, the plainer the beat)`);

  // the bars: the changes from one beat to the next in level, and which beat of the bar the great ones land on
  const bar = +option('--bar', 4), levels = (e, n) => { let sum = 0, count = 0; for (let k = Math.round((phase + n * p) / STEP); k < Math.round((phase + (n + 1) * p) / STEP) && k < e.length; k++) { sum += e[k]; count++; } return db(sum / Math.max(count, 1)); };
  const beat = kicks.map(k => ({ ...k, low: levels(low, k.n), whole: levels(whole, k.n), high: levels(high, k.n), digit: Math.min(9, Math.round(9 * Math.sqrt(k.value / worth))) }));
  const change = beat.map((b, i) => i === 0 ? 0 : Math.abs(b.low - beat[i - 1].low) + Math.abs(b.whole - beat[i - 1].whole) + Math.abs(b.high - beat[i - 1].high));
  const landing = Array.from({ length: bar }, (_, s) => change.reduce((sum, c, i) => sum + (i % bar === s ? c * c : 0), 0));
  const first = landing.indexOf(Math.max(...landing)), share = landing[first] / (landing.reduce((a, b) => a + b, 0) || 1);
  console.log(`  bars of ${bar}: they begin on beat ${first} (${(share * 100).toFixed(0)}% of the song's changes land there)`);

  if (process.argv.includes('--beats')) {
    console.log('  beat   beat s  attack s   off ms   bass s  kick  bass dB  whole dB  top dB');
    for (const b of beat) console.log(`  ${pad(b.n, 4)} ${pad((phase + b.n * p).toFixed(3), 8)} ${pad(b.attack.toFixed(3), 9)} ${pad(((b.attack - (phase + b.n * p)) * 1000).toFixed(1), 8)} ${pad(b.time.toFixed(3), 8)} ${pad(b.digit, 5)} ${pad(b.low.toFixed(1), 8)} ${pad(b.whole.toFixed(1), 9)} ${pad(b.high.toFixed(1), 7)}`);
    return;
  }
  console.log('  bar  beat   at s   kicks     bass dB  whole dB  top dB');
  let before = null;
  for (let n = first - (first ? bar : 0), index = 0; n < beat.length; n += bar, index++) {
    const part = beat.slice(Math.max(n, 0), n + bar), mean = key => part.reduce((sum, b) => sum + b[key], 0) / part.length;
    const now = { low: mean('low'), whole: mean('whole'), high: mean('high'), kicks: part.filter(b => b.digit >= 5).length / part.length };
    if (before && (Math.abs(now.low - before.low) > 5 || Math.abs(now.whole - before.whole) > 3.5 || Math.abs(now.high - before.high) > 5 || Math.abs(now.kicks - before.kicks) >= 0.5)) console.log('  ' + '-'.repeat(58));
    console.log(`  ${pad(index, 3)} ${pad(Math.max(n, 0), 5)} ${pad((phase + Math.max(n, 0) * p).toFixed(2), 6)}   ${part.map(b => b.digit).join(' ').padEnd(9)} ${pad(now.low.toFixed(1), 7)} ${pad(now.whole.toFixed(1), 9)} ${pad(now.high.toFixed(1), 7)}`);
    before = now;
  }
}

if (!inputs.length) { console.log('beat-song: which file?'); process.exit(1); }
if (option('--against')) {
  const song = decode(option('--against'));
  for (const file of inputs) { const found = begins(decode(file), song); console.log(`${path.basename(file)}: the song begins ${(found.seconds * 1000).toFixed(2)} ms in (likeness ${found.likeness.toFixed(2)})`); }
}
else for (const file of inputs) measure(file);
