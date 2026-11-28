// The war room's effects: the shots and their smoke, where each will land, the blasts and their craters, the locks, the changes.
export default function ({ add, level }) {
  add({ name: 'war effects', position: [0, level(6), 0], components: [{ type: 'WarFx' }] });
}
