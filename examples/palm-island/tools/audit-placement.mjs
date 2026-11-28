// Inventory every rendered object and flag duplicate geometry, unsupported
// ground contacts and furniture intersecting solid architectural wall pieces.
// Broad bounds candidates are review findings, not a replacement for screenshots.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './world.mjs';
import { readGeometry, transformPoint } from './geometry.mjs';

const scene=JSON.parse(fs.readFileSync(path.join(ROOT,'scene.json'),'utf8'));
const bounds=new Map(),meshes=new Map(scene.meshes.map(m=>[m.name,m]));
function localBounds(m) {
  if(bounds.has(m.name))return bounds.get(m.name);
  let min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
  if(m.gltf) {
    for(const v of readGeometry(path.join(ROOT,m.gltf)).vertices)for(let i=0;i<3;i++){min[i]=Math.min(min[i],v[i]);max[i]=Math.max(max[i],v[i]);}
  } else {
    const size=m.primitive==='plane'?[m.size[0],0,m.size[1]]:m.size||[1,1,1];
    min=size.map(v=>-v/2);max=size.map(v=>v/2);
  }
  const b={min,max};bounds.set(m.name,b);return b;
}
const inventory=[],duplicates=[],seen=new Map();
for(const e of scene.entities) {
  if(!e.mesh)continue;
  const m=meshes.get(e.mesh),b=localBounds(m),min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
  for(const x of [b.min[0],b.max[0]])for(const y of [b.min[1],b.max[1]])for(const z of [b.min[2],b.max[2]]) {
    const v=transformPoint([x,y,z],e);
    for(let i=0;i<3;i++){min[i]=Math.min(min[i],v[i]);max[i]=Math.max(max[i],v[i]);}
  }
  const gpuDriven=e.components?.some(c=>['SyntyVehicle','SyntyBoat','SyntyVehiclePart','SyntyRider'].includes(c.type))||false;
  const row={id:e.id,name:e.name,mesh:e.mesh,position:e.position,rotation:e.rotation,scale:e.scale,min,max,gpuDriven};
  inventory.push(row);
  if(gpuDriven)continue; // Craft kernels position their parts after scene load.
  const signature=JSON.stringify([e.mesh,e.position,e.rotation||[0,0,0,1],e.scale||[1,1,1]]);
  if(seen.has(signature))duplicates.push({first:seen.get(signature),second:{id:e.id,name:e.name}});
  else seen.set(signature,{id:e.id,name:e.name});
}
const walls=inventory.filter(e=>(e.mesh==='island_unit_box'&&/wall|partition|stucco pier|door jamb|entrance limestone jamb/i.test(e.name)&&!/sill|cornice|skirting|trim/i.test(e.name))||/^casino_(wall|facade)$/.test(e.mesh));
const props=inventory.filter(e=>(/chair|sofa|couch|table|wardrobe|toilet|bedframe|headboard|nightstand|cabinet|pantry/i.test(e.name)&&!/wall|shade|tableware|table lamp|bedrock/i.test(e.name))||/^casino_(slot|bar|poker|roulette|blackjack|front_desk|cubicle|toilet|sink|plant)$/.test(e.mesh));
const wallIntersections=[];
for(const p of props)for(const w of walls) {
  if(p.id===w.id)continue;
  const penetration=p.min.map((v,i)=>Math.min(p.max[i],w.max[i])-Math.max(v,w.min[i]));
  if(penetration.every(v=>v>.025))wallIntersections.push({prop:{id:p.id,name:p.name},wall:{id:w.id,name:w.name},penetration:penetration.map(v=>+v.toFixed(3))});
}
const auditFile=path.join(ROOT,'.sgpu/review/grounding-audit.json');
const grounding=fs.existsSync(auditFile)?JSON.parse(fs.readFileSync(auditFile,'utf8')):[];
const unsupported=grounding.filter(p=>p.policy==='mesh support'&&p.maxSupportGap>.075);
const report={renderedObjects:inventory.length,groundedGroups:grounding.length,duplicates,unsupported,wallIntersections,inventory};
const output=path.join(ROOT,'.sgpu/review/placement-audit.json');fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({renderedObjects:report.renderedObjects,groundedGroups:report.groundedGroups,duplicates,unsupported,wallIntersections},null,2));
if(duplicates.length)process.exitCode=1;
