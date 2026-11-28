// Launches the real editor against a disposable scene. Never saves Palm Island.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {assignAuthoringIds,applyAuthoringLayer} from '../tools/authoring.mjs';

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const source=path.join(repo,'examples/palm-island');
const work=path.join(repo,'build/editor',`integration-${Date.now()}`);
const binary=path.join(repo,'build/sgpu-editor.exe');
const write=(name,value)=>fs.writeFileSync(path.join(work,name),JSON.stringify(value,null,2));
const read=name=>JSON.parse(fs.readFileSync(path.join(work,name),'utf8'));
fs.mkdirSync(path.join(work,'models/palmcity'),{recursive:true});
const catalog=JSON.parse(fs.readFileSync(path.join(source,'models/palmcity/catalog.json'),'utf8'));
const key='editor_45adc28f826be257';
assert(catalog[key],'Imported Adventure barrel fixture is missing');
const asset=structuredClone(catalog[key]);
for(const part of asset.parts){assert(!part.cut,'Fixture expects an opaque model');part.glb=path.join(source,part.glb);}
const clockKey='editor_cca0db62f983b861',clock=structuredClone(catalog[clockKey]);
assert(clock,'Imported Office wall clock fixture is missing');
for(const part of clock.parts)part.glb=path.join(source,part.glb);
write('models/palmcity/catalog.json',{[key]:asset,[clockKey]:clock});
write('project.json',{info:{name:'Editor integration fixture'},sgpu:{scene:'scene.json'},renderpass:[{type:'image',code:'void mainImage(out vec4 c,in vec2 p){c=texture(iChannel0,p/iResolution.xy);}',inputs:[{channel:0,type:'scene'}]}]});
write('scene.json',assignAuthoringIds({schema:1,camera:{position:[5,4,8],target:[0,0,0],fov:60},
  environment:{sky_top:[.18,.34,.72],sky_horizon:[.66,.76,.9],sun:{direction:[-.4,-.85,-.35],color:[1,.95,.85],intensity:3,shadows:true},ambient:[.22,.25,.3]},
  meshes:[{name:'floor',primitive:'box',size:[20,.4,20]},{name:'cube',primitive:'box',size:[1,1,1]}],
  materials:[{name:'teal',color:[.08,.65,.55,1],roughness:.7}],entities:[
    {id:1,name:'Ground',mesh:'floor',position:[0,-.2,0],editorLocked:true,body:{type:'static',shape:'box',size:[20,.4,20]}},
    {id:10,name:'Test cube',mesh:'cube',material:'teal',position:[0,.5,0],body:{type:'dynamic',shape:'box',size:[1,1,1],mass:5}}
  ]}));

async function run(name,actions=[]){
  write(name+'-actions.json',actions);
  const args=['--project',path.join(work,'project.json'),'--repo',repo,'--width','1280','--height','850','--frames','110','--validation',
    '--automation',path.join(work,name+'-actions.json'),'--report',path.join(work,name+'-report.json'),
    '--screenshot',path.join(work,name+'.png'),'--viewport-screenshot',path.join(work,name+'-viewport.png')];
  const log=fs.openSync(path.join(work,name+'.log'),'w');
  const code=await new Promise((resolve,reject)=>{const proc=spawn(binary,args,{cwd:repo,stdio:['ignore',log,log]});
    const timeout=setTimeout(()=>{proc.kill();reject(Error('Editor integration timed out: '+name));},300000);
    proc.on('error',e=>{clearTimeout(timeout);reject(e);});proc.on('exit',c=>{clearTimeout(timeout);resolve(c);});});
  fs.closeSync(log);assert.equal(code,0,`${name}: editor exited ${code}; see ${work}`);
  const report=read(name+'-report.json');assert(report.ok,JSON.stringify(report));assert.equal(report.validationErrors,0);
  assert.equal(report.documentError,'');assert.equal(report.runtimeError,'');assert.equal(report.conflicts,0);
  assert.deepEqual(report.worldRect,[0,0,...report.clientSize],'World must fill the client with tools open');
  for(const panel of report.panels){const [x,y,w,h]=panel.rect;assert(x>=-1&&y>=-1&&x+w<=report.clientSize[0]+1&&y+h<=report.clientSize[1]+1,`${panel.name} escaped window: ${panel.rect}`);}
  assert(fs.statSync(path.join(work,name+'.png')).size>10000,'Missing UI screenshot');
  assert(fs.statSync(path.join(work,name+'-viewport.png')).size>1000,'Missing native viewport screenshot');
  return report;
}
const camera={frame:5,action:'camera',position:[6,5,9],yaw:-34,pitch:-24};
console.log('Editor integration artifacts: '+work);
let report=await run('author',[
  camera,{frame:10,action:'select',id:10},{frame:15,action:'translate',delta:[2,0,0]},
  {frame:20,action:'duplicate'},{frame:25,action:'translate',delta:[0,0,2]},
  {frame:30,action:'undo'},{frame:35,action:'redo'},
  {frame:40,action:'place',asset:key,position:[-2,0,0]},
  {frame:45,action:'translate',delta:[0,1,0]},{frame:50,action:'undo'},{frame:55,action:'redo'},
  {frame:65,action:'save'}]);
