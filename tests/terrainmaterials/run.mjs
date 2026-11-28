// CPU repeat/gradient/asset regression. Full shader appearance and frame cost require separate GPU captures.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), repo = path.resolve(here, '../..');
const option = name => { const i = process.argv.indexOf(name); return i < 0 ? undefined : process.argv[i + 1]; };
const source = path.resolve(option('--source') || path.join(repo, 'examples/island-gs'));
const out = path.resolve(option('--out') || path.join(repo, 'tests/out/terrain-material-regression'));
const shader = fs.readFileSync(path.join(source, 'Code/TerrainPlanetMaterial.gs'), 'utf8');
const bindings = fs.readFileSync(path.join(source, 'Code/WorldTerrainMaterials.gs'), 'utf8');
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
function body(name) {
  const at = shader.indexOf(' ' + name + '('); assert(at >= 0, 'Missing actual helper: ' + name);
  const open = shader.indexOf('{', at); let end = open + 1, depth = 1;
  for (; depth && end < shader.length; end++) { if (shader[end] === '{') depth++; else if (shader[end] === '}') depth--; }
  assert.equal(depth, 0); return shader.slice(open + 1, end - 1).replace(/\/\/[^\r\n]*/g, '');
}
const compact = text => text.replace(/\s+/g, '');
assert.equal(compact(body('GeologicalRepeatTile')), 'returntexture.SampleGrad(uv,dx,dy);', 'Repeat sampling must not inset, clamp, wrap or shrink its coordinates/gradients.');
const hex = compact(body('GeologicalHex'));
for (const required of [
  'GeologicalRotate(uv-center,turn)*scale+offset', 'GeologicalRotate(dx,turn)*scale', 'GeologicalRotate(dy,turn)*scale',
  'GeologicalRotate(newVector2(tn.x,tn.y),(4-turn)&3)', 'scale*w/max(tn.z,0.15f)', 'maps.SampleGrad(sampleUv,sampleDx,sampleDy)',
]) assert(hex.includes(required), 'Changed sampling/normal contract: ' + required);
assert(!/Camera|FrameDelta|Render\.|fract\(uv|clamp\(uv/.test(hex), 'Patch transforms must remain body-fixed.');
assert.equal((body('GeologicalMaterial').match(/Scene\.First<WorldTerrainMaterials>/g) || []).length, 1, 'Resolve material bindings once per geological call.');
assert(!shader.includes('CaveRockAlbedo') && !shader.includes('CaveRockNormal'), 'Do not reuse cave bindings for planets.');
for (const value of [...bindings.matchAll(/public Texture \w+.*?=\s*"([^"]+)"/g)].map(m => m[1]))
  assert(value.startsWith('textures/planet/') && !value.includes('..'), 'Material assets must use project-relative paths.');

// Evaluate the actual tiny rotation helper. Only vector negation needs a JS equivalent;
// the independent oracle below uses analytic derivatives and rotation matrices.
class Vec2 { constructor(x, y) { this.x = x; this.y = y; } }
const rotateBody = body('GeologicalRotate').replace(/new Vector2/g, 'new Vec2').replace(/-v(?![.\w])/g, 'new Vec2(-v.x,-v.y)').replace(/(\d)f\b/g, '$1');
const actualRotate = new Function('v', 'turn', 'Vec2', rotateBody);
const rotate = (v, turn) => { const r = actualRotate(new Vec2(v[0], v[1]), turn, Vec2); return [r.x, r.y]; };
const height = ([u, v]) => .22 * Math.sin(2 * Math.PI * u) + .17 * Math.cos(4 * Math.PI * v);
let gradientMaxError = 0, repeatBoundaryMaxDelta = 0, coordinateMaxError = 0;
for (let turn = 0; turn < 4; turn++) for (const scale of [.75, 1, 1.35]) for (let i = 0; i < 128; i++) {
  const p = [i * .173 - 7.3, i * .349 + 1.1], q = rotate(p, turn).map(v => v * scale), a = turn * Math.PI / 2;
  const independent = [(Math.cos(a) * p[0] - Math.sin(a) * p[1]) * scale, (Math.sin(a) * p[0] + Math.cos(a) * p[1]) * scale];
  coordinateMaxError = Math.max(coordinateMaxError, ...q.map((v, j) => Math.abs(v - independent[j])));
  const dq = [.22 * 2 * Math.PI * Math.cos(q[0] * 2 * Math.PI), -.17 * 4 * Math.PI * Math.sin(q[1] * 4 * Math.PI)];
  const transformed = rotate(dq, (4 - turn) & 3).map(v => v * scale), e = 1e-5;
  for (let axis = 0; axis < 2; axis++) {
    const l = p.slice(), r = p.slice(); l[axis] -= e; r[axis] += e;
    const numeric = (height(rotate(r, turn).map(v => v * scale)) - height(rotate(l, turn).map(v => v * scale))) / (2 * e);
    gradientMaxError = Math.max(gradientMaxError, Math.abs(numeric - transformed[axis]));
  }
  const fraction = i / 128, edge = 1e-7;
  repeatBoundaryMaxDelta = Math.max(repeatBoundaryMaxDelta, Math.abs(height([-edge, fraction]) - height([edge, fraction])), Math.abs(height([fraction, 1 - edge]) - height([fraction, 1 + edge])));
}
assert(coordinateMaxError < 1e-12); assert(gradientMaxError < 1e-6); assert(repeatBoundaryMaxDelta < 1e-6);

// Independent continuity/bounded-support check; this reference is tied to the source contract above,
// but does not claim to execute the entire shader on the CPU.
assert(hex.includes('sharpened=bary2*bary2*bary2*bary;'));
const supportMatch = /float support\s*=.*?\*\s*([0-9.]+)f;/.exec(body('GeologicalHex')); assert(supportMatch);
const support = Number(supportMatch[1]); assert(support > 0 && support <= .001);
let active = 0, maximumMixRangeChange = 0;
for (let i = 0; i < 100000; i++) {
  let x = (i * .61803398875) % 1, y = (i * .41421356237) % 1; if (x + y > 1) { x = 1 - x; y = 1 - y; }
  const w = [x, y, 1 - x - y].map(v => v ** 7), cut = Math.max(...w) * support, clipped = w.map(v => Math.max(v - cut, 0));
  const a = w.reduce((s, v) => s + v, 0), b = clipped.reduce((s, v) => s + v, 0);
  active += clipped.filter(v => v > 0).length;
  maximumMixRangeChange = Math.max(maximumMixRangeChange, w.reduce((s, v, j) => s + Math.abs(v / a - clipped[j] / b), 0) * .5);
}
assert(maximumMixRangeChange < .0021);

const manifest = JSON.parse(fs.readFileSync(path.join(source, 'textures/planet/manifest.json'), 'utf8'));
assert.equal(manifest.license, 'CC0-1.0'); assert.equal(manifest.outputs.length, 4);
const assets = manifest.outputs.map(asset => {
  const file = path.resolve(source, asset.file); assert(file.startsWith(source + path.sep));
  const bytes = fs.readFileSync(file), hash = sha(bytes); assert.equal(hash, asset.fileSha256, 'Generated asset changed: ' + asset.file);
  return { file: asset.file, sha256: hash, bytes: bytes.length };
});
const result = { source, shaderSha256: sha(shader), bindingSha256: sha(bindings), coordinateMaxError, gradientMaxError, repeatBoundaryMaxDelta,
  meanActivePatches: active / 100000, maximumMixRangeChange, assets,
  qualification: 'CPU source-contract, analytic rotation/gradient, periodic-boundary and asset-integrity checks. Full hex evaluation, hardware filtering, motion, depth coverage and performance require GPU acceptance.' };
fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(result, null, 2) + '\n');
console.log('PASS terrain material repeat/gradient/asset regression: ' + path.join(out, 'results.json'));
