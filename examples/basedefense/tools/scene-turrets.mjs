// scene-turrets.mjs — the sentry guns' bodies: twelve of them lie hidden in the scene (a crate and a gun each) and
// TurretPart brings each to the deck its sentry is built on.
export default function ({ place, add }) {
  for (let i = 0; i < 12; i++) {
    place('crate_a', 0, 0, 0, { y: -90, scale: 1.25, components: [{ type: 'TurretPart', Index: i, Offset: [0, 0, 0], Size: 1.25 }] });
    place('gun', 0, 0, 0, { y: -90, scale: 1.75, components: [{ type: 'TurretPart', Index: i, Offset: [0, 1.03, 0], Aims: true, Size: 1.75 }] });
  }
  add({ name: 'turrets', position: [0, 0, 0], components: [{ type: 'Turrets' }] });
  add({ name: 'prestige', position: [0, 0, 0], components: [{ type: 'Prestige' }] });
  add({ name: 'cards', position: [0, 0, 0], components: [{ type: 'Cards' }] });
}
