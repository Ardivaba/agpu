// The effects of rock paper scissors: HandsFx (the marks on the floor: every seat's ring and, on a plate in front of it, its sign as a hand; the wider turning ring, the wedge and the pointers of a seat somebody plays; round every other seat the band of what it is to a played seat: red spikes round one that beats it, a green target round one it beats, pale dashes round an equal sign; the amber arc of a hand that rests and the flip of a throw; the plate, the streak and the ring of a beating, the cross of a tie, the dashes of a seat that cannot be touched; the ring's bright edge and the dark floor outside it; the white rings until the round opens; the sparks, the dust, the flash and the trail of a hunt).
const STOREY = 24;

export default function ({ add, level }) {
  add({ name: 'hands effects', position: [0, level(STOREY), 0], components: [{ type: 'HandsFx' }] });
}
