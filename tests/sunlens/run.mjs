// Actual SunFlare source extraction plus native HDR/depth/entity readback. GPU lane must be explicitly assigned.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const here=path.dirname(fileURLToPath(import.meta.url)),native=path.resolve(here,'../..'),repo=native;
const option=name=>{const i=process.argv.indexOf(name);return i<0?undefined:process.argv[i+1];};
const source=path.resolve(option('--source')||path.join(native,'examples/island-gs'));
const build=path.resolve(option('--build')||path.join(native,'build'));
const out=path.resolve(option('--out')||path.join(native,'tests/out/sunlens'));
const project=path.join(out,'project'),code=path.join(project,'Code'),tools=path.join(native,'.toolchain');
fs.mkdirSync(code,{recursive:true});const hashes={};
function read(name){const p=path.join(source,'Code',name),s=fs.readFileSync(p,'utf8');hashes[name]=crypto.createHash('sha256').update(s).digest('hex');return s;}
function method(name,signature){const s=read(name),at=s.indexOf(signature);assert(at>=0,signature);const start=s.lastIndexOf('\n',at)+1,open=s.indexOf('{',at);let depth=1,end=open+1;for(;depth;end++){assert(end<s.length);if(s[end]==='{')depth++;if(s[end]==='}')depth--;}return s.slice(start,end);}
const lens=read('WorldSunLens.gs');
const preparedView=/SunFlare\s*\([^)]*\bPlanetFrame\b/.test(lens);
const sphereQuery=preparedView?method('PlanetBody.gs','public PlanetRenderSphere ReadRenderSphere('):'';
const sphereStruct=preparedView?method('PlanetBody.gs','public struct PlanetRenderSphere'):'';
const cloudStruct=preparedView?method('Sky.gs','public struct SunCloudView'):'';
fs.writeFileSync(path.join(code,'WorldSunLens.gs'),lens);
fs.writeFileSync(path.join(code,'Weather.gs'),`using static Sandbox.Gpu.Glsl;
public struct Env { public float Night; }
[Order(-20)] public sealed class Weather : GpuComponent {
 [Property] public float NightControl {get;set;}
 [Property] public bool Bypass {get;set;}
 [Draw(After=Stage.Lighting)] Color Lens(in ScreenPixel pixel) {
  if(Bypass)return pixel.Color;var environment=new Env();environment.Night=NightControl;
  var color=pixel.Color.Rgb+Scene.First<WorldSunLens>().SunFlare(pixel.Uv,environment${preparedView?",PlanetSpace.Frame()":""});return new Color(color.x,color.y,color.z,pixel.Color.a);
 }
}
`);
const sphere=method('PlanetBodiesDraw.gs','public static bool SphereHit(');
fs.writeFileSync(path.join(code,'Fixture.gs'),`using static Sandbox.Gpu.Glsl;
${sphereStruct}
${cloudStruct}
public struct PlanetFrame {public float Dummy;}
public static class PlanetSpace {
 public static PlanetFrame Frame()=>new PlanetFrame();
 public static Vector3 CanonicalToWorldRigidIn(PlanetFrame frame,Vector3 point)=>point;
 public static Vector3 WorldToCanonicalRigidIn(PlanetFrame frame,Vector3 point)=>point;
 public static PlanetBody ActiveBody()=>GameObject.None.Get<PlanetBody>();
}
public static class Isl {
 public const float Inch=.0254f;
 public static Vector3 FromSbox(Vector3 point)=>sgFromSbox(point);
 public static Vector3 DirFromSbox(Vector3 point)=>sgDirFromSbox(point);
}
public static class PlanetGasSurface {public static float NearWeight(PlanetBody body,Vector3 eye)=>0f;}
public sealed class SolarSystem : GpuComponent {
 [Property] public bool Ready {get;set;}=true;
 [Property] public bool HasSun {get;set;}=true;
}
public sealed class PlanetBody : GpuComponent {
 [Property] public bool Active {get;set;}=true;
 [Property] public int Kind {get;set;}=4;
 [Property] public Vector3 Center {get;set;}=new Vector3(0f,0f,-1000000f);
 [Property] public float Radius {get;set;}=200000f;
 public float SafeRadius()=>Radius;
 ${sphereQuery}
}
public sealed class Sky : GpuComponent {
 [Property] public float Transmission {get;set;}=1f;
 ${preparedView?"public SunCloudView PrepareSunTransmission()=>new SunCloudView(); public float SunTransmissionIn(SunCloudView view,Vector3 direction)=>Transmission;":"public float SunTransmission(Vector3 direction)=>Transmission;"}
}
public sealed class PlanetBodiesDraw : GpuComponent {
 [Property] public bool Visible {get;set;}=true;
 ${sphere}
 protected override bool OnRenderPixel(in Ray ray,ref float hitT,ref Vector3 color) {
  color=Vector3.Zero;hitT=1e30f;if(!Visible)return false;var body=Scene.First<PlanetBody>();
  float distance;if(!SphereHit(Isl.FromSbox(ray.Position),Isl.DirFromSbox(ray.Forward),body.Center,body.Radius,out distance)||distance/Isl.Inch>=Render.OpaqueDistance)return false;
  color=new Vector3(12f,11.5f,10f);hitT=distance/Isl.Inch;return true;
 }
}
public sealed class SunBlocker : GpuComponent {
 [Property] public bool Visible {get;set;}
 [Property] public float ScreenCut {get;set;}=1f;
 [Draw(TwoSided=true)] Color Paint(in Surface surface) {if(!Visible||Render.WorldToScreen(surface.Position).x>ScreenCut)Render.Discard();return new Color(12f,11.5f,10f,1f);}
}
`);
for(const name of ['SunLensInterop.gs','sun_lens.glsl'])fs.writeFileSync(path.join(code,name),read(name));
const scene={schema:1,camera:{position:[0,0,0],target:[0,0,-1],fov:72,near:.05,far:4e10},
 environment:{ambient:[0,0,0],sky_top:[.01,.01,.01],sky_horizon:[.01,.01,.01],sun:{direction:[0,1,0],intensity:0,shadows:false},fog:{density:0}},
 materials:[{name:'opaque',color:[0,0,0,1]}],meshes:[{name:'near',primitive:'box',size:[20,20,1]},{name:'far',primitive:'box',size:[600000,600000,100]}],
 entities:[{id:1,components:[{type:'Weather'},{type:'WorldSunLens',SunFlareStrength:0},{type:'SolarSystem'},{type:'Sky'},{type:'PlanetBodiesDraw'}]},
 {id:2,components:[{type:'PlanetBody'}]},
 {id:3,mesh:'near',material:'opaque',position:[0,0,-10],components:[{type:'SunBlocker'}]},
 {id:4,mesh:'far',material:'opaque',position:[0,0,-750000],components:[{type:'SunBlocker'}]}]};
