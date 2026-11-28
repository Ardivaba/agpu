// The lift's film: the two-seat lift on the far left is called, counts down and opens; two rivals walk onto it. Seat 0 comes along the wall and dashes them: one is shoved off the
// platform, seat 0 steps onto its middle. The gate shuts on two riders, and the one without a place goes through the floor with the lobby's near strip. The lifts open and seat 0 steps off.
// The first lap's lift is fixed (Lift.TestCars); it opens 1 s into the film, starts to shut at 4.4 and shuts at 5.2. The storey is seen square on: up the picture is toward the lifts.
const C = Math.SQRT1_2, t = twelfths => twelfths / 12;
/** A spot of the lobby (x right, z toward the camera) as a take writes it. */
const spot = (x, z) => [C * (x - z), -C * (x + z)];

export default {
  name: 'lift', storey: 17,
  seats: [
    { at: spot(-1.5, -9.6), look: spot(-1, 0), keys: [[-2, ''], [t(26), 'L'], [t(31), 'LA'], [t(32), 'L'], [t(35), ''], [t(84), 'D'], [t(92), '']] },
    { at: spot(-8.2, -6), look: spot(0, -1), keys: [[-2, ''], [t(8), 'U'], [t(15), '']] },
    { at: spot(-6.9, -6), look: spot(0, -1), keys: [[-2, ''], [t(9), 'U'], [t(16), '']] },
  ],
  set: ['Lift.TestCars=1'],
  camera: { distance: 14, pitch: 42, at: spot(-6, -7.5), follow: 0.25 },
};
