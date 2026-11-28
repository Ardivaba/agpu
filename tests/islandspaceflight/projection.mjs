// Runs the actual GSharp projection on Vulkan, including inverse-Jacobian normals and radial camera roll.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const here = path.dirname(fileURLToPath(import.meta.url)), repo = path.resolve(here, '../..');
const out = path.join(here, 'out'), fixture = path.join(out, 'projection'), code = path.join(fixture, 'Code');
fs.mkdirSync(code, { recursive: true });
for (const name of ['Isl.gs', 'CaveShelter.gs', 'IslandPlanet.gs', 'PlanetSpace.gs', 'PlanetBody.gs', 'PlanetRenderBridge.gs', 'planet_render_bridge.glsl'])
  fs.copyFileSync(path.join(repo, 'examples/island-gs/Code', name), path.join(code, name));
fs.copyFileSync(path.join(here, 'Code/ProjectionProbe.gs'), path.join(code, 'ProjectionProbe.gs'));
fs.writeFileSync(path.join(code, 'Dependencies.gs'), `
public sealed class IslandShip : GpuComponent { [State] public bool Ready; [State] public bool Piloting; [State] public Vector3 FlightPosition; }
public sealed class IslandPlayer : GpuComponent { [State] public bool CanonicalReady; [State] public Vector3 CanonicalFeet; }
`);
fs.writeFileSync(path.join(fixture, 'project.json'), JSON.stringify({ sgpu: { scene: 'scene.json', components: 'Code' } }));
const entities = [{ id: 1, components: [{ type: 'IslandPlanet' }, { type: 'ProjectionProbe' }] }];
for (let i = 0; i < 521; i++) entities.push({ id: 100 + i, components: [{ type: 'PlanetBody', Center: [i * 10000, -1300, 0], Radius: 1300, Home: i === 0 }] });
fs.writeFileSync(path.join(fixture, 'scene.json'), JSON.stringify({ schema: 1, entities }));
const tools = path.join(repo, '.toolchain');
const compile = spawnSync(path.join(repo, 'build/gsharp/gsc.exe'), [code, '--out', path.join(out, 'projection-compiled'), '--project', fixture], { windowsHide: true, encoding: 'utf8', timeout: 120000 });
if (compile.status !== 0) throw Error((compile.stdout || '') + (compile.stderr || ''));
if (process.argv.includes('--prepare-only')) { console.log('CPU compiled actual projection/frame fixture.'); process.exit(0); }
const guard = spawnSync('powershell.exe', ['-NoProfile', '-Command', '@(Get-Process sgpu-player -ErrorAction SilentlyContinue).Count'], { windowsHide: true, encoding: 'utf8' });
if (guard.status || Number(guard.stdout.trim())) throw Error('GPU lane occupied; preserve existing player.');
const run = spawnSync(process.env.SGPU_TEST_PLAYER || path.join(repo, 'tests/out/multiplanet-final-build/sgpu-player.exe'),
  [fixture, '--headless', '--validation', '--tools', tools, '--width', '64', '--height', '36', '--frames', '2', '--dt', '.0166666667', '--dump-components', path.join(out, 'projection.json')],
  { windowsHide: true, encoding: 'utf8', timeout: 180000, env: { ...process.env, SGPU_GSC: path.join(repo, 'build/gsharp/gsc.exe'), VK_ADD_LAYER_PATH: path.join(tools, 'vvl') } });
const log = (run.stdout || '') + (run.stderr || '');
fs.writeFileSync(path.join(out, 'projection.log'), log);
const result = /SGPU_RESULT (\{.*\})/.exec(log);
if (run.status !== 0 || !result || JSON.parse(result[1]).validation_errors || /\berror:/i.test(log)) throw Error(log);
const probe = JSON.parse(fs.readFileSync(path.join(out, 'projection.json'), 'utf8')).find(c => c.type === 'ProjectionProbe');
for (const [key, limit] of Object.entries({ RoundTripError: 0.0002, DirectionError: 0.000002, NormalError: 0.000002, TangentError: 0.001, CameraError: 0.00001, AntipodeError: 0.001,
  FramePointError: 0.015, FrameDirectionError: 0.00002, FrameNormalError: 0.00002, FrameTangentError: 0.015, FrameVelocityError: 0.002, FrameVelocityDerivativeError: 0.02,
  FrameHandednessError: 0.00002, FrameTransportReturnError: 0.001, FrameTransportJump: 0.03, BodyFrameError: 0.015 }))
  if (!Number.isFinite(probe[key]) || probe[key] > limit) throw Error(`${key}: ${probe[key]} exceeds ${limit}`);
if (probe.Samples !== 320) throw Error('Projection samples missing');
if (probe.FrameSamples !== 320 || probe.TransportSamples !== 1024 || probe.BodyFrameSamples !== 5 || probe.LastBodyId !== 620) throw Error('Moving-frame samples or uncapped body lookup missing.');
console.log('PASS: 320 projection + 320 moving-frame samples, 1024 transport steps, 521-body lookup; zero Vulkan validation errors.', probe);
