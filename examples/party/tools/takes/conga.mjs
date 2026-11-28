// The conga's film: every seat leads six guests already (Conga.TestLine). A rival has walked to the right, its line strung out behind it. Seat 0 walks up at that line
// and dashes through its middle (the front half of a line holds on): the back half is cut off and runs over to seat 0's tail. Seat 0 walks off to the left with nine behind it, and the
// guests it passes who dance alone join too.
// The rival walks right from -2 s to -0.8 s (7.7 m), so its guests stand at x = 4.75, 3.8, 2.85, 1.9, 0.95 and 0 on z = 2. Nobody can be robbed before 1 s of the film.
// The storey is seen square on: `spot` turns a place on the floor (x right, z toward the camera) into a take's.
const C = Math.SQRT1_2, t = twelfths => twelfths / 12;
const spot = (x, z) => [+(C * (x - z)).toFixed(3), +(-C * (x + z)).toFixed(3)];

export default {
  name: 'conga', storey: 23,
  seats: [
    { at: spot(1.9, 6.3), look: spot(0, -1), keys: [[-2, ''], [t(18), 'U'], [t(22), 'UA'], [t(23), 'U'], [t(29), ''], [t(36), 'L'], [t(84), '']] },
    { at: spot(-2, 2), look: spot(1, 0), keys: [[-2, 'R'], [-0.8, '']] },
    { at: spot(-8, -4.5), look: spot(1, 0), keys: [[-2, '']] },
  ],
  set: ['Conga.TestLine=6'],
  camera: { distance: 30, pitch: 42, at: spot(0, 0), follow: 0 },
};
