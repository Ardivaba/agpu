// The office's rules: the grid of desks and pillars, the bombs and their blasts.
export default function ({ add, level }) {
  add({ name: 'office', position: [0, level(3), 0], components: [{ type: 'Office' }] });
}
