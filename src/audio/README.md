# sgpu audio

CPU playback of sounds the GPU asks for, using miniaudio (`third_party/miniaudio`). The GPU decides what
plays, where it is heard from, how loud and at what pitch; this module only turns those requests into voices.

## Inputs

| Source | Call | Format |
|---|---|---|
| Slot rows (compatible with `../shaders` `"events"`) | `sg_audio_slots(a, floats, slots)` | 12 floats per slot: `(sound, mode, volume, pitch) (x, y, z, stamp) (cut, fade, mono, -)` |
| Event ring (`SG_EVENT_SOUND`) | `sg_audio_event(a, &ev)` | `a` sound index, `b` flags (`SG_AUDIO_FLAT`, `SG_AUDIO_WORLD`), `c` = `floatBitsToUint(pitch)`, `xyz` position, `w` volume |
| Listener (`SG_AUDIO_EVENT_LISTENER` = 3) | `sg_audio_event` | `xyz` position, `a,b,c` = `floatBitsToUint(forward)`; used by `SG_AUDIO_WORLD` sounds |
| Voice-slot loop (`SG_AUDIO_EVENT_LOOP` = 4) | `sg_audio_event` | as `SG_EVENT_SOUND`, `a` = sound \| slot << 20: a loop that follows its records and fades out once they stop |
| Voice-slot stop (`SG_AUDIO_EVENT_STOP` = 5) | `sg_audio_event` | `a` slot, `w` fade seconds: stops the slot's loop and its `SG_AUDIO_SLOT` one-shot; slot -1 (`SG_AUDIO_STOP_ALL`): everything that plays, slot or not |
| Sound tab PCM | `sg_audio_stream_push(a, stereo, frames, rate)` (stream 0) | interleaved stereo float |
| GPU components' OnAudio | `sg_audio_stream_push_ex(a, SG_AUDIO_STREAM_COMPONENTS, ...)` | interleaved stereo float, 48 kHz |

Slot modes: 0 none, 1 one-shot in the world, 2 flat one-shot, 3 loop in the world, 4 flat loop. A one-shot plays
when its slot's stamp changes; the first read only learns the stamps. Loops follow their slot's position, volume
and pitch every read. `cut` stops a one-shot after that many seconds, `fade` is the fade-out length, `mono` makes
a new one-shot in the slot stop the previous one.

Positions are listener relative in shader units (x right, y up, z ahead). `unit_size` converts them into the
distance units of a `.sound` file (s&box inches), matching `ShadertoyRenderer.Events.cs` in `../shaders`.

## Voice slots (GPU# `Sound.Loop` / `Loop2D` / `PlayVoice` / `Stop`)

`sgpu.events.voices` slots (default 32), separate from the legacy slot rows. A loop record starts the slot's loop or
follows it (sound, position, volume, pitch); without a record for 0.1 s and two `sg_audio_update` calls it fades out
over 0.2 s (time and calls both: 60 Hz ticks leave 144 fps frames without records, and one long frame must not cut a
loop that is still refreshed). Volume 0 and stop records stop it at once. An `SG_EVENT_SOUND` with `SG_AUDIO_SLOT` is a
one-shot owned by slot `a >> 20`: it replaces the slot's last one, and a stop record fades it out.

`SG_EVENT_SOUND` and loop records carry a range in `b >> 8` (position units, 0 = none): a plain audio file (or a
`.sound` without a falloff `Distance`) is full within range / 20, then (range / 20) / d, faded out from 0.6 range to
range. Every positional sound is also up to 3 dB quieter behind the listener (front/back beyond the stereo pan). The
GPU# wrappers (`sgpu_gsharp.glsl`) put s&box world positions into listener space from the game camera on the GPU.

## What stands between, what comes round, what the room answers

Every positional sound record says how its source reaches the camera, in `b`: bits 4..7 how hidden it is (0..15),
bits 24..27 how much of it comes round by a bounce (0..15); the range is in bits 8..23, in units of 4
(`SG_AUDIO_RANGE_UNIT`). The GPU# sound wrappers trace both as they send the record (`sgSoundPathSbox_` in
`sgpu_gsharp.glsl`):

* **Hidden**: five rays from the camera, to the source and to four points a foot round it; each that ends short of it
  is a fifth. What is met within the source's own shell (4% of the sound's range, 0.6 m to 3 m) or within 0.8 m of the
  camera hides nothing; neither does glass, nor people.
* **Bounce**: six rays out from the camera, at right angles to one another and turned another way every time; from
  where each lands, one more to the source. The share that see it.

