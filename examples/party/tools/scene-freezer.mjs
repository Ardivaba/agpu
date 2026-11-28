// scene-freezer.mjs — storey 1, the cold store. Its play square is left open (the ice is the game's own): a dark
// drop with a blue glow in it. The -x wing is the store (freezers, pallets), the -z wing has become a ski slope.
import { HALF, BACK, MID, WING_MID, SIDE, WING } from './scene-building.mjs';

export const assets = {
  market_freezer_a: 'shops:SM_Prop_Market_Freezer_01', market_freezer_b: 'shops:SM_Prop_Market_Freezer_02', market_freezer_c: 'shops:SM_Prop_Market_Freezer_03',
  market_freezer_a_goods: 'shops:SM_Prop_Market_Freezer_01_Insert_01', market_freezer_b_goods: 'shops:SM_Prop_Market_Freezer_02_Insert_01', market_freezer_c_goods: 'shops:SM_Prop_Market_Freezer_03_Insert_01',
  wall_fridge_b: 'shops:SM_Prop_Market_Wall_Fridge_02_Preset_01',
  pallet: 'shops:SM_Prop_Warehouse_Pallet_01', pallet_stack: 'shops:SM_Prop_Warehouse_Pallet_Stacked_01', pallet_stack_b: 'shops:SM_Prop_Warehouse_Pallet_Stacked_02', pallet_jack: 'shops:SM_Prop_Warehouse_Pallet_Jack_01',
  boxes_a: 'shops:SM_Prop_Warehouse_Boxes_Stacked_01', boxes_b: 'shops:SM_Prop_Warehouse_Boxes_Stacked_02', boxes_c: 'shops:SM_Prop_Warehouse_Boxes_Stacked_03', boxes_d: 'shops:SM_Prop_Warehouse_Boxes_Stacked_04',
  cage_trolley: 'shops:SM_Prop_Warehouse_Cage_Trolley_01', platform_trolley: 'shops:SM_Prop_Warehouse_Platform_Trolley_01', step_ladder: 'shops:SM_Prop_Warehouse_Step_Ladder_01',
  ice_cream_machine: 'shops:SM_Prop_Kitchen_Ice_Cream_Machine_01', shutter: 'shops:SM_Bld_Wall_Shutter_01',
  freezer: 'apoc:SM_Prop_Freezer_01', strip_light: 'apoc:SM_Prop_Light_Flurecent_01', vents: 'apoc:SM_Prop_Vents_Straight_01',
  snow_mound_a: 'alpine:SM_Env_Snow_Mound_01', snow_mound_b: 'alpine:SM_Env_Snow_Mound_02', snow_mound_d: 'alpine:SM_Env_Snow_Mound_04',
  icicle_c: 'alpine:SM_Env_Stalactite_05', icicle_d: 'alpine:SM_Env_Stalactite_07', ice_auger: 'alpine:SM_Prop_Ice_Auger_01',
  ice_a: 'adventure:SM_Env_Ice_01', ice_b: 'adventure:SM_Env_Ice_02', snow_pile_a: 'adventure:SM_Env_SnowPile_01', snow_pile_b: 'adventure:SM_Env_SnowPile_02', snow_pile_c: 'adventure:SM_Env_SnowPile_03',
  sled: 'snow:SM_Prop_Sled_01', sled_b: 'snow:SM_Prop_Sled_02', ski_l: 'snow:SM_Prop_Ski_L_01', ski_r: 'snow:SM_Prop_Ski_R_01', ski_l_b: 'snow:SM_Prop_Ski_L_04', ski_r_b: 'snow:SM_Prop_Ski_R_04', ski_pole: 'snow:SM_Prop_SkiPole_01',
  snowboard_a: 'snow:SM_Prop_Snowboard_01', snowboard_b: 'snow:SM_Prop_Snowboard_03', snowboard_c: 'snow:SM_Prop_Snowboard_05', snowboard_d: 'snow:SM_Prop_Snowboard_07',
  snowman: 'snow:SM_Prop_Snowman', snow_maker: 'snow:SM_Prop_SnowMaker_01', lift_chair: 'snow:SM_Prop_Lift_Chair_01', lift_cable: 'snow:SM_Prop_Lift_Cable_01', lift_pillar: 'snow:SM_Prop_Lift_Pillar_01',
  snow_flag: 'snow:SM_Prop_Flag_01', snow_flag_b: 'snow:SM_Prop_Flag_03', snow_fence: 'snow:SM_Prop_Fence_01', snow_ramp: 'snow:SM_Prop_Ramp_01', snowmobile: 'snow:SM_Veh_Snowmobile_01',
  ice_luge: 'night:SM_Prop_Ice_Luge_01',
};

const COLD = [0.72, 0.9, 1];

