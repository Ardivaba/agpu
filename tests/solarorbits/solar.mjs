// Production GPU orbit controller/body updates against an independent double-precision orbital oracle.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { bake, verifyBake, split, CELL } from '../../examples/island-gs/tools/bake-solar-orbits.mjs';
const here=path.dirname(fileURLToPath(import.meta.url)), repo=path.resolve(here,'../..');
const arg=name=>{const i=process.argv.indexOf(name);return i<0?undefined:process.argv[i+1];};
const source=path.resolve(arg('--source')??path.join(repo,'examples/island-gs/Code'));
const out=path.join(repo,'tests/out/solar-orbits');
const compiler=path.join(repo,'build/gsharp/gsc.exe'), tools=path.join(repo,'.toolchain');
const player=process.env.SGPU_TEST_PLAYER??path.join(repo,'tests/out/ground-final-build/sgpu-player.exe');
const catalog=JSON.parse(fs.readFileSync(path.join(repo,'examples/island-gs/tools/solar-system-data.json'),'utf8'));
const baked=bake(catalog), bakeChecks=verifyBake(baked), f=Math.fround;
const sourceFiles=['SolarSystem.gs','PlanetBody.gs'];
const identity=Object.fromEntries(sourceFiles.map(name=>[name,crypto.createHash('sha256').update(fs.readFileSync(path.join(source,name))).digest('hex')]));
const scenarios=[
  {name:'startup-earth',steps:24,scale:120,target:3},
  {name:'neptune-rebase',steps:48,scale:120,target:31,rebase:true},
  {name:'tiny-deimos-rebase',steps:48,scale:120,target:11,rebase:true},
  {name:'paused-rebase',steps:16,scale:0,target:31,rebase:true},
  {name:'phase-wrap',steps:24,scale:120,target:3,wrap:true},
  {name:'controller-pause-resume',steps:24,scale:120,target:3,pause:true},
  {name:'controller-stale-resume',steps:24,scale:120,target:3,stale:true}
];
function expected(scenario) {
  const count=baked.prepared.tracks.length, width=1024, height=Math.ceil(scenario.steps*count*3/width);
  const values=new Float32Array(width*height*4);
  let previous;
  for(let step=0;step<scenario.steps;step++) {
    const positions=baked.prepared.tracks.map(t=> {
      // Mirror only float32 clock input quantization; positions come from the independent analytic Kepler solver.
      const delta=f(f(f(1/60)*f(scenario.scale))*f(t.period>0?1/t.period:0));
      const advances=scenario.pause||scenario.stale ? Math.min(step,7)+Math.max(step-15,0) : step;
      const phase=((scenario.wrap ? 1-2/4294967296 : 0)+advances*delta)%1;
      return t.evaluate(phase).position;
    });
    const absolute=positions.map((p,index)=> {
      p=[...p];
      for(let parent=baked.prepared.tracks[index].parent;parent>=0;parent=baked.prepared.tracks[parent].parent)
        p=p.map((v,k)=>v+positions[parent][k]);
      return p;
    });
    absolute.forEach((p,index)=> {
      const value=split(p), texel=(step*count+index)*3;
      values.set([...value.sector,0],texel*4);
      values.set([...value.offset,0],(texel+1)*4);
      values.set([...p.map((v,k)=>step>0?v-previous[index][k]:0),0],(texel+2)*4);
    });
    previous=absolute;
  }
  const bytes=Buffer.alloc(8+values.byteLength);bytes.writeInt32LE(width);bytes.writeInt32LE(height,4);
  for(let i=0;i<values.length;i++)bytes.writeFloatLE(values[i],8+i*4);
  return bytes;
}
const dependencies=`using static Sandbox.Gpu.Glsl;
// Chart conversion is irrelevant to this scheduling/orbit test; production body center update remains unchanged.
public static class PlanetSpace {
 public static PlanetBody HomeBody() { foreach(var b in Scene.All<PlanetBody>()) if(b.Home) return b; return GameObject.None.Get<PlanetBody>(); }
 public static Vector3 ToWorldAt(Vector3 p,float r)=>p;
 public static Vector3 ToLocalAt(Vector3 p,float r)=>p;
 public static Vector3 DirectionToWorldAt(Vector3 p,Vector3 d,float r)=>d;
 public static Vector3 DirectionToLocalAt(Vector3 p,Vector3 d,float r)=>d;
 public static Vector3 NormalToWorldAt(Vector3 p,Vector3 d,float r)=>d;
 public static Vector3 NormalToLocalAt(Vector3 p,Vector3 d,float r)=>d;
}
[Order(-1100)] public sealed class IslandShip : GpuComponent {
 [Property] public int Target {get;set;}=3;
 [Property] public bool RepeatedRebase {get;set;}
 [State] public bool Ready=true; [State] public bool Piloting=true; [State] public Vector3 FlightPosition;
 protected override void OnFixedUpdate() {
  var solar=Scene.First<SolarSystem>();
  if(!solar.IsValid()||!solar.Ready)return;
  if(RepeatedRebase&&Time.Tick%8==7) {
   foreach(var body in Scene.All<PlanetBody>()) if(body.OrbitIndex<0){FlightPosition=body.Center;return;}
  }
  FlightPosition=solar.LocalCenter(Target)+new Vector3(RepeatedRebase?(Time.Tick%4-2)*2048f:0f,3f,0f);
 }
}
public sealed class IslandPlayer : GpuComponent { [State] public bool CanonicalReady; [State] public Vector3 CanonicalFeet; }
`;
const probe=`using static Sandbox.Gpu.Glsl;
[Order(-30)] public sealed class SolarProbe : GpuComponent {
 [Property] public DataTexture Expected {get;set;}="solar/expected.bin";
 [Property] public int ExpectedSteps {get;set;}
 [State] public int Steps; [State] public int BodyChecks; [State] public int Invalid;
 [State] public int RebaseCount; [State] public int StartupFailures; [State] public int LegacyChecks;
 [State] public float PositionError; [State] public float DeltaError; [State] public float BodyOrderError;
 [State] public float LegacyError; [State] public float LegacyLocalError; [State] public float LegacyLocalUlpError;
 [State] public float LegacyNearError; [State] public int LegacyNearChecks; [State] public float SunDirectionError;
 [State] public Vector3Int LegacySector; [State] public Vector3 LegacyOffset;
 Vector3 Read(int i)=>Expected.Load(i&1023,i>>10).xyz;
 float Ulp(float value)=>uintBitsToFloat(floatBitsToUint(abs(value))+1u)-abs(value);
 protected override void OnFixedUpdate() {
  if(Steps>=ExpectedSteps)return;
  var solar=Scene.First<SolarSystem>();
  if(!solar.IsValid()||!solar.Ready){Invalid++;return;}
  if(solar.RebaseDelta.Length>0f)RebaseCount++;
  if(Steps==0){
   var initial=new SolarPosition(); initial.Sector=solar.OriginSector; initial.Offset=solar.OriginOffset+new Vector3(123.125f,456.25f,789.375f);
   initial=SolarSystem.Normalize(initial); LegacySector=initial.Sector;LegacyOffset=initial.Offset;
  }
  foreach(var body in Scene.All<PlanetBody>()) {
   if(body.OrbitIndex<0){
    // Independent fixed anchor, never updated by float subtraction when the observer rebases.
    var stored=new SolarPosition();stored.Sector=body.SolarSector;stored.Offset=body.SolarOffset;
    var expected=new SolarPosition();expected.Sector=LegacySector;expected.Offset=LegacyOffset;
    LegacyError=max(LegacyError,SolarSystem.Difference(stored,expected).Length);
    var cells=LegacySector-solar.OriginSector;
    var local=new Vector3(cells.x,cells.y,cells.z)*1024f+(LegacyOffset-solar.OriginOffset);
    var localError=abs(body.Center-local);
    LegacyLocalError=max(LegacyLocalError,localError.Length);
    // The independent anchor can differ by one residual ULP at initialization. At a far midpoint
    // that selects adjacent representable local floats, so compare each axis against its own ULP.
    var units=localError/max(new Vector3(Ulp(local.x),Ulp(local.y),Ulp(local.z)),new Vector3(.0001f));
    LegacyLocalUlpError=max(LegacyLocalUlpError,max(units.x,max(units.y,units.z)));
    if(max(abs(local.x),max(abs(local.y),abs(local.z)))<2048f){LegacyNearError=max(LegacyNearError,localError.Length);LegacyNearChecks++;}
    LegacyChecks++;continue;
   }
   int row=(Steps*solar.TrackCount+body.OrbitIndex)*3;
   var sectors=Read(row);
   var reference=new SolarPosition();reference.Sector=new Vector3Int((int)sectors.x,(int)sectors.y,(int)sectors.z);reference.Offset=Read(row+1);
   var actual=new SolarPosition();actual.Sector=body.SolarSector;actual.Offset=body.SolarOffset;
   float error=SolarSystem.Difference(actual,reference).Length;
   if(isnan(error)||isinf(error))Invalid++;
   PositionError=max(PositionError,error);
   DeltaError=max(DeltaError,(body.CenterDelta-Read(row+2)).Length);
   BodyOrderError=max(BodyOrderError,(body.Center-solar.LocalCenter(body.OrbitIndex)).Length);
   if(Steps==0&&((body.Center-body.PreviousCenter).Length>0.00001f||body.CenterDelta.Length>0.00001f))StartupFailures++;
   if(body.Kind!=4)SunDirectionError=max(SunDirectionError,(body.SunDirection-normalize(solar.SunCenter-body.Center)).Length);
   BodyChecks++;
  }
  Steps++;
 }
}
`;
fs.mkdirSync(out,{recursive:true});
for(const scenario of scenarios) {
  const fixture=path.join(out,scenario.name),code=path.join(fixture,'Code'),assets=path.join(fixture,'solar');
  fs.mkdirSync(code,{recursive:true});fs.mkdirSync(assets,{recursive:true});
  for(const name of sourceFiles) {
    let text=fs.readFileSync(path.join(source,name),'utf8');
    if((scenario.pause||scenario.stale)&&name==='SolarSystem.gs') {
      text=text.replace('[State] public int ShiftTick', '[State] public int FixtureCalls;\n\t[State] public int ShiftTick');
      const anchor='protected override void OnFixedUpdate()\n\t{';
      assert(text.includes(anchor));
      const control=scenario.pause ? 'Running = FixtureCalls < 9 || FixtureCalls >= 17;'
        : 'if ( FixtureCalls >= 9 && FixtureCalls < 17 ) return;';
      text=text.replace(anchor,anchor+'\n\t\tFixtureCalls++; '+control);
    }
    if(scenario.wrap&&name==='SolarSystem.gs') {
      const anchor='if ( !InitialFrame ) AdvancePhase( index, header.z, Time.Delta );';
      assert(text.includes(anchor));
      text=text.replace(anchor,'if ( InitialFrame ) { PhaseHigh[index] = 0xFFFFFFFEu; PhaseLow[index] = 0u; }\n\t\t\t'+anchor);
    }
    fs.writeFileSync(path.join(code,name),text);
  }
  fs.writeFileSync(path.join(code,'Dependencies.gs'),dependencies);
  fs.writeFileSync(path.join(code,'SolarProbe.gs'),probe);
  fs.writeFileSync(path.join(assets,'orbits.bin'),baked.bytes);
  fs.writeFileSync(path.join(assets,'expected.bin'),expected(scenario));
  fs.writeFileSync(path.join(fixture,'project.json'),JSON.stringify({sgpu:{tickRate:60,scene:'scene.json',components:'Code'}}));
  fs.writeFileSync(path.join(fixture,'scene.json'),JSON.stringify({schema:1,entities:[
    {id:1,components:[{type:'SolarSystem',TimeScale:scenario.scale}]},
    {id:2,components:[{type:'IslandShip',Target:scenario.target,RepeatedRebase:!!scenario.rebase}]},
    {id:3,components:[{type:'SolarProbe',ExpectedSteps:scenario.steps}]},
    ...baked.manifest.bodies.map(b=>({id:100+b.orbitIndex,components:[{type:'PlanetBody',OrbitIndex:b.orbitIndex,Center:b.initialCenter,Radius:b.radius,Home:b.id===399,Kind:b.id===10?4:1}]})),
    {id:999,components:[{type:'PlanetBody',OrbitIndex:-1,Center:[123.125,456.25,789.375],Radius:10}]}
  ]}));
  const compile=spawnSync(compiler,[code,'--out',path.join(fixture,'compiled'),'--project',fixture],{windowsHide:true,encoding:'utf8',timeout:120000});
  fs.writeFileSync(path.join(fixture,'compile.log'),(compile.stdout??'')+(compile.stderr??''));
  assert.equal(compile.status,0,`See ${scenario.name}/compile.log`);
}
fs.writeFileSync(path.join(out,'manifest.json'),JSON.stringify({identity,bakeChecks,scenarios},null,2));
if(process.argv.includes('--prepare-only')) {console.log('Prepared and CPU-compiled '+scenarios.length+' solar GPU fixtures. '+JSON.stringify(bakeChecks));process.exit(0);}
const guard=spawnSync('powershell.exe',['-NoProfile','-Command','@(Get-Process sgpu-player -ErrorAction SilentlyContinue).Count'],{windowsHide:true,encoding:'utf8'});
assert.equal(guard.status,0);assert.equal(Number(guard.stdout.trim()),0,'GPU lane occupied; preserve the running player.');
const reports=[];
for(const scenario of scenarios) {
  const fixture=path.join(out,scenario.name),statePath=path.join(fixture,'state.json');
  const run=spawnSync(player,[fixture,'--headless','--validation','--tools',tools,'--width','32','--height','18','--frames',String(scenario.steps),'--dt','.0166666667','--dump-components',statePath],
    {windowsHide:true,encoding:'utf8',timeout:180000,env:{...process.env,SGPU_GSC:compiler,VK_ADD_LAYER_PATH:path.join(tools,'vvl')}});
  const log=(run.stdout??'')+(run.stderr??'');fs.writeFileSync(path.join(fixture,'run.log'),log);
  assert.equal(run.status,0,run.error?.message??log);assert.doesNotMatch(log,/\[error\]|\berror:/i);
  const result=/SGPU_RESULT (\{.*\})/.exec(log);assert(result,log);assert.equal(JSON.parse(result[1]).validation_errors,0);
  const state=JSON.parse(fs.readFileSync(statePath,'utf8')).find(c=>c.type==='SolarProbe');assert(state);
  reports.push({scenario:scenario.name,...state});
  fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(reports,null,2));
  assert.equal(state.Steps,scenario.steps);assert.equal(state.BodyChecks,scenario.steps*32);assert.equal(state.LegacyChecks,scenario.steps);
  assert.equal(state.Invalid,0);assert.equal(state.StartupFailures,0);assert.equal(state.BodyOrderError,0);
  assert(state.LegacyError<.0001);assert(state.LegacyLocalUlpError<=1.00001);assert(state.LegacyNearError<.0001);
  if(scenario.rebase)assert(state.LegacyNearChecks>=Math.floor(scenario.steps/8),'Static near-origin round-trip coverage missing');
  assert(state.PositionError<.015,scenario.name+' orbital position error '+state.PositionError);
  assert(state.DeltaError<.02,scenario.name+' physical delta error '+state.DeltaError);
  assert(state.SunDirectionError<.000002);
  if(scenario.rebase)assert(state.RebaseCount>scenario.steps/2,'Repeated rebase coverage missing');
  console.log('PASS '+scenario.name+': '+JSON.stringify(state));
}
assert.deepEqual(Object.fromEntries(sourceFiles.map(name=>[name,crypto.createHash('sha256').update(fs.readFileSync(path.join(source,name))).digest('hex')])),identity,'Source changed during tests');
