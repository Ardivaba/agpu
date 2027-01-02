/*
 * module.h — how optional runtime modules (physics, scene, audio, net, ...) plug into a game without the game
 * knowing about them. A module is a static table of callbacks registered from a constructor:
 *
 *     static const sg_module physics_module = { .name = "physics", .order = 10, .glsl = ..., .create = ..., ... };
 *     SG_MODULE_REGISTER(physics_module)
 *
 * Every callback is optional. Lifetime per game:
 *
 *   load/reset ── create(game, project) ─┬─ per render():  [reset(cmd) once after create/sg_game_reset], begin_frame(cmd)
 *                                        │                  for each due tick: tick passes, then tick(cmd, tick)
 *                                        │                  frame passes, then frame(cmd), then Image pass
 *                                        ├─ per update():   update(dt)                          (CPU)
 *                                        ├─ after readback: events(list), sound_slots(rows)     (CPU, N frames late)
 *   destroy/reset ── destroy(game)  ─────┘
 *
 * GPU resources a module wants visible to every pass are bound at fixed binding numbers from its reserved range
 * (see shaders/include/sgpu.glsl): physics 9..15, scene 16..23, others 24..31. The module declares them in GLSL
 * through `glsl` (appended after sgpu.glsl in every pass, a pure function of the project JSON so publishing can
 * compile passes without a device), describes their kinds through `layout` (also pure: pipelines are created before
 * the module instance exists), and supplies the actual buffers/images per frame through `bind`.
 *
 * Modules record into the command buffer they are handed (sg_cmd_* helpers from core/gpu.h) and must leave images
 * they share in the layouts documented for them. Global memory barriers (sg_cmd_barrier) are inserted by the game
 * between passes and around module callbacks.
 */
#ifndef SGPU_GAME_MODULE_H
#define SGPU_GAME_MODULE_H

#include "core/gpu.h"
#include "cJSON.h"

#define SG_BINDING_UNIFORMS   0
#define SG_BINDING_CHANNEL0   1   /* .. 4 */
#define SG_BINDING_STATE      5
#define SG_BINDING_EVENTS     6
#define SG_BINDING_KEYBOARD   7
#define SG_BINDING_PLAYERS    8
#define SG_BINDING_PHYSICS    9   /* .. 15 */
#define SG_BINDING_SCENE      16  /* .. 23 */
#define SG_BINDING_MODULES    24  /* .. 31 */
#define SG_BINDING_MAX        32   /* iChannel4..7 take free numbers below this (game_wide_bindings) */

#define SG_MAX_MODULES 16

