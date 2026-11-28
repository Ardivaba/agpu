// The skyline's film: the player flies out to a piece, hooks it and brings it home; two rivals, one carrying, fly into each other and go down and their piece drops; the player goes up for it, hooks it, bursts home and sets it on its own pad.
export default {
  name: 'sky', storey: 7,
  seats: [
    { keys: [[-2, ''], [0.583, 'UL'], [1.333, ''], [2.5, 'DR'], [4.083, ''], [4.167, 'UL'], [4.333, ''], [5.417, 'U'], [6.167, ''], [7.083, 'DA'], [7.333, 'D'], [8, ''], [8.083, 'U'], [8.25, '']] },
    { at: [4.67, -5.52], look: [-1, 0], keys: [[-2, ''], [2.167, 'LU'], [2.5, 'L'], [6.5, '']] },
    { keys: [[-2, ''], [2.767, 'D'], [4.333, 'R'], [6.5, '']] },
  ],
  camera: { distance: 24, pitch: 60, at: [-3.5, -4.6], follow: 0 },
  set: ['Sky.TestCargo=2', 'Sky.TestCargoX=-1.838', 'Sky.TestCargoZ=10.182', 'Sky.TestWorth=3'],
};
