import { casinoRoomApi } from './casino-room-api.mjs';
import { buildCasinoArrival } from './casino-arrival.mjs';

// Sunset reference composition, adapted to the playable two-storey resort.
// Every visible architectural/decorative element is an owned Synty mesh.
export function buildCasinoExterior(world){
  const {F,light}=casinoRoomApi(world,'Exterior'),base=5.2,top=world.casino.upper.ceiling;
  const {catalog,scene,entity}=world;
  const gold={color:[.78,.45,.075,1],metallic:.5,roughness:.35};
  const corniceWidth=catalog.casino_ext_cornice.max[0]-catalog.casino_ext_cornice.min[0];
  const litGold={...gold,unlit:true},signInk={texture:'models/palmcity/textures/casino_polygoncasino_texture_01_a.png',color:[1,1,1,1],unlit:true};
  const lamp=(name,x,y,z,tint,power,range,extra={})=>entity({name:'Casino / Exterior / '+name,position:[x,y,z],components:[
    {type:'SyntyLamp',Tint:[...tint,1],Intensity:power,Range:range,NightOnly:true,Shadows:true,...extra},
  ]});
  function tiles(name,x0,z0,x1,z1,y,key='casino_room_floor_foyer'){
    const a=catalog[key],w=a.max[0]-a.min[0],d=a.max[2]-a.min[2];
    for(let x=x0;x<x1-.001;x+=2.5)for(let z=z0;z<z1-.001;z+=2.5){
      const dx=Math.min(2.5,x1-x),dz=Math.min(2.5,z1-z);
      F(key,x+dx/2,z+dz/2,0,y-(a.max[1]-a.min[1]),{scale:[dx/w,1,dz/d],name});
    }
    entity({name:'Casino / Exterior / '+name+' support',position:[(x0+x1)/2,y-.05,(z0+z1)/2],body:{type:'static',shape:'box',size:[x1-x0,.1,z1-z0]}});
    world.cover(x0,z0,x1,z1,y-.12);
  }
  // The original central entrance apron owns its tiles. New paving butts into
  // its four edges, and the drive stops beyond the pedestrian fountain court.
  tiles('west forecourt paving',5,-5,20,16,base);
  tiles('east forecourt paving',27.5,-5,45,16,base);
  tiles('fountain court paving',20,5,27.5,16,base);

  // A ventilated cladding layer stays 15mm off the structural outside face.
  // Door/window bays are deliberately skipped, so no decorative wall seals a view.
  for(const y of [base,world.casino.upper.floor])for(let x=5;x<45;x+=2.5){
    if(y===base&&x===22.5)continue;
    if(y!==base&&[22.5,27.5,32.5].includes(x))continue;
    F(y===base?'casino_ext_facade':'casino_ext_green',x+1.25,-4.755,0,y,{name:'south Art Deco cladding'});
  }
  for(const x of [4.755,45.245])for(const y of [base,world.casino.upper.floor])for(let z=-35;z<-5;z+=2.5){
    if(x<5&&z<-25)continue; // exterior escape stair remains against the original structural wall
    if(z===-20||y>base&&((x<5&&z===-30)||(x>45&&z===-32.5)))continue;
    F(y===base?'casino_ext_facade':'casino_ext_green',x,z+1.25,x<5?90:-90,y,{name:'side Art Deco cladding'});
  }
  for(const y of [base,world.casino.upper.floor])for(let x=5;x<45;x+=2.5){
    if(y>base&&[25,35].includes(x))continue;
    F('casino_ext_green',x+1.25,-35.245,180,y,{name:'rear garden cladding'});
  }
  // Source cornices join the facade horizontally. Short edge gaps are owned
  // by perpendicular corner runs, avoiding overlaid decorative faces.
  for(const y of [8.25,top+.12]){
    for(let x=5;x<45;x+=2.5){
      F('casino_ext_cornice',x+1.262,-4.55,0,y,{scale:[2.498/corniceWidth,1,1],material:gold,name:'south cornice'});
      F('casino_ext_cornice',x+1.262,-35.45,180,y,{scale:[2.498/corniceWidth,1,1],material:gold,name:'rear cornice'});
    }
    for(const x of [4.55,45.45])for(let z=-34.7;z<-5.3;z+=2.5){
      if(x<5&&y<9&&z<-25)continue; // no belt cornice across the escape-stair landing
      const length=Math.min(2.5,-5.3-z);
      F('casino_ext_cornice',x,z+length/2+.012,x<5?90:-90,y,{scale:[(length-.002)/corniceWidth,1,1],material:gold,name:'side cornice'});
    }
  }
  // Ten-metre portico: original coffer ceilings, gold trim and luminous
  // Art Deco column assemblies. A five-metre clear central entry remains.
  const canopy=8.62;
  for(let x=18.75;x<28.75;x+=2.5)for(let z=-4.5;z<.5;z+=2.5)
    F('casino_ext_ceiling6',x+1.25,z+1.25,0,canopy,{name:'portico coffer ceiling'});
  for(const x of [19.45,28.05])for(const z of [-3.7,-.2]){
    const h=canopy-base;
    F('casino_ext_pillar_light',x,z,0,base,{scale:[.60,h/3,.60],fixed:true,name:'portico green luminous column'});
    lamp('green column wash',x,base+1.6,z+.5,[.22,1,.58],1.4,4);
  }
  for(let x=18.75;x<28.75;x+=2.5)F('casino_ext_ceiling_trim',x+1.25,.70,0,canopy-.05,{name:'portico gold fascia'});
  for(const x of [18.55,28.95])for(let z=-4.5;z<.5;z+=2.5)
    F('casino_ext_ceiling_trim',x,z+1.25,x<20?90:-90,canopy-.05,{name:'portico side fascia'});
  for(const x of [21.25,26.25])for(const z of [-3.25,-.75])
    light('up_rest_light',x,z,canopy,1.1,5);
  for(let x=19;x<28.75;x+=.5)F('up_rest_light',x,.925,0,canopy+.04,{scale:.30,pitch:90,name:'portico fascia bulb'});

  F('casino_ext_decor2',23.75,-2.25,0,canopy+.35,{scale:[2.15,2.15,1],material:litGold,components:[{type:'PalmSign',Power:1.5}],name:'central gold fan crown'});
  F('casino_ext_sign3',23.75,-1.75,0,canopy+.4,{scale:1.2,material:signInk,components:[{type:'PalmSign',Power:1.2}],name:'original palm topped Casino sign'});
  for(const x of [11.25,36.25])F('casino_ext_decor2',x,-4.65,0,top+.65,{scale:[2,2,1],material:litGold,components:[{type:'PalmSign',Power:1.5}],name:'wing gold fan pediment'});
  // The source hotel crown is the original reference sign. A low supported
  // rooftop screen gives it a structural home without adding pretend rooms.
  for(let x=16.25;x<31.25;x+=2.5)F('casino_ext_green',x+1.25,-9,0,top+.11,{scale:[1,.65,1],name:'central rooftop sign backing'});
  F('casino_ext_sign5',23.75,-8.75,0,top+2,{scale:.47,material:signInk,components:[{type:'PalmSign',Power:.8}],name:'Sunset Hotel crown'});
  for(const x of [7.5,15,32.5,42.5]){
    F('casino_ext_spot',x,-3.6,180,base,{name:'facade uplight fixture'});
    lamp('warm facade uplight',x,base+.5,-3.6,[1,.67,.3],3,10,{Direction:[0,4,-1.1],Cone:.75,SourceRadius:.08});
  }

  // Original crescent basin, rock group and exact sculptural centrepiece.
  const basin=F('casino_ext_fountain2',23.75,8.3,0,base,{scale:.27,body:{type:'static',shape:'mesh'},name:'sculpture fountain basin'});
  const water=world.place('casino_ext_basin_water',basin.position[0],basin.position[2],0,{y:basin.position[1],scale:.27,physics:false,body:false,
    material:{color:[.09,.43,.48,.75],roughness:.08,metallic:.45,translucent:true},name:'Casino / Exterior / original basin water'});
  water.rotation=basin.rotation;
  F('casino_ext_rock',23.75,7.6,0,base-.65,{scale:.43,body:{type:'static',shape:'mesh'},name:'fountain rock mound'});
  F('casino_ext_sculpture',23.75,7.6,15,base+1.2,{scale:.8,body:false,name:'twisting silver fountain sculpture',material:{color:[.61,.69,.76,1],metallic:.85,roughness:.19}});
  for(const [x,z]of [[20.1,8.7],[27.4,8.7],[23.75,10.5]]){
    F('casino_ext_spot',x,z,0,base+.05,{name:'fountain uplight fixture'});
    lamp('fountain turquoise uplight',x,base+.42,z,[.27,.92,1],2.4,6,{Direction:[23.75-x,3,7.6-z],Cone:.7});
    entity({name:'Casino / Exterior / fountain water jet',position:[x,base+.22,z],components:[{
      type:'ParticleEmitter',Rate:80,Lifetime:[1.02,1.08],Shape:'Point',Direction:[0,0,1],ConeAngle:2,
      Speed:[210,220],VelocityRandom:.03,Gravity:[0,0,-386],Drag:.03,
      Size:[1.5,1.8,1.3,.2],SizeRandom:.15,Sprite:'builtin:spark',Orientation:'Velocity',Stretch:.018,
      Blend:'Alpha',Brightness:1.2,Lighting:0,Softness:2,
      Color0:[.75,.93,1,.85],Color1:[.85,.97,1,.8],Color2:[.7,.91,1,.5],Color3:[.7,.9,1,0],Reserve:128,
    }]});
  }

  // Broad clear walks flank the basin; palms stand in paired planted beds
  // outside those walks. Trunk flares use the island's measured burial depths.
  for(const [x,z,key,yaw]of [[12.2,1,'palm_2',15],[35.8,1,'palm_1',210],[10.2,11,'palm_3',40],[38,11,'palm_4',160]]){
    // Planted beds are source flower/rock arrangements, not random scatter.
    world.place(key,x,z,yaw,{y:base-.62,scale:.9,physics:false,body:{type:'static',shape:'capsule',radius:.25,height:5,center:[0,2.5,0]},name:'Casino / Exterior / forecourt palm'});
    F('casino_ext_rock',x+(x<24?-1.8:1.8),z,80,base-.33,{scale:[.18,.18,.16],name:'landscape rock bed'});
    for(const [dx,dz,angle]of [[-1.2,.1,20],[1,.6,140],[.1,-1,240]])
      F('bush_1',x+dx,z+dz,angle,base-.05,{scale:.55,name:'landscape planting'});
    F('casino_ext_spot',x+.8,z+.8,0,base,{name:'palm uplight fixture'});
    lamp('palm warm uplight',x+.8,base+.45,z+.8,[1,.7,.3],1.8,9,{Direction:[-.8,7,-.8],Cone:.85});
  }
  for(const [x0,x1]of [[6,7],[13,14],[33.5,44]])for(let x=x0;x<x1-.1;x+=2.54){
    const length=Math.min(2.54,x1-x);
    F('casino_ext_garden_rail',x+length/2,15.75,0,base,{scale:[length/2.54,1,1],fixed:true,name:'garden frontage railing'});
  }
  world.casino.exterior={reference:'casino_Finals_054_0003.webp',entrance:[23.75,base,-5],
    fountain:[23.75,base,8.3],walks:[[15.5,2,17.2,16],[30.4,2,32.2,16]],hotelRoomsBuilt:false};
  buildCasinoArrival(world);
}
