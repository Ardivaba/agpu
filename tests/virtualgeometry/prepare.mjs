// Prepare production-cooker GPU acceptance assets; never opens Vulkan.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {exportStrips} from '../../tools/virtual-geometry/export-strips.mjs';
const native=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const at=process.argv.indexOf('--out'),out=path.resolve(at>=0?process.argv[at+1]:path.join(native,'tests/out/virtualgeometry/gpu'));
const assets=path.join(out,'assets');fs.mkdirSync(assets,{recursive:true});
const write=(p,v)=>fs.writeFileSync(p,JSON.stringify(v,null,2)+'\n');
const hash=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
function grid(size,phase){const vertices=[],parts=[[],[]],side=size+1;for(let z=0;z<=size;z++)for(let x=0;x<=size;x++){const px=(x/size-.5)*64,pz=(z/size-.5)*64;const y=Math.sin(px*.24+phase)*Math.cos(pz*.19)*1.3+Math.sin(px*1.7+pz*.6)*.16;const dx=.312*Math.cos(px*.24+phase)*Math.cos(pz*.19)+.272*Math.cos(px*1.7+pz*.6),dz=-.247*Math.sin(px*.24+phase)*Math.sin(pz*.19)+.096*Math.cos(px*1.7+pz*.6),l=Math.hypot(dx,1,dz);vertices.push(px,y,pz,-dx/l,1/l,-dz/l,x/size,z/size);}for(let z=0;z<size;z++)for(let x=0;x<size;x++){const a=z*side+x;parts[x<size/2?0:1].push(a,a+side,a+1,a+1,a+side,a+side+1);}return {vertices,indices:parts.flat(),submeshes:[{firstIndex:0,indexCount:parts[0].length,material:0},{firstIndex:parts[0].length,indexCount:parts[1].length,material:1}],materials:[{color:[.7,.12,.07,1],roughness:.9},{color:[.08,.35,.7,1],roughness:.6}]};}
function glb(mesh,file){const vertices=Buffer.alloc(mesh.vertices.length*4),indices=Buffer.alloc(mesh.indices.length*4);mesh.vertices.forEach((v,i)=>vertices.writeFloatLE(v,i*4));mesh.indices.forEach((v,i)=>indices.writeUInt32LE(v,i*4));const views=[{buffer:0,byteOffset:0,byteLength:vertices.length,byteStride:32},{buffer:0,byteOffset:vertices.length,byteLength:indices.length}],accessors=[{bufferView:0,byteOffset:0,componentType:5126,count:mesh.vertices.length/8,type:'VEC3'},{bufferView:0,byteOffset:12,componentType:5126,count:mesh.vertices.length/8,type:'VEC3'},{bufferView:0,byteOffset:24,componentType:5126,count:mesh.vertices.length/8,type:'VEC2'}];const primitives=mesh.submeshes.map(s=>{const accessor=accessors.length;accessors.push({bufferView:1,byteOffset:s.firstIndex*4,componentType:5125,count:s.indexCount,type:'SCALAR'});return {attributes:{POSITION:0,NORMAL:1,TEXCOORD_0:2},indices:accessor,material:s.material};});const data={asset:{version:'2.0'},buffers:[{byteLength:vertices.length+indices.length}],bufferViews:views,accessors,materials:(mesh.materials?.length?mesh.materials:[{}]).map(m=>({pbrMetallicRoughness:{baseColorFactor:m.color??[1,1,1,1],roughnessFactor:m.roughness??1,metallicFactor:0}})),meshes:[{primitives}],nodes:[{mesh:0}],scenes:[{nodes:[0]}],scene:0};let json=Buffer.from(JSON.stringify(data));json=Buffer.concat([json,Buffer.alloc((4-json.length%4)%4,32)]);const bin=Buffer.concat([vertices,indices]),header=Buffer.alloc(12),jh=Buffer.alloc(8),bh=Buffer.alloc(8);header.writeUInt32LE(0x46546c67);header.writeUInt32LE(2,4);header.writeUInt32LE(28+json.length+bin.length,8);jh.writeUInt32LE(json.length);jh.writeUInt32LE(0x4e4f534a,4);bh.writeUInt32LE(bin.length);bh.writeUInt32LE(0x004e4942,4);fs.writeFileSync(file,Buffer.concat([header,jh,json,bh,bin]));}
function cook(name,mesh){const json=path.join(assets,name+'.json'),geometry=path.join(assets,name+'.sgvg');write(json,mesh);glb(mesh,path.join(assets,name+'.glb'));const result=spawnSync(process.execPath,[path.join(native,'tools/virtual-geometry/build.mjs'),mesh.preserveTopology?json:path.join(assets,name+'.glb'),geometry],{windowsHide:true,encoding:'utf8',maxBuffer:4*1024*1024});assert.equal(result.status,0,result.stdout+result.stderr);const bytes=fs.readFileSync(geometry);return {name,triangles:mesh.indices.length/3,vertices:mesh.vertices.length/8*(mesh.preserveTopology?1:mesh.submeshes.length),pages:bytes.readUInt32LE(48),roots:bytes.readUInt32LE(52),levels:bytes.readUInt32LE(64),sha256:hash(geometry)};}
const dense=cook('dense-a',grid(256,0)),other=cook('dense-b',grid(256,1.2));
const strips=exportStrips({primitive:'strips',count:64*64*2,levels:1,size:[2,2,2]});strips.materials=[{color:[.4,.8,.2,1]}];const procedural=cook('source-index',strips);
assert(dense.pages+other.pages>3*Math.floor(16*1024*1024/86016),'Fixture must exceed minimum streaming budget by at least3x');
assert(dense.roots+other.roots<32,'Dense fixture should leave enough unpinned working space.');
const shade=`using static Sandbox.Gpu.Glsl;
public sealed class FixtureShade : GpuComponent {
 const float CodeLift=0f;
 [Property] public bool Cutout {get;set;}
 [Property] public bool SolidShadow {get;set;}
 [Property] public float Lift {get;set;}
 [Draw(TwoSided=true)] GeometryBounds Bounds(in GeometryBounds input) { var b=input; b.Center += new Vector3(0f,0f,Lift+CodeLift); b.Valid=true; return b; }
 [Draw(TwoSided=true)] VertexOutput Shape(in Vertex v) => Render.Project(v.Position+new Vector3(0f,0f,Lift+CodeLift),v.Normal);
 [Draw(TwoSided=true)] Color Paint(in Surface s) {
  if(Cutout && (!Render.IsShadowPass || !SolidShadow) && fract(s.Uv.x*12f)<0.4f && fract(s.Uv.y*12f)<0.6f) Render.Discard();
  return Lighting.Standard(s);
 }
}
`;
const sourceIndex=`using static Sandbox.Gpu.Glsl;
public sealed class SourceIndexFixture : GpuComponent {
 protected override void OnUpdate(){GameObject.CurvedBounds=true;}
 [Draw(TwoSided=true)] GeometryBounds Bounds(in GeometryBounds input) {
  var b=input; uint first=b.SourceMin/6u,last=b.SourceMax/6u;
  float z0=(float)(first/64u)*0.5f-16f,z1=(float)(last/64u+1u)*0.5f-16f;
  float x0=first/64u==last/64u?(float)(first%64u)*0.5f-16f:-16f;
  float x1=first/64u==last/64u?(float)(last%64u+1u)*0.5f-16f:16f;
  b.Center=WorldPosition+new Vector3(-(z0+z1)*0.5f,-(x0+x1)*0.5f,0f)/0.0254f;
  b.Radius=sqrt((x1-x0)*(x1-x0)+(z1-z0)*(z1-z0))*0.5f/0.0254f+0.01f;
  b.Error=0f;b.Valid=true;return b;
 }
 [Draw(TwoSided=true)] VertexOutput Shape(in Vertex v){
  uint triangle=v.Index/3u,corner=v.Index%3u,cell=triangle/2u;
  float x=(float)(cell%64u),z=(float)(cell/64u);
  if(triangle%2u==0u){if(corner==1u)z+=1f;if(corner==2u)x+=1f;}
  else {if(corner!=1u)x+=1f;if(corner!=0u)z+=1f;}
  var result=Render.Project(WorldPosition+new Vector3(-(z*0.5f-16f),-(x*0.5f-16f),0f)/0.0254f,new Vector3(0f,0f,1f));
  result.Uv=new Vector2(x/64f,z/64f);return result;
 }
 [Draw(TwoSided=true)] Color Paint(in Surface s)=>new Color(0.2f+s.Uv.x*0.5f,0.25f+s.Uv.y*0.5f,0.1f,1f);
}
`;
const occluder=`public sealed class FixtureOccluder : GpuComponent {
 [Property] public bool Hidden {get;set;} = true;
 protected override void OnUpdate(){ GameObject.Visible=!Hidden; }
}
`;
const cases=[{name:'exact',budget:128,error:0},{name:'lod',budget:128,error:1},{name:'budget',budget:16,error:0,two:true,uploads:2},{name:'overflow',budget:128,error:0,capacity:1024,two:true},{name:'source-index',budget:16,error:0,source:true},{name:'alpha',budget:128,error:0,alpha:true},{name:'occlusion',budget:128,error:0,occlusion:true},{name:'lifecycle',budget:128,error:0},{name:'reload-regressions',budget:16,error:0,two:true,uploads:2,ordinaryFirst:true}];
for(const c of cases){const folder=path.join(out,c.name);fs.mkdirSync(path.join(folder,'Code'),{recursive:true});fs.writeFileSync(path.join(folder,'Code/FixtureShade.gs'),shade);fs.writeFileSync(path.join(folder,'Code/SourceIndexFixture.gs'),sourceIndex);fs.writeFileSync(path.join(folder,'Code/FixtureOccluder.gs'),occluder);write(path.join(folder,'project.json'),{renderpass:[],sgpu:{scene:'scene.json',components:'Code',tickRate:60}});const names=c.source?['source-index']:c.two?['dense-a','dense-b']:['dense-a'];const entities=names.map((name,i)=>({id:11+i,name,mesh:name,position:[c.two?(i===0?-48:48):0,c.alpha?3:0,0],castShadows:true,components:[{type:c.source?'SourceIndexFixture':'FixtureShade',Cutout:c.alpha??false}]}));if(c.alpha)entities.push({id:30,mesh:'floor',material:'floor',position:[0,-2,0],castShadows:false});if(c.occlusion)entities.push({id:40,mesh:'occluder',material:'floor',position:[0,20,30],castShadows:false,components:[{type:'FixtureOccluder',Hidden:true}]});const scene={schema:1,camera:{position:[0,80,80],target:[0,0,0],fov:60,near:.1,far:500},virtualGeometry:{memoryMiB:c.budget,uploadPagesPerFrame:c.uploads??256,queueCapacity:c.capacity??262144,drawCapacity:262144,pixelError:c.error},environment:{sky_top:[.03,.04,.05],sky_horizon:[.03,.04,.05],sky_ground:[.03,.04,.05],ambient:[.1,.1,.1],sun:{direction:[-.5,-1,-.3],color:[1,1,1],intensity:2,shadows:true},shadows:{distance:c.budget===16?40:200,bias:.003,normalBias:.003},fog:{density:0},exposure:1},materials:[{name:'floor',color:[.5,.5,.5,1],roughness:1}],meshes:[...names.map(name=>({name,gltf:'../assets/'+name+'.glb',virtualGeometry:'../assets/'+name+'.sgvg'})),{name:'floor',primitive:'plane',size:[100,100]},{name:'occluder',primitive:'box',size:[80,80,4]}],entities};if(c.ordinaryFirst)delete scene.meshes[0].virtualGeometry;write(path.join(folder,'scene.json'),scene);if(c.name==='lifecycle'){const original=fs.readFileSync(path.join(assets,'dense-a.sgvg'));for(const suffix of ['a','b'])fs.writeFileSync(path.join(folder,'reload-'+suffix+'.sgvg'),original);fs.writeFileSync(path.join(folder,'reload-bad.sgvg'),original.subarray(0,64));}c.project=folder;c.expectedTriangles=c.source?procedural.triangles:dense.triangles;c.assets=names;}
const manifest={schema:1,gpuLaunched:false,assets:[dense,other,procedural],cases,qualification:'Prepared CPU assets only. Runtime/GPU assertions have not run. Streaming fixture exceeds physical16MiB pool by at least3x; pinned roots fit.'};write(path.join(out,'plan.json'),manifest);console.log(JSON.stringify({prepared:true,out,assets:manifest.assets,cases:cases.map(c=>c.name),gpuLaunched:false}));
