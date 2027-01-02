/*
 * audio_module.c — registers the audio module with the game (see src/game/module.h).
 *
 * Sound lists:
 *   "sgpu": { "events": { "sounds": ["a.wav", ...] } }      sgSound(id, ...) plays sounds[id] (0-based)
 *   "events": { "sounds": [null, "x.sound"], "slots", "unitSize", "buffer", "row" }   legacy ../shaders rows:
 *                                                           index 0 means "none", as in ShadertoyRenderer.Events.cs
 *   "sgpu": { "events": { "voices": 32, "preload": false } }  GPU-driven voice slots (sgSoundLoop / sgSoundInSlot /
 *                                                           sgSoundStop, GPU# Sound.Loop / Loop2D / PlayVoice / Stop);
 *                                                           preload: decode every listed sound when the game starts
 *                                                           (else each file once, on its first play; kept decoded)
 *   "sgpu": { "audio": { "occlusion": false } }             what stands between a source and the camera is not heard
 *                                                           (on by default where the project traces: audio.h)
 *   "sgpu": { "audio": { "limiter": false } }               no master limiter on the final mix (on by default: -1 dBFS
 *                                                           look-ahead peak limiter, audio.h SG_AUDIO_LIMITER_*)
 *   "sgpu": { "audio": { "acoustics": true | {...} } }       the spatial renderer (spatial.h; on by default with a sound
 *                                                           list and a scene, false turns it off): HRTF, delay, Doppler,
 *                                                           simulated reflections and late reverb; "hrtf": false (stereo),
 *                                                           "doppler": false, "irSeconds"; SGPU_AUDIO_ACOUSTICS=0/1 and
 *                                                           SGPU_AUDIO_HRTF=0/1 override
 *   "sgpu": { "audio": { "mix": { "door_slide_open": { "volume": 0.8, "pitch": 1.1 } } } }
 *                                                           a sound of the list, by its file name without the extension:
 *                                                           its volume and pitch times these (the editor's Sounds panel)
 *   "sgpu": { "audio": { "speakers": "5.1" } }             6-channel output (FL FR FC LFE SL SR); SGPU_AUDIO_SPEAKERS
 * Without a device (headless context) the module still runs, silently. SGPU_AUDIO_CAPTURE=<file.wav> (sgpu-player
 * --audio-capture) renders the mix into a WAV paced by the game clock instead of playing it.
 * GPU components with OnAudio reach the player through sg_audio_module_get (stream SG_AUDIO_STREAM_COMPONENTS).
 */
#include "audio.h"
#include "game/module.h"

/* the game's audio player, opened on first use when open != 0 (NULL: no audio module state, or it failed) */
sg_audio* sg_audio_module_get(sg_game* game, int open);

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#ifdef _WIN32
#include <windows.h>
#endif

enum { HEARD_MOST = 4096, HEARD_LOOPS = 64 };
typedef struct audio_state {
    sg_audio* audio;
    int       sgpu_list;   /* event ids are 0-based into "sgpu.events.sounds" (shifted by one internally) */
    int       failed;      /* creating the player failed once: don't retry every frame */
    /* what was played (sg_game_sounds_heard): a ring, and where the loops that may still sound stand in it (+ 1) */
    sg_heard heard[HEARD_MOST];
    uint32_t serial[HEARD_MOST];   /* each one's note in the player (sg_audio_note_of); 0: a loop */
    uint32_t heard_count, loop_at[HEARD_LOOPS], loop_slot[HEARD_LOOPS];
    double   clock;
    double   told;         /* when the log was last told what became of the sounds (audio_tell) */
} audio_state;

static const cJSON* obj(const cJSON* o, const char* name)
{
    return o ? cJSON_GetObjectItemCaseSensitive(o, name) : NULL;
}

