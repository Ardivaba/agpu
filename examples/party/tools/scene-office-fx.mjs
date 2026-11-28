// The office's effects: the bombs, the blasts' fire, smoke and scorch, the paper, the warnings on the carpet, the items' tokens, the sprinklers.
export default function ({ add, level }) {
  add({ name: 'office effects', position: [0, level(3), 0], components: [{ type: 'OfficeFx' }] });
}
