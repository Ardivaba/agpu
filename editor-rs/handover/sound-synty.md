# sound (Synty audio showcase, examples/audio-town): handover

Job: the place's sound, so it feels alive and every space sounds like itself (the developer: "better scene specific
sounds"). Brief: synty-audio-brief.md. Newest first.

## State

- `examples/audio-town/tools/sounds.json` (77 entries, 138 files) and `tools/make-sounds.mjs`; audio git-ignored
  (`examples/audio-town/.gitignore`: `sounds/`). 22 prompts are byte-identical to audio-showcase's, so they come from
  the sfx cache for free (clap, shout, whistle, balls, wood doors, organ, bell, thunder, fire, machine, birds, car,
  carpet / tile / grass / gravel steps, jukebox jazz).
- make-sounds also **matches groups by impact loudness** (loudest 100 ms, ear-weighted; targets in sounds.json
  `groups`): steps, doors, balls, small hits. RMS alone let crunchy or short sounds jump out.
- `--analyse` writes `sounds/analysis/report.md` (length, RMS, peak, impact, LUFS, LRA per file) and a spectrogram
  PNG per file.
- `"compress": true` (tv, radio) squeezes a loop's range like a small speaker (the TV's gunshots were 20 dB over its dialogue: LRA 24.6 -> 12.8 LU).
- Model: `eleven_text_to_sound_v3` is the newest the API accepts today (sfx.mjs probes v5, v4 first).

## Sound map

From level's layout (examples/audio-town/DESIGN.md). Positions in scene metres (x east, y up, north = -z); slot = the
loop's voice slot: **0-20 placed loops, 21-23 the player** (23 the probe at the ears; no 2D wind bed: the wind is
placed). One-shots have no slot. Vol = Emitter.Volume; range in inches (full level within range/20); radius inches.
Files are levelled per kind (RMS: music -24..-28, machines -30, room tones -34..-42, objects -28..-32; groups matched
by impact), so Volume mostly says how far a sound carries. Pri = simulation priority.

| place | sound | where (m) and why | slot | vol | range | radius | pri | notes |
|---|---|---|---|---|---|---|---|---|
| Diner | Piano | upright against the west wall, ~(-17.3, 1.0, 30), facing east | 0 | 0.45 | 3000 | 20 | 250 | switchable; directivity 0.3; reaches the motel bedroom through its sash window |
| Diner | Murmur | the booths, middle of the room ~(-12.5, 1.2, 27) | 1 | 0.55 | 1400 | 80 | 120 | wide radius: a crowd, not a person |
| Diner | CeilingFan | ceiling over the counter ~(-14, 4.2, 32) | 2 | 0.35 | 600 | 20 | 60 | switchable (Switch) |
| Diner | Glass (3) | the counter ~(-16, 1.1, 33), every 3-8 s | - | 0.5 | 1200 | | | |
| Motel room 1 | Tv | against the wall shared with room 2, 1 m up | 3 | 0.5 | 1500 | 15 | 150 | heard through the wall from room 2 (muffled), bright through room 1's door; compressed (a TV speaker) |
| Motel bathroom | Fan | ceiling | 4 | 0.25 | 900 | | 80 | switchable |
| Motel bathroom | Drip (3) | the sink tap, every 1.5-2.5 s | - | 0.45 | 900 | | | tile: the short bright ring |
| Church | Organ | the west end, high: ~(-23, 3.5, -30) | 5 | 0.3 | 6000 | 60 | 240 | the long tail is the point |
| Church steeple | Bell | the top of the steeple, ~y 14-15 | - | 0.9 | 8000 | | | every 20 s; carries over the town; also the rope |
| Container workshop | Machine | the generator, ~(24, 1.0, -20) | 6 | 0.5 | 3000 | 40 | 200 | Lever + MachineStart / MachineStop |
| Container workshop | Hammer (3) | the anvil ~(12, 1.0, -12): bursts of 3-5 a second apart, then 6-10 s | - | 0.6 | 2400 | | | metal room: boomy ring |
| Container workshop | Weld (2) | the welding bench ~(25, 1.0, -9), every 8-14 s | - | 0.5 | 1600 | | | |
| House parlour | Clock | the north wall ~(12.5, 1.8, 2.3) | 7 | 0.4 | 700 | | 60 | the tick shows a small wooden room |
| House parlour | Kettle | the stove ~(16.3, 1.0, 9.5) | 8 | 0.4 | 900 | | 90 | switchable |
| Greenhouse | Rain | over the glass roof ~(24, 3.4, 6) | 9 | 0.6 | 2200 | 150 | 150 | the sprinkler on the glass |
| Garage | Compressor | the back corner ~(23, 0.6, 38) | 10 | 0.5 | 2400 | 20 | 150 | switchable (Lever) |
| Garage | Music (radio) | the back wall bench ~(23.2, 1.2, 28) | 11 | 0.35 | 1600 | 8 | 180 | switchable; the jukebox jazz |
| Garage | AirTool (2) | the bench / lift ~(20, 1.0, 33), every 6-12 s | - | 0.5 | 2400 | | | |
| Garage | Shutter | each roll-up door (open and close) | - | 0.8 | 3000 | | | |
| Bunker common room | Radio | the shelf ~(12.5, -7.8, -16.5) | 12 | 0.5 | 2500 | 8 | 230 | switchable; THE round-the-corner source for leg B / leg A; directivity 0.3 |
| Bunker corridor | Vent | ceiling grille in leg B ~(7.2, -6.4, 10) | 13 | 0.4 | 900 | 20 | 100 | rings along the concrete |
| Bunker common room | LightBuzz | the flickering tube ~(8, -6.0, -13) | 14 | 0.4 | 500 | | 60 | switchable (Switch) |
| Meadow | CanyonWind | ~(-20, 3, 90) | 15 | 0.5 | 4000 | 200 | 70 | |
| Quarry | CanyonWind | the cliff top ~(-44, 14, -62) | 16 | 0.5 | 4000 | 200 | 70 | |
| Meadow | Birds | the trees ~(-15, 5, 70) and ~(20, 5, 85) (pitch 1.0 / 1.08) | 17, 18 | 0.55 | 3600 | 40 | 90 | |
| Water tower | WaterTower | the tank ~(14, 10, -32) | 19 | 0.5 | 3000 | 60 | 80 | |
| Road | Car | x 0, y 0.7, from z +150 to z -125 and back: Travel (0, 0, -10827) in, Speed 590 in/s (15 m/s) | 20 | 0.8 | 8000 | 40 | 220 | Doppler in the meadow, the street canyon, the tunnel |
| Road tunnel | CaveDrip (3) | water through the vault ~(-1.5, 2.7, -100) and ~(1.8, 2.7, -115), every 2-5 s | - | 0.5 | 1200 | | | |
| Meadow | Dog (2) | a farm far down the road ~(-60, 0.5, 160), every 15-30 s | - | 0.8 | 12000 | | | |
| Sky | Thunder (2) | far north-east ~(250, 300, -150), every 40-70 s | - | 1.0 | 60000 | | | the quarry cliff gives it back |
| Street | PumpHandle (3) / PumpWater | a hand pump by a trough, e.g. ~(-6, 0, 18) by the diner (only if level places one) | - | 0.8 | 2000 | | | interactive |

