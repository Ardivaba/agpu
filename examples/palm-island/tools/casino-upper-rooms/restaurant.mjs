// Upstairs dining room: generous cross-aisle between two dining bands, with
// the east stair arrival, north lounge doors and west kitchen route connected.
export const assets = {
  up_rest_table: 'office:SM_Prop_Table_01',
  up_rest_table_two: 'office:SM_Prop_Table_02',
  up_rest_chair: 'casino:SM_Prop_Cafe_Chair_01',
  up_rest_service: 'office:SM_Prop_Kitchen_Counter_01',
  up_rest_coffee: 'office:SM_Prop_CoffeeMachine_Small_01',
  up_rest_cup: 'office:SM_Prop_Cup_01',
  up_rest_plate: 'casino:SM_Prop_Sushi_Plate_01',
  up_rest_flowers: 'office:SM_Prop_Plant_Flowers_01',
  up_rest_plant: 'office:SM_Prop_Plant_04',
  up_rest_art: 'casino:SM_Prop_Wall_Art_03',
  up_rest_light: 'casino:SM_Prop_Lights_10',
};

export const finish = {wall:'hotelwall_04',floor:'wood_tex_01'};

export function build(world,{F,light,base,ceiling}) {
  const movable=mass=>({loose:true,mass}), fixed={fixed:true};
  const tables=[];
  // Office tables measure 2.105 x 1.299 m, with their top at .75 m.
  // Casino chairs measure .552 x .686 m and face local +Z. End chairs
  // stay .104 m clear of the tabletop; nobody is seated inside a box body.
  // The two 6-seat groups have a 1.514 m gap between their outer chairs.
  function diningTable(x,z,index) {
    const table=F('up_rest_table',x,z,0,base,
      {...movable(38),name:`dining table ${index}, six covers`});
    const top=table.position[1]+world.catalog.up_rest_table.max[1];
    for(const dx of [-.56,.56]) {
      F('up_rest_chair',x+dx,z-1.04,0,base,
        {...movable(6),name:`table ${index} north dining chair`});
      F('up_rest_chair',x+dx,z+1.04,180,base,
        {...movable(6),name:`table ${index} south dining chair`});
    }
    F('up_rest_chair',x-1.5,z,90,base,
      {...movable(6),name:`table ${index} west dining chair`});
    F('up_rest_chair',x+1.5,z,-90,base,
      {...movable(6),name:`table ${index} east dining chair`});
    F('up_rest_flowers',x,z,12*index,top,
      {...movable(.65),scale:.42,name:`table ${index} small floral centrepiece`});
    // A few occupied settings give the dining room life without repeating a
    // fully dressed banquet everywhere. Plates rest on the measured tabletop.
    if(index===1||index===4) {
      F('up_rest_plate',x-.56,z-.32,0,top,
        {...movable(.65),name:`table ${index} sushi lunch`});
      F('up_rest_cup',x-.91,z-.28,25,top,
        {...movable(.3),scale:.85,name:`table ${index} tea cup`});
      F('up_rest_plate',x+.56,z+.32,180,top,
        {...movable(.65),name:`table ${index} second lunch`});
      F('up_rest_cup',x+.91,z+.28,205,top,
        {...movable(.3),scale:.85,name:`table ${index} second tea cup`});
    }
    tables.push(table.id);
    light('up_rest_light',x,z,ceiling,1.1,4.8);
  }
  let index=0;
  for(const z of [-12.9,-6.9])for(const x of [23.4,28.6])
    diningTable(x,z,++index);

  // Quiet two-person tables at the eastern edge. Their western footprint
  // begins at X32.837, leaving the lounge-door route over two metres wide.
  // The lower table ends before the east entry's south door-swing sector.
  for(const [i,z] of [[5,-12.4],[6,-6.6]]) {
    const table=F('up_rest_table_two',33.5,z,0,base,
      {...movable(22),name:`dining table ${i}, two covers`});
    const top=table.position[1]+world.catalog.up_rest_table_two.max[1];
    F('up_rest_chair',33.5,z-1.02,0,base,
      {...movable(6),name:`table ${i} north dining chair`});
    F('up_rest_chair',33.5,z+1.02,180,base,
      {...movable(6),name:`table ${i} south dining chair`});
    F('up_rest_flowers',33.5,z,0,top,
      {...movable(.5),scale:.38,name:`table ${i} floral centrepiece`});
    tables.push(table.id);
    light('up_rest_light',33.5,z,ceiling,.9,4.5);
  }

  // One compact waiter station faces the cross-aisle. It is away from the
  // kitchen doorway and the dining chairs, with its serving front facing +X.
  const station=F('up_rest_service',20.65,-8.8,90,base,
    {...fixed,name:'waiter tea and coffee station'});
  const worktop=station.position[1]+world.catalog.up_rest_service.max[1];
  F('up_rest_coffee',20.55,-8.92,90,worktop,
    {...movable(5),scale:.65,name:'waiter coffee machine'});
  F('up_rest_cup',20.91,-8.58,90,worktop,
    {...movable(.3),name:'service cup'});
  F('up_rest_plant',20.68,-14.25,15,base,
    {...fixed,name:'northwest dining planter'});

  // Casino geometric artworks are authored in the YZ plane. Their .55
  // scale keeps each piece just over a metre high and clear of the cornice.
  for(const x of [23.4,28.6])
    F('up_rest_art',x,-14.8,-90,base+1.4,
      {body:false,scale:.55,name:'north dining wall geometric artwork'});
  F('up_rest_art',20.2,-8.8,0,base+1.4,
    {body:false,scale:.55,name:'waiter station geometric artwork'});
  for(const x of [23.4,28.6,32.4])
    light('up_rest_light',x,-9.7,ceiling,.8,4.8);

  return {
    tables, seats:28, waiterStation:station.id,
    clearCrossAisle:[21.3,-11.517,33.7,-8.283],
    clearNorthEntryAisle:[30.444,-13.3,32.836,-10],
    tableGroupAisleWidth:1.514,
  };
}
