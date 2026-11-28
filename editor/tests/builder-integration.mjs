// Real RmlUi builder + native renderer/controller. Writes only disposable fixtures.
// Run --prepare-only while another GPU test is active; run normally when cleared.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {assignAuthoringIds,applyAuthoringLayer} from '../tools/authoring.mjs';

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const source=path.join(repo,'examples/palm-island');
const args=process.argv.slice(2),prepare=args.includes('--prepare-only');
const at=args.indexOf('--binary');
const binary=at>=0?path.resolve(args[at+1]):path.join(repo,'build/sgpu-builder.exe');
const output=path.join(repo,'build/editor');fs.mkdirSync(output,{recursive:true});
const work=fs.mkdtempSync(path.join(output,'builder-integration-'));
const write=(name,value)=>fs.writeFileSync(path.join(work,name),JSON.stringify(value,null,2)+'\n');
const read=name=>JSON.parse(fs.readFileSync(path.join(work,name),'utf8'));
const clockId='editor_cca0db62f983b861';
const catalog=JSON.parse(fs.readFileSync(path.join(source,'models/palmcity/catalog.json'),'utf8'));
assert(catalog[clockId],'Import the owned Office clock before running the builder integration test.');
const clock=structuredClone(catalog[clockId]);
for(const part of clock.parts){assert(!part.cut,'Fixture expects the opaque Office clock');part.glb=path.join(source,part.glb);assert(fs.existsSync(part.glb),'Clock model missing: '+part.glb);}
fs.mkdirSync(path.join(work,'models/palmcity'),{recursive:true});
fs.mkdirSync(path.join(work,'.sgpu/editor/thumbnails'),{recursive:true});
const cachedThumbnail=path.join(source,'.sgpu/editor/thumbnails',clockId+'.png');
// A supplied real thumbnail avoids spawning a competing thumbnail renderer.
const preview=fs.existsSync(cachedThumbnail)?cachedThumbnail:path.join(repo,'editor/assets/modern-menus/ICON_ModernMenus_Crate_01_Stroke.png');
fs.copyFileSync(preview,path.join(work,'.sgpu/editor/thumbnails',clockId+'.png'));
write('models/palmcity/catalog.json',{[clockId]:clock});
write('project.json',{info:{name:'RmlUi builder integration fixture'},sgpu:{scene:'scene.json'},renderpass:[{type:'image',code:'void mainImage(out vec4 c,in vec2 p){c=texture(iChannel0,p/iResolution.xy);}',inputs:[{channel:0,type:'scene'}]}]});
const baseline=assignAuthoringIds({schema:1,camera:{position:[0,1.62,3],target:[0,1.62,0],fov:65},
  environment:{sky_top:[.18,.34,.72],sky_horizon:[.66,.76,.9],sun:{direction:[-.4,-.85,-.35],color:[1,.95,.85],intensity:3,shadows:true},ambient:[.22,.25,.3]},
  meshes:[{name:'floor',primitive:'box',size:[20,.4,20]},{name:'wall',primitive:'box',size:[8,4,.2]}],
  materials:[{name:'floor',color:[.2,.27,.3,1],roughness:.8},{name:'wall',color:[.68,.75,.73,1],roughness:.8}],
  entities:[
    {id:1,name:'Fixture / Floor',mesh:'floor',material:'floor',position:[0,-.2,0],editorLocked:true,body:{type:'static',shape:'box',size:[20,.4,20]}},
    {id:2,name:'Fixture / Wall facing +Z',mesh:'wall',material:'wall',position:[0,2,-.1],editorLocked:true,body:{type:'static',shape:'box',size:[8,4,.2]}}
  ]});
write('scene.json',baseline);
const camera={frame:5,action:'camera',position:[0,1.62,3],yaw:0,pitch:0};
const selectClock=[camera,{frame:25,action:'tool-place'},{frame:45,action:'world-click'},{frame:65,action:'asset:'+clockId}];
// Ordinary card clicks choose-and-arm immediately; asset:ID above exercises
// the optional inspect/details route without committing an object.
const placeClock=[...selectClock.slice(0,-1),{frame:65,action:'choose-asset:'+clockId},{frame:110,action:'world-click'}];
const phases=[
  {name:'quick',frames:150,actions:[camera,{frame:45,action:'quick-palette'},{frame:65,action:'choose-asset:'+clockId},{frame:110,action:'world-click'},{frame:125,action:'world-click'}]},
  {name:'palette',frames:95,actions:selectClock},
  {name:'undo',frames:175,actions:[...placeClock,{frame:140,action:'undo'}]},
  {name:'save',frames:260,actions:[...placeClock,{frame:140,action:'undo'},{frame:165,action:'redo'},{frame:195,action:'save'},{frame:215,action:'open-settings'},{frame:235,action:'toggle-manipulation'}]},
  {name:'reopen',frames:95,actions:[camera]}
];
for(const phase of phases)write(phase.name+'-actions.json',phase.actions);
write('fixture.json',{clockId,baselineEntityCount:baseline.entities.length,clockParts:clock.parts.length,binary,phases:phases.map(({name,frames})=>({name,frames}))});
console.log('Builder integration artifacts: '+work);
if(prepare){console.log('Prepared only; no GPU process launched.');process.exit(0);}
assert(fs.existsSync(binary),'Build sgpu-builder.exe first: '+binary);

