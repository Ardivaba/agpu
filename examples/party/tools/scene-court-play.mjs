// The court: its rules (the balls, the swings, the lives).
export default function ({ add, level }) {
  add({ name: 'court', position: [0, level(20), 0], components: [{ type: 'Court' }] });
}
