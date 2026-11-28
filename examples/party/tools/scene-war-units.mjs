// scene-war-units.mjs — what every seat is on the war room's table besides its own body: a tank (its hull and its
// turret and its barrel apart, so the gun can rise), a jet, the wreck of each, and the launcher the soldier carries.
// Code/WarUnit.gs puts each where Code/War.gs has its seat; Code/Revelers.gs holds the launcher.
import path from 'node:path';

export const packs = ({ source }) => ({
  mil: { dir: path.join(source, 'POLYGON_Military_SourceFiles_v5 (1)'), fbx: 'Fbx', lists: ['MaterialList_PolygonMilitary.txt'], prefix: 'mil_' },
});

export const assets = {
  war_tank_hull: ['mil:SM_Veh_Tank_USA_01', { drop: 'Turret' }], war_tank_turret: ['mil:SM_Veh_Tank_USA_01', { keep: 'Turret', drop: 'Barrel' }], war_tank_barrel: ['mil:SM_Veh_Tank_USA_01', { keep: 'Barrel' }],
  war_tank_wreck: 'mil:SM_Veh_Tank_USA_Destroyed_01',
  war_jet: ['mil:SM_Veh_Jet_01', { drop: 'Wheel_Gear' }], war_jet_wreck: 'mil:SM_Veh_Jet_Destroyed_01',
  war_launcher: 'mil:SM_Wep_RocketLauncher_01',
};

export const IDS = { launchers: 700200 };
export const HULL = 0, TURRET = 1, BARREL = 2, JET = 3, TANK_WRECK = 4, JET_WRECK = 5;
const SEATS = 8;

export default function ({ scene, add, place, catalog, level }) {
  const hidden = level(6) - 80;
  const piece = (key, part) => {
    const asset = place(key, 0, 0, 0, { y: hidden, scale: 0.004, shadows: true });
    if (!asset) return;
    for (const e of scene.entities.slice(-asset.parts.length)) e.components = [{ type: 'WarUnit', ...part }];
  };
  for (let seat = 0; seat < SEATS; seat++) {
    piece('war_tank_hull', { Seat: seat, Part: HULL });
    piece('war_tank_turret', { Seat: seat, Part: TURRET });
    piece('war_tank_barrel', { Seat: seat, Part: BARREL });
    piece('war_jet', { Seat: seat, Part: JET });
    piece('war_tank_wreck', { Seat: seat, Part: TANK_WRECK });
    piece('war_jet_wreck', { Seat: seat, Part: JET_WRECK });
  }
  const launcher = catalog.war_launcher?.parts[0];
  if (launcher) {
    scene.meshes.push({ name: 'war_launcher', gltf: launcher.glb });
    for (let seat = 0; seat < SEATS; seat++) add({ id: IDS.launchers + seat, name: 'launcher ' + seat, mesh: 'war_launcher', position: [0, -400, 0], visible: false, castShadows: false });
  }
}
