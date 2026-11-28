// tutorial-clips.mjs — the little films that teach a storey while everyone falls to it, one a storey. Each film is the
// real game, played headless by scripted keys and photographed. A storey's take is directed in tools/takes/<name>.mjs
// (TAKES below is their order; the freezer stays first): who stands where, which keys every seat holds in each
// twelfth of a second, what else is staged, and how the camera frames it.
//
// A take's default export:
//   name, storey   the film's file name and Party's number for the storey
//   seats          one a seat, seat 0 the film's player (the key caps follow its keys):
//                    at [r, u], look [r, u]  where it stands LEAD frames before the film and which way it faces, in the
//                                            picture's own directions: r metres to the right, u metres away from the
//                                            camera, the storey's middle at 0, 0 (left out: where the storey seats it)
//                    keys [[second of the film, letters], ...]  in order; U L D R the move keys as the picture shows
//                                            them, A the action, T the second action
//                    bot true                the seat plays itself, as the storey's bots do
//   second         true: the card has a cap for the second action too, pressed as seat 0 holds T
//   camera         { distance, pitch, at [r, u], follow }: how far it stands, how steeply it looks down, the spot it
//                  aims at and how much of the way to seat 0 that spot is drawn (left out: the storey's own camera)
//   set            more switches for the run, 'Type.Property=value' each (the storey's own Test properties)
//   ice            the freezer only: the second of the film each tile shatters
// A take runs LEAD frames before the film's first frame, so everyone is already moving when it opens.
//
//   node examples/party/tools/tutorial-clips.mjs --clip pool   writes the tables, films that take and packs it into textures/tutorial-pool.dds and sounds/films/filmpool.flac
//   node examples/party/tools/tutorial-clips.mjs               the same for every take
//   node examples/party/tools/tutorial-clips.mjs --tables      only writes the tables
//   node examples/party/tools/tutorial-clips.mjs --plan        the freezer rehearsed on paper: what happens when, and a storyboard (C:/w/tut-clips/plan-<name>.png)
//   node examples/party/tools/tutorial-clips.mjs --keep        leaves the frames in C:/w/tut-clips/take-<name> and a C:/w/tut-clips/clip-<name>.mp4
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { encode, write } from './bc1.mjs';
const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '..'), repo = path.resolve(root, '../..');
const ffmpeg = path.join(repo, '.toolchain/ffmpeg/bin/ffmpeg.exe'), work = 'C:/w/tut-clips';
const option = (name, otherwise) => { const i = process.argv.indexOf(name); return i < 0 ? otherwise : process.argv[i + 1]; };

const TAKES = ['freezer', 'pool', 'office', 'dark', 'arcade', 'war', 'sky', 'race', 'beat', 'skate', 'moto', 'lava', 'diner', 'soccer', 'seesaw', 'tictac', 'lift', 'bell', 'carousel', 'court', 'cue', 'alley', 'conga', 'hands'];
// The keys are written FPS times a second, FRAMES of them in a film after LEAD before it; the film is PICTURES pictures at FILM a second, every EVERYth tick of the game, all on one sheet ACROSS by DOWN; its sound is the same seconds of the run, sounds/films/film<name>.flac.
export const FRAMES = 120, FPS = 12, FILM = 60, PICTURES = FRAMES * FILM / FPS, ACROSS = 20, DOWN = 30, WIDE = 384, TALL = 216, LEAD = 24, SEATS = 6;
const TICKS = 5, RATE = FPS * TICKS, EVERY = RATE / FILM, TOTAL = LEAD + FRAMES, SHOT = [WIDE * 4, TALL * 4];
const UP = 1, LEFT = 2, DOWNKEY = 4, RIGHT = 8, ACTION = 16, TAUNT = 32, FIVE = 31;
const N = 13, SIZE = 2, SPAN = N * SIZE / 2, REACH = 0.45, GONE = -9, NEVER = 99;
const YAW = 45, FOV = 30, LIFT = 1;
const C = Math.SQRT1_2;
/** A spot of the picture (r right, u away) as the storey has it (x, z). */
const world = ([r, u]) => [C * (r - u), -C * (r + u)];
const picture = ([x, z]) => [C * (x - z), -C * (x + z)];
const ring = (cx, cz) => Math.max(Math.abs(cx - 6), Math.abs(cz - 6));
const cellAt = ([x, z]) => Math.abs(x) >= SPAN || Math.abs(z) >= SPAN ? -1 : Math.floor((x + SPAN) / SIZE) + Math.floor((z + SPAN) / SIZE) * N;
const centre = cell => [(cell % N + 0.5) * SIZE - SPAN, (Math.floor(cell / N) + 0.5) * SIZE - SPAN];
/** The tile under a spot of the picture. */
const under = spot => cellAt(world(spot));

