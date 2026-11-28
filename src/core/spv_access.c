/* spv_access.c — memory access summary of a SPIR-V module (spv_access.h). */
#include "spv_access.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

enum {
    OP_UNDEF = 1, OP_NAME = 5, OP_MEMBER_NAME = 6, OP_TYPE_VECTOR = 23, OP_TYPE_MATRIX = 24, OP_TYPE_IMAGE = 25,
    OP_TYPE_SAMPLED_IMAGE = 27, OP_TYPE_ARRAY = 28, OP_TYPE_RUNTIME_ARRAY = 29, OP_TYPE_STRUCT = 30, OP_TYPE_POINTER = 32,
    OP_CONSTANT = 43, OP_SPEC_CONSTANT = 50, OP_FUNCTION_PARAMETER = 55, OP_FUNCTION_CALL = 57, OP_VARIABLE = 59,
    OP_IMAGE_TEXEL_POINTER = 60, OP_LOAD = 61, OP_STORE = 62, OP_COPY_MEMORY = 63, OP_COPY_MEMORY_SIZED = 64,
    OP_ACCESS_CHAIN = 65, OP_IN_BOUNDS_ACCESS_CHAIN = 66, OP_PTR_ACCESS_CHAIN = 67, OP_IN_BOUNDS_PTR_ACCESS_CHAIN = 70,
    OP_DECORATE = 71, OP_COPY_OBJECT = 83, OP_UCONVERT = 113, OP_SCONVERT = 114, OP_CONVERT_U_TO_PTR = 120,
    OP_BITCAST = 124, OP_SELECT = 169, OP_ATOMIC_LOAD = 227, OP_ATOMIC_STORE = 228, OP_ATOMIC_FIRST = 229,
    OP_ATOMIC_LAST = 242, OP_PHI = 245, OP_COPY_LOGICAL = 400, OP_ATOMIC_FLAG_TEST_AND_SET = 318,
    OP_ATOMIC_FLAG_CLEAR = 319, OP_ATOMIC_FMIN = 5614, OP_ATOMIC_FMAX = 5615, OP_ATOMIC_FADD = 6035,
    OP_TYPE_ACCEL = 5341, OP_FUNCTION = 54, OP_RETURN_VALUE = 254, OP_IADD = 128,
};
enum { SC_UNIFORM_CONSTANT = 0, SC_INPUT = 1, SC_UNIFORM = 2, SC_OUTPUT = 3, SC_WORKGROUP = 4, SC_PRIVATE = 6,
       SC_FUNCTION = 7, SC_PUSH_CONSTANT = 9, SC_IMAGE = 11, SC_STORAGE_BUFFER = 12, SC_PSB = 5349 };
enum { DEC_BLOCK = 2, DEC_BUFFER_BLOCK = 3, DEC_BINDING = 33, DEC_SET = 34 };

uint32_t sg_access_hash(const char* s)
{
    uint32_t h = 2166136261u;
    for (; *s; s++) { h ^= (uint8_t)*s; h *= 16777619u; }
    return h ? h : 1u;
}

typedef struct an {
    const uint32_t* w;
    size_t n;
    uint32_t bound;
    uint32_t* def;          /* word offset of the defining instruction (0 = none recorded) */
    uint32_t* name;         /* word offset of OpName's string */
    uint32_t* set, *binding;
    uint8_t*  block;        /* 1 Block, 2 BufferBlock */
    uint32_t* member_name;  /* per struct id: first index into mn (UINT32_MAX = none) */
    uint32_t* mn_struct, *mn_index, *mn_word, mn_count, mn_cap;
    uint32_t* param_func, *param_index;   /* OpFunctionParameter: its function and position */
    uint32_t* calls; uint32_t call_count, call_cap;   /* word offsets of every OpFunctionCall */
    uint32_t* stores; uint32_t store_count, store_cap; /* ... every OpStore */
    uint32_t* copies; uint32_t n_copy, copy_cap;       /* ... every OpCopyMemory(Sized) */
    uint32_t* rets, *ret_func; uint32_t ret_count, ret_cap;   /* ... every OpReturnValue, and its function */
    sg_access* out;
    uint32_t cap;
    bool fail;
} an;

