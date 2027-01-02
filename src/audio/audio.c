/*
 * audio.c — miniaudio playback of GPU sound requests. See audio.h.
 */
#define MINIAUDIO_IMPLEMENTATION
#define MA_NO_GENERATION
#define MA_NO_ENCODING
#if defined(__APPLE__)
#include <TargetConditionals.h>
#if TARGET_OS_IPHONE
/* iOS: miniaudio's AVAudioSession code needs Objective-C; the host (ios/player) / the audio module sets the session up */
#define MA_NO_AVFOUNDATION
#endif
#endif
#if defined(__GNUC__) || defined(__clang__)
#pragma GCC diagnostic push
#pragma GCC diagnostic ignored "-Wunused-function"
#pragma GCC diagnostic ignored "-Wunused-variable"
#pragma GCC diagnostic ignored "-Wunused-but-set-variable"
#endif
/* OGG Vorbis: miniaudio decodes it through stb_vorbis (declarations before miniaudio, the decoder after it) */
#define STB_VORBIS_HEADER_ONLY
#include "../../third_party/stb/stb_vorbis.c"
#include "../../third_party/miniaudio/miniaudio.h"
#undef STB_VORBIS_HEADER_ONLY
#include "../../third_party/stb/stb_vorbis.c"
#if defined(__GNUC__) || defined(__clang__)
#pragma GCC diagnostic pop
#endif

#include "audio.h"
#include "spatial_internal.h"
#if defined(__APPLE__) && TARGET_OS_IPHONE
static void ios_session(int active);   /* below: the AVAudioSession */
#endif
#include "../../third_party/cjson/cJSON.h"

#include <math.h>
#include <stdatomic.h>
#include <time.h>
#if defined(__APPLE__)
#include <mach/mach.h>
#include <mach/thread_policy.h>
#include <mach/mach_time.h>
#include <pthread.h>
#if !TARGET_OS_IPHONE
#include <CoreAudio/CoreAudio.h>   /* the overload listener (macOS only; iOS has no AudioObject) */
#endif
#endif
#ifdef _WIN32
#include <windows.h>   /* the device-open thread */
#else
#include <pthread.h>
#endif
#if !defined(__EMSCRIPTEN__)
#define SG_AUDIO_OWN_DEVICE 1   /* sg_audio opens the output device itself and times every callback (audio.h stats) */
#endif
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define SG_AUDIO_MAX_FILES   12
#define SG_AUDIO_MAX_KEYS    16
#define SG_AUDIO_MAX_SHOTS   96
#define SG_AUDIO_PATH        1024
#define SG_AUDIO_STREAM_FRAMES (48000 * 2) /* 2 s of stereo */
#define SG_AUDIO_SLOT_SHOT   0x10000      /* shot_voice.slot of a voice-slot one-shot: SG_AUDIO_SLOT_SHOT + slot */
#define SG_AUDIO_CHAN_SHOT   0x20000      /* shot_voice.slot of a channel one-shot: SG_AUDIO_CHAN_SHOT + channel */
#define SG_AUDIO_CHAN_FADE   0.06f        /* a new one-shot on a channel fades the previous one out over this */
#define SG_AUDIO_LOOP_TIMEOUT 0.1         /* a voice-slot loop without records for this long fades out... */
#define SG_AUDIO_LOOP_UPDATES 6           /* ...and for so many updates: at 60 a second the same, when frames are long it is given time */

typedef struct sound_key { float x, y, in, out; } sound_key;

typedef struct sound_def {
    int       valid;
    char      files[SG_AUDIO_MAX_FILES][SG_AUDIO_PATH];
    int       file_count;
    float     volume, pitch;
    float     own_volume, own_pitch;   /* as the file (or .sound) has them: sg_audio_tune multiplies these */
    int       random;          /* SelectionMode Random (else sequential) */
    int       next;            /* sequential selection cursor */
    int       attenuation;     /* DistanceAttenuation */
    float     distance;        /* Distance (falloff range, .sound units) */
    sound_key keys[SG_AUDIO_MAX_KEYS];
    int       key_count;
    int       ui;              /* "UI": true → always flat */
    unsigned char cached[SG_AUDIO_MAX_FILES];   /* registered with the resource manager: decoded once, kept */
    unsigned char stream[SG_AUDIO_MAX_FILES];   /* too long to keep decoded (SG_AUDIO_STREAM_BYTES): read as it plays */
    unsigned char sized[SG_AUDIO_MAX_FILES];    /* stream[] is known: the file was there (not empty) when first wanted */
} sound_def;

/* A strip: what a voice slot, or a class of one-shots, sounds through (audio.h). Two one-pole low-passes in a row
   (12 dB an octave above the cutoff; alpha is the pole's coefficient, 1 = open) to bus 0, and that times send to
   bus 1, the room's reverb. The audio thread reads alpha and send, the game thread writes them. */
typedef struct shape_node {
    ma_node_base   base;
    volatile float alpha;
    volatile float send;
    float          z1[2], z2[2];
} shape_node;

/* The room's answer: eight damped feedback combs in parallel into four all-passes in a row, a side (Schroeder and
   Moorer's reverberator with Freeverb's delay lengths), after a delay line for the time before the first of it. The
   game thread writes how long (rt60), how loud (wet) and how late (predelay) the room is; the audio thread eases to it. */
#define RV_COMBS   8
#define RV_ALLPASS 4
typedef struct reverb_node {
    ma_node_base   base;
    volatile float rt60, wet, predelay;
    float          rt_now, wet_now, rate;
    float*         comb[2][RV_COMBS];
    int            comb_len[2][RV_COMBS], comb_at[2][RV_COMBS];
    float          comb_lp[2][RV_COMBS];
    float*         ap[2][RV_ALLPASS];
    int            ap_len[2][RV_ALLPASS], ap_at[2][RV_ALLPASS];
    float*         pre;
    int            pre_len, pre_at;
} reverb_node;

typedef struct shot_voice {
    int      used;
    ma_sound sound;
    float    base;             /* its volume as played, before its slot's shaping */
    float    level;            /* of that, what is not the way to it: the sound's volume x the volume asked */
    float    range;
    int      def;
    int      flat;
    double   born;
    double   cut_at;           /* 0 = play out */
    double   free_at;          /* stopped with a fade: released then (0 = when it stops playing) */
    float    fade;
    int      slot;             /* owning slot (-1 = event) */
    int      sp;               /* spatial renderer source index it plays into (-1: the legacy pan + strip) */
    uint32_t sp_serial;
    float    sp_range;
    float    sp_gain;          /* its distance gain as last placed (what it gets if it must leave the renderer) */
    uint32_t serial;           /* its note (sg_audio_note) */
} shot_voice;

typedef struct slot_voice {
    float    stamp;
    int      shot;             /* index into shots of the last one-shot, -1 */
    int      loop_active;
    int      loop_sound;
    float    loop_base_volume;
    ma_sound loop;
    int      loop_fading;      /* loop is stopping; uninit at fading_until */
    double   fading_until;
    double   seen;             /* voice slots: audio time of the last SG_AUDIO_EVENT_LOOP record */
    int      idle;             /* voice slots: sg_audio_update calls since that record */
    shape_node* shape;         /* voice slots: made by the slot's first SG_AUDIO_EVENT_SHAPE */
    float    shape_gain, shape_gain_to;
    float    shape_cut, shape_cut_to;
    float    shape_send, shape_send_to;
    float    off;              /* metres to the source, as its last sound record had it */
    double   shape_seen;
    float    loop_volume;      /* the loop's volume as followed, before shaping */
    int      loop_sp;          /* spatial renderer source index of the loop (-1: legacy) */
    uint32_t loop_sp_serial;
    float    loop_sp_gain;
} slot_voice;

typedef struct stream_source {
    ma_data_source_base base;
    float*              ring;         /* stereo frames */
    uint32_t            capacity;     /* frames */
    volatile uint32_t   read, write;  /* frame counters (mod 2^32) */
    uint32_t            sample_rate;
} stream_source;

struct sg_audio {
    ma_engine   engine;
    int         channels;         /* of the engine and the device: 2, or 6 for 5.1 ("sgpu.audio.speakers") */
    struct upmix_node* bus;       /* 5.1: the stereo mix of everything but the renderer, onto the front pair */
    int         engine_ok;
    int         no_device;
    int         live;             /* something consumes the mix: an output device or a capture */
    char        assets_root[SG_AUDIO_PATH];
    char        base_dir[SG_AUDIO_PATH];
    sound_def*  defs;
    uint32_t    def_count;
    float       unit_size;
    float       master;
    int         paused;
    int         suspended;   /* sg_audio_suspend: the device is stopped */
    double      now;
    slot_voice* slots;
    uint32_t    slot_count;
    int         primed;
    slot_voice* voices;           /* GPU-driven voice slots (SG_AUDIO_EVENT_LOOP / SG_AUDIO_SLOT / SG_AUDIO_EVENT_STOP) */
    uint32_t    voice_count;
    uint32_t    cached_files;
    int         channel_shot[SG_AUDIO_CHANNELS];   /* SG_AUDIO_CHANNEL: the last one-shot per channel (index into shots, -1) */
    shot_voice  shots[SG_AUDIO_MAX_SHOTS];
    uint64_t    shots_stolen, shots_dropped;   /* the voice budget at work (shot_alloc) */
    sg_audio_counts counts, counted;           /* since the last sg_audio_counts_take, and the device's and the limiter's sums as they were then */
    uint64_t    limited_was, limit_frames_was;
    sg_audio_note notes[SG_AUDIO_NOTES];       /* by serial */
    uint32_t    serial;
    ma_sound    preview;                       /* sg_audio_preview */
    int         previews;
    float       listener_pos[3];
    float       listener_fwd[3];
    stream_source stream[SG_AUDIO_STREAMS];
    ma_sound    stream_sound[SG_AUDIO_STREAMS];
    int         stream_active[SG_AUDIO_STREAMS];
    FILE*       capture;          /* offline render of the mix (sg_audio_desc.capture_path) */
    uint64_t    capture_frames;
    double      capture_due;      /* fractional frames owed to the capture */
    uint32_t    rng;
    const char* picked;            /* the file pick_file gave last */
    unsigned char last_file[64];   /* pick_file: which of its files each set of variants played last (1 +) */
    struct limiter* limiter;      /* master limiter on the final mix (NULL = off, "sgpu.audio.limiter": false) */
    struct shape_node* shared[4][4];    /* one-shots that no slot owns: the strips they share, by cutoff and by send */
    struct reverb_node* reverb;         /* the room's answer (NULL: no engine) */
    float       room_rays, room_hits, room_dist;   /* what the GPU's rays out from the listener met, since the last estimate */
    double      room_at;
    float       room_rt, room_wet, room_delay;     /* the room as last estimated */
    /* the spatial renderer ("sgpu.audio.acoustics"): positional voices play into its node instead of a pan + strip */
    sg_spatial* spatial;
    struct spatial_node* snode;
    int         doppler;
    int         sp_asleep;        /* the game has switched it off (SG_AUDIO_EVENT_CONTROL): new sounds take the plain path */
    float       ear[3], ear_up[3];   /* where the renderer hears from, and up, in the camera's listener space (SG_AUDIO_EVENT_EAR) */
    double      ear_until;
    float       sp_even, sp_closed;  /* sg_audio_desc.even; how closed the room is (sg_audio_set_closed) */
    uint32_t    sp_local;         /* round robin over the renderer-local indices 64..95 */
#if SG_AUDIO_OWN_DEVICE
    ma_context  dev_ctx;
    int         dev_ctx_ok;
    ma_device   device;
    int         device_ok;
    /* the device opens on a thread of its own (device_open can block for tens of seconds: an emulator without audio, a
       Bluetooth route change); the engine is up at once and the callback starts reading it when the device is there */
    ma_mutex    dev_lock;         /* open + start vs suspend */
    int         dev_lock_ok, dev_open_done, dev_thread_ok;
#ifdef _WIN32
    HANDLE      dev_thread;
#else
    pthread_t   dev_thread;
#endif
#endif
    atomic_int  away;             /* another window is in front: 1 (sg_audio_set_away) */
    float       away_now;         /* how far it is gone by now, 0..1 (the device's callback only) */
    int         silent;           /* SGPU_AUDIO_SILENT=1: the device is fed exact zeros (timing tests on a real device) */
    sg_audio_device_stats dev;    /* written by the device's callback thread only */
    double      dev_last_start;
    atomic_uint dev_overloads;    /* Core Audio kAudioDeviceProcessorOverload notifications */
};

/* ------------------------------------------------------------------ master limiter
 * A look-ahead peak limiter on the summed mix (every voice, stream and OnAudio block), run by miniaudio's engine
 * onProcess hook after the node graph mixed a block: on the device's audio thread, or in ma_engine_read_pcm_frames for
 * a capture. Linked stereo; the mix is delayed by SG_AUDIO_LIMITER_DELAY frames (2 ms, the attack).
 *   need[i]  = ceiling / max(|L|, |R|) of input i (1 when under the ceiling)
 *   hold[i]  = min(need[i - D .. i])                      every input in the delay line is covered
 *   rel[i]   = hold[i] < rel[i-1] ? hold[i] : rel[i-1] + (hold[i] - rel[i-1]) * k     release ~100 ms, never above hold
 *   gain[i]  = mean(rel[i - D + 1 .. i])                  a D-frame linear attack, still <= need of every input it covers
 *   out[i]   = in[i - D] * gain[i]
 * so no output sample exceeds the ceiling, and a mix under it passes unchanged (gain exactly 1: the windows are
 * tracked by counts, not by float sums). */
#define LIM_D SG_AUDIO_LIMITER_DELAY
typedef struct limiter {
    float    ceiling, release_k;
    int      ch;                    /* channels (2, or 6 for 5.1), linked */
    float    delay[LIM_D * 6];      /* input ring */
    float    need[LIM_D + 1];       /* the last D + 1 needs */
    float    rel[LIM_D];            /* the last D release values */
    uint32_t need_below, rel_below; /* entries < 1 in the windows (0: exactly 1, no float sums) */
    uint32_t pos, need_pos, rel_pos;
    float    rel_last;
    float    peak_gain;             /* lowest gain applied (diagnostics) */
    _Atomic(float) least;           /* the same since the last sg_audio_counts_take */
    atomic_ullong at_work, frames;  /* frames it turned down, and all of them */
} limiter;

static void limiter_init(limiter* l, float ceiling, float release_s, float rate, int ch)
{
    memset(l, 0, sizeof *l);
    l->ch = ch;
    l->ceiling = ceiling;
    l->release_k = 1.0f - expf(-1.0f / (release_s * rate));
    for (int i = 0; i <= LIM_D; i++) l->need[i] = 1.0f;
    for (int i = 0; i < LIM_D; i++) l->rel[i] = 1.0f;
    l->rel_last = 1.0f;
    l->peak_gain = 1.0f;
    atomic_store(&l->least, 1.0f);
    atomic_store(&l->at_work, 0);
    atomic_store(&l->frames, 0);
}

static void limiter_process(void* user, float* frames, ma_uint64 count)
{
    limiter* l = (limiter*)user;
    if (!l) return;
    const int ch = l->ch;
    float least = 1.0f;
    unsigned long long worked = 0;
    for (ma_uint64 f = 0; f < count; f++) {
        float* fr = frames + f * (ma_uint64)ch;
        float peak = 0.0f;
        for (int c = 0; c < ch; c++) if (fabsf(fr[c]) > peak) peak = fabsf(fr[c]);
        float need = peak > l->ceiling ? l->ceiling / peak : 1.0f;
        /* the hold window: the last D + 1 needs */
        float old_need = l->need[l->need_pos];
        if (old_need < 1.0f) l->need_below--;
        l->need[l->need_pos] = need;
        if (need < 1.0f) l->need_below++;
        l->need_pos = (l->need_pos + 1) % (LIM_D + 1);
        float hold = 1.0f;
        if (l->need_below) for (int i = 0; i <= LIM_D; i++) if (l->need[i] < hold) hold = l->need[i];
        /* release */
        float rel = hold < l->rel_last ? hold : l->rel_last + (hold - l->rel_last) * l->release_k;
        if (rel > hold) rel = hold;
        if (rel > 0.99999f && hold >= 1.0f) rel = 1.0f;
        l->rel_last = rel;
        /* attack: the mean of the last D release values */
        float old_rel = l->rel[l->rel_pos];
        if (old_rel < 1.0f) l->rel_below--;
        l->rel[l->rel_pos] = rel;
        if (rel < 1.0f) l->rel_below++;
        l->rel_pos = (l->rel_pos + 1) % LIM_D;
        float gain = 1.0f;
        if (l->rel_below) {
            double sum = 0;   /* summed afresh (a running float sum drifts), only while limiting */
            for (int i = 0; i < LIM_D; i++) sum += l->rel[i];
            gain = (float)(sum / LIM_D);
            if (gain < l->peak_gain) l->peak_gain = gain;
            if (gain < least) least = gain;
            if (gain < 0.98f) worked++;   /* (less than a fifth of a dB isn't heard) */
        }
        /* the delayed frame out, this one in */
        float* dl = l->delay + (size_t)l->pos * ch;
        for (int c = 0; c < ch; c++) {
            const float out = dl[c];
            dl[c] = fr[c];
            fr[c] = gain < 1.0f ? out * gain : out;
        }
        l->pos = (l->pos + 1) % LIM_D;
    }
    if (least < atomic_load(&l->least)) atomic_store(&l->least, least);
    atomic_fetch_add(&l->at_work, worked);
    atomic_fetch_add(&l->frames, (unsigned long long)count);
}

