// scene-soccer.mjs — storey 14, the pitch: a small stadium. tools/soccer-layout.mjs has the pitch's numbers
// (Code/Soccer.gs is their rule) and tools/soccer-art.mjs prints the ground (the mown turf, its lines, the track
// round it), the sponsors' boards and the scoreboard. The ground is ten by ten plates and an apron under the goals
// of the two open sides, each printed with its part of the sheet. Every one of the eight sides has two meshes on
// it, built in the side's own frame (x along the goal line, z out of the pitch, the goal line's middle at the
// origin) and shown one or the other by SoccerPiece: the goal (the Military pack's frame stretched so its posts'
// middles are Soccer.Mouth either side, its front face on the goal line, Soccer.Deep deep and Soccer.High high, taped
// in the seat's colour, a patch of turf in that colour before it, boards either side of it) when the seat plays,
// boards right across when it does not. No net is modelled: SoccerNet hangs it. The two balls wait out of sight for
// SoccerPiece. The far wing and the side wing are grandstands with their crowd, the scoreboard on the far
// wall over its stand; floodlight masts stand at three corners of the square (not the camera's) and corner flags at the
// pitch's eight. Nothing hangs over the pitch: its light comes from lamps with no fitting, 12.5 m up.
import fs from 'node:fs';
import path from 'node:path';
import { BACK, MID, WING_MID, SIDE as WALL_LONG, WING } from './scene-building.mjs';
import { mergeGlb, readGlb, quad } from './merge-glb.mjs';
import { STOREY, HALF, APOTHEM, MOUTH, DEEP, HIGH, POST, BALL, SEATS, eighth, out, SIDE, CORNER, COLOURS, PALETTE, rgb, GROUND, PATCH, BOARD, SCORE, ART, stamp } from './soccer-layout.mjs';

export const PLATES = 10, PLATE = HALF * 2 / PLATES, APRON = 1.2;
/** The Military pack's goal: its posts' middles are this far apart in the model. */
const POSTS_APART = 3.56;

const pracer = (name, o) => o ? ['pracer:SM_' + name, o] : 'pracer:SM_' + name;
export const assets = {
  sc_goal: 'mil:SM_Prop_GoalPosts_01', sc_ball: 'shops:SM_Prop_Sport_Soccer_Ball_01',
  sc_screen_2: pracer('Prop_Screen_02', { glow: [1.5, 1.5, 1.5] }), sc_speakers: pracer('Prop_Speakers_01'),
};

const FLOOD = [0.94, 0.97, 1], STAND = [1, 0.93, 0.82];
const WHITE = { color: [0.93, 0.93, 0.9], roughness: 0.4, name: 'soccer_frame' }, BODY = { color: [0.07, 0.075, 0.09], roughness: 0.6, name: 'soccer_board_body' }, CAP = { color: [0.8, 0.81, 0.84], roughness: 0.4, metallic: 0.5, name: 'soccer_board_cap' };

