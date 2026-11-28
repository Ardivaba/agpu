# Party

The game for the Partybox s&box jam (theme: party games; submissions close 2026-11-27). Working title: Going Down.
The design is in `floors.md` on the Desktop. This build has four storeys, the Rooftop (lobby), the Freezer, the Pool (`Flood` in the code) and the Office, and the Street's finale.

## How the parts fit

Everything hangs off one component, `Party` (`Code/Party.gs`): the match's phase, the storey, and for each of eight
seats its position, velocity, wish (input), state, colour, score. The other components read it and change it only
through its messages. Read `Party.gs` first; its constants and fields are the contract.

- **Space.** Metres, +Y up, the building's axis at x = z = 0 (`Isl` converts to the engine's inches). Storey k has its
  floor at `Party.Level( k )` = -14 k: the roof at 0, the freezer at -14, the flood at -28, the office at -42, the server floor (`Dark`) at -56, the arcade at -70, the war room at -84, the skyline at -98, the street at -112. An arena is the square
  x, z in [-13, 13] (`Party.Half`).
- **Phases.** Title → Lobby (on the roof) → Intro → Play → Break (the floor goes) → Fall → Intro on the next storey …
  → Results after the last. `Party.Since` is the time in the phase, `Party.Left` the round's time left.
- **The office.** `Party.Dig` mode: Party walks the players and asks `Office.Kept()` where the grid of desks, pillars
  and bombs lets them be; the action lays a bomb. `Office` is the rules and their ledgers (`Grid`, `Bomb`, `Blast`,
  `Fire`, `Danger`, `Warned`, `Kit`), `OfficeBots` thinks for the bots and sends `party.Will`, `OfficePiece` shows
  each cell's furnishing, pillar or fallen slab, `OfficeFx` draws the bombs, flames, paper, warnings and items. The
  camera swings square to the grid there (`PartyCamera.Swing`), so the keys run along its lanes.
- **The server floor's world.** `tools/scene-dark.mjs` lays a rack unit (one baked mesh, `RACK_HEIGHT` tall, a
  `FloorPiece`) on every cell where `Dark.Rack` says so and exports where things are: `FITTINGS` (the nine strip
  lights with an emergency lamp each, at `DarkFx.FitAt`), `EMERGENCY`, `TRIPPED`, `LIFT_INDICATORS`, `LED`. Its lamps
  are dead in play: a `SyntyLamp` with `Circuit` 1 (emergency) or 2 (mains) is lit only by the power
  `SyntyLights.Feed( emergency, mains )` gives, and `SyntyLights.TestCircuit=2` lights the storey for a picture.
- **The arcade.** `Arcade` is the pinball table's rules and physics (balls, flippers, bumpers, pads, the tilt); its layout is
  written once in `tools/arcade-table.mjs` (which writes `ArcadeTable.gs`; run `tools/arcade-art.mjs` after changing
  it). `ArcadeBots` thinks for the bots, `ArcadePiece` moves the table's parts and lights its lamp windows, `ArcadeFx`
  draws the balls, their warnings and the display.
- **The war room's world.** `tools/scene-war.mjs` builds the sand table from `tools/war-table.mjs`'s cover boxes (every
  piece inside its box and as high, each a `WarPiece`: the last salvo throws them apart from the middle outward when
  the storey breaks) on eight by eight plates whose top is the material `war_terrain` at the storey's level, printed by
  `tools/war-art.mjs` (run it after the table's layout changes: the build says so). `tools/war-layout.mjs` has the
  rim (0.35 m high, 0.6 m wide outside the square), the lamps (four spots 12.4 m up, no fitting) and the painted
  sheets. Within 8 m of the square nothing stands above 2.3 m and nothing hangs below the beams 13 m up: the planes'
  air is clear on all four sides.
- **The war room's units.** `tools/scene-war-units.mjs` gives every seat a tank (hull, turret and barrel apart), a jet
  and the wreck of each, all `WarUnit`s (`Seat`, `Part`), and a launcher. `WarUnit` puts each part where `War.Unit` has
  its seat, paints it in the seat's colour with the seat's mark, and plays the change, the wrecks and the idle life;
  `Revelers` is the soldier (hidden while the seat rides), holds the launcher on the right shoulder and draws the rings
  and marks (`Girth`: a tank's ring wide, a plane's wider and thin, on the ground under it). `WarWatch.Threat` reads
  `War.Shot` for what is about to land on a seat (the soldier's panic, the HUD's red flash). For pictures:
  `WarUnit.Test=1` with `Revelers.Show=19` is the parade (every seat as each kind, seats 6 and 7 wrecks), and
  `WarUnit.Test=2` with `Revelers.Show=20` and `Hud.TestWar=true` is `WarDrill`'s made-up round.
- **The beat.** `Beat` is the dance floor's rules: the song's beat counted from the round's seconds, the pattern to
  come (`TileIs`, `Fate`: the beat each tile drops on, comes back by and lights on), who stands where and who falls.
  The floor and the song are written once in `tools/beat-table.mjs` (`BeatTable.gs`); `BeatBots` thinks for the
  bots, `BeatPiece` moves the tiles, the mirror ball and the crowd, `BeatFx` is the light show and the LED wall, whose
  place `tools/beat-layout.mjs` says (`BeatLamps.gs` is written from it by the build). `Beat.TestStage` starts a round
  at a later stage, `BeatBots.TestCalm` keeps the bots from shoving.
- **The skatepark.** `Skate` is the rules and the physics: every seat's `Rider`, what it is doing (`Ride`), its trick,
  combo and score, and the round's events. The park is written once in `tools/skate-table.mjs` (`SkateTable.gs`:
  shapes whose highest is the ground, and rails; run `tools/skate-art.mjs` after moving anything). `SkateBots` skates
  the bots' lines and keeps a ledger of them for the dumps, `SkateUnit` puts the boards under the feet, `SkateFx`
  draws what is in the air and `RampFx` what lies on the ground and the scoreboard (`tools/skate-layout.mjs` says
  where that hangs). Seat 0 can be staged: `Skate.TestShape` / `TestRail` with `TestSpeed`, `TestWishX` / `Z`,
  `TestCrouch`, `TestPop`, `TestFlip` and `TestSpin`.
