// Public gallery linking the upper gaming salons, private dining and stairs.
// The art hangs on measured solid wall bays; the floor remains a clear route.
export const assets={
  up_ng_picture_wide:'casino:SM_Prop_Picture_01',
  up_ng_picture:'casino:SM_Prop_Picture_04',
  up_ng_light:['casino:SM_Prop_Lights_10',{glow:'polygoncasino_emissive_01_a'}],
  up_ng_camera:'casino:SM_Prop_Camera_02',
  up_ng_exit:'office:SM_Prop_Sign_Exit_01',
};

export const finish={wall:'hotelwall_04',floor:'tile_tex_01'};

export function build(world,{F,light,base,ceiling}){
  const artworks=[];
  // Picture_04 is 2.691 x 1.939 x .188 m. At .60 scale its 113 mm
  // depth stays outside the walking strip. Its back is 5 mm off the wall.
  // The selected bays avoid the poker and both private-room frame mouldings.
  for(const [x,name]of [[22,'west arrival artwork'],[39.4,'private salons artwork']])
    artworks.push(F('up_ng_picture',x,-24.826020546,0,base+1.2,
      {scale:.6,body:false,name}).id);

  // The broad Casino frames are 3.872 x 2.400 x .115 m at source scale.
  // Their .55-size arrangement gives eye-level art with clear wall margins.
  // North and south works alternate rather than forming repetitive pairs.
  for(const [x,z,yaw,name]of [
    [30.7,-24.850837292,0,'north central gallery artwork'],
    [27.5,-22.649162708,180,'private dining gallery artwork'],
    [40.6,-22.649162708,180,'cocktail gallery artwork'],
  ])artworks.push(F('up_ng_picture_wide',x,z,yaw,base+1.15,
    {scale:.55,body:false,name}).id);

  // Low pendants would reduce headroom along this public route. These
  // original flush fixtures keep 2.916 m clear and wash the framed artworks.
  for(const x of [21.8,25.8,29.8,33.8,37.8,42.8])
    light('up_ng_light',x,-23.75,ceiling,.95,4.7);

  // The west opening leads directly through the service hall to the escape
  // stair. Its original Office EXIT sign faces arrivals travelling west.
  const exit=F('up_ng_exit',20.176,-23.75,90,base+2.55,
    {body:false,name:'west stair route exit sign'});
  const a=world.catalog.up_ng_camera,height=a.max[1]-a.min[1];
  const camera=F('up_ng_camera',43.7,-23.75,-90,ceiling-height,
    {body:false,name:'gallery ceiling security camera'});

  return {
    artworks,exitSign:exit.id,camera:camera.id,
    clearRoute:[20.15,-24.5,44.85,-23],minimumRouteWidth:1.5,
    minimumUsefulWidth:2.098,
    doorSwingClearance:1.3,
    minimumOverheadFixture:ceiling-height,
  };
}