static const char* str_at(const an* a, uint32_t word) { return (const char*)(a->w + word); }
static uint32_t op_of(const an* a, uint32_t id) { return id < a->bound && a->def[id] ? (a->w[a->def[id]] & 0xFFFFu) : 0; }
static const uint32_t* ins(const an* a, uint32_t id) { return a->w + a->def[id]; }

static uint32_t member_hash(const an* a, uint32_t st, uint32_t index)
{
    for (uint32_t i = 0; i < a->mn_count; i++)
        if (a->mn_struct[i] == st && a->mn_index[i] == index) return sg_access_hash(str_at(a, a->mn_word[i]));
    char buf[16];
    snprintf(buf, sizeof buf, "#%u", index);
    return sg_access_hash(buf);
}

/* type helpers: the defining instruction of a type id */
static bool const_value(const an* a, uint32_t id, uint32_t* v)
{
    uint32_t op = op_of(a, id);
    if (op != OP_CONSTANT && op != OP_SPEC_CONSTANT) return false;
    *v = ins(a, id)[3];
    return true;
}
static uint32_t result_type(const an* a, uint32_t id) { return op_of(a, id) && op_of(a, id) != OP_TYPE_POINTER ? ins(a, id)[1] : 0; }

static void add(an* a, const sg_access_item* it)
{
    for (uint32_t i = 0; i < a->out->count; i++) {
        sg_access_item* o = &a->out->items[i];
        if (o->kind == it->kind && o->root == it->root && o->l1 == it->l1 && o->l2 == it->l2 && o->slot_count == it->slot_count
            && !memcmp(o->slots, it->slots, sizeof o->slots)) { o->flags |= it->flags; return; }
    }
    if (a->out->count == a->cap) {
        uint32_t cap = a->cap ? a->cap * 2 : 16;
        sg_access* p = realloc(a->out, sizeof *p + cap * sizeof p->items[0]);
        if (!p) { a->fail = true; return; }
        a->out = p;
        a->cap = cap;
    }
    a->out->items[a->out->count++] = *it;
}

/* the path below a pointee type along constant struct indices (arrays skipped), two levels */
static uint32_t path(const an* a, uint32_t type, const uint32_t* idx, uint32_t nidx, sg_access_item* it)
{
    uint32_t level = 0, first_array = 0;
    size_t at = strlen(it->dbg);
    for (uint32_t k = 0; k < nidx && level < 2; k++) {
        uint32_t op = op_of(a, type);
        if (op == OP_TYPE_ARRAY || op == OP_TYPE_RUNTIME_ARRAY) { if (!first_array) first_array = idx[k]; type = ins(a, type)[2]; continue; }
        if (op != OP_TYPE_STRUCT) break;
        uint32_t m;
        if (!const_value(a, idx[k], &m)) break;
        uint32_t len = a->w[a->def[type]] >> 16;
        if (2 + m >= len) break;
        uint32_t h = member_hash(a, type, m);
        if (level++ == 0) it->l1 = h; else it->l2 = h;
        for (uint32_t i = 0; i < a->mn_count; i++)
            if (a->mn_struct[i] == type && a->mn_index[i] == m && at + 2 < sizeof it->dbg)
                at += (size_t)snprintf(it->dbg + at, sizeof it->dbg - at, ".%s", str_at(a, a->mn_word[i]));
        type = ins(a, type)[2 + m];
    }
    return first_array;
}

typedef struct root_info {
    int kind;              /* -1 ignore, -2 opaque, -3 a function parameter (var): resolved through the call sites */
    uint32_t root, l1, l2;
    char dbg[48];
    uint32_t var, first_index;   /* IMAGE: the variable and its element index id (0 = none) */
    bool storage_image;
} root_info;

static uint32_t strip_array(const an* a, uint32_t t)
{
    while (op_of(a, t) == OP_TYPE_ARRAY || op_of(a, t) == OP_TYPE_RUNTIME_ARRAY) t = ins(a, t)[2];
    return t;
}

