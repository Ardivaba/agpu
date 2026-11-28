// The board's sound: every event of the tic tac toe's ledgers heard.
export default function ({ add, level }) {
  add({ name: 'tictac sound', position: [0, level(16), 0], components: [{ type: 'TictacSound' }] });
}
