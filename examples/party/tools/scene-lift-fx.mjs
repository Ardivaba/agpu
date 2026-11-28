// The effects of the lift: LiftFx (the marks on the lobby's floor and the platforms: every platform's outline and its places, a place a seat it takes; a called lift's countdown, the rings of its places running down and the fuse of pips before it; an open platform's wash, the seats on it in their places, the bar along its front that runs down to the shut; the red and white of one that is over full; the cage of one that has shut; the ring every seat still in stands in; the line that leads whoever plays to a lift; the holes that open under the seats put out; the chevrons out of the ridden lifts; and over the winner the column of light and the stars).
const STOREY = 17;

export default function ({ add, level }) {
  add({ name: 'lift effects', position: [0, level(STOREY), 0], components: [{ type: 'LiftFx' }] });
}
