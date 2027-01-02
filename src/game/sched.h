/*
 * sched.h — dependency-aware recording of a batch of compute dispatches.
 *
 * A module that knows what each dispatch reads and writes (src/core/spv_access.h, resolved to concrete resources)
 * adds them to a batch in program order instead of recording each with a full barrier after it. The flush gives every
 * node a level: one more than the deepest earlier node it conflicts with (read-after-write, write-after-read or
 * write-after-write on an overlapping resource, or either side opaque). Levels are recorded in order with one
 * barrier between consecutive levels; inside a level nodes keep program order and run concurrently. Every pair of
 * dependent dispatches keeps its order and sees the other's writes exactly as before, so results are bit-identical;
 * independent dispatches stop waiting for each other.
 *
 * SGPU_SCHED=0 records every node in program order with a barrier after each (the previous behaviour, for A/B).
 * SGPU_SCHED_TRACE=1 logs each flushed batch's levels once per distinct shape.
 */
#ifndef SGPU_GAME_SCHED_H
#define SGPU_GAME_SCHED_H

#include "core/core.h"

typedef struct sg_game sg_game;

/* a concrete resource access: (kind, root) names a resource, (l1, l2) a sub-part (0 = all of it at that level) */
/* beside SG_ACC_READ / WRITE in flags: it only adds to a list that others add to as well, through a counter all of them
   raise at once, and nobody among them reads what is in it. Two such accesses don't wait for each other */
#define SG_SCHED_ADDS 4u
typedef struct sg_sched_res { uint8_t kind, flags; uint16_t pad; uint32_t root, l1, l2; } sg_sched_res;

#define SG_SCHED_PAYLOAD 160
typedef void (*sg_sched_record_fn)(void* user, VkCommandBuffer cmd, const void* payload);

typedef struct sg_sched sg_sched;
sg_sched* sg_sched_create(void);
void      sg_sched_destroy(sg_sched* s);
bool      sg_sched_enabled(void);   /* SGPU_SCHED != 0 */
/* starts a batch (a batch left open is flushed first) */
void      sg_sched_begin(sg_sched* s, sg_game* game, VkCommandBuffer cmd);
bool      sg_sched_open(const sg_sched* s);
/* one node: record(user, cmd, payload) records it (no barrier); name = its profiler scope (when profile) and trace
   name. opaque nodes conflict with everything. Recorded immediately (with a barrier) when no batch is open. */
void      sg_sched_add(sg_sched* s, sg_sched_record_fn record, void* user, const void* payload, uint32_t payload_bytes,
                       const char* name, bool profile, const sg_sched_res* res, uint32_t res_count, bool opaque);
/* resources of kind SG_SCHED_KIND_SETS: l1 = a part (0 = all), l2 = a set of elements (0 = any); two overlap when their
   parts do and sets_overlap(user, l2a, l2b) says the sets share an element (the components' per-type entity sets) */
#define SG_SCHED_KIND_SETS 3
typedef bool (*sg_sched_sets_fn)(void* user, uint32_t a, uint32_t b);
void      sg_sched_set_sets(sg_sched* s, sg_sched_sets_fn fn, void* user);
/* SGPU_SCHED_TRACE=1: names resources in the trace (which access made a node wait) */
typedef void (*sg_sched_name_fn)(void* user, const sg_sched_res* res, char* buf, size_t cap);
void      sg_sched_set_namer(sg_sched* s, sg_sched_name_fn fn, void* user);
bool      sg_sched_tracing(void);
int       sg_sched_trace_level(void);   /* 2: also each program's access summary */
/* records the batch; ends with the full barrier the last dispatch used to end with */
void      sg_sched_flush(sg_sched* s);
/* the barrier between levels: compute / indirect-argument writes -> compute and indirect reads */
void      sg_sched_barrier(VkCommandBuffer cmd);
void      sg_sched_direct(sg_sched* s);
/* levels of the last flushed batch (tests) */
uint32_t  sg_sched_levels(const sg_sched* s);

#endif
