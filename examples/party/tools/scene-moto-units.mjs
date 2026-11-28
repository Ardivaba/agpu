// scene-moto-units.mjs — the dirt track's bikes: a motocross bike for every seat, Synty's own (Pro Racer's dirt bike,
// which comes apart), each seat its own build of it: one of three sets of body panels, one of three front mudguards
// and one of three number plates, all converted in the plain white livery, which Code/MotoUnit.gs paints in the
// seat's colour. A bike is six entities so that it can work: the frame with its engine, tank, seat and body panels;
// the handlebars with the fork's upper legs, the number plate and a high mudguard; the fork's lower legs (with the
// low mudguard, where the build has that one); the swingarm; and the two wheels. Code/MotoUnit.gs puts each where
// Code/Moto.gs has its seat. MotoBike (in Code/MotoUnit.gs) has the model's measures (hubs, pivots, pegs, grips):
// the build says so if the model's wheels are not where it has them.
import fs from 'node:fs';
import path from 'node:path';
import { mergeGlb } from './merge-glb.mjs';

export const packs = ({ source }) => ({
  pracer: { dir: path.join(source, 'POLYGON_Pro_Racer_SourceFiles_v3', 'SourceFiles'), fbx: 'FBX', lists: ['MaterialList_PolygonProRacer.txt', 'MaterialList_PolygonGeneric.txt'], prefix: 'pracer_' },
});

// the livery every part is converted in: its plastics are white, the rest of the palette as ever
const WHITE = { slots: { vehicleglass: { color: [0.16, 0.2, 0.24, 1], roughness: 0.15, metallic: 0.5 }, '*': { tex: 'polygonproracer_vehicletexture_19_white' } } };
const bike = keep => ['pracer:SM_Veh_Dirtbike_01', { ...WHITE, keep }];
const three = (key, stem) => Object.fromEntries([1, 2, 3].map(n => [`${key}_${n}`, bike(`${stem}_0${n}`)]));
export const assets = {
  mu_frame: bike('^SM_Veh_Dirtbike_01$'), mu_swing: bike('Rear_Shock'), mu_bars: bike('Handlebars'), mu_fork: bike('Front_Shock'),
  mu_wheel_f: bike('Wheel_Front'), mu_wheel_r: bike('Wheel_Rear'),
  ...three('mu_body', 'Panel_Body'), ...three('mu_guard', 'Panel_Mudguard'), ...three('mu_plate', 'Panel_Front'),
};

/** A seat's build: its body panels, its front mudguard (3 is the low one, on the fork's lower legs) and its number plate. */
export const BUILDS = [
  { body: 1, guard: 1, plate: 1 }, { body: 2, guard: 2, plate: 2 }, { body: 3, guard: 1, plate: 3 }, { body: 1, guard: 3, plate: 2 },
  { body: 2, guard: 1, plate: 3 }, { body: 3, guard: 2, plate: 1 }, { body: 1, guard: 2, plate: 3 }, { body: 2, guard: 3, plate: 1 },
];
export const FRAME = 0, BARS = 1, FORK = 2, SWING = 3, WHEEL_F = 4, WHEEL_R = 5;
const LOW_GUARD = 3;

export default function ({ scene, add, catalog, level, root, KIT }) {
  const hidden = level(11) - 80, code = path.join(root, 'Code/MotoUnit.gs');
  if (!catalog.mu_frame || !fs.existsSync(code)) { console.log('build: no dirt bike, the dirt track has no bikes'); return; }
  const glb = key => path.join(root, catalog[key].parts[0].glb);
  const baked = (name, keys) => {
    if (!scene.meshes.some(m => m.name === name)) {
      mergeGlb(path.join(root, KIT, name + '.glb'), name, keys.filter(key => catalog[key]).map(key => ({ glb: glb(key), at: [0, 0, 0] })));
      scene.meshes.push({ name, gltf: `${KIT}/${name}.glb` });
    }
    return name;
  };
  const piece = (mesh, seat, part, shadows) => add({ name: `bike ${seat} part ${part}`, mesh, position: [0, hidden, 0], scale: [0.004, 0.004, 0.004], castShadows: shadows, components: [{ type: 'MotoUnit', Seat: seat, Part: part }] });
  BUILDS.forEach((build, seat) => {
    const low = build.guard === LOW_GUARD;
    piece(baked(`mu_frame_b${build.body}`, ['mu_frame', `mu_body_${build.body}`]), seat, FRAME, true);
    piece(baked(`mu_bars_p${build.plate}${low ? '' : '_g' + build.guard}`, ['mu_bars', `mu_plate_${build.plate}`, ...(low ? [] : [`mu_guard_${build.guard}`])]), seat, BARS, true);
    piece(baked(low ? 'mu_fork_low' : 'mu_fork_bare', ['mu_fork', ...(low ? [`mu_guard_${LOW_GUARD}`] : [])]), seat, FORK, false);
    piece(baked('mu_swing_arm', ['mu_swing']), seat, SWING, false);
    piece(baked('mu_wheel_front', ['mu_wheel_f']), seat, WHEEL_F, true);
    piece(baked('mu_wheel_rear', ['mu_wheel_r']), seat, WHEEL_R, true);
  });
  // (MotoBike's hubs are the middles of the wheels as converted)
  const middle = key => [1, 2].map(c => +((catalog[key].min[c] + catalog[key].max[c]) / 2).toFixed(3)), source = fs.readFileSync(code, 'utf8');
  for (const [name, key] of [['HubF', 'mu_wheel_f'], ['HubR', 'mu_wheel_r']]) {
    const written = new RegExp(name + ' => new Vector3\\( 0f, (-?[0-9.]+)f, (-?[0-9.]+)f \\)').exec(source), [y, z] = middle(key);
    if (written && (Math.abs(+written[1] - y) > 0.002 || Math.abs(+written[2] - z) > 0.002)) console.log(`build: MotoBike.${name} in Code/MotoUnit.gs should be new Vector3( 0f, ${y}f, ${z}f )`);
  }
}
