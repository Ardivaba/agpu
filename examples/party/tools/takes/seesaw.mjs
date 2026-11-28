// The seesaw's film: seat 0 and a rival walk out toward the right rim, on the near side of the column; seat 0 dashes the rival, who has no hold and slides over the rim; seat 0 walks
// back as the plate swings level. A crate comes down on the left, its shadow first, and the plate leans to it; seat 0 dashes it over the left rim and walks back to the middle.
// The round is caught a third of the way in (Seesaw.TestElapsed), so the plate leans enough to be seen and not enough to throw three seats off; the crate falls 6.3 s into the round's play (TestDropAt, 4.3 s into the film) at -5.5, -3 of the picture.
const t = twelfths => twelfths / 12;

export default {
  name: 'seesaw', storey: 15,
  seats: [
    { at: [-3, -3], look: [1, 0], keys: [[-2, ''], [t(7), 'R'], [t(21), ''], [t(34), 'RA'], [t(35), 'R'], [t(37), ''], [t(41), 'L'], [t(55), ''], [t(72), 'L'], [t(76), 'LA'], [t(77), 'L'], [t(79), ''], [t(86), 'R'], [t(100), '']] },
    { at: [3.5, -3], look: [1, 0], keys: [[-2, ''], [t(7), 'R'], [t(13), '']] },
    { at: [3, 3], look: [0, -1], keys: [[-2, '']] },
  ],
  set: ['Seesaw.TestElapsed=20', 'Seesaw.TestDropAt=26.3', 'Seesaw.TestDropX=-1.77', 'Seesaw.TestDropZ=6.01'],
  camera: { distance: 19, pitch: 42, at: [0.5, -2.5], follow: 0.4 },
};
