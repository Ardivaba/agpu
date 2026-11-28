// CPU preparation extracts actual production functions; GPU execution belongs to the exclusive test lane.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)), repo = path.resolve(here, '../..');
const production = path.join(repo, 'examples/island-gs/Code');
const out = path.join(repo, 'tests/out/rock-terrain');
const compiler = process.env.SGPU_GSC || path.join(repo, 'build/gsharp/gsc.exe');
const player = process.env.SGPU_TEST_PLAYER || path.join(repo, 'build/sgpu-player.exe');
const tools = path.join(repo, '.toolchain');
const sources = new Map();
function source(name) { if (!sources.has(name)) sources.set(name, fs.readFileSync(path.join(production, name), 'utf8')); return sources.get(name); }
function method(text, name) {
  const match = new RegExp('^[\\t ]*((?:public |private |protected )?(?:static |override )?(?!return\\b)[A-Za-z0-9_<>]+ ' + name + '\\([^\\r\\n]*)','m').exec(text);
  assert(match, name); const start = match.index+match[0].indexOf(match[1]);
  if (match[1].includes('=>')) return match[1].slice(0, match[1].indexOf(';') + 1).replace(/^(?:private )?static /, 'public static ');
  const open = text.indexOf('{', start); let depth = 1, end = open + 1;
  for (; depth && end < text.length; end++) { if (text[end] === '{') depth++; else if (text[end] === '}') depth--; }
  assert.equal(depth, 0, name); return text.slice(start, end).replace(/^(?:private )?static /, 'public static ');
}
function methods(name, names) { return names.map(n => method(source(name), n)).join('\n'); }
function struct(name, type) { const text = source(name), start = text.indexOf('public struct ' + type), end = text.indexOf('\n}', start); assert(start >= 0 && end > start); return text.slice(start, end + 2); }
const hash = text => crypto.createHash('sha256').update(text).digest('hex');
// These unmodified Earth/geometric functions are explicitly frozen by this milestone.
const baseline = spawnSync('git', ['show', '7d66f92ac:examples/island-gs/Code/PlanetGeography.gs'], { cwd: repo, encoding: 'utf8', windowsHide: true });
assert.equal(baseline.status, 0);
for (const name of ['Noise', 'Field', 'FieldSeed', 'ProtectHome'])
  assert.equal(method(source('PlanetGeography.gs'), name), method(baseline.stdout, name), 'Unexpected geometry/Earth change: ' + name);
