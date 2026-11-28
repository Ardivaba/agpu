// The dirt track's bots: how each of them reads the course, picks its lane, minds its engine, lands and kicks.
export default function ({ add, level }) {
  add({ name: 'moto bots', position: [0, level(11), 0], components: [{ type: 'MotoBots' }] });
}
