// A private blackjack salon: one generous gaming group, a quiet waiting
// alcove, and a separate refreshment station beside the entrance.
export const assets={
  up_vipa_table:'casino:SM_Prop_Blackjack_Table_01',
  up_vipa_chair:'casino:SM_Prop_Chair_01',
  up_vipa_chips:'casino:SM_Item_Casino_Chip_Pile_01',
  up_vipa_deck:'casino:SM_Item_Card_Deck_01',
  up_vipa_hand:'casino:SM_Item_Playing_Card_Hand_01',
  up_vipa_sofa:'casino:SM_Prop_Sofa_01',
  up_vipa_coffee_table:'casino:SM_Prop_Coffee_Table_01',
  up_vipa_counter:'office:SM_Prop_Kitchen_Counter_01',
  up_vipa_coffee:'office:SM_Prop_CoffeeMachine_Small_01',
  up_vipa_cup:'office:SM_Prop_Cup_01',
  up_vipa_plant:'casino:SM_Prop_Pot_Plants_01',
  up_vipa_art:'casino:SM_Prop_Wall_Art_03',
  up_vipa_pendant:['casino:SM_Prop_Lights_02',{glow:'polygoncasino_emissive_01_a'}],
  up_vipa_light:'casino:SM_Prop_Lights_10',
};

export const finish={wall:'hotelwall_04',floor:'wallpaper_tex_02'};

export function build(world,{F,light,base,ceiling}) {
  const loose=mass=>({loose:true,mass});
  // Native blackjack table footprint is 2.466 x 1.406m; the straight
  // north edge is the dealer side and the curved south edge faces players.
  // A mesh collider preserves the real 1.0m felt below its 1.024m rail.
  const table=F('up_vipa_table',36.25,-31.2,0,base,
    {fixed:true,body:{type:'static',shape:'mesh'},name:'private blackjack table'});
  F('up_vipa_chair',36.25,-32.85,0,base,
    {...loose(11),name:'blackjack dealer chair'});
  for(const [i,x]of [35.3,36.25,37.2].entries())
    F('up_vipa_chair',x,-29.65,180,base,
      {...loose(11),name:'blackjack player chair '+(i+1)});
  const felt=base+1;
  // Contact-only backing under the original felt: the 1.40 x .36m
  // rectangle is wholly inside source X[-.70,.70], Z[.48,.84]. It keeps
  // thin, fully dynamic cards stable without altering visible geometry.
  world.entity({name:'Casino / Upper / Private gaming A / felt contact',
    position:[36.25,felt-.04,table.position[2]+.66],
    body:{type:'static',shape:'box',size:[1.4,.08,.36],friction:.7}});
  for(const [i,dx]of [-.48,0,.48].entries()){
    // Cards remain within the broad felt rather than on the curved rail.
    F('up_vipa_hand',36.25+dx,-31.25,8*(i-1),felt+.001,
      {...loose(.025),name:'player card hand '+(i+1)});
    F('up_vipa_chips',36.25+dx,-31.02,15*i,felt+.001,
      {...loose(.22),name:'player chip stack '+(i+1)});
  }
  F('up_vipa_deck',37.1,-31.55,0,felt+.001,
    {...loose(.12),name:'dealer card deck'});
  F('up_vipa_chips',35.4,-31.55,0,felt+.001,
    {...loose(.22),name:'dealer chip reserve'});
  light('up_vipa_pendant',36.25,-31.2,ceiling,1.45,5.5);

  // Source sofa fronts +Z. Rotating it +90 faces the waiting guest into
  // the room; the small coffee table remains outside the entrance route.
  F('up_vipa_sofa',33.25,-26.9,90,base,
    {...loose(48),name:'waiting alcove sofa'});
  const coffeeTable=F('up_vipa_coffee_table',34.4,-26.9,0,base,
    {...loose(9),name:'waiting alcove side table'});
  const coffeeTop=coffeeTable.position[1]+world.catalog.up_vipa_coffee_table.max[1];
  F('up_vipa_cup',34.4,-26.9,35,coffeeTop,
    {...loose(.3),name:'waiting guest cup'});

  // Refreshments occupy the opposite wall, leaving the central doorway
  // and its full swing clear. The source counter's back faces the wall.
  const counter=F('up_vipa_counter',39.25,-27.1,-90,base,
    {fixed:true,name:'private refreshment counter'});
  const worktop=counter.position[1]+world.catalog.up_vipa_counter.max[1];
  F('up_vipa_coffee',39.38,-27.18,-90,worktop,
    {...loose(5),scale:.6,name:'refreshment coffee machine'});
  F('up_vipa_cup',38.99,-26.86,-90,worktop,
    {...loose(.3),name:'refreshment cup'});

  // The north window stays completely open between corner planting.
  for(const [i,x]of [33.4,39.1].entries())
    F('up_vipa_plant',x,-34.1,0,base,
      {fixed:true,scale:.8,name:'north corner planter '+(i+1)});
  for(const [i,x,yaw]of [[1,32.72,0],[2,39.78,180]])
    F('up_vipa_art',x,-31.2,yaw,base+1.2,
      {body:false,scale:.65,name:'gaming wall geometric artwork '+i});
  for(const [x,z,power]of [[36.25,-26.6,1],[33.6,-29,.9],[38.9,-29,.9],[36.25,-34,.8]])
    light('up_vipa_light',x,z,ceiling,power,4.8);

  return {table:table.id,playerSeats:3,dealerSeats:1,feltHeight:felt,
    entryClear:[35.3,-28.3,37.2,-25],
    outerTableAisles:[2.40474579,2.40474594],
    refreshmentCounter:counter.id};
}
