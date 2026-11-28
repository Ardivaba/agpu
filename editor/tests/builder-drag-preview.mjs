// Deliver RmlUi pointer events without moving the desktop cursor, as remote input can.
// Assert the actual rendered ghost follows them before the object is committed.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const prepared=spawnSync(process.execPath,[path.join(repo,'editor/tests/builder-integration.mjs'),'--prepare-only'],{encoding:'utf8',windowsHide:true});
assert.equal(prepared.status,0,prepared.stderr);
const work=prepared.stdout.match(/Builder integration artifacts: (.+)/)[1].trim();
const fixture=JSON.parse(fs.readFileSync(path.join(work,'fixture.json'),'utf8'));
const act=(frame,action,extra={})=>({frame,action,...extra});
const capture=(frame,name)=>act(frame,'capture',{path:path.join(work,name+'.png')});
const actions=[act(5,'camera',{position:[0,1.62,3],yaw:0,pitch:0}),act(40,'quick-palette'),
 act(60,'search_assets',{query:'clok'}),act(80,'pointer',{asset:fixture.clockId}),act(81,'pointer-down'),
 act(100,'pointer',{x:500,y:400}),capture(135,'left'),act(150,'pointer',{x:850,y:500}),capture(185,'right'),
 act(190,'probe',{path:path.join(work,'held.json')}),act(200,'pointer-up'),act(220,'world-click')];
if(process.argv.includes('--window-events')){
 // Remote/button messages can carry a new position without WM_MOUSEMOVE.
 // Exercise the real window handler, not just RmlUi's synthetic event API.
 actions.splice(actions.findIndex(a=>a.frame===80),1);
 for(const a of actions){
  if(a.action==='pointer-down'){a.action='window-pointer';a.kind='down';a.asset=fixture.clockId;}
  else if(a.action==='pointer-up'){a.action='window-pointer';a.kind='up';a.x=850;a.y=500;}
  else if(a.action==='pointer'){a.action='window-pointer';a.kind='move';}
 }
}
if(process.argv.includes('--cursor'))actions.push(act(10,'toggle-manipulation'),act(20,'pointer',{x:640,y:425}));
fs.writeFileSync(path.join(work,'drag-preview-actions.json'),JSON.stringify(actions));
console.log('Drag preview regression: '+work);
const binaryIndex=process.argv.indexOf('--binary');
const binary=binaryIndex<0?path.join(repo,'build/sgpu-builder.exe'):path.resolve(process.argv[binaryIndex+1]);
const log=fs.openSync(path.join(work,'drag-preview.log'),'w');let run;
try{run=spawnSync(binary,['--repo',repo,'--project',path.join(work,'project.json'),'--width','1280','--height','850','--frames','240',
 '--automation',path.join(work,'drag-preview-actions.json'),'--report',path.join(work,'drag-preview-report.json'),'--ignore-user-input','--validation'],
 {cwd:repo,windowsHide:true,stdio:['ignore',log,log],timeout:180000});}finally{fs.closeSync(log);}
assert.equal(run.status,0,String(run.error??'Frontend exit'));
const report=JSON.parse(fs.readFileSync(path.join(work,'drag-preview-report.json'),'utf8'));
const held=JSON.parse(fs.readFileSync(path.join(work,'held.json'),'utf8'));
assert.equal(held.dragPlacement,true);assert.equal(held.paletteVisible,false);assert.deepEqual(held.selection,[],'No object is placed while held');
assert.equal(report.ok,true);assert.equal(report.uiWarnings,0);assert.equal(report.validationErrors,0);
assert.equal(report.dragPlacement,false);assert.equal(report.paletteVisible,false);assert.equal(report.tool,0);
assert(report.actionLog.includes('drag-asset:'+fixture.clockId),'RmlUi dragstart did not fire');
assert.equal(report.sceneEntities.filter(e=>e.editorAsset===fixture.clockId).length,fixture.clockParts);
const ffmpeg=path.join(repo,'.toolchain/ffmpeg/bin/ffmpeg.exe');
function pixels(name){const decoded=spawnSync(ffmpeg,['-v','error','-i',path.join(work,name+'.png'),'-f','rawvideo','-pix_fmt','rgb24','pipe:1'],{windowsHide:true,maxBuffer:8*1024*1024});assert.equal(decoded.status,0,decoded.stderr.toString());return decoded.stdout;}
function ghostCount(data,x,y){let count=0;for(let row=y-65;row<y+65;row++)for(let col=x-65;col<x+65;col++){
 const at=(row*1280+col)*3,r=data[at],g=data[at+1],b=data[at+2];if(g-r>15&&b-r>8&&g>b)count++;
}return count;}
const left=pixels('left'),right=pixels('right');
assert(ghostCount(left,500,400)>300,'First held preview is missing at the delivered pointer');
assert(ghostCount(right,850,500)>300,'Preview did not follow the second pointer position');
assert(ghostCount(right,500,400)<30,'Old preview remained behind after moving');
assert.equal(JSON.parse(fs.readFileSync(path.join(work,'scene.json'),'utf8')).entities.length,fixture.baselineEntityCount,'Preview/placement saved unexpectedly');
console.log('PASS: rendered ghost follows delivered pointer events, palette stays hidden, release places once, next click stays in Select.');
