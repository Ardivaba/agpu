// The lava floor's film: a long block comes down, climb it before the floor turns to lava, jump and stomp a rival off its end;
// then a second block's shadow falls on you: get out from under it, climb it when it lands, and stand highest.
// The lava floor seats everyone itself: seat 0 where Lava.TestAtX and TestAtZ say, the rivals on their own spots (6, 2.5) and
// (6, -2.5), from which they walk in as it opens (not sooner: for its first second and a half the camera is still turning square, and the keys with it).
const C = Math.SQRT1_2, N = 12;
/** A spot of the floor (x right, z toward the camera) as a take writes it. */
const spot = (x, z) => [C * (x - z), -C * (x + z)];
/** A block's corner cell (column, row from the far left), as LavaDrop's TestCell and TestThenCell take it: columns 4 to 7 are the four about the middle, row 5 the one behind it. */
const cell = (x, z) => x + z * N;
/** The round's second at which the lava floor has the film's first frame, and the film's second the second block is called. */
const OPENS = 16.4, THEN = 4.4;

export default {
  name: 'lava', storey: 12,
  seats: [
    { keys: [[-2, ''], [0.33, 'R'], [1.08, ''], [1.25, 'U'], [1.5, 'UA'], [1.67, ''], [2.33, 'A'], [3, ''], [3.67, 'R'], [3.83, ''], [4.92, 'L'], [5.58, ''], [6.83, 'R'], [7, 'RA'], [7.17, ''], [7.67, 'R'], [7.92, ''], [8.42, 'T']] },
    { keys: [[-2, ''], [-1, 'U'], [-0.42, ''], [1, 'L'], [1.67, 'LA'], [1.83, '']] },
    { keys: [[-2, ''], [-0.5, 'L'], [1, ''], [1.33, 'DA'], [1.5, ''], [2.67, 'R'], [2.83, ''], [7.75, 'R'], [7.92, '']] },
  ],
  set: ['Lava.TestAtX=-2.5', 'Lava.TestAtZ=1.2', `Lava.TestElapsed=${(OPENS - 2).toFixed(1)}`, 'LavaDrop.TestKind=0', 'LavaDrop.TestTurn=0', `LavaDrop.TestCell=${cell(4, 5)}`, 'LavaDrop.TestPace=0.1',
    `LavaDrop.TestThen=${(OPENS + THEN).toFixed(1)}`, 'LavaDrop.TestThenKind=1', 'LavaDrop.TestThenTurn=0', `LavaDrop.TestThenCell=${cell(6, 4)}`],
  camera: { distance: 15, pitch: 42, at: spot(0.6, -2.2), follow: 0 },
};
