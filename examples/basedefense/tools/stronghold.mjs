// stronghold.mjs — the stronghold's pieces. It is built by the player on a grid of 5 m cells, three by three and four
// storeys high, its front to the east; the middle cell on the ground is there from the start. Every piece any cell
// could ever show is in the scene (StrongholdPiece: its cell, the kinds of cell that show it, a rule), and Stronghold
// decides what stands. The gun's parts follow the cell it is mounted on (StrongholdMount).
export const GRID = { nx: 3, nz: 3, levels: 4, span: 5, storey: 3.2, west: -7.5, north: -7.5 };
const SCAFFOLD = 1, LAB = 2, WORKSHOP = 3, BARRACKS = 4, COMMAND = 5, BIOPLANT = 6;
const bit = (...kinds) => kinds.reduce((m, k) => m | 1 << k, 0);
const ALL = bit(SCAFFOLD, LAB, WORKSHOP, BARRACKS, COMMAND, BIOPLANT), ROOMS = bit(LAB, WORKSHOP, BARRACKS, COMMAND, BIOPLANT);
const OPEN_TOP = 1, RAIL = 2, POST = 3, LADDER = 4;

export function layStronghold({ place, add, glow }) {
  const { nx, nz, levels, span, storey, west, north } = GRID;
  for (let l = 0; l < levels; l++) for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) {
    const cell = (l * nz + k) * nx + i, x0 = west + i * span, z0 = north + k * span, y0 = l * storey, floor = l ? y0 + 0.05 : 0, top = y0 + storey + 0.05;
    let n = 0;
    const piece = (show, more = {}) => ({ type: 'StrongholdPiece', Cell: cell, Show: show, Delay: +Math.min(1, n++ * 0.03).toFixed(3), ...more });
    const put = (key, u, y, v, yaw, show, more = {}, scale = 1) => place(key, x0 + u, z0 + v, yaw, { y: -90, scale, components: [piece(show, { ...more, Size: scale, Home: [+(x0 + u).toFixed(3), +y.toFixed(3), +(z0 + v).toFixed(3)] })] });
    const lamp = (u, y, v, tint, intensity, range, show) => add({ name: 'lamp', position: [x0 + u, -90, z0 + v], components: [{ type: 'SyntyLamp', Tint: [...tint, 1], Intensity: intensity, Range: range, Shadows: true }, piece(show, { Home: [x0 + u, y, z0 + v] })] });

    // the frame: four posts, a deck, a ladder up the front, rails where nothing adjoins
    for (const u of [0, span]) for (const v of [0, span]) put('post_1', u, y0 + storey + 0.3 - 0.31, v, 0, ALL);
    put('deck_2x2', 0, y0 + storey, span, 0, ALL, { Lift: true });
    put('ladder_2', span + 0.2, floor + 0.3, 1.1, 90, ALL, { Rule: LADDER, Side: 0, Lift: true });
    put('rail_3', 0, top, span, 0, ALL, { Rule: RAIL, Side: 1, Lift: true });
    put('rail_3', span, top, 0, 90, ALL, { Rule: RAIL, Side: 3, Lift: true });
    put('rail_3', span, top, span, 90, ALL, { Rule: RAIL, Side: 2, Lift: true });

    // a room's walls, set in from the cell's edges so that two rooms side by side each keep their own
    const inset = 0.14;
    put('wall_tin_2', inset, floor, span, 0, ROOMS);
    put('wall_tin_2', span, floor, inset, 90, ROOMS);
    put('wall_tin_2', span, floor, span - inset, 90, ROOMS, { Lift: true });
    put('wall_tin_door', span - inset, floor, 2.5, 0, ROOMS, { Lift: true }); put('wall_tin', span - inset, floor, span, 0, ROOMS, { Lift: true });
    put('cage_light', 2.5, y0 + storey - 0.25, 2.5, 0, ROOMS);
    lamp(2.5, floor + 2.2, 2.5, [1, 0.76, 0.46], 1.4, 6.5, bit(WORKSHOP, BARRACKS, COMMAND));
    lamp(2.5, floor + 2.2, 2.5, [0.62, 0.86, 1], 1.7, 6.5, bit(LAB));
    lamp(2.5, floor + 2.2, 2.5, [0.55, 1, 0.5], 1.6, 6.5, bit(BIOPLANT));

    // what each kind of room has in it
    put('lab_desk', 1.0, floor, 2.5, 90, bit(LAB)); put('computer_1', 0.8, floor + 0.8, 1.9, 0, bit(LAB)); put('computer_2', 0.8, floor + 0.8, 3.1, 0, bit(LAB));
    put('chemical_1', 1.3, floor + 0.8, 2.6, 30, bit(LAB)); put('study_chair', 2.0, floor, 2.5, 90, bit(LAB)); put('med_shelf', 2.6, floor, 0.6, 90, bit(LAB)); put('screen', 4.0, floor, 4.2, 220, bit(LAB));
    put('workbench', 0.75, floor, 2.5, 0, bit(WORKSHOP)); put('work_shelf', 2.6, floor, 0.55, 90, bit(WORKSHOP)); put('battery_table', 3.9, floor, 4.1, 0, bit(WORKSHOP));
    put('toolbox', 2.2, floor, 3.4, 30, bit(WORKSHOP)); put('generator', 4.0, floor, 1.0, 0, bit(WORKSHOP)); put('barrel_b', 1.0, floor, 4.4, 0, bit(WORKSHOP));
    put('bunk', 0.85, floor, 1.35, 0, bit(BARRACKS)); put('bunk', 0.85, floor, 3.7, 0, bit(BARRACKS)); put('lockers', 3.0, floor, 0.55, 0, bit(BARRACKS));
    put('cot', 3.4, floor, 4.2, 90, bit(BARRACKS)); put('ammo_crate', 4.1, floor, 1.7, 20, bit(BARRACKS));
    put('table', 1.1, floor, 2.5, 0, bit(COMMAND)); put('radio', 1.1, floor + 0.73, 2.5, 0, bit(COMMAND)); put('metal_chair', 2.0, floor, 2.6, 90, bit(COMMAND));
    put('crate_b', 3.6, floor, 0.9, 80, bit(COMMAND)); put('bedroll', 3.4, floor, 4.2, 95, bit(COMMAND));

    put('water_tank', 1.2, floor, 1.3, 0, bit(BIOPLANT), {}, 0.55); put('barrels', 1.0, floor, 3.9, 20, bit(BIOPLANT)); put('chemical_2', 3.9, floor, 4.2, 0, bit(BIOPLANT));
    put('iv_stand', 2.4, floor, 3.2, 0, bit(BIOPLANT)); put('barrel_a', 3.9, floor, 0.9, 0, bit(BIOPLANT)); put('med_shelf', 2.8, floor, 0.6, 90, bit(BIOPLANT));

    // a guard post on the deck
    put('sandbags_a', span - 0.5, top, 2.5, 0, ALL, { Rule: POST, Lift: true }); put('ammo_crate', 3.4, top, 4.0, 15, ALL, { Rule: POST, Lift: true });
  }

  // the gun and its nest, wherever it is mounted
  const mounted = (key, offset, yaw, scale = 1, more = {}) => place(key, 0, 0, yaw, { y: -40, scale, components: [{ type: 'StrongholdMount', Offset: offset, ...more }] });
  mounted('sandbags_b', [4.5, 0, 2.5], 0); mounted('sandbags_b', [2.5, 0, 0.5], 90); mounted('sandbags_b', [2.5, 0, 4.5], 90);
  mounted('crate_a', [2.5, 0, 2.5], 0, 1.4); mounted('gun', [2.5, 1.15, 2.5], 0, 2, { Aims: true });

  // the camp about it: the fire, and the sandbags the first night was held from
  place('firepit', 3, 11.5, 0); place('camp_chair', 1.7, 12.1, 60); place('camp_chair', 4.2, 12.4, -50); place('camp_chair', 3.3, 10.1, 180);
  add({ name: 'fire', position: [3, 0.8, 11.5], components: [{ type: 'SyntyLamp', Tint: [1, 0.5, 0.18, 1], Intensity: 2.4, Range: 13, Shadows: true, Flicker: 0.55, SourceRadius: 0.3 }] });
  glow(3, 0.3, 11.5, 0.45, 'ember');
  place('crate_stack', 7.4, 10.8, 15); place('crate_a', 8.7, 10.1, 40); place('barrel_a', 8.9, 11.4, 0); place('tent_dome', -1.5, 12, 30);
  // the barricade rings the tech tree puts up: sixteen stretches a ring, two pieces a stretch
  const rings = [['barricade_wired', 3.1], ['junk_wall_3', 2.8], ['barricade_concrete', 2.0]];
  for (let ring = 0; ring < 3; ring++) for (let n = 0; n < 16; n++) {
    const bearing = (n + 0.5) / 16 * Math.PI * 2, r = 14 + 3.2 * ring, half = r * Math.PI / 16, [key, long] = rings[ring];
    for (const side of [-0.5, 0.5]) {
      const scale = +Math.min(1.6, half / long * 1.04).toFixed(3), x = Math.cos(bearing) * r - Math.sin(bearing) * half * side, z = Math.sin(bearing) * r + Math.cos(bearing) * half * side;
      place(key, x, z, -bearing * 180 / Math.PI + (side > 0 ? 4 : -3), { y: -40, scale, components: [{ type: 'StrongholdBarrier', Index: ring * 16 + n, Size: scale }] });
    }
  }

  add({ name: 'stronghold', position: [0, 0, 0], components: [{ type: 'Stronghold' }] });
}
