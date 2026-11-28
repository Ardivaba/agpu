// Owned POLYGON Casino v5; geometry, finishes and decorative details stay Synty.
export const casinoAssets={};
const names={
  floor:'SM_Bld_Base_Floor_01',ceiling:'SM_Bld_Base_Ceiling_01',
  wall:'SM_Bld_Base_Wall_01',window:'SM_Bld_Base_Wall_Window_01',
  window_double:'SM_Bld_Base_Wall_Window_Double_01',portal:'SM_Bld_Base_Wall_Door_Double_Large_01',
  facade:'SM_Bld_Casino_Wall_01',facade_window:'SM_Bld_Casino_Window_01',
  entrance:'SM_Bld_Entrance_01',pillar:'SM_Bld_Base_Pillar_01',
  stairs:'SM_Bld_Base_Stairs_01',stairs_decor:'SM_Bld_Stairs_01',
  rail:'SM_Bld_Flat_Railing_01',rail_end:'SM_Bld_Flat_Railing_01_End_01',
  stair_rail:'SM_Bld_Stairs_Railing_01',cornice:'SM_Bld_Casino_Wall_Trim_01',
  balcony:'SM_Bld_Balcony_01',awning:'SM_Bld_Awning_01',
  blackjack:'SM_Prop_Blackjack_Table_01',roulette:'SM_Prop_Roulette_Table_01',
  poker:'SM_Prop_Poker_Table_01',slot:'SM_Prop_Slot_Machine_01',
  slot2:'SM_Prop_Slot_Machine_02',slot_stand:'SM_Prop_Slot_Stand_01',
  bar:'SM_Prop_Bar_Round_01',bar_stool:'SM_Prop_Bar_Stool_01',
  chair:'SM_Prop_Chair_01',cafe_chair:'SM_Prop_Cafe_Chair_01',
  bar_table:'SM_Prop_Bar_Table_01',sign:'SM_Prop_Casino_Sign_01',
  sign2:'SM_Prop_Casino_Sign_02',sign3:'SM_Prop_Casino_Sign_03',
  reception:'SM_Prop_Reception_Sign_01',divider:'SM_Bld_Wall_Divider_01',
  bar_wall:'SM_Bld_Bar_Wall_01',stage:'SM_Bld_Stage_01',
  fountain:'SM_Prop_Wall_Fountain_01',
  front_desk:'SM_Prop_Front_Desk_01',plant:'SM_Prop_Pot_Plants_01',
  cubicle:'SM_Prop_Cubical_01',toilet:'SM_Prop_Toilet_01',sink:'SM_Prop_Sink_01',
  lift_front:'SM_Prop_Elevator_Enterance_01',
};
for(const [key,source]of Object.entries(names))casinoAssets['casino_'+key]='casino:'+source;
casinoAssets.casino_floor=['casino:SM_Bld_Base_Floor_01',{slots:{'*':{tex:'tile_tex_01'}}}];
casinoAssets.casino_carpet=['casino:SM_Bld_Base_Floor_01',{slots:{'*':{tex:'carpet_tex_03'}}}];
casinoAssets.casino_ceiling=['casino:SM_Bld_Base_Ceiling_01',{slots:{'*':{color:[.75,.72,.64,1]}}}];
casinoAssets.casino_roof=['casino:SM_Bld_Base_Floor_01',{slots:{'*':{tex:'tile_tex_07'}}}];
const finishes={concrete_01:{color:[.82,.80,.72,1]},carpet_01:{tex:'carpet_tex_03'}};
casinoAssets.casino_facade=['casino:SM_Bld_Casino_Wall_01',{slots:finishes}];
casinoAssets.casino_facade_window=['casino:SM_Bld_Casino_Window_01',{glassNodes:'_Glass$',slots:finishes}];
// Calm cream partitions balance the source blue/gold feature walls and carpet;
// keep the stone finish for structural columns rather than tiling every room.
for(const key of ['casino_wall','casino_portal'])casinoAssets[key]=[casinoAssets[key],{slots:{floor_07:{color:[.72,.65,.51,1],roughness:.85}}}];
casinoAssets.casino_pillar=[casinoAssets.casino_pillar,{slots:{floor_07:{tex:'tile_tex_07',tint:[.9,.82,.68]}}}];
casinoAssets.casino_entry_frame=['casino:SM_Bld_Entrance_01',{drop:'Doors',glassNodes:'Glass'}];
// Reference-layout pass: original modular architecture, no furniture assembly.
casinoAssets.casino_layout_wall=['casino:SM_Bld_Base_Wall_01',{slots:{floor_07:{tex:'tile_tex_09'}}}];
casinoAssets.casino_layout_doorway=['casino:SM_Bld_Base_Wall_Door_01',{slots:{floor_07:{tex:'tile_tex_09'}}}];
casinoAssets.casino_layout_double=['casino:SM_Bld_Base_Wall_Door_Double_Large_01',{slots:{floor_07:{tex:'tile_tex_09'}}}];
casinoAssets.casino_layout_grille='casino:SM_Bld_Bar_Wall_01';
casinoAssets.casino_upper_window=['casino:SM_Bld_Base_Wall_Window_01',{slots:{floor_07:{tex:'tile_tex_09'}}}];
casinoAssets.casino_lift_doors=['casino:SM_Bld_Elevator_01',{keep:'_Door_[LR]$',slots:{'*':{tex:'polygoncasino_texture_01_a'}}}];
casinoAssets.casino_layout_grille_entry=['casino:SM_Bld_Bar_Wall_Door_01',{drop:'_Door_01_Door_01$'}];
for(const [key,tex]of Object.entries({marble:'tile_tex_01',gaming:'carpet_tex_02',office:'wood_tex_01',count:'tile_tex_02',vault:'tile_tex_04',service:'tile_tex_05'}))
  casinoAssets['casino_layout_'+key]=['casino:SM_Bld_Base_Floor_Combined_01',{snapGrid:[2.5,0,2.5],slots:{'*':{tex}}}];
