// scene-arcade.mjs — storey 5, the arcade: the play square is a pinball table the players stand on. Everything on
// it is laid out from tools/arcade-table.mjs (the rules' own numbers) and tools/arcade-layout.mjs (the lamp windows,
// the backbox): a playfield of eight by eight plates printed by tools/arcade-art.mjs, the walls, the guide rails,
// the bumpers, flippers, slingshots, rollover pads, the plunger and its lane, the drain's chute, the cabinet's edge
// on the camera's two sides. Each is one mesh with an ArcadePiece, which moves it and takes it down with the floor.
// The backbox stands on the -z wing, the display at its foot on the playfield's top wall; the -x wing is the arcade's hall.
import fs from 'node:fs';
import path from 'node:path';
import { BACK, MID, WING_MID, SIDE, WING } from './scene-building.mjs';
import { mergeGlb, lathe, extrude, quad, star } from './merge-glb.mjs';
import { HALF, LANE, MIDDLE, BALL, BUMPERS, FLIPPERS, RAILS, TARGETS, DRAIN, PLUNGER } from './arcade-table.mjs';
import { STOREY, PALETTE, rgb, SEATS, CLUSTER, PAD, BULLSEYE, SLINGS, BACKBOX, DISPLAY, INSERTS, ART, stamp } from './arcade-layout.mjs';

export { INSERTS, DISPLAY, BACKBOX, CLUSTER, PAD, BULLSEYE, SLINGS };
export const PLATES = 8, PLATE = HALF * 2 / PLATES, WALL = 1.6, RAIL = 1.1, BUMPER_HIGH = 2.14, FLIPPER_HIGH = 1.06;
/** ArcadePiece.Kind. */
export const KIND = { fixed: 0, bumper: 1, flipper: 2, sling: 3, pad: 4, plunger: 5, floor: 6, marquee: 7 };

export const packs = ({ source }) => ({
  sracer: { dir: path.join(source, 'POLYGON_Street_Racer_SourceFiles_v3', 'SourceFiles'), fbx: 'FBX', lists: ['MaterialList_PolygonStreetRacer.txt'], prefix: 'sracer_' },
  pracer: { dir: path.join(source, 'POLYGON_Pro_Racer_SourceFiles_v3', 'SourceFiles'), fbx: 'FBX', lists: ['MaterialList_PolygonProRacer.txt', 'MaterialList_PolygonGeneric.txt'], prefix: 'pracer_' },
  town: { dir: path.join(source, 'POLYGON_Town_SourceFiles_v7'), fbx: 'FBX', lists: ['MaterialList_PolygonTown.txt'], prefix: 'town_' },
});
const shop = (name, glow) => glow ? ['shops:' + name, { glow: [glow, glow, glow] }] : 'shops:' + name;
export const assets = {
  ar_machine_basic: shop('SM_Prop_Arcade_Machine_Basic_01', 0.7), ar_machine_snow: shop('SM_Prop_Arcade_Machine_Snow_01', 0.7), ar_machine_space: shop('SM_Prop_Arcade_Machine_Space_01', 0.7), ar_machine_zombie: shop('SM_Prop_Arcade_Machine_Zombie_01', 0.7),
  ar_claw: shop('SM_Prop_Arcade_Claw_01', 0.6), ar_hoops: shop('SM_Prop_Arcade_Hoops_01', 0.5), ar_hockey: shop('SM_Prop_Arcade_Air_Hockey_Table_01', 0.4), ar_hockey_b: shop('SM_Prop_Arcade_Air_Hockey_Table_02', 0.4),
  ar_bike: shop('SM_Prop_Arcade_Bike_Racing_01', 0.5), ar_car: shop('SM_Prop_Arcade_Car_Racing_01', 0.5), ar_dance: shop('SM_Prop_Arcade_Dance_01', 0.7), ar_bowling: shop('SM_Prop_Arcade_Bowling_01', 0.5), ar_robot: shop('SM_Prop_Arcade_Robot_01', 0.5),
  ar_gumball: shop('SM_Prop_Gumball_Machine_01'), ar_atm: shop('SM_Prop_ATM_Back_01', 0.6), ar_desk: shop('SM_Prop_Shop_Desk_03'), ar_register: shop('SM_Prop_Shop_Cash_Register_01'),
  ar_shelf_a: shop('SM_Prop_Shop_Shelf_01'), ar_shelf_b: shop('SM_Prop_Shop_Shelf_03'), ar_case: shop('SM_Prop_Shop_Case_01'), ar_plinth: shop('SM_Prop_Shop_Plinth_01_Med'),
  ar_win_me: shop('SM_Prop_Sign_Win_Me_01', 2.5), ar_bear: shop('SM_Prop_Bear_Statue_01'), ar_queue_post: shop('SM_Prop_Queue_Barrier_Post_01'), ar_stool: shop('SM_Prop_Bar_Stool_01'),
  ...Object.fromEntries([1, 2, 3, 4, 5].map(n => ['ar_tube_' + n, ['sracer:SM_Prop_NeonLight_Large_0' + n, { glow: [4, 4, 4] }]])),
  ar_speakers_tall: 'pracer:SM_Prop_Speakers_Tall_01', ar_speakers: 'pracer:SM_Prop_Speakers_01', ar_trophy_a: 'pracer:SM_Prop_Trophy_01', ar_trophy_b: 'pracer:SM_Prop_Trophy_03', ar_trophy_c: 'pracer:SM_Prop_Trophy_05',
  ar_balloon_a: 'pracer:SM_Prop_Balloon_01', ar_balloon_b: 'pracer:SM_Prop_Balloon_02', ar_bunting: 'pracer:SM_Prop_Bunting_01', ar_light_strip: ['pracer:SM_Prop_Light_Strip_01', { glow: [3, 3, 3] }],
  ar_console: 'town:SM_Prop_Game_Console_01', ar_icecream: ['town:SM_Prop_Icecream_Freezer_01', { glow: [0.5, 0.5, 0.5] }], ar_hotdog: ['town:SM_Prop_HotdogHeater_01', { glow: [0.5, 0.5, 0.5] }],
  ar_neon_open_a: shop('SM_Sign_Neon_Open_01', 4), ar_neon_open_b: shop('SM_Sign_Neon_Open_03', 4), ar_bench: shop('SM_Prop_Bench_04'),
};

