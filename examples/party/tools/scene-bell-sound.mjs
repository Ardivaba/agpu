// The bell's sound: every event of the bell's ledgers heard.
export default function ({ add, level }) {
  add({ name: 'bell sound', position: [0, level(18), 0], components: [{ type: 'BellSound' }] });
}
