// Reference 033: the staff circulation keeps the pale octagonal floor and
// clean white panels, with installed security fittings above a clear route.
export const assets={
  corridor_light:['casino:SM_Prop_Lights_10',{glow:'polygoncasino_emissive_01_a'}],
  corridor_camera:'casino:SM_Prop_Camera_02',
};

export const finish={wall:'tile_tex_09',floor:'tile_tex_10'};

export function build(world,{F,light}) {
  const ceiling=8.2057;
  // Source Lights_10 is .3602 m across and .08988 m deep. Five shallow
  // fittings distribute light along the 30 m run without hanging pendants.
  for(const z of [-32,-26,-20,-14,-8])
    light('corridor_light',18.75,z,ceiling,1.05,5.2);

  // The source camera is a ceiling-mounted .251 m dome, dropping .14815 m.
  // Its lens and base are already assembled; neither doorway sweep nor the
  // full-height walking envelope needs a freestanding security prop.
  const camera=world.catalog.corridor_camera;
  const cameraHeight=camera.max[1]-camera.min[1];
  for(const [index,z]of [-29.8,-10.2].entries())
    F('corridor_camera',18.75,z,index?180:0,ceiling-cameraHeight,
      {fixed:true,body:false,name:'ceiling security camera '+(index+1)});

  // No art, signs or furniture project into any of the seven door swings.
  return {clearRoute:[17.6125,-34.8875,19.8875,-5.1125],minimumFixtureHeight:ceiling-cameraHeight};
}
