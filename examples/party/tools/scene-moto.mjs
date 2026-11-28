// scene-moto.mjs — storey 11, the dirt track: an indoor motocross arena seen from the side. The course is
// tools/moto-table.mjs's and nothing else: every ramp, double and row of whoops is a mesh whose top is the table's
// `rise()` across exactly its lanes, the mud, oil, coolers and boosters lie in theirs, and each is a MotoPiece that
// Code/MotoPiece.gs slides past from Moto.Scroll. The dirt itself is tiles of painted ground that come round again,
// each with its run of far fence and apron, its run of near fence and the people behind the boards; the grandstand
// on the far wing is Synty's bleachers and their crowd, block by block, sliding by slower. The scoreboard, the truss
// it hangs from and the lamps stand still. Everything that moves stands inside the building before the round and
// runs on past its open edge only while the race is on. tools/moto-layout.mjs says where everything is and why (what
// the play camera sees); the painted sheets are tools/moto-art.mjs's.
import fs from 'node:fs';
import path from 'node:path';
import { BACK, MID, WING_MID, SIDE, WING } from './scene-building.mjs';
import { mergeGlb } from './merge-glb.mjs';
import { RAMP, DOUBLE, WHOOPS, MUD, OIL, COOLER, BOOSTER } from './moto-table.mjs';
import { STOREY, PALETTE, rgb, LANES, LANE, laneAt, PIECES, rise, PARALLAX, WINDOW, EDGE, shown, TILE, FENCE, GATE, START_LAMPS, ARCH, FINISH, MARKERS, POLES, PIECE_BOXES, TONE, COOLER_GATE, PLATE, BUMP_STEPS,
  STAND, SCREEN, RIG, FLOODLIGHTS, LAMPS, OCCLUDERS, GROUND, REPEAT, BOARD, BANNER, CROWD, ART, stamp, GROUND_MATERIAL, view } from './moto-layout.mjs';

export { SCREEN, FLOODLIGHTS, START_LAMPS, PARALLAX, GATE, POLES, PIECE_BOXES, OCCLUDERS, LAMPS, GROUND_MATERIAL, shown, view };

const of = pack => name => `${pack}:SM_${name}`;
const pracer = of('pracer'), sracer = of('sracer');
const many = (key, maker, stem, list, o) => Object.fromEntries(list.map(n => [`${key}_${n}`, o ? [maker(`${stem}_${String(n).padStart(2, '0')}`), o] : maker(`${stem}_${String(n).padStart(2, '0')}`)]));
export const assets = {
  mx_hay: sracer('Prop_Hay_Bale_Square_01'), mx_stack_c_1: sracer('Prop_Barrier_Tyre_StackC_01'), mx_tyre_ring: sracer('Prop_Barrier_Tyre_Ring_01'), ...many('mx_oil', sracer, 'Prop_OilSpill', [1, 2]),
  ...many('mx_barrier_sign', sracer, 'Prop_Barrier_Sign', [1, 2, 3, 4]), ...many('mx_scone', sracer, 'Prop_Barrier_Cone', [1, 2]),
  mx_barrier_6: pracer('Prop_Barrier_06'), ...many('mx_tyres', pracer, 'Prop_Barrier_Tyres', [1, 2, 3, 5]), mx_billboard_large_3: pracer('Prop_Billboard_Large_03'), mx_camera: pracer('Prop_Camera_01'), mx_flag_box: pracer('Prop_Flag_box_01'),
  mx_gantry_2: pracer('Prop_Gantry_02'), mx_gantry_6: pracer('Prop_Gantry_06'), mx_gantry_straight_long: pracer('Prop_Gantry_Straight_01_Long'),
  mx_light_stadium_4: [pracer('Prop_Light_Stadium_04'), { glow: [1.7, 1.7, 1.7] }], mx_light_5: [pracer('Prop_Light_05'), { glow: [2.2, 2.2, 2.2] }],
  mx_tent_2: pracer('Prop_Tent_02'), mx_truck_awning: pracer('Prop_Truck_Awning_01'), mx_bleachers_1: pracer('Prop_Bleachers_01'), mx_vip_box_1: pracer('Bld_Grandstand_VIP_Box_01'), mx_dirtbike: pracer('Veh_Dirtbike_01'),
  ...many('mx_crowd_single', pracer, 'FX_Crowd_Single', [1, 2, 3, 4, 5, 6, 7, 8, 9]), ...many('mx_crowd_group', pracer, 'FX_Crowd_Group', [1, 2, 3, 4]),
  ...many('mx_flag', pracer, 'Prop_Flag', [1, 2, 3]), mx_tyre_stack_5: pracer('Prop_Tyre_Stack_05'), mx_cone: pracer('Prop_Cone_02'),
};

const fix = v => +v.toFixed(3);
const sub = (a, b) => a.map((v, i) => v - b[i]), cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], unit = v => { const l = Math.hypot(...v) || 1; return v.map(x => x / l); };
const MOUND = { uri: ART.mound, roughness: 0.92, name: 'moto_mound' }, CUT = { uri: ART.side, roughness: 0.95, name: 'moto_side' }, WET = { uri: ART.mud, roughness: 0.3, name: 'moto_mud' }, SPLASH = { color: rgb('#7a5630'), roughness: 0.75, name: 'moto_splash' };
const COOL = { uri: ART.cool, emissive: [1.3, 1.3, 1.3], emissiveUri: ART.cool, roughness: 0.4, name: 'moto_cool' }, BOOST = { uri: ART.boost, emissive: [1.4, 1.4, 1.4], emissiveUri: ART.boost, roughness: 0.4, name: 'moto_boost' };
const lit = (hex, power, name) => ({ color: rgb(hex), emissive: rgb(hex).map(v => +(v * power).toFixed(3)), roughness: 0.4, name });
const ICE = lit(PALETTE.cyan, 2.2, 'moto_ice'), VOLT = lit(PALETTE.lime, 2, 'moto_volt');
const paint = (hex, name, o = {}) => ({ color: rgb(hex), roughness: o.roughness ?? 0.6, metallic: o.metallic ?? 0, name });
const WHITE = paint(PALETTE.white, 'moto_white'), INK = paint(PALETTE.ink, 'moto_ink'), STEEL = paint(PALETTE.steel, 'moto_steel', { roughness: 0.35, metallic: 0.8 }), IRON = paint('#2a2b30', 'moto_iron', { roughness: 0.5, metallic: 0.5 });
const EARTH = paint('#4a321c', 'moto_earth', { roughness: 0.95 }), TIMBER = paint('#6b4a2a', 'moto_timber', { roughness: 0.85 });
const toneOf = kind => paint(TONE[kind], 'moto_tone_' + kind, { roughness: 0.5 });
const BOARDS = { uri: ART.boards, roughness: 0.5, emissive: [0.16, 0.16, 0.16], emissiveUri: ART.boards, name: 'moto_boards' }, BANNERS = { uri: ART.banners, roughness: 0.5, emissive: [0.22, 0.22, 0.22], emissiveUri: ART.banners, twoSided: true, name: 'moto_banners' };
const NUMBERS = { uri: ART.numbers, roughness: 0.5, emissive: [0.25, 0.25, 0.25], emissiveUri: ART.numbers, name: 'moto_numbers' }, PEOPLE = { uri: ART.crowd, roughness: 0.9, twoSided: true, name: 'cut_moto_crowd' };

