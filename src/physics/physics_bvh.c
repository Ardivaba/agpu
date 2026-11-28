/*
 * physics_bvh.c — CPU BVH builder for static triangle meshes (median split on the longest centroid axis, leaves of
 * up to 4 triangles, depth bounded so the GPU's 32-entry traversal stack never overflows).
 */
#include "physics_internal.h"

#include <float.h>
#include <stdlib.h>
#include <string.h>

#define LEAF_TRIS 4
#define MAX_DEPTH 30

typedef struct tri_ref { float c[3]; uint32_t index; } tri_ref;

static int g_axis;
static int cmp_centroid(const void* a, const void* b)
{
    float x = ((const tri_ref*)a)->c[g_axis], y = ((const tri_ref*)b)->c[g_axis];
    return x < y ? -1 : x > y ? 1 : 0;
}

sg_result sgp_bvh_build(const float* v, uint32_t vertex_count, uint32_t stride, const uint32_t* indices,
                        uint32_t tri_count, sgp_bvh* out)
{
    memset(out, 0, sizeof *out);
    if (!tri_count) return sg_fail(SG_ERROR_INVALID_ARG, "physics: mesh without triangles");
    float* tri = malloc((size_t)tri_count * 9 * sizeof(float));
    tri_ref* refs = malloc((size_t)tri_count * sizeof(tri_ref));
    out->nodes = malloc((size_t)(2 * tri_count + 1) * 8 * sizeof(float));
    out->tris = malloc((size_t)tri_count * 9 * sizeof(float));
    typedef struct { uint32_t node, start, end, depth; } job;
    job* stack = malloc((size_t)(2 * MAX_DEPTH + 64) * sizeof(job));
    if (!tri || !refs || !out->nodes || !out->tris || !stack) {
        free(tri); free(refs); free(stack); sgp_bvh_free(out);
        return sg_fail(SG_ERROR, "physics: out of memory building a BVH");
    }
    for (uint32_t t = 0; t < tri_count; t++) {
        for (int k = 0; k < 3; k++) {
            uint32_t vi = indices ? indices[t * 3 + k] : t * 3 + k;
            if (vi >= vertex_count) vi = 0;
            for (int a = 0; a < 3; a++) tri[t * 9 + k * 3 + a] = v[(size_t)vi * stride + a];
        }
        for (int a = 0; a < 3; a++) refs[t].c[a] = (tri[t * 9 + a] + tri[t * 9 + 3 + a] + tri[t * 9 + 6 + a]) / 3.0f;
        refs[t].index = t;
    }

    uint32_t nodes = 1, sp = 0;
    stack[sp++] = (job){ 0, 0, tri_count, 0 };
    while (sp) {
        job j = stack[--sp];
        float lo[3] = { FLT_MAX, FLT_MAX, FLT_MAX }, hi[3] = { -FLT_MAX, -FLT_MAX, -FLT_MAX };
        float clo[3] = { FLT_MAX, FLT_MAX, FLT_MAX }, chi[3] = { -FLT_MAX, -FLT_MAX, -FLT_MAX };
        for (uint32_t i = j.start; i < j.end; i++) {
            const float* t = &tri[refs[i].index * 9];
            for (int k = 0; k < 9; k++) {
                int a = k % 3;
                if (t[k] < lo[a]) lo[a] = t[k];
                if (t[k] > hi[a]) hi[a] = t[k];
            }
            for (int a = 0; a < 3; a++) {
                if (refs[i].c[a] < clo[a]) clo[a] = refs[i].c[a];
                if (refs[i].c[a] > chi[a]) chi[a] = refs[i].c[a];
            }
        }
        float* n = &out->nodes[j.node * 8];
        n[0] = lo[0]; n[1] = lo[1]; n[2] = lo[2];
        n[4] = hi[0]; n[5] = hi[1]; n[6] = hi[2];
        uint32_t count = j.end - j.start;
        if (j.depth + 1 > out->depth) out->depth = j.depth + 1;
        if (count <= LEAF_TRIS || j.depth >= MAX_DEPTH) {
            uint32_t first = j.start;
            memcpy(&n[3], &first, 4);
            memcpy(&n[7], &count, 4);
            continue;
        }
        int axis = 0;
        float ext[3] = { chi[0] - clo[0], chi[1] - clo[1], chi[2] - clo[2] };
        if (ext[1] > ext[axis]) axis = 1;
        if (ext[2] > ext[axis]) axis = 2;
        g_axis = axis;
        qsort(refs + j.start, count, sizeof(tri_ref), cmp_centroid);
        uint32_t mid = j.start + count / 2;
        uint32_t left = nodes;
        nodes += 2;
        uint32_t zero = 0;
        memcpy(&n[3], &left, 4);
        memcpy(&n[7], &zero, 4);
        /* push right first so the left subtree is processed next (keeps the stack shallow) */
        stack[sp++] = (job){ left + 1, mid, j.end, j.depth + 1 };
        stack[sp++] = (job){ left, j.start, mid, j.depth + 1 };
    }
    for (uint32_t i = 0; i < tri_count; i++) memcpy(&out->tris[i * 9], &tri[refs[i].index * 9], 9 * sizeof(float));
    out->node_count = nodes;
    out->tri_count = tri_count;
    free(tri);
    free(refs);
    free(stack);
    return SG_OK;
}

void sgp_bvh_free(sgp_bvh* b)
{
    free(b->nodes);
    free(b->tris);
    memset(b, 0, sizeof *b);
}