typedef struct sg_module {
    const char* name;
    int         order;   /* callbacks run in ascending order (physics 10, scene 20, net 30, audio 40) */

    /* GLSL appended to every pass after sgpu.glsl, or NULL. malloc'd; the caller frees. Must depend only on the
       project JSON (root of project.json, the object holding "renderpass" and "sgpu"). */
    char*     (*glsl)(const cJSON* project);
    /* Kinds of the bindings this module adds to every pass (in its reserved range). Returns the count. */
    uint32_t  (*layout)(const cJSON* project, sg_binding_layout* out, uint32_t max);
    /* Publish: compile the module's own kernels into cache_dir (no device). */
    sg_result (*precompile)(const cJSON* project, const char* project_dir, const char* tool_dir,
                            const char* cache_dir, char** diagnostics);

    /* Per game. Return SG_OK with *state = NULL to stay out of this project (then no other callback is called
       for it, but its `layout` bindings must still be satisfied: the game binds dummies for unbound slots). */
    sg_result (*create)(sg_game* game, const cJSON* project, void** state);
    void      (*destroy)(sg_game* game, void* state);
    /* Clear simulation state (recorded at the start of the first frame after create/reset). */
    void      (*reset)(sg_game* game, void* state, VkCommandBuffer cmd);
    /* Buffers/images for the bindings declared by `layout`. Returns the count written. */
    uint32_t  (*bind)(sg_game* game, void* state, sg_bind* out, uint32_t max);

    /* Start of every rendered frame, before the first tick (after resets/clears): e.g. uploads of received net
       snapshots so the simulation continues from them. */
    void      (*begin_frame)(sg_game* game, void* state, VkCommandBuffer cmd);
    void      (*tick)(sg_game* game, void* state, VkCommandBuffer cmd, uint64_t tick);
    void      (*frame)(sg_game* game, void* state, VkCommandBuffer cmd);
    void      (*update)(sg_game* game, void* state, double dt);
    /* GPU events read back this frame (oldest first). Events are also queued for sg_game_poll_events. */
    void      (*events)(sg_game* game, void* state, const sg_event* events, uint32_t count);
    /* Legacy Ringgate-style sound rows ("events":{"buffer","row","slots"}): slots*12 floats, 3 RGBA texels a slot
       (sound, mode, volume, pitch), (x, y, z, time), (cut, fade, mono, -). See ShadertoyRenderer.Events.cs. */
    void      (*sound_slots)(sg_game* game, void* state, const float* data, uint32_t slots);
    /* Appended for the components module: each tick BEFORE the project's tick passes (that tick's uniforms and
       keyboard are set), and BEFORE the frame passes. */
    void      (*pre_tick)(sg_game* game, void* state, VkCommandBuffer cmd, uint64_t tick);
    void      (*pre_frame)(sg_game* game, void* state, VkCommandBuffer cmd);
    /* Sound pass output (audio module): interleaved stereo float PCM in order, and how many frames are still queued
       for playback (the game renders blocks while queued + in flight < half a second). */
    void      (*sound_pcm)(sg_game* game, void* state, const float* stereo, uint32_t frames, uint32_t sample_rate);
    uint32_t  (*sound_queued)(sg_game* game, void* state);
    /* Network replication of module state ("sgpu.net.replicate": ["<module name>", ...]), GPU copies only:
       host:   snapshot_size() = bytes of the snapshot right now (0 = nothing), then snapshot_record() copies exactly
               that many bytes of the module's GPU state into dst at offset (inside a frame, after the ticks; the
               net module reads it back asynchronously).
       client: restore_record() copies a section produced by snapshot_record (same project, any size it produced)
               from src at offset back into the module's resources, recorded at the start of a frame before its
               ticks; the module keeps simulating from there. offset and size are multiples of 16; src is host-visible
               and mapped (src->mapped + offset holds the section), so small headers may be read on the CPU. */
    uint32_t  (*snapshot_size)(sg_game* game, void* state);
    void      (*snapshot_record)(sg_game* game, void* state, VkCommandBuffer cmd, sg_buffer* dst, VkDeviceSize offset, uint32_t size);
    void      (*restore_record)(sg_game* game, void* state, VkCommandBuffer cmd, sg_buffer* src, VkDeviceSize offset, uint32_t size);
    /* Like glsl, for GLSL that also depends on files of the project (e.g. the components' generated accessors from
       the .glsl files of Code/): a pure function of the project JSON and the files under project_dir, so publishing can compile
       passes without a device. Appended to every project pass after the `glsl` text (not to module-internal
       programs built with game_module_glsl). malloc'd or NULL. The text is part of each pass's SPIR-V cache key. */
    char*     (*glsl_dir)(const cJSON* project, const char* project_dir);
    /* Appended (sg_game_file_changed): a file of the project was written after the game started, e.g. by a page
       that downloads a game's later parts while it runs. path NULL: a batch of them is complete. A file that exists
       and is EMPTY when a module first wants it is "on its way" (sg_file_pending): the module shows or plays nothing
       for it, without a diagnostic, and takes it here. Between frames, on the game's thread. */
    void      (*file_changed)(sg_game* game, void* state, const char* path);
    /* Cross-machine call records ([Rpc] functions of GPU components), shipped reliably by the net module without
       interpreting them. Each record is SG_NET_RECORD_BYTES; its 32-bit word 2 is the routing the net module reads:
       bits 0-7 SG_NET_TO_*, bits 8-15 the destination slot (SG_NET_TO_OWNER), bits 16-23 the origin slot (the host sets
       it when forwarding). net_outgoing (CPU, in update, after the module's own update) moves up to max records that
       the GPU produced into out and returns how many; net_incoming hands over records received for this machine. */
    uint32_t  (*net_outgoing)(sg_game* game, void* state, uint8_t* out, uint32_t max);
    void      (*net_incoming)(sg_game* game, void* state, uint32_t from_slot, const uint8_t* records, uint32_t count);
    /* Appended (sg_game_set_suspended): the app went to the background (1) / came back (0). A module that runs work of
       its own outside the frame (an audio device, a thread, GPU work it submits itself) stops and restarts it; its
       state stays. On the game's thread, between frames, after the GPU went idle (suspend) / before the next frame. */
    void      (*suspend)(sg_game* game, void* state, int suspended);
    /* Appended: rollback (src/net/rollback_module.c, "sgpu.net.mode": "rollback"). A module whose simulation state must be
       saved every tick and restored to re-simulate declares it here; GPU copies only, same machine, same layout (no CPU
       reads, no headers to parse). rollback_size returns the bytes of the module's section now (0 = nothing; a change
       invalidates the saved ticks) and, in *hashed, how many leading bytes of it are cross-machine simulation state that
       the per-tick state hash covers (the rest, e.g. [Local] fields, warm-start caches, is saved but not hashed).
       rollback_save copies the state into dst at offset (inside a recorded frame, after a tick); rollback_load copies a
       section rollback_save produced back (before re-simulating). offset and size are multiples of 16. */
    uint32_t  (*rollback_size)(sg_game* game, void* state, uint32_t* hashed);
    void      (*rollback_save)(sg_game* game, void* state, VkCommandBuffer cmd, sg_buffer* dst, VkDeviceSize offset, uint32_t size);
    void      (*rollback_load)(sg_game* game, void* state, VkCommandBuffer cmd, sg_buffer* src, VkDeviceSize offset, uint32_t size);
    /* Appended: every tick (re-simulated ones too), before the pre_tick callbacks of every module (the tick's inputs:
       rollback uploads them here) and after the tick callbacks of every module (rollback saves and hashes here). */
    void      (*tick_input)(sg_game* game, void* state, VkCommandBuffer cmd, uint64_t tick);
    void      (*post_tick)(sg_game* game, void* state, VkCommandBuffer cmd, uint64_t tick);
} sg_module;
#define SG_NET_RECORD_BYTES 64
enum { SG_NET_TO_ALL = 0, SG_NET_TO_OWNER = 1, SG_NET_TO_OTHERS = 2, SG_NET_TO_HOST = 3 };

