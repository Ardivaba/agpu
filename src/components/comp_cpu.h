/*
 * comp_cpu.h — CPU components: the same component source as a GPU component, compiled as C++ into a library and
 * called once per instance on the game thread. See comp_cpu.c and src/components/README.md ("CPU components").
 */
#ifndef SGPU_COMP_CPU_H
#define SGPU_COMP_CPU_H

#include "comp.h"

/* What one call sees (SgCpuFrame in shaders/components/sgpu_cpu.hpp has the same layout). The transform is the
   GameObject's, in s&box space; the code may change it. */
typedef struct comp_cpu_frame {
    float    time, delta, tick_delta, frame_delta;
    int32_t  tick, frame, is_tick, player;
    float    position[3], pad0;
    float    rotation[4];
    float    scale[3], pad1;
    uint32_t entity, index;
    int32_t  enabled, pad2;
    const uint8_t* keys;        /* 256 held, 256 pressed, 256 toggled (0/1) */
#ifdef __EMSCRIPTEN__
    uint32_t keys_hi;           /* wasm32: pointers are 4 bytes; padded so the block is the 136 bytes of 64-bit builds */
#endif
    float    mouse[4];
    float    mouse_delta[2];
    void   (*log)(const char* text);
#ifdef __EMSCRIPTEN__
    uint32_t log_hi;
#endif
    const float* touch;         /* appended: the touch block (src/game/touch.h), SG_TOUCH_TEXELS x 4 floats */
#ifdef __EMSCRIPTEN__
    uint32_t touch_hi;
#endif
    void*  host;                /* appended: what keyboard() is called with */
#ifdef __EMSCRIPTEN__
    uint32_t host_hi;
#endif
    void   (*keyboard)(void* host, int show);   /* appended: sgShowKeyboard */
#ifdef __EMSCRIPTEN__
    uint32_t keyboard_hi;
#endif
} comp_cpu_frame;

typedef void (*comp_cpu_fn)(void* instance, comp_cpu_frame* frame);
typedef struct comp_cpu_lib comp_cpu_lib;

/* The fields every CPU component gets after its own (text appended to the file before it is parsed): the transform
   the CPU set, which the type's GPU code applies to the scene instance. */
#define COMP_CPU_FIELDS \
    "\n[State] vec3 sgCpuPosition;\n[State] vec4 sgCpuRotation;\n[State] vec3 sgCpuScale;\n[State] int sgCpuMoved;\n[State] int sgCpuStarted;\n"
/* The GPU side of that: a function the type's OnFixedUpdate / OnUpdate programs call before the event (comp_codegen.c
   comp_program_code), in the type's code so the programs write the transform back.
   sgCpuMoved is a mask of the parts the CPU side has written so far (1 position, 2 rotation, 4 scale): only those are
   applied, so a part the CPU component never wrote stays with whoever else moves the entity (a GPU component on the
   same entity, physics), and a part it wrote once is the CPU's from then on. */
#define COMP_CPU_APPLY "void sgCpuApply() { if ((sgCpuMoved & 1) != 0) Position = sgCpuPosition; if ((sgCpuMoved & 2) != 0) Rotation = sgCpuRotation; if ((sgCpuMoved & 4) != 0) Scale = sgCpuScale; }\n"
/* Animation as code on the CPU: the functions shaders/components/sgpu_anim.glsl's CPU back end calls (SgAnimHost
   there; src/scene/scene_anim.c serves them). Set once per loaded library; a library without animation ignores it. */
typedef struct comp_cpu_anim_host {
    void* ctx;
    bool     (*begin)(void* ctx, uint32_t entity, void* inst);
    bool     (*clip)(void* ctx, uint32_t clip, void* info);
    uint32_t (*rig)(void* ctx, uint32_t skeleton);
    void     (*commit)(void* ctx, uint32_t entity, const float* local12, uint32_t joints, const float* entity_trs10, float dt);
    bool     (*bone)(void* ctx, uint32_t entity, uint32_t name_hash, float* position3, float* rotation4, float* velocity3);
    bool     (*entity)(void* ctx, uint32_t entity, float* trs10);
} comp_cpu_anim_host;
void comp_cpu_set_anim_host(comp_cpu_lib* lib, void* host);
/* The CPU functions of event ev: the lifecycle names, or a mixed component's OnCpu* ones (NULL: it has none). */
const char* comp_cpu_event_name(const comp_file* f, int ev);

/* Builds (or loads from <cache_dir>/cpu/<hash>/) the library of the CPU components among types. *out = NULL when
   there are none. Compile errors go to diag as "file:line: error: ..." of the component's own file. */
sg_result   comp_cpu_load(comp_file* const* types, uint32_t count, const char* cache_dir, comp_cpu_lib** out, sg_str* diag);
/* false: CPU components can't be built here at all (a platform without the backend, a web page without the tools):
   comp_cpu_load only fails, whatever the code. */
bool        comp_cpu_available(void);
comp_cpu_fn comp_cpu_function(comp_cpu_lib* lib, const char* type, int event);
void        comp_cpu_free(comp_cpu_lib* lib);
/* The synthetic CPU component gsc writes for a project's [NetInput] struct (docs/multiplayer.md). */
#define COMP_NET_CAPTURE_TYPE "SgNetCapture"
/* Runs the [NetInput] Capture() once on this machine's input (frame: keys, touch, mouse, time; pending: the words GPU
   code set with Network.SetInputWord, or NULL) and copies max_words packed words into words. 0 = no [NetInput]. */
uint32_t    comp_cpu_net_capture(comp_cpu_lib* lib, const comp_file* f, comp_cpu_frame* frame, const uint32_t pending[8], uint32_t* words, uint32_t max_words);
/* The C++ source comp_cpu_load compiles (malloc'd): for tests and for reading. */
char*       comp_cpu_source(comp_file* const* types, uint32_t count, sg_str* diag);

#endif
