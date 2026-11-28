// Production world + a deterministic review camera. Does not write the playable scene or controller state.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { hashFiles, summarizeFile } from './summarize-timing.mjs';
const here = path.dirname(fileURLToPath(import.meta.url)), repo = path.resolve(here, '../..');
const project = path.join(repo, 'examples/island-gs'), out = path.join(here, 'out/world-views');
const fixture = path.join(out, 'fixture'), code = path.join(fixture, 'Code');
const label = process.argv[2] || 'north';
const directions = { north: [.25, .86, .44], west: [-.72, .35, .6], south: [.6, -.5, -.6], east: [.8, .25, -.5] };
if (!(label in directions) && !['coast', 'home', 'night', 'antipode', 'transition', 'onset', 'onset-bent', 'sister', 'outer', 'space', 'inland', 'inlandwalk', 'coastwalk'].includes(label)) throw Error('Unknown world review label');
const benchmark = process.argv.includes('--benchmark');
const width = Number(process.env.CAPTURE_WIDTH || (benchmark ? 1920 : 1280));
const height = Number(process.env.CAPTURE_HEIGHT || (benchmark ? 1080 : 720));
const frames = benchmark ? 480 : 20;
const timeout = Number(process.env.SGPU_CAPTURE_TIMEOUT_MS || 900000);
if (!Number.isInteger(timeout) || timeout < 1000 || timeout > 1800000) throw Error('Invalid capture timeout.');
if (![width, height].every(value => Number.isInteger(value) && value >= 32 && value <= 8192)) throw Error('Invalid capture resolution.');
fs.mkdirSync(code, { recursive: true });
for (const name of fs.readdirSync(path.join(project, 'Code')))
  if (/\.(gs|glsl)$/.test(name)) fs.copyFileSync(path.join(project, 'Code', name), path.join(code, name));
