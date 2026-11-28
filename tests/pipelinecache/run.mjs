#!/usr/bin/env node
// CPU-only regression: the executable never loads Vulkan or touches the running game's cache.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const native = path.resolve(here, '../..');
const out = path.join(here, 'out');
const runDir = path.join(out, `run-${Date.now()}-${process.pid}`);
fs.mkdirSync(runDir, { recursive: true });
const executable = path.join(out, 'cache_test.exe');
const zig = path.join(native, '.toolchain/zig/zig.exe');

// pipeline.c embeds these shaders, but this test replaces vkCreateShaderModule and never executes their bytes.
fs.writeFileSync(path.join(out, 'sg_engine_shaders.h'),
    '#include <stdint.h>\nstatic const uint32_t sg_spv_fullscreen_vert[] = {0x07230203,0,0,1,0};\n' +
    'static const uint32_t sg_spv_present_frag[] = {0x07230203,0,0,1,0};\n');
const compile = spawnSync(zig, ['cc', '-target', 'x86_64-windows-gnu', '-std=c11', '-O2', '-g', '-Wall', '-Wextra',
    '-Werror', '-Wno-unused-parameter', '-Wno-comment', '-Wno-missing-field-initializers', '-fno-strict-aliasing',
    '-D_CRT_SECURE_NO_WARNINGS', '-DNOMINMAX', '-DSGPU_BUILD', '-DVK_USE_PLATFORM_WIN32_KHR',
    ...['include', 'src', 'src/core', 'third_party/volk', '.toolchain/vulkan-headers/include'].map(p => `-I${path.join(native, p)}`),
    `-I${out}`, path.join(here, 'cache_test.c'), path.join(native, 'third_party/volk/volk.c'),
    '-o', executable, '-luser32', '-lshell32'], { windowsHide: true, encoding: 'utf8', timeout: 120000 });
fs.writeFileSync(path.join(runDir, 'build.log'), (compile.stdout ?? '') + (compile.stderr ?? ''));
assert.equal(compile.status, 0, `CPU fixture build failed: ${compile.error ?? ''}\n${compile.stdout}\n${compile.stderr}`);

const unit = spawnSync(executable, ['unit', runDir], { windowsHide: true, encoding: 'utf8', timeout: 15000 });
fs.writeFileSync(path.join(runDir, 'unit.log'), (unit.stdout ?? '') + (unit.stderr ?? ''));
process.stdout.write(unit.stdout ?? '');
assert.equal(unit.status, 0, `Cache lifecycle regression failed: ${unit.error ?? ''}\n${unit.stderr}`);

const restartDir = path.join(runDir, 'restart');
const child = spawn(executable, ['checkpoint', restartDir], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
let childOutput = '';
let childError = '';
child.stderr.on('data', data => childError += data);
await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { child.kill(); reject(new Error('Checkpoint child timed out')); }, 10000);
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.stdout.on('data', data => {
        childOutput += data;
        if (childOutput.includes('CHECKPOINT_READY')) {
            clearTimeout(timer);
            child.kill(); // Intentionally bypass normal shutdown in this fixture only.
        }
    });
    child.on('close', () => {
        clearTimeout(timer);
        childOutput.includes('CHECKPOINT_READY') ? resolve() : reject(new Error(`Checkpoint child failed: ${childError}`));
    });
});
fs.writeFileSync(path.join(runDir, 'abrupt-child.log'), childOutput + childError);
assert.ok(fs.existsSync(path.join(restartDir, 'pipelines.bin')), 'Checkpoint must exist after force termination');
const resume = spawnSync(executable, ['resume', restartDir], { windowsHide: true, encoding: 'utf8', timeout: 10000 });
fs.writeFileSync(path.join(runDir, 'resume.log'), (resume.stdout ?? '') + (resume.stderr ?? ''));
process.stdout.write(resume.stdout ?? '');
assert.equal(resume.status, 0, `Restart failed to load checkpoint:\n${resume.stderr}`);
fs.writeFileSync(path.join(runDir, 'result.json'), JSON.stringify({ passed: true, scope: 'CPU mocked Vulkan; real core and filesystem',
    abruptRestartPassed: true, evidence: runDir }, null, 2) + '\n');
console.log(`PASS pipeline cache persistence; evidence: ${runDir}`);
