// The floor that is lava: its rules (the players, the lava) and its dropper (the blocks and the pile).
export default function ({ add, level }) {
  add({ name: 'lava', position: [0, level(12), 0], components: [{ type: 'Lava' }] });
  add({ name: 'lava drop', position: [0, level(12), 0], components: [{ type: 'LavaDrop' }] });
}
