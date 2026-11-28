// The alley's film: a ball is bowled straight at seat 0, who jumps as it arrives: it passes under and knocks down the pin standing behind. The next ball is bowled at
// seat 0 again; it jumps and steers right while the ball is under it, and the ball is kicked off across the lane into the rival standing there.
// Every ball is set down in the middle and bowled at seat 0 (Alley.TestFrom, Alley.TestAt); the lane has none of its own pins (Alley.TestBare).
// The first ball is bowled 0.9 s into the film and its front reaches seat 0 at 2.60 s; the second is bowled at 5.25 s and reaches it at 6.87 s. A jump is over a ball from 0.04 to 0.64 s after its press.
// The storey is seen square on: `spot` turns a place on the lane (x right, z toward the camera) into a take's.
const C = Math.SQRT1_2, t = twelfths => twelfths / 12;
const spot = (x, z) => [+(C * (x - z)).toFixed(3), +(-C * (x + z)).toFixed(3)];

export default {
  name: 'alley', storey: 22,
  seats: [
    { at: spot(0, 5), look: spot(0, -1), keys: [[-2, ''], [t(30), 'A'], [t(32), ''], [t(81), 'A'], [t(82), 'RA'], [t(84), 'R'], [t(85), '']] },
    { at: spot(0, 8.2), look: spot(0, -1), keys: [[-2, '']] },
    { at: spot(3.4, 6.9), look: spot(0, -1), keys: [[-2, '']] },
    { at: spot(-3.6, 7.4), look: spot(0, -1), keys: [[-2, '']] },
  ],
  set: ['Alley.TestAt=0', 'Alley.TestFrom=0', 'Alley.TestBare=true'],
  camera: { distance: 36, pitch: 42, at: spot(0, 1.5), follow: 0 },
};
