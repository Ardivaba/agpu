// The effects of the conga: CongaFx (the marks on the dance floor: every line's rope in its seat's colour from the seat through every guest in order; every seat's ring, the wider turning ring and the wedge of a seat somebody plays; the number of guests over every seat, the floor's only scoreboard; the crown and the ring of gold dashes of the seat that leads; the soft white ring of a guest who dances alone and the closed ring of one that cannot be taken; the slash, the rings and the "+N" and "-N" of a cut; the pop of a guest joining and the ring that closes on one coming onto the floor; the edge that beats red in the last seconds; the winner's rope lit from head to tail; the floor's pools of light, the trail of a dash and the confetti of a big cut).
const STOREY = 23;

export default function ({ add, level }) {
  add({ name: 'conga effects', position: [0, level(STOREY), 0], components: [{ type: 'CongaFx' }] });
}
