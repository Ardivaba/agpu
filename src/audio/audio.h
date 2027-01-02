/*
 * audio.h — CPU playback of sounds the GPU asked for (miniaudio).
 *
 * The GPU decides everything (what, where, how loud); this module only turns requests into voices.
 * Three ways in:
 *   1. Slot rows (compatible with ../shaders "events": {"buffer","row","slots","unitSize","sounds"}):
 *      12 floats per slot read back from a buffer row, see sg_audio_slots().
 *   2. Event records (SG_EVENT_SOUND from the sg_events ring), see sg_audio_event().
 *   3. A PCM stream (Shadertoy Sound tab, mainSound rendered on the GPU), see sg_audio_stream_push().
 *
 * Positions are listener relative in shader units: x right, y up, z ahead of the camera. unit_size converts
 * shader units to the units of a .sound file's "Distance" (s&box inches), as in ../shaders.
 */
#ifndef SGPU_AUDIO_H
#define SGPU_AUDIO_H

#include <stdint.h>
#include "sgpu.h"

typedef struct sg_audio sg_audio;

typedef struct sg_audio_desc {
    const char*        assets_root;  /* sound paths are resolved against this (and against base_dir) */
    const char*        base_dir;     /* project folder */
    const char* const* sounds;       /* index 0 is "no sound"; entries may be NULL. .sound/.wav/.mp3/.flac/.ogg */
    uint32_t           sound_count;
    uint32_t           slots;        /* slot-row voices (0 = none) */
    float              unit_size;    /* shader units → .sound distance units (default 1) */
    int                no_device;    /* 1 = run without an output device (tests, headless servers) */
    const char*        capture_path; /* non-NULL: no device; sg_audio_update(dt) renders dt of the mix into this WAV
                                        (32-bit float stereo), paced by the game clock: tests of what would be heard */
    uint32_t           voices;       /* GPU-driven voice slots (SG_AUDIO_EVENT_LOOP, SG_AUDIO_SLOT one-shots); 0 = 32 */
    int                preload;      /* 1 = decode every listed sound at create (else each file on its first play) */
    int                no_limiter;   /* 1 = no master limiter on the final mix ("sgpu.audio.limiter": false) */
    /* The spatial renderer (src/audio/spatial.h, README "Spatial renderer"): positional sounds are rendered with
       propagation delay and Doppler, per-band filtering, HRTF, early reflections convolved from the acoustic
       simulation and a late reverb. 0 = the legacy pan + strips + room reverb ("sgpu.audio.acoustics": false). */
    int                acoustics;
    int                asleep;       /* 1: the spatial renderer begins asleep ("acoustics": { "start": "off" }) */
    float              even;         /* metres ("acoustics": { "even" }, 0 = off): beyond about this far the direct sound gives way to the room's answer, so the two together stay as loud as the range says */
    int                hrtf;         /* 1 binaural (default), 0 stereo ("acoustics": { "hrtf": false }, SGPU_AUDIO_HRTF) */
    int                no_doppler;   /* 1 = no Doppler shift ("acoustics": { "doppler": false }) */
    float              ir_seconds;   /* early part convolved per source (0 = 0.15 s; "acoustics": { "irSeconds" }) */
    int                speakers;     /* 6 = 5.1 output (FL FR FC LFE SL SR; "sgpu.audio.speakers": "5.1", SGPU_AUDIO_SPEAKERS=5.1):
                                        the renderer pans and decodes to the five speakers, everything else plays on the
                                        front pair; the capture is then 6 channels. 0 = stereo */
} sg_audio_desc;

/* Master limiter (on unless no_limiter): a linked-stereo look-ahead peak limiter after everything is mixed, before the
   device and the capture. Ceiling -1 dBFS, attack = the look-ahead (the mix is delayed by this many frames, 2 ms),
   release ~100 ms. A mix under the ceiling passes bit-identical (delayed). */
#define SG_AUDIO_LIMITER_CEILING 0.8912509f   /* -1 dBFS */
#define SG_AUDIO_LIMITER_DELAY   96u

