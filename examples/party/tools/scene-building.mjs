// scene-building.mjs — the skyscraper's core and the city round it. The building is cut open on the camera's two
// sides (+x and +z): a storey is its play square and an L of terrace behind it (the wings), with the back walls beyond.
// The street lies a storey below eight ball (scene-street.mjs builds it, and the wings' feet): two roads pass the
// building's open sides, ROAD.near to ROAD.far from its axis. The far towers keep the skyline they had over a deeper city.
export const HALF = 13, BACK = -22, STOREY = 14, SLAB = 0.6, STREET = -350, SKYLINE = -362, ROAD = { near: 16, far: 28 };
export const SIDE = HALF - BACK, WING = -BACK - HALF, MID = (BACK + HALF) / 2, WING_MID = (BACK - HALF) / 2;

const windows = n => ({ slots: { background_mat_01: { tex: 'buildings_diffuse_0' + n, emission: 'buildings_emissive_01' } }, glow: [0.24, 0.24, 0.28] });
export const assets = {
  city_a: ['night:SM_Env_Background_Building_01', windows(1)], city_b: ['night:SM_Env_Background_Building_02', windows(2)], city_c: ['night:SM_Env_Background_Building_03', windows(3)],
  city_d: ['night:SM_Env_Background_Building_04', windows(4)], city_e: ['night:SM_Env_Background_Building_05', windows(5)],
  city_large_a: ['night:SM_Env_Background_Building_Large_01', windows(1)], city_large_b: ['night:SM_Env_Background_Building_Large_03', windows(3)], city_large_c: ['night:SM_Env_Background_Building_Large_05', windows(5)],
  city_round: ['night:SM_Env_Background_Building_Round_01', windows(2)], city_simple: ['night:SM_Env_Background_Building_Simple_01', windows(1)],
  city_skinny_a: ['night:SM_Env_Background_Building_Skinny_01', windows(4)], city_skinny_b: ['night:SM_Env_Background_Building_Skinny_04', windows(2)], city_skinny_c: ['night:SM_Env_Background_Building_Skinny_07', windows(3)],
  city_small_a: ['night:SM_Env_Background_Building_Small_01', windows(5)], city_small_b: ['night:SM_Env_Background_Building_Small_04', windows(1)],
  city_streets: 'night:SM_Env_Backgrouind_Streets_01', skyline_a: ['night:SM_Env_Skyline_01', { scale: 100 }], skyline_b: ['night:SM_Env_Skyline_02', { scale: 100 }],
  exit_sign: 'night:SM_Prop_Exit_Sign_01',
};

