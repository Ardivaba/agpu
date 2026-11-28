// Spacious single-occupant washroom. The original Palm City wall-hung basin
// preserves knee space; the Casino vanity cabinet would obstruct it.
export const assets={
  up_access_grab_rail:'casino:SM_Prop_Hand_Rail_01',
  up_access_toilet:'casino:SM_Prop_Toilet_01',
  up_access_sink:'SM_Prop_Sink_01',
  up_access_mirror:'casino:SM_Prop_Bathroom_Mirror_01',
  up_access_soap:'casino:SM_Prop_Soap_Dispenser_01',
  up_access_dryer:'casino:SM_Prop_Hand_Dryer_01',
  up_access_paper:'casino:SM_Prop_Toilet_Paper_Holder_01',
  up_access_bin:'casino:SM_Prop_Rubbish_Bin_01',
  up_access_sign:'office:SM_Prop_Sign_Toilets_Disabled_01',
  up_access_light:'casino:SM_Prop_Lights_10',
};

export const finish={wall:'tile_tex_09',floor:'tile_tex_03'};

export function build(world,{F,light,base,ceiling}) {
  const fixed={fixed:true};
  // Toilet backs onto the north wall. Its eastern side remains empty for
  // transfer. Original Casino hand rails have two wall plates at local Z=0.
  F('up_access_toilet',13.15,-9.44,0,base,
    {...fixed,name:'single occupant toilet'});
  F('up_access_paper',12.73,-8.46,90,base+.55,
    {...fixed,name:'west wall toilet paper holder'});
  const railDepth=world.catalog.up_access_grab_rail.max[2],wallGap=.001;
  F('up_access_grab_rail',12.6125+railDepth/2+wallGap,-9.10,90,base+.73,
    {...fixed,name:'west wall toilet assist rail'});
  // The source toilet has a tall cistern/open lid; the rear grip clears it
  // completely, while the lower side grip remains beside the seated position.
  F('up_access_grab_rail',13.20,-9.8875+railDepth/2+wallGap,0,base+1.02,
    {...fixed,name:'rear wall assist rail above cistern'});

  // Basin source is .704 x .564m with exposed trap, no pedestal/cabinet.
  // Original .690m vertical extent includes the trap and tap; the same
  // measured mounting height is used by the mansion's wall-hung basins.
  F('up_access_sink',14.8,-5.414,180,base+.32,
    {...fixed,name:'wall hung basin with knee space'});
  F('up_access_mirror',14.8,-5.157,180,base+1.04,
    {...fixed,scale:.65,name:'low mounted basin mirror'});
  F('up_access_soap',15.48,-5.254,180,base+.80,
    {...fixed,name:'reachable basin soap dispenser'});
  F('up_access_dryer',17.218,-5.93,-90,base+.75,
    {...fixed,name:'east wall hand dryer'});
  F('up_access_bin',13.03,-5.68,0,base,
    {loose:true,mass:3,scale:.55,name:'movable small waste bin'});

  // The plaque is mounted on the corridor side, beyond the door's frame.
  // Measured Office source .2401 x .2608 x .0264m, normal toward +X.
  F('up_access_sign',17.632,-8.70,90,base+1.35,
    {body:false,name:'corridor accessibility plaque'});

  for(const [x,z]of [[13.65,-8.9],[15.8,-8.9],[13.65,-6.2],[15.8,-6.2]])
    light('up_access_light',x,z,ceiling,.8,4.4);

  return {
    toilets:1,washbasins:1,
    turningCircle:{center:[15.1,-7.5],diameter:1.6},
    lateralTransfer:[13.5,-9.5,14.55,-7.8],
    doorApproach:[15.95,-8.45,17.3875,-6.55],
    grabRails:2,grabRailSource:'casino:SM_Prop_Hand_Rail_01',missingAssets:[],
  };
}
