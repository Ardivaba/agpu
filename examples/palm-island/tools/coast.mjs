import { ROOT, quat, roundRoute } from './world.mjs';
import { readGeometry, rotatePoint } from './geometry.mjs';
// South Beach is laid out as three inhabited pockets, with a continuous clear strip at the water.
// Asset pivots and dimensions are metres; the raised rescue station uses the original Palm City dock kit.
export function buildCoast(world) {
  const { place, box, plane, path, height, surfaceHeight, pad, catalog } = world;
  const solid = { type: 'static', shape: 'mesh' };
  const sand = [0.72, 0.59, 0.39, 1];
  const compactedSand = [0.48, 0.32, 0.19, 1];
  const chalk = [0.94, 0.91, 0.75, 1];
  const paved = [0.55, 0.53, 0.45, 1];
  const at = (key, x, z, yaw = 0, options = {}) => place(key, x, z, yaw, options);
  const supported = (key, x, z, yaw = 0, options = {}) => at(key, x, z, yaw, { body: solid, ...options });
  const optional = (key, ...args) => catalog[key] ? at(key, ...args) : null;
  const vertices = (key, yaw = 0, pitch = 0, scale = 1) => catalog[key].parts.flatMap(part =>
    readGeometry(`${ROOT}/${part.glb}`).vertices.map(v => rotatePoint(v.map(n => n * scale), quat(yaw, pitch))));
  const seatedRock = (key, x, z, yaw, scale, name, body) => {
    const mesh = vertices(key, yaw, 0, scale);
    const low = Math.min(...mesh.map(v => v[1])), high = Math.max(...mesh.map(v => v[1]));
    // Bury the lower quarter against the downhill terrain as well as the uphill side.
    // Seating only the centre or lowest vertex leaves a rock hanging over a steep slope.
    const rim = mesh.filter(v => v[1] <= low + (high - low) * .25);
    const y = Math.min(...rim.map(v => surfaceHeight(x + v[0], z + v[2], false) - v[1])) - .05;
    return at(key, x, z, yaw, { scale, y, name, ...(body ? { body } : {}) });
  };

  // Small level footprints support furniture at every leg without flattening the beach.
  pad('Shower service court ground', -44.5, 83, 7, 6, height(-44.5, 83), 2);
  pad('Rescue station firm sand', -18, 103, 13, 10, height(-19, 103), 3);
  pad('Volleyball level sand', -74, 104, 13, 20, height(-74, 104), 2);

  // The entrance stops at a shower court. Its western branch reaches the volleyball court;
  // the eastern branch reaches the rescue station. The middle stays open to the sea.
  path('South Beach access walk', [[-40, 77], [-40, 84], [-37, 92], [-33, 99]], 3.2, compactedSand);
  path('Beach service path', [[-40, 84], [-58, 85], [-75, 88]], 2.4, sand);
  path('Rescue station approach', [[-37, 92], [-29, 93], [-20, 94], [-13, 97]], 2.5, sand);
  path('Beach headland walk', [[-7, 87], [15, 83], [36, 79], [54, 76], [68, 76]], 3.2, sand);

  const serviceY = height(-44, 83) + 0.07;
  box('Shower court foundation', [-44.5, serviceY - 0.12, 83], [6, 0.24, 5], paved);
  optional('beach_shower', -46, 82, 0, { y: serviceY - catalog.beach_shower.min[1], name: 'Beach shower west', body: solid });
  optional('beach_shower', -43, 82, 180, { y: serviceY - catalog.beach_shower.min[1], name: 'Beach shower east', body: solid });
  supported('bench_3', -48, 86.5, 90, { name: 'Shower changing bench' });
  supported('drum_bin', -46.8, 87.1, 0, { name: 'Beach entrance bin' });
  supported('bench_1', -35, 83, 0, { name: 'Beach access meeting bench' });
  supported('planter_4', -32.5, 82.7, 90, { name: 'Beach access planter' });
  at('bush_2', -32.5, 82.7, 20, { y: surfaceHeight(-32.5, 82.7) + 0.52, name: 'Beach access planting' });

  // A seven by fourteen metre recreational court fits the pack's unscaled 7.65m net,
  // with three metres clear on all four sides. Furniture stays outside the run-off.
  // The graded court is the beach itself, not a different-coloured rectangle
  // hovering over it. Only the narrow boundary tapes sit above the sand.
  const court = [-74, 104], courtY = height(...court) + 0.004;
  plane('Volleyball west sideline', [court[0] - 3.5, courtY + 0.002, court[1]], [0.07, 14], chalk);
  plane('Volleyball east sideline', [court[0] + 3.5, courtY + 0.002, court[1]], [0.07, 14], chalk);
  plane('Volleyball north baseline', [court[0], courtY + 0.002, court[1] - 7], [7, 0.07], chalk);
  plane('Volleyball south baseline', [court[0], courtY + 0.002, court[1] + 7], [7, 0.07], chalk);
  if (catalog.volleyball_net) {
    const bounds = catalog.volleyball_net;
    const dx = bounds.max[0] - bounds.min[0], dz = bounds.max[2] - bounds.min[2];
    const yaw = dx >= dz ? 0 : 90;
    const cx = (bounds.min[0] + bounds.max[0]) * 0.5, cz = (bounds.min[2] + bounds.max[2]) * 0.5;
    const r = yaw * Math.PI / 180;
    at('volleyball_net', court[0] - cx * Math.cos(r) - cz * Math.sin(r), court[1] + cx * Math.sin(r) - cz * Math.cos(r), yaw,
      { y: courtY, name: 'South Beach volleyball net' });
  }
  const ball = catalog.volleyball ? 'volleyball' : 'beach_ball';
  const ballRadius = (catalog[ball].max[1] - catalog[ball].min[1]) * 0.5;
  at(ball, -73.4, 109.2, 0, { y: courtY + ballRadius, name: 'Playable volleyball', body: {
    type: 'dynamic', shape: 'sphere', radius: ballRadius, mass: 0.28, friction: 0.6, restitution: 0.6,
    linear_damping: 0.7, angular_damping: 1.8,
  } });
  supported('bench_1', -85, 100.5, 90, { name: 'Volleyball spectator bench north' });
  supported('bench_1', -85, 106, 90, { name: 'Volleyball spectator bench south' });
  at('umbrella_1', -86.5, 102.8, 20, { name: 'Volleyball spectator shade' });
  at('cooler', -85.1, 108.7, -10, { name: 'Court drinks cooler' });
  at('bag', -84.4, 99, 24, { name: 'Volleyball equipment bag' });

  // Raised pink-and-yellow rescue station. Local +X runs landward, local +Z runs east.
  // The cabin rotates independently so its +Z open counter faces the swimming area.
  const origin = [-23, 106], ground = height(-19, 103), finish = ground + 2.4;
  const station = (key, x, z, yaw = 0, options = {}) => supported(key, origin[0] + z, origin[1] - x, yaw + 90, options);
  for (const z of [0.45, 3.75, 7.05]) station('tower_pillar', 2.5, z, 0, { y: finish - 0.05 - 4.5742865, name: 'Rescue station braced trestle' });
  station('tower_pillar', 0.45, 2.5, 90, { y: finish - 0.05 - 4.5742865, name: 'Rescue station seaward trestle' });
  for (let x = 0; x < 2; x++) for (let z = 0; z < 3; z++) {
    station('tower_floor', x * 2.5, z * 2.5, 0, { y: finish - 0.187469215, name: 'Rescue station deck' });
  }
  station('hut', 3.8, 0.8, -90, { y: finish - 0.04, name: 'Pink lifeguard cabin' });
  for (let z = 1; z <= 3; z++) station('tower_rail', 0, z * 2.5, 90, { y: finish, name: 'Rescue station sea railing' });
  for (const z of [0, 2.5, 5, 7.5]) station('tower_post', 0, z, 0, { y: finish, name: 'Rescue station railing post' });
  for (let x = 0; x < 2; x++) station('tower_rail', x * 2.5, 0, 0, { y: finish, name: 'Rescue station west railing' });
  station('tower_rail', 0, 7.5, 0, { y: finish, name: 'Rescue station east railing' });
  for (const x of [2.5, 5]) for (const z of [0, 7.5]) {
    if (x === 5 && z === 7.5) continue; // This corner is the open stair-to-deck crossing.
    station('tower_post', x, z, 0, { y: finish, name: 'Rescue station corner post' });
  }
  const upperX = 2.78, lowerX = 0.0164;
  station('tower_stairs_half', upperX, 7.5, 0, { y: finish - 0.75, name: 'Rescue station upper stair' });
  station('tower_stairs', lowerX, 7.5, 0, { y: finish - 2.25, name: 'Rescue station lower stair' });
  box('Rescue station stair footing', [-14.25, ground + .025, 105.75], [2.7, .19, .85], paved);
  for (const z of [7.5, 9.97]) {
    station('tower_stair_rail_half', upperX, z, 0, { y: finish - 0.75, name: 'Rescue station upper stair handrail' });
    station('tower_stair_rail', lowerX, z, 0, { y: finish - 2.25, name: 'Rescue station lower stair handrail' });
  }
  // The inner handrail ends at world Z=101.97. Two rear deck tiles give the stair
  // a full turning terrace beyond that rail, rather than a narrow gap between rails.
  for (const z of [5, 7.5]) station('tower_floor', 5, z, 0, { y: finish - 0.187469215, name: 'Rescue station turning terrace' });
  box('Rescue station upper landing', [origin[0] + 8.75, finish - 0.09, origin[1] - 4.67], [2.5, 0.18, 0.76], [0.82, 0.69, 0.31, 1]);
  box('Rescue station landing support', [origin[0] + 9.78, ground + 1.12, origin[1] - 4.9], [0.16, 2.24, 0.16], [0.88, 0.75, 0.25, 1]);
  const terracePostHeight = finish - .75 - ground;
  for (const x of [-17.85, -13.15]) for (const z of [98.65, 100.8]) {
    box('Rescue station turning terrace support', [x, ground + terracePostHeight / 2, z], [.2, terracePostHeight, .2], [0.88, 0.75, 0.25, 1]);
  }
  for (const z of [7.5, 10]) station('tower_rail', 7.5, z, 90, { y: finish, name: 'Rescue station rear terrace railing' });
  station('tower_rail', 5, 5, 0, { y: finish, name: 'Rescue station terrace west return' });
  station('tower_rail', 7.5, 10, 180, { y: finish, name: 'Rescue station terrace outer railing' });
  station('tower_rail_half', 5, 10, 180, { y: finish, name: 'Rescue station landing outer guard' });
  for (const z of [5, 7.5, 10]) station('tower_post', 7.5, z, 0, { y: finish, name: 'Rescue station rear terrace post' });
  station('tower_post', 5, 10, 0, { y: finish, name: 'Rescue station terrace outer corner' });
  for (const z of [2.5, 5]) station('tower_rail', 5, z, 90, { y: finish, name: 'Rescue station landward deck railing' });
  at('lifeguard_flag', -22.75, 105.7, 0, { y: finish, name: 'Patrolled beach flag' });
  at('lifeguard_sign', -20.2, 106.17, 0, { y: finish + 0.55, name: 'Rescue station identification' });
  optional('rescue_buoy', -22, 106.15, 180, { pitch: 90, y: finish + 0.3, name: 'Emergency rescue float on sea railing' });

  // The fenced board rack is beside, never across, the stair landing. Its north side is
  // deliberately open for the rescue ATV parking bay at (-10,87), maintained by the main level.
  const rackGround = pad('Surfboard rack firm sand', -27.25, 99, 8.5, 2.5, height(-27.25, 99), 1);
  for (let i = 0; i < 3; i++) supported('fence', -31 + 2.5 * i, 99, 0, { y: rackGround, name: 'Surfboard rack fence' });
  for (let i = 0; i <= 3; i++) supported('fence_post', -31 + 2.5 * i, 99, 0, { y: rackGround, name: 'Surfboard rack post' });
  for (const [i, x] of [-24.2, -25.7, -27.3].entries()) {
    const key = `surfboard_${i + 1}`, bottom = Math.min(...vertices(key, 180, -72).map(v => v[1]));
    at(key, x, i === 1 ? 98.8 : 98.92, 180, { pitch: -72, y: surfaceHeight(x, 99.4) - bottom - .025, name: 'Leaning rescue surfboard' });
  }
  at('cooler', -25.8, 100, 12, { name: 'Lifeguard drinking water' });
  at('stereo', -26.4, 103.6, 165, { name: 'Lifeguard beach radio' });
  at('deck_chair', -26.9, 105.5, -2, { name: 'Lifeguard lookout chair' });
  at('ring', -25.55, 107.5, 10, { name: 'Rescue ring on sand' });
  supported('drum_bin', -24.3, 97.2, 0, { name: 'Rescue station bin' });

  // Each umbrella serves a small party. The irregular groups leave broad desire lines
  // between the boardwalk, the tower and the shoreline; nothing is scattered into the surf.
  const groups = [
    { x: -58, z: 117, yaw: -12, beds: [[-1.25, 0.25, -7], [1.05, 0.55, 9]] },
    { x: -44, z: 121, yaw: 2, beds: [[-1.4, 0.15, -11], [1.05, 0.45, 4]] },
    { x: -3.5, z: 105, yaw: 19, beds: [[-1.15, 0.3, -5], [1.2, 0.6, 8]] },
    { x: 11.5, z: 100.5, yaw: 24, beds: [[-1.3, 0.4, -12], [1.1, 0, 3]] },
  ];
  for (const [index, group] of groups.entries()) {
    pad(`Beach seating sand ${index + 1}`, group.x + .6, group.z, 9, 6, height(group.x, group.z), 2.5);
    const key = index % 2 && catalog.umbrella_2 ? 'umbrella_2' : 'umbrella_1';
    at(key, group.x, group.z - 0.85, group.yaw, { name: `Beach shade group ${index + 1}` });
    for (const [dx, dz, turn] of group.beds) at('deck_chair', group.x + dx, group.z + dz, group.yaw + turn, { name: `Beach lounger group ${index + 1}` });
    // The fourth lounger turns toward its towel; leave clearance for both
    // dynamic collision boxes instead of starting them interpenetrating.
    at('towel', group.x + (index === 3 ? 3.8 : 2.8), group.z + 0.6, group.yaw + 16, { name: `Beach towel group ${index + 1}` });
    at('bag', group.x - 0.65, group.z - 1.3, group.yaw - 10, { name: `Beach bag group ${index + 1}` });
    if (index === 0 || index === 2) at('cooler', group.x + 0.25, group.z - 1.9, 8, { name: `Beach picnic cooler ${index + 1}` });
  }
  const castle = vertices('sandcastle', -20), castleBottom = Math.min(...castle.map(v => v[1]));
  const castleY = Math.min(...castle.filter(v => v[1] < castleBottom + .04)
    .map(v => surfaceHeight(-48.6 + v[0], 126 + v[2], false) - v[1])) - .015;
  at('sandcastle', -48.6, 126, -20, { y: castleY, name: 'Family sandcastle by the tide line' });
  at('beach_ball', -50.7, 125.1, 0, { name: 'Family beach ball', body: { type: 'dynamic', shape: 'sphere', radius: 0.27, mass: 0.3, friction: 0.5, restitution: 0.4, linear_damping: 1, angular_damping: 4 } });
  at('towel', -52.8, 123.6, 146, { name: 'Family picnic towel' });

  // Planted pockets make the inland edge legible, frame the tower and keep every court/run-off clear.
  const palms = [
    [-96, 93, 'palm_4', 18], [-91, 87, 'palm_1', 145], [-86, 82, 'palm_2', 245],
    [-62.5, 89.5, 'palm_3', 35], [-56, 80, 'palm_1', 185], [-51, 78, 'palm_small_2', 85],
    [-28, 89, 'palm_2', 255], [-23, 89, 'palm_4', 72], [-16, 91, 'palm_small_2', 185],
    [1, 90, 'palm_1', 150], [7, 88, 'palm_3', 14], [22, 89, 'palm_2', 290], [29, 87, 'palm_small_2', 130],
    [45, 68, 'palm_4', 40], [53, 69, 'palm_1', 210], [73, 69, 'palm_3', 96],
  ];
  for (const [x, z, key, yaw] of palms) {
    at(key, x, z, yaw, { name: 'South Beach planted palm', ...(key.startsWith('palm_small')?{}:{body:{type:'static',shape:'capsule',radius:.17,height:6,center:[0,3,0]}}) });
    at('bush_1', x - 1.1, z - 0.4, yaw + 15, { name: 'South Beach palm underplanting' });
    at('bush_3', x + 0.7, z + 0.8, yaw - 25, { name: 'South Beach low planting' });
  }

  // Lighthouse headland. A sweeping climb reaches a level stone arrival court on the
  // authored six-metre plateau. The plinth is embedded into that plateau, not balanced on it.
  path('Lighthouse coastal climb', roundRoute([[68, 76], [79, 74], [92, 69], [102, 62], [108, 58], [113, 51], [116, 46]],4), 3.4, sand);
  pad('Lighthouse court level ground', 125, 45, 25, 22, 6, 2);
  const lx = 125, lz = 45, top = height(lx, lz) + 0.12;
  box('Lighthouse arrival court', [lx, top-.13, lz], [23,.26,20], paved);
  world.cover(lx-11.5,lz-10,lx+11.5,lz+10);
  at('lighthouse_plinth', lx, lz, 0, { y: top + 0.24 + 0.0730097866, name: 'Lighthouse stone foundation', body: solid });
  at('lighthouse', lx, lz, 0, { y: top + 0.24 + 0.48366272, name: 'South Head Lighthouse', body: solid });
  supported('bench_1', 117, 52, 0, { y: top, name: 'Lighthouse bay overlook bench' });
  supported('bench_1', 133, 52, 0, { y: top, name: 'Lighthouse sea overlook bench' });
  supported('drum_bin', 114.9, 50.7, 0, { y: top, name: 'Lighthouse visitor bin' });
  // Native 2.5m rail modules guard only the ocean edges. The west approach remains wide open.
  for (let i = 0; i < 8; i++) {
    supported('fence', 116.25 + i * 2.5, 54.3, 0, { y: top, name: 'Headland south overlook railing' });
    supported('fence_post', 116.25 + i * 2.5, 54.3, 0, { y: top, name: 'Headland overlook post' });
  }
  supported('fence_post', 136.25, 54.3, 0, { y: top, name: 'Headland overlook corner post' });
  for (let i = 0; i < 6; i++) {
    supported('fence', 136.25, 39.3 + i * 2.5, -90, { y: top, name: 'Headland eastern overlook railing' });
    supported('fence_post', 136.25, 39.3 + i * 2.5, 0, { y: top, name: 'Headland eastern overlook post' });
  }
  at('palm_small_2', 111, 37, 60, { name: 'Sheltered lighthouse palm' });
  at('bush_2', 112.6, 38.3, 15, { name: 'Lighthouse approach garden' });
  at('bush_1', 111.9, 40.2, 90, { name: 'Lighthouse approach garden low' });
  at('palm_small_3', 104.5, 54.7, 70, { name: 'Lighthouse path bend planting' });
  // A layered limestone toe supports the headland below the public railing.
  // Lower stones sit partly in the wash; the approach and overlook stay clear.
  const ledges=[
    ['rock_huge_3',142.5,59,18,.7],['rock_huge_1',150,55,70,.6],
    ['rock_huge_2',155,44,125,.65],['rock_huge_4',145,66,40,.85],
    ['rock_large_1',132,62,10,1.25],['rock_large_3',124,63,74,1],
    ['rock_large_2',151,34,165,1.1],['rock_flat',138,62,15,1.1],
    ['rock_ground',148,61,33,1.2],['rock_round',129,65,110,.85],
  ];
  for(const [key,x,z,yaw,scale]of ledges)seatedRock(key,x,z,yaw,scale,'Lighthouse weathered coastal ledge',solid);
  for(const [i,[x,z]]of [[118,58],[128,58],[139,48],[141,35],[115,35]].entries()) {
    at('bush_3',x,z,i*67,{scale:.85,name:'Headland salt-tolerant scrub'});
    at('grass',x+.8,z-.7,i*51,{scale:.65,name:'Headland tussock'});
    seatedRock('rock_basalt_1',x-.8,z+.5,i*79,.35,'Headland loose stones');
  }
}