`path_shape` (audio.c) makes a gain, a low-pass cutoff and a reverb send of them. What gets through what hides a
source: `SG_AUDIO_HIDDEN_GAIN` (0.22) of its level through `SG_AUDIO_HIDDEN_CUT` (750 Hz) when wholly hidden, the gain
by the square of how hidden, the cutoff by octaves. What comes round: 0.6 × √bounce of its level, at 1.2 kHz to 6 kHz.
The louder and brighter of the two is heard, so a source round a corner or in the next room with the door open is
quieter but clear, and one behind a shut wall is a thud.

**The room.** The six rays also tell what surrounds the listener (`SG_AUDIO_EVENT_ROOM` = 7: `w` rays, `x` how many
met something, `y` the metres to what they met, summed). From some two dozen of them (or what there is after half a
second) the module estimates the room: its size is the mean way to what was met, how open it is the share that met
nothing, and from those a decay time (Sabine: 0.04 × 1.33 × size / what is taken, with `SG_AUDIO_ROOM_ABSORB` 0.22 for
the surfaces and all of what leaves; 0.15 s to 3.5 s), a level (0.5 × the square of what stays in) and a delay before it
(the way to a wall and back, 4 ms to 80 ms). Each estimate moves the room a third of the way. The reverb is one node
on the engine's endpoint: eight damped combs and four all-passes a side (Freeverb's lengths), after a pre-delay.
Every positional sound sends to it by how well it reaches the room (in sight, or round by a bounce) and how far off it
is: 30% within 1.5 m, all of it from 15 m. What only gets through a wall is not answered.

Measured in Palm Island: the kitchen 3.7 m to what is met, nothing open, 0.90 s; the gaming hall 4.6 m, 1.08 s; the
beach 6.7 m and 64% open, 0.61 s at an eighth of the level.

How the three are applied:

* A one-shot nobody owns is what it was when it began: its volume carries the gain, and it plays through one of sixteen
  shared strips, by cutoff (open, 5 kHz, 2 kHz, 800 Hz) and send (none, a third, two thirds, all).
* A voice slot has a strip of its own (two one-pole low-passes in a row, a dry bus and a bus to the reverb; made on
  first need): its loop and its one-shot play through it, the slot eases to each record over ~70 ms and opens again
  0.5 s after the last. A loop is re-sent every tick, so it follows; a one-shot begins as it is (no easing from what
  the slot was).
* `SG_AUDIO_EVENT_SHAPE` (6) with `b` bit 0 says where a slot's source is now (GPU# `Sound.Follow`, GLSL
  `sgSoundFollow`): `xyz` its place in listener space, hidden and bounce in `b` as in a sound record. The slot is
  shaped by them, and its one-shot is placed again: its pan and its level by distance, with the range it began with;
  `w` above zero is its volume now, eased to a third of the way a record (`Sound.Follow` with a volume: a game's
  own mixing, by where the listener looks, say).
  So a line being said grows as the listener walks up to it, turns as they turn, and opens as they come round the
  door. With `b` = 0 the record shapes the slot by hand: `w` a gain, `x` a cutoff, as they are (`Sound.Shape`).

`"sgpu": { "audio": { "occlusion": false } }` in `project.json` turns the tracing off (records then say 0, and the
room is not estimated). `SGPU_AUDIO_TRACE=1` logs every room estimate; `SGPU_AUDIO_REVERB=0` mutes the reverb.

## Spatial renderer (`"sgpu": { "audio": { "acoustics": true | {...} } }`)

`spatial.c` (owner audio-dsp; design shared with the GPU simulation in docs/audio-design.md). With acoustics on, every
positional voice (one-shots, voice-slot loops and one-shots, `Sound.Follow`) plays into one miniaudio node with 96
stereo input buses instead of a pan and a strip: miniaudio still decodes, pitches, loops and fades the voice; the node
renders it. Flat and UI sounds, channels, the Sound pass and OnAudio streams are untouched. `false` or absent keeps
everything above exactly as it was (the A/B baseline); `SGPU_AUDIO_ACOUSTICS=0/1` overrides the project.

Per source (index 0..63 from the simulation, `b` bit 28 and gen in bits 29..31 of the record; 64..95 renderer-local,
free field), in fixed 256-frame blocks at 48 kHz (+256 frames of latency):

* **Propagation delay and Doppler**: a 1.36 s delay line; every path is read at its own fractional delay (4-point
  Lagrange) that follows the path length with an alpha-beta tracker, extrapolated by the length's rate, at emission
  time (d = r / (c + r'), so the pitch c / (c + r') is the moving-source Doppler shift exactly). Jumps (> 100 ms of
  delay) crossfade over a block. `"doppler": false`: the delay only creeps (< 3.5 cents) or jumps.
