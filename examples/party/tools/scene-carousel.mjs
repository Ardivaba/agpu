// scene-carousel.mjs — storey 19, the carousel: a fairground ride in a pit (Code/Carousel.gs is its rule: RADIUS, HUB,
// ARMS, THICK, BAR_TALL, GATE_TALL and GAP_HALF are Carousel.Radius, Hub, Arms, Thick, BarTall, GateTall and GapHalf,
// KIND Carousel.KindOf). The deck is a disc of painted boards, WEDGES wedges in two rings and two colours turn about,
// with a red band, bolts and a row of bulbs round its rim: each wedge is a CarouselPiece that goes round with
// Carousel.Turn, and so does the hub: a low drum of mirrors (low, so nobody is hidden behind it), a slim mast and
// the bulbs round its top. The mast goes up into a crown hung from the ceiling, CROWN up, high enough that from the
// game's camera it lies beyond the deck's far rim; strings of lights run from it to the storey's columns. Round the
// deck is the drop: a pit PIT in radius, dark, with a dim glow deep in it, and the ride's drum in its middle.
// An arm is a CarouselPiece set, built along +z from the middle: a bar is a low padded beam in yellow and black on a
// hoop round the drum; a gate is a boom from the mast, BOOM up, with a post at the rim, a wall in red hung under it
// in two lengths a metre long (CarouselPiece stretches them to the gap) and a doorway of bulbs about the gap.
// The play square's floor is a boardwalk with a kerb round the pit; the wings are the fairground: stalls, carts,
// wheels of fortune, lamps with strings of lights, bunting, balloons, under walls of striped canvas.
import path from 'node:path';
import { HALF, BACK, MID, WING_MID, SIDE, WING } from './scene-building.mjs';
import { mergeGlb, lathe, extrude, quad } from './merge-glb.mjs';

export const STOREY = 19, RADIUS = 8, HUB = 1.4, ARMS = 6, THICK = 0.2, BAR_TALL = 0.45, GATE_TALL = 2.6, GAP_HALF = 1.1;
export const KIND = [1, 2, 1, 2, 1, 1];
export const WEDGES = 12, RING = 4.7, PIT = 10.5, DRUM_TALL = 1.2, MAST = 0.2, BOOM = 3.05, CROWN = 12, CROWN_WIDE = 2.4;
/** CarouselPiece's kinds. */
const DECK = 0, BEAM = 1, BOOM_KIND = 2, INNER = 3, OUTER = 4, DOOR = 5;

const casino = name => 'casino:SM_' + name, palm = name => 'palm:SM_' + name, shops = name => 'shops:SM_' + name, adventure = name => 'adventure:SM_' + name;
const lit = (spec, glow = 3) => [spec, { glow: [glow, glow, glow] }];
export const assets = {
  cr_popcorn: lit(casino('Veh_Popcorn_Cart_01'), 1.5), cr_hotdog: lit(casino('Veh_Hotdog_Cart_01'), 1.5), cr_shop_cart_1: lit(casino('Veh_Shop_Cart_01'), 1.5), cr_shop_cart_2: lit(casino('Veh_Shop_Cart_02'), 1.5),
  cr_balloon_heart: casino('Prop_Balloon_Heart_01'), cr_balloon_shapes: casino('Prop_Balloon_Shapes_01'), cr_win_sign: lit(casino('Prop_Win_Sign_01')),
  cr_horse_game: lit(casino('Prop_Horse_Game_01'), 1.5), cr_fortune_1: lit(casino('Prop_Fortune_Wheel_01'), 1.5), cr_fortune_2: lit(casino('Prop_Fortune_Wheel_02'), 1.5), cr_fortune_3: lit(casino('Prop_Fortune_Wheel_03'), 1.5),
  cr_hang_3: lit(palm('Prop_Hanging_Lights_03'), 4), cr_bunting: palm('Prop_Bunting_01'), cr_pier_lamp_1: lit(palm('Prop_Pier_Lamp_01'), 4), cr_pier_lamp_2: lit(palm('Prop_Pier_Lamp_02'), 4), cr_bench_1: palm('Prop_Pier_Bench_01'),
  cr_umbrella_3: palm('Prop_Umbrella_03'), cr_stand_3: palm('Prop_Shop_Stand_03'), cr_stand_5: palm('Prop_Shop_Stand_05'), cr_menu: palm('Prop_Menu_Stand_01'),
  cr_gazebo: shops('Prop_Gazebo_01'), cr_kiosk: lit(shops('Prop_Mall_Kiosk_Circular_01'), 1.5), cr_hoops: lit(shops('Prop_Arcade_Hoops_01'), 1.5), cr_claw: lit(shops('Prop_Arcade_Claw_01'), 1.5),
  cr_queue_post: shops('Prop_Queue_Barrier_Post_01'), cr_queue_belt: shops('Prop_Queue_Barrier_Belt_01'),
  cr_stall_1: adventure('Bld_Stall_01'), cr_stall_2: adventure('Bld_Stall_02'), cr_stall_3: adventure('Bld_Stall_03'), cr_stall_4: adventure('Bld_Stall_04'),
  cr_cover_1: adventure('Bld_Stall_Cover_01'), cr_cover_2: adventure('Bld_Stall_Cover_02'), cr_cover_3: adventure('Bld_Stall_Cover_03'), cr_cover_4: adventure('Bld_Stall_Cover_04'), cr_cover_5: adventure('Bld_Stall_Cover_05'),
};

