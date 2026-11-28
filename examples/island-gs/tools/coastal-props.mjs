// Authored coastal meshes from Quaternius's own CC0 Poly Pizza uploads.
// Run: node examples/island-gs/tools/coastal-props.mjs [--palms-only]
// The source metadata and GLBs stay cached beside the prepared assets.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dilateFile } from "./dilate-atlases.mjs";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const repo=path.resolve(root,"../.."),out=path.join(root,"models/coastal"),src=path.join(out,"src");
const ffmpeg=path.join(repo,".toolchain/ffmpeg/bin/ffmpeg.exe");
fs.mkdirSync(src,{recursive:true});
const sources=[
  {id:"VYslw9DEi6",resource:"88fb0209-5e1e-4cb0-9d11-112e6140ab13",sha256:"70275b7159f1790e2997113ce1373a6abc93dd609a2fa778e6edd5c0d4ba2904",kind:"tree",split:true},
  {id:"Eko3cjAMW9",resource:"bb7f786f-2204-4dac-afe8-4d47243a3ac2",sha256:"56c23f93dbab96234d7d77a5bd39234dc56fe7cca4632ecc6ca5d7ae00a3b997",name:"qt_barrel"},
  {id:"AngpV0HxD8",resource:"0ae3f497-8628-4864-b5d4-e81ab14704f8",sha256:"1e018baab333027683c867357180b25f4228b878116ce5a69220161543a2a057",name:"qt_chest"},
  {id:"L4E32Wee6C",resource:"89d5c7b9-0735-4640-913d-87261dfecd32",sha256:"7c3489a6d7f39025dc86278f17ba005a62466061067a385fec88a61f79d03844",name:"qt_log"},
  {id:"ejWQny9Gcz",resource:"c98455e8-6458-44c3-93c5-53f4244497fd",sha256:"313b9a8e77950b447053d0711f807661ce4682ff1a13b2120243bef768072283",name:"qt_anchor"},
  {id:"jnuIFJsXZJ",resource:"49cda8ae-d734-4bc3-9a2f-7ddfa92fb824",sha256:"7d00f3ada1a5fe1b3daa62e52f7d8d87fbdf6c19d8024d0311f2b4c7d8be6801",name:"qt_dock_post"},
  {id:"MBZUZAOWew",resource:"37a007c2-8b27-4092-8b57-4817636d763f",sha256:"0b54ded9b88e9b5d5a858f1a26fc9da8c7285378022f316d8bb3c4df573b3af5",name:"qt_dock"},
  {id:"1Ve8ZBLSB0",resource:"dfa05722-1ede-438a-b578-0b3d97fbebc3",sha256:"b5207b091b690cde27503df22c4f6eec058a1cc410fa110531c1915b6886ce9a",name:"qt_dock_broken"},
  {id:"5Q7qIrfDxA",resource:"fc8d560d-91b5-439c-88bf-4cbddb7eadbb",sha256:"2f3519156ebbd28ab47a3d8600cecfcbbea63cc25eba044effa154b280d87d48",name:"qt_tent"},
  {id:"k1e0cOzi8A",resource:"98f86943-7855-434a-a1b2-81a16f2e4b40",sha256:"2d14eb6c59776a0f43fb3e3158793e2fad59b1360c150fc138e6f8216947462c",name:"qt_bonfire"},
  {id:"Hgf0R8s4Uo",resource:"9c276a46-9174-48ee-9624-3944d5b0d3ef",sha256:"722c09e839edb2a300208cccb324a11f4d93f8946f7270e2daed54df306cc77d",name:"qt_raft"}
];
async function checked(url) {
  let last;
  for(let attempt=0;attempt<3;attempt++) {
    try { const r=await fetch(url,{signal:AbortSignal.timeout(20000)});if(!r.ok)throw new Error(`HTTP ${r.status}`);return r; }
    catch(e) {last=e;console.warn(`Retry ${attempt+1}: ${url}: ${e.message}`);}
  }
  throw last;
}
async function acquire(s) {
  const file=path.join(src,`${s.id}.glb`),metaFile=path.join(src,`${s.id}.json`);
  let meta;
  if(fs.existsSync(metaFile))meta=JSON.parse(fs.readFileSync(metaFile,"utf8"));
  else {meta=await(await checked(`https://poly.pizza/api/model/${s.id}/details`)).json();fs.writeFileSync(metaFile,JSON.stringify(meta,null,2)+"\n");}
  if(meta.Creator?.Username!=="Quaternius"||meta.Licence!=="CC0 1.0"||meta.ResourceID!==s.resource)
    throw new Error(`Source author/license/resource changed for ${s.id}; review before accepting.`);
  if(!fs.existsSync(file)) {
    const data=Buffer.from(await(await checked(`https://static.poly.pizza/${s.resource}.glb`)).arrayBuffer());
    if(data.readUInt32LE(0)!==0x46546c67)throw new Error(`${s.id}: expected a GLB.`);
    fs.writeFileSync(`${file}.part`,data);fs.renameSync(`${file}.part`,file);
  }
  const data=fs.readFileSync(file),jsonLength=data.readUInt32LE(12),g=JSON.parse(data.subarray(20,20+jsonLength));
  const bin=data.subarray(28+jsonLength),sha256=crypto.createHash("sha256").update(data).digest("hex");
  if(sha256!==s.sha256)throw new Error(`${s.id}: source GLB changed; review before updating its pinned SHA-256.`);
  return {g,bins:[bin],meta,sha256};
}

