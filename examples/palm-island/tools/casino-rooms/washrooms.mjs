// The washrooms are outside the reference's visible crop. Keep the service
// palette coherent: white Casino panels and a restrained monochrome tile.
// Every furnishing and stall panel is an owned Casino source model.
export const assets={
  casino_wash_cubicle:['casino:SM_Prop_Cubical_01',{drop:'_Door_0[12]$'}],
  casino_wash_door:'casino:SM_Prop_Cubical_Door_01',
  casino_wash_toilet:'casino:SM_Prop_Toilet_01',
  casino_wash_sink:'casino:SM_Prop_Sink_01',
  casino_wash_mirror:'casino:SM_Prop_Bathroom_Mirror_01',
  casino_wash_soap:'casino:SM_Prop_Soap_Dispenser_01',
  casino_wash_dryer:'casino:SM_Prop_Hand_Dryer_01',
  casino_wash_paper:'casino:SM_Prop_Toilet_Paper_Holder_01',
  casino_wash_bin:'casino:SM_Prop_Rubbish_Bin_01',
  casino_wash_light:'casino:SM_Prop_Lights_10',
};

export const finish={wall:'tile_tex_09',floor:'tile_tex_03'};

export function build(world,api) {
  const {F,light}=api,base=5.2;
  const fixed={fixed:true};
  const cubicleBody={fixed:true,body:{type:'static',shape:'mesh'}};
  const cubicleDoors=[];
  // Source bank: 2.15 m wide, 1.538134 m deep, 2.2 m high. Its back is
  // 8.8 cm from the north wall. Adjacent banks retain 25 cm separation.
  const bankZ=-9.03,backZ=bankZ-1.53813416/2;
  for(const [bankIndex,bankX] of [6.4,8.8,11.2].entries()) {
    const bank=F('casino_wash_cubicle',bankX,bankZ,0,base,
      {...cubicleBody,name:'two-stall partition bank '+(bankIndex+1)});
    for(const [side,dx] of [-.5,.5].entries()) {
      const index=bankIndex*2+side+1;
      // The toilet's cistern faces the north wall; its bowl points +Z,
      // towards the stall opening. Lids and seats stay in source assembly.
      F('casino_wash_toilet',bankX+dx,-9.30,0,base,
        {...fixed,name:'toilet '+index});
      // Paper holder mounts on the left partition, facing +X. The door
      // swings outward into the aisle, clear of both holder and toilet.
      const sideFace=bankX+dx-.425;
      F('casino_wash_paper',sideFace+.0979896925,-9.10,90,base+.62,
        {...fixed,name:'toilet paper holder '+index});

      // Source standalone leaf has a RIGHT-edge hinge at X=0 and extends
      // into negative X. Preserve that source pivot in the metadata rather
      // than inferring the hinge from the centre-grounded placement helper.
      const hingeX=bankX+(side===0?-.0749993896:.925727234);
      const hingeZ=backZ+1.483201294;
      const sourceBottom=.253815594,sourceTop=2.16301453;
      const sourceWidth=.850000305,sourceDepthMid=.02170349135;
      // Author the closed leaf; the installer gives it a GPU hinge that
      // starts open and swings outward into the aisle.
      const leaf=F('casino_wash_door',hingeX-sourceWidth/2,hingeZ+sourceDepthMid,
        0,base+sourceBottom,{...fixed,name:'cubicle privacy door '+index});
      cubicleDoors.push({
        name:'Washroom cubicle '+index,key:'casino_wash_door',entity:leaf.id,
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

  // Three 2.036 m source washbasin cabinets against the south wall face the
  // stall aisle. Their 78.6 cm depth leaves over 2.3 m between the two rows.
  for(const [index,x] of [7.1,9.5,11.9].entries()) {
    F('casino_wash_sink',x,-5.52,180,base,
      {...fixed,name:'washbasin '+(index+1)});
    // Source mirrors are 1.458 m tall. Their bottom clears the tap/backsplash
    // at 1.237 m, with the top below the three-metre finished ceiling.
    F('casino_wash_mirror',x,-5.1748,180,base+1.27,
      {...fixed,name:'washbasin mirror '+(index+1)});
  }
  for(const [index,x] of [8.3,10.7].entries())
    F('casino_wash_soap',x,-5.2507,180,base+1.1,
      {...fixed,name:'wall soap dispenser '+(index+1)});
  F('casino_wash_dryer',14.2,-5.274,180,base+.95,
    {...fixed,name:'wall hand dryer'});
  F('casino_wash_bin',13.3,-5.64,0,base,
    {loose:true,mass:6,name:'washroom waste bin'});

  // The eastern 2 m entry zone (X15.5..17.5) and central aisle stay clear.
  for(const [x,z] of [[6.6,-7.15],[9.6,-7.15],[12.6,-7.15],[15.3,-7.15]])
    light('casino_wash_light',x,z,8.2057,1.05,4.8);
  return {cubicleDoors};
}
