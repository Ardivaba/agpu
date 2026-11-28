// node examples/basedefense/tools/shot.mjs [--preset n] [--set Type.Prop=v,...] [--peek cell] [--distance m] [--pitch deg] [--input "F:p:X:Y;..."] [--out C:/w/bd-shot] [--seconds 3] [--size 1920x1080] [--fps 30] [--video file.mp4: every frame from --from, with the game's sound] [--camera x,y,z --target x,y,z --fov n]
// A picture of the map as the game shows it: the player run headless for a few seconds, its last frame kept. It
// refuses to run while a game is open, and gives the GPU slot back when it is done.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '..'), repo = path.resolve(root, '../..');
const option = (name, otherwise) => { const i = process.argv.indexOf(name); return i < 0 ? otherwise : process.argv[i + 1]; };
const running = execFileSync('powershell', ['-NoProfile', '-Command', "(Get-CimInstance Win32_Process | Where-Object { $_.Name -match '^(sgpu|sbox)' -and $_.CommandLine -notmatch '--headless' } | Measure-Object).Count"]).toString().trim();
if (running !== '0') { console.log('a game is running: no picture now'); process.exit(1); }
const out = path.resolve(option('--out', 'C:/w/bd-shot')), seconds = +option('--seconds', 3), [width, height] = option('--size', '1920x1080').split('x');
const lock = 'C:/w/bd-shot.lock';
for (let waited = 0; ; waited++) {
  try { fs.mkdirSync(lock); break; } catch { if (waited > 900 || (fs.existsSync(lock) && Date.now() - fs.statSync(lock).mtimeMs > 600000)) { fs.rmSync(lock, { recursive: true, force: true }); continue; } Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000); }
}
process.on('exit', () => fs.rmSync(lock, { recursive: true, force: true }));
if (!process.argv.includes('--no-build')) execFileSync(process.execPath, [path.join(here, 'build.mjs'), '--scene-only'], { stdio: 'ignore' });
const scene = JSON.parse(fs.readFileSync(path.join(root, 'scene.json'), 'utf8')), project = JSON.parse(fs.readFileSync(path.join(root, 'project.json'), 'utf8'));
const vec = text => text.split(',').map(Number);
if (option('--camera')) scene.camera.position = vec(option('--camera'));
if (option('--target')) scene.camera.target = vec(option('--target'));
if (option('--fov')) scene.camera.fov = +option('--fov');
for (const e of scene.entities) for (const c of e.components || []) {
  if (c.type === 'Menu' && !process.argv.includes('--menu')) c.SkipTitle = true;
  if (c.type === 'Stronghold') { if (option('--preset')) c.Preset = +option('--preset'); if (option('--peek')) c.Peek = +option('--peek'); }
  if (c.type === 'BaseCamera') { if (option('--distance')) c.StartDistance = +option('--distance'); if (option('--pitch')) c.Pitch = +option('--pitch'); if (option('--yaw')) c.Yaw = +option('--yaw'); }
}
// The code is compiled from a copy: a file that does not compile right now (a teammate mid-edit) is swapped for its
// last version that did, or left out, so one broken file stops nobody else's picture.
{
  const code = path.join(root, 'Code'), copy = path.join(root, '.shot-code'), good = 'C:/w/bd-good-code', gsc = process.env.SGPU_GSC || 'C:/w/gsc-gsx/gsc.exe';
  fs.rmSync(copy, { recursive: true, force: true }); fs.cpSync(code, copy, { recursive: true });
  const swapped = [], dropped = [];
  for (let round = 0; round < 8; round++) {
    fs.rmSync('C:/w/gsc-shot', { recursive: true, force: true });
    const r = spawnSync(gsc, [copy, '--out', 'C:/w/gsc-shot', '--project', root], { encoding: 'utf8' });
    const text = (r.stdout || '') + (r.stderr || '');
    if (!/error/i.test(text)) break;
    const bad = [...new Set([...text.matchAll(/([\w.-]+\.gsx?):\d+:\d+: error/g)].map(m => m[1]))];
    if (!bad.length) { console.log('shot: the code does not compile:\n' + text.split('\n').slice(0, 6).join('\n')); break; }
    for (const file of bad) {
      if (fs.existsSync(path.join(good, file)) && !swapped.includes(file)) { fs.copyFileSync(path.join(good, file), path.join(copy, file)); swapped.push(file); }
      else { fs.rmSync(path.join(copy, file), { force: true }); dropped.push(file); }
    }
  }
  if (swapped.length || dropped.length) console.log(`shot: not compiling now, so not as on disk: last good version of [${swapped.join(', ')}], left out [${dropped.join(', ')}]`);
  else { fs.rmSync(good, { recursive: true, force: true }); fs.cpSync(copy, good, { recursive: true }); }
  const known = new Set();
  for (const file of fs.readdirSync(copy).filter(f => /\.gsx?$/.test(f))) for (const m of fs.readFileSync(path.join(copy, file), 'utf8').matchAll(/class\s+(\w+)\s*:\s*GpuComponent/g)) known.add(m[1]);
  for (const e of scene.entities) if (e.components) e.components = e.components.filter(c => known.has(c.type));
  project.sgpu.components = '.shot-code';
}
// --set Horde.AutoStart=2,Horde.WaveOffset=8,Game.TestTech=2,Squad.TestSquad=true : any component's properties, for a picture
for (const pair of (option('--set') || '').split(',').filter(Boolean)) {
  const [, type, name, value] = /^(\w+)\.(\w+)=(.*)$/.exec(pair) || [];
  if (!type) throw new Error('--set wants Component.Property=value: ' + pair);
  for (const e of scene.entities) for (const c of e.components || []) if (c.type === type) c[name] = value === 'true' ? true : value === 'false' ? false : isNaN(+value) ? value : +value;
}
project.sgpu.scene = 'scene-shot.json';
const made = [path.join(root, 'scene-shot.json'), path.join(root, 'project-shot.json')];
fs.writeFileSync(made[0], JSON.stringify(scene)); fs.writeFileSync(made[1], JSON.stringify(project));
fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true });
const fps = +option('--fps', 30), frames = Math.round(seconds * fps), video = option('--video'), sound = path.join(out, 'sound.wav');
const player = [path.join(repo, 'build/sgpu-player.exe'), made[1], '--tools', path.join(repo, '.toolchain'), '--cache', path.join(root, '.sgpu/spirv'), '--width', width, '--height', height,
  '--headless', '--frames', String(frames), '--dt', String(1 / fps), '--screenshots', out, String(option('--from') ? Math.round(+option('--from') * fps) : frames - 1), String(Math.max(1, +option('--every', 1))), ...(video ? ['--audio-capture', sound.split(path.sep).join('/')] : []), ...(option('--dump') ? ['--dump-components', option('--dump')] : []), ...(option('--input') ? ['--input', option('--input')] : [])];
