#!/usr/bin/env node
// GPU validation of indirect Count dispatch versus the original fixed dispatch and an independent CPU oracle.
// node tests/kernelcount/run.mjs [--prepare] [--frames=8]
// SGPU_TEST_PLAYER may override the private test build; no production binaries are changed by this test.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
const here=path.dirname(fileURLToPath(import.meta.url)),repo=path.resolve(here,'../..');
const out=path.join(here,'out'),fixture=path.join(out,'fixture'),code=path.join(fixture,'Code');
const player=process.env.SGPU_TEST_PLAYER||path.join(out,'build/sgpu-player.exe'),tools=path.join(repo,'.toolchain');
const frames=Number(process.argv.find(a=>a.startsWith('--frames='))?.slice(9)||8);
if(!Number.isInteger(frames)||frames<4||frames>100)throw Error('Use 4..100 frames.');
fs.mkdirSync(code,{recursive:true});
fs.copyFileSync(path.join(here,'Code/CountProbe.gs'),path.join(code,'CountProbe.gs'));
const signed=[0,1,63,64,65,4095,-5],unsigned=[0,1,65,4095];
// Only the final instance exceeds 4095, so the reduction must include instances beyond its 64 lanes.
const entities=Array.from({length:70},(_,i)=>({id:i+1,components:[{type:'CountProbe',Initial:i===69?20000:signed[i%signed.length],Secondary:i===69?16384:signed[(i+3)%signed.length],UnsignedInitial:i===69?4294967295:unsigned[i%unsigned.length],enabled:i!==68}]}));
const config={sgpu:{scene:'scene.json',components:'Code',tickRate:60}};
fs.writeFileSync(path.join(fixture,'project.json'),JSON.stringify(config));
fs.writeFileSync(path.join(fixture,'scene.json'),JSON.stringify({schema:1,entities}));
const compile=spawnSync(path.join(repo,'build/gsharp/gsc.exe'),[code,'--out',path.join(out,'compiled'),'--project',fixture],{windowsHide:true,encoding:'utf8'});
if(compile.status!==0)throw Error((compile.stdout||'')+(compile.stderr||''));
if(process.argv.includes('--prepare')){console.log('Prepared and CPU-compiled '+fixture);process.exit(0);}
const clamp=(n,max=16384)=>Math.max(0,Math.min(max,n));
const results=[];
for(const indirect of [false,true]){
 const name=indirect?'indirect':'direct',dest=path.join(out,name);
 const env={...process.env,SGPU_KERNEL_INDIRECT:indirect?'1':'0',SGPU_GSC:path.join(repo,'build/gsharp/gsc.exe'),VK_ADD_LAYER_PATH:path.join(tools,'vvl')};
 delete env.SGPU_GPU_PROFILE;
 const r=spawnSync(player,[fixture,'--headless','--validation','--tools',tools,'--cache',path.join(out,'shared-cache'),'--width','64','--height','36','--dt','.0166666667','--frames',String(frames),'--dump-components',dest+'.json'],{windowsHide:true,encoding:'utf8',timeout:240000,maxBuffer:16*1024*1024,env});
 const log=(r.stdout||'')+(r.stderr||'');fs.writeFileSync(dest+'.log',log);
 const match=/SGPU_RESULT (\{.*\})/.exec(log),stats=match&&JSON.parse(match[1]);
 if(r.error||r.status!==0||!stats||stats.validation_errors!==0||/\[error\]|\berror:/i.test(log))throw Error(`${name} failed: ${r.error||log.slice(-10000)}`);
 const instances=JSON.parse(fs.readFileSync(dest+'.json','utf8')).filter(c=>c.type==='CountProbe');
 if(instances.length!==entities.length)throw Error('Missing test instances');
 for(const actual of instances){
  const p=entities.find(e=>e.id===actual.entity)?.components[0];if(!p)throw Error('Unexpected entity');
  const live=p.enabled!==false;if(actual.Ticks!==(live?frames:0)||actual.Frames!==(live?frames:0)||actual.Starts!==(live?1:0))throw Error('Lifecycle/disabled state mismatch '+JSON.stringify(actual));
  let signedHits=0,localHits=0;
  for(let tick=1;tick<=actual.Ticks;tick++){const phase=tick%4;const n=clamp(phase===0?0:phase===1?p.Initial:phase===2?-4:Math.min(p.Initial+11,257));signedHits+=n;if(n>0)localHits+=clamp(p.Secondary);}
  const expected={SignedHits:signedHits,LocalHits:localHits,MutatedHits:clamp(p.Secondary)*actual.Ticks,UnsignedHits:clamp(p.UnsignedInitial)*actual.Ticks,SharedHits:clamp(p.UnsignedInitial)*actual.Ticks,FrameHits:clamp(p.Secondary)*Math.ceil(actual.Frames/2),SmallHits:clamp(p.Secondary,128)*actual.Ticks,
   SignedGroups:signedHits>0?256:0,SharedGroups:live&&p.UnsignedInitial>0?256:0,FrameGroups:live&&p.Secondary>0?256:0,SmallGroups:live&&p.Secondary>0?2:0};
  for(const [field,value]of Object.entries(expected))if(actual[field]!==value)throw Error(`${name} entity${actual.entity} ${field}: ${actual[field]} != ${value}`);
 }
 results.push({name,validationErrors:stats.validation_errors,instances,frames});console.log(`${name}: PASS, ${instances.length} heterogeneous instances, validation0`);
}
if(JSON.stringify(results[0].instances)!==JSON.stringify(results[1].instances))throw Error('Direct and indirect component states differ');
fs.writeFileSync(path.join(out,'summary.json'),JSON.stringify(results.map(({instances,...r})=>({...r,identicalStates:true})),null,2));
console.log('PASS: zero/negative/oversize counts, State/Local/uint fields, inter-kernel mutations, tick/frame stages, disabled instance, shared tail groups, original GroupCount, and unchanged small-kernel path.');
