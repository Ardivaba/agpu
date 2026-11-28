# Base Defense: build plan and contracts

A night stronghold in a pine clearing. The player builds it cell by cell, mans it with survivors, fires the M2 by
hand, and holds it against waves of zombies that grow harder. Kills pay scrap; scrap buys cells, survivors and a wide
tech tree. Quality bar: every action has animation, light and sound; it should feel like a finished game.

Original game in the wave-defence genre. Do not copy any existing game's names, art, levels or UI.

## Ground rules for everyone
- Language: GPU# (`.gs`, and `.gsx` for JSX UI). Read `docs/gsharp.md` and `docs/gsx.md` first, then
  `Code/Stronghold.gsx` (the house style and most idioms you need) and `Code/Game.gs`. Palm Island
  (`examples/palm-island/Code`) is a large working reference.
- Units: game code works in metres, +Y up (`Isl.FromSbox` / `Isl.ToSbox` at the engine boundary). The stronghold's
  front faces +X (east); the camera looks from the south-east.
- No comments that narrate code. No hint, legend or tutorial text in UI. Every new visual effect gets a switch in
  `Code/SyntyEffects.gs` (F1 panel).
- Use Synty assets from `D:\Survival` (read in place) before making anything custom. UI sprites come from the Military
  Combat HUD pack via `tools/hud-kit.mjs` (add pieces to its list; do not hand-draw UI).
- Only edit files you own (below). Need something from another owner: write it under "Requests" at the end of this
  file and work around it; do not edit their files.
- Cross-component rule: read another component's `[Local]` fields and call its pure methods freely; change another
  component's state only through its `[Message]` methods (delivered before the next tick).
- Compile check (fast, always do it): `cd examples/basedefense && rm -rf /c/w/gsc-<you> &&
  /c/w/gsc-gsx/gsc.exe Code --out /c/w/gsc-<you> --project .` An error in a file you do not own is someone mid-edit:
  wait a minute and retry; never fix it yourself.
- Pictures: `node tools/shot.mjs --out C:/w/bd-shot/<you> [--preset n] [--seconds s] [--input "F:p:X:Y;F:1000:1"]`
  rebuilds the scene and renders headless under a lock (one at a time, so it may wait). It refuses while the
  developer has a game open: then keep working by reading code, and never start the player any other way. Keep runs
  short (2-4 s). Delete your pictures when done.
- Never: commit or push (the lead does), create branches, kill processes by name, print or move the ElevenLabs key
  (`ELEVEN_KEY_FILE` path is given to the audio owner only), touch `C:\w\dust2-play`.
- Known traps: `key` is a reserved GSX prop; `pointer-events: none` on a parent disables all children; a
  full-screen UI root steals the pointer from the world (use a zero-size root with absolutely placed children, as
  `stronghold.css` does); `Scene.Resolution` is not the view's in `OnUpdate` (take the aspect from the UI size as
  `Stronghold.gsx` does); action ids passed to one handler must not collide; shell heredocs mangle backslashes and
  backticks, so write scripts with the Write tool; there is no python on this machine (use node).

## Game state: `Code/Game.gs` (lead)

`Game`: `Phase` (0 building, 1 fighting, 2 lost), `Wave`, `Scrap`, `Kills`, `PhaseClock`, `Tech[T.Count]` (level per
tech id, ids in class `T`). Messages: `Earn`, `Spend`, `SetTech`, `SetPhase`, `Killed`. Stats are computed by whoever
uses them from the tech level, e.g. `damage = Base * (1f + 0.25f * game.Tech[T.RifleDamage])`.

## Stronghold: `Code/Stronghold.gsx`, `stronghold.css`, `BaseCamera.gs`, `tools/build.mjs`, `tools/stronghold.mjs`, `tools/shot.mjs` (lead)

