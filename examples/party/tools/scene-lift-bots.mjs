// The lift's bots: how each of them chooses a lift, gets on and stands at its middle, shoves and keeps its place.
export default function ({ add, level }) {
  add({ name: 'lift bots', position: [0, level(17), 0], components: [{ type: 'LiftBots' }] });
}