fs.copyFileSync(path.join(here, 'Code/ReviewCamera.gs'), path.join(code, 'ReviewCamera.gs'));
// Review cameras own the observer only in this copied fixture; controllers remain untouched in the game.
const planetFile = path.join(code, 'IslandPlanet.gs');
const planetSource = fs.readFileSync(planetFile, 'utf8');
const observerEntry = /Vector3 Observer\(\)\s*\{/;
if (!observerEntry.test(planetSource)) throw Error('Observer fixture injection no longer matches production.');
fs.writeFileSync(planetFile, planetSource.replace(observerEntry, '$&\n\t\tvar review = Scene.First<ReviewCamera>();\n\t\tif (review.IsValid()) return review.ObserverEye();'));
fs.copyFileSync(path.join(project, 'present.glsl'), path.join(fixture, 'present.glsl'));
const config = JSON.parse(fs.readFileSync(path.join(project, 'project.json'), 'utf8'));
const scene = JSON.parse(fs.readFileSync(path.join(project, 'scene.json'), 'utf8'));
for (const mesh of scene.meshes || []) if (mesh.gltf) mesh.gltf = path.resolve(project, mesh.gltf).replaceAll('\\', '/');
const radius = 1300;
// Inland review spot (home chart x, z) and look direction (dx, dz); override with INLAND=x,z,dx,dz.
const INLAND = (process.env.INLAND || '-430,1180,-60,20').split(',').map(Number);
function projected([x, y, z]) {
  const s = Math.hypot(x, z), a = s / radius, k = s > 0 ? Math.sin(a) / a : 1;
  return [x * k * (1 + y / radius), y * Math.cos(a) - 2 * radius * Math.sin(a / 2) ** 2, z * k * (1 + y / radius)];
}
let review;
if (label in directions) {
  const d = directions[label], length = Math.hypot(...d), altitude = 1900;
  review = { Eye: d.map((v, i) => v / length * (radius + altitude) - (i === 1 ? radius : 0)), Target: [0, -radius, 0], Up: [0, 1, 0], Fov: 60 };
} else if (label === 'coast') {
  // Daylit remote coast: eye above a 1.5m-deep shelf, looking at land about 2m above sea level.
  const eye = projected([-271.48, 6, 1090.69]);
  review = { Eye: eye, Target: projected([-315, 2, 1105]), Up: [eye[0], eye[1] + radius, eye[2]], Fov: 72 };
} else if (label === 'inland' || label === 'inlandwalk' || label === 'coastwalk') {
  // On foot on another continent (eye 1.7 m above the ground under it); the walks move at 6 m/s (vegetation popping review).
  const coast = label === 'coastwalk';
  const eye = projected(coast ? [-271.48, 0, 1090.69] : [INLAND[0], 0, INLAND[1]]);
  const target = projected(coast ? [-315, 0, 1105] : [INLAND[0] + INLAND[2], 0, INLAND[1] + INLAND[3]]);
  const ahead = target.map((v, i) => v - eye[i]), length = Math.hypot(...ahead);
  review = { Eye: eye, Target: target, Up: [eye[0], eye[1] + radius, eye[2]], Fov: 72, GroundEye: 1.7,
    Velocity: label === 'inland' ? [0, 0, 0] : ahead.map(v => v / length * 6) };
} else if (label === 'home' || label === 'night') {
  // Same camera as the production arrival view; 'night' is the explicit moonlit preset.
  review = { Eye: [69.1689148, 1.00148845, 61.149334], Target: [94.2570838, -.76636725, 44.795176], Up: [.08654357, .99593174, .02510409], Fov: 72 };
} else if (label === 'antipode') {
  review = { Eye: [0, -2680, 0], Target: [80, -2610, 150], Up: [0, -1, 0], Fov: 72 };
} else if (label === 'transition') {
  review = { Eye: [0, 520, 0], Target: [1100, -600, 400], Up: [0, 1, 0], Fov: 72 };
} else if (label === 'onset' || label === 'onset-bent') {
  // 161 m is below the bend cutoff; 161.6 m exercises its first nonzero, enormous radius.
  const altitude = label === 'onset' ? 161 : 161.6;
  const eye = projected([-271.48, altitude, 1090.69]);
  review = { Eye: eye, Target: projected([-315, 2, 1105]), Up: [eye[0], eye[1] + radius, eye[2]], Fov: 72 };
} else if (label === 'space') {
  review = { Eye: [1200, 3500, 3600], Target: [2200, 0, -3000], Up: [0, 1, 0], Fov: 72 };
} else {
  const id = label === 'sister' ? 101 : 102;
  const body = scene.entities.find(e => e.id === id).components.find(c => c.type === 'PlanetBody');
  review = { Eye: [body.Center[0], body.Center[1] + body.Radius + 90, body.Center[2]],
    Target: [body.Center[0] + 180, body.Center[1] + body.Radius, body.Center[2] + 220], Up: [0, 1, 0], Fov: 72 };
}
if (label === 'night') for (const entity of scene.entities) for (const component of entity.components || [])
  if (component.type === 'SolarSystem') component.SunElevationTest = -14;
scene.entities.push({ id: 800000, components: [{ type: 'ReviewCamera', ...review }] });
fs.writeFileSync(path.join(fixture, 'project.json'), JSON.stringify(config));
fs.writeFileSync(path.join(fixture, 'scene.json'), JSON.stringify(scene));
if (process.argv.includes('--prepare-only')) { console.log(fixture); process.exit(0); }
const running = spawnSync('powershell.exe', ['-NoProfile', '-Command', '@(Get-Process sgpu-player -ErrorAction SilentlyContinue).Count'], { encoding: 'utf8', windowsHide: true });
if (running.status !== 0 || Number(running.stdout.trim()) > 0) throw Error('A player is active; leave its GPU time and input alone.');
const tools = path.join(repo, '.toolchain'), dest = path.join(out, label + (benchmark ? '-bench' : ''));
const player = path.resolve(process.env.SGPU_TEST_PLAYER || path.join(repo, 'tests/out/multiplanet-build/sgpu-player.exe'));
const compiler = path.join(repo, 'build/gsharp/gsc.exe');
const identityFiles = [player, path.join(path.dirname(player), 'sgpu.dll'),
  ...fs.readdirSync(path.dirname(compiler)).filter(name => /\.(dll|exe|json)$/i.test(name)).map(name => path.join(path.dirname(compiler), name)),
  ...fs.readdirSync(code).filter(name => /\.(gs|glsl)$/.test(name)).map(name => path.join(code, name)),
  ...['scene.json', 'project.json', 'present.glsl'].map(name => path.join(fixture, name)),
  fileURLToPath(import.meta.url), path.join(here, 'summarize-timing.mjs')];
const identity = hashFiles(identityFiles);
const args = [fixture, '--headless', '--tools', tools, '--assets-root', project, '--cache', path.join(out, 'cache'),
  '--width', String(width), '--height', String(height), '--frames', String(frames), '--dt', '.0166666667',
  '--screenshot', dest + '.png', '--gpu-times', dest + '-times.txt', '--dump-components', dest + '.json'];
if (!benchmark) args.push('--validation');
const env = { ...process.env, SGPU_GSC: compiler, SGPU_KERNEL_INDIRECT: '1', VK_ADD_LAYER_PATH: path.join(tools, 'vvl') };
delete env.SGPU_GPU_PROFILE;
delete env.SGPU_PARTICLES_SKIP;
delete env.SGPU_PARTICLES_PROFILE;
const logFd = fs.openSync(dest + '.log', 'w');
let run;
try {
  run = spawnSync(player, args,
    { windowsHide: true, stdio: ['ignore', logFd, logFd], timeout, env });
} finally {
  fs.closeSync(logFd);
}
const log = fs.readFileSync(dest + '.log', 'utf8');
const match = /SGPU_RESULT (\{.*\})/.exec(log);
if (run.status !== 0 || !match || JSON.parse(match[1]).validation_errors || /\[error\]|\berror:/i.test(log)) throw Error(log.slice(-12000) || String(run.error));
if (JSON.stringify(hashFiles(identityFiles)) !== JSON.stringify(identity)) throw Error('Source, fixture or binary changed during capture; repeat from a frozen checkpoint.');
const states = JSON.parse(fs.readFileSync(dest + '.json', 'utf8'));
const cloud = states.find(state => state.type === 'Sky');
const camera = states.find(state => state.type === 'ReviewCamera');
if (!cloud?.CloudReady || !camera?.RenderEye || cloud.CloudEye.some((value, i) => Math.abs(value - camera.RenderEye[i]) > .02)) throw Error('The production cloud kernel did not use the rebased review camera.');
const summary = { label, resolution: [width, height], frames, review, validation: !benchmark, profiling: false,
  identity, result: JSON.parse(match[1]), ...(benchmark ? { timing: summarizeFile(dest + '-times.txt', { expectedFrames: frames, warmup: 240 }) } : {}) };
fs.writeFileSync(dest + '-summary.json', JSON.stringify(summary, null, 2));
if (benchmark) console.log(JSON.stringify(summary.timing, null, 2));
console.log(match[0] + '\n' + dest + '.png');
