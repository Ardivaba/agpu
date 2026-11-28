# Base Defense: what is still to finish

One line an item: what, where, and whether it is unbuilt, unwired or only unverified. Add to your own section; strike an
item out by deleting it when it is done and seen working. The lead runs the integrated tests and renders.

## Lead (stronghold, M2, camera, integration)

- Barricade rings: seen standing (two rings) in an integrated run; no health shown on them; zombies attacking them not yet watched.
- Restart path (`Game.Restart`, `Stronghold` rebuilding itself) compiles, never run.
- The corrected overheat ring is seen centred on the pointer in one render; the sounds are unheard.
- An integrated headless run cleared wave 1 and began wave 2 with test survivors and tech level 2; no run yet with the tech tree, squad card and building used by hand together.

- M2 pierce, the red glow and hit sound on a hurt cell, and the health bar on the cell card: built, compiled, not seen in a wave.
- A cold start: the window title counts types going live ("loading 7 / 20"); there is still no loading screen in the view itself, and the compile is 5.5 minutes.

- Prestige (Game.Ascend, the O screen, eight perks): the screen and a sentry firing are seen; ascending, buying a perk and the 25th-prestige end have not been run.
- Prestige is saved (Game emits user event 1100; the windowed player writes .sgpu/save0.txt; launch.ps1 hands it back through a copy of the scene): the emit and the load are seen headless; the file write and the launcher's copy have not been run in a window.
- Prestige balance is on paper: targets are wave 30 + 10 a prestige, which Horde's quadratic toughness makes very long and very hard late; the curve past wave 30 needs to be designed against perks, not just extended.
- Sentry guns: built with Y on a selected open deck; the model is the M2 on a crate; the tile, slots, refund and the armour factor are unseen in play.
- Survivors do 0.6x to runners and 1.3x to brutes and bosses, sentries 1.4x to walkers and runners and 0.3x (+0.2 a Tungsten level) to brutes and bosses: nothing in the UI says so.
- Perks do not reach grenade and rocket damage (Ordnance applies it) or the tech tree's costs.

- Primary guns (M2, minigun, anti-materiel rifle; Q switches; one shared upgrade line): each seen firing; the minigun and rifle reuse the M2 model and its three shot sounds at other pitches; there is no laser or rocket primary yet.
- Bullet drop past the range, spread that widens with heat, the rifle flying on past the crosshair: built, seen only as a still.
- Cards (Code/Cards.gsx): 52 kinds x 4 rarities = 208, one of 3 (+ WIDER DEAL) after each wave: the deal is seen; taking a card, a real post-wave deal and every effect are unverified. They are 22 stats alone and 30 pairs: no card yet does something the tech tree cannot.
- The card and tech screens are near the engine's limits: 768 UI nodes a tree, and a too-large UI shader fails to compile in the driver (and then no game code runs at all): keep both lean or raise the limits in the engine.
- Balance is a model, not play: a wave's total health over its spawn time against what the base can deal. Wave 10 wants about 300 damage a second (the bare M2 gives 160), wave 20 about 1,300, wave 30 about 3,300 (a full tech tree with ten survivors gives about 3,600). Past wave 30 toughness grows 0.2 a wave and 12% a prestige. Nobody has played to wave 10.

- Relics (Game.Relics, twelve, one of three after every fifth wave in place of cards): the deal and a run with all twelve switched on are seen; each relic's effect on its own is not (Dead Man's Switch, Payday, Adrenaline and Killing Floor need a situation no test has set up). They last a run; nothing but a list of names on the left shows what you hold.
- Rounds fired past the range now land at the range ring (seen); the arc itself is seen only as a still.
- The card deal's entry and exit are seen as three stills, not in motion.

## UI engine (shaders/components/sgpu_gsx.glsl, src/ui/ui_module.c, tools/gsharp/GSharp.Compiler/Gsx)

