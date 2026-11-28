// scene-flood.mjs — storey 2, the flooded pool deck. The play square is the pool: floor plates at the storey's level
// with the plughole in the middle, walls 3 m up to the deck on the two back sides and 2.5 m on the camera's sides
// (the water is the Flood's own). The -x wing is the sun deck, the -z wing the plant room whose pipes burst.
import { HALF, BACK, MID, WING_MID, SIDE, WING } from './scene-building.mjs';

export const DECK = 3, PLATES = 12, PLATE = HALF * 2 / PLATES, STOREY_BELOW = 12.45;
export const assets = {
  inflatable_b: 'palm:SM_Prop_Inflatable_02', inflatable_c: 'palm:SM_Prop_Inflatable_03', inflatable_d: 'palm:SM_Prop_Inflatable_04', inflatable_e: 'palm:SM_Prop_Inflatable_05',
  inflatable_f: 'palm:SM_Prop_Inflatable_06', inflatable_g: 'palm:SM_Prop_Inflatable_07', inflatable_h: 'palm:SM_Prop_Inflatable_08',
  beach_ball: 'palm:SM_Prop_Beach_Ball_01', rescue_buoy: 'palm:SM_Prop_Rescue_Buoy_01', rescue_buoy_b: 'palm:SM_Prop_Rescue_Buoy_02', pool_ladder: 'palm:SM_Prop_Pool_Ladder_02',
  lifeguard_flag: 'palm:SM_Prop_Lifeguard_Flag_01', lifeguard_flag_b: 'palm:SM_Prop_Lifeguard_Flag_02', buoy: 'palm:SM_Prop_Buoy_01',
  pool_chair: 'palm:SM_Pro_Pool_Chair_01', deck_chair: 'palm:SM_Prop_Deck_Chair_01', beach_shower: 'palm:SM_Prop_Beach_Shower_01',
  pool_umbrella: 'palm:SM_Prop_Umbrella_01', pool_umbrella_closed: 'palm:SM_Prop_Umbrella_01_Closed_01', towel: 'palm:SM_Prop_Towel_01',
  sign_lifeguard: 'palm:SM_Sign_Lifeguard_01', sign_sharks: 'palm:SM_Sign_Sharks_01', sign_warn: 'palm:SM_Sign_Warning_01', sign_no: 'palm:SM_Sign_No_01',
  spa: 'palm:SM_Prop_Spa_01', boogie_board: 'palm:SM_Prop_BoogieBoard_01', paddle_board: 'palm:SM_Prop_PaddleBoard_01', surfboard: 'palm:SM_Prop_Surfboard_01', surfboard_b: 'palm:SM_Prop_Surfboard_02',
  drinks_cooler: 'palm:SM_Prop_Drinks_Cooler_01', plant_grate_b: 'palm:SM_Env_Plant_Grate_02', bucket: 'palm:SM_Prop_Bucket_01', plunger: 'palm:SM_Prop_Plunger_01',
  wet_floor: 'office:SM_Prop_Sign_Wetfloor_01',
  pipes: 'night:SM_Prop_Pipes_01_Mesh', pipes_rusted_b: 'night:SM_Prop_Pipes_Rusted_02_Mesh', pipes_valves: 'night:SM_Prop_Pipes_Valves_01_Mesh', pipe_valve_b: 'night:SM_Prop_Pipe_Valve_02_Mesh', pipe: 'night:SM_Prop_Pipe_01',
  apoc_pipe_large: 'apoc:SM_Prop_Pipe_Large_01', bunker_pipe: 'apoc:SM_Prop_Bunker_WallPipe_01', sodium_lamp: 'shops:SM_Prop_Lighting_Ceiling_Industrial_02',
};

const SODIUM = [1, 0.6, 0.24], TEAL = [0.08, 0.9, 0.68];

