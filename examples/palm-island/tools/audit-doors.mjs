// Audit actual Synty geometry against each finished opening, including the
// trim that must intercept light rays through the small working clearances.
import path from 'node:path';
import { createWorld, ROOT } from './world.mjs';
import { buildMansion } from './mansion.mjs';
import { readGeometry, transformPoint } from './geometry.mjs';
const world=createWorld();world.path=()=>{};buildMansion(world);
const byId=new Map(world.scene.entities.map(e=>[e.id,e]));
const meshes=new Map(world.scene.meshes.map(m=>[m.name,m]));
const geometry=e=>readGeometry(path.join(ROOT,meshes.get(e.mesh).gltf)).vertices.map(v=>transformPoint(v,e));
const report={openings:world.doorways.length,leaves:world.doorways.reduce((n,d)=>n+d.pair.length,0),panelFitErrors:[],frameFitErrors:[],uncoveredReveals:[],pairs:[],frames:[]};
for(const d of world.doorways){
  const r=d.yaw*Math.PI/180,c=Math.cos(r),s=Math.sin(r),project=p=>[(p[0]-d.cx)*c-(p[2]-d.cz)*s,p[1]-d.floor,(p[0]-d.cx)*s+(p[2]-d.cz)*c];
  const bounds=v=>({min:[0,1,2].map(i=>Math.min(...v.map(p=>p[i]))),max:[0,1,2].map(i=>Math.max(...v.map(p=>p[i])))});
  const boxGeometry=e=>[-.5,.5].flatMap(x=>[-.5,.5].flatMap(y=>[-.5,.5].map(z=>project(transformPoint([x,y,z],e)))));
  const panels=d.pair.map(id=>{
    const e=byId.get(id),v=geometry(e).map(project);
    const b=bounds(v);
    // Edge stiles describe the panel plane; handles protrude asymmetrically.
    const edges=v.filter(p=>p[0]<b.min[0]+.025||p[0]>b.max[0]-.025);
    return {id,...b,depth:bounds(edges)};
  }).sort((a,b)=>a.min[0]-b.min[0]);
  // Independently measure the visible frame, not the dimensions supplied to
  // doorway(). The previous X/Y-only audit passed floating doors behind walls.
  const [jambA,jambB,head]=d.frame.map(id=>bounds(boxGeometry(byId.get(id))));
  const jambs=[jambA,jambB].sort((a,b)=>a.min[0]-b.min[0]);
  const openingLeft=jambs[0].max[0],openingRight=jambs[1].min[0];
  const frameDepth=(jambA.min[2]+jambA.max[2]+jambB.min[2]+jambB.max[2])/4;
  const panelDepth=panels.reduce((sum,p)=>sum+(p.depth.min[2]+p.depth.max[2])/2,0)/panels.length;
  const frameX=(openingLeft+openingRight)/2,panelX=(panels[0].min[0]+panels.at(-1).max[0])/2;
  const offset={name:d.name,horizontalOffsetMm:+((panelX-frameX)*1000).toFixed(3),depthOffsetMm:+((panelDepth-frameDepth)*1000).toFixed(3)};
  report.frames.push(offset);
  if(Math.abs(panelX-frameX)>.0002||Math.abs(panelDepth-frameDepth)>.002||
    Math.abs(openingLeft+d.width/2)>.0002||Math.abs(openingRight-d.width/2)>.0002||Math.abs(head.min[1]-d.height)>.0002)
    report.frameFitErrors.push(offset);
  const left=panels[0].min[0]+d.width/2,right=d.width/2-panels.at(-1).max[0];
  const bottom=Math.min(...panels.map(p=>p.min[1])),top=d.height-Math.max(...panels.map(p=>p.max[1]));
  const gap=panels.length===2?panels[1].min[0]-panels[0].max[0]:null;
  const center=panels.length===2?(panels[1].min[0]+panels[0].max[0])/2:0;
  if([left,right,bottom,top,...(gap===null?[]:[gap])].some(v=>v<.0028||v>.0032)||Math.abs(center)>.0002)
    report.panelFitErrors.push({name:d.name,left,right,bottom,top,gap,center});
  if(gap!==null)report.pairs.push({name:d.name,meetingGapMm:+(gap*1000).toFixed(3),centerOffsetMm:+(center*1000).toFixed(3)});
  // Stops and sweeps must overlap every reveal in projection, from either side
  // of the wall. Bounds are measured from authored cube geometry, not labels.
  const seals=world.scene.entities.filter(e=>e.name.startsWith('estate / '+d.name+' ')&&/rebated .*stop|bottom seal|meeting stile/.test(e.name)).map(e=>{
    const v=boxGeometry(e);
    return {min:[0,1,2].map(i=>Math.min(...v.map(p=>p[i]))),max:[0,1,2].map(i=>Math.max(...v.map(p=>p[i])))};
  });
  const samples=[];
  for(let y=.01;y<d.height;y+=.05)for(const x of [-d.width/2+.0015,d.width/2-.0015,...(gap===null?[]:[0])])samples.push([x,y]);
  for(let x=-d.width/2+.002;x<d.width/2;x+=.03)for(const y of [.0015,d.height-.0015])samples.push([x,y]);
  for(const [x,y] of samples)if(!seals.some(b=>x>=b.min[0]&&x<=b.max[0]&&y>=b.min[1]&&y<=b.max[1]))report.uncoveredReveals.push({name:d.name,x,y});
}
console.log(JSON.stringify(report,null,2));
if(report.panelFitErrors.length||report.frameFitErrors.length||report.uncoveredReveals.length)process.exitCode=1;
