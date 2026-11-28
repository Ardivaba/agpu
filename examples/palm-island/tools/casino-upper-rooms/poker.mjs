// An intimate three-table poker salon in the same emerald/gold family as
// the downstairs gaming rooms. Source furniture retains its real scale.
export const assets={
  up_poker_table:'casino:SM_Prop_Poker_Table_01',
  up_poker_chair:'casino:SM_Prop_Chair_01',
  up_poker_chips:'casino:SM_Item_Casino_Chip_Pile_01',
  up_poker_deck:'casino:SM_Item_Card_Deck_01',
  up_poker_hand:'casino:SM_Item_Playing_Card_Hand_01',
  up_poker_host:'casino:SM_Prop_Front_Desk_01',
  up_poker_picture:'casino:SM_Prop_Picture_04',
  up_poker_plant:'casino:SM_Prop_Pot_Plants_01',
  up_poker_pendant:['casino:SM_Prop_Lights_02',{glow:'polygoncasino_emissive_01_a'}],
  up_poker_spot:'casino:SM_Prop_Lights_10',
};

export const finish={wall:'hotelwall_04',floor:'wallpaper_tex_02'};

export function build(world,{F,light,base,ceiling}) {
  const tables=[];
  // A table measures 3.336 x 1.354m. Chair centres sit 1.16m from its
  // centre: their .838m depth leaves a 64mm gap to the padded table rail.
  // The two table rows have a 1.542m clear aisle between chair backs.
  // The middle approach remains X24.968..27.532, directly off the doors.
  const layout=[[23.3,-32.4],[29.2,-32.4],[23.3,-27.7]];
  const felt=base+.921753827;
  for(const [index,[x,z]]of layout.entries()) {
    const table=F('up_poker_table',x,z,0,base,{fixed:true,
      body:{type:'static',shape:'mesh'},name:'poker table '+(index+1)});
    tables.push(table.id);
    // A contact-only volume sits inside the original Synty tabletop. Its
    // top is exactly the measured felt plane; the full rectangle lies
    // inside the felt triangles, clear of the dealer recess and rail.
    // Primitive contact gives thin dynamic cards a four-corner manifold
    // without adding visible geometry or changing their physical bodies.
    world.entity({name:'Casino / Upper / Poker salon / felt contact '+(index+1),
      position:[x,felt-.04,z-.05],
      body:{type:'static',shape:'box',size:[2.36,.08,.58],friction:.7}});
    // Source dealer recess and chip tray are on the +Z side. There are
    // five player positions and one dealer, all facing the playing area.
    for(const [side,yaw]of [[-1,0],[1,180]]) {
      for(const [seat,dx]of [-1.08,0,1.08].entries()) {
        const dealer=side===1&&seat===1;
        F('up_poker_chair',x+dx,z+side*1.16,yaw,base,
          {loose:true,mass:11,name:'table '+(index+1)+' '+(dealer?'dealer':'player '+side+' '+(seat+1))+' chair'});
      }
    }
    // Actual broad upward-facing felt triangles are at .921753764m,
    // lower than the .969311m rail. Decks/hands were measured from the
    // source FBX: .143 x .180 x .036m and .380 x .221 x .0187m.
    // No object rests across the source dealer-tray recess at Z>.284m.
    F('up_poker_deck',x+.48,z+.12,12,felt+.001,
      {loose:true,mass:.12,name:'table '+(index+1)+' dealer deck'});
    for(const [seat,dx]of [-.93,.93].entries()) {
      F('up_poker_hand',x+dx,z-.15,seat?9:-11,felt+.001,
        {loose:true,mass:.025,name:'table '+(index+1)+' player hand '+(seat+1)});
      for(const [stack,dz]of [-.19,.05].entries()) {
        F('up_poker_chips',x+dx+(seat?-.28:.28),z+dz,17*(index+seat+stack),felt+.001,
          {loose:true,mass:.22,name:'table '+(index+1)+' chip stack '+seat+' '+stack});
      }
    }
    F('up_poker_chips',x-.18,z-.1,0,felt+.001,
      {loose:true,mass:.22,name:'table '+(index+1)+' central pot'});
    // Low pendant bottoms are 2.063m above the floor and remain entirely
    // over tables; the walking routes use flush fittings instead.
    light('up_poker_pendant',x,z,ceiling,1.35,5.2);
  }

  // Host faces the south entrance. Its long side is parallel to the
  // south wall, with 1.24m guest standing space in front and a separate
  // staff position behind. The double-door leaf sweeps stay empty.
  F('up_poker_host',29.45,-26.9,0,base,{fixed:true,name:'poker host counter'});
  F('up_poker_chair',29.45,-28.15,0,base,
    {loose:true,mass:11,name:'host chair'});
  // Waiting chairs face into the salon. The gap between their fronts
  // and the host chair is 1.59m, so the alcove is usable at full scale.
  for(const [i,z]of [-28.6,-29.7].entries())
    F('up_poker_chair',31.85,z,-90,base,
      {loose:true,mass:11,name:'waiting chair '+(i+1)});

  // Full-height planting frames the north outlook without covering the
  // central window or pushing leaves through the architectural walls.
  for(const [i,x]of [21,31.5].entries())
    F('up_poker_plant',x,-34.05,0,base,{fixed:true,name:'north corner planter '+(i+1)});
  for(const [i,[x,z,yaw]]of [[20.23,-27.7,90],[32.27,-32.4,-90]].entries())
    F('up_poker_picture',x,z,yaw,base+1.2,
      {body:false,scale:.65,name:'framed salon artwork '+(i+1)});
  for(const [x,z,power]of [[26.25,-26.5,1],[26.25,-30,1],[29.5,-28.8,.95],[21,-30,.85]])
    light('up_poker_spot',x,z,ceiling,power,5);

  return {tables,feltHeight:felt,tableCount:3,playerSeats:15,dealerSeats:3,
    entryClear:[25,-26.3,27.5,-25],chairRowAisle:1.541596221};
}
