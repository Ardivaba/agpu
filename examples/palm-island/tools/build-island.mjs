// Rebuild only Palm Island from its frozen copy of the proven Palm City services.
// All coordinates are metres, Y up.
import fs from 'node:fs';
import path from 'node:path';
import { createWorld, ROOT, quat, roundRoute } from './world.mjs';
import { buildCoast } from './coast.mjs';
import { buildEstate } from './estate.mjs';
import { paintLighthouse } from './paint-lighthouse.mjs';
import { verifyScene } from './verify-scene.mjs';
import { furlSailboat } from './furl-sailboat.mjs';
import { buildNight } from './night.mjs';
import { finishMansionPhysics } from './prop-physics.mjs';
import { pathMaterial } from './path-materials.mjs';
import { buildHarbourArrival } from './harbour-arrival.mjs';
import { buildCasino } from './casino.mjs';
import { buildCasinoGameplay } from './casino-gameplay.mjs';
import { writeGeneratedScene } from '../../../editor/tools/authoring.mjs';
import { addWalkerKit } from './walker-kit.mjs';

const world = createWorld();
const { scene, place, box, plane, height, entity, catalog } = world;
catalog.lighthouse.parts[0].glb=paintLighthouse();
catalog.sailboat.parts[0].glb=furlSailboat();
Object.assign(scene.environment,{
  sky_top:[.045,.34,.86],sky_horizon:[.22,.60,.88],
  exposure:1.1,tonemapSaturation:1.3,
  autoExposure:{...scene.environment.autoExposure,enabled:false},
});
const original = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools/palm-city-template.json'), 'utf8'));
const solid = { type: 'static', shape: 'mesh' };
const pavement = [0.33, 0.32, 0.29, 1];
const footpath = [0.62, 0.54, 0.39, 1];

// One service road connects the arrival quay and estate. The beach frontage is
// pedestrian: emergency access comes from the back of the rescue station.
const routes = [
  ['Harbour road', [[-100,25],[-82,22],[-66,9],[-57,-10],[-62,-31],[-70,-35]], 5.5, pavement],
  ['South Beach approach', [[-66,9],[-47,26],[-39,43],[-40,59],[-40,78]], 3.2, footpath],
  ['Rescue service lane', [[-57,-10],[-30,1],[-11,23],[-4,43],[-7,63],[-10,87]], 3.8, footpath],
  ['Headland promenade', [[-40,78],[-16,77],[6,74],[28,72],[49,73],[68,76]], 3.2, footpath],
  ['North estate approach', [[-62,-31],[-44,-51],[-21,-66],[0,-82],[5,-105],[5,-130]], 5.5, pavement],
  ['Garden walking loop', [[-44,-51],[-27,-37],[-19,-15],[-30,1]], 2.4, footpath],
  ['Headland nature trail', [[-11,23],[12,19],[38,26],[59,42],[68,60],[68,76]], 2.4, footpath],
];
const junctionCounts=new Map();
for(const [,points]of routes)for(const p of points)junctionCounts.set(p.join(','),(junctionCounts.get(p.join(','))||0)+1);
const junctions=new Set([...junctionCounts].filter(([,n])=>n>1).map(([p])=>p));
for (const [name, points, width, color] of routes) world.path(name, roundRoute(points,6,junctions), width, color);

buildEstate(world);
buildHarbourArrival(world);
buildCoast(world);
buildCasino(world);
buildCasinoGameplay(world);
place('cloud_ring',-100,-100,12,{y:120,scale:[9,2,9],shadows:false,name:'Coastal trade-wind clouds',material:{color:[1,1,1,1],roughness:1,emissive:[.55,.6,.7]}});

