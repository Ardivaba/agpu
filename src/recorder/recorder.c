/*
 * recorder.c — in-game video recorder of a view (sgpu.h sg_view_record_*): the presented frame + the final audio mix
 * into an .mp4 (H.264 High + AAC through Media Foundation, record_mf.c).
 *
 * Per presented frame (sg_view_end, main thread):
 *   capture     a compute pass (shaders/engine/record_nv12.comp) turns the colour target into NV12, written straight
 *               into one of REC_SLOTS host-visible buffers; the frame's timestamp is its slot on a 1/fps grid of the
 *               recording clock (wall clock at present, or fixed_dt steps). No free buffer: the frame is dropped
 *               (SG_RECORD_NO_DROP: wait for one). Faster presents than fps are skipped; empty slots repeat a frame.
 *   overlay     HWND views: the REC badge / toast (rendered with GDI on the CPU when its text changes) is copied into
 *               the swapchain image after the colour target was blitted there, so it is never recorded.
 *   submitted   the buffer is queued for the worker with the frame's timeline value.
 * Worker thread: opens the encoder (so pressing record never stalls a frame), waits for each queued buffer's timeline
 * value (vkWaitSemaphores, thread-safe), copies its rows into an MF sample, frees the buffer, writes the sample with
 * the duration up to the next one, and moves the audio that arrived meanwhile from the tap ring (filled on the audio
 * thread by sg_audio_set_tap, after the limiter) into the AAC stream, timestamped by sample count from the same start.
 * Stopping (asked, view resized, submission failed, view destroyed) removes the tap, lets the worker drain what is
 * queued and finalize the file; the view keeps drawing "Saving…" then "Saved: <path>".
 */
#if (defined(_WIN32) || defined(__APPLE__)) && !defined(__EMSCRIPTEN__)   /* macOS: the encoder is record_avf.m */

#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>

#include "core.h"
#include "audio/audio.h"
#include "record_mf.h"
#include "sg_engine_shaders.h"

#include <math.h>
#include <stdatomic.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define REC_SLOTS        8                 /* capture buffers in flight to the encoder (~133 ms at 60 fps) */
#define REC_RATE         48000u
#define REC_RING_FRAMES  (REC_RATE * 4u)   /* 4 s of stereo audio between the audio thread and the encoder */
#define REC_CHUNK        4800u             /* audio frames per AAC input sample (100 ms) */
#define REC_CUTS         64u
#define REC_CUT_PENDING  UINT64_MAX
#define REC_FADE         240u              /* 5 ms fade out / in at each cut: no clicks */
#define OV_MAX_W         2048u
#define OV_MAX_H         160u

enum { SLOT_FREE, SLOT_RECORDED, SLOT_QUEUED };

typedef struct rec_slot {
    sg_buffer buf;
    uint64_t  value;    /* timeline value of the frame that filled it */
    int64_t   grid;     /* timestamp: index on the 1/fps grid */
    int       state;    /* SLOT_*, under the session lock */
} rec_slot;

typedef struct rec_session {
    sg_context*  ctx;
    uint32_t     w, h;            /* view size when started (a different size stops the recording) */
    uint32_t     enc_w, enc_h;    /* even */
    uint32_t     pitch;           /* NV12 row bytes in the readback buffers (multiple of 4) */
    uint32_t     fps, video_kbps, audio_kbps, flags;
    double       fixed_dt;
    char         path[1024];
    wchar_t      wpath[1024];

    rec_slot     slots[REC_SLOTS];
    uint32_t     next_slot;       /* main: ring position of the next capture */
    int          pending;         /* main: slot recorded into the frame being submitted, -1 none */
    bool         started;         /* main: the clock runs (encoder ready seen) */
    double       clock;           /* fixed_dt mode: seconds recorded */
    LARGE_INTEGER t0;             /* wall mode: QPC at start */
    int64_t      last_grid;
    bool         tap;             /* this session owns the audio tap */
    bool         paused;          /* main: no frames / audio are taken; the recording clock stands still */
    LARGE_INTEGER pause_t;        /* wall mode: QPC when paused */
    int64_t      paused_ticks;    /* wall mode: QPC ticks spent paused (left out of the recording clock) */

    HANDLE       thread;
    SRWLOCK      lock;
    CONDITION_VARIABLE cv;        /* worker: work queued / stop; main (NO_DROP): a slot was freed */
    uint32_t     queue[REC_SLOTS], q_head, q_count;
    volatile LONG ready;          /* 1 encoder open, -1 failed */
    volatile LONG stop;
    volatile LONG done;

    float*       ring;            /* SPSC: audio thread → worker */
    _Atomic uint64_t a_write, a_read, a_overflow;
    uint64_t     a_seg, a_skip;   /* worker: ring position the current segment starts at; frames still to drop */
    /* cuts (under lock): a pause ends a segment at ring position pos; the resume gives the audio time (frames) the
       next segment starts at, matching the video clock (REC_CUT_PENDING until then) */
    struct { uint64_t pos, target; } cuts[REC_CUTS];
    uint32_t     cut_head, cut_count;

    /* diagnostics (main): presents while recording, the ones skipped as faster than fps, dropped for want of a free
       buffer (the recorder's fault), captured; the game's present intervals in ms: <=17.5, <=25, <=34, <=50, <=100, more */
    uint64_t     presented, skipped, captured;
    uint32_t     hist[6];
    LARGE_INTEGER last_present;
    /* results (written by the worker, read once done): frames in the file (captured + duplicated) */
    uint64_t     frames, dropped, duplicated;
    double       seconds;
    uint64_t     bytes;
    int          stop_reason;
    char         encoder[128];
    char         error[256];
} rec_session;

typedef struct sg_recorder {
    sg_view*     view;
    rec_session* cur;             /* capturing */
    rec_session* old;             /* stopped, finalizing in the background */
    sg_pipeline  pipe;
    bool         pipe_ok;
    /* last finished recording (status) */
    sg_record_status last;
    /* overlay */
    sg_buffer    ob[SG_FRAMES_IN_FLIGHT];
    uint32_t     ob_version[SG_FRAMES_IN_FLIGHT];
    uint32_t*    pix;             /* BGRA, pw x ph */
    uint32_t     pw, ph, version;
    char         shown[1200];     /* the text pix shows ("" = nothing) */
    uint32_t     shown_h;
    char         toast[1200];
    int          toast_kind;      /* 0 info (Saving…), 1 saved, 2 error */
    double       toast_until;
} sg_recorder;

static rec_session* g_tap_owner;   /* one tap per process (the player has one view) */

static double now_s(void) { return sg_time_seconds(); }