/** A shape for mergeGlb's `prim`: flat faces, square beams and round bars between two points, and faces with normals of their own. */
class Solid {
  positions = []; normals = []; uvs = []; indices = [];
  face(points, toward, uv = () => [0, 0]) {
    let n = cross(sub(points[1], points[0]), sub(points[2], points[0]));
    const flip = n[0] * toward[0] + n[1] * toward[1] + n[2] * toward[2] < 0;
    n = unit(n.map(v => flip ? -v : v));
    const base = this.positions.length / 3;
    points.forEach((p, k) => { this.positions.push(...p); this.normals.push(...n); this.uvs.push(...uv(p, k)); });
    for (let k = 1; k + 1 < points.length; k++) this.indices.push(base, base + (flip ? k + 1 : k), base + (flip ? k : k + 1));
    return this;
  }
  smooth(points, normals, uvs) {
    const g = cross(sub(points[1], points[0]), sub(points[2], points[0])), flip = g[0] * normals[0][0] + g[1] * normals[0][1] + g[2] * normals[0][2] < 0, base = this.positions.length / 3;
    points.forEach((p, k) => { this.positions.push(...p); this.normals.push(...normals[k]); this.uvs.push(...uvs[k]); });
    for (let k = 1; k + 1 < points.length; k++) this.indices.push(base, base + (flip ? k + 1 : k), base + (flip ? k : k + 1));
    return this;
  }
  frame(a, b) { const d = unit(sub(b, a)); let side = [d[2], 0, -d[0]]; side = Math.hypot(...side) < 1e-5 ? [1, 0, 0] : unit(side); return { d, side, up: cross(side, d) }; }
  /** A beam from a to b, `wide` across and `high` up its section. */
  bar(a, b, wide, high = wide) {
    const { d, side, up } = this.frame(a, b), corner = (p, i, j) => p.map((v, c) => v + side[c] * i * wide / 2 + up[c] * j * high / 2);
    for (const [i, j] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const out = side.map((v, c) => v * i + up[c] * j), [p, q] = i ? [[i, -1], [i, 1]] : [[-1, j], [1, j]];
      this.face([corner(a, ...p), corner(a, ...q), corner(b, ...q), corner(b, ...p)], out);
    }
    this.face([corner(a, -1, -1), corner(a, 1, -1), corner(a, 1, 1), corner(a, -1, 1)], d.map(v => -v)); this.face([corner(b, -1, -1), corner(b, 1, -1), corner(b, 1, 1), corner(b, -1, 1)], d);
    return this;
  }
  /** A round bar from a to b. */
  tube(a, b, radius, sides = 10) {
    const { d, side, up } = this.frame(a, b), round = k => { const t = k / sides * Math.PI * 2; return side.map((v, c) => v * Math.cos(t) + up[c] * Math.sin(t)); };
    for (let k = 0; k < sides; k++) { const n0 = round(k), n1 = round(k + 1), at = (p, n) => p.map((v, c) => v + n[c] * radius); this.smooth([at(a, n0), at(b, n0), at(b, n1), at(a, n1)], [n0, n0, n1, n1], [[k / sides, 0], [k / sides, 1], [(k + 1) / sides, 1], [(k + 1) / sides, 0]]); }
    const ring = p => Array.from({ length: sides }, (_, k) => p.map((v, c) => v + round(k)[c] * radius));
    this.face(ring(a), d.map(v => -v)); this.face(ring(b), d);
    return this;
  }
}
/** The skins of a piece: a Solid a material. */
class Skins {
  all = new Map();
  of(material) { if (!this.all.has(material.name)) this.all.set(material.name, { material, solid: new Solid() }); return this.all.get(material.name).solid; }
  items(shift = [0, 0, 0]) { return [...this.all.values()].filter(k => k.solid.positions.length).map(k => ({ prim: k.solid, at: shift, ...k.material })); }
}

/** A mound's outline along the course: [metres in, height] where it bends; whoops are BUMP_STEPS straight pieces a bump. */
function profile(kind, long, high) {
  if (kind === RAMP) return [[0, 0], [long * 0.6, high], [long, 0]];
  if (kind === DOUBLE) { const half = long / 2; return [[0, 0], [half * 0.55, high], [half, 0], [half + half * 0.55, high], [long, 0]]; }
  const step = 1.75 / BUMP_STEPS, points = [];
  for (let k = 0; k * step < long - 1e-6; k++) points.push([k * step, rise(kind, k * step, long, high)]);
  points.push([long, rise(kind, long, long, high)]);
  return points;
}

/**
 * The course's shapes as meshes, in a frame of their own: metres in from the piece's start along x, the storey's z across. A shape is
 * { key, kind, long, high, z0, z1, skins, cones: [[metres in, z]], spills: [[metres in, z, long, wide]], tops: the triangles that are ridden };
 * `pieces` says which shape each piece of the table is.
 */
