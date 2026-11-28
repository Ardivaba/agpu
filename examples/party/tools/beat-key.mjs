// node examples/party/tools/beat-key.mjs <song file> [sound files]
// The key a song is in and the note a short sound plays, so the dance floor's tones can be tuned to its song. The song
// is decoded to mono with the repo's ffmpeg; the strength of every semitone from C2 to B5 is summed into the twelve
// pitch classes and laid against the major and minor key profiles: the best fit is the key. A sound's note is its
// strongest period by autocorrelation. Printed for each sound: the ratio that brings it onto the song's tonic, which
// is TUNE in tools/beat-table.mjs.
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const FFMPEG = process.env.FFMPEG || path.join(REPO, '.toolchain/ffmpeg/bin/ffmpeg.exe');
const RATE = 11025, NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88], MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

function decode(file) {
  const raw = execFileSync(FFMPEG, ['-loglevel', 'error', '-i', file, '-f', 's16le', '-ac', '1', '-ar', String(RATE), 'pipe:1'], { maxBuffer: 256 << 20 });
  const out = new Float32Array(raw.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = raw.readInt16LE(i * 2) / 32768;
  return out;
}
function chroma(pcm) {
  const size = 4096, hop = 2048, classes = new Float64Array(12), window = Float32Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / size));
  for (let from = 0; from + size <= pcm.length; from += hop)
    for (let note = 0; note < 48; note++) {
      const w = 2 * Math.PI * 65.4064 * 2 ** (note / 12) / RATE, k = 2 * Math.cos(w);
      let a = 0, b = 0;
      for (let i = 0; i < size; i++) { const v = pcm[from + i] * window[i] + k * a - b; b = a; a = v; }
      classes[note % 12] += Math.sqrt(Math.max(a * a + b * b - k * a * b, 0));
    }
  return classes;
}
function fit(classes, profile, tonic) {
  let mx = 0, my = 0;
  for (let i = 0; i < 12; i++) { mx += classes[(i + tonic) % 12]; my += profile[i]; }
  mx /= 12; my /= 12;
  let xy = 0, xx = 0, yy = 0;
  for (let i = 0; i < 12; i++) { const x = classes[(i + tonic) % 12] - mx, y = profile[i] - my; xy += x * y; xx += x * x; yy += y * y; }
  return xy / Math.sqrt(xx * yy);
}
function pitch(pcm) {
  let peak = 0, at = 0;
  for (let i = 0; i < pcm.length; i++) if (Math.abs(pcm[i]) > peak) { peak = Math.abs(pcm[i]); at = i; }
  const from = Math.min(at + Math.round(0.02 * RATE), Math.max(pcm.length - 2048, 0)), size = Math.min(2048, pcm.length - from);
  let best = 0, lag = 0;
  for (let l = Math.round(RATE / 1200); l <= Math.round(RATE / 70) && l < size; l++) {
    let sum = 0, a = 0, b = 0;
    for (let i = 0; i + l < size; i++) { sum += pcm[from + i] * pcm[from + i + l]; a += pcm[from + i] ** 2; b += pcm[from + i + l] ** 2; }
    const score = sum / Math.sqrt(a * b || 1);
    if (score > best + 0.02) { best = score; lag = l; }
  }
  return { hz: lag ? RATE / lag : 0, sure: best };
}

const [song, ...sounds] = process.argv.slice(2);
if (!song) throw new Error('beat-key: a song file is wanted');
const classes = chroma(decode(song)), keys = [];
for (let tonic = 0; tonic < 12; tonic++) { keys.push([fit(classes, MAJOR, tonic), tonic, 'major']); keys.push([fit(classes, MINOR, tonic), tonic, 'minor']); }
keys.sort((a, b) => b[0] - a[0]);
console.log(`${path.basename(song)}: ${keys.slice(0, 4).map(k => `${NAMES[k[1]]} ${k[2]} ${k[0].toFixed(3)}`).join(' · ')}`);
console.log(`  pitch classes ${NAMES.map((n, i) => `${n} ${(classes[i] / Math.max(...classes)).toFixed(2)}`).join('  ')}`);
const tonic = 261.6256 * 2 ** (keys[0][1] / 12);
for (const file of sounds) {
  const { hz, sure } = pitch(decode(file));
  if (!hz) { console.log(`${path.basename(file)}: no note found`); continue; }
  const semis = 12 * Math.log2(hz / 261.6256), near = Math.round(semis);
  let tune = tonic / hz;
  while (tune > Math.SQRT2) tune /= 2;
  while (tune < Math.SQRT1_2) tune *= 2;
  console.log(`${path.basename(file)}: ${hz.toFixed(1)} Hz, ${NAMES[((near % 12) + 12) % 12]} ${((semis - near) * 100).toFixed(0)} cents (sure ${sure.toFixed(2)}); TUNE ${tune.toFixed(4)} brings it onto ${NAMES[keys[0][1]]}`);
}
