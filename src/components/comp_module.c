/* comp_module.c — the "components" runtime module: discovers Code/*.glsl component types, compiles one compute pipeline
   per (type, lifecycle event), builds per-type instance buffers from the scene's entities, dispatches the lifecycle
   events (OnStart/OnFixedUpdate before the tick passes, OnUpdate before the frame passes, OnDestroy on removal),
   rebuilds on scene changes, hot-reloads changed files, precompiles for publishing, and exports the schema API. */
#include "comp.h"
#include "comp_cpu.h"
#include "comp_gsharp.h"
#include "game/module.h"
#include "game/touch.h"
#include "shadertoy/project.h"
#include "shadertoy/textures.h"
#include "scene/scene.h"
#include "scene/scene_vg_gpu.h"
#include "physics/physics.h"
#include "audio/audio.h"
#include "particles/particles.h"
#include "sg_engine_shaders.h"
#include "game/sched.h"
#include "net/net.h"
#include "web/web.h"
#include "core/spv_access.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define WIN32_LEAN_AND_MEAN
#include <windows.h>

sg_scene* sg_scene_module_get(sg_game* game);   /* scene_module.c */
sg_physics* sg_physics_module_get(sg_game* game);   /* physics_module.c */
sg_audio* sg_audio_module_get(sg_game* game, int open);   /* audio_module.c */
#ifdef __EMSCRIPTEN__
/* vkweb: shaders here store to readback slots through their addresses, which the web build must be told about */
void vkweb_cmd_wrote(VkCommandBuffer cmd, VkBuffer buf, VkDeviceSize off, VkDeviceSize size);
#define COMP_WROTE(cmd, b) vkweb_cmd_wrote((cmd), (b).buffer, 0, VK_WHOLE_SIZE)
/* WGSL names a storage texture's format in the shader, and the texture table is one array: every image is half float */
#define COMP_IMAGE_FORMAT VK_FORMAT_R16G16B16A16_SFLOAT
#define COMP_STORE_SLOTS 48   /* the slots a web shader can address (spvweb/lower.js) */
#else
#define COMP_WROTE(cmd, b) ((void)0)
#define COMP_IMAGE_FORMAT VK_FORMAT_R32G32B32A32_SFLOAT
#endif

#define COMP_BINDING_TABLE SG_BINDING_MODULES   /* 24 */
#define COMP_LINK_PIPES 7
#define COMP_LINK_RESOLVE 6   /* the traced passes' generic resolve (compiled from the plan's last rendering type) */
#define COMP_SCHED_TEX_FIELDS 16   /* Texture fields per type whose slots the scheduler tracks */

typedef struct comp_rt {
    comp_file   f;
    sg_pipeline pipe[COMP_EV_COUNT];
    bool        has[COMP_EV_COUNT];
    sg_pipeline rpipe[COMP_RPIPES]; /* OnRenderPixel: 0 = the lone type's DIRECT pass (scene opaque pass), 1 = into accumulators;
                                       2 = OnUpAt (compute), 3 = messages (compute), 4 = screen hooks */
    sg_buffer   buf, map;
    sg_buffer   lbuf;              /* [Local] fields (SgCompL_<Type>), never replicated */
    sg_buffer   heads;             /* messages: list head per instance (SG_NONE = empty) */
    sg_buffer   predict_meta;   /* owner prediction: mask words + tolerance table (host visible), built on first restore */
    /* state sync interpolation ([Interpolate] fields, shaders/engine/comp_interp.comp): the last two snapshots of the
       type's records, their mask, and when the last one arrived */
    sg_buffer   interp_prev, interp_last, interp_meta;
    double      interp_t, interp_dt;
    uint32_t    interp_have;       /* snapshots kept (0, 1, 2) */
    uint32_t    count, map_pairs;
    uint32_t    rb_cap;            /* rollback: instance capacity of the type's part of a saved tick (grows, never shrinks) */
    uint32_t*   ents;              /* CPU copy: entity id of each instance (0 = destroy-pending / dead) */
    bool        start_pending, destroy_pending;
    bool        heads_reset;       /* progressive load: the type went live, its message lists hold stale links (messages_apply clears them) */
    /* OnAudio: aux records [2][acap] (oscillators, position; sgpu_audio.glsl SgAudioAux) and the previous block's copy
       of the instance buffer (fields blend from it across the next block) */
    sg_buffer   abuf, aprev;
    uint32_t    acap;
    /* [Kernel] functions (file order of the type's kernel methods) and the [Buffer] blocks (bcap instances of
       f.buffer_size bytes, zeroed; kept across rebuilds while the layout and the instances' places match) */
    sg_pipeline kpipe[COMP_MAX_KERNELS];
    sg_buffer   bbuf;
    uint32_t    bcap;
    /* dispatch scheduling ("dispatch scheduling"): block name hashes, and the texture slots each Texture field holds
       over the instances (tex_dynamic: a program may write one, so its slots are unknown) */
    bool        sh_ui_shared;      /* its code writes into the UI buffer what other screens read, or draws GSX trees */
    bool        sh_emitters;       /* its code changes particle emitters, not only asks for particles */
    uint32_t    sh_buf, sh_lbuf, sh_bfield[COMP_MAX_FIELDS];
    uint32_t    tex_field[COMP_SCHED_TEX_FIELDS], tex_n;
    uint64_t    tex_mask[COMP_SCHED_TEX_FIELDS][COMP_TEX_WORDS];
    bool        tex_dynamic;
    /* a CPU component (comp_cpu.c): the instance records as the CPU code changes them (uploaded to buf every tick and
       frame), each instance's transform in s&box space (position 3, rotation 4, scale 3) with the entity it belongs
       to, and the library's functions (resolved again when the library changes) */
    uint8_t*    cpu_img;
    uint32_t    cpu_count;
    float*      cpu_xf;
    uint32_t*   cpu_xf_ent;
    uint32_t    cpu_xf_count;
    comp_cpu_fn cpu_fn[COMP_EV_COUNT];
    uint64_t    cpu_sig;
    /* a mixed component: the GPU's record read back (a few frames late) for the fields the GPU owns */
    struct { sg_buffer buf; uint64_t value; bool pending; } cpu_rb[3];
} comp_rt;

/* a Texture field's slot on one instance, for the scheduler (more fields than tracked: tex_n grows past the table) */
static void sched_note_slot(comp_rt* rt, const comp_field* fl, uint32_t slot)
{
    uint32_t h = sg_access_hash(fl->name), n = rt->tex_n < COMP_SCHED_TEX_FIELDS ? rt->tex_n : COMP_SCHED_TEX_FIELDS, k = 0;
    while (k < n && rt->tex_field[k] != h) k++;
    if (k == n) {
        rt->tex_n++;   /* past the table: the type's slots count as unknown (sched_prepare) */
        if (k >= COMP_SCHED_TEX_FIELDS) return;
        rt->tex_field[k] = h;
        for (uint32_t w = 0; w < COMP_TEX_WORDS; w++) rt->tex_mask[k][w] = 0;
    }
    if (slot < COMP_MAX_TEXTURES) rt->tex_mask[k][slot >> 6] |= 1ull << (slot & 63);
    else for (uint32_t w = 0; w < COMP_TEX_WORDS; w++) rt->tex_mask[k][w] = ~0ull;
}

typedef struct comp_tex_slot { char key[1100]; sg_image* image; VkSampler sampler; bool owned; } comp_tex_slot;   /* owned: an "image:" texture */

/* per view: ping-pong accumulators when more than one type renders */
typedef struct comp_acc { const void* key; bool used; uint32_t w, h, planes; uint64_t last; sg_buffer buf, args; } comp_acc;

/* per view: the second HDR image the screen hooks ping-pong with */
typedef struct comp_post { const void* key; bool used; uint32_t w, h; uint64_t last; sg_image img; } comp_post;

/* per view: the [Draw(Deferred)] capture attachments (comp.h COMP_BINDING_CAPTURE) */
typedef struct comp_capture { const void* key; bool used; uint32_t w, h; uint64_t last; sg_image img; VkImageView layer[COMP_CAPTURES];
                              sg_buffer tiles; } comp_capture;   /* tiles: COMP_DEFER_TILE mask, one uint per tile */

typedef struct comp_up_slot { sg_buffer buf; uint64_t value; bool pending; } comp_up_slot;

/* [Draw(Field)] mesh hooks: one variant per (type, drawn mesh field); variant v draws the scene's hook lists of v + 1 */
typedef struct comp_variant {
    uint32_t    type;
    int         target_field;      /* -1 = the component's own GameObject */
    int         vm, pm, bm;        /* vertex / pixel / conservative bounds method (-1 = default) */
    bool        two_sided;         /* a hook is [Draw(Field, TwoSided)]: no back-face culling */
    int         trace;             /* the ray scene: 1 = deformed geometry (vertex hook + Trace), 0 = the mesh as authored,
                                      -1 = left out (Trace = false, or a vertex hook without Trace) */
    sg_pipeline claim, fwd, shadow, depth, geometry, debug;
    sg_pipeline fwd_eq;            /* fwd with an EQUAL depth test and no depth write: the variant's virtual draws in opaque
                                      passes whose camera depth holds the final cut (SG_SCENE_RENDER_DEPTH_COMPLETE) */
    sg_pipeline deform;            /* trace == 1: the vertex hook into the ray scene's vertices (comp_mesh_deform_code) */
    sg_pipeline vcache;            /* vertex + bounds hooks: the vertex hook for cached procedural VG tiles (comp_vg_shade_code) */
    bool        deferred;          /* the pixel hook is [Draw(Field, Deferred)]: main camera renders use capture + resolve
                                      (fwd stays for views); see "deferred mesh pixels" */
    sg_pipeline capture, resolve, tiles;   /* tiles: comp_defer_tile_mask_code */
    sg_spirv    debug_vertex;      /* unchanged forward VS, retained only until the debug pipeline is requested */
    char*       debug_source;      /* separate coverage fragment; never compiled while debug is disabled */
    bool        debug_attempted;
} comp_variant;
typedef struct comp_variants { comp_variant v[COMP_MAX_VARIANTS]; uint32_t count; } comp_variants;

static void free_draw_debug_source(comp_variant* v)
{
    sg_spirv_free(&v->debug_vertex);
    free(v->debug_source);
    v->debug_source = NULL;
}

static void destroy_draw_variant(sg_context* ctx, comp_variant* v)
{
    sg_pipeline_destroy(ctx, &v->claim); sg_pipeline_destroy(ctx, &v->fwd); sg_pipeline_destroy(ctx, &v->fwd_eq);
    sg_pipeline_destroy(ctx, &v->shadow); sg_pipeline_destroy(ctx, &v->depth);
    sg_pipeline_destroy(ctx, &v->geometry); sg_pipeline_destroy(ctx, &v->debug);
    sg_pipeline_destroy(ctx, &v->deform); sg_pipeline_destroy(ctx, &v->vcache);
    sg_pipeline_destroy(ctx, &v->capture); sg_pipeline_destroy(ctx, &v->resolve); sg_pipeline_destroy(ctx, &v->tiles);
    free_draw_debug_source(v);
}

/* host-visible slot written/read by the GPU in a recorded frame (value = its timeline value) */
typedef struct comp_io_slot { sg_buffer buf; uint64_t value; bool pending; uint32_t bytes; } comp_io_slot;

/* OnAudio: one rendered block (stereo float, `frames` samples starting at `cursor`) */
#define COMP_AUDIO_SLOTS 8
typedef struct comp_audio_slot { sg_buffer buf; uint64_t value, cursor; uint32_t frames, gen; bool pending; } comp_audio_slot;

typedef struct comp_garbage {sg_buffer buf; sg_pipeline pipe; sg_image img; uint64_t value; bool armed; } comp_garbage;

/* the camera level of the traced passes: groups of the render list sharing one fused pass (plan_fused_groups) */
typedef struct comp_fused_groups {
    sg_pipeline pipe[COMP_FUSED_MAX];   /* the camera level's groups of two or more types (one pass each) */
    uint32_t    first[COMP_FUSED_MAX], n[COMP_FUSED_MAX];
    uint32_t    count;                  /* groups, singles included (pipe empty): they cover the render list in order */
    /* fused screen passes (compile_screen_groups): the compiled screen list and its runs, singles included */
    sg_pipeline spipe[64];
    uint32_t    sfirst[64], sn[64], scount;
    uint32_t    splan[64], splan_n;
} comp_fused_groups;

/* ---- progressive load (comp_pending): the first load's pipelines still being created by the queue's workers after
   load_types returned; each type goes live (its pipelines copied into its comp_rt) once every one of its programs
   exists (pending_poll). */
typedef struct comp_pending {
    sg_pipeline* pipes;              /* [type * COMP_EV_COUNT + ev] (as load_types_ex builds them) */
    sg_pipeline* rpipes;             /* [type * COMP_RPIPES + k] */
    sg_pipeline* kpipes;             /* [type * COMP_MAX_KERNELS + k] */
    sg_pipeline  link[COMP_LINK_PIPES];
    comp_variants draws;             /* the variants' pipelines (their descriptions are already in st->draws) */
    comp_fused_groups groups;        /* the fused screen passes' pipelines */
    uint32_t     count;              /* types */
    bool*        live;               /* per type */
    bool*        failed;             /* per type: a pipeline of it failed, it never goes live (reported once) */
    bool*        left_out;           /* ... because the driver falls over it (fell.c), and the game can do without: a component of this machine alone. Nobody waits for it */
    uint8_t*     refs;               /* [count * count]: type a's code addresses type b (T_Send_* / T_Get_* / T_Find ...): a goes live
                                        only once b is ready too, so a cluster of types that talk to each other goes live together
                                        (a sender never runs before its targets can receive: the synchronous semantics) */
    bool         link_live[COMP_LINK_PIPES];
    bool         spipe_live[64];
    uint32_t     live_count, failed_count;
    double       t0;                 /* load_types' start (the trace's clock) */
    uint32_t     jobs;               /* pipelines queued */
} comp_pending;

/* rollback: per saved tick (ring address), the inbox parity and each type's instance count (comp_rollback_copy) */
typedef struct comp_rb_parity {
    VkDeviceAddress key; uint32_t write_box; uint32_t* counts; uint32_t ncounts;
    uint8_t* cpu; size_t cpu_len, cpu_cap;   /* CPU / mixed components: their CPU records and transforms at that tick */
} comp_rb_parity;

typedef struct comp_state {
    sg_game*      game;
    sg_context*   ctx;
    char          dir[1024];
    char          rel_prefix[256];
    char          cache_dir[1024];
    comp_rt*      types; uint32_t type_count;
    comp_cpu_lib* cpu_lib;       /* the CPU components' library, for the types signed cpu_sig (0 = not loaded) */
    uint64_t      cpu_sig;
    comp_cpu_lib* cpu_next;      /* the library a reload built for its types before they were swapped in (cpu_prebuild) */
    uint64_t      cpu_next_sig;
    bool          cpu_failed;    /* that signature didn't build: said once */
    double        cpu_frame_time;
    uint32_t*     order;             /* execution order (by //@ order, then name) */
    sg_buffer     table;
    sg_buffer     frame_user;     /* GPU#'s frame invariants: written by the Prelude kernels, read by graphics programs from
                                     the scene's frame uniform buffer (sg_scene_set_frame_user), SG_FRAME_BASE_T per type */
    uint32_t      scene_gen;
    bool          bootstrap_closed;    /* initial-value overrides are allowed only before the first game frame */
    char          editor_preview[2048]; /* comma-delimited explicit visual callback allowlist */
    double        poll_acc;
    uint64_t      source_stamp;
    bool          source_stamp_valid;
    struct reload_job* reload;       /* a hot reload compiling on its own thread (non-blocking reload) */
    bool          hold, swap, take;  /* sg_code_hold: a finished one waits for sg_code_swap; sg_code_take: look at the files now */
    int32_t       code_state;        /* SG_CODE_* of the last change */
    char*         code_error;        /* what was wrong with it */
    comp_pending* pending;           /* a progressive first load still creating pipelines (types go live as they finish) */
    bool          first_load;        /* comp_start's load_types (the one that may be progressive) */
    bool          lazy_pending;      /* a type left uncompiled (comp_file.lazy_skip) has instances now: reload with it */
    bool          need_g, need_ray;  /* what the loaded files need from the scene (a reload with other needs blocks) */
    comp_garbage* garbage; uint32_t garbage_count, garbage_cap;
    sg_pipeline   merge;             /* owner-prediction snapshot merge (shaders/engine/comp_merge.comp) */
    sg_pipeline   interp;            /* state sync interpolation (shaders/engine/comp_interp.comp) */
    /* Texture / DataTexture properties: one array of COMP_MAX_TEXTURES combined image samplers (set 1), append-only
       slots (instances store the slot), each distinct (file, kind, filter, wrap) loaded once */
    st_texture_cache      tex_cache;
    comp_tex_slot         tex[COMP_MAX_TEXTURES];
    uint32_t              tex_count;
    VkDescriptorSetLayout tex_layout;
    VkDescriptorPool      tex_pool;
    VkDescriptorSet       tex_set;
#ifdef __EMSCRIPTEN__
    sg_image              store_more[COMP_STORE_SLOTS - 1];   /* WebGPU: no texture twice among one group's writable bindings */
#endif
    sg_image              store_dummy;   /* binding 1's stand-in in the slots that aren't "image:" textures */
    char                  root_dir[1024];    /* scene-only editor games: the project folder (Code/'s parent) ... */
    char                  asset_dir[1024];   /* ... and its assets folder, which texture paths resolve against */
    /* OnRenderPixel (scene render hook) */
    bool          hooked;
    double        edit_poll;
    /* Surface Up (sg_game_query_up): the editor camera's position, answered by the OnUpAt programs in the next render;
       results land in host-visible slots read back a few frames later */
    float         up_pos[3];
    uint32_t      up_flags;
    bool          up_requested;
    comp_up_slot  up_slots[4];
    uint32_t      up_next;
    float         up_result[3];
    bool          up_valid;
    sg_buffer     render_ubo;
    sg_bind       render_binds[SG_BINDING_MAX + 4];
    uint32_t      render_nb;
    sg_bind       view_binds[SG_BINDING_MAX + 6];   /* AfterOpaque kernels: render_binds + the sun shadow map */
    uint32_t      view_nb;
    bool          render_active;
    bool          opaque_depth;      /* a traced type reads this camera's opaque mesh depth */
    uint64_t      render_acc;        /* this render's accumulator buffer (0 = DIRECT) */
    uint32_t      render_mode;
    comp_acc      accs[4];           /* per view */
    uint64_t      acc_clock;
    /* [Message] / [Rpc] (comp_codegen.c "messages", sgpu_components.glsl): two inboxes swapped every tick, the link
       program, the outgoing RPC ring and the CPU queues the net module drains / fills */
    bool          msg_on;            /* some type has message functions */
    comp_fused_groups fgroups;       /* the camera level's fused groups (link_pipe[4] draws the continuation levels) */
    sg_pipeline   link_pipe[COMP_LINK_PIPES];   /* [0] message link, [1] collide, [2] draw gate args, [3] kernel Count args,
                                                   [4] the fused traced pass (comp_render_fused_code), [5] the trace bounds tiles */
    sg_buffer     kernel_args;       /* one GPU-written indirect dispatch record, reused after its indirect read */
    bool          kernel_indirect_off; /* SGPU_KERNEL_INDIRECT=0: original fixed dispatch, for A/B measurements */
    sg_buffer     inbox[2];
    uint32_t      write_box;         /* inbox being written; the other one is applied at the next tick */
    sg_buffer     rpc_ring;
    comp_io_slot  rb[4];             /* frame readbacks: both inbox headers + the RPC ring */
    uint32_t      rb_next;
    comp_io_slot  net_slots[4];      /* RPC records received over the net, uploaded for one tick */
    uint32_t      net_next;
    uint8_t*      net_in;  uint32_t net_in_count, net_in_cap;     /* received, not yet uploaded */
    uint8_t*      net_out; uint32_t net_out_count, net_out_cap;   /* produced by the GPU, not yet shipped */
    uint32_t      net_arrivals;
    uint32_t      lost_reported;
    comp_variants draws;             /* [Draw(Field)] mesh hooks */
    comp_post     posts[4];          /* [Draw(AfterLighting)] screen hooks, per view */
    comp_capture  captures[4];       /* [Draw(Deferred)] capture attachments, per view */
    bool          defer_skip;        /* the main opaque pass: deferred variants draw in render_draw_deferred instead */
    uint64_t      post_clock;
    bool          binds_ready;       /* render_binds built for the render in progress */
    bool          gbuffer;           /* the programs were compiled for the scene's G-buffer mode */
    /* ray scene: [Draw(Trace)] variants' deformed instances. The claims are read back now and then (which slot each
       variant draws, with which component instance); records (uvec4 slot, instance, vertices, first vertex) per variant
       in variant order; the deform programs write every record's vertices every ray_every renders, then the scene
       refits their BLASes (scene.h sg_scene_ray_set_deformed) */
    comp_io_slot  ray_rb;
    bool          prepass_skip_virtual; /* render_draw_prepass on a seeded camera depth */
    bool          prepass_vg_only;   /* render_draw_prepass: the overflow redraw (virtual geometry only) */
    bool          depth_complete;    /* the opaque pass: virtual draws use fwd_eq (SG_SCENE_RENDER_DEPTH_COMPLETE) */
    bool          ray_dirty;         /* instances changed: read the claims again */
    uint32_t      ray_renders;       /* renders seen (cadence) */
    uint32_t      ray_every;         /* SGPU_RAY_DEFORM_EVERY, default 2 */
    uint32_t*     ray_recs; uint32_t ray_rec_count;      /* COMP_RAY_RECORD_WORDS each */
    uint32_t      ray_first[COMP_MAX_VARIANTS], ray_count[COMP_MAX_VARIANTS], ray_maxv[COMP_MAX_VARIANTS];
    sg_buffer     ray_vbuf, ray_rbuf;   /* deformed vertices (BUILD_INPUT), records (host visible) */
    void*         phys_hooked;       /* the sg_physics whose substep hook is ours (physics is created lazily) */
    void*         ev_phys;           /* the sg_physics whose contact events we turned on (OnCollisionStart/Stop, sgContact*) */
    uint64_t      ev_seen;           /* its event steps already delivered by the collide program */
    /* OnAudio (audio_render / audio_collect): blocks of samples rendered each frame into host-visible slots, pushed in
       order to the audio module's component stream once their frame finished */
    comp_audio_slot aslots[COMP_AUDIO_SLOTS];
    uint32_t      aslot_next;        /* next slot to render into */
    uint32_t      aslot_push;        /* next slot to push (blocks are pushed strictly in cursor order) */
    uint64_t      acursor;           /* absolute sample index of the next block */
    uint32_t      aside;             /* aux / listener half the next block reads */
    bool          ablend;            /* the previous block's aux / prev copies are valid */
    uint32_t      agen;              /* bumped by reset: older blocks are dropped */
    sg_buffer     aglob;             /* listener records [2] */
    double        adt;               /* smoothed frame time (render-ahead target) */
    /* draw gate (types with screen / traced draws): GPU words + indirect draw records (comp_codegen.c comp_gate_args_code),
       written every play frame before rendering; the copy pipeline ends a gated screen chain in the HDR image */
    sg_buffer     gate;
    bool          gate_on;           /* the records are this frame's (play mode): screen / traced passes draw indirect */
    bool          bounds_logged;     /* "trace bounds on" logged for this type set */
    /* trace bounds issued by this render's prepare (trace_bounds_issue) for render_prepare_lit: the render, its
       accumulator, the render list's length and each type's camera level push pad */
    bool          bounds_on;
    const void*   bounds_key;
    const void*   bounds_acc;
    uint32_t      bounds_n, bounds_pads[64];
    uint32_t      gate_screens, gate_traced;   /* the lists the records were made for */
    sg_pipeline   copy_pipe;
    bool          gate_off;          /* SGPU_DRAW_GATE=0 (read once): every pass draws, for A/B measurements */
    /* dispatch scheduling: the batch recorder, and the message blocks' name hashes (refreshed after a rebuild) */
    sg_sched*     sched;
    bool          sched_dirty;
    uint32_t      sh_msg[3];
    uint32_t*     sh_own;            /* every name hash that is a component's block, open addressing (0 = free); NULL: walk the types */
    uint32_t      sh_own_mask;
    bool          sh_own_zero;       /* 0 itself is one of them */
    const struct comp_rt* sh_own_types;   /* the types it was made from */
    uint32_t      sh_own_count;
    uint32_t      sh_instances, sh_slot, sh_frame_user;
    bool          sched_own;         /* whose bones and whose record is told apart. Only in a picture's batch, never in a tick's:
                                        two machines have to come out of a tick the same, and a rollback runs it again */
    uint32_t      sh_flags;
    bool          sched_adds;        /* this batch is a picture's: what only adds to a list doesn't wait (SGPU_SCHED_ADDS=0: it does).
                                        Never in a tick's: what a tick emits keeps its order, the same on every machine */
    bool          sched_rpcs;        /* some type has an [Rpc] */
    uint32_t      sched_type;        /* resolving an event: its type's index + 1 (0 = none), for what it reaches of its own GameObjects */
    uint32_t      sched_window;      /* resolving a Prelude kernel: its type's frame invariants window + 1 (0 = none) */   /* "sg_instances" (the scene's per-entity records), "_sgSlot" */
    uint8_t*      share;             /* [type][type]: the two types have an instance on one GameObject */
    uint32_t      share_n;
    uint32_t      canon[64];         /* this batch: binding -> the first binding of the same buffer (+1, 0 = unbound) */
    /* sg_game_anim_debug_request / _poll: one copy in flight on its own command buffer, never waited for. The buffer
       holds the debug record (ANIM_DBG_WORDS words), the instance row (64 B), then the model-space joints (64 B each) */
    struct comp_save* save;            /* sg_game_save_enable: the game kept over restarts (the one of saves[] that is being worked on) */
    bool          save_shut;           /* another running game has these files */
    struct comp_save* saves[1 + 4];    /* [0] the run, then the player's own files ("own") */
    sg_buffer       adbg_buf;
    VkCommandBuffer adbg_cmd;
    uint64_t        adbg_value;
    uint32_t        adbg_entity, adbg_joints, adbg_type;
    bool            adbg_pending, adbg_cpu, adbg_words;
    /* sg_game_component_values_request / _poll (engine2): one entity's instance records (and [Local] records) copied on
       their own command buffer; vals_rec[i] says which type / instance each copied record is */
    sg_buffer       vals_buf;
    VkCommandBuffer vals_cmd;
    uint64_t        vals_value;
    uint32_t        vals_entity, vals_count;
    bool            vals_pending;
    struct { uint32_t type, inst, offset, loffset; uint64_t layout; } vals_rec[64];
    /* run-time clones (engine2): a rebuild that only adds clones keeps the other instances' [Property] values (the
       document did not change: their values may be the game's own) */
    uint32_t        doc_gen;
    bool            keep_props;
    /* rollback: the inbox parity of each saved tick, keyed by its ring address (comp_rollback_save) */
    struct comp_rb_parity* rb_parity;
    sg_pipeline     rb_copy;           /* shaders/engine/net_copy.comp: an inbox's used records only */
    uint32_t        rb_parity_n, rb_parity_cap;
} comp_state;

#define COMP_GATE_BYTES        4096u
#define COMP_GATE_SCREEN(k, s) ((VkDeviceSize)(128u + 8u * (k) + 4u * (s)) * 4u)   /* s = 0 into the second image, 1 back */
#define COMP_GATE_COPY         ((VkDeviceSize)640u * 4u)
#define COMP_GATE_TRACED(k)    ((VkDeviceSize)(644u + 4u * (k)) * 4u)

/* header (count, dropped, lost, scratch used), records, next pointers (inbox + net records), sort scratch */
#define COMP_INBOX_BYTES ((VkDeviceSize)16 + (VkDeviceSize)COMP_MSG_CAPACITY * COMP_MSG_BYTES + (VkDeviceSize)6 * COMP_MSG_CAPACITY * 4)
#define COMP_RING_BYTES  ((VkDeviceSize)16 + (VkDeviceSize)COMP_RPC_CAPACITY * COMP_MSG_BYTES)

/* ------------------------------------------------------------------ helpers */

static const cJSON* jget(const cJSON* o, const char* k) { return o ? cJSON_GetObjectItemCaseSensitive(o, k) : NULL; }

static void retire(comp_state* st, sg_buffer* b, sg_pipeline* p)
{
    if ((!b || !b->buffer) && (!p || !p->pipeline)) return;
    if (st->garbage_count == st->garbage_cap) {
        uint32_t cap = st->garbage_cap ? st->garbage_cap * 2 : 16;
        comp_garbage* g = realloc(st->garbage, cap * sizeof *g);
        if (!g) { vkDeviceWaitIdle(st->ctx->device); if (b) sg_buffer_destroy(st->ctx, b); if (p) sg_pipeline_destroy(st->ctx, p); return; }
        st->garbage = g;
        st->garbage_cap = cap;
    }
    comp_garbage g = { 0 };
    if (b) { g.buf = *b; memset(b, 0, sizeof *b); }
    if (p) { g.pipe = *p; memset(p, 0, sizeof *p); }
    st->garbage[st->garbage_count++] = g;
}

static void collect(comp_state* st, bool force)
{
    if (force && st->garbage_count) vkDeviceWaitIdle(st->ctx->device);
    uint64_t last = sg_timeline_last_submitted(st->ctx);
    uint32_t n = 0;
    for (uint32_t i = 0; i < st->garbage_count; i++) {
        comp_garbage* g = &st->garbage[i];
        /* Three steps. A retire can come before this collect inside one frame's recording (reset runs before
           begin_frame), and that frame's command buffer, which may still reference the object, isn't submitted yet: so the
           first collect only notes the object, the next one (a frame later) stamps it with the latest submission, and it
           dies once that has finished. (Destroying it a frame early lost the device on Metal.) */
        if (!force && !g->armed) { g->armed = true; g->value = 0; st->garbage[n++] = *g; continue; }
        if (!force && !g->value) { g->value = last ? last : 1; st->garbage[n++] = *g; continue; }
        if (force || sg_timeline_reached(st->ctx, g->value)) { sg_buffer_destroy(st->ctx, &g->buf); sg_pipeline_destroy(st->ctx, &g->pipe); sg_image_destroy(st->ctx, &g->img); }
        else st->garbage[n++] = *g;
    }
    st->garbage_count = n;
}

static void components_dir(const cJSON* project, const char* project_dir, char* dir, size_t cap, char* rel, size_t rcap, bool* explicit_key)
{
    const cJSON* sg = jget(project, "sgpu");
    const cJSON* c = jget(sg, "components");
    const char* sub = "Code";
    *explicit_key = false;
    if (cJSON_IsString(c) && c->valuestring[0]) { sub = c->valuestring; *explicit_key = true; }
    else if (cJSON_IsObject(c)) { const cJSON* d = jget(c, "dir"); if (cJSON_IsString(d)) sub = d->valuestring; *explicit_key = true; }
    bool abs = sub[0] == '/' || sub[0] == '\\' || (sub[0] && sub[1] == ':');
    if (abs) snprintf(dir, cap, "%s", sub); else snprintf(dir, cap, "%s/%s", project_dir, sub);
    snprintf(rel, rcap, "%s/", abs ? "" : sub);
    if (abs) rel[0] = 0;
}

static comp_rt* g_sort_types;
static int cmp_order(const void* a, const void* b)
{
    const comp_rt* x = &g_sort_types[*(const uint32_t*)a];
    const comp_rt* y = &g_sort_types[*(const uint32_t*)b];
    if (x->f.order != y->f.order) return x->f.order < y->f.order ? -1 : 1;
    return strcmp(x->f.name, y->f.name);
}

/* ------------------------------------------------------------------ compiling */

/* Keep driver pipeline timings separate from GLSL cache lookup/compilation. A stage trace alone cannot distinguish
   the opaque and accumulator variants, or a mesh's forward and shadow pipelines. Disabled in normal launches. */
static double pipeline_trace_begin(const char* name, const char* variant)
{
    const char* trace = getenv("SGPU_COMPILE_TRACE");
    if (!trace || trace[0] != '1') return -1.0;
    fprintf(stderr, "[pipeline] begin %s (%s)\n", name, variant);
    fflush(stderr);
    return sg_time_seconds();
}

static void pipeline_trace_end(double start, const char* name, const char* variant, sg_result result)
{
    if (start < 0.0) return;
    double elapsed_ms = (sg_time_seconds() - start) * 1000.0;
    fprintf(stderr, "[pipeline] %s %s (%s) in %.3f ms\n", result == SG_OK ? "complete" : "failed", name, variant, elapsed_ms);
    fflush(stderr);
}

/* ---- deferred, parallel pipeline creation
 * While compile_programs runs, pipeline creations are queued (deep copies of their SPIR-V, bindings and state) and
 * created by a bounded pool of threads that starts with the first job: the driver compiles pipelines while the walk
 * is still generating and compiling the GLSL of later programs, the largest queued module first. The flush closes
 * the queue, helps with what is left and waits. Driver compilation of independent pipelines is the dominant
 * cold-start cost and the core's pipeline/cache code is thread-safe (program.c already compiles in parallel). The
 * created pipelines are byte-for-byte the same objects as before; only their creation overlaps. The output pointer
 * of every job must stay valid until the flush. SGPU_PIPELINE_JOBS=1 restores sequential creation. */
typedef struct pipe_job {
    bool             graphics;
    sg_spirv         vs, fs;          /* compute: vs = the shader */
    bool             has_fs;
    sg_binding_layout bindings[SG_BINDING_MAX];
    uint32_t         nb, push_bytes;
    VkDescriptorSetLayout set1, set2;
    sg_graphics_desc desc;            /* graphics: pointers re-targeted at this job's copies */
    sg_pipeline*     out;
    char             name[192], variant[32];
    sg_result        result;
    char             error[512];
    int32_t          group;           /* the type whose program this is (-1 = shared: link programs, fused passes) */
    bool             done;            /* ran (result valid); set under the queue's lock */
    bool             left_out;        /* the driver falls over it (fell.c) */
    bool             quick;           /* it was built without the driver's optimising */
    bool             begun;           /* a worker has it (under the queue's lock) */
    bool             own;             /* g_pipe_own */
} pipe_job;
#define PIPE_TOLD_BYTES (48u * 1024u)      /* a program this large stands in the log, begun and made: a driver that falls over one leaves no other trace */

/* the group of the jobs this thread queues next (compile_programs sets it per type; -1 = shared) */
static _Thread_local int32_t g_pipe_group = -1;
static _Thread_local bool g_pipe_own;      /* ... and that type is this machine's alone (NetMode.Local) */
/* a progressive load: a module this large (SPIR-V bytes, or a pending module's GLSL length) is a giant the driver
   takes tens of seconds on (the ragdoll brain's kernels are 0.8-1.4 MB; ordinary programs 10-150 KB) */
#define PIPE_GIANT_BYTES (256u * 1024u)

/* set 2 of the compute pipelines this thread is creating (AfterOpaque kernels); per thread: a background reload
   compiles while the render thread creates its own pipelines directly */
static _Thread_local VkDescriptorSetLayout g_compute_set2;

typedef struct pipe_queue {
    bool          active;
    DWORD         owner;              /* the thread whose compile_programs queues (another one creates directly) */
    sg_context*   ctx;
    SRWLOCK       lock;
    CONDITION_VARIABLE cv;
    pipe_job**    pending;            /* committed, not started */
    uint32_t      pending_count, pending_cap;
    pipe_job**    all;                /* every committed job of this batch (results, freeing) */
    uint32_t      count, cap;
    HANDLE        threads[64];
    uint32_t      threads_n, idle;
    bool          closing;
    /* a progressive load (pipe_queue_detach): the walk returned without waiting; the workers go on, the smallest ready
       job first (cheap types go live first), and pending_poll copies finished pipelines out until all are done */
    bool          detached;
    bool          progressive;        /* the pick order of this batch */
    volatile double hold;             /* tests: no program before this many seconds (SGPU_PROGRESSIVE_HOLD_MS: a slow driver) */
    double        t0;
} pipe_queue;

static pipe_queue g_pipe_queue = { .lock = SRWLOCK_INIT, .cv = CONDITION_VARIABLE_INIT };

static bool spirv_copy(sg_spirv* dst, const sg_spirv* src)
{
    dst->words = NULL; dst->bytes = 0;
    if (!src || !src->words) return true;
    dst->words = malloc(src->bytes);
    if (!dst->words) return false;
    memcpy(dst->words, src->words, src->bytes);
    dst->bytes = src->bytes;
    return true;
}

/* a new job for the caller to fill, then pipe_job_commit (or free) */
static pipe_job* pipe_job_push(void) { return calloc(1, sizeof(pipe_job)); }

static void pipe_job_free(pipe_job* j)
{
    if (!j) return;
    sg_spirv_free(&j->vs); sg_spirv_free(&j->fs);
    free(j);
}

static bool grow_jobs(pipe_job*** arr, uint32_t count, uint32_t* cap)
{
    if (count < *cap) return true;
    uint32_t n = *cap ? *cap * 2 : 64;
    pipe_job** a = realloc(*arr, (size_t)n * sizeof *a);
    if (!a) return false;
    *arr = a; *cap = n;
    return true;
}

static DWORD WINAPI pipe_worker(void* arg);
static uint32_t pipe_worker_count(void);

/* for crumbs.c: the name a lost card is asked for */
static void name_crumb(const sg_pipeline* p, const char* name, const char* variant)
{
    char s[256];
    snprintf(s, sizeof s, "%s (%s)", name, variant);
    if (p && p->pipeline) sg_crumb_name(p->pipeline, s);
}

static size_t pipe_job_cost(const pipe_job* j);
static void pipe_job_run(sg_context* ctx, pipe_job* j)
{
    double start = pipeline_trace_begin(j->name, j->variant);
    const double begun = sg_time_seconds();
    const bool told = start < 0.0 && g_pipe_queue.progressive && pipe_job_cost(j) >= PIPE_TOLD_BYTES;
    if (told) sg_log(ctx, SG_LOG_INFO, "building %s (%s)", j->name, j->variant);
    sg_fell_name(j->name, j->variant);
    sg_fell_own(j->own);
    sg_fell_note_quick(false);
    sg_pipeline_dump_label(j->name, j->variant);   /* worker threads: the label is per thread */
    if (j->graphics) {
        j->desc.vs = &j->vs;
        j->desc.fs = j->has_fs ? &j->fs : NULL;
        j->desc.bindings = j->bindings;
        j->result = sg_graphics_pipeline_create(ctx, &j->desc, j->out);
    } else {
        j->result = sg_compute_pipeline_create_sets(ctx, &j->vs, "main", j->bindings, j->nb, j->push_bytes, j->set1, j->set2, j->out);
    }
    if (j->result) snprintf(j->error, sizeof j->error, "%s", sg_last_error()); else name_crumb(j->out, j->name, j->variant);
    j->left_out = j->result && sg_fell_left_out();
    j->quick = !j->result && !j->graphics && sg_fell_was_quick();
    sg_fell_name("", "");
    sg_fell_own(false);
    pipeline_trace_end(start, j->name, j->variant, j->result);
    if (told && !j->result) sg_log(ctx, SG_LOG_INFO, "built %s (%s) in %.1f s", j->name, j->variant, sg_time_seconds() - begun);
}

/* module size (a pending module: its GLSL length) for the largest-first order */
static size_t pipe_job_cost(const pipe_job* j) { return sg_spirv_cost(&j->vs) + sg_spirv_cost(&j->fs); }
static bool pipe_job_ready(const pipe_job* j) { return sg_spirv_ready(&j->vs) && sg_spirv_ready(&j->fs); }

/* runs queued jobs, the largest module first (the longest compiles start first); returns once the queue is closed
   and empty */
static DWORD WINAPI pipe_worker(void* arg)
{
    pipe_queue* q = arg;
    /* a progressive load: the game runs meanwhile (its first frame compiles the physics world's kernels on the main
       thread), so the background creations yield the CPU to it */
    if (q->progressive) SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_BELOW_NORMAL);
    AcquireSRWLockExclusive(&q->lock);
    for (;;) {
        while (!q->pending_count && !q->closing) {
            q->idle++;
            SleepConditionVariableSRW(&q->cv, &q->lock, INFINITE, 0);
            q->idle--;
        }
        if (!q->pending_count) break;
        uint32_t best = UINT32_MAX;
        if (q->progressive) {
            /* a progressive load: the smallest job first, ready or not (resolving a small pending module is milliseconds
               of glslang; a giant that is ready would hold this worker for a minute), so the cheap types go live while
               the giant kernels compile; and no giant before the walk has committed everything (the walk is a second,
               a giant a minute: a giant taken now would delay the small programs the walk has yet to queue) */
            for (uint32_t i = 0; i < q->pending_count; i++)
                if (best == UINT32_MAX || pipe_job_cost(q->pending[i]) < pipe_job_cost(q->pending[best])) best = i;
            if (!q->closing && pipe_job_cost(q->pending[best]) >= PIPE_GIANT_BYTES) {
                SleepConditionVariableSRW(&q->cv, &q->lock, 50, 0);
                continue;
            }
        } else {
            /* the largest job whose modules are compiled; only when none is, the largest (its resolve waits or compiles) */
            for (uint32_t i = 0; i < q->pending_count; i++)
                if (pipe_job_ready(q->pending[i]) && (best == UINT32_MAX || pipe_job_cost(q->pending[i]) > pipe_job_cost(q->pending[best]))) best = i;
            if (best == UINT32_MAX) {
                best = 0;
                for (uint32_t i = 1; i < q->pending_count; i++) if (pipe_job_cost(q->pending[i]) > pipe_job_cost(q->pending[best])) best = i;
            }
        }
        pipe_job* j = q->pending[best];
        q->pending[best] = q->pending[--q->pending_count];
        j->begun = true;
        ReleaseSRWLockExclusive(&q->lock);
        while (q->progressive && sg_time_seconds() - q->t0 < q->hold) Sleep(10);
        pipe_job_run(q->ctx, j);
        AcquireSRWLockExclusive(&q->lock);
        j->done = true;
    }
    ReleaseSRWLockExclusive(&q->lock);
    return 0;
}

/* hands a filled job to the workers (starting one when none is idle); false: not queued, the caller still owns it */
static bool pipe_job_commit(pipe_job* j)
{
    pipe_queue* q = &g_pipe_queue;
    AcquireSRWLockExclusive(&q->lock);
    bool ok = grow_jobs(&q->all, q->count, &q->cap) && grow_jobs(&q->pending, q->pending_count, &q->pending_cap);
    if (ok) {
        if (!q->count) q->t0 = sg_time_seconds();
        j->group = g_pipe_group;
        j->own = g_pipe_own && g_pipe_group >= 0;
        q->all[q->count++] = j;
        q->pending[q->pending_count++] = j;
        if (q->idle < q->pending_count && q->threads_n < pipe_worker_count() && q->threads_n < 64) {
            HANDLE th = CreateThread(NULL, 8u << 20, pipe_worker, q, 0, NULL);
            if (th) q->threads[q->threads_n++] = th;
        }
    }
    ReleaseSRWLockExclusive(&q->lock);
    if (ok) WakeConditionVariable(&q->cv);
    return ok;
}

static uint32_t pipe_worker_count(void)
{
    const char* env = getenv("SGPU_PIPELINE_JOBS");
    if (env && env[0]) { int n = atoi(env); return n < 1 ? 1u : n > 64 ? 64u : (uint32_t)n; }
    SYSTEM_INFO info;
    GetSystemInfo(&info);
    uint32_t n = info.dwNumberOfProcessors > 1 ? info.dwNumberOfProcessors - 1 : 1;
    if (sg_fell_any() && n > 4) n = 4;      /* (this driver has fallen before: in case it is its own threads it falls over) */
    return n > 12 ? 12 : n;
}

static void pipe_queue_begin(sg_context* ctx, bool progressive)
{
    const char* env = getenv("SGPU_PIPELINE_JOBS");
    /* a detached batch still running (another game's progressive load): this walk creates its pipelines directly */
    if (g_pipe_queue.detached) { g_pipe_queue.active = false; return; }
    g_pipe_queue.active = ctx && !(env && atoi(env) == 1);
    g_pipe_queue.owner = GetCurrentThreadId();
    g_pipe_queue.ctx = ctx;
    g_pipe_queue.count = 0;
    g_pipe_queue.pending_count = 0;
    g_pipe_queue.closing = false;
    g_pipe_queue.progressive = progressive;
    const char* hold = getenv("SGPU_PROGRESSIVE_HOLD_MS");
    g_pipe_queue.hold = progressive && hold ? atof(hold) / 1000.0 : 0;
}

/* Closes the queue without waiting: the workers go on creating the queued pipelines (pipe_queue_detached_poll reads
   their results), and this thread's later creations are direct (active = false). */
static void pipe_queue_detach(void)
{
    pipe_queue* q = &g_pipe_queue;
    AcquireSRWLockExclusive(&q->lock);
    q->closing = true;
    q->detached = q->count > 0;
    q->active = false;
    ReleaseSRWLockExclusive(&q->lock);
    WakeAllConditionVariable(&q->cv);
    if (!q->detached) q->ctx = NULL;
}

/* A detached batch: calls fn(job, user) for every job under the lock (done ones hold a valid result and output);
   returns the number still running or queued. */
static uint32_t pipe_queue_detached_poll(void (*fn)(const pipe_job* j, void* user), void* user)
{
    pipe_queue* q = &g_pipe_queue;
    if (!q->detached) return 0;
    AcquireSRWLockExclusive(&q->lock);
    uint32_t left = 0;
    for (uint32_t i = 0; i < q->count; i++) {
        if (!q->all[i]->done) left++;
        else if (fn) fn(q->all[i], user);
    }
    ReleaseSRWLockExclusive(&q->lock);
    return left;
}

/* Ends a detached batch: waits for the workers (every job is done after it) and frees the jobs. */
static void pipe_queue_detached_finish(void)
{
    pipe_queue* q = &g_pipe_queue;
    if (!q->detached) return;
    q->hold = 0;
    for (uint32_t i = 0; i < q->threads_n; i++) { WaitForSingleObject(q->threads[i], INFINITE); CloseHandle(q->threads[i]); }
    q->threads_n = 0;
    const char* trace = getenv("SGPU_COMPILE_TRACE");
    if (trace && trace[0] == '1') {
        fprintf(stderr, "[pipeline] created %u pipelines in the background in %.3f s\n", q->count, sg_time_seconds() - q->t0);
        fflush(stderr);
    }
    for (uint32_t i = 0; i < q->count; i++) pipe_job_free(q->all[i]);
    q->count = 0;
    q->closing = false;
    q->detached = false;
    q->ctx = NULL;
}

/* Create every queued pipeline. Failures are appended to diag and returned (first failure wins). */
static sg_result pipe_queue_flush(sg_str* diag)
{
    pipe_queue* q = &g_pipe_queue;
    if (!q->count) return SG_OK;
    const double t_flush = sg_time_seconds();
    AcquireSRWLockExclusive(&q->lock);
    q->closing = true;
    uint32_t left = q->pending_count, workers = q->threads_n + 1;
    ReleaseSRWLockExclusive(&q->lock);
    WakeAllConditionVariable(&q->cv);
    pipe_worker(q);   /* this thread helps with what is left */
    for (uint32_t i = 0; i < q->threads_n; i++) { WaitForSingleObject(q->threads[i], INFINITE); CloseHandle(q->threads[i]); }
    q->threads_n = 0;
    q->closing = false;
    sg_result result = SG_OK;
    for (uint32_t i = 0; i < q->count; i++) {
        pipe_job* j = q->all[i];
        if (j->result) {
            if (diag) sg_str_appendf(diag, "components:0: error: %s (%s) pipeline: %s\n", j->name, j->variant, j->error);
            if (result == SG_OK) result = j->result;
        }
        pipe_job_free(j);
    }
    const char* trace = getenv("SGPU_COMPILE_TRACE");
    if (trace && trace[0] == '1') {
        const double now = sg_time_seconds();
        fprintf(stderr, "[pipeline] created %u pipelines with %u threads in %.3f s (%u left at the flush, which waited %.3f s)\n",
                q->count, workers, now - q->t0, left, now - t_flush);
        fflush(stderr);
    }
    q->count = 0;
    return result;
}

static void pipe_queue_end(void)
{
    g_pipe_queue.active = false;
    if (!g_pipe_queue.detached) g_pipe_queue.ctx = NULL;   /* (a detached batch's workers still use it) */
}

/* this thread's last compile_programs detached its batch (a progressive load) */
static _Thread_local bool g_compile_detached;

static sg_result traced_compute_pipeline_create(sg_context* ctx, const sg_spirv* spv,
                                                const sg_binding_layout* bindings, uint32_t nb, uint32_t push_bytes,
                                                VkDescriptorSetLayout set1, sg_pipeline* out, const char* name)
{
    if (g_pipe_queue.active && ctx == g_pipe_queue.ctx && GetCurrentThreadId() == g_pipe_queue.owner && nb <= SG_BINDING_MAX) {
        pipe_job* j = pipe_job_push();
        if (j && spirv_copy(&j->vs, spv)) {
            if (nb) memcpy(j->bindings, bindings, nb * sizeof *bindings);
            j->nb = nb; j->push_bytes = push_bytes; j->set1 = set1; j->set2 = g_compute_set2; j->out = out;
            snprintf(j->name, sizeof j->name, "%s", name);
            snprintf(j->variant, sizeof j->variant, "compute");
            if (pipe_job_commit(j)) return SG_OK;
        }
        pipe_job_free(j);
    }
    double start = pipeline_trace_begin(name, "compute");
    sg_pipeline_dump_label(name, "compute");
    sg_result result = sg_compute_pipeline_create_sets(ctx, spv, "main", bindings, nb, push_bytes, set1, g_compute_set2, out);
    pipeline_trace_end(start, name, "compute", result);
    if (!result) name_crumb(out, name, "compute");
    return result;
}

static sg_result traced_graphics_pipeline_create(sg_context* ctx, const sg_graphics_desc* desc, sg_pipeline* out,
                                                 const char* name, const char* variant)
{
    if (g_pipe_queue.active && ctx == g_pipe_queue.ctx && GetCurrentThreadId() == g_pipe_queue.owner && desc->binding_count <= SG_BINDING_MAX) {
        pipe_job* j = pipe_job_push();
        if (j && spirv_copy(&j->vs, desc->vs) && spirv_copy(&j->fs, desc->fs)) {
            j->graphics = true;
            j->has_fs = desc->fs != NULL;
            j->desc = *desc;
            if (desc->binding_count) memcpy(j->bindings, desc->bindings, desc->binding_count * sizeof *desc->bindings);
            j->out = out;
            snprintf(j->name, sizeof j->name, "%s", name);
            snprintf(j->variant, sizeof j->variant, "%s", variant);
            if (pipe_job_commit(j)) return SG_OK;
        }
        pipe_job_free(j);
    }
    double start = pipeline_trace_begin(name, variant);
    sg_pipeline_dump_label(name, variant);
    sg_result result = sg_graphics_pipeline_create(ctx, desc, out);
    pipeline_trace_end(start, name, variant, result);
    if (!result) name_crumb(out, name, variant);
    return result;
}

/* glslang output of one program into diag, without the follow-up noise ("Linking ... Missing entry point") */
static void add_diagnostics(const char* raw, sg_str* diag)
{
    if (!raw || !raw[0]) return;
    sg_str fmt = { 0 };
    st_format_diagnostics(raw, &fmt);
    for (char* line = fmt.data; line && *line;) {
        char* nl = strchr(line, '\n');
        size_t n = nl ? (size_t)(nl - line + 1) : strlen(line);
        const char* noise = strstr(line, "Missing entry point");
        if (!noise || (nl && noise > nl)) sg_str_appendn(diag, line, n);
        line += n;
    }
    sg_str_free(&fmt);
}

/* ---- G-buffer / ray scene compile options (comp_codegen_options): the scene's mode at compile time. The opaque pass's
   attachment formats, the view set layout of screen / AfterOpaque programs (NULL = no G-buffer). Set by load_types /
   comp_precompile before compile_programs. */
typedef struct comp_compile_opts {
    bool gbuffer, ray_query;
    VkDescriptorSetLayout view_layout;
    VkFormat formats[SG_MAX_COLOR_ATTACHMENTS];
    uint32_t nformats;
} comp_compile_opts;
static comp_compile_opts g_copts = { false, false, VK_NULL_HANDLE, { SG_SCENE_FORMAT_HDR, SG_SCENE_FORMAT_IDS }, 2 };

static void set_compile_opts(bool gbuffer, bool ray_query, VkDescriptorSetLayout view_layout, const VkFormat* formats, uint32_t nformats)
{
    g_copts.gbuffer = gbuffer;
    g_copts.ray_query = ray_query;
    g_copts.view_layout = gbuffer ? view_layout : VK_NULL_HANDLE;
    g_copts.nformats = nformats ? nformats : 2;
    g_copts.formats[0] = SG_SCENE_FORMAT_HDR; g_copts.formats[1] = SG_SCENE_FORMAT_IDS;
    if (formats) memcpy(g_copts.formats, formats, g_copts.nformats * sizeof *formats);
    comp_codegen_options(gbuffer, ray_query);
}

/* what the discovered files need from the scene: the G-buffer (G-buffer / history reads, AfterOpaque kernels) and the
   ray scene (traces) */
static void files_needs(const comp_file* files, uint32_t n, bool* gbuffer, bool* ray)
{
    *gbuffer = *ray = false;
    for (uint32_t t = 0; t < n; t++) {
        *gbuffer |= files[t].uses_gbuffer;
        *ray |= files[t].uses_ray;
        for (uint32_t k = 0; k < files[t].method_count; k++)
            *gbuffer |= files[t].methods[k].kind == COMP_METHOD_KERNEL && files[t].methods[k].stage == COMP_STAGE_AFTER_OPAQUE;
    }
}

static void opaque_desc_formats(sg_graphics_desc* d)
{
    memcpy(d->color_formats, g_copts.formats, g_copts.nformats * sizeof g_copts.formats[0]);
    d->color_count = g_copts.nformats;
}

/* One OnRenderPixel pipeline: opaque for a single direct type or the shared resolve; otherwise accumulator-only. */
static sg_result render_pipeline(sg_context* ctx, const sg_spirv* fs, const sg_binding_layout* game_bindings, uint32_t nb,
                                 VkDescriptorSetLayout set1, bool opaque_depth, bool accumulate, sg_pipeline* out, const char* name,
                                 uint32_t push_bytes, const sg_spirv* vertex)
{
    sg_binding_layout b[SG_BINDING_MAX];
    uint32_t n = 0;
    for (uint32_t i = 0; i < nb && n < SG_BINDING_MAX - (opaque_depth ? 3u : 2u); i++) b[n++] = game_bindings[i];
    b[n++] = (sg_binding_layout){ COMP_BINDING_FRAME, SG_BIND_UNIFORM_BUFFER };
    b[n++] = (sg_binding_layout){ COMP_BINDING_SHADOW_MAP, SG_BIND_SAMPLED_IMAGE };   /* sgLightingStandard: the sun's shadow */
    if (opaque_depth) b[n++] = (sg_binding_layout){ COMP_BINDING_SCENE_DEPTH, SG_BIND_SAMPLED_IMAGE };
    sg_spirv vs = { (uint32_t*)sg_spv_fullscreen_vert, sizeof sg_spv_fullscreen_vert };
    sg_graphics_desc d = {
        .vs = vertex ? vertex : &vs, .fs = fs, .bindings = b, .binding_count = n, .push_bytes = push_bytes,
        .depth_format = SG_SCENE_FORMAT_DEPTH,
        .topology = VK_PRIMITIVE_TOPOLOGY_TRIANGLE_LIST, .cull = VK_CULL_MODE_NONE,
        .depth_test = true, .depth_write = true, .set1 = set1,
    };
    opaque_desc_formats(&d);   /* hdr, ids (+ the G-buffer) */
    /* accumulate: only the buffer; the scene's hdr/ids are attached write-masked (no writes, no warnings) */
    if (accumulate) {
        d.no_color_writes = true;
        d.depth_format = VK_FORMAT_UNDEFINED;
        d.depth_test = d.depth_write = false;
    }
    return traced_graphics_pipeline_create(ctx, &d, out, name, accumulate ? "accumulator" : "opaque");
}

/* the per-type accumulate passes' vertex program (comp_trace_vertex_code), compiled once per process */
static const sg_spirv* trace_vertex(const char* tool_dir, const char* cache_dir, sg_str* diag)
{
    static sg_spirv spv;
    if (spv.words) return &spv;
    char* code = comp_trace_vertex_code();
    char* raw = NULL;
    sg_result r = code ? sg_compile_glsl_ex(tool_dir ? tool_dir : "", cache_dir, code, "vert", "components.TraceVertex", &spv, &raw) : SG_ERROR;
    if (r == SG_OK && sg_spirv_pending(&spv)) {   /* kept for the process: the words, not an asynchronous compile's marker */
        sg_spirv real;
        r = sg_spirv_resolve(&spv, &real);
        sg_spirv_free(&spv);
        if (r == SG_OK) spv = real;
    }
    add_diagnostics(raw, diag);
    if (r) sg_str_appendf(diag, "components:0: error: components.TraceVertex: %s\n", raw && raw[0] ? raw : sg_last_error());
    free(raw);
    free(code);
    return r ? NULL : &spv;
}

/* Match render_types: the first 64 traced types in (Order, name) order, independent of instance counts/draw gates.
   Scene edits cannot change this plan; source edits rebuild all pipelines before replacing the old type set. */
/* SGPU_TRACE_FUSE=0: one traced pass per type (A/B) */
static bool fuse_disabled(void)
{
    static int off = -1;
    if (off < 0) { const char* e = getenv("SGPU_TRACE_FUSE"); off = e && e[0] == '0'; }
    return off != 0;
}

/* SGPU_TRACE_FUSE=groups: the camera level in register-compatible groups (plan_fused_groups) */
static bool fuse_groups(void)
{
    static int on = -1;
    if (on < 0) { const char* e = getenv("SGPU_TRACE_FUSE"); on = e && strcmp(e, "groups") == 0; }
    return on != 0;
}

static uint32_t plan_render_types(const comp_file* files, uint32_t count, uint32_t out[64], bool* accumulate)
{
    uint32_t n = 0;
    bool opaque_depth = false, continues = false;
    for (uint32_t t = 0; t < count; t++) {
        opaque_depth |= files[t].uses_opaque_depth;
        if (!files[t].has_render) continue;
        uint32_t at = 0;
        while (at < n) {
            const comp_file* before = &files[out[at]];
            if (before->order > files[t].order ||
                (before->order == files[t].order && strcmp(before->name, files[t].name) > 0)) break;
            at++;
        }
        if (at == 64) continue;
        if (n < 64) n++;
        for (uint32_t k = n - 1; k > at; k--) out[k] = out[k - 1];
        out[at] = t;
    }
    for (uint32_t k = 0; k < n; k++) continues |= files[out[k]].continues;
    *accumulate = n > 1 || continues || opaque_depth;
    return n;
}

/* One generated compute program (module GLSL + prefix, pass code) into *out (ctx NULL / out NULL = SPIR-V only). */
static sg_result compile_compute_local(sg_context* ctx, const char* tool_dir, const char* cache_dir, const st_project* proj,
                                       const char* glsl, char* code, const char* name, const char* rel,
                                       const sg_binding_layout* bindings, uint32_t nb, uint32_t push_bytes, VkDescriptorSetLayout set1,
                                       uint32_t local, sg_pipeline* out, sg_str* diag)
{
    st_pass pass;
    memset(&pass, 0, sizeof pass);
    pass.kind = ST_PASS_COMPUTE;
    snprintf(pass.name, sizeof pass.name, "%s", name);
    snprintf(pass.file, sizeof pass.file, "%s", rel);
    pass.code = code;
    pass.local[0] = local; pass.local[1] = 1; pass.local[2] = 1;
    char* source = comp_prune_shared(st_pass_source(proj, &pass, glsl ? glsl : ""));
    sg_spirv spv = { 0 };
    char* raw = NULL;
    sg_result r = sg_compile_glsl_ex(tool_dir ? tool_dir : "", cache_dir, source, "comp-O", pass.name, &spv, &raw);
    add_diagnostics(raw, diag);
    if (r) {
        if (!raw || !raw[0]) sg_str_appendf(diag, "%s:0: error: %s: %s\n", rel, pass.name, sg_last_error());
    } else if (ctx && out) {
        r = traced_compute_pipeline_create(ctx, &spv, bindings, nb, push_bytes, set1, out, name);
        if (r) sg_str_appendf(diag, "%s:0: error: %s: %s\n", rel, pass.name, sg_last_error());
    }
    free(raw);
    sg_spirv_free(&spv);
    free(source);
    free(code);
    return r;
}

static sg_result compile_compute(sg_context* ctx, const char* tool_dir, const char* cache_dir, const st_project* proj,
                                 const char* glsl, char* code, const char* name, const char* rel,
                                 const sg_binding_layout* bindings, uint32_t nb, uint32_t push_bytes, VkDescriptorSetLayout set1,
                                 sg_pipeline* out, sg_str* diag)
{
    return compile_compute_local(ctx, tool_dir, cache_dir, proj, glsl, code, name, rel, bindings, nb, push_bytes, set1, 64, out, diag);
}

/* One generated graphics stage ("vert" / "frag") of a component program into spv (caller frees). */
static sg_result compile_stage(const char* tool_dir, const char* cache_dir, const st_project* proj, const char* glsl, char* code,
                               const char* name, const char* rel, const char* stage, sg_spirv* spv, sg_str* diag)
{
    st_pass pass;
    memset(&pass, 0, sizeof pass);
    pass.kind = ST_PASS_IMAGE;
    pass.custom_main = true;
    snprintf(pass.name, sizeof pass.name, "%s", name);
    snprintf(pass.file, sizeof pass.file, "%s", rel);
    pass.code = code;
    char* source = comp_prune_shared(st_pass_source(proj, &pass, glsl ? glsl : ""));
    char* raw = NULL;
    sg_result r = sg_compile_glsl_ex(tool_dir ? tool_dir : "", cache_dir, source, stage, pass.name, spv, &raw);
    add_diagnostics(raw, diag);
    if (r && (!raw || !raw[0])) sg_str_appendf(diag, "%s:0: error: %s: %s\n", rel, pass.name, sg_last_error());
    free(raw);
    free(source);
    free(code);
    return r;
}

/* [Draw(Field)] mesh hooks: groups each type's vertex / pixel functions by drawn mesh field into variants and builds
   per variant the claim program, the forward pipeline (scene opaque pass formats) and the shadow pipeline (depth). */
static sg_result compile_draws(sg_context* ctx, const char* tool_dir, const char* cache_dir, const st_project* proj,
                               comp_file* files, comp_file** list, uint32_t count, const char* modules,
                               const sg_binding_layout* bindings, uint32_t nb, VkDescriptorSetLayout set1, comp_variants* out, bool direct, sg_str* diag)
{
    /* direct: build in *out, which outlives compile_programs' pipeline queue, so the variants' pipelines are created
       with every other pipeline at its one flush (no barrier between the draw programs and the rest) */
    direct = direct && ctx && out && g_pipe_queue.active;
    comp_variants local;
    comp_variants* vs = direct ? out : &local;
    memset(vs, 0, sizeof *vs);
    for (uint32_t t = 0; t < count; t++) {
        const comp_file* f = &files[t];
        for (uint32_t k = 0; k < f->method_count; k++) {
            const comp_method* m = &f->methods[k];
            if (m->kind != COMP_METHOD_DRAW_VERTEX && m->kind != COMP_METHOD_DRAW_PIXEL && m->kind != COMP_METHOD_DRAW_BOUNDS) continue;
            comp_variant* v = NULL;
            for (uint32_t q = 0; q < vs->count && !v; q++) if (vs->v[q].type == t && vs->v[q].target_field == m->target_field) v = &vs->v[q];
            if (!v) {
                if (vs->count >= COMP_MAX_VARIANTS) {
                    sg_str_appendf(diag, "%s:%d: error: more than %d meshes drawn by [Draw] hooks in the project\n", f->rel, m->line, COMP_MAX_VARIANTS);
                    return SG_ERROR_COMPILE;
                }
                v = &vs->v[vs->count++];
                v->type = t; v->target_field = m->target_field; v->vm = v->pm = v->bm = -1;
            }
            if (m->kind == COMP_METHOD_DRAW_VERTEX) v->vm = (int)k;
            else if (m->kind == COMP_METHOD_DRAW_BOUNDS) v->bm = (int)k;
            else v->pm = (int)k;
            v->two_sided |= m->two_sided;
            if (m->kind == COMP_METHOD_DRAW_PIXEL) v->deferred = m->deferred;
            if (m->trace) v->trace = v->trace == -1 ? -1 : m->trace;   /* any Trace = false wins */
        }
    }
    sg_result result = SG_OK;
    sg_binding_layout b[SG_BINDING_MAX];
    uint32_t n = 0;
    for (uint32_t i = 0; i < nb && n < SG_BINDING_MAX - 5; i++) b[n++] = bindings[i];
    b[n++] = (sg_binding_layout){ COMP_BINDING_FRAME, SG_BIND_UNIFORM_BUFFER };
    b[n++] = (sg_binding_layout){ COMP_BINDING_MATERIAL_TEX, SG_BIND_SAMPLED_IMAGE };
    b[n++] = (sg_binding_layout){ COMP_BINDING_MATERIAL_NORMAL_TEX, SG_BIND_SAMPLED_IMAGE };
    b[n++] = (sg_binding_layout){ COMP_BINDING_MATERIAL_ORM_TEX, SG_BIND_SAMPLED_IMAGE };
    uint32_t n_shadow = n;
    b[n++] = (sg_binding_layout){ COMP_BINDING_SHADOW_MAP, SG_BIND_SAMPLED_IMAGE };
    /* Deferred variants draw forward only inside views (direct views: sgShowView; texture views need a view camera:
       sgSetViewCamera). A project without either never uses their forward pipeline: it isn't built (cold compile). */
    bool views = false;
    for (uint32_t t = 0; t < count && !views; t++)
        views = files[t].code && (strstr(files[t].code, "sgShowView") || strstr(files[t].code, "sgSetViewCamera"));
    const char* defer_env = getenv("SGPU_DEFERRED");
    bool defer_forced_off = (defer_env && defer_env[0] == '0') || getenv("SGPU_DEFERRED_TYPES");
    for (uint32_t q = 0; q < vs->count && result == SG_OK; q++) {
        comp_variant* v = &vs->v[q];
        const comp_file* f = &files[v->type];
        if (f->lazy_skip) {
            /* no instance in the scene: the variant keeps its number (every other program's text is unchanged) and
               gets no programs; its ray-scene mode as below */
            v->trace = v->trace > 0 ? (v->vm >= 0 ? 1 : 0) : v->trace < 0 ? -1 : (v->vm >= 0 ? -1 : 0);
            continue;
        }
        g_pipe_group = (int32_t)v->type;   /* its pipelines belong to the type (progressive load) */
        char name[192];
        /* claim (compute, shared GLSL only) */
        char* shared = comp_shared_glsl(list, count);
        sg_str cg = { 0 };
        sg_str_append(&cg, modules ? modules : "");
        sg_str_append(&cg, shared);
        free(shared);
        snprintf(name, sizeof name, "%s.DrawClaim%u", f->name, q);
        sg_result r = compile_compute(ctx, tool_dir, cache_dir, proj, cg.data, comp_claim_code(f, v->type, v->target_field), name, f->rel,
                                      bindings, nb, COMP_CLAIM_PUSH_BYTES, set1, ctx ? &v->claim : NULL, diag);
        sg_str_free(&cg);
        if (r) { result = r; break; }
        /* Bounds share ordinary component/G# state and the generic GPU queue algorithm. */
        char* geometry_prefix = comp_prefix_ex(list, count, v->type, COMP_PROG_MESH_BOUNDS);
        sg_str geometry_glsl = { 0 };
        sg_str_append(&geometry_glsl, modules ? modules : "");
        sg_str_append(&geometry_glsl, geometry_prefix); free(geometry_prefix);
        sg_binding_layout geometry_bindings[SG_BINDING_MAX];
        uint32_t geometry_nb = 0;
        for (uint32_t i = 0; i < nb; i++) geometry_bindings[geometry_nb++] = bindings[i];
        geometry_bindings[geometry_nb++] = (sg_binding_layout){ COMP_BINDING_FRAME, SG_BIND_UNIFORM_BUFFER };
        geometry_bindings[geometry_nb++] = (sg_binding_layout){ 27, SG_BIND_SAMPLED_IMAGE };
        geometry_bindings[geometry_nb++] = (sg_binding_layout){ 28, SG_BIND_SAMPLED_IMAGE };
        snprintf(name, sizeof name, "%s.DrawBounds%u", f->name, q);
        r = compile_compute(ctx, tool_dir, cache_dir, proj, geometry_glsl.data,
            comp_geometry_select_code(f, v->type, v->bm, v->vm >= 0), name, f->rel,
            geometry_bindings, geometry_nb, 24, set1, ctx ? &v->geometry : NULL, diag);
        sg_str_free(&geometry_glsl);
        if (r) { result = r; break; }
        /* Shared deformation, forward colour and depth-only shadow coverage. */
        sg_spirv vspv = { 0 }, fspv = { 0 }, sspv = { 0 }, dspv = { 0 };
        /* Deferred variants keep their forward colour program too: the virtual-geometry debug view and SGPU_DEFERRED=0
           draw them forward like every other mesh (the debug view must show everything wired into that system). */
        bool skip_forward = false;
        (void)defer_forced_off;
        for (int stage = 0; stage < 4 && result == SG_OK; stage++) {
            if (stage == 1 && skip_forward) continue;
            int mode = stage == 0 ? COMP_PROG_MESH_VERTEX : stage == 1 ? COMP_PROG_MESH_FRAGMENT : stage == 2 ? COMP_PROG_MESH_SHADOW : COMP_PROG_MESH_DEPTH;
            char* pre = comp_prefix_ex(list, count, v->type, mode);
            sg_str g = { 0 };
            sg_str_append(&g, modules ? modules : "");
            sg_str_append(&g, pre);
            free(pre);
            snprintf(name, sizeof name, "%s.Draw%s%u", f->name, stage == 0 ? "Vertex" : stage == 1 ? "Pixel" : stage == 2 ? "Shadow" : "Depth", q);
            char* code = stage == 0 ? comp_mesh_vertex_code(f, v->type, v->vm) : stage == 3 ? comp_mesh_depth_code(f, v->type, v->pm) : comp_mesh_fragment_code(f, v->type, v->pm, stage == 2);
            /* Shadow (2) and depth (3) programs only need coverage: their colour code is dead after the IsShadowPass /
               IsDepthPass returns. glslang -O removes it (Ocean shadow: 412 KB -> 25 KB) so the driver never optimises it. */
            r = compile_stage(tool_dir, cache_dir, proj, g.data, code, name, f->rel, stage == 0 ? "vert" : "frag-O", stage == 0 ? &vspv : stage == 1 ? &fspv : stage == 2 ? &sspv : &dspv, diag);
            if (!r && ctx && stage == 3) {
                /* Keep the exact vertex SPIR-V and a separate fragment source. Debug opt-in must not
                   invalidate regular graphics shader hashes or add pipeline work to ordinary startup. */
                st_pass debug_pass = { 0 };
                debug_pass.kind = ST_PASS_IMAGE; debug_pass.custom_main = true;
                snprintf(debug_pass.name, sizeof debug_pass.name, "%s.DrawDebug%u", f->name, q);
                snprintf(debug_pass.file, sizeof debug_pass.file, "%s", f->rel);
                debug_pass.code = comp_mesh_debug_code(f, v->type, v->pm);
                sg_str debug_glsl = { 0 };
                /* Engine buffer declarations precede user-code keyword renaming and component field macros. */
                sg_str_append(&debug_glsl, "#include \"scene/scene_vg_debug.glsl\"\n");
                sg_str_append(&debug_glsl, g.data);
                v->debug_source = comp_prune_shared(st_pass_source(proj, &debug_pass, debug_glsl.data));
                sg_str_free(&debug_glsl);
                free(debug_pass.code);
            }
            sg_str_free(&g);
            if (r) result = r;
        }
        /* [Draw(Deferred)]: the capture (coverage + inputs, depth-pass prefix) and the fullscreen resolve (forward prefix) */
        sg_spirv cspv = { 0 }, rspv = { 0 }, tspv = { 0 };
        if (result == SG_OK && v->deferred && v->pm >= 0) {
            char* tile = comp_defer_tile_vertex_code();
            char* raw = NULL;
            snprintf(name, sizeof name, "%s.DrawResolveTiles%u", f->name, q);
            sg_result r2 = sg_compile_glsl_ex(tool_dir ? tool_dir : "", cache_dir, tile, "vert", name, &tspv, &raw);
            add_diagnostics(raw, diag);
            free(raw);
            free(tile);
            if (r2) result = r2;
        }
        for (int stage = 0; stage < 2 && result == SG_OK && v->deferred && v->pm >= 0; stage++) {
            char* pre = comp_prefix_ex(list, count, v->type, stage == 0 ? COMP_PROG_MESH_DEPTH : COMP_PROG_MESH_FRAGMENT);
            sg_str g = { 0 };
            sg_str_append(&g, modules ? modules : "");
            sg_str_append(&g, pre);
            free(pre);
            snprintf(name, sizeof name, "%s.Draw%s%u", f->name, stage == 0 ? "Capture" : "Resolve", q);
            char* code = stage == 0 ? comp_mesh_capture_code(f, v->type, v->pm, q) : comp_mesh_resolve_code(f, v->type, v->pm, q);
            sg_result r2 = compile_stage(tool_dir, cache_dir, proj, g.data, code, name, f->rel, "frag-O", stage == 0 ? &cspv : &rspv, diag);
            sg_str_free(&g);
            if (r2) result = r2;
        }
        if (result == SG_OK && ctx) {
            sg_graphics_desc d = {
                .vs = &vspv, .fs = &fspv, .bindings = b, .binding_count = n, .push_bytes = COMP_DRAW_PUSH_BYTES,
                .depth_format = SG_SCENE_FORMAT_DEPTH,
                .topology = VK_PRIMITIVE_TOPOLOGY_TRIANGLE_LIST,
                /* as the scene's forward pipeline (its winding convention); TwoSided hooks draw both sides */
                .cull = v->two_sided ? VK_CULL_MODE_NONE : VK_CULL_MODE_FRONT_BIT,
                .depth_test = true, .depth_write = true, .set1 = set1,
            };
            opaque_desc_formats(&d);
            snprintf(name, sizeof name, "%s.Draw%u", f->name, q);
            r = skip_forward ? SG_OK : traced_graphics_pipeline_create(ctx, &d, &v->fwd, name, "mesh-forward");
            if (!r && !skip_forward) {
                /* Same programs; the depth pre-pass holds the exact surfaces: EQUAL, no write, so the driver tests depth
                   before the pixel program even though it can discard (alpha-tested leaves stop costing overdraw). */
                sg_graphics_desc ed = d;
                ed.depth_write = false; ed.depth_equal = true;
                r = traced_graphics_pipeline_create(ctx, &ed, &v->fwd_eq, name, "mesh-forward-equal");
            }
            if (!r) {
                sg_graphics_desc sd = {
                    .vs = &vspv, .fs = &sspv, .bindings = b, .binding_count = n_shadow, .push_bytes = COMP_DRAW_PUSH_BYTES,
                    .color_count = 0, .depth_format = SG_SCENE_FORMAT_DEPTH, .topology = VK_PRIMITIVE_TOPOLOGY_TRIANGLE_LIST,
                    .cull = VK_CULL_MODE_NONE, .depth_test = true, .depth_write = true, .set1 = set1,
                };
                r = traced_graphics_pipeline_create(ctx, &sd, &v->shadow, name, "mesh-shadow");
                if (!r) {
                    sd.fs = &dspv; sd.binding_count = n; sd.cull = d.cull;
                    r = traced_graphics_pipeline_create(ctx, &sd, &v->depth, name, "mesh-depth");
                }
            }
            if (!r && v->deferred && cspv.bytes && rspv.bytes) {
                sg_graphics_desc cd = d;
                cd.fs = &cspv;
                for (uint32_t k = 0; k < COMP_CAPTURES; k++) cd.color_formats[k] = COMP_CAPTURE_FORMAT;
                cd.color_count = COMP_CAPTURES;
                r = traced_graphics_pipeline_create(ctx, &cd, &v->capture, name, "mesh-capture");
                if (!r) {
                    sg_binding_layout rb[SG_BINDING_MAX];
                    uint32_t rn = 0;
                    for (uint32_t i = 0; i < n && rn < SG_BINDING_MAX - 2; i++) rb[rn++] = b[i];
                    rb[rn++] = (sg_binding_layout){ COMP_BINDING_CAPTURE, SG_BIND_SAMPLED_IMAGE };
                    rb[rn++] = (sg_binding_layout){ COMP_BINDING_TILE_MASK, SG_BIND_STORAGE_BUFFER };
                    sg_graphics_desc rd = d;
                    rd.vs = &tspv; rd.fs = &rspv; rd.bindings = rb; rd.binding_count = rn;
                    rd.depth_format = VK_FORMAT_UNDEFINED; rd.depth_test = rd.depth_write = false; rd.cull = VK_CULL_MODE_NONE;
                    r = traced_graphics_pipeline_create(ctx, &rd, &v->resolve, name, "mesh-resolve");
                }
                if (!r) {
                    char* mask = comp_defer_tile_mask_code();
                    char* raw = NULL;
                    sg_spirv mspv = { 0 };
                    char mname[200];
                    snprintf(mname, sizeof mname, "%s.DrawResolveMask%u", f->name, q);
                    r = sg_compile_glsl_ex(tool_dir ? tool_dir : "", cache_dir, mask, "comp", mname, &mspv, &raw);
                    add_diagnostics(raw, diag);
                    free(raw);
                    free(mask);
                    sg_binding_layout mb[2] = { { 0, SG_BIND_SAMPLED_IMAGE }, { 1, SG_BIND_STORAGE_BUFFER } };
                    if (!r) r = sg_compute_pipeline_create(ctx, &mspv, "main", mb, 2, 12, &v->tiles);
                    sg_spirv_free(&mspv);
                }
            }
            if (r) { sg_str_appendf(diag, "%s:0: error: %s draw pipelines: %s\n", f->rel, f->name, sg_last_error()); result = r; }
        }
        sg_spirv_free(&cspv);
        sg_spirv_free(&rspv);
        sg_spirv_free(&tspv);
        if (result == SG_OK && ctx) { v->debug_vertex = vspv; memset(&vspv, 0, sizeof vspv); }
        sg_spirv_free(&vspv);
        sg_spirv_free(&fspv);
        sg_spirv_free(&sspv);
        sg_spirv_free(&dspv);
        /* the ray scene: a vertex hook with Trace runs into per-instance vertices (only where ray queries are compiled
           in); a vertex hook without it is left out; meshes without one trace as authored */
        if (result == SG_OK) {
            int mode = v->trace > 0 ? (v->vm >= 0 ? 1 : 0) : v->trace < 0 ? -1 : (v->vm >= 0 ? -1 : 0);
            v->trace = mode;
            if (mode == 1 && g_copts.ray_query) {
                char* dprefix = comp_prefix_ex(list, count, v->type, COMP_PROG_MESH_DEFORM);
                sg_str dg = { 0 };
                sg_str_append(&dg, modules ? modules : "");
                sg_str_append(&dg, dprefix);
                free(dprefix);
                sg_binding_layout db[SG_BINDING_MAX];
                uint32_t dn = 0;
                for (uint32_t i = 0; i < nb && dn < SG_BINDING_MAX - 1; i++) db[dn++] = bindings[i];
                db[dn++] = (sg_binding_layout){ COMP_BINDING_FRAME, SG_BIND_UNIFORM_BUFFER };
                snprintf(name, sizeof name, "%s.TraceDeform%u", f->name, q);
                sg_result r2 = compile_compute(ctx, tool_dir, cache_dir, proj, dg.data, comp_mesh_deform_code(f, v->type, v->vm), name, f->rel,
                                               db, dn, COMP_DEFORM_PUSH_BYTES, set1, ctx ? &v->deform : NULL, diag);
                sg_str_free(&dg);
                if (r2) result = r2;
            }
        }
        /* virtual-geometry vertex cache: types that bound their own deformation ([Draw] GeometryBounds, which procedural
           grids need) run their vertex hook once per cached tile vertex of a render (SG_VG_SELECT_SHADE) */
        if (result == SG_OK && v->vm >= 0 && v->bm >= 0) {
            char* sprefix = comp_prefix_ex(list, count, v->type, COMP_PROG_MESH_DEFORM);
            sg_str sgl = { 0 };
            sg_str_append(&sgl, modules ? modules : "");
            sg_str_append(&sgl, sprefix);
            free(sprefix);
            sg_binding_layout sb[SG_BINDING_MAX];
            uint32_t sn = 0;
            for (uint32_t i = 0; i < nb && sn < SG_BINDING_MAX - 1; i++) sb[sn++] = bindings[i];
            sb[sn++] = (sg_binding_layout){ COMP_BINDING_FRAME, SG_BIND_UNIFORM_BUFFER };
            snprintf(name, sizeof name, "%s.DrawVertexCache%u", f->name, q);
            sg_result r2 = compile_compute(ctx, tool_dir, cache_dir, proj, sgl.data, comp_vg_shade_code(f, v->type, v->vm), name, f->rel,
                                           sb, sn, COMP_DEFORM_PUSH_BYTES, set1, ctx ? &v->vcache : NULL, diag);
            sg_str_free(&sgl);
            if (r2) result = r2;
        }
    }
    g_pipe_group = -1;
    if (direct) return result;   /* created at the flush; on failure compile_programs destroys them after it */
    /* The variants live in this frame until they are copied out: create every queued pipeline now. */
    if (ctx && g_pipe_queue.active) { sg_result r = pipe_queue_flush(diag); if (r && result == SG_OK) result = r; }
    if (result != SG_OK && ctx)
        for (uint32_t q = 0; q < vs->count; q++) destroy_draw_variant(ctx, &vs->v[q]);
    if (out) *out = *vs;
    return result;
}

/* Compiles every (type, event) program of `files` into pipes[t * COMP_EV_COUNT + ev], the per-type extra programs into
   rpipes[t * COMP_RPIPES + k] (comp.h) and the message link program into *link. ctx NULL = SPIR-V only. set1: the
   texture array layout. */
static _Thread_local sg_game* g_compiling_game;   /* the live game whose components compile_programs is building (editor joint ids) */
static _Thread_local const char* g_live_joints;   /* a reload thread: those ids, read on the main thread when it started */

/* ---- fused traced programs (comp_render_fused_code): one program for render list entries [base, base + n). Optional:
   when it does not compile the types draw one pass each, so failures are logged, not reported as diagnostics. */

static bool compile_fused(sg_context* ctx, const char* tool_dir, const char* cache_dir, const st_project* proj, const char* modules,
                          comp_file* const* list, uint32_t count, const comp_file* files, const uint32_t* order, uint32_t n,
                          uint32_t base, const sg_binding_layout* bindings, uint32_t nb, VkDescriptorSetLayout set1, sg_pipeline* out)
{
    char* fprefix = comp_render_fused_prefix(list, count, order, n);
    char* fcode = comp_render_fused_code_ex(list, count, order, n, base);
    bool depth = false, ok = false;
    for (uint32_t k = 0; k < n; k++) depth |= files[order[k]].uses_opaque_depth;
    if (fprefix && fcode) {
        sg_str fg = { 0 };
        sg_str_append(&fg, modules ? modules : "");
        sg_str_append(&fg, fprefix);
        st_pass pass;
        memset(&pass, 0, sizeof pass);
        pass.kind = ST_PASS_IMAGE;
        pass.custom_main = true;
        snprintf(pass.name, sizeof pass.name, "components.TracedFused%u_%u", base, n);
        snprintf(pass.file, sizeof pass.file, "%s", files[order[0]].rel);   /* includes resolve next to the sources */
        pass.code = fcode;
        char* source = comp_prune_shared(st_pass_source(proj, &pass, fg.data ? fg.data : ""));
        sg_spirv spv = { 0 };
        char* raw = NULL;
        sg_result r = sg_compile_glsl_ex(tool_dir ? tool_dir : "", cache_dir, source, "frag-O", pass.name, &spv, &raw);
        const char* dump = getenv("SGPU_TRACE_FUSE_DUMP");   /* debugging: the fused program's source */
        if (dump && dump[0] && base == 0) { FILE* df = fopen(dump, "wb"); if (df) { fputs(source ? source : "", df); fclose(df); } }
        sg_str names = { 0 };
        for (uint32_t k = 0; k < n; k++) sg_str_appendf(&names, "%s%s", k ? ", " : "", files[order[k]].name);
        if (r) {
            const char* e = raw && raw[0] ? raw : sg_last_error();
            if (ctx) sg_log(ctx, SG_LOG_WARN, "components: fused traced pass not built (%s; one pass per type): %.4000s", names.data, e);
            else fprintf(stderr, "components: fused traced pass not built (%s): %.4000s\n", names.data, e);
        } else if (ctx && out) {
            r = render_pipeline(ctx, &spv, bindings, nb, set1, depth, true, out, pass.name, COMP_FUSED_PUSH_BYTES, NULL);
            if (r) sg_log(ctx, SG_LOG_WARN, "components: fused traced pipeline: %s", sg_last_error());
            else ok = true;
        } else ok = true;
        sg_str_free(&names);
        free(raw);
        sg_spirv_free(&spv);
        free(source);
        sg_str_free(&fg);
    }
    free(fprefix);
    free(fcode);
    return ok;
}

static void fused_groups_destroy(sg_context* ctx, comp_fused_groups* g)
{
    for (uint32_t i = 0; i < COMP_FUSED_MAX; i++) sg_pipeline_destroy(ctx, &g->pipe[i]);
    for (uint32_t i = 0; i < 64; i++) sg_pipeline_destroy(ctx, &g->spipe[i]);
}

/* SGPU_SCREEN_FUSE=0: one screen pass per type (A/B) */
static bool screen_fuse_disabled(void)
{
    static int off = -1;
    if (off < 0) { const char* e = getenv("SGPU_SCREEN_FUSE"); off = e && e[0] == '0'; }
    return off != 0;
}

/* The screen list as the runtime builds it (screen_types: execution order = order, then name) from the compiled types */
static uint32_t plan_screen_types(const comp_file* files, uint32_t count, uint32_t out[64])
{
    uint32_t n = 0;
    for (uint32_t t = 0; t < count; t++) {
        if (!files[t].has_screen || files[t].lazy_skip) continue;
        uint32_t at = 0;
        while (at < n) {
            const comp_file* before = &files[out[at]];
            if (before->order > files[t].order || (before->order == files[t].order && strcmp(before->name, files[t].name) > 0)) break;
            at++;
        }
        if (n == 64) break;
        n++;
        for (uint32_t k = n - 1; k > at; k--) out[k] = out[k - 1];
        out[at] = t;
    }
    return n;
}

/* Fused screen passes (comp_screen_fused_code): the screen list cut into runs of adjacent fusable types, a type that
   samples the scene colour starting a new run; each run gets one fullscreen program (into the pipeline queue; a run of
   one too, so that every pass of the chain is drawn and gated the same way), but only when some run merges two or
   more types (otherwise the per-type gated passes are as good). The plan is stored with the groups: the runtime fuses
   only while its screen list is exactly this one (every planned type live, with instances). Optional: a program that
   does not compile is logged and the types draw one pass each. */
static void compile_screen_groups(sg_context* ctx, const char* tool_dir, const char* cache_dir, const st_project* proj, const char* modules,
                                  comp_file* const* list, uint32_t count, const comp_file* files, const sg_binding_layout* bindings,
                                  uint32_t nb, VkDescriptorSetLayout set1, comp_fused_groups* g)
{
    uint32_t plan[64];
    uint32_t n = plan_screen_types(files, count, plan);
    g->splan_n = 0;
    g->scount = 0;
    if (n < 2 || screen_fuse_disabled()) return;
    memcpy(g->splan, plan, n * sizeof *plan);
    g->splan_n = n;
    bool merges = false;
    for (uint32_t k = 0; k < n;) {
        uint32_t e = k + 1;
        if (comp_screen_fusable(&files[plan[k]]))
            while (e < n && e - k < COMP_FUSED_MAX && comp_screen_fusable(&files[plan[e]]) && !comp_screen_reads_color(&files[plan[e]])) e++;
        uint32_t q = g->scount++;
        g->sfirst[q] = k;
        g->sn[q] = e - k;
        merges |= e - k >= 2;
        k = e;
    }
    if (!merges) { g->splan_n = 0; g->scount = 0; return; }
    for (uint32_t q = 0; q < g->scount; q++) {
        uint32_t k = g->sfirst[q], e = k + g->sn[q];
        char* fprefix = comp_screen_fused_prefix(list, count, plan + k, e - k);
        char* fcode = comp_screen_fused_code(list, count, plan + k, e - k, k);
        if (fprefix && fcode) {
            sg_str fg = { 0 };
            sg_str_append(&fg, modules ? modules : "");
            sg_str_append(&fg, fprefix);
            st_pass pass;
            memset(&pass, 0, sizeof pass);
            pass.kind = ST_PASS_IMAGE;
            pass.custom_main = true;
            snprintf(pass.name, sizeof pass.name, "components.ScreenFused%u_%u", k, e - k);
            snprintf(pass.file, sizeof pass.file, "%s", files[plan[k]].rel);
            pass.code = fcode;
            char* source = comp_prune_shared(st_pass_source(proj, &pass, fg.data ? fg.data : ""));
            const char* dump = getenv("SGPU_SCREEN_FUSE_DUMP");   /* debugging: the first merged group's source */
            if (dump && dump[0] && e - k >= 2) { FILE* df = fopen(dump, "wb"); if (df) { fputs(source ? source : "", df); fclose(df); } }
            sg_spirv spv = { 0 };
            char* raw = NULL;
            sg_result r = sg_compile_glsl_ex(tool_dir ? tool_dir : "", cache_dir, source, "frag-O", pass.name, &spv, &raw);
            sg_str names = { 0 };
            for (uint32_t j = k; j < e; j++) sg_str_appendf(&names, "%s%s", j > k ? ", " : "", files[plan[j]].name);
            if (r) {
                const char* em = raw && raw[0] ? raw : sg_last_error();
                if (ctx) sg_log(ctx, SG_LOG_WARN, "components: fused screen pass not built (%s; one pass per type): %.4000s", names.data, em);
                g->splan_n = 0;   /* (every run must exist for the chain to be fused) */
            } else if (ctx) {
                sg_binding_layout b[SG_BINDING_MAX];
                uint32_t bn = 0;
                for (uint32_t i = 0; i < nb && bn < SG_BINDING_MAX - 3; i++) b[bn++] = bindings[i];
                b[bn++] = (sg_binding_layout){ COMP_BINDING_FRAME, SG_BIND_UNIFORM_BUFFER };
                b[bn++] = (sg_binding_layout){ COMP_BINDING_SCENE_COLOR, SG_BIND_SAMPLED_IMAGE };
                b[bn++] = (sg_binding_layout){ COMP_BINDING_SCENE_DEPTH, SG_BIND_SAMPLED_IMAGE };
                sg_spirv vs = { (uint32_t*)sg_spv_fullscreen_vert, sizeof sg_spv_fullscreen_vert };
                sg_graphics_desc d = {
                    .vs = &vs, .fs = &spv, .bindings = b, .binding_count = bn,
                    .color_formats = { SG_SCENE_FORMAT_HDR }, .color_count = 1, .depth_format = VK_FORMAT_UNDEFINED,
                    .topology = VK_PRIMITIVE_TOPOLOGY_TRIANGLE_LIST, .cull = VK_CULL_MODE_NONE, .set1 = set1,
                    .set2 = g_copts.view_layout, .push_bytes = COMP_SCREEN_FUSED_PUSH_BYTES,
                };
                if (traced_graphics_pipeline_create(ctx, &d, &g->spipe[q], pass.name, "screen") == SG_OK) {
                    if (e - k >= 2) sg_log(ctx, SG_LOG_INFO, "components: fused screen pass built (%u types: %s)", e - k, names.data ? names.data : "");
                } else { sg_log(ctx, SG_LOG_WARN, "components: fused screen pipeline: %s", sg_last_error()); g->splan_n = 0; }
            }
            sg_str_free(&names);
            free(raw);
            sg_spirv_free(&spv);
            free(source);
            sg_str_free(&fg);
        } else g->splan_n = 0;
        free(fprefix);
        free(fcode);
    }
    /* (a run that failed leaves splan_n 0: render_post never fuses; the runs that were queued are destroyed with the groups) */
}

/* fragment warps per SM a pipeline gets by its registers (the autotune's driver statistics); 0 = unknown */
static uint32_t pipeline_warps(sg_context* ctx, const sg_pipeline* p)
{
    sg_autotune_stats s;
    if (!ctx || !p->pipeline || !ctx->core->pipeline_stats || !sg_autotune_read(ctx, p->pipeline, true, 0, &s) || !s.regs) return 0;
    return sg_autotune_warps(s.regs, 0);
}

/* The camera level: adjacent types share one fused pass while that costs no occupancy, i.e. the merged program's warps
   per SM (driver statistics) are at least those of every program it replaces. Groups of one draw their own pass. */
static void plan_fused_groups(sg_context* ctx, const char* tool_dir, const char* cache_dir, const st_project* proj, const char* modules,
                              comp_file* const* list, uint32_t count, const comp_file* files, const uint32_t* order, uint32_t n,
                              const sg_pipeline* rpipes, const sg_binding_layout* bindings, uint32_t nb, VkDescriptorSetLayout set1,
                              comp_fused_groups* g)
{
    memset(g, 0, sizeof *g);
    if (n > COMP_FUSED_MAX) return;
    for (uint32_t k = 0; k < n; k++) { g->first[k] = k; g->n[k] = 1; }
    g->count = n;
    if (!ctx || !rpipes || n < 2) return;
    uint32_t warps[COMP_FUSED_MAX];
    for (uint32_t k = 0; k < n; k++) if (!(warps[k] = pipeline_warps(ctx, &rpipes[order[k] * COMP_RPIPES + 1]))) return;
    uint32_t count2 = 0, start = 0, best = warps[0];
    sg_pipeline cur = { 0 };   /* the current group's fused pipeline (groups of two or more) */
    for (uint32_t k = 1; k <= n; k++) {
        bool merged = false;
        if (k < n && (k - start + 1) >= 2) {
            sg_pipeline cand = { 0 };
            uint32_t w = 0;
            uint32_t need = best > warps[k] ? best : warps[k];   /* no member may lose occupancy */
            if (compile_fused(ctx, tool_dir, cache_dir, proj, modules, list, count, files, order + start, k - start + 1, start,
                              bindings, nb, set1, &cand) && (w = pipeline_warps(ctx, &cand)) >= need) {
                sg_pipeline_destroy(ctx, &cur);
                cur = cand;
                best = need;
                merged = true;
            } else sg_pipeline_destroy(ctx, &cand);
            sg_log(ctx, SG_LOG_INFO, "components: fused group %s+%s: %u warps (needs %u): %s", files[order[start]].name,
                       files[order[k]].name, w, need, merged ? "merged" : "kept apart");
        }
        if (merged) continue;
        /* close [start, k) */
        g->first[count2] = start;
        g->n[count2] = k - start;
        g->pipe[count2] = cur;
        memset(&cur, 0, sizeof cur);
        count2++;
        start = k;
        if (k < n) best = warps[k];
    }
    g->count = count2;
}

/* detach: a progressive load (load_types_ex): the walk returns once every pipeline is queued; the queue's workers go on
   and pending_poll collects them (no camera-level fused groups: they need the created pipelines' statistics). */
static sg_result compile_programs(sg_context* ctx, const char* tool_dir, const char* cache_dir, const st_project* proj,
                                  comp_file* files, uint32_t count, sg_pipeline* pipes, sg_pipeline* rpipes, sg_pipeline* kpipes,
                                  sg_pipeline* link, comp_variants* draws, VkDescriptorSetLayout set1, sg_str* diag,
                                  comp_fused_groups* groups, bool detach)
{
    comp_file** list = calloc(count ? count : 1, sizeof *list);
    if (!list) return sg_fail(SG_ERROR, "out of memory");
    for (uint32_t t = 0; t < count; t++) list[t] = &files[t];
    char* modules = game_module_glsl(proj->json);
    /* compile-time clip ids of the scene (the scene module's glsl_dir part; components need them for sgAnimPlay) */
    char* clips = sg_scene_clip_defines(proj->json, proj->dir);
    /* a live (editor) game: also the joint ids of the skeletons uploaded through the API (#ifndef-guarded, so the
       scene document's own ids win) */
    char* live = g_live_joints ? sg_strdup(g_live_joints) : g_compiling_game ? sg_scene_live_joint_defines(g_compiling_game) : NULL;
    if (live) {
        sg_str both = { 0 };
        sg_str_append(&both, clips ? clips : "");
        sg_str_append(&both, live);
        free(clips);
        free(live);
        clips = sg_str_take(&both);
    }
    if (clips) {
        sg_str joined = { 0 };
        sg_str_append(&joined, modules ? modules : "");
        sg_str_append(&joined, clips);
        free(modules);
        free(clips);
        modules = sg_str_take(&joined);
    }
    sg_binding_layout bindings[SG_BINDING_MAX];
    uint32_t nb = game_binding_layout(proj->json, bindings, SG_BINDING_MAX);
    uint32_t render_order[64];
    bool accumulate;
    uint32_t render_count = plan_render_types(files, count, render_order, &accumulate);
    sg_result result = SG_OK;
    g_compile_detached = false;
    pipe_queue_begin(ctx, detach);
    detach = detach && g_pipe_queue.active;
    for (uint32_t t = 0; t < count && result != SG_ERROR; t++) {
        /* no instance in the scene: none of its programs (compile only what the scene uses) */
        if (files[t].lazy_skip) continue;
        g_pipe_group = (int32_t)t;   /* its pipelines belong to the type (progressive load) */
        g_pipe_own = files[t].net_mode == COMP_NET_LOCAL;
        char* prefix = comp_program_prefix(list, count, t);
        sg_str mg = { 0 };
        sg_str_append(&mg, modules ? modules : "");
        sg_str_append(&mg, prefix);
        free(prefix);
        for (int ev = 0; ev < COMP_EV_COUNT; ev++) {
            if (!files[t].has_event[ev]) continue;
            char* code = comp_program_code(&files[t], t, ev);
            st_pass pass;
            memset(&pass, 0, sizeof pass);
            pass.kind = ST_PASS_COMPUTE;
            snprintf(pass.name, sizeof pass.name, "%s.%s", files[t].name, comp_event_names[ev]);
            snprintf(pass.file, sizeof pass.file, "%s", files[t].rel);
            pass.code = code;
            pass.local[0] = 64; pass.local[1] = 1; pass.local[2] = 1;
            sg_str pg = { 0 };   /* OnPhysicsStep: the real sgStep* helpers and its push constants */
            if (ev == COMP_EV_PHYSICS) { sg_str_append(&pg, "#define SG_COMP_PHYSICS_STEP 1\n"); sg_str_append(&pg, mg.data ? mg.data : ""); }
            char* source = comp_prune_shared(st_pass_source(proj, &pass, ev == COMP_EV_PHYSICS ? pg.data : (mg.data ? mg.data : "")));
            sg_str_free(&pg);
            sg_spirv spv = { 0 };
            char* raw = NULL;
            sg_result r = sg_compile_glsl_ex(tool_dir ? tool_dir : "", cache_dir, source, "comp-O", pass.name, &spv, &raw);
            add_diagnostics(raw, diag);
            if (r) {
                if (!raw || !raw[0]) sg_str_appendf(diag, "%s:0: error: %s: %s\n", files[t].rel, pass.name, sg_last_error());
                if (result == SG_OK) result = r;
            } else if (ctx && pipes) {
                r = traced_compute_pipeline_create(ctx, &spv, bindings, nb, ev == COMP_EV_PHYSICS ? COMP_STEP_PUSH_BYTES : 0, set1,
                                                    &pipes[t * COMP_EV_COUNT + ev], pass.name);
                if (r) { sg_str_appendf(diag, "%s:0: error: %s: %s\n", files[t].rel, pass.name, sg_last_error()); if (result == SG_OK) result = r; }
            }
            free(raw);
            sg_spirv_free(&spv);
            free(source);
            free(code);
        }
        sg_str_free(&mg);
        if (files[t].has_render && result != SG_ERROR) {
            bool selected = false;
            for (uint32_t k = 0; k < render_count; k++) selected |= render_order[k] == t;
            char* rprefix = comp_render_prefix(list, count, t);
            sg_str rg = { 0 };
            sg_str_append(&rg, modules ? modules : "");
            sg_str_append(&rg, rprefix);
            free(rprefix);
            char* code = comp_render_code(&files[t], t);
            st_pass pass;
            memset(&pass, 0, sizeof pass);
            pass.kind = ST_PASS_IMAGE;
            pass.custom_main = true;
            snprintf(pass.name, sizeof pass.name, "%s.OnRenderPixel", files[t].name);
            snprintf(pass.file, sizeof pass.file, "%s", files[t].rel);
            pass.code = code;
            char* source = comp_prune_shared(st_pass_source(proj, &pass, rg.data ? rg.data : ""));
            sg_spirv spv = { 0 };
            char* raw = NULL;
            sg_result r = sg_compile_glsl_ex(tool_dir ? tool_dir : "", cache_dir, source, "frag-O", pass.name, &spv, &raw);
            add_diagnostics(raw, diag);
            if (r) {
                if (!raw || !raw[0]) sg_str_appendf(diag, "%s:0: error: %s: %s\n", files[t].rel, pass.name, sg_last_error());
                if (result == SG_OK) result = r;
            } else if (ctx && rpipes && selected) {
                /* accumulate: the trace bounds' vertex program (the fullscreen triangle, or the pass's rect of tiles) */
                const sg_spirv* vertex = accumulate ? trace_vertex(tool_dir, cache_dir, diag) : NULL;
                r = accumulate && !vertex ? SG_ERROR
                  : render_pipeline(ctx, &spv, bindings, nb, set1, files[t].uses_opaque_depth, accumulate,
                                    &rpipes[t * COMP_RPIPES + (accumulate ? 1 : 0)], pass.name, 24, vertex);
                if (r) { sg_str_appendf(diag, "%s:0: error: %s: %s\n", files[t].rel, pass.name, sg_last_error()); if (result == SG_OK) result = r; }
            }
            free(raw);
            sg_spirv_free(&spv);
            free(source);
            free(code);
            sg_str_free(&rg);
        }
        if (files[t].has_up && result != SG_ERROR) {
            char* uprefix = comp_program_prefix(list, count, t);
            sg_str ug = { 0 };
            sg_str_append(&ug, modules ? modules : "");
            sg_str_append(&ug, uprefix);
            free(uprefix);
            char* code = comp_up_code(&files[t], t);
            st_pass pass;
            memset(&pass, 0, sizeof pass);
            pass.kind = ST_PASS_COMPUTE;
            snprintf(pass.name, sizeof pass.name, "%s.OnUpAt", files[t].name);
            snprintf(pass.file, sizeof pass.file, "%s", files[t].rel);
            pass.code = code;
            pass.local[0] = 64; pass.local[1] = 1; pass.local[2] = 1;
            char* source = comp_prune_shared(st_pass_source(proj, &pass, ug.data ? ug.data : ""));
            sg_spirv spv = { 0 };
            char* raw = NULL;
            sg_result r = sg_compile_glsl_ex(tool_dir ? tool_dir : "", cache_dir, source, "comp-O", pass.name, &spv, &raw);
            add_diagnostics(raw, diag);
            if (r) {
                if (!raw || !raw[0]) sg_str_appendf(diag, "%s:0: error: %s: %s\n", files[t].rel, pass.name, sg_last_error());
                if (result == SG_OK) result = r;
            } else if (ctx && rpipes) {
                r = traced_compute_pipeline_create(ctx, &spv, bindings, nb, COMP_UP_PUSH_BYTES, set1, &rpipes[t * COMP_RPIPES + 2], pass.name);
                if (r) { sg_str_appendf(diag, "%s:0: error: %s: %s\n", files[t].rel, pass.name, sg_last_error()); if (result == SG_OK) result = r; }
            }
            free(raw);
            sg_spirv_free(&spv);
            free(source);
            free(code);
            sg_str_free(&ug);
        }
        if (files[t].has_particle && result != SG_ERROR) {
            /* OnParticle: one thread per particle slot (comp_particle_code), dispatched by src/particles in its simulation */
            char* pprefix = comp_program_prefix(list, count, t);
            sg_str pg = { 0 };
            sg_str_append(&pg, "#define SG_PARTICLE_HOOK_PROGRAM 1\n");
            sg_str_append(&pg, modules ? modules : "");
            sg_str_append(&pg, pprefix);
            free(pprefix);
            char* code = comp_particle_code(&files[t], t);
            st_pass pass;
            memset(&pass, 0, sizeof pass);
            pass.kind = ST_PASS_COMPUTE;
            snprintf(pass.name, sizeof pass.name, "%s.OnParticle", files[t].name);
            snprintf(pass.file, sizeof pass.file, "%s", files[t].rel);
            pass.code = code;
            pass.local[0] = 256; pass.local[1] = 1; pass.local[2] = 1;
            char* source = comp_prune_shared(st_pass_source(proj, &pass, pg.data ? pg.data : ""));
            sg_spirv spv = { 0 };
            char* raw = NULL;
            sg_result r = sg_compile_glsl_ex(tool_dir ? tool_dir : "", cache_dir, source, "comp-O", pass.name, &spv, &raw);
            add_diagnostics(raw, diag);
            if (r) {
                if (!raw || !raw[0]) sg_str_appendf(diag, "%s:0: error: %s: %s\n", files[t].rel, pass.name, sg_last_error());
                if (result == SG_OK) result = r;
            } else if (ctx && rpipes) {
                r = traced_compute_pipeline_create(ctx, &spv, bindings, nb, COMP_PARTICLE_PUSH_BYTES, set1, &rpipes[t * COMP_RPIPES + 6], pass.name);
                if (r) { sg_str_appendf(diag, "%s:0: error: %s: %s\n", files[t].rel, pass.name, sg_last_error()); if (result == SG_OK) result = r; }
            }
            free(raw);
            sg_spirv_free(&spv);
            free(source);
            free(code);
            sg_str_free(&pg);
        }
        if (files[t].has_audio && result != SG_ERROR) {
            /* OnAudio: one thread per sample of the block (comp_audio_code), dispatched in the frame (audio_render) */
            char* aprefix = comp_prefix_ex(list, count, t, COMP_PROG_AUDIO);
            sg_str ag = { 0 };
            sg_str_append(&ag, modules ? modules : "");
            sg_str_append(&ag, aprefix);
            free(aprefix);
            char* code = comp_audio_code(&files[t], t);
            st_pass pass;
            memset(&pass, 0, sizeof pass);
            pass.kind = ST_PASS_COMPUTE;
            snprintf(pass.name, sizeof pass.name, "%s.OnAudio", files[t].name);
            snprintf(pass.file, sizeof pass.file, "%s", files[t].rel);
            pass.code = code;
            pass.local[0] = 64; pass.local[1] = 1; pass.local[2] = 1;
            char* source = comp_prune_shared(st_pass_source(proj, &pass, ag.data ? ag.data : ""));
            sg_spirv spv = { 0 };
            char* raw = NULL;
            sg_result r = sg_compile_glsl_ex(tool_dir ? tool_dir : "", cache_dir, source, "comp-O", pass.name, &spv, &raw);
            add_diagnostics(raw, diag);
            if (r) {
                if (!raw || !raw[0]) sg_str_appendf(diag, "%s:0: error: %s: %s\n", files[t].rel, pass.name, sg_last_error());
                if (result == SG_OK) result = r;
            } else if (ctx && rpipes) {
                r = traced_compute_pipeline_create(ctx, &spv, bindings, nb, COMP_AUDIO_PUSH_BYTES, set1, &rpipes[t * COMP_RPIPES + 5], pass.name);
                if (r) { sg_str_appendf(diag, "%s:0: error: %s: %s\n", files[t].rel, pass.name, sg_last_error()); if (result == SG_OK) result = r; }
            }
            free(raw);
            sg_spirv_free(&spv);
            free(source);
            free(code);
            sg_str_free(&ag);
        }
        if (files[t].has_screen && result != SG_ERROR) {
            char* sprefix = comp_prefix_ex(list, count, t, COMP_PROG_SCREEN);
            sg_str sgl = { 0 };
            sg_str_append(&sgl, modules ? modules : "");
            sg_str_append(&sgl, sprefix);
            free(sprefix);
            char name[160];
            snprintf(name, sizeof name, "%s.Screen", files[t].name);
            sg_spirv fspv = { 0 };
            sg_result r = compile_stage(tool_dir, cache_dir, proj, sgl.data, comp_screen_code(&files[t], t), name, files[t].rel, "frag-O", &fspv, diag);
            sg_str_free(&sgl);
            if (r) { if (result == SG_OK) result = r; }
            else if (ctx && rpipes) {
                sg_binding_layout b[SG_BINDING_MAX];
                uint32_t n = 0;
                for (uint32_t i = 0; i < nb && n < SG_BINDING_MAX - 3; i++) b[n++] = bindings[i];
                b[n++] = (sg_binding_layout){ COMP_BINDING_FRAME, SG_BIND_UNIFORM_BUFFER };
                b[n++] = (sg_binding_layout){ COMP_BINDING_SCENE_COLOR, SG_BIND_SAMPLED_IMAGE };
                b[n++] = (sg_binding_layout){ COMP_BINDING_SCENE_DEPTH, SG_BIND_SAMPLED_IMAGE };
                sg_spirv vs = { (uint32_t*)sg_spv_fullscreen_vert, sizeof sg_spv_fullscreen_vert };
                sg_graphics_desc d = {
                    .vs = &vs, .fs = &fspv, .bindings = b, .binding_count = n,
                    .color_formats = { SG_SCENE_FORMAT_HDR }, .color_count = 1, .depth_format = VK_FORMAT_UNDEFINED,
                    .topology = VK_PRIMITIVE_TOPOLOGY_TRIANGLE_LIST, .cull = VK_CULL_MODE_NONE, .set1 = set1,
                    .set2 = g_copts.view_layout,   /* G-buffer mode: the view's G-buffer and history */
                };
                r = traced_graphics_pipeline_create(ctx, &d, &rpipes[t * COMP_RPIPES + 4], name, "screen");
                if (r) { sg_str_appendf(diag, "%s:0: error: %s: %s\n", files[t].rel, name, sg_last_error()); if (result == SG_OK) result = r; }
            }
            sg_spirv_free(&fspv);
        }
        if (files[t].message_count && result != SG_ERROR) {
            char* mprefix = comp_program_prefix(list, count, t);
            sg_str mgl = { 0 };
            sg_str_append(&mgl, modules ? modules : "");
            sg_str_append(&mgl, mprefix);
            free(mprefix);
            char name[160];
            snprintf(name, sizeof name, "%s.Messages", files[t].name);
            sg_result r = compile_compute(ctx, tool_dir, cache_dir, proj, mgl.data, comp_message_code(&files[t], t), name, files[t].rel,
                                          bindings, nb, 0, set1, rpipes ? &rpipes[t * COMP_RPIPES + 3] : NULL, diag);
            if (r && result == SG_OK) result = r;
            sg_str_free(&mgl);
        }
        if ((files[t].kernel_count || files[t].has_body_hook || files[t].has_screen || files[t].has_render) && result != SG_ERROR) {
            char* kprefix = comp_program_prefix(list, count, t);
            sg_str kg = { 0 };
            sg_str_append(&kg, modules ? modules : "");
            sg_str_append(&kg, kprefix);
            free(kprefix);
            /* [Kernel] functions: one program each, with the kernel's workgroup size. AfterOpaque kernels: the frame
               constants and (G-buffer mode) the view set too (COMP_PROG_KERNEL_VIEW) */
            uint32_t kn = 0;
            char* vprefix = NULL;
            sg_str vg = { 0 };
            /* kernels run after their stage's Prelude: they load the frame invariants it computed (gsc wrappers);
               lifecycle events, the Prelude itself and everything else evaluate them */
            sg_str klg = { 0 };
            sg_str_append(&klg, kg.data ? kg.data : "");
            sg_str_append(&klg, "#define SG_LOAD_FRAME_INVARIANTS 1\n");
            for (uint32_t k = 0; k < files[t].method_count && result != SG_ERROR; k++) {
                const comp_method* m = &files[t].methods[k];
                if (m->kind != COMP_METHOD_KERNEL || kn >= COMP_MAX_KERNELS) continue;
                char name[160];
                snprintf(name, sizeof name, "%s.%s", files[t].name, m->name);
                sg_result r;
                if (m->stage == COMP_STAGE_AFTER_OPAQUE) {
                    if (!vprefix) {
                        vprefix = comp_prefix_ex(list, count, t, COMP_PROG_KERNEL_VIEW);
                        sg_str_append(&vg, modules ? modules : "");
                        sg_str_append(&vg, vprefix);
                        sg_str_append(&vg, "#define SG_LOAD_FRAME_INVARIANTS 1\n");
                    }
                    sg_binding_layout vb[SG_BINDING_MAX];
                    uint32_t vn = 0;
                    for (uint32_t i = 0; i < nb && vn < SG_BINDING_MAX - 1; i++) vb[vn++] = bindings[i];
                    vb[vn++] = (sg_binding_layout){ COMP_BINDING_FRAME, SG_BIND_UNIFORM_BUFFER };
                    /* this render's sun shadow map (sgpu_draw.glsl SG_HAS_SUN_SHADOW: volumetric light) */
                    if (vn < SG_BINDING_MAX) vb[vn++] = (sg_binding_layout){ COMP_BINDING_SHADOW_MAP, SG_BIND_SAMPLED_IMAGE };
                    g_compute_set2 = g_copts.view_layout;
                    r = compile_compute_local(ctx, tool_dir, cache_dir, proj, vg.data, comp_kernel_code(&files[t], t, k), name, files[t].rel,
                                              vb, vn, 0, set1, m->local, kpipes ? &kpipes[t * COMP_MAX_KERNELS + kn] : NULL, diag);
                    g_compute_set2 = VK_NULL_HANDLE;
                } else if (m->stage == COMP_STAGE_PRELUDE) {
                    /* the Prelude evaluates the frame invariants that every other compute program loads (gsc wrappers) */
                    sg_str pg = { 0 };
                    sg_str_append(&pg, kg.data ? kg.data : "");
                    sg_str_append(&pg, "#define SG_PRELUDE_PROGRAM 1\n");
                    r = compile_compute_local(ctx, tool_dir, cache_dir, proj, pg.data, comp_kernel_code(&files[t], t, k), name, files[t].rel,
                                              bindings, nb, 0, set1, m->local, kpipes ? &kpipes[t * COMP_MAX_KERNELS + kn] : NULL, diag);
                    sg_str_free(&pg);
                } else
                    r = compile_compute_local(ctx, tool_dir, cache_dir, proj, klg.data, comp_kernel_code(&files[t], t, k), name, files[t].rel,
                                              bindings, nb, 0, set1, m->local, kpipes ? &kpipes[t * COMP_MAX_KERNELS + kn] : NULL, diag);
                if (r && result == SG_OK) result = r;
                kn++;
            }
            free(vprefix);
            sg_str_free(&vg);
            sg_str_free(&klg);
            /* OnPhysicsBody: the physics substep's push constants and the real sgStep* helpers */
            if (files[t].has_body_hook && result != SG_ERROR) {
                sg_str bg = { 0 };
                sg_str_append(&bg, "#define SG_COMP_PHYSICS_STEP 1\n");
                sg_str_append(&bg, kg.data ? kg.data : "");
                char name[160];
                snprintf(name, sizeof name, "%s.OnPhysicsBody", files[t].name);
                sg_result r = compile_compute(ctx, tool_dir, cache_dir, proj, bg.data, comp_body_code(&files[t], t), name, files[t].rel,
                                              bindings, nb, COMP_STEP_PUSH_BYTES, set1, rpipes ? &rpipes[t * COMP_RPIPES + 7] : NULL, diag);
                if (r && result == SG_OK) result = r;
                sg_str_free(&bg);
            }
            /* the draw gate of a type with screen / traced passes */
            if ((files[t].has_screen || files[t].has_render) && result != SG_ERROR) {
                char name[160];
                snprintf(name, sizeof name, "%s.DrawGate", files[t].name);
                sg_result r = compile_compute(ctx, tool_dir, cache_dir, proj, kg.data, comp_gate_code(&files[t], t), name, files[t].rel,
                                              bindings, nb, COMP_GATE_PUSH_BYTES, set1, rpipes ? &rpipes[t * COMP_RPIPES + 8] : NULL, diag);
                if (r && result == SG_OK) result = r;
            }
            /* the trace bounds of a traced type: this render's camera (the frame constants, AfterOpaque kernels' prefix) */
            if (files[t].has_render && files[t].has_trace_bounds && accumulate && result != SG_ERROR) {
                char* tprefix = comp_prefix_ex(list, count, t, COMP_PROG_KERNEL_VIEW);
                sg_str tg = { 0 };
                sg_str_append(&tg, modules ? modules : "");
                sg_str_append(&tg, tprefix);
                free(tprefix);
                sg_binding_layout vb[SG_BINDING_MAX];
                uint32_t vn = 0;
                for (uint32_t i = 0; i < nb && vn < SG_BINDING_MAX - 1; i++) vb[vn++] = bindings[i];
                vb[vn++] = (sg_binding_layout){ COMP_BINDING_FRAME, SG_BIND_UNIFORM_BUFFER };
                char name[160];
                snprintf(name, sizeof name, "%s.TraceBounds", files[t].name);
                g_compute_set2 = g_copts.view_layout;
                sg_result r = compile_compute(ctx, tool_dir, cache_dir, proj, tg.data, comp_trace_bounds_code(&files[t], t), name, files[t].rel,
                                              vb, vn, COMP_TRACE_PUSH_BYTES, set1, rpipes ? &rpipes[t * COMP_RPIPES + 9] : NULL, diag);
                g_compute_set2 = VK_NULL_HANDLE;
                if (r && result == SG_OK) result = r;
                sg_str_free(&tg);
            }
            sg_str_free(&kg);
        }
    }
    g_pipe_group = -1;
    /* the traced passes' generic resolve (link[COMP_LINK_RESOLVE]), compiled from the plan's last rendering type (its
       cache key), whether or not that type is compiled: it is shared by every type that accumulates */
    if (accumulate && render_count && result != SG_ERROR) {
        uint32_t t = render_order[render_count - 1];
        char* rprefix = comp_render_prefix(list, count, t);
        sg_str rg = { 0 };
        sg_str_append(&rg, modules ? modules : "");
        sg_str_append(&rg, rprefix);
        free(rprefix);
        char name[160];
        snprintf(name, sizeof name, "%s.Resolve", files[t].name);
        sg_spirv resolve_spv = { 0 };
        sg_result r = compile_stage(tool_dir, cache_dir, proj, rg.data, comp_render_resolve_code(&files[t], t),
                                    name, files[t].rel, "frag-O", &resolve_spv, diag);
        if (!r && ctx && link) {
            r = render_pipeline(ctx, &resolve_spv, bindings, nb, set1, false, false, &link[COMP_LINK_RESOLVE], name, 24, NULL);
            if (r) sg_str_appendf(diag, "%s:0: error: %s: %s\n", files[t].rel, name, sg_last_error());
        }
        if (r && result == SG_OK) result = r;
        sg_spirv_free(&resolve_spv);
        sg_str_free(&rg);
    }
    bool any_draws = false;
    for (uint32_t t = 0; t < count; t++) any_draws |= files[t].has_mesh_draw;
    if (any_draws && result != SG_ERROR) {
        sg_result r;
        if (draws) r = compile_draws(ctx, tool_dir, cache_dir, proj, files, list, count, modules, bindings, nb, set1, draws, true, diag);
        else {
            comp_variants vs;
            r = compile_draws(ctx, tool_dir, cache_dir, proj, files, list, count, modules, bindings, nb, set1, &vs, false, diag);
        }
        if (r && result == SG_OK) result = r;
    }
    /* the fused traced programs: every traced type's level in one pass (link[4], the continuation levels) and the camera
       level's groups (plan_fused_groups) */
    if (groups) memset(groups, 0, sizeof *groups);
    /* the fused pass runs only while every planned type is listed (fused_ready): not with one left uncompiled */
    bool plan_compiled = true;
    for (uint32_t k = 0; k < render_count; k++) plan_compiled &= !files[render_order[k]].lazy_skip;
    if (accumulate && plan_compiled && result != SG_ERROR && comp_render_fusable(list, render_order, render_count) && !fuse_disabled()) {
        if (compile_fused(ctx, tool_dir, cache_dir, proj, modules, list, count, files, render_order, render_count, 0, bindings, nb, set1,
                          link ? &link[4] : NULL) && ctx && link) {
            sg_str names = { 0 };
            for (uint32_t k = 0; k < render_count; k++) sg_str_appendf(&names, "%s%s", k ? ", " : "", files[render_order[k]].name);
            sg_log(ctx, SG_LOG_INFO, "components: fused traced pass built (%u types: %s)", render_count, names.data ? names.data : "");
            sg_str_free(&names);
        }
    }
    /* the fused screen passes (compile_screen_groups) */
    if (groups && result != SG_ERROR)
        compile_screen_groups(ctx, tool_dir, cache_dir, proj, modules, list, count, files, bindings, nb, set1, groups);
    bool any_gate = false;
    for (uint32_t t = 0; t < count; t++) any_gate |= files[t].has_screen || files[t].has_render;
    if (any_gate && result != SG_ERROR) {
        char* shared = comp_shared_glsl(list, count);
        sg_str gg = { 0 };
        sg_str_append(&gg, modules ? modules : "");
        sg_str_append(&gg, shared);
        free(shared);
        sg_result r = compile_compute(ctx, tool_dir, cache_dir, proj, gg.data, comp_gate_args_code(), "components.DrawGateArgs", "components",
                                      bindings, nb, 16, set1, link ? &link[2] : NULL, diag);
        if (r && result == SG_OK) result = r;
        /* the trace bounds' tile words (comp.h), when a traced type has TraceBounds */
        bool any_bounds = false;
        for (uint32_t t = 0; t < count; t++) any_bounds |= files[t].has_render && files[t].has_trace_bounds;
        if (any_bounds && accumulate && result != SG_ERROR) {
            r = compile_compute(ctx, tool_dir, cache_dir, proj, gg.data, comp_trace_tiles_code(), "components.TraceTiles", "components",
                                bindings, nb, COMP_TRACE_TILES_PUSH_BYTES, set1, link ? &link[5] : NULL, diag);
            if (r && result == SG_OK) result = r;
        }
        sg_str_free(&gg);
    }
    bool any_count_kernel = false;
    for (uint32_t t = 0; t < count; t++) for (uint32_t k = 0; k < files[t].method_count; k++) {
        const comp_method* method = &files[t].methods[k];
        any_count_kernel |= method->kind == COMP_METHOD_KERNEL && method->count_field >= 0
            && (method->threads + method->local - 1) / method->local >= COMP_KERNEL_INDIRECT_MIN_GROUPS;
    }
    if (any_count_kernel && result != SG_ERROR) {
        sg_result r = compile_compute(ctx, tool_dir, cache_dir, proj, modules, comp_kernel_args_code(), "components.KernelArgs", "components",
                                      bindings, nb, COMP_KERNEL_ARGS_PUSH_BYTES, set1, link ? &link[3] : NULL, diag);
        if (r && result == SG_OK) result = r;
    }
    bool any_messages = false;
    for (uint32_t t = 0; t < count; t++) any_messages |= files[t].message_count > 0;
    if (any_messages && result != SG_ERROR) {
        char* shared = comp_shared_glsl(list, count);
        sg_str lg = { 0 };
        sg_str_append(&lg, modules ? modules : "");
        sg_str_append(&lg, shared);
        free(shared);
        sg_result r = compile_compute(ctx, tool_dir, cache_dir, proj, lg.data, comp_link_code(), "components.MessageLink", "components",
                                      bindings, nb, 0, set1, link, diag);
        if (r && result == SG_OK) result = r;
        /* OnCollisionStart / OnCollisionStop listeners: the collide program (link[1]) */
        bool any_collide = false;
        for (uint32_t t = 0; t < count; t++) any_collide |= files[t].has_collision[0] || files[t].has_collision[1];
        if (any_collide && result != SG_ERROR) {
            r = compile_compute(ctx, tool_dir, cache_dir, proj, lg.data, comp_collide_code(list, count), "components.Collide", "components",
                                bindings, nb, COMP_COLLIDE_PUSH_BYTES, set1, link ? &link[1] : NULL, diag);
            if (r && result == SG_OK) result = r;
        }
        sg_str_free(&lg);
    }
    if (detach && result == SG_OK) {
        /* progressive: the walk is done, the workers go on; the caller collects the pipelines as they finish */
        pipe_queue_detach();
        g_compile_detached = g_pipe_queue.detached;
        free(modules);
        free(list);
        return SG_OK;
    }
    if (g_pipe_queue.active) { sg_result r = pipe_queue_flush(diag); if (r && result == SG_OK) result = r; }
    pipe_queue_end();
    /* the camera level's groups, opt-in (the driver may round a merged program differently): after the queue, so the
       per-type pipelines exist and their statistics can be read */
    if (result == SG_OK && groups && link && link[4].pipeline && fuse_groups())
        plan_fused_groups(ctx, tool_dir, cache_dir, proj, modules, list, count, files, render_order, render_count, rpipes,
                          bindings, nb, set1, groups);
    free(modules);
    free(list);
    if (result != SG_OK && ctx && pipes)
        for (uint32_t i = 0; i < count * COMP_EV_COUNT; i++) sg_pipeline_destroy(ctx, &pipes[i]);
    if (result != SG_OK && ctx && rpipes)
        for (uint32_t i = 0; i < count * COMP_RPIPES; i++) sg_pipeline_destroy(ctx, &rpipes[i]);
    if (result != SG_OK && ctx && link) for (int i = 0; i < COMP_LINK_PIPES; i++) sg_pipeline_destroy(ctx, &link[i]);
    if (result != SG_OK && ctx && groups) fused_groups_destroy(ctx, groups);
    if (result != SG_OK && ctx && kpipes)
        for (uint32_t i = 0; i < count * COMP_MAX_KERNELS; i++) sg_pipeline_destroy(ctx, &kpipes[i]);
    if (result != SG_OK && ctx && draws)
        for (uint32_t q = 0; q < draws->count; q++) destroy_draw_variant(ctx, &draws->v[q]);
    return result;
}

/* compile_programs with asynchronous GLSL compiles (compile.c): the walk queues every cache miss to the glslang pool
   and goes on, pipeline creation waits for each module it needs, so glslang, the driver and the walk all overlap. A
   failed compile makes the walk fail at pipeline creation; it is then rerun synchronously, which reports the
   diagnostics exactly as before. No compilers (a shipped game) or SGPU_COMPILE_ASYNC=0: the synchronous walk. */
static sg_result compile_programs_async(sg_context* ctx, const char* tool_dir, const char* cache_dir, const st_project* proj,
                                        comp_file* files, uint32_t count, sg_pipeline* pipes, sg_pipeline* rpipes, sg_pipeline* kpipes,
                                        sg_pipeline* link, comp_variants* draws, VkDescriptorSetLayout set1, sg_str* diag,
                                        comp_fused_groups* groups, bool detach)
{
    const char* env = getenv("SGPU_COMPILE_ASYNC");
    if (!tool_dir || !tool_dir[0] || !cache_dir || !cache_dir[0] || (env && env[0] == '0'))
        return compile_programs(ctx, tool_dir, cache_dir, proj, files, count, pipes, rpipes, kpipes, link, draws, set1, diag, groups, detach);
    const size_t diag_len = diag ? diag->len : 0;
    sg_compile_async_begin();
    sg_result r = compile_programs(ctx, tool_dir, cache_dir, proj, files, count, pipes, rpipes, kpipes, link, draws, set1, diag, groups, detach);
    sg_compile_async_end();
    if (!ctx) sg_compile_async_wait();   /* SPIR-V only (precompile): every module in the cache before returning */
    /* a detached (progressive) walk: its glslang failures surface as failed pipelines (pending_poll reports them) */
    if (sg_compile_async_failures() && !(r == SG_OK && g_compile_detached)) {
        if (r == SG_OK) {   /* (unreachable with a context: the failed module fails its pipeline) */
            if (ctx && pipes) for (uint32_t i = 0; i < count * COMP_EV_COUNT; i++) sg_pipeline_destroy(ctx, &pipes[i]);
            if (ctx && rpipes) for (uint32_t i = 0; i < count * COMP_RPIPES; i++) sg_pipeline_destroy(ctx, &rpipes[i]);
            if (ctx && kpipes) for (uint32_t i = 0; i < count * COMP_MAX_KERNELS; i++) sg_pipeline_destroy(ctx, &kpipes[i]);
            if (ctx && link) for (int i = 0; i < COMP_LINK_PIPES; i++) sg_pipeline_destroy(ctx, &link[i]);
            if (ctx && groups) fused_groups_destroy(ctx, groups);
            if (ctx && draws) for (uint32_t q = 0; q < draws->count; q++) destroy_draw_variant(ctx, &draws->v[q]);
        }
        if (diag && diag->data) { diag->len = diag_len; diag->data[diag_len] = 0; }
        r = compile_programs(ctx, tool_dir, cache_dir, proj, files, count, pipes, rpipes, kpipes, link, draws, set1, diag, groups, false);
    }
    return r;
}

/* ------------------------------------------------------------------ texture properties
 *
 * Texture / DataTexture fields hold a slot of one array of COMP_MAX_TEXTURES combined image samplers (set 1, binding 0
 * of every component program). Slot 0 is a 1x1 black stand-in (empty or missing paths). Slots are append-only, so an
 * instance's slot never changes meaning; the set is created update-after-bind, and a new slot is written while frames
 * in flight can't be using it. Files load through the Shadertoy channel loader (textures.c): images as RGBA8 UNORM
 * (no sRGB decode, no flip, mipmapped), .bin data as RGBA32F. */

static const char* attr_string(const comp_field* f, const char* name)
{
    for (int a = 0; a < f->attr_count; a++)
        if (strcmp(f->attrs[a].name, name) == 0 && f->attrs[a].argc >= 1) return f->attrs[a].args[0];
    return NULL;
}

/* the slots of the texture set: all of them, or what the iOS simulator's GPU can bind (core.h SG_SIM_IMAGE_ARRAY) */
static uint32_t comp_tex_slots(const comp_state* st)
{
    return st->ctx->core->split_image_set ? SG_SIM_IMAGE_ARRAY : COMP_MAX_TEXTURES;
}

static sg_result textures_init(comp_state* st)
{
    VkDevice dev = st->ctx->device;
    VkDescriptorBindingFlags bf[2] = { VK_DESCRIPTOR_BINDING_UPDATE_AFTER_BIND_BIT | VK_DESCRIPTOR_BINDING_UPDATE_UNUSED_WHILE_PENDING_BIT |
                                       VK_DESCRIPTOR_BINDING_PARTIALLY_BOUND_BIT,
                                       VK_DESCRIPTOR_BINDING_UPDATE_AFTER_BIND_BIT | VK_DESCRIPTOR_BINDING_UPDATE_UNUSED_WHILE_PENDING_BIT |
                                       VK_DESCRIPTOR_BINDING_PARTIALLY_BOUND_BIT };
    VkDescriptorSetLayoutBindingFlagsCreateInfo bfi = { .sType = VK_STRUCTURE_TYPE_DESCRIPTOR_SET_LAYOUT_BINDING_FLAGS_CREATE_INFO,
                                                       .bindingCount = 2, .pBindingFlags = bf };
    /* binding 0: every slot as a sampler; binding 1: the same slots as storage images, for kernels writing "image:" textures */
    VkDescriptorSetLayoutBinding b[2] = {
        { 0, VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER, comp_tex_slots(st),
          VK_SHADER_STAGE_COMPUTE_BIT | VK_SHADER_STAGE_VERTEX_BIT | VK_SHADER_STAGE_FRAGMENT_BIT, NULL },
        { 1, VK_DESCRIPTOR_TYPE_STORAGE_IMAGE, comp_tex_slots(st), VK_SHADER_STAGE_COMPUTE_BIT, NULL } };
    VkDescriptorSetLayoutCreateInfo lci = { .sType = VK_STRUCTURE_TYPE_DESCRIPTOR_SET_LAYOUT_CREATE_INFO, .pNext = &bfi,
                                            .flags = VK_DESCRIPTOR_SET_LAYOUT_CREATE_UPDATE_AFTER_BIND_POOL_BIT, .bindingCount = 2, .pBindings = b };
    SG_VK(vkCreateDescriptorSetLayout(dev, &lci, NULL, &st->tex_layout));
    sg_pipeline_dump_set_layout(st->tex_layout, &lci);
    VkDescriptorPoolSize ps[2] = { { VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER, comp_tex_slots(st) }, { VK_DESCRIPTOR_TYPE_STORAGE_IMAGE, comp_tex_slots(st) } };
    VkDescriptorPoolCreateInfo pci = { .sType = VK_STRUCTURE_TYPE_DESCRIPTOR_POOL_CREATE_INFO,
                                       .flags = VK_DESCRIPTOR_POOL_CREATE_UPDATE_AFTER_BIND_BIT, .maxSets = 1, .poolSizeCount = 2, .pPoolSizes = ps };
    SG_VK(vkCreateDescriptorPool(dev, &pci, NULL, &st->tex_pool));
    VkDescriptorSetAllocateInfo ai = { .sType = VK_STRUCTURE_TYPE_DESCRIPTOR_SET_ALLOCATE_INFO, .descriptorPool = st->tex_pool,
                                       .descriptorSetCount = 1, .pSetLayouts = &st->tex_layout };
    SG_VK(vkAllocateDescriptorSets(dev, &ai, &st->tex_set));
    /* every slot starts as the black stand-in */
    sg_image* black = st_texture_black(st->ctx, &st->tex_cache, ST_CH_TEXTURE);
    VkSampler samp = sg_sampler_get(st->ctx, &(sg_sampler_desc){ VK_FILTER_NEAREST, VK_SAMPLER_MIPMAP_MODE_NEAREST, VK_SAMPLER_ADDRESS_MODE_CLAMP_TO_EDGE, false });
    VkDescriptorImageInfo ii[COMP_MAX_TEXTURES];
    for (uint32_t i = 0; i < COMP_MAX_TEXTURES; i++) ii[i] = (VkDescriptorImageInfo){ samp, black->view, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL };
    VkWriteDescriptorSet w = { .sType = VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET, .dstSet = st->tex_set, .dstBinding = 0, .descriptorCount = comp_tex_slots(st),
                               .descriptorType = VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER, .pImageInfo = ii };
    vkUpdateDescriptorSets(dev, 1, &w, 0, NULL);
    /* the storage side: a 1x1 RGBA32F stand-in in every slot */
    sg_image_desc sd = { .width = 1, .height = 1, .depth = 1, .mips = 1, .layers = 1, .format = COMP_IMAGE_FORMAT,
                         .usage = VK_IMAGE_USAGE_STORAGE_BIT, .view_type = VK_IMAGE_VIEW_TYPE_2D };
    if (sg_image_create(st->ctx, &sd, &st->store_dummy) == SG_OK) {
        VkCommandBuffer cmd;
        if (sg_immediate_begin(st->ctx, &cmd) == SG_OK) { sg_cmd_image_barrier(cmd, &st->store_dummy, VK_IMAGE_LAYOUT_GENERAL); sg_immediate_end(st->ctx, cmd); }
        VkDescriptorImageInfo si[COMP_MAX_TEXTURES];
        for (uint32_t i = 0; i < COMP_MAX_TEXTURES; i++) si[i] = (VkDescriptorImageInfo){ VK_NULL_HANDLE, st->store_dummy.view, VK_IMAGE_LAYOUT_GENERAL };
#ifdef __EMSCRIPTEN__
        for (uint32_t i = 1; i < COMP_STORE_SLOTS; i++) {
            sg_image* more = &st->store_more[i - 1];
            if (sg_image_create(st->ctx, &sd, more) != SG_OK) continue;
            if (sg_immediate_begin(st->ctx, &cmd) == SG_OK) { sg_cmd_image_barrier(cmd, more, VK_IMAGE_LAYOUT_GENERAL); sg_immediate_end(st->ctx, cmd); }
            si[i].imageView = more->view;
        }
#endif
        VkWriteDescriptorSet ws = { .sType = VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET, .dstSet = st->tex_set, .dstBinding = 1, .descriptorCount = comp_tex_slots(st),
                                    .descriptorType = VK_DESCRIPTOR_TYPE_STORAGE_IMAGE, .pImageInfo = si };
        vkUpdateDescriptorSets(dev, 1, &ws, 0, NULL);
    }
    st->tex_count = 1;
    snprintf(st->tex[0].key, sizeof st->tex[0].key, "<black>");
    st->tex[0].image = black;
    st->tex[0].sampler = samp;
    return SG_OK;
}

static void textures_destroy(comp_state* st)
{
    VkDevice dev = st->ctx->device;
    for (uint32_t i = 1; i < st->tex_count; i++)
        if (st->tex[i].owned && st->tex[i].image) { sg_image_destroy(st->ctx, st->tex[i].image); free(st->tex[i].image); st->tex[i].image = NULL; st->tex[i].owned = false; }
    if (st->store_dummy.image) sg_image_destroy(st->ctx, &st->store_dummy);
#ifdef __EMSCRIPTEN__
    for (uint32_t i = 0; i < COMP_STORE_SLOTS - 1; i++) if (st->store_more[i].image) sg_image_destroy(st->ctx, &st->store_more[i]);
    memset(st->store_more, 0, sizeof st->store_more);
#endif
    memset(&st->store_dummy, 0, sizeof st->store_dummy);
    if (st->tex_pool) vkDestroyDescriptorPool(dev, st->tex_pool, NULL);
    if (st->tex_layout) vkDestroyDescriptorSetLayout(dev, st->tex_layout, NULL);
    st->tex_pool = VK_NULL_HANDLE;
    st->tex_layout = VK_NULL_HANDLE;
    st->tex_set = VK_NULL_HANDLE;
    st_texture_cache_clear(st->ctx, &st->tex_cache, false);
    st->tex_count = 0;
}

/* Resolves a texture path like the project's other assets: absolute, the project folder, the assets root, the project
   folder's parents (st_resolve_path). A scene-only editor game (sg_game_set_components_dir) has no project folder of its
   own: the same order with the Code folder's parent and the editor's assets folder. Relative paths may use "..". */
static bool resolve_texture(comp_state* st, const char* path, char* out, size_t cap)
{
    const st_project* proj = sg_game_st_project(st->game);
    char found[ST_PATH];
    bool ok = false;
    if (st->root_dir[0]) {
        st_project* p = calloc(1, sizeof *p);   /* large: only its folders are used */
        if (!p) return false;
        snprintf(p->dir, sizeof p->dir, "%s", st->root_dir);
        snprintf(p->assets_root, sizeof p->assets_root, "%s", st->asset_dir);
        ok = st_resolve_path(p, path, found, sizeof found);
        free(p);
    } else if (proj) {
        ok = st_resolve_path(proj, path, found, sizeof found);
    } else {
        snprintf(found, sizeof found, "%s", path);
        ok = sg_file_exists(found);
    }
    if (!ok) { snprintf(out, cap, "%s", found); return false; }
    DWORD n = GetFullPathNameA(found, (DWORD)cap, out, NULL);
    if (!n || n >= cap) snprintf(out, cap, "%s", found);
    for (char* p = out; *p; p++) if (*p == '\\') *p = '/';
    return true;
}

/* A texture value that names no file but reads as a web address: "google.com", "news.ycombinator.com/item?id=1" (a host
   with a dot and a last label of letters that isn't a picture's or data file's extension, then anything) */
static bool looks_like_address(const char* s)
{
    static const char* files[] = { "png", "jpg", "jpeg", "tga", "bmp", "gif", "hdr", "exr", "bin", "dds", "ktx", "ktx2", "webp", "psd", "tif", "tiff", "glb", "gltf", "json" };
    size_t host = strcspn(s, "/?#");
    if (host == 0 || s[0] == '.' || strchr(s, ' ') || strchr(s, '\\')) return false;
    const char* dot = NULL;
    for (size_t i = 0; i < host; i++) {
        char c = s[i];
        if (!((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '-' || c == '.' || c == ':')) return false;
        if (c == '.') dot = s + i;
    }
    if (!dot) return false;
    size_t tl = (size_t)(s + host - dot - 1);
    const char* colon = memchr(dot, ':', tl);   /* (a port after the host) */
    if (colon) tl = (size_t)(colon - dot - 1);
    if (tl < 2 || tl > 24) return false;
    for (size_t i = 1; i <= tl; i++) if (!((dot[i] >= 'a' && dot[i] <= 'z') || (dot[i] >= 'A' && dot[i] <= 'Z'))) return false;
    for (size_t i = 0; i < sizeof files / sizeof *files; i++) if (strlen(files[i]) == tl && _strnicmp(dot + 1, files[i], tl) == 0) return false;
    return true;
}

/* The slot of a texture field's value (a path; "" = none). Loads the file the first time. 0 on any failure. */
static uint32_t texture_slot(comp_state* st, const comp_field* f, const char* path, const char* where, sg_str* diag)
{
    if (!path || !path[0] || !st->tex_set) return 0;
    bool data = f->type->texture == COMP_TEX_DATA;
    const char* filter = attr_string(f, "Filter");
    const char* wrap = attr_string(f, "Wrap");
    st_filter flt = data ? ST_FILTER_NEAREST : ST_FILTER_MIPMAP;
    if (filter) flt = _stricmp(filter, "nearest") == 0 ? ST_FILTER_NEAREST : _stricmp(filter, "linear") == 0 ? ST_FILTER_LINEAR : ST_FILTER_MIPMAP;
    bool repeat = !data;
    if (wrap) repeat = _stricmp(wrap, "repeat") == 0;
    if (_strnicmp(path, "image:", 6) == 0) {
        /* "image:<name>:<w>x<h>": an RGBA32F texture that kernels write (Texture.Store = sgImageStore) and every program
           samples (Filter / Wrap apply; no mips). Shared by name: every field naming it gets the same slot. Created zeroed.
           Optional ":<option>" suffixes after the size: "rgba16f" (half floats: half the memory and bandwidth, full-rate
           filtering; "rgba32f" is the default) and "aniso" (16x anisotropic filtering for SampleGrad, still without mips). */
        char name[64] = { 0 };
        unsigned w = 0, h = 0;
        const char* c = strchr(path + 6, ':');
        size_t nl = c ? (size_t)(c - (path + 6)) : 0;
        VkFormat format = COMP_IMAGE_FORMAT;
        bool aniso = false, options_ok = true;
        for (const char* opt = c ? strchr(c + 1, ':') : NULL; opt && options_ok;) {
            const char* next = strchr(opt + 1, ':');
            size_t ol = next ? (size_t)(next - (opt + 1)) : strlen(opt + 1);
            if (ol == 7 && _strnicmp(opt + 1, "rgba16f", 7) == 0) format = VK_FORMAT_R16G16B16A16_SFLOAT;
            else if (ol == 7 && _strnicmp(opt + 1, "rgba32f", 7) == 0) format = COMP_IMAGE_FORMAT;
            else if (ol == 5 && _strnicmp(opt + 1, "aniso", 5) == 0) aniso = true;
            else options_ok = false;
            opt = next;
        }
        if (!c || nl == 0 || nl >= sizeof name || !options_ok || sscanf(c + 1, "%ux%u", &w, &h) != 2 || w == 0 || h == 0 || w > 16384 || h > 16384) {
            if (diag) sg_str_appendf(diag, "%s: warning: %s '%s': expected image:<name>:<width>x<height>[:rgba16f][:aniso] (black stand-in)\n", where, f->name, path);
            return 0;
        }
        memcpy(name, path + 6, nl);
        for (uint32_t i = 1; i < st->tex_count; i++) {
            const char* k = st->tex[i].key;
            if (_strnicmp(k, "image|", 6) == 0 && _stricmp(strrchr(k, '|') + 1, name) == 0) {
                if (diag && (st->tex[i].image->width != w || st->tex[i].image->height != h))
                    sg_str_appendf(diag, "%s: warning: %s '%s': image '%s' is already %ux%u\n", where, f->name, path, name, st->tex[i].image->width, st->tex[i].image->height);
                return i;
            }
        }
        if (st->tex_count >= comp_tex_slots(st)) {
            if (diag) sg_str_appendf(diag, "%s: warning: %s: more than %d distinct textures (black stand-in)\n", where, f->name, comp_tex_slots(st) - 1);
            return 0;
        }
        sg_image* img = calloc(1, sizeof *img);
        sg_image_desc d = { .width = w, .height = h, .depth = 1, .mips = 1, .layers = 1, .format = format,
                            .usage = VK_IMAGE_USAGE_STORAGE_BIT, .view_type = VK_IMAGE_VIEW_TYPE_2D };
        VkCommandBuffer cmd;
        if (!img || sg_image_create(st->ctx, &d, img) != SG_OK) {
            free(img);
            if (diag) sg_str_appendf(diag, "%s: warning: %s '%s': can't create the image (black stand-in)\n", where, f->name, path);
            return 0;
        }
        if (sg_immediate_begin(st->ctx, &cmd) == SG_OK) {
            sg_cmd_image_barrier(cmd, img, VK_IMAGE_LAYOUT_GENERAL);
            VkClearColorValue zero = { { 0 } };
            VkImageSubresourceRange rng = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 1, 0, 1 };
            vkCmdClearColorImage(cmd, img->image, VK_IMAGE_LAYOUT_GENERAL, &zero, 1, &rng);
            sg_cmd_barrier(cmd);
            sg_immediate_end(st->ctx, cmd);
        }
        uint32_t slot = st->tex_count++;
        comp_tex_slot* t = &st->tex[slot];
        snprintf(t->key, sizeof t->key, "image|%d|%d|%s", (int)flt, (int)repeat, name);
        t->image = img;
        t->owned = true;
        t->sampler = sg_sampler_get(st->ctx, &(sg_sampler_desc){ flt == ST_FILTER_NEAREST ? VK_FILTER_NEAREST : VK_FILTER_LINEAR, VK_SAMPLER_MIPMAP_MODE_NEAREST,
                                                                 repeat ? VK_SAMPLER_ADDRESS_MODE_REPEAT : VK_SAMPLER_ADDRESS_MODE_CLAMP_TO_EDGE, false,
                                                                 aniso && flt != ST_FILTER_NEAREST ? 16.0f : 0.0f });
        VkDescriptorImageInfo ii = { t->sampler, img->view, VK_IMAGE_LAYOUT_GENERAL };
        VkDescriptorImageInfo si = { VK_NULL_HANDLE, img->view, VK_IMAGE_LAYOUT_GENERAL };
        VkWriteDescriptorSet w2[2] = {
            { .sType = VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET, .dstSet = st->tex_set, .dstBinding = 0, .dstArrayElement = slot,
              .descriptorCount = 1, .descriptorType = VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER, .pImageInfo = &ii },
            { .sType = VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET, .dstSet = st->tex_set, .dstBinding = 1, .dstArrayElement = slot,
              .descriptorCount = 1, .descriptorType = VK_DESCRIPTOR_TYPE_STORAGE_IMAGE, .pImageInfo = &si } };
        vkUpdateDescriptorSets(st->ctx->device, 2, w2, 0, NULL);
        sg_log(st->ctx, SG_LOG_INFO, "components: texture slot %u = image '%s' (%ux%u %s%s, kernels write)", slot, name, w, h,
               format == VK_FORMAT_R16G16B16A16_SFLOAT ? "RGBA16F" : "RGBA32F", aniso ? ", anisotropic" : "");
        return slot;
    }
    if (_strnicmp(path, "view:", 5) == 0) {
        /* "view:<k>": texture view k of the scene (sg_scene_view_texture: its last finished HDR image, linear) */
        char* end = NULL;
        long k = strtol(path + 5, &end, 10);
        sg_scene* scene = sg_scene_module_get(st->game);
        sg_image* img = end != path + 5 && *end == 0 && k >= 0 && k < (long)SG_SCENE_VIEWS && scene ? sg_scene_view_texture(scene, (uint32_t)k) : NULL;
        if (!img) {
            if (diag) sg_str_appendf(diag, "%s: warning: %s '%s': not a view (view:0 .. view:%u, needs the scene module; black stand-in)\n", where, f->name, path, SG_SCENE_VIEWS - 1);
            return 0;
        }
        char vkey[64];
        snprintf(vkey, sizeof vkey, "0|%d|%d|view:%ld", (int)flt, (int)repeat, k);
        for (uint32_t i = 1; i < st->tex_count; i++) if (_stricmp(st->tex[i].key, vkey) == 0) return i;
        if (st->tex_count >= comp_tex_slots(st)) {
            if (diag) sg_str_appendf(diag, "%s: warning: %s: more than %d distinct textures (black stand-in)\n", where, f->name, comp_tex_slots(st) - 1);
            return 0;
        }
        uint32_t slot = st->tex_count++;
        comp_tex_slot* t = &st->tex[slot];
        snprintf(t->key, sizeof t->key, "%s", vkey);
        t->image = img;
        t->sampler = sg_sampler_get(st->ctx, &(sg_sampler_desc){ flt == ST_FILTER_NEAREST ? VK_FILTER_NEAREST : VK_FILTER_LINEAR, VK_SAMPLER_MIPMAP_MODE_NEAREST,
                                                                 repeat ? VK_SAMPLER_ADDRESS_MODE_REPEAT : VK_SAMPLER_ADDRESS_MODE_CLAMP_TO_EDGE, false });
        VkDescriptorImageInfo ii = { t->sampler, img->view, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL };
        VkWriteDescriptorSet w = { .sType = VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET, .dstSet = st->tex_set, .dstBinding = 0, .dstArrayElement = slot,
                                   .descriptorCount = 1, .descriptorType = VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER, .pImageInfo = &ii };
        vkUpdateDescriptorSets(st->ctx->device, 1, &w, 0, NULL);
        sg_log(st->ctx, SG_LOG_INFO, "components: texture slot %u = view %ld (%ux%u RGBA16F)", slot, k, img->width, img->height);
        return slot;
    }
    /* a plain address ("https://...", "www.example.com"; "example.com" when no file has that name, below) is a
       1280x800 web page */
    char web_spec[1100];
    bool plain_web = _strnicmp(path, "http://", 7) == 0 || _strnicmp(path, "https://", 8) == 0 || _strnicmp(path, "www.", 4) == 0;
    if (plain_web) { snprintf(web_spec, sizeof web_spec, "web:1280x800:%s%s", _strnicmp(path, "www.", 4) == 0 ? "https://" : "", path); path = web_spec; }
web_page:
    if (_strnicmp(path, "web:", 4) == 0) {
        /* "web:<w>x<h>:<url>": a live web page (src/web: CEF renders it, the web module uploads its frames). One slot per
           spec; the slot number travels with the page's SG_EVENT_WEB events */
        char wkey[1100];
        snprintf(wkey, sizeof wkey, "web|%d|%d|%s", (int)flt, (int)repeat, path);
        for (uint32_t i = 1; i < st->tex_count; i++) if (strcmp(st->tex[i].key, wkey) == 0) return i;
        if (st->tex_count >= comp_tex_slots(st)) {
            if (diag) sg_str_appendf(diag, "%s: warning: %s: more than %d distinct textures (black stand-in)\n", where, f->name, comp_tex_slots(st) - 1);
            return 0;
        }
        char why[256] = { 0 };
        sg_image* img = sg_web_texture(st->game, path, st->tex_count, why, sizeof why);
        if (!img) {
            if (diag) sg_str_appendf(diag, "%s: warning: %s '%s': %s (black stand-in)\n", where, f->name, path, why);
            return 0;
        }
        uint32_t slot = st->tex_count++;
        comp_tex_slot* t = &st->tex[slot];
        snprintf(t->key, sizeof t->key, "%s", wkey);
        t->image = img;
        t->sampler = sg_sampler_get(st->ctx, &(sg_sampler_desc){ flt == ST_FILTER_NEAREST ? VK_FILTER_NEAREST : VK_FILTER_LINEAR, VK_SAMPLER_MIPMAP_MODE_NEAREST,
                                                                 repeat ? VK_SAMPLER_ADDRESS_MODE_REPEAT : VK_SAMPLER_ADDRESS_MODE_CLAMP_TO_EDGE, false });
        VkDescriptorImageInfo ii = { t->sampler, img->view, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL };
        VkWriteDescriptorSet w = { .sType = VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET, .dstSet = st->tex_set, .dstBinding = 0, .dstArrayElement = slot,
                                   .descriptorCount = 1, .descriptorType = VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER, .pImageInfo = &ii };
        vkUpdateDescriptorSets(st->ctx->device, 1, &w, 0, NULL);
        sg_log(st->ctx, SG_LOG_INFO, "components: texture slot %u = web page %s", slot, path);
        return slot;
    }
    char full[ST_PATH];
    if (!resolve_texture(st, path, full, sizeof full)) {
        if (!plain_web && looks_like_address(path)) {
            snprintf(web_spec, sizeof web_spec, "web:1280x800:https://%s", path);
            path = web_spec;
            plain_web = true;
            goto web_page;
        }
        if (diag) sg_str_appendf(diag, "%s: warning: %s '%s': file \"%s\" not found (black stand-in)\n", where, f->name, path, full);
        return 0;
    }
    char key[1100];
    snprintf(key, sizeof key, "%d|%d|%d|%s", (int)data, (int)flt, (int)repeat, full);
    for (uint32_t i = 1; i < st->tex_count; i++) if (_stricmp(st->tex[i].key, key) == 0) return i;
    if (st->tex_count >= comp_tex_slots(st)) {
        if (diag) sg_str_appendf(diag, "%s: warning: %s: more than %d distinct textures (black stand-in)\n", where, f->name, comp_tex_slots(st) - 1);
        return 0;
    }
    st_channel ch;
    memset(&ch, 0, sizeof ch);
    ch.source = ST_CH_TEXTURE;
    ch.filter = flt;
    ch.repeat = repeat;
    snprintf(ch.path, sizeof ch.path, "%s%s", data ? "data:" : "", full);
    sg_str ld = { 0 };
    /* an empty file is on its way (sgpu.h sg_game_file_changed): a slot of its own, black until it arrives */
    bool pending = sg_file_pending(full);
    sg_image* img = pending ? st_texture_black(st->ctx, &st->tex_cache, ST_CH_TEXTURE) : st_texture_get(st->ctx, &st->tex_cache, sg_game_st_project(st->game), &ch, &ld);
    bool failed = !pending && img == st_texture_black(st->ctx, &st->tex_cache, ST_CH_TEXTURE);
    if (failed) {
        if (diag) sg_str_appendf(diag, "%s: warning: %s '%s': %s", where, f->name, path, ld.data ? ld.data : "can't load (black stand-in)\n");
        sg_str_free(&ld);
        return 0;
    }
    sg_str_free(&ld);
    bool float32 = img->format == VK_FORMAT_R32G32B32A32_SFLOAT;
    sg_sampler_desc sd = { VK_FILTER_LINEAR, VK_SAMPLER_MIPMAP_MODE_NEAREST, repeat ? VK_SAMPLER_ADDRESS_MODE_REPEAT : VK_SAMPLER_ADDRESS_MODE_CLAMP_TO_EDGE, false };
    if (flt == ST_FILTER_NEAREST || float32) sd.filter = VK_FILTER_NEAREST;
    else if (flt == ST_FILTER_MIPMAP && img->mips > 1) { sd.mip = VK_SAMPLER_MIPMAP_MODE_LINEAR; sd.mipmaps = true; sd.anisotropy = 16.0f; }
    uint32_t slot = st->tex_count++;
    comp_tex_slot* t = &st->tex[slot];
    snprintf(t->key, sizeof t->key, "%s", key);
    t->image = img;
    t->sampler = sg_sampler_get(st->ctx, &sd);
    VkDescriptorImageInfo ii = { t->sampler, img->view, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL };
    VkWriteDescriptorSet w = { .sType = VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET, .dstSet = st->tex_set, .dstBinding = 0, .dstArrayElement = slot,
                               .descriptorCount = 1, .descriptorType = VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER, .pImageInfo = &ii };
    vkUpdateDescriptorSets(st->ctx->device, 1, &w, 0, NULL);
    if (pending) sg_log(st->ctx, SG_LOG_INFO, "components: texture slot %u = %s (on its way: black until it arrives)", slot, full);
    else sg_log(st->ctx, SG_LOG_INFO, "components: texture slot %u = %s (%ux%u%s)", slot, full, img->width, img->height, float32 ? " RGBA32F" : "");
    return slot;
}

/* sgpu.h sg_game_file_changed: the file of a texture slot was written (one that was on its way, or new contents for
   one already shown): every slot of that file reads it again. Between frames; waits for the frames in flight once. */
static void comp_file_changed(sg_game* game, void* state, const char* path)
{
    comp_state* st = state;
    (void)game;
    if (!path || !st || !st->tex_set) return;
    bool waited = false;
    for (uint32_t i = 1; i < st->tex_count; i++) {
        comp_tex_slot* t = &st->tex[i];
        /* a file slot's key: "<data>|<filter>|<repeat>|<full path>" */
        int data = 0, flt = 0, repeat = 0, used = 0;
        if (t->owned || sscanf(t->key, "%d|%d|%d|%n", &data, &flt, &repeat, &used) != 3 || !used) continue;
        const char* full = t->key + used;
        if (_stricmp(full, path) != 0 || sg_file_pending(full)) continue;
        st_channel ch;
        memset(&ch, 0, sizeof ch);
        ch.source = ST_CH_TEXTURE;
        ch.filter = (st_filter)flt;
        ch.repeat = repeat != 0;
        snprintf(ch.path, sizeof ch.path, "%s%s", data ? "data:" : "", full);
        sg_image old = { 0 };
        bool had = st_texture_forget(&st->tex_cache, &ch, &old);
        if (had && !waited) { sg_timeline_wait(st->ctx, sg_timeline_last_submitted(st->ctx)); waited = true; }
        sg_str ld = { 0 };
        sg_image* img = st_texture_get(st->ctx, &st->tex_cache, sg_game_st_project(st->game), &ch, &ld);
        if (img == st_texture_black(st->ctx, &st->tex_cache, ST_CH_TEXTURE))
            sg_log(st->ctx, SG_LOG_WARN, "components: texture slot %u: %s", i, ld.data ? ld.data : "can't load (black)");
        sg_str_free(&ld);
        bool float32 = img->format == VK_FORMAT_R32G32B32A32_SFLOAT;
        sg_sampler_desc sd = { VK_FILTER_LINEAR, VK_SAMPLER_MIPMAP_MODE_NEAREST, repeat ? VK_SAMPLER_ADDRESS_MODE_REPEAT : VK_SAMPLER_ADDRESS_MODE_CLAMP_TO_EDGE, false };
        if (flt == ST_FILTER_NEAREST || float32) sd.filter = VK_FILTER_NEAREST;
        else if (flt == ST_FILTER_MIPMAP && img->mips > 1) { sd.mip = VK_SAMPLER_MIPMAP_MODE_LINEAR; sd.mipmaps = true; sd.anisotropy = 16.0f; }
        /* every slot of this file (other filters share the image through the cache) */
        t->image = img;
        t->sampler = sg_sampler_get(st->ctx, &sd);
        VkDescriptorImageInfo ii = { t->sampler, img->view, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL };
        VkWriteDescriptorSet w = { .sType = VK_STRUCTURE_TYPE_WRITE_DESCRIPTOR_SET, .dstSet = st->tex_set, .dstBinding = 0, .dstArrayElement = i,
                                   .descriptorCount = 1, .descriptorType = VK_DESCRIPTOR_TYPE_COMBINED_IMAGE_SAMPLER, .pImageInfo = &ii };
        vkUpdateDescriptorSets(st->ctx->device, 1, &w, 0, NULL);
        if (had) sg_image_destroy(st->ctx, &old);
        sg_log(st->ctx, SG_LOG_INFO, "components: texture slot %u = %s (%ux%u, arrived)", i, full, img->width, img->height);
    }
}

/* the path a texture slot was loaded from ("" for slot 0) */
static const char* texture_slot_path(comp_state* st, uint32_t slot)
{
    if (slot == 0 || slot >= st->tex_count) return "";
    const char* k = st->tex[slot].key;
    for (int bars = 0; *k && bars < 3; k++) if (*k == '|') bars++;
    return k;
}

static void bind_textures(comp_state* st, VkCommandBuffer cmd, VkPipelineBindPoint bp, sg_pipeline* p)
{
    if (st->tex_set && p->layout) vkCmdBindDescriptorSets(cmd, bp, p->layout, 1, 1, &st->tex_set, 0, NULL);
}

/* set 2 of screen / AfterOpaque programs compiled in G-buffer mode: this render's view set (scene.h) */
static void bind_view_set(comp_state* st, VkCommandBuffer cmd, VkPipelineBindPoint bp, sg_pipeline* p, const sg_scene_hook_info* info)
{
    if (st->gbuffer && info && info->view_set && p->layout) vkCmdBindDescriptorSets(cmd, bp, p->layout, 2, 1, &info->view_set, 0, NULL);
}

/* ---- dispatch scheduling (src/game/sched.h): the lifecycle events and [Kernel] functions of a tick or frame are one
   batch. Each dispatch's reads and writes come from its SPIR-V (src/core/spv_access.h) resolved to this module's
   resources: a type's instance block per field (SgCompBuf_<T>._sgD.<Field>), its [Local] block per field, each
   [Buffer] field, the message blocks, texture slots (sampled and storage images of set 1, the slot traced to the
   Texture field it is read from and resolved to the slots that field holds) and everything else as one engine
   resource. Dispatches without a conflict run concurrently; dependent ones keep their order and barrier. */
enum { SR_MEM = 0, SR_IMG = 2 };
#define SR_ENGINE     0xE11E0001u   /* engine memory and storage descriptors (aliasing unknown: one resource) */
#define SR_TABLE      0xE11E0003u   /* the scene's side tables for bones, clips and rays, reached through an address: one resource for each block type (sched_table) */
#define SR_ENGINE_IMG 0xE11E0002u   /* images outside the component texture set */
#define SR_TEX        0xE11E0003u   /* component texture slots: l1 = slot + 1 */
#define SR_KARGS      0xE11E0004u   /* indirect kernel records: l1 = record + 1 */
#define SR_FRAME_USER 0xE11E0006u   /* GPU#'s frame invariants buffer: l1 = type window + 1 */
#define SR_INST       0xE11E0005u   /* the scene's per-entity records (kind SETS): l1 = member, l2 = owning type + 1 */
#define SR_MAX        512u

static void sched_hash_type(comp_rt* rt)
{
    char name[160];
    snprintf(name, sizeof name, "SgCompBuf_%s", rt->f.name);
    rt->sh_buf = sg_access_hash(name);
    snprintf(name, sizeof name, "SgCompLBuf_%s", rt->f.name);
    rt->sh_lbuf = sg_access_hash(name);
    for (uint32_t k = 0; k < rt->f.field_count && k < COMP_MAX_FIELDS; k++) {
        const comp_field* fl = &rt->f.fields[k];
        if (fl->buffer) { snprintf(name, sizeof name, "SgCompB_%s_%s", rt->f.name, fl->name); rt->sh_bfield[k] = sg_access_hash(name); }
        else rt->sh_bfield[k] = 0;
    }
}

static bool sched_comp_walk(const comp_state* st, uint32_t root)
{
    if (root == st->sh_msg[0] || root == st->sh_msg[1] || root == st->sh_msg[2]) return true;
    for (uint32_t t = 0; t < st->type_count; t++) {
        const comp_rt* rt = &st->types[t];
        if (root == rt->sh_buf || root == rt->sh_lbuf) return true;
        for (uint32_t k = 0; k < rt->f.field_count && k < COMP_MAX_FIELDS; k++) if (rt->sh_bfield[k] == root) return true;
    }
    return false;
}

static void sched_own_add(comp_state* st, uint32_t hash)
{
    if (!hash) { st->sh_own_zero = true; return; }
    uint32_t i = hash & st->sh_own_mask;
    while (st->sh_own[i] && st->sh_own[i] != hash) i = (i + 1) & st->sh_own_mask;
    st->sh_own[i] = hash;
}

/* the same answer as sched_comp_walk without the walk. It is asked for every access of every dispatch, several times a
   frame: with 131 types the walk took more than half of the main thread's time */
static void sched_own_make(comp_state* st)
{
    uint32_t most = 3, size = 64;
    for (uint32_t t = 0; t < st->type_count; t++) most += 2 + st->types[t].f.field_count;
    while (size < most * 2) size *= 2;
    free(st->sh_own);
    st->sh_own = calloc(size, sizeof *st->sh_own);
    st->sh_own_mask = size - 1;
    st->sh_own_zero = false;
    st->sh_own_types = st->types;
    st->sh_own_count = st->type_count;
    if (!st->sh_own) return;
    for (int i = 0; i < 3; i++) sched_own_add(st, st->sh_msg[i]);
    for (uint32_t t = 0; t < st->type_count; t++) {
        const comp_rt* rt = &st->types[t];
        sched_own_add(st, rt->sh_buf);
        sched_own_add(st, rt->sh_lbuf);
        for (uint32_t k = 0; k < rt->f.field_count && k < COMP_MAX_FIELDS; k++) sched_own_add(st, rt->sh_bfield[k]);
    }
}

/* The blocks of sgpu_scene.glsl and sgpu_raytrace.glsl whose addresses come from the scene's table (binding 23,
   SgSceneSkinTable) and nowhere else: each has buffers of its own (scene_skin.c, scene_ray.c), nothing else is ever
   read or written through them, and they are bound nowhere. So what reads bones needn't wait for what draws a
   screen. Two blocks of one type may be two buffers (pose and frames): they count as one. 0 = none of them.
   own: one of sgpu_anim.glsl's SgOwn... blocks, through which an Animate reaches the bones of the GameObject it runs
   on and no others, so the Animates of GameObjects that aren't the same needn't wait for one another (the same
   buffer as the plain block, and whoever reads anybody's bones waits for all of them).
   SGPU_SCHED_TABLES=0: as before, an address may lead anywhere (sched_loose) */
static uint32_t sched_table(uint32_t root, bool* own)
{
    static const char* const names[] = { "SgSkinBuf", "SgMat4Buf", "SgPoseBuf", "SgAnimBuf", "SgSkeletonBuf", "SgJointInfoBuf", "SgClipBuf", "SgBoneMotionBuf", "SgRagdollBoneBuf",
                                         "SgRayMeshBuf", "SgRayGeomBuf", "SgFrameBuf",
                                         "SgOwnSkinBuf", "SgOwnMat4Buf", "SgOwnPoseBuf", "SgOwnAnimBuf", "SgOwnMotionBuf" };
    static const uint8_t of[] = { 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 1, 2, 3, 4, 8 };   /* which buffer: the own ones are the same */
    enum { PLAIN = 12 };
    enum { COUNT = sizeof names / sizeof *names };
    static uint32_t hash[COUNT];
    if (!hash[0]) for (uint32_t i = COUNT; i-- > 0;) hash[i] = sg_access_hash(names[i]);
    for (uint32_t i = 0; i < COUNT; i++) if (hash[i] == root) { *own = i >= PLAIN; return of[i]; }
    return 0;
}

static bool sched_comp_block(const comp_state* st, uint32_t root)
{
    if (!st->sh_own || st->sh_own_types != st->types || st->sh_own_count != st->type_count) return sched_comp_walk(st, root);
    if (!root) return st->sh_own_zero;
    for (uint32_t i = root & st->sh_own_mask; st->sh_own[i]; i = (i + 1) & st->sh_own_mask) if (st->sh_own[i] == root) return true;
    return false;
}

/* a Texture field's slots (all instances); false = unknown (any slot) */
static bool sched_field_slots(comp_state* st, uint32_t root, uint32_t field, uint64_t mask[COMP_TEX_WORDS])
{
    const char* why = "not a component block";
    const comp_rt* rt = NULL;
    for (uint32_t t = 0; t < st->type_count && !rt; t++) if (st->types[t].sh_buf == root) rt = &st->types[t];
    if (rt) {
        why = rt->tex_dynamic ? "a program may write the type's Texture fields" : "not a Texture field";
        for (uint32_t k = 0; k < rt->tex_n && !rt->tex_dynamic && k < COMP_SCHED_TEX_FIELDS; k++)
            if (rt->tex_field[k] == field) { for (uint32_t w = 0; w < COMP_TEX_WORDS; w++) mask[w] = rt->tex_mask[k][w]; return true; }
    }
    if (sg_sched_trace_level() >= 2) {
        static uint64_t logged[256];
        static uint32_t nlogged;
        uint64_t key = (uint64_t)root << 32 | field;
        bool seen = false;
        for (uint32_t i = 0; i < nlogged; i++) seen |= logged[i] == key;
        if (!seen && nlogged < 256) {
            logged[nlogged++] = key;
            const char* fname = "?";
            for (uint32_t k = 0; rt && k < rt->f.field_count; k++) if (sg_access_hash(rt->f.fields[k].name) == field) fname = rt->f.fields[k].name;
            sg_log(st->ctx, SG_LOG_INFO, "sched: texture slots of %s.%s unknown: %s", rt ? rt->f.name : "?", fname, why);
        }
    }
    return false;
}

/* (after a rebuild) the name hashes, and the types whose Texture fields some program may write: their slots are not
   known on the CPU */
static void sched_name(void* user, const sg_sched_res* r, char* buf, size_t cap);
static bool sched_sets(void* user, uint32_t a, uint32_t b)
{
    comp_state* st = user;
    if (!st->share || a > st->share_n || b > st->share_n) return true;
    return st->share[(a - 1) * st->share_n + (b - 1)] != 0;
}
static void sched_prepare(comp_state* st)
{
    if (!st->sched) { st->sched = sg_sched_create(); sg_sched_set_namer(st->sched, sched_name, st); sg_sched_set_sets(st->sched, sched_sets, st); }
    if (!st->sched_dirty) return;
    st->sched_dirty = false;
    st->sh_msg[0] = sg_access_hash("SgCompMsgBuf");
    st->sh_msg[1] = sg_access_hash("SgCompHeads");
    st->sh_msg[2] = sg_access_hash("SgCompMap");
    st->sh_instances = sg_access_hash("sg_instances");
    st->sh_slot = sg_access_hash("_sgSlot");
    st->sh_flags = sg_access_hash("flags");
    st->sh_frame_user = sg_access_hash("SgFrameUserW");
    st->sched_rpcs = false;
    for (uint32_t t = 0; t < st->type_count; t++) {
        comp_rt* rt = &st->types[t];
        rt->sh_emitters = !rt->f.code || strstr(rt->f.code, "sgParticlesSet") || strstr(rt->f.code, "sgParticlesClear") || strstr(rt->f.code, "sg_pq");
        rt->sh_ui_shared = !rt->f.code || strstr(rt->f.code, "sgGsx") || strstr(rt->f.code, "sgNetSet") || strstr(rt->f.code, "sg_ui[");
        for (uint32_t m = 0; m < rt->f.method_count; m++) if (rt->f.methods[m].kind == COMP_METHOD_RPC) st->sched_rpcs = true;
    }
    /* which types share a GameObject (their own-transform accesses touch the same records) */
    free(st->share);
    st->share_n = st->type_count;
    st->share = calloc((size_t)st->share_n * st->share_n + 1, 1);
    for (uint32_t a = 0; a < st->type_count && st->share; a++)
        for (uint32_t b = a; b < st->type_count; b++) {
            const comp_rt* x = &st->types[a], *y = &st->types[b];
            bool shared = a == b;
            for (uint32_t i = 0; i < x->count && !shared; i++) {
                if (!x->ents || !y->ents) { shared = true; break; }
                for (uint32_t j = 0; j < y->count && !shared; j++) shared = x->ents[i] && x->ents[i] == y->ents[j];
            }
            st->share[a * st->share_n + b] = st->share[b * st->share_n + a] = shared;
        }
    for (uint32_t t = 0; t < st->type_count; t++) { sched_hash_type(&st->types[t]); st->types[t].tex_dynamic = st->types[t].tex_n > COMP_SCHED_TEX_FIELDS; }
    sched_own_make(st);
    for (uint32_t t = 0; t < st->type_count; t++) {
        const comp_rt* w = &st->types[t];
        const sg_pipeline* ps[COMP_EV_COUNT + COMP_MAX_KERNELS];
        uint32_t np = 0;
        for (int e = 0; e < COMP_EV_COUNT; e++) ps[np++] = &w->pipe[e];
        for (int k = 0; k < COMP_MAX_KERNELS; k++) ps[np++] = &w->kpipe[k];
        for (uint32_t i = 0; i < np; i++) {
            const sg_access* a = ps[i]->access;
            if (!ps[i]->pipeline) continue;
            for (uint32_t j = 0; a && j < a->count; j++) {
                const sg_access_item* it = &a->items[j];
                if (it->kind != SG_ACC_MEM || !(it->flags & SG_ACC_WRITE)) continue;
                for (uint32_t u = 0; u < st->type_count; u++) {
                    comp_rt* rt = &st->types[u];
                    if (rt->sh_buf != it->root || !rt->tex_n) continue;
                    if (!it->l2) rt->tex_dynamic = true;
                    for (uint32_t k = 0; k < rt->tex_n; k++) if (rt->tex_field[k] == it->l2) rt->tex_dynamic = true;
                }
            }
        }
    }
}

/* trace names of this module's resources */
static void sched_name(void* user, const sg_sched_res* r, char* buf, size_t cap)
{
    comp_state* st = user;
    if (r->root == SR_ENGINE) { if (r->l1) snprintf(buf, cap, "buffer binding %u%s", r->l1 - 1, r->l2 ? " (a member)" : ""); else snprintf(buf, cap, "engine memory"); return; }
    if (r->root == SR_TABLE) { snprintf(buf, cap, "side table %u of %s", r->l1, r->l2 && r->l2 <= st->type_count ? st->types[r->l2 - 1].f.name : "any"); return; }
    if (r->root == SR_INST) { snprintf(buf, cap, "GameObjects of %s (%s)", r->l2 && r->l2 <= st->type_count ? st->types[r->l2 - 1].f.name : "any", r->l1 ? "a member" : "all"); return; }
    if (r->root == SR_ENGINE_IMG) { snprintf(buf, cap, "engine image"); return; }
    if (r->root == SR_TEX) { if (r->l1) snprintf(buf, cap, "texture slot %u '%s'", r->l1 - 1, r->l1 - 1 < st->tex_count ? st->tex[r->l1 - 1].key : "?"); else snprintf(buf, cap, "texture slots (any)"); return; }
    if (r->root == SR_FRAME_USER) { if (r->l1) snprintf(buf, cap, "frame invariants window %u", r->l1 - 1); else snprintf(buf, cap, "frame invariants (all)"); return; }
    if (r->root == SR_KARGS) { snprintf(buf, cap, "kernel record %u", r->l1 - 1); return; }
    if (r->root == st->sh_msg[0] || r->root == st->sh_msg[1] || r->root == st->sh_msg[2]) { snprintf(buf, cap, "messages"); return; }
    for (uint32_t t = 0; t < st->type_count; t++) {
        const comp_rt* rt = &st->types[t];
        const char* field = r->l2 ? "?" : "*";
        for (uint32_t k = 0; k < rt->f.field_count && r->l2; k++) if (sg_access_hash(rt->f.fields[k].name) == r->l2) field = rt->f.fields[k].name;
        if (r->root == rt->sh_buf) { snprintf(buf, cap, "%s.%s", rt->f.name, r->l1 ? field : "*"); return; }
        if (r->root == rt->sh_lbuf) { snprintf(buf, cap, "%s[Local].%s", rt->f.name, r->l1 ? field : "*"); return; }
        for (uint32_t k = 0; k < rt->f.field_count && k < COMP_MAX_FIELDS; k++)
            if (rt->sh_bfield[k] == r->root) { snprintf(buf, cap, "%s[Buffer].%s", rt->f.name, rt->f.fields[k].name); return; }
    }
    snprintf(buf, cap, "%08x.%08x.%08x", r->root, r->l1, r->l2);
}

static uint32_t sched_resolve(comp_state* st, const sg_access* a, sg_sched_res* out, uint32_t n, bool* opaque)
{
    if (!a || a->opaque) { *opaque = true; return n; }
    for (uint32_t i = 0; i < a->count; i++) {
        const sg_access_item* it = &a->items[i];
        if (n + 1 >= SR_MAX) { *opaque = true; return n; }
        uint8_t fl = it->flags;
        if (it->kind == SG_ACC_MEM) {
            if (it->root == st->sh_frame_user) {
                /* GPU#'s frame invariants: one window of COMP_FRAME_USER_WORDS_PER_TYPE words per type (Prelude kernels write
                   their own); a word offset that is not a known constant means the whole buffer */
                bool known = it->slot_count > 0;
                for (uint32_t s = 0; s < it->slot_count; s++) known &= it->slots[s].root == 0;
                for (uint32_t s = 0; known && s < it->slot_count; s++) {
                    uint32_t lo = it->slots[s].value / COMP_FRAME_USER_WORDS_PER_TYPE;
                    uint32_t hi = (it->slots[s].field ? it->slots[s].field - 1u : it->slots[s].value) / COMP_FRAME_USER_WORDS_PER_TYPE;
                    for (uint32_t w = lo; w <= hi && known; w++) {
                        if (n + 1 >= SR_MAX || hi - lo > 64) { known = false; break; }
                        out[n++] = (sg_sched_res){ SR_MEM, fl, 0, SR_FRAME_USER, w + 1, 0 };
                    }
                }
                /* a Prelude kernel (gsc-generated) writes only its own type's window, SG_FRAME_BASE_<T> onwards
                   (comp_codegen.c): an offset the summary cannot pin down stays inside it */
                if (!known && st->sched_window) out[n++] = (sg_sched_res){ SR_MEM, fl, 0, SR_FRAME_USER, st->sched_window, 0 };
                else if (!known) out[n++] = (sg_sched_res){ SR_MEM, fl, 0, SR_FRAME_USER, 0, 0 };
                continue;
            }
            /* a message is added to a list, too, and before they are applied they are put in the order of their keys
               (event, sender's type, instance, number: comp_codegen.c sgMsgLess), so in which order they were added
               doesn't matter. Not with an [Rpc] in the game: the net module sends those as they lie there */
            if (st->sched_adds && !st->sched_rpcs && it->root == st->sh_msg[0]) fl |= SG_SCHED_ADDS;
            if (sched_comp_block(st, it->root)) { out[n++] = (sg_sched_res){ SR_MEM, fl, 0, it->root, it->l1, it->l2 }; continue; }
            bool own_bones = false;
            const uint32_t table = st->sched_own ? sched_table(it->root, &own_bones) : 0;
            if (table) { out[n++] = (sg_sched_res){ SG_SCHED_KIND_SETS, fl, 0, SR_TABLE, table, own_bones ? st->sched_type : 0 }; continue; }
            /* engine memory through a raw address: may be any engine buffer, the scene's records included */
            out[n++] = (sg_sched_res){ SR_MEM, fl, 0, SR_ENGINE, 0, 0 };
            out[n++] = (sg_sched_res){ SG_SCHED_KIND_SETS, fl, 0, SR_INST, 0, 0 };
            continue;
        }
        if (it->kind == SG_ACC_DESC) {
            if (it->l1 == st->sh_instances) {
                /* the scene's per-entity records: an index read from instances' own _sgSlot fields touches only those
                   types' GameObjects (resolved to entity sets), any other index all of them */
                bool own = it->slot_count > 0;
                /* (the constant SG_NONE, a slot variable's first value, is no record at all) */
#define NO_RECORD(s) (st->sched_own && !(s).root && !(s).field && (s).value == UINT32_MAX)
                for (uint32_t s = 0; s < it->slot_count && own; s++) own = NO_RECORD(it->slots[s]) || (it->slots[s].root && it->slots[s].field == st->sh_slot);
                /* (as before sgSetOwnVisible: who shows or hides itself might be anybody) */
                if (!st->sched_own && fl & SG_ACC_WRITE && it->l2 == st->sh_flags) own = false;
                for (uint32_t s = 0; own && s < it->slot_count; s++) {
                    if (NO_RECORD(it->slots[s])) continue;
                    uint32_t set = 0;
                    for (uint32_t t = 0; t < st->type_count && !set; t++) if (st->types[t].sh_buf == it->slots[s].root) set = t + 1;
                    if (n + 1 >= SR_MAX) { *opaque = true; return n; }
                    out[n++] = (sg_sched_res){ SG_SCHED_KIND_SETS, fl, 0, SR_INST, it->l2, set };
                }
                if (!own) out[n++] = (sg_sched_res){ SG_SCHED_KIND_SETS, fl, 0, SR_INST, it->l2, 0 };
                continue;
            }
            /* other storage buffers: per buffer (bindings of one buffer are one), per member pair */
            uint32_t b = it->root & 0xFFFFu, set = it->root >> 16;
            uint32_t canon = set == 0 && b < 64 && st->canon[b] ? st->canon[b] : (it->root + 1);
            uint32_t part = it->l1 && it->l2 ? (it->l1 * 16777619u) ^ it->l2 : 0;
            /* the events (sgEmit) and what is asked of the particles (sgParticleRequest, binding 26): each takes its
               place by the counter and writes only there, and what is read beside it (how much there is room for, which
               emitter is whose) doesn't change meanwhile. Nobody reads what the others have added. (A type that
               changes an emitter itself, sgParticlesSet... and sgParticlesClear, writes what others may write too: it waits) */
            /* (binding 25, the UI: a screen keeps its own context and writes into places it reserves; in which order they
               are drawn, and who has the keyboard, is decided afterwards, ui_order.comp. Not with GSX trees, and not
               what gives the net region words others read) */
            if (st->sched_adds && set == 0 && b == 25u && st->sched_type && !st->types[st->sched_type - 1].sh_ui_shared) fl |= SG_SCHED_ADDS;
            if (st->sched_adds && set == 0 && (b == SG_BINDING_EVENTS || (b == 26u && st->sched_type && !st->types[st->sched_type - 1].sh_emitters))) fl |= SG_SCHED_ADDS;
            out[n++] = (sg_sched_res){ SR_MEM, fl, 0, SR_ENGINE, canon, part ? part : 0 };
            continue;
        }
        /* images: the component texture set (set 1: sampled 0, storage 1) per slot */
        if (it->root != (1u << 16 | 0u) && it->root != (1u << 16 | 1u)) { out[n++] = (sg_sched_res){ SR_IMG, fl, 0, SR_ENGINE_IMG, 0, 0 }; continue; }
        uint64_t mask[COMP_TEX_WORDS] = { 0 };
        bool known = it->slot_count > 0;
        for (uint32_t s = 0; s < it->slot_count && known; s++) {
            const sg_access_slot* sl = &it->slots[s];
            if (!sl->root) {
                uint32_t hi = sl->field ? sl->field - 1u : sl->value;   /* a constant or a range of them */
                if (hi >= COMP_MAX_TEXTURES) { known = false; continue; }
                for (uint32_t v = sl->value; v <= hi; v++) mask[v >> 6] |= 1ull << (v & 63);
                continue;
            }
            uint64_t m[COMP_TEX_WORDS];
            if (!sched_field_slots(st, sl->root, sl->field, m)) known = false;
            else for (uint32_t w = 0; w < COMP_TEX_WORDS; w++) mask[w] |= m[w];
        }
        if (!known) { out[n++] = (sg_sched_res){ SR_IMG, fl, 0, SR_TEX, 0, 0 }; continue; }
        for (uint32_t s = 0; s < COMP_MAX_TEXTURES; s++) {
            if (!(mask[s >> 6] >> (s & 63) & 1)) continue;
            if (n + 1 >= SR_MAX) { *opaque = true; return n; }
            out[n++] = (sg_sched_res){ SR_IMG, fl, 0, SR_TEX, s + 1, 0 };
        }
    }
    return n;
}

/* SGPU_SCHED_TRACE=2: each program's access summary, once */
static void sched_dump(comp_state* st, const sg_pipeline* p, const char* name)
{
    if (sg_sched_trace_level() < 2) return;
    static VkPipeline dumped[1024];
    static uint32_t ndumped;
    for (uint32_t i = 0; i < ndumped; i++) if (dumped[i] == p->pipeline) return;
    if (ndumped >= 1024) return;
    dumped[ndumped++] = p->pipeline;
    char* text = malloc(16384);
    if (text) { sg_access_describe(p->access, text, 16384); sg_log(st->ctx, SG_LOG_INFO, "sched: %s: %s", name, text); free(text); }
}

typedef struct sched_dispatch {
    comp_state*  st;
    sg_pipeline* pipe;
    uint32_t     g[3];
    sg_buffer*   args;
    VkDeviceSize offset;
    uint32_t     push_bytes;
    uint8_t      push[64];
} sched_dispatch;

static void record_dispatch(void* user, VkCommandBuffer cmd, const void* payload)
{
    (void)user;
    const sched_dispatch* d = payload;
    bind_textures(d->st, cmd, VK_PIPELINE_BIND_POINT_COMPUTE, d->pipe);
    sg_game_dispatch_ex(d->st->game, cmd, d->pipe, d->push_bytes ? d->push : NULL, d->push_bytes, d->g[0], d->g[1], d->g[2],
                        d->args, d->offset, false);
}

/* one dispatch with sg_game_dispatch's binds into the open batch (recorded at once with a barrier when none is open);
   extra = engine-made resources beside the program's own */
static void sched_begin(comp_state* st, VkCommandBuffer cmd);
static void sched_end(comp_state* st);
static void sched_dispatch_add(comp_state* st, VkCommandBuffer cmd, sg_pipeline* p, const void* push, uint32_t push_bytes,
                               uint32_t gx, uint32_t gy, uint32_t gz, sg_buffer* args, VkDeviceSize offset, const char* name,
                               bool profile, const sg_sched_res* extra, uint32_t nextra, bool resolve)
{
    sched_dispatch d = { st, p, { gx, gy, gz }, args, offset, push_bytes, { 0 } };
    if (push_bytes > sizeof d.push) return;
    sched_prepare(st);
    if (!st->sched) return;
    bool solo = !sg_sched_open(st->sched);   /* outside a batch: on its own, with its barrier */
    if (solo) sched_begin(st, cmd);
    if (push_bytes) memcpy(d.push, push, push_bytes);
    sg_sched_res res[SR_MAX];
    bool opaque = false;
    uint32_t n = resolve ? sched_resolve(st, p->access, res, 0, &opaque) : 0;
    for (uint32_t i = 0; i < nextra && n < SR_MAX; i++) res[n++] = extra[i];
    if (resolve) sched_dump(st, p, name);
    char why[300];
    if (opaque && sg_sched_tracing()) { snprintf(why, sizeof why, "%s{%s}", name, p->access ? p->access->why : "no summary"); name = why; }
    sg_sched_add(st->sched, record_dispatch, NULL, &d, sizeof d, name, profile, res, n, opaque);
    if (!args) sg_sched_direct(st->sched);
    if (solo) sched_end(st);
}

/* rollback re-simulates ticks that already ran: a //@ net local type isn't rewound, so its tick code must not run again
   (it would apply its effects twice: spawns, physics commands, counters) */
static bool comp_skip_resim(const comp_state* st, const comp_rt* rt)
{
    return rt->f.net_mode == COMP_NET_LOCAL && sg_game_resimulating(st->game);
}

static void dispatch(comp_state* st, VkCommandBuffer cmd, comp_rt* rt, int ev)
{
    if (!rt->has[ev] || !rt->count || !rt->pipe[ev].pipeline) return;
    if ((ev == COMP_EV_FIXED || ev == COMP_EV_START || ev == COMP_EV_PHYSICS) && comp_skip_resim(st, rt)) return;
    /* the profiler is opt-in and emits no queries when disabled */
    char name[160];
    snprintf(name, sizeof name, "event:%s.%s", rt->f.name, comp_event_names[ev]);
    st->sched_type = (uint32_t)(rt - st->types) + 1;
    sched_dispatch_add(st, cmd, &rt->pipe[ev], NULL, 0, (rt->count + 63) / 64, 1, 1, NULL, 0, name, true, NULL, 0, true);
    st->sched_type = 0;
}

/* the indirect records: one 16-byte record per (type, kernel), so the kernels of one batch never share one */
static bool kernel_args_buffer(comp_state* st)
{
    VkDeviceSize need = (VkDeviceSize)(st->type_count ? st->type_count : 1) * COMP_MAX_KERNELS * 16;
    if (st->kernel_args.buffer && st->kernel_args.size >= need) return true;
    if (st->kernel_args.buffer) retire(st, &st->kernel_args, NULL);
    return sg_buffer_create(st->ctx, need, VK_BUFFER_USAGE_INDIRECT_BUFFER_BIT | SG_BUFFER_USAGE_WEB_ATOMICS, SG_MEM_GPU, &st->kernel_args) == SG_OK;
}

static bool kernel_indirect(comp_state* st, VkCommandBuffer cmd, comp_rt* rt, uint32_t record, const comp_method* method, sg_pipeline* pipeline,
                            const char* name)
{
    if (st->kernel_indirect_off || method->count_field < 0 || !st->link_pipe[3].pipeline
        || (method->threads + method->local - 1) / method->local < COMP_KERNEL_INDIRECT_MIN_GROUPS) return false;
    if ((uint32_t)method->count_field >= rt->f.field_count) return false;
    const comp_field* field = &rt->f.fields[method->count_field];
    uint32_t count_stride = field->local ? rt->f.local_size : rt->f.struct_size;
    const sg_buffer* count_buffer = field->local ? &rt->lbuf : &rt->buf;
    if (!field->type || (field->type->base != COMP_INT && field->type->base != COMP_UINT) || field->type->comps != 1
        || field->array_len || field->buffer || field->shared || count_stride < 4 || field->offset > count_stride - 4
        || (field->offset & 3u) || (count_stride & 3u) || rt->f.struct_size < 16 || (rt->f.struct_size & 3u)
        || !rt->buf.address || !count_buffer->address || rt->buf.size < (VkDeviceSize)rt->count * rt->f.struct_size
        || count_buffer->size < (VkDeviceSize)rt->count * count_stride) return false;
    if (st->kernel_args.size < (VkDeviceSize)(record + 1) * 16) return false;   /* sized in sched_begin */
    VkDeviceSize at = (VkDeviceSize)record * 16;
    struct {
        uint64_t instances, counts, args;
        uint32_t instance_stride, count_stride, count_offset, count, threads, local, required_flags, signed_count;
    } push = {
        rt->buf.address, count_buffer->address, st->kernel_args.address + at,
        rt->f.struct_size / 4, count_stride / 4, field->offset / 4, rt->count,
        method->threads, method->local, COMP_FLAG_ALIVE | COMP_FLAG_ENABLED | (rt->f.has_event[COMP_EV_START] ? COMP_FLAG_STARTED : 0),
        field->type->base == COMP_INT,
    };
    _Static_assert(sizeof push == COMP_KERNEL_ARGS_PUSH_BYTES, "comp_codegen.c SgKernelArgsPush");
    /* the args program reads the instance words (flags) and the count field through raw addresses and writes this
       kernel's record; the kernel reads the record as its dispatch size */
    sg_sched_res args_res[3] = {
        { SR_MEM, SG_ACC_READ, 0, rt->sh_buf, 0, 0 },
        { SR_MEM, SG_ACC_READ, 0, field->local ? rt->sh_lbuf : rt->sh_buf, 0, 0 },
        { SR_MEM, SG_ACC_WRITE, 0, SR_KARGS, record + 1, 0 },
    };
    char args_name[180];
    snprintf(args_name, sizeof args_name, "%s.args", name);
    sched_dispatch_add(st, cmd, &st->link_pipe[3], &push, sizeof push, 1, 1, 1, NULL, 0, args_name, false, args_res, 3, false);
    sg_sched_res read_res = { SR_MEM, SG_ACC_READ, 0, SR_KARGS, record + 1, 0 };
    sched_dispatch_add(st, cmd, pipeline, NULL, 0, 0, 0, 0, &st->kernel_args, at, name, true, &read_res, 1, true);
    return true;
}

/* ---- [Kernel] functions of one stage: types in execution order, each type's kernels in file order, one dispatch of
   (ceil(Threads / Local), instances, 1) each, scheduled into the open batch so a kernel sees everything an earlier
   one wrote that it reads. Nothing runs in edit mode. */
/* Which types' Preludes a point needs (kernels_ex prelude_for): PRELUDE_FOR_ALL, PRELUDE_FOR_GRAPHICS (programs that read
   the frame user words after the last Prelude: draws, traced and screen passes, AfterOpaque kernels), or a kernel stage
   (that stage's kernels load their own type's words). */
enum { PRELUDE_FOR_ALL = -1, PRELUDE_FOR_GRAPHICS = -2 };
static bool type_wants_prelude(const comp_rt* rt, int prelude_for)
{
    if (prelude_for == PRELUDE_FOR_ALL) return true;
    if (prelude_for == PRELUDE_FOR_GRAPHICS && rt->f.has_render) return true;
    for (uint32_t q = 0; q < rt->f.method_count; q++) {
        const comp_method* m = &rt->f.methods[q];
        if (prelude_for == PRELUDE_FOR_GRAPHICS) {
            if (m->kind == COMP_METHOD_DRAW_VERTEX || m->kind == COMP_METHOD_DRAW_PIXEL || m->kind == COMP_METHOD_DRAW_RAY
                || m->kind == COMP_METHOD_DRAW_SCREEN || m->kind == COMP_METHOD_DRAW_BOUNDS
                || (m->kind == COMP_METHOD_KERNEL && m->stage == COMP_STAGE_AFTER_OPAQUE)) return true;
        } else if (m->kind == COMP_METHOD_KERNEL && m->stage == prelude_for) return true;
    }
    return false;
}

static bool editor_preview_type(const comp_state* st, const char* name)
{
    const char* p = st->editor_preview;
    size_t n = strlen(name);
    while (*p) {
        while (*p == ',' || *p == ' ') p++;
        const char* end = strchr(p, ',');
        if (!end) end = p + strlen(p);
        const char* trimmed = end;
        while (trimmed > p && trimmed[-1] == ' ') trimmed--;
        if ((size_t)(trimmed - p) == n && !memcmp(p, name, n)) return true;
        p = end;
    }
    return false;
}

static void kernels_ex(comp_state* st, VkCommandBuffer cmd, int stage, int prelude_for)
{
    sched_prepare(st);
    for (uint32_t k = 0; k < st->type_count; k++) {
        comp_rt* rt = &st->types[st->order[k]];
        if (stage == COMP_STAGE_FRAME && sg_game_is_editing(st->game) && !editor_preview_type(st, rt->f.name)) continue;
        if (!rt->f.kernel_count || !rt->count) continue;
        if ((stage == COMP_STAGE_TICK || stage == COMP_STAGE_AFTER_PHYSICS) && comp_skip_resim(st, rt)) continue;
        if (stage == COMP_STAGE_PRELUDE && !type_wants_prelude(rt, prelude_for)) continue;
        uint32_t kn = 0;
        for (uint32_t q = 0; q < rt->f.method_count && kn < COMP_MAX_KERNELS; q++) {
            const comp_method* m = &rt->f.methods[q];
            if (m->kind != COMP_METHOD_KERNEL) continue;
            uint32_t record = st->order[k] * COMP_MAX_KERNELS + kn;
            sg_pipeline* p = &rt->kpipe[kn++];
            if (m->stage != stage || !p->pipeline) continue;
            char name[160];
            snprintf(name, sizeof name, "kernel:%s.%s", rt->f.name, m->name);
            st->sched_window = m->stage == COMP_STAGE_PRELUDE && rt->f.type_id < COMP_FRAME_USER_TYPES ? rt->f.type_id + 1 : 0;
            /* a Prelude computes per type: only instance 0 works (gsc), so one instance is dispatched */
            uint32_t instances = m->stage == COMP_STAGE_PRELUDE ? 1u : rt->count;
            if (!kernel_indirect(st, cmd, rt, record, m, p, name))
                sched_dispatch_add(st, cmd, p, NULL, 0, (m->threads + m->local - 1) / m->local, instances, 1, NULL, 0, name, true, NULL, 0, true);
            st->sched_window = 0;
        }
    }
}
static void kernels(comp_state* st, VkCommandBuffer cmd, int stage) { kernels_ex(st, cmd, stage, PRELUDE_FOR_ALL); }

/* a batch: everything added until sched_end runs as early as its dependencies allow */
static void sched_canon(comp_state* st, const sg_bind* binds, uint32_t nb)
{
    memset(st->canon, 0, sizeof st->canon);
    for (uint32_t i = 0; i < nb; i++) {
        uint32_t b = binds[i].binding;
        if (b >= 64 || !binds[i].buffer) continue;
        st->canon[b] = b + 1;
        for (uint32_t k = 0; k < i; k++)
            if (binds[k].buffer && binds[k].binding < 64 && binds[k].buffer->buffer == binds[i].buffer->buffer) { st->canon[b] = st->canon[binds[k].binding]; break; }
    }
}

static void sched_begin(comp_state* st, VkCommandBuffer cmd)
{
    sched_prepare(st);
    if (!st->sched) return;
    {
        sg_bind binds[SG_BINDING_MAX];
        sched_canon(st, binds, sg_game_dispatch_binds(st->game, binds));
    }
    sg_sched_begin(st->sched, st->game, cmd);
    if (!st->kernel_indirect_off && st->link_pipe[3].pipeline) kernel_args_buffer(st);   /* (re)made between batches only */
    /* the previous batch's indirect reads of the kernel records come before this batch rewrites them */
    if (st->kernel_args.buffer) {
        VkBufferMemoryBarrier2 b = {
            .sType = VK_STRUCTURE_TYPE_BUFFER_MEMORY_BARRIER_2,
            .srcStageMask = VK_PIPELINE_STAGE_2_DRAW_INDIRECT_BIT, .srcAccessMask = VK_ACCESS_2_INDIRECT_COMMAND_READ_BIT,
            .dstStageMask = VK_PIPELINE_STAGE_2_COMPUTE_SHADER_BIT, .dstAccessMask = VK_ACCESS_2_SHADER_WRITE_BIT,
            .srcQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED, .dstQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED,
            .buffer = st->kernel_args.buffer, .offset = 0, .size = VK_WHOLE_SIZE,
        };
        VkDependencyInfo di = { .sType = VK_STRUCTURE_TYPE_DEPENDENCY_INFO, .bufferMemoryBarrierCount = 1, .pBufferMemoryBarriers = &b };
        vkCmdPipelineBarrier2(cmd, &di);
    }
}

static void sched_end(comp_state* st) { if (st->sched) sg_sched_flush(st->sched); }

/* ------------------------------------------------------------------ instances */

typedef struct old_inst { uint32_t entity, ordinal; const uint8_t* data; const uint8_t* ldata; bool matched; uint32_t index; } old_inst;

/* an entity's component list: the scene document's, or one set on a live entity (sg_game_set_entity_components) */
static const cJSON* entity_components(const sg_scene_entity* ent)
{
    return ent->json ? jget((const cJSON*)ent->json, "components") : (const cJSON*)ent->components;
}

static int32_t type_index(comp_state* st, const char* name)
{
    for (uint32_t t = 0; t < st->type_count; t++) if (strcmp(st->types[t].f.name, name) == 0) return (int32_t)t;
    return -1;
}

static uint32_t next_pow2(uint32_t v) { uint32_t p = 1; while (p < v) p <<= 1; return p; }

/* The scene's components by their type, in the scene's order within a type: rebuild makes the list once, and each type finds its own in it. (Every type went through the whole scene twice: 150 types and
   25,000 things took a second and more, at every start and at every reset.) */
typedef struct scan_row { const char* type; uint32_t entity; } scan_row;
static struct { scan_row* rows; uint32_t count; } g_scan;
static int scan_cmp(const void* a, const void* b)
{
    const scan_row* x = a; const scan_row* y = b;
    const int c = strcmp(x->type, y->type);
    return c ? c : x->entity < y->entity ? -1 : x->entity > y->entity;
}
static void scan_free(void) { free(g_scan.rows); g_scan.rows = NULL; g_scan.count = 0; }
static bool scan_make(sg_scene* scene)
{
    scan_free();
    uint32_t cap = 0;
    const uint32_t ne = scene ? sg_scene_entity_count(scene) : 0;
    for (uint32_t e = 0; e < ne; e++) {
        const cJSON* c;
        cJSON_ArrayForEach(c, entity_components(sg_scene_entity_at(scene, e))) {
            const cJSON* ty = jget(c, "type");
            if (!cJSON_IsString(ty)) continue;
            if (g_scan.count == cap) {
                cap = cap ? cap * 2 : 4096;
                scan_row* rows = realloc(g_scan.rows, (size_t)cap * sizeof *rows);
                if (!rows) { scan_free(); return false; }
                g_scan.rows = rows;
            }
            g_scan.rows[g_scan.count++] = (scan_row){ ty->valuestring, e };
        }
    }
    if (g_scan.count > 1) qsort(g_scan.rows, g_scan.count, sizeof *g_scan.rows, scan_cmp);
    return true;
}
/* where a type's rows begin; *n: how many */
static const scan_row* scan_of(const char* type, uint32_t* n)
{
    uint32_t a = 0, b = g_scan.count;
    while (a < b) { const uint32_t m = a + (b - a) / 2; if (strcmp(g_scan.rows[m].type, type) < 0) a = m + 1; else b = m; }
    uint32_t e = a;
    while (e < g_scan.count && !strcmp(g_scan.rows[e].type, type)) e++;
    *n = e - a;
    return g_scan.rows + a;
}

/* old_* describe the previous buffer of this type (may be NULL). keep_all: hot reload (copy every matching field);
   otherwise a scene change (properties from JSON, state + started flag from the old instance). */
static sg_result build_type(comp_state* st, comp_rt* rt, uint32_t t, const comp_file* old_f, const uint8_t* old_data,
                            const uint8_t* old_ldata, uint32_t old_count, bool keep_all, sg_buffer* old_bbuf, uint32_t old_bcap,
                            sg_str* diag)
{
    sg_scene* scene = sg_scene_module_get(st->game);
    const comp_file* f = &rt->f;
    uint32_t stride = f->struct_size;
    uint32_t lstride = f->local_size;   /* [Local] fields: a parallel image (0 = none) */
    /* old instances, keyed by (entity, ordinal among that entity's instances of this type) */
    old_inst* olds = calloc(old_count ? old_count : 1, sizeof *olds);
    uint32_t nold = 0;
    for (uint32_t i = 0; old_data && i < old_count; i++) {
        const uint8_t* d = old_data + (size_t)i * old_f->struct_size;
        uint32_t ent, flags;
        memcpy(&ent, d, 4);
        memcpy(&flags, d + 8, 4);
        if (!(flags & COMP_FLAG_ALIVE) || (flags & COMP_FLAG_DESTROY)) continue;
        uint32_t ord = 0;
        for (uint32_t k = 0; k < nold; k++) if (olds[k].entity == ent) ord++;
        olds[nold++] = (old_inst){ ent, ord, d, (old_ldata && old_f->local_size) ? old_ldata + (size_t)i * old_f->local_size : NULL, false, i };
    }
    /* its instances in the scene */
    uint32_t n = 0;
    const scan_row* rows = scan_of(f->name, &n);
    uint32_t cap = n + (f->has_event[COMP_EV_DESTROY] ? nold : 0);
    rt->tex_n = 0;   /* the slots of this build's instances (sched_note_slot) */
    memset(rt->tex_mask, 0, sizeof rt->tex_mask);
    uint8_t* img = calloc(cap ? cap : 1, stride);
    uint8_t* limg = calloc(cap ? cap : 1, lstride ? lstride : 16);
    if (!img || !limg) { free(img); free(limg); free(olds); return sg_fail(SG_ERROR, "out of memory"); }
    uint32_t count = 0;
    bool any_new = false;
    /* [Buffer] blocks: the old instance each new one continues (UINT32_MAX = new) */
    uint32_t* bfrom = calloc(cap ? cap : 1, 4);
    if (!bfrom) { free(img); free(limg); free(olds); return sg_fail(SG_ERROR, "out of memory"); }
    for (uint32_t row = 0; row < n; row++) {
        if (row && rows[row].entity == rows[row - 1].entity) continue;      /* (an entity with two of them: both are taken at its first row) */
        const sg_scene_entity* ent = sg_scene_entity_at(scene, rows[row].entity);
        const cJSON* comps = entity_components(ent);
        uint32_t ord = 0;
        const cJSON* c;
        cJSON_ArrayForEach(c, comps) {
            const cJSON* ty = jget(c, "type");
            if (!cJSON_IsString(ty) || strcmp(ty->valuestring, f->name) != 0) continue;
            uint8_t* d = img + (size_t)count * stride;
            uint8_t* ld = limg + (size_t)count * lstride;
            char where[256];
            snprintf(where, sizeof where, "scene: entity %u '%s' %s", ent->id, ent->name ? ent->name : "", f->name);
            /* unknown keys */
            const cJSON* kv;
            cJSON_ArrayForEach(kv, c) {
                if (!kv->string || strcmp(kv->string, "type") == 0 || strcmp(kv->string, "enabled") == 0 || strcmp(kv->string, "id") == 0) continue;
                bool known = false;
                for (uint32_t k = 0; k < f->field_count && !known; k++) known = strcmp(f->fields[k].name, kv->string) == 0;
                if (!known && diag) sg_str_appendf(diag, "%s: warning: unknown field '%s' ignored\n", where, kv->string);
            }
            const cJSON* en = jget(c, "enabled");
            bool enabled = en ? cJSON_IsTrue(en) || (cJSON_IsNumber(en) && en->valuedouble != 0) : true;
            /* a disabled GameObject (the document entry's "enabled": false, sg_game_set_entity_enabled) runs none of its components */
            const cJSON* ent_en = ent->json ? jget((const cJSON*)ent->json, "enabled") : NULL;
            if (cJSON_IsFalse(ent_en)) enabled = false;
            uint32_t hdr[4] = { ent->id, ent->slot, COMP_FLAG_ALIVE | (enabled ? COMP_FLAG_ENABLED : 0), 0 };
            for (uint32_t k = 0; k < f->field_count; k++) {
                const comp_field* fl = &f->fields[k];
                if (fl->buffer || fl->shared) continue;
                if (fl->type->texture) {
                    const cJSON* v = jget(c, fl->name);
                    uint32_t slot = texture_slot(st, fl, cJSON_IsString(v) ? v->valuestring : fl->def_text, where, diag);
                    memcpy(d + fl->offset, &slot, 4);
                    sched_note_slot(rt, fl, slot);
                    continue;
                }
                comp_write_value(fl, fl->property ? jget(c, fl->name) : NULL, fl->local ? ld : d, diag, where);
            }
            /* a run-time clone (sg_game_clone_entity / GameObject.Clone): CloneIndex / CloneTag / CloneSource fields */
            const cJSON* clone = ent->json ? jget((const cJSON*)ent->json, "clone") : NULL;
            if (cJSON_IsObject(clone))
                for (uint32_t k = 0; k < f->field_count; k++) {
                    const comp_field* fl = &f->fields[k];
                    const char* key = strcmp(fl->name, "CloneIndex") == 0 ? "index" : strcmp(fl->name, "CloneTag") == 0 ? "tag"
                                    : strcmp(fl->name, "CloneSource") == 0 ? "source" : NULL;
                    if (!key || fl->buffer || fl->shared || fl->array_len || fl->type->texture) continue;
                    const cJSON* v = jget(clone, key);
                    if (cJSON_IsNumber(v)) comp_write_value(fl, v, fl->local ? ld : d, diag, where);
                }
            /* carry over from the previous instance */
            old_inst* o = NULL;
            for (uint32_t k = 0; k < nold && !o; k++) if (!olds[k].matched && olds[k].entity == ent->id && olds[k].ordinal == ord) o = &olds[k];
            bfrom[count] = o ? o->index : UINT32_MAX;
            if (o) {
                o->matched = true;
                uint32_t oflags;
                memcpy(&oflags, o->data + 8, 4);
                hdr[2] |= oflags & COMP_FLAG_STARTED;
                /* never started (its type's programs did not exist yet: a lazy or progressive load): OnStart is still
                   due (the program starts only alive, enabled, unstarted instances) */
                if (f->has_event[COMP_EV_START] && !(oflags & COMP_FLAG_STARTED)) any_new = true;
                if (keep_all) hdr[2] = (hdr[2] & ~COMP_FLAG_ENABLED) | (oflags & COMP_FLAG_ENABLED);
                for (uint32_t k = 0; k < f->field_count; k++) {
                    const comp_field* fl = &f->fields[k];
                    if (!keep_all && !st->keep_props && fl->property) continue;
                    if (fl->buffer || fl->shared) continue;
                    for (uint32_t q = 0; q < old_f->field_count; q++) {
                        const comp_field* of = &old_f->fields[q];
                        if (of->buffer || of->shared) continue;
                        if (strcmp(of->name, fl->name) || of->type != fl->type || of->array_len != fl->array_len) continue;
                        const uint8_t* src = of->local ? o->ldata : o->data;
                        if (src) memcpy((fl->local ? ld : d) + fl->offset, src + of->offset, fl->size);
                    }
                }
            } else {
                any_new = true;
            }
            memcpy(d, hdr, 16);
            count++;
            ord++;
        }
    }
    /* removed instances get their OnDestroy */
    bool destroying = false;
    if (f->has_event[COMP_EV_DESTROY] && old_f && old_f->struct_size == stride) {
        for (uint32_t k = 0; k < nold; k++) {
            if (olds[k].matched) continue;
            bfrom[count] = olds[k].index;
            uint8_t* d = img + (size_t)count * stride;
            memcpy(d, olds[k].data, stride);
            if (lstride && olds[k].ldata && old_f->local_size == lstride) memcpy(limg + (size_t)count * lstride, olds[k].ldata, lstride);
            uint32_t flags;
            memcpy(&flags, d + 8, 4);
            flags |= COMP_FLAG_DESTROY;
            uint32_t slot = UINT32_MAX;
            if (scene) { const sg_scene_entity* se = sg_scene_find_entity(scene, olds[k].entity); if (se) slot = se->slot; }
            memcpy(d + 4, &slot, 4);
            memcpy(d + 8, &flags, 4);
            count++;
            destroying = true;
        }
    }
    free(olds);

    /* entity -> instance map (live instances only) */
    uint32_t pairs = next_pow2(count * 2 > 16 ? count * 2 : 16);
    uint32_t* map = calloc((size_t)pairs * 2, 4);
    if (!map) { free(img); return sg_fail(SG_ERROR, "out of memory"); }
    for (uint32_t i = 0; i < count; i++) {
        uint32_t ent, flags;
        memcpy(&ent, img + (size_t)i * stride, 4);
        memcpy(&flags, img + (size_t)i * stride + 8, 4);
        if (!ent || (flags & COMP_FLAG_DESTROY)) continue;
        uint32_t h = (ent * 2654435761u) & (pairs - 1);
        while (map[h * 2] && map[h * 2] != ent) h = (h + 1) & (pairs - 1);
        if (map[h * 2] == ent) continue;   /* first instance wins */
        map[h * 2] = ent;
        map[h * 2 + 1] = i;
    }
    uint32_t* ents = calloc(count ? count : 1, 4);
    for (uint32_t i = 0; ents && i < count; i++) {
        uint32_t ent, flags;
        memcpy(&ent, img + (size_t)i * stride, 4);
        memcpy(&flags, img + (size_t)i * stride + 8, 4);
        ents[i] = (flags & COMP_FLAG_DESTROY) ? 0 : ent;
    }
    sg_buffer nb = { 0 }, nm = { 0 }, nl = { 0 }, nh = { 0 };
    sg_mem_tag(rt->f.name);
    sg_result r = sg_buffer_create(st->ctx, (VkDeviceSize)(count ? count : 1) * stride, 0, SG_MEM_GPU, &nb);
    if (!r) r = sg_buffer_create(st->ctx, (VkDeviceSize)pairs * 8, 0, SG_MEM_GPU, &nm);
    if (!r && count) r = sg_immediate_upload(st->ctx, &nb, 0, img, (VkDeviceSize)count * stride);
    if (!r) r = sg_immediate_upload(st->ctx, &nm, 0, map, (VkDeviceSize)pairs * 8);
    if (!r && lstride) {
        r = sg_buffer_create(st->ctx, (VkDeviceSize)(count ? count : 1) * lstride, 0, SG_MEM_GPU, &nl);
        if (!r && count) r = sg_immediate_upload(st->ctx, &nl, 0, limg, (VkDeviceSize)count * lstride);
    }
    if (!r && f->message_count) {
        /* message list heads, all empty (0xFFFFFFFF) */
        uint32_t nh_count = count ? count : 1;
        uint32_t* h = malloc((size_t)nh_count * 4);
        r = h ? sg_buffer_create(st->ctx, (VkDeviceSize)nh_count * 4, SG_BUFFER_USAGE_WEB_ATOMICS, SG_MEM_GPU, &nh) : sg_fail(SG_ERROR, "out of memory");
        if (!r) { memset(h, 0xFF, (size_t)nh_count * 4); r = sg_immediate_upload(st->ctx, &nh, 0, h, (VkDeviceSize)nh_count * 4); }
        free(h);
    }
    if (f->cpu && !r) {
        /* the CPU side works on this image from now on (old values were merged into it above, from the GPU readback) */
        free(rt->cpu_img);
        rt->cpu_img = img;
        rt->cpu_count = count;
        img = NULL;
    }
    free(img);
    free(limg);
    free(map);
    /* [Buffer] blocks: kept as they are when the layout matches and every instance stays in its place, else a zeroed
       buffer with the matching fields of continuing instances copied over (GPU copies, at rebuild only) */
    sg_buffer nbb = { 0 };
    uint32_t nbcap = rt->bcap;
    bool keep_blocks = false;
    if (!r && f->buffer_size) {
        bool same = old_f && old_bbuf && old_bbuf->buffer && old_f->buffer_size == f->buffer_size && old_f->buffer_hash == f->buffer_hash &&
                    count <= old_bcap;
        for (uint32_t i = 0; same && i < count; i++) same = bfrom[i] == i;
        if (same) { nbb = *old_bbuf; nbcap = old_bcap; keep_blocks = true; }
        else {
            nbcap = count ? count : 1;
            VkDeviceSize bytes = (VkDeviceSize)nbcap * f->buffer_size;
            if (bytes >= (64u << 20)) sg_log(st->ctx, SG_LOG_INFO, "components: %s: %u instance(s) x %u bytes of [Buffer] blocks = %llu MiB", f->name, count, f->buffer_size, (unsigned long long)(bytes >> 20));
            r = sg_buffer_create(st->ctx, bytes, SG_BUFFER_USAGE_WEB_ATOMICS, SG_MEM_GPU, &nbb);
            if (!r) r = sg_immediate_fill(st->ctx, &nbb, 0, bytes, 0);
            if (!r && old_f && old_bbuf && old_bbuf->buffer && old_f->buffer_size) {
                /* continuing instances: every [Buffer] field of the same name, type and length */
                VkBufferCopy* regions = NULL;
                uint32_t nr = 0, rcap = 0;
                for (uint32_t i = 0; i < count; i++) {
                    if (bfrom[i] == UINT32_MAX || bfrom[i] >= old_bcap) continue;
                    for (uint32_t k = 0; k < f->field_count; k++) {
                        const comp_field* fl = &f->fields[k];
                        if (!fl->buffer) continue;
                        for (uint32_t q = 0; q < old_f->field_count; q++) {
                            const comp_field* of = &old_f->fields[q];
                            if (!of->buffer || strcmp(of->name, fl->name) || of->type != fl->type || of->array_len != fl->array_len) continue;
                            if (nr == rcap) { rcap = rcap ? rcap * 2 : 16; VkBufferCopy* nrg = realloc(regions, rcap * sizeof *regions); if (!nrg) break; regions = nrg; }
                            if (nr < rcap) regions[nr++] = (VkBufferCopy){ (VkDeviceSize)bfrom[i] * old_f->buffer_size + of->offset,
                                                                           (VkDeviceSize)i * f->buffer_size + fl->offset, (VkDeviceSize)fl->stride * fl->array_len };
                        }
                    }
                }
                if (nr) {
                    VkCommandBuffer cmd;
                    r = sg_immediate_begin(st->ctx, &cmd);
                    if (!r) {
                        vkCmdCopyBuffer(cmd, old_bbuf->buffer, nbb.buffer, nr, regions);
                        r = sg_immediate_end(st->ctx, cmd);
                    }
                }
                free(regions);
            }
        }
    }
    free(bfrom);
    if (r) {
        free(ents);
        sg_buffer_destroy(st->ctx, &nb); sg_buffer_destroy(st->ctx, &nm); sg_buffer_destroy(st->ctx, &nl); sg_buffer_destroy(st->ctx, &nh);
        if (!keep_blocks) sg_buffer_destroy(st->ctx, &nbb);
        return r;
    }
    if (keep_blocks) { if (old_bbuf != &rt->bbuf) memset(old_bbuf, 0, sizeof *old_bbuf); }   /* taken over from the old types */
    else if (rt->bbuf.buffer) retire(st, &rt->bbuf, NULL);
    rt->bbuf = nbb;
    rt->bcap = f->buffer_size ? nbcap : 0;
    free(rt->ents);
    rt->ents = ents;
    retire(st, &rt->buf, NULL);
    retire(st, &rt->map, NULL);
    retire(st, &rt->lbuf, NULL);
    retire(st, &rt->heads, NULL);
    rt->buf = nb;
    rt->map = nm;
    rt->lbuf = nl;
    rt->heads = nh;
    rt->count = count;
    rt->map_pairs = pairs;
    rt->start_pending = rt->start_pending || any_new;
    rt->destroy_pending = rt->destroy_pending || destroying;
    (void)t;
    return SG_OK;
}

/* the table's four global entries (sgpu_components.glsl): inboxes, RPC ring, net records of this tick */
static void table_globals(comp_state* st, uint32_t g[16], const sg_buffer* net, uint32_t net_count)
{
    memset(g, 0, 64);
    /* entries 0 and 1's w: the frame invariants buffer (sgFrameWordSet, sgpu_components.glsl) */
    g[3] = (uint32_t)st->frame_user.address; g[7] = (uint32_t)(st->frame_user.address >> 32);
    if (!st->msg_on || !st->inbox[0].buffer) return;
    uint64_t w = st->inbox[st->write_box].address, a = st->inbox[st->write_box ^ 1].address, rr = st->rpc_ring.address;
    g[0] = (uint32_t)w; g[1] = (uint32_t)(w >> 32); g[2] = COMP_MSG_CAPACITY;
    g[4] = (uint32_t)a; g[5] = (uint32_t)(a >> 32); g[6] = COMP_MSG_CAPACITY;
    g[8] = (uint32_t)rr; g[9] = (uint32_t)(rr >> 32); g[10] = COMP_RPC_CAPACITY;
    if (net && net_count) { g[12] = (uint32_t)net->address; g[13] = (uint32_t)(net->address >> 32); g[14] = net_count; }
}

static sg_result upload_table(comp_state* st)
{
    /* 64-byte rows: globals, then one per type id (comp.h stable type ids; the rows of removed types stay zero: no
       instances, so finds and messages addressed to them find nothing) */
    uint32_t rows = 0;
    for (uint32_t t = 0; t < st->type_count; t++) if (st->types[t].f.type_id + 1 > rows) rows = st->types[t].f.type_id + 1;
    uint32_t n = 1 + rows;
    uint32_t* tab = calloc((size_t)n * 16, 4);
    if (!tab) return sg_fail(SG_ERROR, "out of memory");
    if (!st->frame_user.buffer) {
        /* two halves: the views drawn flat (unrolled) read the second (sg_scene_set_frame_user) */
        void* zero = calloc(2, SG_SCENE_FRAME_USER_BYTES);
        sg_result fr = zero ? sg_buffer_create(st->ctx, 2u * SG_SCENE_FRAME_USER_BYTES, 0, SG_MEM_GPU, &st->frame_user) : sg_fail(SG_ERROR, "out of memory");
        if (!fr) fr = sg_immediate_upload(st->ctx, &st->frame_user, 0, zero, 2u * SG_SCENE_FRAME_USER_BYTES);
        free(zero);
        if (fr) { free(tab); return fr; }
    }
    table_globals(st, tab, NULL, 0);
    for (uint32_t t = 0; t < st->type_count; t++) {
        comp_rt* rt = &st->types[t];
        uint64_t a = rt->buf.address, m = rt->map.address, l = rt->lbuf.address, h = rt->heads.address;
        uint32_t* e = tab + 16 + rt->f.type_id * 16;
        e[0] = (uint32_t)a; e[1] = (uint32_t)(a >> 32); e[2] = rt->count; e[3] = rt->count;
        e[4] = (uint32_t)m; e[5] = (uint32_t)(m >> 32); e[6] = rt->map_pairs; e[7] = 0;
        e[8] = (uint32_t)l; e[9] = (uint32_t)(l >> 32);
        e[10] = (uint32_t)rt->bbuf.address; e[11] = (uint32_t)(rt->bbuf.address >> 32);
        e[12] = (uint32_t)h; e[13] = (uint32_t)(h >> 32);
    }
    for (uint32_t k = 0; k < st->type_count; k++) tab[16 + st->types[st->order[k]].f.type_id * 16 + 14] = k + 1;   /* its place in the order (sgpu_ui.glsl _sgUiRank) */
    sg_result r = SG_OK;
    if (!st->table.buffer || st->table.size < (VkDeviceSize)n * 64) {
        retire(st, &st->table, NULL);
        r = sg_buffer_create(st->ctx, (VkDeviceSize)n * 64, 0, SG_MEM_GPU, &st->table);
    }
    if (!r) r = sg_immediate_upload(st->ctx, &st->table, 0, tab, (VkDeviceSize)n * 64);
    free(tab);
    return r;
}

static void lazy_check(comp_state* st);
static void lazy_reload(comp_state* st);
static void pending_poll(comp_state* st);
static bool reload_poll(comp_state* st, bool wait);
static bool reload_is_lazy(comp_state* st);   /* a background reload started for compile only what the scene uses */

/* Rebuilds every type's instances. olds: the previous types (NULL = keep this state's own buffers as "old"). */
static sg_result rebuild(comp_state* st, comp_rt* olds, uint32_t old_count, bool keep_all, sg_str* diag)
{
    sg_scene* scene = sg_scene_module_get(st->game);
    if (!scan_make(scene)) return sg_fail(SG_ERROR, "out of memory");
    if (scene) {
        /* warn about component types the scene uses but no file defines */
        for (uint32_t e = 0; e < sg_scene_entity_count(scene); e++) {
            const sg_scene_entity* ent = sg_scene_entity_at(scene, e);
            const cJSON* c;
            cJSON_ArrayForEach(c, entity_components(ent)) {
                const cJSON* ty = jget(c, "type");
                if (cJSON_IsString(ty) && type_index(st, ty->valuestring) < 0 && diag && !sg_particles_is_builtin_type(ty->valuestring))
                    sg_str_appendf(diag, "scene: warning: entity %u '%s': unknown component type '%s'\n", ent->id, ent->name ? ent->name : "", ty->valuestring);
            }
        }
        st->scene_gen = sg_scene_generation(scene);
        st->doc_gen = sg_scene_document_generation(scene);
        /* the textures kernels write take the lowest slots: a web shader binds only its device's few storage textures
           (the first slots), so a written texture behind a row of plain ones would never be written there */
        for (uint32_t e = 0; e < sg_scene_entity_count(scene); e++) {
            const sg_scene_entity* ent = sg_scene_entity_at(scene, e);
            const cJSON* c;
            cJSON_ArrayForEach(c, entity_components(ent)) {
                const cJSON* ty = jget(c, "type");
                int32_t t = cJSON_IsString(ty) ? type_index(st, ty->valuestring) : -1;
                if (t < 0) continue;
                const comp_file* f = &st->types[t].f;
                for (uint32_t k = 0; k < f->field_count; k++) {
                    const comp_field* fl = &f->fields[k];
                    if (fl->buffer || fl->shared || !fl->type->texture) continue;
                    const cJSON* v = jget(c, fl->name);
                    const char* path = cJSON_IsString(v) ? v->valuestring : fl->def_text;
                    if (path && _strnicmp(path, "image:", 6) == 0) texture_slot(st, fl, path, "scene", NULL);
                }
            }
        }
    }
    for (uint32_t t = 0; t < st->type_count; t++) {
        comp_rt* rt = &st->types[t];
        const comp_rt* old = NULL;
        if (olds) { for (uint32_t k = 0; k < old_count && !old; k++) if (strcmp(olds[k].f.name, rt->f.name) == 0) old = &olds[k]; }
        else old = rt;
        uint8_t* data = NULL;
        uint8_t* ldata = NULL;
        uint32_t ocount = 0;
        if (old && old->count && old->buf.buffer) {
            data = malloc((size_t)old->count * old->f.struct_size);
            if (data && sg_immediate_download(st->ctx, (sg_buffer*)&old->buf, 0, data, (VkDeviceSize)old->count * old->f.struct_size) == SG_OK) ocount = old->count;
            if (ocount && old->f.local_size && old->lbuf.buffer) {
                ldata = malloc((size_t)old->count * old->f.local_size);
                if (ldata && sg_immediate_download(st->ctx, (sg_buffer*)&old->lbuf, 0, ldata, (VkDeviceSize)old->count * old->f.local_size) != SG_OK) { free(ldata); ldata = NULL; }
            }
        }
        comp_file old_f_copy;
        if (old) old_f_copy = old->f;
        sg_result r = build_type(st, rt, t, old ? &old_f_copy : NULL, data, ldata, ocount, keep_all,
                                 old ? (sg_buffer*)&old->bbuf : NULL, old ? old->bcap : 0, diag);
        free(data);
        free(ldata);
        if (r) { scan_free(); return r; }
    }
    scan_free();
    sg_mem_tag(NULL);
    st->ray_dirty = true;   /* the ray scene's deformed instances: read the claims again */
    st->sched_dirty = true;
    lazy_check(st);
    return upload_table(st);
}

static void compute_order(comp_state* st)
{
    free(st->order);
    st->order = malloc((st->type_count ? st->type_count : 1) * sizeof *st->order);
    for (uint32_t i = 0; i < st->type_count; i++) st->order[i] = i;
    g_sort_types = st->types;
    if (st->type_count > 1) qsort(st->order, st->type_count, sizeof *st->order, cmp_order);
}

/* ------------------------------------------------------------------ OnRenderPixel (scene render hook)
 *
 * A lone simple type has one fullscreen opaque pipeline [0]. Accumulation uses one pipeline [1] per type, which only
 * reads and writes a per-view accumulator buffer (buffer device address, one vec4 plane per quantity, comp.h).
 * The generic resolve (no component tracing code) is a shared program, link_pipe[COMP_LINK_RESOLVE], compiled from the
 * plan's last rendering type: it serves whichever planned types are live or compiled (progressive and lazy loads).
 * Inside each scene render (every view, edit mode included):
 *   one rendering type, no continuations   draw() runs it DIRECT in the opaque pass; nothing else
 *   otherwise                              prepare() runs, per ray level (camera ray, then each continuation level when a
 *                                          type calls sgContinueRay), every rendering type in execution order into the
 *                                          accumulators; draw() then RESOLVEs them into the opaque pass
 * Pixels without a continuation leave the deeper levels after one load. */

static uint32_t render_types(comp_state* st, uint32_t* out, bool* continues)
{
    uint32_t n = 0;
    *continues = false;
    for (uint32_t k = 0; k < st->type_count; k++) {
        comp_rt* rt = &st->types[st->order[k]];
        if (!rt->f.has_render || (!rt->rpipe[0].pipeline && !rt->rpipe[1].pipeline) || n >= 64) continue;   /* callers pass out[64] */
        out[n++] = st->order[k];
        *continues |= rt->f.continues;
    }
    return n;
}

static comp_acc* acc_get(comp_state* st, const void* key, uint32_t w, uint32_t h, uint32_t planes)
{
    comp_acc* a = NULL;
    for (int i = 0; i < 4 && !a; i++) if (st->accs[i].used && st->accs[i].key == key) a = &st->accs[i];
    for (int i = 0; i < 4 && !a; i++) if (!st->accs[i].used) a = &st->accs[i];
    if (!a) { a = &st->accs[0]; for (int i = 1; i < 4; i++) if (st->accs[i].last < a->last) a = &st->accs[i]; }
    if (!a->used || a->key != key || a->w != w || a->h != h || a->planes < planes) {
        retire(st, &a->buf, NULL);
        retire(st, &a->args, NULL);
        memset(a, 0, sizeof *a);
        if (sg_buffer_create(st->ctx, (VkDeviceSize)w * h * 16 * planes, 0, SG_MEM_GPU, &a->buf)) return NULL;
        /* draw arguments of continuation levels 1 and 2: instance count 0 unless a pixel of the level above continued;
           then the trace bounds' tile masks (comp.h; zero between renders) */
        VkDeviceSize args_bytes = (COMP_TRACE_BASE + (VkDeviceSize)COMP_TRACE_WORDS(w, h)) * 4u;
        if (sg_buffer_create(st->ctx, args_bytes, VK_BUFFER_USAGE_INDIRECT_BUFFER_BIT | SG_BUFFER_USAGE_WEB_ATOMICS, SG_MEM_GPU, &a->args)
            || sg_immediate_fill(st->ctx, &a->args, 0, args_bytes, 0)) {
            sg_buffer_destroy(st->ctx, &a->buf);
            sg_buffer_destroy(st->ctx, &a->args);
            return NULL;
        }
        a->used = true;
        a->key = key;
        a->w = w;
        a->h = h;
        a->planes = planes;
    }
    a->last = ++st->acc_clock;
    return a;
}

typedef struct render_push { uint64_t acc; uint32_t mode, pad; uint64_t args; } render_push;
_Static_assert(sizeof(render_push) == 24, "render push constants (comp_codegen.c SgRenderPush)");

static void comp_update(sg_game* game, void* state, double dt);

/* ---- Surface Up: OnUpAt of every enabled instance at the editor camera, summed on the CPU (a few vec4) */

static uint32_t up_types(comp_state* st)
{
    uint32_t n = 0;
    for (uint32_t t = 0; t < st->type_count; t++) if (st->types[t].f.has_up && st->types[t].rpipe[2].pipeline) n += st->types[t].count;
    return n;
}

/* inside render_prepare (outside rendering, the game binds built): one dispatch per type into a host-visible slot */
static void up_dispatch(comp_state* st, VkCommandBuffer cmd)
{
    comp_up_slot* slot = &st->up_slots[st->up_next % 4];
    if (slot->pending && !sg_timeline_reached(st->ctx, slot->value)) return;   /* all slots in flight: next time */
    uint32_t total = up_types(st);
    VkDeviceSize bytes = (VkDeviceSize)(total ? total : 1) * 16;
    if (slot->buf.size < bytes) {
        retire(st, &slot->buf, NULL);
        if (sg_buffer_create(st->ctx, bytes, 0, SG_MEM_READBACK, &slot->buf)) return;
    }
    uint32_t base = 0;
    for (uint32_t t = 0; t < st->type_count; t++) {
        comp_rt* rt = &st->types[t];
        if (!rt->f.has_up || !rt->rpipe[2].pipeline || !rt->count) continue;
        struct { float pos[4]; uint64_t dst; uint32_t base, flags; } push = {
            { st->up_pos[0], st->up_pos[1], st->up_pos[2], 0 }, slot->buf.address, base, st->up_flags };
        _Static_assert(sizeof push == COMP_UP_PUSH_BYTES, "comp_codegen.c SgUpPush");
        sg_cmd_bind(cmd, &rt->rpipe[2], st->render_binds, st->render_nb, &push, sizeof push);
        bind_textures(st, cmd, VK_PIPELINE_BIND_POINT_COMPUTE, &rt->rpipe[2]);
        vkCmdDispatch(cmd, (rt->count + 63) / 64, 1, 1);
        base += rt->count;
    }
    VkMemoryBarrier2 mb = {
        .sType = VK_STRUCTURE_TYPE_MEMORY_BARRIER_2,
        .srcStageMask = VK_PIPELINE_STAGE_2_COMPUTE_SHADER_BIT, .srcAccessMask = VK_ACCESS_2_SHADER_WRITE_BIT,
        .dstStageMask = VK_PIPELINE_STAGE_2_HOST_BIT, .dstAccessMask = VK_ACCESS_2_HOST_READ_BIT,
    };
    VkDependencyInfo di = { .sType = VK_STRUCTURE_TYPE_DEPENDENCY_INFO, .memoryBarrierCount = 1, .pMemoryBarriers = &mb };
    vkCmdPipelineBarrier2(cmd, &di);
    COMP_WROTE(cmd, slot->buf);   /* the uploaded values, stored through its address */
    sg_cmd_barrier(cmd);
    /* recording is sequential with submission here, so this command buffer is the next one submitted */
    slot->value = sg_timeline_last_submitted(st->ctx) + 1;
    slot->pending = true;
    slot->buf.size = bytes;   /* what the CPU sums */
    st->up_next++;
    st->up_requested = false;
}

/* the binds of the render programs for this render: the game's (uniforms of this frame or the current clock) + frame */
static bool build_render_binds(comp_state* st, VkCommandBuffer cmd, const sg_scene_hook_info* info)
{
    if (!st->render_ubo.buffer && sg_buffer_create(st->ctx, 256, VK_BUFFER_USAGE_UNIFORM_BUFFER_BIT, SG_MEM_GPU, &st->render_ubo)) return false;
    uint32_t nb = sg_game_external_binds(st->game, cmd, &st->render_ubo, info->width, info->height, st->render_binds);
    if (!nb) return false;
    st->render_binds[nb++] = (sg_bind){ .binding = COMP_BINDING_FRAME, .buffer = info->frame };
    st->render_nb = nb;
    return true;
}

/* ---- [Draw(Field)] mesh hooks: claims before culling, then the variants' lists in the shadow and opaque passes */
static void ray_deform(comp_state* st, VkCommandBuffer cmd, sg_scene* scene, const sg_scene_draw_data* dd, const sg_scene_hook_info* info);
static uint32_t ray_exclude_mask(comp_state* st);

static void render_pre_cull(void* user, VkCommandBuffer cmd, const sg_scene_hook_info* info)
{
    comp_state* st = user;
    if (!st->draws.count) return;
    sg_scene* scene = sg_scene_module_get(st->game);
    if (!scene || !build_render_binds(st, cmd, info)) return;
    sg_scene_draw_data dd;
    sg_scene_get_draw_data(scene, &dd);
    if (!dd.claims) return;
    sg_scene_ray_set_exclude_variants(scene, ray_exclude_mask(st));
    for (uint32_t q = 0; q < st->draws.count; q++) {
        comp_variant* v = &st->draws.v[q];
        comp_rt* rt = &st->types[v->type];
        if (!v->claim.pipeline || !rt->count) continue;
        struct { uint64_t claims; uint32_t variant, capacity; } push = { dd.claims, q + 1, dd.claims_cap };
        _Static_assert(sizeof push == COMP_CLAIM_PUSH_BYTES, "comp_codegen.c SgClaimPush");
        sg_cmd_bind(cmd, &v->claim, st->render_binds, st->render_nb, &push, sizeof push);
        bind_textures(st, cmd, VK_PIPELINE_BIND_POINT_COMPUTE, &v->claim);
        vkCmdDispatch(cmd, (rt->count + 63) / 64, 1, 1);
    }
    if (!(info->flags & SG_SCENE_RENDER_VIEW)) ray_deform(st, cmd, scene, &dd, info);
}

/* ---- the ray scene's deformed instances ([Draw(Field, Trace)] vertex hooks)
 *
 * The claims (which slot each variant draws, with which component instance) are GPU state; they are copied to a
 * host-visible slot after the claim programs whenever the instances changed (and once a second), and once that frame
 * finished the CPU turns the claimed slots of tracing variants into records with the slot's mesh (CPU mirror) and
 * vertex count, one big vertex buffer for all of them, and hands them to the scene (sg_scene_ray_set_deformed). Every
 * ray_every main renders each tracing variant's deform program writes all its records' vertices (one thread per
 * vertex and record) and the scene refits their BLASes in the same render (before the TLAS build). A record reads its
 * source vertices from the scene vertex buffer (ordinary meshes) or, for a virtual-geometry mesh (no vertices in the
 * scene buffers), from the CPU source the ray scene uploaded for its BLAS (sg_scene_mesh_trace_source; word 4-5 of
 * the record). Instances the GPU created after the last readback trace once the next readback saw them; until then
 * they are left out: their rigid mesh is not where the vertex hook draws it (island props map onto the planet). */
static uint32_t ray_exclude_mask(comp_state* st)
{
    uint32_t mask = 0;
    for (uint32_t q = 0; q < st->draws.count; q++) if (st->draws.v[q].trace != 0) mask |= 1u << (q + 1);
    return mask;
}

static void ray_records(comp_state* st, sg_scene* scene)
{
    const uint32_t* claims = st->ray_rb.buf.mapped;
    uint32_t slots = st->ray_rb.bytes / 4;
    uint32_t n = 0, cap = 0;
    uint32_t* recs = NULL;
    uint32_t first[COMP_MAX_VARIANTS] = { 0 }, cnt[COMP_MAX_VARIANTS] = { 0 }, maxv[COMP_MAX_VARIANTS] = { 0 };
    uint64_t verts = 0;
    for (uint32_t q = 0; q < st->draws.count; q++) {
        first[q] = n;
        if (st->draws.v[q].trace != 1 || !st->draws.v[q].deform.pipeline) continue;
        for (uint32_t slot = 0; slot < slots; slot++) {
            uint32_t c = claims[slot];
            if ((c >> 24) != q + 1) continue;
            uint32_t mesh = sg_scene_slot_mesh(scene, slot), vc = mesh == UINT32_MAX ? 0 : sg_scene_mesh_vertex_count(scene, mesh);
            uint64_t source = 0;
            if (!vc && mesh != UINT32_MAX) source = sg_scene_mesh_trace_source(scene, mesh, &vc);
            if (!vc) continue;
            if (n == cap) {
                cap = cap ? cap * 2 : 256;
                uint32_t* p = realloc(recs, (size_t)cap * COMP_RAY_RECORD_BYTES);
                if (!p) { free(recs); return; }
                recs = p;
            }
            uint32_t* r = &recs[n * COMP_RAY_RECORD_WORDS];
            r[0] = slot; r[1] = c & 0xFFFFFFu; r[2] = vc; r[3] = (uint32_t)verts;
            r[4] = (uint32_t)source; r[5] = (uint32_t)(source >> 32); r[6] = 0; r[7] = 0;
            verts += vc;
            if (vc > maxv[q]) maxv[q] = vc;
            n++; cnt[q]++;
        }
    }
    if (verts > (1u << 26)) { sg_log(st->ctx, SG_LOG_WARN, "components: %llu deformed vertices for the ray scene: too many, none traced", (unsigned long long)verts); n = 0; verts = 0; }
    bool same = n == st->ray_rec_count && (!n || memcmp(recs, st->ray_recs, (size_t)n * COMP_RAY_RECORD_BYTES) == 0);
    if (same) { free(recs); return; }
    /* new geometry: the vertex buffer, the records, the scene's list */
    retire(st, &st->ray_vbuf, NULL);
    retire(st, &st->ray_rbuf, NULL);
    free(st->ray_recs);
    st->ray_recs = recs; st->ray_rec_count = n;
    memcpy(st->ray_first, first, sizeof first); memcpy(st->ray_count, cnt, sizeof cnt); memcpy(st->ray_maxv, maxv, sizeof maxv);
    sg_scene_ray_deform* list = n ? calloc(n, sizeof *list) : NULL;
    if (n && (!list || sg_buffer_create(st->ctx, verts * 32u, VK_BUFFER_USAGE_ACCELERATION_STRUCTURE_BUILD_INPUT_READ_ONLY_BIT_KHR, SG_MEM_GPU, &st->ray_vbuf)
              || sg_buffer_create(st->ctx, (VkDeviceSize)n * COMP_RAY_RECORD_BYTES, 0, SG_MEM_UPLOAD, &st->ray_rbuf))) {
        free(list);
        retire(st, &st->ray_vbuf, NULL); retire(st, &st->ray_rbuf, NULL);
        st->ray_rec_count = 0;
        sg_scene_ray_set_deformed(scene, NULL, 0);
        return;
    }
    if (n) memcpy(st->ray_rbuf.mapped, recs, (size_t)n * COMP_RAY_RECORD_BYTES);
    for (uint32_t i = 0; i < n; i++) {
        const uint32_t* r = &recs[i * COMP_RAY_RECORD_WORDS];
        list[i] = (sg_scene_ray_deform){ r[0], sg_scene_slot_mesh(scene, r[0]), st->ray_vbuf.address + (uint64_t)r[3] * 32u };
    }
    sg_scene_ray_set_deformed(scene, list, n);
    free(list);
    sg_log(st->ctx, SG_LOG_INFO, "components: %u deformed instance(s) in the ray scene (%llu vertices)", n, (unsigned long long)verts);
}

static void ray_deform(comp_state* st, VkCommandBuffer cmd, sg_scene* scene, const sg_scene_draw_data* dd, const sg_scene_hook_info* info)
{
    (void)info;
    bool any = false;
    for (uint32_t q = 0; q < st->draws.count; q++) any |= st->draws.v[q].trace == 1 && st->draws.v[q].deform.pipeline;
    if (!any || !sg_scene_ray_tracing(scene)) return;
    if (!st->ray_every) { const char* e = getenv("SGPU_RAY_DEFORM_EVERY"); st->ray_every = e && atoi(e) > 0 ? (uint32_t)atoi(e) : 2; }
    /* a finished claims readback: the records */
    if (st->ray_rb.pending && sg_timeline_reached(st->ctx, st->ray_rb.value)) {
        st->ray_rb.pending = false;
        VkMappedMemoryRange range = { .sType = VK_STRUCTURE_TYPE_MAPPED_MEMORY_RANGE, .memory = st->ray_rb.buf.memory, .size = VK_WHOLE_SIZE };
        vkInvalidateMappedMemoryRanges(st->ctx->device, 1, &range);
        bool fresh = st->ray_rec_count == 0;
        ray_records(st, scene);
        if (fresh) st->ray_renders = 0;   /* new records deform at once */
    }
    /* a new readback: the instances changed, or once a second (GPU-created instances) */
    st->ray_renders++;
    if (!st->ray_rb.pending && (st->ray_dirty || st->ray_renders % 60 == 1)) {
        VkDeviceSize bytes = (VkDeviceSize)dd->claims_cap * 4;
        if (st->ray_rb.buf.size < bytes) {
            retire(st, &st->ray_rb.buf, NULL);
            if (sg_buffer_create(st->ctx, bytes, 0, SG_MEM_READBACK, &st->ray_rb.buf)) memset(&st->ray_rb.buf, 0, sizeof st->ray_rb.buf);
        }
        if (st->ray_rb.buf.buffer && dd->claims) {
            VkBuffer cb = sg_scene_claims_buffer(scene);
            if (cb) {
                sg_cmd_barrier(cmd);
                VkBufferCopy c = { 0, 0, bytes };
                vkCmdCopyBuffer(cmd, cb, st->ray_rb.buf.buffer, 1, &c);
                sg_cmd_barrier(cmd);
                st->ray_rb.value = sg_timeline_last_submitted(st->ctx) + 1;
                st->ray_rb.pending = true;
                st->ray_rb.bytes = (uint32_t)bytes;
                st->ray_dirty = false;
            }
        }
    }
    if (!st->ray_rec_count || !st->ray_vbuf.buffer || (st->ray_renders % st->ray_every) != 0) return;
    sg_cmd_barrier(cmd);   /* the claims of this render */
    for (uint32_t q = 0; q < st->draws.count; q++) {
        comp_variant* v = &st->draws.v[q];
        if (v->trace != 1 || !v->deform.pipeline || !st->ray_count[q]) continue;
        struct { uint64_t vertices, skinverts, skinmats, skins, records, out; uint32_t count, pad; } push = {
            dd->vertices, dd->skinverts, dd->skinmats, dd->skins, st->ray_rbuf.address + (uint64_t)st->ray_first[q] * COMP_RAY_RECORD_BYTES,
            st->ray_vbuf.address, st->ray_count[q], 0 };
        _Static_assert(sizeof push == COMP_DEFORM_PUSH_BYTES, "comp_codegen.c SgDeformPush");
        uint32_t profile = sg_game_profile_begin(st->game, cmd, "trace-deform:%s", st->types[v->type].f.name);
        sg_cmd_bind(cmd, &v->deform, st->render_binds, st->render_nb, &push, sizeof push);
        bind_textures(st, cmd, VK_PIPELINE_BIND_POINT_COMPUTE, &v->deform);
        vkCmdDispatch(cmd, (st->ray_maxv[q] + 63) / 64, st->ray_count[q], 1);
        sg_game_profile_end(st->game, cmd, profile);
        sg_scene_ray_deformed_written(scene, st->ray_first[q], st->ray_count[q]);
    }
    sg_cmd_barrier(cmd);
}

static bool ensure_draw_debug(comp_state* st, comp_variant* v, uint32_t variant)
{
    if (v->debug.pipeline) return true;
    if (v->debug_attempted || !v->fwd.pipeline) return false;
    v->debug_attempted = true;
    char name[192];
    snprintf(name, sizeof name, "%s.DrawDebug%u", st->types[v->type].f.name, variant);
    if (!v->debug_source || !v->debug_vertex.words) {
        sg_log(st->ctx, SG_LOG_WARN, "%s: debug source unavailable; keeping normal material", name);
        free_draw_debug_source(v);
        return false;
    }
    sg_binding_layout bindings[SG_BINDING_MAX];
    uint32_t count = v->fwd.binding_count;
    for (uint32_t i = 0; i < count; i++) if (v->fwd.bindings[i].binding == 27) {
        sg_log(st->ctx, SG_LOG_WARN, "%s: descriptor binding 27 is already occupied; keeping normal material", name);
        free_draw_debug_source(v);
        return false;
    }
    if (count >= SG_BINDING_MAX) {
        sg_log(st->ctx, SG_LOG_WARN, "%s: no descriptor binding available for debug records", name);
        free_draw_debug_source(v);
        return false;
    }
    memcpy(bindings, v->fwd.bindings, count * sizeof *bindings);
    bindings[count++] = (sg_binding_layout){ 27, SG_BIND_STORAGE_BUFFER };
    sg_spirv fragment = { 0 };
    char* diagnostics = NULL;
    sg_result result = sg_compile_glsl_ex(st->ctx->tool_dir, st->cache_dir, v->debug_source, "frag", name, &fragment, &diagnostics);
    if (!result) {
        sg_graphics_desc desc = {
            .vs = &v->debug_vertex, .fs = &fragment, .bindings = bindings, .binding_count = count,
            .push_bytes = COMP_DRAW_PUSH_BYTES, .set1 = st->tex_layout,
            .depth_format = SG_SCENE_FORMAT_DEPTH,
            .topology = VK_PRIMITIVE_TOPOLOGY_TRIANGLE_LIST, .cull = v->two_sided ? VK_CULL_MODE_NONE : VK_CULL_MODE_FRONT_BIT,
            .depth_test = true, .depth_write = true,
        };
        sg_scene* scene = sg_scene_module_get(st->game);
        desc.color_count = sg_scene_opaque_formats(scene, desc.color_formats);
        result = traced_graphics_pipeline_create(st->ctx, &desc, &v->debug, name, "mesh-debug");
    }
    if (result) sg_log(st->ctx, SG_LOG_WARN, "%s: geometry debug unavailable; keeping normal material: %s", name,
        diagnostics && diagnostics[0] ? diagnostics : sg_last_error());
    free(diagnostics);
    sg_spirv_free(&fragment);
    free_draw_debug_source(v);
    return result == SG_OK;
}

static bool deferred_variant(comp_state* st, const comp_variant* v);
static void draw_variants_mode_ex(comp_state* st, VkCommandBuffer cmd, bool shadow, bool depth, bool prepass, bool capture);
static void draw_variants_mode(comp_state* st, VkCommandBuffer cmd, bool shadow, bool depth, bool prepass)
{
    draw_variants_mode_ex(st, cmd, shadow, depth, prepass, false);
}
/* capture: the deferred variants' capture pipelines (camera vertex programs as in the opaque pass: push pad 0) */
static void draw_variants_mode_ex(comp_state* st, VkCommandBuffer cmd, bool shadow, bool depth, bool prepass, bool capture)
{
    sg_scene* scene = sg_scene_module_get(st->game);
    if (!scene || !st->draws.count || !st->binds_ready) return;
    sg_scene_draw_data dd;
    sg_scene_get_draw_data(scene, &dd);
    if (!dd.claims || !dd.draws) return;
    sg_bind binds[SG_BINDING_MAX + 16   /* the render binds + shadow map, four material arrays, capture, tile mask */];
    uint32_t nb = st->render_nb;
    memcpy(binds, st->render_binds, nb * sizeof *binds);
    if (!shadow) {
        binds[nb++] = (sg_bind){ .binding = COMP_BINDING_SHADOW_MAP, .image = dd.shadow, .sampler = dd.shadow_sampler };
    }
    binds[nb++] = (sg_bind){ .binding = COMP_BINDING_MATERIAL_TEX, .image = dd.textures, .sampler = dd.texture_sampler };
    binds[nb++] = (sg_bind){ .binding = COMP_BINDING_MATERIAL_NORMAL_TEX, .image = dd.normal_textures, .sampler = dd.texture_sampler };
    binds[nb++] = (sg_bind){ .binding = COMP_BINDING_MATERIAL_ORM_TEX, .image = dd.orm_textures, .sampler = dd.texture_sampler };
    struct { uint64_t vertices, skinverts, skinmats, skins, drawinfo, claims; uint32_t shadow, pad; uint64_t drawaux, sourceids; } push = {
        dd.vertices, dd.skinverts, dd.skinmats, dd.skins, dd.draw_info, dd.claims, shadow ? 1u : 0u, depth ? 1u : 0u, dd.draw_aux, dd.source_ids };
    _Static_assert(sizeof push == COMP_DRAW_PUSH_BYTES, "comp_codegen.c SgDrawPush");
    /* Match traced and screen hooks' component order. Keep variant/claim IDs stable: sorting the
       variants themselves would change which hook owns an instance when several claim it. */
    for (uint32_t k = 0; k < st->type_count; k++) {
        for (uint32_t q = 0; q < st->draws.count; q++) {
            comp_variant* v = &st->draws.v[q];
            if (v->type != st->order[k]) continue;
            sg_pipeline* p = capture ? &v->capture : shadow ? &v->shadow : depth ? &v->depth : &v->fwd;
            if (!p->pipeline) continue;
            if (capture && !deferred_variant(st, v)) continue;
            if (!capture && !shadow && !depth && st->defer_skip && deferred_variant(st, v)) continue;
            /* Depth pre-pass: virtual geometry (dense clusters, cheap to rasterise) and ordinary meshes without a vertex
               hook. Procedural carriers (terrain clipmaps, the sea grid, grass) cost a full vertex run to pre-pass and
               barely occlude, so they only depth test against it (measured: island-gs, docs/virtual-geometry.md). */
            bool ordinary = (!depth || (prepass && v->vm < 0)) && !(prepass && st->prepass_vg_only);
            if (prepass && !ordinary && !sg_scene_get_virtual_draw_data(scene, &(sg_scene_draw_data){ 0 })) continue;
            uint32_t list = SG_SCENE_HOOK_LIST(q + 1) + (shadow ? 1u : 0u);
            uint32_t profile = sg_game_profile_begin(st->game, cmd, "%s:%s", capture ? "capture" : shadow ? "shadow" : prepass ? "prepass" : depth ? "depth" : "mesh", st->types[v->type].f.name);
            /* SGPU_MOTION_FULL=1 (A/B): every vertex hook runs its motion-vector second run (comp_hook_motion_inputs) */
            static int motion_full = -1;
            if (motion_full < 0) { const char* e = getenv("SGPU_MOTION_FULL"); motion_full = e && e[0] == '1'; }
            if (motion_full && !shadow && !depth) push.pad |= 4u;
            sg_cmd_bind(cmd, p, binds, nb, &push, sizeof push);
            bind_textures(st, cmd, VK_PIPELINE_BIND_POINT_GRAPHICS, p);
            /* The provisional depth pass only feeds virtual-geometry occlusion: ordinary meshes are not redrawn there either
               there (fewer occluders only makes that test more conservative; the final pass draws everything). */
            if (ordinary) {
                vkCmdBindIndexBuffer(cmd, dd.indices, 0, VK_INDEX_TYPE_UINT32);
                /* A variant claims one slot per instance of its type at most, so its list can't be longer than this. Where
                   draws take no GPU count (Metal) every record up to the maximum is walked, empty or not: with the whole
                   capacity (32768 records x 12 variants x 3 passes) that was 60 ms a frame on an M1 Pro. */
                uint64_t most = (uint64_t)st->types[v->type].count * (dd.mesh_parts_max ? dd.mesh_parts_max : 1);
                uint32_t max_draws = most < dd.draw_cap ? (uint32_t)most : dd.draw_cap;
                if (max_draws) sg_cmd_draw_indexed_indirect_count(sg_game_context(st->game), cmd, dd.draws, (VkDeviceSize)list * dd.draw_cap * 20, dd.counts, (VkDeviceSize)list * 4, max_draws, 20);
            }
            sg_scene_draw_data virtual_draw;
            if (!(prepass && st->prepass_skip_virtual) && sg_scene_get_virtual_draw_data(scene, &virtual_draw)) {
                push.vertices = virtual_draw.vertices; push.drawinfo = virtual_draw.draw_info;
                push.drawaux = virtual_draw.draw_aux; push.sourceids = virtual_draw.source_ids;
                sg_pipeline* virtual_pipeline = p;
                if (!shadow && !depth && !capture && st->depth_complete && v->fwd_eq.pipeline && v->depth.pipeline) virtual_pipeline = &v->fwd_eq;
                uint32_t virtual_nb = nb;
                if (!shadow && !depth && virtual_draw.debug_mode && virtual_draw.debug_draw_info && virtual_draw.debug_records
                    && (virtual_draw.debug_variant_mask & (1u << (q + 1u))) && ensure_draw_debug(st, v, q)) {
                    virtual_pipeline = &v->debug;
                    push.drawinfo = virtual_draw.debug_draw_info;
                    push.pad = (virtual_draw.debug_mode << 8u) | 1u;
                    binds[virtual_nb++] = (sg_bind){ .binding = 27, .buffer = virtual_draw.debug_records };
                }
                sg_cmd_bind(cmd, virtual_pipeline, binds, virtual_nb, &push, sizeof push);
                if (virtual_pipeline != p) bind_textures(st, cmd, VK_PIPELINE_BIND_POINT_GRAPHICS, virtual_pipeline);
                vkCmdBindIndexBuffer(cmd, virtual_draw.indices, 0, VK_INDEX_TYPE_UINT32);
                /* The overflow redraw (VG_ONLY pre-pass) reads the GPU-gated count row: the lists' counts only when the
                   selection overflowed, else 0, so the command processor walks nothing (scene_vg_select.glsl SG_VG_SELECT_GATE). */
                VkDeviceSize count_offset = (prepass && st->prepass_vg_only ? virtual_draw.counts_gated_offset : 0) + (VkDeviceSize)list * 4;
                sg_cmd_draw_indexed_indirect_count(sg_game_context(st->game), cmd, virtual_draw.draws, (VkDeviceSize)list * virtual_draw.draw_cap * 20,
                    virtual_draw.counts, count_offset, virtual_draw.draw_cap, 20);
                push.vertices = dd.vertices; push.drawinfo = dd.draw_info; push.drawaux = dd.draw_aux; push.sourceids = dd.source_ids;
                push.pad = depth ? 1u : 0u;
            }
            sg_game_profile_end(st->game, cmd, profile);
        }
    }
}

static void draw_variants(comp_state* st, VkCommandBuffer cmd, bool shadow) { draw_variants_mode(st, cmd, shadow, false, false); }

static void render_draw_depth(void* user, VkCommandBuffer cmd, const sg_scene_hook_info* info)
{
    comp_state* st = user;
    uint32_t frame_binding = UINT32_MAX;
    for (uint32_t i = 0; i < st->render_nb; i++) if (st->render_binds[i].binding == COMP_BINDING_FRAME) frame_binding = i;
    if (frame_binding == UINT32_MAX) return;
    sg_buffer* previous = st->render_binds[frame_binding].buffer;
    st->render_binds[frame_binding].buffer = info->frame;
    draw_variants_mode(st, cmd, false, true, false);
    st->render_binds[frame_binding].buffer = previous;
}

/* the camera depth pre-pass: ordinary and virtual meshes through their depth programs (same vertex program and
   push constants as their draw pass apart from IsDepthPass, so positions are bit-identical) */
static void render_draw_prepass(void* user, VkCommandBuffer cmd, const sg_scene_hook_info* info)
{
    comp_state* st = user;
    /* A seeded camera depth already holds the virtual-geometry cut: draw only the hook-free ordinary meshes. */
    st->prepass_skip_virtual = (info->flags & SG_SCENE_RENDER_VG_SEEDED) != 0;
    st->prepass_vg_only = (info->flags & SG_SCENE_RENDER_VG_ONLY) != 0;
    draw_variants_mode(user, cmd, false, true, true);
    st->prepass_skip_virtual = false;
    st->prepass_vg_only = false;
}

static void render_select_geometry(void* user, VkCommandBuffer cmd, const sg_scene_hook_info* info, const sg_scene_geometry_dispatch* dispatch)
{
    comp_state* st = user;
    if (!st->binds_ready) return;
    sg_bind binds[SG_BINDING_MAX + 8]; uint32_t count = 0;
    for (uint32_t i = 0; i < st->render_nb; i++) {
        sg_bind bind = st->render_binds[i];
        if (bind.binding == SG_VG_HIZ_PREVIOUS_BINDING || bind.binding == SG_VG_HIZ_CURRENT_BINDING) continue;
        if (bind.binding == COMP_BINDING_FRAME) bind.buffer = info->frame;
        binds[count++] = bind;
    }
    if (dispatch->stage == SG_VG_SELECT_SHADE) {
        /* the vertex cache: each variant's queued tiles (scene_vg_gpu.h), indirect args at 16 bytes per variant id */
        if (!dispatch->indirect) return;
        for (uint32_t i = 0; i < st->draws.count && i + 1 < SG_VG_VCACHE_VARIANTS; i++) {
            sg_pipeline* pipeline = &st->draws.v[i].vcache;
            if (!pipeline->pipeline) continue;
            struct { uint64_t vertices, skinverts, skinmats, skins, records, out; uint32_t count, pad; } push = {
                0, 0, 0, 0, dispatch->vcache_lists + (uint64_t)(i + 1) * dispatch->vcache_capacity * 4u, dispatch->vcache_pool,
                dispatch->vcache_capacity, i + 1 };
            _Static_assert(sizeof push == COMP_DEFORM_PUSH_BYTES, "comp_codegen.c SgDeformPush");
            sg_cmd_bind(cmd, pipeline, binds, count, &push, sizeof push);
            bind_textures(st, cmd, VK_PIPELINE_BIND_POINT_COMPUTE, pipeline);
            vkCmdDispatchIndirect(cmd, dispatch->indirect->buffer, dispatch->indirect_offset + (VkDeviceSize)(i + 1) * 16u);
        }
        return;
    }
    binds[count++] = (sg_bind){ .binding = SG_VG_HIZ_PREVIOUS_BINDING, .image = dispatch->previous_hiz, .sampler = dispatch->sampler };
    binds[count++] = (sg_bind){ .binding = SG_VG_HIZ_CURRENT_BINDING, .image = dispatch->current_hiz, .sampler = dispatch->sampler };
    for (uint32_t i = 0; i < st->draws.count; i++) {
        sg_pipeline* pipeline = &st->draws.v[i].geometry;
        if (!pipeline->pipeline) continue;
        sg_vg_select_push push = { dispatch->root, dispatch->stage, dispatch->pass, dispatch->level, i + 1 };
        sg_cmd_bind(cmd, pipeline, binds, count, &push, sizeof push);
        bind_textures(st, cmd, VK_PIPELINE_BIND_POINT_COMPUTE, pipeline);
        if (dispatch->indirect) vkCmdDispatchIndirect(cmd, dispatch->indirect->buffer, dispatch->indirect_offset);
        else vkCmdDispatch(cmd, dispatch->groups, 1, 1);
    }
}

static uint32_t render_geometry_shade_mask(void* user)
{
    comp_state* st = user;
    uint32_t mask = 0;
    if (st->binds_ready) for (uint32_t i = 0; i < st->draws.count && i + 1 < SG_VG_VCACHE_VARIANTS; i++)
        if (st->draws.v[i].vcache.pipeline) mask |= 1u << (i + 1);
    return mask;
}

static uint32_t render_geometry_programs(void* user)
{
    comp_state* st = user;
    uint32_t n = 0;
    if (st->binds_ready) for (uint32_t i = 0; i < st->draws.count; i++) if (st->draws.v[i].geometry.pipeline) n++;
    return n;
}

static void render_draw_shadow(void* user, VkCommandBuffer cmd, const sg_scene_hook_info* info)
{
    (void)info;
    draw_variants(user, cmd, true);
}

/* ---- [Draw(AfterLighting)] screen hooks: each type with screen functions draws a fullscreen pass from the current image
   into the other one (hdr <-> the view's post image); an odd number of passes ends with a copy back into hdr */
static uint32_t screen_types(comp_state* st, uint32_t* out)
{
    uint32_t n = 0;
    for (uint32_t k = 0; k < st->type_count && n < 64; k++) {
        comp_rt* rt = &st->types[st->order[k]];
        if (rt->f.has_screen && rt->rpipe[4].pipeline && rt->count) out[n++] = st->order[k];
    }
    return n;
}

static void capture_destroy(comp_state* st, comp_capture* a)
{
    for (uint32_t k = 0; k < COMP_CAPTURES; k++) {
        if (a->layer[k]) vkDestroyImageView(st->ctx->device, a->layer[k], NULL);
        a->layer[k] = VK_NULL_HANDLE;
    }
    sg_image_destroy(st->ctx, &a->img);
    sg_buffer_destroy(st->ctx, &a->tiles);
}

/* the view's capture attachments for [Draw(Deferred)] pixel hooks (created on first use and on resize) */
static comp_capture* capture_images(comp_state* st, const void* key, uint32_t w, uint32_t h)
{
    comp_capture* a = NULL;
    for (int i = 0; i < 4 && !a; i++) if (st->captures[i].used && st->captures[i].key == key) a = &st->captures[i];
    for (int i = 0; i < 4 && !a; i++) if (!st->captures[i].used) a = &st->captures[i];
    if (!a) {
        a = &st->captures[0];
        for (int i = 1; i < 4; i++) if (st->captures[i].last < a->last) a = &st->captures[i];
    }
    if (a->key != key || a->w != w || a->h != h || !a->img.image) {
        a->used = false;
        if (a->img.image) {   /* a resize: rare, so simply wait for the GPU before replacing the layer views */
            vkDeviceWaitIdle(st->ctx->device);
            capture_destroy(st, a);
        }
        sg_image_desc d = { .width = w, .height = h, .depth = 1, .mips = 1, .layers = COMP_CAPTURES, .format = COMP_CAPTURE_FORMAT,
                            .usage = VK_IMAGE_USAGE_COLOR_ATTACHMENT_BIT, .view_type = VK_IMAGE_VIEW_TYPE_2D_ARRAY };
        if (sg_image_create(st->ctx, &d, &a->img)) return NULL;
        VkDeviceSize tiles = (VkDeviceSize)((w + COMP_DEFER_TILE - 1) / COMP_DEFER_TILE) * ((h + COMP_DEFER_TILE - 1) / COMP_DEFER_TILE);
        if (sg_buffer_create(st->ctx, tiles * 4, VK_BUFFER_USAGE_TRANSFER_DST_BIT, SG_MEM_GPU, &a->tiles)) { capture_destroy(st, a); return NULL; }
        for (uint32_t k = 0; k < COMP_CAPTURES; k++) {
            VkImageViewCreateInfo vi = { .sType = VK_STRUCTURE_TYPE_IMAGE_VIEW_CREATE_INFO, .image = a->img.image,
                .viewType = VK_IMAGE_VIEW_TYPE_2D, .format = COMP_CAPTURE_FORMAT,
                .subresourceRange = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 1, k, 1 } };
            if (vkCreateImageView(st->ctx->device, &vi, NULL, &a->layer[k]) != VK_SUCCESS) { capture_destroy(st, a); return NULL; }
        }
        a->key = key; a->w = w; a->h = h; a->used = true;
    }
    a->last = ++st->post_clock;
    return a;
}

/* a deferred variant draws through capture + resolve in this render (main renders; views draw it forward) */
static bool deferred_type(comp_state* st, const comp_variant* v);
static bool deferred_variant(comp_state* st, const comp_variant* v) { return v->deferred && v->capture.pipeline && v->resolve.pipeline && v->tiles.pipeline && deferred_type(st, v); }
/* SGPU_DEFERRED_TYPES=Name,Name (A/B): only these types' deferred methods draw deferred, the rest forward */
static bool deferred_type(comp_state* st, const comp_variant* v)
{
    static char list[512];
    static int init = 0;
    if (!init) { const char* e = getenv("SGPU_DEFERRED_TYPES"); snprintf(list, sizeof list, ",%s,", e ? e : "*"); init = 1; }
    if (!strcmp(list, ",*,")) return true;
    char key[128];
    snprintf(key, sizeof key, ",%s,", st->types[v->type].f.name);
    return strstr(list, key) != NULL;
}
static bool deferred_render(comp_state* st, const sg_scene_hook_info* info)
{
    if (!info || (info->flags & SG_SCENE_RENDER_VIEW)) return false;
    static int off = -1;   /* SGPU_DEFERRED=0 (A/B): deferred variants shade forward like every other mesh */
    if (off < 0) { const char* e = getenv("SGPU_DEFERRED"); off = e && e[0] == '0'; }
    if (off) return false;
    /* The virtual-geometry debug view: every type draws forward through the cluster debug pipeline. */
    sg_scene* debug_scene = sg_scene_module_get(st->game);
    sg_scene_draw_data debug_draw;
    if (debug_scene && sg_scene_get_virtual_draw_data(debug_scene, &debug_draw) && debug_draw.debug_mode) return false;
    bool any = false;
    for (uint32_t q = 0; q < st->draws.count; q++) any |= deferred_variant(st, &st->draws.v[q]);
    return any && capture_images(st, info->key, info->width, info->height) != NULL;
}

static sg_image* post_image(comp_state* st, const void* key, uint32_t w, uint32_t h)
{
    comp_post* a = NULL;
    for (int i = 0; i < 4 && !a; i++) if (st->posts[i].used && st->posts[i].key == key) a = &st->posts[i];
    for (int i = 0; i < 4 && !a; i++) if (!st->posts[i].used) a = &st->posts[i];
    if (!a) {   /* least recently used */
        a = &st->posts[0];
        for (int i = 1; i < 4; i++) if (st->posts[i].last < a->last) a = &st->posts[i];
    }
    if (a->key != key || a->w != w || a->h != h || !a->img.image) {
        if (a->img.image) {
            if (st->garbage_count == st->garbage_cap) { vkDeviceWaitIdle(st->ctx->device); sg_image_destroy(st->ctx, &a->img); }
            else { comp_garbage g = { 0 }; g.img = a->img; memset(&a->img, 0, sizeof a->img); st->garbage[st->garbage_count++] = g; }
        }
        sg_image_desc d = { .width = w, .height = h, .depth = 1, .mips = 1, .layers = 1, .format = SG_SCENE_FORMAT_HDR,
                            .usage = VK_IMAGE_USAGE_COLOR_ATTACHMENT_BIT, .view_type = VK_IMAGE_VIEW_TYPE_2D };
        if (sg_image_create(st->ctx, &d, &a->img)) { a->used = false; return NULL; }
        a->key = key; a->w = w; a->h = h; a->used = true;
    }
    a->last = ++st->post_clock;
    return &a->img;
}

/* one screen pass of a gated chain: src sampled, dst loaded (a skipped draw leaves it as it was), drawn when the
   record at `rec` of the gate buffer says so (pipe = the type's screen pipeline, or the copy pipeline: rt NULL) */
static void gated_screen_pass(comp_state* st, VkCommandBuffer cmd, const sg_scene_hook_info* info, const sg_scene_draw_data* dd,
                              comp_rt* rt, sg_image* src, sg_image* dst, VkDeviceSize rec)
{
    sg_bind binds[SG_BINDING_MAX + 8];
    VkViewport vp = { 0, 0, (float)info->width, (float)info->height, 0, 1 };
    VkRect2D sc = { { 0, 0 }, { info->width, info->height } };
    sg_cmd_image_barrier(cmd, src, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
    sg_cmd_image_barrier(cmd, dst, VK_IMAGE_LAYOUT_COLOR_ATTACHMENT_OPTIMAL);
    VkSampler lin = sg_sampler_get(st->ctx, &(sg_sampler_desc){ VK_FILTER_LINEAR, VK_SAMPLER_MIPMAP_MODE_NEAREST, VK_SAMPLER_ADDRESS_MODE_CLAMP_TO_EDGE, false });
    uint32_t nb = 0;
    if (rt) {
        nb = st->render_nb;
        memcpy(binds, st->render_binds, nb * sizeof *binds);
        binds[nb++] = (sg_bind){ .binding = COMP_BINDING_SCENE_COLOR, .image = src, .sampler = lin };
        binds[nb++] = (sg_bind){ .binding = COMP_BINDING_SCENE_DEPTH, .image = info->depth, .sampler = dd->shadow_sampler };
    } else binds[nb++] = (sg_bind){ .binding = 0, .image = src, .sampler = lin };
    VkRenderingAttachmentInfo att = { .sType = VK_STRUCTURE_TYPE_RENDERING_ATTACHMENT_INFO, .imageView = dst->view,
                                      .imageLayout = VK_IMAGE_LAYOUT_COLOR_ATTACHMENT_OPTIMAL,
                                      .loadOp = VK_ATTACHMENT_LOAD_OP_LOAD, .storeOp = VK_ATTACHMENT_STORE_OP_STORE };
    VkRenderingInfo ri = { .sType = VK_STRUCTURE_TYPE_RENDERING_INFO, .renderArea = sc, .layerCount = 1,
                           .colorAttachmentCount = 1, .pColorAttachments = &att };
    vkCmdBeginRendering(cmd, &ri);
    vkCmdSetViewport(cmd, 0, 1, &vp);
    vkCmdSetScissor(cmd, 0, 1, &sc);
    sg_pipeline* p = rt ? &rt->rpipe[4] : &st->copy_pipe;
    sg_cmd_bind(cmd, p, binds, nb, NULL, 0);
    if (rt) bind_textures(st, cmd, VK_PIPELINE_BIND_POINT_GRAPHICS, p);
    if (rt) bind_view_set(st, cmd, VK_PIPELINE_BIND_POINT_GRAPHICS, p, info);
    vkCmdDrawIndirect(cmd, st->gate.buffer, rec, 1, 16);
    vkCmdEndRendering(cmd);
    sg_cmd_barrier(cmd);
}

static void render_post(void* user, VkCommandBuffer cmd, const sg_scene_hook_info* info)
{
    comp_state* st = user;
    uint32_t list[64];
    uint32_t n = screen_types(st, list);
    if (!n || !st->binds_ready) return;
    sg_scene* scene = sg_scene_module_get(st->game);
    sg_image* other = post_image(st, info->key, info->width, info->height);
    if (!scene || !other) return;
    sg_scene_draw_data dd;
    sg_scene_get_draw_data(scene, &dd);
    /* fused screen passes (compile_screen_groups): while the screen list is the compiled plan, one pass per run of
       types, px.color chained in registers; asleep types skip their region (gate words) */
    const comp_fused_groups* fg = &st->fgroups;
    bool fused = fg->scount > 0 && fg->splan_n == n && memcmp(fg->splan, list, n * sizeof *list) == 0;
    for (uint32_t q = 0; fused && q < fg->scount; q++) fused = fg->spipe[q].pipeline != VK_NULL_HANDLE;
    if (fused) {
        bool gated = st->gate_on && !sg_game_is_editing(st->game) && st->gate_screens == n;
        struct { uint64_t gate; uint32_t pad0, pad1; } push = { gated ? st->gate.address : 0, 0, 0 };
        _Static_assert(sizeof push == COMP_SCREEN_FUSED_PUSH_BYTES, "comp_codegen.c SgScreenFusedPush");
        VkSampler lin = sg_sampler_get(st->ctx, &(sg_sampler_desc){ VK_FILTER_LINEAR, VK_SAMPLER_MIPMAP_MODE_NEAREST, VK_SAMPLER_ADDRESS_MODE_CLAMP_TO_EDGE, false });
        VkViewport vp = { 0, 0, (float)info->width, (float)info->height, 0, 1 };
        VkRect2D sc = { { 0, 0 }, { info->width, info->height } };
        sg_image* cur = info->hdr;
        for (uint32_t q = 0; q < fg->scount; q++) {
            sg_image* dst = cur == info->hdr ? other : info->hdr;
            sg_pipeline* p = (sg_pipeline*)&fg->spipe[q];
            uint32_t profile = fg->sn[q] > 1 ? sg_game_profile_begin(st->game, cmd, "screen:fused%u+%u", fg->sfirst[q], fg->sn[q])
                                             : sg_game_profile_begin(st->game, cmd, "screen:%s", st->types[list[fg->sfirst[q]]].f.name);
            sg_cmd_image_barrier(cmd, cur, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
            sg_cmd_image_barrier(cmd, dst, VK_IMAGE_LAYOUT_COLOR_ATTACHMENT_OPTIMAL);
            sg_bind binds[SG_BINDING_MAX + 8];
            uint32_t nb = st->render_nb;
            memcpy(binds, st->render_binds, nb * sizeof *binds);
            binds[nb++] = (sg_bind){ .binding = COMP_BINDING_SCENE_COLOR, .image = cur, .sampler = lin };
            binds[nb++] = (sg_bind){ .binding = COMP_BINDING_SCENE_DEPTH, .image = info->depth, .sampler = dd.shadow_sampler };
            VkRenderingAttachmentInfo att = { .sType = VK_STRUCTURE_TYPE_RENDERING_ATTACHMENT_INFO, .imageView = dst->view,
                                              .imageLayout = VK_IMAGE_LAYOUT_COLOR_ATTACHMENT_OPTIMAL,
                                              .loadOp = VK_ATTACHMENT_LOAD_OP_DONT_CARE, .storeOp = VK_ATTACHMENT_STORE_OP_STORE };
            VkRenderingInfo ri = { .sType = VK_STRUCTURE_TYPE_RENDERING_INFO, .renderArea = sc, .layerCount = 1,
                                   .colorAttachmentCount = 1, .pColorAttachments = &att };
            vkCmdBeginRendering(cmd, &ri);
            vkCmdSetViewport(cmd, 0, 1, &vp);
            vkCmdSetScissor(cmd, 0, 1, &sc);
            sg_cmd_bind(cmd, p, binds, nb, &push, sizeof push);
            bind_textures(st, cmd, VK_PIPELINE_BIND_POINT_GRAPHICS, p);
            bind_view_set(st, cmd, VK_PIPELINE_BIND_POINT_GRAPHICS, p, info);
            vkCmdDraw(cmd, 3, 1, 0, 0);
            vkCmdEndRendering(cmd);
            sg_cmd_barrier(cmd);
            sg_game_profile_end(st->game, cmd, profile);
            cur = dst;
        }
        if (cur != info->hdr) {
            uint32_t profile = sg_game_profile_begin(st->game, cmd, "screen:copy");
            sg_cmd_image_barrier(cmd, cur, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL);
            sg_cmd_image_barrier(cmd, info->hdr, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL);
            VkImageCopy c = { .srcSubresource = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 0, 1 }, .dstSubresource = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 0, 1 },
                              .extent = { info->width, info->height, 1 } };
            vkCmdCopyImage(cmd, cur->image, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL, info->hdr->image, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, 1, &c);
            sg_game_profile_end(st->game, cmd, profile);
        }
        sg_cmd_image_barrier(cmd, info->hdr, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
        return;
    }
    if (st->gate_on && !sg_game_is_editing(st->game) && st->gate_screens == n && st->copy_pipe.pipeline) {
        /* gated (play mode): type k draws hdr -> other when an even number of the types before it drew, other -> hdr when
           an odd number did (the GPU knows which: comp_gate_args_code); a skipped type touches nothing, and an odd total
           ends with a copy back. Asleep types cost two empty passes instead of a full-screen one. */
        for (uint32_t k = 0; k < n; k++) {
            comp_rt* rt = &st->types[list[k]];
            uint32_t profile = sg_game_profile_begin(st->game, cmd, "screen:%s", rt->f.name);
            gated_screen_pass(st, cmd, info, &dd, rt, info->hdr, other, COMP_GATE_SCREEN(k, 0));
            gated_screen_pass(st, cmd, info, &dd, rt, other, info->hdr, COMP_GATE_SCREEN(k, 1));
            sg_game_profile_end(st->game, cmd, profile);
        }
        uint32_t profile = sg_game_profile_begin(st->game, cmd, "screen:copy");
        gated_screen_pass(st, cmd, info, &dd, NULL, other, info->hdr, COMP_GATE_COPY);
        sg_game_profile_end(st->game, cmd, profile);
        sg_cmd_image_barrier(cmd, info->hdr, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
        return;
    }
    sg_image* cur = info->hdr;
    sg_bind binds[SG_BINDING_MAX + 8];
    VkViewport vp = { 0, 0, (float)info->width, (float)info->height, 0, 1 };
    VkRect2D sc = { { 0, 0 }, { info->width, info->height } };
    for (uint32_t k = 0; k < n; k++) {
        comp_rt* rt = &st->types[list[k]];
        sg_image* dst = cur == info->hdr ? other : info->hdr;
        sg_cmd_image_barrier(cmd, cur, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
        sg_cmd_image_barrier(cmd, dst, VK_IMAGE_LAYOUT_COLOR_ATTACHMENT_OPTIMAL);
        uint32_t nb = st->render_nb;
        memcpy(binds, st->render_binds, nb * sizeof *binds);
        binds[nb++] = (sg_bind){ .binding = COMP_BINDING_SCENE_COLOR, .image = cur, .sampler = sg_sampler_get(st->ctx, &(sg_sampler_desc){ VK_FILTER_LINEAR, VK_SAMPLER_MIPMAP_MODE_NEAREST, VK_SAMPLER_ADDRESS_MODE_CLAMP_TO_EDGE, false }) };
        binds[nb++] = (sg_bind){ .binding = COMP_BINDING_SCENE_DEPTH, .image = info->depth, .sampler = dd.shadow_sampler };
        VkRenderingAttachmentInfo att = { .sType = VK_STRUCTURE_TYPE_RENDERING_ATTACHMENT_INFO, .imageView = dst->view,
                                          .imageLayout = VK_IMAGE_LAYOUT_COLOR_ATTACHMENT_OPTIMAL,
                                          .loadOp = VK_ATTACHMENT_LOAD_OP_DONT_CARE, .storeOp = VK_ATTACHMENT_STORE_OP_STORE };
        VkRenderingInfo ri = { .sType = VK_STRUCTURE_TYPE_RENDERING_INFO, .renderArea = sc, .layerCount = 1,
                               .colorAttachmentCount = 1, .pColorAttachments = &att };
        vkCmdBeginRendering(cmd, &ri);
        vkCmdSetViewport(cmd, 0, 1, &vp);
        vkCmdSetScissor(cmd, 0, 1, &sc);
        sg_cmd_bind(cmd, &rt->rpipe[4], binds, nb, NULL, 0);
        bind_textures(st, cmd, VK_PIPELINE_BIND_POINT_GRAPHICS, &rt->rpipe[4]);
        bind_view_set(st, cmd, VK_PIPELINE_BIND_POINT_GRAPHICS, &rt->rpipe[4], info);
        vkCmdDraw(cmd, 3, 1, 0, 0);
        vkCmdEndRendering(cmd);
        sg_cmd_barrier(cmd);
        cur = dst;
    }
    if (cur != info->hdr) {
        sg_cmd_image_barrier(cmd, cur, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL);
        sg_cmd_image_barrier(cmd, info->hdr, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL);
        VkImageCopy c = { .srcSubresource = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 0, 1 }, .dstSubresource = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 0, 1 },
                          .extent = { info->width, info->height, 1 } };
        vkCmdCopyImage(cmd, cur->image, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL, info->hdr->image, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, 1, &c);
    }
    sg_cmd_image_barrier(cmd, info->hdr, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
}

/* types with AfterOpaque kernels and instances */
static uint32_t after_opaque_types(comp_state* st)
{
    uint32_t n = 0;
    for (uint32_t t = 0; t < st->type_count; t++) {
        comp_rt* rt = &st->types[t];
        if (!rt->count) continue;
        for (uint32_t q = 0; q < rt->f.method_count; q++)
            if (rt->f.methods[q].kind == COMP_METHOD_KERNEL && rt->f.methods[q].stage == COMP_STAGE_AFTER_OPAQUE) { n++; break; }
    }
    return n;
}

static void trace_bounds_issue(comp_state* st, VkCommandBuffer cmd, const sg_scene_hook_info* info);

static void second_poll(comp_state* st);
static void render_prepare(void* user, VkCommandBuffer cmd, const sg_scene_hook_info* info)
{
    comp_state* st = user;
    st->render_active = false;
    st->binds_ready = false;
    /* edit mode: nobody calls update(), so hot reload of the component files is polled here */
    if (sg_game_is_editing(st->game)) {
        double now = sg_time_seconds();
        if (now - st->edit_poll > 0.5) { st->edit_poll = now; comp_update(st->game, st, 1.0); }
    }
    /* edit mode: the game records no frames of its own (no begin_frame), so scene edits are picked up here, before
       anything decides whether there is something to draw (a type left uncompiled gets its first instance here) */
    sg_scene* scene = sg_scene_module_get(st->game);
    if (scene && sg_scene_generation(scene) != st->scene_gen) {
        sg_str diag = { 0 };
        st->keep_props = sg_scene_document_generation(scene) == st->doc_gen;   /* only clones were added */
        sg_result r = rebuild(st, NULL, 0, false, &diag);
        st->keep_props = false;
        if (diag.len) sg_log(st->ctx, SG_LOG_WARN, "components:\n%s", diag.data);
        if (r) sg_log(st->ctx, SG_LOG_ERROR, "components: rebuild failed: %s", sg_last_error());
        sg_str_free(&diag);
    }
    /* a progressive load's finished types, and the types whose first instance just appeared (compile only what the
       scene uses: synchronous headless, in the background with a window while the editor keeps drawing) */
    if (st->pending) pending_poll(st);
    else second_poll(st);
    if (reload_is_lazy(st)) reload_poll(st, false);
    else if (st->lazy_pending && !st->reload && !st->pending) lazy_reload(st);
    uint32_t list[64];
    bool cont;
    uint32_t n = render_types(st, list, &cont);
    bool up = st->up_requested && up_types(st) > 0;
    uint32_t slist[64];
    if (!n && !up && !st->draws.count && !screen_types(st, slist) && !after_opaque_types(st)) return;
    if (!build_render_binds(st, cmd, info)) return;
    st->binds_ready = true;
    if (up) up_dispatch(st, cmd);
    trace_bounds_issue(st, cmd, info);
}

/* the render programs' binds: the game's + frame + this render's sun shadow map (sgLightingStandard) */
static uint32_t render_pixel_binds(comp_state* st, sg_bind* out, sg_image* opaque_depth)
{
    uint32_t nb = st->render_nb;
    memcpy(out, st->render_binds, nb * sizeof *out);
    sg_scene* scene = sg_scene_module_get(st->game);
    if (scene) {
        sg_scene_draw_data dd;
        sg_scene_get_draw_data(scene, &dd);
        if (dd.shadow) {
            out[nb++] = (sg_bind){ .binding = COMP_BINDING_SHADOW_MAP, .image = dd.shadow, .sampler = dd.shadow_sampler };
            /* The shared bind list uses a read-only placeholder during opaque draw, never its depth attachment.
               The generic resolve has no depth binding; sg_cmd_bind ignores this unused entry. */
            if (st->opaque_depth) out[nb++] = (sg_bind){ .binding = COMP_BINDING_SCENE_DEPTH,
                .image = opaque_depth ? opaque_depth : dd.shadow, .sampler = dd.shadow_sampler };
        }
    }
    return nb;
}

/* ---- [Kernel(Stage = AfterOpaque)]: inside every main render after the opaque pass, the traced draws and the direct
   views (scene hook after_opaque, G-buffer mode): types in execution order, each type's kernels in file order, with
   the render's binds (frame constants = this render's camera), the texture array and the view set. Threads = 0: one
   thread per pixel of the view, groups folded into z past 65535. Play mode only, like every kernel. */
/* an AfterOpaque kernel: this render's binds, the texture array and the view set */
typedef struct sched_view_dispatch {
    comp_state* st;
    sg_pipeline* pipe;
    const sg_scene_hook_info* info;   /* valid until the batch is flushed (inside the hook) */
    uint32_t g[3];
} sched_view_dispatch;

static void record_view_dispatch(void* user, VkCommandBuffer cmd, const void* payload)
{
    (void)user;
    const sched_view_dispatch* d = payload;
    sg_cmd_bind(cmd, d->pipe, d->st->view_binds, d->st->view_nb, NULL, 0);
    bind_textures(d->st, cmd, VK_PIPELINE_BIND_POINT_COMPUTE, d->pipe);
    bind_view_set(d->st, cmd, VK_PIPELINE_BIND_POINT_COMPUTE, d->pipe, d->info);
    vkCmdDispatch(cmd, d->g[0], d->g[1], d->g[2]);
}

static void render_after_opaque(void* user, VkCommandBuffer cmd, const sg_scene_hook_info* info)
{
    comp_state* st = user;
    if (!st->binds_ready || sg_game_is_editing(st->game) || !info->view_set) return;
    /* one batch (scheduled like the frame's kernels, src/game/sched.h) */
    sched_prepare(st);
    if (!st->sched) return;
    sg_sched_begin(st->sched, st->game, cmd);
    sched_canon(st, st->render_binds, st->render_nb);
    /* the render's binds + its sun shadow map (volumetric light marches it per froxel) */
    st->view_nb = render_pixel_binds(st, st->view_binds, NULL);
    for (uint32_t k = 0; k < st->type_count; k++) {
        comp_rt* rt = &st->types[st->order[k]];
        if (!rt->f.kernel_count || !rt->count) continue;
        uint32_t kn = 0;
        for (uint32_t q = 0; q < rt->f.method_count && kn < COMP_MAX_KERNELS; q++) {
            const comp_method* m = &rt->f.methods[q];
            if (m->kind != COMP_METHOD_KERNEL) continue;
            sg_pipeline* p = &rt->kpipe[kn++];
            if (m->stage != COMP_STAGE_AFTER_OPAQUE || !p->pipeline) continue;
            uint64_t threads = m->threads ? m->threads : (uint64_t)info->width * info->height;
            uint64_t groups = (threads + m->local - 1) / m->local;
            if (!groups) continue;
            uint32_t gx = groups > 65535u ? 65535u : (uint32_t)groups;
            uint32_t gz = (uint32_t)((groups + gx - 1) / gx);
            char name[160];
            snprintf(name, sizeof name, "kernel:%s.%s", rt->f.name, m->name);
            sched_view_dispatch v = { st, p, info, { gx, rt->count, gz } };
            sg_sched_res res[SR_MAX];
            bool opaque = false;
            uint32_t n = sched_resolve(st, p->access, res, 0, &opaque);
            sched_dump(st, p, name);
            sg_sched_add(st->sched, record_view_dispatch, NULL, &v, sizeof v, name, true, res, n, opaque);
        }
    }
    sg_sched_flush(st->sched);
}

/* the fused traced pipeline was built for exactly this render list (the compile-time plan: types with OnRenderPixel /
   [Draw] ray functions by order, then name) */
static bool fuse_all(void)
{
    static int all = -1;
    if (all < 0) { const char* e = getenv("SGPU_TRACE_FUSE"); all = e && strcmp(e, "all") == 0; }
    return all != 0;
}

static bool fused_ready(comp_state* st, const uint32_t* list, uint32_t n)
{
    if (!st->link_pipe[4].pipeline || n < 2 || n > COMP_FUSED_MAX || fuse_disabled()) return false;
    uint32_t plan[64], m = 0;
    for (uint32_t t = 0; t < st->type_count; t++) {
        const comp_file* f = &st->types[t].f;
        if (!f->has_render) continue;
        uint32_t at = 0;
        while (at < m) {
            const comp_file* b = &st->types[plan[at]].f;
            if (b->order > f->order || (b->order == f->order && strcmp(b->name, f->name) > 0)) break;
            at++;
        }
        if (m >= 64) return false;
        for (uint32_t k = m++; k > at; k--) plan[k] = plan[k - 1];
        plan[at] = t;
    }
    if (m != n) return false;
    for (uint32_t k = 0; k < n; k++) if (plan[k] != list[k]) return false;
    return true;
}

/* SGPU_TRACE_BOUNDS=0: the traced passes ignore TraceBounds (A/B) */
static bool trace_bounds_off(void)
{
    static int off = -1;
    if (off < 0) { const char* e = getenv("SGPU_TRACE_BOUNDS"); off = e && e[0] == '0'; }
    return off != 0;
}

/* SGPU_TRACE_BOUNDS=empty: every box draws nothing (measures what a culled pass still costs; the image is wrong) */
static bool trace_bounds_empty(void)
{
    static int on = -1;
    if (on < 0) { const char* e = getenv("SGPU_TRACE_BOUNDS"); on = e && strcmp(e, "empty") == 0; }
    return on != 0;
}

/* ---- trace bounds (comp.h): in the render's prepare hook (after the GPU camera; the dispatches overlap the shadow
   pass), each traced type with TraceBounds ORs its boxes' tiles into its slot's mask in the view's args buffer; the
   camera level's passes (render_prepare_lit) read the masks behind a barrier, then clear them for the next render. */
static void trace_bounds_issue(comp_state* st, VkCommandBuffer cmd, const sg_scene_hook_info* info)
{
    st->bounds_on = false;
    if (trace_bounds_off() || !st->link_pipe[5].pipeline || info->width > 0xFFFFu || info->height > 0xFFFFu) return;
    uint32_t list[64];
    bool cont;
    uint32_t n = render_types(st, list, &cont);
    if (!(n > 1 || cont || st->opaque_depth) || n > COMP_TRACE_TYPES) return;   /* one DIRECT pass: nothing to skip */
    bool any = false;
    for (uint32_t k = 0; k < n; k++) {
        const comp_rt* rt = &st->types[list[k]];
        if (rt->f.has_trace_bounds && !rt->rpipe[9].pipeline) return;   /* (the fused pass reads every bounded slot) */
        if (rt->f.has_trace_bounds && (uint64_t)rt->count * (rt->f.trace_parts ? COMP_TRACE_PARTS : 1u) > 65535u) return;
        any |= rt->f.has_trace_bounds && rt->count;
    }
    if (!any) return;
    /* the accumulator render_prepare_lit takes for this render (same key, size and planes) */
    comp_acc* a = acc_get(st, info->key, info->width, info->height, (cont ? COMP_ACC_PLANES : COMP_ACC_PLANES_LITE) + (st->gbuffer ? 1u : 0u));
    if (!a) return;
    if (!st->bounds_logged) {
        st->bounds_logged = true;
        sg_str names = { 0 };
        for (uint32_t k = 0; k < n; k++)
            if (st->types[list[k]].f.has_trace_bounds) sg_str_appendf(&names, "%s%s", names.len ? ", " : "", st->types[list[k]].f.name);
        sg_log(st->ctx, SG_LOG_INFO, "components: trace bounds on (%s)", names.data ? names.data : "");
        sg_str_free(&names);
    }
    uint32_t profile = sg_game_profile_begin(st->game, cmd, "trace:bounds");
    uint32_t flags = ((info->flags & SG_SCENE_RENDER_UNROLLED) ? 1u : 0u) | (trace_bounds_empty() ? 2u : 0u);
    uint32_t slot_words = COMP_TRACE_SLOT_WORDS(info->width, info->height);
    for (uint32_t k = 0; k < n; k++) {
        comp_rt* rt = &st->types[list[k]];
        st->bounds_pads[k] = k + 1;   /* render_code: 1 + the slot */
        if (!rt->f.has_trace_bounds) {   /* no bounds: every tile */
            vkCmdFillBuffer(cmd, a->args.buffer, (COMP_TRACE_BASE + COMP_TRACE_MASKS + (VkDeviceSize)k * slot_words) * 4u,
                            (VkDeviceSize)slot_words * 4u, 0xFFFFFFFFu);
            continue;
        }
        if (!rt->count) continue;   /* no instances: its clear mask is exact */
        struct { uint64_t words; uint32_t slot, flags; } push = { a->args.address + (COMP_TRACE_BASE + COMP_TRACE_MASKS) * 4u, k, flags };
        _Static_assert(sizeof push == COMP_TRACE_PUSH_BYTES, "comp_codegen.c SgTraceBoundsPush");
        sg_cmd_bind(cmd, &rt->rpipe[9], st->render_binds, st->render_nb, &push, sizeof push);
        bind_textures(st, cmd, VK_PIPELINE_BIND_POINT_COMPUTE, &rt->rpipe[9]);
        bind_view_set(st, cmd, VK_PIPELINE_BIND_POINT_COMPUTE, &rt->rpipe[9], info);
        /* a workgroup per (instance, part) */
        vkCmdDispatch(cmd, rt->count * (rt->f.trace_parts ? COMP_TRACE_PARTS : 1u), 1, 1);
    }
    sg_game_profile_end(st->game, cmd, profile);
    st->bounds_on = true;
    st->bounds_key = info->key;
    st->bounds_acc = a;
    st->bounds_n = n;
}

/* After shadows (and opaque meshes when depth is requested): traced accumulation reads current lighting/depth.
   One type without continuations or opaque-depth queries draws DIRECT in render_draw. */
static void render_prepare_lit(void* user, VkCommandBuffer cmd, const sg_scene_hook_info* info)
{
    comp_state* st = user;
    if (!st->binds_ready) return;
    uint32_t list[64];
    bool cont;
    uint32_t n = render_types(st, list, &cont);
    if (!n) return;
    sg_bind binds[SG_BINDING_MAX + 8];
    uint32_t nb = render_pixel_binds(st, binds, st->opaque_depth ? info->depth : NULL);
    st->render_acc = 0;
    uint32_t unrolled = (info->flags & SG_SCENE_RENDER_UNROLLED) ? COMP_RP_UNROLLED : 0u;
    st->render_mode = COMP_RP_DIRECT | COMP_RP_FIRST | unrolled;
    /* the programs were compiled for the project's plan (plan_render_types): one listed type that was compiled into the
       accumulators (the plan's other types are not live or not compiled) still accumulates and resolves */
    if (n > 1 || cont || st->opaque_depth || !st->types[list[0]].rpipe[0].pipeline) {
        /* G-buffer mode: + the camera ray's surface plane (COMP_ACC_GPLANE*) */
        comp_acc* a = acc_get(st, info->key, info->width, info->height, (cont ? COMP_ACC_PLANES : COMP_ACC_PLANES_LITE) + (st->gbuffer ? 1u : 0u));
        if (!a) return;
        uint32_t levels = cont ? COMP_RAY_LEVELS : 1;
        /* the opaque pass's attachment set (with the G-buffer in G-buffer mode), write-masked */
        VkRenderingAttachmentInfo none[5];
        sg_image* att[5] = { info->hdr, info->ids, info->gnormal, info->galbedo, info->gvelocity };
        uint32_t natt = st->gbuffer && info->gnormal ? 5u : 2u;
        for (uint32_t i = 0; i < natt; i++) sg_cmd_image_barrier(cmd, att[i], VK_IMAGE_LAYOUT_COLOR_ATTACHMENT_OPTIMAL);
        for (uint32_t i = 0; i < natt; i++)
            none[i] = (VkRenderingAttachmentInfo){ .sType = VK_STRUCTURE_TYPE_RENDERING_ATTACHMENT_INFO, .imageView = att[i]->view,
                                                   .imageLayout = VK_IMAGE_LAYOUT_COLOR_ATTACHMENT_OPTIMAL,
                                                   .loadOp = (info->flags & SG_SCENE_RENDER_OPAQUE_READY) ? VK_ATTACHMENT_LOAD_OP_LOAD : VK_ATTACHMENT_LOAD_OP_DONT_CARE,
                                                   .storeOp = (info->flags & SG_SCENE_RENDER_OPAQUE_READY) ? VK_ATTACHMENT_STORE_OP_STORE : VK_ATTACHMENT_STORE_OP_DONT_CARE };
        VkRenderingInfo ri = { .sType = VK_STRUCTURE_TYPE_RENDERING_INFO, .renderArea = { { 0, 0 }, { info->width, info->height } }, .layerCount = 1,
                               .colorAttachmentCount = natt, .pColorAttachments = none };
        VkViewport vp = { 0, 0, (float)info->width, (float)info->height, 0, 1 };
        VkRect2D sc = { { 0, 0 }, { info->width, info->height } };
        if (cont) {
            static const uint32_t args[8] = { 3, 0, 0, 0, 3, 0, 0, 0 };
            vkCmdUpdateBuffer(cmd, a->args.buffer, 0, sizeof args, args);
            sg_cmd_barrier(cmd);
        }
        /* draw gate (play mode): a level-0 pass of an asleep type is skipped, except the first one (it starts the
           accumulators); deeper levels already draw only where a pixel continued */
        bool gated = st->gate_on && !sg_game_is_editing(st->game) && st->gate_traced == n;
        /* trace bounds: the camera level skips each bounded type outside its screen tiles */
        uint32_t pads[64] = { 0 };
        bool bounded = st->bounds_on && st->bounds_key == info->key && st->bounds_acc == a && st->bounds_n == n;
        st->bounds_on = false;
        if (bounded) {
            memcpy(pads, st->bounds_pads, n * sizeof *pads);
            /* the masks (their dispatches ran beside the shadow pass), then the tile words from them and the draw gate */
            sg_cmd_barrier(cmd);
            struct { uint64_t words, gate; uint32_t n, size; } tp = {
                a->args.address + COMP_TRACE_BASE * 4u, gated ? st->gate.address : 0, n, info->width | (info->height << 16) };
            _Static_assert(sizeof tp == COMP_TRACE_TILES_PUSH_BYTES, "comp_codegen.c SgTraceTilesPush");
            uint32_t tiles = ((info->width + 15u) >> 4) * ((info->height + 15u) >> 4);
            sg_cmd_bind(cmd, &st->link_pipe[5], binds, nb, &tp, sizeof tp);
            bind_textures(st, cmd, VK_PIPELINE_BIND_POINT_COMPUTE, &st->link_pipe[5]);
            vkCmdDispatch(cmd, (tiles + 63) / 64, 1, 1);
            sg_cmd_barrier(cmd);
        }
        /* the fused pass (comp_render_fused_code) draws the continuation levels: few pixels run there, so one pass instead
           of one per type wins. The camera level stays one pass per type: the fused program needs the registers of its
           heaviest type everywhere (247 vs 96..168 on the island), which costs the full-screen types more occupancy than
           the passes it saves (SGPU_TRACE_FUSE=all fuses it too) */
        uint32_t fused_from = fused_ready(st, list, n) ? (fuse_all() ? 0u : 1u) : levels;
        for (uint32_t level = 0; level < levels; level++) {
            if (level >= fused_from) {
                struct { uint64_t acc; uint32_t mode, pad; uint64_t args, gate; } fpush = {
                    a->buf.address, level | COMP_RP_FIRST | (cont ? COMP_RP_CONT : 0u) | unrolled | (gated ? COMP_RP_GATED : 0u), bounded ? 1u : 0u,
                    a->args.address, gated ? st->gate.address : 0 };
                _Static_assert(sizeof fpush == COMP_FUSED_PUSH_BYTES, "comp_codegen.c fused SgRenderPush");
                uint32_t profile = sg_game_profile_begin(st->game, cmd, "trace:fused[%u]", level);
                vkCmdBeginRendering(cmd, &ri);
                vkCmdSetViewport(cmd, 0, 1, &vp);
                vkCmdSetScissor(cmd, 0, 1, &sc);
                sg_cmd_bind(cmd, &st->link_pipe[4], binds, nb, &fpush, sizeof fpush);
                bind_textures(st, cmd, VK_PIPELINE_BIND_POINT_GRAPHICS, &st->link_pipe[4]);
                if (level == 0) vkCmdDraw(cmd, 3, 1, 0, 0);
                else vkCmdDrawIndirect(cmd, a->args.buffer, (VkDeviceSize)(level - 1) * 16, 1, 16);
                vkCmdEndRendering(cmd);
                sg_cmd_barrier(cmd);
                sg_game_profile_end(st->game, cmd, profile);
                continue;
            }
            for (uint32_t k = 0; k < n; k++) {
                /* the camera level: a group of types sharing one fused pass (plan_fused_groups) */
                const comp_fused_groups* fg = &st->fgroups;
                uint32_t gi = UINT32_MAX;
                if (level == 0 && fused_from > 0 && fused_ready(st, list, n))
                    for (uint32_t q = 0; q < fg->count; q++) if (fg->first[q] == k && fg->n[q] > 1 && fg->pipe[q].pipeline) gi = q;
                if (gi != UINT32_MAX) {
                    struct { uint64_t acc; uint32_t mode, pad; uint64_t args, gate; } gpush = {
                        a->buf.address, (k == 0 ? COMP_RP_FIRST : 0u) | (cont ? COMP_RP_CONT : 0u) | unrolled | (gated ? COMP_RP_GATED : 0u), bounded ? 1u : 0u,
                        a->args.address, gated ? st->gate.address : 0 };
                    uint32_t profile = sg_game_profile_begin(st->game, cmd, "trace:group%u+%u[0]", k, fg->n[gi]);
                    vkCmdBeginRendering(cmd, &ri);
                    vkCmdSetViewport(cmd, 0, 1, &vp);
                    vkCmdSetScissor(cmd, 0, 1, &sc);
                    sg_cmd_bind(cmd, (sg_pipeline*)&fg->pipe[gi], binds, nb, &gpush, sizeof gpush);
                    bind_textures(st, cmd, VK_PIPELINE_BIND_POINT_GRAPHICS, (sg_pipeline*)&fg->pipe[gi]);
                    vkCmdDraw(cmd, 3, 1, 0, 0);
                    vkCmdEndRendering(cmd);
                    sg_cmd_barrier(cmd);
                    sg_game_profile_end(st->game, cmd, profile);
                    k += fg->n[gi] - 1;
                    continue;
                }
                comp_rt* rt = &st->types[list[k]];
                render_push push = { a->buf.address, level | (k == 0 ? COMP_RP_FIRST : 0u) | (cont ? COMP_RP_CONT : 0u) | unrolled,
                                     level == 0 ? pads[k] : 0u, a->args.address };
                uint32_t profile = sg_game_profile_begin(st->game, cmd, "trace:%s[%u]", rt->f.name, level);
                vkCmdBeginRendering(cmd, &ri);
                vkCmdSetViewport(cmd, 0, 1, &vp);
                vkCmdSetScissor(cmd, 0, 1, &sc);
                sg_cmd_bind(cmd, &rt->rpipe[1], binds, nb, &push, sizeof push);
                bind_textures(st, cmd, VK_PIPELINE_BIND_POINT_GRAPHICS, &rt->rpipe[1]);
                if (level == 0 && pads[k]) vkCmdDraw(cmd, 6, 1, 0, 0);   /* trace bounds: the rect of tiles it runs on */
                else if (level == 0 && gated && k > 0) vkCmdDrawIndirect(cmd, st->gate.buffer, COMP_GATE_TRACED(k), 1, 16);
                else if (level == 0) vkCmdDraw(cmd, 3, 1, 0, 0);
                else vkCmdDrawIndirect(cmd, a->args.buffer, (VkDeviceSize)(level - 1) * 16, 1, 16);
                vkCmdEndRendering(cmd);
                sg_cmd_barrier(cmd);
                sg_game_profile_end(st->game, cmd, profile);
            }
        }
        if (bounded) {   /* the rects and masks start the next render clear */
            vkCmdFillBuffer(cmd, a->args.buffer, (COMP_TRACE_BASE + COMP_TRACE_RECTS) * 4u,
                            ((VkDeviceSize)(COMP_TRACE_MASKS - COMP_TRACE_RECTS) + (VkDeviceSize)n * COMP_TRACE_SLOT_WORDS(info->width, info->height)) * 4u, 0);
            sg_cmd_barrier(cmd);
        }
        st->render_acc = a->buf.address;
        st->render_mode = COMP_RP_RESOLVE | (cont ? COMP_RP_CONT : 0u) | unrolled;
    }
    st->render_active = true;
}

static void render_draw_opaque(void* user, VkCommandBuffer cmd, const sg_scene_hook_info* info)
{
    comp_state* st = user;
    st->defer_skip = deferred_render(st, info);
    st->depth_complete = (info->flags & SG_SCENE_RENDER_DEPTH_COMPLETE) != 0;
    draw_variants(st, cmd, false);
    st->depth_complete = false;
    st->defer_skip = false;
}

/* ---- deferred mesh pixels ([Draw(Field, Deferred)]): after the opaque pass, the deferred variants rasterise only their
   depth and their pixel hook's inputs into the view's capture attachments (depth tested against everything opaque, so
   each pixel keeps the surface that won it), then one fullscreen pass per variant runs the hook on its pixels in whole
   2x2 quads into the opaque attachments (comp_codegen.c mesh_fragment_code_ex). Tiny and grazing triangles no longer
   pay for partly covered quads: the hook runs about once per visible pixel. */
static void render_draw_deferred(void* user, VkCommandBuffer cmd, const sg_scene_hook_info* info)
{
    comp_state* st = user;
    if (!st->binds_ready || !deferred_render(st, info)) return;
    sg_scene* scene = sg_scene_module_get(st->game);
    sg_scene_draw_data dd;
    if (!scene) return;
    sg_scene_get_draw_data(scene, &dd);
    if (!dd.claims || !dd.draws) return;
    comp_capture* cap = capture_images(st, info->key, info->width, info->height);
    if (!cap) return;
    VkMemoryBarrier2 mb = {
        .sType = VK_STRUCTURE_TYPE_MEMORY_BARRIER_2,
        .srcStageMask = VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT, .srcAccessMask = VK_ACCESS_2_MEMORY_WRITE_BIT,
        .dstStageMask = VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT, .dstAccessMask = VK_ACCESS_2_MEMORY_READ_BIT | VK_ACCESS_2_MEMORY_WRITE_BIT,
    };
    VkDependencyInfo di = { .sType = VK_STRUCTURE_TYPE_DEPENDENCY_INFO, .memoryBarrierCount = 1, .pMemoryBarriers = &mb };
    vkCmdPipelineBarrier2(cmd, &di);
    sg_cmd_image_barrier(cmd, &cap->img, VK_IMAGE_LAYOUT_COLOR_ATTACHMENT_OPTIMAL);
    VkViewport vp = { 0, 0, (float)info->width, (float)info->height, 0.0f, 1.0f };
    VkRect2D sc = { { 0, 0 }, { info->width, info->height } };
    {
        VkRenderingAttachmentInfo c[COMP_CAPTURES];
        for (int k = 0; k < COMP_CAPTURES; k++)
            c[k] = (VkRenderingAttachmentInfo){ .sType = VK_STRUCTURE_TYPE_RENDERING_ATTACHMENT_INFO, .imageView = cap->layer[k],
                .imageLayout = VK_IMAGE_LAYOUT_COLOR_ATTACHMENT_OPTIMAL,
                .loadOp = k == 2 ? VK_ATTACHMENT_LOAD_OP_CLEAR : VK_ATTACHMENT_LOAD_OP_DONT_CARE,
                .storeOp = VK_ATTACHMENT_STORE_OP_STORE };   /* the ids layer clears to 0 (no variant owns the pixel); the
                                                                 rest is only read where a variant wrote it */
        VkRenderingAttachmentInfo d = { .sType = VK_STRUCTURE_TYPE_RENDERING_ATTACHMENT_INFO, .imageView = info->depth->view,
            .imageLayout = VK_IMAGE_LAYOUT_DEPTH_ATTACHMENT_OPTIMAL, .loadOp = VK_ATTACHMENT_LOAD_OP_LOAD, .storeOp = VK_ATTACHMENT_STORE_OP_STORE };
        VkRenderingInfo ri = { .sType = VK_STRUCTURE_TYPE_RENDERING_INFO, .renderArea = sc, .layerCount = 1,
                               .colorAttachmentCount = COMP_CAPTURES, .pColorAttachments = c, .pDepthAttachment = &d };
        vkCmdBeginRendering(cmd, &ri);
        vkCmdSetViewport(cmd, 0, 1, &vp);
        vkCmdSetScissor(cmd, 0, 1, &sc);
        draw_variants_mode_ex(st, cmd, false, false, false, true);
        vkCmdEndRendering(cmd);
    }
    sg_cmd_image_barrier(cmd, &cap->img, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
    {   /* the covered tiles (comp_defer_tile_mask_code) */
        static int all_tiles = -1;   /* SGPU_DEFER_TILES=0 (A/B): every tile marked, the resolve covers the whole screen */
        if (all_tiles < 0) { const char* e = getenv("SGPU_DEFER_TILES"); all_tiles = e && e[0] == '0'; }
        sg_pipeline* mp = NULL;
        for (uint32_t q = 0; q < st->draws.count && !mp; q++) if (deferred_variant(st, &st->draws.v[q])) mp = &st->draws.v[q].tiles;
        uint32_t tp[3] = { info->width, info->height, all_tiles ? 1u : 0u };
        sg_bind mb[2] = { { .binding = 0, .image = &cap->img, .sampler = dd.shadow_sampler }, { .binding = 1, .buffer = &cap->tiles } };
        uint32_t profile = sg_game_profile_begin(st->game, cmd, "scene.defer_tiles");
        sg_cmd_dispatch(cmd, mp, mb, 2, tp, sizeof tp, (info->width + COMP_DEFER_TILE - 1) / COMP_DEFER_TILE,
                        (info->height + COMP_DEFER_TILE - 1) / COMP_DEFER_TILE, 1);
        sg_game_profile_end(st->game, cmd, profile);
        vkCmdPipelineBarrier2(cmd, &di);   /* the mask, for the resolve's vertex stage */
    }
    {
        sg_image* targets[5] = { info->hdr, info->ids, info->gnormal, info->galbedo, info->gvelocity };
        VkRenderingAttachmentInfo c[5];
        uint32_t nc = g_copts.nformats < 5 ? g_copts.nformats : 5;
        for (uint32_t k = 0; k < nc; k++) {
            if (!targets[k]) return;
            c[k] = (VkRenderingAttachmentInfo){ .sType = VK_STRUCTURE_TYPE_RENDERING_ATTACHMENT_INFO, .imageView = targets[k]->view,
                .imageLayout = VK_IMAGE_LAYOUT_COLOR_ATTACHMENT_OPTIMAL, .loadOp = VK_ATTACHMENT_LOAD_OP_LOAD, .storeOp = VK_ATTACHMENT_STORE_OP_STORE };
        }
        VkRenderingInfo ri = { .sType = VK_STRUCTURE_TYPE_RENDERING_INFO, .renderArea = sc, .layerCount = 1,
                               .colorAttachmentCount = nc, .pColorAttachments = c };
        vkCmdBeginRendering(cmd, &ri);
        vkCmdSetViewport(cmd, 0, 1, &vp);
        vkCmdSetScissor(cmd, 0, 1, &sc);
        sg_bind binds[SG_BINDING_MAX + 16];
        uint32_t nb = st->render_nb;
        memcpy(binds, st->render_binds, nb * sizeof *binds);
        binds[nb++] = (sg_bind){ .binding = COMP_BINDING_SHADOW_MAP, .image = dd.shadow, .sampler = dd.shadow_sampler };
        binds[nb++] = (sg_bind){ .binding = COMP_BINDING_MATERIAL_TEX, .image = dd.textures, .sampler = dd.texture_sampler };
        binds[nb++] = (sg_bind){ .binding = COMP_BINDING_MATERIAL_NORMAL_TEX, .image = dd.normal_textures, .sampler = dd.texture_sampler };
        binds[nb++] = (sg_bind){ .binding = COMP_BINDING_MATERIAL_ORM_TEX, .image = dd.orm_textures, .sampler = dd.texture_sampler };
        binds[nb++] = (sg_bind){ .binding = COMP_BINDING_CAPTURE, .image = &cap->img, .sampler = dd.shadow_sampler };
        binds[nb++] = (sg_bind){ .binding = COMP_BINDING_TILE_MASK, .buffer = &cap->tiles };
        uint32_t tiles_x = (info->width + COMP_DEFER_TILE - 1) / COMP_DEFER_TILE, tiles_y = (info->height + COMP_DEFER_TILE - 1) / COMP_DEFER_TILE;
        struct { uint64_t vertices, skinverts, skinmats, skins, drawinfo, claims; uint32_t size, pad; uint64_t drawaux, sourceids; } push = {
            dd.vertices, dd.skinverts, dd.skinmats, dd.skins, dd.draw_info, dd.claims, info->width | (info->height << 16), 0u, dd.draw_aux, dd.source_ids };
        for (uint32_t k = 0; k < st->type_count; k++)
            for (uint32_t q = 0; q < st->draws.count; q++) {
                comp_variant* v = &st->draws.v[q];
                if (v->type != st->order[k] || !deferred_variant(st, v)) continue;
                uint32_t profile = sg_game_profile_begin(st->game, cmd, "resolve:%s", st->types[v->type].f.name);
                sg_cmd_bind(cmd, &v->resolve, binds, nb, &push, sizeof push);
                bind_textures(st, cmd, VK_PIPELINE_BIND_POINT_GRAPHICS, &v->resolve);
                vkCmdDraw(cmd, 6, tiles_x * tiles_y, 0, 0);   /* one quad per covered tile (comp_defer_tile_vertex_code) */
                sg_game_profile_end(st->game, cmd, profile);
            }
        vkCmdEndRendering(cmd);
    }
}

static void render_draw(void* user, VkCommandBuffer cmd, const sg_scene_hook_info* info)
{
    (void)info;
    comp_state* st = user;
    if (!st->opaque_depth) {
        st->defer_skip = deferred_render(st, info);
        st->depth_complete = (info->flags & SG_SCENE_RENDER_DEPTH_COMPLETE) != 0;
        draw_variants(st, cmd, false);
        st->depth_complete = false;
        st->defer_skip = false;
    }
    if (!st->render_active) return;
    st->render_active = false;
    uint32_t list[64];
    bool cont;
    uint32_t n = render_types(st, list, &cont);
    if (!n) return;
    comp_rt* rt = &st->types[list[n - 1]];
    /* DIRECT: the one type's opaque program; else the generic resolve (link[COMP_LINK_RESOLVE], shared by the plan) */
    sg_pipeline* p = (st->render_mode & COMP_RP_DIRECT) ? &rt->rpipe[0] : &st->link_pipe[COMP_LINK_RESOLVE];
    if (!p->pipeline) return;   /* (a progressive load: the resolve is not live yet; the accumulators wait) */
    render_push push = { st->render_acc, st->render_mode, 0, 0 };
    sg_bind binds[SG_BINDING_MAX + 8];
    uint32_t nb = render_pixel_binds(st, binds, NULL);
    uint32_t profile = sg_game_profile_begin(st->game, cmd, "trace-resolve:%s", rt->f.name);
    sg_cmd_bind(cmd, p, binds, nb, &push, sizeof push);
    bind_textures(st, cmd, VK_PIPELINE_BIND_POINT_GRAPHICS, p);
    /* DIRECT (the only rendering type): skipped on the GPU while all its instances are asleep (play mode) */
    if ((st->render_mode & COMP_RP_DIRECT) && st->gate_on && !sg_game_is_editing(st->game) && st->gate_traced == n)
        vkCmdDrawIndirect(cmd, st->gate.buffer, COMP_GATE_TRACED(0), 1, 16);
    else vkCmdDraw(cmd, 3, 1, 0, 0);
    sg_game_profile_end(st->game, cmd, profile);
}

/* direct views: inside a view's opaque pass, the [Draw(Field)] meshes again with the view's frame constants */
static void render_draw_view(void* user, VkCommandBuffer cmd, const sg_scene_hook_info* info)
{
    comp_state* st = user;
    if (!st->binds_ready || !st->draws.count) return;
    uint32_t fi = UINT32_MAX;
    for (uint32_t i = 0; i < st->render_nb && fi == UINT32_MAX; i++) if (st->render_binds[i].binding == COMP_BINDING_FRAME) fi = i;
    if (fi == UINT32_MAX) return;
    sg_buffer* keep = st->render_binds[fi].buffer;
    st->render_binds[fi].buffer = info->frame;
    draw_variants(st, cmd, false);
    st->render_binds[fi].buffer = keep;
}

/* the views mesh pixel hooks may show (sgShowView(k)): literal indices, or all of them */
static uint32_t direct_view_mask(comp_state* st)
{
    uint32_t mask = 0;
    for (uint32_t t = 0; t < st->type_count; t++) {
        const char* c = st->types[t].f.code;
        if (!st->types[t].f.has_mesh_draw || !c) continue;
        for (const char* p = strstr(c, "sgShowView"); p; p = strstr(p + 10, "sgShowView")) {
            const char* q = p + 10;
            while (*q == ' ' || *q == '\t') q++;
            if (*q != '(') continue;
            q++;
            while (*q == ' ') q++;
            char* end = NULL;
            long k = strtol(q, &end, 10);
            while (end && (*end == ' ' || *end == 'u')) end++;
            if (end != q && end && *end == ')' && k >= 0 && k < (long)SG_SCENE_VIEWS) mask |= 1u << k;
            else mask = (1u << SG_SCENE_VIEWS) - 1u;
        }
    }
    return mask;
}

static void render_hook(comp_state* st)
{
    sg_scene* scene = sg_scene_module_get(st->game);
    if (scene) sg_scene_set_direct_views(scene, direct_view_mask(st));
    if (!scene) return;
    st->opaque_depth = false;
    for (uint32_t t = 0; t < st->type_count; t++) st->opaque_depth |= st->types[t].f.uses_opaque_depth;
    sg_scene_hook h = { .prepare = render_prepare, .draw = render_draw, .user = st, .pre_cull = render_pre_cull,
        .draw_shadow = render_draw_shadow, .post = render_post, .prepare_lit = render_prepare_lit, .draw_view = render_draw_view,
        .draw_opaque = st->opaque_depth ? render_draw_opaque : NULL,
        .select_geometry = render_select_geometry, .geometry_programs = render_geometry_programs, .geometry_shade_mask = render_geometry_shade_mask, .draw_depth = render_draw_depth, .draw_prepass = render_draw_prepass, .draw_deferred = render_draw_deferred,
        .after_opaque = render_after_opaque };
    st->hooked = sg_scene_add_hook(scene, &h) == SG_OK;
}

/* ------------------------------------------------------------------ [Message] / [Rpc]
 *
 * GPU side (sgpu_components.glsl, comp_codegen.c): sends append 64-byte records to the inbox being written (or, for
 * RPCs bound for other machines, to the outgoing ring). Before every tick: the inboxes swap (the table's global
 * entries, one vkCmdUpdateBuffer), the link program pushes every record of the inbox to apply (plus the RPC records
 * received over the net, uploaded for this tick) onto its target instance's list, each type's message program applies
 * its instances' lists in key order, and the applied inbox's count is cleared. Every frame the inbox headers (lost
 * counters) and, when networked, the outgoing ring are copied to a readback slot; update() hands the ring's records to
 * the net module (net_outgoing), which ships them unread and returns other machines' records (net_incoming). */

static sg_result messages_init(comp_state* st)
{
    st->msg_on = false;
    for (uint32_t t = 0; t < st->type_count; t++) st->msg_on |= st->types[t].f.message_count > 0;
    if (!st->msg_on || st->inbox[0].buffer) return upload_table(st);
    sg_result r = SG_OK;
    for (int i = 0; i < 2 && !r; i++) r = sg_buffer_create(st->ctx, COMP_INBOX_BYTES, SG_BUFFER_USAGE_WEB_ATOMICS, SG_MEM_GPU, &st->inbox[i]);
    if (!r) r = sg_buffer_create(st->ctx, COMP_RING_BYTES, SG_BUFFER_USAGE_WEB_ATOMICS, SG_MEM_GPU, &st->rpc_ring);
    static const uint32_t zero[4] = { 0, 0, 0, 0 };
    for (int i = 0; i < 2 && !r; i++) r = sg_immediate_upload(st->ctx, &st->inbox[i], 0, zero, 16);
    if (!r) r = sg_immediate_upload(st->ctx, &st->rpc_ring, 0, zero, 16);
    if (!r) r = upload_table(st);
    return r;
}

/* a host-visible slot whose last GPU use has finished (NULL: all in flight) */
static comp_io_slot* io_slot(comp_state* st, comp_io_slot* slots, uint32_t* next, VkDeviceSize bytes, sg_mem_kind kind)
{
    comp_io_slot* s = &slots[*next % 4];
    if (s->pending && !sg_timeline_reached(st->ctx, s->value)) return NULL;
    if (s->buf.size < bytes) {
        retire(st, &s->buf, NULL);
        if (sg_buffer_create(st->ctx, bytes, 0, kind, &s->buf)) return NULL;
    }
    (*next)++;
    return s;
}

static void messages_apply(comp_state* st, VkCommandBuffer cmd)
{
    if (!st->msg_on || !st->link_pipe[0].pipeline || !st->inbox[0].buffer) return;
    /* RPC records received over the net: one upload slot for this tick */
    comp_io_slot* net = NULL;
    uint32_t n = 0;
    if (st->net_in_count) {
        n = st->net_in_count < COMP_MSG_CAPACITY ? st->net_in_count : COMP_MSG_CAPACITY;
        net = io_slot(st, st->net_slots, &st->net_next, 16 + (VkDeviceSize)n * COMP_MSG_BYTES, SG_MEM_UPLOAD);
        if (net) {
            uint32_t hdr[4] = { n, 0, 0, 0 };
            memcpy(net->buf.mapped, hdr, 16);
            memcpy((uint8_t*)net->buf.mapped + 16, st->net_in, (size_t)n * COMP_MSG_BYTES);
            memmove(st->net_in, st->net_in + (size_t)n * COMP_MSG_BYTES, (size_t)(st->net_in_count - n) * COMP_MSG_BYTES);
            st->net_in_count -= n;
            net->value = sg_timeline_last_submitted(st->ctx) + 1;   /* the frame being recorded */
            net->pending = true;
        } else n = 0;
    }
    /* collisions of the physics step(s) since the last tick: messages into the inbox about to be applied */
    sg_physics* ph = st->link_pipe[1].pipeline ? sg_physics_module_get(st->game) : NULL;
    uint64_t ev_addr = ph && ph == st->ev_phys ? sg_physics_contact_events_address(ph) : 0;
    if (ev_addr && sg_physics_event_steps(ph) != st->ev_seen) {
        st->ev_seen = sg_physics_event_steps(ph);
        struct { uint64_t events; uint32_t pad[2]; } push = { ev_addr, { 0, 0 } };
        _Static_assert(sizeof push == COMP_COLLIDE_PUSH_BYTES, "comp_codegen.c SgCollidePush");
        sg_cmd_barrier(cmd);
        bind_textures(st, cmd, VK_PIPELINE_BIND_POINT_COMPUTE, &st->link_pipe[1]);
        sg_game_dispatch(st->game, cmd, &st->link_pipe[1], &push, sizeof push, (2 * COMP_CONTACT_CAPACITY) / 64, 1, 1);
    }
    st->write_box ^= 1u;   /* what was written since the last tick is applied now */
    uint32_t g[16];
    table_globals(st, g, net ? &net->buf : NULL, n);
    sg_cmd_barrier(cmd);
    vkCmdUpdateBuffer(cmd, st->table.buffer, 0, sizeof g, g);
    /* a type that just went live (progressive load): the link program filled its lists during ticks its message
       program did not run; those links point into inboxes since reused, so the lists start empty */
    for (uint32_t t = 0; t < st->type_count; t++) {
        comp_rt* rt = &st->types[t];
        if (!rt->heads_reset) continue;
        rt->heads_reset = false;
        if (rt->heads.buffer) vkCmdFillBuffer(cmd, rt->heads.buffer, 0, VK_WHOLE_SIZE, 0xFFFFFFFFu);
    }
    sg_cmd_barrier(cmd);
    bind_textures(st, cmd, VK_PIPELINE_BIND_POINT_COMPUTE, &st->link_pipe[0]);
    sg_game_dispatch(st->game, cmd, &st->link_pipe[0], NULL, 0, (2 * COMP_MSG_CAPACITY) / 64, 1, 1);
    for (uint32_t k = 0; k < st->type_count; k++) {
        comp_rt* rt = &st->types[st->order[k]];
        if (!rt->f.message_count || !rt->count || !rt->rpipe[3].pipeline) continue;
        bind_textures(st, cmd, VK_PIPELINE_BIND_POINT_COMPUTE, &rt->rpipe[3]);
        sg_game_dispatch(st->game, cmd, &rt->rpipe[3], NULL, 0, (rt->count + 63) / 64, 1, 1);
    }
    vkCmdFillBuffer(cmd, st->inbox[st->write_box ^ 1u].buffer, 0, 4, 0);    /* applied: empty (lost counters stay) */
    vkCmdFillBuffer(cmd, st->inbox[st->write_box ^ 1u].buffer, 12, 4, 0);   /* sort scratch */
    sg_cmd_barrier(cmd);
}

/* ---- OnAudio: every frame (play mode, something listening) the types with OnAudio render the next block of samples
   into a host-visible slot; finished slots are pushed in cursor order to the audio module's component stream. The
   block tops what is queued in the stream plus what is in flight up to a few frames of audio, so latency follows the
   frame rate and the stream stays continuous (blocks are back to back on the sample cursor; an underrun plays
   silence and the next block catches up). */
#define COMP_AUDIO_MAX_BLOCK 16384u   /* samples per block (slot size) */

static uint32_t audio_inflight(comp_state* st)
{
    uint32_t n = 0;
    for (int i = 0; i < COMP_AUDIO_SLOTS; i++) if (st->aslots[i].pending && st->aslots[i].gen == st->agen) n += st->aslots[i].frames;
    return n;
}

/* per-type aux records and previous-block copy for count instances (cleared: nothing to blend from) */
static bool audio_buffers(comp_state* st, VkCommandBuffer cmd, comp_rt* rt)
{
    if (rt->acap >= rt->count && rt->abuf.buffer && rt->aprev.buffer) return true;
    uint32_t cap = 16;
    while (cap < rt->count) cap *= 2;
    retire(st, &rt->abuf, NULL);
    retire(st, &rt->aprev, NULL);
    rt->acap = 0;
    VkDeviceSize ss = rt->f.struct_size ? rt->f.struct_size : 16;
    if (sg_buffer_create(st->ctx, (VkDeviceSize)2 * cap * COMP_AUDIO_AUX_BYTES, 0, SG_MEM_GPU, &rt->abuf)) return false;
    if (sg_buffer_create(st->ctx, (VkDeviceSize)cap * ss, 0, SG_MEM_GPU, &rt->aprev)) return false;
    vkCmdFillBuffer(cmd, rt->abuf.buffer, 0, VK_WHOLE_SIZE, 0);
    vkCmdFillBuffer(cmd, rt->aprev.buffer, 0, VK_WHOLE_SIZE, 0);
    sg_cmd_barrier(cmd);
    rt->acap = cap;
    return true;
}

static void audio_render(comp_state* st, VkCommandBuffer cmd)
{
    uint32_t instances = 0;
    bool any = false;
    for (uint32_t t = 0; t < st->type_count; t++)
        if (st->types[t].f.has_audio && st->types[t].rpipe[5].pipeline) { any = true; instances += st->types[t].count; }
    if (!any || sg_game_is_editing(st->game)) return;
    sg_audio* au = sg_audio_module_get(st->game, 1);
    if (!au || !sg_audio_is_live(au)) return;   /* no device and no capture (headless server): nothing to render for */
    if (!instances) { st->ablend = false; return; }
    uint32_t rate = sg_audio_sample_rate(au);
    double ahead = 4.0 * (st->adt > 0 ? st->adt : 1.0 / 60.0) + 0.015;
    if (ahead < 0.03) ahead = 0.03;
    if (ahead > 0.25) ahead = 0.25;
    uint32_t target = (uint32_t)(ahead * rate);
    uint32_t have = sg_audio_stream_queued_ex(au, SG_AUDIO_STREAM_COMPONENTS) + audio_inflight(st);
    if (have + 64 > target) return;
    uint32_t n = (target - have + 63) & ~63u;
    if (n > COMP_AUDIO_MAX_BLOCK) n = COMP_AUDIO_MAX_BLOCK;
    comp_audio_slot* slot = &st->aslots[st->aslot_next % COMP_AUDIO_SLOTS];
    if (slot->pending) return;   /* every slot in flight: next frame */
    if (!slot->buf.buffer && sg_buffer_create(st->ctx, (VkDeviceSize)COMP_AUDIO_MAX_BLOCK * 8, 0, SG_MEM_READBACK, &slot->buf)) return;
    if (!st->aglob.buffer) {
        if (sg_buffer_create(st->ctx, 64, 0, SG_MEM_GPU, &st->aglob)) return;
        vkCmdFillBuffer(cmd, st->aglob.buffer, 0, VK_WHOLE_SIZE, 0);
        st->ablend = false;
    }
    for (uint32_t t = 0; t < st->type_count; t++) {
        comp_rt* rt = &st->types[t];
        if (rt->f.has_audio && rt->rpipe[5].pipeline && rt->count && !audio_buffers(st, cmd, rt)) return;
    }
    sg_cmd_barrier(cmd);
    bool first = true;
    for (uint32_t k = 0; k < st->type_count; k++) {
        comp_rt* rt = &st->types[st->order[k]];
        if (!rt->f.has_audio || !rt->rpipe[5].pipeline || !rt->count) continue;
        struct {
            uint64_t mix, aux, prev, glob;
            uint32_t frames, flags, side, capacity, cursor;
            float rate, t0, pad;
        } push = {
            slot->buf.address, rt->abuf.address, rt->aprev.address, st->aglob.address,
            n, (first ? 1u : 0u) | (st->ablend ? 2u : 0u), st->aside, rt->acap, (uint32_t)st->acursor,
            (float)rate, (float)((double)st->acursor / rate), 0.0f,
        };
        _Static_assert(sizeof push == COMP_AUDIO_PUSH_BYTES, "sgpu_audio.glsl SgAudioPush");
        bind_textures(st, cmd, VK_PIPELINE_BIND_POINT_COMPUTE, &rt->rpipe[5]);
        sg_game_dispatch(st->game, cmd, &rt->rpipe[5], &push, sizeof push, (n + 63) / 64, 1, 1);
        first = false;
    }
    /* this block's field values are what the next block blends from */
    for (uint32_t t = 0; t < st->type_count; t++) {
        comp_rt* rt = &st->types[t];
        if (!rt->f.has_audio || !rt->rpipe[5].pipeline || !rt->count) continue;
        VkBufferCopy c = { 0, 0, (VkDeviceSize)rt->count * rt->f.struct_size };
        if (c.size && rt->buf.buffer) vkCmdCopyBuffer(cmd, rt->buf.buffer, rt->aprev.buffer, 1, &c);
    }
    VkMemoryBarrier2 mb = {
        .sType = VK_STRUCTURE_TYPE_MEMORY_BARRIER_2,
        .srcStageMask = VK_PIPELINE_STAGE_2_COMPUTE_SHADER_BIT, .srcAccessMask = VK_ACCESS_2_SHADER_WRITE_BIT,
        .dstStageMask = VK_PIPELINE_STAGE_2_HOST_BIT, .dstAccessMask = VK_ACCESS_2_HOST_READ_BIT,
    };
    VkDependencyInfo di = { .sType = VK_STRUCTURE_TYPE_DEPENDENCY_INFO, .memoryBarrierCount = 1, .pMemoryBarriers = &mb };
    vkCmdPipelineBarrier2(cmd, &di);
    COMP_WROTE(cmd, slot->buf);   /* the audio block, stored through its address */
    sg_cmd_barrier(cmd);
    slot->value = sg_timeline_last_submitted(st->ctx) + 1;   /* the frame being recorded */
    slot->cursor = st->acursor;
    slot->frames = n;
    slot->gen = st->agen;
    slot->pending = true;
    st->aslot_next++;
    st->acursor += n;
    st->aside ^= 1u;
    st->ablend = true;
}

/* CPU, every update: finished blocks to the audio module, strictly in order */
static void audio_collect(comp_state* st, double dt)
{
    if (dt > 0 && dt < 1.0) st->adt = st->adt > 0 ? st->adt * 0.9 + dt * 0.1 : dt;
    sg_audio* au = NULL;
    for (;;) {
        comp_audio_slot* s = &st->aslots[st->aslot_push % COMP_AUDIO_SLOTS];
        if (!s->pending || !sg_timeline_reached(st->ctx, s->value)) break;
        s->pending = false;
        st->aslot_push++;
        if (s->gen != st->agen) continue;   /* rendered before a reset */
        if (!au) au = sg_audio_module_get(st->game, 1);
        if (!au) continue;
        VkMappedMemoryRange range = { .sType = VK_STRUCTURE_TYPE_MAPPED_MEMORY_RANGE, .memory = s->buf.memory, .offset = 0, .size = VK_WHOLE_SIZE };
        vkInvalidateMappedMemoryRanges(st->ctx->device, 1, &range);
        sg_audio_stream_push_ex(au, SG_AUDIO_STREAM_COMPONENTS, (const float*)s->buf.mapped, s->frames, sg_audio_sample_rate(au));
    }
}

/* end of every frame: OnAudio, then inbox headers (+ the outgoing RPC ring when networked) into a readback slot */
static void comp_frame(sg_game* game, void* state, VkCommandBuffer cmd)
{
    comp_state* st = state;
    if (st) audio_render(st, cmd);
    if (!st || !st->msg_on || !st->inbox[0].buffer || sg_game_is_editing(game)) return;
    bool net = sg_game_net_role(game) != 0;
    VkDeviceSize bytes = 32 + (net ? COMP_RING_BYTES : 16);
    comp_io_slot* s = io_slot(st, st->rb, &st->rb_next, bytes, SG_MEM_READBACK);
    if (!s) return;   /* every slot in flight: the ring keeps its records for the next frame */
    sg_cmd_barrier(cmd);
    VkBufferCopy c0 = { 0, 0, 16 }, c1 = { 0, 16, 16 }, c2 = { 0, 32, bytes - 32 };
    vkCmdCopyBuffer(cmd, st->inbox[0].buffer, s->buf.buffer, 1, &c0);
    vkCmdCopyBuffer(cmd, st->inbox[1].buffer, s->buf.buffer, 1, &c1);
    vkCmdCopyBuffer(cmd, st->rpc_ring.buffer, s->buf.buffer, 1, &c2);
    sg_cmd_barrier(cmd);
    if (net) { vkCmdFillBuffer(cmd, st->rpc_ring.buffer, 0, 4, 0); sg_cmd_barrier(cmd); }
    s->value = sg_timeline_last_submitted(st->ctx) + 1;
    s->pending = true;
    s->bytes = (uint32_t)bytes;
}

/* CPU, every update: finished readbacks -> lost-message warnings and records for the net module */
static void messages_collect(comp_state* st)
{
    for (int i = 0; i < 4; i++) {
        comp_io_slot* s = &st->rb[i];
        if (!s->pending || !sg_timeline_reached(st->ctx, s->value)) continue;
        s->pending = false;
        VkMappedMemoryRange range = { .sType = VK_STRUCTURE_TYPE_MAPPED_MEMORY_RANGE, .memory = s->buf.memory, .offset = 0, .size = VK_WHOLE_SIZE };
        vkInvalidateMappedMemoryRanges(st->ctx->device, 1, &range);
        const uint32_t* w = s->buf.mapped;
        uint32_t lost = w[1] + w[2] + w[5] + w[6];
        if (lost > st->lost_reported) {
            sg_log(st->ctx, SG_LOG_WARN, "components: %u message(s) lost (inbox full: %u, no such target: %u)", lost - st->lost_reported,
                   w[1] + w[5], w[2] + w[6]);
            st->lost_reported = lost;
        }
        if (s->bytes <= 48) continue;
        uint32_t count = w[8];
        if (count > COMP_RPC_CAPACITY) {
            sg_log(st->ctx, SG_LOG_WARN, "components: %u RPC call(s) dropped (more than %u per frame)", count - COMP_RPC_CAPACITY, COMP_RPC_CAPACITY);
            count = COMP_RPC_CAPACITY;
        }
        if (!count) continue;
        if (st->net_out_count + count > st->net_out_cap) {
            uint32_t cap = st->net_out_count + count > 4 * COMP_RPC_CAPACITY ? st->net_out_count + count : 4 * COMP_RPC_CAPACITY;
            uint8_t* q = realloc(st->net_out, (size_t)cap * COMP_MSG_BYTES);
            if (!q) continue;
            st->net_out = q;
            st->net_out_cap = cap;
        }
        memcpy(st->net_out + (size_t)st->net_out_count * COMP_MSG_BYTES, (const uint8_t*)s->buf.mapped + 48, (size_t)count * COMP_MSG_BYTES);
        st->net_out_count += count;
    }
}

static uint32_t comp_net_outgoing(sg_game* game, void* state, uint8_t* out, uint32_t max)
{
    (void)game;
    comp_state* st = state;
    if (!st || !st->net_out_count) return 0;
    uint32_t n = st->net_out_count < max ? st->net_out_count : max;
    memcpy(out, st->net_out, (size_t)n * COMP_MSG_BYTES);
    memmove(st->net_out, st->net_out + (size_t)n * COMP_MSG_BYTES, (size_t)(st->net_out_count - n) * COMP_MSG_BYTES);
    st->net_out_count -= n;
    return n;
}

static void comp_net_incoming(sg_game* game, void* state, uint32_t from_slot, const uint8_t* records, uint32_t count)
{
    (void)game;
    comp_state* st = state;
    if (!st || !st->msg_on || !count) return;
    if (st->net_in_count + count > 4 * COMP_MSG_CAPACITY) {
        sg_log(st->ctx, SG_LOG_WARN, "components: %u received RPC call(s) dropped (queue full)", count);
        return;
    }
    if (st->net_in_count + count > st->net_in_cap) {
        uint32_t cap = (st->net_in_count + count) * 2;
        uint8_t* q = realloc(st->net_in, (size_t)cap * COMP_MSG_BYTES);
        if (!q) return;
        st->net_in = q;
        st->net_in_cap = cap;
    }
    for (uint32_t i = 0; i < count; i++) {
        uint32_t w[COMP_MSG_WORDS];
        memcpy(w, records + (size_t)i * COMP_MSG_BYTES, COMP_MSG_BYTES);
        /* the receiver's key: event 5 (net), origin slot, arrival order */
        uint32_t origin = (w[2] >> 16) & 0xFFu;
        if (!origin) origin = from_slot;
        w[2] = (5u << 28) | ((origin & 0xFFFu) << 16);
        w[3] = st->net_arrivals++;
        w[4] = 0;
        memcpy(st->net_in + (size_t)st->net_in_count * COMP_MSG_BYTES, w, COMP_MSG_BYTES);
        st->net_in_count++;
    }
}

/* ------------------------------------------------------------------ OnPhysicsStep (physics substep hook)
 * The physics module's step calls comp_substep at the start of every substep, before velocities are integrated; each
 * type with OnPhysicsStep runs one thread per instance (instances without a body return at once) with the bodies
 * buffer's address, so sgStepSetVelocity / sgStepAddForce change the body inside the solver's own loop. */
static void comp_substep(void* user, VkCommandBuffer cmd, uint32_t substep, float h)
{
    comp_state* st = user;
    sg_physics* ph = sg_physics_module_get(st->game);
    if (!ph) return;
    sg_physics_buffers pb;
    memset(&pb, 0, sizeof pb);
    sg_physics_get_buffers(ph, &pb);
    if (!pb.bodies || !pb.bodies->address) return;
    struct { uint64_t bodies; float h; uint32_t substep; } push = { pb.bodies->address, h, substep };
    _Static_assert(sizeof push == COMP_STEP_PUSH_BYTES, "comp_codegen.c SgStepPush");
    /* OnPhysicsBody: every body slot the world has (the free ones return at once), x the instances */
    uint32_t slots = 0;
    for (uint32_t k = 0; k < st->type_count && !slots; k++) if (st->types[k].f.has_body_hook) {
        const sg_physics_desc* d = sg_physics_get_desc(ph);
        uint32_t base = 0, joint_base = 0, blocks = 0, block_size = 0;
        sg_physics_ragdoll_pool(ph, &base, &joint_base, &blocks, &block_size);
        slots = d && d->max_bodies ? d->max_bodies : 4096u;
        if (sg_physics_max_bodies(ph) > slots) slots = sg_physics_max_bodies(ph);
        if (blocks && base + blocks * block_size > slots) slots = base + blocks * block_size;
    }
    for (uint32_t k = 0; k < st->type_count; k++) {
        comp_rt* rt = &st->types[st->order[k]];
        if (!rt->count) continue;
        if (rt->has[COMP_EV_PHYSICS] && rt->pipe[COMP_EV_PHYSICS].pipeline) {
            bind_textures(st, cmd, VK_PIPELINE_BIND_POINT_COMPUTE, &rt->pipe[COMP_EV_PHYSICS]);
            sg_game_dispatch(st->game, cmd, &rt->pipe[COMP_EV_PHYSICS], &push, sizeof push, (rt->count + 63) / 64, 1, 1);
        }
        if (rt->f.has_body_hook && rt->rpipe[7].pipeline && slots) {
            bind_textures(st, cmd, VK_PIPELINE_BIND_POINT_COMPUTE, &rt->rpipe[7]);
            sg_game_dispatch(st->game, cmd, &rt->rpipe[7], &push, sizeof push, (slots + 63) / 64, rt->count, 1);
        }
    }
}

static void physics_hook(comp_state* st, bool on)
{
    sg_physics* ph = sg_physics_module_get(st->game);
    if (!ph) { st->phys_hooked = NULL; return; }
    bool any = false;
    for (uint32_t t = 0; on && t < st->type_count; t++) any |= st->types[t].has[COMP_EV_PHYSICS] || st->types[t].f.has_body_hook;
    sg_physics_set_substep_hook(ph, any ? comp_substep : NULL, st);
    st->phys_hooked = any ? ph : NULL;
}

/* Contact events (physics.h sg_physics_set_contact_events) are on while some type listens (OnCollisionStart/Stop) or walks
   the contact list (sgContact*, Physics.Contacts): otherwise the physics step records nothing for them. The physics
   world is created lazily and again on reset, so this follows it; turning them on is blocking once per world. */
static void contact_events(comp_state* st)
{
    sg_physics* ph = sg_physics_module_get(st->game);
    bool want = false;
    for (uint32_t t = 0; t < st->type_count; t++) want |= st->types[t].f.has_collision[0] || st->types[t].f.has_collision[1] || st->types[t].f.uses_contacts;
    if (!ph) { st->ev_phys = NULL; return; }
    /* on = this world really has them on: a world made again on reset (the editor's Stop, a scene push, a reload) is
       very often at the freed one's address, and a pointer match alone left its events off for good: no
       OnCollisionStart at all in the editor after a reset (the showcase's balls bounced in silence) */
    const bool on = st->ev_phys == ph && sg_physics_contact_events_address(ph) != 0;
    if (want == on) return;
    if (sg_physics_set_contact_events(ph, want ? COMP_CONTACT_CAPACITY : 0)) {
        sg_log(st->ctx, SG_LOG_ERROR, "components: contact events: %s", sg_last_error());
        want = false;
    }
    st->ev_phys = want ? ph : NULL;
    st->ev_seen = sg_physics_event_steps(ph);
}

/* ------------------------------------------------------------------ module callbacks */

/* GLSL for every ordinary pass (Image HUD, buffers): the components' structs, buffer references and accessors
   (T_Count, T_Find, T_Has, T_Get_*, T_Set_*), in the same type order as the runtime table (comp_discover's). */
static char* comp_glsl_dir(const cJSON* project, const char* project_dir)
{
    const cJSON* sg = jget(project, "sgpu");
    if (!jget(sg, "components")) return NULL;
    char dir[1024], rel[256];
    bool explicit_key = false;
    components_dir(project, project_dir, dir, sizeof dir, rel, sizeof rel, &explicit_key);
    comp_file* files = NULL;
    uint32_t n = 0;
    sg_str diag = { 0 };
    char* text = NULL;
    sg_result dr = comp_discover(dir, rel, &files, &n, &diag);
    if (dr == SG_OK && n) {
        comp_file** list = calloc(n, sizeof *list);
        if (list) {
            for (uint32_t t = 0; t < n; t++) list[t] = &files[t];
            text = comp_shared_glsl(list, n);
            free(list);
        }
    } else if (dr == SG_ERROR_COMPILE && diag.data && strstr(diag.data, ".gs:")) {
        /* GPU# sources that don't compile have no accessors: say why instead of letting passes fail on them */
        const char* e = strstr(diag.data, ": error:");
        const char* start = e;
        while (start && start > diag.data && start[-1] != '\n') start--;
        const char* end = e ? strchr(e, '\n') : NULL;
        sg_str s = { 0 };
        sg_str_append(&s, "#error GPU# components don't compile: ");
        if (start) sg_str_appendn(&s, start, end ? (size_t)(end - start) : strlen(start));
        sg_str_append(&s, "\n");
        text = sg_str_take(&s);
    }
    comp_files_free(files, n);
    sg_str_free(&diag);   /* the module reports discovery errors itself when it loads */
    return text;
}

static uint32_t comp_layout(const cJSON* project, sg_binding_layout* out, uint32_t max)
{
    (void)project;
    if (max < 1) return 0;
    out[0] = (sg_binding_layout){ COMP_BINDING_TABLE, SG_BIND_STORAGE_BUFFER };
    return 1;
}

typedef struct reload_job {
    comp_state* st;
    HANDLE thread;
    volatile LONG done;
    bool blocked;
    bool cpu_bad;                    /* held: its CPU side doesn't build */
    bool lazy;                       /* started for compile only what the scene uses: swapped in by begin_frame too */
    char* live;                      /* the editor's live joint ids, read on the main thread */
    char* used;                      /* the scene's component types (scene_used_types), read on the main thread */
    sg_result r;
    char error[1024];
    sg_str diag;
    comp_rt* types; uint32_t count;
    sg_pipeline link[COMP_LINK_PIPES];
    comp_variants draws;
    comp_fused_groups groups;
    double t0;
} reload_job;
static bool async_reload(comp_state* st);
static void reload_start(comp_state* st);
static void reload_drop(comp_state* st, reload_job* j);
static void code_said(comp_state* st, int32_t state, const char* error);
static void reload_finish(comp_state* st, reload_job* j);
static bool reload_poll(comp_state* st, bool wait);
static void lazy_reload(comp_state* st);
static sg_result load_types(comp_state* st, const st_project* proj, comp_rt** out_types, uint32_t* out_count, sg_pipeline* link,
                            comp_variants* draws, sg_str* diag, comp_fused_groups* groups);

/* ---- compile only what the scene uses
 * A project's Code folder holds every type of every scene (de_dust2 places 7 of ~130: ragdolls, its walker, the mirror;
 * the planet, ocean, sky and ship types have no instance there), and a type's per-type programs are dispatched only for
 * its instances (every dispatch tests rt->count). So load_types_ex compiles the programs of the types the scene has an
 * instance of (enabled or not) and leaves the others' pipelines empty (comp_file.lazy_skip); everything shared stays
 * compiled for every type (each program's GLSL is unchanged, so are its cache keys). When an instance of a skipped
 * type appears (an editor edit, a scene reload, a reset), rebuild() sets lazy_pending and comp_update reloads the types
 * like a source edit: non-blocking with a window (the instances wait for their pipelines; OnStart runs once they exist),
 * synchronous headless. Unchanged programs hit the SPIR-V and pipeline caches.
 *   SGPU_COMPILE_ALL=1: compile every type (the old behaviour; packaging, comp_precompile, always does). */
static bool compile_all_types(void)
{
    static int v = -1;
    if (v < 0) { const char* e = getenv("SGPU_COMPILE_ALL"); v = e && e[0] == '1'; }
    return v != 0;
}

/* "\nTypeA\nTypeB\n...": the component types the scene has an instance of; NULL = no scene (compile everything) */
static char* scene_used_types(comp_state* st)
{
    if (compile_all_types()) return NULL;
    sg_scene* scene = sg_scene_module_get(st->game);
    if (!scene) return NULL;
    sg_str s = { 0 };
    sg_str_append(&s, "\n");
    for (uint32_t e = 0; e < sg_scene_entity_count(scene); e++) {
        const sg_scene_entity* ent = sg_scene_entity_at(scene, e);
        const cJSON* c;
        cJSON_ArrayForEach(c, entity_components(ent)) {
            const cJSON* ty = jget(c, "type");
            if (!cJSON_IsString(ty) || !ty->valuestring[0]) continue;
            char key[COMP_NAME_MAX + 2];
            snprintf(key, sizeof key, "\n%s\n", ty->valuestring);
            if (!strstr(s.data, key)) { sg_str_append(&s, ty->valuestring); sg_str_append(&s, "\n"); }
        }
    }
    return sg_str_take(&s);
}

static bool type_listed(const char* used, const char* name)
{
    char key[COMP_NAME_MAX + 2];
    snprintf(key, sizeof key, "\n%s\n", name);
    return strstr(used, key) != NULL;
}

/* after a rebuild: a skipped type has instances now (its programs are compiled by the next comp_update) */
static void lazy_check(comp_state* st)
{
    for (uint32_t t = 0; t < st->type_count; t++)
        if (st->types[t].f.lazy_skip && st->types[t].count) {
            if (!st->lazy_pending) {
                const char* trace = getenv("SGPU_COMPILE_TRACE");
                if (trace && trace[0] == '1') fprintf(stderr, "[compile] lazy: %s has instances now, compiling its programs\n", st->types[t].f.name);
            }
            st->lazy_pending = true;
        }
}

static _Thread_local const char* g_used_types;   /* a reload thread: the scene's types, read on the main thread */

/* ---- progressive first load
 * The driver spends a minute or more per giant kernel (the ragdoll brain's) creating its pipeline, and the first load
 * waited for all of them before the first frame. With a window (SGPU_PROGRESSIVE unset: the player, the editor; =1
 * headless too, =0 never) the first load returns as soon as every program is generated and queued (the walk: a second
 * or two): the game starts with every type's instances in place, the queue's workers go on (the smallest module first,
 * so the cheap types finish first), and every frame pending_poll copies what finished out of the pending arrays. A type
 * goes live atomically: once ALL its programs (events, kernels, prelude, messages, draws, screen, gate, ...) have
 * pipelines, they are copied into its comp_rt in one step on the main thread, between frames. Until then nothing of
 * the type runs (every dispatch tests the pipeline): a brain never thinks without its balance stage. Its OnStart runs on
 * the first tick after it went live (start_pending waits for the pipeline), and its message lists, which the link
 * program may have filled with records of ticks it did not apply, are cleared first (heads_reset). The shared programs
 * (message link, collide, gate args, kernel args, the fused traced / screen passes, the resolve) go live one by one;
 * each pass that needs one waits for it (the gate: every pass draws; the fused passes: one pass per type; the resolve:
 * the traced types draw nothing until it exists). A failed pipeline leaves its type dead and, once the load is done,
 * a synchronous reload reports the diagnostics (and keeps the live types). Hot reloads and lazy reloads wait for the
 * load. Headless runs without SGPU_PROGRESSIVE=1 load synchronously (tests, --edit-at recordings: deterministic). */
static bool progressive_load(comp_state* st)
{
#ifdef __EMSCRIPTEN__
    (void)st;
    return false;   /* no worker threads: the browser creates pipelines asynchronously itself (vkweb) */
#endif
    static int v = -2;
    if (v == -2) { const char* e = getenv("SGPU_PROGRESSIVE"); v = e && e[0] == '1' ? 1 : e && e[0] == '0' ? 0 : -1; }
    if (v == 0) return false;
    return v == 1 || !(st->ctx->flags & SG_CONTEXT_HEADLESS);
}

static void pending_free(comp_state* st, comp_pending* p, bool destroy_left)
{
    if (!p) return;
    if (destroy_left) {
        /* pipelines of types that never went live (failed groups) and shared ones never copied */
        for (uint32_t t = 0; t < p->count; t++) {
            if (p->live[t]) continue;
            for (int ev = 0; ev < COMP_EV_COUNT; ev++) sg_pipeline_destroy(st->ctx, &p->pipes[t * COMP_EV_COUNT + ev]);
            for (int k = 0; k < COMP_RPIPES; k++) sg_pipeline_destroy(st->ctx, &p->rpipes[t * COMP_RPIPES + k]);
            for (int k = 0; k < COMP_MAX_KERNELS; k++) sg_pipeline_destroy(st->ctx, &p->kpipes[t * COMP_MAX_KERNELS + k]);
            for (uint32_t q = 0; q < p->draws.count; q++) if (p->draws.v[q].type == t) destroy_draw_variant(st->ctx, &p->draws.v[q]);
        }
        for (int i = 0; i < COMP_LINK_PIPES; i++) if (!p->link_live[i]) sg_pipeline_destroy(st->ctx, &p->link[i]);
        for (uint32_t i = 0; i < 64; i++) if (!p->spipe_live[i]) sg_pipeline_destroy(st->ctx, &p->groups.spipe[i]);
    }
    free(p->pipes); free(p->rpipes); free(p->kpipes); free(p->live); free(p->failed); free(p->left_out); free(p->refs);
    free(p);
}

/* code addresses type `name` through its generated accessors: "<name>_" after a non-identifier character */
static bool code_refs_type(const char* code, const char* name)
{
    size_t n = strlen(name);
    for (const char* p = code ? strstr(code, name) : NULL; p; p = strstr(p + 1, name)) {
        if (p[n] != '_') continue;
        if (p > code) { char c = p[-1]; if (c == '_' || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')) continue; }
        return true;
    }
    return false;
}

/* every type t's reference closure (p->refs, transitive) is ready: pending_poll's go-live rule */
static bool pending_closure_ready(const comp_pending* p, uint32_t t, const bool* ready, bool* seen)
{
    memset(seen, 0, p->count);
    uint32_t stack[256], ns = 0;
    stack[ns++] = t; seen[t] = true;
    while (ns) {
        uint32_t a = stack[--ns];
        if (!ready[a]) return false;
        for (uint32_t b = 0; b < p->count; b++) {
            if (seen[b] || !p->refs[a * p->count + b]) continue;
            seen[b] = true;
            if (ns < 256) stack[ns++] = b;
        }
    }
    return true;
}

typedef struct pending_scan { comp_pending* p; comp_state* st; uint32_t* group_jobs; } pending_scan;   /* group_jobs: done jobs per type */

static void pending_scan_job(const pipe_job* j, void* user)
{
    pending_scan* s = user;
    comp_pending* p = s->p;
    if (j->group >= 0 && (uint32_t)j->group < p->count) {
        s->group_jobs[j->group]++;
        if (j->result) {
            if (!p->failed[j->group] && j->left_out && s->st->types[j->group].f.net_mode == COMP_NET_LOCAL) {
                p->failed[j->group] = p->left_out[j->group] = true;
                sg_log(s->st->ctx, SG_LOG_WARN, "components: %s is left out, for this card's driver falls over %s", s->st->types[j->group].f.name, j->name);
            } else if (!p->failed[j->group]) {
                p->failed[j->group] = true;
                p->failed_count++;
                sg_log(s->st->ctx, SG_LOG_ERROR, "components: %s (%s) pipeline: %s; %s never goes live", j->name, j->variant, j->error,
                       s->st->types[j->group].f.name);
            }
        }
        return;
    }
    /* shared: one pipeline each, live as soon as it exists */
    if (j->result) {
        for (int i = 0; i < COMP_LINK_PIPES; i++) if (j->out == &p->link[i] && !p->link_live[i]) {
            p->link_live[i] = true;   /* (nothing to copy; never reported again) */
            p->failed_count++;
            sg_log(s->st->ctx, SG_LOG_ERROR, "components: %s (%s) pipeline: %s", j->name, j->variant, j->error);
        }
        for (uint32_t i = 0; i < 64; i++) if (j->out == &p->groups.spipe[i] && !p->spipe_live[i]) {
            p->spipe_live[i] = true;
            sg_log(s->st->ctx, SG_LOG_WARN, "components: %s (%s) pipeline: %s (one screen pass per type)", j->name, j->variant, j->error);
        }
        return;
    }
    for (int i = 0; i < COMP_LINK_PIPES; i++) if (j->out == &p->link[i] && !p->link_live[i]) {
        p->link_live[i] = true;
        s->st->link_pipe[i] = p->link[i];
    }
    for (uint32_t i = 0; i < 64; i++) if (j->out == &p->groups.spipe[i] && !p->spipe_live[i]) {
        p->spipe_live[i] = true;
        s->st->fgroups.spipe[i] = p->groups.spipe[i];
    }
}

/* ---- a second time, optimised (old AMD cards: pipeline.c, quick_here)
 * Built without the driver's optimising a program is there soon, but it runs several times slower, and an RX 580 came to 12 pictures a second with that. So behind the game every one of them is built once more as
 * any other card gets it, at the lowest priority, and put in its place between two frames. First the one that gains most for its time: what it costs in a picture, as the card itself has just measured it (frame.c,
 * parts), by the time it takes there. What all machines reckon alike is not exchanged while others are in the game.
 * The driver may fall over one of them (that was why): it is written down, the game starts once more, and that one stays as it is. */
typedef struct second_job { pipe_job* j; sg_pipeline made; uint32_t type; int kind, at; bool done, begun, stays; double gain; char name[96]; } second_job;
static struct { SRWLOCK lock; sg_context* ctx; second_job* jobs; uint32_t count, placed, seq, base; const comp_rt* types; HANDLE threads[8]; uint32_t threads_n; volatile bool stop; double t0; } g_second = { .lock = SRWLOCK_INIT };

/* how long that driver takes for it, by its size: the rules go by the square (22 of them, exponent 1.99), pages and sounds far less */
static double second_time(bool own, double size) { return own ? pow(size, 1.2) : size * size; }

static int second_before(const void* a, const void* b)
{
    const pipe_job *x = ((const second_job*)a)->j, *y = ((const second_job*)b)->j;
    if (x->own != y->own) return x->own ? 1 : -1;
    const size_t cx = pipe_job_cost(x), cy = pipe_job_cost(y);
    return cx < cy ? -1 : cx > cy;
}

static DWORD WINAPI second_worker(void* unused)
{
    (void)unused;
    SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_LOWEST);
    for (;;) {
        AcquireSRWLockExclusive(&g_second.lock);
        second_job* s = NULL;
        const bool over = g_second.stop, wait = !g_second.seq && sg_time_seconds() - g_second.t0 < 30;      /* (until the card has measured once) */
        for (uint32_t i = 0; i < g_second.count && !over && !wait; i++) {
            second_job* one = &g_second.jobs[i];
            if (!one->begun && (!s || one->gain > s->gain)) s = one;      /* (as they lie: the rules first, small ones in front) */
        }
        if (s) s->begun = true;
        ReleaseSRWLockExclusive(&g_second.lock);
        if (!s && wait && !over) { Sleep(200); continue; }
        if (!s) return 0;
        pipe_job* j = s->j;
        const double t0 = sg_time_seconds();
        sg_log(g_second.ctx, SG_LOG_INFO, "optimising %s (%s), %.2f ms a picture", j->name, j->variant, s->gain * second_time(j->own, (double)pipe_job_cost(j) / 1e5));
        sg_fell_name(j->name, j->variant);
        sg_fell_second(true);
        sg_pipeline made = { 0 };
        sg_result r;
#ifdef _WIN32
        {
            const uint64_t key = sg_hash64(j->vs.words, j->vs.bytes, 0);
            const char* dir = sg_fell_folder();
            bool fell = false;
            if (sg_fell_quick_only(key) || !dir[0]) r = sg_fail(SG_ERROR, "%s", dir[0] ? "the driver falls over it" : "there is no folder for the helper");
            else r = sg_compute_pipeline_create_apart(g_second.ctx, dir, j->name, &j->vs, j->bindings, j->nb, j->push_bytes, j->set1, j->set2, &g_second.stop, &fell, &made);
            if (fell) { sg_fell_write_second(key, j->name); sg_log(g_second.ctx, SG_LOG_WARN, "the driver fell over %s in the helper: it stays as it is, and the game never notices", j->name); }
            else if (r != SG_OK && !g_second.stop) sg_log(g_second.ctx, SG_LOG_INFO, "%s: %s", j->name, sg_last_error());
        }
#else
        r = sg_compute_pipeline_create_sets(g_second.ctx, &j->vs, "main", j->bindings, j->nb, j->push_bytes, j->set1, j->set2, &made);
#endif
        sg_fell_second(false);
        sg_fell_name("", "");
        sg_log(g_second.ctx, SG_LOG_INFO, "%s %s (%s) in %.1f s", r == SG_OK ? "optimised" : "left as it is:", j->name, j->variant, sg_time_seconds() - t0);
        AcquireSRWLockExclusive(&g_second.lock);
        if (r == SG_OK) s->made = made;
        s->done = true;
        ReleaseSRWLockExclusive(&g_second.lock);
    }
}

/* the load is over: those that were built quickly are taken out of the batch before it is freed */
static void second_begin(comp_state* st, comp_pending* p)
{
    pipe_queue* q = &g_pipe_queue;
    if (g_second.jobs || !q->count) return;
    g_second.jobs = calloc(q->count, sizeof *g_second.jobs);
    if (!g_second.jobs) return;
    g_second.ctx = st->ctx;
    for (uint32_t i = 0; i < q->count; i++) {
        pipe_job* j = q->all[i];
        if (!j || !j->quick || j->group < 0 || (uint32_t)j->group >= p->count) continue;
        second_job s = { .j = j, .type = (uint32_t)j->group, .kind = -1 };
        const size_t t = (size_t)j->group;
        if (j->out >= p->pipes + t * COMP_EV_COUNT && j->out < p->pipes + (t + 1) * COMP_EV_COUNT) { s.kind = 0; s.at = (int)(j->out - (p->pipes + t * COMP_EV_COUNT)); }
        else if (j->out >= p->rpipes + t * COMP_RPIPES && j->out < p->rpipes + (t + 1) * COMP_RPIPES) { s.kind = 1; s.at = (int)(j->out - (p->rpipes + t * COMP_RPIPES)); }
        else if (j->out >= p->kpipes + t * COMP_MAX_KERNELS && j->out < p->kpipes + (t + 1) * COMP_MAX_KERNELS) { s.kind = 2; s.at = (int)(j->out - (p->kpipes + t * COMP_MAX_KERNELS)); }
        else continue;
        snprintf(s.name, sizeof s.name, "%.95s", j->name);
        q->all[i] = NULL;
        g_second.jobs[g_second.count++] = s;
    }
    if (!g_second.count) { free(g_second.jobs); g_second.jobs = NULL; return; }
    qsort(g_second.jobs, g_second.count, sizeof *g_second.jobs, second_before);
    g_second.t0 = sg_time_seconds();
    g_second.types = st->types;
    g_second.base = sg_game_parts_seq(st->game);
    sg_game_parts_ask(st->game);
    const uint32_t cores = pipe_worker_count() + 1;      /* (few at once: a PC that has nothing left stands still, 12 s in Steam's own thread once) */
    const uint32_t n = cores >= 12 ? 3 : cores >= 8 ? 2 : 1;
    sg_log(st->ctx, SG_LOG_INFO, "components: %u programs were built without optimising; now each is built once more behind the game, %u at once", g_second.count, n);
    for (uint32_t i = 0; i < n; i++) { HANDLE th = CreateThread(NULL, 8u << 20, second_worker, NULL, 0, NULL); if (th) g_second.threads[g_second.threads_n++] = th; }
}

/* between two frames: what is done takes its place */
static void second_poll(comp_state* st)
{
    if (!g_second.jobs || g_second.placed == g_second.count) return;
    sg_net_info net = { .size = sizeof net };
    const bool others = sg_net_get_info(st->game, &net) == SG_OK && net.role;
    const uint32_t seq = sg_game_parts_seq(st->game) - g_second.base;
    AcquireSRWLockExclusive(&g_second.lock);
    if (st->types != g_second.types) g_second.stop = true;      /* (the game's code was changed: these belong to the one before) */
    if (seq != g_second.seq) {
        g_second.seq = seq;
        for (uint32_t i = 0; i < g_second.count; i++) if (g_second.jobs[i].j && !g_second.jobs[i].begun) {
            const double size = (double)pipe_job_cost(g_second.jobs[i].j) / 1e5;
            g_second.jobs[i].gain = sg_game_part_ms(st->game, g_second.jobs[i].j->name) / second_time(g_second.jobs[i].j->own, size);
        }
    }
    for (uint32_t i = 0; i < g_second.count; i++) {
        second_job* s = &g_second.jobs[i];
        if (!s->done || !s->j || (others && !s->j->own)) continue;
        pipe_job_free(s->j);
        s->j = NULL;
        s->stays = !s->made.pipeline;
        g_second.placed++;
        sg_pipeline* at = s->type >= st->type_count ? NULL : s->kind == 0 ? &st->types[s->type].pipe[s->at] : s->kind == 1 ? &st->types[s->type].rpipe[s->at] : &st->types[s->type].kpipe[s->at];
        if (s->made.pipeline && at && at->pipeline && !g_second.stop) {
            retire(st, NULL, at);
            *at = s->made;
            memset(&s->made, 0, sizeof s->made);
            st->sched_dirty = true;
            st->gate_on = false;
        } else if (s->made.pipeline) sg_pipeline_destroy(st->ctx, &s->made);
        if (g_second.placed == g_second.count) sg_log(st->ctx, SG_LOG_INFO, "components: every program is optimised that could be, after %.0f s", sg_time_seconds() - g_second.t0);
    }
    ReleaseSRWLockExclusive(&g_second.lock);
}

uint32_t sg_components_to_build(sg_game* g, char* now, size_t cap)
{
    (void)g;
    uint32_t left = 0;
    size_t n = 0;
    if (cap) now[0] = 0;
#define NOW(j) do { if (n + 90 < cap) n += (size_t)snprintf(now + n, cap - n, "%s%.70s", n ? ", " : "", (j)->name); } while (0)
    pipe_queue* q = &g_pipe_queue;
    AcquireSRWLockExclusive(&q->lock);
    if (q->detached) for (uint32_t i = 0; i < q->count; i++) if (q->all[i] && !q->all[i]->done) { left++; if (q->all[i]->begun) NOW(q->all[i]); }
    ReleaseSRWLockExclusive(&q->lock);
    AcquireSRWLockExclusive(&g_second.lock);
    for (uint32_t i = 0; i < g_second.count; i++) if (g_second.jobs[i].j && !g_second.jobs[i].done) { left++; if (g_second.jobs[i].begun) NOW(g_second.jobs[i].j); }
    ReleaseSRWLockExclusive(&g_second.lock);
#undef NOW
    return left;
}

SG_API int32_t sg_game_better_coming(sg_game* game) { (void)game; return g_second.jobs && !g_second.stop && g_second.placed < g_second.count ? 1 : 0; }

bool sg_components_plain(sg_game* g, const char* scope)
{
    (void)g;
    bool plain = false;
    AcquireSRWLockShared(&g_second.lock);
    for (uint32_t i = 0; i < g_second.count && !plain; i++) plain = (g_second.jobs[i].j || g_second.jobs[i].stays) && strstr(scope, g_second.jobs[i].name) != NULL;
    ReleaseSRWLockShared(&g_second.lock);
    return plain;
}

/* the game ends, or its programs are about to change: what is being built is waited for, nothing more is begun */
static void second_end(comp_state* st)
{
    if (!g_second.jobs) return;
    AcquireSRWLockExclusive(&g_second.lock);
    g_second.stop = true;
    ReleaseSRWLockExclusive(&g_second.lock);
    for (uint32_t i = 0; i < g_second.threads_n; i++) { WaitForSingleObject(g_second.threads[i], INFINITE); CloseHandle(g_second.threads[i]); }
    for (uint32_t i = 0; i < g_second.count; i++) { if (g_second.jobs[i].j) pipe_job_free(g_second.jobs[i].j); if (g_second.jobs[i].made.pipeline) sg_pipeline_destroy(st->ctx, &g_second.jobs[i].made); }
    free(g_second.jobs);
    g_second.jobs = NULL;
    g_second.count = g_second.placed = g_second.seq = g_second.threads_n = 0;
    g_second.stop = false;
}

/* every frame while a progressive load runs (comp_update / comp_begin_frame, between frames): the types whose programs
   all exist go live; when every pipeline is done the load ends */
static const char* first_error(const char* diag);
static void pending_poll(comp_state* st)
{
    comp_pending* p = st->pending;
    if (!p) return;
    const char* trace = getenv("SGPU_COMPILE_TRACE");
    bool tracing = trace && trace[0] == '1';
    uint32_t* group_jobs = calloc(p->count ? p->count : 1, 4);
    if (!group_jobs) return;
    pending_scan scan = { p, st, group_jobs };
    /* the jobs are scanned under the queue's lock: a done job's output is final */
    uint32_t left = pipe_queue_detached_poll(pending_scan_job, &scan);
    sg_game_set_load_progress(st->game, left && p->jobs > left ? p->jobs - left : 0, left ? p->jobs : 0);
    /* a type is ready when every job of its group is done: its done count is its total (a job not done is counted
       by neither) */
    uint32_t* total = calloc(p->count ? p->count : 1, 4);
    if (total) {
        pipe_queue* q = &g_pipe_queue;
        AcquireSRWLockExclusive(&q->lock);
        for (uint32_t i = 0; i < q->count; i++) if (q->all[i]->group >= 0 && (uint32_t)q->all[i]->group < p->count) total[q->all[i]->group]++;
        ReleaseSRWLockExclusive(&q->lock);
    }
    /* ready: every job done (a type without jobs is ready at once); live: ready, and every type it addresses ready too */
    bool* ready = calloc(p->count ? p->count : 1, 1);
    bool* seen = calloc(p->count ? p->count : 1, 1);
    for (uint32_t t = 0; total && ready && t < p->count; t++) ready[t] = p->live[t] || p->left_out[t] || (!p->failed[t] && group_jobs[t] == total[t]);
    for (uint32_t t = 0; total && ready && seen && t < p->count; t++) {
        if (p->live[t] || p->failed[t] || !ready[t] || !pending_closure_ready(p, t, ready, seen)) continue;
        /* live: all of its pipelines in one step */
        comp_rt* rt = &st->types[t];
        for (int ev = 0; ev < COMP_EV_COUNT; ev++) rt->pipe[ev] = p->pipes[t * COMP_EV_COUNT + ev];
        for (int k = 0; k < COMP_RPIPES; k++) rt->rpipe[k] = p->rpipes[t * COMP_RPIPES + k];
        for (int k = 0; k < COMP_MAX_KERNELS; k++) rt->kpipe[k] = p->kpipes[t * COMP_MAX_KERNELS + k];
        for (uint32_t q = 0; q < p->draws.count && q < st->draws.count; q++) {
            comp_variant* v = &p->draws.v[q];
            if (v->type != t) continue;
            comp_variant* d = &st->draws.v[q];
            d->claim = v->claim; d->fwd = v->fwd; d->fwd_eq = v->fwd_eq; d->shadow = v->shadow; d->depth = v->depth;
            d->geometry = v->geometry; d->deform = v->deform; d->vcache = v->vcache;
            d->capture = v->capture; d->resolve = v->resolve; d->tiles = v->tiles;
            v->type = UINT32_MAX;   /* moved: never matched or destroyed again */
        }
        p->live[t] = true;
        p->live_count++;
        rt->heads_reset = rt->f.message_count > 0;
        if (rt->has[COMP_EV_START] && rt->count) rt->start_pending = true;
        st->sched_dirty = true;
        st->gate_on = false;   /* the type lists changed: the next play frame writes new records */
        /* (a type without programs, or left uncompiled, is live at once and silently) */
        if (tracing && total[t]) fprintf(stderr, "[compile] live: %s (%u program(s)) at %.0f ms\n", rt->f.name, total[t], (sg_time_seconds() - p->t0) * 1000.0);
        if (rt->f.has_render || rt->f.has_screen || rt->f.has_mesh_draw) st->bounds_logged = false;
    }
    free(ready);
    free(seen);
    free(total);
    free(group_jobs);
    if (left) return;
    /* done: every job ran */
    second_begin(st, p);
    pipe_queue_detached_finish();
    st->pending = NULL;
    if (p->live_count == p->count) sg_mem_held(st->ctx, "all programs are ready");
    if (tracing) fprintf(stderr, "[compile] progressive: %u of %u types live in %.0f ms (%u pipelines)%s\n", p->live_count, p->count,
                         (sg_time_seconds() - p->t0) * 1000.0, p->jobs, p->failed_count ? ", with failures" : "");
    sg_log(st->ctx, p->failed_count ? SG_LOG_WARN : SG_LOG_INFO, "components: %u type(s) live after the progressive load (%.1f s)%s",
           p->live_count, sg_time_seconds() - p->t0, p->failed_count ? "; some pipelines failed" : "");
    bool failed = p->failed_count > 0;
    pending_free(st, p, true);
    sg_pipeline_cache_checkpoint(st->ctx, true);
    if (failed) {
        /* the diagnostics as a synchronous load reports them (glslang reruns the failed programs; the rest is cached);
           a success swaps the full set in, a failure keeps the live types */
        reload_job* j = calloc(1, sizeof *j);
        if (!j) return;
        j->st = st;
        j->t0 = sg_time_seconds();
        j->r = load_types(st, sg_game_st_project(st->game), &j->types, &j->count, j->link, &j->draws, &j->diag, &j->groups);
        /* (the whole new set takes it back: reload_finish) */
        sg_game_set_broken(st->game, j->r == SG_OK ? "some programs couldn't be made at the first try" : j->diag.data ? first_error(j->diag.data) : sg_last_error());
        reload_finish(st, j);
    }
}

/* comp_destroy with a load still running: wait for the workers, drop what they made */
static void pending_abort(comp_state* st)
{
    comp_pending* p = st->pending;
    if (!p) return;
    pipe_queue_detached_finish();
    st->pending = NULL;
    pending_free(st, p, true);
}

/* background: on a reload thread. The scene is the main thread's: when the files need what the scene was not set up
   for (G-buffer, ray scene), *blocked is set and nothing is built (the caller reloads on the main thread); otherwise the
   compile options of the last load still hold. */
static sg_result load_types_ex(comp_state* st, const st_project* proj, comp_rt** out_types, uint32_t* out_count, sg_pipeline* link,
                               comp_variants* draws, sg_str* diag, comp_fused_groups* groups, bool background, bool* blocked);

static sg_result load_types(comp_state* st, const st_project* proj, comp_rt** out_types, uint32_t* out_count, sg_pipeline* link,
                            comp_variants* draws, sg_str* diag, comp_fused_groups* groups)
{
    return load_types_ex(st, proj, out_types, out_count, link, draws, diag, groups, false, NULL);
}

static sg_result load_types_ex(comp_state* st, const st_project* proj, comp_rt** out_types, uint32_t* out_count, sg_pipeline* link,
                               comp_variants* draws, sg_str* diag, comp_fused_groups* groups, bool background, bool* blocked)
{
    if (blocked) *blocked = false;
    comp_file* files = NULL;
    uint32_t n = 0;
    const double discover_t0 = sg_time_seconds();
    sg_result r = comp_discover(st->dir, st->rel_prefix, &files, &n, diag);
    {
        const char* trace = getenv("SGPU_COMPILE_TRACE");
        if (trace && trace[0] == '1') fprintf(stderr, "[compile] discovery (GPU# compile + parse) in %.0f ms\n", (sg_time_seconds() - discover_t0) * 1000.0);
    }
    if (r) { comp_files_free(files, n); return r == SG_ERROR_COMPILE ? r : sg_fail(r, "component discovery failed"); }
    sg_pipeline* pipes = calloc((size_t)(n ? n : 1) * COMP_EV_COUNT, sizeof *pipes);
    sg_pipeline* rpipes = calloc((size_t)(n ? n : 1) * COMP_RPIPES, sizeof *rpipes);
    sg_pipeline* kpipes = calloc((size_t)(n ? n : 1) * COMP_MAX_KERNELS, sizeof *kpipes);
    if (!pipes || !rpipes || !kpipes) { free(pipes); free(rpipes); free(kpipes); comp_files_free(files, n); return sg_fail(SG_ERROR, "out of memory"); }
    if (draws) memset(draws, 0, sizeof *draws);
    bool need_g, need_ray;
    files_needs(files, n, &need_g, &need_ray);
    if (background && (need_g != st->need_g || need_ray != st->need_ray)) {
        free(pipes); free(rpipes); free(kpipes); comp_files_free(files, n);
        if (blocked) *blocked = true;
        return SG_ERROR;
    }
    if (!background) {
        /* the scene's G-buffer / ray scene follow what the files use; programs compile for the resulting mode */
        st->need_g = need_g;
        st->need_ray = need_ray;
        sg_scene* scene = sg_scene_module_get(st->game);
        if (scene) { sg_scene_set_gbuffer(scene, need_g); sg_scene_set_ray_tracing(scene, need_ray); }
        VkFormat formats[SG_MAX_COLOR_ATTACHMENTS];
        uint32_t nf = sg_scene_opaque_formats(scene, formats);
        bool gb = scene && sg_scene_gbuffer(scene);
        set_compile_opts(gb, need_ray && sg_ray_query_supported(st->ctx), gb ? sg_scene_view_set_layout(scene) : VK_NULL_HANDLE, formats, nf);
        st->gbuffer = gb;
    }
    {
        /* compile only what the scene uses (scene_used_types); the scene is read on the main thread only */
        char* used = background ? (g_used_types ? sg_strdup(g_used_types) : NULL) : scene_used_types(st);
        uint32_t skipped = 0;
        sg_str names = { 0 };
        for (uint32_t t = 0; t < n; t++) {
            files[t].lazy_skip = used && !type_listed(used, files[t].name);
            if (files[t].lazy_skip) { skipped++; sg_str_appendf(&names, "%s%s", names.len ? ", " : "", files[t].name); }
        }
        const char* trace = getenv("SGPU_COMPILE_TRACE");
        if (trace && trace[0] == '1' && skipped)
            fprintf(stderr, "[compile] lazy: %u of %u types have no instance in the scene, their programs are not compiled: %s\n",
                    skipped, n, names.data ? names.data : "");
        sg_str_free(&names);
        free(used);
    }
    /* a progressive first load (progressive_load): the pipelines are created in the background into a pending set
       (pending_poll moves each type's into its comp_rt once all of them exist); the walk writes into the pending
       arrays, never into the live link / draws / groups */
    comp_pending* pend = NULL;
    bool progressive = !background && st->first_load && !st->pending && link && draws && groups && progressive_load(st);
    if (progressive) {
        pend = calloc(1, sizeof *pend);
        if (pend) { pend->live = calloc(n ? n : 1, 1); pend->failed = calloc(n ? n : 1, 1); pend->left_out = calloc(n ? n : 1, 1); }
        if (!pend || !pend->live || !pend->failed || !pend->left_out) { if (pend) { free(pend->live); free(pend->failed); free(pend->left_out); } free(pend); pend = NULL; progressive = false; }
    }
    g_compiling_game = background ? NULL : st->game;
    r = compile_programs_async(st->ctx, st->ctx->tool_dir, st->cache_dir, proj, files, n, pipes, rpipes, kpipes,
                               progressive ? pend->link : link, progressive ? &pend->draws : draws, st->tex_layout, diag,
                               progressive ? &pend->groups : groups, progressive);
    g_compiling_game = NULL;
    if (r) { free(pipes); free(rpipes); free(kpipes); comp_files_free(files, n); pending_free(st, pend, false); return r; }
    bool detached = progressive && g_compile_detached;
    if (progressive && !detached) {
        /* nothing was queued (every pipeline came from the cache, or the queue was busy): a complete load */
        memcpy(link, pend->link, sizeof pend->link);
        *draws = pend->draws;
        *groups = pend->groups;
        pending_free(st, pend, false);
        pend = NULL;
        progressive = false;
    }
    comp_rt* types = calloc(n ? n : 1, sizeof *types);
    if (!types) {
        if (detached) pipe_queue_detached_finish();
        for (uint32_t i = 0; i < n * COMP_EV_COUNT; i++) sg_pipeline_destroy(st->ctx, &pipes[i]);
        for (uint32_t i = 0; i < n * COMP_RPIPES; i++) sg_pipeline_destroy(st->ctx, &rpipes[i]);
        for (uint32_t i = 0; i < n * COMP_MAX_KERNELS; i++) sg_pipeline_destroy(st->ctx, &kpipes[i]);
        sg_pipeline* lk = progressive ? pend->link : link;
        comp_variants* dr = progressive ? &pend->draws : draws;
        comp_fused_groups* gr = progressive ? &pend->groups : groups;
        if (lk) for (uint32_t i = 0; i < COMP_LINK_PIPES; i++) sg_pipeline_destroy(st->ctx, &lk[i]);
        if (gr) fused_groups_destroy(st->ctx, gr);
        if (dr) for (uint32_t i = 0; i < dr->count; i++) destroy_draw_variant(st->ctx, &dr->v[i]);
        free(pipes); free(rpipes); free(kpipes); comp_files_free(files, n);
        pending_free(st, pend, false);
        return sg_fail(SG_ERROR, "out of memory");
    }
    for (uint32_t t = 0; t < n; t++) {
        types[t].f = files[t];   /* takes ownership of fields/code */
        for (int ev = 0; ev < COMP_EV_COUNT; ev++) {
            if (!progressive) types[t].pipe[ev] = pipes[t * COMP_EV_COUNT + ev];
            types[t].has[ev] = files[t].has_event[ev];
        }
        if (progressive) continue;   /* (its pipelines arrive with pending_poll) */
        for (int k = 0; k < COMP_RPIPES; k++) types[t].rpipe[k] = rpipes[t * COMP_RPIPES + k];
        for (int k = 0; k < COMP_MAX_KERNELS; k++) types[t].kpipe[k] = kpipes[t * COMP_MAX_KERNELS + k];
    }
    free(files);
    if (progressive) {
        /* the live draws: the variants' descriptions (count, type, drawn field, methods, modes) without pipelines, so the
           scene gets its claim ids now; the live groups: the fused screen plan without pipelines */
        pend->pipes = pipes; pend->rpipes = rpipes; pend->kpipes = kpipes;
        pend->count = n;
        pend->t0 = sg_time_seconds();
        /* who addresses whom (pending_closure_ready) */
        pend->refs = calloc((size_t)n * n + 1, 1);
        for (uint32_t a = 0; pend->refs && a < n; a++)
            for (uint32_t b = 0; b < n; b++)
                if (a != b && code_refs_type(types[a].f.code, types[b].f.name)) pend->refs[a * n + b] = 1;
        memset(link, 0, sizeof(sg_pipeline) * COMP_LINK_PIPES);
        *draws = pend->draws;
        for (uint32_t q = 0; q < draws->count; q++) {
            comp_variant* v = &draws->v[q];
            memset(&v->claim, 0, sizeof v->claim); memset(&v->fwd, 0, sizeof v->fwd); memset(&v->fwd_eq, 0, sizeof v->fwd_eq);
            memset(&v->shadow, 0, sizeof v->shadow); memset(&v->depth, 0, sizeof v->depth); memset(&v->geometry, 0, sizeof v->geometry);
            memset(&v->debug, 0, sizeof v->debug); memset(&v->deform, 0, sizeof v->deform); memset(&v->vcache, 0, sizeof v->vcache);
            memset(&v->capture, 0, sizeof v->capture); memset(&v->resolve, 0, sizeof v->resolve); memset(&v->tiles, 0, sizeof v->tiles);
            /* the debug source and vertex module belong to the live variant (created on the walk thread) */
            memset(&pend->draws.v[q].debug_vertex, 0, sizeof pend->draws.v[q].debug_vertex);
            pend->draws.v[q].debug_source = NULL;
        }
        *groups = pend->groups;
        memset(groups->pipe, 0, sizeof groups->pipe);
        memset(groups->spipe, 0, sizeof groups->spipe);
        /* a type with no pipeline job at all (no programs, or lazy) is live at once; the rest in pending_poll */
        AcquireSRWLockExclusive(&g_pipe_queue.lock);
        pend->jobs = g_pipe_queue.count;
        ReleaseSRWLockExclusive(&g_pipe_queue.lock);
        st->pending = pend;
        sg_game_set_load_progress(st->game, 0, pend->jobs);
        const char* trace = getenv("SGPU_COMPILE_TRACE");
        if (trace && trace[0] == '1')
            fprintf(stderr, "[compile] progressive: %u pipeline(s) queued; the game starts now, types go live as their programs finish\n", pend->jobs);
    } else {
        free(pipes);
        free(rpipes);
        free(kpipes);
    }
    *out_types = types;
    *out_count = n;
    return SG_OK;
}

static void free_types(comp_state* st, comp_rt* types, uint32_t count, bool deferred)
{
    for (uint32_t t = 0; t < count; t++) {
        comp_rt* rt = &types[t];
        for (int ev = 0; ev < COMP_EV_COUNT; ev++) {
            if (deferred) retire(st, NULL, &rt->pipe[ev]);
            else sg_pipeline_destroy(st->ctx, &rt->pipe[ev]);
        }
        for (int k = 0; k < COMP_RPIPES; k++) {
            if (deferred) retire(st, NULL, &rt->rpipe[k]);
            else sg_pipeline_destroy(st->ctx, &rt->rpipe[k]);
        }
        for (int k = 0; k < COMP_MAX_KERNELS; k++) {
            if (deferred) retire(st, NULL, &rt->kpipe[k]);
            else sg_pipeline_destroy(st->ctx, &rt->kpipe[k]);
        }
        if (deferred) {
            retire(st, &rt->buf, NULL); retire(st, &rt->map, NULL); retire(st, &rt->predict_meta, NULL); retire(st, &rt->lbuf, NULL); retire(st, &rt->heads, NULL);
            retire(st, &rt->interp_prev, NULL); retire(st, &rt->interp_last, NULL); retire(st, &rt->interp_meta, NULL);
            retire(st, &rt->abuf, NULL); retire(st, &rt->aprev, NULL); retire(st, &rt->bbuf, NULL);
        } else {
            sg_buffer_destroy(st->ctx, &rt->buf); sg_buffer_destroy(st->ctx, &rt->map); sg_buffer_destroy(st->ctx, &rt->predict_meta);
            sg_buffer_destroy(st->ctx, &rt->interp_prev); sg_buffer_destroy(st->ctx, &rt->interp_last); sg_buffer_destroy(st->ctx, &rt->interp_meta);
            sg_buffer_destroy(st->ctx, &rt->lbuf); sg_buffer_destroy(st->ctx, &rt->heads);
            sg_buffer_destroy(st->ctx, &rt->abuf); sg_buffer_destroy(st->ctx, &rt->aprev); sg_buffer_destroy(st->ctx, &rt->bbuf);
        }
        comp_file_free(&rt->f);
        free(rt->ents);
        rt->ents = NULL;
        free(rt->cpu_img); free(rt->cpu_xf); free(rt->cpu_xf_ent);
        rt->cpu_img = NULL; rt->cpu_xf = NULL; rt->cpu_xf_ent = NULL;
        for (int k = 0; k < 3; k++) sg_buffer_destroy(st->ctx, &rt->cpu_rb[k].buf);
    }
    free(types);
}

static void comp_destroy(sg_game* game, void* state);
static bool values_release(comp_state* st, bool wait);
static bool anim_debug_release(comp_state* st);
static void save_begin_frame(comp_state* st);
static void save_reset(comp_state* st);
static void save_update(comp_state* st, double dt);
static void save_close(comp_state* st);
static sg_result comp_start(comp_state* st, const st_project* proj, void** state);

/* From the first error on: what is printed of it has room for about a thousand letters, and warnings stand before it. A version for Steam stopped on 29 December
   2026 with "sin( x ) * a large constant isn't deterministic", a warning of long ago; the error behind it (33 functions of 32) nobody saw. */
static const char* first_error(const char* diag)
{
    const char* e = strstr(diag, ": error");
    if (!e) return diag;
    while (e > diag && e[-1] != '\n') e--;
    return e;
}

static sg_result comp_create(sg_game* game, const cJSON* project, void** state)
{
    *state = NULL;
    const st_project* proj = sg_game_st_project(game);
    if (!proj) return SG_OK;
    /* a scene-only game (sg_game_create_scene: inline scene, no file behind it) has no Code/ folder of its own; never
       scan the process's working directory for one */
    const cJSON* sgb = jget(project, "sgpu");
    /* (sgpu.optimised: ["NoticeScreen", ...]: compile.c, wants_o) */
    sg_compile_optimised(NULL);
    const cJSON *opts = jget(sgb, "optimised"), *opt1;
    cJSON_ArrayForEach(opt1, opts) if (cJSON_IsString(opt1)) sg_compile_optimised(opt1->valuestring);
    if (cJSON_IsObject(jget(sgb, "scene")) && !jget(sgb, "components")) return SG_OK;
    comp_state* st = calloc(1, sizeof *st);
    if (!st) return sg_fail(SG_ERROR, "out of memory");
    st->game = game;
    st->ctx = sg_game_context(game);
    bool explicit_key = false;
    components_dir(project, sg_game_project_dir(game), st->dir, sizeof st->dir, st->rel_prefix, sizeof st->rel_prefix, &explicit_key);
    if (!sg_dir_exists(st->dir)) {
        free(st);
        return explicit_key ? sg_fail(SG_ERROR_IO, "components folder '%s' not found", st->dir) : SG_OK;
    }
    if (st->ctx->cache_dir[0]) snprintf(st->cache_dir, sizeof st->cache_dir, "%s", st->ctx->cache_dir);
    else sg_path_join(st->cache_dir, sizeof st->cache_dir, proj->dir, ".sgpu/cache");
    return comp_start(st, proj, state);
}

/* Loads the types of st->dir, builds the instances and hooks the scene renderer. Frees st on failure. */
static sg_result comp_start(comp_state* st, const st_project* proj, void** state)
{
    sg_game* game = st->game;
    sg_str diag = { 0 };
    /* Snapshot before discovery: a save during compilation must still trigger the next poll. */
    st->source_stamp_valid = comp_source_stamp(st->dir, st->rel_prefix, &st->source_stamp);
    sg_result r = textures_init(st);
    const double load_t0 = sg_time_seconds();
    st->first_load = true;
    if (!r) r = load_types(st, proj, &st->types, &st->type_count, st->link_pipe, &st->draws, &diag, &st->fgroups);
    st->first_load = false;
    {
        const char* trace = getenv("SGPU_COMPILE_TRACE");
        if (trace && trace[0] == '1') fprintf(stderr, "[compile] start: types loaded in %.0f ms%s\n", (sg_time_seconds() - load_t0) * 1000.0,
                                              st->pending ? " (progressive: pipelines still compiling)" : "");
    }
    if (r) {
        sg_fail(r, "%s", diag.data ? first_error(diag.data) : "component compile failed");
        sg_str_free(&diag);
        textures_destroy(st);
        free(st);
        return r;
    }
    if (!st->type_count) { sg_str_free(&diag); comp_destroy(game, st); return SG_OK; }
    compute_order(st);
    r = messages_init(st);
    if (r) { sg_str_free(&diag); comp_destroy(game, st); return r; }
    {
        /* the gated screen chain's final copy (draw gate): a tiny engine pipeline, made before rebuild queues the
           game's programs, so the load never waits behind them (a phone's driver can take minutes on one big UI
           program: android's UI Kit trace, 12.5 min on the emulator) */
        sg_spirv vs = { (uint32_t*)sg_spv_fullscreen_vert, sizeof sg_spv_fullscreen_vert };
        sg_spirv fs = { (uint32_t*)sg_spv_comp_copy_frag, sizeof sg_spv_comp_copy_frag };
        sg_binding_layout b[1] = { { 0, SG_BIND_SAMPLED_IMAGE } };
        sg_graphics_desc d = {
            .vs = &vs, .fs = &fs, .bindings = b, .binding_count = 1,
            .color_formats = { SG_SCENE_FORMAT_HDR }, .color_count = 1, .depth_format = VK_FORMAT_UNDEFINED,
            .topology = VK_PRIMITIVE_TOPOLOGY_TRIANGLE_LIST, .cull = VK_CULL_MODE_NONE,
        };
        if (traced_graphics_pipeline_create(st->ctx, &d, &st->copy_pipe, "components.Copy", "fullscreen"))
            sg_log(st->ctx, SG_LOG_WARN, "components: copy pipeline: %s", sg_last_error());
    }
    r = rebuild(st, NULL, 0, false, &diag);
    if (diag.len) sg_log(st->ctx, SG_LOG_WARN, "components:\n%s", diag.data);
    sg_str_free(&diag);
    if (r) { comp_destroy(game, st); return r; }
    render_hook(st);
    physics_hook(st, true);
    { sg_scene* sc = sg_scene_module_get(game); if (sc) sg_scene_set_draw_variants(sc, st->draws.count); }
    {
        /* (the gated screen chain's final copy: created before rebuild, see there) */
        const char* g = getenv("SGPU_DRAW_GATE");
        st->gate_off = g && g[0] == '0';
        const char* indirect = getenv("SGPU_KERNEL_INDIRECT");
        st->kernel_indirect_off = indirect && indirect[0] == '0';
#ifdef __EMSCRIPTEN__
        st->kernel_indirect_off = true;   /* no indirect dispatch in the browser: its emulation loops over the count in one group */
#endif
    }
    sg_log(st->ctx, SG_LOG_INFO, "components: %u type(s) from %s", st->type_count, st->dir);
    *state = st;
    return SG_OK;
}

static void comp_destroy(sg_game* game, void* state)
{
    comp_state* st = state;
    if (!st) return;
    save_close(st);      /* the last word on where the game is, while its buffers are there */
    second_end(st);
    comp_cpu_free(st->cpu_lib);
    comp_cpu_free(st->cpu_next);
    st->cpu_lib = st->cpu_next = NULL;
    if (st->reload) {   /* a background reload still compiling: wait for it, then drop what it built */
        reload_job* j = st->reload;
        st->reload = NULL;
        const char* stall = sg_stall_in("the game's changed programs are still being built", SG_STALL_LONG);
        WaitForSingleObject(j->thread, INFINITE);
        sg_stall_out(stall);
        CloseHandle(j->thread);
        if (j->r == SG_OK) {
            free_types(st, j->types, j->count, false);
            for (int i = 0; i < COMP_LINK_PIPES; i++) sg_pipeline_destroy(st->ctx, &j->link[i]);
            fused_groups_destroy(st->ctx, &j->groups);
            for (uint32_t q = 0; q < j->draws.count; q++) destroy_draw_variant(st->ctx, &j->draws.v[q]);
        }
        sg_str_free(&j->diag);
        free(j->live);
        free(j->used);
        free(j);
    }
    pending_abort(st);   /* a progressive load still compiling: wait for its workers, drop what they made */
    vkDeviceWaitIdle(st->ctx->device);
    anim_debug_release(st);
    sg_buffer_destroy(st->ctx, &st->adbg_buf);
    values_release(st, true);
    sg_buffer_destroy(st->ctx, &st->vals_buf);
    /* modules are destroyed in reverse order: the scene is still alive here */
    if (st->hooked) { sg_scene_remove_hook(sg_scene_module_get(game), st); sg_scene_set_direct_views(sg_scene_module_get(game), 0); }
    if (st->draws.count && sg_scene_module_get(game)) sg_scene_set_draw_variants(sg_scene_module_get(game), 0);
    physics_hook(st, false);
    collect(st, true);
    free_types(st, st->types, st->type_count, false);
    for (int i = 0; i < 4; i++) { sg_buffer_destroy(st->ctx, &st->accs[i].buf); sg_buffer_destroy(st->ctx, &st->accs[i].args); }
    sg_buffer_destroy(st->ctx, &st->ray_vbuf); sg_buffer_destroy(st->ctx, &st->ray_rbuf); sg_buffer_destroy(st->ctx, &st->ray_rb.buf); free(st->ray_recs);
    { sg_scene* sc = sg_scene_module_get(game); if (sc) { sg_scene_ray_set_deformed(sc, NULL, 0); sg_scene_ray_set_exclude_variants(sc, 0); } }
    for (int i = 0; i < 4; i++) sg_buffer_destroy(st->ctx, &st->up_slots[i].buf);
    for (int i = 0; i < COMP_AUDIO_SLOTS; i++) sg_buffer_destroy(st->ctx, &st->aslots[i].buf);
    sg_buffer_destroy(st->ctx, &st->aglob);
    for (int i = 0; i < 4; i++) sg_image_destroy(st->ctx, &st->posts[i].img);
    for (int i = 0; i < 4; i++) capture_destroy(st, &st->captures[i]);
    sg_buffer_destroy(st->ctx, &st->render_ubo);
    textures_destroy(st);
    sg_buffer_destroy(st->ctx, &st->table);
    sg_scene* frame_scene = sg_scene_module_get(game);
    if (frame_scene) sg_scene_set_frame_user(frame_scene, NULL);
    sg_buffer_destroy(st->ctx, &st->frame_user);
    sg_pipeline_destroy(st->ctx, &st->merge);
    sg_pipeline_destroy(st->ctx, &st->interp);
    for (int i = 0; i < COMP_LINK_PIPES; i++) sg_pipeline_destroy(st->ctx, &st->link_pipe[i]);
    fused_groups_destroy(st->ctx, &st->fgroups);
    sg_buffer_destroy(st->ctx, &st->kernel_args);
    sg_sched_destroy(st->sched);
    st->sched = NULL;
    free(st->share);
    free(st->sh_own);
    st->share = NULL;
    sg_pipeline_destroy(st->ctx, &st->copy_pipe);
    sg_buffer_destroy(st->ctx, &st->gate);
    for (uint32_t q = 0; q < st->draws.count; q++) destroy_draw_variant(st->ctx, &st->draws.v[q]);
    for (int i = 0; i < 2; i++) sg_buffer_destroy(st->ctx, &st->inbox[i]);
    sg_buffer_destroy(st->ctx, &st->rpc_ring);
    for (int i = 0; i < 4; i++) { sg_buffer_destroy(st->ctx, &st->rb[i].buf); sg_buffer_destroy(st->ctx, &st->net_slots[i].buf); }
    free(st->net_in);
    free(st->net_out);
    free(st->order);
    free(st->garbage);
    for (uint32_t k = 0; k < st->rb_parity_n; k++) { free(st->rb_parity[k].counts); free(st->rb_parity[k].cpu); }
    free(st->rb_parity);
    if (st->rb_copy.pipeline) sg_pipeline_destroy(st->ctx, &st->rb_copy);
    free(st);
}

static void comp_reset(sg_game* game, void* state, VkCommandBuffer cmd)
{
    (void)game;
    comp_state* st = state;
    save_reset(st);      /* (what is the player's own outlasts it) */
    /* back to the scene's values: fresh instances, OnStart again */
    for (uint32_t t = 0; t < st->type_count; t++) {
        retire(st, &st->types[t].buf, NULL);
        retire(st, &st->types[t].bbuf, NULL);   /* [Buffer] blocks start zeroed again */
        st->types[t].bcap = 0;
        st->types[t].count = 0; st->types[t].start_pending = false; st->types[t].destroy_pending = false;
    }
    sg_str diag = { 0 };
    rebuild(st, NULL, 0, false, &diag);
    sg_str_free(&diag);
    /* pending messages belong to the old instances */
    for (int i = 0; i < 2; i++) if (st->inbox[i].buffer) vkCmdFillBuffer(cmd, st->inbox[i].buffer, 0, 16, 0);
    if (st->rpc_ring.buffer) vkCmdFillBuffer(cmd, st->rpc_ring.buffer, 0, 16, 0);
    if (st->inbox[0].buffer || st->rpc_ring.buffer) sg_cmd_barrier(cmd);
    st->net_in_count = 0;
    /* OnAudio: blocks in flight belong to the old run (the audio module empties its streams); time starts over */
    st->agen++;
    st->acursor = 0;
    st->ablend = false;
}

static uint32_t comp_bind(sg_game* game, void* state, sg_bind* out, uint32_t max)
{
    (void)game;
    comp_state* st = state;
    if (!max || !st->table.buffer) return 0;
    out[0] = (sg_bind){ .binding = COMP_BINDING_TABLE, .buffer = &st->table };
    return 1;
}



/* ---- draw gate: the screen and traced passes of types whose instances are all asleep (disabled, or ShouldDraw() false)
   are skipped on the GPU. Every play frame before rendering: clear the words, run each such type's gate program (one
   thread per instance), then the args program writes the indirect draw records the passes use (render_post,
   render_prepare_lit, render_draw). In edit mode every pass draws. */
static uint32_t screen_types(comp_state* st, uint32_t* out);
static uint32_t render_types(comp_state* st, uint32_t* out, bool* continues);

static bool gate_buffer(comp_state* st)
{
    if (st->gate.buffer) return true;
    if (sg_buffer_create(st->ctx, COMP_GATE_BYTES, VK_BUFFER_USAGE_INDIRECT_BUFFER_BIT | SG_BUFFER_USAGE_WEB_ATOMICS, SG_MEM_GPU, &st->gate)) return false;
    return sg_immediate_fill(st->ctx, &st->gate, 0, COMP_GATE_BYTES, 0) == SG_OK;
}

static void gate_frame(comp_state* st, VkCommandBuffer cmd)
{
    st->gate_on = false;
    if (st->gate_off) return;
    uint32_t sl[64], tl[64];
    bool cont;
    uint32_t ns = screen_types(st, sl), nt = render_types(st, tl, &cont);
    if ((!ns && !nt) || !st->link_pipe[2].pipeline || !gate_buffer(st)) return;
    for (uint32_t k = 0; k < ns; k++) if (!st->types[sl[k]].rpipe[8].pipeline) return;
    for (uint32_t k = 0; k < nt; k++) if (!st->types[tl[k]].rpipe[8].pipeline) return;
    vkCmdFillBuffer(cmd, st->gate.buffer, 0, 128 * 4, 0);
    sg_cmd_barrier(cmd);
    for (uint32_t k = 0; k < st->type_count; k++) {
        uint32_t t = st->order[k];
        comp_rt* rt = &st->types[t];
        struct { uint64_t gate; uint32_t screen, traced; } push = { st->gate.address, UINT32_MAX, UINT32_MAX };
        _Static_assert(sizeof push == COMP_GATE_PUSH_BYTES, "comp_codegen.c SgGatePush");
        for (uint32_t q = 0; q < ns; q++) if (sl[q] == t) push.screen = q;
        for (uint32_t q = 0; q < nt; q++) if (tl[q] == t) push.traced = 64 + q;
        if ((push.screen == UINT32_MAX && push.traced == UINT32_MAX) || !rt->count) continue;
        bind_textures(st, cmd, VK_PIPELINE_BIND_POINT_COMPUTE, &rt->rpipe[8]);
        sg_game_dispatch(st->game, cmd, &rt->rpipe[8], &push, sizeof push, (rt->count + 63) / 64, 1, 1);
    }
    struct { uint64_t gate; uint32_t screens, traced; } ap = { st->gate.address, ns, nt };
    bind_textures(st, cmd, VK_PIPELINE_BIND_POINT_COMPUTE, &st->link_pipe[2]);
    sg_game_dispatch(st->game, cmd, &st->link_pipe[2], &ap, sizeof ap, 1, 1, 1);
    st->gate_on = true;
    st->gate_screens = ns;
    st->gate_traced = nt;
}

/* ------------------------------------------------------------------ CPU components (comp_cpu.c)
 *
 * Before the GPU events of a tick (and of a frame): every CPU component's OnStart / OnFixedUpdate (OnUpdate) is called
 * once per live, enabled instance, in the types' execution order, on its record in cpu_img; then the records go to the
 * type's GPU instance buffer, where GPU components read them through the usual accessors and the type's own GPU code
 * applies the transform the CPU set (COMP_CPU_APPLY). */

static void cpu_log(const char* text) { sg_log(NULL, SG_LOG_INFO, "%s", text); }
static void cpu_keyboard(void* game, int show) { sg_touch_keyboard_event((sg_game*)game, show ? 1u : 0u); }

static uint64_t cpu_signature_of(const comp_rt* types, uint32_t count)
{
    uint64_t h = 0;
    for (uint32_t t = 0; t < count; t++) {
        const comp_file* f = &types[t].f;
        if (!f->cpu) continue;
        if (!h) h = 1469598103934665603ull;
        h = sg_hash64(f->name, strlen(f->name), h);
        h = sg_hash64(&f->layout_hash, sizeof f->layout_hash, h);
        if (f->cpu_code) h = sg_hash64(f->cpu_code, strlen(f->cpu_code), h);
    }
    return h;
}
static uint64_t cpu_signature(comp_state* st) { return cpu_signature_of(st->types, st->type_count); }

/* A reload's new types, before they replace the loaded ones: their CPU side has to build too (C++ natively, JavaScript
   on the web: comp_cpu.c). false: it didn't, the errors are in diag, and the reload fails as on a shader error, the
   loaded version running on. The library built here is the one cpu_library() takes once the types are in. */
static bool cpu_prebuild(comp_state* st, comp_rt* types, uint32_t count, sg_str* diag)
{
    uint64_t sig = cpu_signature_of(types, count);
    if (!sig || sig == st->cpu_sig || sig == st->cpu_next_sig) return true;
    if (!comp_cpu_available()) return true;   /* nothing builds here: the types load as before, their CPU side idle */
    comp_file** files = malloc((count ? count : 1) * sizeof *files);
    if (!files) return true;
    for (uint32_t t = 0; t < count; t++) files[t] = &types[t].f;
    comp_cpu_lib* lib = NULL;
    const double t0 = sg_time_seconds();
    sg_result r = comp_cpu_load(files, count, st->cache_dir, &lib, diag);
    free(files);
    if (r) return false;
    comp_cpu_free(st->cpu_next);
    st->cpu_next = lib;
    st->cpu_next_sig = sig;
    sg_log(st->ctx, SG_LOG_INFO, "components: CPU components ready (%.0f ms)", (sg_time_seconds() - t0) * 1000.0);
    return true;
}

/* the library for the types as they are now (NULL: none, or it didn't build) */
static comp_cpu_lib* cpu_library(comp_state* st)
{
    uint64_t sig = cpu_signature(st);
    if (!sig) return NULL;
    if (sig == st->cpu_sig) return st->cpu_lib;
    comp_cpu_free(st->cpu_lib);
    st->cpu_lib = NULL;
    st->cpu_sig = sig;
    if (st->cpu_next && st->cpu_next_sig == sig) {   /* built when the reload was checked */
        st->cpu_lib = st->cpu_next;
        st->cpu_next = NULL;
        st->cpu_next_sig = 0;
        return st->cpu_lib;
    }
    comp_file** files = malloc(st->type_count * sizeof *files);
    if (!files) return NULL;
    for (uint32_t t = 0; t < st->type_count; t++) files[t] = &st->types[t].f;
    sg_str diag = { 0 };
    const double t0 = sg_time_seconds();
    sg_result r = comp_cpu_load(files, st->type_count, st->cache_dir, &st->cpu_lib, &diag);
    free(files);
    if (r) sg_log(st->ctx, SG_LOG_ERROR, "components: the CPU components didn't build:\n%s", diag.data ? diag.data : sg_last_error());
    else sg_log(st->ctx, SG_LOG_INFO, "components: CPU components ready (%.0f ms)", (sg_time_seconds() - t0) * 1000.0);
    sg_str_free(&diag);
    return st->cpu_lib;
}

/* s&box space from the scene's (meters, Y up): sgToSbox / sgQuatToSbox / sgScaleToSbox of sgpu_components.glsl */
static void cpu_transform_from_scene(const sg_scene_entity* e, float* xf)
{
    xf[0] = -e->position[2] / 0.0254f; xf[1] = -e->position[0] / 0.0254f; xf[2] = e->position[1] / 0.0254f;
    xf[3] = -e->rotation[2]; xf[4] = -e->rotation[0]; xf[5] = e->rotation[1]; xf[6] = e->rotation[3];
    xf[7] = e->scale[2]; xf[8] = e->scale[0]; xf[9] = e->scale[1];
}

static const comp_field* cpu_field(const comp_file* f, const char* name)
{
    for (uint32_t i = 0; i < f->field_count; i++) if (strcmp(f->fields[i].name, name) == 0) return &f->fields[i];
    return NULL;
}

/* each instance's transform: what the CPU last had for that entity, else the scene's */
static void cpu_transforms(comp_state* st, comp_rt* rt)
{
    if (rt->cpu_xf && rt->cpu_xf_count == rt->cpu_count) {
        bool same = true;
        for (uint32_t i = 0; i < rt->cpu_count && same; i++) { uint32_t ent; memcpy(&ent, rt->cpu_img + (size_t)i * rt->f.struct_size, 4); same = ent == rt->cpu_xf_ent[i]; }
        if (same) return;
    }
    uint32_t n = rt->cpu_count ? rt->cpu_count : 1;
    float* xf = calloc(n, 10 * sizeof *xf);
    uint32_t* ents = calloc(n, sizeof *ents);
    if (!xf || !ents) { free(xf); free(ents); return; }
    sg_scene* scene = sg_scene_module_get(st->game);
    for (uint32_t i = 0; i < rt->cpu_count; i++) {
        uint32_t ent;
        memcpy(&ent, rt->cpu_img + (size_t)i * rt->f.struct_size, 4);
        ents[i] = ent;
        float* x = xf + (size_t)i * 10;
        x[6] = 1.0f; x[7] = x[8] = x[9] = 1.0f;
        bool had = false;
        for (uint32_t k = 0; k < rt->cpu_xf_count && !had; k++)
            if (rt->cpu_xf_ent[k] == ent && ent) { memcpy(x, rt->cpu_xf + (size_t)k * 10, 10 * sizeof *x); had = true; }
        /* a rebuilt type (hot reload): the transform the CPU last set travels in the record itself */
        const comp_field* fp = cpu_field(&rt->f, "sgCpuPosition");
        const comp_field* fr = cpu_field(&rt->f, "sgCpuRotation");
        const comp_field* fs = cpu_field(&rt->f, "sgCpuScale");
        const comp_field* fm = cpu_field(&rt->f, "sgCpuMoved");
        const uint8_t* d = rt->cpu_img + (size_t)i * rt->f.struct_size;
        int32_t moved = 0;
        if (!had && fp && fr && fs && fm) memcpy(&moved, d + fm->offset, 4);
        if (moved) { memcpy(x, d + fp->offset, 12); memcpy(x + 3, d + fr->offset, 16); memcpy(x + 7, d + fs->offset, 12); had = true; }
        const sg_scene_entity* e = !had && scene && ent ? sg_scene_find_entity(scene, ent) : NULL;
        if (e) cpu_transform_from_scene(e, x);
    }
    free(rt->cpu_xf); free(rt->cpu_xf_ent);
    rt->cpu_xf = xf;
    rt->cpu_xf_ent = ents;
    rt->cpu_xf_count = rt->cpu_count;
}

/* A record's bytes by owner: the runs of fields the CPU owns (cpu = true), or of everything else, header included
   (cpu = false). Sorted by offset, neighbours joined. */
typedef struct cpu_range { uint32_t offset, size; } cpu_range;
static uint32_t cpu_ranges(const comp_file* f, bool cpu, cpu_range* out)
{
    uint8_t* own = calloc(f->struct_size ? f->struct_size : 1, 1);
    if (!own) return 0;
    for (uint32_t i = 0; i < f->field_count; i++) {
        const comp_field* fl = &f->fields[i];
        if (!fl->cpu_owned || fl->buffer || fl->shared || fl->local) continue;
        uint32_t n = fl->array_len ? fl->stride * fl->array_len : fl->size;
        for (uint32_t b = fl->offset; b < fl->offset + n && b < f->struct_size; b++) own[b] = 1;
    }
    uint32_t count = 0;
    for (uint32_t b = 0; b < f->struct_size;) {
        if ((own[b] != 0) != cpu) { b += 4; continue; }
        uint32_t e = b;
        while (e < f->struct_size && (own[e] != 0) == cpu) e += 4;
        if (count < COMP_MAX_FIELDS) out[count++] = (cpu_range){ b, e - b };
        b = e;
    }
    free(own);
    return count;
}

/* A mixed component's GPU-owned fields come to the CPU through a copy of the instance buffer made inside a frame and
   read once the GPU has finished it: a few frames late, never a wait. */
static void cpu_readback(comp_state* st, VkCommandBuffer cmd, comp_rt* rt)
{
    const comp_file* f = &rt->f;
    VkDeviceSize bytes = (VkDeviceSize)rt->cpu_count * f->struct_size;
    if (!bytes) return;
    cpu_range runs[COMP_MAX_FIELDS];
    uint32_t nr = cpu_ranges(f, false, runs);
    int free_slot = -1;
    uint64_t newest = 0;
    int newest_slot = -1;
    for (int k = 0; k < 3; k++) {
        if (rt->cpu_rb[k].pending && sg_timeline_reached(st->ctx, rt->cpu_rb[k].value)) {
            if (rt->cpu_rb[k].value >= newest) { newest = rt->cpu_rb[k].value; newest_slot = k; }
            rt->cpu_rb[k].pending = false;
        }
    }
    if (newest_slot >= 0 && rt->cpu_rb[newest_slot].buf.mapped && rt->cpu_rb[newest_slot].buf.size >= bytes) {
        const uint8_t* src = rt->cpu_rb[newest_slot].buf.mapped;
        for (uint32_t i = 0; i < rt->cpu_count; i++)
            for (uint32_t k = 0; k < nr; k++) {
                size_t off = (size_t)i * f->struct_size + runs[k].offset;
                memcpy(rt->cpu_img + off, src + off, runs[k].size);
            }
    }
    for (int k = 0; k < 3 && free_slot < 0; k++) if (!rt->cpu_rb[k].pending) free_slot = k;
    if (free_slot < 0 || !rt->buf.buffer || rt->buf.size < bytes) return;
    sg_buffer* b = &rt->cpu_rb[free_slot].buf;
    if (b->buffer && b->size < bytes) sg_buffer_destroy(st->ctx, b);
    if (!b->buffer && sg_buffer_create(st->ctx, bytes, 0, SG_MEM_READBACK, b) != SG_OK) return;
    VkBufferCopy c = { 0, 0, bytes };
    vkCmdCopyBuffer(cmd, rt->buf.buffer, b->buffer, 1, &c);
    sg_cmd_barrier(cmd);
    rt->cpu_rb[free_slot].pending = true;
    rt->cpu_rb[free_slot].value = sg_timeline_last_submitted(st->ctx) + 1;   /* this frame's submission (or one before it) */
}

/* animation as code on the CPU: the scene is the host of sgpu_anim.glsl's CPU back end (src/scene/scene_anim.c) */
static bool     cpu_anim_begin(void* ctx, uint32_t entity, void* inst) { return sg_scene_anim_begin(ctx, entity, inst); }
static bool     cpu_anim_clip(void* ctx, uint32_t clip, void* info) { return sg_scene_anim_clip_info(ctx, clip, info); }
static uint32_t cpu_anim_rig(void* ctx, uint32_t skeleton) { return sg_scene_anim_rig(ctx, skeleton); }
static void     cpu_anim_commit(void* ctx, uint32_t entity, const float* local12, uint32_t joints, const float* trs10, float dt) { sg_scene_anim_commit(ctx, entity, local12, joints, trs10, dt); }
static bool     cpu_anim_bone(void* ctx, uint32_t entity, uint32_t hash, float* p, float* r, float* v) { return sg_scene_anim_bone(ctx, entity, hash, p, r, v); }

static bool     cpu_anim_entity(void* ctx, uint32_t entity, float* trs10)
{
    const sg_scene_entity* e = sg_scene_find_entity(ctx, entity);
    if (!e) return false;
    memcpy(trs10, e->position, 12); memcpy(trs10 + 3, e->rotation, 16); memcpy(trs10 + 7, e->scale, 12);
    return true;
}

/* rollback (src/net/rollback_module.c): the local seat's keys and mouse as the tick being simulated uses them (its
   scheduled input record, the same in re-simulation); weak: the engine links without it */
int sg_rollback_tick_keys(sg_game* game, uint64_t tick, uint8_t* keys768, float mouse[4], float delta[2]) __attribute__((weak));

static void cpu_run(comp_state* st, VkCommandBuffer cmd, bool tick)
{
    comp_cpu_lib* lib = NULL;
    bool any = false;
    for (uint32_t t = 0; t < st->type_count && !any; t++) any = st->types[t].f.cpu;
    if (!any) return;
    lib = cpu_library(st);
    if (!lib) return;
    {
        static comp_cpu_anim_host host;   /* (one game's scene at a time: set before every run) */
        sg_scene* scene = sg_scene_module_get(st->game);
        host = (comp_cpu_anim_host){ scene, cpu_anim_begin, cpu_anim_clip, cpu_anim_rig, cpu_anim_commit, cpu_anim_bone, cpu_anim_entity };
        comp_cpu_set_anim_host(lib, scene ? &host : NULL);   /* (a symbol lookup: cheap next to the calls that follow) */
    }

    uint8_t keys[768];
    comp_cpu_frame frame;
    memset(&frame, 0, sizeof frame);
    float delta2[2] = { 0 };
    uint32_t buttons = 0;
    sg_game_get_local_input(st->game, keys, frame.mouse, delta2, &buttons);
    if (tick && sg_rollback_tick_keys) sg_rollback_tick_keys(st->game, sg_game_tick_index(st->game), keys, frame.mouse, delta2);
    sg_game_stats stats = { .size = sizeof stats };
    sg_game_get_stats(st->game, &stats);
    frame.tick_delta = (float)sg_game_tick_delta(st->game);
    frame.frame_delta = (float)(stats.time - st->cpu_frame_time);
    if (frame.frame_delta < 0.0f || frame.frame_delta > 1.0f) frame.frame_delta = frame.tick_delta;
    if (!tick) st->cpu_frame_time = stats.time;
    frame.tick = (int32_t)sg_game_tick_index(st->game);
    frame.frame = (int32_t)stats.frame;
    frame.is_tick = tick ? 1 : 0;
    frame.time = tick ? (float)((double)frame.tick * sg_game_tick_delta(st->game)) : (float)stats.time;
    frame.delta = tick ? frame.tick_delta : frame.frame_delta;
    frame.player = (int32_t)sg_game_local_slot(st->game);
    frame.keys = keys;
    frame.mouse_delta[0] = delta2[0];
    frame.mouse_delta[1] = -delta2[1];
    frame.log = cpu_log;
    float touch[SG_TOUCH_TEXELS * 4];
    sg_touch_block(st->game, tick ? 1 : 0, touch);
    frame.touch = touch;
    frame.host = st->game;
    frame.keyboard = cpu_keyboard;

    for (uint32_t k = 0; k < st->type_count; k++) {
        comp_rt* rt = &st->types[st->order[k]];
        const comp_file* f = &rt->f;
        if (!f->cpu || !rt->cpu_img || !rt->buf.buffer) continue;
        if (tick && comp_skip_resim(st, rt)) continue;
        if (rt->cpu_sig != st->cpu_sig) {
            for (int ev = 0; ev < COMP_EV_COUNT; ev++) rt->cpu_fn[ev] = comp_cpu_event_name(f, ev) ? comp_cpu_function(lib, f->name, ev) : NULL;
            rt->cpu_sig = st->cpu_sig;
        }
        cpu_transforms(st, rt);
        if (!rt->cpu_xf) continue;
        comp_cpu_fn run = rt->cpu_fn[tick ? COMP_EV_FIXED : COMP_EV_UPDATE];
        comp_cpu_fn start = tick ? rt->cpu_fn[COMP_EV_START] : NULL;
        comp_cpu_fn animate = tick ? NULL : rt->cpu_fn[COMP_EV_ANIMATE];   /* every frame, before OnUpdate */
        const comp_field* fp = cpu_field(f, "sgCpuPosition");
        const comp_field* fr = cpu_field(f, "sgCpuRotation");
        const comp_field* fs = cpu_field(f, "sgCpuScale");
        const comp_field* fm = cpu_field(f, "sgCpuMoved");
        const comp_field* fst = cpu_field(f, "sgCpuStarted");
        if (f->mixed && !tick) cpu_readback(st, cmd, rt);
        bool changed = false;
        for (uint32_t i = 0; i < rt->cpu_count; i++) {
            uint8_t* d = rt->cpu_img + (size_t)i * f->struct_size;
            uint32_t hdr[4];
            memcpy(hdr, d, 16);
            if (!hdr[0] || !(hdr[2] & COMP_FLAG_ALIVE) || (hdr[2] & COMP_FLAG_DESTROY) || !(hdr[2] & COMP_FLAG_ENABLED)) continue;
            /* started: a CPU component's is the record's flag; a mixed one's is its own (the flag is the GPU side's) */
            int32_t cpu_started = 0;
            if (f->mixed && fst) memcpy(&cpu_started, d + fst->offset, 4);
            bool starting = tick && (f->mixed ? !cpu_started : !(hdr[2] & COMP_FLAG_STARTED));
            if (!run && !starting && !animate) continue;
            float* x = rt->cpu_xf + (size_t)i * 10;
            memcpy(frame.position, x, 12);
            memcpy(frame.rotation, x + 3, 16);
            memcpy(frame.scale, x + 7, 12);
            frame.entity = hdr[0];
            frame.index = i;
            frame.enabled = 1;
            if (starting) {
                if (start) start(d, &frame);
                if (f->mixed) { if (fst) { int32_t one = 1; memcpy(d + fst->offset, &one, 4); } }
                else hdr[2] |= COMP_FLAG_STARTED;
            }
            if (animate && (f->mixed || (hdr[2] & COMP_FLAG_STARTED) || !rt->cpu_fn[COMP_EV_START])) animate(d, &frame);
            if (run) run(d, &frame);
            if (!f->mixed) {
                if (!frame.enabled) hdr[2] &= ~COMP_FLAG_ENABLED;
                memcpy(d, hdr, 16);
            }
            float now[10];
            memcpy(now, frame.position, 12);
            memcpy(now + 3, frame.rotation, 16);
            memcpy(now + 7, frame.scale, 12);
            if (memcmp(now, x, sizeof now) != 0 && fp && fr && fs && fm) {
                /* which parts this run wrote (COMP_CPU_APPLY applies only the parts ever written: the others stay with
                   a GPU component or a body moving the same entity) */
                int32_t moved = 0;
                memcpy(&moved, d + fm->offset, 4);
                if (memcmp(now, x, 12) != 0) moved |= 1;
                if (memcmp(now + 3, x + 3, 16) != 0) moved |= 2;
                if (memcmp(now + 7, x + 7, 12) != 0) moved |= 4;
                memcpy(x, now, sizeof now);
                memcpy(d + fp->offset, now, 12);
                memcpy(d + fr->offset, now + 3, 16);
                memcpy(d + fs->offset, now + 7, 12);
                memcpy(d + fm->offset, &moved, 4);
            }
            changed = true;
        }
        if (!changed) continue;
        /* The records into the GPU instance buffer (the data travels inside the command buffer: the CPU keeps working on
           its copy while the GPU reads this one). A CPU component's whole records; a mixed one's CPU-owned fields only,
           run by run, so what the GPU owns is left alone. */
        VkDeviceSize bytes = (VkDeviceSize)rt->cpu_count * f->struct_size;
        if (bytes > rt->buf.size) bytes = rt->buf.size;
        if (!f->mixed) {
            for (VkDeviceSize off = 0; off < bytes; off += 65536) {
                VkDeviceSize n = bytes - off < 65536 ? bytes - off : 65536;
                vkCmdUpdateBuffer(cmd, rt->buf.buffer, off, n, rt->cpu_img + off);
            }
        } else {
            cpu_range runs[COMP_MAX_FIELDS];
            uint32_t nr = cpu_ranges(f, true, runs);
            for (uint32_t i = 0; i < rt->cpu_count; i++)
                for (uint32_t k = 0; k < nr; k++) {
                    VkDeviceSize off = (VkDeviceSize)i * f->struct_size + runs[k].offset;
                    if (off + runs[k].size <= bytes) vkCmdUpdateBuffer(cmd, rt->buf.buffer, off, runs[k].size, rt->cpu_img + off);
                }
        }
        sg_cmd_barrier(cmd);
    }
}

static void comp_begin_frame(sg_game* game, void* state, VkCommandBuffer cmd)
{
    (void)cmd;
    comp_state* st = state;
    st->bootstrap_closed = true;
    collect(st, false);
    sg_scene* scene = sg_scene_module_get(game);
    if (scene && sg_scene_generation(scene) != st->scene_gen) {
        sg_str diag = { 0 };
        st->keep_props = sg_scene_document_generation(scene) == st->doc_gen;   /* only clones were added */
        sg_result r = rebuild(st, NULL, 0, false, &diag);
        st->keep_props = false;
        if (diag.len) sg_log(st->ctx, SG_LOG_WARN, "components:\n%s", diag.data);
        if (r) sg_log(st->ctx, SG_LOG_ERROR, "components: rebuild failed: %s", sg_last_error());
        sg_str_free(&diag);
    }
    /* a progressive load: the types whose programs finished go live here too (a loop that only renders: the editor in
       edit mode, sg_game_render_view without sg_game_update). The frame has recorded nothing of the components yet. */
    if (st->pending) pending_poll(st);
    else second_poll(st);
    /* instances of a type left uncompiled (compile only what the scene uses): here as in comp_update, for the same loop */
    if (st->reload && st->reload->lazy) reload_poll(st, false);
    else if (st->lazy_pending && !st->reload && !st->pending) lazy_reload(st);
    save_begin_frame(st);
}

static void comp_pre_tick(sg_game* game, void* state, VkCommandBuffer cmd, uint64_t tick)
{
    (void)tick;
    comp_state* st = state;
    if (sg_game_is_editing(game)) return;   /* like s&box: components run in play mode, not while editing */
    /* the physics world is created lazily (and again on reset): (re)attach OnPhysicsStep before its step */
    for (uint32_t t = 0; t < st->type_count; t++)
        if (st->types[t].has[COMP_EV_PHYSICS] || st->types[t].f.has_body_hook) { if (sg_physics_module_get(game) != st->phys_hooked) physics_hook(st, true); break; }
    contact_events(st);
    messages_apply(st, cmd);
    cpu_run(st, cmd, true);
    sched_begin(st, cmd);
    /* (a type that is not live yet keeps its OnDestroy / OnStart pending: the events run once its pipelines exist) */
    for (uint32_t k = 0; k < st->type_count; k++) {
        comp_rt* rt = &st->types[st->order[k]];
        if (rt->destroy_pending && (!rt->has[COMP_EV_DESTROY] || rt->pipe[COMP_EV_DESTROY].pipeline)) { dispatch(st, cmd, rt, COMP_EV_DESTROY); rt->destroy_pending = false; }
    }
    for (uint32_t k = 0; k < st->type_count; k++) {
        comp_rt* rt = &st->types[st->order[k]];
        if (rt->start_pending && (!rt->has[COMP_EV_START] || rt->pipe[COMP_EV_START].pipeline)) { dispatch(st, cmd, rt, COMP_EV_START); rt->start_pending = false; }
    }
    for (uint32_t k = 0; k < st->type_count; k++) dispatch(st, cmd, &st->types[st->order[k]], COMP_EV_FIXED);
    /* this tick's frame invariants, which the tick kernels load (gsc: compute-safe invariants) */
    kernels_ex(st, cmd, COMP_STAGE_PRELUDE, COMP_STAGE_TICK);
    kernels(st, cmd, COMP_STAGE_TICK);
    sched_end(st);
}

/* after the tick passes and the physics step (modules tick in order: physics 10, components 25) */
static void comp_tick(sg_game* game, void* state, VkCommandBuffer cmd, uint64_t tick)
{
    (void)tick;
    comp_state* st = state;
    if (sg_game_is_editing(game)) return;
    sched_begin(st, cmd);
    kernels_ex(st, cmd, COMP_STAGE_PRELUDE, COMP_STAGE_AFTER_PHYSICS);
    kernels(st, cmd, COMP_STAGE_AFTER_PHYSICS);
    sched_end(st);
}

static void interp_frame(sg_game* game, comp_state* st, VkCommandBuffer cmd);

/* Do a picture's programs run side by side where they only seemed to need one another? NAME=0: no, NAME=1: yes.
   Without it: not on an NVIDIA card, until it has run on one (1 January 2027: measured and proved on AMD) */
static bool sched_loose(const comp_state* st, const char* name)
{
    const char* e = getenv(name);
    return e && e[0] ? e[0] != '0' : st->ctx->props.vendorID != 0x10DE;
}

static void comp_pre_frame(sg_game* game, void* state, VkCommandBuffer cmd)
{
    comp_state* st = state;
    if (!sg_game_is_editing(game)) interp_frame(game, st, cmd);
    sg_scene* frame_scene = sg_scene_module_get(game);
    if (frame_scene && st->frame_user.buffer) sg_scene_set_frame_user(frame_scene, &st->frame_user);
    /* the frame invariants (gsc's Prelude kernels) are computed from the final frame state, in edit mode too: graphics
       programs load them instead of evaluating them per pixel. One batch: each prelude waits only for the frame work
       whose state it reads. */
    if (sg_game_is_editing(game)) {
        st->gate_on = false;
        sched_begin(st, cmd);
        if (st->editor_preview[0]) {
            for (uint32_t k = 0; k < st->type_count; k++) {
                comp_rt* rt = &st->types[st->order[k]];
                if (editor_preview_type(st, rt->f.name)) dispatch(st, cmd, rt, COMP_EV_UPDATE);
            }
            kernels_ex(st, cmd, COMP_STAGE_PRELUDE, COMP_STAGE_FRAME);
            kernels(st, cmd, COMP_STAGE_FRAME);
        }
        kernels_ex(st, cmd, COMP_STAGE_PRELUDE, PRELUDE_FOR_GRAPHICS);
        sched_end(st);
        return;
    }
    {   /* SGPU_CPU_PROFILE=1: what the CPU components' frame calls (Animate, OnUpdate) cost, logged every 60 frames */
        static int profile = -1;
        static double sum; static uint32_t count;
        if (profile < 0) { const char* e = getenv("SGPU_CPU_PROFILE"); profile = e && e[0] == '1'; }
        double t0 = profile ? sg_time_seconds() : 0.0;
        cpu_run(st, cmd, false);
        if (profile) {
            sum += sg_time_seconds() - t0;
            if (++count == 60) { sg_log(st->ctx, SG_LOG_INFO, "SGPU_CPU_PROFILE {\"scope\":\"components.cpu_frame\",\"mean_ms\":%.4f}", sum / count * 1000.0); sum = 0; count = 0; }
        }
    }
    const bool adds = sched_loose(st, "SGPU_SCHED_ADDS"), own = sched_loose(st, "SGPU_SCHED_TABLES");
    sched_begin(st, cmd);
    st->sched_adds = adds;
    st->sched_own = own;
    /* animation as code first: every Animate commits its pose and bones, then the OnUpdates read them */
    for (uint32_t k = 0; k < st->type_count; k++) dispatch(st, cmd, &st->types[st->order[k]], COMP_EV_ANIMATE);
    for (uint32_t k = 0; k < st->type_count; k++) dispatch(st, cmd, &st->types[st->order[k]], COMP_EV_UPDATE);
    /* twice: from the updated state for the Frame kernels (which load compute-safe invariants), then from the final
       state for rendering */
    kernels_ex(st, cmd, COMP_STAGE_PRELUDE, COMP_STAGE_FRAME);
    kernels(st, cmd, COMP_STAGE_FRAME);
    kernels_ex(st, cmd, COMP_STAGE_PRELUDE, PRELUDE_FOR_GRAPHICS);
    sched_end(st);
    st->sched_adds = st->sched_own = false;
    gate_frame(st, cmd);
}

SG_API void sg_code_hold(sg_game* game, int32_t hold)
{
    comp_state* st = game ? sg_game_module_state(game, "components") : NULL;
    if (st) st->hold = hold != 0;         /* (let go: what waits goes in at the next update) */
}
SG_API void sg_code_swap(sg_game* game)
{
    comp_state* st = game ? sg_game_module_state(game, "components") : NULL;
    if (st && st->reload && st->reload->done && !st->reload->lazy) st->swap = true;      /* (only one that is ready) */
}
SG_API void sg_code_take(sg_game* game)
{
    comp_state* st = game ? sg_game_module_state(game, "components") : NULL;
    if (st) st->take = true;
}
SG_API int32_t sg_code_state(sg_game* game, char* error, uint32_t cap)
{
    comp_state* st = game ? sg_game_module_state(game, "components") : NULL;
    if (error && cap) snprintf(error, cap, "%s", st && st->code_error ? st->code_error : "");
    return st ? st->take ? SG_CODE_COMPILING : st->code_state : SG_CODE_SAME;
}

SG_API int32_t sg_code_key(sg_game* game, char* out, uint32_t cap)
{
    comp_state* st = game ? sg_game_module_state(game, "components") : NULL;
    if (out && cap) out[0] = 0;
    return st && out && comp_gsharp_key(st->dir, st->rel_prefix, out, cap);
}

/* hot reload: poll the component files (only when compilers are available) */
static void comp_update(sg_game* game, void* state, double dt)
{
    comp_state* st = state;
    if (st->msg_on && !sg_game_is_editing(game)) messages_collect(st);
    audio_collect(st, dt);
    save_update(st, dt);
    /* a progressive load: the types whose programs finished go live; reloads wait for it */
    if (st->pending) { pending_poll(st); if (st->pending) return; }
    if (reload_poll(st, false)) {         /* a background reload is compiling: the loaded version keeps running */
        /* one that waits for its swap: the files may change once more, then it is not the one to swap in */
        bool again = st->take;
        if (!st->reload || !st->reload->done || st->reload->lazy) return;
        if (!again && st->ctx->tool_dir[0] && (st->poll_acc += dt) >= 0.5) {
            uint64_t now = 0;
            st->poll_acc = 0;
            again = comp_source_stamp(st->dir, st->rel_prefix, &now) && st->source_stamp_valid && now != st->source_stamp;
        }
        if (!again) return;
        reload_job* j = st->reload;
        st->reload = NULL;
        reload_drop(st, j);
        code_said(st, SG_CODE_SAME, NULL);
        st->poll_acc = 1.0;
    }
    /* instances of a type whose programs were not compiled (compile only what the scene uses): reload with them, also
       without compilers (a shipped game's cache holds every program: comp_precompile) */
    if (st->lazy_pending) { lazy_reload(st); return; }
    if (st->take) {                       /* new files came with their compiled code: no compilers needed */
        st->take = false;
        st->source_stamp_valid = comp_source_stamp(st->dir, st->rel_prefix, &st->source_stamp);
        code_said(st, SG_CODE_COMPILING, NULL);
        reload_start(st);
        return;
    }
    if (!st->ctx->tool_dir[0]) return;
    st->poll_acc += dt;
    if (st->poll_acc < 0.5) return;
    st->poll_acc = 0;
    /* Poll original source/settings/compiler metadata, not generated GLSL. Full discovery hashes sources and
       parses every generated component; doing that when nothing changed caused periodic CPU frame stalls. */
    uint64_t stamp = 0;
    bool stamp_valid = comp_source_stamp(st->dir, st->rel_prefix, &stamp);
    if (stamp_valid && st->source_stamp_valid && stamp == st->source_stamp) return;
    /* Keep the pre-discovery snapshot even after failure: retry a broken edit only when an input changes.
       Metadata errors deliberately leave the guard invalid, so they never hide a later successful reload. */
    st->source_stamp = stamp;
    st->source_stamp_valid = stamp_valid;

    code_said(st, SG_CODE_COMPILING, NULL);
    if (async_reload(st)) {
        reload_start(st);
        return;
    }
    reload_job* j = calloc(1, sizeof *j);
    if (!j) return;
    j->st = st;
    j->t0 = sg_time_seconds();
    j->r = load_types(st, sg_game_st_project(game), &j->types, &j->count, j->link, &j->draws, &j->diag, &j->groups);
    code_said(st, j->r ? SG_CODE_BROKEN : SG_CODE_SAME, j->diag.data ? j->diag.data : sg_last_error());
    reload_finish(st, j);
}

static void reload_apply(comp_state* st, comp_rt* types, uint32_t count, sg_pipeline* link, comp_variants* draws_in,
                         comp_fused_groups* groups_in, sg_str* diag_in, double reload_t0)
{
    sg_game* game = st->game;
    sg_str diag = *diag_in;
    comp_variants draws = *draws_in;
    comp_fused_groups groups = *groups_in;
    sg_result r;
    comp_rt* old = st->types;
    uint32_t old_count = st->type_count;
    st->types = types;
    st->bounds_logged = false;
    st->type_count = count;
    for (int i = 0; i < COMP_LINK_PIPES; i++) { retire(st, NULL, &st->link_pipe[i]); st->link_pipe[i] = link[i]; }
    for (uint32_t i = 0; i < COMP_FUSED_MAX; i++) retire(st, NULL, &st->fgroups.pipe[i]);
    for (uint32_t i = 0; i < 64; i++) retire(st, NULL, &st->fgroups.spipe[i]);
    st->fgroups = groups;
    st->gate_on = false;   /* the type lists may have changed: the next play frame writes new records */
    for (uint32_t q = 0; q < st->draws.count; q++) {
        comp_variant* v = &st->draws.v[q];
        retire(st, NULL, &v->claim); retire(st, NULL, &v->fwd); retire(st, NULL, &v->fwd_eq); retire(st, NULL, &v->shadow);
        retire(st, NULL, &v->depth); retire(st, NULL, &v->geometry); retire(st, NULL, &v->debug);
        retire(st, NULL, &v->capture); retire(st, NULL, &v->resolve); retire(st, NULL, &v->tiles);
        free_draw_debug_source(v);
    }
    st->draws = draws;
    { sg_scene* sc = sg_scene_module_get(game); if (sc) sg_scene_set_draw_variants(sc, st->draws.count); }
    compute_order(st);
    messages_init(st);
    r = rebuild(st, old, old_count, true, &diag);
    free_types(st, old, old_count, true);
    render_hook(st);
    physics_hook(st, true);
    if (r == SG_OK) sg_pipeline_cache_checkpoint(st->ctx, true);
    {
        const char* trace = getenv("SGPU_COMPILE_TRACE");
        if (trace && trace[0] == '1') fprintf(stderr, "[compile] reload: done in %.0f ms\n", (sg_time_seconds() - reload_t0) * 1000.0);
    }
    { void net_content_changed(sg_game* game); net_content_changed(game); }
    sg_log(st->ctx, r ? SG_LOG_ERROR : SG_LOG_INFO, "components: reloaded %u type(s)%s", count, r ? " (instance rebuild failed)" : "");
    sg_str_free(&diag);
}

/* ------------------------------------------------------------------ non-blocking hot reload
 * A reload compiles every changed program and creates every pipeline, which for a giant program is tens of seconds of
 * driver time. With a window (the player, the editor) that runs on a thread of its own: the game keeps updating and
 * rendering with the loaded types, and the frame after the thread finishes swaps the new set in (instances,
 * pipelines, draws: the same swap as a blocking reload, so the result is the same). Edits saved meanwhile are seen by
 * the next poll after the swap. A reload whose files need what the scene isn't set up for (a first G-buffer read, a
 * first ray trace) and failures to start a thread reload blocking, as before.
 *   SGPU_ASYNC_RELOAD=1 on, =0 off. Default: on with a window; headless runs (tests, --edit-at recordings) reload
 *   synchronously, so an edit lands at a deterministic frame. */

static bool async_reload(comp_state* st)
{
    if (st->hold) return true;
    static int v = -2;
    if (v == -2) { const char* e = getenv("SGPU_ASYNC_RELOAD"); v = e && e[0] == '1' ? 1 : e && e[0] == '0' ? 0 : -1; }
    if (v == 0) return false;
    return v == 1 || !(st->ctx->flags & SG_CONTEXT_HEADLESS);
}

static DWORD WINAPI reload_thread(void* arg)
{
    reload_job* j = arg;
    g_live_joints = j->live;
    g_used_types = j->used;
    j->r = load_types_ex(j->st, sg_game_st_project(j->st->game), &j->types, &j->count, j->link, &j->draws, &j->diag, &j->groups,
                         true, &j->blocked);
    if (j->r) snprintf(j->error, sizeof j->error, "%s", sg_last_error());
    /* the CPU side here too, so that the swap has nothing left to build (what is wrong with it is said there) */
    if (!j->r && !j->blocked && j->st->hold) { sg_str d = { 0 }; j->cpu_bad = !cpu_prebuild(j->st, j->types, j->count, &d); if (j->cpu_bad) sg_str_append(&j->diag, d.data ? d.data : ""); sg_str_free(&d); }
    g_used_types = NULL;
    g_live_joints = NULL;
    InterlockedExchange(&j->done, 1);
    return 0;
}

static void reload_start(comp_state* st)
{
    reload_job* j = calloc(1, sizeof *j);
    if (!j) return;
    j->st = st;
    j->t0 = sg_time_seconds();
    j->live = sg_scene_live_joint_defines(st->game);
    j->used = scene_used_types(st);
    j->thread = CreateThread(NULL, 16u << 20, reload_thread, j, 0, NULL);
    if (!j->thread) {   /* no thread: reload here */
        free(j->live);
        j->live = NULL;   /* (reload_finish frees it) */
        j->r = load_types(st, sg_game_st_project(st->game), &j->types, &j->count, j->link, &j->draws, &j->diag, &j->groups);
        reload_finish(st, j);
        return;
    }
    st->reload = j;
    const char* trace = getenv("SGPU_COMPILE_TRACE");
    if (trace && trace[0] == '1') fprintf(stderr, "[compile] reload: compiling in the background, the loaded version keeps running\n");
}

/* frees a finished job; a successful one is swapped in */
static void reload_finish(comp_state* st, reload_job* j)
{
    if (j->thread) { const char* stall = sg_stall_in("the game's changed programs are still being built", SG_STALL_LONG); WaitForSingleObject(j->thread, INFINITE); sg_stall_out(stall); CloseHandle(j->thread); }
    free(j->live);
    free(j->used);
    j->live = j->used = NULL;
    const char* trace = getenv("SGPU_COMPILE_TRACE");
    if (trace && trace[0] == '1') fprintf(stderr, "[compile] reload: types loaded in %.0f ms\n", (sg_time_seconds() - j->t0) * 1000.0);
    if (j->blocked) {
        /* the files now need another scene setup: reload on this thread */
        sg_str_free(&j->diag);
        const double t0 = j->t0;
        memset(j, 0, sizeof *j);
        j->t0 = t0;
        j->r = load_types(st, sg_game_st_project(st->game), &j->types, &j->count, j->link, &j->draws, &j->diag, &j->groups);
    }
    if (j->r) {
        sg_log(st->ctx, SG_LOG_ERROR, "components: reload failed, previous version keeps running:\n%s",
               j->diag.data ? j->diag.data : j->error[0] ? j->error : sg_last_error());
        sg_str_free(&j->diag);
        free(j);
        return;
    }
    if (!cpu_prebuild(st, j->types, j->count, &j->diag)) {
        /* the CPU side of the new version doesn't build: what was loaded for it goes, as in comp_destroy */
        sg_log(st->ctx, SG_LOG_ERROR, "components: reload failed, previous version keeps running:\n%s", j->diag.data ? j->diag.data : sg_last_error());
        free_types(st, j->types, j->count, false);
        for (int i = 0; i < COMP_LINK_PIPES; i++) sg_pipeline_destroy(st->ctx, &j->link[i]);
        fused_groups_destroy(st->ctx, &j->groups);
        for (uint32_t q = 0; q < j->draws.count; q++) destroy_draw_variant(st->ctx, &j->draws.v[q]);
        sg_str_free(&j->diag);
        free(j);
        return;
    }
    sg_game_set_broken(st->game, NULL);   /* a whole new set: whatever was missing is there */
    reload_apply(st, j->types, j->count, j->link, &j->draws, &j->groups, &j->diag, j->t0);
    free(j);
}

/* a running background reload: swap it in once done (true while it runs) */
static const comp_file* net_capture_type(comp_state* st);

static void code_said(comp_state* st, int32_t state, const char* error)
{
    st->code_state = state;
    free(st->code_error);
    st->code_error = state == SG_CODE_BROKEN ? sg_strdup(error && error[0] ? error : "unknown error") : NULL;
}

/* a finished one nobody wants any more (the files have changed again) */
static void reload_drop(comp_state* st, reload_job* j)
{
    if (j->thread) { const char* stall = sg_stall_in("the game's changed programs are still being built", SG_STALL_LONG); WaitForSingleObject(j->thread, INFINITE); sg_stall_out(stall); CloseHandle(j->thread); }
    if (j->r == SG_OK && !j->blocked) {
        free_types(st, j->types, j->count, false);
        for (int i = 0; i < COMP_LINK_PIPES; i++) sg_pipeline_destroy(st->ctx, &j->link[i]);
        fused_groups_destroy(st->ctx, &j->groups);
        for (uint32_t q = 0; q < j->draws.count; q++) destroy_draw_variant(st->ctx, &j->draws.v[q]);
    }
    sg_str_free(&j->diag);
    free(j->live);
    free(j->used);
    free(j);
}

static bool reload_poll(comp_state* st, bool wait)
{
    reload_job* j = st->reload;
    if (!j) return false;
    if (!wait && !j->done) return true;
    if (!wait && st->hold && !j->lazy && !j->r && !j->cpu_bad) {
        /* finished, but the others are not: it waits here (sg_code_hold) */
        if (!st->swap) {
            if (st->code_state == SG_CODE_COMPILING) {
                const comp_file* now = net_capture_type(st);
                uint32_t words = 0;
                for (uint32_t t = 0; t < j->count; t++) if (j->types[t].f.net_input && j->types[t].f.cpu) words = j->types[t].f.net_input_words;
                st->code_state = j->blocked || words != (now ? now->net_input_words : 0) ? SG_CODE_READY_ANEW : SG_CODE_READY;
            }
            return true;
        }
    }
    st->swap = false;
    if (!j->lazy) code_said(st, j->r || j->cpu_bad ? SG_CODE_BROKEN : SG_CODE_SAME, j->diag.data ? j->diag.data : j->error);
    st->reload = NULL;
    reload_finish(st, j);
    return false;
}

static bool reload_is_lazy(comp_state* st) { return st->reload && st->reload->lazy; }

/* compile the types again with the scene's current instances (compile only what the scene uses) */
static void lazy_reload(comp_state* st)
{
    st->lazy_pending = false;
    if (async_reload(st)) {
        reload_start(st);
        if (st->reload) st->reload->lazy = true;
        return;
    }
    reload_job* j = calloc(1, sizeof *j);
    if (!j) return;
    j->st = st;
    j->t0 = sg_time_seconds();
    j->r = load_types(st, sg_game_st_project(st->game), &j->types, &j->count, j->link, &j->draws, &j->diag, &j->groups);
    reload_finish(st, j);
}

static sg_result comp_precompile(const cJSON* project, const char* project_dir, const char* tool_dir, const char* cache_dir, char** diagnostics)
{
    char dir[1024], rel[256];
    bool explicit_key = false;
    components_dir(project, project_dir, dir, sizeof dir, rel, sizeof rel, &explicit_key);
    if (!sg_dir_exists(dir)) return SG_OK;
    sg_str diag = { 0 };
    comp_file* files = NULL;
    uint32_t n = 0;
    sg_result r = comp_discover_with_tools(dir, rel, tool_dir, &files, &n, &diag);
    st_project* proj = NULL;
    if (!r && n) {
        r = st_project_load(project_dir, NULL, &proj, &diag);
        bool need_g, need_ray;
        files_needs(files, n, &need_g, &need_ray);
        const char* genv = getenv("SGPU_GBUFFER");
        bool gb = genv && genv[0] == '1' ? true : genv && genv[0] == '0' ? false : need_g;
        /* players may or may not have ray queries: a tracing project ships both variants */
        for (int variant = 0; variant < (need_ray ? 2 : 1) && !r; variant++) {
            set_compile_opts(gb, variant == 1, VK_NULL_HANDLE, NULL, gb ? 5 : 2);
            r = compile_programs_async(NULL, tool_dir, cache_dir, proj, files, n, NULL, NULL, NULL, NULL, NULL, VK_NULL_HANDLE, &diag, NULL, false);
        }
        set_compile_opts(false, false, VK_NULL_HANDLE, NULL, 2);
        st_project_free(proj);
    }
    comp_files_free(files, n);
    if (diagnostics) *diagnostics = sg_str_take(&diag); else sg_str_free(&diag);
    return r;
}

/* ------------------------------------------------------------------ network replication ("replicate": ["components"])
 *
 * Section: 16-byte header (magic 'SGCO', type count, 0, 0), per type 16 bytes (stable type id, bytes, struct size, instance
 * count), then each type's instance buffer [0, count * struct_size) padded to 16. Instances are created from the same
 * scene on host and client, so a type whose count or struct size differs on the client is skipped. GPU copies only;
 * the header is written with vkCmdUpdateBuffer on the host and read from the (host-visible) upload buffer on the
 * client. */
#define COMP_SNAP_MAGIC 0x4F434753u
#define COMP_ALIGN16(x) (((x) + 15u) & ~15u)

static uint32_t comp_snapshot_size(sg_game* game, void* state)
{
    comp_state* st = state;
    (void)game;
    if (!st || !st->type_count) return 0;
    uint32_t size = 16 + 16 * st->type_count;
    for (uint32_t t = 0; t < st->type_count; t++) size += COMP_ALIGN16(st->types[t].count * st->types[t].f.struct_size);
    return size;
}

static void comp_snapshot_record(sg_game* game, void* state, VkCommandBuffer cmd, sg_buffer* dst, VkDeviceSize offset, uint32_t size)
{
    comp_state* st = state;
    (void)game;
    if (!st || size < comp_snapshot_size(game, state)) return;
    uint32_t header[4 + 4 * 64];
    uint32_t types = st->type_count < 64 ? st->type_count : 64;
    header[0] = COMP_SNAP_MAGIC; header[1] = types; header[2] = header[3] = 0;
    VkDeviceSize o = offset + 16 + 16 * (VkDeviceSize)types;
    for (uint32_t t = 0; t < types; t++) {
        comp_rt* rt = &st->types[t];
        /* a Local type ([Network( NetMode.Local )]: HUD, camera, effects) is never restored on a client: not sent */
        uint32_t bytes = rt->f.net_mode == COMP_NET_LOCAL ? 0u : rt->count * rt->f.struct_size;
        header[4 + 4 * t] = rt->f.type_id; header[5 + 4 * t] = bytes; header[6 + 4 * t] = rt->f.struct_size; header[7 + 4 * t] = rt->count;
        if (bytes && rt->buf.buffer) {
            VkBufferCopy c = { 0, o, bytes };
            vkCmdCopyBuffer(cmd, rt->buf.buffer, dst->buffer, 1, &c);
        }
        o += COMP_ALIGN16(bytes);
    }
    vkCmdUpdateBuffer(cmd, dst->buffer, offset, 16 + 16 * (VkDeviceSize)types, header);
    sg_cmd_barrier(cmd);
}

/* ---- owner prediction ([Owner] + [Predicted] fields): instead of a plain copy, the merge kernel keeps this machine's own
   values for predicted words of the instances its player owns (comp.h, shaders/engine/comp_merge.comp) */
typedef struct merge_push {
    uint64_t src, dst, meta;
    uint32_t count, words, owner_word, owner_signed;
    int32_t  local_slot;
    uint32_t mask_words, tol_count, pad;
} merge_push;
_Static_assert(sizeof(merge_push) == 56, "merge push constants (comp_merge.comp Push)");

static bool predicts(const comp_rt* rt)
{
    return rt->f.owner_word != UINT32_MAX && rt->f.predicted_words > 0 && rt->f.owner_word < rt->f.struct_size / 4;
}

static bool ensure_merge(comp_state* st, comp_rt* rt)
{
    if (!st->merge.pipeline) {
        sg_spirv spv = { (uint32_t*)sg_spv_comp_merge_comp, sizeof sg_spv_comp_merge_comp };
        if (traced_compute_pipeline_create(st->ctx, &spv, NULL, 0, sizeof(merge_push), VK_NULL_HANDLE, &st->merge, "components.Merge") != SG_OK) {
            sg_log(st->ctx, SG_LOG_ERROR, "components: owner prediction kernel: %s", sg_last_error());
            return false;
        }
    }
    if (!rt->predict_meta.buffer) {
        uint32_t words = rt->f.struct_size / 4, mask_words = (words + 31) / 32, tols = 0;
        for (uint32_t i = 0; i < rt->f.field_count; i++) if (rt->f.fields[i].predicted && rt->f.fields[i].tolerance > 0) tols++;
        if (sg_buffer_create(st->ctx, (VkDeviceSize)(mask_words + 4 * tols) * 4, 0, SG_MEM_UPLOAD, &rt->predict_meta) != SG_OK) return false;
        uint32_t* m = rt->predict_meta.mapped;
        /* records past the mask's capacity (big zero-initialised arrays) are never predicted */
        uint32_t known = (uint32_t)(sizeof rt->f.predict_mask / 4);
        memcpy(m, rt->f.predict_mask, (size_t)(mask_words < known ? mask_words : known) * 4);
        if (mask_words > known) memset(m + known, 0, (size_t)(mask_words - known) * 4);
        uint32_t at = mask_words;
        for (uint32_t i = 0; i < rt->f.field_count; i++) {
            const comp_field* f = &rt->f.fields[i];
            if (!f->predicted || f->tolerance <= 0) continue;
            m[at] = f->offset / 4;
            m[at + 1] = f->size / 4;
            memcpy(&m[at + 2], &f->tolerance, 4);
            m[at + 3] = 0;
            at += 4;
        }
    }
    return true;
}

/* ---- state sync interpolation ([Sync( SyncFlags.Interpolate )]): a client keeps the last two snapshots of a type with
   interpolated fields and, every frame before OnUpdate, blends those words of the instances it doesn't own
   (shaders/engine/comp_interp.comp) */
typedef struct interp_push {
    uint64_t prev, last, dst, meta;
    uint32_t count, words, owner_word, owner_signed;
    int32_t  local_slot;
    uint32_t mask_words;
    float    alpha;
    uint32_t pad;
} interp_push;
_Static_assert(sizeof(interp_push) == 64, "interp push constants (comp_interp.comp Push)");

static bool interpolates(const comp_rt* rt)
{
    for (uint32_t i = 0; i < rt->f.field_count; i++) {
        const comp_field* f = &rt->f.fields[i];
        if (f->interpolate && !f->local && !f->buffer && !f->shared && f->type->base == COMP_FLOAT) return true;
    }
    return false;
}

static void interp_keep(comp_state* st, comp_rt* rt, VkCommandBuffer cmd, sg_buffer* src, VkDeviceSize o, uint32_t bytes)
{
    VkDeviceSize need = (VkDeviceSize)bytes;
    if (rt->interp_last.buffer && rt->interp_last.size < need) {
        retire(st, &rt->interp_prev, NULL); retire(st, &rt->interp_last, NULL);
        rt->interp_have = 0;
    }
    if (!rt->interp_last.buffer) {
        if (sg_buffer_create(st->ctx, need, 0, SG_MEM_GPU, &rt->interp_prev) != SG_OK) return;
        if (sg_buffer_create(st->ctx, need, 0, SG_MEM_GPU, &rt->interp_last) != SG_OK) return;
        rt->interp_have = 0;
    }
    if (!rt->interp_meta.buffer) {
        uint32_t words = rt->f.struct_size / 4, mask_words = (words + 31) / 32;
        if (sg_buffer_create(st->ctx, (VkDeviceSize)mask_words * 4, 0, SG_MEM_UPLOAD, &rt->interp_meta) != SG_OK) return;
        uint32_t* m = rt->interp_meta.mapped;
        memset(m, 0, (size_t)mask_words * 4);
        for (uint32_t i = 0; i < rt->f.field_count; i++) {
            const comp_field* f = &rt->f.fields[i];
            if (!f->interpolate || f->local || f->buffer || f->shared || f->type->base != COMP_FLOAT) continue;
            uint32_t elems = f->array_len ? f->array_len : 1;
            for (uint32_t e = 0; e < elems; e++)
                for (uint32_t c = 0; c < f->type->comps; c++) {
                    uint32_t w = (f->offset + e * f->stride + c * 4) / 4;
                    if (w < words) m[w / 32] |= 1u << (w % 32);
                }
        }
    }
    sg_cmd_barrier(cmd);
    if (rt->interp_have) { VkBufferCopy c = { 0, 0, need }; vkCmdCopyBuffer(cmd, rt->interp_last.buffer, rt->interp_prev.buffer, 1, &c); sg_cmd_barrier(cmd); }
    VkBufferCopy c = { o, 0, need };
    vkCmdCopyBuffer(cmd, src->buffer, rt->interp_last.buffer, 1, &c);
    double now = sg_time_seconds();
    if (rt->interp_have) {
        double dt = now - rt->interp_t;
        if (dt > 0.001 && dt < 1.0) rt->interp_dt = rt->interp_dt > 0 ? rt->interp_dt * 0.8 + dt * 0.2 : dt;
    }
    rt->interp_t = now;
    if (rt->interp_have < 2) rt->interp_have++;
}

static void interp_frame(sg_game* game, comp_state* st, VkCommandBuffer cmd)
{
    bool any = false;
    for (uint32_t t = 0; t < st->type_count && !any; t++) any = st->types[t].interp_have > 0;
    if (!any) return;
    sg_game_stats stats = { .size = sizeof stats };
    sg_game_get_stats(game, &stats);
    if (stats.net_role != 2) return;   /* the host (and offline) simulate everything themselves */
    if (!st->interp.pipeline) {
        sg_spirv spv = { (uint32_t*)sg_spv_comp_interp_comp, sizeof sg_spv_comp_interp_comp };
        if (traced_compute_pipeline_create(st->ctx, &spv, NULL, 0, sizeof(interp_push), VK_NULL_HANDLE, &st->interp, "components.Interpolate") != SG_OK) {
            sg_log(st->ctx, SG_LOG_ERROR, "components: interpolation kernel: %s", sg_last_error());
            for (uint32_t t = 0; t < st->type_count; t++) st->types[t].interp_have = 0;
            return;
        }
    }
    double now = sg_time_seconds();
    bool barrier = false;
    for (uint32_t t = 0; t < st->type_count; t++) {
        comp_rt* rt = &st->types[t];
        if (!rt->interp_have || !rt->buf.buffer || !rt->interp_meta.buffer || (VkDeviceSize)rt->count * rt->f.struct_size > rt->interp_last.size) continue;
        double dt = rt->interp_dt > 0 ? rt->interp_dt : 0.05;
        uint32_t words = rt->f.struct_size / 4;
        interp_push p = {
            .prev = rt->interp_have > 1 ? rt->interp_prev.address : rt->interp_last.address, .last = rt->interp_last.address,
            .dst = rt->buf.address, .meta = rt->interp_meta.address, .count = rt->count, .words = words,
            .owner_word = rt->f.owner_word, .owner_signed = rt->f.owner_signed ? 1u : 0u,
            .local_slot = (int32_t)sg_game_local_slot(game), .mask_words = (words + 31) / 32,
            .alpha = (float)((now - rt->interp_t) / dt),
        };
        if (!barrier) { sg_cmd_barrier(cmd); barrier = true; }
        sg_cmd_dispatch(cmd, &st->interp, NULL, 0, &p, sizeof p, (rt->count + 63) / 64, 1, 1);
    }
    if (barrier) sg_cmd_barrier(cmd);
}

static void comp_restore_record(sg_game* game, void* state, VkCommandBuffer cmd, sg_buffer* src, VkDeviceSize offset, uint32_t size)
{
    comp_state* st = state;
    if (!st || !src->mapped || size < 16) return;
    const uint32_t* h = (const uint32_t*)((const uint8_t*)src->mapped + offset);
    if (h[0] != COMP_SNAP_MAGIC || 16 + 16 * (uint64_t)h[1] > size) return;
    VkDeviceSize o = offset + 16 + 16 * (VkDeviceSize)h[1];
    for (uint32_t k = 0; k < h[1]; k++) {
        const uint32_t* e = h + 4 + 4 * k;
        uint32_t t = 0, bytes = e[1];
        if (o + bytes > offset + size) break;
        while (t < st->type_count && st->types[t].f.type_id != e[0]) t++;   /* by stable type id (comp.h) */
        if (t < st->type_count && st->types[t].f.net_mode != COMP_NET_LOCAL /* never replicated */ && st->types[t].f.struct_size == e[2] && st->types[t].count == e[3] && bytes && st->types[t].buf.buffer) {
            comp_rt* rt = &st->types[t];
            if (predicts(rt) && ensure_merge(st, rt)) {
                uint32_t words = rt->f.struct_size / 4, tols = 0;
                for (uint32_t i = 0; i < rt->f.field_count; i++) if (rt->f.fields[i].predicted && rt->f.fields[i].tolerance > 0) tols++;
                merge_push p = {
                    .src = src->address + o, .dst = rt->buf.address, .meta = rt->predict_meta.address,
                    .count = rt->count, .words = words, .owner_word = rt->f.owner_word, .owner_signed = rt->f.owner_signed ? 1u : 0u,
                    .local_slot = (int32_t)sg_game_local_slot(game), .mask_words = (words + 31) / 32, .tol_count = tols,
                };
                sg_cmd_barrier(cmd);
                sg_cmd_dispatch(cmd, &st->merge, NULL, 0, &p, sizeof p, (rt->count + 63) / 64, 1, 1);
            } else {
                VkBufferCopy c = { o, 0, bytes };
                vkCmdCopyBuffer(cmd, src->buffer, rt->buf.buffer, 1, &c);
            }
            if (interpolates(rt)) interp_keep(st, rt, cmd, src, o, bytes);
        }
        o += COMP_ALIGN16(bytes);
    }
    sg_cmd_barrier(cmd);
}

/* ------------------------------------------------------------------ rollback (module.h rollback_*, src/net/rollback_module.c)
 *
 * The section, GPU copies only, laid out by each rolled-back type's capacity (a power of two >= its instance count that
 * only grows), so spawning instances doesn't change the layout and the saved ticks survive:
 *   hashed: per type either its records (cap * struct_size; the slots past the instance count zeroed) or, for a type
 *           with a [NetHash] field, only that word of every instance (cap * 4: the game's own hash stands for the type)
 *   saved:  the full records of the [NetHash] types, then per type its [Local] records (unless //@ net keeplocal) and
 *           message heads, then both inboxes when a rolled-back type receives messages
 * Types marked //@ net sync or local are left alone. The inbox parity and each type's instance count of a saved tick
 * are CPU state, kept per ring address. A tick restored with fewer instances than now leaves the newer ones as they are
 * (spawns aren't undone: rollback games spawn from pools; said once). */
static bool comp_rolls_back(const comp_rt* rt) { return rt->f.net_mode == COMP_NET_DEFAULT || rt->f.net_mode == COMP_NET_ROLLBACK; }


/* the message inboxes are rollback state only when a rolled-back type receives messages (presentation-only traffic
   between local types isn't saved: it would cost two inboxes a tick for nothing) */
static bool comp_rb_inboxes(const comp_state* st)
{
    if (!st->msg_on) return false;
    for (uint32_t t = 0; t < st->type_count; t++)
        if (comp_rolls_back(&st->types[t]) && st->types[t].f.message_count && st->types[t].count) return true;
    return false;
}

static uint32_t comp_rb_cap(comp_rt* rt)
{
    uint32_t c = rt->rb_cap ? rt->rb_cap : 1;
    while (c < rt->count) c *= 2;
    rt->rb_cap = c;
    return c;
}

static bool comp_rb_hashes_word(const comp_rt* rt) { return rt->f.hash_word != UINT32_MAX && rt->f.hash_word < rt->f.struct_size / 4; }

/* where each part of type t lives in the section (offsets from its start) */
typedef struct comp_rb_where { VkDeviceSize hashed, records, local, heads; } comp_rb_where;

static VkDeviceSize comp_rb_layout(comp_state* st, comp_rb_where* w, uint32_t* hashed_out)
{
    VkDeviceSize o = 0;
    for (uint32_t t = 0; t < st->type_count; t++) {
        comp_rt* rt = &st->types[t];
        if (w) memset(&w[t], 0xFF, sizeof w[t]);
        if (!comp_rolls_back(rt) || !rt->buf.buffer) continue;
        uint32_t cap = comp_rb_cap(rt);
        if (w) w[t].hashed = o;
        if (comp_rb_hashes_word(rt)) o += COMP_ALIGN16(cap * 4u);
        else { if (w) w[t].records = o; o += COMP_ALIGN16(cap * rt->f.struct_size); }
    }
    if (hashed_out) *hashed_out = (uint32_t)o;
    for (uint32_t t = 0; t < st->type_count; t++) {
        comp_rt* rt = &st->types[t];
        if (!comp_rolls_back(rt) || !rt->buf.buffer) continue;
        uint32_t cap = rt->rb_cap;
        if (comp_rb_hashes_word(rt)) { if (w) w[t].records = o; o += COMP_ALIGN16(cap * rt->f.struct_size); }
        if (!rt->f.net_keep_local && rt->f.local_size && rt->lbuf.buffer) { if (w) w[t].local = o; o += COMP_ALIGN16(cap * rt->f.local_size); }
        if (rt->heads.buffer) { if (w) w[t].heads = o; o += COMP_ALIGN16(cap * 4u); }
    }
    if (comp_rb_inboxes(st)) for (int i = 0; i < 2; i++) if (st->inbox[i].buffer) o += COMP_ALIGN16((uint32_t)st->inbox[i].size);
    return o;
}

static uint32_t comp_rollback_size(sg_game* game, void* state, uint32_t* hashed)
{
    comp_state* st = state;
    (void)game;
    if (!st || !st->type_count) return 0;
    VkDeviceSize n = comp_rb_layout(st, NULL, hashed);
    return n > UINT32_MAX ? 0 : (uint32_t)n;
}

static comp_rb_parity* comp_rb_slot(comp_state* st, VkDeviceAddress key, bool add)
{
    for (uint32_t k = 0; k < st->rb_parity_n; k++) if (st->rb_parity[k].key == key) return &st->rb_parity[k];
    if (!add) return NULL;
    if (st->rb_parity_n == st->rb_parity_cap) {
        uint32_t cap = st->rb_parity_cap ? st->rb_parity_cap * 2 : 16;
        comp_rb_parity* p = realloc(st->rb_parity, sizeof *p * cap);
        if (!p) return NULL;
        st->rb_parity = p;
        st->rb_parity_cap = cap;
    }
    comp_rb_parity* e = &st->rb_parity[st->rb_parity_n++];
    memset(e, 0, sizeof *e);
    e->key = key;
    return e;
}

static void comp_rb_copy(VkCommandBuffer cmd, sg_buffer* a, VkDeviceSize ao, sg_buffer* b, VkDeviceSize bo, VkDeviceSize n)
{
    if (!n || !a->buffer || !b->buffer || ao + n > a->size || bo + n > b->size) return;
    VkBufferCopy c = { ao, bo, n };
    vkCmdCopyBuffer(cmd, a->buffer, b->buffer, 1, &c);
}

static void comp_rollback_copy(comp_state* st, VkCommandBuffer cmd, sg_buffer* buf, VkDeviceSize offset, uint32_t size, bool save)
{
    comp_rb_where* w = calloc(st->type_count ? st->type_count : 1, sizeof *w);
    if (!w) return;
    VkDeviceSize total = comp_rb_layout(st, w, NULL);
    if (total > size) { free(w); return; }
    comp_rb_parity* slot = comp_rb_slot(st, buf->address + offset, save);
    if (save && slot && slot->ncounts < st->type_count) {
        uint32_t* c = realloc(slot->counts, sizeof *c * st->type_count);
        if (!c) { free(w); return; }
        slot->counts = c;
        slot->ncounts = st->type_count;
    }
    static bool spawn_said;
    for (uint32_t t = 0; t < st->type_count; t++) {
        comp_rt* rt = &st->types[t];
        if (w[t].records == (VkDeviceSize)-1) continue;
        uint32_t cap = rt->rb_cap, n = rt->count;
        if (!save && slot && t < slot->ncounts && slot->counts[t] != rt->count) {
            if (slot->counts[t] < n) n = slot->counts[t];
            if (!spawn_said) {
                spawn_said = true;
                sg_log(st->ctx, SG_LOG_WARN, "components: %s has %u instances, %u at the restored tick: rollback doesn't undo spawns (spawn from a pool)",
                       rt->f.name, rt->count, slot->counts[t]);
            }
        }
        VkDeviceSize rec = (VkDeviceSize)n * rt->f.struct_size, o = offset + w[t].records;
        if (save) {
            comp_rb_copy(cmd, &rt->buf, 0, buf, o, rec);
            if ((VkDeviceSize)cap * rt->f.struct_size > rec) vkCmdFillBuffer(cmd, buf->buffer, o + rec, COMP_ALIGN16(cap * rt->f.struct_size) - rec, 0);
            if (comp_rb_hashes_word(rt)) {
                /* the [NetHash] word of every instance, gathered into the hashed part (one region per instance) */
                VkDeviceSize h = offset + w[t].hashed;
                vkCmdFillBuffer(cmd, buf->buffer, h, COMP_ALIGN16(cap * 4u), 0);
                if (n) {
                    sg_cmd_barrier(cmd);
                    VkBufferCopy* r = malloc(sizeof *r * n);
                    for (uint32_t i = 0; r && i < n; i++) r[i] = (VkBufferCopy){ (VkDeviceSize)i * rt->f.struct_size + rt->f.hash_word * 4u, h + (VkDeviceSize)i * 4, 4 };
                    if (r) vkCmdCopyBuffer(cmd, rt->buf.buffer, buf->buffer, n, r);
                    free(r);
                }
            }
            if (slot) slot->counts[t] = rt->count;
        } else {
            comp_rb_copy(cmd, buf, o, &rt->buf, 0, rec);
        }
        if (w[t].local != (VkDeviceSize)-1) {
            VkDeviceSize lb = (VkDeviceSize)n * rt->f.local_size;
            if (save) comp_rb_copy(cmd, &rt->lbuf, 0, buf, offset + w[t].local, lb); else comp_rb_copy(cmd, buf, offset + w[t].local, &rt->lbuf, 0, lb);
        }
        if (w[t].heads != (VkDeviceSize)-1) {
            VkDeviceSize hb = (VkDeviceSize)cap * 4 < rt->heads.size ? (VkDeviceSize)cap * 4 : rt->heads.size;
            if (save) comp_rb_copy(cmd, &rt->heads, 0, buf, offset + w[t].heads, hb); else comp_rb_copy(cmd, buf, offset + w[t].heads, &rt->heads, 0, hb);
        }
    }
    if (comp_rb_inboxes(st)) {
        VkDeviceSize o = offset + total;
        for (int i = 1; i >= 0; i--) if (st->inbox[i].buffer) o -= COMP_ALIGN16((uint32_t)st->inbox[i].size);
        if (!st->rb_copy.pipeline) {
            sg_spirv spv = { (uint32_t*)sg_spv_net_copy_comp, sizeof sg_spv_net_copy_comp };
            if (sg_compute_pipeline_create(st->ctx, &spv, "main", NULL, 0, 32, &st->rb_copy) != SG_OK)
                sg_log(st->ctx, SG_LOG_WARN, "components: rollback inbox copy: %s (whole inboxes are copied)", sg_last_error());
        }
        sg_cmd_barrier(cmd);
        for (int i = 0; i < 2; i++) {
            if (!st->inbox[i].buffer) continue;
            if (st->rb_copy.pipeline) {
                /* the header (word 0 = the record count) and the used records only; the link program rebuilds its lists
                   from the records every tick */
                struct { uint64_t src, dst; uint32_t head, stride, cap, pad; } p = {
                    save ? st->inbox[i].address : buf->address + o, save ? buf->address + o : st->inbox[i].address, 4, COMP_MSG_WORDS, COMP_MSG_CAPACITY, 0 };
                sg_cmd_dispatch(cmd, &st->rb_copy, NULL, 0, &p, sizeof p, (4 + COMP_MSG_CAPACITY * COMP_MSG_WORDS + 255) / 256, 1, 1);
            } else if (save) comp_rb_copy(cmd, &st->inbox[i], 0, buf, o, st->inbox[i].size);
            else comp_rb_copy(cmd, buf, o, &st->inbox[i], 0, st->inbox[i].size);
            o += COMP_ALIGN16((uint32_t)st->inbox[i].size);
        }
    }
    sg_cmd_barrier(cmd);
    if (save && slot) slot->write_box = st->write_box;
    else if (!save && slot) st->write_box = slot->write_box;
    /* CPU and mixed components run their ticks on the CPU (cpu_run, from pre_tick, re-simulated ticks included): their
       CPU-side records and transforms are part of the saved tick too */
    if (slot) {
        size_t need = 0;
        for (uint32_t t = 0; t < st->type_count; t++) {
            comp_rt* rt = &st->types[t];
            if (!rt->f.cpu || !rt->cpu_img || !comp_rolls_back(rt)) continue;
            need += 8 + (size_t)rt->cpu_count * rt->f.struct_size + (rt->cpu_xf && rt->cpu_xf_count == rt->cpu_count ? (size_t)rt->cpu_count * 40 : 0);
        }
        if (save) {
            if (need > slot->cpu_cap) { uint8_t* c = realloc(slot->cpu, need); if (c) { slot->cpu = c; slot->cpu_cap = need; } }
            size_t o = 0;
            for (uint32_t t = 0; t < st->type_count && slot->cpu && need <= slot->cpu_cap; t++) {
                comp_rt* rt = &st->types[t];
                if (!rt->f.cpu || !rt->cpu_img || !comp_rolls_back(rt)) continue;
                uint32_t xf = rt->cpu_xf && rt->cpu_xf_count == rt->cpu_count;
                memcpy(slot->cpu + o, &rt->cpu_count, 4); memcpy(slot->cpu + o + 4, &xf, 4); o += 8;
                memcpy(slot->cpu + o, rt->cpu_img, (size_t)rt->cpu_count * rt->f.struct_size); o += (size_t)rt->cpu_count * rt->f.struct_size;
                if (xf) { memcpy(slot->cpu + o, rt->cpu_xf, (size_t)rt->cpu_count * 40); o += (size_t)rt->cpu_count * 40; }
            }
            slot->cpu_len = need <= slot->cpu_cap ? need : 0;
        } else if (slot->cpu_len == need) {
            size_t o = 0;
            for (uint32_t t = 0; t < st->type_count; t++) {
                comp_rt* rt = &st->types[t];
                if (!rt->f.cpu || !rt->cpu_img || !comp_rolls_back(rt)) continue;
                uint32_t n, xf;
                memcpy(&n, slot->cpu + o, 4); memcpy(&xf, slot->cpu + o + 4, 4); o += 8;
                if (n != rt->cpu_count) break;   /* instances came or went since: the CPU side keeps its present */
                memcpy(rt->cpu_img, slot->cpu + o, (size_t)n * rt->f.struct_size); o += (size_t)n * rt->f.struct_size;
                if (xf && rt->cpu_xf && rt->cpu_xf_count == n) { memcpy(rt->cpu_xf, slot->cpu + o, (size_t)n * 40); o += (size_t)n * 40; }
                else if (xf) o += (size_t)n * 40;
            }
        }
    }
    free(w);
}

static void comp_rollback_save(sg_game* game, void* state, VkCommandBuffer cmd, sg_buffer* dst, VkDeviceSize offset, uint32_t size)
{
    (void)game;
    if (state) comp_rollback_copy(state, cmd, dst, offset, size, true);
}

static void comp_rollback_load(sg_game* game, void* state, VkCommandBuffer cmd, sg_buffer* src, VkDeviceSize offset, uint32_t size)
{
    (void)game;
    if (state) comp_rollback_copy(state, cmd, src, offset, size, false);
}

/* Desync diagnosis (rollback_module.c, CPU): the first word that differs between this machine's saved tick and the
   host's saved tick of the same tick (both comp_rollback_save layouts: a rollback correction carries the host's ring
   slot), named "Type#instance (entity E).Field[i] word W: here vs host". Returns 1 when one was found. */
int sg_components_rollback_diff(sg_game* game, const uint8_t* mine, const uint8_t* host, uint32_t size, char* out, size_t cap);
int sg_components_rollback_diff(sg_game* game, const uint8_t* mine, const uint8_t* host, uint32_t size, char* out, size_t cap)
{
    comp_state* st = game ? sg_game_module_state(game, "components") : NULL;
    if (!st) return 0;
    comp_rb_where* w = calloc(st->type_count ? st->type_count : 1, sizeof *w);
    if (!w) return 0;
    comp_rb_layout(st, w, NULL);
    int found = 0;
    for (uint32_t t = 0; t < st->type_count && !found; t++) {
        comp_rt* rt = &st->types[t];
        if (w[t].records == (VkDeviceSize)-1 || w[t].records + (VkDeviceSize)rt->count * rt->f.struct_size > size) continue;
        const uint32_t* a = (const uint32_t*)(mine + w[t].records);
        const uint32_t* b = (const uint32_t*)(host + w[t].records);
        uint32_t words = rt->f.struct_size / 4;
        for (uint32_t i = 0; i < rt->count && !found; i++)
            for (uint32_t j = 0; j < words; j++) {
                uint32_t x = a[i * words + j], y = b[i * words + j];
                if (x == y) continue;
                const comp_field* f = NULL;
                for (uint32_t q = 0; q < rt->f.field_count; q++) {
                    const comp_field* c = &rt->f.fields[q];
                    if (c->local || c->buffer || c->shared) continue;
                    uint32_t span = c->size ? c->size : 4;
                    if (j * 4 >= c->offset && j * 4 < c->offset + span) { f = c; break; }
                }
                char idx[32] = "";
                if (f && f->array_len && f->stride) snprintf(idx, sizeof idx, "[%u]", (j * 4 - f->offset) / f->stride);
                float fx, fy;
                memcpy(&fx, &x, 4); memcpy(&fy, &y, 4);
                snprintf(out, cap, "%s#%u (entity %u).%s%s word %u: %d / %g here, %d / %g on the host", rt->f.name, i, a[i * words],
                         f ? f->name : "?", idx, j, (int32_t)x, fx, (int32_t)y, fy);
                found = 1;
                break;
            }
    }
    free(w);
    return found;
}

static const sg_module components_module = {
    .name = "components", .order = 25,
    .layout = comp_layout, .precompile = comp_precompile, .glsl_dir = comp_glsl_dir,
    .snapshot_size = comp_snapshot_size, .snapshot_record = comp_snapshot_record, .restore_record = comp_restore_record,
    .rollback_size = comp_rollback_size, .rollback_save = comp_rollback_save, .rollback_load = comp_rollback_load,
    .create = comp_create, .destroy = comp_destroy, .reset = comp_reset, .bind = comp_bind,
    .update = comp_update, .begin_frame = comp_begin_frame, .pre_tick = comp_pre_tick, .pre_frame = comp_pre_frame, .tick = comp_tick,
    .frame = comp_frame, .net_outgoing = comp_net_outgoing, .net_incoming = comp_net_incoming,
    .file_changed = comp_file_changed,
};
SG_MODULE_REGISTER(components_module)

/* ------------------------------------------------------------------ accessors (net replication, tests) */

/* The components folder of the running game (the project's Code/, or the editor's), NULL without components. */
/* ------------------------------------------------------------------ networked input (docs/multiplayer.md)
 * The project's [NetInput] struct lives on gsc's synthetic CPU type SgNetCapture ("//@ netinput"): rollback calls
 * sg_components_net_capture once per new tick for the local seat; it runs Capture() on this machine's input (keys
 * with the touch controls' virtual keys, touches, mouse) and returns the packed words. */
static const comp_file* net_capture_type(comp_state* st)
{
    for (uint32_t t = 0; st && t < st->type_count; t++)
        if (st->types[t].f.net_input && st->types[t].f.cpu) return &st->types[t].f;
    return NULL;
}

uint32_t sg_components_net_input_words(sg_game* game)
{
    comp_state* st = game ? sg_game_module_state(game, "components") : NULL;
    const comp_file* f = net_capture_type(st);
    return f ? f->net_input_words : 0;
}

void sg_ui_net_pending(sg_game* game, uint32_t out[8]);   /* src/ui/ui_module.c */

uint32_t sg_components_net_capture(sg_game* game, int32_t seat, uint32_t* words, uint32_t max_words)
{
    comp_state* st = game ? sg_game_module_state(game, "components") : NULL;
    const comp_file* f = net_capture_type(st);
    if (!f || !words || !max_words) return 0;
    comp_cpu_lib* lib = cpu_library(st);
    if (!lib) return 0;
    uint8_t keys[768];
    comp_cpu_frame frame;
    memset(&frame, 0, sizeof frame);
    float delta2[2] = { 0 };
    uint32_t buttons = 0;
    sg_game_get_local_input(game, keys, frame.mouse, delta2, &buttons);
    frame.tick_delta = frame.delta = (float)sg_game_tick_delta(game);
    frame.frame_delta = frame.tick_delta;
    frame.tick = (int32_t)sg_game_tick_index(game);
    frame.is_tick = 1;
    frame.time = (float)((double)frame.tick * sg_game_tick_delta(game));
    frame.player = (int32_t)sg_game_local_slot(game) + seat;
    frame.keys = keys;
    frame.mouse_delta[0] = delta2[0];
    frame.mouse_delta[1] = -delta2[1];
    frame.log = cpu_log;
    float touch[SG_TOUCH_TEXELS * 4];
    sg_touch_block(game, 1, touch);
    frame.touch = touch;
    frame.host = game;
    frame.keyboard = cpu_keyboard;
    uint32_t pending[8];
    sg_ui_net_pending(game, pending);
    uint32_t n = f->net_input_words < max_words ? f->net_input_words : max_words;
    uint32_t got = comp_cpu_net_capture(lib, f, &frame, pending, words, n);
    return got ? n : 0;
}

/* State sync interest management (net_module.c builds each client's snapshot): per type, the word of its relevancy
   mask (gsc's SgNetRelevant: bit s = client s gets the instance) and the word ranges of [Sync( Rate = n )] fields. */
uint32_t sg_components_net_filter(sg_game* game, sg_net_type_filter* out, uint32_t max)
{
    comp_state* st = game ? sg_game_module_state(game, "components") : NULL;
    uint32_t n = 0;
    for (uint32_t t = 0; st && t < st->type_count && n < max; t++) {
        const comp_file* f = &st->types[t].f;
        sg_net_type_filter x;
        memset(&x, 0, sizeof x);
        x.type_id = f->type_id;
        x.struct_size = f->struct_size;
        x.relevant_word = UINT32_MAX;
        for (uint32_t i = 0; i < f->field_count; i++) {
            const comp_field* fl = &f->fields[i];
            if (fl->local || fl->buffer || fl->shared) continue;
            if (strcmp(fl->name, "SgNetRelevant") == 0) x.relevant_word = fl->offset / 4;
            if (fl->reliable && x.always_count < SG_NET_FILTER_RANGES) {
                x.always[x.always_count].word = fl->offset / 4;
                x.always[x.always_count].words = (fl->size + 3) / 4;
                x.always_count++;
            }
            float rate = fl->sync_rate > 0 ? fl->sync_rate : 0;
            if (rate > 0 && x.range_count < SG_NET_FILTER_RANGES) {
                x.ranges[x.range_count].word = fl->offset / 4;
                x.ranges[x.range_count].words = (fl->size + 3) / 4;
                x.ranges[x.range_count].rate = rate;
                x.range_count++;
            }
        }
        if (f->net_rate > 0 && x.range_count < SG_NET_FILTER_RANGES) {   /* [Network( Rate = n )]: the whole record */
            x.ranges[x.range_count].word = COMP_HEADER_BYTES / 4;
            x.ranges[x.range_count].words = f->struct_size / 4 - COMP_HEADER_BYTES / 4;
            x.ranges[x.range_count].rate = f->net_rate;
            x.range_count++;
        }
        if (x.relevant_word != UINT32_MAX || x.range_count) out[n++] = x;
    }
    return n;
}

const char* sg_components_dir(sg_game* game)
{
    comp_state* st = game ? sg_game_module_state(game, "components") : NULL;
    return st ? st->dir : NULL;
}

bool sg_components_textures(sg_game* game, VkDescriptorSetLayout* layout, VkDescriptorSet* set)
{
    comp_state* st = game ? sg_game_module_state(game, "components") : NULL;
    if (!st || !st->tex_set || !st->tex_layout) return false;
    if (layout) *layout = st->tex_layout;
    if (set) *set = st->tex_set;
    return true;
}

/* ---- OnParticle hooks: src/particles calls these in its simulation (a scene render hook: outside rendering) */
bool sg_components_has_particle_hooks(sg_game* game)
{
    comp_state* st = game ? sg_game_module_state(game, "components") : NULL;
    for (uint32_t t = 0; st && t < st->type_count; t++)
        if (st->types[t].f.has_particle && st->types[t].rpipe[6].pipeline && st->types[t].count) return true;
    return false;
}

void sg_components_particle_hooks(sg_game* game, VkCommandBuffer cmd, uint32_t width, uint32_t height, const void* push, uint32_t groups)
{
    comp_state* st = game ? sg_game_module_state(game, "components") : NULL;
    if (!st || !groups || !sg_components_has_particle_hooks(game)) return;
    /* the game's binds (the scene, physics, particles...) as render programs get them; no frame constants needed */
    sg_scene_hook_info info = { .width = width ? width : 1, .height = height ? height : 1 };
    if (!st->render_ubo.buffer && sg_buffer_create(st->ctx, 256, VK_BUFFER_USAGE_UNIFORM_BUFFER_BIT, SG_MEM_GPU, &st->render_ubo)) return;
    sg_bind binds[SG_BINDING_MAX + 4];
    uint32_t nb = sg_game_external_binds(game, cmd, &st->render_ubo, info.width, info.height, binds);
    if (!nb) return;
    sg_cmd_barrier(cmd);
    for (uint32_t k = 0; k < st->type_count; k++) {
        comp_rt* rt = &st->types[st->order[k]];
        if (!rt->f.has_particle || !rt->rpipe[6].pipeline || !rt->count) continue;
        sg_cmd_bind(cmd, &rt->rpipe[6], binds, nb, push, COMP_PARTICLE_PUSH_BYTES);
        bind_textures(st, cmd, VK_PIPELINE_BIND_POINT_COMPUTE, &rt->rpipe[6]);
        vkCmdDispatch(cmd, groups, 1, 1);
        sg_cmd_barrier(cmd);
    }
}

uint32_t sg_components_buffers(sg_game* game, sg_buffer** out, uint32_t* bytes, uint32_t max)
{
    comp_state* st = sg_game_module_state(game, "components");
    if (!st) return 0;
    uint32_t n = 0;
    for (uint32_t t = 0; t < st->type_count && n < max; t++) {
        if (!st->types[t].count) continue;
        out[n] = &st->types[t].buf;
        if (bytes) bytes[n] = st->types[t].count * st->types[t].f.struct_size;
        n++;
    }
    return n;
}

/* Reads instance values back as JSON: [{ "type", "entity", "enabled", "started", <fields> }...]. Blocking. */
static char* dump_json(sg_game* game, const char* only, bool buffers);
char* sg_components_dump_json(sg_game* game) { return dump_json(game, NULL, true); }

SG_API sg_result sg_game_component_json(sg_game* game, const char* type, char** out_json)
{
    if (!game || !type || !out_json) return sg_fail(SG_ERROR_INVALID_ARG, "sg_game_component_json: null argument");
    *out_json = dump_json(game, type, false);
    return *out_json ? SG_OK : sg_fail(SG_ERROR, "no components");
}

/* only: one type's instances (NULL: every type's, and the message counters); buffers: with [Buffer] fields */
static char* dump_json(sg_game* game, const char* only, bool buffers)
{
    comp_state* st = sg_game_module_state(game, "components");
    cJSON* arr = cJSON_CreateArray();
    for (uint32_t t = 0; st && t < st->type_count; t++) {
        comp_rt* rt = &st->types[t];
        if (!rt->count) continue;
        if (only && strcmp(rt->f.name, only) != 0) continue;
        uint8_t* data = malloc((size_t)rt->count * rt->f.struct_size);
        if (!data || sg_immediate_download(st->ctx, &rt->buf, 0, data, (VkDeviceSize)rt->count * rt->f.struct_size) != SG_OK) {
            /* (never without a word: a dump that lacks a component looks like a game that lacks it) */
            sg_log(st->ctx, SG_LOG_ERROR, "components: %s can't be read, it is left out: %s", rt->f.name, data ? sg_last_error() : "out of memory");
            free(data);
            continue;
        }
        uint8_t* ldata = NULL;
        if (rt->f.local_size && rt->lbuf.buffer) {
            ldata = malloc((size_t)rt->count * rt->f.local_size);
            if (ldata && sg_immediate_download(st->ctx, &rt->lbuf, 0, ldata, (VkDeviceSize)rt->count * rt->f.local_size) != SG_OK) { free(ldata); ldata = NULL; }
        }
        for (uint32_t i = 0; i < rt->count; i++) {
            const uint8_t* d = data + (size_t)i * rt->f.struct_size;
            const uint8_t* ld = ldata ? ldata + (size_t)i * rt->f.local_size : NULL;
            uint32_t hdr[4];
            memcpy(hdr, d, 16);
            cJSON* o = cJSON_CreateObject();
            cJSON_AddStringToObject(o, "type", rt->f.name);
            cJSON_AddNumberToObject(o, "entity", hdr[0]);
            cJSON_AddBoolToObject(o, "alive", (hdr[2] & COMP_FLAG_ALIVE) != 0);
            cJSON_AddBoolToObject(o, "enabled", (hdr[2] & COMP_FLAG_ENABLED) != 0);
            cJSON_AddBoolToObject(o, "started", (hdr[2] & COMP_FLAG_STARTED) != 0);
            for (uint32_t k = 0; k < rt->f.field_count; k++) {
                const comp_field* fl = &rt->f.fields[k];
                if (fl->shared) continue;
                if (fl->buffer) {
                    /* [Buffer] fields: up to the first 65536 elements, read from the GPU block */
                    if (!buffers || !rt->bbuf.buffer || i >= rt->bcap) continue;
                    /* the animation library's own scratch, kept state and debug record (comp_parse.c appends them to a
                       type with Animate): ~110 KB an instance, internal; sg_game_anim_debug_* reads the record */
                    if (rt->f.has_anim && strncmp(fl->name, "sgAnim", 6) == 0) continue;
                    comp_field part = *fl;
                    if (part.array_len > 65536) { part.array_len = 65536; cJSON_AddTrueToObject(o, "#truncated"); }
                    part.offset = 0;
                    part.def_count = part.type->comps * part.array_len;
                    VkDeviceSize bytes = (VkDeviceSize)part.stride * part.array_len;
                    uint8_t* tmp = malloc((size_t)bytes);
                    if (tmp && sg_immediate_download(st->ctx, &rt->bbuf, (VkDeviceSize)i * rt->f.buffer_size + fl->offset, tmp, bytes) == SG_OK)
                        cJSON_AddItemToObject(o, fl->name, comp_read_value(&part, tmp));
                    free(tmp);
                    continue;
                }
                if (fl->type->texture) {
                    uint32_t slot;
                    memcpy(&slot, d + fl->offset, 4);
                    cJSON_AddStringToObject(o, fl->name, texture_slot_path(st, slot));
                } else if (fl->local) {
                    if (ld) cJSON_AddItemToObject(o, fl->name, comp_read_value(fl, ld));
                } else cJSON_AddItemToObject(o, fl->name, comp_read_value(fl, d));
            }
            cJSON_AddItemToArray(arr, o);
        }
        free(data);
        free(ldata);
    }
    if (st && !only && st->msg_on && st->inbox[0].buffer) {
        /* message counters ride along as a pseudo instance (tests): inbox fill and lost counts */
        uint32_t h[2][4];
        if (sg_immediate_download(st->ctx, &st->inbox[0], 0, h[0], 16) == SG_OK && sg_immediate_download(st->ctx, &st->inbox[1], 0, h[1], 16) == SG_OK) {
            cJSON* o = cJSON_CreateObject();
            cJSON_AddStringToObject(o, "type", "#messages");
            cJSON_AddNumberToObject(o, "dropped", h[0][1] + h[1][1]);
            cJSON_AddNumberToObject(o, "lost", h[0][2] + h[1][2]);
            cJSON_AddNumberToObject(o, "pending", h[st->write_box][0]);
            cJSON_AddItemToArray(arr, o);
        }
    }
    char* s = cJSON_Print(arr);
    cJSON_Delete(arr);
    return s;
}

/* ------------------------------------------------------------------ sgpu.h: schema API */

/* ------------------------------------------------------------------ sgpu.h: live property edits while playing */

SG_API sg_result sg_game_set_editor_preview_types(sg_game* game, const char* types_csv)
{
    if (!game) return sg_fail(SG_ERROR_INVALID_ARG, "editor_preview_types: game is NULL");
    comp_state* st = sg_game_module_state(game, "components");
    if (!st) return sg_fail(SG_ERROR_INVALID_ARG, "the game has no GPU components");
    if (types_csv && strlen(types_csv) >= sizeof st->editor_preview)
        return sg_fail(SG_ERROR_INVALID_ARG, "editor preview type list is too long");
    snprintf(st->editor_preview, sizeof st->editor_preview, "%s", types_csv ? types_csv : "");
    return SG_OK;
}

SG_API sg_result sg_game_set_component_property(sg_game* game, uint32_t entity_id, const char* type, uint32_t ordinal,
                                                const char* field, const char* json_value)
{
    if (!game || !type || !field || !json_value) return sg_fail(SG_ERROR_INVALID_ARG, "set_component_property: null argument");
    comp_state* st = sg_game_module_state(game, "components");
    if (!st) return sg_fail(SG_ERROR_INVALID_ARG, "the game has no GPU components");
    int32_t t = type_index(st, type);
    if (t < 0) return sg_fail(SG_ERROR_INVALID_ARG, "no component type '%s'", type);
    comp_rt* rt = &st->types[t];
    const comp_field* fl = NULL;
    for (uint32_t k = 0; k < rt->f.field_count && !fl; k++) if (strcmp(rt->f.fields[k].name, field) == 0) fl = &rt->f.fields[k];
    if (!fl) return sg_fail(SG_ERROR_INVALID_ARG, "%s has no field '%s'", type, field);
    if (fl->local) return sg_fail(SG_ERROR_INVALID_ARG, "%s.%s is [Local] (per machine, not a property)", type, field);
    if (fl->buffer || fl->shared) return sg_fail(SG_ERROR_INVALID_ARG, "%s.%s is a [Buffer] / [Shared] field (GPU data, not a property)", type, field);
    uint32_t inst = UINT32_MAX, seen = 0;
    for (uint32_t i = 0; i < rt->count && rt->ents; i++)
        if (rt->ents[i] == entity_id && seen++ == ordinal) { inst = i; break; }
    cJSON* value = cJSON_Parse(json_value);
    if (!value) return sg_fail(SG_ERROR_INVALID_ARG, "set_component_property: invalid JSON value '%s'", json_value);
    sg_result r = SG_OK;
    if (inst != UINT32_MAX) {
        uint8_t* tmp = calloc(1, rt->f.struct_size);
        sg_str diag = { 0 };
        if (!tmp) r = sg_fail(SG_ERROR, "out of memory");
        else if (fl->type->texture) {
            uint32_t slot = texture_slot(st, fl, cJSON_IsString(value) ? value->valuestring : "", type, &diag);
            sched_note_slot(rt, fl, slot);
            if (diag.len) sg_log(st->ctx, SG_LOG_WARN, "components: %s", diag.data);
            memcpy(tmp + fl->offset, &slot, 4);
            r = sg_immediate_upload(st->ctx, &rt->buf, (VkDeviceSize)inst * rt->f.struct_size + fl->offset, tmp + fl->offset, 4);
        }
        else if (!comp_write_value(fl, value, tmp, &diag, type)) r = sg_fail(SG_ERROR_INVALID_ARG, "%s", diag.data ? diag.data : "value does not fit the field");
        else r = sg_immediate_upload(st->ctx, &rt->buf, (VkDeviceSize)inst * rt->f.struct_size + fl->offset, tmp + fl->offset, fl->size);
        sg_str_free(&diag);
        free(tmp);
    } else {
        r = sg_fail(SG_ERROR_INVALID_ARG, "entity %u has no %s #%u", entity_id, type, ordinal);
    }
    /* keep the scene document in sync, so scene round trips and rebuilds keep the value */
    sg_scene* scene = sg_scene_module_get(game);
    const sg_scene_entity* ent = scene ? sg_scene_find_entity(scene, entity_id) : NULL;
    if (r == SG_OK && ent && ent->json) {
        cJSON* comps = cJSON_GetObjectItemCaseSensitive((cJSON*)ent->json, "components");
        uint32_t n = 0;
        cJSON* c;
        cJSON_ArrayForEach(c, comps) {
            const cJSON* ty = cJSON_GetObjectItemCaseSensitive(c, "type");
            if (!cJSON_IsString(ty) || strcmp(ty->valuestring, type) != 0 || n++ != ordinal) continue;
            cJSON* copy = cJSON_Duplicate(value, 1);
            if (cJSON_GetObjectItemCaseSensitive(c, field)) cJSON_ReplaceItemInObjectCaseSensitive(c, field, copy);
            else cJSON_AddItemToObject(c, field, copy);
            break;
        }
    }
    cJSON_Delete(value);
    return r;
}

SG_API sg_result sg_game_initialize_component_value(sg_game* game, uint32_t entity_id, const char* type, uint32_t ordinal,
                                                    const char* field, const char* json_value)
{
    if (!game) return sg_fail(SG_ERROR_INVALID_ARG, "initialize_component_value: game is NULL");
    comp_state* st = sg_game_module_state(game, "components");
    if (!st) return sg_fail(SG_ERROR_INVALID_ARG, "the game has no GPU components");
    if (st->bootstrap_closed) return sg_fail(SG_ERROR_INVALID_ARG, "component initialization requires a game before its first frame");
    sg_result r = sg_game_set_component_property(game, entity_id, type, ordinal, field, json_value);
    /* comp_start already initialized these instance buffers and left OnStart pending. Keep their overrides
       through the redundant deferred startup reset; subsequent explicit resets still reinitialize normally. */
    if (r == SG_OK) sg_game_set_module_state(game, "components", st);
    return r;
}

SG_API sg_result sg_component_schema_json(const char* path, char** out_json)
{
    if (!path || !out_json) return sg_fail(SG_ERROR_INVALID_ARG, "sg_component_schema_json: null argument");
    *out_json = NULL;
    /* a GPU# file: {"components": [schema of each type it declares], "diagnostics", "ok", "isComponent"} */
    char* gs = comp_gsharp_schema_json(path);
    if (gs) { *out_json = gs; return SG_OK; }
    sg_str diag = { 0 };
    comp_file f;
    const char* base = path;
    for (const char* p = path; *p; p++) if (*p == '/' || *p == '\\') base = p + 1;
    sg_result r = comp_parse_file(path, base, &f, &diag);
    if (r == SG_ERROR_IO) { sg_str_free(&diag); return r; }
    cJSON* o = comp_schema(&f);
    cJSON_AddBoolToObject(o, "isComponent", f.is_component);
    cJSON_AddStringToObject(o, "diagnostics", diag.data ? diag.data : "");
    cJSON_AddBoolToObject(o, "ok", r == SG_OK);
    *out_json = cJSON_Print(o);
    cJSON_Delete(o);
    comp_file_free(&f);
    sg_str_free(&diag);
    return SG_OK;
}

SG_API sg_result sg_components_schema_json(const char* dir, char** out_json)
{
    if (!dir || !out_json) return sg_fail(SG_ERROR_INVALID_ARG, "sg_components_schema_json: null argument");
    *out_json = NULL;
    sg_str diag = { 0 };
    comp_file* files = NULL;
    uint32_t n = 0;
    sg_result r = comp_discover(dir, "", &files, &n, &diag);
    cJSON* root = cJSON_CreateObject();
    cJSON* arr = cJSON_AddArrayToObject(root, "components");
    for (uint32_t i = 0; i < n; i++) cJSON_AddItemToArray(arr, comp_schema(&files[i]));
    cJSON_AddStringToObject(root, "diagnostics", diag.data ? diag.data : "");
    cJSON_AddBoolToObject(root, "ok", r == SG_OK);
    *out_json = cJSON_Print(root);
    cJSON_Delete(root);
    comp_files_free(files, n);
    sg_str_free(&diag);
    return SG_OK;
}

/* ------------------------------------------------------------------ sgpu.h: components in editor scene games */

SG_API sg_result sg_game_set_components_dir(sg_game* game, const char* code_dir, const char* asset_dir)
{
    if (!game) return sg_fail(SG_ERROR_INVALID_ARG, "sg_game_set_components_dir: null game");
    comp_state* old = sg_game_module_state(game, "components");
    if (old) {
        if (code_dir && strcmp(old->dir, code_dir) == 0) {
            snprintf(old->asset_dir, sizeof old->asset_dir, "%s", asset_dir ? asset_dir : "");
            return SG_OK;
        }
        sg_game_set_module_state(game, "components", NULL);
        comp_destroy(game, old);
    }
    if (!code_dir || !code_dir[0]) return SG_OK;
    const st_project* proj = sg_game_st_project(game);
    if (!proj) return sg_fail(SG_ERROR, "sg_game_set_components_dir: the game has no program");
    if (!sg_dir_exists(code_dir)) return sg_fail(SG_ERROR_IO, "components folder '%s' not found", code_dir);
    comp_state* st = calloc(1, sizeof *st);
    if (!st) return sg_fail(SG_ERROR, "out of memory");
    st->game = game;
    st->ctx = sg_game_context(game);
    snprintf(st->dir, sizeof st->dir, "%s", code_dir);
    for (char* q = st->dir; *q; q++) if (*q == '\\') *q = '/';
    /* absolute file names: includes and diagnostics don't depend on the (virtual) project folder */
    snprintf(st->rel_prefix, sizeof st->rel_prefix, "%s/", st->dir);
    char parent[1024];
    sg_path_dir(st->dir, parent, sizeof parent);
    snprintf(st->root_dir, sizeof st->root_dir, "%s", parent);
    snprintf(st->asset_dir, sizeof st->asset_dir, "%s", asset_dir ? asset_dir : "");
    if (st->ctx->cache_dir[0]) snprintf(st->cache_dir, sizeof st->cache_dir, "%s", st->ctx->cache_dir);
    else sg_path_join(st->cache_dir, sizeof st->cache_dir, parent, ".sgpu/cache");
    void* state = NULL;
    sg_result r = comp_start(st, proj, &state);
    if (r) return r;
    sg_game_set_module_state(game, "components", state);
    return SG_OK;
}

/* ------------------------------------------------------------------ sgpu.h: Surface Up (editor camera) */

SG_API sg_result sg_game_query_up(sg_game* game, const float position3[3], uint32_t flags, float up3[3])
{
    if (!game || !position3 || !up3) return sg_fail(SG_ERROR_INVALID_ARG, "sg_game_query_up: null argument");
    comp_state* st = sg_game_module_state(game, "components");
    up3[0] = 0; up3[1] = 0; up3[2] = 1;
    if (!st || !up_types(st)) return SG_OK;   /* nothing declares an up: world Z */
    memcpy(st->up_pos, position3, 12);
    st->up_flags = (flags & SG_RENDER_UNROLLED) ? 1u : 0u;
    st->up_requested = true;
    /* the newest finished query */
    comp_up_slot* best = NULL;
    for (int i = 0; i < 4; i++) {
        comp_up_slot* slot = &st->up_slots[i];
        if (!slot->pending || !sg_timeline_reached(st->ctx, slot->value)) continue;
        if (!best || slot->value > best->value) best = slot;
    }
    if (best) {
        VkMappedMemoryRange range = { .sType = VK_STRUCTURE_TYPE_MAPPED_MEMORY_RANGE, .memory = best->buf.memory, .offset = 0, .size = VK_WHOLE_SIZE };
        vkInvalidateMappedMemoryRanges(st->ctx->device, 1, &range);
        const float* v = best->buf.mapped;
        double u[3] = { 0, 0, 0 }, w = 0;
        for (VkDeviceSize i = 0; i < best->buf.size / 16; i++) { u[0] += v[i * 4]; u[1] += v[i * 4 + 1]; u[2] += v[i * 4 + 2]; w += v[i * 4 + 3]; }
        if (w < 1) u[2] += 1 - w;   /* the unclaimed rest is world up */
        double l = sqrt(u[0] * u[0] + u[1] * u[1] + u[2] * u[2]);
        if (l > 1e-9) { st->up_result[0] = (float)(u[0] / l); st->up_result[1] = (float)(u[1] / l); st->up_result[2] = (float)(u[2] / l); }
        else { st->up_result[0] = 0; st->up_result[1] = 0; st->up_result[2] = 1; }
        st->up_valid = true;
        for (int i = 0; i < 4; i++) if (st->up_slots[i].pending && st->up_slots[i].value <= best->value) st->up_slots[i].pending = false;
    }
    if (!st->up_valid) return 1;
    memcpy(up3, st->up_result, 12);
    return SG_OK;
}

/* a host's loading notice: the first load's types still going live */
SG_API int32_t sg_game_components_loading(sg_game* game, uint32_t* live, uint32_t* total)
{
    comp_state* st = game ? sg_game_module_state(game, "components") : NULL;
    if (!st || !st->pending) return 0;
    if (live) *live = st->pending->live_count;
    if (total) *total = st->pending->count;
    return 1;
}

/* ------------------------------------------------------------------ animation as code: what the debugger reads
 *
 * Every Animate records its calls (shaders/components/sgpu_anim.glsl _saDbg: 8 words each) into the instance's
 * sgAnimDbg [Buffer] (GPU) or the scene's host record (CPU component). The calls below read one entity's record back
 * (a blocking readback of 2 KB for a GPU component) and say what it holds. sgpu.h documents the JSON. */

#define ANIM_DBG_WORDS 512u
#define ANIM_DBG_MAX ((ANIM_DBG_WORDS - 1u) / 8u)

/* the animating instance of an entity: its type and index (GPU), or cpu = true (scene_anim.c holds its record) */
static bool anim_find(comp_state* st, uint32_t entity_id, comp_rt** type, uint32_t* inst, bool* cpu)
{
    for (uint32_t t = 0; t < st->type_count; t++) {
        comp_rt* rt = &st->types[t];
        if (!rt->f.has_anim || !rt->ents) continue;
        for (uint32_t i = 0; i < rt->count; i++)
            if (rt->ents[i] == entity_id) { *type = rt; *inst = i; *cpu = rt->f.cpu && !rt->f.mixed; return true; }
    }
    return false;
}

static const comp_field* anim_field(const comp_file* f, const char* name)
{
    for (uint32_t k = 0; k < f->field_count; k++) if (strcmp(f->fields[k].name, name) == 0) return &f->fields[k];
    return NULL;
}

/* the record of the entity's last Animate; false: not animated by code (or nothing ran yet) */
static bool anim_debug_words(comp_state* st, sg_scene* scene, uint32_t entity_id, uint32_t* words, comp_rt** type, bool* cpu)
{
    uint32_t inst = 0;
    if (!scene || !anim_find(st, entity_id, type, &inst, cpu)) return false;
    if (*cpu) {
        const uint32_t* w = sg_scene_anim_cpu_debug(scene, entity_id, NULL, NULL);
        if (!w) return false;
        memcpy(words, w, ANIM_DBG_WORDS * 4);
        return true;
    }
    const comp_field* fl = anim_field(&(*type)->f, "sgAnimDbg");
    if (!fl || !(*type)->bbuf.buffer || inst >= (*type)->bcap) return false;
    return sg_immediate_download(st->ctx, &(*type)->bbuf, (VkDeviceSize)inst * (*type)->f.buffer_size + fl->offset, words, ANIM_DBG_WORDS * 4) == SG_OK;
}

static float word_float(uint32_t w) { float f; memcpy(&f, &w, 4); return f; }

static const char* anim_bone_name(const sg_scene_skeleton_info* sk, uint32_t j)
{
    return sk->names && j < sk->joint_count ? sk->names + (size_t)j * sk->name_stride : "";
}

/* "mask": the bone whose subtree a mask word (lo | hi << 16) covers, "all" for every bone */
static void anim_mask_json(cJSON* args, const sg_scene_skeleton_info* sk, uint32_t word, float inside)
{
    const char* name = "all";
    if (word != 0u && !((word & 0xFFFFu) == 0u && (word >> 16) == 0u)) {
        const uint32_t* j = sk->joints;   /* SgJointInfo: 32 words each; word 2 = span */
        for (uint32_t k = 0; k < sk->joint_count && j; k++) if (j[k * 32 + 2] == word) { name = anim_bone_name(sk, k); break; }
    }
    cJSON_AddStringToObject(args, "mask", name);
    cJSON_AddBoolToObject(args, "inverted", inside <= 0.0f);
}

SG_API sg_result sg_game_anim_debug_watch(sg_game* game, uint32_t entity_id, int on)
{
    (void)entity_id; (void)on;   /* recording is always on: nothing to switch (kept so a host can say what it watches) */
    return game ? SG_OK : sg_fail(SG_ERROR_INVALID_ARG, "anim_debug_watch: no game");
}

/* the JSON of sgpu.h's sg_game_anim_debug_json from a record (words: ANIM_DBG_WORDS of it); malloc'd, NULL: out of memory */
static char* anim_debug_text(sg_scene* scene, uint32_t entity_id, bool ok, const uint32_t* words, const char* type_name, bool cpu, const sg_scene_skeleton_info* skp)
{
    const sg_scene_skeleton_info sk = *skp;
    cJSON* root = cJSON_CreateObject();
    if (!root) return NULL;
    cJSON_AddBoolToObject(root, "animated", ok);
    if (ok) {
        uint32_t count = words[0];
        bool truncated = count >= ANIM_DBG_MAX;
        if (count > ANIM_DBG_MAX) count = ANIM_DBG_MAX;
        cJSON_AddNumberToObject(root, "entity", entity_id);
        cJSON_AddStringToObject(root, "component", type_name);
        cJSON_AddStringToObject(root, "backend", cpu ? "cpu" : "gpu");
        cJSON_AddNumberToObject(root, "joints", sk.joint_count);
        cJSON_AddBoolToObject(root, "truncated", truncated);
        cJSON* nodes = cJSON_AddArrayToObject(root, "nodes");
        cJSON* ik = cJSON_AddArrayToObject(root, "ik");
        static const char* const names[] = { "?", "Sample", "Blend", "Layer", "Add", "TwoBone", "LookAt", "Chain", "Inertial", "Rest", "Copy", "Mirror",
                                             "Spring", "Ragdoll", "Commit", "FootPlant", "LockRoot", "Current", "MakeAdditive", "Offset" };
        cJSON* node_of[ANIM_DBG_MAX];
        int slot_node[256];
        for (int i = 0; i < 256; i++) slot_node[i] = -1;
        int id = 0;
        cJSON* last_ik = NULL;
        float dt = 0;
        uint32_t overflow = 0;
        for (uint32_t k = 0; k < count; k++) {
            const uint32_t* w = words + 1 + k * 8;
            uint32_t op = w[0] & 0xFFu, dst = (w[0] >> 8) & 0xFFu, src = (w[0] >> 16) & 0xFFu, a = w[1];
            float weight = word_float(w[2]), t = word_float(w[3]);
            if (op == 20u) { overflow = a; continue; }   /* out of scratch poses (a = the type's Poses): a flag, not a call */
            if (op == 127u) {   /* the pole of the IK call before it */
                if (last_ik && w[7]) { float p[3] = { word_float(w[4]), word_float(w[5]), word_float(w[6]) }; cJSON_ReplaceItemInObject(last_ik, "pole", cJSON_CreateFloatArray(p, 3)); }
                continue;
            }
            cJSON* n = cJSON_CreateObject();
            cJSON* args = cJSON_CreateObject();
            if (!n || !args) { cJSON_Delete(n); cJSON_Delete(args); break; }
            node_of[id] = n;
            cJSON_AddNumberToObject(n, "id", id);
            cJSON_AddNumberToObject(n, "parent", -1);
            const char* name = op < sizeof names / sizeof names[0] ? names[op] : "?";
            if (op == 19u && src == 1u) name = "Rotate";
            cJSON_AddStringToObject(n, "op", name);
            cJSON_AddNullToObject(n, "label");
            cJSON_AddNumberToObject(n, "pose", dst);
            sg_scene_anim_clip ci;
            if (op == 1u && sg_scene_anim_clip_info(scene, a, &ci)) {
                bool loop = src != 0u;
                float period = (ci.flags & 4u) && ci.fps > 0 ? (float)ci.frame_count / ci.fps : ci.duration;
                float len = loop ? period : ci.duration;
                float in = len > 0 ? (loop ? t - floorf(t / len) * len : (t < 0 ? 0 : t > len ? len : t)) : 0;
                cJSON_AddStringToObject(n, "clip", ci.name);
                cJSON_AddNumberToObject(n, "time", t);
                cJSON_AddNumberToObject(n, "duration", len);
                cJSON_AddNumberToObject(n, "phase", len > 0 ? in / len : 0);
                cJSON_AddBoolToObject(args, "loop", loop);
                cJSON_AddNumberToObject(args, "clipId", a);
            } else {
                cJSON_AddNullToObject(n, "clip");
                if (op == 1u) cJSON_AddNumberToObject(n, "time", t);
            }
            cJSON_AddNumberToObject(n, "weight", 1);
            bool binary = op == 2u || op == 3u || op == 4u || op == 18u;
            bool source = op == 1u || op == 9u || op == 17u || op == 10u;
            /* the pose this call changed in place, and the one it read, become its children */
            if (!source && slot_node[dst] >= 0) {
                cJSON_ReplaceItemInObject(node_of[slot_node[dst]], "parent", cJSON_CreateNumber(id));
                cJSON_ReplaceItemInObject(node_of[slot_node[dst]], "weight", cJSON_CreateNumber(op == 2u ? 1.0 - weight : 1.0));
            }
            if (binary && src != dst && slot_node[src] >= 0) {
                cJSON* other = node_of[slot_node[src]];
                if (cJSON_GetObjectItem(other, "parent")->valuedouble < 0) {
                    cJSON_ReplaceItemInObject(other, "parent", cJSON_CreateNumber(id));
                    cJSON_ReplaceItemInObject(other, "weight", cJSON_CreateNumber(op == 18u ? 1.0 : weight));
                }
                cJSON_AddNumberToObject(args, "from", slot_node[src]);
            }
            if (op == 10u && slot_node[src] >= 0) cJSON_AddNumberToObject(args, "of", slot_node[src]);
            if (binary) cJSON_AddNumberToObject(args, "amount", weight);
            if (op == 3u || op == 4u || op == 13u) anim_mask_json(args, &sk, a, op == 3u ? t : 1.0f);
            if (op == 13u) { cJSON_AddBoolToObject(args, "active", src != 0u); cJSON_AddNumberToObject(args, "amount", weight); }
            if (op == 8u) {
                cJSON_AddNumberToObject(args, "key", (int32_t)a);
                cJSON_AddNumberToObject(args, "halfLife", weight);
                cJSON_AddBoolToObject(args, "switched", src != 0u);
                cJSON_AddNumberToObject(args, "offsetDegrees", t);
            }
            if (op == 5u || op == 6u || op == 7u || op == 15u || op == 12u || op == 19u) {
                cJSON_AddStringToObject(args, "bone", anim_bone_name(&sk, a));
                cJSON_AddNumberToObject(args, "boneIndex", a);
                cJSON_AddNumberToObject(args, "amount", weight);
                if (op == 5u) cJSON_AddNumberToObject(args, "distance", t);
                if (op == 6u) { cJSON_AddNumberToObject(args, "degrees", t); cJSON_AddNumberToObject(args, "chain", src); }
                if (op == 7u) { cJSON_AddNumberToObject(args, "error", t); cJSON_AddNumberToObject(args, "length", src); }
                if (op == 15u) cJSON_AddNumberToObject(args, "lift", t);
                if (op == 12u) cJSON_AddNumberToObject(args, "stretch", t);
            }
            if ((op == 5u || op == 6u || op == 7u || op == 15u) && w[7]) {
                cJSON* e = cJSON_CreateObject();
                float p[3] = { word_float(w[4]), word_float(w[5]), word_float(w[6]) };
                cJSON_AddNumberToObject(e, "bone", a);
                cJSON_AddStringToObject(e, "op", name);
                cJSON_AddNumberToObject(e, "node", id);
                cJSON_AddItemToObject(e, "target", cJSON_CreateFloatArray(p, 3));
                cJSON_AddNullToObject(e, "pole");
                cJSON_AddNumberToObject(e, "weight", weight);
                cJSON_AddItemToArray(ik, e);
                last_ik = e;
            }
            if (op == 14u) dt = t;
            cJSON_AddItemToObject(n, "args", args);
            cJSON_AddItemToArray(nodes, n);
            slot_node[dst] = id;
            id++;
        }
        cJSON_AddNumberToObject(root, "dt", dt);
        /* the Animate asked for more scratch poses than the type has: the number it has (raise [Animation( Poses = n )]) */
        if (overflow) cJSON_AddNumberToObject(root, "poseOverflow", overflow); else cJSON_AddBoolToObject(root, "poseOverflow", false);
    }
    char* text = cJSON_PrintUnformatted(root);
    cJSON_Delete(root);
    return text;
}


SG_API sg_result sg_game_anim_debug_json(sg_game* game, uint32_t entity_id, char** out_json)
{
    if (!game || !out_json) return sg_fail(SG_ERROR_INVALID_ARG, "anim_debug_json: null argument");
    *out_json = NULL;
    comp_state* st = sg_game_module_state(game, "components");
    sg_scene* scene = sg_scene_module_get(game);
    static uint32_t words[ANIM_DBG_WORDS];
    comp_rt* rt = NULL;
    bool cpu = false;
    sg_scene_skeleton_info sk = { 0 };
    uint32_t skeleton = scene ? sg_scene_entity_skeleton(scene, entity_id) : UINT32_MAX;
    bool ok = st && skeleton != UINT32_MAX && sg_scene_get_skeleton_info(scene, skeleton, &sk) == SG_OK &&
              anim_debug_words(st, scene, entity_id, words, &rt, &cpu);
    *out_json = anim_debug_text(scene, entity_id, ok, words, ok ? rt->f.name : "", cpu, &sk);
    return *out_json ? SG_OK : sg_fail(SG_ERROR, "out of memory");
}

SG_API sg_result sg_game_anim_debug_skeleton_json(sg_game* game, uint32_t entity_id, char** out_json)
{
    if (!game || !out_json) return sg_fail(SG_ERROR_INVALID_ARG, "anim_debug_skeleton_json: null argument");
    *out_json = NULL;
    sg_scene* scene = sg_scene_module_get(game);
    sg_scene_skeleton_info sk = { 0 };
    uint32_t skeleton = scene ? sg_scene_entity_skeleton(scene, entity_id) : UINT32_MAX;
    if (skeleton == UINT32_MAX || sg_scene_get_skeleton_info(scene, skeleton, &sk) != SG_OK) return sg_fail(SG_ERROR_INVALID_ARG, "entity %u has no skinned mesh", entity_id);
    sg_str s = { 0 };
    sg_str_append(&s, "{\"joints\":[");
    const int32_t* j = sk.joints;
    for (uint32_t k = 0; k < sk.joint_count; k++) {
        sg_str_appendf(&s, "%s{\"name\":\"", k ? "," : "");
        for (const char* p = anim_bone_name(&sk, k); *p; p++) { if (*p == '"' || *p == '\\') sg_str_append(&s, "\\"); sg_str_appendn(&s, p, 1); }
        sg_str_appendf(&s, "\",\"parent\":%d}", j ? j[k * 32] : -1);
    }
    sg_str_append(&s, "]}");
    *out_json = sg_str_take(&s);
    return *out_json ? SG_OK : sg_fail(SG_ERROR, "out of memory");
}

/* model-space joint matrices (n x 16) under an entity's transform -> 8 floats per joint, world space (sgpu.h) */
static void anim_bones_world(const float (*model)[16], uint32_t n, const float* position, const float* q, const float* scale, float* out_world)
{
    for (uint32_t j = 0; j < n; j++) {
        const float* m = model[j];
        float* o = out_world + (size_t)j * 8;
        float sc = sqrtf(m[0] * m[0] + m[1] * m[1] + m[2] * m[2]);
        /* world position = entity * joint origin */
        float v[3] = { m[12] * scale[0], m[13] * scale[1], m[14] * scale[2] }, tx[3], rr[3];
        tx[0] = 2 * (q[1] * v[2] - q[2] * v[1]); tx[1] = 2 * (q[2] * v[0] - q[0] * v[2]); tx[2] = 2 * (q[0] * v[1] - q[1] * v[0]);
        rr[0] = v[0] + q[3] * tx[0] + (q[1] * tx[2] - q[2] * tx[1]);
        rr[1] = v[1] + q[3] * tx[1] + (q[2] * tx[0] - q[0] * tx[2]);
        rr[2] = v[2] + q[3] * tx[2] + (q[0] * tx[1] - q[1] * tx[0]);
        o[0] = position[0] + rr[0]; o[1] = position[1] + rr[1]; o[2] = position[2] + rr[2];
        /* rotation = entity rotation * the joint's (from its normalized axes) */
        float c[9];
        for (int a = 0; a < 3; a++) {
            float l = sqrtf(m[a * 4] * m[a * 4] + m[a * 4 + 1] * m[a * 4 + 1] + m[a * 4 + 2] * m[a * 4 + 2]);
            for (int b = 0; b < 3; b++) c[a * 3 + b] = l > 1e-12f ? m[a * 4 + b] / l : (a == b ? 1.0f : 0.0f);
        }
        float jq[4], tr = c[0] + c[4] + c[8];
        if (tr > 0) { float w = sqrtf(tr + 1) * 2; jq[0] = (c[5] - c[7]) / w; jq[1] = (c[6] - c[2]) / w; jq[2] = (c[1] - c[3]) / w; jq[3] = 0.25f * w; }
        else if (c[0] > c[4] && c[0] > c[8]) { float w = sqrtf(1 + c[0] - c[4] - c[8]) * 2; jq[0] = 0.25f * w; jq[1] = (c[3] + c[1]) / w; jq[2] = (c[6] + c[2]) / w; jq[3] = (c[5] - c[7]) / w; }
        else if (c[4] > c[8]) { float w = sqrtf(1 + c[4] - c[0] - c[8]) * 2; jq[0] = (c[3] + c[1]) / w; jq[1] = 0.25f * w; jq[2] = (c[7] + c[5]) / w; jq[3] = (c[6] - c[2]) / w; }
        else { float w = sqrtf(1 + c[8] - c[0] - c[4]) * 2; jq[0] = (c[6] + c[2]) / w; jq[1] = (c[7] + c[5]) / w; jq[2] = 0.25f * w; jq[3] = (c[1] - c[3]) / w; }
        o[3] = q[3] * jq[0] + q[0] * jq[3] + q[1] * jq[2] - q[2] * jq[1];
        o[4] = q[3] * jq[1] - q[0] * jq[2] + q[1] * jq[3] + q[2] * jq[0];
        o[5] = q[3] * jq[2] + q[0] * jq[1] - q[1] * jq[0] + q[2] * jq[3];
        o[6] = q[3] * jq[3] - q[0] * jq[0] - q[1] * jq[1] - q[2] * jq[2];
        o[7] = sc * (scale[0] + scale[1] + scale[2]) / 3.0f;
    }
}

SG_API sg_result sg_game_anim_debug_bones(sg_game* game, uint32_t entity_id, float* out_world, uint32_t max, uint32_t* out_count)
{
    if (out_count) *out_count = 0;
    if (!game || !out_world) return sg_fail(SG_ERROR_INVALID_ARG, "anim_debug_bones: null argument");
    comp_state* st = sg_game_module_state(game, "components");
    sg_scene* scene = sg_scene_module_get(game);
    const sg_scene_entity* e = scene ? sg_scene_find_entity(scene, entity_id) : NULL;
    uint32_t skeleton = e ? sg_scene_entity_skeleton(scene, entity_id) : UINT32_MAX;
    sg_scene_skeleton_info sk = { 0 };
    if (!st || skeleton == UINT32_MAX || sg_scene_get_skeleton_info(scene, skeleton, &sk) != SG_OK) return sg_fail(SG_ERROR_INVALID_ARG, "entity %u has no skinned mesh", entity_id);
    uint32_t n = sk.joint_count < max ? sk.joint_count : max;
    float (*model)[16] = malloc((size_t)(n ? n : 1) * 64);
    if (!model) return sg_fail(SG_ERROR, "out of memory");
    /* the entity's transform and joints as the GPU has them now (animation, physics and gameplay included) */
    struct { float position[4], rotation[4], scale[4]; uint32_t mesh, material, entity, flags; } inst;
    uint32_t skin[4] = { 0 };
    sg_scene_gpu g;
    sg_scene_skin_gpu k;
    sg_scene_get_gpu(scene, &g);
    sg_scene_get_skin_gpu(scene, &k);
    sg_result r = e->slot < g.instance_capacity && g.instances && k.skins && k.joints
                  ? sg_immediate_download(st->ctx, g.instances, (VkDeviceSize)e->slot * 64, &inst, 64) : sg_fail(SG_ERROR, "the scene is not on the GPU yet");
    if (!r) r = sg_immediate_download(st->ctx, k.skins, (VkDeviceSize)e->slot * 16, skin, 16);
    if (!r && (!(skin[3] & 1u) || skin[2] < n)) r = sg_fail(SG_ERROR, "entity %u is not skinned on the GPU yet", entity_id);
    if (!r) r = sg_immediate_download(st->ctx, k.joints, (VkDeviceSize)skin[1] * 64, model, (VkDeviceSize)n * 64);
    if (r) { free(model); return r; }
    anim_bones_world((const float (*)[16])model, n, inst.position, inst.rotation, inst.scale, out_world);
    free(model);
    if (out_count) *out_count = n;
    return SG_OK;
}

/* ---- the same without waiting (sgpu.h sg_game_anim_debug_request / _poll) */

static bool anim_debug_release(comp_state* st)
{
    if (!st->adbg_cmd) return true;
    if (!sg_timeline_reached(st->ctx, st->adbg_value)) return false;
    sg_cmd_sets_free(st->ctx, st->adbg_cmd);
    vkFreeCommandBuffers(st->ctx->device, st->ctx->immediate_pool, 1, &st->adbg_cmd);
    st->adbg_cmd = VK_NULL_HANDLE;
    return true;
}

SG_API sg_result sg_game_anim_debug_request(sg_game* game, uint32_t entity_id)
{
    if (!game) return sg_fail(SG_ERROR_INVALID_ARG, "anim_debug_request: no game");
    comp_state* st = sg_game_module_state(game, "components");
    sg_scene* scene = sg_scene_module_get(game);
    if (!st || !scene) return sg_fail(SG_ERROR_INVALID_ARG, "anim_debug_request: no components or scene");
    if (!anim_debug_release(st)) return 1;   /* the earlier request is still on the GPU */
    const sg_scene_entity* e = sg_scene_find_entity(scene, entity_id);
    uint32_t first = 0, joints = 0;
    if (!e || !sg_scene_anim_palette(scene, entity_id, &first, &joints)) return sg_fail(SG_ERROR_INVALID_ARG, "entity %u has no skinned mesh", entity_id);
    sg_scene_gpu g;
    sg_scene_skin_gpu k;
    sg_scene_get_gpu(scene, &g);
    sg_scene_get_skin_gpu(scene, &k);
    if (!g.instances || !g.instances->buffer || !k.joints || !k.joints->buffer || e->slot >= g.instance_capacity || first + joints > k.palette_size)
        return sg_fail(SG_ERROR, "anim_debug_request: the scene is not on the GPU yet");
    VkDeviceSize bytes = ANIM_DBG_WORDS * 4 + 64 + (VkDeviceSize)joints * 64;
    if (st->adbg_buf.size < bytes) {
        sg_buffer_destroy(st->ctx, &st->adbg_buf);
        sg_result r = sg_buffer_create(st->ctx, bytes, 0, SG_MEM_READBACK, &st->adbg_buf);
        if (r != SG_OK) return r;
    }
    comp_rt* rt = NULL;
    uint32_t inst = 0;
    bool cpu = false, found = anim_find(st, entity_id, &rt, &inst, &cpu);
    const comp_field* fl = found && !cpu ? anim_field(&rt->f, "sgAnimDbg") : NULL;
    VkBufferCopy rec = { 0 };
    bool gpu_words = fl && rt->bbuf.buffer && inst < rt->bcap;
    if (gpu_words) rec = (VkBufferCopy){ (VkDeviceSize)inst * rt->f.buffer_size + fl->offset, 0, ANIM_DBG_WORDS * 4 };
    memset(st->adbg_buf.mapped, 0, ANIM_DBG_WORDS * 4);
    st->adbg_entity = entity_id;
    st->adbg_joints = joints;
    st->adbg_cpu = found && cpu;
    st->adbg_words = gpu_words || (found && cpu);
    st->adbg_type = found ? (uint32_t)(rt - st->types) : UINT32_MAX;
    st->adbg_pending = false;
    VkCommandBufferAllocateInfo ai = {
        .sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_ALLOCATE_INFO, .commandPool = st->ctx->immediate_pool,
        .level = VK_COMMAND_BUFFER_LEVEL_PRIMARY, .commandBufferCount = 1,
    };
    VkCommandBufferBeginInfo bi = { .sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_BEGIN_INFO, .flags = VK_COMMAND_BUFFER_USAGE_ONE_TIME_SUBMIT_BIT };
    VkCommandBuffer cmd = VK_NULL_HANDLE;
    if (vkAllocateCommandBuffers(st->ctx->device, &ai, &cmd) != VK_SUCCESS || vkBeginCommandBuffer(cmd, &bi) != VK_SUCCESS) {
        if (cmd) vkFreeCommandBuffers(st->ctx->device, st->ctx->immediate_pool, 1, &cmd);
        return sg_fail(SG_ERROR, "anim_debug_request: no command buffer");
    }
    sg_cmd_sets_begin(st->ctx, cmd);
    sg_cmd_barrier(cmd);
    if (gpu_words) vkCmdCopyBuffer(cmd, rt->bbuf.buffer, st->adbg_buf.buffer, 1, &rec);
    VkBufferCopy row = { (VkDeviceSize)e->slot * 64, ANIM_DBG_WORDS * 4, 64 };
    vkCmdCopyBuffer(cmd, g.instances->buffer, st->adbg_buf.buffer, 1, &row);
    VkBufferCopy pal = { (VkDeviceSize)first * 64, ANIM_DBG_WORDS * 4 + 64, (VkDeviceSize)joints * 64 };
    vkCmdCopyBuffer(cmd, k.joints->buffer, st->adbg_buf.buffer, 1, &pal);
    sg_result r = vkEndCommandBuffer(cmd) == VK_SUCCESS ? SG_OK : sg_fail(SG_ERROR, "anim_debug_request: vkEndCommandBuffer failed");
    if (r == SG_OK) r = sg_submit(st->ctx, cmd, VK_NULL_HANDLE, 0, VK_NULL_HANDLE, &st->adbg_value);
    if (r != SG_OK) {
        sg_cmd_sets_free(st->ctx, cmd);
        vkFreeCommandBuffers(st->ctx->device, st->ctx->immediate_pool, 1, &cmd);
        return r;
    }
    st->adbg_cmd = cmd;
    st->adbg_pending = true;
    return SG_OK;
}

SG_API sg_result sg_game_anim_debug_poll(sg_game* game, uint32_t entity_id, char** out_json, float* out_world, uint32_t max, uint32_t* out_count)
{
    if (out_json) *out_json = NULL;
    if (out_count) *out_count = 0;
    if (!game || (max && !out_world)) return sg_fail(SG_ERROR_INVALID_ARG, "anim_debug_poll: invalid arguments");
    comp_state* st = sg_game_module_state(game, "components");
    sg_scene* scene = sg_scene_module_get(game);
    if (!st || !scene || !st->adbg_pending || st->adbg_entity != entity_id) return 1;   /* nothing asked for this entity (or taken) */
    if (!anim_debug_release(st)) return 1;
    st->adbg_pending = false;
    const uint8_t* b = st->adbg_buf.mapped;
    struct { float position[4], rotation[4], scale[4]; uint32_t mesh, material, entity, flags; } inst;
    memcpy(&inst, b + ANIM_DBG_WORDS * 4, 64);
    if (out_world && max) {
        uint32_t n = st->adbg_joints < max ? st->adbg_joints : max;
        anim_bones_world((const float (*)[16])(b + ANIM_DBG_WORDS * 4 + 64), n, inst.position, inst.rotation, inst.scale, out_world);
        if (out_count) *out_count = n;
    }
    if (out_json) {
        static uint32_t words[ANIM_DBG_WORDS];
        sg_scene_skeleton_info sk = { 0 };
        uint32_t skeleton = sg_scene_entity_skeleton(scene, entity_id);
        /* the type may have been rebuilt since the request: the record is only trusted while it is the same type */
        bool ok = st->adbg_words && st->adbg_type < st->type_count && st->types[st->adbg_type].f.has_anim && skeleton != UINT32_MAX &&
                  sg_scene_get_skeleton_info(scene, skeleton, &sk) == SG_OK;
        if (ok && st->adbg_cpu) {
            const uint32_t* w = sg_scene_anim_cpu_debug(scene, entity_id, NULL, NULL);
            ok = w != NULL;
            if (ok) memcpy(words, w, sizeof words);
        } else if (ok) memcpy(words, b, sizeof words);
        *out_json = anim_debug_text(scene, entity_id, ok, words, ok ? st->types[st->adbg_type].f.name : "", st->adbg_cpu, &sk);
        if (!*out_json) return sg_fail(SG_ERROR, "out of memory");
    }
    return SG_OK;
}

/* ------------------------------------------------------------------ sgpu.h: one entity's component values, not waiting
 *
 * (engine2) The inspector's live values without sg_game_dump_components (every instance of every type through a file,
 * blocking): request copies the records of the entity's instances (every type) into a host-visible buffer on a
 * command buffer of its own and returns at once; poll turns them into the dump's JSON once that copy has finished.
 * [Buffer] fields are left out. One request in flight per game. */

static bool values_release(comp_state* st, bool wait)
{
    if (!st->vals_cmd) return true;
    if (wait) sg_timeline_wait(st->ctx, st->vals_value);
    else if (!sg_timeline_reached(st->ctx, st->vals_value)) return false;
    sg_cmd_sets_free(st->ctx, st->vals_cmd);
    vkFreeCommandBuffers(st->ctx->device, st->ctx->immediate_pool, 1, &st->vals_cmd);
    st->vals_cmd = VK_NULL_HANDLE;
    return true;
}

SG_API sg_result sg_game_component_values_request(sg_game* game, uint32_t entity_id)
{
    if (!game || !entity_id) return sg_fail(SG_ERROR_INVALID_ARG, "component_values_request: invalid arguments");
    comp_state* st = sg_game_module_state(game, "components");
    if (!st) return sg_fail(SG_ERROR_INVALID_ARG, "component_values_request: the game has no components");
    if (!values_release(st, false)) return 1;   /* the earlier request is still on the GPU */
    /* the entity's instances and where their records go */
    VkBufferCopy copies[64], lcopies[64];
    uint32_t n = 0, nl = 0;
    VkDeviceSize bytes = 0;
    for (uint32_t t = 0; t < st->type_count && n < 64; t++) {
        comp_rt* rt = &st->types[t];
        if (!rt->count || !rt->ents || !rt->buf.buffer) continue;
        for (uint32_t i = 0; i < rt->count && n < 64; i++) {
            if (rt->ents[i] != entity_id) continue;
            st->vals_rec[n].type = t;
            st->vals_rec[n].inst = i;
            st->vals_rec[n].layout = rt->f.layout_hash;
            st->vals_rec[n].offset = (uint32_t)bytes;
            copies[n] = (VkBufferCopy){ (VkDeviceSize)i * rt->f.struct_size, bytes, rt->f.struct_size };
            bytes += (rt->f.struct_size + 15u) & ~15u;
            st->vals_rec[n].loffset = UINT32_MAX;
            if (rt->f.local_size && rt->lbuf.buffer) {
                st->vals_rec[n].loffset = (uint32_t)bytes;
                lcopies[nl++] = (VkBufferCopy){ (VkDeviceSize)i * rt->f.local_size, bytes, rt->f.local_size };
                bytes += (rt->f.local_size + 15u) & ~15u;
            }
            n++;
        }
    }
    st->vals_entity = entity_id;
    st->vals_count = n;
    st->vals_pending = true;
    st->vals_value = 0;
    if (!n) return SG_OK;   /* no instances: the poll answers [] */
    if (st->vals_buf.size < bytes) {
        sg_buffer_destroy(st->ctx, &st->vals_buf);
        sg_result r = sg_buffer_create(st->ctx, bytes, 0, SG_MEM_READBACK, &st->vals_buf);
        if (r != SG_OK) { st->vals_pending = false; return r; }
    }
    VkCommandBufferAllocateInfo ai = {
        .sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_ALLOCATE_INFO, .commandPool = st->ctx->immediate_pool,
        .level = VK_COMMAND_BUFFER_LEVEL_PRIMARY, .commandBufferCount = 1,
    };
    VkCommandBufferBeginInfo bi = { .sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_BEGIN_INFO, .flags = VK_COMMAND_BUFFER_USAGE_ONE_TIME_SUBMIT_BIT };
    VkCommandBuffer cmd = VK_NULL_HANDLE;
    if (vkAllocateCommandBuffers(st->ctx->device, &ai, &cmd) != VK_SUCCESS || vkBeginCommandBuffer(cmd, &bi) != VK_SUCCESS) {
        if (cmd) vkFreeCommandBuffers(st->ctx->device, st->ctx->immediate_pool, 1, &cmd);
        st->vals_pending = false;
        return sg_fail(SG_ERROR, "component_values_request: no command buffer");
    }
    sg_cmd_sets_begin(st->ctx, cmd);
    sg_cmd_barrier(cmd);
    /* one copy per record (records of different types live in different buffers) */
    uint32_t li = 0;
    for (uint32_t k = 0; k < n; k++) {
        comp_rt* rt = &st->types[st->vals_rec[k].type];
        vkCmdCopyBuffer(cmd, rt->buf.buffer, st->vals_buf.buffer, 1, &copies[k]);
        if (st->vals_rec[k].loffset != UINT32_MAX) vkCmdCopyBuffer(cmd, rt->lbuf.buffer, st->vals_buf.buffer, 1, &lcopies[li++]);
    }
    sg_result r = vkEndCommandBuffer(cmd) == VK_SUCCESS ? SG_OK : sg_fail(SG_ERROR, "component_values_request: vkEndCommandBuffer failed");
    if (r == SG_OK) r = sg_submit(st->ctx, cmd, VK_NULL_HANDLE, 0, VK_NULL_HANDLE, &st->vals_value);
    if (r != SG_OK) {
        sg_cmd_sets_free(st->ctx, cmd);
        vkFreeCommandBuffers(st->ctx->device, st->ctx->immediate_pool, 1, &cmd);
        st->vals_pending = false;
        return r;
    }
    st->vals_cmd = cmd;
    return SG_OK;
}

SG_API sg_result sg_game_component_values_poll(sg_game* game, uint32_t entity_id, char** out_json)
{
    if (!game || !out_json) return sg_fail(SG_ERROR_INVALID_ARG, "component_values_poll: invalid arguments");
    *out_json = NULL;
    comp_state* st = sg_game_module_state(game, "components");
    if (!st || !st->vals_pending || st->vals_entity != entity_id) return 1;   /* nothing asked for this entity (or taken) */
    if (!values_release(st, false)) return 1;
    st->vals_pending = false;
    if (st->vals_count && st->vals_buf.memory) {
        VkMappedMemoryRange range = { .sType = VK_STRUCTURE_TYPE_MAPPED_MEMORY_RANGE, .memory = st->vals_buf.memory, .offset = 0, .size = VK_WHOLE_SIZE };
        vkInvalidateMappedMemoryRanges(st->ctx->device, 1, &range);
    }
    cJSON* arr = cJSON_CreateArray();
    const uint8_t* base = st->vals_buf.mapped;
    for (uint32_t k = 0; k < st->vals_count && base; k++) {
        /* a type rebuilt since the request (hot reload): its record is only read while the layout is the same */
        if (st->vals_rec[k].type >= st->type_count) continue;
        comp_rt* rt = &st->types[st->vals_rec[k].type];
        if (rt->f.layout_hash != st->vals_rec[k].layout) continue;
        const uint8_t* d = base + st->vals_rec[k].offset;
        const uint8_t* ld = st->vals_rec[k].loffset != UINT32_MAX ? base + st->vals_rec[k].loffset : NULL;
        uint32_t hdr[4];
        memcpy(hdr, d, 16);
        if (hdr[0] != entity_id) continue;   /* the slot was reused before the copy ran */
        cJSON* o = cJSON_CreateObject();
        cJSON_AddStringToObject(o, "type", rt->f.name);
        cJSON_AddNumberToObject(o, "entity", hdr[0]);
        cJSON_AddNumberToObject(o, "index", st->vals_rec[k].inst);
        cJSON_AddStringToObject(o, "runs", rt->f.mixed ? "mixed" : rt->f.cpu ? "cpu" : "gpu");
        cJSON_AddBoolToObject(o, "alive", (hdr[2] & COMP_FLAG_ALIVE) != 0);
        cJSON_AddBoolToObject(o, "enabled", (hdr[2] & COMP_FLAG_ENABLED) != 0);
        cJSON_AddBoolToObject(o, "started", (hdr[2] & COMP_FLAG_STARTED) != 0);
        for (uint32_t f = 0; f < rt->f.field_count; f++) {
            const comp_field* fl = &rt->f.fields[f];
            if (fl->shared || fl->buffer) continue;
            if (fl->type->texture) {
                uint32_t slot;
                memcpy(&slot, d + fl->offset, 4);
                cJSON_AddStringToObject(o, fl->name, texture_slot_path(st, slot));
            } else if (fl->local) {
                if (ld) cJSON_AddItemToObject(o, fl->name, comp_read_value(fl, ld));
            } else cJSON_AddItemToObject(o, fl->name, comp_read_value(fl, d));
        }
        cJSON_AddItemToArray(arr, o);
    }
    *out_json = cJSON_PrintUnformatted(arr);
    cJSON_Delete(arr);
    return *out_json ? SG_OK : sg_fail(SG_ERROR, "out of memory");
}

/* ------------------------------------------------------------------ sgpu.h: a game kept over restarts (sg_game_save_enable)
 *
 * File: "SGSV", format 2, the project's version, how many types, how many seats; the names of the players in seats 1..n ("" none).
 * Then per type: name, instance count, field count, the fields (name, type, byte size, the factors of an array's length), the
 * instances' (entity, ordinal), and for each instance its fields' bytes one after another. Strings are a u32 length and the bytes. */

typedef struct save_part { uint32_t type, count, offset, loffset; uint64_t layout; uint32_t* ents; } save_part;
typedef struct save_job { char path[1200]; uint8_t* data; size_t size; } save_job;
struct comp_save {
    char            path[1200], resumed_type[64], resumed_field[64];
    char            skip[16][64], only[16][64];
    uint32_t        skip_count, only_count, version, frames, resumed_at;
    double          every, acc;
    uint8_t*        file; size_t file_size;      /* read at enable, until it is put back */
    bool            own;                         /* the player's, not the game's: kept on a machine that joined, too, and through a reset */
    uint8_t*        kept; size_t kept_size;      /* own: what the file holds */
    bool            over;                        /* the player ends the game (sg_game_save_over): the file says so */
    bool            unread;                      /* "load": false: written like any other, but a start doesn't put it back */
    bool            applied, local, guest;       /* guest: as of the last frame (at the end the network is gone before this module is) */
    sg_buffer       buf;
    VkCommandBuffer cmd;
    uint64_t        value, last;                 /* last: what the file holds (a hash), so that nothing is written twice */
    bool            pending;
    save_part*      parts; uint32_t part_count;
#ifdef _WIN32
    HANDLE          writer, mine;                /* mine: only one program at a time keeps this file */
#endif
};

static bool save_field(const struct comp_save* s, const comp_field* fl)
{
    return (fl->state || (fl->local && s->local)) && !fl->property && !fl->buffer && !fl->shared && !fl->type->texture && strncmp(fl->name, "sg", 2) != 0;
}

static bool save_type(const struct comp_save* s, const comp_rt* rt)
{
    if (!rt->count || !rt->ents || !rt->buf.buffer || rt->f.cpu || rt->f.mixed) return false;
    for (uint32_t k = 0; k < s->skip_count; k++) if (!strcmp(s->skip[k], rt->f.name)) return false;
    bool named = !s->only_count;
    for (uint32_t k = 0; k < s->only_count; k++) if (!strcmp(s->only[k], rt->f.name)) named = true;
    if (!named) return false;
    for (uint32_t k = 0; k < rt->f.field_count; k++) if (save_field(s, &rt->f.fields[k])) return true;
    return false;
}

/* somebody else's game: it is the host's to keep */
static bool save_guest(const comp_state* st)
{
    if (st->save && st->save->own) return false;
    sg_net_info i = { .size = sizeof i };
    return sg_net_get_info(st->game, &i) == SG_OK && i.role == 2;
}

static void save_parts_free(struct comp_save* s)
{
    for (uint32_t k = 0; k < s->part_count; k++) free(s->parts[k].ents);
    free(s->parts);
    s->parts = NULL;
    s->part_count = 0;
}

static bool save_release(comp_state* st, bool wait)
{
    struct comp_save* s = st->save;
    if (!s->cmd) return true;
    if (wait) sg_timeline_wait(st->ctx, s->value);
    else if (!sg_timeline_reached(st->ctx, s->value)) return false;
    sg_cmd_sets_free(st->ctx, s->cmd);
    vkFreeCommandBuffers(st->ctx->device, st->ctx->immediate_pool, 1, &s->cmd);
    s->cmd = VK_NULL_HANDLE;
    return true;
}

/* copies every kept type's records on a command buffer of its own */
static bool save_capture(comp_state* st)
{
    struct comp_save* s = st->save;
    save_parts_free(s);
    s->parts = calloc(st->type_count ? st->type_count : 1, sizeof *s->parts);
    if (!s->parts) return false;
    VkDeviceSize bytes = 0;
    for (uint32_t t = 0; t < st->type_count; t++) {
        comp_rt* rt = &st->types[t];
        if (!save_type(s, rt)) continue;
        save_part* p = &s->parts[s->part_count];
        p->ents = malloc((size_t)rt->count * 4);
        if (!p->ents) return false;
        memcpy(p->ents, rt->ents, (size_t)rt->count * 4);
        p->type = t; p->count = rt->count; p->layout = rt->f.layout_hash;
        p->offset = (uint32_t)bytes;
        bytes += ((VkDeviceSize)rt->count * rt->f.struct_size + 15u) & ~(VkDeviceSize)15u;
        p->loffset = UINT32_MAX;
        if (s->local && rt->f.local_size && rt->lbuf.buffer) {
            p->loffset = (uint32_t)bytes;
            bytes += ((VkDeviceSize)rt->count * rt->f.local_size + 15u) & ~(VkDeviceSize)15u;
        }
        s->part_count++;
    }
    if (!s->part_count) return false;
    if (s->buf.size < bytes) {
        sg_buffer_destroy(st->ctx, &s->buf);
        if (sg_buffer_create(st->ctx, bytes, 0, SG_MEM_READBACK, &s->buf) != SG_OK) return false;
    }
    VkCommandBufferAllocateInfo ai = {
        .sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_ALLOCATE_INFO, .commandPool = st->ctx->immediate_pool,
        .level = VK_COMMAND_BUFFER_LEVEL_PRIMARY, .commandBufferCount = 1,
    };
    VkCommandBufferBeginInfo bi = { .sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_BEGIN_INFO, .flags = VK_COMMAND_BUFFER_USAGE_ONE_TIME_SUBMIT_BIT };
    VkCommandBuffer cmd = VK_NULL_HANDLE;
    if (vkAllocateCommandBuffers(st->ctx->device, &ai, &cmd) != VK_SUCCESS) return false;
    if (vkBeginCommandBuffer(cmd, &bi) != VK_SUCCESS) { vkFreeCommandBuffers(st->ctx->device, st->ctx->immediate_pool, 1, &cmd); return false; }
    sg_cmd_sets_begin(st->ctx, cmd);
    sg_cmd_barrier(cmd);
    for (uint32_t k = 0; k < s->part_count; k++) {
        comp_rt* rt = &st->types[s->parts[k].type];
        VkBufferCopy c = { 0, s->parts[k].offset, (VkDeviceSize)rt->count * rt->f.struct_size };
        vkCmdCopyBuffer(cmd, rt->buf.buffer, s->buf.buffer, 1, &c);
        if (s->parts[k].loffset == UINT32_MAX) continue;
        VkBufferCopy l = { 0, s->parts[k].loffset, (VkDeviceSize)rt->count * rt->f.local_size };
        vkCmdCopyBuffer(cmd, rt->lbuf.buffer, s->buf.buffer, 1, &l);
    }
    if (vkEndCommandBuffer(cmd) != VK_SUCCESS || sg_submit(st->ctx, cmd, VK_NULL_HANDLE, 0, VK_NULL_HANDLE, &s->value) != SG_OK) {
        sg_cmd_sets_free(st->ctx, cmd);
        vkFreeCommandBuffers(st->ctx->device, st->ctx->immediate_pool, 1, &cmd);
        return false;
    }
    s->cmd = cmd;
    s->pending = true;
    return true;
}

typedef struct save_out { uint8_t* data; size_t size, cap; bool bad; } save_out;
static void out_bytes(save_out* o, const void* p, size_t n)
{
    if (o->bad) return;
    if (o->size + n > o->cap) {
        size_t cap = o->cap ? o->cap : 1u << 16;
        while (cap < o->size + n) cap *= 2;
        uint8_t* d = realloc(o->data, cap);
        if (!d) { o->bad = true; return; }
        o->data = d; o->cap = cap;
    }
    memcpy(o->data + o->size, p, n);
    o->size += n;
}
static void out_u32(save_out* o, uint32_t v) { out_bytes(o, &v, 4); }
static void out_str(save_out* o, const char* s) { uint32_t n = (uint32_t)strlen(s); out_u32(o, n); out_bytes(o, s, n); }

#ifdef _WIN32
static DWORD WINAPI save_writer(void* p)
{
    save_job* j = p;
    (void)sg_write_file_atomic(j->path, j->data, j->size);
    free(j->data);
    free(j);
    return 0;
}
#endif

/* the finished copy into the file; `last`: the game ends, it has to be there when this returns */
static void save_store(comp_state* st, bool last)
{
    struct comp_save* s = st->save;
    s->pending = false;
    const uint8_t* base = s->buf.mapped;
    if (!base) return;
#ifdef _WIN32
    if (s->writer) {
        if (WaitForSingleObject(s->writer, last ? INFINITE : 0) != WAIT_OBJECT_0) return;     /* (a slow disk: the next one) */
        CloseHandle(s->writer);
        s->writer = NULL;
    }
#endif
    VkMappedMemoryRange range = { .sType = VK_STRUCTURE_TYPE_MAPPED_MEMORY_RANGE, .memory = s->buf.memory, .offset = 0, .size = VK_WHOLE_SIZE };
    vkInvalidateMappedMemoryRanges(st->ctx->device, 1, &range);
    save_out o = { 0 };
    uint32_t seats = 0;
    while (!s->own && sg_netc_expected(seats + 1)) seats++;
    out_bytes(&o, "SGSV", 4);
    out_u32(&o, 2); out_u32(&o, s->version); out_u32(&o, s->part_count); out_u32(&o, seats);
    for (uint32_t k = 1; k <= seats; k++) out_str(&o, sg_netc_expected(k));
    for (uint32_t k = 0; k < s->part_count; k++) {
        const save_part* p = &s->parts[k];
        if (p->type >= st->type_count || st->types[p->type].f.layout_hash != p->layout) { free(o.data); return; }   /* reloaded meanwhile: the next one */
        const comp_file* f = &st->types[p->type].f;
        uint32_t fields = 0;
        for (uint32_t q = 0; q < f->field_count; q++) fields += save_field(s, &f->fields[q]);
        out_str(&o, f->name); out_u32(&o, p->count); out_u32(&o, fields);
        for (uint32_t q = 0; q < f->field_count; q++) {
            const comp_field* fl = &f->fields[q];
            if (!save_field(s, fl)) continue;
            out_str(&o, fl->name); out_str(&o, fl->type->name); out_u32(&o, fl->size); out_u32(&o, fl->dim_count);
            for (uint32_t d = 0; d < fl->dim_count; d++) out_u32(&o, fl->dims[d]);
        }
        for (uint32_t i = 0; i < p->count; i++) {
            uint32_t ordinal = 0;
            for (uint32_t b = 0; b < i; b++) ordinal += p->ents[b] == p->ents[i];
            out_u32(&o, p->ents[i]); out_u32(&o, ordinal);
        }
        for (uint32_t i = 0; i < p->count; i++)
            for (uint32_t q = 0; q < f->field_count; q++) {
                const comp_field* fl = &f->fields[q];
                if (!save_field(s, fl)) continue;
                static const uint8_t zero[16];
                if (fl->local && p->loffset == UINT32_MAX) { for (uint32_t z = 0; z < fl->size; z += 4) out_bytes(&o, zero, 4); continue; }
                out_bytes(&o, base + (fl->local ? p->loffset + (size_t)i * f->local_size : p->offset + (size_t)i * f->struct_size) + fl->offset, fl->size);
            }
    }
    uint64_t now = o.bad ? 0 : sg_hash64(o.data, o.size, 0);
    if (o.bad || now == s->last) { free(o.data); return; }
    s->last = now;
    if (s->own) {
        free(s->kept);
        s->kept = malloc(o.size);
        s->kept_size = s->kept ? o.size : 0;
        if (s->kept) memcpy(s->kept, o.data, o.size);
    }
#ifdef _WIN32
    save_job* j = last ? NULL : malloc(sizeof *j);
    if (j) {
        snprintf(j->path, sizeof j->path, "%s", s->path);
        j->data = o.data; j->size = o.size;
        s->writer = CreateThread(NULL, 0, save_writer, j, 0, NULL);
        if (s->writer) return;
        free(j);
    }
#endif
    if (sg_write_file_atomic(s->path, o.data, o.size) != SG_OK) sg_log(st->ctx, SG_LOG_WARN, "save: %s", sg_last_error());
    free(o.data);
}

typedef struct save_in { const uint8_t* p; size_t left; bool bad; } save_in;
static const uint8_t* in_bytes(save_in* in, size_t n)
{
    if (in->bad || n > in->left) { in->bad = true; return NULL; }
    const uint8_t* p = in->p;
    in->p += n; in->left -= n;
    return p;
}
static uint32_t in_u32(save_in* in) { uint32_t v = 0; const uint8_t* p = in_bytes(in, 4); if (p) memcpy(&v, p, 4); return v; }
static void in_str(save_in* in, char* out, size_t cap)
{
    uint32_t n = in_u32(in);
    const uint8_t* p = in_bytes(in, n);
    out[0] = 0;
    if (p && n < cap) { memcpy(out, p, n); out[n] = 0; }
}

/* a field as the file has it, and where it goes now */
typedef struct save_from { const comp_field* to; uint32_t size, dim_count, dims[4]; } save_from;
static bool in_field(save_in* in, save_from* f, char* name, char* type, size_t cap)
{
    in_str(in, name, cap); in_str(in, type, cap);
    f->size = in_u32(in); f->dim_count = in_u32(in);
    if (f->dim_count > 4) { in->bad = true; return false; }
    for (uint32_t d = 0; d < f->dim_count; d++) f->dims[d] = in_u32(in);
    return !in->bad;
}

/* a list by rows (Size( Seats * Things )): each row finds its place again, also when they have got longer or more */
static void save_rows(uint8_t* dst, const uint8_t* src, const uint32_t* to, const uint32_t* from, uint32_t n, uint32_t stride)
{
    uint32_t rows = to[0] < from[0] ? to[0] : from[0];
    if (n == 1) { memcpy(dst, src, (size_t)rows * stride); return; }
    size_t a = stride, b = stride;
    for (uint32_t k = 1; k < n; k++) { a *= to[k]; b *= from[k]; }
    for (uint32_t r = 0; r < rows; r++) save_rows(dst + r * a, src + r * b, to + 1, from + 1, n - 1, stride);
}

static void save_put(uint8_t* dst, const uint8_t* src, const save_from* f)
{
    const comp_field* t = f->to;
    uint64_t was = f->dim_count ? 1 : 0, now = t->dim_count ? 1 : 0;
    for (uint32_t d = 0; d < f->dim_count; d++) was *= f->dims[d];
    for (uint32_t d = 0; d < t->dim_count; d++) now *= t->dims[d];
    if (f->size != t->size && f->dim_count == t->dim_count && t->dim_count > 1 && t->stride && was * t->stride == f->size && now * t->stride == t->size)
        save_rows(dst, src, t->dims, f->dims, t->dim_count, t->stride);
    else memcpy(dst, src, f->size < t->size ? f->size : t->size);
}

/* one type's section over its live records. Returns how many instances were found again. */
static uint32_t save_apply_type(comp_state* st, save_in* in)
{
    struct comp_save* s = st->save;
    char name[COMP_NAME_MAX], tname[COMP_NAME_MAX];
    in_str(in, name, sizeof name);
    uint32_t count = in_u32(in), fields = in_u32(in);
    if (in->bad || fields > COMP_MAX_FIELDS || count > 1u << 20) { in->bad = true; return 0; }
    int32_t t = type_index(st, name);
    comp_rt* rt = t >= 0 ? &st->types[t] : NULL;
    if (rt && !save_type(s, rt)) rt = NULL;
    save_from* from = calloc(fields ? fields : 1, sizeof *from);
    if (!from) { in->bad = true; return 0; }
    for (uint32_t q = 0; q < fields && in_field(in, &from[q], name, tname, sizeof name); q++)
        for (uint32_t k = 0; rt && k < rt->f.field_count; k++) {
            const comp_field* fl = &rt->f.fields[k];
            if (save_field(s, fl) && !strcmp(fl->name, name) && !strcmp(fl->type->name, tname) && (fl->size == from[q].size || fl->array_len)) from[q].to = fl;
        }
    const uint8_t* who = in_bytes(in, (size_t)count * 8);
    uint8_t *data = NULL, *local = NULL;
    size_t bytes = rt ? (size_t)rt->count * rt->f.struct_size : 0, lbytes = rt && s->local && rt->f.local_size && rt->lbuf.buffer ? (size_t)rt->count * rt->f.local_size : 0;
    if (rt && !in->bad) {
        data = malloc(bytes);
        if (lbytes) local = malloc(lbytes);
        if (!data || (lbytes && !local) || sg_immediate_download(st->ctx, &rt->buf, 0, data, bytes) != SG_OK ||
            (lbytes && sg_immediate_download(st->ctx, &rt->lbuf, 0, local, lbytes) != SG_OK)) { free(data); free(local); data = local = NULL; }
    }
    uint32_t found = 0;
    for (uint32_t i = 0; i < count && !in->bad; i++) {
        uint32_t id[2], seen = 0, inst = UINT32_MAX;
        memcpy(id, who + (size_t)i * 8, 8);
        for (uint32_t b = 0; data && b < rt->count; b++) if (rt->ents[b] == id[0] && seen++ == id[1]) { inst = b; break; }
        if (inst == UINT32_MAX && data && count == 1 && rt->count == 1) inst = 0;       /* (the only one there is: the scene may number it anew) */
        found += inst != UINT32_MAX;
        for (uint32_t q = 0; q < fields; q++) {
            const uint8_t* src = in_bytes(in, from[q].size);
            const comp_field* to = from[q].to;
            if (!src || inst == UINT32_MAX || !to || (to->local && !local)) continue;
            save_put((to->local ? local + (size_t)inst * rt->f.local_size : data + (size_t)inst * rt->f.struct_size) + to->offset, src, &from[q]);
        }
    }
    if (data && !in->bad && found) {
        if (!strcmp(s->resumed_type, rt->f.name))
            for (uint32_t k = 0; k < rt->f.field_count; k++)
                if (!strcmp(rt->f.fields[k].name, s->resumed_field) && save_field(s, &rt->f.fields[k]) && !rt->f.fields[k].local &&
                    (s->resumed_at == 0 || s->resumed_at < rt->f.fields[k].array_len)) {
                    /* 1: it goes on; 2: the player had ended it (save_mark wrote that into the file) */
                    for (uint32_t i = 0; i < rt->count; i++) {
                        uint8_t* at = data + (size_t)i * rt->f.struct_size + rt->f.fields[k].offset + (size_t)s->resumed_at * rt->f.fields[k].stride;
                        int32_t now;
                        memcpy(&now, at, 4);
                        now = now == 2 ? 2 : 1;
                        memcpy(at, &now, 4);
                    }
                }
        sg_immediate_upload(st->ctx, &rt->buf, 0, data, bytes);
        if (local) sg_immediate_upload(st->ctx, &rt->lbuf, 0, local, lbytes);
    }
    free(data); free(local); free(from);
    return found;
}

/* walks the whole file first without touching anything: half a file changes nothing */
static bool save_sound(const struct comp_save* s)
{
    save_in in = { s->file, s->file_size, false };
    const uint8_t* magic = in_bytes(&in, 4);
    char name[COMP_NAME_MAX], type[COMP_NAME_MAX];
    if (!magic || memcmp(magic, "SGSV", 4) != 0 || in_u32(&in) != 2) return false;
    in_u32(&in);
    uint32_t parts = in_u32(&in), seats = in_u32(&in);
    for (uint32_t k = 0; k < seats && !in.bad; k++) in_str(&in, name, sizeof name);
    for (uint32_t k = 0; k < parts && !in.bad; k++) {
        in_str(&in, name, sizeof name);
        uint32_t count = in_u32(&in), fields = in_u32(&in);
        uint64_t each = 0;
        if (fields > COMP_MAX_FIELDS || count > 1u << 20) return false;
        for (uint32_t q = 0; q < fields && !in.bad; q++) { save_from f = { 0 }; if (!in_field(&in, &f, name, type, sizeof name)) return false; each += f.size; }
        uint64_t all = (uint64_t)count * (8 + each);
        if (all > in.left) return false;
        in_bytes(&in, (size_t)all);
    }
    return !in.bad && in.left == 0;
}

/* the "resumed" field of a file in memory becomes 2: the player has ended this game. False: the file has no such field */
static bool save_mark(const struct comp_save* s, uint8_t* file, size_t size)
{
    save_in in = { file, size, false };
    char name[COMP_NAME_MAX], type[COMP_NAME_MAX];
    bool done = false;
    in_bytes(&in, 12);
    uint32_t parts = in_u32(&in), seats = in_u32(&in);
    for (uint32_t k = 0; k < seats && !in.bad; k++) in_str(&in, name, sizeof name);
    for (uint32_t k = 0; k < parts && !in.bad; k++) {
        in_str(&in, name, sizeof name);
        const bool here = strcmp(name, s->resumed_type) == 0;
        uint32_t count = in_u32(&in), fields = in_u32(&in);
        size_t each = 0, at = SIZE_MAX;
        for (uint32_t q = 0; q < fields && !in.bad; q++) {
            save_from f = { 0 };
            if (!in_field(&in, &f, name, type, sizeof name)) return done;
            if (here && !strcmp(name, s->resumed_field) && !strcmp(type, "int") && (size_t)(s->resumed_at + 1) * 4 <= f.size) at = each + (size_t)s->resumed_at * 4;
            each += f.size;
        }
        in_bytes(&in, (size_t)count * 8);
        const uint8_t* all = in_bytes(&in, (size_t)count * each);
        const int32_t ended = 2;
        for (uint32_t i = 0; all && at != SIZE_MAX && i < count; i++) { memcpy(file + (all - file) + (size_t)i * each + at, &ended, 4); done = true; }
    }
    return done;
}

static void save_apply(comp_state* st)
{
    struct comp_save* s = st->save;
    s->applied = true;
    if (!s->file) return;
    if (!save_guest(st)) {
        if (s->unread) sg_log(st->ctx, SG_LOG_INFO, "save: the game begins afresh, as its project says (%s)", s->path);
        else {
            save_in in = { s->file + 12, s->file_size - 12, false };
            uint32_t parts = in_u32(&in), seats = in_u32(&in), found = 0;
            for (uint32_t k = 1; k <= seats && !in.bad; k++) { char name[COMP_NAME_MAX]; in_str(&in, name, sizeof name); sg_netc_expect(k, name); }
            for (uint32_t k = 0; k < parts && !in.bad; k++) found += save_apply_type(st, &in);
            sg_log(st->ctx, SG_LOG_INFO, "save: %u component(s) as they were (%s)", found, s->path);
        }
        /* (what was there before this start stays beside it until the next one) */
        char before[1240];
        snprintf(before, sizeof before, "%s.before", s->path);
        sg_write_file(before, s->file, s->file_size);
    }
    free(s->file);
    s->file = NULL;
}

/* does everything run that is kept, OnStart behind it? (Not the whole game: what draws may still be compiling when the rules already run.) */
static bool save_ready(comp_state* st)
{
    struct comp_save* s = st->save;
    bool any = false;
    if (!s->only_count && (st->pending || st->lazy_pending)) return false;
    for (uint32_t t = 0; t < st->type_count; t++) {
        if (!save_type(s, &st->types[t])) continue;
        if (st->types[t].start_pending || (st->pending && t < st->pending->count && !st->pending->live[t])) return false;
        any = true;
    }
    return any;
}

/* start of a frame: put back what was kept */
static void save_begin_frame_one(comp_state* st)
{
    struct comp_save* s = st->save;
    if (!s || s->applied || sg_game_is_editing(st->game)) return;
    if (!save_ready(st)) { s->frames = 0; return; }
    if (++s->frames >= 2) save_apply(st);
}

static void save_update_one(comp_state* st, double dt)
{
    struct comp_save* s = st->save;
    if (!s || sg_game_is_editing(st->game)) return;
    s->guest = save_guest(st);
    if (!s->applied) return;
    if (s->pending && save_release(st, false)) save_store(st, false);
    s->acc += dt;
    if (s->acc < s->every || s->pending) return;
    s->acc = 0;
    if (!s->guest && !save_capture(st)) sg_log(st->ctx, SG_LOG_WARN, "save: nothing could be copied");
}

static void save_close_one(comp_state* st)
{
    struct comp_save* s = st->save;
    if (!s) return;
    save_release(st, true);
    /* (not before what was there has been put back: a game closed while it loads must not lose it) */
    if (s->applied && !s->guest && save_capture(st)) { save_release(st, true); save_store(st, true); }
#ifdef _WIN32
    if (s->writer) { WaitForSingleObject(s->writer, INFINITE); CloseHandle(s->writer); }
#endif
    /* whatever lies there now, also what was never put back (closed while loading) or was left for somebody else's game */
    if (s->over && !s->own && s->resumed_type[0] && sg_file_exists(s->path)) {
        struct comp_save was = { .version = s->version };
        was.file = (uint8_t*)sg_read_file(s->path, &was.file_size);
        if (was.file && save_sound(&was) && save_mark(s, was.file, was.file_size) && sg_write_file_atomic(s->path, was.file, was.file_size) == SG_OK)
            sg_log(st->ctx, SG_LOG_INFO, "save: ended by the player");
        free(was.file);
    }
#ifdef _WIN32
    if (s->mine) { ReleaseMutex(s->mine); CloseHandle(s->mine); }
#endif
    save_parts_free(s);
    sg_buffer_destroy(st->ctx, &s->buf);
    free(s->file);
    free(s->kept);
    free(s);
    st->save = NULL;
}

#define SAVES (sizeof ((comp_state*)0)->saves / sizeof *((comp_state*)0)->saves)
static void save_begin_frame(comp_state* st) { for (uint32_t k = 0; k < SAVES; k++) if ((st->save = st->saves[k])) save_begin_frame_one(st); }
static void save_update(comp_state* st, double dt) { for (uint32_t k = 0; k < SAVES; k++) if ((st->save = st->saves[k])) save_update_one(st, dt); }
static void save_close(comp_state* st) { for (uint32_t k = 0; k < SAVES; k++) if ((st->save = st->saves[k])) { save_close_one(st); st->saves[k] = NULL; } }

/* the scene goes back to its beginning: the player's own is written down once more, and put back when the types run again */
static void save_reset(comp_state* st)
{
    for (uint32_t k = 0; k < SAVES; k++) {
        struct comp_save* s = st->save = st->saves[k];
        if (!s || !s->own || !s->applied) continue;
        save_release(st, true);
        if (save_capture(st)) { save_release(st, true); save_store(st, true); }
        s->pending = false;
        s->file = s->kept; s->file_size = s->kept_size;
        if (!s->file && sg_file_exists(s->path)) s->file = (uint8_t*)sg_read_file(s->path, &s->file_size);
        if (s->file && !save_sound(s)) { free(s->file); s->file = NULL; }
        s->kept = NULL; s->kept_size = 0;
        s->last = 0;
        s->applied = false;
        s->frames = 0;
    }
}

/* one file of project.json's "save" (own: one of its "own") into saves[at] */
static sg_result save_open(comp_state* st, const cJSON* c, const char* where, uint32_t at)
{
    const cJSON* file = jget(c, "file");
    if (!cJSON_IsObject(c) || !cJSON_IsString(file) || !file->valuestring[0] || strpbrk(file->valuestring, "/\\:") || st->saves[at]) return SG_OK;
    if (!where) return sg_fail(SG_ERROR_IO, "save_enable: no folder to keep the game in");
    struct comp_save* s = calloc(1, sizeof *s);
    if (!s) return sg_fail(SG_ERROR, "out of memory");
    s->own = at > 0;
    sg_path_join(s->path, sizeof s->path, where, file->valuestring);
    const cJSON* every = jget(c, "every");
    const cJSON* version = jget(c, "version");
    const cJSON* resumed = jget(c, "resumed");
    s->every = cJSON_IsNumber(every) && every->valuedouble > 0.05 ? every->valuedouble : 1.0;
    s->version = cJSON_IsNumber(version) ? (uint32_t)version->valueint : 1;
    s->local = !cJSON_IsFalse(jget(c, "local"));
    s->unread = !s->own && cJSON_IsFalse(jget(c, "load"));
    if (cJSON_IsString(resumed)) {
        const char* dot = strchr(resumed->valuestring, '.');
        if (dot) {
            snprintf(s->resumed_type, sizeof s->resumed_type, "%.*s", (int)(dot - resumed->valuestring), resumed->valuestring);
            snprintf(s->resumed_field, sizeof s->resumed_field, "%s", dot + 1);
            char* at = strchr(s->resumed_field, '[');
            if (at) { *at = 0; s->resumed_at = (uint32_t)strtoul(at + 1, NULL, 10); }
        }
    }
    const cJSON* one;
    cJSON_ArrayForEach(one, jget(c, "skip")) if (cJSON_IsString(one) && s->skip_count < 16) snprintf(s->skip[s->skip_count++], 64, "%s", one->valuestring);
    cJSON_ArrayForEach(one, jget(c, "only")) if (cJSON_IsString(one) && s->only_count < 16) snprintf(s->only[s->only_count++], 64, "%s", one->valuestring);
#ifdef _WIN32
    /* A program that starts anew begins while the old one is still writing where it was: wait for it. When another one goes on using
       the file (the game is open twice), this one neither reads nor writes it. */
    wchar_t lock[64];
    _snwprintf(lock, 64, L"Local\\sgpu-save-%016llx", (unsigned long long)sg_hash64(s->path, strlen(s->path), 0));
    s->mine = CreateMutexW(NULL, FALSE, lock);
    DWORD got = s->mine ? WaitForSingleObject(s->mine, st->save_shut ? 0 : 10000) : WAIT_OBJECT_0;
    if (got != WAIT_OBJECT_0 && got != WAIT_ABANDONED) {
        sg_log(st->ctx, SG_LOG_WARN, "save: %s is another running game's: nothing is kept in this one", s->path);
        CloseHandle(s->mine);
        free(s);
        st->save_shut = true;     /* (one wait is enough: that game has its other files as well) */
        return SG_OK;
    }
#endif
    if (sg_file_exists(s->path)) {
        s->file = (uint8_t*)sg_read_file(s->path, &s->file_size);
        uint32_t was = 0;
        if (s->file && s->file_size >= 20) memcpy(&was, s->file + 8, 4);
        if (s->file && (!save_sound(s) || was != s->version)) {
            char aside[1240];
            snprintf(aside, sizeof aside, "%s.old", s->path);
            sg_write_file(aside, s->file, s->file_size);
            sg_log(st->ctx, SG_LOG_WARN, "save: %s is of another version or damaged; kept as %s", s->path, aside);
            free(s->file);
            s->file = NULL;
        }
    }
    st->saves[at] = s;
    return SG_OK;
}

static sg_result save_enable(sg_game* game, const char* dir, bool run)
{
    if (!game) return sg_fail(SG_ERROR_INVALID_ARG, "save_enable: game is NULL");
    comp_state* st = sg_game_module_state(game, "components");
    const st_project* proj = sg_game_st_project(game);
    if (!st || !proj) return SG_OK;
    char pj[1200];
    sg_path_join(pj, sizeof pj, sg_game_project_dir(game), "project.json");
    char* text = sg_read_file(pj, NULL);
    cJSON* root = text ? cJSON_Parse(text) : NULL;
    free(text);
    const cJSON *c = jget(jget(root, "sgpu"), "save"), *own;
    const char* env = getenv("SGPU_SAVE_DIR");
    const char* where = dir && dir[0] ? dir : env && env[0] ? env : NULL;
    sg_result r = run ? save_open(st, c, where, 0) : SG_OK;
    uint32_t at = 1;
    cJSON_ArrayForEach(own, jget(c, "own")) {
        /* (without "only" it would keep the whole game) */
        if (at >= SAVES || !cJSON_GetArraySize(jget(own, "only"))) continue;
        sg_result o = save_open(st, own, where, at++);
        if (r == SG_OK) r = o;
    }
    cJSON_Delete(root);
    return r;
}
SG_API sg_result sg_game_save_enable(sg_game* game, const char* dir) { return save_enable(game, dir, true); }
SG_API sg_result sg_game_save_own(sg_game* game, const char* dir) { return save_enable(game, dir, false); }
SG_API void sg_game_save_close(sg_game* game)
{
    comp_state* st = game ? sg_game_module_state(game, "components") : NULL;
    if (!st) return;
    save_close(st);
    st->save = NULL;
    st->save_shut = false;
}
SG_API void sg_game_save_over(sg_game* game)
{
    comp_state* st = game ? sg_game_module_state(game, "components") : NULL;
    if (st && st->saves[0]) st->saves[0]->over = true;
}
