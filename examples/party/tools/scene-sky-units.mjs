// scene-sky-units.mjs — what flies over the skyline's model city and what it carries: a helicopter for every seat (its
// body, its main rotor, the blur of that rotor as a disc as wide as Sky.Girth, its tail rotor, and its wreck) and the
// eight things a piece of cargo can be, once for each of the three pieces. Code/SkyUnit.gs puts each where Code/Sky.gs
// has its seat or its piece.
import path from 'node:path';
import { mergeGlb, lathe } from './merge-glb.mjs';

export const packs = ({ source, downloads }) => ({
  palm: { dir: path.join(downloads, 'POLYGON_Palm_City_SourceFiles_v3', 'SourceFiles'), fbx: 'Models', lists: ['MaterialList_PolygonPalmCity.txt'], prefix: 'palm_' },
  town: { dir: path.join(source, 'POLYGON_Town_SourceFiles_v7'), fbx: 'FBX', lists: ['MaterialList_PolygonTown.txt'], prefix: 'town_' },
  valentine: { dir: path.join(source, 'POLYGON_Valentines_SourceFiles_v1', 'SourceFiles'), fbx: 'FBX', lists: ['MaterialList_PolygonValentines.txt'], prefix: 'val_' },
});

export const assets = {
  su_heli_body: ['palm:SM_Veh_Helicopter_01', { drop: 'Blades' }], su_heli_rotor: ['palm:SM_Veh_Helicopter_01', { keep: 'Blades_01$' }], su_heli_tail: ['palm:SM_Veh_Helicopter_01', { keep: 'Blades_02$' }],
  su_heli_wreck: 'apoc:SM_Prop_Helicopter_Crashed_01',
  su_cargo_crate: 'palm:SM_Prop_Crate_01', su_cargo_piano: 'town:SM_Prop_Piano_01', su_cargo_toilet: 'palm:SM_Prop_Toilet_01', su_cargo_car: 'city:SM_Veh_Car_Small_01',
  su_cargo_safe: 'town:SM_Prop_Safe_01', su_cargo_teddy: 'valentine:SM_Prop_Teddy_01', su_cargo_sofa: 'palm:SM_Prop_Couch_01', su_cargo_vending: 'town:SM_Prop_VendingMachine_01',
};

export const BODY = 0, ROTOR = 1, DISC = 2, TAIL = 3, WRECK = 4;
/** The eight things, in Sky.CargoIs.x's order. */
export const KINDS = ['crate', 'piano', 'toilet', 'car', 'safe', 'teddy', 'sofa', 'vending'];
/** The main rotor in the model's own metres: its mast's foot on the roof, and how far its blades reach. */
export const HUB = [0, 3.55, -0.05], REACH = 6.19;
/** Every thing is brought to one bulk: the side of the cube that would hold as much as its own box, metres. */
const BULK = 0.62;
const SEATS = 8, CARGOS = 3;

export default function ({ scene, add, place, catalog, level, root, KIT }) {
  const hidden = level(7) - 80;
  mergeGlb(path.join(root, KIT, 'su_rotor_disc.glb'), 'su_rotor_disc', [{ prim: lathe([[0, -0.01], [REACH, 0], [0, 0.01]], 48), at: HUB, color: [1, 1, 1], roughness: 0.6, name: 'rotor blur' }]);
  scene.meshes.push({ name: 'su_rotor_disc', gltf: `${KIT}/su_rotor_disc.glb` });
  const piece = (key, part) => {
    const asset = place(key, 0, 0, 0, { y: hidden, scale: 0.004, shadows: part.Part === BODY || part.Part === WRECK });
    if (!asset) return;
    for (const e of scene.entities.slice(-asset.parts.length)) e.components = [{ type: 'SkyUnit', ...part }];
  };
  for (let seat = 0; seat < SEATS; seat++) {
    piece('su_heli_body', { Seat: seat, Part: BODY });
    piece('su_heli_rotor', { Seat: seat, Part: ROTOR });
    add({ name: 'rotor disc', mesh: 'su_rotor_disc', position: [0, hidden, 0], scale: [0.004, 0.004, 0.004], castShadows: false, components: [{ type: 'SkyUnit', Seat: seat, Part: DISC }] });
    piece('su_heli_tail', { Seat: seat, Part: TAIL });
    piece('su_heli_wreck', { Seat: seat, Part: WRECK });
  }
  for (let slot = 0; slot < CARGOS; slot++) KINDS.forEach((kind, k) => {
    const key = 'su_cargo_' + kind, asset = catalog[key];
    if (!asset) return;
    const wide = asset.max.map((v, c) => v - asset.min[c]), size = BULK / Math.cbrt(wide[0] * wide[1] * wide[2]);
    place(key, 0, 0, 0, { y: hidden, scale: 0.004, shadows: true });
    for (const e of scene.entities.slice(-asset.parts.length))
      e.components = [{ type: 'SkyCargo', Slot: slot, Kind: k, Size: +size.toFixed(5), Base: [(asset.min[0] + asset.max[0]) / 2, asset.min[1], (asset.min[2] + asset.max[2]) / 2].map(v => +v.toFixed(4)), Tall: +(wide[1] * size).toFixed(4) }];
  });
}
