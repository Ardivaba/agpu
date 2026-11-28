// The court's bots: when each of them swings, whom it aims at, when it steps out of a ball's line and where it stands.
export default function ({ add, level }) {
  add({ name: 'court bots', position: [0, level(20), 0], components: [{ type: 'CourtBots' }] });
}
