// The alley's bots: where each of them walks, when it jumps a ball and whom it kicks one at.
export default function ({ add, level }) {
  add({ name: 'alley bots', position: [0, level(22), 0], components: [{ type: 'AlleyBots' }] });
}