const WARM = [1, 0.9, 0.72], BULB_LIGHT = [1, 0.74, 0.42];
const BOARDS = 'textures/palm_floorboards_03.png';
const CREAM = { color: [0.8, 0.73, 0.58], roughness: 0.7, name: 'carousel_cream' }, NAVY = { color: [0.07, 0.17, 0.25], roughness: 0.7, name: 'carousel_navy' };
const RED = { color: [0.55, 0.09, 0.07], roughness: 0.6, name: 'carousel_red' }, GOLD = { color: [0.82, 0.56, 0.16], roughness: 0.4, metallic: 0.4, name: 'carousel_gold' };
const STEEL = { color: [0.09, 0.09, 0.1], roughness: 0.6, metallic: 0.4, name: 'carousel_steel' }, UNDER = { color: [0.035, 0.03, 0.035], roughness: 0.95, name: 'carousel_under' };
const BULB = { color: [1, 0.86, 0.6], roughness: 1, emissive: [5.5, 3.9, 1.9], name: 'carousel_bulb' }, MIRROR = { color: [0.62, 0.78, 0.86], roughness: 0.2, metallic: 0.5, emissive: [0.12, 0.17, 0.2], name: 'carousel_mirror' };
const EDGE = { color: [1, 0.93, 0.74], roughness: 0.6, emissive: [0.5, 0.42, 0.26], name: 'carousel_edge' };
const HAZARD = { color: [1, 0.74, 0.04], roughness: 0.55, emissive: [0.3, 0.2, 0], name: 'carousel_bar_yellow' }, BLACK = { color: [0.03, 0.03, 0.035], roughness: 0.6, name: 'carousel_bar_black' };
const WALL_RED = { color: [0.8, 0.1, 0.1], roughness: 0.55, emissive: [0.16, 0.012, 0.012], name: 'carousel_gate_red' }, WALL_BAND = { color: [0.95, 0.9, 0.78], roughness: 0.6, emissive: [0.12, 0.11, 0.09], name: 'carousel_gate_band' };
const GO = { color: [0.3, 1, 0.5], roughness: 0.6, emissive: [0.5, 2.6, 0.9], name: 'carousel_door' }, JAMB = { color: [0.96, 0.94, 0.86], roughness: 0.6, emissive: [0.3, 0.3, 0.26], name: 'carousel_jamb' };
const BRICK = { color: [0.06, 0.055, 0.06], roughness: 0.95, name: 'carousel_pit' }, RIB = { color: [0.15, 0.12, 0.1], roughness: 0.9, name: 'carousel_pit_rib' }, SHELL = { color: [0.2, 0.205, 0.22], roughness: 0.92, name: 'carousel_shell' };
const CANVAS_RED = { color: [0.4, 0.07, 0.06], roughness: 0.9, name: 'carousel_canvas_red' }, CANVAS_CREAM = { color: [0.68, 0.61, 0.47], roughness: 0.9, name: 'carousel_canvas_cream' };

const rad = deg => deg * Math.PI / 180;
/** Where a point `far` metres out at `deg` degrees is, for an entity turned `deg` about the middle. */
const round = (far, deg) => [far * Math.cos(rad(deg)), -far * Math.sin(rad(deg))];
/** The outline of a part of a ring, `arc` radians wide about +x, about the point `about` metres out. */
function sector(inner, outer, arc, about) {
  const at = (r, turn) => [r * Math.cos(turn) - about, r * Math.sin(turn)], steps = Math.max(2, Math.ceil(arc / rad(5)));
  const sweep = (r, from, to) => Array.from({ length: steps + 1 }, (_, k) => at(r, from + (to - from) * k / steps));
  return [...sweep(outer, -arc / 2, arc / 2), ...sweep(inner, arc / 2, -arc / 2)];
}
const ball = (r, segments = 8) => lathe(Array.from({ length: 7 }, (_, k) => [Math.sin(k * Math.PI / 6) * r, -Math.cos(k * Math.PI / 6) * r]), segments);
/** `count` things round the y axis `far` metres out, the first `first` degrees round: [x, z, degrees]. */
const ringOf = (count, far, first = 0) => Array.from({ length: count }, (_, k) => { const deg = first + k * 360 / count; return [far * Math.sin(rad(deg)), far * Math.cos(rad(deg)), deg]; });

