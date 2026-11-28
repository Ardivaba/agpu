// Packages the Ringgate scene as a standalone game folder: sgpu-player.exe + sgpu.dll + sgpu-shaders/ (from
// build), project.json, scene.json, sound.glsl, Code/ (.glsl and GPU# .gs), the data it uses (Assets/ringdata: run fetch-data.mjs
// first; Assets/sounds), the SPIR-V cache built by one headless run with the compiler, run.bat (one player), host.bat
// and join.bat (multiplayer) and README.txt. The result needs no compiler, .NET or Source 2.
//   node examples/ringgate/tools/package.mjs [out dir]
import { execFileSync } from 'node:child_process';
import { closeSync, cpSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const repo = resolve(root, '..', '..');
const bin = join(repo, 'build');
const out = resolve(process.argv[2] || join(repo, '..', 'sgpu-builds', 'ringgate-scene'));
const data = ['ring_a.bin', 'ring_b.bin', 'ships.bin', 'planet.bin', 'ringworld_atlas.png'];
for (const f of data)
  if (!existsSync(join(root, 'Assets', 'ringdata', f))) throw new Error(`missing Assets/ringdata/${f}: run tools/fetch-data.mjs first`);

// (a game still running from the folder holds its exe and dll: say so before deleting anything)
for (const f of ['sgpu-player.exe', 'sgpu.dll']) {
  const p = join(out, f);
  if (existsSync(p)) {
    try { closeSync(openSync(p, 'r+')); }
    catch { throw new Error(`${p} is in use: close the game running from ${out} first`); }
  }
}
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'Assets', 'ringdata'), { recursive: true });
for (const f of ['sgpu-player.exe', 'sgpu.dll']) cpSync(join(bin, f), join(out, f));
cpSync(join(bin, 'sgpu-shaders'), join(out, 'sgpu-shaders'), { recursive: true });
for (const f of ['project.json', 'scene.json', 'sound.glsl']) cpSync(join(root, f), join(out, f));
for (const f of readdirSync(join(root, 'Code')).filter((f) => f.endsWith('.glsl') || f.endsWith('.gs'))) cpSync(join(root, 'Code', f), join(out, 'Code', f));
for (const f of data) cpSync(join(root, 'Assets', 'ringdata', f), join(out, 'Assets', 'ringdata', f));
cpSync(join(root, 'Assets', 'sounds'), join(out, 'Assets', 'sounds'), { recursive: true });

// one run with the compilers (glslang, and gsc for the GPU# .gs: its generated GLSL is cached too) fills .sgpu/cache;
// then one without them must start from the cache alone
const run = (args, env) => execFileSync(join(out, 'sgpu-player.exe'), [join(out, 'project.json'), '--headless', '--frames', '5', ...args],
  { encoding: 'utf8', env: { ...process.env, ...env } });
// SGPU_AUTOTUNE_FINISH=1: the first run also finishes every plain-vs--O decision (.sgpu/cache/autotune), so players never
// compile both modules
const first = run(['--tools', join(repo, '.toolchain')], { SGPU_GSC: join(repo, 'build', 'gsharp', 'gsc.exe'), SGPU_AUTOTUNE_FINISH: '1' });
if (!/"ok":true/.test(first) || /error/i.test(first.replace(/"validation_errors":0/, ''))) throw new Error(first);
const second = run([], { SGPU_TOOL_DIR: '', SGPU_GSC: '' });
if (!/"ok":true/.test(second) || /\[error\]/.test(second)) throw new Error(`run from the cache failed:\n${second}`);
console.log(/SGPU_RESULT.*/.exec(second)[0]);

