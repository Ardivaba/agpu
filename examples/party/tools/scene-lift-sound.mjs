// The lifts' sound: every event of the lift's ledgers heard.
export default function ({ add, level }) {
  add({ name: 'lift sound', position: [0, level(17), 0], components: [{ type: 'LiftSound' }] });
}
