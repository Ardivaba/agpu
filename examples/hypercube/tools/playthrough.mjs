// A scripted full playthrough of Hypercube, rooms 1 → 9 with June's story, recorded as one headless take (first person,
// with audio), plus a beat log: when each room was entered, its story events and the lines June spoke.
//
//   node examples/hypercube/tools/playthrough.mjs --out C:/Users/Shadow/Desktop/Hypercube_Drafts/playthrough_draft1.mp4
//   node examples/hypercube/tools/playthrough.mjs --rooms 3 --width 960 --height 540 --out C:/tmp/room3.mp4   (one room, to tune it)
//
//   node examples/hypercube/tools/playthrough.mjs --rooms 1.die,2-9 --no-video --check --check-pace --calibrate --width 640 --height 360 --out C:/tmp/pt.mp4
//
// Options: --project DIR (record a frozen copy), --rooms A-B (a sub-range: starts with F<A>; or a list such as
// 1.die,2-9: room 1's die variant, then 2 to 9), --width/--height (1920 x 1080), --no-video (just the event log and the
// beat log: fast checks), --cache DIR, --work DIR (a fixed work folder), --calibrate [N] (re-measure the walk-ons, at
// most N event-only runs, into tools/playthrough-walks.json, or --walks FILE), --dry EVENTS (what the calibration makes
// of an existing event log, no player), --robot (the old straight eased turns, no sway: compare).
// The video comes from the player's own recorder (H.264 + AAC, one process, --record-start / --record-stop on the --dt
// clock); --png makes it the old way (PNG frames in chunks of --chunk FRAMES, ffmpeg, the audio captured to a .wav).
//
// How it moves: inside a room the input is scripted from the arrival pose (where F<n> and the N guide leave him: 70 in
// in from the hatch he came through, facing into the room, level). Between rooms it presses N, the visitor's guide,
// which walks to the next hatch, through it and on to the next room's arrival spot by itself, so the take never drifts.
// The hand that moves the mouse is a person's: see "The hand" below.
//
// The game isn't bit-exact from run to run (event frames move by one, a physics room can settle a little differently),
// so a take is judged by its own event log: --check on the recording run itself.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
let project = path.resolve(here, '..');
const repo = path.resolve(here, '..', '..', '..');
const player = process.env.SGPU_VIDEO_PLAYER || path.join(repo, 'build', 'sgpu-player.exe');
const tools = path.join(repo, '.toolchain');
const ffmpeg = fs.existsSync(path.join(tools, 'ffmpeg', 'bin', 'ffmpeg.exe')) ? path.join(tools, 'ffmpeg', 'bin', 'ffmpeg.exe') : 'ffmpeg';
const FPS = 60;

const args = process.argv.slice(2);
const opt = { width: 1920, height: 1080, rooms: '1-9' };
for (let i = 0; i < args.length; i++) {
  const a = args[i], next = () => args[++i];
  if (a === '--out') opt.out = next();
  else if (a === '--project') project = path.resolve(next());
  else if (a === '--rooms') opt.rooms = next();
  else if (a === '--width') opt.width = +next();
  else if (a === '--height') opt.height = +next();
  else if (a === '--no-video') opt.noVideo = true;
  else if (a === '--cache') opt.cache = next();
  else if (a === '--chunk') opt.chunk = +next();
  else if (a === '--work') opt.work = next();
  else if (a === '--check') opt.check = true;
  else if (a === '--check-pace') opt.checkPace = true;
  else if (a === '--png') opt.png = true;
  else if (a === '--recorder') opt.png = false;
  else if (a === '--robot') opt.robot = true;
  else if (a === '--dry') opt.dry = next();
  else if (a === '--walks') opt.walks = next();
  else if (a === '--calibrate') opt.calibrate = /^[0-9]+$/.test(args[i + 1] || '') ? +next() : 6;
  else { console.error(`unknown option ${a}`); process.exit(2); }
}
if (!opt.out) { console.error('--out is required'); process.exit(2); }

