// node examples/party/tools/shot.mjs [--set Type.Prop=v,...] [--distance m] [--pitch deg] [--yaw deg] [--input "F:p:X:Y;..."] [--events FILE] [--audio FILE.wav] [--record DIR] [--out C:/w/party-shot] [--seconds 3] [--size 1920x1080] [--video file.mp4]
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
const out = path.resolve(option('--out', 'C:/w/party-shot')), seconds = +option('--seconds', 3), [width, height] = option('--size', '1920x1080').split('x');
const lock = 'C:/w/party-shot.lock';
// a run waits its turn for as long as the run ahead of it lives (a cold compile takes many minutes): the lock is only taken from a run that has died
function abandoned() {
  let owner = 0;
  try { owner = +fs.readFileSync(path.join(lock, 'pid'), 'utf8'); } catch { return fs.existsSync(lock) && Date.now() - fs.statSync(lock).mtimeMs > 15000; }
  try { process.kill(owner, 0); return false; } catch (e) { return e.code !== 'EPERM'; }
}
for (let waited = 0; ; waited++) {
  try { fs.mkdirSync(lock); fs.writeFileSync(path.join(lock, 'pid'), String(process.pid)); break; } catch { if (abandoned()) { fs.rmSync(lock, { recursive: true, force: true }); continue; } Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000); }
}
process.on('exit', () => fs.rmSync(lock, { recursive: true, force: true }));
if (!process.argv.includes('--no-build')) execFileSync(process.execPath, [path.join(here, 'build.mjs'), '--scene-only'], { stdio: 'ignore' });
const scene = JSON.parse(fs.readFileSync(path.join(root, 'scene.json'), 'utf8')), project = JSON.parse(fs.readFileSync(path.join(root, 'project.json'), 'utf8'));
const vec = text => text.split(',').map(Number);
if (option('--camera')) scene.camera.position = vec(option('--camera'));
if (option('--target')) scene.camera.target = vec(option('--target'));
if (option('--fov')) scene.camera.fov = +option('--fov');
for (const e of scene.entities) for (const c of e.components || []) {
  if (c.type === 'PartyCamera') { if (option('--distance')) c.StartDistance = +option('--distance'); if (option('--pitch')) c.Pitch = +option('--pitch'); if (option('--yaw')) c.Yaw = +option('--yaw'); }
}
// The code is compiled from a copy: a file that does not compile right now (a teammate mid-edit) is swapped for its
// last version that did, or left out, so one broken file stops nobody else's picture.
{
  const code = path.join(root, 'Code'), copy = path.join(root, '.shot-code'), good = 'C:/w/party-good-code', gsc = process.env.SGPU_GSC || 'C:/w/gsc-gsx/gsc.exe';
  fs.rmSync(copy, { recursive: true, force: true }); fs.cpSync(code, copy, { recursive: true });
  const swapped = [], dropped = [];
  for (let round = 0; round < 8; round++) {
    fs.rmSync('C:/w/gsc-party-shot', { recursive: true, force: true });
    const r = spawnSync(gsc, [copy, '--out', 'C:/w/gsc-party-shot', '--project', root], { encoding: 'utf8' });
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
// Only the storeys a picture is of are loaded. The engine compiles the programs of the types the scene has an
// instance of, so a storey's own components left out of the scene cost no compile: a picture of one storey compiles
// that storey and what every storey shares, not the whole building. Which storeys: --storeys 13,14; or the one
// Party.TestFloor starts on (and the one below it when Party.TestCrack breaks it); with neither, or with --all-storeys,
// the whole building. A type belongs to the storey whose name (Party's constants) begins the name of the file it is in.
// A thing with such a component goes with it: a storey's own models that only that component puts away (a floor that
// drops, a tile, a plate) would otherwise stay where they stand and cover the storey below.
{
  const sets = Object.fromEntries((option('--set') || '').split(',').filter(Boolean).map(pair => pair.split('=')));
  const floor = sets['Party.TestFloor'], cracks = +(sets['Party.TestCrack'] || 0) > 0;
  const wanted = process.argv.includes('--all-storeys') ? null : option('--storeys') ? option('--storeys').split(',').map(Number) : floor !== undefined && +floor >= 0 ? [+floor, ...(cracks ? [+floor + 1] : [])] : null;
  if (wanted) {
    const code = path.join(root, '.shot-code'), ALSO = { Crowd: 'Street' }, TOO = { Crowd: ['Conga'] };
    const constants = /public const int (Roof = 0[^;]*);/.exec(fs.readFileSync(path.join(code, 'Party.gs'), 'utf8'))[1];
    const storeys = [...constants.matchAll(/(\w+) = (\d+)/g)].filter(m => m[1] !== 'Floors').map(m => [m[1], +m[2]]).sort((a, b) => b[0].length - a[0].length);
    const of = new Map();
    for (const file of fs.readdirSync(code).filter(f => /\.gsx?$/.test(f))) {
      const stem = file.replace(/\.gsx?$/, ''), named = ALSO[stem] || stem, storey = storeys.find(([name]) => named.startsWith(name));
      if (!storey) continue;
      if ((TOO[stem] || []).some(name => wanted.includes((storeys.find(([n]) => n === name) || [])[1]))) continue;
      for (const m of fs.readFileSync(path.join(code, file), 'utf8').matchAll(/class\s+(\w+)\s*:\s*GpuComponent/g)) of.set(m[1], storey[1]);
    }
    const left = new Set(), before = scene.entities.length;
    scene.entities = scene.entities.filter(e => {
      const others = (e.components || []).filter(c => of.has(c.type) && !wanted.includes(of.get(c.type)));
      for (const c of others) left.add(c.type);
      return !others.length;
    });
    console.log(`shot: storeys ${wanted.join(', ')} only: ${left.size} types of other storeys left out with the ${before - scene.entities.length} things they move (--all-storeys loads the building)`);
  }
}
project.sgpu.scene = 'scene-shot.json';
const made = [path.join(root, 'scene-shot.json'), path.join(root, 'project-shot.json')];
fs.writeFileSync(made[0], JSON.stringify(scene)); fs.writeFileSync(made[1], JSON.stringify(project));
fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true });
const fps = +option('--fps', 30), frames = Math.round(seconds * fps), video = option('--video'), audio = option('--audio'), sound = path.join(out, 'sound.wav');
const player = [path.join(repo, 'build/sgpu-player.exe'), made[1], '--tools', path.join(repo, '.toolchain'), '--cache', path.join(root, '.sgpu/spirv'), '--width', width, '--height', height,
  '--headless', '--frames', String(frames), '--dt', String(1 / fps), '--screenshots', out, String(option('--from') ? Math.round(+option('--from') * fps) : frames - 1), String(Math.max(1, +option('--every', 1))), ...(video || audio ? ['--audio-capture', sound.split(path.sep).join('/')] : []), ...(option('--dump') ? ['--dump-components', option('--dump')] : []), ...(option('--input') ? ['--input', option('--input')] : []), ...(option('--events') ? ['--event-log', option('--events')] : []), ...(option('--record') ? ['--record-dir', option('--record'), '--record-start', String(Math.round(+option('--from', 0) * fps)), '--record-stop', String(frames - 1)] : [])];
