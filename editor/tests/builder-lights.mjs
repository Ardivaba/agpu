// Exercise actual RmlUi light controls and the Palm renderer without saving edits.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const project=path.join(repo,'examples/palm-island');
const baseline=fs.readFileSync(path.join(project,'scene.json'),'utf8'),scene=JSON.parse(baseline);
const parent=scene.entities.find(e=>e.name==='Casino / Office / executive U desk');assert(parent,'Office desk required');
const layer=path.join(project,'editor.scene.json'),layerBefore=fs.existsSync(layer)?fs.readFileSync(layer,'utf8'):null;
const out=path.join(repo,'build/editor');fs.mkdirSync(out,{recursive:true});
const work=fs.mkdtempSync(path.join(out,'builder-lights-'));
const write=(name,data)=>fs.writeFileSync(path.join(work,name),JSON.stringify(data,null,2));
const field=(frame,id,value)=>({frame,action:'set-field',id,value:String(value)});
const act=(frame,action)=>({frame,action});
write('actions.json',[
 {frame:5,action:'camera',position:[11,6.82,-18.5],yaw:0,pitch:-12},act(10,'toggle-night'),
 {frame:25,action:'capture',path:path.join(work,'before.png')},act(30,'open-lights'),
 field(35,'lp-intensity',20),field(35,'lp-tint-x',.2),field(35,'lp-tint-y',1),field(35,'lp-tint-z',.8),act(40,'place-light'),
 {frame:50,action:'probe',path:path.join(work,'preview.json')},
 {frame:55,action:'capture',path:path.join(work,'preview.png')},act(60,'world-click'),
 act(70,'open-lights'),field(72,'lp-range','nan'),act(74,'apply-light-panel'),
 {frame:76,action:'probe',path:path.join(work,'invalid.json')},field(78,'lp-range',8),act(80,'apply-light-panel'),act(85,'close-lights'),
 {frame:90,action:'capture',path:path.join(work,'point.png')},act(100,'object:'+parent.id),act(105,'open-lights'),act(110,'light-new'),act(115,'light-type-spot'),
 field(120,'lp-offset-x',0),field(120,'lp-offset-y',2.5),field(120,'lp-offset-z',0),field(120,'lp-intensity',12),field(120,'lp-range',7),act(125,'attach-light'),
 act(128,'light-detach'),{frame:130,action:'probe',path:path.join(work,'detached.json')},act(132,'undo'),
 {frame:134,action:'probe',path:path.join(work,'reattached.json')},{frame:135,action:'capture',path:path.join(work,'panel.png')},act(140,'close-lights'),act(145,'object:'+parent.id),act(150,'toggle-advanced'),
 field(155,'tx',parent.position[0]+.5),act(160,'apply-transform'),act(165,'close-advanced'),
 {frame:185,action:'capture',path:path.join(work,'attached.png')},
 act(195,'open-lights'),act(200,'light-new'),act(205,'place-light'),
 {frame:220,action:'key',key:27},{frame:230,action:'probe',path:path.join(work,'cancelled.json')},
 // Deselect before testing marker visibility: selected-handle display must not
 // hide a broken occlusion result or make the reselection assertion vacuous.
 act(235,'object:'+parent.id),{frame:240,action:'shift',held:true},
 {frame:280,action:'pointer-marker',id:1000000},
 {frame:295,action:'probe',path:path.join(work,'point-hover.json')},act(300,'select-object'),
 {frame:310,action:'probe',path:path.join(work,'point-reselected.json')},
 {frame:315,action:'shift',held:false},{frame:320,action:'capture',path:path.join(work,'point-reselected.png')}
]);
const env={...process.env,SGPU_PROGRESSIVE:'0',SGPU_KERNEL_INDIRECT:'1',SGPU_COMPILE_O_BUDGET_MS:'0'};
if(!env.SGPU_GSC&&fs.existsSync('C:/w/gsc-skin/gsc.exe'))env.SGPU_GSC='C:/w/gsc-skin/gsc.exe';
console.log('Native light integration: '+work);
const log=fs.openSync(path.join(work,'run.log'),'w');let result;
try{result=spawnSync(path.join(repo,'build/sgpu-builder.exe'),['--repo',repo,'--project',path.join(project,'project.json'),'--width','1280','--height','850','--frames','330','--automation',path.join(work,'actions.json'),'--report',path.join(work,'report.json'),'--ignore-user-input','--validation'],{cwd:repo,env,windowsHide:true,stdio:['ignore',log,log],timeout:300000});}finally{fs.closeSync(log);}
assert.equal(result.status,0,String(result.error??'Frontend exit'));
const report=JSON.parse(fs.readFileSync(path.join(work,'report.json'),'utf8'));
assert.equal(report.ok,true);assert.equal(report.uiWarnings,0);assert.equal(report.validationErrors,0);
const preview=JSON.parse(fs.readFileSync(path.join(work,'preview.json'),'utf8'));
assert.equal(preview.lightPlacing,true);assert.equal(preview.lightsOpen,false,'Placement must show the world, not the panel');
const cancelled=JSON.parse(fs.readFileSync(path.join(work,'cancelled.json'),'utf8'));
assert.equal(cancelled.lightPlacing,false);assert.equal(cancelled.playerControl,false,'Escape must release camera capture');
const invalid=JSON.parse(fs.readFileSync(path.join(work,'invalid.json'),'utf8'));assert.equal(invalid.lightRange,10,'Invalid input must not corrupt the light draft');
const detached=JSON.parse(fs.readFileSync(path.join(work,'detached.json'),'utf8')),reattached=JSON.parse(fs.readFileSync(path.join(work,'reattached.json'),'utf8'));
assert.equal(detached.lightRoot,0);assert.equal(reattached.lightRoot,parent.id,'Undo must refresh the panel to the restored attachment');
for(let n=0;n<3;n++)assert(Math.abs(detached.lightPosition[n]-reattached.lightPosition[n])<1e-5,'Detach changed the world position');
const originalIds=new Set(scene.entities.map(e=>e.id));const added=report.sceneEntities.filter(e=>!originalIds.has(e.id));assert.equal(added.length,2);
const component=(e,type)=>e.components?.find(c=>c.type===type);
const spot=added.find(e=>component(e,'PalmPropPart')),point=added.find(e=>!component(e,'PalmPropPart'));assert(spot&&point);
const hovered=JSON.parse(fs.readFileSync(path.join(work,'point-hover.json'),'utf8')),reselected=JSON.parse(fs.readFileSync(path.join(work,'point-reselected.json'),'utf8'));
assert.deepEqual(hovered.selection,[parent.id],'Point must be deselected before its visibility is checked');
assert(hovered.hoverSelection.includes(point.id),'Unselected point light must pass occlusion and be hovered by Shift');
assert.deepEqual(reselected.selection,[point.id],'Shift selection must reselect the newly placed point marker');
assert.equal(component(point,'SyntyLamp').Intensity,20);assert.equal(component(point,'SyntyLamp').Cone,0);
assert.equal(component(point,'SyntyLamp').Range,8,'Dedicated light Apply failed');
assert.equal(component(spot,'SyntyLamp').Intensity,12);assert.equal(component(spot,'SyntyLamp').Range,7);assert(component(spot,'SyntyLamp').Cone>0);
assert.equal(component(spot,'PalmPropPart').Root,parent.id);assert.equal(spot.editorLight.localOffset[1],2.5);
const moved=report.sceneEntities.find(e=>e.id===parent.id);assert(Math.abs(moved.position[0]-parent.position[0]-.5)<1e-5);
assert(Math.abs(spot.position[0]-moved.position[0])<1e-5);assert(Math.abs(spot.position[1]-moved.position[1]-2.5*(parent.scale?.[1]??1))<1e-5);
assert.equal(fs.readFileSync(path.join(project,'scene.json'),'utf8'),baseline,'Authored scene changed without save');
assert.equal(fs.existsSync(layer)?fs.readFileSync(layer,'utf8'):null,layerBefore,'Authoring layer changed without save');
console.log('Actual point/spot controls, attachments, parent movement and deselected point marker reselection PASS; no scene files changed.');
