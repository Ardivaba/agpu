// Compare the actual transformed Synty triangles, including partial overlaps
// between different meshes. AABB-only placement checks cannot detect these.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './world.mjs';
import { readGeometry, transformPoint } from './geometry.mjs';

const scene=JSON.parse(fs.readFileSync(path.join(ROOT,'scene.json'),'utf8'));
const meshes=new Map(scene.meshes.map(m=>[m.name,m]));
const bins=new Map(),pairs=new Map(),sources=new Map(),worldTriangles=[];
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
const sub=(a,b)=>a.map((v,i)=>v-b[i]);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const signedArea=p=>p.reduce((s,a,i)=>{const b=p[(i+1)%p.length];return s+a[0]*b[1]-b[0]*a[1];},0)/2;
function intersection(poly,clip) {
  for(let i=0;i<3&&poly.length;i++) {
    const a=clip[i],b=clip[(i+1)%3],side=p=>(b[0]-a[0])*(p[1]-a[1])-(b[1]-a[1])*(p[0]-a[0]);
    const out=[];
    for(let j=0;j<poly.length;j++) {
      const p=poly[j],q=poly[(j+1)%poly.length],dp=side(p),dq=side(q);
      if(dp>=0)out.push(p);
      if((dp>=0)!==(dq>=0)){const t=dp/(dp-dq);out.push(p.map((v,k)=>v+t*(q[k]-v)));}
    }
    poly=out;
  }
  return poly.length>=3?{area:Math.abs(signedArea(poly)),center:[0,1].map(k=>poly.reduce((s,p)=>s+p[k],0)/poly.length)}:null;
}
let triangles=0;
for(const e of scene.entities) {
  if(!e.name?.startsWith('Casino /')||!e.mesh)continue;
  const m=meshes.get(e.mesh);if(!m?.gltf)continue;
  const geometry=readGeometry(path.join(ROOT,m.gltf));
  if(!sources.has(m.name)) {
    const directions={up:0,down:0,vertical:0,sloped:0};
    for(const p of geometry.primitives)for(let i=0;i<p.indices.length;i+=3) {
      const v=p.indices.slice(i,i+3).map(j=>p.positions.slice(j*3,j*3+3));
      const n=cross(sub(v[1],v[0]),sub(v[2],v[0])),length=Math.hypot(...n),area=length/2;
      if(!length)continue;
      const y=n[1]/length;
      directions[y>.999?'up':y<-.999?'down':Math.abs(y)<.001?'vertical':'sloped']+=area;
    }
    sources.set(m.name,{mesh:m.name,...directions});
  }
  for(const p of geometry.primitives)for(let i=0;i<p.indices.length;i+=3) {
    const v=p.indices.slice(i,i+3).map(j=>transformPoint(p.positions.slice(j*3,j*3+3),e));
    const normal=cross(sub(v[1],v[0]),sub(v[2],v[0])),length=Math.hypot(...normal);
    if(length<1e-8)continue;
    triangles++;
    const n=normal.map(v=>v/length),axis=n.reduce((b,v,i)=>Math.abs(v)>Math.abs(n[b])?i:b,0);
    const tri={e,v,n,min:[0,1,2].map(k=>Math.min(...v.map(p=>p[k]))),max:[0,1,2].map(k=>Math.max(...v.map(p=>p[k])))};
    if(!m.name.includes('__cut_glass'))worldTriangles.push(tri);
    const sign=n[axis]<0?-1:1,cn=n.map(v=>v*sign),d=dot(cn,v[0]);
    const axes=[0,1,2].filter(k=>k!==axis),poly=v.map(p=>axes.map(k=>p[k]));
    if(signedArea(poly)<0)poly.reverse();
    const b=[Math.min(...poly.map(p=>p[0])),Math.min(...poly.map(p=>p[1])),Math.max(...poly.map(p=>p[0])),Math.max(...poly.map(p=>p[1]))];
    const nk=cn.map(v=>Math.round(v*10000)).join(','),dk=Math.round(d*1000),seen=new Set();
    for(let x=Math.floor(b[0]/2.5);x<=Math.floor(b[2]/2.5);x++)for(let y=Math.floor(b[1]/2.5);y<=Math.floor(b[3]/2.5);y++) {
      for(let od=-1;od<=1;od++)for(const t of bins.get(`${nk}:${dk+od}:${x}:${y}`)||[]) {
        if(t.e.id===e.id||seen.has(t.index))continue;seen.add(t.index);
        if(Math.abs(t.d-d)>.0005||Math.abs(dot(n,t.n))<.999999||b[0]>=t.b[2]-1e-6||b[2]<=t.b[0]+1e-6||b[1]>=t.b[3]-1e-6||b[3]<=t.b[1]+1e-6)continue;
        const clipped=intersection(poly,t.poly);if(!clipped)continue;
        const overlap=clipped.area/Math.abs(n[axis]);if(overlap<.00001)continue;
        const point=[0,0,0];axes.forEach((k,i)=>point[k]=clipped.center[i]);point[axis]=(d-dot(cn,point))/cn[axis];
        const sameFacing=dot(n,t.n)>0,key=[e.id,t.e.id].sort((a,b)=>a-b).join(':')+':'+sameFacing;
        if(!pairs.has(key))pairs.set(key,{a:{id:t.e.id,name:t.e.name,mesh:t.e.mesh,at:t.e.position},b:{id:e.id,name:e.name,mesh:e.mesh,at:e.position},sameFacing,area:0,maxPlaneSeparation:0,examplePoint:point,normal:n,sampleArea:0});
        const issue=pairs.get(key);issue.area+=overlap;issue.maxPlaneSeparation=Math.max(issue.maxPlaneSeparation,Math.abs(t.d-d));
        if(overlap>issue.sampleArea){issue.examplePoint=point;issue.normal=n;issue.sampleArea=overlap;}
      }
    }
    const t={index:triangles,e,n,d,poly,b};
    for(let x=Math.floor(b[0]/2.5);x<=Math.floor(b[2]/2.5);x++)for(let y=Math.floor(b[1]/2.5);y<=Math.floor(b[3]/2.5);y++) {
      const key=`${nk}:${dk}:${x}:${y}`;if(!bins.has(key))bins.set(key,[]);bins.get(key).push(t);
    }
  }
}
// A short outward ray distinguishes hidden wall/floor contact faces from
// exposed coplanar surfaces. Keep the full candidate list: a single sample is
// evidence of visibility, not a proof that an entire pair is hidden.
function rayHit(origin,direction,limit=.25) {
  let best=null;
  for(const t of worldTriangles) {
    if(t.min.some((v,k)=>Math.max(origin[k],origin[k]+direction[k]*limit)<v-.0001)||t.max.some((v,k)=>Math.min(origin[k],origin[k]+direction[k]*limit)>v+.0001))continue;
    const ab=sub(t.v[1],t.v[0]),ac=sub(t.v[2],t.v[0]),p=cross(direction,ac),det=dot(ab,p);
    if(Math.abs(det)<1e-9)continue;
    const av=sub(origin,t.v[0]),u=dot(av,p)/det;if(u<0||u>1)continue;
    const q=cross(av,ab),v=dot(direction,q)/det;if(v<0||u+v>1)continue;
    const distance=dot(ac,q)/det;
    if(distance>.0001&&distance<limit&&(!best||distance<best.distance))best={id:t.e.id,name:t.e.name,distance};
  }
  return best;
}
for(const p of pairs.values())if(p.sameFacing)p.outwardOccluder=rayHit(p.examplePoint.map((v,i)=>v+p.normal[i]*.002),p.normal);
const all=[...pairs.values()].sort((a,b)=>b.area-a.area).map(p=>({...p,area:+p.area.toFixed(6),maxPlaneSeparation:+p.maxPlaneSeparation.toFixed(7)}));
const result={triangles,sameFacingOverlaps:all.filter(p=>p.sameFacing),exposedSampleOverlaps:all.filter(p=>p.sameFacing&&!p.outwardOccluder),opposedContactFaces:all.filter(p=>!p.sameFacing),sourceSurfaceAreas:[...sources.values()]};
const out=path.join(ROOT,'.sgpu/review/casino-surfaces-audit.json');
fs.mkdirSync(path.dirname(out),{recursive:true});fs.writeFileSync(out,JSON.stringify(result,null,2)+'\n');
const groups=new Map();
for(const p of result.sameFacingOverlaps){const key=[p.a.name,p.b.name].sort().join(' + ');const g=groups.get(key)||{objects:key,pairs:0,area:0};g.pairs++;g.area+=p.area;groups.set(key,g);}
console.log(JSON.stringify({triangles,sameFacingPairs:result.sameFacingOverlaps.length,exposedSamplePairs:result.exposedSampleOverlaps.length,groups:[...groups.values()].sort((a,b)=>b.area-a.area),opposedContactPairs:result.opposedContactFaces.length,report:out},null,2));
if(result.sameFacingOverlaps.length)process.exitCode=1;
