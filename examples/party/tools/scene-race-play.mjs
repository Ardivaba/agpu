// The grand prix's rules: the karts, the laps, the items and the order of the race.
export default function ({ add, level }) {
  add({ name: 'race', position: [0, level(8), 0], components: [{ type: 'Race' }] });
}
