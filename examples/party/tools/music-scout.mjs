// node examples/party/tools/music-scout.mjs [--music-dir D:/Music] [--mix "Main,Intensity 1,Intensity 2"] [--only word]
// node examples/party/tools/music-scout.mjs --timeline <audio file> [--every seconds]
// node examples/party/tools/music-scout.mjs --seam <audio file> [more files]
// node examples/party/tools/music-scout.mjs --levels
// Which track suits a storey, by measurement: every piece of the music packs on disk is decoded with the repo's
// ffmpeg (mono, 22.05 kHz, brought to one level so nothing below depends on how loud the file is) and given
//   LUFS, LRA, TP  integrated loudness, loudness range and true peak of the file as it is (ffmpeg's ebur128)
//   bpm, pulse     the tempo by autocorrelation of the onset envelope, and how much of the envelope comes round in it
//   drive          the spectral flux a second: how much new sound keeps arriving (percussion, stabs)
//   hits           onsets a second
//   low, kick      the share of the energy under 120 Hz, and the share of the flux that is under 150 Hz
//   high, centre   the share of the energy over 4 kHz, and the spectrum's centre
//   build          the last third's level and drive against the first third's (dB, %)
//   thin           the share of the time the track is 6 dB or more under its usual level (breakdowns)
//   intro          seconds until both the whole and the bass have reached their usual level
// and a score for a hot, driving round: each measure against the spread of all the tracks scouted (WEIGHTS below).
// The tracks other storeys already use are marked with the storey's name: they are what the numbers are read against.
// --timeline prints a track's level, bass and drive through time (to choose where a cut starts and ends), --seam how a
// file goes round (its last 50 ms against its first), --levels the loudness of every track in sounds/music.
// Nothing leaves the machine.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { MUSIC } from './make-sounds.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), REPO = path.resolve(ROOT, '../..');
const FFMPEG = process.env.FFMPEG || path.join(REPO, '.toolchain/ffmpeg/bin/ffmpeg.exe');
const RATE = 22050, SIZE = 1024, HOP = 256, FRAMES = RATE / HOP, BIN = RATE / SIZE;
const WEIGHTS = { drive: 0.3, low: 0.2, hits: 0.15, kick: 0.1, pulse: 0.1, high: 0.1, bpm: 0.05, thin: -0.2, lra: -0.1, intro: -0.05 };
const option = (name, otherwise) => { const i = process.argv.indexOf(name); return i < 0 ? otherwise : process.argv[i + 1]; };

function decode(file, rate = RATE) {
  const run = spawnSync(FFMPEG, ['-loglevel', 'error', '-i', file, '-f', 'f32le', '-ac', '1', '-ar', String(rate), 'pipe:1'], { maxBuffer: 1 << 30 });
  if (run.status !== 0) throw new Error(`${file}: ${run.stderr}`);
  return new Float32Array(run.stdout.buffer, run.stdout.byteOffset, run.stdout.length >> 2).slice();
}
function loudness(file) {
  const said = String(spawnSync(FFMPEG, ['-hide_banner', '-nostats', '-i', file, '-af', 'ebur128=peak=true', '-f', 'null', '-'], { maxBuffer: 1 << 28 }).stderr);
  const summary = said.slice(said.lastIndexOf('Summary:')), number = pattern => { const m = summary.match(pattern); return m ? +m[1] : NaN; };
  return { lufs: number(/I:\s+(-?[\d.]+) LUFS/), lra: number(/LRA:\s+(-?[\d.]+) LU/), peak: number(/Peak:\s+(-?[\d.]+) dBFS/) };
}

const COS = Float64Array.from({ length: SIZE / 2 }, (_, i) => Math.cos(2 * Math.PI * i / SIZE)), SIN = Float64Array.from({ length: SIZE / 2 }, (_, i) => Math.sin(2 * Math.PI * i / SIZE));
const HANN = Float64Array.from({ length: SIZE }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / SIZE));
function fft(re, im) {
  for (let i = 1, j = 0; i < SIZE; i++) {
    let bit = SIZE >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { const a = re[i]; re[i] = re[j]; re[j] = a; const b = im[i]; im[i] = im[j]; im[j] = b; }
  }
  for (let len = 2; len <= SIZE; len <<= 1)
    for (let from = 0, half = len >> 1, stride = SIZE / len; from < SIZE; from += len)
      for (let k = 0; k < half; k++) {
        const c = COS[k * stride], s = -SIN[k * stride], a = from + k, b = a + half;
        const xr = re[b] * c - im[b] * s, xi = re[b] * s + im[b] * c;
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
      }
}

