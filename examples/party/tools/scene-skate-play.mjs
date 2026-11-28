// The skatepark's rules: the skaters, their tricks and combos, the spot and the score.
export default function ({ add, level }) {
  add({ name: 'skate', position: [0, level(10), 0], components: [{ type: 'Skate' }] });
}