/* the capture file of this process (sgpu-player --audio-capture sets SGPU_AUDIO_CAPTURE), "" = none */
static const char* capture_path(void)
{
#ifdef _WIN32
    static char buf[1024];   /* the process environment block (the player sets it with SetEnvironmentVariableA) */
    DWORD n = GetEnvironmentVariableA("SGPU_AUDIO_CAPTURE", buf, sizeof buf);
    return n > 0 && n < sizeof buf ? buf : NULL;
#else
    const char* p = getenv("SGPU_AUDIO_CAPTURE");
    return p && p[0] ? p : NULL;
#endif
}

/* the player (miniaudio engine, the sound list) for this game */
static sg_result audio_open(sg_game* game, audio_state* st)
{
    const cJSON* project = sg_game_project(game);
    const cJSON* legacy = obj(project, "events");
    const cJSON* modern = obj(obj(project, "sgpu"), "events");
    const cJSON* legacy_sounds = obj(legacy, "sounds");
    const cJSON* modern_sounds = obj(modern, "sounds");
    int legacy_slots = cJSON_IsNumber(obj(legacy, "slots")) ? obj(legacy, "slots")->valueint : 0;

    /* index 0 = none in both conventions; the modern list is shifted by one */
    const cJSON* list = cJSON_IsArray(modern_sounds) ? modern_sounds : (cJSON_IsArray(legacy_sounds) ? legacy_sounds : NULL);
    st->sgpu_list = cJSON_IsArray(modern_sounds);
    int n = (list ? cJSON_GetArraySize(list) : 0) + (st->sgpu_list ? 1 : 0);
    const char** sounds = (const char**)calloc((size_t)(n > 0 ? n : 1), sizeof(char*));
    if (!sounds) return SG_ERROR;
    int i = st->sgpu_list ? 1 : 0;
    const cJSON* s;
    cJSON_ArrayForEach(s, list) sounds[i++] = cJSON_IsString(s) ? s->valuestring : NULL;

    float unit = 1.0f;
    const cJSON* u = obj(legacy, "unitSize");
    if (!cJSON_IsNumber(u)) u = obj(modern, "unitSize");
    if (cJSON_IsNumber(u)) unit = (float)u->valuedouble;

    sg_context* ctx = sg_game_context(game);
    sg_audio_desc d = {
        .assets_root = sg_game_assets_root(game),
        .base_dir = sg_game_project_dir(game),
        .sounds = sounds,
        .sound_count = (uint32_t)n,
        .slots = (uint32_t)(legacy_slots > 0 ? legacy_slots : 0),
        .unit_size = unit,
        .no_device = (ctx->flags & SG_CONTEXT_HEADLESS) != 0,
        .capture_path = capture_path(),
        .voices = cJSON_IsNumber(obj(modern, "voices")) && obj(modern, "voices")->valueint > 0 ? (uint32_t)obj(modern, "voices")->valueint : 0,
        .preload = cJSON_IsTrue(obj(modern, "preload")),
        .no_limiter = cJSON_IsFalse(obj(obj(obj(project, "sgpu"), "audio"), "limiter")),
    };
    /* "sgpu.audio.acoustics": true | { "hrtf": bool, "doppler": bool, "irSeconds": n, ... } turns the spatial renderer on
       (the rest of the object is the simulation's, src/audio/acoustics*); false or absent keeps the legacy path */
    const cJSON* ac = obj(obj(obj(project, "sgpu"), "audio"), "acoustics");
    /* on by default for a game with a sound list and a scene (what the simulation needs), as the acoustics module
       decides it; "acoustics": false (or SGPU_AUDIO_ACOUSTICS=0) turns both off */
    const cJSON* sg = obj(project, "sgpu");
    const int has_scene = obj(sg, "scene") != NULL || obj(sg, "scenes") != NULL;
    d.acoustics = cJSON_IsFalse(ac) ? 0 : (cJSON_IsTrue(ac) || cJSON_IsObject(ac) || (cJSON_IsArray(modern_sounds) && has_scene));
    d.asleep = cJSON_IsString(obj(ac, "start")) && !strcmp(obj(ac, "start")->valuestring, "off");
    d.even = cJSON_IsNumber(obj(ac, "even")) ? (float)obj(ac, "even")->valuedouble : 0.0f;
    d.hrtf = !cJSON_IsFalse(obj(ac, "hrtf"));
    d.no_doppler = cJSON_IsFalse(obj(ac, "doppler"));
    d.ir_seconds = cJSON_IsNumber(obj(ac, "irSeconds")) ? (float)obj(ac, "irSeconds")->valuedouble : 0.0f;
    const cJSON* spk = obj(obj(obj(project, "sgpu"), "audio"), "speakers");
    d.speakers = cJSON_IsString(spk) && !strcmp(spk->valuestring, "5.1") ? 6 : 0;
    sg_result r = sg_audio_create(&d, &st->audio);
    if (r == SG_OK && cJSON_IsNumber(obj(ac, "strength"))) sg_audio_set_room_strength(st->audio, (float)obj(ac, "strength")->valuedouble);
    /* "sgpu.audio.mix": a sound's volume and pitch, by its file name without the extension */
    const cJSON* mix = obj(obj(obj(project, "sgpu"), "audio"), "mix");
    if (r == SG_OK && cJSON_IsObject(mix)) {
        for (int k = 0; k < n; k++) {
            const char* file = sounds[k];
            if (!file) continue;
            const char* base = file;
            for (const char* c = file; *c; c++) if (*c == '/' || *c == '\\') base = c + 1;
            char name[256];
            size_t len = strcspn(base, ".");
            if (len >= sizeof name) continue;
            memcpy(name, base, len);
            name[len] = 0;
            const cJSON* tune = obj(mix, name);
            if (!cJSON_IsObject(tune)) continue;
            const cJSON* vol = obj(tune, "volume");
            const cJSON* pit = obj(tune, "pitch");
            sg_audio_tune(st->audio, (uint32_t)k, cJSON_IsNumber(vol) ? (float)vol->valuedouble : 1.0f, cJSON_IsNumber(pit) ? (float)pit->valuedouble : 1.0f);
        }
    }
    free(sounds);
    if (r != SG_OK) st->failed = 1;
    return r;
}