// every frame's energy (whole, under 120 Hz, over 4 kHz), its spectrum's centre and its flux (whole, under 150 Hz)
function frames(pcm) {
  let power = 0;
  for (let i = 0; i < pcm.length; i++) power += pcm[i] * pcm[i];
  const gain = 0.1 / Math.sqrt(power / pcm.length || 1), count = Math.max(0, Math.floor((pcm.length - SIZE) / HOP) + 1);
  const out = { count, whole: new Float64Array(count), low: new Float64Array(count), high: new Float64Array(count), centre: new Float64Array(count), flux: new Float64Array(count), lowFlux: new Float64Array(count) };
  const re = new Float64Array(SIZE), im = new Float64Array(SIZE), bins = SIZE / 2;
  let before = new Float64Array(bins), now = new Float64Array(bins);
  for (let f = 0; f < count; f++) {
    for (let i = 0; i < SIZE; i++) { re[i] = pcm[f * HOP + i] * gain * HANN[i]; im[i] = 0; }
    fft(re, im);
    let whole = 0, low = 0, high = 0, moment = 0, flux = 0, lowFlux = 0;
    for (let k = 1; k < bins; k++) {
      const e = re[k] * re[k] + im[k] * im[k], hz = k * BIN;
      whole += e; moment += e * hz;
      if (hz < 120) low += e;
      if (hz > 4000) high += e;
      now[k] = Math.log1p(100 * Math.sqrt(e) / SIZE * 16);
      const rise = Math.max(0, now[k] - before[k]);
      flux += rise;
      if (hz < 150) lowFlux += rise;
    }
    out.whole[f] = whole; out.low[f] = low; out.high[f] = high; out.centre[f] = moment / (whole || 1);
    out.flux[f] = f ? flux : 0; out.lowFlux[f] = f ? lowFlux : 0;
    [before, now] = [now, before];
  }
  return out;
}

const sum = (values, from = 0, to = values.length) => { let s = 0; for (let i = Math.max(0, from); i < Math.min(to, values.length); i++) s += values[i]; return s; };
const mean = (values, from, to) => sum(values, from, to) / Math.max(1, Math.min(to ?? values.length, values.length) - Math.max(0, from ?? 0));
const median = values => { const s = Float64Array.from(values).sort(); return s.length ? s[s.length >> 1] : 0; };
const db = v => 10 * Math.log10(v + 1e-12);
const smooth = (values, seconds) => { const half = Math.round(seconds * FRAMES / 2), out = new Float64Array(values.length); for (let i = 0; i < values.length; i++) out[i] = mean(values, i - half, i + half + 1); return out; };

function tempo(flux) {
  const base = smooth(flux, 0.5), env = Float64Array.from(flux, (v, i) => Math.max(0, v - base[i])), n = env.length;
  const ac = lag => { const a = Math.floor(lag), t = lag - a; let s = 0; for (let i = 0; i + a + 1 < n; i++) s += env[i] * (env[i + a] * (1 - t) + env[i + a + 1] * t); return s / Math.max(1, n - a - 1); };
  const zero = ac(0) || 1;
  let best = [-1, 0];
  for (let bpm = 80; bpm <= 180; bpm += 0.25) { const lag = 60 / bpm * FRAMES, score = ac(lag) + ac(2 * lag) + ac(4 * lag) + 0.5 * ac(lag / 2); if (score > best[0]) best = [score, bpm]; }
  return { bpm: best[1], pulse: (ac(60 / best[1] * FRAMES) + ac(120 / best[1] * FRAMES)) / 2 / zero };
}
function hits(flux) {
  const base = smooth(flux, 1), reach = Math.round(0.05 * FRAMES);
  let count = 0;
  for (let i = reach; i < flux.length - reach; i++) {
    if (flux[i] < 1.5 * base[i] + 1e-9) continue;
    let top = true;
    for (let j = i - reach; j <= i + reach && top; j++) if (flux[j] > flux[i] || (flux[j] === flux[i] && j < i)) top = false;
    if (top) count++;
  }
  return count / (flux.length / FRAMES);
}

