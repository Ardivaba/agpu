// Lights Out's bots: what each of them has seen, where it hides and whom it runs down.
export default function ({ add, level }) {
  add({ name: 'dark bots', position: [0, level(4), 0], components: [{ type: 'DarkBots' }] });
}
