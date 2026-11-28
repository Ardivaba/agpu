import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './world.mjs';
import { readGeometry,transformPoint,rotatePoint } from './geometry.mjs';
import { upperRoomModules } from './casino-upper-room-set.mjs';

const scene=JSON.parse(fs.readFileSync(path.join(ROOT,'scene.json')));
const upper=JSON.parse(fs.readFileSync(path.join(ROOT,'layout.json'))).casino.upper;
const meshes=new Map(scene.meshes.map(m=>[m.name,m])),triangles=[],byEntity=new Map();
for(const e of scene.entities.filter(e=>e.name?.startsWith('Casino /')&&e.mesh)){
  const source=readGeometry(path.join(ROOT,meshes.get(e.mesh).gltf)),list=[];
  for(const p of source.primitives)for(let i=0;i<p.indices.length;i+=3){
    const v=p.indices.slice(i,i+3).map(j=>transformPoint(p.positions.slice(j*3,j*3+3),e));
    const [a,b,c]=v,den=(b[2]-c[2])*(a[0]-c[0])+(c[0]-b[0])*(a[2]-c[2]);
    if(Math.abs(den)<1e-9)continue;
    const t={v,den,id:e.id,minX:Math.min(...v.map(p=>p[0])),maxX:Math.max(...v.map(p=>p[0])),minZ:Math.min(...v.map(p=>p[2])),maxZ:Math.max(...v.map(p=>p[2]))};
    triangles.push(t);list.push(t);
  }
  byEntity.set(e.id,list);
}
function heights(x,z,all=triangles){
  const hits=[];
  for(const t of all){
    if(x<t.minX-1e-6||x>t.maxX+1e-6||z<t.minZ-1e-6||z>t.maxZ+1e-6)continue;
    const [a,b,c]=t.v,u=((b[2]-c[2])*(x-c[0])+(c[0]-b[0])*(z-c[2]))/t.den,v=((c[2]-a[2])*(x-c[0])+(a[0]-c[0])*(z-c[2]))/t.den;
    if(u>=-1e-6&&v>=-1e-6&&u+v<=1.000001)hits.push(u*a[1]+v*b[1]+(1-u-v)*c[1]);
  }
  return hits;
}
const roomAt=(x,z)=>upper.rooms.find(r=>x>r.bounds[0]&&x<r.bounds[2]&&z>r.bounds[1]&&z<r.bounds[3]);
const graph=new Map(upper.rooms.map(r=>[r.name,new Set()])),portals=[],errors=[];
for(const p of upper.openings.filter(p=>!p.window)){
  const rad=p.yaw*Math.PI/180,dx=Math.sin(rad)*.4,dz=Math.cos(rad)*.4;
  const a=roomAt(p.center[0]+dx,p.center[2]+dz),b=roomAt(p.center[0]-dx,p.center[2]-dz);
  if(a&&b&&a!==b){graph.get(a.name).add(b.name);graph.get(b.name).add(a.name);}
  else if(p.name!=='West escape stair')errors.push('Unconnected opening: '+p.name);
  portals.push({name:p.name,rooms:[a?.name||'Outside',b?.name||'Outside']});
}
const reachable=new Set(),queue=['Public stair and lift lobby'];
while(queue.length){const n=queue.shift();if(reachable.has(n))continue;reachable.add(n);queue.push(...graph.get(n));}
for(const r of upper.rooms)if(!reachable.has(r.name))errors.push('Isolated room: '+r.name);
let floorSamples=0;
for(const r of upper.rooms){
  const [x0,z0,x1,z1]=r.bounds;
  for(const [x,z]of [[(x0+x1)/2,(z0+z1)/2],[x0+.5,z0+.5],[x1-.5,z1-.5]]){
    const h=upper.stairOpening;if(x>h[0]&&x<h[2]&&z>h[1]&&z<h[3])continue;
    const shaft=upper.liftOperational?upper.liftReserve:null;
    if(shaft&&x>shaft[0]&&x<shaft[2]&&z>shaft[1]&&z<shaft[3])continue;
    if(!heights(x,z).some(y=>Math.abs(y-upper.floor)<.002))errors.push('Missing upper floor in '+r.name+' at '+[x,z]);
    floorSamples++;
  }
}
const headroom=[];
for(const s of upper.stairs){
  let minimum=Infinity;
  for(let i=1;i<20;i++){
    const t=i/20,x=s.start[0],z=s.start[2]+(s.end[2]-s.start[2])*t;
    const surface=Math.max(...heights(x,z,byEntity.get(s.entity)));
    const above=heights(x,z).filter(y=>y>surface+.015),clearance=Math.min(...above)-surface;
    if(!Number.isFinite(surface))errors.push('Missing stair tread: '+s.name+' at '+t);
    if(clearance<2.1)errors.push('Low stair headroom: '+s.name+' '+clearance.toFixed(3)+'m');
    minimum=Math.min(minimum,clearance);
  }
  headroom.push({name:s.name,width:s.width,rise:s.rise,run:s.run,minimumHeadroom:Number.isFinite(minimum)?minimum:null,openAbove:!Number.isFinite(minimum)});
}
// Probe near all three corners, not just the centroid: one source wall tile can
// straddle two room finishes even when its centre receives the right material.
let finishSamples=0;
const finishErrors=[];
for(const e of scene.entities.filter(e=>e.name?.startsWith('Casino / Upper /')&&e.mesh?.startsWith('casino_finished_'))){
  for(const p of readGeometry(path.join(ROOT,meshes.get(e.mesh).gltf)).primitives){
    if(!p.material.name.startsWith('textures/casino_'))continue;
    for(let i=0;i<p.indices.length;i+=3){
      const tri=p.indices.slice(i,i+3),localNormal=tri.reduce((s,j)=>s.map((v,k)=>v+p.normals[j*3+k]/3),[0,0,0]);
      if(Math.abs(localNormal[2])<.9)continue;
      const vertices=tri.map(j=>transformPoint(p.positions.slice(j*3,j*3+3),e)),normal=rotatePoint(localNormal,e.rotation);
      for(const weights of [[.8,.1,.1],[.1,.8,.1],[.1,.1,.8]]){
        const point=[0,1,2].map(k=>vertices.reduce((s,v,j)=>s+v[k]*weights[j],0)+normal[k]*.15);
        const room=roomAt(point[0],point[2]);if(!room)continue;
        const config=upperRoomModules.find(r=>r.label===room.name),expected='textures/casino_'+config.finish.wall+'.png';
        finishSamples++;
        if(p.material.name!==expected)finishErrors.push({entity:e.name,room:room.name,point,expected,actual:p.material.name});
      }
    }
  }
}
if(finishErrors.length)errors.push('Room-facing wall finish mismatches: '+finishErrors.length);
const report={rooms:upper.rooms.length,reachableRooms:reachable.size,portals,floorSamples,headroom,finishSamples,finishErrors,errors};
fs.writeFileSync(path.join(ROOT,'.sgpu/review/casino-upper-audit.json'),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({rooms:report.rooms,reachableRooms:report.reachableRooms,floorSamples,headroom,finishSamples,finishErrors:finishErrors.slice(0,8),errors},null,2));
if(errors.length)process.exitCode=1;