const env = { ...process.env, SGPU_GSC: process.env.SGPU_GSC || 'C:/w/gsc-gsx/gsc.exe', SGPU_COMPILE_O_BUDGET_MS: '0' };
const ran = fs.existsSync('C:/w/gpuslot.sh') ? spawnSync('bash', ['C:/w/gpuslot.sh', ...player], { env, encoding: 'utf8' }) : spawnSync(player[0], player.slice(1), { env, encoding: 'utf8' });
for (const f of made) fs.rmSync(f, { force: true });
if (process.env.SHOT_LOG) fs.writeFileSync(process.env.SHOT_LOG, (ran.stderr || '') + (ran.stdout || ''));
const result = /SGPU_RESULT (\{.*\})/.exec(ran.stdout || '');
console.log(result ? result[1].slice(0, 220) : 'no result: ' + ((ran.stderr || ran.stdout || '').trim().split('\n').slice(-10).join('\n')));
console.log(fs.readdirSync(out).map(f => path.join(out, f)).join('\n'));
if (video) {
  const first = fs.readdirSync(out).filter(f => f.endsWith('.png')).sort()[0];
  execFileSync(path.join(repo, '.toolchain/ffmpeg/bin/ffmpeg.exe'), ['-loglevel', 'error', '-y', '-framerate', String(fps / Math.max(1, +option('--every', 1))), '-start_number', String(parseInt(first.slice(1), 10)), '-i', path.join(out, 'f%05d.png'),
    ...(fs.existsSync(sound) ? ['-ss', String(+option('--from', 0)), '-i', sound] : []), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '16', '-c:a', 'aac', '-b:a', '192k', '-shortest', path.resolve(video)]);
  fs.rmSync(out, { recursive: true, force: true });
  console.log(path.resolve(video));
}
