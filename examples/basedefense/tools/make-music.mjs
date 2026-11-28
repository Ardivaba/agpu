// make-music.mjs — the game's music (Code/Audio.gs plays it): for each piece two records that go round together,
//   sounds/music/<piece>_calm.flac    the pack's "Intensity 1" mix, for the building phase
//   sounds/music/<piece>_drive.flac   the pack's "Main" mix, for a wave
// and sounds/music/music.json, which tools/make-sounds.mjs reads to list them for project.json and BaseSounds.gs.
//   node examples/basedefense/tools/make-music.mjs [--music-dir D:/Music]
//   node examples/basedefense/tools/make-sounds.mjs      (afterwards: it numbers them)
//
// The source is the music packs their owner has on disk: a folder a piece, called "<Title> (RT <seconds>)". The two
// mixes of a piece are the same length and tempo, so they are started together and crossfaded in time. The last RT
// seconds of each are the reverb's tail, which is to ring over the beginning of the next time round: a record here
// is the mix without its tail, the tail laid over its first seconds, so it loops without a seam. Stereo, 48 kHz,
// 16 bit, FLAC (an mp3 would put a gap at the seam). The records are committed (the packs are licensed and the
// repository is private); without the packs on disk this leaves them as they are.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.join(HERE, '..');
const option = (name, otherwise) => { const i = process.argv.indexOf(name); return i < 0 ? otherwise : process.argv[i + 1]; };
const MUSIC = option('--music-dir', process.env.MUSIC_DIR || 'D:/Music');
const FFMPEG = path.join(ROOT, '..', '..', '.toolchain', 'ffmpeg', 'bin', 'ffmpeg.exe');
const RATE = 48000, PEAK = 0.89, OUT = path.join(ROOT, 'sounds', 'music');
// [pack, piece, how loud the calm mix is, how loud the driving one (RMS)]: minor keys, the first at 114 and the second at 136 beats a minute
const PIECES = [
  ['Electronic Music Pack Vol. 6', 'High Grade', 0.07, 0.11],
  ['Electronic Music Pack Vol. 6', 'Preamp', 0.07, 0.11],
];

if (!fs.existsSync(MUSIC)) { console.log(`no music packs at ${MUSIC}: the records stay as they are`); process.exit(0); }
if (!fs.existsSync(FFMPEG)) throw new Error('no ffmpeg in the toolchain: node tools/fetch-toolchain.mjs');

function readWav(file) {
  const b = fs.readFileSync(file);
  let at = 12, fmt = null, data = null;
  while (at + 8 <= b.length) {
    const id = b.toString('ascii', at, at + 4), n = b.readUInt32LE(at + 4);
    if (id === 'fmt ') fmt = { tag: b.readUInt16LE(at + 8), channels: b.readUInt16LE(at + 10), rate: b.readUInt32LE(at + 12), bits: b.readUInt16LE(at + 22) };
    if (id === 'data') { data = b.subarray(at + 8, at + 8 + n); break; }
    at += 8 + n + (n & 1);
  }
  if (!fmt || !data || (fmt.tag !== 1 && fmt.tag !== 0xfffe) || ![16, 24].includes(fmt.bits)) throw new Error('not a 16 or 24 bit PCM wav: ' + file);
  if (fmt.rate !== RATE) throw new Error(`${file} is at ${fmt.rate} Hz: this expects ${RATE}`);
  const step = fmt.bits / 8, frames = Math.floor(data.length / (step * fmt.channels)), sides = [new Float32Array(frames), new Float32Array(frames)];
  for (let i = 0; i < frames; i++) for (let c = 0; c < 2; c++) {
    const o = (i * fmt.channels + Math.min(c, fmt.channels - 1)) * step;
    sides[c][i] = fmt.bits === 16 ? data.readInt16LE(o) / 32768 : data.readIntLE(o, 3) / 8388608;
  }
  return sides;
}

fs.mkdirSync(OUT, { recursive: true });
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'music-'));
const records = [];
for (const [pack, title, calmLoud, driveLoud] of PIECES) {
  const dir = fs.readdirSync(path.join(MUSIC, pack)).find(d => d.startsWith(title + ' (RT'));
  if (!dir) throw new Error(`no "${title}" in ${pack}`);
  const folder = path.join(MUSIC, pack, dir), tail = Math.round(+/\(RT\s*([0-9.]+)\)/.exec(dir)[1] * RATE);
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''), record = { title };
  for (const [mix, suffix, loud] of [['Intensity 1', 'calm', calmLoud], ['Main', 'drive', driveLoud]]) {
    const file = fs.readdirSync(folder).find(f => f.endsWith(` ${mix}.wav`));
    if (!file) throw new Error(`no ${mix} mix of ${title}`);
    const whole = readWav(path.join(folder, file)), length = whole[0].length - tail;
    let peak = 0, energy = 0;
    const loop = whole.map(side => { const once = new Float32Array(length); for (let i = 0; i < length; i++) { once[i] = side[i] + (i < tail ? side[length + i] : 0); peak = Math.max(peak, Math.abs(once[i])); energy += once[i] * once[i]; } return once; });
    const gain = Math.min(loud / Math.sqrt(energy / (length * 2)), PEAK / peak);
    const pcm = Buffer.alloc(44 + length * 4);
    pcm.write('RIFF', 0); pcm.writeUInt32LE(36 + length * 4, 4); pcm.write('WAVEfmt ', 8); pcm.writeUInt32LE(16, 16); pcm.writeUInt16LE(1, 20); pcm.writeUInt16LE(2, 22);
    pcm.writeUInt32LE(RATE, 24); pcm.writeUInt32LE(RATE * 4, 28); pcm.writeUInt16LE(4, 32); pcm.writeUInt16LE(16, 34); pcm.write('data', 36); pcm.writeUInt32LE(length * 4, 40);
    for (let i = 0; i < length; i++) for (let c = 0; c < 2; c++) pcm.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(loop[c][i] * gain * 32767))), 44 + (i * 2 + c) * 2);
    const rel = `sounds/music/${slug}_${suffix}.flac`, wav = path.join(work, `${slug}_${suffix}.wav`);
    fs.writeFileSync(wav, pcm);
    execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-i', wav, '-ac', '1', '-ar', '48000', '-sample_fmt', 's16', '-c:a', 'flac', '-compression_level', '8', path.join(ROOT, rel)]);
    fs.rmSync(wav);
    record[suffix] = rel; record.seconds = +(length / RATE).toFixed(3);
    console.log(`${(title + ' ' + suffix).padEnd(20)} ${(length / RATE).toFixed(2)} s round (a tail of ${(tail / RATE).toFixed(2)} s folded in), gain ${gain.toFixed(2)}, ${(fs.statSync(path.join(ROOT, rel)).size / 1e6).toFixed(1)} MB`);
  }
  records.push(record);
}
fs.rmSync(work, { recursive: true, force: true });
for (const name of fs.readdirSync(OUT)) if (name.endsWith('.flac') && !records.some(r => r.calm.endsWith('/' + name) || r.drive.endsWith('/' + name))) fs.rmSync(path.join(OUT, name));
fs.writeFileSync(path.join(OUT, 'music.json'), JSON.stringify(records, null, 1) + '\n');
console.log(`${records.length} pieces: now run make-sounds.mjs to number them`);
