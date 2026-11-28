// scene-street.mjs — storey 22, the street: the corner plaza under the shaft where the party lands. The building's
// wings stand behind it (-x and -z), two roads meet in front of it (+x and +z), and the finale's podium, heap,
// cannons and barriers are laid out on Party.Front / Party.Right, the picture's axes.
import path from 'node:path';
import { HALF, MID, SIDE, SLAB, ROAD } from './scene-building.mjs';

export const packs = ({ downloads }) => ({
  military: { dir: path.join(downloads, 'POLYGON_Military_SourceFiles_v5', 'POLYGON_Military_SourceFiles_v4', 'SourceFiles'), fbx: 'Fbx', lists: ['MaterialList_PolygonMilitary.txt'], prefix: 'mil_' },
  pirate: { dir: path.join(downloads, 'POLYGON_Pirate_Pack_SourceFiles_v5'), fbx: 'FBX', lists: ['MaterialList_PolygonPirates.txt'], prefix: 'pirate_', scale: 100 },
});

const city = (name, glow = 1.6, scale = 1) => ['city:' + name, { glow: [glow, glow, glow], ...(scale === 1 ? {} : { scale }) }];
export const assets = {
  st_shop_a: city('SM_Bld_Shop_01'), st_shop_b: city('SM_Bld_Shop_02'),
  st_shop_d: city('SM_Bld_Shop_04'),
  st_shop_e: city('SM_Bld_Shop_05'), st_shop_f: city('SM_Bld_Shop_06'),
  st_apartment_a: city('SM_Bld_Apartment_01'), st_apartment_b: city('SM_Bld_Apartment_02'), st_apartment_c: city('SM_Bld_Apartment_03'),
  st_apartment_roof: city('SM_Bld_Apartment_Roof_01'), st_apartment_stack: city('SM_Bld_Apartment_Stack_01'),
  st_tree: 'city:SM_Env_Tree_01', st_tree_b: 'city:SM_Env_Tree_02',
  st_car_sedan: city('SM_Veh_Car_Sedan_01', 3, 0.01), st_car_taxi: city('SM_Veh_Car_Taxi_01', 3, 0.01), st_car_police: city('SM_Veh_Car_Police_01', 3, 0.01), st_car_muscle: city('SM_Veh_Car_Muscle_01', 3, 0.01),
  st_car_small: city('SM_Veh_Car_Small_01', 3, 0.01), st_car_van: city('SM_Veh_Car_Van_01', 3, 0.01), st_car_medium: city('SM_Veh_Car_Medium_01', 3, 0.01),
  st_bus_stop: city('SM_Prop_BusStop_01', 2.5), st_bus_stop_glass: 'city:SM_Prop_BusStop_01_Glass',
  st_cardboard_a: 'city:SM_Prop_CarboardBox_01', st_cardboard_b: 'city:SM_Prop_CarboardBox_02', st_cardboard_c: 'city:SM_Prop_CarboardBox_03', st_cardboard_d: 'city:SM_Prop_CarboardBox_04',
  st_couch: 'city:SM_Prop_Couch_01', st_hotdog_stand: city('SM_Prop_HotdogStand_01', 2), st_hydrant: 'city:SM_Prop_Hydrant_01', st_mailbox: 'city:SM_Prop_Mailbox_01',
  st_manhole: 'city:SM_Prop_Manhole_01', st_manhole_b: 'city:SM_Prop_Manhole_02', st_newspaper: 'city:SM_Prop_Newspaper_01', st_paper_a: 'city:SM_Prop_Paper_01',
  st_park_bench: 'city:SM_Prop_ParkBench_01', st_parking_meter: 'city:SM_Prop_ParkingMeter_01', st_phones: city('SM_Prop_Phones_01', 2), st_planter: 'city:SM_Prop_Planter_01',
  st_large_burger: city('SM_Prop_LargeSign_Burger_01', 4), st_large_pizza: city('SM_Prop_LargeSign_Pizza_01', 4), st_large_donut: city('SM_Prop_LargeSign_Donut_01', 4), st_large_coffee: city('SM_Prop_LargeSign_Coffee_01', 4),
  st_large_guitar: city('SM_Prop_LargeSign_Guitar_01', 4), st_large_soda: city('SM_Prop_LargeSign_Soda_01', 4), st_large_icecream: city('SM_Prop_LargeSign_Icecream_01', 4), st_large_bowling: city('SM_Prop_LargeSign_BowlingPin_01', 4),
  st_traffic_light: city('SM_Prop_TrafficLight_01', 5),
  st_trash_bag_a: 'city:SM_Prop_TrashBag_01', st_trash_bag_b: 'city:SM_Prop_TrashBag_02', st_trash_bag_c: 'city:SM_Prop_TrashBag_03', st_trashbin: 'city:SM_Prop_Trashbin_01', st_trashbin_b: 'city:SM_Prop_Trashbin_02',
  st_pole_base: 'city:SM_Prop_LightPole_Base_01', st_pole_arm: 'city:SM_Prop_LightPole_Arm_01', st_pole_lights: city('SM_Prop_LightPole_Lights_01', 5), st_pole_cross: city('SM_Prop_LightPole_CrossLights_01', 5),
  st_front_d: 'shops:SM_Bld_ShopFront_04',
  st_awning_large: 'shops:SM_Bld_Awning_Large_01',
  st_one: 'shops:SM_Sign_Number_One_01', st_two: 'shops:SM_Sign_Number_Two_01', st_three: 'shops:SM_Sign_Number_Three_01',
  st_streetlight: 'shops:SM_Prop_Streetlight_01',
  st_dumpster: 'shops:SM_Prop_Dumptser_01', st_dumpster_b: 'shops:SM_Prop_Dumptser_02', st_puddle: 'shops:SM_Prop_Water_Puddle_01', st_trash_bags: 'shops:SM_Prop_Trash_Bags_01',
  st_bollard_light: 'shops:SM_Prop_Bollard_Light_01',
  st_sign_arcade: ['shops:SM_Sign_Large_Arcade_01', { glow: [4, 4, 4] }], st_sign_game: ['shops:SM_Sign_Large_Game_01', { glow: [4, 4, 4] }],
  st_sign_rhythm: ['shops:SM_Sign_Large_Rhythm_01', { glow: [4, 4, 4] }], st_sign_zone: ['shops:SM_Sign_Large_Zone_01', { glow: [4, 4, 4] }],
  st_food_trailer: 'shops:SM_Veh_Food_Trailer_01',
  st_box_a: 'shops:SM_Prop_Warehouse_Cardboard_Box_01', st_box_b: 'shops:SM_Prop_Warehouse_Cardboard_Box_03',
  st_palm_barrier_a: 'palm:SM_Prop_Barrier_01', st_barrier_fence: 'palm:SM_Prop_Barrier_Fence_01',
  st_tube_man: 'palm:SM_Prop_Tube_Man_01', st_rubbish_pile: 'palm:SM_Prop_RubbishPile_01', st_junk_cardboard: 'palm:SM_Prop_Junk_Cardboard_01',
  st_palm_neon_i: ['palm:SM_Prop_Sign_Neon_09', { glow: [4, 4, 4] }], st_palm_neon_j: ['palm:SM_Prop_Sign_Neon_10', { glow: [4, 4, 4] }],
  st_palm_suv: 'palm:SM_Veh_Suv_01', st_palm_pickup: 'palm:SM_Veh_Pickup_01',
  st_newspaper_stand: 'palm:SM_Prop_Newspaper_Stand_01', st_pay_phone: 'palm:SM_Prop_Pay_Phone_01',
  st_palm_trash_bag: 'palm:SM_Prop_Trash_Bag_01', st_tree_cage: 'palm:SM_Prop_Tree_Cage_01',
  st_stanchion: 'night:SM_Prop_Stanchion_Gold_01', st_stanchion_rope: 'night:SM_Prop_Stanchions_Rope_01', st_triangle_flag: 'night:SM_Prop_Triangle_Flag_01', st_triangle_flag_b: 'night:SM_Prop_Triangle_Flag_02',
  st_club_awning_pole: 'night:SM_Bld_Club_Awning_Pole_01',
  st_night_pallet: 'night:SM_Prop_Pallet_01',
  st_balloon_shapes: 'casino:SM_Prop_Balloon_Shapes_01',
  st_limo: 'casino:SM_Veh_Limousine_01',
  st_build_pallet: 'build:SM_Prop_Pallet_01', st_pallet_pile: 'build:SM_Prop_PalletStack_01', st_pallet_pile_b: 'build:SM_Prop_PalletStack_02',
  st_build_crate: 'build:SM_Prop_Crate_01', st_crate_stack: 'build:SM_Prop_Crate_Stack_01',
  st_plywood: 'build:SM_Prop_Plywood_01',
  st_build_cone: 'build:SM_Prop_Cone_01', st_floodlights: 'build:SM_Prop_Floodlights_01', st_generator: 'build:SM_Prop_Generator_01',
  st_rubble_a: 'build:SM_Prop_Rubble_Concrete_01', st_rubble_b: 'build:SM_Prop_Rubble_Concrete_02', st_rubble_c: 'build:SM_Prop_Rubble_Concrete_03', st_rebar: 'build:SM_Prop_Rebar_Stack_01',
  st_tire_stack: 'build:SM_Prop_TireStack_01', st_slab: 'build:SM_Prop_Concrete_Slab_01', st_slab_pile: 'build:SM_Prop_Concrete_Slab_Pile_01',
  st_build_spotlight: 'build:SM_Prop_Spotlight_01',
  st_apoc_bag_a: 'apoc:SM_Prop_TrashBag_01',
  st_apoc_bag_b: 'apoc:SM_Prop_TrashBag_04', st_apoc_bag_c: 'apoc:SM_Prop_TrashBag_07', st_apoc_box_a: 'apoc:SM_Prop_CardboardBox_01',
  st_apoc_rubble_a: 'apoc:SM_Prop_Rubble_Concrete_01', st_rubble_frame: 'apoc:SM_Prop_Rubble_Concrete_Frame_01',
  st_apoc_cart: 'apoc:SM_Prop_ShoppingCart_01',
  st_mattress: 'military:SM_Prop_Bed_Mattress_01', st_mattress_b: 'military:SM_Prop_Bed_Mattress_02', st_mattress_big: 'military:SM_Prop_Bed_Mattress_Big_01',
  st_cannon_c: 'pirate:SM_Prop_Cannon_03',
};