/* The scenes of a project (sgpu.h, sg_game_load_scene). index >= 0: scene `index` of "sgpu.scenes"; index < 0: the
   scene a game starts in ("sgpu.scene" naming one of them, else the first; or, without "scenes", "sgpu.scene" itself:
   a file path or an inline scene object). Returns the JSON value holding the scene (a path string or an object), or
   NULL; *out_index = its index (0 for a single unnamed scene), *out_name = its name or "". */
uint32_t     sg_project_scene_count(const cJSON* project);
const cJSON* sg_project_scene_entry(const cJSON* project, int index, int* out_index, const char** out_name);
/* The index of the scene a game shows (iScene). */
uint32_t     sg_game_scene_index(sg_game* game);

void sg_module_register(const sg_module* m);
uint32_t sg_module_list(const sg_module** out, uint32_t max);   /* sorted by order */
const sg_module* sg_module_find(const char* name);             /* registered module by name, or NULL */

#define SG_MODULE_REGISTER(var) \
    __attribute__((constructor)) static void sg_module_register_##var(void) { sg_module_register(&(var)); }

/* Public API entry points implemented by modules (net, scene/editor). sgpu.h exports them from the game; they
   forward to whatever a module registered, or fail with "not implemented yet". Non-NULL fields override. */
typedef struct sg_api_hooks {
    sg_result (*net_host)(sg_game* game, uint16_t port);
    sg_result (*net_join)(sg_game* game, const char* address, uint16_t port);
    void      (*net_leave)(sg_game* game);
    void      (*set_editor_camera)(sg_game* game, const float* view16, const float* proj16);
    sg_result (*pick)(sg_game* game, sg_view* view, uint32_t x, uint32_t y, uint32_t* entity_id);
    sg_result (*set_scene_json)(sg_game* game, const char* json);
    sg_result (*get_scene_json)(sg_game* game, char** out_json);
} sg_api_hooks;
void sg_api_hooks_register(const sg_api_hooks* hooks);

