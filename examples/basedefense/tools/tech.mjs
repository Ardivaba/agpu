// tech.mjs — the tech tree's data, one row a tech, written out as the tables GPU# reads:
//   Code/Tech.gs   every tech's name, branch, place on the tree, levels, cost, prerequisite, effect and icon
//   node examples/basedefense/tools/tech.mjs [--table] [--waves]
// --table prints the tree as markdown (id, name, levels, costs, what a level does, the formula its user applies);
// --waves prints what a player who spends everything on research owns after each wave, against the income the
// costs are balanced for (INCOME below: what a wave's kills pay in all).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const GROWTH = 1.8, LAB_OFF = 0.1, LAB_FLOOR = 0.5;
const INCOME = wave => 50 + 10 * wave + 4.5 * wave * wave + (wave % 5 ? 0 : 100 + 10 * wave), BONUS = wave => 10 + 5 * wave;
const BRANCHES = [['PRIMARY GUN', 'Gun'], ['PISTOLS', 'Pistol'], ['RIFLES', 'Rifle'], ['GRENADIERS', 'Grenade'], ['ROCKETEERS', 'Rocket'], ['FORTIFICATION', 'Guard'], ['SUPPORT', 'Build'], ['ECONOMY', 'Scrap'], ['SENTRY GUNS', 'Range']];
const NONE = 0, MORE = 1, LESS = 2, METRES = 3, COUNT = 4, SHRINK = 5;