const add = (a, b) => [a[0] + b[0], a[1] + b[1]], sub = (a, b) => [a[0] - b[0], a[1] - b[1]], mul = (a, s) => [a[0] * s, a[1] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1], len = a => Math.hypot(a[0], a[1]);
const unit = a => len(a) > 1e-4 ? mul(a, 1 / len(a)) : [0, 1], capped = (a, most) => len(a) > most ? mul(a, most / len(a)) : a;

const dds = take => path.join(root, `textures/tutorial-${take.name}.dds`), flac = take => path.join(root, `sounds/films/film${take.name}.flac`);
const takes = [];
/** Reads the take files as they are now: a run waits its turn for minutes and others are edited meanwhile. */
async function load() {
  takes.length = 0;
  for (const name of TAKES) { const file = path.join(here, 'takes', name + '.mjs'); if (fs.existsSync(file)) takes.push((await import(pathToFileURL(file).href + '?' + Date.now())).default); }
}
await load();
if (!takes.length || !takes[0].ice) throw new Error('the freezer is the first take');

const bits = letters => [...letters].reduce((held, c) => held | { U: UP, L: LEFT, D: DOWNKEY, R: RIGHT, A: ACTION, T: TAUNT }[c], 0);
/** The keys a seat holds in every frame of a take, the lead included. */
function held(seat) {
  const out = [];
  for (let f = 0; f < TOTAL; f++) {
    const t = (f - LEAD + 0.5) / FPS;
    let now = 0;
    for (const [from, letters] of seat.keys || []) if (t >= from) now = bits(letters);
    out.push(now);
  }
  return out;
}
const tiles = take => Array.from({ length: N * N }, (_, cell) => take.ice(cell % N, Math.floor(cell / N), cell));

