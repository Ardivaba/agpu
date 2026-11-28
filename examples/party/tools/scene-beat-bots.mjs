// The beat's bots: where each of them dances when the floor changes and whom it shoves.
export default function ({ add, level }) {
  add({ name: 'beat bots', position: [0, level(9), 0], components: [{ type: 'BeatBots' }] });
}
