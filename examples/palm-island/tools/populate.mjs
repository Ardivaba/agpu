// Palm Island with people in it: scene-populated.json / project-populated.json, the island as it is (scene.json) plus
// the people placed below, and the walker starting in the casino's foyer.
//   node examples/palm-island/tools/populate.mjs
//
// The people are Synty's Sidekick characters as Palm City has them (examples/synty: models/synty-chr/sidekick.glb
// with its clips, ragdoll/sidekick-skin.bin, ragdoll/sidekick-face.bin, copied here). Somebody placed by hand is a
// RagdollFigure with no ragdoll: it stands at its spot in a stance (Code/SyntyActs.gs), turns its head to the walker,
// blinks, and smiles if it is there to welcome.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bakeNav } from '../../synty/tools/bake-nav.mjs';
import { cardMesh } from './make-cards.mjs';
import { aquariums } from './aquarium.mjs';
import { CREW, STATIONS, ITEMS, SPOTS, GUESTS } from '../../synty/tools/kitchen-shift.mjs';
import { ROAMER } from '../../synty/tools/voice-story.mjs';
import { PLAYERS as POKER, CHAIRS as POKER_CHAIRS } from '../../synty/tools/poker-night.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const CITY = path.join(ROOT, '..', 'synty');

// [name, the body (models/synty-chr/sidekick.json), a woman, where (x, the floor's height, z), facing (degrees; 0: +Z), stance,
//  seated, the host who speaks for them (Code/SyntyHost.gs; -1: nobody), where they get down to from there (left, up, forward)]
// (a tenth: the slot machine they play, by its stool's name: Code/SyntyGambler.gs)
const PEOPLE = [
  // On her chair behind the reception counter of the casino's foyer, facing the foyer. The white blouse with the blue
  // collar and the blue skirt of the fifth civilian are the nearest the civilians have to a house uniform. The seat is
  // the chair's (its cushion is 0.47 m up; the sit pose's hips are 0.09 m lower than that asks, and 0.05 m further back).
  // Down, she is on the floor beside the chair: the strip behind the counter is 1.1 m deep (the counter's back at
  // x 26.28, the wall at 27.39) and the chair fills its middle; south of the chair there is 0.8 m of floor.
  ['Casino / Foyer / receptionist', 'moderncivilian_05', true, [26.8, 5.29, -12.9], -90, 0, true, 0, [-0.85, -0.09, -0.1]],
  // An old woman at the third slot machine of the main room, on its stool (the seat is 0.73 m up), at it all day.
  ['Casino / Gaming main / slots regular', 'elder_01', true, [30.9, 5.55, -6.63], 0, 0, true, 2, [0, 0, 0], 'Casino / Gaming main / slot stool 3'],
  // Marcus's father, at the fifth machine (its stool between two free ones: his son sits down beside him later).
  ['Casino / Gaming main / slots father', 'elder_02', false, [35.1, 5.55, -6.63], 0, 0, true, 4, [0, 0, 0], 'Casino / Gaming main / slot stool 5'],
  // A couple on the second sofa of the aquarium lounge (the one further from the foyer), its back to the tank: side by
  // side, each turned a little to the other. The cushion is 0.42 m up.
  ['Casino / Gaming main / sofa woman', 'belle_01', true, [29.5, 5.27, -20.57], 24, 0, true, 5, [0, 0, 0]],
  ['Casino / Gaming main / sofa man', 'beau_01', false, [30.5, 5.27, -20.57], -24, 0, true, 6, [0, 0, 0]],
  // Nigel and Clive, side by side at the far row's first two machines, each at his own and neither glad of the other.
  ['Casino / Gaming main / slots rival a', 'rival_01', false, [38.4, 5.55, -16.63], 0, 0, true, 7, [0, 0, 0], 'Casino / Gaming main / slot stool 7'],
  ['Casino / Gaming main / slots rival b', 'rival_02', false, [40, 5.55, -16.63], 0, 0, true, 8, [0, 0, 0], 'Casino / Gaming main / slot stool 8'],
  // The blackjack table (at 32.5, -13.4; its straight edge the dealer's, its curve out to z -12): the dealer standing
  // close up to it (her chair is taken away), two players on its first and third chairs, drawn right up to it so
  // that their hands reach the felt (tall chairs: the seat is 0.82 m up).
  ['Casino / Gaming main / blackjack dealer', 'dealer_01', true, [32.5, 5.2, -13.66], 0, 0, false, 9, [0, 0, 0]],
  ['Casino / Gaming main / blackjack high roller', 'gambler_01', false, [31.55, 5.64, -11.81], 180, 0, true, 10, [0, 0, 0]],
  ['Casino / Gaming main / blackjack careful man', 'gambler_02', false, [33.45, 5.64, -11.81], 180, 0, true, 11, [0, 0, 0]],
  // The counting room's first two workstations (a desk along the north wall, its chair south of it, drawn up to
  // z -31.35; the seat is 0.5 m up): the cash handlers, in the house's waistcoat and its blouse.
  ['Casino / Counting / cash handler 1', 'dealer_01', true, [8.25, 5.32, -31.4], 180, 0, true, 12, [0, 0, 0]],
  ['Casino / Counting / cash handler 2', 'moderncivilian_05', true, [11.45, 5.32, -31.4], 180, 0, true, 13, [0, 0, 0]],
];
// Two people sat together, talking between themselves (Code/SyntyCouple.gs): [the first's name, the second's]. They
// are placed above (seated, turned a little to each other) and have nobody speaking for them but this.
// (the third: their script, tools/voice-story.mjs's COUPLES; the fourth: the voice they are heard on)
const COUPLES = [['Casino / Gaming main / sofa woman', 'Casino / Gaming main / sofa man', 0, 48], ['Casino / Gaming main / slots rival a', 'Casino / Gaming main / slots rival b', 1, 51]];
// What is heard where it stands (Code/SyntyHum.gs): [an entity of the scene, how far above its place, the tone].
const HUMS = [['Casino / Gaming main / aquarium 1', 1.3, 1], ['Casino / Gaming main / aquarium 2', 1.3, 0.94]];
// A blackjack table that plays itself (Code/SyntyBlackjack.gs): [the table, the dealer's name, the one who dares, the
// one who does not, the chairs the two sit on and how far each is drawn up to the table (metres), the chair between
// them]. The three are placed above; the deck is 52 cards of tools/make-cards.mjs, each a thing of its own
// (Code/SyntyCard.gs). The chair between them is the walker's to take (it keeps its PalmCasinoStation): whoever sits
// there is the table's guest and is dealt in; their bet is a pile of chips of the table's own kind (Code/SyntyStake.gs)
// and their hands are a screen (Code/PalmBlackjack.gsx).
const TABLES = [['Casino / Gaming main / blackjack table', 'Casino / Gaming main / blackjack dealer', 'Casino / Gaming main / blackjack high roller', 'Casino / Gaming main / blackjack careful man',
  ['Casino / Gaming main / blackjack player chair 1', 'Casino / Gaming main / blackjack player chair 3'], 0.55, 'Casino / Gaming main / blackjack player chair 2']];
// Somebody counting money at a workstation of the counting room (Code/SyntyCounter.gs; the wad that goes round is
// Code/SyntyWad.gs): [the handler's name, the station's number (its chair, machine, stack waiting and counted pile
// are the scene's "Casino / Counting / ... <number>")]. The handlers are placed above, on their chairs drawn up.
const COUNTERS = [['Casino / Counting / cash handler 1', 1], ['Casino / Counting / cash handler 2', 2]];
// The upstairs kitchen's crew (Code/SyntyKitchen.gs; the shift they work is examples/synty/tools/kitchen-shift.mjs,
// in the script's order): [the name, the body, the person]. And where the script's stations are on this floor
// (x, z, the way one stands there in degrees; the floor is 8.31 m up): the pass along the kitchen's south wall, the
// preparation island in its middle, the wash-up along its north wall, the west wall's counters, the door to the
// service corridor; the restaurant's tables and its waiter station across the corridor.
const CREW_BODIES = [['Casino / Upper / Kitchen / head chef', 'chef_01', 14], ['Casino / Upper / Kitchen / line cook', 'cook_01', 15], ['Casino / Upper / Kitchen / prep cook', 'cook_02', 16],
  ['Casino / Upper / Kitchen / manager', 'manager_01', 17], ['Casino / Upper / Restaurant / lead server', 'server_01', 18], ['Casino / Upper / Restaurant / server', 'server_02', 19]];
const UPPER = 8.31;
const STATION_AT = { pass_chef: [9.7, -16.55, 180], pass_pick_a: [11.3, -16.55, 180], pass_pick_b: [8.2, -16.55, 180], island_n: [9.9, -22.05, 0], island_s: [9.3, -19.3, 180], plating: [10.8, -19.3, 180],
  clean: [9.4, -23.45, 180], fridge: [11.4, -23.6, 180], sink: [7.2, -23.45, 180], dirty: [6.2, -23.45, 180], reheat: [6.55, -19.8, -90], coffee: [6.7, -21.6, -90], door_in: [16.4, -18.75, 90], office: [15.6, -17.0, -90],
  grill: [6.7, -18.6, -90], stove: [6.72, -16.38, -90], crates: [16.45, -21.8, 90], island_e: [12.2, -20.7, -90],
  t1: [23.4, -11.75, 180], t2: [28.6, -11.75, 180], t3: [23.4, -8.5, 0], t5: [32.6, -12.4, 90], t6: [32.6, -6.6, 90], waiter_station: [21.6, -8.9, -90], corridor: [18.75, -15.0, 0] };