/* ------------------------------------------------------------------ tap (the video recorder, src/recorder)
 * One process-wide listener of the final mix, after the limiter, called on whatever thread mixed the block (the
 * device's audio thread, or the capture's read). g_tap_busy counts calls in flight, so clearing the tap can wait for
 * them before the listener frees its ring. */
static _Atomic(sg_audio_tap_fn) g_tap_fn;
static _Atomic(void*) g_tap_user;
static atomic_int g_tap_busy;

void sg_audio_set_tap(sg_audio_tap_fn fn, void* user)
{
    atomic_store(&g_tap_fn, (sg_audio_tap_fn)NULL);
    while (atomic_load(&g_tap_busy)) { /* a block is being handed over: wait for it */ }
    atomic_store(&g_tap_user, user);
    atomic_store(&g_tap_fn, fn);
}

/* the engine's onProcess: the limiter (unless "sgpu.audio.limiter": false), then the tap */
static void master_process(void* user, float* frames, ma_uint64 count)
{
    sg_audio* a = (sg_audio*)user;
    /* a non-finite sample from anywhere in the graph would poison the limiter's block and the device: it is silence */
    {
        const ma_uint64 n = count * (ma_uint64)a->channels;
        float acc = 0.0f;
        for (ma_uint64 i = 0; i < n; i++) acc += frames[i] * 0.0f;
        if (acc != acc) for (ma_uint64 i = 0; i < n; i++) if (!(frames[i] - frames[i] == 0.0f)) frames[i] = 0.0f;
    }
    if (a->limiter) limiter_process(a->limiter, frames, count);
    if (!atomic_load(&g_tap_fn)) return;
    atomic_fetch_add(&g_tap_busy, 1);
    sg_audio_tap_fn fn = atomic_load(&g_tap_fn);
    if (fn && a->channels == 2) fn(atomic_load(&g_tap_user), frames, (uint32_t)count, 48000u);
    else if (fn) {
        /* 5.1 (FL FR FC LFE SL SR): the recorder gets a stereo downmix (ITU-R BS.775: centre and surrounds at -3 dB) */
        float st[2 * 512];
        for (ma_uint64 done = 0; done < count;) {
            ma_uint64 n = count - done < 512 ? count - done : 512;
            for (ma_uint64 i = 0; i < n; i++) {
                const float* f = frames + (done + i) * 6;
                st[i * 2] = f[0] + 0.7071f * (f[2] + f[4]);
                st[i * 2 + 1] = f[1] + 0.7071f * (f[2] + f[5]);
            }
            fn(atomic_load(&g_tap_user), st, (uint32_t)n, 48000u);
            done += n;
        }
    }
    atomic_fetch_sub(&g_tap_busy, 1);
}

/* ------------------------------------------------------------------ the stereo bus (5.1 only)
 * With 6 output channels every sound, strip, stream and the room reverb still mix in stereo, into this node, which
 * puts them on the front pair; only the spatial renderer writes all six. In stereo there is no such node and the
 * stereo graph attaches to the endpoint as always. */
typedef struct upmix_node { ma_node_base base; } upmix_node;

static void upmix_process(ma_node* node, const float** in, ma_uint32* in_frames, float** out, ma_uint32* out_frames)
{
    (void)node; (void)in_frames;
    const ma_uint32 n = *out_frames;
    for (ma_uint32 i = 0; i < n; i++) {
        float* o = out[0] + i * 6;
        o[0] = in[0][i * 2]; o[1] = in[0][i * 2 + 1];
        o[2] = o[3] = o[4] = o[5] = 0.0f;
    }
}

static ma_node_vtable g_upmix_vtable = { upmix_process, NULL, 1, 1, MA_NODE_FLAG_CONTINUOUS_PROCESSING };

/* where stereo nodes and sounds attach: the endpoint, or the stereo bus in 5.1 */
static ma_node* stereo_out(sg_audio* a)
{
    return a->bus ? (ma_node*)&a->bus->base : ma_engine_get_endpoint(&a->engine);
}

/* every sound is stereo (channelsOut 2) and attached to stereo_out: the same in a stereo engine as before */
/* ------------------------------------------------------------------ live sounds (audio.h sg_audio_live_push)
   A sound listed as "live:<name>" has no file: its samples are pushed while it plays, by another part of the runtime
   (the web module: a page's audio). A voice of it reads a ring of the latest half second, process wide, by name; it is
   otherwise any sound (a voice slot's loop, a one-shot: placed, hidden, answered by the room). One writer, one reader
   at a time; behind by more than a few blocks the reader skips ahead, so it stays near the present. */
#define SG_LIVE_MAX    8
#define SG_LIVE_FRAMES 24000u
typedef struct live_source {
    ma_data_source_base base;
    char                name[64];
    float               ring[SG_LIVE_FRAMES * 2];
    volatile uint32_t   write, read, rate;
    int                 ready;
} live_source;
static live_source g_live[SG_LIVE_MAX];
static volatile int g_live_lock;

static ma_result live_read(ma_data_source* ds, void* out, ma_uint64 frames, ma_uint64* read)
{
    live_source* s = (live_source*)ds;
    float* dst = (float*)out;
    uint32_t w = __atomic_load_n(&s->write, __ATOMIC_ACQUIRE), r = s->read;
    uint32_t rate = s->rate ? s->rate : 48000u, most = rate / 6u;   /* (more than a sixth of a second behind: skip to 1/12) */
    if (w - r > most) r = w - rate / 12u;
    uint32_t avail = w - r;
    uint32_t n = (uint32_t)(frames < avail ? frames : avail);
    for (uint32_t i = 0; i < n; i++) {
        uint32_t at = (r + i) % SG_LIVE_FRAMES;
        dst[i * 2] = s->ring[at * 2];
        dst[i * 2 + 1] = s->ring[at * 2 + 1];
    }
    for (uint32_t i = n; i < frames; i++) { dst[i * 2] = 0; dst[i * 2 + 1] = 0; }   /* nothing yet: silence, the voice lives */
    __atomic_store_n(&s->read, r + n, __ATOMIC_RELEASE);
    *read = frames;
    return MA_SUCCESS;
}
static ma_result live_seek(ma_data_source* ds, ma_uint64 frame) { (void)ds; (void)frame; return MA_SUCCESS; }
static ma_result live_format(ma_data_source* ds, ma_format* format, ma_uint32* channels, ma_uint32* rate, ma_channel* map, size_t cap)
{
    live_source* s = (live_source*)ds;
    *format = ma_format_f32;
    *channels = 2;
    *rate = s->rate ? s->rate : 48000u;
    if (map && cap >= 2) { map[0] = MA_CHANNEL_FRONT_LEFT; map[1] = MA_CHANNEL_FRONT_RIGHT; }
    return MA_SUCCESS;
}
static ma_result live_cursor(ma_data_source* ds, ma_uint64* cursor) { (void)ds; *cursor = 0; return MA_NOT_IMPLEMENTED; }
static ma_result live_length(ma_data_source* ds, ma_uint64* length) { (void)ds; *length = 0; return MA_NOT_IMPLEMENTED; }
static ma_data_source_vtable g_live_vtable = { live_read, live_seek, live_format, live_cursor, live_length, NULL, 0 };

/* the ring of a name (made on first use), or NULL when all are taken */
static live_source* live_get(const char* name)
{
    while (__atomic_exchange_n(&g_live_lock, 1, __ATOMIC_ACQUIRE)) { }
    live_source* found = NULL;
    for (int i = 0; i < SG_LIVE_MAX && !found; i++) if (g_live[i].ready && strcmp(g_live[i].name, name) == 0) found = &g_live[i];
    for (int i = 0; i < SG_LIVE_MAX && !found; i++) {
        if (g_live[i].ready) continue;
        live_source* s = &g_live[i];
        ma_data_source_config cfg = ma_data_source_config_init();
        cfg.vtable = &g_live_vtable;
        if (ma_data_source_init(&cfg, &s->base) != MA_SUCCESS) break;
        snprintf(s->name, sizeof s->name, "%s", name);
        s->write = s->read = 0;
        s->ready = 1;
        found = s;
    }
    __atomic_store_n(&g_live_lock, 0, __ATOMIC_RELEASE);
    return found;
}

void sg_audio_live_push(const char* name, const float* stereo, uint32_t frames, uint32_t sample_rate)
{
    live_source* s = name ? live_get(name) : NULL;
    if (!s || !stereo) return;
    if (sample_rate) s->rate = sample_rate;
    uint32_t w = s->write, r = __atomic_load_n(&s->read, __ATOMIC_ACQUIRE);
    for (uint32_t i = 0; i < frames; i++) {
        if (w - r >= SG_LIVE_FRAMES) break;   /* full (nobody listens): the rest waits for no one */
        uint32_t at = w % SG_LIVE_FRAMES;
        s->ring[at * 2] = stereo[i * 2];
        s->ring[at * 2 + 1] = stereo[i * 2 + 1];
        w++;
    }
    __atomic_store_n(&s->write, w, __ATOMIC_RELEASE);
}

static ma_result sound_init(sg_audio* a, const char* file, ma_data_source* ds, ma_uint32 flags, ma_sound* snd)
{
    if (file && strncmp(file, "live:", 5) == 0) {
        live_source* s = live_get(file + 5);
        if (!s) return MA_OUT_OF_MEMORY;
        s->read = __atomic_load_n(&s->write, __ATOMIC_ACQUIRE);   /* (begins at the present) */
        file = NULL;
        ds = (ma_data_source*)s;
        flags &= ~(ma_uint32)(MA_SOUND_FLAG_DECODE | MA_SOUND_FLAG_STREAM);
    }
    ma_sound_config c = ma_sound_config_init_2(&a->engine);
    c.pFilePath = file;
    c.pDataSource = ds;
    c.flags = flags | MA_SOUND_FLAG_NO_DEFAULT_ATTACHMENT;
    c.channelsOut = 2;
    ma_result r = ma_sound_init_ex(&a->engine, &c, snd);
    if (r == MA_SUCCESS) ma_node_attach_output_bus((ma_node*)snd, 0, stereo_out(a), 0);
    return r;
}

/* ------------------------------------------------------------------ helpers */

static long file_bytes(const char* path)
{
    FILE* f = fopen(path, "rb");
    if (!f) return 0;
    fseek(f, 0, SEEK_END);
    long n = ftell(f);
    fclose(f);
    return n;
}

static int file_exists(const char* path)
{
    FILE* f = fopen(path, "rb");
    if (!f) return 0;
    fclose(f);
    return 1;
}

static void path_join(char* out, size_t cap, const char* dir, const char* rel)
{
    if (!dir || !dir[0] || (rel[0] && (rel[1] == ':' || rel[0] == '/' || rel[0] == '\\'))) {
        snprintf(out, cap, "%s", rel);
        return;
    }
    size_t n = strlen(dir);
    int slash = n && (dir[n - 1] == '/' || dir[n - 1] == '\\');
    snprintf(out, cap, "%s%s%s", dir, slash ? "" : "/", rel);
}

/* Find `rel` under assets_root, then base_dir. */
static int resolve(sg_audio* a, const char* rel, char* out, size_t cap)
{
    const char* roots[2] = { a->assets_root, a->base_dir };
    for (int i = 0; i < 2; i++) {
        if (!roots[i][0]) continue;
        path_join(out, cap, roots[i], rel);
        if (file_exists(out)) return 1;
    }
    if (file_exists(rel)) { snprintf(out, cap, "%s", rel); return 1; }
    return 0;
}

/* A .vsnd reference names a compiled Source 2 sound; ship/play its source file instead. */
static int resolve_audio_file(sg_audio* a, const char* rel, char* out, size_t cap)
{
    static const char* exts[] = { ".wav", ".mp3", ".flac", ".ogg" };
    char stem[SG_AUDIO_PATH];
    snprintf(stem, sizeof stem, "%s", rel);
    char* dot = strrchr(stem, '.');
    char* sep = strrchr(stem, '/');
    if (dot && (!sep || dot > sep) && strcmp(dot, ".vsnd") != 0) {
        if (resolve(a, rel, out, cap)) return 1;
    }
    if (dot && (!sep || dot > sep)) *dot = 0;
    for (int i = 0; i < 4; i++) {
        char cand[SG_AUDIO_PATH];
        snprintf(cand, sizeof cand, "%s%s", stem, exts[i]);
        if (resolve(a, cand, out, cap)) return 1;
    }
    return 0;
}

static float json_float(const cJSON* obj, const char* name, float fallback)
{
    const cJSON* v = cJSON_GetObjectItemCaseSensitive(obj, name);
    if (cJSON_IsNumber(v)) return (float)v->valuedouble;
    if (cJSON_IsString(v) && v->valuestring) return (float)atof(v->valuestring);
    if (cJSON_IsBool(v)) return cJSON_IsTrue(v) ? 1.0f : 0.0f;
    return fallback;
}

static int json_bool(const cJSON* obj, const char* name, int fallback)
{
    const cJSON* v = cJSON_GetObjectItemCaseSensitive(obj, name);
    if (cJSON_IsBool(v)) return cJSON_IsTrue(v);
    if (cJSON_IsNumber(v)) return v->valuedouble != 0.0;
    return fallback;
}

static void load_def(sg_audio* a, sound_def* d, const char* rel)
{
    memset(d, 0, sizeof *d);
    d->volume = 1.0f;
    d->pitch = 1.0f;
    d->random = 1;
    if (!rel || !rel[0]) return;
    if (strncmp(rel, "live:", 5) == 0) {
        /* pushed while it plays (sg_audio_live_push): always there, never decoded or streamed from a file */
        snprintf(d->files[0], SG_AUDIO_PATH, "%s", rel);
        d->file_count = 1;
        d->sized[0] = 1;
        d->cached[0] = 1;
        d->valid = 1;
        return;
    }

    const char* ext = strrchr(rel, '.');
    if (ext && strcmp(ext, ".sound") == 0) {
        char path[SG_AUDIO_PATH];
        if (!resolve(a, rel, path, sizeof path)) {
            fprintf(stderr, "[sgpu audio] sound %s wasn't found\n", rel);
            return;
        }
        FILE* f = fopen(path, "rb");
        if (!f) return;
        fseek(f, 0, SEEK_END);
        long n = ftell(f);
        fseek(f, 0, SEEK_SET);
        char* text = (char*)malloc((size_t)n + 1);
        if (!text) { fclose(f); return; }
        size_t got = fread(text, 1, (size_t)n, f);
        text[got] = 0;
        fclose(f);
        cJSON* root = cJSON_Parse(text);
        free(text);
        if (!root) { fprintf(stderr, "[sgpu audio] %s is not valid JSON\n", path); return; }

        d->volume = json_float(root, "Volume", 1.0f);
        d->pitch = json_float(root, "Pitch", 1.0f);
        d->ui = json_bool(root, "UI", 0);
        d->attenuation = json_bool(root, "DistanceAttenuation", 1);
        d->distance = json_float(root, "Distance", 0.0f);
        const cJSON* sel = cJSON_GetObjectItemCaseSensitive(root, "SelectionMode");
        d->random = !(cJSON_IsString(sel) && sel->valuestring && strcmp(sel->valuestring, "Random") != 0);

        const cJSON* sounds = cJSON_GetObjectItemCaseSensitive(root, "Sounds");
        const cJSON* s;
        cJSON_ArrayForEach(s, sounds) {
            if (d->file_count >= SG_AUDIO_MAX_FILES || !cJSON_IsString(s) || !s->valuestring) continue;
            if (resolve_audio_file(a, s->valuestring, d->files[d->file_count], SG_AUDIO_PATH)) d->file_count++;
            else fprintf(stderr, "[sgpu audio] %s: no source audio for %s\n", rel, s->valuestring);
        }
        const cJSON* falloff = cJSON_GetObjectItemCaseSensitive(root, "Falloff");
        const cJSON* k;
        cJSON_ArrayForEach(k, falloff) {
            if (d->key_count >= SG_AUDIO_MAX_KEYS) break;
            sound_key* key = &d->keys[d->key_count++];
            key->x = json_float(k, "x", 0.0f);
            key->y = json_float(k, "y", 0.0f);
            key->in = json_float(k, "in", 0.0f);
            key->out = json_float(k, "out", 0.0f);
        }
        cJSON_Delete(root);
    } else {
        if (resolve_audio_file(a, rel, d->files[0], SG_AUDIO_PATH)) d->file_count = 1;
        else fprintf(stderr, "[sgpu audio] sound %s wasn't found\n", rel);
    }
    d->valid = d->file_count > 0;
}

/* variants.json beside the sounds (tools/soundroom writes it): how many variants a sound has, whatever the game's code
   counts on. { "ember": { "for": ["ember1", "ember2"], "files": ["sounds/ember1.flac", "sounds/ember_v5.flac"] } }:
   each sound of the list that is called as one in "for" plays any of "files". */
