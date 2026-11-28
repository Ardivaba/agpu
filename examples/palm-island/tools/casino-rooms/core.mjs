// Ground-floor entrance to the public stair. The upper-floor module supplies
// the flights, their ceiling opening, and the working two-stop Synty lift.
export const assets={
  core_ceiling_light:'casino:SM_Prop_Lights_10',
};

// Continue the public foyer's pale octagonal marble and white/gold panels.
export const finish={wall:'hotelwall_01',floor:'tile_tex_10'};

export function build(world,{light}) {
  const ceiling=8.2057;
  // Source fitting is only .08988 m deep and .3602 m across. Four restrained
  // ceiling positions light the entry and reserve without obstructing headroom.
  for(const x of [39.375,43.125])for(const z of [-6.25])
    light('core_ceiling_light',x,z,ceiling,.85,5.5);
  return {
    reserveBounds:[37.5,-15,45,-5],
    floor:5.2,
    purpose:'Public stair entrance and working two-stop lift',
    entrance:[37.5,5.2,-8.75],
    freestandingObjects:0,
  };
}
