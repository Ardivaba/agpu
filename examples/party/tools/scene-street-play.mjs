// The street's show: the confetti, the fireworks, the searchlights, the landings' marks and the finale's sound cues.
export default function ({ add, level }) {
  add({ name: 'street show', position: [0, level(25), 0], components: [{ type: 'Street' }] });
}
