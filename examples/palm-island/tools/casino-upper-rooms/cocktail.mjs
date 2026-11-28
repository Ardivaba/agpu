// A compact working cocktail bar and two conversation groups. Original
// modular Sushi Bar counters retain their serving tops and raised centre rail.
export const assets={
  up_cocktail_counter:'casino:SM_Prop_Sushi_Bar_01',
  up_cocktail_stool:'casino:SM_Prop_Bar_Stool_01',
  up_cocktail_bottle:'casino:SM_Prop_Bar_Bottle_01',
  up_cocktail_bottle_tall:'casino:SM_Prop_Bar_Bottle_02',
  up_cocktail_glass:'casino:SM_Prop_Bar_Glass_01',
  up_cocktail_drink:'SM_Prop_Drink_Cocktail_01',
  up_cocktail_sofa:'casino:SM_Prop_Sofa_01',
  up_cocktail_table:'casino:SM_Prop_Coffee_Table_01',
  up_cocktail_art:'casino:SM_Prop_Wall_Art_03',
  up_cocktail_plant:'office:SM_Prop_Plant_04',
  up_cocktail_pendant:['casino:SM_Prop_Lights_02',{glow:'polygoncasino_emissive_01_a'}],
  up_cocktail_light:'casino:SM_Prop_Lights_10',
};

export const finish={wall:'hotelwall_04',floor:'wood_tex_01'};

export function build(world,{F,light,base,ceiling}){
  const loose=mass=>({loose:true,mass}),counters=[],sofas=[];
  // Each source module measures 1.136 x 1.252m, with its long axis local Z.
  // +90 degrees puts the guest overhang south and the working side north.
  // The real serving surfaces are Y=1.106m; the centre rail rises to1.207m.
  // A box stops at the serving surface, so bottles do not float on that rail.
  const a=world.catalog.up_cocktail_counter,span=a.max[2]-a.min[2],top=base+1.106;
  for(const [i,x]of [40.1,40.1+span,40.1+2*span].entries()){
    const counter=F('up_cocktail_counter',x,-20.3,90,base,{
      body:{type:'static',shape:'box',size:[a.max[0]-a.min[0],1.106,span],
        center:[(a.min[0]+a.max[0])/2,.553,(a.min[2]+a.max[2])/2]},
      name:'cocktail serving counter '+(i+1),
    });
    counters.push(counter.id);
    F('up_cocktail_stool',x,-19.4,180,base,
      {...loose(8),name:'bar guest stool '+(i+1)});
    // These positions are on the source's two flat serving strips, never
    // on the higher middle rail. Stock and glassware remain movable.
    F('up_cocktail_bottle',x-.25,-20.72,10*i,top,
      {...loose(.8),name:'bar spirit bottle '+(i+1)});
    F('up_cocktail_bottle_tall',x+.12,-20.72,15+10*i,top,
      {...loose(.9),name:'bar tall spirit bottle '+(i+1)});
    F('up_cocktail_glass',x+.32,-20.04,0,top,
      {...loose(.3),name:'bar prepared glass '+(i+1)});
    if(i!==1)F('up_cocktail_drink',x-.16,-20.02,20*i,top,
      {...loose(.4),name:'served cocktail '+(i+1)});
  }
  // The north service aisle is1.519m deep and entered from the unobstructed
  // west end. The staff can reach all three counters without using a stool gap.
  light('up_cocktail_pendant',41.35,-20.3,ceiling,1.4,4.8);
  light('up_cocktail_light',41.35,-21.6,ceiling,.8,4);

  // Two south-wall sofas face north into the lounge, with separate low
  // cocktail tables. Their front edge stops clear of the direct entry route.
  for(const [i,x]of [39.2,42.7].entries()){
    const sofa=F('up_cocktail_sofa',x,-15.7,180,base,
      {...loose(48),name:'conversation sofa '+(i+1)});
    sofas.push(sofa.id);
    const table=F('up_cocktail_table',x,-16.85,0,base,
      {...loose(9),name:'conversation coffee table '+(i+1)});
    const tableTop=table.position[1]+world.catalog.up_cocktail_table.max[1];
    F('up_cocktail_drink',x-.16,-16.85,25+30*i,tableTop,
      {...loose(.4),name:'lounge cocktail '+(i+1)});
    F('up_cocktail_glass',x+.19,-16.72,35,tableTop,
      {...loose(.3),name:'lounge water glass '+(i+1)});
    light('up_cocktail_light',x,-16.85,ceiling,.95,4.5);
  }
  // Artwork stays on the solid south/west bays. No decoration covers the
  // east window or the double-door swing at the west arrival.
  for(const x of [39.2,42.7])F('up_cocktail_art',x,-15.28,90,base+1.35,
    {body:false,scale:.6,name:'lounge geometric artwork'});
  F('up_cocktail_art',37.73,-21.1,0,base+1.2,
    {body:false,scale:.6,name:'bar arrival wall artwork'});
  F('up_cocktail_plant',44.45,-15.7,30,base,
    {...loose(15),scale:.7,name:'southeast lounge planter'});
  light('up_cocktail_light',38.8,-18.75,ceiling,.8,4.5);
  return {counters,sofas,barSeats:3,loungeSeats:6,
    servingHeight:top,staffAisle:[38.2,-22.3875,44,-20.868181],
    clearCrossRoute:[37.5,-19.1,44.88,-17.4],meshBodies:0};
}
