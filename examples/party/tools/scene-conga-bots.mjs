// The conga's bots: which guest each of them goes for, whose line it cuts and where, how it keeps its own.
export default function ({ add, level }) {
  add({ name: 'conga bots', position: [0, level(23), 0], components: [{ type: 'CongaBots' }] });
}
