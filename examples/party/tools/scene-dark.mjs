// scene-dark.mjs — storey 4, the server floor after a power cut. The play square is a raised-access floor, a tile to
// a cell of Dark's grid (N x N cells of CELL metres), and a rack unit on every cell where Dark.Rack says so: four
// cabinets under a length of cable ladder, baked into one mesh (tools/merge-glb.mjs), fronts and status lights to +z,
// where the camera stands. The -x wing is the power room (the tripped breaker), the air handling and the spares,
// the -z wing the lift lobby, the emergency exit and the fire suppression, the corner between them the control room.
// Over the play square hang nine fittings on wires, end on to the camera. No lamp here is lit in play: the emergency lights
// (EMERGENCY) are on circuit 1 and the mains on circuit 2 of SyntyLamp, dead until SyntyLights.Feed gives them power.
import path from 'node:path';
import { HALF, BACK, MID, WING_MID, SIDE, WING } from './scene-building.mjs';
import { mergeGlb } from './merge-glb.mjs';

export const N = 13, CELL = 2, RACK_HEIGHT = 2, LADDER = RACK_HEIGHT + 0.25, RAIL = 5.4, KERB = 0.25, HANDRAIL = 0.95;
/** Dark.Rack, to the letter. */
export function rack(x, z) {
  if (x <= 0 || z <= 0 || x >= N - 1 || z >= N - 1 || (z & 1) === 0) return false;
  if (x === (N >> 1) || (Math.abs(x - (N >> 1)) <= 1 && Math.abs(z - (N >> 1)) <= 1)) return false;
  const row = z >> 1, left = 1 + (row * 3 + 1) % 4, right = N - 2 - (row * 5 + 2) % 4;
  return x !== left && x !== right;
}
export const centre = n => (n + 0.5) * CELL - HALF;
/** The nine fittings over the play square, a dead strip light and an emergency lamp each, at DarkFx.FitAt: hung FIT.height up from wires at FIT.wire. */
export const FIT = { spacing: 8, height: 3.4, wire: RAIL + 0.05, lamp: 1.15 };
export const FITTINGS = Array.from({ length: 9 }, (_, i) => [(i % 3 - 1) * FIT.spacing, (Math.floor(i / 3) - 1) * FIT.spacing]);
/** The emergency lights' bulbs, [x, metres over the storey's floor, z]: the nine fittings' (in FitAt's order), two on the columns of the open sides, six on the back walls. */
export const EMERGENCY = [
  ...FITTINGS.map(([x, z]) => [x, FIT.height + 0.05, z + FIT.lamp]),
  [12.5, 3.45, -12.95], [-12.95, 3.45, 12.5],
  [BACK + 0.5, 3.45, -8], [BACK + 0.5, 3.45, 3.4], [BACK + 0.5, 3.45, 11], [-12.4, 3.45, BACK + 0.5], [2.6, 3.45, BACK + 0.5], [11, 3.45, BACK + 0.5],
];
/** The tripped breaker cabinet's open front, the dead indicators over the three lifts, the exit sign: [x, up, z]. */
export const TRIPPED = [BACK + 1.3, 1.35, -5.5], LIFT_INDICATORS = [-7.3, -4.5, -1.7].map(x => [x, 2.72, BACK + 0.3]), EXIT_SIGN = [3.45, 2.5, BACK + 0.12];
/** The status lights' materials inside the rack meshes, and where they sit in a rack: metres from its cell's middle. */
export const LED = {
  green: { name: 'dark_led_green', color: [0.2, 1, 0.4], emissive: [0.5, 7, 1.6] },
  amber: { name: 'dark_led_amber', color: [1, 0.6, 0.1], emissive: [8, 3.4, 0.3] },
  red: { name: 'dark_led_red', color: [1, 0.1, 0.05], emissive: [9, 0.5, 0.3] },
};
export const LED_FRONT = 0.97, LED_TOP = RACK_HEIGHT + 0.02;

