// The war room's rules: the three kinds, their weapons and who they take.
export default function ({ add, level }) {
  add({ name: 'war', position: [0, level(6), 0], components: [{ type: 'War' }] });
}
