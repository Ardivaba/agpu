// The grand prix's bots: how each of them drives its line, drifts, passes, uses its items and times the lights.
export default function ({ add, level }) {
  add({ name: 'race bots', position: [0, level(8), 0], components: [{ type: 'RaceBots' }] });
}