export function course() {
  const shapes = new Map();
  const shape = (kind, long, high, mask) => {
    const inside = [...Array(LANES).keys()].filter(l => mask >> l & 1), z0 = laneAt(inside[0]) - LANE / 2, z1 = laneAt(inside[inside.length - 1]) + LANE / 2, every = inside.length === LANES;
    const skins = new Skins(), tops = [], cones = [], spills = [];
    if (!every && kind !== COOLER && kind !== BOOSTER) for (const d of [-0.28, long + 0.28]) for (const z of [z0, z1]) cones.push([d, z]);
    if (kind === RAMP || kind === DOUBLE || kind === WHOOPS) {
      const pts = profile(kind, long, high), top = skins.of(MOUND), side = skins.of(CUT), bands = [skins.of(WHITE), skins.of(toneOf(kind))];
      const lean = d => { const slope = kind === WHOOPS ? high * Math.PI / 1.75 * Math.sin(2 * Math.PI * d / 1.75) : 0; return unit([-slope, 1, 0]); };
      const at = d => { for (let k = 0; k + 1 < pts.length; k++) if (d <= pts[k + 1][0] + 1e-9) { const [d0, h0] = pts[k], [d1, h1] = pts[k + 1]; return h0 + (h1 - h0) * (d - d0) / (d1 - d0); } return pts[pts.length - 1][1]; };
      for (let k = 0; k + 1 < pts.length; k++) {
        const [d0, h0] = pts[k], [d1, h1] = pts[k + 1], p = [[d0, h0, z0], [d1, h1, z0], [d1, h1, z1], [d0, h0, z1]], flat = unit([-(h1 - h0), d1 - d0, 0]);
        top.smooth(p, kind === WHOOPS ? [lean(d0), lean(d1), lean(d1), lean(d0)] : [flat, flat, flat, flat], p.map(q => [q[0] / REPEAT.mound, (q[2] - z0) / REPEAT.mound]));
        tops.push([p[0], p[1], p[2]], [p[0], p[2], p[3]]);
        if (Math.max(h0, h1) > 1e-5) for (const [z, toward] of [[z1, 1], [z0, -1]])
          side.face([[d0, 0, z], [d1, 0, z], ...(h1 > 1e-5 ? [[d1, h1, z]] : []), ...(h0 > 1e-5 ? [[d0, h0, z]] : [])], [0, 0, toward], q => [q[0] / REPEAT.side, -q[1] / REPEAT.side]);
      }
      const last = pts[pts.length - 1];
      if (last[1] > 1e-5) side.face([[long, 0, z0], [long, 0, z1], [long, last[1], z1], [long, last[1], z0]], [1, 0, 0], q => [q[2] / REPEAT.side, -q[1] / REPEAT.side]);
      side.face([[0, 0.003, z0], [long, 0.003, z0], [long, 0.003, z1], [0, 0.003, z1]], [0, -1, 0]);
      // a band of the kind's colour and white along both edges, a hand's width, lying on the top
      const block = 0.35, stops = [...new Set([...pts.map(q => q[0]), ...Array.from({ length: Math.ceil(long / block) }, (_, k) => k * block)].map(v => +v.toFixed(5)))].sort((a, b) => a - b);
      for (const [za, zb] of [[z0, z0 + 0.14], [z1 - 0.14, z1]]) for (let k = 0; k + 1 < stops.length; k++) {
        const a = stops[k], b = stops[k + 1];
        if (b - a < 1e-4) continue;
        bands[Math.floor((a + b) / 2 / block) % 2].face([[a, at(a) + 0.006, za], [b, at(b) + 0.006, za], [b, at(b) + 0.006, zb], [a, at(a) + 0.006, zb]], [0, 1, 0]);
      }
    } else if (kind === MUD) {
      const cx = long / 2, cz = (z0 + z1) / 2, blob = (grow, y, phase) => { const pts = []; for (let k = 0; k < 44; k++) { const t = k / 44 * Math.PI * 2, c = Math.cos(t), s = Math.sin(t), wob = 1 - grow.wobble * (0.5 + 0.5 * Math.sin(5 * t + phase) * Math.sin(3 * t + 1.3 + phase));
        pts.push([cx + (long / 2 - grow.inset) * wob * Math.sign(c) * Math.abs(c) ** 0.4, y, cz + ((z1 - z0) / 2 - grow.inset) * wob * Math.sign(s) * Math.abs(s) ** 0.4]); } return pts; };
      const fan = (into, pts, uv) => { for (let k = 0; k < pts.length; k++) into.face([[cx, pts[0][1], cz], pts[k], pts[(k + 1) % pts.length]], [0, 1, 0], uv); };
      fan(skins.of(SPLASH), blob({ inset: 0.03, wobble: 0.04 }, 0.006, long), () => [0, 0]);
      fan(skins.of(WET), blob({ inset: 0.16, wobble: 0.1 }, 0.014, long * 2), q => [q[0] / REPEAT.mud, (q[2] - z0) / REPEAT.mud]);
    } else if (kind === OIL) {
      for (const l of inside) spills.push([long / 2, laneAt(l), long - 0.3, LANE - 0.3]);
    } else {
      const cooler = kind === COOLER, plate = skins.of(cooler ? COOL : BOOST), rim = skins.of(INK), glow = skins.of(cooler ? ICE : VOLT);
      plate.face([[0, PLATE, z0], [long, PLATE, z0], [long, PLATE, z1], [0, PLATE, z1]], [0, 1, 0], q => [q[0] / REPEAT.cool, (q[2] - z0) / REPEAT.cool]);
      rim.face([[0, 0, z1], [long, 0, z1], [long, PLATE, z1], [0, PLATE, z1]], [0, 0, 1]).face([[0, 0, z0], [long, 0, z0], [long, PLATE, z0], [0, PLATE, z0]], [0, 0, -1]).face([[0, 0, z0], [0, 0, z1], [0, PLATE, z1], [0, PLATE, z0]], [-1, 0, 0]).face([[long, 0, z0], [long, 0, z1], [long, PLATE, z1], [long, PLATE, z0]], [1, 0, 0]);
      if (cooler) {
        // a gate of blue light over its lanes, nozzles along its bar
        const x = long / 2, a = z0 + 0.08, b = z1 - 0.08;
        glow.bar([x, 0, a], [x, COOLER_GATE, a], 0.12).bar([x, 0, b], [x, COOLER_GATE, b], 0.12).bar([x, COOLER_GATE - 0.06, a - 0.06], [x, COOLER_GATE - 0.06, b + 0.06], 0.14, 0.12);
        for (let z = a + 0.45; z < b - 0.2; z += 0.6) rim.bar([x, COOLER_GATE - 0.3, z], [x, COOLER_GATE - 0.12, z], 0.09);
        for (const z of [a, b]) rim.bar([x, 0.03, z], [x, 0.03, z + 0.001], 0.34, 0.06);
      } else for (const z of [z0 + 0.04, z1 - 0.04]) glow.bar([0, 0.05, z], [long, 0.05, z], 0.07, 0.07);
    }
    return { kind, long, high, z0, z1, mask, every, skins, cones, spills, tops };
  };
  const pieces = PIECES.map(([kind, at, long, high, mask], index) => {
    const key = `${PIECE_BOXES[index].name}_${Math.round(long * 10)}_${Math.round(high * 100)}_${mask}`;
    if (!shapes.has(key)) shapes.set(key, { key, ...shape(kind, long, high, mask) });
    return { index, kind, at, long, key };
  });
  return { shapes, pieces };
}

