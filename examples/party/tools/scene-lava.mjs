// scene-lava.mjs — storey 12, the floor that is lava: a foundry. The play square is a steel grating over a pit of
// molten metal (plates of two cells by two, their holes cut by Code/LavaPiece.gs, a steel rim round them); the lava
// is one sheet under it that LavaPiece raises, with a curtain where it runs off the building's open edges. The
// blocks are a pool of PIECES entities and a rack of one mesh a shape and turn (four bevelled cells each, painted by
// LavaPiece). On the far wing three furnaces pour down channels to drains at the square's edge, crucibles hang on
// chains between them; on the side wing a fourth furnace with its channel, beams still glowing from it, the control
// cabin, tanks, a generator and a floodlight: nothing there is a platform, everything reads from above. tools/lava-layout.mjs says where everything is and why (what the play camera
// sees); the painted sheets are tools/lava-art.mjs's. Everything that stands on the wings is a thing of its own (or
// a few baked together about their own middle), so that the breaking throws each its own way.
import fs from 'node:fs';
import path from 'node:path';
import { HALF, MID, SIDE } from './scene-building.mjs';
import { mergeGlb, quad } from './merge-glb.mjs';
import { STOREY, BACK, FLOOR, N, CELL, LAYER, PIECES, KINDS, TURNS, SHAPES, reach, BLOCK, BLOCK_MESH, IDS, CHUTE, GRATE, PIT, RIM, LAVA, FURNACE, FURNACES, CHANNEL, CHANNELS, DRAINS, CRUCIBLE, CRUCIBLES, SIDE_FURNACE, HOT, CABIN, ALARM, FLOODLIGHT,
  GLOW, LAMPS, OCCLUDERS, SIGNS, ART, REPEAT, stamp, seen, view } from './lava-layout.mjs';

export { CHUTE, LAVA, FURNACES, CHANNELS, CRUCIBLES, ALARM, LAMPS, OCCLUDERS, seen, view };

export const packs = ({ downloads }) => ({
  egypt: { dir: path.join(downloads, 'POLYGON_AncientEgypt_SourceFiles_v3'), fbx: 'FBX', lists: ['MaterialList_PolygonAncientEgypt.txt'], prefix: 'egypt_' },
  empire: { dir: path.join(downloads, 'POLYGON_AncientEmpire_SourceFiles_v4'), fbx: 'FBX', lists: ['MaterialList_PolygonAncientEmpire.txt'], prefix: 'empire_' },
});
const many = (key, stem, list) => Object.fromEntries(list.map(n => [`${key}_${n}`, `${stem}_0${n}`]));
export const assets = {
  lv_pipes: 'apoc:SM_Prop_Pipes_01', lv_pipes_valves: 'apoc:SM_Prop_Pipes_Valves_01', lv_valve_b: 'apoc:SM_Prop_Pipe_Valve_02', lv_pipe_large: 'apoc:SM_Prop_Pipe_Large_01',
  lv_sign_caution: 'apoc:SM_Prop_Sign_Caution_01', lv_sign_danger: 'apoc:SM_Prop_Sign_Danger_01', lv_speaker: 'apoc:SM_Prop_Loud_Speaker_01', lv_plate: 'apoc:SM_Prop_DiamondPlate_01',
  lv_hook: 'build:SM_Bld_Crane_Hook_01', lv_cabin: ['build:SM_Bld_Portable_Office_01', { drop: '_Glass_' }], lv_i_beam_a: 'build:SM_Prop_I_Beam_01',
  lv_beam_stack: 'build:SM_Prop_Beam_Stack_01', lv_anvil: 'build:SM_Prop_Anvil_01', lv_fuel_tank: 'build:SM_Prop_Fuel_Tank_01', lv_generator: 'build:SM_Prop_Generator_Large_01', lv_compressor: 'build:SM_Prop_Compressor_01',
  lv_propane: 'build:SM_Prop_Propane_Tall_02', lv_floodlights: 'build:SM_Prop_Floodlights_01', lv_barrier: 'build:SM_Prop_Barrier_Long_01', lv_skip: 'build:SM_Prop_Skip_01', ...many('lv_sign', 'build:SM_Prop_Sign', [1, 2, 5]),
  lv_pot_b: 'egypt:SM_Prop_Smelting_Pot_02', lv_forge: 'empire:SM_Prop_Forge_01', lv_chain_1: 'pracer:SM_Gen_Prop_Chain_01',
};

