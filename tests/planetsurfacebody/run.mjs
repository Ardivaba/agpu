// Prepare by default; --run executes the actual accessor through the GPU's entity-handle path.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runPlayer } from '../islandspaceflight/player-process.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const options = {};
for (let i = 2; i < process.argv.length; i++) {
  const key = process.argv[i];
  assert(['--source', '--out', '--player', '--run'].includes(key), 'Unknown option: ' + key);
  if (key === '--run') { options[key] = true; continue; }
  const value = process.argv[++i];
  assert(value && !value.startsWith('--'), 'Missing value: ' + key); options[key] = value;
}
const source = path.resolve(options['--source'] || path.join(repo, 'examples/island-gs'));
const out = path.resolve(options['--out'] || path.join(repo, 'tests/out/planet-surface-body/probe'));
const project = path.join(out, 'project'), code = path.join(project, 'Code');
const player = path.resolve(options['--player'] || path.join(repo, 'build/sgpu-player.exe'));
const compiler = path.join(repo, 'build/gsharp/gsc.exe'), tools = path.join(repo, '.toolchain');
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const input = path.join(source, 'Code/PlanetBody.gs');
const scenePath = path.join(source, 'scene.json'), cataloguePath = path.join(source, 'solar/scene-bodies.json');
const sourceHashes = Object.fromEntries([input, scenePath, cataloguePath].map(file => [file, hash(file)]));
const shader = fs.readFileSync(input, 'utf8').replaceAll('\r\n', '\n');
function block(signature) {
  const start = shader.indexOf(signature); assert(start >= 0, 'Missing actual source: ' + signature);
  const open = shader.indexOf('{', start); assert(open > start);
  let depth = 1, end = open + 1;
  for (; depth; end++) { assert(end < shader.length); if (shader[end] === '{') depth++; if (shader[end] === '}') depth--; }
  return shader.slice(start, end);
}
const accessor = block('public PlanetSurfaceBody ReadSurfaceBody()');
const valueStruct = block('public struct PlanetSurfaceBody');
const fields = { Id: 'BodyId', Kind: 'Kind', MaterialStyle: 'MaterialStyle', Home: 'Home', Radius: 'SafeRadius()',
  HasOcean: 'HasOcean', HasVegetation: 'HasVegetation', Center: 'Center', Tint: 'Tint',
  AtmosphereDensity: 'AtmosphereDensity', AtmosphereHeight: 'AtmosphereHeight' };
assert.deepEqual([...valueStruct.matchAll(/public\s+\w+\s+(\w+)\s*;/g)].map(match => match[1]), Object.keys(fields),
  'Update parity coverage when receiver fields change.');
const properties = ['MaterialStyle', 'Tint', 'Kind', 'Home', 'Radius', 'Center', 'AtmosphereDensity', 'AtmosphereHeight'];
const lines = shader.split('\n');
const declarations = properties.map(name => {
  const found = lines.filter(line => line.includes('[Property]') && new RegExp('\\b' + name + '\\s*\\{').test(line));
  assert.equal(found.length, 1, 'Expected actual property declaration: ' + name); return found[0];
});
const helpers = ['BodyId', 'SafeRadius', 'HasOcean', 'HasVegetation'].map(name => {
  const found = lines.filter(line => line.includes('=>') && new RegExp('public\\s+\\w+\\s+' + name + '\\b').test(line));
  assert.equal(found.length, 1); assert(found[0].includes('=>'), 'Expected expression helper: ' + name); return found[0];
});
const checks = (value, body) => Object.entries(fields).map(([field, member]) => `${value}.${field} != ${body}.${member}`).join(' || ');
assert(!fs.existsSync(path.join(out, 'state.json')), 'Existing GPU evidence: choose a fresh --out directory.');
fs.mkdirSync(code, { recursive: true });
fs.writeFileSync(path.join(code, 'PlanetBody.gs'), `using static Sandbox.Gpu.Glsl;
public sealed class PlanetBody : GpuComponent
{
${[...declarations, ...helpers].join('\n')}
${accessor}
}
${valueStruct}
`);
fs.writeFileSync(path.join(code, 'QueryProbe.gs'), `using static Sandbox.Gpu.Glsl;
public sealed class QueryProbe : GpuComponent
{
 [State] public uint Samples;
 [State] public uint Failures;
 [State] public uint InvalidFailures;
 [State] public uint Styles;
 protected override void OnFixedUpdate()
 {
  Samples = 0u; Failures = 0u; InvalidFailures = 0u; Styles = 0u;
  foreach ( var body in Scene.All<PlanetBody>() )
  {
   // Compare a separately resolved entity handle against the iterator's direct component reads.
   var handle = body.GameObject.Get<PlanetBody>();
   var value = handle.ReadSurfaceBody();
   if ( ${checks('value', 'body')} ) Failures++;
   Samples++; Styles |= 1u << body.MaterialStyle;
  }
  // This entity has no PlanetBody: preserve generated default returns too.
  var absent = GameObject.Get<PlanetBody>();
  var invalid = absent.ReadSurfaceBody();
  if ( absent.IsValid() || ${checks('invalid', 'absent')} ) InvalidFailures++;
 }
}
`);
const scene = read(scenePath), catalogue = read(cataloguePath);
assert.equal(new Set(catalogue.map(body => body.entityId)).size, catalogue.length);
const entities = catalogue.map(entry => {
  const entity = scene.entities.find(item => item.id === entry.entityId);
  const body = entity?.components?.find(component => component.type === 'PlanetBody');
  assert(body, 'Missing catalogue body: ' + entry.name);
  return { id: entity.id, name: entity.name, components: [Object.fromEntries(Object.entries(body)
    .filter(([key]) => key === 'type' || properties.includes(key)))] };
});
assert(!entities.some(entity => entity.id >= 9999 && entity.id <= 10005), 'Boundary fixture IDs collide with the catalogue.');
entities.push({ id: 9999, name: 'Probe without PlanetBody', components: [{ type: 'QueryProbe' }] });
for (let i = 0; i < 6; i++) entities.push({ id: 10000 + i, name: 'Style boundary ' + i, components: [{ type: 'PlanetBody',
  MaterialStyle: i, Tint: [.017 + i * .013, .333 + i * .077, .999 - i * .019], Radius: i === 0 ? 0 : 1 + i,
  Home: i % 2 === 0, Kind: i % 5, Center: [i * .123, -i * 15.125, i * 430.5], AtmosphereDensity: i * .2, AtmosphereHeight: i * .13 }] });
