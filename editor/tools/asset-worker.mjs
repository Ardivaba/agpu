// Background asset import / native-rendered thumbnail worker. No game scripts run.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const [mode,projectArg,key]=process.argv.slice(2),project=path.resolve(projectArg||'.');
if(!['thumbnail','import'].includes(mode)||!key)throw Error('Usage: asset-worker.mjs thumbnail|import PROJECT ASSET_ID');
if(mode==='import'){
  const importer=path.join(project,'tools/import-assets.mjs');
  if(!fs.existsSync(importer))throw Error('This project has no Synty source importer. Open Palm Island to import owned packs.');
  const run=spawnSync(process.execPath,[importer,'--catalog-asset',key],{cwd:repo,windowsHide:true,stdio:'inherit'});
  process.exit(run.status??1);
}
if(!/^[a-zA-Z0-9_-]+$/.test(key))throw Error('Unsafe imported asset key');
const catalog=JSON.parse(fs.readFileSync(path.join(project,'models/palmcity/catalog.json'),'utf8')),asset=catalog[key];
if(!asset)throw Error('Unknown imported asset '+key);
const out=path.join(project,'.sgpu/editor/thumbnails'),work=path.join(project,'.sgpu/editor/thumbnail-projects');
fs.mkdirSync(out,{recursive:true});fs.mkdirSync(work,{recursive:true});
const png=path.join(out,key+'.png');if(fs.existsSync(png))process.exit(0);
const span=asset.max.map((x,i)=>x-asset.min[i]),center=asset.max.map((x,i)=>(x+asset.min[i])/2),radius=Math.max(.1,Math.hypot(...span)*.5);
const distance=radius/Math.sin(22.5*Math.PI/180)*1.12,direction=[.65,.42,1],length=Math.hypot(...direction);
const meshes=[],entities=[],materials=[];
for(const [i,part]of asset.parts.entries()){
  const name='asset'+i;meshes.push({name,gltf:path.join(project,part.glb)});
  const e={id:i+1,name,mesh:name,position:[0,0,0]};
  if(part.cut){e.material='cut'+i;materials.push(part.cut==='glass'?{name:e.material,color:[.62,.82,.92,1],opacity:.32,translucent:true,twoSided:true,roughness:.04}:{name:e.material,texture:path.join(project,'models/palmcity/textures',part.cut+'.png'),alphaTest:true,twoSided:true});}
  entities.push(e);
}
const scene={schema:1,camera:{position:center.map((v,i)=>v+direction[i]/length*distance),target:center,fov:45,near:Math.max(.001,radius*.001),far:distance*10},
  environment:{sky_top:[.055,.09,.10],sky_horizon:[.09,.14,.15],sky_ground:[.045,.065,.07],sun:{direction:[-.5,-.8,-.4],intensity:2.3,color:[1,.94,.84]},ambient:[.42,.46,.5],exposure:1},meshes,materials,entities};
const sceneFile=path.join(work,key+'-scene.json'),projectFile=path.join(work,key+'.json');
fs.writeFileSync(sceneFile,JSON.stringify(scene));
fs.writeFileSync(projectFile,JSON.stringify({info:{name:'Synty asset preview'},renderpass:[{type:'image',code:'void mainImage(out vec4 c,in vec2 p){c=texture(iChannel0,p/iResolution.xy);}',inputs:[{channel:0,type:'scene'}]}],sgpu:{scene:sceneFile}}));
const tmp=path.join(out,key+'.tmp.png');
const result=spawnSync(path.join(repo,'build/sgpu-player.exe'),[projectFile,'--headless','--frames','4','--width','320','--height','240','--tools',path.join(repo,'.toolchain'),'--cache',path.join(project,'.sgpu/editor/thumbnail-cache'),'--screenshot',tmp],{cwd:repo,windowsHide:true,encoding:'utf8',timeout:120000,maxBuffer:8*1024*1024});
if(result.status!==0||!fs.existsSync(tmp))throw Error(result.stderr||result.stdout||String(result.error));
fs.renameSync(tmp,png);console.log(png);
