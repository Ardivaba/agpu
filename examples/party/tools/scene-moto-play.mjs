// The dirt track's rules: the bikes, the course scrolling by, the kicks and the crashes.
export default function ({ add, level }) {
  add({ name: 'moto', position: [0, level(11), 0], components: [{ type: 'Moto' }] });
}