assert.equal(report.dirty,false,'Saved document remained dirty');
const saved=read('scene.json');
assert.deepEqual(saved.entities.find(e=>e.id===10).position,[2,.5,0]);
const duplicate=saved.entities.find(e=>e.id!==10&&e.mesh==='cube');
assert(duplicate,'Duplicate missing');assert.deepEqual(duplicate.position,[2,.5,2]);
const placed=saved.entities.filter(e=>e.editorAsset===key);assert.equal(placed.length,asset.parts.length);
assert(Math.abs(placed[0].position[1]-(1-asset.min[1]))<.0001,'Placed bounds or undo/redo wrong');
assert(fs.existsSync(path.join(work,'editor.scene.json')),'Authoring layer not saved');

report=await run('reopen',[camera,{frame:15,action:'mode',value:'play'},{frame:50,action:'mode',value:'edit'}]);
assert.equal(report.dirty,false,'Play/stop dirtied document');assert.equal(report.entityCount,saved.entities.length);
assert.deepEqual(read('scene.json'),saved,'Play mode changed saved scene');

const baseline=read('scene.generated.json');for(const entity of baseline.entities)entity.id+=100;
baseline.entities.push({id:200,name:'Generator addition',editorId:'generated:Generator addition#0',mesh:'cube',position:[-4,.5,-3]});
const merged=applyAuthoringLayer(baseline,read('editor.scene.json'));
assert.deepEqual(merged.conflicts,[]);write('scene.generated.json',baseline);write('scene.json',merged.scene);
report=await run('regenerated',[camera,{frame:15,action:'select',id:110},{frame:65,action:'save'}]);
assert.equal(report.dirty,false);assert.equal(report.entityCount,saved.entities.length+1);
assert.deepEqual(read('scene.json').entities.find(e=>e.id===110).position,[2,.5,0]);
assert(read('scene.json').entities.some(e=>e.id===200));
const beforeBuilder=read('scene.json');
report=await run('live-builder',[camera,{frame:10,action:'mode',value:'play'},
  {frame:15,action:'player_control',value:false},{frame:20,action:'fullscreen',value:true},
  {frame:30,action:'place_surface',asset:clockKey,position:[1,2,-3],normal:[0,0,1]},
  {frame:35,action:'undo'},{frame:40,action:'redo'},{frame:45,action:'fullscreen',value:false},
  {frame:50,action:'mode',value:'edit'},{frame:55,action:'select_asset',asset:clockKey},{frame:60,action:'search_assets',query:'clock'},
  {frame:65,action:'palette',value:true}]);
assert.equal(report.mode,'edit');assert.equal(report.fullscreen,false);assert.equal(report.paletteVisible,true);
assert.equal(report.dirty,true,'Intentional Play edits must survive Stop');
assert.equal(report.entityCount,beforeBuilder.entities.length+clock.parts.length);
assert.equal(report.selectedEntities[0].editorAsset,clockKey);
assert(Math.abs(report.selectedEntities[0].position[2]-(-3-clock.min[2]+.003))<.0001,'Clock back must meet wall plane');
assert.deepEqual(read('scene.json'),beforeBuilder,'Unsaved Play authoring must not change disk');
console.log('EDITOR_INTEGRATION: PASS (full-window overlay, fullscreen restore, wall placement during Play, native viewport, transforms, undo/redo, duplicate, save/reopen, simulation isolation, generator merge)');