/* The state always exists (a few bytes); the player is opened at once when the project lists sounds, has a Sound pass
   or a capture is requested, else on the first sg_audio_module_get (GPU components with OnAudio). */
static sg_result audio_create(sg_game* game, const cJSON* project, void** out)
{
    *out = NULL;
    const cJSON* legacy = obj(project, "events");
    const cJSON* modern = obj(obj(project, "sgpu"), "events");
    int legacy_slots = cJSON_IsNumber(obj(legacy, "slots")) ? obj(legacy, "slots")->valueint : 0;
    /* a Shadertoy Sound pass ("type": "sound") streams PCM through this module too */
    int sound_pass = 0;
    const cJSON* rp;
    cJSON_ArrayForEach(rp, obj(project, "renderpass")) {
        const cJSON* t = obj(rp, "type");
        if (cJSON_IsString(t) && strcmp(t->valuestring, "sound") == 0) sound_pass = 1;
    }
    int eager = cJSON_IsArray(obj(modern, "sounds")) || (cJSON_IsArray(obj(legacy, "sounds")) && legacy_slots > 0) || sound_pass ||
                capture_path() != NULL;

    audio_state* st = (audio_state*)calloc(1, sizeof *st);
    if (!st) return SG_ERROR;
    st->sgpu_list = cJSON_IsArray(obj(modern, "sounds"));
    if (eager) {
        sg_result r = audio_open(game, st);
        if (r != SG_OK) { free(st); return r; }
    }
    *out = st;
    return SG_OK;
}

sg_audio* sg_audio_module_get(sg_game* game, int open)
{
    audio_state* st = (audio_state*)sg_game_module_state(game, "audio");
    if (!st) return NULL;
    if (!st->audio && open && !st->failed) audio_open(game, st);
    return st->audio;
}