// Arrival and wayfinding are furnished as small places to stop, not prop rows.
world.path('Estate cart bay', [[-62,-31],[-64,-25]], 3.4, pavement);
// A level terrace seats the kiosk and every picnic-table foot. The original
// hillside left legs floating and buried the kiosk's rear wall into the slope.
const refreshY=world.pad('Refreshment terrace formation',-53,68,18,17,1.6,3.5);
box('Refreshment terrace paving',[-53,refreshY-.04,68],[15,.2,14],footpath);
world.cover(-60.5,61,-45.5,75);
world.path('Beach welcome court', [[-40,67],[-45.6,67]], 3.2, footpath);
const refreshFloor=refreshY+.06;
const onTerrace=(key,x,z,yaw,name,body)=>place(key,x,z,yaw,{y:refreshFloor-catalog[key].min[1],name,body});
onTerrace('beach_shop',-52,65,90,'Sunset Beach refreshments',solid);
onTerrace('bin_2',-49,73.5,180,'Refreshment recycling bin',solid);
onTerrace('bench_1',-47,73.5,0,'Beach meeting bench',solid);
for (const [x,z,yaw] of [[-55.5,71,5],[-55.5,65.5,-12]]) {
  onTerrace('umbrella_1',x,z,yaw,'Refreshment terrace shade');
  // This Synty model already includes both benches: separate chairs obstruct them.
  onTerrace('table_outdoor',x,z,yaw,'Refreshment picnic table',solid);
}
// A finite road head, with enough room for a cart to turn. The city can later
// connect here without demolishing an established district or crossing the beach.
const turnY = height(5,-130);
box('Northern road turning apron',[5,turnY-0.06,-130],[13,0.16,12],pathMaterial(ROOT,'Northern road',pavement));
world.cover(-1.5,-136,11.5,-124);
place('barrier_1',5,-136,0,{name:'Future city connection road end',body:solid});
world.pad('Northern overlook bench formation',14,-126,5,4,3,2);
world.path('Northern coast overlook access',[[9,-128],[16,-126]],3.6,footpath);
place('bench_1',14,-126,180,{name:'Northern coast rest bench',body:solid});

