/*
 * comp.h — GPU components: parser of component files (Code/*.glsl), std430 layout, code generation and the runtime
 * module (comp_module.c). See src/components/README.md.
 */
#ifndef SGPU_COMPONENTS_H
#define SGPU_COMPONENTS_H

#include "core/core.h"
#include "cJSON.h"

#define COMP_NAME_MAX   64
#define COMP_MAX_ATTRS  12
#define COMP_MAX_FIELDS 512    /* per type, a GPU# base class's fields included (gsc reports it at compile time too) */
#define COMP_PREDICT_WORDS 4160   /* [Predicted] words tracked: the record's first 4160 32-bit words */
#define COMP_MAX_VALUES 64     /* default value components (arrays of up to 16 vec4 / 4 mat4) */
#define COMP_MAX_BIG_VALUES 16384   /* scalars of a [State] / [Local] array without a default (zero-initialised) */
#define COMP_MAX_BUFFER_SCALARS (64u * 1024u * 1024u)   /* scalars of one [Buffer] field (per instance: 256 MB) */
#define COMP_MAX_BUFFER_BYTES   (1024ull * 1024ull * 1024ull)   /* all [Buffer] blocks of one type */
#define COMP_MAX_SHARED_BYTES   32768u  /* [Shared] fields of one type: workgroup memory of its kernels */
#define COMP_MAX_KERNELS        64      /* [Kernel] functions per type (a static array per type; the ragdoll brain splits its think into many) */

/* OnPhysicsStep: inside the physics solver, every substep before velocity integration (sg_physics_set_substep_hook),
   for enabled instances whose GameObject has a body; push constants COMP_STEP_PUSH_BYTES (bodies address, h, substep) */
/* COMP_EV_ANIMATE: "SgPoseRef Animate(uint sk, float dt)" (animation as code, shaders/components/sgpu_anim.glsl): the
   parser wraps it in an OnAnimate the frame runs for every instance before the OnUpdates */
enum { COMP_EV_START = 0, COMP_EV_FIXED = 1, COMP_EV_UPDATE = 2, COMP_EV_DESTROY = 3, COMP_EV_PHYSICS = 4, COMP_EV_ANIMATE = 5, COMP_EV_COUNT = 6 };
#define COMP_STEP_PUSH_BYTES 16
extern const char* const comp_event_names[COMP_EV_COUNT];   /* "OnStart", ... */

typedef enum comp_base { COMP_FLOAT, COMP_INT, COMP_UINT, COMP_BOOL } comp_base;

typedef struct comp_type_info {
    const char* name;      /* as written: float, vec3, Entity, ... */
    const char* glsl;      /* GLSL type */
    comp_base   base;
    uint32_t    comps;     /* scalar components */
    uint32_t    align, size;
    int         texture;   /* COMP_TEX_*: a texture property (stored as a uint slot of the bound texture array) */
} comp_type_info;
enum { COMP_TEX_NONE = 0, COMP_TEX_IMAGE = 1, COMP_TEX_DATA = 2 };   /* Texture (png/jpg/tga, RGBA8 UNORM), DataTexture (.bin RGBA32F) */
#define COMP_MAX_TEXTURES 256  /* slots of the texture array (set 1, binding 0); slot 0 = 1x1 black stand-in */
#define COMP_TEX_WORDS (COMP_MAX_TEXTURES / 64)  /* 64-bit words of a slot mask */
const comp_type_info* comp_find_type(const char* name);

typedef struct comp_attr {
    char name[32];
    int  argc;
    char args[4][160];
    bool is_string[4];
} comp_attr;

typedef struct comp_field {
    char  name[COMP_NAME_MAX];
    const comp_type_info* type;
    uint32_t array_len;          /* 0 = not an array */
    uint32_t dims[4], dim_count; /* [Shape( 4, 24 )]: the factors its length was written as (GPU# [Size( Seats * Things )]), for what is put back into it */
    bool  property, state;
    comp_attr attrs[COMP_MAX_ATTRS];
    int   attr_count;
    double def[COMP_MAX_VALUES];  /* default (flattened components), zero when absent */
    uint32_t def_count;           /* comps * max(1, array_len) */
    bool  has_default;
    char  def_text[256];          /* texture fields: the default path (without quotes) */
    int   line;
    uint32_t offset, stride, size;   /* std430 within SgComp_<Type> */
    bool  owner;                  /* [Owner]: the player slot that owns the instance (int/uint scalar) */
    bool  predicted;              /* [Predicted]: the owning client keeps its own value over snapshots */
    float tolerance;              /* [Predicted(Tolerance = x)], 0 = none */
    bool  local;                  /* [Local]: per machine, in the type's local buffer (offset within SgCompL_<Type>) */
    bool  buffer;                 /* [Buffer]: array_len elements per instance in the type's buffer blocks (offset = within
                                     the instance's block of comp_file.buffer_size bytes); never replicated: kernels' bulk data */
    bool  shared;                 /* [Shared]: a workgroup array of the type's kernels (not stored; a private array elsewhere) */
    bool  cpu_owned;              /* a CPU / mixed component's field the CPU writes ([Cpu], and every field of a CpuComponent):
                                     uploaded to the GPU record; the others are the GPU's, read back into the CPU's copy */
    /* networking (docs/multiplayer.md): [Sync] flags and the type's own hash field */
    bool  interpolate;            /* [Interpolate] (GPU# [Sync( SyncFlags.Interpolate )]): remote machines blend snapshots */
    bool  from_owner;             /* [FromOwner]: the instance's [Owner] machine is the authority for it */
    bool  reliable;               /* [Reliable]: every change delivered in order instead of the newest value */
    bool  net_hash;               /* [NetHash]: a uint [State] the type keeps as its own state hash (comp_file.hash_word) */
    float sync_rate;              /* [SyncRate(n)]: snapshots per second at most (0 = the type's / project's) */
} comp_field;

