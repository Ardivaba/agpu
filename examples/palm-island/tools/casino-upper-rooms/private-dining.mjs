// Eight-cover private banquet room. Two original Synty tables join with a
// 20mm seam; all seating, service aisles and door approaches use real metres.
export const assets={
  up_pd_table:'office:SM_Prop_Table_01',
  up_pd_chair:'casino:SM_Prop_Cafe_Chair_01',
  up_pd_plate:'casino:SM_Prop_Sushi_Plate_01',
  up_pd_cup:'office:SM_Prop_Cup_01',
  up_pd_flowers:'office:SM_Prop_Plant_Flowers_01',
  up_pd_service:'office:SM_Prop_Kitchen_Counter_01',
  up_pd_coffee:'office:SM_Prop_CoffeeMachine_Small_01',
  up_pd_plant:'office:SM_Prop_Plant_04',
  up_pd_art:'casino:SM_Prop_Wall_Art_03',
  up_pd_light:'casino:SM_Prop_Lights_10',
};

export const finish={wall:'hotelwall_04',floor:'wood_tex_01'};

export function build(world,{F,light,base,ceiling}){
  const movable=mass=>({loose:true,mass}),tables=[],chairs=[];
  const x=24.2;
  // The source table is 2.1049823 x1.299324951m with its top at .75m.
  // Turn the long axis north/south. No end chairs: the table ends retain
  // 1.5225m to the room walls, including the public entrance approach.
  for(const [i,z]of [[1,-19.8125],[2,-17.6875]]){
    const table=F('up_pd_table',x,z,90,base,
      {...movable(38),name:`banquet table section ${i}`});
    tables.push(table.id);
    const top=table.position[1]+world.catalog.up_pd_table.max[1];
    for(const dz of [-.56,.56])for(const side of [-1,1]){
      const chair=F('up_pd_chair',x+side*1.04,z+dz,side<0?90:-90,base,
        {...movable(6),name:`table ${i} ${side<0?'west':'east'} dining chair`});
      chairs.push(chair.id);
      F('up_pd_plate',x+side*.33,z+dz,side<0?90:-90,top,
        {...movable(.65),name:`table ${i} prepared sushi cover`});
      F('up_pd_cup',x+side*.42,z+dz+.35,side<0?90:-90,top,
        {...movable(.3),scale:.85,name:`table ${i} tea cup`});
    }
    F('up_pd_flowers',x,z,25*i,top,
      {...movable(.6),scale:.40,name:`table ${i} low floral arrangement`});
    light('up_pd_light',x,z,ceiling,1.2,4.8);
  }

  // The waiter station occupies the southwest corner, south of the west
  // service doorway swing. Its source front faces into the room (+X).
  const station=F('up_pd_service',20.7,-16.2,90,base,
    {fixed:true,name:'private dining waiter station'});
  const worktop=station.position[1]+world.catalog.up_pd_service.max[1];
  F('up_pd_coffee',20.62,-16.28,90,worktop,
    {...movable(5),scale:.60,name:'waiter coffee machine'});
  F('up_pd_cup',20.96,-15.93,0,worktop,
    {...movable(.3),name:'waiter clean cup'});

  // Low planting belongs in corners, leaving the dining perimeter clear.
  F('up_pd_plant',26.85,-21.84,8,base,
    {...movable(13),name:'northeast dining planter'});
  F('up_pd_plant',21.0,-21.84,-14,base,
    {...movable(13),name:'northwest dining planter'});
  // Casino art is authored in YZ, with its backing just off the wall face.
  for(const z of [-20.25,-17.25])
    F('up_pd_art',27.308,z,180,base+1.4,
      {body:false,scale:.55,name:'east banquet wall geometric artwork'});
  F('up_pd_art',23.75,-15.192,90,base+1.4,
    {body:false,scale:.55,name:'south banquet wall geometric artwork'});
  for(const [lx,lz]of [[21.65,-19.2],[21.65,-16.3],[25.9,-21.2],[25.9,-16.3]])
    light('up_pd_light',lx,lz,ceiling,.8,4.5);

  return {tables,chairs,seats:8,waiterStation:station.id,
    northEndAisle:1.5225,southEndAisle:1.5225,eastAisle:1.8044,westServiceAisle:2.7044,
    publicDoorApproach:[22.5,-22.5,25,-20.87],serviceDoorApproach:[20,-20,22.6,-17.5]};
}
