// The skatepark's bots: how each of them picks its lines, pops, flips, spins, grinds and keeps out of the others' way.
export default function ({ add, level }) {
  add({ name: 'skate bots', position: [0, level(10), 0], components: [{ type: 'SkateBots' }] });
}
