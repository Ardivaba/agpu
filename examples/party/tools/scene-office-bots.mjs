// The office's bots: where each of them goes among the desks and when it lays a bomb.
export default function ({ add, level }) {
  add({ name: 'office bots', position: [0, level(3), 0], components: [{ type: 'OfficeBots' }] });
}