/* sgpu.h: how loud each voice slot reaches the listener now (editor tools: which sounds one can hear) */
SG_API uint32_t sg_game_voice_levels(sg_game* game, float* out, uint32_t count)
{
    sg_audio* a = game ? sg_audio_module_get(game, 0) : NULL;
    uint32_t n = sg_audio_voice_count(a);
    for (uint32_t k = 0; out && k < count; k++) out[k] = k < n ? sg_audio_voice_heard(a, k) : 0.0f;
    return n;
}

/* sgpu.h: how loud each sound of the project's list reaches the listener now (by the game's own sound ids) */
SG_API uint32_t sg_game_sound_levels(sg_game* game, float* out, uint32_t count)
{
    audio_state* st = game ? (audio_state*)sg_game_module_state(game, "audio") : NULL;
    sg_audio* a = st ? st->audio : NULL;
    const uint32_t shift = st && st->sgpu_list ? 1u : 0u;     /* sgpu.events.sounds: id k is internal k + 1 */
    float buf[1024];
    uint32_t n = sg_audio_sounds_heard(a, buf, 1024);
    uint32_t listed = n > shift ? n - shift : 0;
    for (uint32_t k = 0; out && k < count; k++) out[k] = k < listed && k + shift < 1024 ? buf[k + shift] : 0.0f;
    return listed;
}

/* sgpu.h: a sound of the list (by the game's id) tuned while the game runs */
SG_API void sg_game_sound_tune(sg_game* game, uint32_t sound, float volume, float pitch)
{
    audio_state* st = game ? (audio_state*)sg_game_module_state(game, "audio") : NULL;
    if (st && st->audio) sg_audio_tune(st->audio, sound + (st->sgpu_list ? 1u : 0u), volume, pitch);
}

SG_API void sg_game_sound_away(sg_game* game, int32_t away)
{
    audio_state* st = game ? (audio_state*)sg_game_module_state(game, "audio") : NULL;
    if (st && st->audio) sg_audio_set_away(st->audio, away);
}

static void audio_destroy(sg_game* game, void* state)
{
    (void)game;
    audio_state* st = (audio_state*)state;
    if (!st) return;
    sg_audio_destroy(st->audio);
    free(st);
}

static void audio_reset(sg_game* game, void* state, VkCommandBuffer cmd)
{
    (void)game; (void)cmd;
    audio_state* st = (audio_state*)state;
    if (st && st->audio) sg_audio_stop_all(st->audio);
}

/* what was played, for sg_game_sounds_heard */
static void heard_add(audio_state* st, const sg_event* e)
{
    int loop = e->type == SG_AUDIO_EVENT_LOOP;
    if (loop && !(e->w > 0)) return;
    uint32_t sound = e->a & SG_AUDIO_SOUND_MASK, slot = e->a >> 20;
    if (loop) {   /* sent every tick or frame: the same stretch goes on */
        for (uint32_t k = 0; k < HEARD_LOOPS; k++) {
            uint32_t at = st->loop_at[k];
            if (!at || at + HEARD_MOST <= st->heard_count) continue;
            sg_heard* h = &st->heard[(at - 1) % HEARD_MOST];
            if (h->sound == sound && st->loop_slot[k] == slot && st->clock - h->to < 0.5) {
                h->to = st->clock;
                if (e->w > h->volume) h->volume = e->w;
                return;
            }
        }
    }
    sg_heard h = { .sound = sound, .flags = (loop ? 1u : 0u) | (e->b & SG_AUDIO_FLAT ? 2u : 0u), .from = st->clock, .to = st->clock, .volume = e->w > 0 ? e->w : 1.0f, .pitch = 1.0f };
    if (e->c) memcpy(&h.pitch, &e->c, 4);
    st->serial[st->heard_count % HEARD_MOST] = 0;
    st->heard[st->heard_count++ % HEARD_MOST] = h;
    if (loop) {   /* the place of the stretch that ended longest ago */
        uint32_t oldest = 0;
        for (uint32_t k = 1; k < HEARD_LOOPS; k++) if (st->loop_at[k] < st->loop_at[oldest]) oldest = k;
        st->loop_at[oldest] = st->heard_count;
        st->loop_slot[oldest] = slot;
    }
}