static void load_variants(sg_audio* a, const char* const* sounds, uint32_t count)
{
    const char* first = NULL;
    for (uint32_t i = 0; i < count && !first; i++) if (sounds[i] && strchr(sounds[i], '/')) first = sounds[i];
    if (!first) return;
    char rel[SG_AUDIO_PATH], path[SG_AUDIO_PATH];
    snprintf(rel, sizeof rel, "%.*s/variants.json", (int)(strrchr(first, '/') - first), first);
    if (!resolve(a, rel, path, sizeof path)) return;
    FILE* f = fopen(path, "rb");
    if (!f) return;
    fseek(f, 0, SEEK_END);
    long n = ftell(f);
    fseek(f, 0, SEEK_SET);
    char* text = n >= 0 ? (char*)malloc((size_t)n + 1) : NULL;
    if (text) text[fread(text, 1, (size_t)n, f)] = 0;
    fclose(f);
    cJSON* root = text ? cJSON_Parse(text) : NULL;
    free(text);
    if (!root) { fprintf(stderr, "[sgpu audio] %s is not valid JSON\n", path); return; }
    const cJSON* one;
    cJSON_ArrayForEach(one, root) {
        const cJSON *whom = cJSON_GetObjectItemCaseSensitive(one, "for"), *files = cJSON_GetObjectItemCaseSensitive(one, "files"), *w, *file;
        cJSON_ArrayForEach(w, whom) {
            if (!cJSON_IsString(w)) continue;
            for (uint32_t i = 0; i < count; i++) {
                if (!sounds[i]) continue;
                const char *slash = strrchr(sounds[i], '/'), *name = slash ? slash + 1 : sounds[i], *dot = strrchr(name, '.');
                const size_t len = dot ? (size_t)(dot - name) : strlen(name);
                if (strlen(w->valuestring) != len || strncmp(w->valuestring, name, len)) continue;
                sound_def* d = &a->defs[i];
                char found[SG_AUDIO_PATH];
                int many = 0;
                cJSON_ArrayForEach(file, files) {
                    if (many >= SG_AUDIO_MAX_FILES || !cJSON_IsString(file)) continue;
                    if (!resolve_audio_file(a, file->valuestring, found, sizeof found)) { fprintf(stderr, "[sgpu audio] variant %s wasn't found\n", file->valuestring); continue; }
                    snprintf(d->files[many++], SG_AUDIO_PATH, "%s", found);
                }
                if (many) { d->file_count = many; d->random = 1; d->valid = 1; }      /* (none of them there: it stays as the list has it) */
            }
        }
    }
    cJSON_Delete(root);
}

/* Hermite curve with per-key slopes (s&box Curve semantics). */
static float eval_curve(const sound_def* d, float t)
{
    if (d->key_count == 0) return 1.0f - t;
    if (t <= d->keys[0].x) return d->keys[0].y;
    for (int i = 0; i + 1 < d->key_count; i++) {
        const sound_key* k0 = &d->keys[i];
        const sound_key* k1 = &d->keys[i + 1];
        if (t > k1->x) continue;
        float dx = k1->x - k0->x;
        if (dx <= 1e-6f) return k1->y;
        float u = (t - k0->x) / dx, u2 = u * u, u3 = u2 * u;
        float h00 = 2 * u3 - 3 * u2 + 1, h10 = u3 - 2 * u2 + u, h01 = -2 * u3 + 3 * u2, h11 = u3 - u2;
        return h00 * k0->y + h10 * dx * k0->out + h01 * k1->y + h11 * dx * k1->in;
    }
    return d->keys[d->key_count - 1].y;
}

static float def_gain(sg_audio* a, const sound_def* d, float distance)
{
    if (!d->attenuation || d->distance <= 0.0f) return 1.0f;
    float t = distance * a->unit_size / d->distance;
    if (t >= 1.0f) return 0.0f;
    if (t < 0.0f) t = 0.0f;
    float g = eval_curve(d, t);
    return g < 0.0f ? 0.0f : (g > 1.0f ? 1.0f : g);
}

static const sound_def* def_get(sg_audio* a, int sound)
{
    if (sound <= 0 || (uint32_t)sound >= a->def_count) return NULL;
    return a->defs[sound].valid ? &a->defs[sound] : NULL;
}

int sg_audio_replace(sg_audio* a, uint32_t sound, const char* path)
{
    if (!a || !path || !sound || sound >= a->def_count || strlen(path) >= SG_AUDIO_PATH) return 0;
    sound_def* d = &a->defs[sound];
    const char* ext = strrchr(path, '.');
    if (ext && !strcmp(ext, ".sound")) {
        /* several files, one of them each time; how loud and how high the game has tuned it stays */
        sound_def* t = (sound_def*)malloc(sizeof *t);
        if (!t) return 0;
        load_def(a, t, path);
        const int ok = t->valid;
        if (ok) {
            memcpy(d->files, t->files, sizeof d->files);
            d->file_count = t->file_count;
            d->random = 1;
            d->next = 0;
            d->valid = 1;
            memset(d->cached, 0, sizeof d->cached);
            memset(d->stream, 0, sizeof d->stream);
            memset(d->sized, 0, sizeof d->sized);
        }
        free(t);
        return ok;
    }
    snprintf(d->files[0], SG_AUDIO_PATH, "%s", path);
    d->file_count = 1;
    d->next = 0;
    d->sized[0] = d->cached[0] = d->stream[0] = 0;
    d->valid = 1;
    return 1;
}

/* Keeps file i of d decoded in memory: the resource manager holds its data buffer while it is registered, so voices
   (MA_SOUND_FLAG_DECODE, the same name) share it and only the first play (or the preload) decodes. */
static void cache_file(sg_audio* a, sound_def* d, int i)
{
    if (d->cached[i] || d->stream[i] || !a->engine_ok) return;
    d->cached[i] = 1;   /* also on failure: don't retry every play */
    if (ma_resource_manager_register_file(ma_engine_get_resource_manager(&a->engine), d->files[i],
                                          MA_RESOURCE_MANAGER_DATA_SOURCE_FLAG_DECODE) == MA_SUCCESS)
        a->cached_files++;
    else
        fprintf(stderr, "[sgpu audio] can't decode %s\n", d->files[i]);
}

#ifdef __EMSCRIPTEN__
#include <emscripten.h>
/* the page hears which sound files the game asks for and whether they are there yet (web/js/stream.js fetches a
   sound that is on its way ahead of its turn): Module.sgpuSoundWanted(path, pending) */
EM_JS(void, js_sound_wanted, (const char* path, int pending), {
    if (Module.sgpuSoundWanted) { try { Module.sgpuSoundWanted(UTF8ToString(path), pending); } catch (e) { console.error(e); } }
});
#endif

/* A file larger than this is streamed as it plays, not kept decoded: SG_AUDIO_STREAM_BYTES of PCM or FLAC, an eighth
   of it of MP3 or Ogg (a minute of music is under a megabyte there, and 20 MB decoded). */
static long stream_bytes(const char* file)
{
    const char* ext = strrchr(file, '.');
    int lossy = ext && (!strcmp(ext, ".mp3") || !strcmp(ext, ".ogg") || !strcmp(ext, ".MP3") || !strcmp(ext, ".OGG"));
    return (long)(lossy ? SG_AUDIO_STREAM_BYTES / 8 : SG_AUDIO_STREAM_BYTES);
}

/* 1: file i of d is there, and whether it streams is known; 0: it is on its way (empty) or gone */
static int file_ready(sound_def* d, int i)
{
    if (d->sized[i]) return 1;
    long bytes = file_bytes(d->files[i]);
    if (bytes <= 0) return 0;
    d->sized[i] = 1;
    d->stream[i] = bytes > stream_bytes(d->files[i]);
    return 1;
}

/* The file of d to play now, and how a voice is to open it: decoded and shared (kept by the resource manager), or, a
   long one (music), streamed from the disk as it plays. NULL: the file is on its way (empty: sgpu.h
   sg_game_file_changed), nothing plays and nothing is remembered about it. */
static const char* pick_file(sg_audio* a, sound_def* d, ma_uint32* how)
{
    int i;
    if (d->file_count == 1) i = 0;
    else if (d->random) { a->rng = a->rng * 1664525u + 1013904223u; i = (int)((a->rng >> 8) % (uint32_t)d->file_count);
        /* never the same one twice running, also when several sounds of the list share these files */
        uint32_t h = 2166136261u;
        for (const char* c = d->files[0]; *c; c++) h = (h ^ (unsigned char)*c) * 16777619u;
        unsigned char* last = &a->last_file[h % sizeof a->last_file];
        if (*last == i + 1) i = (i + 1) % d->file_count;
        *last = (unsigned char)(i + 1);
    }
    else { i = d->next++ % d->file_count; }
    if (!file_ready(d, i)) {
#ifdef __EMSCRIPTEN__
        js_sound_wanted(d->files[i], 1);
#endif
        return NULL;
    }
    cache_file(a, d, i);
    *how = (d->stream[i] ? MA_SOUND_FLAG_STREAM : MA_SOUND_FLAG_DECODE) | MA_SOUND_FLAG_NO_SPATIALIZATION;
    return a->picked = d->files[i];
}

int sg_audio_variants(sg_audio* a, uint32_t sound) { const sound_def* d = def_get(a, (int)sound); return d ? d->file_count : 0; }
const char* sg_audio_picked(sg_audio* a) { return a->picked; }

/* Distance attenuation from a range (plain audio files, sg_audio.h): full within range / 20, then near / d, faded out
   from 0.6 range to range. */
static float range_gain(float d, float range)
{
    if (range <= 0.0f) return 1.0f;
    if (d >= range) return 0.0f;
    float n0 = range * 0.05f;
    float g = d > n0 ? n0 / d : 1.0f;
    float t = (d - 0.6f * range) / (0.4f * range);
    if (t > 0.0f) g *= 1.0f - t * t * (3.0f - 2.0f * t);
    return g;
}

/* Volume and pan for a listener-space position (x right, y up, z ahead). range: see range_gain (a .sound file's own
   falloff curve wins). Behind the listener a source is up to 3 dB quieter (front/back, beyond the stereo pan). */
static void place(sg_audio* a, const sound_def* d, int flat, float x, float y, float z, float range, float* gain, float* pan)
{
    *gain = 1.0f;
    *pan = 0.0f;
    if (flat || d->ui) return;
    float len = sqrtf(x * x + y * y + z * z);
    if (d->attenuation && d->distance > 0.0f) *gain = def_gain(a, d, len);
    else *gain = range_gain(len, range);
    if (len > 1e-4f) {
        *pan = x / len;
        float behind = -z / len;
        if (behind > 0.0f) *gain *= 1.0f - 0.29f * behind;
    }
}

static void world_to_listener(sg_audio* a, float* x, float* y, float* z)
{
    float px = *x - a->listener_pos[0], py = *y - a->listener_pos[1], pz = *z - a->listener_pos[2];
    float fx = a->listener_fwd[0], fy = a->listener_fwd[1], fz = a->listener_fwd[2];
    float fl = sqrtf(fx * fx + fy * fy + fz * fz);
    if (fl < 1e-6f) { fx = 0; fy = 0; fz = 1; } else { fx /= fl; fy /= fl; fz /= fl; }
    /* right = forward × up(0,1,0) */
    float rx = -fz, ry = 0.0f, rz = fx;
    float rl = sqrtf(rx * rx + rz * rz);
    if (rl < 1e-6f) { rx = 1; rz = 0; } else { rx /= rl; rz /= rl; }
    /* up = right × forward */
    float ux = ry * fz - rz * fy, uy = rz * fx - rx * fz, uz = rx * fy - ry * fx;
    *x = px * rx + py * ry + pz * rz;
    *y = px * ux + py * uy + pz * uz;
    *z = px * fx + py * fy + pz * fz;
}

/* ------------------------------------------------------------------ what stands between, and the room (audio.h) */

static void shape_process(ma_node* node, const float** in, ma_uint32* in_frames, float** out, ma_uint32* out_frames)
{
    shape_node* n = (shape_node*)node;
    const float a = n->alpha, send = n->send;
    const float* src = in[0];
    float* dry = out[0];
    float* wet = out[1];
    const ma_uint32 frames = *out_frames;
    (void)in_frames;
    if (a >= 0.999f) {
        memcpy(dry, src, (size_t)frames * 2 * sizeof(float));
        if (frames) for (int c = 0; c < 2; c++) n->z1[c] = n->z2[c] = src[(frames - 1) * 2 + c];
    } else {
        for (ma_uint32 i = 0; i < frames; i++)
            for (int c = 0; c < 2; c++) {
                n->z1[c] += a * (src[i * 2 + c] - n->z1[c]);
                n->z2[c] += a * (n->z1[c] - n->z2[c]);
                dry[i * 2 + c] = n->z2[c];
            }
    }
    if (send > 0.001f) for (ma_uint32 i = 0; i < frames * 2; i++) wet[i] = dry[i] * send;
    else memset(wet, 0, (size_t)frames * 2 * sizeof(float));
}

/* continuous: a strip whose sounds all ended is still processed every period. Without it miniaudio stops pulling it,
   and a strip with two output buses (the mix, the room) then loses the first period of the next sound attached to it:
   a short one-shot (a 2 ms click) after the slot's first was exact silence (audio-lab's report). */
static ma_node_vtable g_shape_vtable = { shape_process, NULL, 1, 2, MA_NODE_FLAG_CONTINUOUS_PROCESSING };

static void reverb_process(ma_node* node, const float** in, ma_uint32* in_frames, float** out, ma_uint32* out_frames)
{
    reverb_node* r = (reverb_node*)node;
    const float* src = in[0];
    float* dst = out[0];
    const ma_uint32 frames = *out_frames;
    (void)in_frames;
    const float ease = 1.0f - expf(-(float)frames / (r->rate * 0.3f));
    r->rt_now += (r->rt60 - r->rt_now) * ease;
    r->wet_now += (r->wet - r->wet_now) * ease;
    float back[RV_COMBS];
    const float rt = r->rt_now > 0.08f ? r->rt_now : 0.08f;
    for (int i = 0; i < RV_COMBS; i++) back[i] = powf(10.0f, -3.0f * ((float)r->comb_len[0][i] / r->rate) / rt);
    int late = (int)(r->predelay * r->rate);
    if (late < 0) late = 0;
    if (late > r->pre_len - 1) late = r->pre_len - 1;
    const float damp = 0.3f, wet = r->wet_now * 3.0f;
    for (ma_uint32 f = 0; f < frames; f++) {
        r->pre[r->pre_at] = (src[f * 2] + src[f * 2 + 1]) * 0.015f;
        int at = r->pre_at - late;
        if (at < 0) at += r->pre_len;
        const float x = r->pre[at] + 1e-18f;
        r->pre_at = r->pre_at + 1 == r->pre_len ? 0 : r->pre_at + 1;
        for (int c = 0; c < 2; c++) {
            float sum = 0.0f;
            for (int i = 0; i < RV_COMBS; i++) {
                float* line = r->comb[c][i];
                const int p = r->comb_at[c][i];
                const float y = line[p];
                r->comb_lp[c][i] = y * (1.0f - damp) + r->comb_lp[c][i] * damp;
                line[p] = x + r->comb_lp[c][i] * back[i];
                r->comb_at[c][i] = p + 1 == r->comb_len[c][i] ? 0 : p + 1;
                sum += y;
            }
            for (int i = 0; i < RV_ALLPASS; i++) {
                float* line = r->ap[c][i];
                const int p = r->ap_at[c][i];
                const float y = line[p];
                line[p] = sum + y * 0.5f;
                sum = y - sum;
                r->ap_at[c][i] = p + 1 == r->ap_len[c][i] ? 0 : p + 1;
            }
            dst[f * 2 + c] = sum * wet;
        }
    }
}

/* continuous: the room rings on after the last sound that fed it ended */
static ma_node_vtable g_reverb_vtable = { reverb_process, NULL, 1, 1, MA_NODE_FLAG_CONTINUOUS_PROCESSING };

static void reverb_free(reverb_node* r)
{
    if (!r) return;
    for (int c = 0; c < 2; c++) {
        for (int i = 0; i < RV_COMBS; i++) free(r->comb[c][i]);
        for (int i = 0; i < RV_ALLPASS; i++) free(r->ap[c][i]);
    }
    free(r->pre);
    free(r);
}

static void reverb_make(sg_audio* a)
{
    static const int combs[RV_COMBS] = { 1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617 }, passes[RV_ALLPASS] = { 556, 441, 341, 225 };
    reverb_node* r = (reverb_node*)calloc(1, sizeof *r);
    if (!r) return;
    r->rate = (float)ma_engine_get_sample_rate(&a->engine);
    const float scale = r->rate / 44100.0f;
    int ok = 1;
    for (int c = 0; c < 2; c++) {
        for (int i = 0; i < RV_COMBS; i++) {
            r->comb_len[c][i] = (int)((float)(combs[i] + c * 23) * scale);
            r->comb[c][i] = (float*)calloc((size_t)r->comb_len[c][i], sizeof(float));
            ok &= r->comb[c][i] != NULL;
        }
        for (int i = 0; i < RV_ALLPASS; i++) {
            r->ap_len[c][i] = (int)((float)(passes[i] + c * 23) * scale);
            r->ap[c][i] = (float*)calloc((size_t)r->ap_len[c][i], sizeof(float));
            ok &= r->ap[c][i] != NULL;
        }
    }
    r->pre_len = (int)(r->rate * 0.12f);
    r->pre = (float*)calloc((size_t)r->pre_len, sizeof(float));
    ok &= r->pre != NULL;
    r->rt60 = r->rt_now = 0.5f;
    ma_uint32 channels = 2;
    ma_node_config nc = ma_node_config_init();
    nc.vtable = &g_reverb_vtable;
    nc.pInputChannels = &channels;
    nc.pOutputChannels = &channels;
    if (!ok || ma_node_init(ma_engine_get_node_graph(&a->engine), &nc, NULL, &r->base) != MA_SUCCESS) { reverb_free(r); return; }
    ma_node_attach_output_bus(&r->base, 0, stereo_out(a), 0);
    a->reverb = r;
}

