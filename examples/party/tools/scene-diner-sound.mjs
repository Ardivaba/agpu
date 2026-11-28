// The diner's sound: every event of the diner's ledgers heard, and its four voices (the scrape, the strain, the alarm, the kitchen).
export default function ({ add, level }) {
  add({ name: 'diner sound', position: [0, level(13), 0], components: [{ type: 'DinerSound' }] });
}
