// scene-seesaw.mjs — storey 15, the seesaw: a steel yard whose whole play square is a drop, and over it one round
// plate balanced on a column (Code/Seesaw.gs is its rule: RADIUS and HUB are Seesaw.Radius and Seesaw.Hub). The plate
// is one mesh about the middle of its top, which SeesawPiece leans; its top is banded so that how far out a seat
// stands can be read, spoked so that its lean can, and rimmed in amber. The column under it stands still. The crates
// wait out of sight for SeesawPiece. The two wings are the yard: pallets, beams, barriers.
import path from 'node:path';
import { HALF, BACK, MID, WING_MID, SIDE, WING } from './scene-building.mjs';
import { mergeGlb, lathe } from './merge-glb.mjs';

export const STOREY = 15, RADIUS = 9.5, HUB = 1.5, CRATES = 6, CRATE = 1.8;
export const assets = { flood_crate: 'mil:SM_Prop_Crate_Cube_01' };

const AMBER = [1, 0.82, 0.6];
const STEEL = { color: [0.3, 0.32, 0.36], roughness: 0.45, metallic: 0.7, name: 'seesaw_steel' }, DARK = { color: [0.11, 0.12, 0.14], roughness: 0.6, metallic: 0.5, name: 'seesaw_dark' };
const DECK_A = { color: [0.46, 0.5, 0.56], roughness: 0.55, metallic: 0.35, name: 'seesaw_deck_a' }, DECK_B = { color: [0.36, 0.4, 0.46], roughness: 0.55, metallic: 0.35, name: 'seesaw_deck_b' };
const RIM = { color: [1, 0.66, 0.08], roughness: 0.5, emissive: [0.5, 0.3, 0.02], name: 'seesaw_rim' }, RED = { color: [0.85, 0.16, 0.12], roughness: 0.5, emissive: [0.4, 0.05, 0.03], name: 'seesaw_red' };
const WHITE = { color: [0.9, 0.9, 0.86], roughness: 0.6, name: 'seesaw_line' };

