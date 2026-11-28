// Quiet club lounge with a continuous central route between both galleries
// and the restaurant. Native Synty seating is grouped around real tables.
export const assets={
  up_mem_sofa:'casino:SM_Prop_Sofa_01',
  up_mem_armchair:'casino:SM_Prop_Chair_Suite_02',
  up_mem_table:'casino:SM_Prop_Coffee_Table_01',
  up_mem_shelf:'office:SM_Prop_Shelf_01',
  up_mem_book:'military:SM_Prop_Book_01',
  up_mem_book_two:'military:SM_Prop_Book_02',
  up_mem_counter:'office:SM_Prop_Kitchen_Counter_01',
  up_mem_coffee:'office:SM_Prop_CoffeeMachine_Small_01',
  up_mem_cup:'office:SM_Prop_Cup_01',
  up_mem_plant:'office:SM_Prop_Plant_04',
  up_mem_art:'casino:SM_Prop_Wall_Art_03',
  up_mem_picture:'casino:SM_Prop_Picture_02',
  up_mem_light:'casino:SM_Prop_Lights_10',
};

export const finish={wall:'hotelwall_04',floor:'wood_tex_01'};

export function build(world,{F,light,base,ceiling}){
  const loose=mass=>({loose:true,mass}),tables=[];
  // Sofa depth .911m is retained. Its front faces east into each quiet
  // conversation group; the coffee-table edge is .29m from the upholstery.
  for(const [i,z]of [-20.6,-16.9].entries()){
    F('up_mem_sofa',28.2,z,90,base,
      {...loose(48),name:'west conversation sofa '+(i+1)});
    const table=F('up_mem_table',29.35,z,0,base,
      {...loose(9),scale:.85,name:'west conversation table '+(i+1)});
    const top=table.position[1]+world.catalog.up_mem_table.max[1]*.85;
    F(i?'up_mem_book_two':'up_mem_book',29.18,z-.08,i?-12:18,top,
      {...loose(.4),name:'members reading book '+(i+1)});
    F('up_mem_cup',29.55,z+.24,22,top,
      {...loose(.3),name:'members coffee cup '+(i+1)});
    F('up_mem_art',27.72,z,0,base+1.35,
      {body:false,scale:.65,name:'west geometric artwork '+(i+1)});
    light('up_mem_light',29.2,z,ceiling,.9,4.5);
    tables.push(table.id);
  }

  // Reading nook remains entirely north of the east entrance's swing apron.
  // Slimmer suite armchairs keep the centre path over two metres wide.
  F('up_mem_armchair',33.1,-21.6,0,base,
    {...loose(16),name:'north reading armchair'});
  F('up_mem_armchair',34.2,-20.4,-90,base,
    {...loose(16),name:'east reading armchair'});
  const readingTable=F('up_mem_table',33.1,-20.4,0,base,
    {...loose(9),scale:.85,name:'reading nook coffee table'});
  const readingTop=readingTable.position[1]+world.catalog.up_mem_table.max[1]*.85;
  F('up_mem_book_two',33.1,-20.4,-12,readingTop,
    {...loose(.4),name:'reading nook open selection'});
  tables.push(readingTable.id);
  F('up_mem_picture',34.79,-21.25,-90,base+1.35,
    {body:false,scale:.53,name:'reading nook framed picture'});
  light('up_mem_light',33.15,-20.6,ceiling,1,4.6);

  // Original shelf has real open compartments. One mesh body supports loose
  // books on measured .90524m / 1.36434m shelves, instead of a filled box.
  const shelf=F('up_mem_shelf',29.65,-22,0,base,
    {body:{type:'static',shape:'mesh'},name:'members lending and display cabinet'});
  for(const [level,y]of [[0,.90524],[1,1.36434]])for(const [i,dx]of [-.27,.18].entries())
    F(i?'up_mem_book_two':'up_mem_book',29.65+dx,-21.96,0,base+y+.001,
      {...loose(.3),scale:.8,name:'cabinet reading book '+level+' '+i});
  F('up_mem_plant',29.65,-22,0,base+1.80564117,
    {...loose(2),scale:.45,name:'cabinet top small planter'});

  // Small self-service station lives in the south-east bay, away from the
  // restaurant doors and the east-gallery access.
  const counter=F('up_mem_counter',34.15,-16.3,-90,base,
    {fixed:true,name:'members tea and coffee station'});
  const worktop=counter.position[1]+world.catalog.up_mem_counter.max[1];
  F('up_mem_coffee',34.23,-16.46,-90,worktop,
    {...loose(5),scale:.6,name:'members coffee machine'});
  F('up_mem_cup',33.92,-16.13,0,worktop,
    {...loose(.3),name:'members service cup'});
  F('up_mem_art',34.79,-16.3,180,base+1.65,
    {body:false,scale:.5,name:'refreshment station geometric artwork'});
  for(const [x,z,power]of [[31.25,-21,.8],[31.25,-18.75,1],[31.25,-16.25,.8],[33.8,-16.4,.8]])
    light('up_mem_light',x,z,ceiling,power,4.5);

  return {seats:8,tables,cabinet:shelf.id,refreshmentCounter:counter.id,
    clearNorthSouthRoute:[30.3,-22.5,32.35,-15],
    clearEastRoute:[30.3,-19.6,35,-17.9],
    shelfSupportHeights:[base+.90524,base+1.36434]};
}
