// Rock paper scissors' bots: whom each of them runs from, whom it hunts, and when it throws.
export default function ({ add, level }) {
  add({ name: 'hands bots', position: [0, level(24), 0], components: [{ type: 'HandsBots' }] });
}