// Planting is organised into authored groves with open understory near routes.
// The fixed offsets are reused with different orientation and spacing, while
// the built districts, paths, coast and each existing trunk remain exclusion zones.
const groves = [
  {name:'Harbour shelter grove',x:-90,z:5,turn:25,stretch:[.7,.65]},
  {name:'Estate eastern garden',x:-44,z:-28,turn:75,stretch:[.55,.6]},
  {name:'Northern palm woodland',x:-58,z:-91,turn:-15,stretch:[1.25,1.15]},
  {name:'Northern coastal grove',x:46,z:-108,turn:30,stretch:[1.4,1]},
  {name:'East island woodland',x:95,z:-55,turn:60,stretch:[1.55,1.3]},
  {name:'East trail backdrop',x:71,z:10,turn:-35,stretch:[1.1,.8]},
  {name:'Central garden grove',x:17,z:-20,turn:15,stretch:[1.2,1.1]},
  {name:'Beach west shelter',x:-109,z:73,turn:40,stretch:[.6,.65]},
  {name:'Beach dunes east',x:24,z:57,turn:10,stretch:[.9,.55]},
];
const offsets = [[0,0],[-7,4],[6,5],[-3,-8],[10,-5],[-12,-3],[3,13],[-9,14],[14,11],[-17,8],[-14,-13],[1,-18],[15,-17],[23,-4],[24,17],[-23,21],[-5,24],[10,26],[-24,-8],[21,-28]];
function segmentDistance(x,z,a,b) {
  const dx=b[0]-a[0],dz=b[2]-a[2],t=Math.max(0,Math.min(1,((x-a[0])*dx+(z-a[2])*dz)/(dx*dx+dz*dz||1)));
  return Math.hypot(x-a[0]-t*dx,z-a[2]-t*dz);
}
function routeClear(x,z,margin=3.1) {
  return world.paths.every(p=>p.points.slice(1).every((b,i)=>segmentDistance(x,z,p.points[i],b)>p.width/2+margin));
}
const trunks=[];
for (const [gidx,g] of groves.entries()) for (const [i,[ox,oz]] of offsets.entries()) {
  const r=g.turn*Math.PI/180, x=g.x+ox*g.stretch[0]*Math.cos(r)-oz*g.stretch[1]*Math.sin(r),z=g.z+ox*g.stretch[0]*Math.sin(r)+oz*g.stretch[1]*Math.cos(r);
  if(!routeClear(x,z)||world.shoreDistance(x,z)<12||height(x,z)<.5)continue;
  if(x<-61&&x>-132&&z<-5&&z>-66)continue; // estate grounds have their own garden
  if(x>-121&&x<-103&&z>7&&z<43)continue; // quay/chandlery hardscape has no tree pits
  if(x>-108&&x<-82&&z>9&&z<43)continue; // harbour court, shelter, cycle and loading bays
  if(x>-4&&x<54&&z>-44&&z<16)continue; // casino, stairs, arrival court and service gardens
  if(world.casino.arrival?.treeExclusions.some(([x0,z0,x1,z1])=>x>x0&&x<x1&&z>z0&&z<z1))continue;
  if(z>78&&x<35)continue; // court, lifeguard sightlines and open swimming beach
  if(trunks.some(t=>Math.hypot(x-t[0],z-t[1])<4))continue;
  trunks.push([x,z]);
  const key=`palm_${1+(i+gidx*2)%6}`,scale=.82+(i%5)*.055;
  place(key,x,z,(i*71+gidx*37)%360,{scale,name:g.name+' canopy',body:{type:'static',shape:'capsule',radius:.17,height:6,center:[0,3,0]}});
  if(i%3===0) {
    // The offset sapling needs its own clearance check; a clear parent trunk
    // does not guarantee that the younger crown stays out of the walking route.
    if(routeClear(x+1.7,z-.9,2.5))place(`palm_small_${1+i%3}`,x+1.7,z-.9,i*39,{scale:.8,name:g.name+' young palm'});
    if(routeClear(x-1.1,z+1.4,1.5))place(`bush_${1+(i+gidx)%3}`,x-1.1,z+1.4,i*47,{scale:.8+(i%2)*.2,name:g.name+' understory'});
  }
  if(i%2===0)for(const [dx,dz]of[[.9,1.7],[-1.4,-.7]])
    if(routeClear(x+dx,z+dz,.65))place('grass',x+dx,z+dz,i*63,{scale:.8,name:g.name+' groundcover'});
}
// Rock outcrops belong to the exposed northern and eastern shores. They are
// partially buried and clustered; the sand beach and harbour entrance stay clear.
for(const [i,[x,z,yaw,scale]]of [[-158,-68,25,1.4],[-146,-101,72,1.2],[-117,-126,-30,1.3],[-68,-137,110,1],[71,-125,28,1.4],[127,-93,45,1.3],[160,-52,90,1.1],[151,-8,130,1.3],[145,16,10,.85]].entries()){
  place(`rock_large_${1+i%4}`,x,z,yaw,{scale,lift:-.65,name:'Coastal bedrock outcrop',body:solid});
  place('rock_basalt_1',x+2.6,z+1.8,yaw+40,{scale:scale*.8,lift:-.3,name:'Coastal outcrop stones',body:solid});
  place('bush_2',x-2,z-1.4,yaw,{scale:.85,name:'Coastal scrub'});
}

