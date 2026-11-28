// scene-office.mjs — storey 3, the open-plan office. The play square is carpet tiles, one to a cell of the Office's
// grid (N x N cells of CELL metres, 2 m in from the building's edge), and what stands in the cells: a pillar on every
// other one, three furnishings on each of the rest of which the cell's roll shows one, and a slab of ceiling waiting
// over every cell. Each of those
// is one mesh (tools/merge-glb.mjs bakes the models of a furnishing together) with an OfficePiece. The -x wing is
// the kitchenette, the copy corner and the break area, the -z wing the lift lobby and reception, the corner between
// them a meeting room. Nothing hangs over the play square: its light comes from lamps with no fitting, 12.5 m up.
import path from 'node:path';
import { HALF, BACK, MID, WING_MID, SIDE, WING } from './scene-building.mjs';
import { mergeGlb } from './merge-glb.mjs';

export const N = 11, CELL = 2, GRID = N * CELL / 2, RAIL = 5.4, KERB = 0.25, HANDRAIL = 0.95;
/** Tops of what stands in a cell, in metres over the floor. */
export const HEIGHTS = { furnishing: 1.1, pillar: 1.1, slab: 1.3 };

const numbered = (key, name, list) => Object.fromEntries(list.map(n => [`${key}_${n}`, `office:SM_Prop_${name}_${String(n).padStart(2, '0')}`]));
const open = name => [`office:${name}`, { slots: { polygonoffice_material_glass: { drop: true } } }];
export const assets = {
  ...numbered('of_desk', 'Desk', [1, 3, 6]), ...numbered('of_chair', 'Chair', [4, 5]), of_setup_1: 'office:SM_Prop_Computer_Setup_01', of_setup_2: 'office:SM_Prop_Computer_Setup_02',
  of_monitor_crt: 'office:SM_Prop_Monitor_Crt_01',
  ...numbered('of_desklamp', 'Desklamp', [1, 2]), of_phone: 'office:SM_Prop_Phone_Desk_01', of_donuts: 'office:SM_Prop_Donut_Box_01',
  ...numbered('of_box', 'CardboardBox', [3]), of_box_stack: 'office:SM_Prop_CardboardBox_Stack_01',
  ...numbered('of_cabinets', 'Cabinets', [3]), ...numbered('of_shelf', 'Shelf', [4, 5]), of_photocopier_1: 'office:SM_Prop_Photocopier_01', of_printer: 'office:SM_Prop_Printer_01', of_shredder: 'office:SM_Prop_PaperShredder_01',
  ...numbered('of_couch', 'Couch', [1, 3, 4]), ...numbered('of_plant', 'Plant', [2, 4, 6, 12, 13, 14]), ...numbered('of_coffee_table', 'CoffeeTable', [1, 3]), ...numbered('of_rug', 'Rug', [1, 5]),
  of_vending: 'office:SM_Prop_VendingMachine_01', of_hedge: 'office:SM_Prop_Small_Hedge_01',
  of_wall: 'office:SM_Bld_Wall_Blank_01', of_wall_window_3: 'office:SM_Bld_Wall_Blank_Window_03', of_wall_door: 'office:SM_Bld_Wall_Blank_Door_01', of_wall_lift: 'office:SM_Bld_Wall_Blank_Elevator_01',
  of_lift_button: 'office:SM_Prop_Elevator_Button_01', of_door: 'office:SM_Bld_Door_01',
  of_glass: open('SM_Bld_Wall_Glass_01'), of_glass_large: open('SM_Bld_Wall_Glass_Large_01'), of_glass_door: open('SM_Bld_Wall_Glass_Door_01'),
  of_feature_wood: 'office:SM_Bld_FeatureWall_Wood_01',
  of_tube: 'office:SM_Prop_Light_Fluorescent_01', of_cable_tray: 'office:SM_Prop_CableTray_01_Long', of_duct: 'office:SM_Prop_Ducting_02_Long',
  of_water_cooler: 'office:SM_Prop_WaterCooler_01', of_coffee_machine: 'office:SM_Prop_CoffeeMachine_01', of_counter: 'office:SM_Prop_Kitchen_Counter_01', of_counter_sink: 'office:SM_Prop_Kitchen_CounterSink_Dishes_01',
  of_kitchen_cabinet: 'office:SM_Prop_Kitchen_Cabinet_01', of_fridge: 'office:SM_Prop_Fridge_01', of_microwave: 'office:SM_Prop_Microwave_01', ...numbered('of_whiteboard', 'Whiteboard', [1, 2]), ...numbered('of_clock', 'Clock', [1, 2]),
  ...numbered('of_poster', 'Poster', [1, 2, 3, 4]), of_poster_stocks: 'office:SM_Prop_Poster_Stocks_01', of_extinguisher: 'office:SM_Prop_Fire_Extinguisher_01', of_fire_alarm: 'office:SM_Prop_FireAlarm_Switch_01',
  of_sign_exit: 'office:SM_Prop_Sign_Exit_01', of_sign_kitchen: 'office:SM_Prop_Sign_Kitchen_01', of_sign_reception: 'office:SM_Prop_Sign_Receptionist_01', of_sign_stairs: 'office:SM_Prop_Sign_Stairs_01',
  of_conference_1: 'office:SM_Prop_Table_Conference_01', of_chart: 'office:SM_Prop_Presentation_Chart_01', of_bench: 'office:SM_Prop_Benchseat_01', of_trashbin: 'office:SM_Prop_Trashbin_01',
  of_rolling_tv: 'office:SM_Prop_Rolling_TV_01', of_coat_rack: 'office:SM_Prop_CoatRack_01', of_employee_wall: 'office:SM_Prop_Employee_Wall_01',
};

