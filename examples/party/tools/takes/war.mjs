// The war room's film, all three kinds and what beats what: a soldier under a tank's shell turns plane and climbs out of the blast, bombs the tank, turns tank as a soldier's missile comes for the plane, shells the soldier, rolls up to where he stood and is a soldier again.
export default {
  name: 'war', storey: 6, second: true,
  seats: [
    { at: [-13.2, -4], look: [1, 0], keys: [[-2, ''], [-0.083, 'R'], [1.333, 'RA'], [1.5, 'R'], [1.75, 'RT'], [1.917, 'R'], [2.75, 'U'], [3.917, 'L'], [5, 'LA'], [5.167, ''], [5.417, 'T'], [5.833, ''], [6, 'LD'], [6.75, 'L'], [8.5, ''], [9, 'A'], [9.167, '']] },
    { at: [7, -4], look: [-1, 0], keys: [[-2, ''], [0.167, 'T'], [0.75, '']] },
    { at: [-5, 6], look: [1, 0], keys: [[-2, ''], [3, 'T'], [4.75, '']] },
  ],
  camera: { distance: 26, pitch: 44, at: [4.5, 1], follow: 0.6 },
  set: ['War.TestKinds=25'],
};
