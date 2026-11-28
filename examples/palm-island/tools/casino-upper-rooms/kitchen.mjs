// Upstairs banqueting kitchen: receiving/cold storage, wash-up, preparation,
// then plating and service. Conventional commercial cooking appliances are not
// in the owned packs: reserve the west equipment bay rather than invent a stove.
export const assets={
  up_kitchen_trolley:'casino:SM_Prop_Server_Trolley_01',
  up_kitchen_plate:'office:SM_Prop_Dishes_01',
  up_kitchen_bowl:'office:SM_Prop_Dishes_03',
  up_kitchen_small_bowl:'office:SM_Prop_Dishes_04',
  up_kitchen_toaster:'office:SM_Prop_Toaster_01',
  // what the shift's food is made of and with (Code/SyntyProp.gs; the populated scene places them)
  up_food_sauce:'SM_Prop_Sauce_Bottle_01',
  up_food_lid:'casino:SM_Prop_Sushi_Lid_01',
  // the Shops pack's kitchen and food, the Farm pack's crates (the populated scene places them)
  up_k_grill:'shops:SM_Prop_Kitchen_Grill_01',
  up_k_stove:'shops:SM_Prop_Kitchen_Stove_Oven_01',
  up_k_jug:'shops:SM_Prop_Cafe_Glass_Water_Bottle_01',
  up_k_clipboard:'office:SM_Prop_Clipboard_01',
  up_k_hood:'shops:SM_Prop_Kitchen_Extractor_01',
  up_k_pot:'shops:SM_Prop_Kitchen_Pot_01',
  up_k_pan:'shops:SM_Prop_Kitchen_Pan_01',
  up_k_knife:'shops:SM_Prop_Kitchen_Knife_01',
  up_k_cleaver:'shops:SM_Prop_Kitchen_Knife_Butcher_01',
  up_k_tongs:'shops:SM_Prop_Kitchen_Tongs_01',
  up_k_spatula:'shops:SM_Prop_Kitchen_Spatula_01',
  up_k_fork:'shops:SM_Prop_Cafe_Table_Fork_01',
  up_k_menu:'shops:SM_Prop_Cafe_Menu_Card_01',
  up_k_board:'shops:SM_Prop_Kitchen_Chopping_Board_01',
  up_k_oil:'shops:SM_Prop_Cafe_Oil_Bottle_01',
  up_k_salt:'shops:SM_Prop_Cafe_Grinder_Salt_01',
  up_k_pepper:'shops:SM_Prop_Cafe_Grinder_Pepper_01',
  up_k_bowl:'shops:SM_Prop_Food_Bowl_01',
  up_f_fillet:'shops:SM_Prop_Food_Fish_Fillet_01',
  up_f_fillet2:'shops:SM_Prop_Food_Fish_Fillet_02',
  up_f_patty_raw:'shops:SM_Prop_Food_Meat_Patty_Raw_01',
  up_f_patty:'shops:SM_Prop_Food_Meat_Patty_Cooked_01',
  up_f_tomato:'shops:SM_Prop_Food_Tomato_Whole_01',
  up_f_tomato_cut:'shops:SM_Prop_Food_Tomato_Sliced_01',
  up_f_onion:'shops:SM_Prop_Food_Onion_Whole_01',
  up_f_onion_cut:'shops:SM_Prop_Food_Onion_Sliced_01',
  up_f_lettuce:'shops:SM_Prop_Food_Lettuce_Whole_01',
  up_f_leaves:'shops:SM_Prop_Food_Lettuce_Leaves_01',
  up_f_carrot:'shops:SM_Prop_Food_Carrot_01',
  up_c_carrots:'farm:SM_Prop_Box_Carrot_01',
  up_c_onions:'farm:SM_Prop_Box_Onion_01',
  up_c_potatoes:'farm:SM_Prop_Box_Potato_01',
};

export const finish={wall:'tile_tex_09',floor:'tile_tex_05'};

