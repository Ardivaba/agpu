# Sound in A&GPU: how it travels

For game authors and the agents that build games: what the engine does with a sound between where it is played and
your ears, what you set, what it costs, and how we measure it. The design underneath (the GPU simulation, the DSP,
the interfaces) is [`audio-design.md`](audio-design.md); the player-side mixer is
[`src/audio/README.md`](../src/audio/README.md).

## In one paragraph

Every positional sound (`Sound.PlayAt`, `Sound.Loop`, `Sound.PlayVoice`) is simulated, live, against the scene's
geometry on the GPU: the **direct path** (what stands between, and how much gets through it per frequency band), the
**paths round obstacles and through openings** (a door, a window, a corridor corner: the sound arrives from the
opening, lower frequencies bending round more), **early reflections** (the first echoes off walls, at their exact
times and directions) and the **reverberation** (how long and how bright the room rings, from what its surfaces are
made of). The result is rendered per source with delay lines (so moving sources get **Doppler** for free), HRTF
**binaural** panning, convolution with the simulated impulse response and a late reverb tail. Nothing is baked: open a
door, move a wall, swap a carpet for concrete, and the next update hears it.

## Setting it up

Nothing, for a game that already plays positional sounds: the simulation is on at quality `"medium"`.

```json
"sgpu": {
  "audio": {
    "acoustics": { "quality": "medium" }
  }
}
```

| key | default | what |
|---|---|---|
| `quality` | `"medium"` | `low` / `medium` / `high` / `ultra`: rays, bounces, sources and update rates (table below) |
| `rays`, `bounces`, `rain`, `sources`, `updateHz`, `irSeconds`, `directSamples`, `range` | from quality | override one number of the preset |
| `probes` | true | false: no paths through openings (direct and reflections only) |
| `hrtf` | true | binaural for headphones; false: plain stereo (`SGPU_AUDIO_HRTF=0/1` overrides it for a run) |
| `doppler` | true | pitch shift of moving sources and listeners |
| `transmission` | true | sound through walls (false: what is hidden is silent unless it comes round) |

