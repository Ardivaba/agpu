// Full production world, fixture-only seeded blast, normal simulation/rendering thereafter.
// This is a visual/validation runner; projectile controls and impacts have a separate simulation test.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { hashFiles } from './summarize-timing.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), repo = path.resolve(here, '../..');
const source = path.resolve(process.env.SGPU_NUCLEAR_PROJECT || path.join(repo, 'examples/island-gs'));
const blastCount = Number(process.env.BLAST_COUNT || 1);
assert.ok([1,2,3,4].includes(blastCount));
const out = path.join(here, `out/views-${blastCount}`);
const tools = path.join(repo, '.toolchain');
const compiler = path.join(repo, 'build/gsharp/gsc.exe');
const player = path.resolve(process.env.SGPU_TEST_PLAYER || path.join(repo, 'tests/out/spaceflight-build/sgpu-player.exe'));
const width = Number(process.env.CAPTURE_WIDTH || 1280), height = Number(process.env.CAPTURE_HEIGHT || 720);
const frames = 20;
assert.ok([width, height].every(value => Number.isInteger(value) && value >= 64 && value <= 8192));
const environments = {
  ground: { Point: [0, 0], Altitude: 0.5 },
  ocean: { Point: [0, 300], Altitude: 0.5 },
  coast: { Point: [75, 60], Altitude: 0.5 },
  air: { Point: [0, 0], Altitude: 120 },
  vacuum: { Point: [0, 0], Altitude: 1600 }
};
const label = process.argv[2] || 'ground-fireball';
const all = Object.keys(environments).flatMap(environment => ['fireball', 'mature'].map(phase => `${environment}-${phase}`));
const labels = label === 'all' ? all : [label];
assert.ok(labels.every(value => all.includes(value)), `Choose ${all.join(', ')} or all.`);
const prepareOnly = process.argv.includes('--prepare-only');
fs.mkdirSync(out, { recursive: true });

function requireFreeGpu() {
  const check = spawnSync('powershell.exe', ['-NoProfile', '-Command',
    "@(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -match '^sgpu-player$|^native.*_test$' } | Select-Object Id,ProcessName) | ConvertTo-Json -Compress"],
    { encoding: 'utf8', windowsHide: true });
  assert.equal(check.status, 0, 'Cannot establish a free GPU lane.');
  assert.ok(!check.stdout.trim() || check.stdout.trim() === '[]', `Active GPU/player process; leave it untouched: ${check.stdout}`);
}

