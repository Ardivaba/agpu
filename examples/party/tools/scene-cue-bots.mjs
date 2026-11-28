// Eight ball's bots: the shot each of them picks, how it aims and draws it, when it taps itself somewhere safer.
export default function ({ add, level }) {
  add({ name: 'cue bots', position: [0, level(21), 0], components: [{ type: 'CueBots' }] });
}
