import fs from 'node:fs';
import path from 'node:path';
import { ROOT,writeGlb } from './world.mjs';
import { readGeometry } from './geometry.mjs';
import { transformPoint } from './geometry.mjs';
import { upperRoomModules } from './casino-upper-room-set.mjs';
import { casinoRoomApi } from './casino-room-api.mjs';
import { finishCasinoWalls } from './casino-finishes.mjs';
import { casinoAperture,installCasinoDoors,installCubicleDoors } from './casino-doors.mjs';
import { buildCasinoLift,casinoLiftShaft } from './casino-lift.mjs';

// Upper-floor programme: hospitality and quieter gaming over the existing
// public rooms, with plumbing/service rooms over the western service wing.
// All visible geometry is assembled from owned Casino source meshes.
export const upperRooms=[
  ['Security office',[5,-35,12.5,-30],'service'],
  ['IT and equipment',[12.5,-35,17.5,-30],'service'],
  ['West stair lobby',[5,-30,17.5,-27.5],'marble'],
  ['Pantry and wash-up',[5,-27.5,17.5,-25],'service'],
  ['Kitchen',[5,-25,17.5,-15],'service'],
  ['Guest washrooms',[5,-15,12.5,-5],'service'],
  ['Washroom lobby',[12.5,-15,17.5,-10],'service'],
  ['Accessible washroom',[12.5,-10,17.5,-5],'service'],
  ['Service corridor',[17.5,-35,20,-5],'marble'],
  ['Poker salon',[20,-35,32.5,-25],'gaming'],
  ['Private gaming A',[32.5,-35,40,-25],'gaming'],
  ['Private gaming B',[40,-35,45,-25],'gaming'],
  ['North gallery',[20,-25,45,-22.5],'marble'],
  ['Private dining',[20,-22.5,27.5,-15],'office'],
  ['Members lounge',[27.5,-22.5,35,-15],'gaming'],
  ['Restaurant',[20,-15,35,-5],'office'],
  ['East gallery',[35,-22.5,37.5,-5],'marble'],
  ['Cocktail lounge',[37.5,-22.5,45,-15],'gaming'],
  ['Public stair and lift lobby',[37.5,-15,45,-5],'marble'],
].map(([name,bounds,finish])=>({name,bounds,finish}));

