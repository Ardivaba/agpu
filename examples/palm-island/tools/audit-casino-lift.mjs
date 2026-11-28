// Check source landing frames and closed leaves with normal/oblique rays.
import fs from 'node:fs';
import path from 'node:path';
import {ROOT} from './world.mjs';
import {readGeometry,transformPoint} from './geometry.mjs';
const scene=JSON.parse(fs.readFileSync(path.join(ROOT,'scene.json')));
const lift=JSON.parse(fs.readFileSync(path.join(ROOT,'layout.json'))).casino.upper.lift;
if(!lift)throw Error('No operational lift metadata');
const meshes=new Map(scene.meshes.map(m=>[m.name,m]));
const sub=(a,b)=>a.map((v,i)=>v-b[i]),dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0),cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
function hit(origin,dir,t){
  const [a,b,c]=t,e1=sub(b,a),e2=sub(c,a),h=cross(dir,e2),det=dot(e1,h);
  if(Math.abs(det)<1e-9)return false;
  const s=sub(origin,a),u=dot(s,h)/det;if(u<-.000001||u>1.000001)return false;
  const q=cross(s,e1),v=dot(dir,q)/det;if(v<-.000001||u+v>1.000001)return false;
  const distance=dot(e2,q)/det;return distance>=0&&distance<=.6;
}
const errors=[],leaks=[];let rays=0;
for(const landing of lift.landings){
  const floor=landing.floor===0?lift.lower:lift.upper,ids=[landing.shell,landing.left,landing.right],triangles=[];
  for(const id of ids){
    const e=scene.entities.find(e=>e.id===id);if(!e)throw Error('Missing lift entity '+id);
    for(const p of readGeometry(path.join(ROOT,meshes.get(e.mesh).gltf)).primitives)
      for(let i=0;i<p.indices.length;i+=3){const t=p.indices.slice(i,i+3).map(j=>transformPoint(p.positions.slice(j*3,j*3+3),e));if(t.some(v=>Math.abs(v[2]-lift.entrance[1])<.25))triangles.push(t);}
  }
  const points=[];
  const leafVertices=id=>{const e=scene.entities.find(e=>e.id===id);return readGeometry(path.join(ROOT,meshes.get(e.mesh).gltf)).vertices.map(v=>transformPoint(v,e));};
  const seam=(Math.max(...leafVertices(landing.left).map(v=>v[0]))+Math.min(...leafVertices(landing.right).map(v=>v[0])))/2;
  // Samples inside the source frame aperture, including both edges and seam.
  for(let i=0;i<=50;i++){
    const x=38.75-.656+1.312*i/50,y=floor+.006+2.158*i/50;
    points.push([x,floor+.006,lift.entrance[1]],[x,floor+2.164,lift.entrance[1]],
      [38.75-.656,y,lift.entrance[1]],[38.75+.656,y,lift.entrance[1]],[seam,y,lift.entrance[1]]);
  }
  for(const p of points)for(const side of [-1,1])for(const [dx,dy]of [[0,0],[.4,.4],[-.4,.4],[.4,-.4],[-.4,-.4]]){
    const d=[dx,dy,side],length=Math.hypot(...d),dir=d.map(v=>v/length),origin=p.map((v,i)=>v-dir[i]*.3);
    rays++;
    if(!triangles.some(t=>hit(origin,dir,t)))leaks.push({floor:landing.floor,at:p,direction:dir});
  }
}
if(leaks.length)errors.push('Unblocked closed-lift perimeter rays: '+leaks.length);
const report={landingCount:lift.landings.length,rays,lightLeaks:leaks.length,examples:leaks.slice(0,12),errors};
fs.writeFileSync(path.join(ROOT,'.sgpu/review/casino-lift-geometry-audit.json'),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report,null,2));if(errors.length)process.exitCode=1;
