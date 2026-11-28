// Exact SolarWorld/PlanetBody with own actor ApplySolarFrame excerpts; deterministic orbit publisher.
// --prepare-only compiles without starting Vulkan. Full flight/input integration is a separate test.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const here=path.dirname(fileURLToPath(import.meta.url)),repo=path.resolve(here,'../..');
const arg=process.argv.indexOf('--source-project');
const sourceProject=arg>=0?path.resolve(process.argv[arg+1]):path.join(repo,'examples/island-gs');
const out=path.join(here,'out/solar-world'),fixture=path.join(out,'fixture'),code=path.join(fixture,'Code');
const compiler=path.join(repo,'build/gsharp/gsc.exe'),tools=path.join(repo,'.toolchain');
const player=process.env.SGPU_TEST_PLAYER||path.join(repo,'tests/out/ground-final-build/sgpu-player.exe');
fs.mkdirSync(code,{recursive:true});
// Remove only this harness's obsolete controlled dependency file, never production files.
const obsolete=path.join(code,'Actors.gs');if(fs.existsSync(obsolete))fs.unlinkSync(obsolete);
const names=['SolarSystem.gs','SolarWorld.gs','PlanetBody.gs','PlanetSpace.gs','IslandShip.gs','IslandPlayer.gs','IslandPlanet.gs','NuclearWarhead.gs'];
const sources=Object.fromEntries(names.map(name=>[name,fs.readFileSync(path.join(sourceProject,'Code',name),'utf8').replace(/^\uFEFF/,'')]));
for(const name of ['SolarWorld.gs','PlanetBody.gs'])fs.writeFileSync(path.join(code,name),sources[name]);
function method(text,signature){const start=text.indexOf(signature),open=text.indexOf('{',start);assert(start>=0&&open>start,signature);let depth=1,end=open+1;for(;depth&&end<text.length;end++){if(text[end]==='{')depth++;else if(text[end]==='}')depth--;}assert.equal(depth,0);return text.slice(start,end);}
const helpers=['PlanetBody FindBody(','Vector3 ToWorldAt(','Vector3 ToLocalAt(','Vector3 DirectionToWorldAt(','Vector3 DirectionToLocalAt(','Vector3 NormalToWorldAt(','Vector3 NormalToLocalAt('].map(s=>method(sources['PlanetSpace.gs'],'public static '+s));
fs.writeFileSync(path.join(code,'PlanetSpace.gs'),'using static Sandbox.Gpu.Glsl;\npublic static class PlanetSpace {\n'+helpers.join('\n')+'\n}\n');
function prefix(name,endMarker){const whole=method(sources[name],'protected override void OnFixedUpdate()');const start=whole.indexOf('{')+1,end=whole.indexOf(endMarker,start);assert(end>start,name+' prefix');return whole.slice(start,end);}
const metrics=`[State] public int Cases;
 [State] public int Checks;
 [State] public int Failures;
 [State] public int Invalid;
 [State] public float MaximumError;
 [State] public float NegativeControl;
 void Check(Vector3 actual,Vector3 expected) {
  float error=(actual-expected).Length; Checks++;
  if(!(error>=0f&&error<1e10f))Invalid++;
  if(error>.01f)Failures++;
  MaximumError=max(MaximumError,error);
 }`;
