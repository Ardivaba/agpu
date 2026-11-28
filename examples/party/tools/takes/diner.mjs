// The diner's film: seat 0, a layer short, pries the lettuce off the plate beside its own and drags it home; dashes a thief off its own plate; goes to the middle as the top buns come down
// (one of them on the neighbour it robbed), dashes to the nearest, drags it home, and the burger is whole: the bell.
// Every plate starts four layers high and seat 0's three (Diner.TestBuilt, TestShort); a pry starts half done (TestPry); the deck is caught just before the top buns (TestElapsed, 7.6 s before Diner.Due of the first top bun has fallen: they land 5.6, 5.95 and
// 6.3 s into the film, at 0.9, -2.2; -1.9, 1.1; and -4.3, -0.4 of the picture); the round goes on after the bell (TestStay).
const t = twelfths => twelfths / 12;

export default {
  name: 'diner', storey: 13,
  seats: [
    { at: [0.2, -9.24], look: [1, 0], keys: [[-2, ''], [t(2), 'R'], [t(5), ''], [t(12), 'A'], [t(31), 'LA'], [t(41), 'L'], [t(43), 'LA'], [t(44), 'L'], [t(46), 'RU'], [t(54), 'U'], [t(60), ''], [t(77), 'UA'], [t(79), 'DA'], [t(106), '']] },
    { keys: [[-2, '']] },
    { keys: [[-2, '']] },
    { at: [-6.2, -8.4], look: [1, 0], keys: [[-2, ''], [t(31), 'A'], [t(48), '']] },
    { at: [0.9, -2.2], look: [0, -1], keys: [[-2, '']] },
  ],
  set: ['Diner.TestBuilt=4', 'Diner.TestShort=1', 'Diner.TestPry=0.5', 'Diner.TestElapsed=37.2', 'Diner.TestStay=true'],
  camera: { distance: 12.5, pitch: 42, at: [-2, -5], follow: 0.75 },
};
