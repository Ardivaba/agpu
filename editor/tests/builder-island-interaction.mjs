// Full island, real window-message routes, no saved edits. Includes a hover cost comparison.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const project=path.join(repo,'examples/palm-island');
const originals=new Map(['scene.json','editor.scene.json'].map(f=>[f,fs.existsSync(path.join(project,f))?fs.readFileSync(path.join(project,f),'utf8'):null]));
const clock='editor_cca0db62f983b861';
const work=fs.mkdtempSync(path.join(repo,'build/editor/island-interaction-'));
const env={...process.env,SGPU_PROGRESSIVE:'0',SGPU_KERNEL_INDIRECT:'1',SGPU_COMPILE_O_BUDGET_MS:'0'};
if(!env.SGPU_GSC&&fs.existsSync('C:/w/gsc-skin/gsc.exe'))env.SGPU_GSC='C:/w/gsc-skin/gsc.exe';
const act=(frame,action,extra={})=>({frame,action,...extra});
const results={};
console.log('Island interaction: '+work);
for(const phase of ['baseline','hover','drag']){
 const dir=path.join(work,phase);fs.mkdirSync(dir);
 const actions=[act(5,'camera',{position:[-93,6.82,-31],yaw:0,pitch:0})];
 if(phase==='hover')actions.push(act(100,'shift',{held:true}));
 if(phase==='drag')actions.push(act(180,'capture',{path:path.join(dir,'before.png')}),act(190,'shift',{held:true}),
  act(200,'window-pointer',{window:'viewport',kind:'right',x:640,y:425}),act(220,'search_assets',{query:'clok'}),
  act(240,'window-pointer',{kind:'down',asset:clock}),act(260,'window-pointer',{x:500,y:400}),
  act(300,'capture',{path:path.join(dir,'left.png')}),act(310,'probe',{path:path.join(dir,'held.json')}),
  act(330,'window-pointer',{x:850,y:500}),act(350,'capture',{path:path.join(dir,'right.png')}),
  act(370,'window-pointer',{kind:'up',x:850,y:500}),act(380,'shift',{held:false}),
  act(400,'world-click'),act(410,'probe',{path:path.join(dir,'released.json')}));
 fs.writeFileSync(path.join(dir,'actions.json'),JSON.stringify(actions));
 const log=fs.openSync(path.join(dir,'run.log'),'w');let run;
 try{run=spawnSync(path.join(repo,'build/sgpu-builder.exe'),['--repo',repo,'--project',path.join(project,'project.json'),
  '--width','1280','--height','850','--frames',phase==='drag'?'440':'360','--ignore-user-input','--validation',
  '--automation',path.join(dir,'actions.json'),'--report',path.join(dir,'report.json')],{cwd:repo,env,windowsHide:true,stdio:['ignore',log,log],timeout:300000});}finally{fs.closeSync(log);}
 assert.equal(run.status,0,String(run.error??phase+' exit'));
 const r=JSON.parse(fs.readFileSync(path.join(dir,'report.json'),'utf8'));results[phase]=r;
 assert.equal(r.ok,true,r.runtimeError||r.documentError);assert.equal(r.validationErrors,0);assert.equal(r.uiErrors,0);
 if(phase==='drag'){
  const held=JSON.parse(fs.readFileSync(path.join(dir,'held.json'),'utf8'));
  assert.equal(held.dragPlacement,true);assert.equal(held.paletteVisible,false);assert.equal(held.selectedAssetId,clock);
  assert.equal(r.dragPlacement,false);assert.equal(r.paletteVisible,false);assert.equal(r.tool,0);
  assert.equal(r.sceneEntities.filter(e=>e.editorAsset===clock).length,results.baseline.sceneEntities.filter(e=>e.editorAsset===clock).length+1);
  const ffmpeg=path.join(repo,'.toolchain/ffmpeg/bin/ffmpeg.exe');
  const pixels=name=>{const p=spawnSync(ffmpeg,['-v','error','-i',path.join(dir,name+'.png'),'-f','rawvideo','-pix_fmt','rgb24','pipe:1'],{windowsHide:true,maxBuffer:8*1024*1024});assert.equal(p.status,0);return p.stdout;};
  const before=pixels('before');
  for(const [name,x,y] of [['left',500,400],['right',850,500]]){
   const data=pixels(name);let ghost=0;
   for(let row=y-70;row<y+70;row++)for(let col=x-70;col<x+70;col++){
    const i=(row*1280+col)*3;if(data[i+1]-data[i]>15&&data[i+2]-data[i]>8&&data[i+1]>data[i+2]&&Math.abs(data[i]-before[i])+Math.abs(data[i+1]-before[i+1])+Math.abs(data[i+2]-before[i+2])>20)ghost++;
   }
   assert(ghost>100,name+' missing actual rendered clock preview: '+ghost);
  }
 }
 console.log(phase+': PASS, '+r.frameMilliseconds.toFixed(2)+' ms/frame');
}
for(const [file,before] of originals)assert.equal(fs.existsSync(path.join(project,file))?fs.readFileSync(path.join(project,file),'utf8'):null,before,'Test saved '+file);
console.log('Hover frame cost delta: '+(results.hover.frameMilliseconds-results.baseline.frameMilliseconds).toFixed(2)+' ms');
