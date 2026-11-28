// Tic tac toe's film: seat 0 has two in a row and stamps a third, walks on and stamps a fourth. A rival steps onto one of its shapes and holds to take it: the dial fills. Seat 0 steps
// up beside the rival and presses: the swap breaks and the rival is stunned. Seat 0 walks to the end of its row and stamps the fifth.
// Seat 0 starts with two shapes down and the rival with one (Tictac.TestRow), on a board open two cells out (TestOpen); the round goes on after the five (TestStay). The row runs down and
// to the right in the picture, a cell every 1.41 across and 1.41 toward the camera.
const t = twelfths => twelfths / 12;

export default {
  name: 'tictac', storey: 16,
  seats: [
    { at: [2.83, -2.83], look: [1, -1], keys: [[-2, ''], [t(7), 'A'], [t(8), ''], [t(30), 'RD'], [t(34), ''], [t(38), 'A'], [t(39), ''], [t(62), 'LU'], [t(64), ''], [t(66), 'A'], [t(67), ''], [t(70), 'RD'], [t(76), ''], [t(79), 'A'], [t(80), '']] },
    { at: [0.71, -4.95], look: [1, 1], keys: [[-2, ''], [t(40), 'RU'], [t(46), ''], [t(47), 'A'], [t(70), '']] },
  ],
  set: ['Tictac.TestRow=2', 'Tictac.TestOpen=2', 'Tictac.TestStay=true'],
  camera: { distance: 15, pitch: 42, at: [3.5, -3.5], follow: 0.4 },
};
