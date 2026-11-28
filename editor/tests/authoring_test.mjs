import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {assignAuthoringIds,applyAuthoringLayer,writeGeneratedScene} from '../tools/authoring.mjs';
const base=assignAuthoringIds({schema:1,meshes:[],materials:[],entities:[{id:10,name:'Anchor',position:[0,0,0]},{id:11,name:'Door',position:[1,0,0],components:[{type:'PalmDoor',Anchor:10}]}]});
const layer={schema:1,referenceIds:{10:'generated:Anchor#0',11:'generated:Door#0',1000000:'manual:copy'},entities:{'generated:Door#0':{identity:{name:'Door',position:[1,0,0]},base:{position:[1,0,0],components:[{type:'PalmDoor',Anchor:10}]},set:{position:[2,0,0],components:[{type:'PalmDoor',Anchor:10,Width:4}]}}},added:[{id:1000000,editorId:'manual:copy',name:'Copy',components:[{type:'PalmDoor',Anchor:10}]}],deleted:[]};
const regenerated=structuredClone(base);regenerated.entities[0].id=500;regenerated.entities[1].id=501;regenerated.entities[1].components[0].Anchor=500;
regenerated.entities.unshift({id:499,name:'Unrelated',position:[4,0,0]});
const result=applyAuthoringLayer(regenerated,layer);assert.equal(result.conflicts.length,0);assert.deepEqual(result.scene.entities[2].position,[2,0,0]);assert.equal(result.scene.entities[2].components[0].Anchor,500);assert.equal(result.scene.entities[3].components[0].Anchor,500);
const same=assignAuthoringIds({entities:[{id:1,name:'Unrelated'},{id:2,name:'Door',position:[99,0,0]}]});assert.equal(same.entities[1].editorId,'generated:Door#0');
regenerated.entities[2].position=[99,0,0];const conflict=applyAuthoringLayer(regenerated,layer);assert.equal(conflict.conflicts.length,1);assert.deepEqual(conflict.scene.entities[2].position,[99,0,0]);
const deleted=applyAuthoringLayer(base,{schema:1,deleted:[{editorId:'generated:Door#0',base:{name:'Door',position:[1,0,0]}}]});assert.equal(deleted.scene.entities.length,1);
// Property order does not manufacture conflicts, and reused IDs never redirect lost references.
const reordered=structuredClone(base);reordered.entities[1].components=[{Anchor:10,type:'PalmDoor'}];assert.equal(applyAuthoringLayer(reordered,layer).conflicts.length,0);
const missing=applyAuthoringLayer({entities:[{id:10,name:'Unrelated'}]}, {schema:1,referenceIds:{10:'gone'},added:[{id:10,editorId:'imported:reference',components:[{type:'PalmDoor',Anchor:10}]}]});
assert.equal(missing.conflicts.length,1);assert.equal(missing.scene.entities[1].components[0].Anchor,0);assert.notEqual(missing.scene.entities[1].id,10);
const resources=applyAuthoringLayer({entities:[],meshes:[{name:'wall',gltf:'new.glb'}]}, {schema:1,resources:{meshes:[{name:'wall',gltf:'manual.glb'}]},resourceBases:{meshes:{wall:{name:'wall',gltf:'old.glb'}}}});
assert.equal(resources.conflicts.length,1);assert.equal(resources.scene.meshes[0].gltf,'new.glb');
const doors=applyAuthoringLayer({entities:[{id:1,name:'Door',components:[{type:'PalmDoor',JointSlot:0}]}]}, {schema:1,added:[{id:2,editorId:'manual:door',components:[{type:'PalmDoor',JointSlot:0}]}]});
assert.equal(doors.scene.entities[1].components[0].JointSlot,1);
// Exercise actual generated files twice, preserving the authoritative layer exactly.
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'sgpu-authoring-'));
try {
  fs.writeFileSync(path.join(temp,'editor.scene.json'),JSON.stringify(layer));
  const layerBytes=fs.readFileSync(path.join(temp,'editor.scene.json'),'utf8');
  writeGeneratedScene(temp,structuredClone(base));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(temp,'scene.json'),'utf8')).entities[1].position,[2,0,0]);
  writeGeneratedScene(temp,regenerated);
  assert.ok(fs.existsSync(path.join(temp,'.sgpu/editor/conflicts.json')));
  assert.equal(fs.readFileSync(path.join(temp,'editor.scene.json'),'utf8'),layerBytes);
  assert.ok(fs.existsSync(path.join(temp,'scene.json.bak')));
  writeGeneratedScene(temp,structuredClone(base));
  assert.ok(!fs.existsSync(path.join(temp,'.sgpu/editor/conflicts.json')));
  const runtime=fs.readFileSync(path.join(temp,'scene.json'),'utf8');
  assert.throws(()=>writeGeneratedScene(temp,structuredClone(base),()=>{fs.appendFileSync(path.join(temp,'editor.scene.json'),'\n');}),/changed during generation/);
  assert.equal(fs.readFileSync(path.join(temp,'scene.json'),'utf8'),runtime);
} finally {fs.rmSync(temp,{recursive:true,force:true});}
console.log('EDITOR_AUTHORING_TEST: PASS (stable IDs, references, resources, regeneration, atomic files, preserved conflicts)');
