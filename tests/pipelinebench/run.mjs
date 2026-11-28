#!/usr/bin/env node
// Builds tests/out/pipelinebench/pipelinebench.exe from a native build's objects and replays a pipeline dump on the GPU
// with the driver's disk cache defeated. See README.md.
//
//   node tests/pipelinebench/run.mjs build  [--build NATIVE_BUILD_DIR]
//   node tests/pipelinebench/run.mjs replay <dump-dir> [--build DIR] [--driver-cache | --driver-cache-dir DIR] [--allow-busy]
//                                                 [-- bench options...]
//
// replay forwards everything after `--` (or any unknown option) to pipelinebench.exe (--seq, --match, --repeat,
// --nonce, --jobs, --glsl, --from-glsl, --glslang-time, --out ...). Unless --driver-cache is given, the NVIDIA disk
// cache is pointed at a fresh empty folder and disabled (__GL_SHADER_DISK_CACHE*), on top of the per-create SPIR-V nonce.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const native = path.resolve(here, '../..');
const outDir = path.join(native, 'tests/out/pipelinebench');
const exe = path.join(outDir, 'pipelinebench.exe');
const zig = path.join(native, '.toolchain/zig/zig.exe');

const argv = process.argv.slice(2);
const command = argv.shift();
let build = path.join(native, 'tests/out/bench-build');
let driverCache = false, driverCacheDir = null, allowBusy = false;
const rest = [];
let dump;
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--build') build = path.resolve(argv[++i]);
  else if (a === '--driver-cache') driverCache = true;
  else if (a === '--driver-cache-dir') driverCacheDir = path.resolve(argv[++i]);
  else if (a === '--allow-busy') allowBusy = true;
  else if (a === '--') { rest.push(...argv.slice(i + 1)); break; }
  else if (command === 'replay' && !dump && !a.startsWith('--')) dump = path.resolve(a);
  else rest.push(a);
}

function run(cmd, args) {
  const r = spawnSync(cmd, args, { windowsHide: true, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) { console.error((r.stdout ?? '') + (r.stderr ?? '') + (r.error ?? '')); process.exit(1); }
  return r.stdout;
}

function buildExe() {
  const flagsFile = path.join(build, 'obj/src/core/pipeline.o.flags');
  if (!fs.existsSync(flagsFile)) {
    console.error(`No native build at ${build}: node build.mjs --no-copy --build-dir ${build}`);
    process.exit(1);
  }
  fs.mkdirSync(outDir, { recursive: true });
  const flags = JSON.parse(fs.readFileSync(flagsFile, 'utf8'));
  const object = path.join(outDir, 'bench.o');
  run(zig, ['cc', ...flags, '-c', path.join(here, 'bench.c'), '-o', object]);
  const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
  const objects = walk(path.join(build, 'obj')).filter(p => p.endsWith('.o') && !p.includes(path.sep + 'player' + path.sep));
  run(zig, ['cc', '-target', 'x86_64-windows-gnu', '-g', '-o', exe, object, ...objects,
    '-luser32', '-lgdi32', '-lws2_32', '-lwinmm', '-lole32', '-lshell32', '-lpsapi']);
  console.error(`built ${exe}`);
}

if (command === 'build') { buildExe(); process.exit(0); }
if (command !== 'replay' || !dump) {
  console.error('usage: run.mjs build [--build DIR] | run.mjs replay <dump-dir> [--build DIR] [--driver-cache] [--allow-busy] [-- bench options]');
  process.exit(2);
}
if (!fs.existsSync(exe) || fs.statSync(exe).mtimeMs < fs.statSync(path.join(here, 'bench.c')).mtimeMs) buildExe();

// One heavy driver-compile process at a time on this machine (don't measure contended numbers).
if (!allowBusy) {
  const busy = run('powershell.exe', ['-NoProfile', '-Command',
    '@(Get-Process pipelinebench -ErrorAction SilentlyContinue).Count']).trim();
  if (Number(busy) > 0) { console.error('another pipelinebench is running; pass --allow-busy to run anyway'); process.exit(1); }
}

const env = { ...process.env, SGPU_TOOL_DIR: path.join(native, '.toolchain') };
if (driverCacheDir) {
  // the driver's disk cache enabled, in a private folder (coldness experiments: reuse one folder across runs)
  fs.mkdirSync(driverCacheDir, { recursive: true });
  Object.assign(env, { __GL_SHADER_DISK_CACHE: '1', __GL_SHADER_DISK_CACHE_PATH: driverCacheDir, __GL_SHADER_DISK_CACHE_SKIP_CLEANUP: '1' });
  console.error(`driver disk cache: enabled, path ${driverCacheDir}`);
} else if (!driverCache) {
  // NVIDIA: a fresh, empty disk-cache folder per run, and the cache disabled. The per-create SPIR-V nonce (bench.c) is
  // what actually guarantees misses; these keep the user's real driver cache untouched and unpolluted.
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), 'sgpu-pipelinebench-nvcache-'));
  Object.assign(env, { __GL_SHADER_DISK_CACHE: '0', __GL_SHADER_DISK_CACHE_PATH: cache, __GL_SHADER_DISK_CACHE_SKIP_CLEANUP: '1' });
  console.error(`driver disk cache: disabled, path ${cache}`);
}
const child = spawn(exe, [dump, ...rest], { env, stdio: 'inherit', windowsHide: true });
child.on('close', code => process.exit(code ?? 1));
