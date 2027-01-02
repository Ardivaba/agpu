/*
 * sgpu.h — public C ABI of the A&GPU native runtime.
 *
 * Consumers: sgpu-player (src/player, mac/player), the web player (web/src) and the editors (editor/).
 * Rules for this header:
 *   - Plain C, no structs passed by value, fixed-size types only, all strings UTF-8.
 *   - Every struct that crosses the ABI starts with `uint32_t size` (sizeof the struct the caller
 *     compiled against) so fields can be appended without breaking older callers.
 *   - Functions return sg_result (0 = success). sg_last_error() returns a thread-local message.
 *   - Handles are opaque pointers. None of the functions are thread-safe unless stated; call from the
 *     thread that created the context.
 */
#ifndef SGPU_H
#define SGPU_H

#include <stdint.h>
#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

#if defined(_WIN32)
#  if defined(SGPU_BUILD)
#    define SG_API __declspec(dllexport)
#  else
#    define SG_API __declspec(dllimport)
#  endif
#else
#  define SG_API __attribute__((visibility("default")))
#endif

#define SG_API_VERSION 1

typedef int32_t sg_result;
enum {
    SG_OK = 0,
    SG_ERROR = -1,              /* generic failure, see sg_last_error() */
    SG_ERROR_INVALID_ARG = -2,
    SG_ERROR_NO_DEVICE = -3,    /* no Vulkan 1.3 capable device */
    SG_ERROR_COMPILE = -4,      /* shader compile failed, see sg_game_diagnostics() */
    SG_ERROR_IO = -5,
    SG_ERROR_INCOMPATIBLE = -6, /* hot reload could not preserve state (layout changed) */
};

typedef struct sg_context sg_context; /* Vulkan instance + device + queues + shared caches */
typedef struct sg_view    sg_view;    /* a presentation target: HWND swapchain or offscreen image */
typedef struct sg_game    sg_game;    /* one loaded project: pass graph, GPU state, physics, scene */

/* ---------------------------------------------------------------- context */

typedef enum sg_log_level { SG_LOG_DEBUG = 0, SG_LOG_INFO = 1, SG_LOG_WARN = 2, SG_LOG_ERROR = 3 } sg_log_level;
typedef void (*sg_log_fn)(void* user, int32_t level, const char* message);

typedef struct sg_context_desc {
    uint32_t    size;
    uint32_t    flags;              /* SG_CONTEXT_* */
    sg_log_fn   log;                /* optional */
    void*       log_user;
    const char* tool_dir;           /* optional: folder with glslang.exe / dxc.exe for live compiles.
                                       NULL = shipped mode (only precompiled .spv is loaded). */
    const char* cache_dir;          /* optional: SPIR-V cache folder (default: <project>/.sgpu/cache) */
} sg_context_desc;

enum {
    SG_CONTEXT_VALIDATION = 1u << 0, /* enable VK_LAYER_KHRONOS_validation if present */
    SG_CONTEXT_HEADLESS   = 1u << 1, /* no surface extensions; offscreen views only */
};

SG_API uint32_t    sg_api_version(void);
SG_API const char* sg_last_error(void);
SG_API sg_result   sg_context_create(const sg_context_desc* desc, sg_context** out);
SG_API void        sg_context_destroy(sg_context* ctx);
SG_API const char* sg_context_device_name(sg_context* ctx);
/* Optional device capabilities in use (SG_FEATURE_*). */
enum {
    SG_FEATURE_RAY_QUERY = 1u << 0,   /* VK_KHR_acceleration_structure + VK_KHR_ray_query: the scene's ray scene (GPU# Scene.Trace) */
};
SG_API uint32_t    sg_context_features(sg_context* ctx);

/* ---------------------------------------------------------------- views */

/* hwnd: the window (HWND). On macOS: the CAMetalLayer* the view presents into; width/height are its drawable size. */
SG_API sg_result sg_view_create_hwnd(sg_context* ctx, void* hwnd, uint32_t width, uint32_t height, sg_view** out);
SG_API sg_result sg_view_create_offscreen(sg_context* ctx, uint32_t width, uint32_t height, sg_view** out);
/* An offscreen view whose colour image the host can show without a copy (where a child surface does not compose):
   macOS: an IOSurface (RGBA8, top row first, the size of the view), sg_view_shared_handle gives its IOSurfaceRef
   (CALayer.contents, a Metal texture). The handle changes when the view is resized; it stays valid until then or
   sg_view_destroy. sg_view_frame_done: 1 once the GPU has finished the view's last frame (read it then). Windows
   (a DXGI handle) is not built: SG_ERROR there. */
SG_API sg_result sg_view_create_shared(sg_context* ctx, uint32_t width, uint32_t height, sg_view** out);
SG_API void*     sg_view_shared_handle(sg_view* view);
SG_API int32_t   sg_view_frame_done(sg_view* view);
SG_API sg_result sg_view_resize(sg_view* view, uint32_t width, uint32_t height);
/* 1 (default) = present at the display refresh rate (FIFO). 0 = uncapped (MAILBOX, else IMMEDIATE). */
SG_API sg_result sg_view_set_vsync(sg_view* view, int32_t vsync);
SG_API void      sg_view_destroy(sg_view* view);
/* A picture the host draws itself (its own UI: a code editor, a console), copied into every frame of the view at
   (x, y) from the top left, after the game has drawn and before the frame is shown and captured: so screenshots and
   recordings have it. RGBA8, width * height * 4 bytes, opaque (no blending); the pixels are copied, and stay until
   the next call. NULL (or a zero size) removes it. */
SG_API sg_result sg_view_set_overlay(sg_view* view, const void* rgba, uint32_t width, uint32_t height, int32_t x, int32_t y);
/* Writes the last presented/rendered frame of the view to a PNG file. Waits for the GPU. */
SG_API sg_result sg_view_screenshot(sg_view* view, const char* png_path);
/* Copies the last frame as RGBA8 into `pixels` (width*height*4 bytes). Waits for the GPU. */
SG_API sg_result sg_view_read_pixels(sg_view* view, void* pixels, size_t bytes);

/* ---------------------------------------------------------------- video recorder (Windows) */
/* Records what the view presents (the final frame: UI, subtitles, everything) plus the final audio mix into an .mp4:
   H.264 High + AAC-LC 48 kHz stereo through Windows Media Foundation (the GPU's hardware encoder when MF has one, else
   Microsoft's software encoder; nothing to install). Capture costs the frame a small compute pass (RGBA → NV12 into a
   ring of host-visible buffers, read back asynchronously); a worker thread encodes. The file is a constant fps:
   slots the game presents late for (or the rare frame without a free buffer) repeat the previous frame, and nothing
   ever stalls the game. HWND views draw a ● REC badge and a
   "Saved: <path>" toast over the swapchain image after the capture, so neither appears in the file. The recording stops
   by itself (finalized, toast) when the view is resized or a submission fails. Files are fragmented MP4: a crash
   mid-recording leaves a playable file up to the last couple of seconds. */
enum {
    SG_RECORD_NO_AUDIO   = 1u << 0,  /* video only */
    SG_RECORD_NO_DROP    = 1u << 1,  /* wait for a free capture buffer instead of dropping the frame (headless tests) */
    SG_RECORD_NO_OVERLAY = 1u << 2,  /* no REC badge / toast on the window */
};
typedef struct sg_record_desc {
    uint32_t    size;          /* sizeof(sg_record_desc) */
    uint32_t    flags;         /* SG_RECORD_* */
    const char* path;          /* the .mp4 to write (UTF-8); missing folders are created, an existing file is replaced */
    uint32_t    fps;           /* frames per second of the file (0 = 60); faster presents are skipped, late ones repeat
                                  the previous frame (a constant fps) */
    uint32_t    video_kbps;    /* 0 = from size and fps: ~5 Mbps at 1500x860@60, ~8 Mbps at 1080p60 */
    uint32_t    audio_kbps;    /* 0 = 192 (96, 128, 160 or 192) */
    double      fixed_dt;      /* > 0: every presented frame advances the recording clock by this (headless, --dt);
                                  0 = the wall clock at present */
} sg_record_desc;
typedef struct sg_record_status {
    uint32_t size;             /* sizeof(sg_record_status) */
    int32_t  recording;        /* 1 while frames are being captured */
    int32_t  finalizing;       /* 1 while a stopped recording is still being written */
    int32_t  stop_reason;      /* last stop: 0 asked to, 1 the view was resized, 2 an error (see error) */
    double   seconds;          /* recorded length (current or last recording) */
    uint64_t frames;           /* frames in the file (captured + duplicated): a constant fps */
    uint64_t dropped;          /* presents dropped because no capture buffer was free (their slots repeat a frame) */
    uint64_t bytes;            /* file size once finalized */
    char     path[1024];       /* current or last file */
    char     encoder[128];     /* the H.264 encoder MF picked (e.g. "NVIDIA H.264 Encoder MFT") */
    char     error[256];       /* the last failure, "" = none */
    int32_t  paused;           /* 1 while recording is paused (sg_view_record_pause) */
    uint64_t duplicated;       /* frames repeated in the file where the game presented late (constant fps output) */
    uint64_t presented;        /* frames the game presented while recording */
} sg_record_status;
/* Starts recording (stops a running one first). Returns at once; the encoder opens on its thread and the first frame
   is captured when it is ready (with SG_RECORD_NO_DROP: before this returns). */
SG_API sg_result sg_view_record_start(sg_view* view, const sg_record_desc* desc);
/* Stops; wait = 1 blocks until the file is finalized, 0 finalizes in the background (status.finalizing). */
SG_API sg_result sg_view_record_stop(sg_view* view, int32_t wait);
/* Pauses (1) / resumes (0) the running recording: while paused nothing is captured and the recording clock stands
   still, so the file is a clean cut of the recorded parts (video timestamps continue from the pause point; the audio
   is re-anchored to them at each resume, with a 5 ms fade out / in at the cut). */
SG_API sg_result sg_view_record_pause(sg_view* view, int32_t paused);
SG_API sg_result sg_view_record_status(sg_view* view, sg_record_status* out);

/* ---------------------------------------------------------------- games */

typedef struct sg_game_desc {
    uint32_t    size;
    uint32_t    flags;              /* SG_GAME_* */
    uint32_t    player_slot;        /* local player slot (0 = host/offline) */
    uint32_t    reserved;
} sg_game_desc;

enum {
    SG_GAME_EDITOR = 1u << 0,       /* iEditor = 1 until sg_game_set_playing(1) */
    SG_GAME_PAUSED = 1u << 1,       /* start paused */
};

/* Loads <project_dir>/project.json (or a .json file path). Compiles passes if a tool_dir is set and
   the SPIR-V cache is stale; otherwise loads cached SPIR-V. On a project/compile error the result is the
   error AND *out is still a valid game with nothing running (renders black), so sg_game_diagnostics can be
   read and sg_game_reload retried after a fix; destroy it with sg_game_destroy either way. */
SG_API sg_result sg_game_load(sg_context* ctx, const char* project_path, const sg_game_desc* desc, sg_game** out);
SG_API void      sg_game_destroy(sg_game* game);
/* Re-reads sources. Keeps GPU state when resource layouts are unchanged, else SG_ERROR_INCOMPATIBLE
   (game keeps running the previous version; call sg_game_reset to accept the new layout). */
SG_API sg_result sg_game_reload(sg_game* game);
SG_API sg_result sg_game_reset(sg_game* game);   /* clears all state, iFrame = iTick = 0 */
/* Compiler/runtime diagnostics of the last load/reload ("file:line: message" lines). Valid until next call. */
SG_API const char* sg_game_diagnostics(sg_game* game);
/* 1 while the game runs without its own code, or without some of it: its components didn't start, or a program of theirs couldn't
   be made after the first load. (A game being written goes on like that, so that a mended file starts it; a player of a finished
   one stands in an empty world: "sgpu": { "require": "components" } makes the player say so and end.) */
SG_API int32_t   sg_game_broken(sg_game* game);

SG_API void      sg_game_set_paused(sg_game* game, int32_t paused);
/* How fast game time runs: 1 as the clock, 0 holds time, ticks and Time.Delta still while frames (and the interface)
   go on. A game asks for it with a user event of type 1110 (x = the scale), which the player applies. A game asks for
   another render scale (its settings menu: fewer pixels, a cooler phone) with a user event of type 1112 (x = 0.25 .. 1,
   the share of the window's pixels each side): the host renders its view at that size and lets the compositor scale it
   up (the Android, iOS and web hosts; project.json "sgpu.mobile.renderScale" is the starting value). */
SG_API void      sg_game_set_time_scale(sg_game* game, double scale);
/* The scene is drawn with this share of the view's width and height (0.25 .. 1, 1 = all of it) and stretched; the screen UI over it stays sharp. For slower cards. The desktop player
   does it for a user event of type 1131 (x = the scale, y = the most pictures a second, 0 = as many as the screen shows, below 0 = as many as the card can: to measure it, z = what it found, in ms, for the log). SGPU_RENDER_SCALE says it outright (tests). Display only: nothing
   the rules compute depends on it. */
SG_API void      sg_game_set_render_scale(sg_game* game, float scale);
SG_API void      sg_game_set_playing(sg_game* game, int32_t playing); /* editor: 0 = edit mode (iEditor=1) */
SG_API sg_result sg_game_step(sg_game* game, uint32_t ticks);       /* advance N fixed ticks while paused */

/* Advance wall time: runs due fixed ticks ("tick" passes, physics) and records the frame passes. */
SG_API sg_result sg_game_update(sg_game* game, double dt_seconds);
/* Render frame passes + Image into the view and present (or finish, for offscreen views). */
SG_API sg_result sg_game_render(sg_game* game, sg_view* view);
/* sg_game_render without drawing: the due ticks, the frame passes and every module's frame work run and are submitted
   through `view`, but the scene is not rendered, Image does not run and the view is only cleared (use an offscreen
   view of any size). For a game whose own view is hidden while sg_game_render_view shows it (the editor's Game panel
   behind a tab): that view render then does the frame's once-per-frame scene work (particle simulation, animation).
   sg_game_get_render_camera keeps the last drawn frame's camera. */
SG_API sg_result sg_game_simulate(sg_game* game, sg_view* view);

typedef struct sg_game_stats {
    uint32_t size;
    uint32_t reserved;
    uint64_t frame;                 /* iFrame */
    uint64_t tick;                  /* iTick */
    double   time;                  /* iTime */
    double   gpu_ms;                /* last frame GPU time (timestamp queries), 0 if unavailable */
    uint32_t body_count;            /* physics bodies alive */
    uint32_t player_count;
    int32_t  net_role;              /* 0 offline, 1 host, 2 client */
    uint32_t net_rtt_ms;
    uint64_t sound_frames;          /* appended: sample frames the Sound pass rendered and handed to audio */
} sg_game_stats;
SG_API sg_result sg_game_get_stats(sg_game* game, sg_game_stats* out);
/* For the log of a slow game (src/game/tell.c): where one is just now, in the host's own words; a setting was changed (the pictures a second before it and ten seconds after are told). */
SG_API void sg_game_tell_where(sg_game* game, const char* text);
SG_API void sg_game_tell_change(sg_game* game, const char* what);
/* A page of the game's covers the whole picture while it loads: the scene under it isn't drawn (1), or it is again (0). */
SG_API void sg_game_cover_scene(sg_game* game, int32_t on);

/* ---------------------------------------------------------------- input (local player) */

/* key: JavaScript keyCode convention (as Shadertoy). Mouse buttons are also keys 1 (left), 2 (right),
   4 (middle) for convenience, as in ../shaders. */