SG_API uint32_t sg_game_sounds_heard(sg_game* game, double seconds, sg_heard* out, uint32_t max, double* now)
{
    audio_state* st = game ? (audio_state*)sg_game_module_state(game, "audio") : NULL;
    if (now) *now = st ? st->clock : 0;
    if (!st) return 0;
    uint32_t first = st->heard_count > HEARD_MOST ? st->heard_count - HEARD_MOST : 0, n = 0, most = 0;
    for (int pass = 0; pass < 2; pass++) {   /* too many for `out`: the newest */
        uint32_t at = 0;
        for (uint32_t k = first; k < st->heard_count; k++) {
            const sg_heard* h = &st->heard[k % HEARD_MOST];
            if (st->clock - h->to > seconds) continue;
            if (!pass) { most++; continue; }
            if (at++ < most - (most < max ? most : max)) continue;
            if (out && n < max) out[n++] = *h;
        }
    }
    return out ? n : most;
}

SG_API uint32_t sg_game_sounds_told(sg_game* game, double seconds, sg_sound_told* out, uint32_t max, double* now)
{
    audio_state* st = game ? (audio_state*)sg_game_module_state(game, "audio") : NULL;
    if (now) *now = st ? st->clock : 0;
    if (!st || !out) return 0;
    uint32_t n = 0;
    const uint32_t first = st->heard_count > HEARD_MOST ? st->heard_count - HEARD_MOST : 0;
    for (uint32_t k = st->heard_count; k > first && n < max; k--) {   /* newest first */
        const uint32_t at = (k - 1) % HEARD_MOST;
        if (st->clock - st->heard[at].to > seconds) continue;
        const sg_audio_note* note = sg_audio_note_of(st->audio, st->serial[at]);
        out[n++] = (sg_sound_told){ .base = st->heard[at], .fate = note ? note->fate : SG_FATE_PLAYED, .hall = note ? note->hall : SG_HALL_NONE,
                                    .metres = note ? note->metres : 0.0f, .gain = note ? note->gain : 1.0f, .pan = note ? note->pan : 0.0f };
    }
    return n;
}

SG_API sg_result sg_game_sound_preview(sg_game* game, uint32_t sound, float volume, float pitch, float pan, float hall)
{
    audio_state* st = game ? (audio_state*)sg_game_module_state(game, "audio") : NULL;
    if (!st || !st->audio) return sg_fail(SG_ERROR_INVALID_ARG, "sg_game_sound_preview: no sound list");
    if (sound == UINT32_MAX) { sg_audio_preview(st->audio, 0, 0, 0, 0, 0); return SG_OK; }
    return sg_audio_preview(st->audio, sound + (st->sgpu_list ? 1u : 0u), volume, pitch, pan, hall) ? SG_OK : sg_fail(SG_ERROR_INVALID_ARG, "sg_game_sound_preview: no sound %u", sound);
}

SG_API sg_result sg_game_sound_replace(sg_game* game, uint32_t sound, const char* path)
{
    audio_state* st = game ? (audio_state*)sg_game_module_state(game, "audio") : NULL;
    if (!st || !st->audio) return sg_fail(SG_ERROR_INVALID_ARG, "sg_game_sound_replace: no sound list");
    char own[1100];
    if (!path) {
        const cJSON* sounds = obj(obj(obj(sg_game_project(game), "sgpu"), "events"), "sounds");
        const cJSON* s = cJSON_IsArray(sounds) ? cJSON_GetArrayItem(sounds, (int)sound) : NULL;
        if (!cJSON_IsString(s)) return sg_fail(SG_ERROR_INVALID_ARG, "sg_game_sound_replace: no sound %u", sound);
        snprintf(own, sizeof own, "%s/%s", sg_game_project_dir(game), s->valuestring);
        path = own;
    }
    return sg_audio_replace(st->audio, sound + (st->sgpu_list ? 1u : 0u), path) ? SG_OK : sg_fail(SG_ERROR_INVALID_ARG, "sg_game_sound_replace: no sound %u", sound);
}

