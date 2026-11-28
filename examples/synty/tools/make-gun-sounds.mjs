// The walker's gun sounds (Code/SyntyGun.gs), synthesised: sounds/rifle_shot.wav, pistol_shot.wav, mag_swap.wav and
// dry_fire.wav, 44.1 kHz mono 16 bit. A shot is a crack (a few milliseconds of bright noise), a body (darker noise over
// tens of milliseconds), a thump (a sine falling an octave and a half) and a tail with a few early echoes; the
// magazine swap is three mechanical sounds (the release, the new magazine seated, the bolt), the dry fire one click.
//   node tools/make-gun-sounds.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'sounds');
const rate = 44100;
let seed = 0x2f6e2b1;
const noise = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return ((seed >>> 0) / 0xffffffff) * 2 - 1; };

function lowpassed(n, hz) {
  const a = 1 - Math.exp(-2 * Math.PI * hz / rate), o = new Float32Array(n);
  let y = 0;
  for (let i = 0; i < n; i++) { y += a * (noise() - y); o[i] = y; }
  return o;
}
function highpassed(n, hz) {
  const a = 1 - Math.exp(-2 * Math.PI * hz / rate), o = new Float32Array(n);
  let y = 0;
  for (let i = 0; i < n; i++) { const x = noise(); y += a * (x - y); o[i] = x - y; }
  return o;
}
function add(dst, at, src, gain, decay) {
  const start = Math.round(at * rate);
  for (let i = 0; i < src.length && start + i < dst.length; i++) dst[start + i] += src[i] * gain * Math.exp(-(i / rate) / decay);
}
function sweep(n, from, to, fall) {
  const o = new Float32Array(n);
  let phase = 0;
  for (let i = 0; i < n; i++) { const t = i / rate; phase += 2 * Math.PI * (to + (from - to) * Math.exp(-t / fall)) / rate; o[i] = Math.sin(phase); }
  return o;
}
function ping(n, hz) { const o = new Float32Array(n); for (let i = 0; i < n; i++) o[i] = Math.sin(2 * Math.PI * hz * i / rate); return o; }

function write(name, samples, drive) {
  let peak = 0;
  const shaped = samples.map(v => Math.tanh(v * drive));
  for (const v of shaped) peak = Math.max(peak, Math.abs(v));
  const fade = Math.round(0.02 * rate);
  const data = Buffer.alloc(shaped.length * 2);
  for (let i = 0; i < shaped.length; i++) {
    const end = Math.min(1, (shaped.length - i) / fade);
    data.writeInt16LE(Math.round(shaped[i] / peak * 0.94 * end * 32767), i * 2);
  }
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28);
  head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(data.length, 40);
  fs.writeFileSync(path.join(out, name), Buffer.concat([head, data]));
  console.log(name, (shaped.length / rate).toFixed(2) + ' s');
}

function shot(name, o) {
  const n = Math.round(o.seconds * rate), s = new Float32Array(n);
  add(s, 0, highpassed(n, 2500), 1.0, o.crack);
  add(s, 0, lowpassed(n, o.bodyHz), 2.4, o.body);
  add(s, 0, sweep(n, o.thumpFrom, o.thumpTo, 0.03), 1.1, o.thump);
  const tail = lowpassed(n, o.tailHz);
  add(s, 0.004, tail, 1.0, o.tail);
  for (const [delay, gain] of [[0.037, 0.5], [0.071, 0.34], [0.113, 0.22], [0.171, 0.13]]) add(s, delay, tail, gain, o.tail * 0.8);
  write(name, s, 2.4);
}
shot('rifle_shot.wav', { seconds: 1.1, crack: 0.010, body: 0.055, bodyHz: 1700, thumpFrom: 170, thumpTo: 52, thump: 0.075, tail: 0.24, tailHz: 800 });
shot('pistol_shot.wav', { seconds: 0.8, crack: 0.007, body: 0.032, bodyHz: 2600, thumpFrom: 240, thumpTo: 85, thump: 0.045, tail: 0.15, tailHz: 1200 });

function click(s, at, gain, hz, ring) {
  const n = Math.round(0.12 * rate);
  add(s, at, highpassed(n, 1800), gain, 0.004);
  add(s, at, ping(n, hz), gain * 0.5, ring);
  add(s, at, ping(n, hz * 2.71), gain * 0.2, ring * 0.6);
}
function thunk(s, at, gain) {
  const n = Math.round(0.15 * rate);
  add(s, at, lowpassed(n, 900), gain * 2.2, 0.012);
  add(s, at, sweep(n, 230, 140, 0.02), gain * 0.8, 0.03);
}
{
  const s = new Float32Array(Math.round(1.35 * rate));
  click(s, 0.06, 0.6, 2300, 0.012);
  thunk(s, 0.2, 0.25);
  thunk(s, 0.8, 0.9);
  click(s, 0.81, 0.5, 1700, 0.014);
  click(s, 1.08, 0.8, 3100, 0.016);
  click(s, 1.14, 1.0, 2500, 0.02);
  thunk(s, 1.14, 0.5);
  write('mag_swap.wav', s, 1.4);
}
{
  const s = new Float32Array(Math.round(0.2 * rate));
  click(s, 0.01, 1.0, 2900, 0.012);
  thunk(s, 0.012, 0.3);
  write('dry_fire.wav', s, 1.4);
}