SG_API void sg_input_key(sg_game* game, uint32_t key_code, int32_t down);
/* Shadertoy iMouse semantics; x,y in view pixels with a bottom-left origin. */
SG_API void sg_input_mouse_move(sg_game* game, float x, float y);
SG_API void sg_input_mouse_button(sg_game* game, int32_t button, int32_t down); /* 0 left 1 right 2 middle */
SG_API void sg_input_mouse_wheel(sg_game* game, float notches);                  /* since the last frame; positive away from the user */
SG_API void sg_input_mouse_delta(sg_game* game, float dx, float dy);           /* raw relative motion */
#define SG_KEY_SAID 235                                                          /* from here on no keyboard has a key: a host says by them how something stands */
SG_API void sg_input_focus_lost(sg_game* game);                                /* release all keys but those (from SG_KEY_SAID on) */

/* ---------------------------------------------------------------- GPU → CPU events */

typedef struct sg_event {
    uint32_t type;                  /* SG_EVENT_* or user type >= 1024 */
    uint32_t a, b, c;
    float    x, y, z, w;
} sg_event;

enum { SG_EVENT_NONE = 0, SG_EVENT_SOUND = 1, SG_EVENT_LOG = 2, SG_EVENT_SCENE = 32 /* a = scene index: sgLoadScene */, SG_EVENT_USER = 1024 };
/* a = source entity, b = count, c = tag, xyz = position (native metres) when w = 1: GPU# GameObject.Clone (the game
   handles it itself: sg_game_clone_entity) */
enum { SG_EVENT_CLONE = 33 };

/* Copies up to `max` events produced since the last call (oldest first). Returns count via *count. */
SG_API sg_result sg_game_poll_events(sg_game* game, sg_event* out, uint32_t max, uint32_t* count);

/* ---------------------------------------------------------------- networking */

SG_API sg_result sg_net_host(sg_game* game, uint16_t port);
SG_API sg_result sg_net_join(sg_game* game, const char* address, uint16_t port);
SG_API void      sg_net_leave(sg_game* game);
/* Appended: the local player's name sent when hosting/joining (UTF-8, up to 31 bytes). Call before host/join. */
SG_API void      sg_net_set_name(sg_game* game, const char* name);
/* Appended (editor-net): the game's networking as one JSON text for debuggers: role, state, tick, every peer's link
   (rtt, loss, rates, path), snapshot / input counters, and rollback's "rollback" + "desync" members when present
   (src/net/net_debug.c documents the keys). Returns the length needed without the NUL; writes it when it fits. */
SG_API size_t    sg_net_debug_json(sg_game* game, char* out, size_t cap);

/* ---- rollback and prediction ("sgpu": { "net": { "mode": "rollback" } }; docs/multiplayer.md "Rollback")
   Every peer simulates every seat. Each seat's input for a tick (the game's [NetInput] struct, else the 128-byte raw
   key record) is captured once per new tick and scheduled `input delay` ticks ahead; missing remote inputs are
   predicted (repeat the last); a late input that differs rewinds to that tick: the engine restores the whole
   simulation state of that tick from its GPU snapshot ring and re-simulates up to the present in the same frame.
   Events emitted by re-simulated ticks are dropped (they fired the first time). The host is the authority: it sends
   per-tick GPU state hashes; a client that disagrees gets a correction snapshot at a confirmed tick and re-simulates
   forward with its buffered inputs, so games that aren't bit-identical across GPUs converge. */
typedef struct sg_rollback_info {
    uint32_t size;                  /* sizeof(sg_rollback_info) */
    int32_t  active;                /* 1 in a session (0 offline: rollback mode, nothing networked) */
    int32_t  role;                  /* 0 offline, 1 host, 2 client */
    int32_t  resimulating;          /* the ticks being recorded re-simulate (also sg_game_is_resimulating) */
    uint64_t tick;                  /* the game's tick */
    int64_t  confirmed_tick;        /* every seat's input is known up to this tick (-1: none yet) */
    uint32_t predicted_ticks;       /* ticks simulated past it */
    uint32_t input_delay;           /* ticks (adaptive unless "inputDelay" is a number) */
    uint32_t window;                /* max rollback ("rollbackWindow") */
    uint32_t input_bytes;           /* per seat per tick */
    uint32_t desyncs;               /* reports kept (sg_net_debug_json "desync") */
    uint32_t rtt_ms;
    uint64_t rollbacks, resim_ticks;
    uint32_t last_depth, max_depth;
    uint64_t corrections;           /* applied (client) / sent (host) */
    uint64_t hash_checks, hash_mismatches;
    uint64_t stalls;                /* frames held because the prediction would pass the window */
    float    time_offset_ms;        /* client: ahead (+) / behind (-) the host's tick */
    int32_t  synchronized;          /* client: the first correction arrived */
    uint64_t ring_bytes;            /* GPU memory of the snapshot ring */
} sg_rollback_info;
SG_API sg_result sg_rollback_status(sg_game* game, sg_rollback_info* out);
/* 1 while re-simulating (inside the frame's recording; GPU code reads sgNetResimulating()). */
SG_API int32_t   sg_game_is_resimulating(sg_game* game);
/* The local seat's input for the next new tick, instead of the game's capture / the raw key record (len <= input
   bytes; the rest is zero). Applies to the ticks of the next rendered frame. */
SG_API sg_result sg_rollback_set_local_input(sg_game* game, const void* bytes, uint32_t len);
/* A seat's input for a tick as the simulation uses it now (out: up to cap bytes). Returns the sgNetSlotFlags bits
   (1 connected, 2 predicted, 4 joined at this tick, 8 left at this tick, 16 local seat), 0 when unknown. */
SG_API uint32_t  sg_rollback_input(sg_game* game, uint32_t slot, uint64_t tick, void* out, uint32_t cap);
/* "rollback":{...},"desync":[...] without braces (sg_net_debug_json splices it in); 0 when not in a session. */
SG_API size_t    sg_rollback_debug_json(sg_game* game, char* out, size_t cap);
/* Debug ("Inject desync"): sets 32-bit word `word` of the state buffer to `value` on this machine only, before the next
   frame's ticks. The next hash compare reports it and a correction heals it. */
SG_API sg_result sg_rollback_debug_perturb(sg_game* game, uint32_t word, uint32_t value);

/* ---- multiplayer sessions on every platform (transport: src/net/README.md, docs/multiplayer.md "Transport")
   Each pair of peers takes the best path: native ↔ native (macOS, Windows, Linux, Android, iOS, headless) plain UDP,
   a browser on either end WebRTC data channels (unordered, no retransmits). Nothing reliable or ordered is forced on
   game traffic: net.c adds reliability per message where it's asked for. Everything is standalone: a native host
   serves the signalling a browser joiner needs on its own game port (TCP WebSocket), LAN games announce themselves
   by UDP broadcast, and a join code is the host's address. Signalling providers (Firebase, ...) are optional. */

/* Join codes: the host's address in the alphabet below (no 0 O 1 I). 4 chars = 192.168.x.y on port 27015+k (k < 16),
   7 chars = any IPv4 + port 27015+k (k < 8), 10 chars = any IPv4 + any port. sg_net_join accepts a code, a
   "host:port" address or a link ending in a code ("agpu://join/K7QP", "https://.../?join=K7QP"). */
#define SG_NET_CODE_ALPHABET "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
/* address → code (out: >= 16 bytes). Returns the code's length, 0 for an address that has no code (IPv6). */
SG_API uint32_t  sg_net_code_encode(const char* address, uint16_t port, char* out);
/* code → "a.b.c.d" (out: >= 16 bytes) + port. 0 = not a code. Case, spaces and '-' are ignored. */
SG_API int32_t   sg_net_code_decode(const char* code, char* out, uint16_t* port);
/* code ↔ two uints for the GPU: x = chars 0..5 (5 bits each, first char lowest), y = chars 6..9, length in bits 28..31. */
SG_API int32_t   sg_net_code_pack(const char* code, uint32_t out[2]);
SG_API uint32_t  sg_net_code_unpack(const uint32_t in[2], char* out /* >= 16 */);

enum { SG_NET_PLATFORM_MACOS = 0, SG_NET_PLATFORM_WEB = 1, SG_NET_PLATFORM_ANDROID = 2, SG_NET_PLATFORM_IOS = 3,
       SG_NET_PLATFORM_WINDOWS = 4, SG_NET_PLATFORM_HEADLESS = 5, SG_NET_PLATFORM_LINUX = 6, SG_NET_PLATFORM_EDITOR = 7 };
/* The platform this game reports to other players (SG_NET_PLATFORM_*), before host / join; the default is the build's
   own (SGPU_NET_PLATFORM=headless|editor|N overrides it process-wide). The editor marks its Game view and clients. */
SG_API void      sg_net_set_platform(sg_game* game, uint32_t platform);
enum { SG_NET_PATH_NONE = 0, SG_NET_PATH_UDP = 1, SG_NET_PATH_WEBRTC = 2, SG_NET_PATH_RELAY = 3, SG_NET_PATH_CUSTOM = 4 };
enum { SG_NET_ROOM_LAN = 1,          /* announce on the LAN (default on) */
       SG_NET_ROOM_NO_WEB = 2,       /* don't accept browser joiners (no WebSocket signalling, no WebRTC) */
       SG_NET_ROOM_PRIVATE = 4 };    /* not announced on the LAN even with SG_NET_ROOM_LAN */
enum { SG_NET_ROOM_STATE_LOBBY = 0, SG_NET_ROOM_STATE_MATCH = 1, SG_NET_ROOM_STATE_CLOSED = 2 };

typedef struct sg_net_room_desc {
    uint32_t    size;               /* sizeof(sg_net_room_desc) */
    uint32_t    flags;              /* SG_NET_ROOM_*; 0 = LAN announce + browser joiners */
    uint16_t    port;               /* 0 = project "sgpu.net.port" (default 27015); busy ports move up by one */
    uint16_t    reserved;
    uint32_t    max_players;        /* 0 = project "sgpu.players" */
    const char* name;               /* room name shown in LAN lists (NULL = the player name) */
} sg_net_room_desc;
/* Hosts a session: UDP on `port` (+ TCP WebSocket signalling and WebRTC for browsers) + LAN announce. The code and
   link to share are in sg_net_get_info right away. The same as sg_net_host with a desc. */
SG_API sg_result sg_net_host_room(sg_game* game, const sg_net_room_desc* desc);
/* LOBBY / MATCH / CLOSED, shown in LAN lists (quick match picks LOBBY rooms with a free seat). */
SG_API void      sg_net_set_room_state(sg_game* game, uint32_t state);
/* Join by code / link / address (the same as sg_net_join(game, code, 0)). */
SG_API sg_result sg_net_join_room(sg_game* game, const char* code);

enum { SG_NET_STATE_OFFLINE = 0, SG_NET_STATE_CONNECTING = 1, SG_NET_STATE_CONNECTED = 2, SG_NET_STATE_FAILED = 3 };
enum { SG_NET_INFO_LAN_ONLY = 1 /* the host's address is private: same network only */, SG_NET_INFO_WEB = 2 /* browsers can join */ };
typedef struct sg_net_info {
    uint32_t size;                  /* sizeof(sg_net_info) */
    int32_t  role;                  /* 0 offline, 1 host, 2 client */
    int32_t  state;                 /* SG_NET_STATE_* */
    uint32_t reason;                /* the last disconnect / reject reason (SG_NET_REASON_*: net.h SG_NETC_REASON_*) */
    uint32_t flags;                 /* SG_NET_INFO_* */
    uint32_t local_slot;
    uint32_t player_count;
    uint32_t room_state;            /* SG_NET_ROOM_STATE_* */
    char     code[16];              /* host: the join code ("" when the address has none) */
    char     address[64];           /* host: "192.168.1.5:27015" (the LAN address); client: the host we joined */
    char     link[192];             /* host: project "sgpu.net.join_url" (default "agpu://join/") + code (or + room) */
    char     room[16];              /* host: the 6-letter room on the developer's signalling server ("sgpu.net.server"), "" without */
} sg_net_info;
SG_API sg_result sg_net_get_info(sg_game* game, sg_net_info* out);

typedef struct sg_net_player_info {
    uint32_t size;
    uint32_t connected;
    uint32_t generation;
    uint32_t platform;              /* SG_NET_PLATFORM_* */
    uint32_t transport;             /* SG_NET_PATH_*: how this peer reaches the host (host: per client; client: own path) */
    uint32_t rtt_ms;
    char     name[32];
    char     address[64];           /* host: where this client comes from, "" over Steam or a relay; client: "" */
    uint64_t steam_id;              /* who this is on Steam, as Steam itself says it (a name can be copied, this can't): host: each client that plays over Steam;
                                       client: the host; and one's own. 0: not known */
} sg_net_player_info;
SG_API sg_result sg_net_player_info_get(sg_game* game, uint32_t slot, sg_net_player_info* out);
/* Who plays here on Steam, also before any session (starts Steam's interface when the project has an app id); 0: without Steam. */
SG_API uint64_t  sg_net_steam_id(sg_game* game);

/* Messages of the host application (a player, an editor), beside the game's own: reliable, in order, up to 1 MB each; the
   game never sees them. host: slot = one client, or -1 = every client. client: the slot is ignored, the host gets it.
   Offline: SG_ERROR. */
SG_API sg_result sg_net_app_send(sg_game* game, int32_t slot, const void* bytes, uint32_t len);
/* The next message that arrived: its length, 0 = none. It is copied to buf and taken off the queue when cap is large
   enough; otherwise it stays (buf = NULL, cap = 0 asks for the length). from: the slot that sent it (client: 0). */
SG_API uint32_t  sg_net_app_recv(sg_game* game, uint32_t* from, void* buf, uint32_t cap);

typedef struct sg_net_lan_game {
    char     name[32];
    char     address[64];           /* "192.168.1.5:27015": pass to sg_net_join */
    char     code[16];
    uint32_t players, max_players;
    uint32_t room_state;            /* SG_NET_ROOM_STATE_* */
    uint32_t platform;              /* the host's SG_NET_PLATFORM_* */
    uint32_t same_game;             /* 1 = same project content (joinable) */
    uint32_t age_ms;                /* since its last announce */
} sg_net_lan_game;                   /* a friend (sg_net_set_friends) who doesn't answer: max_players 0 */
/* Games announced on the LAN in the last 3 s (listening starts with the first call). Returns how many were written.
   On the web: always 0 (browsers can't broadcast). */
SG_API uint32_t  sg_net_lan_list(sg_game* game, sg_net_lan_game* out, uint32_t max);
/* Whom this player has played with, newest first (the host application keeps it): they come first in sg_net_lan_list, by the
   name given here, also when they don't answer (max_players 0). While nothing is hosted or joined their PCs are asked
   directly once a second, so a friend on another network (Tailscale) is found, too. At most 8. address: "100.64.0.2:27015". */
typedef struct sg_net_friend { char name[32]; char address[64]; } sg_net_friend;
SG_API void      sg_net_set_friends(sg_game* game, const sg_net_friend* friends, uint32_t count);
/* A number of this PC's own, kept by the host application (0: none). A host then has one seat for all programs of this PC:
   who comes last gets it, and the one before is told so (Failed, SG_NETC_REASON_REPLACED) and stops trying. */
SG_API void      sg_net_set_machine(sg_game* game, uint32_t number);
/* How long the next joins keep trying, in seconds (0 = forever): instead of sgpu.net.joinWait, for one asked for by the player. */
SG_API void      sg_net_set_join_wait(sg_game* game, double seconds);

