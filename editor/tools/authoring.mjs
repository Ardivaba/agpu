// Shared scene-authoring format. The source generator owns scene.generated.json;
// editor.scene.json contains only intentional authoring changes, never a play snapshot.
import fs from 'node:fs';
import path from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {randomUUID} from 'node:crypto';

const equal=isDeepStrictEqual;
export function assignAuthoringIds(scene) {
  const occurrences=new Map(),used=new Set(),numbers=new Set();
  for(const e of scene.entities||[]) {
    if(!Number.isInteger(e.id)||e.id<0||e.id>4294967295||numbers.has(e.id))throw Error('Invalid or duplicate runtime entity ID');
    numbers.add(e.id);
    const logical=e.editorKey||e.name||e.mesh||'Entity';
    const n=occurrences.get(logical)||0;occurrences.set(logical,n+1);
    if(!e.editorId)e.editorId='generated:'+logical+'#'+n;
    if(used.has(e.editorId))throw Error('Duplicate persistent editor identity: '+e.editorId);
    used.add(e.editorId);
  }
  return scene;
}

// Component references currently authored by Palm Island, plus native parent/joint fields.
// Do not remap arbitrary integers: chip balances, enums and dimensions are not entity IDs.
export const referenceFields=new Set(['Anchor','Root','Lift','Cabinet','Station','Target','Parent','Owner','Entity','GameObject','HeldObject','parent','parentId','entity','entityId','bodyA','bodyB','entityA','entityB','connectedBody']);
function remap(value,refs,current,field='',conflicts) {
  if(typeof value==='number'&&referenceFields.has(field)&&refs[String(value)]) {
    if(!current.has(refs[String(value)])&&value)conflicts?.push('Missing referenced object for '+field+' (previous ID '+value+')');
    return current.get(refs[String(value)])??0;
  }
  if(Array.isArray(value))return value.map(v=>remap(v,refs,current,field,conflicts));
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,remap(v,refs,current,k,conflicts)]));
  return value;
}
function patch(target,change,identity,conflicts,refs,current) {
  const expected=remap(change.base||{},refs,current),set=remap(change.set||{},refs,current,'',conflicts);
  for(const key of new Set([...Object.keys(set),...(change.unset||[])])) {
    const old=expected[key],now=target[key],wanted=set[key];
    if(!equal(now,old)&&!equal(now,wanted)) {conflicts.push(identity+': generator also changed '+key);continue;}
    if(Object.hasOwn(set,key))target[key]=structuredClone(wanted);else delete target[key];
  }
}
export function applyAuthoringLayer(base,layer) {
  const scene=assignAuthoringIds(structuredClone(base)),conflicts=[];
  if(!layer)return {scene,conflicts};
  if(layer.schema!==1)throw Error('Unsupported editor layer schema '+layer.schema);
  const byKey=new Map(scene.entities.map(e=>[e.editorId,e])),current=new Map(scene.entities.map(e=>[e.editorId,e.id]));
  const used=new Set(scene.entities.map(e=>e.id)),added=[];let next=1000000;
  const jointSlots=new Set(scene.entities.flatMap(e=>(e.components||[]).filter(c=>c.type==='PalmDoor').map(c=>c.JointSlot??0)));
  for(const source of layer.added||[]) {
    if(!source.editorId||byKey.has(source.editorId)){conflicts.push('Added identity already exists: '+source.editorId);continue;}
    const e=structuredClone(source);while(used.has(next))next++;
    if(!Number.isInteger(e.id)||e.id<=0||used.has(e.id))e.id=next++;
    for(const c of e.components||[])if(c.type==='PalmDoor') {
      let slot=c.JointSlot??0;if(jointSlots.has(slot)){slot=0;while(jointSlots.has(slot))slot++;}
      c.JointSlot=slot;jointSlots.add(slot);
    }
    used.add(e.id);current.set(e.editorId,e.id);byKey.set(e.editorId,e);scene.entities.push(e);added.push(e);
  }
  const refs=layer.referenceIds||{};
  for(const e of added)Object.assign(e,remap(e,refs,current,'',conflicts));
  for(const [id,change]of Object.entries(layer.entities||{})) {
    const e=byKey.get(id);if(!e){conflicts.push('Edited object no longer exists: '+id);continue;}
    // A repeated generated name can shift after a generator edit. Refuse to apply
    // a transform to another tile when its original authored pose no longer agrees.
    if(change.identity&&['position','mesh','name'].some(k=>!equal(e[k],change.identity[k]))) {
      conflicts.push('Generated object identity changed: '+id);continue;
    }
    patch(e,change,id,conflicts,refs,current);
  }
  for(const item of layer.deleted||[]) {
    const id=typeof item==='string'?item:item.editorId,e=byKey.get(id);if(!e)continue;
    if(item.base&&['position','mesh','name'].some(k=>!equal(e[k],item.base[k]))) {conflicts.push('Deleted object identity changed: '+id);continue;}
    scene.entities=scene.entities.filter(v=>v.editorId!==id);
  }
  for(const kind of ['meshes','materials']) {
    if(!layer.resources?.[kind])continue;
    const map=new Map((scene[kind]||[]).map(v=>[v.name,v]));
    for(const v of layer.resources[kind]) {
      const originals=layer.resourceBases?.[kind];
      if(originals&&Object.hasOwn(originals,v.name)&&!equal(map.get(v.name),originals[v.name]??undefined)&&!equal(map.get(v.name),v)) {
        conflicts.push('Resource '+kind+'/'+v.name+': generator also changed definition');continue;
      }
      map.set(v.name,structuredClone(v));
    }
    scene[kind]=[...map.values()];
  }
  if(layer.scene)patch(scene,layer.scene,'Scene',conflicts,refs,current);
  return {scene,conflicts};
}
function atomicWrite(file,contents) {
  fs.mkdirSync(path.dirname(file),{recursive:true});
  const temp=file+'.'+randomUUID()+'.tmp';
  const fd=fs.openSync(temp,'w');
  try {fs.writeFileSync(fd,contents);fs.fsyncSync(fd);} finally {fs.closeSync(fd);}
  if(fs.existsSync(file))fs.copyFileSync(file,file+'.bak');
  fs.renameSync(temp,file);
}
export function writeGeneratedScene(projectDir,base,validate) {
  assignAuthoringIds(base);
  const baseFile=path.join(projectDir,'scene.generated.json'),layerFile=path.join(projectDir,'editor.scene.json');
  const layerText=fs.existsSync(layerFile)?fs.readFileSync(layerFile,'utf8'):null;
  const layer=layerText===null?null:JSON.parse(layerText.replace(/^\uFEFF/,''));
  const result=applyAuthoringLayer(base,layer);
  if(validate)validate(result.scene);
  if((fs.existsSync(layerFile)?fs.readFileSync(layerFile,'utf8'):null)!==layerText)
    throw Error('The edit layer changed during generation. Retry the build to include the latest saved edits.');
  atomicWrite(baseFile,JSON.stringify(base,null,2)+'\n');
  atomicWrite(path.join(projectDir,'scene.json'),JSON.stringify(result.scene,null,2)+'\n');
  const report=path.join(projectDir,'.sgpu/editor/conflicts.json');
  if(result.conflicts.length) {
    fs.mkdirSync(path.join(projectDir,'.sgpu/editor'),{recursive:true});
    atomicWrite(report,JSON.stringify(result.conflicts,null,2)+'\n');
    console.warn('Editor changes preserved with '+result.conflicts.length+' conflicts; open the editor to review.');
  }
  else if(fs.existsSync(report))fs.unlinkSync(report);
  return result;
}
