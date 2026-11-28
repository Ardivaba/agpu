// Highlight-before-click uses actual GPU picking, while preserving world selection.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const prepared=spawnSync(process.execPath,[path.join(repo,'editor/tests/builder-integration.mjs'),'--prepare-only'],{encoding:'utf8',windowsHide:true});
assert.equal(prepared.status,0,prepared.stderr);
const work=prepared.stdout.match(/Builder integration artifacts: (.+)/)[1].trim();
const scenePath=path.join(work,'scene.json'),scene=JSON.parse(fs.readFileSync(scenePath,'utf8'));
scene.meshes.push({name:'selectable',primitive:'box',size:[.7,.7,.7]});
scene.entities.push({id:3,name:'Selectable fixture',mesh:'selectable',material:'wall',position:[0,1.62,1],body:{type:'static',shape:'box',size:[.7,.7,.7]}});
scene.entities.push({id:4,name:'Other fixture',mesh:'selectable',material:'wall',position:[1.5,1.62,1],body:{type:'static',shape:'box',size:[.7,.7,.7]}});
fs.writeFileSync(scenePath,JSON.stringify(scene));
const projectPath=path.join(work,'project.json'),project=JSON.parse(fs.readFileSync(projectPath,'utf8'));
project.resolutionScale=.63;fs.writeFileSync(projectPath,JSON.stringify(project));
const act=(frame,action,extra={})=>({frame,action,...extra});
const probe=(frame,name)=>act(frame,'probe',{path:path.join(work,name+'.json')});
const actions=[act(5,'camera',{position:[0,1.62,3],yaw:0,pitch:0}),act(25,'shift',{held:true}),probe(70,'fps'),
 act(75,'capture',{path:path.join(work,'hover.png')}),act(80,'select-object'),probe(85,'selected'),act(90,'shift',{held:false}),probe(100,'released'),
 act(110,'toggle-manipulation'),act(115,'pointer',{x:640,y:425}),act(120,'shift',{held:true}),probe(160,'cursor'),
 act(161,'object:4'),act(165,'window-pointer',{window:'viewport',kind:'down',x:640,y:425}),act(165,'pointer',{x:1100,y:800}),
 act(166,'window-pointer',{window:'viewport',kind:'up',x:1100,y:800}),probe(167,'click-position'),
 act(168,'object:4'),act(169,'window-pointer',{kind:'down',x:640,y:425}),act(169,'pointer',{x:1100,y:800}),
 act(170,'window-pointer',{kind:'up',x:1100,y:800}),probe(172,'host-click-position'),
 act(170,'pointer',{x:1100,y:800}),probe(210,'protected'),act(220,'select-object'),probe(230,'protected-click'),
 act(235,'shift',{held:false}),act(237,'window-pointer',{window:'viewport',kind:'down',x:1140,y:425}),
 act(238,'window-pointer',{window:'viewport',kind:'up',x:1140,y:425}),probe(239,'plain-window'),act(240,'world-click'),probe(250,'ordinary'),
 act(255,'toggle-manipulation'),act(260,'shift',{held:true}),probe(310,'before-turn'),
 act(315,'camera',{position:[0,1.62,3],yaw:40,pitch:0}),probe(317,'after-turn'),probe(355,'turned'),
 act(360,'camera',{position:[0,1.62,3],yaw:0,pitch:0}),probe(410,'returned'),
 act(415,'camera',{position:[3,1.62,3],yaw:0,pitch:0}),probe(417,'after-translation'),probe(455,'translated')];
actions.push(act(475,'camera',{position:[0,1.62,3],yaw:0,pitch:0}));
for(let n=0;n<16;n++){actions.push(act(530+n*3,'camera',{position:[0,1.62,3],yaw:(n+1)*.1,pitch:0}),probe(532+n*3,'moving-'+n));}
fs.writeFileSync(path.join(work,'actions.json'),JSON.stringify(actions));
console.log('Selection preview: '+work);
const log=fs.openSync(path.join(work,'run.log'),'w');let run;
try{run=spawnSync(path.join(repo,'build/sgpu-builder.exe'),['--repo',repo,'--project',path.join(work,'project.json'),'--width','1280','--height','850','--frames','590',
 '--automation',path.join(work,'actions.json'),'--report',path.join(work,'report.json'),'--ignore-user-input','--validation'],{cwd:repo,windowsHide:true,stdio:['ignore',log,log],timeout:180000});}finally{fs.closeSync(log);}
assert.equal(run.status,0,String(run.error??'Frontend exit'));
const read=name=>JSON.parse(fs.readFileSync(path.join(work,name+'.json'),'utf8'));
assert.equal(read('report').ok,true);
assert.deepEqual(read('fps').hoverSelection,[3]);assert.deepEqual(read('fps').selection,[],'Hover must not select');
assert.deepEqual(read('selected').selection,[3]);assert.deepEqual(read('released').hoverSelection,[]);
assert.deepEqual(read('cursor').hoverSelection,[3]);assert.deepEqual(read('protected').hoverSelection,[]);
assert.deepEqual(read('click-position').selection,[3],'Select where the button went down even if the pointer moves before the next tick');
assert.deepEqual(read('host-click-position').selection,[3],'Host-delivered clicks must select the same object as viewport clicks');
assert.deepEqual(read('plain-window').selection,[3],'A normal window click must not select another object');
assert.deepEqual(read('protected-click').selection,[3]);assert.deepEqual(read('ordinary').selection,[3]);
assert.deepEqual(read('before-turn').hoverSelection,[3]);assert.deepEqual(read('after-turn').hoverSelection,[4],'Highlight the newly aimed object after turning');
assert.deepEqual(read('turned').hoverSelection,[4]);assert.deepEqual(read('returned').hoverSelection,[3]);
assert.deepEqual(read('after-translation').hoverSelection,[],'Never highlight a pick from the previous camera position');assert.deepEqual(read('translated').hoverSelection,[]);
assert(Array.from({length:16},(_,n)=>read('moving-'+n).hoverSelection.includes(3)).filter(Boolean).length>=12,'Highlight must remain usable while looking around');
assert.deepEqual(JSON.parse(fs.readFileSync(scenePath,'utf8')),scene);
console.log('PASS: Shift previews eligible FPS/cursor selection; release clears hover; protected and plain clicks preserve selection.');
