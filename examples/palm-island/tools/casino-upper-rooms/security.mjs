// Surveillance staff work facing the north wall, leaving the south entrance
// and the approach behind both operator chairs clear.
export const assets={
  up_security_desk:'military:SM_Prop_Desk_01',
  up_security_monitor:'office:SM_Prop_Computer_Monitor_05',
  up_security_keyboard:'office:SM_Prop_Computer_Keyboard_01',
  up_security_mouse:'office:SM_Prop_Computer_Mouse_01',
  up_security_chair:'casino:SM_Prop_Manager_Chair_01',
  up_security_records:'military:SM_Prop_Cabinet_Small_01',
  up_security_phone:'casino:SM_Prop_Phone_Cordless_01',
  up_security_light:'casino:SM_Prop_Lights_10',
  up_security_camera:'casino:SM_Prop_Camera_02',
};

export const finish={wall:'tile_tex_07',floor:'tile_tex_05'};

export function build(world,{F,light,base,ceiling}){
  const loose=mass=>({loose:true,mass}),fixed={fixed:true};
  const workstations=[];
  // The source desktop is the asset's true upper face at .917550659 m.
  // Uniform .85 scale gives a .780 m working height and a 1.955 x .938 m
  // footprint. Two .873 m monitors fit without hanging over either edge.
  for(const [index,x]of [7.1,10.4].entries()){
    const desk=F('up_security_desk',x,-34.05,0,base,
      {...fixed,scale:.85,name:'surveillance workstation '+(index+1)});
    const top=base+world.catalog.up_security_desk.max[1]*.85;
    for(const dx of [-.48,.48])
      F('up_security_monitor',x+dx,-34.28,0,top,
        {...loose(4),scale:.85,name:'surveillance desk monitor'});
    F('up_security_keyboard',x-.16,-33.83,0,top,
      {...loose(.65),name:'operator keyboard'});
    F('up_security_mouse',x+.43,-33.83,0,top,
      {...loose(.15),name:'operator mouse'});
    F('up_security_chair',x,-32.93,180,base,
      {...loose(12),name:'surveillance operator chair '+(index+1)});
    workstations.push(desk.id);
  }
  const worktop=base+world.catalog.up_security_desk.max[1]*.85;
  F('up_security_phone',11.12,-33.82,-10,worktop,
    {...loose(.65),name:'security control telephone'});

  // Storage fronts face the room; their backs are 15 cm off the plaster.
  // Cabinets retain source dimensions and sit outside the entrance swing.
  F('up_security_records',5.53,-31.2,90,base,
    {...fixed,name:'incident records cabinet'});
  F('up_security_records',11.97,-31.2,-90,base,
    {...fixed,name:'restricted security records cabinet'});
  // The desk log rests on the unused left corner of the second desk.
  F('book_closed',9.69,-33.82,8,worktop,
    {...loose(.45),name:'shift handover log'});
  F('up_security_camera',9.9,-30.65,0,ceiling-.148152619,
    {body:false,name:'security entry ceiling camera'});
  for(const x of [7.1,10.4])for(const z of [-33.65,-31.2])
    light('up_security_light',x,z,ceiling,.85,4.5);

  return {workstations,operators:2,monitors:4,
    clearEntry:[7.45,-31.5,10.05,-30.15],
    clearCrossAisle:[5.9,-32.53,11.6,-30.65]};
}