/* ------------------------------------------------------------------ audio tap (audio thread) */

static void rec_tap(void* user, const float* stereo, uint32_t frames, uint32_t rate)
{
    rec_session* s = (rec_session*)user;
    if (!s || rate != REC_RATE) return;
    uint64_t w = atomic_load_explicit(&s->a_write, memory_order_relaxed);
    uint64_t r = atomic_load_explicit(&s->a_read, memory_order_acquire);
    uint64_t space = REC_RING_FRAMES - (w - r);
    uint32_t n = frames < space ? frames : (uint32_t)space;
    if (n < frames) atomic_fetch_add(&s->a_overflow, frames - n);
    uint32_t at = (uint32_t)(w % REC_RING_FRAMES);
    uint32_t first = REC_RING_FRAMES - at < n ? REC_RING_FRAMES - at : n;
    memcpy(s->ring + (size_t)at * 2, stereo, (size_t)first * 8);
    if (n > first) memcpy(s->ring, stereo + (size_t)first * 2, (size_t)(n - first) * 8);
    atomic_store_explicit(&s->a_write, w + n, memory_order_release);
}

static void tap_install(rec_session* s)
{
    if (s->tap || (s->flags & SG_RECORD_NO_AUDIO) || g_tap_owner) return;
    g_tap_owner = s;
    s->tap = true;
    sg_audio_set_tap(rec_tap, s);
}

static void tap_remove(rec_session* s)
{
    if (!s->tap) return;
    sg_audio_set_tap(NULL, NULL);
    g_tap_owner = NULL;
    s->tap = false;
}

/* ------------------------------------------------------------------ worker */

typedef struct audio_out {
    uint64_t written;     /* frames written to the AAC stream */
    int16_t  pcm[REC_CHUNK * 2];
} audio_out;

static bool write_pcm(rec_mf* mf, audio_out* ao, const float* src, uint32_t frames)
{
    for (uint32_t i = 0; i < frames * 2; i++) {
        float v = src ? src[i] : 0.0f;
        v = v > 1.0f ? 1.0f : v < -1.0f ? -1.0f : v;
        ao->pcm[i] = (int16_t)lrintf(v * 32767.0f);
    }
    bool ok = rec_mf_write_audio(mf, ao->pcm, frames, (int64_t)(ao->written * 10000000ull / REC_RATE));
    ao->written += frames;
    return ok;
}

/* silence up to `until` frames: no audio arrives (no sound module, a paused device) but the video goes on */
static bool fill_silence(rec_mf* mf, audio_out* ao, uint64_t until)
{
    while (ao->written < until) {
        uint64_t n = until - ao->written;
        if (!write_pcm(mf, ao, NULL, (uint32_t)(n < REC_CHUNK ? n : REC_CHUNK))) return false;
    }
    return true;
}

/* moves ring audio into the AAC stream, at most up to `limit` frames written in total. The last REC_FADE frames stay
   in the ring (a pause may still need to fade them out) unless `final`. At a cut the stream is padded with silence or
   the next segment's start is skipped so that it begins at the cut's target time; segments fade out and in over
   REC_FADE frames. */
static bool drain_audio(rec_session* s, rec_mf* mf, audio_out* ao, uint64_t limit, bool final)
{
    float buf[REC_CHUNK * 2];
    for (;;) {
        uint64_t r = atomic_load_explicit(&s->a_read, memory_order_relaxed);
        uint64_t w = atomic_load_explicit(&s->a_write, memory_order_acquire);
        AcquireSRWLockExclusive(&s->lock);
        bool cut = s->cut_count > 0;
        uint64_t cut_pos = cut ? s->cuts[s->cut_head].pos : 0, cut_target = cut ? s->cuts[s->cut_head].target : 0;
        ReleaseSRWLockExclusive(&s->lock);
        if (cut && r >= cut_pos) {
            if (cut_target == REC_CUT_PENDING) return true;   /* paused: the next segment's time isn't known yet */
            if (ao->written < cut_target) { if (!fill_silence(mf, ao, cut_target)) return false; }
            else s->a_skip += ao->written - cut_target;
            AcquireSRWLockExclusive(&s->lock);
            s->cut_head = (s->cut_head + 1) % REC_CUTS;
            s->cut_count--;
            ReleaseSRWLockExclusive(&s->lock);
            s->a_seg = r;
            continue;
        }
        uint64_t end = cut ? cut_pos : final ? w : (w > REC_FADE ? w - REC_FADE : 0);
        if (end > w) end = w;
        if (s->a_skip && r < end) {   /* the segment started late against the video: drop its first frames */
            uint64_t d = end - r < s->a_skip ? end - r : s->a_skip;
            s->a_skip -= d;
            atomic_store_explicit(&s->a_read, r + d, memory_order_release);
            s->a_seg = r + d;
            continue;
        }
        uint64_t avail = end > r ? end - r : 0;
        if (ao->written + avail > limit) avail = limit > ao->written ? limit - ao->written : 0;
        if (!avail) return true;
        uint32_t at = (uint32_t)(r % REC_RING_FRAMES);
        uint32_t n = (uint32_t)(avail < REC_CHUNK ? avail : REC_CHUNK);
        if (n > REC_RING_FRAMES - at) n = REC_RING_FRAMES - at;
        const float* src = s->ring + (size_t)at * 2;
        for (uint32_t k = 0; k < n; k++) {
            uint64_t pos = r + k;
            float g = 1.0f;
            if (pos - s->a_seg < REC_FADE) g = ((float)(pos - s->a_seg) + 0.5f) / REC_FADE;
            if (cut && cut_pos - pos <= REC_FADE) g *= ((float)(cut_pos - pos) - 0.5f) / REC_FADE;
            buf[k * 2] = src[k * 2] * g;
            buf[k * 2 + 1] = src[k * 2 + 1] * g;
        }
        bool ok = write_pcm(mf, ao, buf, n);
        atomic_store_explicit(&s->a_read, r + n, memory_order_release);
        if (!ok) return false;
    }
}


static void slot_free(rec_session* s, int idx)
{
    AcquireSRWLockExclusive(&s->lock);
    s->slots[idx].state = SLOT_FREE;
    ReleaseSRWLockExclusive(&s->lock);
    WakeAllConditionVariable(&s->cv);
}