function accessor(g, bins, index) {
  const a = g.accessors[index], bv = g.bufferViews[a.bufferView], bin = bins[bv.buffer || 0];
  const n = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type];
  const bytes = { 5126: 4, 5125: 4, 5123: 2, 5121: 1 }[a.componentType];
  if (!bytes || !n || a.sparse) throw new Error("Unsupported accessor in source glTF.");
  const result = [];
  for (let i = 0; i < a.count; i++) for (let c = 0; c < n; c++) {
    const o = (bv.byteOffset || 0) + (a.byteOffset || 0) + i * (bv.byteStride || n * bytes) + c * bytes;
    let v = a.componentType === 5126 ? bin.readFloatLE(o) : a.componentType === 5125 ? bin.readUInt32LE(o) : a.componentType === 5123 ? bin.readUInt16LE(o) : bin.readUInt8(o);
    if (a.normalized) v /= a.componentType === 5123 ? 65535 : 255;
    result.push(v);
  }
  return result;
}
const I4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
function matrix(n) {
  if (n.matrix) return n.matrix;
  const [x, y, z, w] = n.rotation || [0, 0, 0, 1], [sx, sy, sz] = n.scale || [1, 1, 1], t = n.translation || [0, 0, 0];
  return [(1-2*(y*y+z*z))*sx, 2*(x*y+w*z)*sx, 2*(x*z-w*y)*sx, 0,
    2*(x*y-w*z)*sy, (1-2*(x*x+z*z))*sy, 2*(y*z+w*x)*sy, 0,
    2*(x*z+w*y)*sz, 2*(y*z-w*x)*sz, (1-2*(x*x+y*y))*sz, 0, ...t, 1];
}
function mul(a,b) { const o = Array(16).fill(0); for(let c=0;c<4;c++) for(let r=0;r<4;r++) for(let k=0;k<4;k++) o[c*4+r]+=a[k*4+r]*b[c*4+k]; return o; }
function normalMatrix(m) {
  const a=m[0], b=m[4], c=m[8], d=m[1], e=m[5], f=m[9], g=m[2], h=m[6], i=m[10];
  const det=a*(e*i-f*h)-b*(d*i-f*g)+c*(d*h-e*g);
  if (Math.abs(det)<1e-12) throw new Error("Singular node transform.");
  return [e*i-f*h, f*g-d*i, d*h-e*g, c*h-b*i, a*i-c*g, b*g-a*h, b*f-c*e, c*d-a*f, a*e-b*d].map(v=>v/det);
}
function writeGlb(name, kind, mats, p, n, uv, ix, colors) {
  const min=[Infinity,Infinity,Infinity], max=[-Infinity,-Infinity,-Infinity];
  for(let i=0;i<p.length;i++) { min[i%3]=Math.min(min[i%3],p[i]); max[i%3]=Math.max(max[i%3],p[i]); }
  // The canopy can lean far from its trunk. Its bounding-box centre is not a ground contact or a sway pivot.
  // Find the lowest 5% of the root geometry, preferring solid trunk material for trees, then centre that footprint.
  const candidates=[];
  for(let i=0;i<p.length;i+=3) {
    const slot=Math.floor((uv[i/3*2]+500)/1000);
    if(kind!=="tree" || !mats[slot]?.leaf) candidates.push(i);
  }
  if(!candidates.length) for(let i=0;i<p.length;i+=3) candidates.push(i);
  let groundY=Infinity;
  for(const i of candidates) groundY=Math.min(groundY,p[i+1]);
  const band=Math.max((max[1]-groundY)*0.05,1e-5), lower=candidates.filter(i=>p[i+1]<=groundY+band);
  const rootMin=[Infinity,Infinity],rootMax=[-Infinity,-Infinity];
  for(const i of lower) for(let c=0;c<2;c++) {const v=p[i+c*2];rootMin[c]=Math.min(rootMin[c],v);rootMax[c]=Math.max(rootMax[c],v);}
  const centre=kind==="rock"?[(min[0]+max[0])/2,min[1],(min[2]+max[2])/2]:[(rootMin[0]+rootMax[0])/2,groundY,(rootMin[1]+rootMax[1])/2];
  let rootRadius=0,footprintRadius=0;
  for(const i of lower) rootRadius=Math.max(rootRadius,Math.hypot(p[i]-centre[0],p[i+2]-centre[2]));
  for(let i=0;i<p.length;i+=3) footprintRadius=Math.max(footprintRadius,Math.hypot(p[i]-centre[0],p[i+2]-centre[2]));
  for(let i=0;i<p.length;i++) p[i]-=centre[i%3];
  for(let c=0;c<3;c++) { min[c]-=centre[c]; max[c]-=centre[c]; }
  const data=[new Float32Array(p),new Float32Array(n),new Float32Array(uv),new Uint32Array(ix),new Float32Array(colors)].map(a=>Buffer.from(a.buffer));
  let offset=0; const views=data.map((b,i)=>{const v={buffer:0,byteOffset:offset,byteLength:b.length,target:i===3?34963:34962};offset+=b.length;return v;});
  const g={asset:{version:"2.0",generator:"island-gs coastal-props.mjs; original assets Quaternius"},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],
    meshes:[{primitives:[{attributes:{POSITION:0,NORMAL:1,TEXCOORD_0:2,COLOR_0:4},indices:3,material:0}]}],
    materials:[{doubleSided:true,pbrMetallicRoughness:{metallicFactor:0,roughnessFactor:0.85}}],buffers:[{byteLength:offset}],bufferViews:views,
    accessors:[{bufferView:0,componentType:5126,count:p.length/3,type:"VEC3",min,max},{bufferView:1,componentType:5126,count:n.length/3,type:"VEC3"},
      {bufferView:2,componentType:5126,count:uv.length/2,type:"VEC2"},{bufferView:3,componentType:5125,count:ix.length,type:"SCALAR"},
      {bufferView:4,componentType:5126,count:colors.length/4,type:"VEC4"}]};
  let json=Buffer.from(JSON.stringify(g)); json=Buffer.concat([json,Buffer.alloc((4-json.length%4)%4,32)]);
  const bin=Buffer.concat(data), header=Buffer.alloc(12), jc=Buffer.alloc(8), bc=Buffer.alloc(8);
  header.writeUInt32LE(0x46546c67);header.writeUInt32LE(2,4);header.writeUInt32LE(28+json.length+bin.length,8);
  jc.writeUInt32LE(json.length);jc.writeUInt32LE(0x4e4f534a,4);bc.writeUInt32LE(bin.length);bc.writeUInt32LE(0x004e4942,4);
  fs.writeFileSync(path.join(out,`${name}.glb`),Buffer.concat([header,jc,json,bc,bin]));
  return {min,max,tris:ix.length/3,rootRadius,footprintRadius,sourcePivot:centre};
}