export default function ({ place, box, sheet, lamp, material, texture, level, rng }) {
  const y = level(1);
  material('freezer_floor', { texture: texture('shops', 'polygonshops_building_concrete_01'), color: [0.78, 0.9, 1, 1], roughness: 0.45 });
  material('cold_wall', { texture: texture('shops', 'polygonshops_building_concrete_blocks_01'), color: [0.9, 0.97, 1, 1], roughness: 0.5 });
  material('ice', { color: [0.66, 0.84, 0.96, 1], roughness: 0.12, metallic: 0.05 });
  material('tube', { color: [0.9, 0.97, 1, 1], emissive: [4.2, 5.6, 7], roughness: 1 });
  material('ice_glow', { color: [0.2, 0.6, 1, 1], emissive: [0.5, 2.2, 6.5], roughness: 1 });
  material('rail', { color: [0.3, 0.33, 0.38, 1], roughness: 0.5, metallic: 0.7 });

  sheet('freezer floor', 'up', [WING_MID, y, MID], [WING, SIDE], 'freezer_floor', 4);
  sheet('freezer floor', 'up', [0, y, WING_MID], [HALF * 2, WING], 'freezer_floor', 4);
  sheet('cold wall', '+x', [BACK + 0.02, y + 3, MID], [SIDE, 6], 'cold_wall', 3);
  sheet('cold wall', '+z', [MID, y + 3, BACK + 0.02], [SIDE, 6], 'cold_wall', 3);

  // the glow under the ice: a lit strip under the terrace's lip, lamps in the drop that shine up
  box('ice glow', [-HALF - 0.02, y - 0.32, 0], [0.08, 0.3, HALF * 2], 'ice_glow', { shadows: false });
  box('ice glow', [0, y - 0.32, -HALF - 0.02], [HALF * 2, 0.3, 0.08], 'ice_glow', { shadows: false });
  for (const [x, z] of [[-6, -6], [6, -6], [-6, 6], [6, 6]]) lamp(x, y - 6, z, [0.16, 0.5, 1], 3, 20.5, { dir: [0, 1, 0], cone: 0.4, shadows: false, radius: 0.4 });

  // ducts along both walls with icicles under them, rails across the wings with the strip lights
  const DUCT = y + 6.1;
  for (let n = 0; n < 14; n++) { place('vents', BACK + 0.5, HALF - n * 2.5, 90, { y: DUCT }); if (n < 13) place('vents', BACK + 1 + n * 2.5, BACK + 0.5, 0, { y: DUCT }); }
  for (let n = 0; n < 22; n++) {
    const t = BACK + 1.5 + n * 1.55 + rng() * 0.5, long = rng() < 0.5, o = { y: DUCT + 0.05, scale: 0.35 + rng() * 0.4, material: 'ice', shadows: false };
    place(long ? 'icicle_d' : 'icicle_c', BACK + 0.55, t, rng() * 360, o); place(long ? 'icicle_c' : 'icicle_d', t, BACK + 0.55, rng() * 360, o);
  }
  const RAIL = y + 5.4;
  const tube = (x, z, along) => {
    place('strip_light', x - (along ? 1.15 : 0), z + (along ? 0 : 1.15), along ? 90 : 0, { y: RAIL + 0.1, shadows: false });
    box('tube', [x, RAIL - 0.3, z], along ? [1.9, 0.07, 0.1] : [0.1, 0.07, 1.9], 'tube', { shadows: false });
  };
  [-18.5, -12.5, -6.5, -0.5, 5.5, 11.2].forEach((z, n) => {
    box('rail', [WING_MID, RAIL, z], [WING, 0.1, 0.1], 'rail', { shadows: false }); tube(-19.6, z, true); tube(-15.4, z, true);
    lamp(WING_MID, RAIL - 0.5, z, COLD, 2.3, 11.5, { shadows: n % 2 === 0, flicker: n === 3 ? 0.7 : 0, radius: 0.3 });
  });
  [-8, -2, 4, 10.4].forEach((x, n) => {
    box('rail', [x, RAIL, WING_MID], [0.1, 0.1, WING], 'rail', { shadows: false }); tube(x, -19.6, false); tube(x, -15.4, false);
    lamp(x, RAIL - 0.5, WING_MID, COLD, 2.3, 11.5, { shadows: n % 2 === 1, radius: 0.3 });
  });
  // two floods high on the walls rake the ice so players and tiles throw long shadows
  lamp(BACK + 1.2, y + 10.5, BACK + 1.2, [0.62, 0.82, 1], 2.6, 42, { dir: [0.62, -0.48, 0.62], cone: 0.74, radius: 0.35 });
  lamp(BACK + 1.2, y + 9.5, 6, [0.8, 0.92, 1], 1.5, 36, { dir: [0.85, -0.45, -0.25], cone: 0.7, radius: 0.35 });
  lamp(6, y + 9.5, BACK + 1.2, [0.55, 0.75, 1], 1.5, 36, { dir: [-0.25, -0.45, 0.85], cone: 0.7, radius: 0.35 });

  // the store, along the -x wing: wall fridges, chest freezers in a row, pallets of frozen goods
  for (const z of [-9.2, -4, 1.2]) place('wall_fridge_b', BACK + 0.6, z, 90, { y });
  place('freezer', BACK + 0.9, 8.6, 0, { y }); place('shutter', BACK + 0.08, -15.5, 90, { y });
  [-9, -5.7, -2.4].forEach((z, n) => { const key = n % 2 ? 'market_freezer_b' : 'market_freezer_a'; place(key, -16.2, z, 90, { y }); place(key + '_goods', -16.2, z, 90, { y }); });
  place('market_freezer_c', -17.4, 2.2, 270, { y }); place('market_freezer_c_goods', -17.4, 2.2, 270, { y });
  place('pallet_stack', -15.2, 5.6, 20, { y }); place('pallet', -18.1, 5.4, 0, { y }); place('boxes_c', -18.1, 5.4, 10, { y: y + 0.26 }); place('pallet', -15.6, 9.2, 80, { y }); place('boxes_b', -15.6, 9.2, 80, { y: y + 0.26 });
  place('pallet_jack', -17.2, 8, 200, { y }); place('cage_trolley', -14.3, 11.6, 15, { y }); place('boxes_a', -19.6, 11.6, 0, { y }); place('boxes_d', -18.2, 12, 40, { y }); place('pallet_stack_b', -20.6, 5, 0, { y });
  place('platform_trolley', -14.4, -11.4, 60, { y }); place('step_ladder', -20.4, -12, 30, { y }); place('ice_cream_machine', -14.2, -1, 90, { y: y + 1.1 });

  // the slope, along the -z wing: a ski lift through the store, a snow maker, sleds and skis
  const CABLE = y + 9.3;
  place('lift_pillar', -17.4, -17.4, 90, { y: y + 1.05 });
  for (let n = 0; n < 4; n++) place('lift_cable', -17.4 + n * 7.6, -17.4, 90, { y: CABLE, scale: [1, 1, 0.93], shadows: false });
  place('lift_chair', -6.5, -17.4, 90, { y: CABLE }); place('lift_chair', 6, -17.4, 90, { y: CABLE });
  place('snow_ramp', 4.6, -17.3, 0, { y: y + 0.28 }); place('snowmobile', 10.3, -16.4, 215, { y: y + 0.06 }); place('snow_maker', -9.6, -15.6, 180, { y });
  place('snowman', -0.6, -14.9, 180, { y: y + 0.08 }); place('sled', -3.4, -15.2, 30, { y }); place('sled_b', -4.9, -16.4, 80, { y }); place('ice_luge', 11.9, -20.4, 0, { y });
  place('snow_flag', -2.6, -13.9, 0, { y: y + 0.6 }); place('snow_flag_b', 1.6, -13.9, 0, { y: y + 0.6 }); place('snow_fence', 9.2, -13.6, 0, { y }); place('snow_fence', 11.2, -13.6, 0, { y });
  ['ski_l', 'ski_r', 'ski_l_b', 'ski_r_b'].forEach((key, n) => place(key, -3.6 + n * 0.3 + (n > 1 ? 0.5 : 0), BACK + 0.35, 0, { y: y + 0.84, pitch: -82 }));
  ['snowboard_a', 'snowboard_b', 'snowboard_c', 'snowboard_d'].forEach((key, n) => place(key, -1 + n * 0.55, BACK + 0.38, 0, { y: y + 0.84, pitch: -80 }));
  place('ski_pole', -4.1, BACK + 0.4, 0, { y, roll: 6 }); place('ski_pole', -3.9, BACK + 0.45, 0, { y, roll: -5 }); place('ice_auger', 2, BACK + 0.5, 0, { y });

  // drifts against the walls and along the lip, sheets of ice on the floor
  place('snow_pile_c', BACK + 1.6, -17.6, 90, { y }); place('snow_pile_c', -15.2, BACK + 1.5, 0, { y }); place('snow_pile_c', 7.5, BACK + 1.4, 180, { y, scale: 0.9 }); place('snow_pile_c', BACK + 1.4, 3.6, 270, { y, scale: [0.8, 0.7, 0.6] });
  place('snow_pile_a', -19.6, -19.6, 0, { y, scale: 1.5 }); place('snow_pile_b', -13.9, -13.9, 40, { y, scale: 0.9 }); place('snow_pile_b', 11.6, -14.6, 0, { y }); place('snow_pile_a', -14.4, 0.9, 120, { y, scale: 0.7 });
  place('snow_mound_d', -6.6, -20, 0, { y }); place('snow_mound_a', 1.2, -19.6, 60, { y }); place('snow_mound_b', -14.3, -7.4, 90, { y, scale: 0.8 }); place('snow_mound_a', -14, 7.3, 0, { y, scale: 0.8 });
  for (const [x, z, key, s] of [[-11.5, -14.2, 'ice_a', 1.3], [-18.9, -1, 'ice_b', 1.2], [-14.6, 3.4, 'ice_a', 1], [7.6, -14.4, 'ice_b', 1.1], [-18.6, 9.5, 'ice_a', 1.4]]) place(key, x, z, rng() * 360, { y: y + 0.05, scale: s, material: 'ice', shadows: false });
}
