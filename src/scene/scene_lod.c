/*
 * scene_lod.c — level of detail for ordinary meshes (engine2).
 *
 * Coarser index sets of a mesh's own vertices, built once when the mesh is first uploaded: vertex clustering on a grid
 * (a level's cells along the mesh's longest side: "grid"), each cluster represented by its member nearest to the
 * cluster's mean, triangles remapped and the collapsed ones dropped. The vertices stay the mesh's, so a skinned mesh
 * keeps its skin weights and palette; vertices only cluster with vertices of the same dominant joint, so an arm never
 * merges into the torso and stretches when it moves. cull.comp picks the level per instance and per view from the
 * bounding sphere's height on screen, with hysteresis, and gives shadow casters the next coarser level.
 *
 * Project settings ("sgpu": { "lod": { ... } }): "enabled" (true), "minVertices" (2000: smaller meshes have one level),
 * "grid" ([48, 24, 12]: up to three coarser levels), "screen" ([0.3, 0.12, 0.05]: the on-screen heights, as a fraction
 * of the view's height, below which levels 1, 2, 3 take over), "hysteresis" (0.15), "force" (-1 = automatic, else the
 * level every instance draws; also SGPU_LOD_FORCE and sg_game_set_lod_force).
 */
#include "scene_internal.h"

#include <math.h>
#include <stdlib.h>
#include <string.h>

void scene_lod_defaults(sg_scene* s)
{
    s->lod.on = true;
    s->lod.min_vertices = 2000;
    s->lod.levels = 3;
    s->lod.grid[0] = 48; s->lod.grid[1] = 24; s->lod.grid[2] = 12;
    s->lod.screen[0] = 0.30f; s->lod.screen[1] = 0.12f; s->lod.screen[2] = 0.05f;
    s->lod.hysteresis = 0.15f;
    s->lod.force = -1;
    const char* e = getenv("SGPU_LOD_FORCE");
    if (e && *e) s->lod.force = atoi(e);
}

void scene_lod_configure(sg_scene* s, const cJSON* lod)
{
    if (!cJSON_IsObject(lod)) return;
    const cJSON* v;
    if ((v = cJSON_GetObjectItemCaseSensitive(lod, "enabled")) && cJSON_IsBool(v)) s->lod.on = cJSON_IsTrue(v);
    if ((v = cJSON_GetObjectItemCaseSensitive(lod, "minVertices")) && cJSON_IsNumber(v) && v->valuedouble >= 3) s->lod.min_vertices = (uint32_t)v->valuedouble;
    if ((v = cJSON_GetObjectItemCaseSensitive(lod, "hysteresis")) && cJSON_IsNumber(v)) s->lod.hysteresis = (float)fmin(fmax(v->valuedouble, 0.0), 0.9);
    if ((v = cJSON_GetObjectItemCaseSensitive(lod, "force")) && cJSON_IsNumber(v) && !getenv("SGPU_LOD_FORCE")) s->lod.force = (int32_t)v->valuedouble;
    const cJSON* g = cJSON_GetObjectItemCaseSensitive(lod, "grid");
    if (cJSON_IsArray(g)) {
        uint32_t n = 0;
        for (const cJSON* x = g->child; x && n < 3; x = x->next) if (cJSON_IsNumber(x) && x->valuedouble >= 2) s->lod.grid[n++] = (float)x->valuedouble;
        s->lod.levels = n;
    }
    const cJSON* sc = cJSON_GetObjectItemCaseSensitive(lod, "screen");
    if (cJSON_IsArray(sc)) {
        uint32_t n = 0;
        for (const cJSON* x = sc->child; x && n < 3; x = x->next) if (cJSON_IsNumber(x)) s->lod.screen[n++] = (float)x->valuedouble;
    }
}

/* a vertex's joint with the largest weight (UINT32_MAX for a rigid mesh) */
static uint32_t dominant_joint(const scene_mesh* m, uint32_t v)
{
    if (!m->skin) return 0;
    const uint32_t* k = m->skin + (size_t)v * 4;
    uint32_t j[4] = { k[0] & 0xFFFFu, k[0] >> 16, k[1] & 0xFFFFu, k[1] >> 16 };
    uint32_t w[4] = { k[2] & 0xFFFFu, k[2] >> 16, k[3] & 0xFFFFu, k[3] >> 16 };
    uint32_t best = 0;
    for (int i = 1; i < 4; i++) if (w[i] > w[best]) best = (uint32_t)i;
    return j[best];
}

typedef struct cell { uint64_t key; uint32_t id; } cell;

static uint64_t mix64(uint64_t x) { x ^= x >> 33; x *= 0xff51afd7ed558ccdull; x ^= x >> 33; x *= 0xc4ceb9fe1a85ec53ull; x ^= x >> 33; return x; }

