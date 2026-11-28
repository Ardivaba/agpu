import { quat } from './world.mjs';
import { transformPoint } from './geometry.mjs';

// Furnishings come from owned Synty packs; metre dimensions and circulation
// determine placement, rather than stretching a prop to fill a room.
export function buildMansionInteriors(world) {
  const {catalog,place,entity}=world,base=5.2,upper=8.2;
  const fixed={body:true,physics:false},mesh={body:{type:'static',shape:'mesh'},physics:false};
  function F(key,x,z,yaw,floor,options={}) {
    const a=catalog[key],s=options.scale??1,scale=Array.isArray(s)?s:[s,s,s];
    const rotation=quat(yaw,options.pitch||0,options.roll||0);
    const points=[]; // Bounding corners also handle upright books.
    for(const px of [a.min[0],a.max[0]])for(const py of [a.min[1],a.max[1]])for(const pz of [a.min[2],a.max[2]])
      points.push(transformPoint([px,py,pz],{position:[0,0,0],rotation,scale}));
    const lo=[0,1,2].map(i=>Math.min(...points.map(p=>p[i]))),hi=[0,1,2].map(i=>Math.max(...points.map(p=>p[i])));
    return place(key,x-(lo[0]+hi[0])/2,z-(lo[2]+hi[2])/2,yaw,
      {...options,y:floor-lo[1],scale,name:options.name||'estate / '+key});
  }
  const rug=(key,x,z,yaw,floor,scale=1)=>F(key,x,z,yaw,floor+.004,{scale,physics:false});
  function lamp(x,z,floor,name='bedside reading lamp') {
    const root=F('suite_lamp_3',x,z,0,floor,{name:'estate / '+name});
    entity({name:'Lighting / '+name,position:[x,floor+.57,z],components:[
      {type:'SyntyLamp',Tint:[1,.72,.43,1],Intensity:.6,Range:3.8,NightOnly:true,Shadows:true},
      {type:'PalmPropPart',Root:root.id,Offset:[0,.57,0]},
    ]});
    return root;
  }

  // Kitchen: a sink under the high window, preparation space either side,
  // a separate appliance counter and an unobstructed route between both doors.
  const counterScale=[1,.95,.7],counterTop=base+.95*.95;
  for(const x of [-102.3,-100.3])F('kitchen_counter',x,-47.48,0,base,{...fixed,scale:counterScale});
  F('kitchen_sink',-101.3,-47.48,0,base,{...fixed,scale:counterScale});
  F('kitchen_counter',-102.5,-45.65,90,base,{...fixed,scale:counterScale});
  F('kitchen_fridge',-98.6,-47.42,0,base,fixed);
  F('kitchen_cabinet',-102.68,-45.65,90,base+1.7,{...fixed,scale:[1,.85,.55]});
  F('microwave',-102.5,-45.65,90,counterTop,{scale:.9});
  F('coffee_machine',-102.3,-47.4,0,counterTop,{scale:.6});
  F('ceramic_cup',-102.0,-47.22,25,counterTop);
  F('bottle',-100.2,-47.35,0,counterTop,{scale:.7,name:'estate / bottle'});
  // Keep the table outside the fitted entrance leaf's full inward swing.
  F('smalltable',-100.4,-45.15,0,base);
  F('chair2',-99.5,-45.15,-90,base);

  // Four dining places: 0.45 m from table edge to chair centre, with a clear
  // route around the group to the sideboard and kitchen doorway.
  rug('interior_rug',-92.3,-45.5,0,base,[1.2,1,1.12]);
  F('interior_table',-92.3,-45.5,90,base,{name:'estate / dining table'});
  for(const x of [-93.4,-91.2])for(const z of [-46.08,-44.92])F('chair2',x,z,x<-92.3?90:-90,base,{name:'estate / dining chair'});
  F('cocktail',-92.05,-45.85,0,base+.75);
  F('cocktail_2',-92.55,-45.15,180,base+.75);
  F('house_flowers',-92.3,-45.5,0,base+.75,{scale:.55});
  F('study_table_2',-89.05,-47.25,0,base,{name:'estate / dining sideboard',...fixed,scale:[.75,1,.8]});
  F('bottle_2',-89.4,-47.35,0,base+.75,{scale:.75});
  F('house_plant',-88.25,-43.95,0,base,{scale:.8,...fixed});

  // Lounge: the chaise faces the garden; a separate armchair completes the
  // conversation group without blocking the French doors or hall.
  rug('interior_rug',-91.2,-38.1,90,base,[1.1,1,1.35]);
  F('suite_couch',-91.15,-36.45,180,base,{name:'estate / garden lounge couch'});
  F('suite_armchair',-88.5,-38.25,-90,base,{name:'estate / garden lounge armchair'});
  F('suite_armchair',-93.65,-38.2,65,base,{name:'estate / lounge guest armchair'});
  F('suite_coffee_2',-91.2,-38.4,0,base,{name:'estate / low lounge table'});
  F('book_open',-91.48,-38.4,15,base+.4371);
  F('cocktail_2',-90.7,-38.4,0,base+.4371);
  F('suite_bedside_2',-88.45,-36.65,180,base,{name:'estate / lounge side table'});
  F('stereo',-88.45,-36.65,180,base+.5973,{scale:.6});
  F('house_plant',-94,-35.95,0,base,fixed);
  F('suite_coffee_2',-89.6,-40.6,0,base,{name:'estate / entrance console',physics:false,body:true,scale:[.8,1,.65]});
  F('house_flowers',-89.3,-40.6,0,base+.4371,{scale:.65});

  // Bedroom: source bed and its five separate pillows retain the authored
  // proportions. Pillows are independent dynamic objects, not baked decoration.
  rug('interior_rug',-97.8,-45.5,0,upper,[1.3,1,1.1]);
  const bed=F('suite_bed',-97.8,-46.45,0,upper,{name:'estate / suite bed'});
  for(let i=1;i<=5;i++)place('suite_pillow_'+i,bed.position[0],bed.position[2],0,{y:bed.position[1],name:'estate / bed pillow '+i});
  for(const x of [-99.35,-96.25]){
    F('suite_bedside_2',x,-47.17,0,upper,{name:'estate / bedside table'});
    lamp(x,-47.15,upper+.5973);
  }
  F('suite_armchair',-101.45,-44.8,65,upper,{name:'estate / bedroom armchair'});
  F('suite_coffee',-100.45,-44.5,0,upper,{scale:.7,name:'estate / bedroom side table'});
  F('book_closed',-100.45,-44.5,20,upper+.4371*.7);
  F('house_plant',-101.7,-47.25,0,upper,fixed);
  F('house_painting',-100.7,-42.31,180,upper+1.15,{physics:false,scale:.65});
  // Wardrobe shell, doors and drawers are all Synty source pieces.
  for(const z of [-43.6,-44.78]) {
    const root=F('house_wardrobe',-92.88,z,-90,upper,fixed);
    const part=(key,offset)=>{const p=transformPoint(offset,root);place(key,p[0],p[2],-90,{y:p[1],name:'estate / wardrobe '+key,...fixed});};
    part('wardrobe_door_1',[-.015,.644,.24]);part('wardrobe_door_2',[.015,.644,.24]);
    part('wardrobe_drawer_1',[-.154,.075,.24]);part('wardrobe_drawer_2',[-.154,.35,.24]);
  }

  // Bathroom: two wall-hung basins, matching mirrors and a glazed shower.
  F('toilet',-91.35,-47.3,0,upper+.028,fixed);
  for(const z of [-44.45,-45.55]) {
    F('interior_sink',-88.02,z,-90,upper+.32,mesh);
    F('bathroom_mirror',-87.76,z,-90,upper+1.07,{physics:false,scale:.75});
  }
  const shower=F('suite_shower',-88.56,-47.28,0,upper+.16,{...mesh,scale:[1,1,1.8]});
  const glass=world.scene.entities.find(e=>e.id===shower.id+1);
  // Swing the source glass door out around its actual west hinge so the
  // shower is accessible. Keep the source fitting and glass as separate parts.
  if(glass?.mesh==='suite_shower__cut_glass'){
    const hinge=[-.684,0,.395],at=transformPoint(hinge,glass);
    glass.rotation=quat(-90);
    const offset=transformPoint(hinge,{...glass,position:[0,0,0]});
    glass.position=at.map((v,i)=>v-offset[i]);
  }
  F('suite_shower_fitting',-88.13,-47.65,0,upper+1.08,{physics:false});
  F('towel',-90.8,-44.7,90,upper+.035,{scale:[.5,1,.55]});

  // Study: a timber desk faces into the room, with a low open bookcase and
  // a reading chair. Shelves use the real mesh collider to support loose books.
  rug('interior_rug_2',-91.2,-37.8,90,upper,[1.4,1,1.1]);
  F('study_table_2',-91.25,-36.45,180,upper,{name:'estate / study desk'});
  F('chair2',-91.25,-37.55,0,upper,{name:'estate / study chair'});
  F('study_monitor',-91.3,-36.25,180,upper+.75,{scale:.7});
  F('study_keyboard',-91.35,-36.68,180,upper+.75,{scale:.8});
  F('study_mouse',-90.93,-36.68,180,upper+.75);
  F('book_closed_2',-92.03,-36.5,12,upper+.75,{scale:.7});
  F('study_shelf_2',-89.15,-39.72,0,upper,mesh);
  for(const [shelf,y] of [[0,.365],[1,.776],[2,1.187]]) {
    F('book_closed_2',-89.8,-39.7,90,upper+y,{scale:.85,name:'estate / study stacked book '+shelf});
    for(let i=0;i<3;i++)F('book_closed',-89.1+i*.073,-39.7,0,upper+y,
      {roll:90,scale:.85,name:'estate / study shelf book '+shelf+':'+i});
  }
  F('house_flowers',-88.65,-39.72,0,upper+1.5976,{scale:.7});
  F('house_plant',-88.12,-36.1,0,upper,fixed);

  // Upstairs reading room: two upholstered chairs and a shared low table.
  rug('interior_rug',-100,-37.75,90,upper,[.9,1,1.05]);
  F('suite_armchair',-101.35,-37.6,90,upper,{name:'estate / reading armchair west'});
  F('suite_armchair',-98.65,-37.6,-90,upper,{name:'estate / reading armchair east'});
  F('suite_coffee',-100,-37.6,0,upper);
  F('book_open',-100,-37.65,0,upper+.4371);
  F('ceramic_cup',-100,-37.3,0,upper+.4371);
  F('suite_bedside_2',-101.4,-36.3,0,upper,{name:'estate / reading lamp table'});
  lamp(-101.4,-36.3,upper+.5973,'reading room table lamp');
  F('house_plant',-98.3,-36.15,0,upper,fixed);
}
