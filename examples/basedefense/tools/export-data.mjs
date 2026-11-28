// export-data.mjs: the game's design data as one JSON file, read out of the source so it cannot drift from it:
// rooms, primary guns, survivors, sentries, enemies and waves, the research tree, the prestige tree, cards and relics.
// Tables (names, costs, tree places) are parsed from Code/*.gs and tools/tech.mjs; one-line formulas are evaluated
// from the source text; what the code computes with live state is written as the formula it uses.
//   node examples/basedefense/tools/export-data.mjs [--out "C:/Users/<you>/Desktop/Base Defense data.json"]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const option = (name, otherwise) => { const i = process.argv.indexOf(name); return i < 0 ? otherwise : process.argv[i + 1]; };
const OUT = path.resolve(option('--out', path.join(os.homedir(), 'Desktop', 'Base Defense data.json')));
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\r\n/g, '\n');

/** The text of a class, from its declaration to the next top-level class. */
function block(text, name) {
  const a = text.search(new RegExp(`\\bclass ${name}\\b`));
  if (a < 0) throw new Error('no class ' + name);
  const next = text.slice(a + 10).search(/\n(public |\[Title)/);
  return next < 0 ? text.slice(a) : text.slice(a, a + 10 + next);
}
/** const ints of a class: { Name: value }. */
function consts(text) {
  const out = {};
  for (const line of text.matchAll(/public const int ([^;]+);/g)) for (const pair of line[1].split(',')) { const m = /(\w+)\s*=\s*(-?\d+)$/.exec(pair.trim()); if (m) out[m[1]] = +m[2]; }
  return out;
}
/** An array initialiser `Name = { ... }` as values: strings, numbers, or the last word of A.B identifiers (looked up in `names`). */
function array(text, name, names = {}) {
  const m = new RegExp(`\\b${name} = \\{([\\s\\S]*?)\\};`).exec(text);
  if (!m) throw new Error('no array ' + name);
  const items = [];
  let item = '', quoted = false;
  for (const ch of m[1]) {
    if (ch === '"') quoted = !quoted;
    if (ch === ',' && !quoted) { items.push(item.trim()); item = ''; } else item += ch;
  }
  if (item.trim()) items.push(item.trim());
  return items.map(v => v.startsWith('"') ? v.slice(1, -1) : /^-?[\d.]+f?$/.test(v) ? +v.replace(/f$/, '') : (() => { const key = v.split('.').pop(); return key in names ? names[key] : key; })());
}
/** A one-line `=> expression;` method as a JS function of its parameters. */
function formula(text, name, scope = {}) {
  const m = new RegExp(`\\b${name}\\( ([^)]*) \\) => ([^;]+);`).exec(text);
  if (!m) throw new Error('no formula ' + name);
  const params = m[1].split(',').map(p => p.trim().split(' ').pop());
  const body = m[2].replace(/(\d)f\b/g, '$1').replace(/\((int|float)\)/g, '');
  const fn = new Function(...Object.keys(scope), ...params, `const { min, max, pow, floor } = Math; return ${body};`);
  return { text: m[2].trim(), call: (...args) => fn(...Object.values(scope), ...args) };
}
const round = (v, places = 3) => +v.toFixed(places);

const game = read('Code/Game.gs'), cardsText = read('Code/Cards.gsx'), hordeText = read('Code/Horde.gs'), squadText = read('Code/Squad.gsx'), techTool = read('tools/tech.mjs');

// ---- cards
const deck = block(cardsText, 'CardDeck'), deckIds = consts(deck);
const STAT = array(deck, 'StatName'), BASE = array(deck, 'Base'), UNIT = array(deck, 'Unit'), WORTH = array(deck, 'Worth'), RARITY = array(deck, 'RarityName');
const SINGLE = array(deck, 'SingleName'), PAIR_A = array(deck, 'PairA'), PAIR_B = array(deck, 'PairB'), PAIR = array(deck, 'PairName');
const PATHS = array(block(cardsText, 'Cards'), 'Paths');
const statKey = Object.fromEntries(Object.entries(deckIds).filter(([k, v]) => v < STAT.length && !['Common', 'Rare', 'Epic', 'Legendary', 'Rarities'].includes(k)).map(([k, v]) => [v, k]));
const cardPath = formula(deck, 'Path');
const UNITS = ['percent', 'metres', 'count', 'scrap', 'percent taken off'];
const worth = (stat, rarity, paired) => UNIT[stat] === 2 ? rarity + 1 : round(BASE[stat] * WORTH[rarity] * (paired ? 1 : 2));
const shown = (stat, value) => `${UNIT[stat] === 4 ? '-' : '+'}${Math.round(value * (UNIT[stat] === 0 || UNIT[stat] === 4 ? 100 : 1))}${['%', ' M', '', '', '%'][UNIT[stat]]} ${STAT[stat]}`;
const effect = (stat, paired) => ({ stat, statKey: statKey[stat], byRarity: RARITY.map((_, r) => worth(stat, r, paired)), shown: RARITY.map((_, r) => shown(stat, worth(stat, r, paired))) });
const cards = {
  note: 'After every cleared wave the player picks one card. A card of one stat gives twice what a card of two stats gives of each. Every fifth wave deals relics instead.',
  dealt: { base: 3, plus: 'research WIDER DEAL level, +1 with the WAR BONDS relic', most: 5 },
  rarities: RARITY.map((name, r) => ({ id: r, name, worth: WORTH[r], chance: [0.6, 0.27, 0.1, 0.03][r] })),
  rarityRoll: 'roll in 0..1 (halved by WAR BONDS): under 0.03 legendary, under 0.13 very rare, under 0.4 rare, else common',
  valueFormula: 'count stats: rarity + 1; others: Base x Worth[rarity] x (2 for a single-stat card, 1 for a pair card)',
  paths: PATHS,
  stats: STAT.map((name, id) => ({ id, key: statKey[id], name, unit: UNITS[UNIT[id]], base: BASE[id], path: PATHS[cardPath.call(id)] })),
  cards: [
    ...SINGLE.map((name, i) => ({ id: i, name, kind: 'single', path: PATHS[cardPath.call(i)], effects: [effect(i, false)] })),
    ...PAIR.map((name, i) => ({ id: SINGLE.length + i, name, kind: 'pair', path: PATHS[cardPath.call(PAIR_A[i])], effects: [effect(PAIR_A[i], true), effect(PAIR_B[i], true)] })),
  ],
};

// ---- relics
const relicText = block(game, 'Relic'), relicIds = consts(relicText);
const relics = { note: 'Offered three at a time after every fifth wave; each can be owned once.', relics: array(relicText, 'Name').map((name, id) => ({ id, key: Object.keys(relicIds).find(k => relicIds[k] === id && k !== 'Count'), name, does: array(relicText, 'Does')[id] })) };

// ---- prestige
const perkText = block(game, 'Perk'), perkIds = consts(perkText);
const perkPaths = array(perkText, 'PathName'), perkName = array(perkText, 'Name'), perkDoes = array(perkText, 'Does'), perkMost = array(perkText, 'Most'), perkIcon = array(perkText, 'Icon');
const perkPath = array(perkText, 'Path'), perkRow = array(perkText, 'Row'), perkColumn = array(perkText, 'Column'), perkNeeds = array(perkText, 'Needs'), perkStat = array(perkText, 'Stat', deckIds), perkStep = array(perkText, 'Step');
const grant = formula(game, 'Grant'), target = formula(game, 'Target'), last = consts(block(game, 'Game')).LastPrestige;
const prestige = {
  note: 'Reaching the goal wave lets the player prestige: the run restarts, points are granted, and points buy nodes that last across runs.',
  ranks: last, goalWave: { formula: target.text, byRank: Array.from({ length: last }, (_, p) => target.call(p)) },
  pointsGranted: { formula: grant.text, byRank: Array.from({ length: last }, (_, p) => grant.call(p)) },
  nodeCost: 'level bought costs (current level + 1) points', enemyHealth: 'x (1 + 0.12 per rank)',
  paths: perkPaths.map((name, id) => ({ id, name, icon: array(perkText, 'PathIcon')[id] })),
  nodes: perkName.map((name, id) => ({ id, key: Object.keys(perkIds).find(k => perkIds[k] === id && !['Old', 'Count', 'Paths'].includes(k)) ?? null, name, does: perkDoes[id], path: perkPaths[perkPath[id]], row: perkRow[id], column: perkColumn[id],
    levels: perkMost[id], costs: Array.from({ length: perkMost[id] }, (_, l) => l + 1), needs: perkNeeds[id] < 0 ? null : perkName[perkNeeds[id]], needsLevel: perkNeeds[id] < 0 ? 0 : 1,
    icon: perkIcon[id], cardStat: typeof perkStat[id] === 'number' && perkStat[id] >= 0 ? statKey[perkStat[id]] : null, step: perkStep[id] || null })),
};

// ---- research (tools/tech.mjs is the source of Code/Tech.gs)
const numbers = /const GROWTH = ([\d.]+), LAB_OFF = ([\d.]+), LAB_FLOOR = ([\d.]+);/.exec(techTool).slice(1).map(Number);
const [GROWTH, LAB_OFF, LAB_FLOOR] = numbers;
const BRANCHES = new Function(`return ${/const BRANCHES = (\[[^\n]+\]);/.exec(techTool)[1]};`)();
const every = new Function('const NONE = 0, MORE = 1, LESS = 2, METRES = 3, COUNT = 4, SHRINK = 5; return ' + techTool.slice(techTool.indexOf('const EVERY = ') + 14, techTool.indexOf('\n];', techTool.indexOf('const EVERY = ')) + 2) + ';')();
const cost = (first, level, labs = 1) => Math.max(5, Math.round(first * GROWTH ** level * Math.max(1 - LAB_OFF * (labs - 1), LAB_FLOOR) / 5) * 5);
const TECH_UNITS = ['unlock', 'percent more', 'percent less', 'metres', 'count', 'percent shrink a level'];
const nameOf = Object.fromEntries(every.map(r => [r[1], r[2]]));
const research = {
  note: 'Bought with scrap between waves; needs a research lab. Costs are for one lab.',
  costGrowth: GROWTH, costFormula: 'max( 5, round( first x growth ^ level x labPrice / 5 ) x 5 )', labPrice: `each lab after the first takes ${LAB_OFF * 100}% off, down to ${LAB_FLOOR * 100}%`,
  branches: BRANCHES.map(([name, icon], id) => ({ id, name, icon })),
  nodes: every.map(([id, key, name, branch, column, row, levels, first, needs, needsLevel, icon, unit, step, changes, how]) => ({ id, key, name, branch: BRANCHES[branch][0], column, row, levels, firstCost: first,
    costs: Array.from({ length: levels }, (_, l) => cost(first, l)), totalCost: Array.from({ length: levels }, (_, l) => cost(first, l)).reduce((a, b) => a + b, 0),
    needs: needs ? nameOf[needs] : null, needsKey: needs, needsLevel: needs ? needsLevel : 0, icon, unit: TECH_UNITS[unit], step, changes, formula: how })).sort((a, b) => BRANCHES.findIndex(x => x[0] === a.branch) - BRANCHES.findIndex(x => x[0] === b.branch) || a.row - b.row || a.column - b.column),
};

// ---- enemies and waves
const horde = block(hordeText, 'Horde'), kinds = consts(horde);
const KIND = ['Walker', 'Runner', 'Brute', 'Spitter', 'Boss'], scope = Object.fromEntries(KIND.map(k => [k, kinds[k]]));
const stat = name => formula(horde, name, { ...scope, SpitRange: 9 });
const [radius, height, health, speed, damage, period, mass, stunTime, stunNeed] = ['Radius', 'Height', 'BaseHealth', 'BaseSpeed', 'BaseDamage', 'Period', 'Mass', 'StunTime', 'StunNeed'].map(stat);
const scrapOf = formula(horde, 'Scrap', scope);
const wave = name => formula(horde, name, { Regulars: w => Math.trunc(6 + 4.2 * w + 0.16 * w * w) });
const regulars = w => Math.trunc(6 + 4.2 * w + 0.16 * w * w), bosses = { text: 'every fifth wave: 1 + wave / 15, rounded down', call: w => w > 0 && w % 5 === 0 ? 1 + Math.trunc(w / 15) : 0 }, haste = wave('Haste'), might = wave('Might'), arc = wave('Arc'), interval = wave('Interval'), bonus = wave('Bonus');
const tough = w => { const a = Math.min(w - 1, 29), past = Math.max(w - 30, 0); return 1 + 0.12 * a + 0.006 * a * a + 0.2 * past; };
const enemies = {
  note: 'Health, speed and damage are multiplied by the wave factors below. Sentries and survivors hit some kinds harder or softer.',
  kinds: KIND.map((name, id) => ({ id, name, health: health.call(id), speed: speed.call(id), damage: damage.call(id), attackEvery: period.call(id), radius: radius.call(id), height: height.call(id), mass: mass.call(id),
    stunSeconds: stunTime.call(id), stunNeedsShareOfHealth: stunNeed.call(id), scrap: id === kinds.Boss ? '100 + 10 x wave' : scrapOf.call(id, 1),
    firstSeenWave: [1, 3, 6, 9, 5][id], sentryDamageFactor: id === 2 || id === 4 ? '0.3 + 0.2 x TUNGSTEN BELTS level + card bonus' : id === 3 ? 0.8 : 1.4, survivorDamageFactor: id === 1 ? 0.6 : id === 2 || id === 4 ? 1.3 : 1 })),
  mix: 'from wave 3 runners (12% rising 3% a wave to 34%), from wave 6 brutes (5% rising to 14%), from wave 9 spitters (5% rising to 16%); the rest walkers',
  spawnRadius: 29, bossHealth: 'x (1 + 0.4 x (wave / 5 - 1))',
  waveFormulas: { regulars: '6 + 4.2 w + 0.16 w^2', bosses: bosses.text, health: '1 + 0.12 a + 0.006 a^2 + 0.2 x (w - 30 if above), a = min( w - 1, 29 ); x (1 + 0.12 x prestige rank)', speed: haste.text, damage: might.text, arcRadians: arc.text, secondsBetweenPacks: interval.text, clearedBonus: bonus.text },
  waves: Array.from({ length: 40 }, (_, k) => { const w = k + 1; return { wave: w, regulars: regulars(w), bosses: bosses.call(w), healthFactor: round(tough(w)), speedFactor: round(haste.call(w)), damageFactor: round(might.call(w)), arcDegrees: Math.round(arc.call(w) * 180 / Math.PI), secondsBetweenPacks: round(interval.call(w), 2), clearedBonus: bonus.call(w) }; }),
};

// ---- the base, its guns and the people on it
const prices = array(block(squadText, 'Squad'), 'Prices'), roles = array(block(squadText, 'Squad'), 'Names');
const works = block(read('Code/Works.gsx'), 'Works'), orderName = array(works, 'Name'), orderDoes = array(works, 'Does'), orderPrice = array(works, 'Price'), orderWait = array(works, 'Wait'), orderLasts = array(works, 'Lasts'), orderNeeds = array(works, 'Needs'), about = array(works, 'About');
const techName = Object.fromEntries([...techTool.matchAll(/\[\d+, '(\w+)', '([^']+)'/g)].map(m => [m[1], m[2]]));
const orders = room => [0, 1, 2].map(slot => { const k = room * 3 + slot; return { name: orderName[k], does: orderDoes[k], price: orderPrice[k], cooldownSeconds: orderWait[k], lastsSeconds: orderLasts[k], unlock: slot === 0 ? null : slot === 1 ? 'research ' + (techName[orderNeeds[k]] || orderNeeds[k]) : 'wave 8' }; });
const told = room => about[room * 2] + ' ' + about[room * 2 + 1];
const base = {
  grid: { across: 3, deep: 3, storeys: 4, cellMetres: 5, storeyMetres: 3.2, storeysAllowed: '2 + TALL FRAMES level' },
  rooms: [
    { name: 'SCAFFOLD', cost: 40, health: 120, does: 'An empty frame: a deck to stand on and a room to fit out.' },
    { name: 'RESEARCH LAB', cost: 90, health: 260, does: told(0), orders: orders(0) },
    { name: 'WORKSHOP', cost: 80, health: 260, does: told(1), orders: orders(1) },
    { name: 'BARRACKS', cost: 70, health: 260, does: told(2), orders: orders(2) },
    { name: 'COMMAND POST', cost: 0, health: 420, does: told(3), orders: orders(3) },
    { name: 'BIOPLANT', cost: 110, health: 260, unlock: 'BIOPLANT', does: told(4), orders: orders(4) },
  ],
  orders: 'Every room has three orders: the first from the day it is built, the second once its research is done, the third from wave 8. A long study costs half the price of the upgrade, paid when it finishes 75 s later; every lab runs one study of its own, up to four.',
  biomass: { aBody: { walker: 6, runner: 5, spitter: 8, brute: 14, boss: 60 }, sweeperCarries: 30, sweptASecond: 5, scrapABiomass: 1, sweepersAPlant: 2 },
  costFormula: 'cost x (1 - 0.1 x PREFAB PARTS level) x max( 1 - card building cost, 0.4 )',
  healthFormula: 'health x (1 + 0.25 x REINFORCED WALLS) x (1 + 0.15 x HARDENED) x (1 + card cell health) x (0.7 with GLASS CANNON); command post also x (1 + 0.5 x LAST STAND)',
  barricades: { rings: 'BARRICADES level, up to 3', postsARing: 16, ringRadiusMetres: [14, 17.2, 20.4], health: '160 x (1 + 0.35 x STEEL PLATING) x (1 + 0.15 x HARDENED) x (1 + card barricade health)' },
  startingScrap: '150 + 100 x HEAD START',
};
const guns = {
  note: 'One primary gun, fired by the player. Range grows with the storey it is mounted on.',
  range: '13 + 7 x storey + 4 x LONG BARREL + 2 x FLOODLIGHTS + card range, plus the gun\'s own offset',
  heat: 'each shot adds heat; at 1 the gun jams until it cools below 0.25',
  guns: [
    { id: 0, name: 'M2 .50 CAL', unlock: null, damage: 30, shotsASecond: 9, heatAShot: 0.045, spread: 0.006, rangeOffset: 0, pierce: 0 },
    { id: 1, name: 'MINIGUN', unlock: 'MINIGUN', damage: 11, shotsASecond: '12 spinning up to 32', heatAShot: 0.017, spread: 0.02, rangeOffset: -4, pierce: 0 },
    { id: 2, name: 'ANTI-MATERIEL RIFLE', unlock: 'AM RIFLE', damage: 280, shotsASecond: 0.9, heatAShot: 0.22, spread: 0.0005, rangeOffset: 14, pierce: 2 },
  ],
  damageFormula: 'damage x (1 + 0.25 x HEAVY ROUNDS) x (1 + 0.1 x GUNSMITH) x (1 + card damage) x relics',
};
const survivors = {
  note: 'Recruited onto open decks. Rank 1 to 4; promoting costs half the price times the next rank. Each rank adds 20% damage.',
  capacity: '2 + 3 x barracks + BUNKS level + BUNKHOUSE + card survivors, up to 24', seatsADeck: 4,
  kinds: [
    { id: 1, name: roles[1], price: prices[1], unlock: null, damage: 14, secondsAShot: 0.5, reach: '9 + 4 x storey', does: 'Cheap and close.' },
    { id: 2, name: roles[2], price: prices[2], unlock: 'RIFLE SQUAD', damage: 24, secondsAShot: 0.32, reach: '13 + 6 x storey', does: 'Fast, long fire.' },
    { id: 3, name: roles[3], price: prices[3], unlock: 'GRENADIER', damage: 90, secondsAShot: 6, reach: '14 + 5 x storey', blastMetres: 3.2, does: 'Lobs a blast into the crowd.' },
    { id: 4, name: roles[4], price: prices[4], unlock: 'ROCKETEER', damage: 160, secondsAShot: 5, reach: '18 + 7 x storey', blastMetres: 2.6, does: 'One heavy rocket at the biggest threat.' },
    { id: 5, name: roles[5], price: prices[5], unlock: 'ENGINEERS, and a workshop', repairASecond: 22, reach: '3.5 + 2.5 x LONG CABLES', does: 'Repairs cells and barricades.' },
    { id: 6, name: roles[6], price: prices[6], unlock: 'a bioplant', carries: 30, does: 'Walks out to where the dead fell, sweeps the blood up and carries it to the bioplant. Does not count against the size of the squad; two a bioplant.' },
  ],
  versus: { runners: 0.6, brutesAndBosses: 1.3, others: 1 },
};
const sentries = {
  note: 'Built on open decks once unlocked by research.', price: 120, refund: 60, damage: 9, shotsASecond: 6,
  reach: '9.5 + 4 x storey + 2.5 x OPTICS + FLOODLIGHTS + card range', slots: '2 + POWER GRID (research) + POWER GRID (prestige) + card sentry guns, up to 12',
  versus: { walkersAndRunners: 1.4, spitters: 0.8, brutesAndBosses: '0.3 + 0.2 x TUNGSTEN BELTS + card bonus' },
  damageFormula: 'damage x (1 + 0.25 x BELT FEED) x (1 + 0.1 x AUTOMATION) x (1 + card sentry damage) x versus',
};

const events = {
  note: 'Rolled once a wave, from wave 2. One event so far.',
  supplyDrop: { chanceAWave: '0.3 + 0.1 x AIR CORRIDOR + card chance, at most 0.95', falls: '42 m at 6.5 m a second, 13 to 20 m from the base, 5 to 15 s into the wave',
    scrap: '(50 + 22 x wave) x (1 + 0.3 x HEAVY PALLETS + card contents)', gunMustDeal: '140 x (1 + 0.3 x (wave - 1)), primary gun only',
    deadMustDeal: '90 x (1 + 0.2 x (wave - 1)); three in four of the dead within 11 m turn aside for it; every zombie within 3.4 m deals its damage a second', freeCard: 'MANIFEST (legendary, taken once): 10% of a free card deal for every drop opened',
    example: Array.from({ length: 6 }, (_, k) => { const w = k * 5 + 2; return { wave: w, scrap: 50 + 22 * w, gunMustDeal: Math.round(140 * (1 + 0.3 * (w - 1))), deadMustDeal: Math.round(90 * (1 + 0.2 * (w - 1))) }; }) },
};
const medalText = block(read('Code/Profile.gs'), 'Medal'), medalName = array(medalText, 'Name'), medalHow = array(medalText, 'How');
const medals = { note: 'Kept across runs with the settings and the ledger (save slots 1 to 3).', medals: medalName.map((name, id) => ({ id, name, earnedBy: medalHow[id] })) };
let commit = '';
try { commit = execFileSync('git', ['-C', ROOT, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { }
const data = { game: 'Base Defense', exported: new Date().toISOString().slice(0, 10), commit,
  about: 'Tables are read from the game\'s source. Text values are formulas the game evaluates with live state; names in capitals inside them are research, prestige nodes, cards or relics from this file.',
  base, guns, survivors, sentries, enemies, events, research, prestige, cards, relics, medals };
fs.writeFileSync(OUT, JSON.stringify(data, null, 2) + '\n');
console.log(`${OUT}\n  ${research.nodes.length} research nodes, ${prestige.nodes.length} prestige nodes, ${cards.cards.length} cards (${cards.stats.length} stats), ${relics.relics.length} relics, ${enemies.kinds.length} enemy kinds, ${survivors.kinds.length} survivor kinds, ${guns.guns.length} guns, ${base.rooms.length} rooms`);
