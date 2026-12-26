// Builds and runs the audio module test (no audio device needed).
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const native = join(here, '..', '..');
const zig = join(native, '.toolchain', 'zig', 'zig.exe');
const out = join(here, 'out');
mkdirSync(out, { recursive: true });
const exe = join(out, 'audio_test.exe');
execFileSync(zig, ['cc', '-O1', '-g', '-std=c11', '-Wall', '-target', 'x86_64-windows-gnu',
  '-I', join(native, 'include'), join(here, 'audio_test.c'), ...['audio.c', 'spatial.c', 'dsp.c', 'dsp_hrtf.c'].map(f => join(native, 'src', 'audio', f)),
  join(native, 'third_party', 'cjson', 'cJSON.c'), '-o', exe], { stdio: 'inherit' });
const assets = process.argv[2] ?? join(here, 'fixtures');
execFileSync(exe, [assets, join(out, 'capture_test.wav')], { stdio: 'inherit' });