/* Network conditions this endpoint simulates on what it sends. client: slot 0 (to the host); host: slot >= 1 = the link
   to that client, -1 = every link. NULL = off. Kept across reconnects. */
typedef struct sg_net_sim {
    uint32_t size;
    float    loss, duplicate;       /* 0..1 */
    uint32_t latency_ms, jitter_ms; /* one way; jitter reorders */
    uint32_t bandwidth;             /* bytes/s, 0 = no cap (a queue that drops beyond 250 ms) */
} sg_net_sim;
SG_API void      sg_net_set_sim(sg_game* game, int32_t slot, const sg_net_sim* sim);

/* SG_EVENT_NET in sg_game_poll_events: a = SG_NET_EV_*, b = slot or reason, c = SG_NET_PATH_* (joins) */
enum { SG_EVENT_NET = 35 };
enum { SG_NET_EV_HOSTING = 1, SG_NET_EV_CONNECTING = 2, SG_NET_EV_CONNECTED = 3, SG_NET_EV_PLAYER_JOINED = 4,
       SG_NET_EV_PLAYER_LEFT = 5, SG_NET_EV_DISCONNECTED = 6, SG_NET_EV_FAILED = 7, SG_NET_EV_LAN_CHANGED = 8 };

/* The self-hostable signalling server (relay for browser hosts and pages that need a trusted certificate; the same
   protocol as a native host's endpoint and tools/net/signal-server.mjs). Blocks; seconds 0 = until *stop (or forever).
   cert/key: PEM files for wss, NULL = a self-signed certificate. `sgpu-player --signal [PORT]` runs it. */
SG_API sg_result sg_net_signal_serve(uint16_t port, const char* cert_pem, const char* key_pem, double seconds, volatile int* stop);

/* ---- bring your own transport: any datagram carrier (Steam sockets, a relay, a custom backend). Addresses are opaque
   bytes, compared byte for byte; a datagram is at most `mtu` bytes. Both callbacks are called from the game thread
   inside sg_game_update, never block, and may drop (best effort, like UDP). */
typedef struct sg_net_addr { uint32_t len; uint8_t data[28]; } sg_net_addr;
typedef struct sg_net_transport {
    uint32_t    size;               /* sizeof(sg_net_transport) */
    uint32_t    mtu;                /* largest datagram (0 = 1200; net.c never sends more than 1200) */
    void*       user;
    const char* name;               /* shown in debuggers ("udp", "webrtc", "steam", ...) */
    uint32_t    path;               /* SG_NET_PATH_* reported for peers on it (0 = SG_NET_PATH_CUSTOM) */
    /* returns bytes sent or < 0 */
    int32_t   (*send)(void* user, const sg_net_addr* to, const void* data, uint32_t len);
    /* one pending datagram: its length (and sender), or < 0 when there is none */
    int32_t   (*recv)(void* user, sg_net_addr* from, void* buf, uint32_t cap);
} sg_net_transport;
/* Host on your transport, alongside the built-in ones (the transport struct is copied; keep `user` alive until leave).
   Call after sg_net_host / sg_net_host_room. */
SG_API sg_result sg_net_host_add_transport(sg_game* game, const sg_net_transport* transport);
/* Join a host reachable at `host` over your transport. */
SG_API sg_result sg_net_join_transport(sg_game* game, const sg_net_transport* transport, const sg_net_addr* host);
/* Appended: a game with no project.json: no passes, only the scene module with an empty scene (the editor builds it
   through the sg_scene_* live API). flags = SG_GAME_*. sg_game_render presents the scene. */
SG_API sg_result sg_game_create_scene(sg_context* ctx, uint32_t flags, sg_game** out);

/* ---------------------------------------------------------------- editor: scene & camera */

/* Editor camera used while iEditor = 1 (edit mode). Column-major float[16] view and projection. When
   not set, the game's own camera (from shaders) is used. */
SG_API void      sg_game_set_editor_camera(sg_game* game, const float* view16, const float* proj16);
typedef struct sg_render_camera {
    uint32_t size;
    uint32_t valid;
    uint64_t frame;
    float view[16], projection[16], position[3], field_of_view;
} sg_render_camera;
/* Nonblocking: most recently completed main render camera, in native metres/Y-up. First call enables capture. */
SG_API sg_result sg_game_get_render_camera(sg_game* game, sg_render_camera* camera);
typedef struct sg_entity_pose {
    uint32_t size, id, valid;
    float position[3], rotation[4], scale[3];
} sg_entity_pose;
/* Batched current GPU poses in native metres/Y-up, with one sparse readback.
   Missing IDs return valid=0. Each output element declares the same struct size. */
SG_API sg_result sg_game_get_entity_poses(sg_game* game, const uint32_t* ids, uint32_t count, sg_entity_pose* poses);
/* The same without waiting for the GPU (sg_game_get_entity_poses drains every frame in flight: milliseconds to tens of
   milliseconds on a heavy scene). request submits the copy on its own and returns at once: SG_OK, or 1 while an earlier
   request is still on the GPU (it is kept; ask again later). poll returns 1 until the copy has finished (typically one
   or two frames), then SG_OK once with the poses in the order of the request's ids (*count = min(requested, max));
   the poses are the entities' at the time of the request. Each output element declares the struct size. */
SG_API sg_result sg_game_request_entity_poses(sg_game* game, const uint32_t* ids, uint32_t count);
SG_API sg_result sg_game_poll_entity_poses(sg_game* game, sg_entity_pose* poses, uint32_t max, uint32_t* count);
/* The entities drawn with the selection outline (SG_RENDER_OUTLINE of sg_game_render_view, and the main render when
   the scene's outline overlay is on), by id: for games loaded from a project, whose entities are not sent with
   sg_scene_set_entities and so cannot carry SG_ENTITY_SELECTED. Replaces the list; count 0 clears it. The first 8 ids
   are outlined (the list travels in the frame's uniforms); entities flagged SG_ENTITY_SELECTED are outlined as well. */
SG_API sg_result sg_game_set_selected(sg_game* game, const uint32_t* ids, uint32_t count);
typedef struct sg_entity_bounds {
    uint32_t size, id, valid;
    float min[3], max[3];
} sg_entity_bounds;
/* The local box of each entity's mesh, in the mesh's own space (native metres / Y-up, as sg_entity_pose): the world
   box is its eight corners through the entity's scale, rotation and position. Primitive, glTF and uploaded meshes
   alike; a skinned mesh's is its bind pose's. CPU only, never waits for the GPU. valid = 0: an unknown id, an entity
   without a mesh or a mesh without geometry. Each output element declares the struct size. */
SG_API sg_result sg_game_get_entity_bounds(sg_game* game, const uint32_t* ids, uint32_t count, sg_entity_bounds* bounds);
/* Draw authoring handles during a running game without changing the simulation or player camera. */
SG_API void sg_game_set_authoring_overlay(sg_game* game, int32_t enabled);
/* Runtime-only, bodyless, translucent placement preview. parts_json is an array
   of {"glb":"project-relative.glb"}; NULL clears it. Never serialized or pickable. */
SG_API sg_result sg_game_set_asset_preview(sg_game* game, const char* parts_json,
    const float position[3], const float rotation[4], const float scale[3], int32_t valid);
/* Returns entity id under the pixel (0 = none) using the scene ID buffer of the last render. */
SG_API sg_result sg_game_pick(sg_game* game, sg_view* view, uint32_t x, uint32_t y, uint32_t* entity_id);
/* Replace scene JSON (same schema as the project's scene file); keeps simulation state when possible. */
SG_API sg_result sg_game_set_scene_json(sg_game* game, const char* json);
/* Reads back the current GPU scene (including physics-simulated transforms) as JSON. Caller frees with sg_free. */
SG_API sg_result sg_game_get_scene_json(sg_game* game, char** out_json);
SG_API void      sg_free(void* p);

/* ---------------------------------------------------------------- tooling */

/* Compile every pass of a project to SPIR-V into its cache without creating a device (build/publish).
   Requires tool_dir. Diagnostics are written to *out_diagnostics (free with sg_free). */
SG_API sg_result sg_compile_project(const char* project_path, const char* tool_dir, char** out_diagnostics);

/* ---------------------------------------------------------------- appended in API version 1 (additive) */

/* Number of validation-layer errors reported on this context so far (0 without SG_CONTEXT_VALIDATION). */
/* 1: the driver has said that the graphics card was lost (a driver reset, a card that dropped out): every call fails from then on, only a new start of the program helps. */
SG_API int32_t   sg_context_lost(sg_context* ctx);
/* A program the card's driver falls over (src/core/fell.c). remember: the file (UTF-8) those stand in, before the game is loaded; NULL: none. fallen: from the host's crash handler, on the
   thread that crashed. 1: it was over a program, it is written down, and a new start of the host goes another way (at most three times for a program). */
SG_API void      sg_programs_remember(sg_context* ctx, const char* path);
SG_API int32_t   sg_program_fallen(void);
/* Where a shipped game keeps the programs the driver has built, on cards whose driver hardly does it itself (context.c). Before the game is loaded. */
SG_API void      sg_programs_store(sg_context* ctx, const char* file);
/* The host started as a helper: --optimise IN OUT (apart.c). Its exit code: 0 made. */
SG_API int32_t   sg_optimise_apart(sg_context* ctx, const char* in, const char* out);
SG_API uint32_t  sg_context_validation_error_count(sg_context* ctx);
/* Pointer lock (mouse captured, cursor hidden): iMouse becomes an endless drag driven by sg_input_mouse_delta,
   scaled from view pixels to the game's resolution, like s&box's fullscreen mouse look and the web player. */
SG_API void      sg_input_set_pointer_lock(sg_game* game, int32_t locked);
SG_API void      sg_input_set_soft_cursor(sg_game* game, int32_t on);   /* the UI draws the pointer itself (a modal UI under a captured mouse) */
/* 1 while a modal screen UI (GPU# Ui.BeginModal: a pause menu, a settings panel) ran within the last frames, read back a
   frame late; a host releases the pointer lock while it is set so the panel can be clicked, and takes it back after. */
SG_API int32_t   sg_game_ui_modal(sg_game* game);
/* 1 while a text field of a screen UI (GPU# Ui.TextEntry) has the keyboard, read back a frame late: a host's own hotkeys are
   letters then. */
SG_API int32_t   sg_game_ui_typing(sg_game* game);
/* 1 while the first load's component types are still going live (a cold compile): how many are, of how many */
SG_API int32_t   sg_game_components_loading(sg_game* game, uint32_t* live, uint32_t* total);
SG_API int32_t   sg_game_better_coming(sg_game* game);      /* 1: programs that were built quickly are being built once more, optimised (old AMD cards) */
/* Folder that texture/data paths in the project resolve against when they aren't found next to project.json
   (e.g. a game exported from an s&box project whose paths are relative to Assets/). NULL clears it. Takes
   effect on the next load/reload/reset. */
SG_API void      sg_game_set_assets_root(sg_game* game, const char* path);
/* Like sg_game_load, but with an assets root (see above) applied before anything is loaded. */
/* The project's info.name ("" when nothing is loaded). Valid until the next load/reload/reset. */
SG_API const char* sg_game_name(sg_game* game);
/* Scenes of the project: "sgpu": { "scenes": { "menu": "menu.json", "level1": "levels/1.json" }, "scene": "menu" }.
   "scenes" names the scene files (their order is their index); "scene" names the one a game starts in (default: the
   first). sg_game_load_scene asks for a scene by its name (or its index as text, "1"): at the start of the next
   sg_game_update the scene is replaced and the game starts over in it (components start again, physics is rebuilt,
   iTick / iFrame restart at 0); game code asks the same way with sgLoadScene / GPU# Scene.Load. Loading the current
   scene restarts it. A project with a single "scene" file and no "scenes" has one scene, index 0. */
SG_API sg_result   sg_game_load_scene(sg_game* game, const char* name);
SG_API int32_t     sg_game_scene(sg_game* game);                        /* the loaded scene's index */
SG_API uint32_t    sg_game_scene_count(sg_game* game);
SG_API const char* sg_game_scene_name(sg_game* game, uint32_t index);   /* "" when the scene has no name */
/* A value of the project's project.json by dotted path ("sgpu.recorder.key"): strings as they are, numbers as %g,
   booleans "true"/"false". Returns 1 when found (out set, truncated to cap), 0 when absent or not a scalar. */
SG_API int32_t   sg_game_project_value(sg_game* game, const char* dotted_path, char* out, uint32_t cap);
SG_API sg_result sg_game_load_ex(sg_context* ctx, const char* project_path, const sg_game_desc* desc,
                                 const char* assets_root, sg_game** out);

/* ================================================================ live scene editing (scene module), append-only
 *
 * Builds and edits a game's GPU scene incrementally (the editor's s&box scene mirror), usually on a game from
 * sg_game_create_scene. Calls are cheap: entity, material, light, line and gizmo changes only update CPU mirrors and
 * are uploaded by the next render (sg_game_render / sg_game_render_view); mesh and texture data are copied to the GPU
 * immediately (one small blocking submit each, never a device idle). Ids returned by upserts are stable while the
 * resource lives; a re-upsert with the same key replaces the content in place and keeps the id.
 *
 * Arrays of structs (entities, lights, gizmos, submeshes) are read with stride = element[0].size, so callers built
 * against an older header keep working when fields are appended.
 *
 * World space: by default meters, +Y up, right-handed, cameras look down -Z (SG_WORLD_SGPU). With SG_WORLD_SBOX every
 * value passed to these functions is in s&box space instead (inches, X forward, Y left, Z up: exactly what the s&box
 * inspector shows), including mesh vertices (model space), entity transforms, light positions/directions/ranges,
 * lines, gizmo transforms and the view matrices of sg_game_render_view. The scene module converts once:
 * point (x, y, z) -> (-y, z, -x) * 0.0254, rotation (x, y, z, w) -> (-y, z, -x, w), scale (x, y, z) -> (y, z, x).
 * Set it right after creating the game, before submitting anything.
 */
enum { SG_WORLD_SGPU = 0, SG_WORLD_SBOX = 1 };
SG_API sg_result sg_game_set_world_space(sg_game* game, uint32_t space);

/* RGBA8 pixels, sRGB, rows top to bottom (uv (0,0) = first pixel). Resampled to the scene's texture size (512^2). */
SG_API sg_result sg_scene_upsert_texture(sg_game* game, const char* key, uint32_t width, uint32_t height,
                                         const void* rgba8_srgb, uint32_t* out_id);

enum {
    SG_MATERIAL_UNLIT       = 1u << 0,
    SG_MATERIAL_ALPHA_TEST  = 1u << 1,   /* discard where base color alpha < 0.5 */
    SG_MATERIAL_TRANSLUCENT = 1u << 2,   /* blended after opaques: no depth write, not pickable, no shadow, unsorted */
    SG_MATERIAL_TWO_SIDED   = 1u << 3,
    /* appended: sprites (s&box SpriteRenderer) - a quad in the mesh's local XY plane, turned to face the camera */
    SG_MATERIAL_BILLBOARD   = 1u << 4,   /* faces the camera (local X = camera right, local Y = camera up) */
    SG_MATERIAL_BILLBOARD_Y = 1u << 5,   /* turns about world up only (local Y stays up) */
    SG_MATERIAL_ADDITIVE    = 1u << 6,   /* with TRANSLUCENT: added to what's behind (colour x alpha) */
};
typedef struct sg_material_desc {
    uint32_t size;
    float    color[4];        /* linear RGBA (alpha used by ALPHA_TEST / TRANSLUCENT) */
    float    emissive[3];     /* linear, already multiplied by intensity */
    float    roughness;
    float    metallic;
    int32_t  texture;         /* base color texture id, -1 = none */
    uint32_t flags;           /* SG_MATERIAL_* */
} sg_material_desc;
SG_API sg_result sg_scene_upsert_material(sg_game* game, const char* key, const sg_material_desc* desc, uint32_t* out_id);

