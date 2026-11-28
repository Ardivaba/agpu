// The arcade's rules: the balls, the flippers, the bumpers and who they hit.
export default function ({ add, level }) {
  add({ name: 'arcade', position: [0, level(5), 0], components: [{ type: 'Arcade' }] });
}