const T = 1024;
const decoded = new Map();
function pixels(file, fallback) {
  if (!file) { const b=Buffer.alloc(T*T*4); for(let i=0;i<b.length;i+=4) for(let c=0;c<4;c++) b[i+c]=fallback[c]; return b; }
  if (!decoded.has(file)) decoded.set(file, execFileSync(ffmpeg,["-v","error","-i",file,"-vf",`scale=${T}:${T}:flags=lanczos`,"-f","rawvideo","-pix_fmt","rgba","pipe:1"],{maxBuffer:T*T*4+1024}));
  return decoded.get(file);
}
function png(file, data, size) {
  execFileSync(ffmpeg,["-y","-v","error","-f","rawvideo","-pixel_format","rgba","-video_size",`${size}x${size}`,"-i","pipe:0","-frames:v","1",file],{input:data,maxBuffer:1024*1024});
}
const linear = x => x <= 0.04045 ? x/12.92 : ((x+0.055)/1.055)**2.4;
const srgb = x => x <= 0.0031308 ? x*12.92 : 1.055*x**(1/2.4)-0.055;
function atlas(set, mats) {
  const size=mats.length>1?T*2:T, albedo=Buffer.alloc(size*size*4), packed=Buffer.alloc(size*size*4);
  for(let slot=0;slot<mats.length;slot++) {
    const m=mats[slot], a=pixels(m.diff,[255,255,255,255]), n=pixels(m.normal,[128,128,255,255]);
    const arm=pixels(m.arm,[255,255,0,255]), ao=pixels(m.ao,[255,255,255,255]);
    for(let y=0;y<T;y++) for(let x=0;x<T;x++) {
      const i=(y*T+x)*4, j=((y+Math.floor(slot/2)*T)*size+x+(slot%2)*T)*4;
      for(let c=0;c<3;c++) albedo[j+c]=Math.round(Math.min(1,Math.max(0,srgb(linear(a[i+c]/255)*m.factor[c])))*255);
      albedo[j+3]=Math.round(a[i+3]*m.factor[3]);
      packed[j]=Math.round(128+(n[i]-128)*m.normalScale); packed[j+1]=Math.round(128+(n[i+1]-128)*m.normalScale);
      packed[j+2]=Math.round(arm[i+1]*m.roughness); packed[j+3]=Math.round(255+(ao[i]-255)*m.aoStrength);
    }
  }
  png(path.join(out,`${set}_albedo.png`),albedo,size); dilateFile(path.join(out,`${set}_albedo.png`)); png(path.join(out,`${set}_normal.png`),packed,size);
}