/* Event record layout for SG_EVENT_SOUND (sg_event): a = sound index (| voice slot << 20 with SG_AUDIO_SLOT),
   b = SG_AUDIO_* flags | (range / SG_AUDIO_RANGE_UNIT, 16 bits) << SG_AUDIO_RANGE_SHIFT, c = floatBitsToUint(pitch) (0 means 1.0), x,y,z = position
   (listener space unless SG_AUDIO_WORLD), w = volume. A SG_AUDIO_EVENT_LISTENER record sets the listener for
   SG_AUDIO_WORLD sounds: x,y,z = position, a,b,c = floatBitsToUint(forward.xyz) (up is +Y).
   range (position units, 0 = none): a plain audio file (or a .sound without a falloff Distance) is attenuated by
   distance: full within range / 20, then (range / 20) / d, faded out from 0.6 range to range. Positional sounds are
   also a little quieter behind the listener (-3 dB straight behind). */
enum {
    SG_AUDIO_FLAT  = 1u << 0,  /* no position: same in both ears, no attenuation */
    SG_AUDIO_WORLD = 1u << 1,  /* x,y,z is a world position, relative to the last listener event */
    SG_AUDIO_SLOT  = 1u << 2,  /* SG_EVENT_SOUND: a one-shot owned by voice slot a >> 20: it replaces the slot's last
                                  one-shot and SG_AUDIO_EVENT_STOP stops it */
    SG_AUDIO_CHANNEL = 1u << 3, /* SG_EVENT_SOUND: a one-shot on channel a >> 20 (1 .. SG_AUDIO_CHANNELS - 1): it stops
                                  the channel's previous one-shot with a 60 ms fade (a narrator cutting her own line);
                                  channel 0 plays fire-and-forget like a plain one-shot */
};
#define SG_AUDIO_CHANNELS       16u
#define SG_AUDIO_RANGE_SHIFT    8u
#define SG_AUDIO_SLOT_SHIFT     20u
#define SG_AUDIO_SOUND_MASK     0xFFFFFu
#define SG_AUDIO_EVENT_LISTENER 3u
/* A looping voice in slot a >> 20 (sound a & 0xFFFFF; b, c, xyzw as SG_EVENT_SOUND). Send it every tick or frame
   while the loop should sound: it starts on the first record, follows sound, position, volume and pitch, and fades out
   once the records stop (~0.1 s and two updates without one), on volume 0 or on SG_AUDIO_EVENT_STOP. */
#define SG_AUDIO_EVENT_LOOP     4u
/* Stop voice slot a (its loop and its SG_AUDIO_SLOT one-shot), fading over w seconds (0 = 0.05 s). */
#define SG_AUDIO_EVENT_STOP     5u
#define SG_AUDIO_STOP_ALL       0xFFFFFFFFu     /* (as the slot of a stop record: everything) */
/* What stands between a source and the listener is heard, and what the room answers.

   Every positional sound record (SG_EVENT_SOUND, SG_AUDIO_EVENT_LOOP) says how its source reaches the listener: in b's
   bits 4..7 how hidden it is, 0 (in the open) .. 15 (wholly behind something), and in bits 24..27 how much of it comes
   round by a bounce, 0 .. 15 (the share of the ways out from the listener that end where the source can be seen from).
   The GPU traces both as it sends the record (sgpu_gsharp.glsl: sgSoundPathSbox_). The range is in bits 8..23, in
   units of 4 (SG_AUDIO_RANGE_UNIT).

   A hidden sound is quieter and duller. What gets through what hides it: SG_AUDIO_HIDDEN_GAIN of its level through a
   low-pass at SG_AUDIO_HIDDEN_CUT Hz (two one-pole stages), by the square of how hidden it is and by octaves between.
   What comes round by a bounce is quieter too but clear (path_shape in audio.c): a source round a corner or through an
   open door is heard by it, the louder and brighter of the two paths.

   The room answers: the listener's surroundings have a reverb (eight damped combs and four all-passes a side, after
   Schroeder and Moorer), as long and as loud as the room. The GPU sends what its rays out from the listener met
   (SG_AUDIO_EVENT_ROOM: w rays, x of them that met something, y the metres to what they met, summed): the mean of
   those is the room's size, the share that met nothing how open it is, and from them the decay time (Sabine, with
   SG_AUDIO_ROOM_ABSORB for what the surfaces take and all of what leaves), the level and the delay before it. Every
   positional sound sends to it by how well it reaches the room (in sight or round by a bounce) and how far it is:
   near, mostly itself; far, mostly the room. What only gets through a wall is not answered.

   A one-shot is what it was when it began; a voice slot (its loop, re-sent every tick, and its one-shot) is eased to
   each record over ~70 ms and opens again 0.5 s after the last. SG_AUDIO_EVENT_SHAPE tells voice slot a how to sound
   without a sound record. b bit 0 set: where the slot's source is now, for a one-shot of some length whose source or
   listener moves while it plays (a line being said): x,y,z = its position in listener space, hidden and bounce in b
   as in a sound record, w = its volume now (0: as it began). The slot is shaped by them and its one-shot is placed
   again: panned, and levelled by distance with the range it began with; a new volume is eased to, a third of the way
   a record. b = 0: w = a gain, x = a cutoff in Hz (0 or 20000 and up = open), as they are.
   A record for a slot that was not shaped of late, or whose one-shot has only just begun, takes hold at once. */
