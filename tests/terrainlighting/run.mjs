import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const here=path.dirname(fileURLToPath(import.meta.url)),repo=path.resolve(here,'../..'),out=path.join(here,'out');
const project=path.join(out,'fixture'),code=path.join(project,'Code'),candidate=path.join(repo,'examples/island-gs');
const compiler=path.join(repo,'build/gsharp/gsc.exe'),player=process.env.SGPU_TEST_PLAYER||path.join(repo,'build/sgpu-player.exe'),tools=path.join(repo,'.toolchain');
const method=(text,signature)=>{const first=text.indexOf(signature),open=text.indexOf('{',first);assert(first>=0&&open>first);let i=open+1,n=1;for(;n&&i<text.length;i++){if(text[i]==='{')n++;if(text[i]==='}')n--;}assert(!n);return text.slice(first,i);};
const hash=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const manifest=path.join(out,'manifest.json');
assert(process.argv.slice(2).every(a=>a==='--prepare-only'||a==='--run'||a.startsWith('--case=')),'Unknown option');
if(process.argv.includes('--prepare-only')){
 fs.mkdirSync(code,{recursive:true});
 let cache=fs.readFileSync(path.join(candidate,'Code/PlanetTerrainLighting.gs'),'utf8').replace('public sealed class PlanetTerrainLighting','public sealed partial class PlanetTerrainLighting');
 assert(cache.includes('\t\tBakeCount = 0;'),'Update fixture injection when cache lifecycle changes.');
 cache=cache.replace('\t\tBakeCount = 0;',`\t\tif ( Scene.First<LightingSetup>().Changes ) { if ( Time.Tick == 192 ) Active = false; if ( Time.Tick == 208 ) Active = true; }
\t\tBakeCount = 0;`);
 fs.writeFileSync(path.join(code,'PlanetTerrainLighting.gs'),cache);
 for(const name of ['Dependencies.gs','Probe.gs'])fs.copyFileSync(path.join(here,'Code',name),path.join(code,name));
 const terrain=fs.readFileSync(path.join(candidate,'Code/PlanetTerrain.gs'),'utf8');
 fs.writeFileSync(path.join(code,'PlanetTerrain.gs'),'using static Sandbox.Gpu.Glsl;\npublic static class PlanetTerrain {\n'+method(terrain,'public static Vector3 TerrainBounceReflectance(')+'\n}\n');
 const isl=fs.readFileSync(path.join(candidate,'Code/Isl.gs'),'utf8');
 fs.writeFileSync(path.join(code,'AuthoredHome.gs'),'using static Sandbox.Gpu.Glsl;\npublic static partial class Isl {\n'+['public static float Hash12(','public static float Noise(','public static float Fbm(','public static float Height('].map(s=>method(isl,s)).join('\n')+'\n}\n');
 fs.writeFileSync(path.join(project,'project.json'),JSON.stringify({sgpu:{scene:'scene.json',components:'Code',tickRate:60}}));
 fs.writeFileSync(path.join(project,'scene.json'),JSON.stringify({schema:1,entities:[]}));
 const c=spawnSync(compiler,[code,'--out',path.join(out,'compiled'),'--project',project],{windowsHide:true,encoding:'utf8',timeout:120000});
 fs.writeFileSync(path.join(out,'compile.log'),c.stdout+c.stderr);assert.equal(c.status,0,c.stdout+c.stderr);const identity=Object.fromEntries([...['PlanetTerrainLighting.gs','PlanetTerrain.gs','Isl.gs'].map(n=>path.join(candidate,'Code',n)),...fs.readdirSync(code).map(n=>path.join(code,n))].map(p=>[p,hash(p)]));
 fs.writeFileSync(manifest,JSON.stringify({identity,qualification:'Actual cache lifecycle, horizon evaluation and reflectance helper. Synthetic cached height texture is128²; authored-home case extracts actual Isl.Height. GPU quality/performance of the full2048² world is separate.'},null,2));
 console.log('Lighting cache fixture GSC passes; no GPU launched.');process.exit(0);
}
assert(process.argv.includes('--run'),'Use --prepare-only then --run with an available GPU lane.');
const frozen=JSON.parse(fs.readFileSync(manifest,'utf8'));
const check=()=>{for(const [p,sha] of Object.entries(frozen.identity))assert.equal(hash(p),sha,'Source changed after fixture preparation: '+p);};
check();
const f=bits=>{let b=Buffer.alloc(4);b.writeUInt32LE(bits>>>0);return b.readFloatLE();};
const results=[];
const chosen=process.argv.find(a=>a.startsWith('--case='))?.slice(7);
const cases=[{name:'flat',radius:1300,flat:true},{name:'earth',radius:1300,kind:0,home:true},{name:'home-authored',radius:1300,kind:0,home:true,authored:true},{name:'rock',radius:1300},{name:'tiny',radius:2.25},{name:'switch-config',radius:1300,changes:true}] .filter(c=>!chosen||c.name===chosen);
assert(cases.length,'Unknown case');
for(const cfg of cases){
 const active=spawnSync('powershell.exe',['-NoProfile','-Command','@(Get-Process sgpu-player -ErrorAction SilentlyContinue).Count'],{windowsHide:true,encoding:'utf8'});assert.equal(active.status,0);assert.equal(Number(active.stdout.trim()),0,'GPU occupied');
 const scene={schema:1,entities:[{id:1,components:[{type:'PlanetBody',Identifier:1,Radius:cfg.radius,Kind:cfg.kind??1,Home:!!cfg.home}]},{id:2,components:[{type:'PlanetBody',Identifier:2,Radius:2.25,Kind:2,MaterialStyle:2,Tint:[.8,.9,.95]}]},{id:3,components:[{type:'LightingSetup',BodyA:1,BodyB:2,Flat:!!cfg.flat,Changes:!!cfg.changes,AuthoredHome:!!cfg.authored}]},{id:4,components:[{type:'PlanetGeography'}]},{id:5,components:[{type:'PlanetTerrainLighting'}]}]};
 fs.writeFileSync(path.join(project,'scene.json'),JSON.stringify(scene));
 const frames=cfg.changes?256:64,dest=path.join(out,cfg.name),fd=fs.openSync(dest+'.log','w');let r;
 try{r=spawnSync(player,[project,'--headless','--validation','--tools',tools,'--cache',path.join(out,'cache'),'--width','64','--height','64','--frames',String(frames),'--dt','.0166666667','--dump-components',dest+'.json'],{windowsHide:true,stdio:['ignore',fd,fd],timeout:180000,env:{...process.env,SGPU_GSC:compiler,VK_ADD_LAYER_PATH:path.join(tools,'vvl'),SGPU_GPU_PROFILE:'1'}});}finally{fs.closeSync(fd);}
 const log=fs.readFileSync(dest+'.log','utf8'),m=/SGPU_RESULT (\{.*\})/.exec(log);assert.equal(r.error,undefined,r.error?.message);assert.equal(r.status,0,log.slice(-10000));assert(m&&!/\[error\]|\berror:/i.test(log));assert.equal(JSON.parse(m[1]).validation_errors,0);
 const state=JSON.parse(fs.readFileSync(dest+'.json','utf8')).find(c=>c.type==='PlanetTerrainLighting');
 const measured={name:cfg.name,samples:state.ProbeSamples,invalid:state.Invalid,neutralLeaks:state.NeutralLeaks,wrongBodyLeaks:state.WrongBodyLeaks,ready:state.Ready,blend:state.Blend,body:state.BodyId,bakes:state.Bakes,sourceGeneration:state.SourceGeneration,maxSlice:state.MaxSlice,readyFrames:state.ReadyFrames,unreadyFrames:state.UnreadyFrames,visibilityMin:f(state.VisibilityMin),visibilityMax:f(state.VisibilityMax),continuityVisibility:f(state.ContinuityVisibility),continuityColor:f(state.ContinuityColor),lastVisibility:state.LastVisibility};
 measured.fineContinuityVisibility=f(state.FineContinuityVisibility);measured.directionPairErrors=state.DirectionPairErrors;
 results.push(measured);fs.writeFileSync(path.join(out,chosen?'results-'+chosen+'.json':'results.json'),JSON.stringify(results,null,2));console.log(JSON.stringify({...measured,lastVisibility:undefined,directionPairErrors:undefined}));
 assert.equal(state.ProbeSamples,frames*256);assert.equal(state.Invalid,0);assert.equal(state.NeutralLeaks,0);assert.equal(state.WrongBodyLeaks,0);assert(state.Ready&&state.Blend===1);assert.equal(state.MaxSlice,4096);assert(state.UnreadyFrames>=16);assert.equal(state.Bakes,cfg.changes?5:1);assert.equal(state.BodyId,cfg.changes?2:1);assert(measured.continuityVisibility<.005,'Directional seam in visibility');
 if(cfg.flat)assert(measured.visibilityMin>.9999);else if(!cfg.authored)assert(measured.visibilityMin<.99,'Synthetic concavity must occlude some sky');
}
const rock=results.find(c=>c.name==='rock'),tiny=results.find(c=>c.name==='tiny');if(rock&&tiny)assert(Math.max(...rock.lastVisibility.map((x,i)=>Math.abs(x-tiny.lastVisibility[i])))<.001,'Scaled tiny body changes geometric visibility');
check();
console.log('PASS: completion, bounded slices, stale-body/config rejection, smooth directions and tiny-body scaling.');
