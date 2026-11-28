// scene-race-units.mjs — everything that moves in the grand prix: a kart for every seat, each its own build of
// Synty's kart (frame, seat, engine, exhaust, bumpers, side skirts and spoilers baked into one mesh in the plain white
// livery, which Code/RaceUnit.gs paints in the seat's colour), its four wheels, its steering wheel, the three things
// it can hold, and the drone (its rotors a disc each, blurred) and cable that set it back on the road; the item boxes; and for each of Race.Things an
// oil slick and a rocket. Code/RaceUnit.gs puts each where Code/Race.gs has its seat, its box or its thing.
import path from 'node:path';
import { mergeGlb, lathe } from './merge-glb.mjs';

export const packs = ({ source, downloads }) => ({
  pracer: { dir: path.join(source, 'POLYGON_Pro_Racer_SourceFiles_v3', 'SourceFiles'), fbx: 'FBX', lists: ['MaterialList_PolygonProRacer.txt', 'MaterialList_PolygonGeneric.txt'], prefix: 'pracer_' },
  sracer: { dir: path.join(source, 'POLYGON_Street_Racer_SourceFiles_v3', 'SourceFiles'), fbx: 'FBX', lists: ['MaterialList_PolygonStreetRacer.txt'], prefix: 'sracer_' },
  mil: { dir: path.join(source, 'POLYGON_Military_SourceFiles_v5 (1)'), fbx: 'Fbx', lists: ['MaterialList_PolygonMilitary.txt'], prefix: 'mil_' },
  office: { dir: path.join(downloads, 'POLYGON_Office_SourceFiles_v4', 'SourceFiles'), fbx: 'FBX', lists: ['MaterialList_PolygonOffice.txt'], prefix: 'office_' },
});

// the livery every kart part is converted in: its paint is white, the rest of the palette as ever
const WHITE = { slots: { '*': { tex: 'polygonproracer_vehicletexture_19_white' } } };
const kart = (stem, o = {}) => ['pracer:SM_Veh_Kart_' + stem, { ...WHITE, ...o }];
const many = (key, stem, count) => Object.fromEntries(Array.from({ length: count }, (_, n) => [`${key}_${n + 1}`, kart(`${stem}_0${n + 1}`)]));
export const assets = {
  ru_frame: kart('01', { drop: 'Wheel' }), ru_steer: kart('01', { keep: 'Steering_Wheel' }),
  ...many('ru_engine', '01_Engine', 3), ...many('ru_exhaust', '01_Exhaust', 3), ...many('ru_front', '01_Front_Bumper', 6), ...many('ru_rear', '01_Rear_Bumper', 5),
  ...many('ru_seat', '01_Seat', 2), ...many('ru_skirts', '01_Side_Skirts', 6), ...many('ru_spoiler', '01_Spoiler', 4), ...many('ru_wheel_f', 'Wheel_F', 4), ...many('ru_wheel_r', 'Wheel_R', 4),
  ru_turbo: 'sracer:SM_Veh_Attach_Nitrous_01', ru_drum: 'mil:SM_Prop_Barrel_01', ru_rocket: 'mil:SM_Wep_RPG_Rocket_01',
  ru_slick_1: 'sracer:SM_Prop_OilSpill_01', ru_slick_2: 'sracer:SM_Prop_OilSpill_02',
  ru_box_1: 'office:SM_Prop_Xmas_Present_03', ru_box_2: 'office:SM_Prop_Xmas_Present_02',
  ru_drone: ['pracer:SM_Prop_Drone_01', { drop: 'Propeller' }],
};

/** A seat's build: what is bolted to the frame, and which of the four wheel sets it runs on. */
export const BUILDS = [
  { parts: ['engine_1', 'exhaust_1', 'front_1', 'rear_1', 'seat_1', 'skirts_1'], wheels: 1 },
  { parts: ['engine_3', 'front_2', 'rear_2', 'seat_2', 'skirts_2'], wheels: 3 },
  { parts: ['engine_3', 'exhaust_1', 'front_3', 'rear_3', 'seat_1', 'skirts_3', 'spoiler_1'], wheels: 2 },
  { parts: ['engine_2', 'exhaust_2', 'front_4', 'rear_4', 'seat_2', 'skirts_4', 'spoiler_3'], wheels: 1 },
  { parts: ['engine_3', 'exhaust_1', 'front_5', 'rear_1', 'seat_1', 'skirts_5', 'spoiler_2', 'spoiler_4'], wheels: 4 },
  { parts: ['engine_2', 'exhaust_2', 'front_6', 'rear_5', 'seat_1', 'skirts_6'], wheels: 3 },
  { parts: ['engine_2', 'exhaust_2', 'front_6', 'rear_3', 'seat_2', 'skirts_1', 'spoiler_2'], wheels: 2 },
  { parts: ['engine_1', 'exhaust_1', 'front_2', 'rear_4', 'seat_1', 'skirts_4', 'spoiler_1'], wheels: 4 },
];
export const BODY = 0, WHEEL_FL = 1, WHEEL_FR = 2, WHEEL_RL = 3, WHEEL_RR = 4, STEER = 5, TURBO = 6, DRUM = 7, ROCKET = 8, DRONE = 9, CABLE = 10, BOX = 11, SLICK = 12, FLYING = 13, ROTORS = 14;
/** The drone's four rotors in its own metres: x, z of each hub and how far its blades reach (Code/RaceUnit.gs blurs a disc at each). */
const ROTOR_HUBS = [[0.12, 0.15, 0.105], [-0.12, 0.15, 0.105], [0.1, -0.13, 0.095], [-0.1, -0.13, 0.095]];
/** How long each thing is drawn along its longest side, metres. */
const LONG = { ru_turbo: 0.8, ru_drum: 0.6, ru_rocket: 1.5, ru_slick_1: 1.5, ru_slick_2: 1.5, ru_box_1: 0.78, ru_box_2: 0.78, ru_drone: 1.25 };
const SEATS = 8, THINGS = 24;

