# Hypercube: sound

Recorded-quality sound effects for the nine rooms and the framework, made with ElevenLabs SFX v3. They replace most of
the thin GPU synthesis in `OnAudio`. The GPU still decides everything: what plays, which variation, where, how loud and
at what pitch. Only the waveforms are recorded.

| | |
|---|---|
| Library | `sounds/sfx/<global or room>/<event>_<n>.flac`, plus `<event>_seg<k>.flac` for loops |
| Manifest | `sounds/sfx/manifest.json`: each event's files, category, gain, pitch and volume range, loop flag, duck amount, prompt and loudness |
| Helper | `Code/Sfx.gs` (generated with the library): one constant per event, plus `Sfx.Play2D`, `Sfx.At`, `Sfx.Seg2D` and `Sfx.SegAt` |
| Sound list | `project.json` `sgpu.events.sounds`, a block **after** the narrator's chime and 122 lines (`Sfx.First = Voice.First + Voice.Count`) |
| Tools | `tools/sfx/` (spec, generate, process, emit, audition reel). See "Rebuilding the library" |

## 1. Research

### 1.1 ElevenLabs sound effects (API as of October 2026)

`POST https://api.elevenlabs.io/v1/sound-generation` ([API reference](https://elevenlabs.io/docs/api-reference/text-to-sound-effects/convert))

| Parameter | |
|---|---|
| `text` | The prompt (at most 450 characters) |
| `model_id` | `eleven_text_to_sound_v2` (default) or `eleven_text_to_sound_v3`. v3 is ["cleaner, more natural"](https://elevenlabs.io/blog/sound-effects-v3), follows multi-part prompts better, and has fewer artefacts on chimes, gongs and whistles. **We use v3**; this account has access to it. |
| `duration_seconds` | 0.5 to 30. If omitted, the model guesses from the prompt. |
| `prompt_influence` | 0 to 1 (default 0.3). Higher values follow the prompt more literally; lower values give more variety. We use 0.6 for one-shots and 0.4 for ambiences. |
| `loop` | `true` asks for a seamless loop: the model blends the end into the start. |
| `output_format` (query) | `mp3_*`, `opus_48000_*`, `pcm_*`, `wav_8000`..`wav_48000`. We take `wav_48000` (16-bit stereo) for one-shots. Loops fall back to MP3 when WAV is refused (the docs list WAV for non-looping effects only). |

**Cost:** measured on this account, v3 costs about 5 credits per second requested, far less than the 40 per second the
docs quote. The account is pay-as-you-go with a 10,000-credit monthly cap that can't be extended; it resets on
2026-11-27.

**Prompting** ([capabilities](https://elevenlabs.io/docs/capabilities/sound-effects),
[how to prompt](https://elevenlabs.io/docs/help-center/product/core-capabilities/sound-effects/how-do-i-prompt-for-sound-effects),
[v3 blog](https://elevenlabs.io/blog/sound-effects-v3)):

* **Describe the action and its parts.** Give the action, the material, the setting and the performance ("a fist punches into
  a thick soft rubbery membrane wall: deep elastic wet thump, ..."), not a category ("punch").
* **Use audio vocabulary.** One-shot, impact, whoosh, ambience, drone, loop, braam, glitch. "Professionally recorded"
  and "foley" help.
* **For a sequence, say the order** ("unlocks with a clunk, a pneumatic hiss, then slides open"). Better still, generate
  the parts separately and layer them yourself.
* **Don't rely on counts.** "Hit 4 times" is not followed reliably. We ask for "separate hits with gaps between them"
  and cut the take at its onsets instead.
* **Assets for a game:** we append "isolated sound effect, dry close-miked recording, no music, no voices, no
  background ambience". Positional sounds must be dry, because the room and the distance belong to the mixer.
* **Variations:** one call gives one take, and there is no seed. Make several takes, lower `prompt_influence` for more
  spread, and cut sequence takes into many one-shots. Two 5 s footstep takes gave 10 steps.

### 1.2 AAA game-audio craft, applied here

**Layering** ([wayline](https://www.wayline.io/learn/game-audio/1),
[irpr: weight to impacts](https://sounddesign.irpr.agency/guides/how-to-add-weight-to-impacts/)). A designed hit has
three parts:

* a **transient** (the attack that says *what*);
* a **body** (mass, low end);
* a **tail** (the space, the decay).

Fast attacks and short tails read as responsive. Long tails muddy fast action. A flat hit needs another layer, not
another plugin. In Hypercube the big moments are layered at play time from separate events: the death is `Bodyfall`
(positional) plus `DeathSting` (2D), and a shockwave is `Shockwave` plus `BrickHit`s and `Collapse` from the
simulation. Each prompt describes all three parts of the sound.

**Variation and repetition** ([Unity Random Container](https://docs.unity3d.com/kr/current/Manual/AudioRandomContainer-UI.html),
[Godot AudioStreamRandomizer](https://docs.godotengine.org/en/stable/classes/class_audiostreamrandomizer.html),
[irpr: repetitive audio](https://sounddesign.irpr.agency/solutions/game-audio-repetitive/)):

* Keep a pool of variations per event, and never play the same one twice in a row ("avoid repeating last" / shuffle).
* Jitter the pitch a little: about ±5 % on footsteps hides repetition almost completely. Heavy jitter sounds like
  chipmunks.
* Jitter the volume by ±1-3 dB.
* `Sfx.Pick` hashes the seed and steps on by one if it would repeat the previous seed's pick. The manifest's pitch and
  volume ranges are ±4-15 % and 0-50 %.

**One-shots and loops.** Loops are cut at the seam with an equal-power crossfade (here up to 1 s). The cut is placed
where the material is steady, because a zero crossing alone can't hide a jump in content
([loop technique](https://www.muzines.co.uk/articles/the-art-of-looping/2228?theme=2)).

**Loudness** ([Sony ASWG / Garry Taylor](https://designingsound.org/2012/07/30/video-games-and-loudness-standards-interview-with-sonys-garry-taylor/),
[IESD mix reference levels](https://www.audiogang.org/wp-content/uploads/2015/04/IESD-Mix-Ref-Levels-v03.02.pdf),
[Audiokinetic: mastering](https://audiokinetic.com/en/mastering-a-game-with-wwise-part1)):

* A whole game's mix targets about -24/-23 LUFS integrated on console and -18 LUFS on handhelds (±2 LU), measured
  per ITU-R BS.1770, with true peak at or below -1 dBTP.
* Assets aren't normalised to the mix target. They are levelled per category against a dialogue anchor.
* Our anchor is the narrator, about -18 LUFS integrated (measured from `sounds/voice`).
* One-shots are levelled by their maximum momentary loudness, because integrated loudness is meaningless on a 0.3 s
  hit. Loops are levelled by integrated loudness.
* Every file stays at or below -1 dBTP. Transient-heavy hits stay under their target rather than being limited.

| Category | Target (LUFS) | Duck under the voice | Examples |
|---|---|---|---|
| `impact` | -16 (momentary max) | -6 dB | land hard, punch, bodyfall, bricks, shockwave |
| `stinger` | -17 | -6 dB | arrival, death, respawn, rewind, portal, unfold |
| `creature` | -19 | -6 dB | gulp, scatter, pull |
| `music` | -19 | -4 dB | marimba, glass |
| `mech` | -20 | -6 dB | hatches, sweeper arm |
| `water` | -21 | -6 dB | splashes, wading |
| `ui` | -25 | -2 dB | chimes, typing ticks |
| `foley` | -26 | -3 dB | footsteps, jump, soft landing |
| `drone` (loop) | -27 (integrated) | -6 dB | wings, black hole |
| `amb` (loop) | -30 (integrated) | -6 dB | room tone, torrent, underwater |

**Mix: the voice stays on top.**

* The narrator is the game's dialogue, and dialogue has priority. DICE's HDR audio
  ([Frostbite](https://www.ea.com/frostbite/news/how-hdr-audio-makes-battlefield-bad-company-go-boom)) and Overwatch's
  "play by sound" mix ([GDC 2016](https://pcgamesn.com/overwatch/overwatch-devs-on-creating-a-game-you-can-play-by-sound-and-announcing-dolby-atmos-support))
  both rank sounds by importance and cull or duck the rest.
* Our mixer has no buses, so ducking happens where a sound starts. While she speaks, loud sounds start 6 dB down
  (`Sfx.Duck( Duck )`, the same `1 - 0.5 * Duck` as ROOMS.md) and foley and UI 2 dB down (`Sfx.DuckLight`).
* Loop segments take the current duck at each segment, so a bed dips within one `SegPeriod`.
* **Voices:** the player mixes at most 96 one-shots and steals the oldest. A room that can spawn hundreds of hits (bricks,
  balls) plays only the loudest few per tick (rule of thumb: 4 per tick, 12 at once). `Sfx.At` skips any sound quieter
  than `Sfx.Audible`.

**Spatialisation and attenuation** ([FMOD 3D min/max distance](https://documentation.help/fmod-studio-api/FMOD_ChannelControl_Set3DMinMaxDistance.html)):

* Inverse-distance rolloff: full volume within `Near` (80 in), then `Near / d`, faded to silence by the range (1,600 in
  by default, 0.6-1 × range smoothstep).
* Positional sounds are mono files: the mixer pans them by direction.
* 2D sounds are stereo: the player's own body (his steps, jump and landing are "in his head"), stingers, UI and room
  beds.

### 1.3 The sound identity

The lab is sealed, dark-green glass, with a dry, bored woman behind it. **Nothing in the lab is bright except her
voice.** The palette is the materials:

* glass (thick, low resonances, not tinkly);
* rubber and membrane (wet, elastic);
* hydraulics and servos;
* water, wings, masonry;
* a low electrical hum under everything.

There are no laser zaps and no melodic music in the effects. Horror comes from low end, organic textures and silence.
Positional effects are dry, and each room's reverb is the room's own job (a bed, or OnAudio).

| Room | Identity | Key sounds |
|---|---|---|
| global | sealed glass lab: servos, hiss, soft rubber soles on glass | hatches, steps, body, title hit, the chime |
| 1 Cell | the walls are alive: wet elastic rubber | punch-dent pop, rubbery bonks, the floor's gulp, groaning walls |
| 2 Flood | a mass of water in a concrete box; muffled when under | torrent bed, underwater bed, splashes, the drain |
| 3 Swarm | papery wing murmur that sounds like **rain** (her clue K6: "from underneath they sound like rain") | wing bed, scatter flurry, settle, flybys |
| 4 Rewind | reel-to-reel tape and a heavy machine arm; everything can run backwards | tape spin-up and stop, rewind chatter, arm whoosh, hard ball knocks |
| 5 Shatter | masonry and concussion, heavy low end, long debris tails | shockwave, brick thuds, collapse, debris |
| 6 Infinite | phasey, spatial, uncanny repetition | portal pass, portal hum, the window sting |
| 7 Fractal | crystalline harmonics and vertigo | morphing crystal drone, fall wind, crystal steps, the void drop |
| 8 Instrument | warm wood and glass, musical (her dad's piano tune is paid here) | marimba and glass samples repitched per note, living walls |
| 9 Singularity | sub-bass gravity, everything pitches down; the unfold is the one bright, awed moment | hole drone, pull, horizon hit, unfold, drone, clock flicker |

## 2. The library

### 2.1 Pipeline (`tools/sfx/`)

1. **`spec.mjs`**: the sound list, one entry per event: room, category, prompt, seconds, takes, `slice`/`keep`,
   `loop`, `pos`, pitch and volume ranges, and priority.
2. **`gen.mjs`**: generates the missing takes with ElevenLabs SFX v3 (4 in parallel; it skips takes that exist, and
   `--pri 1` limits to must-haves). The key comes from `ELEVEN_KEY_FILE` and is sent only as `xi-api-key`.
3. **`process.mjs`** (ffmpeg plus a small DSP pass in node):
   * Trims silence: starts 4 ms before -50 dB of peak, ends after the tail falls under -60 dB.
   * Slices sequence takes at their onsets and keeps the strongest hits.
   * Fades: 1.5-2 ms in (keeps the transient), out over 12 % of the length (8-120 ms).
   * Makes loops seamless: equal-power crossfade of the end into the start, up to 1 s.
   * Cuts loop segments.
   * Writes mono for positional sounds and stereo otherwise.
   * Normalises loudness per category (table above), keeps true peak at or below -1 dBTP with a re-check pass, and flags
     clipping and too-short slices.
   * Estimates the base pitch of `music` samples.
   * Writes the manifest.
4. **`emit.mjs`**: writes `Code/Sfx.gs` (the constants and the helper) and `sounds/sfx/project-sounds.txt` (the
   lines to append to project.json).
5. **`reel.mjs`**: the audition reel, every variation with silent gaps, and loops played twice so you can hear the
   seam. It writes `sfx_audition.mp3` and a `.txt` cue list.

### 2.2 Format

* FLAC, 48 kHz, 16-bit: lossless, half the size of WAV, and decoded by the player's miniaudio (dr_flac).
* `.ogg` is **not** supported: there is no stb_vorbis in the build.
* MP3 is avoided for loops because its encoder padding breaks the seam.

### 2.3 Status

| Batch | Date | Content | Credits |
|---|---|---|---|
| 1 | 2026-10-31 | 22 events with 70 variations (112 s), plus segment pools for the 3 loops: all global must-haves, rooms 1-3 | ~890 |
| 2 | 2026-10-31 | 35 events for rooms 4-9 (77 takes, ~257 s generated): see the table below | see below |
| 3 | 2026-10-31 | 38 events: the puzzles (PUZZLES.md) and the priority-2 list (5.4) | see below |

Credits: the account counter (Creator plan) read 5,245 used after batches 2 and 3 together (~470 s generated):
about **11 credits per second** on this plan, not the 5 measured on pay-as-you-go. `gen.mjs --dry` now estimates
with 11.

Every priority-2 sound is generated now, except `wings` take 2 and `scatter` take 3. Those would change the size of a
block already listed in project.json and move later ids, so they are left out on purpose.

Batch 2 added three processing features (spec fields, `tools/sfx/spec.mjs`):

* **`reverse` / `revLen`**: every variation is also written reversed (`<id>_rev<n>`, the `<Name>Rev` constant).
  With `revLen` every reversed take lasts exactly that long and ends on the hit (`Sfx.<Name>RevLen`), so the Rewind
  starts it that long before the playhead reaches the impact.
* **Pitched samples** (`music`): each take is resampled so its fundamental is C (autocorrelation; the strongest
  partial for inharmonic glass, `tune: "peak"`; `octave` pins every variation to one octave). Play note f at pitch
  `f / Sfx.<Name>Hz`.
* **`limit`**: impacts that must carry weight may be peak-limited by up to that many dB (a fast limiter shaves the crack
  and keeps the body); everything else stays unlimited under -1 dBTP. **`split` / `gap`** slice a take into clusters
  (bricks tumbling) instead of single hits.

## 3. Engine support (what A&GPU can play today)

The player's mixer (`src/audio`, miniaudio) plays sounds that the GPU asks for through the event ring.

| Need | Status |
|---|---|
| 2D one-shot with volume and pitch | **yes**: `Sound.Play2D( int id, volume, pitch )` |
| Positional one-shot | **yes**: `Sound.PlayAt( id, worldPos, volume, pitch, range = 1600 )`, heard from the main camera (no listener call). It is panned, -3 dB straight behind, and attenuated by distance: full within range / 20 (80 in. at 1600), then (range / 20) / d, gone at range, the same curve as `Sfx.Falloff`. A `.sound` file's own falloff curve wins. Nothing is sent beyond range. `Sfx.At` can forward to it (keeping its `Audible` cut-off for the voice budget) |
| Variation pools | yes, in GPU# (`Sfx.Pick`). A `.sound` file's `Sounds[]` would also work, but it picks with its own CPU random |

| **Looping voices with GPU-driven volume and pitch** | **yes**: `Sound.Loop( slot, id, worldPos, volume, pitch, range )` and `Sound.Loop2D( slot, id, volume, pitch )`. Call them every tick (or frame) while the loop should sound. The loop starts on the first call and follows sound, position, volume and pitch. It fades out (0.2 s) about 0.1 s after the calls stop, on volume 0, beyond range, or on `Sound.Stop( slot, fade )`. Slots are 0 .. `sgpu.events.voices` - 1 (default 32). The `Sfx.Seg2D`/`SegAt` segment pools are no longer needed: loop the event's full file instead |
| Stopping or fading a playing one-shot | **yes, for slot one-shots**: `Sound.PlayVoice( slot, id, worldPos, ... )` / `PlayVoice2D( slot, id, ... )` play a one-shot owned by a voice slot (it replaces the slot's previous one), and `Sound.Stop( slot, fade )` fades it out. For the narrator, `Sound.Play2D( id, volume, pitch, channel )` (channel 1..15) cuts the channel's previous line with a 60 ms fade. Plain one-shots still play out |
| Volume 0 | one-shots **play at full volume** (`sg_audio_event`: `w > 0 ? w : 1`): callers must skip silent sounds (`Sfx` does). A loop (`Sound.Loop`/`Loop2D`) at volume 0 stops |
| Clipping when the voice lands on loud room audio | **fixed**: a master limiter (-1 dBFS ceiling, 2 ms look-ahead, ~100 ms release) on the final mix, on by default (`sgpu.audio.limiter: false` turns it off) |
| Ducking a sound that's already playing (a bus) | missing: ducking applies at start (a loop's volume follows every call, so loops can duck) |
| Front/back, elevation, occlusion, reverb sends | front/back: -3 dB straight behind (gain only, no filter). Elevation, occlusion and reverb sends are missing |
| Decoded-sound cache | **yes**: each listed file is decoded once, on its first play, and kept decoded (the resource manager holds it). `sgpu.events.preload: true` decodes every listed sound when the game starts, so no play decodes on the main thread |


**Engine support added (October 2026):** voice slots (`SG_AUDIO_EVENT_LOOP` = 4 and `SG_AUDIO_EVENT_STOP` = 5 event
records folded into the mixer's loop voices, `src/audio/audio.h`), world-space one-shots with a range, the decoded-sound
cache and front/back attenuation. GLSL: `sgSoundLoop/Loop2D/InSlot/Stop/Range` (listener space, audio module) and
`sgSoundAtSbox/LoopSbox/VoiceSbox/Voice2D` (s&box world space from the game camera, `sgpu_gsharp.glsl`). Tests:
`tests/audio` (voice slots, range, cache), `tests/onaudio` "loops" and `tests/gsharp` "sounds".

**Loop2D slot registry.** Voice slots are global (0 .. `sgpu.events.voices` - 1, 32 by default here), so every looping
voice (`Sound.Loop`, `Sound.Loop2D`, `Sound.PlayVoice`) takes a slot from this table. The rule: **slots 0-9 are global**
(the shell, the visitor, the narrator), and **room N owns slots 10N .. 10N + 9** (room 3: 30-39). Rooms above 2 need
`sgpu.events.voices` raised to fit (room 9: 99, so 100 voices). Record each slot here before using it.

| Slot | Owner | Loop |
|---|---|---|
| 30 | Swarm (3) | the wing bed, `Sfx.Wings` (volume: the flock's density round the listener × `Bed`, 0.1 while they watch) |
| 31 | Swarm (3) | the stirring choir, `Sfx.WingsChoir` (swells through the Stirring, a breath while they watch) |

**Still open, in priority order:**

1. A bus for ducking sounds that already play (one-shots keep the volume they started with).
2. Occlusion and elevation (a low-pass behind walls, from a GPU ray query), reverb sends per room.

## 4. `Code/Sfx.gs`

```csharp
Sfx.Play2D( Sfx.Arrival, (uint)Number, 0.9f );                                // 2D: stingers, UI, his own body
Sfx.At( Sfx.HatchOpen, (uint)(Number * 6 + f) + Sfx.Tick, Door( f ), Sfx.Duck( Duck ) );   // positional
Sfx.At( Sfx.BrickHit, (uint)i + Sfx.Tick, p, MathF.Min( speed / 600, 1 ), 1, 2000 );       // volume, pitch, range
if ( Time.Now >= BedAt ) { Sfx.Seg2D( Sfx.TorrentSeg, BedK++, 0.8f * Sfx.Duck( Duck ), 1 ); BedAt += Sfx.SegPeriod; }
```

* **An event constant** (`Sfx.Footstep`, `Sfx.HatchOpen`, ...) packs its first sound id, its variation count and its
  pitch and volume jitter.
* **The seed** picks the variation and the jitter. Pass a counter that rises by one per play of that event (a step
  count, `EventCount[k]`, a body index plus `Sfx.Tick`). Consecutive seeds never repeat a variation. `Sfx.Tick` is the
  tick number, for one-offs.
* `At` computes the falloff (full within `Near` = 80 in, `Near / d` beyond, gone at the range, default 1600) and
  sends nothing under `Sfx.Audible`.
* **Loops (interim):** keep a `[State] float BedAt` and an `int BedK`. While the bed should sound and `Time.Now >= BedAt`,
  call `Seg2D`/`SegAt` and add `Sfx.SegPeriod / pitch` to `BedAt`. If `BedAt` is far behind (the room just woke), set it
  to `Time.Now` first. Stop calling and the bed fades out within 0.25 s after its last segment ends.
* `Sfx.Master` (1) scales every recorded sound: the one knob between the SFX and the voice until there is a mix bus.
* `Sfx.Duck( Duck )` on loud sounds and `Sfx.DuckLight( Duck )` on foley and UI. `Duck` is on every `RoomShow` and
  every `Room`.
* The sound ids follow the narrator's block (`Sfx.First = Voice.First + Voice.Count`), so the voice pipeline can change
  its own count. **The voice pipeline must keep the SFX entries after its block when it rewrites the list.**

## 5. Wiring guide

General rules for every room:

* Play from tick code (`OnShowTick`, `OnFixedUpdate`, messages) or `OnShowFrame`, gated on `Awake` (sounds from a
  sleeping room are a bug).
* Rate-limit anything the simulation can fire in bulk (impacts): a token bucket of about 14 sounds a second, 4 at
  once (`[Local] float Budget; Budget = MathF.Min( Budget + Time.Delta * 14, 4 );`, spend 1 per sound). Per tick
  alone is not enough: the Rewind's chaos records up to 180 impacts a second. Pick the hardest hits, and set the
  volume from impact speed.
* Never pass a volume of 0 to `Sound.Play2D` / `Glsl.sgSound`: the player reads 0 as **full** volume. The `Sfx`
  helpers skip anything under `Sfx.Audible`.
* Remove the GPU synthesis that a recorded sound replaces. Keep `OnAudio` only for sound that must follow the
  simulation sample by sample (listed per room). Once `OnAudio` returns nothing for good, delete it: a type without
  `OnAudio` costs nothing.

### 5.1 Global (the lead: `Visitor.gs`, `Room.gs`, `RoomShow.gs`)

| Event | Where | Call | Remove |
|---|---|---|---|
| Footstep | `Visitor.Footsteps`, where `StepAt = Time.Now` | `if ( IsLocal ) Sfx.Play2D( Sfx.Footstep, (uint)StepPhase, (0.5f + 0.5f * StepLoud) * Sfx.DuckLight( duck ) );` (in water: `Sfx.FootstepWade`, not generated yet) | the step thud and scuff in `Visitor.OnAudio` |
| Jump | `Visitor`, the `input.Pressed( "Jump" )` line (grounded) | `if ( IsLocal ) Sfx.Play2D( Sfx.Jump, Sfx.Tick, 0.8f );` | |
| Landing | where `LandAt = Time.Now` | `if ( IsLocal ) Sfx.Play2D( LandHard > 0.55f ? Sfx.LandHard : Sfx.LandSoft, Sfx.Tick, 0.4f + 0.6f * LandHard );` | the land thump in `Visitor.OnAudio` (then `Visitor.OnAudio` is empty: delete it) |
| Swim stroke (not generated yet) | each swim-up impulse, rate-limited to ~0.6 s | `Sfx.Play2D( Sfx.SwimStroke, n++, 0.7f )` | |
| Punch (soft rooms) | `Visitor`, where Attack1 dents the soft wall | `Sfx.At( Sfx.PunchSoft, Sfx.Tick, hitPoint, 1 )`. Room 1's `HolePunch` layers on it (Cell, below) | the boing in `Room.OnAudio` (the `Soft` block) |
| Bang on the wall | Attack2, `room.Provoke()` | `Sfx.At( Sfx.BangGlass, Sfx.Tick, hitPoint, 1 )` | |
| Hatch opens/closes | `Room.OnFixedUpdate`, the `Hatch[f]` loop | `float was = Hatch[f];` before the Approach, then `if ( f != Prev && was <= 0.001f && Hatch[f] > 0.001f ) Sfx.At( Sfx.HatchOpen, (uint)(Number * 6 + f) + Sfx.Tick, Door( f ), Sfx.Duck( Duck ) );` and the same for close (`was >= 0.999f && Hatch[f] < 0.999f`, `Sfx.HatchClose`). `f != Prev`: the shared doorway plays once, from the lower-numbered room. | |
| Death | `Visitor.Kill`, after `DiedAt = Time.Now` | `if ( IsLocal ) Sfx.Play2D( Sfx.DeathSting, Sfx.Tick, 0.9f );` | |
| Ragdoll hits the floor | `WhileDead`, about 0.35 s after `Ragdolled` (or on the first contact if the model reports one) | `Sfx.At( Sfx.Bodyfall, Sfx.Tick, Centre, 1 )` (once per death) | |
| Respawn | `Visitor.Revive`, after `RespawnedAt = Time.Now` | `if ( IsLocal ) Sfx.Play2D( Sfx.Respawn, Sfx.Tick, 0.8f );` | |
| Arrival title | `Room`, `if ( here && !CameraHere ) ArrivedAt = Time.Now;` | `Sfx.Play2D( Sfx.Arrival, (uint)Number, 0.8f * Sfx.Duck( Duck ) );` | |
| Title typing | the title card's letter reveal, one tick per new letter (`since > 0.6f + k * 0.05f`) | `Sfx.Play2D( Sfx.TypeTick, (uint)k, 0.5f )` (not generated yet) | |
| Way-on call | `Room.OnAudio`, the two-note chime from `Door( Next )` | every 2 s while `Occupants > 0`: `Sfx.At( Sfx.WayOn, n++, Door( Next ), 0.6f, 1, 900 )` (not generated yet) | the `chime` block in `Room.OnAudio` |
| Closeness chime | `Narrator.gs`, `Sound.Play2D( Voice.Chime, ... )` | `Sfx.Play2D( Sfx.ChimeClose, n, 0.6f * Volume )`. Replace `sounds/voice/chime.mp3` by ear: audition `chime_close_1..3` first | |
| Room tone and heartbeat | `Room.OnAudio`, the hum and the Cell's beat | keep the GPU hum (it follows `Danger` continuously). Later: `RoomTone` (bed, `Seg2D` at 0.5 × Presence) and `Heartbeat` (one-shot per `Beat`) | the beat, once `Heartbeat` lands |
| Ducking | `Narrator` | nothing new: `Duck` already reaches every `Room` and `RoomShow` | |

### 5.2 Per room (the room agents)

**1 The Cell** (`Cell.gs`, `Room.gs` soft walls)

| Event | Trigger | Call |
|---|---|---|
| Hole punched | `EvA` (a new hole, `room.NextHole` changed) | `Sfx.At( Sfx.HolePunch, (uint)EventCount[EvA], hole, Sfx.Duck( Duck ) )`, layered on the global punch |
| Ball bounce | a ball's contact with a wall or floor (the shell pushes them, `Room.Push`): play when its speed along the normal flips above ~150 in/s | `Sfx.At( Sfx.BallBounce, ballIndex + Sfx.Tick, p, MathF.Min( vn / 700, 1 ) )`, at most 4 per tick |
| The floor ate a ball | `EvD` | `Sfx.At( Sfx.FloorGulp, (uint)EventCount[EvD], hole, 1 )` |
| Walls closing in | `EvC` (Danger past 0.5), and `EvB` bangs | `Sfx.At( Sfx.WallGroan, n, Floor, 0.8f )` (not generated yet) |
| Remove | the `Soft` boing in `Room.OnAudio` (the hole's `Well` boing), once `HolePunch` and `BallBounce` are in | |

**2 The Flood** (`Flood.gs`)

| Event | Trigger | Call |
|---|---|---|
| Torrent | while pouring | `Seg2D( Sfx.TorrentSeg, k, 0.9f * MathF.Sqrt( pour ) * Sfx.Duck( Duck ) * (1 - under), 1 )` |
| Under water | while the camera is under (`Visitor.Breath` rising / eye below the surface) | `Seg2D( Sfx.UnderwaterSeg, k, under * Sfx.Duck( Duck ), 1 )`, crossfaded against the torrent by `under` (0..1) |
| Splash | the splash ring (today `OnAudio` reads it): per new splash, by energy | `Sfx.At( energy > 0.6f ? Sfx.SplashBig : Sfx.Splash, (uint)i, at, energy )`, at most 4 per tick |
| First float / a body falls in | `EvA`, a visitor's or ragdoll's entry speed | `Sfx.At( Sfx.SplashBig, ... )` |
| Bubbles / surfacing / drain | breath going under, breaking the surface, the drain opening | `Sfx.Bubbles`, `Sfx.Surface`, `Sfx.Drain` (not generated yet) |
| Keep on the GPU | the sloshing churn, which follows the water's kinetic energy sample by sample (quieter, as a bed under the torrent) | |
| Remove | the roar (the `Smooth( fr, ... )` filtered noise) and the splash slap/whoosh/bloop | |

**3 The Swarm** (`Swarm.gs`)

| Event | Trigger | Call |
|---|---|---|
| Wing murmur | while awake | `Seg2D( Sfx.WingsSeg, k, density01 * Sfx.Duck( Duck ), 0.9f + 0.2f * speed01 )`. Density and speed come from the flock (`Nearby`/`NearbySpeed`). Volume follows per 2 s segment |
| Keep on the GPU | a quiet close flutter layer driven by `Nearby` sample by sample (the part that must react instantly when they swarm you) | |
| Swarm parts | `EvA` | `Sfx.At( Sfx.Scatter, (uint)EventCount[EvA], visitor.Centre, Sfx.Duck( Duck ) )` |
| Settled round him | `EvB` | `Sfx.Play2D( Sfx.Settle, n, 0.8f )` (not generated yet) |
| Flybys | a creature passing within ~20 in of the camera (sample a few) | `Sfx.At( Sfx.Flyby, i, p, 0.6f )` (not generated yet), at most 2 per tick |

**Rooms 4-9 are wired** (batch 2, in the room files; each room's recorded sound is one `Sounds()`/`Bed()`/`Sound()`
method called from its tick, and its `OnAudio` keeps only what follows the simulation sample by sample).

**4 The Rewind** (`Rewind.gs`, `Sounds()` and `Hit()`)

| Event | Trigger | Sound |
|---|---|---|
| An impact, forwards | each new entry of the event ring (its cursor `WEvNext`), 4 a tick at most | kind 0 `BallHit`, 1 `CrateHit`, 2 shards `CrateHit` at pitch 1.3, 3 `VentBlast`, 4 (the arm hits a visitor) `BrickThud` at 0.75 |
| An impact, backwards | the playhead comes within `RevLen` above the event's time | the `Rev` pool: the reversed take ends exactly as the flash shrinks to nothing |
| R pressed / released / tape out | `Rewinding` changes; `TapeOut` | `RewindStart`, then `RewindLoopSeg` (2 s segments) while rewinding; `RewindStop`; `TapeOut` |
| The arm passing the camera | the bar (both ends sweep) is about to point at him: 0.4 s of turn ahead | `ArmSwing` at the nearest point of the bar, `ArmSwingRev` while rewinding; louder and higher with its speed |
| Kept on the GPU | the arm's motor hum (its phase is the arm's angle, so it whines backwards) | |
| Removed | the impact synthesis and the tape whirr | |

**5 The Shatter** (`Shatter.gs`, `Sounds()`)

| Event | Trigger | Sound |
|---|---|---|
| Shockwave | `BlastAt` (left click) | `Shockwave` (2D: his own blast is felt, not placed) |
| A brick lands | the clack ring (written by the crew): the 4 loudest new clacks a tick; a played clack's loudness is negated | `BrickThud` (loud) or `BrickHit` (a tumbling clatter) |
| The wall comes down | `Collapsing` starts (20+ bricks moving), at most every 3 s | `Collapse` at the blast (or the floor); `Debris` when the bricks stop |
| Kept on the GPU | the rumble, following how many bricks are moving | |
| Removed | the synthesised boom and clacks | |

**6 The Infinite** (`Infinite.gs`, minimal)

| Event | Trigger | Sound |
|---|---|---|
| Portal trip | `EvB`, the local visitor | `Portal` (replaces the noise whoosh) |
| Looked into the window | `EvA` | `WindowSting` |
| Kept on the GPU | the Shepard tone (the room's identity) | |
| Not wired | `PortalHumSeg`, `LampHumSeg` (beds for the portals and the corridor lamps, if the room wants them) | |

**7 The Fractal** (`Fractal.gs`, minimal, `Sounds()`)

| Event | Trigger | Sound |
|---|---|---|
| Fell off | `FellAt` (`EvB`) | `VoidDrop` |
| The drone | while awake | `FractalDroneSeg` under the GPU chord, pitch leaning with the twist; 2D, so quieter from the hatch (`Seen`) |
| Kept on the GPU | the chord, the core hum and the abyss wind (it follows Peril sample by sample) | |
| Not wired | `FallWindSeg`, `CrystalStep` (footsteps on the fractal: the lead's `Visitor` would switch pools) | |

**8 The Instrument** (`Instrument.gs`, `Sound()`: a sampler)

Every strike plays one recorded note tuned to C at the note's pitch (`NoteHz / Sfx.<Name>Hz`, folded into 0.5-2 so a
sample is never stretched further; the pitch class, her dad's flat F included, is exact):

| Kind | Sample |
|---|---|
| Foot | `PianoSoft` (felt) |
| Fist | `Piano` (hammer) |
| Ball on a surface | `Marimba` |
| Two balls (Clack) | `GlassBall` (two octaves up) |
| Kick | `BallHit` (a knock) and `Marimba` |

Loudness by impact, plus up to 30% where the skin is alive (ink). At most 4 notes a tick. The GPU keeps the pad that
swells with Activity. Removed: the per-note synthesis. Not wired: `WallGrow`, `GlassTone`.

**9 The Singularity** (`Singularity.gs`, `Bed()`, `Punch()`, `Unfold()`)

| Event | Trigger | Sound |
|---|---|---|
| The bed | while awake, until 3 s after the unfold | `HoleDroneSeg` under the GPU drone, pitch from the disk's spin; quieter from the hatch |
| A punch on the horizon | `Punch()` | `HorizonHit` at the hit point (the GPU keeps the chord that grows with each asked punch) |
| Taken by the hole | the kill | `Pull` at him |
| Debris swallowed | `EatenAt` | `Pull`, quieter and higher |
| The unfold | `Unfold()` (`EvC`) | `Unfold` (not ducked: the peak) and `ClockFlicker` |
| Kept on the GPU | the drone (the disk's real spin, the Well's depth), the Doppler whoosh of the nearest debris, the knocks, the D major after the unfold | |
| Removed | the synthesised boom, gulp and the unfold's noise rush | |

### 5.3 Mix check (batch 2, headless captures of a scratch copy)

Headless `--audio-capture` runs of each room (F<N>, scripted clicks, R held, walking). The numbers are for the whole
mix, measured from the raw float WAV.

| Room 5, 10 s, two shockwaves | Integrated | Peak |
|---|---|---|
| Everything (voice, GPU audio, SFX) | -14.6 LUFS | +1.2 dBFS |
| SFX muted (`Sfx.Master = 0`) | -15.1 LUFS | +0.9 dBFS |
| Narrator muted | -20.5 LUFS | -2.9 dBFS |

* The voice stays on top: the room's SFX and GPU audio sum to about -20 LUFS, against the narrator's -17 to -19.
* The SFX add about 0.5 LU and 0.3 dB of peak to the full mix.
* The **overs come from the voice plus whatever plays under it**: with every SFX muted the room still peaks at
  +0.9 dBFS. The narrator's lines peak at -1.8 dBFS on their own.
* The other rooms, the same way (narrator muted / with the voice). With the voice, every peak over -1 dBFS fell in
  the first 0.3 s or under a line:

  | Room | Narrator muted: loudness, peak | With the voice: peak |
  |---|---|---|
  | 4 | -21.3 LUFS, -2.1 dBFS (after trimming the Rewind's hit levels) | |
  | 6 | -24.2 LUFS, -2.8 dBFS | +1.4 dBFS (at 0.2 s) |
  | 7 | -19.2 LUFS, -1.6 dBFS | +0.2 dBFS (-0.6 with the SFX muted) |
  | 8 | -22.1 LUFS, -5.1 dBFS | |
  | 9 | -24.2 LUFS, -3.2 dBFS | +0.3 dBFS at 0.1 s (`Sfx.Master` 0.75), then at most -1.0 |

* The first 0.3 s is the debug F-key teleport. Respawn, Arrival, the hatch and a narrator line all fire on one frame.
  The lead's `Visitor.Revive` plays `Sfx.Respawn` on a teleport (`GoTo`) too, not only after a death.
* `Sfx.Master` is now 0.75 (-2.5 dB for every recorded sound, rooms 1-3 included) to keep the voice clearly on top.
* **Recommendation (narrator/engine):** play the voice about 3 dB down (narrator `Volume` 0.7) and raise the bed to
  match, or put a master limiter in the player's mixer. (The player now has one, on by default: see section 3.)

### 5.4 Batch 3: the puzzles (PUZZLES.md) and the priority-2 sounds

Constants in `Code/Sfx.gs`, wired by the owners of the files (the room agents and the lead; the SFX agent doesn't edit
them):

| Owner | Constant | What |
|---|---|---|
| framework | `Solved` | a deep lock release under a rising glass chime (2D, not ducked), in `Solve()` |
| | `Locked` | a steel door rattling in its frame (positional), walking into a locked hatch, at most every 2 s |
| | `SignHumSeg` | the red sign's neon buzz (positional segments at the locked hatch) |
| | `Reset` | a reversed suck that snaps back (2D), `OnReset` |
| | `PerilTell` | a low riser (2D) under a lethal tell, for rooms without their own |
| | `Heartbeat`, `HeartbeatFastSeg`, `RoomToneSeg`, `TypeTick`, `WayOn`, `FootstepWade`, `SwimStroke` | the priority-2 globals (5.1) |
| 1 Cell | `Crush` | a wet membrane slap-crunch (the crush death) |
| | `WallGroan`, `HeartbeatFastSeg` | the walls breathing in; the doubled heartbeat |
| 2 Flood | `Valve`, `ValveThud` | the wheel turning then a clunk; a short heavy thud |
| | `Drain`, `Bubbles`, `Surface` | the drain, air escaping, breaking the surface |
| 3 Swarm | `WingsChoirSeg` | the wing bed swelling into a choir (Stirring and Watching) |
| | `GlassShatter` | the hatch's glass plate bursting into moths (the solve) |
| | `WatchPulse` | a unison wing-thump on each 2 Hz flash |
| | `Settle`, `Flyby` | priority 2 |
| 4 Rewind | `VentHiss` | the vent's 1 s pressure hiss before it fires |
| | `CrateSlam` | the crate slamming the exit shut |
| | `ArmWhineSeg` | the arm's servo whine (positional segments) |
| 5 Shatter | `Crack` | a wall about to fall |
| | `Rumble` | the 1.5 s aftershock warning (2D) |
| | `Debris` | PUZZLES' "Dust" |
| 6 Infinite | `PortalWhoosh` | dropping through the ceiling portal and out upside down |
| | `VoidWindSeg` | the bed under the chasm |
| | `PortalHumSeg`, `LampHumSeg` | batch 2, not wired yet |
| 7 Fractal | `FoldHum` | the riser 1 s before a turn |
| | `StoneGrindSeg` | while the fractal turns |
| | `FallWindSeg`, `CrystalStep` | batch 2, not wired yet |
| 8 Instrument | `HumPad` | June's "mm", tuned to C4 (`HumPadHz`), pitched per note |
| | `Sizzle` | the coral burning under his feet |
| | `WallGrow`, `GlassTone` | batch 2, not wired yet |
| 9 Singularity | `SurgeRise` | the 1.5 s surge warning, peaking as it hits |
| | `SparkThud` | a punch blocked by the debris ring |
| | `ShelterSeg` | the muffled roar behind a slab |

`ValveThud` and `ArmWhine` were asked for by room agents just before a session restart; their takes were already
paid for and are kept.

## 6. Rebuilding the library

```
set ELEVEN_KEY_FILE=<path of the key file>          (never commit or print it)
node examples/hypercube/tools/sfx/gen.mjs --dry         the takes still missing and their cost
node examples/hypercube/tools/sfx/gen.mjs [--pri 1] [--only id,id] [--rooms a,b]
node examples/hypercube/tools/sfx/process.mjs [--only id,id]
node examples/hypercube/tools/sfx/emit.mjs              Code/Sfx.gs and sounds/sfx/project-sounds.txt
node examples/hypercube/tools/sfx/reel.mjs <out.mp3> [room,room | all] [id,id]
```

The raw takes live outside the repo (`SFX_WORK`, default `C:/Users/Shadow/sfxdev/raw`). Only the processed library is
committed. After `emit`, replace the SFX block in project.json (everything after `sounds/voice/G-AUTO.mp3`) with
`sounds/sfx/project-sounds.txt`. `emit` keeps every block already listed in project.json where it is and appends new
events after them, so earlier sound ids never move (it warns if a listed block changed size).