for (const name of labels) {
  const [environment, phase] = name.split('-');
  const fixture = path.join(out, name, 'fixture'), code = path.join(fixture, 'Code');
  fs.mkdirSync(code, { recursive: true });
  for (const file of fs.readdirSync(path.join(source, 'Code')))
    if (/\.(gs|glsl)$/.test(file)) fs.copyFileSync(path.join(source, 'Code', file), path.join(code, file));
  fs.copyFileSync(path.join(here, 'Code/NuclearReview.gs'), path.join(code, 'NuclearReview.gs'));
  fs.copyFileSync(path.join(source, 'present.glsl'), path.join(fixture, 'present.glsl'));
  const scene = JSON.parse(fs.readFileSync(path.join(source, 'scene.json'), 'utf8'));
  const config = JSON.parse(fs.readFileSync(path.join(source, 'project.json'), 'utf8'));
  for (const mesh of scene.meshes || []) if (mesh.gltf) mesh.gltf = path.resolve(source, mesh.gltf).replaceAll('\\', '/');
  let nuclearComponents = 0;
  for (const entity of scene.entities) for (const component of entity.components || []) {
    for (const [key, value] of Object.entries(component))
      if (typeof value === 'string' && value.startsWith('models/')) component[key] = path.resolve(source, value).replaceAll('\\', '/');
    if (component.type === 'NuclearWarhead') { nuclearComponents++; component.Active = true; }
  }
  assert.equal(nuclearComponents, 4, 'The candidate scene must contain four unique weapon slots.');
  const review = { ...environments[environment], BlastCount: blastCount, SeedAge: phase === 'fireball' ? 0.05 : 7.7,
    EyeOffset: blastCount > 1 ? [350, 150, 420] : [230, 90, 280], TargetOffset: [0, phase === 'fireball' ? 10 : 65, 0], Fov: 58 };
  scene.entities.push({ id: 800010, name: 'Isolated blast visual review', components: [{ type: 'NuclearReview', ...review }] });
  fs.writeFileSync(path.join(fixture, 'scene.json'), JSON.stringify(scene, null, 2));
  fs.writeFileSync(path.join(fixture, 'project.json'), JSON.stringify(config, null, 2));
  const dest = path.join(out, name, name);
  const compile = spawnSync(compiler, [code, '--out', path.join(out, name, 'gsc'), '--project', fixture],
    { windowsHide: true, encoding: 'utf8', timeout: 90000 });
  fs.writeFileSync(dest + '-compile.log', (compile.stdout || '') + (compile.stderr || ''));
  assert.equal(compile.status, 0, `GSharp compile failed; see ${dest}-compile.log`);
  const identityFiles = [
    ...fs.readdirSync(code).filter(file => /\.(gs|glsl)$/.test(file)).map(file => path.join(code, file)),
    ...['scene.json', 'project.json', 'present.glsl'].map(file => path.join(fixture, file)),
    ...fs.readdirSync(path.dirname(compiler)).filter(file => /\.(dll|exe|json)$/i.test(file)).map(file => path.join(path.dirname(compiler), file)),
    fileURLToPath(import.meta.url), path.join(here, 'Code/NuclearReview.gs')
  ];
  if (!prepareOnly) identityFiles.push(player, path.join(path.dirname(player), 'sgpu.dll'));
  const identity = hashFiles(identityFiles);
  fs.writeFileSync(dest + '-manifest.json', JSON.stringify({ name, review, frames, resolution: [width, height], identity, preparedOnly: prepareOnly }, null, 2));
  if (prepareOnly) { console.log(`Prepared and CPU-compiled ${name}; no GPU work performed.`); continue; }
  requireFreeGpu();
  const dump = dest + '.json';
  if (fs.existsSync(dump)) fs.unlinkSync(dump);
  const env = { ...process.env, SGPU_GSC: compiler, SGPU_KERNEL_INDIRECT: '1', VK_ADD_LAYER_PATH: path.join(tools, 'vvl') };
  delete env.SGPU_GPU_PROFILE;
  const run = spawnSync(player, [fixture, '--headless', '--validation', '--tools', tools, '--assets-root', source,
    '--cache', path.join(out, 'cache'), '--width', String(width), '--height', String(height), '--frames', String(frames),
    '--dt', '.0166666667', '--screenshot', dest + '.png', '--dump-components', dump],
    { windowsHide: true, encoding: 'utf8', timeout: 600000, maxBuffer: 32 * 1024 * 1024, env });
  const log = (run.stdout || '') + (run.stderr || '');
  fs.writeFileSync(dest + '.log', log);
  const marker = /SGPU_RESULT (\{.*\})/.exec(log);
  assert.equal(run.status, 0, `Native capture failed; see ${dest}.log`);
  assert.ok(marker && !/\berror:|\[error\]/i.test(log), 'Missing result or shader failure.');
  const result = JSON.parse(marker[1]);
  assert.equal(result.validation_errors, 0); assert.equal(result.frames, frames); assert.equal(result.ticks, frames);
  assert.equal(JSON.stringify(hashFiles(identityFiles)), JSON.stringify(identity), 'Frozen fixture/compiler/native identity changed during capture.');
  const states = JSON.parse(fs.readFileSync(dump, 'utf8'));
  const blasts = states.filter(component => component.type === 'NuclearWarhead' && component.Stage === 2);
  assert.equal(blasts.length, blastCount);
  const blast = blasts.find(component => component.Slot === 0);
  const camera = states.find(component => component.type === 'NuclearReview');
  const sky = states.find(component => component.type === 'Sky');
  assert.ok(blast && camera && sky, 'Missing actual production components.');
  assert.ok(camera.Sent && camera.Ticks >= 18);
  assert.equal(blast.Stage, 2); assert.equal(blast.Detonations, 1); assert.equal(blast.Shots, 1);
  const expectedPixels = [0,320*180,224*126,184*103,160*90][blastCount];
  for (const active of blasts) assert.ok(active.VolumeReady && active.VolumeWorkCount === expectedPixels && active.SurfaceReady, 'Volume or surface cache was not generated.');
  assert.ok(blasts.reduce((total,active) => total + active.VolumeWorkCount,0) <= 57600);
  assert.ok(blast.Age >= review.SeedAge + 0.2 && blast.Age <= review.SeedAge + 0.4, `Unexpected blast age ${blast.Age}`);
  const closeVector = (a, b) => a.length === 3 && b.length === 3 && a.every((value, i) => Number.isFinite(value) && Math.abs(value - b[i]) < 0.05);
  assert.ok(closeVector(blast.VolumeEye, camera.ReviewEye), 'Volume used a different camera.');
  assert.ok(closeVector(sky.CloudEye, camera.ReviewEye), 'Clouds used a different camera.');
  if (blastCount === 1 && environment === 'ocean') assert.ok(blast.WaterFraction > 0.95);
  if (blastCount === 1 && environment === 'ground') assert.ok(blast.WaterFraction < 0.35);
  if (blastCount === 1 && environment === 'coast') assert.ok(blast.WaterFraction > 0.05 && blast.WaterFraction < 0.95);
  if (environment === 'air' || environment === 'vacuum') assert.equal(blast.SurfaceCoupling, 0);
  if (environment === 'vacuum') assert.ok(blast.AirDensity < 0.00001);
  const summary = { name, blastCount, blastStates: blasts, result, camera: camera.ReviewEye, age: blast.Age, waterFraction: blast.WaterFraction,
    surfaceCoupling: blast.SurfaceCoupling, burstAltitude: blast.BurstAltitude, airDensity: blast.AirDensity,
    volumePixels: blast.VolumeWorkCount, volumeReady: blast.VolumeReady, screenshot: dest + '.png' };
  fs.writeFileSync(dest + '-summary.json', JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary, null, 2));
}
