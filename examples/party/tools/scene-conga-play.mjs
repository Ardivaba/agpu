// The conga: its rules (the guests, the lines, the cuts) and the guests' bodies.
export default function ({ add, level }) {
  add({ name: 'conga', position: [0, level(23), 0], components: [{ type: 'Conga' }] });
  add({ name: 'conga guests', position: [0, level(23), 0], components: [{ type: 'CongaGuests' }] });
}
