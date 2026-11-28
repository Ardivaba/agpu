#!/usr/bin/env node
// CPU-only deterministic asset cooking. No player, Vulkan context or shader compilation.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { importMesh } from './import.mjs';
const here=path.dirname(fileURLToPath(import.meta.url)), native=path.resolve(here,'../..');
const tool=path.join(native,'tests/out/virtualgeometry/tool');
const zig=path.join(native,'.toolchain/zig',process.platform==='win32'?'zig.exe':'zig');
const exe=path.join(tool,process.platform==='win32'?'sgvg-build.exe':'sgvg-build');
const vendor=path.join(native,'third_party/meshoptimizer');
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const readJson=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
async function run(command,args) {
  return await new Promise((resolve,reject)=>{
    const child=spawn(command,args,{windowsHide:true,cwd:native,stdio:['ignore','pipe','pipe']});let output='';
    child.stdout.on('data',b=>output+=b);child.stderr.on('data',b=>output+=b);child.on('error',reject);
    child.on('close',code=>code===0?resolve(output):reject(new Error(output || `${command} exited ${code}`)));
  });
}
const sources=[path.join(here,'builder.cpp'),...fs.readdirSync(path.join(vendor,'src')).filter(n=>n.endsWith('.cpp')).sort().map(n=>path.join(vendor,'src',n))];
const dependencies=[...sources,path.join(vendor,'src/meshoptimizer.h'),path.join(vendor,'clusterlod.h'),path.join(vendor,'VERSION'),path.join(native,'src/scene/scene_vg_format.h'),fileURLToPath(import.meta.url)];
const toolHash=hash(Buffer.concat(dependencies.map(p=>fs.readFileSync(p))));
async function buildTool() {
  fs.mkdirSync(tool,{recursive:true});const stamp=path.join(tool,'build.sha256');
  if(fs.existsSync(exe)&&fs.existsSync(stamp)&&fs.readFileSync(stamp,'utf8')===toolHash)return;
  const objects=[];let cursor=0;
  await Promise.all(Array.from({length:Math.min(6,os.cpus().length)},async()=>{
    while(cursor<sources.length){const i=cursor++,source=sources[i],object=path.join(tool,path.basename(source)+'.o');objects[i]=object;
      await run(zig,['c++','-std=c++17','-O2','-DNDEBUG','-DNOMINMAX','-c',source,'-o',object]);}
  }));
  await run(zig,['c++','-O2',...objects,'-o',exe]);fs.writeFileSync(stamp,toolHash);
}
function canonical(mesh) {
  const vertices=Array.isArray(mesh.vertices[0])?mesh.vertices.flat():mesh.vertices,indices=mesh.indices;
  assert(Array.isArray(vertices)&&vertices.length>0&&vertices.length%8===0,'vertices must contain P3/N3/UV2 float values');
  assert(Array.isArray(indices)&&indices.length>0&&indices.length%3===0,'indices must be a triangle list');
  const submeshes=mesh.submeshes??[{firstIndex:0,indexCount:indices.length,material:0}];
  const output=Buffer.alloc(32+vertices.length*4+indices.length*4+submeshes.length*16);
  [0x49475653,1,vertices.length/8,indices.length,submeshes.length].forEach((v,i)=>output.writeUInt32LE(v,i*4));
  let at=32;for(const value of vertices){assert(Number.isFinite(value)&&Number.isFinite(Math.fround(value)),'nonfinite vertex');output.writeFloatLE(value,at);at+=4;}
  for(const value of indices){assert(Number.isSafeInteger(value)&&value>=0&&value<vertices.length/8,'invalid vertex index');output.writeUInt32LE(value,at);at+=4;}
  let first=0;for(let i=0;i<submeshes.length;i++){const s=submeshes[i];assert(s.firstIndex===first&&s.indexCount>0&&s.indexCount%3===0&&first+s.indexCount<=indices.length,'submeshes must cover triangles exactly once in source order');output.writeUInt32LE(s.firstIndex,at);output.writeUInt32LE(s.indexCount,at+4);output.writeInt32LE(Number.isInteger(s.material)?s.material:-1,at+8);output.writeUInt32LE(i,at+12);at+=16;first+=s.indexCount;}
  assert(first===indices.length,'incomplete submesh coverage');return {output,submeshes};
}
async function main() {
  const args=process.argv.slice(2);
  if(args.includes('--help')||!args.length){console.log('node tools/virtual-geometry/build.mjs INPUT.{json,gltf,glb,obj} OUTPUT.sgvg [--preserve-topology | --foliage]\nnode tools/virtual-geometry/build.mjs --validate FILE.sgvg\nnode tools/virtual-geometry/build.mjs --build-only');return;}
  await buildTool();
  if(args[0]==='--build-only'){console.log(exe);return;}
  if(args[0]==='--validate'){assert(args.length===2);process.stdout.write(await run(exe,['--validate',path.resolve(args[1])]));return;}
  assert(args.length>=2&&args.slice(2).every(x=>x==='--preserve-topology'||x==='--foliage'),'unknown argument');
  const input=path.resolve(args[0]),output=path.resolve(args[1]);assert(input!==output,'input and output must differ');fs.mkdirSync(path.dirname(output),{recursive:true});
  const mesh=path.extname(input).toLowerCase()==='.json'?readJson(input):await importMesh(input,output);
  const {output:binary,submeshes}=canonical(mesh),keep=args.includes('--preserve-topology')||mesh.preserveTopology===true,foliage=!keep&&args.includes('--foliage');
  const manifest={schema:1,geometry:path.basename(output),materials:[],slotNames:[],dependencies:mesh.dependencies??[input]};
  for(let i=0;i<submeshes.length;i++){
    const slot=submeshes[i],source=(mesh.materials??[])[slot.material]??{},name=typeof source==='string'?source:`${path.basename(output,'.sgvg')}-material-${i}`;
    manifest.slotNames.push(name);if(typeof source!=='string')manifest.materials.push({...source,name});
  }
  const dependencyBytes=manifest.dependencies.filter(p=>fs.existsSync(p)).sort().map(p=>fs.readFileSync(p));
  const sourceHash=hash(Buffer.concat([binary,Buffer.from(JSON.stringify(mesh.materials??[])),...dependencyBytes]));
  const settingsHash=hash(Buffer.from(toolHash+';preserve='+keep+(foliage?';foliage':'')+';SGVG1;max128;group6;strict-seams;raw-float32'));
  const manifestFile=output+'.materials.json';
  if(fs.existsSync(output)){
    const fd=fs.openSync(output,'r'),header=Buffer.alloc(256);let read;try{read=fs.readSync(fd,header,0,256,0);}finally{fs.closeSync(fd);}
    if(read===256&&header.subarray(0,8).equals(Buffer.from('SGVG\r\n\x1a\n'))&&header.subarray(152,184).toString('hex')===sourceHash&&header.subarray(184,216).toString('hex')===settingsHash){process.stdout.write(await run(exe,['--validate',output]));fs.writeFileSync(manifestFile,JSON.stringify(manifest,null,2)+'\n');console.log(JSON.stringify({cached:true,output,manifest:manifestFile}));return;}
  }
  const temporary=output+'.tmp-'+process.pid,canonicalFile=path.join(tool,`input-${process.pid}.sgvi`);
  try{
    fs.writeFileSync(canonicalFile,binary);process.stdout.write(await run(exe,[canonicalFile,temporary,sourceHash,settingsHash,keep?'1':foliage?'2':'0']));
    const manifestTemporary=manifestFile+'.tmp-'+process.pid;fs.writeFileSync(manifestTemporary,JSON.stringify(manifest,null,2)+'\n');
    fs.renameSync(temporary,output);fs.renameSync(manifestTemporary,manifestFile);console.log(JSON.stringify({cached:false,output,manifest:manifestFile}));
  }finally{if(fs.existsSync(canonicalFile))fs.unlinkSync(canonicalFile);if(fs.existsSync(temporary))fs.unlinkSync(temporary);}
}
main().catch(error=>{console.error(error.stack??error);process.exitCode=1;});
