// scene-race.mjs — storey 8, the grand prix: a kart hall. The circuit is tools/race-table.mjs's, a figure of eight
// that jumps its own crossing; tools/race-layout.mjs says where the tyre walls, the ramps' legs, the gantry and the
// lamps can be, and tools/race-art.mjs prints the floor (the road, its kerbs, the grid, the boost pads) and the
// hall's sheets. The floor is six by six plates and a strip past the square on either side along x; the ramps are
// built from the table's own heights and widths (a deck as wide as the road and its shoulders at its foot, the road's
// at its top), a mesh each; the tyre walls are baked a run at a time. Everything on the play
// square is a RacePiece or a FloorPiece. The far wing is the grandstand, the side wing the paddock.
import fs from 'node:fs';
import path from 'node:path';
import { BACK, MID, WING_MID, SIDE, WING } from './scene-building.mjs';
import { mergeGlb, lathe } from './merge-glb.mjs';
import { HALF, WIDE, at } from './race-table.mjs';
import { STOREY, GX, JUMP_AT, FLOOR_FROM, FLOOR_TO, clear, bend, WALL, WALLS, RAMPS, DECK, RAIL, deck, span, footing, GANTRY, START_LAMPS, START_LAMP_FACING, START_LAMP_RADIUS, START_BOARD, GRANDSTAND, LAMPS, POLES, OCCLUDERS,
  PITS, RAMP_DECK, TITLE, MAP, RECORDS, BOARD, SCREEN, filled, SPONSORS, ART, stamp, GROUND_MATERIAL, RAMP_MATERIAL } from './race-layout.mjs';

export { GX, WALL, WALLS, GANTRY, START_LAMPS, START_LAMP_FACING, START_LAMP_RADIUS, GRANDSTAND, LAMPS, POLES, OCCLUDERS, GROUND_MATERIAL, RAMP_MATERIAL };
export const PLATES = 6, PLATE = HALF * 2 / PLATES;

const pracer = (name, o) => o ? ['pracer:SM_' + name, o] : 'pracer:SM_' + name, sracer = (name, o) => o ? ['sracer:SM_' + name, o] : 'sracer:SM_' + name;
const many = (key, maker, stem, count) => Object.fromEntries(Array.from({ length: count }, (_, n) => [`${key}_${n + 1}`, maker(`${stem}_0${n + 1}`)]));
const LIT = { glow: [2.5, 2.5, 2.5] };
export const assets = {
  ...many('rh_s_stack_a', sracer, 'Prop_Barrier_Tyre_StackA', 4), ...many('rh_s_stack_b', sracer, 'Prop_Barrier_Tyre_StackB', 4), ...many('rh_tyre_stack', pracer, 'Prop_Tyre_Stack', 5),
  rh_cone_1: pracer('Prop_Cone_01'), rh_cone_2: pracer('Prop_Cone_02'), rh_s_gantry: sracer('Prop_Gantry_01'), rh_s_gantry_support: sracer('Prop_Gantry_Support_01'),
  rh_sign_start: sracer('Prop_Sign_Start_01'), rh_sign_finish: sracer('Prop_Sign_Finish_01'), rh_sign_arrows_large: sracer('Prop_Sign_Arrows_Large_01'), ...many('rh_flag', pracer, 'Prop_Flag', 4),
  rh_bunting_2: pracer('Prop_Bunting_02'), ...many('rh_balloon', pracer, 'Prop_Balloon', 3), rh_light_strip: pracer('Prop_Light_Strip_01', LIT), rh_light_stadium_4: pracer('Prop_Light_Stadium_04', { glow: [1.6, 1.6, 1.6] }),
  rh_bleachers_1: pracer('Prop_Bleachers_01'), rh_bleachers_barrier_1: pracer('Prop_Bleachers_Barrier_01'), ...many('rh_crowd_group', pracer, 'FX_Crowd_Group', 4),
  rh_pit_wall: pracer('Prop_Pit_Wall_01', { glow: [0.8, 0.8, 0.8] }), rh_pit_box_2: pracer('Prop_Pit_Box_02'), ...many('rh_fuel_can', pracer, 'Prop_Fuel_Can', 3), rh_front_jack: pracer('Prop_Front_Jack_01'), rh_jack_stand: pracer('Prop_Jack_Stand_01'),
  ...many('rh_trolley', pracer, 'Prop_Trolley', 3), rh_computer_bank: pracer('Prop_Computer_Bank_01', LIT), rh_podium: pracer('Prop_Podium_01'), ...many('rh_trophy', pracer, 'Prop_Trophy', 6),
  rh_kart: pracer('Veh_Kart_01'), rh_extinguisher: pracer('Prop_Extinguisher_01'), rh_camera_tripod: pracer('Prop_Camera_Tripod_01'), rh_speakers_tall: pracer('Prop_Speakers_Tall_02'), rh_table: pracer('Prop_Table_01'),
  rh_chair_metal: pracer('Prop_Chair_Metal_01'), rh_drink_fridge: pracer('Prop_Drink_Fridge_01', { glow: [0.6, 0.6, 0.6] }), rh_food_cart: pracer('Prop_Food_Cart_01'), rh_billboard: pracer('Prop_Billboard_01'),
  rh_tyre_rack: sracer('Prop_TyreRack_01'), rh_tyre_rack_tyres: sracer('Prop_TyreRack_Tyres_01'), rh_tool_cabinet: sracer('Prop_ToolCabinet_01_Preset'), rh_tool_cabinet_top: sracer('Prop_ToolCabinet_Top_01_Preset'),
  rh_workbench: sracer('Prop_WorkBench_01_Preset'), rh_gas_can: sracer('Prop_GasCan_01'), rh_oil_can: sracer('Prop_OilCan_01'), rh_car_jack: sracer('Prop_CarJack_01_Preset'), rh_tool_wall: sracer('Prop_ToolWall_01'),
  rh_engine_stand: sracer('Prop_EngineStand_01_Preset'), rh_shelves_tall: sracer('Prop_Shelves_Tall_01'), ...Object.fromEntries([1, 2, 3, 4, 5].map(n => ['rh_neon_' + n, sracer('Prop_NeonLight_0' + n, { glow: [4, 4, 4] })])),
};