const env = { ...process.env, SGPU_GSC: process.env.SGPU_GSC || 'C:/w/gsc-gsx/gsc.exe', SGPU_COMPILE_O_BUDGET_MS: '0' };
const ran = fs.existsSync('C:/w/gpuslot.sh') ? spawnSync('bash', ['C:/w/gpuslot.sh', ...player], { env, encoding: 'utf8' }) : spawnSync(player[0], player.slice(1), { env, encoding: 'utf8' });
for (const f of made) fs.rmSync(f, { force: true });
if (process.env.SHOT_LOG) fs.writeFileSync(process.env.SHOT_LOG, (ran.stderr || '') + (ran.stdout || ''));
const result = /SGPU_RESULT (\{.*\})/.exec(ran.stdout || '');
console.log(result ? result[1].slice(0, 220) : 'no result: ' + ((ran.stderr || ran.stdout || '').trim().split('\n').slice(-10).join('\n')));
console.log(fs.readdirSync(out).map(f => path.join(out, f)).join('\n'));
if (audio && fs.existsSync(sound)) fs.copyFileSync(sound, path.resolve(audio));
if (video) {
  const first = fs.readdirSync(out).filter(f => f.endsWith('.png')).sort()[0];
  execFileSync(path.join(repo, '.toolchain/ffmpeg/bin/ffmpeg.exe'), ['-loglevel', 'error', '-y', '-framerate', String(fps / Math.max(1, +option('--every', 1))), '-start_number', String(parseInt(first.slice(1), 10)), '-i', path.join(out, 'f%05d.png'),
    ...(fs.existsSync(sound) ? ['-ss', String(+option('--from', 0)), '-i', sound] : []), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '16', '-c:a', 'aac', '-b:a', '192k', '-shortest', path.resolve(video)]);
  fs.rmSync(out, { recursive: true, force: true });
  console.log(path.resolve(video));
}
