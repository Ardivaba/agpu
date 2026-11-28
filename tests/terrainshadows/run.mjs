// CPU mathematical oracle and source contracts. This does not execute GLSL or use the GPU.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const options = {};
for (let i = 2; i < process.argv.length; i++) {
  const key = process.argv[i];
  assert(['--source', '--out'].includes(key), 'Unknown option: ' + key);
  const value = process.argv[++i]; assert(value && !value.startsWith('--')); options[key] = value;
}
const source = path.resolve(options['--source'] || path.join(repo, 'examples/island-gs'));
const out = path.resolve(options['--out'] || path.join(repo, 'tests/out/terrain-shadows'));
const read = name => fs.readFileSync(path.join(source, name), 'utf8');
const compact = value => value.replace(/\/\/[^\r\n]*/g, '').replace(/\s+/g, '');
const shader = read('Code/terrain_sun_shadow.glsl'), terrain = read('Code/PlanetTerrain.gs');
const glsl = compact(shader);
for (const required of [
  '#ifndefISLAND_TERRAIN_SUN_SHADOW_GLSL', 'cross(dFdx(world),dFdy(world))',
  'vec3X=vec3(vp[0][0],vp[1][0],vp[2][0]);', 'vec3Y=vec3(vp[0][1],vp[1][1],vp[2][1]);',
  'vec3Z=vec3(vp[0][2],vp[1][2],vp[2][2]);', 'if(facing<=0.02)returnsunShadow(world,N);',
  'vec2gradient=-2.0*vec2(dot(N,X)/dot(X,X),dot(N,Y)/dot(Y,Y))*(dot(Z,Z)/dot(N,Z));',
  'vec4dx=(base.x+0.5+vec4(0.0,1.0,1.0,0.0))*texel-uv.x;',
  'vec4dy=(base.y+0.5+vec4(1.0,1.0,0.0,0.0))*texel-uv.y;',
  'vec4receiver=vec4(s.z+bias)+gradient.x*dx+gradient.y*dy;', 'vec4l=step(d,receiver);',
  'vec3p=world+N*max(SL_FRAME.shadowConfig.y,0.0);',
]) assert(glsl.includes(required), 'Changed receiver-plane contract; update the oracle/review: ' + required);

const shadeStart = terrain.indexOf('public static Vector3 ShadeSolidRelative(');
assert(shadeStart >= 0);
const local = terrain.indexOf('if ( local )', shadeStart);
const derivative = terrain.indexOf('TerrainSunShadow.islandTerrainPlaneNormal(', local);
const filter = terrain.indexOf('TerrainSunShadow.islandTerrainSunShadow(', derivative);
const varying = terrain.indexOf('if ( NoL > 0f && distance < 160f * shadowScale )', local);
assert(local > shadeStart && derivative > local && varying > derivative && filter > varying,
  'Derivatives must precede varying lighting/distance conditions.');
const prefix = compact(terrain.slice(local, derivative));
const conditions = [...prefix.matchAll(/if\(([^)]*)\)/g)].map(match => match[1]);
assert.deepEqual(conditions, ['local', 'frame.CurvatureRadius!=frame.PhysicalRadius'],
  'Only draw-uniform body/frame conditions may enclose the derivative call.');
assert(prefix.includes('floatshadowScale=min(1f,receiver.Radius/1300f);'));
assert(compact(terrain).includes('smoothstep(100f*shadowScale,160f*shadowScale,distance)'));

