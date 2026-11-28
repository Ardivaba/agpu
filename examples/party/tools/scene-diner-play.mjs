// The diner: its rules (the layers, the plates, who holds what).
export default function ({ add, level }) {
  add({ name: 'diner', position: [0, level(13), 0], components: [{ type: 'Diner' }] });
}