- **The finale.** Results is played on the street (`Party.Street`, storey 8, y -112). `Party.Finale[k]` holds a seat's
  final rank, the second it lands and whether it is waiting, dropping or landed: those who missed the podium come
  down the shaft first into a heap (`PileAt`), then third, second and the winner (`CrownAt`) onto the podium
  (`PodiumAt`), everything facing `Party.Front()`. The finale ends `FinaleHold` seconds after the crown, or on Space.
  `tools/scene-street.mjs` is the street corner, its podium and heap; `Revelers` plays each rank's row of clips
  (`RV_SCRIPT` in `revelers.glsl`) and `Crowd` the two wings of spectators; `PartyCamera` follows the shot table in
  `FinaleShots.gs` (and says where it looks: `Eye`, `Forward`, `Fov`, `Heading`, `Shot`, `Cut`); `Street` is the
  confetti, fireworks, searchlights, the alarm car and every sound cue; the HUD builds the standings as they land.
  `Party.TestFloor=8` starts there, `Revelers.Show=13` lines the finale's bodies up, `Show=15` loops one clip.
- **Seats.** Seat 0 is the keyboard (WASD / arrows move, relative to the screen; Space acts; T taunts). The rest are
  bots. `State`: Absent, Alive, Down (out of this round), Falling.
- **Who moves the players.** `Party.Mode` is Walk on the roof, Slide in the freezer, Boat in the flood. The core moves
  walkers and sliders (and their shoves and collisions); in Boat mode the flood moves them and writes `At` / `Go` itself.
  Everyone reads `Wish[seat]` (move x, move z, action, taunt): bots' wishes are filled in by the core.
- **Storeys.** A storey's component works only while `party.Floor` is its own. It decides who is out
  (`party.Out( seat )`), pushes (`party.Shove`), stuns, tells the bots where to stay (`party.Bounds`), may end its
  round (`party.Finish()`), and plays its own breaking when `party.Phase == Party.Break`.
- **Sounds.** `Sfx.Flat( Sounds.X, volume, pitch )` and `Sfx.At( Sounds.X, metres, volume, pitch )`. `Sounds.gs` is
  written by `tools/make-sounds.mjs` (ElevenLabs effects and the packs' music, standing in until replaced: the jam
  marks generated audio down). Six sounds belong to each storey; the rest are shared. Loops go through
  `Vol.Loop2D` / `Vol.Loop`, so that the sound desk (`SoundDesk`, F2) hears of them: it lists every sound by name
  and lights the ones being heard, yellow for a one-shot and teal for a loop, with the volume each was sent at.
- **Effects.** Every visual effect has a switch in `SyntyEffects` (F1): `FiguresOff`, `WaterOff`, `IceOff`,
  `ParticlesOff`, `PartyLightsOff`, `ShakeOff`, and the lighting's four.
- **Scene.** `tools/build.mjs` writes `scene.json` and `project.json` (settings go in its template). Each part of the
  game lays out its own entities in `tools/scene-<name>.mjs`, which may export `packs` and `assets` (models to convert)
  and a default function `({ scene, add, place, glow, catalog, level, source, downloads })`.
- **Models.** Synty's, from the packs we own: `tools/synty-assets/all-assets-condensed.md` lists every model,
  `all-assets.json` has their paths. Nothing is modelled by hand while a pack has it.

## Tools

```
node examples/party/tools/build.mjs [--scene-only]             # converts the models, writes scene.json and project.json
node examples/party/tools/make-sounds.mjs                      # synthesises sounds/*.wav, writes Code/Sounds.gs
node examples/party/tools/shot.mjs [--seconds 1] [--set Party.TestFloor=1]   # a picture, headless; starts on a storey (0 roof, 1 freezer, 2 flood, 3 office, 4 the server floor, 5 the arcade, 6 the war room, 7 the skyline, 8 the street)
powershell examples/party/launch.ps1                           # the game in a window
```