Not placed (kept in the list, free from the cache): Fire (a stove if level adds one; then it takes slot 7 or 8's
place), Insects (dusk only), Creak (play: a loose board in the diner or parlour, on top of the step).

Player (play wires them): steps by floor (StepWood floors, StepDirt meadow road edge, StepGravel quarry and
greenhouse, StepStone concrete, asphalt and church stone, StepMetal workshop, StepSoft motel carpet, StepTile diner and
bathroom, StepGrass meadow), Land, Clap / Shout / Whistle, Ball* by surface, doors by kind (wood DoorOpen / DoorClose,
DoorMetalOpen / Close the steel ones, DoorSwing not used now (no saloon doors), Shutter the garage), Switch, Lever,
MachineStart / Stop.

**Live sources per area (for perf)**, loops in range plus the busiest one-shots: Main Street ~6-8 (car, birds, wind,
the diner piano and garage radio through openings, bell); diner 3 loops + glass + street bleed ~ 6; motel 3 (tv, fan,
drip) + piano via window ~ 4; church 1 + bell ~ 3; quarry 2 (wind, water tower) + thunder ~ 3; tunnel car + 2 drips ~
3; workshop machine + hammer + weld + water tower ~ 4; parlour 2 + street ~ 4; greenhouse 1 ~ 2; garage 2 + air tool
~ 3-4; bunker 3. 21 loops in all, never more than ~10 in range; one-shots overlap peaks at ~6.

## Living town (the developer: "make the scene way more vibrant instead of relying on manually triggered sounds")

Added 14 sounds (sounds.json end of list; ~1.1k credits): DinerChatter, WindChimes, Flag, RainTin, Fridge, Dribble
(compressed), Rumble (cached mine prompt), Crow (3), Kids (3), ScreenDoor (3), SignCreak (3), Cutlery (3), Truck (the
second car), BellTolls (three tolls 3.2 s apart, built locally from Bell by make-sounds' `"from"` entries: no
generation). project.json `events.voices` 24 -> 40: placed loops use slots 0-20 and 24-35, the player 21-23.