// Copy proven GPU services and only the vehicles that make sense here. Their
// entity IDs, craft IDs, part IDs and sound indices stay intact as an atomic group.
const serviceIds=new Set([2,10,11,12,13,14,15,16,17,18,40,41,42,43,44,45,46,47,48,49,50,51,52,53,54,55]);
const append=e=>scene.entities.push(structuredClone(e));
original.entities.filter(e=>serviceIds.has(e.id)).forEach(append);
entity({name:'Island lamps',position:[0,0,0],components:[{type:'SyntyLights'}]});
const spawn=[-49,height(-49,130)+.08,130];
Object.assign(scene.entities.find(e=>e.id===10).components[0],{Start:spawn,StartYaw:112,StartPitch:2,FieldOfView:65});
scene.camera={position:[spawn[0],spawn[1]+1.62,spawn[2]],target:[-12,3,102],fov:65,near:.05,far:3000};
const vehicles=[
  {id:154,craft:0,vehicle:1,x:-10,z:87,yaw:0,name:'Beach rescue ATV'},
  {id:248,craft:0,vehicle:6,x:-64,z:-25,yaw:180,name:'Estate service cart'},
  {id:277,craft:2,vehicle:3,x:-143.25,z:34,y:.1,yaw:0,name:'Marina tender'},
];
for(const v of vehicles) {
  const source=original.entities.find(e=>e.id===v.id);
  const y=v.y??height(v.x,v.z)+source.position[1]+.06;
  const fromYaw=2*Math.atan2(source.rotation?.[1]||0,source.rotation?.[3]??1),delta=v.yaw*Math.PI/180-fromYaw;
  const group=original.entities.filter(e=>e.id===v.id||e.components?.some(c=>['SyntyVehiclePart','SyntyVehicleSoot','SyntyRider'].includes(c.type)&&c.Craft===v.craft&&c.Vehicle===v.vehicle));
  for(const src of group){
    const e=structuredClone(src),dx=(src.position?.[0]||0)-source.position[0],dz=(src.position?.[2]||0)-source.position[2];
    e.position=[v.x+Math.cos(delta)*dx+Math.sin(delta)*dz,y+(src.position?.[1]||0)-source.position[1],v.z-Math.sin(delta)*dx+Math.cos(delta)*dz];
    e.rotation=quat(v.yaw); if(src.id===v.id)e.name=v.name;
    scene.entities.push(e);
  }
}
// Register the meshes and material definitions used by the copied assemblies.
for(const e of scene.entities){
  if(e.mesh&&!scene.meshes.some(m=>m.name===e.mesh)){
    const m=original.meshes.find(m=>m.name===e.mesh);if(!m)throw new Error('Unresolved mesh '+e.mesh);scene.meshes.push(structuredClone(m));
  }
  if(e.material&&!scene.materials.some(m=>m.name===e.material)){
    const m=original.materials.find(m=>m.name===e.material);if(!m)throw new Error('Unresolved material '+e.material);scene.materials.push(structuredClone(m));
  }
}
const terrain=world.saveTerrain();
const lighting=buildNight(world);
const props=finishMansionPhysics(world);
scene.entities.sort((a,b)=>a.id-b.id); // The global sea precedes the bounded estate pool.
// Small furniture and straight rails need measured solid colliders, not hundreds
// of independent mesh BVHs in the physics broadphase's 256-entry large-body list.
const boxAssets=['villa_railing','chair_1','fence_post','bollard_1','fence','dock_rail','planter_2','tower_post','tower_rail','bench_1','bench_3','table_outdoor','pool_chair','drum_bin','bin_2','pier_bench','beach_shower','cooler','planter_4'];
for(const key of boxAssets){
  const a=catalog[key],mesh=path.basename(a.parts[0].glb,'.glb');
  for(const e of scene.entities)if(e.mesh===mesh&&e.body?.shape==='mesh')e.body={type:'static',shape:'box',size:a.max.map((v,i)=>v-a.min[i]),center:a.max.map((v,i)=>(v+a.min[i])/2),friction:.7};
}
addWalkerKit(scene,world.height); // The inventory, the gun, the HUD and the crates by the arrival beach.
let validation;
const authored=writeGeneratedScene(ROOT,scene,s=>{validation=verifyScene(s,JSON.parse(fs.readFileSync(path.join(ROOT,'project.json'),'utf8')));});
fs.writeFileSync(path.join(ROOT,'layout.json'),JSON.stringify({...terrain,spawn,vehicles,groves,casino:world.casino,lighting,props,validation,editorConflicts:authored.conflicts,entities:authored.scene.entities.length,meshes:authored.scene.meshes.length},null,2)+'\n');
console.log(`Palm Island: ${scene.entities.length} entities, ${scene.meshes.length} meshes, ${terrain.triangles} terrain triangles, ${trunks.length} inland palms.`);