export default function ({ place, box, disc, sheet, lamp, glow, material, texture, level, rng }) {
  const y = level(2), deck = y + DECK, piece = [{ type: 'FloorPiece', Storey: 2 }];
  material('pool_tile', { texture: texture('shops', 'polygonshops_building_tile_02'), color: [1, 1, 1, 1], roughness: 0.3 });
  material('pool_wall', { texture: texture('shops', 'polygonshops_building_toilet_01'), color: [0.72, 0.95, 0.95, 1], roughness: 0.3 });
  material('pool_deck', { texture: texture('shops', 'polygonshops_building_tile_01'), color: [0.8, 0.78, 0.72, 1], roughness: 0.55 });
  material('bath_wall', { texture: texture('palm', 'tile_light_02'), color: [0.62, 0.8, 0.8, 1], roughness: 0.4 });
  material('coping', { color: [0.78, 0.76, 0.7, 1], roughness: 0.6 });
  material('drain', { color: [0.01, 0.012, 0.014, 1], roughness: 1 });
  material('pool_light', { color: [0.3, 1, 0.85, 1], emissive: [0.6, 5, 3.8], roughness: 1 });
  material('sodium_glow', { color: [1, 0.7, 0.3, 1], emissive: [9, 4.6, 1.2], roughness: 1 });
  material('rail', { color: [0.3, 0.33, 0.38, 1], roughness: 0.5, metallic: 0.7 });

  // the pool: plates, the plughole, the tiled walls
  for (let i = 0; i < PLATES; i++) for (let k = 0; k < PLATES; k++) {
    const shade = 0.82 + ((i * 7 + k * 13) % 5) * 0.035;
    box('pool floor', [-HALF + (i + 0.5) * PLATE, y - 0.15, -HALF + (k + 0.5) * PLATE], [PLATE - 0.04, 0.3, PLATE - 0.04], 'pool_tile', { shadows: false, components: piece, tint: [0.5 * shade, 0.86 * shade, 0.92 * shade, 1] });
  }
  disc('plughole', [0, y + 0.02, 0], 1.08, 0.04, 'drain', { components: piece });
  place('plant_grate_b', 0, 0, 0, { y: y + 0.04, scale: [1.17, 1.6, 1.17], shadows: false, components: piece });
  sheet('pool wall', '+x', [-HALF + 0.01, y + DECK / 2, 0], [HALF * 2, DECK], 'pool_wall', 3);
  sheet('pool wall', '+z', [0, y + DECK / 2, -HALF + 0.01], [HALF * 2, DECK], 'pool_wall', 3);
  const NEAR = 2.5;
  // (the two walls on the camera's sides stand over the office: they go with the floor, a plate's width at a time, and the corner post under them, down to the office's kerb)
  for (let n = 0; n < PLATES; n++) {
    const t = -HALF + (n + 0.5) * PLATE;
    box('pool wall', [HALF + 0.2, y + NEAR / 2 - 0.65, t], [0.4, NEAR + 1.3, PLATE], 'coping', { components: piece }); box('pool wall', [t, y + NEAR / 2 - 0.65, HALF + 0.2], [PLATE, NEAR + 1.3, 0.4], 'coping', { components: piece });
    sheet('pool wall', '-x', [HALF - 0.01, y + NEAR / 2, t], [PLATE, NEAR], 'pool_wall', 3, { components: piece }); sheet('pool wall', '-z', [t, y + NEAR / 2, HALF - 0.01], [PLATE, NEAR], 'pool_wall', 3, { components: piece });
  }
  box('pool wall', [HALF + 0.2, y + NEAR / 2 - 0.65, HALF + 0.2], [0.4, NEAR + 1.3, 0.4], 'coping', { components: piece });
  for (let n = 0; n < 4; n++) box('corner post', [HALF + 0.2, y - 1.3 - STOREY_BELOW / 8 - n * STOREY_BELOW / 4, HALF + 0.2], [0.8, STOREY_BELOW / 4, 0.8], 'coping', { components: piece });
  box('coping', [-HALF - 0.2, deck + 0.03, 0], [0.5, 0.08, HALF * 2], 'coping', { shadows: false }); box('coping', [0, deck + 0.03, -HALF - 0.2], [HALF * 2 + 0.5, 0.08, 0.5], 'coping', { shadows: false });

  // lights under the water round the walls
  const under = y + 0.9;
  for (const t of [-9.75, -3.25, 3.25, 9.75]) {
    box('pool light', [-HALF + 0.04, under, t], [0.08, 0.34, 0.6], 'pool_light', { shadows: false }); box('pool light', [t, under, -HALF + 0.04], [0.6, 0.34, 0.08], 'pool_light', { shadows: false });
    box('pool light', [HALF - 0.04, under, t], [0.08, 0.34, 0.6], 'pool_light', { shadows: false, components: piece }); box('pool light', [t, under, HALF - 0.04], [0.6, 0.34, 0.08], 'pool_light', { shadows: false, components: piece });
  }
  for (const t of [-6.5, 6.5]) {
    lamp(-HALF + 0.5, under, t, TEAL, 2.6, 28.5, { dir: [1, -0.12, 0], cone: 0.3, radius: 0.3, shadows: t < 0 }); lamp(t, under, -HALF + 0.5, TEAL, 2.6, 28.5, { dir: [0, -0.12, 1], cone: 0.3, radius: 0.3, shadows: t > 0 });
    lamp(HALF - 0.5, under, t, TEAL, 1.8, 28.5, { dir: [-1, -0.12, 0], cone: 0.3, shadows: false }); lamp(t, under, HALF - 0.5, TEAL, 1.8, 28.5, { dir: [0, -0.12, -1], cone: 0.3, shadows: false });
  }

  // the deck and its walls
  sheet('pool deck', 'up', [WING_MID, deck, MID], [WING, SIDE], 'pool_deck', 2.5);
  sheet('pool deck', 'up', [0, deck, WING_MID], [HALF * 2, WING], 'pool_deck', 2.5);
  sheet('bath wall', '+x', [BACK + 0.02, deck + 3, MID], [SIDE, 6], 'bath_wall', 3);
  sheet('bath wall', '+z', [MID, deck + 3, BACK + 0.02], [SIDE, 6], 'bath_wall', 3);

  // sodium lamps hung from rails over the deck
  const RAIL = deck + 5.6;
  const hang = (x, z, shadows) => {
    place('sodium_lamp', x, z, 0, { y: RAIL, shadows: false }); glow(x, RAIL - 1.62, z, [0.3, 0.16, 0.3], 'sodium_glow');
    lamp(x, RAIL - 1.75, z, SODIUM, 2.6, 23, { dir: [0, -1, 0], cone: 0.5, radius: 0.25, shadows });
  };
  [-17, -8, 1, 10].forEach((z, n) => { box('rail', [WING_MID, RAIL, z], [WING, 0.1, 0.1], 'rail', { shadows: false }); hang(WING_MID, z, n % 2 === 0); });
  [-6.5, 2.5, 10].forEach((x, n) => { box('rail', [x, RAIL, WING_MID], [0.1, 0.1, WING], 'rail', { shadows: false }); hang(x, WING_MID, n % 2 === 1); });
  lamp(BACK + 1.5, deck + 8.5, BACK + 1.5, [1, 0.75, 0.45], 1.6, 40, { dir: [0.62, -0.5, 0.62], cone: 0.72, radius: 0.35 });

  // the sun deck along the -x wing
  [-9, -6.4, -1.6, 1].forEach((z, n) => { place('deck_chair', BACK + 2.9, z, 90, { y: deck }); if (n % 2 === 0) place('towel', BACK + 3.2, z + 1.3, 90 + n * 9, { y: deck + 0.01, shadows: false }); });
  place('pool_umbrella', BACK + 1.8, -7.7, 0, { y: deck + 0.15 }); place('pool_umbrella', BACK + 1.8, -0.3, 40, { y: deck + 0.15 }); place('pool_umbrella_closed', BACK + 1.2, 3.4, 0, { y: deck + 0.15 });
  place('pool_chair', -15.4, -3.6, 78, { y: deck }); place('pool_chair', -15.6, 2.4, 100, { y: deck }); place('drinks_cooler', -15.2, -0.6, 20, { y: deck });
  place('spa', -18.6, -18.4, 0, { y: deck }); lamp(-18.6, deck + 6.5, -18.4, TEAL, 1.4, 22, { dir: [0, -1, 0], cone: 0.8, shadows: false });
  place('lifeguard_flag', -13.7, 9.6, 200, { y: deck + 0.2 }); place('lifeguard_flag_b', -13.7, -11.2, 160, { y: deck + 0.2 }); place('buoy', -19.4, 10.6, 0, { y: deck, scale: 0.7 });
  place('beach_shower', BACK + 0.9, -13.4, 0, { y: deck });
  place('inflatable_g', -16.9, 8.2, 25, { y: deck + 0.16, scale: 0.72 }); place('inflatable_h', -19.9, -12.2, 80, { y: deck + 0.1 });
  ['inflatable_b', 'inflatable_c', 'inflatable_d', 'inflatable_c'].forEach((key, n) => place(key, -14.6 + (n % 2) * 0.12, -13.9 - (n % 2) * 0.1, n * 70, { y: deck + n * 0.3 }));
  place('inflatable_e', -14.4, 5.2, 60, { y: deck }); place('inflatable_f', -17.6, 12, 150, { y: deck });
  for (const [x, z] of [[-14.2, -8.6], [-16.3, 5.4], [-18.3, 3.2], [-14.6, 12.2], [-20.6, -3.9], [-9.5, -14.3], [3.3, -15.4]]) place('beach_ball', x, z, rng() * 360, { y: deck + 0.27, scale: 0.9 + rng() * 0.5 });
  [[-3.6, 'surfboard'], [-4.6, 'surfboard_b'], [-11.6, 'paddle_board']].forEach(([z, key]) => place(key, BACK + 0.45, z, 0, { y: deck + 1.5, pitch: -90, roll: 82 }));
  place('boogie_board', BACK + 0.4, 4.6, 0, { y: deck + 0.66, pitch: -90, roll: 80 });
  [[-6.5, 'sign_sharks', 1.6], [1.6, 'sign_lifeguard', 1.6], [9.4, 'sign_no', 1.5], [-13.2, 'sign_warn', 2.2]].forEach(([z, key, scale]) => place(key, BACK + 0.06, z, 90, { y: deck + 2.6, scale, shadows: false }));
  [-9.6, -1.2, 7.6].forEach(z => place('rescue_buoy_b', BACK + 0.2, z, 0, { y: deck + 1.5, roll: -90, scale: 1.3 }));
  for (const [x, z, yaw] of [[-14.1, -5.8, 20], [-15.9, 0.9, 200], [-4.4, -14.2, 100], [5.8, -15.2, 290], [-14.3, 10.4, 60]]) place('wet_floor', x, z, yaw, { y: deck });
  place('pool_ladder', -HALF - 0.05, -7.6, 0, { y: deck + 0.25 }); place('pool_ladder', -HALF - 0.05, 6.4, 0, { y: deck + 0.25 }); place('pool_ladder', 3, -HALF - 0.05, 270, { y: deck + 0.25 });
  place('bucket', -10.8, -14.6, 0, { y: deck }); place('plunger', -10.4, -14.9, 0, { y: deck + 0.68 });

  // the plant room along the -z wing: pipework up the wall, one main broken across the deck
  [-11, -4.5, 7.5].forEach(x => place('pipes_valves', x, BACK + 0.4, 0, { y: deck })); [-7.6, 0.6, 4.2, 11.4].forEach(x => place('pipes', x, BACK + 0.05, 0, { y: deck }));
  place('pipes_rusted_b', -1.6, BACK + 0.05, 0, { y: deck + 2.7 }); place('pipe_valve_b', 10, BACK + 0.05, 0, { y: deck });
  for (let n = 0; n < 12; n++) place('pipe', -12 + n * 2.05, BACK + 0.3, 0, { y: deck + 4.4, scale: [0.82, 2.2, 2.2] });
  place('apoc_pipe_large', 7.8, -16.6, 96, { y: deck }); place('apoc_pipe_large', -3.2, -19.4, 4, { y: deck }); place('bunker_pipe', 12.4, -19, 180, { y: deck });
}