const num = v => (Number.isInteger(v) ? v.toFixed(1) : String(+v.toFixed(3))) + 'f';
function tables() {
  const shown = takes.filter(take => fs.existsSync(dds(take)));
  const film = shown.map(take => { const keys = held(take.seats[0]).slice(LEAD); return Array.from({ length: FRAMES }, (_, i) => keys[i] & (take.second ? FIVE | TAUNT : FIVE)); });
  const table = `// Generated by tools/tutorial-clips.mjs. Do not edit.

/// <summary>The films that teach a storey while everyone falls to it, those that have been filmed: each is Frames pictures played at Fps on one sheet (textures/tutorial-&lt;storey's name&gt;.dds), Across a row and Down rows, each Wide by Tall; Second is whether the card has a cap for the second action; Held is the keys seat 0 holds in each picture, a bit a key, the move keys as the picture shows them (up is away from the camera).</summary>
public static class TutorialTable
{
	public const int Clips = ${shown.length}, Frames = ${PICTURES}, Beats = ${FRAMES}, Across = ${ACROSS}, Down = ${DOWN};
	public const int Wide = ${WIDE}, Tall = ${TALL};
	public const float Fps = ${num(FILM)}, Seconds = ${num(FRAMES / FPS)};
	public const int KeyUp = ${UP}, KeyLeft = ${LEFT}, KeyDown = ${DOWNKEY}, KeyRight = ${RIGHT}, KeyAction = ${ACTION}, KeySecond = ${TAUNT};
	public static readonly int[] Storey = { ${shown.map(t => t.storey).join(', ')} };
	public static readonly int[] Second = { ${shown.map(t => t.second ? 1 : 0).join(', ')} };
	public static readonly int[] Held = { ${film.flat().join(', ')} };
}
`;
  const stand = takes.flatMap(take => Array.from({ length: SEATS }, (_, k) => {
    const seat = take.seats[k];
    if (!seat || !seat.at) return [0, 0, 0];
    const [x, z] = world(seat.at), [lx, lz] = world(seat.look || [0, -1]);
    return [x, z, Math.atan2(lx, lz)];
  })).flat();
  const keys = takes.flatMap(take => Array.from({ length: SEATS }, (_, k) => take.seats[k] ? held(take.seats[k]) : Array(TOTAL).fill(0))).flat();
  const staged = `// Generated by tools/tutorial-clips.mjs. Do not edit.

/// <summary>How each take of tools/takes is staged (Party.TestTake, 1 the first): how each seat is played (Keyed: by Keys; Bot: by the storey's bots) and whether it is Placed, where it then stands and how it faces before the film (x, z, radians), the keys each holds in each of Frames frames, Rate of them a second, the first Lead of them before the film (TutorialTable's bits, and KeyTaunt), and for the freezer, the first take, the second of the film at which each tile shatters.</summary>
public static class TutorialTakes
{
	public const int Seats = ${SEATS}, Lead = ${LEAD}, Frames = ${TOTAL}, KeyTaunt = ${TAUNT};
	public const int Keyed = 0, Bot = 1;
	public const float Rate = ${num(FPS)};
	public static readonly int[] Plays = { ${takes.flatMap(take => Array.from({ length: SEATS }, (_, k) => take.seats[k] && take.seats[k].bot ? 1 : 0)).join(', ')} };
	public static readonly int[] Placed = { ${takes.flatMap(take => Array.from({ length: SEATS }, (_, k) => take.seats[k] && take.seats[k].at ? 1 : 0)).join(', ')} };
	public static readonly float[] Stand = { ${stand.map(num).join(', ')} };
	public static readonly int[] Keys = { ${keys.join(', ')} };
	public static readonly float[] Goes = { ${tiles(takes[0]).map(num).join(', ')} };
}
`;
  fs.writeFileSync(path.join(root, 'Code/TutorialTable.gs'), table);
  fs.writeFileSync(path.join(root, 'Code/TutorialTakes.gs'), staged);
}


