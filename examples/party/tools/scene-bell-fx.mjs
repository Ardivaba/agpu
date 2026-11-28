// The effects of the bell: BellFx (the marks on the planks: the circle a winding seat stands in, out to exactly where its ring would reach, and the thin ring of the full's reach; the shock ring of one let go and the streaks of those it throws; the flash, the X and the shards of one that is broken, and the breaker's burst; the arc every seat stands in, whole when it may wind; the bright line along the floor's edge, the ring of planks that drops next reddening through its warning, the red arc of a seat by the edge; the burst and the streak of one that goes over, the line and the crown of whoever put it over; the lines and the red ring for whoever plays; and over the winner the column of light and the stars).
const STOREY = 18;

export default function ({ add, level }) {
  add({ name: 'bell effects', position: [0, level(STOREY), 0], components: [{ type: 'BellFx' }] });
}
