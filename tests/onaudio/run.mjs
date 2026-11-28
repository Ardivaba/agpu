#!/usr/bin/env node
// OnAudio (procedural voices of GPU components) end to end: the player renders the audio mix into a WAV
// (--audio-capture, paced by --dt instead of a device) with Vulkan validation on, and the waveform is checked.
// Output in tests/onaudio/out/.
//
//   node tests/onaudio/run.mjs          all tests
//   node tests/onaudio/run.mjs pan      only the named tests
//
// tone60, tone144  a 440 Hz sine whose amplitude follows a [State] field changed every tick: right pitch, the
//                  amplitude follows the field, no gaps and no clicks (bounded second difference) at 60 and 144 fps
// pitch            the frequency follows a [State] field (100..500 Hz): continuous phase through the changes
// pan              a voice crossing in front of the listener from left to right: the stereo balance follows it
// loops            GPU-driven voice slots (Sound.Loop2D / Loop / Stop): a refreshed loop plays and wraps, fades out once
//                  the calls stop, a positional one is panned and attenuated by its range, Stop cuts it at once
// channels         Sound.Play2D( id, volume, pitch, channel ): a second play on a channel cuts the first within ~60 ms,
//                  a play on another channel doesn't
// silent           a project without OnAudio renders nothing (the capture holds only silence)
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { writeTone220 } from "./tone_wav.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const NATIVE = path.resolve(HERE, "..", "..");
const OUT = path.join(HERE, "out");
const PLAYER = process.env.SGPU_TEST_PLAYER || path.join(NATIVE, "build", "sgpu-player.exe");
const TOOLCHAIN = path.join(NATIVE, ".toolchain");
const env = { ...process.env, VK_ADD_LAYER_PATH: path.join(TOOLCHAIN, "vvl") };
const only = process.argv.slice(2).filter(a => !a.startsWith("--"));
const RATE = 48000;

fs.mkdirSync(OUT, { recursive: true });

const results = [];
function check(test, name, cond, detail) {
  results.push({ test, name, ok: !!cond, detail });
  console.log(`  ${cond ? "ok  " : "FAIL"} ${name}${detail !== undefined ? `  (${detail})` : ""}`);
}

// copies tests/onaudio/<project> to out/<name>, runs it headless and returns the captured stereo samples
function capture(name, project, frames, dt, prepare) {
  const dir = path.join(OUT, name);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.cpSync(path.join(HERE, project), dir, { recursive: true, filter: s => !s.includes(`${path.sep}.sgpu`) });
  if (prepare) prepare(dir);
  const wav = path.join(OUT, `${name}.wav`);
  fs.rmSync(wav, { force: true });
  const r = spawnSync(PLAYER, [dir, "--headless", "--frames", String(frames), "--dt", String(dt), "--validation",
    "--tools", TOOLCHAIN, "--audio-capture", wav], { env, encoding: "utf8", timeout: 600000, windowsHide: true });
  const output = (r.stdout || "") + (r.stderr || "");
  const m = /SGPU_RESULT (\{.*\})/.exec(output);
  const result = m ? JSON.parse(m[1]) : null;
  check(name, "player ran without validation errors", r.status === 0 && result && result.validation_errors === 0,
    result ? `exit ${r.status}, ${result.validation_errors} validation errors` : output.slice(-400));
  if (!fs.existsSync(wav)) { check(name, "capture written", false); return null; }
  const b = fs.readFileSync(wav);
  check(name, "capture is 32-bit float stereo at 48 kHz", b.toString("latin1", 0, 4) === "RIFF" && b.readUInt16LE(20) === 3 &&
    b.readUInt16LE(22) === 2 && b.readUInt32LE(24) === RATE);
  const f = new Float32Array(b.buffer.slice(b.byteOffset + 44, b.byteOffset + b.length));
  const n = f.length / 2;
  const L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i++) { L[i] = f[2 * i]; R[i] = f[2 * i + 1]; }
  const expect = Math.round(frames * dt * RATE);
  check(name, "capture length = frames x dt", Math.abs(n - expect) <= 2, `${n} vs ${expect}`);
  return { L, R, n };
}

