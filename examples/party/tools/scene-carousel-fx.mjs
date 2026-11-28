// The effects of the carousel: CarouselFx (the marks on the deck: under every arm its lane, as wide as the arm touches, a bar's amber and a gate's red wall with its gap open between green posts, the posts and arrows of where a moving gap goes, the dashes of an arm that cannot touch yet filling in from the post; the shadow and ring under a seat in the air, the ring where it lands, the burst and ring of a squashed seat in the colour of whoever squashed it; the flash and streak where a seat is put out; the red band on the deck's outer metre, redder the faster it turns, and the rings that race out when the deck is told to be faster; the winner's ring, column of light and stars).
const STOREY = 19;

export default function ({ add, level }) {
  add({ name: 'carousel effects', position: [0, level(STOREY), 0], components: [{ type: 'CarouselFx' }] });
}
