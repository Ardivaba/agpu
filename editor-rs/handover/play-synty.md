# play: the visitor of examples/audio-town (Synty audio showcase)

Brief: `synty-audio-brief.md`. Teammates: level (scene, places.json), assets, sound (Sfx.gs, sound map), perf.

## What exists (Code/, all mine except Sfx.gs and the generated Places.gs / Route.gs)
- `Town.gs` — the visitor (Player entity, capsule body as audio-showcase): walk / run (Shift, forward only) / crouch
  (Ctrl) / jump (Space, coyote time + jump buffer), step-up and slope following (ground ray, StepHeight 18 in), air
  steering, head bob and sway synced with the footsteps, landing dip spring + Land sound, FOV +5 when running.
  Footsteps by what the ground ray hits: its `Surface` (acoustic material, after M) else the place's floor; loose boards
  (`Surface.Creaky`) creak now and then. F clap / G shout / H whistle (a metre in front), B / left mouse throws a can,
  E acts on the door or switch in front (nearest within its Reach, in front), R acoustics A/B, 1-4 quality, M
  re-finishes a cyclable place (concrete, wood, carpet, glass, metal, as built: Acoustics.SetMaterial + RenderMaterial),
  T tour, [ ] places, Tab hides the HUD, F1 folds the controls. Probe loop at the ears (slot 23, Sfx.Vent at -70 dB),
  wind bed outdoors (2D, slot 22). The visitor keeps voice slots 20-23.
- HUD: place name (in its material's colour), what it's made of + size, what to listen for, acoustics on/off, reverb
  time here (low/high bands), what is underfoot, quality / sources / ms, the last action, controls; "E  play the
  piano" prompt under the crosshair; a dot crosshair; world signs per place (Places.HasSign); tour captions as a
  lower-third card (title + a line, own duration).
- `Door.gs` — hinged / sliding / batwing (swings away from you, shuts itself, wobbles) / roll-up shutter; sounds by
  Creaks (1 wood, 2 steel, 3 batwing, 4 shutter); Middle = doorway centre for aiming / walking in; doors sharing an
  Index move together.
- `Switch.gs` — Kind 0 music loop, 1 light (+LightBuzz), 2 machine (lever, start, spin-up loop, stop), 3 bell, 4 hand
  pump (water on the 3rd stroke), 5 one-shot; switches a scene light (Scene.SetLight), swings a Part.
- `Ball.gs` — cans: bounce sound by the hit body's Surface, else the place's floor / walls.
- `tools/make-play.mjs` — places.json (level) + project.json materials -> Code/Places.gs; tools/tour.mjs -> Code/Route.gs.
  Step kind per acoustic material by name (wood/door/pallet -> wood, metal/roof/container -> metal ...).

## Testing
Scratch test project (boxes: yard, wooden room with door, stairs, piano, pump, cans) built by a script in my
session scratchpad; compiled and walked headless: door opens by walking in, E prompt, wood underfoot, tour captions.

## Recording
perf fixed headless recording audio (mac player renders the mix when recording): `--record-start/--record-stop`
alone gives an mp4 with sound.

## Direction changes (developer, via lead / level)
No UI at all (Town.Labels 0 default: no HUD, signs, captions, prompts, crosshair; Labels 1 brings them back, Tab / F1).
No triggered demo sounds in the tour (no claps / shouts / A/B / M): the walk is the demo. Every door is opened in view
(stop 0.9 m before, open, through the middle, shut 1.4 m beyond; batwings swing back on their own). A living town and
a fun, beat-driven three minutes: examples/audio-town/EXPERIENCE.md (research: peak-end, reward prediction error,
benign violation / rule of three, 3 s hooks; and how each is applied).

## Life and physics components (Code/Life.gs, Code/Prop.gs, Emitter.gs)
- Person {Mood 0 talk,1 drink,2 lean,3 work,4 pray,5 bored; Seed}: idles by clip name (Sidekick / Apocalypse idles
  pack names), base loops + gestures, eased (Inertial). Needs skinned characters with those clips (assets).
- Sway {Axis, Degrees, Period, Phase} gusty swing; Flicker {LightIndex, LightColor, LightRange, LightAt, Min, Max,
  Rate, Style 0 tube / 1 neon}; Drift {Radius, Speed, Tumble}.
- Prop {Acoustic, Kick, KickReach, Push, Delay, PushWhenNear, ShakeOnSwitch, Loudness}: impact sounds by material and
  speed, nudged by the walker (Town.Motion, also in the tour), pushed once by time or when the walker comes near,
  rattled while a switch's machine roars up.
- Emitter Loop 1 / Pause: one-way cars facing their travel (the hook car: CarHero).
- Door Stuck 1: three DoorRattles, then bangs open and bounces (the rule-of-three gag on the bathroom door).
- Switch StartClip / StartDelay: the bunker generator cranks (GeneratorCrank) and its loop + light come up after.

## The tour (tools/tour.mjs -> Code/Route.gs) — first version, superseded by the beat-driven walk (see EXPERIENCE.md)
DESIGN.md's route, ~30 stops: meadow (dry clap), Main Street (flutter), the diner (A/B, then M through concrete, wood,
carpet, glass, steel with a clap each), motel room 2 (dead; window opened onto the street), bathroom, closet, the
church (clap, shout, the bell rope), the quarry cliff echo, the road tunnel, the container workshop (generator off /
on, two cans), the parlour (kettle, window), the greenhouse (rain on glass), the garage, the bunker stairs down the
shaft, the corridor round the corner (radio from the corner), the common room (light off / on), closing caption.
Captions are lower-third cards ("say" events with their own duration). TourWalkSpeed defaults to 2.5 (walks quick,
stops and events keep their time). Tour clock 410 s laid out; ~4 min played.

## Next
The video: 1920x1080, 60 fps, T at frame 2, record from frame 3; check streams, frames.

## The video (29 Nov, 04:22)
`~/Desktop/A&GPU audio town tour.mp4`: 2:41.8, 2560x1440, 60 fps, H.264 at 39.5 Mbps, AAC 48 kHz stereo (mean -25.2 dB,
peak 0 dB). One headless take of the beat-driven walk: `build/sgpu-player examples/audio-town --headless --frames 9720
--width 2560 --height 1440 --input "2:84:1;4:84:0" --record-start 3 --record-stop 9710 --record-kbps 40000
--record-dir DIR` (perf added --record-kbps; headless recordings carry the mix). No UI. ~17 min to render.
Contact sheet (1 frame / 4 s): session scratchpad final-sheet.png.
Known: a few door-stop frames are mostly door/wall (the closet is tiny); the walk passes props / gags only if level's
placements stay on the tour line (tools/tour.mjs comments list each beat).

## Doors fix + re-take (29 Nov, 04:50)
The doors didn't open in the first final: every Door has a kinematic body and the physics writes the body's pose back
over the entity each step, so Door.gs's WorldPosition/Rotation writes were undone. Door.gs now moves a door with a body
through Rigidbody.SetKinematicTarget (entity transform only for doors without a body). Level moved the diner batwing
halves' hinges to the outer jambs. Re-recorded the same way; stills checked at the diner batwings, the boarding-house
door and the church doors (all visibly swing). Desktop file replaced.