// [id, constant, name, branch, column (-1 left, 0 middle, 1 right), row, levels, first cost, needs (constant), at level, icon, unit, a level's step, what it changes, the formula for whoever uses it]
// A constant of class T (Game.gs) keeps its id; the others are new and become constants of class Tech.
// Techs whose user does not apply them yet: they keep their id and constant and stay off the tree until it does.
const HELD = new Set([]);
const EVERY = [
  [48, 'CardDraw', 'WIDER DEAL', 7, 0, 4, 2, 220, 'Salvage', 2, 'Money', COUNT, 1, 'MORE CARDS TO CHOOSE FROM AFTER A WAVE', 'cards dealt 3 + L'],
  [7, 'TurretUnlock', 'SENTRY GUNS', 8, 0, 0, 1, 140, null, 0, 'Range', NONE, 0, 'SENTRY GUNS CAN BE BUILT ON OPEN DECKS', 'turrets buildable: strong against walkers and runners, weak against brutes and bosses'],
  [8, 'TurretDamage', 'BELT FEED', 8, -1, 1, 5, 50, 'TurretUnlock', 1, 'Crit', MORE, 25, 'SENTRY DAMAGE', 'damage x (1 + 0.25 L)'],
  [19, 'TurretRate', 'MOTOR DRIVE', 8, 1, 1, 5, 55, 'TurretUnlock', 1, 'Speed', MORE, 15, 'SENTRY RATE OF FIRE', 'rate x (1 + 0.15 L)'],
  [27, 'TurretRange', 'OPTICS', 8, -1, 2, 3, 60, 'TurretDamage', 1, 'Range', METRES, 4, 'SENTRY RANGE', 'range + 4 L m'],
  [28, 'TurretSlots', 'POWER GRID', 8, 1, 2, 4, 90, 'TurretRate', 1, 'Bullets', COUNT, 1, 'MORE SENTRY GUNS AT ONCE', 'sentries 2 + L'],
  [29, 'TurretAP', 'TUNGSTEN BELTS', 8, 0, 3, 3, 160, 'TurretDamage', 3, 'Mine', MORE, 20, 'SENTRY DAMAGE TO BRUTES AND BOSSES', 'armoured factor 0.3 + 0.2 L'],
  [0, 'M2Damage', 'HEAVY ROUNDS', 0, 0, 0, 5, 40, null, 0, 'Crit', MORE, 25, 'DAMAGE OF EVERY PRIMARY GUN', 'damage x (1 + 0.25 L)'],
  [1, 'M2FireRate', 'FAST FEED', 0, -1, 1, 4, 50, 'M2Damage', 1, 'Speed', MORE, 15, 'RATE OF FIRE OF EVERY PRIMARY GUN', 'rate x (1 + 0.15 L)'],
  [2, 'M2Cooling', 'BARREL COOLING', 0, 1, 1, 4, 45, 'M2Damage', 1, 'Clock', LESS, 15, 'HEAT A SHOT, EVERY PRIMARY GUN', 'heat a shot x (1 - 0.15 L)'],
  [6, 'M2Stability', 'TRIPOD BRACE', 0, -1, 2, 3, 60, 'M2FireRate', 1, 'Target', LESS, 25, 'SPREAD OF EVERY PRIMARY GUN', 'spread x (1 - 0.25 L)'],
  [5, 'M2Pierce', 'AP ROUNDS', 0, 1, 2, 3, 90, 'M2Cooling', 2, 'Bullets', COUNT, 1, 'ZOMBIES A ROUND GOES THROUGH, EVERY PRIMARY GUN', 'a round hurts 1 + L zombies along its line'],
  [3, 'M2Range', 'LONG BARREL', 0, -1, 3, 3, 70, 'M2Stability', 1, 'Range', METRES, 4, 'RANGE OF EVERY PRIMARY GUN', 'range + 4 L m'],
  [37, 'MinigunUnlock', 'MINIGUN', 0, 1, 3, 1, 260, 'M2FireRate', 2, 'Speed', NONE, 0, 'A SECOND PRIMARY GUN: A STORM OF LIGHT ROUNDS. Q SWITCHES', 'primary weapon 1; every primary upgrade applies to it'],
  [39, 'SniperUnlock', 'AM RIFLE', 0, 1, 4, 1, 320, 'M2Range', 1, 'Target', NONE, 0, 'A THIRD PRIMARY GUN: ONE HUGE ROUND THROUGH A LINE. Q SWITCHES', 'primary weapon 2; every primary upgrade applies to it'],
  [38, 'SniperPierce', 'TUNGSTEN CORE', 0, 1, 5, 3, 180, 'SniperUnlock', 1, 'Bullets', COUNT, 1, 'MORE ZOMBIES A ROUND GOES THROUGH, EVERY PRIMARY GUN', 'pierce + L, all primary weapons'],
  [4, 'M2Explosive', 'HE ROUNDS', 0, -1, 4, 3, 220, 'M2Damage', 4, 'Mine', METRES, 0.5, 'BLAST AROUND EVERY HIT', 'L > 0: Horde.Blast( hit, 0.5 + 0.5 L m, 40% of the damage )'],

  [11, 'PistolDamage', 'HOLLOW POINTS', 1, 0, 0, 5, 30, null, 0, 'Crit', MORE, 25, 'PISTOL DAMAGE', 'damage x (1 + 0.25 L)'],
  [12, 'PistolRate', 'DOUBLE TAP', 1, -1, 1, 4, 35, 'PistolDamage', 1, 'Speed', MORE, 20, 'PISTOL RATE OF FIRE', 'rate x (1 + 0.2 L)'],
  [13, 'PistolRange', 'STEADY AIM', 1, 1, 1, 3, 35, 'PistolDamage', 1, 'Range', METRES, 2.5, 'PISTOL RANGE', 'range + 2.5 L m'],
  [14, 'PistolCrit', 'HEADSHOTS', 1, -1, 2, 3, 70, 'PistolRate', 2, 'Skull', MORE, 10, 'CHANCE OF A TRIPLE-DAMAGE HIT', 'a shot does x 3 with chance 0.10 L'],
  [15, 'PistolAkimbo', 'AKIMBO', 1, 0, 3, 1, 260, 'PistolDamage', 4, 'Pistol', NONE, 0, 'TWO SHOTS EVERY TRIGGER PULL', 'L > 0: every shot is two bullets'],

  [20, 'RifleUnlock', 'RIFLE SQUAD', 2, 0, 0, 1, 120, 'PistolDamage', 2, 'Rifle', NONE, 0, 'RIFLEMEN CAN BE RECRUITED', 'L > 0: the rifle kind can be recruited'],
  [21, 'RifleDamage', 'MATCH AMMO', 2, -1, 1, 5, 45, 'RifleUnlock', 1, 'Crit', MORE, 25, 'RIFLE DAMAGE', 'damage x (1 + 0.25 L)'],
  [22, 'RifleRate', 'GAS PISTON', 2, 1, 1, 4, 50, 'RifleUnlock', 1, 'Speed', MORE, 20, 'RIFLE RATE OF FIRE', 'rate x (1 + 0.2 L)'],
  [23, 'RifleRange', 'SCOPES', 2, -1, 2, 3, 55, 'RifleDamage', 1, 'Range', METRES, 4, 'RIFLE RANGE', 'range + 4 L m'],
  [24, 'RiflePierce', 'STEEL CORE', 2, 1, 2, 3, 90, 'RifleRate', 2, 'Bullets', COUNT, 1, 'ZOMBIES A ROUND GOES THROUGH, EVERY PRIMARY GUN', 'a round hurts 1 + L zombies along its line'],
  [25, 'RifleCrit', 'MARKSMAN', 2, -1, 3, 3, 100, 'RifleRange', 2, 'Skull', MORE, 12, 'CHANCE OF A TRIPLE-DAMAGE HIT', 'a shot does x 3 with chance 0.12 L'],
  [26, 'RifleBurst', 'BURST FIRE', 2, 0, 4, 1, 320, 'RiflePierce', 2, 'Rifle', NONE, 0, 'THREE ROUNDS EVERY TRIGGER PULL', 'L > 0: every shot is a burst of three'],

  [30, 'GrenadeUnlock', 'GRENADIER', 3, 0, 0, 1, 200, 'RifleUnlock', 1, 'Grenade', NONE, 0, 'GRENADIERS CAN BE RECRUITED', 'L > 0: the grenadier kind can be recruited'],
  [31, 'GrenadeDamage', 'HIGH EXPLOSIVE', 3, -1, 1, 5, 60, 'GrenadeUnlock', 1, 'Crit', MORE, 25, 'GRENADE DAMAGE', 'damage x (1 + 0.25 L)'],
  [32, 'GrenadeRadius', 'WIDE BLAST', 3, 1, 1, 4, 65, 'GrenadeUnlock', 1, 'Explosive', METRES, 0.5, 'GRENADE BLAST RADIUS', 'radius + 0.5 L m'],
  [33, 'GrenadeCooldown', 'QUICK LOAD', 3, -1, 2, 4, 70, 'GrenadeDamage', 1, 'Clock', SHRINK, 15, 'GRENADE COOLDOWN', 'cooldown x 0.85 ^ L'],
  [36, 'GrenadeRange', 'LONG THROW', 3, 1, 2, 3, 60, 'GrenadeRadius', 1, 'Range', METRES, 5, 'GRENADE RANGE', 'range + 5 L m'],
  [35, 'GrenadeFire', 'INCENDIARY', 3, 1, 3, 3, 130, 'GrenadeRange', 1, 'Fire', MORE, 15, 'OF THE DAMAGE AGAIN, EACH SECOND FOR 3 S', 'L > 0: 1, 2 and 3 s after the blast, Horde.Blast( at, radius, damage x 0.15 L )'],
  [34, 'GrenadeCluster', 'CLUSTER BOMBS', 3, 0, 4, 3, 240, 'GrenadeDamage', 3, 'Grenade', COUNT, 2, 'BOMBLETS THROWN ROUND THE BLAST', '2 L bomblets land round the blast 0.4 s later, each 40% of the damage and 60% of the radius'],

  [40, 'RocketUnlock', 'ROCKETEER', 4, 0, 0, 1, 320, 'GrenadeUnlock', 1, 'Rocket', NONE, 0, 'ROCKETEERS CAN BE RECRUITED', 'L > 0: the rocketeer kind can be recruited'],
  [41, 'RocketDamage', 'SHAPED CHARGE', 4, -1, 1, 5, 80, 'RocketUnlock', 1, 'Crit', MORE, 25, 'ROCKET DAMAGE', 'damage x (1 + 0.25 L)'],
  [42, 'RocketRadius', 'FRAGMENTATION', 4, 1, 1, 4, 80, 'RocketUnlock', 1, 'Explosive', METRES, 0.4, 'ROCKET BLAST RADIUS', 'radius + 0.4 L m'],
  [43, 'RocketReload', 'AUTOLOADER', 4, -1, 2, 4, 90, 'RocketDamage', 1, 'Clock', SHRINK, 15, 'ROCKET RELOAD', 'reload x 0.85 ^ L'],
  [46, 'RocketRange', 'BOOSTER', 4, 1, 2, 3, 80, 'RocketRadius', 1, 'Range', METRES, 6, 'ROCKET RANGE', 'range + 6 L m'],
  [44, 'RocketHoming', 'HOMING', 4, -1, 3, 3, 180, 'RocketReload', 2, 'Target', MORE, 15, 'ROCKET SPEED, AND THEY LEAD THEIR TARGET', 'speed x (1 + 0.15 L), lead 0.5 L (full at 2), scatter x (1 - 0.35 L)'],
  [45, 'RocketSalvo', 'TWIN TUBES', 4, 0, 4, 2, 400, 'RocketDamage', 4, 'Rocket', COUNT, 1, 'MORE ROCKETS A SALVO', 'a salvo is 1 + L rockets at the nearest targets'],

  [55, 'CellArmor', 'REINFORCED WALLS', 5, 0, 0, 5, 40, null, 0, 'Armor', MORE, 25, 'HEALTH OF EVERY CELL', 'cell health x (1 + 0.25 L)'],
  [56, 'Barricades', 'BARRICADES', 5, -1, 1, 3, 80, 'CellArmor', 1, 'Guard', COUNT, 1, 'BARRICADE RINGS ROUND THE BASE', 'L barricade rings stand'],
  [58, 'Floodlights', 'FLOODLIGHTS', 5, 1, 1, 3, 60, 'CellArmor', 1, 'Light', METRES, 2, 'RANGE OF EVERY WEAPON', 'every range + 2 L m (and the lamps reach as far)'],
  [59, 'BarricadeArmor', 'STEEL PLATING', 5, -1, 2, 4, 60, 'Barricades', 1, 'Armor', MORE, 35, 'BARRICADE HEALTH', 'barricade health x (1 + 0.35 L)'],
  [10, 'TripFlares', 'TRIP FLARES', 5, 1, 2, 3, 90, 'Floodlights', 1, 'Fire', LESS, 8, 'ZOMBIE SPEED IN THE LIGHT', 'zombies within weapon range of the base move x (1 - 0.08 L)'],
  [57, 'Spikes', 'SPIKES', 5, -1, 3, 4, 70, 'BarricadeArmor', 1, 'Danger', COUNT, 6, 'DAMAGE A SECOND TO WHAT ATTACKS A BARRICADE', 'a zombie attacking a barricade takes 6 L a second'],
  [9, 'CoreArmor', 'LAST STAND', 5, 0, 4, 3, 150, 'CellArmor', 4, 'Home', MORE, 50, 'COMMAND POST HEALTH', 'command post health x (1 + 0.5 L), on top of the walls'],

  [50, 'EngineerUnlock', 'ENGINEERS', 6, 0, 0, 1, 150, 'CellArmor', 1, 'Build', NONE, 0, 'ENGINEERS CAN BE RECRUITED', 'L > 0: the engineer kind can be recruited'],
  [51, 'RepairSpeed', 'POWER TOOLS', 6, -1, 1, 5, 50, 'EngineerUnlock', 1, 'Workshop', MORE, 25, 'REPAIR SPEED', 'repair a second x (1 + 0.25 L)'],
  [52, 'RepairReach', 'LONG CABLES', 6, 1, 1, 3, 50, 'EngineerUnlock', 1, 'Range', METRES, 2.5, 'REPAIR REACH', 'reach + 2.5 L m'],
  [53, 'SelfRepair', 'SELF-SEALING', 6, -1, 2, 3, 140, 'RepairSpeed', 2, 'Medic', MORE, 0.5, 'OF A CELL\'S HEALTH BACK EVERY SECOND', 'every cell regains 0.005 L of its full health a second'],
  [54, 'EngineerPace', 'RUNNERS', 6, 1, 2, 3, 60, 'RepairReach', 1, 'Speed', MORE, 25, 'ENGINEER WALKING SPEED', 'walking speed x (1 + 0.25 L)'],

  [60, 'Salvage', 'SALVAGE', 7, 0, 0, 5, 50, null, 0, 'Scrap', MORE, 15, 'SCRAP FROM EVERY KILL', 'scrap a kill x (1 + 0.15 L) (Horde does)'],
  [62, 'BuildCost', 'PREFAB PARTS', 7, -1, 1, 4, 60, 'Salvage', 1, 'Percent', LESS, 10, 'COST OF BUILDING', 'building cost x (1 - 0.1 L)'],
  [61, 'SquadSize', 'BUNKS', 7, 1, 1, 6, 60, 'Salvage', 1, 'Barracks', COUNT, 1, 'SURVIVORS THE SQUAD HOLDS', 'squad capacity + L'],
  [63, 'Storeys', 'TALL FRAMES', 7, -1, 2, 2, 180, 'BuildCost', 1, 'Up', COUNT, 1, 'STOREYS THE BASE MAY RISE', 'storeys 2 + L'],
  [16, 'SupplyDrop', 'RESUPPLY', 7, 1, 2, 5, 70, 'SquadSize', 1, 'Crate', COUNT, 30, 'SCRAP FOR EVERY WAVE CLEARED', 'GameHud pays 30 L when a wave is cleared'],
  [18, 'Recycling', 'RECYCLING', 7, -1, 3, 3, 80, 'Storeys', 1, 'Down', MORE, 25, 'OF A REMOVED CELL\'S COST BACK', 'removing a cell earns 0.25 L of what it cost'],
  [17, 'Stockpile', 'STOCKPILE', 7, 1, 3, 3, 150, 'SupplyDrop', 2, 'Money', MORE, 4, 'INTEREST ON SCRAP HELD, EVERY WAVE CLEARED', 'GameHud pays min( 0.04 L x scrap held, 80 L ) when a wave is cleared'],

  [47, 'Bioplant', 'BIOPLANT', 7, 0, 2, 1, 160, 'Salvage', 2, 'Medic', NONE, 0, 'A BIOPLANT CAN BE BUILT: ITS SWEEPERS BRING BLOOD IN, AND IT RENDERS IT INTO SCRAP', 'L > 0: the bioplant room can be built, and sweepers recruited'],
  [68, 'DropChance', 'AIR CORRIDOR', 7, 1, 4, 3, 90, 'Stockpile', 1, 'Crate', MORE, 10, 'CHANCE OF A SUPPLY DROP IN A WAVE', 'Events.Chance: 0.3 + 0.1 L + cards'],
  [69, 'DropWorth', 'HEAVY PALLETS', 7, -1, 4, 3, 90, 'Recycling', 1, 'Money', MORE, 30, 'SCRAP IN A SUPPLY DROP', 'Events.Holds: (50 + 22 wave) x (1 + 0.3 L + cards)'],
  [64, 'Pumps', 'PUMPS', 7, 0, 3, 1, 140, 'Bioplant', 1, 'Speed', NONE, 0, 'THE BIOPLANT\'S SECOND ORDER: SWEEPERS WORK TWICE AS FAST FOR A WHILE', 'L > 0: Works action 13'],
  [49, 'Airstrike', 'AIRSTRIKE', 5, 0, 2, 1, 180, 'CellArmor', 2, 'Explosive', NONE, 0, 'THE COMMAND POST\'S SECOND ORDER: BOMBS ON THE THICKEST CROWD', 'L > 0: Works action 10'],
  [65, 'NightShift', 'NIGHT SHIFT', 6, 0, 1, 1, 120, 'EngineerUnlock', 1, 'Clock', NONE, 0, 'THE LAB\'S SECOND ORDER: HALVES THE TIME LEFT ON A LONG STUDY', 'L > 0: Works action 1'],
  [66, 'Redline', 'REDLINE', 6, 0, 2, 1, 150, 'NightShift', 1, 'Fire', NONE, 0, 'THE WORKSHOP\'S SECOND ORDER: SENTRIES FIRE HALF AGAIN AS FAST FOR A WHILE', 'L > 0: Works action 4'],
  [67, 'FocusFire', 'FOCUS FIRE', 1, 1, 2, 1, 130, 'PistolRange', 1, 'Target', NONE, 0, 'THE BARRACKS\' SECOND ORDER: THE SQUAD HITS HALF AGAIN AS HARD FOR A WHILE', 'L > 0: Works action 7'],
];
const ROWS = EVERY.filter(r => !HELD.has(r[1]));