/** The take played on paper by Party's own rules for the ice (Step, Collide) and the freezer's: every seat's spot in every tick, and what happened. */
function rehearse(take) {
  const dt = 1 / RATE, goes = tiles(take).map(t => t + LEAD / FPS), gone = goes.map(() => false), events = [];
  const side = [C, -C], ahead = [-C, -C];
  const seats = take.seats.map(seat => { const [lx, lz] = world(seat.look); return { at: world(seat.at), go: [0, 0], facing: Math.atan2(lx, lz), alive: true, stunned: 0, dash: 0, acted: -10, pressed: false, keys: held(seat), fall: 0 }; });
  const ticks = [];
  let clock = 0;
  for (let n = 0; n < TOTAL * TICKS; n++) {
    clock += dt;
    const frame = Math.min(Math.max(Math.floor((clock - 0.5 * dt) * FPS), 0), TOTAL - 1), film = clock - LEAD / FPS;
    seats.forEach((s, k) => {
      if (!s.alive) { s.fall += dt; return; }
      s.stunned = Math.max(s.stunned - dt, 0);
      const keys = s.keys[frame], stunned = s.stunned > 0;
      const right = (keys & RIGHT ? 1 : 0) - (keys & LEFT ? 1 : 0), up = (keys & UP ? 1 : 0) - (keys & DOWNKEY ? 1 : 0);
      const wish = stunned ? [0, 0] : capped(add(mul(side, right), mul(ahead, up)), 1), action = (keys & ACTION) != 0;
      if (action && !s.pressed && !stunned && clock - s.acted >= 1.1) {
        const way = len(wish) > 0.2 ? unit(wish) : [Math.sin(s.facing), Math.cos(s.facing)];
        s.acted = clock; s.dash = 0.22; s.go = capped(add(s.go, mul(way, 8)), 16);
        events.push(`${film.toFixed(2)}  seat ${k} dashes at ${len(s.go).toFixed(1)} m/s`);
      }
      s.dash = Math.max(s.dash - dt, 0);
      const along = dot(s.go, unit(wish));
      s.go = add(s.go, mul(wish, 10 * (along < 9 ? 1 : 0.15) * dt));
      s.go = capped(mul(s.go, Math.exp(-(stunned ? 0.3 : 0.5) * dt)), 17);
      s.at = add(s.at, mul(s.go, dt));
      s.pressed = action;
    });
    for (let i = 0; i < seats.length; i++)
      for (let j = i + 1; j < seats.length; j++) {
        const a = seats[i], b = seats[j];
        if (!a.alive || !b.alive) continue;
        const off = sub(b.at, a.at), far = len(off);
        if (far >= REACH * 2) continue;
        const n2 = unit(off), lap = (REACH * 2 - far) * 0.5;
        a.at = sub(a.at, mul(n2, lap)); b.at = add(b.at, mul(n2, lap));
        const closing = dot(sub(a.go, b.go), n2);
        const first = a.dash > 0 && dot(a.go, n2) > 3, second = b.dash > 0 && dot(b.go, n2) < -3;
        if (first || second) {
          const hard = 7.5 + Math.max(closing - 8, 0) * 0.35;
          if (first && second) { a.go = mul(n2, -7.5 * 0.7); b.go = mul(n2, 7.5 * 0.7); a.stunned = Math.max(a.stunned, 0.5); b.stunned = Math.max(b.stunned, 0.5); }
          else if (first) { b.go = add(mul(b.go, 0.2), mul(n2, hard)); a.go = mul(a.go, 0.3); b.stunned = Math.max(b.stunned, 0.5); }
          else { a.go = sub(mul(a.go, 0.2), mul(n2, hard)); b.go = mul(b.go, 0.3); a.stunned = Math.max(a.stunned, 0.5); }
          a.dash = 0; b.dash = 0;
          events.push(`${film.toFixed(2)}  seat ${first ? i : j} shoves seat ${first && !second ? j : i}, closing at ${closing.toFixed(1)} m/s`);
        }
        else if (closing > 0) {
          const kick = 1.85 * closing * 0.5;
          a.go = sub(a.go, mul(n2, kick)); b.go = add(b.go, mul(n2, kick));
          events.push(`${film.toFixed(2)}  seats ${i} and ${j} bump, closing at ${closing.toFixed(1)} m/s`);
        }
      }
    goes.forEach((at, cell) => { if (!gone[cell] && clock >= at) gone[cell] = true; });
    seats.forEach((s, k) => {
      if (!s.alive) return;
      const cell = cellAt(s.at);
      if (cell >= 0 && !gone[cell]) return;
      s.alive = false;
      events.push(`${film.toFixed(2)}  seat ${k} is out at picture ${picture(s.at).map(v => v.toFixed(1)).join(', ')}`);
    });
    ticks.push({ film, seats: seats.map(s => ({ at: [...s.at], speed: len(s.go), alive: s.alive, fall: s.fall, keys: s.keys[frame], stunned: s.stunned > 0, dash: s.dash > 0 })) });
  }
  return { ticks, events, goes };
}

