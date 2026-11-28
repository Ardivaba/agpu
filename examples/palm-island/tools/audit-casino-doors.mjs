// Independent checks of the CLOSED authored pose. Frame apertures come from
// ray/triangle sections of the rendered meshes, not installer dimensions or
// catalog AABBs. Native checks separately exercise the moving hinge poses.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './world.mjs';
import { readGeometry,rotatePoint,transformPoint } from './geometry.mjs';

const scene=JSON.parse(fs.readFileSync(path.join(ROOT,'scene.json'),'utf8'));
const layout=JSON.parse(fs.readFileSync(path.join(ROOT,'layout.json'),'utf8'));
const entities=new Map(scene.entities.map(e=>[e.id,e])),meshes=new Map(scene.meshes.map(m=>[m.name,m]));
const cache=new Map(),worldCache=new Map();
const sub=(a,b)=>a.map((v,i)=>v-b[i]);
const dot=(a,b)=>a.reduce((n,v,i)=>n+v*b[i],0);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const bounds=points=>({min:[0,1,2].map(i=>Math.min(...points.map(v=>v[i]))),max:[0,1,2].map(i=>Math.max(...points.map(v=>v[i])))});
const rounded=v=>Math.round(v*1e6)/1e6;
const mm=v=>rounded(v*1000);
function geometry(e){
  const mesh=meshes.get(e.mesh);if(!mesh?.gltf)return null;
  if(!cache.has(mesh.gltf)){
    const source=readGeometry(path.join(ROOT,mesh.gltf));
    const triangles=source.primitives.flatMap(p=>Array.from({length:p.indices.length/3},(_,i)=>p.indices.slice(i*3,i*3+3).map(j=>p.positions.slice(j*3,j*3+3))));
    cache.set(mesh.gltf,{vertices:source.vertices,triangles});
  }
  return cache.get(mesh.gltf);
}
function worldGeometry(e){
  if(!worldCache.has(e.id)){
    const g=geometry(e);if(!g)return null;
    const vertices=g.vertices.map(v=>transformPoint(v,e));
    worldCache.set(e.id,{vertices,triangles:g.triangles.map(t=>t.map(v=>transformPoint(v,e))),...bounds(vertices)});
  }
  return worldCache.get(e.id);
}
function ray(origin,direction,triangle){
  const [a,b,c]=triangle,e1=sub(b,a),e2=sub(c,a),h=cross(direction,e2),det=dot(e1,h);
  if(Math.abs(det)<1e-12)return null;
  const inv=1/det,s=sub(origin,a),u=dot(s,h)*inv;
  if(u< -1e-8||u>1+1e-8)return null;
  const q=cross(s,e1),v=dot(direction,q)*inv;if(v< -1e-8||u+v>1+1e-8)return null;
  const t=dot(e2,q)*inv;return t>=0?t:null;
}
function intersections(triangles,origin,dir){
  return [...new Set(triangles.map(t=>ray(origin,dir,t)).filter(t=>t!==null).map(t=>rounded(t)))].sort((a,b)=>a-b);
}
function horizontalOpening(triangles,b,y,z,centre){
  const start=b.min[0]-1,xs=intersections(triangles,[start,y,z],[1,0,0]).map(t=>start+t);
  const left=Math.max(...xs.filter(x=>x<centre)),right=Math.min(...xs.filter(x=>x>centre));
  if(!Number.isFinite(left)||!Number.isFinite(right))throw Error('Cannot intersect frame jambs at '+[y,z,centre]);
  return {left,right};
}
function measureFrame(e,gate=false){
  const g=geometry(e),b=bounds(g.vertices),centre=(b.min[0]+b.max[0])/2;
  const section=horizontalOpening(g.triangles,b,1,0,centre);
  // Sample the full clear width; a shaped grille lintel is lower near its
  // jambs than at the centre. A bounding box cannot detect that overlap.
  const tops=[];
  for(let i=0;i<=40;i++){
    const x=section.left+.001+(section.right-section.left-.002)*i/40;
    const ts=intersections(g.triangles,[x,.5,0],[0,1,0]);
    if(ts.length)tops.push({x,y:.5+ts[0]});
  }
  if(!tops.length)throw Error('Cannot intersect frame head: '+e.name);
  const top=Math.min(...tops.map(p=>p.y));
  const depthSections=[section.left-.01,section.right+.01].map(x=>{
    const start=b.min[2]-1,ts=intersections(g.triangles,[x,1,start],[0,0,1]);
    return (ts[0]+ts.at(-1))/2+start;
  });
  const plane=depthSections.reduce((n,v)=>n+v,0)/depthSections.length;
  return {...section,bottom:gate?0:Math.max(0,b.min[1]),top,plane,tops};
}
function frameProjection(frame){
  const q=frame.rotation||[0,0,0,1],inv=q.map((v,i)=>i<3?-v:v);
  return p=>rotatePoint(sub(p,frame.position||[0,0,0]),inv);
}
function panelGeometry(e,project,gate=false){
  const g=geometry(e),b=bounds(g.vertices);
  // Hinges and handles are not the panel's edge. Solid doors expose the edge
  // stiles; the grille's top/bottom structural rail reveals its true width.
  const structural=gate?g.vertices.filter(v=>v[1]<b.min[1]+.001||v[1]>b.max[1]-.001):g.vertices;
  const sb=bounds(structural),edges=structural.filter(v=>v[0]<sb.min[0]+.002||v[0]>sb.max[0]-.002);
  return {id:e.id,...bounds(structural.map(v=>project(transformPoint(v,e)))),depth:bounds(edges.map(v=>project(transformPoint(v,e))))};
}
const report={roomOpenings:0,roomLeaves:0,cubicleLeaves:0,frames:[],cubicles:[],centeringErrors:[],revealErrors:[],lightLeaks:[],rayCount:0,blockedRays:0};
for(const d of [...layout.casino?.doors||[],...layout.casino?.upper?.doors||[]]){
  const frame=entities.get(d.frame),ap=measureFrame(frame,d.gate),scale=frame.scale||[1,1,1],project=frameProjection(frame);
  const left=ap.left*scale[0],right=ap.right*scale[0],bottom=ap.bottom*scale[1],top=ap.top*scale[1],plane=ap.plane*scale[2];
  const panels=d.leaves.map(id=>panelGeometry(entities.get(id),project,d.gate)).sort((a,b)=>a.min[0]-b.min[0]);
  const panelX=(panels[0].min[0]+panels.at(-1).max[0])/2,frameX=(left+right)/2;
  const panelZ=panels.reduce((n,p)=>n+(p.depth.min[2]+p.depth.max[2])/2,0)/panels.length;
  const gaps={left:panels[0].min[0]-left,right:right-panels.at(-1).max[0],bottom:Math.min(...panels.map(p=>p.min[1]))-bottom,top:top-Math.max(...panels.map(p=>p.max[1]))};
  if(panels.length===2)gaps.meeting=panels[1].min[0]-panels[0].max[0];
  const row={name:d.name,frame:d.frame,leaves:d.leaves,gate:d.gate,aperture:{left,right,bottom,top,plane},horizontalOffsetMm:mm(panelX-frameX),depthOffsetMm:mm(panelZ-plane),gapsMm:Object.fromEntries(Object.entries(gaps).map(([k,v])=>[k,mm(v)]))};
  report.frames.push(row);report.roomOpenings++;report.roomLeaves+=panels.length;
  if(Math.abs(panelX-frameX)>.002||Math.abs(panelZ-plane)>.002)report.centeringErrors.push(row);
  if(d.gate){if(Object.values(gaps).some(v=>v<-.001))report.revealErrors.push(row);continue;}
  if(Object.values(gaps).some(v=>Math.abs(v-.003)>.00025))report.revealErrors.push(row);
  const localTriangles=[frame.id,...d.leaves,...d.seals].flatMap(id=>worldGeometry(entities.get(id)).triangles.map(t=>t.map(project)));
  // Floor/wall contacts close the perimeter corners. Include real nearby
  // architecture, but never let remote walls or furniture conceal a bad seal.
  const portalBounds=bounds([[left,bottom,-.4],[right,top,.4]].map(p=>rotatePoint(p,frame.rotation).map((v,i)=>v+frame.position[i])));
  const known=new Set([frame.id,...d.leaves,...d.seals]);
  for(const e of scene.entities){
    const architecture=e.name?.startsWith('Casino /')&&(/(floor|wall|partition|threshold)/i.test(e.name)||e.mesh?.startsWith('casino_room_floor_'));
    const approach=/^Casino .*?(garden approach|garden exit|forecourt|paving)/i.test(e.name||'');
    if(known.has(e.id)||!(architecture||approach)||!e.mesh)continue;
    const g=worldGeometry(e);if(!g||g.min.some((v,i)=>v>portalBounds.max[i]+.01||g.max[i]<portalBounds.min[i]-.01))continue;
    localTriangles.push(...g.triangles.map(t=>t.map(project)));
  }
  const samples=[];
  const heights=[top-.0015];for(let y=bottom+.0015;y<top;y+=.04)heights.push(y);
  for(const y of heights){
    samples.push({edge:'left',at:[left+gaps.left/2,y,plane]},{edge:'right',at:[right-gaps.right/2,y,plane]});
    if(panels.length===2)samples.push({edge:'meeting',at:[(panels[0].max[0]+panels[1].min[0])/2,y,plane]});
  }
  for(let x=left+.0015;x<right;x+=.04)samples.push({edge:'bottom',at:[x,bottom+gaps.bottom/2,plane]},{edge:'top',at:[x,top-gaps.top/2,plane]});
  const directions=[];
  for(const side of [-1,1])for(const [dx,dy]of [[0,0],[-1,0],[1,0],[0,-1],[0,1],[-1,-1],[-1,1],[1,-1],[1,1]])directions.push([dx,dy,side]);
  for(const sample of samples)for(const dir of directions){
    const origin=sample.at.map((v,i)=>v-dir[i]*.25);
    const hit=localTriangles.some(t=>{const distance=ray(origin,dir,t);return distance!==null&&distance<.5;});
    report.rayCount++;
    if(hit)report.blockedRays++;
    else report.lightLeaks.push({name:d.name,edge:sample.edge,at:sample.at.map(rounded),direction:dir});
  }
}
for(const d of [...layout.casino?.cubicleDoors||[],...layout.casino?.upper?.cubicleDoors||[]]){
  const frame=entities.get(d.frame),leaf=entities.get(d.entity),project=frameProjection(frame),g=geometry(frame),b=bounds(g.vertices);
  const panel=panelGeometry(leaf,project),mid=(panel.min[0]+panel.max[0])/2;
  // Front posts have a 1.48388..1.51612 source depth; intersect their actual
  // centre, independently of the authored door plane/metadata opening.
  const posts=g.vertices.filter(v=>v[2]>b.max[2]-.1),postDepth=bounds(posts),z=(postDepth.min[2]+postDepth.max[2])/2;
  const ap=horizontalOpening(g.triangles,b,1,z,mid);
  const row={name:d.name,frame:d.frame,leaf:d.entity,horizontalOffsetMm:mm(mid-(ap.left+ap.right)/2),depthOffsetMm:mm((panel.depth.min[2]+panel.depth.max[2])/2-z),leftGapMm:mm(panel.min[0]-ap.left),rightGapMm:mm(ap.right-panel.max[0]),bottomAirGapMm:mm(panel.min[1]),lightProofRequired:false};
  report.cubicles.push(row);report.cubicleLeaves++;
  if(Math.abs(row.horizontalOffsetMm)>2||Math.abs(row.depthOffsetMm)>2)report.centeringErrors.push(row);
}
const file=path.join(ROOT,'.sgpu/review/casino-door-geometry-audit.json');
fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({roomOpenings:report.roomOpenings,roomLeaves:report.roomLeaves,cubicleLeaves:report.cubicleLeaves,centeringErrors:report.centeringErrors,revealErrors:report.revealErrors,rayCount:report.rayCount,blockedRays:report.blockedRays,lightLeakCount:report.lightLeaks.length,lightLeakExamples:report.lightLeaks.slice(0,12),report:file},null,2));
if(report.centeringErrors.length||report.revealErrors.length||report.lightLeaks.length)process.exitCode=1;