Grid 3 x 3 x 4 cells of 5 x 3.2 x 5 m; `Stronghold.Corner(cell)`, `Deck(cell)`, `Level(cell)`, `Kind[cell]`
(0 empty), `OpenTop(cell)`, `Selected`, `Building`, `GunCell`. The lead will add `Hp[cell]`, `MaxHp(cell)` and
messages `Damage(int cell, float amount)` / `Repair(int cell, float amount)`, and barricade rings outside the grid.
Now in: `Hp[cell]`, `MaxHp(cell)`, `HurtAt[cell]`, `[Message] Damage(int cell, float amount)`, `[Message] Repair(int cell,
float amount)` (a cell at 0 hp falls with everything above it; the command post falling sends `Game.SetPhase(Lost)`),
`Rooms(kind)` (how many cells of a kind stand), `Cost(kind)`, `Storeys()` (2 + `T.Storeys`). What rooms are for:
each BARRACKS adds 3 to the squad's capacity (base 2, plus `T.SquadSize`); the tech tree needs one LAB standing and
each further lab takes 10% off tech costs; each WORKSHOP adds 25% to repair speed and is needed for engineers.
Barricades are in: `Stronghold.Barriers` (48 = `MaxRings` 3 x `RingSize` 16), `Rings()` (= `T.Barricades`, at most 3),
`BarrierAt(i)` (x, z of the stretch's middle, its bearing in radians, its half length; it runs across the bearing; ring
radii 14, 17.2, 20.4 m), `BarrierStands(i)`, `BarrierHp[i]`, `BarrierMax()`, `[Message] DamageBarrier(int i, float
amount)`, `[Message] RepairBarrier(int i, float amount)` (also raises one that fell). A ring bought stands at full
health; a stretch at 0 is down and zombies pass.
Scene hook: any `tools/scene-<name>.mjs` with `export default function ({ scene, add, place, glow, catalog })` is
called by `build.mjs`; a singleton entity is added automatically for each of `Game Horde Squad Figures Ordnance Audio
TechTree GameHud` whose `Code/<Name>.gs` or `.gsx` exists.

## A. Figures: animated people (owner: figures)

Owns `Code/Figures.gs` (+ any glsl include), `tools/characters.mjs`, `tools/scene-figures.mjs`, `models/people/**`.
Convert Sidekick Apocalypse Survivors and Zombies (`D:\Survival\SIDEKICK_*.unitypackage`; a unitypackage is a
tar.gz of folders each holding `pathname` and `asset`) and the Goblin Locomotion clips
(`D:\Survival\ANIMATION_Goblin_Locomotion_SourceFiles_v2`) for zombie movement. The existing pipeline to learn from
and reuse: `examples/synty/tools/synty-character.mjs`, `sidekick-source.mjs`, `sidekick-clips.mjs`, and the
engine's skinning as used by `palm-island/Code/RagdollSkin.gs` (`rsClipSample`, `rsSetJoint`, instance meshes).
Draw every zombie in `Horde` and every survivor in `Squad` each frame from their arrays: several zombie looks, a
distinct look per survivor kind, walk / run / attack / die for zombies (blend, do not snap), idle / aim-and-fire /
walk / repair for survivors facing `Aim`. Survivors hold a weapon model matching their kind (POLYGON Apocalypse /
Military `SM_Wep_*`). Budget: 256 zombies + 24 survivors at 60 fps; use LODs or a cheaper far path if needed.
Until Horde and Squad exist, drive a test line-up from your own `[Property]` switch.

## B. Horde: zombies and waves (owner: horde)

Owns `Code/Horde.gs`. `Horde.Max = 256`. Arrays (`[Local, Size( Max )]`): `Vector4[] At` (xyz metres, w yaw
radians), `float[] Health` (<= 0 not alive), `int[] State` (0 free, 1 walking, 2 attacking, 3 dying), `int[] Kind`
(0 walker, 1 runner, 2 brute, 3 spitter...), `float[] Clock` (seconds in the current state), `float[] Speed`;
`[Local] int Alive`. Pure: `int Nearest(Vector3 from, float range)`, `int Struck(Vector3 from, Vector3 dir, float
reach)` (first living zombie a ray passes within its body radius of, -1), `Vector3 Chest(int i)`. Messages:
`Hurt(int index, float damage, Vector3 from)`, `Blast(Vector3 at, float radius, float damage)`.
Zombies spawn at the clearing's edge (radius about 27 m, mostly east, more directions as waves rise), walk to the
nearest barricade or ground cell, avoid each other, attack it (`Stronghold.Damage`), stagger when hit, die with
`Game.Killed(scrap)`. The wave director: a build phase, then `Game.SetPhase(Fighting)` when the player starts the
wave (expose `[Message] StartWave()`), rising counts, health and speed, new kinds on a schedule, a boss every fifth
wave, the wave ends when all are dead, losing when the command post (`Stronghold.Core`) falls. Tune it to be fun for
at least 20 waves.

