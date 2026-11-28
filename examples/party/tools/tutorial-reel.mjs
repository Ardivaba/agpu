// tutorial-reel.mjs — one video of the whole building as the game plays it, in one take with no cuts: the roof breaks,
// and for every storey everyone falls with its tutorial film up, lands, and the bots play a round of PLAY seconds; after
// the last storey they land in the street and the finale runs. Recorded by the engine's own recorder, picture and sound.
//
//   node examples/party/tools/tutorial-reel.mjs [--out FILE.mp4] [--size 1920x1080] [--play 15] [--finale 16] [--storeys 14] [--first 1]
// --first is the first storey shown (1 the freezer): the take starts on the storey above it, which breaks at once.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)), work = 'C:/w/tut-reel';
const option = (name, otherwise) => { const i = process.argv.indexOf(name); return i < 0 ? otherwise : process.argv[i + 1]; };
const out = path.resolve(option('--out', path.join(work, 'reel.mp4'))), size = option('--size', '1920x1080'), play = +option('--play', 15), finale = +option('--finale', 16), first = +option('--first', 1), storeys = +option('--storeys', 24 - first + 1);
// Party's and Tutorial's own times: the roof breaks CRACK in; a fall with a film lasts the film (FILM seconds, tutorial-clips.mjs's FRAMES / FPS) and the card's coming and going.
const CRACK = 1, BREAK = 1.4, FALL = 4.5, INTRO = 2.2, FILM = 10, CARD = 0.1 + 0.5 + FILM + 0.3, LAST = 24;
const seconds = CRACK + storeys * (Math.max(CARD, BREAK + FALL) + INTRO + play) + (first + storeys - 1 >= LAST ? BREAK + FALL + finale : 0);

fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(work, { recursive: true });
const ran = spawnSync(process.execPath, [path.join(here, 'shot.mjs'), '--set', `Party.TestFloor=${first - 1},Party.TestCrack=${CRACK},Party.TestBots=true,Party.TestFull=true,Party.RoundSeconds=${play}`, '--fps', '60', '--seconds', String(seconds), '--from', '0.5', '--every', '1000000', '--size', size, '--out', `${work}/shot`, '--record', work, '--all-storeys'], { encoding: 'utf8' });
const made = fs.readdirSync(work).filter(f => f.endsWith('.mp4'));
if (ran.status !== 0 || made.length != 1) throw new Error(`the reel was not recorded:\n${(ran.stdout || '').slice(0, 800)}\n${(ran.stderr || '').slice(0, 800)}`);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.copyFileSync(path.join(work, made[0]), out);
fs.rmSync(work, { recursive: true, force: true });
console.log(`${out}  ${seconds.toFixed(1)} s`);
