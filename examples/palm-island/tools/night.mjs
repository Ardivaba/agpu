// Installed lighting: every source belongs to a visible fitting, kept outside
// doorways, stairs and the clear walking strip. Call after final terrain grading.
import path from 'node:path';
import { rotatePoint, transformPoint, readGeometry } from './geometry.mjs';
import { ROOT, writeGlb } from './world.mjs';
export function buildNight(world) {
  const {scene,box,entity,surfaceHeight}=world;
  const warm=[1,.65,.32,1],neutral=[1,.84,.61,1],pool=[.18,.68,1,1],metal=[.12,.16,.17,1];
  entity({id:9000,name:'Palm Island day and night',position:[0,0,0],components:[{type:'PalmNight',StartNight:false}]});
  entity({name:'Coastal evening haze',position:[0,0,0],components:[{type:'SyntyVolumetrics',Density:.018,HazeTop:4,HeightScale:9,Strength:.65,Range:100}]});
  function bulb(name,p,size,tint=warm,power=3) {
    return box('Lighting / '+name+' diffuser',p,size,{color:tint,unlit:true},{body:false,shadows:false,components:[{type:'PalmGlow',Tint:tint,Power:power}]});
  }
  function lamp(name,p,tint=warm,intensity=1.4,range=9,extra={}) {
    return entity({name:'Lighting / '+name,position:p,components:[{type:'SyntyLamp',Tint:tint,Intensity:intensity,Range:range,NightOnly:true,Shadows:true,...extra}]});
  }
  function ceiling(name,x,y,z,size=.4,intensity=1.4,range=7,tint=warm) {
    box('Lighting / '+name+' mounting plate',[x,y+.055,z],[size+.08,.06,size+.08],metal,{body:false});
    bulb(name,[x,y,z],[size,.065,size],tint);
    lamp(name,[x,y-.07,z],tint,intensity,range);
  }
  function houseCeiling(name,x,y,z,intensity,range,tint=warm) {
    const key=name==='stair hall'?'house_chandelier':name==='dining'?'ceiling_light_4':name==='kitchen'?'ceiling_light_2':'ceiling_light_3';
    const scale=key==='house_chandelier'?.65:key==='ceiling_light_4'?.6:key==='ceiling_light_2'?.65:.75;
    const a=world.catalog[key],yaw=name==='dining'?90:0;
    const fitting=world.place(key,x,z,yaw,{y:y+.085-a.max[1]*scale,scale,physics:false,name:'Lighting / '+name+' Synty ceiling fixture'});
    const at=transformPoint([0,a.min[1]*.65,0],fitting);
    lamp(name,at,tint,intensity,range);
  }
  function pendant(name,key,x,y,z,intensity=1.4,range=8,tint=warm) {
    const p=world.placements.find(p=>p.key===key),e=p.entities[0];
    const hits=[];
    for(const part of world.catalog[key].parts)for(const prim of readGeometry(path.join(ROOT,part.glb)).primitives) {
      const v=Array.from({length:prim.positions.length/3},(_,i)=>transformPoint(prim.positions.slice(i*3,i*3+3),e));
      for(let i=0;i<prim.indices.length;i+=3) {
        const [a,b,c]=prim.indices.slice(i,i+3).map(j=>v[j]);
        const det=(b[2]-c[2])*(a[0]-c[0])+(c[0]-b[0])*(a[2]-c[2]);if(Math.abs(det)<1e-8)continue;
        const u=((b[2]-c[2])*(x-c[0])+(c[0]-b[0])*(z-c[2]))/det;
        const w=((c[2]-a[2])*(x-c[0])+(a[0]-c[0])*(z-c[2]))/det;
        if(u<0||w<0||u+w>1)continue;
        const h=a[1]*u+b[1]*w+c[1]*(1-u-w);if(h>y+.12)hits.push(h);
      }
    }
    if(!hits.length)throw new Error('Pendant without overhead support: '+name);
    const roof=Math.min(...hits);
    box('Lighting / '+name+' suspension',[x,(roof+y+.08)/2,z],[.035,roof-y-.08,.035],metal,{body:false});
    ceiling(name,x,y,z,.35,intensity,range,tint);
  }
  function porchPole(name,x,z,floor) {
    box('Lighting / '+name+' post',[x,floor+1.5,z],[.12,3.1,.12],metal,{body:true});
    box('Lighting / '+name+' bracket',[x+.3,floor+3,z],[.65,.08,.08],metal,{body:false});
    ceiling(name,x+.55,floor+2.92,z,.3,1.4,10);
  }
  function bollard(name,x,z,{floor=surfaceHeight(x,z),tint=warm,power=1.2,range=7}={}) {
    box('Lighting / '+name+' anchored post',[x,floor+.39,z],[.16,.86,.16],metal,{body:true});
    bulb(name,[x,floor+.79,z],[.18,.12,.18],tint,2.4);
    box('Lighting / '+name+' shield',[x,floor+.89,z],[.28,.06,.28],metal,{body:false});
    lamp(name,[x,floor+.79,z],tint,power,range,{Direction:[0,-1,0],Cone:.1});
  }
  // Activate the existing marina globe lamps and villa entrance sconces.
  for(const p of world.placements.filter(p=>['pier_lamp','wall_light'].includes(p.key))) {
    const e=p.entities[0],local=p.key==='pier_lamp'?[0,3.96,.267]:[0,0,.145];
    const q=rotatePoint(local.map((v,i)=>v*e.scale[i]),e.rotation);
    const at=q.map((v,i)=>v+e.position[i]);
    if(p.key!=='pier_lamp')bulb(e.name,at,[.13,.3,.05],warm,4);
    lamp(e.name,at,warm,p.key==='pier_lamp'?1.75:1.1,p.key==='pier_lamp'?14:6);
  }
  // Lower-level route lighting, not floodlights across the open water.
  for(const x of [-140.5,-149,-165])for(const z of [32,42.5])bollard('berth finger',x+.13,z,{floor:1.25,power:.8,range:6});
  for(const [x,z,floor]of [[-123.8,26.05,1.62],[-173.02,20.5,.86],[-118,24,2]])bollard('boarding transition',x,z,{floor,power:.85,range:6});
  porchPole('chandlery forecourt',-114.5,15,2);
  // These follow the road verge, keeping the 5.5 m carriageway clear.
  for(const [x,z]of [[-84,26],[-66,15],[-55,2],[-54,-14],[-64,-35],[-75,-37]])
    bollard('harbour to villa route',x,z,{power:1.1,range:8});
  for(const [x,z]of [[-46,30],[-35.5,43],[-36.5,59],[-36,74],[-43,82],[-31,80],[0,77],[24,75],[48,76],[68,79]])
    bollard('beach promenade',x,z,{power:1,range:8});
  // The beach stays dark beyond the visitor facilities; fittings face inland.
  porchPole('refreshment counter',-48,68,1.66);
  for(const [x,z]of [[-57,73],[-49,74]])bollard('refreshment terrace',x,z,{floor:1.66,power:1,range:7});
  pendant('lifeguard cabin task lamp','hut',-20.3,5.23,103.5,1.2,7,neutral);
  for(const [x,y,z]of [[-13.13,1.35,106],[-13.13,3.4,99],[-20.3,3.45,105.7]]) {
    bulb('lifeguard stair marker',[x,y,z],[.12,.08,.12],warm,2);
    lamp('lifeguard stair marker',[x,y,z],warm,.65,4.5);
  }
  // Headland: warm low lights on the climbing path, never a line of tall poles
  // competing with the lighthouse silhouette.
  for(const [x,z]of [[80,77],[94,71],[104,64],[110.5,58],[114,49],[117,54],[133,54]])
    bollard('lighthouse approach',x,z,{power:.95,range:8});
  for(const [x,z]of [[121,41],[129,41],[121,49],[129,49]]) {
    const y=6.2;
    box('Lighting / lighthouse uplight housing',[x,y,z],[.3,.16,.3],metal,{body:false});
    bulb('lighthouse uplight',[x,y+.09,z],[.19,.03,.19],neutral,2);
    lamp('lighthouse masonry wash',[x,y+.14,z],neutral,1.6,24,{Direction:[125-x,12,45-z],Cone:.88});
  }
  const beacon=[125,30,45];
  entity({name:'South Head rotating beams',position:beacon,components:[{type:'PalmBeaconAir',Origin:beacon}]});
  bulb('lighthouse lantern',beacon,[.7,1.05,.7],neutral,8);
  for(const phase of [0,Math.PI])lamp('rotating lighthouse optic',beacon,neutral,12,75,{Sweep:true,SweepPhase:phase,Cone:.994,Shadows:false});
  // Indoors, each room has its own ceiling fitting. Walls still cast shadows;
  // no fill lights are placed through partitions to brighten adjoining rooms.
  for(const [name,x,z]of [['kitchen',-100.7,-45.5],['dining',-92.3,-45.5],['lounge',-91,-38],['entrance hall',-97,-41.5],['stair hall',-105.2,-39]])
    houseCeiling(name,x,name==='stair hall'?11.015:7.875,z,1.3,7.5);
  for(const [name,x,z]of [['bedroom',-98,-44.8],['bathroom',-90,-45.2],['study',-91.4,-37.7],['reading room',-100,-37.8],['upper hall',-98.3,-41.15],['stair landing',-105.7,-46.3]])
    houseCeiling(name,x,11.015,z,name==='bedroom'?.75:1.05,6.5,name==='bathroom'?neutral:warm);
  // Synty table lamps and their attached light sources are authored with the interiors.
  for(const x of [-104,-97.5,-90.5])ceiling('veranda downlight',x,7.875,-33.75,.21,1,7);
  pendant('garden pavilion pendant','pavilion',-119,8,-19,1.6,9);
  for(const [x,z]of [[-112.1,-12],[-86,-12],[-112.1,-28.5],[-86,-28.5],[-123.8,-23.2],[-123.8,-14.8]])
    bollard('pool garden',x,z,{floor:5.2,power:.65,range:6});
  // Underwater lenses attach to the pool's inner side walls and face the basin.
  for(const z of [-24.5,-18.5])for(const x of [-105.94,-92.06]) {
    bulb('pool underwater lens',[x,4.6,z],[.035,.16,.2],pool,3);
    lamp('pool underwater lamp',[x+(x<-99?.06:-.06),4.6,z],pool,1.8,9,{Direction:[x<-99?1:-1,-.15,0],Cone:.25});
  }
  // Gentle accent on the entrance trees; the fitting sits on the soil beside
  // the trunk and illuminates this one crown, not an arbitrary patch of sky.
  for(const [x,z]of [[-80,-51],[-83,-9],[-28,89]]) {
    const y=surfaceHeight(x+1,z);
    box('Lighting / palm uplight housing',[x+1,y+.1,z],[.24,.2,.24],metal,{body:false});
    bulb('palm uplight',[x+1,y+.21,z],[.13,.02,.13],warm,2);
    lamp('palm crown accent',[x+1,y+.24,z],warm,1.4,14,{Direction:[-1,7,0],Cone:.91});
  }
  // Only light fixtures emit. Mansion glazing stays clear so the actual room
  // lights and furnishings remain visible through it, day and night.
  for(const key of ['lighthouse','pier_lamp']) {
    const geometry=readGeometry(path.join(ROOT,world.catalog[key].parts[0].glb));
    const glass=geometry.primitives.filter(p=>key==='pier_lamp'||p.material?.name==='Glass_01');
    const prims=glass.map(p=>{
      const indices=[];
      for(let i=0;i<p.indices.length;i+=3){
        const tri=p.indices.slice(i,i+3);
        if(key==='pier_lamp'&&!tri.every(j=>p.positions[j*3+1]>3.72&&p.positions[j*3+2]>.05))continue;
        if(key==='lighthouse'&&!tri.every(j=>p.positions[j*3+1]>20.8))continue;
        indices.push(...tri);
      }
      return {positions:p.positions.map((v,i)=>v+p.normals[i]*.008),normals:p.normals,
        uvs:Array(p.positions.length/3*2).fill(0),indices,material:{color:[1,1,1,1],roughness:.8,name:'Fitted illuminated glass'}};
    });
    if(!prims.some(p=>p.indices.length))throw new Error('No illuminated glass extracted for '+key);
    const file='models/island/'+key+'_lit_glass.glb';writeGlb(path.join(ROOT,file),key+' glass',prims);
    const mesh='island_'+key+'_lit_glass';scene.meshes.push({name:mesh,gltf:file});
    for(const p of world.placements.filter(p=>p.key===key)) {
      const e=p.entities[0],beacon=key==='lighthouse';
      entity({name:'Lighting / '+(beacon?'lighthouse lens':'pier lamp globe'),mesh,position:[...e.position],rotation:[...e.rotation],scale:[...e.scale],castShadows:false,
        material:world.material({color:warm,unlit:true}),components:[{type:'PalmGlow',Tint:beacon?neutral:warm,Power:beacon?5:4,Window:beacon}]});
    }
  }
  for(const p of world.placements.filter(p=>world.catalog[p.key].glow)){
    const source=p.entities[0],asset=world.catalog[p.key],mesh=p.key+'__glow';
    if(!scene.meshes.some(m=>m.name===mesh))scene.meshes.push({name:mesh,gltf:asset.glow});
    const moving=source.body?.type==='dynamic';
    const tint=p.key==='casino_ext_pillar_light'?[.2,1,.55,1]:neutral;
    entity({name:source.name+' / source luminous glass',mesh,position:[...source.position],rotation:[...source.rotation],scale:[...source.scale],castShadows:false,
      material:world.material({color:tint,unlit:true}),components:[{type:'PalmGlow',Tint:tint,Power:2.2,DayTint:[.65,.62,.53,1]},
        ...(moving?[{type:'PalmPropPart',Root:source.id,Offset:[0,0,0]}]:[])]});
  }
  return {lamps:scene.entities.filter(e=>e.components?.some(c=>c.type==='SyntyLamp')).length};
}
