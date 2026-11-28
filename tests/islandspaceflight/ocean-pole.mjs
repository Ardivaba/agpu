// Actual Ocean wave kernels, displacement and inverse queries; material draws are omitted from this focused fixture.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { hashFiles } from './summarize-timing.mjs';
const here=path.dirname(fileURLToPath(import.meta.url)),repo=path.resolve(here,'../..');
const source=path.join(repo,'examples/island-gs/Code'),out=path.join(here,'out/ocean-pole'),fixture=path.join(out,'fixture'),code=path.join(fixture,'Code');
const player=process.env.SGPU_TEST_PLAYER||path.join(repo,'tests/out/multiplanet-final-build/sgpu-player.exe');
const compiler=path.join(repo,'build/gsharp/gsc.exe'),tools=path.join(repo,'.toolchain');
fs.mkdirSync(code,{recursive:true});
for(const name of ['PlanetBody.gs','PlanetSpace.gs','IslandPlanet.gs','Isl.gs'])fs.copyFileSync(path.join(source,name),path.join(code,name));
const ocean=fs.readFileSync(path.join(source,'Ocean.gs'),'utf8');
function method(signature,text=ocean){const first=text.indexOf(signature);assert.ok(first>=0,signature);const open=text.indexOf('{',first);let depth=1,i=open+1;for(;depth&&i<text.length;i++){if(text[i]==='{')depth++;if(text[i]==='}')depth--;}assert.equal(depth,0);return text.slice(first,i);}
// This fixture has a static body and no orbital tracks. Retain its geometry APIs,
// but do not import the independent solar-system simulation into a wave comparison.
const bodyFile=path.join(code,'PlanetBody.gs');let bodySource=fs.readFileSync(bodyFile,'utf8');
bodySource=bodySource.replace(method('protected override void OnFixedUpdate()',bodySource),'protected override void OnFixedUpdate() {}');
fs.writeFileSync(bodyFile,bodySource);
const prefixEnd=ocean.indexOf('\t/// <summary>The sea surface along a ray'),gridStart=ocean.indexOf('\tconst float Reach = '),gridEnd=ocean.indexOf('\tVector3 FarColor(');
assert.ok(prefixEnd>0&&gridEnd>gridStart);
const reference=spawnSync('git',['show','263da8246:examples/island-gs/Code/Ocean.gs'],{cwd:repo,encoding:'utf8',windowsHide:true});assert.equal(reference.status,0);
const baseline=method('\tVector3 Displaced(',reference.stdout).replace('Vector3 Displaced(','Vector3 BaselineDisplaced(');
const subset=ocean.slice(0,prefixEnd)+ocean.slice(gridStart,gridEnd)+method('\tVector3 Displaced(')+'\n'+baseline+'\n}\n';
fs.writeFileSync(path.join(code,'Ocean.gs'),subset.replace('public sealed class Ocean','public sealed partial class Ocean'));
fs.copyFileSync(path.join(here,'Code/OceanPoleProbe.gs'),path.join(code,'Probe.gs'));
const sand=fs.readFileSync(path.join(source,'Sand.gs'),'utf8').match(/public static float Runup[^;]+;/)[0];
fs.writeFileSync(path.join(code,'Dependencies.gs'),`using static Sandbox.Gpu.Glsl;
public sealed class IslandShip : GpuComponent { [State] public bool Ready; [State] public bool Piloting; [State] public Vector3 FlightPosition; }
public sealed class SolarSystem : GpuComponent { [State] public bool Ready; [State] public bool HasSun; [State] public Vector3 ObserverSunDirection; [State] public Vector3 SunCenter; }
public static class SolarWorld {
 public static Vector3 Rebase()=>Vector3.Zero;
 public static Vector3 ShipObserver(IslandShip ship)=>ship.FlightPosition;
 public static Vector3 PlayerObserver(IslandPlayer player)=>player.CanonicalFeet;
 public static float AltitudeScale(PlanetBody body)=>1f;
}
[Order(-90)] public sealed class IslandPlayer : GpuComponent {
 [State] public bool CanonicalReady; [State] public Vector3 CanonicalFeet;
 protected override void OnFixedUpdate(){var body=PlanetSpace.HomeBody();var setup=Scene.First<OceanSetup>();CanonicalReady=true;CanonicalFeet=setup.Pole?body.Center-new Vector3(0f,body.SafeRadius()+10f,0f):body.ToCanonical(new Vector3(70f,10f,60f));}
}
public sealed class Terrain : GpuComponent { [Property] public float Floor {get;set;}=-20f; public float HeightAt(Vector2 p)=>Floor; }
public struct PlanetGeographyQuery { public float Floor; }
public sealed class PlanetGeography : GpuComponent {
 [State] public int FixtureMetadata;
 public PlanetGeographyQuery PrepareQuery(){var q=new PlanetGeographyQuery();q.Floor=Scene.First<Terrain>().Floor;return q;}
 public static float HeightAtIn(PlanetGeographyQuery q,Vector2 p)=>q.Floor;
 public static Vector3 Direction(Vector2 p)=>DirectionAt(p,PlanetSpace.BaseRadius());
 public static Vector3 DirectionAt(Vector2 p,float r){float s=p.Length,a=s/r,k=s>.0001f?sin(a)/s:1f/r;return new Vector3(p.x*k,cos(a),p.y*k);}
 public static float Height(Vector2 p)=>Scene.First<Terrain>().Floor;
 public static float HeightOn(PlanetBody body,Vector3 canonical)=>Scene.First<Terrain>().Floor;
}
public static class PlanetRenderBridge { public static void SetFrame(float a,float b,Vector3 c,Vector3 d,Vector3 e,Vector3 f) {} }
public static class CaveShelter {public static float VoidDistance(Vector3 p)=>1e6f;}
public struct Env {public float WindStrength;public float Now;}
public static class Weather {public static Env Read(){Env e=new Env();e.WindStrength=Scene.First<OceanSetup>().Wind;e.Now=Time.Now;return e;}}
public static class Sand {${sand}}
`);
fs.writeFileSync(path.join(fixture,'project.json'),JSON.stringify({sgpu:{scene:'scene.json',components:'Code'}}));
const scene={schema:1,entities:[{id:1,components:[{type:'OceanSetup'}]},{id:2,components:[{type:'IslandPlanet'}]},
 {id:3,components:[{type:'PlanetBody',Home:true,Radius:1300,Center:[0,-1300,0]}]},
 {id:4,components:[{type:'IslandPlayer'}]},{id:5,components:[{type:'Ocean'}]},{id:6,components:[{type:'Terrain'}]},{id:7,components:[{type:'OceanCamera'}]}]};
