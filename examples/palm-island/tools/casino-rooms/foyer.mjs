// Reference 033: pale octagonal stone, a staffed reception counter, geometric
// wall art and two planted corners. Keep the four doorways connected by clear
// central routes; the source's 3.14 m curved desk is too deep for this foyer.
export const assets = {
  foyer_bell: 'casino:SM_Prop_Reception_Bell_01',
  foyer_sign: 'casino:SM_Prop_Reception_Sign_01',
  foyer_art: 'casino:SM_Prop_Wall_Art_01',
  foyer_chair: 'casino:SM_Prop_Manager_Chair_01',
  foyer_light: 'casino:SM_Prop_Lights_10',
};

export const finish = { wall: 'hotelwall_01', floor: 'tile_tex_10' };

export function build(world, { F, light }) {
  const base=5.2, fixed={fixed:true}, movable={loose:true};
  // The matching straight counter is 2.5 x 1.114 m, with a 1.280 m public
  // counter and a separate .980 m worktop behind. Facing west gives guests a
  // clear approach and leaves a 1.1 m staff aisle against the east wall.
  const desk=F('casino_front_desk',25.72,-12.9,-90,base,
    {...fixed,body:{type:'static',shape:'mesh'},name:'reception counter'});
  F('foyer_chair',26.85,-12.9,-90,base,
    {...movable,mass:15,name:'receptionist chair'});
  const counter=base+1.27964775+.004, worktop=base+.979859619+.004;
  F('foyer_bell',25.43,-12.15,0,counter,
    {...movable,mass:.45,name:'service bell'});
  F('foyer_sign',25.43,-13.25,-90,counter,
    {...fixed,body:false,name:'reception counter sign'});
  // The shallow monitor and keyboard fit on the lower, staff-side surface.
  F('study_monitor',25.91,-12.9,90,worktop,
    {...movable,mass:4,scale:.6,name:'reception computer'});
  F('study_keyboard',26.12,-12.9,90,worktop,
    {...movable,mass:.7,scale:.6,name:'reception keyboard'});

  // The original geometric artwork is modelled vertically in the YZ plane.
  // Turning it through 90 degrees gives the reference's wide blue feature:
  // 3.66 m along the wall, 1.76 m high, with its back clear of the plaster.
  F('foyer_art',20.38,-7.65,0,base+.65,
    {...fixed,body:false,pitch:90,scale:.75,name:'geometric feature artwork'});
  F('suite_armchair',21.35,-6.1,90,base,
    {...movable,mass:16,name:'visitor waiting chair'});
  F('casino_plant',21,-13.9,0,base,
    {...fixed,name:'reception corner palm'});
  F('house_plant',26.6,-6,0,base,
    {...fixed,name:'entrance corner planter'});

  // Flush fittings maintain the full three-metre lobby height and avoid
  // putting a pendant into the north entrance's sightline or door swing.
  for(const [x,z] of [[22,-12.9],[25.7,-12.9],[22,-7.5],[25.5,-7.5]])
    light('foyer_light',x,z,8.2057,1.15,5.5);
  return {desk:desk.id,counter,worktop,clearNorthSouth:[22.75,-15,24.75,-5]};
}