const port = JSON.parse(readFileSync(join(root, 'project.json'), 'utf8')).sgpu.net.port;
const bat = (args) => `@echo off\r\ncd /d "%~dp0"\r\nstart "" "%~dp0sgpu-player.exe" "%~dp0project.json" --vsync ${args}%*\r\n`;
writeFileSync(join(out, 'run.bat'), bat(''));
writeFileSync(join(out, 'host.bat'), bat('--host --name Host '));
writeFileSync(join(out, 'join.bat'), '@echo off\r\ncd /d "%~dp0"\r\nset /p HOST="Host address [127.0.0.1]: "\r\n'
  + 'if "%HOST%"=="" set HOST=127.0.0.1\r\n'
  + 'start "" "%~dp0sgpu-player.exe" "%~dp0project.json" --vsync --join %HOST% --name Player %*\r\n');
writeFileSync(join(out, 'README.txt'), `Ringgate (A&GPU scene) - standalone test build
Run run.bat (or sgpu-player.exe project.json). Click the window to capture the mouse, Esc releases it.

Multiplayer, up to 8 players: run host.bat on one machine, join.bat on the others and enter the host's address
(127.0.0.1 on the same PC; UDP port ${port}, let it through the firewall). Each player has their own ship and pilot;
you all start side by side by Ring A's gate. The others show with their slot over them (P1-P8) and how far off they
are. The host's free camera keys (below) are the host's only.

Ringgate as an A&GPU scene of GPU components: Sol and its planets, Ring A, a wormhole whose other mouth is by
Gargantua (a black hole with its disk), Gargantua's planets, the planet you can walk on, and Ring B. You start on
foot on Ring A beside your starfighter.

On foot                                   Flying
  Mouse          look                       Mouse          pitch (inverted) and roll
  W A S D        walk                       A / D          yaw        Q / E   roll
  Shift          run                        W / S          thrust forward / reverse
  Space          jump; hold for the jetpack Space / Ctrl   lift up / down
  F (by the ship) get in                    Shift          afterburner
                                            C              cockpit or chase view
                                            F              low over a ring's land or the planet's ground:
                                                           set down and get out
  U              lay the ring you are on (or flying in) out flat under you, or flatten the planet round the
                 point under you; again: roll it back up. It is your own view: the other players keep theirs.
  Right click    on foot: fast travel to what is in the crosshair
  Backspace      start again

The fight (flying)
  Left mouse     fire the laser cannons (in turn, while held), or with the missiles picked launch a missile
  1 / 2          guns / missiles
  Right mouse    hold, with the missiles picked: lock on to another player's ship. Keep it in the seeker's ring; the
                 ring follows it, shrinks and locks after about 2 seconds (LOCKED). A missile goes where the seeker
                 was looking and turns as hard as the lock was good.
  X              flares: they break the lock of every missile already coming for you (too early, before the
                 missile is launched, and they do nothing; they fool missiles, not the seeker that locked you)
  3              the planet buster: a missile flying straight on that blows the planet it hits to pieces
  K              (testing) blow the nearest planet to pieces; you can land and walk on the pieces
Five hits from the guns or two missiles bring a ship down: it blows up, and five seconds later you are back at the
gate beside your parked ship. Landing repairs and rearms (6 missiles, 6 flare bursts). Top right: every player's
kills and deaths. Warnings: LOCK (someone's seeker locking on to you, a diamond round them), LOCKED, MISSILE (a red
triangle on it, an arrow round the middle when it's off the view), with a warning tone. Bolts and missiles fly
through the wormhole too.

Fly into the wormhole's mouth (the dark lens beside Saturn) to come out by Gargantua. The ship's speed grows with the
room around it: slow near the ground, kilometres a second between the planets.

Free camera (Tab frees it): 1-9 jump to the view points (1 Ring A's land, 2 beside Ring A, 3 Sol's system, 4 the wormhole,
5 Gargantua, 6 Gargantua's system, 7 Ring B's land, 8 the planet); W A S D, Space / Ctrl, Q / E, Shift fly it. Tab gives the view
back to the ship (or frees the camera where the ship's view is).

Native only: sgpu-player.exe + sgpu.dll + precompiled SPIR-V (.sgpu/cache). No .NET, no Source 2.
The ring and ship data (Assets/ringdata) is baked from Synty's POLYGON Sci-Fi packs.
`.replace(/\n/g, '\r\n'));
console.log(`packaged -> ${out}`);