typedef struct sg_submesh_desc {
    uint32_t size;
    uint32_t first_index;     /* into sg_mesh_desc.indices */
    uint32_t index_count;
    uint32_t material;        /* material id, UINT32_MAX = default material */
} sg_submesh_desc;
typedef struct sg_mesh_desc {
    uint32_t               size;
    uint32_t               vertex_count;
    const float*           vertices;      /* vertex_count * 8 floats: px py pz nx ny nz u v (model space) */
    const uint32_t*        indices;       /* triangle list, counter-clockwise front faces, 0-based */
    uint32_t               index_count;
    uint32_t               submesh_count; /* 0 = one submesh over all indices with the default material */
    const sg_submesh_desc* submeshes;     /* one draw each (a model's draw calls / material slots) */
    /* appended (skinning): read only when size covers them */
    const uint16_t*        joints;        /* 4 per vertex: joint indices in the skeleton's (caller) order, NULL = rigid */
    const float*           weights;       /* 4 per vertex (normalised internally) */
    uint32_t               skeleton;      /* sg_scene_upsert_skeleton id, UINT32_MAX = rigid */
} sg_mesh_desc;
SG_API sg_result sg_scene_upsert_mesh(sg_game* game, const char* key, const sg_mesh_desc* desc, uint32_t* out_id);

/* Removing a resource detaches it: entities using a removed mesh draw nothing, removed materials fall back to the
   default material, removed textures to none. */
SG_API sg_result sg_scene_remove_mesh(sg_game* game, uint32_t mesh_id);
SG_API sg_result sg_scene_remove_material(sg_game* game, uint32_t material_id);
SG_API sg_result sg_scene_remove_texture(sg_game* game, uint32_t texture_id);

enum {
    SG_ENTITY_VISIBLE      = 1u << 0,
    SG_ENTITY_CAST_SHADOWS = 1u << 1,
    SG_ENTITY_EDITOR_ONLY  = 1u << 2,   /* hidden when rendering with SG_RENDER_HIDE_EDITOR_ONLY (game views) */
    SG_ENTITY_SELECTED     = 1u << 3,   /* editor selection outline (SG_RENDER_OUTLINE) */
};
typedef struct sg_entity_desc {
    uint32_t size;
    uint32_t id;                  /* caller's stable id, any nonzero 32-bit value */
    uint32_t mesh;                /* mesh id, UINT32_MAX = none (nothing drawn) */
    uint32_t material_override;   /* UINT32_MAX = the mesh's submesh materials */
    float    position[3];
    float    rotation[4];         /* quaternion x, y, z, w */
    float    scale[3];
    float    tint[4];             /* linear RGBA multiplier, 0..1 (all zero = none) */
    uint32_t flags;               /* SG_ENTITY_* */
} sg_entity_desc;
/* Insert or update (by id). Thousands per call are fine; uploads happen at the next render. */
SG_API sg_result sg_scene_set_entities(sg_game* game, const sg_entity_desc* descs, uint32_t count);
SG_API sg_result sg_scene_remove_entities(sg_game* game, const uint32_t* ids, uint32_t count);
/* Removes every entity, light, line and gizmo (meshes, materials and textures stay). */
SG_API sg_result sg_scene_clear(sg_game* game);

enum { SG_LIGHT_TYPE_POINT = 0, SG_LIGHT_TYPE_SPOT = 1, SG_LIGHT_TYPE_DIRECTIONAL = 2 };
enum { SG_LIGHT_SHADOWS = 1u << 0 };   /* the first directional light with SHADOWS is the sun (shadow map, sky disk) */
typedef struct sg_light_desc {
    uint32_t size;
    uint32_t id;
    uint32_t type;                /* SG_LIGHT_TYPE_* */
    float    color[3];            /* linear */
    float    intensity;
    float    range;               /* point/spot */
    float    position[3];
    float    direction[3];        /* direction the light travels (spot/directional) */
    float    inner_angle;         /* spot cone half angles, degrees */
    float    outer_angle;
    uint32_t flags;               /* SG_LIGHT_* */
} sg_light_desc;
/* Replaces all lights (max 256). Without a shadowed directional light the environment "sun" is used. */
SG_API sg_result sg_scene_set_lights(sg_game* game, const sg_light_desc* descs, uint32_t count);
/* Same keys as scene.json "environment" (sky_top, sky_horizon, sky_ground, sun{direction,color,intensity,size,shadows},
   ambient, fog{color,density,start}, shadows{distance,bias,normalBias,softness,strength}, exposure) plus
   "skybox": texture id (equirectangular; -1 or null = gradient) and "skyboxIntensity". Directions are in the world
   space; distances in meters. */
SG_API sg_result sg_scene_set_environment(sg_game* game, const char* json);

/* ---------------------------------------------------------------- live scene: views, picking, editor drawing */

enum {
    SG_RENDER_GRID             = 1u << 0,   /* editor ground grid (internal y = 0, i.e. s&box z = 0) */
    SG_RENDER_OUTLINE          = 1u << 1,   /* outline of SG_ENTITY_SELECTED entities */
    SG_RENDER_LINES            = 1u << 2,   /* sg_game_set_lines */
    SG_RENDER_GIZMOS           = 1u << 3,   /* sg_game_set_gizmos */
    SG_RENDER_HIDE_EDITOR_ONLY = 1u << 4,   /* game views: skip SG_ENTITY_EDITOR_ONLY */
    SG_RENDER_GAME_CAMERA      = 1u << 5,   /* ignore view16/proj16: scene file camera / GPU sg_camera */
};
/* Renders the game's scene into `view` with its own camera (no simulation step; sg_game_render does that). Each view
   keeps its own render targets, so several views of one game can be drawn every frame. view16: column-major,
   world (see sg_game_set_world_space) -> eye space looking down -Z with +Y up. proj16: column-major, eye -> clip with
   clip-space y up and depth either reverse-Z (1 near, 0 far) or conventional (0 near, 1 far), detected from the sign
   of m[10] (System.Numerics CreatePerspectiveFieldOfView works as is). OpenGL [-1, 1] depth is not supported. */
SG_API sg_result sg_game_render_view(sg_game* game, sg_view* view, const float* view16, const float* proj16, uint32_t flags);
/* Frees the per-view targets (call before destroying a view that rendered with sg_game_render_view). */
SG_API void      sg_game_release_view(sg_game* game, sg_view* view);
/* Entity id at view pixel (x, y) of the view's last sg_game_render_view, top-left origin; 0 = none. Blocking. */
SG_API sg_result sg_game_pick_view(sg_game* game, sg_view* view, uint32_t x, uint32_t y, uint32_t* entity_id);
/* Async: the copy is recorded into the view's next render; poll returns SG_OK with the id two renders later, 1 before. */
SG_API sg_result sg_game_pick_view_async(sg_game* game, sg_view* view, uint32_t x, uint32_t y);
SG_API sg_result sg_game_pick_view_poll(sg_game* game, sg_view* view, uint32_t* entity_id);
typedef struct sg_pick_hit {
    uint32_t size;          /* sizeof(sg_pick_hit) */
    uint32_t id;            /* entity under the pixel, 0 = none */
    uint32_t hit;           /* 1: something was drawn there (an entity, terrain, a component's draw), position / world valid */
    float    depth;         /* the depth buffer's value (reverse-Z: 1 near, 0 = nothing drawn) */
    float    position[3];   /* the surface point in native metres / Y-up (as sg_entity_pose) */
    float    world[3];      /* the same in the game's world space (sg_game_set_world_space: s&box inches / Z-up) */
} sg_pick_hit;
/* sg_game_pick_view_poll with the surface under the pixel: the same request (sg_game_pick_view_async), the same timing
   (1 until ready, then SG_OK once; use this or sg_game_pick_view_poll for a request, not both). The position comes from
   the camera that render used on the CPU (the editor camera of sg_game_render_view, the scene file camera), not from
   a GPU sg_camera. */
SG_API sg_result sg_game_pick_view_poll_hit(sg_game* game, sg_view* view, sg_pick_hit* hit);
/* Unique entity ids inside the pixel rectangle [x0, x1) x [y0, y1) (top-left origin). Blocking. */
SG_API sg_result sg_game_pick_rect(sg_game* game, sg_view* view, uint32_t x0, uint32_t y0, uint32_t x1, uint32_t y1,
                                   uint32_t* ids, uint32_t max_ids, uint32_t* count);

/* Debug/gizmo lines (world space), depth tested, the hidden part drawn at 25% alpha. Replaces the list. */
typedef struct sg_line {
    float    a[3]; uint32_t color_a;   /* RGBA8 sRGB, bytes r, g, b, a (0xAABBGGRR read as a little-endian uint) */
    float    b[3]; uint32_t color_b;
} sg_line;
SG_API sg_result sg_game_set_lines(sg_game* game, const sg_line* lines, uint32_t count);

enum { SG_GIZMO_BOX = 0, SG_GIZMO_SPHERE = 1, SG_GIZMO_CONE = 2, SG_GIZMO_CYLINDER = 3 };
enum { SG_GIZMO_ON_TOP = 1u << 0 };   /* drawn over the scene (else depth tested) */
typedef struct sg_gizmo_desc {
    uint32_t size;
    uint32_t shape;           /* SG_GIZMO_*: unit shapes along local +Z: box -0.5..0.5, sphere r 0.5,
                                 cone base r 0.5 at z 0 apex at z 1, cylinder r 0.5 from z 0 to 1 */
    float    transform[16];   /* column-major local -> world (world space of sg_game_set_world_space) */
    float    color[4];        /* sRGB RGBA, alpha blended */
    uint32_t flags;           /* SG_GIZMO_* */
} sg_gizmo_desc;
/* Replaces the gizmo shape list (max 4096). Drawn with SG_RENDER_GIZMOS. Not pickable (hit-test handles on the CPU). */
SG_API sg_result sg_game_set_gizmos(sg_game* game, const sg_gizmo_desc* gizmos, uint32_t count);

/* ================================================================ GPU components (src/components), append-only */

/* Schema of one component file (Code/<Type>.glsl), from the same parser the runtime uses, so editors can build
   inspectors and the Add Component menu: { "type", "file", "title", "category", "icon", "description", "order",
   "events": [...], "size", "fields": [{ "name", "type", "glsl", "array"?, "kind": "property"|"state", "default",
   "defaultText", "offset", "line", "attributes": { "Range": [min, max], "Step": x, "Color": true, "Title": "...",
   "Group": "...", "Description": "...", "Hide": true, ... } }], "isComponent", "ok", "diagnostics" }.
   *out_json is freed with sg_free. Parse errors are reported in "diagnostics" ("file:line: error: ...") with ok = false. */
SG_API sg_result sg_component_schema_json(const char* glsl_path, char** out_json);
/* All component files under a folder (recursively): { "components": [schema...], "ok", "diagnostics" }. */
SG_API sg_result sg_components_schema_json(const char* dir, char** out_json);
/* Every component instance's values as JSON (blocking GPU readback; tests and tools), written to path. */
SG_API sg_result sg_game_dump_components(sg_game* game, const char* path);
/* One component type's instances as JSON (malloc'd, sg_free_string), without their [Buffer] fields: two small blocking
   readbacks, for a host that follows the game's state (which level it is on) a few times a second at most. */
SG_API sg_result sg_game_component_json(sg_game* game, const char* type, char** out_json);
/* One entity's component values without waiting for the GPU (the inspector's live values; sg_game_dump_components
   reads every instance through a file and blocks). request copies the records of the entity's instances (every type,
   up to 64) on a submission of its own and returns at once: SG_OK, or 1 while an earlier request is still on the GPU
   (ask again later; one request in flight per game). poll returns 1 until the copy has landed (typically one or two
   frames) or when nothing was asked for this entity, then SG_OK once with *out_json (sg_free) =
   [{"type","entity","index","runs":"gpu"|"cpu"|"mixed","alive","enabled","started", <field>: value ...}] in the
   shapes of sg_game_dump_components, [Buffer] fields left out; [] for an entity without instances. */
SG_API sg_result sg_game_component_values_request(sg_game* game, uint32_t entity_id);
SG_API sg_result sg_game_component_values_poll(sg_game* game, uint32_t entity_id, char** out_json);
/* ---- Animation as code: what a debugger reads (docs/animation.md, "Debug data"). A component with an Animate function
   builds its GameObject's pose with ordinary calls (sample, blend, layer, IK, inertial ...); every Animate records those
   calls for its instance, always (8 words per call: nothing to enable, no cost worth switching off), at most 63.
   - sg_game_anim_debug_watch: a hint only (recording is always on); a host may say which entity it watches.
   - sg_game_anim_debug_json: the calls of the entity's LAST Animate as a tree, *out_json freed with sg_free:
       {"animated":true,"entity":12,"component":"Locomotion","backend":"gpu"|"cpu","joints":88,"truncated":false,"dt":0.0167,
        "nodes":[{"id":0,"parent":2,"op":"Sample","label":null,"pose":0,"clip":"Walk","time":1.23,"duration":0.73,
                  "phase":0.68,"weight":0.65,"args":{"loop":true,"clipId":1}}, ...],
        "ik":[{"bone":17,"op":"TwoBone","node":5,"target":[x,y,z],"pole":[x,y,z]|null,"weight":1}]}
     nodes are in call order; id is the call's ordinal in this Animate (stable while the code takes the same branches);
     parent is the call that consumed the node's pose (-1: the root, "Commit"); weight is the node's share in its
     parent (Blend: 1 - w for the pose it changed, w for the one it read; else 1); op is one of Sample Rest Current Copy
     Blend Layer Add MakeAdditive Mirror LockRoot Inertial Spring Ragdoll TwoBone LookAt Chain FootPlant Offset Rotate
     Commit; args holds the rest (amount, mask + inverted, bone + boneIndex, key / halfLife / switched / offsetDegrees,
     distance, degrees, chain, error, length, lift, stretch, from, of). Positions are world space in the scene's units
     (metres, +Y up). "poseOverflow": false, or the type's number of scratch poses when this Animate asked for more
     (the last one was reused: raise [Animation( Poses = n )]). {"animated":false} for an entity no Animate drives. A GPU component costs one blocking readback
     of 2 KB per call: poll it for the selected entity, not for a crowd.
   - sg_game_anim_debug_skeleton_json: {"joints":[{"name":"pelvis","parent":0}, ...]} in joint order (parent -1: a root).
   - sg_game_anim_debug_bones: the entity's bones as the GPU has them now, 8 floats per joint in that order (position
     xyz, rotation quaternion xyzw, scale), world space in the scene's units; works for any skinned entity (clip
     playback, ragdolls too). Three small blocking readbacks. *out_count = joints written (at most max). */
SG_API sg_result sg_game_anim_debug_watch(sg_game* game, uint32_t entity_id, int on);
SG_API sg_result sg_game_anim_debug_json(sg_game* game, uint32_t entity_id, char** out_json);
SG_API sg_result sg_game_anim_debug_skeleton_json(sg_game* game, uint32_t entity_id, char** out_json);
SG_API sg_result sg_game_anim_debug_bones(sg_game* game, uint32_t entity_id, float* out_world, uint32_t max, uint32_t* out_count);
/* The json and bones above without waiting for the GPU (the blocking calls drain every frame in flight: 18 ms and more on
   a crowd). request queues copies of the entity's last Animate record and its bones on their own submission and returns
   at once: SG_OK, or 1 while an earlier request is still on the GPU (ask again later; one request in flight per game).
   poll returns 1 until that copy has landed (typically one or two frames) or when nothing was asked for this entity,
   then SG_OK once with the same shapes as sg_game_anim_debug_json (*out_json, freed with sg_free; may be NULL to skip)
   and sg_game_anim_debug_bones (out_world may be NULL with max 0). The idiom: poll every frame, request again when an
   answer arrives. A CPU component's record is read at the poll (it lives in host memory). */
