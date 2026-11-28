// Extract real patch/projection helpers. GPU execution requires the exclusive lane; --prepare-only is CPU-only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runPlayer } from '../islandspaceflight/player-process.mjs';
const here=path.dirname(fileURLToPath(import.meta.url)),repo=path.resolve(here,'../..');
const option=name=>{const at=process.argv.indexOf(name);return at<0?undefined:process.argv[at+1];};
const production=path.resolve(option('--source')||path.join(repo,'examples/island-gs/Code'));
const out=path.resolve(option('--out')||path.join(repo,'tests/out/terrain-patch',`run-${Date.now()}-${process.pid}`));
const fixture=path.join(out,'project'),code=path.join(fixture,'Code');fs.mkdirSync(code,{recursive:true});
const compiler=path.resolve(option('--compiler')||process.env.SGPU_GSC||path.join(repo,'build/gsharp/gsc.exe'));
const player=path.resolve(option('--player')||process.env.SGPU_TEST_PLAYER||path.join(repo,'build/sgpu-player.exe'));
const tools=path.join(repo,'.toolchain'),sources=new Map();
assert(!process.argv.includes('--expect-gap'),'The historical strip gap is covered by the frozen baseline artifact; this runner exercises the current clipmap.');
function source(file){if(!sources.has(file))sources.set(file,fs.readFileSync(path.join(production,file),'utf8'));return sources.get(file);}
function extract(file,name){
  const s=source(file),match=new RegExp('(?:(?:public |private )(?:static )?|static )[A-Za-z0-9_<>]+ '+name+'\\([^\\r\\n]*').exec(s);assert(match,name);
  const start=match.index,open=s.indexOf('{',start),arrow=s.indexOf('=>',start),semi=s.indexOf(';',start);
  if(arrow>=0&&arrow<open)return s.slice(start,semi+1).replace(/^(?:private )?static /,'public static ');
  let depth=1,end=open+1;for(;depth&&end<s.length;end++){if(s[end]==='{')depth++;else if(s[end]==='}')depth--;}
  assert.equal(depth,0);return s.slice(start,end).replace(/^(?:private )?static /,'public static ');
}
function struct(file,name){const s=source(file),start=s.indexOf('public struct '+name),end=s.indexOf('\n}',start);assert(start>=0&&end>start);return s.slice(start,end+2);}
const methods=(file,names)=>names.map(n=>extract(file,n)).join('\n');
const patchConstants=source('PlanetTerrainPatch.gs').match(/public const [^;]+;/g).join('\n');
fs.writeFileSync(path.join(code,'PlanetTerrainPatch.gs'),`using static Sandbox.Gpu.Glsl;
${struct('PlanetTerrainPatch.gs','PlanetPatchFrame')}
public static class PlanetTerrainPatch {${patchConstants}
${methods('PlanetTerrainPatch.gs',['FrameIn','LevelCount','LevelStart','Region','DecodeCell','OwnsCellIn','LevelStep','LevelCells','VertexLevel','CellIndex','ChartCenter','LevelCenter','InsideLevel','FoldGridPoint','CoversLevel','ContainsGlobeUv','TriangleUv','TriangleOwned','ParentWeight','StitchPointIn','VertexPointIn'])}}
`);
fs.writeFileSync(path.join(code,'PlanetGlobeTerrain.gs'),`using static Sandbox.Gpu.Glsl;
public sealed class PlanetGlobeTerrain : GpuComponent {
${source("PlanetGlobeTerrain.gs").match(/public const int Grid\s*=\s*\d+;/)[0]}
[State] public bool FixtureReady=true;
public Vector4 Sample(Vector3 direction)=>PlanetGeography.SampleCachedDirection(GameObject.Get<PlanetBody>(),direction);
${methods('PlanetGlobeTerrain.gs',['Coordinates','Direction','TriangleCorner','TriangleUv','TriangleVisibleIn','VertexPointIn'])}}
`);
fs.writeFileSync(path.join(code,'PlanetSpace.gs'),`using static Sandbox.Gpu.Glsl;
${struct('PlanetSpace.gs','PlanetFrame')}
public static class PlanetSpace {
public static PlanetBody ActiveBody()=>Scene.First<PlanetBody>();
${methods('PlanetSpace.gs',['CanonicalFromChartIn','ChartFromCanonicalIn','FrameVector','CanonicalVector','ObserverChart','CanonicalToWorldRigidIn','WorldToCanonicalRigidIn','CanonicalToWorldIn','WorldToCanonicalIn','BodyRelativeToWorldIn','WorldToBodyRelativeIn','ToWorldIn','ToLocalIn','ToWorldAt','ToLocalAt'])}}
public static class Isl {public const float Inch=.0254f; ${methods('Isl.gs',['FromSbox','ToSbox'])}}
`);
fs.writeFileSync(path.join(code,'Dependencies.gs'),`using static Sandbox.Gpu.Glsl;
public struct PlanetGeographyQuery {public bool RenderReady;}
public sealed class PlanetGeography : GpuComponent {
 [Property] public bool Ready{get;set;}=true;
 [Property] public bool NegativeBasin{get;set;}
 public PlanetGeographyQuery PrepareQuery(){var q=new PlanetGeographyQuery();q.RenderReady=Ready;return q;}
 public static Vector4 SampleCachedDirection(PlanetBody body,Vector3 direction){var owner=Scene.First<PlanetGeography>();var grid=PlanetGlobeTerrain.Coordinates(direction)*PlanetGlobeTerrain.Grid;float wave=sin(grid.y*3.14159265359f);return new Vector4(owner.NegativeBasin?-6f*wave*wave:body.Height*.2f,0f,0f,0f);}
}
public sealed class PlanetBody : GpuComponent {
 [Property] public bool Home{get;set;}
 [Property] public float Radius{get;set;} [Property] public float Height{get;set;} [Property] public int Kind{get;set;}
 [Property] public Vector3 Center{get;set;}
 public bool HasSurface=>Kind>=0&&Kind<=2;
 public bool HasOcean=>Kind==0;
 public float SafeRadius()=>max(Radius,.1f);
 public float SurfaceHeightLimit=>Height;
}
`);
fs.copyFileSync(path.join(here,'Code/PatchProbe.gs'),path.join(code,'PatchProbe.gs'));
let cases=[
  {name:'home-earth',home:true,radius:1300,height:120,kind:0,altitude:2,ready:true,within:true},
  {name:'titan-approach',radius:525.378,height:52.5378,kind:2,altitude:300,ready:true,within:true},
  {name:'tiny-moon',radius:1.3,height:.156,kind:1,altitude:.02,ready:true,within:true},
  {name:'cache-pending',home:true,radius:1300,height:120,kind:0,altitude:2,ready:false,within:false},
  {name:'orbital-earth',home:true,radius:1300,height:120,kind:0,altitude:2000,ready:true,within:false},
  {name:'gas-body',radius:1000,height:0,kind:3,altitude:2,ready:true,within:false}
];
cases.push(...[true,false].map(home=>({name:home?'home-negative-basin-seam':'aligned-negative-basin-seam',home,radius:1300,height:120,kind:1,altitude:2,ready:true,within:true,seam:true})));
if(process.argv.includes('--seam-only'))cases=cases.filter(c=>c.seam);
const scene=c=>({schema:1,entities:[{id:1,components:[{type:'PlanetBody',Radius:c.radius,Height:c.height,Kind:c.kind,Home:c.home??false},{type:'PlanetGlobeTerrain'}]},{id:2,components:[{type:'PlanetGeography',Ready:c.ready,NegativeBasin:c.seam??false}]},{id:3,components:[{type:'PatchProbe',CameraAltitude:c.altitude,ExpectedWithin:c.within}]}]});
fs.writeFileSync(path.join(fixture,'project.json'),JSON.stringify({sgpu:{scene:'scene.json',components:'Code'}}));
fs.writeFileSync(path.join(fixture,'scene.json'),JSON.stringify(scene(cases[0])));
fs.writeFileSync(path.join(out,'manifest.json'),JSON.stringify({sources:Object.fromEntries([...sources].map(([k,v])=>[k,crypto.createHash('sha256').update(v).digest('hex')])),cases,note:'Actual body-fixed clipmap/projection methods. Constant height or a negative transverse basin; independent ownership, canonical position, exact rendered parent edge and solar-origin invariants. Frame provider, cache and body inputs are explicit fixtures. No production scene or gameplay file is modified.'},null,2));
const compile=spawnSync(compiler,[code,'--out',path.join(out,'compiled'),'--project',fixture],{windowsHide:true,encoding:'utf8',timeout:120000});
fs.writeFileSync(path.join(out,'compile.log'),(compile.stdout||'')+(compile.stderr||''));assert.equal(compile.status,0,'See '+path.join(out,'compile.log'));
if(process.argv.includes('--prepare-only')){console.log(`CPU preparation passed: ${cases.length} terrain-patch cases. No GPU launched.\n${out}`);process.exit(0);}
const results=[];
for(const c of cases){
  const guard=spawnSync('powershell.exe',['-NoProfile','-Command','@(Get-Process sgpu-player -ErrorAction SilentlyContinue).Count'],{windowsHide:true,encoding:'utf8'});
  assert.equal(guard.status,0);assert.equal(Number(guard.stdout.trim()),0,'GPU lane occupied.');
  fs.writeFileSync(path.join(fixture,'scene.json'),JSON.stringify(scene(c)));
  const log=path.join(out,c.name+'.log'),dump=path.join(out,c.name+'.json');
  const run=await runPlayer(player,[fixture,'--headless','--validation','--tools',tools,'--cache',path.join(out,'cache'),'--width','320','--height','180','--frames','3','--dump-components',dump],{log,env:{...process.env,SGPU_GSC:compiler,VK_ADD_LAYER_PATH:path.join(tools,'vvl')},onProgress:console.log});
  const text=fs.readFileSync(log,'utf8');assert.equal(run.status,0,text.slice(-12000));assert(!/\[error\]|\berror:/i.test(text),text.slice(-12000));assert.match(text,/validation on/);
  const match=/SGPU_RESULT (\{.*\})/.exec(text);assert(match);const native=JSON.parse(match[1]);assert.equal(native.ok,true);assert.equal(native.validation_errors,0);
  const state=JSON.parse(fs.readFileSync(dump,'utf8')).find(x=>x.type==='PatchProbe');assert(state);
  const expected=c.ready&&c.kind<=2?4096:0;
  assert.equal(state.Samples,expected);if(expected)assert(state.ParentEdgeChecks>0);else assert.equal(state.ParentEdgeChecks,0);assert.equal(state.FrameErrors,0,c.name+JSON.stringify(state));
  assert.equal(state.CoverageErrors,0,c.name+JSON.stringify(state));assert.equal(state.PrimitiveErrors,0);assert.equal(state.ParentOverlapErrors,0);assert.equal(state.FrameLayoutErrors,0);assert.equal(state.Invalid,0);
  if(expected)assert(state.OwnedSamples>0,'Actual owned triangle path coverage');
  const errors=Object.fromEntries(['ParentEdge','Position','Canonical','Origin'].map(name=>[name,new Float32Array(new Uint32Array([state[name+'ErrorBits']]).buffer)[0]]));
  results.push({name:c.name,state,relativeErrors:errors});fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(results,null,2));
  assert.equal(errors.ParentEdge,0,'Boundary midpoint must exactly equal the rendered parent edge.');
  assert.equal(errors.Position,0,'Actual vertex must be its fixed sample or the bounded blend toward its exact parent triangle.');
  assert(errors.Canonical<.000004,c.name+' canonical roundtrip error '+errors.Canonical);
  assert.equal(errors.Origin,0,'Actual vertex must be bit-stable under solar-origin translation.');
  console.log('PASS '+c.name+' '+JSON.stringify(errors));
}
console.log(`PASS ${cases.length} actual-source terrain-patch scenarios.\n${out}`);