export default function ({ place, box, sheet, material, texture, level, rng, pick, catalog }) {
  material('concrete', { color: [0.2, 0.205, 0.22, 1], roughness: 0.92 });
  material('concrete_dark', { color: [0.075, 0.078, 0.088, 1], roughness: 0.95 });
  material('street', { color: [0.02, 0.022, 0.03, 1], roughness: 1 });
  material('wall_upper', { texture: texture('shops', 'polygonshops_building_concrete_01'), color: [0.34, 0.36, 0.42, 1], roughness: 0.95 });

  // the city below: streets, towers with lit windows behind the building (none tall where the camera hangs, none on the roads)
  const sunk = STREET - SKYLINE, risen = (key, scale) => Math.max(0.3, scale - sunk / (catalog[key]?.max[1] || 60));
  const reach = key => Math.max(...['min', 'max'].flatMap(end => [0, 2].map(axis => Math.abs(catalog[key]?.[end][axis] ?? 20)))), beside = (v, half) => v + half > ROAD.near - 9 && v - half < ROAD.far + 9;
  box('streets', [0, STREET - 0.8, 0], [1800, 1, 1800], 'street', { shadows: false });
  place('city_streets', 0, 0, 0, { y: STREET - 0.25, shadows: false });
  place('skyline_a', 0, 0, 0, { y: STREET, scale: [2.4, risen('skyline_a', 3), 2.4], shadows: false });
  place('skyline_b', 0, 0, 40, { y: STREET, scale: [1.5, risen('skyline_b', 2.2), 1.5], shadows: false });
  const towers = ['city_a', 'city_b', 'city_c', 'city_d', 'city_e', 'city_large_a', 'city_large_b', 'city_large_c', 'city_round', 'city_simple', 'city_skinny_a', 'city_skinny_b', 'city_skinny_c', 'city_small_a', 'city_small_b'];
  for (let i = -7; i <= 7; i++) for (let k = -7; k <= 7; k++) {
    const x = i * 52 + (rng() - 0.5) * 16 - 4, z = k * 52 + (rng() - 0.5) * 16 - 4, key = pick(towers), behind = x < -30 || z < -30, near = Math.hypot(x, z) < 70;
    if (Math.abs(i) < 1 && Math.abs(k) < 1) continue;
    if (!behind && near) continue;
    const tall = behind && !(x > 10 && z > 10) && rng() < 0.3;
    const yaw = Math.floor(rng() * 4) * 90, scale = risen(key, tall ? 1.25 + rng() * 0.25 : 0.55 + rng() * 0.5);
    if (beside(x, reach(key) * scale) || beside(z, reach(key) * scale)) continue;
    place(key, x, z, yaw, { y: STREET, scale, shadows: false });
  }
  material('facade', { texture: texture('night', 'buildings_diffuse_01'), color: [0.5, 0.52, 0.62, 1], roughness: 0.4 });

  for (let k = 0; k < 25; k++) {
    const y = level(k), deck = k === 2 ? 3 : 0, top = y + deck, thick = SLAB + deck;
    // the two wings of terrace: along the -x wall, and along the -z wall
    box('terrace', [WING_MID, top - thick / 2 - 0.01, MID], [WING, thick, SIDE], 'concrete', k > 0 && k < 25 ? { components: [{ type: 'Ceiling', Over: k + 1 }] } : {});
    box('terrace', [0, top - thick / 2 - 0.01, WING_MID], [HALF * 2, thick, WING], 'concrete');
    if (k === 0) continue;
    // the back walls up to the terrace above: the storey lays its own finish on the lowest 6 m, plain block above
    const up = y + STOREY - SLAB, high = up - top, band = 6, rest = +(high - band).toFixed(2);
    box('wall', [BACK - 0.3, (top + up) / 2, MID - 0.3], [0.6, high, SIDE + 0.6], 'concrete_dark');
    box('wall', [MID, (top + up) / 2, BACK - 0.3], [SIDE, high, 0.6], 'concrete_dark');
    sheet('wall upper', '+x', [BACK + 0.02, top + band + rest / 2, MID], [SIDE, rest], 'wall_upper', 5);
    sheet('wall upper', '+z', [MID, top + band + rest / 2, BACK + 0.02], [SIDE, rest], 'wall_upper', 5);
    // columns carrying the terrace above: the inner corner, the wings' ends, along the walls
    const column = (x, z, size = 0.9) => box('column', [x, (top + up) / 2, z], [size, high, size], 'concrete');
    column(HALF - 0.5, BACK + 0.5); column(BACK + 0.5, HALF - 0.5);
    // (the war room's planes fly round its table and the skyline's helicopters over theirs, the kart hall's circuit fills its square: no column stands beside the play square there)
    if (k !== 6 && k !== 7 && k !== 8 && k !== 10 && k !== 11 && k !== 12 && k !== 22) { column(-HALF - 0.6, -HALF - 0.6, 1.1); column(HALF - 0.5, -HALF - 0.5, 0.7); column(-HALF - 0.5, HALF - 0.5, 0.7); }
    for (const t of [-10.3, 1.3]) { column(BACK + 0.45, t, 0.8); column(t, BACK + 0.45, 0.8); }
    column(BACK + 0.5, BACK + 0.5, 1);
    for (const t of [-10.3, 1.3, HALF - 0.5]) { box('beam', [WING_MID, up - 0.35, t], [WING, 0.7, 0.5], 'concrete', { components: [{ type: 'Ceiling', Over: k }] }); box('beam', [t, up - 0.35, WING_MID], [0.5, 0.7, WING], 'concrete'); }
    box('beam', [-HALF - 0.4, up - 0.4, MID], [0.6, 0.8, SIDE], 'concrete', { components: [{ type: 'Ceiling', Over: k }] }); box('beam', [0, up - 0.4, -HALF - 0.4], [HALF * 2, 0.8, 0.6], 'concrete');
  }
}
