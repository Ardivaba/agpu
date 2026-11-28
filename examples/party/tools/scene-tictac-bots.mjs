// Tic tac toe's bots: how each of them picks a cell, stops a rival's row, stamps and shoves.
export default function ({ add, level }) {
  add({ name: 'tictac bots', position: [0, level(16), 0], components: [{ type: 'TictacBots' }] });
}
