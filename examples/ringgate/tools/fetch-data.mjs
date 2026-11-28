// Regenerates the ring worlds' data in Assets/ringdata/ (committed; baked from Synty's POLYGON packs, licensed to the
// project owner; each file must stay under GitHub's 100 MB):
//
//   ring_a.bin            Ring A (Ring World's ring: meadows, lakes, pine forest, highlands, canyon, colony, crater, savanna)
//   ring_b.bin            Ring B (Ringgate's second ring: dunes, oasis, salt flats, glacier, tundra, refinery, fungal, red rock)
//   ships.bin             the starfighter, its cockpit, its joystick (and a missile): the wormhole game's meshes
//   planet.bin            the walkable planet by Gargantua (bakeplanet.js)
//   ringworld_atlas.png   the texture atlas both rings' models use
//
// They come from the `shaders` repo (a checkout next to this one by default, or the folder given):
// its Assets/shadertoy/ringgate.bin holds both rings (packed by Showcase/ringgate/combine.js), and
// Assets/shadertoy/ringworld_atlas.png the atlas. A data file is two int32s (width, height) then RGBA float32 texels;
// each block here is cut out of ringgate.bin with its own texel numbering starting at 0, 2048 texels wide.
//
//   node examples/ringgate/tools/fetch-data.mjs [path/to/shaders]
//
// To bake the rings from the Synty packs instead (needs POLYGON_SciFiWorlds, POLYGON_SciFi_City, POLYGON_Scifi_Space):
//   cd <shaders>/Showcase/ringgate
//   node ../ringworld/bakering.js ring_a.json worlds=<SciFiWorlds> city=<SciFi_City> space=<Scifi_Space>
//   node ../ringworld/bakering.js ring_b.json worlds=... city=... space=...
// and copy build/ring_a.bin, build/ring_b.bin here (the atlas comes from ring_a.json's bake: Assets/shadertoy/).
import { copyFileSync, existsSync, mkdirSync, openSync, readSync, closeSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const shaders = resolve(process.argv[2] || join(root, '..', '..', '..', 'shaders'));
const src = join(shaders, 'Assets', 'shadertoy');
const out = join(root, 'Assets', 'ringdata');
const WIDTH = 2048;

const need = (p) => { if (!existsSync(p)) { console.error(`missing ${p}\n(pass the shaders repo folder as the first argument)`); process.exit(1); } return p; };
mkdirSync(out, { recursive: true });

// ringgate.bin: texel 0 = (ring A base, ring B base, ships base, block count), texel 1 = (planet base, ...)
const gate = need(join(src, 'ringgate.bin'));
const fd = openSync(gate, 'r');
const texels = (first, count) => {
  const b = Buffer.alloc(count * 16);
  readSync(fd, b, 0, b.length, 8 + first * 16);
  return b;
};
const head = Buffer.alloc(8);
readSync(fd, head, 0, 8, 0);
const gw = head.readInt32LE(0);
if (gw !== WIDTH) throw new Error(`ringgate.bin is ${gw} wide, expected ${WIDTH}`);
const t0 = texels(0, 1);
const bases = [0, 1, 2].map((i) => Math.round(t0.readFloatLE(i * 4)));
const gh = head.readInt32LE(4);
bases.push(Math.round(texels(1, 1).readFloatLE(0)), WIDTH * gh);   // the planet, the end
for (const [k, name] of [[0, 'ring_a.bin'], [1, 'ring_b.bin'], [2, 'ships.bin'], [3, 'planet.bin']]) {
  const first = bases[k];
  const count = bases[k + 1] - first;
  const h = Math.ceil(count / WIDTH);
  const body = Buffer.alloc(WIDTH * h * 16);
  texels(first, count).copy(body);
  const hdr = Buffer.alloc(8);
  hdr.writeInt32LE(WIDTH, 0);
  hdr.writeInt32LE(h, 4);
  writeFileSync(join(out, name), Buffer.concat([hdr, body]));
  if (k >= 2) { console.log(`${name}: ${count} texels (${WIDTH}x${h}, ${(body.length / 1e6).toFixed(1)} MB)`); continue; }
  // header check: texel 2 = (circumference, width, wall height, radius)
  const L = body.readFloatLE(2 * 16), Wd = body.readFloatLE(2 * 16 + 4), R = body.readFloatLE(2 * 16 + 12);
  console.log(`${name}: ${count} texels (${WIDTH}x${h}, ${(body.length / 1e6).toFixed(1)} MB); ring ${L} m round, ${Wd} m wide, radius ${R.toFixed(1)} m`);
}
closeSync(fd);
copyFileSync(need(join(src, 'ringworld_atlas.png')), join(out, 'ringworld_atlas.png'));
console.log(`ringworld_atlas.png copied -> ${out}`);
