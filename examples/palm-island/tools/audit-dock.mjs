// Detect coincident upward-facing triangles in the harbour's exposed walkways.
// Comparing real mesh triangles catches terrain/slab conflicts missed by AABBs.
import fs from 'node:fs';
import path from 'node:path';
import {ROOT} from './world.mjs';
import {readGeometry,transformPoint} from './geometry.mjs';
const scene=JSON.parse(fs.readFileSync(path.join(ROOT,'scene.json'),'utf8'));
const bins=new Map(),issues=new Map();
const area=p=>Math.abs(p.reduce((s,a,i)=>{const b=p[(i+1)%p.length];return s+a[0]*b[1]-b[0]*a[1];},0))/2;
function intersection(poly,clip){
  for(let i=0;i<3&&poly.length;i++){
    const a=clip[i],b=clip[(i+1)%3],side=p=>(b[0]-a[0])*(p[1]-a[1])-(b[1]-a[1])*(p[0]-a[0]);
    const out=[];
    for(let j=0;j<poly.length;j++){
      const p=poly[j],q=poly[(j+1)%poly.length],dp=side(p),dq=side(q);
      if(dp>=0)out.push(p);
      if((dp>=0)!==(dq>=0)){const t=dp/(dp-dq);out.push(p.map((v,k)=>v+t*(q[k]-v)));}
    }
    poly=out;
  }
  return poly.length>=3?area(poly):0;
}
for(const e of scene.entities){
  if(!e.mesh||e.components?.some(c=>c.type==='SyntyBoat'))continue; // hidden physics proxy
  const m=scene.meshes.find(m=>m.name===e.mesh);
  let triangles=[];
  if(m.gltf){
    for(const p of readGeometry(path.join(ROOT,m.gltf)).primitives)
      for(let i=0;i<p.indices.length;i+=3)triangles.push(p.indices.slice(i,i+3).map(j=>transformPoint(p.positions.slice(j*3,j*3+3),e)));
  }else if(m.primitive==='box'){
    const s=m.size||[1,1,1],v=[[-.5,.5,-.5],[-.5,.5,.5],[.5,.5,.5],[.5,.5,-.5]].map(v=>transformPoint(v.map((n,i)=>n*s[i]),e));
    triangles=[[v[0],v[1],v[2]],[v[0],v[2],v[3]]];
  }
  for(const tri of triangles){
    if(!tri.every(v=>v[0]>=-181&&v[0]<=-103&&v[2]>=8.5&&v[2]<=44.5&&v[1]>.3&&v[1]<2.1))continue;
    const [a,b,c]=tri;if(Math.max(...tri.map(v=>v[1]))-Math.min(...tri.map(v=>v[1]))>1e-5)continue;
    if((b[2]-a[2])*(c[0]-a[0])-(b[0]-a[0])*(c[2]-a[2])<=1e-7)continue;
    const poly=tri.map(v=>[v[0],v[2]]).reverse(),key=Math.round(a[1]*10000);
    const bounds=[Math.min(...poly.map(v=>v[0])),Math.min(...poly.map(v=>v[1])),Math.max(...poly.map(v=>v[0])),Math.max(...poly.map(v=>v[1]))];
    const old=bins.get(key)||[];
    for(const t of old){
      if(t.e.id===e.id||bounds[0]>=t.b[2]||bounds[2]<=t.b[0]||bounds[1]>=t.b[3]||bounds[3]<=t.b[1])continue;
      const overlap=intersection(poly,t.poly);if(overlap<.0001)continue;
      const pair=[t.e.name,e.name].sort().join(' + ');issues.set(pair,(issues.get(pair)||0)+overlap);
    }
    old.push({e,poly,b:bounds});bins.set(key,old);
  }
}
const result={coplanarDockSurfaces:[...issues].map(([objects,area])=>({objects,area:+area.toFixed(5)}))};
console.log(JSON.stringify(result,null,2));
if(issues.size)process.exitCode=1;
