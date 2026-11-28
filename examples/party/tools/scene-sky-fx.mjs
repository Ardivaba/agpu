// The skyline's effects: the shadows and rings, the cables, the cargo's beacons, the pads, the warnings, the crashes and their scorches.
import { SPIRE_HEIGHTS } from './sky-layout.mjs';

export default function ({ add, level }) {
  add({ name: 'sky effects', position: [0, level(7), 0], components: [{ type: 'SkyFx', SpireTops: SPIRE_HEIGHTS.slice(0, 4), SpireTop: SPIRE_HEIGHTS[4] }] });
}
