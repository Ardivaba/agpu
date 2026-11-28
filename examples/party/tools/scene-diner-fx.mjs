// The effects of the diner: DinerFx (the marks on the floor: a falling layer's shadow and ring, each plate's ring and the five layers of its burger, the pry's ring; and what is in the air: the hoop of the next layer, the pry's dial, the arrow and column over a plate one layer from whole, the crumbs, stars and confetti).
const STOREY = 13;

export default function ({ add, level }) {
  add({ name: 'diner effects', position: [0, level(STOREY), 0], components: [{ type: 'DinerFx' }] });
}