| `start` | `"on"` | `"off"`: it begins asleep, until the game says `Acoustics.SetActive( true )` (a setting of the player's) |
| `even` | 0 (off) | metres: the direct sound gives way to the room's answer beyond about this distance, so that both together are as loud as the sound's range says (a mix made without rooms keeps its loudness); in the open nothing gives way |
| `strength` | 1 | how strong the room is, 0 to 1 as amplitude: 0.25 is 12 dB less of echoes and reverb, and what stands in the way of a sound muffles by a quarter of its decibels (nothing counts as more than 60 dB); 0 is the direct sound alone. Place and distance stay. While it plays: `Acoustics.SetStrength( 0.25f )` |
| `bands` | all 1 | 8 numbers from 0 to 1, for 62.5 Hz to 8 kHz: how much of the room each octave keeps (echoes, reverb, openings; never the direct sound). `[0.3, 0.5, 0.8, 1, 1, 1, 0.8, 0.5]` is a room that doesn't boom |
| `scene` | everything | `"marked"`: only entities with an `"acoustic"` key are in the acoustic scene |

`"acoustics": false` turns the simulation off and gives the earlier, cheaper model (a few rays for occlusion and a
room estimate, one shared reverb): the baseline our listening tests compare against.

| quality | rays | bounces | sources simulated | reflections | paths |
|---|---|---|---|---|---|
| low | 1024 | 6 | 32 | 10 Hz | 20 Hz |
| medium | 2048 | 10 | 64 | 15 Hz | 30 Hz |
| high | 4096 | 16 | 64 | 20 Hz | 30 Hz |
| ultra | 8192 | 24 | 64 | 30 Hz | 30 Hz |

More sources than the budget: the loudest (by volume and distance) and highest-priority are simulated every update,
the rest in turn, keeping their last results. Target cost: 64 sources at medium in 2 ms of GPU a frame on an M1 Pro
(measured numbers: "What is measured" below).

## Materials: what surfaces are made of

Sound cares what a wall is made of: how much it absorbs (per octave band, so carpet eats the highs and leaves the
lows), how much it scatters, and how much goes through it. Each surface gets an **acoustic material**, the first of:

1. the entity's own `"acoustic"` key in the scene file (`{ "name": "Floor", "mesh": "box", "acoustic": "carpet" }`);
2. its render material's `"acoustic"` key (`"materials": [{ "name": "floor", "color": [...], "acoustic": "wood" }]`);
3. a keyword in its render material's name, then its mesh's name, then the entity's name: a "Concrete Wall" is
   concrete, "Window_Large" is glass, "Sofa" is fabric;
4. `generic` (a mix of hard and soft, like an average furnished room).

Built in (index = place in this list; `src/audio/acoustics_materials.c` has the numbers and their sources):

| | | | | | |
|---|---|---|---|---|---|
| 0 generic | 1 concrete | 2 brick | 3 stone | 4 plaster | 5 wood |
| 6 glass | 7 metal | 8 carpet | 9 curtain | 10 tile | 11 grass |
| 12 dirt | 13 water | 14 foliage | 15 asphalt | 16 fabric | 17 foam |
| 18 gravel | 19 snow | 20 sand | 21 open | | |

Keywords (case-insensitive, part of a name): concrete/cement, brick, stone/rock/marble/granite/cobble/cliff,
plaster/gypsum/drywall/wallpaper, wood/plank/timber/log/oak/pine/crate/barrel/fence, glass/window/pane,
metal/steel/iron/alumin/tin/copper/pipe, carpet/rug, curtain/drape/velour/banner/tapestry, tile/ceramic/porcelain,
grass/lawn/meadow, dirt/ground/soil/mud/earth/terrain, water/lake/sea/ocean/river/pool,
foliage/leaf/leaves/bush/hedge/tree/shrub/plant/palm, asphalt/road/tarmac,
fabric/cloth/cushion/sofa/couch/bed/mattress/seat/upholster, foam/acoustic_panel, gravel/pebble, snow,
sand/beach/desert/dune.

Your own, in project.json (8 octave bands 62.5 Hz .. 8 kHz, or 3 values low / mid / high):

```json
"sgpu": { "audio": { "materials": {
  "studio_foam": { "absorption": [0.1, 0.3, 0.7], "scattering": 0.6, "transmissionLossDb": [10, 15, 20] },
  "concrete":    { "absorption": [0.01, 0.01, 0.01, 0.02, 0.02, 0.02, 0.03, 0.04] }
} } }
```

A key that is a built-in name replaces that built-in for the project. `absorption`: energy fraction absorbed (0..1);
`scattering`: fraction of the reflected energy sent diffusely (0 mirror, 1 fully diffuse); `transmission` (energy
fraction through the whole wall) or `transmissionLossDb` (its sound reduction index).

**At run time** (curtains drawn, a room filled with furniture, a pond freezing):

```csharp
Acoustics.SetMaterial( Curtains, "curtain" );   // a GameObject property; the name is checked at compile time
Acoustics.SetMaterial( Floor, 5 );               // by index (wood)
Floor.RenderMaterial = 3;                         // and what it looks like: a scene material index (0 "default", then the file's)
```

**While it plays**, for comparisons and settings menus (examples/audio-showcase uses all of them):

```csharp
Acoustics.SetEnabled( false );   // A/B: every positional sound free field (direct, panned, by distance), the simulation keeps running
Acoustics.SetQuality( 2 );       // 0 low .. 3 ultra, as the presets below
float t60 = Acoustics.ReverbTime;              // the simulated reverberation time where the listener is (s, 500 Hz - 1 kHz)
float bass = Acoustics.ReverbTimeBand( 1 );    // per octave band 0..7 (62.5 Hz .. 8 kHz)
bool on = Acoustics.Enabled; int q = Acoustics.Quality; int heard = Acoustics.ActiveSources;
```

**As a player's setting** (Cinderdeep): asleep, nothing is simulated or dispatched, and every new sound takes the plain
path, exactly as with `"acoustics": false`; what already sounds in the renderer ends in it. `SetEnabled( false )` is not
that: it keeps simulating, for comparisons.

```csharp
Acoustics.SetActive( profile.Echoing != 0 );   // as often as you like: only a change does something
Acoustics.SetEar( Hero.WorldPosition );         // every frame: heard from here instead of from the camera
```

`SetEar` is for a camera that looks from afar (from above, over a shoulder): the ear is upright and turned as the camera
is. How loud a sound's `range` leaves it is still counted from the camera, so the mix keeps its balance.

The read-backs come from a small buffer the acoustics module writes every frame (binding 29, only in projects with
acoustics on; elsewhere they read 0).

**In the editor**: select an entity: the inspector's **Acoustic** block shows the material it resolves to and why
("from material 'floor'", "by the entity's name 'Brick Wall'"), and its picker sets the entity's own (Inherit clears
it). Palette / scripts: `entity.acoustic [id] <material | inherit>`.

An entity with `"acousticOnly": true` is heard though it is invisible (`"visible": false`), wherever its component puts it:
the plain box of a wall for a room of a thousand pieces, or for rooms that change while the game runs.

Geometry needs nothing: every rigid mesh in the scene is part of the acoustic scene (simplified to ~15-50 cm, which is
what sound at audible wavelengths resolves), and it follows whatever moves it (physics, components, a door's
kinematic body). Skinned meshes (people) are left out. Glass is a material (it reflects and lets some through), not a
hole.

