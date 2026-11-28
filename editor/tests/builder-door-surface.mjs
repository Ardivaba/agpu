// Real Palm door + anchor in the island: Surface preview must survive release.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const wall=process.argv.includes('--wall');
const project=path.join(repo,'examples/palm-island');
const sceneFile=path.join(project,'scene.json'),original=fs.readFileSync(sceneFile,'utf8');
const layer=path.join(project,'editor.scene.json'),layerBefore=fs.existsSync(layer)?fs.readFileSync(layer,'utf8'):null;
const scene=JSON.parse(original),door=scene.entities.find(e=>e.id===10197),anchor=scene.entities.find(e=>e.id===10196);
const work=fs.mkdtempSync(path.join(repo,'build/editor/builder-door-surface-'));
const act=(frame,action,extra={})=>({frame,action,...extra});
const camera=(frame,position,yaw=0,pitch=0)=>act(frame,'camera',{position,yaw,pitch});
const probe=(frame,name)=>act(frame,'probe',{path:path.join(work,name+'.json')});
const actions=[camera(5,[-98.15,6.82,-32.5]),act(20,'select-assembly',{id:door.id}),probe(25,'selected'),
 act(30,'tool-move'),act(35,'toggle-surface'),act(40,'begin-transform'),
 camera(55,[-93,6.82,-31],0,wall?0:-45),probe(85,'preview'),act(86,'capture',{path:path.join(work,'preview.png')}),act(87,'runtime-probe',{path:path.join(work,'preview-runtime.json')}),
 act(90,'end-transform'),probe(110,'released'),act(115,'capture',{path:path.join(work,'released.png')}),
 probe(160,'settled'),act(161,'runtime-probe',{path:path.join(work,'settled-runtime.json')}),act(165,'undo'),probe(180,'undo'),act(185,'redo'),probe(210,'redo')];
for(const a of actions)if(a.frame>5)a.frame+=100;
fs.writeFileSync(path.join(work,'actions.json'),JSON.stringify(actions));
console.log('Door Surface regression: '+work);
const env={...process.env,SGPU_PROGRESSIVE:'0',SGPU_KERNEL_INDIRECT:'1',SGPU_COMPILE_O_BUDGET_MS:'0'};
if(!env.SGPU_GSC&&fs.existsSync('C:/w/gsc-skin/gsc.exe'))env.SGPU_GSC='C:/w/gsc-skin/gsc.exe';
const log=fs.openSync(path.join(work,'run.log'),'w');let run;
try{run=spawnSync(path.join(repo,'build/sgpu-builder.exe'),['--repo',repo,'--project',path.join(project,'project.json'),'--width','1280','--height','850','--frames','325','--automation',path.join(work,'actions.json'),'--report',path.join(work,'report.json'),'--ignore-user-input','--validation'],{cwd:repo,env,windowsHide:true,stdio:['ignore',log,log],timeout:300000});}finally{fs.closeSync(log);}
const read=name=>JSON.parse(fs.readFileSync(path.join(work,name+'.json'),'utf8'));
assert.equal(run.status,0,String(run.error??'Frontend exit'));
assert(read('selected').selection.includes(anchor.id)&&read('selected').selection.includes(door.id),'Select the real door, its parts and hinge anchor');
const report=read('report');assert.equal(report.ok,true,report.documentError||report.runtimeError);
assert.equal(read('preview').carrying,true);assert.equal(read('released').carrying,false);
assert.notDeepEqual(read('released').selectionPosition,anchor.position,'Door must not snap back on release');
assert.deepEqual(read('settled').selectionPosition,read('released').selectionPosition);
assert(read('undo').selectionPosition.every((v,n)=>Math.abs(v-anchor.position[n])<1e-4));
assert.deepEqual(read('redo').selectionPosition,read('released').selectionPosition);
const movedDoor=report.sceneEntities.find(e=>e.id===door.id),movedAnchor=report.sceneEntities.find(e=>e.id===anchor.id);
const hinge=movedDoor.components.find(c=>c.type==='PalmDoor').Hinge;
for(const id of [door.id,anchor.id]){
 const preview=read('preview-runtime').entities.find(e=>e.id===id),settled=read('settled-runtime').entities.find(e=>e.id===id),authored=report.sceneEntities.find(e=>e.id===id);
 for(const field of ['position','rotation','scale'])for(let n=0;n<(authored[field]?.length??0);n++){
  assert(Math.abs((preview[field]?.[n]??(field==='scale'?1:0))-authored[field][n])<1e-4,field+' preview must match committed door');
  assert(Math.abs((settled[field]?.[n]??(field==='scale'?1:0))-authored[field][n])<1e-4,field+' rendered door must stay committed');
 }
}
assert(hinge.every((v,n)=>Math.abs(v-movedAnchor.position[n])<1e-4),'Door hinge stays with its anchor');
assert(Math.abs(movedDoor.rotation[0])+Math.abs(movedDoor.rotation[2])<1e-5,'Door stays upright');
assert.equal(fs.readFileSync(sceneFile,'utf8'),original,'Test must not save the island');
assert.equal(fs.existsSync(layer)?fs.readFileSync(layer,'utf8'):null,layerBefore);
console.log('PASS: actual mansion door and hinge move, release, settle, undo and redo with Surface enabled.');
