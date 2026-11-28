// scene-beat.mjs — storey 9, the beat: a nightclub. The play square is the dance floor, tools/beat-table.mjs's tiles:
// each a light box with a glass top on a steel frame (one mesh, a BeatPiece that drops it into the pit and brings it
// back), over a pit of girders in chunks of two tiles by two with the plant glowing at its bottom, a steel rim round
// it. The wings are a step up: the stage on the far one (the booth, the DJ, the LED wall behind, speaker stacks, the
// subwoofers before it, truss totems, cages), the bar, a roped booth, the lounge and the coat check along the side
// one, a crowd of cut-outs behind its railing. A truss rig hangs 13 m over the far half of the floor with the mirror
// ball under it. tools/beat-layout.mjs says where everything is and why (what the play camera sees); the painted
// sheets are tools/beat-art.mjs's. The dressing is baked into a few meshes; only the tiles, the pit, the rim, the
// crowd and the ball are things of their own.
import fs from 'node:fs';
import path from 'node:path';
import { HALF, MID, SIDE } from './scene-building.mjs';
import { mergeGlb, quad, readGlb } from './merge-glb.mjs';
import { N, TILE } from './beat-table.mjs';
import { STOREY, FLOOR, BACK, MAGENTA, CYAN, VIOLET, tileAt, TILE_BODY, TILE_MATERIAL, DROP, PIT, RIM, DECK, STAGE, BOOTH, DJ, CAGES, SCREEN, DISCO_BALL, RIG, TOTEMS, SPOTS, LASERS, STROBES, STACKS, SUBS, SPEAKERS, BAR, RAILING, LAMPS,
  SIGNS, POSTER, POSTERS, ART, stamp, seen } from './beat-layout.mjs';

export { TILE_BODY, TILE_MATERIAL, DROP, PIT, STAGE, SCREEN, DISCO_BALL, RIG, SPOTS, LASERS, STROBES, SPEAKERS, LAMPS, seen };

const club = { polygonclub_mat_01_a: { tex: 'polygonclub_texture_01_a', emission: 'polygonclub_emissive_01_a' } };
const lit = (name, glow = 2) => ['night:' + name, { slots: club, glow: [glow, glow, glow] }];
const plain = name => 'night:' + name;
const many = (key, maker, stem, list) => Object.fromEntries(list.map(n => [`${key}_${n}`, maker(`${stem}_0${n}`)]));
// (the roof's own nightclub models are used here too, by the roof's keys: tools/scene-roof.mjs)
export const assets = {
  bt_stage_frame: plain('SM_Prop_Stage_Frame_02'), bt_stage_spot: lit('SM_Prop_Light_Stage_Spot_02', 4), bt_laser: lit('SM_Prop_Light_Stage_05', 4), bt_strobe: lit('SM_Prop_Light_Stage_01', 4), bt_sub: 'shops:SM_Prop_Music_Subwoofer_01',
  bt_cage: lit('SM_Prop_Dancing_Cage_01'), bt_headset: plain('SM_Prop_Headset_01'), bt_mic_stand: plain('SM_Prop_Microphone_Stand_01'),
  bt_railing: plain('SM_Prop_Railing_01'), ...many('bt_coat', plain, 'SM_Prop_Coat', [2, 3]), bt_curtain_closed: plain('SM_Bld_Curtain_Closed_01'), bt_curtain_open: plain('SM_Bld_Curtain_Open_01'),
  bt_desk: plain('SM_Prop_Desk_01'), bt_register: plain('SM_Prop_Cash_Register_01'), bt_mirror: plain('SM_Prop_Mirror_Large_01'), bt_table_low: plain('SM_Prop_Table_08'), bt_table_high: plain('SM_Prop_Table_03'),
  bt_rug: plain('SM_Prop_Rug_02'), bt_stanchion_silver: plain('SM_Prop_Stanchion_Silver_01'), bt_stanchion_tape: plain('SM_Prop_Stanchions_Tape_01'), ...many('bt_bottle', plain, 'SM_Prop_Bar_Bottle', [1, 2, 3, 4, 5, 6, 7, 8]),
  bt_bar: lit('SM_Prop_Bar_02'), bt_sign_toilet_f: lit('SM_Prop_Sign_Toilet_F_01', 4), bt_sign_toilet_m: lit('SM_Prop_Sign_Toilet_M_01', 4),
  ...many('bt_neon', n => lit(n, 5), 'SM_Prop_Neon_Shape', [3, 5, 8]), bt_record: plain('SM_Prop_Music_Framed_Record_01'), bt_art: plain('SM_Prop_Art_Frame_04'),
  ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => ['bt_crowd_single_' + n, 'pracer:SM_FX_Crowd_Single_0' + n])),
};

/** BeatPiece.Kind. */
export const KIND = { tile: 0, dancer: 1, ball: 2 };
const FRAME = { color: [0.46, 0.48, 0.54], roughness: 0.32, metallic: 0.7, name: 'beat_frame' }, STEEL = { color: [0.2, 0.21, 0.25], roughness: 0.45, metallic: 0.6, name: 'beat_steel' };
const GIRDER = { color: [0.1, 0.095, 0.13], roughness: 0.6, metallic: 0.4, name: 'beat_girder' }, BLACK = { color: [0.022, 0.02, 0.03], roughness: 0.7, name: 'beat_black' }, CASE = { color: [0.05, 0.05, 0.065], roughness: 0.55, name: 'beat_case' };
const CONCRETE = { color: [0.07, 0.068, 0.085], roughness: 0.95, name: 'beat_pit_concrete' };
const led = (tone, strength, name) => ({ color: tone, emissive: tone.map(v => +(v * strength).toFixed(3)), roughness: 1, name });
const LED_MAGENTA = led(MAGENTA, 3.2, 'beat_led_magenta'), LED_CYAN = led(CYAN, 2.6, 'beat_led_cyan'), LED_VIOLET = led(VIOLET, 3, 'beat_led_violet');
const CABLES = [[0.08, 0.14, 0.4], [0.36, 0.1, 0.34], [0.03, 0.03, 0.04], [0.08, 0.32, 0.31]].map((color, n) => ({ color, roughness: 0.8, name: 'beat_cable_' + n }));
const SLATE = 'textures/night_wall_05.png', PLUSH = 'textures/night_wall_plush_01.png', TRIANGLES = 'textures/night_triangles_wall_01.png', TRIANGLES_GLOW = 'textures/night_triangles_wall_emissive_01.png';
const fix = v => +v.toFixed(3);