#define SG_AUDIO_EVENT_SHAPE    6u
#define SG_AUDIO_EVENT_ROOM     7u
/* The spatial renderer while it runs (acoustics.h SG_AUDIO_EVENT_ACOUSTIC_CONTROL, 11): a = 2 puts it to sleep (new sounds
   take the plain path, as with "sgpu.audio.acoustics": false; what sounds in it ends in it), a = 3 wakes it.
   SG_AUDIO_EVENT_EAR: the spatial renderer hears from here instead of from the camera, upright and turned as the camera is:
   a, b, c (float bits) = the ear in listener space, x,y,z = the world's up in listener space. It lapses 0.5 s after the last.
   How loud distance leaves a sound (its range) is counted from the camera all the same, so a mix keeps its balance.
   a = 4: how strong the room is from now on, w = 0 .. 1 as amplitude ("acoustics": { "strength" }), eased.
   (a, b: no other bits: b = 0xFFFFFFFF keeps the quality) */
#define SG_AUDIO_EVENT_CONTROL 11u
#define SG_AUDIO_EVENT_EAR     12u
#define SG_AUDIO_EAR_HOLD      0.5
/* Written back into positional sound records by the GPU acoustics (src/audio/acoustics*, docs/audio-design.md): bit 28
   set = a bits 20..31 hold the acoustic source index (for voice-slot records it equals the slot), bits 29..31 the low
   three bits of that index's generation (incremented on every reassignment). CHANNEL and FLAT records are never
   tagged. Untagged positional records are rendered free-field by the spatial renderer. */
#define SG_AUDIO_ACOUSTIC           (1u << 28)
#define SG_AUDIO_ACOUSTIC_GEN_SHIFT 29u
#define SG_AUDIO_HIDDEN_SHIFT   4u
#define SG_AUDIO_BOUNCE_SHIFT   24u
#define SG_AUDIO_RANGE_UNIT     4.0f
/* A sound file larger than this on disk is not kept decoded: a voice streams it from the disk as it plays (music). */
#define SG_AUDIO_STREAM_BYTES   (2u << 20)
#define SG_AUDIO_HIDDEN_GAIN    0.22f
#define SG_AUDIO_HIDDEN_CUT     750.0f
#define SG_AUDIO_ROOM_ABSORB    0.22f

/* Output device timing, measured in every device callback (the device's own thread). For the real-time budget:
   over80 / over100 count callbacks that took more than 80 % / 100 % of their period; late counts callbacks that began
   more than 1.5 periods after the previous one (the device was kept waiting); overloads are the device's own overload
   notifications (Core Audio kAudioDeviceProcessorOverload). realtime: 2 = time-constraint thread (Core Audio I/O),
   1 = SCHED_FIFO / SCHED_RR, 0 = normal priority. SGPU_AUDIO_BACKEND=null opens miniaudio's null device instead of the
   system's; SGPU_AUDIO_SILENT=1 feeds the device exact zeros (timing on a real device without sound). */
typedef struct sg_audio_device_stats {
    char     backend[32];
    uint64_t callbacks, frames;
    float    period_ms, avg_ms, max_ms;
    uint32_t over80, over100, late, overloads;
    int      realtime;
    float    rt_computation_ms, rt_constraint_ms;
    float    spatial_block_us_avg, spatial_block_us_max;
    uint32_t spatial_sources, spatial_conv_sources, spatial_conv_limit;
} sg_audio_device_stats;
void sg_audio_device_stats_get(sg_audio* audio, sg_audio_device_stats* out);

/* What became of the sounds since the last call (sg_audio_counts_take): the log says it every ten seconds, so that "the
   sound is odd" can be looked at afterwards. */