/* a strip: bus 0 to the mix, bus 1 to the room */
static shape_node* strip_make(sg_audio* a)
{
    if (!a->engine_ok) return NULL;
    shape_node* n = (shape_node*)calloc(1, sizeof *n);
    if (!n) return NULL;
    ma_uint32 in = 2, outs[2] = { 2, 2 };
    ma_node_config nc = ma_node_config_init();
    nc.vtable = &g_shape_vtable;
    nc.pInputChannels = &in;
    nc.pOutputChannels = outs;
    n->alpha = 1.0f;
    if (ma_node_init(ma_engine_get_node_graph(&a->engine), &nc, NULL, &n->base) != MA_SUCCESS) { free(n); return NULL; }
    ma_node_attach_output_bus(&n->base, 0, stereo_out(a), 0);
    if (a->reverb) ma_node_attach_output_bus(&n->base, 1, &a->reverb->base, 0);
    return n;
}

static float strip_alpha(sg_audio* a, float cut)
{
    return cut >= 19000.0f ? 1.0f : 1.0f - expf(-6.2831853f * cut / (float)ma_engine_get_sample_rate(&a->engine));
}

static slot_voice* voice_of(sg_audio* a, int owner)
{
    return owner >= SG_AUDIO_SLOT_SHOT && owner < SG_AUDIO_SLOT_SHOT + (int)a->voice_count ? &a->voices[owner - SG_AUDIO_SLOT_SHOT] : NULL;
}

static float shape_gain_of(sg_audio* a, slot_voice* v)
{
    return v && v->shape && a->now - v->shape_seen < 0.5 ? v->shape_gain : 1.0f;
}

/* the slot's strip, made on its first positional record: what already sounds in the slot is put through it */
static void shape_make(sg_audio* a, slot_voice* v, int slot)
{
    if (v->shape) return;
    shape_node* n = strip_make(a);
    if (!n) return;
    v->shape = n;
    v->shape_gain = v->shape_gain_to = 1.0f;
    v->shape_cut = v->shape_cut_to = 20000.0f;
    v->shape_send = v->shape_send_to = 0.0f;
    if (v->loop_active && v->loop_sp < 0) ma_node_attach_output_bus((ma_node*)&v->loop, 0, &n->base, 0);
    if (v->shot >= 0 && a->shots[v->shot].used && a->shots[v->shot].slot == SG_AUDIO_SLOT_SHOT + slot && a->shots[v->shot].sp < 0)
        ma_node_attach_output_bus((ma_node*)&a->shots[v->shot].sound, 0, &n->base, 0);
}

static void shape_apply(sg_audio* a, slot_voice* v, int slot)
{
    if (!v->shape) return;
    v->shape->alpha = strip_alpha(a, v->shape_cut);
    v->shape->send = v->shape_send;
    if (v->loop_active) ma_sound_set_volume(&v->loop, v->loop_volume * v->shape_gain);
    if (v->shot >= 0 && a->shots[v->shot].used && a->shots[v->shot].slot == SG_AUDIO_SLOT_SHOT + slot)
        ma_sound_set_volume(&a->shots[v->shot].sound, a->shots[v->shot].base * v->shape_gain);
}

/* What a source comes to that is hidden from the listener (0..1), comes round to them by a bounce (0..1) and is far
   metres off: the gain and the cutoff of the louder and brighter of what gets through and what comes round, and how
   much of it the room answers (nothing of what only gets through; of the rest, more the further off it is). */
static void path_shape(float hidden, float bounce, float metres, float* gain, float* cut, float* send)
{
    hidden = hidden < 0.0f ? 0.0f : hidden > 1.0f ? 1.0f : hidden;
    bounce = bounce < 0.0f ? 0.0f : bounce > 1.0f ? 1.0f : bounce;
    const float through = 1.0f + (SG_AUDIO_HIDDEN_GAIN - 1.0f) * hidden * hidden;
    const float through_cut = expf(logf(20000.0f) + (logf(SG_AUDIO_HIDDEN_CUT) - logf(20000.0f)) * hidden);
    const float round = 0.6f * sqrtf(bounce), round_cut = 1200.0f + 4800.0f * bounce;
    *gain = hidden <= 0.0f || through >= round ? through : round;
    *cut = hidden <= 0.0f ? 20000.0f : bounce > 0.0f && round_cut > through_cut ? round_cut : through_cut;
    const float reaches = 1.0f - hidden > bounce ? 1.0f - hidden : bounce;
    float t = (metres - 1.5f) / 13.5f;
    t = t < 0.0f ? 0.0f : t > 1.0f ? 1.0f : t;
    *send = reaches * (0.3f + 0.7f * t * t * (3.0f - 2.0f * t));
}

/* a voice slot told how it is to sound now (a shape record, or a positional sound record) */
static void slot_shape(sg_audio* a, slot_voice* v, int slot, float gain, float cut, float send)
{
    shape_make(a, v, slot);
    if (!v->shape) return;
    if (!(cut > 0.0f) || cut > 20000.0f) cut = 20000.0f;
    if (cut < 60.0f) cut = 60.0f;
    shot_voice* s = v->shot >= 0 && a->shots[v->shot].used && a->shots[v->shot].slot == SG_AUDIO_SLOT_SHOT + slot ? &a->shots[v->shot] : NULL;
    /* nothing shaped it of late, or what sounds in it has only just begun: no easing from what it was */
    int fresh = a->now - v->shape_seen >= 0.5 || (!v->loop_active && !s) || (s && a->now - s->born < 0.05);
    v->shape_gain_to = gain < 0.0f ? 0.0f : gain > 4.0f ? 4.0f : gain;
    v->shape_cut_to = cut;
    v->shape_send_to = send < 0.0f ? 0.0f : send > 1.0f ? 1.0f : send;
    v->shape_seen = a->now;
    if (fresh) { v->shape_gain = v->shape_gain_to; v->shape_cut = cut; v->shape_send = v->shape_send_to; shape_apply(a, v, slot); }
}

/* the strip a one-shot of nobody's goes through: one of sixteen, by its cutoff (open, 5 kHz, 2 kHz, 800 Hz) and by
   how much of it the room answers (none, a third, two thirds, all); NULL: open and unanswered, straight to the mix */
static shape_node* shared_strip(sg_audio* a, float cut, float send)
{
    static const float cuts[4] = { 20000.0f, 5000.0f, 2000.0f, 800.0f }, sends[4] = { 0.0f, 0.33f, 0.66f, 1.0f };
    int c = cut > 9000.0f ? 0 : cut > 3500.0f ? 1 : cut > 1300.0f ? 2 : 3;
    int s = send < 0.1f ? 0 : send < 0.5f ? 1 : send < 0.83f ? 2 : 3;
    if ((!c && !s) || !a->engine_ok) return NULL;
    if (!a->shared[c][s]) {
        shape_node* n = strip_make(a);
        if (!n) return NULL;
        n->alpha = strip_alpha(a, cuts[c]);
        n->send = sends[s];
        a->shared[c][s] = n;
    }
    return a->shared[c][s];
}

/* ------------------------------------------------------------------ the spatial renderer's node (spatial.c)
 * SG_SPATIAL_SOURCES stereo input buses (a voice's ma_sound attaches to the bus of its source index: decoding,
 * pitch, fades and loops stay miniaudio's), two stereo outputs: the rendered mix to the endpoint, and the send to the
 * legacy room reverb for sources the simulation has said nothing about. */
typedef struct spatial_node { ma_node_base base; sg_spatial* sp; } spatial_node;

static void spatial_process(ma_node* node, const float** in, ma_uint32* in_frames, float** out, ma_uint32* out_frames)
{
    (void)in_frames;
    spatial_node* n = (spatial_node*)node;
    sg_spatial_process(n->sp, (const float* const*)in, *out_frames, out[0], out[1]);
}

static ma_node_vtable g_spatial_vtable = { spatial_process, NULL, SG_SPATIAL_SOURCES, 2, MA_NODE_FLAG_CONTINUOUS_PROCESSING };

static void spatial_make(sg_audio* a, const sg_audio_desc* desc, int synchronous, int capture)
{
    sg_spatial_config c = { 0 };
    c.fixed_budget = capture;   /* a capture never sheds work by the clock: two runs give the same WAV */
    const char* stress = getenv("SGPU_AUDIO_SPATIAL_STRESS");   /* tests: make the renderer this much heavier */
    c.stress = stress ? atoi(stress) : 0;
    c.hrtf = desc->hrtf != 0;
    c.ir_seconds = desc->ir_seconds;
    c.speakers = a->channels == 6 ? 6 : 0;
    c.synchronous = synchronous;
    a->spatial = sg_spatial_create(&c);
    if (!a->spatial) { fprintf(stderr, "[sgpu audio] the spatial renderer could not start; positional sounds use the legacy path\n"); return; }
    spatial_node* n = (spatial_node*)calloc(1, sizeof *n);
    ma_uint32 ins[SG_SPATIAL_SOURCES], outs[2] = { (ma_uint32)a->channels, 2 };
    for (int i = 0; i < SG_SPATIAL_SOURCES; i++) ins[i] = 2;
    ma_node_config nc = ma_node_config_init();
    nc.vtable = &g_spatial_vtable;
    nc.inputBusCount = SG_SPATIAL_SOURCES;
    nc.outputBusCount = 2;
    nc.pInputChannels = ins;
    nc.pOutputChannels = outs;
    if (!n || ma_node_init(ma_engine_get_node_graph(&a->engine), &nc, NULL, &n->base) != MA_SUCCESS) {
        free(n);
        sg_spatial_destroy(a->spatial);
        a->spatial = NULL;
        return;
    }
    n->sp = a->spatial;
    ma_node_attach_output_bus(&n->base, 0, ma_engine_get_endpoint(&a->engine), 0);
    if (a->reverb) ma_node_attach_output_bus(&n->base, 1, &a->reverb->base, 0);
    a->snode = n;
    a->doppler = !desc->no_doppler;
    a->sp_asleep = desc->asleep;
    a->sp_even = desc->even;
    a->sp_closed = 1.0f;
}

void sg_audio_set_closed(sg_audio* a, float closed) { if (a) a->sp_closed = closed < 0.0f ? 0.0f : closed > 1.0f ? 1.0f : closed; }

void sg_audio_set_room_strength(sg_audio* a, float strength) { if (a && a->spatial) sg_spatial_set_strength(a->spatial, strength, 1); }

sg_spatial* sg_audio_spatial(struct sg_audio* a)
{
    return a ? a->spatial : NULL;
}

/* the gain a source gets by distance alone (the .sound falloff curve, or the range), without the legacy front/back */
static float distance_gain(sg_audio* a, const sound_def* d, float len, float range)
{
    if (d->attenuation && d->distance > 0.0f) return def_gain(a, d, len);
    return range_gain(len, range);
}

static float metres_of(sg_audio* a, float x, float y, float z)
{
    return sqrtf(x * x + y * y + z * z) * a->unit_size * 0.0254f;
}

static float shot_loudness(const sg_audio* a, const shot_voice* v);

/* how loud what sounds through renderer source idx is now; 0: nobody does, a loop: louder than anything */
static float spatial_held(const sg_audio* a, int idx)
{
    float most = 0.0f;
    for (int i = 0; i < SG_AUDIO_MAX_SHOTS; i++) {
        const shot_voice* s = &a->shots[i];
        if (!s->used || s->sp != idx) continue;
        const float l = shot_loudness(a, s) + 1e-6f;
        if (l > most) most = l;
    }
    for (uint32_t k = 0; k < a->voice_count; k++)
        if ((a->voices[k].loop_active || a->voices[k].loop_fading) && a->voices[k].loop_sp == idx) return 1e9f;
    for (uint32_t k = 0; k < a->slot_count; k++)
        if ((a->slots[k].loop_active || a->slots[k].loop_fading) && a->slots[k].loop_sp == idx) return 1e9f;
    return most;
}

/* a renderer-local source (free field): one that is free, else the one whose sound is the quietest now (*held) */
static int spatial_local(sg_audio* a, float* held)
{
    const int count = SG_SPATIAL_SOURCES - SG_SPATIAL_MAX_SOURCES;
    int best = SG_SPATIAL_MAX_SOURCES;
    float least = 2e9f;
    for (int n = 0; n < count && least > 0.0f; n++) {
        const int idx = SG_SPATIAL_MAX_SOURCES + (int)(a->sp_local++ % (uint32_t)count);
        const float h = spatial_held(a, idx);
        if (h < least) { least = h; best = idx; }
    }
    if (held) *held = least;
    return best;
}

/* the renderer's source index for a record: the simulation's (b bit 28: a >> 20, gen in bits 29..31), else one of the
   renderer-local ones (free field) */
static int spatial_index(sg_audio* a, const sg_event* ev, uint32_t* gen3, int* acoustic)
{
    *gen3 = 0;
    *acoustic = 0;
    if (ev && (ev->b & SG_AUDIO_ACOUSTIC) && !(ev->b & SG_AUDIO_CHANNEL)) {
        uint32_t idx = ev->a >> SG_AUDIO_SLOT_SHIFT;
        if (idx < SG_SPATIAL_MAX_SOURCES) {
            *gen3 = (ev->b >> SG_AUDIO_ACOUSTIC_GEN_SHIFT) & 7u;
            *acoustic = 1;
            return (int)idx;
        }
    }
    return spatial_local(a, NULL);
}

/* the ma_sound of what holds a renderer source now */
static void spatial_evict(sg_audio* a, int idx);

/* does a positional sound that begins now go into the spatial renderer? */
static int spatial_on(const sg_audio* a) { return a->spatial && !a->sp_asleep; }

/* listener space (the camera's) -> head frame metres: the camera's own, or the ear's, upright and turned as the camera is */
static void spatial_head(const sg_audio* a, float x, float y, float z, float out[3])
{
    const float k = a->unit_size * 0.0254f;
    out[0] = x * k; out[1] = y * k; out[2] = z * k;
    if (a->now >= a->ear_until) return;
    const float* u = a->ear_up;
    float f[3] = { -u[0] * u[2], -u[1] * u[2], 1.0f - u[2] * u[2] };   /* ahead, laid flat */
    float fl = sqrtf(f[0] * f[0] + f[1] * f[1] + f[2] * f[2]);
    if (fl < 1e-3f) {   /* it looks straight down (or up): the top of the picture is ahead */
        f[0] = -u[0] * u[1]; f[1] = 1.0f - u[1] * u[1]; f[2] = -u[2] * u[1];
        fl = sqrtf(f[0] * f[0] + f[1] * f[1] + f[2] * f[2]);
        if (fl < 1e-3f) return;
    }
    for (int i = 0; i < 3; i++) f[i] /= fl;
    const float r[3] = { u[1] * f[2] - u[2] * f[1], u[2] * f[0] - u[0] * f[2], u[0] * f[1] - u[1] * f[0] };
    const float d[3] = { x - a->ear[0], y - a->ear[1], z - a->ear[2] };
    out[0] = k * (d[0] * r[0] + d[1] * r[1] + d[2] * r[2]);
    out[1] = k * (d[0] * u[0] + d[1] * u[1] + d[2] * u[2]);
    out[2] = k * (d[0] * f[0] + d[1] * f[1] + d[2] * f[2]);
}

/* where a spatial voice's position goes; how loud its distance leaves it is counted from the camera */
static float spatial_place(sg_audio* a, int idx, const sound_def* d, float x, float y, float z, float range, float send)
{
    float pos[3];
    spatial_head(a, x, y, z, pos);
    const float len = sqrtf(x * x + y * y + z * z);
    float g = distance_gain(a, d, len, range);
    if (a->sp_even > 0.0f) {   /* the room answers alike wherever the source is, the direct sound falls: their sum stays */
        const float far_ = sg_spatial_strength(a->spatial) * a->sp_closed * sqrtf(pos[0] * pos[0] + pos[1] * pos[1] + pos[2] * pos[2]) / a->sp_even;
        g /= sqrtf(1.0f + far_ * far_);
    }
    sg_spatial_voice_set(a->spatial, (uint32_t)idx, pos, g, send, a->now);
    return g;
}

/* a voice's sound into renderer source idx (whatever held it goes back to the legacy path); returns the serial */
static uint32_t spatial_take(sg_audio* a, ma_sound* snd, int idx, uint32_t gen3, int acoustic, float x, float y, float z)
{
    spatial_evict(a, idx);
    float pos[3];
    spatial_head(a, x, y, z, pos);
    uint32_t serial = sg_spatial_voice_begin_at(a->spatial, (uint32_t)idx, gen3, acoustic, a->doppler, pos);
    ma_sound_set_pan(snd, 0.0f);
    ma_node_attach_output_bus((ma_node*)snd, 0, &a->snode->base, (ma_uint32)idx);
    return serial;
}

static void shot_free(sg_audio* a, shot_voice* v)
{
    if (!v->used) return;
    if (v->sp >= 0 && a->spatial && sg_spatial_voice_live(a->spatial, (uint32_t)v->sp, v->sp_serial)) sg_spatial_voice_end(a->spatial, (uint32_t)v->sp);
    v->sp = -1;
    ma_sound_uninit(&v->sound);
    v->used = 0;
}

/* how loud a one-shot is at the listener now: its level by distance (what the voice budget compares) */
static float shot_loudness(const sg_audio* a, const shot_voice* v)
{
    float l = v->sp >= 0 ? v->level * v->sp_gain : v->base;
    if (v->free_at > 0 || v->cut_at > 0) l *= 0.25f;   /* already on its way out */
    if (v->slot >= 0) l *= 2.0f;                       /* a slot's or a channel's voice: the game follows it */
    const double age = a->now - v->born;
    if (age > 0.5) l *= (float)(0.5 / age);            /* a long tail is mostly heard already */
    return l;
}

