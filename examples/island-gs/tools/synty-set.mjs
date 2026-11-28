// Import a curated Tidewatch kit from the user's locally owned Synty source packs.
// Run: node examples/island-gs/tools/synty-set.mjs --set tools/biome-assets.json [--source-dir <Downloads>] [--only <key>]
// (The curated-set converter of workstream F: synty-props.mjs extended with --set; E owns synty-props.mjs.)
// Original packs are read in place. The default Tidewatch kit writes ignored models/synty; a curated set (--set, e.g.
// tools/biome-assets.json: packs, selected assets, output folder) writes its committed output folder (biomes.md).
// Conversion caches always stay in ignored models/synty.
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
const setFile=option("--set"),config=setFile?JSON.parse(fs.readFileSync(path.resolve(process.cwd(),setFile),"utf8")):null;
const out=path.join(root,config?config.out:"models/synty"),cache=path.join(root,"models/synty/.tools"),raw=path.join(root,"models/synty",config?`.cache-${config.name}`:".cache");
const outRel=path.relative(root,out).replaceAll("\\","/");
const ffmpeg=process.env.FFMPEG||path.join(repo,".toolchain/ffmpeg/bin/ffmpeg.exe");
const zig=process.env.ZIG||path.join(repo,".toolchain/zig/zig.exe");
const packs=config?config.packs:{
 realm:{folder:"POLYGON_Pirate_Realm_SourceFiles_v2",list:"MaterialList_PolygonPirateRealm.txt",page:"https://syntystore.com/products/polygon-pirate-realm"},
 isles:{folder:"POLYGON_Pirate_Isles_Map_SourceFiles_v1",list:"MaterialList_PolygonMapsPirateIsles.txt",page:"https://syntystore.com/products/polygon-pirate-isles-map"},
 pirate:{folder:"POLYGON_Pirate_Pack_SourceFiles_v5",list:"MaterialList_PolygonPirates.txt",page:"https://syntystore.com/products/polygon-pirate-pack"}
};
const selected=config?config.selected:[
 ["realm_rowboat","realm","SM_Veh_Rowboat_01"], ["realm_oar","realm","SM_Prop_Rowboat_Oar_01"],
 ["realm_barrel_01","realm","SM_Prop_Barrel_01"], ["realm_barrel_02","realm","SM_Prop_Barrel_02"], ["realm_barrel_03","realm","SM_Prop_Barrel_03"],
 ["realm_crate_03","realm","SM_Prop_Crate_03"], ["realm_crate_04","realm","SM_Prop_Crate_04"], ["realm_chest_02","realm","SM_Prop_Treasure_Chest_02"],
 ["realm_anchor","realm","SM_Prop_Anchor_01"], ["realm_anchor_laid","realm","SM_Prop_Anchor_01",{preRotation:[90,0,0]}], ["realm_ropes","realm","SM_Prop_Ropes_01"], ["realm_lantern","realm","SM_Prop_Lantern_01"],
 ["isles_message_bottle","isles","SM_Prop_Bottle_Message_01"], ["isles_message_bottle_laid","isles","SM_Prop_Bottle_Message_01",{preRotation:[0,0,90]}], ["isles_vase_02","isles","SM_Prop_Vase_02"], ["isles_harpoon_crate","isles","SM_Prop_Harpoon_Crate_01"],
 ["pirate_fishing_crate","pirate","SM_Prop_Fishing_Crate_01"], ["pirate_wood_plank","pirate","SM_Prop_WoodPlank_01"]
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
for(const [id,p]of Object.entries(packs)){
 p.root=path.join(source,p.folder);if(!fs.existsSync(p.root))throw new Error(`Owned pack missing: ${p.root}. Supply --source-dir or SYNTY_SOURCE_DIR.`);
 p.files=files(p.root);p.textures=new Map(p.files.filter(f=>/\.(png|tga)$/i.test(f)).map(f=>[path.basename(f).toLowerCase(),f]));
 p.fbx=new Map(p.files.filter(f=>/\.fbx$/i.test(f)&&!/collision/i.test(path.basename(f))).map(f=>[path.basename(f,path.extname(f)).toLowerCase(),f]));
 p.meshes=new Map();let mesh=null,slot=null;
 for(const list of [].concat(p.list))for(const line of fs.readFileSync(path.join(p.root,list),"utf8").split(/\r?\n/)){
  const m=/^\s*Mesh Name: (.+?)\s*$/.exec(line),s=/^\s*Slot: (.+?)(?: \((.*?)\))?$/.exec(line),a=/^\s*Albedo: (\S+)/.exec(line);
  // Shader-specific texture slots (triplanar rock and ice, base/top blends): "    _Name: file.png (_Name)".
  const t=/^\s*(_\w+): (.+?) \((_\w+)\)\s*$/.exec(line);
  if(m){if(!p.meshes.has(m[1])){mesh=[];p.meshes.set(m[1],mesh);}else mesh=null;slot=null;}else if(s&&mesh){slot={name:s[1],albedo:s[2]&&!/^(No texture|Uses custom shader)$/i.test(s[2])?s[2]:null,custom:/custom shader/i.test(s[2]||""),maps:{}};mesh.push(slot);}else if(a&&slot)slot.albedo=a[1];
  else if(t&&slot)slot.maps[t[1]]=t[2];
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
// Synty material lists and FBX files often name a texture by an older or shortened name than the file the pack ships
// (PolyAdventure_01 for PolyAdventureTexture_01, PolygonAncientEgypt_01_A for PolygonAncientEgypt_Texture_01_A,
// RockWall_Texture_01 for Rock_Texture_01), and map packs (SciFi Outpost) use their parent packs' textures. An
// unresolved albedo used to become a flat white atlas: 57 of the site meshes drew untextured. Resolve in order: the
// exact file name (this pack, then every configured pack), the same stem with another extension, the name's tokens in
// order inside a shipped stem (this pack, the configured packs, then every POLYGON_* folder beside them), then the
// shipped stem sharing the longest prefix and the same ending. An albedo never resolves to a normal, emission or
// metallic map. Every substitution is printed so it can be reviewed.
let everyTexture=null;
const allTextures=()=>everyTexture??=fs.readdirSync(source,{withFileTypes:true}).filter(d=>d.isDirectory()&&/^POLYGON_/i.test(d.name)).flatMap(d=>files(path.join(source,d.name))).filter(f=>/\.(png|tga)$/i.test(f));
const stemOf=f=>path.win32.basename(f).replace(/\.(png|tga|psd|jpg|jpeg|tif|tiff|bmp|exr)$/i,"").toLowerCase();
const MAP_WORDS=/normal|emiss|emmis|metal|rough|occlusion|mask|height|_ao$/;
const resolved=new Map();
function fuzzy(pack,name){
 const want=stemOf(name).replace(/\s+copy(\s*\d+)?$/,""),tokens=want.split(/[^a-z0-9]+/).filter(Boolean),map=MAP_WORDS.test(want);
 const own=[...packs[pack].textures.values()],configured=Object.values(packs).flatMap(p=>[...p.textures.values()]);
 for(const pool of[own,configured,allTextures()]){const same=pool.find(f=>stemOf(f)===want);if(same)return same;}
 // Maps (normals, emission) resolve by name only: a guessed map is worse than the flat default.
 if(map)return null;
 for(const pool of[own,configured,allTextures()]){
  let best=null,score=1e9;
  for(const f of pool){
   const s=stemOf(f);if(MAP_WORDS.test(s))continue;let at=0,ok=true;
   for(const t of tokens){const i=s.indexOf(t,at);if(i<0){ok=false;break;}at=i+t.length;}
   if(ok&&s.length<score){score=s.length;best=f;}
  }
  if(best)return best;
 }
 // Same ending, longest shared prefix (at least half the name's first word), within the pack: RockWall_Texture_01 ->
 // Rock_Texture_01, PolygonAncientEmpire_01_A -> PolygonAncientWorlds_Texture_01_A.
 let best=null,score=0;const first=Math.max(4,Math.ceil(tokens[0].length/2));
 for(const f of own){
  const s=stemOf(f);if(MAP_WORDS.test(s))continue;let pre=0,suf=0;
  while(pre<Math.min(s.length,want.length)&&s[pre]===want[pre])pre++;
  while(suf<Math.min(s.length,want.length)&&s[s.length-1-suf]===want[want.length-1-suf])suf++;
  if(pre>=first&&suf>=4&&pre+suf>score){score=pre+suf;best=f;}
 }
 return best;
}
const tex=(pack,name)=>{
 if(!name)return null;const b=path.win32.basename(name).toLowerCase();
 if(packs[pack].textures.has(b))return packs[pack].textures.get(b);for(const p of Object.values(packs))if(p.textures.has(b))return p.textures.get(b);
 const key=pack+"/"+b;if(resolved.has(key))return resolved.get(key);
 const found=fuzzy(pack,name);resolved.set(key,found);
 console.log(found?`  texture ${path.win32.basename(name)} -> ${path.relative(source,found)}`:`  texture ${path.win32.basename(name)}: not shipped`);
 return found;
};
// The normal map shipped beside a resolved albedo: <stem>_Normals, or its variant-free family (_01_A -> _01_Normals).
function normalBeside(albedo){
 if(!albedo)return null;const dir=path.dirname(albedo),s=stemOf(albedo),family=s.replace(/_[abc]$/,"");
 const names=[s+"_normals",s+"_normal",family+"_normals",family+"_normal"];
 const near=[...fs.readdirSync(dir),...(fs.existsSync(path.dirname(dir))?fs.readdirSync(path.dirname(dir)).filter(n=>/\.(png|tga)$/i.test(n)).map(n=>path.join("..",n)):[])];
 for(const n of names){const hit=near.find(f=>stemOf(f)===n);if(hit)return path.resolve(dir,hit);}
 return null;
}
// The material-list slot of a part (its LOD0 name or the plain mesh name).
const listedSlot=(pack,part)=>packs[pack].meshes.get(part.node)?.[part.localSlot]||packs[pack].meshes.get(part.node.replace(/_LOD0$/,""))?.[part.localSlot];
function material(pack,part,m,override){
 const listed=listedSlot(pack,part);
 const maps=listed?.maps||{};
 // Triplanar / blended shaders: the side (or base) texture is the surface; composed Prop projects it in body space.
 const triplanar=Object.keys(maps).some(k=>/Triplanar|_Base_Albedo|_Top_Albedo/.test(k));
 // A Synty tree slot carries a leaf and a trunk texture; the part was split into its leaf and trunk triangles.
 const role=part.role==="leaf"?maps._Leaf_Texture:part.role==="trunk"?maps._Trunk_Texture:null;
 const listedAlbedo=override||role||listed?.albedo||maps._Leaf_Texture||maps._Triplanar_Texture_Side||maps._Base_Albedo||maps._Albedo||maps._Albedo_Map||null;
 // A custom-shader slot lists no texture: its name is the texture family (PolygonScifiWorlds_01_A).
 const familyAlbedo=listed?.custom&&!listedAlbedo?listed.name:null;
 const name=listed?.name||m.name,albedo=tex(pack,listedAlbedo)||tex(pack,familyAlbedo)||tex(pack,m.albedo);
 if(!albedo&&(listedAlbedo||m.albedo)&&!config)throw new Error(`Missing texture for ${part.node}/${name}: ${listedAlbedo||m.albedo}`);
 const listedNormal=(part.role==="trunk"?maps._Trunk_Normal:maps._Leaf_Normal)||maps._Triplanar_Normal_Texture_Side||maps._Base_Normal||maps._Normal_Map||null;
 const normal=tex(pack,listedNormal)||tex(pack,m.normal)||normalBeside(albedo);
 const alpha=/alphas|netting|leaf/i.test(albedo||"")||(!!config&&!!albedo&&opaqueShare(albedo)<.97);
 return {name,albedo,normal,roughnessMap:tex(pack,m.roughnessMap),ao:tex(pack,m.ao),roughness:Math.max(.55,Math.min(1,m.roughness)),factor:albedo?[1,1,1,m.opacity]:[...m.diffuse,m.opacity],alpha,triplanar:triplanar&&!!albedo,leaf:part.role==="leaf"};
}
// Share of a texture's pixels that are opaque (alpha cut-outs: leaves, fronds, feathers), measured at 64x64.
const opaqueCache=new Map();
function opaqueShare(file){
 if(opaqueCache.has(file))return opaqueCache.get(file);
 const b=execFileSync(ffmpeg,["-v","error","-i",file,"-vf","scale=64:64","-f","rawvideo","-pix_fmt","rgba","pipe:1"],{maxBuffer:1<<20});
 let n=0;for(let i=3;i<b.length;i+=4)if(b[i]>240)n++;const share=n/(b.length/4);opaqueCache.set(file,share);return share;
}
// Atlas tile size of a curated set: the largest source texture, clamped to the set's limits.
function sourceSize(file){
 if(!file)return 0;
 const r=execFileSync(path.join(path.dirname(ffmpeg),process.platform==="win32"?"ffprobe.exe":"ffprobe"),["-v","error","-show_entries","stream=width,height","-of","csv=p=0",file],{encoding:"utf8"});
 return Math.max(...r.trim().split(/[,\s]+/).map(Number).filter(Number.isFinite));
}
function pixels(file,size,fallback){
 if(!file){const b=Buffer.alloc(size*size*4);for(let i=0;i<b.length;i+=4)for(let c=0;c<4;c++)b[i+c]=fallback[c];return b;}
 return execFileSync(ffmpeg,["-v","error","-i",file,"-vf",`scale=${size}:${size}:flags=lanczos`,"-f","rawvideo","-pix_fmt","rgba","pipe:1"],{maxBuffer:size*size*4+1024*1024});
}
function png(file,buffer,size){execFileSync(ffmpeg,["-y","-v","error","-f","rawvideo","-pixel_format","rgba","-video_size",`${size}x${size}`,"-i","pipe:0","-frames:v","1",file],{input:buffer,maxBuffer:1024*1024});}
const linear=x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4;
const srgb=x=>x<=.0031308?x*12.92:1.055*x**(1/2.4)-.055;
function atlas(set,mats){
 let tile=mats.length>1?1024:2048;
 if(config){const s=Math.max(...mats.map(m=>sourceSize(m.albedo)),1);tile=Math.min(config.maxTile||1024,Math.max(config.minTile||128,2**Math.ceil(Math.log2(s))));if(mats.length>1)tile=Math.min(tile,(config.maxTile||1024)/2);}
 const size=mats.length>1?tile*2:tile,A=Buffer.alloc(size*size*4),N=Buffer.alloc(size*size*4);
 for(let slot=0;slot<mats.length;slot++){
  const m=mats[slot],a=pixels(m.albedo,tile,[255,255,255,255]),n=pixels(m.normal,tile,[128,128,255,255]),r=pixels(m.roughnessMap,tile,[255,255,255,255]),ao=pixels(m.ao,tile,[255,255,255,255]);
  for(let y=0;y<tile;y++)for(let x=0;x<tile;x++){
   const i=(y*tile+x)*4,j=((y+Math.floor(slot/2)*tile)*size+x+(slot%2)*tile)*4;
   for(let c=0;c<3;c++)A[j+c]=Math.round(Math.max(0,Math.min(1,srgb(linear(a[i+c]/255)*m.factor[c])))*255);
   A[j+3]=Math.round(a[i+3]*m.factor[3]);N[j]=n[i];N[j+1]=n[i+1];N[j+2]=Math.round(r[i]*m.roughness);N[j+3]=ao[i];
  }
 }
 png(path.join(out,`${set}_albedo.png`),A,size);dilateFile(path.join(out,`${set}_albedo.png`));png(path.join(out,`${set}_normal.png`),N,size);
}
function glb(name,parts,slots){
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
 const pivot=[(min[0]+max[0])*.5,min[1],(min[2]+max[2])*.5];
 for(let i=0;i<p.length;i++)p[i]-=pivot[i%3];for(let i=0;i<3;i++){min[i]-=pivot[i];max[i]-=pivot[i];}
 let rootRadius=0,footprintRadius=0;for(let i=0;i<p.length;i+=3){const r=Math.hypot(p[i],p[i+2]);footprintRadius=Math.max(footprintRadius,r);if(p[i+1]<max[1]*.05+.0001)rootRadius=Math.max(rootRadius,r);}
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
const only=option("--only"),chosen=selected.filter(a=>!only||a[0]===only);if(!chosen.length)throw new Error(`Unknown catalog key: ${only}`);
const catalog=only&&fs.existsSync(path.join(out,"props.json"))?JSON.parse(fs.readFileSync(path.join(out,"props.json"))):{},sets=new Map();
for(const[key,pack,original,options={}]of chosen){
 const direct=path.join(packs[pack].root,"FBX",`${original}.fbx`),sourceFile=fs.existsSync(direct)?direct:packs[pack].fbx.get(original.toLowerCase()),cacheFile=path.join(raw,`${key}.json`),fingerprint=sha(fs.readFileSync(sourceFile))+helperKey;
 if(!sourceFile)throw new Error(`${key}: no FBX named ${original} in ${packs[pack].folder}`);
 let data;if(fs.existsSync(cacheFile)){const saved=JSON.parse(fs.readFileSync(cacheFile));if(saved.fingerprint===fingerprint)data=saved.data;}
 if(!data){data=JSON.parse(execFileSync(helper,[sourceFile],{maxBuffer:128*1024*1024}));write(cacheFile,JSON.stringify({fingerprint,data}));}
 if(config&&options.drop)data.parts=data.parts.filter(part=>!new RegExp(options.drop,"i").test(part.node));
 // Split each tree slot (a leaf and a different trunk texture, chosen per pixel by the pack's shader) into its leaf and
 // trunk triangles: a triangle whose uv centroid is opaque in the leaf texture is leaf, the rest trunk.
 data.parts=data.parts.flatMap(part=>{
  const maps=listedSlot(pack,part)?.maps||{},leaf=tex(pack,maps._Leaf_Texture),trunk=tex(pack,maps._Trunk_Texture);
  if(!leaf||!trunk||leaf===trunk)return[part];
  const size=256,a=pixels(leaf,size,[255,255,255,255]),out={leaf:[],trunk:[]};
  for(let i=0;i<part.vertices.length;i+=36){
   let u=0,v=0;for(let k=0;k<3;k++){u+=part.vertices[i+k*12+6]/3;v+=part.vertices[i+k*12+7]/3;}
   const x=Math.min(size-1,Math.max(0,Math.floor((u-Math.floor(u))*size))),y=Math.min(size-1,Math.max(0,Math.floor((v-Math.floor(v))*size)));
   out[a[(y*size+x)*4+3]>127?"leaf":"trunk"].push(...part.vertices.slice(i,i+36));
  }
  return["leaf","trunk"].filter(r=>out[r].length).map(role=>({...part,role,vertices:out[role]}));
 });
 const mats=[],slots=[];for(const part of data.parts){const m=material(pack,part,data.materials[part.material],config&&options.albedo);const signature=JSON.stringify({...m,name:undefined});let slot=mats.findIndex(a=>a.signature===signature);if(slot<0){slot=mats.length;mats.push({...m,signature});}slots.push(slot);}
 if(mats.length>4)throw new Error(`${key}: ${mats.length} material slots exceeds Prop's four-slot atlas.`);
 const signature=JSON.stringify(mats.map(m=>({...m,name:undefined,signature:undefined,albedo:m.albedo&&path.basename(m.albedo),normal:m.normal&&path.basename(m.normal)}))),set=`sy_${sha(signature).slice(0,12)}`;
 if(!sets.has(set)){sets.set(set,true);atlas(set,mats);}
 // The v5 legacy source files label centimetres, but their object coordinates use the pack's metre-sized convention.
 // Correct that known pack convention explicitly; never guess scale from arbitrary mesh dimensions.
 const authoringScaleCorrection=(config?(packs[pack].scale||1):pack==="pirate"?100:1)*(options.scale||1);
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
 catalog[key]={set,kind:"architecture",...bounds,multi:mats.length>1,slots:mats.map(m=>m.name),leafMaterials:mats.reduce((a,m,i)=>a|(m.leaf?1<<i:0),0),alphaCutoff:mats.some(m=>m.alpha)?.35:.001,
  mesh:`${outRel}/${key}.glb`,albedo:`${outRel}/${set}_albedo.png`,normal:`${outRel}/${set}_normal.png`,triplanarMaterials:mats.reduce((a,m,i)=>a|(m.triplanar?1<<i:0),0),...(config?{layer:options.layer,foliage:!!options.foliage}:{}),original,pack,anchor:"bottom-centred at y=0; source transforms baked",axes:"metres; right-handed; Y up",preRotation:options.preRotation||[0,0,0],sourceUnitMeters:data.sourceUnitMeters,authoringScaleCorrection,sourceSha256:sha(fs.readFileSync(sourceFile))};
 console.log(`${key}: ${bounds.tris} triangles, ${bounds.max.map((v,i)=>(v-bounds.min[i]).toFixed(3)).join(" x ")}m, ${mats.length} materials`);
}
write(path.join(out,"props.json"),JSON.stringify(catalog,null,2)+"\n");
const provenance={creator:"Synty Studios",access:"User-provided, locally owned source packs. No pack downloads or asset redistribution are performed.",
 packs:Object.fromEntries(Object.entries(packs).map(([id,p])=>[id,{folder:p.folder,page:p.page,sourceFiles:p.files.filter(f=>f.endsWith('.fbx')).length,textures:p.textures.size}])),
 importer:{ufbxCommit:UFBX,ufbxLicense:"MIT",ufbxSource:"https://github.com/ufbx/ufbx",geometry:"LOD0 static nodes only; hierarchy/axis/unit transforms baked; inverse-transpose normals; UV/material boundaries and COLOR_0 preserved; bottom-centred pivot; no decimation. Legacy v5 receives an explicit 100x authoring-unit correction; Realm v2 and Isles v1 use FBX units unchanged.",materials:"MaterialList resolves source naming changes. Albedo/alpha plus OpenGL normal RG, roughness B, AO A; at most four atlas slots. Source texture sets shared across compatible assets.",limitations:"Current native mesh path does not consume COLOR_0 or source emission/metalness. No light or transparent glass is inferred from a lantern mesh."},
 selected:selected.map(([key,pack,original,options={}])=>({key,pack,original,...options})),outputs:config?`${outRel} (converted data, committed: a project decision); raw source packs are never copied into the repository`:"models/synty (git-ignored); raw source packs are never copied into the repository"};
write(path.join(out,"source.json"),JSON.stringify(provenance,null,2)+"\n");
if(!config)write(path.join(here,"synty-assets.json"),JSON.stringify(provenance,null,2)+"\n");
console.log(`Prepared ${Object.keys(catalog).length} owned Synty props. Catalog: ${path.join(out,"props.json")}`);
