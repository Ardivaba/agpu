// The skyline's rules: the helicopters, the cargo and who brought what home.
export default function ({ add, level }) {
  add({ name: 'sky', position: [0, level(7), 0], components: [{ type: 'Sky' }] });
}
