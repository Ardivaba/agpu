// A smaller private card salon. The original table runs north/south so a
// full-width circulation aisle remains between the seats and east window.
export const assets={
  up_vipb_table:'casino:SM_Prop_Poker_Table_01',
  up_vipb_chair:'casino:SM_Prop_Cafe_Chair_01',
  up_vipb_chips:'casino:SM_Item_Casino_Chip_Pile_01',
  up_vipb_deck:'casino:SM_Item_Card_Deck_01',
  up_vipb_hand:'casino:SM_Item_Playing_Card_Hand_01',
  up_vipb_counter:'office:SM_Prop_Kitchen_Counter_01',
  up_vipb_coffee:'office:SM_Prop_CoffeeMachine_Small_01',
  up_vipb_cup:'office:SM_Prop_Cup_01',
  up_vipb_picture:'casino:SM_Prop_Picture_04',
  up_vipb_plant:'office:SM_Prop_Plant_04',
  up_vipb_pendant:['casino:SM_Prop_Lights_02',{glow:'polygoncasino_emissive_01_a'}],
  up_vipb_light:'casino:SM_Prop_Lights_10',
};

export const finish={wall:'hotelwall_04',floor:'wallpaper_tex_02'};

export function build(world,{F,light,base,ceiling}) {
  const x=41.85,z=-31.5,felt=base+.921753827;
  const table=F('up_vipb_table',x,z,90,base,
    {fixed:true,body:{type:'static',shape:'mesh'},name:'private card table'});
  // The same source-measured contact rectangle as the main poker salon,
  // rotated with this table. Its top is flush with the existing felt;
  // no rendered mesh is added, and every card remains a dynamic prop.
  world.entity({name:'Casino / Upper / Private gaming B / felt contact',
    position:[x-.05,felt-.04,z],
    body:{type:'static',shape:'box',size:[.58,.08,2.36],friction:.7}});
  // Native cafe seats are .552 x .686m. At these centres, their fronts
  // stand 30mm outside the padded table rail; the east aisle is1.644m.
  // Five player seats and one dealer face the table, with no end chairs
  // consuming the north turning space or southern approach.
  const chairs=[];
  for(const [side,yaw]of [[-1,90],[1,-90]])for(const [i,dz]of [-1.08,0,1.08].entries()) {
    const dealer=side===1&&i===1;
    chairs.push(F('up_vipb_chair',x+side*1.05,z+dz,yaw,base,
      {loose:true,mass:6,name:dealer?'private dealer chair':`private player chair ${side} ${i+1}`}).id);
  }
  // Source felt sits below the rounded rail. These positions avoid the
  // east-side dealer tray, using the same measured support as the salon.
  F('up_vipb_deck',x+.12,z-.48,102,felt+.001,
    {loose:true,mass:.12,name:'dealer deck on felt'});
  for(const [seat,dx]of [-.93,.93].entries()) {
    F('up_vipb_hand',x-.15,z-dx,90+(seat?9:-11),felt+.001,
      {loose:true,mass:.025,name:`player hand ${seat+1}`});
    for(const [stack,dz]of [-.19,.05].entries())
      F('up_vipb_chips',x+dz,z-(dx+(seat?-.28:.28)),90+seat*17+stack*13,felt+.001,
        {loose:true,mass:.22,name:`player chips ${seat+1} ${stack+1}`});
  }
  F('up_vipb_chips',x-.1,z+.18,90,felt+.001,
    {loose:true,mass:.22,name:'central pot'});
  light('up_vipb_pendant',x,z,ceiling,1.3,5.2);

  // Refreshments stay in the western arrival alcove. The counter ends
  // 1.58m before the table and does not enter the south door swing.
  const counter=F('up_vipb_counter',40.72,-27.75,90,base,
    {fixed:true,name:'private refreshments counter'});
  const top=counter.position[1]+world.catalog.up_vipb_counter.max[1];
  F('up_vipb_coffee',40.64,-27.92,90,top,
    {loose:true,mass:5,scale:.6,name:'private coffee machine'});
  F('up_vipb_cup',40.96,-27.45,90,top,
    {loose:true,mass:.3,name:'refreshment cup'});
  F('up_vipb_chair',40.75,-26.1,90,base,
    {loose:true,mass:6,name:'arrival waiting chair'});

  F('up_vipb_plant',40.65,-34.3,15,base,
    {loose:true,mass:8,scale:.75,name:'north corner planter'});
  F('up_vipb_picture',42.5,-34.78,0,base+1.3,
    {body:false,scale:.6,name:'north private salon artwork'});
  F('up_vipb_picture',40.22,-27.75,90,base+1.65,
    {body:false,scale:.6,name:'refreshment alcove artwork'});
  light('up_vipb_light',42.5,-27.3,ceiling,1,4.8);
  light('up_vipb_light',43.8,-31.5,ceiling,.85,4.8);
  light('up_vipb_light',42.5,-34.1,ceiling,.8,4.5);
  return {table:table.id,chairs,playerSeats:5,dealerSeats:1,waitingSeats:1,
    feltHeight:felt,eastAisle:1.6444688415,northTableClearance:1.71955475,
    entryClear:[41.2,-26.3,43.8,-25]};
}