// Where things lie (the script's spots: x, y, z, degrees): the clean stacks, the dirty pile and the sink on the north
// wall; the microwave's inside; the plating counter (the island's south row, east end), the sauce's and the cover's
// own places, the bowl what is cut goes into; the pass; the covers of the restaurant's tables; the grill's bars and
// the stove's two pans; the two boards; the waiters' sideboard.
const TOP = 9.2596, TABLE_TOP = 8.30631 + 0.75 + 0.003, GRILL = [5.76, -18.2], STOVE = [5.78, -16.38], HOT = 8.31 + 1.045, PAN = 8.31 + 1.055;
const SPOT_AT = { clean_a: [9.15, TOP, -24.14, 0], clean_b: [9.7, TOP, -24.14, 0], dirty: [6.2, TOP, -24.12, 0], sink: [7.2, TOP - 0.12, -24.3, 0], micro: [5.81, TOP + 0.06, -19.7, 90],
  plate_a: [10.3, TOP, -19.9, 0], plate_b: [10.8, TOP, -19.9, 0], plate_c: [11.3, TOP, -19.9, 0], sauce_home: [11.66, TOP, -19.9, 0], lid_home: [11.95, TOP, -15.7, 0], mise: [11.6, TOP + 0.03, -20.65, 0],
  pass_1: [8.45, TOP, -15.9, 0], pass_2: [10.33, TOP, -15.9, 0], pass_3: [11.42, TOP, -15.9, 0],
  t1a: [23.96, TABLE_TOP, -13.22, 0], t1b: [22.84, TABLE_TOP, -13.22, 0], t1c: [22.84, TABLE_TOP, -12.58, 0], t2a: [28.04, TABLE_TOP, -13.22, 0], t2b: [29.16, TABLE_TOP, -13.22, 0], t2c: [29.16, TABLE_TOP, -12.58, 0],
  t3a: [23.96, TABLE_TOP, -7.22, 0], t5a: [33.5, TABLE_TOP, -12.1, 0], t6a: [33.5, TABLE_TOP, -6.3, 0], t6b: [33.5, TABLE_TOP, -6.9, 0],
  grill_a: [5.98, HOT, -18.42, 90], grill_b: [5.98, HOT, -18.78, 90], grill_c: [5.66, HOT, -18.6, 90],
  stove_a: [STOVE[0] + 0.25, PAN + 0.02, STOVE[1] - 0.22, 90], stove_b: [STOVE[0] + 0.25, PAN + 0.02, STOVE[1] + 0.22, 90],
  board_s: [9.21, TOP + 0.02, -19.76, 180], board_n: [9.99, TOP + 0.02, -21.59, 0], jug_home: [20.6, TOP, -9.1, 0],
  // the dessert menu on the waiters' sideboard, and where it is laid on table six (toward the server's side of it)
  menu_home: [20.6, TOP, -8.7, 20], t6m: [33.12, TABLE_TOP, -6.6, 80] };
// What each kind of thing is: [the mesh, its scale, degrees it is turned on what it lies on]; what changes (food on
// the heat, what is cut on a board) is two, before and after: the Shops pack's salmon fillets, its patties for a steak,
// its tomato and its onion whole and sliced.
const ITEM_MESH = { plate: [['up_kitchen_plate', 1, 0]], fish: [['up_f_fillet', 0.5, 20], ['up_f_fillet2', 0.33, 20]], steak: [['up_f_patty_raw', 1.15, 0], ['up_f_patty', 1.15, 0]],
  lid: [['up_food_lid', 1.08, 0]], sauce: [['up_food_sauce', 0.75, 0]], tomato: [['up_f_tomato', 0.75, 0], ['up_f_tomato_cut', 0.7, 20]], onion: [['up_f_onion', 0.75, 0], ['up_f_onion_cut', 0.85, 20]],
  jug: [['up_k_jug', 0.8, 0]], menu: [['up_k_menu', 1, 0]] };
// What the kitchen's things take the place of (the scene's own loose plates where the stacks and the plating are).
const KITCHEN_CLEARED = /^Casino \/ Upper \/ Kitchen \/ (plating position (one|two)|completed cold platter|clean plate stack [123]|returned crockery bowl)$/;
// The hot line along the west wall, south of the microwave (the Shops pack's): the grill and the stove, a hood over
// each, a pan on two of the stove's burners; the Farm pack's crates by the east wall, where deliveries come in; and
// what stands about on the worktops. [the mesh, x, y above the floor, z, degrees, scale, true: it stands in the way].
const LINE = [['up_k_grill', GRILL[0], 0, GRILL[1], 90, 1, true], ['up_k_hood', 5.19, 1.95, GRILL[1], 90, 1], ['up_k_stove', STOVE[0], 0, STOVE[1], 90, 1, true], ['up_k_hood', 5.19, 1.95, STOVE[1], 90, 1],
  ['up_k_pan', STOVE[0] + 0.25, 1.055, STOVE[1] - 0.22, -90, 0.7], ['up_k_pan', STOVE[0] + 0.25, 1.055, STOVE[1] + 0.22, -90, 0.7], ['up_k_pot', STOVE[0] - 0.28, 1.055, STOVE[1] - 0.62, 20, 0.7],
  ['up_c_onions', 17.1, 0, -21.2, -90, 1, true], ['up_c_carrots', 17.1, 0, -22.4, -90, 0.9, true], ['up_c_potatoes', 17.1, 0.58, -21.2, -80, 1],
  ['up_k_oil', 11.62, 0.9496, -20.12, 0, 0.8], ['up_k_salt', 11.5, 0.9496, -20.22, 0, 0.9], ['up_k_pepper', 11.72, 0.9496, -20.22, 0, 0.9], ['up_k_bowl', 11.6, 0.9496, -20.65, 0, 1],
  ['up_f_lettuce', 8.92, 0.9496, -19.9, 30, 0.8], ['up_f_carrot', 10.38, 0.9496, -21.42, 70, 0.7], ['up_f_carrot', 10.46, 0.9496, -21.5, 95, 0.7]];
// The restaurant's guests (kitchen-shift.mjs: GUESTS, who sit all night): the chair each has ([the table's number, the
// side of it, the chair's x]: the scene's "table <n> <side> dining chair"), drawn up to the table; their persons follow
// one another from GUEST_FIRST. The plate of each is set at their cover (SPOT_AT above: the script's spot of theirs).
// What stood on table one before anybody sat there makes way.
const GUEST_CHAIRS = { verity: [1, 'north', 23.96], nell: [1, 'north', 22.84], gordon: [1, 'south', 22.84], jun: [2, 'north', 28.04], rosa: [2, 'north', 29.16], tom: [2, 'south', 29.16],
  vance: [3, 'north', 23.96], abernathy: [5, 'south', 33.5], joel: [6, 'south', 33.5], mina: [6, 'north', 33.5] };
const GUEST_FIRST = 20, DRAWN_UP = 0.14, CHAIR_SEAT = 0.485, SIT_HIPS = 0.38, GUEST_VOICES = 70;
const FLOOR_CLEARED = /^Casino \/ Upper \/ Restaurant \/ table 1 (sushi lunch|tea cup|second lunch|second tea cup)$/;
// Who chops (the kitchen's seats 1 and 2): [the seat, the station they chop at, the knife, its scale, how far its
// handle's middle is behind where the blade begins]. The board is before them, the knife lies by their right hand.
const CHOPPERS = [[1, 'island_s', 'up_k_knife', 0.5, 0.035], [2, 'island_n', 'up_k_cleaver', 0.55, 0.04]];
// The gaming hall's jukebox (Code/SyntyJukebox.gs; the Office pack's, front to its own +Z): against the west face of
// the lift core's wall, between the hall's corner and the lift, its front to the room: [x, the floor, z, degrees].
const JUKEBOX = [36.99, 5.2, -14.25, -90], JUKEBOX_VOICE = 80;
// The weekly game in the poker salon upstairs (Code/SyntyPoker.gs; the night they play is
// examples/synty/tools/poker-night.mjs). The salon had three tables: the one nearest its doors (POKER_GONE) is
// gone with its chairs and the lamp that hung low over it, and where it stood is the room's standing space. The game
// is at POKER_TABLE: the chair each of the script's places has there (the scene's "table <n> <seat> chair"; the
// dealer's is drawn up to the table's cut-out, POKER_DRAWN metres), and where things lie on the table (its own
// metres: x east, z south; the dealer's side, with the chip tray let into it, is the south one; the felt is 0.9218 m
// up, and begins 0.24 m in from the rim). Their persons follow one another from POKER_FIRST. The cards and chips
// the room had lying on that table make way for the game's own.
const POKER_SALON = 'Casino / Upper / Poker salon / ', POKER_TABLE = 1, POKER_GONE = 3, POKER_FIRST = 30, POKER_VOICE = 81, POKER_DRAWN = 0.11;
const POKER_SEATS = { vance: 'player 1 1', mort: 'player -1 1', marisol: 'player -1 2', declan: 'player -1 3', felix: 'dealer' };
const POKER_FELT = 0.925, POKER_LAID = { Middle: [0, POKER_FELT, 0.22], PotPlace: [0, POKER_FELT, 0.05], MuckPlace: [-0.52, POKER_FELT, 0.36], DeckPlace: [0.47, POKER_FELT, 0.4] };
const POKER_CLEARED = new RegExp(`^${POKER_SALON}(poker table ${POKER_GONE}|felt contact ${POKER_GONE}|table ${POKER_GONE} .*|table ${POKER_TABLE} (dealer deck|player hand \\d|chip stack \\d \\d|central pot))$`);
// A word between a walker and somebody at a machine (Code/SyntyVisit.gs): [the walker's name, the player's name]. The
// walker stands at the player's left shoulder, turned to them.
const VISITS = [['Casino / Foyer / guest', 'Casino / Gaming main / slots father']];
// Somebody who walks about (Code/SyntyStroll.gs: the legs of the figure with the same Person): [name, the body, where
// they start (x, the floor's height, z), facing, how far they wander, the person]. Anybody placed can have legs.
const WALKERS = [
  // a guest in the casino's foyer, between the entrance, the waiting chairs and the counter
  ['Casino / Foyer / guest', 'moderncivilian_04', [22.6, 5.2, -10.6], 90, 4.2, 1],
];
// what each is called (the receptionist's name is also the host's in examples/synty/tools/voice-story.mjs: her subtitles carry it)
const CALLED = { 'Casino / Foyer / receptionist': 'Sofia', 'Casino / Foyer / guest': 'Marcus', 'Casino / Gaming main / slots regular': 'Dolores', 'Casino / Corridor / officer': 'Officer Reyes', 'Casino / Gaming main / slots father': 'Walter', 'Casino / Gaming main / sofa woman': 'Nina', 'Casino / Gaming main / sofa man': 'Theo', 'Casino / Gaming main / slots rival a': 'Nigel', 'Casino / Gaming main / slots rival b': 'Clive',
  'Casino / Gaming main / blackjack dealer': 'Camille', 'Casino / Gaming main / blackjack high roller': 'Ray', 'Casino / Gaming main / blackjack careful man': 'Howard',
  'Casino / Counting / cash handler 1': 'Ines', 'Casino / Counting / cash handler 2': 'Priya',
  ...Object.fromEntries(CREW_BODIES.map(([name], k) => [name, CREW[k].name])) };
