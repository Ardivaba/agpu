#!/usr/bin/env node
// Prepare/link/run focused native GPU acceptance. --prepare-only never builds or launches a GPU process.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {runPlayer} from '../islandspaceflight/player-process.mjs';
const here=path.dirname(fileURLToPath(import.meta.url)),native=path.resolve(here,'../..');
const options={};for(let i=2;i<process.argv.length;i++){const key=process.argv[i];assert(['--out','--build','--case','--prepare-only','--build-only','--help'].includes(key),'Unknown option '+key);if(['--prepare-only','--build-only','--help'].includes(key))options[key]=true;else{assert(process.argv[i+1]&&!process.argv[i+1].startsWith('--'),'Missing '+key);options[key]=process.argv[++i];}}
if(options['--help']){console.log('node tests/virtualgeometry/run.mjs [--out DIR] [--build NATIVE_BUILD] [--case exact,lod,budget,overflow,source-index,alpha,occlusion,lifecycle,reload-regressions] [--prepare-only|--build-only]');process.exit(0);}
const out=path.resolve(options['--out']??path.join(native,'tests/out/virtualgeometry/gpu')),build=path.resolve(options['--build']??path.join(native,'build')),tools=path.join(native,'.toolchain');
function run(command,args){const result=spawnSync(command,args,{windowsHide:true,encoding:'utf8',maxBuffer:8*1024*1024});assert.equal(result.status,0,(result.stdout??'')+(result.stderr??''));return result.stdout;}
console.log(run(process.execPath,[path.join(here,'prepare.mjs'),'--out',out]).trim());
const plan=JSON.parse(fs.readFileSync(path.join(out,'plan.json'))),names=options['--case']?.split(',')??plan.cases.map(c=>c.name);
assert(names.length&&new Set(names).size===names.length&&names.every(n=>plan.cases.some(c=>c.name===n)),'Unknown/repeated case');
const selected=plan.cases.filter(c=>names.includes(c.name));
if(options['--prepare-only']){console.log(JSON.stringify({prepared:true,cases:names,gpuLaunched:false}));process.exit(0);}
const flagsFile=path.join(build,'obj/src/game/program.o.flags');assert(fs.existsSync(flagsFile),'Build the native runtime first; this harness never rebuilds the engine.');
const flags=JSON.parse(fs.readFileSync(flagsFile,'utf8')).filter(f=>f!=='-Werror'),zig=path.join(tools,'zig/zig.exe'),object=path.join(out,'runtime_test.o'),exe=path.join(out,'sgvg-runtime-test.exe');
run(zig,['cc',...flags,'-c',path.join(here,'runtime_test.c'),'-o',object]);
const walk=folder=>fs.readdirSync(folder,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(path.join(folder,e.name)):[path.join(folder,e.name)]);
const objects=walk(path.join(build,'obj')).filter(p=>p.endsWith('.o')&&!p.includes(path.sep+'player'+path.sep));
run(zig,['cc','-target','x86_64-windows-gnu','-g','-o',exe,object,...objects,'-luser32','-lgdi32','-lws2_32','-lwinmm','-lole32','-lshell32']);
if(options['--build-only']){console.log(JSON.stringify({built:exe,gpuLaunched:false}));process.exit(0);}
const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'),compiler=path.resolve(process.env.SGPU_GSC??path.join(native,'../build/gsharp/gsc.exe'));
const identity=Object.fromEntries([exe,compiler,path.join(path.dirname(compiler),'gsc.dll'),path.join(path.dirname(compiler),'GSharp.Compiler.dll'),path.join(here,'runtime_test.c'),path.join(here,'reload_regressions.inl'),path.join(native,'src/scene/scene_vg_format.h'),...plan.assets.flatMap(a=>['.sgvg','.glb'].map(ext=>path.join(out,'assets',a.name+ext))),...selected.flatMap(c=>[path.join(c.project,'scene.json'),path.join(c.project,'project.json'),...walk(path.join(c.project,'Code'))])].map(p=>[p,hash(p)]));
const env={...process.env,SGPU_GSC:compiler,SGPU_VG_STATS:'1',SGPU_KERNEL_INDIRECT:'1',VK_ADD_LAYER_PATH:path.join(tools,'vvl')};delete env.SGPU_VG_DISABLE;
const results=[];
for(const c of selected){
  const count=run('powershell.exe',['-NoProfile','-Command','@(Get-Process sgpu-player,sgvg-runtime-test -ErrorAction SilentlyContinue).Count']);assert.equal(Number(count.trim()),0,'GPU lane occupied; no acceptance process launched.');
  for(const [p,h] of Object.entries(identity))assert.equal(hash(p),h,'Test dependency changed: '+p);
  const folder=path.join(out,'results',c.name);fs.mkdirSync(folder,{recursive:true});const log=path.join(folder,'run.log');
  const runResult=await runPlayer(exe,[tools,c.project,folder,c.name],{env,log,timeoutMs:0,onStart:state=>console.log(JSON.stringify({case:c.name,...state})),onProgress:state=>console.log(JSON.stringify({case:c.name,...state}))});
  const text=fs.readFileSync(log,'utf8'),match=/VG_TEST_RESULT (\{[^\r\n]+\})/.exec(text),nativeResult=match?JSON.parse(match[1]):null;
  const telemetry=[...text.matchAll(/VG_TEST_STATS (\{[^\r\n]+\})/g)].map(m=>JSON.parse(m[1]));
  let category='passed';
  if(runResult.status!==0||!nativeResult?.ok||nativeResult.validationErrors){
    category=/GeometryBounds[^\r\n]*(?:not found|unknown|does not exist)|CS0246/.test(text)?'frontend_unavailable':/VG_TEST_COMPONENT_FAILURE|module components:[^\r\n]*error|components: reload failed/.test(text)?'component_shader_compile_failure':/VG_TEST_LOAD_FAILURE/.test(text)&&/GSharp|gsc|\.gs\(/i.test(text)?'frontend_compile_failure':'native_failure';
  }
  const result={case:c.name,category,run:runResult,native:nativeResult,telemetry,log,identity};
  fs.writeFileSync(path.join(folder,'result.json'),JSON.stringify(result,null,2)+'\n');results.push(result);
  fs.writeFileSync(path.join(out,'results.json'),JSON.stringify({complete:false,results},null,2)+'\n');
  assert.equal(category,'passed',`${c.name}: ${category}; ${log}`);
  for(const [p,h] of Object.entries(identity))assert.equal(hash(p),h,'Test dependency changed during run: '+p);
}
fs.writeFileSync(path.join(out,'results.json'),JSON.stringify({complete:true,passed:true,results},null,2)+'\n');console.log('PASS: virtual geometry GPU acceptance');