static root_info walk(const an* a, uint32_t p)
{
    root_info r = { .kind = -2 };
    uint32_t idx[64], nidx = 0;
    for (int guard = 0; guard < 64; guard++) {
        uint32_t op = op_of(a, p);
        const uint32_t* in = op ? ins(a, p) : NULL;
        uint32_t len = op ? in[0] >> 16 : 0;
        if (op == OP_ACCESS_CHAIN || op == OP_IN_BOUNDS_ACCESS_CHAIN || op == OP_PTR_ACCESS_CHAIN || op == OP_IN_BOUNDS_PTR_ACCESS_CHAIN) {
            uint32_t first = (op == OP_PTR_ACCESS_CHAIN || op == OP_IN_BOUNDS_PTR_ACCESS_CHAIN) ? 5 : 4;
            uint32_t k = len > first ? len - first : 0;
            if (nidx + k > 64) return r;
            memmove(idx + k, idx, nidx * sizeof *idx);
            for (uint32_t i = 0; i < k; i++) idx[i] = in[first + i];
            nidx += k;
            p = in[3];
            continue;
        }
        if (op == OP_COPY_OBJECT) { p = in[3]; continue; }
        break;
    }
    if (op_of(a, p) == OP_IMAGE_TEXEL_POINTER) return walk(a, ins(a, p)[3]);
    uint32_t pt = result_type(a, p);
    if (!pt || op_of(a, pt) != OP_TYPE_POINTER) return r;
    uint32_t sc = ins(a, pt)[2], pointee = ins(a, pt)[3];
    if (sc == SC_FUNCTION || sc == SC_PRIVATE || sc == SC_WORKGROUP || sc == SC_INPUT || sc == SC_OUTPUT || sc == SC_PUSH_CONSTANT) { r.kind = -1; return r; }
    if (op_of(a, p) == OP_FUNCTION_PARAMETER && sc != SC_PSB) { r.kind = -3; r.var = p; return r; }
    if (sc == SC_UNIFORM && pointee < a->bound && a->block[pointee] != 2) { r.kind = -1; return r; }   /* uniform buffer: read-only */
    sg_access_item it = { 0 };
    if (sc == SC_PSB) {
        if (op_of(a, pointee) != OP_TYPE_STRUCT || a->block[pointee] != 1 || !a->name[pointee]) return r;   /* not a whole block */
        r.kind = SG_ACC_MEM;
        r.root = sg_access_hash(str_at(a, a->name[pointee]));
        snprintf(it.dbg, sizeof it.dbg, "%s", str_at(a, a->name[pointee]));
        r.first_index = path(a, pointee, idx, nidx, &it);
        r.l1 = it.l1; r.l2 = it.l2;
        memcpy(r.dbg, it.dbg, sizeof r.dbg);
        return r;
    }
    if (op_of(a, p) != OP_VARIABLE || a->set[p] == UINT32_MAX || a->binding[p] == UINT32_MAX) return r;
    uint32_t key = a->set[p] << 16 | (a->binding[p] & 0xFFFFu);
    if (sc == SC_STORAGE_BUFFER || sc == SC_UNIFORM) {
        r.kind = SG_ACC_DESC;
        r.root = key;
        snprintf(it.dbg, sizeof it.dbg, "buffer %u.%u", a->set[p], a->binding[p]);
        r.first_index = path(a, pointee, idx, nidx, &it);
        r.l1 = it.l1; r.l2 = it.l2;
        memcpy(r.dbg, it.dbg, sizeof r.dbg);
        return r;
    }
    if (sc == SC_UNIFORM_CONSTANT) {
        uint32_t t = strip_array(a, pointee);
        uint32_t op = op_of(a, t);
        if (op == OP_TYPE_ACCEL) { r.kind = -1; return r; }
        if (op == OP_TYPE_SAMPLED_IMAGE || op == OP_TYPE_IMAGE || op == 26 /* sampler */) {
            r.kind = SG_ACC_IMAGE;
            r.root = key;
            r.var = p;
            bool arrayed = op_of(a, pointee) == OP_TYPE_ARRAY || op_of(a, pointee) == OP_TYPE_RUNTIME_ARRAY;
            r.first_index = arrayed && nidx ? idx[0] : 0;
            r.storage_image = op == OP_TYPE_IMAGE && ins(a, t)[7] == 2;
            snprintf(r.dbg, sizeof r.dbg, "%s %u.%u", r.storage_image ? "storage" : "sampled", a->set[p], a->binding[p]);
            return r;
        }
        r.kind = -1;
        return r;
    }
    return r;
}

