// The alley: its rules (the balls, the pins, the jumps, the lives).
export default function ({ add, level }) {
  add({ name: 'alley', position: [0, level(22), 0], components: [{ type: 'Alley' }] });
}
