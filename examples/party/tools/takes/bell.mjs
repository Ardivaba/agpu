// The bell's film: the tower's bell is pulled and swings across the floor; the rival standing in its way is thrown over the edge. Seat 0, clear of the swing, rolls at
// the rival near the edge, bursts and rams it over, then runs against its own roll to stop. The bell swings on, and the outermost ring of planks trembles and drops.
// The bell is pulled as the film starts (Bell.FirstTug, two seconds into the round), to the right of the picture (Bell.TestTug); the planks drop 6 s into the film.
const t = twelfths => twelfths / 12;

export default {
  name: 'bell', storey: 18,
  seats: [
    { at: [-3, -4.5], look: [-1, 0], keys: [[-2, ''], [t(22), 'L'], [t(27), 'LA'], [t(28), 'L'], [t(33), 'R'], [t(46), '']] },
    { at: [4.5, 0], look: [-1, 0], keys: [[-2, '']] },
    { at: [-7.6, -4.5], look: [1, 0], keys: [[-2, '']] },
    { at: [0, 6.8], look: [0, -1], keys: [[-2, '']] },
  ],
  set: ['Bell.TestTug=2.356'],
  camera: { distance: 24, pitch: 42, at: [0, 0], follow: 0.1 },
};