export default function ({ scene, add, place, box, sheet, lamp, material, texture, level, catalog, quat, root, KIT }) {
  const Y = level(STOREY);
  const mesh = (name, items) => { const file = `${KIT}/${name}.glb`; mergeGlb(path.join(root, file), name, items); scene.meshes.push({ name, gltf: file }); return name; };
  const falls = () => [{ type: 'FloorPiece', Storey: STOREY }];
  const origin = (key, cx, cz, yaw, o) => {
    const a = catalog[key], s = Array.isArray(o.scale) ? o.scale : [o.scale ?? 1, o.scale ?? 1, o.scale ?? 1], turn = rad(yaw);
    const mx = (a.min[0] + a.max[0]) / 2 * s[0], mz = (o.back ? a.min[2] : (a.min[2] + a.max[2]) / 2) * s[2];
    return [cx - (mx * Math.cos(turn) + mz * Math.sin(turn)), (o.up ?? 0) - (o.hung ? a.max[1] : a.min[1]) * s[1], cz - (-mx * Math.sin(turn) + mz * Math.cos(turn))];
  };
  /** A model by its bounds: (cx, cz) is the middle of its footprint (o.back: of its back face), o.up its foot over the floor (o.hung: its head). */
  const put = (key, cx, cz, yaw = 0, o = {}) => { if (!catalog[key]) return place(key, 0, 0); const [x, y, z] = origin(key, cx, cz, yaw, o); return place(key, x, z, yaw, { components: falls(), ...o, y: Y + y }); };
  const tall = (key, scale = 1) => catalog[key] ? (catalog[key].max[1] - catalog[key].min[1]) * scale : 0;
  const still = (name, items, o = {}) => add({ name: o.name || name, mesh: mesh(name, items), position: o.at || [0, Y, 0], rotation: quat(o.yaw || 0), scale: [1, 1, 1], castShadows: o.shadows ?? false, components: falls() });
  const piece = (name, meshName, kind, arm, o = {}) => add({ name, mesh: meshName, position: o.at || [0, Y, 0], rotation: quat(o.yaw || 0), scale: [1, 1, 1], castShadows: o.shadows ?? true, components: [{ type: 'CarouselPiece', Kind: kind, Arm: arm }] });

  texture('palm', 'floorboards_03');
  material('carousel_floor', { texture: `${KIT}/${BOARDS}`, color: [0.5, 0.42, 0.34, 1], roughness: 0.85 });

  // ---- the deck: two rings of wedges in two colours turn about, the rim's band, bolts, edge line and bulbs ----
  const ARC = Math.PI * 2 / WEDGES, SEAM = 0.012;
  const wedge = (name, inner, outer, tone, rim) => {
    const mid = (inner + outer) / 2, part = (r0, r1, y0, y1, look, o = {}) => ({ prim: extrude(sector(r0, r1, ARC - 2 * SEAM / mid, mid), y0, y1, o), at: [0, 0, 0], ...look });
    const items = [part(inner + SEAM, outer - (rim ? 0 : SEAM), -0.3, 0, tone, { bottom: true })];
    if (!rim) items.push(part(outer - 0.14, outer - SEAM, -0.02, 0.004, GOLD), part(inner + SEAM, inner + 0.2, -0.02, 0.004, GOLD));
    if (rim) {
      items.push(part(inner + SEAM, inner + 0.1, -0.02, 0.004, GOLD), part(outer - 0.62, outer - 0.2, -0.02, 0.004, RED), part(outer - 0.2, outer + 0.03, -0.02, 0.006, EDGE), part(outer - 0.03, outer + 0.03, -0.62, -0.02, RED, { bottom: true }), part(outer - 0.03, outer + 0.05, -0.12, -0.06, GOLD));
      for (let k = 0; k < 4; k++) {
        const turn = (k + 0.5) * ARC / 4 - ARC / 2, spot = r => [r * Math.cos(turn) - mid, r * Math.sin(turn)];
        items.push({ prim: lathe([[0.075, 0], [0.055, 0.035], [0, 0.045]], 6), at: [spot(outer - 0.41)[0], 0.004, spot(outer - 0.41)[1]], ...GOLD });
        items.push({ prim: ball(0.075, 6), at: [spot(outer + 0.07)[0], -0.34, spot(outer + 0.07)[1]], ...BULB });
      }
    }
    return mesh(name, items);
  };
  const boards = [[wedge('carousel_set_inner_a', HUB - 0.05, RING, CREAM, false), wedge('carousel_set_inner_b', HUB - 0.05, RING, NAVY, false)], [wedge('carousel_set_outer_a', RING, RADIUS, NAVY, true), wedge('carousel_set_outer_b', RING, RADIUS, CREAM, true)]];
  for (let ring = 0; ring < 2; ring++) for (let n = 0; n < WEDGES; n++) {
    const mid = ring ? (RING + RADIUS) / 2 : (HUB - 0.05 + RING) / 2, deg = (n + 0.5) * 360 / WEDGES, [x, z] = round(mid, deg);
    piece('carousel deck', boards[ring][n % 2], DECK, 0, { at: [+x.toFixed(4), Y, +z.toFixed(4)], yaw: deg, shadows: false });
  }

  // ---- the hub: a drum of mirrors under a gold cap, a ring of bulbs, the mast ----
  const FACETS = 12, facet = 2 * HUB * Math.tan(Math.PI / FACETS), MAST_TOP = CROWN + 0.3;
  const hub = mesh('carousel_set_hub', [
    { prim: extrude(ringOf(FACETS, HUB / Math.cos(Math.PI / FACETS), 180 / FACETS).map(([x, z]) => [x, z]).reverse(), 0, DRUM_TALL), at: [0, 0, 0], ...RED },
    ...ringOf(FACETS, HUB + 0.012).flatMap(([x, z, deg], k) => [
      { box: [facet - 0.1, DRUM_TALL - 0.3, 0.03], at: [x, DRUM_TALL / 2, z], yaw: deg, ...(k % 2 ? CREAM : NAVY) },
      { box: [facet * 0.5, DRUM_TALL - 0.5, 0.03], at: [x * 1.012, DRUM_TALL / 2, z * 1.012], yaw: deg, ...MIRROR },
    ]),
    { prim: lathe([[HUB + 0.1, 0], [HUB + 0.1, 0.1], [HUB + 0.02, 0.1]], 24), at: [0, 0, 0], ...GOLD },
    { prim: lathe([[HUB + 0.02, DRUM_TALL - 0.12], [HUB + 0.12, DRUM_TALL - 0.12], [HUB + 0.12, DRUM_TALL + 0.06], [0.55, DRUM_TALL + 0.5], [MAST + 0.1, DRUM_TALL + 0.62], [0, DRUM_TALL + 0.62]], 24), at: [0, 0, 0], ...GOLD },
    ...ringOf(18, HUB + 0.17).map(([x, z]) => ({ prim: ball(0.07, 6), at: [x, DRUM_TALL + 0.02, z], ...BULB })),
    ...Array.from({ length: 10 }, (_, k) => { const y0 = DRUM_TALL + 0.6 + k * (MAST_TOP - DRUM_TALL - 0.6) / 10, y1 = y0 + (MAST_TOP - DRUM_TALL - 0.6) / 10; return { prim: lathe([[MAST, y0], [MAST, y1]], 10), at: [0, 0, 0], ...(k % 2 ? RED : CREAM) }; }),
    ...[4.4, 7, 9.6].map(y => ({ prim: lathe([[MAST, y - 0.09], [MAST + 0.05, y - 0.09], [MAST + 0.05, y + 0.09], [MAST, y + 0.09]], 10), at: [0, 0, 0], ...GOLD })),
  ]);
  piece('carousel hub', hub, DECK, 0);

  // ---- the crown: hung from the ceiling over the mast, twelve gores, a valance, bulbs under its rim ----
  const GORES = 12, PEAK = CROWN + 1.15, rim = ringOf(GORES, CROWN_WIDE, 0), chord = 2 * CROWN_WIDE * Math.sin(Math.PI / GORES);
  still('carousel_set_crown', [
    ...rim.map(([x, z], k) => { const [nx, nz] = rim[(k + 1) % GORES], corners = [[x, CROWN + 0.45, z], [nx, CROWN + 0.45, nz], [0, PEAK, 0]]; return { prim: quad(corners, [[0, 0], [1, 0], [0.5, 1]], [x + nx, 2, z + nz]), at: [0, 0, 0], ...(k % 2 ? RED : CREAM) }; }),
    ...ringOf(GORES, CROWN_WIDE * Math.cos(Math.PI / GORES), 180 / GORES).map(([x, z, deg], k) => ({ box: [chord + 0.02, 0.45, 0.05], at: [x, CROWN + 0.225, z], yaw: deg, ...(k % 2 ? CREAM : RED) })),
    { prim: lathe([[MAST + 0.02, CROWN + 0.02], [CROWN_WIDE - 0.03, CROWN + 0.02]], GORES), at: [0, 0, 0], ...UNDER },
    { prim: lathe([[CROWN_WIDE + 0.04, CROWN - 0.04], [CROWN_WIDE + 0.09, CROWN - 0.04], [CROWN_WIDE + 0.09, CROWN + 0.05], [CROWN_WIDE + 0.04, CROWN + 0.05]], GORES), at: [0, 0, 0], ...GOLD },
    ...ringOf(24, CROWN_WIDE + 0.1, 7.5).map(([x, z]) => ({ prim: ball(0.09, 6), at: [x, CROWN - 0.1, z], ...BULB })),
    { prim: ball(0.22, 10), at: [0, PEAK + 0.16, 0], ...GOLD },
    { box: [0.08, Math.max(13.3 - PEAK - 0.3, 0.1), 0.08], at: [0, (13.3 + PEAK + 0.3) / 2, 0], ...STEEL },
  ]);
  lamp(0, Y + CROWN - 1.2, 0, BULB_LIGHT, 1.1, 14, { shadows: false, radius: 0.5 });

  // ---- the drop: the pit's wall with its ribs, its shell outside, the ride's drum in the middle, the glow below ----
  const DEEP = -13.4;
  still('carousel_set_pit', [
    { prim: lathe([[PIT, 0], [PIT, DEEP]], 48), at: [0, 0, 0], ...BRICK },
    ...[-1.1, -3.4, -6.4].map(y => ({ prim: lathe([[PIT, y + 0.12], [PIT - 0.16, y + 0.12], [PIT - 0.16, y - 0.12], [PIT, y - 0.12]], 48), at: [0, 0, 0], ...RIB })),
    { prim: lathe([[PIT + 0.4, DEEP], [PIT + 0.4, -0.3]], 48), at: [0, 0, 0], ...SHELL },
    { prim: lathe([[RADIUS - 1.2, DEEP], [RADIUS - 1.2, -1.6], [RADIUS - 0.5, -0.9], [RADIUS - 0.5, -0.34], [0, -0.34]], 32), at: [0, 0, 0], ...UNDER },
    ...[-2.6, -5.6].map(y => ({ prim: lathe([[RADIUS - 1.2, y - 0.1], [RADIUS - 1.1, y - 0.1], [RADIUS - 1.1, y + 0.1], [RADIUS - 1.2, y + 0.1]], 32), at: [0, 0, 0], ...RIB })),
  ], { name: 'carousel pit' });
  still('carousel_set_glow', [[RADIUS - 1.2, 8.4, 1], [8.4, 9.6, 0.5], [9.6, PIT, 0.2]].map(([inner, outer, much], k) => (
    { prim: lathe([[outer, 0], [inner, 0]], 40), at: [0, 0, 0], color: [0.02, 0.008, 0.004], emissive: [0.3, 0.07, 0.012].map(v => v * much), roughness: 1, name: 'carousel_glow_' + k })), { at: [0, Y - 8.5, 0], name: 'carousel glow' });

  // ---- the boardwalk round the pit, an eighth at a time, and its kerb in red and cream ----
  for (let k = 0; k < 8; k++) {
    const STEPS = 6, turnOf = j => rad(k * 45 + j * 45 / STEPS), onPit = t => [PIT * Math.cos(t), PIT * Math.sin(t)], onSquare = t => { const far = HALF / Math.max(Math.abs(Math.cos(t)), Math.abs(Math.sin(t))); return [far * Math.cos(t), far * Math.sin(t)]; };
    const [cx, cz] = [0.5, 0.5].map((_, c) => (onPit(turnOf(STEPS / 2))[c] + onSquare(turnOf(STEPS / 2))[c]) / 2), items = [];
    for (let j = 0; j < STEPS; j++) {
      const a = turnOf(j), b = turnOf(j + 1), corners = [onPit(a), onSquare(a), onSquare(b), onPit(b)].map(([x, z]) => [x - cx, 0, z - cz]), mid = (a + b) / 2;
      items.push({ prim: quad(corners, corners.map(([x, , z]) => [(x + cx) * 0.3, (z + cz) * 0.3]), [0, 1, 0]), at: [0, 0, 0], uri: BOARDS, color: [0.5, 0.42, 0.34], roughness: 0.85, name: 'carousel_boardwalk' });
      items.push({ prim: quad(corners.map(([x, , z]) => [x, -0.3, z]), corners.map(() => [0, 0]), [0, -1, 0]), at: [0, 0, 0], ...UNDER });
      items.push({ box: [2 * (PIT + 0.14) * Math.tan((b - a) / 2) + 0.01, 0.2, 0.28], at: [(PIT + 0.14) * Math.cos(mid) - cx, 0.1, (PIT + 0.14) * Math.sin(mid) - cz], yaw: Math.atan2(-Math.cos(mid), -Math.sin(mid)) * 180 / Math.PI, ...((k * STEPS + j) % 2 ? CANVAS_CREAM : RED) });
    }
    still('carousel_set_boardwalk_' + k, items, { at: [+cx.toFixed(4), Y, +cz.toFixed(4)], name: 'carousel boardwalk' });
  }
  box('carousel edge', [HALF - 0.15, Y - 0.32, 0], [0.3, 0.6, HALF * 2], 'concrete', { shadows: false, components: falls() });
  box('carousel edge', [0, Y - 0.32, HALF - 0.15], [HALF * 2 - 0.6, 0.6, 0.3], 'concrete', { shadows: false, components: falls() });

  // ---- the arms, along +z from the middle, out of sight until CarouselPiece has them ----
  const SPAN = RADIUS - HUB, STRIPES = 12, stripe = SPAN / STRIPES;
  const beam = mesh('carousel_set_bar', [
    ...Array.from({ length: STRIPES }, (_, k) => [
      { box: [THICK * 2, BAR_TALL - 0.2, stripe], at: [0, (BAR_TALL + 0.06) / 2, HUB + (k + 0.5) * stripe], ...(k % 2 ? BLACK : HAZARD) },
      { box: [THICK * 2 - 0.13, BAR_TALL - 0.06, stripe], at: [0, (BAR_TALL + 0.06) / 2, HUB + (k + 0.5) * stripe], ...(k % 2 ? BLACK : HAZARD) },
    ]).flat(),
    { box: [THICK * 2 + 0.08, BAR_TALL - 0.02, 0.1], at: [0, (BAR_TALL + 0.04) / 2, RADIUS + 0.05], ...STEEL },
    ...[4.4, 7.5].map(z => ({ box: [0.12, 0.07, 0.34], at: [0, 0.035, z], ...STEEL })),
    { prim: lathe([[HUB + 0.02, 0.07], [HUB + 0.2, 0.07], [HUB + 0.2, BAR_TALL - 0.02], [HUB + 0.02, BAR_TALL - 0.02]], 32), at: [0, 0, 0], ...STEEL },
  ]);
  const boom = mesh('carousel_set_boom', [
    { prim: lathe([[MAST + 0.03, BOOM - 0.12], [MAST + 0.2, BOOM - 0.12], [MAST + 0.2, BOOM + 0.14], [MAST + 0.03, BOOM + 0.14]], 16), at: [0, 0, 0], ...STEEL },
    { box: [0.16, 0.18, RADIUS + 0.1 - MAST], at: [0, BOOM, (RADIUS + 0.1 + MAST) / 2], ...STEEL },
    { box: [0.3, BOOM - 0.05, 0.14], at: [0, (BOOM + 0.05) / 2, RADIUS - 0.07], ...JAMB }, { box: [0.3, BOOM - 0.05, 0.12], at: [0, (BOOM + 0.05) / 2, HUB + 0.2 + 0.06], ...JAMB },
    ...Array.from({ length: 11 }, (_, k) => ({ prim: ball(0.06, 6), at: [0, BOOM + 0.15, 1 + k * 0.7], ...BULB })),
  ]);
  const wall = mesh('carousel_set_wall', [
    { box: [THICK * 2, 1, 1], at: [0, 0.55, 0.5], ...WALL_RED }, { box: [THICK * 2 + 0.03, 0.16, 1], at: [0, 0.86, 0.5], ...WALL_BAND },
    ...[1.42, 1.82, 2.2].map(y => ({ box: [0.1, 0.08, 1], at: [0, y, 0.5], ...WALL_BAND })),
    { box: [THICK * 2, 0.16, 1], at: [0, GATE_TALL - 0.08, 0.5], ...WALL_RED },
  ]);
  const door = mesh('carousel_set_door', [
    ...[-1, 1].flatMap(side => [
      { box: [THICK * 2 + 0.08, BOOM - 0.05, 0.16], at: [0, (BOOM + 0.05) / 2, side * (GAP_HALF + 0.08)], ...JAMB },
      ...[-1, 1].flatMap(face => Array.from({ length: 6 }, (_, k) => ({ prim: ball(0.065, 6), at: [face * (THICK + 0.06), 0.35 + k * 0.42, side * (GAP_HALF + 0.08)], ...BULB }))),
    ]),
    { box: [THICK * 2 - 0.06, 0.26, GAP_HALF * 2 + 0.3], at: [0, GATE_TALL + 0.15, 0], ...GO },
  ]);
  for (let i = 0; i < ARMS; i++) {
    if (KIND[i] === 1) { piece('carousel bar', beam, BEAM, i); continue; }
    piece('carousel gate boom', boom, BOOM_KIND, i); piece('carousel gate wall', wall, INNER, i); piece('carousel gate wall', wall, OUTER, i); piece('carousel gate door', door, DOOR, i);
  }

  // ---- the light: four lamps over the deck, two raking in from the walls ----
  for (const [x, z] of [[-4.6, -4.6], [4.6, -4.6], [-4.6, 4.6], [4.6, 4.6]]) lamp(x, Y + 12.5, z, WARM, 1.7, 24, { dir: [0, -1, 0], cone: 0.3, radius: 0.5 });
  lamp(BACK + 1.2, Y + 9.5, 6, WARM, 0.8, 38, { dir: [0.85, -0.45, -0.25], cone: 0.7, radius: 0.35, shadows: false });
  lamp(6, Y + 9.5, BACK + 1.2, WARM, 0.8, 38, { dir: [-0.25, -0.45, 0.85], cone: 0.7, radius: 0.35, shadows: false });

  // ---- the fairground in the wings: boards underfoot, striped canvas up the walls under a gold rail ----
  const WALL = BACK + 0.06, HIGH = 6;
  sheet('fairground floor', 'up', [WING_MID, Y, MID], [WING, SIDE], 'carousel_floor', 3, { components: falls() });
  sheet('fairground floor', 'up', [0, Y, WING_MID], [HALF * 2, WING], 'carousel_floor', 3, { components: falls() });
  const canvas = mesh('carousel_set_canvas', [
    ...Array.from({ length: SIDE }, (_, k) => ({ box: [1, HIGH, 0.05], at: [k + 0.5 - SIDE / 2, HIGH / 2, 0.025], ...(k % 2 ? CANVAS_CREAM : CANVAS_RED) })),
    { box: [SIDE, 0.22, 0.14], at: [0, HIGH + 0.11, 0.07], ...GOLD }, { box: [SIDE, 0.3, 0.1], at: [0, 0.15, 0.05], ...UNDER },
  ]);
  add({ name: 'fairground wall', mesh: canvas, position: [MID, Y, BACK + 0.03], rotation: quat(0), scale: [1, 1, 1], castShadows: false, components: falls() });
  add({ name: 'fairground wall', mesh: canvas, position: [BACK + 0.03, Y, MID], rotation: quat(90), scale: [1, 1, 1], castShadows: false, components: falls() });

  /** A stall with its cloth, its front toward the pit: `along` is where on the wall, `onX` which wall (the -x one). */
  const stall = (n, cover, along, onX) => {
    const key = 'cr_stall_' + n, yaw = onX ? 90 : 0, cx = onX ? BACK + 2.1 : along, cz = onX ? along : BACK + 2.1;
    if (!catalog[key]) return place(key, 0, 0);
    const [x, y, z] = origin(key, cx, cz, yaw, {});
    place(key, x, z, yaw, { y: Y + y, components: falls() }); place('cr_cover_' + cover, x, z, yaw, { y: Y + y, components: falls() });
    lamp(cx + (onX ? 1.2 : 0), Y + 2.2, cz + (onX ? 0 : 1.2), BULB_LIGHT, 0.9, 7, { shadows: false, radius: 0.25 });
  };
  stall(1, 1, -6.2, true); stall(2, 2, -2.2, true); stall(3, 3, 5.6, true); stall(4, 5, 9.6, true);
  stall(3, 3, -6.2, false); stall(4, 4, -2.2, false); stall(1, 1, 5.6, false);

  /** A lamp post on the boardwalk's far side with its light, and a string of lights to the next one. */
  const posts = [[-14.3, 10.5, 90], [-14.3, 2.4, 90], [-14.3, -5.8, 90], [-5.8, -14.3, 0], [2.4, -14.3, 0], [10.5, -14.3, 0]];
  posts.forEach(([x, z, yaw], k) => {
    put(k % 2 ? 'cr_pier_lamp_2' : 'cr_pier_lamp_1', x, z, yaw + (k % 2 ? 180 : 0), { shadows: false });
    lamp(x + 0.3, Y + 3.9, z + 0.3, BULB_LIGHT, 1.2, 9, { shadows: false, radius: 0.3 });
  });
  /** A string of lights from one spot to another (x, height over the floor, z), out of lengths of the 10 m one. */
  const string = (from, to) => {
    const span = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]), count = Math.max(1, Math.round(span / 9)), each = span / count, flat = Math.hypot(to[0] - from[0], to[2] - from[2]);
    const yaw = Math.atan2(-(to[2] - from[2]), to[0] - from[0]) * 180 / Math.PI, roll = Math.atan2(to[1] - from[1], flat) * 180 / Math.PI;
    for (let k = 0; k < count; k++) { const u = (k + 0.5) / count; place('cr_hang_3', from[0] + (to[0] - from[0]) * u, from[2] + (to[2] - from[2]) * u, yaw, { y: Y + from[1] + (to[1] - from[1]) * u - 0.9 * each / 10, roll, scale: each / 10, shadows: false, components: falls() }); }
  };
  for (const [a, b] of [[0, 1], [1, 2], [3, 4], [4, 5]]) string([posts[a][0], 4.1, posts[a][1]], [posts[b][0], 4.1, posts[b][1]]);
  for (const [x, z] of [[-13.6, -13.6], [12.5, -13.5], [-13.5, 12.5], [-10.3, -21.5], [-21.5, -10.3]]) {
    const far = Math.hypot(x, z), from = [x / far * (CROWN_WIDE + 0.1), CROWN - 0.05, z / far * (CROWN_WIDE + 0.1)];
    string(from, [x, 6.4, z]);
  }

  // ---- bunting under the gold rail ----
  for (let k = 0; k < 13; k++) {
    const t = BACK + 1.2 + k * 2.6;
    place('cr_bunting', t, WALL + 0.12, 0, { y: Y + HIGH - 0.05, scale: 1.04, shadows: false, components: falls() });
    place('cr_bunting', WALL + 0.12, t + 2.6, 90, { y: Y + HIGH - 0.05, scale: 1.04, shadows: false, components: falls() });
  }

  // ---- the -x wing: carts and games between the stalls ----
  put('cr_popcorn', -16.2, -8.6, 60, { scale: 1.15 }); put('cr_balloon_shapes', -15.5, -8.9, 20, { scale: 1.3 });
  put('cr_fortune_3', -20.4, 1.6, 90, {}); put('cr_fortune_1', -16.6, 0.2, 110, { scale: 1.1 });
  put('cr_hotdog', -16.4, 7.6, 100, {}); put('cr_balloon_heart', -15.4, 6.2, 0, { scale: 1.2 }); put('cr_balloon_heart', -15.2, 6.5, 70, { scale: 1.05 });
  put('cr_claw', -21, -10.3 + 1.6, 90, { scale: 1.15 }); put('cr_claw', -21, -10.3 - 1.6, 90, { scale: 1.15 });
  put('cr_bench_1', -15, -1.8, 90, { scale: 1.2 }); put('cr_bench_1', -15, 4.6, 90, { scale: 1.2 });
  put('cr_menu', -17.2, -4.4, 70, {}); put('cr_stand_3', -17.6, 3.6, 80, {});

  // ---- the -z wing ----
  put('cr_horse_game', 1.6, -19.6, 0, {}); put('cr_win_sign', 1.6, WALL + 0.25, 90, { up: 3.2, shadows: false });
  put('cr_shop_cart_1', 10.2, -19.4, 270, {}); put('cr_balloon_shapes', 8.6, -17.6, 200, { scale: 1.3 });
  put('cr_hoops', -10.3 + 1.5, -20.2, 0, {}); put('cr_hoops', -10.3 - 1.5, -20.2, 0, {});
  put('cr_kiosk', 6.4, -16.4, 0, {}); put('cr_umbrella_3', 6.4, -16.4, 0, {});
  put('cr_bench_1', -1.8, -15, 0, { scale: 1.2 }); put('cr_bench_1', 4.6, -15.6, 0, { scale: 1.2 });
  put('cr_fortune_1', -3.4, -16.4, 20, { scale: 1.1 }); put('cr_stand_5', -8.8, -16.8, 10, {});
  put('cr_popcorn', -0.6, -16.6, -30, { scale: 1.15 }); put('cr_balloon_heart', -0.1, -17, 0, { scale: 1.2 });

  // ---- the corner between the wings: the big wheel of fortune under its own light, a gazebo, a queue ----
  put('cr_fortune_2', -19, -19, 45, {}); lamp(-16.6, Y + 5.2, -16.6, WARM, 1.3, 12, { shadows: false, radius: 0.4 });
  put('cr_gazebo', -15.6, -20, 0, {}); put('cr_shop_cart_2', -20, -14.8, 90, {});
  for (let k = 0; k < 4; k++) { put('cr_queue_post', -15.4 + k * 0.05, -15.4 - k * 1.5 + 2.2, 0, {}); if (k < 3) put('cr_queue_belt', -15.4, -15.4 - k * 1.5 + 2.2 - 0.75, 0, { up: 0.8, shadows: false }); }
}
