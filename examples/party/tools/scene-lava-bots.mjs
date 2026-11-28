// The lava floor's bots: how each of them steps out from under a block, climbs ahead of the lava and stomps its rivals off the pile.
export default function ({ add, level }) {
  add({ name: 'lava bots', position: [0, level(12), 0], components: [{ type: 'LavaBots' }] });
}
