// The audio lab's test signals, synthesised here (no recorded or licensed audio): `node tools/make_sounds.mjs`.
// Every file is mono 32-bit float, 48 kHz, written to ../sounds/. Deterministic (seeded noise), so the WAVs are
// reproducible bit for bit and the measurements in tests/audio-lab know exactly what went in.
//
//   click.wav      one sample at 0.7 (2 ms in), 0.1 s long: the impulse. Captured, it IS the system's response.
//   sweep.wav      exponential sine sweep 40 Hz .. 20 kHz over 3 s (Farina) at 0.5, 20 ms fades, then 1 s silence;
//                  the harness deconvolves the capture by it into an impulse response with a high signal to noise.
//   burst.wav      0.5 s of pink noise at 0.5 rms-ish with 5 ms ramps, then 2.5 s silence: interrupted-noise RT60.
//   clap.wav       a hand clap: three 1 ms noise spikes and a 40 ms tail, band-passed around 1-3 kHz: for echoes.
//   speech.wav     3 s of speech-like babble: a glottal pulse train (110..150 Hz, jittered) through moving vowel
//                  formants, 4 syllables a second, with fricative noise bursts. Not words, but the ear treats it as a voice.
//   engine.wav     a 2 s seamless loop of a four-stroke four-cylinder at 1500 rpm: 50 Hz firing pulses with harmonics,
//                  intake noise and a little exhaust rasp. Loops on whole firing cycles.
//   tone1k.wav     1 s of a 1 kHz sine at 0.4, exactly 1000 cycles: a seamless loop whose pitch the Doppler check reads.
//   tone250.wav    1 s of a 250 Hz sine, 250 cycles: the low partner of tone1k (Doppler is the same ratio for both).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const RATE = 48000;
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "sounds");

function writeWav(name, samples) {
  const n = samples.length, wav = Buffer.alloc(44 + n * 4);
  wav.write("RIFF", 0, "latin1"); wav.writeUInt32LE(36 + n * 4, 4); wav.write("WAVEfmt ", 8, "latin1");
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(3, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(RATE, 24);
  wav.writeUInt32LE(RATE * 4, 28); wav.writeUInt16LE(4, 32); wav.writeUInt16LE(32, 34); wav.write("data", 36, "latin1");
  wav.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) wav.writeFloatLE(samples[i], 44 + i * 4);
  fs.writeFileSync(path.join(OUT, name), wav);
  console.log(`${name}: ${(n / RATE).toFixed(3)} s, peak ${samples.reduce((m, v) => Math.max(m, Math.abs(v)), 0).toFixed(3)}`);
}

// a small PCG-ish generator: deterministic white noise in [-1, 1)
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
  };
}

// pink noise (Paul Kellet's filter) from white
function pinkNoise(n, seed) {
  const w = rng(seed), out = new Float32Array(n);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  for (let i = 0; i < n; i++) {
    const x = w();
    b0 = 0.99886 * b0 + x * 0.0555179; b1 = 0.99332 * b1 + x * 0.0750759; b2 = 0.96900 * b2 + x * 0.1538520;
    b3 = 0.86650 * b3 + x * 0.3104856; b4 = 0.55000 * b4 + x * 0.5329522; b5 = -0.7616 * b5 - x * 0.0168980;
    out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + x * 0.5362) * 0.11;
    b6 = x * 0.115926;
  }
  return out;
}

// RBJ biquad band-pass (constant 0 dB peak gain), in place
function bandpass(x, f0, q) {
  const w0 = 2 * Math.PI * f0 / RATE, al = Math.sin(w0) / (2 * q), a0 = 1 + al;
  const b0 = al / a0, b2 = -al / a0, a1 = -2 * Math.cos(w0) / a0, a2 = (1 - al) / a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const y = b0 * x[i] + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = y; x[i] = y;
  }
  return x;
}

function normalise(x, peak) {
  let m = 0;
  for (const v of x) m = Math.max(m, Math.abs(v));
  for (let i = 0; i < x.length; i++) x[i] *= peak / m;
  return x;
}

fs.mkdirSync(OUT, { recursive: true });

{ // click
  const x = new Float32Array(RATE / 10);
  x[96] = 0.7;   // 2 ms in: a voice that starts a frame late, or a resampler that eats its first sample, still plays it
  writeWav("click.wav", Array.from(x));
}

{ // exponential sweep
  const T = 3, f1 = 40, f2 = 20000, n = T * RATE, L = T / Math.log(f2 / f1), x = new Float32Array(n + RATE);
  for (let i = 0; i < n; i++) {
    const t = i / RATE, fade = Math.min(1, t / 0.02, (T - t) / 0.02);
    x[i] = 0.5 * fade * Math.sin(2 * Math.PI * f1 * L * (Math.exp(t / L) - 1));
  }
  writeWav("sweep.wav", Array.from(x));
}

{ // interrupted pink noise
  const on = RATE / 2, x = new Float32Array(3 * RATE), p = pinkNoise(on, 7);
  for (let i = 0; i < on; i++) x[i] = p[i] * Math.min(1, i / 240, (on - i) / 240);
  normalise(x, 0.6);
  writeWav("burst.wav", Array.from(x));
}

