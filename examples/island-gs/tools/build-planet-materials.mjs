// Derive repeat-safe geological textures from the island's existing CC0 Poly Haven atlases.
// No downloads; run ../island/tools/fetch-textures.mjs first if those source atlases are absent.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const options = {};
for (let i = 2; i < process.argv.length; i += 2) {
  assert(['--project', '--source', '--ffmpeg'].includes(process.argv[i]), 'Unknown option: ' + process.argv[i]);
  assert(process.argv[i + 1] && !process.argv[i + 1].startsWith('--'), 'Missing option value.');
  options[process.argv[i]] = process.argv[i + 1];
}
const project = path.resolve(options['--project'] || path.join(here, '..'));
const source = path.resolve(options['--source'] || path.join(project, '../island/textures'));
const ffmpeg = path.resolve(options['--ffmpeg'] || path.join(here, '../../../.toolchain/ffmpeg/bin/ffmpeg.exe'));
const output = path.join(project, 'textures/planet');
const sourceFiles = ['ground_albedo.png', 'ground_normal.png', 'terrain_albedo.png', 'terrain_normal.png'];
for (const name of sourceFiles) assert(fs.existsSync(path.join(source, name)), 'Missing source atlas: ' + name);
assert(fs.existsSync(ffmpeg), 'Missing CPU ffmpeg tool: ' + ffmpeg);
fs.mkdirSync(output, { recursive: true });
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const decode = value => value * value * (value * 0.305306 + 0.682171) + value * 0.012522;
const linear = Array.from({ length: 256 }, (_, i) => decode(i / 255));
const encode = new Uint8Array(65536);
for (let i = 0; i < encode.length; i++) {
  let low = 0, high = 1;
  for (let k = 0; k < 18; k++) {
    const middle = (low + high) * 0.5;
    if (decode(middle) < i / 65535) low = middle; else high = middle;
  }
  encode[i] = Math.round((low + high) * 127.5);
}
function crop(name, size, x, y) {
  return execFileSync(ffmpeg, ['-v', 'error', '-i', path.join(source, name), '-vf', `crop=${size}:${size}:${x}:${y}`,
    '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: size * size * 4 + 65536, windowsHide: true });
}
const outputs = [];
function write(name, pixels, size, channels) {
  const file = path.join(output, name);
  execFileSync(ffmpeg, ['-y', '-v', 'error', '-f', 'rawvideo', '-pixel_format', 'rgba', '-video_size', `${size}x${size}`,
    '-i', '-', '-frames:v', '1', '-map_metadata', '-1', '-pix_fmt', 'rgba', file], { input: pixels, windowsHide: true });
  outputs.push({ file: 'textures/planet/' + name, width: size, height: size, channels, rawRgbaSha256: sha(pixels),
    fileSha256: sha(fs.readFileSync(file)), bytes: fs.statSync(file).size });
}
const cliffColor = crop('ground_albedo.png', 2048, 2048, 2048);
const cliffNormal = crop('ground_normal.png', 2048, 2048, 2048);
const packed = Buffer.alloc(cliffColor.length);
for (let i = 0; i < packed.length; i += 4) {
  const luminance = linear[cliffColor[i]] * 0.2126 + linear[cliffColor[i + 1]] * 0.7152 + linear[cliffColor[i + 2]] * 0.0722;
  packed[i] = encode[Math.max(0, Math.min(65535, Math.round(luminance * 65535)))];
  packed[i + 1] = cliffColor[i + 3]; packed[i + 2] = cliffNormal[i + 2]; packed[i + 3] = cliffNormal[i + 3];
}
write('cliff-surface.png', packed, 2048, ['inverse(Isl.ToLinear)(linear luminance)', 'roughness', 'height', 'AO']);
write('cliff-normal.png', cliffNormal, 2048, ['normal X', 'normal Y', 'height', 'AO']);
write('grain-albedo.png', crop('terrain_albedo.png', 4096, 4096, 0), 4096, ['sRGB R', 'sRGB G', 'sRGB B', 'roughness']);
write('grain-normal.png', crop('terrain_normal.png', 4096, 4096, 0), 4096, ['normal X', 'normal Y', 'height', 'AO']);
const manifest = {
  version: 1, generator: 'tools/build-planet-materials.mjs', license: 'CC0-1.0',
  sourceAssets: [
    { id: 'aerial_rocks_02', author: 'Rob Tuytel', url: 'https://polyhaven.com/a/aerial_rocks_02', atlas: 'ground', crop: [2048, 2048, 2048, 2048] },
    { id: 'dense_sand', author: 'Dimitrios Savva', url: 'https://polyhaven.com/a/dense_sand', atlas: 'terrain', crop: [4096, 0, 4096, 4096] },
  ],
  sourceLicense: 'https://polyhaven.com/license',
  sources: sourceFiles.map(file => ({ file, sha256: sha(fs.readFileSync(path.join(source, file))) })), outputs,
};
fs.writeFileSync(path.join(output, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(JSON.stringify({ project, outputs: outputs.map(x => ({ file: x.file, bytes: x.bytes })) }, null, 2));