/** LavaPiece.Kind. */
export const KIND = { block: 0, surface: 1, curtain: 2, grate: 3, thrown: 4, heavy: 5, glow: 6, hung: 7, molten: 8 };
const STEEL = { color: [0.16, 0.15, 0.14], roughness: 0.5, metallic: 0.6, name: 'lava_steel' }, IRON = { color: [0.07, 0.065, 0.06], roughness: 0.7, metallic: 0.4, name: 'lava_iron' };
const EMBER = { color: [1, 0.45, 0.1], emissive: [5, 1.7, 0.2], roughness: 1, name: 'lava_ember' }, BOARD = { color: [0.03, 0.028, 0.026], roughness: 0.7, name: 'lava_board' };
const SOOT = [0.36, 0.3, 0.27];
const fix = v => +v.toFixed(3);

/** A shape built of flat faces, each with one texture coordinate for the whole of it or one a corner. */
function faces() {
  const positions = [], normals = [], uvs = [], indices = [];
  const face = (points, toward, uv) => {
    const [a, b, c] = points, e = b.map((v, i) => v - a[i]), f = c.map((v, i) => v - a[i]);
    const n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]], flip = n[0] * toward[0] + n[1] * toward[1] + n[2] * toward[2] < 0, long = Math.hypot(...toward) || 1, base = positions.length / 3;
    points.forEach((p, k) => { positions.push(...p); normals.push(...toward.map(v => v / long)); uvs.push(...(Array.isArray(uv[0]) ? uv[k] : uv)); });
    for (let k = 1; k + 1 < points.length; k++) indices.push(base, base + (flip ? k + 1 : k), base + (flip ? k : k + 1));
  };
  const box = ([x0, y0, z0], [x1, y1, z1], uv) => {
    face([[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], [0, 1, 0], uv); face([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], [0, -1, 0], uv);
    face([[x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0]], [1, 0, 0], uv); face([[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], [-1, 0, 0], uv);
    face([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], [0, 0, 1], uv); face([[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]], [0, 0, -1], uv);
  };
  return { face, box, prim: () => ({ positions: new Float32Array(positions), normals: new Float32Array(normals), uvs: new Float32Array(uvs), indices: new Uint32Array(indices) }) };
}
/** A block: its four cells, each a bevelled cube, walls only where no cell of it is beside; the origin under the middle of its footprint. A pixel's u says what it is on (BLOCK.u). */
function blockPrim(kind, turn) {
  const cells = SHAPES[kind][turn], [rx, rz] = reach(kind, turn), b = BLOCK.bevel, H = LAYER, s = faces(), has = (x, z) => cells.some(c => c[0] === x && c[1] === z);
  const top = [BLOCK.u.top, 0.5], rim = [BLOCK.u.rim, 0.5], seam = [BLOCK.u.bevel, 0.5], r = b + BLOCK.rim, p = r + BLOCK.slope, D = H - BLOCK.sunk, wall = (t0, t1) => [[BLOCK.u.wall + 0.5 * t0, 0], [BLOCK.u.wall + 0.5 * t1, 0], [BLOCK.u.wall + 0.5 * t1, 1], [BLOCK.u.wall + 0.5 * t0, 1]];
  for (const [cx, cz] of cells) {
    const x0 = (cx - rx / 2) * CELL, x1 = x0 + CELL, z0 = (cz - rz / 2) * CELL, z1 = z0 + CELL;
    // the top: a raised rim round a sunk panel
    s.face([[x0 + p, D, z0 + p], [x1 - p, D, z0 + p], [x1 - p, D, z1 - p], [x0 + p, D, z1 - p]], [0, 1, 0], top);
    for (const [ax, az, bx, bz, nx, nz] of [[x1, z0, x1, z1, 1, 0], [x0, z0, x0, z1, -1, 0], [x0, z1, x1, z1, 0, 1], [x0, z0, x1, z0, 0, -1]]) {
      const inset = (x, z, d) => [x + (x === x0 ? d : -d), z + (z === z0 ? d : -d)], [a0, a1] = [inset(ax, az, b), inset(bx, bz, b)], [r0, r1] = [inset(ax, az, r), inset(bx, bz, r)], [p0, p1] = [inset(ax, az, p), inset(bx, bz, p)];
      s.face([[a0[0], H, a0[1]], [a1[0], H, a1[1]], [r1[0], H, r1[1]], [r0[0], H, r0[1]]], [0, 1, 0], rim);
      s.face([[r0[0], H, r0[1]], [r1[0], H, r1[1]], [p1[0], D, p1[1]], [p0[0], D, p0[1]]], [-nx * BLOCK.sunk, BLOCK.slope, -nz * BLOCK.sunk], seam);
    }
    s.face([[x1 - b, H, z0 + b], [x1 - b, H, z1 - b], [x1, H - b, z1], [x1, H - b, z0]], [1, 1, 0], seam); s.face([[x0 + b, H, z0 + b], [x0 + b, H, z1 - b], [x0, H - b, z1], [x0, H - b, z0]], [-1, 1, 0], seam);
    s.face([[x0 + b, H, z1 - b], [x1 - b, H, z1 - b], [x1, H - b, z1], [x0, H - b, z1]], [0, 1, 1], seam); s.face([[x0 + b, H, z0 + b], [x1 - b, H, z0 + b], [x1, H - b, z0], [x0, H - b, z0]], [0, 1, -1], seam);
    s.face([[x0, 0, z0], [x1, 0, z0], [x1, 0, z1], [x0, 0, z1]], [0, -1, 0], [BLOCK.u.wall + 0.25, 0.01]);
    if (!has(cx + 1, cz)) s.face([[x1, 0, z0], [x1, 0, z1], [x1, H - b, z1], [x1, H - b, z0]], [1, 0, 0], wall(0.04, 0.96));
    if (!has(cx - 1, cz)) s.face([[x0, 0, z0], [x0, 0, z1], [x0, H - b, z1], [x0, H - b, z0]], [-1, 0, 0], wall(0.04, 0.96));
    if (!has(cx, cz + 1)) s.face([[x0, 0, z1], [x1, 0, z1], [x1, H - b, z1], [x0, H - b, z1]], [0, 0, 1], wall(0.04, 0.96));
    if (!has(cx, cz - 1)) s.face([[x0, 0, z0], [x1, 0, z0], [x1, H - b, z0], [x0, H - b, z0]], [0, 0, -1], wall(0.04, 0.96));
  }
  return s.prim();
}
/** A made-up pile for pictures: block i's corner cell, the layer it rests on, its shape and turn, dropped as the dropper would (on the highest thing under any of its cells). */
function staged() {
  let seed = 4711;
  const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const top = new Array(N * N).fill(0), out = [];
  for (let i = 0; i < PIECES; i++) {
    const kind = Math.floor(rnd() * KINDS), turn = Math.floor(rnd() * TURNS), [rx, rz] = reach(kind, turn), x = Math.floor(rnd() * (N - rx + 1)), z = Math.floor(rnd() * (N - rz + 1));
    const cells = SHAPES[kind][turn].map(c => (x + c[0]) + (z + c[1]) * N), layer = Math.max(...cells.map(c => top[c]));
    for (const c of cells) top[c] = layer + 1;
    out.push([x, layer, z, kind * TURNS + turn]);
  }
  return out;
}

export default function ({ scene, add, place, box, lamp, sheet, material, level, catalog, quat, root, KIT }) {
  const Y = level(STOREY);
  const stamped = path.join(root, KIT, ART.stamp);
  if (!fs.existsSync(stamped)) { console.log('build: the foundry has no art yet (node tools/lava-art.mjs), the foundry is left out'); return; }
  if (JSON.parse(fs.readFileSync(stamped, 'utf8')).stamp !== stamp()) console.log('build: the foundry has changed since its art was drawn: node tools/lava-art.mjs');

  const mesh = (name, items) => {
    if (scene.meshes.some(m => m.name === name)) return name;
    const file = `${KIT}/${name}.glb`;
    mergeGlb(path.join(root, file), name, items.flat(4).filter(Boolean));
    scene.meshes.push({ name, gltf: file });
    return name;
  };
  const piece = (kind, more = {}) => [{ type: 'LavaPiece', Kind: kind, ...more }];
  const FALLS = [{ type: 'FloorPiece', Storey: STOREY }];
  /** A mesh of this storey at (x, z), `y` over the floor. */
  const part = (name, meshName, x, y, z, o = {}) => add({ ...(o.id ? { id: o.id } : {}), name, mesh: meshName, position: [fix(x), fix(Y + y), fix(z)], rotation: quat(o.yaw || 0), scale: [1, 1, 1], castShadows: o.shadows ?? false,
    ...(o.visible === false ? { visible: false } : {}), ...(o.components ? { components: o.components.map(c => ({ ...c })) } : {}) });
  const solid = key => (catalog[key]?.parts || []).filter(p => !p.cut).map(p => path.join(root, p.glb));
  const missing = key => { if (!catalog[key]) place(key, 0, 0); return !catalog[key]; };
  const scaleOf = o => Array.isArray(o.scale) ? o.scale : [o.scale ?? 1, o.scale ?? 1, o.scale ?? 1];
  /** A model as items of a baked mesh, by its bounds: the middle of its footprint at (cx, cz), its foot `o.up` over the mesh's origin (o.y: its own origin's height instead), turned by yaw. */
  const model = (key, cx, cz, yaw = 0, o = {}) => {
    if (missing(key)) return [];
    const a = catalog[key], s = scaleOf(o), turn = yaw * Math.PI / 180, mx = (a.min[0] + a.max[0]) / 2 * s[0], mz = (a.min[2] + a.max[2]) / 2 * s[2];
    const at = [cx - (mx * Math.cos(turn) + mz * Math.sin(turn)), o.y ?? (o.up ?? 0) - a.min[1] * s[1], cz - (-mx * Math.sin(turn) + mz * Math.cos(turn))];
    return solid(key).map(glb => ({ glb, at, yaw, pitch: o.pitch || 0, roll: o.roll || 0, scale: s, ...(o.tint ? { tint: o.tint } : {}) }));
  };
  /** A model as items at its own origin. */
  const raw = (key, x, y, z, o = {}) => missing(key) ? [] : solid(key).map(glb => ({ glb, at: [x, y, z], yaw: o.yaw || 0, pitch: o.pitch || 0, roll: o.roll || 0, scale: scaleOf(o), ...(o.tint ? { tint: o.tint } : {}) }));
  const slab = (size, at, mat, o = {}) => ({ box: size, at, ...mat, ...o });
  const painted = (uri, glow, name, roughness = 0.6) => ({ uri, roughness, name, ...(glow ? { emissive: [glow, glow, glow], emissiveUri: uri } : {}) });
  const flat = (x0, z0, x1, z1, y, tile) => quad([[x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1]], [[x0 / tile, z0 / tile], [x1 / tile, z0 / tile], [x1 / tile, z1 / tile], [x0 / tile, z1 / tile]], [0, 1, 0]);
  /** Things baked into one mesh about (x, z) and stood there: thrown as one when the storey breaks. */
  const group = (name, x, z, items, o = {}) => part('lava ' + name, mesh('lava_set_' + (o.mesh || name).replace(/ /g, '_'), items), x, o.y || 0, z, { shadows: o.shadows ?? true, components: piece(o.kind ?? KIND.thrown, o.more) });
  /** A model stood on the wings as a thing of its own: its footprint's middle at (x, z). */
  const stood = (key, x, z, yaw = 0, o = {}) => {
    if (missing(key)) return;
    const a = catalog[key], s = scaleOf(o), turn = yaw * Math.PI / 180, mx = (a.min[0] + a.max[0]) / 2 * s[0], mz = (a.min[2] + a.max[2]) / 2 * s[2];
    place(key, x - (mx * Math.cos(turn) + mz * Math.sin(turn)), z - (-mx * Math.sin(turn) + mz * Math.cos(turn)), yaw, { y: Y + (o.y ?? (o.up ?? 0) - a.min[1] * s[1]), scale: o.scale ?? 1, name: 'lava ' + key.slice(3), ...(o.tint ? { tint: o.tint } : {}), components: piece(o.heavy ? KIND.heavy : KIND.thrown) });
  };

  // ---- the blocks: a rack of one mesh a shape and turn, and the pool the dropper deals from ----
  {
    const away = [0, Y - 60, 0], paint = { color: [1, 1, 1], roughness: 0.34, name: 'lava_block' }, pile = staged();
    for (let kind = 0; kind < KINDS; kind++) for (let turn = 0; turn < TURNS; turn++) {
      const name = mesh(BLOCK_MESH(kind, turn), [{ prim: blockPrim(kind, turn), at: [0, 0, 0], ...paint }]);
      add({ id: IDS.rack + kind * TURNS + turn, name: 'lava block rack', mesh: name, position: away, visible: false, castShadows: false });
    }
    for (let i = 0; i < PIECES; i++) add({ id: IDS.blocks + i, name: 'lava block', mesh: BLOCK_MESH(0, 0), position: away, rotation: quat(0), scale: [1, 1, 1], castShadows: true, components: piece(KIND.block, { Index: i, Staged: pile[i] }) });
  }

  // ---- the grating: plates of two cells by two, the I-beams under their cells' lines; the holes are LavaPiece's ----
  {
    const P = GRATE.plate * CELL, s = faces(), beam = [0.75, 0.5], h = GRATE.beam / 2;
    s.face([[0, 0, 0], [P, 0, 0], [P, 0, P], [0, 0, P]], [0, 1, 0], [[0, 0], [P / 8, 0], [P / 8, P / 8], [0, P / 8]]);
    for (let k = 0; k < GRATE.plate; k++) { const t = k * CELL; s.box([0, -GRATE.thick - GRATE.deep, Math.max(t - h, 0)], [P, -GRATE.thick, t + h], beam); s.box([Math.max(t - h, 0), -GRATE.thick - GRATE.deep, 0], [t + h, -GRATE.thick, P], beam); }
    const plate = mesh('lava_set_grate', [{ prim: s.prim(), at: [-P / 2, 0, -P / 2], ...STEEL }]);
    for (let j = 0; j < N / GRATE.plate; j++) for (let i = 0; i < N / GRATE.plate; i++) part('lava grate', plate, -FLOOR + (i + 0.5) * P, 0, -FLOOR + (j + 0.5) * P, { components: piece(KIND.grate) });
  }

  // ---- the rim: steel plate round the grating out to the square's edge, a hazard band along the pit, the pit's wall under it ----
  {
    const W = RIM.wide, L = 4, plate = painted(ART.plate, 0, 'lava_plate', 0.55), hazard = painted(ART.hazard, 0.12, 'lava_hazard', 0.6);
    const run = long => [
      slab([long, RIM.thick, W], [0, -RIM.thick / 2, W / 2], STEEL), slab([long, PIT.deep + 0.3 - RIM.thick, 0.3], [0, (-RIM.thick - PIT.deep - 0.3) / 2, 0.15], IRON),
      { prim: flat(-long / 2, 0.3, long / 2, W, 0.004, REPEAT.plate), at: [0, 0, 0], ...plate }, { prim: flat(-long / 2, 0, long / 2, 0.3, 0.004, REPEAT.hazard), at: [0, 0, 0], ...hazard },
    ];
    const side = mesh('lava_set_rim', run(L)), corner = mesh('lava_set_rim_corner', [slab([W, RIM.thick + PIT.deep * 0.4, W], [W / 2, -(RIM.thick + PIT.deep * 0.4) / 2, W / 2], STEEL), { prim: flat(0, 0, W, W, 0.004, REPEAT.plate), at: [0, 0, 0], ...plate }]);
    for (let n = 0; n < FLOOR * 2 / L; n++) {
      const t = -FLOOR + (n + 0.5) * L;
      part('lava rim', side, t, 0, FLOOR, { yaw: 0, components: FALLS }); part('lava rim', side, FLOOR, 0, t, { yaw: 90, components: FALLS });
      part('lava rim', side, t, 0, -FLOOR, { yaw: 180, components: FALLS }); part('lava rim', side, -FLOOR, 0, t, { yaw: 270, components: FALLS });
    }
    [[FLOOR, FLOOR, 0], [FLOOR, -FLOOR, 90], [-FLOOR, -FLOOR, 180], [-FLOOR, FLOOR, 270]].forEach(([x, z, yaw]) => part('lava rim', corner, x, 0, z, { yaw, components: FALLS }));
  }

  // ---- the lava: one sheet from the back walls to the open edges, a curtain down each open edge ----
  {
    const L = LAVA, molten = { color: [0.03, 0.008, 0.004], emissive: [2, 0.6, 0.05], roughness: 0.9, name: 'lava_surface' }, e = 0.03, x1 = L.x1 + e, z1 = L.z1 + e;
    const surface = mesh('lava_set_surface', [{ prim: quad([[L.x0, 0, L.z0], [x1, 0, L.z0], [x1, 0, z1], [L.x0, 0, z1]], [[0, 0], [1, 0], [1, 1], [0, 1]], [0, 1, 0]), at: [0, 0, 0], ...molten }]);
    part('lava surface', surface, 0, L.least, 0, { components: piece(KIND.surface) });
    const curtain = mesh('lava_set_curtain', [
      { prim: quad([[L.x0, -L.fall, z1], [x1, -L.fall, z1], [x1, 0, z1], [L.x0, 0, z1]], [[0, 1], [1, 1], [1, 0], [0, 0]], [0, 0, 1]), at: [0, 0, 0], ...molten },
      { prim: quad([[x1, -L.fall, z1], [x1, -L.fall, L.z0], [x1, 0, L.z0], [x1, 0, z1]], [[0, 1], [1, 1], [1, 0], [0, 0]], [1, 0, 0]), at: [0, 0, 0], ...molten },
    ]);
    part('lava curtain', curtain, 0, L.least, 0, { components: piece(KIND.curtain) });
  }

  // ---- the shell: tread plate on the wings, sooted panels on the walls over a hazard band ----
  {
    const plate = material('lava_wing', { texture: `${KIT}/${ART.plate}`, color: [0.8, 0.76, 0.72, 1], roughness: 0.6 }), wall = material('lava_wall', { texture: `${KIT}/${ART.wall}`, color: [0.9, 0.82, 0.76, 1], roughness: 0.8 });
    const stripes = material('lava_stripes', { texture: `${KIT}/${ART.hazard}`, color: [0.9, 0.85, 0.8, 1], roughness: 0.7 }), wainscot = 1.2, band = 6;
    sheet('lava wing', 'up', [(BACK - HALF) / 2, Y + 0.012, MID], [-BACK - HALF, SIDE], plate, REPEAT.plate); sheet('lava wing', 'up', [0, Y + 0.012, (BACK - HALF) / 2], [HALF * 2, -BACK - HALF], plate, REPEAT.plate);
    sheet('lava wall', '+x', [BACK + 0.03, Y + (wainscot + band) / 2, MID], [SIDE, band - wainscot], wall, REPEAT.wall); sheet('lava wall', '+z', [MID, Y + (wainscot + band) / 2, BACK + 0.03], [SIDE, band - wainscot], wall, REPEAT.wall);
    sheet('lava wall', '+x', [BACK + 0.03, Y + wainscot / 2, MID], [SIDE, wainscot], stripes, REPEAT.hazard); sheet('lava wall', '+z', [MID, Y + wainscot / 2, BACK + 0.03], [SIDE, wainscot], stripes, REPEAT.hazard);
  }

  // ---- the far wing: the furnaces, their channels and drains, crucibles on chains between them, what lies about ----
  {
    const F = FURNACE.scale, C = CHANNEL, long = C.z1 - C.z0, mid = (C.z0 + C.z1) / 2;
    for (const f of FURNACES) group('furnace', f.at[0], f.at[2], f.facing[0] ? [model('lv_forge', 0, 0, 90, { scale: F, tint: SOOT }), slab([0.5 * F, 0.62 * F, 0.8 * F], [0.42 * F, 1.03 * F, 0], EMBER)] : [
      model('lv_forge', 0, 0, 0, { scale: F, tint: SOOT }), slab([0.8 * F, 0.62 * F, 0.5 * F], [0, 1.03 * F, 0.42 * F], EMBER),
      slab([2.5 * F, 0.12, 0.5], [0, 0.06, 1.05 * F + 0.1], { ...painted(ART.hazard, 0.1, 'lava_hazard', 0.6), tile: 1 / REPEAT.hazard }),
    ], { kind: KIND.heavy, mesh: f.facing[0] ? 'furnace side' : 'furnace' });
    const kerbs = Math.ceil(long / 2), molten = { color: [0.03, 0.008, 0.004], emissive: [2, 0.6, 0.05], roughness: 0.9, name: 'lava_surface' };
    const channel = mesh('lava_set_channel', [
      slab([C.wide + C.kerb * 2, C.up - 0.04, long], [0, (C.up - 0.04) / 2, 0], IRON),
      [-1, 1].map(side => Array.from({ length: kerbs }, (_, n) => model('lv_i_beam_a', side * (C.wide + C.kerb) / 2, -long / 2 + (n + 0.5) * long / kerbs, 90, { up: C.up - 0.06, scale: [long / kerbs / 2, 1.25, 1], tint: [0.55, 0.5, 0.46] }))),
    ]);
    const pour = mesh('lava_set_pour', [{ prim: quad([[-C.wide / 2, 0, -long / 2], [C.wide / 2, 0, -long / 2], [C.wide / 2, 0, long / 2], [-C.wide / 2, 0, long / 2]], [[0, 0], [1, 0], [1, 1], [0, 1]], [0, 1, 0]), at: [0, 0, 0], ...molten }]);
    for (const c of CHANNELS) { part('lava channel', channel, c.x, 0, mid, { shadows: true, components: piece(KIND.heavy) }); part('lava pour', pour, c.x, C.up, mid, { components: piece(KIND.molten) }); }
    for (const d of DRAINS) stood('lv_plate', d.at[0], d.at[2], 0, { up: C.up - 0.1, scale: [1.15, 1.6, 0.6] });
    // the side furnace's channel runs along x: the same pieces, as much of them as its run is long
    {
      const run = SIDE_FURNACE.x1 - SIDE_FURNACE.x0, at = (SIDE_FURNACE.x0 + SIDE_FURNACE.x1) / 2, fit = run / long;
      add({ name: 'lava channel', mesh: channel, position: [fix(at), Y, SIDE_FURNACE.z], rotation: quat(90), scale: [1, 1, fix(fit)], castShadows: true, components: piece(KIND.heavy) });
      add({ name: 'lava pour', mesh: pour, position: [fix(at), fix(Y + C.up), SIDE_FURNACE.z], rotation: quat(90), scale: [1, 1, fix(fit)], castShadows: false, components: piece(KIND.molten) });
      stood('lv_plate', SIDE_FURNACE.drain[0], SIDE_FURNACE.drain[1], 90, { up: C.up - 0.1, scale: [1.15, 1.6, 0.6] });
    }
    for (const [x, z, yaw] of HOT) group('hot beams', x, z, model('lv_beam_stack', 0, 0, yaw).map(item => ({ ...item, glow: [2.2, 0.62, 0.07] })), { mesh: 'hot beams ' + yaw });

    const R = CRUCIBLE, drop = R.drop, bail = 0.85, reach = Math.hypot(R.radius, bail), lean = Math.atan2(R.radius, bail) * 180 / Math.PI, chain = 2.25;
    const hung = mesh('lava_set_crucible', [
      raw('lv_chain_1', 0, 0, 0, { scale: [1.6, (drop - 2.45) / chain, 1.6] }), raw('lv_hook', 0, -drop + 2.3, 0, { tint: [0.6, 0.55, 0.5] }),
      [-1, 1].map(side => raw('lv_chain_1', 0, -drop + bail, 0, { roll: side * lean, scale: [1.4, reach / chain, 1.4] })),
      model('lv_pot_b', 0, 0, 0, { y: -drop - R.high, scale: R.scale, tint: [0.42, 0.38, 0.36] }),
    ]);
    const fill = mesh('lava_set_fill', [{ prim: quad([[-0.6, 0, -0.6], [0.6, 0, -0.6], [0.6, 0, 0.6], [-0.6, 0, 0.6]], [[0, 0], [1, 0], [1, 1], [0, 1]], [0, 1, 0]), at: [0, -drop - 0.1, 0], yaw: 45, color: [0.03, 0.008, 0.004], emissive: [2, 0.6, 0.05], roughness: 0.9, name: 'lava_surface' },
      { prim: quad([[-0.6, 0, -0.6], [0.6, 0, -0.6], [0.6, 0, 0.6], [-0.6, 0, 0.6]], [[0, 0], [1, 0], [1, 1], [0, 1]], [0, 1, 0]), at: [0, -drop - 0.1, 0], color: [0.03, 0.008, 0.004], emissive: [2, 0.6, 0.05], roughness: 0.9, name: 'lava_surface' }]);
    for (const c of CRUCIBLES) { part('lava crucible', hung, c.pivot[0], c.pivot[1], c.pivot[2], { shadows: true, components: piece(KIND.hung, { Swing: 2.2 }) }); part('lava crucible fill', fill, c.pivot[0], c.pivot[1], c.pivot[2], { components: piece(KIND.molten, { Swing: 2.2 }) }); }

    for (const x of [-11.6, -6.75, -2.25, 2.25, 6.75, 11.6]) stood('lv_barrier', x, -HALF - 0.95, 90);
    stood('lv_beam_stack', -12.2, -16.6, 8); stood('lv_beam_stack', 12.1, -17, -12); stood('lv_beam_stack', 4.6, -19.6, 90);
    stood('lv_anvil', 2.7, -17.5, 30, { scale: 1.5 }); stood('lv_anvil', -6.4, -17.8, 200, { scale: 1.5 });
    stood('lv_skip', 6.3, -18.9, 10, { heavy: true }); stood('lv_skip', -3, -19, -6, { heavy: true }); stood('lv_pipe_large', -17.4, -15.4, 0, { heavy: true });
  }

  // ---- the side wing: the control cabin with the alarm's horn, tanks, a generator, the floodlight (its furnace, channel and hot beams are laid with the far wing's) ----
  {
    stood('lv_cabin', CABIN.x, CABIN.z, 0, { heavy: true });
    stood('lv_speaker', ALARM.at[0], ALARM.at[2], 90, { y: CABIN.top, scale: 4 }); stood('lv_sign_danger', CABIN.x + 1.56, CABIN.z - 1.6, 0, { y: 2.2, scale: 1.5 });
    stood('lv_generator', -20.2, 8.4, 90, { heavy: true }); stood('lv_fuel_tank', -20.3, 11.5, 0, { heavy: true }); stood('lv_compressor', -18.2, 7.3, 20);
    for (const [x, z] of [[-18.7, 12.3], [-18.1, 12.45], [-18.4, 11.8]]) stood('lv_propane', x, z, 0);
    stood('lv_floodlights', FLOODLIGHT.at[0], FLOODLIGHT.at[2], 0, { heavy: true });
    for (const z of [7.2, 9.6, 12]) stood('lv_pipes', BACK + 0.3, z, 0); stood('lv_pipes_valves', BACK + 0.25, -1.2, 0); stood('lv_valve_b', BACK + 0.25, 5.9, 0);
    for (const z of [-11, -6.4, 4.6, 8.2]) stood('lv_barrier', -HALF - 0.95, z, 0);
    stood('lv_sign_caution', -14.3, -2.6, 0); stood('lv_sign_2', -14.4, 2.4, 90); stood('lv_sign_1', -16.9, -13.2, 0);
  }

  // ---- the painted signs: a face on a black board, each a thing of its own ----
  for (const s of SIGNS) {
    const w = s.wide, h = s.high, face = quad([[-w / 2, 0, 0.07], [w / 2, 0, 0.07], [w / 2, h, 0.07], [-w / 2, h, 0.07]], [[0, 1], [1, 1], [1, 0], [0, 0]], [0, 0, 1]);
    const items = [{ prim: face, at: [0, 0, 0], ...painted(ART.sign(s.key), 0.5, 'lava_sign_' + s.key, 0.5) }, slab([w + 0.12, h + 0.12, 0.12], [0, h / 2, 0], BOARD), s.post ? slab([0.1, s.up, 0.1], [0, -s.up / 2, -0.02], STEEL) : null];
    const at = s.wall === 'x' ? [BACK + 0.1, s.t, 90] : s.wall === 'z' ? [s.t, BACK + 0.1, 0] : [s.at[0], s.at[1], s.yaw || 0];
    part('lava sign', mesh('lava_set_sign_' + s.key, items), at[0], s.up, at[1], { yaw: at[2], components: piece(KIND.thrown) });
  }

  // ---- the light: four spots over the floor, the furnaces' mouths, the floodlight; the lava's own glow rides its surface ----
  for (const l of LAMPS) { const lit = lamp(l.at[0], Y + l.at[1], l.at[2], l.tint, l.intensity, l.range, { shadows: !!l.shadows, radius: l.dir ? 0.3 : 0.2, ...(l.dir ? { dir: l.dir, cone: l.cone } : {}), ...(l.flicker ? { flicker: l.flicker } : {}), name: 'lava lamp',
    ...(l.follow ? { components: piece(KIND.glow, { Over: GLOW.over, Low: GLOW.least }) } : {}) }); if (l.follow) lit.components[0].Circuit = GLOW.circuit; }
}