export default function ({ scene, add, place, catalog, level, root, KIT }) {
  const hidden = level(8) - 80;
  const piece = (key, part, shadows = false) => {
    const asset = place(key, 0, 0, 0, { y: hidden, scale: 0.004, shadows });
    if (!asset) return;
    const wide = asset.max.map((v, c) => v - asset.min[c]), size = LONG[key] ? LONG[key] / Math.max(...wide) : 1;
    const base = [(asset.min[0] + asset.max[0]) / 2, asset.min[1], (asset.min[2] + asset.max[2]) / 2];
    for (const e of scene.entities.slice(-asset.parts.length))
      e.components = [{ type: 'RaceUnit', ...part, Size: +size.toFixed(5), Base: base.map(v => +v.toFixed(4)), Tall: +(wide[1] * size).toFixed(4) }];
  };
  if (!catalog.ru_frame) { console.log('build: no kart frame, the karts are left out'); return; }
  const glb = key => path.join(root, catalog[key].parts[0].glb);
  mergeGlb(path.join(root, KIT, 'ru_drone_rotors.glb'), 'ru_drone_rotors', ROTOR_HUBS.map(([x, z, reach]) => ({ prim: lathe([[0, -0.003], [reach, 0], [0, 0.003]], 20), at: [x, 0.088, z], color: [0.8, 0.84, 0.9], roughness: 0.6, name: 'rotor blur' })));
  scene.meshes.push({ name: 'ru_drone_rotors', gltf: `${KIT}/ru_drone_rotors.glb` });
  for (let seat = 0; seat < SEATS; seat++) {
    const build = BUILDS[seat], name = 'ru_kart_' + seat;
    mergeGlb(path.join(root, KIT, name + '.glb'), name, ['frame', ...build.parts].filter(p => catalog['ru_' + p]).map(p => ({ glb: glb('ru_' + p), at: [0, 0, 0] })));
    scene.meshes.push({ name, gltf: `${KIT}/${name}.glb` });
    add({ name: 'kart ' + seat, mesh: name, position: [0, hidden, 0], scale: [0.004, 0.004, 0.004], castShadows: true, components: [{ type: 'RaceUnit', Seat: seat, Part: BODY }] });
    piece('ru_wheel_f_' + build.wheels, { Seat: seat, Part: WHEEL_FL }); piece('ru_wheel_f_' + build.wheels, { Seat: seat, Part: WHEEL_FR });
    piece('ru_wheel_r_' + build.wheels, { Seat: seat, Part: WHEEL_RL }); piece('ru_wheel_r_' + build.wheels, { Seat: seat, Part: WHEEL_RR });
    piece('ru_steer', { Seat: seat, Part: STEER });
    piece('ru_turbo', { Seat: seat, Part: TURBO }); piece('ru_drum', { Seat: seat, Part: DRUM }); piece('ru_rocket', { Seat: seat, Part: ROCKET });
    piece('ru_drone', { Seat: seat, Part: DRONE });
    if (catalog.ru_drone) add({ name: 'drone rotors', mesh: 'ru_drone_rotors', position: [0, hidden, 0], scale: [0.004, 0.004, 0.004], castShadows: false, components: [{ ...scene.entities.at(-1).components[0], Part: ROTORS }] });
    add({ name: 'rescue cable', mesh: 'disc', material: scene.materials.some(m => m.name === 'ru_cable') ? 'ru_cable' : (scene.materials.push({ name: 'ru_cable', color: [0.05, 0.05, 0.06, 1], roughness: 0.5, metallic: 0.6 }), 'ru_cable'),
      position: [0, hidden, 0], scale: [0.004, 0.004, 0.004], castShadows: false, components: [{ type: 'RaceUnit', Seat: seat, Part: CABLE }] });
  }
  // (the boxes of a row are told apart by their wrapping)
  for (let box = 0; box < 10; box++) piece('ru_box_' + (1 + box % 2), { Seat: box, Part: BOX }, true);
  for (let slot = 0; slot < THINGS; slot++) { piece('ru_slick_' + (1 + slot % 2), { Seat: slot, Part: SLICK }); piece('ru_rocket', { Seat: slot, Part: FLYING }); }
}
