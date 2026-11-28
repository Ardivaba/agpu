// scene-war.mjs — storey 6, the war room: the play square is a sand table, a painted battlefield the players fight
// over as soldiers, tanks and planes. Its cover stands where tools/war-table.mjs says (each piece inside its box and
// as high), on eight by eight plates printed by tools/war-art.mjs; a low rim runs round it, with an apron on the
// camera's two sides. The wings are the operations room: the theatre map and the signals desks on the -z wall, the
// general's corner, the briefing and the armoury along the -x wall. The table is lit from high lamps with no fitting,
// so the air over it and 6 m round it is clear below the beams.
import fs from 'node:fs';
import path from 'node:path';
import { BACK, MID, WING_MID, SIDE, WING } from './scene-building.mjs';
import { mergeGlb, lathe, quad } from './merge-glb.mjs';
import { HALF, COVER } from './war-table.mjs';
import { STOREY, PALETTE, rgb, RIM, WALLMAP, BOARD, BANNER, LAMPS, SPAWNS, ART, stamp } from './war-layout.mjs';

export const PLATES = 8, PLATE = HALF * 2 / PLATES;
export { RIM, LAMPS };
/** The table's top: this material in every plate's mesh, at the storey's own level. */
export const TERRAIN = 'war_terrain';

const mil = name => 'military:' + name, apoc = name => 'apoc:' + name, office = name => 'office:' + name;
const many = (key, maker, stem, count) => Object.fromEntries(Array.from({ length: count }, (_, n) => [`${key}_${n + 1}`, maker(`${stem}_0${n + 1}`)]));
export const assets = {
  wr_sandbag: apoc('SM_Prop_Sandbag_01'), ...many('wr_jersey', apoc, 'SM_Prop_Barrier_Concrete', 2), wr_jersey_broken_2: apoc('SM_Prop_Barrier_Concrete_Broken_02'),
  wr_barrier_row_1: mil('SM_Prop_Barrier_Base_Row_01'), wr_barrier_group_1: mil('SM_Prop_Barrier_Base_Group_01'), ...many('wr_barrier_tall', mil, 'SM_Prop_Barrier_Tall', 3),
  wr_tower: mil('SM_Bld_Village_Village_House_Tower_01'), ...many('wr_rubble', mil, 'SM_Prop_Rubble_Pile', 4),
  wr_razor: mil('SM_Prop_RazorWire_01'), wr_mine: mil('SM_Prop_Mine_01'), wr_wire_ground: mil('SM_Prop_Wire_Ground_01'),
  ...many('wr_ammo_box', mil, 'SM_Prop_AmmoBox', 2), ...many('wr_crate_ammo', mil, 'SM_Prop_Crate_Ammo', 2), ...many('wr_tree_small', mil, 'SM_Env_Tree_Small', 3), wr_bush_small_3: mil('SM_Env_Bush_Small_03'),
  wr_vehicle_debris_2: mil('SM_Prop_Vehicle_Debris_02'), wr_vehicle_debris_4: mil('SM_Prop_Vehicle_Debris_04'), wr_tire: mil('SM_Prop_Tire_01'), ...many('wr_pebbles', mil, 'SM_Env_Pebbles', 2),
  wr_briefing_board: mil('SM_Prop_Briefing_Board_01'), ...many('wr_radio', mil, 'SM_Prop_Radio', 2), ...many('wr_screen', mil, 'SM_Prop_Electronics_Screen', 2), wr_drone_station: mil('SM_Prop_Drone_Control_Station_01'),
  wr_cabinet: mil('SM_Prop_Cabinet_01'), wr_cabinet_small: mil('SM_Prop_Cabinet_Small_01'), wr_lockers: mil('SM_Prop_Lockers_01'), wr_locker: mil('SM_Prop_Locker_01'),
  wr_gunrack: mil('SM_Prop_Gunrack_01'), wr_gunlocker: mil('SM_Prop_Gunlocker_01'), wr_generator_large: mil('SM_Prop_Generator_Large_01'), wr_generator_small: mil('SM_Prop_Generator_Small_01'),
  ...many('wr_crate_stack', mil, 'SM_Prop_Crate_Stack', 3), wr_crate_wood_2: mil('SM_Prop_Crate_Wood_02'), wr_missile_crate_1: mil('SM_Prop_Missle_Crate_01'), wr_missile_3: mil('SM_Prop_Missle_03'),
  wr_desk: mil('SM_Prop_Desk_01'), wr_lamp_1: mil('SM_Prop_Lamp_01'), wr_chair_1: mil('SM_Prop_Chair_01'), wr_chair_folding: mil('SM_Prop_Chair_Folding_01'), wr_chair_metal: mil('SM_Prop_Chair_Metal_01'),
  wr_table_3: mil('SM_Prop_Table_03'), wr_table_4: mil('SM_Prop_Table_04'), wr_folder_tray: mil('SM_Prop_FolderTray_01'), wr_folder: mil('SM_Prop_Folder_Manila_01'), wr_laptop: mil('SM_Item_Laptop_01'),
  wr_binoculars: mil('SM_Item_Binoculars_01'), wr_clipboard: mil('SM_Item_Clipboard_01'), wr_paper_pile_1: mil('SM_Prop_Paper_Pile_01'), wr_electronics_shelf: mil('SM_Prop_Electronics_Shelf_Preset_01'),
  ...many('wr_barrel', mil, 'SM_Prop_Barrel', 2), wr_weapon_case: mil('SM_Prop_WeaponCase_01'), wr_railing: mil('SM_Bld_Railing_01'),
  wr_globe: office('SM_Prop_Globe_01'), wr_typewriter: office('SM_Prop_Typewriter_01'), wr_phone_rotary: office('SM_Prop_Phone_Rotary_01'), wr_crt: office('SM_Prop_Monitor_Crt_01'), wr_desklamp_1: office('SM_Prop_DeskLamp_01'),
  wr_coat_rack: office('SM_Prop_CoatRack_01'), wr_clock_1: office('SM_Prop_Clock_01'), wr_cabinets_1: office('SM_Prop_Cabinets_01'), wr_cabinets_3: office('SM_Prop_Cabinets_03'),
};