typedef struct sg_audio_counts {
    uint32_t asked, begun;             /* one-shots: records that came, and that sound */
    uint32_t no_room, taken;           /* not begun, for every voice is louder; ended early, for a louder one took its voice */
    uint32_t cut, pushed;              /* ended early: by the next one on its voice slot or channel; out of its place in the spatial renderer */
    uint32_t simulated, dry;           /* begun with the hall's answer; without it, for who has its place in the simulation still sounds */
    uint32_t no_file;                  /* not begun: no such sound, or its file can't be read */
    uint32_t loops, loops_anew, loops_dropped;   /* loops begun; of these begun over again though they were sounding; faded out because no record came */
    uint32_t voices_most;              /* one-shots sounding at once */
    float    limit_least, limit_share; /* the master limiter: its lowest gain (1 = never at work), and for which share of the time it was at work */
    uint32_t late, over80, over100;    /* the device's callbacks: waited for; over 80 % and over all of their time */
    uint32_t conv_least;               /* the spatial renderer: for how many sources it had time at worst (UINT32_MAX: it didn't run) */
} sg_audio_counts;
void sg_audio_counts_take(sg_audio* audio, sg_audio_counts* out);

/* One one-shot, for whoever looks afterwards (sg_game_sounds_told): how it reached the listener as it began, and what
   became of it. The last SG_AUDIO_NOTES of them are kept. */
#define SG_AUDIO_NOTES 4096u
typedef struct sg_audio_note {
    uint32_t serial;           /* 1, 2, 3 ...: sg_audio_serial right after its record */
    uint8_t  fate, hall;       /* SG_FATE_*, SG_HALL_* (sgpu.h) */
    float    metres, gain, pan;   /* how far away; what its distance left of it; -1 left .. 1 right */
} sg_audio_note;
uint32_t sg_audio_serial(sg_audio* audio);
const sg_audio_note* sg_audio_note_of(sg_audio* audio, uint32_t serial);   /* NULL: too long ago */

/* A sound by itself, for a tool: also while the game stands still, one at a time (another one ends the last). gain 1 =
   as loud as its file with its own volume. sound 0: only end it. */
int sg_audio_preview(sg_audio* audio, uint32_t sound, float gain, float pitch, float pan, float send);

sg_result sg_audio_create(const sg_audio_desc* desc, sg_audio** out);
void      sg_audio_destroy(sg_audio* audio);

void sg_audio_set_volume(sg_audio* audio, float volume);   /* master, 0..1 */
void sg_audio_set_away(sg_audio* audio, int away);         /* another window is in front: unheard, everything goes on */
void sg_audio_set_paused(sg_audio* audio, int paused);
void sg_audio_suspend(sg_audio* audio, int suspended);    /* app in the background: the output device stops / starts */
int  sg_audio_replace(sg_audio* audio, uint32_t sound, const char* path);   /* sgpu.h sg_game_sound_replace; 1: done */
int  sg_audio_variants(sg_audio* audio, uint32_t sound);   /* how many files it has (variants.json, .sound) */
const char* sg_audio_picked(sg_audio* audio);              /* the file that was played last */
void sg_audio_stop_all(sg_audio* audio);                    /* restart/new shader: forget everything */

/* Slot rows: `data` is slots*12 floats: (sound, mode, volume, pitch) (x, y, z, stamp) (cut, fade, mono, -).
   Modes: 0 none, 1 one-shot in the world, 2 flat one-shot, 3 loop in the world, 4 flat loop. A one-shot
   plays when its stamp changes (the first call only learns the stamps). */
void sg_audio_slots(sg_audio* audio, const float* data, uint32_t slots);

/* One event from the GPU event ring (SG_EVENT_SOUND or SG_AUDIO_EVENT_LISTENER). Others are ignored. */
void sg_audio_event(sg_audio* audio, const sg_event* ev);

/* Interleaved stereo float PCM at `sample_rate` appended to the stream voice (Sound tab). */
void sg_audio_stream_push(sg_audio* audio, const float* stereo, uint32_t frames, uint32_t sample_rate);
uint32_t sg_audio_stream_queued(sg_audio* audio);           /* frames queued and not yet played */

/* Independent PCM streams mixed together (each its own ring and voice): 0 = the Shadertoy Sound pass, 1 = the OnAudio
   voices of GPU components (src/components, comp_module.c). The _ex calls take the stream index. */
