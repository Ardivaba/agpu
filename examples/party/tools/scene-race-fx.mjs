// The grand prix's effects: the rubber on the road, the sparks and flames, the shadows and rings, the gantry's lamps, the fireworks over the line.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

// the gantry's five lamps, once the hall's layout gives them (START_LAMPS: [x, height, z] each, in a row); until then they stand over the start line
const layout = fs.existsSync(fileURLToPath(new URL('./race-layout.mjs', import.meta.url))) ? await import('./race-layout.mjs') : {};
const lamps = Array.isArray(layout.START_LAMPS) && layout.START_LAMPS.length >= 2 ? layout.START_LAMPS : null;
const gantry = () => {
  const first = lamps[0], last = lamps[lamps.length - 1], across = Math.hypot(last[0] - first[0], last[2] - first[2]);
  return { LampAt: [(first[0] + last[0]) / 2, (first[1] + last[1]) / 2, (first[2] + last[2]) / 2, across / (lamps.length - 1)], LampRow: Math.atan2(last[0] - first[0], last[2] - first[2]) };
};

export default function ({ add, level }) {
  add({ name: 'race effects', position: [0, level(8), 0], components: [{ type: 'RaceFx', ...(lamps ? gantry() : {}) }] });
}
