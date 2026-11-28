// Quiet restroom vestibule: a waiting seat and restrained art frame a direct
// route between the service gallery and the shared private cubicle washrooms.
export const assets={
  up_wclobby_bench:'casino:SM_Prop_Bench_Pew_01',
  up_wclobby_sign_f:'casino:SM_Prop_Sign_Toilet_F_01',
  up_wclobby_sign_m:'casino:SM_Prop_Sign_Toilet_M_01',
  up_wclobby_plant:'office:SM_Prop_Plant_04',
  up_wclobby_art:'casino:SM_Prop_Wall_Art_03',
  up_wclobby_light:'casino:SM_Prop_Lights_10',
};

export const finish={wall:'hotelwall_04',floor:'tile_tex_03'};

export function build(world,{F,light,base,ceiling}){
  // The original Casino pew is 2.764 x .713 m, not a scaled outdoor bench.
  // Its back clears the north wall by 31 mm; its front is outside the direct
  // doorway-to-doorway route, with space for seated legs in front of it.
  const bench=F('up_wclobby_bench',15,-14.5,0,base,
    {loose:true,mass:48,name:'north wall waiting bench'});

  // Both source signs share the restroom entrance: individual enclosed
  // stalls provide privacy inside. Lettering faces east into the vestibule.
  // Their backs clear the measured doorway moulding by 6 mm, and their
  // tops remain below the finished ceiling.
  const signs=[];
  for(const [key,z]of [['up_wclobby_sign_f',-12.78],['up_wclobby_sign_m',-12.22]])
    signs.push(F(key,12.66,z,90,base+2.51,
      {body:false,name:'shared washroom entrance pictogram'}).id);

  // Native low planters leave both doorway swing rectangles untouched.
  // The two corners provide a quiet symmetrical finish without corridor
  // obstacles or loose decorative props resting on invented supports.
  for(const x of [13.2,16.8])
    F('up_wclobby_plant',x,-10.65,0,base,
      {loose:true,mass:12,name:'south corner planted pot'});
  F('up_wclobby_art',15,-10.185,90,base+1.18,
    {body:false,scale:.5,name:'south wall geometric artwork'});

  for(const [x,z]of [[13.7,-13.8],[16.3,-13.8],[13.7,-11.2],[16.3,-11.2]])
    light('up_wclobby_light',x,z,ceiling,.85,4.2);

  return {
    waitingBench:bench.id,restroomSigns:signs,seats:3,
    clearRoute:[12.65,-13.25,17.35,-11.75],
    minimumRouteWidth:1.5,doorSwingClearance:1.3,
  };
}