export function build(world,{F,light,base,ceiling}){
  const fixed={fixed:true},loose=mass=>({loose:true,mass});
  // Office modules measure 1 x 1.032959 m. Their fronts face +Z; actual
  // counter support is .949573 m, distinct from the sink tap's full bounds.
  const worktop=base+.949572983;

  // Wash-up occupies the north wall, separate from food handling. Cupboards
  // start above the taps and finish .21 m below the authored ceiling.
  for(const [x,key,name] of [
    [6.2,'staff_counter','dirty crockery landing'],
    [7.2,'staff_sink','wash sink'],
    [8.2,'staff_sink','rinse sink'],
    [9.2,'staff_counter','clean crockery landing'],
    [10.2,'staff_counter','refrigerated preparation landing'],
  ]){
    F(key,x,-24.35,0,base,{...fixed,name});
    F('staff_cabinet',x,-24.52,0,base+1.75,
      {...fixed,name:'wash-up wall cupboard'});
  }
  F('staff_fridge',11.5,-24.48,0,base,{...fixed,name:'food refrigerator'});
  // Receiving refrigerator stays outside the north door's 1.3 m swing.
  F('staff_fridge',16.3,-24.48,0,base,{...fixed,name:'banqueting beverage refrigerator'});

  // West run is beverage/reheating preparation. Keep the southwest equipment
  // bay vacant for a future Synty commercial range/hood, not fake furniture.
  for(const [z,name] of [[-21.7,'beverage preparation'],[-20.7,'hot drinks landing'],[-19.7,'reheating station']]){
    F('staff_counter',5.7,z,90,base,{...fixed,name});
    F('staff_cabinet',5.53,z,90,base+1.75,{...fixed,name:'beverage wall cupboard'});
  }
  F('staff_coffee',5.78,-21.7,90,worktop,{...loose(11),name:'banqueting coffee machine'});
  F('staff_microwave',5.81,-19.7,90,worktop,{...loose(11),name:'reheating microwave'});
  for(const [x,z,yaw] of [[5.54,-20.88,85],[5.99,-20.88,92],[5.54,-20.52,105],[5.99,-20.52,79]])
    F('staff_cup',x,z,yaw,worktop,{...loose(.3),name:'clean beverage cup'});

  // Two original cabinet rows join back-to-back without overlapping their
  // geometry. The west working aisle is 1.58 m; the north aisle is 2.11 m.
  // The broad east service aisle remains empty through to the pantry door.
  for(const x of [8.3,9.3,10.3,11.3]){
    F('staff_counter',x,-21.2,180,base,{...fixed,name:'north preparation island'});
    F('staff_counter',x,-20.16704102,0,base,{...fixed,name:'south preparation island'});
  }
  F('up_kitchen_bowl',8.3,-21.25,10,worktop,{...loose(.6),name:'cold preparation bowl'});
  F('up_kitchen_small_bowl',8.84,-21.34,-12,worktop,{...loose(.35),name:'portion bowl'});
  F('up_kitchen_plate',9.45,-20.06,0,worktop,{...loose(.6),name:'plating position one'});
  F('up_kitchen_plate',10.15,-20.06,8,worktop,{...loose(.6),name:'plating position two'});
  F('staff_lunch',11.25,-20.1,0,worktop,{...loose(.65),name:'completed cold platter'});

  // A dedicated south pass keeps outgoing plates away from wash-up. Cabinets
  // face into the room, and their native depth fits fully inside the wall.
  for(const x of [7.7,8.7,9.7,10.7,11.7])
    F('staff_counter',x,-15.65,180,base,{...fixed,name:'banqueting service pass'});
  F('up_kitchen_toaster',7.7,-15.7,180,worktop,{...loose(3),name:'breakfast service toaster'});
  F('staff_lunch',9.2,-15.7,180,worktop,{...loose(.65),name:'service platter one'});
  F('staff_lunch',9.85,-15.7,180,worktop,{...loose(.65),name:'service platter two'});
  for(const [x,z] of [[9.15,-24.28],[9.7,-24.28],[10.8,-15.75]])
    for(let i=0;i<3;i++)F('up_kitchen_plate',x,z,0,worktop+i*.034,
      {...loose(.6),name:'clean plate stack '+(i+1)});
  F('up_kitchen_bowl',6.15,-24.25,20,worktop,{...loose(.6),name:'returned crockery bowl'});

  // Source trolley is .564 x 1.189 m, 1.035 m high. Its parking bay sits beside
  // the pass, with no load hovering above the trolley's raised handle bounds.
  F('up_kitchen_trolley',13.5,-16.6,90,base,{...loose(24),name:'parked service trolley'});
  F('staff_bin',5.62,-23.0,90,base,{...loose(5),name:'wash-up waste bin'});
  F('staff_bin',11.9,-17.2,180,base,{...loose(5),name:'preparation waste bin'});
  // Keep the safety fixture on the exit-side solid bay, outside door swings.
  F('up_service_extinguisher',17.30,-16.3,-90,base+.9,
    {...fixed,name:'wall-mounted kitchen exit fire extinguisher'});

  // Six shallow Casino ceiling fittings light tasks rather than filling the
  // service path with freestanding decorative lights.
  for(const [x,z] of [[7.5,-23.1],[11.2,-23.1],[15.5,-22.8],[7.4,-18.1],[11.1,-18.1],[15.4,-17.8]])
    light('staff_light',x,z,ceiling,1.3,4.8);
  return {preparation:'cold preparation and banqueting',
    clearServiceRoute:[14.7,-23.5,16.1,-16],
    reservedCookingBay:[5.2,-18.2,7.0,-15.2],
    missingAssets:['Synty commercial range/oven','Synty extractor hood','Synty dishwasher']};
}
