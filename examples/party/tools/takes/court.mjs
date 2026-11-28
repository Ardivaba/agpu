// The court's film: the ball is let go at a rival, who hits it to seat 0; they hit it back and forth and it is faster every time. Seat 0 swings at the very last moment,
// a smash, and the rival does not answer it: struck, a life gone. The ball comes back slow in seat 0's colour; seat 0 turns it up the court at the other rival.
// Hits meet 6.8 m apart: the legs take 0.87, 0.72, 0.60, 0.51, 0.44, 0.38 and 0.33 s, the first reaching seat 0 at 0.71 s of the film; the smash is pressed at 3.65 s.
// The storey is seen square on: `spot` turns a place on the court (x right, z toward the camera) into a take's.
const C = Math.SQRT1_2, t = twelfths => twelfths / 12;
const spot = (x, z) => [+(C * (x - z)).toFixed(3), +(-C * (x + z)).toFixed(3)];

export default {
  name: 'court', storey: 20,
  seats: [
    { at: spot(-5, 0), look: spot(1, 0), keys: [[-2, ''], [t(7), 'A'], [t(8), ''], [t(23), 'A'], [t(24), ''], [t(34), 'A'], [t(35), ''], [3.65, 'A'], [3.72, ''], [4.9, 'UA'], [5, '']] },
    { at: spot(5, 0), look: spot(-1, 0), keys: [[-2, ''], [-0.3, 'A'], [-0.2, ''], [t(16), 'A'], [t(17), ''], [t(29), 'A'], [t(30), ''], [t(39), 'A'], [t(40), '']] },
    { at: spot(-5, -5.5), look: spot(0, 1), keys: [[-2, '']] },
  ],
  set: ['Court.TestAt=1', 'Court.TestBalls=1'],
  camera: { distance: 30, pitch: 42, at: spot(0, 0), follow: 0 },
};
