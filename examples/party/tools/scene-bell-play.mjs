// The bell: its rules (the rings wound and let go, the planks that drop, the edge).
export default function ({ add, level }) {
  add({ name: 'bell', position: [0, level(18), 0], components: [{ type: 'Bell' }] });
}
