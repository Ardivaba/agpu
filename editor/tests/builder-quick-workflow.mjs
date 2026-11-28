// Real RmlUi pointer sequences, including source imports, cancellation and fast input.
// Every phase gets a disposable project; the authored Palm Island is never written.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const source=path.join(repo,'examples/palm-island');
const args=process.argv.slice(2),bi=args.indexOf('--binary');
const binary=bi<0?path.join(repo,'build/sgpu-builder.exe'):path.resolve(args[bi+1]);
const act=(frame,action,extra={})=>({frame,action,...extra});
const phases=['shift-click','fast-drag','cancel-queued-drag','held-import','released-import','cancel-import','failed-import'];
const pi=args.indexOf('--phase');
for(const phase of pi<0?phases:[args[pi+1]]){
  const prepared=spawnSync(process.execPath,[path.join(repo,'editor/tests/builder-integration.mjs'),'--prepare-only'],{encoding:'utf8',windowsHide:true});
  assert.equal(prepared.status,0,prepared.stderr);
  const work=prepared.stdout.match(/Builder integration artifacts: (.+)/)[1].trim();
  const fixture=JSON.parse(fs.readFileSync(path.join(work,'fixture.json'),'utf8'));
  const catalogPath=path.join(work,'models/palmcity/catalog.json');
  const catalog=JSON.parse(fs.readFileSync(catalogPath,'utf8'));
  const importing=phase.endsWith('import'),sourceId=catalog[fixture.clockId].sourceAssetId;
  assert(sourceId,'Clock source identity missing');
  if(importing){
    fs.writeFileSync(catalogPath,'{}');
    fs.cpSync(path.join(source,'tools'),path.join(work,'tools'),{recursive:true});
    const importer=path.join(work,'tools/import-assets.mjs');
    let code=fs.readFileSync(importer,'utf8').replace("repo = path.resolve(root, '../..')",'repo = '+JSON.stringify(repo));
    assert(code.includes('repo = '+JSON.stringify(repo)),'Fixture importer root was not redirected');
    // Delay only the fixture importer to reliably exercise release/cancel before ready.
    code='await new Promise(resolve=>setTimeout(resolve,1200));\n'+code;
    if(phase==='failed-import')code='await new Promise(resolve=>setTimeout(resolve,1200)); throw new Error("Intentional fixture import failure");';
    fs.writeFileSync(importer,code);
  }
  const id=importing?sourceId:fixture.clockId;
  const actions=[act(5,'camera',{position:[0,1.62,3],yaw:0,pitch:0}),act(30,'quick-palette'),
    act(40,'search_assets',{query:'clok'}),act(55,'shift',{held:true}),act(60,'pointer',{asset:id,modifiers:2}),act(61,'pointer-down',{modifiers:2})];
  let frames=220;
  if(phase==='shift-click')actions.push(act(62,'pointer-up',{modifiers:2}),act(70,'probe',{path:path.join(work,'armed.json')}),act(80,'shift',{held:false}),act(100,'world-click'),act(150,'world-click'));
  else {
    actions.push(act(62,'pointer',{x:500,y:400,modifiers:2}));
    if(phase==='fast-drag')actions.push(act(62,'pointer-up',{modifiers:2}),act(70,'shift',{held:false}),act(100,'world-click'));
    else if(phase==='cancel-queued-drag')actions.push(act(62,'key',{key:27}),act(64,'pointer-up',{modifiers:2}),act(70,'shift',{held:false}),act(100,'world-click'));
    else {
      frames=1600;
      actions.push(act(70,'probe',{path:path.join(work,'pending.json')}));
      if(phase!=='held-import')actions.push(act(72,'pointer-up',{modifiers:2}));
      actions.push(act(80,'shift',{held:false}));
      if(phase==='cancel-import')actions.push(act(82,'key',{key:27}));
      actions.push(act(1400,'probe',{path:path.join(work,'ready.json')}),act(1420,'capture',{path:path.join(work,'ready.png')}));
      if(phase==='held-import')actions.push(act(1450,'pointer-up'));
      if(phase==='released-import')actions.push(act(1450,'world-click'));
      actions.push(act(1500,'world-click'));
    }
  }
  fs.writeFileSync(path.join(work,'actions.json'),JSON.stringify(actions));
  console.log(`${phase}: ${work}`);
  const log=fs.openSync(path.join(work,'run.log'),'w');let run;
  try{run=spawnSync(binary,['--repo',repo,'--project',path.join(work,'project.json'),'--width','1280','--height','850','--frames',String(frames),
    '--automation',path.join(work,'actions.json'),'--report',path.join(work,'report.json'),'--ignore-user-input','--validation'],
    {cwd:repo,windowsHide:true,stdio:['ignore',log,log],timeout:240000});}finally{fs.closeSync(log);}
  assert.equal(run.status,0,String(run.error??'Frontend exit'));
  const read=name=>JSON.parse(fs.readFileSync(path.join(work,name+'.json'),'utf8'));
  const report=read('report');assert.equal(report.ok,true);assert.equal(report.uiWarnings,0);assert.equal(report.validationErrors,0);
  assert.equal(report.paletteVisible,false,phase+': full asset browser reopened');
  assert.equal(report.dragPlacement,false);assert.equal(report.placementArmed,false);assert.equal(report.tool,0);
  const canceled=phase==='cancel-import'||phase==='failed-import'||phase==='cancel-queued-drag';
  assert.equal(report.sceneEntities.filter(e=>e.editorAsset===fixture.clockId).length,canceled?0:fixture.clockParts);
  if(importing){
    const pending=read('pending');assert.equal(pending.paletteVisible,false);assert(pending.pendingAssetImport,'Import must actually be pending during gesture');
    const ready=read('ready');assert.equal(ready.pendingAssetImport,'','Import did not finish within test budget');
    assert.equal(ready.placementArmed,!canceled);assert.equal(ready.dragPlacement,phase==='held-import');
    if(!canceled)assert.equal(ready.selectedAssetId,fixture.clockId);
  }else if(phase==='shift-click'){
    const armed=read('armed');assert.equal(armed.paletteVisible,false,'Held Shift must choose, not inspect in the full browser');assert.equal(armed.placementArmed,true);
  }
  assert.equal(read('scene').entities.length,fixture.baselineEntityCount,'Workflow saved edits implicitly');
  console.log('PASS '+phase);
}