/* ------------------------------------------------------------------ game accessors for modules */
sg_context*  sg_game_context(sg_game* game);
const cJSON* sg_game_project(sg_game* game);          /* project.json root (valid while the game lives) */
const char*  sg_game_project_dir(sg_game* game);
const char*  sg_game_assets_root(sg_game* game);      /* may be "" */
void*        sg_game_module_state(sg_game* game, const char* module_name);
/* Replaces a module's state after creation (NULL = out of this game); the caller destroys the old one. */
void         sg_game_set_module_state(sg_game* game, const char* module_name, void* state);
sg_buffer*   sg_game_state_buffer(sg_game* game);      /* binding 5 */
sg_buffer*   sg_game_events_buffer(sg_game* game);     /* binding 6 */
/* Latest result of Buffer A..D (index 0..3), NULL if the project has no such buffer. Layout:
   SHADER_READ_ONLY_OPTIMAL between passes. */
sg_image*    sg_game_buffer_image(sg_game* game, int index);
uint64_t     sg_game_tick_index(sg_game* game);
double       sg_game_tick_delta(sg_game* game);
uint32_t     sg_game_max_players(sg_game* game);
/* CPU-side event injection (e.g. net messages for the editor log); queued for sg_game_poll_events. */
void         sg_game_push_event(sg_game* game, const sg_event* ev);
/* Remote players' input (net): keys768 = rows held, pressed, toggled (0/1); mouse = iMouse; delta = raw motion (y down)
   since the previous call. Held/toggled/mouse/buttons replace the previous values; pressed edges and deltas accumulate
   until a frame (frame passes) and a tick (tick passes) consumed them, so each is seen exactly once by each. */
/* State sync's [NetInput] words of a slot (docs/multiplayer.md), written into its sg_players input row where
   sgNetInputWord / sgNetSlotFlags read them (flags: sgpu.glsl SG_NET_*; 0 = leave the row's net texels alone). */
void         sg_game_set_player_net_input(sg_game* game, uint32_t slot, uint32_t flags, const uint32_t* words, uint32_t n);
/* A state-sync join (4) or leave (8) of a slot, seen in its slot flags by the next tick only (OnPlayerJoined / Left). */
void         sg_game_net_player_event(sg_game* game, uint32_t slot, uint32_t event_bits);
void         sg_game_set_player_input(sg_game* game, uint32_t slot, const uint8_t* keys768, const float mouse[4],
                                      const float delta[2], uint32_t buttons, int32_t connected);
/* The local player's input as it will be seen by the next frame: keys768 = rows held, pressed since the last
   rendered frame, toggled (0/1); mouse = iMouse of the last frame; delta = raw mouse motion since the last frame
   (y down); buttons bit0 left, bit1 right, bit2 middle. Any pointer may be NULL. */
