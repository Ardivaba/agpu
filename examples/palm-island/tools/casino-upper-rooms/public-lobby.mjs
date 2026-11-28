// Public stair arrival: restrained fittings leave the flight, front landing
// and narrow west lift approach completely open. No furniture spans the void.
export const assets={
  up_public_picture:'casino:SM_Prop_Picture_04',
  up_public_picture_wide:'casino:SM_Prop_Picture_01',
  up_public_light:['casino:SM_Prop_Lights_10',{glow:'polygoncasino_emissive_01_a'}],
  up_public_camera:'casino:SM_Prop_Camera_02',
  up_public_exit:'office:SM_Prop_Sign_Exit_01',
  up_public_plant:'office:SM_Prop_Plant_04',
};

export const finish={wall:'hotelwall_04',floor:'tile_tex_01'};

export function build(world,{F,light,base,ceiling}){
  const artworks=[];
  // Original frames have a shallow back along local Z. Each backing sits
  // 5mm off the structural wall face; the frame itself faces into the lobby.
  artworks.push(F('up_public_picture_wide',42.5,-14.845080436,0,base+1.1,
    {scale:.65,body:false,name:'north alcove broad framed artwork'}).id);
  artworks.push(F('up_public_picture',40.4,-5.169272833,180,base+1.2,
    {scale:.55,body:false,name:'stair arrival south framed artwork'}).id);
  artworks.push(F('up_public_picture',44.821313925,-9.5,-90,base+1.25,
    {scale:.65,body:false,name:'east stairwell framed artwork'}).id);

  // This small original Office planter is in the northern alcove, beyond
  // the void's rear rail and away from the lift approach. Its full measured
  // footprint is X43.873..44.627, Z-14.439..-13.861, all on the upper slab.
  const planter=F('up_public_plant',44.25,-14.15,0,base,
    {loose:true,mass:12,name:'north alcove small planter'});

  // All fixtures are flush; even those over the flights remain at the real
  // upper ceiling, never at the half landing or across a headroom envelope.
  for(const [x,z,power]of [
    [40.4,-6.25,.9],[43.1,-6.25,.9],
    [40.2,-9.7,1.1],[43.1,-9.7,1.1],
    [42.5,-13.65,.85],[38.25,-10.35,.7],
  ])light('up_public_light',x,z,ceiling,power,4.5);

  const exitSign=F('up_public_exit',37.676,-6.25,90,base+2.55,
    {body:false,name:'gallery exit sign'});
  const a=world.catalog.up_public_camera,height=a.max[1]-a.min[1];
  const camera=F('up_public_camera',42.8,-6.2,0,ceiling-height,
    {body:false,name:'public arrival ceiling camera'});
  return {
    artworks,planter:planter.id,exitSign:exitSign.id,camera:camera.id,
    clearFrontLanding:[37.65,-7.4,44.85,-5.15],
    clearLiftApproach:[37.65,-12.35,38.85,-7.4],
    stairOpening:[39,-12.5,44.5,-7.5],
    minimumOverheadFixture:ceiling-height,
    floorFurnitureOutsideStairOpening:true,
  };
}