const OLD = new Set((fs.readFileSync(path.join(ROOT, 'Code', 'Game.gs'), 'utf8').match(/const int ([^;]+);/g) || []).join(' ').match(/[A-Z]\w+(?= = \d)/g));
const idOf = new Map(ROWS.map(r => [r[1], r[0]]));
const cost = (first, level, labs = 1) => Math.max(5, Math.round(first * GROWTH ** level * Math.max(1 - LAB_OFF * (labs - 1), LAB_FLOOR) / 5) * 5);
{
  const seen = new Set(), places = new Set();
  for (const r of ROWS) {
    if (seen.has(r[0]) || r[0] > 71) throw new Error('tech: id ' + r[0]);
    if (places.has(r[3] + ':' + r[4] + ':' + r[5])) throw new Error('tech: two at one place: ' + r[1]);
    if (r[8] && !idOf.has(r[8])) throw new Error('tech: needs ' + r[8]);
    seen.add(r[0]); places.add(r[3] + ':' + r[4] + ':' + r[5]);
  }
}

const table = (pick, empty) => { const out = Array(72).fill(empty); for (const r of ROWS) out[r[0]] = pick(r); return out.join(', '); };
const text = s => '"' + s + '"';
const fresh = EVERY.filter(r => !OLD.has(r[1]));
fs.writeFileSync(path.join(ROOT, 'Code', 'Tech.gs'), `// Generated by tools/tech.mjs. Do not edit.
using static Sandbox.Gpu.Glsl;

/// <summary>
/// The tech tree's data, by tech id (class T, and the ids below that this tree adds): ${ROWS.length} techs, ${ROWS.reduce((a, r) => a + r[6], 0)} levels, on
/// ${BRANCHES.length} branches. A level's cost grows ${GROWTH} times a level; every lab after the first takes ${LAB_OFF * 100}% off.
/// </summary>
public static class Tech
{
	public const int ${fresh.map(r => `${r[1]} = ${r[0]}`).join(', ')};
	public const int Branches = ${BRANCHES.length}, Nodes = ${ROWS.length};
	public const int None = ${NONE}, More = ${MORE}, Less = ${LESS}, Metres = ${METRES}, Number = ${COUNT}, Shrink = ${SHRINK};
	public static readonly int[] Ids = { ${ROWS.map(r => r[0]).join(', ')} };
	public static readonly int[] Branch = { ${table(r => r[3], 0)} };
	public static readonly int[] Column = { ${table(r => r[4], 0)} };
	public static readonly int[] Row = { ${table(r => r[5], 0)} };
	public static readonly int[] Max = { ${table(r => r[6], 0)} };
	public static readonly int[] First = { ${table(r => r[7], 0)} };
	public static readonly int[] Needs = { ${table(r => r[8] ? idOf.get(r[8]) : -1, -1)} };
	public static readonly int[] NeedsLevel = { ${table(r => r[9], 0)} };
	public static readonly int[] Icon = { ${table(r => 'HudKit.' + r[10], 0)} };
	public static readonly int[] Unit = { ${table(r => r[11], 0)} };
	public static readonly float[] Step = { ${table(r => r[12] + 'f', '0f')} };
	public static readonly string[] Name = { ${table(r => text(r[2]), '""')} };
	public static readonly string[] Effect = { ${table(r => text(r[13]), '""')} };
	public static readonly string[] BranchName = { ${BRANCHES.map(b => text(b[0])).join(', ')} };
	public static readonly int[] BranchIcon = { ${BRANCHES.map(b => 'HudKit.' + b[1]).join(', ')} };

	public static float LabPrice( int labs ) => max( 1f - ${LAB_OFF}f * (labs - 1), ${LAB_FLOOR}f );
	public static int Cost( int id, int level, int labs ) => max( (int)(First[id] * pow( ${GROWTH}f, (float)level ) * LabPrice( labs ) / 5f + 0.5f) * 5, 5 );
	public static int Drop( int level ) => 30 * level;
	public static int Interest( int level, int scrap ) => min( (int)(0.04f * level * scrap), 80 * level );
}
`);

