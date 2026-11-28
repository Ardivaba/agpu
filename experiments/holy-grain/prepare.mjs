import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const experiment = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(experiment, '../..');
const args = process.argv.slice(2);
const usage = 'node experiments/holy-grain/prepare.mjs --out <new-project-directory> [--source <island-project>]';
if (args.includes('--help')) { console.log(usage); process.exit(0); }
const options = {};
for (let i = 0; i < args.length; i += 2) {
  assert(['--out', '--source'].includes(args[i]) && args[i + 1] && !args[i + 1].startsWith('--'), usage);
  assert(!(args[i] in options), `Repeated option: ${args[i]}`);
  options[args[i]] = args[i + 1];
}
assert(options['--out'], usage);
const source = fs.realpathSync(path.resolve(options['--source'] || path.join(repo, 'examples/island-gs')));
const out = path.resolve(options['--out']);
assert(!fs.existsSync(out), 'Output must be a new directory. Existing projects are never overwritten or deleted.');
const relativeOut = path.relative(source, out);
assert(relativeOut.startsWith('..' + path.sep) || path.isAbsolute(relativeOut), 'Output must be outside the source project.');
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const codeName = 'WorldZHolyGrain.gs';
const component = path.join(experiment, codeName);
const terrainPath = path.join(source, 'Code/PlanetTerrain.gs');
const terrain = fs.readFileSync(terrainPath, 'utf8');
assert(!terrain.includes('WorldZHolyGrain'), 'Source already has a Holy Grain receiver; use the unmodified island project.');
assert(!fs.existsSync(path.join(source, 'Code', codeName)), 'Source already contains the experimental component.');

// Include both neighbouring statements so an upstream receiver change fails explicitly.
const before = [
  '\t\tfloat groundView = (1f - clamp( dot( n, up ), -1f, 1f )) * 0.5f;',
  '\t\tcolor += GroundBounce( material.Albedo, new Vector3( cachedLight.x, cachedLight.y, cachedLight.z ), sunlight,',
  '\t\t\tgroundView, cachedLight.w, dot( up, sun ), material.Ao, reflected, weather.Night );',
  '\t\t// The authored home\'s LampSurface path below already includes the ship; every other body uses'
];
const after = [
  before[0],
  '\t\tvar fallbackBounce = GroundBounce( material.Albedo, new Vector3( cachedLight.x, cachedLight.y, cachedLight.z ), sunlight,',
  before[2],
  '\t\tfloat representedMass = 0f;',
  '\t\tfloat broadMass = groundView + (1f - groundView) * (1f - clamp( cachedLight.w, 0f, 1f ));',
  '\t\tvar grain = Vector4.Zero;',
  '\t\tif ( local ) grain = WorldZHolyGrain.Sample( body, relative, n, broadMass, out representedMass );',
  '\t\tvar transportedBounce = material.Albedo * new Vector3( grain.x, grain.y, grain.z ) * material.Ao * (1f - reflected);',
  '\t\t// The local graph replaces only the terrain hemisphere it actually represents. The existing',
  '\t\t// broad neighbourhood supplies the remaining distant reflection, with no duplicate local bounce.',
  '\t\tvar combinedBounce = WorldZHolyGrain.CombineDiffuse( fallbackBounce, transportedBounce, broadMass, representedMass );',
  '\t\tcolor += mix( fallbackBounce, combinedBounce, clamp( grain.w, 0f, 1f ) );',
  before[3]
];
const newline = terrain.includes('\r\n') ? '\r\n' : '\n';
const anchor = before.join(newline);
assert.equal(terrain.split(anchor).length, 2, 'PlanetTerrain receiver anchor must match exactly once; review upstream changes.');
const overlaidTerrain = terrain.replace(anchor, after.join(newline));
const scene = readJson(path.join(source, 'scene.json'));
assert(Array.isArray(scene.entities) && scene.entities.length > 0, 'Expected island scene entities.');
assert(!scene.entities.some(entity => entity.components?.some(item => item.type === 'WorldZHolyGrain')), 'Scene already contains Holy Grain.');
const entityId = Math.max(...scene.entities.map(entity => entity.id)) + 1;
assert(Number.isSafeInteger(entityId), 'Expected integer scene entity identifiers.');
scene.entities.push({ id: entityId, name: 'Holy Grain', position: [0, 0, 0], components: [{ type: 'WorldZHolyGrain' }] });
const copied = ['Code', 'solar', 'scene.json', 'project.json', 'present.glsl'];
for (const name of [...copied, 'models', 'textures'])
  assert(fs.existsSync(path.join(source, name)), `Missing required source content: ${name}`);
assert(fs.statSync(component).isFile(), 'Missing packaged experimental component.');
for (const name of ['models', 'textures'])
  assert(fs.statSync(path.join(source, name)).isDirectory(), `Required asset folder is not a directory: ${name}`);

fs.mkdirSync(out, { recursive: true });
for (const name of copied) fs.cpSync(path.join(source, name), path.join(out, name), { recursive: true, errorOnExist: true, force: false });
for (const name of ['models', 'textures'])
  fs.symlinkSync(fs.realpathSync(path.join(source, name)), path.join(out, name), process.platform === 'win32' ? 'junction' : 'dir');
fs.copyFileSync(component, path.join(out, 'Code', codeName));
fs.writeFileSync(path.join(out, 'Code/PlanetTerrain.gs'), overlaidTerrain);
fs.writeFileSync(path.join(out, 'scene.json'), JSON.stringify(scene, null, 2) + '\n');
const hashes = {};
for (const name of fs.readdirSync(path.join(out, 'Code')).filter(name => name.endsWith('.gs')).sort())
  hashes['Code/' + name] = hash(path.join(out, 'Code', name));
for (const name of ['scene.json', 'project.json', 'present.glsl']) hashes[name] = hash(path.join(out, name));
const manifest = { experiment: 'Holy Grain', experimental: true, source, project: out, entityId, hashes };
fs.writeFileSync(path.join(out, 'holy-grain-prepare.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(JSON.stringify({ project: out, entityId, componentSha256: hashes['Code/' + codeName], receiverSha256: hashes['Code/PlanetTerrain.gs'] }, null, 2));
