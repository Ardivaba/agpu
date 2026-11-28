// The bell's bots: where each of them stands, when it winds a ring up and lets it go, and whether it runs at a winder or out of its circle.
export default function ({ add, level }) {
  add({ name: 'bell bots', position: [0, level(18), 0], components: [{ type: 'BellBots' }] });
}