/* Attributed functions: [Message], [Rpc(To)], [Draw(...)] */
#define COMP_MAX_METHODS   96     /* (the kernels among them: COMP_MAX_KERNELS) */
#define COMP_MAX_PARAMS    8
#define COMP_MSG_ARG_WORDS 11     /* packed argument words of one message record */
#define COMP_MSG_WORDS     16     /* one inbox record: 64 bytes (comp_codegen.c, "Messages") */
enum {
    COMP_METHOD_MESSAGE = 1,      /* [Message] void M(args): same machine, applied before the next tick */
    COMP_METHOD_RPC,              /* [Rpc(To = ...)] void M(args): the machines `To` names, applied before their next tick */
    COMP_METHOD_DRAW_VERTEX,      /* [Draw(Field)] SgVertexOut F(SgVertex v) */
    COMP_METHOD_DRAW_PIXEL,       /* [Draw(Field)] vec4|vec3 F(SgSurface s) */
    COMP_METHOD_DRAW_RAY,         /* [Draw] bool F(vec3 ro, vec3 rd, inout float hitT, inout vec3 color) (an OnRenderPixel) */
    COMP_METHOD_DRAW_SCREEN,      /* [Draw(AfterLighting)] vec4|vec3 F(SgScreenPixel px) */
    COMP_METHOD_KERNEL,           /* [Kernel(Threads = n, Local = 64, Stage = Tick, Count = Field)] void K([uint id]) */
    COMP_METHOD_DRAW_BOUNDS,      /* [Draw(Field)] SgGeometryBounds F(SgGeometryBounds bounds) */
};
/* kernel stages: when a type's kernels run (comp_module.c "kernels") */
enum { COMP_STAGE_TICK = 0,       /* every tick after OnFixedUpdate, before the project's tick passes and physics */
       COMP_STAGE_AFTER_PHYSICS,  /* every tick after the physics step */
       COMP_STAGE_FRAME,          /* every frame after OnUpdate, before the frame passes and rendering */
       COMP_STAGE_AFTER_OPAQUE,   /* inside every main render after the opaque pass (scene hook after_opaque): reads the
                                     G-buffer / history through the view set; Threads = 0: one thread per pixel */
       COMP_STAGE_PRELUDE,        /* gsc-generated: every frame after the Frame kernels (and in edit mode), before rendering:
                                     the frame invariants graphics programs load instead of recomputing per pixel */
       COMP_STAGE_COUNT };
enum { COMP_RPC_ALL = 0, COMP_RPC_OWNER = 1, COMP_RPC_OTHERS = 2, COMP_RPC_HOST = 3 };
typedef struct comp_param { char name[COMP_NAME_MAX]; const comp_type_info* type; uint32_t word; } comp_param;
typedef struct comp_method {
    char name[COMP_NAME_MAX];
    int  kind;                    /* COMP_METHOD_* */
    int  line;
    int  rpc_to;                  /* COMP_RPC_* */
    bool unreliable;              /* [Rpc(To, Unreliable)]: sent as a datagram, may be lost (GPU# Reliable = false) */
    char target[COMP_NAME_MAX];   /* mesh draw hooks: the Entity field naming the drawn mesh ("" = this GameObject) */
    int  target_field;            /* its index in fields (-1 = own entity) */
    bool vec3_result;             /* pixel / screen hooks returning vec3 instead of vec4 */
    bool two_sided;               /* mesh hooks: [Draw(Field, TwoSided)] draws back faces too (sgFrontFacing tells them apart) */
    int  trace;                   /* mesh hooks: [Draw(Field, Trace)] 1 / Trace = false -1 / unset 0 (the ray scene) */
    bool deferred;                /* mesh pixel hooks: [Draw(Field, Deferred)] shade once per pixel in a screen pass */
    comp_param params[COMP_MAX_PARAMS];
    uint32_t param_count, arg_words;
    uint32_t id;                  /* message/rpc: method id within the type (0..message_count-1, file order) */
    bool synthetic;               /* generated by the engine (the OnCollisionStart/Stop messages): not in the schema */
    /* [Kernel]: threads per instance (the dispatch), workgroup size, stage, the int/uint field limiting the live threads
       (-1 = none), whether the function takes the thread index */
    uint32_t threads, local;
    int      stage;
    char     count_name[COMP_NAME_MAX];
    int      count_field;
    bool     takes_id;
} comp_method;

