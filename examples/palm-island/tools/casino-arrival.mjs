import { casinoRoomApi } from './casino-room-api.mjs';
import { roundRoute } from './world.mjs';

// A small resort arrival: six parking spaces, a separate working delivery
// apron, a drive-through passenger shelter and planted places to wait.
// Visible objects, paving modules and road markings are owned Synty geometry.
export function buildCasinoArrival(world){
  const {F,light}=casinoRoomApi(world,'Arrival'),{catalog,entity}=world,base=5.2;
  const fixed={fixed:true};
  const bounds={parking:[53,-6,74.5,12],service:[-10,-25,0,-12],dropoff:[5.5,13,15.5,23]};
  world.pad('Casino parking formation',63.75,1.5,23,23,base-.015,5);
  world.pad('Casino delivery formation',-5,-18.5,12,15,base-.015,5);
  world.pad('Casino passenger shelter formation',10.5,19.25,12,9.5,base-.015,4);
  world.path('Casino parking approach',roundRoute([[44,19],[64,19],[64,4]],4)
    .map(([x,z])=>[x,base-.015,z]),6,[.35,.36,.34,1]);
  const deliveryJunction=world.height(-19.25,-1.25);
  world.path('Casino separate delivery approach',roundRoute([[-19.25,-1.25],[-14,-5],[-12,-14],[-6,-18.5]],3)
    .map(([x,z])=>[x,deliveryJunction+(base-.015-deliveryJunction)*Math.max(0,Math.min(1,(-1.25-z)/12)),z]),4.5,[.43,.43,.39,1]);

  function paving(name,b,key='casino_arrival_road'){
    const a=catalog[key],w=a.max[0]-a.min[0],d=a.max[2]-a.min[2],h=a.max[1]-a.min[1];
    for(let x=b[0];x<b[2]-.001;x+=2.5)for(let z=b[1];z<b[3]-.001;z+=2.5){
      const sx=Math.min(2.5,b[2]-x),sz=Math.min(2.5,b[3]-z);
      F(key,x+sx/2,z+sz/2,0,base-h,{scale:[sx/w,1,sz/d],name});
    }
    entity({name:'Casino / Arrival / '+name+' support',position:[(b[0]+b[2])/2,base-.06,(b[1]+b[3])/2],
      body:{type:'static',shape:'box',size:[b[2]-b[0],.12,b[3]-b[1]],friction:.8}});
    world.cover(...b,base-.14);
  }
  const lineSize=catalog.casino_arrival_line.max.map((v,i)=>v-catalog.casino_arrival_line.min[i]);
  function paint(name,a,b,width=.075){
    const dx=b[0]-a[0],dz=b[1]-a[1],length=Math.hypot(dx,dz);
    F('casino_arrival_line',(a[0]+b[0])/2,(a[1]+b[1])/2,-Math.atan2(dz,dx)*180/Math.PI,base+.004,
      {scale:[length/lineSize[0],1,width/lineSize[2]],name,shadows:false});
  }
  function sign(key,x,z,yaw,name){
    F('sign_pole_1',x,z,yaw,base,{...fixed,name:name+' post',scale:[1,.86,1]});
    F(key,x,z+.065,yaw,base+1.7,{name});
  }
  function trough(x,z,yaw=0,name='flowering planter'){
    F('planter_4',x,z,yaw,base,{...fixed,name});
    for(const offset of [-.78,0,.78]){
      const angle=yaw*Math.PI/180;
      F('bush_1',x+offset*Math.cos(angle),z-offset*Math.sin(angle),yaw+offset*35,base+.53,
        {scale:.33,name:name+' planting'});
    }
  }

  // North row: a 3.6m accessible bay with an adjacent 1.5m transfer aisle,
  // followed by five 3.2 x 6m bays. The 6m manoeuvring aisle stays completely
  // empty. All spaces join the level 2m pedestrian strip along their south edge.
  paving('parking asphalt',[53,-6,74.5,7]);
  paving('parking pedestrian strip',[45,7,74.5,9],'casino_room_floor_foyer');
  paving('parking bench pocket',[56.8,9,60.8,12],'casino_room_floor_foyer');
  const bays=[{name:'accessible parking bay',x:56.3,width:3.6},
    ...[59.7,62.9,66.1,69.3,72.5].map((x,i)=>({name:'visitor parking bay '+(i+1),x,width:3.2}))];
  for(const x of [54.5,58.1,61.3,64.5,67.7,70.9,74.1])paint('parking bay separator',[x,-5.72],[x,.8]);
  paint('parking bay head line',[54.5,-5.8],[74.1,-5.8]);
  for(let z=-5.4;z<.1;z+=.9)paint('accessible transfer aisle hatch',[53.15,z],[54.3,z+.55],.065);
  for(const bay of bays)F('harbour_parking_stop',bay.x,-5.1,90,base,
    {scale:[.7,1,.42],...fixed,name:bay.name+' wheel stop'});
  sign('casino_arrival_disabled',53.65,-5.5,0,'accessible parking sign');
  sign('harbour_parking_sign',73.8,8.6,180,'visitor parking sign');
  // The crossing is flush with both the parking court and the existing east
  // garden exit. Its bollards protect the walk without constricting it.
  for(const [x,z]of [[52.55,7.2],[52.55,8.8],[45.6,7.2],[45.6,8.8]])
    F('bollard_2',x,z,0,base,{...fixed,name:'parking walk protection'});
  trough(73.6,11,0,'parking arrival planter');
  trough(54.6,11,0,'parking walk planter');
  F('bench_1',58.8,10.15,180,base,{...fixed,name:'parking garden rest bench'});
  // A modest hedge closes the far side, without introducing trees inside bays.
  for(const z of [-4,-1,2,5])F('hedge_2',75.3,z,90,base-.045,{name:'parking east garden hedge'});
  for(const x of [56.3,62.3,68.3,73.4])F('bush_2',x,-7.4,x*9,base-.1,{scale:.65,name:'parking north planted border'});

  // Covered passenger drop-off beside the existing drive. Two rows of original
  // Art Deco columns leave more than 5.8m between their faces; no column sits
  // within the 5.5m carriageway. Passenger access opens through the front rail.
  const roof=8.95;
  for(let x=5.5;x<15.5;x+=2.5)for(let z=13;z<23;z+=2.5)
    F('casino_ext_ceiling6',x+1.25,z+1.25,0,roof,{name:'passenger canopy coffer'});
  for(const x of [6.05,14.95])for(const z of [13.3,22.72])
    F('casino_ext_pillar_light',x,z,0,base,{scale:[.55,(roof-base)/3,.55],...fixed,name:'passenger canopy column'});
  for(const z of [12.80,23.20])for(let x=5.5;x<15.5;x+=2.5)
    F('casino_ext_ceiling_trim',x+1.25,z,0,roof-.05,{name:'passenger canopy fascia'});
  for(const x of [5.30,15.70])for(let z=13;z<23;z+=2.5)
    F('casino_ext_ceiling_trim',x,z+1.25,90,roof-.05,{name:'passenger canopy side fascia'});
  for(const x of [8,13])for(const z of [17.4,21.1])light('up_rest_light',x,z,roof,1.2,6);
  sign('taxi_sign',6.3,14.55,0,'taxi and passenger drop-off sign');
  F('bench_1',8.6,13.45,0,base,{...fixed,name:'covered arrival waiting bench'});
  F('bin_2',6.3,11.7,0,base,{...fixed,name:'arrival litter bin'});
  for(const x of [7.2,12.8])F('bollard_2',x,15.65,0,base,{...fixed,name:'drop-off pedestrian edge bollard'});

  // Fountain-side sitting rooms: backed by planted troughs, with seats looking
  // inward at the sculpture. The two through walks at x16.5 and x31.8 stay open.
  for(const [x,z,yaw]of [[13.1,5.8,90],[35.6,5.8,-90],[18.3,12.5,0],[29.3,12.5,0]])
    F('bench_1',x,z,yaw,base,{...fixed,name:'fountain garden bench'});
  trough(11.8,5.8,90,'west sitting garden trough');
  trough(36.9,5.8,90,'east sitting garden trough');
  trough(18.7,13.7,0,'southwest sitting garden trough');
  trough(28.9,13.7,0,'southeast sitting garden trough');
  // Keep these low beds outside paths and clear of existing palm trunks.
  for(const [x,z,yaw]of [[6.4,4,0],[6.4,7,0],[43.6,4,180],[43.6,7,180]]){
    F('planter_4',x,z,90,base,{...fixed,name:'court perimeter garden trough'});
    for(const dz of [-.7,0,.7])F('bush_2',x,z+dz,yaw+dz*20,base+.51,{scale:.31,name:'court flowering border'});
  }

  // Deliveries arrive from the west, avoiding the fountain and guest parking.
  // The empty 4 x 7m van bay has a working unloading strip beside it; loose
  // crates sit on an actual source pallet, not against the entrance or stairs.
  paving('delivery apron',bounds.service);
  paint('delivery bay west edge',[-9.2,-23.72],[-9.2,-16.2]);
  paint('delivery bay east edge',[-5.2,-23.72],[-5.2,-16.2]);
  paint('delivery bay head',[-9.2,-23.8],[-5.2,-23.8]);
  sign('no_parking',-1,-23.6,180,'keep delivery access clear sign');
  const pallet=F('harbour_pallet',-2.7,-23.2,0,base,{loose:true,mass:22,name:'delivery pallet'});
  const palletTop=base+catalog.harbour_pallet.max[1]-catalog.harbour_pallet.min[1];
  for(const x of [-3.07,-2.33])F('crate',x,-23.2,90,palletTop+.012,{loose:true,mass:8,name:'delivery stores crate'});
  F('cone',-4.35,-23.7,0,base,{loose:true,mass:3,name:'unloading corner cone'});
  for(const [x,z]of [[-1,-24],[-9.2,-12.7],[53.1,6.3],[73.9,6.3],[40.5,13.6]])
    F('pier_lamp',x,z,0,base,{...fixed,name:'arrival garden globe lamp'});
  trough(1.3,-22.6,90,'service entrance screening planter');
  // The level service path joins the pre-existing west doorway approach.
  paving('service doorway walk',[0,-20,5,-17.5],'casino_room_floor_foyer');

  world.casino.arrival={floor:base,bounds,parkingBays:bays.map(b=>({...b,center:[b.x,base,-2.5],depth:6})),
    parkingAisle:[53,1,74.5,7],accessibleTransfer:[53,-6,54.5,1],pedestrianLink:[45,7,74.5,9],
    dropoffClearance:roof-base,serviceBay:[-9.2,-23.8,-5.2,-16.2],
    treeExclusions:[[-13,-28,4,-10],[50,-10,79,12],[3,14,18,26]],
    clearWalks:[[15.5,2,17.2,16],[30.4,2,32.2,16]],deliveryPallet:pallet.id};
}
