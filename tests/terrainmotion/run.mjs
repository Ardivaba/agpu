// Fixed canonical ground rays across moving observer frames; actual production triangle/projection helpers.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runPlayer } from '../islandspaceflight/player-process.mjs';
const here = path.dirname(fileURLToPath(import.meta.url)), repo = path.resolve(here, '../..');
const option = name => { const at = process.argv.indexOf(name); return at < 0 ? undefined : process.argv[at + 1]; };
const out = path.resolve(option('--out') || path.join(repo, 'tests/out/terrain-motion', `run-${Date.now()}-${process.pid}`));
const compiler = path.resolve(option('--compiler') || process.env.SGPU_GSC || path.join(repo, 'build/gsharp/gsc.exe'));
const player = path.resolve(option('--player') || process.env.SGPU_TEST_PLAYER || path.join(repo, 'build/sgpu-player.exe'));
const tools = path.join(repo, '.toolchain');
const project = path.join(out, 'project'), code = path.join(project, 'Code');
if (!process.argv.includes('--reuse-prepared')) {
const prepared = spawnSync(process.execPath, [path.join(here, '../terrainpatch/run.mjs'), '--prepare-only', '--out', out, '--compiler', compiler, ...(option('--source') ? ['--source', option('--source')] : [])], { windowsHide: true, encoding: 'utf8' });
assert.equal(prepared.status, 0, prepared.stdout + prepared.stderr);
fs.unlinkSync(path.join(code, 'PatchProbe.gs'));
fs.copyFileSync(path.join(here, 'Code/MotionProbe.gs'), path.join(code, 'MotionProbe.gs'));
const dependencies = path.join(code, 'Dependencies.gs');
const content = fs.readFileSync(dependencies, 'utf8');
const old = /public static Vector4 SampleCachedDirection\(PlanetBody body,Vector3 direction\)\{[^\r\n]+\}/;
assert(old.test(content), 'Update the isolated field stub deliberately when the fixture API changes.');
fs.writeFileSync(dependencies, content.replace(old, `public static Vector4 SampleCachedDirection(PlanetBody body,Vector3 direction){
 float h=body.Height*(.25f*sin(direction.x*27f+direction.y*9f)*cos(direction.z*31f)+.1f*sin(direction.x*11f-direction.y*5f+direction.z*21f));
 return new Vector4(h,0f,0f,0f);
}`));
}
const liveScene = JSON.parse(fs.readFileSync(path.join(repo, 'examples/island-gs/scene.json'), 'utf8'));
const preparedPatch = fs.readFileSync(path.join(code, 'PlanetTerrainPatch.gs'), 'utf8');
const levels = Number(/\bLevels\s*=\s*(\d+)/.exec(preparedPatch)[1]);
const preparedProbe = fs.readFileSync(path.join(code, 'MotionProbe.gs'), 'utf8');
const nearSteps = Number(/\bNearSteps\s*=\s*(\d+)/.exec(preparedProbe)?.[1] || 17);
const cases = ['Earth', 'Mars', 'Ganymede'].map(name => {
 const entity = name === 'Earth' ? liveScene.entities.find(e => e.components?.some(c => c.type === 'PlanetBody' && c.Home)) : liveScene.entities.find(e => e.name === name);
 const body = entity.components.find(c => c.type === 'PlanetBody');
 return { name: name.toLowerCase(), home: !!body.Home, radius: body.Radius, height: Math.min(120, body.Radius * Math.max(body.Relief, .1)) };
});
if (!process.argv.includes('--expect-bubbling')) cases.push(...cases.map(c => ({ ...c, name: c.name + '-oblique', nearSite: 1 })));
const scene = c => ({ schema: 1, entities: [
 { id: 1, components: [{ type: 'PlanetBody', Radius: c.radius, Height: c.height, Kind: 1, Home: c.home }, { type: 'PlanetGlobeTerrain' }] },
 { id: 2, components: [{ type: 'PlanetGeography', Ready: true }] }, { id: 3, components: [{ type: 'MotionProbe', ...(c.nearSite ? { NearSite: c.nearSite } : {}) }] }
] });
if (!process.argv.includes('--reuse-prepared')) {
fs.writeFileSync(path.join(project, 'scene.json'), JSON.stringify(scene(cases[0])));
const compile = spawnSync(compiler, [code, '--out', path.join(out, 'motion-compiled'), '--project', project], { windowsHide: true, encoding: 'utf8', timeout: 120000 });
fs.writeFileSync(path.join(out, 'motion-compile.log'), (compile.stdout || '') + (compile.stderr || ''));
assert.equal(compile.status, 0, 'See ' + path.join(out, 'motion-compile.log'));
const manifest = JSON.parse(fs.readFileSync(path.join(out, 'manifest.json'), 'utf8'));
Object.assign(manifest, { cases, levels, nearSteps, note: `Actual mesh/projection helpers, isolated smooth nonconstant physical height field. Eight coarse fixed canonical rays, 17 moving observer frames and flat/partial/rigid curvature. Near controls sweep all ${levels} LOD boundaries over ${nearSteps} positions, including the complete continuous transition and its ownership handoff, with frozen projection, frozen clipmap and both moving. Intersections measure physical surface motion.` });
fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2));
}
if (process.argv.includes('--prepare-only')) { console.log('CPU motion fixture prepared: ' + out); process.exit(0); }
const decode = value => new Float32Array(new Uint32Array([value]).buffer)[0];
const results = [];
for (const c of cases) {
 const guard = spawnSync('powershell.exe', ['-NoProfile', '-Command', '@(Get-Process sgpu-player -ErrorAction SilentlyContinue).Count'], { windowsHide: true, encoding: 'utf8' });
 assert.equal(guard.status, 0); assert.equal(Number(guard.stdout.trim()), 0, 'GPU lane occupied.');
 fs.writeFileSync(path.join(project, 'scene.json'), JSON.stringify(scene(c)));
 const log = path.join(out, c.name + '.log'), dump = path.join(out, c.name + '.json');
 const run = await runPlayer(player, [project, '--headless', '--validation', '--tools', tools, '--cache', path.join(out, 'cache'), '--width', '32', '--height', '18', '--frames', '3', '--dump-components', dump],
  { log, env: { ...process.env, SGPU_GSC: compiler, VK_ADD_LAYER_PATH: path.join(tools, 'vvl') }, onProgress: console.log });
 const text = fs.readFileSync(log, 'utf8'); assert.equal(run.status, 0, text.slice(-12000)); assert.match(text, /validation on/);
 const native = JSON.parse(/SGPU_RESULT (\{.*\})/.exec(text)[1]); assert.equal(native.ok, true); assert.equal(native.validation_errors, 0);
 const state = JSON.parse(fs.readFileSync(dump, 'utf8')).find(s => s.type === 'MotionProbe'); assert(state);
 assert.equal(state.Samples, 408); assert.equal(state.Missing, 0); assert.equal(state.Invalid, 0);
 const motion = Object.fromEntries(['FlatRange', 'BlendRange', 'RigidRange', 'MaximumDirectionError', 'MaximumFieldError'].map(name => [name + 'Metres', decode(state[name + 'Bits'])]));
 let near, snap;
 const activeLevels = state.TestLevels || levels;
 if (!process.argv.includes('--expect-bubbling')) {
  assert.equal(state.NearSamples, activeLevels * 9 * nearSteps, 'All near controls must intersect actual owned triangles.');
  assert.equal(state.NearMissing, 0); assert.equal(state.NearInvalid, 0);
  assert.equal(state.NearRanges.length, levels * 3); assert.equal(state.NearDistances.length, levels * 3);
  near = state.NearRanges.slice(0, activeLevels * 3).map((range, id) => {
   const distance = state.NearDistances[id];
   assert([...range, ...distance].every(Number.isFinite));
   return { level: id % activeLevels, curvature: ['flat', 'partial', 'rigid'][Math.floor(id / activeLevels)],
    lodOnlyRangeMetres: range[0], projectionOnlyRangeMetres: range[1], combinedRangeMetres: range[2], maximumStepMetres: range[3],
    minimumDistanceMetres: distance[0], maximumDistanceMetres: distance[1], maximumFieldErrorMetres: distance[2], globalGridSpacing: distance[3] };
  });
  if (preparedProbe.includes('CheckSnaps')) {
   assert.equal(state.SnapSamples, activeLevels * 12); assert.equal(state.SnapMissing, 0);
   snap = { maximumStepMetres: decode(state.SnapMaximumBits), samples: state.SnapSamples };
   assert(snap.maximumStepMetres < c.radius * .000004, 'An ownership snap introduced a discontinuous surface jump: ' + JSON.stringify(snap));
  }
 }
 results.push({ ...c, state, motion, near, snap }); fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(results, null, 2));
 assert(motion.MaximumDirectionErrorMetres < .005, 'Radial ray must remain on the fixed canonical direction.');
 if (process.argv.includes('--expect-bubbling')) assert(motion.FlatRangeMetres > .1, 'Baseline must reproduce measurable observer-induced surface movement.');
 else assert(motion.FlatRangeMetres < .05 && motion.BlendRangeMetres < .05 && motion.RigidRangeMetres < .005, 'Fixed ground point moved when the observer moved: ' + JSON.stringify(motion));
 console.log((process.argv.includes('--expect-bubbling') ? 'REPRODUCED ' : 'PASS ') + c.name + ' ' + JSON.stringify(motion));
 if (near) console.log('NEAR DIAGNOSTIC '+c.name+' '+JSON.stringify(near.filter(row=>row.curvature==='flat')));
 if (snap) console.log('SNAP DIAGNOSTIC '+c.name+' '+JSON.stringify(snap));
}
console.log(out);