## Sources

Sources are the sounds you already play. A voice slot (`Sound.Loop`, `Sound.PlayVoice`) is one acoustic source that
keeps its settings; one-shots without a slot (`Sound.PlayAt`) are omnidirectional points at priority 0.

```csharp
protected override void OnStart()
{
	// slot 3: a person talking: a 0.3 m source, cardioid (half the level behind them), important
	Sound.SetSource( 3, radius: 12, directivity: 0.5f, sharpness: 1, simulate: true, priority: 200 );
}
protected override void OnFixedUpdate()
{
	Sound.Orient( 3, WorldRotation );          // which way the voice faces
	Sound.Loop( 3, "speech.wav", WorldPosition );
}
```

| setting | what |
|---|---|
| `radius` (inches) | the source's size: never closer than this, and up close its direction spreads (a waterfall, an engine block) |
| `directivity` 0..1 | 0 the same all round, 0.5 cardioid (voice, loudspeaker), 1 dipole; facing `Sound.Orient` |
| `sharpness` | narrows the pattern (its power, 1..15) |
| `simulate` | false: direct sound only, no reflections or reverb (a radio's music in the world, kept clean) |
| `priority` 0..255 | who keeps the simulation when there are more sources than the budget |

The listener is the game camera (`Camera.Main`).

## What you hear, and how to see it

* **Direct sound**: delayed by distance (343 m/s), 1/r, air absorption (highs fade with distance), through what is in
  the way per band (a wall passes the lows and drops the highs).
* **Openings**: a source behind a wall in the next room is heard through the door, from the door, louder and brighter
  than through the wall; round a corridor corner, from the corner. Closing the door cuts that path in the next update.
* **Reflections**: the first echoes at their exact times and directions (a single wall outdoors gives one clean echo
  from its side), then the reflected energy per band and direction as an impulse response.
* **Reverberation**: a hall rings for seconds, a bedroom hardly at all; materials change both the length and the
  colour (wood keeps the lows, curtains kill the highs).
* **Doppler**: from the changing path lengths, for the direct sound and every path.

**In the editor**, the Scene view's **Acoustics** toggle (`scene.acoustics on`) draws the simulation's view of the
source nearest the selected entity: the direct line (green seen, red hidden), the paths through openings (yellow),
early reflections (blue) and sample rays (grey, brighter = more energy), with the decay per band (EDT, T20) and the
direct-to-reverberant ratio at the source and the room's T60 at the listener.

**Headless**, for agents and tests: `SGPU_AUDIO_REPORT=out.json` writes, per source per update, the direct gains,
paths, EDT/T20 per band, DRR, the strongest arrival and the room's T60; `--audio-capture out.wav` records the mix
(deterministic: two runs give the same file).

## What is measured

`tests/audio-lab/run.py` renders the scenes of [`examples/audio-lab`](../examples/audio-lab) headless with each
system and measures the captures: decay times per octave band by Schroeder backward integration (EDT, T20, T30, ISO
3382-1), direct-to-reverberant ratio and clarity (C50, C80), arrival direction (interaural time difference by
GCC-PHAT and level difference), echo delay and direction, and the Doppler shift of a passing 1 kHz tone against
f·c/(c ∓ v). The same scenes go through Steam Audio (a test-only reference build, never shipped) as the bar to clear.
Results: `tests/audio-lab/out/report.md`; the listening set: a folder per scene with the systems side by side.

(Numbers: see "Measured" below, filled in from the latest run.)

## Measured

First captures, 28 Nov (M1 Pro, quality high, binaural; examples/audio-lab through tests/audio-lab):

| scene | before (`"acoustics": false`) | now | Steam Audio 4.8.1 reference |
|---|---|---|---|
| door: open vs shut | 0 dB (nothing changes) | +36 dB, brighter (centroid 2.4 -> 3.8 kHz); after it shuts the room rings out (~2 s) | +40 dB |
| courtyard echo (wall 30 m left) | none | one echo 166-168 ms after the clap (image source: 166 ms), -27 dB, from the left (ILD +11.6 dB) | |
| flyby, 1 kHz at 25 m/s | 1000 / 1000 Hz | 1079.4 / 932.2 Hz (theory 1078.6 / 932.1) | none (no Doppler) |
| rooms | dry: no reverberation (macOS has no ray query: the old room estimate never ran) | per-room decay and colour from the materials | similar tails (listening set) |
| L corridor (corner ~11 deg right, source 59 deg right) | panned hard right, through the wall | from the corner: ITD 42 us, ~5 deg right, ILD 5 dB (the simulation's opening path: 17.25 m, 11 deg) | |

On macOS the old system was dry, panned and distance-attenuated only. The listening set (old / new / Steam Audio per
scene, loudness-matched) is made with `run.py --listening`.