const ROAMERS = [];
const guestName = g => 'Casino / Upper / Restaurant / guest ' + g.key;
// Somebody who keeps a line (Code/SyntyGuard.gs; the legs are SyntyStroll's): [name, the body, the post (x, the floor's
// height, z), facing, the person, the line's middle, its length, the way in past it, the kept ground (x and z, least and most)].
const GUARDS = [
  // The staff corridor (x 17.5 .. 20) runs north from the foyer's side; its far end has the doors to the cash counting
  // room (west, z -29.25 .. -28.25) and the vault's lobby (east, z -26.75 .. -25.75). The line is short of both, the
  // officer a pace behind it; kept are the corridor's end, the counting room and the vault with its lobby.
  ['Casino / Corridor / officer', 'modernpolice_09', [18.75, 5.2, -24.3], 0, 3, [18.75, 5.2, -23], 2.3, [0, 0, -1], [5.2, -34.9], [34.9, -23]],
];
// Somebody who goes to play the slots when their small talk is over (Code/SyntyGambler.gs, Arrives): [the walker's
// name]. Any stool nobody is placed on will do.
const PLAYERS = ['Casino / Foyer / guest'];
// a chair somebody sits on stays where it is: it is no loose body while they do
const SEATS = ['Casino / Foyer / receptionist chair', 'Casino / Gaming main / slot stool 3', 'Casino / Gaming main / slot stool 5', 'Casino / Gaming main / aquarium lounge sofa 2', 'Casino / Gaming main / slot stool 7', 'Casino / Gaming main / slot stool 8'];
// what each host minds on their counter (entities of scene.json, by name)
const thing = name => { const e = JSON.parse(fs.readFileSync(path.join(ROOT, 'scene.json'), 'utf8')).entities.find(e => e.name === name); if (!e) throw new Error('no ' + name); return e.id; };
const MINDS = [{ Bell: thing('Casino / Foyer / service bell'), Screen: thing('Casino / Foyer / reception computer') }];
const START = { at: [22.4, 5.25, -8.2], yaw: 143 };   // just inside the casino's main entrance, turned to the reception counter

function glbImages(file) {
  const b = fs.readFileSync(file), n = b.readUInt32LE(12);
  return (JSON.parse(b.toString('utf8', 20, 20 + n)).images || []).map(i => i.uri).filter(Boolean);
}
function glbBounds(file) {
  const b = fs.readFileSync(file), n = b.readUInt32LE(12), J = JSON.parse(b.toString('utf8', 20, 20 + n));
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const m of J.meshes) for (const p of m.primitives) { const a = J.accessors[p.attributes.POSITION]; for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], a.min[k]); max[k] = Math.max(max[k], a.max[k]); } }
  return { min, max };
}
const SyntyActsHandsOnHips = 2;   // Code/SyntyActs.gs
function copy(rel) {
  const to = path.join(ROOT, rel);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(path.join(CITY, rel), to);
}

const scene = JSON.parse(fs.readFileSync(path.join(ROOT, 'scene.json'), 'utf8'));
const city = JSON.parse(fs.readFileSync(path.join(CITY, 'scene-alley.json'), 'utf8'));
const bodies = JSON.parse(fs.readFileSync(path.join(CITY, 'models/synty-chr/sidekick.json'), 'utf8')).bodies;

copy('models/synty-chr/sidekick.glb');
for (const uri of glbImages(path.join(CITY, 'models/synty-chr/sidekick.glb'))) copy(path.join('models/synty-chr', uri));
for (const data of ['ragdoll/sidekick-skin.bin', 'ragdoll/sidekick-face.bin', 'ragdoll/sidekick-build.bin', 'ragdoll/sidekick-joints.bin']) copy(data);