/* a constant (lo == hi) or a range of them; past SG_ACC_MAX_SLOTS sources the constants widen into one range */
static bool add_const(sg_access_slot* out, uint32_t* n, uint32_t lo, uint32_t hi)
{
    if (*n < SG_ACC_MAX_SLOTS) { out[(*n)++] = (sg_access_slot){ 0, lo == hi ? 0u : hi + 1u, lo }; return true; }
    for (uint32_t i = 0; i < *n; i++) {
        if (out[i].root) continue;
        uint32_t olo = out[i].value, ohi = out[i].field ? out[i].field - 1u : out[i].value;
        if (lo < olo) olo = lo;
        if (hi > ohi) ohi = hi;
        if (ohi == UINT32_MAX) return false;
        out[i].value = olo;
        out[i].field = olo == ohi ? 0u : ohi + 1u;
        return true;
    }
    return false;
}

/* where an image element index comes from */
static bool trace_slot(const an* a, uint32_t id, sg_access_slot* out, uint32_t* n, int depth)
{
    if (depth > 12) return false;
    uint32_t op = op_of(a, id);
    if (!op) return false;
    const uint32_t* in = ins(a, id);
    uint32_t len = in[0] >> 16;
    switch (op) {
    case OP_CONSTANT: case OP_SPEC_CONSTANT:
        return add_const(out, n, in[3], in[3]);
    case OP_IADD: {
        /* constant + constant (an offset into a fixed window): every sum of the two sides' constants */
        sg_access_slot x[SG_ACC_MAX_SLOTS], y[SG_ACC_MAX_SLOTS];
        uint32_t nx = 0, ny = 0;
        if (!trace_slot(a, in[3], x, &nx, depth + 1) || !trace_slot(a, in[4], y, &ny, depth + 1)) return false;
        for (uint32_t i = 0; i < nx; i++)
            for (uint32_t j = 0; j < ny; j++) {
                if (x[i].root || y[j].root) return false;
                uint64_t lo = (uint64_t)x[i].value + y[j].value;
                uint64_t hi = (uint64_t)(x[i].field ? x[i].field - 1u : x[i].value) + (y[j].field ? y[j].field - 1u : y[j].value);
                if (hi >= UINT32_MAX || !add_const(out, n, (uint32_t)lo, (uint32_t)hi)) return false;
            }
        return true;
    }
    case OP_COPY_OBJECT: case OP_BITCAST: case OP_UCONVERT: case OP_SCONVERT: case OP_COPY_LOGICAL:
        return trace_slot(a, in[3], out, n, depth + 1);
    case OP_SELECT:
        return trace_slot(a, in[4], out, n, depth + 1) && trace_slot(a, in[5], out, n, depth + 1);
    case OP_PHI:
        for (uint32_t k = 3; k + 1 < len; k += 2) if (!trace_slot(a, in[k], out, n, depth + 1)) return false;
        return true;
    case OP_FUNCTION_PARAMETER: {
        uint32_t found = 0;
        for (uint32_t c = 0; c < a->call_count; c++) {
            const uint32_t* call = a->w + a->calls[c];
            if (call[3] != a->param_func[id] || 4 + a->param_index[id] >= (call[0] >> 16)) continue;
            if (!trace_slot(a, call[4 + a->param_index[id]], out, n, depth + 1)) return false;
            found++;
        }
        return found > 0;
    }
    case OP_FUNCTION_CALL: {
        /* whatever the callee returns */
        uint32_t found = 0;
        for (uint32_t k = 0; k < a->ret_count; k++) {
            if (a->ret_func[k] != in[3]) continue;
            if (!trace_slot(a, a->w[a->rets[k] + 1], out, n, depth + 1)) return false;
            found++;
        }
        return found > 0;
    }
    case OP_LOAD: {
        uint32_t v = in[3];
        if (op_of(a, v) == OP_VARIABLE) {
            uint32_t vsc = ins(a, v)[3];
            if (vsc == SC_PRIVATE || vsc == SC_FUNCTION) {
                /* a whole private / function variable: every value stored to it (no initializer) */
                if ((ins(a, v)[0] >> 16) > 4) return false;
                /* a scalar (no partial stores through access chains) never passed by pointer to a call */
                uint32_t vt = ins(a, v)[1];
                uint32_t pointee = op_of(a, vt) == OP_TYPE_POINTER ? ins(a, vt)[3] : 0;
                uint32_t pop = op_of(a, pointee);
                if (pop != 20 && pop != 21 && pop != 22) return false;   /* OpTypeBool / Int / Float */
                for (uint32_t c = 0; c < a->call_count; c++) {
                    const uint32_t* call = a->w + a->calls[c];
                    for (uint32_t k = 4; k < (call[0] >> 16); k++) if (call[k] == v) return false;
                }
                for (uint32_t k = 0; k < a->n_copy; k++) if (a->w[a->copies[k] + 1] == v) return false;
                uint32_t found = 0;
                for (uint32_t k = 0; k < a->store_count; k++) {
                    const uint32_t* st = a->w + a->stores[k];
                    if (st[1] != v) continue;
                    if (!trace_slot(a, st[2], out, n, depth + 1)) return false;
                    found++;
                }
                return found > 0;
            }
        }
        root_info r = walk(a, in[3]);
        if (r.kind != SG_ACC_MEM || !r.l2 || *n >= SG_ACC_MAX_SLOTS) return false;
        out[(*n)++] = (sg_access_slot){ r.root, r.l2, 0 };
        return true;
    }
    default: return false;
    }
}

