// Casino reference 033: red tile, white wall panels, rows of grey vault racks
// loaded with bundled banknotes, then gold storage on the secure lobby side.
// Source FBX geometry measured in metres. No fabricated shelves or currency.
export const assets={
  casino_vault_shelf_narrow:'casino:SM_Prop_Vault_Shelf_01',
  casino_vault_shelf_deep:'casino:SM_Prop_Vault_Shelf_02',
  casino_vault_cash_large:'casino:SM_Prop_Money_Stack_09',
  casino_vault_cash_small:'casino:SM_Prop_Money_Stack_08',
  casino_vault_gold:'casino:SM_Prop_GoldPile_01',
  casino_vault_validator:['casino:SM_Prop_Validator_Cart_01',{glassNodes:'_Glass_'}],
  casino_vault_light:'casino:SM_Prop_Lights_10',
};

// These are the actual source finishes visible in reference 033. VaultWall_01
// is the safe-deposit drawer atlas, not the white wall paneling in this room.
export const finish={wall:'tile_tex_09',floor:'tile_tex_04'};

export function build(world,api) {
  const {F,light}=api,base=5.2;
  const shelfBody={fixed:true,body:{type:'static',shape:'mesh'}};
  // The narrow racks are 2.5247 x .8385 m; the double-sided racks are
  // 2.5247 x 1.4117 m. Shelf surfaces (not post tops) are these local heights.
  const levels=[.1935,.9753,1.7571];
  const shelves=[
    [22,-34.15,'narrow'],[25.5,-34.15,'narrow'],
    [29,-34.15,'narrow'],[32.5,-34.15,'narrow'],
    [26.5,-30,'deep'],[29.5,-30,'deep'],[32.5,-30,'deep'],
  ];
  for(const [index,[x,z,kind]] of shelves.entries()) {
    F('casino_vault_shelf_'+kind,x,z,0,base,{...shelfBody,name:'cash storage rack '+(index+1)});
    // Rotation puts the .749 m dimension across the .839 m narrow shelf.
    // Two source piles fit between the uprights without scaled banknotes.
    for(const dx of [-.59,.59])
      F('casino_vault_cash_large',x+dx,z,90,base+levels[2],{loose:true,mass:24,name:'upper bundled cash '+(index+1)});
    F('casino_vault_cash_large',x+(index%2?.59:-.59),z,90,base+levels[1],
      {loose:true,mass:24,name:'middle bundled cash '+(index+1)});
    if(index===0||index===3||index===5)
      F('casino_vault_cash_small',x,z,90,base+levels[0],{loose:true,mass:8,name:'reserve banknotes '+(index+1)});
  }

  // Gate centre X23.75 stays clear all the way into the rear cross-aisle.
  // Nothing occupies the staff doorway at X20/Z-26.25 or its full swing.
  // The source gold pile is .949 x 1.353 m: it needs the deep shelf.
  F('casino_vault_shelf_deep',30,-23.55,180,base,{...shelfBody,name:'bullion storage rack'});
  for(const y of [levels[1],levels[2]])for(const x of [29.42,30.58])
    F('casino_vault_gold',x,-23.55,0,base+y,{loose:true,mass:70,name:'secured bullion pile'});
  F('casino_vault_validator',33.7,-25.4,180,base,
    {loose:true,mass:32,name:'cash validator trolley'});

  // Small flush ceiling fittings keep clear of stocked rack tops; the pack's
  // larger pendant lights would hang into this room's 3 m working height.
  for(const [x,z] of [[23,-32],[28.5,-32],[33,-32],[23,-25],[29,-25],[33,-25]])
    light('casino_vault_light',x,z,8.2057,1.15,5.5);
}
