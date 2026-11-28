// watch-populated.mjs — the populated island seen from a fixed camera, a picture every so often of a headless run:
// what the people of a room are doing a minute or three in, without anybody at the keyboard.
//
//   node examples/palm-island/tools/watch-populated.mjs --from x,y,z --at x,y,z [--fov 75] [--seconds 160]
//        [--since 120] [--every 2] [--out C:/w/watch] [--size 1280x720] [--audio] [--set entity:Component:Field=value ...]
//
// --from and --at are chart metres (the scene's own: the kitchen is about 5..17, 8.3..11.4, -25..-15). The run is
// --seconds long at 20 frames a game second (three ticks a frame), and from --since on a frame is written every
// --every seconds as <out>/fNNNNN.png (frame N is N / 20 seconds in). It refuses to start while any player is running
// (never beside somebody playing), goes through C:/w/gpuslot.sh when that is there, and removes the scene it made.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '..'), repo = path.resolve(root, '../..');
const option = (name, otherwise) => { const i = process.argv.indexOf(name); return i < 0 ? otherwise : process.argv[i + 1]; };
const vec = text => { const v = String(text).split(',').map(Number); if (v.length !== 3 || v.some(Number.isNaN)) throw new Error('x,y,z: ' + text); return v; };
if (!option('--from') || !option('--at')) throw new Error('--from x,y,z --at x,y,z');
const RATE = +option('--rate', 20), seconds = +option('--seconds', 160), since = +option('--since', 0), every = +option('--every', 2);
const out = path.resolve(option('--out', 'C:/w/watch')), [width, height] = option('--size', '1280x720').split('x');

const running = execFileSync('powershell', ['-NoProfile', '-Command', "(Get-CimInstance Win32_Process -Filter \"name like 'sgpu-player%'\" | Measure-Object).Count"]).toString().trim();
if (running !== '0') { console.log('a player is running: not started'); process.exit(2); }

const scene = JSON.parse(fs.readFileSync(path.join(root, 'scene-populated.json'), 'utf8'));
scene.camera = { position: vec(option('--from')), target: vec(option('--at')), fov: +option('--fov', 75), near: 0.05, far: 3000 };
const walker = scene.entities.find(e => e.components?.some(c => c.type === 'FlatWalker'));
// --walk x,y,z,yaw: the walker on their feet there instead (their own view, the HUD, what is in reach of them)
const walk = option('--walk');
if (walk) { const [x, y, z, yaw] = walk.split(',').map(Number); Object.assign(walker.components.find(c => c.type === 'FlatWalker'), { Start: [x, y, z], StartYaw: yaw }); if (walker.position) walker.position = [x, y, z]; }
const project = JSON.parse(fs.readFileSync(path.join(root, 'project-populated.json'), 'utf8'));
project.sgpu.scene = 'scene-watch.json';
// --physics <json>: the project's physics settings changed for this run (a measurement: {"substeps":2})
if (option('--physics')) Object.assign(project.sgpu.physics, JSON.parse(option('--physics')));
const made = [path.join(root, 'scene-watch.json'), path.join(root, 'project-watch.json')];
fs.writeFileSync(made[0], JSON.stringify(scene));
fs.writeFileSync(made[1], JSON.stringify(project));
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
try {
  const player = [path.join(repo, 'build/sgpu-player.exe'), made[1], '--tools', path.join(repo, '.toolchain'), '--cache', path.join(root, '.sgpu/spirv'),
    '--width', width, '--height', height, '--headless', '--frames', String(Math.round(seconds * RATE)), '--dt', String(1 / RATE),
    // the walker rides nothing, but mounted it leaves the camera where the scene has it
    ...(walk ? [] : ['--set-component', `${walker.id}:FlatWalker:Mounted=1`]), '--screenshots', out, String(Math.round(since * RATE)), String(Math.max(1, Math.round(every * RATE)))];
  // --set <entity>:<Component>:<Field>=<value>, as often as wanted: what a component begins with (somebody seated
  // somewhere, a bet already down: what a hand at the keyboard would have done)
  process.argv.forEach((arg, i) => { if (arg === '--set') player.push('--set-component', process.argv[i + 1]); });
  // --input <frame:key:down;frame:m:dx:dy;...>: keys, buttons (1000 the left one) and mouse motion by frame, as the player takes them
  if (option('--input')) player.push('--input', option('--input'));
  // --audio: what is heard there too, as <out>/mix.wav (the game's own mix, rendered at the run's pace)
  if (process.argv.includes('--audio')) player.push('--audio-capture', path.join(out, 'mix.wav'));
  const slot = 'C:/w/gpuslot.sh', env = { ...process.env, SGPU_GSC: process.env.SGPU_GSC || 'C:\\w\\gsc-gsx\\gsc.exe', SGPU_KERNEL_INDIRECT: '1', SGPU_COMPILE_O_BUDGET_MS: '0' };
  const child = fs.existsSync(slot) ? spawn('bash', [slot, ...player], { env }) : spawn(player[0], player.slice(1), { env });
  let printed = '', gaveWay = false;
  child.stdout.on('data', text => { printed += text; });
  let complained = '';
  child.stderr.on('data', text => { complained = (complained + text).slice(-4000); });
  // somebody starts playing while this runs: it gives way at once (its own player, the headless one, is stopped)
  const others = "Get-CimInstance Win32_Process -Filter \"name like 'sgpu-player%'\" | ForEach-Object { $_.ProcessId.ToString() + ' ' + ($_.CommandLine -like '*--headless*') }";
  const watch = setInterval(() => {
    const rows = execFileSync('powershell', ['-NoProfile', '-Command', others]).toString().trim().split(/\r?\n/).filter(Boolean).map(row => row.split(' '));
    if (!rows.some(row => row[1] === 'False')) return;
    gaveWay = true;
    for (const row of rows) if (row[1] === 'True') spawnSync('taskkill', ['/PID', row[0], '/F']);
  }, 3000);
  await new Promise(done => child.on('close', done));
  clearInterval(watch);
  // --log <file>: everything the player printed (with SGPU_GPU_PROFILE=1 set, its profile windows)
  if (option('--log')) fs.writeFileSync(option('--log'), printed);
  const result = /SGPU_RESULT (\{.*\})/.exec(printed);
  // (with no result, what the player last said: why it stopped)
  const last = (complained || printed).trim().split(String.fromCharCode(10)).slice(-12).join(String.fromCharCode(10));
  console.log(gaveWay ? 'stopped: somebody started playing' : result ? result[1] : 'no result: ' + last);
  console.log(`${fs.readdirSync(out).length} frames in ${out}`);
} finally {
  for (const file of made) fs.rmSync(file, { force: true });
}
