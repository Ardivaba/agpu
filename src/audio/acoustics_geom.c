/* acoustics_geom.c — acoustic geometry per mesh: weld (simplify), binned-SAH BVH (docs/audio-design.md "Acoustic
 * geometry"). Asset preparation on the CPU, like physics_bvh.c; the GPU builds the top level every update. */
#include "acoustics.h"

#include <float.h>
#include <math.h>
#include <stdlib.h>
#include <string.h>

#define AC_LEAF_TRIS  4
#define AC_MAX_DEPTH  22     /* the GPU's ordered traversal stack holds 24 */
#define AC_SAH_BINS   12

typedef struct build_tri { float mn[3], mx[3], c[3]; uint32_t src; } build_tri;

typedef struct builder {
    build_tri* bt;
    ac_node*   nodes; uint32_t node_count, node_cap;
} builder;

static uint32_t new_node(builder* b)
{
    if (b->node_count == b->node_cap) {
        b->node_cap = b->node_cap ? b->node_cap * 2 : 256;
        b->nodes = (ac_node*)realloc(b->nodes, sizeof(ac_node) * b->node_cap);
    }
    return b->node_count++;
}

static float area(const float mn[3], const float mx[3])
{
    float dx = mx[0] - mn[0], dy = mx[1] - mn[1], dz = mx[2] - mn[2];
    if (dx < 0 || dy < 0 || dz < 0) return 0;
    return dx * dy + dy * dz + dz * dx;
}

static void bounds(const build_tri* t, uint32_t first, uint32_t count, float mn[3], float mx[3], float cmn[3], float cmx[3])
{
    for (int k = 0; k < 3; k++) { mn[k] = cmn[k] = FLT_MAX; mx[k] = cmx[k] = -FLT_MAX; }
    for (uint32_t i = first; i < first + count; i++)
        for (int k = 0; k < 3; k++) {
            mn[k] = fminf(mn[k], t[i].mn[k]); mx[k] = fmaxf(mx[k], t[i].mx[k]);
            cmn[k] = fminf(cmn[k], t[i].c[k]); cmx[k] = fmaxf(cmx[k], t[i].c[k]);
        }
}

static void build_rec(builder* b, uint32_t node, uint32_t first, uint32_t count, int depth)
{
    float mn[3], mx[3], cmn[3], cmx[3];
    bounds(b->bt, first, count, mn, mx, cmn, cmx);
    ac_node* n = &b->nodes[node];
    memcpy(n->mn, mn, sizeof mn);
    memcpy(n->mx, mx, sizeof mx);
    if (count <= AC_LEAF_TRIS || depth >= AC_MAX_DEPTH) { n->left_first = first; n->count = count; return; }
    /* binned SAH over the centroid bounds, all three axes */
    int best_axis = -1, best_split = 0;
    float best_cost = area(mn, mx) * (float)count;   /* cost of a leaf (intersection cost 1, traversal ~1) */
    for (int axis = 0; axis < 3; axis++) {
        float ext = cmx[axis] - cmn[axis];
        if (ext <= 1e-9f) continue;
        uint32_t cnt[AC_SAH_BINS] = { 0 };
        float bmn[AC_SAH_BINS][3], bmx[AC_SAH_BINS][3];
        for (int i = 0; i < AC_SAH_BINS; i++) for (int k = 0; k < 3; k++) { bmn[i][k] = FLT_MAX; bmx[i][k] = -FLT_MAX; }
        for (uint32_t i = first; i < first + count; i++) {
            int bi = (int)((b->bt[i].c[axis] - cmn[axis]) / ext * AC_SAH_BINS);
            if (bi >= AC_SAH_BINS) bi = AC_SAH_BINS - 1;
            cnt[bi]++;
            for (int k = 0; k < 3; k++) { bmn[bi][k] = fminf(bmn[bi][k], b->bt[i].mn[k]); bmx[bi][k] = fmaxf(bmx[bi][k], b->bt[i].mx[k]); }
        }
        float lmn[3] = { FLT_MAX, FLT_MAX, FLT_MAX }, lmx[3] = { -FLT_MAX, -FLT_MAX, -FLT_MAX };
        float left_area[AC_SAH_BINS]; uint32_t left_cnt[AC_SAH_BINS]; uint32_t lc = 0;
        for (int i = 0; i < AC_SAH_BINS - 1; i++) {
            for (int k = 0; k < 3; k++) { lmn[k] = fminf(lmn[k], bmn[i][k]); lmx[k] = fmaxf(lmx[k], bmx[i][k]); }
            lc += cnt[i];
            left_area[i] = area(lmn, lmx); left_cnt[i] = lc;
        }
        float rmn[3] = { FLT_MAX, FLT_MAX, FLT_MAX }, rmx[3] = { -FLT_MAX, -FLT_MAX, -FLT_MAX };
        uint32_t rc = 0;
        for (int i = AC_SAH_BINS - 1; i > 0; i--) {
            for (int k = 0; k < 3; k++) { rmn[k] = fminf(rmn[k], bmn[i][k]); rmx[k] = fmaxf(rmx[k], bmx[i][k]); }
            rc += cnt[i];
            uint32_t l = left_cnt[i - 1];
            if (!l || !rc) continue;
            float cost = area(mn, mx) * 0.5f + left_area[i - 1] * (float)l + area(rmn, rmx) * (float)rc;
            if (cost < best_cost) { best_cost = cost; best_axis = axis; best_split = i; }
        }
    }
    uint32_t mid;
    if (best_axis < 0) {
        if (count <= 16) { n->left_first = first; n->count = count; return; }
        mid = first + count / 2;   /* all centroids together: split in half */
    } else {
        float ext = cmx[best_axis] - cmn[best_axis];
        uint32_t i = first, j = first + count;
        while (i < j) {
            int bi = (int)((b->bt[i].c[best_axis] - cmn[best_axis]) / ext * AC_SAH_BINS);
            if (bi >= AC_SAH_BINS) bi = AC_SAH_BINS - 1;
            if (bi < best_split) i++;
            else { build_tri t = b->bt[i]; b->bt[i] = b->bt[--j]; b->bt[j] = t; }
        }
        mid = i;
        if (mid == first || mid == first + count) mid = first + count / 2;
    }
    uint32_t l = new_node(b), r = new_node(b);
    (void)r;
    n = &b->nodes[node];   /* realloc */
    n->left_first = l;
    n->count = 0;
    build_rec(b, l, first, mid - first, depth + 1);
    build_rec(b, l + 1, mid, first + count - mid, depth + 1);
}

