// The skyline's bots: how each of them races for a piece, plays chicken, carries home and hunts.
export default function ({ add, level }) {
  add({ name: 'sky bots', position: [0, level(7), 0], components: [{ type: 'SkyBots' }] });
}
