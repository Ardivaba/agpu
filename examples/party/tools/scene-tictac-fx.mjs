// The effects of tic tac toe: TictacFx (the marks on the board: every seat's shape on its cells, the ghost of the shape under whoever plays, each seat's arc of stamp charge, the lines through the rows, the blink of a row of four and the cell it needs, the wash of a cell that opens; and over the row that won: the columns of light, the stars and the confetti).
const STOREY = 16;

export default function ({ add, level }) {
  add({ name: 'tictac effects', position: [0, level(STOREY), 0], components: [{ type: 'TictacFx' }] });
}