const skin = city.entities.find(e => e.components?.some(c => c.type === 'RagdollSkin'));
scene.entities.push(structuredClone(skin));
// Anybody placed can be knocked down or shot (Code/RagdollPlay.gs): they become a ragdoll of the city's solver as they
// sit or stand, with its brain for what a body does then. Nobody is a ragdoll before that, and the toys are off (the
// keys are the island's).
['Ragdoll', 'RagdollBrain', 'RagdollPlay'].forEach((type, k) => {
  const theirs = city.entities.find(e => e.components?.some(c => c.type === type));
  if (!theirs) throw new Error('the city has no ' + type);
  const mine = structuredClone(theirs);
  if (type === 'RagdollPlay') Object.assign(mine.components.find(c => c.type === type), { BeachCount: 0, CityCount: 0, NearCount: 0, Toys: false, MaxLive: 64 });
  mine.id = 719100 + k; mine.editorId = 'populated:' + type;
  scene.entities.push(mine);
});
PEOPLE.forEach(([name, body, woman, at, yaw, stance, seated, person, duck, plays], k) => {
  const index = bodies.findIndex(b => b.name === body);
  if (index < 0) throw new Error('no body ' + body);
  const mesh = { name: 'chr_' + body, gltf: 'models/synty-chr/sidekick.glb', node: bodies[index].node };
  if (!scene.meshes.some(m => m.name === mesh.name)) scene.meshes.push(structuredClone(mesh));
  scene.entities.push({ id: 701000 + k, name, position: [0, 0, 0], mesh: mesh.name, castShadows: true, editorId: `populated:${name}`,
    components: [{ type: 'RagdollFigure', Ragdoll: -1, ChartPosition: at, Yaw: yaw, Clip: -1, ClipSpeed: 1, Lods: false, HideWithoutRagdoll: false, Body: index, Level: true, Stance: stance, Woman: woman, Welcoming: true, Seated: seated, Person: person, DuckStep: duck || [0, 0, 0] }] });
  if (plays) {
    const stool = scene.entities.find(e => e.name === plays), cabinet = scene.entities.find(e => e.name === plays.replace('stool', 'cabinet'));
    if (!stool || !cabinet) throw new Error('no ' + plays);
    stool.components = stool.components.filter(c => c.type !== 'PalmCasinoStation');
    const strips = {};
    for (const e of scene.entities) for (const c of e.components || []) if (c.type === 'PalmCasinoReel' && c.Station === stool.id)
      strips['Reel' + c.Index] = [c.Symbols0, c.Symbols1, c.Symbols2].map(four => four.reduce((n, digit) => n * 10 + digit, 0));
    if (Object.keys(strips).length !== 5) throw new Error(plays + ' has no five reels');
    scene.entities.push({ id: 701700 + k, name: name + ' / play', position: [0, 0, 0], editorId: `populated:${name}:play`,
      components: [{ type: 'SyntyGambler', Person: person, Station: stool.id, Machine: [cabinet.position[0], cabinet.position[1] + 1.2, cabinet.position[2]], ...strips }] });
    return;
  }
  if (COUPLES.some(c => c.includes(name)) || TABLES.some(t => t.includes(name)) || COUNTERS.some(c => c[0] === name)) return;
  if (person >= 0) scene.entities.push({ id: 701500 + k, name: name + ' / voice', position: [0, 0, 0], editorId: `populated:${name}:voice`,
    components: [{ type: 'SyntyHost', Person: person, Spot: [at[0], at[1] + (seated ? 1.2 : 1.6), at[2]], ...MINDS[person] }] });
});
WALKERS.forEach(([name, body, at, yaw, roam, person], k) => {
  const index = bodies.findIndex(b => b.name === body);
  if (index < 0) throw new Error('no body ' + body);
  const mesh = { name: 'chr_' + body, gltf: 'models/synty-chr/sidekick.glb', node: bodies[index].node };
  if (!scene.meshes.some(m => m.name === mesh.name)) scene.meshes.push(structuredClone(mesh));
  scene.entities.push({ id: 702000 + k, name, position: [0, 0, 0], mesh: mesh.name, castShadows: true, editorId: `populated:${name}`,
    components: [{ type: 'RagdollFigure', Ragdoll: -1, ChartPosition: at, Yaw: yaw, Clip: -1, ClipSpeed: 1, Lods: false, HideWithoutRagdoll: false, Body: index, Level: true, Stance: 0, Woman: !!bodies[index].feminine, Person: person }] });
  scene.entities.push({ id: 702500 + k, name: name + ' / legs', position: [0, 0, 0], editorId: `populated:${name}:legs`,
    components: [{ type: 'SyntyStroll', Person: person, Home: at, HomeYaw: yaw, Roam: roam }] });
});
GUARDS.forEach(([name, body, at, yaw, person, line, length, beyond, least, most], k) => {
  const index = bodies.findIndex(b => b.name === body);
  if (index < 0) throw new Error('no body ' + body);
  const mesh = { name: 'chr_' + body, gltf: 'models/synty-chr/sidekick.glb', node: bodies[index].node };
  if (!scene.meshes.some(m => m.name === mesh.name)) scene.meshes.push(mesh);
  scene.entities.push({ id: 704000 + k * 10, name, position: [0, 0, 0], mesh: mesh.name, castShadows: true, editorId: `populated:${name}`,
    components: [{ type: 'RagdollFigure', Ragdoll: -1, ChartPosition: at, Yaw: yaw, Clip: -1, ClipSpeed: 1, Lods: false, HideWithoutRagdoll: false, Body: index, Level: true, Stance: SyntyActsHandsOnHips, Woman: !!bodies[index].feminine, Person: person }] });
  scene.entities.push({ id: 704001 + k * 10, name: name + ' / legs', position: [0, 0, 0], editorId: `populated:${name}:legs`,
    components: [{ type: 'SyntyStroll', Person: person, Home: at, HomeYaw: yaw, Roam: 0, Rest: SyntyActsHandsOnHips, Walks: 1.5, Runs: 3.4 }] });
  scene.entities.push({ id: 704002 + k * 10, name: name + ' / watch', position: [0, 0, 0], editorId: `populated:${name}:watch`,
    components: [{ type: 'SyntyGuard', Person: person, Post: at, PostYaw: yaw, LineAt: line, Beyond: beyond, ZoneMin: least, ZoneMax: most, Way: k }] });
  // the line: a red strip on the floor (the door trim's bar, laid flat across the way)
  const bar = scene.meshes.find(m => m.name === 'casino_door_rebate'), box = glbBounds(path.join(ROOT, bar.gltf));
  const size = [0, 1, 2].map(a => box.max[a] - box.min[a]), want = [length, 0.012, 0.14];
  if (size[0] < size[1] || size[0] < size[2]) throw new Error('the bar does not lie along x');
  const scale = want.map((w, a) => w / size[a]), middle = [0, 1, 2].map(a => (box.min[a] + box.max[a]) / 2 * scale[a]);
  const along = Math.abs(beyond[2]) > 0.5;   // the way in is along z: the strip lies along x as the bar does
  if (!scene.materials.some(m => m.name === 'restricted_line')) scene.materials.push({ name: 'restricted_line', roughness: 0.55, color: [0.86, 0.04, 0.05, 1] });
  scene.entities.push({ id: 704003 + k * 10, name: name + ' / line', mesh: bar.name, material: 'restricted_line', castShadows: false, editorId: `populated:${name}:line`,
    position: along ? [line[0] - middle[0], line[1] + 0.001 - box.min[1] * scale[1], line[2] - middle[2]] : [line[0] - middle[2], line[1] + 0.001 - box.min[1] * scale[1], line[2] + middle[0]],
    rotation: along ? [0, 0, 0, 1] : [0, Math.SQRT1_2, 0, Math.SQRT1_2], scale });
});
COUNTERS.forEach(([name, number], k) => {
  const of = what => { const e = scene.entities.find(e => e.name === `Casino / Counting / ${what} ${number}`); if (!e) throw new Error(`no counting ${what} ${number}`); return e; };
  const person = PEOPLE.find(p => p[0] === name), chair = of('cash handler chair'), machine = of('note counting machine'), waiting = of('notes awaiting count'), pile = of('sorted cash');
  // the chair drawn up under them and staying there
  chair.position = [person[3][0], chair.position[1], person[3][2] + 0.05];
  chair.body.type = 'static';
  // The station as somebody who works at it would have it, all of it within a seated arm's reach (the room has the
  // machine 0.7 m off to one side): the machine before their left hand, its front to them, the notes waiting left of
  // it, the counted pile to the right. A place is given as they have it: to their left, ahead (metres from the seat).
  const seat = person[3], facing = person[4] * Math.PI / 180;
  if (person[4] !== 180) throw new Error('a counting station faces north: the machine is not turned');
  const put = (left, ahead, up = 0) => [seat[0] + left * Math.cos(facing) + ahead * Math.sin(facing), machine.position[1] + up, seat[2] - left * Math.sin(facing) + ahead * Math.cos(facing)];
  const AWAIT = [0.57, 0.46], PILE = [-0.497, 0.6];
  machine.position = put(0.12, 0.53);
  waiting.position = put(...AWAIT);
  pile.position = put(...PILE);
  // (the wad on the stack lies across the palm of the hand that comes for it, the left, and the stack lies as it does:
  // a hand is turned half the way its arm lies: Code/SyntyCounter.gs)
  const lies = (person[4] + 90 + 0.5 * Math.atan2(AWAIT[0] - 0.18, AWAIT[1] - 0.02) * 180 / Math.PI) * Math.PI / 360;
  waiting.rotation = [0, Math.sin(lies), 0, Math.cos(lies)];
  for (const e of [machine, waiting, pile]) if (e.body) e.body.type = 'static';
  // where a wad lies (the middle of its underside): on the stack (its top is 0.06 m up), in the hopper's recess at the
  // machine's back, in the tray at its front, on the near corner of the pile (0.268 m up, and level there)
  const supply = put(...AWAIT, 0.06), hopper = [machine.position[0] - 0.01, machine.position[1] + 0.25, machine.position[2] - 0.06], tray = [machine.position[0], machine.position[1] + 0.035, machine.position[2] + 0.165];
  scene.entities.push({ id: 712000 + k * 10, name: name + ' / work', position: [0, 0, 0], editorId: `populated:${name}:work`,
    components: [{ type: 'SyntyCounter', Person: person[7], Station: number, Seat: seat, Yaw: person[4], Supply: supply, Hopper: hopper, Tray: tray, Sorted: put(PILE[0] + 0.2, PILE[1] - 0.07, 0.268), Voice: 53 + k }] });
  scene.entities.push({ id: 712001 + k * 10, name: name + ' / wad', mesh: waiting.mesh, castShadows: false, position: supply, rotation: [0, 0, 0, 1], scale: [0.8, 0.45, 0.7],
    editorId: `populated:${name}:wad`, components: [{ type: 'SyntyWad', Station: number }] });
});
TABLES.forEach(([tableName, dealer, risky, cautious, chairs, drawn, guestChair], k) => {
  const table = scene.entities.find(e => e.name === tableName), who = n => PEOPLE.find(p => p[0] === n);
  if (!table) throw new Error('no ' + tableName);
  // the guest's chair, drawn up as the others are; the chips the room had lying before it make way for a bet
  const guest = scene.entities.find(e => e.name === guestChair);
  if (!guest?.body || !guest.components?.some(c => c.type === 'PalmCasinoStation')) throw new Error('no chair to sit on at ' + tableName);
  guest.position = [guest.position[0], guest.position[1], guest.position[2] - drawn];
  guest.body.type = 'static';
  scene.entities = scene.entities.filter(e => e.name !== tableName.replace(/table$/, 'chips ' + guestChair.slice(-1)));
  const stakeAt = [-0.24, 1.003, 1.03], chips = scene.entities.find(e => e.name === tableName.replace(/table$/, 'chips 1'))?.mesh;
  if (!chips) throw new Error('no chips at ' + tableName);
  scene.entities.push({ id: 710060 + k * 100, name: tableName + ' / stake', mesh: chips, castShadows: false, position: table.position.map((v, a) => v + stakeAt[a]), rotation: [0, 0, 0, 1], scale: [1, 1, 1],
    editorId: `populated:${tableName}:stake`, components: [{ type: 'SyntyStake' }] });
  if (k === 0) scene.entities.push({ id: 710061, name: tableName + ' / screen', position: [0, 0, 0], editorId: `populated:${tableName}:screen`, components: [{ type: 'PalmBlackjack' }] });
  const head = p => [p[3][0], p[3][1] + (p[6] ? 1.2 : 1.62), p[3][2]];
  // the dealer stands: no chair behind her
  scene.entities = scene.entities.filter(e => e.name !== tableName.replace(/table$/, 'dealer chair'));
  // the two chairs drawn up, and staying where they are; nobody else sits on them
  for (const name of chairs) {
    const chair = scene.entities.find(e => e.name === name);
    if (!chair?.body) throw new Error('no chair ' + name);
    chair.position = [chair.position[0], chair.position[1], chair.position[2] - drawn];
    chair.body.type = 'static';
    chair.components = (chair.components || []).filter(c => c.type !== 'PalmCasinoStation');
  }
  scene.entities.push({ id: 710000 + k * 100, name: tableName + ' / game', position: [0, 0, 0], editorId: `populated:${tableName}:game`,
    components: [{ type: 'SyntyBlackjack', Table: table.id, Dealer: who(dealer)[7], Risky: who(risky)[7], Cautious: who(cautious)[7], HeadDealer: head(who(dealer)), HeadRisky: head(who(risky)), HeadCautious: head(who(cautious)),
      Felt: [table.position[0], table.position[1] + 1.0, table.position[2] + 0.7], Slot: 52 + k, Origin: table.position.slice(), Chair: guest.id, StakeAt: stakeAt,
      SeatDealer: who(dealer)[3], SeatRisky: who(risky)[3], SeatCautious: who(cautious)[3], YawDealer: who(dealer)[4], YawRisky: who(risky)[4], YawCautious: who(cautious)[4] }] });
  for (let card = 0; card < 52; card++) {
    const mesh = cardMesh(card);
    if (!fs.existsSync(path.join(ROOT, 'models', 'palmcity', 'cards', mesh + '.glb'))) throw new Error('no cards: run tools/make-cards.mjs');
    if (!scene.meshes.some(m => m.name === mesh)) scene.meshes.push({ name: mesh, gltf: `models/palmcity/cards/${mesh}.glb` });
    scene.entities.push({ id: 710001 + k * 100 + card, name: `${tableName} / card ${card}`, mesh, castShadows: false, position: [table.position[0] + 0.8, table.position[1] + 1.01, table.position[2] + 0.22],
      rotation: [0, 0, 0, 1], scale: [0.55, 0.2, 0.55], editorId: `populated:${tableName}:card${card}`, components: [{ type: 'SyntyCard', Card: card }] });
  }
});
COUPLES.forEach(([first, second, set, slot], k) => {
  const a = PEOPLE.find(p => p[0] === first), b = PEOPLE.find(p => p[0] === second);
  scene.entities.push({ id: 708000 + k, name: first + ' / talk', position: [0, 0, 0], editorId: `populated:${first}:talk`,
    components: [{ type: 'SyntyCouple', A: a[7], B: b[7], HeadA: [a[3][0], a[3][1] + 1.2, a[3][2]], HeadB: [b[3][0], b[3][1] + 1.2, b[3][2]], Set: set, Slot: slot }] });
});
HUMS.forEach(([name, up, tone], k) => {
  const e = scene.entities.find(e => e.name === name && e.body);
  if (!e) throw new Error('no ' + name);
  scene.entities.push({ id: 709000 + k, name: name + ' / hum', position: [0, 0, 0], editorId: `populated:${name}:hum`,
    components: [{ type: 'SyntyHum', At: [e.position[0], e.position[1] + up, e.position[2]], Voice: 49 + k, Tone: tone }] });
});
// the tanks' fish (Code/PalmAquarium.gs): schools of them, and what is in each tank baked for them to swim round
{
  const made = aquariums({ scene, id: 716000 });
  if (!made) throw new Error('no aquarium in the scene');
  console.log(`aquariums: ${made.shoals.map(s => s.fish.length).join(' + ')} fish, a field of ${made.tank.grid.nx} x ${made.tank.grid.ny} x ${made.tank.grid.nz} cells`);
}
// the jukebox: the cabinet (it stands in the way), a warm light on its front, and what plays it
{
  const [x, y, z, yaw] = JUKEBOX, box = JSON.parse(fs.readFileSync(path.join(ROOT, 'models', 'palmcity', 'catalog.json'), 'utf8')).main_jukebox;
  if (!box) throw new Error('no jukebox in the catalog: node tools/import-assets.mjs --only main_jukebox');
  if (!scene.meshes.some(m => m.name === 'main_jukebox')) scene.meshes.push({ name: 'main_jukebox', gltf: 'models/palmcity/main_jukebox.glb' });
  const size = box.max.map((v, k) => v - box.min[k]), centre = box.max.map((v, k) => (v + box.min[k]) / 2), turn = yaw * Math.PI / 360, ahead = [Math.sin(yaw * Math.PI / 180), Math.cos(yaw * Math.PI / 180)];
  scene.entities.push({ id: 717000, name: 'Casino / Gaming main / jukebox', mesh: 'main_jukebox', position: [x, y, z], rotation: [0, Math.sin(turn), 0, Math.cos(turn)], scale: [1, 1, 1], castShadows: true,
    editorId: 'populated:Casino / Gaming main / jukebox', body: { type: 'static', shape: 'box', size, center: centre },
    components: [{ type: 'SyntyJukebox', At: [x + ahead[0] * 0.3, y + 1.0, z + ahead[1] * 0.3], Voice: JUKEBOX_VOICE }] });
  scene.entities.push({ id: 717001, name: 'Casino / Gaming main / jukebox light', position: [x + ahead[0] * 0.75, y + 1.15, z + ahead[1] * 0.75], editorId: 'populated:Casino / Gaming main / jukebox light',
    components: [{ type: 'SyntyLamp', Tint: [1, 0.55, 0.22, 1], Intensity: 0.5, Range: 3, NightOnly: false, Shadows: false }] });
}
// the salon's game: the table that makes way, the chairs of the game's table and who sits on them, the game, its deck
// and its chips
{
  const table = scene.entities.find(e => e.name === POKER_SALON + 'poker table ' + POKER_TABLE), gone = scene.entities.find(e => e.name === POKER_SALON + 'poker table ' + POKER_GONE);
  if (!table || !gone) throw new Error('no poker table ' + POKER_TABLE + ' or ' + POKER_GONE);
  if (POKER_CHAIRS.some(key => !POKER_SEATS[key])) throw new Error('a place of the poker night has no chair');
  const overGone = e => e.position && Math.hypot(e.position[0] - gone.position[0], e.position[2] - gone.position[2]) < 0.3;
  scene.entities = scene.entities.filter(e => !POKER_CLEARED.test(e.name || '') && !((e.name || '').startsWith(POKER_SALON + 'ceiling fixture up_poker_pendant') && overGone(e)));
  const floor = table.position[1], house = POKER_CHAIRS.length - 1;
  const seats = POKER_CHAIRS.map((key, c) => {
    const chair = scene.entities.find(e => e.name === POKER_SALON + 'table ' + POKER_TABLE + ' ' + POKER_SEATS[key] + ' chair');
    if (!chair?.body) throw new Error('no chair for ' + key);
    const yaw = 2 * Math.atan2(chair.rotation?.[1] ?? 0, chair.rotation?.[3] ?? 1), ahead = [Math.sin(yaw), Math.cos(yaw)], right = [-ahead[1], ahead[0]], drawn = c === house ? POKER_DRAWN : 0;
    chair.position = [chair.position[0] + ahead[0] * drawn, chair.position[1], chair.position[2] + ahead[1] * drawn];
    chair.body.type = 'static';
    // (the empty place's chair is the walker's to take: it keeps its seat, as a place at this game)
    if (c === 0) { const station = (chair.components || []).find(k => k.type === 'PalmCasinoStation'); if (!station) throw new Error('the empty chair is no seat'); station.Kind = 3; }
    else chair.components = (chair.components || []).filter(k => k.type !== 'PalmCasinoStation');
    const at = [chair.position[0] + ahead[0] * 0.06, floor + 0.82 - SIT_HIPS, chair.position[2] + ahead[1] * 0.06];
    // their cards on the felt before them (0.36 m from the table's long middle line, the end places' a little in from
    // its round ends), their chips ahead of the cards and to their right; the dealer's hands work beyond his tray
    const reach = Math.abs(at[2] - table.position[2]) - 0.36;
    const spot = c === house ? POKER_LAID.Middle.slice() : [Math.max(-0.98, Math.min(0.98, at[0] - table.position[0] + ahead[0] * reach)), POKER_FELT, at[2] - table.position[2] + ahead[1] * reach];
    const pile = [spot[0] + right[0] * 0.15 + ahead[0] * 0.11, POKER_FELT, spot[2] + right[1] * 0.15 + ahead[1] * 0.11];
    return { at, yaw: yaw * 180 / Math.PI, spot, pile, id: chair.id };
  });
  POKER.forEach((p, k) => {
    const index = bodies.findIndex(b => b.name === p.body), name = POKER_SALON + 'poker ' + p.key, seat = seats[POKER_CHAIRS.indexOf(p.key)];
    if (index < 0) throw new Error('no body ' + p.body);
    if (!seat || !!p.house !== (POKER_CHAIRS.indexOf(p.key) === house)) throw new Error(p.key + ' has no chair, or the wrong one');
    const mesh = { name: 'chr_' + p.body, gltf: 'models/synty-chr/sidekick.glb', node: bodies[index].node };
    if (!scene.meshes.some(m => m.name === mesh.name)) scene.meshes.push(mesh);
    scene.entities.push({ id: 718000 + k, name, position: [0, 0, 0], mesh: mesh.name, castShadows: true, editorId: 'populated:' + name,
      components: [{ type: 'RagdollFigure', Ragdoll: -1, ChartPosition: seat.at, Yaw: seat.yaw, Clip: -1, ClipSpeed: 1, Lods: false, HideWithoutRagdoll: false, Body: index, Level: true, Stance: 0, Woman: p.woman, Seated: true, Person: POKER_FIRST + k }] });
  });
  const sitter = key => { const k = POKER.findIndex(p => p.key === key); return k < 0 ? -1 : POKER_FIRST + k; };
  scene.entities.push({ id: 718010, name: POKER_SALON + 'poker game', position: [0, 0, 0], editorId: 'populated:poker:game',
    components: [{ type: 'SyntyPoker', Table: table.id, Chair: seats[0].id, Origin: table.position.slice(), ...POKER_LAID, Slot: POKER_VOICE,
      ...Object.fromEntries(POKER_CHAIRS.flatMap((key, c) => [['P' + c, sitter(key)], ['Seat' + c, seats[c].at], ['Yaw' + c, seats[c].yaw], ['Spot' + c, seats[c].spot], ['Pile' + c, seats[c].pile]])) }] });
  for (let card = 0; card < 52; card++) {
    const mesh = cardMesh(card);
    if (!scene.meshes.some(m => m.name === mesh)) scene.meshes.push({ name: mesh, gltf: 'models/palmcity/cards/' + mesh + '.glb' });
    scene.entities.push({ id: 718100 + card, name: POKER_SALON + 'poker card ' + card, mesh, castShadows: false, position: [table.position[0] + POKER_LAID.DeckPlace[0], floor + POKER_FELT, table.position[2] + POKER_LAID.DeckPlace[2]],
      rotation: [0, 0, 0, 1], scale: [0.55, 0.2, 0.55], editorId: 'populated:poker:card' + card, components: [{ type: 'SyntyCard', Card: card, Poker: true }] });
  }
  // the chips: what each place has left (the empty one's wait for him), what each of the three has out, and the pot
  const piles = [...POKER_CHAIRS.slice(0, house).map((_, c) => [c, 0]), ...POKER_CHAIRS.slice(0, house).map((_, c) => [c, 1]), [0, 2]];
  piles.forEach(([chair, kind], k) => scene.entities.push({ id: 718020 + k, name: POKER_SALON + 'poker chips ' + ['of', 'bet by', 'in the pot'][kind] + (kind < 2 ? ' ' + POKER_CHAIRS[chair] : ''), mesh: 'up_poker_chips', castShadows: false,
    position: [table.position[0], floor + POKER_FELT, table.position[2]], rotation: [0, Math.sin(k * 0.7), 0, Math.cos(k * 0.7)], scale: [1, 1, 1], editorId: 'populated:poker:chips' + k,
    components: [{ type: 'SyntyPokerChips', Chair: chair, Kind: kind }] }));
}
// small talk between the guest and the receptionist (Code/SyntyChat.gs): he comes to the counter's front, across from her
scene.entities.push({ id: 703000, name: 'Casino / Foyer / small talk', position: [0, 0, 0], editorId: 'populated:Casino / Foyer / small talk',
  components: [{ type: 'SyntyChat', Guest: 1, MeetAt: [24.5, 5.2, -12.9], MeetYaw: 90, Waits: [25, 40, 45] }] });
