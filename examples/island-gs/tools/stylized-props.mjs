// Prepare the free Quaternius Stylized Nature MegaKit for Prop.gs.
// Run: node examples/island-gs/tools/stylized-props.mjs
// Downloads only the free Standard edition from the author's official itch.io page.
// Original files and license evidence stay in models/stylized/src; scans are untouched.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dilateFile } from "./dilate-atlases.mjs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repo = path.resolve(root, "../..");
const out = path.join(root, "models/stylized"), src = path.join(out, "src");
const ffmpeg = path.join(repo, ".toolchain/ffmpeg/bin/ffmpeg.exe");
const page = "https://quaternius.itch.io/stylized-nature-megakit";
const archive = path.join(src, "quaternius-standard.zip"), pack = path.join(src, "pack");
const archiveSha256 = "298f6732b872e4cf7b30e6e7abf9641c7f6dc6b326df37ac089533ed7e3d58c9";
fs.mkdirSync(src, { recursive: true });

async function checked(url, options) {
  const r = await fetch(url, options);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r;
}
async function acquire() {
  if (!fs.existsSync(archive) || fs.statSync(archive).size < 1000000) {
    const r = await checked(page);
    const cookie = r.headers.getSetCookie().map(s => s.split(";")[0]).join("; ");
    const html = await r.text(), csrf = /name="csrf_token" value="([^"]+)"/.exec(html)?.[1];
    if (!csrf) throw new Error("The official download page changed: no CSRF token.");
    const headers = { Cookie: cookie, "Content-Type": "application/x-www-form-urlencoded" };
    // The free upload ID is listed on the author's Standard-edition download page.
    const download = await (await checked(`${page}/file/11055123`, {
      method: "POST", headers, body: new URLSearchParams({ csrf_token: csrf })
    })).json();
    if (!download.url) throw new Error("No free Standard-edition URL returned.");
    const file = await checked(download.url);
    await pipeline(Readable.fromWeb(file.body), fs.createWriteStream(`${archive}.part`));
    fs.renameSync(`${archive}.part`, archive);
  }
  const actual = crypto.createHash("sha256").update(fs.readFileSync(archive)).digest("hex");
  if (actual !== archiveSha256) throw new Error("The source archive changed. Review its content and license before updating the pinned SHA-256.");
  if (!fs.existsSync(pack)) {
    const quote = s => `'${s.replaceAll("'", "''")}'`;
    execFileSync("powershell", ["-NoProfile", "-Command", `Expand-Archive -LiteralPath ${quote(archive)} -DestinationPath ${quote(pack)}`]);
  }
  for (const [name, url] of [["official-pack.html", "https://quaternius.com/packs/stylizednaturemegakit.html"],
    ["official-license.html", "https://quaternius.com/license.html"], ["official-itch.html", page]]) {
    if (!fs.existsSync(path.join(src, name))) fs.writeFileSync(path.join(src, name), await (await checked(url)).text());
  }
}
function files(dir) { return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(path.join(dir, e.name)) : [path.join(dir, e.name)]); }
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
  const g={asset:{version:"2.0",generator:"island-gs stylized-props.mjs; original assets Quaternius"},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],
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

