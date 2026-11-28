// Headless recording of Hypercube: stills of a room, or an MP4 of a scripted walk (the autopilot tour, or your own
// --input), through the deterministic headless player (tools/video uses the same flags).
//
//   node examples/hypercube/tools/record.mjs --room 3 --out C:/tmp/room3.png                 a still of room 3
//   node examples/hypercube/tools/record.mjs --room 1 --tour --seconds 40 --out tour.mp4     the autopilot, 1 → ...
//   node examples/hypercube/tools/record.mjs --rooms 1-9 --out C:/tmp/stills/                 a still of every room
//
// Options:
//   --room N          start in room N (presses F<N> on the first frames: the same as F1-F9 in the game)
//   --rooms A-B       one still per room (with --out a folder: room<N>.png)
//   --tour            press T: the autopilot walks the tour (dwell TourDwell s per room, then the next hatch)
//   --third           (obsolete: Hypercube is first person only; V does nothing now)
//   --look R,D        turn the view right R° and down D° over the first second
//   --seconds S       length (default: 4 for a still, 20 for a video); --frames F overrides
//   --width W --height H   (default 1920 x 1080)
//   --input "..."     extra raw player input ("F:VK:DOWN;F:VK:UP;F:m:DX:DY"), appended
//   --hold KEY:FROM:TO  hold a key (VK code) between two seconds, e.g. --hold 82:3:5 holds R (Rewind)
//   --click FROM      left click at second FROM (repeatable)
//   --audio           also capture the audio into the MP4
//   --project DIR     record another copy of the project (a frozen snapshot while others edit this one)
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
let project = path.resolve(here, '..');
const repo = path.resolve(project, '..', '..');
const player = process.env.SGPU_VIDEO_PLAYER || path.join(repo, 'build', 'sgpu-player.exe');
const tools = path.join(repo, '.toolchain');
const ffmpeg = fs.existsSync(path.join(tools, 'ffmpeg', 'bin', 'ffmpeg.exe')) ? path.join(tools, 'ffmpeg', 'bin', 'ffmpeg.exe') : 'ffmpeg';

const args = process.argv.slice(2);
const opt = { holds: [], clicks: [] };
for (let i = 0; i < args.length; i++) {
  const a = args[i], next = () => args[++i];
  if (a === '--room') opt.room = +next();
  else if (a === '--rooms') opt.rooms = next();
  else if (a === '--tour') opt.tour = true;
  else if (a === '--third') opt.third = true;
  else if (a === '--look') opt.look = next().split(',').map(Number);
  else if (a === '--seconds') opt.seconds = +next();
  else if (a === '--frames') opt.frames = +next();
  else if (a === '--width') opt.width = +next();
  else if (a === '--height') opt.height = +next();
  else if (a === '--input') opt.input = next();
  else if (a === '--hold') opt.holds.push(next().split(':').map(Number));
  else if (a === '--click') opt.clicks.push(+next());
  else if (a === '--audio') opt.audio = true;
  else if (a === '--out') opt.out = next();
  else if (a === '--project') project = path.resolve(next());
  else { console.error(`unknown option ${a}`); process.exit(2); }
}
if (!opt.out) { console.error('--out is required'); process.exit(2); }
const W = opt.width || 1920, H = opt.height || 1080, FPS = 60;

function inputFor(room, frames) {
  const ev = [];
  const tap = (f, vk) => { ev.push(`${f}:${vk}:down`, `${f + 2}:${vk}:up`); };
  if (room) tap(2, 111 + room);                       // F1 = 112
  if (opt.third) tap(6, 86);                          // V
  if (opt.tour) tap(10, 84);                          // T (P and O are the player's video recorder)
  if (opt.look) {
    // the player's raw mouse counts: 0.15° each; spread over the first second
    const [r, d] = opt.look, steps = 30;
    for (let k = 0; k < steps; k++) ev.push(`${12 + k * 2}:m:${Math.round(r / 0.15 / steps)}:${Math.round(d / 0.15 / steps)}`);
  }
  for (const [vk, from, to] of opt.holds) ev.push(`${Math.round(from * FPS)}:${vk}:down`, `${Math.round(to * FPS)}:${vk}:up`);
  for (const at of opt.clicks) ev.push(`${Math.round(at * FPS)}:1000:down`, `${Math.round(at * FPS) + 3}:1000:up`);
  if (opt.input) ev.push(opt.input);
  return ev.join(';');
}

function run(room, out) {
  const still = /\.png$/i.test(out);
  const frames = opt.frames || Math.round((opt.seconds || (still ? 4 : 20)) * FPS);
  const work = path.join(path.dirname(path.resolve(out)), `.record-${process.pid}`);
  fs.mkdirSync(work, { recursive: true });
  const input = path.join(work, 'input.txt');
  fs.writeFileSync(input, inputFor(room, frames));
  const base = [project, '--tools', tools, '--headless', '--frames', String(frames), '--dt', String(1 / FPS),
    '--width', String(W), '--height', String(H), '--input-file', input];
  const log = path.join(work, 'player.log');
  let extra;
  if (still) extra = ['--screenshot', path.resolve(out)];
  else extra = ['--screenshots', path.join(work, 'frames'), '0', ...(opt.audio ? ['--audio-capture', path.join(work, 'audio.wav')] : [])];
  if (!still) fs.mkdirSync(path.join(work, 'frames'), { recursive: true });
  const t0 = Date.now();
  const r = spawnSync(player, [...base, ...extra], { cwd: repo, encoding: 'utf8', maxBuffer: 1 << 28 });
  fs.writeFileSync(log, (r.stdout || '') + (r.stderr || ''));
  const result = ((r.stdout || '') + (r.stderr || '')).split('\n').find((l) => l.startsWith('SGPU_RESULT')) || '(no SGPU_RESULT)';
  const errors = ((r.stdout || '') + (r.stderr || '')).split('\n').filter((l) => /error/i.test(l) && !l.startsWith('SGPU_RESULT')).slice(0, 10);
  if (errors.length) console.log(errors.join('\n'));
  if (!still) {
    const enc = spawnSync(ffmpeg, ['-y', '-loglevel', 'error', '-framerate', String(FPS), '-start_number', '1', '-i', path.join(work, 'frames', 'f%05d.png'),
      ...(opt.audio ? ['-i', path.join(work, 'audio.wav')] : []), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18',
      ...(opt.audio ? ['-c:a', 'aac', '-b:a', '192k', '-shortest'] : []), path.resolve(out)], { encoding: 'utf8' });
    if (enc.status !== 0) console.error(enc.stderr);
  }
  console.log(`${out}: ${frames} frames in ${((Date.now() - t0) / 1000).toFixed(1)} s  ${result.replace('SGPU_RESULT ', '')}`);
  if (r.status === 0 && fs.existsSync(path.resolve(out))) fs.rmSync(work, { recursive: true, force: true });
  else console.log(`kept ${work} (player log: ${log})`);
}

if (opt.rooms) {
  const [a, b] = opt.rooms.split('-').map(Number);
  fs.mkdirSync(opt.out, { recursive: true });
  for (let n = a; n <= (b || a); n++) run(n, path.join(opt.out, `room${n}.png`));
} else run(opt.room, opt.out);