const office = name => 'office:SM_' + name, dead = { color: [0.012, 0.014, 0.018, 1], roughness: 0.12 }, unlit = { glow: [0, 0, 0] };
const screens = name => [office(name), { slots: Object.fromEntries([1, 2, 3, 4, 5].map(n => ['polygonoffice_material_screen_0' + n, dead])) }];
export const assets = {
  dk_cabinet_1: office('Prop_Server_Cabinet_01'), dk_cabinet_2: office('Prop_Server_Cabinet_02'), dk_cabinet_3: office('Prop_Server_Cabinet_03'),
  dk_cabinet_1_full: office('Prop_Server_Cabinet_01_Full'), dk_cabinet_2_full: office('Prop_Server_Cabinet_02_Full'), dk_cabinet_3_full: office('Prop_Server_Cabinet_03_Full'),
  dk_node_1: office('Prop_Server_Node_01'), dk_node_2: office('Prop_Server_Node_02'), dk_node_3: office('Prop_Server_Node_03'),
  dk_netcable_1: office('Prop_NetCable_01'), dk_netcable_2: office('Prop_NetCable_02'), dk_netcable_3: office('Prop_NetCable_03'),
  dk_powerbox_1: office('Prop_Powerbox_01'), dk_powerbox_2: office('Prop_PowerBox_02'), dk_wall_electronics: office('Prop_Wall_Electronics_01'),
  dk_airvent_1: office('Prop_AirVent_01'), dk_airvent_2: office('Prop_AirVent_02'), dk_airvent_wall: office('Prop_AirVent_Wall_01'),
  dk_tray_end_1: office('Prop_CableTray_01_Cable_End_01'), dk_tray_short: office('Prop_CableTray_01_Short'),
  dk_monitor_double: screens('Prop_Computer_Monitor_Double_01'), dk_monitor_triple: screens('Prop_Computer_Monitor_Triple_01'), dk_tower: office('Prop_Computer_Tower_Modern_01'), dk_keyboard: office('Prop_Computer_Keyboard_01'),
  dk_tv_wall: screens('Prop_TV_Wall_01'), dk_axe: office('Prop_Emergency_Axe_01'), dk_out_of_order: office('Prop_Sign_OutofOrder_01'),
  dk_cage_lamp: ['shops:SM_Prop_Lighting_Ceiling_Cage_01', unlit], dk_alarm_bell: ['shops:SM_Prop_FireAlarmBell_01', unlit], dk_lift_arrows: ['shops:SM_Prop_Elevator_Arrows_01', unlit],
  dk_sign_electric: ['palm:SM_Sign_Electric_01', unlit], dk_sign_warn: ['palm:SM_Sign_Warning_01', unlit],
  dk_powerboxes_1: ['palm:SM_Prop_PowerBoxes_01', unlit], dk_powerboxes_2: ['palm:SM_Prop_PowerBoxes_02', unlit], dk_powerboxes_3: ['palm:SM_Prop_PowerBoxes_03', unlit],
  dk_powercable_1: ['build:SM_Prop_Powercable_01', unlit], dk_powercable_2: ['build:SM_Prop_Powercable_02', unlit],
  dk_generator_large: ['build:SM_Prop_Generator_Large_01', unlit], dk_wirespool: ['build:SM_Prop_Wirespool_Small_01', unlit], dk_build_powerboxes: ['build:SM_Prop_PowerBoxes_01', unlit],
  dk_cylinder_1: 'scifi:SM_Prop_Cylinder_01', dk_control_1: 'scifi:SM_Prop_ControlPanel_01', dk_control_2: 'scifi:SM_Prop_ControlPanel_02',
  dk_ac_unit_1: 'scifi:SM_Prop_AirConditioningUnit_01', dk_ac_unit_2: 'scifi:SM_Prop_AirConditioningUnit_02', dk_ac_grid: 'scifi:SM_Prop_AirConditioningGrid_01',
  dk_wall_tech_1: 'scifi:SM_Prop_WallAttach_Electronics_01', dk_wall_tech_4: 'scifi:SM_Prop_WallAttach_Electronics_04', dk_wall_tech_5: 'scifi:SM_Prop_WallAttach_Electronics_05', dk_wall_vent: 'scifi:SM_Prop_WallAttach_Vent_01',
};
export const packs = ({ downloads }) => ({
  scifi: { dir: path.join(downloads, 'POLYGON_SciFi_City_SourceFiles_v5', 'Source_Files'), fbx: 'FBX', lists: ['MaterialList_PolygonSciFiCity.txt'], prefix: 'scifi_' },
});