/* access is also a POSIX call, which the web build's headers declare */
#ifdef __EMSCRIPTEN__
#define access spv_access_walk_
#endif
static void access(an* a, uint32_t ptr, uint8_t flags, int depth)
{
    root_info r = walk(a, ptr);
    if (r.kind == -1) return;
    if (r.kind == -3 && depth < 8) {
        /* a pointer parameter: whatever each call passes (the callee's own path below it is dropped: wider) */
        uint32_t p = r.var, found = 0;
        for (uint32_t c = 0; c < a->call_count; c++) {
            const uint32_t* call = a->w + a->calls[c];
            if (call[3] != a->param_func[p] || 4 + a->param_index[p] >= (call[0] >> 16)) continue;
            access(a, call[4 + a->param_index[p]], flags, depth + 1);
            found++;
        }
        if (found) return;
    }
    if (r.kind == -3) r.kind = -2;
    if (r.kind == -2) {
        if (!a->out->opaque) {
            /* the base the walk stopped at */
            uint32_t p = ptr;
            for (int g = 0; g < 64; g++) {
                uint32_t op = op_of(a, p);
                if (op == OP_ACCESS_CHAIN || op == OP_IN_BOUNDS_ACCESS_CHAIN || op == OP_PTR_ACCESS_CHAIN || op == OP_IN_BOUNDS_PTR_ACCESS_CHAIN || op == OP_COPY_OBJECT) p = ins(a, p)[3];
                else break;
            }
            uint32_t pt = result_type(a, p);
            uint32_t sc = pt && op_of(a, pt) == OP_TYPE_POINTER ? ins(a, pt)[2] : 0xFFFFFFFFu;
            uint32_t pe = pt && op_of(a, pt) == OP_TYPE_POINTER ? ins(a, pt)[3] : 0;
            snprintf(a->out->why, sizeof a->out->why, "%s %%%u op %u sc %u pointee %s", flags & SG_ACC_WRITE ? "write" : "read", p, op_of(a, p), sc,
                     pe && pe < a->bound && a->name[pe] ? str_at(a, a->name[pe]) : "?");
        }
        a->out->opaque = true;
        return;
    }
    sg_access_item it = { .kind = (uint8_t)r.kind, .flags = flags, .root = r.root, .l1 = r.l1, .l2 = r.l2 };
    memcpy(it.dbg, r.dbg, sizeof it.dbg);
    if ((r.kind == SG_ACC_DESC || r.kind == SG_ACC_MEM) && r.first_index) {
        /* the element of the first array (a per-entity record indexed by an instance's own slot field, say) */
        uint32_t n = 0;
        if (trace_slot(a, r.first_index, it.slots, &n, 0)) it.slot_count = (uint8_t)n;
        else {
            memset(it.slots, 0, sizeof it.slots);
            uint32_t id = r.first_index;
            for (int g = 0; g < 8; g++) {
                uint32_t op = op_of(a, id);
                if (op == OP_COPY_OBJECT || op == OP_BITCAST || op == OP_UCONVERT || op == OP_SCONVERT || op == OP_COPY_LOGICAL) id = ins(a, id)[3];
                else break;
            }
            size_t at = strlen(it.dbg);
            snprintf(it.dbg + at, sizeof it.dbg - at, " idx? op %u", op_of(a, id));
        }
    }
    if (r.kind == SG_ACC_IMAGE) {
        if (r.storage_image) it.flags |= SG_ACC_READ | SG_ACC_WRITE;   /* storage images: assume written */
        uint32_t n = 0;
        if (r.first_index && trace_slot(a, r.first_index, it.slots, &n, 0)) it.slot_count = (uint8_t)n;
        else {
            memset(it.slots, 0, sizeof it.slots);
            if (r.first_index) {
                /* where the element index trace stopped (debugging) */
                uint32_t id = r.first_index;
                for (int g = 0; g < 8; g++) {
                    uint32_t op = op_of(a, id);
                    if (op == OP_COPY_OBJECT || op == OP_BITCAST || op == OP_UCONVERT || op == OP_SCONVERT || op == OP_COPY_LOGICAL) id = ins(a, id)[3];
                    else break;
                }
                size_t at = strlen(it.dbg);
                snprintf(it.dbg + at, sizeof it.dbg - at, " slot? op %u", op_of(a, id));
            }
        }
    }
    add(a, &it);
}