// ---------------------------------------------------------------- the script language (times in seconds, room-relative)
const VK = { W: 87, A: 65, S: 83, D: 68, Shift: 16, Space: 32, R: 82, N: 78, K: 75, LMB: 1000, RMB: 1001 };
// The hand (opt.robot turns it off: the old straight eased turns, no sway). Every look is a human mouse move: a
// minimum-jerk stroke along a slightly bent path, Fitts-like in length (about 0.25 s for a few degrees, 0.6 s for a
// right angle), starting after a reaction delay, overshooting by a few percent and settling back with a short
// corrective stroke. Under it the view sways a little (sub-degree, 0.2-1.5 Hz: breathing and the hand) while a room
// script runs; the sway fades out before each walk on (the guide ignores the mouse). All of it from a seeded RNG
// (per room), so a take is deterministic and --check stays reliable. The mouse is merged per frame and rounded once
// (raw counts: 0.15° each, y down), so overlapping strokes add up exactly.
const COUNT = 0.15;
function rng32(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function hashStr(s) { let h = 2166136261; for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
const minJerk = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * u * (10 - 15 * u + 6 * u * u));
class Script {
  constructor() { this.ev = []; this.t0 = 0; this.marks = []; this.mouse = new Map(); this.sway = []; this.rng = rng32(1); }
  frame(t) { return Math.max(1, Math.round((this.t0 + t) * FPS)); }
  rand(a = 0, b = 1) { return a + (b - a) * this.rng(); }
  tap(t, key) { const f = this.frame(t); this.ev.push([f, `${VK[key] ?? key}:down`], [f + 3, `${VK[key] ?? key}:up`]); return this; }
  hold(from, to, key) { this.ev.push([this.frame(from), `${VK[key] ?? key}:down`], [this.frame(to), `${VK[key] ?? key}:up`]); return this; }
  // a view path over frames [f0, f1): p(u) is the offset (yaw°, pitch°) at u in [0, 1], p(0) = 0
  path(f0, f1, p) {
    let prev = [0, 0];
    for (let f = f0; f < f1; f++) {
      const q = p((f + 1 - f0) / (f1 - f0)), m = this.mouse.get(f) || [0, 0];
      m[0] += q[0] - prev[0]; m[1] += q[1] - prev[1]; this.mouse.set(f, m); prev = q;
    }
  }
  // turn the view right `yaw`° and down `pitch`°, done by `to` (a human stroke inside the window [from, to]).
  // o.raw: the whole window, eased (a steady turn, such as walking a circle); o.late: the stroke ends right at `to`
  look(from, to, yaw, pitch = 0, o = {}) {
    const A = Math.hypot(yaw, pitch);
    if (A < 1e-3) return this;
    const f0 = this.frame(from), f1 = Math.max(f0 + 1, this.frame(to));
    if (opt.robot || o.raw) { this.path(f0, f1, (u) => { const e = 0.5 - 0.5 * Math.cos(Math.PI * u); return [yaw * e, pitch * e]; }); return this; }
    const win = (f1 - f0) / FPS;
    const D = Math.min(win, (0.2 + 0.09 * Math.log2(1 + A / 3)) * this.rand(0.9, 1.12));
    const react = this.rand(0.15, 0.3);
    const start = o.late ? win - D : Math.min(react, win - D);
    const s0 = f0 + Math.round(start * FPS), s1 = Math.max(s0 + 1, s0 + Math.round(D * FPS));
    // overshoot 4-9 % (a small move barely), or now and then fall a little short; then a corrective stroke
    const big = Math.min(1, A / 12);
    const os = big * (this.rng() < 0.8 ? this.rand(0.04, 0.09) : -this.rand(0.02, 0.04));
    const pf = this.rand(0.7, 0.8), gap = 0.04;                   // the main stroke's share of the move, a beat, the settle
    const bend = A * this.rand(0.03, 0.08) * (this.rng() < 0.5 ? -1 : 1);   // the arc: off the straight line, sideways
    const ux = yaw / A, uy = pitch / A;
    this.path(s0, s1, (u) => {
      const a = u < pf ? (1 + os) * minJerk(u / pf) : u < pf + gap ? 1 + os : 1 + os - os * minJerk((u - pf - gap) / (1 - pf - gap));
      const side = bend * Math.sin(Math.PI * Math.min(1, u / pf)) ** 1.5;
      return [yaw * a - uy * side, pitch * a + ux * side];
    });
    return this;
  }
  // a glance: look over there (`yaw`, `pitch`), stay `dwell` s, look back; returns the time it's back
  glance(t, yaw, pitch = 0, dwell = 0.8) {
    const A = Math.hypot(yaw, pitch), d = 0.25 + 0.1 * Math.log2(1 + A / 3);
    this.look(t, t + d + 0.3, yaw, pitch);
    const back = t + d + 0.3 + dwell;
    this.look(back, back + d + 0.3, -yaw, -pitch);
    return back + d + 0.3;
  }
  // a new room: a look round for `secs` (two or three glances, seeded), ending on the heading it started from
  lookAround(t, secs = 2.2, side = 0) {
    const s = side || (this.rng() < 0.5 ? -1 : 1);
    const a = [s * this.rand(22, 38), -this.rand(4, 12)], b = [-s * this.rand(18, 30), -this.rand(0, 6)];
    const step = secs / 3;
    this.look(t, t + step, a[0], a[1]);
    this.look(t + step, t + 2 * step, b[0] - a[0], b[1] - a[1]);
    this.look(t + 2 * step, t + secs, -b[0], -b[1]);
    return this;
  }
  // waiting (listening to June): now and then a glance somewhere, each back where it started; nothing in the last 0.4 s
  idle(from, to) {
    let t = from + this.rand(0.6, 1.8);
    while (t + 3.2 < to) {
      const yaw = (this.rng() < 0.5 ? -1 : 1) * this.rand(8, 32), pitch = this.rand(-14, 10);
      t = this.glance(t, yaw, pitch, this.rand(0.5, 1.4)) + this.rand(1.5, 4.5);
    }
    return this;
  }
  // a room's script, from t0 (its own seeded RNG, so editing one room leaves the others' hands alone); it should be
  // solved by `length`, when N walks him on (the sway runs until then)
  room(n, key, length, fn) {
    this.rng = rng32(hashStr(`room ${key}`));
    this.marks.push({ room: n, key, at: this.t0, solveBy: this.t0 + length });
    this.sway.push([this.t0, this.t0 + length]);
    fn(this); return this;
  }
  input() {
    const ev = [...this.ev];
    // the sway: a few slow sines per axis, faded in and out of each room's stretch, so it sums to nothing over it
    if (!opt.robot) {
      const r = rng32(hashStr('sway'));
      const parts = (amps) => amps.map(([amp, lo, hi]) => ({ amp, hz: lo + (hi - lo) * r(), ph: Math.PI * 2 * r() }));
      const yawP = parts([[0.32, 0.18, 0.3], [0.16, 0.55, 0.9], [0.06, 1.1, 1.5]]);
      const pitchP = parts([[0.2, 0.22, 0.35], [0.1, 0.6, 1.0], [0.04, 1.2, 1.5]]);
      const wave = (ps, t) => ps.reduce((acc, p) => acc + p.amp * Math.sin(2 * Math.PI * p.hz * t + p.ph), 0);
      for (const [a, b] of this.sway) {
        const f0 = Math.round(a * FPS), f1 = Math.round(b * FPS) - 6;
        if (f1 - f0 < 120) continue;
        const env = (f) => Math.min(1, (f - f0) / 60, (f1 - f) / 60);
        const at = (f) => { const e = Math.max(0, env(f)), t = f / FPS; return [e * wave(yawP, t), e * wave(pitchP, t)]; };
        let prev = at(f0);
        for (let f = f0; f < f1; f++) { const q = at(f + 1), m = this.mouse.get(f) || [0, 0]; m[0] += q[0] - prev[0]; m[1] += q[1] - prev[1]; this.mouse.set(f, m); prev = q; }
      }
    }
    let cx = 0, cy = 0, sx = 0, sy = 0;
    for (const f of [...this.mouse.keys()].sort((a, b) => a - b)) {
      const [dx, dy] = this.mouse.get(f);
      cx += dx; cy += dy;
      const x = Math.round(cx / COUNT) - sx, y = Math.round(cy / COUNT) - sy;
      sx += x; sy += y;
      if (x || y) ev.push([f, `m:${x}:${y}`]);
    }
    return ev.sort((a, b) => a[0] - b[0]).map(([f, s]) => `${f}:${s}`).join(';');
  }
}

// ---------------------------------------------------------------- the rooms (filled per room; see ROOMS.md, STORY.md)
const ROOM = {};
// Chaining: after a room's script, N (the visitor's guide: it walks to the next hatch, through it and on to the next
// room's arrival spot) walks him on. How long that takes depends on where the script left him, so it's measured: each
// run finds his step into every room (the room's arrival sound) and keeps, per pair of scripts, the time from the first
// one's start to that step in tools/playthrough-walks.json. The next room's script starts SETTLE s after the step (the
// guide has stopped by then). --calibrate re-runs until those times stop changing. A script with `through: true` walks
// out through the exit by itself as its solve: no N, the next script starts once he's in.
const SETTLE = 2.5;
let walksFile = path.join(here, 'playthrough-walks.json');   // --walks FILE: another one (a separate calibration)
const readWalks = () => { try { return JSON.parse(fs.readFileSync(walksFile, 'utf8')); } catch { return {}; } };

import('./playthrough-rooms.mjs').then(({ default: rooms }) => { Object.assign(ROOM, rooms()); main(); });

// --rooms 3 / 1-9 / 4.die / 1.die,2-9: the scripts in order (a variant is one room's script under that key)
function plan() {
  const keys = [];
  for (const tok of opt.rooms.split(',')) {
    if (/^\d+\.[a-z]+$/i.test(tok)) keys.push(tok);
    else { const [x, y] = tok.split('-').map(Number); for (let n = x; n <= (y || x); n++) keys.push(String(n)); }
  }
  for (const k of keys) if (!ROOM[k]) { console.error(`no script for room ${k} in playthrough-rooms.mjs`); process.exit(2); }
  return keys;
}

function build(keys, walks) {
  const s = new Script();
  s.tap(0.03, 111 + parseInt(keys[0], 10));   // F<a>: start at room a's arrival spot
  let t = 0.5;
  keys.forEach((key, i) => {
    const r = ROOM[key], n = parseInt(key, 10), last = i === keys.length - 1;
    const pair = last ? null : `${key}>${keys[i + 1]}`;
    s.t0 = t;
    // he stays on after the script until June has said what she has to say in this room (measured: `stay`)
    const stay = r.through ? 0 : walks[`stay ${key}`] ?? 0;
    const leave = r.through ? 0 : r.length + stay;   // his step into the next room comes after this (room time)
    s.room(n, key, r.length + stay, (x) => {
      r.play(x);
      if (stay > 0) x.idle(r.length + 0.5, leave - 0.4);
      if (!last && !r.through) x.tap(leave, 'N');
    });
    const m = s.marks[s.marks.length - 1];
    Object.assign(m, { pair, leave, stay, length: r.length });
    if (last) { t += leave; return; }
    m.walk = walks[pair] ?? (r.through ? r.length : 2.5);
    t += leave + m.walk + SETTLE;
  });
  s.t0 = t;
  return s;
}

// his steps into rooms: the arrival sounds (Room: CameraHere), the first after each script's `leave`
function entries(s, lines, sounds) {
  const arrive = new Set(sounds.map((nm, i) => (/sfx\/global\/arrival_/.test(nm) ? i : -1)).filter((i) => i >= 0));
  const at = lines.map((l) => l.trim().split(/\s+/)).filter((c) => +c[1] === 1 && arrive.has(+c[2] % 1048576)).map((c) => +c[0] / FPS);
  const out = [{ room: s.marks[0].room, t: 0 }];
  s.marks.forEach((m, i) => {
    if (!m.pair) return;
    const t = at.find((x) => x >= m.at + m.leave - 0.05);
    out.push({ room: s.marks[i + 1].room, t: t ?? Infinity, pair: m.pair, walk: t === undefined ? null : t - m.at - m.leave, used: m.walk });
  });
  return out;
}

// June's lines in the take: { t, end, id, room } (the manifest's room tag; 0 = any room)
function voiceLines(lines, sounds) {
  const man = new Map(JSON.parse(fs.readFileSync(path.join(project, 'sounds', 'voice', 'manifest.json'), 'utf8')).lines.map((l) => [l.file, l]));
  const out = [];
  for (const l of lines) {
    const c = l.trim().split(/\s+/);
    if (+c[1] !== 1) continue;
    const line = man.get(sounds[+c[2] % 1048576] || '');
    if (line) out.push({ t: +c[0] / FPS, end: +c[0] / FPS + line.seconds, id: line.id, room: line.room });
  }
  return out;
}

// how long he stays on in each room after its script (calibration): the relief beat. At least LINGER s after the solve,
// past the end of June's solve line (*-SOLVED) and of any line she's in the middle of then; in the last room, until
// she's done (the finale, the report). Her queued lines for a room are dropped when he leaves it, so this is what
// decides what's heard
const BREATH = 1.2, LINGER = 6;
function stays(s, ins, said, lines) {
  const out = {};
  const solves = lines.map((l) => l.trim().split(/\s+/)).filter((c) => +c[1] === 1086).map((c) => ({ room: +c[2], t: +c[0] / FPS }));
  s.marks.forEach((m) => {
    if (m.leave === 0 && m.pair) return;   // a `through` script
    const end = m.at + (m.pair ? m.leave + 0.1 : 1e9);
    const solved = solves.find((v) => v.room === m.room && v.t >= m.at && v.t < end);
    if (!solved) { out[m.key] = m.stay; return; }
    let target;
    if (!m.pair) target = Math.max(solved.t + LINGER, ...said.filter((v) => v.t >= solved.t).map((v) => v.end + 3));
    else {
      target = solved.t + LINGER;
      const line = said.find((v) => v.room === m.room && /-SOLVED$/.test(v.id) && v.t >= solved.t - 0.1);
      if (line) target = Math.max(target, line.end + BREATH);
      for (const v of said) if (v.t < target && v.end > target - 0.3 && v.t >= solved.t - 10) target = Math.max(target, v.end + 0.6);
      // and what she says on about this room after the solve, line after line (the Instrument's story), if it follows on
      for (const v of said) if (v.room === m.room && !/-EXIT$/.test(v.id) && v.t > solved.t && v.t < Math.min(target + 1.8, solved.t + 14)) target = Math.max(target, v.end + BREATH);
    }
    out[m.key] = Math.min(60, Math.max(0, +(target - (m.at + m.length)).toFixed(2)));
  });
  return out;
}

function main() {
  if (opt.walks) walksFile = path.resolve(opt.walks);
  const keys = plan();
  if (opt.dry) {   // --dry EVENTS: what the calibration would make of an event log from this plan (no player)
    const s = build(keys, readWalks()), lines = fs.readFileSync(opt.dry, 'utf8').trim().split('\n');
    const sounds = JSON.parse(fs.readFileSync(path.join(project, 'project.json'), 'utf8')).sgpu.events.sounds;
    const all = entries(s, lines, sounds);
    for (const e of all.slice(1)) console.log(`walk ${e.pair}: ${e.walk?.toFixed(3)} (plan ${e.used?.toFixed(3)})`);
    console.log(stays(s, all, voiceLines(lines, sounds), lines));
    return;
  }
  fs.mkdirSync(path.dirname(path.resolve(opt.out)), { recursive: true });
  // the work folder: fixed with --work, so a run that was cut off resumes (--png: finished chunks are kept and skipped)
  const work = opt.work ? path.resolve(opt.work) : path.join(path.dirname(path.resolve(opt.out)), `.playthrough-${process.pid}`);
  fs.mkdirSync(work, { recursive: true });
  const events = path.join(work, 'events.txt');
  const sounds = JSON.parse(fs.readFileSync(path.join(project, 'project.json'), 'utf8')).sgpu.events.sounds;
  const t0 = Date.now();
  const play = (argv, label) => {
    let r;
    for (let attempt = 0; attempt < 3; attempt++) {   // a cold cache, or the shared GPU out of memory: run again
      r = spawnSync(player, argv, { cwd: repo, encoding: 'utf8', maxBuffer: 1 << 28 });
      fs.writeFileSync(path.join(work, `player-${label}.log`), (r.stdout || '') + (r.stderr || ''));
      if (/"ok":true/.test(r.stdout || '')) break;   // a cold shader cache can fail its first load: run again
    }
    const result = ((r.stdout || '').split('\n').find((l) => l.startsWith('SGPU_RESULT')) || '').replace('SGPU_RESULT ', '');
    console.log(`player ${label}: ${((Date.now() - t0) / 60000).toFixed(1)} min ${result}`);
    return r.stdout || '';
  };
  const setup = (s) => {
    const frames = Math.round((s.t0 + 2) * FPS);
    fs.writeFileSync(path.join(work, 'input.txt'), s.input());
    const base = [project, '--tools', tools, '--headless', '--dt', String(1 / FPS),
      '--width', String(opt.width), '--height', String(opt.height), '--input-file', path.join(work, 'input.txt'),
      ...(opt.cache ? ['--cache', opt.cache] : [])];
    return { frames, base };
  };
  // --calibrate [N]: event-only runs until the walk times hold still (a run can only be sure of the first room that
  // was off: the ones after it walked on from a different pose)
  const walks = readWalks();
  let steady = false;
  if (opt.calibrate) {
    for (let it = 1; it <= opt.calibrate; it++) {
      const s = build(keys, walks), { frames, base } = setup(s);
      console.log(`calibrate ${it}: ${frames} frames`);
      play([...base, '--frames', String(frames), '--event-log', events], `calibrate${it}`);
      if (fs.existsSync(events)) fs.copyFileSync(events, path.join(work, `events-calibrate${it}.txt`));
      const lines = fs.existsSync(events) ? fs.readFileSync(events, 'utf8').trim().split('\n') : [];
      const all = entries(s, lines, sounds), ins = all.slice(1);
      const st = stays(s, all, voiceLines(lines, sounds), lines);
      let moved = ins.filter((e) => e.walk == null || Math.abs(e.walk - e.used) > 2.5 / FPS).length;
      // a stay only grows within a calibration (her lines shift with it, so it could swing back and forth): steady once it covers them
      for (const m of s.marks) if (m.key in st && st[m.key] > m.stay + 0.25) moved++;
      for (const e of ins) {
        if (e.walk == null) { console.log(`calibrate: ${e.pair}: he never got into room ${e.room}`); break; }
        const d = e.walk - e.used;
        console.log(`calibrate: ${e.pair}: walk ${e.walk.toFixed(3)} s (was ${e.used.toFixed(3)}, ${d >= 0 ? '+' : ''}${d.toFixed(3)})`);
        if (moved) walks[e.pair] = +e.walk.toFixed(4);   // steady: keep the times this run used (its events stand for the take)
      }
      for (const m of s.marks) if (m.key in st) {
        console.log(`calibrate: stay in ${m.key} ${st[m.key].toFixed(2)} s after its script (was ${m.stay.toFixed(2)})`);
        if (moved) walks[`stay ${m.key}`] = Math.max(m.stay, st[m.key]);
      }
      fs.writeFileSync(walksFile, JSON.stringify(walks, null, 1) + '\n');
      if (!moved) { console.log('calibrate: steady'); steady = true; break; }
    }
  }
  const s = build(keys, walks), { frames, base } = setup(s);
  const seconds = frames / FPS;
  console.log(`playthrough: rooms ${opt.rooms}, ${seconds.toFixed(0)} s, ${frames} frames, ${opt.width}x${opt.height}${opt.robot ? ' (robot hand)' : ''} -> ${opt.out}`);
  const parts = [];
  let recorded = null;
  if (opt.noVideo && steady) console.log('(the last calibration run was this take: its event log stands)');
  else if (opt.noVideo) play([...base, '--frames', String(frames), '--event-log', events], 'events');
  else if (!opt.png) {
    // the player's own recorder (H.264 + AAC, one process): from just after F<a> to the end
    const out = play([...base, '--frames', String(frames), '--event-log', events, '--record-dir', work,
      '--record-start', '3', '--record-stop', String(frames - 1)], 'record');
    const rec = /SGPU_RECORD (\{.*\})/.exec(out);
    recorded = rec ? JSON.parse(rec[1]) : null;
    console.log(`recorder: ${rec ? rec[1] : 'no SGPU_RECORD line'}`);
  } else {
    // --png: the video in chunks of PNG frames (a 1080p PNG is about 2 MB: the whole take would not fit on the disk at
    // once): each run simulates from the start (deterministic) but saves only its chunk's frames, which are encoded and
    // deleted. The last run is the whole take: it also writes the event log and the audio.
    const chunk = opt.chunk || 11000;
    for (let from = 0; from < frames; from += chunk) {
      const to = Math.min(from + chunk, frames), last = to >= frames;
      const done = path.join(work, `part${parts.length}.mp4`);
      if (!last && fs.existsSync(done) && fs.existsSync(done + '.ok')) { console.log(`chunk ${from}-${to}: kept from an earlier run`); parts.push(done); continue; }
      const dir = path.join(work, 'frames');
      fs.rmSync(dir, { recursive: true, force: true });
      fs.mkdirSync(dir, { recursive: true });
      play([...base, '--frames', String(to), '--screenshots', dir, String(from),
        ...(last ? ['--event-log', events, '--audio-capture', path.join(work, 'audio.wav')] : [])], `${from}-${to}`);
      const part = path.join(work, `part${parts.length}.mp4`);
      const enc = spawnSync(ffmpeg, ['-y', '-loglevel', 'error', '-framerate', String(FPS), '-start_number', String(from + 1), '-i', path.join(dir, 'f%05d.png'),
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', part], { encoding: 'utf8' });
      if (enc.status !== 0) console.error(enc.stderr);
      else fs.writeFileSync(part + '.ok', '');
      parts.push(part);
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
  const lines = fs.existsSync(events) ? fs.readFileSync(events, 'utf8').trim().split('\n') : [];
  // where he really was: the rooms he stepped into (a walk that took longer or shorter than planned shows here)
  const ins = entries(s, lines, sounds);
  for (const e of ins.slice(1)) {
    if (e.walk == null) { console.log(`walk ${e.pair}: he never got into room ${e.room} -> FAIL`); process.exitCode = 1; continue; }
    const d = e.walk - e.used;
    if (Math.abs(d) > 0.25) console.log(`walk ${e.pair}: into room ${e.room} ${d.toFixed(2)} s off the plan (run --calibrate)`);
  }
  const roomAt = (sec) => { let n = ins[0].room; for (const e of ins) if (sec >= e.t) n = e.room; return n; };
  const enteredAt = (sec) => { let t = -Infinity; for (const e of ins) if (sec >= e.t) t = e.t; return t; };
  const cameFrom = (sec) => { let n = 0, p = 0; for (const e of ins) if (sec >= e.t) { p = n; n = e.room; } return p; };
  const log = [`# Hypercube playthrough beat log (${opt.rooms}), ${new Date().toISOString()}`, '# time  room  what'];
  for (const m of s.marks) log.push(`${fmt(m.at)}  ${m.room}  -- room ${m.key} script starts`);
  for (const e of ins.slice(1)) if (e.walk != null) log.push(`${fmt(e.t)}  ${e.room}  -- he steps into room ${e.room}`);
  // the pacing curve (PACING.md 6.1): RoomShow logs each Pace change as user event 1085 (a room, b pace, xyzw = Peril, Bed, Strain, time)
  const PACES = ['Arrive', 'Build', 'Peak', 'Hold', 'Exhale', 'Dead'];
  const paces = [];
  for (const l of lines) {
    const c = l.trim().split(/\s+/);
    if (+c[1] !== 1085) continue;
    const t = +c[0] / FPS, room = +c[2], pace = +c[3];
    paces.push({ t, room, pace, peril: +c[5], bed: +c[6] });
    log.push(`${fmt(t)}  ${room}  pace: ${PACES[pace] ?? pace}  (peril ${(+c[5]).toFixed(2)}, bed ${(+c[6]).toFixed(2)})`);
  }
  for (const l of lines) {
    const c = l.trim().split(/\s+/); const f = +c[0], type = +c[1], id = +c[2] % 1048576;   // a channel one-shot carries its channel in bits 20+
    if (type !== 1) continue;                    // sound events only
    const name = sounds[id] || `#${id}`;
    if (!/voice\//.test(name)) continue;          // June's lines (the SFX are in the event log)
    log.push(`${fmt(f / FPS)}  ${roomAt(f / FPS)}  June: ${path.basename(name).replace(/\.(mp3|flac|wav)$/, '')}`);
  }
  // June's voice (STORY.md "Dialogue pacing"): never two lines at once, every line on her channel (1), and a line tagged
  // for room N never starts while he's in room M. A new line may cut the one playing only as the finale's SG-OPEN, or
  // after a death cut (the narrator's near-silent one-shot on channel 1). The narrator's dropped lines are user event 1088.
  {
    const voiceLines = JSON.parse(fs.readFileSync(path.join(project, 'sounds', 'voice', 'manifest.json'), 'utf8')).lines;   // in Voice id order
    const man = new Map(voiceLines.map((l) => [l.file, l]));
    let prev = null, fails = 0;
    for (const l of lines) {
      const c = l.trim().split(/\s+/); const f = +c[0], type = +c[1];
      if (type === 1088) { log.push(`${fmt(f / FPS)}  ${roomAt(f / FPS)}  June dropped: ${(voiceLines[+c[2]] || {}).id ?? '#' + c[2]}`); continue; }
      if (type !== 1) continue;
      const raw = +c[2], id = raw % 1048576, channel = Math.floor(raw / 1048576), name = sounds[id] || '';
      if (!/voice\//.test(name)) continue;
      const t = f / FPS, base = path.basename(name).replace(/\.(mp3|flac|wav)$/, '');
      if (base === 'chime') { if (channel === 1 && prev) prev.end = Math.min(prev.end, t); continue; }   // the chime, or a death cut on her channel
      const line = man.get(name);
      if (channel !== 1) { fails++; console.log(`voice-check: ${base} at ${fmt(t)} isn't on June's channel (1) -> FAIL`); }
      if (prev && t < prev.end - 0.05 && base !== 'SG-OPEN') { fails++; console.log(`voice-check: ${base} at ${fmt(t)} starts over ${prev.id} (until ${fmt(prev.end)}) -> FAIL`); }
      // (a room's exit line belongs to the walk on: "entered room n+1, +1", so it may start a few seconds into the next one)
      const here = roomAt(t) === line?.room || (line && cameFrom(t) === line.room && t - enteredAt(t) < (/-EXIT$/.test(line.id) ? 8 : 1.5));
      if (line && line.room >= 1 && !here) { fails++; console.log(`voice-check: ${base} (room ${line.room}) at ${fmt(t)} plays in room ${roomAt(t)} -> FAIL`); }
      prev = { id: base, end: t + (line ? line.seconds : 0) };
    }
    console.log(fails ? `voice-check: ${fails} failure(s)` : 'voice-check: ok (one line at a time, all on channel 1, each in its own room)');
    if (fails) process.exitCode = 1;
  }
  log.sort((x, y) => (x.startsWith('#') ? -1 : y.startsWith('#') ? 1 : parseTime(x) - parseTime(y)));
  const logFile = opt.out.replace(/\.[a-z0-9]+$/i, '') + '_beats.txt';
  fs.writeFileSync(logFile, log.join('\n') + '\n');
  console.log(`beat log: ${logFile} (${log.length - 2} lines)`);
  if (recorded) {
    if (recorded.path && fs.existsSync(recorded.path)) {
      fs.copyFileSync(recorded.path, path.resolve(opt.out)); fs.rmSync(recorded.path);
      console.log(`video: ${opt.out} (${recorded.seconds?.toFixed(1)} s, ${recorded.frames} frames, ${recorded.duplicated} repeated, ${recorded.dropped} dropped, ${recorded.encoder})`);
    } else { console.log(`video: the recorder wrote nothing (${recorded.error || 'no path'})`); process.exitCode = 1; }
  } else if (!opt.noVideo) {
    const list = path.join(work, 'parts.txt');
    fs.writeFileSync(list, parts.map((p) => `file '${p.replace(/\\/g, '/')}'`).join('\n') + '\n');
    const enc = spawnSync(ffmpeg, ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-i', path.join(work, 'audio.wav'),
      '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-shortest', path.resolve(opt.out)], { encoding: 'utf8' });
    if (enc.status !== 0) console.error(enc.stderr);
    else console.log(`video: ${opt.out}`);
  }
  if (!fs.existsSync(events)) { console.log('no event log: the player failed (see player-*.log in the work folder)'); process.exitCode = 1; return; }
  fs.copyFileSync(events, opt.out.replace(/\.[a-z0-9]+$/i, '') + '_events.txt');
  // --check: every room's show solved it (Sfx.Solved: the N walk-on solves silently) before its walk on; no deaths in a
  // solve script, at least one in a .die script
  // --check-pace (PACING.md 6.1): a peak less than 10 s after a solve, or a death in a solved room, fails; June lines
  // during a peak are listed (tells, warnings and near-misses are allowed there: read them)
  if (opt.checkPace) {
    const deathIds = new Set(sounds.map((n, i) => (/death_sting/i.test(n) ? i : -1)).filter((i) => i >= 0));
    const ev = lines.map((l) => l.trim().split(/\s+/)).filter((c) => +c[1] === 1).map((c) => ({ t: +c[0] / FPS, id: +c[2] % 1048576 }));
    let fails = 0;
    for (const p of paces.filter((q) => q.pace === 3)) {
      const peak = paces.find((q) => q.t > p.t && q.pace === 2);
      if (peak && peak.t - p.t < 10) { fails++; console.log(`check-pace: a peak ${(peak.t - p.t).toFixed(1)} s after room ${p.room}'s solve (room ${peak.room}, ${fmt(peak.t)}) -> FAIL`); }
      const next = paces.find((q) => q.t > p.t && q.room !== p.room);
      const died = ev.find((e) => deathIds.has(e.id) && e.t > p.t && (!next || e.t < next.t));
      if (died) { fails++; console.log(`check-pace: a death at ${fmt(died.t)} in room ${p.room} after its solve -> FAIL`); }
    }
    for (let i = 0; i < paces.length; i++) {
      if (paces[i].pace !== 2) continue;
      const end = paces.slice(i + 1).find((q) => q.room === paces[i].room)?.t ?? Infinity;
      const said = ev.filter((e) => e.t >= paces[i].t && e.t < end && /voice\//.test(sounds[e.id] || '')).map((e) => path.basename(sounds[e.id]).replace(/\.(mp3|flac|wav)$/, ''));
      if (said.length) console.log(`check-pace: June during the peak at ${fmt(paces[i].t)} (room ${paces[i].room}): ${said.join(', ')}`);
    }
    console.log(fails ? `check-pace: ${fails} failure(s)` : 'check-pace: ok');
    if (fails) process.exitCode = 1;
  }
  if (opt.check) {
    const ids = (re) => new Set(sounds.map((n, i) => (re.test(n) ? i : -1)).filter((i) => i >= 0));
    const solvedIds = ids(/sfx\/global\/solved/i), deathIds = ids(/death_sting/i);
    const ev = lines.map((l) => l.trim().split(/\s+/)).filter((c) => +c[1] === 1).map((c) => ({ t: +c[0] / FPS, id: +c[2] % 1048576 }));
    let fails = 0;
    for (const m of s.marks) {
      const inRoom = ev.filter((e) => e.t >= m.at && e.t < m.solveBy);
      // RoomShow.Solve() also logs user event 1086 (a = the room): a room with SolveVolume 0 plays its own reward instead
      const mark = lines.map((l) => l.trim().split(/\s+/)).find((c) => +c[1] === 1086 && +c[2] === m.room && +c[0] / FPS >= m.at && +c[0] / FPS < m.solveBy);
      const solved = inRoom.find((e) => solvedIds.has(e.id)) || (mark && { t: +mark[0] / FPS });
      const died = inRoom.filter((e) => deathIds.has(e.id)).length;
      const die = /\.die$/.test(m.key);
      const ok = !!solved && (die ? died > 0 : died === 0);
      if (!ok) fails++;
      console.log(`check ${m.key}: ${solved ? 'solved at ' + fmt(solved.t) : 'NOT SOLVED'}, ${died} death(s) -> ${ok ? 'ok' : 'FAIL'}`);
    }
    if (fails) { console.log(`check: ${fails} room(s) failed`); process.exitCode = 1; }
    else console.log('check: all rooms ok');
  }
  if (!opt.noVideo && !opt.work && fs.existsSync(path.resolve(opt.out))) fs.rmSync(work, { recursive: true, force: true });
}
function fmt(sec) { const m = Math.floor(sec / 60), s = sec - m * 60; return `${String(m).padStart(2, '0')}:${s.toFixed(1).padStart(4, '0')}`; }
function parseTime(l) { const [m, s] = l.slice(0, 7).split(':').map(Number); return m * 60 + s; }