async function run(phase){
  const flags=['--project',path.join(work,'project.json'),'--repo',repo,'--width','1280','--height','850','--frames',String(phase.frames),'--validation','--ignore-user-input',
    '--automation',path.join(work,phase.name+'-actions.json'),'--report',path.join(work,phase.name+'-report.json'),'--screenshot',path.join(work,phase.name+'.png')];
  const log=fs.openSync(path.join(work,phase.name+'.log'),'w');
  let code;
  try{code=await new Promise((resolve,reject)=>{
    const child=spawn(binary,flags,{cwd:repo,stdio:['ignore',log,log],windowsHide:true});
    const timer=setTimeout(()=>{child.kill();reject(Error(phase.name+' timed out; see '+work));},300000);
    child.on('error',error=>{clearTimeout(timer);reject(error);});child.on('exit',status=>{clearTimeout(timer);resolve(status);});
  });}finally{fs.closeSync(log);}
  assert.equal(code,0,`${phase.name}: builder exit ${code}; see ${work}`);
  const report=read(phase.name+'-report.json');
  assert.equal(report.ok,true,JSON.stringify(report));assert.equal(report.frontend,'RmlUi');assert.equal(report.mode,'build');
  assert.equal(report.validationErrors,0);assert.equal(report.uiErrors,0);assert.equal(report.uiWarnings,0);
  assert.equal(report.documentError,'');assert.equal(report.runtimeError,'');assert.equal(report.screenshotOk,true);
  assert.equal(report.controllerGrounded,true,'Native authoring controller must rest on the fixture floor.');
  assert(Array.isArray(report.sceneEntities),'Report must include sceneEntities in automation mode.');
  assert(report.completedRenders>5,'The native renderer did not advance.');
  const png=fs.readFileSync(path.join(work,phase.name+'.png'));
  assert(png.length>2000,'Composed screenshot is empty');assert.equal(png.subarray(1,4).toString(),'PNG');
  assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],report.clientSize,'Composed screenshot dimensions mismatch');
  return report;
}
function clocks(entities){return entities.filter(e=>e.editorAsset===clockId);}
function rotate(q,v){const [x,y,z,w]=q,[a,b,c]=v;const tx=2*(y*c-z*b),ty=2*(z*a-x*c),tz=2*(x*b-y*a);return [a+w*tx+y*tz-z*ty,b+w*ty+z*tx-x*tz,c+w*tz+x*ty-y*tx];}
function validateClock(entities){
  const placed=clocks(entities);assert.equal(placed.length,clock.parts.length);
  const entity=placed[0];assert.equal(entity.body?.type,'static');assert.equal(entity.body?.shape,'box');
  const front=rotate(entity.rotation,[0,0,1]),up=rotate(entity.rotation,[0,1,0]);
  assert(Math.abs(front[0])<.001&&Math.abs(front[1])<.001&&front[2]>.999,'Clock front must face out from the real +Z wall');
  assert(up[1]>.999,'Clock must remain upright');assert(Math.abs(entity.position[0])<.03&&Math.abs(entity.position[1]-1.62)<.05,'Clock center must match the actual controller aim');
  let backing=Infinity;for(let i=0;i<8;i++){const p=rotate(entity.rotation,[0,1,2].map(k=>(i&(1<<k)?clock.max[k]:clock.min[k])*entity.scale[k]));backing=Math.min(backing,p[2]+entity.position[2]);}
  assert(Math.abs(backing-.003)<.001,'Clock backing must sit 3mm outside wall face, not float or intersect');
  assert(entity.editorId.startsWith('manual:'),'Placed clock lacks persistent authoring identity');
  assert.deepEqual(entity.scale,[1,1,1]);return placed;
}

const quick=await run(phases.find(p=>p.name==='quick'));
assert.equal(quick.paletteVisible,false,'A click after quick placement must not open the full asset browser');
assert.equal(quick.placementArmed,false);assert.equal(quick.tool,0,'Quick placement returns to Select');
assert.equal(quick.carrying,false);validateClock(quick.sceneEntities);
assert.deepEqual(quick.selection,clocks(quick.sceneEntities).map(e=>e.id),'The placed object stays selected');

const palette=await run(phases.find(p=>p.name==='palette'));
assert.equal(palette.paletteVisible,true,'Surface click must open the contextual palette');assert.equal(palette.placementArmed,false);
assert.equal(palette.selectedAssetId,clockId);assert.equal(palette.dirty,false);assert.equal(clocks(palette.sceneEntities).length,0);
assert(Math.abs(palette.targetPoint[2])<.01&&palette.targetNormal[2]>.999,'Palette must anchor to an actual wall raycast');
assert.deepEqual(read('scene.json'),baseline,'Opening the palette modified disk');

const undone=await run(phases.find(p=>p.name==='undo'));
assert.equal(clocks(undone.sceneEntities).length,0,'Undo failed to remove the placed assembly');
assert.equal(undone.sceneEntities.length,baseline.entities.length);assert.deepEqual(read('scene.json'),baseline,'Unsaved edits modified disk');

const saved=await run(phases.find(p=>p.name==='save'));
assert.equal(saved.dirty,false,'Save left authoring changes dirty');assert.equal(saved.paletteVisible,false);
validateClock(saved.sceneEntities);
const disk=read('scene.json'),layer=read('editor.scene.json');validateClock(disk.entities);
assert.equal(layer.added.length,clock.parts.length);assert(fs.existsSync(path.join(work,'scene.generated.json')),'Generated baseline not preserved');
const applied=applyAuthoringLayer(read('scene.generated.json'),layer);assert.deepEqual(applied.conflicts,[]);validateClock(applied.scene.entities);

const reopened=await run(phases.find(p=>p.name==='reopen'));
assert.equal(reopened.dirty,false);validateClock(reopened.sceneEntities);
assert.deepEqual(clocks(reopened.sceneEntities),clocks(disk.entities),'Reopen changed authored clock or physics');
assert.deepEqual(read('scene.json'),disk,'Reopen/controller movement changed saved scene');
console.log('BUILDER_INTEGRATION: PASS (real wall raycast, contextual palette, clock selection/placement, undo, redo, save/reopen, native controller, composited screenshots)');