static DWORD WINAPI rec_worker(void* arg)
{
    rec_session* s = (rec_session*)arg;
    rec_mf_desc d = {
        .width = s->enc_w, .height = s->enc_h, .fps = s->fps, .video_kbps = s->video_kbps, .audio_kbps = s->audio_kbps,
        .audio = !(s->flags & SG_RECORD_NO_AUDIO),
    };
    rec_mf* mf = rec_mf_open(s->wpath, &d, s->error, sizeof s->error);
    if (!mf) {
        InterlockedExchange(&s->ready, -1);
        s->stop_reason = 2;
        WakeAllConditionVariable(&s->cv);
        InterlockedExchange(&s->done, 1);
        return 0;
    }
    snprintf(s->encoder, sizeof s->encoder, "%s", rec_mf_encoder(mf));
    InterlockedExchange(&s->ready, 1);
    WakeAllConditionVariable(&s->cv);

    audio_out* ao = calloc(1, sizeof *ao);
    bool wall = s->fixed_dt <= 0;
    bool audio = !(s->flags & SG_RECORD_NO_AUDIO);
    bool ok = ao != NULL, gpu_dead = false;
    if (!ao) snprintf(s->error, sizeof s->error, "out of memory");
    void* held = NULL;            /* the previous frame, written once the next one gives its duration */
    int64_t held_grid = -1;
    const int64_t tick = 10000000ll;   /* 100 ns units per second */

    for (;;) {
        AcquireSRWLockExclusive(&s->lock);
        while (!s->q_count && !s->stop) SleepConditionVariableSRW(&s->cv, &s->lock, 50, 0);
        int idx = -1;
        if (s->q_count) {
            idx = (int)s->queue[s->q_head];
            s->q_head = (s->q_head + 1) % REC_SLOTS;
            s->q_count--;
        }
        bool stopping = s->stop != 0;
        ReleaseSRWLockExclusive(&s->lock);
        if (idx < 0) {
            if (stopping) break;
            /* no frames (a minimized window, a stalled game): the audio goes on, so the ring never overflows and the
               video, timestamped by the same clock, holds its last frame until frames come again */
            if (ok && audio) ok = drain_audio(s, mf, ao, UINT64_MAX, false);
            continue;
        }
        rec_slot* sl = &s->slots[idx];
        if (!gpu_dead) {
            VkSemaphoreWaitInfo wi = {
                .sType = VK_STRUCTURE_TYPE_SEMAPHORE_WAIT_INFO, .semaphoreCount = 1,
                .pSemaphores = &s->ctx->core->timeline, .pValues = &sl->value,
            };
            for (;;) {
                VkResult vr = vkWaitSemaphores(s->ctx->device, &wi, 100000000ull);
                if (vr == VK_SUCCESS) break;
                if (vr != VK_TIMEOUT) { gpu_dead = true; break; }
            }
        }
        if (gpu_dead || !ok) { slot_free(s, idx); continue; }
        void* sample = rec_mf_video_sample(mf, (const uint8_t*)sl->buf.mapped, s->pitch);
        int64_t grid = sl->grid;
        slot_free(s, idx);
        if (!sample) { ok = false; snprintf(s->error, sizeof s->error, "out of memory for a video sample"); continue; }
        /* constant frame rate: the held frame fills every slot up to this one (repeats where the game was late) */
        for (int64_t g = held_grid; held && g < grid; g++) {
            void* next = g + 1 < grid ? rec_mf_dup_sample(mf, held) : NULL;
            if (ok) ok = rec_mf_write_video(mf, held, g * tick / s->fps, tick / s->fps);
            else rec_mf_release_sample(held);
            if (g > held_grid) s->duplicated++;
            s->frames++;
            held = next;
        }
        if (held) { rec_mf_release_sample(held); held = NULL; }
        if (!ok && !s->error[0]) snprintf(s->error, sizeof s->error, "the encoder rejected a frame");
        held = sample;
        held_grid = grid;
        if (ok && audio) {
            uint64_t vframes = (uint64_t)(grid * (int64_t)REC_RATE / s->fps);   /* the frame's time in audio frames */
            ok = drain_audio(s, mf, ao, UINT64_MAX, false);
            uint64_t lag = wall ? REC_RATE * 3 / 10 : 2 * REC_FADE;
            if (ok && ao->written + lag < vframes) ok = fill_silence(mf, ao, vframes - (wall ? REC_RATE / 10 : 0));
            if (!ok && !s->error[0]) snprintf(s->error, sizeof s->error, "the AAC encoder rejected audio");
        }
    }
    if (held) {
        if (ok) ok = rec_mf_write_video(mf, held, held_grid * tick / s->fps, tick / s->fps);
        else rec_mf_release_sample(held);
        s->frames++;
    }
    if (ok && audio && held_grid >= 0) {
        /* the audio ends with the video */
        uint64_t end = (uint64_t)((held_grid + 1) * (int64_t)REC_RATE / s->fps);
        ok = drain_audio(s, mf, ao, end, true) && fill_silence(mf, ao, end);
    }
    s->seconds = held_grid >= 0 ? (double)(held_grid + 1) / s->fps : 0;   /* the file's length */
    char cerr[256] = { 0 };
    if (!rec_mf_close(mf, cerr, sizeof cerr) && !s->error[0]) snprintf(s->error, sizeof s->error, "%s", cerr);
    if (gpu_dead && !s->error[0]) snprintf(s->error, sizeof s->error, "the GPU was lost; the recording ends there");
    WIN32_FILE_ATTRIBUTE_DATA fa;
    if (GetFileAttributesExW(s->wpath, GetFileExInfoStandard, &fa))
        s->bytes = ((uint64_t)fa.nFileSizeHigh << 32) | fa.nFileSizeLow;
    free(ao);
    if (!ok && !s->stop_reason) s->stop_reason = 2;
    InterlockedExchange(&s->done, 1);
    WakeAllConditionVariable(&s->cv);
    return 0;
}

/* ------------------------------------------------------------------ sessions (main thread) */

static void session_free(rec_session* s)
{
    if (!s) return;
    uint64_t last = 0;
    for (int i = 0; i < REC_SLOTS; i++) if (s->slots[i].value > last) last = s->slots[i].value;
    if (last) sg_timeline_wait(s->ctx, last);
    for (int i = 0; i < REC_SLOTS; i++) sg_buffer_destroy(s->ctx, &s->slots[i].buf);
    free(s->ring);
    free(s);
}

static void toast(sg_recorder* r, int kind, double secs, const char* fmt, ...)
{
    va_list ap;
    va_start(ap, fmt);
    vsnprintf(r->toast, sizeof r->toast, fmt, ap);
    va_end(ap);
    r->toast_kind = kind;
    r->toast_until = now_s() + secs;
}

