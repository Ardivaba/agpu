// The roof's rule: the lobby's countdown on the hatch. The hatch itself (the four plates in the middle of the dance
// floor, Roof.HatchHalf wide each way) is laid by scene-roof.mjs.
export default function ({ add, level }) {
  add({ name: 'roof rule', position: [0, level(0), 0], components: [{ type: 'Roof' }] });
}
