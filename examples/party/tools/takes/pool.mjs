// The pool's film: take a crate and fire its boost into a rival's side, take the next and drop its mine in front of the boat that gives chase, then lap the pool alone.
const C = Math.SQRT1_2;
/** A spot of the pool (x, z) as the picture has it (r right, u away). */
const picture = ([x, z]) => [C * (x - z), -C * (x + z)];

export default {
  name: 'pool', storey: 2,
  seats: [
    { at: picture([2.0, 11.7]), look: [1, 0], keys: [[-2, ''], [5 / 12, 'R'], [17 / 12, 'RU'], [21 / 12, 'RUA'], [25 / 12, 'RU'], [38 / 12, 'LU'], [47 / 12, 'L'], [58 / 12, 'LU'], [64 / 12, 'LUA'], [67 / 12, 'L'], [72 / 12, 'LD'], [100 / 12, 'D']] },
    { at: picture([11.9, -3.2]), look: picture([-1, 0]), keys: [[-2, ''], [17 / 12, 'LU']] },
    { at: picture([11.5, -9.5]), look: picture([-1, 0]), keys: [[-2, ''], [44 / 12, 'LU']] },
    { at: picture([11.5, 11.5]), look: [0, -1], keys: [[-2, '']] },
  ],
  camera: { distance: 18, pitch: 42, at: [2.5, 4], follow: 0.65 },
  set: ['Flood.TestDrain=0.01', 'Flood.TestSwell=30', 'Flood.MineStart=0', 'Flood.MineEvery=99', 'Flood.CrateEvery=99'],
};