const groups=new Map(),catalog={},evidence=[];
for(const s of sources.filter(s=>!process.argv.includes("--palms-only")||s.split)) {
  const {g,bins,meta,sha256}=await acquire(s);
  const imagePaths=(g.images||[]).map(image=>{
    if(image.bufferView===undefined)throw new Error("Expected self-contained source images.");
    const bv=g.bufferViews[image.bufferView],data=bins[bv.buffer||0].subarray(bv.byteOffset||0,(bv.byteOffset||0)+bv.byteLength);
    const file=path.join(src,`image_${crypto.createHash("sha256").update(data).digest("hex").slice(0,16)}.png`);
    if(!fs.existsSync(file))fs.writeFileSync(file,data);return file;
  });
  const texture=t=>t?imagePaths[g.textures[t.index].source]:null;
  const mats=g.materials.map(m=>{
    const p=m.pbrMetallicRoughness||{},leaf=/leav|frond/i.test(m.name);
    return {name:m.name,diff:texture(p.baseColorTexture),normal:texture(m.normalTexture),arm:texture(p.metallicRoughnessTexture),ao:texture(m.occlusionTexture),
      factor:p.baseColorFactor||[1,1,1,1],roughness:leaf?0.88:Math.max(p.roughnessFactor??0.85,0.82),normalScale:m.normalTexture?.scale??1,aoStrength:m.occlusionTexture?.strength??1,
      leaf,cutoff:m.alphaMode==="MASK"?(m.alphaCutoff??0.5):leaf?0.35:0,xf:p.baseColorTexture?.extensions?.KHR_texture_transform};
  });
  if(mats.length>4)throw new Error("Source exceeds Prop's four-material limit.");
  const signature=JSON.stringify(mats.map(m=>({...m,diff:m.diff&&path.basename(m.diff),normal:m.normal&&path.basename(m.normal),arm:m.arm&&path.basename(m.arm),ao:m.ao&&path.basename(m.ao)})));
  let set=groups.get(signature);
  if(!set){set=`coastal_${crypto.createHash("sha256").update(signature).digest("hex").slice(0,10)}`;groups.set(signature,set);atlas(set,mats);}
  const nodes=s.split?g.nodes.map((n,i)=>n.mesh!==undefined?i:-1).filter(i=>i>=0):[null];
  for(const selectedNode of nodes) {
    const pos=[],nrm=[],uv=[],ix=[],colors=[];
    function walk(ni,parent,include) {
      const node=g.nodes[ni],M=mul(parent,matrix(node));include ||= selectedNode===null||selectedNode===ni;
      if(include&&node.mesh!==undefined) {
        const nm=normalMatrix(M);
        for(const prim of g.meshes[node.mesh].primitives) {
          if(prim.mode!==undefined&&prim.mode!==4)throw new Error("Only triangle meshes are supported.");
          const P=accessor(g,bins,prim.attributes.POSITION),N=accessor(g,bins,prim.attributes.NORMAL);
          const U=prim.attributes.TEXCOORD_0===undefined?null:accessor(g,bins,prim.attributes.TEXCOORD_0);
          const C=prim.attributes.COLOR_0===undefined?null:accessor(g,bins,prim.attributes.COLOR_0),cs=C?C.length/(P.length/3):0;
          const indices=prim.indices===undefined?Array.from({length:P.length/3},(_,i)=>i):accessor(g,bins,prim.indices),slot=prim.material??0,m=mats[slot],base=pos.length/3;
          for(let i=0;i<P.length/3;i++) {
            const x=P[i*3],y=P[i*3+1],z=P[i*3+2];
            pos.push(M[0]*x+M[4]*y+M[8]*z+M[12],M[1]*x+M[5]*y+M[9]*z+M[13],M[2]*x+M[6]*y+M[10]*z+M[14]);
            const nx=nm[0]*N[i*3]+nm[1]*N[i*3+1]+nm[2]*N[i*3+2],ny=nm[3]*N[i*3]+nm[4]*N[i*3+1]+nm[5]*N[i*3+2],nz=nm[6]*N[i*3]+nm[7]*N[i*3+1]+nm[8]*N[i*3+2],l=Math.hypot(nx,ny,nz)||1;
            nrm.push(nx/l,ny/l,nz/l);colors.push(C?C[i*cs]:1,C?C[i*cs+1]:1,C?C[i*cs+2]:1,C&&cs===4?C[i*cs+3]:1);
            let u=U?U[i*2]:0,v=U?U[i*2+1]:0;
            if(m.xf){const sc=m.xf.scale||[1,1],o=m.xf.offset||[0,0],a=m.xf.rotation||0,xx=u*sc[0],yy=v*sc[1];u=xx*Math.cos(a)-yy*Math.sin(a)+o[0];v=xx*Math.sin(a)+yy*Math.cos(a)+o[1];}
            uv.push(u+1000*slot,v);
          }
          for(const i of indices)ix.push(i+base);
        }
      }
      for(const child of node.children||[])walk(child,M,include);
    }
    for(const ni of g.scenes[g.scene||0].nodes)walk(ni,I4,false);
    const name=s.split?`qt_palm_${g.nodes[selectedNode].name.match(/\d+$/)[0]}`:s.name,kind=s.kind||"prop";
    const bounds=writeGlb(name,kind,mats,pos,nrm,uv,ix,colors);
    catalog[name]={set,kind,...bounds,multi:mats.length>1,slots:mats.map(m=>m.name),leafMaterials:mats.reduce((mask,m,i)=>mask|(m.leaf?1<<i:0),0),alphaCutoff:Math.max(...mats.map(m=>m.cutoff),0.2),
      mesh:`models/coastal/${name}.glb`,albedo:`models/coastal/${set}_albedo.png`,normal:`models/coastal/${set}_normal.png`,original:s.split?g.nodes[selectedNode].name:meta.Title,source:`https://poly.pizza/m/${s.id}`};
    console.log(`${name}: ${bounds.tris} triangles, ${(bounds.max[1]-bounds.min[1]).toFixed(2)}m high, root radius ${bounds.rootRadius.toFixed(2)}m`);
  }
  evidence.push({id:s.id,title:meta.Title,source:`https://poly.pizza/m/${s.id}`,creator:meta.Creator.Username,licence:meta.Licence,resource:s.resource,sha256});
}
// Replace the catalog only after every selected source is prepared successfully.
fs.writeFileSync(path.join(out,"props.json.part"),JSON.stringify(catalog,null,2)+"\n");
fs.renameSync(path.join(out,"props.json.part"),path.join(out,"props.json"));
const provenance={creator:"Quaternius",sources:evidence,
  officialPacks:["https://quaternius.com/packs/ultimatestylizednature.html","https://quaternius.com/packs/piratekit.html"],
  licence:"Creator's own Poly Pizza uploads explicitly identify CC0 1.0. Official pack pages also state CC0. This preparation uses only those individual CC0 uploads, preserving their metadata in src. The creator's separate general license page currently states QAL v1.0; it does not match the individual upload labels.",
  conversion:"Five authored textured palms split into individual meshes. Node transforms baked, root pivot from the bottom 5% of solid trunk vertices. Other props use their bottom contact footprint. Material factors applied in linear light; normal RG, roughness B, AO A (default 1); material slot in U + 1000 * slot; original COLOR_0 retained. Leaf BLEND is converted to alpha-tested coverage at 0.35 for the opaque island renderer.",
  assets:Object.keys(catalog).length,textureSets:groups.size};
for(const file of [path.join(out,"source.json"),path.join(root,"tools/coastal-assets.json")])fs.writeFileSync(file,JSON.stringify(provenance,null,2)+"\n");
console.log(`Prepared ${provenance.assets} coastal assets in ${groups.size} texture sets.`);