sg_access* sg_spv_access(const uint32_t* w, size_t n)
{
    if (!w || n < 5 || w[0] != 0x07230203u) return NULL;
    an a = { .w = w, .n = n, .bound = w[3] };
    if (a.bound > (1u << 22)) return NULL;
    a.def = calloc(a.bound, sizeof *a.def);
    a.name = calloc(a.bound, sizeof *a.name);
    a.set = malloc(a.bound * sizeof *a.set);
    a.binding = malloc(a.bound * sizeof *a.binding);
    a.block = calloc(a.bound, 1);
    a.out = calloc(1, sizeof *a.out);
    a.param_func = calloc(a.bound, sizeof *a.param_func);
    a.param_index = calloc(a.bound, sizeof *a.param_index);
    if (!a.param_func || !a.param_index) a.fail = true;
    uint32_t function = 0, param = 0;
    if (!a.def || !a.name || !a.set || !a.binding || !a.block || !a.out) a.fail = true;
    if (!a.fail) {
        memset(a.set, 0xFF, a.bound * sizeof *a.set);
        memset(a.binding, 0xFF, a.bound * sizeof *a.binding);
    }
    /* pass 1: names, decorations, definitions */
    for (size_t i = 5; i < n && !a.fail;) {
        uint32_t op = w[i] & 0xFFFFu, len = w[i] >> 16;
        if (!len || i + len > n) { a.fail = true; break; }
        uint32_t id = 0;
        switch (op) {
        case OP_NAME: if (len > 2 && w[i + 1] < a.bound) a.name[w[i + 1]] = (uint32_t)i + 2; break;
        case OP_FUNCTION: if (len > 2) { function = w[i + 2]; param = 0; } break;
        case OP_MEMBER_NAME:
            if (len > 3) {
                if (a.mn_count == a.mn_cap) {
                    uint32_t cap = a.mn_cap ? a.mn_cap * 2 : 256;
                    uint32_t* s = realloc(a.mn_struct, cap * sizeof *s); if (s) a.mn_struct = s;
                    uint32_t* x = realloc(a.mn_index, cap * sizeof *x); if (x) a.mn_index = x;
                    uint32_t* y = realloc(a.mn_word, cap * sizeof *y); if (y) a.mn_word = y;
                    if (!s || !x || !y) { a.fail = true; break; }
                    a.mn_cap = cap;
                }
                a.mn_struct[a.mn_count] = w[i + 1]; a.mn_index[a.mn_count] = w[i + 2]; a.mn_word[a.mn_count] = (uint32_t)i + 3;
                a.mn_count++;
            }
            break;
        case OP_DECORATE:
            if (len > 2 && w[i + 1] < a.bound) {
                uint32_t t = w[i + 1], d = w[i + 2];
                if (d == DEC_BLOCK) a.block[t] = 1;
                else if (d == DEC_BUFFER_BLOCK) a.block[t] = 2;
                else if (d == DEC_BINDING && len > 3) a.binding[t] = w[i + 3];
                else if (d == DEC_SET && len > 3) a.set[t] = w[i + 3];
            }
            break;
        case 20: case 21: case 22: case OP_TYPE_VECTOR: case OP_TYPE_MATRIX: case OP_TYPE_IMAGE: case 26: case OP_TYPE_SAMPLED_IMAGE: case OP_TYPE_ARRAY:
        case OP_TYPE_RUNTIME_ARRAY: case OP_TYPE_STRUCT: case OP_TYPE_POINTER: case OP_TYPE_ACCEL:
            id = w[i + 1];
            break;
        case OP_UNDEF: case OP_CONSTANT: case OP_SPEC_CONSTANT: case OP_FUNCTION_PARAMETER: case OP_FUNCTION_CALL: case OP_VARIABLE:
        case OP_IMAGE_TEXEL_POINTER: case OP_LOAD: case OP_ACCESS_CHAIN: case OP_IN_BOUNDS_ACCESS_CHAIN: case OP_PTR_ACCESS_CHAIN:
        case OP_IN_BOUNDS_PTR_ACCESS_CHAIN: case OP_COPY_OBJECT: case OP_UCONVERT: case OP_SCONVERT: case OP_CONVERT_U_TO_PTR:
        case OP_BITCAST: case OP_SELECT: case OP_PHI: case OP_COPY_LOGICAL: case OP_IADD: case 86 /* OpSampledImage */: case 100 /* OpImage */:
            if (len > 2) id = w[i + 2];
            break;
        default: break;
        }
        if (id && id < a.bound) a.def[id] = (uint32_t)i;
        if (op == OP_FUNCTION_PARAMETER && id && id < a.bound) { a.param_func[id] = function; a.param_index[id] = param++; }
        if (op == OP_STORE && len > 2) {
            if (a.store_count == a.store_cap) {
                uint32_t cap = a.store_cap ? a.store_cap * 2 : 256;
                uint32_t* c = realloc(a.stores, cap * sizeof *c);
                if (!c) { a.fail = true; break; }
                a.stores = c;
                a.store_cap = cap;
            }
            a.stores[a.store_count++] = (uint32_t)i;
        }
        if ((op == OP_COPY_MEMORY || op == OP_COPY_MEMORY_SIZED) && len > 2) {
            if (a.n_copy == a.copy_cap) {
                uint32_t cap = a.copy_cap ? a.copy_cap * 2 : 16;
                uint32_t* c = realloc(a.copies, cap * sizeof *c);
                if (!c) { a.fail = true; break; }
                a.copies = c;
                a.copy_cap = cap;
            }
            a.copies[a.n_copy++] = (uint32_t)i;
        }
        if (op == OP_RETURN_VALUE && len > 1) {
            if (a.ret_count == a.ret_cap) {
                uint32_t cap = a.ret_cap ? a.ret_cap * 2 : 64;
                uint32_t* c = realloc(a.rets, cap * sizeof *c);
                if (c) a.rets = c;
                uint32_t* d = realloc(a.ret_func, cap * sizeof *d);
                if (d) a.ret_func = d;
                if (!c || !d) { a.fail = true; break; }
                a.ret_cap = cap;
            }
            a.ret_func[a.ret_count] = function;
            a.rets[a.ret_count++] = (uint32_t)i;
        }
        if (op == OP_FUNCTION_CALL && len > 3) {
            if (a.call_count == a.call_cap) {
                uint32_t cap = a.call_cap ? a.call_cap * 2 : 64;
                uint32_t* c = realloc(a.calls, cap * sizeof *c);
                if (!c) { a.fail = true; break; }
                a.calls = c;
                a.call_cap = cap;
            }
            a.calls[a.call_count++] = (uint32_t)i;
        }
        i += len;
    }
    /* pass 2: every memory access */
    for (size_t i = 5; i < n && !a.fail;) {
        uint32_t op = w[i] & 0xFFFFu, len = w[i] >> 16;
        switch (op) {
        case OP_LOAD: if (len > 3) access(&a, w[i + 3], SG_ACC_READ, 0); break;
        case OP_STORE: if (len > 2) access(&a, w[i + 1], SG_ACC_WRITE, 0); break;
        case OP_COPY_MEMORY: case OP_COPY_MEMORY_SIZED:
            if (len > 2) { access(&a, w[i + 1], SG_ACC_WRITE, 0); access(&a, w[i + 2], SG_ACC_READ, 0); }
            break;
        case OP_ATOMIC_LOAD: if (len > 3) access(&a, w[i + 3], SG_ACC_READ, 0); break;
        case OP_ATOMIC_STORE: if (len > 1) access(&a, w[i + 1], SG_ACC_WRITE, 0); break;
        case OP_ATOMIC_FLAG_CLEAR: if (len > 1) access(&a, w[i + 1], SG_ACC_READ | SG_ACC_WRITE, 0); break;
        case OP_ATOMIC_FLAG_TEST_AND_SET: case OP_ATOMIC_FMIN: case OP_ATOMIC_FMAX: case OP_ATOMIC_FADD:
            if (len > 3) access(&a, w[i + 3], SG_ACC_READ | SG_ACC_WRITE, 0);
            break;
        default:
            if (op >= OP_ATOMIC_FIRST && op <= OP_ATOMIC_LAST && len > 3) access(&a, w[i + 3], SG_ACC_READ | SG_ACC_WRITE, 0);
            break;
        }
        i += len ? len : 1;
    }
    sg_access* out = a.out;
    if (a.fail) { free(out); out = NULL; }
    free(a.def); free(a.name); free(a.set); free(a.binding); free(a.block);
    free(a.mn_struct); free(a.mn_index); free(a.mn_word);
    free(a.param_func); free(a.param_index); free(a.calls); free(a.stores); free(a.copies); free(a.rets); free(a.ret_func);
    return out;
}

void sg_access_describe(const sg_access* a, char* buf, size_t cap)
{
    if (!cap) return;
    buf[0] = 0;
    if (!a) { snprintf(buf, cap, "(unparsed: opaque)"); return; }
    size_t at = (size_t)snprintf(buf, cap, "%s%u items", a->opaque ? "OPAQUE " : "", a->count);
    for (uint32_t i = 0; i < a->count && at < cap; i++) {
        const sg_access_item* it = &a->items[i];
        static const char* kinds[] = { "mem", "desc", "img" };
        at += (size_t)snprintf(buf + at, cap - at, " | %s%s %s %s", it->flags & SG_ACC_READ ? "R" : "", it->flags & SG_ACC_WRITE ? "W" : "",
                               kinds[it->kind % 3], it->dbg);
        for (uint32_t s = 0; s < it->slot_count && at < cap; s++)
            at += (size_t)snprintf(buf + at, cap - at, it->slots[s].root ? " [%08x.%08x]" : " [=%u]", it->slots[s].root ? it->slots[s].root : it->slots[s].value, it->slots[s].field);
    }
}