fs.writeFileSync(path.join(project,'project.json'),JSON.stringify({renderpass:[],sgpu:{scene:'scene.json',components:'Code',tickRate:60}}));
fs.writeFileSync(path.join(project,'scene.json'),JSON.stringify(scene));
fs.writeFileSync(path.join(out,'sources.json'),JSON.stringify({source,hashes},null,2));
const compiler=path.resolve(repo,'build/gsharp/gsc.exe');
function run(exe,args,extra={}){const result=spawnSync(exe,args,{windowsHide:true,stdio:'inherit',...extra});assert.equal(result.status,0,exe+' exited '+result.status);}
run(compiler,[code,'--out',path.join(out,'compiled'),'--project',project]);
if(process.argv.includes('--prepare-only')){console.log('Prepared actual-source flare fixture without GPU: '+project);process.exit(0);}
const flags=JSON.parse(fs.readFileSync(path.join(build,'obj/src/game/program.o.flags'),'utf8')).filter(f=>f!=='-Werror');
const zig=path.join(tools,'zig/zig.exe'),object=path.join(out,'sunlens_test.o'),exe=path.join(out,'sunlens_test.exe');
run(zig,['cc',...flags,'-c',path.join(here,'sunlens_test.c'),'-o',object]);
const walk=dir=>fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(path.join(dir,e.name)):[path.join(dir,e.name)]);
const objects=walk(path.join(build,'obj')).filter(p=>p.endsWith('.o')&&!p.includes(path.sep+'player'+path.sep));
run(zig,['cc','-target','x86_64-windows-gnu','-g','-o',exe,object,...objects,'-luser32','-lgdi32','-lws2_32','-lwinmm','-lole32','-lshell32']);
if(process.argv.includes('--build-only')){console.log('Built flare fixture without GPU: '+exe);process.exit(0);}
const guard=spawnSync('powershell.exe',['-NoProfile','-Command','@(Get-Process sgpu-player -ErrorAction SilentlyContinue).Count'],{windowsHide:true,encoding:'utf8'});
assert.equal(guard.status,0);assert.equal(Number(guard.stdout.trim()),0,'GPU lane occupied.');
run(exe,[tools,project],{timeout:240000,env:{...process.env,SGPU_GSC:compiler,VK_ADD_LAYER_PATH:path.join(tools,'vvl'),SGPU_KERNEL_INDIRECT:'1'}});
