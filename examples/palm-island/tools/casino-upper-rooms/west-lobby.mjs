// West escape landing: retain a continuous route between the public gallery,
// security office and independent outside stair. All fittings are owned Synty.
export const assets={
  up_west_light:['casino:SM_Prop_Lights_10',{glow:'polygoncasino_emissive_01_a'}],
  up_west_camera:'casino:SM_Prop_Camera_02',
  up_west_exit:'office:SM_Prop_Sign_Exit_01',
  up_west_extinguisher:'office:SM_Prop_Fire_Extinguisher_01',
  up_west_art:'casino:SM_Prop_Wall_Art_03',
};

export const finish={wall:'tile_tex_09',floor:'tile_tex_10'};

export function build(world,{F,light,base,ceiling}){
  // The .36 m flush fittings leave the full stair-lobby headroom clear.
  for(const x of [6.5,9.5,12.5,15.5])
    light('up_west_light',x,-28.75,ceiling,.9,4.5);

  // Sign source front faces +Z. Rotating it onto the two end walls presents
  // its lettering to arrivals approaching from either direction. The backs
  // sit 5 mm in front of the .144 m-deep doorway mouldings, above the leaves.
  const exits=[];
  for(const [x,yaw,name]of [[5.176,90,'west outside stair exit sign'],[17.324,-90,'east gallery exit sign']])
    exits.push(F('up_west_exit',x,-28.75,yaw,base+2.55,
      {body:false,name}).id);

  // An extinguisher stands on the floor, clear of the escape door and security
  // office's swing. It is loose physics equipment, not floating wall decor.
  const extinguisher=F('up_west_extinguisher',12,-27.73,180,base,
    {loose:true,mass:5,name:'escape lobby fire extinguisher'});

  // Casino art is authored in the YZ plane. The shallow south-wall pair
  // projects only .12 m and does not narrow the 1.5 m central walking strip.
  for(const x of [10.7,14.1])
    F('up_west_art',x,-27.68,90,base+1.15,
      {scale:.45,body:false,name:'south wall geometric artwork'});

  const a=world.catalog.up_west_camera,height=a.max[1]-a.min[1];
  const camera=F('up_west_camera',6.2,-28.75,90,ceiling-height,
    {body:false,name:'escape landing ceiling security camera'});

  return {
    exitSigns:exits,extinguisher:extinguisher.id,camera:camera.id,
    clearRoute:[5.15,-29.5,17.35,-28],
    minimumRouteWidth:1.5,
    doorSwingClearance:1.3,
  };
}