// the bell says its own thing when it is knocked (Code/PalmProp.gs: Knocks)
{
  const sounds = JSON.parse(fs.readFileSync(path.join(ROOT, 'project.json'), 'utf8')).sgpu.events.sounds, ring = sounds.indexOf('sounds/bell.wav');
  const bell = scene.entities.find(e => e.name === 'Casino / Foyer / service bell').components.find(c => c.type === 'PalmProp');
  if (ring < 0) throw new Error('sounds/bell.wav is not in project.json');
  bell.Knocks = ring;
}
for (const name of SEATS) { const seat = scene.entities.find(e => e.name === name); if (!seat?.body) throw new Error('no seat ' + name); seat.body.type = 'static'; }
// the slot stools nobody is placed on: where one sits on each (as Dolores does on hers), and where one stands first
const taken = new Set(PEOPLE.map(p => p[9]).filter(Boolean));
// (somebody with a word to have with a player sits down next to them: the two free stools nearest that player)
const free = scene.entities.filter(e => /^Casino \/ Gaming main \/ slot stool \d+$/.test(e.name) && !taken.has(e.name));
const beside = VISITS.length ? PEOPLE.find(p => p[0] === VISITS[0][1])[3] : null;
const stools = beside ? free.sort((a, b) => Math.abs(a.position[0] - beside[0]) + Math.abs(a.position[2] - beside[2]) - Math.abs(b.position[0] - beside[0]) - Math.abs(b.position[2] - beside[2])).slice(0, 2) : free.slice(0, 8);
const seatOf = e => [e.position[0], 5.55, e.position[2] + 0.05], standBy = [0, -0.35, -0.62];
PLAYERS.forEach((name, k) => {
  const person = WALKERS.find(w => w[0] === name)[5], strips = {}, seats = {};
  for (const e of scene.entities) for (const c of e.components || []) if (c.type === 'PalmCasinoReel' && c.Station === stools[0].id)
    strips['Reel' + c.Index] = [c.Symbols0, c.Symbols1, c.Symbols2].map(four => four.reduce((n, digit) => n * 10 + digit, 0));
  stools.forEach((e, i) => { seats['Seat' + i] = [...seatOf(e), e.id]; });
  scene.entities.push({ id: 706000 + k, name: name + ' / play', position: [0, 0, 0], editorId: `populated:${name}:play`,
    components: [{ type: 'SyntyGambler', Person: person, Arrives: true, Seats: stools.length, WayFirst: GUARDS.length, SeatYaw: 0, StandBy: standBy, ...seats, ...strips }] });
});
// the goals after the posts and the stools: the counter's front (the small talk's MeetAt), then where each visit stands
const CHAT_AT = [24.5, 5.2, -12.9], extra = [[CHAT_AT[0], CHAT_AT[2]]];
VISITS.forEach(([walker, player], k) => {
  const seat = PEOPLE.find(p => p[0] === player), guest = WALKERS.find(w => w[0] === walker)[5];
  const stand = [seat[3][0] + 0.75, 5.2, seat[3][2] - 0.55], head = [seat[3][0], seat[3][1] + 1.2, seat[3][2]];
  scene.entities.push({ id: 707000 + k, name: walker + ' / visit', position: [0, 0, 0], editorId: `populated:${walker}:visit`,
    components: [{ type: 'SyntyVisit', Guest: guest, Elder: seat[7], StandAt: stand, StandYaw: Math.atan2(seat[3][0] - stand[0], seat[3][2] - stand[2]) * 180 / Math.PI, Way: GUARDS.length + stools.length + 1 + k, ElderHead: head }] });
  extra.push([stand[0], stand[2]]);
});
scene.entities.find(e => e.id === 703000).components[0].Way = GUARDS.length + stools.length;
// The kitchen: its crew on their legs at the stations they begin at, the shift, the plates, and the upper floor's ground
// with the way to every station baked in.
{
  if (CREW_BODIES.length !== CREW.length) throw new Error('the kitchen has a crew of ' + CREW.length);
  const stations = STATIONS.map(name => { const at = STATION_AT[name]; if (!at) throw new Error('no place for the station ' + name); return [at[0], UPPER, at[1], at[2]]; });
  const places = new Float32Array(64 * 4 * 3);
  stations.forEach((s, k) => places.set(s, k * 4));
  SPOTS.forEach((name, k) => { const at = SPOT_AT[name]; if (!at) throw new Error('no place for the spot ' + name); places.set(at, (64 + k) * 4); });
  // the guests on their chairs: each chair drawn up, and where somebody sitting on it is put (the sit pose has its hips
  // SIT_HIPS above that and a little behind it)
  scene.entities = scene.entities.filter(e => !FLOOR_CLEARED.test(e.name || ''));
  // their tables are fixtures now: a loose table rests a little off where it was put and goes where it is pushed, and
  // the plates are set where the table was
  for (const number of new Set(GUESTS.map(g => GUEST_CHAIRS[g.key][0]))) {
    const table = scene.entities.find(e => (e.name || '').startsWith(`Casino / Upper / Restaurant / dining table ${number},`) && e.body);
    if (!table) throw new Error('no dining table ' + number);
    if (Math.abs(table.position[1] + 0.75 + 0.003 - TABLE_TOP) > 0.002) throw new Error(`table ${number}'s top is not where the plates are set`);
    table.body.type = 'static';
  }
  const seated = GUESTS.map((g, k) => {
    const [table, side, x] = GUEST_CHAIRS[g.key] || [];
    const chair = scene.entities.find(e => e.name === `Casino / Upper / Restaurant / table ${table} ${side} dining chair` && e.mesh === 'up_rest_chair' && Math.abs(e.position[0] - x) < 0.05);
    if (!chair) throw new Error('no chair for ' + g.key);
    const yaw = 2 * Math.atan2(chair.rotation?.[1] ?? 0, chair.rotation?.[3] ?? 1), ahead = [Math.sin(yaw), Math.cos(yaw)];
    for (const e of scene.entities) if (e !== chair && e.editorAssembly && e.editorAssembly === chair.editorAssembly) { e.position[0] += ahead[0] * DRAWN_UP; e.position[2] += ahead[1] * DRAWN_UP; }
    chair.position[0] += ahead[0] * DRAWN_UP; chair.position[2] += ahead[1] * DRAWN_UP;
    if (chair.body) chair.body.type = 'static';
    const at = [chair.position[0] + ahead[0] * 0.03, UPPER + CHAIR_SEAT - SIT_HIPS, chair.position[2] + ahead[1] * 0.03], cover = SPOT_AT[g.spot];
    if (Math.hypot(cover[0] - at[0], cover[2] - at[2]) > 0.75) throw new Error(g.key + "'s plate is out of their reach");
    places.set([...at, yaw * 180 / Math.PI], (128 + k) * 4);
    return { g, at, yaw: yaw * 180 / Math.PI, ahead, cover };
  });
  const head = Buffer.alloc(8); head.writeInt32LE(64, 0); head.writeInt32LE(3, 4);
  fs.mkdirSync(path.join(ROOT, 'nav'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'nav', 'kitchen-places.bin'), Buffer.concat([head, Buffer.from(places.buffer)]));
  CREW_BODIES.forEach(([name, body, person], k) => {
    const index = bodies.findIndex(b => b.name === body);
    if (index < 0) throw new Error('no body ' + body);
    const mesh = { name: 'chr_' + body, gltf: 'models/synty-chr/sidekick.glb', node: bodies[index].node }, at = [stations[k][0], UPPER, stations[k][2]];
    if (!scene.meshes.some(m => m.name === mesh.name)) scene.meshes.push(mesh);
    scene.entities.push({ id: 714000 + k * 2, name, position: [0, 0, 0], mesh: mesh.name, castShadows: true, editorId: `populated:${name}`,
      components: [{ type: 'RagdollFigure', Ragdoll: -1, ChartPosition: at, Yaw: stations[k][3], Clip: -1, ClipSpeed: 1, Lods: false, HideWithoutRagdoll: false, Body: index, Level: true, Stance: 0, Woman: !!bodies[index].feminine, Person: person }] });
    scene.entities.push({ id: 714001 + k * 2, name: name + ' / legs', position: [0, 0, 0], editorId: `populated:${name}:legs`,
      components: [{ type: 'SyntyStroll', Person: person, Home: at, HomeYaw: stations[k][3], Roam: 0, Walks: k >= 4 ? 1.9 : k === 3 ? 1.6 : 1.5 }] });
  });
  scene.entities.push({ id: 714100, name: 'Casino / Upper / Kitchen / shift', position: [0, 0, 0], editorId: 'populated:kitchen:shift',
    components: [{ type: 'SyntyKitchen', ...Object.fromEntries(CREW_BODIES.map((c, k) => ['P' + k, c[2]])), Places: 'nav/kitchen-places.bin', WayFirst: 0, Slot: 55, GuestFirst: GUEST_FIRST, GuestSlot: GUEST_VOICES }] });
  seated.forEach(({ g, at, yaw }, k) => {
    const index = bodies.findIndex(b => b.name === g.body);
    if (index < 0) throw new Error('no body ' + g.body);
    const mesh = { name: 'chr_' + g.body, gltf: 'models/synty-chr/sidekick.glb', node: bodies[index].node };
    if (!scene.meshes.some(m => m.name === mesh.name)) scene.meshes.push(mesh);
    scene.entities.push({ id: 715000 + k, name: guestName(g), position: [0, 0, 0], mesh: mesh.name, castShadows: true, editorId: `populated:${guestName(g)}`,
      components: [{ type: 'RagdollFigure', Ragdoll: -1, ChartPosition: at, Yaw: yaw, Clip: -1, ClipSpeed: 1, Lods: false, HideWithoutRagdoll: false, Body: index, Level: true, Stance: 0, Woman: g.woman, Seated: true, Person: GUEST_FIRST + k }] });
  });
  // the scene's own plates on the pass's north end stay; those where the shift's things are make way for them
  scene.entities = scene.entities.filter(e => !(KITCHEN_CLEARED.test(e.name) && e.position && e.position[2] > -25 && !(e.position[2] > -16 && e.position[0] > 10.5)));
  let id = 714200;
  const mesh = name => { if (!scene.meshes.some(m => m.name === name)) scene.meshes.push({ name, gltf: `models/palmcity/${name}.glb` }); return name; };
  const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'models', 'palmcity', 'catalog.json'), 'utf8'));
  const turned = yaw => [0, Math.sin(yaw * Math.PI / 360), 0, Math.cos(yaw * Math.PI / 360)];
  const prop = (label, name, at, scale, component) => scene.entities.push({ id: id++, name: 'Casino / Upper / Kitchen / ' + label, mesh: mesh(name), castShadows: false, position: at, rotation: [0, 0, 0, 1],
    scale: [scale, scale, scale], editorId: `populated:kitchen:${label}`,
    components: [{ type: 'SyntyProp', Item: -1, When: -1, Garnish: -1, Tool: -1, Job: 1, Left: false, Flat: false, Handle: 0.035, At: at, Yaw: 0, Tilt: 0, Turn: 0, ...component }] });
  ITEMS.forEach(([key, kind, start], k) => {
    const at = start ? SPOT_AT[start].slice(0, 3) : [11.5, UPPER + 1, -24.4], looks = ITEM_MESH[kind];
    if (!looks) throw new Error('no look for a ' + kind);
    looks.forEach(([name, scale, turn], state) => prop(`thing ${key}${looks.length > 1 ? (state ? ' done' : ' raw') : ''}`, name, at, scale,
      { Item: k, When: looks.length > 1 ? state : -1, Turn: turn + (looks.length > 1 ? k * 37 % 50 - 25 : 0) }));
    // a plate's garnish: a leaf beside whatever is on it, once the chef has been at it
    if (kind === 'plate') prop(`thing ${key} garnish`, 'up_f_leaves', at, 0.45, { Garnish: k, At: [-0.12, 0.022, 0.05], Turn: k * 53 % 90 });
  });
  LINE.forEach(([name, x, up, z, yaw, scale, solid], k) => {
    const c = catalog[name], size = c.max.map((v, i) => (v - c.min[i]) * scale), centre = c.max.map((v, i) => (v + c.min[i]) / 2 * scale);
    scene.entities.push({ id: id++, name: `Casino / Upper / Kitchen / line ${name.replace(/^up_[a-z]_/, '')} ${k}`, mesh: mesh(name), castShadows: true, position: [x, UPPER + up, z], rotation: turned(yaw), scale: [scale, scale, scale],
      editorId: `populated:kitchen:line:${k}`, ...(solid ? { body: { type: 'static', shape: 'box', size, center: centre, friction: 0.7, restitution: 0.03 } } : {}) });
  });
  // tools: the grill's tongs (the line cook's) on its cold side, the stove's spatula (the chef's) by a pan, the
  // manager's clipboard, which is never out of his hand
  prop('tongs', 'up_k_tongs', [6.08, UPPER + 1.05, -17.9], 0.55, { Tool: 1, Job: 6, Yaw: 60, Handle: 0.02 });
  prop('spatula', 'up_k_spatula', [STOVE[0] + 0.3, UPPER + 1.06, STOVE[1] + 0.62], 0.6, { Tool: 0, Job: 7, Yaw: 200, Handle: 0.02 });
  prop('clipboard', 'up_k_clipboard', [15.6, UPPER + 1, -17], 0.7, { Tool: 3, Job: 0, Left: true, Flat: true, Handle: -0.08 });
  seated.forEach(({ g, yaw, ahead, cover }, k) => {
    const right = [-ahead[1], ahead[0]], by = (side, forward, up) => [cover[0] + right[0] * side + ahead[0] * forward, TABLE_TOP + up, cover[2] + right[1] * side + ahead[1] * forward];
    prop('fork of ' + g.key, 'up_k_fork', by(0.27, -0.02, 0.012), 0.75, { Tool: CREW.length + k, Job: 9, Yaw: yaw, Handle: 0.03 });
    scene.entities.push({ id: id++, name: 'Casino / Upper / Restaurant / cup of ' + g.key, mesh: mesh('up_rest_cup'), castShadows: false, position: by(0.3, 0.2, 0), rotation: turned(yaw + 205), scale: [0.85, 0.85, 0.85], editorId: `populated:restaurant:cup ${g.key}` });
  });
  CHOPPERS.forEach(([seat, station, knife, long, handle]) => {
    const [x, z, yaw] = STATION_AT[station], turn = yaw * Math.PI / 180, ahead = [Math.sin(turn), Math.cos(turn)], left = [Math.cos(turn), -Math.sin(turn)];
    const before = (far, aside, up) => [x + ahead[0] * far + left[0] * aside, TOP + up, z + ahead[1] * far + left[1] * aside];
    scene.entities.push({ id: id++, name: 'Casino / Upper / Kitchen / chopping board ' + seat, mesh: mesh('up_k_board'), castShadows: false, position: before(0.5, 0, 0), rotation: turned(yaw), scale: [0.5, 0.5, 0.5],
      editorId: `populated:kitchen:board:${seat}` });
    prop('knife ' + seat, knife, before(0.5, -0.2, 0.028), long, { Tool: seat, Job: 1, Yaw: yaw, Tilt: 90, Handle: handle });
  });
  // Somebody who roams the upper floor (Code/SyntyRoamer.gs): from the members' lounge's sofa to its bookcase, to the
  // accessible washroom and its basin, back to the lounge for a coffee, and to a stool at the cocktail bar. Each stop:
  // where he stands and the way he faces, the seat if it is one (its surface is the seat's own, or as given), what
  // his hands and eyes go to, and what he does there for how long (SyntyRoamer's kinds).
  const roamStops = [];
  {
    const UP = 'Casino / Upper / ', thing = name => { const e = scene.entities.find(e => e.name === UP + name); if (!e) throw new Error('nothing called ' + name); return e; };
    const surface = (e, otherwise) => { const seat = (e.components || []).find(c => c.type === 'PalmCasinoStation'); return seat ? seat.EyeLocal[1] - 0.75 : otherwise; };
    const sofa = thing('Members lounge / west conversation sofa 1'), shelf = thing('Members lounge / members lending and display cabinet'), toilet = thing('Accessible washroom / single occupant toilet');
    const basin = thing('Accessible washroom / wall hung basin with knee space'), machine = thing('Members lounge / members coffee machine'), cup = thing('Members lounge / members service cup'), stool = thing('Cocktail lounge / bar guest stool 1');
    for (const seat of [sofa, stool]) seat.components = (seat.components || []).filter(c => c.type !== 'PalmCasinoStation' || seat === stool);
    const sat = (e, dx, dz, otherwise) => [e.position[0] + dx, UPPER + surface(e, otherwise) - SIT_HIPS, e.position[2] + dz, 1];
    roamStops.push({ stand: [sofa.position[0] + 0.62, UPPER, sofa.position[2] + 0.45, 90], seat: sat(sofa, 0.08, 0.45, 0.45), thing: [0, 0, 0], does: [1, 20] });
    roamStops.push({ stand: [shelf.position[0] - 0.1, UPPER, shelf.position[2] + 0.78, 180], seat: [0, 0, 0, 0], thing: [shelf.position[0] - 0.2, UPPER + 1.32, shelf.position[2] + 0.12], does: [2, 6.5] });
    roamStops.push({ stand: [toilet.position[0], UPPER, toilet.position[2] + 0.72, 0], seat: sat(toilet, 0, 0.16, 0.43), thing: [toilet.position[0], UPPER + 0.3, toilet.position[2] + 0.1], does: [3, 17] });
    roamStops.push({ stand: [basin.position[0], UPPER, basin.position[2] - 0.6, 0], seat: [0, 0, 0, 0], thing: [basin.position[0], basin.position[1] - 0.02, basin.position[2] - 0.2], does: [4, 5] });
    roamStops.push({ stand: [machine.position[0] - 0.62, UPPER, machine.position[2] + 0.1, 90], seat: [0, 0, 0, 0], thing: [machine.position[0] - 0.12, machine.position[1] + 0.26, machine.position[2]], does: [5, 0] });
    roamStops.push({ stand: [stool.position[0], UPPER, stool.position[2] + 0.62, 180], seat: sat(stool, 0, -0.03, 0.76), thing: [0, 0, 0], does: [6, 0] });
    const person = POKER_FIRST + POKER.length, body = 'moderncivilian_06', index = bodies.findIndex(b => b.name === body), name = UP + 'roamer';
    if (index < 0) throw new Error('no body ' + body);
    CALLED[name] = ROAMER.name; ROAMERS.push([name, person]);
    const mesh = { name: 'chr_' + body, gltf: 'models/synty-chr/sidekick.glb', node: bodies[index].node };
    if (!scene.meshes.some(m => m.name === mesh.name)) scene.meshes.push(structuredClone(mesh));
    const home = roamStops[0].stand.slice(0, 3);
    scene.entities.push({ id: 719000, name, position: [0, 0, 0], mesh: mesh.name, castShadows: true, editorId: 'populated:' + name,
      components: [{ type: 'RagdollFigure', Ragdoll: -1, ChartPosition: home, Yaw: 90, Clip: -1, ClipSpeed: 1, Lods: false, HideWithoutRagdoll: false, Body: index, Level: true, Stance: 0, Woman: !!bodies[index].feminine, Person: person }] });
    scene.entities.push({ id: 719001, name: name + ' / legs', position: [0, 0, 0], editorId: 'populated:' + name + ':legs',
      components: [{ type: 'SyntyStroll', Person: person, Home: home, HomeYaw: 90, Roam: 0, Walks: 1.2 }] });
    const left = [cup.position[0] + 0.02, cup.position[1], cup.position[2] - 0.17];
    scene.entities.push({ id: 719002, name: name + ' / round', position: [0, 0, 0], editorId: 'populated:' + name + ':round',
      components: [{ type: 'SyntyRoamer', Person: person, WayFirst: stations.length, Stops: roamStops.length, Slot: 82, CupHome: cup.position.slice(), CupLeft: left,
        ...Object.fromEntries(roamStops.flatMap((stop, k) => [['Stop' + k, stop.stand], ['Seat' + k, stop.seat], ['Thing' + k, stop.thing], ['Do' + k, stop.does]])) }] });
    delete cup.body;
    cup.components = [...(cup.components || []).filter(c => c.type !== 'SyntyRoamCup'), { type: 'SyntyRoamCup', Person: person }];
  }
  bakeNav({ root: ROOT, scene, origin: [5, -35], along: 160, across: 120, cell: 0.25, floor: UPPER, seeds: [[9.7, -18.2]], goals: [...stations.map(s => [s[0], s[2]]), ...roamStops.map(stop => [stop.stand[0], stop.stand[2]])], out: path.join(ROOT, 'nav', 'upper.bin'), preview: path.join(ROOT, 'nav', 'upper.png') });
  scene.entities.push({ id: 705001, name: 'ground / upper', position: [0, 0, 0], editorId: 'populated:ground:upper',
    components: [{ type: 'SyntyGround', Map: 'nav/upper.bin', Origin: [5, UPPER, -35], Cell: 0.25 }] });
}
// Where people can walk (Code/SyntyGround.gs): the casino's ground floor, baked from the scene as it now is, with the
// way back to every guard's post and to every free slot stool. nav/ground.png is the same to look at.
const GROUND = { origin: [5, -35], along: 160, across: 120, cell: 0.25, floor: 5.2 };
bakeNav({ root: ROOT, scene, ...GROUND, seeds: [[START.at[0], START.at[2]]], goals: [...GUARDS.map(g => [g[2][0], g[2][2]]), ...stools.map(e => { const s = seatOf(e); return [s[0] + standBy[0], s[2] + standBy[2]]; }), ...extra], out: path.join(ROOT, 'nav', 'ground.bin'), preview: path.join(ROOT, 'nav', 'ground.png') });
scene.entities.push({ id: 705000, name: 'ground', position: [0, 0, 0], editorId: 'populated:ground',
  components: [{ type: 'SyntyGround', Map: 'nav/ground.bin', Origin: [GROUND.origin[0], GROUND.floor, GROUND.origin[1]], Cell: GROUND.cell }] });