/* The voice budget: a free voice, else the quietest one if it is quieter than the newcomer (loudness x distance),
   else -1: the newcomer is the quietest and is not played. Two hundred footsteps at once keep the loudest
   SG_AUDIO_MAX_SHOTS; loops, streams and the rest of the mix are never touched. */
static void fate_of(sg_audio* a, uint32_t serial, uint8_t fate)
{
    sg_audio_note* n = &a->notes[serial % SG_AUDIO_NOTES];
    if (serial && n->serial == serial) n->fate = fate;
}
static int shot_alloc(sg_audio* a, float loud)
{
    for (int i = 0; i < SG_AUDIO_MAX_SHOTS; i++) if (!a->shots[i].used) return i;
    int victim = -1;
    float least = loud;
    for (int i = 0; i < SG_AUDIO_MAX_SHOTS; i++) {
        const float l = shot_loudness(a, &a->shots[i]);
        if (l < least) { least = l; victim = i; }
    }
    if (victim < 0) { a->shots_dropped++; a->counts.no_room++; return -1; }
    a->shots_stolen++;
    a->counts.taken++;
    fate_of(a, a->shots[victim].serial, SG_FATE_LOUDER);
    shot_free(a, &a->shots[victim]);
    return victim;
}

/* SGPU_AUDIO_TRACE=1: every loop as it begins, and as it is dropped because nothing refreshed it */
static int loop_trace(void) { static int on = -1; if (on < 0) { const char* e = getenv("SGPU_AUDIO_TRACE"); on = e && e[0] == '1'; } return on == 1; }
static int play_shot(sg_audio* a, int sound, int flat, float x, float y, float z, float range, float volume, float pitch, int slot,
                     float through, float cut, float send, const sg_event* ev)
{
    sound_def* d = (sound_def*)def_get(a, sound);
    static int trace = -1;   /* SGPU_AUDIO_TRACE=1: every one-shot as it starts */
    if (trace < 0) { const char* e = getenv("SGPU_AUDIO_TRACE"); trace = e && e[0] == '1'; }
    if (trace) fprintf(stderr, "[audio] t %.3f one-shot %d%s at (%.0f %.0f %.0f) vol %.2f range %.0f slot %d\n", a->now, sound, d ? "" : " (no such sound)", x, y, z, volume, range, slot);
    a->counts.asked++;
    if (++a->serial == 0) a->serial = 1;
    sg_audio_note* note = &a->notes[a->serial % SG_AUDIO_NOTES];
    *note = (sg_audio_note){ .serial = a->serial, .fate = SG_FATE_NO_FILE, .gain = 1.0f };
    if (!d || !a->engine_ok) { a->counts.no_file++; return -1; }
    float gain, pan;
    place(a, d, flat, x, y, z, range, &gain, &pan);
    if (!flat && !d->ui) { note->metres = sqrtf(x * x + y * y + z * z) * a->unit_size * 0.0254f; note->gain = gain; note->pan = pan; }
    note->fate = SG_FATE_NO_ROOM;
    int i = shot_alloc(a, d->volume * volume * (flat || d->ui ? 1.0f : gain) * (slot >= 0 ? 2.0f : 1.0f));
    if (i < 0) return -1;
    note->fate = SG_FATE_NO_FILE;
    shot_voice* v = &a->shots[i];
    ma_uint32 flags = 0;
    const char* file = pick_file(a, d, &flags);
    if (!file || sound_init(a, file, NULL, flags, &v->sound) != MA_SUCCESS) { a->counts.no_file++; return -1; }
    v->used = 1;
    v->serial = a->serial;
    note->fate = SG_FATE_PLAYED;
    v->sp = -1;
    v->cut_at = 0;
    v->free_at = 0;
    v->fade = 0;
    v->slot = slot;
    v->born = a->now;
    ma_sound_set_pan_mode(&v->sound, ma_pan_mode_pan);
    ma_sound_set_pan(&v->sound, pan);
    v->level = d->volume * volume;
    v->range = range;
    v->def = sound;
    v->flat = flat || d->ui;
    v->base = v->level * gain;
    slot_voice* shaped = voice_of(a, slot);
    if (spatial_on(a) && ev && !v->flat) {
        /* into the spatial renderer: its level as the game asks, distance and direction are the renderer's */
        uint32_t gen3;
        int acoustic;
        int idx = spatial_index(a, ev, &gen3, &acoustic);
        /* The simulation hands its indices to one-shots in turn (acoustics_events.comp), so in a crowd the next one's is
           still sounding: 48 voice slots leave 16 of them, and every sound of a fight was cut off by the sixteenth after
           it. Who sounds keeps the place; the newcomer is heard without a simulation of its own from a free one, or
           takes the place of whoever is quietest. */
        const float held = slot < 0 && acoustic ? spatial_held(a, idx) : 0.0f;
        if (held > 0.0f) {
            float other;
            const int local = spatial_local(a, &other);
            if (other < held) { idx = local; gen3 = 0; acoustic = 0; a->counts.dry++; }
            if (trace) fprintf(stderr, "[audio] t %.3f place taken: %s\n", a->now, other <= 0.0f ? "a free one" : "from a sounding one");
        }
        a->counts.simulated += acoustic != 0;
        note->hall = acoustic ? SG_HALL_TRACED : SG_HALL_LATE;
        v->sp_serial = spatial_take(a, &v->sound, idx, gen3, acoustic, x, y, z);
        v->sp = idx;
        v->sp_range = range;
        v->sp_gain = spatial_place(a, idx, d, x, y, z, range, send);
        note->gain = v->sp_gain;
        v->base = v->level;
        ma_sound_set_volume(&v->sound, v->base * (shaped ? shape_gain_of(a, shaped) : 1.0f));
    } else if (shaped) {
        /* a slot's one-shot: shaped with the slot (the caller says how it begins) */
        if (shaped->shape) ma_node_attach_output_bus((ma_node*)&v->sound, 0, &shaped->shape->base, 0);
        ma_sound_set_volume(&v->sound, v->base * shape_gain_of(a, shaped));
    } else {
        /* nobody's: what it is as it begins, for as long as it lasts */
        shape_node* strip = flat ? NULL : shared_strip(a, cut, send);
        if (strip) ma_node_attach_output_bus((ma_node*)&v->sound, 0, &strip->base, 0);
        if (!flat) v->base *= through;
        ma_sound_set_volume(&v->sound, v->base);
    }
    ma_sound_set_pitch(&v->sound, d->pitch * (pitch > 0 ? pitch : 1.0f));
    ma_sound_start(&v->sound);
    a->counts.begun++;
    return i;
}

static void stop_sound(ma_sound* s, float fade)
{
    if (fade > 0.0f) ma_sound_stop_with_fade_in_milliseconds(s, (ma_uint64)(fade * 1000.0f));
    else ma_sound_stop(s);
}

/* ------------------------------------------------------------------ loops (slot rows modes 3/4, voice slots) */

static void loop_unspatial(sg_audio* a, slot_voice* v)
{
    if (v->loop_sp >= 0 && a->spatial && sg_spatial_voice_live(a->spatial, (uint32_t)v->loop_sp, v->loop_sp_serial))
        sg_spatial_voice_end(a->spatial, (uint32_t)v->loop_sp);
    v->loop_sp = -1;
}

static void loop_release(sg_audio* a, slot_voice* v)
{
    if (v->loop_active || v->loop_fading) { loop_unspatial(a, v); ma_sound_uninit(&v->loop); v->loop_active = 0; v->loop_fading = 0; }
}

/* a loop of `sound` that follows position, volume and pitch on every call */
static void loop_follow(sg_audio* a, slot_voice* v, int sound, sound_def* def, int flat, float x, float y, float z,
                        float range, float volume, float pitch, const sg_event* ev, float send)
{
    const int spatial = spatial_on(a) && ev && !flat && !def->ui;
    const int sounded = (v->loop_active || v->loop_fading) && v->loop_sound == sound;
    /* a slot whose loop changes between the renderer and the legacy path, or whose simulated index / generation
       changed, starts its loop afresh */
    if (v->loop_active && spatial != (v->loop_sp >= 0)) loop_release(a, v);
    if (v->loop_active && spatial && (ev->b & SG_AUDIO_ACOUSTIC) && !sg_spatial_voice_live(a->spatial, (uint32_t)v->loop_sp, v->loop_sp_serial))
        loop_release(a, v);
    if (!v->loop_active || v->loop_sound != sound) {
        if (sounded) a->counts.loops_anew++;
        loop_release(a, v);
        ma_uint32 flags = 0;
        const char* file = pick_file(a, def, &flags);
        if (file && sound_init(a, file, NULL, flags, &v->loop) == MA_SUCCESS) {
            ma_sound_set_looping(&v->loop, MA_TRUE);
            ma_sound_set_pan_mode(&v->loop, ma_pan_mode_pan);
            ma_sound_set_fade_in_milliseconds(&v->loop, 0.0f, 1.0f, 100);
            if (v->shape && !spatial) ma_node_attach_output_bus((ma_node*)&v->loop, 0, &v->shape->base, 0);
            v->loop_active = 1;
            a->counts.loops++;
            if (loop_trace()) fprintf(stderr, "[audio] t %.3f loop begins: voice %d\n", a->now, (int)(v - a->voices));
            v->loop_sound = sound;
            v->loop_base_volume = def->volume;
            v->loop_sp = -1;
            if (spatial) {
                uint32_t gen3;
                int acoustic;
                int idx = spatial_index(a, ev, &gen3, &acoustic);
                v->loop_sp_serial = spatial_take(a, &v->loop, idx, gen3, acoustic, x, y, z);
                v->loop_sp = idx;
            }
            if (!a->paused) ma_sound_start(&v->loop);
        }
    }
    if (v->loop_active && v->loop_sp >= 0) {
        v->loop_sp_gain = spatial_place(a, v->loop_sp, def, x, y, z, range, send);
        v->loop_volume = v->loop_base_volume * volume;
        ma_sound_set_volume(&v->loop, v->loop_volume * shape_gain_of(a, v));
        ma_sound_set_pitch(&v->loop, def->pitch * (pitch > 0 ? pitch : 1.0f));
    } else if (v->loop_active) {
        float gain, pan;
        place(a, def, flat, x, y, z, range, &gain, &pan);
        ma_sound_set_pan(&v->loop, pan);
        v->loop_volume = v->loop_base_volume * volume * gain;
        ma_sound_set_volume(&v->loop, v->loop_volume * shape_gain_of(a, v));
        ma_sound_set_pitch(&v->loop, def->pitch * (pitch > 0 ? pitch : 1.0f));
    }
}

/* how many updates without a record a loop is given (SGPU_AUDIO_LOOP_UPDATES: tests) */
static int loop_updates(void) { static int n = 0; if (!n) { const char* e = getenv("SGPU_AUDIO_LOOP_UPDATES"); n = e && atoi(e) > 0 ? atoi(e) : SG_AUDIO_LOOP_UPDATES; } return n; }

static void loop_stop(sg_audio* a, slot_voice* v, float fade)
{
    if (!v->loop_active) return;
    stop_sound(&v->loop, fade);
    v->loop_active = 0;
    v->loop_fading = 1;
    v->fading_until = a->now + fade + 0.05;
}

/* stops a one-shot with a fade; it is released when the fade is over */
static void shot_stop(sg_audio* a, shot_voice* s, float fade)
{
    stop_sound(&s->sound, fade);
    s->cut_at = 0;
    s->free_at = a->now + fade + 0.05;
}

/* the one-shot slot k owns (shot_voice.slot == owner), or NULL */
static shot_voice* owned_shot(sg_audio* a, slot_voice* v, int owner)
{
    return v->shot >= 0 && a->shots[v->shot].used && a->shots[v->shot].slot == owner ? &a->shots[v->shot] : NULL;
}

/* A renderer source is taken by a new voice: whatever held it leaves the renderer (straight to the mix, centred) and
   fades out over 60 ms: softer than a slot's one-shot, for here nobody meant to end it. */
static void spatial_evict(sg_audio* a, int idx)
{
    for (int i = 0; i < SG_AUDIO_MAX_SHOTS; i++) {
        shot_voice* s = &a->shots[i];
        if (!s->used || s->sp != idx) continue;
        if (sg_spatial_voice_live(a->spatial, (uint32_t)idx, s->sp_serial)) sg_spatial_voice_end(a->spatial, (uint32_t)idx);
        s->sp = -1;
        ma_sound_set_volume(&s->sound, s->base * s->sp_gain);
        ma_node_attach_output_bus((ma_node*)&s->sound, 0, stereo_out(a), 0);
        if (s->free_at <= 0) { a->counts.pushed++; fate_of(a, s->serial, SG_FATE_LOUDER); shot_stop(a, s, 0.06f); }
    }
    for (uint32_t k = 0; k < a->voice_count; k++) {
        slot_voice* v = &a->voices[k];
        if (!(v->loop_active || v->loop_fading) || v->loop_sp != idx) continue;
        loop_unspatial(a, v);
        ma_sound_set_volume(&v->loop, v->loop_volume * v->loop_sp_gain);
        ma_node_attach_output_bus((ma_node*)&v->loop, 0, stereo_out(a), 0);
        loop_stop(a, v, 0.03f);
    }
}

/* ------------------------------------------------------------------ stream data source */

static ma_result stream_read(ma_data_source* ds, void* out, ma_uint64 frames, ma_uint64* read)
{
    stream_source* s = (stream_source*)ds;
    float* dst = (float*)out;
    uint32_t avail = s->write - s->read;
    uint32_t n = (uint32_t)(frames < avail ? frames : avail);
    for (uint32_t i = 0; i < n; i++) {
        uint32_t at = (s->read + i) % s->capacity;
        dst[i * 2] = s->ring[at * 2];
        dst[i * 2 + 1] = s->ring[at * 2 + 1];
    }
    /* underrun: silence, keep the voice alive */
    for (uint32_t i = n; i < frames; i++) { dst[i * 2] = 0; dst[i * 2 + 1] = 0; }
    __atomic_store_n(&s->read, s->read + n, __ATOMIC_RELEASE);
    *read = frames;
    return MA_SUCCESS;
}

static ma_result stream_seek(ma_data_source* ds, ma_uint64 frame) { (void)ds; (void)frame; return MA_NOT_IMPLEMENTED; }

static ma_result stream_format(ma_data_source* ds, ma_format* format, ma_uint32* channels, ma_uint32* rate, ma_channel* map, size_t cap)
{
    stream_source* s = (stream_source*)ds;
    *format = ma_format_f32;
    *channels = 2;
    *rate = s->sample_rate;
    if (map && cap >= 2) { map[0] = MA_CHANNEL_FRONT_LEFT; map[1] = MA_CHANNEL_FRONT_RIGHT; }
    return MA_SUCCESS;
}

static ma_result stream_cursor(ma_data_source* ds, ma_uint64* cursor) { (void)ds; *cursor = 0; return MA_NOT_IMPLEMENTED; }
static ma_result stream_length(ma_data_source* ds, ma_uint64* length) { (void)ds; *length = 0; return MA_NOT_IMPLEMENTED; }

static ma_data_source_vtable g_stream_vtable = { stream_read, stream_seek, stream_format, stream_cursor, stream_length, NULL, 0 };

static void stream_stop(sg_audio* a, int k)
{
    if (a->stream_active[k]) {
        ma_sound_uninit(&a->stream_sound[k]);
        ma_data_source_uninit(&a->stream[k].base);
        a->stream_active[k] = 0;
    }
    a->stream[k].read = a->stream[k].write = 0;
}

static int stream_start(sg_audio* a, int k, uint32_t rate)
{
    stream_stop(a, k);
    if (!a->engine_ok) return 0;
    stream_source* s = &a->stream[k];
    if (!s->ring) {
        s->capacity = SG_AUDIO_STREAM_FRAMES;
        s->ring = (float*)calloc((size_t)s->capacity * 2, sizeof(float));
        if (!s->ring) return 0;
    }
    s->sample_rate = rate;
    ma_data_source_config cfg = ma_data_source_config_init();
    cfg.vtable = &g_stream_vtable;
    if (ma_data_source_init(&cfg, &s->base) != MA_SUCCESS) return 0;
    if (sound_init(a, NULL, s, MA_SOUND_FLAG_NO_SPATIALIZATION, &a->stream_sound[k]) != MA_SUCCESS) {
        ma_data_source_uninit(&s->base);
        return 0;
    }
    if (!a->paused) ma_sound_start(&a->stream_sound[k]);
    a->stream_active[k] = 1;
    return 1;
}

/* ------------------------------------------------------------------ capture (offline render of the mix into a WAV) */

static void capture_header(sg_audio* a)
{
    uint32_t rate = ma_engine_get_sample_rate(&a->engine);
    const uint32_t fb = (uint32_t)a->channels * 4u;   /* bytes per frame */
    uint32_t data = (uint32_t)(a->capture_frames * fb);
    uint8_t h[44];
    memcpy(h, "RIFF", 4);
    uint32_t v = 36 + data; memcpy(h + 4, &v, 4);
    memcpy(h + 8, "WAVEfmt ", 8);
    v = 16; memcpy(h + 16, &v, 4);
    uint16_t w = 3; memcpy(h + 20, &w, 2);          /* IEEE float */
    w = (uint16_t)a->channels; memcpy(h + 22, &w, 2);   /* stereo, or 5.1 in WAVE order FL FR FC LFE SL SR */
    memcpy(h + 24, &rate, 4);
    v = rate * fb; memcpy(h + 28, &v, 4);
    w = (uint16_t)fb; memcpy(h + 32, &w, 2);
    w = 32; memcpy(h + 34, &w, 2);
    memcpy(h + 36, "data", 4);
    memcpy(h + 40, &data, 4);
    fseek(a->capture, 0, SEEK_SET);
    fwrite(h, 1, sizeof h, a->capture);
    fseek(a->capture, 0, SEEK_END);
}