/* remap[v] = the representative vertex of v's cluster at this grid; returns false when out of memory */
static bool cluster(const scene_mesh* m, float cells, uint32_t* remap)
{
    uint32_t nv = m->vertex_count;
    float ext = 0;
    for (int k = 0; k < 3; k++) ext = fmaxf(ext, m->bmax[k] - m->bmin[k]);
    float size = ext > 0 ? ext / cells : 1.0f;
    uint32_t cap = 16;
    while (cap < nv * 2) cap <<= 1;
    cell* table = calloc(cap, sizeof *table);
    uint32_t* of = malloc((size_t)nv * sizeof *of);
    double* sum = calloc((size_t)nv * 4, sizeof *sum);   /* per cluster: x, y, z, count */
    uint32_t* best = malloc((size_t)nv * sizeof *best);
    float* bestd = malloc((size_t)nv * sizeof *bestd);
    if (!table || !of || !sum || !best || !bestd) { free(table); free(of); free(sum); free(best); free(bestd); return false; }
    uint32_t clusters = 0;
    for (uint32_t v = 0; v < nv; v++) {
        const float* p = m->vertices + (size_t)v * 8;
        uint64_t ix = (uint64_t)(uint32_t)(int32_t)floorf((p[0] - m->bmin[0]) / size) & 0xFFFFu;
        uint64_t iy = (uint64_t)(uint32_t)(int32_t)floorf((p[1] - m->bmin[1]) / size) & 0xFFFFu;
        uint64_t iz = (uint64_t)(uint32_t)(int32_t)floorf((p[2] - m->bmin[2]) / size) & 0xFFFFu;
        uint64_t key = (ix | iy << 16 | iz << 32 | (uint64_t)(dominant_joint(m, v) & 0xFFFFu) << 48) + 1;
        uint32_t h = (uint32_t)mix64(key) & (cap - 1);
        while (table[h].key && table[h].key != key) h = (h + 1) & (cap - 1);
        if (!table[h].key) { table[h].key = key; table[h].id = clusters++; }
        uint32_t c = table[h].id;
        of[v] = c;
        sum[c * 4 + 0] += p[0]; sum[c * 4 + 1] += p[1]; sum[c * 4 + 2] += p[2]; sum[c * 4 + 3] += 1.0;
    }
    for (uint32_t c = 0; c < clusters; c++) { best[c] = UINT32_MAX; bestd[c] = INFINITY; }
    for (uint32_t v = 0; v < nv; v++) {
        uint32_t c = of[v];
        const float* p = m->vertices + (size_t)v * 8;
        double n = sum[c * 4 + 3];
        float d = 0;
        for (int k = 0; k < 3; k++) { float e = p[k] - (float)(sum[c * 4 + k] / n); d += e * e; }
        if (d < bestd[c]) { bestd[c] = d; best[c] = v; }
    }
    for (uint32_t v = 0; v < nv; v++) remap[v] = best[of[v]];
    free(table); free(of); free(sum); free(best); free(bestd);
    return true;
}

/* Builds the mesh's coarser levels (once). Afterwards indices holds index_count + the levels' indices. */
void scene_mesh_build_lod(sg_scene* s, scene_mesh* m)
{
    if (m->lod_built) return;
    m->lod_built = true;
    if (!s->lod.on || !s->lod.levels || m->virtual_asset || m->virtual_file || !m->vertices || !m->indices || !m->submesh_count ||
        m->vertex_count < s->lod.min_vertices || m->index_count < 3)
        return;
    uint32_t levels = s->lod.levels;
    uint32_t* remap = malloc((size_t)m->vertex_count * sizeof *remap);
    uint32_t* extra = malloc((size_t)m->index_count * levels * sizeof *extra);   /* a level never has more indices than the mesh */
    scene_submesh* subs = calloc((size_t)levels * m->submesh_count, sizeof *subs);
    if (!remap || !extra || !subs) { free(remap); free(extra); free(subs); return; }
    uint32_t written = 0, built = 0;
    for (uint32_t l = 0; l < levels; l++) {
        if (!cluster(m, s->lod.grid[l], remap)) break;
        uint32_t level_start = written;
        for (uint32_t j = 0; j < m->submesh_count; j++) {
            const scene_submesh* sm = &m->submeshes[j];
            scene_submesh* out = &subs[(size_t)l * m->submesh_count + j];
            *out = *sm;
            out->first_index = m->index_count + written;
            for (uint32_t t = 0; t + 2 < sm->index_count; t += 3) {
                uint32_t a = remap[m->indices[sm->first_index + t]], b = remap[m->indices[sm->first_index + t + 1]],
                         c = remap[m->indices[sm->first_index + t + 2]];
                if (a == b || b == c || a == c) continue;
                extra[written++] = a; extra[written++] = b; extra[written++] = c;
            }
            out->index_count = m->index_count + written - out->first_index;
            if (!out->index_count) {   /* everything collapsed: keep one triangle's worth of nothing (draws are skipped) */
                out->first_index = sm->first_index;
                out->index_count = 0;
            }
        }
        /* a level that saves little is not worth a switch: stop here */
        if (l == 0 && (written - level_start) * 10 > m->index_count * 8) { written = level_start; break; }
        built = l + 1;
    }
    if (!built) { free(remap); free(extra); free(subs); return; }
    uint32_t* grown = realloc(m->indices, ((size_t)m->index_count + written) * sizeof *grown);
    if (!grown) { free(remap); free(extra); free(subs); return; }
    memcpy(grown + m->index_count, extra, (size_t)written * sizeof *extra);
    m->indices = grown;
    m->gpu_index_count = m->index_count + written;
    m->lod_levels = built;
    free(m->lod_submeshes);
    m->lod_submeshes = subs;
    free(remap);
    free(extra);
}
