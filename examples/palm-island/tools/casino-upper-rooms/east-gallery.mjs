// The main upstairs arrival gallery connects dining, members and cocktail
// rooms. Original Synty wall fittings keep the narrow route completely open.
export const assets={
  up_eg_picture:'casino:SM_Prop_Picture_04',
  up_eg_picture_wide:'casino:SM_Prop_Picture_01',
  up_eg_light:['casino:SM_Prop_Lights_10',{glow:'polygoncasino_emissive_01_a'}],
  up_eg_camera:'casino:SM_Prop_Camera_02',
  up_eg_exit:'office:SM_Prop_Sign_Exit_01',
  up_eg_stairs:'office:SM_Prop_Sign_Stairs_01',
};

export const finish={wall:'hotelwall_04',floor:'tile_tex_01'};

export function build(world,{F,light,base,ceiling}){
  const artworks=[];
  // Picture_04 is 2.691 x 1.939 x .188 m. At .60 scale its back
  // sits 5 mm outside the wall face, projecting only 113 mm into the hall.
  // Each chosen bay is outside the members/restaurant/cocktail door frames.
  for(const [x,z,yaw,name]of [
    [35.173979454,-21.2,90,'north arrival framed artwork'],
    [37.326020546,-11.5,-90,'east gallery framed artwork'],
    [35.173979454,-6.2,90,'stair arrival framed artwork'],
  ])artworks.push(F('up_eg_picture',x,z,yaw,base+1.2,
    {scale:.6,body:false,name}).id);

  // A wider source frame changes the rhythm on the long solid middle bay.
  // Its 63 mm depth and 2.130 m width leave the circulation strip untouched.
  artworks.push(F('up_eg_picture_wide',35.149162708,-14.2,90,base+1.15,
    {scale:.55,body:false,name:'west gallery broad framed artwork'}).id);

  for(const z of [-21.25,-16.5,-12,-7.3])
    light('up_eg_light',36.25,z,ceiling,.95,4.7);

  // Original Office signage marks the real public stair, rather than an
  // ornamental door. The plaque is on the solid bay beside its north jamb.
  const stairSign=F('up_eg_stairs',37.364455575,-7.85,-90,base+1.5,
    {body:false,name:'public stair identification plaque'});
  const exitSign=F('up_eg_exit',37.324,-6.25,-90,base+2.55,
    {body:false,name:'public stair exit sign'});
  const cameraHeight=world.catalog.up_eg_camera.max[1]-world.catalog.up_eg_camera.min[1];
  const camera=F('up_eg_camera',36.25,-21.55,0,ceiling-cameraHeight,
    {body:false,name:'east gallery ceiling camera'});

  return {
    artworks,stairSign:stairSign.id,exitSign:exitSign.id,camera:camera.id,
    clearRoute:[35.5,-22.35,37,-5.15],minimumRouteWidth:1.5,
    minimumUsefulWidth:2.157,doorSwingClearance:1.3,
    minimumOverheadFixture:ceiling-cameraHeight,
  };
}