const WOOD = { color: [0.3, 0.2, 0.11], roughness: 0.6, name: 'war_wood' }, DARK_WOOD = { color: [0.16, 0.105, 0.06], roughness: 0.55, name: 'war_wood_dark' }, BRASS = { color: rgb(PALETTE.brass), roughness: 0.3, metallic: 0.8, name: 'war_brass' };
const STEEL = { color: [0.2, 0.22, 0.2], roughness: 0.4, metallic: 0.6, name: 'war_steel' }, DRAB = { color: [0.2, 0.25, 0.14], roughness: 0.75, name: 'war_drab' };
const fix = v => +v.toFixed(3);

export default function ({ scene, add, place, box, sheet, lamp, material, level, catalog, quat, root, KIT }) {
  const Y = level(STOREY);
  const stamped = path.join(root, KIT, ART.stamp);
  if (!fs.existsSync(stamped)) { console.log('build: the war room has no art yet (node tools/war-art.mjs), the war room is left out'); return; }
  if (JSON.parse(fs.readFileSync(stamped, 'utf8')).stamp !== stamp()) console.log('build: the sand table has moved since its art was drawn: node tools/war-art.mjs');

  const mesh = (name, items) => {
    if (scene.meshes.some(m => m.name === name)) return name;
    const file = `${KIT}/${name}.glb`;
    mergeGlb(path.join(root, file), name, items.filter(Boolean));
    scene.meshes.push({ name, gltf: file });
    return name;
  };
  const FALLS = [{ type: 'FloorPiece', Storey: STOREY }], THROWN = [{ type: 'WarPiece' }];
  /** A custom mesh at (x, z), `y` over the table, falling with the floor unless o.components says otherwise. */
  const part = (name, meshName, x, y, z, yaw = 0, o = {}) => add({ name, mesh: meshName, position: [fix(x), fix(Y + y), fix(z)], rotation: quat(yaw), scale: [1, 1, 1], castShadows: o.shadows ?? true,
    ...(o.components === null ? {} : { components: (o.components || FALLS).map(c => ({ ...c })) }) });
  const scaleOf = o => Array.isArray(o.scale) ? o.scale : [o.scale ?? 1, o.scale ?? 1, o.scale ?? 1];
  const origin = (key, cx, cz, yaw, o) => {
    const a = catalog[key], s = scaleOf(o), turn = yaw * Math.PI / 180;
    const mx = (a.min[0] + a.max[0]) / 2 * s[0], mz = (o.front ? a.max[2] : o.back ? a.min[2] : (a.min[2] + a.max[2]) / 2) * s[2];
    return [cx - (mx * Math.cos(turn) + mz * Math.sin(turn)), (o.up ?? 0) - (o.sunk ? 0 : a.min[1] * s[1]), cz - (-mx * Math.sin(turn) + mz * Math.cos(turn))];
  };
  /** A model by its bounds: (cx, cz) is the middle of its footprint (o.back: of its back face), o.up its foot over the floor. */
  const put = (key, cx, cz, yaw = 0, o = {}) => { if (!catalog[key]) return place(key, 0, 0); const [x, y, z] = origin(key, cx, cz, yaw, o); return place(key, x, z, yaw, { ...o, y: Y + y }); };
  /** A model stretched to a box: its footprint `size[0]` by `size[2]` metres along x and z about (cx, cz), `size[1]` high from o.up. */
  const fit = (key, cx, cz, yaw, size, o = {}) => {
    const a = catalog[key]; if (!a) return place(key, 0, 0);
    const turned = Math.round(yaw / 90) % 2 !== 0, wide = a.max[0] - a.min[0], deep = a.max[2] - a.min[2];
    return put(key, cx, cz, yaw, { ...o, sunk: true, scale: [(turned ? size[2] : size[0]) / wide, size[1] / a.max[1], (turned ? size[0] : size[2]) / deep] });
  };
  const top = key => catalog[key] ? catalog[key].max[1] : 0.8;

  material('war_floor', { color: [0.085, 0.1, 0.075, 1], roughness: 0.55 });
  material('war_wall', { color: [0.27, 0.27, 0.19, 1], roughness: 0.9 });
  material('war_dado', { color: [0.1, 0.13, 0.075, 1], roughness: 0.7 });
  material('war_brass', { color: [...rgb(PALETTE.brass), 1], roughness: 0.3, metallic: 0.8 });
  material('war_wood', { color: [...WOOD.color, 1], roughness: 0.6 });
  material('war_steel', { color: [...STEEL.color, 1], roughness: 0.4, metallic: 0.6 });
  material('war_line', { color: [0.62, 0.56, 0.36, 1], roughness: 0.7 });
  material('war_red_glow', { color: [1, 0.2, 0.12, 1], emissive: [5, 0.6, 0.3], roughness: 1 });

  // ---- the sand table: eight by eight plates, each printed with its square of the battlefield ----
  for (let j = 0; j < PLATES; j++) for (let i = 0; i < PLATES; i++) {
    const h = PLATE / 2, u0 = i / PLATES, u1 = (i + 1) / PLATES, v0 = j / PLATES, v1 = (j + 1) / PLATES;
    const plate = mesh(`war_set_plate_${i}${j}`, [
      { box: [PLATE, 0.3, PLATE], at: [0, -0.16, 0], ...DARK_WOOD },
      { prim: quad([[-h, 0, -h], [h, 0, -h], [h, 0, h], [-h, 0, h]], [[u0, v0], [u1, v0], [u1, v1], [u0, v1]], [0, 1, 0]), at: [0, 0, 0], uri: ART.terrain, roughness: 0.88, name: TERRAIN },
    ]);
    part('war table', plate, -HALF + (i + 0.5) * PLATE, 0, -HALF + (j + 0.5) * PLATE, 0, { shadows: false });
  }

  // ---- the cover, each piece built inside its box: a blockhouse in the middle, bastion walls for the low ones, blast walls for the tall slabs ----
  const thrown = { components: THROWN };
  COVER.forEach(([cx, cz, hx, hz, high], n) => {
    const alongX = hx > hz, long = Math.max(hx, hz) * 2, thick = Math.min(hx, hz) * 2, yaw = alongX ? 90 : 0;
    const at = (along, across) => alongX ? [cx + along, cz + across] : [cx + across, cz + along];
    if (Math.abs(hx - hz) < 0.3) {
      const body = high - 0.34, bag = catalog.wr_sandbag, rise = bag ? 0.34 / bag.max[1] : 1;
      fit('wr_tower', cx, cz, 0, [hx * 2 - 0.5, body, hz * 2 - 0.5], thrown);
      part('war blockhouse core', mesh(`war_set_core_${fix(hx)}_${fix(hz)}_${fix(body)}`.replace(/\./g, '_'), [{ box: [hx * 2 - 0.95, body - 0.2, hz * 2 - 0.95], at: [0, (body - 0.2) / 2, 0], color: [0.09, 0.085, 0.075], roughness: 0.9, name: 'war_core' }]), cx, 0, cz, 0, thrown);
      for (const [sx, sz, turn] of [[0, 1, 90], [0, -1, 90], [1, 0, 0], [-1, 0, 0]]) fit('wr_jersey_1', cx + sx * (hx - 0.24), cz + sz * (hz - 0.24), turn, turn ? [hx * 2 - 0.1, high * 0.42, 0.46] : [0.46, high * 0.42, hz * 2 - 0.1], thrown);
      for (let k = 0; k < 10; k++) { const a = k / 10 * Math.PI * 2 + 0.3, r = Math.min(hx, hz) - 0.62; put('wr_sandbag', cx + Math.sin(a) * r, cz + Math.cos(a) * r, a * 180 / Math.PI + 90, { up: body - 0.02, scale: [1.3, rise, 1.3], ...thrown }); }
    } else if (high < 2) {
      const bag = catalog.wr_sandbag, course = 0.2, body = high - course, count = Math.max(2, Math.round(long / 2.4)), each = long / count;
      for (let k = 0; k < count; k++) fit('wr_barrier_row_1', ...at(-long / 2 + (k + 0.5) * each, 0), alongX ? 0 : 90, alongX ? [each + 0.04, body, thick - 0.06] : [thick - 0.06, body, each + 0.04], thrown);
      const bags = Math.floor((long - 0.3) / 0.74);
      for (let k = 0; k < bags; k++) put('wr_sandbag', ...at(-long / 2 + 0.15 + (k + 0.5) * (long - 0.3) / bags, (k % 2 ? 0.16 : -0.16)), yaw + (k % 3 - 1) * 8, { up: body - 0.03, scale: [1.2, bag ? (course + 0.03) / bag.max[1] : 1, 1.02], ...thrown });
    } else {
      const count = Math.max(2, Math.round(long / 1.2)), each = long / count, wall = Math.min(thick - 0.5, 1.05);
      for (let k = 0; k < count; k++) fit(`wr_barrier_tall_${k % 3 + 1}`, ...at(-long / 2 + (k + 0.5) * each, 0), yaw + (k % 2 ? 180 : 0), alongX ? [each + 0.02, high * (k === 1 ? 1 : 0.94), wall] : [wall, high * (k === 1 ? 1 : 0.94), each + 0.02], thrown);
      for (const side of [-1, 1]) for (let k = 0; k < 2; k++) put(k ? 'wr_rubble_2' : 'wr_rubble_1', ...at(side * (k ? -1 : 1) * long * 0.24, side * (thick / 2 - 0.3)), n * 70 + k * 130 + side * 40, { scale: [0.62, 1.5, 0.62], ...thrown });
    }
  });

  // ---- what lies about the battlefield, none of it higher than a soldier's knee: wire, mines, crates, wrecks' leavings, model trees along the edges ----
  const random = (() => { let s = 60084; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; })();
  const taken = [];
  const free = (x, z, r) => COVER.every(([cx, cz, hx, hz]) => Math.abs(x - cx) > hx + r + 0.45 || Math.abs(z - cz) > hz + r + 0.45) && SPAWNS.every(([sx, sz]) => Math.hypot(x - sx, z - sz) > r + 1.2) && taken.every(([tx, tz, tr]) => Math.hypot(x - tx, z - tz) > r + tr + 0.3);
  const strew = (count, r, make, where = () => [(random() * 2 - 1) * (HALF - 1.1), (random() * 2 - 1) * (HALF - 1.1)]) => {
    for (let n = 0, tries = 0; n < count && tries < 400; tries++) { const [x, z] = where(); if (Math.max(Math.abs(x), Math.abs(z)) > HALF - 0.5 - r * 0.5 || !free(x, z, r)) continue; taken.push([x, z, r]); make(x, z, n++, random() * 360); }
  };
  const edge = () => { const t = (random() * 2 - 1) * (HALF - 0.9), e = (HALF - 0.75 - random() * 0.9) * (random() < 0.5 ? -1 : 1); return random() < 0.5 ? [t, e] : [e, t]; };
  const lying = { components: FALLS };
  strew(5, 1.5, (x, z, n) => put('wr_razor', x, z, [20, 110, 65, 155, 0][n], { scale: [0.72, 0.42, 0.72], ...lying }));
  strew(12, 0.35, (x, z, n, yaw) => put(`wr_tree_small_${n % 3 + 1}`, x, z, yaw, { scale: 0.1 - n % 2 * 0.015, ...lying }), edge);
  strew(10, 0.25, (x, z, n, yaw) => put('wr_bush_small_3', x, z, yaw, { scale: 0.55, ...lying }), edge);
  strew(4, 0.5, (x, z, n, yaw) => put(`wr_crate_ammo_${n % 2 + 1}`, x, z, yaw, lying));
  strew(8, 0.25, (x, z, n, yaw) => put(`wr_ammo_box_${n % 2 + 1}`, x, z, yaw, lying));
  strew(8, 0.2, (x, z, n, yaw) => put('wr_mine', x, z, yaw, { scale: 1.3, shadows: false, ...lying }));
  strew(5, 0.3, (x, z, n, yaw) => put('wr_tire', x, z, yaw, lying));
  strew(4, 0.4, (x, z, n, yaw) => put(n % 2 ? 'wr_vehicle_debris_4' : 'wr_vehicle_debris_2', x, z, yaw, lying));
  strew(4, 0.5, (x, z, n, yaw) => put('wr_wire_ground', x, z, yaw, { shadows: false, ...lying }));
  strew(12, 0.3, (x, z, n, yaw) => put(`wr_pebbles_${n % 2 + 1}`, x, z, yaw, { shadows: false, ...lying }));

  // ---- the rim: wood with a brass edge, 8 lengths a side; on the camera's two sides the table's stencilled apron hangs under it ----
  const face = (long, z, start) => ({ prim: quad([[-long / 2, -RIM.drop, z], [long / 2, -RIM.drop, z], [long / 2, 0, z], [-long / 2, 0, z]], [[start, 1], [start + long / (RIM.drop * 4), 1], [start + long / (RIM.drop * 4), 0], [start, 0]], [0, 0, 1]), at: [0, 0, 0], uri: ART.panel, roughness: 0.6, name: 'war_panel' });
  const rim = (long, open, k) => mesh(`war_set_rim_${long}_${open ? 'open' + k : 'room'}`, [
    { box: [long, RIM.high, RIM.wide], at: [0, RIM.high / 2, 0], ...WOOD }, { box: [long, 0.03, 0.1], at: [0, RIM.high + 0.015, -RIM.wide / 2 + 0.07], ...BRASS }, { box: [long, 0.03, 0.1], at: [0, RIM.high + 0.015, RIM.wide / 2 - 0.07], ...BRASS },
    ...(open ? [{ box: [long, RIM.drop, RIM.wide - 0.1], at: [0, -RIM.drop / 2, -0.05], ...DARK_WOOD }, face(long, RIM.wide / 2 - 0.098, k * long / (RIM.drop * 4) % 1), { box: [long, 0.08, RIM.wide + 0.06], at: [0, -RIM.drop + 0.04, 0], ...STEEL }] : []),
  ]);
  const OUT = HALF + RIM.wide / 2;
  for (let k = 0; k < PLATES; k++) {
    const t = -HALF + (k + 0.5) * PLATE;
    part('war rim', rim(PLATE, true, k), t, 0, OUT, 0); part('war rim', rim(PLATE, true, k), OUT, 0, t, 90);
    part('war rim', rim(PLATE, false, k), t, 0, -OUT, 180); part('war rim', rim(PLATE, false, k), -OUT, 0, t, 270);
  }
  const corner = open => mesh(`war_set_rim_corner_${open ? 'open' : 'room'}`, [{ box: [RIM.wide + 0.08, RIM.high + 0.06, RIM.wide + 0.08], at: [0, (RIM.high + 0.06) / 2, 0], ...DARK_WOOD }, { box: [RIM.wide + 0.14, 0.04, RIM.wide + 0.14], at: [0, RIM.high + 0.08, 0], ...BRASS },
    ...(open ? [{ box: [RIM.wide + 0.08, RIM.drop, RIM.wide + 0.08], at: [0, -RIM.drop / 2, 0], ...DARK_WOOD }] : [])]);
  for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) part('war rim corner', corner(sx > 0 || sz > 0), sx * OUT, 0, sz * OUT);
  for (let n = 0; n < 4; n++) box('corner post', [OUT, Y - RIM.drop - (14 - RIM.drop) / 8 - n * (14 - RIM.drop) / 4, OUT], [0.7, (14 - RIM.drop) / 4, 0.7], 'war_steel', { components: FALLS });
  // on the rim: the staff's pointers, spare markers in the two sides' colours, glasses and clipboards put down
  const RED = { color: rgb(PALETTE.red), roughness: 0.5, name: 'war_marker_red' }, BLUE = { color: rgb(PALETTE.blue), roughness: 0.5, name: 'war_marker_blue' };
  const pointer = (x, z, turn, long = 1.9) => [{ box: [long, 0.035, 0.035], at: [x, RIM.high + 0.05, z], yaw: turn, ...DARK_WOOD }, { box: [0.16, 0.045, 0.045], at: [x + Math.cos(turn * Math.PI / 180) * (long / 2 - 0.08), RIM.high + 0.05, z - Math.sin(turn * Math.PI / 180) * (long / 2 - 0.08)], yaw: turn, ...BRASS }];
  const marker = (x, z, turn, tone, tall = 0.1) => ({ box: [0.2, tall, 0.13], at: [x, RIM.high + 0.03 + tall / 2, z], yaw: turn, ...tone });
  const token = (x, z, tone) => ({ prim: lathe([[0, 0], [0.09, 0], [0.09, 0.05], [0.05, 0.07], [0.05, 0.15], [0.07, 0.19], [0, 0.21]], 10), at: [x, RIM.high + 0.03, z], ...tone });
  const ledge = (name, items, x, z, yaw) => part('war rim things', mesh(name, items), x, 0, z, yaw, { shadows: false });
  ledge('war_set_ledge_a', [...pointer(-7.5, 0.03, 4), ...pointer(4.6, -0.05, -3, 1.6), marker(-3.2, 0.05, 20, BLUE), marker(-2.8, -0.08, -10, BLUE), marker(-3.0, 0.02, 5, BLUE, 0.2), token(0.6, 0, RED), token(0.9, 0.1, RED), token(8.6, -0.04, BLUE), marker(9.4, 0.06, 40, RED)], 0, -OUT, 0);
  ledge('war_set_ledge_b', [...pointer(5.6, 0.02, -5), ...pointer(-8.2, -0.03, 6, 1.5), marker(1.8, 0.04, -15, RED), marker(2.3, -0.06, 25, RED), token(-3.4, 0.02, BLUE), token(-3.75, -0.09, BLUE), token(-3.6, 0.13, BLUE), marker(10.1, 0, 0, BLUE, 0.2)], -OUT, 0, 270);
  ledge('war_set_ledge_c', [...pointer(-4.4, 0.04, 3, 1.7), marker(6.2, 0, 12, BLUE), token(6.8, 0.06, RED), token(-9.6, -0.03, RED), marker(-9.1, 0.07, -30, RED)], 0, OUT, 0);
  ledge('war_set_ledge_d', [...pointer(3.8, -0.02, -4, 1.7), marker(-6.4, 0.03, 18, RED), token(-7, -0.05, BLUE), token(9.2, 0.03, BLUE), marker(8.7, -0.06, 35, BLUE)], OUT, 0, 90);
  for (const [key, x, z, yaw] of [['wr_binoculars', -10.6, -OUT, 30], ['wr_clipboard', 6.9, -OUT, 100], ['wr_folder', -OUT, -6.3, 70], ['wr_binoculars', -OUT, 7.6, 200], ['wr_clipboard', -OUT, -10.4, 10]]) put(key, x, z, yaw, { up: RIM.high + 0.03, shadows: false, components: FALLS });

  // ---- the operations room on the wings: a dark floor with the staff's walkway painted round the table, olive walls with a brass rail ----
  sheet('war floor', 'up', [WING_MID, Y, MID], [WING, SIDE], 'war_floor', 4);
  sheet('war floor', 'up', [0, Y, WING_MID], [HALF * 2, WING], 'war_floor', 4);
  sheet('war wall', '+x', [BACK + 0.02, Y + 3, MID], [SIDE, 6], 'war_wall', 6);
  sheet('war wall', '+z', [MID, Y + 3, BACK + 0.02], [SIDE, 6], 'war_wall', 6);
  box('war dado', [BACK + 0.05, Y + 0.7, MID], [0.06, 1.4, SIDE], 'war_dado', { shadows: false }); box('war dado', [MID, Y + 0.7, BACK + 0.05], [SIDE, 1.4, 0.06], 'war_dado', { shadows: false });
  box('war rail', [BACK + 0.09, Y + 1.43, MID], [0.08, 0.06, SIDE], 'war_brass', { shadows: false }); box('war rail', [MID, Y + 1.43, BACK + 0.09], [SIDE, 0.06, 0.08], 'war_brass', { shadows: false });
  box('war walkway', [-HALF - 1.9, Y + 0.004, MID - 0.95], [0.1, 0.008, SIDE - 1.9], 'war_line', { shadows: false }); box('war walkway', [MID - 0.95, Y + 0.004, -HALF - 1.9], [SIDE - 1.9, 0.008, 0.1], 'war_line', { shadows: false });

  // a painted sheet on a wall, framed in wood: facing +z on the -z wall or +x on the -x wall, `t` along it, `up` its foot
  const hung = (name, uri, wide, high, wall, t, up, o = {}) => {
    const sheetMesh = mesh(name, [
      { prim: quad([[-wide / 2, 0, 0], [wide / 2, 0, 0], [wide / 2, high, 0], [-wide / 2, high, 0]], [[0, 1], [1, 1], [1, 0], [0, 0]], [0, 0, 1]), at: [0, 0, 0.05], uri, roughness: o.roughness ?? 0.85, ...(o.glow ? { emissive: [o.glow, o.glow, o.glow], emissiveUri: uri } : {}), name: name + '_face' },
      ...(o.frame === false ? [] : [{ box: [wide + 0.24, high + 0.24, 0.08], at: [0, high / 2, 0], ...(o.metal ? STEEL : DARK_WOOD) }, ...[[0, -0.06, wide + 0.24, 0.12], [0, high + 0.06, wide + 0.24, 0.12], [-wide / 2 - 0.06, high / 2, 0.12, high], [wide / 2 + 0.06, high / 2, 0.12, high]].map(([x, y, w, h]) => ({ box: [w, h, 0.14], at: [x, y, 0.03], ...(o.metal ? STEEL : WOOD) }))]),
    ]);
    return add({ name: name.replace(/_/g, ' '), mesh: sheetMesh, position: wall === 'z' ? [fix(t), fix(Y + up), BACK + 0.1] : [BACK + 0.1, fix(Y + up), fix(t)], rotation: quat(wall === 'z' ? 0 : 90), scale: [1, 1, 1], castShadows: false });
  };
  const SHOWN = 10 / WALLMAP.wide, MAP_X = -4.5, BOARD_Z = -4.5;
  hung('war_set_wallmap', ART.wallmap, WALLMAP.wide * SHOWN, WALLMAP.high * SHOWN, 'z', MAP_X, 1.75, { glow: 0.22 });
  hung('war_set_blackboard', ART.board, BOARD.wide, BOARD.high, 'x', BOARD_Z, 1.55, { glow: 0.12 });
  const banner = mesh('war_set_banner', [{ prim: quad([[-BANNER.wide / 2, 0, 0], [BANNER.wide / 2, 0, 0], [BANNER.wide / 2, BANNER.high, 0], [-BANNER.wide / 2, BANNER.high, 0]], [[0, 1], [1, 1], [1, 0], [0, 0]], [0, 0, 1]), at: [0, 0, 0.06], uri: ART.banner, roughness: 0.9, twoSided: true, name: 'war_banner' },
    { box: [BANNER.wide + 0.3, 0.07, 0.07], at: [0, BANNER.high + 0.02, 0.06], ...BRASS }]);
  for (const x of [-11.9, 2.6, 11.2]) add({ name: 'war banner', mesh: banner, position: [x, Y + 2.2, BACK + 0.1], rotation: quat(0), scale: [1, 1, 1], castShadows: false });
  for (const z of [-11.6, 2.9, 11.6]) add({ name: 'war banner', mesh: banner, position: [BACK + 0.1, Y + 2.2, z], rotation: quat(90), scale: [1, 1, 1], castShadows: false });
  // radar scopes over the signals desks: a lit tube in a steel bezel
  const scope = mesh('war_set_scope', [{ prim: quad([[-0.62, -0.62, 0], [0.62, -0.62, 0], [0.62, 0.62, 0], [-0.62, 0.62, 0]], [[0, 1], [1, 1], [1, 0], [0, 0]], [0, 0, 1]), at: [0, 0, 0.13], uri: ART.scope, emissive: [1.6, 1.6, 1.6], emissiveUri: ART.scope, roughness: 0.2, name: 'war_scope' },
    { box: [1.5, 1.5, 0.24], at: [0, 0, 0], ...STEEL }, { prim: lathe([[0.6, 0], [0.7, 0], [0.7, 0.06], [0.6, 0.03]], 28), at: [0, 0, 0.12], pitch: 90, ...BRASS }]);
  for (const x of [4.6, 6.5, 8.4]) add({ name: 'war scope', mesh: scope, position: [x, Y + 3.3, BACK + 0.16], rotation: quat(0), scale: [1, 1, 1], castShadows: false });
  box('war map light', [MAP_X, Y + 6.15, BACK + 0.5], [WALLMAP.wide * SHOWN - 0.6, 0.07, 0.07], 'war_red_glow', { shadows: false }); box('war map light arm', [MAP_X, Y + 6.2, BACK + 0.28], [WALLMAP.wide * SHOWN - 0.4, 0.05, 0.5], 'war_steel', { shadows: false });

  // the signals desks under the map: radios, a typewriter, telephones, papers; the electronics racks and control stations under the scopes
  const DESK = BACK + 0.75, desk = top('wr_table_3');
  [-8.6, -5.9, -3.2, -0.5].forEach((x, n) => {
    put('wr_table_3', x, DESK, 0); put('wr_chair_metal', x + (n % 2 ? 0.3 : -0.25), DESK + 1.0, 180 + (n * 37 % 50 - 25));
    const onDesk = (key, dx, dz, yaw = 0, o = {}) => put(key, x + dx, DESK + dz, yaw, { up: desk, ...o });
    onDesk(n % 2 ? 'wr_radio_2' : 'wr_radio_1', -0.8, -0.08, n % 2 ? 10 : 90, { scale: 1.5 }); onDesk(n % 2 ? 'wr_crt' : 'wr_screen_1', 0.05, -0.08, n % 2 ? -6 : 8, { scale: n % 2 ? 1 : 0.8 });
    onDesk(['wr_typewriter', 'wr_phone_rotary', 'wr_laptop', 'wr_folder_tray'][n], 0.75, 0.05, [5, -20, 8, 0][n]); onDesk('wr_paper_pile_1', 0.35, 0.22, n * 50);
  });
  put('wr_desklamp_1', -7.3, DESK - 0.1, 30, { up: desk }); put('wr_desklamp_1', -1.9, DESK - 0.1, -30, { up: desk }); put('wr_clock_1', MAP_X, BACK + 0.06, 0, { back: true, up: 6.5, scale: 2.4, shadows: false });
  put('wr_electronics_shelf', 3.4, BACK + 0.12, 0, { back: true }); put('wr_drone_station', 5.6, BACK + 1.1, 0); put('wr_drone_station', 7.9, BACK + 1.1, 0); put('wr_electronics_shelf', 10.2, BACK + 0.12, 0, { back: true });
  put('wr_chair_1', 5.7, BACK + 2.5, 170); put('wr_chair_1', 7.8, BACK + 2.4, 195); put('wr_generator_small', 11.6, BACK + 1.2, 40); put('wr_cabinet_small', -12.2, BACK + 0.12, 0, { back: true }); put('wr_cabinets_1', -11.2, BACK + 0.4, 0);

  // the general's corner: his desk and lamp, the globe, the telephone, cabinets of files along the wall, his coat
  const GX = -18.6, GZ = -17.6, gdesk = top('wr_desk');
  put('wr_desk', GX, GZ, 45); put('wr_chair_1', GX - 0.75, GZ - 0.75, 45);
  put('wr_lamp_1', GX - 0.55, GZ + 0.45, 0, { up: gdesk }); put('wr_globe', GX + 0.55, GZ - 0.5, 60, { up: gdesk, scale: 1.3 }); put('wr_phone_rotary', GX + 0.1, GZ + 0.05, 200, { up: gdesk }); put('wr_folder', GX - 0.1, GZ - 0.35, 30, { up: gdesk });
  [-20.6, -19.5, -18.4].forEach((z, n) => put(n === 1 ? 'wr_cabinet_small' : 'wr_cabinet', BACK + 0.12, z, 90, { back: true })); put('wr_cabinets_3', BACK + 0.45, -16.9, 90); put('wr_cabinets_1', BACK + 0.45, -16.3, 90);
  put('wr_coat_rack', BACK + 0.7, -12.4, 0); put('wr_cabinet', -20.4, BACK + 0.12, 0, { back: true }); put('wr_cabinet', -19.3, BACK + 0.12, 0, { back: true }); put('wr_lockers', -16.4, BACK + 0.12, 0, { back: true }); put('wr_locker', -14.6, BACK + 0.12, 0, { back: true });

  // the briefing under the blackboard: the board on its stand, a table for the notes, two rows of folding chairs
  put('wr_briefing_board', BACK + 1.5, BOARD_Z + 4.1, 60); put('wr_table_4', BACK + 1.9, BOARD_Z - 3.6, 100); put('wr_clipboard', BACK + 1.9, BOARD_Z - 3.6, 30, { up: top('wr_table_4') }); put('wr_paper_pile_1', BACK + 1.8, BOARD_Z - 3.3, 80, { up: top('wr_table_4') });
  for (let row = 0; row < 2; row++) for (let n = 0; n < 4; n++) put('wr_chair_folding', BACK + 3.6 + row * 1.25, BOARD_Z - 2.1 + n * 1.4 + row * 0.2, 270 + ((n * 7 + row * 5) % 5 - 2) * 6);

  // the armoury and the stores: gun racks and lockers along the wall, the generator, crates stencilled with their numbers, missiles in their cradles, drums
  put('wr_gunrack', BACK + 0.12, 3.4, 90, { back: true }); put('wr_gunrack', BACK + 0.12, 4.9, 90, { back: true }); put('wr_gunlocker', BACK + 0.12, 6.7, 90, { back: true }); put('wr_lockers', BACK + 0.12, 8.9, 90, { back: true });
  put('wr_generator_large', BACK + 1.3, 11.4, 90); put('wr_barrel_1', -19.2, 12.1, 0); put('wr_barrel_2', -18.4, 12.2, 40); put('wr_barrel_1', -18.8, 11.4, 80);
  put('wr_crate_stack_1', -15.6, 4.6, 20); put('wr_crate_stack_3', -17.4, 7.6, -10); put('wr_crate_stack_2', -15.2, 9.6, 35); put('wr_crate_wood_2', -15.4, 6.6, 80); put('wr_missile_crate_1', -17.6, 3.2, 100); put('wr_missile_crate_1', -17.5, 4.2, 96);
  put('wr_missile_3', -16.9, 10.9, 70, { up: 0.19, sunk: true }); put('wr_weapon_case', -15.4, 6.6, 60, { up: top('wr_crate_wood_2') }); put('wr_crate_stack_1', 11.4, -15.4, 60); put('wr_crate_wood_2', -11.4, -15.2, 10);

  // a rail across each wing's open end
  for (let n = 0; n < 4; n++) { put('wr_railing', HALF - 0.12, BACK + 1.2 + n * 1.93, 90); put('wr_railing', BACK + 1.2 + n * 1.93, HALF - 0.12, 0); }

  // ---- the light: four lamps high over the table, no fitting under them; the room dim, the map in red, the scopes green, a lamp on the general's desk ----
  const WHITE = [1, 0.96, 0.86], RED_LIGHT = [1, 0.14, 0.08], GREEN = [0.2, 1, 0.42], WARM = [1, 0.74, 0.42], AMBER = [1, 0.6, 0.2];
  for (const [x, z] of LAMPS.at) lamp(x, Y + LAMPS.high, z, WHITE, 2.1, 24, { dir: [0, -1, 0], cone: 0.3, radius: 0.5 });
  lamp(MAP_X - 2.8, Y + 5.6, BACK + 1.5, RED_LIGHT, 1.7, 7.5, { shadows: false }); lamp(MAP_X + 2.8, Y + 5.6, BACK + 1.5, RED_LIGHT, 1.7, 7.5, { shadows: false });
  lamp(5.5, Y + 2.9, BACK + 1.9, GREEN, 1.2, 6, { shadows: false }); lamp(8.4, Y + 2.9, BACK + 1.9, GREEN, 1.2, 6, { shadows: false });
  lamp(GX - 0.3, Y + gdesk + 0.75, GZ + 0.25, WARM, 1.5, 5.5, { radius: 0.12 }); lamp(BACK + 1.6, Y + 4.4, BOARD_Z, WARM, 1.1, 7.5, { shadows: false });
  lamp(BACK + 2.4, Y + 3.2, 7.4, AMBER, 1.2, 8.5, { shadows: false }); lamp(-7.2, Y + desk + 0.6, DESK + 0.3, WARM, 0.8, 4, { shadows: false }); lamp(-1.8, Y + desk + 0.6, DESK + 0.3, WARM, 0.8, 4, { shadows: false });
}