typedef struct comp_file {
    char  name[COMP_NAME_MAX];   /* type name = file name without .glsl */
    uint32_t type_id;            /* stable id (comp_discover, COMP_TYPE_IDS_FILE): its table row, Find and message tags */
    char  path[1024];            /* absolute */
    char  rel[512];              /* as shown in diagnostics (relative to the project, '/') */
    char  title[128], category[128], icon[64], description[256];
    int   order;
    bool  has_event[COMP_EV_COUNT];
    bool  has_render;            /* renders per pixel: OnRenderPixel and/or [Draw] ray functions */
    bool  uses_opaque_depth;     /* opts traced draws into current-camera opaque mesh distance */
    bool  has_render_fn;         /* bool OnRenderPixel(vec3 ro, vec3 rd, inout float hitT, inout vec3 color) */
    bool  has_textures;          /* a Texture / DataTexture field */
    bool  continues;             /* the file calls sgContinueRay (continuation rays: lenses, portals) */
    bool  has_up;                /* vec3 OnUpAt(vec3 pos, out float weight): the editor's Surface Up camera */
    bool  has_audio;             /* vec2 OnAudio(float t): a procedural stereo voice rendered on the GPU (comp_audio_code) */
    bool  has_particle;          /* void OnParticle(inout SgParticle p): per particle of this GameObject's emitters (comp_particle_code) */
    bool  has_collision[2];      /* void OnCollisionStart / OnCollisionStop(SgCollision c): synthetic messages (comp_parse.c) */
    bool  uses_contacts;         /* the file walks the contact list (sgContactFirst, Physics.Contacts): events stay on */
    bool  has_body_hook;         /* void OnPhysicsBody(uint body): one thread per (dynamic body, instance) every substep */
    bool  has_body_bounds;       /* bool PhysicsBodyBounds(out vec3 mins, out vec3 maxs): OnPhysicsBody's cull box */
    bool  has_should_draw;       /* bool ShouldDraw(): the type's screen / traced passes run while one instance says so */
    bool  has_trace_bounds;      /* bool TraceBounds([int part,] out vec3 mins, out vec3 maxs): its traced draws' world box */
    bool  trace_parts;           /*   the (int part, ...) form: up to COMP_TRACE_PARTS boxes per instance */
    bool  uses_barrier;          /* the file calls barrier() / sgBarrier(): kernels keep every thread of a started group */
    bool  uses_gbuffer;          /* reads the scene's G-buffer / history (sgSceneNormal, sgScenePreviousColor, ...) or has
                                    AfterOpaque kernels: the scene's G-buffer mode (sg_scene_set_gbuffer) */
    bool  uses_ray;              /* traces the ray scene (sgSceneTrace / sgSceneOccluded): sg_scene_set_ray_tracing */
    uint32_t kernel_count;       /* [Kernel] methods */
    uint32_t buffer_size;        /* [Buffer] fields: bytes of one instance's block (256-aligned, 0 = none) */
    uint64_t buffer_hash;        /* their layout (blocks are kept across rebuilds while it matches) */
    uint32_t shared_bytes;       /* [Shared] fields */
    comp_field* fields; uint32_t field_count;
    comp_method* methods; uint32_t method_count;   /* [Message] / [Rpc] / [Draw] functions, file order */
    uint32_t message_count;      /* [Message] + [Rpc] methods (ids 0..message_count-1) */
    bool  has_draw_ray;          /* [Draw] bool F(ro, rd, hitT, color) functions (has_render is set too) */
    bool  has_screen;            /* [Draw(AfterLighting)] screen hooks */
    bool  has_mesh_draw;         /* [Draw(Field)] vertex / pixel hooks */
    char* code;                 /* the file with field declarations blanked (line numbers preserved) */
    bool  is_component;
    uint32_t struct_size, struct_align;
    uint32_t local_size, local_count;   /* [Local] fields: SgCompL_<Type> (std430), never replicated */
    uint64_t layout_hash;
    /* owner prediction (net): owner_word = word index of the [Owner] field in the record (UINT32_MAX = none);
       predict_mask = 1 bit per 32-bit word of the record (struct_size / 4 words), set for [Predicted] words */
    uint32_t owner_word;
    bool     owner_signed;
    uint32_t predict_mask[(COMP_PREDICT_WORDS + 31) / 32];
    uint32_t predicted_words;
    uint64_t mtime;
    /* compile only what the scene uses (comp_module.c load_types_ex): no instance of this type in the scene when its
       programs were built, so none were (no pipelines; its instances never dispatch). An instance appearing later
       reloads the types with it compiled (comp_update). */
    bool     lazy_skip;
    /* A CPU component ("//@ cpu": a GPU# class deriving from CpuComponent). Its code is compiled for the CPU
       (comp_cpu.c): cpu_code is the file with the field declarations blanked, cpu_event which lifecycle functions it
       has. To the GPU side it is a type with the same fields (mirrored from the CPU every tick, so GPU components read
       them through the usual accessors) whose only code applies the transform the CPU set (comp_parse.c cpu_split). */
    bool     cpu;
    bool     cpu_event[COMP_EV_COUNT];
    /* animation as code: the file has an Animate function; the scratch its instances get ("//@ anim joints=96 poses=8") */
    bool     has_anim;
    uint32_t anim_joints, anim_poses;
    char*    cpu_code;
    /* A mixed component ("//@ mixed": a GPU# class deriving from MixedComponent): cpu is set too. The whole file is
       both codes: the C++ build defines SGPU_CPU and calls OnCpuStart / OnCpuFixedUpdate / OnCpuUpdate, the shaders
       don't and run the usual functions; each side leaves the other's code out with #ifdef / #ifndef SGPU_CPU. */
    bool     mixed;
    /* networking ("//@ net <mode> [keeplocal] [rate=N] [radius=N] [relevance=M]", docs/multiplayer.md) */
    int      net_mode;           /* COMP_NET_* (DEFAULT = the project's sgpu.net.mode) */
    bool     net_keep_local;     /* rollback keeps this machine's [Local] fields when it rewinds */
    float    net_rate, net_radius;
    char     net_relevance[COMP_NAME_MAX];   /* bool M(int slot): state-sync relevancy per client ("" = everyone) */
    uint32_t hash_word;          /* the [NetHash] field's word in the record (UINT32_MAX = none): rollback hashes it */
    /* the project's [NetInput] struct, on gsc's synthetic SgNetCapture type ("//@ netinput Name words=W bits=B fields=...") */
    char*    net_input;          /* the directive's text after "netinput " (NULL = none) */
    uint32_t net_input_words, net_input_bits;
} comp_file;
enum { COMP_NET_DEFAULT = 0, COMP_NET_ROLLBACK = 1, COMP_NET_SYNC = 2, COMP_NET_LOCAL = 3 };