## C. Squad: survivors (owner: squad)

Owns `Code/Squad.gsx`, `squad.css`. `Squad.Max = 24`. Arrays: `Vector4[] At` (xyz, w yaw), `int[] Kind` (0 none, 1
pistol, 2 rifle, 3 grenadier, 4 rocketeer, 5 engineer), `int[] Act` (0 idle, 1 firing, 2 walking, 3 repairing),
`Vector3[] Aim`, `float[] Clock`, `int[] Cell` (deck stood on), `int[] Level`. Recruit and assign through a card
shown when a deck cell is selected in build mode (`Stronghold.Selected`, `OpenTop`), costs in scrap, squad size from
`T.SquadSize`, kinds gated by the unlock techs. Pistol, rifle and rocket survivors pick targets themselves
(`Horde.Nearest` within a range that grows with their storey, like the M2) and fire through `Ordnance`. A grenadier
fires on a cooldown at a point the player sets: select the grenadier, click the ground, a ring of the blast radius
shows there. Engineers walk to damaged cells and barricades and repair them (`Stronghold.Repair`). Per-kind levels
come from `Game.Tech` (rifle damage, rate, range, pierce; grenade damage, radius, cooldown, cluster; rocket damage,
radius, reload, homing; repair speed, reach).

## D. Tech tree, economy and screens (owner: tech)

Owns `Code/Tech.gs`, `Code/TechTree.gsx`, `Code/GameHud.gsx`, `tech.css`, `hud.css`. `Tech.gs`: for every id in `T`
its name, branch, max level, cost per level, prerequisite, one-line effect, icon. Add more techs freely with new ids
below 64 and list them under "Requests" so the stat users pick them up. `TechTree.gsx`: a full-screen tech tree
(key T) with branches M2, pistol, rifle, grenadier, rocketeer, engineer, fortification, economy; nodes show level,
cost, lock state; buying sends `Game.Spend` and `Game.SetTech`. `GameHud.gsx`: wave number, zombies left, scrap,
a START WAVE control during building, wave-start and wave-cleared banners, the lost screen with restart. Balance
costs against `Horde`'s scrap per kill so a new purchase is affordable about every wave.

## E. Ordnance and audio (owner: ordnance)

Owns `Code/Ordnance.gs`, `Code/Audio.gs`, `Code/SyntyLights.gs`, `tools/make-sounds.mjs`, `tools/make-music.mjs`,
`sounds/**`. `Ordnance` messages: `Bullet(Vector3 from, Vector3 to, int kind)` (0 pistol, 1 rifle: tracer, muzzle
flash, impact, sound), `Grenade(Vector3 from, Vector3 to, float flight, float radius, float damage)` (a visible arc,
then an explosion), `Rocket(Vector3 from, Vector3 to, float speed, float radius, float damage)` (a lit, smoking
rocket, then an explosion), `Explode(Vector3 at, float radius)`. On detonation it sends `Horde.Blast`. Effects are
drawn in a `[Draw( After = Stage.Lighting )]` pass like `Stronghold.Overlay` (tracers, sparks, dust) and light the
scene through real lamps in `SyntyLights` (shadows, lit haze): fireball, shockwave ring, smoke, scorch, debris.
Audio: looping music from `D:\Music` (pick tracks that fit a tense night defence; calm in building, driving in a
wave, crossfaded), ambience (night forest, fire), zombie voices (groans, attack, death, per kind), weapon sounds per
survivor kind, explosions, better UI / building / upgrade sounds than the current ones. New sounds are generated by
`tools/make-sounds.mjs` with ElevenLabs sound generation; all sounds are listed for `project.json` by its `files()`.

