// The diner's bots: how each of them fetches, drags, hoards, pries and shoves for its burger.
export default function ({ add, level }) {
  add({ name: 'diner bots', position: [0, level(13), 0], components: [{ type: 'DinerBots' }] });
}
