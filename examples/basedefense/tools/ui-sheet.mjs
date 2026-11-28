// node examples/basedefense/tools/ui-sheet.mjs [--out "C:/Users/<you>/Desktop/Base Defense UI"] [--only 07] [--from 09] [--to 15]
// One picture of each of the six main states of the interface, by tools/shot.mjs with scripted keys and clicks. Each is
// 1920 x 1080. A full run empties the folder first.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const option = (name, otherwise) => { const i = process.argv.indexOf(name); return i < 0 ? otherwise : process.argv[i + 1]; };
const out = path.resolve(option('--out', path.join(os.homedir(), 'Desktop', 'Base Defense UI'))), only = option('--only', ''), from = option('--from', ''), to = option('--to', '');
const T = 'Game.StartScrap=600';

// [name, preset, seconds, component properties, input]
const STATES = [
  ['01 building - a room chosen, the squad card', 2, 3, T, '30:52:1;31:52:0;44:52:1;45:52:0'],
  ['02 defending - firing', 3, 2.6, T, '10:p:1450:560;20:1000:1'],
  ['03 cards - the deal', 1, 2.4, T + ',Cards.Test=true', '50:p:960:640'],
  ['04 research', 1, 3, 'Game.StartScrap=3000,Game.TestTech=1', '20:84:1;22:84:0;36:p:240:611;44:1000:1;46:1000:0;60:p:790:318'],
  ['05 prestige', 1, 2, T + ',Game.TestPoints=12,Game.TestWave=31,Prestige.StartOpen=true', '40:p:790:318;50:1000:1;52:1000:0'],
  ['06 lost', 1, 3, T + ',Game.TestPhase=2', ''],
];
fs.mkdirSync(out, { recursive: true });
if (!only && !from) for (const old of fs.readdirSync(out)) if (old.endsWith('.png')) fs.rmSync(path.join(out, old));
for (const [name, preset, seconds, set, input] of STATES) {
  if ((only && !name.startsWith(only)) || (from && name.slice(0, 2) < from) || (to && name.slice(0, 2) > to)) continue;
  const dir = 'C:/w/bd-shot/sheet';
  fs.rmSync(dir, { recursive: true, force: true });
  const args = [path.join(here, 'shot.mjs'), '--preset', String(preset), '--seconds', String(seconds), '--set', set, '--out', dir, ...(input ? ['--input', input] : [])];
  const ran = spawnSync(process.execPath, args, { encoding: 'utf8' });
  const made = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.png')) : [];
  if (!made.length) { console.log(`${name}: no picture  ${(ran.stdout || '').trim().slice(-200)}`); continue; }
  fs.copyFileSync(path.join(dir, made[made.length - 1]), path.join(out, name + '.png'));
  console.log(`${name}${/"ok":true/.test(ran.stdout || '') ? '' : '  (the run reported a problem)'}`);
}
fs.rmSync('C:/w/bd-shot/sheet', { recursive: true, force: true });
console.log(out);
