// kitchen-shift.mjs — the upstairs kitchen: who is in it and everything they do and say (Code/SyntyKitchen.gs plays
// it). First the night's story, once, from the first ticket to the last; after it the six orders of ROUTINES, one after
// another in no order, for as long as anybody watches. And all the while, whoever the script has nothing for is at a
// job of their own (JOBS).
//
// The crew (Palm Island's restaurant; all of them ours):
//   bruno  the head chef. He waited thirty years for a stove, and it came this morning: eight burners, and nobody
//          touches it but him. He cooks the steaks on it himself, finishes every plate, and goes round his cooks with
//          an opinion on everything. Proud, loud, and soft where nobody is to see it.
//   mags   the line cook, at the grill. Fast, dry, and nobody's fool. Wes asked her out and did not come.
//   otis   prep and wash-up. Slow, exact, and he has heard everything; he keeps a book on what happens next.
//   lenny  the manager. Afraid of upstairs, fond of laminated signs and of his clipboard, the butt of the kitchen.
//   dani   the lead server. She runs the floor and, when it matters, the kitchen. Wes trained her.
//   wes    the other server. Charming, never where the work is, and he reminds Dani who trained whom.
// Off stage: upstairs, who own the place.
//
// And the floor (GUESTS): the restaurant's tables, who sit there all night, eat what is set before them and talk. What
// they order, send back and overhear is the same story from its other side; when nobody is at their table they talk
// among themselves (TABLES).
//   table one    verity, who wants the sauce on the side, under the fish, but not touching it; gordon, her husband of
//                thirty-one years, who has the steak and no hope; nell, her sister, who counted the fish in the tank
//                downstairs on the way in.
//   table two    tom, rosa and jun: a dealer, a cashier and a trainee from the casino below, off shift. They know
//                everybody's business, and who the man at table three is.
//   table three  mr. vance, from upstairs. Nobody has noticed him for an hour and ten minutes, and he is having a
//                wonderful time.
//   table five   mrs. abernathy, who sends everything back.
//   table six    joel and mina, on a first date. He is early for everything; she can hear the kitchen through the door.
// A guest speaks, turns to somebody and makes a gesture ('say', 'call', 'until', 'face', 'do'); they never leave
// their chair.
//
// A beat is one of:
//   ['go', who, station]        walk there (and get on: nobody waits for it)
//   ['arrive', who]             wait until they are where they were sent
//   ['say', who, text]          say it, and the script waits until it has been said
//   ['call', who, text]         say it while the script goes on (a server at a table; a shout across the room)
//   ['until', who]              wait until they have finished speaking
//   ['wait', seconds]
//   ['face', who, whom]         turn to somebody (until they are next sent somewhere)
//   ['do', who, act]            a gesture (tools/sidekick-clips.mjs's ACTS)
//   ['work', who, kind, seconds]  be at it (WORK: heard, and the hands at it)
//   ['take', who, item]         a thing taken in hand (out of the fridge, when it was nowhere; off wherever it lay)
//   ['put', who, item, spot]    set down at a spot (SPOTS: things at one spot lie on one another, as plates do)
//   ['on', who, item, base]     set down on another thing (a fish on a plate, the cover over both): it goes where that goes
//   ['hide', item]              gone (eaten)
//   ['cook', item]              done: what was raw is cooked, what was whole is cut, a plate has its garnish
//   ['ready', item]             wait until it is back where it begins (a plate washed and on its stack)
//   ['bell']                    the pass bell
//   ['beat', n]                 a moment the game is told of (SyntyKitchen.Beat), for whatever is to happen then
// and in a job besides:
//   ['patter', who, kind]       the next of their asides (PATTER; of that kind, where theirs are of kinds), if nobody
//                               near is speaking: what a server says at a table is of the kind of what they are doing
//                               there (water with the jug in hand, the menu as it is laid down)
//   ['remark', who, group]      the next exchange of a group of REMARKS, if the other in it is near and the room is quiet
//   ['mark']                    where a job is taken up again when the script has had them away
//   ['unless', spot, beats]     the next so many beats only if something lies at the spot
//   ['lift', who, spot, count]  up to so many of what lies at a spot, the top first
//   ['set', who, spot]          all they hold, down at a spot
//   ['home', who]               all they hold, back where each begins (a plate on its own stack, clean)
// Stations and spots are places of the kitchen and the floor by name; a scene gives them their coordinates
// (palm-island/tools/populate.mjs).
export const CREW = [
  { key: 'bruno', name: 'Chef Bruno', voice: 'roger' },
  { key: 'mags', name: 'Mags', voice: 'aria' },
  { key: 'otis', name: 'Otis', voice: 'bill' },
  { key: 'lenny', name: 'Lenny', voice: 'eric' },
  { key: 'dani', name: 'Dani', voice: 'charlotte' },
  { key: 'wes', name: 'Wes', voice: 'chris' },
];
// The floor: [who, called, the voice, the table, the spot their plate is set at, the body (tools/sidekick-source.mjs), a woman].
export const GUESTS = [
  { key: 'verity', name: 'Verity', voice: 'matilda', table: 't1', spot: 't1a', body: 'diner_01', woman: true },
  { key: 'nell', name: 'Nell', voice: 'laura', table: 't1', spot: 't1b', body: 'diner_02', woman: true },
  { key: 'gordon', name: 'Gordon', voice: 'eugene', table: 't1', spot: 't1c', body: 'diner_03', woman: false },
  { key: 'jun', name: 'Jun', voice: 'harry', table: 't2', spot: 't2a', body: 'diner_04', woman: false },
  { key: 'rosa', name: 'Rosa', voice: 'bella', table: 't2', spot: 't2b', body: 'diner_05', woman: true },
  { key: 'tom', name: 'Tom', voice: 'james', table: 't2', spot: 't2c', body: 'diner_06', woman: false },
  { key: 'vance', name: 'Mr. Vance', voice: 'julian', table: 't3', spot: 't3a', body: 'diner_07', woman: false },
  { key: 'abernathy', name: 'Mrs. Abernathy', voice: 'alice', table: 't5', spot: 't5a', body: 'diner_08', woman: true },
  { key: 'joel', name: 'Joel', voice: 'liam', table: 't6', spot: 't6a', body: 'diner_09', woman: false },
  { key: 'mina', name: 'Mina', voice: 'jessica', table: 't6', spot: 't6b', body: 'diner_10', woman: true },
];
/** Everybody the script can name: the crew's seats first, then the floor's. */
export const EVERYBODY = [...CREW, ...GUESTS];
export const STATIONS = ['pass_chef', 'pass_pick_a', 'pass_pick_b', 'island_n', 'island_s', 'fridge', 'sink', 'dirty', 'reheat', 'coffee', 'door_in', 'office',
  't1', 't2', 't3', 't5', 't6', 'waiter_station', 'corridor', 'island_e', 'plating', 'clean', 'grill', 'stove', 'crates'];
// The things (Code/SyntyProp.gs draws them): [the name, what it is, where it begins (a spot; null: nowhere, in the
// fridge or a crate), whose job's it is (null: the script's)]. What they look like is the scene's to say.
export const ITEMS = [
  ...[1, 2, 3, 4, 5].map(n => ['p' + n, 'plate', 'clean_a', null]), ...[6, 7, 8, 9, 10].map(n => ['p' + n, 'plate', 'clean_b', null]),
  ...[1, 2, 3, 4, 5, 6, 7].map(n => ['f' + n, 'fish', null, null]), ...[1, 2, 3].map(n => ['s' + n, 'steak', null, null]),
  ['lid', 'lid', 'lid_home', null], ['sauce', 'sauce', 'sauce_home', null],
  ['tomato', 'tomato', null, 'mags'], ['onion', 'onion', null, 'otis'], ['jug', 'jug', 'jug_home', 'dani'],
  // the dessert menu: where it is laid it lies (called away, whoever's job it is leaves it there)
  ['menu', 'menu', 'menu_home', 'dani'],
];
export const SPOTS = ['clean_a', 'clean_b', 'dirty', 'sink', 'micro', 'plate_a', 'plate_b', 'plate_c', 'sauce_home', 'lid_home', 'pass_1', 'pass_2', 'pass_3',
  't1a', 't1b', 't1c', 't2a', 't2b', 't2c', 't3a', 't5a', 't6a', 't6b', 'grill_a', 'grill_b', 'grill_c', 'stove_a', 'stove_b', 'board_s', 'board_n', 'mise', 'jug_home', 'menu_home', 't6m'];