/* joins a session's worker, keeps its results as the last status, logs and toasts the outcome */
static void session_finish(sg_recorder* r, rec_session* s)
{
    if (s->thread) {
        WaitForSingleObject(s->thread, INFINITE);
        CloseHandle(s->thread);
        s->thread = NULL;
    }
    sg_context* ctx = s->ctx;
    sg_record_status* st = &r->last;
    memset(st, 0, sizeof *st);
    st->size = sizeof *st;
    st->stop_reason = s->stop_reason;
    st->seconds = s->seconds;
    st->frames = s->frames;
    st->dropped = s->dropped;
    st->duplicated = s->duplicated;
    st->presented = s->presented;
    st->bytes = s->bytes;
    snprintf(st->path, sizeof st->path, "%s", s->path);
    snprintf(st->encoder, sizeof st->encoder, "%s", s->encoder);
    snprintf(st->error, sizeof st->error, "%s", s->error);
    uint64_t overflow = atomic_load(&s->a_overflow);
    if (s->ready < 0 || (s->frames == 0 && s->error[0])) {
        sg_log(ctx, SG_LOG_ERROR, "recorder: %s", s->error);
        toast(r, 2, 6.0, "Recording failed: %s", s->error);
        if (s->ready >= 0) DeleteFileW(s->wpath);
    } else if (s->frames == 0) {
        /* stopped before the first frame (P pressed twice while the encoder opened): no empty files */
        DeleteFileW(s->wpath);
        st->path[0] = 0;
        toast(r, 0, 3.0, "Recording discarded (no frames)");
    } else {
        sg_log(ctx, s->error[0] ? SG_LOG_WARN : SG_LOG_INFO,
               "recorder: saved %s (%.1f s, %llu frames, %.1f MB, %ux%u, %s%s%s)%s%s", s->path, s->seconds,
               (unsigned long long)s->frames, (double)s->bytes / 1048576.0, s->enc_w,
               s->enc_h, s->encoder[0] ? s->encoder : "H.264", overflow ? ", audio overflow" : "",
               s->stop_reason == 1 ? ", stopped: the window was resized" : "", s->error[0] ? "; " : "", s->error);
        /* where frames went: the game's presents vs. what the recorder did with them */
        sg_log(ctx, SG_LOG_INFO,
               "recorder: %llu presents: %llu captured, %llu faster than %u fps, %llu dropped by the recorder (no free buffer); "
               "file: %llu frames = %llu captured + %llu repeated where the game was late; game frame times (ms) "
               "<=17.5: %u, <=25: %u, <=34: %u, <=50: %u, <=100: %u, >100: %u",
               (unsigned long long)s->presented, (unsigned long long)s->captured, (unsigned long long)s->skipped, s->fps,
               (unsigned long long)s->dropped, (unsigned long long)s->frames, (unsigned long long)(s->frames - s->duplicated),
               (unsigned long long)s->duplicated, s->hist[0], s->hist[1], s->hist[2], s->hist[3], s->hist[4], s->hist[5]);
        toast(r, s->error[0] ? 2 : 1, 5.0, "%s\x1f%s", s->stop_reason == 1 ? "Window resized, recording stopped. Saved: " : "Saved: ",
              s->path);
    }
    session_free(s);
}

/* asks the current session to stop: it keeps finalizing as r->old */
static void session_stop(sg_recorder* r, int reason, bool wait)
{
    rec_session* s = r->cur;
    if (!s) return;
    r->cur = NULL;
    tap_remove(s);
    if (!s->stop_reason) s->stop_reason = reason;
    AcquireSRWLockExclusive(&s->lock);
    s->stop = 1;
    ReleaseSRWLockExclusive(&s->lock);
    WakeAllConditionVariable(&s->cv);
    if (r->old) { session_finish(r, r->old); r->old = NULL; }
    if (wait) session_finish(r, s);
    else {
        r->old = s;
        toast(r, 0, 3600.0, "Saving \x1f%s", s->path);
    }
}

/* finished background work, a worker that gave up */
static void poll(sg_recorder* r)
{
    if (r->old && r->old->done) { session_finish(r, r->old); r->old = NULL; }
    if (r->cur && r->cur->done) session_stop(r, 2, true);
}

static sg_recorder* recorder_of(sg_view* v, bool create)
{
    sg_recorder** p = sg_view_recorder(v);
    if (!*p && create) {
        *p = calloc(1, sizeof **p);
        if (*p) (*p)->view = v;
    }
    return *p;
}

static uint32_t auto_kbps(uint32_t w, uint32_t h, uint32_t fps)
{
    /* ~0.047 bits per pixel per frame: ~3.6 Mbps at 1500x860@60, ~5.8 Mbps at 1080p60 (~30-45 MB/min) */
    double kbps = (double)w * h * fps * 0.0466 / 1000.0;
    if (kbps < 1000) kbps = 1000;
    if (kbps > 50000) kbps = 50000;
    return (uint32_t)kbps;
}

