// scene-roof.mjs — storey 0, the rooftop party: the dance floor with the hatch in its middle, the stage along the
// -z wing, the bar and the lounge along the -x wing, the roof's plant in the far corner.
import { HALF, BACK, MID, WING_MID, SIDE, WING } from './scene-building.mjs';

const club = { polygonclub_mat_01_a: { tex: 'polygonclub_texture_01_a', emission: 'polygonclub_emissive_01_a' } };
const lit = (name, glow = 2) => ['night:' + name, { slots: club, glow: [glow, glow, glow] }];
const bulbs = name => ['night:' + name, { slots: { ...club, _glass: { color: [1, 0.78, 0.45, 1], emissive: [7, 4.6, 2.2] } } }];
export const assets = {
  dj_booth: lit('SM_Prop_DJ_Booth_01'), dj_deck: lit('SM_Prop_DJ_Deck_01'), turntable: lit('SM_Prop_DJ_Turntable_01'), laptop_stand: lit('SM_Prop_Laptop_Stand_01'),
  speaker_large: 'night:SM_Prop_Speaker_Large_01', speaker_hung: 'night:SM_Prop_Speaker_Large_02', speaker: 'night:SM_Prop_Speaker_01',
  stage_floor: 'night:SM_Prop_Stage_Floor_01', stage_frame: 'night:SM_Prop_Stage_Frame_01', stage_steps: 'night:SM_Prop_Stage_Steps_01',
  gantry: 'night:SM_Prop_Gantry_01', gantry_end: 'night:SM_Prop_GantryEnd_01',
  stage_light_b: lit('SM_Prop_Light_Stage_02', 4), stage_spot_a: lit('SM_Prop_Light_Stage_Spot_01', 4), stage_light_c: lit('SM_Prop_Light_Stage_03', 4),
  disco_ball: ['night:SM_Prop_Disco_Ball_01', { slots: { disco_ball_mat: { color: [0.82, 0.85, 0.95, 1], roughness: 0.14, metallic: 1 } } }],
  light_string_b: bulbs('SM_Prop_Light_String_02'), floor_light: lit('SM_Prop_Floor_Light_01', 5),
  bar: lit('SM_Prop_Bar_01'), bar_upper: lit('SM_Prop_Bar_Upper_01'), bar_taps: 'night:SM_Prop_Bar_Taps_01',
  stool: 'night:SM_Prop_Stool_01', stool_b: 'night:SM_Prop_Stool_02', drinks_fridge: lit('SM_Prop_Drinks_Fridge_01', 3), drinks_shelves: 'night:SM_Prop_Drinks_Shelves_01',
  bottle_a: 'night:SM_Prop_Bottle_Large_01', bottle_b: 'night:SM_Prop_Bottle_Large_03', martini_pyramid: 'night:SM_Prop_Martini_Pyramid_01', ice_bucket: 'night:SM_Prop_Ice_Bucket_01',
  sofa_a: 'night:SM_Prop_Sofa_01', sofa_b: 'night:SM_Prop_Sofa_02', sofa_c: 'night:SM_Prop_Sofa_03', sofa_corner: 'night:SM_Prop_Sofa_01_Corner_01', sofa_straight: 'night:SM_Prop_Sofa_01_Straight_01',
  beanbag: 'night:SM_Prop_Beanbag_01', beanbag_b: 'night:SM_Prop_Beanbag_02', table_a: 'night:SM_Prop_Table_01', table_c: 'night:SM_Prop_Table_10', rug: 'night:SM_Prop_Rug_Circle_01',
  keg: 'night:SM_Prop_Keg_01', keg_b: 'night:SM_Prop_Keg_02', crate: 'night:SM_Item_Crate_01', box_stack: 'night:SM_Prop_Box_Stack_01',
  neon_a: lit('SM_Prop_Neon_Shape_01', 5), neon_b: lit('SM_Prop_Neon_Shape_02', 5), neon_d: lit('SM_Prop_Neon_Shape_04', 5), neon_f: lit('SM_Prop_Neon_Shape_06', 5), neon_g: lit('SM_Prop_Neon_Shape_07', 5),
  sign_club: lit('SM_Prop_Sign_Club_01', 5), sign_moon: lit('SM_Prop_Sign_Club_Moon_01', 5), sign_flamingo: lit('SM_Prop_Sign_Flamingo_01', 5), sign_pink: lit('SM_Prop_Sign_Pink_01', 5),
  sign_tiki: lit('SM_Prop_Sign_TikiBar_01', 5), sign_cola: lit('SM_Prop_Sign_Syncola_01', 5), sign_diamond: lit('SM_Prop_Sign_Diamond_Hands_01', 5),
  roof_edge: 'night:SM_Bld_Roof_Edge_01', railing: 'night:SM_Bld_Railing_01', roof_fan: 'night:SM_Bld_Roof_Fan_01', venting: 'night:SM_Prop_Venting_01', venting_end: 'night:SM_Prop_Venting_End_01',
  fire_escape_b: 'night:SM_Bld_FireEscape_02',
  roof_aircon: 'city:SM_Prop_Roof_Aircon_01', roof_aircon_b: 'city:SM_Prop_Roof_Aircon_02', water_tower: 'city:SM_Prop_Water_Tower_01', roof_access: 'city:SM_Bld_Roof_Access_01', sat_dish: 'city:SM_Prop_SatDish_01',
  palm_pot: 'night:SM_Prop_Plant_Palm_01', fire_pit: 'night:SM_Prop_Fire_Pit_01', jukebox: lit('SM_Prop_Jukebox_01', 3), smoke_machine: 'night:SM_Prop_Smoke_Machine_01',
  lamp_post: 'palm:SM_Prop_Pier_Lamp_01',
};

