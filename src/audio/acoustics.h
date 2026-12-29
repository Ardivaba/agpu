/*
 * acoustics.h — the GPU acoustic simulation (docs/audio-design.md). Owner: acoustics.
 *
 * Module "acoustics" (order 45, acoustics_module.c): reads this frame's sound records out of the GPU event ring,
 * traces its own acoustic BVH (acoustics_geom.c builds it; shaders/engine/acoustics_*.comp trace it) and hands
 * direct / opening / early specular paths, per-band reflection histograms and the listener's late reverb to the
 * spatial renderer (spatial.h, audio-dsp).
 */
#ifndef SGPU_ACOUSTICS_H
#define SGPU_ACOUSTICS_H

#include <stdint.h>
#include <stdio.h>
#include "cJSON.h"

#define AC_BANDS          8          /* 62.5 .. 8k Hz octaves */
#define AC_MAX_SOURCES    64         /* acoustic index 0..63 (spatial.h SG_SPATIAL_MAX_SOURCES) */
#define AC_SLOTS          (AC_MAX_SOURCES + 1)   /* + the listener itself (index 64: the room's own response) */
#define AC_MAX_MATERIALS  64
#define AC_MAT_NONE       0xFFFFu
#define AC_SKIP_BIT       0x20000u   /* instance material word: "acoustic": "none", not in the acoustic scene */
#define AC_MARKED_BIT     0x40000u   /* "acousticOnly": true: heard and never seen, so it counts though it is invisible */
#define AC_MAX_BINS       512        /* histogram bins internally (5 ms: 2.56 s); audio-dsp gets <= 64 */
#define AC_TAPS           32         /* early specular candidates per source on the GPU */
#define AC_MAX_PATHS      12
#define AC_MAX_TLAS       4096       /* instances in the top level */
#define AC_SPEED          343.0f
#define AC_FIX            67108864.0f   /* 2^26: histogram fixed point (relative to the source's free-field direct energy) */

/* Event types (beside audio.h's): GPU# Acoustics.SetMaterial, Sound.SetSource, Sound.Orient, Acoustics.SetEnabled / SetQuality */
#define SG_AUDIO_EVENT_ACOUSTIC_MATERIAL 8u
#define SG_AUDIO_EVENT_ACOUSTIC_SOURCE   9u
#define SG_AUDIO_EVENT_ACOUSTIC_ORIENT   10u
#define SG_AUDIO_EVENT_ACOUSTIC_CONTROL  11u   /* a = 1 simulate / 0 free field (A/B) / 2 asleep / 3 awake (audio.h) / other keep, b = quality 0..3 / other keep */
/* b bit of a sound record whose a bits 20..31 the acoustics kernel set to the record's acoustic index */
#ifndef SG_AUDIO_ACOUSTIC
#define SG_AUDIO_ACOUSTIC               (1u << 28)   /* audio.h (audio-dsp) defines these; kept here until it does */
#define SG_AUDIO_ACOUSTIC_GEN_SHIFT     29u          /* b bits 29..31 = the index's generation & 7 */
#endif

typedef struct ac_material {
    char  name[32];
    float absorption[AC_BANDS], scattering[AC_BANDS], transmission[AC_BANDS];
} ac_material;

typedef struct ac_material_table { ac_material m[AC_MAX_MATERIALS]; uint32_t count; } ac_material_table;

void     ac_materials_defaults(ac_material_table* t);
void     ac_materials_from_project(ac_material_table* t, const cJSON* materials);   /* "sgpu.audio.materials" */
uint32_t ac_material_find(const ac_material_table* t, const char* name);           /* exact name, AC_MAT_NONE */
uint32_t ac_material_keyword(const ac_material_table* t, const char* text);         /* keyword default, AC_MAT_NONE */

/* ---- acoustic geometry (acoustics_geom.c) */
typedef struct ac_node { float mn[3]; uint32_t left_first; float mx[3]; uint32_t count; } ac_node;   /* 32 B */
typedef struct ac_tri  { float v0[3]; uint32_t material; float e1[3]; float pad1; float e2[3]; float pad2; } ac_tri;   /* 48 B */
typedef struct ac_mesh_gpu { uint32_t root, nodes, first_tri, tris; float bmin[4], bmax[4]; } ac_mesh_gpu;   /* 48 B */

typedef struct ac_blas {
    ac_node* nodes; uint32_t node_count;
    ac_tri*  tris;  uint32_t tri_count;
    float    bmin[3], bmax[3];
    uint32_t source_tris;    /* before simplification */
} ac_blas;

/* Welds the mesh's vertices on a grid of `cell` (local units), drops degenerate triangles and builds a binned-SAH
   BVH. materials: per source triangle (AC_MAT_NONE = the instance's fallback), or NULL. */
int  ac_blas_build(const float* vertices, uint32_t stride_floats, uint32_t vertex_count, const uint32_t* indices,
                   uint32_t index_count, const uint16_t* tri_materials, float cell, ac_blas* out);
void ac_blas_free(ac_blas* b);
/* CPU reference traversal (tests, brute-force checks): closest hit t along unit d, or -1 */
float ac_blas_trace(const ac_blas* b, const float o[3], const float d[3], float tmax, uint32_t* tri);

#endif
