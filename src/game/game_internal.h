/* game_internal.h — sg_game's private state, shared by the src/game sources. */
#ifndef SGPU_GAME_INTERNAL_H
#define SGPU_GAME_INTERNAL_H

#include "core/core.h"
#include "game/module.h"
#include "shadertoy/project.h"
#include "shadertoy/textures.h"

#define SG_RING          3        /* upload/readback slots (>= frames in flight + 1) */
#define SG_UNIFORM_SIZE  240
/* iPlatform (GPU# Platform.IsWeb): 0 native, 1 the web build (WebGPU) */
#ifdef __EMSCRIPTEN__
#define SG_GAME_PLATFORM 1
#else
#define SG_GAME_PLATFORM 0
#endif
#define SG_MAX_TICKS_PER_FRAME 64 /* hard bound on ticks recorded in one frame (catch-up and sg_game_step) */
#define SG_EVENT_HEADER  16
#define SG_EVENT_RECORD  32
#define SG_IMAGE_FORMAT  VK_FORMAT_R16G16B16A16_SFLOAT
#define SG_SOUND_BLOCK   (ST_SOUND_WIDTH * ST_SOUND_ROWS)   /* samples per block */
#define SG_SOUND_BLOCKS_PER_FRAME 2
#define SG_SOUND_AHEAD   (ST_SOUND_RATE / 2)                /* keep half a second queued */

/* std140 layout of SG_Uniforms (binding 0), see st_pass_source */
typedef struct sg_uniforms {
    float    resolution[3];
    float    time;
    float    time_delta;
    float    frame_rate;
    int32_t  frame;
    float    sample_rate;
    float    mouse[4];
    float    date[4];
    float    channel_time[4];
    float    channel_res[4][4];
    float    mouse_delta[2];
    float    tick_delta;
    int32_t  tick;
    int32_t  player;
    int32_t  player_count;
    int32_t  net_role;
    int32_t  editor;
    uint32_t internal[4];   /* x: pass index, y: 1 in tick passes, z: tick within frame, w: reserved */
    float    tick_alpha;    /* frame passes: how far the frame is between the last tick and the next, 0..1 */
    int32_t  platform;      /* iPlatform: SG_GAME_PLATFORM */
    float    load_done, load_total;   /* iLoadDone, iLoadTotal: sg_game_set_load_progress */
    float    safe_area[4];  /* iSafeArea: insets left, top, right, bottom in pixels (sg_view_set_display) */
    float    screen_scale;  /* iScreenScale: pixels per point */
    int32_t  orientation;   /* iOrientation: SG_ORIENTATION_* */
    float    pad_[2];
} sg_uniforms;
_Static_assert(sizeof(sg_uniforms) == SG_UNIFORM_SIZE, "SG_Uniforms layout");

typedef struct gpass {
    sg_pipeline pipe;
    bool        ready;
} gpass;

typedef struct program {
    st_project*       proj;
    gpass             passes[ST_MAX_PASSES];
    uint64_t          layout_hash;
    sg_binding_layout bindings[SG_BINDING_MAX];
    uint32_t          binding_count;
    double            compile_ms;
} program;

typedef struct buffer_target {
    bool     exists;
    sg_image img[2];
    VkImageView rt_view[2];   /* mip 0 only, for rendering when the image has mips */
    int      front;
    uint32_t w, h;
    VkFormat format;
    bool     mips;
    bool     needs_clear;
} buffer_target;

/* GPU profile scopes per frame (SGPU_GPU_PROFILE): a frame of the island records ~140 (VG levels, kernels, every traced
   pass per view); past the cap scopes are dropped (logged once) */
#define SG_PROFILE_CAP 1024u
/* stats: pipeline-statistics query or -1; ended: profile_end wrote the end timestamp (an unclosed scope is closed at
   frame end so its query is available, and skipped: a begin without an end would otherwise leave the pool unreadable) */
typedef struct gpu_profile_span { char name[96]; int32_t stats; int32_t parent; bool ended; } gpu_profile_span;   /* parent: enclosing scope or -1 */
#define SG_PROFILE_STATS 4u   /* VS invocations, clipping invocations, clipping primitives, FS invocations */
/* sum: inclusive ms; self: minus the scopes nested inside (what the scope costs on its own) */
typedef struct gpu_profile_stat { char name[96]; double sum, self, max; uint32_t calls; double counters[SG_PROFILE_STATS]; bool has_counters; } gpu_profile_stat;

/* Stable addresses: recorded descriptors/copies can refer to any chunk until this slot's fence completes. */
typedef struct upload_chunk {
    sg_buffer buffer;
    VkDeviceSize used;
    struct upload_chunk* next;
} upload_chunk;