/* the mix of dt seconds, pulled from the engine as an output device would */
static void capture_step(sg_audio* a, double dt)
{
    if (!a->capture || !a->engine_ok || a->paused || dt <= 0) return;
    a->capture_due += dt * (double)ma_engine_get_sample_rate(&a->engine);
    uint64_t frames = (uint64_t)(a->capture_due + 1e-6);   /* (1/144 s x 48000 is not exact in binary) */
    a->capture_due -= (double)frames;
    float buf[6 * 1024];
    while (frames) {
        ma_uint64 n = frames < 1024 ? frames : 1024, got = 0;
        if (ma_engine_read_pcm_frames(&a->engine, buf, n, &got) != MA_SUCCESS || got == 0) {
            memset(buf, 0, sizeof buf);
            got = n;
        }
        fwrite(buf, (size_t)a->channels * 4, (size_t)got, a->capture);
        a->capture_frames += got;
        frames -= got;
    }
    capture_header(a);
    fflush(a->capture);
}

/* ------------------------------------------------------------------ the output device (own, so every callback is timed) */

static double dev_now_ns(void)
{
#if defined(_WIN32)
    LARGE_INTEGER f, c;
    QueryPerformanceFrequency(&f);
    QueryPerformanceCounter(&c);
    return (double)c.QuadPart * 1e9 / (double)f.QuadPart;
#else
    struct timespec t;
    clock_gettime(CLOCK_MONOTONIC, &t);
    return (double)t.tv_sec * 1e9 + (double)t.tv_nsec;
#endif
}

/* what scheduling the calling thread has: 2 = time-constraint (Core Audio's real-time I/O thread), 1 = a POSIX
   real-time policy (SCHED_FIFO / SCHED_RR), 0 = normal */
static int thread_realtime(float* computation_ms, float* constraint_ms)
{
    *computation_ms = *constraint_ms = 0.0f;
#if defined(__APPLE__)
    thread_time_constraint_policy_data_t p;
    mach_msg_type_number_t cnt = THREAD_TIME_CONSTRAINT_POLICY_COUNT;
    boolean_t get_default = 0;
    if (thread_policy_get(mach_thread_self(), THREAD_TIME_CONSTRAINT_POLICY, (thread_policy_t)&p, &cnt, &get_default) == KERN_SUCCESS && !get_default) {
        mach_timebase_info_data_t tb;
        mach_timebase_info(&tb);
        *computation_ms = (float)((double)p.computation * tb.numer / tb.denom / 1e6);
        *constraint_ms = (float)((double)p.constraint * tb.numer / tb.denom / 1e6);
        return 2;
    }
#endif
#if !defined(_WIN32)
    int policy = 0;
    struct sched_param sp;
    if (pthread_getschedparam(pthread_self(), &policy, &sp) == 0 && (policy == SCHED_FIFO || policy == SCHED_RR)) return 1;
#endif
    return 0;
}

#if SG_AUDIO_OWN_DEVICE
static void device_callback(ma_device* d, void* out, const void* in, ma_uint32 frames)
{
    (void)in;
    sg_audio* a = (sg_audio*)d->pUserData;
    const double t0 = dev_now_ns();
    sg_audio_device_stats* st = &a->dev;
    if (!st->callbacks) st->realtime = thread_realtime(&st->rt_computation_ms, &st->rt_constraint_ms);
    ma_engine_read_pcm_frames(&a->engine, out, frames, NULL);
    if (a->silent) memset(out, 0, (size_t)frames * (size_t)a->channels * sizeof(float));
    /* another window is in front: everything goes in a third of a second and comes back in one. What sounds goes on unheard, so nothing piles up; the recorder and the captures, before this, stay whole */
    const float want = atomic_load(&a->away) ? 1.0f : 0.0f;
    if (want != 0.0f || a->away_now != 0.0f) {
        const float step = 1.0f / (0.33f * 48000.0f);
        float* o = (float*)out;
        for (ma_uint32 i = 0; i < frames; i++) {
            a->away_now = want > a->away_now ? fminf(want, a->away_now + step) : fmaxf(want, a->away_now - step);
            const float k = (1.0f - a->away_now) * (1.0f - a->away_now);
            for (int c = 0; c < (int)a->channels; c++) *o++ *= k;
        }
    }
    const double t1 = dev_now_ns();
    const double period = 1e9 * (double)frames / 48000.0, used = t1 - t0;
    st->callbacks++;
    st->frames += frames;
    st->period_ms = (float)(period / 1e6);
    if (used > st->max_ms * 1e6) st->max_ms = (float)(used / 1e6);
    st->avg_ms += ((float)(used / 1e6) - st->avg_ms) * (st->callbacks < 64 ? 1.0f / (float)st->callbacks : 1.0f / 64.0f);
    if (used > 0.8 * period) st->over80++;
    if (used > period) st->over100++;
    /* a callback that starts more than half a period late was waited for: the device ran dry or nearly */
    if (a->dev_last_start > 0.0 && t0 - a->dev_last_start > 1.5 * period) st->late++;
    a->dev_last_start = t0;
    st->overloads = atomic_load(&a->dev_overloads);
}

#if defined(__APPLE__) && !TARGET_OS_IPHONE   /* AudioObject is macOS only */
static OSStatus overload_listener(AudioObjectID obj, UInt32 n, const AudioObjectPropertyAddress* addr, void* user)
{
    (void)obj; (void)addr;
    sg_audio* a = (sg_audio*)user;
    for (UInt32 i = 0; i < n; i++) atomic_fetch_add(&a->dev_overloads, 1u);
    return 0;
}
#endif

/* the device: the system default (Core Audio, WASAPI, ...), or SGPU_AUDIO_BACKEND=null (miniaudio's null device: a
   thread paced like a device, real-time priority requested, nothing reaches a speaker). 1 = open. */
static int device_open(sg_audio* a)
{
    const char* be = getenv("SGPU_AUDIO_BACKEND");
    ma_context_config cc = ma_context_config_init();
    cc.threadPriority = ma_thread_priority_realtime;
    ma_backend null_backend[1] = { ma_backend_null };
    const int want_null = be && !strcmp(be, "null");
    if (ma_context_init(want_null ? null_backend : NULL, want_null ? 1 : 0, &cc, &a->dev_ctx) != MA_SUCCESS) return 0;
    a->dev_ctx_ok = 1;
    ma_device_config dc = ma_device_config_init(ma_device_type_playback);
    dc.playback.format = ma_format_f32;
    dc.playback.channels = (ma_uint32)a->channels;
    dc.sampleRate = 48000;
    dc.dataCallback = device_callback;
    dc.pUserData = a;
    dc.noPreSilencedOutputBuffer = MA_TRUE;   /* the engine writes every frame */
    dc.noClip = MA_TRUE;                      /* the limiter does */
    if (ma_device_init(&a->dev_ctx, &dc, &a->device) != MA_SUCCESS) { ma_context_uninit(&a->dev_ctx); a->dev_ctx_ok = 0; return 0; }
    a->device_ok = 1;
    const char* sil = getenv("SGPU_AUDIO_SILENT");
    a->silent = sil && sil[0] == '1';
    snprintf(a->dev.backend, sizeof a->dev.backend, "%s", ma_get_backend_name(a->device.pContext->backend));
#if defined(__APPLE__) && !TARGET_OS_IPHONE
    if (a->device.pContext->backend == ma_backend_coreaudio) {
        AudioObjectPropertyAddress ad = { kAudioDeviceProcessorOverload, kAudioObjectPropertyScopeGlobal, kAudioObjectPropertyElementMain };
        AudioObjectAddPropertyListener((AudioObjectID)a->device.coreaudio.deviceObjectIDPlayback, &ad, overload_listener, a);
    }
#endif
    return 1;
}

static void device_close(sg_audio* a)
{
    if (a->device_ok) {
#if defined(__APPLE__) && !TARGET_OS_IPHONE
        if (a->device.pContext->backend == ma_backend_coreaudio) {
            AudioObjectPropertyAddress ad = { kAudioDeviceProcessorOverload, kAudioObjectPropertyScopeGlobal, kAudioObjectPropertyElementMain };
            AudioObjectRemovePropertyListener((AudioObjectID)a->device.coreaudio.deviceObjectIDPlayback, &ad, overload_listener, a);
        }
#endif
        ma_device_uninit(&a->device);   /* stops the callback before anything it uses goes */
        a->device_ok = 0;
    }
    if (a->dev_ctx_ok) { ma_context_uninit(&a->dev_ctx); a->dev_ctx_ok = 0; }
}

#ifdef _WIN32
static DWORD WINAPI device_open_main(void* p)
#else
static void* device_open_main(void* p)
#endif
{
    sg_audio* a = (sg_audio*)p;
    const double t0 = dev_now_ns();
    int ok = device_open(a);
    ma_mutex_lock(&a->dev_lock);
    if (ok && !a->suspended && ma_device_start(&a->device) != MA_SUCCESS) fprintf(stderr, "[sgpu audio] the device did not start\n");
    a->dev_open_done = 1;
    ma_mutex_unlock(&a->dev_lock);
    const double ms = (dev_now_ns() - t0) / 1e6;
    if (!ok) fprintf(stderr, "[sgpu audio] no audio device; sounds are silent\n");
    else if (ms > 1000.0) fprintf(stderr, "[sgpu audio] the audio device took %.1f s to open\n", ms / 1000.0);
    return 0;
}

/* opens and starts the device on a thread: the game never waits for it */
static void device_open_async(sg_audio* a)
{
    if (ma_mutex_init(&a->dev_lock) != MA_SUCCESS) return;
    a->dev_lock_ok = 1;
#ifdef _WIN32
    a->dev_thread = CreateThread(NULL, 0, device_open_main, a, 0, NULL);
    a->dev_thread_ok = a->dev_thread != NULL;
#else
    a->dev_thread_ok = pthread_create(&a->dev_thread, NULL, device_open_main, a) == 0;
#endif
    if (!a->dev_thread_ok) device_open_main(a);   /* no thread: here, as before */
}

/* the open thread is done (sg_audio_destroy: a device still opening is waited for) */
static void device_open_join(sg_audio* a)
{
    if (!a->dev_thread_ok) return;
#ifdef _WIN32
    WaitForSingleObject(a->dev_thread, INFINITE);
    CloseHandle(a->dev_thread);
#else
    pthread_join(a->dev_thread, NULL);
#endif
    a->dev_thread_ok = 0;
}
#endif

void sg_audio_device_stats_get(sg_audio* a, sg_audio_device_stats* out)
{
    if (!out) return;
    memset(out, 0, sizeof *out);
    if (a) *out = a->dev;
    if (a && a->spatial) {
        sg_spatial_stats ss;
        sg_spatial_get_stats(a->spatial, &ss);
        out->spatial_block_us_avg = (float)ss.block_us_avg;
        out->spatial_block_us_max = (float)ss.block_us_max;
        out->spatial_sources = ss.sources;
        out->spatial_conv_sources = ss.conv_sources;
        out->spatial_conv_limit = ss.conv_limit;
    }
}

/* ------------------------------------------------------------------ API */

sg_result sg_audio_create(const sg_audio_desc* desc, sg_audio** out)
{
    if (!desc || !out) return SG_ERROR_INVALID_ARG;
    *out = NULL;
    sg_audio* a = (sg_audio*)calloc(1, sizeof *a);
    if (!a) return SG_ERROR;
    snprintf(a->assets_root, sizeof a->assets_root, "%s", desc->assets_root ? desc->assets_root : "");
    snprintf(a->base_dir, sizeof a->base_dir, "%s", desc->base_dir ? desc->base_dir : "");
    a->unit_size = desc->unit_size > 0 ? desc->unit_size : 1.0f;
    a->master = 1.0f;
    a->no_device = desc->no_device;
    a->rng = 0x9E3779B9u;
    a->listener_fwd[2] = 1.0f;

    const char* capture = desc->capture_path && desc->capture_path[0] ? desc->capture_path : NULL;
    ma_engine_config cfg = ma_engine_config_init();
    cfg.noDevice = (desc->no_device || capture) ? MA_TRUE : MA_FALSE;   /* a capture is paced by the game, not a device */
    a->channels = desc->speakers == 6 ? 6 : 2;
    {
        const char* sp = getenv("SGPU_AUDIO_SPEAKERS");
        if (sp && !strcmp(sp, "5.1")) a->channels = 6;
        if (sp && !strcmp(sp, "stereo")) a->channels = 2;
    }
    cfg.channels = (ma_uint32)a->channels;
    cfg.sampleRate = 48000;
    if (!desc->no_limiter) {
        /* the master limiter runs on the mixed block (the device's audio thread, or the capture's read) */
        a->limiter = (limiter*)malloc(sizeof(limiter));
        if (a->limiter) limiter_init(a->limiter, SG_AUDIO_LIMITER_CEILING, 0.1f, 48000.0f, a->channels);
    }
    /* the limiter and the recorder's tap run on the mixed block (the device's audio thread, or the capture's read) */
    cfg.onProcess = master_process;
    cfg.pProcessUserData = a;
    atomic_init(&a->dev_overloads, 0u);
#if SG_AUDIO_OWN_DEVICE
#if defined(__APPLE__) && TARGET_OS_IPHONE
    if (!cfg.noDevice) ios_session(1);
#endif
    /* the engine never owns the device: device_callback reads it (ma_engine_read_pcm_frames, which also runs onProcess),
       once device_open_async's thread has the device open and started */
    const int want_device = !cfg.noDevice;
    cfg.noDevice = MA_TRUE;
#else
    const int want_device = !cfg.noDevice;
#endif
    if (ma_engine_init(&cfg, &a->engine) == MA_SUCCESS) a->engine_ok = 1;
    else fprintf(stderr, "[sgpu audio] no audio device; sounds are disabled\n");
    if (a->engine_ok && a->channels == 6) {
        /* 5.1: the stereo bus first, so the room and every strip can attach to it */
        upmix_node* u = (upmix_node*)calloc(1, sizeof *u);
        ma_uint32 in2 = 2, out6 = 6;
        ma_node_config nc = ma_node_config_init();
        nc.vtable = &g_upmix_vtable;
        nc.pInputChannels = &in2;
        nc.pOutputChannels = &out6;
        if (u && ma_node_init(ma_engine_get_node_graph(&a->engine), &nc, NULL, &u->base) == MA_SUCCESS) {
            ma_node_attach_output_bus(&u->base, 0, ma_engine_get_endpoint(&a->engine), 0);
            a->bus = u;
        } else free(u);
    }
    if (a->engine_ok) reverb_make(a);
    /* the spatial renderer: the project's "sgpu.audio.acoustics", or SGPU_AUDIO_ACOUSTICS=0/1 (A/B without editing) */
    {
        int on = desc->acoustics;
        const char* e = getenv("SGPU_AUDIO_ACOUSTICS");
        if (e && (e[0] == '0' || e[0] == '1')) on = e[0] == '1';
        sg_audio_desc d2 = *desc;
        const char* h = getenv("SGPU_AUDIO_HRTF");
        if (h && (h[0] == '0' || h[0] == '1')) d2.hrtf = h[0] == '1';
        /* a capture (and the web) renders synchronously: IRs are built on the game thread, so runs are repeatable */
        int sync = capture != NULL;
#ifdef __EMSCRIPTEN__
        sync = 1;
#endif
        if (on && a->engine_ok) spatial_make(a, &d2, sync, capture != NULL);
    }
    if (capture && a->engine_ok) {
        a->capture = fopen(capture, "wb");
        if (a->capture) capture_header(a);
        else fprintf(stderr, "[sgpu audio] can't write the capture '%s'\n", capture);
    }
    a->live = a->engine_ok && (want_device || a->capture);
#if SG_AUDIO_OWN_DEVICE
    if (want_device && a->engine_ok && !a->capture) device_open_async(a);
#endif

    a->def_count = desc->sound_count;
    if (a->def_count) {
        a->defs = (sound_def*)calloc(a->def_count, sizeof(sound_def));
        if (!a->defs) { sg_audio_destroy(a); return SG_ERROR; }
        for (uint32_t i = 0; i < a->def_count; i++) {
            load_def(a, &a->defs[i], desc->sounds ? desc->sounds[i] : NULL);
            a->defs[i].own_volume = a->defs[i].volume;
            a->defs[i].own_pitch = a->defs[i].pitch;
        }
        if (desc->sounds) load_variants(a, desc->sounds, a->def_count);
    }
    a->slot_count = desc->slots;
    if (a->slot_count) {
        a->slots = (slot_voice*)calloc(a->slot_count, sizeof(slot_voice));
        if (!a->slots) { sg_audio_destroy(a); return SG_ERROR; }
        for (uint32_t i = 0; i < a->slot_count; i++) { a->slots[i].shot = -1; a->slots[i].loop_sp = -1; }
    }
    uint32_t nv = desc->voices ? desc->voices : 32;
    if (nv > 4095) nv = 4095;   /* SG_AUDIO_SLOT_SHIFT leaves 12 bits */
    a->voices = (slot_voice*)calloc(nv, sizeof(slot_voice));
    if (!a->voices) { sg_audio_destroy(a); return SG_ERROR; }
    a->voice_count = nv;
    for (uint32_t i = 0; i < a->voice_count; i++) { a->voices[i].shot = -1; a->voices[i].loop_sp = -1; }
    for (uint32_t i = 0; i < SG_AUDIO_CHANNELS; i++) a->channel_shot[i] = -1;
    if (desc->preload)
        for (uint32_t i = 0; i < a->def_count; i++)
            for (int f = 0; f < a->defs[i].file_count; f++) if (file_ready(&a->defs[i], f)) cache_file(a, &a->defs[i], f);
    *out = a;
    return SG_OK;
}