/* Every ten seconds in which something sounded, a line in the log: what was asked for and what became of it, beside the
   line's own numbers (net: ...). SGPU_AUDIO_COUNTS=0: none. */
static void audio_tell(sg_game* game, audio_state* st)
{
    static int on = -1;
    if (on < 0) { const char* e = getenv("SGPU_AUDIO_COUNTS"); on = !(e && e[0] == '0'); }
    if (!on || st->clock - st->told < 10.0) return;
    const double span = st->clock - st->told;
    st->told = st->clock;
    sg_audio_counts c;
    sg_audio_counts_take(st->audio, &c);
    if (!c.asked && !c.loops) return;
    char hall[112] = "off";
    if (c.conv_least != UINT32_MAX) snprintf(hall, sizeof hall, "%u with the hall, %u without for want of a place, time for %u sources at worst", c.simulated, c.dry, c.conv_least);
    sg_log(sg_game_context(game), SG_LOG_INFO, "sound: %.0f s: asked %u, begun %u, no room %u, no file %u; ended early: %u for a louder one, %u by the next on their voice, %u out of their place; at once %u at most; "
           "loops begun %u (anew %u), dropped %u; limiter at work %.1f %% of the time, down to %.2f; device waited for %u, over 80 %% of its time %u, over all %u; raytraced %s",
           span, c.asked, c.begun, c.no_room, c.no_file, c.taken, c.cut, c.pushed, c.voices_most, c.loops, c.loops_anew, c.loops_dropped, c.limit_share * 100.0f, c.limit_least,
           c.late, c.over80, c.over100, hall);
}

static void audio_update(sg_game* game, void* state, double dt)
{
    audio_state* st = (audio_state*)state;
    if (st) st->clock += dt;
    if (st && st->audio) { sg_audio_update(st->audio, dt); audio_tell(game, st); }
}

static void audio_events(sg_game* game, void* state, const sg_event* events, uint32_t count)
{
    (void)game;
    audio_state* st = (audio_state*)state;
    if (!st || !st->audio) return;
    for (uint32_t i = 0; i < count; i++) {
        if (events[i].type == SG_EVENT_SOUND || events[i].type == SG_AUDIO_EVENT_LOOP) heard_add(st, &events[i]);
        if ((events[i].type == SG_EVENT_SOUND || events[i].type == SG_AUDIO_EVENT_LOOP) && st->sgpu_list) {
            sg_event e = events[i];
            e.a += 1;
            const uint32_t was = sg_audio_serial(st->audio);
            sg_audio_event(st->audio, &e);
            if (events[i].type == SG_EVENT_SOUND && st->heard_count && sg_audio_serial(st->audio) != was) st->serial[(st->heard_count - 1) % HEARD_MOST] = sg_audio_serial(st->audio);
        } else {
            sg_audio_event(st->audio, &events[i]);
        }
    }
}

static void audio_sound_pcm(sg_game* game, void* state, const float* stereo, uint32_t frames, uint32_t sample_rate)
{
    (void)game;
    audio_state* st = (audio_state*)state;
    if (st && st->audio) sg_audio_stream_push(st->audio, stereo, frames, sample_rate);
}

static uint32_t audio_sound_queued(sg_game* game, void* state)
{
    (void)game;
    audio_state* st = (audio_state*)state;
    return st ? sg_audio_stream_queued(st->audio) : 0;
}

static void audio_sound_slots(sg_game* game, void* state, const float* data, uint32_t slots)
{
    (void)game;
    audio_state* st = (audio_state*)state;
    if (st && st->audio) sg_audio_slots(st->audio, data, slots);
}

