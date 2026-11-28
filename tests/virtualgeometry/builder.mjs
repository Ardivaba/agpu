// CPU-only acceptance tests for the actual offline cooker and hostile/corrupt assets.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { exportStrips } from '../../tools/virtual-geometry/export-strips.mjs';
import { importMesh } from '../../tools/virtual-geometry/import.mjs';
const native=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const out=path.join(native,'tests/out/virtualgeometry/acceptance');fs.mkdirSync(out,{recursive:true});
const cli=path.join(native,'tools/virtual-geometry/build.mjs');
function run(args,ok=true){const r=spawnSync(process.execPath,[cli,...args],{encoding:'utf8',windowsHide:true,maxBuffer:4*1024*1024});assert.equal(r.status===0,ok,r.stdout+r.stderr);return r.stdout+r.stderr;}
function cook(name,mesh){const input=path.join(out,name+'.json'),output=path.join(out,name+'.sgvg');fs.writeFileSync(input,JSON.stringify(mesh));run([input,output]);return {input,output,bytes:fs.readFileSync(output)};}
const offsets=b=>({groups:Number(b.readBigUInt64LE(80)),clusters:Number(b.readBigUInt64LE(88)),pages:Number(b.readBigUInt64LE(96)),roots:Number(b.readBigUInt64LE(104)),refs:Number(b.readBigUInt64LE(112)),nodes:Number(b.readBigUInt64LE(120)),levels:Number(b.readBigUInt64LE(128)),payload:Number(b.readBigUInt64LE(144))});
const u32=(b,p)=>b.readUInt32LE(p);
function inspect(bytes,source){
  const o=offsets(bytes),groupCount=u32(bytes,40),clusterCount=u32(bytes,44),pageCount=u32(bytes,48),rootCount=u32(bytes,52);
  assert.equal(bytes.readBigUInt64LE(72),BigInt(bytes.length));assert.equal(pageCount,groupCount);
  assert.equal(u32(bytes,240),source.vertices.length/8,'source vertex count must include unused vertices');
  const original=Buffer.alloc(source.vertices.length*4);source.vertices.forEach((v,i)=>original.writeFloatLE(v===0?0:v,i*4)); // JSON canonicalizes -0.
  const triangles=new Map(),coarse=new Set(),rootEdges=new Map(),sourceEdges=new Map();
  const edge=(map,material,a,b)=>{const k=material+':'+Math.min(a,b)+','+Math.max(a,b);map.set(k,(map.get(k)??0)+1);};
  const key=(mat,t)=>{const rotations=[t.join(','),[t[1],t[2],t[0]].join(','),[t[2],t[0],t[1]].join(',')];return mat+':'+rotations.sort()[0];};
  for(let i=0;i<clusterCount;i++){
    const c=o.clusters+i*128,owner=u32(bytes,c+32),refined=u32(bytes,c+36),page=u32(bytes,c+40),vo=u32(bytes,c+44),io=u32(bytes,c+48),so=u32(bytes,c+52),vc=u32(bytes,c+56),ic=u32(bytes,c+60),material=u32(bytes,c+64);
    assert.equal(owner,page);assert(vc<=128&&ic<=384);assert.equal(vo%32,0);const pageBase=Number(bytes.readBigUInt64LE(o.pages+page*32));
    const ids=[];for(let j=0;j<vc;j++){const id=u32(bytes,pageBase+so+j*4);ids.push(id);assert.deepEqual(bytes.subarray(pageBase+vo+j*32,pageBase+vo+(j+1)*32),original.subarray(id*32,(id+1)*32),'page changed a source position/attribute, including seam vertices');assert(id>=u32(bytes,c+112)&&id<=u32(bytes,c+116));}
    if(u32(bytes,o.groups+owner*96+24)&1)for(let j=0;j<ic;j+=3){const tri=[0,1,2].map(k=>ids[u32(bytes,pageBase+io+(j+k)*4)]);for(let k=0;k<3;k++)edge(rootEdges,material,tri[k],tri[(k+1)%3]);}
    if(refined!==0xffffffff){coarse.add(owner);assert(u32(bytes,o.groups+refined*96+20)<u32(bytes,o.groups+owner*96+20));}
    else for(let j=0;j<ic;j+=3){const tri=[0,1,2].map(k=>ids[u32(bytes,pageBase+io+(j+k)*4)]),k=key(material,tri);triangles.set(k,(triangles.get(k)??0)+1);}
  }
  const expected=new Map();for(const [slot,s] of source.submeshes.entries())for(let j=s.firstIndex;j<s.firstIndex+s.indexCount;j+=3){const tri=source.indices.slice(j,j+3),k=key(slot,tri);expected.set(k,(expected.get(k)??0)+1);for(let e=0;e<3;e++)edge(sourceEdges,slot,tri[e],tri[(e+1)%3]);}
  assert.deepEqual(triangles,expected,'leaf hierarchy lost/duplicated triangles or changed material identity/winding');
  assert.deepEqual([...rootEdges].filter(([,count])=>count===1).map(([key])=>key).sort(),[...sourceEdges].filter(([,count])=>count===1).map(([key])=>key).sort(),'terminal fallback must preserve the complete original open boundary');
  return {groupCount,clusterCount,rootCount,coarse:coarse.size};
}
function grid(){const vertices=[],parts=[[],[]],size=48;for(let half=0;half<2;half++){const base=vertices.length/8;for(let z=0;z<=size;z++)for(let x=0;x<=size/2;x++){const px=x+half*size/2;vertices.push(px,Math.sin(px*.21)*Math.cos(z*.17),z,0,1,0,x/(size/2)+half*3,z/size);}const row=size/2+1;for(let z=0;z<size;z++)for(let x=0;x<size/2;x++){const a=base+z*row+x;parts[half].push(a,a+row,a+1,a+1,a+row,a+row+1);}}const indices=parts.flat();return {vertices,indices,submeshes:[{firstIndex:0,indexCount:parts[0].length,material:0},{firstIndex:parts[0].length,indexCount:parts[1].length,material:1}],materials:[{color:[1,0,0,1]},{color:[0,0,1,1]}]};}
const mesh=grid(),cooked=cook('seam-material',mesh),stats=inspect(cooked.bytes,mesh);assert(stats.coarse>0,'normal mesh did not produce a simplified hierarchy');
const duplicate=path.join(out,'seam-material-copy.sgvg');run([cooked.input,duplicate]);assert.deepEqual(fs.readFileSync(duplicate),cooked.bytes,'cooking is not byte deterministic');
assert(run([cooked.input,cooked.output]).includes('"cached":true'),'valid cooked asset did not hit cache');
const strips=exportStrips({primitive:'strips',count:400,levels:4,size:[100,40,100]});const kept=cook('strips',strips),keptStats=inspect(kept.bytes,strips);assert.equal(keptStats.coarse,0);assert.equal(keptStats.groupCount,keptStats.rootCount);assert.equal(u32(kept.bytes,20),1);
const forest={vertices:[],indices:[],submeshes:[],materials:[{},{}]};for(let i=0;i<1000;i++){const v=forest.vertices.length/8;forest.vertices.push(i*3,0,0,0,1,0,0,0,i*3+1,0,0,0,1,0,1,0,i*3,0,1,0,1,0,0,1);forest.indices.push(v,v+2,v+1);}const forestPart=forest.indices.length;forest.indices.push(...forest.indices);forest.submeshes=[{firstIndex:0,indexCount:forestPart,material:0},{firstIndex:forestPart,indexCount:forestPart,material:1}];const forestStats=inspect(cook('terminal-forest',forest).bytes,forest);assert(forestStats.rootCount>1,'material-locked irreducible mesh did not preserve a terminal forest');
function reject(name,modify){const bytes=Buffer.from(cooked.bytes);modify(bytes);const file=path.join(out,'bad-'+name+'.sgvg');fs.writeFileSync(file,bytes);run(['--validate',file],false);}
reject('version',b=>b.writeUInt32LE(99,8));reject('offset-overflow',b=>b.writeBigUInt64LE(0xfffffffffffffff0n,80));reject('truncated-header',b=>b.writeBigUInt64LE(BigInt(b.length+4),72));
reject('page-crc',b=>{b[offsets(b).payload+13]^=128;});reject('cyclic-refinement',b=>{const o=offsets(b);b.writeUInt32LE(u32(b,o.clusters+32),o.clusters+36);});
reject('missing-roots',b=>b.writeUInt32LE(0,52));reject('bad-material',b=>b.writeUInt32LE(0xffffffff,offsets(b).clusters+64));reject('nan-error',b=>b.writeFloatLE(NaN,offsets(b).groups+16));
reject('bad-payload-range',b=>b.writeUInt32LE(65536-16,offsets(b).clusters+44));
reject('empty-source-count',b=>b.writeUInt32LE(0,240));reject('small-source-count',b=>b.writeUInt32LE(1,240));
const unused={vertices:[0,0,0,0,1,0,0,0,1,0,0,0,1,0,1,0,0,0,1,0,1,0,0,1,100,100,100,0,1,0,0,0],indices:[0,2,1],submeshes:[{firstIndex:0,indexCount:3,material:0}]};inspect(cook('unused-trailing',unused).bytes,unused);
const invalid={...mesh,indices:[...mesh.indices]};invalid.indices[0]=999999;const invalidFile=path.join(out,'bad-input.json');fs.writeFileSync(invalidFile,JSON.stringify(invalid));run([invalidFile,path.join(out,'bad-input.sgvg')],false);
// Exercise actual glTF binary access, mirror winding, nonuniform transformed normals and materials.
const buf=Buffer.alloc(3*32+6);for(let i=0;i<3;i++){const v=[[0,0,0],[1,0,0],[0,1,0]][i];[...v,Math.SQRT1_2,Math.SQRT1_2,0,i===1?1:0,i===2?1:0].forEach((x,j)=>buf.writeFloatLE(x,i*32+j*4));}for(let i=0;i<3;i++)buf.writeUInt16LE(i,96+i*2);
const gltf={asset:{version:'2.0'},buffers:[{byteLength:buf.length,uri:'data:application/octet-stream;base64,'+buf.toString('base64')}],bufferViews:[{buffer:0,byteOffset:0,byteLength:96,byteStride:32},{buffer:0,byteOffset:96,byteLength:6}],accessors:[{bufferView:0,byteOffset:0,componentType:5126,count:3,type:'VEC3'},{bufferView:0,byteOffset:12,componentType:5126,count:3,type:'VEC3'},{bufferView:0,byteOffset:24,componentType:5126,count:3,type:'VEC2'},{bufferView:1,componentType:5123,count:3,type:'SCALAR'}],materials:[{pbrMetallicRoughness:{baseColorFactor:[.2,.4,.6,1]}}],meshes:[{primitives:[{attributes:{POSITION:0,NORMAL:1,TEXCOORD_0:2},indices:3,material:0}]}],nodes:[{mesh:0,translation:[2,3,4],scale:[-2,3,1],rotation:[0,0,Math.SQRT1_2,Math.SQRT1_2]}],scenes:[{nodes:[0]}],scene:0};
const gltfPath=path.join(out,'import.gltf'),gltfOutput=path.join(out,'import.sgvg');fs.writeFileSync(gltfPath,JSON.stringify(gltf));run([gltfPath,gltfOutput]);const imported=await importMesh(gltfPath,gltfOutput);assert.deepEqual(imported.indices,[0,2,1]);assert(imported.vertices.every(Number.isFinite));assert(Math.abs(imported.vertices[3]+2/Math.sqrt(13))<1e-6&&Math.abs(imported.vertices[4]+3/Math.sqrt(13))<1e-6,'nonuniform mirrored normal transform is incorrect');inspect(fs.readFileSync(gltfOutput),imported);
const manifest=JSON.parse(fs.readFileSync(gltfOutput+'.materials.json'));assert.deepEqual(manifest.materials[0].color,[.2,.4,.6,1]);
// Native source order is the glTF node array, not scene traversal order. The last
// mesh is deliberately absent from the default scene and must still be included.
const ordered=structuredClone(gltf);ordered.nodes=[{mesh:0,translation:[1,0,0]},{children:[0],translation:[10,0,0]},{mesh:0,translation:[20,0,0]}];ordered.scenes=[{nodes:[1]}];
ordered.materials.push({pbrMetallicRoughness:{baseColorFactor:[1,1,0,1]}});ordered.meshes.push({primitives:[{...ordered.meshes[0].primitives[0],material:1}]});ordered.nodes[2].mesh=1;
const orderedPath=path.join(out,'node-order.gltf');fs.writeFileSync(orderedPath,JSON.stringify(ordered));const orderedMesh=await importMesh(orderedPath,path.join(out,'node-order.sgvg'));
assert.deepEqual(orderedMesh.indices,[0,1,2,3,4,5]);assert.deepEqual(orderedMesh.submeshes,[{firstIndex:0,indexCount:3,material:0},{firstIndex:3,indexCount:3,material:1}]);
assert.deepEqual([orderedMesh.vertices[0],orderedMesh.vertices[24]],[11,20],'all nodes must follow native array ordering with inherited transforms');
run([orderedPath,path.join(out,'node-order.sgvg')]);inspect(fs.readFileSync(path.join(out,'node-order.sgvg')),orderedMesh);
console.log(JSON.stringify({passed:true,seamMaterials:stats,preserveTopology:keptStats,terminalForest:forestStats,corruptionCases:11,output:out}));