const scene = JSON.parse(fs.readFileSync(path.join(production,'../scene.json'),'utf8'));
const globeMesh = scene.meshes.find(mesh => mesh.name === 'planet-surface-globe');
assert(globeMesh, 'Production globe mesh is required for the cache preview.');
const precisionCenters = Object.fromEntries(['Europa','Titan','Neptune'].map(name => [name + 'Center',scene.entities.find(e=>e.name===name).components.find(c=>c.type==='PlanetBody').Center]));
const cases = ['Moon','Mars','Phobos','Europa','Titan','Venus'].map(name=>{
  const body=scene.entities.find(e=>e.name===name)?.components.find(c=>c.type==='PlanetBody');assert(body,name);
  return{name:name.toLowerCase(),radius:body.Radius,relief:body.Relief,seed:body.Seed,kind:body.Kind,style:body.MaterialStyle,tint:body.Tint};
});
cases.push({name:'continental-threshold',radius:1300,relief:.02,seed:0,kind:0,style:0,tint:[1,1,1],invalidation:true});
cases.push({...cases[0],name:'rocky-threshold',invalidation:true});
cases.push({...cases.find(test=>test.name==='titan'),name:'titan-detail',detail:true});
cases.push({...cases.find(test=>test.name==='europa'),name:'europa-detail',detail:true});
const selectedCase = process.argv.indexOf('--case');
const selected = selectedCase < 0 ? cases : cases.filter(test => test.name === process.argv[selectedCase + 1]);
assert(selected.length > 0, 'Unknown --case; choose ' + cases.map(test => test.name).join(', '));
const results = [];
for (const test of selected) {
  const root = path.join(out, test.name), project = path.join(root, 'project'), code = path.join(project, 'Code');
  fs.mkdirSync(code, { recursive: true });
  fs.writeFileSync(path.join(code, 'PlanetRockSurface.gs'), source('PlanetRockSurface.gs'));
  fs.writeFileSync(path.join(code, 'PlanetGeology.gs'), source('PlanetGeology.gs'));
  const probeType = test.invalidation ? 'CacheInvalidationProbe' : test.detail ? 'DetailCacheProbe' : 'RockProbe';
  // A reused output directory must not retain a probe from a different fixture mode.
  for (const probe of ['RockProbe','CacheInvalidationProbe','DetailCacheProbe']) {
    const target = path.join(code, probe + '.gs');
    if (probe === probeType) fs.copyFileSync(path.join(here, 'Code', probe + '.gs'), target);
    else if (fs.existsSync(target)) fs.unlinkSync(target);
  }
  const geography = methods('PlanetGeography.gs', ['MaxSlope','Corner','Noise','NoiseGradient','DirectionAt','Field','FieldSeed','RockField','BodyField','AuthoredField','AuthoredDirection','MapCell','VirtualMap','RockCell','VirtualBodyMap','ProtectHome','CachedHome','SampleDirectionIn','SampleChartIn','HeightAtIn','SampleCachedChartIn','HeightCachedAtIn','SampleCachedRelative','SampleCachedDirection','NormalCachedDirection','NormalCachedIn','CachedDirectionIn','PrepareBodyQuery','SampleBody','SampleOn','OnFixedUpdate']);
  const geographySource = source('PlanetGeography.gs');
  const geographyHeader = geographySource.slice(0, geographySource.indexOf('\tpublic static float BaseRadius()'));
  const geographyUpdate = method(geographySource,'OnUpdate').replace('{','{ if(ExerciseThreshold){SeaThreshold=TestFrames>=1&&TestFrames<=2?DefaultSeaThreshold+.045f:DefaultSeaThreshold;TestFrames++;}');
  fs.writeFileSync(path.join(code, 'PlanetGeography.gs'), `${geographyHeader}
 [Property] public bool ExerciseThreshold {get;set;}
 [Local] int TestFrames;
 public static float BaseRadius()=>Scene.First<PlanetBody>().SafeRadius();
 ${geographyUpdate}
 [Kernel(Threads=Width*Rows,Local=128,Stage=KernelStage.Frame,Count=nameof(BakeCount))]
 ${method(geographySource,'Bake')}
 [Kernel(Threads=Width*Rows,Local=128,Stage=KernelStage.Frame,Count=nameof(BakeCount))]
 ${method(geographySource,'BoundSlopes')}
 ${geography}
}
`);
  fs.writeFileSync(path.join(code, 'PlanetSpace.gs'), `using static Sandbox.Gpu.Glsl;
${struct('PlanetSpace.gs','PlanetFrame')}
public static class PlanetSpace {
 public static PlanetBody ActiveBody()=>Scene.First<PlanetBody>();
 public static PlanetFrame Frame(){var f=new PlanetFrame();f.ObserverBodyId=-1;f.TangentRight=new Vector3(1f,0f,0f);f.TangentUp=new Vector3(0f,1f,0f);f.TangentForward=new Vector3(0f,0f,1f);return f;}
 ${methods('PlanetSpace.gs', ['CanonicalFromChartIn','ChartFromCanonicalIn','FrameVector','CanonicalVector','ObserverChart','CanonicalToWorldRigidIn','WorldToCanonicalRigidIn','CanonicalToWorldIn','WorldToCanonicalIn','BodyRelativeToWorldIn','WorldToBodyRelativeIn','ToWorldIn','ToLocalIn','ToWorldAt','ToLocalAt'])}}
`);
  fs.writeFileSync(path.join(code, 'PlanetTerrain.gs'), `using static Sandbox.Gpu.Glsl;
public static class PlanetTerrain {${methods('PlanetTerrain.gs', ['SurfaceDistanceAt'])}}
public sealed class PlanetTerrainPatch : GpuComponent {
 [State] public bool FixtureInert=true;
 public bool OwnsCoarseCell(int bodyId,Vector2 cellCentre)=>false;}
`);
  const globe = source('PlanetGlobeTerrain.gs');
  // Preserve the complete production cache state, update, bake, bounds and vertex path.
  // Only isolated preview lighting is substituted, excluding the full game's material/atmosphere graph.
  const preview = 'Color GroundPixel(in Surface surface){if(!Ready||!DrawEnabled)Render.Discard();var body=GameObject.Get<PlanetBody>();var up=sgFromSbox(surface.Position).Normal;var normal=Normal(up,body.Radius);var data=Sample(up);var albedo=body.Tint*(.65f+data.y*.6f);var color=albedo*(.025f+1.6f*max(dot(normal,new Vector3(-.8f,.5f,.45f).Normal),0f));return new Color(color.x,color.y,color.z,1f);}';
  fs.writeFileSync(path.join(code,'PlanetGlobeTerrain.gs'), globe.replace(method(globe,'GroundPixel'),preview));
  fs.writeFileSync(path.join(code, 'Dependencies.gs'), `using static Sandbox.Gpu.Glsl;
public static class Isl {public static float Height(Vector2 p)=>0f;public static Vector3 ToSbox(Vector3 p)=>sgToSbox(p);public static Vector3 FromSbox(Vector3 p)=>sgFromSbox(p);}
public sealed class Terrain:GpuComponent{[Local]public int Ticks;public Vector4 At(Vector2 p)=>Vector4.Zero;}
public sealed class PlanetBody : GpuComponent {
 [Property] public float Radius{get;set;} [Property] public float Relief{get;set;} [Property] public int Seed{get;set;}
 [Property] public int MaterialStyle{get;set;} [Property] public Vector3 Tint{get;set;}
 [Property]public int Kind{get;set;}=1;[Property]public bool Home{get;set;}[Property]public Vector3 Center{get;set;}[Property]public bool Active{get;set;}=true;
 public bool HasSurface=>Kind>=0&&Kind<=2;public bool HasOcean=>Kind==0;public int BodyId=>(int)GameObject.Id;
 public float SafeRadius()=>max(Radius,.1f);public float SurfaceHeightLimit=>Kind==0?120f:min(120f,Radius*max(Relief,.1f));
 public Vector3 ToChart(Vector3 canonical)=>PlanetSpace.ToLocalAt(canonical-Center-new Vector3(0f,SafeRadius(),0f),SafeRadius());
}
`);
  fs.writeFileSync(path.join(project,'project.json'),JSON.stringify({sgpu:{scene:'scene.json',components:'Code'}}));
  fs.writeFileSync(path.join(project,'scene.json'),JSON.stringify({schema:1,camera:{position:[0,0,test.radius*3],target:[0,0,0]},materials:[{name:'rock',color:[1,1,1,1]}],meshes:[{...globeMesh,name:'globe',size:[test.radius*3,test.radius*3,test.radius*3]}],entities:[
    {id:1,mesh:'globe',material:'rock',castShadows:false,components:[{type:'PlanetBody',Radius:test.radius,Relief:test.relief,Seed:test.seed,Kind:test.kind,MaterialStyle:test.style,Tint:test.tint},{type:'PlanetGlobeTerrain'}]},
    // The production globe queries Scene.First<PlanetTerrainPatch>(); keep an explicit inert
    // instance so the isolated native component schema includes that lookup's count accessor.
    {id:2,components:[{type:'PlanetGeography',ExerciseThreshold:!!test.invalidation},{type:'PlanetTerrainPatch'}]},{id:3,components:[{type:probeType,...(test.invalidation||test.detail?{}:precisionCenters)}]}
  ]}));
  const compile = spawnSync(compiler,[code,'--out',path.join(root,'compiled'),'--project',project],{windowsHide:true,encoding:'utf8',timeout:120000});
  fs.writeFileSync(path.join(root,'compile.log'),(compile.stdout||'')+(compile.stderr||''));
  assert.equal(compile.status,0,'See '+path.join(root,'compile.log'));
  if(process.argv.includes('--prepare-only'))continue;
  const guard=spawnSync('powershell.exe',['-NoProfile','-Command','@(Get-Process sgpu-player -ErrorAction SilentlyContinue).Count'],{windowsHide:true,encoding:'utf8'});
  assert.equal(guard.status,0);assert.equal(Number(guard.stdout.trim()),0,'GPU lane occupied.');
  const statePath=path.join(root,'state.json');
  const run=spawnSync(player,[project,'--headless','--validation','--tools',tools,'--width','640','--height','360','--frames',test.invalidation?'5':test.detail?'17':'2','--dt','.0166666667','--dump-components',statePath,'--screenshot',path.join(root,'preview.png')],{windowsHide:true,encoding:'utf8',timeout:300000,env:{...process.env,SGPU_GSC:compiler,VK_ADD_LAYER_PATH:path.join(tools,'vvl')}});
  const log=(run.stdout||'')+(run.stderr||'');fs.writeFileSync(path.join(root,'run.log'),log);
  assert.equal(run.status,0,run.error?.message||log);assert(!/\[error\]|\berror:/i.test(log),log);
  const native=/SGPU_RESULT (\{.*\})/.exec(log);assert(native);assert.equal(JSON.parse(native[1]).validation_errors,0);
  const state=JSON.parse(fs.readFileSync(statePath,'utf8')).find(x=>x.type===probeType);assert(state);
  const f=bits=>new Float32Array(new Uint32Array([bits]).buffer)[0];
  const errors=Object.fromEntries(Object.keys(state).filter(k=>k.endsWith('ErrorBits')).map(k=>[k,f(state[k])]));
  const approximation=test.invalidation||test.detail?undefined:{maxTriangleErrorMeters:f(state.TriangleErrorBits)*test.radius,maxTriangleErrorRadiusFraction:f(state.TriangleErrorBits),maxDerivedBoundMeters:f(state.TriangleBoundBits)*test.radius,maxErrorToBoundRatio:f(state.TriangleRatioBits)};
  const sourceHashes={...Object.fromEntries([...sources].map(([name,text])=>[name,hash(text)])),['fixture/'+probeType+'.gs']:hash(fs.readFileSync(path.join(code,probeType+'.gs'),'utf8'))};
  const result={...test,testedAtUtc:new Date().toISOString(),sourceHashes,state,errors,approximation};fs.writeFileSync(path.join(root,'result.json'),JSON.stringify(result,null,2));results.push(result);
  if(test.invalidation){
    assert.equal(state.FramesChecked,5);assert.equal(state.Samples,320);assert.equal(state.Invalid,0);assert.equal(state.BakeErrors,0);
    assert(errors.OracleErrorBits<.00002,'Rebaked values disagree with current authored field');
    assert.equal(state.RestoredErrorBits,0,'Restoring the threshold did not restore exact cached heights');
    if(test.kind===0)assert(f(state.ChangedHeightBits)>.1,'Continental threshold change did not alter cached terrain');
    else assert.equal(state.ChangedHeightBits,0,'Unrelated threshold change altered rocky terrain');
    console.log('PASS '+test.name+': '+JSON.stringify(errors));continue;
  }
  if(test.detail){
    assert.equal(state.Samples,3072);assert.equal(state.Invalid,0);assert.equal(state.StageErrors,0);assert.equal(state.BakeErrors,0);
    assert(errors.TexelErrorBits<.00002,'Active map texels differ from current authored field');
    assert.equal(state.SharedHeightBoundErrors,0,'Physical/render shared-cache difference exceeds the local filter precision');
    assert(errors.BlendErrorBits<.00001,'Active cache blend differs from explicit coarse/fine interpolation');
    assert(f(state.FineDifferenceBits)>.00001,'Active detail map adds no measurable geometry resolution');
    console.log('PASS '+test.name+': '+JSON.stringify(errors));continue;
  }
  assert.equal(state.Samples,4096);assert.equal(state.Invalid,0);assert.equal(state.OwnershipErrors,0);
  assert(state.SteepSamples>100,'Geology remains almost flat');assert(f(state.StyleDifferenceBits)>.05,'Styles do not change geometry');
  assert(f(state.PositiveHeightBits)>test.radius*.01,'No significant positive relief');
  assert(errors.NormalErrorBits<.015,'Cached normal differs from independent surface tangents');
  assert.equal(state.FilterBoundErrors,0,'Baked cache interpolation exceeds the local filter-precision bound');
  assert(errors.RenderParityErrorBits<.00001,'Collision and rendered height queries differ');
  assert.equal(state.SurfaceBoundErrors,0,'Raster vertex/re-query difference exceeds filter and coordinate precision');
  assert(state.TriangleSamples>3000,'Too few actual globe triangles passed the production projection visibility rule');
  assert.equal(state.TriangleBoundErrors,0,'Raster approximation exceeds the cached-slope/projection bound');
  assert.equal(state.OriginErrorBits,0,'Changing the distant origin altered local render coordinates');
  assert(errors.ProjectionOracleErrorBits<.000004,'Relative projection disagrees with independent sphere/plane oracle');
  assert(errors.RelativeRoundtripErrorBits<.000002,'Relative projection roundtrip loses local coordinates');
  assert(errors.MotionErrorBits<.0015,'Sub-decimetre motion was quantized');
  assert.equal(state.PrecisionHeightBoundErrors,0,'Distant-body render query exceeds position/filter precision');
  console.log('PASS '+test.name+': '+JSON.stringify({errors,approximation}));
}
fs.writeFileSync(path.join(out,'manifest.json'),JSON.stringify({sources:Object.fromEntries([...sources].map(([name,text])=>[name,hash(text)])),cases:selected,results},null,2));
console.log(process.argv.includes('--prepare-only')?'Prepared '+selected.length+' actual-source geology/cache fixtures; no GPU launched.':'PASS all selected actual-source geology/cache checks.');
