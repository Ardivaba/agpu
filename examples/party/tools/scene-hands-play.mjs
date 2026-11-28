// Rock paper scissors: its rules (the signs, the throws, the meetings, the ring that closes).
export default function ({ add, level }) {
  add({ name: 'hands', position: [0, level(24), 0], components: [{ type: 'Hands' }] });
}