void sg_audio_stop_all(sg_audio* a)
{
    if (!a) return;
    for (int i = 0; i < SG_AUDIO_MAX_SHOTS; i++) shot_free(a, &a->shots[i]);
    for (uint32_t i = 0; i < a->slot_count; i++) {
        slot_voice* v = &a->slots[i];
        loop_release(a, v);
        v->shot = -1;
        v->stamp = 0;
    }
    for (uint32_t i = 0; i < a->voice_count; i++) {
        loop_release(a, &a->voices[i]);
        a->voices[i].shot = -1;
    }
    for (uint32_t i = 0; i < SG_AUDIO_CHANNELS; i++) a->channel_shot[i] = -1;
    a->primed = 0;
    for (int k = 0; k < SG_AUDIO_STREAMS; k++) stream_stop(a, k);
}

void sg_audio_destroy(sg_audio* a)
{
    if (!a) return;
    sg_audio_preview(a, 0, 0, 0, 0, 0);
    sg_audio_stop_all(a);
    if (a->snode) { ma_node_uninit(&a->snode->base, NULL); free(a->snode); a->snode = NULL; }
    for (uint32_t i = 0; a->voices && i < a->voice_count; i++)
        if (a->voices[i].shape) { ma_node_uninit(&a->voices[i].shape->base, NULL); free(a->voices[i].shape); a->voices[i].shape = NULL; }
    for (int c = 0; c < 4; c++) for (int s = 0; s < 4; s++)
        if (a->shared[c][s]) { ma_node_uninit(&a->shared[c][s]->base, NULL); free(a->shared[c][s]); a->shared[c][s] = NULL; }
    if (a->reverb) { ma_node_uninit(&a->reverb->base, NULL); reverb_free(a->reverb); a->reverb = NULL; }
    if (a->bus) { ma_node_uninit(&a->bus->base, NULL); free(a->bus); a->bus = NULL; }
#if SG_AUDIO_OWN_DEVICE
    device_open_join(a);
    device_close(a);   /* the callback stops before the engine it reads goes */
    if (a->dev_lock_ok) { ma_mutex_uninit(&a->dev_lock); a->dev_lock_ok = 0; }
#endif
    if (a->engine_ok) ma_engine_uninit(&a->engine);
    if (a->capture) { capture_header(a); fclose(a->capture); }
    for (int k = 0; k < SG_AUDIO_STREAMS; k++) free(a->stream[k].ring);
    free(a->defs);
    free(a->slots);
    free(a->voices);
    free(a->limiter);   /* after ma_engine_uninit: the audio thread is gone */
    sg_spatial_destroy(a->spatial);
    free(a);
}

void sg_audio_set_away(sg_audio* a, int away) { if (a) atomic_store(&a->away, away != 0); }

void sg_audio_set_volume(sg_audio* a, float volume)
{
    if (!a) return;
    a->master = volume < 0 ? 0 : volume;
    if (a->engine_ok) ma_engine_set_volume(&a->engine, a->master);
}

#if defined(__APPLE__) && TARGET_OS_IPHONE
/* iOS: the app's audio session, through the Objective-C runtime (this file is C). Ambient: the game's sound mixes with
   music the player has on and follows the silent switch, as games do; inactive while suspended so other apps take the
   hardware. */
#include <objc/runtime.h>
#include <objc/message.h>
#include <dlfcn.h>
static void ios_session(int active)
{
    typedef void* id_t;
    id_t cls = (id_t)objc_getClass("AVAudioSession");
    if (!cls) return;
    id_t session = ((id_t (*)(id_t, SEL))objc_msgSend)(cls, sel_registerName("sharedInstance"));
    if (!session) return;
    if (active) {
        id_t* ambient = (id_t*)dlsym(RTLD_DEFAULT, "AVAudioSessionCategoryAmbient");
        if (ambient && *ambient) ((signed char (*)(id_t, SEL, id_t, void*))objc_msgSend)(session, sel_registerName("setCategory:error:"), *ambient, NULL);
    }
    ((signed char (*)(id_t, SEL, signed char, void*))objc_msgSend)(session, sel_registerName("setActive:error:"), (signed char)(active ? 1 : 0), NULL);
}
#endif

/* The app went to the background (1) / came back (0): the output device stops (no callbacks, nothing mixed, the OS can
   give the hardware to another app) and starts again; voices, streams and the spatial state stay where they were. */
void sg_audio_suspend(sg_audio* a, int suspended)
{
    if (!a) return;
#if SG_AUDIO_OWN_DEVICE
    if (a->dev_lock_ok) ma_mutex_lock(&a->dev_lock);
    a->suspended = suspended != 0;   /* (a device still opening reads it before it starts) */
    if (a->device_ok && a->dev_open_done) {
        if (suspended) {
            ma_device_stop(&a->device);
#if defined(__APPLE__) && TARGET_OS_IPHONE
            ios_session(0);
#endif
        } else {
#if defined(__APPLE__) && TARGET_OS_IPHONE
            ios_session(1);
#endif
            if (ma_device_start(&a->device) != MA_SUCCESS) fprintf(stderr, "[sgpu audio] the device did not start again after a resume\n");
            a->dev_last_start = 0.0;   /* the gap is not a late callback */
        }
    }
    if (a->dev_lock_ok) ma_mutex_unlock(&a->dev_lock);
#endif
    a->suspended = suspended != 0;
}

void sg_audio_set_paused(sg_audio* a, int paused)
{
    if (!a || !a->engine_ok || a->paused == !!paused) return;
    a->paused = !!paused;
    for (uint32_t i = 0; i < a->slot_count; i++) {
        if (!a->slots[i].loop_active) continue;
        if (a->paused) ma_sound_stop(&a->slots[i].loop); else ma_sound_start(&a->slots[i].loop);
    }
    for (uint32_t i = 0; i < a->voice_count; i++) {
        if (!a->voices[i].loop_active) continue;
        if (a->paused) ma_sound_stop(&a->voices[i].loop); else ma_sound_start(&a->voices[i].loop);
    }
    for (int i = 0; i < SG_AUDIO_MAX_SHOTS; i++) {
        if (!a->shots[i].used) continue;
        if (a->paused) ma_sound_stop(&a->shots[i].sound); else if (!ma_sound_at_end(&a->shots[i].sound)) ma_sound_start(&a->shots[i].sound);
    }
    for (int k = 0; k < SG_AUDIO_STREAMS; k++) {
        if (!a->stream_active[k]) continue;
        if (a->paused) ma_sound_stop(&a->stream_sound[k]); else ma_sound_start(&a->stream_sound[k]);
    }
}

void sg_audio_slots(sg_audio* a, const float* d, uint32_t slots)
{
    if (!a || !d || !a->slot_count) return;
    if (slots > a->slot_count) slots = a->slot_count;
    for (uint32_t k = 0; k < slots; k++) {
        const float* s = d + k * 12;
        int sound = (int)lroundf(s[0]);
        int mode = (int)lroundf(s[1]);
        float volume = s[2], pitch = s[3];
        float x = s[4], y = s[5], z = s[6], stamp = s[7];
        float cut = s[8], fade = s[9];
        int mono = s[10] > 0.5f;
        slot_voice* v = &a->slots[k];
        sound_def* def = (sound_def*)def_get(a, sound);
        int flat = mode == 2 || mode == 4;

        /* loops: while the slot asks for one, following it */
        if ((mode == 3 || mode == 4) && def && a->engine_ok)
            loop_follow(a, v, sound, def, flat, x, y, z, 0.0f, volume, pitch, NULL, 0.0f);
        else
            loop_stop(a, v, fade > 0 ? fade : 0.2f);

        /* one-shots: whenever the stamp changes (not on the first look) */
        if (mode == 1 || mode == 2) {
            if (a->primed && stamp != v->stamp && def) {
                if (mono && v->shot >= 0 && a->shots[v->shot].used && a->shots[v->shot].slot == (int)k)
                    stop_sound(&a->shots[v->shot].sound, fade > 0 ? fade : 0.015f);
                int i = play_shot(a, sound, flat, x, y, z, 0.0f, volume, pitch, (int)k, 1.0f, 20000.0f, 0.0f, NULL);
                if (i >= 0) {
                    if (cut > 0) { a->shots[i].cut_at = a->now + cut; a->shots[i].fade = fade; }
                    v->shot = i;
                }
            }
        } else if (mode == 0 && mono && v->shot >= 0 && a->shots[v->shot].used && a->shots[v->shot].slot == (int)k) {
            stop_sound(&a->shots[v->shot].sound, fade > 0 ? fade : 0.03f);
            v->shot = -1;
        }
        v->stamp = stamp;
    }
    a->primed = 1;
}

void sg_audio_event(sg_audio* a, const sg_event* ev)
{
    if (!a || !ev) return;
    if (ev->type == SG_AUDIO_EVENT_LISTENER) {
        a->listener_pos[0] = ev->x; a->listener_pos[1] = ev->y; a->listener_pos[2] = ev->z;
        memcpy(&a->listener_fwd[0], &ev->a, 4);
        memcpy(&a->listener_fwd[1], &ev->b, 4);
        memcpy(&a->listener_fwd[2], &ev->c, 4);
        return;
    }
    if (ev->type == SG_AUDIO_EVENT_CONTROL) {
        if (ev->a == 2u || ev->a == 3u) a->sp_asleep = ev->a == 2u;
        if (ev->a == 4u && a->spatial) sg_spatial_set_strength(a->spatial, ev->w, 0);
        return;
    }
    if (ev->type == SG_AUDIO_EVENT_EAR) {
        const float up = sqrtf(ev->x * ev->x + ev->y * ev->y + ev->z * ev->z);
        if (up < 1e-6f) return;
        memcpy(&a->ear[0], &ev->a, 4);
        memcpy(&a->ear[1], &ev->b, 4);
        memcpy(&a->ear[2], &ev->c, 4);
        a->ear_up[0] = ev->x / up; a->ear_up[1] = ev->y / up; a->ear_up[2] = ev->z / up;
        a->ear_until = a->now + SG_AUDIO_EAR_HOLD;
        return;
    }
    uint32_t k = ev->a >> SG_AUDIO_SLOT_SHIFT;
    slot_voice* v = k < a->voice_count ? &a->voices[k] : NULL;
    if (ev->type == SG_AUDIO_EVENT_STOP) {
        float fade = ev->w > 0 ? ev->w : 0.05f;
        if (ev->a == SG_AUDIO_STOP_ALL) {
            /* whatever plays, also what has no slot of its own. A loop that is still sent begins again with its next record */
            for (uint32_t i = 0; i < a->voice_count; i++) { loop_stop(a, &a->voices[i], fade); a->voices[i].shot = -1; }
            for (int i = 0; i < SG_AUDIO_MAX_SHOTS; i++) if (a->shots[i].used && a->shots[i].free_at <= 0) shot_stop(a, &a->shots[i], fade);
            for (uint32_t i = 0; i < SG_AUDIO_CHANNELS; i++) a->channel_shot[i] = -1;
            return;
        }
        if (ev->a >= a->voice_count) return;
        v = &a->voices[ev->a];
        loop_stop(a, v, fade);
        shot_voice* s = owned_shot(a, v, SG_AUDIO_SLOT_SHOT + (int)ev->a);
        if (s) shot_stop(a, s, fade);
        v->shot = -1;
        return;
    }
    if (ev->type == SG_AUDIO_EVENT_SHAPE) {
        if (ev->a >= a->voice_count || !a->engine_ok) return;
        v = &a->voices[ev->a];
        float gain = ev->w, cut = ev->x, send = v->shape ? v->shape_send_to : 0.0f;
        if (!(ev->b & 1u)) { slot_shape(a, v, (int)ev->a, gain, cut, send); return; }
        /* the slot's source is here now: its one-shot is placed and levelled again, by the range it began with */
        v->off = sqrtf(ev->x * ev->x + ev->y * ev->y + ev->z * ev->z) * a->unit_size * 0.0254f;
        shot_voice* ss = owned_shot(a, v, SG_AUDIO_SLOT_SHOT + (int)ev->a);
        if (ss && ss->sp >= 0) {
            /* in the spatial renderer: it is told where the source is now; the volume as below, no legacy shaping */
            const sound_def* d = ss->free_at <= 0 ? def_get(a, ss->def) : NULL;
            if (d) {
                if (ev->w > 0.0f) ss->level += (d->volume * ev->w - ss->level) * 0.35f;
                ss->sp_gain = spatial_place(a, ss->sp, d, ev->x, ev->y, ev->z, ss->sp_range, 0.0f);
                ss->base = ss->level;
                ma_sound_set_volume(&ss->sound, ss->base * shape_gain_of(a, v));
            }
            return;
        }
        path_shape((float)((ev->b >> SG_AUDIO_HIDDEN_SHIFT) & 15u) / 15.0f, (float)((ev->b >> SG_AUDIO_BOUNCE_SHIFT) & 15u) / 15.0f, v->off, &gain, &cut, &send);
        slot_shape(a, v, (int)ev->a, gain, cut, send);
        shot_voice* s = owned_shot(a, v, SG_AUDIO_SLOT_SHOT + (int)ev->a);
        const sound_def* d = s && !s->flat && s->free_at <= 0 ? def_get(a, s->def) : NULL;
        if (d) {
            float away, pan;
            place(a, d, 0, ev->x, ev->y, ev->z, s->range, &away, &pan);
            /* and its volume, when the record says one: a third of the way to it a record, so a look that swings round is no click */
            if (ev->w > 0.0f) s->level += (d->volume * ev->w - s->level) * 0.35f;
            ma_sound_set_pan(&s->sound, pan);
            s->base = s->level * away;
            ma_sound_set_volume(&s->sound, s->base * shape_gain_of(a, v));
        }
        return;
    }
    if (ev->type == SG_AUDIO_EVENT_ROOM) {
        /* what some rays out from the listener met */
        a->room_rays += ev->w;
        a->room_hits += ev->x;
        a->room_dist += ev->y;
        return;
    }
    if (ev->type != SG_EVENT_SOUND && ev->type != SG_AUDIO_EVENT_LOOP) return;
    int sound = (int)(ev->a & SG_AUDIO_SOUND_MASK);
    float pitch = 1.0f;
    if (ev->c) memcpy(&pitch, &ev->c, 4);
    float x = ev->x, y = ev->y, z = ev->z;
    if (ev->b & SG_AUDIO_WORLD) world_to_listener(a, &x, &y, &z);
    int flat = (ev->b & SG_AUDIO_FLAT) != 0;
    float range = (float)((ev->b >> SG_AUDIO_RANGE_SHIFT) & 0xFFFFu) * SG_AUDIO_RANGE_UNIT;
    /* how it reaches the listener: what gets through, what comes round, what the room answers */
    float through = 1.0f, cut = 20000.0f, send = 0.0f, metres = sqrtf(x * x + y * y + z * z) * a->unit_size * 0.0254f;
    if (!flat) path_shape((float)((ev->b >> SG_AUDIO_HIDDEN_SHIFT) & 15u) / 15.0f, (float)((ev->b >> SG_AUDIO_BOUNCE_SHIFT) & 15u) / 15.0f, metres, &through, &cut, &send);

    if (ev->type == SG_AUDIO_EVENT_LOOP) {
        if (!v) return;
        sound_def* def = (sound_def*)def_get(a, sound);
        v->seen = a->now;
        v->idle = 0;
        if (def && a->engine_ok && ev->w > 0) {
            if (!flat && !spatial_on(a)) { v->off = metres; slot_shape(a, v, (int)k, through, cut, send); }
            loop_follow(a, v, sound, def, flat, x, y, z, range, ev->w, pitch, ev, send);
        }
        else loop_stop(a, v, 0.2f);
        return;
    }

    float volume = ev->w > 0 ? ev->w : 1.0f;
    if ((ev->b & SG_AUDIO_CHANNEL) && k > 0 && k < SG_AUDIO_CHANNELS) {
        /* a channel's new one-shot cuts the channel's previous one (60 ms fade) */
        int owner = SG_AUDIO_CHAN_SHOT + (int)k, prev = a->channel_shot[k];
        if (prev >= 0 && a->shots[prev].used && a->shots[prev].slot == owner) { if (a->shots[prev].free_at <= 0) { a->counts.cut++; fate_of(a, a->shots[prev].serial, SG_FATE_CUT); } shot_stop(a, &a->shots[prev], SG_AUDIO_CHAN_FADE); }
        a->channel_shot[k] = play_shot(a, sound, flat, x, y, z, range, volume, pitch, owner, through, cut, send, ev);
        return;
    }
    if (!(ev->b & (SG_AUDIO_SLOT | SG_AUDIO_CHANNEL))) {
        play_shot(a, sound, flat, x, y, z, range, volume, pitch, -1, through, cut, send, ev);
        return;
    }
    if (ev->b & SG_AUDIO_CHANNEL) {   /* channel 0 (or out of range): fire and forget */
        play_shot(a, sound, flat, x, y, z, range, volume, pitch, -1, through, cut, send, ev);
        return;
    }
    if (!v) return;
    /* a voice slot's one-shot replaces the slot's last one (mono) */
    shot_voice* old = owned_shot(a, v, SG_AUDIO_SLOT_SHOT + (int)k);
    if (old) { if (old->free_at <= 0) { a->counts.cut++; fate_of(a, old->serial, SG_FATE_CUT); } shot_stop(a, old, 0.015f); }
    v->shot = play_shot(a, sound, flat, x, y, z, range, volume, pitch, SG_AUDIO_SLOT_SHOT + (int)k, 1.0f, 20000.0f, send, ev);
    if (v->shot >= 0 && !flat && a->shots[v->shot].sp < 0) { v->off = metres; slot_shape(a, v, (int)k, through, cut, send); }
}

