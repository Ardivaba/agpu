// node examples/basedefense/tools/web.mjs [--out C:/w/bd-web] [--skip-compile] [--serve] [--shot file.png]
// The game for the browser (WebGPU), with the engine's own web export (tools/web/export.mjs):
//   1. stage   the files the game runs on (project, scene, Code, fonts, sounds, textures, models) are copied to
//              <out>/stage: the project folder also holds tools, source notes, saves and years of shader cache
//   2. compile the native player runs the staged copy headless for three frames, which fills its .sgpu/cache with
//              exactly the SPIR-V this version of the code needs (a cold compile: several minutes)
//   3. export  export.mjs packs the stage and translates the SPIR-V to WGSL into <out>/web
// Needs the web runtime (node tools/web/build.mjs) and no game running (the compile uses the GPU).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '..'), repo = path.resolve(root, '../..');
const option = (name, otherwise) => { const i = process.argv.indexOf(name); return i < 0 ? otherwise : process.argv[i + 1]; };
const out = path.resolve(option('--out', 'C:/w/bd-web')), stage = path.join(out, 'stage'), web = path.resolve(option('--web', path.join(out, 'web')));
const WANTED = ['project.json', 'scene.json', 'present.glsl', 'Code', 'fonts', 'sounds', 'textures', 'models'];
const LEFT_OUT = /(^|[\\/])\.|\.(old|bak|tmp|blend|fbx|psd)$|[\\/]catalog\.json$/i;

if (!process.argv.includes('--skip-compile')) {
  if (/sgpu-player\.exe/i.test(execFileSync('tasklist', { encoding: 'utf8' }))) { console.error('web: a game is running; close it first (the compile needs the GPU)'); process.exit(1); }
  execFileSync(process.execPath, [path.join(here, 'build.mjs'), '--scene-only'], { stdio: 'ignore' });
  // (the compile below runs without hardware ray queries, which no browser has: the engine's own fallback)
  // the stage's own shader cache stays: the next compile then only does what changed
  if (fs.existsSync(stage)) for (const name of fs.readdirSync(stage)) if (name !== '.sgpu') fs.rmSync(path.join(stage, name), { recursive: true, force: true });
  let files = 0, bytes = 0;
  const copy = (from, to) => {
    if (LEFT_OUT.test(from)) return;
    const stat = fs.statSync(from);
    if (stat.isDirectory()) { for (const name of fs.readdirSync(from)) copy(path.join(from, name), path.join(to, name)); return; }
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(from, to);
    files++; bytes += stat.size;
  };
  for (const name of WANTED) if (fs.existsSync(path.join(root, name))) copy(path.join(root, name), path.join(stage, name));
  console.log(`web: staged ${files} files, ${(bytes / 1048576).toFixed(1)} MB`);

  const started = Date.now();
  const player = [path.join(repo, 'build/sgpu-player.exe'), path.join(stage, 'project.json'), '--tools', path.join(repo, '.toolchain'),
    '--headless', '--frames', '3', '--width', '320', '--height', '180'];
  const env = { ...process.env, SGPU_GSC: process.env.SGPU_GSC || 'C:/w/gsc-gsx/gsc.exe', SGPU_RAY_QUERY: '0' };
  const ran = fs.existsSync('C:/w/gpuslot.sh') ? spawnSync('bash', ['C:/w/gpuslot.sh', ...player], { env, encoding: 'utf8', maxBuffer: 1 << 28 }) : spawnSync(player[0], player.slice(1), { env, encoding: 'utf8', maxBuffer: 1 << 28 });
  const log = `${ran.stdout || ''}\n${ran.stderr || ''}`;
  fs.writeFileSync(path.join(out, 'compile.log'), log);
  const errors = log.split('\n').filter(line => /^\[error\]/.test(line));
  if (ran.status !== 0 || errors.length || !/"ok":true/.test(log)) { console.error(`web: the native compile failed (see ${path.join(out, 'compile.log')}):\n${errors.slice(0, 12).join('\n')}`); process.exit(1); }
  console.log(`web: compiled in ${((Date.now() - started) / 1000).toFixed(0)} s`);
}

const loading = path.join(out, 'loading.html');
fs.writeFileSync(loading, fs.readFileSync(path.join(here, 'web-loading.html'), 'utf8').replace('{{ANTON}}', fs.readFileSync(path.join(root, 'fonts/Anton-Regular.ttf')).toString('base64')));
const exported = spawnSync(process.execPath, [path.join(repo, 'tools/web/export.mjs'), '--game', stage, '--out', web, '--title', 'Base Defense', '--loading', loading, ...['--no-subgroups', '--fake-atomics'].filter((flag) => process.argv.includes(flag))], { encoding: 'utf8', maxBuffer: 1 << 28 });
fs.writeFileSync(path.join(out, 'export.log'), `${exported.stdout || ''}\n${exported.stderr || ''}`);
const summary = /SGPU_WEB_EXPORT (\{.*\})/.exec(exported.stdout || '');
if (exported.status !== 0 || !summary) { console.error(`web: the export failed (see ${path.join(out, 'export.log')}):\n${(exported.stderr || exported.stdout || '').trim().split('\n').slice(-12).join('\n')}`); process.exit(1); }
console.log(`web: ${summary[1].slice(0, 600)}`);
console.log(`web: ${web}\n     node tools/web/serve.mjs ${web}`);
if (option('--shot')) execFileSync(process.execPath, [path.join(repo, 'tools/web/run.mjs'), web, '--frames', option('--frames', '240'), '--shot', path.resolve(option('--shot'))], { stdio: 'inherit' });
if (process.argv.includes('--serve')) execFileSync(process.execPath, [path.join(repo, 'tools/web/serve.mjs'), web], { stdio: 'inherit' });
