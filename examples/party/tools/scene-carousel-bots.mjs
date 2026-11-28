// The carousel's bots: when each of them jumps a bar, walks to a gate's gap, where it stands and whom it comes down on.
export default function ({ add, level }) {
  add({ name: 'carousel bots', position: [0, level(19), 0], components: [{ type: 'CarouselBots' }] });
}