const all = ROWS.reduce((a, r) => a + Array.from({ length: r[6] }, (_, l) => cost(r[7], l)).reduce((x, y) => x + y, 0), 0);
console.log(`tech: ${ROWS.length} techs, ${ROWS.reduce((a, r) => a + r[6], 0)} levels, ${all} scrap for all of it with one lab`);

if (process.argv.includes('--table')) {
  console.log('| id | constant | name | branch | levels | costs | needs | formula |\n|---|---|---|---|---|---|---|---|');
  for (const r of ROWS) console.log(`| ${r[0]} | ${OLD.has(r[1]) ? 'T' : 'Tech'}.${r[1]} | ${r[2]} | ${BRANCHES[r[3]][0]} | ${r[6]} | ${Array.from({ length: r[6] }, (_, l) => cost(r[7], l)).join(' ')} | ${r[8] ? r[8] + ' ' + r[9] : ''} | ${r[14]} |`);
}
if (process.argv.includes('--waves')) {
  // the cheapest open level first, with everything a wave pays (and Salvage, Supply Drop and Stockpile paying back)
  const level = new Map(ROWS.map(r => [r[1], 0]));
  let scrap = 20, bought = 0, spent = 0;
  for (let wave = 1; wave <= 30; wave++) {
    let got = 0;
    for (;;) {
      const open = ROWS.filter(r => level.get(r[1]) < r[6] && (!r[8] || level.get(r[8]) >= r[9])).map(r => [cost(r[7], level.get(r[1])), r]).sort((a, b) => a[0] - b[0])[0];
      if (!open || open[0] > scrap) break;
      scrap -= open[0]; spent += open[0]; level.set(open[1][1], level.get(open[1][1]) + 1); bought++; got++;
    }
    console.log(`before wave ${wave}: ${got} bought (${bought} of ${ROWS.reduce((a, r) => a + r[6], 0)} levels, ${spent} spent), ${scrap} left`);
    scrap += BONUS(wave) + Math.round(INCOME(wave) * (1 + 0.15 * level.get('Salvage'))) + 30 * level.get('SupplyDrop');
    scrap += Math.min(Math.floor(0.04 * level.get('Stockpile') * scrap), 80 * level.get('Stockpile'));
  }
}
