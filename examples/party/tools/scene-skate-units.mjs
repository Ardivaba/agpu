// scene-skate-units.mjs — the skatepark's boards: a skateboard for every seat, Synty's own (Palm City's and the four
// of Shops, so that neighbours ride different decks), its deck one entity and each of its four wheels another, so
// that they turn. Code/SkateUnit.gs puts each where Code/Skate.gs has its seat and paints the deck and the wheels in
// the seat's colour. A board is drawn LONG metres long: the bodies are larger than life, and so are their boards.
// SkateDeck.Tops (Code/SkateUnit.gs) is how high each seat's deck is under its feet: the build says so if a model
// changes it.
import fs from 'node:fs';
import path from 'node:path';
import { readGlb, readAccessor } from '../../island-gs/tools/ragdoll-lib.mjs';

const BOARDS = { palm: 'palm:SM_Prop_Skateboard_01', shop_1: 'shops:SM_Prop_Sport_Skateboard_01', shop_2: 'shops:SM_Prop_Sport_Skateboard_02', shop_3: 'shops:SM_Prop_Sport_Skateboard_03', shop_4: 'shops:SM_Prop_Sport_Skateboard_04' };
const WHEELS = { palm: ['FL', 'FR', 'RL', 'RR'], shop_1: ['01', '02', '03', '04'], shop_2: ['01', '02', '03', '04'], shop_3: ['01', '02', '03', '04'], shop_4: ['01', '02', '03', '04'] };
const LONG = { palm: 1.12, shop_1: 1.06, shop_2: 1.04, shop_3: 1.2, shop_4: 1.2 };
/** Which board each seat rides. */
export const RIDES = ['palm', 'shop_1', 'shop_3', 'shop_2', 'shop_4', 'shop_1', 'palm', 'shop_3'];
export const DECK = 0, WHEEL = 1;

export const assets = Object.fromEntries(Object.entries(BOARDS).flatMap(([board, model]) => [
  [`su_deck_${board}`, [model, { drop: 'Wheel' }]],
  ...WHEELS[board].map((wheel, n) => [`su_wheel_${board}_${n + 1}`, [model, { keep: 'Wheel_' + wheel + '$' }]]),
]));

/** The top of a deck where the feet stand: the highest of its triangles over its middle, in the model's metres. */
function deckTop(file, asset) {
  const glb = readGlb(file), x = (asset.min[0] + asset.max[0]) / 2, z = (asset.min[2] + asset.max[2]) / 2;
  let top = -Infinity;
  for (const mesh of glb.json.meshes) for (const prim of mesh.primitives) {
    const at = readAccessor(glb, prim.attributes.POSITION).array, index = readAccessor(glb, prim.indices).array;
    for (let i = 0; i < index.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map(n => index[i + n] * 3), area = (at[b] - at[a]) * (at[c + 2] - at[a + 2]) - (at[b + 2] - at[a + 2]) * (at[c] - at[a]);
      if (Math.abs(area) < 1e-9) continue;
      const u = ((at[b] - x) * (at[c + 2] - z) - (at[b + 2] - z) * (at[c] - x)) / area, v = ((at[c] - x) * (at[a + 2] - z) - (at[c + 2] - z) * (at[a] - x)) / area, w = 1 - u - v;
      if (u >= 0 && v >= 0 && w >= 0) top = Math.max(top, u * at[a + 1] + v * at[b + 1] + w * at[c + 1]);
    }
  }
  return top;
}

export default function ({ scene, add, place, catalog, level, root }) {
  const hidden = level(10) - 80, tops = [];
  for (let seat = 0; seat < RIDES.length; seat++) {
    const board = RIDES[seat], deck = catalog[`su_deck_${board}`];
    if (!deck) { console.log(`build: no skateboard ${board}, seat ${seat} rides nothing`); tops.push(0); continue; }
    const size = +(LONG[board] / (deck.max[2] - deck.min[2])).toFixed(5), top = +(deckTop(path.join(root, deck.parts[0].glb), deck) * size).toFixed(3);
    tops.push(top);
    const piece = (key, part, base, radius) => {
      const asset = place(key, 0, 0, 0, { y: hidden, scale: 0.004, shadows: part === DECK });
      if (!asset) return;
      for (const e of scene.entities.slice(-asset.parts.length))
        e.components = [{ type: 'SkateUnit', Seat: seat, Part: part, Size: size, Base: base.map(v => +v.toFixed(4)), Tall: top, Radius: +radius.toFixed(4) }];
    };
    piece(`su_deck_${board}`, DECK, [0, 0, 0], 0);
    for (let n = 1; n <= 4; n++) {
      const wheel = catalog[`su_wheel_${board}_${n}`];
      if (wheel) piece(`su_wheel_${board}_${n}`, WHEEL, wheel.min.map((v, c) => (v + wheel.max[c]) / 2), (wheel.max[1] - wheel.min[1]) / 2 * size);
    }
  }
  const code = path.join(root, 'Code/SkateUnit.gs'), written = fs.existsSync(code) ? /Tops = \{([^}]*)\}/.exec(fs.readFileSync(code, 'utf8')) : null;
  const wanted = tops.map(t => t + 'f').join(', ');
  if (written && written[1].trim() !== wanted) console.log(`build: SkateDeck.Tops in Code/SkateUnit.gs should be { ${wanted} }`);
}