export const WORK = ['chop', 'wash', 'plate', 'heat', 'wipe', 'grill', 'stove', 'note'];
// Who chops: what lies on their board to be cut and where. Somebody who takes the knife to an empty board has a fresh
// one there, whole; it is cut when they are through.
export const CHOPS = { mags: ['tomato', 'board_s'], otis: ['onion', 'board_n'] };

const go = (who, station) => ['go', who, station], say = (who, text) => ['say', who, text], call = (who, text) => ['call', who, text];
const work = (who, kind, seconds) => ['work', who, kind, seconds], wait = seconds => ['wait', seconds];
const take = (who, ...items) => items.map(item => ['take', who, item]);
const put = (who, item, spot) => ['put', who, item, spot], on = (who, item, base) => ['on', who, item, base];
const hide = (...items) => items.map(item => ['hide', item]), ready = (...items) => items.map(item => ['ready', item]);
const there = (who, station) => [go(who, station), ['arrive', who]];

// What each of them is at when the script has had nothing for them for a moment: a job, round and round, dropped the
// moment the script wants them (what they had in hand goes back where it came from; a plate half washed back on the
// dirty pile) and taken up again at its last mark.
export const JOBS = {
  // the chef goes round: an opinion at the grill, a word with his stove, an eye on the knives, the pass kept clean
  bruno: [
    ['mark'], ...there('bruno', 'grill'), ['face', 'bruno', 'mags'], ['remark', 'bruno', 'grill'], work('bruno', 'wipe', 2.5),
    ['mark'], ...there('bruno', 'stove'), work('bruno', 'stove', 3.5), ['patter', 'bruno'], wait(0.8),
    ['mark'], ...there('bruno', 'island_e'), ['face', 'bruno', 'otis'], ['remark', 'bruno', 'prep'], ['do', 'bruno', 'chin_scratch'], wait(1.4),
    ['mark'], ...there('bruno', 'plating'), work('bruno', 'wipe', 3), ['face', 'bruno', 'mags'], ['remark', 'bruno', 'line'],
    ['mark'], ...there('bruno', 'pass_chef'), work('bruno', 'wipe', 3.5), ['do', 'bruno', 'check_watch'], wait(1.6),
    ['mark'], ...there('bruno', 'sink'), ['face', 'bruno', 'otis'], ['remark', 'bruno', 'wash'], wait(1),
  ],
  // the line cook: a tomato out of the fridge, cut on her board, into the plating counter's bowl; her grill kept clean
  mags: [
    ['mark'], ...there('mags', 'fridge'), wait(0.5), ...take('mags', 'tomato'), ...there('mags', 'island_s'), put('mags', 'tomato', 'board_s'), work('mags', 'chop', 5),
    ...take('mags', 'tomato'), ...there('mags', 'island_e'), put('mags', 'tomato', 'mise'), wait(0.6), ...hide('tomato'), work('mags', 'wipe', 2),
    ['mark'], ...there('mags', 'grill'), work('mags', 'grill', 4),
    ['mark'], ...there('mags', 'island_s'), work('mags', 'wipe', 3),
  ],
  // prep and wash-up: whatever has come back from the floor through the sink and onto its stack; an onion out of the
  // crates, cut, into the bowl; his counters wiped
  otis: [
    ['mark'], ['unless', 'dirty', 12], ...there('otis', 'dirty'), ['lift', 'otis', 'dirty', 3], ...there('otis', 'sink'), ['set', 'otis', 'sink'], work('otis', 'wash', 6),
    ['lift', 'otis', 'sink', 3], ...there('otis', 'clean'), ['home', 'otis'], wait(0.5),
    ['mark'], ...there('otis', 'crates'), wait(0.5), ...take('otis', 'onion'), ...there('otis', 'island_n'), put('otis', 'onion', 'board_n'), work('otis', 'chop', 6),
    ...take('otis', 'onion'), ...there('otis', 'island_e'), put('otis', 'onion', 'mise'), wait(0.6), ...hide('onion'),
    ['mark'], ...there('otis', 'clean'), work('otis', 'wipe', 3),
  ],
  // the manager inspects: the fridge, the stacks, the cooks' elbows, the door, the floor; it all goes on the clipboard
  lenny: [
    ['mark'], ...there('lenny', 'fridge'), work('lenny', 'note', 3), ['patter', 'lenny'],
    ['mark'], ...there('lenny', 'clean'), work('lenny', 'note', 2.5),
    ['mark'], ...there('lenny', 'island_e'), work('lenny', 'note', 2.5), ['patter', 'lenny'],
    ['mark'], ...there('lenny', 'door_in'), work('lenny', 'note', 2), ['do', 'lenny', 'check_watch'], wait(1.2),
    ['mark'], ...there('lenny', 'waiter_station'), ['patter', 'lenny'], work('lenny', 'note', 2.5),
    ['mark'], ...there('lenny', 'office'), work('lenny', 'note', 3),
  ],
  // the floor: water round the tables with the jug, a word at the others with her hands free, the dessert menu to
  // table six and fetched again; what she says at a table is of what she is doing there
  dani: [
    ['mark'], ...there('dani', 'waiter_station'), ...take('dani', 'jug'), ...there('dani', 't1'), ['patter', 'dani', 'water'], wait(2.6), ...there('dani', 't2'), ['patter', 'dani', 'water'], wait(2.4),
    ...there('dani', 'waiter_station'), put('dani', 'jug', 'jug_home'), work('dani', 'wipe', 3),
    ['mark'], ...there('dani', 't3'), ['patter', 'dani', 'check'], wait(2.4), ...there('dani', 't5'), ['patter', 'dani', 'check'], wait(2.2),
    ['mark'], ...there('dani', 'waiter_station'), ...take('dani', 'menu'), ...there('dani', 't6'), ['patter', 'dani', 'menu'], wait(0.6), put('dani', 'menu', 't6m'), wait(2),
    ...there('dani', 't2'), ['patter', 'dani', 'check'], wait(2.2),
    ['mark'], ...there('dani', 't6'), ...take('dani', 'menu'), ...there('dani', 'waiter_station'), put('dani', 'menu', 'menu_home'), wait(1),
  ],
  wes: [
    ['mark'], ...there('wes', 'coffee'), ['do', 'wes', 'sip'], wait(2.8),
    ['mark'], ...there('wes', 't6'), ['patter', 'wes'], wait(2.6), ...there('wes', 't2'), ['patter', 'wes'], wait(2.2),
    ['mark'], ...there('wes', 'waiter_station'), work('wes', 'wipe', 3),
    ['mark'], ...there('wes', 't1'), ['patter', 'wes'], wait(2.4),
  ],
};
// An aside, to a table, to a stove or to nobody: each of them has their own, one after another.
export const PATTER = {
  bruno: [
    "[to the stove, softly] There you are. Did they treat you well?",
    "[to himself] Eight burners. I use four. The other four know I could.",
    "[muttering] Thirty years. And now I am afraid to scratch it.",
    "[to the stove] Not you. You, I trust.",
    "[to himself] Low flame. Patience. Nobody has patience any more.",
  ],
  lenny: [
    "[to himself] Smile. Posture. Somebody important could be anybody.",
    "[muttering] Clipboard. Pen. Authority.",
    "[to himself] It's fine. Everything is fine. Nothing is on fire. I checked.",
    "[whispering] Was that the lift? ... No. No, that was me.",
    "[to himself] Firm but fair. Firm. But fair. But mostly fair.",
    "[noting it down] Fridge: cold. Good. That's a tick.",
    "[counting under his breath] Seven... eight... was that eight, or did I count the cleaver?",
    "[to himself] Fire extinguisher: present. Reassuring. Tick.",
    "[noting it down] Morale: ... I'll come back to morale.",
    "[brightly, to nobody] Wonderful work, everyone! ... Nobody heard that. Good.",
  ],
  // (a server's are of kinds: said only with the thing in hand, or with nothing in them)
  dani: {
    water: [
      "More water? Of course.",
      "Let me top that up for you.",
      "Water for the table. It's the one thing here that arrives at once.",
    ],
    check: [
      "Everything all right here? ... Lovely.",
      "The chef? He's lovely. From a distance.",
      "Is everything as it should be? ... Wonderful.",
    ],
    menu: [
      "The dessert menu? I'll leave it right here.",
      "Dessert menus. No pressure. ... A little pressure.",
    ],
  },
  wes: [
    "How's everything tasting? ... Don't answer that. Enjoy.",
    "Can I get you anything else? A drink? A better waiter?",
    "Folks. Looking good. Eating well. That's my whole speech.",
    "Just checking on you. ... No, I don't know what's in the soup either.",
    "The water is on the house. Everything else, sadly, is not.",
    "If you need anything, wave. I'll see it eventually.",
    "Fun fact: I trained the other one. You're welcome.",
  ],
};
/** The asides by kind, in the order they are numbered: [who, the kind ('' where theirs are of one), the lines]. */
export const patters = () => CREW.flatMap(c => { const p = PATTER[c.key]; return !p ? [] : Array.isArray(p) ? [[c.key, '', p]] : Object.entries(p).map(([kind, lines]) => [c.key, kind, lines]); });
// What the kitchen says to itself while it waits (for a server to get to a table and back, for the fish): short
// exchanges that belong to no moment of the night, [who, what] by [who, what], one whenever there is a lull.
export const SMALL = [
  [['otis', "Chef. What's the oldest thing in that fridge?"], ['bruno', "[without hesitating] Me."]],
  [['mags', "Otis, are you humming again?"], ['otis', "[slowly] That's the dishwasher. I'm harmonising."]],
  [['bruno', "Who moved my tongs?"], ['mags', "Nobody moved your tongs, Chef. They're in your hand."], ['bruno', "[quietly] ... So they are."]],
  [['otis', "I read that a microwave heats from the inside out."], ['mags', "That's not true."], ['otis', "[calmly] I didn't say it was true. I said I read it."]],
  [['bruno', "Mags. How are we for parsley?"], ['mags', "We have more parsley than food, Chef."]],
  [['mags', "Chef, the microwave is making that noise again."], ['bruno', "[darkly] It knows what it did."]],
  [['otis', "You ever notice nobody up here has seen a window in years?"], ['mags', "Don't start."]],
  [['bruno', "In my first kitchen we had eleven pans. Copper. I knew them by name."], ['otis', "[slowly] What happened to them?"], ['bruno', "[sighs] Divorce."]],
  [['mags', "Otis, that's the fourth time you've washed that plate."], ['otis', "It's a difficult plate."]],
  [['bruno', "Taste this."], ['mags', "It's water, Chef."], ['bruno', "[proudly] Yes. But is it good water?"]],
  [['otis', "My knee says rain."], ['mags', "We're on an island, Otis. Your knee says rain every day."], ['otis', "And it's never wrong."]],
  [['mags', "Chef, are we ever getting a new knife? This one bends."], ['bruno', "A knife that bends is a knife that listens."]],
  [['bruno', "Otis. Faster."], ['otis', "[unhurried] This is faster, Chef."]],
  [['otis', "They found a chip in the soup again."], ['bruno', "A potato chip?"], ['otis', "A casino chip. A fifty. I kept it."]],
  [['mags', "What's the special tonight?"], ['bruno', "The special is the fish. It is always the fish. The fish is special."]],
  [['bruno', "[muttering] Salt. Where is the salt."], ['mags', "In the salt."], ['bruno', "... Thank you, Mags."]],
  [['otis', "I've been here nineteen years, you know."], ['mags', "You've been here six, Otis."], ['otis', "[slowly] It feels like nineteen."]],
  [['mags', "Somebody has labelled the fridge shelves again."], ['bruno', "Lenny."], ['mags', "One of them just says: Maybe."]],
  [['bruno', "Clean as you go! That is all I ask!"], ['otis', "[calmly] I'm the only one who cleans, Chef. I go everywhere."]],
  [['otis', "Mags. Would you rather fight one big lobster or forty small ones?"], ['mags', "[at once] One big one. You can reason with one."]],
  [['bruno', "Do you smell burning?"], ['mags', "No, Chef."], ['bruno', "[content] No. Nor do I. That is what a good stove smells of. Nothing."]],
  [['mags', "My feet are killing me."], ['otis', "Mine stopped complaining in March. I worry about them."]],
  [['otis', "Chef, the ice machine is leaking again."], ['bruno', "Then tonight we also serve water. Free. Tell nobody."]],
  [['mags', "If one more person orders it well done, I'm leaving."], ['otis', "You said that yesterday."], ['mags', "And I meant it yesterday."]],
  [['bruno', "A kitchen is an orchestra."], ['otis', "[slowly] What am I?"], ['bruno', "... You are the man who stacks the chairs afterwards. Vital."]],
  [['mags', "Who keeps drawing a little moustache on the microwave?"], ['otis', "[innocently] He looks distinguished."]],
  [['otis', "You know the towels come back from the laundry smelling of roulette."], ['mags', "What does roulette smell like?"], ['otis', "Hope. And carpet."]],
  [['bruno', "Mags, when I retire, all of this will be yours."], ['mags', "[flatly] The stove."], ['bruno', "... Everything but the stove."]],
];
// What the chef has to say about his cooks' work as he goes round, and what they have to say back: groups of
// exchanges, a group for where he finds them (JOBS: 'remark'), an exchange each time, in turn.
export const REMARKS = {
  grill: [
    [['bruno', "[sniffing] Mags. That grill. When did you last scrape it?"], ['mags', "While you were asking, Chef."]],
    [['bruno', "Less heat. You are cooking a fish, not interrogating it."], ['mags', "It talked, Chef. It's done."]],
    [['bruno', "[watching her hands] ... Good. Don't tell anyone I said so."], ['mags', "Said what, Chef?"], ['bruno', "Exactly."]],
  ],
  line: [
    [['bruno', "Your tomatoes are uneven."], ['mags', "They grew that way, Chef."]],
    [['bruno', "[tasting] ... Needs salt."], ['mags', "You say that about everything."], ['bruno', "Everything needs salt. That is the secret. That is the whole secret."]],
    [['bruno', "Mags. Whose knife is this?"], ['mags', "Mine, Chef."], ['bruno', "[handing it back] It is too sharp. I am jealous."]],
  ],
  prep: [
    [['bruno', "[inspecting] Otis. These onions. Are they sliced, or did you frighten them apart?"], ['otis', "[slowly] They came apart on their own, Chef. Out of respect."]],
    [['bruno', "Thinner. A slice of onion should be read through. Like a contract."], ['otis', "I've never read a contract, Chef."], ['bruno', "It shows."]],
    [['bruno', "Why are you crying?"], ['otis', "[calmly] The onions, Chef."], ['bruno', "[gruffly] ... Good. I thought it was something I said."]],
  ],
  wash: [
    [['bruno', "Is that plate clean?"], ['otis', "It's the cleanest thing in this building, Chef. Including the two of us."]],
    [['bruno', "[holding one to the light] I can see my face in this."], ['otis', "[slowly] I'm sorry, Chef. I'll do it again."]],
    [['bruno', "You wash like a man with nowhere to be."], ['otis', "I've got nowhere to be, Chef. That's why I'm so good at it."]],
  ],
};