/* Parses one file. Errors/warnings are appended to diag as "rel:line: error|warning: message". Returns SG_OK or
   SG_ERROR_COMPILE (the file is unusable). out must be freed with comp_file_free. */
sg_result comp_parse_file(const char* path, const char* rel, comp_file* out, sg_str* diag);
sg_result comp_parse_text(const char* text, const char* name, const char* rel, comp_file* out, sg_str* diag);
void      comp_file_free(comp_file* f);
/* Schema JSON object of a parsed file (fields, types, defaults, attributes, metadata, events). */
cJSON*    comp_schema(const comp_file* f);

/* Writes a field's default (or a JSON value, when value != NULL) into an instance image at f->offset. Returns false
   (and appends a warning) when the JSON value does not fit the field. */
bool      comp_write_value(const comp_field* f, const cJSON* value, uint8_t* instance, sg_str* diag, const char* where);
cJSON*    comp_read_value(const comp_field* f, const uint8_t* instance);

/* ------------------------------------------------------------ code generation */
#define COMP_HEADER_BYTES 16   /* uint _sgEntity, _sgSlot, _sgFlags, _sgUser */
#define COMP_FLAG_ALIVE   1u
#define COMP_FLAG_ENABLED 2u
#define COMP_FLAG_STARTED 4u
#define COMP_FLAG_DESTROY 8u

/* Shared GLSL for all types (structs, buffer references, accessors), appended to the module GLSL. */
char* comp_shared_glsl(comp_file* const* types, uint32_t count);
/* A program's final source (takes it) without the comp_shared_glsl blocks of types it never names (comp_codegen.c):
   the source, and so the SPIR-V cache key, stays the same when unrelated types change. */
char* comp_prune_shared(char* source);
/* Module-side prefix of one (type, event) program (implicit members, field macros) and its pass code (user code + the
   entry point). Both malloc'd. */
char* comp_program_prefix(comp_file* const* types, uint32_t count, uint32_t self);
char* comp_program_code(const comp_file* t, uint32_t self, int event);
/* OnRenderPixel: the fragment program's module-side prefix (comp_program_prefix + frame constants, sun/camera helpers,
   sgPixelAngle) and its code (user code + main()). Both malloc'd. */
char* comp_render_prefix(comp_file* const* types, uint32_t count, uint32_t self);
char* comp_render_code(const comp_file* t, uint32_t self);
char* comp_render_resolve_code(const comp_file* t, uint32_t self);
/* Fused traced passes (comp_codegen.c "fused traced programs"): the traced types list[0..n) (render order) in one
   fragment program per accumulation level, same results as one pass per type. Prefix (with the module GLSL) + code;
   NULL when a type cannot be fused (hand-written GLSL without //@item markers) or n < 2. Push: render_push + the draw
   gate address (COMP_FUSED_PUSH_BYTES); mode | COMP_RP_GATED skips asleep types at level 0 like their gated draws. */
#define COMP_RP_GATED 128u
#define COMP_FUSED_MAX 16
#define COMP_FUSED_PUSH_BYTES 32
bool  comp_render_fusable(comp_file* const* types, const uint32_t* list, uint32_t n);
char* comp_render_fused_prefix(comp_file* const* types, uint32_t count, const uint32_t* list, uint32_t n);
char* comp_render_fused_code(comp_file* const* types, uint32_t count, const uint32_t* list, uint32_t n);
/* a group of the render list starting at index base (its first type gets FIRST only when base = 0; gate records by base + j) */
char* comp_render_fused_code_ex(comp_file* const* types, uint32_t count, const uint32_t* list, uint32_t n, uint32_t base);

/* OnUpAt: a compute program (comp_program_prefix + this), one thread per instance, writing vec4(up * weight, weight)
   to a buffer (push constants: COMP_UP_PUSH_BYTES, comp_codegen.c SgUpPush). */
char* comp_up_code(const comp_file* t, uint32_t self);
#define COMP_UP_PUSH_BYTES 32
/* program kinds of comp_prefix_ex (what the generated prefix declares) */
enum { COMP_PROG_COMPUTE = 0, COMP_PROG_RENDER_PIXEL, COMP_PROG_MESH_VERTEX, COMP_PROG_MESH_FRAGMENT, COMP_PROG_SCREEN, COMP_PROG_AUDIO, COMP_PROG_MESH_SHADOW, COMP_PROG_MESH_BOUNDS, COMP_PROG_MESH_DEPTH,
       COMP_PROG_KERNEL_VIEW,     /* an AfterOpaque kernel: compute + the frame constants (29) + the view set (set 2) */
       COMP_PROG_MESH_DEFORM };   /* a vertex hook run as compute into the ray scene's deformed vertices (comp_mesh_deform_code) */