| place | sound | spot (m) | slot | vol | range | timing |
|---|---|---|---|---|---|---|
| diner booths | DinerChatter x2 (pitch 1.0 / 1.04) | (-12,1.2,24), (-12,1.2,32) | 24, 25 | 0.3 / 0.25 | 1200 | loop |
| diner booths | Cutlery (3) | each booth | - | 0.35 | 1000 | 3 + 0..5 s |
| diner counter / boarding kitchen | Fridge | (-15,1,33), (-16.5,1,10) | 26, 27 | 0.3 | 600 | loop |
| boarding hall | Clock | hall wall | 28 | 0.3 | 600 | loop |
| boarding kitchen back door | ScreenDoor (3) | (-17,1.2,8.6) | - | 0.6 | 3000 | 6 + 0..9 s |
| house porch | WindChimes | (9.5,2.4,8) | 29 | 0.45 | 2000 | loop |
| diner sign | SignCreak (3) | (-4,4.6,24) | - | 0.5 | 2000 | 3 + 0..5 s |
| yard behind the boarding house | Dribble + Kids (3) | (-24,0.3,4) | 30 | 0.5 / 0.6 | 2500 / 4000 | loop; kids 8 + 0..12 s |
| yard behind the diner | Dog (2) | (-24,0.5,30) | - | 0.6 | 6000 | 12 + 0..18 s |
| church roof | Crow (3) | (-13,9,-22) | - | 0.7 | 6000 | 8 + 0..12 s |
| steeple | BellTolls | bell | - | 0.9 | 8000 | every 60 s, delay 10 |
| by the water tower | Flag | (16,8,-36) | 31 | 0.5 | 2500 | loop |
| container workshop | Radio | (26,1.2,-9) | 32 | 0.15 | 1500 | loop |
| garage awning | RainTin | (8,4.5,30) | 33 | 0.35 | 1800 | loop |
| bunker corridor | CaveDrip (3) as a pipe drip | (6.25,-6.5,12) | - | 0.4 | 900 | 2 + 0..2 s |
| bunker common room wall | Rumble | (-3,-7.5,-13) | 34 | 0.35 | 2500 | loop |
| road, southbound | Truck | west lane | 35 | 0.8 | 8000 | one-way passes (play) |

Tour beats (play's EXPERIENCE.md) got three more: **CarHero** (the hook car: old V8, throaty exhaust and tyre roar,
-21.7 LUFS, 4 dB over Car; Volume 1.0), **GeneratorCrank** (6.1 s: cranks, coughs, catches, roars up; start the
Machine loop ~4.5 s in), **DoorRattle** (3, door group; use 0.6-0.8 for the tries). 138 files in all.

## Mix captures (29 Nov, first pass)

Headless, `--audio-capture`, ] through every place, clap 4 s in (scratchpad `cap.sh <first> <count> <out>`; 85 ms a
frame with the GPU shared). Bed = integrated LUFS 5-8 s after arrival (the room's own sound, no clap).

| place | bed LUFS | verdict -> change asked of level |
|---|---|---|
| closet / bedroom (room 2) | -46.7 / -44.8 | dead and quiet: right |
| motel bathroom | -31.7 | fan + drip, tile ring on the clap: right |
| room 1 (TV) | -17.1 | far too hot -> TV 0.5 -> 0.18 |
| diner | -15.2 | piano drowns the murmur and glasses -> 0.2; two drivers on slot 0 (Emitter + Switch): drop the Emitter |
| parlour | -28.4 | right |
| greenhouse | -21.1 | rain 0.6 -> 0.3 |
| stair shaft | -39.0 | right (the clap: Mmax -7.9, the shaft rings) |
| bunker corridor / common room | -14.1 / -13.1 | loudest places in town -> radio 0.5 -> 0.12, vent 0.4 -> 0.15, light 0.4 -> 0.2 |
| container workshop | -33.6 | too quiet -> generator 0.5 -> 0.8 |
| garage | -26.2 | right |
| church | -24.7 | right |
| tunnel / quarry / street | -41.8 / -38.9 / -34.4 | quiet beds (wind, drips); fine |
| meadow | -23.0 | the car passing |

Findings sent on: teleport arrival fired Land at up to 0.85 with a 20 Hz thump, the loudest thing in every place (play
fixed it: no Land within 0.6 s of a placement; the Land files are now high-passed at 90 Hz). Engine (to perf): a clap
in the tiled bathroom has a ~180 ms hole after the direct sound before the tail comes in loud; no discrete cliff echo
heard at the quarry teleport spot (maybe not the clap spot).

## Mix captures, pass 2 (living town placed, 29 Nov)

19 places, 8 s each (`cap.sh` + `split.sh` in the scratchpad; copies with spectrograms in
`~/Desktop/A&GPU audio listening/18 audio town/`). Bed LUFS (5-8 s after arrival):

closet -46.4, bathroom -31.3, bedroom -33.8, office (TV) -23.6, hall -38.5, **kitchen -14.3**, diner -25.1,
**parlour -12.5, greenhouse -11.8, bunker stairs -11.1**, corridor -28.9, common room -48.5 (radio off until the
tour), workshop -24.0, **garage -16.5, church -19.2**, tunnel -43.9, quarry -36.5, street -34.3, meadow -36.6.

The hot ones: outdoor one-shots (two dogs, kids, screen door, crows) and the cars driving back and forth every ~13 s
reached into the rooms near street level; the garage's compressor + tin rain; the organ in stone. Trims sent to level
(outdoor one-shots x0.5 and rarer, CarHero only for the hook, background Car / Truck 0.5 with 30-60 s gaps,
compressor 0.25, tin rain 0.2, garage radio 0.25, organ 0.18). One more capture after they land confirms it.

## Next

1. After level applies pass 2's trims: one more `cap.sh 0 7 / 7 6 / 13 6` + `split.sh`; replace the Desktop copies.
2. Engine follow-ups with perf: the late, loud tail after a clap in the tiled bathroom; the quarry cliff echo.