// Raw food out of the fridge and onto the heat, [food, where] each (it goes on cooking there while the script goes on).
const fetch = (who, station, ...food) => [...there(who, 'fridge'), wait(0.6), ...take(who, ...food.map(f => f[0])), wait(0.4),
  ...there(who, station), ...food.flatMap(([f, spot]) => [put(who, f, spot), wait(0.5)])];
// Turned until it is done.
const turn = (who, station, kind, ...food) => [...there(who, station), work(who, kind, 2.2 + food.length * 0.5), wait(1.1), ...food.flatMap(f => [['cook', f], wait(0.5)]), wait(0.8)];
// Clean plates off the stack and out on the plating counter, [plate, where] each.
const lay = (who, ...plates) => [...there(who, 'clean'), wait(0.4), ...take(who, ...plates.map(l => l[0])), ...there(who, 'plating'),
  ...plates.flatMap(([plate, spot]) => [put(who, plate, spot), wait(0.45)])];
// Off the heat and onto its plate, [food, plate] each.
const plate = (who, ...pairs) => [...take(who, ...pairs.map(l => l[0])), ...there(who, 'plating'), ...pairs.flatMap(([food, dish]) => [on(who, food, dish), wait(0.7)])];
// The chef's part: the sauce over it, a leaf beside it, a look.
const finish = (who, ...plates) => [...there(who, 'plating'), ...take(who, 'sauce'), work(who, 'plate', 1 + plates.length * 0.7), wait(0.5),
  ...plates.flatMap(dish => [['cook', dish], wait(0.7)]), put(who, 'sauce', 'sauce_home'), wait(0.4)];
