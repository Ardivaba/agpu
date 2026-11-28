// Raw takes -> game-ready variations + manifest.
//   trim silence, slice sequences at onsets, short fades, seamless crossfaded loops, mono for positional one-shots,
//   per-category loudness (momentary max for one-shots, integrated for loops), true peak <= -1 dBTP, clip check.
//   node process.mjs [--only id,id]          the game files: the takes (or slices) picks.json names, in its order
//   node process.mjs --cand [--only id,id]   every candidate, processed the same way, into SFX_WORK/cand for scoring
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { SPEC } from "./spec.mjs";

const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const PROJECT = path.resolve(HERE, "../..");                                  // examples/hypercube
const WORK = process.env.SFX_WORK || "C:/Users/Shadow/sfxdev";                // raw takes and temp files (not committed)
const FF = process.env.FFMPEG || path.resolve(PROJECT, "../../.toolchain/ffmpeg/bin/ffmpeg.exe");
const RAW = path.join(WORK, "raw");
const OUT = process.env.SFX_OUT || path.join(PROJECT, "sounds/sfx");
const TMP = path.join(WORK, "tmp", String(process.pid));   // per process: workers can run side by side
const SR = 48000;
const EXT = ".flac";
const SEG = 2.0, SEGF = 0.25;

// asset loudness per category (LUFS): one-shots by momentary max, loops (amb, drone) integrated.
// The narrator sits at about -18 LUFS integrated (measured from sounds/voice), so SFX are placed around it.
export const CATS = {
  foley:    { lufs: -26, duck: 0.3 },
  impact:   { lufs: -16, duck: 0.5 },
  mech:     { lufs: -20, duck: 0.5 },
  creature: { lufs: -19, duck: 0.5 },
  water:    { lufs: -21, duck: 0.5 },
  ui:       { lufs: -25, duck: 0.2 },
  stinger:  { lufs: -17, duck: 0.6 },
  music:    { lufs: -19, duck: 0.4 },
  amb:      { lufs: -30, duck: 0.5 },
  drone:    { lufs: -27, duck: 0.5 },
};

const args = process.argv.slice(2);
const only = args.includes("--only") ? args[args.indexOf("--only") + 1].split(",") : null;
const CAND = args.includes("--cand");
// picks.json: id -> the candidate keys in the game ("t4", or "t2s3" = slice 3 of take 2), best first. The first ones
// fill the slots already listed in project.json, the rest are appended (Sfx.gs variant lists). Drafted from the
// scores (qa/), then checked by hand.
const PICKS = fs.existsSync(path.join(HERE, "picks.json")) ? JSON.parse(fs.readFileSync(path.join(HERE, "picks.json"), "utf8")) : {};
const candIndex = {};
fs.mkdirSync(TMP, { recursive: true });

function decode(file, ch) {
  const out = path.join(TMP, "dec.f32");
  execFileSync(FF, ["-v", "error", "-y", "-i", file, "-ac", String(ch), "-ar", String(SR), "-f", "f32le", out]);
  const b = fs.readFileSync(out);
  return new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4).slice();
}
function encode(pcm, ch, file, filter) {
  const inp = path.join(TMP, "enc.f32");
  fs.writeFileSync(inp, Buffer.from(pcm.buffer));
  const a = ["-v", "error", "-y", "-f", "f32le", "-ac", String(ch), "-ar", String(SR), "-i", inp];
  if (filter) a.push("-af", filter);
  a.push("-sample_fmt", "s16", "-ar", String(SR), file);
  execFileSync(FF, a);
}
function measureSpawn(file) {
  const r = require_spawn(FF, ["-hide_banner", "-nostats", "-v", "verbose", "-i", file, "-af", "apad=pad_dur=0.5,ebur128=peak=true:framelog=verbose", "-f", "null", "-"]);
  return parse(r);
}
import { spawnSync } from "node:child_process";
function require_spawn(cmd, a) { return spawnSync(cmd, a, { encoding: "utf8", maxBuffer: 1 << 28 }).stderr; }
function parse(txt) {
  let mmax = -99;
  for (const m of txt.matchAll(/ M:\s*(-?[\d.]+|-inf)/g)) { const v = parseFloat(m[1]); if (isFinite(v) && v > mmax) mmax = v; }
  const I = parseFloat((txt.match(/I:\s+(-?[\d.]+) LUFS/g) || []).pop()?.match(/-?[\d.]+/)[0] ?? "-99");
  const tp = parseFloat((txt.match(/Peak:\s+(-?[\d.]+|-inf) dBFS/g) || []).pop()?.match(/-?[\d.]+|-inf/)[0] ?? "-99");
  return { mmax, I, tp };
}