await acquire();
const selected = /^(CommonTree_[1-5]|TwistedTree_[1-5]|Rock_Medium_[1-3]|Pebble_Round_[1-3]|Fern_1|Plant_[17](?:_Big)?|Bush_Common(?:_Flowers)?|Flower_[34]_Group|Grass_Wispy_(?:Short|Tall)|Grass_Common_(?:Short|Tall)|Clover_[12]|Pine_[1-5]|DeadTree_[1-5])$/;
const groups=new Map(), catalog={};
for(const file of files(path.join(pack,"glTF")).filter(f=>f.endsWith(".gltf")&&selected.test(path.basename(f,".gltf"))).sort()) {
  const g=JSON.parse(fs.readFileSync(file,"utf8")), dir=path.dirname(file);
  const bins=g.buffers.map(b=>fs.readFileSync(path.join(dir,b.uri)));
  const texture=ti=>ti?path.join(dir,g.images[g.textures[ti.index].source].uri):null;
  const mats=g.materials.map(m=>{
    const p=m.pbrMetallicRoughness||{};
    return {name:m.name, diff:texture(p.baseColorTexture), normal:texture(m.normalTexture), arm:texture(p.metallicRoughnessTexture), ao:texture(m.occlusionTexture),
      factor:p.baseColorFactor||[1,1,1,1],roughness:p.roughnessFactor??1,normalScale:m.normalTexture?.scale??1,aoStrength:m.occlusionTexture?.strength??1,
      leaf:/leav|flower|grass/i.test(m.name),cutoff:m.alphaMode==="MASK"?(m.alphaCutoff??0.5):0,xf:p.baseColorTexture?.extensions?.KHR_texture_transform};
  });
  if(mats.length>4) throw new Error(`${file}: more than four materials cannot fit Prop's atlas.`);
  // Deduplicate identical material combinations across variants: descriptor slots are a finite resource.
  const signature=JSON.stringify(mats.map(m=>({...m,diff:m.diff&&path.basename(m.diff),normal:m.normal&&path.basename(m.normal),arm:m.arm&&path.basename(m.arm),ao:m.ao&&path.basename(m.ao)})));
  let set=groups.get(signature);
  if(!set) { set=`nature_${crypto.createHash("sha256").update(signature).digest("hex").slice(0,10)}`;groups.set(signature,set);atlas(set,mats); }
  const pos=[],nrm=[],uv=[],ix=[],colors=[];
  function walk(ni,parent) {
    const node=g.nodes[ni], M=mul(parent,matrix(node));
    if(node.mesh!==undefined) {
      const nm=normalMatrix(M);
      for(const prim of g.meshes[node.mesh].primitives) {
        if(prim.mode!==undefined&&prim.mode!==4) throw new Error("Only triangle primitives are supported.");
        const P=accessor(g,bins,prim.attributes.POSITION),N=accessor(g,bins,prim.attributes.NORMAL),U=accessor(g,bins,prim.attributes.TEXCOORD_0);
        const C=prim.attributes.COLOR_0===undefined?null:accessor(g,bins,prim.attributes.COLOR_0);
        const colorSize=C?C.length/(P.length/3):0;
        const indices=prim.indices===undefined?Array.from({length:P.length/3},(_,i)=>i):accessor(g,bins,prim.indices);
        const slot=prim.material??0,m=mats[slot],base=pos.length/3;
        for(let i=0;i<P.length/3;i++) {
          const x=P[i*3],y=P[i*3+1],z=P[i*3+2];
          pos.push(M[0]*x+M[4]*y+M[8]*z+M[12],M[1]*x+M[5]*y+M[9]*z+M[13],M[2]*x+M[6]*y+M[10]*z+M[14]);
          const nx=nm[0]*N[i*3]+nm[1]*N[i*3+1]+nm[2]*N[i*3+2],ny=nm[3]*N[i*3]+nm[4]*N[i*3+1]+nm[5]*N[i*3+2],nz=nm[6]*N[i*3]+nm[7]*N[i*3+1]+nm[8]*N[i*3+2],l=Math.hypot(nx,ny,nz)||1;
          nrm.push(nx/l,ny/l,nz/l);
          colors.push(C?C[i*colorSize]:1,C?C[i*colorSize+1]:1,C?C[i*colorSize+2]:1,C&&colorSize===4?C[i*colorSize+3]:1);
          let u=U[i*2],v=U[i*2+1];
          if(m.xf) {const s=m.xf.scale||[1,1],o=m.xf.offset||[0,0],a=m.xf.rotation||0,xx=u*s[0],yy=v*s[1];u=xx*Math.cos(a)-yy*Math.sin(a)+o[0];v=xx*Math.sin(a)+yy*Math.cos(a)+o[1];}
          uv.push(u+1000*slot,v);
        }
        ix.push(...indices.map(i=>i+base));
      }
    }
    for(const child of node.children||[]) walk(child,M);
  }
  for(const ni of g.scenes[g.scene||0].nodes) walk(ni,I4);
  const original=path.basename(file,".gltf"),name=`qt_${original.toLowerCase()}`;
  const kind=/Tree/.test(original)?"tree":/Rock|Pebble/.test(original)?"rock":"plant";
  const bounds=writeGlb(name,kind,mats,pos,nrm,uv,ix,colors);
  catalog[name]={set,kind,...bounds,multi:mats.length>1,slots:mats.map(m=>m.name),leafMaterials:mats.reduce((mask,m,i)=>mask|(m.leaf?(1<<i):0),0),
    alphaCutoff:Math.max(...mats.map(m=>m.cutoff),0.2),mesh:`models/stylized/${name}.glb`,albedo:`models/stylized/${set}_albedo.png`,normal:`models/stylized/${set}_normal.png`,original};
  console.log(`${name}: ${bounds.tris} triangles, ${bounds.max[1].toFixed(2)}m, leaf mask ${catalog[name].leafMaterials}`);
}
fs.writeFileSync(path.join(out,"props.json"),JSON.stringify(catalog,null,2)+"\n");
fs.copyFileSync(path.join(pack,"License_Standard.txt"),path.join(out,"License_Standard.txt"));
const provenance={creator:"Quaternius",pack:"Stylized Nature MegaKit Standard",source:page,officialPack:"https://quaternius.com/packs/stylizednaturemegakit.html",
  officialGeneralLicense:"https://quaternius.com/license.html",archiveSha256,
  bundledLicense:"License_Standard.txt explicitly states CC0 1.0 Universal. Pack and itch product pages also state CC0. General license page retrieved alongside this download states QAL v1.0, updated 2026-08-28. Original evidence retained under src/.",
  conversion:"Authored mesh detail and vertex colors preserved; transforms baked; tree/plant origins centered on the bottom 5% of their root geometry (trees prefer solid trunk materials), rocks centered on the ground plane; root and full footprint radii recorded; glTF base-color factors applied in linear light; normal RG, roughness B, AO A packed for Prop.gs; material UV slot encoded as u + 1000 * slot.",
  limitation:"The native glTF loader currently ignores COLOR_0. Authored vertex AO remains in the GLBs for future support; absent texture AO defaults to 1.",
  assets:Object.keys(catalog).length,textureSets:groups.size};
fs.writeFileSync(path.join(out,"source.json"),JSON.stringify(provenance,null,2)+"\n");
// Keep provenance alongside the reproducible tool even though generated model binaries are git-ignored.
fs.writeFileSync(path.join(root,"tools/stylized-assets.json"),JSON.stringify(provenance,null,2)+"\n");
fs.mkdirSync(path.join(root,"tools/licenses"),{recursive:true});
fs.copyFileSync(path.join(pack,"License_Standard.txt"),path.join(root,"tools/licenses/quaternius-standard.txt"));
console.log(`Prepared ${provenance.assets} assets in ${groups.size} shared texture sets. Catalog: ${path.join(out,"props.json")}`);