function firstSound(c) {
  for (let i = 0; i < c.n; i++) if (Math.abs(c.L[i]) > 1e-6 || Math.abs(c.R[i]) > 1e-6) return i;
  return -1;
}
// longest run of exact silence in both channels from `from` on (a gap in the stream)
function longestGap(c, from) {
  let run = 0, worst = 0;
  for (let i = from; i < c.n; i++) {
    if (c.L[i] === 0 && c.R[i] === 0) { if (++run > worst) worst = run; } else run = 0;
  }
  return worst;
}
// max |x[i+1] - 2 x[i] + x[i-1]|: bounded by w^2 * amplitude for a smooth tone; a click (step) is far above it
function maxD2(x, from) {
  let worst = 0, at = -1;
  for (let i = from + 1; i < x.length - 1; i++) {
    const d = Math.abs(x[i + 1] - 2 * x[i] + x[i - 1]);
    if (d > worst) { worst = d; at = i; }
  }
  return { worst, at };
}
// per-window values: rms and frequency (from the first to the last interpolated zero crossing in the window)
function windows(x, from, size) {
  const out = [];
  for (let w = from; w + size <= x.length; w += size) {
    let s = 0, first = -1, last = -1, count = 0;
    for (let i = w; i < w + size; i++) {
      s += x[i] * x[i];
      if (i > w && (x[i - 1] < 0) !== (x[i] < 0)) {
        const at = i - 1 + x[i - 1] / (x[i - 1] - x[i]);
        if (first < 0) first = at;
        last = at;
        count++;
      }
    }
    const hz = count > 1 ? (count - 1) / 2 / ((last - first) / RATE) : 0;
    out.push({ t: (w - from + size / 2) / RATE, rms: Math.sqrt(s / size), hz });
  }
  return out;
}
// best correlation of measured values with expected(t + lag) over lags 0..maxLag seconds
function bestCorrelation(ts, vals, expected, maxLag) {
  let best = { r: -2, lag: 0 };
  for (let lag = -maxLag; lag <= maxLag; lag += 0.002) {
    const e = ts.map(t => expected(t + lag));
    const mv = vals.reduce((a, b) => a + b, 0) / vals.length, me = e.reduce((a, b) => a + b, 0) / e.length;
    let sxy = 0, sxx = 0, syy = 0;
    for (let i = 0; i < vals.length; i++) { const a = vals[i] - mv, b = e[i] - me; sxy += a * b; sxx += a * a; syy += b * b; }
    const r = sxy / Math.sqrt(sxx * syy);
    if (r > best.r) best = { r, lag };
  }
  return best;
}

function toneTest(name, frames, dt) {
  console.log(`\n${name}: 440 Hz, amplitude 0.25 + 0.2 sin(2pi 0.7 t) from a [State] field, ${(1 / dt).toFixed(0)} fps`);
  const c = capture(name, "tone", frames, dt);
  if (!c) return null;
  const s = firstSound(c);
  check(name, "sound starts within 100 ms", s >= 0 && s < 0.1 * RATE, `${(s / RATE * 1000).toFixed(1)} ms`);
  const gap = longestGap(c, s);
  check(name, "continuous stream (no gaps after the start)", gap <= 2, `longest silence ${gap} samples`);
  let lr = 0;
  for (let i = 0; i < c.n; i++) lr = Math.max(lr, Math.abs(c.L[i] - c.R[i]));
  check(name, "left = right", lr < 1e-6);
  const w = windows(c.L, s, 960);
  const hz = w.reduce((a, b) => a + b.hz, 0) / w.length;
  check(name, "pitch 440 Hz", Math.abs(hz - 440) < 0.5, `${hz.toFixed(2)} Hz`);
  const amp = w.map(x => x.rms * Math.SQRT2);
  const mx = Math.max(...amp), mn = Math.min(...amp);
  check(name, "amplitude range follows the field (0.05 .. 0.45)", Math.abs(mx - 0.45) < 0.02 && Math.abs(mn - 0.05) < 0.02, `${mn.toFixed(3)} .. ${mx.toFixed(3)}`);
  const corr = bestCorrelation(w.map(x => x.t), amp, t => 0.25 + 0.2 * Math.sin(2 * Math.PI * 0.7 * t), 0.2);
  check(name, "amplitude follows the field over time", corr.r > 0.995, `r = ${corr.r.toFixed(4)} at lag ${(corr.lag * 1000).toFixed(0)} ms`);
  const om = 2 * Math.PI * 440 / RATE;
  const d2 = maxD2(c.L, s + 2);
  check(name, "no clicks (second difference within the tone's own bound)", d2.worst < om * om * 0.45 * 1.2, `${d2.worst.toFixed(5)} at ${d2.at}, bound ${(om * om * 0.45 * 1.2).toFixed(5)}`);
  return amp;
}