/* Code generation options of the programs compiled next (comp_module.c sets them before compiling a type set):
   gbuffer = the scene's G-buffer mode (mesh / traced draws write it; screen / AfterOpaque programs get the view set),
   ray_query = the project traces and the device has ray queries (GL_EXT_ray_query, #version 460). */
void  comp_codegen_options(bool gbuffer, bool ray_query);
bool  comp_codegen_gbuffer(void);
char* comp_prefix_ex(comp_file* const* types, uint32_t count, uint32_t self, int mode);
/* [Draw(Field)] mesh hooks: per (type, target) a claim program (compute, comp_shared_glsl only: writes the scene's claim
   buffer, push COMP_CLAIM_PUSH_BYTES), and a vertex / fragment program pair (COMP_PROG_MESH_* prefixes, push
   COMP_DRAW_PUSH_BYTES; shadows reuse the vertex program and evaluate pixel cutouts in a depth-only fragment). vertex_method / pixel_method: index into
   t->methods or -1 (pass-through vertex, sgLightingStandard pixel). */
char* comp_claim_code(const comp_file* t, uint32_t self, int target_field);
char* comp_mesh_vertex_code(const comp_file* t, uint32_t self, int vertex_method);
#define COMP_HOOK_CLOCK 1      /* comp_hook_motion_inputs: reads iTime */
#define COMP_HOOK_INSTANCE 2   /* reads the instance transform or the vertex position / normal */
int comp_hook_motion_inputs(const comp_file* t, int vertex_method);
/* [Draw(Field, Trace)] vertex hooks: a compute program (COMP_PROG_MESH_DEFORM prefix) running the hook for one thread per
   (vertex, record) into world-space vertices (internal space, 8 floats) of the ray scene's deformed instances; dispatched
   (ceil(max vertices / 64), records, 1) with push COMP_DEFORM_PUSH_BYTES. Records: two uvec4 (slot, instance, vertex count,
   first output vertex; source vertices' address lo, hi (0: the scene vertex buffer at the mesh's offset), 0, 0). */
char* comp_mesh_deform_code(const comp_file* t, uint32_t self, int vertex_method);
#define COMP_DEFORM_PUSH_BYTES 56
#define COMP_RAY_RECORD_WORDS 8u
#define COMP_RAY_RECORD_BYTES 32u
/* Virtual-geometry vertex cache (SG_VG_SELECT_SHADE): the vertex hook once per cached procedural tile vertex, COMP_PROG_MESH_DEFORM
   prefix and push (records = the variant's queued vertex-cache slots, out_vertices = slot 0 in the page pool) */
char* comp_vg_shade_code(const comp_file* t, uint32_t self, int vertex_method);
char* comp_mesh_fragment_code(const comp_file* t, uint32_t self, int pixel_method, bool shadow);
char* comp_mesh_depth_code(const comp_file* t, uint32_t self, int pixel_method);
/* Debug-only coverage fragment; depth prefix preceded by scene/scene_vg_debug.glsl in module GLSL,
   unchanged vertex shader, draw_info.y indexes binding 27. */
char* comp_mesh_debug_code(const comp_file* t, uint32_t self, int pixel_method);
/* [Draw(Deferred)] pixel hooks. Capture (COMP_PROG_MESH_DEPTH prefix): the hook's coverage, then the pixel's inputs into
   the capture attachments (COMP_CAPTURE_*). Resolve (COMP_PROG_MESH_FRAGMENT prefix, a fullscreen pass with the opaque
   formats): the inputs of the pixels the variant won, read back at bindings COMP_BINDING_CAPTURE + 0..7, the
   hook in full 2x2 quads (a quad lane it didn't win extrapolates a won neighbour's inputs along that pixel's
   triangle, as a helper lane would), the forward outputs. */
char* comp_mesh_capture_code(const comp_file* t, uint32_t self, int pixel_method, uint32_t variant);
char* comp_mesh_resolve_code(const comp_file* t, uint32_t self, int pixel_method, uint32_t variant);
/* One RGBA32UI array image (float words as bits), binding 32; layers: world.xyz + uv.x, normal.xyz + uv.y,
   ids + flags, velocity, then the screen gradients d/dx world + d/dx uv.x, d/dy world + d/dx uv.y,
   d/dx normal + d/dy uv.x, d/dy normal + d/dy uv.y (attachments 0..7 of the capture pass, one view per layer) */
#define COMP_BINDING_CAPTURE 32
#define COMP_CAPTURES 8
#define COMP_CAPTURE_FORMAT VK_FORMAT_R32G32B32A32_UINT
/* After the capture a small compute pass marks the COMP_DEFER_TILE-square screen tiles holding a captured pixel (one
   uint each, comp_defer_tile_mask_code; binding 40 in the resolve); the resolve draws one quad per marked tile
   (comp_defer_tile_vertex_code), so the rest of the screen costs no fragments. */
#define COMP_BINDING_TILE_MASK 40
#define COMP_DEFER_TILE 8
char* comp_defer_tile_vertex_code(void);
char* comp_defer_tile_mask_code(void);   /* binding 0 the capture image, 1 the mask; push: width, height, all */
/* Compute selection variant, COMP_PROG_MESH_BOUNDS prefix; 24-byte sg_vg_select_push. Missing bounds on a
   deformed vertex program fail open; rigid programs retain the package bounds. */
