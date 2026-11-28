// The carousel's sound: every event of the carousel's ledgers heard.
export default function ({ add, level }) {
  add({ name: 'carousel sound', position: [0, level(19), 0], components: [{ type: 'CarouselSound' }] });
}