SG_API sg_result sg_view_record_start(sg_view* v, const sg_record_desc* desc_in)
{
    if (!v || !desc_in) return sg_fail(SG_ERROR_INVALID_ARG, "sg_view_record_start: bad arguments");
    sg_record_desc* desc = sg_abi_widen(desc_in, 1, sizeof *desc, "sg_view_record_start: desc");
    if (!desc) return SG_ERROR_INVALID_ARG;
    if (!desc->path || !desc->path[0]) { free(desc); return sg_fail(SG_ERROR_INVALID_ARG, "sg_view_record_start: no path"); }
    sg_recorder* r = recorder_of(v, true);
    if (!r) { free(desc); return sg_fail(SG_ERROR, "out of memory"); }
    sg_context* ctx = sg_view_context(v);
    session_stop(r, 0, false);
    poll(r);

    if (!r->pipe_ok) {
        sg_spirv cs = { (uint32_t*)sg_spv_record_nv12_comp, sizeof sg_spv_record_nv12_comp };
        sg_binding_layout b0 = { 0, SG_BIND_SAMPLED_IMAGE };
        sg_result pr = sg_compute_pipeline_create(ctx, &cs, "main", &b0, 1, 24, &r->pipe);
        if (pr) { free(desc); return pr; }
        r->pipe_ok = true;
    }

    uint32_t w, h;
    sg_view_size(v, &w, &h);
    if (w < 16 || h < 16) { free(desc); return sg_fail(SG_ERROR, "the view is too small to record (%ux%u)", w, h); }
    rec_session* s = calloc(1, sizeof *s);
    if (!s) { free(desc); return sg_fail(SG_ERROR, "out of memory"); }
    s->ctx = ctx;
    s->w = w; s->h = h;
    s->enc_w = w & ~1u; s->enc_h = h & ~1u;   /* H.264 wants even sizes: an odd view loses its last column / row */
    s->pitch = (s->enc_w + 3u) & ~3u;
    s->fps = desc->fps ? desc->fps : 60;
    if (s->fps > 240) s->fps = 240;
    s->video_kbps = desc->video_kbps ? desc->video_kbps : auto_kbps(s->enc_w, s->enc_h, s->fps);
    s->audio_kbps = desc->audio_kbps ? desc->audio_kbps : 128;
    s->flags = desc->flags;
    s->fixed_dt = desc->fixed_dt > 0 ? desc->fixed_dt : 0;
    s->pending = -1;
    s->last_grid = -1;
    snprintf(s->path, sizeof s->path, "%s", desc->path);
    free(desc);
    MultiByteToWideChar(CP_UTF8, 0, s->path, -1, s->wpath, 1024);
    InitializeSRWLock(&s->lock);
    InitializeConditionVariable(&s->cv);

    char dir[1024];
    sg_path_dir(s->path, dir, sizeof dir);
    if (dir[0] && !sg_dir_exists(dir) && sg_mkdirs(dir) != SG_OK) {
        free(s);
        return sg_fail(SG_ERROR_IO, "can't create the folder %s", dir);
    }
    VkDeviceSize bytes = (VkDeviceSize)s->pitch * s->enc_h * 3u / 2u;
    sg_result res = SG_OK;
    for (int i = 0; i < REC_SLOTS && res == SG_OK; i++) res = sg_buffer_create(ctx, bytes, 0, SG_MEM_READBACK, &s->slots[i].buf);
    s->ring = res == SG_OK ? calloc((size_t)REC_RING_FRAMES * 2, sizeof(float)) : NULL;
    if (res != SG_OK || !s->ring) {
        session_free(s);
        return res ? res : sg_fail(SG_ERROR, "out of memory");
    }
    s->thread = CreateThread(NULL, 0, rec_worker, s, 0, NULL);
    if (!s->thread) { session_free(s); return sg_fail(SG_ERROR, "can't start the recorder thread"); }
    r->cur = s;
    r->toast_until = 0;
    if (s->flags & SG_RECORD_NO_DROP) {
        /* deterministic runs: the first frame after this call is recorded */
        AcquireSRWLockExclusive(&s->lock);
        while (!s->ready) SleepConditionVariableSRW(&s->cv, &s->lock, INFINITE, 0);
        ReleaseSRWLockExclusive(&s->lock);
        if (s->ready < 0) {
            char msg[256];
            snprintf(msg, sizeof msg, "%s", s->error);
            session_stop(r, 2, true);
            return sg_fail(SG_ERROR, "recorder: %s", msg);
        }
        if (s->fixed_dt > 0) {
            /* the clock starts now: the audio of the next update belongs to the next frame */
            s->started = true;
            QueryPerformanceCounter(&s->t0);
            tap_install(s);
        }
    }
    sg_log(ctx, SG_LOG_INFO, "recorder: recording %ux%u @ %u fps, %u kbps video, %u kbps audio → %s", s->enc_w, s->enc_h,
           s->fps, s->video_kbps, (s->flags & SG_RECORD_NO_AUDIO) ? 0 : s->audio_kbps, s->path);
    return SG_OK;
}

SG_API sg_result sg_view_record_stop(sg_view* v, int32_t wait)
{
    if (!v) return sg_fail(SG_ERROR_INVALID_ARG, "sg_view_record_stop: view is NULL");
    sg_recorder* r = recorder_of(v, false);
    if (!r) return SG_OK;
    session_stop(r, 0, wait != 0);
    if (wait && r->old) { session_finish(r, r->old); r->old = NULL; }
    poll(r);
    return SG_OK;
}

/* recorded time: the clock stands still while paused */
static double session_seconds(rec_session* s)
{
    if (!s->started) return 0;
    if (s->fixed_dt > 0) return s->clock;
    LARGE_INTEGER now, f;
    if (s->paused) now = s->pause_t;
    else QueryPerformanceCounter(&now);
    QueryPerformanceFrequency(&f);
    return (double)(now.QuadPart - s->t0.QuadPart - s->paused_ticks) / (double)f.QuadPart;
}

/* pause: the tap stops (set_tap waits for a block in flight) and the segment's audio ends where the ring is now;
   resume: the next segment's audio starts at the recording clock, which skipped the pause */
static void session_pause(rec_session* s, bool pause)
{
    if (pause == s->paused) return;
    if (!s->started) { s->paused = pause; return; }   /* nothing recorded yet */
    if (pause) {
        QueryPerformanceCounter(&s->pause_t);
        s->paused = true;
        if (s->tap) {
            sg_audio_set_tap(NULL, NULL);
            AcquireSRWLockExclusive(&s->lock);
            if (s->cut_count < REC_CUTS) {
                uint32_t k = (s->cut_head + s->cut_count++) % REC_CUTS;
                s->cuts[k].pos = atomic_load(&s->a_write);
                s->cuts[k].target = REC_CUT_PENDING;
            }
            ReleaseSRWLockExclusive(&s->lock);
        }
    } else {
        LARGE_INTEGER now;
        QueryPerformanceCounter(&now);
        s->paused_ticks += now.QuadPart - s->pause_t.QuadPart;
        s->paused = false;
        s->last_present.QuadPart = 0;
        if (s->tap) {
            uint64_t target = (uint64_t)llround(session_seconds(s) * REC_RATE);
            AcquireSRWLockExclusive(&s->lock);
            if (s->cut_count) s->cuts[(s->cut_head + s->cut_count - 1) % REC_CUTS].target = target;
            ReleaseSRWLockExclusive(&s->lock);
            WakeAllConditionVariable(&s->cv);
            sg_audio_set_tap(rec_tap, s);
        }
    }
}

SG_API sg_result sg_view_record_pause(sg_view* v, int32_t paused)
{
    if (!v) return sg_fail(SG_ERROR_INVALID_ARG, "sg_view_record_pause: view is NULL");
    sg_recorder* r = recorder_of(v, false);
    if (!r || !r->cur) return sg_fail(SG_ERROR, "sg_view_record_pause: not recording");
    session_pause(r->cur, paused != 0);
    sg_log(sg_view_context(v), SG_LOG_INFO, "recorder: %s at %.2f s", paused ? "paused" : "resumed", session_seconds(r->cur));
    return SG_OK;
}