fs.writeFileSync(path.join(project, 'scene.json'), JSON.stringify({ schema: 1, entities }));
fs.writeFileSync(path.join(project, 'project.json'), JSON.stringify({ sgpu: { scene: 'scene.json', components: 'Code' } }));
const compile = spawnSync(compiler, [code, '--out', path.join(out, 'gsc'), '--project', project], { windowsHide: true, encoding: 'utf8' });
fs.writeFileSync(path.join(out, 'compile.log'), (compile.stdout || '') + (compile.stderr || ''));
assert.equal(compile.status, 0, 'See compile.log: ' + (compile.error?.message || 'GSC failed.'));
assert(fs.readFileSync(path.join(out, 'gsc/QueryProbe.glsl'), 'utf8').includes('gs_call_PlanetBody_ReadSurfaceBody(handle)'),
  'Probe must exercise the generated entity-handle call.');
const fixtureFiles = ['Code/PlanetBody.gs', 'Code/QueryProbe.gs', 'scene.json', 'project.json'].map(name => path.join(project, name));
const identity = Object.fromEntries(fixtureFiles.map(file => [file, hash(file)]));
const manifest = { sourceHashes, identity, catalogueBodies: catalogue.length, boundaryBodies: 6, samples: catalogue.length + 6 };
fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log('Prepared', manifest.samples, 'actual-source receiver cases plus invalid-handle defaults; GPU not run.');
if (!options['--run']) process.exit(0);

const guard = spawnSync('powershell.exe', ['-NoProfile', '-Command',
  '@(Get-Process sgpu-player,scene_readback,sunlens_test -ErrorAction SilentlyContinue).Count'], { windowsHide: true, encoding: 'utf8' });
assert.equal(guard.status, 0); assert.equal(Number(guard.stdout.trim()), 0, 'GPU lane occupied.');
const log = path.join(out, 'native.log'), dump = path.join(out, 'state.json');
const result = await runPlayer(player, [project, '--headless', '--validation', '--tools', tools, '--cache', path.join(out, 'cache'),
  '--width', '32', '--height', '32', '--frames', '3', '--dt', '0.016666667', '--dump-components', dump],
  { log, env: { ...process.env, SGPU_GSC: compiler, VK_ADD_LAYER_PATH: path.join(tools, 'vvl') }, onProgress: console.log });
assert.equal(result.status, 0, 'See native.log');
const text = fs.readFileSync(log, 'utf8'); assert(!/\[error\]|\berror:/i.test(text), 'See native.log');
const native = JSON.parse(/SGPU_RESULT (\{.*\})/.exec(text)[1]); assert(native.ok); assert.equal(native.validation_errors, 0);
const probe = read(dump).find(item => item.entity === 9999 && item.type === 'QueryProbe');
assert(probe); assert.equal(probe.Samples, manifest.samples); assert.equal(probe.Styles, 63);
assert.equal(probe.Failures, 0); assert.equal(probe.InvalidFailures, 0);
for (const [file, digest] of Object.entries({ ...sourceHashes, ...identity })) assert.equal(hash(file), digest, 'Source changed: ' + file);
fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify({ manifest, player: hash(player), probe, native }, null, 2));
console.log('PASS', manifest.samples, 'bodies, six styles and invalid defaults; exact GPU field parity, zero validation errors.');