export default function ({ scene, add, place, sheet, lamp, material, texture, level, catalog, quat, root, KIT }) {
  const Y = level(STOREY);
  const mesh = (name, items) => { const file = `${KIT}/${name}.glb`; mergeGlb(path.join(root, file), name, items); scene.meshes.push({ name, gltf: file }); return name; };
  const falls = () => [{ type: 'FloorPiece', Storey: STOREY }];

  material('seesaw_floor', { texture: texture('shops', 'polygonshops_building_concrete_01'), color: [0.62, 0.6, 0.58, 1], roughness: 0.8 });
  material('seesaw_wall', { texture: texture('shops', 'polygonshops_building_concrete_blocks_01'), color: [0.7, 0.68, 0.66, 1], roughness: 0.85 });
  sheet('seesaw floor', 'up', [WING_MID, Y, MID], [WING, SIDE], 'seesaw_floor', 4);
  sheet('seesaw floor', 'up', [0, Y, WING_MID], [HALF * 2, WING], 'seesaw_floor', 4);
  sheet('seesaw wall', '+x', [BACK + 0.02, Y + 3, MID], [SIDE, 6], 'seesaw_wall', 3);
  sheet('seesaw wall', '+z', [MID, Y + 3, BACK + 0.02], [SIDE, 6], 'seesaw_wall', 3);

  // ---- the plate: banded, spoked, rimmed, with the collar round the column's head ----
  const bands = [[RADIUS, RADIUS - 0.9, RIM], [RADIUS - 0.9, 7, DECK_A], [7, 5, DECK_B], [5, 3, DECK_A], [3, HUB + 0.5, DECK_B], [HUB + 0.5, HUB, RED]];
  const spokes = Array.from({ length: 8 }, (_, k) => ({ box: [0.14, 0.02, RADIUS - 0.9 - HUB - 0.5], at: [Math.sin(k * Math.PI / 4) * (RADIUS - 0.9 + HUB + 0.5) / 2, 0.012, Math.cos(k * Math.PI / 4) * (RADIUS - 0.9 + HUB + 0.5) / 2], yaw: k * 45, ...WHITE }));
  const plate = mesh('seesaw_set_plate', [
    { prim: lathe([[0, -0.9], [2.4, -0.9], [RADIUS - 0.5, -0.5], [RADIUS, -0.28], [RADIUS, 0]], 48), at: [0, 0, 0], ...DARK },
    ...bands.map(([outer, inner, look]) => ({ prim: lathe([[outer, 0], [inner, 0]], 48), at: [0, 0, 0], ...look })),
    ...spokes,
    { prim: lathe([[HUB, 0], [HUB, 0.7], [HUB - 0.35, 1.05], [0.5, 1.2], [0, 1.2]], 24), at: [0, 0, 0], ...STEEL },
    { prim: lathe([[0.5, 1.2], [0.5, 1.5], [0.3, 1.75], [0, 1.75]], 16), at: [0, 0, 0], ...RIM, emissive: [3, 1.6, 0.1] },
  ]);
  add({ name: 'seesaw plate', mesh: plate, position: [0, Y, 0], rotation: quat(0), scale: [1, 1, 1], components: [{ type: 'SeesawPiece', Kind: 0 }] });
  const column = mesh('seesaw_set_column', [
    { prim: lathe([[0, -13.2], [2.6, -13.2], [2.6, -12.6], [1.3, -11.6], [1.1, -2.2], [1.9, -1.2], [1.9, -0.95], [0, -0.95]], 24), at: [0, 0, 0], ...STEEL },
  ]);
  add({ name: 'seesaw column', mesh: column, position: [0, Y, 0], rotation: quat(0), scale: [1, 1, 1], components: falls() });

  if (catalog.flood_crate) for (let i = 0; i < CRATES; i++) place('flood_crate', 0, 0, 0, { y: Y - 600, scale: CRATE, components: [{ type: 'SeesawPiece', Kind: 1, Index: i }] });
  else console.log('build: the crate is not converted, the seesaw has none');

  // ---- the light: four lamps over the plate, a glow up out of the drop ----
  for (const [x, z] of [[-5, -5], [5, -5], [-5, 5], [5, 5]]) lamp(x, Y + 12.5, z, AMBER, 1.7, 24, { dir: [0, -1, 0], cone: 0.32, radius: 0.5 });
  lamp(0, Y - 6, 0, [1, 0.55, 0.2], 1.2, 22, { shadows: false, radius: 0.6 });
  lamp(BACK + 1.2, Y + 9.5, 6, AMBER, 0.9, 38, { dir: [0.85, -0.45, -0.25], cone: 0.7, radius: 0.35, shadows: false });
  lamp(6, Y + 9.5, BACK + 1.2, AMBER, 0.9, 38, { dir: [-0.25, -0.45, 0.85], cone: 0.7, radius: 0.35, shadows: false });

  // ---- the yard in the wings ----
  const yard = (key, x, z, yaw = 0, o = {}) => { if (catalog[key]) place(key, x, z, yaw, { y: Y, ...o }); };
  yard('pallet_stack', WING_MID, -8, 20); yard('pallet_stack_b', WING_MID - 2, -3.5, 75); yard('boxes_d', WING_MID + 1.5, 1.5, 10); yard('pallet', WING_MID - 1, 5.5, 40);
  yard('lv_beam_stack', WING_MID, 9.5, 0, { scale: 1.6 }); yard('lv_barrier', BACK + 6.5, -11, 90); yard('lv_barrier', BACK + 6.5, 0, 90); yard('lv_barrier', BACK + 6.5, 11, 90);
  yard('boxes_a', -8, WING_MID, 0); yard('pallet_stack', -2.5, WING_MID - 1.5, 110); yard('lv_beam_stack', 3.5, WING_MID, 90, { scale: 1.6 }); yard('pallet_jack', 8.5, WING_MID + 1, 200);
  yard('lv_barrier', -11, BACK + 6.5, 0); yard('lv_barrier', 0, BACK + 6.5, 0); yard('lv_barrier', 11, BACK + 6.5, 0); yard('lv_anvil', 9, WING_MID - 2.5, 30, { scale: 1.5 });

  add({ name: 'seesaw', position: [0, Y, 0], components: [{ type: 'Seesaw' }] });
  add({ name: 'seesaw bots', position: [0, Y, 0], components: [{ type: 'SeesawBots' }] });
  add({ name: 'seesaw effects', position: [0, Y, 0], components: [{ type: 'SeesawFx' }] });
}
