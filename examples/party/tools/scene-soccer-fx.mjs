// The effects of the pitch: SoccerFx (the marks on the turf: each ball's ring, pennant and the chevrons ahead of it, a falling ball's shadow and ring, each goal's line and box, the red a ball in reach of a goal lights, the kick's reach; and what bursts: a kick's star and clods, the boards' dust, a post's flash, a goal's blast and confetti, an own goal's dust and circling stars).
const STOREY = 14;

export default function ({ add, level }) {
  add({ name: 'soccer effects', position: [0, level(STOREY), 0], components: [{ type: 'SoccerFx' }] });
}