const S = Math.SQRT1_2, FRONT = 45;
const WARM = [1, 0.7, 0.38], SODIUM = [1, 0.6, 0.24], MAGENTA = [1, 0.18, 0.72], CYAN = [0.15, 0.85, 1], VIOLET = [0.55, 0.3, 1], AMBER = [1, 0.62, 0.12], KEY = [1, 0.93, 0.82], RIM = [0.72, 0.84, 1], TEAL = [0.08, 0.9, 0.68];
/** A spot on the stage: metres along Party.Front and along Party.Right, as (x, z). */
export const stage = (f, r) => [S * (f + r), S * (f - r)];
const heading = (from, to) => Math.atan2(to[0] - from[0], to[1] - from[1]) * 180 / Math.PI;
const toward = (from, to) => { const d = to.map((v, i) => v - from[i]), long = Math.hypot(...d); return d.map(v => +(v / long).toFixed(4)); };

/** The podium's three steps (tops at Party.PodiumAt), the heap's ground (Party.PileAt), the cannons (Party.CannonAt), the alarm car (Party.AlarmCar). */
export const PODIUM = { front: -1.5, half: 1.12, steps: [{ right: 0, top: 1.8 }, { right: -2.3, top: 1.2 }, { right: 2.3, top: 0.75 }] };
export const CANNONS = [[0.6, -4.8], [0.6, 4.8], [3, -6.6], [3, 6.6]], ALARM_CAR = [1.5, -9.5];
export const BARRIER = { wing: 6.95, back: -3.1, front: 7, far: 12.6, gap: 3.2 }, TRUSS = { front: -4.4, half: 5.4, top: 7.8 }, ENTRANCE = -13.79, KEY_POLE = [9.5, 11], KEY_HEIGHT = 6.3;

