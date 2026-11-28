// The effects of the alley: AlleyFx (the marks on the lane: every seat's ring and shadow, which stay on the lane and shrink while it is in the air and open once it is over a ball; the wider turning ring and the wedge over a seat somebody plays; the white ring and outline of a pin nothing can knock down; the ring that closes on a waiting ball; the band a rolling ball will sweep, round the rails, in the colour of the seat that kicked it; the red ring that closes on a seat a ball will reach, white while a jump would clear it; the reticle on the seat a ball is bowled at; the star and arrow of a kick; the burst of a knock with the line from the seat that is credited; the rings of a near miss and of a ball jumped; the flash on a rail; the ring that closes on a spot; the lane's lights at a strike; the winner's ring, column of light and stars).
const STOREY = 22;

export default function ({ add, level }) {
  add({ name: 'alley effects', position: [0, level(STOREY), 0], components: [{ type: 'AlleyFx' }] });
}
