// The equipment room serves the casino network and surveillance systems.
// Native Office rack assemblies supply the actual server geometry; the room
// keeps a service aisle in front of them and a separate diagnostic workstation.
export const assets={
  up_it_rack_a:'office:SM_Prop_Server_Cabinet_01_Full',
  up_it_rack_b:'office:SM_Prop_Server_Cabinet_02_Full',
  up_it_desk:'office:SM_Prop_Desk_01',
  up_it_monitor:'office:SM_Prop_Computer_Monitor_01',
  up_it_tower:'office:SM_Prop_Computer_Tower_01',
  up_it_chair:'office:SM_Prop_Chair_02',
  up_it_extinguisher:'office:SM_Prop_Fire_Extinguisher_01',
};

export const finish={wall:'tile_tex_09',floor:'tile_tex_05'};

export function build(world,{F,light,base,ceiling}){
  const fixed={fixed:true},loose=mass=>({loose:true,mass});
  const racks=[];
  // Full source rack: .933531 x 1 m, 2.03399 m high. The .1375 m
  // rear clearance prevents wall intersections, while the operating fronts
  // face south. The doorway's westward swing sector starts beyond X16.2.
  for(const [x,key,name] of [
    [13.25,'up_it_rack_a','casino network server cabinet'],
    [14.35,'up_it_rack_b','surveillance recording server cabinet'],
    [15.45,'up_it_rack_a','gaming systems server cabinet'],
  ])racks.push(F(key,x,-34.25,0,base,{...fixed,name}).id);

  // Source desk is 1.958054 x .884768 m, top exactly .75 m above its
  // feet. A box collider is appropriate here: the chair starts .14 m in
  // front of the desktop instead of being spawned inside the solid envelope.
  const desk=F('up_it_desk',14.2,-30.7,180,base,
    {...fixed,name:'technical diagnostic workstation'});
  const desktop=base+.75;
  F('up_it_monitor',13.8,-30.52,180,desktop,
    {...loose(5),name:'network diagnostic monitor'});
  F('study_keyboard',13.85,-30.95,180,desktop,
    {...loose(.8),name:'diagnostic keyboard'});
  F('study_mouse',14.36,-30.96,180,desktop,
    {...loose(.15),name:'diagnostic mouse'});
  F('up_it_tower',14.85,-30.68,180,desktop,
    {...loose(12),name:'diagnostic workstation computer'});
  F('up_it_chair',13.85,-31.63,0,base,
    {...loose(10),name:'technician swivel chair'});

  // Low storage occupies the south wall without entering the east doorway's
  // 1.3 m swing. The source drawer cabinets are .650648 x .851028 m;
  // their .756759 m tops support the spare hardware rather than floating it.
  for(const x of [15.75,16.6])F('interior_cabinet_2',x,-30.65,180,base,
    {...fixed,name:'spare parts drawer cabinet'});
  const cabinetTop=base+.756758881;
  F('study_keyboard',15.75,-30.65,90,cabinetTop,
    {...loose(.8),name:'spare keyboard awaiting installation'});
  F('up_it_tower',16.6,-30.65,180,cabinetTop,
    {...loose(12),name:'spare workstation computer'});
  F('up_it_extinguisher',16.6,-30.21,180,base+1.4,
    {body:false,name:'wall mounted equipment room extinguisher'});

  // Shallow source fittings maintain the full headroom in the service aisle.
  light('staff_light',14,-32.85,ceiling,1.15,4.4);
  light('staff_light',16.2,-31.35,ceiling,1.0,4.2);
  return {
    racks,desk:desk.id,
    clearRackAisle:[12.8,-33.75,16.15,-31.974],
    clearDoorApproach:[16.2,-33.8,17.3875,-31.2],
  };
}