fs.writeFileSync(path.join(fixture,'scene.json'),JSON.stringify(scene));
const compile=spawnSync(compiler,[code,'--out',path.join(out,'compiled'),'--project',fixture],{encoding:'utf8',windowsHide:true,timeout:120000});
fs.writeFileSync(path.join(out,'compile.log'),(compile.stdout||'')+(compile.stderr||''));assert.equal(compile.status,0,'See ocean-pole/compile.log');
if(process.argv.includes('--prepare-only')){console.log('Ocean pole fixture compiled; no GPU launched.');process.exit(0);}
const files=[player,path.join(path.dirname(player),'sgpu.dll'),path.join(source,'Ocean.gs'),...fs.readdirSync(code).map(n=>path.join(code,n))];
const identity=hashFiles(files);fs.writeFileSync(path.join(out,'manifest.json'),JSON.stringify({identity},null,2));
const float=bits=>{const b=Buffer.alloc(4);b.writeUInt32LE(bits>>>0);return b.readFloatLE();};
const cases=[['home-flat',false,0,-20,7],['home-blending',false,.5,-20,7],['home-curved',false,1,-20,7],['pole-flat',true,0,-20,7],['pole-blending',true,.5,-20,7],['pole-curved',true,1,-20,7],['pole-shallow',true,0,-1,7],['pole-storm',true,0,-20,15]];
const results=[];
for(const [name,pole,curved,floor,wind] of cases){
 const guard=spawnSync('powershell.exe',['-NoProfile','-Command',"@(Get-Process sgpu-player -ErrorAction SilentlyContinue).Count"],{windowsHide:true,encoding:'utf8'});assert.equal(guard.status,0);assert.equal(Number(guard.stdout.trim()),0,'GPU/player active');
 const variant=structuredClone(scene);Object.assign(variant.entities[0].components[0],{Pole:pole,Wind:wind});variant.entities[5].components[0].Floor=floor;
 if(curved===1)Object.assign(variant.entities[1].components[0],{FlatAltitude:-2000,GlobeAltitude:-1000});
 else if(curved===.5)Object.assign(variant.entities[1].components[0],{FlatAltitude:-10,GlobeAltitude:30});
 fs.writeFileSync(path.join(fixture,'scene.json'),JSON.stringify(variant));const dest=path.join(out,name),fd=fs.openSync(dest+'.log','w');
 let run;try{run=spawnSync(player,[fixture,'--headless','--validation','--tools',tools,'--cache',path.join(out,'cache'),'--width','96','--height','64','--frames','12','--dt','.0166666667','--dump-components',dest+'.json'],{windowsHide:true,stdio:['ignore',fd,fd],timeout:180000,env:{...process.env,SGPU_GSC:compiler,VK_ADD_LAYER_PATH:path.join(tools,'vvl')}});}finally{fs.closeSync(fd);}
 const log=fs.readFileSync(dest+'.log','utf8'),m=/SGPU_RESULT (\{.*\})/.exec(log),diagnostic=log.slice(-12000);
 assert.equal(run.error,undefined,run.error?.message||diagnostic);
 assert.equal(run.status,0,diagnostic);
 assert.ok(m&&!/\[error\]|\berror:/i.test(log),'Ocean fixture failed before state verification:\n'+diagnostic);
 assert.equal(JSON.parse(m[1]).validation_errors,0);assert.deepEqual(hashFiles(files),identity);
 assert.ok(fs.existsSync(dest+'.json'),'Ocean state dump is missing:\n'+diagnostic);
 const state=JSON.parse(fs.readFileSync(dest+'.json','utf8')).find(s=>s.type==='Ocean');
 assert.ok(state,'Ocean component was not loaded:\n'+diagnostic);
 const result={name,samples:state.ProbeSamples,invalid:state.ProbeInvalid,radius:state.ProbeRadius,inverse:float(state.InverseErrorBits),fast:float(state.FastErrorBits),jump:float(state.PoleJumpBits),homeHeight:float(state.HomeHeightBits),homeMesh:float(state.HomeMeshBits),homeSamples:state.HomeSamples,projectionPosition:float(state.ProjectionPositionBits),projectionNormal:float(state.ProjectionNormalBits)};
 results.push(result);fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(results,null,2));console.log(result);
 assert.equal(result.invalid,0);assert.ok(result.samples>=2560);
 assert.ok(Math.abs(result.radius-(curved===0?0:1300/curved))<.1,'Fixture did not exercise the requested projection blend');
 if(pole){assert.ok(result.jump<.005,'Pole discontinuity');assert.ok(result.inverse<.04,'Inverse mismatch');}
 else{assert.equal(result.homeSamples,result.samples);assert.equal(result.homeHeight,0);assert.ok(result.homeMesh<.0005,'Home displacement changed by more than 0.5 mm');}
 // Cancelling paired projection transforms changes float rounding, not the wave field.
 // Keep the physical height test exact; separately bound position and finite-difference normal differences.
 assert.ok(result.projectionPosition<.002,'Projection rewrite changed displacement by more than 2 mm');
 assert.ok(result.projectionNormal<.02,'Projection rewrite changed the wave normal');
}
