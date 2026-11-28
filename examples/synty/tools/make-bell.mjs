// A counter bell's ring (Code/SyntyHost.gs), synthesised: sounds/bell.wav, 44.1 kHz mono 16 bit, and its place in
// project.json's sounds before the voices (tools/make-voices.mjs puts the voices after every other sound).
// The ring is a struck cup: a bright click, then a handful of partials that are not a harmonic series, the high ones
// dying first.
//   node examples/synty/tools/make-bell.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const RATE = 44100, SECONDS = 1.6, n = Math.round(RATE * SECONDS), out = new Float32Array(n);
const PARTIALS = [[2093, 1, 0.55], [2093 * 2.76, 0.6, 0.32], [2093 * 5.4, 0.35, 0.16], [2093 * 8.93, 0.2, 0.08], [2093 * 1.005, 0.5, 0.6]];
for (let i = 0; i < n; i++) {
  const t = i / RATE;
  let v = 0;
  for (const [hz, gain, decay] of PARTIALS) v += Math.sin(2 * Math.PI * hz * t) * gain * Math.exp(-t / decay);
  out[i] = v * 0.28 + (t < 0.004 ? (Math.random() * 2 - 1) * 0.5 * (1 - t / 0.004) : 0);
}
const pcm = Buffer.alloc(n * 2);
for (let i = 0; i < n; i++) pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, out[i] * Math.min(1, (n - i) / (RATE * 0.05)))) * 32767), i * 2);
const head = Buffer.alloc(44);
head.write('RIFF', 0); head.writeUInt32LE(36 + pcm.length, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16);
head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(RATE, 24); head.writeUInt32LE(RATE * 2, 28);
head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(pcm.length, 40);
fs.writeFileSync(path.join(ROOT, 'sounds', 'bell.wav'), Buffer.concat([head, pcm]));

const manifest = path.join(ROOT, 'project.json'), project = JSON.parse(fs.readFileSync(manifest, 'utf8'));
const sounds = project.sgpu.events.sounds;
if (!sounds.includes('sounds/bell.wav')) {
  const voices = sounds.findIndex(s => s.startsWith('sounds/voice/'));
  sounds.splice(voices < 0 ? sounds.length : voices, 0, 'sounds/bell.wav');
  fs.writeFileSync(manifest, JSON.stringify(project, null, 2) + '\n');
}
console.log('sounds/bell.wav', SECONDS, 's; sound', sounds.indexOf('sounds/bell.wav'));