const WHITE = { color: [0.95, 0.94, 0.9], roughness: 0.55, name: 'race_white' }, RED = { color: [0.82, 0.1, 0.08], roughness: 0.5, name: 'race_red' };
const STEEL = { color: [0.42, 0.44, 0.48], roughness: 0.4, metallic: 0.6, name: 'race_steel' }, DARK = { color: [0.06, 0.065, 0.08], roughness: 0.6, metallic: 0.3, name: 'race_dark' }, SLAB = { color: [0.2, 0.2, 0.21], roughness: 0.9, name: 'race_slab' };
const NAVY = { color: [0.05, 0.07, 0.16], roughness: 0.6, name: 'race_navy' }, LENS = { color: [0.16, 0.02, 0.02], roughness: 0.2, name: 'race_start_lens' };
const fix = v => +v.toFixed(3);

/** A shape for mergeGlb's `prim` built face by face: flat faces, beams between two points. */
class Solid {
  positions = []; normals = []; uvs = []; indices = [];
  face(points, toward, uv = () => [0, 0]) {
    const [a, b, c] = points, e = b.map((v, i) => v - a[i]), f = c.map((v, i) => v - a[i]);
    let n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]];
    const long = Math.hypot(...n) || 1, flip = n[0] * toward[0] + n[1] * toward[1] + n[2] * toward[2] < 0;
    n = n.map(v => (flip ? -v : v) / long);
    const base = this.positions.length / 3;
    points.forEach((p, k) => { this.positions.push(...p); this.normals.push(...n); this.uvs.push(...uv(p, k)); });
    for (let k = 1; k + 1 < points.length; k++) this.indices.push(base, base + (flip ? k + 1 : k), base + (flip ? k : k + 1));
    return this;
  }
  /** A beam from a to b, `wide` across and `high` up its section. */
  bar(a, b, wide, high = wide) {
    const u = b.map((v, i) => v - a[i]), long = Math.hypot(...u) || 1, d = u.map(v => v / long);
    let side = [d[2], 0, -d[0]]; const flat = Math.hypot(...side); side = flat < 1e-5 ? [1, 0, 0] : side.map(v => v / flat);
    const up = [side[1] * d[2] - side[2] * d[1], side[2] * d[0] - side[0] * d[2], side[0] * d[1] - side[1] * d[0]];
    const corner = (p, i, j) => p.map((v, c) => v + side[c] * i * wide / 2 + up[c] * j * high / 2);
    for (const [i, j] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const out = side.map((v, c) => v * i + up[c] * j), [p, q] = i ? [[i, -1], [i, 1]] : [[-1, j], [1, j]];
      this.face([corner(a, ...p), corner(a, ...q), corner(b, ...q), corner(b, ...p)], out);
    }
    this.face([corner(a, -1, -1), corner(a, 1, -1), corner(a, 1, 1), corner(a, -1, 1)], d.map(v => -v)); this.face([corner(b, -1, -1), corner(b, 1, -1), corner(b, 1, 1), corner(b, -1, 1)], d);
    return this;
  }
}