SG_API sg_result sg_game_anim_debug_request(sg_game* game, uint32_t entity_id);
SG_API sg_result sg_game_anim_debug_poll(sg_game* game, uint32_t entity_id, char** out_json, float* out_world, uint32_t max, uint32_t* out_count);
/* Streamed assets. A file that exists but is EMPTY when the game first wants it is "on its way": a model shows
   nothing, a sound plays nothing, a component texture is black, and none of them is reported as missing. The host
   writes the real file later and says so here, between two frames (path as the game opens it, or relative to the
   project folder); the game then takes it: the model appears, the texture is read again (also one that was already
   loaded: its new contents replace the old). path NULL: a batch is complete (textures that arrived are uploaded).
   The web player downloads a game's later levels this way while the first is played (web/js/stream.js). */
SG_API sg_result sg_game_file_changed(sg_game* game, const char* path);

/* ================================================================ GPU physics (src/physics), append-only
   Editor scene mirror + player: bodies keyed by entity id, CPU raycasts. ABI rules as above.
   Coordinate spaces (`space` arguments):
     SG_PHYSICS_SPACE_SGPU  meters, +Y up, right-handed, -Z forward (scene JSON, shaders, physics internals)
     SG_PHYSICS_SPACE_SBOX  s&box: inches, +Z up, +X forward, +Y left (what the s&box inspector shows)
       point    (x, y, z)_sbox  ->  (-y, z, -x) * 0.0254
       rotation (x, y, z, w)    ->  (-y, z, -x, w)      (the axis change is a proper rotation)
       local dims / scale (x, y, z) -> (y, z, x)
  
   Bodies pushed here are keyed by entity id. In edit mode (iEditor = 1) physics does not step: the editor owns
   transforms and can raycast. When play starts the bodies restart from the last pushed state, and again when the
   editor returns to edit mode.
*/

#define SG_PHYSICS_SPACE_SGPU 0u
#define SG_PHYSICS_SPACE_SBOX 1u
#define SG_PHYSICS_NONE 0xFFFFFFFFu

enum {
    SG_PHYSICS_TYPE_STATIC = 0, SG_PHYSICS_TYPE_KINEMATIC = 1, SG_PHYSICS_TYPE_DYNAMIC = 2,
};
enum {
    SG_PHYSICS_SHAPE_SPHERE = 0, SG_PHYSICS_SHAPE_CAPSULE = 1, SG_PHYSICS_SHAPE_BOX = 2, SG_PHYSICS_SHAPE_MESH = 3,
    SG_PHYSICS_SHAPE_HULL = 5,   /* convex hull of mesh_vertices (a point cloud; indices ignored), any body type */
    SG_PHYSICS_SHAPE_COMPOUND = 6, /* several colliders on one body: children / child_count, any body type */
};
enum {
    SG_PHYSICS_BODY_LOCK_X     = 1u << 0,   /* lock linear motion along the space's X axis (s&box: forward) */
    SG_PHYSICS_BODY_LOCK_Y     = 1u << 1,
    SG_PHYSICS_BODY_LOCK_Z     = 1u << 2,
    SG_PHYSICS_BODY_LOCK_ROT_X = 1u << 3,   /* lock rotation about the space's X axis (s&box: roll) */
    SG_PHYSICS_BODY_LOCK_ROT_Y = 1u << 4,   /* s&box: pitch */
    SG_PHYSICS_BODY_LOCK_ROT_Z = 1u << 5,   /* s&box: yaw */
    SG_PHYSICS_BODY_NO_SLEEP   = 1u << 6,
    SG_PHYSICS_BODY_HIDDEN     = 1u << 7,
};

/* One collider of a compound body (prefab-like objects with several colliders). Entity-local, before scale, in
   `space` units. The array is walked with children[0].size as the stride. */
typedef struct sg_physics_child {
    uint32_t size;               /* sizeof(sg_physics_child) */
    uint32_t shape;              /* SG_PHYSICS_SHAPE_SPHERE / CAPSULE / BOX / HULL */
    float    center[3];          /* box / sphere centre */
    float    rotation[4];        /* box orientation in the entity frame (0,0,0,0 = identity) */
    float    dims[3];            /* box: full size; sphere / capsule: [0] radius */
    float    capsule_a[3], capsule_b[3];
    const float* hull_points;    /* hull: entity-local points */
    uint32_t hull_point_count, hull_point_stride;   /* stride in floats, 0 = 3 */
} sg_physics_child;

/* One collider + rigidbody. Box/Sphere/Capsule colliders map directly; Hull/Model colliders: SG_PHYSICS_SHAPE_HULL with
   the hull's (or the model's) vertices (the convex hull is computed, <= 32 vertices; identical point sets share one
   hull), or SG_PHYSICS_SHAPE_MESH for static concave geometry. Fields are in `space` units. */
typedef struct sg_physics_body {
    uint32_t size;               /* sizeof(sg_physics_body) */
    uint32_t entity_id;          /* key, nonzero */
    int32_t  type;               /* SG_PHYSICS_TYPE_* */
    uint32_t shape;              /* SG_PHYSICS_SHAPE_*; meshes are always static */
    float    position[3];        /* entity world transform */
    float    rotation[4];        /* quaternion x y z w (0,0,0,0 = identity) */
    float    scale[3];           /* entity scale (0,0,0 = 1) */
    float    center[3];          /* shape centre in entity local space, before scale */
    float    dims[3];            /* box: full size; sphere: [0] radius; capsule: [0] radius */
    float    capsule_a[3];       /* capsule segment endpoints in entity local space, before scale */
    float    capsule_b[3];
    const float*    mesh_vertices;      /* mesh: entity-local vertices (xyz first), before scale */
    uint32_t        mesh_vertex_count;
    uint32_t        mesh_vertex_stride; /* floats per vertex (0 = 3) */
    const uint32_t* mesh_indices;       /* 3 per triangle (NULL = consecutive) */
    uint32_t        mesh_index_count;
    float    mass;               /* kg; > 0 overrides density */
    float    density;            /* kg/m^3, 0 = 1000 */
    float    friction;           /* sg_physics_body_defaults: 0.6 */
    float    restitution;
    float    gravity_scale;      /* defaults: 1 (0 = no gravity) */
    float    linear_damping, angular_damping;
    float    linear_velocity[3];  /* space units per second */
    float    angular_velocity[3]; /* rad/s about the space's axes */
    uint32_t flags;              /* SG_PHYSICS_BODY_* */
    uint32_t collision_group;    /* bodies sharing a nonzero group never collide */
    uint32_t collision_filter;   /* category (low 16 bits) | collides-with mask (high 16), 0 = everything */
    uint32_t instance_slot;      /* scene instance this body drives in play (SG_PHYSICS_NONE = none) */
    const sg_physics_child* children;   /* SG_PHYSICS_SHAPE_COMPOUND (identical child lists share one compound) */
    uint32_t child_count;        /* <= 64 */
} sg_physics_body;

/* Fills defaults (dynamic unit box, friction 0.6, gravity scale 1, no instance) into at most body->size bytes: set
   body->size = sizeof(sg_physics_body) first (size < 8: nothing is written, sg_last_error says why). Arrays passed
   to the functions below are walked with bodies[0].size as the stride. */
SG_API void      sg_physics_body_defaults(sg_physics_body* body);
/* C/C++: sets size to the layout this translation unit compiled against, then fills the defaults. */
#define SG_PHYSICS_BODY_DEFAULTS(b) ((b)->size = (uint32_t)sizeof(sg_physics_body), sg_physics_body_defaults(b))

/* Replace every body (blocking). */
SG_API sg_result sg_game_physics_set_bodies(sg_game* game, const sg_physics_body* bodies, uint32_t count, uint32_t space);
/* Insert or replace bodies by entity id (blocking). */
SG_API sg_result sg_game_physics_update_bodies(sg_game* game, const sg_physics_body* bodies, uint32_t count, uint32_t space);
SG_API sg_result sg_game_physics_remove_bodies(sg_game* game, const uint32_t* entity_ids, uint32_t count);
/* Rebuild scene-file-authored colliders after structural/body edits. For CPU authoring hosts; not for live play. */
SG_API sg_result sg_game_sync_scene_physics(sg_game* game);
/* Patch only these scene-authored bodies. Missing/bodyless IDs remove a body; unrelated simulation remains intact. */
SG_API sg_result sg_game_patch_scene_physics(sg_game* game, const uint32_t* entity_ids, uint32_t count);

/* Current state of pushed bodies (blocking readback, e.g. to mirror physics motion back into the C# scene while
   playing). Fixed layout, never extended. Writes up to `max` records, *count = number of bodies. */
typedef struct sg_physics_body_state {
    uint32_t entity_id;
    uint32_t awake;              /* 0 = asleep or not dynamic */
    float    position[3];        /* entity transform (shape centre offset removed) */
    float    rotation[4];
    float    linear_velocity[3];
    float    angular_velocity[3];
} sg_physics_body_state;
SG_API sg_result sg_game_physics_get_bodies(sg_game* game, sg_physics_body_state* out, uint32_t max, uint32_t* count, uint32_t space);

typedef struct sg_physics_hit {
    uint32_t size;
    int32_t  hit;                /* 1 = hit */
    uint32_t entity_id;          /* entity of the body hit (0 if the body wasn't pushed by entity id) */
    uint32_t body;               /* body slot */
    float    point[3];
    float    normal[3];
    float    distance;
    float    fraction;           /* distance / max_dist */
    uint32_t feature;            /* triangle index for meshes */
    uint32_t user;               /* the body's user id */
} sg_physics_hit;

/* Closest hit along a ray against the current physics state. Runs a GPU query and blocks (~0.1 ms + a queue
   round trip); editor click / drag-drop placement. ignore_entity: 0 = none. */
SG_API sg_result sg_game_raycast(sg_game* game, const float origin[3], const float dir[3], float max_dist,
                                 uint32_t space, sg_physics_hit* out);
SG_API sg_result sg_game_raycast_ex(sg_game* game, const float origin[3], const float dir[3], float max_dist,
                                    float radius /* > 0 = sphere cast */, uint32_t ignore_entity, uint32_t space,
                                    sg_physics_hit* out);
typedef struct sg_physics_cast {
    uint32_t size;
    float origin[3], direction[3], distance, radius;
    uint32_t ignore_entity;
} sg_physics_cast;
/* Batched GPU rays/sphere sweeps, in one query submission per 64 casts. */
SG_API sg_result sg_game_raycast_batch(sg_game* game, const sg_physics_cast* casts, uint32_t count,
                                     uint32_t space, sg_physics_hit* hits);

/* World gravity (space units / s^2). */
SG_API sg_result sg_game_physics_set_gravity(sg_game* game, const float gravity[3], uint32_t space);

/* ---------------------------------------------------------------- live scene: editor overlay (append-only) */

/* Gizmo-style drawing like s&box's Gizmo.Draw: line lists with a pixel width, triangle lists, and camera-facing
   sprites, unlit and alpha blended, each batch depth tested or on top. Drawn per view after the scene when the view is
   rendered with SG_RENDER_OVERLAY. Positions are in the world space of sg_game_set_world_space. */
enum { SG_RENDER_OVERLAY = 1u << 6 };
/* Editor Scene view option: components with a curved layout (rings) draw their unrolled / flat layout for editing
   (OnRenderPixel sees sgViewUnrolled = true). Never set for game views, Play or the player. */
enum { SG_RENDER_UNROLLED = 1u << 7 };
typedef struct sg_overlay_vertex {
    float    position[3];
    uint32_t color;               /* RGBA8 sRGB, bytes r, g, b, a (0xAABBGGRR as a little-endian uint) */
} sg_overlay_vertex;              /* 16 bytes, no size field (bulk data) */
enum { SG_OVERLAY_LINES = 0, SG_OVERLAY_TRIANGLES = 1, SG_OVERLAY_SPRITES = 2 };
enum {
    SG_OVERLAY_ON_TOP        = 1u << 0,   /* no depth test (drawn over the scene) */
    SG_OVERLAY_SPRITE_PIXELS = 1u << 3,   /* sprite_size in pixels (else world units) */
};
typedef struct sg_overlay_batch {
    uint32_t size;
    uint32_t primitive;           /* SG_OVERLAY_*: LINES = vertex pairs, TRIANGLES = vertex triples, SPRITES = one vertex
                                     (centre, colour) per camera-facing quad */
    uint32_t first;               /* first vertex in the vertex array */
    uint32_t count;               /* vertices */
    uint32_t flags;               /* SG_OVERLAY_* */
    float    line_width;          /* LINES: pixels (>= 1) */
    float    depth_bias;          /* world units the batch is pulled towards the camera (depth-tested batches) */
    int32_t  texture;             /* SPRITES: texture id (sg_scene_upsert_texture), -1 = flat colour */
    float    sprite_size;         /* SPRITES: diameter in pixels or world units */
} sg_overlay_batch;
/* Replaces the overlay (vertices are copied). Draw order = batch order. Two-sided, never writes depth, not pickable. */
SG_API sg_result sg_game_set_overlay(sg_game* game, const sg_overlay_vertex* vertices, uint32_t vertex_count,
                                     const sg_overlay_batch* batches, uint32_t batch_count);

/* ---------------------------------------------------------------- live edits while playing (append-only) */

/* Sets one GPU component instance's [Property] field while the game runs, without resending the scene: entity id,
   component type name, field name, value as JSON in the component's own (s&box) space ("180", "[0,0,1]", "true",
   an entity id for Entity fields). [State] fields and other instances are untouched; the scene document is updated
   too, so a later sg_game_set_scene_json / sg_game_get_scene_json keeps the value. ordinal = which instance of that
   type on the entity (0 = first). */
SG_API sg_result sg_game_set_component_property(sg_game* game, uint32_t entity_id, const char* type, uint32_t ordinal,
                                                const char* field, const char* json_value);
/* Initializes one [Property] or [State] value before the first game frame, preserving it through startup.
   Uses the same typed JSON validation as the live setter. OnStart still runs normally. Calls after the first
   frame fail; later game resets retain their usual scene/default initialization behavior. */
SG_API sg_result sg_game_initialize_component_value(sg_game* game, uint32_t entity_id, const char* type, uint32_t ordinal,
                                                    const char* field, const char* json_value);
/* A game that is still there when it is started again. Project: "sgpu": { "save": { "file": "run.sav", "every": 5, "version": 1,
   "resumed": "Game.Resumed", "only": ["Game"], "skip": ["Ears"], "local": false } }. After sg_game_save_enable the [State] fields (and
   the [Local] ones, unless "local" is false) of every component instance, or of the types in "only", are written to dir/file every
   `every` seconds without waiting for the GPU or the disk, when they have changed, and once more when the game is destroyed; a file
   that is already there is put back in the first frames, after OnStart, matched by entity, type, field name and type (of a type with
   one instance: that one). A new field keeps its default. An array that grew keeps its beginning; one written as [Size( Rows * Things )]
   finds every row again. "resumed" names an int [State] field ("Game.Resumed", or one element of an array: "Game.Flags[7]") that is
   then set to 1 (2: the player had ended the game, sg_game_save_over). The players' names go along: whoever joins under a name that was there gets that seat again. On a machine that
   joined somebody else's game nothing is read or written. "load": false: the file is written all the same (for tools that look at a
   run), but no start puts it back: the game always begins as its scene says. A file of another "version" is moved aside to <file>.old; the one a start
   began with stays as <file>.before. dir NULL: SGPU_SAVE_DIR. SG_OK also when the project names no file (does nothing). */