SG_API sg_result sg_view_record_status(sg_view* v, sg_record_status* out)
{
    if (!v) return sg_fail(SG_ERROR_INVALID_ARG, "sg_view_record_status: view is NULL");
    uint32_t n = sg_abi_out_bytes(out, sizeof(sg_record_status), "sg_view_record_status");
    if (!n) return SG_ERROR_INVALID_ARG;
    uint32_t caller = out->size;
    sg_record_status st = { .size = sizeof st };
    sg_recorder* r = recorder_of(v, false);
    if (r) {
        poll(r);
        st = r->last;
        st.size = sizeof st;
        st.recording = 0;
        st.finalizing = r->old != NULL;
        if (r->cur) {
            rec_session* s = r->cur;
            st.recording = 1;
            st.paused = s->paused;
            st.stop_reason = 0;
            st.seconds = session_seconds(s);
            st.frames = s->frames;
            st.dropped = s->dropped;
            st.duplicated = s->duplicated;
            st.presented = s->presented;
            st.bytes = 0;
            st.error[0] = 0;
            snprintf(st.path, sizeof st.path, "%s", s->path);
            snprintf(st.encoder, sizeof st.encoder, "%s", s->encoder);
        }
    }
    memcpy(out, &st, n);
    out->size = caller;
    return SG_OK;
}

/* ------------------------------------------------------------------ capture hooks (sg_view_end) */