export default function ({ scene, add, place, box, sheet, lamp, material, level, catalog, quat, root, KIT }) {
  const Y = level(STOREY);
  const stamped = path.join(root, KIT, ART.stamp);
  if (!fs.existsSync(stamped)) { console.log('build: the kart hall has no art yet (node tools/race-art.mjs), the kart hall is left out'); return; }
  if (JSON.parse(fs.readFileSync(stamped, 'utf8')).stamp !== stamp()) console.log('build: the circuit has moved since its art was drawn: node tools/race-art.mjs');

  const mesh = (name, items) => {
    if (scene.meshes.some(m => m.name === name)) return name;
    const file = `${KIT}/${name}.glb`;
    mergeGlb(path.join(root, file), name, items.filter(Boolean));
    scene.meshes.push({ name, gltf: file });
    return name;
  };
  const FALLS = [{ type: 'FloorPiece', Storey: STOREY }], THROWN = [{ type: 'RacePiece' }], HEAVY = [{ type: 'RacePiece', Heavy: true }];
  /** A custom mesh at (x, z), `y` over the floor: thrown when the storey breaks unless o.components says otherwise (null: it stays). */
  const part = (name, meshName, x, y, z, o = {}) => add({ name, mesh: meshName, position: [fix(x), fix(Y + y), fix(z)], rotation: quat(0), scale: [1, 1, 1], castShadows: o.shadows ?? true,
    ...(o.components === null ? {} : { components: (o.components || THROWN).map(c => ({ ...c })) }) });
  const solid = key => (catalog[key]?.parts || []).filter(p => !p.cut).map(p => path.join(root, p.glb));
  const missing = key => { if (!catalog[key]) place(key, 0, 0); return !catalog[key]; };
  /** A model as items of a baked mesh, stretched to a box: `size` metres along its own x, y, z, its middle at (cx, cz), its foot at y0, turned by yaw. */
  const fitted = (key, cx, cz, yaw, size, y0 = 0, o = {}) => {
    if (missing(key)) return [];
    const a = catalog[key], turn = yaw * Math.PI / 180, s = [0, 1, 2].map(c => size[c] / (a.max[c] - a.min[c]));
    const mx = (a.min[0] + a.max[0]) / 2 * s[0], mz = (a.min[2] + a.max[2]) / 2 * s[2];
    return solid(key).map(glb => ({ glb, at: [cx - (mx * Math.cos(turn) + mz * Math.sin(turn)), y0 - a.min[1] * s[1], cz - (-mx * Math.sin(turn) + mz * Math.cos(turn))], yaw, scale: s, ...(o.tint ? { tint: o.tint } : {}) }));
  };
  /** A model as items at its own origin (x, z), scaled evenly, its foot at y0. */
  const scaled = (key, x, z, yaw, s, y0 = 0, o = {}) => missing(key) ? [] : solid(key).map(glb => ({ glb, at: [x, y0 - Math.max(catalog[key].min[1], -0.04 / s) * s, z], yaw, scale: [s, s, s], ...(o.tint ? { tint: o.tint } : {}) }));
  /** Items gathered about an origin: what a piece's mesh is baked from. */
  const group = (ox, oz) => { const items = []; return { items, put: list => { for (const item of [].concat(list)) if (item) items.push({ ...item, at: [item.at[0] - ox, item.at[1], item.at[2] - oz] }); } }; };
  const scaleOf = o => Array.isArray(o.scale) ? o.scale : [o.scale ?? 1, o.scale ?? 1, o.scale ?? 1];
  /** A model by its bounds: (cx, cz) is the middle of its footprint (o.back: of its back face), o.up its foot over the floor; o.thrown: a RacePiece. */
  const put = (key, cx, cz, yaw = 0, o = {}) => {
    if (!catalog[key]) return place(key, 0, 0);
    const a = catalog[key], s = scaleOf(o), turn = yaw * Math.PI / 180, mx = (a.min[0] + a.max[0]) / 2 * s[0], mz = (o.back ? a.min[2] : (a.min[2] + a.max[2]) / 2) * s[2];
    return place(key, cx - (mx * Math.cos(turn) + mz * Math.sin(turn)), cz - (-mx * Math.sin(turn) + mz * Math.cos(turn)), yaw, { ...o, y: Y + (o.up ?? 0) - a.min[1] * s[1], ...(o.thrown ? { components: THROWN } : {}) });
  };
  const top = (key, s = 1) => catalog[key] ? catalog[key].max[1] * s : 0.8;
  const painted = (uri, o = {}) => ({ uri, roughness: o.roughness ?? 0.8, ...(o.glow ? { emissive: [o.glow, o.glow, o.glow], emissiveUri: uri } : {}), name: o.name });
  /** A flat painted sheet through four corners (bottom left, bottom right, top right, top left as it is read), wearing the part of its square from [u0, v0] to [u1, v1]. */
  const print = (corners, toward, [u0, v0, u1, v1] = [0, 0, 1, 1]) => new Solid().face(corners, toward, (p, k) => [[u0, v1], [u1, v1], [u1, v0], [u0, v0]][k]);
  const whole = sheet => [0, 0, ...filled(sheet)];

  // ---- the floor: six by six plates printed with their square of the hall, a strip past the square either way along x ----
  const u = x => (x + GX) / (GX * 2), v = z => (z + GX) / (GX * 2);
  const printed = (x0, x1, z0, z1, ox, oz, y = 0) => ({ prim: new Solid().face([[x0 - ox, y, z0 - oz], [x1 - ox, y, z0 - oz], [x1 - ox, y, z1 - oz], [x0 - ox, y, z1 - oz]], [0, 1, 0], p => [u(p[0] + ox), v(p[2] + oz)]), at: [0, 0, 0], uri: ART.ground, roughness: 0.62, name: GROUND_MATERIAL });
  for (let j = 0; j < PLATES; j++) {
    const z0 = -HALF + j * PLATE, z1 = z0 + PLATE, cz = (z0 + z1) / 2;
    for (let i = 0; i < PLATES; i++) {
      const x0 = -HALF + i * PLATE, cx = x0 + PLATE / 2;
      part('race floor', mesh(`race_set_plate_${i}${j}`, [{ box: [PLATE, 0.3, PLATE], at: [0, -0.16, 0], ...SLAB }, printed(x0, x0 + PLATE, z0, z1, cx, cz)]), cx, 0, cz, { shadows: false, components: FALLS });
    }
    // toward the camera the floor overhangs the building's edge on a steel deck; on the far side it lies on the terrace
    const wide = GX - HALF, near = HALF + wide / 2;
    part('race floor', mesh(`race_set_plate_near_${j}`, [{ box: [wide, 0.3, PLATE], at: [0, -0.16, 0], ...SLAB }, { box: [0.1, 0.5, PLATE], at: [wide / 2 + 0.03, -0.22, 0], ...RED }, printed(HALF, GX, z0, z1, near, cz)]), near, 0, cz, { shadows: false, components: FALLS });
    part('race floor', mesh(`race_set_plate_far_${j}`, [printed(-GX, -HALF, z0, z1, -near, cz, 0.012)]), -near, 0, cz, { shadows: false, components: FALLS });
  }

  // ---- the tyre walls: Synty's stacks of three along the shoulder's outer edge, six pieces a mesh, in runs of colour; a cone where a run ends ----
  {
    const runs = new Map();
    for (const w of WALLS) { if (!runs.has(w.run)) runs.set(w.run, []); runs.get(w.run).push(w); }
    const S = WALL.long / 2.58;
    let n = 0;
    for (const run of runs.values()) for (let k = 0; k < run.length; k += 6) {
      const chunk = run.slice(k, k + 6), cx = chunk.reduce((t, w) => t + w.x, 0) / chunk.length, cz = chunk.reduce((t, w) => t + w.z, 0) / chunk.length, g = group(cx, cz);
      const key = `rh_s_stack_b_${[2, 1, 4, 1, 3, 1][n % 6]}`;
      for (const w of chunk) g.put(scaled(key, w.x, w.z, w.yaw, S));
      for (const [w, end] of [[run[0], -1], [run[run.length - 1], 1]]) if (chunk.includes(w)) { const turn = w.yaw * Math.PI / 180, far = end * (WALL.long / 2 + 0.3); g.put(scaled('rh_cone_2', w.x + Math.sin(turn) * far, w.z + Math.cos(turn) * far, 0, 0.9)); }
      part('race wall', mesh(`race_set_wall_${n++}`, g.items), cx, 0, cz);
    }
  }

  // ---- the jump: each ramp's deck at the table's own heights and widths, a fascia of yellow and black, rails, legs where no road runs under it ----
  for (const r of RAMPS) {
    const steps = Math.round((r.to - r.from) / 0.25), stations = Array.from({ length: steps + 1 }, (_, n) => {
      const d = r.from + (r.to - r.from) * n / steps, s = JUMP_AT + d, c = at(s), y = deck(d) + 0.006;
      return { d, s, c, y, half: span(d), t: r.sign < 0 ? n / steps : 1 - n / steps, yaw: Math.atan2(c.dx, c.dz) * 180 / Math.PI, p: (across, up = 0) => [c.x + c.dz * across, y + up, c.z - c.dx * across] };
    });
    const mid = stations[steps >> 1].c, g = group(mid.x, mid.z), shape = () => new Solid();
    const top = shape(), under = shape(), fascia = shape(), skirt = shape(), steel = shape(), red = shape(), white = shape();
    const high = r.sign < 0 ? stations[steps] : stations[0];
    for (let n = 0; n < steps; n++) {
      const a = stations[n], b = stations[n + 1];
      top.face([a.p(-a.half), a.p(a.half), b.p(b.half), b.p(-b.half)], [0, 1, 0], (p, k) => { const q = k < 2 ? a : b; return [0.5 + (k === 0 || k === 3 ? -1 : 1) * q.half / RAMP_DECK.metres, q.t]; });
      under.face([a.p(-a.half, -DECK), a.p(a.half, -DECK), b.p(b.half, -DECK), b.p(-b.half, -DECK)], [0, -1, 0]);
      for (const side of [-1, 1]) {
        const edge = q => side * (q.half + 0.012), out = [a.c.dz * side, 0, -a.c.dx * side], along = n * 0.25;
        fascia.face([a.p(edge(a), -0.3), b.p(edge(b), -0.3), b.p(edge(b), 0.02), a.p(edge(a), 0.02)], out, (p, k) => [k === 0 || k === 3 ? along : along + 0.25, k < 2 ? 0.32 : 0]);
        // a closed side from the floor to the fascia while the ramp is low and nothing passes beside it
        const foot = q => { const [x, , z] = q.p(edge(q)); return [x, 0, z]; };
        if (Math.max(a.y, b.y) < 1.05 && Math.min(a.y, b.y) > 0.3 && footing(...[foot(a)[0], foot(a)[2]], a.s) && footing(...[foot(b)[0], foot(b)[2]], b.s)) skirt.face([foot(a), foot(b), b.p(edge(b), -0.3), a.p(edge(a), -0.3)], out);
        // the rails: red and white a metre at a time, a steel one under it, a post every metre
        const rail = q => side * (q.half + RAIL.out);
        (Math.floor(n / 4) % 2 ? red : white).bar(a.p(rail(a), RAIL.high), b.p(rail(b), RAIL.high), 0.07);
        steel.bar(a.p(rail(a), RAIL.high * 0.5), b.p(rail(b), RAIL.high * 0.5), 0.045);
        if (n % 4 === 0 || n === steps - 1) { const q = n % 4 === 0 ? a : b; steel.bar(q.p(rail(q), -Math.min(0.25, q.y)), q.p(rail(q), RAIL.high + 0.03), 0.07); }
      }
    }
    fascia.face([high.p(-high.half, -0.3), high.p(high.half, -0.3), high.p(high.half, 0.02), high.p(-high.half, 0.02)], [high.c.dx * -r.sign, 0, high.c.dz * -r.sign], (p, k) => [k === 0 || k === 3 ? 0 : high.half * 2, k < 2 ? 0.32 : 0]);
    // legs: Synty's truss under every metre of the high part, wherever the floor under it is free; a beam across at each
    for (let n = 0; n <= steps; n += 4) {
      const a = stations[n === steps ? steps - 1 : n];
      if (a.y < 0.62) continue;
      steel.bar(a.p(-a.half - 0.05, -DECK - 0.1), a.p(a.half + 0.05, -DECK - 0.1), 0.12, 0.2);
      for (const across of [-a.half + 0.2, 0, a.half - 0.2]) { const [x, , z] = a.p(across); if (footing(x, z, a.s) && (across || a.y > 1.2)) g.put(fitted('rh_s_gantry_support', x, z, a.yaw, [0.3, a.y - DECK - 0.2, 0.3])); }
    }
    // a girder under either edge carries the high end out over the floor road, where no leg can stand: a lower chord and a zigzag between it and the deck
    // (the chord never hangs lower than 1.3 m over the floor: karts pass under it)
    const chord = q => -0.3 - Math.min(Math.max(q.y - 1.6, 0), 0.5);
    for (let n = 0; n < steps; n++) for (const side of [-1, 1]) {
      const a = stations[n], b = stations[n + 1], e = q => side * (q.half - 0.04);
      steel.bar(a.p(side * (a.half - 0.3), -DECK - 0.09), b.p(side * (b.half - 0.3), -DECK - 0.09), 0.1, 0.18);
      if (Math.min(a.y, b.y) < 1.7) continue;
      red.bar(a.p(e(a), chord(a)), b.p(e(b), chord(b)), 0.09);
      if (n % 2 === 0) steel.bar(a.p(e(a), -0.3), b.p(e(b), chord(b)), 0.06); else steel.bar(a.p(e(a), chord(a)), b.p(e(b), -0.3), 0.06);
    }
    for (const side of [-1, 1]) steel.bar(high.p(side * (high.half - 0.04), -0.3), high.p(side * (high.half - 0.04), chord(high)), 0.08);
    steel.bar(high.p(-high.half + 0.04, chord(high)), high.p(high.half - 0.04, chord(high)), 0.08);
    const prim = (s, m) => s.positions.length ? { prim: s, at: [0, 0, 0], ...m } : null;
    g.put([prim(top, painted(ART.ramp(r.sign), { roughness: 0.7, name: RAMP_MATERIAL(r.sign) })), prim(under, DARK), prim(fascia, { ...painted(ART.hazard, { name: 'race_hazard' }) }), prim(skirt, NAVY), prim(steel, STEEL), prim(red, RED), prim(white, WHITE)]);
    part('race ramp', mesh(`race_set_ramp_${r.sign < 0 ? 'up' : 'down'}`, g.items), mid.x, 0, mid.z, { components: HEAVY });
  }

  // ---- the start gantry: Synty's truss on two legs over the line, a board of five lamps under it facing the grid, START on top ----
  {
    const g = group(GANTRY.x, GANTRY.z), yaw = GANTRY.yaw, [fx, fz] = START_LAMP_FACING, span = Math.hypot(GANTRY.legs[0][0] - GANTRY.legs[1][0], GANTRY.legs[0][1] - GANTRY.legs[1][1]);
    for (const [x, z] of GANTRY.legs) g.put([...fitted('rh_s_gantry_support', x, z, yaw, [GANTRY.section, GANTRY.top, GANTRY.section]), { box: [GANTRY.section + 0.3, 0.1, GANTRY.section + 0.3], at: [x, 0.05, z], yaw, ...DARK }]);
    g.put(fitted('rh_s_gantry', GANTRY.x, GANTRY.z, yaw, [span + GANTRY.section, GANTRY.top - GANTRY.under, GANTRY.section], GANTRY.under));
    const lampY = START_LAMPS[0][1], middle = START_LAMPS[2], off = 0.34 - START_BOARD.thick / 2 - 0.03;
    g.put({ box: [START_BOARD.wide, START_BOARD.high, START_BOARD.thick], at: [middle[0] - fx * (0.34 - off), lampY, middle[2] - fz * (0.34 - off)], yaw, ...DARK });
    g.put({ box: [START_BOARD.wide + 0.1, 0.05, START_BOARD.thick + 0.06], at: [middle[0] - fx * (0.34 - off), lampY + START_BOARD.high / 2 + 0.025, middle[2] - fz * (0.34 - off)], yaw, ...WHITE });
    for (const side of [-1, 1]) g.put({ box: [0.06, GANTRY.under - lampY - START_BOARD.high / 2 + 0.05, 0.06], at: [middle[0] - fx * (0.34 - off) + fz * side * 1.2, (GANTRY.under + lampY + START_BOARD.high / 2) / 2, middle[2] - fz * (0.34 - off) - fx * side * 1.2], yaw, ...STEEL });
    const facing = Math.atan2(fx, fz) * 180 / Math.PI;
    for (const [x, y, z] of START_LAMPS) {
      g.put({ prim: lathe([[START_LAMP_RADIUS, -0.02], [START_LAMP_RADIUS + 0.045, -0.02], [START_LAMP_RADIUS + 0.045, 0.09], [START_LAMP_RADIUS, 0.09]], 20), at: [x - fx * 0.03, y, z - fz * 0.03], pitch: 90, yaw: facing, ...STEEL });
      g.put({ prim: lathe([[START_LAMP_RADIUS, 0], [0, 0]], 20), at: [x - fx * 0.012, y, z - fz * 0.012], pitch: 90, yaw: facing, ...LENS });
    }
    g.put(fitted('rh_sign_start', GANTRY.x + fx * 0.1, GANTRY.z + fz * 0.1, facing, [2.4, 0.9, 0.07], GANTRY.top)); g.put(fitted('rh_sign_finish', GANTRY.x - fx * 0.1, GANTRY.z - fz * 0.1, facing + 180, [2.4, 0.9, 0.07], GANTRY.top));
    GANTRY.legs.forEach(([x, z], k) => g.put(scaled('rh_flag_1', x, z, facing + (k ? 30 : -30), 0.9, GANTRY.top + 0.2)));
    part('race gantry', mesh('race_set_gantry', g.items), GANTRY.x, 0, GANTRY.z, { components: HEAVY });
  }

  // ---- the two paddocks in the loops' middles: pit gear, low enough to hide no road ----
  /** A spot in pit n, (dx, dz) from its middle, drawn in toward the middle until it is `need` metres from every road. */
  const pit = (n, dx, dz, need = 3.75) => {
    let x = PITS[n].x + dx, z = PITS[n].z + dz;
    for (let k = 0; k < 60 && clear(x, z, 0, -1) < need; k++) { x += (PITS[n].x - x) * 0.06; z += (PITS[n].z - z) * 0.06; }
    return [x, z];
  };
  const pitted = (key, n, dx, dz, yaw, o = {}, need) => put(key, ...pit(n, dx, dz, need), yaw, { ...o, thrown: true });
  // PIT B, beside the grid: the pit wall, its timing screen turned to the camera, the trolleys
  pitted('rh_pit_wall', 1, -0.5, 0.2, 0, { scale: 0.72 }, 4.3); pitted('rh_computer_bank', 1, -0.7, -2.5, 270, { scale: 0.62 }, 4.1); pitted('rh_trolley_1', 1, 0.4, 1.5, 20, { scale: 0.6 }, 4);
  pitted('rh_fuel_can_1', 1, 1.3, -0.1, 40); pitted('rh_fuel_can_2', 1, 1.5, -0.5, 110); pitted('rh_fuel_can_3', 1, 1.15, -0.55, 0); pitted('rh_tyre_stack_2', 1, -0.9, 2.6, 0, { scale: 0.7 }, 3.9);
  pitted('rh_front_jack', 1, 0.9, -1.5, 60, { scale: 0.7 }, 3.9); pitted('rh_extinguisher', 1, -1.1, 1.5, 0);
  {
    const [w, h] = [SCREEN.wide, SCREEN.high], foot = 0.55, items = [
      { prim: print([[-w / 2, foot, 0.05], [w / 2, foot, 0.05], [w / 2, foot + h, 0.05], [-w / 2, foot + h, 0.05]], [0, 0, 1], whole(SCREEN)), at: [0, 0, 0], ...painted(ART.screen, { glow: 1.6, roughness: 0.25, name: 'race_screen' }) },
      { box: [w + 0.12, h + 0.12, 0.08], at: [0, foot + h / 2, 0], ...DARK }, { box: [0.07, foot, 0.07], at: [-w / 2 + 0.2, foot / 2, 0], ...STEEL }, { box: [0.07, foot, 0.07], at: [w / 2 - 0.2, foot / 2, 0], ...STEEL }, { box: [w, 0.05, 0.5], at: [0, 0.025, 0], ...DARK },
    ].map(item => ({ ...item, yaw: 0 }));
    const [x, z] = pit(1, 0.9, -0.4, 4.5);
    part('race timing screen', mesh('race_set_screen', items), x, 0, z);
  }
  // PIT A: a spare kart up on stands, the tyre rack, the tool cabinet, fuel
  {
    const [kx, kz] = pit(0, 0.1, 0.3, 4.3);
    put('rh_kart', kx, kz, 125, { up: 0.34, thrown: true }); for (const [x, z] of [[-0.4, -0.45], [0.6, -0.1], [-0.55, 0.25], [0.4, 0.55]]) put('rh_jack_stand', kx + x, kz + z, 0, { scale: 0.75, thrown: true });
    const [rx, rz] = pit(0, 0.9, -2.4, 4);
    put('rh_tyre_rack', rx, rz, 100, { scale: 0.62, thrown: true }); put('rh_tyre_rack_tyres', rx, rz, 100, { scale: 0.62, up: 0.12, thrown: true });
    const [cx, cz] = pit(0, -1, 0.1, 4);
    put('rh_tool_cabinet', cx, cz, 60, { scale: 0.75, thrown: true }); put('rh_tool_cabinet_top', cx, cz, 60, { scale: 0.75, up: top('rh_tool_cabinet', 0.75), thrown: true });
  }
  pitted('rh_pit_box_2', 0, 0.6, -3.6, 65, { scale: 0.5 }, 3.9); pitted('rh_gas_can', 0, 1.1, -1.2, 20); pitted('rh_oil_can', 0, 1.2, -0.85, 80); pitted('rh_car_jack', 0, -0.9, -1.4, 300, { scale: 0.7 }, 3.9);
  pitted('rh_cone_1', 0, -1.6, 0.2, 0, { scale: 0.7 }, 3.7); pitted('rh_cone_1', 1, 1.6, 0, 0, { scale: 0.7 }, 3.7);

  // ---- the sponsors' boards: a row behind the far tyre wall, a row along the paddock side ----
  const FAR_BOARDS = -13.08;
  /** The strip of its sheet board n wears. */
  const strip = n => { const [across, down] = filled(BOARD), row = n % BOARD.stack; return [0, row * down, across, (row + 1) * down]; };
  const boardMesh = n => mesh(`race_set_board_${n}`, [
    { prim: print([[-BOARD.wide / 2, 0.12, 0.04], [BOARD.wide / 2, 0.12, 0.04], [BOARD.wide / 2, 0.12 + BOARD.high, 0.04], [-BOARD.wide / 2, 0.12 + BOARD.high, 0.04]], [0, 0, 1], strip(n)), at: [0, 0, 0], ...painted(ART.boards(Math.floor(n / BOARD.stack)), { glow: 0.3, roughness: 0.5, name: `race_boards_${Math.floor(n / BOARD.stack)}` }) },
    { box: [BOARD.wide + 0.06, BOARD.high + 0.06, 0.06], at: [0, 0.12 + BOARD.high / 2, 0], ...DARK }, { box: [0.08, 0.14, 0.5], at: [-BOARD.wide / 2 + 0.3, 0.07, -0.05], ...STEEL }, { box: [0.08, 0.14, 0.5], at: [BOARD.wide / 2 - 0.3, 0.07, -0.05], ...STEEL },
  ]);
  const boardSide = n => mesh(`race_set_board_side_${n}`, [
    { prim: print([[0.04, 0.12, BOARD.wide / 2], [0.04, 0.12, -BOARD.wide / 2], [0.04, 0.12 + BOARD.high, -BOARD.wide / 2], [0.04, 0.12 + BOARD.high, BOARD.wide / 2]], [1, 0, 0], strip(n)), at: [0, 0, 0], ...painted(ART.boards(Math.floor(n / BOARD.stack)), { glow: 0.3, roughness: 0.5, name: `race_boards_${Math.floor(n / BOARD.stack)}` }) },
    { box: [0.06, BOARD.high + 0.06, BOARD.wide + 0.06], at: [0, 0.12 + BOARD.high / 2, 0], ...DARK }, { box: [0.5, 0.14, 0.08], at: [-0.05, 0.07, -BOARD.wide / 2 + 0.3], ...STEEL }, { box: [0.5, 0.14, 0.08], at: [-0.05, 0.07, BOARD.wide / 2 - 0.3], ...STEEL },
  ]);
  for (let n = 0; n < 8; n++) part('race board', boardMesh(n % SPONSORS.length), -9.8 + n * 2.8, 0, FAR_BOARDS, { components: null });
  for (let n = 0; n < 8; n++) part('race board', boardSide((n + 3) % SPONSORS.length), -15.25, 0, -9.8 + n * 2.8, { components: null });

  // ---- light poles along the far sides, bunting from head to head, a marshal's flags at the far corners ----
  const strung = ([x0, z0], [x1, z1], thrown) => {
    const long = Math.hypot(x1 - x0, z1 - z0), count = Math.round(long / 4.2), yaw = Math.atan2(x1 - x0, z1 - z0) * 180 / Math.PI - 90;
    for (let n = 0; n < count; n++) { const t = (n + 0.5) / count; place('rh_bunting_2', x0 + (x1 - x0) * t, z0 + (z1 - z0) * t, yaw, { y: Y + POLES.high - 0.42 - Math.sin(t * Math.PI) * 0.3, scale: [long / count / 4.98, 1.25, 1], shadows: false, ...(thrown ? { components: THROWN } : {}) }); }
  };
  POLES.far.forEach(([x, z], n) => { put('rh_light_stadium_4', x, z, 0, { scale: 0.9 }); if (n) strung(POLES.far[n - 1], [x, z], false); });
  POLES.side.forEach(([x, z], n) => { put('rh_light_stadium_4', x, z, 90, { scale: 0.9 }); if (n) strung(POLES.side[n - 1], [x, z], false); });
  strung(POLES.side[0], [-15.9, -13.4], false); strung([-15.9, -13.4], POLES.far[0], false);
  put('rh_flag_4', -14.4, -12.6, 45, { scale: 0.8 }); put('rh_flag_4', 13.6, -12.4, 20, { scale: 0.8 }); put('rh_tyre_stack_1', -14.9, -11.8, 0, { scale: 0.8 }); put('rh_tyre_stack_3', -13.9, -13.2, 70, { scale: 0.8 });
  // boards of arrows on posts outside the far turns (the left-hand ones turned over, so every board points the way round)
  const arrows = left => mesh(left ? 'race_set_arrows_left' : 'race_set_arrows_right', [...fitted('rh_sign_arrows_large', 0, 0, 0, [1.7, 0.62, 0.06], 0.5).map(item => left ? { ...item, roll: 180, at: [-item.at[0], 0.5 + 0.62 + (0.5 - item.at[1]), item.at[2]] } : item),
    { box: [0.06, 0.55, 0.06], at: [-0.6, 0.275, -0.02], ...STEEL }, { box: [0.06, 0.55, 0.06], at: [0.6, 0.275, -0.02], ...STEEL }]);
  for (let s = FLOOR_FROM + 2; s < FLOOR_TO - 2; s += 3.4) {
    const c = at(s), turns = bend(s), out = -Math.sign(turns) * (WALL.across + 0.6), x = c.x + c.dz * out, z = c.z - c.dx * out, nx = c.dz * Math.sign(out), nz = -c.dx * Math.sign(out);
    if (Math.abs(turns) < 0.15 || nz > -0.5 || clear(x, z, s) < WALL.across + 1.2 || [...POLES.far, ...POLES.side].some(([px, pz]) => Math.hypot(px - x, pz - z) < 1.2)) continue;
    add({ name: 'race arrows', mesh: arrows(turns < 0), position: [fix(x), fix(Y), fix(Math.max(z, FAR_BOARDS + 0.3))], rotation: quat(Math.atan2(-nx, -nz) * 180 / Math.PI), scale: [1, 1, 1], castShadows: true, ...(Math.abs(x) < GX && Math.abs(z) < HALF ? { components: THROWN.map(q => ({ ...q })) } : {}) });
  }

  // ---- the hall: a pale wall with a red band, the grandstand and its crowd on the far wing, the paddock on the side wing ----
  material('race_wall', { color: [0.66, 0.63, 0.56, 1], roughness: 0.85 }); material('race_band', { color: [0.7, 0.08, 0.06, 1], roughness: 0.6 }); material('race_band_dark', { color: [0.04, 0.045, 0.06, 1], roughness: 0.7 });
  material('race_wing', { texture: `${KIT}/${ART.concrete}`, color: [1, 1, 1, 1], roughness: 0.55 });
  sheet('race floor', 'up', [WING_MID, Y, MID], [WING, SIDE], 'race_wing', PLATE); sheet('race floor', 'up', [0, Y, WING_MID], [HALF * 2, WING], 'race_wing', PLATE);
  sheet('race wall', '+x', [BACK + 0.02, Y + 3, MID], [SIDE, 6], 'race_wall', 6); sheet('race wall', '+z', [MID, Y + 3, BACK + 0.02], [SIDE, 6], 'race_wall', 6);
  box('race band', [BACK + 0.05, Y + 1.25, MID], [0.05, 0.5, SIDE], 'race_band', { shadows: false }); box('race band', [MID, Y + 1.25, BACK + 0.05], [SIDE, 0.5, 0.05], 'race_band', { shadows: false });
  box('race skirting', [BACK + 0.05, Y + 0.12, MID], [0.06, 0.24, SIDE], 'race_band_dark', { shadows: false }); box('race skirting', [MID, Y + 0.12, BACK + 0.05], [SIDE, 0.24, 0.06], 'race_band_dark', { shadows: false });
  // a painted sheet on a wall, framed: facing +z on the -z wall or +x on the -x wall, `t` along it, `up` its foot
  const hung = (name, uri, { wide, high }, part, wall, t, up, glow) => {
    const face = wall === 'z' ? print([[-wide / 2, 0, 0.06], [wide / 2, 0, 0.06], [wide / 2, high, 0.06], [-wide / 2, high, 0.06]], [0, 0, 1], part) : print([[0.06, 0, wide / 2], [0.06, 0, -wide / 2], [0.06, high, -wide / 2], [0.06, high, wide / 2]], [1, 0, 0], part);
    const sheetMesh = mesh(name, [{ prim: face, at: [0, 0, 0], ...painted(uri, { glow, name: name + '_face' }) }, { box: wall === 'z' ? [wide + 0.24, high + 0.24, 0.1] : [0.1, high + 0.24, wide + 0.24], at: [0, high / 2, 0], ...DARK }]);
    return add({ name: name.replace(/_/g, ' '), mesh: sheetMesh, position: wall === 'z' ? [fix(t), fix(Y + up), BACK + 0.1] : [BACK + 0.1, fix(Y + up), fix(t)], rotation: quat(0), scale: [1, 1, 1], castShadows: false });
  };
  // (between the columns that carry the storey above: they stand 1.3 and -10.3 along either wall)
  hung('race_set_title', ART.title, TITLE, whole(TITLE), 'z', -4.5, 5, 0.9); hung('race_set_map', ART.map, MAP, whole(MAP), 'x', 5.2, 1.7, 0.45); hung('race_set_records', ART.records, RECORDS, whole(RECORDS), 'x', 10.75, 1.7, 0.7);
  [[2.3, 1], [2.85, 3], [3.4, 5], [3.95, 2], [4.5, 4]].forEach(([x, n]) => place(`rh_neon_${n}`, x, BACK + 0.2, 0, { y: Y + 4.8, shadows: false }));
  // the grandstand: Synty's bleachers side by side, the crowd on their rows, speakers at the ends
  const rows = [[0.52, -1.1], [1.05, -2.05], [1.61, -3.12], [2.15, -4.22]];   // the model's own footboards: height, depth from its front
  for (let n = 0; n < 5; n++) {
    const x = GRANDSTAND.x0 + n * 5, z = GRANDSTAND.z1 - 0.37;
    place('rh_bleachers_1', x, z, 0, { y: Y });
    rows.forEach(([up, deep], k) => [0, 1].forEach(half => { const key = `rh_crowd_group_${(n + k + half * 2) % 4 + 1}`, wide = (catalog[key] ? catalog[key].max[0] : 3) * 0.72; place(key, x + 0.15 + half * 2.45 + ((n * 7 + k * 3 + half) % 3) * 0.5 * Math.max(2.3 - wide, 0), z + deep, 0, { y: Y + up, scale: 0.72, shadows: false }); }));
  }
  place('rh_bleachers_barrier_1', GRANDSTAND.x0, GRANDSTAND.z1 - 0.37, 0, { y: Y }); place('rh_bleachers_barrier_1', GRANDSTAND.x1 - 0.3, GRANDSTAND.z1 - 0.37, 0, { y: Y });
  put('rh_speakers_tall', -12.4, -14.9, 20, { scale: 0.9 }); put('rh_speakers_tall', 12.4, -14.9, -20, { scale: 0.9 });
  put('rh_food_cart', 8.6, -14.6, 180); put('rh_drink_fridge', 10.4, -14.9, 0); put('rh_table', -8.4, -14.6, 0); put('rh_chair_metal', -9.3, -14.2, 150); put('rh_chair_metal', -7.6, -14.1, 200);
  put('rh_camera_tripod', 0.6, -14.3, 0); put('rh_balloon_1', -4.4, -15.2, 0); put('rh_balloon_2', 4.6, -15.3, 0); put('rh_balloon_3', 12.3, -13.6, 0);
  // the paddock: the workshop along the wall, the podium in the corner
  put('rh_workbench', BACK + 0.75, -7.2, 90); put('rh_tool_wall', BACK + 0.08, -7.2, 90, { back: true, up: 1.5 }); put('rh_shelves_tall', BACK + 0.55, -3.4, 90); put('rh_tool_cabinet', BACK + 0.6, -9.9, 90); put('rh_tool_cabinet', BACK + 0.6, -10.95, 90);
  put('rh_tyre_rack', BACK + 0.6, -0.4, 90); put('rh_tyre_rack_tyres', BACK + 0.6, -0.4, 90, { up: 0.2 }); put('rh_tyre_rack_tyres', BACK + 0.6, -0.4, 90, { up: 1.05 }); put('rh_engine_stand', -19.6, -5.2, 40); put('rh_pit_box_2', -18.4, -9.2, 15);
  put('rh_tyre_stack_5', -19.9, -1.6, 0); put('rh_tyre_stack_2', -20.6, 1.4, 50); put('rh_trolley_3', -19.2, -2.6, 100); put('rh_fuel_can_1', -20.5, -5.9, 0); put('rh_gas_can', -20.2, -6.3, 30); put('rh_kart', -18.6, -6.9, 200, { up: 0.07 });
  put('rh_table', -18.2, 11.4, 0); put('rh_drink_fridge', BACK + 0.6, 12.3, 90); put('rh_chair_metal', -17.4, 10.6, 160); put('rh_balloon_2', -16.4, 12.2, 0);
  put('rh_podium', -18.6, -18.6, 45); put('rh_trophy_1', -18.6, -18.6, 45, { up: top('rh_podium') }); put('rh_trophy_4', -17.45, -19.75, 45, { up: top('rh_podium') * 0.72 }); put('rh_trophy_5', -19.75, -17.45, 45, { up: top('rh_podium') * 0.5 });
  put('rh_balloon_1', -20.6, -19.4, 45); put('rh_balloon_3', -19.4, -20.6, 45); put('rh_flag_2', -21.2, -16.2, 0); put('rh_flag_3', -16.2, -21.2, 90);

  // ---- the light: warm spots high over the circuit with no fitting, the poles' heads, colour in the paddocks and on the wings ----
  const KEY = [1, 0.95, 0.85], WARM = [1, 0.8, 0.55], PINK = [1, 0.3, 0.6], CYAN = [0.3, 0.85, 1], AMBER = [1, 0.66, 0.2];
  for (const [x, z] of LAMPS.at) lamp(x, Y + LAMPS.high, z, KEY, 1.7, 22, { dir: [0, -1, 0], cone: 0.62, radius: 0.14 });
  for (const [x, z] of POLES.far) lamp(x, Y + POLES.high + 0.3, z + 0.9, WARM, 1.1, 9, { shadows: false });
  for (const [x, z] of POLES.side) lamp(x + 0.9, Y + POLES.high + 0.3, z, WARM, 1.1, 9, { shadows: false });
  lamp(PITS[1].x, Y + 2.6, PITS[1].z, CYAN, 0.9, 5.5, { shadows: false }); lamp(PITS[0].x, Y + 2.6, PITS[0].z, AMBER, 0.9, 5.5, { shadows: false });
  for (const x of [-8.5, 0, 8.5]) lamp(x, Y + 5.6, -15.2, WARM, 1.5, 10, { shadows: false });
  lamp(0, Y + 7.4, BACK + 2.4, PINK, 1.4, 9, { shadows: false }); lamp(-17.4, Y + 3.2, -17.4, PINK, 1.3, 7, { shadows: false });
  lamp(-18.6, Y + 4.2, -6, WARM, 1.4, 9, { shadows: false }); lamp(-18.6, Y + 4.2, 6.5, CYAN, 1.1, 9, { shadows: false });
}