SG_API sg_result sg_game_save_enable(sg_game* game, const char* dir);
/* "save": { ..., "own": [ { "file": "builds.sav", "only": ["Builds"], "every": 1, "version": 1 } ] }: up to four files of their own that
   belong to the player of this machine and not to the run. The same rules, but they are read and written on a machine that joined
   somebody else's game as well, hold no names of players, and outlast a reset of the scene. sg_game_save_enable opens them with the
   run's; this opens only them (for a machine that starts as a guest). */
SG_API sg_result sg_game_save_own(sg_game* game, const char* dir);
/* Before the game is destroyed: it ends because the player wants it to, and not for a new version, a crash or a lost device. All is written as ever, but
   the next start finds 2 in "resumed" instead of 1 and may begin afresh. (An engine that doesn't know this sets 1.) */
SG_API void sg_game_save_over(sg_game* game);
/* Writes all of it once more and lets go of the files, now and not at the game's end; when it returns they are on the disk. For a game that goes on with other ones:
   sg_game_save_close, sg_game_reset, sg_game_save_enable( other folder ). What sg_game_set_component_property set before the reset is there after it. */
SG_API void sg_game_save_close(sg_game* game);
/* Moves an entity (world space of sg_game_set_world_space). Any of position3/rotation4/scale3 may be NULL. Use it for
   static and kinematic objects: a dynamic physics body keeps simulating from its own state. */
/* Level of detail (project "sgpu": { "lod": { "grid": [48, 24, 12], "screen": [0.3, 0.12, 0.05], "minVertices": 2000,
   "hysteresis": 0.15, "force": -1, "enabled": true } }): meshes of minVertices or more get up to three coarser index
   sets of their own vertices (skinned meshes keep their bones); each view draws the level its on-screen height calls
   for, shadows one level coarser. This forces one level for every instance (debugging; -1 = automatic). */
SG_API sg_result sg_game_set_lod_force(sg_game* game, int32_t level);
/* A GameObject on or off: off = not drawn, no shadow, none of its components run (their state is kept; OnStart does not
   run again when it comes back). Scene-document entities keep it as "enabled": false in the document (saved with
   it, read at load); a live entity (sg_scene_set_entities) only stops drawing. Its body, if any, stays. */
SG_API sg_result sg_game_set_entity_enabled(sg_game* game, uint32_t entity_id, int32_t enabled);
/* Clones a scene entity `count` times while the game runs (GPU#: GameObject.Clone): each clone is a copy of the
   source's scene-document entry (mesh, material, skinned mesh with its own bones, animation, body, components) with a
   new id (above every id in use), named "<source> #k" and carrying "clone": {"source", "index", "tag"}. Components
   start fresh from the document's values (OnStart runs); a field named CloneIndex (int, 0..count-1), CloneTag (int)
   or CloneSource (uint / GameObject) of a clone's component is set to the clone's, so per-instance overrides are the
   component's own code. position (the game's world space, NULL = the source's place) places every clone there.
   out_ids receives count ids. Clones belong to the running game: a structural edit (sg_game_set_scene_json) without
   them removes them. */
SG_API sg_result sg_game_clone_entity(sg_game* game, uint32_t source, uint32_t count, uint32_t tag, const float* position, uint32_t* out_ids);
SG_API sg_result sg_game_set_entity_transform(sg_game* game, uint32_t entity_id, const float* position3,
                                              const float* rotation4, const float* scale3);

/* ---------------------------------------------------------------- GPU components in the editor (append-only) */

/* Gives a game made with sg_game_create_scene the GPU component types of a project's Code folder (code_dir, absolute),
   so components that draw themselves (OnRenderPixel) show in the editor's views while editing. Texture paths resolve
   against asset_dir (and the code folder's parent). NULL code_dir removes them. Lifecycle events don't run in edit mode. */
SG_API sg_result sg_game_set_components_dir(sg_game* game, const char* code_dir, const char* asset_dir);
/* GPU component instances on a live entity (sg_scene_set_entities): components_json is the entity's "components" array
   as in scene.json ([{ "type": "Ringworld", "enabled": true, "Radius": 1000, "Atlas": "x.png" }]), NULL or "[]" for
   none. The entity's scale is then taken as its own (s&box) scale, as component code expects. Unchanged JSON is free. */
SG_API sg_result sg_game_set_entity_components(sg_game* game, uint32_t entity_id, const char* components_json);
/* Opt-in visual preview in edit mode: comma-separated component type names whose OnUpdate and Frame kernels may
   run. No OnStart, fixed ticks, messages or physics are enabled. NULL/empty restores the default no-callback editor.
   Use only for render preparation components (for example light bins), never general gameplay. */
SG_API sg_result sg_game_set_editor_preview_types(sg_game* game, const char* types_csv);
/* Surface Up for the editor camera: the up direction at position3 (s&box space) from the GPU components that declare
   vec3 OnUpAt(vec3 pos, out float weight): normalize(sum of weight * up + (1 - sum of weights, if positive) * world Z).
   Asynchronous: the query runs in the game's next render (any view) and the answer arrives a few frames later; returns
   SG_OK with the newest finished answer (or world Z when no component declares an up), 1 before the first one.
   flags: SG_RENDER_UNROLLED asks for the up of the unrolled layouts (sgViewUnrolled in OnUpAt). */
SG_API sg_result sg_game_query_up(sg_game* game, const float position3[3], uint32_t flags, float up3[3]);

/* ---------------------------------------------------------------- live scene: skinning + GPU animation (append-only)
 *
 * Skeletons, skinned meshes and clips are uploaded once; per frame the GPU samples clips, blends, builds joint and skin
 * matrices and skins vertices. The CPU only sends event-style playback commands. Values use the world space of
 * sg_game_set_world_space (SBOX: raw s&box values; mesh model space stays in the mesh's units, only axes convert).
 * Matrices are column-major float[16]; quaternions are x, y, z, w; TRS records are 10 floats: t xyz, r xyzw, s xyz.
 * A mesh with a skeleton (sg_mesh_desc.joints/weights/skeleton) is drawn skinned by every entity that uses it; each such
 * entity gets its own bone palette automatically (no entity-desc change).
 */
typedef struct sg_skeleton_desc {
    uint32_t           size;
    uint32_t           joint_count;
    const int32_t*     parents;        /* parent index per joint (-1 = root), any order (reordered parents-first inside) */
    const float*       rest_local;     /* 10 floats per joint: rest pose, parent space */
    const float*       inverse_bind;   /* 16 floats per joint: model -> joint (bind pose) */
    const char* const* names;          /* optional: joint_count names */
} sg_skeleton_desc;
SG_API sg_result sg_scene_upsert_skeleton(sg_game* game, const char* key, const sg_skeleton_desc* desc, uint32_t* out_id);
/* Joint index (caller order) by name, -1 if absent. */
SG_API int32_t   sg_scene_skeleton_joint(sg_game* game, uint32_t skeleton, const char* name);

enum { SG_CLIP_LOOP = 1u << 0, SG_CLIP_STEP = 1u << 1 /* no interpolation between frames */ };
typedef struct sg_clip_desc {
    uint32_t     size;
    uint32_t     skeleton;
    uint32_t     frame_count;
    float        fps;                  /* frames per second (duration = (frame_count - 1) / fps) */
    uint32_t     flags;                /* SG_CLIP_* */
    const float* local_trs;            /* [frame][joint][10], joints in the skeleton's caller order */
} sg_clip_desc;
SG_API sg_result sg_scene_upsert_clip(sg_game* game, const char* key, const sg_clip_desc* desc, uint32_t* out_id);
/* Clip id by key (live clips) or by name (glTF clips: animation name, or "<mesh>/<name>"); -1 if absent. */
SG_API int32_t   sg_scene_find_clip(sg_game* game, const char* name);

enum { SG_ANIM_LOOP = 1u << 0, SG_ANIM_KEEP_TIME = 1u << 1 /* same clip: change speed/flags without restarting */ };
typedef struct sg_animation_desc {
    uint32_t size;
    uint32_t clip;                     /* clip id, UINT32_MAX = stop (the current pose stays) */
    float    time;                     /* start time (s) */
    float    speed;                    /* 1 = normal */
    uint32_t flags;                    /* SG_ANIM_* */
    float    fade;                     /* crossfade from what plays now, seconds (0 = cut) */
    float    weight;                   /* layer weight over the current pose, 0..1 (0 = 1) */
} sg_animation_desc;
/* Event-style playback command for one skinned entity (runs on the GPU from then on). */
SG_API sg_result sg_scene_set_entity_animation(sg_game* game, uint32_t entity_id, const sg_animation_desc* desc);

enum { SG_POSE_LOCAL_TRS = 0 /* 10 floats per joint, parent space */, SG_POSE_MODEL_MATRIX = 1 /* 16 per joint, model space */ };
/* One-off pose (rest pose, tools; not a per-frame path): stops playback; MODEL_MATRIX bypasses the parent chain until
   the next sg_scene_set_entity_animation. joint_count in the skeleton's caller order. */
SG_API sg_result sg_scene_set_entity_pose(sg_game* game, uint32_t entity_id, const float* data, uint32_t joint_count, uint32_t format);

/* ---------------------------------------------------------------- ragdolls (physics module, append-only)
   A ragdoll description belongs to a skeleton: a body per mapped bone (sphere / capsule / box / hull, or a compound of
   several) and joints between parent and child parts. Every skinned scene entity can go limp; without a description
   one is generated from the skeleton's joint positions. Spawned on the GPU from the entity's current pose (velocities
   from the pose's motion), exported back into the bone palette every frame. Same ABI rules as sg_physics_body: each
   struct starts with size = sizeof as compiled, arrays are walked with element[0].size, fields past an older caller's
   size read as 0 and 0 means the default. Angles are degrees. */
enum { SG_RAGDOLL_JOINT_BALL = 0, SG_RAGDOLL_JOINT_HINGE = 1 /* rotation about the frames' Z axis (as s&box), range = twist_min..max */,
       SG_RAGDOLL_JOINT_FIXED = 2 /* also used for s&box Slider */ };
#define SG_RAGDOLL_JOINT_NO_SWING_LIMIT 1u
#define SG_RAGDOLL_JOINT_NO_TWIST_LIMIT 2u
#define SG_RAGDOLL_JOINT_COLLIDE        4u   /* the two jointed parts collide with each other (default: they don't) */
#define SG_RAGDOLL_SELF_COLLIDE         1u   /* desc flag: non-adjacent parts collide (default: no self-collision) */
#define SG_RAGDOLL_MAX_PARTS            64

typedef struct sg_ragdoll_part {
    uint32_t size;                 /* sizeof(sg_ragdoll_part) */
    const char* bone;              /* skeleton joint this part drives (required) */
    float    position[3];          /* part frame in model space, bind pose (s&box: the physics part's transform) */
    float    rotation[4];          /* xyzw, 0,0,0,0 = identity */
    const sg_physics_child* shapes;/* in the part frame; 1 = plain body, 2..64 = compound */
    uint32_t shape_count;
    float    mass;                 /* kg; 0 = from the volume at 985 kg/m^3 */
    float    linear_damping;       /* 0 = 0.05 */
    float    angular_damping;      /* 0 = 0.2 */
    float    friction;             /* 0 = 0.6 */
} sg_ragdoll_part;

typedef struct sg_ragdoll_joint {
    uint32_t size;                 /* sizeof(sg_ragdoll_joint) */
    uint32_t type;                 /* SG_RAGDOLL_JOINT_* */
    uint32_t part_a, part_b;       /* indices into parts: A = parent (s&box Body1), B = child (Body2) */
    float    frame_a_position[3];  /* joint frame in part A's frame (s&box Frame1) */
    float    frame_a_rotation[4];  /* ball: X = twist axis, swing cone around X; hinge: Z = hinge axis (as s&box); 0,0,0,0 = identity */
    float    frame_b_position[3];  /* joint frame in part B's frame (Frame2) */
    float    frame_b_rotation[4];
    float    swing;                /* cone half angle (ball), degrees: about the frame's Y; with swing_z an ellipse */
    float    twist_min, twist_max; /* degrees: ball twist about X / hinge angle about Z (of frame B relative to frame A,
                                      zero where the two frames coincide: the frames set the neutral pose) */
    uint32_t flags;                /* SG_RAGDOLL_JOINT_* */
    /* appended (0 = as before) */
    float    swing_z;              /* ball: cone half angle about the frame's Z, degrees; 0 = swing (a circular cone) */
    float    friction_torque;      /* N m: the most torque the joint resists any relative rotation with (muscle tone); 0 = none */
    float    drive_frequency;      /* Hz: angular drive toward the animation's pose of the two bones; 0 = no drive */
    float    drive_damping;        /* damping ratio of the drive; 0 = 1 (critical) */
    float    drive_max_torque;     /* N m; 0 = unlimited */
} sg_ragdoll_joint;

typedef struct sg_ragdoll_desc {
    uint32_t size;                 /* sizeof(sg_ragdoll_desc) */
    uint32_t space;                /* SG_PHYSICS_SPACE_* of positions, frames and shapes */
    const sg_ragdoll_part*  parts;  uint32_t part_count;    /* 1..SG_RAGDOLL_MAX_PARTS; part 0 should be the root */
    const sg_ragdoll_joint* joints; uint32_t joint_count;
    uint32_t flags;                /* SG_RAGDOLL_* */
    float    total_mass;           /* kg; 0 = keep the part masses, else they are rescaled to this total */
    /* appended: with SG_RAGDOLL_SELF_COLLIDE, pairs of part indices (a0, b0, a1, b1, ...) that still never collide.
       Jointed parts and parts whose shapes overlap in the bind pose are left out automatically. */
    const uint32_t* no_collide; uint32_t no_collide_count;   /* count = pairs */
} sg_ragdoll_desc;

/* Describes the ragdoll of the skeleton this skinned entity uses (shared by every entity with that skeleton; an
   identical description is a no-op). desc NULL = back to the scene's / generated description. One-off, blocking. */
SG_API sg_result sg_game_ragdoll_describe(sg_game* game, uint32_t entity_id, const sg_ragdoll_desc* desc);
/* One-off commands, applied on the GPU at the next tick (play mode). impulse (N s) / point (world) may be NULL. */
SG_API sg_result sg_game_ragdoll_start(sg_game* game, uint32_t entity_id, const float impulse[3], const float point[3], uint32_t space);
/* Back to animation: the weight fades to 0 over fade_seconds (0 = at once), then the bodies are removed. */
SG_API sg_result sg_game_ragdoll_stop(sg_game* game, uint32_t entity_id, float fade_seconds);
/* Ragdoll <-> animation blend of an active ragdoll: 1 = physics, 0 = animation. */
SG_API sg_result sg_game_ragdoll_blend(sg_game* game, uint32_t entity_id, float weight);

/* ---------------------------------------------------------------- live scene: text (append-only) */

/* Text labels with the built-in font (Roboto, an SDF atlas: sharp at any size, optional outline), like s&box gizmo
   text (Gizmo.Draw.Text / ScreenText / WorldText) and TextRenderer. Drawn with the editor overlay (SG_RENDER_OVERLAY),
   after its batches, in item order. Screen labels are laid out in view pixels; world-plane labels lie in a plane. */
