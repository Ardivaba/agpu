#!/usr/bin/env node
// Isolated debug-mode validation. Preparation/build-only never launches the GPU.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {runPlayer} from '../islandspaceflight/player-process.mjs';
const here=path.dirname(fileURLToPath(import.meta.url)),native=path.resolve(here,'../..');
const options={};
for(let i=2;i<process.argv.length;i++) {
  const key=process.argv[i];
  assert(['--out','--build','--fixtures','--case','--prepare-only','--build-only'].includes(key),'Unknown option '+key);
  if(key.endsWith('-only')) options[key]=true;
  else { assert(process.argv[i+1]&&!process.argv[i+1].startsWith('--'),'Missing '+key);options[key]=process.argv[++i]; }
}
const out=path.resolve(options['--out']??path.join(native,'tests/out/virtualgeometry/debug'));
const build=path.resolve(options['--build']??path.join(native,'tests/out/virtualgeometry/runtime-build'));
const fixtures=path.resolve(options['--fixtures']??path.join(native,'tests/out/virtualgeometry/gpu'));
const tools=path.join(native,'.toolchain'),names=options['--case']?.split(',')??['native','alpha'];
assert(names.length&&new Set(names).size===names.length&&names.every(n=>['native','alpha'].includes(n)),'Unknown/repeated case');
fs.mkdirSync(out,{recursive:true});
const inputs=[];
for(const name of names) {
  const source=path.join(fixtures,name==='native'?'exact':'alpha');
  assert(fs.existsSync(path.join(source,'scene.json')),'Prepare existing acceptance fixtures first: node tests/virtualgeometry/run.mjs --prepare-only');
  const project=path.join(out,'projects',name);fs.mkdirSync(project,{recursive:true});
  const scene=JSON.parse(fs.readFileSync(path.join(source,'scene.json')));
  for(const mesh of scene.meshes) for(const key of ['gltf','virtualGeometry']) if(mesh[key]) {
    mesh[key]=path.resolve(source,mesh[key]);inputs.push(mesh[key]);
  }
  const config=JSON.parse(fs.readFileSync(path.join(source,'project.json')));
  if(name==='native') { for(const entity of scene.entities) delete entity.components;delete config.sgpu.components; }
  else fs.cpSync(path.join(source,'Code'),path.join(project,'Code'),{recursive:true});
  fs.writeFileSync(path.join(project,'scene.json'),JSON.stringify(scene,null,2)+'\n');
  fs.writeFileSync(path.join(project,'project.json'),JSON.stringify(config,null,2)+'\n');
  inputs.push(path.join(project,'scene.json'),path.join(project,'project.json'));
  if(name==='alpha') inputs.push(...fs.readdirSync(path.join(project,'Code')).map(f=>path.join(project,'Code',f)));
}
if(options['--prepare-only']) { console.log(JSON.stringify({prepared:true,cases:names,gpuLaunched:false,out}));process.exit(0); }
function run(command,args) {
  const result=spawnSync(command,args,{windowsHide:true,encoding:'utf8',maxBuffer:8*1024*1024});
  assert.equal(result.status,0,(result.stdout??'')+(result.stderr??''));return result.stdout;
}
const flagsFile=path.join(build,'obj/src/game/program.o.flags');
assert(fs.existsSync(flagsFile),'Complete the coordinated native build first.');
const flags=JSON.parse(fs.readFileSync(flagsFile,'utf8')).filter(f=>f!=='-Werror');
const zig=path.join(tools,'zig/zig.exe'),object=path.join(out,'debug_runtime.o'),exe=path.join(out,'sgvg-debug-test.exe');
run(zig,['cc',...flags,'-c',path.join(here,'debug_runtime.c'),'-o',object]);
const walk=folder=>fs.readdirSync(folder,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(path.join(folder,e.name)):[path.join(folder,e.name)]);
const objects=walk(path.join(build,'obj')).filter(p=>p.endsWith('.o')&&!p.includes(path.sep+'player'+path.sep));
run(zig,['cc','-target','x86_64-windows-gnu','-g','-o',exe,object,...objects,'-luser32','-lgdi32','-lws2_32','-lwinmm','-lole32','-lshell32']);
if(options['--build-only']) { console.log(JSON.stringify({built:exe,gpuLaunched:false}));process.exit(0); }
const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const compiler=path.resolve(process.env.SGPU_GSC??path.join(native,'tests/out/virtualgeometry/gsharp/gsc.exe'));
const identity=Object.fromEntries([...new Set([exe,compiler,path.join(path.dirname(compiler),'gsc.dll'),
  path.join(path.dirname(compiler),'GSharp.Compiler.dll'),path.join(here,'debug_runtime.c'),path.join(here,'runtime_test.c'),...inputs])].map(p=>[p,hash(p)]));
const env={...process.env,SGPU_GSC:compiler,SGPU_KERNEL_INDIRECT:'1',VK_ADD_LAYER_PATH:path.join(tools,'vvl')};
delete env.SGPU_VG_DISABLE;delete env.SGPU_VG_STATS;
const results=[];
for(const name of names) {
  const count=run('powershell.exe',['-NoProfile','-Command','@(Get-Process sgpu-player,sgvg-runtime-test,sgvg-debug-test -ErrorAction SilentlyContinue).Count']);
  assert.equal(Number(count.trim()),0,'GPU lane occupied; no debug acceptance process launched.');
  for(const [p,h] of Object.entries(identity)) assert.equal(hash(p),h,'Test dependency changed: '+p);
  const folder=path.join(out,'results',name);fs.mkdirSync(folder,{recursive:true});
  const log=path.join(folder,'run.log');
  const result=await runPlayer(exe,[tools,path.join(out,'projects',name),folder,name],{env,log,timeoutMs:0,
    onStart:state=>console.log(JSON.stringify({case:name,...state})),onProgress:state=>console.log(JSON.stringify({case:name,...state}))});
  const text=fs.readFileSync(log,'utf8'),match=/VG_TEST_RESULT (\{[^\r\n]+\})/.exec(text);
  const nativeResult=match?JSON.parse(match[1]):null;
  const category=result.status===0&&nativeResult?.ok&&!/vg\.stats \{/.test(text)?'passed':
    /VG_TEST_COMPONENT_FAILURE|module components:[^\r\n]*error|components: reload failed/.test(text)?'component_shader_compile_failure':'native_failure';
  results.push({case:name,category,run:result,native:nativeResult,log,identity});
  fs.writeFileSync(path.join(out,'results.json'),JSON.stringify({complete:false,results},null,2)+'\n');
  assert.equal(category,'passed',`${name}: ${category}; ${log}`);
  for(const [p,h] of Object.entries(identity)) assert.equal(hash(p),h,'Dependency changed during test: '+p);
}
fs.writeFileSync(path.join(out,'results.json'),JSON.stringify({complete:true,passed:true,results},null,2)+'\n');
console.log('PASS: virtual geometry debug-mode validation');
