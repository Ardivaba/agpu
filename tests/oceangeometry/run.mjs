import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const here=path.dirname(fileURLToPath(import.meta.url)),repo=path.resolve(here,'../..'),out=path.join(here,'out');
const fixture=path.join(out,'fixture'),code=path.join(fixture,'Code'),compiler=path.join(repo,'build/gsharp/gsc.exe');
const base=path.join(repo,'tests/islandspaceflight/out/ocean-pole/fixture/Code');
const hash=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const manifest=path.join(out,'manifest.json');
if(process.argv.includes('--prepare-only')){
 const ocean=fs.readFileSync(path.join(repo,'examples/island-gs/Code/Ocean.gs'),'utf8');
 assert(/Spread\s*=\s*7f/.test(ocean)&&ocean.includes('float gu = v.Uv.x * 2f - 1f, gv = v.Uv.y * 2f - 1f;'),'Update the probe when production lattice mapping changes.');
 const prepare=spawnSync(process.execPath,[path.join(repo,'tests/islandspaceflight/ocean-pole.mjs'),'--prepare-only'],{encoding:'utf8',windowsHide:true,timeout:120000});
 assert.equal(prepare.status,0,(prepare.stdout||'')+(prepare.stderr||''));
 const check=spawnSync(process.execPath,[path.join(repo,'examples/island-gs/tools/build-ocean-grid.mjs'),'--check'],{encoding:'utf8',windowsHide:true});
 assert.equal(check.status,0,(check.stdout||'')+(check.stderr||''));
 fs.mkdirSync(code,{recursive:true});
 for(const name of fs.readdirSync(base).filter(n=>/\.(gs|glsl)$/.test(n)))fs.copyFileSync(path.join(base,name),path.join(code,name));
 fs.copyFileSync(path.join(here,'Code/GeometryProbe.gs'),path.join(code,'Probe.gs'));
 const dep=path.join(code,'Dependencies.gs'),text=fs.readFileSync(dep,'utf8');assert(text.includes('body.SafeRadius()+10f')&&text.includes('new Vector3(70f,10f,60f)'));
 fs.writeFileSync(dep,text.replace('body.SafeRadius()+10f','body.SafeRadius()+setup.Altitude').replace('new Vector3(70f,10f,60f)','new Vector3(70f,setup.Altitude,60f)'));
 fs.writeFileSync(path.join(fixture,'project.json'),JSON.stringify({sgpu:{scene:'scene.json',components:'Code'}}));
 const scene=JSON.parse(fs.readFileSync(path.join(base,'../scene.json'),'utf8'));fs.writeFileSync(path.join(fixture,'scene.json'),JSON.stringify(scene));
 const compile=spawnSync(compiler,[code,'--out',path.join(out,'compiled'),'--project',fixture],{encoding:'utf8',windowsHide:true,timeout:120000,maxBuffer:16*1024*1024});
 fs.writeFileSync(path.join(out,'compile.log'),(compile.stdout||'')+(compile.stderr||''));assert.equal(compile.status,0,'Geometry GSC compile failed.');
 const identity=Object.fromEntries(fs.readdirSync(code).map(n=>[path.join(code,n),hash(path.join(code,n))]));
 fs.writeFileSync(manifest,JSON.stringify({identity,sourceOceanSha:hash(path.join(repo,'examples/island-gs/Code/Ocean.gs')),qualification:'Actual Ocean displacement and wave kernels from focused ocean-pole fixture; fixed planar seabed dependency. Original 496/spread9 and candidate384/spread7 compare against exact Displaced at 512 deterministic rest points. Error arrays describe final frame, not GPU performance. Pinhole errors at900p/focal1.6 aimed at each sample, including occluded samples.'},null,2));
 console.log('Ocean geometry probe GSC passed; no GPU launched.');process.exit(0);
}
assert(process.argv.includes('--run'),'Use --prepare-only, or --run only with the coordinated GPU lane.');
const frozen=JSON.parse(fs.readFileSync(manifest,'utf8'));for(const [p,sha] of Object.entries(frozen.identity))assert.equal(hash(p),sha);
assert.equal(hash(path.join(repo,'examples/island-gs/Code/Ocean.gs')),frozen.sourceOceanSha,'Production Ocean changed since fixture preparation.');
const player=process.env.SGPU_TEST_PLAYER||path.join(repo,'build/sgpu-player.exe'),tools=path.join(repo,'.toolchain');
const resultDir=path.join(out,'results');fs.mkdirSync(resultDir,{recursive:true});
const cases=[
 {name:'deep-calm-flat',floor:-20,wind:2,altitude:7,blend:0},
 {name:'deep-windy-flat',floor:-20,wind:7,altitude:7,blend:0},
 {name:'deep-storm-flat',floor:-20,wind:15,altitude:7,blend:0},
 {name:'shallow-storm-flat',floor:-1,wind:15,altitude:1.7,blend:0},
 {name:'shore-calm-flat',floor:-.1,wind:2,altitude:1.7,blend:0},
 {name:'deep-storm-blend',floor:-20,wind:15,altitude:30,blend:.5},
 {name:'deep-storm-curved',floor:-20,wind:15,altitude:150,blend:1},
 {name:'pole-storm-blend',floor:-20,wind:15,altitude:30,blend:.5,pole:true}
];
const summary=[],bands=['0.05–0.5m','0.5–2m','2–5m','5–15m','15–50m','50–150m','150–300m','300–500m'];
const stats=a=>{const s=[...a].sort((x,y)=>x-y);return{rms:Math.sqrt(a.reduce((n,x)=>n+x*x,0)/a.length),p95:s[Math.floor((s.length-1)*.95)],max:s.at(-1)};};
for(const item of cases){
 const active=spawnSync('powershell.exe',['-NoProfile','-Command','@(Get-Process sgpu-player -ErrorAction SilentlyContinue).Count'],{windowsHide:true,encoding:'utf8'});assert.equal(active.status,0);assert.equal(Number(active.stdout.trim()),0,'GPU player already active.');
 const scene=JSON.parse(fs.readFileSync(path.join(base,'../scene.json'),'utf8'));const component=type=>scene.entities.flatMap(e=>e.components).find(c=>c.type===type);
 Object.assign(component('OceanSetup'),{Pole:!!item.pole,Wind:item.wind,Altitude:item.altitude});component('Terrain').Floor=item.floor;
 Object.assign(component('IslandPlanet'),item.blend===1?{FlatAltitude:-2000,GlobeAltitude:-1000}:item.blend===.5?{FlatAltitude:item.altitude-20,GlobeAltitude:item.altitude+20}:{FlatAltitude:180,GlobeAltitude:420});
 fs.writeFileSync(path.join(fixture,'scene.json'),JSON.stringify(scene));
 const dest=path.join(resultDir,item.name),fd=fs.openSync(dest+'.log','w');let run;
 try{run=spawnSync(player,[fixture,'--headless','--validation','--tools',tools,'--cache',path.join(out,'cache'),'--width','96','--height','64','--frames','12','--dt','.0166666667','--dump-components',dest+'.json'],{windowsHide:true,stdio:['ignore',fd,fd],timeout:180000,env:{...process.env,SGPU_GSC:compiler,VK_ADD_LAYER_PATH:path.join(tools,'vvl')}});}finally{fs.closeSync(fd);}
 const log=fs.readFileSync(dest+'.log','utf8'),m=/SGPU_RESULT (\{.*\})/.exec(log);assert.equal(run.error,undefined,run.error?.message);assert.equal(run.status,0,log.slice(-8000));assert(m&&!/\[error\]|\berror:/i.test(log));assert.equal(JSON.parse(m[1]).validation_errors,0);
 const state=JSON.parse(fs.readFileSync(dest+'.json','utf8')).find(s=>s.type==='Ocean');assert(state&&state.GeometrySamples>=5120);assert.equal(state.GeometryInvalid,0);
 assert(Math.abs(state.GeometryRadius-(item.blend===0?0:1300/item.blend))<.1,'Wrong projection blend');
 const fields=['OriginalMetres','CandidateMetres','OriginalPixels','CandidatePixels','ChangePixels'];for(const field of fields)assert(state[field].length===512&&state[field].every(Number.isFinite));
 const measured={...item,samples:state.GeometrySamples,time:state.GeometryTime,radius:state.GeometryRadius,bands:bands.map((band,i)=>({band,...Object.fromEntries(fields.map(f=>[f,stats(state[f].slice(i*64,i*64+64))]))}))};
 for (let i=0;i<measured.bands.length;i++) {
  const old=measured.bands[i].OriginalPixels, current=measured.bands[i].CandidatePixels;
  assert(current.max<1.2,'Sampled mesh geometry exceeds the 1.2-pixel budget at900p.');
  if(i<3)assert(current.max<.17,'Near-water geometry error exceeds0.17pixel.');
  assert(current.rms<Math.max(old.rms*1.25,old.rms+.025),'Candidate materially worsens sampled RMS geometry error.');
 }
 summary.push(measured);fs.writeFileSync(path.join(resultDir,'results.json'),JSON.stringify(summary,null,2));console.log(item.name+' passed, '+state.GeometrySamples+' samples; see per-band geometry error table.');
 for(const [p,sha] of Object.entries(frozen.identity))assert.equal(hash(p),sha);
}