void         sg_game_get_local_input(sg_game* game, uint8_t* keys768, float mouse[4], float delta[2], uint32_t* buttons);
/* Net status for uniforms (iNetRole, iPlayerCount, iPlayer) and stats. */
void         sg_game_set_net_status(sg_game* game, int32_t role, uint32_t player_count, uint32_t local_slot, uint32_t rtt_ms);
/* This machine's player slot (iPlayer): 0 offline / on the host, the slot the host gave us on a client. */
uint32_t     sg_game_local_slot(sg_game* game);
/* iNetRole: 0 offline, 1 host, 2 client. */
int32_t      sg_game_net_role(sg_game* game);
/* Size the passes render at this frame (view size x resolutionScale). */
void         sg_game_render_size(sg_game* game, uint32_t* w, uint32_t* h);
/* 0 inside sg_game_simulate (the frame runs, nothing is drawn: modules skip their scene render), else 1. */
int          sg_game_draws(sg_game* game);
/* 1 while iEditor = 1 (SG_GAME_EDITOR and not playing). */
int          sg_game_is_editing(sg_game* game);
/* How far the current frame is between the last tick and the next (0..1): what frame passes see as iTickAlpha, and
   what render interpolation blends physics-driven instances by. */
float        sg_game_tick_alpha(sg_game* game);
/* Local player name for networking (sg_net_set_name), "" when unset. */
const char*  sg_game_net_name(sg_game* game);
/* Records a compute dispatch of `pipe` (created with game_binding_layout(project) and 0 or push_bytes of push
   constants) with exactly the binds a compute pass gets at this point: SG_Uniforms of the current tick/frame, black
   channels, state, events, keyboard (tick/frame variant), players and every module's bind(), then a barrier. Valid
   only inside pre_tick/tick/pre_frame/frame callbacks. */
void         sg_game_dispatch(sg_game* game, VkCommandBuffer cmd, sg_pipeline* pipe, const void* push, uint32_t push_bytes,
                              uint32_t gx, uint32_t gy, uint32_t gz);
/* Same bindings and completion barrier, with GPU-written dispatch dimensions. The producer must make args visible
   to VK_PIPELINE_STAGE_2_DRAW_INDIRECT_BIT / VK_ACCESS_2_INDIRECT_COMMAND_READ_BIT before calling this helper. */
void         sg_game_dispatch_indirect(sg_game* game, VkCommandBuffer cmd, sg_pipeline* pipe, const void* push, uint32_t push_bytes,
                                       sg_buffer* args, VkDeviceSize offset);
/* Either of the above (args != NULL: indirect), with the completion barrier optional: a scheduler that knows two
   dispatches are independent (src/core/spv_access.h) records them back to back and places its own barriers.
   False when nothing was recorded. */
bool         sg_game_dispatch_ex(sg_game* game, VkCommandBuffer cmd, sg_pipeline* pipe, const void* push, uint32_t push_bytes,
                                 uint32_t gx, uint32_t gy, uint32_t gz, sg_buffer* args, VkDeviceSize offset, bool barrier);
/* The binds sg_game_dispatch would use now (SG_BINDING_MAX entries; 0 outside a recorded frame) */
uint32_t     sg_game_dispatch_binds(sg_game* game, sg_bind* out);
/* SGPU_GPU_PROFILE=1: named inclusive GPU scopes, read from the existing completed-frame ring without extra waits.
   Disabled/outside a recorded game frame returns UINT32_MAX. Pair every successful begin with end in the same frame. */
uint32_t     sg_game_profile_begin(sg_game* game, VkCommandBuffer cmd, const char* format, ...);
void         sg_game_profile_end(sg_game* game, VkCommandBuffer cmd, uint32_t token);
/* The binds of a program built with game_binding_layout(project) that runs outside the game's passes (e.g. inside a
   scene render hook): what sg_game_dispatch binds, with the uniforms (this frame's, or outside a recorded frame, such as
   an editor view render, the game's current clock/input; iResolution = width x height) written into ubo (>= 208 bytes,
   uniform usage) with vkCmdUpdateBuffer, so call it outside any rendering scope. out holds SG_BINDING_MAX entries. */
