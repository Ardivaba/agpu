# Audio Showcase

A walkable place built to make the ray traced acoustics audible: rooms of very different sizes, shapes and
materials, connected by doors, corridors, a window and openings, an outdoor courtyard with one echo wall, an open
field and a road tunnel, each with sounds placed where they show something. Everything is boxes and plain materials
(no licensed models), and what a surface looks like is what it is made of for sound.

```
node examples/audio-showcase/tools/make-sounds.mjs     # once: the sounds (ElevenLabs, ~60 files, cached; needs the key in the Keychain)
build/sgpu-player examples/audio-showcase               # walk round
build/sgpu-player examples/audio-showcase --headless --frames 15120 --input "2:84:1;4:84:0" --audio-capture tour.wav   # the guided tour, recorded
```

The sounds are not in the repository (ElevenLabs' terms forbid distributing them on their own): without them the
game runs silently. The prompts are in `tools/sounds.json`; every one asks for a dry, close sound so the room comes
from the engine.

## Controls

| | |
|---|---|
| mouse, W A S D | look, walk |
| Shift / Ctrl / Space | run / crouch / jump |
| F / G / H | clap / shout "hey!" / whistle: the quickest way to hear a room |
| B or left mouse | throw a rubber ball: every bounce sounds by what it hits (carpet thuds, metal rings, glass knocks) |
| E | open / shut the door in front of you (walking into a shut door opens it too) |
| R | the acoustic simulation on / off (A/B): off is free field, everything panned and attenuated by distance only |
| 1 2 3 4 | simulation quality: low, medium (default), high, ultra |
| M | what the room you stand in is made of: as built, concrete, wood, carpet, glass, metal (sound and looks) |
| T | the guided tour (about four minutes; T again stops it where you are) |
| [ ] | jump to the previous / next room |
| Tab | hide the panel |

The player keeps O, P and N for itself (save a recording, record, restart), so the A/B key is R.

The panel shows the room you are in, what it is made of and its size, what to listen for, whether the simulation is
on, the reverberation time the simulation measures where you stand (T60, and per band), the quality, how many sources
it heard in its last update and the frame time. Each room has a sign at its entrance in its material's colour.

## What to listen for

| room | size, material | listen for |
|---|---|---|
| Open field | open air, grass | almost dry: birds in two trees, wind, the drone crossing overhead (Doppler: up in pitch coming, down going), thunder far off now and then |
| Courtyard | gravel, one brick wall 12 m high | clap facing the wall: a single echo comes back 120 ms later, from the wall's side; the fountain; the car passing on the road |
| Road tunnel | 4 x 36 x 4.5 m concrete, asphalt road, open at one end | a long, dense ring; the car rushing through and back (Doppler inside a tube); your steps |
| Stone hall | 24 x 48 x 22 m stone, banners, pews | seconds of reverb (about 6 s at 500 Hz, 3.5 s at 1 kHz, longer in the bass); the organ at the far end, the bell up high every 20 s; shout and listen to it die away |
| L-shaped corridor | concrete | with the cabin door open, the jukebox comes round the corner from the corner, not through the wall; shut it and it goes dull |
| Stairwell | 10 x 6 x 12 m concrete, four floors of stairs | flutter between the walls, the shaft ringing up; climb and clap at each landing |
| Wooden cabin | 6.7 x 8 x 3.4 m logs, stone fireplace | the jukebox and the fire in a warm, woody room; press M and hear the same room in concrete, carpet, glass and metal |
| Hallway | 42 m plaster and floorboards | the jukebox through the cabin wall (muffled, bass) and through its window (brighter): open the window with E |
| Bedroom | carpet, curtains, a bed | dead and intimate: a clap stops at once |
| Closet | 1.7 x 2 m full of clothes | hardly any room at all |
| Tiled bathroom | 3.4 x 4 x 2.6 m tile, a shower curtain, towels | bright, short and ringing; the dripping tap and the extractor fan |
| Glass atrium | 18 x 12 x 8 m glass over marble | rain on the glass roof; hard bright reflections |
| Steel hangar | 32 x 32 x 14 m, steel walls, insulated roof | metallic, boomy; the generator droning; throw a ball |

Walk between them with a door open and shut: sound through a wall loses its highs (each material's sound reduction
per octave), sound through an opening arrives from the opening.

## The tour

T starts a guided walk through every room (`Layout.KeyTime` / `EventTime` in `Code/Layout.gs`): the field, the
courtyard (claps, a shout, thunder), the tunnel, the stone hall (claps, a shout, the bell), the corridor and the
stairwell (a flight up and back), round the corner to the jukebox, into the cabin (an A/B of the simulation, then M
through every material with a clap in each), the hallway, bedroom, closet and bathroom, the atrium in the rain and
the hangar (a shout, two balls). A caption names each room as it is entered. The camera walks; the player's
footsteps follow the floor it walks on.

## How it is built

| | |
|---|---|
| `tools/make-scene.mjs` | the whole world from tables: rooms (interior boxes, a material per surface), openings (holes cut in both walls, a hinged door, sliding door or sash), props, lights, sources, signs, teleport spots and the tour. Writes `scenes/showcase.json`, `Code/Layout.gs` and project.json's acoustic materials |
| `tools/sounds.json`, `tools/make-sounds.mjs` | the sound prompts; generates them with `tools/sfx.mjs` and writes project.json's sound list and `Code/Sfx.gs` |
| `Code/Showcase.gs` | the listener: walking (physics capsule), footsteps by floor material, the player's sounds, A/B, quality, materials, teleports, the tour, the panel and the signs |
| `Code/Door.gs` | doors, sliding doors and the window sash: E, walking into them, the tour; creak and slam |
| `Code/Emitter.gs` | a sound source: a loop in a voice slot or one-shots on a timer, its size / directivity / priority for the simulation, and a back-and-forth drive (drone, car) |
| `Code/Ball.gs` | the balls: bounce sounds by the material of the floor or wall they hit, as it is now |
| `Code/Layout.gs` | generated: room boxes, names, what to listen for, materials, the tour |

**Walls.** Each room lines its own inside with 0.15 m boxes of its own material, and two rooms side by side put
their linings back to back. project.json gives the built-in materials half their sound reduction index (in dB), so a
wall between two rooms stops what one full wall of the material does, while each side reflects as its own surface
(tile on the bathroom side, plaster on the hallway's). Door panels and the window sash are their own materials
(`door`, `pane`) at the full value. The hangar's roof is a project material (`roof`: steel over mineral wool).

**What M does.** Every surface of a room carries a `Surface` component with its material as built. M sets the room's
next material with `Acoustics.SetMaterial` (the simulation hears it the same frame) and `GameObject.RenderMaterial`
(it looks it). Footsteps and the balls follow the change.

**The player's sounds** come from about a metre in front: right at the ears the direct sound is 20-30 dB above the
room's answer and the room is hard to hear. A near-silent loop sits at the listener's ears (`Showcase.ProbeSlot`), so
the simulation always has fresh results for "here": a new one-shot (a clap, a step) starts with them instead of
playing dry until its own results arrive (by which time a clap is over).

## Numbers (M1 Pro, 1280 x 720, quality medium)

* GPU per frame (SGPU_GPU_PROFILE, means): scene 3.4 ms, physics 3.4 ms (280 static boxes), acoustics 1.6 ms walking
  outdoors to 3.6 ms in the closed cabin (every listener ray bouncing ten times; worst frame 5.3 ms), the panel and
  signs 0.5 ms; about 11.7 ms in all with the profiler's timestamps. Runs at 60 fps with headroom.
* Headless tour with the audio capture: 12 ms a frame of wall time (rendering, physics, acoustics and the audio
  rendered synchronously): 252 s of tour in 180 s.
* 374 entities, 31 lights, 12 doors, 2,700 acoustic triangles, 12-24 sources heard at a time (of 64).