export const PLATES = 12, PLATE = HALF * 2 / PLATES;
const WARM = [1, 0.7, 0.38], MAGENTA = [1, 0.18, 0.72], CYAN = [0.15, 0.85, 1], VIOLET = [0.55, 0.3, 1], AMBER = [1, 0.62, 0.12];

export default function ({ place, box, sheet, glow, lamp, material, texture, catalog, quat }) {
  const piece = [{ type: 'FloorPiece', Storey: 0 }];
  material('roof_deck', { texture: texture('shops', 'polygonshops_building_tile_04'), color: [0.62, 0.62, 0.7, 1], roughness: 0.8 });
  material('dance', { texture: texture('night', 'dancefloor_tile_01'), color: [1, 1, 1, 1], roughness: 0.35, metallic: 0.1 });
  material('hazard', { texture: texture('shops', 'polygonshops_ground_yellowdiagonal_01'), color: [1.25, 1.2, 1, 1], roughness: 0.6 });
  material('hatch_edge', { color: [1, 0.7, 0.1, 1], emissive: [5, 2.9, 0.3], roughness: 0.5 });
  material('steel', { color: [0.12, 0.12, 0.14, 1], roughness: 0.5, metallic: 0.8 });
  material('ember', { color: [1, 0.5, 0.12, 1], emissive: [6, 2.2, 0.4], roughness: 1 });
  material('beacon', { color: [1, 0.1, 0.08, 1], emissive: [8, 0.5, 0.3], roughness: 1 });

  sheet('roof deck', 'up', [WING_MID, 0, MID], [WING, SIDE], 'roof_deck', 3);
  sheet('roof deck', 'up', [0, 0, WING_MID], [HALF * 2, WING], 'roof_deck', 3);

  // the dance floor: plates on a grid, the four in the middle the hatch
  const shades = [[0.5, 0.16, 0.42, 1], [0.14, 0.4, 0.52, 1], [0.34, 0.2, 0.56, 1], [0.52, 0.36, 0.14, 1]];
  for (let i = 0; i < PLATES; i++) for (let k = 0; k < PLATES; k++) {
    const x = -HALF + (i + 0.5) * PLATE, z = -HALF + (k + 0.5) * PLATE, hatch = (i === 5 || i === 6) && (k === 5 || k === 6);
    box(hatch ? 'hatch' : 'dance floor', [x, -0.15, z], [PLATE - 0.05, 0.3, PLATE - 0.05], hatch ? 'hazard' : 'dance', { shadows: false, components: piece, ...(hatch ? {} : { tint: shades[(i + k * 2 + (i >> 1)) % 4] }) });
  }
  for (const s of [-1, 1]) {
    box('hatch edge', [s * (PLATE + 0.02), 0.03, 0], [0.14, 0.06, PLATE * 2 + 0.18], 'hatch_edge', { shadows: false, components: piece });
    box('hatch edge', [0, 0.03, s * (PLATE + 0.02)], [PLATE * 2 + 0.18, 0.06, 0.14], 'hatch_edge', { shadows: false, components: piece });
    for (const t of [-1, 1]) place('floor_light', s * (PLATE + 0.45), t * (PLATE + 0.45), 0, { y: 0.01, scale: 1.6, shadows: false, components: piece });
  }

  // the parapet along the two back edges
  for (let n = 0; n < SIDE / 2.5; n++) {
    place('roof_edge', BACK + 0.3, HALF - n * 2.5, 90); place('railing', BACK + 0.3, HALF - n * 2.5, 90, { y: 0.1 });
    place('roof_edge', BACK + n * 2.5, BACK + 0.3, 0); place('railing', BACK + n * 2.5, BACK + 0.3, 0, { y: 0.1 });
  }

  // the stage: a deck on legs, a box of truss over it, the booth
  const STAGE = { x0: -5, z0: -20.5, y: 0.95 };
  for (let i = 0; i < 4; i++) {
    for (let k = 0; k < 2; k++) place('stage_floor', STAGE.x0 + i * 2.5, STAGE.z0 + k * 2.5, 0, { y: STAGE.y });
    place('stage_frame', STAGE.x0 + i * 2.5, STAGE.z0 + 5, 0, { y: -0.08 });
  }
  for (const x of [STAGE.x0, STAGE.x0 + 10]) for (let k = 0; k < 2; k++) place('stage_frame', x, STAGE.z0 + 5 - k * 2.5, 90, { y: -0.08 });
  place('stage_steps', STAGE.x0 - 2.5, STAGE.z0 + 2.2, 0);
  place('dj_booth', 0, -17.6, 0, { y: STAGE.y, scale: 1.25 });
  place('turntable', -0.85, -17.65, 0, { y: STAGE.y + 1.27, scale: 1.2 }); place('turntable', 0.85, -17.65, 0, { y: STAGE.y + 1.27, scale: 1.2 }); place('dj_deck', 0, -17.65, 90, { y: STAGE.y + 1.27, scale: 1.2 });
  place('laptop_stand', 1.9, -18.2, -20, { y: STAGE.y }); place('speaker', -3.6, -16.2, 20, { y: STAGE.y, scale: 1.3 }); place('speaker', 3.6, -16.2, -20, { y: STAGE.y, scale: 1.3 });
  place('smoke_machine', -4.4, -15.9, 0, { y: STAGE.y + 0.55 }); place('smoke_machine', 4.4, -15.9, 0, { y: STAGE.y + 0.55 });
  const TRUSS = { x: 6.6, front: -14.5, back: -21, top: 7.5 };
  for (const x of [-TRUSS.x, TRUSS.x]) for (const z of [TRUSS.front, TRUSS.back]) {
    for (let n = 0; n < 3; n++) place('gantry', x, z, 0, { y: n * 2.5, pitch: -90 });
    place('gantry_end', x, z, 0, { y: TRUSS.top + 0.3 });
  }
  for (const z of [TRUSS.front, TRUSS.back]) for (let n = 0; n < 5; n++) place('gantry', -TRUSS.x + 0.3 + n * 2.52, z, 90, { y: TRUSS.top + 0.3, scale: [1, 1, 1.01] });
  for (const x of [-TRUSS.x, TRUSS.x]) for (let n = 0; n < 2; n++) place('gantry', x, TRUSS.back + 0.3 + n * 2.95, 0, { y: TRUSS.top + 0.3, scale: [1, 1, 1.18] });
  [-5.2, -3.1, -1, 1, 3.1, 5.2].forEach((x, n) => place(n % 2 ? 'stage_spot_a' : 'stage_light_b', x, TRUSS.front, n % 2 ? 180 : 0, { y: TRUSS.top }));
  for (const x of [-7.5, 7.5]) place('speaker_hung', x, TRUSS.front, 0, { y: TRUSS.top + 0.2, scale: 1.1 });
  for (const x of [-8.3, 8.3]) { place('speaker_large', x, -15.2, 0, { scale: 1.9 }); place('speaker_large', x, -15.2, 0, { y: 2.77, scale: 1.9 }); place('speaker_large', x + Math.sign(x) * 1.2, -15.4, 0, { scale: 1.9 }); }
  place('sign_moon', 0, TRUSS.back + 0.35, 0, { y: 5.4, scale: 2.2 }); place('sign_club', 0, TRUSS.back + 0.35, 0, { y: 2.9, scale: 1.7 });
  place('neon_a', -4.6, TRUSS.back + 0.35, 0, { y: 5.6, scale: 2 }); place('neon_d', 4.6, TRUSS.back + 0.35, 0, { y: 5.6, scale: 2.2 }); place('neon_f', -4.3, TRUSS.back + 0.35, 0, { y: 3.1, scale: 1.6 }); place('neon_g', 4.3, TRUSS.back + 0.35, 0, { y: 3.1, scale: 1.6 });
  lamp(0, 4.6, -19.6, MAGENTA, 2.6, 9, { shadows: false }); lamp(-4.5, 4.4, -19.8, CYAN, 1.8, 7, { shadows: false }); lamp(4.5, 4.4, -19.8, VIOLET, 2, 7, { shadows: false });
  lamp(0, 6.8, -14.9, [1, 0.9, 0.8], 4.2, 9, { dir: [0, -1, -0.45], cone: 0.55 });

  // the roof's way up, at the stage wing's open end
  const hut = catalog.roof_access;
  if (hut) {
    place('roof_access', 10.3, -18.6, 180, {}); place('sat_dish', 10.6, -19.6, 40, { y: hut.max[1] });
    lamp(10.3, 2.6, -16.3, [1, 0.85, 0.6], 1.6, 6, {}); glow(10.3, 2.75, -16.55, 0.22);
  }

  // the bar along the -x wing, its back to the parapet
  const BAR = -17.4;
  for (let n = 0; n < 4; n++) { place('bar', BAR, 3.5 - n * 2.5, 90); place('bar_upper', BAR, 3.5 - n * 2.5, 90, { y: 0.35 }); }
  for (const z of [-6.5, 3.5]) for (const x of [BAR - 0.4, BAR + 0.35]) box('bar post', [x, 1.5, z], [0.1, 3, 0.1], 'steel');
  [2.6, 1.2, -0.3, -1.9, -3.3, -4.9].forEach((z, n) => place(n % 2 ? 'stool_b' : 'stool', BAR + 1.45, z, n * 50));
  place('bar_taps', BAR + 0.4, -1.2, 90, { y: 1.06 }); place('martini_pyramid', BAR + 0.4, 1.9, 90, { y: 1.06 }); place('ice_bucket', BAR + 0.4, -3.6, 0, { y: 1.06 });
  place('bottle_a', BAR + 0.3, 0.5, 0, { y: 1.06 }); place('bottle_b', BAR + 0.45, 0.2, 0, { y: 1.06 }); place('bottle_a', BAR + 0.35, -5.4, 0, { y: 1.06 });
  place('drinks_fridge', BACK + 1.45, 2.5, 90); place('drinks_fridge', BACK + 1.45, -1, 90); place('drinks_shelves', BACK + 1.1, -4.6, 90);
  [[-20.9, -7.6], [-20.2, -7.9], [-20.6, -8.5], [-19.9, -8.7], [-21, -9.1]].forEach(([x, z], n) => place(n % 2 ? 'keg_b' : 'keg', x, z, n * 40));
  place('keg', -20.55, -8.05, 0, { y: 0.83 }); place('crate', -19.3, -7.3, 30); place('box_stack', -21.1, -6.2, 10);
  place('sign_tiki', BAR + 0.85, -1.5, 90, { y: 3.75, scale: 1.5 }); place('sign_flamingo', BAR + 0.85, 2.2, 90, { y: 3.7, scale: 1.2 }); place('sign_cola', BAR + 0.85, -5, 90, { y: 3.75, scale: 1.1 });
  for (const z of [2, -1.5, -5]) lamp(BAR + 1.2, 2.5, z, [1, 0.45, 0.6], 1.5, 5.5, { shadows: z === -1.5 });
  lamp(BACK + 1.9, 1.6, 0.5, CYAN, 1.2, 4.5, { shadows: false });

  // the fire escape down the building's side, off the lounge's end
  for (let n = 0; n < 3; n++) place('fire_escape_b', BACK + 1.2 + (n % 2) * 3.2, HALF + 0.02, 0, { y: -3.1 - n * 3.6 });

  // the lounge at the wing's open end: sofas round a fire
  place('rug', -17.6, 9.4, 0, { y: 0.01 }); place('fire_pit', -17.6, 9.4, 0); glow(-17.6, 0.6, 9.4, [0.9, 0.3, 0.9], 'ember');
  lamp(-17.6, 1.5, 9.4, [1, 0.5, 0.18], 2.6, 9, { flicker: 0.5, radius: 0.3 });
  place('sofa_corner', BACK + 0.9, 12.6, 90); place('sofa_straight', BACK + 0.9, 10.1, 90); place('sofa_b', -17.6, 12.3, 180); place('sofa_c', -14.9, 9.6, 270); place('sofa_a', -17.7, 6.3, 0);
  place('beanbag', -15.2, 6.9, 30); place('beanbag_b', -15, 12.1, 200); place('table_c', -19.9, 7.3, 0); place('table_a', -14.4, 4.4, 0); place('table_a', -20.6, 4.9, 0);
  place('jukebox', BACK + 0.95, 5.6, 90); lamp(BACK + 1.7, 1.4, 5.6, [1, 0.6, 0.2], 1, 3.5, { shadows: false });
  place('palm_pot', BACK + 1, 7.4, 0, { scale: 1.3 }); place('palm_pot', -14.1, 12.4, 120, { scale: 1.2 }); place('palm_pot', -14, -11.6, 70, { scale: 1.3 });

  // the far corner: the water tower, aircon, fans, ducts
  const tower = catalog.water_tower;
  if (tower) {
    const scale = 8.4 / tower.max[1];
    place('water_tower', -18.6, -18.4, 20, { scale }); glow(-18.6, 8.6, -18.4, 0.3, 'beacon'); lamp(-18.6, 9, -18.4, [1, 0.12, 0.08], 1.4, 7, { shadows: false });
  }
  place('roof_aircon', -20, -12.4, 90); place('roof_aircon_b', -15, -20.3, 0); place('roof_aircon', -11.2, -20.2, 0); place('roof_fan', -20.2, -15.2, 0); place('roof_fan', -14.2, -17.2, 90);
  for (let n = 0; n < 2; n++) place('venting', 11.9 - n * 3.05, -14.2, 0, { y: 0.67 });
  place('venting_end', 5.8, -14.2, 0, { y: 0.67 });

  // the mirror ball's arm: a truss mast at the inner corner, a boom out over the middle of the floor
  const MAST = -14.1, ARM = 10.3, REACH = 7;
  for (let n = 0; n < 4; n++) place('gantry', MAST, MAST, 0, { y: n * 2.5, pitch: -90 });
  place('gantry_end', MAST, MAST, 0, { y: ARM });
  for (let n = 0; n < REACH; n++) place('gantry', MAST + 0.25 + n * 1.96, MAST + 0.25 + n * 1.96, 45, { y: ARM, scale: [1, 1, 1.11] });
  box('mirror ball rod', [0, ARM - 0.8, 0], [0.06, 1.3, 0.06], 'steel', { shadows: false });
  place('disco_ball', 0, 0, 0, { y: ARM - 2.1, scale: 2.2 });
  box('stay', [MAST / 2 - 1.2, ARM + 1.9, MAST / 2 - 1.2], [0.05, 0.05, 15.2], 'steel', { yaw: 45, pitch: -15, shadows: false });
  for (let n = 0; n < 2; n++) place('gantry', MAST, MAST, 0, { y: ARM + n * 2.5, pitch: -90, scale: 0.7 });
  lamp(MAST + 1.2, ARM - 0.6, MAST + 1.2, [1, 0.86, 0.72], 1.2, 30, { dir: [0.62, -0.5, 0.62], cone: 0.62, radius: 0.3 });
  lamp(-6, TRUSS.top - 0.6, TRUSS.front + 0.4, MAGENTA, 2.2, 26, { dir: [0.25, -0.62, 0.74], cone: 0.7, radius: 0.25 });
  lamp(6, TRUSS.top - 0.6, TRUSS.front + 0.4, CYAN, 2.2, 26, { dir: [-0.25, -0.62, 0.74], cone: 0.7, radius: 0.25 });
  lamp(BAR + 1.5, 6, 6, AMBER, 1.6, 24, { dir: [0.8, -0.55, -0.2], cone: 0.66, radius: 0.25 });
  lamp(0, 0.5, 0, AMBER, 1.3, 5, { shadows: false, components: piece });

  // strings of bulbs from the mast to posts round the terrace, warm light under them
  const posts = [[BACK + 0.6, BACK + 0.6], [BACK + 0.6, -10.5], [BACK + 0.6, 1.5], [BACK + 0.6, HALF - 0.6], [-9.5, BACK + 0.6], [HALF - 0.6, BACK + 0.6], [-HALF - 0.6, HALF - 0.6]];
  const post = catalog.lamp_post, head = post ? post.max[1] - 0.25 : 4;
  for (const [x, z] of posts) place('lamp_post', x, z, Math.atan2(x - MID, z - MID) * 180 / Math.PI);
  const top = n => [posts[n][0], head, posts[n][1]], mast = [MAST, ARM + 4.6, MAST];
  const string = (a, b, light = true) => {
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], flat = Math.hypot(d[0], d[2]), long = Math.hypot(flat, d[1]);
    place('light_string_b', a[0], a[2], 0, { y: a[1], rotation: quat(Math.atan2(-d[2], d[0]) * 180 / Math.PI, 0, Math.atan2(d[1], flat) * 180 / Math.PI), scale: [+(long / 10).toFixed(3), 1, 1], shadows: false });
    if (light) lamp(a[0] + d[0] / 2, a[1] + d[1] / 2 - 0.9, a[2] + d[2] / 2, WARM, 1.5, Math.max(8, a[1] + d[1] / 2 + 3), { shadows: false });
  };
  {
    string(top(0), top(1)); string(top(1), top(2)); string(top(2), top(3)); string(top(0), top(4)); string(top(3), top(6)); string(top(4), [-TRUSS.x, TRUSS.top + 0.6, TRUSS.back], false);
    string([TRUSS.x, TRUSS.top + 0.6, TRUSS.back], top(5)); string(mast, top(1), false); string(mast, top(2)); string(mast, top(3)); string(mast, top(6)); string(mast, top(5)); string(mast, [TRUSS.x, TRUSS.top + 0.6, TRUSS.front], false);
    string(mast, top(4), false);
  }
}
