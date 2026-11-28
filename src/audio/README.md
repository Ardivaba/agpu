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
| Voice-slot stop (`SG_AUDIO_EVENT_STOP` = 5) | `sg_audio_event` | `a` slot, `w` fade seconds: stops the slot's loop and its `SG_AUDIO_SLOT` one-shot |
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