uint32_t     sg_game_external_binds(sg_game* game, VkCommandBuffer cmd, sg_buffer* ubo, uint32_t width, uint32_t height, sg_bind* out);
/* The loaded project (st_project, src/shadertoy/project.h), NULL before a successful load. Build programs exactly like
   passes with st_pass_source(project, &synthetic_compute_pass, game_module_glsl(project->json)). */
const struct st_project* sg_game_st_project(sg_game* game);
/* Milliseconds a picture of the program of this name in the last report (frame.c, parts), 0: not in it; and how many reports there were */
float sg_game_part_ms(sg_game* g, const char* name);
uint32_t sg_game_parts_seq(sg_game* g);
/* comp_module.c: how many programs are still to build, and which are being built now; is the one of this scope of the profiler built without optimising? */
uint32_t sg_components_to_build(sg_game* g, char* now, size_t cap);
bool sg_components_plain(sg_game* g, const char* scope);
void sg_game_parts_ask(sg_game* g);      /* measure now, not at the next minute */

/* the scene needn't be drawn: a page covers all of it while the game loads (sg_game_cover_scene) */
bool sg_game_covered(sg_game* g);

/* a first load still creating programs (the passes read it as iLoadDone / iLoadTotal); 0, 0 when it is over */
void sg_game_set_load_progress(sg_game* game, uint32_t done, uint32_t total);
/* the components are not, or not all, there (why: added to sg_game_diagnostics; NULL: they are again) */
void sg_game_set_broken(sg_game* game, const char* why);
/* All modules' GLSL for a project (malloc'd) and the binding table of every pass pipeline (see program.c). */
char*        game_module_glsl(const cJSON* project);
/* What project passes get: game_module_glsl plus every module's glsl_dir(project, project_dir). */
char*        game_module_glsl_ex(const cJSON* project, const char* project_dir);
uint32_t     game_binding_layout(const cJSON* project, sg_binding_layout* out, uint32_t max);
/* The display of the view the game last rendered into (sgpu.h sg_view_set_display; scale 1 and no insets when the host
   never set one): touch controls and UI lay out from it. Never NULL. */
const sg_display_desc* sg_game_display(sg_game* game);
/* Rollback (src/net/rollback_module.c). Valid inside begin_frame: the frame first re-simulates from `tick` (the module
   restored that tick's state) up to the game's current tick, then runs its due ticks. */
void         sg_game_rewind(sg_game* game, uint64_t tick);
/* rollback: like sg_game_rewind, but nothing re-runs: the game goes on from `tick`, however far back or ahead it lies */
void         sg_game_jump(sg_game* game, uint64_t tick);
/* Re-simulate from the game's tick (whose state is in place) up to `until`, at most `limit` ticks this frame (0 = all):
   rollback spreads a long re-simulation over frames instead of one huge command buffer. Valid inside begin_frame. */
void         sg_game_resimulate(sg_game* game, uint64_t until, uint32_t limit);
/* The frame's due (new) ticks, readable and replaceable inside begin_frame (time sync, stalls). */
uint32_t     sg_game_ticks_due(sg_game* game);
void         sg_game_set_ticks_due(sg_game* game, uint32_t ticks);
/* 1 while the ticks being recorded re-simulate ticks that already ran (sgpu.h sg_game_resimulating). */
int          sg_game_resimulating(sg_game* game);
/* The images tick passes bind as sg_keyboard / sg_players (variant 0 frame passes, 1 the first tick of a frame, 2 later
   ticks); rollback writes each tick's rows into 1 and 2 from tick_input. */
sg_image*    sg_game_keyboard_image(sg_game* game, int variant);
sg_image*    sg_game_players_image(sg_game* game, int variant);
/* Physics stats hook. */
void         sg_game_set_body_count(sg_game* game, uint32_t bodies);

#endif
