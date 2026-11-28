// Rock paper scissors' sound: every event of the floor's ledgers heard, each sign in its own material.
export default function ({ add, level }) {
  add({ name: 'hands sound', position: [0, level(24), 0], components: [{ type: 'HandsSound' }] });
}
