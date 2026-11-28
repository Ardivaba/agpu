// The dirt track's film: the lights and a good start; a rival swerves into seat 0, whose wheels are down, and bounces off; he lifts his front wheel to catch up, seat 0 swerves into him and he goes down;
// then seat 0's own wheelies, over the whoops and on, through the cooler's gate, out in front.
// Seat 0 rides the near lane, seat 2 the lane beside it, seat 1 a lane further off and late away. The gate drops a second and a half into the film (Moto.TestElapsed).
// The whoops take the wheel down as they are left, so seat 0 lifts it again after each row; it lets the throttle go for a moment before the cooler, so the engine never boils.
// The wheel is feathered: held it comes up, and let go near its balance it hangs there (rehearsed against Moto.Rides: 0.5 to 0.7 radians for seat 0, 0.9 for seat 2 as it is hit).
// The camera looks down more steeply than the storey's own (PartyCamera.MotoPitch), so the lane beside seat 0 reads above it and not behind it.
const t = twelfths => twelfths / 12;

export default {
  name: 'moto', storey: 11,
  seats: [
    { keys: [[-2, ''], [t(11), 'R'], [t(44), 'RU'], [t(46), 'RD'], [t(48), 'R'], [t(49), 'RA'], [t(55), 'R'], [t(63), 'RA'], [t(69), 'R'], [t(77), 'RA'], [t(80), 'R'], [t(90), ''], [t(95), 'RA'], [t(101), 'R'], [t(109), 'RA'], [t(112), 'R'], [t(117), 'RA']] },
    { keys: [[-2, ''], [t(24), 'R'], [t(60), '']] },
    { keys: [[-2, ''], [t(15), 'R'], [t(29), 'RD'], [t(30), 'R'], [t(33), 'RA'], [t(39), 'R'], [t(41), 'RA'], [t(42), 'R']] },
  ],
  set: ['Moto.TestElapsed=-0.49', 'Moto.TestLane=4', 'PartyCamera.MotoPitch=40'],
  camera: { distance: 14, pitch: 40, at: [5.37, 5.37], follow: 0.8 },
};