const db = x => 20 * Math.log10(Math.max(x, 1e-9));
function env(pcm, ch, win) {             // peak envelope per window of `win` frames (mono view)
  const n = Math.floor(pcm.length / ch / win), e = new Float32Array(n);
  for (let i = 0; i < n; i++) { let m = 0; for (let j = i * win * ch; j < (i + 1) * win * ch; j++) m = Math.max(m, Math.abs(pcm[j])); e[i] = m; }
  return e;
}
function cut(pcm, ch, a, b) { return pcm.slice(a * ch, b * ch); }
function fade(pcm, ch, inMs, outMs) {
  const n = pcm.length / ch, fi = Math.min(n, Math.round(inMs * SR / 1000)), fo = Math.min(n, Math.round(outMs * SR / 1000));
  for (let i = 0; i < fi; i++) for (let c = 0; c < ch; c++) pcm[i * ch + c] *= i / fi;
  for (let i = 0; i < fo; i++) for (let c = 0; c < ch; c++) pcm[(n - 1 - i) * ch + c] *= Math.sin(0.5 * Math.PI * i / fo) ** 2;
  return pcm;
}
// trim: start 4 ms before the first window above -50 dB re peak, end when the tail falls under -60 dB re peak
function trim(pcm, ch) {
  const W = 96, e = env(pcm, ch, W); let pk = 0; for (const v of e) pk = Math.max(pk, v);
  const on = pk * 10 ** (-50 / 20), off = pk * 10 ** (-60 / 20);
  let s = 0; while (s < e.length && e[s] < on) s++;
  let t = e.length - 1; while (t > s && e[t] < off) t--;
  return cut(pcm, ch, Math.max(0, s * W - 192), Math.min(pcm.length / ch, (t + 1) * W + 480));
}
// onsets of a sequence take: segments [start, end) in frames
function slices(pcm, ch, gap = 0.05, split = true) {   // gap: seconds of quiet that end a hit; split: a new hit cuts the one before
  const W = 240, e = env(pcm, ch, W);   // 5 ms windows
  let pk = 0; for (const v of e) pk = Math.max(pk, v);
  const hi = pk * 10 ** (-22 / 20), lo = pk * 10 ** (-34 / 20);
  const segs = []; let i = 0;
  while (i < e.length) {
    if (e[i] < hi) { i++; continue; }
    let s = i; while (s > 0 && e[s - 1] < e[s] && e[s - 1] > lo * 0.3) s--;       // back to the foot of the rise
    let j = i, quiet = 0, segPk = 0;
    while (j < e.length) {
      segPk = Math.max(segPk, e[j]);
      if (e[j] < Math.max(lo, segPk * 10 ** (-40 / 20))) { if (++quiet >= Math.round(gap * SR / 240)) break; } else quiet = 0;
      if (split && j - s > 24 && e[j] > segPk * 0.7 && e[j - 1] < segPk * 0.25 && quiet === 0) { j--; break; } // a new hit starts
      j++;
    }
    const a = Math.max(0, s * W - 96), b = Math.min(pcm.length / ch, j * W);
    if ((b - a) / SR > 0.06) segs.push({ a, b, pk: segPk });
    i = j + 1;
  }
  return segs;
}
// seamless loop: crossfade the last X frames into the first X (equal power), length n - X
function makeLoop(pcm, ch, xs) {
  const n = pcm.length / ch, X = Math.min(Math.floor(n / 3), Math.round(xs * SR)), L = n - X;
  const out = new Float32Array(L * ch);
  for (let i = 0; i < L; i++) for (let c = 0; c < ch; c++) {
    let v = pcm[i * ch + c];
    if (i < X) { const t = i / X; v = v * Math.sin(0.5 * Math.PI * t) + pcm[(L + i) * ch + c] * Math.cos(0.5 * Math.PI * t); }
    out[i * ch + c] = v;
  }
  return out;
}
// fundamental of a pitched one-shot (autocorrelation over 60 ms after the attack), for the sampler's base note
function pitchOf(pcm, ch) {
  const m = new Float32Array(pcm.length / ch); for (let i = 0; i < m.length; i++) { let s = 0; for (let c = 0; c < ch; c++) s += pcm[i * ch + c]; m[i] = s / ch; }
  const a = Math.round(0.03 * SR), N = Math.round(0.08 * SR); if (m.length < a + N + 2000) return 0;
  let best = 0, bl = 0;
  for (let lag = Math.round(SR / 2000); lag < Math.round(SR / 60); lag++) {
    let s = 0, e1 = 0, e2 = 0; for (let i = a; i < a + N; i++) { s += m[i] * m[i + lag]; e1 += m[i] * m[i]; e2 += m[i + lag] * m[i + lag]; }
    const r = s / Math.sqrt(e1 * e2 + 1e-12); if (r > best + 1e-3) { best = r; bl = lag; }
    if (best > 0.9 && r < best - 0.2) break;     // first strong peak
  }
  return bl ? +(SR / bl).toFixed(1) : 0;
}
// the strongest partial (glass and bells are inharmonic: the ear hears the loudest ring), 150 Hz-5 kHz, 4096 samples after the attack
function peakOf(pcm, ch) {
  const m = new Float32Array(pcm.length / ch); for (let i = 0; i < m.length; i++) { let s = 0; for (let c = 0; c < ch; c++) s += pcm[i * ch + c]; m[i] = s / ch; }
  const a = Math.round(0.02 * SR), N = 8192; if (m.length < a + N) return 0;
  let best = 0, bf = 0;
  for (let f = 150; f < 5000; f *= 1.0015) {
    let re = 0, im = 0; const w = 2 * Math.PI * f / SR;
    for (let i = 0; i < N; i++) { const h = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N), v = m[a + i] * h; re += v * Math.cos(w * i); im += v * Math.sin(w * i); }
    const e = re * re + im * im; if (e > best) { best = e; bf = f; }
  }
  return +bf.toFixed(1);
}
const NOTES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const noteName = hz => { if (!hz) return ""; const m = Math.round(69 + 12 * Math.log2(hz / 440)); return NOTES[m % 12] + (Math.floor(m / 12) - 1); };

