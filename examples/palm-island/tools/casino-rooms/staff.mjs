// Staff kitchenette and lunch room from casino_Finals_033_0005, lower left.
// The larger authored room keeps a proper serving aisle and clear door swing.
export const assets={
  staff_fridge:'casino:SM_Prop_Fridge_01',
  staff_counter:'office:SM_Prop_Kitchen_Counter_01',
  staff_sink:'office:SM_Prop_Kitchen_CounterSink_01',
  staff_cabinet:'office:SM_Prop_Kitchen_Cabinet_01',
  staff_table:'office:SM_Prop_Table_01',
  staff_chair:'casino:SM_Prop_Cafe_Chair_01',
  staff_microwave:'office:SM_Prop_Microwave_01',
  staff_coffee:'office:SM_Prop_CoffeeMachine_Small_01',
  staff_cup:'office:SM_Prop_Cup_01',
  staff_lunch:'casino:SM_Prop_Sushi_Plate_01',
  staff_bin:'casino:SM_Prop_Rubbish_Bin_01',
  staff_plant:'office:SM_Prop_Plant_04',
  staff_light:'casino:SM_Prop_Lights_10',
};

export const finish={wall:'tile_tex_09',floor:'tile_tex_05'};

export function build(world,api){
  const {F,light}=api,base=5.2,ceiling=8.2057;
  const fixed={fixed:true},loose=mass=>({loose:true,mass});
  // Source fronts face +Z. Three 1 m modules meet along the north wall;
  // the visible worktop is .949573 m, below the sink's splashback and tap.
  F('staff_counter',6.3,-14.34,0,base,{...fixed,name:'microwave counter'});
  F('staff_sink',7.3,-14.34,0,base,{...fixed,name:'staff kitchenette sink'});
  F('staff_counter',8.3,-14.34,0,base,{...fixed,name:'coffee preparation counter'});
  for(const x of [6.3,7.3,8.3])F('staff_cabinet',x,-14.48,0,base+1.7,
    {...fixed,name:'wall-mounted kitchen cupboard'});
  // The source fridge includes both properly assembled white doors.
  F('staff_fridge',9.7,-14.48,0,base,{...fixed,name:'staff refrigerator'});
  const worktop=base+.949573;
  F('staff_microwave',6.3,-14.24,0,worktop,{...loose(11),name:'countertop microwave'});
  F('staff_coffee',8.3,-14.24,0,worktop,{...loose(5),scale:.65,name:'coffee machine'});
  F('staff_cup',8.64,-14.04,35,worktop,{...loose(.3),name:'coffee cup'});

  // Four chairs sit outside the table footprint; the north side has a full
  // metre of clear space behind the chairs. East X15.5..17.5 stays empty.
  const table=F('staff_table',12.2,-12.4,0,base,{...loose(24),name:'staff lunch table'});
  const top=table.position[1]+world.catalog.staff_table.max[1];
  for(const x of [11.65,12.75]){
    F('staff_chair',x,-13.55,0,base,{...loose(5),name:'north lunch chair'});
    F('staff_chair',x,-11.25,180,base,{...loose(5),name:'south lunch chair'});
  }
  F('staff_lunch',11.7,-12.35,15,top,{...loose(.6),name:'lunch plate'});
  F('staff_cup',12.65,-12.1,-20,top,{...loose(.3),name:'lunch cup'});
  F('staff_cup',12.5,-12.7,160,top,{...loose(.3),name:'break-time cup'});
  F('staff_bin',5.65,-11.0,0,base,{...loose(3),name:'staff waste bin'});
  F('staff_plant',14.4,-14.3,0,base,{...fixed,name:'staff room plant'});
  for(const x of [7.4,12.3])light('staff_light',x,-12.5,ceiling,1.35,5.5);
}
