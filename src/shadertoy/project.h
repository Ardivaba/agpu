/*
 * project.h — Shadertoy project model: the export JSON (inline `code` or our `file` extension) parsed the same way
 * as the s&box runtime (ShadertoyDocument.FromJson) plus the "sgpu" extension blocks, and the GLSL assembly of a
 * pass (header, Common, sgpu.glsl, module GLSL, pass code, entry point) with #line markers so compiler messages
 * name the pass's own file and line.
 */
#ifndef SGPU_SHADERTOY_PROJECT_H
#define SGPU_SHADERTOY_PROJECT_H

#include "core/core.h"
#include "cJSON.h"

#define ST_MAX_PASSES 32
#define ST_MAX_BUFFERS 4
#define ST_CHANNELS 8       /* iChannel0..7 (4..7 are an extension) */
#define ST_SOUND_WIDTH 512   /* a sound block is ST_SOUND_WIDTH x ST_SOUND_ROWS samples, row by row */
#define ST_SOUND_ROWS  8
#define ST_SOUND_RATE  44100
#define ST_PATH 1024

typedef enum st_source {
    ST_CH_NONE = 0,
    ST_CH_BUFFER,     /* Buffer A..D (buffer index) */
    ST_CH_TEXTURE,    /* png/jpg, "data:file.bin", "noise:rgba:256" */
    ST_CH_CUBEMAP,
    ST_CH_VOLUME,
    ST_CH_KEYBOARD,
    ST_CH_PLAYERS,    /* extension */
    ST_CH_SCENE,      /* extension (scene module), black until then */
    ST_CH_SCENE_DEPTH,
    ST_CH_STATE,      /* extension, not supported yet: black */
} st_source;

typedef enum st_filter { ST_FILTER_NEAREST, ST_FILTER_LINEAR, ST_FILTER_MIPMAP } st_filter;

typedef struct st_channel {
    st_source source;
    int       buffer;        /* 0..3 for ST_CH_BUFFER */
    char      path[ST_PATH]; /* texture path as written in the JSON */
    st_filter filter;
    bool      repeat;
    bool      vflip;
} st_channel;

typedef enum st_kind { ST_PASS_IMAGE, ST_PASS_BUFFER, ST_PASS_COMPUTE, ST_PASS_SOUND } st_kind;

typedef struct st_pass {
    st_kind    kind;
    char       name[128];
    char       file[ST_PATH];     /* name used in #line (the pass's file, or its tab name for inline code) */
    char*      code;
    int        buffer;            /* 0..3 for buffers */
    st_channel ch[ST_CHANNELS];
    /* extensions */
    bool       tick;              /* "rate":"tick" */
    uint32_t   size[2];           /* fixed size, 0 = render resolution */
    VkFormat   format;            /* buffers: default R32G32B32A32_SFLOAT */
    uint32_t   dispatch[3];       /* compute: workgroups */
    uint32_t   threads[3];        /* compute: total threads (alternative to dispatch), 0 = unused */
    uint32_t   local[3];          /* compute: local size, default 64,1,1 */
    bool       dispatch_auto;     /* compute: one thread per pixel of the render resolution */
    bool       wants_mips;        /* buffers: some reader samples it with a "mipmap" filter */
    bool       sound_time_only;   /* sound: the old vec2 mainSound(float time) signature */
    bool       custom_main;       /* generated programs (components' OnRenderPixel): the code has its own main() */
} st_pass;

typedef struct st_project {
    char     path[ST_PATH];       /* the .json */
    char     dir[ST_PATH];        /* its folder */
    char     assets_root[ST_PATH];
    char     name[256];
    char*    description;
    char*    common;
    char     common_file[ST_PATH];
    float    resolution_scale;
    st_pass  passes[ST_MAX_PASSES];
    uint32_t pass_count;
    int      order[ST_MAX_PASSES]; /* execution order of non-image passes (buffers A..D sorted in place) */
    uint32_t order_count;
    int      image;                /* index of the Image pass, -1 for scene/component-only projects */
    int      sound;                /* index of the Sound pass ("type":"sound", vec2 mainSound(int, float)), -1 = none */
    /* legacy sound rows (top-level "events" with "buffer") */
    bool     sound_rows;
    int      sound_buffer, sound_row, sound_slots;
    /* "sgpu" block */
    bool     extended;             /* any extension present */
    double   tick_rate;
    uint32_t tick_catchup;         /* max ticks run in one frame */
    uint32_t tick_backlog;         /* a frame more than this many ticks behind runs one tick, drops the rest (0 = off) */
    uint32_t state_bytes;
    uint32_t players;
    uint32_t event_capacity;
    bool     wide_channels;        /* some pass reads iChannel4..7 */
    uint32_t wide_binding[4];      /* their bindings (free slots, set by the program before code generation) */
    cJSON*   json;                 /* the shader object (root of renderpass) */
    cJSON*   json_doc;             /* what to free */
} st_project;

/* Loads <dir>/project.json or a .json file. Errors and warnings are appended to diag as "file:line: message"
   (line 0 when unknown). Returns SG_OK, or an error with *out NULL. */
sg_result st_project_load(const char* path, const char* assets_root, st_project** out, sg_str* diag);
/* Same from JSON text; virtual_path (a .json path) gives the folder relative paths resolve against. */
sg_result st_project_load_text(const char* json, const char* virtual_path, const char* assets_root, st_project** out, sg_str* diag);
void      st_project_free(st_project* p);

/* Resolves a path from the project (texture, data file) against the project dir, the assets root and the project
   dir's parents. Returns false when not found (out holds the first candidate). */
bool st_resolve_path(const st_project* p, const char* rel, char* out, size_t cap);

/* The complete GLSL of a pass. module_glsl may be NULL. */
char* st_pass_source(const st_project* p, const st_pass* pass, const char* module_glsl);
const char* st_pass_stage(const st_pass* pass);   /* "frag" or "comp" */

/* Rewrites glslang's "ERROR: file:line: msg" lines as "file:line: error: msg". */
void st_format_diagnostics(const char* raw, sg_str* out);

/* Hash of everything that decides GPU resource layouts (buffers, sizes, formats, state, events, players). */
uint64_t st_layout_hash(const st_project* p);

const char* st_format_name(VkFormat f);

/* Text of a file embedded from shaders (by its path under shaders/ or shaders/include, or its base name), or NULL. */
const char* st_embedded_include(const char* name);

#endif
