// The nets of the pitch: SoccerNet (a cloth of string in every seat's goal, simulated, pushed out by the balls and drawn after the lamps; its shade on the turf).
const STOREY = 14;

export default function ({ add, level }) {
  add({ name: 'soccer nets', position: [0, level(STOREY), 0], components: [{ type: 'SoccerNet' }] });
}
