// The arcade's bots: how each of them reads the balls, where it stands and when it fires its flipper.
export default function ({ add, level }) {
  add({ name: 'arcade bots', position: [0, level(5), 0], components: [{ type: 'ArcadeBots' }] });
}