const add = (a, b) => a.map((v, i) => v + b[i]), sub = (a, b) => a.map((v, i) => v - b[i]);
const mul = (a, k) => a.map(v => v * k), dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = a => mul(a, 1 / Math.hypot(...a));
let seed = 923514;
const rand = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
const make = (sun, sx, sy, sz, t) => {
  const Z = norm(sun), X = norm(cross(Math.abs(Z[1]) < .9 ? [0, 1, 0] : [1, 0, 0], Z)), Y = cross(Z, X);
  return { axes: [X, Y, Z], rows: [mul(X, sx), mul(Y, sy), mul(Z, sz)], t };
};
const maps = [
  { axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], rows: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], t: [0, 0, 0] },
  make([0, 0, 1], .005, .008, .001, [.3, -.1, .7]),
  make([.43, .58, -.69], .004, .006, .0013, [-.2, .1, .4]),
];
const gradient = (m, N) => {
  const [X, Y, Z] = m.rows;
  if (dot(N, Z) / Math.hypot(...Z) <= .02) return null;
  return [-2 * dot(N, X) / dot(X, X) * dot(Z, Z) / dot(N, Z), -2 * dot(N, Y) / dot(Y, Y) * dot(Z, Z) / dot(N, Z)];
};
const project = (m, p) => m.rows.map((row, i) => dot(row, p) + m.t[i]);
let compared = 0, maxError = 0, guarded = 0, negativeWrong = 0;
for (const [mapIndex, m] of maps.entries()) for (let trial = 0; trial < 300; trial++) {
  const [X, Y, Z] = m.axes, facing = trial < 6 ? [-1, 0, .005, .019, .02, .021][trial] : .03 + rand() * .97;
  const tangent = norm(add(mul(X, rand() * 2 - 1), mul(Y, rand() * 2 - 1)));
  const N = add(mul(Z, facing), mul(tangent, Math.sqrt(Math.max(0, 1 - facing * facing))));
  const g = gradient(m, N);
  if (facing < .019999) { assert.equal(g, null); guarded++; continue; }
  if (!g) { assert(facing <= .02000001); guarded++; continue; }
  const planePoint = [(rand() - .5) * 30, (rand() - .5) * 30, (rand() - .5) * 30], p = add(planePoint, mul(N, .035));
  const s = project(m, p), uv = [s[0] * .5 + .5, s[1] * .5 + .5], texel = 1 / 2048;
  const depthBias = .025 * Math.hypot(...m.rows[2]);
  for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) {
    const suv = [uv[0] + x * texel * 1.25, uv[1] + y * texel * 1.25], base = suv.map(v => Math.floor(v / texel - .5));
    for (const [ox, oy] of [[0, 1], [1, 1], [1, 0], [0, 0]]) {
      const q = [(base[0] + .5 + ox) * texel, (base[1] + .5 + oy) * texel];
      // Independent oracle: inverse-map UV, then intersect its world-space light
      // ray with the displaced plane. No depth-gradient formula is used here.
      const rayOrigin = add(mul(X, (q[0] * 2 - 1 - m.t[0]) / Math.hypot(...m.rows[0])),
        mul(Y, (q[1] * 2 - 1 - m.t[1]) / Math.hypot(...m.rows[1])));
      const hit = add(rayOrigin, mul(Z, dot(N, sub(p, rayOrigin)) / dot(N, Z)));
      const expected = project(m, hit)[2] + depthBias;
      const actual = s[2] + depthBias + g[0] * (q[0] - uv[0]) + g[1] * (q[1] - uv[1]);
      const error = Math.abs(expected - actual); maxError = Math.max(maxError, error);
      assert(error < 1e-10, `Depth/UV mismatch in map ${mapIndex}: ${error}`);
      assert(actual >= project(m, hit)[2] - 1e-10, 'Receiver plane self-shadows.');
      assert(actual < project(m, add(hit, mul(Z, 1)))[2], 'Reverse-Z blocker comparison is inverted.');
      const wrong = s[2] + depthBias - g[0] * (q[0] - uv[0]) - g[1] * (q[1] - uv[1]);
      negativeWrong += Math.abs(wrong - expected) > 1e-8; compared++;
    }
  }
}
assert(compared > 30000 && guarded > 9 && negativeWrong > 20000);
const directory = JSON.parse(read('solar/scene-bodies.json')), scene = JSON.parse(read('scene.json'));
assert.equal(scene.entities.find(e => e.id === 29).castShadows, true);
assert(scene.entities.filter(e => e.components?.some(c => c.type === 'PlanetGlobeTerrain')).every(e => e.castShadows === false));
const ranges = directory.map(entry => {
  const body = scene.entities.find(e => e.id === entry.entityId).components.find(c => c.type === 'PlanetBody');
  const radius = Math.max(body.Radius, .1), scale = Math.min(1, radius / 1300), start = 100 * scale, end = 160 * scale;
  assert(start > 0 && end > start && end <= 160); assert(end / radius <= 160 / 1300 + 1e-12);
  return { name: entry.name, radius, fadeStartMetres: start, fadeEndMetres: end };
});
const result = { source, compared, guarded, maxDoublePrecisionDepthError: maxError, wrongGradientSignDetected: negativeWrong, ranges,
  shaderSha256: crypto.createHash('sha256').update(shader).digest('hex'),
  note: 'CPU formula/source-contract checks only. Does not execute GLSL, verify GPU derivatives, or establish visual quality/performance.' };
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(result, null, 2));
console.log('PASS terrain shadow plane oracle:', JSON.stringify({ compared, guarded, maxError, bodies: ranges.length }));
