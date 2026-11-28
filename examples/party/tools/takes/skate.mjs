// The skatepark's film, two lines. The first: push off, crouch and pop an ollie, tap a kickflip, come down on the rail and grind it to its end, carve round, and the combo banks.
// The second, bigger: an ollie with the stick turned aside for a shove-it and half a spin, down onto the ledge's edge, along it and off its end, up the quarter pipe as the combo banks to a cheer, and back down.
// Seat 0 starts twelve metres before the rail (Skate.TestRail), standing, in a round eight seconds from beginning so that no spot is lit; seat 1 skates off to the far pipe.
// Rehearsed against Skate.Rides, Flies and Slides: the first pop 0.77 s into the film, the rail 1.4 s, its end 2.4 s, the bank 4.2 s; the second pop 5.2 s, the ledge 5.85 s, its end 7 s, the bank 8.8 s.
const t = twelfths => twelfths / 12;

export default {
  name: 'skate', storey: 10,
  seats: [
    { keys: [[-2, ''], [t(-16), 'R'], [t(4), 'RA'], [t(9), 'R'], [t(11), 'RA'], [t(12), 'R'], [t(30), 'LD'], [t(40), 'L'], [t(48), 'LU'], [t(56), 'L'], [t(57), 'LA'], [t(62), 'L'], [t(63), 'D'], [t(64), 'DA'], [t(65), 'D'], [t(68), 'L'], [t(89), ''], [t(102), 'R']] },
    { keys: [[-2, 'L'], [t(-15), 'U']] },
  ],
  set: ['Skate.TestRail=3', 'Skate.TestBack=12', 'Skate.TestSide=-0.15', 'Skate.TestElapsed=-8'],
  camera: { distance: 9.5, pitch: 28, at: [0, 0], follow: 1 },
};
