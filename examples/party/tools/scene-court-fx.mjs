// The effects of the court: CourtFx (the marks on the floor: every flying ball's line ahead of it, round the walls it will bounce off, with a dot every tenth of a second of flight; its shadow in a ring and a tail that is longer and whiter the faster it flies; the ring that closes on a seat a ball is coming for, white when a press connects and gold in the smash's sliver; the arc of a live swing and the dull dashes after one that met nothing; every seat's ring and its lives as pips; the flash where a ball is hit, the shock ring of a smash, the burst where a seat is struck; the ring that closes on a ball before its serve; the flash where a ball meets a wall; the floor's edge warming with the fastest ball; the winner's ring, column of light and stars).
const STOREY = 20;

export default function ({ add, level }) {
  add({ name: 'court effects', position: [0, level(STOREY), 0], components: [{ type: 'CourtFx' }] });
}