const COLOURS = [[255, 66, 54], [33, 150, 242], [255, 194, 8], [77, 209, 89], [232, 64, 194], [255, 128, 26]];
/** A storyboard of the rehearsal: ten pictures, one each half second, drawn as the camera will see them (a stroke a seat, a dot a tile's middle, red while it creaks). */
function storyboard(take, index, played) {
  const cols = 5, rows = 2, wide = WIDE * cols, tall = TALL * rows, img = Buffer.alloc(wide * tall * 3, 16);
  const dab = (x, y, half, [r, g, b]) => {
    for (let v = -half; v <= half; v++) for (let u = -half; u <= half; u++) {
      const px = Math.round(x) + u, py = Math.round(y) + v;
      if (px < 0 || py < 0 || px >= wide || py >= tall) continue;
      img[(px + py * wide) * 3] = r; img[(px + py * wide) * 3 + 1] = g; img[(px + py * wide) * 3 + 2] = b;
    }
  };
  const pitch = take.camera.pitch * Math.PI / 180, lens = Math.tan(FOV * Math.PI / 360), aspect = WIDE / TALL;
  const forward = [-C * Math.cos(pitch), -Math.sin(pitch), -C * Math.cos(pitch)], across = [C, 0, -C], upward = [-C * Math.sin(pitch), Math.cos(pitch), -C * Math.sin(pitch)];
  const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const spot = world(take.camera.at);
  let focus = null;
  const ease = 1 - Math.exp(-5 / RATE);
  played.ticks.forEach((tick, n) => {
    const aim = add(mul(spot, 1 - take.camera.follow), mul(tick.seats[0].at, take.camera.follow));
    focus = focus ? add(focus, mul(sub(aim, focus), ease)) : aim;
    const frame = (n + 1) / TICKS - LEAD;
    if (frame < 0 || frame % 6 != 0 || frame / 6 >= cols * rows) return;
    const panel = frame / 6, left = (panel % cols) * WIDE, top = Math.floor(panel / cols) * TALL;
    const eye = [focus[0] - forward[0] * take.camera.distance, LIFT - forward[1] * take.camera.distance, focus[1] - forward[2] * take.camera.distance];
    const seen = p => {
      const off = [p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]], deep = dot3(off, forward);
      return [left + (0.5 + 0.5 * dot3(off, across) / (deep * lens * aspect)) * WIDE, top + (0.5 - 0.5 * dot3(off, upward) / (deep * lens)) * TALL];
    };
    const inside = ([x, y]) => x >= left && x < left + WIDE && y >= top && y < top + TALL;
    const clock = tick.film + LEAD / FPS;
    played.goes.forEach((at, cell) => {
      if (clock >= at) return;
      const [x, z] = centre(cell), creaks = clock >= at - 1.5;
      for (const [cx, cz] of [[0, 0], [-0.9, -0.9], [0.9, -0.9], [-0.9, 0.9], [0.9, 0.9]]) { const p = seen([x + cx, 0, z + cz]); if (inside(p)) dab(p[0], p[1], cx == 0 ? 1 : 0, creaks ? [255, 60, 40] : [110, 150, 180]); }
    });
    tick.seats.forEach((s, k) => {
      for (let i = 0; i <= 12; i++) { const p = seen([s.at[0], (s.alive ? 0 : -11 * s.fall * s.fall) + 1.9 * i / 12, s.at[1]]); if (inside(p)) dab(p[0], p[1], k == 0 ? 2 : 1, COLOURS[k]); }
    });
    for (let x = 0; x < WIDE; x++) { dab(left + x, top, 0, [60, 60, 60]); }
    for (let y = 0; y < TALL; y++) { dab(left, top + y, 0, [60, 60, 60]); }
  });
  fs.mkdirSync(work, { recursive: true });
  const raw = path.join(work, `plan-${take.name}.rgb`), out = path.join(work, `plan-${take.name}.png`);
  fs.writeFileSync(raw, img);
  execFileSync(ffmpeg, ['-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${wide}x${tall}`, '-i', raw, '-frames:v', '1', out]);
  fs.rmSync(raw);
  return out;
}

const letters = keys => (keys & UP ? 'U' : '') + (keys & LEFT ? 'L' : '') + (keys & DOWNKEY ? 'D' : '') + (keys & RIGHT ? 'R' : '') + (keys & ACTION ? 'A' : '') + (keys & TAUNT ? 'T' : '') || '-';
function plan(index) {
  const take = takes[index], played = rehearse(take);
  if (!take.ice) return;
  console.log(`\n${take.name}`);
  for (const line of played.events) console.log('  ' + line);
  for (let f = -LEAD; f <= FRAMES; f += 3) {
    const tick = played.ticks[Math.min((f + LEAD) * TICKS, played.ticks.length - 1)];
    console.log(`  ${(f / FPS).toFixed(2).padStart(5)}  ` + tick.seats.map((s, k) => `${k}:${s.alive ? picture(s.at).map(v => v.toFixed(1).padStart(5)).join(',') + ' ' + s.speed.toFixed(1).padStart(4) + ' ' + letters(s.keys).padEnd(3) : '      out          '}`).join('  '));
  }
  console.log('  ' + storyboard(take, index, played));
}

function film(index) {
  const take = takes[index], out = `${work}/take-${take.name}`, camera = take.camera;
  const set = [`Party.TestFloor=${take.storey}`, 'Party.TestPhase=3', `Party.TestTake=${index + 1}`, `Party.Seats=${Math.max(take.seats.length, 2)}`, 'Hud.TestHide=true', ...(take.set || [])];
  if (camera) { const [x, z] = world(camera.at); set.push(`PartyCamera.TestDistance=${camera.distance}`, `PartyCamera.TestAtX=${x.toFixed(3)}`, `PartyCamera.TestAtZ=${z.toFixed(3)}`, `PartyCamera.TestFollow=${camera.follow}`); }
  const args = [path.join(here, 'shot.mjs'), '--set', set.join(','), ...(camera ? ['--pitch', String(camera.pitch)] : []), '--fps', String(RATE), '--seconds', String(TOTAL / FPS), '--from', String(LEAD / FPS), '--every', String(EVERY), '--size', SHOT.join('x'), '--out', out, '--audio', `${work}/take-${take.name}.wav`];
  console.log(`${take.name}: node tools/shot.mjs ${args.slice(1).join(' ')}`);
  const ran = spawnSync(process.execPath, args, { encoding: 'utf8' });
  if (ran.status !== 0 || !/"ok":true/.test(ran.stdout || '')) throw new Error(`${take.name} was not filmed:\n${(ran.stdout || '').slice(0, 600)}\n${(ran.stderr || '').slice(0, 600)}`);
  const frames = fs.readdirSync(out).filter(f => /^f\d+\.png$/.test(f)).sort();
  if (frames.length < PICTURES) throw new Error(`${take.name}: ${frames.length} frames of ${PICTURES}`);
  const cut = `${out}/cut`, raw = `${out}/sheet.rgb`;
  fs.mkdirSync(cut, { recursive: true });
  frames.slice(0, PICTURES).forEach((f, i) => fs.renameSync(path.join(out, f), path.join(cut, `c${String(i).padStart(3, '0')}.png`)));
  execFileSync(ffmpeg, ['-loglevel', 'error', '-y', '-framerate', String(FILM), '-i', path.join(cut, 'c%03d.png'), '-vf', `scale=${WIDE}:${TALL}:flags=lanczos,tile=${ACROSS}x${DOWN},format=rgb24`, '-frames:v', '1', '-f', 'rawvideo', raw]);
  write(dds(take), encode(fs.readFileSync(raw), WIDE * ACROSS, TALL * DOWN), WIDE * ACROSS, TALL * DOWN);
  fs.rmSync(raw);
  console.log(dds(take));
  const heard = `${work}/take-${take.name}.wav`, lasts = FRAMES / FPS;
  if (!fs.existsSync(heard)) throw new Error(`${take.name}: no sound was recorded`);
  fs.mkdirSync(path.dirname(flac(take)), { recursive: true });
  execFileSync(ffmpeg, ['-loglevel', 'error', '-y', '-ss', String(LEAD / FPS), '-t', String(lasts), '-i', heard, '-ac', '1', '-ar', '44100', '-af', `afade=t=in:d=0.08,afade=t=out:st=${lasts - 0.4}:d=0.4`, '-c:a', 'flac', flac(take)]);
  console.log(flac(take));
  if (process.argv.includes('--keep')) execFileSync(ffmpeg, ['-loglevel', 'error', '-y', '-framerate', String(FILM), '-i', path.join(cut, 'c%03d.png'), '-vf', `scale=${WIDE * 2}:${TALL * 2}:flags=lanczos`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '14', `${work}/clip-${take.name}.mp4`]);
  else { fs.rmSync(out, { recursive: true, force: true }); fs.rmSync(heard, { force: true }); }
}

tables();
const only = option('--clip'), which = takes.map((_, i) => i).filter(i => only === undefined || only === takes[i].name);
if (only !== undefined && !which.length) throw new Error(`no take ${only} in tools/takes`);
if (process.argv.includes('--plan')) which.forEach(plan);
else if (!process.argv.includes('--tables')) { const names = which.map(i => takes[i].name); which.forEach(film); await load(); tables(); for (const name of names) if (!takes.some(t => t.name == name)) console.log(`${name}: its take file is gone`); }