const FLUO = [0.93, 1, 0.94], WARM = [1, 0.74, 0.42];
const CONCRETE = 'textures/shops_polygonshops_building_concrete_01.png', HAZARD = 'textures/shops_polygonshops_ground_yellowdiagonal_01.png';
const hash = (a, b) => { let h = Math.imul(a + 1, 374761393) ^ Math.imul(b + 1, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };

export default function ({ scene, add, place, box, sheet, lamp, glow, material, texture, level, catalog, quat, root, KIT }) {
  const Y = level(3);
  if (!catalog.of_desk_1) { console.log('build: the office pack is not converted, the office is left out'); return; }

  /** A model by its bounds: (cx, cz) is the middle of its footprint (o.front: of its front face), o.up its foot over the floor. */
  const origin = (key, cx, cz, yaw, o) => {
    const a = catalog[key], s = Array.isArray(o.scale) ? o.scale : [o.scale ?? 1, o.scale ?? 1, o.scale ?? 1], turn = yaw * Math.PI / 180;
    const mx = (a.min[0] + a.max[0]) / 2 * s[0], mz = (o.front ? a.max[2] : (a.min[2] + a.max[2]) / 2) * s[2];
    return [cx - (mx * Math.cos(turn) + mz * Math.sin(turn)), (o.up ?? 0) - a.min[1] * s[1], cz - (-mx * Math.sin(turn) + mz * Math.cos(turn))];
  };
  const put = (key, cx, cz, yaw = 0, o = {}) => { if (!catalog[key]) return place(key, 0, 0); const [x, y, z] = origin(key, cx, cz, yaw, o); return place(key, x, z, yaw, { ...o, y: Y + y }); };
  /** The same, for a furnishing: metres from its cell's middle. */
  const fit = (key, cx, up, cz, yaw = 0, scale = 1, o = {}) => catalog[key] ? { glb: path.join(root, catalog[key].parts[0].glb), at: origin(key, cx, cz, yaw, { scale, up }), yaw, scale, ...o } : null;
  const mesh = (name, items) => {
    const file = `${KIT}/${name}.glb`;
    mergeGlb(path.join(root, file), name, items.filter(Boolean));
    scene.meshes.push({ name, gltf: file });
    return name;
  };

  material('office_wing', { texture: texture('shops', 'polygonshops_building_carpet_03'), color: [0.47, 0.455, 0.44, 1], roughness: 0.95 });
  material('office_marble', { texture: texture('shops', 'polygonshops_building_marble_01'), color: [0.6, 0.6, 0.59, 1], roughness: 0.3 });
  material('office_tube', { color: [0.9, 1, 0.92, 1], emissive: [5.2, 6.4, 5.4], roughness: 1 });
  material('office_amber', { color: [1, 0.6, 0.2, 1], emissive: [6, 2.6, 0.4], roughness: 1 });
  material('office_exit', { color: [0.2, 1, 0.4, 1], emissive: [0.6, 4.5, 1.4], roughness: 1 });
  material('rail', { color: [0.3, 0.33, 0.38, 1], roughness: 0.5, metallic: 0.7 });
  material('coping', { color: [0.78, 0.76, 0.7, 1], roughness: 0.6 });

  // the floor: a carpet tile a cell, one quiet tone with a thin darker seam; the wings' carpet, marble before the lifts
  const piece = [{ type: 'FloorPiece', Storey: 3 }], falls = () => piece.map(c => ({ ...c }));
  const centre = n => (n + 0.5) * CELL - GRID;
  const CARPET = [0.34, 0.41, 0.52], SEAM = CARPET.map(v => v * 0.8);
  const carpet = mesh('of_set_tile', [{ box: [CELL, 0.3, CELL], at: [0, -0.16, 0], color: SEAM, roughness: 0.96 }, { box: [CELL - 0.06, 0.02, CELL - 0.06], at: [0, -0.01, 0], color: CARPET, roughness: 0.96 }]);
  for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) add({ name: 'office floor', mesh: carpet, position: [centre(x), Y, centre(z)], rotation: quat(0), scale: [1, 1, 1], castShadows: false, components: falls() });
  sheet('office floor', 'up', [WING_MID, Y, MID], [WING, SIDE], 'office_wing', 2.5);
  sheet('office floor', 'up', [0, Y, WING_MID], [HALF * 2, WING], 'office_wing', 2.5);
  sheet('lobby floor', 'up', [-4.5, Y + 0.006, WING_MID], [10.8, WING], 'office_marble', 3);

  // between the grid and the building's old edge: on the two back sides the wings' carpet runs on to a hedge along
  // the grid's edge; on the camera's two sides there is no floor, only the kerb and handrail at the grid's edge
  const BAND = (HALF + GRID) / 2, WIDE = HALF - GRID;
  for (let t = -HALF + 1; t < GRID; t += CELL) box('office floor', [-BAND, Y - 0.15, t], [WIDE, 0.3, CELL], 'office_wing', { shadows: false, components: piece });
  for (let n = 0; n < N; n++) box('office floor', [centre(n), Y - 0.15, -BAND], [CELL, 0.3, WIDE], 'office_wing', { shadows: false, components: piece });
  const hedge = catalog.of_hedge, long = hedge ? hedge.max[0] - hedge.min[0] : 1, high = hedge ? hedge.max[1] - hedge.min[1] : 1, deep = hedge ? hedge.max[2] - hedge.min[2] : 1;
  const HEDGE = { scale: [CELL / long, 0.8 / high, 0.55 / deep], components: falls() };
  for (let n = 0; n < N; n++) { put('of_hedge', -GRID - 0.36, centre(n), 90, HEDGE); put('of_hedge', centre(n), -GRID - 0.36, 0, HEDGE); }
  put('of_hedge', -GRID - 0.36, -GRID - 0.62, 90, { ...HEDGE, scale: [1.07 / long, 0.8 / high, 0.55 / deep] });
  const parapet = mesh('of_set_parapet', [
    { box: [CELL, 1, 0.36], at: [0, KERB - 0.5, 0], color: [0.6, 0.59, 0.56], roughness: 0.6 },
    { box: [CELL, 0.06, 0.06], at: [0, HANDRAIL, 0], color: [0.2, 0.22, 0.26], roughness: 0.4, metallic: 0.8 },
    { box: [0.05, HANDRAIL - KERB, 0.05], at: [-CELL / 2, (HANDRAIL + KERB) / 2, 0], color: [0.2, 0.22, 0.26], roughness: 0.4, metallic: 0.8 },
    { box: [0.05, HANDRAIL - KERB, 0.05], at: [0, (HANDRAIL + KERB) / 2, 0], color: [0.2, 0.22, 0.26], roughness: 0.4, metallic: 0.8 },
  ]);
  for (let n = 0; n < N; n++) {
    add({ name: 'office parapet', mesh: parapet, position: [GRID + 0.18, Y, centre(n)], rotation: quat(90), scale: [1, 1, 1], castShadows: false, components: falls() });
    add({ name: 'office parapet', mesh: parapet, position: [centre(n), Y, GRID + 0.18], rotation: quat(0), scale: [1, 1, 1], castShadows: false, components: falls() });
  }
  add({ name: 'office parapet', mesh: parapet, position: [GRID + 0.18, Y, -GRID - 1], rotation: quat(90), scale: [1, 1, 1], castShadows: false, components: falls() });
  add({ name: 'office parapet', mesh: parapet, position: [-GRID - 1, Y, GRID + 0.18], rotation: quat(0), scale: [1, 1, 1], castShadows: false, components: falls() });
  box('office parapet', [GRID + 0.18, Y + KERB - 0.5, GRID + 0.18], [0.36, 1, 0.36], 'coping', { shadows: false, components: piece });
  for (let n = 0; n < 4; n++) box('corner post', [GRID + 0.2, Y - 0.75 - 13.25 / 8 - n * 13.25 / 4, GRID + 0.2], [0.8, 13.25 / 4, 0.8], 'coping', { components: piece });

  // what stands in the cells: cool concrete on a hazard stripe that no blast moves, warm wood and cardboard that one does
  const pillar = mesh('of_set_pillar', [
    { box: [1.9, 0.22, 1.9], at: [0, 0.11, 0], uri: HAZARD, tile: 0.9, color: [1, 1, 1], roughness: 0.7 },
    { box: [1.62, 0.8, 1.62], at: [0, 0.22 + 0.4, 0], uri: CONCRETE, tile: 0.4, color: [0.34, 0.34, 0.37], roughness: 0.92 },
    { box: [1.7, 0.08, 1.7], at: [0, 1.06, 0], color: [0.09, 0.092, 0.1], roughness: 0.85 }]);
  const WOOD = [1, 0.9, 0.72];
  const furnishings = [
    mesh('of_set_desk', [fit('of_desk_3', 0, 0, 0.1, 0, [0.73, 0.93, 1.25]), fit('of_monitor_crt', 0, 0.7, -0.2, 0, 0.75)]),
    mesh('of_set_boxes', [fit('of_box_stack', 0, 0, 0, 0, [1.55, 1.18, 1.5])]),
    mesh('of_set_cabinets', [-0.5, 0, 0.5].flatMap(x => [fit('of_cabinets_3', x, 0, 0.29, 0, [1, 0.9, 1], { tint: WOOD }), fit('of_cabinets_3', x, 0, -0.29, 180, [1, 0.9, 1], { tint: WOOD })])),
    mesh('of_set_shelves', [fit('of_shelf_5', 0, 0, 0.29, 0, [1.15, 0.72, 1.3]), fit('of_shelf_5', 0, 0, -0.29, 180, [1.15, 0.72, 1.3])]),
  ];
  const tile = (x, y, z, yaw, pitch, roll, size = 0.6) => ({ box: [size, 0.03, size], at: [x, y, z], yaw, pitch, roll, color: [0.86, 0.86, 0.82], roughness: 0.8 });
  const slab = mesh('of_set_slab', [
    { box: [1.7, 0.6, 1.7], at: [0, 0.3, 0], uri: CONCRETE, tile: 0.4, color: [0.3, 0.31, 0.33], roughness: 0.95 },
    { box: [1.94, 0.36, 1.94], at: [0, 0.86, 0], pitch: 9, roll: -7, uri: CONCRETE, tile: 0.4, color: [0.74, 0.75, 0.78], roughness: 0.92 },
    { box: [0.9, 0.3, 0.8], at: [-0.5, 0.2, 0.66], yaw: 25, roll: 14, uri: CONCRETE, tile: 0.4, color: [0.6, 0.61, 0.64], roughness: 0.92 },
    { box: [0.7, 0.26, 0.9], at: [0.66, 0.18, -0.5], yaw: -20, pitch: 12, uri: CONCRETE, tile: 0.4, color: [0.56, 0.57, 0.6], roughness: 0.92 },
    fit('st_rubble_b', 0.62, 0, 0.64, 30, 1.1), fit('st_rubble_b', -0.64, 0, -0.62, 200, 1.1), fit('st_rubble_a', 0.5, 1.0, -0.45, 10, 1.2),
    tile(-0.42, 1.12, 0.5, 20, 11, -5), tile(0.36, 1.05, 0.56, -30, 6, -10), tile(-0.5, 1.0, -0.3, 50, 12, -3, 0.5), tile(0.86, 0.5, 0.86, 15, 40, 20, 0.5),
    { box: [1.2, 0.07, 0.3], at: [0.15, 1.02, -0.05], yaw: 62, pitch: 8, roll: -8, color: [0.9, 0.92, 0.9], roughness: 0.6 },
    { box: [1.1, 0.03, 0.2], at: [0.15, 1.06, -0.05], yaw: 62, pitch: 8, roll: -8, color: [0.55, 0.6, 0.58], roughness: 0.3 },
  ]);
  const pieceAt = (name, x, z, meshName, yaw, shadows, component) => add({ name, mesh: meshName, position: [centre(x), Y, centre(z)], rotation: quat(yaw), scale: [1, 1, 1], castShadows: shadows, components: [{ type: 'OfficePiece', Cell: x + z * N, ...component }] });
  for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) {
    const cell = x + z * N, quarter = k => Math.floor(hash(cell, k) * 4) * 90, left = Math.floor(hash(cell, 7) * 4);
    pieceAt('office slab', x, z, slab, quarter(5), true, { Kind: 2 });
    if (x % 2 === 1 && z % 2 === 1) { pieceAt('office pillar', x, z, pillar, 0, true, { Kind: 1 }); continue; }
    furnishings.filter((_, n) => n !== left).forEach((set, k) => pieceAt('office furnishing', x, z, set, quarter(10 + k), true, { Kind: 0, From: k / 3, To: k === 2 ? 1 : (k + 1) / 3 }));
  }

  // the back walls: two rows of the pack's wall panels, windows onto the night, three lifts
  const FACE = BACK + 0.17;
  const wall = (side, panels, up) => {
    let t = BACK;
    for (const [key, long] of panels) {
      const o = { up, front: true, scale: [long / (catalog[key].max[0] - catalog[key].min[0]), 1, 1], shadows: false, tint: [0.78, 0.78, 0.8, 1] };
      if (side === 'x') put(key, FACE, t + long / 2, 90, o); else put(key, t + long / 2, FACE, 0, o);
      t += long;
    }
  };
  const W = 'of_wall', WINDOW = 'of_wall_window_3', LIFT = 'of_wall_lift';
  wall('x', [[W, 2.5], [WINDOW, 5], [W, 2.5], [WINDOW, 5], [W, 2.5], [WINDOW, 5], [W, 2.5], [WINDOW, 5], [W, 2.5], [W, 2.5]], 0);
  wall('z', [[W, 2.5], [WINDOW, 5], [W, 2.5], [W, 3.3], [LIFT, 2.8], [LIFT, 2.8], [LIFT, 2.8], [W, 2.5], ['of_wall_door', 2.5], [W, 2.5], [W, 2.5], [W, 3.3]], 0);
  for (const side of ['x', 'z']) wall(side, Array.from({ length: 14 }, () => [W, 2.5]), 3);
  const proud = (key, o) => FACE + 0.01 + (catalog[key] ? (catalog[key].max[2] - catalog[key].min[2]) * (o.scale ?? 1) / 2 : 0);
  const onX = (key, z, up, o = {}) => put(key, proud(key, o), z, 90, { up, shadows: false, ...o }), onZ = (key, x, up, o = {}) => put(key, x, proud(key, o), 0, { up, shadows: false, ...o });
  const LIFTS = [-7.3, -4.5, -1.7];
  for (const x of LIFTS) box('lift light', [x, Y + 2.72, FACE + 0.1], [0.62, 0.14, 0.05], 'office_amber', { shadows: false });
  onZ('of_lift_button', -5.9, 1.1); onZ('of_lift_button', -3.1, 1.1); put('of_door', 3.45, FACE + 0.02, 0, { shadows: false });
  onZ('of_sign_exit', 3.45, 2.3, { scale: 1.6 }); box('exit light', [3.45, Y + 2.72, FACE + 0.1], [0.7, 0.05, 0.05], 'office_exit', { shadows: false }); onZ('of_sign_stairs', 5.4, 1.7, { scale: 1.5 });
  onZ('of_clock_1', -4.5, 4, { scale: 2.4 }); onZ('of_poster_1', 0.4, 3.6, { scale: 1.6 }); onZ('of_poster_stocks', -9.6, 3.9, { scale: 2 }); onZ('of_feature_wood', 8.4, 0.1); onZ('of_sign_reception', 8.4, 2.9, { scale: 2.2 });
  onZ('of_poster_3', 11.6, 3.7, { scale: 2 }); onZ('of_poster_2', 5.9, 4.2, { scale: 1.8 }); onZ('of_fire_alarm', 1.5, 1.4, { scale: 1.3 }); onZ('of_extinguisher', 2.05, 0.5);
  onX('of_whiteboard_1', -5.75, 1.05, { scale: 1.3 }); onX('of_clock_2', 2.4, 3.9, { scale: 2.6 }); onX('of_poster_4', -8, 3.8, { scale: 2.6 }); onX('of_poster_2', -1.6, 3.9, { scale: 2 }); onX('of_poster_1', 5.4, 3.5, { scale: 1.7 });
  onX('of_sign_kitchen', 10.5, 2.5, { scale: 2.4 }); onX('of_employee_wall', 9.3, 3.5, { scale: 1.3 }); onX('of_fire_alarm', 7.6, 1.4, { scale: 1.3 }); onX('of_extinguisher', 7.2, 0.5); onX('of_sign_exit', 12.2, 2.7, { scale: 1.6 });

  // rails across the wings with the strip lights, trays and ducts along the walls
  const TOP = Y + RAIL;
  const tube = (x, z, along) => { put('of_tube', x, z, along ? 0 : 90, { up: RAIL - 0.51, shadows: false }); box('tube', [x, TOP - 0.53, z], along ? [1.7, 0.04, 0.14] : [0.14, 0.04, 1.7], 'office_tube', { shadows: false }); };
  [-18.5, -12.5, -6.5, -0.5, 5.5, 11.2].forEach((z, n) => {
    box('rail', [WING_MID, TOP + 0.05, z], [WING, 0.1, 0.1], 'rail', { shadows: false }); tube(-19.6, z, true); tube(-15.4, z, true);
    lamp(WING_MID, TOP - 0.7, z, FLUO, 1.7, 12, { shadows: n % 2 === 0, radius: 0.35 });
  });
  [-8, -2, 4, 10.4].forEach((x, n) => {
    box('rail', [x, TOP + 0.05, WING_MID], [0.1, 0.1, WING], 'rail', { shadows: false }); tube(x, -19.6, false); tube(x, -15.4, false);
    lamp(x, TOP - 0.7, WING_MID, FLUO, 1.7, 12, { shadows: n % 2 === 1, radius: 0.35 });
  });
  for (let n = 0; n < 5; n++) put('of_cable_tray', BACK + 0.75, -17.5 + n * 6.05, 90, { up: 6.1, shadows: false });
  for (let n = 0; n < 10; n++) put('of_duct', -18.6 + n * 3.08, BACK + 0.95, 0, { up: 6.05, shadows: false });

  // the play square's light: four lamps with no fitting high over it, two more raking in from the walls
  for (const [x, z] of [[-5.5, -5.5], [5.5, -5.5], [-5.5, 5.5], [5.5, 5.5]]) lamp(x, Y + 12.5, z, FLUO, 1.7, 24, { dir: [0, -1, 0], cone: 0.3, radius: 0.5 });
  lamp(BACK + 1.2, Y + 9.5, 6, FLUO, 0.9, 38, { dir: [0.85, -0.45, -0.25], cone: 0.7, radius: 0.35, shadows: false });
  lamp(6, Y + 9.5, BACK + 1.2, FLUO, 0.9, 38, { dir: [-0.25, -0.45, 0.85], cone: 0.7, radius: 0.35, shadows: false });

  // the -x wing: the kitchenette, the copy corner, the break area
  const AT = BACK + 0.75;
  put('of_fridge', AT, 12.2, 90); put('of_counter', AT, 10.95, 90); put('of_counter', AT, 9.95, 90); put('of_kitchen_cabinet', AT - 0.1, 8.95, 90); put('of_water_cooler', AT - 0.2, 7.9, 90);
  put('of_coffee_machine', AT, 10.95, 90, { up: 0.95, scale: 0.8 }); put('of_counter_sink', AT, 9.95, 90, { up: 0.95 }); put('of_microwave', AT - 0.1, 8.95, 90, { up: 1.04 }); put('of_vending', AT, 6.4, 90);
  lamp(AT + 0.9, Y + 1.5, 6.4, [0.6, 0.8, 1], 1.2, 4.5, { shadows: false });
  put('of_photocopier_1', AT, -5.75, 90); put('of_shelf_4', AT, -3.5, 90); put('of_printer', AT, -3.5, 90, { up: 1.09 }); put('of_shredder', AT - 0.2, -7, 90); put('of_box_stack', AT, -8.2, 20); put('of_box_3', AT + 0.9, -8.5, 60);
  put('of_plant_14', AT, -0.4, 0); put('of_trashbin', AT, 5.3, 90); put('of_plant_13', AT + 0.2, 3.4, 40);
  put('of_rug_5', -17.2, 1.2, 0, { shadows: false }); put('of_couch_3', -19.2, 1.2, 90); put('of_couch_1', -15.4, 2.2, 250); put('of_couch_1', -15.5, 0.1, 290); put('of_coffee_table_1', -17.3, 1.2, 90);
  put('of_donuts', -17.3, 1.2, 30, { up: 0.42 }); put('of_plant_6', -19.6, 3.6, 0); put('of_plant_4', -14.6, -1.5, 0); put('of_bench', -14.8, 8.6, 270); put('of_plant_12', -14.9, 11.4, 0); put('of_coat_rack', -20.9, -1.8, 0);
  put('of_whiteboard_2', -15.2, -6.6, 250); put('of_desk_1', -18.3, -10.6, 0); put('of_chair_5', -18.3, -9.8, 180); put('of_setup_2', -18.3, -10.7, 0, { up: 0.75 }); put('of_desklamp_1', -17.6, -10.8, 0, { up: 0.75 });
  lamp(-17.6, Y + 1.2, -10.7, WARM, 1.6, 3.5, { shadows: false });

  // the -z wing: the lift lobby, reception and its waiting corner
  put('of_plant_14', -9.3, AT, 0); put('of_plant_14', 0.35, AT, 90); put('of_trashbin', -0.2, AT + 0.1, 0); put('of_rug_1', -4.5, -17.4, 90, { shadows: false });
  put('of_bench', -8.4, -15.6, 90); put('of_bench', -0.6, -15.6, 270);
  put('of_desk_6', 8.2, -17.6, 0); put('of_chair_5', 8.4, -18.8, 0); put('of_setup_1', 7.6, -17.9, 180, { up: 0.75 }); put('of_phone', 9, -17.9, 180, { up: 0.75 }); put('of_desklamp_2', 6.9, -17.6, 200, { up: 0.93 });
  lamp(7, Y + 1.5, -17.5, WARM, 1.8, 4, { shadows: false });
  put('of_plant_12', 11.6, -20.6, 0); put('of_couch_4', 11.9, -16.4, 270); put('of_coffee_table_3', 10.4, -15.2, 0); put('of_plant_2', 12.2, -14.4, 0); put('of_rug_5', 10.9, -15.8, 0, { shadows: false });
  put('of_plant_13', 5.4, -20.8, 0);

  // the meeting room in the corner: glass walls (their frames), the long table
  const ROOM = -14.3, MIDDLE = (BACK + ROOM) / 2;
  put('of_glass_large', BACK + 2.7, ROOM, 0, { shadows: false }); put('of_glass_door', BACK + 6.45, ROOM, 0, { shadows: false });
  put('of_glass_large', ROOM, BACK + 2.7, 90, { shadows: false }); put('of_glass', ROOM, BACK + 6.45, 90, { shadows: false });
  put('of_conference_1', MIDDLE, MIDDLE, 90); put('of_rolling_tv', BACK + 1.2, BACK + 1.2, 45); put('of_chart', -15.4, BACK + 1.1, -20); put('of_plant_6', BACK + 1, -15.2, 0);
  for (const z of [-19.6, -18.15, -16.7]) { put('of_chair_4', MIDDLE - 1.45, z, 90); put('of_chair_4', MIDDLE + 1.45, z, 270); }
  put('of_chair_4', MIDDLE, MIDDLE - 2.5, 0); put('of_chair_4', MIDDLE, MIDDLE + 2.5, 180);
  lamp(MIDDLE, Y + 3.2, MIDDLE, WARM, 1.5, 7, { shadows: false });
}
