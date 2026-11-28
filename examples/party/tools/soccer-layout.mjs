// soccer-layout.mjs — the pitch's numbers (Code/Soccer.gs is the rule; these are it to the letter) and what the
// scenery adds to them: the painted sheets and where things on them are. The art (tools/soccer-art.mjs) and the
// scenery (tools/scene-soccer.mjs) read it.
import crypto from 'node:crypto';

export const STOREY = 14, HALF = 13;
/** Soccer.Apothem, Mouth, Deep, High, PostWide, BallRadius; Party.Max. */
export const APOTHEM = 11.5, MOUTH = 2.4, DEEP = 2.2, HIGH = 2.6, POST = 0.14, BALL = 0.5, SEATS = 8;
/** Soccer.Eighth, Out and Along. */
export const eighth = k => [0, 4, 2, 6, 1, 5, 3, 7][k];
export const out = k => { const turn = Math.PI / 4 * eighth(k); return [Math.sin(turn), Math.cos(turn)]; };
export const along = k => { const [x, z] = out(k); return [z, -x]; };
/** Half the length of one of the eight sides, and how far out its corners are. */
export const SIDE = APOTHEM * Math.tan(Math.PI / 8), CORNER = APOTHEM / Math.cos(Math.PI / 8);
/** The seats' colours. Party.Colour is the rule. */
export const COLOURS = [[1, 0.26, 0.21], [0.13, 0.59, 0.95], [1, 0.76, 0.03], [0.3, 0.82, 0.35], [0.91, 0.25, 0.76], [1, 0.5, 0.1], [0.2, 0.9, 0.86], [0.62, 0.4, 1]];
export const PALETTE = { turf: '#3f9c3c', mown: '#348a34', line: '#f4f6ee', track: '#a2472f', lane: '#e9d9c8', ink: '#14161c', cream: '#f6efdc' };
export const rgb = hex => [1, 3, 5].map(i => +(parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(4));
/** The ground sheet: the pitch and the track round it seen from above (-z up), `reach` metres either way. */
export const GROUND = { reach: 14.5, pixels: 2048 };
/** What is painted on the turf: the mown rings' width, the lines' width, the centre circle's radius, the box before each goal (half its width, its depth). */
export const MOW = 1.5, LINE = 0.12, CIRCLE = 2.6, BOX = { wide: 3.1, deep: 2.6 };
/** The patch of turf in a seat's colour before its goal: half its width, its depth. */
export const PATCH = { wide: MOUTH, deep: 2.2 };
/** The boards along the sides: their height and thickness, how far a goal's flanking boards stay off its posts' middles; their sheet is `long` metres across, a strip of sponsors every `row` metres down it. */
export const BOARD = { high: 0.8, thick: 0.24, off: 0.2, long: 9.6, row: 1.2, pixels: 2048 };
/** A side's strip of sponsors: its ground, its ink, and what is written left, middle and right (a goal's flanking boards show the left and the right). */
export const SPONSORS = [
  { ground: '#12244f', ink: '#f6efdc', words: ['MOON', 'GOING DOWN', 'CLUB'] }, { ground: '#f6efdc', ink: '#c8281e', words: ['SYN', 'BURGER JOINT', 'COLA'] },
  { ground: '#c8281e', ink: '#f6efdc', words: ['TIKI', 'GRAND PRIX', 'BAR'] }, { ground: '#ffc208', ink: '#14161c', words: ['NEON', 'FLAMINGO', 'SAND'] },
  { ground: '#14161c', ink: '#33e6db', words: ['ZONE', 'ARCADE', 'GAME'] }, { ground: '#0f7f78', ink: '#f6efdc', words: ['COLD', 'THE FREEZER', 'ICE'] },
  { ground: '#b4236e', ink: '#ffe36a', words: ['BEAT', 'RHYTHM', 'DROP'] }, { ground: '#ff7a1a', ink: '#14161c', words: ['LAVA', 'FOUNDRY', 'HOT'] },
];
/** The scoreboard's face: metres wide and high, and its pixels. */
export const SCORE = { wide: 8, high: 4, pixels: [1024, 512] };

export const ART = { turf: 'textures/soccer_turf.png', boards: 'textures/soccer_boards.png', score: 'textures/soccer_score.png', stamp: 'textures/soccer_art.json' };
/** What the art was drawn from: the scenery says when the pitch has moved since. */
export const stamp = () => crypto.createHash('sha1').update(JSON.stringify([APOTHEM, MOUTH, GROUND, MOW, LINE, CIRCLE, BOX, BOARD, SPONSORS, SCORE, PALETTE, 1])).digest('hex').slice(0, 12);