function finish(pcm, ch, s, file) {
  // gain to the category target, then a safety limiter at -1.5 dBFS sample peak, then verify
  const tmp = file + ".pre" + EXT;
  encode(pcm, ch, tmp);
  const m0 = measureSpawn(tmp);
  const loop = !!s.loop, target = CATS[s.cat].lufs;
  const have = loop ? m0.I : m0.mmax;
  let g = target - have;
  // never above -1 dBTP. Transient-heavy hits stay under the target, unless the spec allows `limit` dB of peak limiting
  // (impacts that must carry weight: a fast limiter shaves the crack and keeps the body)
  g = Math.min(g, -1.3 - m0.tp + (s.limit || 0));
  const lim = s.limit ? ",alimiter=limit=0.84:attack=1:release=30:level=false" : "";
  encode(pcm, ch, file, `volume=${g.toFixed(2)}dB${lim}`);
  fs.unlinkSync(tmp);
  let m = measureSpawn(file);
  for (let k = 0; k < 3 && m.tp > -1.0; k++) { g -= m.tp + 1.3; encode(pcm, ch, file, `volume=${g.toFixed(2)}dB${lim}`); m = measureSpawn(file); }
  return { mmax: m.mmax, I: m.I, tp: m.tp, gainDb: +g.toFixed(2), filter: `volume=${g.toFixed(2)}dB${lim}` };
}