const EMERGENCY_RED = [1, 0.1, 0.06], FLUO = [0.93, 1, 0.94];
const TILE = 'textures/shops_polygonshops_building_tile_01.png', RIBS = 'textures/shops_polygonshops_building_mat_01.png', HAZARD = 'textures/shops_polygonshops_ground_yellowdiagonal_01.png';
const hash = (a, b) => { let h = Math.imul(a + 1, 374761393) ^ Math.imul(b + 1, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };

export default function ({ scene, add, place, box, sheet, lamp, material, texture, level, catalog, quat, root, KIT }) {
  const Y = level(4);
  if (!catalog.dk_cabinet_2_full) { console.log('build: the server cabinets are not converted, the server floor is left out'); return; }

  /** A model by its bounds: (cx, cz) is the middle of its footprint, o.up its foot over the floor. */
  const origin = (key, cx, cz, yaw, o) => {
    const a = catalog[key], s = Array.isArray(o.scale) ? o.scale : [o.scale ?? 1, o.scale ?? 1, o.scale ?? 1], turn = yaw * Math.PI / 180;
    const mx = (a.min[0] + a.max[0]) / 2 * s[0], mz = (a.min[2] + a.max[2]) / 2 * s[2];
    return [cx - (mx * Math.cos(turn) + mz * Math.sin(turn)), (o.up ?? 0) - a.min[1] * s[1], cz - (-mx * Math.sin(turn) + mz * Math.cos(turn))];
  };
  const put = (key, cx, cz, yaw = 0, o = {}) => { if (!catalog[key]) return place(key, 0, 0); const [x, y, z] = origin(key, cx, cz, yaw, o); return place(key, x, z, yaw, { ...o, y: Y + y }); };
  /** The same inside a baked mesh: metres from its middle. */
  const fit = (key, cx, up, cz, yaw = 0, scale = 1, o = {}) => catalog[key] ? { glb: path.join(root, catalog[key].parts[0].glb), at: origin(key, cx, cz, yaw, { scale, up }), yaw, scale, ...o } : null;
  const mesh = (name, items) => {
    const file = `${KIT}/${name}.glb`;
    mergeGlb(path.join(root, file), name, items.filter(Boolean));
    scene.meshes.push({ name, gltf: file });
    return name;
  };
  const piece = [{ type: 'FloorPiece', Storey: 4 }], falls = () => piece.map(c => ({ ...c }));
  const baked = (name, meshName, x, z, yaw = 0, shadows = false) => add({ name, mesh: meshName, position: [x, Y, z], rotation: quat(yaw), scale: [1, 1, 1], castShadows: shadows, components: falls() });

  texture('shops', 'polygonshops_building_tile_01'); texture('shops', 'polygonshops_building_mat_01'); texture('shops', 'polygonshops_ground_yellowdiagonal_01');
  material('dark_wing', { texture: texture('shops', 'polygonshops_building_tile_04'), color: [0.78, 0.8, 0.86, 1], roughness: 0.5 });
  material('dark_mat', { texture: texture('shops', 'polygonshops_building_mat_01'), color: [0.7, 0.72, 0.78, 1], roughness: 0.6 });
  material('dark_wall', { texture: texture('shops', 'polygonshops_building_concrete_blocks_01'), color: [0.4, 0.46, 0.45, 1], roughness: 0.9 });
  material('dark_dado', { texture: texture('shops', 'polygonshops_building_concrete_blocks_01'), color: [0.16, 0.2, 0.22, 1], roughness: 0.8 });
  material('dark_hazard', { texture: texture('shops', 'polygonshops_ground_yellowdiagonal_01'), color: [1, 1, 1, 1], roughness: 0.6 });
  material('dark_pit', { color: [0.012, 0.012, 0.014, 1], roughness: 1 });
  material('dark_steel', { color: [0.2, 0.21, 0.24, 1], roughness: 0.45, metallic: 0.7 });
  material('dark_plate', { color: [0.5, 0.53, 0.58, 1], roughness: 0.4, metallic: 0.3 });
  material('dark_tube', { color: [0.5, 0.52, 0.5, 1], roughness: 0.5 });
  material('dark_red', { color: [0.6, 0.06, 0.05, 1], roughness: 0.45 });
  material('dark_door', { color: [0.2, 0.36, 0.24, 1], roughness: 0.5, metallic: 0.3 });
  material('dark_exit', { color: [0.2, 1, 0.4, 1], emissive: [0.15, 1.1, 0.35], roughness: 1 });
  material('dark_pilot', { color: [1, 0.1, 0.05, 1], emissive: [5, 0.3, 0.2], roughness: 1 });
  material('rail', { color: [0.3, 0.33, 0.38, 1], roughness: 0.5, metallic: 0.7 });

  // the raised floor: a tile a cell (three plates across), vent plates in the aisles, the crossing's hazard square and its bolt
  const TONES = [[0.56, 0.6, 0.67], [0.5, 0.54, 0.61]], SEAM = [0.09, 0.095, 0.11], YELLOW = [0.85, 0.62, 0.08];
  const slab = tone => [{ box: [CELL, 0.3, CELL], at: [0, -0.16, 0], color: SEAM, roughness: 0.9 }, { box: [CELL - 0.03, 0.02, CELL - 0.03], at: [0, -0.01, 0], uri: TILE, tile: 0.75, color: tone, roughness: 0.32 }];
  const vent = (x, z) => ({ box: [0.6, 0.012, 0.6], at: [x, 0.004, z], uri: RIBS, tile: 2.5, color: [0.6, 0.63, 0.7], roughness: 0.55, metallic: 0.1 });
  const plain = TONES.map((tone, n) => mesh('dk_set_tile_' + n, slab(tone)));
  const vented = [mesh('dk_set_tile_vent_a', [...slab(TONES[0]), vent(0, 0.667), vent(0.667, 0.667)]), mesh('dk_set_tile_vent_b', [...slab(TONES[1]), vent(-0.667, 0), vent(0, 0)])];
  const M = N >> 1;
  const crossing = (i, j) => mesh(`dk_set_tile_cross_${i + 1}${j + 1}`, [...slab(TONES[1]),
    ...(i ? [{ box: [0.3, 0.012, CELL - 0.03], at: [i * 0.83, 0.004, 0], uri: HAZARD, tile: 1.1, color: [1, 1, 1], roughness: 0.6 }] : []),
    ...(j ? [{ box: [CELL - 0.03, 0.012, 0.3], at: [0, 0.006, j * 0.83], uri: HAZARD, tile: 1.1, color: [1, 1, 1], roughness: 0.6 }] : []),
    ...(!i && !j ? [{ box: [1.25, 0.012, 1.25], at: [0, 0.004, 0], yaw: 45, color: YELLOW, roughness: 0.6 }, { box: [0.95, 0.012, 0.95], at: [0, 0.008, 0], yaw: 45, color: [0.07, 0.075, 0.09], roughness: 0.6 },
      ...[[0.09, -0.2, 0.15, 0.5], [0, 0, 0.5, 0.13], [-0.09, 0.2, 0.15, 0.5]].map(([u, v, wide, long]) => ({ box: [wide, 0.012, long], at: [u, 0.012, v], yaw: 24, color: YELLOW, roughness: 0.6 }))] : [])]);
  // a row's letter (A the farthest, F the nearest) painted at both its ends, in seven strokes
  const STROKES = { a: [0, -0.5, 1], b: [0.27, -0.25, 0], c: [0.27, 0.25, 0], d: [0, 0.5, 1], e: [-0.27, 0.25, 0], f: [-0.27, -0.25, 0], g: [0, 0, 1] }, LETTERS = ['abcefg', 'cdefg', 'adef', 'bcdeg', 'adefg', 'aefg'];
  const lettered = LETTERS.map((strokes, row) => mesh('dk_set_tile_row_' + 'abcdef'[row], [...slab(TONES[0]),
    ...[...strokes].map(s => STROKES[s]).map(([x, z, flat]) => ({ box: flat ? [0.66, 0.012, 0.13] : [0.13, 0.012, 0.62], at: [x, 0.004, z], color: YELLOW, roughness: 0.6 }))]));
  for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) {
    const near = Math.abs(x - M) <= 1 && Math.abs(z - M) <= 1, airy = !rack(x, z) && z % 2 === 0 && hash(x, z) < 0.22, end = (x === 0 || x === N - 1) && z % 2 === 1;
    baked('server floor', near ? crossing(x - M, z - M) : end ? lettered[z >> 1] : airy ? vented[(x + z) & 1] : plain[(x * 7 + z * 13) % 5 < 2 ? 1 : 0], centre(x), centre(z), airy ? Math.floor(hash(z, x) * 4) * 90 : 0);
  }

  // the wings: darker plates, a hazard line where the play square ends, a rubber mat before the lifts, tiles lifted over the cables
  sheet('server wing', 'up', [WING_MID, Y, MID], [WING, SIDE], 'dark_wing', 1.334);
  sheet('server wing', 'up', [0, Y, WING_MID], [HALF * 2, WING], 'dark_wing', 1.334);
  sheet('edge line', 'up', [-HALF - 0.2, Y + 0.005, 0], [0.4, HALF * 2], 'dark_hazard', 1.2);
  sheet('edge line', 'up', [-0.2, Y + 0.005, -HALF - 0.2], [HALF * 2 + 0.4, 0.4], 'dark_hazard', 1.2);
  sheet('lobby mat', 'up', [-4.5, Y + 0.006, BACK + 1.7], [8.4, 2.6], 'dark_mat', 1.5);
  const pit = (x, z, yaw, cone = true) => {
    const turn = yaw * Math.PI / 180, at = (dx, dz) => [x + dx * Math.cos(turn) + dz * Math.sin(turn), z - dx * Math.sin(turn) + dz * Math.cos(turn)];
    sheet('floor pit', 'up', [x, Y + 0.007, z], [1.334, 0.667], 'dark_pit', 1, { yaw });
    put('dk_netcable_2', ...at(-0.32, 0), yaw + 20, { up: 0.008, shadows: false }); put('dk_powercable_1', ...at(0.3, 0.02), yaw + 70, { up: 0.008, scale: 0.85, shadows: false }); put('dk_netcable_3', ...at(0.72, -0.5), yaw, { up: 0, shadows: false });
    const [lx, lz] = at(-0.3, 0.62), [fx, fz] = at(0.75, 0.72);
    box('lifted tile', [lx, Y + 0.3, lz], [0.66, 0.035, 0.66], 'dark_plate', { yaw, pitch: -64 }); box('lifted tile', [fx, Y + 0.04, fz], [0.66, 0.035, 0.66], 'dark_plate', { yaw: yaw + 24, roll: 4 });
    if (cone) put('st_build_cone', ...at(-1.05, -0.3), 0);
  };
  pit(BACK + 1.1, -1.4, 90); pit(-15.6, 8.2, 0); pit(1.2, BACK + 1.05, 0); pit(9.4, -15.2, 90, false); pit(BACK + 1.1, -11.6, 90, false);

  // the play square's open sides: a steel kerb with its hazard stripe and a yellow handrail, the corner post down to the arcade
  const RAILING = { color: YELLOW, roughness: 0.45, metallic: 0.2 };
  const parapet = mesh('dk_set_parapet', [
    { box: [CELL, 1, 0.36], at: [0, KERB - 0.5, 0], color: [0.2, 0.21, 0.24], roughness: 0.5, metallic: 0.6 },
    { box: [CELL, 0.02, 0.36], at: [0, KERB + 0.008, 0], uri: HAZARD, tile: 1.1, color: [1, 1, 1], roughness: 0.6 },
    { box: [CELL, 0.06, 0.06], at: [0, HANDRAIL, 0], ...RAILING }, { box: [CELL, 0.04, 0.04], at: [0, (HANDRAIL + KERB) / 2 + 0.03, 0], ...RAILING },
    { box: [0.05, HANDRAIL - KERB, 0.05], at: [-CELL / 2, (HANDRAIL + KERB) / 2, 0], ...RAILING }, { box: [0.05, HANDRAIL - KERB, 0.05], at: [0, (HANDRAIL + KERB) / 2, 0], ...RAILING },
  ]);
  for (let n = 0; n < N; n++) { baked('server parapet', parapet, HALF + 0.18, centre(n), 90); baked('server parapet', parapet, centre(n), HALF + 0.18, 0); }
  box('server parapet', [HALF + 0.18, Y + KERB - 0.5, HALF + 0.18], [0.36, 1, 0.36], 'dark_steel', { shadows: false, components: piece });
  for (let n = 0; n < 4; n++) box('corner post', [HALF + 0.2, Y - 0.75 - 13.25 / 8 - n * 13.25 / 4, HALF + 0.2], [0.8, 13.25 / 4, 0.8], 'dark_steel', { components: piece });

  // the racks: two cabinets abreast with their fronts to +z and two behind them, a length of cable ladder over, status
  // lights on the fronts and the top's lip; four kinds, picked by the cell
  const H = RACK_HEIGHT, CAB = [0.95 / 0.94, H / 2.03, 0.95], AT = 0.475;
  const light = (kind, x, y, z, size = [0.055, 0.04, 0.02]) => ({ box: size, at: [x, y, z], color: LED[kind].color, emissive: LED[kind].emissive, roughness: 1, name: LED[kind].name });
  const kindOf = roll => roll < 0.62 ? 'green' : roll < 0.9 ? 'amber' : 'red';
  const lights = (seed, side, rows, share) => Array.from({ length: rows }, (_, n) => n).filter(n => hash(seed * 31 + n, side + 5) < share)
    .map(n => light(kindOf(hash(seed * 17 + n, side + 9)), side * AT + 0.33, 0.24 + n * (H - 0.5) / (rows - 1), LED_FRONT));
  const lip = (seed, kinds) => kinds.map((kind, n) => light(kind, -0.72 + n * 0.16 + (n > 2 ? 0.86 : 0), LED_TOP, 0.84, [0.06, 0.03, 0.06]));
  const door = side => [{ box: [0.86, H - 0.14, 0.03], at: [side * AT, H / 2 + 0.02, 0.965], uri: RIBS, tile: 3, color: [3.3, 3.45, 3.8], roughness: 0.45, metallic: 0.3 },
    { box: [0.035, 0.34, 0.04], at: [side * AT + 0.34, 1.12, 0.99], color: [0.75, 0.77, 0.8], roughness: 0.3, metallic: 0.8 }];
  const WIRES = [[0.08, 0.2, 0.75], [0.85, 0.6, 0.08], [0.03, 0.03, 0.035], [0.7, 0.1, 0.08], [0.75, 0.75, 0.78]];
  const ladder = seed => [
    ...[-0.22, 0.22].map(z => ({ box: [CELL, 0.05, 0.03], at: [0, LADDER, z], color: [0.5, 0.52, 0.56], roughness: 0.4, metallic: 0.8 })),
    ...[-0.75, -0.25, 0.25, 0.75].map(x => ({ box: [0.03, 0.03, 0.44], at: [x, LADDER, 0], color: [0.5, 0.52, 0.56], roughness: 0.4, metallic: 0.8 })),
    ...[-0.7, 0.7].map(x => ({ box: [0.03, LADDER - H, 0.03], at: [x, (LADDER + H) / 2, 0.22], color: [0.3, 0.31, 0.34], roughness: 0.5, metallic: 0.8 })),
    ...[-0.12, 0, 0.12].map((z, n) => ({ box: [CELL, 0.05, 0.08], at: [0, LADDER + 0.05, z], color: WIRES[(seed + n) % WIRES.length], roughness: 0.7 })),
    ...[-0.45, 0.5].map((x, n) => ({ box: [0.035, LADDER - H + 0.05, 0.035], at: [x, (LADDER + H) / 2 + 0.02, -0.12 + n * 0.12], color: WIRES[(seed + n) % WIRES.length], roughness: 0.7 })),
  ];
  const cabinet = (key, side, row, tint) => fit(key, side * AT, 0, row * AT, 0, CAB, { tint });
  const nodes = side => [0.14, 0.52, 1.28].map((up, n) => fit(n === 1 ? 'dk_node_2' : 'dk_node_1', side * AT, up * H / 2.03, AT + 0.1, 0, [1, 1, 1]));
  const GREY = [0.72, 0.75, 0.82], STEEL = [0.5, 0.53, 0.6], BLACK = [0.27, 0.29, 0.34], PALE = [0.86, 0.86, 0.88];
  const racks = [
    mesh('dk_set_rack_a', [cabinet('dk_cabinet_2_full', -1, 1, GREY), cabinet('dk_cabinet_2_full', 1, 1, GREY), cabinet('dk_cabinet_2', -1, -1, GREY), cabinet('dk_cabinet_2', 1, -1, GREY),
      ...lights(1, -1, 13, 0.75), ...lights(2, 1, 13, 0.6), ...lip(1, ['green', 'green', 'amber', 'green']), ...ladder(0)]),
    mesh('dk_set_rack_b', [cabinet('dk_cabinet_1_full', -1, 1, STEEL), cabinet('dk_cabinet_2_full', 1, 1, STEEL), cabinet('dk_cabinet_2', -1, -1, STEEL), cabinet('dk_cabinet_2', 1, -1, STEEL),
      ...door(1), ...lights(3, -1, 8, 0.8), ...lip(2, ['amber', 'green', 'green', 'red']), ...ladder(1)]),
    mesh('dk_set_rack_c', [cabinet('dk_cabinet_2', -1, 1, BLACK), cabinet('dk_cabinet_2', 1, 1, BLACK), cabinet('dk_cabinet_2', -1, -1, BLACK), cabinet('dk_cabinet_2', 1, -1, BLACK),
      ...door(-1), ...door(1), ...lip(3, ['green', 'amber', 'amber', 'green']), light('green', -AT + 0.3, H - 0.1, 0.99), light('amber', AT + 0.3, H - 0.1, 0.99), light('green', AT + 0.2, H - 0.1, 0.99), ...ladder(2)]),
    mesh('dk_set_rack_d', [cabinet('dk_cabinet_2', -1, 1, PALE), cabinet('dk_cabinet_1_full', 1, 1, PALE), cabinet('dk_cabinet_2', -1, -1, PALE), cabinet('dk_cabinet_2', 1, -1, PALE),
      ...nodes(-1), fit('dk_netcable_3', -AT, 0.9 * H / 2.03, AT + 0.2, 40, 1.2), ...lights(4, 1, 8, 0.7), light('red', -AT + 0.3, 0.2 * H / 2.03 + 0.1, LED_FRONT), light('green', -AT + 0.3, 1.34 * H / 2.03 + 0.1, LED_FRONT),
      ...lip(4, ['red', 'green', 'green', 'green']), ...ladder(3)]),
  ];
  let count = 0;
  for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) {
    if (!rack(x, z)) continue;
    const roll = hash(x * 3 + 1, z * 5 + 2), kind = roll < 0.34 ? 0 : roll < 0.6 ? 1 : roll < 0.82 ? 2 : 3;
    baked('server rack', racks[kind], centre(x), centre(z), 0, true); count++;
    // a row's ends: the ladder's cables come down the side, a coil on the floor
    for (const side of [-1, 1]) {
      if (rack(x + side, z) || hash(x + side, z + 40) > 0.6) continue;
      put('dk_tray_end_1', centre(x) + side * 1.02, centre(z) + 0.1, 90 * side, { up: LADDER - 1.05, shadows: false, components: falls() });
      if (hash(x + side, z + 60) < 0.6) put(hash(x, z + 70) < 0.5 ? 'dk_netcable_2' : 'dk_netcable_3', centre(x) + side * 1.28, centre(z) + 0.5, hash(x, z) * 360, { up: 0, shadows: false, components: falls() });
    }
  }
  console.log(`scene-dark: ${count} racks`);

  // the back walls: painted block with a dark dado, the lifts let into the -z wall
  const FACE = BACK + 0.03, LIFT = { from: -8.7, to: -0.3 };
  sheet('server wall', '+x', [BACK + 0.02, Y + 3, MID], [SIDE, 6], 'dark_wall', 3);
  sheet('server dado', '+x', [BACK + 0.025, Y + 0.55, MID], [SIDE, 1.1], 'dark_dado', 3);
  sheet('server wall', '+z', [MID, Y + 4.5, BACK + 0.02], [SIDE, 3], 'dark_wall', 3);
  for (const [from, to] of [[BACK, LIFT.from], [LIFT.to, HALF]]) {
    sheet('server wall', '+z', [(from + to) / 2, Y + 1.5, BACK + 0.02], [+(to - from).toFixed(2), 3], 'dark_wall', 3);
    sheet('server dado', '+z', [(from + to) / 2, Y + 0.55, BACK + 0.025], [+(to - from).toFixed(2), 1.1], 'dark_dado', 3);
  }
  const depth = (key, o) => catalog[key] ? (catalog[key].max[2] - catalog[key].min[2]) * (Array.isArray(o.scale) ? o.scale[2] : o.scale ?? 1) : 0;
  const onX = (key, z, up, o = {}) => put(key, FACE + 0.01 + depth(key, o) / 2, z, 90, { up, shadows: false, ...o }), onZ = (key, x, up, o = {}) => put(key, x, FACE + 0.01 + depth(key, o) / 2, 0, { up, shadows: false, ...o });
  const PANEL = { tint: [0.42, 0.46, 0.48, 1], shadows: false };
  [-7.3, -4.5, -1.7].forEach(x => { const a = catalog.of_wall_lift; if (a) place('of_wall_lift', x - (a.min[0] + a.max[0]) / 2, BACK + 0.17 - a.max[2], 0, { ...PANEL, y: Y }); });
  for (const [x, up, z] of LIFT_INDICATORS) { box('lift indicator', [x, Y + up, z], [0.62, 0.14, 0.05], 'dark_pit', { shadows: false }); put('dk_lift_arrows', x, z + 0.07, 0, { up: up + 0.16, shadows: false }); }
  put('of_lift_button', -5.9, BACK + 0.22, 0, { up: 1.1, shadows: false }); put('of_lift_button', -3.1, BACK + 0.22, 0, { up: 1.1, shadows: false }); put('dk_out_of_order', -4.5, BACK + 0.2, 0, { up: 1.5, scale: 1.4, shadows: false });

  // the -z wall beside the lifts: the emergency exit under its sign, the fire suppression's cylinders, vents
  put('of_door', 3.45, FACE + 0.06, 0, { shadows: false }); onZ('of_sign_exit', EXIT_SIGN[0], 2.25, { scale: 1.6 }); box('exit light', [EXIT_SIGN[0], Y + EXIT_SIGN[1] + 0.22, EXIT_SIGN[2]], [0.7, 0.05, 0.05], 'dark_exit', { shadows: false });
  onZ('dk_alarm_bell', 4.9, 2.4); onZ('of_fire_alarm', 4.9, 1.4, { scale: 1.3 }); onZ('of_extinguisher', 2.3, 0.5); onZ('dk_axe', 1.95, 1.3);
  for (let n = 0; n < 7; n++) onZ('dk_cylinder_1', 6 + n * 0.62, 0.08, { scale: [1.15, 2.1, 1.15], tint: [1.5, 0.22, 0.18, 1], shadows: true });
  box('cylinder rack', [7.86, Y + 0.04, FACE + 0.3], [4.5, 0.08, 0.62], 'dark_steel', { shadows: false }); box('cylinder rail', [7.86, Y + 1.2, FACE + 0.56], [4.5, 0.05, 0.05], 'dark_steel', { shadows: false });
  box('cylinder main', [7.86, Y + 1.95, FACE + 0.3], [4.6, 0.09, 0.09], 'dark_red', { shadows: false }); box('cylinder main', [10.12, Y + 3.9, FACE + 0.3], [0.09, 3.9, 0.09], 'dark_red', { shadows: false });
  onZ('dk_sign_warn', 7.86, 2.5, { scale: 2.2 }); onZ('dk_wall_vent', 11.2, 0.5); onZ('dk_airvent_wall', 11.2, 3.4, { scale: 1.6 }); onZ('dk_sign_electric', -9.4, 1.9, { scale: 1.5 }); onZ('dk_powerboxes_3', -9.4, 0.2, { tint: [0.6, 0.62, 0.66, 1] });
  onZ('dk_wall_tech_4', -12.9, 1.2); onZ('dk_airvent_wall', -12.2, 3.4, { scale: 1.6 });
  put('dk_airvent_2', 9.6, -18.2, 200); put('dk_cabinet_3_full', 12, -20.9, 0); put('dk_cabinet_3', 11.2, -20.8, 10); put('of_box_stack', 12.2, -19.4, 30); put('dk_node_1', 11.2, -20.8, 5, { up: 0.83 }); put('dk_node_2', 11.2, -20.8, -8, { up: 1.03 });

  // the -x wall: the power room (switchboards, breaker cabinets, one of them tripped), the air handling, the generator, spares
  onX('dk_powerboxes_2', -12.5, 0.15); onX('dk_powerboxes_1', -11.3, 0.1); onX('dk_build_powerboxes', -8.7, 0.15); onX('dk_sign_electric', -8.7, 2.9, { scale: 1.8 });
  for (const z of [-7.2, -5.5, -3.8]) put('dk_powerbox_1', BACK + 0.75, z, 90, { scale: [1.5, 1.6, 1.4], shadows: true });
  onX('dk_sign_electric', TRIPPED[2], 2.3, { scale: 2.4 }); box('tripped door', [TRIPPED[0] + 0.33, Y + 0.98, TRIPPED[2] + 0.6], [0.72, 1.5, 0.03], 'dark_door', { yaw: 20 });
  box('tripped pilot', [TRIPPED[0] + 0.01, Y + 1.7, TRIPPED[2] - 0.3], [0.03, 0.07, 0.07], 'dark_pilot', { shadows: false });
  put('dk_powercable_2', TRIPPED[0] + 0.5, TRIPPED[2] - 0.5, 30, { shadows: false }); put('dk_powercable_1', TRIPPED[0] + 0.9, TRIPPED[2] + 0.2, 100, { shadows: false }); put('st_build_cone', TRIPPED[0] + 1.3, TRIPPED[2] + 0.9, 0);
  put('dk_out_of_order', TRIPPED[0] + 0.03, TRIPPED[2] - 0.2, 90, { up: 1.25, scale: 1.3, shadows: false });
  onX('dk_wall_tech_1', -2.1, 0.9); onX('dk_powerbox_2', -0.5, 0.8); onX('dk_wall_electronics', 0.3, 0.5); onX('dk_wall_tech_5', 2.7, 0.3);
  onX('dk_ac_grid', 6.4, 0, { shadows: true }); onX('dk_airvent_1', 4.6, 3.3); onX('dk_airvent_1', 8.2, 3.3); onX('dk_ac_unit_1', 10.4, 2.9); onX('dk_ac_unit_2', 11.7, 2.9); onX('dk_sign_warn', 10.2, 1.7, { scale: 2 });
  put('dk_generator_large', BACK + 3.4, 10.6, 90); put('dk_powercable_2', BACK + 2.2, 8.8, 60, { shadows: false }); put('dk_wirespool', -15.4, 11.6, 0); put('dk_wirespool', -15.4, 11.6, 40, { up: 0.38, scale: 0.8 }); put('dk_wirespool', -16.9, 12, 0);
  put('dk_cabinet_1', -14.5, 3.2, 90); put('dk_cabinet_2', -14.5, 2.2, 90); put('of_box_stack', -14.8, 0.8, 15); put('dk_node_1', -15.9, 2.6, 20); put('dk_node_1', -15.9, 2.6, 28, { up: 0.2 }); put('dk_node_3', -15.8, 2.6, 5, { up: 0.4 });
  put('dk_control_1', BACK + 0.6, 1.9, 90); put('dk_control_2', BACK + 0.6, -3, 90);

  // the control room in the corner: glass walls (their frames), consoles and their dead screens looking out over the racks
  const ROOM = -14.3, MIDDLE = (BACK + ROOM) / 2;
  put('of_glass_large', BACK + 2.7, ROOM, 0, { shadows: false }); put('of_glass_door', BACK + 6.45, ROOM, 0, { shadows: false });
  put('of_glass_large', ROOM, BACK + 2.7, 90, { shadows: false }); put('of_glass', ROOM, BACK + 6.45, 90, { shadows: false });
  for (const t of [-20.3, -18.1]) {
    put('of_desk_1', t, ROOM - 0.75, 180); put('dk_monitor_triple', t, ROOM - 0.6, 180, { up: 0.89 }); put('dk_keyboard', t, ROOM - 1, 180, { up: 0.75 }); put('of_chair_5', t + 0.1, ROOM - 1.7, 20 + t * 9); put('dk_tower', t + 0.75, ROOM - 0.75, 180);
    put('of_desk_1', ROOM - 0.75, t, 270); put('dk_monitor_double', ROOM - 0.6, t, 270, { up: 0.89 }); put('dk_keyboard', ROOM - 1, t, 270, { up: 0.75 }); put('of_chair_5', ROOM - 1.7, t - 0.1, 100 + t * 7);
  }
  onX('dk_tv_wall', -19.6, 1.7, { scale: 1.5 }); onX('dk_tv_wall', -17, 1.7, { scale: 1.5 }); onZ('dk_tv_wall', -19.6, 1.7, { scale: 1.5 }); onZ('dk_tv_wall', -17, 1.7, { scale: 1.5 });
  put('dk_control_1', BACK + 0.6, BACK + 1.6, 90); put('dk_cabinet_3_full', BACK + 0.7, BACK + 0.7, 45); put('of_trashbin', -15, BACK + 0.6, 0);

  // over the wings: rails with the dead strip lights and the cable trays under them, the walls' trays and ducts, the emergency lights
  const TOP = Y + RAIL;
  const tube = (x, z, along) => { put('of_tube', x, z, along ? 0 : 90, { up: RAIL - 0.51, shadows: false }); box('dead tube', [x, TOP - 0.53, z], along ? [1.7, 0.04, 0.14] : [0.14, 0.04, 1.7], 'dark_tube', { shadows: false }); };
  const hanger = (x, z, from, to) => box('hanger', [x, Y + (from + to) / 2, z], [0.03, from - to, 0.03], 'rail', { shadows: false });
  for (const z of [-10, -2, 6]) {
    box('rail', [WING_MID, TOP + 0.05, z], [WING, 0.1, 0.1], 'rail', { shadows: false }); tube(-19.6, z, true); tube(-15.6, z, true);
    put('of_cable_tray', WING_MID - 1.2, z + 0.5, 0, { up: 3.9, shadows: false }); put('dk_tray_short', -14.7, z + 0.5, 0, { up: 3.9, shadows: false }); put('dk_tray_end_1', -13.5, z + 0.5, 0, { up: 2.9, shadows: false });
    for (const x of [-20.5, -17.5, -14.5]) hanger(x, z + 0.5, RAIL, 4.5);
  }
  for (const x of [-8, 0, 8]) { box('rail', [x, TOP + 0.05, WING_MID], [0.1, 0.1, WING], 'rail', { shadows: false }); tube(x, -19.6, false); tube(x, -15.6, false); }
  for (let n = 0; n < 5; n++) put('of_cable_tray', BACK + 0.75, -17.5 + n * 6.05, 90, { up: 4.4, shadows: false });
  for (let n = 0; n < 10; n++) put('of_duct', -18.6 + n * 3.08, BACK + 0.95, 0, { up: 4.6, shadows: false });

  // over the play square: wires from the -z wing's rails to a cross wire between the corner mast and the wing's column, the nine
  // fittings hung from them end on to the camera, a dead strip light and a caged emergency lamp each
  const WIRE = { color: [0.3, 0.33, 0.38], roughness: 0.5, metallic: 0.7 }, drop = (z, to) => ({ box: [0.02, FIT.wire - to, 0.02], at: [0, (FIT.wire + to) / 2, z], ...WIRE });
  const wire = mesh('dk_set_wire', [{ box: [0.025, 0.025, CELL], at: [0, FIT.wire, 0], ...WIRE }]);
  for (let n = 0; n < N; n++) { for (const x of [-8, 0, 8]) baked('light wire', wire, x, centre(n)); baked('light wire', wire, centre(n), HALF + 0.18, 90); }
  box('light mast', [HALF + 0.18, Y + KERB + (FIT.wire - KERB) / 2, HALF + 0.18], [0.12, FIT.wire - KERB + 0.1, 0.12], 'dark_steel', { shadows: false, components: piece });
  const fitting = mesh('dk_set_fitting', [fit('of_tube', 0, FIT.height, 0, 90), { box: [0.14, 0.04, 1.7], at: [0, FIT.height - 0.02, 0], color: [0.5, 0.52, 0.5], roughness: 0.5 }, drop(-0.7, FIT.height + 0.5), drop(0.7, FIT.height + 0.5),
    fit('dk_cage_lamp', 0, FIT.height - 0.15, FIT.lamp, 0, 1, { tint: [1.5, 0.3, 0.25] }), drop(FIT.lamp, FIT.height + 0.5)]);
  for (const [x, z] of FITTINGS) baked('light fitting', fitting, x, z);

  // the emergency lights: circuit 1, the fittings' nine with shadows, the walls' short of the racks
  EMERGENCY.forEach(([x, up, z], n) => {
    const hung = n < 9, wall = n >= 11;
    if (!hung) { put('dk_cage_lamp', x, z, 0, { up: up - 0.5, tint: [1.5, 0.3, 0.25, 1], shadows: false }); box('lamp bracket', [x, Y + up + 0.19, z], [0.34, 0.07, 0.34], 'dark_steel', { shadows: false }); }
    lamp(x, Y + up - 0.2, z, EMERGENCY_RED, wall ? 2 : 3.2, wall ? 8 : 22, { name: 'emergency light', shadows: !wall, radius: 0.18, flicker: 0.45 }).components[0].Circuit = 1;
  });

  // the mains: circuit 2, the nine strip lights over the racks and the wings' own
  const mains = (x, y, z, intensity, range, o) => { lamp(x, y, z, FLUO, intensity, range, { name: 'mains light', ...o }).components[0].Circuit = 2; };
  FITTINGS.forEach(([x, z], n) => mains(x, Y + FIT.height - 0.15, z, 1.9, 15, { shadows: n % 2 === 0, radius: 0.35 }));
  [-10, -2, 6].forEach((z, n) => mains(WING_MID, TOP - 0.7, z, 1.7, 12, { shadows: n % 2 === 0, radius: 0.35 }));
  [-8, 0, 8].forEach((x, n) => mains(x, TOP - 0.7, WING_MID, 1.7, 12, { shadows: n % 2 === 1, radius: 0.35 }));
}
