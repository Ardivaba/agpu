// The alley's sound: every event of the lane's ledgers heard.
export default function ({ add, level }) {
  add({ name: 'alley sound', position: [0, level(22), 0], components: [{ type: 'AlleySound' }] });
}
