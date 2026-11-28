// Import a curated Tidewatch kit and the biome vegetation (docs/biomes.md) from the user's locally owned Synty source packs.
// Run: node examples/island-gs/tools/synty-props.mjs [--source-dir <Downloads>] [--only <catalog_key>] [--only-vegetation]
// --only and --only-vegetation update their entries in the existing catalog and keep every other entry.
// Original packs are read in place. All proprietary geometry, textures, and conversion caches stay in ignored models/synty.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { dilateFile } from "./dilate-atlases.mjs";
import { fileURLToPath } from "node:url";

const here=path.dirname(fileURLToPath(import.meta.url)),root=path.resolve(here,".."),repo=path.resolve(root,"../..");
const option=name=>{const i=process.argv.indexOf(name);return i<0?null:process.argv[i+1];};
const source=path.resolve(option("--source-dir")||process.env.SYNTY_SOURCE_DIR||path.join(os.homedir(),"Downloads"));
const out=path.join(root,"models/synty"),cache=path.join(out,".tools"),raw=path.join(out,".cache");
const ffmpeg=process.env.FFMPEG||path.join(repo,".toolchain/ffmpeg/bin/ffmpeg.exe");
const zig=process.env.ZIG||path.join(repo,".toolchain/zig/zig.exe");
const packs={
 realm:{folder:"POLYGON_Pirate_Realm_SourceFiles_v2",list:"MaterialList_PolygonPirateRealm.txt",page:"https://syntystore.com/products/polygon-pirate-realm"},
 isles:{folder:"POLYGON_Pirate_Isles_Map_SourceFiles_v1",list:"MaterialList_PolygonMapsPirateIsles.txt",page:"https://syntystore.com/products/polygon-pirate-isles-map"},
 pirate:{folder:"POLYGON_Pirate_Pack_SourceFiles_v5",list:"MaterialList_PolygonPirates.txt",page:"https://syntystore.com/products/polygon-pirate-pack"},
 // Biome packs (docs/biomes.md). Nature Biomes ship a core and a biome material list. `alias` maps the Unity texture names
 // the material lists use to the files the source packs actually ship.
 am:{folder:"POLYGON_NatureBiomes_AlpineMountain_SourceFiles_v3",list:["MaterialList_PNB_Alpine_Mountain.txt","MaterialList_PNB_Core.txt"]},
 ad:{folder:"POLYGON_NatureBiomes_AridDesert_SourceFiles_v3",list:["MaterialList_PNB_Arid_Desert.txt","MaterialList_PNB_Core.txt"]},
 sw:{folder:"POLYGON_NatureBiomes_SwampMarshland_SourceFiles_v4",list:["MaterialList_PNB_Swamp_Marshland.txt","MaterialList_PNB_Core.txt"]},
 adv:{folder:"POLYGON_Adventure_Pack_SourceFiles_v6",list:"MaterialList_PolygonAdventure.txt",alias:{"polyadventure_01.png":"PolyAdventureTexture_01.png"}},
 em:{folder:"POLYGON_AncientEmpire_SourceFiles_v4",list:"MaterialList_PolygonAncientEmpire.txt",
  alias:{"polygonancientempire_01_a.png":"PolygonAncientWorlds_Texture_01_A.png","polygonancientempire_01_normals.png":"PolygonAncientWorlds_Normal_01.png"}}
};
const selected=[
 ["realm_rowboat","realm","SM_Veh_Rowboat_01"], ["realm_oar","realm","SM_Prop_Rowboat_Oar_01"],
 ["realm_barrel_01","realm","SM_Prop_Barrel_01"], ["realm_barrel_02","realm","SM_Prop_Barrel_02"], ["realm_barrel_03","realm","SM_Prop_Barrel_03"],
 ["realm_crate_03","realm","SM_Prop_Crate_03"], ["realm_crate_04","realm","SM_Prop_Crate_04"], ["realm_chest_02","realm","SM_Prop_Treasure_Chest_02"],
 ["realm_anchor","realm","SM_Prop_Anchor_01"], ["realm_anchor_laid","realm","SM_Prop_Anchor_01",{preRotation:[90,0,0]}], ["realm_ropes","realm","SM_Prop_Ropes_01"], ["realm_lantern","realm","SM_Prop_Lantern_01"],
 ["isles_message_bottle","isles","SM_Prop_Bottle_Message_01"], ["isles_message_bottle_laid","isles","SM_Prop_Bottle_Message_01",{preRotation:[0,0,90]}], ["isles_vase_02","isles","SM_Prop_Vase_02"], ["isles_harpoon_crate","isles","SM_Prop_Harpoon_Crate_01"],
 ["pirate_fishing_crate","pirate","SM_Prop_Fishing_Crate_01"], ["pirate_wood_plank","pirate","SM_Prop_WoodPlank_01"]
];
// Vegetation for VegetationField / FieldInstances (docs/biomes.md): one flattened primitive per mesh, anchored at its trunk base,
// all meshes of a pack sharing one texture set (2 GPU textures). `leaf` tells leaf triangles from trunk ones:
//  "vertex":  Synty Nature Biomes tree shader. COLOR_0.b = 1 marks leaf cards (they sample the slot's _Leaf_Texture),
//             COLOR_0.b = 0 trunk and branches (the _Trunk_Texture palette).
//  "palette": all-palette trees (Adventure, Ancient Empire): triangles on a green palette swatch are foliage.
//  "none":    no foliage.
// `solidCards: true`: the alpha cards are not foliage (bramble twigs, cactus spines): cut out, but shaded as wood/body, not as leaves.
const vegetation=[
 ["am_pine_01","am","SM_Env_Pine_01",{kind:"tree",leaf:"vertex"}], ["am_pine_02","am","SM_Env_Pine_02",{kind:"tree",leaf:"vertex"}],
 ["adv_birch_02","adv","SM_Env_TreeBirch_02",{kind:"tree",leaf:"palette"}],
 ["adv_pine_snow_03","adv","SM_Env_TreePine_03_Snow",{kind:"tree",leaf:"palette"}], ["adv_pine_snow_01","adv","SM_Env_TreePine_01_Snow",{kind:"tree",leaf:"palette"}],
 ["sw_mangrove_01","sw","SM_Env_Tree_Mangrove_01",{kind:"tree",leaf:"vertex"}], ["sw_swamp_04","sw","SM_Env_Tree_Swamp_04",{kind:"tree",leaf:"vertex"}],
 ["ad_dead_01","ad","SM_Env_Tree_Dead_01",{kind:"tree",leaf:"none"}],
 ["ad_cactus_03","ad","SM_Env_Cactus_03",{kind:"plant",leaf:"vertex",solidCards:true}], ["ad_cactus_01","ad","SM_Env_Cactus_01",{kind:"plant",leaf:"vertex",solidCards:true}],
 ["ad_bramble_01","ad","SM_Env_Bush_Bramble_01",{kind:"plant",leaf:"vertex",solidCards:true}],
 ["em_cypress_02","em","SM_Env_Tree_Thin_02",{kind:"tree",leaf:"palette"}]
];
// Pinned upstream ufbx, MIT license, compiled locally; never executes or modifies any asset pack code.
const UFBX="26a482ae66871d7de36eb722aa060bce95bce274";
const downloads={"ufbx.h":"f787be529af577efc04f3e3e735844a08556718dbb613d1211c2b313d72895dc","ufbx.c":"4a956c26a708e40d82ecb0aeaee54da709d5ba7c144c9642174970059bda7e1d","LICENSE":"0dd48ebadf52273c736256325c8f078c03c8bb4facee22a4122de0ad3f615391"};
const EXTRACT_SOURCE = String.raw`#include "ufbx.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
static void string(ufbx_string s) { putchar('"'); for(size_t i=0;i<s.length;i++){unsigned char c=s.data[i]; if(c=='"'||c=='\\'){putchar('\\');putchar(c);}else if(c<32)printf("\\u%04x",c);else putchar(c);}putchar('"'); }
static void texture(ufbx_texture *t) { if(t&&t->file_textures.count)t=t->file_textures.data[0]; if(t)string(t->filename);else printf("\"\""); }
static int skip(ufbx_node *n) { for(;n;n=n->parent){const char*s=n->name.data;if(strstr(s,"_LOD1")||strstr(s,"_LOD2")||strstr(s,"_LOD3")||strstr(s,"_LOD4")||strstr(s,"Collision")||strstr(s,"UCX_")||strstr(s,"UBX_"))return 1;}return 0; }
int main(int argc,char **argv) {
 if(argc!=2)return 2;
 ufbx_load_opts opts={0};opts.target_axes=ufbx_axes_right_handed_y_up;opts.target_unit_meters=1.0;opts.generate_missing_normals=true;
 ufbx_error error;ufbx_scene*s=ufbx_load_file(argv[1],&opts,&error);if(!s){char msg[1024];ufbx_format_error(msg,sizeof(msg),&error);fprintf(stderr,"%s\n",msg);return 1;}
 printf("{\"sourceUnitMeters\":%.9g,\"materials\":[",s->settings.unit_meters);
 for(size_t i=0;i<s->materials.count;i++){
  ufbx_material*m=s->materials.data[i];if(i)putchar(',');printf("{\"name\":");string(m->name);
  ufbx_vec3 c=m->fbx.diffuse_color.value_vec3;printf(",\"diffuse\":[%.9g,%.9g,%.9g],\"albedo\":",c.x,c.y,c.z);texture(m->pbr.base_color.texture?m->pbr.base_color.texture:m->fbx.diffuse_color.texture);
  printf(",\"normal\":");texture(m->pbr.normal_map.texture?m->pbr.normal_map.texture:m->fbx.normal_map.texture);
  printf(",\"roughnessMap\":");texture(m->pbr.roughness.texture);printf(",\"ao\":");texture(m->pbr.ambient_occlusion.texture);
  printf(",\"roughness\":%.9g,\"opacity\":%.9g}",m->pbr.roughness.has_value?m->pbr.roughness.value_real:.85,m->pbr.opacity.has_value?m->pbr.opacity.value_real:1.0);
 }
 printf("],\"parts\":[");int first=1;
 for(size_t ni=0;ni<s->nodes.count;ni++){
  ufbx_node*n=s->nodes.data[ni];ufbx_mesh*m=n->mesh;if(!m||skip(n))continue;
  ufbx_matrix nm=ufbx_matrix_for_normals(&n->geometry_to_world);
  size_t cap=m->max_face_triangles*3;uint32_t*tri=malloc(cap*sizeof(uint32_t));
  for(size_t pi=0;pi<m->material_parts.count;pi++){
   ufbx_mesh_part*p=&m->material_parts.data[pi];if(!p->num_triangles)continue;
   ufbx_material*mat=p->index<n->materials.count?n->materials.data[p->index]:NULL;
   if(!first)putchar(',');first=0;printf("{\"node\":");string(n->name);printf(",\"material\":%u,\"localSlot\":%u,\"vertices\":[",mat?mat->typed_id:0,p->index);int vfirst=1;
   ufbx_texture*tex=mat?(mat->pbr.base_color.texture?mat->pbr.base_color.texture:mat->fbx.diffuse_color.texture):NULL;
   for(size_t fi=0;fi<p->face_indices.count;fi++){
    ufbx_face face=m->faces.data[p->face_indices.data[fi]];uint32_t nt=ufbx_triangulate_face(tri,cap,m,face);
    for(uint32_t vi=0;vi<nt*3;vi++){
     uint32_t ix=tri[vi];ufbx_vec3 pos=ufbx_transform_position(&n->geometry_to_world,ufbx_get_vertex_vec3(&m->vertex_position,ix));
     ufbx_vec3 nor=ufbx_transform_direction(&nm,ufbx_get_vertex_vec3(&m->vertex_normal,ix));double len=sqrt(nor.x*nor.x+nor.y*nor.y+nor.z*nor.z);if(len>1e-20){nor.x/=len;nor.y/=len;nor.z/=len;}
     ufbx_vec2 uv={0};if(m->vertex_uv.exists)uv=ufbx_get_vertex_vec2(&m->vertex_uv,ix);
     if(tex&&tex->has_uv_transform){ufbx_vec3 q={uv.x,uv.y,0};q=ufbx_transform_position(&tex->uv_to_texture,q);uv.x=q.x;uv.y=q.y;}
     ufbx_vec4 col={1,1,1,1};if(m->vertex_color.exists)col=ufbx_get_vertex_vec4(&m->vertex_color,ix);
     if(!vfirst)putchar(',');vfirst=0;printf("%.9g,%.9g,%.9g,%.9g,%.9g,%.9g,%.9g,%.9g,%.9g,%.9g,%.9g,%.9g",pos.x,pos.y,pos.z,nor.x,nor.y,nor.z,uv.x,1.0-uv.y,col.x,col.y,col.z,col.w);
    }
   }printf("]}");
  }free(tri);
 }
 printf("]}\n");ufbx_free_scene(s);return 0;
}
`;
const sha=b=>crypto.createHash("sha256").update(b).digest("hex");
function files(dir){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?files(path.join(dir,e.name)):[path.join(dir,e.name)]);}
function write(file,data){fs.writeFileSync(file,data);}
for(const d of[out,cache,raw])fs.mkdirSync(d,{recursive:true});
const only=option("--only"),onlyVegetation=process.argv.includes("--only-vegetation");
const chosen=(onlyVegetation?vegetation:[...selected,...vegetation]).filter(a=>!only||a[0]===only);if(!chosen.length)throw new Error(`Unknown catalog key: ${only}`);
const needed=new Set(chosen.map(a=>a[1]));
for(const [id,p]of Object.entries(packs)){
 p.root=path.join(source,p.folder);
 if(!fs.existsSync(p.root)){if(needed.has(id))throw new Error(`Owned pack missing: ${p.root}. Supply --source-dir or SYNTY_SOURCE_DIR.`);p.missing=true;continue;}
 p.files=files(p.root);p.textures=new Map(p.files.filter(f=>/\.(png|tga)$/i.test(f)).map(f=>[path.basename(f).toLowerCase(),f]));
 p.meshes=new Map();p.prefabs=new Map();let mesh=null,slot=null,prefab=null;
 for(const list of[p.list].flat())for(const line of fs.readFileSync(path.join(p.root,list),"utf8").split(/\r?\n/)){
  const m=/^\s*Mesh Name: (.+)$/.exec(line),s=/^\s*Slot: (.+?)(?: \((.*?)\))?$/.exec(line),a=/^\s*Albedo: (\S+)/.exec(line);
  // Synty tree-shader slots name a leaf (alpha card) texture and a trunk (palette) texture instead of an albedo.
  const pf=/^\s*Prefab Name: (.+)$/.exec(line),t=/^\s*_(Leaf|Trunk)_(Texture|Normal): (\S+)/.exec(line),n=/^\s*Normal: (\S+)/.exec(line);
  if(pf){prefab=[];p.prefabs.set(pf[1].trim(),prefab);mesh=null;slot=null;}
  else if(m){mesh=[];p.meshes.set(m[1],mesh);prefab?.push(m[1]);slot=null;}else if(s&&mesh){slot={name:s[1],albedo:s[2]&&s[2]!=="No texture"?s[2]:null};mesh.push(slot);}else if(a&&slot)slot.albedo=a[1];
  else if(t&&slot)slot[t[1].toLowerCase()+t[2]]=t[3];else if(n&&slot)slot.normal=n[1];
 }
}
for(const [name,digest]of Object.entries(downloads)){
 const file=path.join(cache,name);
 if(!fs.existsSync(file)||sha(fs.readFileSync(file))!==digest){const response=await fetch(`https://raw.githubusercontent.com/ufbx/ufbx/${UFBX}/${name}`);if(!response.ok)throw new Error(`ufbx download: ${response.status}`);const b=Buffer.from(await response.arrayBuffer());if(sha(b)!==digest)throw new Error(`ufbx integrity failure: ${name}`);write(file,b);}
}
const helper=path.join(cache,process.platform==="win32"?"extract.exe":"extract"),helperKey=sha(EXTRACT_SOURCE+UFBX);
if(!fs.existsSync(helper)||!fs.existsSync(path.join(cache,"build-key"))||fs.readFileSync(path.join(cache,"build-key"),"utf8")!==helperKey){
 write(path.join(cache,"extract.c"),EXTRACT_SOURCE);
 execFileSync(zig,["cc","-O2","-std=c99",path.join(cache,"extract.c"),path.join(cache,"ufbx.c"),"-o",helper],{stdio:"inherit"});
 write(path.join(cache,"build-key"),helperKey);
}
const tex=(pack,name)=>{if(!name)return null;let b=path.win32.basename(name).toLowerCase();b=packs[pack].alias?.[b]?.toLowerCase()||b;return packs[pack].textures.get(b)||packs.realm.textures?.get(b)||null;};
// Source FBX: <pack>/FBX/<name>.fbx, else anywhere in the pack (Nature Biomes sort them into subfolders), never a collision mesh.
function fbxFile(pack,original){
 const p=packs[pack],direct=path.join(p.root,"FBX",`${original}.fbx`);if(fs.existsSync(direct))return direct;
 const want=`${original}.fbx`.toLowerCase(),found=p.files.filter(f=>path.basename(f).toLowerCase()===want&&!/[\\/]collision[\\/]/i.test(f)).sort((a,b)=>a.length-b.length);
 if(!found.length)throw new Error(`${pack}: no source file ${original}.fbx`);return found[0];
}
function material(pack,part,m){
 const listed=packs[pack].meshes.get(part.node)?.[part.localSlot];
 const name=listed?.name||m.name,albedo=tex(pack,listed?.albedo)||tex(pack,m.albedo);
 if(!albedo&&(listed?.albedo||m.albedo))throw new Error(`Missing texture for ${part.node}/${name}: ${listed?.albedo||m.albedo}`);
 const normal=tex(pack,m.normal)||tex(pack,albedo&&path.basename(albedo).replace(/\.[^.]+$/,"_Normals.png"));
 const alpha=/alphas|netting|leaf/i.test(albedo||"");
 return {name,albedo,normal,roughnessMap:tex(pack,m.roughnessMap),ao:tex(pack,m.ao),roughness:Math.max(.55,Math.min(1,m.roughness)),factor:albedo?[1,1,1,m.opacity]:[...m.diffuse,m.opacity],alpha};
}
function pixels(file,size,fallback){
 if(!file){const b=Buffer.alloc(size*size*4);for(let i=0;i<b.length;i+=4)for(let c=0;c<4;c++)b[i+c]=fallback[c];return b;}
 return execFileSync(ffmpeg,["-v","error","-i",file,"-vf",`scale=${size}:${size}:flags=lanczos`,"-f","rawvideo","-pix_fmt","rgba","pipe:1"],{maxBuffer:size*size*4+1024*1024});
}
function png(file,buffer,size){execFileSync(ffmpeg,["-y","-v","error","-f","rawvideo","-pixel_format","rgba","-video_size",`${size}x${size}`,"-i","pipe:0","-frames:v","1",file],{input:buffer,maxBuffer:1024*1024});}
const linear=x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4;
const srgb=x=>x<=.0031308?x*12.92:1.055*x**(1/2.4)-.055;
function atlas(set,mats){
 const tile=mats.length>1?1024:2048,size=mats.length>1?tile*2:tile,A=Buffer.alloc(size*size*4),N=Buffer.alloc(size*size*4);
 for(let slot=0;slot<mats.length;slot++){
  const m=mats[slot],a=pixels(m.albedo,tile,[255,255,255,255]),n=pixels(m.normal,tile,[128,128,255,255]),r=pixels(m.roughnessMap,tile,[255,255,255,255]),ao=pixels(m.ao,tile,[255,255,255,255]);
  for(let y=0;y<tile;y++)for(let x=0;x<tile;x++){
   const i=(y*tile+x)*4,j=((y+Math.floor(slot/2)*tile)*size+x+(slot%2)*tile)*4;
   for(let c=0;c<3;c++)A[j+c]=Math.round(Math.max(0,Math.min(1,srgb(linear(a[i+c]/255)*m.factor[c])))*255);
   A[j+3]=m.opaque?255:Math.round(a[i+3]*m.factor[3]);N[j]=n[i];N[j+1]=n[i+1];N[j+2]=Math.round(r[i]*m.roughness);N[j+3]=ao[i];
  }
 }
 png(path.join(out,`${set}_albedo.png`),A,size);dilateFile(path.join(out,`${set}_albedo.png`));png(path.join(out,`${set}_normal.png`),N,size);
}
// rootSlot (vegetation): which atlas slots are root geometry. The pivot is then the trunk base, as in stylized-props: the centre of
// the lowest 5% of the root geometry, at its lowest point. A canopy can lean far from its trunk, so the bounding-box centre is not
// a ground contact or a sway pivot. Without rootSlot: bottom-centre of the bounding box (props).
function glb(name,parts,slots,rootSlot){
 const p=[],n=[],uv=[],color=[],ix=[],dedup=new Map();
 for(let pi=0;pi<parts.length;pi++){
  const v=parts[pi].vertices,slot=slots[pi];
  for(let i=0;i<v.length;i+=12){
   const key=v.slice(i,i+12).join(",")+":"+slot;let k=dedup.get(key);
   if(k===undefined){k=p.length/3;dedup.set(key,k);p.push(...v.slice(i,i+3));n.push(...v.slice(i+3,i+6));uv.push(v[i+6]+slot*1000,v[i+7]);color.push(...v.slice(i+8,i+12));}
   ix.push(k);
  }
 }
 if(!p.length||p.some(x=>!Number.isFinite(x)))throw new Error(`Invalid geometry: ${name}`);
 const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];for(let i=0;i<p.length;i++){min[i%3]=Math.min(min[i%3],p[i]);max[i%3]=Math.max(max[i%3],p[i]);}
 let pivot=[(min[0]+max[0])*.5,min[1],(min[2]+max[2])*.5],lower=null;
 if(rootSlot){
  let candidates=[];for(let i=0;i<p.length;i+=3)if(rootSlot(Math.floor((uv[i/3*2]+500)/1000)))candidates.push(i);
  if(!candidates.length)candidates=Array.from({length:p.length/3},(_,i)=>i*3);
  let groundY=Infinity;for(const i of candidates)groundY=Math.min(groundY,p[i+1]);
  const band=Math.max((max[1]-groundY)*.05,1e-5),lo=[Infinity,Infinity],hi=[-Infinity,-Infinity];lower=candidates.filter(i=>p[i+1]<=groundY+band);
  for(const i of lower)for(let c=0;c<2;c++){const v=p[i+c*2];lo[c]=Math.min(lo[c],v);hi[c]=Math.max(hi[c],v);}
  pivot=[(lo[0]+hi[0])*.5,groundY,(lo[1]+hi[1])*.5];
 }
 for(let i=0;i<p.length;i++)p[i]-=pivot[i%3];for(let i=0;i<3;i++){min[i]-=pivot[i];max[i]-=pivot[i];}
 let rootRadius=0,footprintRadius=0;
 if(lower){for(let i=0;i<p.length;i+=3)footprintRadius=Math.max(footprintRadius,Math.hypot(p[i],p[i+2]));for(const i of lower)rootRadius=Math.max(rootRadius,Math.hypot(p[i],p[i+2]));}
 else for(let i=0;i<p.length;i+=3){const r=Math.hypot(p[i],p[i+2]);footprintRadius=Math.max(footprintRadius,r);if(p[i+1]<max[1]*.05+.0001)rootRadius=Math.max(rootRadius,r);}
 const arrays=[new Float32Array(p),new Float32Array(n),new Float32Array(uv),new Float32Array(color),new Uint32Array(ix)],buffers=arrays.map(a=>Buffer.from(a.buffer));let offset=0;
 const views=buffers.map((b,i)=>{const v={buffer:0,byteOffset:offset,byteLength:b.length,target:i===4?34963:34962};offset+=b.length;return v;});
 const g={asset:{version:"2.0",generator:"A&GPU owned Synty pack importer"},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0,name}],buffers:[{byteLength:offset}],bufferViews:views,
  accessors:[{bufferView:0,componentType:5126,count:p.length/3,type:"VEC3",min,max},{bufferView:1,componentType:5126,count:n.length/3,type:"VEC3"},{bufferView:2,componentType:5126,count:uv.length/2,type:"VEC2"},{bufferView:3,componentType:5126,count:color.length/4,type:"VEC4"},{bufferView:4,componentType:5125,count:ix.length,type:"SCALAR"}],
  materials:[{doubleSided:true,pbrMetallicRoughness:{baseColorFactor:[1,1,1,1],metallicFactor:0,roughnessFactor:.85}}],meshes:[{name,primitives:[{attributes:{POSITION:0,NORMAL:1,TEXCOORD_0:2,COLOR_0:3},indices:4,material:0}]}]};
 let json=Buffer.from(JSON.stringify(g));json=Buffer.concat([json,Buffer.alloc((4-json.length%4)%4,32)]);const bin=Buffer.concat(buffers),head=Buffer.alloc(12),jh=Buffer.alloc(8),bh=Buffer.alloc(8);
 head.writeUInt32LE(0x46546c67);head.writeUInt32LE(2,4);head.writeUInt32LE(28+json.length+bin.length,8);jh.writeUInt32LE(json.length);jh.writeUInt32LE(0x4e4f534a,4);bh.writeUInt32LE(bin.length);bh.writeUInt32LE(0x004e4942,4);
 write(path.join(out,`${name}.glb`),Buffer.concat([head,jh,json,bh,bin]));
 return {min,max,rootRadius,footprintRadius,sourcePivot:pivot,tris:ix.length/3,vertices:p.length/3};
}
// Vegetation materials, from the material list: a tree-shader slot gives a trunk (opaque palette) and a leaf (alpha card) material,
// an albedo slot one palette material (plus a palette-leaf copy for "palette" trees, so foliage gets its own leaf-shaded slot).
function vegetationMaterials(pack,original,options){
 const p=packs[pack],meshes=(p.prefabs.get(original)||[original]).filter(m=>!/_LOD[1-9]$/i.test(m)&&p.meshes.has(m));
 if(!meshes.length)throw new Error(`${pack}: ${original} is not in the material list`);
 const need=(name,what)=>{const f=tex(pack,name);if(name&&!f)throw new Error(`${pack}/${original}: missing ${what} texture ${name}`);return f;};
 const made=(role,albedo,normal,flags)=>({name:`${role}:${path.basename(albedo,path.extname(albedo))}`,albedo,normal,roughnessMap:null,ao:null,roughness:.85,factor:[1,1,1,1],...flags});
 return new Map(meshes.map(mesh=>[mesh.toLowerCase(),p.meshes.get(mesh).map(s=>{
  if(s.leafTexture||s.trunkTexture){
   const trunk=need(s.trunkTexture||s.leafTexture,"trunk"),leaf=need(s.leafTexture||s.trunkTexture,"leaf");
   const solid=!!options.solidCards;
   if(trunk===leaf){const card=made(solid?"card":"leaf",leaf,need(s.leafNormal||s.trunkNormal,"normal"),{alpha:true,leaf:!solid});return{trunk:card,leaf:card};}
   return{trunk:made("trunk",trunk,need(s.trunkNormal,"normal"),{opaque:true,leaf:false}),leaf:made(solid?"card":"leaf",leaf,need(s.leafNormal,"normal"),{alpha:true,leaf:!solid})};
  }
  if(!s.albedo)throw new Error(`${pack}/${mesh}: slot ${s.name} has no texture`);
  const albedo=need(s.albedo,"albedo"),normal=need(s.normal,"normal");
  return{trunk:made("trunk",albedo,normal,{opaque:true,leaf:false}),leaf:options.leaf==="palette"?made("leaf",albedo,normal,{opaque:true,leaf:true}):null};
 })]));
}
// One texture set per pack, built from every vegetation entry of the pack (not only the chosen ones), so --only keeps slots stable.
const vegetationSets=new Map();
function vegetationSet(pack){
 if(vegetationSets.has(pack))return vegetationSets.get(pack);
 const mats=[],index=new Map(),entries=new Map();
 const add=m=>{if(!m)return -1;const k=JSON.stringify([path.basename(m.albedo),m.normal&&path.basename(m.normal),!!m.alpha,!!m.opaque,!!m.leaf]);if(!index.has(k)){index.set(k,mats.length);mats.push(m);}return index.get(k);};
 for(const[key,p,original,options]of vegetation)if(p===pack)
  entries.set(key,new Map([...vegetationMaterials(pack,original,options)].map(([mesh,list])=>[mesh,list.map(s=>({trunk:add(s.trunk),leaf:add(s.leaf)}))])));
 if(mats.length>4)throw new Error(`${pack}: vegetation needs ${mats.length} texture slots, the atlas holds four.`);
 const set=`sy_${pack}_veg_${sha(JSON.stringify([...index.keys()])).slice(0,8)}`,v={set,mats,entries};vegetationSets.set(pack,v);return v;
}
// Palette foliage: green dominates (olive included); bark, grey birch bark, snow and stone do not.
const foliage=(r,g,b)=>g>24&&g>=.9*r&&g>=1.15*b;
const palettes=new Map();
function vegetationEntry(key,pack,original,options,data,sourceFile){
 const vs=vegetationSet(pack),map=vs.entries.get(key),buckets=new Map();let leafTriangles=0;
 for(const part of data.parts){
  const listed=map.get(part.node.toLowerCase())?.[part.localSlot];if(!listed)throw new Error(`${key}: ${part.node} slot ${part.localSlot} is not in the material list`);
  const v=part.vertices,trunk=vs.mats[listed.trunk];
  let image=null;if(options.leaf==="palette"&&listed.leaf>=0){if(!palettes.has(trunk.albedo))palettes.set(trunk.albedo,pixels(trunk.albedo,512,[0,0,0,255]));image=palettes.get(trunk.albedo);}
  for(let t=0;t<v.length;t+=36){
   let leaf=false;
   if(listed.leaf>=0&&listed.leaf!==listed.trunk){
    if(options.leaf==="vertex")leaf=Math.max(v[t+10],v[t+22],v[t+34])>.5;
    else if(image){const u=(v[t+6]+v[t+18]+v[t+30])/3,w=(v[t+7]+v[t+19]+v[t+31])/3,x=Math.min(511,Math.floor((u-Math.floor(u))*512)),y=Math.min(511,Math.floor((w-Math.floor(w))*512)),i=(y*512+x)*4;leaf=foliage(image[i],image[i+1],image[i+2]);}
   }
   const slot=leaf?listed.leaf:listed.trunk;if(vs.mats[slot].leaf)leafTriangles++;
   let bucket=buckets.get(slot);if(!bucket){bucket={node:part.node,vertices:[]};buckets.set(slot,bucket);}
   for(let k=t;k<t+36;k++)bucket.vertices.push(v[k]);
  }
 }
 const slots=[...buckets.keys()],bounds=glb(key,[...buckets.values()],slots,s=>options.kind!=="tree"||!vs.mats[s].leaf);
 if(!sets.has(vs.set)){sets.set(vs.set,true);atlas(vs.set,vs.mats);}
 catalog[key]={set:vs.set,kind:options.kind,...bounds,multi:vs.mats.length>1,slots:vs.mats.map(m=>m.name),
  leafMaterials:slots.reduce((mask,s)=>mask|(vs.mats[s].leaf?1<<s:0),0),alphaCutoff:slots.some(s=>vs.mats[s].alpha)?.35:0,leafTriangles,
  mesh:`models/synty/${key}.glb`,albedo:`models/synty/${vs.set}_albedo.png`,normal:`models/synty/${vs.set}_normal.png`,original,pack,
  anchor:"trunk base at y=0: centre of the lowest 5% of the root (trees: non-leaf) geometry; source transforms baked",axes:"metres; right-handed; Y up",
  leafBy:options.leaf,sourceUnitMeters:data.sourceUnitMeters,authoringScaleCorrection:1,sourceFile:path.relative(packs[pack].root,sourceFile).replace(/\\/g,"/"),sourceSha256:sha(fs.readFileSync(sourceFile))};
 const e=catalog[key];
 console.log(`${key}: ${e.tris} triangles (${leafTriangles} leaf), ${(e.max[1]-e.min[1]).toFixed(2)}m tall, root ${e.rootRadius.toFixed(2)}m, footprint ${e.footprintRadius.toFixed(2)}m, leaf mask ${e.leafMaterials}, cutoff ${e.alphaCutoff}, set ${vs.set}`);
}
const catalog=(only||onlyVegetation)&&fs.existsSync(path.join(out,"props.json"))?JSON.parse(fs.readFileSync(path.join(out,"props.json"))):{},sets=new Map();
for(const[key,pack,original,options={}]of chosen){
 const sourceFile=fbxFile(pack,original),cacheFile=path.join(raw,`${key}.json`),fingerprint=sha(fs.readFileSync(sourceFile))+helperKey;
 let data;if(fs.existsSync(cacheFile)){const saved=JSON.parse(fs.readFileSync(cacheFile));if(saved.fingerprint===fingerprint)data=saved.data;}
 if(!data){data=JSON.parse(execFileSync(helper,[sourceFile],{maxBuffer:128*1024*1024}));write(cacheFile,JSON.stringify({fingerprint,data}));}
 if(options.kind){vegetationEntry(key,pack,original,options,data,sourceFile);continue;}
 const mats=[],slots=[];for(const part of data.parts){const m=material(pack,part,data.materials[part.material]);const signature=JSON.stringify({...m,name:undefined});let slot=mats.findIndex(a=>a.signature===signature);if(slot<0){slot=mats.length;mats.push({...m,signature});}slots.push(slot);}
 if(mats.length>4)throw new Error(`${key}: ${mats.length} material slots exceeds Prop's four-slot atlas.`);
 const signature=JSON.stringify(mats.map(m=>({...m,name:undefined,signature:undefined,albedo:m.albedo&&path.basename(m.albedo),normal:m.normal&&path.basename(m.normal)}))),set=`sy_${sha(signature).slice(0,12)}`;
 if(!sets.has(set)){sets.set(set,true);atlas(set,mats);}
 // The v5 legacy source files label centimetres, but their object coordinates use the pack's metre-sized convention.
 // Correct that known pack convention explicitly; never guess scale from arbitrary mesh dimensions.
 const authoringScaleCorrection=pack==="pirate"?100:1;
 if(authoringScaleCorrection!==1)for(const part of data.parts)for(let i=0;i<part.vertices.length;i+=12)for(let c=0;c<3;c++)part.vertices[i+c]*=authoringScaleCorrection;
 // Optional authored orientation, in X/Y/Z order, precedes the new ground pivot. Rotate normals with positions.
 for(let axis=0;axis<3;axis++){
  const angle=(options.preRotation?.[axis]||0)*Math.PI/180;if(!angle)continue;
  const c=Math.cos(angle),s=Math.sin(angle),a=(axis+1)%3,b=(axis+2)%3;
  for(const part of data.parts)for(let i=0;i<part.vertices.length;i+=12)for(const offset of[0,3]){
   const u=part.vertices[i+offset+a],v=part.vertices[i+offset+b];part.vertices[i+offset+a]=u*c-v*s;part.vertices[i+offset+b]=u*s+v*c;
  }
 }
 const bounds=glb(key,data.parts,slots);
 catalog[key]={set,kind:"architecture",...bounds,multi:mats.length>1,slots:mats.map(m=>m.name),leafMaterials:0,alphaCutoff:mats.some(m=>m.alpha)?.35:.001,
  mesh:`models/synty/${key}.glb`,albedo:`models/synty/${set}_albedo.png`,normal:`models/synty/${set}_normal.png`,original,pack,anchor:"bottom-centred at y=0; source transforms baked",axes:"metres; right-handed; Y up",preRotation:options.preRotation||[0,0,0],sourceUnitMeters:data.sourceUnitMeters,authoringScaleCorrection,sourceSha256:sha(fs.readFileSync(sourceFile))};
 console.log(`${key}: ${bounds.tris} triangles, ${bounds.max.map((v,i)=>(v-bounds.min[i]).toFixed(3)).join(" x ")}m, ${mats.length} materials`);
}
write(path.join(out,"props.json"),JSON.stringify(catalog,null,2)+"\n");
const provenance={creator:"Synty Studios",access:"User-provided, locally owned source packs. No pack downloads or asset redistribution are performed.",
 packs:Object.fromEntries(Object.entries(packs).filter(([,p])=>!p.missing).map(([id,p])=>[id,{folder:p.folder,page:p.page,sourceFiles:p.files.filter(f=>f.endsWith('.fbx')).length,textures:p.textures.size}])),
 importer:{ufbxCommit:UFBX,ufbxLicense:"MIT",ufbxSource:"https://github.com/ufbx/ufbx",geometry:"LOD0 static nodes only; hierarchy/axis/unit transforms baked; inverse-transpose normals; UV/material boundaries and COLOR_0 preserved; bottom-centred pivot; no decimation. Legacy v5 receives an explicit 100x authoring-unit correction; Realm v2 and Isles v1 use FBX units unchanged.",materials:"MaterialList resolves source naming changes. Albedo/alpha plus OpenGL normal RG, roughness B, AO A; at most four atlas slots. Source texture sets shared across compatible assets.",limitations:"Current native mesh path does not consume COLOR_0 or source emission/metalness. No light or transparent glass is inferred from a lantern mesh."},
 vegetationImport:"Vegetation (docs/biomes.md): one flattened primitive per mesh; leaf triangles split from trunk ones (Nature Biomes tree shader: COLOR_0.b marks leaf cards; all-palette trees: green swatches) into their own leaf-shaded slots; trunk-base pivot (centre of the lowest 5% of the trunk geometry); one texture set per pack; opaque slots get alpha 1.",
 selected:selected.map(([key,pack,original,options={}])=>({key,pack,original,...options})),vegetation:vegetation.map(([key,pack,original,options])=>({key,pack,original,...options})),outputs:"models/synty (git-ignored); raw source packs are never copied into the repository"};
write(path.join(out,"source.json"),JSON.stringify(provenance,null,2)+"\n");
write(path.join(here,"synty-assets.json"),JSON.stringify(provenance,null,2)+"\n");
console.log(`Prepared ${Object.keys(catalog).length} owned Synty props. Catalog: ${path.join(out,"props.json")}`);
