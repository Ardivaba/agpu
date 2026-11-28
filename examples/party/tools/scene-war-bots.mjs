// The war room's bots: how each of them reads the shots, picks its kind and fights as it.
export default function ({ add, level }) {
  add({ name: 'war bots', position: [0, level(6), 0], components: [{ type: 'WarBots' }] });
}
