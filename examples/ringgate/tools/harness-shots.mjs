// Renders the harness's preset views (harness/image.glsl, presetView) headless with sgpu-player, one PNG each.
//   node examples/ringgate/tools/harness-shots.mjs <out dir> [views, e.g. 0,1,2] [WxH]
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const repo = resolve(root, '..', '..');
const outDir = resolve(process.argv[2] || join(root, 'harness', 'out'));
const views = (process.argv[3] || '1,2,3,4').split(',').map(Number);
const size = (process.argv[4] || '1280x720').split('x');
const viewFile = join(root, 'harness', 'view.glsl');
const original = readFileSync(viewFile, 'utf8');
mkdirSync(outDir, { recursive: true });
try {
  for (const v of views) {
    writeFileSync(viewFile, original.replace(/#define VIEW \d+/, `#define VIEW ${v}`));
    const shot = join(outDir, `view${v}.png`);
    const log = execFileSync(join(repo, 'build', 'sgpu-player.exe'), [
      join(root, 'harness'), '--headless', '--frames', '4', '--width', size[0], '--height', size[1],
      '--screenshot', shot, '--tools', join(repo, '.toolchain'),
    ], { encoding: 'utf8' });
    const r = /SGPU_RESULT (.*)/.exec(log);
    console.log(`view ${v}: ${shot} ${r ? `gpu ${JSON.parse(r[1]).gpu_ms.toFixed(1)} ms` : log}`);
  }
} finally {
  writeFileSync(viewFile, original);
}