const walker = scene.entities.find(e => e.components?.some(c => c.type === 'FlatWalker'));
Object.assign(walker.components.find(c => c.type === 'FlatWalker'), { Start: START.at, StartYaw: START.yaw });
if (walker.position) walker.position = START.at.slice();
scene.entities.sort((a, b) => a.id - b.id);

// The vault's cage is locked, and the officer who keeps the corridor has its key in his pockets (Code/SyntyInventory.gsx:
// everybody's pockets can be picked from behind, or emptied once they are dead).
{
  const cage = scene.entities.find(e => e.name === 'Casino / Door / Vault cage access'), door = cage?.components?.find(c => c.type === 'PalmDoor');
  const pack = scene.entities.flatMap(e => e.components || []).find(c => c.type === 'SyntyInventory');
  if (!door || !pack) throw new Error('no vault cage door, or no backpack');
  door.Locked = true;
  pack.KeyHolder = GUARDS[0][4];
}
// the names the crosshair shows (Code/SyntyPeople.gs), by person
const names = [];
for (const p of PEOPLE) if (p[7] >= 0) names[p[7]] = CALLED[p[0]];
for (const w of WALKERS) names[w[5]] = CALLED[w[0]];
for (const g of GUARDS) names[g[4]] = CALLED[g[0]];
for (const c of CREW_BODIES) names[c[2]] = CALLED[c[0]];
GUESTS.forEach((g, k) => { names[GUEST_FIRST + k] = g.name; });
POKER.forEach((p, k) => { names[POKER_FIRST + k] = p.name; });
for (const [name, person] of ROAMERS) names[person] = CALLED[name];
for (let k = 0; k < names.length; k++) if (!names[k]) throw new Error('person ' + k + ' has no name');
fs.writeFileSync(path.join(ROOT, 'Code', 'SyntyPeople.gs'), `// Written by tools/populate.mjs. Do not edit; the names are CALLED's there.

/// <summary>The names of the people placed by hand (RagdollFigure.Person): SyntyHud shows the name of whoever the crosshair is on.</summary>
public static class SyntyPeople
{
	public const int Count = ${names.length};
	public static readonly string[] Name = { ${names.map(n => JSON.stringify(n)).join(', ')} };
}
`);
const write = (name, value, like) => {
  const text = JSON.stringify(value, null, 2) + '\n', before = fs.readFileSync(path.join(ROOT, like), 'utf8');
  fs.writeFileSync(path.join(ROOT, name), before.includes('\r\n') ? text.replace(/\n/g, '\r\n') : text);
};
write('scene-populated.json', scene, 'scene.json');
const project = JSON.parse(fs.readFileSync(path.join(ROOT, 'project.json'), 'utf8'));
project.info.name = 'Palm Island (populated)';
project.sgpu.scene = 'scene-populated.json';
write('project-populated.json', project, 'project.json');
console.log(`scene-populated.json: ${scene.entities.length} entities, ${PEOPLE.length + WALKERS.length + GUARDS.length} placed (${[...PEOPLE, ...WALKERS, ...GUARDS].map(p => p[0]).join('; ')})`);