typedef struct ring_slot {
    sg_buffer    upload;      /* uniforms, keyboard rows, players rows (host visible) */
    VkDeviceSize upload_used;
    upload_chunk* upload_chunks;  /* reusable overflow, retained to this slot's peak demand */
    upload_chunk* upload_current;
    sg_result    upload_error;
    sg_buffer    readback;    /* events ring copy + sound rows (host visible, cached) */
    uint64_t     value;       /* timeline value of the frame that used it */
    bool         pending_events;
    bool         pending_sound;
    uint32_t     sound_chunks;    /* Sound pass blocks copied into this slot */
    VkQueryPool  timestamps;      /* frame start/end, plus opt-in named profile pairs */
    bool         pending_timestamps;
    gpu_profile_span* profile_spans; /* opt-in named timestamp pairs, collected with this slot's completed frame */
    VkQueryPool  pipeline_stats;  /* SGPU_GPU_STATS=1: pipeline statistics of draw scopes (mesh:, depth:, shadow:) */
    uint32_t     stats_count;
    bool         stats_open;
    uint32_t     profile_count;
    int32_t      profile_open;    /* innermost scope begun and not ended while recording, or -1 */
    uint64_t     profile_frame;
    bool         profiled;        /* scopes were recorded into this frame (SGPU_GPU_PROFILE: every one; perf.c: some) */
    uint64_t     perf_index;      /* its number for perf.c */
    uint32_t     sound_generation;
} ring_slot;

typedef struct module_inst {
    const sg_module* m;
    void*            state;
    bool             reset_pending;
} module_inst;

typedef struct remote_input {
    uint8_t  held[256], toggled[256];
    uint8_t  pressed_frame[256];  /* OR of pressed edges since the last rendered frame */
    uint8_t  pressed_tick[256];   /* OR of pressed edges since the last tick */
    float    mouse[4];
    float    delta_frame[2];      /* raw (y down) motion accumulated since the last rendered frame */
    float    delta_tick[2];       /* ... since the last tick (consumed by the first tick of a frame) */
    uint32_t buttons;
    bool     connected;
    /* state sync's [NetInput] words for this slot (net_api.c / net_module.c; rollback writes its own block): the
       sg_players input row's net texels (64: flags, 68..: the words as 16-bit halves), written while net_flags != 0 */
    uint32_t  net_flags, net_count;
    uint32_t* net_words;
    uint32_t  net_events;         /* joined (4) / left (8) since the last tick: in the first tick's rows only, then cleared */
} remote_input;

struct sg_game {
    sg_context*      ctx;
    char             project_path[ST_PATH];
    char*            project_text;  /* in-memory project (sg_game_create_scene), else NULL */
    char             assets_root[ST_PATH];
    char             cache_dir[ST_PATH];
    uint32_t         flags;
    uint32_t         player_slot;

    program*         prog;        /* running */
    program*         pending;     /* compiled but layout-incompatible; adopted by sg_game_reset */
    sg_str           diagnostics;
    char*            diag_copy;   /* what sg_game_diagnostics returned last */

    /* resources */
    buffer_target    buffers[ST_MAX_BUFFERS];
    sg_image         image_target;
    bool             image_needs_clear;
    uint32_t         render_w, render_h;
    sg_buffer        state;
    uint32_t         state_bytes;
    sg_buffer        events;
    uint32_t         event_capacity;
    sg_image         keyboard[3];  /* frame, first tick of a frame, later ticks */
    sg_image         players[3];   /* like keyboard[]: frame, first tick of a frame, later ticks */
    sg_image         state_image;    /* "state" channels: a copy of sg_state as RGBA32F, 256 texels per row */
    uint32_t         players_n;
    sg_buffer        dummy_buffer;
    sg_image         dummy_storage;
    st_texture_cache textures;
    ring_slot        ring[SG_RING];
    uint32_t         ring_index;
    VkDeviceSize     upload_size, readback_size;
    module_inst      modules[SG_MAX_MODULES];
    uint32_t         module_count;
    bool             clear_state;  /* state/events cleared at the next frame */
    bool             linear_float_ok;

    void*            recording;    /* frame.c frame_ctx while a frame is recorded (sg_game_dispatch) */

    /* clock */
    double           time;
    double           frame_dt;     /* wall time since the last rendered frame */
    float            load_done, load_total;   /* a progressive first load: programs created / all (0, 0: none running) */
    bool             covered;      /* sg_game_cover_scene: a page of the game's covers all of the picture */
    float            render_scale; /* sg_game_set_render_scale: 0 = all of the view's points */
    double           time_scale;   /* how fast game time runs against the wall clock (1; 0 holds it still while frames go on) */
    double           edit_epoch;   /* sg_game_external_binds in edit mode: iTime is wall time since then */
    uint64_t         frame;
    uint64_t         tick;
    double           tick_acc;
    uint32_t         ticks_due;
    uint32_t         step_ticks;
    uint64_t         rewind_from;     /* sg_game_rewind in begin_frame: the tick the frame re-simulates up to (0 = none) */
    bool             rewinding;
    bool             broken;           /* sg_game_broken */
    uint32_t         resim_limit;     /* sg_game_set_resim_limit: re-simulated ticks this frame at most (0 = all) */
    bool             resimulating;    /* the ticks being recorded re-simulate (sg_game_resimulating) */
    uint64_t         ticks_dropped;   /* backlog dropped by the tickBacklog guard (sg_game_update) */
    bool             paused;
    bool             suspended;        /* sg_game_set_suspended: no updates or renders, audio stopped, the clock held */
    sg_display_desc  display;          /* the display of the view last rendered (sg_view_set_display; sg_game_display) */
    bool             playing;
    bool             no_draw;          /* inside sg_game_simulate: no scene render, no Image, no present */

