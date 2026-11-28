// Synthesizes Pushover's sounds into sounds/*.wav (16-bit mono, 44.1 kHz). Original, generated audio.
//   node examples/pushover/tools/make-sounds.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'sounds');
mkdirSync(out, { recursive: true });
const RATE = 44100;

function wav(name, seconds, fn) {
  const n = Math.floor(RATE * seconds);
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(RATE, 24);
  b.writeUInt32LE(RATE * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  let seed = 12345;
  const noise = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2147483648 - 1; };
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const v = Math.max(-1, Math.min(1, fn(t, noise, t / seconds)));
    b.writeInt16LE(Math.round(v * 30000), 44 + i * 2);
  }
  writeFileSync(join(out, name), b);
}

// force gun: a falling filtered-noise whoosh with a low thump
let lp = 0;
wav('fire.wav', 0.35, (t, noise, u) => {
  const cutoff = 0.25 * Math.exp(-t * 9);
  lp += (noise() - lp) * cutoff;
  const thump = Math.sin(2 * Math.PI * (90 - 60 * u) * t) * Math.exp(-t * 18);
  return (lp * 2.2 + thump * 0.8) * Math.exp(-t * 7);
});
// impact: short knock with two damped modes
wav('hit.wav', 0.25, (t, noise) => (Math.sin(2 * Math.PI * 160 * t) * 0.7 + Math.sin(2 * Math.PI * 410 * t) * 0.3) * Math.exp(-t * 22) + noise() * 0.3 * Math.exp(-t * 60));
// score: two-note chime
wav('score.wav', 0.6, t => {
  const f = t < 0.12 ? 880 : 1318.5;
  const tt = t < 0.12 ? t : t - 0.12;
  return (Math.sin(2 * Math.PI * f * t) + 0.3 * Math.sin(4 * Math.PI * f * t)) * 0.5 * Math.exp(-tt * 6);
});
// round: a horn chord swelling and fading
wav('round.wav', 1.2, (t, _, u) => {
  const env = Math.min(1, t * 8) * (1 - u);
  return [220, 277.18, 329.63].reduce((s, f) => s + Math.sign(Math.sin(2 * Math.PI * f * t)) * 0.12 + Math.sin(2 * Math.PI * f * t) * 0.15, 0) * env;
});
console.log('wrote sounds/fire.wav hit.wav score.wav round.wav');