export default function ({ scene, add, place, box, sheet, lamp, material, level, catalog, quat, root, KIT }) {
  const Y = level(STOREY);
  const stamped = path.join(root, KIT, ART.stamp);
  if (!fs.existsSync(stamped)) { console.log('build: the dirt track has no art yet (node tools/moto-art.mjs), the dirt track is left out'); return; }
  if (JSON.parse(fs.readFileSync(stamped, 'utf8')).stamp !== stamp()) console.log('build: the dirt track has changed since its art was drawn: node tools/moto-art.mjs');

  const mesh = (name, items) => {
    if (scene.meshes.some(m => m.name === name)) return name;
    const file = `${KIT}/${name}.glb`;
    mergeGlb(path.join(root, file), name, items.flat(4).filter(Boolean));
    scene.meshes.push({ name, gltf: file });
    return name;
  };
  /** A custom mesh that stands still at (x, z), `y` over the floor. */
  const part = (name, meshName, x, y, z, o = {}) => add({ name, mesh: meshName, position: [fix(x), fix(Y + y), fix(z)], rotation: quat(0), scale: [1, 1, 1], castShadows: o.shadows ?? true, ...(o.material ? { material: o.material } : {}) });
  /**
   * A custom mesh the course carries: its origin `at` metres along its layer, `up` over the floor, `across` the track, reaching `from` .. `to` along the course.
   * It stands where the course has it before the start if that is inside the building, and waits shrunk under the floor if not.
   */
  const moving = (name, meshName, o) => {
    const rate = o.rate ?? 1, every = o.every ?? 0, around = o.around ?? 0, low = o.low ?? WINDOW.low, high = o.high ?? WINDOW.high, up = o.up ?? 0, across = o.across ?? 0, x = shown(o.at, 0, rate, every, around);
    const rests = x + o.to > low && x + o.from < high && x + o.to <= EDGE + 0.05;
    return add({ name, mesh: meshName, position: rests ? [fix(x), fix(Y + up), fix(across)] : [fix(x), fix(Y + up - 80), fix(across)], rotation: quat(0), scale: rests ? [1, 1, 1] : [0.004, 0.004, 0.004], castShadows: o.shadows ?? true,
      ...(o.material ? { material: o.material } : {}), components: [{ type: 'MotoPiece', Kind: o.kind ?? 1, At: fix(o.at), Up: fix(up), Across: fix(across), From: fix(o.from), To: fix(o.to), Every: every, Around: around, Rate: rate, Low: low, High: high }] });
  };
  const GROUND_KIND = 0, THROWN = 1, HEAVY = 2;
  const solid = key => (catalog[key]?.parts || []).filter(p => !p.cut).map(p => path.join(root, p.glb));
  const missing = key => { if (!catalog[key]) place(key, 0, 0); return !catalog[key]; };
  const scaleOf = o => Array.isArray(o.scale) ? o.scale : [o.scale ?? 1, o.scale ?? 1, o.scale ?? 1];
  /** A model as items of a baked mesh, by its bounds: (cx, cz) the middle of its footprint (o.back: of its back face), o.up its foot over the floor, o.scale. */
  const item = (key, cx, cz, yaw = 0, o = {}) => {
    if (missing(key)) return [];
    const a = catalog[key], s = scaleOf(o), turn = yaw * Math.PI / 180, mx = (a.min[0] + a.max[0]) / 2 * s[0], mz = (o.back ? a.min[2] : (a.min[2] + a.max[2]) / 2) * s[2];
    return solid(key).map(glb => ({ glb, at: [cx - (mx * Math.cos(turn) + mz * Math.sin(turn)), (o.up ?? 0) - a.min[1] * s[1], cz - (-mx * Math.sin(turn) + mz * Math.cos(turn))], yaw, scale: s, ...(o.tint ? { tint: o.tint } : {}) }));
  };
  /** A model as items at its own origin, turned any way. */
  const raw = (key, x, y, z, o = {}) => missing(key) ? [] : solid(key).map(glb => ({ glb, at: [x, y, z], yaw: o.yaw || 0, pitch: o.pitch || 0, roll: o.roll || 0, scale: scaleOf(o), ...(o.tint ? { tint: o.tint } : {}) }));
  /** A model stretched to a box: `size` metres along its own x, y, z (0: as it is), its middle at (cx, cz), its foot at y0, turned by yaw. */
  const fitted = (key, cx, cz, yaw, size, y0 = 0) => {
    if (missing(key)) return [];
    const a = catalog[key], turn = yaw * Math.PI / 180, s = [0, 1, 2].map(c => size[c] ? size[c] / (a.max[c] - a.min[c]) : 1), mx = (a.min[0] + a.max[0]) / 2 * s[0], mz = (a.min[2] + a.max[2]) / 2 * s[2];
    return solid(key).map(glb => ({ glb, at: [cx - (mx * Math.cos(turn) + mz * Math.sin(turn)), y0 - a.min[1] * s[1], cz - (-mx * Math.sin(turn) + mz * Math.cos(turn))], yaw, scale: s }));
  };
  const span = (key, c) => catalog[key] ? catalog[key].max[c] - catalog[key].min[c] : 1;
  /** Items about an origin: what a moving piece's mesh is baked from. */
  const about = (ox, oy, oz, items) => items.flat(4).filter(Boolean).map(it => ({ ...it, at: [it.at[0] - ox, it.at[1] - oy, it.at[2] - oz] }));
  const prim = (s, m) => s.positions.length ? { prim: s, at: [0, 0, 0], ...m } : null;
  /** A flat painted sheet through four corners (bottom left, bottom right, top right, top left as it is read); `rect` is the piece of its sheet the picture fills: [left, top, right, bottom]. */
  const print = (corners, toward, rect) => new Solid().face(corners, toward, (p, k) => [[rect[0], rect[3]], [rect[2], rect[3]], [rect[2], rect[1]], [rect[0], rect[1]]][k]);
  /** A sponsor's board facing the camera: its left end at x, its foot at y, `long` by `high` metres; `row` picks the sponsor, `low` the near fence's banner (two a row). */
  const boardRect = (row, low) => low === undefined ? [0, row / BOARD.rows, 1 / BOARD.cols, (row + 1) / BOARD.rows] : [1 / BOARD.cols, (row + low / 2) / BOARD.rows, 1, (row + (low + 1) / 2) / BOARD.rows];
  const board = (x, y, z, long, high, row, low) => [{ prim: print([[x, y, z], [x + long, y, z], [x + long, y + high, z], [x, y + high, z]], [0, 0, 1], boardRect(row % BOARD.rows, low)), at: [0, 0, 0], ...BOARDS },
    { box: [long + 0.06, high + 0.06, 0.05], at: [x + long / 2, y + high / 2, z - 0.035], ...INK }];
  const banner = (corners, toward, row) => ({ prim: print(corners, toward, [0, row / BANNER.rows, 1, (row + 1) / BANNER.rows]), at: [0, 0, 0], ...BANNERS });
  const post = (x, z, high, wide = 0.07, m = IRON) => ({ box: [wide, high, wide], at: [x, high / 2, z], ...m });
  /** A figure of the crowd cut out alone (the sheet's third strip), its feet at (x, y, z), `scale` times its size on the sheet. */
  const strip = Math.floor(CROWD.sheet / CROWD.strips.length) / CROWD.sheet, per = CROWD.sheet / CROWD.wide;
  const figure = (n, x, y, z, scale = 1.25) => { const f = CROWD.strips[2][n % CROWD.strips[2].length], w = f.wide * scale, h = f.high * scale;
    return { prim: print([[x - w / 2, y, z], [x + w / 2, y, z], [x + w / 2, y + h, z], [x - w / 2, y + h, z]], [0, 0, 1], [f.x / CROWD.wide, 3 * strip - (f.high * per + 2) / CROWD.sheet, (f.x + f.wide) / CROWD.wide, 3 * strip - 2 / CROWD.sheet]), at: [0, 0, 0], ...PEOPLE }; };
  const crowdMaterial = () => material('moto_crowd', { texture: `${KIT}/${ART.crowd}`, color: [1, 1, 1, 1], roughness: 0.9, alphaTest: true, twoSided: true });

  // ---- the dirt: tiles that come round again, each cut in plates across; the first two of every four wear the first sheet ----
  const W = TILE.wide, period = TILE.slots * W, depth = (TILE.z1 - TILE.z0) / TILE.cuts;
  for (let q = 0; q < TILE.slots; q++) for (let cut = 0; cut < TILE.cuts; cut++) {
    const variant = q % TILE.variants, n = variant >> 1, half = variant % 2, z0 = TILE.z0 + cut * depth, zm = z0 + depth / 2;
    const top = new Solid().face([[-W / 2, 0, -depth / 2], [W / 2, 0, -depth / 2], [W / 2, 0, depth / 2], [-W / 2, 0, depth / 2]], [0, 1, 0], p => [(half * W + p[0] + W / 2) / GROUND.side, (p[2] + zm - TILE.z0) / GROUND.side]);
    moving('moto dirt', mesh(`moto_set_dirt_${variant}_${cut}`, [{ box: [W, 0.3, depth], at: [0, -0.155, 0], ...EARTH }, { prim: top, at: [0, 0, 0], uri: ART.ground(n), roughness: 0.9, name: GROUND_MATERIAL(n) }]),
      { at: q * W + W / 2, across: zm, from: -W / 2, to: W / 2, every: period, around: 0.25, kind: GROUND_KIND, shadows: false });
  }

  // ---- the far side of every tile: its run of fence, the boards behind it, a floodlight pole, what stands on the apron; and the people behind the fence ----
  const FAR = -FENCE.z, far = [], folk = [];
  const water = a => fitted('mx_barrier_6', a + W / 2, FAR - span('mx_barrier_6', 2) / 2, 0, [W, 0, 0]);
  const tyres = (a, count) => Array.from({ length: count }, (_, k) => { const key = `mx_tyres_${[1, 2, 3, 5][k % 4]}`, each = 2.15; return item(key, a + each * (k + 0.5), FAR - 0.42, 0, { scale: 0.6 }); });
  const bales = (a, count, stacked = []) => Array.from({ length: count }, (_, k) => [item('mx_hay', a + 2.6 * (k + 0.5), FAR - 0.72, k % 2 ? 2 : -3), stacked.includes(k) ? item('mx_hay', a + 2.6 * (k + 0.5) + 0.3, FAR - 0.78, 8, { up: span('mx_hay', 1) }) : []]);
  const hoarding = (a, rows, z = FAR - 1.55, up = 1.2) => rows.map((row, k) => [board(a + k * (FENCE.board + 0.15), up, z, FENCE.board, 1, row), post(a + k * (FENCE.board + 0.15) + 0.3, z - 0.08, up + 0.5), post(a + k * (FENCE.board + 0.15) + FENCE.board - 0.3, z - 0.08, up + 0.5)]);
  const synty = (a, n, z = FAR - 1.55, up = 1.2) => [item(`mx_barrier_sign_${n}`, a + 1.62, z, 0, { up, scale: [1, 1.05, 1] }), post(a + 0.3, z - 0.08, up + 0.5), post(a + 2.94, z - 0.08, up + 0.5)];
  const people = (list, a, z = FAR - 1.25) => list.map(([n, dx, scale]) => figure(n, a + dx, 0, z - 0.02 * (n % 3), scale));
  const flags = (a, z, n, hex) => raw(`mx_flag_${n}`, a, 0.19, z, { yaw: 90, tint: rgb(hex) }), wave = (a, lean = 20) => raw('mx_flag_1', a, 1.35, FAR - 1.2, { roll: lean });
  const pole = () => item('mx_light_stadium_4', POLES.first, POLES.z, 0);
  far[0] = [water(0), hoarding(0.3, [0, 3]), pole(), item('mx_tent_2', 3.2, -9.6, 0), raw('mx_dirtbike', 6.6, 0, -8.3, { yaw: 65, roll: -14 }), item('mx_tyre_stack_5', 8.2, -9.4, 30), flags(10.9, -6.9, 2, PALETTE.orange), flags(12.2, -7.1, 3, PALETTE.cyan), wave(9.75)];
  folk[0] = people([[0, 9.3], [3, 10.4], [5, 11.5, 1.2], [1, 12.4]], 0);
  far[1] = [tyres(0, 6), synty(0.4, 1), synty(4.2, 3), pole(), item('mx_flag_box', 9.9, -8.8, 180), item('mx_cone', 7.2, -6.6), item('mx_cone', 7.9, -7.3)];
  folk[1] = people([[2, 8.2], [4, 9.1, 1.2], [6, 11.6], [0, 12.5]], 0);
  far[2] = [water(0), hoarding(4.6, [5, 6]), pole(), item('mx_billboard_large_3', 6.4, -11.2, 0, { up: 0.9, scale: 0.8 }), post(3.2, -11.3, 0.95, 0.16), post(9.6, -11.3, 0.95, 0.16), item('mx_tyre_ring', 10.6, -8.2), flags(0.9, -7, 3, PALETTE.yellow), flags(2.3, -6.8, 2, PALETTE.pink), wave(1.05, -15)];
  folk[2] = people([[1, 0.6], [5, 1.7, 1.2], [3, 2.8], [6, 3.7]], 0);
  far[3] = [bales(0, 5, [1, 3]), synty(0.5, 2), synty(8.9, 4), pole(), fitted('mx_truck_awning', 5.6, -9.3, 90, [0, 0, 0]), item('mx_stack_c_1', 10.4, -8.6, 70), item('mx_cone', 1.2, -7), raw('mx_dirtbike', 4.2, 0, -8.9, { yaw: 100, roll: -14 })];
  folk[3] = people([[4, 4.6], [2, 5.6], [0, 6.7, 1.2], [5, 7.7]], 0);
  // ---- the near side: a low run of banners (nothing here may hide the riders of the near lane), a camera, cones, a bale ----
  const NEAR = FENCE.z, near = [];
  const banners = rows => rows.map((row, k) => { const a = 0.3 + k * (FENCE.board + 0.2); return [{ prim: print([[a, 0, NEAR], [a + FENCE.board, 0, NEAR], [a + FENCE.board, FENCE.near, NEAR], [a, FENCE.near, NEAR]], [0, 0, 1], boardRect(row >> 1, row % 2)), at: [0, 0, 0], ...BOARDS },
    { box: [FENCE.board, FENCE.near, 0.04], at: [a + FENCE.board / 2, FENCE.near / 2, NEAR - 0.03], ...INK }, post(a - 0.05, NEAR - 0.03, FENCE.near + 0.1, 0.06, TIMBER), post(a + FENCE.board + 0.05, NEAR - 0.03, FENCE.near + 0.1, 0.06, TIMBER)]; });
  near[0] = [banners([0, 5, 2]), item('mx_camera', 9.6, 6.5, 180), item('mx_cone', 3.1, 5.9)];
  near[1] = [banners([7, 4, 9]), item('mx_tyre_stack_5', 4.4, 6.6, 20), item('mx_cone', 10.2, 6.1), item('mx_cone', 10.9, 6.6)];
  near[2] = [banners([6, 11, 8]), item('mx_hay', 6.2, 6.4, 6, { scale: 0.6 }), item('mx_hay', 8, 6.6, -4, { scale: 0.6 }), item('mx_cone', 1.6, 6.2)];
  near[3] = [banners([13, 10, 15]), item('mx_camera', 3.4, 6.6, 180), item('mx_tyre_stack_5', 11, 6.5, 200)];
  const FAR_MID = -8.7, NEAR_MID = 5.8;
  for (let q = 0; q < TILE.slots; q++) {
    const v = q % TILE.variants, o = { at: q * W + W / 2, from: -W / 2, to: W / 2, every: period, around: 0.25 };
    moving('moto far side', mesh(`moto_set_far_${v}`, about(W / 2, 0, FAR_MID, far[v])), { ...o, across: FAR_MID, kind: HEAVY });
    moving('moto far folk', mesh(`moto_set_folk_${v}`, about(W / 2, 0, FAR_MID, folk[v])), { ...o, across: FAR_MID, shadows: false, material: crowdMaterial() });
    moving('moto near side', mesh(`moto_set_near_${v}`, about(W / 2, 0, NEAR_MID, near[v])), { ...o, across: NEAR_MID });
  }

  // ---- the course: every piece of the table ----
  const { shapes, pieces } = course();
  const cone = (x, z, n) => item(`mx_scone_${1 + n % 2}`, x, z, 0, { scale: 0.7 });
  for (const p of pieces) {
    const s = shapes.get(p.key), mid = (s.z0 + s.z1) / 2;
    const items = [s.skins.items(), s.cones.map(([d, z], n) => cone(d, z, n)), s.spills.map(([d, z, long, wide], n) => fitted(`mx_oil_${1 + (n + p.index) % 2}`, d, z, n % 2 ? 180 : 0, [long, 0, wide], 0.012))];
    moving(`moto ${PIECE_BOXES[p.index].name}`, mesh(`moto_set_${p.key}`, about(s.long / 2, 0, mid, items)), { at: p.at + s.long / 2, across: mid, from: -s.long / 2 - 0.4, to: s.long / 2 + 0.4, kind: s.high > 0 ? HEAVY : THROWN, shadows: s.high > 0 || s.kind === COOLER });
  }

  // ---- the start: a gantry over the track, the chequered line under it, the hoarding and the lamps' housing on the far side ----
  {
    const line = [new Solid(), new Solid()], cell = 0.3, track = LANES * LANE / 2, rows = 2, house = new Solid(), lens = new Solid(), H = GATE.hoarding, hz = FAR - 1.55;
    for (let r = 0; r < rows; r++) for (let k = 0; k * cell < track * 2 - 1e-6; k++) line[(r + k) % 2].face([[r * cell, 0.008, -track + k * cell], [(r + 1) * cell, 0.008, -track + k * cell], [(r + 1) * cell, 0.008, -track + (k + 1) * cell], [r * cell, 0.008, -track + (k + 1) * cell]], [0, 1, 0]);
    const lamps = START_LAMPS.map(l => [l[0] - GATE.s, l[1], l[2]]), lx = lamps[1][0];
    house.bar([lx - 1.35, lamps[1][1], lamps[1][2] - 0.16], [lx + 1.35, lamps[1][1], lamps[1][2] - 0.16], 0.24, 0.78).bar([lx, 0, lamps[1][2] - 0.22], [lx, lamps[1][1], lamps[1][2] - 0.22], 0.14);
    for (const l of lamps) lens.tube([l[0], l[1], l[2] - 0.05], [l[0], l[1], l[2]], 0.27, 20);
    const gantry = fitted('mx_gantry_6', 0.9, 0, 90, [0, GATE.high, 0]);
    moving('moto start gate', mesh('moto_set_gate', about(0, 0, 0, [gantry, prim(line[0], WHITE), prim(line[1], INK),
      banner([[-0.5, H.up, hz], [-0.5 + H.wide, H.up, hz], [-0.5 + H.wide, H.up + H.high, hz], [-0.5, H.up + H.high, hz]], [0, 0, 1], 0), { box: [H.wide + 0.1, H.high + 0.1, 0.06], at: [-0.5 + H.wide / 2, H.up + H.high / 2, hz - 0.04], ...INK },
      [0, 2.6, 5.2, 7.2].map(d => post(-0.3 + d, hz - 0.1, H.up + 0.5, 0.1)), prim(house, IRON), prim(lens, { color: [0.1, 0.02, 0.02], roughness: 0.25, name: 'moto_start_lens' })])), { at: GATE.s, from: -1.2, to: H.wide, kind: HEAVY });
  }
  // ---- the arches: Synty's lightest gantry slantwise over the track, a sponsor's banner along it; the last is the finish ----
  {
    const model = catalog.mx_gantry_2, scale = ARCH.high / (model?.max[1] || 6.99), yaw = ARCH.slant - 90, turn = yaw * Math.PI / 180, along = [Math.cos(turn), -Math.sin(turn)], out = [Math.sin(turn), Math.cos(turn)];
    const half = 6.2 * scale, low = 4.58 * scale + (2.41 * scale - half / 4) / 2, proud = (model?.max[2] || 0.17) * scale + 0.04, reach = Math.abs(along[0]) * half + 1;
    const arch = (name, row, o) => {
      const on = (t, y, off) => [along[0] * t + out[0] * off, y, along[1] * t + out[1] * off];
      moving(name, mesh(`moto_set_arch_${row}`, [raw('mx_gantry_2', 0, 0, 0, { yaw, scale }), banner([on(-half, low, proud), on(half, low, proud), on(half, low + half / 4, proud), on(-half, low + half / 4, proud)], [out[0], 0, out[1]], row)]), { from: -reach, to: reach, kind: HEAVY, ...o });
    };
    arch('moto arch', 2, { at: ARCH.first, every: ARCH.every * 3, around: 0 }); arch('moto arch', 4, { at: ARCH.first + ARCH.every, every: ARCH.every * 3, around: 0 }); arch('moto arch', 6, { at: ARCH.first + ARCH.every * 2, every: ARCH.every * 3, around: 0 });
    arch('moto finish', 1, { at: FINISH.s });
  }
  // ---- the distance boards on the far side ----
  for (let n = 0; n < MARKERS.count; n++) {
    const cell = 1 / MARKERS.grid, u = (n % MARKERS.grid) * cell, v = Math.floor(n / MARKERS.grid) * cell, w = MARKERS.wide, h = MARKERS.high, y = MARKERS.up;
    moving('moto distance board', mesh(`moto_set_marker_${n}`, [{ prim: print([[-w / 2, y, 0], [w / 2, y, 0], [w / 2, y + h, 0], [-w / 2, y + h, 0]], [0, 0, 1], [u, v, u + cell, v + cell * h / w]), at: [0, 0, 0], ...NUMBERS },
      { box: [w + 0.08, h + 0.08, 0.06], at: [0, y + h / 2, -0.04], ...INK }, post(0, -0.1, y + 0.3, 0.12)]), { at: (n + 1) * MARKERS.every, across: MARKERS.z, from: -w / 2, to: w / 2 });
  }

  // ---- the grandstand: Synty's bleachers, half as big again, that slide by slower than the course; boards along their feet, the crowd on every row; now and then the commentators' box ----
  {
    const B = STAND.block, S = STAND.scale, model = catalog.mx_bleachers_1, originZ = STAND.foot - (model ? model.max[2] : 0.37) * S, wrap = STAND.slots * B, mid = (STAND.foot + STAND.back) / 2;
    const vStrip = s => [s * strip + 2 / CROWD.sheet, (s + 1) * strip - 2 / CROWD.sheet], rowHigh = (strip * CROWD.sheet - 4) / per * STAND.figure, reach = CROWD.wide * STAND.figure;
    const fascia = (k, names) => names.map((row, n) => board(0.08 + n * (B / names.length), 0.06, STAND.foot + 0.03, B / names.length - 0.16, 1, row));
    for (let k = 0; k < STAND.slots; k++) {
      const booth = k === STAND.booth, o = { at: 5.5 + (k - STAND.slots + 1) * B, across: mid, from: 0, to: B, every: wrap, around: (STAND.window.low - B + STAND.window.high) / 2, rate: PARALLAX.far, low: STAND.window.low, high: STAND.window.high };
      const fans = booth ? [] : STAND.rows.map(([up, deep], r) => { const s = (r + k) % 4 === 3 ? 2 : (r + k) % 2, u = ((r * 1.37 + k * 0.61) % reach) / reach, long = B - 0.24, [v0, v1] = vStrip(s), z = STAND.foot - deep;
        return { prim: new Solid().face([[0.12, up, z], [0.12 + long, up, z], [0.12 + long, up + rowHigh, z], [0.12, up + rowHigh, z]], [0, 0, 1], (p, n) => [[u, v1], [u + long / reach, v1], [u + long / reach, v0], [u, v0]][n]), at: [0, 0, 0], ...PEOPLE }; });
      const block = booth ? [fitted('mx_vip_box_1', B / 2, STAND.foot - 2.5, 0, [B, 5.2, 4.9]), fascia(k, [1])] : [raw('mx_bleachers_1', 0, 0, originZ, { scale: S }), fascia(k, [(k * 2) % 8, (k * 2 + 5) % 8])];
      moving(booth ? 'moto commentators' : 'moto grandstand', mesh(`moto_set_stand_${k}`, about(0, 0, mid, block)), { ...o, kind: HEAVY });
      if (fans.length) moving('moto crowd', mesh(`moto_set_fans_${k}`, about(0, 0, mid, fans)), { ...o, shadows: false, material: crowdMaterial() });
    }
  }

  // ---- what stands still: the scoreboard on its truss under the far beam, the floodlight banks beside it ----
  {
    const [w, h] = SCREEN.size, [cx, , cz] = SCREEN.centre, cy = SCREEN.centre[1] - Y, n = SCREEN.normal, up = SCREEN.up;
    const on = (a, b, out = 0) => [cx + a, cy + up[1] * b + n[1] * out, cz + up[2] * b + n[2] * out];
    const face = (wide, high, out) => new Solid().face([on(-wide / 2, -high / 2, out), on(wide / 2, -high / 2, out), on(wide / 2, high / 2, out), on(-wide / 2, high / 2, out)], n);
    const casing = face(w + 0.4, h + 0.4, -0.03), hang = new Solid();
    for (const [a, b, toward] of [[0, -(h + 0.4) / 2, up.map(v => -v)], [0, (h + 0.4) / 2, up], [-(w + 0.4) / 2, 0, [-1, 0, 0]], [(w + 0.4) / 2, 0, [1, 0, 0]]]) {
      const along = a ? [0, (h + 0.4) / 2] : [(w + 0.4) / 2, 0], ends = [-1, 1].map(s => [a + along[0] * s, b + along[1] * s]);
      casing.face([on(...ends[0], -0.03), on(...ends[1], -0.03), on(...ends[1], -0.3), on(...ends[0], -0.3)], toward);
    }
    for (const x of [-11.6, -4.2, 4.2, 11.6]) hang.bar([x, RIG.high, RIG.z], [x, 12.62, RIG.z], 0.1);
    for (const side of [-1, 1]) hang.bar(on(side * w * 0.36, h / 2 + 0.2, -0.2), [cx + side * w * 0.36, RIG.high, RIG.z], 0.09);
    const truss = [RIG.x0, RIG.x0 + 12.6].map(x => fitted('mx_gantry_straight_long', x + 6.3, RIG.z, 0, [12.6, 0, 0], RIG.high - 0.5));
    part('moto rig', mesh('moto_set_rig', [truss, prim(casing, INK), prim(hang, IRON), FLOODLIGHTS.map(([x, y, z]) => item('mx_light_5', x, z - 0.5, 0, { up: y - 0.34, back: true }))]), 0, 0, 0);
    part(SCREEN.entity, mesh('moto_set_screen', [prim(face(w, h, 0), { color: [0.014, 0.014, 0.02], emissive: [0.02, 0.022, 0.03], roughness: 0.35, name: SCREEN.material })]), 0, 0, 0, { shadows: false });
  }

  // ---- the hall: the far wing's slab under the stands, the walls behind them ----
  material('moto_wall', { color: [0.07, 0.085, 0.16, 1], roughness: 0.85 }); material('moto_wall_band', { color: rgb(PALETTE.orange).concat(1), roughness: 0.6 }); material('moto_wing', { color: [0.17, 0.15, 0.14, 1], roughness: 0.9 });
  sheet('moto floor', 'up', [MID, Y, WING_MID], [SIDE, WING], 'moto_wing', 4);
  sheet('moto wall', '+x', [BACK + 0.02, Y + 3, MID], [SIDE, 6], 'moto_wall', 6); sheet('moto wall', '+z', [MID, Y + 3, BACK + 0.02], [SIDE, 6], 'moto_wall', 6);
  box('moto band', [BACK + 0.05, Y + 5.6, MID], [0.05, 0.5, SIDE], 'moto_wall_band', { shadows: false }); box('moto band', [MID, Y + 5.6, BACK + 0.05], [SIDE, 0.5, 0.05], 'moto_wall_band', { shadows: false });

  // ---- the light ----
  for (const l of LAMPS) lamp(l.at[0], Y + l.at[1], l.at[2], l.tint, l.intensity, l.range, { shadows: !!l.shadows, radius: l.radius ?? 0.16, ...(l.dir ? { dir: l.dir, cone: l.cone } : {}), name: 'moto lamp' });
}
