// Real frontend hover captures, composed with the Vulkan scene. No physical input.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const output=path.join(repo,'build/editor');fs.mkdirSync(output,{recursive:true});
const work=fs.mkdtempSync(path.join(output,'builder-hover-'));
const write=(name,value)=>fs.writeFileSync(path.join(work,name),JSON.stringify(value,null,2));
write('scene.json',{schema:1,camera:{position:[0,1.62,3],target:[0,1.62,0]},
 environment:{sky_top:[.18,.34,.72],sky_horizon:[.66,.76,.9],ambient:[.22,.25,.3]},
 meshes:[{name:'floor',primitive:'box',size:[20,.4,20]}],materials:[{name:'floor',color:[.2,.27,.3,1]}],
 entities:[{id:1,name:'Floor',mesh:'floor',material:'floor',position:[0,-.2,0],editorLocked:true,body:{type:'static',shape:'box',size:[20,.4,20]}}]});
write('project.json',{info:{name:'Hover regression'},sgpu:{scene:'scene.json'},renderpass:[{type:'image',code:'void mainImage(out vec4 c,in vec2 p){c=texture(iChannel0,p/iResolution.xy);}',inputs:[{channel:0,type:'scene'}]}]});
const ids=['tool-select','tool-move','tool-rotate','tool-scale','tool-place','manipulation-button','surface-button','save-button','undo-button','redo-button','properties-button','record-button','settings-button'];
const actions=[{frame:5,action:'tool-move'},{frame:10,action:'toggle-manipulation'}];
ids.forEach((id,n)=>actions.push({frame:20+n*20,action:'hover',id},{frame:35+n*20,action:'capture',path:path.join(work,id+'.png')}));
write('actions.json',actions);
console.log('Native hover captures: '+work);
const log=fs.openSync(path.join(work,'run.log'),'w');let result;
try{result=spawnSync(path.join(repo,'build/sgpu-builder.exe'),['--repo',repo,'--project',path.join(work,'project.json'),'--frames','285','--width','1280','--height','850','--automation',path.join(work,'actions.json'),'--report',path.join(work,'report.json'),'--ignore-user-input','--validation'],{cwd:repo,windowsHide:true,stdio:['ignore',log,log],timeout:300000});}finally{fs.closeSync(log);}
assert.equal(result.status,0,String(result.error??'Frontend exit'));
const report=JSON.parse(fs.readFileSync(path.join(work,'report.json'),'utf8'));
assert.equal(report.ok,true);assert.equal(report.uiWarnings,0);assert.equal(report.uiErrors,0);assert.equal(report.validationErrors,0);
for(const id of ids){const png=fs.readFileSync(path.join(work,id+'.png'));assert(png.length>2000,id+' screenshot');}
console.log('13 actual frontend hover captures PASS at '+report.dpiScale*100+'% DPI; glyph containment checked by rmlui/tests/run.mjs --ui.');