enum {
    SG_TEXT_SCREEN       = 1u << 4,   /* position is view pixels (x right, y down from the top-left), not world space */
    SG_TEXT_WORLD_PLANE  = 1u << 5,   /* lies in the plane of axis_x / axis_y through position; font_size in world units */
    SG_TEXT_ALIGN_LEFT   = 0u,        /* horizontal alignment of the block (and its lines) to position, bits 8-9 */
    SG_TEXT_ALIGN_CENTER = 1u << 8,
    SG_TEXT_ALIGN_RIGHT  = 2u << 8,
    SG_TEXT_VALIGN_TOP    = 0u,       /* vertical alignment of the block to position, bits 10-11 */
    SG_TEXT_VALIGN_CENTER = 1u << 10,
    SG_TEXT_VALIGN_BOTTOM = 2u << 10,
};
typedef struct sg_overlay_text {
    uint32_t    size;                 /* sizeof(sg_overlay_text) */
    uint32_t    flags;                /* SG_OVERLAY_ON_TOP (else depth tested), SG_TEXT_* */
    const char* text;                 /* UTF-8; a newline starts a new line */
    float       position[3];          /* world space (sg_game_set_world_space), or view pixels with SG_TEXT_SCREEN */
    float       offset[2];            /* pixels added on screen (x right, y down); world-plane: units along the axes */
    uint32_t    color;                /* RGBA8 sRGB, as sg_overlay_vertex */
    uint32_t    outline_color;        /* RGBA8 sRGB */
    float       font_size;            /* em size: pixels, or world units with SG_TEXT_WORLD_PLANE */
    float       outline;              /* outline width in pixels (world units for world-plane text); 0 = none */
    float       angle;                /* degrees, clockwise on screen (screen / projected labels) */
    float       weight;               /* 400 regular ... 700 bold (thickened SDF); 0 = 400 */
    float       axis_x[3];            /* SG_TEXT_WORLD_PLANE: the text's right direction (world, unit length) */
    float       axis_y[3];            /* SG_TEXT_WORLD_PLANE: the text's down direction (world, unit length) */
} sg_overlay_text;
/* Replaces the overlay text (strings are copied). count 0 clears it. */
SG_API sg_result sg_game_set_overlay_text(sg_game* game, const sg_overlay_text* texts, uint32_t count);
/* Standalone diagnostic text: same shared text channel, also visible in ordinary sg_game_render. Clearing it
   removes only the runtime visibility request; editor overlay visibility remains independently controlled. */
SG_API sg_result sg_game_set_runtime_overlay_text(sg_game* game, const sg_overlay_text* texts, uint32_t count);
/* Size of text laid out with the built-in font at font_size (em): width of the widest line and height of all lines. */
SG_API void      sg_text_measure(const char* text, float font_size, float* out_width, float* out_height);

/* ---------------------------------------------------------------- virtual geometry diagnostics (append-only) */
typedef struct sg_virtual_geometry_stats {
    uint32_t size;                    /* sizeof(sg_virtual_geometry_stats) */
    uint32_t active;                  /* virtual geometry assets are attached */
    uint32_t gpu_valid;               /* at least one asynchronous feedback packet completed */
    uint32_t epoch, gpu_epoch;        /* current render epoch and latest completed GPU epoch */
    uint32_t feedback_age;            /* render epochs since gpu_epoch; 0 until gpu_valid */
    uint32_t selected_triangles;      /* final primary camera cut, including complete fallback geometry */
    uint32_t candidate_clusters;      /* traversal candidates; may exceed the emitted cut on overflow */
    uint32_t draw_calls;              /* emitted primary-camera indirect draws */
    uint32_t fallback_instances, overflow_flags;
    uint32_t occlusion_rejects, revealed_clusters;
    uint32_t active_variant_mask;     /* bit 0: native draw; bit n+1: G# draw variant n (first 31 variants) */
    uint32_t pool_slots, pinned_pages, resident_pages, retired_slots;
    uint32_t page_requests, page_uploads, page_evictions, io_errors; /* cumulative since scene creation */
    uint32_t request_overflows, pending_io;
    uint64_t completed_serial, last_reused_serial;
    /* Current owned buffers use their requested byte sizes; history images use cached allocation sizes.
       Driver overhead, CPU copies and resources already handed to deferred destruction are excluded. */
    uint64_t pool_bytes, work_bytes, history_bytes, metadata_bytes, staging_bytes;
} sg_virtual_geometry_stats;
/* Nonblocking scene-thread snapshot. Never waits, reads GPU memory or queries the driver. GPU counters
   describe the last completed primary camera; page/byte counters describe current CPU residency state.
   Secondary/shadow views contribute residency requests but not primary camera triangle/draw counters. */
SG_API sg_result sg_game_get_virtual_geometry_stats(sg_game* game, sg_virtual_geometry_stats* out);

typedef enum sg_geometry_debug_mode {
    SG_GEOMETRY_DEBUG_OFF = 0,
    SG_GEOMETRY_DEBUG_CLUSTERS = 1,
    SG_GEOMETRY_DEBUG_LOD = 2,
    SG_GEOMETRY_DEBUG_RESIDENCY = 3
} sg_geometry_debug_mode;
/* Visualizes virtual geometry only; normal rendering is restored with OFF. */
SG_API sg_result sg_game_set_geometry_debug(sg_game* game, uint32_t mode);

/* ---------------------------------------------------------------- GPU particles (src/particles)
   Emitters are the built-in "ParticleEmitter" component: entries of an entity's "components" array (scene.json, or
   sg_game_set_entity_components on a live entity), values in s&box space like GPU component fields. Its schema (fields,
   groups, defaults; the same JSON as sg_component_schema_json) for inspectors: */
SG_API sg_result sg_particles_schema_json(char** out_json);   /* free with sg_free */
#ifndef SG_PARTICLE_STATS_DEFINED
#define SG_PARTICLE_STATS_DEFINED
typedef struct sg_particle_stats {
    uint32_t size;                    /* sizeof(sg_particle_stats) */
    uint32_t active;                  /* 1 when the game runs the particle system (emitters, or code that emits) */
    uint32_t capacity;                /* pool size */
    uint32_t alive;                   /* particles alive after the last simulation */
    uint32_t drawn;                   /* particles the last render drew (after frustum culling) */
    uint32_t emitters;
    uint32_t spawned;                 /* since the pool was created */
    uint32_t starved;                 /* spawns that found the pool full */
    uint32_t collisions;              /* collision responses since the pool was created */
    uint32_t requests_dropped;        /* gameplay requests lost to a full request queue */
} sg_particle_stats;
#endif
/* Blocking readback of the particle counters (tests, tools; waits for the device). */
SG_API sg_result sg_game_particle_stats(sg_game* game, sg_particle_stats* out);

/* ---------------------------------------------------------------- acoustics (docs/audio-design.md; append-only) */
/* What the GPU acoustic simulation last found for acoustic source `index` (0..63: voice slot k = index k; unslotted
   one-shots take indices from the voices count up) or, with index 64, for the listener's own room. Copied from the
   CPU snapshot of the last processed update: never waits on the GPU; one or two updates old. Positions in metres,
   engine world space (+Y up), bands = 62.5 .. 8k Hz octaves. SG_ERROR when acoustics are off or nothing was
   simulated yet; valid = 0 when the index is not live. */
#define SG_ACOUSTICS_DEBUG_PATHS 64
typedef struct sg_acoustics_debug_path {
    uint32_t kind;          /* 0 direct, 1 opening (round / through), 2 early specular reflection, 3 a sample listener ray
                               (index 64 only: 48 rays spread over the sphere, their first 7 segments) */
    uint32_t points;        /* points used in p (listener first, source last) */
    float    p[8][3];
    float    gain[8];       /* amplitude per band (not 1/r, not air) */
    float    length;        /* metres */
} sg_acoustics_debug_path;
typedef struct sg_acoustics_debug {
    uint32_t size;          /* sizeof(sg_acoustics_debug) */
    uint32_t valid, index, gen;
    float    source[3], listener[3];
    float    visible;       /* share of the source's disc the listener sees */
    float    transmission[8];   /* direct amplitude per band */
    uint32_t path_count;
    sg_acoustics_debug_path paths[SG_ACOUSTICS_DEBUG_PATHS];
    float    energy[8];     /* reflected energy per band, relative to the source at 1 m */
    float    edt[8], t20[8];    /* of the source's response (direct + reflections) */
    float    drr_db;        /* direct to reverberant at 1 kHz */
    float    arrival[3];    /* direction of the strongest arrival (unit, from the listener) */
    float    room_t60[8], room_sabine[8], room_eyring[8];
    float    mean_free_path, escape;
    uint32_t updates;       /* simulation updates processed so far */
    uint32_t triangles;     /* acoustic triangles in the scene */
} sg_acoustics_debug;
SG_API sg_result sg_audio_acoustics_debug(sg_game* game, uint32_t index, sg_acoustics_debug* out);

/* ---------------------------------------------------------------- audio: the final mix for a host's recorder (append-only) */
/* A process-wide tap of the final mix (after the limiter), the one the built-in video recorder uses: fn gets every
   mixed block of every audio device of the process, interleaved stereo float at sample_rate (48000), on the thread
   that mixed it (the device's audio thread, or the game thread for a capture). Keep fn short and non-blocking.
   fn NULL clears it. Set and clear wait until no call is in flight, so after sg_audio_set_tap(NULL, NULL) returns the
   old user pointer is no longer used. One tap at a time: sg_view_record_start sets it too. (The function pointer type
   is spelled out so this declaration matches src/audio/audio.h's sg_audio_tap_fn.) */
/* What the game played lately (tools: "which sound was that?"). One entry per one-shot, and one per stretch a loop
   sounded without a break. `sound` is the game's id (its place in sgpu.events.sounds). Times are seconds of the audio's own
   clock, which stands still while the game does; *now is that clock. Oldest first; returns how many there are. */
typedef struct sg_heard {
    uint32_t sound;
    uint32_t flags;         /* 1: a loop, 2: flat (no place in the world) */
    double   from, to;      /* a one-shot: both when it began */
    float    volume, pitch; /* as the game asked for it, before distance */
} sg_heard;
SG_API uint32_t sg_game_sounds_heard(sg_game* game, double seconds, sg_heard* out, uint32_t max, double* now);
/* The same, and how each one-shot reached the listener and what became of it. */
enum { SG_FATE_PLAYED = 0, SG_FATE_CUT = 1 /* by the next one on its voice */, SG_FATE_LOUDER = 2 /* a louder one took its voice */, SG_FATE_NO_ROOM = 3, SG_FATE_NO_FILE = 4 };
enum { SG_HALL_NONE = 0, SG_HALL_LATE = 1 /* raytraced, but only the hall's late echo */, SG_HALL_TRACED = 2 };
typedef struct sg_sound_told {
    sg_heard base;
    uint32_t fate, hall;
    float    metres, gain, pan;   /* how far away as it began; what its distance left of it (0..1); -1 left .. 1 right */
} sg_sound_told;
SG_API uint32_t sg_game_sounds_told(sg_game* game, double seconds, sg_sound_told* out, uint32_t max, double* now);
/* One sound by itself, also while the game stands still; a new one ends the last. sound UINT32_MAX: only end it. */
SG_API sg_result sg_game_sound_preview(sg_game* game, uint32_t sound, float volume, float pitch, float pan, float hall);
/* From its next play on, sound `sound` of the list comes from the file `path` (absolute); NULL: from its own again. A new
   path for each new content: the one before stays decoded. A `.sound` file ({ "Sounds": [paths] }): any of up to 12 files at
   each play, never the same twice running. (variants.json beside the list's first sound does that from the start: audio.c) */
SG_API sg_result sg_game_sound_replace(sg_game* game, uint32_t sound, const char* path);

SG_API void sg_audio_set_tap(void (*fn)(void* user, const float* stereo, uint32_t frames, uint32_t sample_rate), void* user);

/* ---------------------------------------------------------------- audio: what the listener hears (append-only) */
/* How loud each GPU-driven voice slot (Sound.Loop / PlayVoice, slot k = out[k]) reaches the listener now: the volume
   it plays at x its distance gain x its shaping (occlusion) x the master volume; 0 for a silent or stopped slot, and
   for all of them while the game's audio is paused or there is none. Walls the acoustic renderer traces are not in
   it. Fills out[0 .. count); returns the number of voice slots the game has ("sgpu.events.voices"), 0 without audio. */
SG_API uint32_t sg_game_voice_levels(sg_game* game, float* out, uint32_t count);
/* The same for every sound of the game's list (out[k] = sound id k, as GPU# Sound.Play / Loop / PlayVoice take it):
   the loudest of everything playing it now, one-shots and loops, flat or placed. Returns the list's size. */
SG_API uint32_t sg_game_sound_levels(sg_game* game, float* out, uint32_t count);
/* A sound of the game's list (id k) tuned while it runs: its volume and pitch as made, times these (1, 1: as made);
   heard from what plays it next. "sgpu.audio.mix" in project.json does the same when the game starts. */
SG_API void sg_game_sound_tune(sg_game* game, uint32_t sound, float volume, float pitch);
/* Another window is in front of the host's (1) or not any more (0): the output fades to nothing and back; the mix, recordings and captures go on. */
SG_API void sg_game_sound_away(sg_game* game, int32_t away);

/* ================================================================ mobile: files, lifecycle, display (append-only)
 * Platform-neutral support a phone host (android/, ios/) needs; desktop hosts may use it as well (docs/mobile.md). */

/* ---- files. Process-wide; call before sg_context_create (a later call takes effect for files opened after it).
   game_root: the read-only folder the game ships in (a bundle's Resources/game, an extracted APK folder, or a name the
   callbacks serve, e.g. "/assets/game"). data_dir: a writable folder of the host's (saves, logs). cache_dir: writable,
   for what the runtime makes and keeps (SPIR-V, pipelines.bin, autotune, the GPU# GLSL); NULL = <data_dir>/cache.
   With them set, nothing is ever written under game_root: a write to <game_root>/<rel> goes to <cache_dir>/root/<rel>
   instead, and a read of <game_root>/<rel> looks there first, then in the root (or through the callbacks). This makes
   a signed bundle stay signed and lets an APK's assets be read in place. The read callbacks serve paths under
   game_root when the root is not a real folder (Android AAssetManager): `rel` is relative to game_root with '/'
   separators. read_file returns a malloc'd buffer (the runtime frees it with free()) and its size, or NULL when the
   file is not there; exists returns 1 for a file, 2 for a folder, 0 for nothing. Every callback may be NULL except
   read_file when callbacks are used at all; they may be called from any runtime thread. NULL desc clears it all. */
typedef struct sg_file_callbacks {
    void*  user;
    void*  (*read_file)(void* user, const char* rel, size_t* out_size);
    int32_t (*exists)(void* user, const char* rel);
    /* list the entries of a folder: calls emit(emit_user, name, is_dir) for each; returns 0 when the folder is unknown */
    int32_t (*list_dir)(void* user, const char* rel, void (*emit)(void* emit_user, const char* name, int32_t is_dir), void* emit_user);
} sg_file_callbacks;
typedef struct sg_file_system_desc {
    uint32_t    size;              /* sizeof(sg_file_system_desc) */
    uint32_t    flags;             /* reserved, 0 */
    const char* game_root;         /* read-only root (copied) */
    const char* data_dir;          /* writable data folder (copied, created) */
    const char* cache_dir;         /* writable cache folder, NULL = <data_dir>/cache (copied, created) */
    const sg_file_callbacks* callbacks;   /* NULL: game_root is a real folder (copied) */
    const char* kernel_dir;        /* the physics kernels (sgpu-shaders/physics); NULL = <game_root>/../sgpu-shaders/physics
                                      when it exists, else the usual places */
    const char* version;           /* the game's build (Android versionCode, CFBundleVersion); when it differs from the
                                      overlay's, the overlay (what callbacks fetched and runs made) starts over */
} sg_file_system_desc;
SG_API sg_result   sg_set_file_system(const sg_file_system_desc* desc);
/* The data folder of sg_set_file_system ("" when none): where a game's saves go. */
SG_API const char* sg_data_dir(void);

