// Lights Out's rules: who is it, the lamps, the racks' walls.
export default function ({ add, level }) {
  add({ name: 'dark', position: [0, level(4), 0], components: [{ type: 'Dark' }] });
}
