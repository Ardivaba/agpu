// The arcade's film: walk down to your own flipper, wait for the ball to roll onto it, fire it and dart clear, and the ball
// flattens a rival up the table; then a ball comes down the middle: step out of its way; the next
// one takes the rival who walked into it, and the table is yours.
const C = Math.SQRT1_2;
/** A spot of the table (x right, z down it toward the camera) as a take writes it. */
const spot = (x, z) => [C * (x - z), -C * (x + z)];
/** The round's second at which the film opens, and the film's seconds at which the two balls are sent down the middle. */
const OPENS = 2, FIRST = 4.4, SECOND = 6.95;

export default {
  name: 'arcade', storey: 5,
  seats: [
    { at: spot(-0.4, 3.2), look: spot(0, 1), keys: [[-2, ''], [0.5, 'D'], [1.5, ''], [2.5, 'RA'], [2.75, ''], [3.42, 'L'], [4, ''], [4.83, 'R'], [5.25, ''], [6.08, 'L'], [6.5, ''], [7.42, 'R'], [7.83, ''], [8.75, 'L'], [9.08, ''], [9.33, 'T']] },
    { at: spot(3.1, 6.4), look: spot(-1, 0), keys: [[-2, ''], [0.83, 'L'], [1.42, '']] },
    { at: spot(-4.5, 2.2), look: spot(1, 0), keys: [[-2, ''], [0.92, 'R'], [1.08, ''], [1.92, 'L'], [2.08, ''], [3.92, 'R'], [4.08, ''], [5, 'L'], [5.17, ''], [6, 'R'], [6.58, 'D'], [7.42, '']] },
  ],
  set: ['Arcade.FirstBall=99', 'Arcade.TestRollX=-10.94', 'Arcade.TestRollZ=6.77', `Arcade.TestSend=${(OPENS + FIRST).toFixed(2)}`, `Arcade.TestSendAgain=${(OPENS + SECOND).toFixed(2)}`, 'Arcade.TestSendX=-0.9', 'Arcade.TestSendZ=-0.8'],
  camera: { distance: 16.5, pitch: 55, at: spot(-1.6, 8.2), follow: 0 },
};
