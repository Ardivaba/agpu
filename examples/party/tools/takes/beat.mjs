// The beat's film: run onto the lit tiles before the beat drops the rest; the floor changes, so cross to the next ones; shove a
// rival away from them for the beat to take; then step across right on the beat, twice, and dance alone.
const C = Math.SQRT1_2, N = 6;
/** A spot of the dance floor (x right, z toward the camera) as a take writes it. */
const spot = (x, z) => [C * (x - z), -C * (x + z)];
/** Tiles (column, row from the far left) as Beat's TestLit and TestTurn take them: the low and the high half. */
const lit = tiles => { const bits = [0, 0]; for (const [x, z] of tiles) { const i = x + z * N; bits[i < 18 ? 0 : 1] |= 1 << (i % 18); } return bits; };
const left = lit([[1, 3], [2, 3], [1, 4], [2, 4]]), right = lit([[3, 3], [4, 3], [3, 4], [4, 4]]);

export default {
  name: 'beat', storey: 9,
  seats: [
    { at: spot(-2.4, -3), look: spot(0, 1), keys: [[-2, ''], [0.25, 'D'], [1.17, ''], [1.92, 'L'], [2, ''], [2.5, 'R'], [3.17, ''], [3.83, 'R'], [3.92, ''], [4.58, 'RA'], [4.75, 'L'], [5.5, ''], [6, 'L'], [6.08, ''], [6.83, 'R'], [7.33, ''], [8.75, 'L'], [9.25, ''], [9.58, 'T']] },
    { at: spot(-0.9, 2.8), look: spot(0, 1), keys: [[-2, ''], [0.5, 'U'], [0.58, ''], [1, 'D'], [1.08, ''], [2.17, 'R'], [2.83, ''], [3.58, 'D'], [3.67, ''], [4.08, 'U'], [4.17, '']] },
    { at: spot(-4.6, -2.6), look: spot(0, 1), keys: [[-2, ''], [1.5, 'D'], [2, '']] },
  ],
  set: [`Beat.TestLitLow=${left[0]}`, `Beat.TestLitHigh=${left[1]}`, `Beat.TestTurnLow=${right[0]}`, `Beat.TestTurnHigh=${right[1]}`, 'Beat.TestKind=4', 'Beat.TestStill=true'],
  camera: { distance: 14, pitch: 50, at: spot(0.9, 2.6), follow: 0.3 },
};
