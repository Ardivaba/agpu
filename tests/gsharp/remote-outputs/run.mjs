// Execute real component-handle calls: source-only helper tests miss wrapper qualifier defects.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runPlayer } from '../../islandspaceflight/player-process.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), repo = path.resolve(here, '../../..');
const options = {};
for (let i = 2; i < process.argv.length; i++) {
  const key = process.argv[i];
  assert(['--gsc', '--player', '--out', '--prepare-only'].includes(key), 'Unknown option: ' + key);
  if (key === '--prepare-only') options[key] = true;
  else { const value = process.argv[++i]; assert(value && !value.startsWith('--'), 'Missing ' + key); options[key] = value; }
}
const compiler = path.resolve(options['--gsc'] || process.env.SGPU_GSC || path.join(repo, 'build/gsharp/gsc.exe'));
const player = path.resolve(options['--player'] || process.env.SGPU_TEST_PLAYER || path.join(repo, 'build/sgpu-player.exe'));
const out = path.resolve(options['--out'] || path.join(repo, 'tests/out/gsharp-remote-outputs'));
const relative = path.relative(here, out);
assert(relative.startsWith('..' + path.sep) || path.isAbsolute(relative), 'Output must be outside the tracked fixture.');
const project = path.join(out, 'project'), code = path.join(project, 'Code'), tools = path.join(repo, '.toolchain');
fs.mkdirSync(code, { recursive: true });
for (const name of ['project.json', 'scene.json', 'Code/Outputs.gs']) fs.copyFileSync(path.join(here, name), path.join(project, name));

const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const compilerFiles = fs.readdirSync(path.dirname(compiler)).filter(name => /\.(exe|dll|json)$/.test(name)).map(name => path.join(path.dirname(compiler), name));
const guardedFiles = [...compilerFiles, player, path.join(path.dirname(player), 'sgpu.dll'),
  ...['project.json', 'scene.json', 'Code/Outputs.gs'].flatMap(name => [path.join(here, name), path.join(project, name)])];
const hashes = Object.fromEntries(guardedFiles.map(file => [file, hash(file)]));
const guard = () => { for (const [file, expected] of Object.entries(hashes)) assert.equal(hash(file), expected, 'Input changed: ' + file); };
const compile = spawnSync(compiler, [code, '--out', path.join(out, 'gsc'), '--project', project], { encoding: 'utf8', windowsHide: true });
fs.writeFileSync(path.join(out, 'compile.log'), compile.stdout + compile.stderr);
assert.equal(compile.status, 0, 'GSC failed; see ' + path.join(out, 'compile.log'));
const generated = fs.readFileSync(path.join(out, 'gsc/OutputProbe.glsl'), 'utf8');
const wrapperQualifiers = {
  out: /gs_call_OutputDonor_Produce\(uint e, float a_input, out float a_scalar, out vec3 a_vector\)/.test(generated),
  ref: /gs_call_OutputDonor_Change\(uint e, inout float a_scalar, inout vec3 a_vector\)/.test(generated)
};
const expected = {
  PresentValid: true, AbsentValid: false,
  PresentOutReturn: 22, PresentOutScalar: 13, PresentOutVector: [5, 4, 9],
  PresentRefReturn: 38, PresentRefScalar: 23, PresentRefVector: [5, 10, 15],
  AbsentOutReturn: 0, AbsentOutScalar: 0, AbsentOutVector: [0, 0, 0],
  AbsentRefReturn: 0, AbsentRefScalar: 5, AbsentRefVector: [1, 2, 3]
};
fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify({ compiler, player, hashes, wrapperQualifiers, expected }, null, 2));
guard();
if (options['--prepare-only']) { console.log(JSON.stringify({ prepared: true, wrapperQualifiers, out })); process.exit(0); }

const log = path.join(out, 'native.log'), dump = path.join(out, 'state.json');
const run = await runPlayer(player, [project, '--headless', '--validation', '--tools', tools, '--cache', path.join(out, 'cache'),
  '--width', '32', '--height', '18', '--frames', '3', '--dt', '.016666666666666666', '--dump-components', dump],
  { log, env: { ...process.env, SGPU_GSC: compiler, VK_ADD_LAYER_PATH: path.join(tools, 'vvl') }, onProgress: console.log });
guard();
assert.equal(run.status, 0, 'Native execution failed; see ' + log);
const text = fs.readFileSync(log, 'utf8');
assert(!/\[error\]|\berror:/i.test(text), 'Native error; see ' + log);
const match = /SGPU_RESULT (\{.*\})/.exec(text); assert(match, 'Missing native result.');
const native = JSON.parse(match[1]); assert(native.ok); assert.equal(native.validation_errors, 0);
const actual = JSON.parse(fs.readFileSync(dump)).find(value => value.type === 'OutputProbe' && value.entity === 20);
assert(actual, 'Missing probe component.');
const failures = Object.entries(expected).filter(([key, value]) => JSON.stringify(actual[key]) !== JSON.stringify(value))
  .map(([key, value]) => ({ field: key, expected: value, actual: actual[key] }));
fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify({ native, wrapperQualifiers, expected, actual, failures }, null, 2));
assert.equal(failures.length, 0, 'Cross-component outputs did not propagate: ' + JSON.stringify(failures));
assert(wrapperQualifiers.out && wrapperQualifiers.ref, 'Generated wrapper qualifiers are missing.');
console.log('PASS: scalar/vector out and ref, return controls, missing receiver defaults, Vulkan validation.');
