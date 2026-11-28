// Rock paper scissors' film: seat 0 carries rock. It walks into a rival who carries scissors: rock beats scissors, the rival is knocked away. It walks at a rival who
// carries rock too and throws as it gets there: its paper covers the rock. A third rival, scissors, comes for it: seat 0 throws twice, scissors and then rock, each
// throw a second after the last, and the hunter runs onto the rock.
// The signs are set by Hands.TestSigns (two bits a seat: rock, scissors, rock, scissors). Nobody can be beaten before 0.5 s of the film; a hand rests a second.
// The storey is seen square on: `spot` turns a place in the ring (x right, z toward the camera) into a take's.
const C = Math.SQRT1_2, t = twelfths => twelfths / 12;
const spot = (x, z) => [+(C * (x - z)).toFixed(3), +(-C * (x + z)).toFixed(3)];

export default {
  name: 'hands', storey: 24,
  seats: [
    { at: spot(-3, 0), look: spot(1, 0), keys: [[-2, ''], [t(12), 'R'], [t(20), ''], [t(36), 'D'], [t(40), 'DA'], [t(41), 'D'], [t(43), ''], [t(72), 'A'], [t(73), ''], [t(85), 'A'], [t(86), '']] },
    { at: spot(2, 0), look: spot(-1, 0), keys: [[-2, '']] },
    { at: spot(1.2, 4.2), look: spot(0, -1), keys: [[-2, '']] },
    { at: spot(-8, 3), look: spot(1, 0), keys: [[-2, ''], [t(71), 'R'], [t(90), '']] },
  ],
  set: ['Hands.TestSigns=136'],
  camera: { distance: 26, pitch: 42, at: spot(0, 0.5), follow: 0 },
};