// The finished plates up to the pass, [plate, where] each, and the bell.
const up = (who, ...plates) => [...take(who, ...plates.map(l => l[0])), ...there(who, 'pass_chef'), ...plates.flatMap(([dish, spot]) => [put(who, dish, spot), wait(0.4)]), ['bell']];
// Plates carried from where one is to somewhere and set down, [plate, where] each.
const carry = (who, station, ...plates) => [...take(who, ...plates.map(l => l[0])), ...there(who, station), ...plates.flatMap(([dish, spot]) => [put(who, dish, spot), wait(0.35)])];
// Off the pass (from the server's side of it) and out to a table.
const serve = (who, pick, table, ...plates) => [...there(who, pick), ...carry(who, table, ...plates)];
// A table that has eaten: what is left is gone, the plates to the dirty pile (the wash-up is Otis's own business).
const clear = (who, table, food, plates) => [...there(who, table), ...hide(...food), ...take(who, ...plates), ...there(who, 'dirty'), ...plates.map(dish => put(who, dish, 'dirty')), go(who, 'waiter_station')];

export const SHIFT = [
  // ---------------- before the rush: everybody to their places
  go('bruno', 'pass_chef'), go('mags', 'island_s'), go('otis', 'island_n'), go('lenny', 'office'), go('dani', 'pass_pick_a'), go('wes', 'coffee'),
  ['arrive', 'bruno'], ['arrive', 'dani'],
  say('bruno', "Right. Listen up. Tonight we have a stove. Eight burners. Nobody touches it but me."),
  say('mags', "I'm the line cook, Chef."),
  say('bruno', "[grudging] ... Nobody touches the back four but me."),
  work('otis', 'chop', 12), work('mags', 'chop', 12),
  say('dani', "Four tables booked, and Mrs. Abernathy is on five. She's already asked whether the fish is the same fish as last week."),
  say('bruno', "[offended] It is not the same fish! It is the same kind of fish."),
  ...there('lenny', 'island_e'),
  say('lenny', "[nervous] Team! Quick huddle. I've heard, and this is not confirmed, that somebody from upstairs may be dining with us tonight."),
  say('otis', "[slowly] You heard that last Tuesday."),
  say('lenny', "And I was right to be ready! I have laminated a sign."),
  ['do', 'mags', 'facepalm'],
  say('mags', "[flatly] Of course you have."),
  ['beat', 1],
  go('lenny', 'office'),

  // ---------------- ticket one: table one, Dani: two fish off the grill, a steak off the stove
  go('dani', 't1'), go('wes', 'pass_pick_b'),
  ['arrive', 'dani'],
  say('dani', "[brightly] Good evening, and welcome to the Palm Royale. I'm Dani, I'll be looking after you. Can I start you with something to drink?"),
  say('gordon', "A beer. Whatever is coldest."),
  say('verity', "[precisely] Sparkling water. No ice. A slice of lemon, beside the glass. Not in it."),
  say('nell', "[cheerfully] And I'll have what the fish downstairs are having. ... That was a joke. White wine."),
  say('wes', "Chef. Question. If a table asks whether the soup is homemade, what do I say?"),
  say('bruno', "You say it was made in a home. Somebody's. Once."),
  say('dani', "The fish is lovely tonight."),
  say('nell', "Is it one of the ones from the tank downstairs? I counted twenty-three on the way in."),
  say('dani', "[patiently] No. Those are colleagues. Ours come from the sea."),
  say('verity', "Then two fish. And for mine, the sauce on the side. Under the fish. But not touching it."),
  say('dani', "[carefully] On the side. Under. And not touching."),
  say('verity', "The chef will know what I mean."),
  ['do', 'gordon', 'headshake_small'],
  say('gordon', "[flatly] He won't. Nobody does. I'll have the steak."),
  ...there('dani', 'pass_pick_a'),
  say('dani', "Order in. Table one: two fish, one steak, and one of them wants the sauce on the side, under the fish, but not touching it."),
  ['do', 'bruno', 'head_tap'],
  say('bruno', "[slowly] On the side. Under. Not touching. That is three different places, Dani."),
  say('dani', "I told her that. She said you'd know what she meant."),
  say('bruno', "[shouting] Two fish, one steak! Mags, fish! Otis, plates! The steak is mine."),
  say('mags', "Heard."),
  go('otis', 'clean'), go('bruno', 'fridge'),
  ...fetch('mags', 'grill', ['f1', 'grill_a'], ['f2', 'grill_b']), work('mags', 'grill', 10),
  ['arrive', 'bruno'], ...take('bruno', 's1'), ...there('bruno', 'stove'), put('bruno', 's1', 'stove_a'), work('bruno', 'stove', 9),
  ...lay('otis', ['p1', 'plate_a'], ['p2', 'plate_b'], ['p3', 'plate_c']),
  go('otis', 'island_n'), work('otis', 'chop', 9),
  say('otis', "Wes."), ['face', 'wes', 'otis'],
  say('wes', "Otis."),
  say('otis', "I've got four to one that the fish comes back from table five. You want in?"),
  say('wes', "[laughs] Put me down for twice. It always comes back twice."),
  ...turn('mags', 'grill', 'grill', 'f1', 'f2'), ...plate('mags', ['f1', 'p1'], ['f2', 'p2']), go('mags', 'island_s'),
  ...turn('bruno', 'stove', 'stove', 's1'), ...plate('bruno', ['s1', 'p3']),
  ...finish('bruno', 'p1', 'p2', 'p3'),
  ...up('bruno', ['p1', 'pass_3'], ['p2', 'pass_2'], ['p3', 'pass_1']),
  say('bruno', "Hands! Table one!"),
  ...there('dani', 'pass_pick_a'), ...take('dani', 'p1', 'p2', 'p3'),
  go('dani', 't1'),
  say('bruno', "[muttering] Under but not touching. Thirty years."),
  ['arrive', 'dani'], put('dani', 'p1', 't1a'), wait(0.35), put('dani', 'p2', 't1b'), wait(0.35), put('dani', 'p3', 't1c'),
  say('dani', "Here we are. Two fish. The sauce is on the side. Under. In spirit. Enjoy."),
  say('verity', "[inspecting her plate] ... In spirit."),
  say('dani', "In spirit."),
  ['do', 'verity', 'nod_small'],
  say('verity', "[pleased] That is exactly what I meant."),
  say('gordon', "[quietly] Thirty-one years. I have never once known what she meant."),
  go('dani', 'waiter_station'),
  ['beat', 2],

  // ---------------- the thing between Wes and Mags
  ...there('wes', 'island_e'), ['face', 'wes', 'mags'],
  say('wes', "[smoothly] Mags. You look like you're having a good night."),
  say('mags', "[without looking up] I was."),
  work('mags', 'chop', 12),
  say('wes', "Come on. Is this still about Thursday?"),
  say('mags', "I waited forty minutes outside a bowling alley, Wes. In the rain. Holding shoes."),
  say('wes', "[wincing] I can explain the shoes."),
  say('otis', "[calmly] He can't."),
  say('bruno', "[shouting] Is this a kitchen or a radio play? Wes! Floor!"),
  go('wes', 't2'),

  // ---------------- ticket two: table two, Wes; Lenny's sign
  ['arrive', 'wes'],
  say('wes', "[charming] Good evening, folks. I'm Wes. Tonight I'd steer you gently towards the fish, and firmly away from asking how the soup is made."),
  say('tom', "[dry] Wes. We work downstairs. We have eaten here every Friday for two years."),
  say('wes', "And every Friday I recommend the fish. Consistency. It's what I'm known for."),
  say('rosa', "You're known for the bowling alley, sweetheart. The whole building heard."),
  say('wes', "[wincing] ... Three fish?"),
  say('jun', "[earnestly] Is the fish good? I'm new."),
  say('tom', "It's the only thing he has ever brought us, Jun. We'll never know about the rest."),
  ...there('lenny', 'pass_pick_a'),
  say('lenny', "Chef, I've put the sign up by the door. It says: Smile. Somebody Important Could Be Anybody."),
  say('bruno', "[flatly] That is the most frightening thing I have ever read."),
  say('lenny', "[pleased] Thank you!"),
  ...there('wes', 'pass_pick_b'),
  say('wes', "Order in. Table two: three fish. And they asked what I'd recommend, so honestly I've done your job for you."),
  say('bruno', "Three fish! Mags!"),
  say('mags', "Heard. Three fish."),
  go('otis', 'clean'),
  ...fetch('mags', 'grill', ['f3', 'grill_a'], ['f4', 'grill_b'], ['f5', 'grill_c']), work('mags', 'grill', 10),
  ...lay('otis', ['p4', 'plate_a'], ['p5', 'plate_b'], ['p6', 'plate_c']),
  go('otis', 'island_n'), work('otis', 'chop', 8),
  say('lenny', "And, team, one small thing. Somebody has changed the screensaver in my office to a photograph of a ham."),
  say('otis', "[slowly] That's a serious ham."),
  say('lenny', "I'm not angry. I just want to understand the ham."),
  go('lenny', 'office'),
  ...turn('mags', 'grill', 'grill', 'f3', 'f4', 'f5'), ...plate('mags', ['f3', 'p4'], ['f4', 'p5'], ['f5', 'p6']), go('mags', 'island_s'),
  ...finish('bruno', 'p4', 'p5', 'p6'),
  ...up('bruno', ['p4', 'pass_1'], ['p5', 'pass_2'], ['p6', 'pass_3']),
  say('bruno', "Hands! Table two! Wes, they are getting cold while you admire yourself."),
  ...serve('wes', 'pass_pick_b', 't2', ['p4', 't2a'], ['p5', 't2b'], ['p6', 't2c']),
  say('wes', "Three fish. Caught this morning. By somebody. Enjoy."),
  say('rosa', "Wes. Have you apologised to her yet?"),
  say('wes', "[stiffly] Enjoy your fish, Rosa."),
  say('jun', "Apologised to who?"),
  say('tom', "Eat, Jun. I'll draw you a diagram."),
  go('wes', 'waiter_station'),
  ['beat', 3],
  // (table one has eaten)
  ...there('dani', 't1'),
  say('verity', "Please tell the chef the sauce was exactly where I wanted it."),
  say('dani', "I'll tell him. He'll need a moment."),
  ...hide('f1', 'f2', 's1'), ...take('dani', 'p1', 'p2', 'p3'), ...there('dani', 'dirty'), put('dani', 'p1', 'dirty'), put('dani', 'p2', 'dirty'), put('dani', 'p3', 'dirty'),

  // ---------------- table five sends it back
  ...there('dani', 't5'),
  say('dani', "Mrs. Abernathy. How lovely to see you again."),
  say('abernathy', "[imperious] Is it the same fish as last week?"),
  say('dani', "A different fish, Mrs. Abernathy. The same kind."),
  say('abernathy', "Last week's looked at me."),
  say('dani', "[soothing] I'm sure this one won't. One fish."),
  ...there('dani', 'pass_pick_a'),
  say('dani', "Chef. Table five. One fish."),
  say('bruno', "One fish! Mags!"),
  go('otis', 'clean'),
  ...fetch('mags', 'grill', ['f6', 'grill_a']), work('mags', 'grill', 7),
  ...lay('otis', ['p7', 'plate_a']), go('otis', 'island_n'),
  ...turn('mags', 'grill', 'grill', 'f6'), ...plate('mags', ['f6', 'p7']), go('mags', 'island_s'),
  ...finish('bruno', 'p7'),
  ...up('bruno', ['p7', 'pass_3']),
  ...serve('dani', 'pass_pick_a', 't5', ['p7', 't5a']),
  say('dani', "One fish. Exactly as you like it."),
  wait(3),
  ['do', 'abernathy', 'wave_away'],
  say('abernathy', "[after one cool look at it] It's too warm."),
  say('dani', "[evenly] Too warm. Of course. I'll take it back."),
  ...carry('dani', 'pass_pick_a', ['p7', 'pass_3']),
  say('dani', "It's come back. It's too warm."),
  ['do', 'bruno', 'facepalm'],
  say('bruno', "[incredulous] Too warm. It is a hot fish! Warm is the idea of it!"),
  say('otis', "That's one."), ['do', 'otis', 'thumbs_up'],
  say('mags', "I'll leave it on the side for a minute. That's all I'm doing. I am not un-cooking a fish."),
  ...there('mags', 'pass_pick_a'), ...take('mags', 'p7'), wait(0.8), put('mags', 'p7', 'pass_2'), wait(5),
  ...take('mags', 'p7'), wait(0.5), put('mags', 'p7', 'pass_3'), ['bell'], go('mags', 'island_s'),
  ...carry('dani', 't5', ['p7', 't5a']),
  say('dani', "Here we are. Cooler."),
  wait(3),
  ['do', 'abernathy', 'headshake_disappointed'],
  say('abernathy', "Now it's cold."),
  say('dani', "[through a smile] ... Of course it is."),
  ...carry('dani', 'pass_pick_a', ['p7', 'pass_3']),
  say('dani', "[through her teeth] Too cold."),
  say('otis', "[satisfied] That's two. Wes, you win. Lenny owes the pot eleven dollars."),
  say('bruno', "[quietly] Give me the plate."),
  // (the fish off its plate and into a pan on his own stove, the plate in his other hand)
  ...there('bruno', 'pass_pick_a'), ...take('bruno', 'p7'), ...there('bruno', 'stove'), put('bruno', 'f6', 'stove_a'), wait(5),
  say('bruno', "[to himself] Eleven seconds in the pan. Not ten. Not twelve. She will not win."),
  on('bruno', 'f6', 'p7'), ...there('bruno', 'pass_chef'), put('bruno', 'p7', 'pass_3'),
  say('bruno', "Take it yourself, Dani. And tell her the chef sends his love. Through his teeth."),
  ...carry('dani', 't5', ['p7', 't5a']),
  say('dani', "From the chef. With his love."),
  wait(4),
  say('abernathy', "[a long pause] ... It's perfect."),
  say('dani', "[stunned] ... It's perfect?"),
  say('abernathy', "Don't let it go to his head. Tell him it was adequate."),
  ...there('dani', 'pass_pick_a'),
  say('dani', "She says it's perfect. I'm to tell you it was adequate."),
  say('bruno', "[quietly, to the stove] ... We will take adequate."),
  ['beat', 4],

  // ---------------- Dani and Wes in the corridor
  go('wes', 'corridor'), go('dani', 'corridor'), ['arrive', 'dani'], ['arrive', 'wes'], ['face', 'dani', 'wes'], ['face', 'wes', 'dani'],
  say('dani', "You stood her up at a bowling alley."),
  say('wes', "[sighs] My car wouldn't start. And then I was embarrassed. And then it was Friday."),
  say('dani', "So tell her that."),
  say('wes', "You know, I trained you. I remember when you couldn't carry three plates."),
  say('dani', "And I remember you teaching me by dropping four. Go and apologise, Wes."),
  go('dani', 'waiter_station'), go('wes', 'island_e'),

  // ---------------- the apology, with the kitchen listening
  ['arrive', 'wes'], ['face', 'wes', 'mags'],
  say('wes', "Mags. My car died. I should have called. I didn't, because I'm an idiot. I'm sorry."),
  wait(1.5),
  say('mags', "... Were you really embarrassed?"),
  say('wes', "I sat in a dead car for an hour practising what to say."),
  say('otis', "[quietly] He did. I drove past. Twice."),
  say('mags', "[a small laugh] Thursday. You're buying. And if you're late I'm keeping the shoes."),
  say('bruno', "[gruffly] Good. Now can somebody in this building cook something? Anything?"),
  ['beat', 5],
  go('wes', 't6'),
  // (table two has eaten, and has a bet to settle)
  ...there('dani', 't2'),
  say('rosa', "Dani. Settle a bet. Did he say sorry?"),
  say('dani', "He said sorry. She said Thursday. He's buying."),
  say('tom', "[satisfied] Pay up, Jun."),
  say('jun', "I didn't know I had bet."),
  ...hide('f3', 'f4', 'f5'), ...take('dani', 'p4', 'p5', 'p6'), ...there('dani', 'dirty'), put('dani', 'p4', 'dirty'), put('dani', 'p5', 'dirty'), put('dani', 'p6', 'dirty'), go('dani', 'waiter_station'),

  // ---------------- ticket for table six: two steaks, his; and what the stove cost
  ['arrive', 'wes'],
  say('wes', "Evening. Table for two, by the window that isn't a window. Tonight I recommend whatever makes the chef least angry."),
  say('mina', "What makes him least angry?"),
  say('wes', "Steak. He cooks those himself. On a stove he loves more than his own family."),
  say('joel', "[nervous] Two steaks, then. ... Is that all right? I shouldn't order for you. That's a red flag. I read about that."),
  say('mina', "[amused] Two steaks, Joel."),
  say('mina', "And could the chef come out and say hello? I've been listening to him shout all night. I feel as if I know him."),
  say('wes', "[doubtful] I'll ask. From a distance."),
  ...there('lenny', 'island_e'), ['face', 'lenny', 'bruno'],
  say('lenny', "Chef, upstairs have sent down the invoice for the stove."),
  say('bruno', "[warily] ... And?"),
  say('lenny', "They would like to know, quote, whether all eight burners are strictly necessary."),
  wait(1.2),
  say('bruno', "[very quietly] I waited thirty years for that stove. They can have my kidneys first. Both of them."),
  say('mags', "For what it's worth, Chef, it's the best fish this building has ever served."),
  say('bruno', "[moved, hiding it] ... Get back to your station."),
  ['until', 'wes'],
  ...there('wes', 'pass_pick_b'),
  say('wes', "Order in. Table six: two steaks. And they want to know if the chef will come out and say hello."),
  say('bruno', "No."),
  say('wes', "I'll tell them you're shy."),
  go('otis', 'clean'), go('lenny', 'office'),
  ...fetch('bruno', 'stove', ['s2', 'stove_a'], ['s3', 'stove_b']), work('bruno', 'stove', 9),
  ...lay('otis', ['p8', 'plate_a'], ['p9', 'plate_b']),
  go('otis', 'island_n'), work('otis', 'chop', 8),
  wait(2),
  ...turn('bruno', 'stove', 'stove', 's2', 's3'), ...plate('bruno', ['s2', 'p8'], ['s3', 'p9']),
  ...finish('bruno', 'p8', 'p9'),
  ...up('bruno', ['p8', 'pass_1'], ['p9', 'pass_2']),
  say('bruno', "Hands! Six!"),
  ...serve('wes', 'pass_pick_b', 't6', ['p8', 't6a'], ['p9', 't6b']),
  say('wes', "Two steaks. The chef says hello. He said it from quite far away."),
  say('mina', "Did you apologise? To the cook. About the bowling alley."),
  say('wes', "[defeated] Does everybody know?"),
  say('joel', "The door doesn't close properly. We heard... most of it."),
  say('mina', "For the record, Joel. If you are ever going to be late: call."),
  say('joel', "[earnest] I was forty minutes early. I've been here since six."),
  go('wes', 'waiter_station'),

  // ---------------- Otis holds forth; the vault
  ...there('dani', 'pass_pick_a'),
  say('otis', "You know there's a vault downstairs."),
  say('dani', "Everybody knows there's a vault downstairs, Otis."),
  say('otis', "I'm only saying. The policeman who minds it eats here Wednesdays. Soup. Never finishes it."),
  say('mags', "What does that prove?"),
  say('otis', "[slowly] A man who doesn't finish his soup has something on his mind."),
  say('bruno', "Or he has tasted the soup."),
  ['beat', 6],

  // ---------------- the last table, and somebody from upstairs
  ...there('dani', 't3'),
  say('dani', "Good evening, sir. I'm so sorry about the wait. Has anybody..."),
  say('vance', "[mildly] Nobody. An hour and ten minutes. I didn't like to interrupt. It has been marvellous."),
  say('dani', "[carefully] An hour and ten."),
  say('vance', "I should like the fish. The one that is not the same fish. And you may tell your manager his sign is very good."),
  say('dani', "... You're from upstairs."),
  say('vance', "[pleasantly] I'm afraid so."),
  ...there('dani', 'pass_pick_a'),
  say('dani', "[urgently] Chef. Table three. One fish. And he's from upstairs."),
  ...there('lenny', 'pass_pick_b'),
  say('lenny', "[panicking] It's happening! The sign! Is everybody smiling? Otis, you are not smiling!"),
  say('otis', "[calmly] This is it. This is the smile."),
  say('bruno', "Everybody be quiet. Mags. One fish. I will plate it myself."),
  go('otis', 'clean'),
  ...fetch('mags', 'grill', ['f7', 'grill_a']), work('mags', 'grill', 7),
  ...lay('otis', ['p10', 'plate_b']), go('otis', 'island_n'), wait(2),
  ...turn('mags', 'grill', 'grill', 'f7'), ...plate('mags', ['f7', 'p10']), go('mags', 'island_s'),
  ...there('bruno', 'plating'), work('bruno', 'plate', 6),
  say('bruno', "[concentrating] Thirty years. For this. A sprig. ... Another sprig."),
  ...finish('bruno', 'p10'),
  ...carry('bruno', 'pass_chef', ['p10', 'pass_3']),
  ...there('bruno', 'pass_pick_a'), ...take('bruno', 'lid'), wait(0.6), on('bruno', 'lid', 'p10'), go('bruno', 'pass_chef'), ['bell'],
  say('bruno', "Dani. Carry it like it is a baby that owes you money."),
  ...carry('dani', 't3', ['p10', 't3a']), wait(0.5), ...take('dani', 'lid'),
  say('dani', "Your fish, sir. With the chef's compliments."),
  go('lenny', 'door_in'),
  wait(6),
  say('vance', "[setting down his fork] Tell me. What is your secret?"),
  ...hide('f7'),
  ...there('dani', 'pass_pick_a'), put('dani', 'lid', 'lid_home'),
  say('dani', "He finished it. All of it. He asked me one question."),
  say('lenny', "[barely breathing] What question?"),
  say('dani', "He asked what our secret is."),
  wait(1.5),
  say('bruno', "[with great dignity] ... Tell him: eight burners. And thirty years of waiting for them."),
  ['do', 'mags', 'laugh_point'],
  say('mags', "[laughing] Chef!"),
  say('lenny', "[weeping with relief] I'm going to laminate that."),
  ...there('dani', 't3'),
  say('dani', "Eight burners, sir. And thirty years of waiting for them."),
  wait(1),
  say('vance', "[quietly] Then he had better keep all eight."),
  ...there('dani', 'pass_pick_a'),
  say('dani', "Chef. He says: keep all eight."),
  wait(1.5),
  say('bruno', "[clears his throat; gruffly] ... Back to work. All of you."),
  ['beat', 7],

  // ---------------- the last tables cleared, and the night's plates back on their stacks
  go('lenny', 'office'), go('wes', 't6'), go('dani', 't5'),
  ['arrive', 'dani'], ...hide('f6'), ...take('dani', 'p7'), go('dani', 't3'),
  ['arrive', 'wes'], ...hide('s2', 's3'), ...take('wes', 'p8', 'p9'), go('wes', 'dirty'),
  ['arrive', 'dani'], ...take('dani', 'p10'), go('dani', 'dirty'),
  ['arrive', 'wes'], put('wes', 'p8', 'dirty'), put('wes', 'p9', 'dirty'), go('wes', 'coffee'),
  ['arrive', 'dani'], put('dani', 'p7', 'dirty'), put('dani', 'p10', 'dirty'), go('dani', 'waiter_station'),
  say('otis', "[sighing] And they bring it all back to me. Everything comes back. The fish taught us that."),
  say('bruno', "[to the stove, quietly] Good night. ... You were magnificent."),
  ...ready('p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8', 'p9', 'p10'),
  wait(4),
];

