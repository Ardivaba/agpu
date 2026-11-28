// Back-of-house circulation: keep every kitchen, toilet, security and escape
// approach clear. The fittings are shallow, original Synty wall/ceiling assets.
export const assets={
  up_service_light:['casino:SM_Prop_Lights_10',{glow:'polygoncasino_emissive_01_a'}],
  up_service_camera:'casino:SM_Prop_Camera_02',
  up_service_exit:'office:SM_Prop_Sign_Exit_01',
  up_service_extinguisher:'office:SM_Prop_Fire_Extinguisher_01',
  up_service_art:'casino:SM_Prop_Wall_Art_03',
};

export const finish={wall:'tile_tex_09',floor:'tile_tex_10'};

export function build(world,{F,light,base,ceiling}){
  // .360 m wide, .090 m deep source flush fittings. A regular 4.5 m spacing
  // keeps the long service route readable without low-hanging chandeliers.
  for(const z of [-33.5,-29,-24.5,-20,-15.5,-11,-6.5])
    light('up_service_light',18.75,z,ceiling,.85,4.8);

  const cameraHeight=world.catalog.up_service_camera.max[1]-world.catalog.up_service_camera.min[1];
  const cameras=[];
  for(const [z,yaw]of [[-30,0],[-10,180]])
    cameras.push(F('up_service_camera',18.75,z,yaw,ceiling-cameraHeight,
      {body:false,name:'service corridor ceiling camera'}).id);

  // Lettering faces into the corridor. The .054 m source depth sits just
  // outside the measured .144 m frame mouldings; the signs are above leaves.
  const exitSigns=[];
  for(const [x,z,yaw,name]of [
    [17.676,-28.75,90,'west escape stair exit sign'],
    [19.824,-23.75,-90,'public gallery exit sign'],
  ])exitSigns.push(F('up_service_exit',x,z,yaw,base+2.55,{body:false,name}).id);

  // A mounted safety fitting belongs on the solid bay between dining and
  // restaurant doors. Its back is 5 mm clear of the wall and its entire
  // footprint stays out of the 1.5 m central walking strip and door sweeps.
  const extinguisher=F('up_service_extinguisher',19.800,-15.7,-90,base+.90,
    {fixed:true,name:'wall-mounted service fire extinguisher'});

  // Three small original Casino geometric pieces break up blank wall bays.
  // The source art is in the YZ plane; face it west and use only .107 m depth.
  for(const z of [-31.3,-27.2,-6.4])
    F('up_service_art',19.829,z,180,base+1.3,
      {scale:.4,body:false,name:'east service wall geometric artwork'});

  return {
    cameras,exitSigns,extinguisher:extinguisher.id,
    clearRoute:[18,-34.8875,19.5,-5.1125],minimumRouteWidth:1.5,
    minimumUsefulWidth:2.10,doorSwingClearance:1.3,
    minimumOverheadFixture:ceiling-cameraHeight,
  };
}
