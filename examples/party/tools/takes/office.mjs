// The office's film: lay a bomb in a rival's way and get round the corner, take the boot the blast shook out of a desk, kick the next bomb down the lane at a second rival, and walk out alone.
const C = Math.SQRT1_2;
/** A spot of the office (x, z) as the tool wants it; the office's camera stands square, so its right is +x and away is -z. */
const spot = ([x, z]) => [C * (x - z), -C * (x + z)];
const RIGHT = spot([1, 0]), LEFT = spot([-1, 0]), NEAR = spot([0, 1]);

export default {
  name: 'office', storey: 3,
  seats: [
    { at: spot([-4.6, 10]), look: RIGHT, keys: [[-2, ''], [6 / 12, 'R'], [11 / 12, 'A'], [14 / 12, 'R'], [21 / 12, 'U'], [28 / 12, ''], [42 / 12, 'L'], [49 / 12, 'D'], [56 / 12, 'A'], [59 / 12, 'L'], [62 / 12, 'R'], [68 / 12, ''], [76 / 12, 'U'], [80 / 12, ''], [90 / 12, 'D'], [94 / 12, 'R'], [105 / 12, '']] },
    { at: spot([10, 6]), look: NEAR, keys: [[-2, ''], [56 / 12, 'D'], [65 / 12, 'L'], [81 / 12, 'R']] },
    { keys: [] },
    { at: spot([-10, 10]), look: RIGHT, keys: [[-2, ''], [21 / 12, 'R']] },
    { keys: [] },
    { at: spot([-6, -10]), look: RIGHT, keys: [] },
  ],
  camera: { distance: 16.2, pitch: 44, at: spot([1.6, 7.2]), follow: 0.25 },
  set: ['Office.TestHidden=4'],
};
