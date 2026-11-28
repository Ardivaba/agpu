// Lights Out's light: the dark, the carried lamps and their shadows, the beams, the surge, the racks' status lights, a tag's flash.
export default function ({ add, level }) {
  add({ name: 'dark effects', position: [0, level(4), 0], components: [{ type: 'DarkFx' }] });
}
