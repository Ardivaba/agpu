// The carousel: its rules (the deck's turn, the arms, the jumps, the rim).
export default function ({ add, level }) {
  add({ name: 'carousel', position: [0, level(19), 0], components: [{ type: 'Carousel' }] });
}
