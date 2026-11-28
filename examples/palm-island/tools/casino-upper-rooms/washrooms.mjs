// Four private stalls and a separate wash/dry zone. The tall source screen
// shields the stall row from the east lobby without constricting circulation.
export const assets={
  up_wc_cubicle:['casino:SM_Prop_Cubical_01',{drop:'_Door_0[12]$'}],
  up_wc_door:'casino:SM_Prop_Cubical_Door_01',
  up_wc_toilet:'casino:SM_Prop_Toilet_01',
  up_wc_sink:'casino:SM_Prop_Sink_01',
  up_wc_mirror:'casino:SM_Prop_Bathroom_Mirror_01',
  up_wc_soap:'casino:SM_Prop_Soap_Dispenser_01',
  up_wc_dryer:'casino:SM_Prop_Hand_Dryer_01',
  up_wc_paper:'casino:SM_Prop_Toilet_Paper_Holder_01',
  up_wc_bin:'casino:SM_Prop_Rubbish_Bin_01',
  up_wc_screen:'casino:SM_Bld_Wall_Divider_01',
  up_wc_light:'casino:SM_Prop_Lights_10',
};

export const finish={wall:'tile_tex_09',floor:'tile_tex_03'};

export function build(world,{F,light,base,ceiling}) {
  const fixed={fixed:true},cubicleDoors=[];
  const bankZ=-14.03,backZ=bankZ-1.53813416/2;
  for(const [bankIndex,bankX]of [6.4,8.8].entries()) {
    const bank=F('up_wc_cubicle',bankX,bankZ,0,base,
      {body:{type:'static',shape:'mesh'},name:'two-stall partition bank '+(bankIndex+1)});
    for(const [side,dx]of [-.5,.5].entries()) {
      const index=bankIndex*2+side+1;
      F('up_wc_toilet',bankX+dx,-14.30,0,base,
        {...fixed,name:'private toilet '+index});
      F('up_wc_paper',bankX+dx-.425+.0979896925,-14.10,90,base+.62,
        {...fixed,name:'stall paper holder '+index});

      // The source door extends left from its right-edge pivot. Keep that
      // exact frame/pivot relationship for the shared GPU hinge installer.
      const hingeX=bankX+(side===0?-.0749993896:.925727234);
      const hingeZ=backZ+1.483201294;
      const sourceBottom=.253815594,sourceTop=2.16301453;
      const sourceWidth=.850000305,sourceDepthMid=.02170349135;
      const leaf=F('up_wc_door',hingeX-sourceWidth/2,hingeZ+sourceDepthMid,
        0,base+sourceBottom,{...fixed,name:'cubicle privacy door '+index});
      cubicleDoors.push({
        name:'Upper guest washroom cubicle '+index,key:'up_wc_door',entity:leaf.id,
        frame:bank.id,closedYaw:0,openYaw:90,
        closedOrigin:[hingeX,base,hingeZ],
        localHinge:[0,(sourceBottom+sourceTop)/2,0],
        hinge:[hingeX,base+(sourceBottom+sourceTop)/2,hingeZ],
        width:sourceWidth,height:sourceTop-sourceBottom,
        sourceBottom,sourceTop,extendsNegativeX:true,
        opening:{left:hingeX-sourceWidth,right:hingeX,bottom:base+sourceBottom,
          top:base+sourceTop,plane:hingeZ},
      });
    }
  }

  // Screen face is X10.396..10.504; the east entrance still has a 1.88m
  // clear vestibule. Its south end is above Z-12.47, opening into the room.
  F('up_wc_screen',10.45,-13.1,90,base,
    {...fixed,name:'entry privacy screen'});

  // Cabinet fronts face north. Exact wall offsets keep the source back faces
  // just inside the south wall's finished surface rather than embedded in it.
  for(const [index,x]of [6.4,8.75,11.1].entries()) {
    F('up_wc_sink',x,-5.52,180,base,
      {...fixed,name:'washbasin '+(index+1)});
    F('up_wc_mirror',x,-5.1748,180,base+1.27,
      {...fixed,name:'washbasin mirror '+(index+1)});
  }
  for(const [index,x]of [7.575,9.925].entries())
    F('up_wc_soap',x,-5.2507,180,base+1.1,
      {...fixed,name:'wall soap dispenser '+(index+1)});
  F('up_wc_dryer',12.225,-8.6,-90,base+.95,
    {...fixed,name:'east wall hand dryer'});
  F('up_wc_bin',11.94,-7.35,0,base,
    {loose:true,mass:6,name:'movable washroom waste bin'});

  for(const [x,z]of [[6.5,-12],[9.2,-12],[11.4,-11.1],
    [6.5,-7.2],[8.8,-7.2],[11.1,-6.6]])
    light('up_wc_light',x,z,ceiling,.95,4.7);

  return {cubicleDoors,toilets:4,washbasins:3,
    entryVestibule:[10.504,-13.7,12.3875,-11.2],
    centralCirculation:[5.1125,-11.8,12.3875,-9.4]};
}
