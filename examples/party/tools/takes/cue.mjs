// Eight ball's film: seat 0 faces a rival who lies between it and the corner pocket, holds the action to draw back and lets go: it shoots itself across the table,
// stops dead where the rival stood, and the rival rolls into the pocket and is potted. The rival comes back on its spot. Seat 0 turns and taps itself away from the pocket.
// The table has none of its own balls here (Cue.TestBare). The storey is seen square on: `spot` turns a place on the table (x right, z toward the camera) into a take's.
const C = Math.SQRT1_2, t = twelfths => twelfths / 12;
const spot = (x, z) => [+(C * (x - z)).toFixed(3), +(-C * (x + z)).toFixed(3)];

export default {
  name: 'cue', storey: 21,
  seats: [
    { at: spot(3.93, -1.57), look: spot(1, 1), keys: [[-2, ''], [t(8), 'RD'], [t(14), 'RDA'], [t(22), 'RD'], [t(24), ''], [t(44), 'U'], [t(54), 'UA'], [t(57), 'U'], [t(59), '']] },
    { at: spot(8.88, 3.38), look: spot(-1, 0), keys: [[-2, '']] },
    { at: spot(-7, -3), look: spot(1, 0), keys: [[-2, '']] },
  ],
  set: ['Cue.TestBare=true'],
  camera: { distance: 30, pitch: 42, at: spot(0, 0), follow: 0 },
};