/* World-space sounds: tell the host where the listener is once per frame/tick, then emit positions in world space.
   Voice slots (0 .. "sgpu.events.voices" - 1): sgSoundLoop every tick or frame while a loop should sound (it fades out
   once the calls stop), sgSoundInSlot for a one-shot that sgSoundStop can cut. pos is listener space as for sgSound
   (x right, y up, z ahead); range > 0 attenuates plain audio files by distance (audio.h). GPU# wraps these with the
   game camera as the listener (sgpu_gsharp.glsl: Sound.PlayAt / Loop / Loop2D / PlayVoice / Stop). */
static const char* const k_audio_glsl[] = {
    "// ---- audio module (src/audio)",
    "#define SG_EVENT_LISTENER 3u",
    "#define SG_EVENT_SOUND_LOOP 4u",
    "#define SG_EVENT_SOUND_STOP 5u",
    "#define SG_SOUND_FLAT  1u",
    "#define SG_SOUND_WORLD 2u",
    "#define SG_SOUND_SLOT  4u",
    "#define SG_EVENT_SOUND_SHAPE 6u",
    "#define SG_EVENT_SOUND_ROOM 7u",
    "/* how the source of the positional sound about to be sent reaches the listener: how hidden it is and how much of it",
    "   comes round by a bounce (both 0..1; sgpu_gsharp.glsl traces them and sets these) */",
    "float sg_sound_hidden = 0.0;",
    "float sg_sound_bounce = 0.0;",
    "uint sgSoundFlags_(uint flags, float range) {",
    "    return flags | (uint(clamp(sg_sound_hidden, 0.0, 1.0) * 15.0 + 0.5) << 4) | (uint(clamp(range * 0.25 + 0.5, 0.0, 65535.0)) << 8)",
    "         | (uint(clamp(sg_sound_bounce, 0.0, 1.0) * 15.0 + 0.5) << 24);",
    "}",
    "void sgSoundRange(int id, vec3 pos, float volume, float pitch, float range) {",
    "    sgEmit(SG_EVENT_SOUND, uint(id), sgSoundFlags_(0u, range), floatBitsToUint(pitch), vec4(pos, volume));",
    "}",
    "void sgSoundLoop(int slot, int id, vec3 pos, float volume, float pitch, float range) {",
    "    sgEmit(SG_EVENT_SOUND_LOOP, uint(id) | (uint(slot) << 20), sgSoundFlags_(0u, range), floatBitsToUint(pitch), vec4(pos, volume));",
    "}",
    "void sgSoundLoop2D(int slot, int id, float volume, float pitch) {",
    "    sgEmit(SG_EVENT_SOUND_LOOP, uint(id) | (uint(slot) << 20), SG_SOUND_FLAT, floatBitsToUint(pitch), vec4(0.0, 0.0, 0.0, volume));",
    "}",
    "void sgSoundInSlot(int slot, int id, vec3 pos, float volume, float pitch, float range, bool isFlat) {",
    "    sgEmit(SG_EVENT_SOUND, uint(id) | (uint(slot) << 20), sgSoundFlags_(SG_SOUND_SLOT | (isFlat ? SG_SOUND_FLAT : 0u), range), floatBitsToUint(pitch), vec4(pos, volume));",
    "}",
    "#define SG_SOUND_CHANNEL 8u",
    "/* a flat one-shot on channel 1..15: it cuts the channel's previous one-shot (60 ms fade); channel 0 = sgSound2D */",
    "void sgSound2DChannel(int id, float volume, float pitch, int channel) {",
    "    sgEmit(SG_EVENT_SOUND, uint(id) | (uint(clamp(channel, 0, 15)) << 20), SG_SOUND_FLAT | SG_SOUND_CHANNEL, floatBitsToUint(pitch), vec4(0.0, 0.0, 0.0, volume));",
    "}",
    "/* a voice slot shaped as it is: a gain on what sounds in it and a low-pass cutoff (Hz; 0 = open) */",
    "void sgSoundShape(int slot, float gain, float cutoff) {",
    "    sgEmit(SG_EVENT_SOUND_SHAPE, uint(slot), 0u, 0u, vec4(cutoff, 0.0, 0.0, gain));",
    "}",
    "/* a voice slot's source is at pos now (listener space), reaching the listener as sg_sound_hidden and sg_sound_bounce say:",
    "   the slot's one-shot is placed, levelled and shaped again */",
    "void sgSoundFollow(int slot, vec3 pos) {",
    "    sgEmit(SG_EVENT_SOUND_SHAPE, uint(slot), sgSoundFlags_(1u, 0.0), 0u, vec4(pos, 0.0));",
    "}",
    "/* the same, and its volume is this now (eased to) */",
    "void sgSoundFollow(int slot, vec3 pos, float volume) {",
    "    sgEmit(SG_EVENT_SOUND_SHAPE, uint(slot), sgSoundFlags_(1u, 0.0), 0u, vec4(pos, max(volume, 0.0001)));",
    "}",
    "/* what rays out from the listener met: how many there were, how many met something, the metres to what they met (summed) */",
    "void sgSoundRoom(float rays, float met, float metres) {",
    "    sgEmit(SG_EVENT_SOUND_ROOM, 0u, 0u, 0u, vec4(met, metres, 0.0, rays));",
    "}",
    "void sgSoundStop(int slot, float fade) {",
    "    sgEmit(SG_EVENT_SOUND_STOP, uint(slot), 0u, 0u, vec4(0.0, 0.0, 0.0, fade));",
    "}",
    "void sgListener(vec3 position, vec3 forward) {",
    "    sgEmit(SG_EVENT_LISTENER, floatBitsToUint(forward.x), floatBitsToUint(forward.y), floatBitsToUint(forward.z), vec4(position, 0.0));",
    "}",
    "void sgSoundAt(int id, vec3 worldPos, float volume, float pitch) {",
    "    sgEmit(SG_EVENT_SOUND, uint(id), SG_SOUND_WORLD, floatBitsToUint(pitch), vec4(worldPos, volume));",
    "}",
};

