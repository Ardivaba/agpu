// The grand prix's film, the last lap: over the line, round the hall on its pads, a rocket out of an item box, off the ramp and over the gap, the rocket at the kart ahead, past it as it spins and over the line first.
export default {
  name: 'race', storey: 8,
  seats: [
    { keys: [[-2, 'L'], [-1.333, 'UL'], [-1.083, 'U'], [-0.167, 'UR'], [0.5, 'R'], [0.917, 'DR'], [1.333, 'D'], [2, 'DR'], [2.5, 'R'], [2.917, 'UR'], [3.333, 'U'], [4.083, 'UL'], [4.417, 'L'], [4.75, 'LD'], [5.333, 'D'], [6.25, 'LD'], [6.75, 'LA'], [6.917, 'ULA'], [7, 'UL'], [7.167, 'U'], [8.417, 'UR'], [8.833, '']] },
    { keys: [[-2, '']] },
  ],
  camera: { distance: 12, pitch: 44, at: [0, 0], follow: 1 },
  set: ['Race.TestElapsed=3', 'Race.TestAhead=60.58', 'Race.TestGap=6.6', 'Race.TestSpeed=9', 'Race.TestLaps=3', 'Race.TestAuto=1', 'Race.TestBoxAt=16.56', 'Race.TestGives=3', 'Race.TestOpen=true'],
};
