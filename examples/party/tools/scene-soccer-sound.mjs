// The pitch's sound: every event of the pitch's ledgers heard, the referee's whistles, and the stands' voice.
export default function ({ add, level }) {
  add({ name: 'soccer sound', position: [0, level(14), 0], components: [{ type: 'SoccerSound' }] });
}