const manifest = fs.existsSync(path.join(OUT, "manifest.json")) ? JSON.parse(fs.readFileSync(path.join(OUT, "manifest.json"), "utf8")) : { events: {} };
for (const s of SPEC) {
  if (only && !only.includes(s.id)) continue;
  const dir = path.join(RAW, s.room);
  const takes = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => new RegExp(`^${s.id}_t\\d+\\.(wav|mp3)$`).test(f)).sort((a, b) => +a.match(/_t(\d+)\./)[1] - +b.match(/_t(\d+)\./)[1]) : [];
  if (!takes.length) continue;
  const ch = s.pos ? 1 : 2;
  const outDir = CAND ? path.join(WORK, "cand", s.room) : path.join(OUT, s.room); fs.mkdirSync(outDir, { recursive: true });
  const mine = CAND ? new RegExp(`^${s.id}__t\\d+(s\\d+)?\\${EXT}$`) : new RegExp(`^${s.id}_(seg|rev)?\\d+\\${EXT}$`);
  for (const f of fs.readdirSync(outDir)) if (mine.test(f)) fs.unlinkSync(path.join(outDir, f));
  const pieces = [];
  for (const t of takes) {
    const pcm = decode(path.join(dir, t), ch), tk = t.match(/_(t\d+)\./)[1];
    if (s.slice) {
      const segs = slices(pcm, ch, s.gap ?? 0.05, s.split ?? true);
      segs.forEach((g, k) => pieces.push({ pcm: cut(pcm, ch, g.a, g.b), pk: g.pk, from: t, key: `${tk}s${k + 1}` }));
    } else pieces.push({ pcm, from: t, key: tk });
  }
  let chosen = pieces;
  if (CAND) chosen = s.slice ? pieces.filter(p => p.pcm.length / ch / SR > 0.12) : pieces;
  else if (PICKS[s.id]) chosen = PICKS[s.id].map(k => pieces.find(p => p.key === k) || (() => { throw new Error(`picks.json: ${s.id} has no candidate ${k}`); })());
  else if (!s.slice) chosen = pieces.slice(0, s.n ?? pieces.length);
  else {
    // keep the most consistent hits: the strongest `keep`, alternating takes
    chosen = pieces.filter(p => p.pcm.length / ch / SR > 0.12).sort((a, b) => b.pk - a.pk).slice(0, s.keep || 8);
  }
  const files = [], qa = [], segs = [], revs = [];
  let n = 0;
  for (const p of chosen) {
    let pcm = s.loop ? p.pcm : trim(p.pcm, ch);
    const len = pcm.length / ch / SR;
    if (s.loop) {
      pcm = makeLoop(pcm, ch, Math.min(1.0, len * 0.15));
    } else {
      fade(pcm, ch, s.slice ? 1.5 : 2, Math.min(120, Math.max(8, len * 1000 * 0.12)));
    }
    if (s.cat === "music") {
      p.hz = s.tune === "peak" ? peakOf(pcm, ch) : pitchOf(pcm, ch);
      if (p.hz) {
        let q = 261.63 / p.hz;                        // play it q times faster: its fundamental lands on C4
        if (s.octave != null) q = 16.3516 * 2 ** s.octave / p.hz;   // a fixed C for every variation (glass: the detected octave varies)
        else { while (q > 1.5) q /= 2; while (q < 0.75) q *= 2; }   // the nearest C: same pitch class, least stretch (the prompt asked for middle C)
        if (Math.abs(q - 1) > 0.002) {
          const L = pcm.length / ch, M = Math.floor((L - 1) / q), r = new Float32Array(M * ch);
          for (let i = 0; i < M; i++) { const x = i * q, i0 = Math.floor(x), f = x - i0; for (let c2 = 0; c2 < ch; c2++) r[i * ch + c2] = pcm[i0 * ch + c2] * (1 - f) + pcm[(i0 + 1) * ch + c2] * f; }
          pcm = r;
        }
        p.hz = s.tune === "peak" ? peakOf(pcm, ch) : pitchOf(pcm, ch);   // check
      }
    }
    const name = CAND ? `${s.id}__${p.key}${EXT}` : `${s.id}_${++n}${EXT}`;
    const m = finish(pcm, ch, s, path.join(outDir, name));
    const secs = +(pcm.length / ch / SR).toFixed(3);
    const info = { file: `${s.room}/${name}`, secs, from: p.key, lufs: s.loop ? m.I : m.mmax, tp: m.tp };
    if (s.cat === "music") { info.hz = p.hz; info.note = noteName(p.hz); if (!p.hz) qa.push(`${name}: no pitch found`); }
    if (m.tp > -0.9) qa.push(`${name}: true peak ${m.tp}`);
    if (!s.loop && secs < Math.min(0.15, s.secs * 0.2)) qa.push(`${name}: very short (${secs}s)`);
    files.push(info);
    if (CAND) continue;
    // the Rewind's impacts heard backwards (played while the tape runs back): the same take reversed, same gain
    if (s.reverse) {
      // revLen: every reversed variation lasts exactly revLen s and ends on the hit, so the Rewind can start it revLen
      // before the playhead reaches the impact (the head of the take, faded at the cut, padded with silence in front)
      const L = pcm.length / ch, R = s.revLen ? Math.round(s.revLen * SR) : L, F = Math.round(0.06 * SR);
      const r = new Float32Array(R * ch);
      for (let i = 0; i < R; i++) {
        const j = R - 1 - i;                          // the source frame (from the start of the take)
        if (j >= L) continue;
        const w = s.revLen && j > R - F ? (R - j) / F : 1;
        for (let c = 0; c < ch; c++) r[i * ch + c] = pcm[j * ch + c] * w;
      }
      const rn = `${s.id}_rev${n}${EXT}`;
      encode(r, ch, path.join(outDir, rn), m.filter);
      revs.push(`${s.room}/${rn}`);
    }
    // loops, until the engine can loop from GPU#: segments of the first take, SEG s apart with SEGF s sin² fades,
    // played back to back (Sfx.Seg2D / Sfx.SegAt) they rebuild the loop and take a new volume and pitch every SEG s
    if (s.loop && n === 1) {
      const L = pcm.length / ch, P = Math.round(SEG * SR), F = Math.round(SEGF * SR), count = Math.floor(L / P);
      for (let k = 0; k < count; k++) {
        const seg = new Float32Array((P + F) * ch);
        for (let i = 0; i < P + F; i++) {
          const src = ((k * P - (F >> 1) + i) % L + L) % L;
          const w = i < F ? Math.sin(0.5 * Math.PI * i / F) ** 2 : i >= P ? Math.cos(0.5 * Math.PI * (i - P) / F) ** 2 : 1;
          for (let c = 0; c < ch; c++) seg[i * ch + c] = pcm[src * ch + c] * w;
        }
        const sn = `${s.id}_seg${k + 1}${EXT}`;
        encode(seg, ch, path.join(outDir, sn), `volume=${m.gainDb}dB`);
        segs.push(`${s.room}/${sn}`);
      }
    }
  }
  if (CAND) { candIndex[s.id] = { room: s.room, cat: s.cat, loop: !!s.loop, slice: !!s.slice, n: s.n ?? s.keep ?? files.length, prompt: s.prompt, files };
    fs.mkdirSync(path.join(WORK, "cand", "index"), { recursive: true });   // one file per event: workers never race
    fs.writeFileSync(path.join(WORK, "cand", "index", s.id + ".json"), JSON.stringify(candIndex[s.id], null, 1));
    console.log(`${s.room}/${s.id}: ${files.length} candidates`); continue; }
  manifest.events[s.id] = {
    room: s.room, category: s.cat, positional: !!s.pos, loop: !!s.loop, priority: s.pri, ...(s.cat === "music" ? { baseHz: +(16.3516 * 2 ** (s.octave ?? 4)).toFixed(2) } : {}),
    gain: 1, pitch: s.pitch, volume: s.vol, duck: CATS[s.cat].duck, prompt: s.prompt, files, qa, ...(segs.length ? { segments: segs, segmentPeriod: SEG, segmentFade: SEGF } : {}), ...(revs.length ? { reversed: revs, ...(s.revLen ? { reversedLength: s.revLen } : {}) } : {}),
  };
  console.log(`${s.room}/${s.id}: ${files.length} files ${files.map(f => f.secs + "s/" + f.lufs + "/" + f.tp + (f.note ? "/" + f.note : "")).join(" ")} ${qa.join("; ")}`);
}
if (CAND) process.exit(0);
manifest.format = { sampleRate: SR, bits: 16, ext: EXT, loudness: "one-shots: momentary max LUFS per category; loops: integrated LUFS; true peak <= -1 dBTP", categories: CATS };
fs.writeFileSync(path.join(OUT, "manifest.json"), JSON.stringify(manifest, null, 1));
