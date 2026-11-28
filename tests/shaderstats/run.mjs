#!/usr/bin/env node
// One island (or any project) run that captures driver shader statistics (SGPU_SHADER_STATS) and per-pass GPU timings
// (SGPU_GPU_PROFILE) together, then prints the ranked report (report.mjs). See README.md.
//
//   node tests/shaderstats/run.mjs --out DIR [--build DIR] [--project DIR | --snapshot NAME] [--cache DIR]
//                                        [--frames N] [--width W --height H] [--gsc PATH] [--ir] [--dump] [-- player args...]
//
// --dump also records a pipeline dump (SGPU_PIPELINE_DUMP) into DIR/dump: the GLSL and SPIR-V of every stage, for
// spvlive.mjs and the pipelinebench.
//
// DIR receives stats.jsonl (driver statistics), player.log (the SGPU_PROFILE lines), shot.png and report.md / report.json.
// --snapshot NAME (default "island") copies examples/island-gs (Code, scene.json, project.json, present.glsl,
// solar) into tests/out/shaderstats/projects/NAME and junctions its gitignored asset folders from the main checkout, so
// a sparse worktree can run it and the source project is never written.
// --cache is the player's cache folder (SPIR-V + VkPipelineCache). Statistics need the driver to create each pipeline,
// which it does on every launch: a warm cache only skips glslang; the driver's own disk cache may answer instantly.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const native = path.resolve(here, '../..');
const args = process.argv.slice(2);
const opt = { '--build': path.join(native, 'tests/out/shaderstats/build'), '--frames': '600', '--width': '1280', '--height': '720' };
const extra = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--') { extra.push(...args.slice(i + 1)); break; }
  if (args[i] === '--ir' || args[i] === '--dump') opt[args[i]] = true;
  else { assert(['--out', '--build', '--project', '--snapshot', '--cache', '--frames', '--width', '--height', '--gsc', '--assets-from'].includes(args[i]), `unknown option ${args[i]}`); opt[args[i]] = args[++i]; }
}
assert(opt['--out'], 'usage: run.mjs --out DIR [--build DIR] [--project DIR | --snapshot NAME] [--cache DIR] [--frames N] [-- player args]');
const out = path.resolve(opt['--out']);
fs.mkdirSync(out, { recursive: true });
const mainRepo = path.resolve(opt['--assets-from'] ?? process.env.SGPU_MAIN_CHECKOUT ?? native);

let project = opt['--project'] && path.resolve(opt['--project']);
if (!project) {
  const root = path.join(native, 'tests/out/shaderstats/projects', opt['--snapshot'] ?? 'island');
  project = path.join(root, 'island-gs');
  if (!fs.existsSync(path.join(project, 'project.json'))) {
    const source = path.join(native, 'examples/island-gs');
    fs.mkdirSync(project, { recursive: true });
    for (const item of ['Code', 'scene.json', 'project.json', 'present.glsl', 'solar'])
      fs.cpSync(path.join(source, item), path.join(project, item), { recursive: true });
    const orbits = path.join(mainRepo, 'examples/island-gs/solar/orbits.bin');
    if (!fs.existsSync(path.join(project, 'solar/orbits.bin')) && fs.existsSync(orbits)) fs.copyFileSync(orbits, path.join(project, 'solar/orbits.bin'));
    const link = (target, at) => { fs.mkdirSync(path.dirname(at), { recursive: true }); fs.symlinkSync(target, at, 'junction'); };
    link(path.join(mainRepo, 'examples/island-gs/models'), path.join(project, 'models'));
    link(path.join(mainRepo, 'examples/island-gs/textures'), path.join(project, 'textures'));
    link(path.join(mainRepo, 'examples/island/textures'), path.join(root, 'island/textures'));
    console.error(`snapshot ${project}`);
  }
}
const player = path.join(path.resolve(opt['--build']), 'sgpu-player.exe');
assert(fs.existsSync(player), `no player at ${player}; node build.mjs --no-copy --build-dir <dir>`);
const gsc = path.resolve(opt['--gsc'] ?? process.env.SGPU_GSC ?? path.join(mainRepo, 'build/gsharp/gsc.exe'));
const cache = path.resolve(opt['--cache'] ?? path.join(native, 'tests/out/shaderstats/cache'));
const stats = path.join(out, 'stats.jsonl');
fs.rmSync(stats, { force: true });
fs.rmSync(stats + '.ir', { recursive: true, force: true });
const env = { ...process.env, SGPU_SHADER_STATS: stats, SGPU_GPU_PROFILE: '1', SGPU_GSC: gsc, SGPU_COMPILE_TRACE: '1', SGPU_KERNEL_INDIRECT: '1' };
if (opt['--ir']) env.SGPU_SHADER_STATS_IR = '1';
if (opt['--dump']) { fs.rmSync(path.join(out, 'dump'), { recursive: true, force: true }); env.SGPU_PIPELINE_DUMP = path.join(out, 'dump'); }
const argv = [project, '--tools', path.join(native, '.toolchain'), '--cache', cache, '--width', opt['--width'], '--height', opt['--height'],
  '--headless', '--frames', opt['--frames'], '--dt', '0.0166667', '--screenshot', path.join(out, 'shot.png'), ...extra];
fs.writeFileSync(path.join(out, 'run.json'), JSON.stringify({ project, player, gsc, cache, argv, started: new Date().toISOString() }, null, 2) + '\n');
const log = fs.createWriteStream(path.join(out, 'player.log'));
const t0 = Date.now();
const child = spawn(player, argv, { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
child.stdout.pipe(log, { end: false });
child.stderr.pipe(log, { end: false });
child.on('close', code => {
  log.end(() => {
    console.error(JSON.stringify({ exit: code, seconds: (Date.now() - t0) / 1000, stats, log: path.join(out, 'player.log') }));
    const r = spawn(process.execPath, [path.join(here, 'report.mjs'), '--stats', stats, '--profile', path.join(out, 'player.log'),
      '--markdown', path.join(out, 'report.md'), '--json', path.join(out, 'report.json')], { stdio: 'inherit' });
    r.on('close', c => process.exit(code || c));
  });
});
