// Cash room from casino_Finals_033_0005: stone walls, pale warm tiles,
// counting desks, secure validator carts and bundled notes. All models Synty.
export const assets={
  count_desk:'casino:SM_Prop_Security_Desk_03',
  count_machine:'casino:SM_Prop_Counting_Machine_01',
  count_chair:'casino:SM_Prop_Manager_Chair_01',
  count_validator:'casino:SM_Prop_Validator_Cart_01',
  count_shelf:'casino:SM_Prop_Vault_Shelf_01',
  count_notes:'casino:SM_Prop_Money_Stack_04',
  count_bundles:'casino:SM_Prop_Money_Stack_08',
  count_reserve:'casino:SM_Prop_Money_Stack_09',
  count_case:'casino:SM_Prop_Money_Case_01',
  count_mat:'casino:SM_Prop_Floor_Mat_01',
  count_picture:'casino:SM_Prop_Picture_04',
  count_camera:'casino:SM_Prop_Camera_02',
  count_light:'casino:SM_Prop_Lights_10',
};

// Tile 10 is the shipped cream/gold octagonal floor, rather than the old
// black diamond Tile 02. Tile 07 has the reference's mottled gray stone.
export const finish={wall:'tile_tex_07',floor:'tile_tex_10'};

export function build(world,api){
  const {F,light}=api,base=5.2,ceiling=8.2057;
  const fixed={fixed:true},deskBody={fixed:true,body:{type:'static',shape:'mesh'}},loose=mass=>({loose:true,mass});
  // Source desk is 2.5200 x .9948 m with its drawer/working side at +Z.
  // Cash handlers face north. The central aisle remains over 2 m wide,
  // and the east doorway's full 2 m swing/arrival zone stays empty.
  for(const [i,x]of [8.1,11.3,14.5].entries()){
    const z=-32.2,desk=F('count_desk',x,z,0,base,{...deskBody,name:'counting workstation '+(i+1)});
    // The actual worktop is Y=.75; the .9281 m catalog maximum belongs
    // to a raised rear strip at local Z=0.. .3014. Use mesh collision too.
    const top=desk.position[1]+.75;
    F('count_chair',x+.15,z+1.35,180,base,{...loose(8),name:'cash handler chair '+(i+1)});
    F('count_machine',x-.55,z+.08,0,top,{...loose(7),name:'note counting machine '+(i+1)});
    F('count_bundles',x+.48,z+.15,90,top,{...loose(2),name:'sorted cash '+(i+1)});
    F('count_notes',x-.05,z+.26,5,top,{...loose(.3),name:'notes awaiting count '+(i+1)});
  }

  // Validator carts are wheeled source assemblies with their original doors
  // and panes. The cart's actual top is 1.3273 m, not its internal shelves.
  for(const [i,z]of [-30.7,-27.7].entries()){
    const x=5.85,cart=F('count_validator',x,z,90,base,{...loose(32),name:'validator cart '+(i+1)});
    const top=cart.position[1]+world.catalog.count_validator.max[1];
    F('count_bundles',x,z,0,top,{...loose(2),name:'sealed cart cash '+(i+1)});
    F('count_mat',x+1.35,z,90,base+.003,{fixed:true,body:false,name:'validator standing mat '+(i+1)});
  }

  // Storage faces the work area. Only the top shelf is loaded here: this keeps
  // ordinary static box collision from enclosing loose props inside a rack.
  // Measured source shelf surface Y=1.7571, below its 1.8714 m uprights.
  for(const [i,x]of [8.3,11.5].entries()){
    F('count_shelf',x,-25.72,180,base,{...fixed,body:{type:'static',shape:'mesh'},name:'secure cash shelving '+(i+1)});
    for(const dx of [-.62,.62])F('count_reserve',x+dx,-25.72,90,base+1.7571,
      {...loose(6),name:'reserve cash bundles '+(i+1)});
  }
  // Dispatch desk stays south of the doorway, leaving an uncluttered direct
  // route west from X17.5/Z-28.75 into the centre of the counting room.
  const dispatch=F('count_desk',14.8,-25.82,180,base,{...deskBody,name:'cash dispatch desk'});
  const dispatchTop=dispatch.position[1]+.75;
  // The case's bottom fits the lower worktop; only its handle projects over
  // the working edge. Keep its lid clear of the taller back strip.
  F('count_case',14.65,-26,180,dispatchTop,{...loose(4),scale:.75,name:'secured cash transport case'});
  F('count_notes',15.65,-25.82,90,dispatchTop,{...loose(.3),name:'dispatch receipt cash'});

  // The reference has a colourful framed print above the money stations.
  // Source front is +Z; mount just clear of the north wall's inner face.
  F('count_picture',11.3,-34.73,0,base+.9,{fixed:true,body:false,name:'counting room framed art'});
  F('count_camera',16.1,-30.6,0,ceiling-.1482,{fixed:true,body:false,name:'secure entry ceiling camera'});
  for(const x of [8.4,13.7])for(const z of [-32.3,-27.4])light('count_light',x,z,ceiling,1.35,5.7);
}
