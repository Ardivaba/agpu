// Real seeded geography/cache and uncapped distant-body draw; no production scene or controller mutation.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { hashFiles } from './summarize-timing.mjs';
const here=path.dirname(fileURLToPath(import.meta.url)),repo=path.resolve(here,'../..');
const source=path.join(repo,'examples/island-gs/Code'),out=path.join(here,'out/bodies'),fixture=path.join(out,'fixture'),code=path.join(fixture,'Code');
const player=process.env.SGPU_TEST_PLAYER||path.join(repo,'tests/out/multiplanet-build/sgpu-player.exe');
const compiler=path.join(repo,'build/gsharp/gsc.exe'),tools=path.join(repo,'.toolchain');
fs.mkdirSync(code,{recursive:true});
for(const name of ['PlanetBody.gs','PlanetSpace.gs','IslandPlanet.gs','PlanetGeography.gs','PlanetBodiesDraw.gs','PlanetSky.gs','Isl.gs']){
 let text=fs.readFileSync(path.join(source,name),'utf8');
 if(name==='IslandPlanet.gs')text=text.replace(/void SelectBody\( Vector3 observer \)\s*\{/, match=>match+'\nvar setup=Scene.First<BodiesSetup>(); if(setup.IsValid() && setup.ForcedBody>0){ var forced=PlanetSpace.FindBody(setup.ForcedBody); ActiveBodyObject=forced.GameObject; ActiveBodyId=forced.BodyId; return; }');
 if(name==='PlanetBody.gs')text=text.replace('public sealed class PlanetBody','public sealed partial class PlanetBody');
 fs.writeFileSync(path.join(code,name),text);
}
fs.copyFileSync(path.join(here,'Code/BodiesProbe.gs'),path.join(code,'Probe.gs'));
fs.writeFileSync(path.join(code,'Dependencies.gs'),`
public sealed class IslandShip : GpuComponent { [State] public bool Ready; [State] public bool Piloting; [State] public Vector3 FlightPosition; }
[Order(-90)] public sealed class IslandPlayer : GpuComponent {
 [State] public bool CanonicalReady; [State] public Vector3 CanonicalFeet;
 protected override void OnFixedUpdate() {
  var setup=Scene.First<BodiesSetup>(); CanonicalReady=true;
  if(!setup.Cycle)CanonicalFeet=new Vector3(0f,2000f,6000f);
  else {int id=setup.Ticks<5?101:setup.Ticks<9?7007:setup.Ticks<13?92341:7007;CanonicalFeet=PlanetSpace.FindBody(id).ToCanonical(new Vector3(0f,100f,0f));}
 }
}
public sealed partial class PlanetBody {
 protected override void OnUpdate() { if(BodyId!=1000001)return;var b=PlanetSpace.ActiveBody();Seed=b.Seed;Radius=b.Radius;Home=b.Home; }
}
public static class PlanetRenderBridge { public static void SetFrame(float a,float b,Vector3 c,Vector3 d,Vector3 e,Vector3 f) {} }
public static class CaveShelter { public static float VoidDistance(Vector3 p)=>1e6f; }
public struct Env { public float WeatherClock; public float Night; public float RainAmount; }
public static class Weather { public static Env Read()=>new Env(); }
public static class Light { public static Vector3 SkyAt(Env e,Vector3 p,Vector3 r)=>Vector3.Zero; public static Vector3 SunDirection(Vector3 p)=>PlanetSpace.CanonicalSunDirection; public static Vector3 SunColor(Env e)=>new Vector3(3.1f,2.7f,2.2f); public static Vector3 Fog(Env e,Vector3 c,float d,Vector3 r)=>c; }
`);
const ids=[7007,92341,88,612,43001,75004,901002,2047];
const scene={schema:1,camera:{position:[0,2000,6000],target:[0,900,0],fov:58},environment:{sky_top:[0,0,0],sky_horizon:[0,0,0],sky_ground:[0,0,0]},entities:[
 {id:1,components:[{type:'IslandPlanet',FoldSeconds:.1}]},{id:2,components:[{type:'PlanetGeography'}]},
 {id:3,components:[{type:'PlanetBodiesDraw'}]},{id:4,components:[{type:'IslandPlayer'}]},
 {id:5,components:[{type:'BodiesSetup'}]},{id:6,components:[{type:'BodiesCamera'}]},{id:7,components:[{type:'BodiesProbe'}]},
 {id:101,components:[{type:'PlanetBody',Home:true,Center:[0,-1300,0],Radius:1300,Seed:0}]},
 ...ids.map((id,i)=>({id,components:[{type:'PlanetBody',Center:[(i%4-1.5)*1200,400+Math.floor(i/4)*1200,0],Radius:300,Seed:3+i*13}]})),
 {id:1000001,components:[{type:'PlanetBody',Center:[10000,10000,10000],Radius:1300,Seed:0}]}
]};
fs.writeFileSync(path.join(fixture,'scene.json'),JSON.stringify(scene));
fs.writeFileSync(path.join(fixture,'project.json'),JSON.stringify({sgpu:{scene:'scene.json',components:'Code'}}));
const compile=spawnSync(compiler,[code,'--out',path.join(out,'compiled'),'--project',fixture],{encoding:'utf8',windowsHide:true,timeout:120000});
fs.writeFileSync(path.join(out,'compile.log'),(compile.stdout||'')+(compile.stderr||''));assert.equal(compile.status,0,'See bodies/compile.log');
if(process.argv.includes('--prepare-only')){console.log('Prepared bodies fixture; no GPU launched.');process.exit(0);}
const files=[player,path.join(path.dirname(player),'sgpu.dll'),...fs.readdirSync(code).map(n=>path.join(code,n))];
const identity=hashFiles(files);fs.writeFileSync(path.join(out,'manifest.json'),JSON.stringify({identity},null,2));
function run(name,cycle,visible,frames,forced=0){
 const guard=spawnSync('powershell.exe',['-NoProfile','-Command',"@(Get-Process sgpu-player -ErrorAction SilentlyContinue).Count"],{windowsHide:true,encoding:'utf8'});assert.equal(guard.status,0);assert.equal(Number(guard.stdout.trim()),0,'GPU/player active');
 const variant=structuredClone(scene);variant.entities[4].components[0].Cycle=cycle;variant.entities[4].components[0].ForcedBody=forced;variant.entities[2].components[0].Visible=visible;
 fs.writeFileSync(path.join(fixture,'scene.json'),JSON.stringify(variant));
 const dest=path.join(out,name),result=spawnSync(player,[fixture,'--headless','--validation','--tools',tools,'--cache',path.join(out,'cache'),'--width','512','--height','256','--frames',String(frames),'--dt','.0166666667','--dump-components',dest+'.json','--screenshot',dest+'.png'],{windowsHide:true,encoding:'utf8',timeout:300000,maxBuffer:20*1024*1024,env:{...process.env,SGPU_GSC:compiler,VK_ADD_LAYER_PATH:path.join(tools,'vvl')}});
 const log=(result.stdout||'')+(result.stderr||'');fs.writeFileSync(dest+'.log',log);const m=/SGPU_RESULT (\{.*\})/.exec(log);assert.equal(result.status,0,log.slice(-8000));assert.ok(m);assert.equal(JSON.parse(m[1]).validation_errors,0);assert.equal(JSON.stringify(hashFiles(files)),JSON.stringify(identity),'Frozen source/binary changed');
 const states=JSON.parse(fs.readFileSync(dest+'.json','utf8'));return{probe:states.find(s=>s.type==='BodiesProbe'),setup:states.find(s=>s.type==='BodiesSetup'),camera:states.find(s=>s.type==='BodiesCamera'),geo:states.find(s=>s.type==='PlanetGeography'),stats:JSON.parse(m[1])};
}
const mode=process.argv.find(a=>a.startsWith('--case='))?.slice(7)||'all';const report={};
const float=bits=>{const b=Buffer.alloc(4);b.writeUInt32LE(bits>>>0);return b.readFloatLE();};
if(mode==='all'||mode==='geography'){
 const test=run('geography',true,false,18),p=test.probe;
 assert.equal(p.Invalid,0);assert.equal(p.BodyMask,7);assert.equal(p.LastBody,7007);assert.equal(test.geo.GroundBody,7007);assert.equal(test.geo.Bakes,4);
 assert.ok(float(p.ErrorBits)<.08,`Cached/virtual map error ${float(p.ErrorBits)}m`);assert.ok(float(p.PoleBits)<.01,`Antipodal discontinuity ${float(p.PoleBits)}m`);
 assert.ok(p.PreparedSamples>=p.Samples,'Prepared geography samples missing');assert.equal(p.PreparedModes,3,'Prepared geography must cover cached and pre-bake/body-switch fallback');
 assert.ok(float(p.PreparedErrorBits)<.08,`Prepared/canonical geography error ${float(p.PreparedErrorBits)}m`);
 assert.equal(p.FirstRemote,p.ReturnedRemote);assert.ok(p.Difference>p.Samples*.15,'Seeds must alter geography');report.geography={...test,cachedError:float(p.ErrorBits),poleError:float(p.PoleBits)};
}
const pngSource=fs.readFileSync(path.join(repo,'tests/gsharp/run.mjs'),'utf8'),pngStart=pngSource.indexOf('function readPng('),pngEnd=pngSource.indexOf('function imageDiff(',pngStart);
const readPng=new Function('fs','zlib',pngSource.slice(pngStart,pngEnd)+';return readPng;')(fs,zlib);
if(mode==='all'||mode==='render'){
 const on=run('visible',false,true,4),off=run('hidden',false,false,4);
 const src=fs.readFileSync(path.join(repo,'tests/gsharp/run.mjs'),'utf8'),start=src.indexOf('function readPng('),end=src.indexOf('function imageDiff(',start);
 const read=new Function('fs','zlib',src.slice(start,end)+';return readPng;')(fs,zlib),a=read(path.join(out,'visible.png')),b=read(path.join(out,'hidden.png'));
 let visible=0;const bodies=[];
 for(const [u,v,r,id] of on.camera.Screens){let difference=0,pixels=0;const cx=Math.round(u*a.width),cy=Math.round((1-v)*a.height),radius=Math.max(3,Math.round(r*a.height*.5));
  for(let y=Math.max(0,cy-radius);y<Math.min(a.height,cy+radius);y++)for(let x=Math.max(0,cx-radius);x<Math.min(a.width,cx+radius);x++){const k=(y*a.width+x)*4;difference+=Math.abs(a.data[k]-b.data[k])+Math.abs(a.data[k+1]-b.data[k+1])+Math.abs(a.data[k+2]-b.data[k+2]);pixels++;}
  const mean=difference/Math.max(pixels*3,1);bodies.push({id,u,v,mean});if(mean>2)visible++;
 }
 assert.equal(visible,8,JSON.stringify(bodies));report.render={stats:on.stats,bodies,visible};
}
if(mode==='all'||mode==='handoff'){
 const before=run('handoff-home',false,true,4,101),after=run('handoff-other',false,true,4,7007);
 assert.equal(before.geo.GroundBody,101);assert.equal(after.geo.GroundBody,7007);
 assert.equal(before.probe.ViewOrbitalBlend,1);assert.equal(after.probe.ViewOrbitalBlend,1);
 const a=readPng(path.join(out,'handoff-home.png')),b=readPng(path.join(out,'handoff-other.png'));
 let error=0,maximum=0,changed=0;
 for(let i=0;i<a.data.length;i+=4){let pixel=0;for(let c=0;c<3;c++){const d=Math.abs(a.data[i+c]-b.data[i+c]);error+=d;maximum=Math.max(maximum,d);pixel=Math.max(pixel,d);}if(pixel>1)changed++;}
 const mean=error/(a.width*a.height*3);
 assert.ok(mean<.05&&changed/(a.width*a.height)<.001,'Selection changed orbital appearance: '+JSON.stringify({mean,maximum,changed}));
 report.handoff={beforeBody:before.geo.GroundBody,afterBody:after.geo.GroundBody,mean,maximum,changed,pixels:a.width*a.height};
}
fs.writeFileSync(path.join(out,'results-'+mode+'.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