let probe=fs.readFileSync(path.join(here,'Code/SolarWorldProbe.gs'),'utf8').replace(/^\uFEFF/,'');
for(const [mark,content] of Object.entries({SOLAR_POSITION:method(sources['SolarSystem.gs'],'public struct SolarPosition'),SOLAR_MATH:'const float CellSize = 1024f;\n'+['public static SolarPosition Normalize(','public static SolarPosition Add(','public static Vector3 Difference('].map(s=>method(sources['SolarSystem.gs'],s)).join('\n'),METRICS:metrics,SHIP_APPLY:method(sources['IslandShip.gs'],'public void ApplySolarFrame()'),PLAYER_APPLY:method(sources['IslandPlayer.gs'],'public void ApplySolarFrame()'),PLANET_FRAME:prefix('IslandPlanet.gs','if ( sgKeyPressed'),WARHEAD_FRAME:prefix('NuclearWarhead.gs','SurfaceWorkCount =')}))probe=probe.replaceAll('// @'+mark+'@',content);
assert(!/@[A-Z_]+@/.test(probe));fs.writeFileSync(path.join(code,'SolarWorldProbe.gs'),probe);
const entity=(id,type,props={})=>({id,components:[{type,...props}]});
const entities=[entity(1,'SolarWorldProbe'),entity(2,'IslandPlanet'),entity(3,'SolarSystem')];
for(let i=0;i<6;i++)entities.push(entity(101+i,'PlanetBody',{Radius:[1.26510585,17.038119,1300,14200,1300,1300][i],Kind:i===4?3:1,Active:i!==5,OrbitIndex:i,Relief:.02}));
entities.push(entity(107,'PlanetBody',{Radius:1.26510585,Kind:1,Active:true,OrbitIndex:-1,Center:[2048,-1.26510585,1024],Relief:.02}));
for(const b of [0,1,2,3,6]){
 for(let s=0;s<8;s++)entities.push(entity(2000+b*8+s,'IslandShip',{BodyIndex:b,Scenario:s}));
 for(let s=0;s<4;s++){entities.push(entity(4000+b*4+s,'IslandPlayer',{BodyIndex:b,Scenario:s}));entities.push(entity(5000+b*4+s,'NuclearWarhead',{BodyIndex:b,Scenario:s}));}
}
fs.writeFileSync(path.join(fixture,'scene.json'),JSON.stringify({schema:1,entities}));
fs.writeFileSync(path.join(fixture,'project.json'),JSON.stringify({sgpu:{scene:'scene.json',components:'Code',tickRate:60}}));
const manifest={sourceProject,sourceSha256:Object.fromEntries(Object.entries(sources).map(([name,text])=>[name,crypto.createHash('sha256').update(text).digest('hex')])),cases:12,expectedChecks:5244,expectedActors:81,actualSources:['SolarWorld.gs','PlanetBody.gs'],extractedSources:['SolarSystem split-coordinate math','PlanetSpace.gs helpers','IslandShip.ApplySolarFrame','IslandPlayer.ApplySolarFrame','IslandPlanet frame prefix','NuclearWarhead frame prefix'],controlledOrbitPublisher:true,minimalActorStateHolders:true,toleranceMeters:.01,toleranceReason:'Four solar radii1.265..14200m, tiny unscaled legacy body and alternating1024m grid rebases; 0.01m bounds float32 rounding and tiny-body midpoint blend sensitivity.'};
fs.writeFileSync(path.join(out,'manifest.json'),JSON.stringify(manifest,null,2));
const compile=spawnSync(compiler,[code,'--out',path.join(out,'compiled'),'--project',fixture],{windowsHide:true,encoding:'utf8',timeout:120000});
fs.writeFileSync(path.join(out,'compile.log'),(compile.stdout||'')+(compile.stderr||''));
assert.equal(compile.status,0,'See out/solar-world/compile.log');
if(process.argv.includes('--prepare-only')){console.log('SolarWorld fixture CPU-compiled; no GPU launched.');process.exit(0);}
const guard=spawnSync('powershell.exe',['-NoProfile','-Command','@(Get-Process sgpu-player -ErrorAction SilentlyContinue).Count'],{windowsHide:true,encoding:'utf8'});
assert.equal(guard.status,0);assert.equal(Number(guard.stdout.trim()),0,'GPU lane occupied.');
const statePath=path.join(out,'state.json');
const run=spawnSync(player,[fixture,'--headless','--validation','--tools',tools,'--width','32','--height','18','--frames','14','--dt','.0166666667','--dump-components',statePath],{windowsHide:true,encoding:'utf8',timeout:180000,env:{...process.env,SGPU_GSC:compiler,SGPU_TOOL_DIR:tools,VK_ADD_LAYER_PATH:path.join(tools,'vvl')}});
const log=(run.stdout||'')+(run.stderr||'');fs.writeFileSync(path.join(out,'run.log'),log);
assert.equal(run.status,0,run.error?.message||log);assert(!/\[error\]|\berror:/i.test(log),log);
const result=/SGPU_RESULT (\{.*\})/.exec(log);assert(result);assert.equal(JSON.parse(result[1]).validation_errors,0);
const state=JSON.parse(fs.readFileSync(statePath,'utf8')).find(c=>c.type==='SolarWorldProbe');assert(state);
fs.writeFileSync(path.join(out,'result.json'),JSON.stringify({...manifest,state},null,2));
assert.equal(state.Cases,12);assert.equal(state.Checks,manifest.expectedChecks);assert.equal(state.ActorCount,manifest.expectedActors);assert.equal(state.Invalid,0);assert.equal(state.Failures,0);
assert(state.MaximumPositionError<=.01);assert(state.MaximumBoostCarryDifference<.0001);
assert.equal(state.SweepChecks,4);assert.equal(state.SweepFailures,0);assert(state.SweepMaximumError<.00001);
assert.equal(state.PrecisionError,0);assert(state.NaivePrecisionError>=.125);
assert(state.FrameNegativeControl>10&&state.WarheadNegativeControl>10&&state.BoostNegativeControl>10);
console.log('PASS SolarWorld orbital carry/rebase/stage contracts: '+JSON.stringify(state));
