// The carousel's film: three seats stand in their lanes at the bottom of the picture. The bar comes along the row from the right: the first rival does not jump and is
// knocked down, the second jumps, seat 0 jumps. The gate comes from the left with its doorway on the inner row: seat 0 has stepped in and it passes round it, and it
// knocks down the rival who stayed where he was. The bar comes round again and seat 0 jumps it.
// The round is taken six seconds in (Carousel.TestElapsed), so the bar reaches the row about a second into the film and the gate about four; its doorway is held on
// the inner row (Carousel.TestGap). A take's spot is written as the picture has it: `spot` turns a place on the deck (metres from the middle, radians from +z toward +x) into it.
const C = Math.SQRT1_2, t = twelfths => twelfths / 12, NEAR = Math.PI / 4, FAN = 0.22;
const spot = (far, turn) => { const x = far * Math.sin(turn), z = far * Math.cos(turn); return [+(C * (x - z)).toFixed(2), +(-C * (x + z)).toFixed(2)]; };
const lane = k => spot(5.75, NEAR + (k - 1) * FAN);

export default {
  name: 'carousel', storey: 19,
  seats: [
    { at: lane(0), look: [0, 1], keys: [[-2, ''], [t(13), 'A'], [t(14), ''], [t(30), 'U'], [t(35), ''], [t(82), 'A'], [t(83), '']] },
    { at: lane(1), look: [0, 1], keys: [[-2, ''], [t(10), 'A'], [t(11), ''], [t(79), 'A'], [t(80), '']] },
    { at: lane(2), look: [0, 1], keys: [[-2, ''], [t(36), 'U'], [t(41), '']] },
  ],
  set: ['Carousel.TestElapsed=6', 'Carousel.TestGap=1'],
  camera: { distance: 21, pitch: 42, at: [0, -2.5], follow: 0 },
};