void sg_audio_stream_push(sg_audio* a, const float* stereo, uint32_t frames, uint32_t sample_rate)
{
    sg_audio_stream_push_ex(a, SG_AUDIO_STREAM_SOUND_PASS, stereo, frames, sample_rate);
}

uint32_t sg_audio_stream_queued(sg_audio* a)
{
    return sg_audio_stream_queued_ex(a, SG_AUDIO_STREAM_SOUND_PASS);
}

void sg_audio_stream_push_ex(sg_audio* a, uint32_t stream, const float* stereo, uint32_t frames, uint32_t sample_rate)
{
    if (!a || !stereo || !frames || !a->engine_ok || stream >= SG_AUDIO_STREAMS) return;
    int k = (int)stream;
    if (!a->stream_active[k] || a->stream[k].sample_rate != sample_rate) {
        if (!stream_start(a, k, sample_rate)) return;
    }
    stream_source* s = &a->stream[k];
    uint32_t read = __atomic_load_n(&s->read, __ATOMIC_ACQUIRE);
    uint32_t space = s->capacity - (s->write - read);
    if (frames > space) frames = space; /* overrun: drop the newest */
    for (uint32_t i = 0; i < frames; i++) {
        uint32_t at = (s->write + i) % s->capacity;
        s->ring[at * 2] = stereo[i * 2];
        s->ring[at * 2 + 1] = stereo[i * 2 + 1];
    }
    __atomic_store_n(&s->write, s->write + frames, __ATOMIC_RELEASE);
}

uint32_t sg_audio_stream_queued_ex(sg_audio* a, uint32_t stream)
{
    if (!a || stream >= SG_AUDIO_STREAMS || !a->stream_active[stream]) return 0;
    return a->stream[stream].write - __atomic_load_n(&a->stream[stream].read, __ATOMIC_ACQUIRE);
}

uint32_t sg_audio_sample_rate(sg_audio* a)
{
    return a && a->engine_ok ? ma_engine_get_sample_rate(&a->engine) : 48000u;
}

int sg_audio_is_live(sg_audio* a)
{
    return a && a->live;
}

void sg_audio_update(sg_audio* a, double dt)
{
    if (!a) return;
    if (!a->paused) a->now += dt;
    if (a->spatial) sg_spatial_update(a->spatial, a->now);
    capture_step(a, dt);
    for (int i = 0; i < SG_AUDIO_MAX_SHOTS; i++) {
        shot_voice* v = &a->shots[i];
        if (!v->used) continue;
        if (v->cut_at > 0 && a->now >= v->cut_at) {
            stop_sound(&v->sound, v->fade);
            v->cut_at = 0;
            if (v->fade <= 0) { shot_free(a, v); continue; }
        }
        if (v->free_at > 0 && a->now >= v->free_at) { shot_free(a, v); continue; }
        if (!a->paused && !ma_sound_is_playing(&v->sound)) shot_free(a, v); /* finished, cut or faded out */
    }
    uint32_t sounding = 0;
    for (int i = 0; i < SG_AUDIO_MAX_SHOTS; i++) sounding += a->shots[i].used && a->shots[i].free_at <= 0;
    if (sounding > a->counts.voices_most) a->counts.voices_most = sounding;
    if (spatial_on(a)) {
        sg_spatial_stats ss;
        sg_spatial_get_stats(a->spatial, &ss);
        if (ss.blocks && (!a->counts.conv_least || ss.conv_limit + 1u < a->counts.conv_least)) a->counts.conv_least = ss.conv_limit + 1u;   /* (+ 1: 0 is "not yet") */
    }
    for (uint32_t k = 0; k < a->slot_count; k++) {
        slot_voice* v = &a->slots[k];
        if (v->loop_fading && a->now >= v->fading_until) { loop_unspatial(a, v); ma_sound_uninit(&v->loop); v->loop_fading = 0; }
    }
    for (uint32_t k = 0; k < a->slot_count; k++)
        if (a->slots[k].shot >= 0 && !a->shots[a->slots[k].shot].used) a->slots[k].shot = -1;
    /* voice slots: a loop whose records stopped fades out (time and update count: ticks at 60 Hz leave frames at
       144 fps without a record, and a few long frames in a row (a page that is laid out, a program that is swapped) shouldn't cut a loop that is
       still refreshed: it would begin from its start again, which is heard) */
    for (uint32_t k = 0; k < a->voice_count; k++) {
        slot_voice* v = &a->voices[k];
        if (v->loop_active && !a->paused && ++v->idle >= loop_updates() && a->now - v->seen >= SG_AUDIO_LOOP_TIMEOUT) {
            if (loop_trace()) fprintf(stderr, "[audio] t %.3f loop dropped: voice %u, %d updates and %.0f ms without a record\n", a->now, k, v->idle, (a->now - v->seen) * 1000.0);
            a->counts.loops_dropped++;
            loop_stop(a, v, 0.2f);
        }
        if (v->loop_fading && a->now >= v->fading_until) { loop_unspatial(a, v); ma_sound_uninit(&v->loop); v->loop_fading = 0; }
        if (v->shot >= 0 && (!a->shots[v->shot].used || a->shots[v->shot].slot != SG_AUDIO_SLOT_SHOT + (int)k)) v->shot = -1;
        if (v->shape) {
            /* shaped slots ease to what they were last told, and open again once nothing tells them */
            if (a->now - v->shape_seen >= 0.5) { v->shape_gain_to = 1.0f; v->shape_cut_to = 20000.0f; v->shape_send_to = 0.0f; }
            if (v->shape_gain != v->shape_gain_to || v->shape_cut != v->shape_cut_to || v->shape_send != v->shape_send_to) {
                float ease = 1.0f - expf(-(float)dt / 0.07f);
                v->shape_gain += (v->shape_gain_to - v->shape_gain) * ease;
                v->shape_cut = expf(logf(v->shape_cut) + (logf(v->shape_cut_to) - logf(v->shape_cut)) * ease);
                v->shape_send += (v->shape_send_to - v->shape_send) * ease;
                if (fabsf(v->shape_gain - v->shape_gain_to) < 0.002f) v->shape_gain = v->shape_gain_to;
                if (fabsf(v->shape_cut - v->shape_cut_to) < 2.0f) v->shape_cut = v->shape_cut_to;
                if (fabsf(v->shape_send - v->shape_send_to) < 0.002f) v->shape_send = v->shape_send_to;
                shape_apply(a, v, (int)k);
            }
        }
    }
    /* The room, from what the rays out from the listener met since the last estimate (some two dozen at least, or what
       there is after half a second). Its size: the mean way to what they met (for a point in a room about three
       quarters of its mean free path 4V/S). How open it is: the share that met nothing. Sabine's decay time is
       0.161 V / (S a) = 0.04 (4V/S) / a, with a what the surfaces take (SG_AUDIO_ROOM_ABSORB) and all of what leaves.
       The level falls with the square of what stays in; the first of it comes after the way to a wall and back. */
    if (a->reverb && a->room_rays > 0.0f && (a->room_rays >= 24.0f || a->now - a->room_at >= 0.5)) {
        const float open = 1.0f - a->room_hits / a->room_rays, size = a->room_hits > 0.0f ? a->room_dist / a->room_hits : 30.0f;
        const float takes = SG_AUDIO_ROOM_ABSORB * (1.0f - open) + open;
        float rt = 0.04f * (size * 1.33f) / takes, wet = 0.5f * (1.0f - open) * (1.0f - open), late = 2.0f * size / 343.0f;
        rt = rt < 0.15f ? 0.15f : rt > 3.5f ? 3.5f : rt;
        late = late < 0.004f ? 0.004f : late > 0.08f ? 0.08f : late;
        const float take = a->room_at > 0.0 ? 0.35f : 1.0f;   /* an estimate is noisy: a third of the way to each */
        a->room_rt += (rt - a->room_rt) * take;
        a->room_wet += (wet - a->room_wet) * take;
        a->room_delay += (late - a->room_delay) * take;
        static int muted = -1;   /* SGPU_AUDIO_REVERB=0: the room is not answered (A/B) */
        if (muted < 0) { const char* e = getenv("SGPU_AUDIO_REVERB"); muted = e && e[0] == (char)48; }
        a->reverb->rt60 = a->room_rt;
        a->reverb->wet = muted ? 0.0f : a->room_wet;
        a->reverb->predelay = a->room_delay;
        static int trace = -1;   /* SGPU_AUDIO_TRACE=1: what the room is taken for, as it changes */
        if (trace < 0) { const char* e = getenv("SGPU_AUDIO_TRACE"); trace = e && e[0] == '1'; }
        if (trace) fprintf(stderr, "[audio] room: %.0f rays, %.1f m to what they met, %.2f open: rt60 %.2f s, level %.2f, %.0f ms late\n", a->room_rays, size, open, a->room_rt, a->room_wet, a->room_delay * 1000.0f);
        a->room_rays = a->room_hits = a->room_dist = 0.0f;
        a->room_at = a->now;
    }
}

uint32_t sg_audio_serial(sg_audio* a) { return a ? a->serial : 0; }
const sg_audio_note* sg_audio_note_of(sg_audio* a, uint32_t serial)
{
    const sg_audio_note* n = a && serial ? &a->notes[serial % SG_AUDIO_NOTES] : NULL;
    return n && n->serial == serial ? n : NULL;
}

int sg_audio_preview(sg_audio* a, uint32_t sound, float gain, float pitch, float pan, float send)
{
    if (!a || !a->engine_ok) return 0;
    if (a->previews) { ma_sound_uninit(&a->preview); a->previews = 0; }
    sound_def* d = sound ? (sound_def*)def_get(a, (int)sound) : NULL;
    if (!d) return 0;
    ma_uint32 flags = 0;
    const char* file = pick_file(a, d, &flags);
    if (!file || sound_init(a, file, NULL, flags, &a->preview) != MA_SUCCESS) return 0;
    a->previews = 1;
    ma_sound_set_pan_mode(&a->preview, ma_pan_mode_pan);
    ma_sound_set_pan(&a->preview, pan < -1.0f ? -1.0f : pan > 1.0f ? 1.0f : pan);
    shape_node* strip = send > 0.0f ? shared_strip(a, 20000.0f, send) : NULL;
    if (strip) ma_node_attach_output_bus((ma_node*)&a->preview, 0, &strip->base, 0);
    ma_sound_set_volume(&a->preview, d->volume * (gain < 0.0f ? 0.0f : gain > 4.0f ? 4.0f : gain));
    ma_sound_set_pitch(&a->preview, d->pitch * (pitch > 0.0f ? pitch : 1.0f));
    ma_sound_start(&a->preview);
    return 1;
}

void sg_audio_counts_take(sg_audio* a, sg_audio_counts* out)
{
    memset(out, 0, sizeof *out);
    out->limit_least = 1.0f;
    out->conv_least = UINT32_MAX;
    if (!a) return;
    *out = a->counts;
    out->conv_least = a->counts.conv_least ? a->counts.conv_least - 1u : UINT32_MAX;
    out->limit_least = 1.0f;
    if (a->limiter) {
        const uint64_t worked = atomic_load(&a->limiter->at_work), all = atomic_load(&a->limiter->frames);
        out->limit_least = atomic_exchange(&a->limiter->least, 1.0f);
        out->limit_share = all > a->limit_frames_was ? (float)((double)(worked - a->limited_was) / (double)(all - a->limit_frames_was)) : 0.0f;
        a->limited_was = worked;
        a->limit_frames_was = all;
    }
    out->late = a->dev.late - a->counted.late;
    out->over80 = a->dev.over80 - a->counted.over80;
    out->over100 = a->dev.over100 - a->counted.over100;
    a->counted.late += out->late;
    a->counted.over80 += out->over80;
    a->counted.over100 += out->over100;
    memset(&a->counts, 0, sizeof a->counts);
}

uint32_t sg_audio_active_voices(sg_audio* a)
{
    if (!a) return 0;
    uint32_t n = 0;
    for (int i = 0; i < SG_AUDIO_MAX_SHOTS; i++) n += a->shots[i].used;
    for (uint32_t k = 0; k < a->slot_count; k++) n += a->slots[k].loop_active;
    for (uint32_t k = 0; k < a->voice_count; k++) n += a->voices[k].loop_active;
    for (int k = 0; k < SG_AUDIO_STREAMS; k++) n += (uint32_t)a->stream_active[k];
    return n;
}

float sg_audio_falloff(sg_audio* a, uint32_t sound, float distance)
{
    const sound_def* d = a ? def_get(a, (int)sound) : NULL;
    return d ? def_gain(a, d, distance) : 0.0f;
}

int sg_audio_voice_looping(sg_audio* a, uint32_t slot, float* volume)
{
    if (volume) *volume = 0.0f;
    if (!a || slot >= a->voice_count || !a->voices[slot].loop_active) return 0;
    if (volume) *volume = ma_sound_get_volume(&a->voices[slot].loop);
    return 1;
}

int sg_audio_voice_shot(sg_audio* a, uint32_t slot, float* volume)
{
    if (volume) *volume = 0.0f;
    shot_voice* s = a && slot < a->voice_count ? owned_shot(a, &a->voices[slot], SG_AUDIO_SLOT_SHOT + (int)slot) : NULL;
    if (!s || s->free_at > 0) return 0;
    if (volume) *volume = ma_sound_get_volume(&s->sound);
    return 1;
}

uint32_t sg_audio_voice_count(sg_audio* a)
{
    return a ? a->voice_count : 0;
}

float sg_audio_voice_heard(sg_audio* a, uint32_t slot)
{
    if (!a || slot >= a->voice_count || a->paused || a->suspended) return 0.0f;
    slot_voice* v = &a->voices[slot];
    const float shape = shape_gain_of(a, v);
    float heard = 0.0f;
    /* the loop: its volume as followed (with the distance gain on the legacy path; the renderer's gain beside it) */
    if (v->loop_active) heard = v->loop_volume * shape * (v->loop_sp >= 0 ? v->loop_sp_gain : 1.0f);
    /* its one-shot, while it plays */
    shot_voice* s = owned_shot(a, v, SG_AUDIO_SLOT_SHOT + (int)slot);
    if (s && s->free_at <= 0) {
        const float l = (s->sp >= 0 ? s->level * s->sp_gain : s->base) * shape;
        if (l > heard) heard = l;
    }
    return heard * a->master;
}

static float loop_heard(sg_audio* a, slot_voice* v)
{
    return v->loop_active ? v->loop_volume * shape_gain_of(a, v) * (v->loop_sp >= 0 ? v->loop_sp_gain : 1.0f) : 0.0f;
}

void sg_audio_tune(sg_audio* a, uint32_t sound, float volume, float pitch)
{
    if (!a || sound >= a->def_count) return;
    sound_def* d = &a->defs[sound];
    d->volume = d->own_volume * (volume >= 0 ? volume : 1.0f);
    d->pitch = d->own_pitch * (pitch > 0 ? pitch : 1.0f);
    /* what loops it now: from its next record on (one-shots: from their next play) */
    for (uint32_t k = 0; k < a->voice_count + a->slot_count; k++) {
        slot_voice* v = k < a->voice_count ? &a->voices[k] : &a->slots[k - a->voice_count];
        if (v->loop_active && v->loop_sound == (int)sound) v->loop_base_volume = d->volume;
    }
}

uint32_t sg_audio_sounds_heard(sg_audio* a, float* out, uint32_t count)
{
    if (!a) return 0;
    for (uint32_t i = 0; out && i < count; i++) out[i] = 0.0f;
    if (!out || a->paused || a->suspended) return a->def_count;
    /* every one-shot still sounding: as placed, and shaped with its slot when a voice slot owns it */
    for (int i = 0; i < SG_AUDIO_MAX_SHOTS; i++) {
        shot_voice* s = &a->shots[i];
        if (!s->used || s->free_at > 0 || s->def < 0 || (uint32_t)s->def >= count || ma_sound_at_end(&s->sound)) continue;
        slot_voice* owner = voice_of(a, s->slot);
        const float l = (s->sp >= 0 ? s->level * s->sp_gain : s->base) * (owner ? shape_gain_of(a, owner) : 1.0f) * a->master;
        if (l > out[s->def]) out[s->def] = l;
    }
    /* every loop: the voice slots' and the legacy rows' */
    for (uint32_t k = 0; k < a->voice_count + a->slot_count; k++) {
        slot_voice* v = k < a->voice_count ? &a->voices[k] : &a->slots[k - a->voice_count];
        if (!v->loop_active || v->loop_sound < 0 || (uint32_t)v->loop_sound >= count) continue;
        const float l = loop_heard(a, v) * a->master;
        if (l > out[v->loop_sound]) out[v->loop_sound] = l;
    }
    return a->def_count;
}

float sg_audio_limiter_min_gain(sg_audio* a)
{
    return a && a->limiter ? a->limiter->peak_gain : 0.0f;
}

uint32_t sg_audio_cached_files(sg_audio* a)
{
    return a ? a->cached_files : 0;
}

float sg_audio_gain_at(sg_audio* a, uint32_t sound, float x, float y, float z, float range)
{
    const sound_def* d = a ? def_get(a, (int)sound) : NULL;
    if (!d) return 0.0f;
    float gain, pan;
    place(a, d, 0, x, y, z, range, &gain, &pan);
    return d->volume * gain;
}