export function buildCasinoUpper(world){
  if(upperRoomModules.length!==19)throw Error('Expected a dedicated furnishing module for each upper room');
  const {catalog,scene,entity}=world,lower=5.2,ceiling=8.2057;
  const slab=catalog.casino_ceiling_slab,base=ceiling+slab.max[1]-slab.min[1],rise=(base-lower)/2,mid=lower+rise;
  const half=.1125,meshBody={type:'static',shape:'mesh'},openings=[],stairs=[];
  const hole=[39,-12.5,44.5,-7.5];
  const voids=[hole,casinoLiftShaft];
  const P=(key,x,z,y=base,yaw=0,options={})=>{
    const first=scene.entities.length,e=world.place(key,x,z,yaw,{y,physics:false,name:'Casino / Upper / '+key,...options});
    for(const part of scene.entities.slice(first)){
      part.rotation=[0,Math.sin(yaw*Math.PI/360),0,Math.cos(yaw*Math.PI/360)];
      part.position=[x,y,z];
    }
    return e;
  };
  const support=(name,b,y)=>entity({name:'Casino / Upper / '+name+' support',position:[(b[0]+b[2])/2,y-.05,(b[1]+b[3])/2],
    body:{type:'static',shape:'box',size:[b[2]-b[0],.1,b[3]-b[1]],friction:.8}});
  const finishMeshes=new Map();
  function floorMesh(finish){
    if(finishMeshes.has(finish))return finishMeshes.get(finish);
    const source=path.join(ROOT,catalog[finish.startsWith('casino_')?finish:'casino_layout_'+finish].parts[0].glb),b=fs.readFileSync(source),g=JSON.parse(b.subarray(20,20+b.readUInt32LE(12)));
    const material=g.materials.find(m=>m.pbrMetallicRoughness.baseColorTexture),pbr=material.pbrMetallicRoughness;
    const uri=g.images[g.textures[pbr.baseColorTexture.index].source].uri;
    const geometry=readGeometry(path.join(ROOT,slab.parts[0].glb)),prims=[];
    for(const p of geometry.primitives){
      const top=[],rest=[];
      for(let i=0;i<p.indices.length;i+=3){const tri=p.indices.slice(i,i+3);(tri.every(j=>p.normals[j*3+1]>.9)?top:rest).push(...tri);}
      prims.push({...p,indices:top,material:{name:finish,uri,color:[1,1,1,1],roughness:.9}},
        {...p,indices:rest,material:{name:'Original ivory ceiling',color:[.72,.68,.57,1],roughness:.9}});
    }
    const name='casino_upper_slab_'+finish,gltf='models/palmcity/'+name+'.glb';
    writeGlb(path.join(ROOT,gltf),name,prims);scene.meshes.push({name,gltf});finishMeshes.set(finish,name);return name;
  }
  function tile(name,b,y,finish='marble'){
    const e=P('casino_ceiling_slab',b[0],b[1],y-slab.max[1],0,{scale:[(b[2]-b[0])/2.5,1,(b[3]-b[1])/2.5],body:false,name});
    e.mesh=floorMesh(finish);return e;
  }
  function floorRect(name,b,y,finish='marble'){
    for(let x=b[0];x<b[2]-.001;x+=2.5)for(let z=b[1];z<b[3]-.001;z+=2.5)
      tile(name,[x,z,Math.min(x+2.5,b[2]),Math.min(z+2.5,b[3])],y,finish);
    support(name,b,y);
  }
  // Reuse the same structural slab faces as the downstairs ceiling. Only the
  // upstairs-facing triangles receive a floor finish; no stacked duplicate skin.
  for(let x=5;x<45;x+=2.5)for(let z=-35;z<-5;z+=2.5){
    const xs=[x,...new Set(voids.flatMap(h=>[h[0],h[2]]).filter(v=>v>x&&v<x+2.5)),x+2.5].sort((a,b)=>a-b);
    const zs=[z,...new Set(voids.flatMap(h=>[h[1],h[3]]).filter(v=>v>z&&v<z+2.5)),z+2.5].sort((a,b)=>a-b);
    for(let i=0;i<xs.length-1;i++)for(let j=0;j<zs.length-1;j++){
      const cx=(xs[i]+xs[i+1])/2,cz=(zs[j]+zs[j+1])/2;
      if(voids.some(h=>cx>h[0]&&cx<h[2]&&cz>h[1]&&cz<h[3]))continue;
      const room=upperRooms.find(r=>cx>r.bounds[0]&&cx<r.bounds[2]&&cz>r.bounds[1]&&cz<r.bounds[3]);
      const config=upperRoomModules.find(r=>r.label===room.name);
      tile('Casino / Upper / '+room.name+' floor',[xs[i],zs[j],xs[i+1],zs[j+1]],base,config?'casino_upper_floor_'+config.id:room.finish);
    }
  }
  for(const b of [[5,-35,45,-15],[5,-15,37.5,-12.5],[40,-15,45,-12.5],[5,-12.5,39,-7.5],[44.5,-12.5,45,-7.5],[5,-7.5,45,-5]])support('structural floor',b,base);
  function run(name,axis,fixed,start,end,portals=[],y=base){
    const yaw=axis==='H'?0:-90;
    function emit(key,a,b){
      const width=catalog[key].max[0]-catalog[key].min[0];
      const window=key==='casino_upper_window';
      const e=P(key,axis==='H'?a:fixed,axis==='H'?fixed:a,y,yaw,{scale:[(b-a)/width,1,1],
        body:key.includes('doorway')||key.includes('double')?meshBody:true,name:'Casino / Upper / '+name});
      if(e.body?.shape==='mesh'){
        // Door frames have three solid members. Their exact measured aperture
        // is preserved while small box colliders avoid the GPU large-body list.
        delete e.body;
        const ap=casinoAperture(key),m=catalog[key];
        for(const [lo,hi]of [
          [[m.min[0],0,-.1125],[ap.left,m.max[1],.1125]],
          [[ap.right,0,-.1125],[m.max[0],m.max[1],.1125]],
          [[ap.left,ap.top,-.1125],[ap.right,m.max[1],.1125]],
        ]){
          const center=transformPoint(lo.map((v,i)=>(v+hi[i])/2),e);
          entity({name:e.name+' frame support',position:center,rotation:e.rotation,
            body:{type:'static',shape:'box',size:hi.map((v,i)=>(v-lo[i])*e.scale[i])}});
        }
      }
      if(window)e.components=[{type:'PalmWindow',Center:axis==='H'?[(a+b)/2,y+1.5,fixed]:[fixed,y+1.5,(a+b)/2],Normal:axis==='H'?[0,0,1]:[1,0,0],Width:b-a,Height:3}];
      return e;
    }
    const solid=(a,b)=>{
      // End source modules at adjacent room boundaries before tiling. Otherwise
      // a triangle can cross a partition and carry the next room's wallpaper.
      const along=axis==='H'?0:1,across=1-along;
      const cuts=[a,...new Set(upperRooms
        .filter(r=>fixed>=r.bounds[across]-half&&fixed<=r.bounds[across+2]+half)
        .flatMap(r=>[r.bounds[along],r.bounds[along+2]])
        .filter(v=>v>a+.001&&v<b-.001)),b].sort((x,y)=>x-y);
      for(let i=0;i<cuts.length-1;i++)for(let at=cuts[i];at<cuts[i+1]-.001;at+=2.5)
        emit('casino_layout_wall',at,Math.min(at+2.5,cuts[i+1]));
    };
    let cursor=start;
    for(const p of [...portals].sort((a,b)=>a.at-b.at)){
      const lo=p.at-(p.width||2.5)/2,hi=p.at+(p.width||2.5)/2;
      if(lo<cursor-.00001||hi>end+.00001)throw Error('Upper opening outside wall: '+name);
      solid(cursor,lo);const key=p.window?'casino_upper_window':p.double?'casino_layout_double':'casino_layout_doorway',e=emit(key,lo,hi);
      openings.push({name:p.name||name,frame:e.id,asset:key,window:!!p.window,center:axis==='H'?[p.at,y,fixed]:[fixed,y,p.at],yaw});cursor=hi;
    }
    solid(cursor,end);
  }
  run('west exterior wall','V',5,-35-half,-5+half,[{at:-28.75,name:'West escape stair'}]);
  run('east exterior wall','V',45,-35-half,-5+half,[{at:-31.25,window:true},{at:-18.75,window:true}]);
  run('north exterior wall','H',-35,5+half,45-half,[{at:26.25,window:true},{at:36.25,window:true}]);
  run('south exterior wall','H',-5,5+half,45-half,[{at:23.75,window:true},{at:28.75,window:true},{at:33.75,window:true}]);
  run('service west partition','V',17.5,-35+half,-5-half,[
    {at:-32.5,name:'IT access'},{at:-28.75,name:'West stair lobby access',double:true},
    {at:-26.25,name:'Pantry access'},{at:-18.75,name:'Kitchen service access'},
    {at:-12.5,name:'Washroom lobby access'},{at:-7.5,name:'Accessible washroom access'},
  ]);
  run('service east partition','V',20,-35+half,-5-half,[
    {at:-23.75,name:'Public gallery to west stair',double:true},
    {at:-18.75,name:'Private dining service'},{at:-11.25,name:'Restaurant service and toilets'},
  ]);
  run('security IT divider','V',12.5,-35+half,-30-half);
  // Door frames have 31.5 mm deeper mouldings than the ordinary wall body.
  // These T-junctions terminate at that measured moulding face.
  run('security lobby divider','H',-30,5+half,17.5-.14402,[{at:8.75,name:'Security office access'}]);
  run('pantry lobby divider','H',-27.5,5+half,17.5-.14402);
  run('pantry kitchen divider','H',-25,5+half,17.5-.14402,[{at:13.75,name:'Kitchen pantry connection'}]);
  run('kitchen washroom divider','H',-15,5+half,17.5-half);
  run('washroom service divider','V',12.5,-15+half,-5-half,[{at:-12.5,name:'Main washroom access'}]);
  run('cleaning accessible divider','H',-10,12.5+half,17.5-half);
  run('private gaming A west wall','V',32.5,-35+half,-25-half);
  run('private gaming B west wall','V',40,-35+half,-25-half);
  run('gaming gallery partition','H',-25,20+.14402,45-half,[
    {at:26.25,name:'Poker salon entrance',double:true},{at:36.25,name:'Private gaming A entrance'},{at:42.5,name:'Private gaming B entrance'},
  ]);
  run('dining north wall','H',-22.5,20+.14402,35+half,[{at:23.75,name:'Private dining entrance'},{at:31.25,name:'Members lounge entrance'}]);
  run('cocktail north wall','H',-22.5,37.5-half,45-half);
  run('private dining lounge divider','V',27.5,-22.5+half,-15-half);
  run('restaurant north wall','H',-15,20+half,35-half,[{at:31.25,name:'Members lounge restaurant connection',double:true}]);
  run('gallery west wall','V',35,-22.5+half,-5-half,[{at:-18.75,name:'Members lounge gallery entrance',double:true},{at:-8.75,name:'Restaurant entrance',double:true}]);
  run('gallery east wall','V',37.5,-22.5+half,-5-half,[{at:-18.75,name:'Cocktail lounge entrance',double:true},{at:-6.25,width:2.275,name:'Public upper stair entrance',double:true}]);
  run('cocktail stair divider','H',-15,37.5+half,45-half);

  function guard(name,x0,z0,x1,z1,y){
    const dx=x1-x0,dz=z1-z0,length=Math.hypot(dx,dz),yaw=Math.atan2(dx,dz)*180/Math.PI;
    const e=P('casino_rail',x0,z0,y,yaw,{scale:[1,1,length/2.5],body:true,name:'Casino / Upper / '+name});
    e.components=[{type:'PalmWindow',Center:[(x0+x1)/2,y+.56,(z0+z1)/2],Normal:[dz/length,0,-dx/length],Width:length,Height:1.125}];
  }
  function flight(name,x,z,y,yaw,width){
    // Bury the toe face just inside the floor-tile edge, avoiding a coincident
    // below-floor end cap while keeping the source risers and treads intact.
    const run=name.includes('lower flight')?2.498:2.5;
    if(name.includes('lower flight'))z-=.002;
    const a=catalog.casino_stairs,scale=[width/(a.max[0]-a.min[0]),rise/a.max[1],run/(a.max[2]-a.min[2])];
    const e=P('casino_stairs',x,z,y,yaw,{scale,body:meshBody,name:'Casino / Upper / '+name});
    const sign=yaw===0?1:-1;
    for(const edge of [0,width])P('casino_stair_rail',x+sign*edge,z,y,yaw,{scale:[1,scale[1],scale[2]],body:meshBody,name:'Casino / Upper / '+name+' handrail',
      components:[{type:'PalmWindow',Center:[x+sign*edge,y+(rise+1.15)/2,z-sign*1.25],Normal:[1,0,0],Width:2.5,Height:rise+1.15}]});
    stairs.push({name,entity:e.id,start:[x+sign*width/2,y,z],end:[x+sign*width/2,y+rise,z-sign*run],width,rise,run});
  }
  flight('public lower flight',39,-7.5,lower,0,2.2);
  flight('public upper flight',44.2,-10,mid,180,2.2);
  floorRect('Casino / Upper / public half landing',[39,-12.5,44.2,-10],mid);
  guard('public half landing rear guard',39.07,-12.43,44.13,-12.43,mid);
  guard('public half landing west guard',39,-12.36,39,-10.07,mid);
  guard('public half landing east guard',44.2,-12.36,44.2,-10.07,mid);
  guard('public landing west void guard',39,-12.43,39,-7.57,base);
  guard('public landing north void guard',39.07,-12.43,44.43,-12.43,base);
  guard('public landing east void guard',44.5,-12.43,44.5,-7.57,base);
  guard('public landing front guard',39.07,-7.5,41.93,-7.5,base);
  guard('public landing corner guard',44.27,-7.5,44.43,-7.5,base);

  for(const y of [lower,base])run('lift side enclosure','V',40,-15+half,-12.5,[],y);

  // Independent west service/escape stair: the route never passes through
  // the counting room, office or vault downstairs.
  world.pad('Casino west stair formation',2.5,-30,6,12,lower-.015,3);
  world.cover(0,-35,5,-25,lower-.12);
  world.path('Casino west stair approach',[[1.25,lower-.015,-26.25],[-2,lower-.015,-23],[-5,lower,-18.75]],2.5,[.69,.65,.53,1]);
  floorRect('Casino / Upper / west stair ground apron',[0,-35,5,-25],lower,'service');
  flight('west lower flight',.3,-30,lower,0,2);
  flight('west upper flight',4.7,-32.5,mid,180,2);
  floorRect('Casino / Upper / west half landing',[.3,-35,4.7,-32.5],mid,'service');
  floorRect('Casino / Upper / west upper landing',[2.5,-30,5,-27.5],base,'service');
  guard('west mid rear guard',.37,-34.93,4.63,-34.93,mid);
  guard('west mid outer guard',.3,-34.86,.3,-32.57,mid);
  guard('west mid inner guard',4.7,-34.86,4.7,-32.57,mid);
  guard('west upper outer guard',2.5,-29.93,2.5,-27.57,base);
  guard('west upper front guard',2.57,-27.5,4.8875,-27.5,base);
  for(const [x,z,y]of [[.55,-34.7,mid],[4.45,-34.7,mid],[2.75,-27.75,base],[4.65,-27.75,base]])
    P('casino_pillar',x,z,lower,0,{scale:[.65,(y-lower-.1)/catalog.casino_pillar.max[1],.65],body:true,name:'Casino / Upper / west stair support column'});
  const top=base+catalog.casino_layout_wall.max[1];
  world.casino.upper={phase:'Furnished hospitality floor',floor:base,ceiling:top,bounds:[5,-35,45,-5],
    rooms:upperRooms,openings,stairs,stairOpening:hole,liftReserve:[37.5,-15,40,-12.5],liftOperational:false,roofBuilt:true,roomDetails:{}};
  buildCasinoLift(world,lower,base);
  finishCasinoWalls(world,{rooms:upperRooms},upperRoomModules,'casino_upper_wall_',e=>e.name?.startsWith('Casino / Upper /'));
  for(const room of upperRoomModules){
    const details=room.build(world,{...casinoRoomApi(world,'Upper / '+room.label),base,ceiling:top});
    world.casino.upper.roomDetails[room.id]={finish:room.finish,...details};
  }
  installCasinoDoors(world,{openings,target:world.casino.upper,prefix:'Casino / Upper / Door / ',
    passages:['West stair lobby access','Public gallery to west stair','Public upper stair entrance','Restaurant entrance','Members lounge gallery entrance','Cocktail lounge entrance','Members lounge restaurant connection'],
    signs:{'West escape stair':-1,'IT access':-1,'Pantry access':-1,'Kitchen service access':-1,'Washroom lobby access':-1,'Accessible washroom access':-1,'Main washroom access':-1,
      'Security office access':1,'Poker salon entrance':1,'Private gaming A entrance':1,'Private gaming B entrance':1,'Private dining entrance':-1,'Members lounge entrance':-1,'Kitchen pantry connection':-1}});
  const cubicles=Object.values(world.casino.upper.roomDetails).flatMap(r=>r.cubicleDoors||[]);
  if(cubicles.length)installCubicleDoors(world,cubicles,world.casino.upper,'Casino / Upper / Door / ');
  for(let x=5;x<45;x+=2.5)for(let z=-35;z<-5;z+=2.5)
    P('casino_ceiling_slab',x,z,top-slab.min[1],0,{body:false,name:'Casino / Upper / Roof / structural ceiling'});
}
