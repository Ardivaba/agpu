// The walker's gun sounds (Code/SyntyGun.gs) from the developer's other projects, in place of the synthesised ones of
// make-gun-sounds.mjs: sounds/rifle_shot.wav (battlefield's M4A1), pistol_shot.wav (its USP), mag_swap.wav (the USP's
// magazine out, then in, timed to the reload clips) and dry_fire.wav (gamejam_3's revolver), 44.1 kHz mono 16 bit.
//   node tools/import-gun-sounds.mjs [--workspace <the folder with battlefield and gamejam_3>]
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const at = process.argv.indexOf('--workspace');
const WORK = at > 0 ? process.argv[at + 1] : path.resolve(ROOT, '..', '..', '..');
const FFMPEG = path.join(ROOT, '..', '..', '.toolchain', 'ffmpeg', 'bin', 'ffmpeg.exe');
const RATE = 44100;
const BATTLEFIELD = path.join(WORK, 'battlefield', 'Assets', 'weapons'), GAMEJAM = path.join(WORK, 'gamejam_3', 'Assets', 'sounds', 'weapons');

function read(file) {
  if (!fs.existsSync(file)) throw new Error('missing ' + file);
  const pcm = execFileSync(FFMPEG, ['-loglevel', 'error', '-i', file, '-f', 's16le', '-ac', '1', '-ar', String(RATE), 'pipe:1'], { maxBuffer: 256 << 20 });
  const samples = new Float32Array(pcm.length >> 1);
  for (let i = 0; i < samples.length; i++) samples[i] = pcm.readInt16LE(i * 2) / 32768;
  return samples;
}
function write(name, samples, peak, seconds) {
  let n = seconds ? Math.min(samples.length, seconds * RATE | 0) : samples.length, loud = 0;
  for (let i = 0; i < n; i++) loud = Math.max(loud, Math.abs(samples[i]));
  const pcm = Buffer.alloc(n * 2), fade = RATE * 0.05 | 0;
  for (let i = 0; i < n; i++) pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i] / (loud || 1) * peak * Math.min(1, (n - 1 - i) / fade))) * 32767), i * 2);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + pcm.length, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(RATE, 24); head.writeUInt32LE(RATE * 2, 28);
  head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(pcm.length, 40);
  fs.writeFileSync(path.join(ROOT, 'sounds', name), Buffer.concat([head, pcm]));
  console.log(`${name}: ${(n / RATE).toFixed(2)} s`);
}

write('rifle_shot.wav', read(path.join(BATTLEFIELD, 'm4a1', 'm4a1_5.wav')), 0.95, 1.6);
write('pistol_shot.wav', read(path.join(BATTLEFIELD, 'usp', 'usp_fire_alt_2.wav')), 0.95, 1.4);
write('dry_fire.wav', read(path.join(GAMEJAM, 'revolver_dry_1.wav')), 0.8, 0.5);
// the magazine out and in, where the reload clips have them (SyntyGun plays this from the reload's start: at its own
// pace for the rifle's 2.33 s, a quarter faster for the pistol's 2 s)
{
  const out = read(path.join(BATTLEFIELD, 'usp', 'magazine_remove.wav')), into = read(path.join(BATTLEFIELD, 'usp', 'magazine_insert.wav'));
  const swap = new Float32Array(2.2 * RATE | 0);
  for (const [part, when] of [[out, 0.55], [into, 1.45]]) for (let i = 0; i < part.length && (when * RATE | 0) + i < swap.length; i++) swap[(when * RATE | 0) + i] += part[i];
  write('mag_swap.wav', swap, 0.9);
}
