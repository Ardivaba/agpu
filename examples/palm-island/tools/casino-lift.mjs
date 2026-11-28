// Real source elevator cabin and interlocked sliding leaves in the reserved bay.
import { liftLeafPivots } from './casino-lift-assets.mjs';
export const casinoLiftShaft=[37.5,-15,40,-12.5];

export function buildCasinoLift(world,lower,upper){
  const {catalog,scene,place,entity}=world;
  const scale=[2.267/2.4999939,.95,.84],x=37.6165,z=-12.72;
  const sourceFloor=.0233508301,sourceSill=.0796151733;
  const origin=[x,lower-sourceFloor*scale[1],z];
  const controller=entity({name:'Casino / Lift / controller',position:[38.75,lower,-13.6],components:[{
    type:'PalmLift',Lower:lower,Upper:upper,CenterX:38.75,FrontZ:-12.69,BackZ:-14.53,HalfWidth:.88,
  }]});
  function P(key,at,options={}){
    const e=place(key,at[0],at[2],0,{y:at[1],scale,physics:false,name:'Casino / Lift / '+key,...options});
    // Preserve submillimetre sill and leaf alignment instead of placement rounding.
    e.position=[...at];e.rotation=[0,0,0,1];return e;
  }
  function moving(key,at,landing=-1,slide=0){
    if(slide){
      const pivot=liftLeafPivots[slide<0?'left':'right'];at=at.map((v,i)=>v+pivot[i]*scale[i]);
      // Source leaves meet 5mm off the frame centre and leave a 2mm light slit.
      // Centre the pair, overlap their edges by 6mm, and stagger them 2mm in
      // depth/height so neither broad faces nor hidden end caps are coplanar.
      at[0]+=38.75-(x+1.25558704*scale[0])+(slide<0?.004:-.004);
      if(slide>0){at[2]+=.002;at[1]+=.002;}
    }
    const a=catalog[key],body=slide?{type:'kinematic',shape:'box',size:a.max.map((v,i)=>v-a.min[i]),center:[0,0,0]}:false;
    return P(key,at,{body,components:[{type:'PalmLiftPart',Lift:controller.id,Origin:at,Landing:landing,Slide:slide}]});
  }
  // The former core floor tile lies under the entire shaft. The source cabin
  // supplies its own floor; keeping that tile causes z-fighting at the lower stop.
  const oldFloor=scene.entities.filter(e=>e.name==='Casino / Future stair and lift core floor'&&Math.abs(e.position[0]-37.5)<.01&&Math.abs(e.position[2]+15)<.01);
  const remove=new Set(oldFloor.map(e=>e.id));scene.entities=scene.entities.filter(e=>!remove.has(e.id));
  const cabins=[];
  cabins.push(moving('casino_lift_cabin',origin).id);
  // Native triangle-mesh bodies are static. Keep the complete Synty cabin as
  // moving visible geometry, backed by centred kinematic boxes for its actual
  // floor, walls and roof. The entrance and interior remain empty and usable.
  for(const [name,at,size]of [
    ['floor',[38.75,lower-.045,-13.7],[1.87,.09,1.74]],
    ['threshold',[38.75,lower+.012,-12.78],[1.30,.045,.15]],
    ['west wall',[37.80,lower+1.4,-13.7],[.08,2.8,1.81]],
    ['east wall',[39.70,lower+1.4,-13.7],[.08,2.8,1.81]],
    ['rear wall',[38.75,lower+1.4,-14.59],[1.92,2.8,.08]],
    ['ceiling',[38.75,lower+2.86,-13.7],[1.87,.08,1.74]],
  ])entity({name:'Casino / Lift / moving cabin '+name+' collision',position:at,body:{type:'kinematic',shape:'box',size,center:[0,0,0],friction:.8},
    components:[{type:'PalmLiftPart',Lift:controller.id,Origin:at,Landing:-1,Slide:0}]});
  // Cab door leaves sit behind the landing leaves, with independent physical
  // bodies. 0.56m travel leaves a 1.12m clear opening without entering the gallery.
  const cabinDoorOrigin=[x,lower-sourceSill*scale[1]-.003,z-.055];
  cabins.push(moving('casino_lift_left',cabinDoorOrigin,-1,-.56).id);
  cabins.push(moving('casino_lift_right',cabinDoorOrigin,-1,.56).id);
  const landings=[];
  for(const [floor,y]of [[0,lower],[1,upper]]){
    const at=[x,y-sourceSill*scale[1]-.003,z];
    const shell=P('casino_lift_shell',at,{body:{type:'static',shape:'mesh'},name:'Casino / Lift / landing '+floor+' source shaft and entrance'});
    landings.push({floor,shell:shell.id,left:moving('casino_lift_left',at,floor,-.56).id,right:moving('casino_lift_right',at,floor,.56).id});
    // Original wall module closes the head above the resized source shell.
    const top=at[1]+catalog.casino_lift_shell.max[1]*scale[1],height=3.0057428-(top-y),a=catalog.casino_layout_wall;
    P('casino_layout_wall',[37.6125,top,-12.63],{scale:[2.275/(a.max[0]-a.min[0]),height/a.max[1],1],body:true,name:'Casino / Upper / Lift landing head enclosure'});
    // Small original slab strip bridges the landing to the source threshold.
    const slab=catalog.casino_ceiling_slab;
    P('casino_ceiling_slab',[38.08,y-slab.max[1],-12.68],{scale:[1.34/2.5,1,.18/2.5],body:{type:'static',shape:'mesh'},name:'Casino / Lift / landing '+floor+' threshold bridge'});
  }
  // The source cabin includes its own wall rails, panel and ceiling light detail.
  // This light follows the physical cabin and stays on during travel.
  entity({name:'Casino / Lift / cabin ceiling light',position:[38.75,lower+2.6,-13.65],components:[
    {type:'PalmLiftPart',Lift:controller.id,Origin:[38.75,lower+2.6,-13.65],Landing:-1,Slide:0},
    {type:'SyntyLamp',Tint:[1,.86,.68,1],Intensity:.85,Range:3.2,NightOnly:false,Shadows:true,Direction:[0,-1,0],Cone:.1,SourceRadius:.04},
  ]});
  world.casino.upper.liftOperational=true;
  world.casino.upper.lift={controller:controller.id,bounds:casinoLiftShaft,lower,upper,cabin: cabins,landings,
    entrance:[38.75,-12.69],clearOpening:1.12,controls:'F at landing calls/opens; F inside travels to the other floor'};
}
