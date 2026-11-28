// Eight ball: its rules (the shots, the table's balls, the pockets, the lives).
export default function ({ add, level }) {
  add({ name: 'cue', position: [0, level(21), 0], components: [{ type: 'Cue' }] });
}
