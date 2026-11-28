// Lights Out's film: red and it, run a rival down and lunge to pass it on, hide behind the racks until the lamp dies, run when the lights surge and he comes, and still be ahead when time runs out and whoever is it goes up.
const C = Math.SQRT1_2;
/** A spot of the storey (x, z) as the tool wants it; this storey's camera stands square, so its right is +x and away is -z. */
const spot = ([x, z]) => [C * (x - z), -C * (x + z)];
const RIGHT = spot([1, 0]), LEFT = spot([-1, 0]);

export default {
  name: 'dark', storey: 4,
  seats: [
    { at: spot([-9.5, 0]), look: RIGHT, keys: [[-2, ''], [5 / 12, 'R'], [21 / 12, 'RA'], [24 / 12, 'LU'], [38 / 12, 'L'], [46 / 12, ''], [64 / 12, 'L'], [72 / 12, 'LD'], [75 / 12, 'D'], [82 / 12, 'R'], [107 / 12, '']] },
    { at: spot([8, 0]), look: LEFT, keys: [[-2, ''], [3 / 12, 'L'], [18 / 12, 'R'], [26 / 12, ''], [35 / 12, 'R'], [40 / 12, 'L'], [54 / 12, ''], [60 / 12, 'LU'], [71 / 12, 'L'], [81 / 12, 'LD'], [85 / 12, 'D'], [90 / 12, 'R']] },
  ],
  camera: { distance: 17, pitch: 50, at: spot([-4, -1.5]), follow: 0.35 },
  set: ['Dark.TestIt=0', 'Dark.TestElapsed=47.8', 'Dark.TestSurge=54.7'],
};
