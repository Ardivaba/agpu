#!/usr/bin/env node
// Cook only meshes with an authored G# geometry envelope. CPU-only, transactional scene update.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {exportStrips} from '../../../tools/virtual-geometry/export-strips.mjs';

const here=path.dirname(fileURLToPath(import.meta.url)),native=path.resolve(here,'../../..');
const args=process.argv.slice(2);let project=path.resolve(here,'..'),terrain=false;
for(let i=0;i<args.length;i++) {if(args[i]==='--terrain'){terrain=true;continue;}assert(args[i]==='--project'&&args[i+1],'Usage: node virtual-geometry.mjs [--project PATH] [--terrain]');project=path.resolve(args[++i]);}
const readJson=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const relative=p=>path.relative(project,p).replaceAll('\\','/');
const config=readJson(path.join(project,'project.json')),sceneFile=path.resolve(project,config.sgpu.scene);
assert(sceneFile.startsWith(project+path.sep),'Scene must be inside the project.');
const before=fs.readFileSync(sceneFile),scene=JSON.parse(before.toString('utf8').replace(/^\uFEFF/,''));
const selected=new Set(scene.entities.filter(e=>e.components?.some(c=>c.type==='Prop')).map(e=>e.mesh));
// Terrain is opt-in (--terrain): its strip carriers have placeholder positions, so preserve-topology clusters are
// 21-cell row stripes with poor culling, and the clipmap already has its own LOD. Measured on Earth (1600x900):
// selection and ~5000 tiny draws cost ~3.5 ms per frame more than the ordinary terrain draw.
if(terrain){selected.add('planet-ground');selected.add('planet-surface-globe');}
assert(![undefined,'sea','grass','ship'].some(name=>selected.has(name)),'Unsafe virtual-geometry selection.');
const meshes=scene.meshes.filter(mesh=>selected.has(mesh.name)).sort((a,b)=>a.name.localeCompare(b.name));
assert.equal(meshes.length,selected.size,'A selected mesh is missing or duplicated.');
const directory=path.join(project,'models/virtual');fs.mkdirSync(directory,{recursive:true});
const builder=path.join(native,'tools/virtual-geometry/build.mjs');
async function run(argv) {
  return await new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,[builder,...argv],{windowsHide:true,cwd:native,stdio:['ignore','pipe','pipe']});let text='';
    child.stdout.on('data',b=>text+=b);child.stderr.on('data',b=>text+=b);child.on('error',reject);
    child.on('close',code=>code===0?resolve(text):reject(new Error(text||'Geometry cooker exited '+code)));
  });
}
function statistics(bytes) {
  assert(bytes.subarray(0,8).equals(Buffer.from('SGVG\r\n\x1a\n')));
  const pages=bytes.readUInt32LE(48),pageTable=Number(bytes.readBigUInt64LE(96));let pinnedPages=0;
  for(let i=0;i<pages;i++)if(bytes.readUInt32LE(pageTable+i*32+20)&1)pinnedPages++;
  return {groups:bytes.readUInt32LE(40),clusters:bytes.readUInt32LE(44),pages,roots:bytes.readUInt32LE(52),levels:bytes.readUInt32LE(64),bytes:bytes.length,pinnedPages,pinnedBytes:pinnedPages*65536};
}
const records=[];
for(const mesh of meshes) {
  assert(/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(mesh.name),'Unsafe mesh filename: '+mesh.name);
  const preserveTopology=mesh.name==='planet-ground'||mesh.name==='planet-surface-globe';
  const output=path.join(directory,mesh.name+'.sgvg');let input;
  if(preserveTopology) {
    assert.equal(mesh.primitive,'strips','Terrain must retain the authored strip topology.');
    input=path.join(directory,mesh.name+'.source.json');fs.writeFileSync(input,JSON.stringify(exportStrips(mesh)));
  } else {
    assert(mesh.gltf||mesh.obj,'Prop mesh requires an imported GLTF/OBJ: '+mesh.name);
    assert(!mesh.node,'Node-filtered GLTF needs canonical export before cooking: '+mesh.name);
    input=path.resolve(project,mesh.gltf||mesh.obj);assert(fs.existsSync(input),'Missing source asset: '+input);
  }
  const log=await run([input,output,...(preserveTopology?['--preserve-topology']:[])]);
  const bytes=fs.readFileSync(output),stats=statistics(bytes),sidecar=readJson(output+'.materials.json');
  const source={};for(const key of ['gltf','obj','node','primitive','count','levels','size'])if(mesh[key]!==undefined)source[key]=mesh[key];
  const dependencies=[...new Set(sidecar.dependencies)].map(file=>({path:relative(file),sha256:sha(fs.readFileSync(file))})).sort((a,b)=>a.path.localeCompare(b.path));
  records.push({name:mesh.name,source,preserveTopology,dependencies,output:relative(output),sha256:sha(bytes),...stats});
  console.log(JSON.stringify({mesh:mesh.name,...stats,cached:log.includes('"cached":true')}));
}
// Every output has passed the cooker's complete directory/page/schema validation. Recheck source
// dependencies too: an editor/import rebuild during this batch must not commit a mixed scene.
for(const record of records)for(const dep of record.dependencies)assert.equal(sha(fs.readFileSync(path.resolve(project,dep.path))),dep.sha256,'Source changed during cooking: '+dep.path);
assert(before.equals(fs.readFileSync(sceneFile)),'Scene changed during cooking; no virtualGeometry descriptors were written. Rerun the tool.');
for(const mesh of meshes)mesh.virtualGeometry=records.find(record=>record.name===mesh.name).output;
const manifest={schema:1,format:'SGVG1',pageBytes:65536,selection:'Prop components plus planet-ground and planet-surface-globe',
  materialPolicy:'Original source descriptors and scene material overrides retained; SGVG source_submesh maps through existing imported submeshes.',
  meshes:records,totalBytes:records.reduce((sum,r)=>sum+r.bytes,0),totalPages:records.reduce((sum,r)=>sum+r.pages,0),pinnedBytes:records.reduce((sum,r)=>sum+r.pinnedBytes,0)};
const manifestFile=path.join(directory,'manifest.json'),manifestTemp=manifestFile+'.tmp-'+process.pid,sceneTemp=sceneFile+'.tmp-'+process.pid;
fs.writeFileSync(manifestTemp,JSON.stringify(manifest,null,2)+'\n');fs.renameSync(manifestTemp,manifestFile);
const sceneText=JSON.stringify(scene,null,2)+'\n';if(sceneText!==before.toString('utf8')){fs.writeFileSync(sceneTemp,sceneText);fs.renameSync(sceneTemp,sceneFile);}
console.log(JSON.stringify({packaged:true,meshes:records.length,scene:relative(sceneFile),manifest:relative(manifestFile),bytes:manifest.totalBytes,pages:manifest.totalPages,pinnedBytes:manifest.pinnedBytes,gpuLaunched:false}));
