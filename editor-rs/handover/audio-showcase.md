# audio-showcase (teammate audio-showcase): handover

The example the developer asked for: "a proper example with proper audio stuff, different materials, different rooms,
different sizes rooms, so that we can fully experience ray traced audio, different sound effects, music". It is
`examples/audio-showcase` (README there: controls, what to listen for, how it is built). Newest facts first.

## State (29 Nov)

- Walkable world from boxes: 13 rooms (closet, tiled bathroom, bedroom, wooden cabin with jukebox and fire,
  hallway, L corridor, 4-floor concrete stairwell, glass atrium in the rain, steel hangar, stone hall with organ and
  bell, road tunnel with a car, courtyard with one echo wall, open field with birds, wind, a drone and thunder),
  12 doors / sliding doors / a window sash, world-space signs, a HUD panel, a guided tour (T, 250 s, captions),
  teleports ([ ]), A/B (R), quality (1-4), material cycling of the room you stand in (M: sound and looks), balls with
  bounce sounds by material, footsteps by floor material, clap / shout / whistle.
- 60 sounds from ElevenLabs (31 prompts in `tools/sounds.json`, `tools/make-sounds.mjs`), git-ignored by the
  example's own `.gitignore`. Music: the jukebox loop is from the sound-effects model (tools/sfx.mjs, 30 s, "1950s jazz
  swing instrumental"), not the music API; nobody has listened to it yet (headless only).
- Verified headless only: 0 validation errors; the tour captured to
  `~/Desktop/A&GPU audio listening/17 audio showcase tour.wav`; an A/B of claps and shouts in the stone hall to
  `17 audio showcase A-B hall.wav` (on, off, on again); screenshots looked at (field, courtyard, corridor, cabin as
  built and as metal, hall, stairwell, bathroom, atrium, hangar).

## Engine changes made for it (contained, all audio)

| where | what |
|---|---|
| `src/audio/acoustics_module.c`, `acoustics.h` | event 11 `SG_AUDIO_EVENT_ACOUSTIC_CONTROL`: live A/B (bypass: every source posted free field: direct gain 1, no openings, no reflections, dry reverb; the simulation keeps running) and live quality presets (`set_quality` re-makes the ray buffers and the readback ring when they grow; one device wait on the key press). Binding 29 (`SG_AcousticsInfo`, vec4[4]) written every frame for GPU# read-backs: T60 per band, on/off, quality, live sources, mean free path; declared only for projects with acoustics on (`ac_project_on`), stubs elsewhere; `.layout` / `.bind` added to the module |
| `src/audio/acoustics_module.c` | an update's stages spread further: frame 0 top level + direct paths, frame 1 the probe grid, frame 2 shortest + opening paths (when the update spans 3+ frames). Worst acoustics frame walking on this scene 8.8 -> ~3 ms (in the closed cabin 5.3 ms, mean 3.6) |
| `shaders/engine/acoustics_probes_common.glsl`, `_probes.comp`, `_tlas.comp`, `_sssp.comp` | toroidal probe slots: when the grid moves with the listener only the cells it brought in (and the layer beside them) are re-tested, not all 8192 probes (that was a 4-6 ms frame every metre walked). SSSP ignores edges that point out of the grid (tested before a move) |
| `src/audio/spatial.c` | a new one-shot no longer borrows results from a voice whose world position was worked out with a listener pose from before a jump (teleport / cut): `wpos_ok`, cleared when `sg_spatial_set_listener` moves more than 2 m. Before: after a teleport a clap in the stone hall borrowed the bathroom fan's paths (through three walls) and was silent. `SGPU_AUDIO_TRACE=1` now also logs which voice a new one borrows from |
| `tools/gsharp/GSharp.Api/Services.cs` | `Acoustics.SetEnabled`, `SetQuality`, `Enabled`, `Quality`, `ReverbTime`, `ReverbTimeBand`, `ActiveSources`, `MeanFreePath` (docs/audio.md "While it plays") |
| `tools/gsharp/GSharp.Api/Component.cs`, `shaders/components/sgpu_components.glsl` | `GameObject.RenderMaterial { set }` -> `sgSetEntityMaterial`: an instance's render material at run time (scene material index) |
| `tools/sfx.mjs` | every `--loop` came out silent (a 3,997-byte Ogg with no audio): ffmpeg 7.1 gives an empty file when one input pad is used twice in the crossfade graph. The file is opened twice now. **examples/animation-playground/sounds/ambience.ogg is one of those silent files**: rerun its make-sounds (cached, free) |

## Known problems, not fixed

- A new one-shot far from every other source (nothing within 4 m) still plays dry until its own results come
  (~0.1-0.2 s): a clap is over by then. The showcase works round it with a near-silent loop at the listener's ears
  (`Showcase.ProbeSlot`, -70 dB) that new one-shots borrow from. Engine fix: let the renderer borrow the listener's own
  response (acoustic slot 64, not posted to spatial.h today) for sources near the listener.
- Right at the ears (0.1-0.4 m) the direct sound is 20-30 dB over the room's answer, so a clap at the face hardly
  shows the room; the showcase plays the player's sounds a metre out.
- The player keeps O / P / N (recorder save, record, restart: src/player/main.c), so a game cannot use them.
- Bare materials ring long: an empty tiled bathroom 4.5 s, bare stone hall 13 s, empty steel hangar 11 s (the tables
  are right; real rooms have furniture). The showcase adds a shower curtain and towels, banners, pews and a runner,
  and an insulated roof.
- Physics costs ~3 ms GPU a frame here for 275 static boxes (broadphase dispatch overhead); `cellSize` 16 helped.
- `sfx.mjs` one-shot trimming empties very quiet takes (drip-3.wav is empty; the drip uses 2 variants).

## How to run

```bash
node examples/audio-showcase/tools/make-scene.mjs      # after changing the world (writes the scene, Layout.gs, project.json materials)
node examples/audio-showcase/tools/make-sounds.mjs     # the sounds (cached)
S="/Users/ardivaba/workspace/agpu/editor-rs/tools/slot perl -e 'alarm 300; exec @ARGV'"
$S build/sgpu-player examples/audio-showcase --headless --frames 15120 --tools .toolchain --input "2:84:1;4:84:0" --audio-capture tour.wav   # the tour (~3 min)
```

Teleport for a screenshot: `--input "10:221:1;12:221:0;..."` presses ] (rooms in Layout order: 0 closet .. 12 field;
the player starts in the field).

## Next

1. Listen to the tour and the A/B on headphones; tune levels (music 0.45, organ 0.3, machine 0.5) and the hall.
2. The engine borrow fix above (listener response), then remove the probe loop.
3. Music API for a proper jukebox track if the sound-effects model's music is not good enough (check its licence for
   games first).
