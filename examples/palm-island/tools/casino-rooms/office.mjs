// Casino reference 047: executive desk, green upholstery, framed art and gold
// wall ornament. Reference 033 supplies the timber-floor cashier-office context.
// Keep the east/west route centred on Z=-18.75 open for both door swings.
export const assets = {
  office_manager_chair: 'casino:SM_Prop_Manager_Chair_01',
  office_picture_wide: 'casino:SM_Prop_Picture_01',
  office_picture_tall: 'casino:SM_Prop_Picture_02',
  office_wall_ornament: 'casino:SM_Prop_Wall_Decor_01',
  office_cash: 'casino:SM_Prop_Money_Stack_01',
  office_coins: 'casino:SM_Prop_Coin_Stack_01',
  office_case: 'casino:SM_Prop_Money_Case_01',
  office_phone: 'casino:SM_Prop_Phone_Cordless_01',
  office_spot: 'casino:SM_Prop_Lights_10',
};

// HotelWall_04 is the owned emerald/gold panel finish. Keep this on the
// room-facing side only; the staff corridor keeps its independent finish.
export const finish = { wall: 'hotelwall_04', floor: 'wood_tex_01' };

export function build(world, { F, light }) {
  const base=5.2, ceiling=8.2057;
  const fixed={fixed:true}, movable={loose:true};
  // Source Desk_01 is a real 4.4315 x 2.9027 m U-shaped assembly. Its
  // cabinet fronts are already assembled in the FBX. Mesh collision preserves
  // the open chair well and the access at the east end of the desk.
  const desk=F('suite_desk',11,-22.7,0,base,
    {...fixed,body:{type:'static',shape:'mesh'},name:'executive U desk'});
  F('office_manager_chair',11.4,-22.75,0,base,
    {...movable,mass:15,name:'manager chair'});
  for(const x of [10,11.4])F('suite_armchair',x,-20.35,180,base,
    {...movable,mass:16,name:'visitor chair'});

  // The front desktop occupies local Z=0.582..1.362. These objects are
  // supported by that actual surface, not the empty middle of the U.
  const a=world.catalog.suite_desk, desktop=base+a.max[1]-a.min[1]+.004;
  for(const [x,z,yaw] of [[10.25,-21.72,6],[10.57,-21.79,-8],[10.9,-21.69,90]])
    F('office_cash',x,z,yaw,desktop,{...movable,mass:.2,name:'counted cash bundle'});
  for(const [x,z] of [[11.3,-21.69],[11.53,-21.69]])
    F('office_coins',x,z,0,desktop,{...movable,mass:.25,name:'coin stack'});
  F('office_phone',9.8,-21.71,10,desktop,{...movable,mass:.6,name:'desk telephone'});
  F('office_case',12.2,-23.85,0,desktop,{...movable,mass:3,scale:.75,name:'closed cash case'});

  // The original artwork faces +Z, into the room from its north wall.
  // Back faces stay in front of the inner plaster plane at Z=-24.8875.
  F('office_picture_wide',8.1,-24.78,0,base+1.12,
    {fixed:true,body:false,scale:.68,name:'executive wall picture'});
  F('office_picture_tall',14.35,-24.78,0,base+.95,
    {fixed:true,body:false,scale:.72,name:'tall framed artwork'});
  F('office_wall_ornament',11.35,-24.71,0,base+1.52,
    {fixed:true,body:false,scale:.6,name:'gold wall ornament'});
  F('casino_plant',6.3,-23.65,0,base,{...fixed,name:'northwest palm planter'});
  F('casino_plant',16.2,-23.65,0,base,{...fixed,name:'northeast palm planter'});

  // A compact waiting group on the south wall leaves the cross-room exit
  // route and its two-metre swing zones free. All furnishings retain scale 1.
  F('suite_couch',12.1,-16.1,180,base,{...movable,mass:55,name:'waiting sofa'});
  F('suite_coffee_2',12.1,-17.15,0,base,{...movable,mass:12,name:'waiting coffee table'});
  const table=world.catalog.suite_coffee_2;
  F('book_closed',11.75,-17.15,12,base+table.max[1]-table.min[1]+.004,
    {...movable,mass:.4,name:'waiting book'});
  for(const x of [7.4,8.55])F('cabinet_small',x,-15.55,180,base,
    {...fixed,name:'cashier records cabinet'});
  F('house_plant',15.8,-16.0,0,base,{...fixed,name:'waiting corner plant'});

  // The long pendant is over the desk, where its 2.06m lower edge cannot
  // obstruct circulation; flush ceiling fittings cover the door/waiting side.
  light('ceiling_light_2',11,-21.75,ceiling,1.5,6);
  light('office_spot',8.3,-18.2,ceiling,1.1,6);
  light('office_spot',14,-17,ceiling,1.1,6);
  return {desk:desk.id,desktop,clearRoute:[5,-19.75,17.5,-17.75]};
}