export default function ({ place, box, sheet, glow, lamp, material, texture, level, catalog, quat }) {
  const Y = level(25), ROADBED = Y - 0.14, TOP = level(24) - SLAB - 0.05, TALL = TOP - Y;
  const random = (() => { let s = 31337; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; })();
  const any = list => list[Math.floor(random() * list.length)];
  const put = (key, x, z, yaw = 0, o = {}) => place(key, x, z, yaw, { ...o, y: Y + (o.up ?? 0) });
  /** On the stage: `yaw` 0 faces the camera's rest, 90 the picture's right. */
  const set = (key, f, r, yaw = 0, o = {}) => put(key, ...stage(f, r), FRONT + yaw, o);
  const spot = (f, r, up) => { const [x, z] = stage(f, r); return [x, Y + up, z]; };
  const beam = (from, to, tint, intensity, range, o = {}) => lamp(...from, tint, intensity, range, { dir: toward(from, to), ...o });

  material('asphalt', { texture: texture('palm', 'road_grey_01'), color: [0.3, 0.31, 0.36, 1], roughness: 0.5 });
  material('pavement', { texture: texture('palm', 'sidewalk_01'), color: [0.62, 0.62, 0.68, 1], roughness: 0.85 });
  material('pavers', { texture: texture('palm', 'bricks_03'), color: [0.5, 0.48, 0.56, 1], roughness: 0.7 });
  material('kerb', { color: [0.42, 0.42, 0.45, 1], roughness: 0.8 });
  material('paint_white', { color: [0.8, 0.8, 0.78, 1], roughness: 0.6 });
  material('paint_yellow', { color: [0.85, 0.62, 0.08, 1], roughness: 0.6 });
  material('carpet', { color: [0.55, 0.03, 0.07, 1], roughness: 0.95 });
  material('doorway_glow', { color: [1, 0.6, 0.3, 1], emissive: [2.6, 1.3, 0.5], roughness: 1 });
  material('marquee_wall', { color: [0.1, 0.085, 0.13, 1], roughness: 0.8 });
  material('steel', { color: [0.12, 0.12, 0.14, 1], roughness: 0.5, metallic: 0.8 });
  material('sodium_glow', { color: [1, 0.7, 0.3, 1], emissive: [9, 4.6, 1.2], roughness: 1 });

  // the ground: asphalt everywhere, four blocks of pavement a kerb higher, the plaza's pavers under the shaft
  sheet('asphalt', 'up', [22, ROADBED, 22], [280, 280], 'asphalt', 7);
  for (const [x0, z0, x1, z1] of [[-90, -90, ROAD.near, ROAD.near], [ROAD.far, -90, 130, ROAD.near], [-90, ROAD.far, ROAD.near, 130], [ROAD.far, ROAD.far, 130, 130]]) {
    const w = x1 - x0, d = z1 - z0, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    sheet('pavement', 'up', [cx, Y, cz], [w, d], 'pavement', 2.5);
    for (const [x, z, sx, sz] of [[x0 - 0.1, cz, 0.22, d + 0.4], [x1 + 0.1, cz, 0.22, d + 0.4], [cx, z0 - 0.1, w + 0.4, 0.22], [cx, z1 + 0.1, w + 0.4, 0.22]]) box('kerb', [x, Y - 0.07, z], [sx, 0.18, sz], 'kerb', { shadows: false });
  }
  sheet('plaza', 'up', [0, Y + 0.004, 0], [HALF * 2, HALF * 2], 'pavers', 3);

  // the two roads' paint: a double yellow line, lane dashes, the crossings and stop lines at the junction
  const MIDDLE = (ROAD.near + ROAD.far) / 2;
  for (const along of ['z', 'x']) {
    const paint = (across, t, wide, long, mat = 'paint_white') => box('road paint', along === 'z' ? [across, ROADBED + 0.008, t] : [t, ROADBED + 0.008, across], along === 'z' ? [wide, 0.012, long] : [long, 0.012, wide], mat, { shadows: false });
    for (const [from, to] of [[-90, 10.6], [33.4, 130]]) {
      for (const side of [-0.16, 0.16]) paint(MIDDLE + side, (from + to) / 2, 0.13, to - from, 'paint_yellow');
      for (let t = from + 3; t < to - 3; t += 9) for (const lane of [-3, 3]) paint(MIDDLE + lane, t, 0.13, 3);
    }
    for (const t of [13.75, 30.25]) for (let n = 0; n < 10; n++) paint(ROAD.near + 0.75 + n * 1.166, t, 0.6, 3.5);
    paint(MIDDLE + 3.1, 11.2, 5.6, 0.4); paint(MIDDLE - 3.1, 32.8, 5.6, 0.4);
  }

  // terraces of the city pack's houses: a shop, flats over it, 5 m a house along the model's +x
  const STEP = { 0: [1, 0], 90: [0, -1], 180: [-1, 0], 270: [0, 1] }, FACE = { 0: [0, 1], 90: [1, 0], 180: [0, -1], 270: [-1, 0] };
  const SHOPS = ['st_shop_a', 'st_shop_b', 'st_shop_d', 'st_shop_e', 'st_shop_f'], FLATS = ['st_apartment_a', 'st_apartment_b', 'st_apartment_c'];
  const house = (x, z, yaw, shop, floors, wide = 1) => {
    const o = wide === 1 ? {} : { scale: [wide, 1, 1] };
    put(shop, x, z, yaw, o);
    if (floors === 3) put('st_apartment_stack', x, z, yaw, { ...o, up: 3 });
    else for (let n = 0; n < floors; n++) put(any(FLATS), x, z, yaw, { ...o, up: 3 + n * 3 });
    if (floors < 4) put('st_apartment_roof', x, z, yaw, { ...o, up: 3 + Math.min(floors, 3) * 3 });
  };
  const ROOF_SIGNS = [['st_large_burger', 1.1], ['st_large_donut', 0.7], ['st_large_pizza', 0], ['st_large_soda', 2.8], ['st_large_icecream', 2.52], ['st_large_bowling', 2.58], ['st_large_coffee', 0], ['st_large_guitar', 0]];
  let signed = 0;
  const terrace = (x, z, yaw, count, spill) => {
    const [sx, sz] = STEP[yaw], [fx, fz] = FACE[yaw];
    for (let n = 0; n < count; n++) {
      const hx = x + sx * 5 * n, hz = z + sz * 5 * n, floors = any([1, 2, 2, 3, 3, 0]), mx = hx + sx * 2.5, mz = hz + sz * 2.5;
      house(hx, hz, yaw, any(SHOPS), floors);
      if (floors < 2 && n % 2 === 0) { const [sign, rise] = ROOF_SIGNS[signed++ % ROOF_SIGNS.length]; put(sign, mx - fx * 2.5, mz - fz * 2.5, yaw + 20, { up: 3 + floors * 3 + rise + 0.05 }); }
      if (spill?.[n]) lamp(mx + fx * 1.2, Y + 2.3, mz + fz * 1.2, spill[n], 1.5, 6.5, { shadows: false });
    }
    box('block', [x + sx * 2.5 * count - fx * 12, Y + 3, z + sz * 2.5 * count - fz * 12], [Math.abs(sx) * 5 * count + Math.abs(fx) * 14, 6, Math.abs(sz) * 5 * count + Math.abs(fz) * 14], 'concrete_dark', { shadows: false });
  };
  terrace(31.5, -55, 270, 14, { 9: CYAN, 10: WARM, 11: MAGENTA, 12: WARM });
  terrace(15, 31.5, 180, 14, { 1: MAGENTA, 2: WARM, 3: CYAN, 4: WARM });
  terrace(31.5, 31.5, 270, 6); terrace(66.5, 31.5, 180, 6);
  terrace(13.03, -22.5, 90, 7); terrace(-57.5, 13.03, 0, 7);

  // the building's own feet: the wings' cores, a terrace of shops and flats on each face, the entrance across the inner corner
  box('wing', [-20, Y + TALL / 2, MID], [4, TALL, SIDE], 'concrete_dark'); box('wing', [-2.5, Y + TALL / 2, -20], [31, TALL, 4], 'concrete_dark');
  box('wing band', [-15.45, Y + 12 + (TALL - 12) / 2, -2.45], [5.1, TALL - 12, 31.1], 'concrete'); box('wing band', [0.1, Y + 12 + (TALL - 12) / 2, -15.45], [26, TALL - 12, 5.1], 'concrete');
  box('entrance', [-HALF, Y + TALL / 2, -HALF], [9.19, TALL, 9.19], 'marquee_wall', { yaw: 45 });
  [[13, 'st_shop_a'], [3, 'st_shop_e'], [-2, 'st_shop_d']].forEach(([z, shop]) => house(-HALF, z, 90, shop, 3)); house(-HALF, 8, 90, 'st_shop_f', 3);
  [[-7, 'st_shop_b'], [-2, 'st_shop_e'], [3, 'st_shop_f'], [8, 'st_shop_a']].forEach(([x, shop]) => house(x, -HALF, 0, shop, 3));
  house(-22.2, HALF + 0.03, 0, 'st_shop_f', 3, 0.9); house(-17.7, HALF + 0.03, 0, 'st_shop_e', 3, 0.9);
  house(HALF + 0.03, -13.2, 90, 'st_shop_d', 3, 0.9); house(HALF + 0.03, -17.7, 90, 'st_shop_b', 3, 0.9);
  [[10.5, CYAN], [5.5, WARM], [0.5, MAGENTA], [-4.5, WARM]].forEach(([t, tint]) => { lamp(-HALF + 1.3, Y + 2.3, t, tint, 1.5, 6.5, { shadows: false }); lamp(t, Y + 2.3, -HALF + 1.3, tint === CYAN ? VIOLET : tint, 1.5, 6.5, { shadows: false }); });
  put('st_sign_arcade', -HALF + 0.3, 5.5, 90, { up: 3.2, shadows: false }); put('st_sign_zone', -HALF + 0.3, -3.6, 90, { up: 3.3, shadows: false }); put('st_palm_neon_j', -HALF + 0.3, 10.5, 90, { up: 3.2, scale: 1.4, shadows: false });
  put('st_sign_game', 5.5, -HALF + 0.3, 0, { up: 3.2, shadows: false }); put('st_sign_rhythm', -3.6, -HALF + 0.3, 0, { up: 3.7, scale: 0.8, shadows: false }); put('st_palm_neon_i', 10.5, -HALF + 0.3, 0, { up: 3.2, scale: 1.6, shadows: false });

  // the entrance: glass doors under a marquee with its bulbs, the club's signs up the wall, a red carpet out to the podium
  set('st_front_d', ENTRANCE + 0.19, -2.51); box('doorway', spot(ENTRANCE + 0.02, 0, 1.2), [2.2, 2.4, 0.06], 'doorway_glow', { yaw: FRONT, shadows: false });
  set('st_awning_large', ENTRANCE, -4.09, 0, { scale: [1.6, 1.1, 1.25] });
  for (const r of [-3.8, 3.8]) set('st_club_awning_pole', ENTRANCE + 3.9, r, 0, { scale: [1, 1.5, 1] });
  { const [x, z] = stage(ENTRANCE + 4.12, -4.1); place('light_string_b', x, z, 0, { y: Y + 3.92, rotation: quat(45), scale: [0.82, 1, 1], shadows: false }); }
  set('sign_club', ENTRANCE + 0.06, 0, 0, { up: 5.2, scale: 3, shadows: false }); set('sign_moon', ENTRANCE + 0.06, 0, 0, { up: 8.6, scale: 2.6, shadows: false });
  set('neon_a', ENTRANCE + 0.06, -3.3, 0, { up: 7.4, scale: 2.4, shadows: false }); set('neon_d', ENTRANCE + 0.06, 3.3, 0, { up: 7.4, scale: 2.6, shadows: false });
  set('neon_f', ENTRANCE + 0.06, -3.4, 0, { up: 10.6, scale: 2, shadows: false }); set('neon_g', ENTRANCE + 0.06, 3.4, 0, { up: 10.6, scale: 2, shadows: false });
  lamp(...spot(ENTRANCE + 2.2, 0, 2.9), WARM, 2.6, 8, { shadows: false });
  lamp(...spot(ENTRANCE + 1.6, 0, 6.6), MAGENTA, 2.4, 9, { shadows: false }); lamp(...spot(ENTRANCE + 1.4, -3.4, 9.2), CYAN, 1.6, 7, { shadows: false }); lamp(...spot(ENTRANCE + 1.4, 3.4, 9.2), VIOLET, 1.8, 7, { shadows: false });
  box('carpet', [...spot((ENTRANCE + TRUSS.front) / 2, 0, 0.012)], [2.4, 0.024, TRUSS.front - ENTRANCE - 0.3], 'carpet', { yaw: FRONT, shadows: false });
  box('carpet', [...spot(1, 0, 0.012)], [2.4, 0.024, 2.7], 'carpet', { yaw: FRONT, shadows: false });
  for (const r of [-1.5, 1.5]) for (let n = 0; n < 5; n++) {
    const f = ENTRANCE + 1.4 + n * 2;
    set('st_stanchion', f, r);
    if (n < 4) set('st_stanchion_rope', f, r, -90, { up: 0.97, scale: [1.54, 1, 1], shadows: false });
  }

  // the podium, of what was lying around: crates for the winner, pallets for second, a pallet and a mattress for third
  const [first, second, third] = PODIUM.steps, boards = (right, top) => { for (const side of [-0.577, 0.577]) set('st_plywood', PODIUM.front, right + side, 0, { up: top - 0.053, scale: [0.86, 0.76, 0.8] }); };
  set('st_crate_stack', PODIUM.front, first.right, 0, { scale: [1.25, (first.top - 0.053) / 1.64, 1.25] }); boards(first.right, first.top);
  set('st_pallet_pile_b', PODIUM.front, second.right, 0, { scale: [1.35, (second.top - 0.053) / 0.94, 1.37] }); boards(second.right, second.top);
  set('st_night_pallet', PODIUM.front, third.right, 0, { scale: [0.98, 1.2, 1.08] }); set('st_mattress_big', PODIUM.front, third.right, 0, { up: 0.468, scale: [1.25, (third.top - 0.468) / 0.29, 1] });
  set('st_one', PODIUM.front + 1.14, first.right, 0, { up: 0.9, scale: 9, shadows: false }); set('st_two', PODIUM.front + 1.15, second.right, 0, { up: 0.6, scale: 6.5, shadows: false }); set('st_three', PODIUM.front + 1.14, third.right, 0, { up: 0.24, scale: 2.8, shadows: false });
  set('st_pallet_pile', PODIUM.front - 2.1, -3.4, 200); set('st_build_crate', PODIUM.front - 1.6, 0.5, 12); set('st_build_crate', PODIUM.front - 1.65, -0.45, -8); set('st_build_crate', PODIUM.front - 1.62, 0.1, 30, { up: 0.82 });
  set('st_dumpster_b', PODIUM.front - 2.3, 3.5, 170); set('st_tire_stack', PODIUM.front - 1.9, 5.1, 40); set('st_trash_bags', PODIUM.front - 2.2, 1.9, 0); set('st_build_cone', PODIUM.front - 0.2, -3.9, 0); set('st_build_cone', PODIUM.front - 0.1, 3.9, 0);
  [-3, -1.75, -0.6, 0.6, 1.75, 3].forEach(r => set('floor_light', 0.0, r, 0, { up: 0.01, scale: 1.6, shadows: false }));
  lamp(...spot(0.35, second.right, 0.25), CYAN, 1.5, 3.4, { shadows: false }); lamp(...spot(0.35, first.right, 0.25), AMBER, 1.7, 3.6, { shadows: false }); lamp(...spot(0.35, third.right, 0.25), MAGENTA, 1.5, 3.4, { shadows: false });

  // the truss behind it: two towers and a beam with the stage lights, flags strung under, speakers and balloons at its feet
  for (const r of [-TRUSS.half, TRUSS.half]) {
    for (let n = 0; n < 3; n++) set('gantry', TRUSS.front, r, 0, { up: n * 2.5, pitch: -90 });
    set('gantry_end', TRUSS.front, r, 0, { up: TRUSS.top });
    const side = Math.sign(r);
    set('speaker_large', TRUSS.front + 0.5, r + side * 1.3, -side * 20, { scale: 1.9 }); set('speaker_large', TRUSS.front + 0.5, r + side * 1.3, -side * 20, { up: 2.77, scale: 1.9 }); set('speaker_large', TRUSS.front + 0.3, r + side * 2.5, -side * 30, { scale: 1.9 });
    set('st_balloon_shapes', TRUSS.front + 0.7, r - side * 0.8, side * 30, { scale: 1.3 });
  }
  for (let n = 0; n < 4; n++) set('gantry', TRUSS.front, -TRUSS.half + 0.3 + n * 2.55, 90, { up: TRUSS.top, scale: [1, 1, 1.02] });
  [-3.9, -1.3, 1.3, 3.9].forEach((r, n) => set(n % 2 ? 'stage_spot_a' : 'stage_light_b', TRUSS.front, r, 0, { up: TRUSS.top - 0.3 }));
  for (let n = 0; n < 12; n++) set(n % 2 ? 'st_triangle_flag_b' : 'st_triangle_flag', TRUSS.front + 0.32, -4.51 + n * 0.82, 0, { up: 5.6 - 0.5 * Math.sin(Math.PI * (n + 0.5) / 12), shadows: false });
  beam(spot(TRUSS.front + 0.3, -2.6, TRUSS.top - 0.6), spot(PODIUM.front + 0.4, -0.8, 2), RIM, 3.2, 13, { cone: 0.7, radius: 0.25 });
  beam(spot(TRUSS.front + 0.3, 2.6, TRUSS.top - 0.6), spot(PODIUM.front + 0.4, 0.8, 2), RIM, 3.2, 13, { cone: 0.7, radius: 0.25, shadows: false });
  beam(spot(TRUSS.front + 0.3, -TRUSS.half + 0.6, TRUSS.top - 0.5), spot(2.5, 1, 0), MAGENTA, 2.4, 17, { cone: 0.62, radius: 0.25, shadows: false });
  beam(spot(TRUSS.front + 0.3, TRUSS.half - 0.6, TRUSS.top - 0.5), spot(2.5, -1, 0), CYAN, 2.4, 17, { cone: 0.62, radius: 0.25, shadows: false });

  // the key lights: a spotlight pole out front on either side, across each other onto the podium and the heap; floodlights behind the crowd
  for (const side of [-1, 1]) {
    const foot = stage(KEY_POLE[0], side * KEY_POLE[1]), aim = spot(PODIUM.front + 0.6, -side * 0.7, 1.5), head = spot(KEY_POLE[0] - 0.25, side * (KEY_POLE[1] - 0.25), KEY_HEIGHT);
    put('st_build_spotlight', ...foot, heading(foot, [aim[0], aim[2]]));
    glow(...head, 0.3); beam(head, aim, KEY, 5, 28, { cone: 0.9, radius: 0.3 });
    const flood = stage(-4.8, side * 10.4), crowd = spot(2.5, side * 9, 1);
    put('st_floodlights', ...flood, heading(flood, [crowd[0], crowd[2]]));
    beam([flood[0], Y + 3.7, flood[1]], crowd, RIM, 2.6, 17, { cone: 0.55, radius: 0.3, shadows: false });
    put('st_generator', ...stage(-5.9, side * 9.2), side * 40);
  }

  // the heap: flattened cardboard where the losers land, soft rubbish round it and nothing tall in front
  [[3.3, -2.3, 20], [4.45, -0.8, 100], [3.35, 0.8, -15], [4.5, 2.3, 70], [3.9, -3.7, 130], [3.7, 3.7, 40], [5.3, 0.6, 5]].forEach(([f, r, yaw]) => set('st_junk_cardboard', f, r, yaw, { up: 0.004, shadows: false }));
  [[1.3, -3.4, 'st_trash_bag_c'], [0.9, -2.9, 'st_apoc_bag_a'], [1.7, -3.9, 'st_box_a'], [1.2, 3.3, 'st_apoc_bag_c'], [0.8, 3.0, 'st_trash_bags'], [1.75, 3.8, 'st_cardboard_b'], [1.9, -3.0, 'st_rubbish_pile'], [2.0, 2.9, 'st_rubbish_pile']]
    .forEach(([f, r, key], n) => set(key, f, r, n * 67));
  set('st_mattress', 4.7, -5.15, 25, { up: 0.02 }); set('st_mattress_b', 5.35, -4.75, 60, { up: 0.21, roll: 8 }); set('st_apoc_box_a', 3.9, -5.0, 10); set('st_apoc_bag_b', 5.6, -5.5, 0); set('st_cardboard_c', 4.9, -6.0, 50);
  set('st_couch', 4.6, 5.3, -110); set('st_mattress', 5.6, 4.6, -50, { up: 0.02 }); set('st_box_b', 3.7, 5.2, 30); set('st_apoc_cart', 5.9, 5.9, 140, { roll: 90, up: 0.44 }); set('st_palm_trash_bag', 5.4, 5.4, 0); set('st_cardboard_d', 3.3, 4.6, 80);
  [[6.4, -2.6], [6.9, 1.9], [5.9, 3.3], [2.6, 0.2], [7.4, -0.6], [6.2, -4.3]].forEach(([f, r], n) => set(n % 2 ? 'st_newspaper' : 'st_paper_a', f, r, n * 83, { up: 0.012, shadows: false }));

  // the confetti cannons, painted for the party, their wheels up on pallets and their barrels over the podium
  const PAINT = [[1.5, 0.45, 1.05, 1], [0.4, 1.2, 1.5, 1], [1.5, 1.15, 0.3, 1], [0.55, 1.4, 0.5, 1]];
  CANNONS.forEach(([f, r], n) => {
    const foot = stage(f, r), yaw = heading(foot, stage(PODIUM.front + 1, 0));
    put('st_cannon_c', ...foot, yaw, { up: 0.37, pitch: -22, scale: 0.72, tint: PAINT[n] });
    for (let k = 0; k < 2; k++) put('st_build_pallet', ...foot, yaw + 4 + k * 9, { up: k * 0.2, scale: [1.05, 0.9, 0.9] });
    set('st_build_cone', f + 1.1, r + Math.sign(r) * 0.9, 0);
  });

  // the crowd's barriers: a wing on either side of the podium, open where its cannon stands, and a line far out in front
  for (const side of [-1, 1]) {
    for (const [f, long] of [[BARRIER.back + 0.1, 1], [BARRIER.back + 2.6, 0.9], [BARRIER.front - 2.5, 1]]) set('st_barrier_fence', f, side * BARRIER.wing, -90, { scale: [long, 1, 1] });
    for (let n = 0; n < 2; n++) set('st_barrier_fence', BARRIER.back, side > 0 ? BARRIER.wing + n * 2.5 : -BARRIER.wing - (n + 1) * 2.5, 0);
    for (let n = 0; n < 2; n++) set('st_barrier_fence', BARRIER.far, side > 0 ? BARRIER.gap + n * 2.5 : -BARRIER.gap - (n + 1) * 2.5, 0);
    set('st_palm_barrier_a', BARRIER.far + 0.1, side * (BARRIER.gap - 0.6), side * 15); set('st_balloon_shapes', BARRIER.front + 0.3, side * (BARRIER.wing + 0.2), side * 50);
  }

  // the car whose alarm goes off, its nose to the camera, and the rest of the plaza: lamps, bollards, benches, a hot dog stand
  set('st_car_sedan', ...ALARM_CAR, 0);
  const post = catalog.lamp_post, lit = post ? post.max[1] - 0.3 : 3.9;
  for (const [x, z] of [[12.4, -10.2], [-10.2, 12.4], [-11.9, 7.6], [7.6, -11.9]]) { put('lamp_post', x, z, heading([x, z], [0, 0])); lamp(x, Y + lit, z, WARM, 1.7, 9, { shadows: false }); }
  for (const t of [-12, -9.5, -7, 0, 2.5, 7.6]) { put('st_bollard_light', 12.75, t); put('st_bollard_light', t, 12.75); }
  put('st_park_bench', 14.5, -7.6, 270); put('st_park_bench', -7.6, 14.5, 180); put('st_hotdog_stand', 14.3, -11.6, 250); put('st_planter', 14.6, -15.2, 90); put('st_planter', -15.2, 14.6, 0);
  put('st_hydrant', 15.2, 6.2); put('st_trashbin', 15.2, 0.6, 40); put('st_mailbox', 6.4, 15.1, 180); put('st_newspaper_stand', 0.6, 15.2, 180); put('st_trashbin_b', -11.2, 14.9, 0); put('st_pay_phone', -12.6, 15.2, 180);
  for (const t of [-9, -16.5, -30, -37]) { put('st_parking_meter', 15.6, t, 90); put('st_parking_meter', t, 15.6, 0); }

  // street lamps along both roads, an arm out over the kerb; the two beside the plaza cast shadows, strings of bulbs run up to them from the entrance
  const streetlight = (x, z, yaw, shadows) => {
    const [fx, fz] = FACE[yaw], head = [x + fx * 2.15, Y + 9.45, z + fz * 2.15];
    put('st_streetlight', x, z, yaw); glow(head[0], head[1] + 0.1, head[2], [0.5, 0.2, 0.5], 'sodium_glow');
    lamp(...head, SODIUM, 2.5, 21, { dir: [0, -1, 0], cone: 0.42, radius: 0.3, shadows });
    return [x, Y + 9.7, z];
  };
  const flank = [streetlight(15.45, -4, 90, true), streetlight(-4, 15.45, 0, true)];
  for (const t of [-40, -22]) { streetlight(15.45, t, 90, false); streetlight(t, 15.45, 0, false); }
  for (const t of [-49, -31, -13, 5, 40]) { streetlight(28.55, t, 270, false); streetlight(t, 28.55, 180, false); }
  for (const t of [38, 56]) { streetlight(15.45, t, 90, false); streetlight(t, 15.45, 0, false); }
  const string = (a, b, light) => {
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], flat = Math.hypot(d[0], d[2]), long = Math.hypot(flat, d[1]);
    place('light_string_b', a[0], a[2], 0, { y: a[1], rotation: quat(Math.atan2(-d[2], d[0]) * 180 / Math.PI, 0, Math.atan2(d[1], flat) * 180 / Math.PI), scale: [+(long / 10).toFixed(3), 1, 1], shadows: false });
    if (light) lamp(a[0] + d[0] * 0.45, a[1] + d[1] * 0.45 - 1, a[2] + d[2] * 0.45, WARM, 1.5, 10, { shadows: false });
  };
  const crown = spot(ENTRANCE + 0.3, 0, 12.4);
  for (const end of flank) string(crown, end, true);
  for (const r of [-TRUSS.half, TRUSS.half]) string(crown, spot(TRUSS.front, r, TRUSS.top + 0.4), false);

  // the junction: signal poles on the far corners with their arms over the road, cars at the kerbs, a taxi waiting at the far line
  for (const [x, z, yaw] of [[28.9, 11.3, 270], [11.3, 28.9, 180]]) {
    for (const part of ['st_pole_base', 'st_pole_arm', 'st_pole_lights', 'st_pole_cross']) put(part, x, z, yaw);
    const [fx, fz] = FACE[yaw];
    for (const out of [2.8, 5.6]) put('st_traffic_light', x + fx * out, z + fz * out, yaw - 90, { up: 4.15 });
  }
  [['st_car_taxi', 17.3, -8.5, 0], ['st_car_small', 17.3, -15.6, 0], ['st_car_van', 17.35, -29, 180], ['st_car_medium', 17.3, -36.5, 0], ['st_car_police', 26.7, -11.5, 180], ['st_car_muscle', 26.7, -24, 180], ['st_palm_suv', 26.65, 2.5, 180],
    ['st_palm_pickup', -15, 17.4, 90], ['st_car_medium', -22.5, 17.3, 270], ['st_car_small', -33, 17.3, 90], ['st_limo', -9.5, 26.7, 270], ['st_car_muscle', -26, 26.7, 90], ['st_car_taxi', 19.4, 36.5, 180], ['st_food_trailer', 2.8, 26.4, 90]]
    .forEach(([key, x, z, yaw]) => put(key, x, z, yaw, { up: -0.14 }));
  put('st_bus_stop', 29.9, -6, 270); put('st_bus_stop_glass', 29.9, -6, 270, { shadows: false }); put('st_phones', -6, 30.1, 180); put('st_tube_man', 30.2, 14.2, 250, { tint: [1.6, 0.3, 0.4, 1] });
  for (const t of [-39, -21, 1.5]) { put('st_tree', 29.4, t, t * 7); put('st_tree_cage', 29.4, t); put('st_tree_b', t, 29.4, t * 5); put('st_tree_cage', t, 29.4); }
  put('st_dumpster_b', -20.6, 14.2, 0); put('st_dumpster', 14.2, -20.6, 90); put('st_trash_bag_a', -19, 14.4, 30); put('st_trash_bag_b', 14.5, -19.1, 60); put('st_cardboard_a', -18.4, 14.8, 0);
  [[22.3, -7, 'st_manhole'], [19.4, 20.5, 'st_manhole_b'], [-6, 22.2, 'st_manhole'], [24.2, 44, 'st_manhole_b']].forEach(([x, z, key]) => put(key, x, z, 0, { up: -0.14, shadows: false }));
  [[18.6, 7.5, 4], [20.5, -3, 6], [8, 19, 5], [-2, 24.5, 4], [24, 23, 7]].forEach(([x, z, scale]) => put('st_puddle', x, z, scale * 31, { up: -0.134, scale, shadows: false }));

  // the shaft's mouth: the slab's broken stubs and its rebar along the two wings (the model city's table went down with it), what fell of it on the plaza
  for (const [x, z] of [[-HALF + 0.8, 5], [-HALF + 0.8, -5], [5, -HALF + 0.8], [-5, -HALF + 0.8]]) lamp(x, TOP - 0.9, z, TEAL, 1.6, 7.5, { shadows: false });
  for (const [axis, edge, inward] of [['x', -HALF, 1], ['z', -HALF, 1]]) {
    for (let t = -11.6; t < 12; t += 1.5 + random() * 1.3) {
      const reach = 0.35 + random() * 1.1, wide = 0.7 + random() * 0.9, droop = 3 + random() * 14, across = edge + inward * (reach / 2 - 0.05);
      if (axis === 'x') box('broken slab', [across, TOP - 0.22, t], [reach, 0.32, wide], 'concrete', { roll: -inward * droop });
      else box('broken slab', [t, TOP - 0.22, across], [wide, 0.32, reach], 'concrete', { pitch: inward * droop });
      if (random() < 0.45) {
        const out = edge + inward * (reach + 0.5);
        place('st_rebar', axis === 'x' ? out : t + 0.3, axis === 'x' ? t + 0.3 : out, axis === 'x' ? (inward > 0 ? 90 : 270) : (inward > 0 ? 0 : 180), { y: TOP - 0.45, pitch: 18 + random() * 30, scale: [0.55, 0.55, 0.3], shadows: false });
      }
    }
  }
  [[-9.6, -5.5, 'st_slab_pile', 30], [-7, -3.2, 'st_rubble_b', 0], [-6.4, 4.4, 'st_rubble_c', 70], [-8.6, 7.4, 'st_apoc_rubble_a', 20], [-10.6, -8.6, 'st_rubble_b', 140], [-7.6, 6.2, 'st_rubble_a', 0], [-9.4, 2.6, 'st_slab', 60],
    [-5.2, -5.6, 'st_rubble_a', 50], [-11.6, 3.4, 'st_rubble_c', 200], [-12.2, 5.4, 'st_rubble_frame', 0], [-6.6, -7.8, 'st_apoc_rubble_a', 100]].forEach(([f, r, key, yaw]) => set(key, f, r, yaw, { up: /rubble_b|rubble_c|apoc_rubble_a/.test(key) ? 0.14 : key === 'st_rubble_frame' ? 0.42 : 0 }));
}
