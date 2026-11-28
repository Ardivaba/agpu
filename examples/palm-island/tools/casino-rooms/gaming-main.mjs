// Reference 033: aquarium wall, green/gold seating and dark suit-scroll carpet.
// Preserve the cross-island route at Z=-18.75 and the foyer/core route at -8.75.
export const assets={
  main_sofa:'casino:SM_Prop_Sofa_01',
  main_fishtank:['casino:SM_Prop_Fishtank_01',{glassNodes:'_Glass_01$'}],
  // the tanks' fish: tools/aquarium.mjs makes the schools of it and of the sea's
  main_fish:'office:SM_Prop_Fish_01',
  // the hall's jukebox (tools/populate.mjs stands it; Code/SyntyJukebox.gs plays it)
  main_jukebox:'office:SM_Prop_Jukebox_01',
  main_slot:['casino:SM_Prop_Slot_Machine_03',{slots:{games_01:{drop:true}}}],
  main_slot_reels:'casino:SM_Prop_Slot_Machine_03_Cylinder_Insert_01',
  main_leaf:'casino:SM_Prop_Leaf_Sign_01',
  main_chips:'casino:SM_Item_Casino_Chip_Pile_01',
  main_light:'casino:SM_Prop_Lights_10',
};

// Wallpaper 02 is the reference's suit-scroll pattern, used as carpet in its
// gaming area. The emerald/gold panels coordinate with the source upholstery.
export const finish={wall:'hotelwall_04',floor:'wallpaper_tex_02'};

export function build(world,{F,light}) {
  const base=5.2,ceiling=8.2057,fixed={fixed:true},loose=mass=>({loose:true,mass});
  // The source tanks are 3.1033m tall. Uniform .95 scale retains their shape
  // and leaves 57mm to the ceiling; the smaller sofa is the exact reference
  // family (2.708 x .911m), leaving the main circulation strip unobstructed.
  for(const [index,x]of [24,30].entries()){
    F('main_fishtank',x,-21.8,0,base,{...fixed,scale:.95,name:'aquarium '+(index+1)});
    F('main_sofa',x,-20.65,0,base,{...loose(48),name:'aquarium lounge sofa '+(index+1)});
    // Sources sit inside the real overhead aquarium hood, above the glazing.
    world.entity({name:'Casino / Gaming main / aquarium hood light '+(index+1),position:[x,base+1.9,-21.45],components:[
      {type:'SyntyLamp',Tint:[.25,.72,.55,1],Intensity:.65,Range:3.5,NightOnly:false,Shadows:true},
    ]});
  }
  for(const [index,x]of [21.5,32.55].entries()){
    const table=F('suite_coffee',x,-20.65,0,base,{...loose(8),name:'lounge side table '+(index+1)});
    const a=world.catalog.suite_coffee,top=table.position[1]+a.max[1];
    F('cocktail',x+.12,-20.65,0,top,{...loose(.35),name:'lounge drink '+(index+1)});
  }
  F('casino_plant',27,-20.7,0,base,{...fixed,name:'aquarium wall planter'});
  F('main_leaf',27,-22.27,0,base+.72,{body:false,scale:.6,name:'green leaf neon',
    material:{texture:'models/palmcity/textures/casino_polygoncasino_texture_01_a.png',color:[1,1,1,1],unlit:true}});
  world.entity({name:'Casino / Gaming main / leaf sign light',position:[27,base+1.7,-22.05],components:[
    {type:'SyntyLamp',Tint:[.15,1,.17,1],Intensity:.4,Range:3.5,NightOnly:false,Shadows:true},
  ]});

  // Machines 01/02 are too tall for this storey. Machine 03 is an original
  // 2.138m floor-standing cabinet; its source reels retain their assembly
  // coordinates rather than being independently centred in the screen.
  function slot(x,z,index){
    const root=F('main_slot',x,z,180,base,{...fixed,name:'slot cabinet '+index});
    world.place('main_slot_reels',root.position[0],root.position[2],180,
      {y:root.position[1],physics:false,body:false,name:'Casino / Gaming main / slot reels '+index});
    F('casino_bar_stool',x,z-1.08,0,base,{...loose(7),name:'slot stool '+index});
  }
  // Two banks on the south wall leave a three-metre gap at their centre.
  for(const [i,x]of [28.5,29.7,30.9,33.9,35.1,36.3].entries())slot(x,-5.6,i+1);
  // A short east bank sits entirely south of the cross-aisle, clear of the
  // garden exit and the doorway to the separate rear billiards salon.
  for(const [i,x]of [38.4,40,41.6].entries())slot(x,-15.6,i+7);

  // One generous blackjack group, with the dealer on the straight north edge
  // and players on the curved south edge. This leaves a broad route around
  // the table, instead of packing tables into every available patch of carpet.
  F('casino_blackjack',32.5,-12.7,0,base,{...fixed,body:{type:'static',shape:'mesh'},name:'blackjack table'});
  F('casino_chair',32.5,-14.5,0,base,{...loose(9),name:'blackjack dealer chair'});
  for(const [i,x]of [31.55,32.5,33.45].entries()){
    F('casino_chair',x,-11.15,180,base,{...loose(9),name:'blackjack player chair '+(i+1)});
    // The felt is at source Y=1.0m; the padded rim is higher (1.0237m).
    F('main_chips',32.5+(i-1)*.4,-12.15,0,base+1.002,{...loose(.25),name:'blackjack chips '+(i+1)});
  }

  // Low pendants belong over furniture; flush source fittings illuminate
  // circulation without a low chandelier crossing a route or doorway.
  light('ceiling_light_2',32.5,-12.7,ceiling,1.7,6);
  for(const [x,z]of [[23.5,-18.75],[30,-18.75],[36.5,-18.75],[42,-18.75],[29.8,-7],[35,-7],[32.5,-9.2]])
    light('main_light',x,z,ceiling,1.2,6);
  return {clearRoutes:[[20,-19.75,45,-17.75],[27.5,-9.75,37.5,-7.75]],slotMachines:9};
}