{ // clap
  const n = Math.round(0.25 * RATE), x = new Float32Array(n), w = rng(11);
  for (const [t0, a] of [[0, 1], [0.008, 0.8], [0.017, 0.9]]) {
    const i0 = Math.round(t0 * RATE);
    for (let i = 0; i < 0.001 * RATE; i++) x[i0 + i] += a * w() * Math.exp(-i / 20);
  }
  const t0 = Math.round(0.02 * RATE);
  for (let i = 0; i < 0.04 * RATE; i++) x[t0 + i] += 0.5 * w() * Math.exp(-i / (0.008 * RATE));
  bandpass(x, 1400, 0.8);
  bandpass(x, 2200, 0.9);
  normalise(x, 0.7);
  writeWav("clap.wav", Array.from(x));
}

{ // speech-like babble
  const n = 3 * RATE, x = new Float32Array(n), w = rng(23);
  // vowels: formant triples (Hz) for a, e, i, o, u
  const V = [[730, 1090, 2440], [530, 1840, 2480], [270, 2290, 3010], [570, 840, 2410], [300, 870, 2240]];
  const syll = 0.25, glottal = new Float32Array(n);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE, s = Math.floor(t / syll), u = (t % syll) / syll;
    const f0 = 130 + 20 * Math.sin(2 * Math.PI * 0.7 * t) + 8 * Math.sin(2 * Math.PI * 5.1 * t) - 15 * u;
    phase += f0 / RATE;
    if (phase >= 1) { phase -= 1 + 0.01 * w(); glottal[i] = 1; }
    const voiced = (s % 7 !== 6) ? 1 : 0;   // every seventh syllable is a pause
    glottal[i] *= voiced * Math.pow(Math.sin(Math.PI * Math.min(1, u * 1.25)), 0.6);
  }
  // shape the pulses into a glottal wave (one-pole low-pass), then a formant bank whose vowel moves per syllable
  let lp = 0;
  for (let i = 0; i < n; i++) { lp = lp * 0.97 + glottal[i]; glottal[i] = lp; }
  const block = 480;
  const st = [0, 1, 2].map(() => ({ x1: 0, x2: 0, y1: 0, y2: 0 }));
  for (let b = 0; b < n; b += block) {
    const t = b / RATE, s = Math.floor(t / syll), u = (t % syll) / syll;
    const va = V[(s * 3) % 5], vb = V[(s * 3 + 3) % 5];
    for (let k = 0; k < 3; k++) {
      const f = va[k] + (vb[k] - va[k]) * u * u, q = 5 + 3 * k, w0 = 2 * Math.PI * f / RATE, al = Math.sin(w0) / (2 * q), a0 = 1 + al;
      const b0 = al / a0, b2 = -al / a0, a1 = -2 * Math.cos(w0) / a0, a2 = (1 - al) / a0, g = [1, 0.6, 0.3][k];
      const z = st[k];
      for (let i = b; i < Math.min(n, b + block); i++) {
        const y = b0 * glottal[i] + b2 * z.x2 - a1 * z.y1 - a2 * z.y2;
        z.x2 = z.x1; z.x1 = glottal[i]; z.y2 = z.y1; z.y1 = y;
        x[i] += g * y;
      }
    }
  }
  // fricatives: a "s"/"sh" noise burst at the start of every third syllable
  const fr = new Float32Array(n);
  for (let s = 0; s * syll < 3; s++) {
    if (s % 3 !== 1) continue;
    const i0 = Math.round(s * syll * RATE), len = Math.round(0.07 * RATE);
    for (let i = 0; i < len && i0 + i < n; i++) fr[i0 + i] = w() * Math.sin(Math.PI * i / len);
  }
  bandpass(fr, 5000, 1.5);
  for (let i = 0; i < n; i++) x[i] += 0.5 * fr[i];
  normalise(x, 0.6);
  writeWav("speech.wav", Array.from(x));
}

{ // engine loop: 2 s = 100 firing cycles at 50 Hz
  const n = 2 * RATE, x = new Float32Array(n), w = rng(31), firing = 50, per = RATE / firing;
  for (let i = 0; i < n; i++) {
    const c = Math.floor(i / per), u = (i % per) / per, a = 0.85 + 0.15 * Math.sin(c * 2.3) * Math.sin(c * 0.7);
    // a firing pulse: a fast attack, a decaying ring at the exhaust resonance, harmonics of the crank (25 Hz)
    const pulse = a * Math.exp(-u * 6) * (Math.sin(2 * Math.PI * u) + 0.5 * Math.sin(2 * Math.PI * 3 * u + 0.3));
    const ring = 0.25 * a * Math.exp(-u * 9) * Math.sin(2 * Math.PI * 180 * u / firing);
    const crank = 0.25 * Math.sin(2 * Math.PI * 25 * i / RATE) + 0.12 * Math.sin(2 * Math.PI * 75 * i / RATE + 1);
    x[i] = pulse + ring + crank + 0.08 * w() * Math.exp(-u * 3);
  }
  // a rasp: band-passed noise, gated by the firing
  const r = new Float32Array(n);
  for (let i = 0; i < n; i++) r[i] = w() * Math.exp(-((i % per) / per) * 4);
  bandpass(r, 1800, 1.2);
  for (let i = 0; i < n; i++) x[i] += 0.6 * r[i];
  normalise(x, 0.6);
  writeWav("engine.wav", Array.from(x));
}

for (const [name, f] of [["tone1k.wav", 1000], ["tone250.wav", 250]]) {
  const x = new Float32Array(RATE);
  for (let i = 0; i < RATE; i++) x[i] = 0.4 * Math.sin(2 * Math.PI * f * i / RATE);
  writeWav(name, Array.from(x));
}
