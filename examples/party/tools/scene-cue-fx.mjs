// The effects of the pool table: CueFx (the marks on the cloth: every seat's ring, bright when it may shoot, doubled while nothing can pot it, red on its last life, its lives as pips; the wider turning ring and the wedge over a seat somebody plays; every seat's line the way it faces to the first thing its ball would meet, the circle of that meeting and the line after, solid as far as the drawn shot would roll; the ring a drawn shot fills; a rolling ball's tail; the ring of the seat one of the table's balls is of; every pocket's potting line, the rings that creep out of it and the ring when the pockets grow; the dust of a shot, the star of a meeting, the flash on a cushion, the burst of a seat potted with the line from the seat that is credited, the gold path of a shot off a cushion or through a ball; the ring that closes on a spot; the break's shock ring; the winner's ring, column of light and stars).
const STOREY = 21;

export default function ({ add, level }) {
  add({ name: 'cue effects', position: [0, level(STOREY), 0], components: [{ type: 'CueFx' }] });
}