static char* audio_glsl(const cJSON* project)
{
    /* what stands between is heard unless the project says not ("sgpu.audio.occlusion": false) */
    const char* occlusion = cJSON_IsFalse(obj(obj(obj(project, "sgpu"), "audio"), "occlusion")) ? "" : "#define SG_SOUND_OCCLUSION 1\n";
    size_t count = sizeof k_audio_glsl / sizeof k_audio_glsl[0], n = 1 + strlen(occlusion);
    for (size_t i = 0; i < count; i++) n += strlen(k_audio_glsl[i]) + 1;
    char* s = (char*)malloc(n);
    if (!s) return NULL;
    char* p = s;
    memcpy(p, occlusion, strlen(occlusion));
    p += strlen(occlusion);
    for (size_t i = 0; i < count; i++) {
        size_t len = strlen(k_audio_glsl[i]);
        memcpy(p, k_audio_glsl[i], len);
        p += len;
        *p++ = (char)10;
    }
    *p = 0;
    return s;
}

static void audio_suspend(sg_game* game, void* state, int suspended)
{
    (void)game;
    audio_state* st = (audio_state*)state;
    if (st && st->audio) sg_audio_suspend(st->audio, suspended);
}

static const sg_module audio_module = {
    .name = "audio",
    .order = 40,
    .glsl = audio_glsl,
    .create = audio_create,
    .destroy = audio_destroy,
    .reset = audio_reset,
    .update = audio_update,
    .events = audio_events,
    .sound_slots = audio_sound_slots,
    .sound_pcm = audio_sound_pcm,
    .sound_queued = audio_sound_queued,
    .suspend = audio_suspend,
};
SG_MODULE_REGISTER(audio_module)