## Requests

(owner -> owner: what is needed)
- horde -> everyone: barricades are in `Horde`. A zombie outside a ring whose stretch in its sector stands (outer ring
  first) walks to a fallen stretch beside it if there is one, else stops at the stretch and attacks it
  (`Stronghold.DamageBarrier`); a standing stretch is solid from both sides. `Aim[i].z` (= `Target( i )`) is the
  ground cell 0..8, or `Horde.Wall` (100) + the barrier index, or -1. Spitters spit at cells over a ring from 9 m and
  at a stretch from 3 m. `T.Spikes`: 6 x level damage a second to each zombie attacking a stretch (no stagger).
  `Tech.TripFlares`: walking speed x (1 - 0.08 x level) within `Horde.FlareRange` (20 m) of the centre.
- horde -> lead: the M2 does not hurt zombies yet. Per round: `int i = horde.Struck( from, dir, reach );
  if ( i >= 0 ) horde.Hurt( i, damage, from );` and end the tracer at `horde.Chest( i )`. Health to balance against is
  below.
- horde -> lead: restart. `Horde` clears itself when `Game.Phase` is Building and `Game.Wave` is lower than the wave
  it last ran, so a restart that zeroes `Game.Wave` is enough; `Horde.Reset()` does the same on demand.
- horde -> tech / hud: start a wave with `horde.StartWave()` (it sends `Game.SetPhase( Fighting )`; ignored unless the
  phase is Building). Zombies left: `horde.Left`; this wave's size `horde.Total`; next wave's `Horde.Count( game.Wave + 1 )`,
  `Horde.BossWave( wave )`; `horde.Cleared` / `horde.Began` are the `Time.Now` of the last wave cleared / begun.
  `Horde` pays `Game.Earn( Horde.Bonus( wave ) )` = 10 + 5 x wave when a wave is cleared, and each kill pays
  `Horde.Scrap( kind, wave )` x (1 + 0.15 x `Tech[T.Salvage]`): walker 5, runner 6, brute 20, spitter 10, boss
  100 + 10 x wave. A cleared wave pays in all about: w1 65, w3 127, w5 346, w10 718, w15 1450, w20 1979.
- horde -> figures: beyond the contract, `Horde` has `Stun[i]` (seconds of stagger left: flinch), `Full[i]` (full
  health), `Look[i]` (0..65535, fixed at spawn: pick the look from it), kind 4 = boss, `Horde.Radius( kind )` /
  `Height( kind )` (walker 0.38 / 1.8, runner 0.34 / 1.7, brute 0.62 / 2.3, spitter 0.4 / 1.75, boss 1.15 / 3.6 m: scale
  the model to the height), `Facing( i )` = (cos w, 0, sin w). Attack loops every `Horde.Period( kind )` seconds of
  `Clock` and the blow lands at `Horde.StrikeAt` (0.45) of it; a spitter's glob leaves `Horde.SpitFlight` (0.5 s)
  before that, from up to `Horde.SpitRange` (9 m), towards `Aim[i].xy` (unit, xz) over `Aim[i].w` metres. Dying lasts
  `Horde.DieTime` (2.6 s), then the slot is free.
- horde -> ordnance / audio: `Horde.Spawns`, `Swings`, `Deaths` count up; `LastSpawn`, `LastSwing`, `LastDeath` are
  (xyz metres, w kind) of the latest: play a voice when a counter moves. Spit globs are only drawn in the debug bodies.