/* weld: positions quantised to `cell`, hashed */
typedef struct weld_entry { int64_t key[3]; uint32_t index; uint32_t used; } weld_entry;

static uint64_t hash3(const int64_t k[3])
{
    uint64_t h = 1469598103934665603ull;
    for (int i = 0; i < 3; i++) { h ^= (uint64_t)k[i]; h *= 1099511628211ull; h ^= h >> 29; }
    return h;
}

int ac_blas_build(const float* vertices, uint32_t stride, uint32_t vertex_count, const uint32_t* indices,
                  uint32_t index_count, const uint16_t* tri_materials, float cell, ac_blas* out)
{
    memset(out, 0, sizeof *out);
    uint32_t tri_in = index_count / 3;
    out->source_tris = tri_in;
    if (!vertex_count || !tri_in) return 0;
    /* weld */
    uint32_t cap = 1;
    while (cap < vertex_count * 2) cap <<= 1;
    weld_entry* table = (weld_entry*)calloc(cap, sizeof *table);
    uint32_t* remap = (uint32_t*)malloc(sizeof(uint32_t) * vertex_count);
    float* pos = (float*)malloc(sizeof(float) * 3 * vertex_count);
    uint32_t welded = 0;
    float inv = cell > 0 ? 1.0f / cell : 0.0f;
    for (uint32_t v = 0; v < vertex_count; v++) {
        const float* p = vertices + (size_t)v * stride;
        int64_t k[3];
        for (int i = 0; i < 3; i++) k[i] = inv > 0 ? (int64_t)llroundf(p[i] * inv) : (int64_t)v;
        uint64_t h = hash3(k) & (cap - 1);
        while (table[h].used && !(table[h].key[0] == k[0] && table[h].key[1] == k[1] && table[h].key[2] == k[2])) h = (h + 1) & (cap - 1);
        if (!table[h].used) {
            table[h].used = 1;
            memcpy(table[h].key, k, sizeof k);
            table[h].index = welded;
            for (int i = 0; i < 3; i++) pos[welded * 3 + i] = inv > 0 ? (float)k[i] * cell : p[i];
            welded++;
        }
        remap[v] = table[h].index;
    }
    free(table);
    /* triangles that survive */
    out->tris = (ac_tri*)malloc(sizeof(ac_tri) * tri_in);
    build_tri* bt = (build_tri*)malloc(sizeof(build_tri) * tri_in);
    uint32_t n = 0;
    for (uint32_t t = 0; t < tri_in; t++) {
        uint32_t i0 = indices[t * 3], i1 = indices[t * 3 + 1], i2 = indices[t * 3 + 2];
        if (i0 >= vertex_count || i1 >= vertex_count || i2 >= vertex_count) continue;
        uint32_t a = remap[i0], b = remap[i1], c = remap[i2];
        if (a == b || b == c || a == c) continue;
        const float *p0 = pos + a * 3, *p1 = pos + b * 3, *p2 = pos + c * 3;
        float e1[3] = { p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2] }, e2[3] = { p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2] };
        float cx = e1[1] * e2[2] - e1[2] * e2[1], cy = e1[2] * e2[0] - e1[0] * e2[2], cz = e1[0] * e2[1] - e1[1] * e2[0];
        float l1 = e1[0] * e1[0] + e1[1] * e1[1] + e1[2] * e1[2], l2 = e2[0] * e2[0] + e2[1] * e2[1] + e2[2] * e2[2];
        if (cx * cx + cy * cy + cz * cz <= 1e-12f * l1 * l2) continue;   /* sliver / zero area */
        ac_tri* o = &out->tris[n];
        memset(o, 0, sizeof *o);
        memcpy(o->v0, p0, 12); memcpy(o->e1, e1, 12); memcpy(o->e2, e2, 12);
        o->material = tri_materials ? tri_materials[t] : AC_MAT_NONE;
        build_tri* q = &bt[n];
        for (int k = 0; k < 3; k++) {
            q->mn[k] = fminf(p0[k], fminf(p1[k], p2[k]));
            q->mx[k] = fmaxf(p0[k], fmaxf(p1[k], p2[k]));
            q->c[k] = (p0[k] + p1[k] + p2[k]) / 3.0f;
        }
        q->src = n;
        n++;
    }
    free(remap); free(pos);
    out->tri_count = n;
    if (!n) { free(bt); free(out->tris); out->tris = NULL; return 0; }
    builder b = { bt, NULL, 0, 0 };
    uint32_t root = new_node(&b);
    build_rec(&b, root, 0, n, 0);
    /* triangles in leaf order */
    ac_tri* ordered = (ac_tri*)malloc(sizeof(ac_tri) * n);
    for (uint32_t i = 0; i < n; i++) ordered[i] = out->tris[bt[i].src];
    free(out->tris);
    out->tris = ordered;
    free(bt);
    out->nodes = b.nodes;
    out->node_count = b.node_count;
    memcpy(out->bmin, b.nodes[0].mn, 12);
    memcpy(out->bmax, b.nodes[0].mx, 12);
    return 1;
}

