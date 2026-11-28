/*
 * spv_access.h — what memory a compute program touches, read from its SPIR-V.
 *
 * sg_spv_access walks every load, store, atomic and image access of a module back to its root: a physical storage
 * buffer block (by block type name and member path), a descriptor binding (storage buffer or image, with the array
 * element when it can be traced) or something it cannot name. The summary drives the dispatch scheduler
 * (src/game/sched.c): two dispatches whose summaries do not conflict need no barrier between them.
 *
 * Paths are the block's struct member names with array indices dropped, kept to two levels (l1, l2: 32-bit name
 * hashes, 0 = the whole of that level). An access to "SgCompBuf_Sand._sgD.Depth" is (root "SgCompBuf_Sand",
 * l1 "_sgD", l2 "Depth"); a whole-element load of _sgD[i] is (root, "_sgD", 0) and overlaps every field.
 * Image arrays (descriptor arrays of images / samplers) record where the element index comes from: a constant, or a
 * value loaded from a physical-storage field (a component's Texture slot field), so the runtime can resolve slots.
 */
#ifndef SGPU_SPV_ACCESS_H
#define SGPU_SPV_ACCESS_H

#include <stdbool.h>
#include <stdint.h>

enum { SG_ACC_READ = 1u, SG_ACC_WRITE = 2u };
enum { SG_ACC_MEM = 0,       /* physical storage buffer block: root = hash of the block type name */
       SG_ACC_DESC = 1,      /* storage buffer descriptor: root = set << 16 | binding */
       SG_ACC_IMAGE = 2 };   /* image / sampler descriptor: root = set << 16 | binding, slots = the element */
#define SG_ACC_MAX_SLOTS 4
typedef struct sg_access_slot {
    uint32_t root, field;    /* a value loaded from a physical-storage field (root block hash, l2 hash); root 0 = constants:
                                value, or the range value .. field - 1 when field != 0 */
    uint32_t value;          /* the constant */
} sg_access_slot;
typedef struct sg_access_item {
    uint8_t  kind, flags;
    uint8_t  slot_count;     /* SG_ACC_IMAGE: 0 = any element (or not an array) */
    uint8_t  pad;
    uint32_t root, l1, l2;
    sg_access_slot slots[SG_ACC_MAX_SLOTS];
    char     dbg[48];        /* readable root / path (debugging) */
} sg_access_item;
typedef struct sg_access {
    bool     opaque;         /* something could not be named: conflicts with everything */
    char     why[96];        /* the first such access (debugging) */
    uint32_t count;
    sg_access_item items[];  /* merged (one per distinct kind / root / path / slots) */
} sg_access;

/* malloc'd summary (free()), NULL when the module cannot be parsed (treat as opaque) */
sg_access* sg_spv_access(const uint32_t* words, size_t word_count);
uint32_t   sg_access_hash(const char* s);   /* the name hash the summary uses (FNV-1a, never 0) */
/* readable dump into buf (debugging, SGPU_SCHED_TRACE) */
void       sg_access_describe(const sg_access* a, char* buf, size_t cap);

#endif
