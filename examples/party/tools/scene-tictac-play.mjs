// Tic tac toe: its rules (the board that grows, the shapes, the rows).
export default function ({ add, level }) {
  add({ name: 'tictac', position: [0, level(16), 0], components: [{ type: 'Tictac' }] });
}
