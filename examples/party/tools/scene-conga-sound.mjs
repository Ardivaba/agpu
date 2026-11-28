// The conga's sound: the room, and every event of the floor's ledgers heard.
export default function ({ add, level }) {
  add({ name: 'conga sound', position: [0, level(23), 0], components: [{ type: 'CongaSound' }] });
}
