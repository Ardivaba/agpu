#!/usr/bin/env node
// Records a pipeline dump (SGPU_PIPELINE_DUMP) of a project by running a private native build's player headless.
//
//   node tests/pipelinebench/dump.mjs --out DUMP_DIR [--project DIR | --snapshot NAME] [--build DIR] [--real]
//                                            [--frames N] [--gsc PATH]
//
// --snapshot NAME  copies examples/island-gs (Code, scene.json, project.json, present.glsl, solar) to
//                  tests/out/pipelinebench/projects/NAME/island-gs and junctions its large asset folders (models,
//                  textures, ../island/textures) from the checkout that has them, so the run never writes the source
//                  project's .sgpu cache. Reused when it already exists.
// --real           create the real pipelines (cold: as slow as a first launch). Default: SGPU_PIPELINE_DUMP_STUB=1, every
//                  pipeline is created from a trivial stub after being recorded, so the dump takes about a minute.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const native = path.resolve(here, '../..');
const args = process.argv.slice(2);
const opt = { '--build': path.join(native, 'tests/out/bench-build'), '--frames': '3' };
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--real') opt['--real'] = true;
  else { assert(['--out', '--project', '--snapshot', '--build', '--frames', '--gsc', '--assets-from'].includes(args[i]), `unknown option ${args[i]}`); opt[args[i]] = args[++i]; }
}
assert(opt['--out'], 'usage: dump.mjs --out DUMP_DIR [--project DIR | --snapshot NAME] [--build DIR] [--real] [--frames N]');
const out = path.resolve(opt['--out']);
assert(!fs.existsSync(path.join(out, 'pipelines.jsonl')), `${out} already holds a dump; use a new folder`);

// The checkout with the gitignored assets and a built gsc (a sparse worktree has neither): the main checkout.
const mainRepo = path.resolve(opt['--assets-from'] ?? process.env.SGPU_MAIN_CHECKOUT ?? native);
let project = opt['--project'] && path.resolve(opt['--project']);
if (!project) {
  const name = opt['--snapshot'] ?? 'island';
  const root = path.join(native, 'tests/out/pipelinebench/projects', name);
  project = path.join(root, 'island-gs');
  if (!fs.existsSync(path.join(project, 'project.json'))) {
    const source = path.join(native, 'examples/island-gs');
    fs.mkdirSync(project, { recursive: true });
    for (const item of ['Code', 'scene.json', 'project.json', 'present.glsl', 'solar'])
      fs.cpSync(path.join(source, item), path.join(project, item), { recursive: true });
    // generated, gitignored orbit table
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
// gsc: built from this checkout's tools/gsharp (see README), else the main checkout's build/gsharp
const ownGsc = path.join(native, 'tests/out/pipelinebench/gsc/gsc.exe');
const gsc = path.resolve(opt['--gsc'] ?? process.env.SGPU_GSC ?? (fs.existsSync(ownGsc) ? ownGsc : path.join(mainRepo, 'build/gsharp/gsc.exe')));
assert(fs.existsSync(gsc), `no gsc at ${gsc}`);
fs.mkdirSync(out, { recursive: true });
const env = { ...process.env, SGPU_PIPELINE_DUMP: out, SGPU_GSC: gsc, SGPU_COMPILE_TRACE: '1' };
if (!opt['--real']) env.SGPU_PIPELINE_DUMP_STUB = '1'; else delete env.SGPU_PIPELINE_DUMP_STUB;
const argv = [project, '--headless', '--frames', opt['--frames'], '--tools', path.join(native, '.toolchain')];
fs.writeFileSync(path.join(out, 'dump.json'), JSON.stringify({ project, player, gsc, argv, stub: !opt['--real'], started: new Date().toISOString() }, null, 2) + '\n');
const log = fs.createWriteStream(path.join(out, 'player.log'));
const t0 = Date.now();
const child = spawn(player, argv, { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
child.stdout.pipe(log, { end: false });
child.stderr.pipe(log, { end: false });
child.on('close', code => {
  log.end();
  const lines = fs.existsSync(path.join(out, 'pipelines.jsonl')) ? fs.readFileSync(path.join(out, 'pipelines.jsonl'), 'utf8').split('\n').filter(Boolean) : [];
  const n = lines.filter(l => l.includes('"event":"pipeline"')).length;
  console.log(JSON.stringify({ exit: code, seconds: (Date.now() - t0) / 1000, pipelines: n, dump: out, log: path.join(out, 'player.log') }));
  process.exit(code === 0 && n > 0 ? 0 : 1);
});
