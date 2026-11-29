// Builds and runs the spatial renderer's offline tests (tests/audio-dsp/dsp_test.c): no device, no window, no sound
// out loud. Run through the team's lock:
//   editor-rs/tools/slot perl -e 'alarm 300; exec @ARGV' node tests/audio-dsp/run.mjs [test | integration]
// The real-time device test is separate: tests/audio-dsp/device_run.sh.
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const out = join(here, 'out');
mkdirSync(out, { recursive: true });
const exe = join(out, 'dsp_test');
const src = ['spatial.c', 'dsp.c', 'dsp_hrtf.c'].map(f => join(root, 'src', 'audio', f));
execFileSync('cc', ['-O2', '-g', '-std=gnu11', '-Wall', join(here, 'dsp_test.c'), ...src, '-o', exe, '-lm', '-lpthread'],
  { stdio: 'inherit' });
const only = process.argv[2];
if (only !== 'integration') execFileSync(exe, [out, ...process.argv.slice(2)], { stdio: 'inherit' });
// the renderer through sg_audio (audio.c + miniaudio, capture only)
if (!only || only === 'integration') {
  const iexe = join(out, 'integration_test');
  const mac = process.platform === 'darwin';
  execFileSync('cc', ['-O1', '-g', '-std=gnu11', ...(mac ? ['-include', join(root, 'mac/compat/sgpu_posix_prelude.h'), '-I', join(root, 'mac/compat')] : []),
    '-I', join(root, 'include'), '-I', join(root, 'src'), '-I', join(root, 'src/audio'), join(here, 'integration_test.c'),
    join(root, 'src/audio/audio.c'), ...src, join(root, 'third_party/cjson/cJSON.c'), '-o', iexe,
    ...(mac ? ['-framework', 'CoreAudio', '-framework', 'AudioToolbox', '-framework', 'CoreFoundation'] : []), '-lm', '-lpthread'],
    { stdio: 'inherit' });
  execFileSync(iexe, [out, ...process.argv.slice(3)], { stdio: 'inherit' });
}