- Done: a tree now holds 4096 elements and 1024 texts (was 768 / 320), 4096 text runs a frame (was 2048); 24 MB of arenas. The cost was not measured as a clean A/B (a cold compile of this game is 5.5 minutes).
- Done: deferred trees (project.json "sgpu": {"ui": {"deferred": true}}, on for this game): a component only builds its tree; shaders/engine/ui_gsx.glsl lays out, reserves in mount order and paints in three engine passes. Keyboard navigation and text fields stay with the immediate path, so Palm Island is unchanged (and untested against this build beyond compiling its includes).
- Measured (SGPU_COMPILE_TRACE, a fresh cache): the split itself took the cold load from 5.6 to 5.1 minutes; the rest was each screen's own build code inlined per call site. Stronghold 107 s -> 27 s and Prestige 36 s -> 8 s by building tiles in a loop from a table and doing what a click wants once; the whole cold load is about 100 s. Left: Squad 30 s, TechTree 25 s, GameHud 12 s (the same cure).
- A missing glyph: the arrow in the tech card's "+1 -> +2" draws as "?".

## Figures

- Frame cost at 256 + 24 (F6 twice): 8.3 ms GPU a frame for the whole scene at 1080p on the RTX A4500, default camera, far meshes, one run; about half of the crowd was below the frame, so the cost with all 280 in view (and zoomed in, on near meshes) is still unmeasured.
- Aim-and-fire, low-ready and repair poses are built by IK in `tools/characters.mjs` (`HOLDS`) and seen only from above: the shouldered rifle, the pistol and the RPG on the shoulder are unverified at eye level.
- The RPG's front is assumed to be the model's +Z, and every weapon's muzzle point (`ARMS[].muzzle`, what `Figures.Muzzle` returns) is read off the model's bounds, not seen.
- Recoil restarts the fire clip when `Squad.Shot[i]` changes; the aim picks one of three pitches (0, 22, 44 degrees down): unverified in a real wave.
- A zombie's swipe is timed to `Horde.Clock`, `Period` and `StrikeAt`: unverified against a real blow on a cell.
- Dying (Mixamo's clip cut to its fall, fitted to `Horde.DieTime`, then sinking) and the flinch on `Horde.Stun` have not been seen since they were cut.
- Zombies walk hunched (the Goblin gait): a 1.8 m walker's head is at about 1.2 m, and the scale does not make up for it.
- Far bodies (about 2,400 triangles, beyond `Figures.FarFrom` = 24 m from the eye) are seen only from 26 m; the switch has not been watched for a pop.
- All 280 bodies cast the moon's shadow; there is no cheaper far path than the far mesh.
- A lying body can be culled a little early at the screen's edge (the engine bounds a skinned mesh by its bind pose x 1.6).
- `Squad.Level` (rank) shows nowhere on a survivor's body; only engineers have a repair pose.
- The spitter's glob has no body of its own: Horde draws it only in the debug bodies, and Figures draws nothing for it.
- F6 (the test line-up) is still a live key in the game.

## Horde

- Barricades (walk to a fallen stretch beside, else stop at and attack the standing one; solid from both sides): built and compiling, never run or rendered.
- `T.Spikes` (6 x level a second to zombies attacking a stretch) and `Tech.TripFlares` (x (1 - 0.08 L) walking speed within 20 m): built, never run.
- Health raised for the M2 at 30 a round (walker 54, runner 36, brute 300, spitter 72, boss 2400; `Tough` 1 + 0.12 (w-1) + 0.006 (w-1)^2): on paper only, no wave played against the real M2, squad and tech tree.
- Restart: `Horde` clears on a change of `Game.Restarts` (and when `Game.Wave` drops): compiles, never run.
- Boss spawn (waves 5, 10, ...), the 256-slot cap and a spitter spitting over ring 0 have not been seen in a run.
- Spit globs are drawn only in the F1 "Horde bodies" debug pass and their damage lands with no projectile: unbuilt in Figures / Ordnance (`Aim[i]`, `Horde.SpitFlight` give the arc).
- A zombie detouring to a gap takes the fallen stretch beside its own sector only; it does not look further round the ring, and a fully ringed base is always attacked head on.
- `BaseSounds.StructureBreak` for a barricade or cell falling is not played by Horde (the fall happens in `Stronghold`): unwired.
- After the base is lost the zombies shamble to the centre and stand: compiled and run, not looked at.
- No scene test hook: `tools/shot.mjs` cannot set `Horde` properties (`AutoStart`, `WaveOffset`, `ShowBodies`) or tech levels; the lead needs a pass-through to render a chosen wave.

## Lighting

- The lamp grid holds 64 lamps a cell and bins by map position only; lamps parked under the ground are now left out. A base with every room built still puts up to 36 room lamps in the middle cells, beside gun flashes and blasts: not yet counted in play.

## Menu, settings, medals, ledger

- The cover, the pause (clock held, seen frozen and resumed), the four settings tabs, the medals board, the ledger and a medal's plate in play are seen headless. Clicking through them with the mouse, the sound levels by ear, the keys list against the real keys, QUIT (user event 1111) and ABANDON THE RUN are unrun.
- Saving: Profile emits slots 1 to 3 and launch.ps1 writes them back into the scene; no windowed run has yet written and reloaded them.
- BURN THE RECORDS wipes medals, ledger and prestige on a second click; unrun.
- tools/shot.mjs skips the cover unless --menu is given; the video pipeline (tools/video) does not yet, so a new take opens on the cover.
- Resolution, full screen and vsync belong to the player, not the game: not in the settings.

## Squad

- Floors: units keep their deck when a storey is added, and a dragged survivor walks decks and ladders to the new seat: seen headless (a move order up a ladder, a mouse drag across the ground floor); not yet played by hand with three full floors.
- A deck with a room built over it: the room loses its front walls while anyone or any gun is on that deck, and the seats line up along the open front (seen with three survivors under a barracks); they stand among the room's furniture.
- Room orders (Works.gsx): all fifteen were fired headless and their effect read back (prices paid, boosts set, the study halved, the extra card, biomass spent and rendered); the panel, the chips and the airstrike are seen. None is felt in play yet: prices, cooldowns and lengths are first guesses.
- Bioplant and sweepers: a wave run headless brought every pool in (60 biomass from ten dead) and RENDER is wired; the sweepers were never on screen in a capture, wear the engineer's body and tool, and the dead ignore them.
- The order bar out of build mode (number keys, a tooltip on hover) and the research queue (two waiting, NEXT rows) are seen headless; the bar was not clicked with the mouse.
- Sweepers: they leave a pool that has the dead within 8 m, run home when one comes within 6 m, are wounded within 1.4 m (dead in about 1.5 s), make a sweeping sound and show what they carry as a bar; a wave run still brought every pool in, the danger itself was never watched.
- The moon is brighter and lower (2.1, was 1.1) and the ambient a little up: the dead read better on open ground in one compared frame; under the trees' shadow they are as dark as before.
- Supply drops (Events.gsx): the fall, the flare, the mark, the gun opening one (scrap paid) are seen; the dead turning aside for one and breaking it (seen once: lost about seven seconds after landing at wave 12, before the bite was eased by a third), the parachute (a dome tent stands in: no parachute in the owned packs), AIR CORRIDOR, HEAVY PALLETS, the three new cards and the free deal from MANIFEST are built and unrun.
- Keys P and N never reach the game in the player (P is the recorder's); the bioplant tile is on H.

- Card, recruit by key, dismiss with refund and seat picking are seen in renders; everything below compiles and is unseen.
- After two pistols were recruited onto the workshop deck only one body was visible in the render: where Figures draws survivors against `Squad.Home( cell, spot )` is unverified.
- Grenadier: the ground click that sets a target, the pointer ring, the throw and its cooldown bar: unverified in play.
- Rifle pierce, pistol / rifle crit, akimbo, burst, rocket salvo (different targets), homing lead, cluster, incendiary burn (`Horde.Blast` 1, 2, 3 s after): unverified.
- Engineers: walking to a hurt cell or barricade stretch, `Repair` / `RepairBarrier`, the hammer sound, `Tech.EngineerPace`: unverified.
- Survivors changing deck go out to the stronghold's front, up or down there, along and back in (Squad.Step): built, never watched. Rooms only open to the front, so a survivor crossing a row of cells still passes through the walls between them.
- Shots start at `Figures.Muzzle` when it is within 2.5 m of the survivor's own muzzle point, else from that point: the fallback is unverified against a hidden body.
- MOVE HERE (M) and PROMOTE (R), and a survivor's climb when a cell is built on its deck or loss when its column falls: unverified.
- Restart (`Game.Restarts`) clears the squad: compiles, never run.
- Survivors are hurt only by attacking spitters within 13 m (3.5 a second each, 100 kills, healed between waves): built in Squad, never run; nothing shows a survivor's health.
- Per-level steps follow `tools/tech.mjs --table`, not the numbers in the lead's note (they differ: see Requests): the lead or tech picks one.
- `Squad.TestSquad` (free line-up for pictures) has no `tools/shot.mjs` option yet: unwired (lead's file).
- Sounds `Recruit`, `Select`, `Order`, `Repair` are played, unheard.
- "Incendiary glow" (F1) is a flat flicker on the ground inside the blast ring; no flames or light: a placeholder for Ordnance to replace.
- The card has no line for crit chance, volley size or what a locked kind needs.
- HudKit pieces `Target` and `Rank` (added by squad) are unused by squad; tech's tree uses `Target`.

## Tech and screens

- Purchase flash (two rings, the node's punch, the "-cost" rising) seen in one still 0.2 s in; the motion and `BaseSounds.Research` are unseen / unheard.
- Tree with no lab standing (`NoLab` plate, every node locked): compiles, not yet looked at.
- Card for a locked tech (lock, the needed tech's icon, name and "have / need") and for a finished one (COMPLETE): compile, not yet looked at.
- Lab discount (10% a further lab, header "N LABS -x%"): compiles, never seen with two labs.
- START WAVE's glow pulse is too faint to see in the stills; the button itself reads.
- Wave-cleared banner and lost screen were seen only through debug keys (now removed), never from a real cleared wave or a fallen command post.
- RESTART (button and R) calls `Game.Restart()`: never run.
- Supply Drop / Stockpile pay on a cleared wave (`GameHud`, added to the banner's "+N" with `Horde.Bonus`): never run.
- Scrap count-up, the "+N" / "-N" drift under it and the zombies-left punch: seen only at rest.
- Research button's badge (how many techs are affordable now) seen at 4; the lock shown with no lab is not yet looked at.
- Balance is a model (`tools/tech.mjs --waves`: everything spent on research finishes the tree at wave 24 on Horde's listed pay); not played.
- Layout is fixed to 1920 units wide, centred: a window narrower than 16:9 clips the tree's outer branches.
- The squad card (right, y 436-1056) and the research button / scrap plate (right, y 36-206) do not overlap by their numbers; not seen together.

## Ordnance and audio

- Frame cost, measured (RTX A4500, 1920x1080, `gpu_ms` averaged by `shot.mjs`, camera 50 m): idle scene 7.49 ms; a sustained barrage of 8 blasts every 1.5 s + 2 rockets + 25 rounds a second 12.6 ms (+5.1 ms); one blast every 1.3 s with rounds about +2.4 ms (that run also had the Figures parade on, so it is an upper bound). No per-pass split was taken.
- No sound has been heard by anyone (headless): all 95 ElevenLabs clips, both ambience loops' seams and the four music records are unchecked by ear. Checked only: files exist, lengths, the mix is not silent and reaches the limiter on blasts (`SGPU_AUDIO_CAPTURE`).
- Music choice (High Grade, Preamp from Electronic Vol. 6) was made from key / tempo / onset analysis, not by listening; whether the calm and driving records of a piece stay in step when crossfaded is unverified.
- The second piece is warmed for a second at start so wave 1 does not hitch on its decode: unverified.
- Spitter globs (`Ordnance` draws them from `Horde`'s clock and `Aim`, green glob with a tail and a splash): compiles, never rendered; they give no light.
- The last blast tuning (smoke gone by 2.6 s instead of 3.4, the lamp shrinking as it fades and off at 1.1 s) compiles and is not rendered; before it, fireball, smoke, embers, scorch, tracers, rocket trail and grenades in flight were seen in renders from 50-62 m, never up close; the shock refraction and ground ring are subtle and unjudged. Idle cost with all of it in: 7.52 ms (same as before it).
- Rounds' impact is sparks only (no blood, no dirt or wood difference) and every third lands with `ImpactFlesh` whatever was hit; Squad does not say what a round hit.
- Bullets, grenades and rockets start where Squad says: `Figures.Muzzle` is Squad's to pass.
- `Ordnance.Test` / F9 (1 everything in turn, 2 blasts of seven ages side by side, 3 barrage) is left in for the lead's renders; F7 and F8 are taken by the player, F6 by Figures.
- More than 2 blast lamps at once cast no shadows (cost bound), and at most 6 blasts, 3 rockets and 3 muzzle flashes light the scene at a time.
- Volume balance between music, ambience, voices and guns is a first guess (`Audio.Music` 0.55, `Ambience` 0.5, `Voices` 0.8).