const tests = {
  tone60: () => toneTest("tone60", 150, 1 / 60),
  tone144: () => toneTest("tone144", 360, 1 / 144),
  pitch: () => {
    console.log("\npitch: frequency 300 + 200 sin(2pi 0.5 t) Hz from a [State] field, 60 fps");
    const c = capture("pitch", "pitch", 150, 1 / 60);
    if (!c) return;
    const s = firstSound(c);
    check("pitch", "continuous stream", longestGap(c, s) <= 2);
    const w = windows(c.L, s, 2400);
    const hz = w.map(x => x.hz);
    check("pitch", "frequency sweeps 100 .. 500 Hz", Math.min(...hz) < 140 && Math.max(...hz) > 470, `${Math.min(...hz).toFixed(0)} .. ${Math.max(...hz).toFixed(0)} Hz`);
    const corr = bestCorrelation(w.map(x => x.t), hz, t => 300 + 200 * Math.sin(2 * Math.PI * 0.5 * t), 0.2);
    check("pitch", "frequency follows the field", corr.r > 0.99, `r = ${corr.r.toFixed(4)}`);
    const om = 2 * Math.PI * 500 / RATE;
    const d2 = maxD2(c.L, s + 2);
    check("pitch", "phase continuous (no clicks)", d2.worst < om * om * 0.4 * 1.2, `${d2.worst.toFixed(5)} at ${d2.at}, bound ${(om * om * 0.4 * 1.2).toFixed(5)}`);
  },
  pan: () => {
    console.log("\npan: a 330 Hz voice crossing in front of the listener from left to right in 2 s, 60 fps");
    const c = capture("pan", "pan", 150, 1 / 60);
    if (!c) return;
    const s = firstSound(c);
    check("pan", "continuous stream", longestGap(c, s) <= 2);
    const wl = windows(c.L, s, 2400), wr = windows(c.R, s, 2400);
    const ratio = wl.map((x, i) => x.rms / Math.max(wr[i].rms, 1e-9));
    check("pan", "starts on the left", ratio[0] > 3, `L/R ${ratio[0].toFixed(2)}`);
    check("pan", "ends on the right", ratio[ratio.length - 1] < 1 / 3, `L/R ${ratio[ratio.length - 1].toFixed(2)}`);
    let mono = true;
    for (let i = 1; i < ratio.length; i++) if (ratio[i] > ratio[i - 1] * 1.02) mono = false;
    check("pan", "the balance moves monotonically left to right", mono, ratio.map(r => r.toFixed(2)).join(" "));
    const mid = ratio.findIndex(r => r < 1);
    const tMid = wl[mid] ? wl[mid].t : -1;
    check("pan", "centred about when the voice passes in front (1 s)", Math.abs(tMid - 1.0) < 0.15, `${tMid.toFixed(2)} s`);
    const om = 2 * Math.PI * 330 / RATE, bound = om * om * 0.3 * Math.SQRT2 * 1.3;
    const dl = maxD2(c.L, s + 2), dr = maxD2(c.R, s + 2);
    check("pan", "no clicks while panning", dl.worst < bound && dr.worst < bound, `${dl.worst.toFixed(5)} / ${dr.worst.toFixed(5)}, bound ${bound.toFixed(5)}`);
  },
  loops: () => {
    // GPU-driven voice slots through the GPU# wrappers (loops/Code/Looper.glsl; tests/gsharp "sounds" runs Looper.gs)
    console.log("\nloops: a flat loop refreshed for 1 s, then a positional loop on the left stopped at 2.2 s, 60 fps");
    const c = capture("loops", "loops", 170, 1 / 60, dir => writeTone220(path.join(dir, "tone220.wav")));
    if (!c) return;
    const rms = (x, t0, t1) => { let s = 0; const a = Math.round(t0 * RATE), b = Math.round(t1 * RATE); for (let i = a; i < b; i++) s += x[i] * x[i]; return Math.sqrt(s / (b - a)); };
    const flatL = rms(c.L, 0.2, 0.9), flatR = rms(c.R, 0.2, 0.9);
    check("loops", "flat loop plays at its volume (0.5 x 0.5 sine)", Math.abs(flatL - 0.25 / Math.SQRT2) < 0.03 && Math.abs(flatL - flatR) < 1e-3,
      `L ${flatL.toFixed(3)} R ${flatR.toFixed(3)}`);
    const end = Math.round(0.98 * RATE);
    const gap = longestGap({ L: c.L.subarray(0, end), R: c.R.subarray(0, end), n: end }, Math.round(0.2 * RATE));
    check("loops", "the loop wraps without a gap (a 1 s file, refreshed past its end)", gap <= 2, `longest silence ${gap} samples`);
    const after = Math.max(rms(c.L, 1.4, 1.5), rms(c.R, 1.4, 1.5));
    check("loops", "un-refreshed loop faded out (silent 0.4 s after the last call)", after < 1e-3, after.toExponential(2));
    const pl = rms(c.L, 1.8, 2.1), pr = rms(c.R, 1.8, 2.1);
    check("loops", "positional loop on the left, attenuated by its range", pl > 3 * pr && Math.abs(pl - flatL * 2 * 0.4) < 0.02,   /* gain 0.4; the pan folds the right channel into the left */
      `L ${pl.toFixed(3)} R ${pr.toFixed(3)}`);
    const stopped = Math.max(rms(c.L, 2.34, 2.44), rms(c.R, 2.34, 2.44));
    check("loops", "Sound.Stop fades the loop out at once (before the no-refresh timeout would)", stopped < 1e-3, stopped.toExponential(2));
  },
  channels: () => {
    // Sound.Play2D( id, volume, pitch, channel ): channels/Code/Narrator.glsl (tests/gsharp "sounds" runs Narrator.gs)
    console.log("\nchannels: 0.5 then 0.1 on channel 1 (cut), 0.5 on channel 2 then 0.1 on channel 3 (overlap), 60 fps");
    const c = capture("channels", "channels", 120, 1 / 60, dir => writeTone220(path.join(dir, "tone220.wav")));
    if (!c) return;
    const rms = (t0, t1) => { let s = 0; const a = Math.round(t0 * RATE), b = Math.round(t1 * RATE); for (let i = a; i < b; i++) s += c.L[i] * c.L[i]; return Math.sqrt(s / (b - a)); };
    const loud = 0.5 * 0.5 / Math.SQRT2, quiet = 0.1 * 0.5 / Math.SQRT2;   // tone amplitude 0.5
    const first = rms(0.1, 0.25);
    check("channels", "the first line plays", Math.abs(first - loud) < 0.02, first.toFixed(3));
    // the fade: 5 ms windows from the first one that drops below the loud level to the first at the quiet level
    let t0 = -1, t1 = -1;
    for (let t = 0.25; t < 0.6; t += 0.005) {
      const r = rms(t, t + 0.005);
      if (t0 < 0 && r < loud * 0.85) t0 = t;
      if (t0 >= 0 && r < quiet * 1.3) { t1 = t; break; }
    }
    check("channels", "a second play on the same channel silences the first within ~60 ms", t0 > 0 && t1 > 0 && t1 - t0 <= 0.07,
      `${t0.toFixed(3)} -> ${t1.toFixed(3)} s`);
    const cut = rms(0.5, 0.75);
    check("channels", "then only the new line plays", Math.abs(cut - quiet) < 0.008, `${cut.toFixed(4)} (quiet line alone ${quiet.toFixed(4)})`);
    const both = rms(1.65, 1.95);
    check("channels", "a play on another channel doesn't cut it", both > loud * 0.75, `${both.toFixed(3)} (loud line alone ${loud.toFixed(3)})`);
  },
  silent: () => {
    console.log("\nsilent: no OnAudio component, nothing rendered");
    const dir = path.join(OUT, "silent-src");
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(path.join(dir, "Code"), { recursive: true });
    fs.copyFileSync(path.join(HERE, "tone", "scene.json"), path.join(dir, "scene.json"));
    fs.writeFileSync(path.join(dir, "Code", "Hum.glsl"), "[State] float Amp;\nvoid OnFixedUpdate() { Amp += iTickDelta; }\n");
    const rel = path.relative(HERE, dir);
    const c = capture("silent", rel, 60, 1 / 60);
    if (!c) return;
    check("silent", "only silence", firstSound(c) < 0);
  },
};

for (const [name, fn] of Object.entries(tests)) if (!only.length || only.includes(name)) fn();
const failed = results.filter(r => !r.ok);
console.log(`\nonaudio: ${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
