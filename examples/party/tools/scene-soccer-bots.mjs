// The pitch's bots: how each of them keeps its goal, goes for a ball, picks a goal to shoot at and shoves.
export default function ({ add, level }) {
  add({ name: 'soccer bots', position: [0, level(14), 0], components: [{ type: 'SoccerBots' }] });
}