* **Paths**: the direct one (delay and direction from the freshest sound record, gain from the simulation) and up to
  three through openings (the simulation's length and direction). Each gets a band EQ of 8 octaves (path gain x the
  game's distance falloff x ISO 9613-1 air absorption), applied in the frequency domain with a zero-phase basis
  windowed to +-64 taps (bands below ~350 Hz blur into one another), and an HRTF per ear: SADIE II KEMAR
  (third_party/hrtf, Apache 2.0), minimum phase + onset per ear, bilinear on a 10 x 10 degree grid; near the head each
  ear looks from its own place (parallax) and is nearer or further (level). `"hrtf": false` / `SGPU_AUDIO_HRTF=0`:
  the legacy pan law instead. Filters crossfade over every block (no zipper, no clicks).
* **Early reflections**: the simulation's energy histogram (5 ms bins, 8 bands, order-1 directional moments) becomes an
  order-1 Ambisonic IR of `irSeconds` (default 0.15 s, at most 0.32 s) from a noise bank built once (4 independent
  noises, ideal octave bands, 256-sample segments with rising and falling ramps, kept as spectra): per band a plane-wave
  part along the mean direction and a diffuse part, energies exactly as the histogram says; specular echoes (kind 2)
  are added as band-filtered impulses at their exact times. Built on a worker thread (synchronously for a capture),
  handed over by an atomic pointer, and convolved by two-level partitioned overlap-save: the first 43 ms in partitions of
  256 (FFT 512) every block, the rest in partitions of 1024 (FFT 2048) once a window of four blocks, each source's
  share done in its quarter of the window, a window ahead (the head covers the latency). Each source's input spectra
  are kept in frequency-domain delay lines; the inverse FFTs are shared by all sources. A changed IR crossfades over an
  epoch of 12 blocks (64 ms); the tail switches with it because the next IR is taken a window early.
* **Late reverb**: what lies past the IR goes into one 16-line feedback delay network (Hadamard mixing, each line an
  8-band graphic EQ for its share of the per-band T60 from the simulation; Jot & Chaigne 1991, Valimaki & Liski 2017),
  levelled per band to the sources' late energies (calibrated tail energy), four decorrelated outputs into the order-1
  bus; the simulation's late direction (sh_weight) makes part of it coherent along the mean direction of arrival, the
  rest diffuse (each first-order channel v_c^2 + (1 - |v|^2) / 3 of W's energy), so a room heard through a door has its
  tail from the door.
* The reflections bus is rotated from world to head with the listener's pose, then decoded to the ears by an order-1
  binaural decoder fitted to the same HRTF (least squares below 1.5 kHz, magnitude least squares above), or to stereo
  by two cardioids.
* **5.1** (`"sgpu": { "audio": { "speakers": "5.1" } }`, `SGPU_AUDIO_SPEAKERS=5.1`): the engine and the device run 6
  channels (FL FR FC LFE SL SR); the renderer pans each path between the two loudspeakers round its azimuth (VBAP,
  power-normalised, spread over all five as a source goes overhead) and decodes the order-1 bus AllRAD-style (max-rE onto
  12 virtual loudspeakers, each panned onto the five). Everything else (flat sounds, strips, streams, the legacy room)
  mixes in stereo on the front pair through one upmix node; the limiter is linked over the six, the capture writes six
  channels, the recorder's tap gets an ITU downmix.

**Device and real time.** sg_audio opens the output device itself (miniaudio, the system backend; `SGPU_AUDIO_BACKEND=null`
for miniaudio's null device) and times every callback: `sg_audio_device_stats_get` gives the callbacks over 80 % and
100 % of their period, callbacks that came late, the device's overload notifications (Core Audio), and whether the
callback thread is real-time (Core Audio's I/O thread is time-constraint scheduled). `SGPU_AUDIO_SILENT=1` feeds the
device exact zeros (timing on a real device without a sound). The renderer's only other thread (IR builds) is never
waited for. A new voice on a source does not clear its 1.36 s delay line (a birth marker makes older samples read as
silence), and delay-line positions are resolved in double precision (float positions lose the fraction after 6 min).

Without simulation results a source is free field (direct path only) and sends to the legacy room reverb as before.
Real time: no allocation, lock or wait on the audio thread; parameters cross by triple buffers; under load sources lose
their convolution (lowest priority first) before anything could drop out. `SGPU_AUDIO_IR_DUMP=<dir>` writes every IR
built (4-channel Ambisonic and binaural WAVs). Tests and numbers: `tests/audio-dsp/` (`node run.mjs`, through
`editor-rs/tools/slot`): offline renders with analytic checks (`dsp_test.c`), the renderer through sg_audio and a
capture (`integration_test.c`), and `device_test.c <dir> <seconds>`: 64 simulated sources in real time inside a real
device callback (`SGPU_AUDIO_SILENT=1` on the system device, or `SGPU_AUDIO_BACKEND=null`), every callback timed.

## Channels (GPU# `Sound.Play2D( id, volume, pitch, channel )`)

`SG_EVENT_SOUND` with `SG_AUDIO_CHANNEL` plays on channel `a >> 20` (1 .. `SG_AUDIO_CHANNELS` - 1 = 15): the new
one-shot fades the channel's previous one out over 60 ms. Channel 0 is fire-and-forget. GLSL: `sgSound2DChannel`.

## Master limiter

On by default (`"sgpu": { "audio": { "limiter": false } }` or `sg_audio_desc.no_limiter` turns it off): miniaudio's
engine `onProcess` hook runs a linked-stereo look-ahead peak limiter on every mixed block, after all voices, streams
and OnAudio blocks are summed and before the device or the capture. Ceiling `SG_AUDIO_LIMITER_CEILING` (-1 dBFS),
look-ahead and attack `SG_AUDIO_LIMITER_DELAY` (96 frames, 2 ms: the mix is that much later), release ~100 ms. Each
output frame's gain is the 96-frame mean of a release-smoothed minimum of the gains the frames in the delay line need,
so no output sample exceeds the ceiling, and a mix under it passes bit-identical (only delayed).
`sg_audio_limiter_min_gain` reports the deepest gain reduction so far.

## Decoded sounds

Each listed file is decoded once, on its first play (or all of them at create with `sgpu.events.preload: true`), and
registered with miniaudio's resource manager, which keeps the decoded data while voices come and go
(`sg_audio_cached_files`). A file larger than `SG_AUDIO_STREAM_BYTES` (2 MB on disk: music) is not kept: a voice
streams it from the disk as it plays, looping included.

## Streams

`SG_AUDIO_STREAMS` (2) independent PCM streams, each a ring (2 s) and a voice mixed by miniaudio with the event
voices: 0 = the Shadertoy Sound pass, 1 = the OnAudio voices of GPU components (`src/components/README.md`, "OnAudio").
A stream underrun plays silence and keeps the voice. `sg_audio_stream_queued_ex` tells the producer how much is still
queued, and `sg_audio_sample_rate` gives the mix rate. `sg_audio_is_live` reports whether anything consumes the mix (a
device or a capture); producers skip rendering otherwise (headless servers). The components module reaches the
player through `sg_audio_module_get(game, 1)` (audio_module.c). The module state always exists, and the miniaudio
engine opens at once when the project lists sounds, has a Sound pass or a capture is requested, else on that first call.

## Capture (tests, offline renders)

`sg_audio_desc.capture_path` (from `SGPU_AUDIO_CAPTURE`, set by `sgpu-player --audio-capture out.wav`) runs without a
device. Each `sg_audio_update(dt)` pulls dt × 48000 frames of the whole mix from the engine
(`ma_engine_read_pcm_frames`, the way a device would) and appends them to a 32-bit float stereo WAV. The capture is
paced by the game clock: `--headless --frames N --dt S` gives exactly N × S seconds. miniaudio's sound nodes start one
frame late.

## Sounds

The project lists sounds by index (0 = none). Each entry is either an audio file (`.wav`, `.mp3`, `.flac`) or an
s&box `.sound` definition (JSON: `Volume`, `Pitch`, `Sounds[]`, `SelectionMode`, `DistanceAttenuation`,
`Distance`, `Falloff` curve keys with `in`/`out` slopes, `UI`). `.vsnd` references inside a `.sound` resolve to
the source audio file with the same stem, so shipped games need no Source 2 compiled sound assets.

Paths resolve against `assets_root`, then the project folder.

## Game-layer integration

Per frame, after the async event readback completes: feed slot rows (if the project has an `"events"` spec with a
`buffer`/`row`) to `sg_audio_slots`, every `SG_EVENT_SOUND`/listener record to `sg_audio_event`, then call
`sg_audio_update(dt)`. On `sg_game_reset`/reload call `sg_audio_stop_all`; on pause `sg_audio_set_paused`.

## Tests

`tests/audio/audio_test.c` runs without an output device: falloff curve values against a real `.sound`
file, slot priming/one-shots/loops, events, voice slots (loops refreshed at 60 Hz in 144 fps frames, timeout, stop,
slot one-shots), channels, range and front/back gains, the decoded-sound cache and preload, the stream path, two
streams mixed into a capture (sample exact), and the limiter (two loud one-shots stay under the ceiling; a quiet mix is
bit-identical to the unlimited one). `tests/onaudio/run.mjs` checks captured OnAudio waveforms from the player,
and "loops" the voice slots end to end; `tests/gsharp` "sounds" runs the same through GPU# `Sound.*`.
