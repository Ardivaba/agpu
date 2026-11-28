// The pitch: its rules (the balls, the goals, the points).
export default function ({ add, level }) {
  add({ name: 'soccer', position: [0, level(14), 0], components: [{ type: 'Soccer' }] });
}