function measure(file) {
  const pcm = decode(file), f = frames(pcm), seconds = pcm.length / RATE, level = smooth(f.whole, 1), bass = smooth(f.low, 1), usual = median(level), usualBass = median(bass);
  let peak = 0, power = 0, intro = 0, thin = 0;
  for (let i = 0; i < pcm.length; i++) { peak = Math.max(peak, Math.abs(pcm[i])); power += pcm[i] * pcm[i]; }
  while (intro < f.count && (level[intro] < usual * 0.5 || bass[intro] < usualBass * 0.25)) intro++;
  for (let i = 0; i < f.count; i++) if (level[i] < usual * 0.25) thin++;
  const third = Math.floor(f.count / 3), { bpm, pulse } = tempo(f.flux);
  return {
    seconds, ...loudness(file), bpm, pulse, drive: mean(f.flux) * FRAMES, hits: hits(f.flux), low: 100 * sum(f.low) / sum(f.whole), kick: 100 * sum(f.lowFlux) / (sum(f.flux) || 1),
    high: 100 * sum(f.high) / sum(f.whole), centre: sum(f.centre.map((c, i) => c * f.whole[i])) / sum(f.whole), crest: 20 * Math.log10(peak / Math.sqrt(power / pcm.length || 1e-12)),
    buildLevel: db(mean(f.whole, f.count - third)) - db(mean(f.whole, 0, third)), buildDrive: 100 * (mean(f.flux, f.count - third) / (mean(f.flux, 0, third) || 1) - 1), thin: 100 * thin / Math.max(f.count, 1), intro: intro / FRAMES,
  };
}

const pad = (v, n) => String(v).padStart(n);

function scout() {
  const packs = option('--music-dir', process.env.MUSIC_DIR || 'D:/Music'), mixes = option('--mix', 'Main,Intensity 1,Intensity 2').split(','), only = (option('--only', '') || '').toLowerCase();
  const rows = [];
  for (const pack of fs.readdirSync(packs).filter(d => fs.statSync(path.join(packs, d)).isDirectory() && !d.startsWith('_')))
    for (const dir of fs.readdirSync(path.join(packs, pack)).filter(d => / \(RT [\d.]+\)$/.test(d))) {
      const piece = dir.replace(/ \(RT [\d.]+\)$/, '');
      if (only && !`${pack} ${piece}`.toLowerCase().includes(only)) continue;
      for (const mix of mixes) {
        const file = fs.readdirSync(path.join(packs, pack, dir)).find(f => f.endsWith(` ${mix}.wav`));
        if (!file) continue;
        const used = MUSIC.find(m => m[1] === pack && m[2] === piece);
        rows.push({ pack, piece, mix, used: used ? used[0].replace('Music', '') + (used[3] === mix ? '' : '~') : '', ...measure(path.join(packs, pack, dir, file)) });
        process.stderr.write('.');
      }
    }
  process.stderr.write('\n');
  const spread = key => { const values = rows.map(r => r[key]), m = mean(values), s = Math.sqrt(mean(values.map(v => (v - m) * (v - m)))) || 1; return v => (v - m) / s; };
  const scale = Object.fromEntries(Object.keys(WEIGHTS).map(key => [key, spread(key)]));
  for (const r of rows) r.score = Object.entries(WEIGHTS).reduce((s, [key, w]) => s + w * Math.max(-2.5, Math.min(2.5, scale[key](r[key]))), 0);
  rows.sort((a, b) => b.score - a.score);
  console.log('score  piece                 mix          pack        used      s   LUFS  LRA    TP    bpm pulse drive hits  low% kick% high% centre crest  build dB/%   thin% intro');
  for (const r of rows)
    console.log(`${pad(r.score.toFixed(2), 5)}  ${r.piece.padEnd(21)} ${r.mix.padEnd(12)} ${r.pack.split(' ')[0].padEnd(11)} ${r.used.padEnd(8)} ${pad(r.seconds.toFixed(0), 3)} ${pad(r.lufs.toFixed(1), 6)} ${pad(r.lra.toFixed(1), 4)} ${pad(r.peak.toFixed(1), 5)} ${pad(r.bpm.toFixed(1), 6)} ${pad(r.pulse.toFixed(2), 5)} ${pad(r.drive.toFixed(0), 5)} ${pad(r.hits.toFixed(1), 4)} ${pad(r.low.toFixed(1), 5)} ${pad(r.kick.toFixed(1), 5)} ${pad(r.high.toFixed(1), 5)} ${pad(r.centre.toFixed(0), 6)} ${pad(r.crest.toFixed(1), 5)} ${pad(r.buildLevel.toFixed(1), 5)}/${pad(r.buildDrive.toFixed(0), 4)} ${pad(r.thin.toFixed(0), 6)} ${pad(r.intro.toFixed(1), 5)}`);
  console.log(`used: the storey that plays the piece (~ in another mix). score: ${Object.entries(WEIGHTS).map(([k, w]) => `${w > 0 ? '+' : ''}${w} ${k}`).join(' ')} (each in spreads from the mean of these ${rows.length})`);
}

