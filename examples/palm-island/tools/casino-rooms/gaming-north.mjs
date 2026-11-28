// Reference 033's green billiard tables, upholstered waiting seats and dark
// gold card-scroll carpet. This salon keeps the table surrounds usable.
export const assets={
  north_pool_table:'casino:SM_Prop_Pool_Table_01',
  north_pool_cue:'casino:SM_Prop_PoolCue_01',
  north_pool_ball_1:'casino:SM_Prop_PoolBall_01',
  north_pool_ball_3:'casino:SM_Prop_PoolBall_03',
  north_pool_ball_8:'casino:SM_Prop_PoolBall_08',
  north_pool_ball_12:'casino:SM_Prop_PoolBall_12',
  north_pool_ball_white:'casino:SM_Prop_PoolBall_16',
  north_sofa:'casino:SM_Prop_Sofa_01',
  north_picture:'casino:SM_Prop_Picture_04',
  north_spot:'casino:SM_Prop_Lights_10',
};

// The source calls the suit-scroll texture Wallpaper_02, but it is the
// pattern shown on the gaming floor in the reference, too.
export const finish={wall:'hotelwall_04',floor:'wallpaper_tex_02'};

export function build(world,{F,light}) {
  const base=5.2,ceiling=8.2057;
  const tables=[];
  // Source table is 3.330 x1.882m; the long axis is X. There is 3.12m
  // between the two outer rails and 2.25m beyond the north table.
  for(const [i,z]of [-31.7,-26.7].entries()) {
    const table=F('north_pool_table',40,z,0,base,
      {fixed:true,body:{type:'static',shape:'mesh'},name:'billiard table '+(i+1)});
    tables.push(table.id);
    // Measured upward-facing felt triangles are at .769776688m. The
    // decorative rail top (.88844m) is not the playing surface.
    const bed=base+.769776688;
    for(const [key,x,dz]of [
      ['white',-.85,-.21],['1',.65,.20],['3',.28,-.31],['8',-.35,.28],['12',1.02,-.30],
    ])F('north_pool_ball_'+key,40+x,z+dz,0,bed+.001,{loose:true,mass:.17,
      name:'billiard ball '+(i+1)+' '+key,
      body:{type:'dynamic',shape:'sphere',radius:.0443,center:[0,0,0],mass:.17,
        friction:.22,restitution:.75,linear_damping:.07,angular_damping:.12,category:8193}});
    // A cue lies along the near wood rail; it can be picked up and moved.
    F('north_pool_cue',40,z+.84,0,base+.86515,
      {loose:true,mass:.6,roll:90,name:'resting pool cue '+(i+1)});
    // Pendants hang over tables, outside standing circulation. Their lower
    // edge is 2.06m above the floor; flush lights serve the waiting areas.
    light('ceiling_light_2',40,z,ceiling,1.5,5.5);
  }

  // The source Sofa_01 is the reference's slim green-and-gold sofa. Facing
  // into the room from each side leaves over 2m beyond the table end rails.
  F('north_sofa',35.75,-29.2,90,base,{loose:true,mass:45,name:'west waiting sofa'});
  F('north_sofa',44.25,-29.2,-90,base,{loose:true,mass:45,name:'east waiting sofa'});
  F('suite_coffee',36.55,-29.2,0,base,{loose:true,mass:8,name:'waiting drinks table'});
  const top=base+world.catalog.suite_coffee.max[1]-world.catalog.suite_coffee.min[1];
  F('cocktail',36.45,-29.15,0,top+.003,{loose:true,mass:.35,name:'waiting drink'});
  F('book_closed',36.7,-29.3,20,top+.003,{loose:true,mass:.4,name:'waiting booklet'});
  F('north_picture',35.24,-29.2,90,base+1.2,
    {fixed:true,body:false,scale:.65,name:'salon wall artwork'});

  // Entrance corners receive planting; the double doorway and its inward
  // leaf sweeps remain clear across X38.75..41.25, Z-22.5..-24.8.
  for(const x of [36.3,43.7])F('casino_plant',x,-23.65,0,base,{fixed:true,name:'entrance planter'});
  for(const x of [36.5,43.5])light('north_spot',x,-29.2,ceiling,1.05,6);
  return {tables,entryClear:[38.75,-24.8,41.25,-22.5],feltHeight:base+.769776688};
}