char* comp_geometry_select_code(const comp_file* t, uint32_t self, int bounds_method, bool has_vertex_deformation);
/* [Draw(AfterLighting)] screen hooks: a fullscreen fragment program per type (COMP_PROG_SCREEN prefix), drawn by the
   scene's post hook from the lit HDR image (binding COMP_BINDING_SCENE_COLOR, depth COMP_BINDING_SCENE_DEPTH) */
char* comp_screen_code(const comp_file* t, uint32_t self);
/* Fused screen passes (comp_codegen.c "fused screen programs"): the screen types list[0..n) in one fullscreen program,
   px.color chained in registers; base = the group's first index in the screen list (its gate words). A type that
   samples the scene colour (comp_screen_reads_color) may only start a group. Push: the gate address (uvec2, 0 = all
   draw) + 8 bytes (COMP_SCREEN_FUSED_PUSH_BYTES). NULL when n < 1 or a type is hand-written GLSL. */
#define COMP_SCREEN_FUSED_PUSH_BYTES 16
bool  comp_screen_fusable(const comp_file* t);
bool  comp_screen_reads_color(const comp_file* t);
char* comp_screen_fused_prefix(comp_file* const* types, uint32_t count, const uint32_t* list, uint32_t n);
char* comp_screen_fused_code(comp_file* const* types, uint32_t count, const uint32_t* list, uint32_t n, uint32_t base);
#define COMP_BINDING_SCENE_COLOR 27
#define COMP_BINDING_SCENE_DEPTH 28
#define COMP_CLAIM_PUSH_BYTES 16
#define COMP_DRAW_PUSH_BYTES  72
#define COMP_BINDING_SHADOW_MAP 30   /* mesh fragment programs: the scene's sun shadow map */
#define COMP_BINDING_MATERIAL_TEX 31 /* mesh fragment programs: the scene's base colour texture array (BC1 sRGB) */
#define COMP_BINDING_MATERIAL_NORMAL_TEX 33 /* the normal map array (BC5 xy) */
#define COMP_BINDING_MATERIAL_ORM_TEX 34    /* the occlusion-roughness-metalness array (BC1 linear); emissive maps are base-array layers */
#define COMP_MAX_VARIANTS 12         /* = SG_SCENE_MAX_DRAW_VARIANTS */
/* [Message] / [Rpc]: a type's apply program (one thread per instance: its messages in key order) and the link program
   (one thread per record: pushes it onto its target's list), both compute programs built with comp_program_prefix /
   comp_shared_glsl. */
char* comp_message_code(const comp_file* t, uint32_t self);
char* comp_link_code(void);
/* OnCollisionStart / OnCollisionStop: the collide program (compute, comp_shared_glsl of all types + this; push
   COMP_COLLIDE_PUSH_BYTES = the physics contact events buffer address), one thread per contact / stop record */
char* comp_collide_code(comp_file* const* types, uint32_t count);
#define COMP_COLLIDE_PUSH_BYTES 16
#define COMP_CONTACT_CAPACITY   2048   /* contact records per physics step (sg_physics_set_contact_events) */
#define COMP_MSG_CAPACITY  4096   /* records per inbox (two inboxes, ping-pong per tick) */
#define COMP_RPC_CAPACITY  512    /* outgoing RPC records per frame */
#define COMP_MSG_BYTES     (COMP_MSG_WORDS * 4)
/* OnAudio: a compute program (COMP_PROG_AUDIO prefix + this), one thread per sample of the block looping over the
   type's instances in index order, writing (first type of the block) or adding the stereo mix into the output
   (push constants COMP_AUDIO_PUSH_BYTES, comp_codegen.c SgAudioPush). Fields read in OnAudio are a private copy
   blended from the previous block's values to the current ones; per instance an aux record (oscillators, previous
   position) ping-pongs between two halves of a buffer (COMP_AUDIO_AUX_BYTES per instance and half). */
char* comp_audio_code(const comp_file* t, uint32_t self);
#define COMP_AUDIO_PUSH_BYTES 64
#define COMP_AUDIO_AUX_BYTES  64
#define COMP_AUDIO_OSC        4      /* sgOsc oscillators per instance */
/* pipelines per type beside the lifecycle events: 0/1 OnRenderPixel, 2 OnUpAt, 3 messages, 4 screen hooks, 5 OnAudio,
   6 OnParticle, 7 OnPhysicsBody, 8 the draw gate, 9 the trace bounds */
#define COMP_RPIPES 10
/* [Kernel] k (method index) of a type: a compute program (comp_program_prefix + this) with local_size = its Local,
   dispatched (ceil(threads / local), instances, 1): gl_WorkGroupID.y is the instance. No push constants. */
char* comp_kernel_code(const comp_file* t, uint32_t self, uint32_t method);
/* Generic 64-thread reduction of live Count fields into one indirect dispatch record. No user code is invoked. */
char* comp_kernel_args_code(void);
#define COMP_KERNEL_ARGS_PUSH_BYTES 56
#define COMP_KERNEL_INDIRECT_MIN_GROUPS 256u
/* OnPhysicsBody: one thread per (body slot, instance), dispatched (ceil(slots / 64), instances, 1) in the physics substep
   hook with the OnPhysicsStep push constants; dynamic bodies inside PhysicsBodyBounds (if any) get the call */
