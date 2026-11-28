// Full production island: deterministic walkthrough/spaceflight captures (not an isolated renderer fixture).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const label = process.argv[2] || 'arrival', frames = process.argv[3] || '12', input = process.argv[4] || '';
if (!/^[a-z0-9_-]+$/i.test(label)) throw Error('Invalid capture label');
const out = path.join(root, 'tests/out/island-spaceflight');
fs.mkdirSync(out, { recursive: true });
const tools = path.join(root, '.toolchain'), dest = path.join(out, label);
const result = spawnSync(process.env.SGPU_TEST_PLAYER || path.join(root, 'tests/out/spaceflight-build/sgpu-player.exe'),
  [path.join(root, 'examples/island-gs'), '--headless', '--validation', '--tools', tools,
    '--cache', path.join(root, 'examples/island-gs/.sgpu/cache'),
    '--width', process.env.CAPTURE_WIDTH || '960', '--height', process.env.CAPTURE_HEIGHT || '540', '--frames', frames, '--dt', '.0166666667',
    '--input', input, '--screenshot', dest + '.png', '--gpu-times', dest + '-times.txt', '--dump-components', dest + '.json'],
  { windowsHide: true, encoding: 'utf8', timeout: 600000, maxBuffer: 20 * 1024 * 1024,
    env: { ...process.env, SGPU_GSC: path.join(root, 'build/gsharp/gsc.exe'), VK_ADD_LAYER_PATH: path.join(tools, 'vvl') } });
const log = (result.stdout || '') + (result.stderr || '');
fs.writeFileSync(dest + '.log', log);
const match = /SGPU_RESULT (\{.*\})/.exec(log);
if (result.status !== 0 || !match || JSON.parse(match[1]).validation_errors || /\berror:|\[error\]/i.test(log)) throw Error(log.slice(-14000) || String(result.error));
console.log(match[0] + '\n' + dest + '.png');