void sg_recorder_capture(sg_view* v, VkCommandBuffer cmd)
{
    sg_recorder* r = recorder_of(v, false);
    if (!r) return;
    poll(r);
    rec_session* s = r->cur;
    if (!s || s->ready <= 0) return;
    uint32_t w, h;
    sg_view_size(v, &w, &h);
    if (w != s->w || h != s->h) { session_stop(r, 1, false); return; }   /* never resized mid-file */

    if (s->paused) return;   /* nothing recorded, the clock stands still */
    if (!s->started) {
        s->started = true;
        QueryPerformanceCounter(&s->t0);
        s->clock = 0;
        tap_install(s);
    }
    double t;
    if (s->fixed_dt > 0) { t = s->clock; s->clock += s->fixed_dt; }
    else t = session_seconds(s);
    s->presented++;
    if (s->fixed_dt <= 0) {
        LARGE_INTEGER now, f;
        QueryPerformanceCounter(&now);
        QueryPerformanceFrequency(&f);
        if (s->last_present.QuadPart) {
            double ms = (double)(now.QuadPart - s->last_present.QuadPart) * 1000.0 / (double)f.QuadPart;
            s->hist[ms <= 17.5 ? 0 : ms <= 25 ? 1 : ms <= 34 ? 2 : ms <= 50 ? 3 : ms <= 100 ? 4 : 5]++;
        }
        s->last_present = now;
    }
    /* the frame's slot on the 1/fps grid. A frame up to 3/4 of a slot early takes the next free slot instead of being
       skipped: presents jittering around 60 Hz (or bunched after a hitch) would otherwise skip one slot and leave the
       next one empty. Slots no frame reaches repeat the previous frame (the worker writes duplicates). */
    double ft = t * s->fps;
    int64_t grid = (int64_t)floor(ft + 0.5);
    if (grid <= s->last_grid) {
        if (ft < (double)s->last_grid + 0.25) { s->skipped++; return; }   /* faster than fps */
        grid = s->last_grid + 1;
    }

    rec_slot* sl = &s->slots[s->next_slot];
    AcquireSRWLockExclusive(&s->lock);
    if (sl->state != SLOT_FREE && (s->flags & SG_RECORD_NO_DROP))
        while (sl->state != SLOT_FREE && !s->done) SleepConditionVariableSRW(&s->cv, &s->lock, 100, 0);
    bool free_slot = sl->state == SLOT_FREE;
    if (free_slot) sl->state = SLOT_RECORDED;
    ReleaseSRWLockExclusive(&s->lock);
    if (!free_slot) { s->dropped++; return; }   /* the encoder is behind: drop (its slot repeats the last frame) */
    s->captured++;

    sg_image* color = sg_view_color(v);
    sg_cmd_image_barrier(cmd, color, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
    sg_sampler_desc sd = { VK_FILTER_NEAREST, VK_SAMPLER_MIPMAP_MODE_NEAREST, VK_SAMPLER_ADDRESS_MODE_CLAMP_TO_EDGE, false };
    sg_bind b = { .binding = 0, .image = color, .sampler = sg_sampler_get(s->ctx, &sd) };
    struct { uint64_t dst; uint32_t width, height, pitch, uv_offset; } push = {
        sl->buf.address, s->enc_w, s->enc_h, s->pitch, s->pitch * s->enc_h,
    };
    uint32_t gx = ((s->enc_w + 3u) / 4u + 7u) / 8u, gy = (s->enc_h / 2u + 7u) / 8u;   /* 4x2 pixel blocks */
    sg_cmd_dispatch(cmd, &r->pipe, &b, 1, &push, sizeof push, gx, gy, 1);
    VkMemoryBarrier2 mb = {
        .sType = VK_STRUCTURE_TYPE_MEMORY_BARRIER_2,
        .srcStageMask = VK_PIPELINE_STAGE_2_COMPUTE_SHADER_BIT, .srcAccessMask = VK_ACCESS_2_SHADER_STORAGE_WRITE_BIT,
        .dstStageMask = VK_PIPELINE_STAGE_2_HOST_BIT, .dstAccessMask = VK_ACCESS_2_HOST_READ_BIT,
    };
    VkDependencyInfo di = { .sType = VK_STRUCTURE_TYPE_DEPENDENCY_INFO, .memoryBarrierCount = 1, .pMemoryBarriers = &mb };
    vkCmdPipelineBarrier2(cmd, &di);
    sl->grid = grid;
    s->last_grid = grid;
    s->pending = (int)s->next_slot;
    s->next_slot = (s->next_slot + 1) % REC_SLOTS;
}

void sg_recorder_submitted(sg_view* v, uint64_t value)
{
    sg_recorder* r = recorder_of(v, false);
    rec_session* s = r ? r->cur : NULL;
    if (!s || s->pending < 0) return;
    int idx = s->pending;
    s->pending = -1;
    AcquireSRWLockExclusive(&s->lock);
    if (value) {
        s->slots[idx].value = value;
        s->slots[idx].state = SLOT_QUEUED;
        s->queue[(s->q_head + s->q_count) % REC_SLOTS] = (uint32_t)idx;
        s->q_count++;
    } else s->slots[idx].state = SLOT_FREE;
    ReleaseSRWLockExclusive(&s->lock);
    WakeAllConditionVariable(&s->cv);
    if (!value) {
        snprintf(s->error, sizeof s->error, "a frame couldn't be submitted (device lost?); the recording ends there");
        session_stop(r, 2, false);
    }
}

void sg_recorder_view_destroy(sg_view* v)
{
    sg_recorder** p = sg_view_recorder(v);
    sg_recorder* r = *p;
    if (!r) return;
    session_stop(r, 0, true);
    if (r->old) { session_finish(r, r->old); r->old = NULL; }
    sg_context* ctx = sg_view_context(v);
    sg_timeline_wait(ctx, sg_timeline_last_submitted(ctx));
    for (int i = 0; i < SG_FRAMES_IN_FLIGHT; i++) sg_buffer_destroy(ctx, &r->ob[i]);
    if (r->pipe_ok) sg_pipeline_destroy(ctx, &r->pipe);
    free(r->pix);
    free(r);
    *p = NULL;
}

/* ------------------------------------------------------------------ overlay (REC badge, toasts) */

/* renders `text` into r->pix: a dark badge, a dot of `dot` colour (0 = none), white text; BGRA */
#ifdef __APPLE__
/* CoreText stands in for GDI (record_avf.m) */
bool rec_badge_render(const char* text, uint32_t dot, int shape, uint32_t view_w, uint32_t view_h, uint32_t max_w, uint32_t max_h,
                      uint32_t** out_pix, uint32_t* out_w, uint32_t* out_h);
static void overlay_render(sg_recorder* r, const char* text, uint32_t dot, int shape, uint32_t view_w, uint32_t view_h)
{
    free(r->pix);
    r->pix = NULL;
    r->pw = r->ph = 0;
    uint32_t* pix = NULL;
    uint32_t w = 0, h = 0;
    if (!rec_badge_render(text, dot, shape, view_w, view_h, OV_MAX_W, OV_MAX_H, &pix, &w, &h)) return;
    r->pix = pix;
    r->pw = w;
    r->ph = h;
}
#else
static void overlay_render(sg_recorder* r, const char* text, uint32_t dot, int shape, uint32_t view_w, uint32_t view_h)
{
    int px = (int)(view_h / 45u);
    if (px < 14) px = 14;
    if (px > 30) px = 30;
    wchar_t wt[1200];
    MultiByteToWideChar(CP_UTF8, 0, text, -1, wt, 1200);
    HDC dc = CreateCompatibleDC(NULL);
    HFONT font = CreateFontW(-px, 0, 0, 0, FW_SEMIBOLD, FALSE, FALSE, FALSE, DEFAULT_CHARSET, OUT_DEFAULT_PRECIS,
                             CLIP_DEFAULT_PRECIS, ANTIALIASED_QUALITY, DEFAULT_PITCH | FF_SWISS, L"Segoe UI");
    HGDIOBJ old_font = SelectObject(dc, font);
    /* "prefix\x1fpath": the path part is shortened in its middle (DT_PATH_ELLIPSIS) when it doesn't fit */
    wchar_t* path_part = wcschr(wt, 0x1f);
    if (path_part) {
        *path_part++ = 0;
        for (wchar_t* c = path_part; *c; c++) if (*c == L'/') *c = L'\\';   /* DT_PATH_ELLIPSIS splits at backslashes */
    }
    SIZE ext = { 0, 0 }, pext = { 0, 0 };
    GetTextExtentPoint32W(dc, wt, (int)wcslen(wt), &ext);
    if (path_part) GetTextExtentPoint32W(dc, path_part, (int)wcslen(path_part), &pext);
    LONG prefix_cx = ext.cx;
    ext.cx += pext.cx;
    int pad = px * 2 / 3, dot_d = dot ? px * 2 / 3 : 0, gap = dot ? px / 2 : 0;
    int bh = px * 2;
    int max_w = (int)view_w - 2 * px;
    if (max_w > (int)OV_MAX_W) max_w = (int)OV_MAX_W;
    int bw = pad + dot_d + gap + (int)ext.cx + pad;
    if (bw > max_w) bw = max_w;
    if (bw < 8 || bh > (int)OV_MAX_H || max_w < 8) {
        SelectObject(dc, old_font);
        DeleteObject(font);
        DeleteDC(dc);
        r->pw = r->ph = 0;
        return;
    }
    BITMAPINFO bi = { .bmiHeader = { sizeof(BITMAPINFOHEADER), bw, -bh, 1, 32, BI_RGB } };
    void* bits = NULL;
    HBITMAP bmp = CreateDIBSection(dc, &bi, DIB_RGB_COLORS, &bits, NULL, 0);
    if (!bmp || !bits) {
        if (bmp) DeleteObject(bmp);
        SelectObject(dc, old_font);
        DeleteObject(font);
        DeleteDC(dc);
        r->pw = r->ph = 0;
        return;
    }
    HGDIOBJ old_bmp = SelectObject(dc, bmp);
    const uint32_t bg = 0x161616;
    uint32_t* p = (uint32_t*)bits;
    for (int i = 0; i < bw * bh; i++) p[i] = bg;
    SetBkMode(dc, TRANSPARENT);
    SetTextColor(dc, RGB(240, 240, 240));
    RECT tr = { pad + dot_d + gap, 0, bw - pad, bh };
    DrawTextW(dc, wt, -1, &tr, DT_SINGLELINE | DT_VCENTER | DT_LEFT | DT_NOPREFIX | DT_END_ELLIPSIS);
    if (path_part && tr.left + prefix_cx < tr.right) {
        RECT pr = { tr.left + prefix_cx, 0, tr.right, bh };
        DrawTextW(dc, path_part, -1, &pr, DT_SINGLELINE | DT_VCENTER | DT_LEFT | DT_NOPREFIX | DT_PATH_ELLIPSIS);
    }
    GdiFlush();
    if (dot) {
        /* an anti-aliased disc */
        float cx = (float)pad + dot_d * 0.5f, cy = bh * 0.5f, rad = dot_d * 0.5f;
        uint32_t dr = (dot >> 16) & 255, dg = (dot >> 8) & 255, db = dot & 255;
        for (int y = 0; y < bh; y++)
            for (int x = pad - 1; x < pad + dot_d + 1 && x < bw; x++) {
                if (x < 0) continue;
                float dx = x + 0.5f - cx, dy = y + 0.5f - cy;
                float cov = rad + 0.5f - sqrtf(dx * dx + dy * dy);
                if (shape == 2) {   /* pause: two bars, each ~1/3 of the disc's width, a gap between */
                    float bar = rad * 0.66f, half = rad * 0.9f;
                    float ax = fabsf(dx) - (rad - bar * 0.5f) * 0.75f;
                    float cx_ = bar * 0.5f + 0.5f - fabsf(ax), cy_ = half + 0.5f - fabsf(dy);
                    cov = cx_ < cy_ ? cx_ : cy_;
                }
                if (cov <= 0) continue;
                if (cov > 1) cov = 1;
                uint32_t o = p[y * bw + x];
                uint32_t orr = (o >> 16) & 255, og = (o >> 8) & 255, ob = o & 255;
                uint32_t nr = (uint32_t)(orr + (dr - (float)orr) * cov), ng = (uint32_t)(og + (dg - (float)og) * cov),
                         nb = (uint32_t)(ob + (db - (float)ob) * cov);
                p[y * bw + x] = (nr << 16) | (ng << 8) | nb;
            }
    }
    free(r->pix);
    r->pix = malloc((size_t)bw * bh * 4);
    if (r->pix) {
        for (int i = 0; i < bw * bh; i++) r->pix[i] = p[i] | 0xFF000000u;
        r->pw = (uint32_t)bw;
        r->ph = (uint32_t)bh;
    } else r->pw = r->ph = 0;
    SelectObject(dc, old_bmp);
    DeleteObject(bmp);
    SelectObject(dc, old_font);
    DeleteObject(font);
    DeleteDC(dc);
}

#endif

void sg_recorder_overlay(sg_view* v, VkCommandBuffer cmd, VkImage image, VkFormat format, VkExtent2D extent, uint32_t slot)
{
    sg_recorder* r = recorder_of(v, false);
    if (!r || slot >= SG_FRAMES_IN_FLIGHT) return;
    bool bgra = format == VK_FORMAT_B8G8R8A8_UNORM || format == VK_FORMAT_B8G8R8A8_SRGB;
    bool rgba = format == VK_FORMAT_R8G8B8A8_UNORM || format == VK_FORMAT_R8G8B8A8_SRGB;
    if (!bgra && !rgba) return;
    poll(r);
    char text[1200] = { 0 };
    uint32_t dot = 0;
    rec_session* s = r->cur;
    int shape = 1;
    if (s && !(s->flags & SG_RECORD_NO_OVERLAY)) {
        int secs = (int)session_seconds(s);
        const char* what = s->paused ? "PAUSED" : "REC";
        if (secs >= 3600) snprintf(text, sizeof text, "%s  %d:%02d:%02d", what, secs / 3600, secs / 60 % 60, secs % 60);
        else snprintf(text, sizeof text, "%s  %02d:%02d", what, secs / 60, secs % 60);
        dot = s->paused ? 0xF9A825 : 0xE53935;
        shape = s->paused ? 2 : 1;
    } else if (r->toast[0] && now_s() < r->toast_until) {
        snprintf(text, sizeof text, "%s", r->toast);
        dot = r->toast_kind == 2 ? 0xF9A825 : r->toast_kind == 1 ? 0x43A047 : 0x9E9E9E;
    }
    if (!text[0]) { r->shown[0] = 0; return; }
    if (strcmp(text, r->shown) || r->shown_h != extent.height) {
        overlay_render(r, text, dot, shape, extent.width, extent.height);
        snprintf(r->shown, sizeof r->shown, "%s", text);
        r->shown_h = extent.height;
        r->version++;
    }
    if (!r->pix || !r->pw || !r->ph) return;
    sg_context* ctx = sg_view_context(v);
    sg_buffer* ob = &r->ob[slot];
    if (!ob->buffer) {
        if (sg_buffer_create(ctx, (VkDeviceSize)OV_MAX_W * OV_MAX_H * 4, 0, SG_MEM_UPLOAD, ob) != SG_OK) return;
        r->ob_version[slot] = 0;
    }
    if (r->ob_version[slot] != r->version) {   /* the slot's previous frame finished (sg_view_begin waited for it) */
        uint32_t* dst = (uint32_t*)ob->mapped;
        size_t n = (size_t)r->pw * r->ph;
        if (bgra) memcpy(dst, r->pix, n * 4);
        else for (size_t i = 0; i < n; i++) { uint32_t c = r->pix[i]; dst[i] = (c & 0xFF00FF00u) | ((c >> 16) & 255) | ((c & 255) << 16); }
        r->ob_version[slot] = r->version;
    }
    uint32_t margin = r->ph / 2;
    if (r->pw + margin > extent.width || r->ph + margin > extent.height) return;
    VkMemoryBarrier2 mb = {
        .sType = VK_STRUCTURE_TYPE_MEMORY_BARRIER_2,
        .srcStageMask = VK_PIPELINE_STAGE_2_ALL_TRANSFER_BIT, .srcAccessMask = VK_ACCESS_2_TRANSFER_WRITE_BIT,
        .dstStageMask = VK_PIPELINE_STAGE_2_ALL_TRANSFER_BIT, .dstAccessMask = VK_ACCESS_2_TRANSFER_WRITE_BIT,
    };
    VkDependencyInfo di = { .sType = VK_STRUCTURE_TYPE_DEPENDENCY_INFO, .memoryBarrierCount = 1, .pMemoryBarriers = &mb };
    vkCmdPipelineBarrier2(cmd, &di);   /* after the blit of the frame into the same image */
    VkBufferImageCopy c = {
        .bufferRowLength = r->pw,
        .imageSubresource = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 0, 1 },
        .imageOffset = { (int32_t)(extent.width - margin - r->pw), (int32_t)margin, 0 },
        .imageExtent = { r->pw, r->ph, 1 },
    };
    vkCmdCopyBufferToImage(cmd, ob->buffer, image, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, 1, &c);
}