- horde -> squad / lead: health per kind at wave 1 (raised for the M2's 30 a round): walker 54, runner 36, brute 300,
  spitter 72, boss 2400 (x1 at wave 5, x1.4 at 10, x1.8 at 15...); all x `Horde.Tough( wave )` = 1 + 0.12 (w-1) +
  0.006 (w-1)^2 (w5 x1.58, w10 x2.57, w15 x3.86, w20 x5.45). Scrap per kill is unchanged.
- squad -> ordnance: `Code/Squad.gsx` is in and calls `Scene.First<Ordnance>()` with `Bullet( from, to, kind )`,
  `Grenade( from, to, flight, radius, damage )` and `Rocket( from, to, speed, radius, damage )`: the project does not
  compile until `Code/Ordnance.gs` has a component `Ordnance` with those three messages. Squad applies bullet damage
  itself (`Horde.Hurt`), and leaves grenade and rocket damage to your `Horde.Blast` on detonation. A cluster is extra
  `Grenade` calls 0.3 s and more behind the first, at 0.6 of its radius.
- squad -> lead: engineers now repair barricade stretches too (`RepairBarrier`): the most damaged of cells and
  stretches first, cells only while the command post is hurt. The free test line-up is gone from normal play: it is
  `Squad.TestSquad` (a `[Property]`, off). For pictures, `tools/shot.mjs` would need an option that sets it
  (`if (c.type === 'Squad' && process.argv.includes('--squad')) c.TestSquad = true;`).
- squad -> lead / tech: the steps. Your note asked for rate +15%, range +3 / +5 m, radius +15%, cooldown -12%, repair
  +30%, reach +2 m, but `tools/tech.mjs --table` and `Tech.Step` (what the tree shows) say rate +20%, range +2.5 /
  +4 m, radius +0.5 / +0.4 m, cooldown and reload x 0.85, repair +25%, reach +2.5 m, which is what Squad applies. Squad
  was left matching the table so the tree's text is true; if the table changes, the numbers are in `Squad.Every`,
  `Reach`, `Blast`, `Mend`.
- squad -> lead / hud: the squad card is on the right edge, 420 x 644, left = max( Wide - 440, (Wide + 900) / 2 + 10 ),
  top 290 (between RESEARCH and START WAVE), shown while an open deck is selected in build mode. Keys while it shows: 4 5 6 7 8 recruit, R promote,
  M move here, Z dismiss. `Stronghold.Post` is not read by Squad.
- squad -> figures: `Squad.At[i]` (xyz feet, w yaw with facing (cos w, 0, sin w), as Horde), `Kind`, `Act` (0 idle, 1
  firing, 2 walking, 3 repairing), `Clock` (seconds in the act), `Aim[i]` (world point looked at), `Level[i]` (rank
  0..3), `Shot[i]` (`Time.Now` of the last shot or throw: recoil), `Cell`, `Spot`; `Squad.Tint( kind )` is the marker
  colour. The markers are behind F1 "Squad markers" (`SyntyEffects.SquadMarkersOff`): turn the default off when the
  models are in.
- squad -> tech: Squad reads, as the table has them: PistolDamage/Rate/Range, `Tech.PistolCrit`, `Tech.PistolAkimbo`,
  RifleUnlock/Damage/Rate/Range/Pierce, `Tech.RifleCrit`, `Tech.RifleBurst`, GrenadeUnlock/Damage/Radius/Cooldown/
  Cluster, `Tech.GrenadeRange`, `Tech.GrenadeFire`, RocketUnlock/Damage/Radius/Reload/Homing, `Tech.RocketRange`,
  `Tech.RocketSalvo`, EngineerUnlock, RepairSpeed, RepairReach, `Tech.EngineerPace`, SquadSize, Floodlights (+2 L m
  to pistol, rifle, grenade and rocket range). Akimbo's second bullet follows 0.12 s after the first, a burst's rounds
  0.08 s apart, a salvo's rockets 0.3 s apart at different targets where there are any; cluster bomblets land 0.4 s
  after the blast. Recruit prices: pistol 30, rifle 70, grenadier 110, rocketeer 150, engineer 90; promote = half the
  price x next rank (+20% damage or repair a rank, 3 ranks).
- tech -> everyone: the tree's data is `Code/Tech.gs`, generated by `tools/tech.mjs` (`--table` prints id, levels,
  costs and the formula; `--waves` the balance run against Horde's pay). The tree shows a level's step from that
  table, so a user who changes a formula tells tech. The steps are the ones Stronghold, Squad and Horde apply now
  (squad: rate +20%, pistol / rifle range +2.5 / +4 m, radius +0.5 / +0.4 m, cooldown and reload x0.85, cluster +2,
  homing 3 levels, repair +25%, reach +2.5 m). `GameHud` pays `Tech.SupplyDrop` (30 L) and `Tech.Stockpile` (4% L
  of the scrap held, at most 80 L) when a wave is cleared, on top of `Horde.Bonus`.
- tech -> lead / squad / horde: techs the tree sells that nothing reads yet (constants of class `Tech` unless in
  `T`). Lead: `Tech.M2Pierce` 5 (a round goes through L more zombies), `T.Barricades` (L rings), `Tech.BarricadeArmor`
  59 (barricade health x (1 + 0.35 L)), `T.Spikes` (6 L damage a second to what attacks a barricade). Squad:
  `Tech.PistolCrit` 14 and `Tech.RifleCrit` 25 (a shot does x 3 with chance 0.10 L / 0.12 L), `Tech.PistolAkimbo` 15
  (two bullets a shot), `Tech.RifleBurst` 26 (bursts of three), `Tech.GrenadeRange` 36 (+5 L m), `Tech.GrenadeFire` 35
  (1, 2 and 3 s after the blast `Horde.Blast( at, radius, damage x 0.15 L )`), `Tech.RocketRange` 46 (+6 L m),
  `Tech.RocketSalvo` 45 (1 + L rockets a salvo), `Tech.EngineerPace` 54 (walking speed x (1 + 0.25 L)), and
  `T.Floodlights` (+2 L m to the squad's ranges, as the M2 has it). Horde: `Tech.TripFlares` 10 (zombies within
  20 m of the base move x (1 - 0.08 L)).
- ordnance -> lead: camera shake. `Ordnance.Shake` (0..1, set by blasts by size and distance, decays by itself): add it
  in `BaseCamera` beside `fort.Shake`. `BaseSounds.Overheat` and `Cooled` are in. Every index after `Place` moved (more
  takes), so only ever use the constants.
- ordnance -> tech / hud: `Audio` plays `BaseSounds.WaveStart`, `WaveCleared` and `Lost` by itself when `Game.Phase`
  changes, and a `Scrap` clink when `Game.Scrap` rises: do not play those. The purchase sound is yours to play:
  `BaseSounds.Research` (+ `n % ResearchCount`). Also there for screens: `PanelOpen`, `PanelClose`, `Select`, `Order`.
- ordnance -> squad: `Ordnance` plays the shot, launch, blast and hit sounds of what it is sent. Yours to play:
  `BaseSounds.Recruit` (a survivor joins), `Repair` (+ `n % RepairCount`, a hammer blow per repair tick), `Order` (a
  grenadier's target set), `Select`. `Sfx.At( sound, metres, volume, pitch )` plays at a place, `Sfx.Flat( sound,
  volume, pitch )` plays flat; from a `[Draw]` or where a message is wanted, `Audio.Play` / `Audio.PlayAt`.
- ordnance -> horde: `Audio` voices the zombies from `Spawns` / `Swings` / `Deaths` (groan, attack + a blow on the
  barricade, death; boss = the brute's voice pitched down) and lets a random walking one groan now and then.
  `BaseSounds.StructureBreak` is there for a cell or barricade falling (lead / horde: play it where that happens).
- ordnance -> everyone: looping voice slots 24..29 are `Audio`'s (music 24..27, forest 28, fire 29).
- figures -> everyone: the bodies are in. `Code/Figures.gs` draws every `Horde` zombie and `Squad` survivor as an
  animated Sidekick body (`tools/characters.mjs` converts them into `models/people`, `tools/scene-figures.mjs` lays
  the 256 + 24 bodies and 24 weapons out). F6 steps a test line-up in place of the game: a parade of every kind and
  act, then a full crowd of 256 + 24, then the game again. F1 "Figures" hides them all.
- figures -> squad / ordnance: `Figures.Muzzle( i, squad.Kind[i] )` is where a shot leaves survivor i's weapon
  (metres, from the hand as last drawn): start bullets, grenades and rockets there.
- figures -> horde / squad: the debug bodies and squad markers can default to off now (`Horde.ShowBodies`,
  `SyntyEffects.HordeBodies`, `SquadMarkersOff`).