/* ---- baked-only: sg_context_desc.flags. Nothing spawns gsc / glslang / dxc / a C++ compiler, whatever tool_dir and
   the SGPU_* variables say: every shader, component and physics kernel comes from the baked SPIR-V (the export's
   game/.sgpu/cache and sgpu-shaders/). A module that is not baked fails the load with SG_ERROR_COMPILE, and
   sg_game_diagnostics lists every missing one ("baked: missing <name> (<stage>, <key>.spv)"). Phones always use it. */
enum { SG_CONTEXT_BAKED_ONLY = 1u << 2 };

/* ---- lifecycle. Suspended (an app sent to the background, a phone call, the editor's "background" button): the game
   stops updating and rendering (sg_game_update / sg_game_render return SG_OK without doing anything), its audio device is
   stopped (the mix and the acoustics GPU work pause), the game clock holds (no catch-up burst of ticks on resume), all
   keys are released, and the call waits for the GPU to go idle, so the host may then destroy its views (the surface is
   going away). Every GPU resource and all game state stay. Resume (0): the audio device starts again and the clock
   continues from where it stopped; create the new view first. */
SG_API sg_result sg_game_set_suspended(sg_game* game, int32_t suspended);
SG_API int32_t   sg_game_suspended(sg_game* game);
/* Low memory (Android onTrimMemory / onLowMemory, iOS didReceiveMemoryWarning). level 0: a warning (drop what can be
   rebuilt: transient staging, the driver pipeline cache's in-memory copy is written out), 1: critical (also waits for
   the GPU and frees deferred-destroy and pooled resources). Safe at any time between frames. */
SG_API sg_result sg_context_trim_memory(sg_context* ctx, int32_t level);

/* ---- display. What the host knows about the screen the view is on: its scale (view pixels per point / dp: Android
   density / 160, iOS nativeScale, macOS backingScaleFactor), the safe area as insets in view pixels as the screen is
   seen (a notch, rounded corners, the home indicator), and the orientation. sg_game_render reads it from the view each
   frame: GLSL iSafeArea (vec4 left, top, right, bottom insets in pixels), iScreenScale, iOrientation; GPU# Screen.Size,
   Screen.SafeArea (a Rect in pixels, top-left origin), Screen.Insets, Screen.Scale, Screen.Orientation; the UI module
   lays out inside the safe area (Ui.Screen; Ui.FullScreen is the whole view). A view never set: scale 1, no insets,
   orientation from its aspect. width/height: 0 = the view's size (a resize keeps the rest). */
enum { SG_ORIENTATION_UNKNOWN = 0, SG_ORIENTATION_PORTRAIT = 1, SG_ORIENTATION_LANDSCAPE = 2 /* landscape left: home
       button / indicator on the right */, SG_ORIENTATION_PORTRAIT_UPSIDE_DOWN = 3, SG_ORIENTATION_LANDSCAPE_RIGHT = 4 };
typedef struct sg_display_desc {
    uint32_t size;                 /* sizeof(sg_display_desc) */
    uint32_t width, height;        /* view pixels, 0 = the view's */
    float    scale;                /* view pixels per point; 0 = 1 */
    float    safe_left, safe_top, safe_right, safe_bottom;   /* insets, view pixels */
    uint32_t orientation;          /* SG_ORIENTATION_* (0 = from the aspect) */
    float    refresh_hz;           /* the display's refresh rate, 0 = unknown (frame pacing) */
} sg_display_desc;
SG_API sg_result sg_view_set_display(sg_view* view, const sg_display_desc* desc);
/* Frame pacing: the rate the view presents at. 0 = the display's rate (FIFO: vsync); 30 / 60 / 120 (any value) =
   present at most that often: on FIFO a frame is held for whole refresh intervals (no tearing, and a phone's GPU
   rests in between: thermal-friendly), and sg_game_render returns at once without rendering while a frame is not yet
   due (the game's clock keeps real time). Overrides sg_view_set_vsync(0) for capped rates. */
SG_API sg_result sg_view_set_frame_rate(sg_view* view, float hz);
/* The view's surface went away (Android: the ANativeWindow is destroyed, the app goes to the background) / came back
   with a new native handle (ANativeWindow* / CAMetalLayer* / HWND). Lost: the swapchain and surface are destroyed, the
   rest of the view (its render targets) stays and renders do nothing. Recreated: a new surface and swapchain at the given
   size. The alternative is destroying the view and creating a new one; this keeps the game's per-view targets. */
SG_API sg_result sg_view_surface_lost(sg_view* view);
SG_API sg_result sg_view_surface_recreated(sg_view* view, void* native_window, uint32_t width, uint32_t height);

/* ---- device capabilities a mobile GPU may lack (docs/mobile.md, the matrix). The runtime starts without them and
   takes the fallback; this says which it took. */
enum {
    SG_FEATURE_BC_TEXTURES    = 1u << 1,   /* textureCompressionBC: BC1-7 sampled as is; else decoded to RGBA8 on load */
    SG_FEATURE_ASTC_TEXTURES  = 1u << 2,   /* textureCompressionASTC_LDR */
    SG_FEATURE_ETC2_TEXTURES  = 1u << 3,   /* textureCompressionETC2 */
    SG_FEATURE_INT64          = 1u << 4,   /* shaderInt64 */
    SG_FEATURE_FLOAT64        = 1u << 5,   /* shaderFloat64 */
    SG_FEATURE_ATOMIC_INT64   = 1u << 6,   /* shaderBufferInt64Atomics */
    SG_FEATURE_DRAW_INDIRECT_COUNT = 1u << 7,
    SG_FEATURE_MOBILE_LIMITS  = 1u << 8,   /* the device is below the desktop limits the runtime was tuned for
                                              (sg_context_limits says which); budgets are scaled down */
};
typedef struct sg_context_limits {
    uint32_t size;                         /* sizeof(sg_context_limits) */
    uint32_t api_version;                  /* the device's Vulkan version (VK_MAKE_API_VERSION) */
    uint32_t max_storage_buffer_range;     /* bytes */
    uint32_t max_push_constants;           /* bytes */
    uint32_t max_per_stage_storage_buffers, max_per_stage_sampled_images, max_per_stage_storage_images;
    uint32_t max_bound_sets;
    uint32_t max_compute_invocations, max_compute_shared;   /* per workgroup; bytes */
    uint32_t max_image_2d;
    uint32_t subgroup_size, subgroup_ops;  /* VkSubgroupFeatureFlags supported in compute */
    uint64_t device_local_bytes;           /* the largest device-local heap */
    uint32_t vendor_id, device_id;
    char     missing[512];                 /* what the device lacks that the runtime would use, comma separated */
} sg_context_limits;
SG_API sg_result sg_context_get_limits(sg_context* ctx, sg_context_limits* out);

/* ---- progressive load. sg_game_load returns once the game can run its frames; what is still being created on worker
   threads (the components' pipelines, the scene's pipelines: minutes on a phone's cold driver) goes live as it
   finishes. Meanwhile the scene draws nothing and the game's passes see iLoadDone / iLoadTotal (a loading screen).
   Returns 1 while something is loading, with done / total pipelines; 0 when everything runs. */
SG_API int32_t sg_game_loading(sg_game* game, uint32_t* done, uint32_t* total);

/* ---------------------------------------------------------------- input: touch, motion, on-screen keyboard (docs/touch.md) */

/* Fingers, in the same space as sg_input_mouse_move: view pixels, bottom-left origin (a host flips the OS's y).
   id: any value that stays the same for one finger from began to ended (Android pointer id, a UITouch pointer); up to
   SG_TOUCH_MAX fingers at once. pressure 0..1 and radius (view pixels): 0 when the device doesn't say.
   The engine does the rest: fingers on its on-screen controls (project.json "sgpu.touch") press the configured keys,
   the first other finger is the mouse (iMouse + the left button, so older games work) unless the game reads touches or
   project.json says "mouse": false, and games read every finger and the gestures (GPU# Input.Touches, Input.Tap ...).
   A host that calls this sends no mouse events for fingers. sg_input_focus_lost cancels every finger. */
enum { SG_TOUCH_BEGAN = 0, SG_TOUCH_MOVED = 1, SG_TOUCH_ENDED = 2, SG_TOUCH_CANCELLED = 3 };
#define SG_TOUCH_MAX 10
SG_API void      sg_input_touch(sg_game* game, uint64_t id, int32_t phase, float x, float y, float pressure, float radius);
/* The device has a touch screen (a phone, a tablet, the editor's mobile preview): the engine draws the on-screen
   controls project.json asks for (stick, buttons, menu button) into the view, inside the safe area and scaled by the
   display scale of sg_view_set_display. Off by default (a desktop never shows them). */
SG_API void      sg_input_set_touch_screen(sg_game* game, int32_t on);
/* Device motion in screen axes (x right, y up, z out of the screen, already turned to the interface orientation):
   gravity and user acceleration in m/s^2 (iOS: g * 9.81), rotation rate in rad/s. Call when the sensor updates. */
enum { SG_MOTION_GRAVITY = 1u << 0, SG_MOTION_ACCELERATION = 1u << 1, SG_MOTION_ROTATION = 1u << 2 };
typedef struct sg_motion {
    uint32_t size;               /* sizeof(sg_motion) */
    uint32_t flags;              /* SG_MOTION_*: which fields are valid */
    float    gravity[3];
    float    acceleration[3];
    float    rotation_rate[3];
} sg_motion;
SG_API void      sg_input_motion(sg_game* game, const sg_motion* motion);
/* On-screen keyboard: 1 while the game wants text typed (GPU# Input.ShowKeyboard), read a frame late. A host shows its
   soft keyboard while it is 1 and hides it at 0. Typed text goes to sg_input_text (UTF-8; each character becomes a key
   press of its JavaScript key code, one per frame, and GPU# Input.TypedChar); Backspace / Enter as sg_input_key 8 / 13. */
/* (the request travels as GPU event SG_EVENT_KEYBOARD, a = 1 show / 0 hide; it is also in sg_game_poll_events) */
enum { SG_EVENT_KEYBOARD = 34 };
/* GPU# Input.SetTouchControls: a = controls (1 stick, 2 buttons, 4 menu, 8 look area), b = 1 show / 0 hide; the engine
   applies it itself (also in sg_game_poll_events) */
enum { SG_EVENT_TOUCH_CONTROLS = 35 };
SG_API int32_t   sg_input_text_requested(sg_game* game);
SG_API void      sg_input_text(sg_game* game, const char* utf8);

/* ---------------------------------------------------------------- CPU components linked into the app (iOS)
   A platform that may not load code at run time gets the game's CPU components (C++ made from CpuComponent classes)
   compiled into the app at export (tools/ios/package.mjs). Each such library registers itself, from a constructor that
   runs before main, under the hash it was baked as (<cache>/cpu/<hash>): names[i] is an entry point ("sgcpu_<Type>_
   <event>", "sgcpu_set_anim_host"), fns[i] its address. The arrays must live as long as the process. A registered
   library is used in place of compiling or loading one, on any platform. Returns 1, or 0 when the table is full. */
SG_API int32_t sg_cpu_register_static(uint64_t hash, const char* const* names, void* const* fns, uint32_t count);

/* ---------------------------------------------------------------- files for the others (the player's src/player/share.c)
   A host's own UDP port also takes datagrams that are not the game's: whatever doesn't begin with its magic goes to fn, on
   the main thread, inside sg_game_update, with the sender's address (ip: host order). Only what came through that socket,
   never what came over Steam, a data channel or a relay. fn = NULL: they are dropped (the default). */
typedef void (*sg_net_foreign_fn)(void* user, uint32_t ip, uint16_t port, const void* bytes, uint32_t len);
SG_API sg_result sg_net_set_foreign(sg_game* game, sg_net_foreign_fn fn, void* user);
SG_API sg_result sg_net_foreign_send(sg_game* game, uint32_t ip, uint16_t port, const void* bytes, uint32_t len);
/* Where does it stand when it hangs? (src/core/stall.c.) The main loop says that it is alive and what it does next (a text that stays: a literal), several times a picture, and
   once for each picture. If it is silent for 3 seconds a thread of its own writes into the log where it stands, down to the function (stood-still.txt beside it, too). It only
   writes. sg_alive_end: before the program closes. */
SG_API void      sg_alive(const char* where);
SG_API void      sg_alive_picture(void);
SG_API void      sg_alive_end(void);
/* And when the picture stands for good, because the driver or Windows never gives back a picture of the window (view.c)? After a second its pictures are made anew by themselves. window: called on
   the main thread after three, to leave the whole screen for a window. anew: called after fifteen seconds on a thread of its own while the main thread still stands; it ends the program (and may
   start it again) and doesn't return. Only while the window is in front, never in the first 600 pictures and never while programs are built. Without this call every wait is as long as it takes. */
SG_API void      sg_stuck_say(const char* what);      /* a line about it for the log, any thread */
SG_API void      sg_stuck_set(void (*window)(void* user), void (*anew)(void* user), void* user);
/* The files of <project>/.sgpu/cache this run read or wrote so far, by index: 1, or 0 past the last one. A copy of the
   project with these runs without compilers. */
SG_API int32_t   sg_cache_used(uint32_t index, char* out, uint32_t cap);
/* Several machines run one game and its code changes: each compiles it in the background as ever, but with hold on it is
   not swapped in when it is done. sg_code_state says how the last change stands; sg_code_swap swaps a finished one in at
   the next update (state kept as in every hot reload). sg_code_take: the files of Code/ were exchanged, with the compiled
   code in .sgpu/cache: take them in now, also without compilers. Main thread. */
enum { SG_CODE_SAME = 0, SG_CODE_COMPILING = 1, SG_CODE_READY = 2, SG_CODE_READY_ANEW = 3, SG_CODE_BROKEN = 4 };      /* READY_ANEW: the players' input or the scene's set-up changes with it: a session has to begin anew */
SG_API void      sg_code_hold(sg_game* game, int32_t hold);
SG_API void      sg_code_swap(sg_game* game);
SG_API void      sg_code_take(sg_game* game);
SG_API int32_t   sg_code_state(sg_game* game, char* error, uint32_t cap);
/* 1: this client was turned away by the host because its game is another version; address: "1.2.3.4:27015", "" over Steam. */
SG_API int32_t   sg_net_turned_away(sg_game* game, char* address, uint32_t cap);
/* The folder of .sgpu/cache/gsharp the GPU# sources (Code/) belong to as they are on the disk now: 1, or 0 without any. The
   code that runs is the last one sg_cache_used gives; another one here: a change was not taken in (yet). Any thread. */
SG_API int32_t   sg_code_key(sg_game* game, char* out, uint32_t cap);
/* A value of a JSON text ("sgpu.net.steam"), as sg_game_project_value gives it: 1, or 0 when it isn't there. An array of
   strings: one a line. */
SG_API int32_t   sg_json_value(const char* json, const char* dotted_path, char* out, uint32_t cap);

#ifdef __cplusplus
}
#endif
#endif /* SGPU_H */
