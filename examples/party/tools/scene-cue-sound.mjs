// Eight ball's sound: every event of the table's ledgers heard.
export default function ({ add, level }) {
  add({ name: 'cue sound', position: [0, level(21), 0], components: [{ type: 'CueSound' }] });
}