function timeline(file) {
  const pcm = decode(file), f = frames(pcm), every = +option('--every', 2), step = Math.round(every * FRAMES), usual = db(median(smooth(f.whole, 1)));
  console.log(`${path.basename(file)}: ${(pcm.length / RATE).toFixed(2)} s, ${tempo(f.flux).bpm.toFixed(1)} bpm\n   at s  level dB  bass dB  top dB  drive`);
  for (let from = 0; from < f.count; from += step) {
    const level = db(mean(f.whole, from, from + step)) - usual;
    console.log(`${pad((from / FRAMES).toFixed(1), 7)} ${pad(level.toFixed(1), 9)} ${pad((db(mean(f.low, from, from + step)) - usual).toFixed(1), 8)} ${pad((db(mean(f.high, from, from + step)) - usual).toFixed(1), 7)} ${pad((mean(f.flux, from, from + step) * FRAMES).toFixed(0), 6)}  ${'#'.repeat(Math.max(0, Math.round(20 + level * 2)))}`);
  }
}

// how a file goes round: its last 50 ms against its first, in level, in three bands and in the step from the last sample to the first
function seam(file) {
  const rate = 44100, pcm = decode(file, rate), n = Math.round(0.05 * rate), head = pcm.subarray(0, n), tail = pcm.subarray(pcm.length - n);
  const rms = x => { let s = 0; for (const v of x) s += v * v; return 10 * Math.log10(s / x.length + 1e-12); };
  const band = (x, lo, hi) => { let s = 0; for (let hz = lo; hz < hi; hz += 20) { let a = 0, b = 0; for (let i = 0; i < x.length; i++) { const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / x.length); a += x[i] * w * Math.cos(2 * Math.PI * hz * i / rate); b += x[i] * w * Math.sin(2 * Math.PI * hz * i / rate); } s += a * a + b * b; } return 10 * Math.log10(s + 1e-12); };
  let peak = 0, most = 0;
  for (let i = 0; i < pcm.length; i++) { peak = Math.max(peak, Math.abs(pcm[i])); if (i) most = Math.max(most, Math.abs(pcm[i] - pcm[i - 1])); }
  const second = Math.round(rate), l = loudness(file);
  console.log(`${path.basename(file)}: ${(pcm.length / rate).toFixed(3)} s, ${l.lufs.toFixed(1)} LUFS, LRA ${l.lra.toFixed(1)}, true peak ${l.peak.toFixed(1)} dBFS, sample peak ${(20 * Math.log10(peak)).toFixed(1)} dBFS (${peak >= 0.999 ? 'CLIPS' : 'no clipping'})`);
  console.log(`  last 50 ms ${rms(tail).toFixed(1)} dB, first 50 ms ${rms(head).toFixed(1)} dB (${(rms(head) - rms(tail)).toFixed(1)}); last second ${rms(pcm.subarray(pcm.length - second)).toFixed(1)} dB, first second ${rms(pcm.subarray(0, second)).toFixed(1)} dB, the whole ${rms(pcm).toFixed(1)} dB`);
  console.log(`  bands last/first: under 200 Hz ${band(tail, 20, 200).toFixed(1)}/${band(head, 20, 200).toFixed(1)} dB, 200-2000 Hz ${band(tail, 200, 2000).toFixed(1)}/${band(head, 200, 2000).toFixed(1)} dB, 2-8 kHz ${band(tail, 2000, 8000).toFixed(1)}/${band(head, 2000, 8000).toFixed(1)} dB`);
  console.log(`  the step over the seam ${Math.abs(pcm[0] - pcm[pcm.length - 1]).toFixed(4)} (last ${pcm[pcm.length - 1].toFixed(4)}, first ${pcm[0].toFixed(4)}); the greatest step inside the file ${most.toFixed(4)}`);
}

function levels() {
  for (const [name] of MUSIC) {
    const file = path.join(ROOT, 'sounds', 'music', `${name.toLowerCase()}.flac`);
    if (!fs.existsSync(file)) continue;
    const l = loudness(file);
    console.log(`${name.padEnd(13)} ${pad(l.lufs.toFixed(1), 6)} LUFS  LRA ${pad(l.lra.toFixed(1), 4)}  true peak ${pad(l.peak.toFixed(1), 5)} dBFS  ${(fs.statSync(file).size / 1048576).toFixed(1)} MB`);
  }
}

const files = flag => process.argv.slice(process.argv.indexOf(flag) + 1).filter((a, i, all) => !a.startsWith('--') && !(all[i - 1] || '').startsWith('--every'));
if (process.argv.includes('--timeline')) files('--timeline').forEach(timeline);
else if (process.argv.includes('--seam')) files('--seam').forEach(seam);
else if (process.argv.includes('--levels')) levels();
else scout();