void ac_blas_free(ac_blas* b)
{
    free(b->nodes); free(b->tris);
    memset(b, 0, sizeof *b);
}

static int slab(const float mn[3], const float mx[3], const float o[3], const float id[3], float tmax, float* tn)
{
    float t0 = 0, t1 = tmax;
    for (int k = 0; k < 3; k++) {
        float a = (mn[k] - o[k]) * id[k], b = (mx[k] - o[k]) * id[k];
        if (a > b) { float t = a; a = b; b = t; }
        t0 = fmaxf(t0, a); t1 = fminf(t1, b);
    }
    *tn = t0;
    return t0 <= t1;
}

float ac_blas_trace(const ac_blas* b, const float o[3], const float d[3], float tmax, uint32_t* tri)
{
    if (!b->node_count) return -1;
    float id[3];
    for (int k = 0; k < 3; k++) id[k] = 1.0f / (fabsf(d[k]) > 1e-12f ? d[k] : (d[k] < 0 ? -1e-12f : 1e-12f));
    uint32_t stack[64], sp = 0;
    stack[sp++] = 0;
    float best = tmax;
    int found = 0;
    while (sp) {
        const ac_node* n = &b->nodes[stack[--sp]];
        float tn;
        if (!slab(n->mn, n->mx, o, id, best, &tn)) continue;
        if (n->count) {
            for (uint32_t i = n->left_first; i < n->left_first + n->count; i++) {
                const ac_tri* t = &b->tris[i];
                float p[3] = { d[1] * t->e2[2] - d[2] * t->e2[1], d[2] * t->e2[0] - d[0] * t->e2[2], d[0] * t->e2[1] - d[1] * t->e2[0] };
                float det = t->e1[0] * p[0] + t->e1[1] * p[1] + t->e1[2] * p[2];
                if (fabsf(det) < 1e-12f) continue;
                float inv = 1.0f / det;
                float s[3] = { o[0] - t->v0[0], o[1] - t->v0[1], o[2] - t->v0[2] };
                float u = (s[0] * p[0] + s[1] * p[1] + s[2] * p[2]) * inv;
                if (u < 0 || u > 1) continue;
                float q[3] = { s[1] * t->e1[2] - s[2] * t->e1[1], s[2] * t->e1[0] - s[0] * t->e1[2], s[0] * t->e1[1] - s[1] * t->e1[0] };
                float v = (d[0] * q[0] + d[1] * q[1] + d[2] * q[2]) * inv;
                if (v < 0 || u + v > 1) continue;
                float tt = (t->e2[0] * q[0] + t->e2[1] * q[1] + t->e2[2] * q[2]) * inv;
                if (tt > 1e-5f && tt < best) { best = tt; found = 1; if (tri) *tri = i; }
            }
        } else if (sp + 2 <= 64) {
            stack[sp++] = n->left_first;
            stack[sp++] = n->left_first + 1;
        }
    }
    return found ? best : -1;
}
