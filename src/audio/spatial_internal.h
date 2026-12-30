/*
 * spatial_internal.h — the renderer's side towards audio.c and the tests (not for the simulation: that is spatial.h).
 */
#ifndef SGPU_SPATIAL_INTERNAL_H
#define SGPU_SPATIAL_INTERNAL_H

#include "spatial.h"

#define SG_SPATIAL_SOURCES 96   /* 0..63 acoustic indices, 64..95 free-field voices the simulation does not know */
#define SP_OPENINGS        3    /* opening paths rendered per source */

typedef struct sg_spatial_config {
    int   hrtf;          /* 1 binaural (SADIE II KEMAR), 0 stereo pan + cardioid decode */
    int   speakers;      /* 6: 5.1 output (FL FR FC LFE SL SR): VBAP for paths, AllRAD order-1 decode; hrtf ignored */
    float ir_seconds;    /* early part convolved per source (default 0.15, at most 0.32) */
    int   ir_parts;      /* derived */
    int   epoch_blocks;  /* IR crossfade length in blocks (default 12: 64 ms) */
    int   synchronous;   /* 1: no worker thread, IRs are built in sg_spatial_update (captures, tests: deterministic) */
    int   fixed_budget;  /* 1: never shed convolutions under load (measurements) */
    int   no_tail_level; /* 1: uniform partitions of 256 for the whole IR (A/B against the two-level scheme) */
    int   stress;        /* tests of the load shedding: each convolved source does its head's multiply-adds this many
                            extra times (into a scratch sum), as if the machine were that much slower */
} sg_spatial_config;

typedef struct sg_spatial_stats {
    uint64_t blocks;
    double   block_us_avg, block_us_max, block_us_last;
    float    load;               /* smoothed share of the block period spent rendering */
    uint32_t sources;            /* sources rendered in the last block */
    uint32_t conv_sources;       /* of them, with a convolved IR */
    uint32_t conv_limit;
    uint64_t ir_built;
    double   ir_us_avg, ir_us_max;
    uint32_t ir_pool;
    uint32_t nan_resets;         /* blocks that came out non-finite: silenced, the recursive state cleared */
} sg_spatial_stats;

sg_spatial* sg_spatial_create(const sg_spatial_config* cfg);
void        sg_spatial_destroy(sg_spatial* sp);

/* game thread (audio.c): a voice begins at a source index (returns its serial), moves, ends */
uint32_t sg_spatial_voice_begin(sg_spatial* sp, uint32_t index, uint32_t gen3, int acoustic, int doppler);
/* the same, knowing where it starts (head frame metres): a voice where the index's last one was keeps its results; one
   elsewhere starts from the nearest recent source's histogram */
uint32_t sg_spatial_voice_begin_at(sg_spatial* sp, uint32_t index, uint32_t gen3, int acoustic, int doppler, const float pos_head_m[3]);
/* pos: head frame metres (right, up, ahead); falloff: the game's distance gain (the direct path's level); legacy_send:
   the room send of the legacy path (used while the simulation has posted nothing for the source) */
void     sg_spatial_voice_set(sg_spatial* sp, uint32_t index, const float pos_head_m[3], float falloff, float legacy_send, double now);
void     sg_spatial_voice_end(sg_spatial* sp, uint32_t index);
/* how strong the room is, 0 .. 1 as amplitude (1: as simulated): echoes, reverb and what comes round through openings times this, what stands in the
   way of the direct sound by this share of its decibels. at_once: from now on, else eased, 0.1 s down and 0.4 s up */
void     sg_spatial_set_strength(sg_spatial* sp, float strength, int at_once);
float    sg_spatial_strength(const sg_spatial* sp);
int      sg_spatial_voice_live(sg_spatial* sp, uint32_t index, uint32_t serial);
/* once per frame on the game thread: publishes parameters (and builds IRs when synchronous) */
void     sg_spatial_update(sg_spatial* sp, double now);

/* audio thread: in[i] = stereo interleaved frames of source i (NULL = silence); out stereo (6 channels with speakers 6);
   legacy_out stereo or NULL.
   Adds SP block latency (256 frames). */
void     sg_spatial_process(sg_spatial* sp, const float* const* in, uint32_t frames, float* out, float* legacy_out);

void     sg_spatial_get_stats(sg_spatial* sp, sg_spatial_stats* out);
double   sg_spatial_source_ns(sg_spatial* sp, uint32_t index);
void     sg_spatial_set_conv_limit(sg_spatial* sp, int limit);

#endif