char* comp_body_code(const comp_file* t, uint32_t self);
/* The draw gate of a type with screen or traced draws: one thread per instance; an alive, enabled instance whose
   ShouldDraw() (if any) returns true sets the type's gate word (push COMP_GATE_PUSH_BYTES = gate buffer address, word).
   The args program (comp_gate_args_code, shared GLSL only; push = gate address, screen type count, traced type count)
   turns the words into the passes' indirect draw arguments (comp_module.c "draw gate"). */
char* comp_gate_code(const comp_file* t, uint32_t self);
char* comp_gate_args_code(void);
#define COMP_GATE_PUSH_BYTES 16
/* Trace bounds: screen culling of the traced draws (SGPU_TRACE_BOUNDS=0 turns it off). In each render's prepare hook
   (after the GPU camera; the dispatches overlap the shadow pass), one workgroup of 64 per (alive, enabled instance, part)
   of a traced type with TraceBounds (COMP_PROG_KERNEL_VIEW prefix: this render's camera) evaluates the box (every lane
   the same), projects it to a pixel rect (the box clipped to the space in front of the eye; nothing when wholly behind
   it) and ORs the rect's 16 x 16 pixel tiles into the type's mask (its slot = its render list index), the lanes sharing
   the words; the masks of the types without TraceBounds are all set. Before the camera level the tiles program
   (comp_trace_tiles_code, shared GLSL only; one thread per tile) writes each tile's word: bit k = slot k draws here (its
   tile is set and it runs: not gated off), bits 24.. = the first such slot (0 where none does). That type starts the
   accumulators at the tile; the types before it and the types that don't draw there skip it. Exact: a type draws
   nothing outside its boxes, so the passes skipped would have changed nothing (tiles are even-aligned: a 2 x 2 quad is
   never split). The tiles program also reduces, per slot, the rect of the tiles its pass runs on (where it starts the
   accumulators or draws after the type that does), and the per-type passes draw just that rect: their vertex program
   (comp_trace_vertex_code) makes two triangles of it, so the rest of the screen launches no pixel of the pass at all.
   In the per-view args buffer from word COMP_TRACE_BASE: [0] the view's width | height << 16, from COMP_TRACE_RECTS the
   rects (4 words per slot: max(~x0), max(~y0), max(x1 + 1), max(y1 + 1) in tiles), from COMP_TRACE_MASKS the masks
   (slot * R * rows + row * R + column, R = ceil(tiles per row / 32) words per tile row); rects and masks are cleared
   after the camera level; then the tile words (row * tiles per row + column).
   Render lists of at most COMP_TRACE_TYPES types. Push: the bounds program COMP_TRACE_PUSH_BYTES (masks address, slot,
   flags: 1 = unrolled view, 2 = SGPU_TRACE_BOUNDS=empty), the tiles program COMP_TRACE_TILES_PUSH_BYTES (words address,
   the draw gate's address or 0, list length, width | height << 16). */
char* comp_trace_bounds_code(const comp_file* t, uint32_t self);
char* comp_trace_tiles_code(void);
char* comp_trace_vertex_code(void);
#define COMP_TRACE_PUSH_BYTES        16
#define COMP_TRACE_TILES_PUSH_BYTES  24
#define COMP_TRACE_TYPES             24u
#define COMP_TRACE_PARTS             64u      /* boxes per instance of the TraceBounds(int part, ...) form */
#define COMP_TRACE_BASE              8u       /* first word in the args buffer (after the two continuation draw records) */
#define COMP_TRACE_RECTS             4u       /* from COMP_TRACE_BASE: [0] the view's size, then the slots' pass rects */
#define COMP_TRACE_MASKS             (COMP_TRACE_RECTS + 64u * 4u)   /* the masks */
/* the mask words of one type, and the words of the trace bounds in all, for a view of w x h pixels */
#define COMP_TRACE_SLOT_WORDS(w, h)  (((((w) + 15u) / 16u + 31u) / 32u) * (((h) + 15u) / 16u))
#define COMP_TRACE_WORDS(w, h)       (COMP_TRACE_MASKS + 64u * COMP_TRACE_SLOT_WORDS(w, h) + (((w) + 15u) / 16u) * (((h) + 15u) / 16u))
/* OnParticle: a compute program (comp_program_prefix + this), one thread per particle pool slot; a particle whose
   emitter's entity has an instance of the type runs the type's OnParticle on it (src/particles; push constants
   COMP_PARTICLE_PUSH_BYTES = shaders/particles/sgpu_particle_hook.glsl SgParticleHookPush) */
char* comp_particle_code(const comp_file* t, uint32_t self);
#define COMP_PARTICLE_PUSH_BYTES 48
/* Binding of the render program beyond the game layout (module range; the table is 24). */
/* scene frame constants (uniform) of render programs. Above SG_BINDING_MAX (render programs only, never in the game
   layout): at 29 it shared the module range (24..31) with the acoustics module's info buffer (also 29), and in every
   render program of a project with acoustics the frame read the acoustics buffer: viewport, camera and projection 0
   (screen draws' px.Uv, Scene.Resolution, Render.WorldToScreen). */
#define COMP_BINDING_FRAME   35
/* GPU#'s frame invariants in the scene's frame user words (scene.h SG_SCENE_FRAME_USER_BYTES): a fixed window of words per
   stable type id */