#else   /* the web build: no recorder */

#include "core.h"

SG_API sg_result sg_view_record_start(sg_view* v, const sg_record_desc* d) { (void)v; (void)d; return sg_fail(SG_ERROR, "video recording is not available here"); }
SG_API sg_result sg_view_record_stop(sg_view* v, int32_t wait) { (void)v; (void)wait; return SG_OK; }
SG_API sg_result sg_view_record_pause(sg_view* v, int32_t paused) { (void)v; (void)paused; return sg_fail(SG_ERROR, "not recording"); }
SG_API sg_result sg_view_record_status(sg_view* v, sg_record_status* out)
{
    (void)v;
    uint32_t n = sg_abi_out_bytes(out, sizeof(sg_record_status), "sg_view_record_status");
    if (!n) return SG_ERROR_INVALID_ARG;
    uint32_t caller = out->size;
    memset(out, 0, n);
    out->size = caller;
    return SG_OK;
}
void sg_recorder_capture(sg_view* v, VkCommandBuffer cmd) { (void)v; (void)cmd; }
void sg_recorder_overlay(sg_view* v, VkCommandBuffer cmd, VkImage image, VkFormat format, VkExtent2D extent, uint32_t slot)
{
    (void)v; (void)cmd; (void)image; (void)format; (void)extent; (void)slot;
}
void sg_recorder_submitted(sg_view* v, uint64_t value) { (void)v; (void)value; }
void sg_recorder_view_destroy(sg_view* v) { (void)v; }

#endif
