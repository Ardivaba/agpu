// A one-sided wash-up and crockery pantry. The source kitchen modules retain
// their width and worktop height, with depth fitted to a .67 m service counter.
// This leaves a continuous 1.59 m working aisle through the narrow room.
export const assets={
  up_pantry_counter:'office:SM_Prop_Kitchen_Counter_01',
  up_pantry_sink:'office:SM_Prop_Kitchen_CounterSink_01',
  up_pantry_cupboard:'office:SM_Prop_Kitchen_Cabinet_01',
  up_pantry_storage:'office:SM_Prop_Cabinets_01',
  up_pantry_plate:'office:SM_Prop_Dishes_01',
  up_pantry_bowl:'office:SM_Prop_Dishes_03',
  up_pantry_cup:'office:SM_Prop_Cup_01',
  up_pantry_light:'casino:SM_Prop_Lights_10',
};

export const finish={wall:'tile_tex_09',floor:'tile_tex_05'};

export function build(world,{F,light,base,ceiling}){
  const fixed={fixed:true},loose=mass=>({loose:true,mass});
  const top=base+.949572983,fixtures=[];
  // No opposing cabinets: the south side is the uninterrupted service aisle.
  // North wall inner face is -27.3875; the counter back stops at -27.3757.
  for(const [x,key,name]of [
    [6,'up_pantry_counter','returned crockery landing'],
    [7,'up_pantry_sink','pantry wash sink'],
    [8,'up_pantry_sink','pantry rinse sink'],
    [9,'up_pantry_counter','clean crockery landing'],
    [10,'up_pantry_counter','cup sorting counter'],
    [11,'up_pantry_counter','service crockery counter'],
  ]){
    fixtures.push(F(key,x,-27.04,0,base,
      {...fixed,scale:[1,1,.65],name}).id);
    F('up_pantry_cupboard',x,-27.08,0,base+1.75,
      {...fixed,scale:[1,1,.8],name:'closed clean-crockery wall cupboard'});
  }

  // The original source plate is .4355m across and .033083m tall. Its stacks
  // rest on the actual worktop, entirely within the counter footprint.
  for(const [x,count]of [[9,3],[11,2]])
    for(let i=0;i<count;i++)F('up_pantry_plate',x,-26.99,0,top+i*.033084,
      {...loose(.6),name:'clean plate stack '+(i+1)});
  F('up_pantry_bowl',6,-26.99,0,top,
    {...loose(.65),name:'returned bowl awaiting wash-up'});
  for(const [x,z,yaw]of [[9.76,-27.17,0],[10.08,-27.17,12],[9.78,-26.88,-12],[10.11,-26.88,0]])
    F('up_pantry_cup',x,z,yaw,top,
      {...loose(.3),name:'clean service cup'});

  // Compact closed storage is .480 x .564 m. The east cabinet ends at
  // X15.89, before the east door swing zone beginning at X16.2. Both cabinets
  // are outside the south kitchen doorway's X12.45..15.05 clear approach.
  for(const [x,name]of [[12,'dry napkin and service storage'],[15.65,'cleaning supplies cabinet']])
    fixtures.push(F('up_pantry_storage',x,-27.08,0,base,
      {...fixed,name}).id);

  for(const x of [6.6,9.6,12.6,15.6])
    light('up_pantry_light',x,-26.15,ceiling,1,4.2);

  return {
    fixtures,clearAisle:[5.2,-26.7043,17.35,-25.1125],
    minimumAisleWidth:1.5918,worktopHeight:top,
    clearKitchenApproach:[12.45,-26.4,15.05,-25],
  };
}