// After the story: six orders, each whole in itself (it begins with its plates clean on their stacks and ends with
// them on the dirty pile), played one after another in no order for as long as the kitchen is open.
export const ROUTINES = [
  // two fish for table one
  [
    ...ready('p1', 'p2'), ...there('dani', 't1'),
    say('dani', "Can I get you anything else?"),
    say('nell', "Two more fish. They're smaller than the ones downstairs, but they try harder."),
    say('verity', "Mine as before. On the side. Under. Not touching."),
    say('dani', "In spirit."),
    say('verity', "[warmly] She remembers."),
    ...there('dani', 'pass_pick_a'),
    say('dani', "Order in. Table one: two fish."),
    say('bruno', "Two fish! Mags!"),
    say('mags', "Two fish, heard."),
    go('otis', 'clean'),
    ...fetch('mags', 'grill', ['f1', 'grill_a'], ['f2', 'grill_b']), work('mags', 'grill', 9),
    ...lay('otis', ['p1', 'plate_a'], ['p2', 'plate_b']), go('otis', 'island_n'),
    ...there('bruno', 'grill'), ['face', 'bruno', 'mags'],
    say('bruno', "[inspecting] When did you turn them?"),
    say('mags', "When it was time, Chef."),
    say('bruno', "[grudging] ... It was time."),
    go('bruno', 'pass_chef'),
    ...turn('mags', 'grill', 'grill', 'f1', 'f2'), ...plate('mags', ['f1', 'p1'], ['f2', 'p2']), go('mags', 'island_s'),
    ...finish('bruno', 'p1', 'p2'), ...up('bruno', ['p1', 'pass_3'], ['p2', 'pass_2']),
    say('bruno', "Hands! Table one!"),
    ...serve('dani', 'pass_pick_a', 't1', ['p1', 't1a'], ['p2', 't1b']),
    say('dani', "Two fish. Enjoy."),
    say('gordon', "[mildly] None for me. I'm watching them eat. It's the nearest thing I have to a hobby."),
    go('dani', 'waiter_station'),
    wait(22), ...clear('dani', 't1', ['f1', 'f2'], ['p1', 'p2']),
  ],
  // a steak for table six, the chef's own
  [
    ...ready('p4'), ...there('wes', 't6'),
    say('joel', "Could I have another steak? I was too nervous to taste the first one."),
    say('wes', "A fine choice. The chef cooks those personally. Nobody else is allowed near the stove."),
    ...there('wes', 'pass_pick_b'),
    say('wes', "Order in. Table six: one steak. Medium."),
    say('bruno', "[rolling up his sleeves] Mine."),
    go('otis', 'clean'),
    ...fetch('bruno', 'stove', ['s1', 'stove_a']), work('bruno', 'stove', 9),
    ...lay('otis', ['p4', 'plate_a']), go('otis', 'island_n'),
    say('mags', "Chef, I could watch that for you."),
    say('bruno', "[without turning] You could. You will not."),
    say('otis', "[slowly] He talks to it, you know. When we've gone home."),
    say('bruno', "It listens. Which is more than I can say for some."),
    ...turn('bruno', 'stove', 'stove', 's1'), ...plate('bruno', ['s1', 'p4']), ...finish('bruno', 'p4'), ...up('bruno', ['p4', 'pass_1']),
    say('bruno', "Hands! Six!"),
    ...serve('wes', 'pass_pick_b', 't6', ['p4', 't6a']),
    say('wes', "One steak. Medium. He measured."),
    say('mina', "He's going to be too nervous for this one too."),
    say('joel', "I'm improving. I tasted the bread."),
    go('wes', 'waiter_station'),
    wait(20), ...clear('wes', 't6', ['s1'], ['p4']),
  ],
  // table three want the chef to bring it out himself
  [
    ...ready('p5'), ...there('dani', 't3'),
    say('vance', "Another fish, I think. And this time I should like the chef to bring it himself."),
    say('dani', "I'll ask, sir. I can't promise what you'll get."),
    ...there('dani', 'pass_pick_a'),
    say('dani', "Order in. Table three: one fish. And he wants the chef to bring it out."),
    say('bruno', "No."),
    say('dani', "He says he has already waited an hour and ten minutes once tonight."),
    wait(1),
    say('bruno', "[sighs] ... Mags. One fish. Make it beautiful. I have to stand next to it."),
    go('otis', 'clean'),
    ...fetch('mags', 'grill', ['f1', 'grill_a']), work('mags', 'grill', 8),
    ...lay('otis', ['p5', 'plate_b']), go('otis', 'island_n'),
    ...turn('mags', 'grill', 'grill', 'f1'), ...plate('mags', ['f1', 'p5']), go('mags', 'island_s'),
    ...finish('bruno', 'p5'), ...take('bruno', 'p5'), go('bruno', 't3'),
    say('mags', "He's going out there. In front of people."),
    say('otis', "[slowly] I've seen it once before. A man cried. It might have been him."),
    ['arrive', 'bruno'], put('bruno', 'p5', 't3a'),
    say('bruno', "[stiffly] Your fish. I am the chef."),
    say('vance', "I know who you are. I signed for your stove. It is the best fish in this building."),
    say('bruno', "[stiffly] ... Thank you. I also think so."),
    ...there('bruno', 'pass_chef'),
    say('dani', "How was it?"),
    say('bruno', "[shaken] He was kind. I did not know what to do with my hands."),
    wait(18), ...clear('dani', 't3', ['f1'], ['p5']),
  ],
  // a steak ordered rare, and sent back for it
  [
    ...ready('p6'), ...there('wes', 't2'),
    say('jun', "I'd like the steak, please. Rare. ... Tom says rare is how you can tell a serious person."),
    say('wes', "Rare. Brave. I respect it."),
    ...there('wes', 'pass_pick_b'),
    say('wes', "Order in. Table two: one steak, rare."),
    say('bruno', "Rare. Finally, somebody with taste."),
    go('otis', 'clean'),
    ...fetch('bruno', 'stove', ['s1', 'stove_a']), work('bruno', 'stove', 6),
    ...lay('otis', ['p6', 'plate_a']), go('otis', 'island_n'),
    ...turn('bruno', 'stove', 'stove', 's1'), ...plate('bruno', ['s1', 'p6']), ...finish('bruno', 'p6'), ...up('bruno', ['p6', 'pass_1']),
    say('bruno', "Hands! Two!"),
    ...serve('wes', 'pass_pick_b', 't2', ['p6', 't2a']),
    say('wes', "One steak, rare."), wait(3),
    say('jun', "[alarmed] ... It moved."),
    say('wes', "I'm sure it didn't move."),
    say('tom', "It moved, Wes. It looked at him. I think it's related to Mrs. Abernathy's fish."),
    ...carry('wes', 'pass_pick_b', ['p6', 'pass_1']),
    say('wes', "It's come back, Chef. He says it's too rare. He says it looked at him."),
    say('bruno', "[dangerously calm] He ordered rare."),
    say('wes', "He's changed his mind. People do. I did it twice today."),
    ...there('bruno', 'pass_pick_b'), ...take('bruno', 'p6'), ...there('bruno', 'stove'), put('bruno', 's1', 'stove_a'), wait(4),
    say('mags', "Are you all right, Chef?"),
    say('bruno', "[through his teeth] I am making it wrong. On purpose. For money."),
    on('bruno', 's1', 'p6'), ...there('bruno', 'pass_chef'), put('bruno', 'p6', 'pass_1'), ['bell'],
    ...serve('wes', 'pass_pick_b', 't2', ['p6', 't2a']),
    say('wes', "Medium. As you never asked."),
    say('jun', "Thank you. I'm a medium person. I know that now."),
    go('wes', 'waiter_station'),
    wait(18), ...clear('wes', 't2', ['s1'], ['p6']),
  ],
  // a full table: two fish and a steak, separate bills, both servers
  [
    ...ready('p1', 'p2', 'p3'), ...there('dani', 't1'),
    say('gordon', "The same again. Two fish and a steak."),
    say('verity', "And separate bills this time. Itemised. The sauce on a line of its own."),
    say('dani', "[after a moment] Separate bills. Of course. Why not."),
    go('wes', 'pass_pick_b'), ...there('dani', 'pass_pick_a'),
    say('dani', "Order in. Table one: two fish, one steak. Separate bills."),
    say('bruno', "[shouting] Two fish, one steak! Mags, fish! Otis, plates! The steak is mine."),
    say('mags', "Heard."),
    say('otis', "[slowly] Heard. Eventually."),
    go('otis', 'clean'), go('bruno', 'fridge'),
    ...fetch('mags', 'grill', ['f1', 'grill_a'], ['f2', 'grill_b']), work('mags', 'grill', 10),
    ['arrive', 'bruno'], ...take('bruno', 's1'), ...there('bruno', 'stove'), put('bruno', 's1', 'stove_a'), work('bruno', 'stove', 8),
    ...lay('otis', ['p1', 'plate_a'], ['p2', 'plate_b'], ['p3', 'plate_c']), go('otis', 'island_n'), work('otis', 'chop', 8),
    say('wes', "Separate bills. For three. I trained for this."),
    say('dani', "You trained me for this. You hid in the walk-in."),
    ...turn('mags', 'grill', 'grill', 'f1', 'f2'), ...plate('mags', ['f1', 'p1'], ['f2', 'p2']), go('mags', 'island_s'),
    ...turn('bruno', 'stove', 'stove', 's1'), ...plate('bruno', ['s1', 'p3']),
    ...finish('bruno', 'p1', 'p2', 'p3'), ...up('bruno', ['p1', 'pass_3'], ['p2', 'pass_2'], ['p3', 'pass_1']),
    say('bruno', "Hands! Both of you! Table one!"),
    go('wes', 'pass_pick_b'), ...there('dani', 'pass_pick_a'), ...take('dani', 'p1', 'p2'), ['arrive', 'wes'], ...take('wes', 'p3'),
    go('dani', 't1'), go('wes', 't1'),
    ['arrive', 'dani'], put('dani', 'p1', 't1a'), put('dani', 'p2', 't1b'), ['arrive', 'wes'], put('wes', 'p3', 't1c'),
    say('dani', "Two fish."),
    say('wes', "And the steak. I carried that one. Remember that when you tip."),
    say('gordon', "I'll remember. It's on my bill. Apparently."),
    go('wes', 'waiter_station'), go('dani', 'waiter_station'),
    wait(22), ...clear('dani', 't1', ['f1', 'f2', 's1'], ['p1', 'p2', 'p3']),
  ],
  // something for upstairs, and quickly: the manager carries it up himself
  [
    ...ready('p8'), ...there('lenny', 'pass_pick_a'),
    say('lenny', "[nervous] Chef. Upstairs have telephoned. They would like something sent up. Quickly. They said: whatever is fastest."),
    say('bruno', "[coldly] Fastest."),
    say('lenny', "Their word. Not mine. I would never say fastest to you."),
    say('bruno', "Mags. One fish. Otis, a plate. Lenny, stand there and touch nothing."),
    go('otis', 'clean'),
    ...fetch('mags', 'grill', ['f2', 'grill_a']), work('mags', 'grill', 7),
    ...lay('otis', ['p8', 'plate_a']), go('otis', 'island_n'),
    say('lenny', "Could it go in the microwave? To save time?"),
    wait(1.2),
    say('otis', "[quietly] He said it. He said it out loud."),
    say('bruno', "[very calmly] Lenny. Go and stand further away."),
    go('lenny', 'door_in'),
    ...turn('mags', 'grill', 'grill', 'f2'), ...plate('mags', ['f2', 'p8']), go('mags', 'island_s'),
    ...finish('bruno', 'p8'), ...up('bruno', ['p8', 'pass_3']),
    say('bruno', "Lenny! Hands!"),
    ...there('lenny', 'pass_pick_a'), ...take('lenny', 'p8'),
    say('lenny', "Me? I'm management."),
    say('bruno', "Then manage it up the stairs."),
    ...there('lenny', 'corridor'), wait(6), ...hide('f2'),
    call('lenny', "[calling back] They say thank you! And could it be faster next time!"),
    ...there('lenny', 'dirty'), put('lenny', 'p8', 'dirty'), go('lenny', 'office'),
    say('bruno', "[muttering] Faster. I will show them faster."),
    wait(6),
  ],
];
// What a table says to itself when nobody is at it: [the table, the beat of the story it may be said after (0: from the
// start), the exchange]. A table at a time, each table its own in turn, round and round; what refers to something of
// the night waits until that has happened.
export const TABLES = [
  ['t1', 0, [['nell', "Twenty-three fish in that tank. I counted twice. One of them was reading the menu."], ['gordon', "They can't read, Nell."], ['nell', "That is what they want you to think."]]],
  ['t1', 0, [['verity', "Gordon. Your napkin."], ['gordon', "It's on my lap."], ['verity', "It is on your lap crookedly."], ['gordon', "[sighs] It's a napkin, Verity. It has no straight."]]],
  ['t1', 0, [['gordon', "I won eleven dollars on the machines downstairs."], ['verity', "You put in forty."], ['gordon', "I didn't say it was a good story."]]],
  ['t1', 2, [['verity', "You see? Under, but not touching. It is not complicated."], ['gordon', "Verity, there is a man in that kitchen who has aged a year tonight."], ['verity', "Then he has learned something."]]],
  ['t1', 2, [['nell', "Do you think they'd notice if one went missing? From the tank."], ['gordon', "Eat your fish, Nell."], ['nell', "I'm only saying. There were twenty-three."]]],
  ['t1', 3, [['nell', "Why does it say 'Somebody Important Could Be Anybody' by the door?"], ['gordon', "It's a threat."]]],
  ['t1', 4, [['gordon', "The woman on five has sent her fish back twice."], ['verity', "She has standards."], ['gordon', "[quietly] So that is what they look like from the outside."]]],
  ['t1', 5, [['nell', "Did you hear? The waiter apologised. Thursday. He's buying."], ['verity', "How do you know that?"], ['nell', "The door doesn't shut. I've stopped pretending not to listen."]]],
  ['t2', 0, [['rosa', "Don't look now. Table three. On his own."], ['tom', "... That's Vance. From upstairs."], ['jun', "Should we tell somebody?"], ['tom', "[flatly] And miss this? No."]]],
  ['t2', 0, [['jun', "Is it true the chef talks to the stove?"], ['rosa', "He sings to it, honey. On Mondays. When he thinks we've all gone home."]]],
  ['t2', 0, [['rosa', "The lady at the machines. Dolores. Forty years on the same one."], ['jun', "Does she win?"], ['rosa', "She doesn't play to win, honey. She plays so that it knows she's there."]]],
  ['t2', 2, [['tom', "The policeman on the corridor asked me what is in the soup."], ['rosa', "What did you tell him?"], ['tom', "That it's above my clearance."]]],
  ['t2', 3, [['jun', "The manager has laminated a sign."], ['tom', "Lenny laminates his feelings. It's the only way he can look at them."]]],
  ['t2', 3, [['jun', "Why did the waiter go that colour when you said bowling alley?"], ['rosa', "He stood up the line cook. Forty minutes. In the rain. She was holding the shoes."], ['jun', "... Whose shoes?"], ['tom', "[gravely] That is the part nobody can explain."]]],
  ['t2', 4, [['rosa', "Vance has been sitting there an hour. Nobody has brought him so much as bread."], ['tom', "He's smiling."], ['rosa', "That's what worries me."]]],
  ['t2', 5, [['tom', "Marcus's old man is on the machines again."], ['rosa', "Walter? He told me he was giving it up."], ['tom', "He tells the machine that, too."]]],
  ['t2', 6, [['jun', "Is there really a vault downstairs?"], ['tom', "There is a door. And a policeman who never finishes his soup."], ['rosa', "A man who doesn't finish his soup has something on his mind."]]],
  ['t3', 0, [['vance', "[to himself, writing] Seven fifteen. A man shouted 'eight burners'. Applause from no one."]]],
  ['t3', 2, [['vance', "[to himself] Sauce. On the side. Under. Not touching. ... And they did it. Remarkable."]]],
  ['t3', 3, [['vance', "[reading across the room] 'Somebody Important Could Be Anybody.' ... Quite right."]]],
  ['t3', 3, [['vance', "[noting it down] Bread: none. Water: none. Entertainment: continuous."]]],
  ['t3', 4, [['vance', "[to himself] Returned twice, and he cooked it a third time. ... I should have thrown it at her."]]],
  ['t3', 5, [['vance', "[writing] Thursday. He is buying. ... Good."]]],
  ['t5', 0, [['abernathy', "[to nobody] In my day a fish knew its place. On the plate. Quietly."]]],
  ['t5', 0, [['abernathy', "[to the flowers] You are wilting. Sit up."]]],
  ['t5', 2, [['abernathy', "[sniffing] 'In spirit.' I heard that. I shall be watching my sauce."]]],
  ['t5', 4, [['abernathy', "[to herself] Eleven seconds in the pan. I heard him count. ... It was eleven. Good."]]],
  ['t5', 4, [['abernathy', "Young woman. On table six. He is nervous because he likes you."], ['mina', "[calling back] I know. I'm letting him get there by himself."], ['abernathy', "[approving] Sensible."]]],
  ['t5', 5, [['abernathy', "[to herself] A bowling alley. In the rain. My Harold proposed in a car park. Nobody is perfect."]]],
  ['t6', 0, [['joel', "So. Do you... come to casinos often?"], ['mina', "First time. You?"], ['joel', "My mother says I shouldn't gamble. This is me gambling."]]],
  ['t6', 0, [['joel', "I looked up the menu. I looked up the parking. I looked up you. Not in a strange way."], ['mina', "[laughing] In what way?"], ['joel', "... A thorough way."]]],
  ['t6', 1, [['mina', "Is that man shouting about burners?"], ['joel', "Eight of them. He has said it four times."], ['mina', "I like him. He's sure about something."]]],
  ['t6', 2, [['mina', "Somebody in that kitchen waited forty minutes outside a bowling alley."], ['joel', "[horrified] Forty? I'd have called the police. On myself."]]],
  ['t6', 3, [['joel', "Is this going well? I can't tell. I've been told I can't tell."], ['mina', "It's going well, Joel."], ['joel', "[relieved] I'll stop asking. ... After this once more. Is it?"]]],
  ['t6', 5, [['mina', "He apologised. Did you hear? Thursday."], ['joel', "[fervently] Good for them. I was worried."], ['mina', "You were worried about strangers in a kitchen."], ['joel', "They don't feel like strangers. We have been through a lot tonight."]]],
  ['t6', 6, [['joel', "If this goes well... there is a tank downstairs. With fish. We could look at them."], ['mina', "Are you asking me on a second date before the first one has ended?"], ['joel', "I'm told there are twenty-three."]]],
];
// Everything said in beats, in the order the game numbers it: the story's, then each routine's.
export const SCRIPT = [SHIFT, ...ROUTINES];