#define COMP_FRAME_USER_WORDS_PER_TYPE 128u
#define COMP_FRAME_USER_TYPES          (32768u / 4u / COMP_FRAME_USER_WORDS_PER_TYPE)
/* render program push constants: mode = ray level (bits 0-1) | COMP_RP_* */
#define COMP_RP_FIRST   4u    /* first rendering type of the level: start from nothing */
#define COMP_RP_DIRECT  8u    /* the only pass: trace and write the scene targets */
#define COMP_RP_RESOLVE 16u   /* no tracing: composite the accumulated levels into the scene targets */
#define COMP_RP_CONT    32u   /* continuation rays are on (some type calls sgContinueRay) */
#define COMP_RP_UNROLLED 64u  /* the view asks for unrolled layouts (sgViewUnrolled, editor Scene view option) */
#define COMP_RAY_LEVELS 3     /* camera ray + 2 continuation levels */
/* accumulator planes (one vec4 per pixel each): 0 colour0+hitT, 1 entity/flags (uvec4), 2 colour1, 3 colour2,
   4..6 continuation from level 0 (ro + pending, rd, throughput), 7..9 from level 1 */
#define COMP_ACC_PLANES_LITE 2
#define COMP_ACC_PLANES      10
/* G-buffer mode: one more plane after them, the camera ray's surface (uvec4: oct normal 16:16, albedo rgba8 with a = lit,
   roughness / metalness unorm16, 0) */
#define COMP_ACC_GPLANE_LITE 2
#define COMP_ACC_GPLANE      10

/* Stable component type ids: <components dir>/component-ids.json maps every type name ever discovered to its id, append-only
   (removed types keep theirs, so a later type never reuses it; a renamed type is a new type unless its entry is renamed
   too). The generated GLSL addresses component storage by these ids (table rows, T_Find, message tags), so adding or
   removing a type leaves the other types' programs unchanged. A missing file starts from the alphabetical order (the
   index every type had before the registry); new names are appended in alphabetical order. The file belongs to the
   project's sources (editor, player, exports and network peers must agree on it). Ids stay below COMP_MAX_TYPE_ID:
   messages carry the sender type in 12 bits (0xFFE = collision events, 0xFFF = a hand-written pass). */
#define COMP_TYPE_IDS_FILE "component-ids.json"
#define COMP_MAX_TYPE_ID 4094u
/* table rows the types use (highest id + 1): SG_COMP_TYPE_COUNT */
uint32_t comp_type_rows(comp_file* const* types, uint32_t count);

/* Discovers component files under dir (recursively). rel_prefix is prepended to relative paths for diagnostics.
   Non-component .glsl files (shared includes) are skipped. Types are sorted by name and get their stable ids (above). */
sg_result comp_discover(const char* dir, const char* rel_prefix, comp_file** out, uint32_t* count, sg_str* diag);
/* Explicit compiler path for CPU-only precompilation, which has no context/process tool directory. */
sg_result comp_discover_with_tools(const char* dir, const char* rel_prefix, const char* tool_dir,
                                   comp_file** out, uint32_t* count, sg_str* diag);
void      comp_files_free(comp_file* files, uint32_t count);

/* ------------------------------------------------------------ runtime accessors (comp_module.c) */
/* Instance buffers of every type with instances (for net replication "components"): returns the count. */
uint32_t  sg_components_buffers(sg_game* game, sg_buffer** out, uint32_t* bytes, uint32_t max);
/* Networked input (docs/multiplayer.md): words per seat of the project's [NetInput] struct (0 = none: the raw key
   record), and one Capture() of this machine's input for local seat `seat` (0 = the first), packed into words. */
#define SG_NET_FILTER_RANGES 16
typedef struct sg_net_type_filter {
    uint32_t type_id, struct_size;
    uint32_t relevant_word;              /* UINT32_MAX = every client gets every instance */
    uint32_t range_count;
    struct { uint32_t word, words; float rate; } ranges[SG_NET_FILTER_RANGES];   /* sent at most `rate` times a second */
    uint32_t always_count;               /* [Sync( Reliable )] fields: current in every client's snapshot, relevant or not */
    struct { uint32_t word, words; } always[SG_NET_FILTER_RANGES];
} sg_net_type_filter;
uint32_t  sg_components_net_filter(sg_game* game, sg_net_type_filter* out, uint32_t max);
uint32_t  sg_components_net_input_words(sg_game* game);
uint32_t  sg_components_net_capture(sg_game* game, int32_t seat, uint32_t* words, uint32_t max_words);
/* The Texture properties' sampler array (set 1 of the component programs, COMP_MAX_TEXTURES slots) for other modules'
   pipelines that sample texture slots (the ui module's images). False when the components module isn't running. */
const char* sg_components_dir(sg_game* game);   /* the components folder, NULL without components */
bool      sg_components_textures(sg_game* game, VkDescriptorSetLayout* layout, VkDescriptorSet* set);
/* OnParticle hooks (src/particles calls these inside its simulation, in a scene render hook): whether any type has one,
   and one dispatch of each such type's program over groups x 256 particle slots with push (COMP_PARTICLE_PUSH_BYTES). */
bool      sg_components_has_particle_hooks(sg_game* game);
void      sg_components_particle_hooks(sg_game* game, VkCommandBuffer cmd, uint32_t width, uint32_t height, const void* push, uint32_t groups);
/* Every instance's values as JSON (blocking readback; tests and tools). free() the result. */
char*     sg_components_dump_json(sg_game* game);

#endif