const INK = rgb(PALETTE.ink), CREAM = rgb(PALETTE.cream), YELLOW = rgb(PALETTE.yellow), PINK = rgb(PALETTE.pink), TEAL = rgb(PALETTE.teal), TONES = [PINK, TEAL, YELLOW];
const CHROME = { color: [0.78, 0.8, 0.86], roughness: 0.22, metallic: 0.65, name: 'arcade_chrome' }, STEEL = { color: [0.5, 0.52, 0.6], roughness: 0.32, metallic: 0.5, name: 'arcade_steel' };
const RUBBER = { color: [0.045, 0.04, 0.06], roughness: 0.75, name: 'arcade_rubber' }, LACQUER = { color: [0.13, 0.09, 0.27], roughness: 0.3, name: 'arcade_lacquer' };
const gloss = (color, name) => ({ color, roughness: 0.28, name });
const HAZARD = 'textures/shops_polygonshops_ground_yellowdiagonal_01.png';
const fix = v => +v.toFixed(3), deg = r => r * 180 / Math.PI;

export default function ({ scene, add, place, box, sheet, lamp, material, texture, level, catalog, quat, root, KIT }) {
  const Y = level(STOREY);
  const stamped = path.join(root, KIT, ART.stamp);
  if (!fs.existsSync(stamped)) { console.log('build: the arcade has no art yet (node tools/arcade-art.mjs), the arcade is left out'); return; }
  if (JSON.parse(fs.readFileSync(stamped, 'utf8')).stamp !== stamp()) console.log('build: the pinball table has moved since its art was drawn: node tools/arcade-art.mjs');

  const mesh = (name, items) => {
    if (scene.meshes.some(m => m.name === name)) return name;
    const file = `${KIT}/${name}.glb`;
    mergeGlb(path.join(root, file), name, items.filter(Boolean));
    scene.meshes.push({ name, gltf: file });
    return name;
  };
  /** A part of the table at (x, z), `y` over the playfield: one mesh and its ArcadePiece. */
  const part = (name, meshName, x, y, z, yaw = 0, o = {}) => add({ name, mesh: meshName, position: [fix(x), fix(Y + y), fix(z)], rotation: quat(yaw), scale: [1, 1, 1], castShadows: o.shadows ?? true,
    components: [{ type: 'ArcadePiece', Kind: o.kind ?? KIND.fixed, Index: o.index ?? 0, ...(o.turn === undefined ? {} : { Turn: fix(o.turn) }) }] });
  /** Parts in a row from (x0, z0) to (x1, z1), none longer than `most`: make( length, first, last ) gives a part's mesh, whose +x runs along the row. */
  const run = (name, x0, z0, x1, z1, make, most = PLATE, o = {}) => {
    const far = Math.hypot(x1 - x0, z1 - z0), count = Math.max(1, Math.ceil(far / most - 1e-6)), long = far / count, yaw = deg(Math.atan2(-(z1 - z0), x1 - x0));
    for (let k = 0; k < count; k++) { const t = (k + 0.5) / count; part(name, make(+long.toFixed(3), k === 0, k === count - 1), x0 + (x1 - x0) * t, o.y ?? 0, z0 + (z1 - z0) * t, yaw, o); }
  };
  const origin = (key, cx, cz, yaw, o) => {
    const a = catalog[key], s = Array.isArray(o.scale) ? o.scale : [o.scale ?? 1, o.scale ?? 1, o.scale ?? 1], turn = yaw * Math.PI / 180;
    const mx = (a.min[0] + a.max[0]) / 2 * s[0], mz = (o.front ? a.max[2] : o.back ? a.min[2] : (a.min[2] + a.max[2]) / 2) * s[2];
    return [cx - (mx * Math.cos(turn) + mz * Math.sin(turn)), (o.up ?? 0) - a.min[1] * s[1], cz - (-mx * Math.sin(turn) + mz * Math.cos(turn))];
  };
  /** A model by its bounds: (cx, cz) is the middle of its footprint (o.back: of its back face), o.up its foot over the floor. */
  const put = (key, cx, cz, yaw = 0, o = {}) => { if (!catalog[key]) return place(key, 0, 0); const [x, y, z] = origin(key, cx, cz, yaw, o); return place(key, x, z, yaw, { ...o, y: Y + y }); };

  const CABINET = 'textures/arcade_cabinet.png';
  texture('shops', 'polygonshops_ground_yellowdiagonal_01');
  material('arcade_carpet', { texture: texture('shops', 'polygonshops_building_arcadecarpet_01'), color: [0.62, 0.58, 0.7, 1], roughness: 0.95 });
  material('arcade_wall', { texture: texture('shops', 'polygonshops_building_arcade_wall_01'), color: [0.5, 0.48, 0.6, 1], roughness: 0.85 });
  material('arcade_ink', { color: [...INK, 1], roughness: 0.4 });
  material('arcade_trim', { color: [...YELLOW, 1], roughness: 0.35 });
  material('arcade_leg', { color: [0.6, 0.62, 0.7, 1], roughness: 0.3, metallic: 0.6 });
  material(DISPLAY.material, { color: [0.018, 0.012, 0.03, 1], roughness: 0.35 });
  material('arcade_neon_pink', { color: [...PINK, 1], emissive: PINK.map(v => v * 5), roughness: 1 });
  material('arcade_neon_teal', { color: [...TEAL, 1], emissive: TEAL.map(v => v * 4), roughness: 1 });

  // ---- the playfield: eight by eight plates, each printed with its square of the art and of the lamp windows ----
  for (let j = 0; j < PLATES; j++) for (let i = 0; i < PLATES; i++) {
    const h = PLATE / 2, u0 = i / PLATES, u1 = (i + 1) / PLATES, v0 = j / PLATES, v1 = (j + 1) / PLATES;
    const plate = mesh(`ar_set_plate_${i}${j}`, [
      { box: [PLATE, 0.3, PLATE], at: [0, -0.16, 0], ...LACQUER },
      { prim: quad([[-h, 0, -h], [h, 0, -h], [h, 0, h], [-h, 0, h]], [[u0, v0], [u1, v0], [u1, v1], [u0, v1]], [0, 1, 0]), at: [0, 0, 0], uri: ART.playfield, emissive: [1, 1, 1], emissiveUri: ART.glow, roughness: 0.2, name: 'arcade_playfield' },
    ]);
    part('arcade playfield', plate, -HALF + (i + 0.5) * PLATE, 0, -HALF + (j + 0.5) * PLATE, 0, { kind: KIND.floor, shadows: false });
  }

  // ---- the walls: tall along the top and the left, a solid block in each top corner behind its curve ----
  const face = (long, high, z, toward, low = 0, start = 0) => ({ prim: quad([[-long / 2, low, z], [long / 2, low, z], [long / 2, high, z], [-long / 2, high, z]],
    [[start, (high - low) / 2.3], [start + long / 8, (high - low) / 2.3], [start + long / 8, 0], [start, 0]].map(([u, v]) => [u, Math.min(v, 1)]), [0, 0, toward]), at: [0, 0, 0], uri: CABINET, roughness: 0.3, name: 'arcade_cabinet' });
  const wall = long => mesh(`ar_set_wall_${long}`, [
    { box: [long, WALL - 0.12, 0.5], at: [0, (WALL - 0.12) / 2, 0], ...LACQUER }, { box: [long, 0.12, 0.62], at: [0, WALL - 0.06, 0], ...gloss(YELLOW, 'arcade_yellow') },
    face(long, WALL - 0.12, 0.254, 1), face(long, WALL - 0.12, -0.254, -1),
  ]);
  const corners = RAILS.map((r, i) => ({ i, a: [r[0], r[1]], b: [r[2], r[3]] })).filter(({ a, b }) => [a, b].every(p => Math.abs(Math.abs(p[0]) - HALF) < 1e-6 || Math.abs(Math.abs(p[1]) - HALF) < 1e-6) && a[0] !== b[0] && a[1] !== b[1]);
  const cornerOf = sign => corners.find(c => Math.sign(c.a[0] + c.b[0]) === sign && c.a[1] + c.b[1] < 0);
  const cut = (sign, axis) => { const c = cornerOf(sign); return c ? [c.a, c.b].find(p => Math.abs(Math.abs(p[axis === 'x' ? 1 : 0]) - HALF) < 1e-6)[axis === 'x' ? 0 : 1] : (axis === 'x' ? sign * HALF : -HALF); };
  run('arcade wall', cut(-1, 'x'), -HALF - 0.25, cut(1, 'x'), -HALF - 0.25, wall);
  run('arcade wall', -HALF - 0.25, HALF + 0.3, -HALF - 0.25, cut(-1, 'z'), wall);
  for (const c of corners) {
    const k = [Math.sign(c.a[0] + c.b[0]) * HALF, Math.sign(c.a[1] + c.b[1]) * HALF], mid = [(c.a[0] + c.b[0]) / 2, (c.a[1] + c.b[1]) / 2], pull = [mid[0] + (k[0] - mid[0]) * 0.5, mid[1] + (k[1] - mid[1]) * 0.5];
    const curve = Array.from({ length: 9 }, (_, n) => { const t = n / 8; return [0, 1].map(d => (1 - t) * (1 - t) * c.a[d] + 2 * t * (1 - t) * pull[d] + t * t * c.b[d]); });
    const out = p => [Math.abs(p[0]) > HALF - 1e-6 ? p[0] + Math.sign(p[0]) * 0.5 : p[0], Math.abs(p[1]) > HALF - 1e-6 ? p[1] + Math.sign(p[1]) * 0.5 : p[1]];
    const outline = [...curve, out(c.b), [k[0] + Math.sign(k[0]) * 0.5, k[1] + Math.sign(k[1]) * 0.5], out(c.a)].map(([x, z]) => [x - k[0], z - k[1]]);
    const cx = outline.reduce((t, p) => t + p[0], 0) / outline.length, cz = outline.reduce((t, p) => t + p[1], 0) / outline.length, tone = TONES[c.i % 3];
    part('arcade corner', mesh(`ar_set_corner_${c.i}`, [
      { prim: extrude(outline, 0, WALL, {}), at: [0, 0, 0], ...LACQUER },
      { prim: extrude(outline.map(([x, z]) => [cx + (x - cx) * 0.86, cz + (z - cz) * 0.86]), WALL, WALL + 0.05, {}), at: [0, 0, 0], ...gloss(tone, 'arcade_tone_' + c.i % 3) },
      { prim: extrude(star(5, 0.75, 0.33), 0, 0.04), at: [cx, WALL + 0.05, cz], ...gloss(CREAM, 'arcade_cream') },
      ...curve.slice(0, -1).map((p, n) => { const q = curve[n + 1], long = Math.hypot(q[0] - p[0], q[1] - p[1]); return { box: [long + 0.04, 0.12, 0.16], at: [(p[0] + q[0]) / 2 - k[0], WALL + 0.02, (p[1] + q[1]) / 2 - k[1]], yaw: deg(Math.atan2(-(q[1] - p[1]), q[0] - p[0])), ...gloss(YELLOW, 'arcade_yellow') }; }),
    ]), k[0], 0, k[1]);
  }

  // ---- the guide rails, the lane's two low rails a ball rides between, the slingshots ----
  const post = (x, z, tone, high = RAIL) => [
    { prim: lathe([[0, 0], [0.19, 0], [0.19, high - 0.05], [0.26, high - 0.05], [0.26, high + 0.03], [0.1, high + 0.1], [0, high + 0.1]], 14), at: [x, 0, z], ...CHROME },
    { prim: lathe([[0.19, high * 0.42], [0.29, high * 0.42], [0.29, high * 0.6], [0.19, high * 0.6]], 14), at: [x, 0, z], ...gloss(tone, 'arcade_ring') },
  ];
  const clearance = half => { const reach = Math.max(half, 0.05); return reach >= BALL ? RAIL : Math.min(RAIL, BALL - Math.sqrt(BALL * BALL - reach * reach)); };
  const laneHigh = fix(Math.max(0.18, clearance(Math.min(PLUNGER[0] - LANE, HALF - PLUNGER[0]) - 0.07) - 0.03));
  const lowRail = long => mesh(`ar_set_lane_${long}`, [{ box: [long, laneHigh - 0.08, 0.08], at: [0, (laneHigh - 0.08) / 2, 0], ...STEEL }, { box: [long, 0.08, 0.14], at: [0, laneHigh - 0.04, 0], ...CHROME }]);
  RAILS.forEach(([x0, z0, x1, z1, kicks], i) => {
    if (kicks || corners.some(c => c.i === i)) return;
    if (x0 === LANE && x1 === LANE) { run('arcade lane rail', x0, z0, x1, z1, lowRail); return; }
    const tone = TONES[i % 3];
    run('arcade rail', x0, z0, x1, z1, (long, first, last) => mesh(`ar_set_rail_${long}_${tone === PINK ? 'p' : tone === TEAL ? 't' : 'y'}${first ? 'a' : ''}${last ? 'b' : ''}`, [
      { box: [long, RAIL - 0.3, 0.2], at: [0, (RAIL - 0.3) / 2 + 0.12, 0], ...STEEL }, { box: [long, 0.1, 0.3], at: [0, RAIL - 0.13, 0], ...gloss(tone, 'arcade_ring') },
      { box: [long, 0.12, 0.3], at: [0, 0.06, 0], ...RUBBER },
      ...(first ? post(-long / 2, 0, tone) : []), ...(last ? post(long / 2, 0, tone) : []),
    ]), 3.9);
  });
  const laneRail = RAILS.find(r => r[0] === LANE && r[2] === LANE), laneTop = cornerOf(1) ? Math.max(cornerOf(1).a[1], cornerOf(1).b[1]) : -HALF;
  run('arcade lane rail', HALF + 0.07, HALF, HALF + 0.07, laneTop, lowRail);
  SLINGS.forEach((s, n) => {
    const mx = (s.a[0] + s.b[0] + s.c[0]) / 3, mz = (s.a[1] + s.b[1] + s.c[1]) / 3, inset = p => { const far = Math.hypot(p[0] - mx, p[1] - mz); return [mx + (p[0] - mx) * (1 - 0.34 / far) - mx, mz + (p[1] - mz) * (1 - 0.34 / far) - mz]; };
    const [a, b, c] = [s.a, s.b, s.c].map(inset), tone = TONES[(n + 2) % 3];
    const band = (p, q, lift = 0) => { const long = Math.hypot(q[0] - p[0], q[1] - p[1]); return { box: [long, 0.16, 0.09], at: [(p[0] + q[0]) / 2, RAIL * 0.51 + lift, (p[1] + q[1]) / 2], yaw: deg(Math.atan2(-(q[1] - p[1]), q[0] - p[0])), ...gloss(CREAM, 'arcade_band') }; };
    const roof = [s.a, s.b, s.c].map(p => [(p[0] - mx) * 0.97, (p[1] - mz) * 0.97]);
    part('arcade slingshot', mesh(`ar_set_sling_${n}`, [
      ...[a, b, c].flatMap(p => post(p[0], p[1], tone, RAIL - 0.14)), band(b, c), band(c, a),
      { prim: extrude(roof, RAIL - 0.1, RAIL, { bottom: true }), at: [0, 0, 0], ...gloss(tone, 'arcade_ring') },
      { prim: extrude(star(5, 0.62, 0.27), 0, 0.03), at: [-(a[0] + b[0] + c[0]) * 0 + (c[0]) * 0.25, RAIL, c[1] * 0.25], ...gloss(CREAM, 'arcade_cream') },
      { box: [0.5, RAIL - 0.3, 0.5], at: [c[0] * 0.3, (RAIL - 0.3) / 2, c[1] * 0.3], color: tone, emissive: tone.map(v => v * 1.6), roughness: 1, name: 'arcade_core' },
    ]), mx, 0, mz);
    // the kicking face's band: its front looks away from the corner behind it
    const long = Math.hypot(b[0] - a[0], b[1] - a[1]), ux = (b[0] - a[0]) / long, uz = (b[1] - a[1]) / long, side = Math.sign(-(c[0] - a[0]) * uz + (c[1] - a[1]) * ux) || 1;
    const nx = -uz * -side, nz = ux * -side, yaw = deg(Math.atan2(nx, nz));
    part('arcade slingshot band', mesh(`ar_set_sling_band_${n}`, [{ box: [long, 0.2, 0.11], at: [0, 0, 0], ...gloss(CREAM, 'arcade_band') }]), mx + (a[0] + b[0]) / 2 + nx * 0.2, RAIL * 0.51, mz + (a[1] + b[1]) / 2 + nz * 0.2, yaw, { kind: KIND.sling, index: s.rail, turn: deg(Math.atan2(nx, nz)), shadows: false });
  });

  // ---- the bumpers: a body with its skirt, and the cap that drops when it fires ----
  BUMPERS.forEach(([x, z, r], i) => {
    const tone = TONES[i % 3], key = `${fix(r)}`.replace('.', '_') + '_' + i % 3;
    part('arcade bumper', mesh(`ar_set_bumper_${key}`, [
      { prim: lathe([[0, 0], [r * 0.9, 0], [r * 0.9, 0.1], [r * 0.74, 0.2], [r * 0.6, 0.2]], 28), at: [0, 0, 0], ...CHROME },
      { prim: lathe([[r * 0.6, 0.2], [r * 0.56, 1.52], [r * 0.4, 1.52], [r * 0.4, 1.7]], 28), at: [0, 0, 0], ...gloss(CREAM, 'arcade_cream') },
      { prim: lathe([[r * 0.56, 0.52], [r * 0.93, 0.56], [r * 0.93, 0.7], [r * 0.56, 0.74]], 28), at: [0, 0, 0], ...gloss([0.95, 0.95, 0.97], 'arcade_white') },
      ...[0.95, 1.2].map(y => ({ prim: lathe([[r * 0.585, y], [r * 0.62, y + 0.02], [r * 0.62, y + 0.1], [r * 0.58, y + 0.12]], 28), at: [0, 0, 0], ...gloss(tone, 'arcade_ring') })),
    ]), x, 0, z);
    part('arcade bumper cap', mesh(`ar_set_cap_${key}`, [
      { prim: lathe([[r * 0.4, 1.62], [r * 0.94, 1.62], [r, 1.72], [r, 1.9], [r * 0.9, 2], [0, 2]], 32), at: [0, 0, 0], ...gloss(tone, 'arcade_ring') },
      { prim: lathe([[r * 1.0, 1.74], [r * 1.03, 1.76], [r * 1.03, 1.86], [r * 1.0, 1.88]], 32), at: [0, 0, 0], ...gloss(CREAM, 'arcade_cream') },
      { prim: extrude(star(5, r * 0.74, r * 0.33), 2, 2.05), at: [0, 0, 0], ...gloss(CREAM, 'arcade_cream') },
      { prim: lathe([[0, 2.05], [r * 0.16, 2.05], [r * 0.16, BUMPER_HIGH - 0.03], [r * 0.1, BUMPER_HIGH], [0, BUMPER_HIGH]], 16), at: [0, 0, 0], ...CHROME },
    ]), x, 0, z, 0, { kind: KIND.bumper, index: i });
  });

  // ---- the flippers: a tapered bat with its rubber, drawn along +z from its pivot and turned to its rest ----
  const bat = (r0, r1, tip) => {
    const far = tip - r1, a = Math.acos((r0 - r1) / far), points = [];
    for (let n = 0; n <= 14; n++) { const t = a + (2 * Math.PI - 2 * a) * n / 14; points.push([Math.sin(t) * r0, Math.cos(t) * r0]); }
    for (let n = 0; n <= 8; n++) { const t = -a + 2 * a * n / 8; points.push([Math.sin(t) * r1, far + Math.cos(t) * r1]); }
    return points;
  };
  FLIPPERS.forEach(([x, z, rest, , long], k) => {
    part('arcade flipper', mesh(`ar_set_flipper_${`${fix(long)}`.replace('.', '_')}`, [
      { prim: extrude(bat(0.56, 0.3, long - 0.06), 0.04, 0.9, { bottom: true }), at: [0, 0, 0], ...gloss(CREAM, 'arcade_bat') },
      { prim: extrude(bat(0.66, 0.4, long), 0.34, 0.56, { bottom: true }), at: [0, 0, 0], color: [0.2, 0.19, 0.22], roughness: 0.6, name: 'arcade_bat_rubber' },
      { prim: extrude(bat(0.4, 0.17, long - 0.3), 0.9, 0.97), at: [0, 0, 0], color: [1, 1, 1], roughness: 0.25, name: 'arcade_bat_top' },
      { prim: lathe([[0, 0.97], [0.27, 0.97], [0.27, FLIPPER_HIGH - 0.03], [0.2, FLIPPER_HIGH], [0, FLIPPER_HIGH]], 16), at: [0, 0, 0], ...CHROME },
    ]), x, 0, z, deg(rest), { kind: KIND.flipper, index: k });
  });

  // ---- the rollover pads: a star button in the floor ----
  const button = mesh('ar_set_pad', [
    { prim: extrude(star(5, PAD.button, PAD.button * 0.48), 0, 0.07), at: [0, 0, 0], color: [0.92, 0.9, 0.84], roughness: 0.3, name: 'arcade_pad' },
    { prim: lathe([[PAD.button + 0.06, 0], [PAD.button + 0.16, 0], [PAD.button + 0.16, 0.04], [PAD.button + 0.06, 0.04]], 24), at: [0, 0, 0], color: [0.72, 0.72, 0.76], roughness: 0.25, metallic: 0.5, name: 'arcade_pad_rim' },
  ]);
  TARGETS.forEach(([x, z], i) => part('arcade pad', button, x, 0, z, i * 36, { kind: KIND.pad, index: i, shadows: false }));

  // ---- the plunger at the lane's foot: the rod, its spring and knob, and the housing it runs through ----
  const AXIS = 0.72, TIP = PLUNGER[1] + BALL + 0.06, rod = (r0, from, to, look) => ({ prim: lathe([[0, from], [r0, from], [r0, to], [0, to]], 16), at: [0, 0, 0], pitch: 90, ...look });
  part('arcade plunger', mesh('ar_set_plunger', [
    rod(0.42, 0, 0.3, RUBBER), rod(0.5, 0.3, 0.4, CHROME), rod(0.13, 0.4, 4.6, CHROME),
    ...Array.from({ length: 6 }, (_, n) => rod(0.3, 0.55 + n * 0.17, 0.63 + n * 0.17, STEEL)),
    { prim: lathe([[0, 4.5], [0.3, 4.55], [0.44, 4.8], [0.44, 5.0], [0.3, 5.25], [0, 5.3]], 16), at: [0, 0, 0], pitch: 90, ...gloss(PINK, 'arcade_knob') },
  ]), PLUNGER[0], AXIS, TIP, 0, { kind: KIND.plunger });
  part('arcade plunger housing', mesh('ar_set_plunger_housing', [
    { box: [1.5, 1.25, 0.7], at: [0, 0.625, 0], ...LACQUER }, { box: [1.62, 0.1, 0.82], at: [0, 1.3, 0], ...gloss(YELLOW, 'arcade_yellow') },
    { prim: lathe([[0.2, 0], [0.34, 0], [0.34, 0.76], [0.2, 0.76]], 16), at: [0, AXIS, -0.38], pitch: 90, ...CHROME },
  ]), PLUNGER[0], 0, HALF + 0.75);

  // ---- the bottom edge: a low kerb, the drain's chute through it, the cabinet's front with its lockdown bar; the cabinet's side beyond the lane ----
  const [d0, d1] = [DRAIN[0] - DRAIN[1] - 0.55, DRAIN[0] + DRAIN[1] + 0.55], DROP = 2.3, FRONT = HALF + 0.62;
  const kerb = long => mesh(`ar_set_kerb_${long}`, [{ box: [long, 0.3, 0.3], at: [0, 0.15, 0], ...LACQUER }, { box: [long, 0.06, 0.36], at: [0, 0.33, 0], ...gloss(YELLOW, 'arcade_yellow') }]);
  run('arcade kerb', -HALF, HALF + 0.15, d0, HALF + 0.15, kerb); run('arcade kerb', d1, HALF + 0.15, PLUNGER[0] - 0.85, HALF + 0.15, kerb);
  const front = long => mesh(`ar_set_front_${long}`, [
    { box: [long, DROP + 0.1, 0.6], at: [0, (0.1 - DROP) / 2, 0], ...LACQUER }, face(long, 0.1, 0.304, 1, -DROP),
    { prim: lathe([[0, -long / 2], [0.25, -long / 2], [0.25, long / 2], [0, long / 2]], 14), at: [0, 0.28, 0.06], roll: 90, ...CHROME },
    { box: [long, 0.1, 0.1], at: [0, -DROP + 0.05, 0.31], ...gloss(YELLOW, 'arcade_yellow') },
  ]);
  run('arcade cabinet front', -HALF - 0.5, FRONT, d0, FRONT, front); run('arcade cabinet front', d1, FRONT, PLUNGER[0] - 0.85, FRONT, front);
  run('arcade cabinet front', PLUNGER[0] + 0.85, FRONT, HALF + 0.92, FRONT, front);
  const side = long => mesh(`ar_set_side_${long}`, [
    { box: [long, DROP + 0.9, 0.42], at: [0, (0.9 - DROP) / 2, 0], ...LACQUER }, face(long, 0.9, 0.214, 1, -DROP),
    { box: [long, 0.1, 0.54], at: [0, 0.95, 0], ...CHROME }, { box: [long, 0.1, 0.1], at: [0, -DROP + 0.05, 0.22], ...gloss(YELLOW, 'arcade_yellow') },
  ]);
  run('arcade cabinet side', HALF + 0.71, HALF + 0.3, HALF + 0.71, laneTop, side);
  const wide = DRAIN[1] + 0.55, SLOPE = 3.5, SINK = 1.9, tip = deg(Math.atan2(SINK, SLOPE)), slant = Math.hypot(SINK, SLOPE);
  part('arcade drain', mesh('ar_set_drain', [
    { prim: quad([[-wide, -0.02, 0], [wide, -0.02, 0], [wide, -SINK, SLOPE], [-wide, -SINK, SLOPE]], [[0, 0], [1, 0], [1, 1], [0, 1]], [0, 1, 0.2]), at: [0, 0, 0], color: [0.02, 0.018, 0.03], roughness: 0.5, name: 'arcade_pit' },
    { box: [wide * 2, 0.3, slant], at: [0, -SINK / 2 - 0.18, SLOPE / 2], pitch: tip, ...LACQUER },
    ...[-1, 1].flatMap(s => [{ box: [0.3, 1.1, slant + 0.2], at: [s * (wide + 0.15), -SINK / 2 + 0.2, SLOPE / 2], pitch: tip, uri: HAZARD, tile: 0.9, color: [1, 1, 1], roughness: 0.6, name: 'arcade_hazard' },
      { box: [0.4, 0.1, slant + 0.2], at: [s * (wide + 0.15), -SINK / 2 + 0.8, SLOPE / 2 + 0.3], pitch: tip, ...CHROME }]),
  ]), DRAIN[0], 0, HALF);
  for (let n = 0; n < 4; n++) box('arcade leg', [HALF + 0.62, Y - DROP - (14 - DROP) / 8 - n * (14 - DROP) / 4, HALF + 0.62], [0.7, (14 - DROP) / 4, 0.7], 'arcade_leg', { components: [{ type: 'ArcadePiece', Kind: KIND.fixed }] });

  // ---- the backbox on the -z wing: the lit backglass, the display's panel in its bezel, the bulbs round it, the sign on top ----
  const B = BACKBOX, FACE = B.face;
  box('arcade backbox', [B.x, Y + B.high / 2 + 0.15, FACE - B.deep / 2 - 0.02], [B.wide + 0.7, B.high + 0.5, B.deep], 'arcade_ink');
  add({ name: 'arcade backglass', mesh: mesh('ar_set_backglass', [{ prim: quad([[-B.wide / 2, 0, 0], [B.wide / 2, 0, 0], [B.wide / 2, B.high, 0], [-B.wide / 2, B.high, 0]], [[0, 1], [1, 1], [1, 0], [0, 0]], [0, 0, 1]), at: [0, 0, 0], uri: ART.backglass, emissive: [0.85, 0.85, 0.85], emissiveUri: ART.backglass, roughness: 0.25, name: 'arcade_backglass' }]),
    position: [B.x, Y, FACE], rotation: quat(0), scale: [1, 1, 1], castShadows: false });
  for (const [x, y, w, h] of [[0, B.high + 0.12, B.wide + 0.7, 0.3], [-B.wide / 2 - 0.18, B.high / 2, 0.34, B.high], [B.wide / 2 + 0.18, B.high / 2, 0.34, B.high]]) box('arcade backbox trim', [B.x + x, Y + y, FACE + 0.1], [w, h, 0.3], 'arcade_trim', { shadows: false });
  const [dw, dh] = DISPLAY.size, [dx, dy, dz] = DISPLAY.centre, housed = dy - Y + dh / 2 + 0.22;
  box('arcade display housing', [dx, Y + housed / 2, (dz - 0.07 + FACE) / 2], [dw + 0.44, housed, dz - 0.07 - FACE], 'arcade_ink', { shadows: false });
  box(DISPLAY.entity, [dx, dy, dz - 0.03], [dw, dh, 0.06], DISPLAY.material, { shadows: false });
  for (const [x, y, w, h] of [[0, dh / 2 + 0.11, dw + 0.44, 0.22], [0, -dh / 2 - 0.11, dw + 0.44, 0.22], [-dw / 2 - 0.11, 0, 0.22, dh], [dw / 2 + 0.11, 0, 0.22, dh]]) box('arcade display bezel', [dx + x, dy + y, dz], [w, h, 0.16], 'arcade_leg', { shadows: false });
  const bulbs = [];
  for (let x = -B.wide / 2 - 0.18; x <= B.wide / 2 + 0.2; x += (B.wide + 0.36) / 30) bulbs.push([x, B.high + 0.12]);
  for (let y = 0.6; y < B.high; y += (B.high - 0.6) / 10) { bulbs.push([-B.wide / 2 - 0.18, y]); bulbs.push([B.wide / 2 + 0.18, y]); }
  const bulb = [[0, -0.14], [0.1, -0.1], [0.14, 0], [0.1, 0.1], [0, 0.14]];
  for (const odd of [0, 1]) add({ name: 'arcade marquee', mesh: mesh('ar_set_bulbs_' + odd, bulbs.filter((_, n) => n % 2 === odd).map(([x, y]) => ({ prim: lathe(bulb, 8), at: [x, y, 0], color: [1, 0.8, 0.42], roughness: 1, name: 'arcade_bulb' }))),
    position: [B.x, Y, FACE + 0.3], rotation: quat(0), scale: [1, 1, 1], castShadows: false, components: [{ type: 'ArcadePiece', Kind: KIND.marquee, Index: odd }] });
  for (const s of [-1, 1]) add({ name: 'arcade speaker ring', mesh: mesh('ar_set_speaker_ring', [{ prim: lathe([[1.42, 0], [1.6, 0], [1.6, 0.12], [1.5, 0.16], [1.42, 0.12]], 32), at: [0, 0, 0], pitch: 90, ...CHROME }]),
    position: [fix(B.x + s * (dw / 2 + 0.5 + (B.wide / 2 - dw / 2 - 0.5) / 2)), fix(dy), FACE], rotation: quat(0), scale: [1, 1, 1], castShadows: false });
  if (catalog.st_sign_arcade) place('st_sign_arcade', B.x, FACE - B.deep / 2, 0, { y: Y + B.high + 0.45, scale: 2.2, shadows: false });

  // ---- the hall: the wings' carpet and walls, rows of machines along the -x wall, the prize counter in the corner ----
  sheet('arcade carpet', 'up', [WING_MID, Y, MID], [WING, SIDE], 'arcade_carpet', 4);
  sheet('arcade carpet', 'up', [0, Y, WING_MID], [HALF * 2, WING], 'arcade_carpet', 4);
  sheet('arcade wall', '+x', [BACK + 0.02, Y + 3, MID], [SIDE, 6], 'arcade_wall', 6);
  sheet('arcade wall', '+z', [MID, Y + 3, BACK + 0.02], [SIDE, 6], 'arcade_wall', 6);
  for (const [z, mat] of [[2.2, 'arcade_neon_pink'], [2.45, 'arcade_neon_teal']]) { box('arcade neon', [BACK + 0.08, Y + z + 3.2, MID], [0.06, 0.07, SIDE - 1], mat, { shadows: false }); box('arcade neon', [-HALF - 4.6, Y + z + 3.2, BACK + 0.08], [8, 0.07, 0.06], mat, { shadows: false }); }
  const AT = BACK + 0.2, ROW = ['ar_machine_basic', 'ar_machine_space', 'ar_machine_zombie', 'ar_machine_snow'];
  [-12.6, -11.25, -9.9, -8.55, -5.4, -4.05, -2.7, -1.35, 2.0, 3.35, 4.7, 6.05].forEach((z, n) => put(ROW[n % 4], AT, z, 90, { back: true }));
  put('ar_dance', AT, -7, 90, { back: true }); put('ar_bowling', AT + 0.2, 0.35, 90, { back: true }); put('ar_claw', AT, 8.1, 90, { back: true }); put('ar_claw', AT, 9.6, 90, { back: true }); put('ar_atm', AT, 11.6, 90, { back: true });
  put('ar_hockey', -17.2, 3.4, 90); put('ar_hockey_b', -17.2, -3.6, 90); put('ar_bike', -17.6, -9.2, 270); put('ar_bike', -16.2, -9.2, 270); put('ar_car', -17.4, 7.9, 90); put('ar_car', -15.9, 7.9, 90); put('ar_hotdog', -18.3, 12.1, 0); put('ar_icecream', -16.6, 12.1, 0); put('ar_speakers_tall', -20.9, 12.2, 60);
  put('ar_hoops', -14.5, -1.2, 270); put('ar_hoops', -14.5, 0.3, 270); put('ar_robot', -15, 11.8, 30); put('ar_bench', -14.4, 5.4, 90); put('ar_stool', -16, 4.6, 0); put('ar_stool', -18.4, 2.3, 0);
  for (const z of [-11, -7.5, 8, 11.5]) put('ar_queue_post', -13.9, z, 0);
  // the prize counter
  put('ar_shelf_a', -20.4, AT, 0, { back: true }); put('ar_shelf_b', -18.2, AT, 0, { back: true }); put('ar_shelf_a', -16, AT, 0, { back: true });
  put('ar_desk', -19.6, -18.4, 0); put('ar_desk', -17.4, -18.4, 0); put('ar_case', -15.3, -18.4, 0); put('ar_register', -19.6, -18.4, 180, { up: catalog.ar_desk ? catalog.ar_desk.max[1] : 1 });
  put('ar_gumball', -14.3, -16.6, 0); put('ar_plinth', -14.4, -20.6, 0); put('ar_bear', -14.4, -20.6, 20, { up: catalog.ar_plinth ? catalog.ar_plinth.max[1] : 0.5, scale: 0.6 });
  if (catalog.st_balloon_shapes) put('st_balloon_shapes', -21, -17.2, 0);
  const onX = (key, z, up, o = {}) => catalog[key] && put(key, BACK + 0.06, z, 90, { back: true, up, shadows: false, ...o }), onZ = (key, x, up, o = {}) => catalog[key] && put(key, x, BACK + 0.06, 0, { back: true, up, shadows: false, ...o });
  onX('st_sign_game', -6.2, 3.9, { scale: 0.9 }); onX('st_sign_zone', 4, 3.9, { scale: 0.9 }); onX('st_sign_rhythm', -11.4, 2.7, { scale: 0.6 }); onX('ar_neon_open_a', 11.6, 2.6, { scale: 1.6 });
  onX('neon_a', -1.2, 3.4, { scale: 1.5 }); onX('neon_d', 8.6, 3.5, { scale: 1.5 }); onX('sign_flamingo', -9.4, 4.2); onX('sign_cola', 0.6, 4.6);
  onZ('ar_win_me', -18.2, 3.2, { scale: 2 }); onZ('sign_pink', -15, 3.6); onZ('ar_neon_open_b', -20.8, 3.4, { scale: 1.5 }); onZ('neon_b', -13.6, 2.2, { scale: 1.4 });

  [[AT + 0.25, -13.7, 1], [AT + 0.25, 1.2, 3], [AT + 0.25, 7.1, 2], [-21.4, BACK + 0.5, 4], [-13.2, BACK + 0.5, 5], [-13.5, 12.6, 1]].forEach(([x, z, n]) => put('ar_tube_' + n, x, z, 0, { shadows: false }));
  put('ar_trophy_a', -17.4, -18.4, 180, { up: catalog.ar_desk ? catalog.ar_desk.max[1] : 1 }); put('ar_trophy_c', -18.3, -18.3, 160, { up: catalog.ar_desk ? catalog.ar_desk.max[1] : 1 }); put('ar_console', -16.7, -18.4, 200, { up: catalog.ar_desk ? catalog.ar_desk.max[1] : 1 });
  put('ar_balloon_a', -21.2, -19.6, 20); put('ar_balloon_b', -13.9, -18, 0); put('ar_speakers', -21.2, -15.4, 60);
  for (let n = 0; n < 3; n++) put('ar_bunting', -20.4 + n * 2.5, BACK + 0.1, 0, { up: 4.6, shadows: false });
  // ---- the light: four lamps high over the playfield, a colour by every bumper and slingshot, the hall in neon ----
  const WHITE = [1, 0.95, 0.88], MAGENTA = [1, 0.2, 0.75], CYAN = [0.15, 0.85, 1], VIOLET = [0.55, 0.3, 1], AMBER = [1, 0.72, 0.25];
  for (const [x, z] of [[-6.5, -6], [6, -6], [-6.5, 6], [6, 6]]) lamp(x, Y + 12.4, z, WHITE, 2.1, 24, { dir: [0, -1, 0], cone: 0.3, radius: 0.5 });
  BUMPERS.forEach(([x, z, r], i) => lamp(x, Y + 3.1, z + r * 0.4, TONES[i % 3], 1.5, 4.6, { shadows: false }));
  SLINGS.forEach((s, n) => lamp((s.a[0] + s.b[0]) / 2 + Math.sign(MIDDLE - s.c[0]) * 0.9, Y + 1.7, (s.a[1] + s.b[1]) / 2, TONES[(n + 2) % 3], 0.8, 4.2, { shadows: false }));
  lamp(CLUSTER.x, Y + 2.6, CLUSTER.z + 0.5, MAGENTA, 0.9, 5.5, { shadows: false });
  lamp(B.x - 6, Y + 4.6, -HALF + 0.6, VIOLET, 0.9, 9, { shadows: false }); lamp(B.x + 6, Y + 4.6, -HALF + 0.6, MAGENTA, 0.9, 9, { shadows: false });
  [[-18.4, -10.5, MAGENTA], [-17, -3.6, CYAN], [-18.4, 3.4, VIOLET], [-17, 10, MAGENTA]].forEach(([x, z, tint], n) => lamp(x, Y + 3.3, z, tint, 1.5, 9, { shadows: n % 2 === 0, radius: 0.3 }));
  lamp(-18, Y + 2.9, -18.6, AMBER, 1.5, 7, { shadows: false }); lamp(-14.4, Y + 2.2, -19.8, CYAN, 1, 4.5, { shadows: false });
}
