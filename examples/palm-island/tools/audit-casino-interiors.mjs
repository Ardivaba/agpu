// Independent geometry review of authored room props. Findings are candidates:
// wall-mounted fittings and deliberate assemblies need their mounting context.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './world.mjs';
import { readGeometry,transformPoint } from './geometry.mjs';
import { casinoRooms } from './casino-room-set.mjs';
import { upperRoomModules } from './casino-upper-room-set.mjs';
const scene=JSON.parse(fs.readFileSync(path.join(ROOT,'scene.json'),'utf8'));
const meshes=new Map(scene.meshes.map(m=>[m.name,m]));
const items=[],upward=new Map();
for(const e of scene.entities.filter(e=>e.name?.startsWith('Casino /')&&e.mesh)) {
  const m=meshes.get(e.mesh);if(!m.gltf)continue;
  const g=readGeometry(path.join(ROOT,m.gltf));
  const points=g.vertices.map(p=>transformPoint(p,e));
  const min=[0,1,2].map(k=>Math.min(...points.map(p=>p[k]))),max=[0,1,2].map(k=>Math.max(...points.map(p=>p[k])));
  items.push({e,min,max,points});
  for(const p of g.primitives)for(let i=0;i<p.indices.length;i+=3) {
    const v=p.indices.slice(i,i+3).map(j=>transformPoint(p.positions.slice(j*3,j*3+3),e));
    const n=(v[1][2]-v[0][2])*(v[2][0]-v[0][0])-(v[1][0]-v[0][0])*(v[2][2]-v[0][2]);
    if(n>1e-7)for(let x=Math.floor(Math.min(...v.map(p=>p[0]))/2.5);x<=Math.floor(Math.max(...v.map(p=>p[0]))/2.5);x++)for(let z=Math.floor(Math.min(...v.map(p=>p[2]))/2.5);z<=Math.floor(Math.max(...v.map(p=>p[2]))/2.5);z++) {
      const key=x+','+z;if(!upward.has(key))upward.set(key,[]);upward.get(key).push({e,v});
    }
  }
}
// Room modules own furnishings; the upper architectural blockout has its own
// floor/headroom audit. Structural slabs are not loose furniture to ground.
const furnishedRooms=new Set(casinoRooms.map(r=>r.label));
const upperLabels=new Set(upperRoomModules.map(r=>r.label));
const props=items.filter(p=>(furnishedRooms.has(p.e.name.split(' / ')[1])||(p.e.name.split(' / ')[1]==='Upper'&&upperLabels.has(p.e.name.split(' / ')[2])))&&!p.e.mesh.includes('__cut_'));
const walls=items.filter(p=>(p.e.name.split(' / ').length===2||(p.e.name.startsWith('Casino / Upper /')&&p.e.name.split(' / ').length===3))&&p.e.body?.shape==='box'&&/wall|partition|divider/.test(p.e.name));
const intersections=[];
for(const p of props)for(const w of walls) {
  const penetration=p.min.map((v,i)=>Math.min(p.max[i],w.max[i])-Math.max(v,w.min[i]));
  if(!penetration.every(v=>v>.005))continue;
  const inside=p.points.filter(v=>v.every((n,i)=>n>w.min[i]+.005&&n<w.max[i]-.005));
  if(inside.length)intersections.push({prop:p.e.name,id:p.e.id,wall:w.e.name,wallId:w.e.id,penetration,verticesInside:inside.length,at:p.e.position});
}
function topAt(x,z,y,exclude) {
  let best=null;
  for(const t of upward.get(Math.floor(x/2.5)+','+Math.floor(z/2.5))||[]) {
    if(t.e.id===exclude)continue;
    const [a,b,c]=t.v,den=(b[2]-c[2])*(a[0]-c[0])+(c[0]-b[0])*(a[2]-c[2]);
    const u=((b[2]-c[2])*(x-c[0])+(c[0]-b[0])*(z-c[2]))/den;
    const v=((c[2]-a[2])*(x-c[0])+(a[0]-c[0])*(z-c[2]))/den;
    if(u<-.001||v<-.001||u+v>1.001)continue;
    const h=u*a[1]+v*b[1]+(1-u-v)*c[1];
    if(h>y+.025||h<y-.3)continue;
    if(!best||h>best.y)best={y:h,support:t.e.name,supportId:t.e.id};
  }
  return best;
}
const supportFindings=[];
for(const p of props) {
  if(/fixture|camera|artwork|picture|ornament|mirror|dispenser|dryer|holder|cupboard|neon|reels|privacy door|framed art/i.test(p.e.name))continue;
  const center=p.min.map((v,i)=>(v+p.max[i])/2);
  const samples=[...new Map([[center[0],center[2]],...p.points.filter(v=>v[1]<p.min[1]+.002).map(v=>[v[0],v[2]])].map(p=>[p.map(v=>v.toFixed(4)).join(','),p])).values()];
  let gap=Infinity,best=null;
  for(const [x,z]of samples){const hit=topAt(x,z,p.min[1],p.e.id);if(hit&&p.min[1]-hit.y<gap){gap=p.min[1]-hit.y;best=hit;}}
  if(gap>.025)supportFindings.push({id:p.e.id,name:p.e.name,bottom:p.min[1],at:p.e.position,gap:Number.isFinite(gap)?gap:null,nearest:best});
}
const swingCandidates=[];
for(const e of scene.entities.filter(e=>e.name?.startsWith('Casino /')&&e.components?.some(c=>c.type==='PalmDoor'))) {
  const d=e.components.find(c=>c.type==='PalmDoor');
  for(const p of props) {
    if(p.e.id===e.id||p.e.components?.some(c=>c.type==='PalmDoor'))continue;
    if(p.max[1]<d.Hinge[1]-d.Height/2+.01||p.min[1]>d.Hinge[1]+d.Height/2-.01)continue;
    const center=[(p.min[0]+p.max[0])/2,(p.min[2]+p.max[2])/2],half=[(p.max[0]-p.min[0])/2,(p.max[2]-p.min[2])/2];
    if(Math.hypot(center[0]-d.Hinge[0],center[1]-d.Hinge[2])>d.Width+Math.hypot(...half)+.1)continue;
    for(let angle=0;angle<=1.651;angle+=.05) {
      const a=angle*d.OpenSign,c=Math.cos(a),s=Math.sin(a),r=[d.ClosedRight[0]*c+d.ClosedRight[2]*s,-d.ClosedRight[0]*s+d.ClosedRight[2]*c],n=[-r[1],r[0]];
      const leaf=[d.Hinge[0]+r[0]*d.Width/2,d.Hinge[2]+r[1]*d.Width/2];
      const delta=center.map((v,i)=>v-leaf[i]);
      const overlap=[[1,0],[0,1],r,n].every(axis=>{
        const propExtent=Math.abs(axis[0])*half[0]+Math.abs(axis[1])*half[1];
        const leafExtent=Math.abs(axis[0]*r[0]+axis[1]*r[1])*d.Width/2+Math.abs(axis[0]*n[0]+axis[1]*n[1])*.03;
        return Math.abs(delta[0]*axis[0]+delta[1]*axis[1])<propExtent+leafExtent-.01;
      });
      if(overlap){swingCandidates.push({door:e.name,doorId:e.id,prop:p.e.name,propId:p.e.id,angle:+angle.toFixed(2)});break;}
    }
  }
}
const result={props:props.length,solidWalls:walls.length,wallIntersections:intersections,supportFindings,doorSwingBoundsCandidates:swingCandidates};
const out=path.join(ROOT,'.sgpu/review/casino-interiors-audit.json');fs.writeFileSync(out,JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(result,null,2));