export default function ({ scene, add, place, box, sheet, lamp, material, texture, level, catalog, quat, root, KIT }) {
  const Y = level(STOREY);
  const stamped = path.join(root, KIT, ART.stamp);
  if (!fs.existsSync(stamped)) { console.log('build: the pitch has no art yet (node tools/soccer-art.mjs), the pitch is left out'); return; }
  if (JSON.parse(fs.readFileSync(stamped, 'utf8')).stamp !== stamp()) console.log('build: the pitch has moved since its art was drawn: node tools/soccer-art.mjs');
  if (!catalog.sc_goal || !catalog.sc_ball) { console.log('build: the goal and the ball are not converted, the pitch is left out'); return; }

  const mesh = (name, items) => {
    const file = `${KIT}/${name}.glb`;
    mergeGlb(path.join(root, file), name, items.filter(Boolean));
    scene.meshes.push({ name, gltf: file });
    return name;
  };
  /** A model by its bounds: (cx, cz) is the middle of its footprint, o.up its foot over the floor. */
  const origin = (key, cx, cz, yaw, o) => {
    const a = catalog[key], s = Array.isArray(o.scale) ? o.scale : [o.scale ?? 1, o.scale ?? 1, o.scale ?? 1], turn = yaw * Math.PI / 180;
    const mx = (a.min[0] + a.max[0]) / 2 * s[0], mz = (a.min[2] + a.max[2]) / 2 * s[2];
    return [cx - (mx * Math.cos(turn) + mz * Math.sin(turn)), (o.up ?? 0) - a.min[1] * s[1], cz - (-mx * Math.sin(turn) + mz * Math.cos(turn))];
  };
  const put = (key, cx, cz, yaw = 0, o = {}) => { if (!catalog[key]) return place(key, 0, 0); const [x, y, z] = origin(key, cx, cz, yaw, o); return place(key, x, z, yaw, { ...o, y: Y + y }); };
  const FALLS = [{ type: 'FloorPiece', Storey: STOREY }], falls = () => FALLS.map(c => ({ ...c }));
  const fallen = (key, cx, cz, yaw = 0, o = {}) => put(key, cx, cz, yaw, { ...o, components: FALLS });

  material('soccer_track', { color: [...rgb(PALETTE.track), 1], roughness: 0.9 });
  material('soccer_wall', { texture: texture('shops', 'polygonshops_building_concrete_blocks_01'), color: [0.78, 0.8, 0.84, 1], roughness: 0.85 });
  material('soccer_band', { color: [0.07, 0.3, 0.14, 1], roughness: 0.6 });
  material('soccer_steel', { color: [0.42, 0.44, 0.48, 1], roughness: 0.4, metallic: 0.6 });

  // ---- the ground: plates printed with their part of the sheet, an apron under the goals of the two open sides, the track on into the wings ----
  const R = GROUND.reach, uv = (x, z) => [(x + R) / (2 * R), (z + R) / (2 * R)];
  const printed = (name, x0, z0, x1, z1) => {
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, hx = (x1 - x0) / 2, hz = (z1 - z0) / 2;
    const plate = mesh(name, [
      { box: [hx * 2, 0.3, hz * 2], at: [0, -0.16, 0], color: [0.16, 0.1, 0.07], roughness: 0.9, name: 'soccer_earth' },
      { prim: quad([[-hx, 0, -hz], [hx, 0, -hz], [hx, 0, hz], [-hx, 0, hz]], [uv(x0, z0), uv(x1, z0), uv(x1, z1), uv(x0, z1)], [0, 1, 0]), at: [0, 0, 0], uri: ART.turf, roughness: 0.92, name: 'soccer_turf' },
    ]);
    add({ name: 'pitch', mesh: plate, position: [+cx.toFixed(3), Y, +cz.toFixed(3)], rotation: quat(0), scale: [1, 1, 1], castShadows: false, components: falls() });
  };
  for (let j = 0; j < PLATES; j++) for (let i = 0; i < PLATES; i++) printed(`soccer_set_plate_${i}${j}`, -HALF + i * PLATE, -HALF + j * PLATE, -HALF + (i + 1) * PLATE, -HALF + (j + 1) * PLATE);
  for (let n = -2; n < 2; n++) { printed(`soccer_set_apron_x${n + 2}`, HALF, n * PLATE, HALF + APRON, (n + 1) * PLATE); printed(`soccer_set_apron_z${n + 2}`, n * PLATE, HALF, (n + 1) * PLATE, HALF + APRON); }
  sheet('track', 'up', [WING_MID, Y, MID], [WING, WALL_LONG], 'soccer_track', 4);
  sheet('track', 'up', [0, Y, WING_MID], [HALF * 2, WING], 'soccer_track', 4);

  // ---- the eight sides: a goal for a seat that plays, boards right across for one that does not ----
  /** A length of board from x0 to x1 along a side, printed inside and out with that side's strip of sponsors. */
  const board = (strip, x0, x1) => {
    const top = BOARD.high, z0 = 0.02, z1 = z0 + BOARD.thick, v = y => (strip * BOARD.row + (top - y)) / BOARD.long, inner = x => (SIDE - x) / BOARD.long, outer = x => (x + SIDE) / BOARD.long;
    const face = { uri: ART.boards, roughness: 0.5, emissive: [0.12, 0.12, 0.12], emissiveUri: ART.boards, name: 'soccer_boards' };
    return [
      { box: [x1 - x0, top - 0.04, BOARD.thick], at: [(x0 + x1) / 2, (top - 0.04) / 2, (z0 + z1) / 2], ...BODY },
      { box: [x1 - x0 + 0.04, 0.05, BOARD.thick + 0.06], at: [(x0 + x1) / 2, top - 0.015, (z0 + z1) / 2], ...CAP },
      { prim: quad([[x1, 0, z0 - 0.004], [x0, 0, z0 - 0.004], [x0, top - 0.04, z0 - 0.004], [x1, top - 0.04, z0 - 0.004]], [[inner(x1), v(0)], [inner(x0), v(0)], [inner(x0), v(top - 0.04)], [inner(x1), v(top - 0.04)]], [0, 0, -1]), at: [0, 0, 0], ...face },
      { prim: quad([[x0, 0, z1 + 0.004], [x1, 0, z1 + 0.004], [x1, top - 0.04, z1 + 0.004], [x0, top - 0.04, z1 + 0.004]], [[outer(x0), v(0)], [outer(x1), v(0)], [outer(x1), v(top - 0.04)], [outer(x0), v(top - 0.04)]], [0, 0, 1]), at: [0, 0, 0], ...face },
    ];
  };
  const g = catalog.sc_goal, sx = 2 * MOUTH / POSTS_APART, sy = HIGH / (g.max[1] - g.min[1]), sz = DEEP / (g.max[2] - g.min[2]);
  const frame = readGlb(path.join(root, g.parts[0].glb)).map(p => ({ prim: p, at: [(g.min[0] + g.max[0]) / 2 * sx, -g.min[1] * sy, g.max[2] * sz], yaw: 180, scale: [sx, sy, sz], ...WHITE }));
  const BAR = HIGH - 0.06 * sy, SLEEVE = POST + 0.04;
  for (let k = 0; k < SEATS; k++) {
    const e = eighth(k), [ox, oz] = out(k), at = [+(ox * APOTHEM).toFixed(4), Y, +(oz * APOTHEM).toFixed(4)], colour = COLOURS[k];
    const deep = colour.map(v => +(v ** 1.7 * 0.85).toFixed(3)), tape = { color: deep, roughness: 0.4, name: 'soccer_tape_' + k };
    const goal = mesh('soccer_set_goal_' + k, [
      ...frame,
      ...[-MOUTH, MOUTH].flatMap(x => [0.55, 1.3, 2.05].map(y => ({ box: [SLEEVE, 0.5, SLEEVE], at: [x, y, POST / 2], ...tape }))),
      ...[-1.8, -0.6, 0.6, 1.8].map(x => ({ box: [0.6, SLEEVE, SLEEVE], at: [x, BAR, POST / 2], ...tape })),
      { box: [PATCH.wide * 2, 0.014, PATCH.deep], at: [0, 0.009, -PATCH.deep / 2 - 0.13], color: deep, roughness: 0.9, name: 'soccer_patch_' + k },
      ...board(e, -SIDE, -MOUTH - BOARD.off), ...board(e, MOUTH + BOARD.off, SIDE),
    ]);
    const across = mesh('soccer_set_board_' + e, board(e, -SIDE, SIDE));
    add({ name: 'pitch goal', mesh: goal, position: at, rotation: quat(e * 45), scale: [1, 1, 1], castShadows: true, components: [{ type: 'SoccerPiece', Kind: 1, Index: k }] });
    add({ name: 'pitch boards', mesh: across, position: at, rotation: quat(e * 45), scale: [1, 1, 1], castShadows: true, components: [{ type: 'SoccerPiece', Kind: 2, Index: k }] });
  }
  // the corners: a post where two sides' boards meet, a flag on it
  for (let n = 0; n < 8; n++) {
    const turn = Math.PI / 8 + n * Math.PI / 4, x = Math.sin(turn) * (CORNER + 0.16), z = Math.cos(turn) * (CORNER + 0.16);
    box('pitch corner', [x, Y + 0.45, z], [0.36, 0.9, 0.36], 'soccer_steel', { yaw: 22.5 + n * 45, components: FALLS });
    fallen(n % 2 ? 'rh_flag_2' : 'rh_flag_3', x, z, 22.5 + n * 45 + 90, { up: 0.9, scale: 0.42 });
  }

  // ---- the balls, out of sight until SoccerPiece has them ----
  const b = catalog.sc_ball, bs = 2 * BALL / (b.max[0] - b.min[0]);
  const ball = mesh('soccer_set_ball', [{ glb: path.join(root, b.parts[0].glb), at: [0, 1, 2].map(c => -(b.min[c] + b.max[c]) / 2 * bs), scale: bs }]);
  for (let i = 0; i < 2; i++) add({ name: 'pitch ball', mesh: ball, position: [0, Y - 600, 0], rotation: quat(0), scale: [1, 1, 1], castShadows: true, components: [{ type: 'SoccerPiece', Kind: 0, Index: i }] });

  // ---- the floodlights: masts at three corners of the square, the light itself from lamps with no fitting over the pitch ----
  for (const [x, z, yaw] of [[-12.5, -12.5, 45], [12.4, -12.5, -45], [-12.5, 12.4, 135]]) fallen('rh_light_stadium_4', x, z, yaw, { scale: 1.45 });
  for (const [x, z] of [[-5.5, -5.5], [5.5, -5.5], [-5.5, 5.5], [5.5, 5.5]]) lamp(x, Y + 12.5, z, FLOOD, 1.7, 24, { dir: [0, -1, 0], cone: 0.3, radius: 0.5 });
  lamp(BACK + 1.2, Y + 9.5, 6, FLOOD, 1, 38, { dir: [0.85, -0.45, -0.25], cone: 0.7, radius: 0.35, shadows: false });
  lamp(6, Y + 9.5, BACK + 1.2, FLOOD, 1, 38, { dir: [-0.25, -0.45, 0.85], cone: 0.7, radius: 0.35, shadows: false });

  // ---- the walls: pale block, a green band, the sponsors again high up ----
  sheet('stadium wall', '+x', [BACK + 0.02, Y + 3, MID], [WALL_LONG, 6], 'soccer_wall', 3);
  sheet('stadium wall', '+z', [MID, Y + 3, BACK + 0.02], [WALL_LONG, 6], 'soccer_wall', 3);
  box('stadium wall', [BACK + 0.05, Y + 5.6, MID], [0.06, 0.8, WALL_LONG], 'soccer_band', { shadows: false }); box('stadium wall', [MID, Y + 5.6, BACK + 0.05], [WALL_LONG, 0.8, 0.06], 'soccer_band', { shadows: false });

  // ---- the grandstands: Synty's bleachers side by side along both wings, the crowd on their rows ----
  const FRONT = -16.1, rows = [[0.52, -1.1], [1.05, -2.05], [1.61, -3.12], [2.15, -4.22]];   // the model's own footboards: height, depth from its front
  const lip = catalog.rh_bleachers_1 ? catalog.rh_bleachers_1.max[2] : 0.37;
  for (let n = 0; n < 5; n++) {
    const t = -12.5 + n * 5;
    place('rh_bleachers_1', t, FRONT - lip, 0, { y: Y }); place('rh_bleachers_1', FRONT - lip, -t, 90, { y: Y });
    rows.forEach(([up, deep], k) => [0, 1].forEach(half => {
      const key = `rh_crowd_group_${(n + k + half * 2) % 4 + 1}`, wide = (catalog[key] ? catalog[key].max[0] : 3) * 0.72, a = 0.15 + half * 2.45 + ((n * 7 + k * 3 + half) % 3) * 0.5 * Math.max(2.3 - wide, 0);
      place(key, t + a, FRONT - lip + deep, 0, { y: Y + up, scale: 0.72, shadows: false });
      place(`rh_crowd_group_${(n + k + half * 2 + 1) % 4 + 1}`, FRONT - lip + deep, -t - a, 90, { y: Y + up, scale: 0.72, shadows: false });
    }));
  }
  [-10, 0, 10].forEach((t, n) => { lamp(t, Y + 6.2, -17.5, STAND, 1.7, 13, { shadows: n === 1, radius: 0.35 }); lamp(-17.5, Y + 6.2, t, STAND, 1.7, 13, { shadows: n === 1, radius: 0.35 }); });
  put('rh_flag_4', 11.6, -14.8, 0, { scale: 0.9 }); put('rh_flag_4', -14.8, 11.4, 90, { scale: 0.9 });
  put('rh_camera_tripod', -4.2, -14.6, 180); put('rh_camera_tripod', -14.6, 3.8, 270); put('sc_speakers', 12.2, -14.9, -20, { up: 0 }); put('sc_speakers', -14.9, 12.2, 110, { up: 0 });

  // ---- the scoreboard, on the far wall over the stand ----
  const SC = -4.5, fit = Math.min(1, (SCORE.wide + 0.6) / ((catalog.sc_screen_2?.max[0] ?? 6.8) * 2));
  put('sc_screen_2', SC, BACK + 0.25, 0, { up: 4.3, scale: [fit, (SCORE.high + 0.5) / (catalog.sc_screen_2?.max[1] ?? 6.2), 0.5], shadows: false });
  const face = mesh('soccer_set_score', [{ prim: quad([[-SCORE.wide / 2, 0, 0], [SCORE.wide / 2, 0, 0], [SCORE.wide / 2, SCORE.high, 0], [-SCORE.wide / 2, SCORE.high, 0]], [[0, 1], [1, 1], [1, 0], [0, 0]], [0, 0, 1]), at: [0, 0, 0], uri: ART.score, emissive: [1.5, 1.5, 1.5], emissiveUri: ART.score, roughness: 0.3, name: 'soccer_score' }]);
  add({ name: 'scoreboard', mesh: face, position: [SC, Y + 4.55, BACK + 0.45], rotation: quat(0), scale: [1, 1, 1], castShadows: false });
}