    /* input (local player) */
    uint8_t          held[256], toggled[256], pressed_frame[256], pressed_tick[256];
    float            mouse_x, mouse_y;
    float            wheel;           /* notches turned since the last frame (the UI's header carries it) */
    bool             mouse_seen, mouse_down, mouse_was_down, pointer_lock, soft_cursor;
    float            mouse[4];
    float            delta_frame[2], delta_tick[2];
    float            drag_dx, drag_dy;
    uint32_t         view_w, view_h;
    remote_input     remote[64];
    struct sg_touch* touch;           /* fingers, gestures, motion, on-screen controls (touch.c), NULL until used */

    /* net / physics status */
    int32_t          net_role;
    uint32_t         scene_index;     /* the loaded scene: iScene */
    int32_t          scene_pending;   /* a scene asked for (sg_game_load_scene / SG_EVENT_SCENE), loaded by the next update; -1 = none */
    bool             scene_known;     /* scene_index was taken from the project */
    uint32_t         player_count, rtt_ms, body_count;
    char             net_name[32];

    /* events */
    sg_event*        queue;
    uint32_t         queue_count, queue_cap;
    bool             queue_overflow_warned;
    float*           sound_prev;

    /* Sound pass (GPU audio): blocks of ST_SOUND_WIDTH x ST_SOUND_ROWS samples rendered ahead of playback */
    sg_image         sound_target;
    VkDeviceSize     sound_offset;     /* where blocks go in a readback slot */
    uint64_t         sound_next;       /* first sample of the next block */
    uint32_t         sound_inflight;   /* blocks rendered, not yet pushed */
    uint32_t         sound_generation; /* bumped by reset: older blocks are dropped */
    uint64_t         sound_frames;     /* sample frames pushed to the audio stream */
    double           gpu_ms;           /* GPU time of the last finished frame (timestamp queries) */
    bool             profile_enabled, profile_counters;   /* enabled: this frame's scopes are recorded */
    bool             profile_always;   /* SGPU_GPU_PROFILE=1: every frame's, and they are logged */
    bool             can_profile;      /* there are queries for scopes */
    struct sg_perf*  perf;             /* perf.c */
    gpu_profile_stat* profile_stats;
    uint32_t         profile_stat_count, profile_frames;
    double           profile_gpu_sum;
    /* what costs the card how much, by itself: forty pictures a minute are measured part by part and told in one line of the log twice a minute (old AMD cards, and wherever it is slow: tell.c; SGPU_PARTS=1: any). parts_seq counts the reports */
    bool             parts;
    uint32_t         parts_left, parts_seq, parts_n;
    double           parts_next;
    struct { char name[96]; float ms; } parts_ms[64];
    bool             sound_primed;
};

/* program.c */
program*  game_program_load(sg_game* g, sg_str* diag, sg_result* out_result);
void      game_program_free(sg_context* ctx, program* p);
/* frame.c */
sg_result game_render(sg_game* g, sg_view* view);
void      game_collect_readbacks(sg_game* g, bool wait);
void      game_destroy_resources(sg_game* g);
sg_result game_create_static_resources(sg_game* g);
/* perf.c: what a frame costs, for the game's own page */
#define SG_PERF_RING   256u     /* a power of two; the layout is sgpu_perf.glsl's */
#define SG_PERF_PARTS  14u
#define SG_PERF_NAME   12u
#define SG_PERF_HEADER 16u
#define SG_PERF_FRAME  5u
#define SG_PERF_PART   (4u + SG_PERF_NAME)
#define SG_PERF_WORDS  (SG_PERF_HEADER + SG_PERF_RING * SG_PERF_FRAME + SG_PERF_PARTS * SG_PERF_PART)
void      sg_perf_watch(sg_game* g, uint32_t what);
bool      sg_perf_frame(sg_game* g);
bool      sg_perf_ended(sg_game* g, float* whole, float* gpu, float* cpu, float* wait);      /* the picture that has just ended; gpu: one a few pictures older, for it comes later */
void      sg_steps_frame(sg_game* g, VkCommandBuffer cmd);      /* steps.c: once in a start, what a step costs this card */
void      sg_steps_end(sg_game* g);
void      sg_tell_frame(sg_game* g);      /* tell.c */
uint64_t  sg_perf_index(sg_game* g);
void      sg_perf_gpu(sg_game* g, uint64_t index, double ms);
void      sg_perf_part(sg_game* g, const char* name, double self_ms);
void      sg_perf_parts_done(sg_game* g, double whole_ms);
uint32_t  sg_perf_fill(sg_game* g, uint32_t* words);
void      sg_perf_free(sg_game* g);
void      sg_net_perf(sg_game* g, float out[4]);   /* src/net/net_api.c: KB in, KB out a second, input delay (ticks), lost (0..1) */
/* game.c */
void      game_push_event(sg_game* g, const sg_event* e);

#endif