export default function ({ scene, add, place, box, lamp, material, texture, level, catalog, quat, root, KIT }) {
  const Y = level(STOREY);
  const stamped = path.join(root, KIT, ART.stamp);
  if (!fs.existsSync(stamped)) { console.log('build: the nightclub has no art yet (node tools/beat-art.mjs), the nightclub is left out'); return; }
  if (JSON.parse(fs.readFileSync(stamped, 'utf8')).stamp !== stamp()) console.log('build: the nightclub has changed since its art was drawn: node tools/beat-art.mjs');
  for (const stem of ['wall_05', 'wall_plush_01', 'triangles_wall_01', 'triangles_wall_emissive_01']) texture('night', stem);

  const mesh = (name, items) => {
    if (scene.meshes.some(m => m.name === name)) return name;
    const file = `${KIT}/${name}.glb`;
    mergeGlb(path.join(root, file), name, items.flat(4).filter(Boolean));
    scene.meshes.push({ name, gltf: file });
    return name;
  };
  const FALLS = [{ type: 'FloorPiece', Storey: STOREY }];
  /** A mesh of this storey at (x, z), `y` over the floor. */
  const part = (name, meshName, x, y, z, o = {}) => add({ name, mesh: meshName, position: [fix(x), fix(Y + y), fix(z)], rotation: quat(o.yaw || 0), scale: [1, 1, 1], castShadows: o.shadows ?? false,
    ...(o.components ? { components: o.components.map(c => ({ ...c })) } : {}) });
  const solid = key => (catalog[key]?.parts || []).filter(p => !p.cut).map(p => path.join(root, p.glb));
  const missing = key => { if (!catalog[key]) place(key, 0, 0); return !catalog[key]; };
  const scaleOf = o => Array.isArray(o.scale) ? o.scale : [o.scale ?? 1, o.scale ?? 1, o.scale ?? 1];
  /** A model as items of a baked mesh, by its bounds: the middle of its footprint at (cx, cz) (o.back / o.front: that face of it), its foot `o.up` over the floor (o.y: its origin's height instead), turned by yaw. */
  const model = (key, cx, cz, yaw = 0, o = {}) => {
    if (missing(key)) return [];
    const a = catalog[key], s = scaleOf(o), turn = yaw * Math.PI / 180, mx = (a.min[0] + a.max[0]) / 2 * s[0], mz = (o.back ? a.min[2] : o.front ? a.max[2] : (a.min[2] + a.max[2]) / 2) * s[2];
    const at = [cx - (mx * Math.cos(turn) + mz * Math.sin(turn)), o.y ?? (o.up ?? 0) - a.min[1] * s[1], cz - (-mx * Math.sin(turn) + mz * Math.cos(turn))];
    return solid(key).map(glb => ({ glb, at, yaw, scale: s, ...(o.tint ? { tint: o.tint } : {}) }));
  };
  /** A model as items at its own origin. */
  const raw = (key, x, y, z, o = {}) => missing(key) ? [] : solid(key).map(glb => ({ glb, at: [x, y, z], yaw: o.yaw || 0, pitch: o.pitch || 0, roll: o.roll || 0, scale: scaleOf(o), ...(o.tint ? { tint: o.tint } : {}) }));
  const top = (key, s = 1) => catalog[key] ? catalog[key].max[1] * s : 1;
  const slab = (size, at, mat, o = {}) => ({ box: size, at, ...mat, ...o });
  /** A bar between two points. */
  const strut = (a, b, thick, mat) => {
    const d = b.map((v, i) => v - a[i]), long = Math.hypot(...d), flat = Math.hypot(d[0], d[2]);
    return { box: [long, thick, thick], at: a.map((v, i) => (v + b[i]) / 2), yaw: Math.atan2(-d[2], d[0]) * 180 / Math.PI, roll: Math.atan2(d[1], flat) * 180 / Math.PI, ...mat };
  };
  /** A flat sheet through four corners (bottom left, bottom right, top right, top left as it is read), u and v running `tile` metres a repeat (0: once over it). */
  const sheetOf = (corners, toward, tile = 0) => {
    const wide = Math.hypot(...corners[1].map((v, i) => v - corners[0][i])), high = Math.hypot(...corners[3].map((v, i) => v - corners[0][i])), u = tile ? wide / tile : 1, v = tile ? high / tile : 1;
    return quad(corners, [[0, v], [u, v], [u, 0], [0, 0]], toward);
  };
  const painted = (uri, glow, name, roughness = 0.6) => ({ uri, roughness, name, ...(glow ? { emissive: [glow, glow, glow], emissiveUri: uri } : {}) });

  // ---- the tiles: a light box on its frame, the glass top flush with the floor ----
  {
    const { wide, deep, frame, glass } = TILE_BODY, h = wide / 2, g = glass / 2, rib = -deep - 0.04;
    const tile = mesh('beat_set_tile', [
      slab([wide - 0.03, deep - 0.05, wide - 0.03], [0, -0.05 - (deep - 0.05) / 2, 0], CASE),
      [-1, 1].map(s => [slab([wide, 0.05, frame], [0, -0.025, s * (h - frame / 2)], FRAME), slab([frame, 0.05, wide - frame * 2], [s * (h - frame / 2), -0.025, 0], FRAME)]),
      { prim: quad([[-g, -0.012, -g], [g, -0.012, -g], [g, -0.012, g], [-g, -0.012, g]], [[0, 0], [1, 0], [1, 1], [0, 1]], [0, 1, 0]), at: [0, 0, 0], uri: ART.glass, roughness: 0.28, name: TILE_MATERIAL },
      // under it: ribs, the driver's box, the cables' ends
      [-1.1, 0, 1.1].map(z => slab([wide - 0.4, 0.08, 0.09], [0, rib, z], STEEL)), [-1.1, 1.1].map(x => slab([0.09, 0.08, wide - 0.4], [x, rib, 0], STEEL)),
      slab([0.7, 0.16, 0.45], [0.5, rib - 0.06, -0.5], BLACK), slab([0.06, 0.5, 0.06], [0.5, rib - 0.3, -0.5], CABLES[0]), slab([0.05, 0.36, 0.05], [0.62, rib - 0.24, -0.42], CABLES[1]),
    ]);
    for (let i = 0; i < N * N; i++) { const [x, z] = tileAt(i); part('beat tile', tile, x, 0, z, { components: [{ type: 'BeatPiece', Kind: KIND.tile, Index: i }] }); }
  }

  // ---- the pit: chunks of two tiles by two: a girder under every seam, columns, a second run of girders with the cable trays, bracing, the plant at the bottom ----
  {
    const C = PIT.chunk, half = C / 2, seat = -TILE_BODY.deep, low = seat - 0.05 - PIT.beamDeep, lines = [-half, 0];
    const girder = (along, s) => { const size = (w, t) => along === 'x' ? [C, t, w] : [w, t, C], at = y => along === 'x' ? [0, y, s] : [s, y, 0]; return [slab(size(0.3, 0.05), at(seat - 0.025), GIRDER), slab(size(0.1, PIT.beamDeep), at(seat - 0.05 - PIT.beamDeep / 2), GIRDER), slab(size(0.26, 0.05), at(low - 0.025), GIRDER)]; };
    const tray = (along, s) => { const y = -PIT.mid, at = (off, up) => along === 'x' ? [0, y + up, s + off] : [s + off, y + up, 0], size = (w, t) => along === 'x' ? [C, t, w] : [w, t, C];
      return [slab(size(0.2, 0.3), at(0, 0), GIRDER), slab(size(0.5, 0.04), at(0, 0.17), STEEL), ...CABLES.map((mat, n) => slab(size(0.07, 0.07), at(-0.17 + n * 0.11, 0.225), mat))]; };
    const brace = (along, s, from, flip) => { const a = flip ? low - 0.1 : -PIT.mid + 0.2, b = flip ? -PIT.mid + 0.2 : low - 0.1; return along === 'x' ? strut([from, a, s], [from + half, b, s], 0.08, STEEL) : strut([s, a, from], [s, b, from + half], 0.08, STEEL); };
    const chunk = mesh('beat_set_pit', [
      lines.map(s => [girder('x', s), girder('z', s), tray('x', s), tray('z', s)]),
      lines.flatMap(x => lines.map(z => slab([PIT.column, PIT.deep + low, PIT.column], [x, (low - PIT.deep) / 2, z], GIRDER))),
      lines.flatMap((s, n) => lines.map((from, k) => [brace('x', s, from, (n + k) % 2 === 0), brace('z', s, from, (n + k) % 2 === 1)])),
      { prim: quad([[-half, -PIT.deep, -half], [half, -PIT.deep, -half], [half, -PIT.deep, half], [-half, -PIT.deep, half]], [[0, 0], [1, 0], [1, 1], [0, 1]], [0, 1, 0]), at: [0, 0, 0], ...painted(ART.pit, 0.4, 'beat_pit_floor', 0.7) },
      slab([C, 0.3, C], [0, -PIT.deep - 0.16, 0], CONCRETE),
    ]);
    for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) part('beat pit', chunk, -FLOOR + half + i * C, 0, -FLOOR + half + j * C, { components: FALLS });
    // its walls: the painted face inward, three lengths of the sheet a side
    const long = FLOOR * 2, under = -RIM.thick;
    const wall = mesh('beat_set_pit_wall', [
      slab([long + 0.6, PIT.deep + 0.3 + under, 0.3], [0, (under - PIT.deep - 0.3) / 2, 0.15], CONCRETE),
      { prim: quad([[long / 2, -PIT.deep, -0.004], [-long / 2, -PIT.deep, -0.004], [-long / 2, under, -0.004], [long / 2, under, -0.004]], [[0, 1], [long / PIT.chunk, 1], [long / PIT.chunk, -under / PIT.deep], [0, -under / PIT.deep]], [0, 0, -1]), at: [0, 0, 0], ...painted(ART.pitWall, 0.45, 'beat_pit_wall', 0.75) },
      // (the open sides show the wall's back: the same panels)
      { prim: quad([[-long / 2 - 0.3, -PIT.deep, 0.304], [long / 2 + 0.3, -PIT.deep, 0.304], [long / 2 + 0.3, under, 0.304], [-long / 2 - 0.3, under, 0.304]], [[0, 1], [(long + 0.6) / PIT.chunk, 1], [(long + 0.6) / PIT.chunk, -under / PIT.deep], [0, -under / PIT.deep]], [0, 0, 1]), at: [0, 0, 0], ...painted(ART.pitWall, 0.3, 'beat_pit_face', 0.75) },
    ]);
    [[0, FLOOR, 0], [FLOOR, 0, 90], [0, -FLOOR, 180], [-FLOOR, 0, 270]].forEach(([x, z, yaw]) => part('beat pit wall', wall, x, 0, z, { yaw, components: FALLS }));
  }

  // ---- the rim: a steel walkway round the tiles, a low lit kerb on the two open sides ----
  {
    const W = RIM.wide, plate = (long, u1) => ({ prim: quad([[-long / 2, 0.002, 0], [long / 2, 0.002, 0], [long / 2, 0.002, W], [-long / 2, 0.002, W]], [[0, 0], [u1, 0], [u1, 1], [0, 1]], [0, 1, 0]), at: [0, 0, 0], ...painted(ART.rim, 0, 'beat_rim', 0.5) });
    const kerb = long => [slab([long, RIM.kerb, 0.1], [0, RIM.kerb / 2, W - 0.05], STEEL), slab([long, 0.03, 0.014], [0, RIM.kerb * 0.62, W - 0.107], LED_MAGENTA)];
    const piece = open => mesh(open ? 'beat_set_rim_open' : 'beat_set_rim', [slab([TILE, RIM.thick, W], [0, -RIM.thick / 2, W / 2], STEEL), plate(TILE, 1), open ? kerb(TILE) : null]);
    const corner = (alongX, alongZ) => mesh(`beat_set_rim_corner_${alongX ? 'x' : ''}${alongZ ? 'z' : ''}`, [
      slab([W, RIM.thick, W], [W / 2, -RIM.thick / 2, W / 2], STEEL),
      { prim: quad([[0, 0.002, 0], [W, 0.002, 0], [W, 0.002, W], [0, 0.002, W]], [[0.3, 0.3], [0.55, 0.3], [0.55, 1], [0.3, 1]], [0, 1, 0]), at: [0, 0, 0], ...painted(ART.rim, 0, 'beat_rim', 0.5) },
      alongZ ? [slab([W, RIM.kerb, 0.1], [W / 2, RIM.kerb / 2, W - 0.05], STEEL), slab([W - 0.1, 0.03, 0.014], [W / 2 - 0.05, RIM.kerb * 0.62, W - 0.107], LED_MAGENTA)] : null,
      alongX ? [slab([0.1, RIM.kerb, W], [W - 0.05, RIM.kerb / 2, W / 2], STEEL), slab([0.014, 0.03, W - 0.1], [W - 0.107, RIM.kerb * 0.62, W / 2 - 0.05], LED_MAGENTA)] : null,
    ]);
    for (let n = 0; n < N; n++) {
      const t = (n - (N - 1) / 2) * TILE;
      part('beat rim', piece(true), t, 0, FLOOR, { yaw: 0, components: FALLS }); part('beat rim', piece(true), FLOOR, 0, t, { yaw: 90, components: FALLS });
      part('beat rim', piece(false), t, 0, -FLOOR, { yaw: 180, components: FALLS }); part('beat rim', piece(false), -FLOOR, 0, t, { yaw: 270, components: FALLS });
    }
    part('beat rim', corner(true, true), FLOOR, 0, FLOOR, { yaw: 0, components: FALLS }); part('beat rim', corner(false, true), FLOOR, 0, -FLOOR, { yaw: 90, components: FALLS });
    part('beat rim', corner(false, false), -FLOOR, 0, -FLOOR, { yaw: 180, components: FALLS }); part('beat rim', corner(true, false), -FLOOR, 0, FLOOR, { yaw: 270, components: FALLS });
  }

  // ---- the shell: the step up from the rim, the wings' deck, the walls' padding over a band of lit triangles ----
  {
    const D = DECK.from, x0 = BACK, wainscot = 2.2, band = 6;
    const wallX = (h0, h1, off, tile, uri, o = {}) => ({ prim: sheetOf([[x0 + off, h0, HALF], [x0 + off, h0, BACK], [x0 + off, h1, BACK], [x0 + off, h1, HALF]], [1, 0, 0], tile), at: [0, 0, 0], uri, ...o });
    const wallZ = (h0, h1, off, tile, uri, o = {}) => ({ prim: sheetOf([[BACK, h0, x0 + off], [HALF, h0, x0 + off], [HALF, h1, x0 + off], [BACK, h1, x0 + off]], [0, 0, 1], tile), at: [0, 0, 0], uri, ...o });
    const padding = { color: [0.42, 0.36, 0.56], roughness: 0.92, name: 'beat_plush' }, lines = { color: [0.5, 0.5, 0.62], roughness: 0.5, emissive: [0.9, 1.5, 1.8], emissiveUri: TRIANGLES_GLOW, name: 'beat_triangles' };
    part('beat shell', mesh('beat_set_shell', [
      slab([HALF + D, DECK.step, D - HALF], [(HALF - D) / 2, DECK.step / 2, -(HALF + D) / 2], BLACK), slab([D - HALF, DECK.step, HALF * 2], [-(HALF + D) / 2, DECK.step / 2, 0], BLACK),
      slab([HALF + D, 0.02, 0.03], [(HALF - D) / 2, DECK.step, -HALF - 0.02], LED_CYAN), slab([0.03, 0.02, HALF * 2], [-HALF - 0.02, DECK.step, 0], LED_CYAN),
      slab([-D - x0, DECK.high, HALF - x0], [(x0 - D) / 2, DECK.high / 2, (HALF + x0) / 2], { uri: SLATE, tile: 0.25, color: [0.62, 0.58, 0.78], roughness: 0.42, name: 'beat_deck' }),
      slab([HALF + D, DECK.high, -D - x0], [(HALF - D) / 2, DECK.high / 2, (x0 - D) / 2], { uri: SLATE, tile: 0.25, color: [0.62, 0.58, 0.78], roughness: 0.42, name: 'beat_deck' }),
      slab([HALF + D, 0.02, 0.03], [(HALF - D) / 2, DECK.high, -D - 0.02], LED_MAGENTA), slab([0.03, 0.02, HALF + D], [-D - 0.02, DECK.high, (HALF - D) / 2], LED_MAGENTA),
      wallX(wainscot, band, 0.03, 2.5, PLUSH, padding), wallZ(wainscot, band, 0.03, 2.5, PLUSH, padding), wallX(DECK.high, wainscot, 0.05, 2.2, TRIANGLES, lines), wallZ(DECK.high, wainscot, 0.05, 2.2, TRIANGLES, lines),
      slab([0.05, 0.05, SIDE], [x0 + 0.07, wainscot + 0.02, MID], LED_VIOLET), slab([SIDE, 0.05, 0.05], [MID, wainscot + 0.02, x0 + 0.07], LED_VIOLET),
    ]), 0, 0, 0);
  }

  // ---- the stage: Synty's deck on its frames, the booth with its decks, the LED wall's frame, the stacks, the subwoofers, the totems, the cages ----
  {
    const S = STAGE, on = S.top, deck = DECK.high, booth = BOOTH.top, k = BOOTH.scale * 0.96;
    const frame = { size: [SCREEN.size[0] + 0.5, SCREEN.size[1] + 0.5, 0.3], mid: SCREEN.centre[1] - Y };
    const items = [
      slab([S.x1 - S.x0 - 0.1, on - deck - 0.12, S.z1 - S.z0 - 0.1], [(S.x0 + S.x1) / 2, deck + (on - deck - 0.12) / 2, (S.z0 + S.z1) / 2], BLACK),
      Array.from({ length: 7 }, (_, i) => [[0, 1].map(j => raw('stage_floor', S.x0 + i * 2.5, on, S.z0 + j * 2.5)), raw('bt_stage_frame', S.x0 + i * 2.5, deck, S.z1)]),
      [S.x0, S.x1].map(x => [0, 1].map(j => raw('bt_stage_frame', x, deck, S.z1 - j * 2.5, { yaw: 90 }))),
      slab([S.x1 - S.x0, 0.03, 0.04], [0, on + 0.005, S.z1 - 0.03], LED_MAGENTA),
      // the booth and what is on it
      raw('dj_booth', BOOTH.x, on, BOOTH.z, { scale: BOOTH.scale }), raw('turntable', BOOTH.x - 0.85, booth, BOOTH.z - 0.05, { scale: k }), raw('turntable', BOOTH.x + 0.85, booth, BOOTH.z - 0.05, { scale: k }),
      raw('dj_deck', BOOTH.x, booth, BOOTH.z - 0.05, { yaw: 90, scale: k }), raw('bt_headset', BOOTH.x + 1.25, booth, BOOTH.z - 0.1, { yaw: 30 }), model('laptop_stand', BOOTH.x - 2.1, BOOTH.z - 0.5, 20, { up: on }),
      model('speaker', -3.4, BOOTH.z + 0.1, 25, { up: on, scale: 1.2 }), model('speaker', 3.4, BOOTH.z + 0.1, -25, { up: on, scale: 1.2 }), model('bt_mic_stand', 2.4, BOOTH.z - 0.9, 0, { up: on }),
      model('smoke_machine', S.x0 + 0.7, S.z1 - 0.6, 0, { up: on }), model('smoke_machine', S.x1 - 0.7, S.z1 - 0.6, 0, { up: on }),
      slab([2.6, DJ.riser, 1.2], [DJ.x, on + DJ.riser / 2, DJ.z], CASE),
      // the LED wall's frame and its stays, the lasers and strobes on its top edge
      slab(frame.size, [SCREEN.centre[0], frame.mid, SCREEN.centre[2] - 0.19], BLACK),
      [-7.4, 7.4].map(x => strut([x, on, SCREEN.centre[2] - 1.5], [x, frame.mid + 1, SCREEN.centre[2] - 0.4], 0.14, STEEL)),
      LASERS.filter(l => l.on === 'screen').map(l => model('bt_laser', l.at[0], l.at[2] - 0.2, 0, { up: frame.mid + frame.size[1] / 2 })),
      STROBES.map(s => s.on === 'screen' ? model('bt_strobe', s.at[0], s.at[2] - 0.16, 0, { up: frame.mid + frame.size[1] / 2 }) : model('bt_strobe', s.at[0], s.at[2] - 0.16, 0, { up: s.at[1] - 0.15 })),
      // the stacks either side, the subwoofers before the stage
      STACKS.map(s => [-0.5, 0.5].map(across => [0, 1].map(up => model('speaker_large', s.x + across, s.z, 0, { up: deck + up * 1.46 * s.scale, scale: s.scale })))),
      SUBS.x.map(x => model('bt_sub', x, SUBS.z, 0, { up: deck, scale: SUBS.scale })),
      // the totems: a truss tower, a head on top, one on its side
      TOTEMS.map(t => [[0, 1].map(n => raw('gantry', t.x, deck + n * t.high / 2, t.z, { pitch: -90, scale: [1, 1, t.high / 5] })), raw('gantry_end', t.x, deck + t.high + 0.1, t.z, { scale: 0.9 }),
        model('stage_light_c', t.x, t.z, 0, { up: deck + t.high + 0.38 }), raw('stage_spot_a', t.x - Math.sign(t.x) * 0.5, deck + 3.5, t.z + 0.1, { yaw: t.x < 0 ? 90 : -90 }), slab([0.9, 0.08, 0.9], [t.x, deck + 0.04, t.z], CASE)]),
      // the cages at the stage's ends
      CAGES.map(g => model('bt_cage', g.x, g.z, 0, { up: on })),
      [-6.2, 6.2].map(x => model('stage_light_c', x, S.z1 - 0.5, 0, { up: on })),
    ];
    part('beat stage', mesh('beat_set_stage', items), 0, 0, 0, { shadows: true });
    box(SCREEN.entity, SCREEN.centre, [SCREEN.size[0], SCREEN.size[1], 0.06], material(SCREEN.material, { color: [0.012, 0.01, 0.022, 1], emissive: [0.012, 0.008, 0.03], roughness: 0.35 }), { shadows: false });
  }

  // ---- the rig: two booms from the far beam, a cross truss between their ends, the heads under them, the mirror ball's chain ----
  {
    const R = RIG, high = R.high, under = high - R.section / 2, booms = Math.ceil((R.front - R.back) / 2.6), cross = Math.ceil(R.x * 2 / 2.7), ball = DISCO_BALL.at;
    part('beat rig', mesh('beat_set_rig', [
      [-R.x, R.x].map(x => [Array.from({ length: booms }, (_, n) => raw('gantry', x, high, R.back + n * (R.front - R.back) / booms, { scale: [1, 1, (R.front - R.back) / booms / 2.5] })), raw('gantry_end', x, high, R.front)]),
      Array.from({ length: cross }, (_, n) => raw('gantry', -R.x + n * R.x * 2 / cross, high, R.front, { yaw: 90, scale: [1, 1, R.x * 2 / cross / 2.5] })),
      SPOTS.filter(s => s.on === 'cross').map(s => raw('bt_stage_spot', s.at[0], under, s.at[2], { yaw: 0 })),
      SPOTS.filter(s => s.on === 'boom').map(s => raw('stage_light_b', s.at[0], under, s.at[2])),
      slab([0.05, under - ball[1] - DISCO_BALL.radius + 0.06, 0.05], [ball[0], (under + ball[1] + DISCO_BALL.radius) / 2, ball[2]], FRAME),
    ]), 0, 0, 0, { shadows: false });
    place('disco_ball', ball[0], ball[2], 0, { y: Y + ball[1], scale: DISCO_BALL.radius / 0.34, shadows: false, name: 'beat mirror ball', components: [{ type: 'BeatPiece', Kind: KIND.ball }] });
  }

  // ---- the bar along the side wall: the counter, the rack over it, the back bar's fridges and shelves of bottles, stools ----
  const deck = DECK.high;
  {
    const B = BAR, count = Math.round((B.z1 - B.z0) / 2.5), back = BACK + 0.55, bottles = ['bottle_a', 'bt_bottle_1', 'bt_bottle_4', 'bottle_b', 'bt_bottle_6', 'bt_bottle_2', 'bt_bottle_8', 'bt_bottle_3', 'bt_bottle_5', 'bt_bottle_7'];
    const row = (x, up, z0, z1, step, seed) => Array.from({ length: Math.floor((z1 - z0) / step) }, (_, n) => (n * 7 + seed) % 9 === 0 ? [] : model(bottles[(n * 3 + seed) % bottles.length], x, z0 + (n + 0.5) * step, n * 47, { up, scale: 1.25 }));
    part('beat bar', mesh('beat_set_bar', [
      Array.from({ length: count }, (_, n) => { const z = B.z0 + (n + 0.5) * 2.5; return [model(n % 2 ? 'bar' : 'bt_bar', B.x, z, 90, { up: deck }), model('bar_upper', B.x, z, 90, { y: deck + 0.25 }), model('drinks_fridge', back, z, 90, { up: deck })]; }),
      [B.z0 + 0.06, (B.z0 + B.z1) / 2, B.z1 - 0.06].map(z => [-0.34, 0.34].map(off => slab([0.07, 3.25, 0.07], [B.x + off, deck + 1.62, z], FRAME))),
      // the back bar: bottles on the fridges, two lit shelves on the wall
      row(back, deck + top('drinks_fridge'), B.z0 + 0.2, B.z1 - 0.2, 0.5, 1),
      [2.05, 2.75].map((up, n) => [slab([0.34, 0.05, B.z1 - B.z0], [BACK + 0.24, deck + up, (B.z0 + B.z1) / 2], BLACK), slab([0.03, 0.03, B.z1 - B.z0], [BACK + 0.4, deck + up - 0.03, (B.z0 + B.z1) / 2], n ? LED_CYAN : LED_MAGENTA), row(BACK + 0.24, deck + up + 0.025, B.z0 + 0.15, B.z1 - 0.15, 0.42, 4 + n * 3)]),
      // on the counter
      model('bar_taps', B.x - 0.05, -3.9, 90, { up: B.top }), model('bar_taps', B.x - 0.05, 3.6, 90, { up: B.top }), model('martini_pyramid', B.x, 0.4, 90, { up: B.top }), model('ice_bucket', B.x, -1.7, 0, { up: B.top }), model('bt_register', B.x - 0.1, 5.6, 90, { up: B.top }),
      [[-5.4, 0], [-2.6, 3], [1.9, 5], [2.3, 1], [4.7, 7]].map(([z, n]) => model(bottles[n], B.x + 0.1, z, 0, { up: B.top, scale: 1.25 })),
      [-5.5, -4.3, -2.9, -1.2, 0.3, 1.6, 3.1, 4.4, 5.6].map((z, n) => model(n % 2 ? 'stool_b' : 'stool', B.x + 1.05 + (n % 3) * 0.08, z, n * 50, { up: deck })),
    ]), 0, 0, 0, { shadows: true });
  }

  // ---- the side wing: the roped booth, the lounge, the coat check in the corner, the railing along its edge ----
  {
    const R = RAILING, wall = BACK + 0.62;
    /** A rope or tape from one post to the next. */
    const rope = (x0, z0, x1, z1, key, up) => { const long = Math.hypot(x1 - x0, z1 - z0), a = catalog[key], yaw = Math.atan2(-(z1 - z0), x1 - x0) * 180 / Math.PI; return a ? raw(key, x0, deck + up, z0, { yaw, scale: [long / (a.max[0] - a.min[0]), 1, 1] }) : []; };
    part('beat lounge', mesh('beat_set_lounge', [
      // the booth
      [-11.25, -8.75].map(z => model('sofa_straight', wall, z, 90, { up: deck })), model('sofa_b', -19.7, -12.2, 0, { up: deck }), model('sofa_b', -19.7, -7.8, 180, { up: deck }),
      model('bt_rug', -19.5, -10, 0, { up: deck + 0.005 }), model('bt_table_low', -19.5, -10, 90, { up: deck }), model('ice_bucket', -19.5, -10.3, 0, { up: deck + top('bt_table_low') }), model('bottle_a', -19.4, -9.6, 0, { up: deck + top('bt_table_low') }),
      [-12.6, -10.87, -9.13, -7.4].map(z => model('st_stanchion', -17.5, z, 0, { up: deck })), [-12.6, -10.87, -9.13].map(z => rope(-17.5, z + 1.73, -17.5, z, 'st_stanchion_rope', 0.97)),
      // the lounge at the wing's open end
      model('sofa_a', wall, 9.6, 90, { up: deck }), model('sofa_c', -18.4, 12.1, 180, { up: deck }), model('beanbag', -17.3, 8.3, 30, { up: deck }), model('beanbag_b', -16.6, 10.6, 200, { up: deck }), model('table_c', -19.2, 9.8, 0, { up: deck }),
      model('jukebox', BACK + 0.6, 7.2, 90, { up: deck }), model('bt_mirror', BACK + 0.14, 12.2, 90, { up: deck + 0.2 }), model('bt_table_high', -15.6, 6.3, 0, { up: deck }), model('bt_table_high', -15.9, -3.7, 0, { up: deck }),
      // the coat check: a desk, the rail of coats behind it, curtains on the far wall, a curtained way in on the side wall
      model('bt_desk', -17.6, -19.2, 0, { up: deck }), model('bt_register', -16.9, -19.2, 0, { up: deck + top('bt_desk') }),
      slab([5.4, 0.05, 0.05], [-17.6, deck + 1.95, BACK + 0.75], FRAME), [-20.2, -15].map(x => slab([0.06, 1.95, 0.06], [x, deck + 0.975, BACK + 0.75], FRAME)),
      [-19.8, -19.1, -18.5, -17.8, -17.1, -16.3, -15.5].map((x, n) => raw(n % 2 ? 'bt_coat_3' : 'bt_coat_2', x, deck + 1.76, BACK + 0.75, { yaw: 90 + (n % 3) * 8 })),
      [0, 1, 2].map(n => raw('bt_curtain_closed', BACK + 0.1 + n * 2.5, deck, BACK - 0.08)), raw('bt_curtain_open', BACK - 0.06, deck, -14.6, { yaw: 90 }), model('exit_sign', BACK + 0.12, -15.85, 90, { y: deck + 3.45, scale: 1.6 }),
      [-19.6, -18.1, -16.6, -15.1].map(x => model('bt_stanchion_silver', x, -16.4, 0, { up: deck })), [-19.6, -18.1, -16.6].map(x => rope(x, -16.4, x + 1.5, -16.4, 'bt_stanchion_tape', 0.86)),
      [-17.6 - 1.15, -17.6 + 1.15].map(x => slab([0.05, 1.6, 0.05], [x, deck + 1.75, -19.2], FRAME)),
      // the railing along the edge, open at the ways down
      R.runs.flatMap(([z0, z1]) => Array.from({ length: Math.round((z1 - z0) / 2.5) }, (_, n) => raw('bt_railing', R.x, deck, z0 + (n + 1) * 2.5, { yaw: 90 }))),
      // on the walls: Synty's neon and frames between the painted signs
      raw('neon_a', BACK + 0.12, deck + 3.6, -12, { yaw: 90, scale: 1.5 }), raw('bt_neon_5', BACK + 0.12, deck + 4.9, -13.4, { yaw: 90, scale: 1.6 }),
      raw('neon_d', BACK + 0.12, deck + 4.6, 8.3, { yaw: 90, scale: 1.8 }), raw('bt_neon_3', BACK + 0.12, deck + 4.6, 10.6, { yaw: 90, scale: 1.6 }), raw('bt_record', BACK + 0.12, deck + 4.3, 6.4, { yaw: 90, scale: 1.3 }),
      raw('bt_sign_toilet_f', -12.95, deck + 3.7, BACK + 0.12, { scale: 1.6 }), raw('bt_sign_toilet_m', -12.25, deck + 3.7, BACK + 0.12, { scale: 1.6 }), raw('neon_f', 10.2, deck + 4.2, BACK + 0.12, { scale: 1.8 }),
      raw('bt_art', 12.3, deck + 3.6, BACK + 0.12, {}),
    ]), 0, 0, 0, { shadows: true });
  }

  // ---- the painted signs and posters: a face that glows on a black board ----
  {
    const face = (w, h, wall) => wall === 'x' ? sheetOf([[0.07, 0, w / 2], [0.07, 0, -w / 2], [0.07, h, -w / 2], [0.07, h, w / 2]], [1, 0, 0]) : sheetOf([[-w / 2, 0, 0.07], [w / 2, 0, 0.07], [w / 2, h, 0.07], [-w / 2, h, 0.07]], [0, 0, 1]);
    const board = (w, h, wall, rim = 0.1) => slab(wall === 'x' ? [0.12, h + rim, w + rim] : [w + rim, h + rim, 0.12], [0, h / 2, 0], BLACK);
    const shift = (items, x, y, z) => items.map(item => ({ ...item, at: [item.at[0] + x, item.at[1] + y, item.at[2] + z] }));
    const hung = (wall, t, up, at, proud = 0) => wall === 'x' ? [BACK + 0.06 + proud, up, t] : at ? [at[0], up, at[1]] : [t, up, BACK + 0.06 + proud];
    const drawn = Object.fromEntries(SIGNS.filter(s => s.text).map(s => [s.key, s]));
    part('beat signs', mesh('beat_set_signs', [
      SIGNS.map(s => { const d = drawn[s.key], wall = s.wall || 'z'; return shift([{ prim: face(d.wide, d.high, wall), at: [0, 0, 0], ...painted(ART.sign(s.key), 1.5, 'beat_sign_' + s.key, 0.5) }, board(d.wide, d.high, wall)], ...hung(wall, s.t, s.up, s.at, s.proud)); }),
      POSTERS.map(p => shift([{ prim: face(POSTER.wide, POSTER.high, p.wall), at: [0, 0, 0], ...painted(ART.poster(p.key), 0.3, 'beat_poster_' + p.key, 0.5) }, board(POSTER.wide, POSTER.high, p.wall, 0.08)], ...hung(p.wall, p.t, p.up))),
    ]), 0, 0, 0);
  }

  // ---- the crowd: Synty's cut-outs along the side wing behind the railing, turned between the floor and the camera; the DJ, the cages' dancers, the barman ----
  {
    const TINT = [0.66, 0.58, 0.86, 1];
    let count = 0;
    // (Synty's sheets hold four poses, two by two, for a shader that steps through them: a quad here shows one pose, and a dancer is two quads, a pose each, that BeatPiece shows in turn on the beat)
    const pose = (key, part, frame) => {
      const name = `beat_set_${key.replace(/^[a-z]+_crowd_/, '')}_${frame}`;
      if (scene.meshes.some(m => m.name === name)) return name;
      const p = readGlb(path.join(root, part.glb))[0], uvs = Float32Array.from(p.uvs, (v, i) => v * 0.5 + (i % 2 ? frame * 0.5 : 0));
      return mesh(name, [{ prim: { positions: p.positions, normals: p.normals, uvs, indices: p.indices }, at: [0, 0, 0], uri: `textures/${part.cut}.png`, twoSided: true, name: 'cut_' + part.cut }]);
    };
    /** A cut-out with its middle at (x, z), its feet `up` over the floor, facing `yaw`. */
    const dancer = (key, x, z, yaw, up, scale = 0.92, tint = TINT) => {
      const a = catalog[key], part = a?.parts.find(p => p.cut); if (!part) return place(key, 0, 0);
      const half = (a.min[0] + a.max[0]) / 2 * scale, turn = yaw * Math.PI / 180, cut = material('cut_' + part.cut, { texture: `${KIT}/textures/${part.cut}.png`, color: [1, 1, 1, 1], roughness: 0.9, alphaTest: true, twoSided: true });
      for (const frame of [0, 1]) add({ name: 'beat dancer', mesh: pose(key, part, frame), material: cut, position: [fix(x - half * Math.cos(turn)), fix(Y + up - a.min[1] * scale), fix(z + half * Math.sin(turn))], rotation: quat(yaw), scale: [scale, scale, scale],
        castShadows: false, tint, components: [{ type: 'BeatPiece', Kind: KIND.dancer, Index: count, Frame: frame }] });
      count++;
    };
    const group = n => `rh_crowd_group_${n}`, single = n => `bt_crowd_single_${n}`;
    // (of Synty's cut-outs only the club-goers: the young group and eight of the singles; the hot-dog suit, the pensioners, the mechanics and the tourist stay at the racetrack)
    [[group(1), -15.4, -11.4, 48], [single(1), -14.5, -9.3, 40], [single(9), -16.6, -8.5, 52], [single(2), -15.7, -7.8, 50], [single(6), -14.6, -6.6, 38], [single(3), -16.1, -5.7, 50], [single(8), -15.6, -1.3, 44], [single(1), -14.7, -0.6, 42], [single(9), -16.7, 0.9, 56], [single(2), -14.5, 1.5, 36],
      [single(6), -16.1, 3.3, 46], [single(4), -15.1, 4, 44], [single(3), -14.6, 8.6, 34], [group(1), -16.2, 10.4, 50], [single(8), -14.5, 11.6, 30], [single(7), -17.9, -2.2, 62], [single(4), -18.1, 2.6, 60], [single(6), -17.6, 6.2, 58], [single(3), -17.2, -13.6, 46],
      [single(9), -15.3, -15.6, 40], [single(7), -18.7, -15.4, 30], [single(1), -17.8, -15, 34],
    ].forEach(([key, x, z, yaw]) => dancer(key, x, z, yaw, deck));
    dancer(single(1), DJ.x, DJ.z, 0, STAGE.top + DJ.riser, DJ.high / 2.13, [0.95, 0.9, 1, 1]);
    dancer(single(8), CAGES[0].x, CAGES[0].z, 0, STAGE.top + 0.86, 0.9, [1, 0.8, 0.95, 1]); dancer(single(4), CAGES[1].x, CAGES[1].z, 0, STAGE.top + 0.86, 0.9, [0.8, 0.95, 1, 1]);
    dancer(single(2), BACK + 1.25, 2.2, 62, deck, 0.92, [0.9, 0.85, 0.95, 1]); dancer(single(7), -17.6, -19.95, 0, deck, 0.92);
  }

  // ---- the light: a few real lamps (the show is the effects'), enough that the club reads when the floor is dark ----
  for (const l of LAMPS) lamp(l.at[0], Y + l.at[1], l.at[2], l.tint, l.intensity, l.range, { shadows: !!l.shadows, radius: l.dir ? 0.3 : 0.16, ...(l.dir ? { dir: l.dir, cone: l.cone } : {}), name: 'beat lamp' });
}
