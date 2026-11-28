// The pitch's film: seat 0 walks a ball across the middle, swings round behind it on the line to the goal on the near right and dashes through it: the net has it. Back to its own goal on the
// near left, where a rival comes up behind the other ball and dashes it at seat 0's goal: seat 0 stands in its way, runs round the loose ball and dashes through it the length of the near side
// into the same net.
// The first ball lies left of the middle and the second where the rival strikes it (Soccer.TestBallX/Z, TestBall2X/Z). Rehearsed against Party.Step and Soccer.Rolls: seat 0's first dash 1.8 s
// into the film, the goal 2.5 s, the rival's dash 6.7 s, the ball on seat 0 7.1 s, seat 0's second dash 7.9 s, the second goal 8.7 s.
const t = twelfths => twelfths / 12;

export default {
  name: 'soccer', storey: 14,
  seats: [
    { at: [-5.7, -1], look: [1, 0], keys: [[-2, ''], [t(9), 'R'], [t(14), 'RU'], [t(20), 'R'], [t(21), 'RDA'], [t(22), 'RD'], [t(25), ''], [t(44), 'LD'], [t(60), 'L'], [t(63), ''], [t(87), 'U'], [t(93), 'R'], [t(95), 'RA'], [t(96), 'R'], [t(111), '']] },
    { at: [3.627, 0.615], look: [-1, -1], keys: [[-2, ''], [t(66), 'LD'], [t(72), ''], [t(80), 'LDA'], [t(81), 'LD'], [t(83), ''], [t(85), 'RU'], [t(91), '']] },
    { at: [8.27, -3.75], look: [-1, 1], keys: [[-2, '']] },
  ],
  set: ['Soccer.TestBallX=-2.4749', 'Soccer.TestBallZ=3.8891', 'Soccer.TestBall2X=2.13', 'Soccer.TestBall2Z=2.95'],
  camera: { distance: 17, pitch: 42, at: [4, -7], follow: 0.6 },
};
