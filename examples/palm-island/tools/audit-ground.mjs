// Inspect the generated runtime geometry: paths must meet the same triangles
// and shading field as their terrain, and stop beneath hardscape slabs.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './world.mjs';
import { readGeometry } from './geometry.mjs';

const scene=JSON.parse(fs.readFileSync(path.join(ROOT,'scene.json'),'utf8'));
const terrain=readGeometry(path.join(ROOT,scene.meshes.find(m=>m.name==='island_terrain').gltf));
const samples=new Map(),key=(x,z)=>`${x.toFixed(4)},${z.toFixed(4)}`;
let x0=Infinity,z0=Infinity;
for(const p of terrain.primitives)for(let i=0;i<p.positions.length;i+=3){
  const [x,y,z]=p.positions.slice(i,i+3);
  x0=Math.min(x0,x);z0=Math.min(z0,z);
  samples.set(key(x,z),{y,n:p.normals.slice(i,i+3)});
}
const step=1.5;
function support(x,z){
  const gx=x0+Math.floor((x-x0)/step)*step,gz=z0+Math.floor((z-z0)/step)*step,tx=(x-gx)/step,tz=(z-gz)/step;
  const a=samples.get(key(gx,gz)),b=samples.get(key(gx+step,gz)),c=samples.get(key(gx,gz+step)),d=samples.get(key(gx+step,gz+step));
  if(!a||!b||!c||!d)return null;
  const points=tx+tz<=1?[a,b,c]:[b,c,d],weights=tx+tz<=1?[1-tx-tz,tx,tz]:[1-tz,1-tx,tx+tz-1];
  const y=points.reduce((sum,p,i)=>sum+p.y*weights[i],0);
  const n=[0,1,2].map(axis=>points.reduce((sum,p,i)=>sum+p.n[axis]*weights[i],0)),length=Math.hypot(...n);
  return {y,n:n.map(v=>v/length)};
}
const slabs=scene.entities.filter(e=>['Refreshment terrace paving','Northern road turning apron','Lighthouse arrival court'].includes(e.name));
const result={pathVertices:0,minimumPathClearance:Infinity,maximumPathClearance:0,unsupportedPathVertices:[],pathNormalDisagreements:[],pathsInsideHardscapes:[],unsupportedHardscapes:[]};
for(const m of scene.meshes.filter(m=>/^island_path_\d+$/.test(m.name))){
  for(const p of readGeometry(path.join(ROOT,m.gltf)).primitives){
    for(let i=0;i<p.positions.length;i+=3){
      const [x,y,z]=p.positions.slice(i,i+3),ground=support(x,z);result.pathVertices++;
      if(!ground){result.unsupportedPathVertices.push({mesh:m.name,at:[x,y,z]});continue;}
      const gap=y-ground.y;result.minimumPathClearance=Math.min(result.minimumPathClearance,gap);result.maximumPathClearance=Math.max(result.maximumPathClearance,gap);
      if(gap<.01||gap>.025)result.unsupportedPathVertices.push({mesh:m.name,at:[x,y,z],gap});
      const n=p.normals.slice(i,i+3),dot=n.reduce((sum,v,j)=>sum+v*ground.n[j],0);
      if(dot<.9999)result.pathNormalDisagreements.push({mesh:m.name,at:[x,y,z],dot});
    }
    for(let i=0;i<p.indices.length;i+=3){
      const v=p.indices.slice(i,i+3).map(j=>p.positions.slice(j*3,j*3+3)),center=[0,1,2].map(axis=>v.reduce((sum,q)=>sum+q[axis],0)/3);
      for(const s of slabs)if(Math.abs(center[0]-s.position[0])<s.scale[0]/2-.0001&&Math.abs(center[2]-s.position[2])<s.scale[2]/2-.0001)
        result.pathsInsideHardscapes.push({mesh:m.name,slab:s.name,at:center});
    }
  }
}
for(const s of slabs){
  const ground=support(s.position[0],s.position[2]),bottom=s.position[1]-s.scale[1]/2;
  if(!ground||bottom>ground.y+.001)result.unsupportedHardscapes.push({slab:s.name,bottom,ground:ground?.y});
}
for(const k of ['minimumPathClearance','maximumPathClearance'])result[k]=+result[k].toFixed(6);
console.log(JSON.stringify(result,null,2));
if(Object.values(result).some(v=>Array.isArray(v)&&v.length))process.exitCode=1;