#define SG_AUDIO_STREAMS 2
#define SG_AUDIO_STREAM_SOUND_PASS 0u
#define SG_AUDIO_STREAM_COMPONENTS 1u
void     sg_audio_stream_push_ex(sg_audio* audio, uint32_t stream, const float* stereo, uint32_t frames, uint32_t sample_rate);
/* A live sound: a sound listed as "live:<name>" in sgpu.events.sounds has no file; whoever makes it pushes its samples
   here (interleaved stereo float, any thread, one writer per name) and voices of it play the latest half second, placed
   like any sound. Process wide, by name (the web module pushes a page's audio as "web"). */
void     sg_audio_live_push(const char* name, const float* stereo, uint32_t frames, uint32_t sample_rate);
uint32_t sg_audio_stream_queued_ex(sg_audio* audio, uint32_t stream);
uint32_t sg_audio_sample_rate(sg_audio* audio);             /* the mix rate (48000) */
/* 1 when something consumes the mix (an output device or a capture): producers may skip rendering otherwise */
int      sg_audio_is_live(sg_audio* audio);

/* Process-wide tap of the final mix (after the limiter), for the video recorder (src/recorder): fn gets every mixed
   block of every sg_audio, interleaved stereo float, on the thread that mixed it (the device's audio thread, or the
   game thread for a --audio-capture). fn NULL clears it; set/clear wait until no call is in flight, so after
   sg_audio_set_tap(NULL, NULL) returns the old user pointer is no longer used. */
typedef void (*sg_audio_tap_fn)(void* user, const float* stereo, uint32_t frames, uint32_t sample_rate);
void sg_audio_set_tap(sg_audio_tap_fn fn, void* user);

/* Call once per frame: scheduled cuts, finished voices. */
void sg_audio_update(sg_audio* audio, double dt);

/* Diagnostics */
uint32_t sg_audio_active_voices(sg_audio* audio);
/* Gain the falloff curve of `sound` gives at `distance` (shader units). For tests. */
float    sg_audio_falloff(sg_audio* audio, uint32_t sound, float distance);
/* Voice slot k: 1 while its loop plays (not fading), and its loop's current volume (sound volume x volume x gain). */
int      sg_audio_voice_looping(sg_audio* audio, uint32_t slot, float* volume);
/* Voice slot k: 1 while its one-shot plays (not stopped), and that one-shot's current volume (as placed and shaped). */
int      sg_audio_voice_shot(sg_audio* audio, uint32_t slot, float* volume);
/* Voice slot k: how loud it reaches the listener now (loop or one-shot, whichever is louder): volume x distance gain x
   its shaping (occlusion) x the master volume, 0 when it is silent or the player is paused. Walls the acoustic
   renderer traces are not in it. */
float    sg_audio_voice_heard(sg_audio* audio, uint32_t slot);
uint32_t sg_audio_voice_count(sg_audio* audio);
/* How loud each sound of the list (internal index) reaches the listener now: the loudest of everything that plays it
   (one-shots, loops, flat or placed), as sg_audio_voice_heard measures. Fills out[0 .. count); returns the list's size. */
uint32_t sg_audio_sounds_heard(sg_audio* audio, float* out, uint32_t count);
/* A sound of the list (internal index) tuned: its volume and pitch as its file has them, times these (1, 1: as made).
   Heard from what plays it next (a loop: from its next record). */
void     sg_audio_tune(sg_audio* audio, uint32_t sound, float volume, float pitch);
/* The limiter's lowest gain so far (1 = never limited; 0 when the limiter is off) */
float    sg_audio_limiter_min_gain(sg_audio* audio);
/* Files kept decoded in memory (each is decoded once, at create with preload or on its first play). */
uint32_t sg_audio_cached_files(sg_audio* audio);
/* How closed the room is that the simulation heard last, 0 (open air: nothing answers) .. 1 (acoustics_module.c; for sg_audio_desc.even) */
void sg_audio_set_closed(sg_audio* a, float closed);
/* how strong the simulated room is, 0 .. 1 as amplitude, at once (1: as simulated; nothing without the spatial renderer) */
void sg_audio_set_room_strength(sg_audio* a, float strength);

/* The volume a one-shot of `sound` would get at listener-space x, y, z with `range` (gain x falloff x front/back). */
float    sg_audio_gain_at(sg_audio* audio, uint32_t sound, float x, float y, float z, float range);

#endif
