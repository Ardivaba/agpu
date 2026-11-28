// The court's sound: every event of the court's ledgers heard.
export default function ({ add, level }) {
  add({ name: 'court sound', position: [0, level(20), 0], components: [{ type: 'CourtSound' }] });
}
