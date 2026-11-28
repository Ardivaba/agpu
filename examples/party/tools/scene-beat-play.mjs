// The beat's rules: the dance floor's tiles, the song's beat and who is still dancing.
export default function ({ add, level }) {
  add({ name: 'beat', position: [0, level(9), 0], components: [{ type: 'Beat' }] });
}
