// The lift: its rules (the laps, the cars and their doors, the spots).
export default function ({ add, level }) {
  add({ name: 'lift', position: [0, level(17), 0], components: [{ type: 'Lift' }] });
}
