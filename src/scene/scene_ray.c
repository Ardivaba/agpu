/* scene_ray.c — the ray scene: hardware acceleration structures over the GPU scene (README "Ray tracing").
 *
 * On devices with ray queries (sg_ray_query_supported) and while someone asked for it (sg_scene_set_ray_tracing, the
 * components module when a program traces; SGPU_RAY_SCENE=1):
 *   - one BLAS per mesh, one geometry per submesh (built from the scene's own vertex / index buffers; virtual-geometry
 *     meshes from their retained ordinary mesh, else their CPU source mesh uploaded once), rebuilt when the mesh's
 *     geometry changes, a budget per render;
 *   - every main render a TLAS over every instance slot. The instance records are written by a compute pass
 *     (shaders/scene/rt_instances.comp) from sg_instances as this render draws them, so the CPU does no per-instance
 *     work: it only records the build (one fixed-size build of `capacity` records, inactive ones have reference 0);
 *   - tables the shaders use to turn a hit into a surface: SgRayMesh per mesh (vertex / index addresses, geometry
 *     range) and SgRayGeom per geometry (local first index, count, submesh material), plus optional per-slot
 *     deformed instances: a module writes world-space vertices of an instance's mesh on the GPU (the components run
 *     their [Draw(Trace = true)] vertex hooks in a compute pass) and the scene builds (first) / refits (later) a BLAS of
 *     them; draw variants whose vertex hooks deform without tracing are left out (sg_scene_ray_set_exclude_variants).
 * The addresses reach every gameplay / component program through the skin table (binding 23, sgpu_scene.glsl
 * sg_ray_*); components/sgpu_raytrace.glsl has the GLSL API. */
#include "scene_internal.h"
#include "../game/module.h"

#include <stdio.h>
#include <stdlib.h>

#define RAY_MAX_GEOMS      256u        /* geometries (submeshes) per BLAS */
#define RAY_BUILD_BUDGET   64u         /* BLAS builds per render */
#define RAY_TRI_BUDGET     (4u << 20)  /* triangles built per render (a single bigger mesh still builds alone) */

typedef struct ray_mesh_rec { uint64_t vertices, indices; uint32_t geom_first, geom_count, flags, vertex_count; } ray_mesh_rec;   /* SgRayMesh */
typedef struct ray_geom_rec { uint32_t first_index, index_count, material, flags; } ray_geom_rec;                                 /* SgRayGeom */
_Static_assert(sizeof(ray_mesh_rec) == 32, "SgRayMesh");
_Static_assert(sizeof(ray_geom_rec) == 16, "SgRayGeom");
typedef struct ray_instance { float rows[12]; uint32_t custom_mask, sbt_flags; uint64_t reference; } ray_instance;   /* VkAccelerationStructureInstanceKHR */
_Static_assert(sizeof(ray_instance) == 64, "VkAccelerationStructureInstanceKHR");

typedef struct ray_blas {
    VkAccelerationStructureKHR as;
    sg_buffer   buf;
    uint64_t    address;
    uint64_t    sig;          /* the geometry it was built from (0 = none) */
    sg_buffer   proxy;        /* virtual-geometry source mesh uploaded for tracing (8-float vertices, then indices) */
    uint64_t    proxy_sig;
    scene_mesh  trace_view;   /* the mesh as traced through its "trace" proxy: the proxy's counts and primitives */
    scene_submesh* trace_subs;   /* the proxy's primitives with the real mesh's materials (its material ordinals) */
    uint32_t    trace_sub_count;
    uint64_t    trace_subs_sig;
    uint64_t    failed_sig;   /* a build of this geometry failed: don't retry it every render */
} ray_blas;

struct scene_ray {
    ray_blas*   blas; uint32_t blas_cap;
    ray_mesh_rec* mesh_cpu; uint32_t mesh_cpu_count, mesh_cpu_cap;
    ray_geom_rec* geom_cpu; uint32_t geom_cpu_count, geom_cpu_cap;
    uint64_t*   blas_cpu; uint32_t blas_cpu_count;
    sg_buffer   meshes_gpu, geoms_gpu, blas_gpu, dummy;
    sg_buffer   instances;    uint32_t inst_cap;
    sg_buffer   tlas_buf;     VkAccelerationStructureKHR tlas; uint64_t tlas_address; uint32_t tlas_cap;
    sg_buffer   scratch;
    VkDeviceSize scratch_need, scratch_tlas; uint32_t scratch_age;   /* scratch_settle */
    bool        built;
    uint32_t    mesh_count;   /* ray mesh records (scene meshes + override records) */
    bool        logged;
    uint64_t    geom_hash, blas_hash;   /* last uploaded table contents */
    /* deformed instances (sg_scene_ray_set_deformed): their BLASes, the per-slot override table (uvec4: BLAS address,
       ray mesh record, flags) the instance writer reads */
    struct ray_deformed { uint32_t slot, mesh; uint64_t vertices; VkAccelerationStructureKHR as; sg_buffer buf; uint64_t address;
                          uint64_t sig; bool built, written; }* def;
    uint32_t    def_count, def_cap;
    uint32_t*   over_cpu; uint32_t over_cap;   /* 4 words per slot */
    sg_buffer   over_gpu;
    uint64_t    over_hash;
    uint32_t    over_slots;
    uint32_t    exclude_mask;
};

void sg_scene_set_ray_tracing(sg_scene* s, bool on) { if (s) s->ray_requested = on || s->ray_env; }
bool sg_scene_ray_tracing(sg_scene* s) { return s && s->ray_requested && sg_ray_query_supported(s->ctx); }

static VkDeviceSize align_up(VkDeviceSize v, VkDeviceSize a) { return a ? (v + a - 1) / a * a : v; }

static void blas_release(sg_scene* s, ray_blas* b, bool deferred)
{
    if (deferred) {
        scene_retire_as(s, b->as);
        scene_retire_buffer(s, &b->buf);
    } else {
        if (b->as) vkDestroyAccelerationStructureKHR(s->ctx->device, b->as, NULL);
        sg_buffer_destroy(s->ctx, &b->buf);
    }
    b->as = VK_NULL_HANDLE;
    b->address = 0;
    b->sig = 0;
}

struct ray_deformed;
static void deformed_release(sg_scene* s, struct ray_deformed* d, bool deferred);

void scene_ray_destroy(sg_scene* s)
{
    struct scene_ray* r = s->ray;
    if (!r) return;
    for (uint32_t i = 0; i < r->blas_cap; i++) { blas_release(s, &r->blas[i], false); sg_buffer_destroy(s->ctx, &r->blas[i].proxy); }
    for (uint32_t k = 0; k < r->def_count; k++) deformed_release(s, &r->def[k], false);
    free(r->def); free(r->over_cpu);
    sg_buffer_destroy(s->ctx, &r->over_gpu);
    if (r->tlas) vkDestroyAccelerationStructureKHR(s->ctx->device, r->tlas, NULL);
    sg_buffer* bufs[] = { &r->meshes_gpu, &r->geoms_gpu, &r->blas_gpu, &r->dummy, &r->instances, &r->tlas_buf, &r->scratch };
    for (size_t i = 0; i < sizeof bufs / sizeof bufs[0]; i++) sg_buffer_destroy(s->ctx, bufs[i]);
    for (uint32_t k = 0; k < r->blas_cap; k++) free(r->blas[k].trace_subs);
    free(r->blas); free(r->mesh_cpu); free(r->geom_cpu); free(r->blas_cpu);
    free(r);
    s->ray = NULL;
}

void scene_ray_table(sg_scene* s, uint64_t addr[3], uint32_t* flags, uint32_t* mesh_count)
{
    struct scene_ray* r = s->ray;
    bool on = r && r->built && sg_scene_ray_tracing(s);
    addr[0] = on ? r->tlas_address : 0;
    addr[1] = on ? r->meshes_gpu.address : 0;
    addr[2] = on ? r->geoms_gpu.address : 0;
    *flags = on ? 1u : 0u;
    *mesh_count = on ? r->mesh_count : 0;
}

static struct scene_ray* ray_state(sg_scene* s)
{
    if (!s->ray) s->ray = calloc(1, sizeof *s->ray);
    return s->ray;
}

static void deformed_release(sg_scene* s, struct ray_deformed* d, bool deferred)
{
    if (deferred) { scene_retire_as(s, d->as); scene_retire_buffer(s, &d->buf); }
    else { if (d->as) vkDestroyAccelerationStructureKHR(s->ctx->device, d->as, NULL); sg_buffer_destroy(s->ctx, &d->buf); }
    d->as = VK_NULL_HANDLE; d->address = 0; d->built = false; d->sig = 0;
}

void sg_scene_ray_set_deformed(sg_scene* s, const sg_scene_ray_deform* recs, uint32_t count)
{
    if (!s) return;
    struct scene_ray* r = ray_state(s);
    if (!r) return;
    struct ray_deformed* nd = count ? calloc(count, sizeof *nd) : NULL;
    if (count && !nd) return;
    for (uint32_t i = 0; i < count; i++) {
        nd[i].slot = recs[i].slot; nd[i].mesh = recs[i].mesh; nd[i].vertices = recs[i].vertices;
        /* the same record keeps its BLAS (refits continue) */
        for (uint32_t k = 0; k < r->def_count; k++) {
            struct ray_deformed* o = &r->def[k];
            if (o->as && o->slot == nd[i].slot && o->mesh == nd[i].mesh && o->vertices == nd[i].vertices) {
                nd[i].as = o->as; nd[i].buf = o->buf; nd[i].address = o->address; nd[i].sig = o->sig; nd[i].built = o->built;
                o->as = VK_NULL_HANDLE; memset(&o->buf, 0, sizeof o->buf);
                break;
            }
        }
    }
    for (uint32_t k = 0; k < r->def_count; k++) deformed_release(s, &r->def[k], true);
    free(r->def);
    r->def = nd;
    r->def_count = r->def_cap = count;
}

void sg_scene_ray_deformed_written(sg_scene* s, uint32_t first, uint32_t count)
{
    struct scene_ray* r = s ? s->ray : NULL;
    if (!r) return;
    for (uint32_t i = 0; i < count && first + i < r->def_count; i++) r->def[first + i].written = true;
}

void sg_scene_ray_set_exclude_variants(sg_scene* s, uint32_t mask)
{
    struct scene_ray* r = s ? ray_state(s) : NULL;
    if (r) r->exclude_mask = mask;
}

static bool grow(void** p, uint32_t* cap, uint32_t need, size_t elem)
{
    if (need <= *cap) return true;
    uint32_t c = *cap ? *cap : 64;
    while (c < need) c *= 2;
    void* n = realloc(*p, (size_t)c * elem);
    if (!n) return false;
    memset((char*)n + (size_t)*cap * elem, 0, (size_t)(c - *cap) * elem);
    *p = n;
    *cap = c;
    return true;
}

/* a GPU table with content: (re)created when too small, written when changed (vkCmdUpdateBuffer in 64 KB pieces) */
static bool table_upload(sg_scene* s, VkCommandBuffer cmd, sg_buffer* b, const void* data, VkDeviceSize bytes, bool changed)
{
    VkDeviceSize need = bytes < 16 ? 16 : bytes;
    if (!b->buffer || b->size < need) {
        scene_retire_buffer(s, b);
        if (sg_buffer_create(s->ctx, need * 2, 0, SG_MEM_GPU, b)) { memset(b, 0, sizeof *b); return false; }
        changed = true;
    }
    if (!changed || !bytes) return true;
    for (VkDeviceSize off = 0; off < bytes; off += 65536) {
        VkDeviceSize n = bytes - off < 65536 ? bytes - off : 65536;
        vkCmdUpdateBuffer(cmd, b->buffer, off, (n + 3) & ~(VkDeviceSize)3, (const char*)data + off);
    }
    return true;
}

/* one number into a signature. Every render makes one for every mesh and each of its submeshes, so it is a step and not a
   whole sg_hash64 with its call and its closing rounds. Compared with what this run kept, never kept on disk. Each step is
   reversible: what differs in one number never gives the same */
static inline uint64_t mix64(uint64_t h, uint64_t v)
{
    h = (h ^ v) * 0x9E3779B97F4A7C15ull;
    return h ^ h >> 32;
}
/* has a table changed since the last frame? The same steps */
static uint64_t table_hash(const void* data, size_t bytes, uint64_t h)
{
    const uint8_t* p = data;
    for (; bytes >= 8; p += 8, bytes -= 8) {
        uint64_t v;
        memcpy(&v, p, 8);
        h = mix64(h, v);
    }
    return bytes ? sg_hash64(p, bytes, h) : h;
}

/* where a mesh's traced geometry lives: the scene's buffers (ordinary meshes, a virtual mesh's retained fallback), or a
   proxy upload of a virtual mesh's CPU source. false = nothing to trace. */
static bool mesh_source(sg_scene* s, struct scene_ray* r, uint32_t id, VkCommandBuffer cmd, uint64_t* vaddr, uint64_t* iaddr,
                        const scene_mesh** src_out)
{
    scene_mesh* m = &s->meshes[id];
    if (!m->alive || !m->uploaded || m->internal) return false;
    /* A procedural virtual grid's template places no geometry: its surface exists only in its vertex hook. */
    if (m->virtual_grid_tile) return false;
    const scene_mesh* src = m;
    bool virtual_mesh = m->virtual_file || m->virtual_asset;
    if (virtual_mesh) {
        if (m->legacy_fallback && m->legacy_fallback->uploaded && !m->legacy_fallback->virtual_file) src = m->legacy_fallback;
        else src = NULL;
    }
    if (src) {
        if (src->index_count < 3 || !src->vertex_count || !s->vertices.address || !s->indices.address) return false;
        *vaddr = s->vertices.address + (uint64_t)src->vtx_offset * 32u;
        *iaddr = s->indices.address + (uint64_t)src->idx_offset * 4u;
        *src_out = src;
        return true;
    }
    /* virtual geometry without a retained ordinary mesh: its CPU source, or its "trace" proxy, goes up once */
    const float* tv = m->trace_vertices ? m->trace_vertices : m->vertices;
    const uint32_t* ti = m->trace_vertices ? m->trace_indices : m->indices;
    uint32_t tvn = m->trace_vertices ? m->trace_vertex_count : m->vertex_count, tin = m->trace_vertices ? m->trace_index_count : m->index_count;
    if (!tv || !ti || tin < 3 || !tvn) return false;
    ray_blas* b = &r->blas[id];
    uint64_t psig = mix64(mix64(mix64((uint64_t)(uintptr_t)tv, tvn), tin), (uint64_t)(uintptr_t)ti);
    VkDeviceSize vbytes = (VkDeviceSize)tvn * 32u, ibytes = (VkDeviceSize)tin * 4u;
    if (!b->proxy.buffer || b->proxy_sig != psig) {
        scene_retire_buffer(s, &b->proxy);
        sg_buffer staging;
        if (sg_buffer_create(s->ctx, vbytes + ibytes, 0, SG_MEM_UPLOAD, &staging)) return false;
        memcpy(staging.mapped, tv, (size_t)vbytes);
        memcpy((char*)staging.mapped + vbytes, ti, (size_t)ibytes);
        if (sg_buffer_create(s->ctx, vbytes + ibytes, VK_BUFFER_USAGE_ACCELERATION_STRUCTURE_BUILD_INPUT_READ_ONLY_BIT_KHR, SG_MEM_GPU, &b->proxy)) {
            sg_buffer_destroy(s->ctx, &staging);
            memset(&b->proxy, 0, sizeof b->proxy);
            return false;
        }
        VkBufferCopy c = { 0, 0, vbytes + ibytes };
        vkCmdCopyBuffer(cmd, staging.buffer, b->proxy.buffer, 1, &c);
        scene_retire_buffer(s, &staging);
        b->proxy_sig = psig;
    }
    *vaddr = b->proxy.address;
    *iaddr = b->proxy.address + vbytes;
    if (m->trace_vertices) {
        /* the proxy has its own counts and primitives; a primitive's asset material is the real mesh's material
           ordinal (tools/proxy.mjs orders them so), resolved here to the real mesh's material id */
        if (b->trace_subs_sig != psig || (!b->trace_subs && m->trace_submesh_count)) {
            free(b->trace_subs); b->trace_subs = NULL; b->trace_sub_count = 0;
            uint32_t n = m->trace_submesh_count > RAY_MAX_GEOMS ? RAY_MAX_GEOMS : m->trace_submesh_count;
            b->trace_subs = n ? calloc(n, sizeof *b->trace_subs) : NULL;
            if (b->trace_subs) {
                for (uint32_t g = 0; g < n; g++) {
                    scene_submesh t = m->trace_submeshes[g];
                    uint32_t material = UINT32_MAX;
                    for (uint32_t k = 0; k < m->submesh_count && material == UINT32_MAX; k++)
                        if (m->submeshes[k].asset_material == t.asset_material) material = m->submeshes[k].material;
                    if (material == UINT32_MAX && m->submesh_count) material = m->submeshes[0].material;
                    t.material = material;
                    b->trace_subs[g] = t;
                }
                b->trace_sub_count = n;
            }
            b->trace_subs_sig = psig;
        }
        b->trace_view = *m;
        b->trace_view.vertex_count = tvn; b->trace_view.index_count = tin;
        b->trace_view.submesh_count = b->trace_sub_count; b->trace_view.submeshes = b->trace_subs;
        *src_out = &b->trace_view;
        return true;
    }
    *src_out = m;
    return true;
}

static bool ensure_scratch(sg_scene* s, struct scene_ray* r, VkDeviceSize bytes)
{
    if (bytes > r->scratch_need) r->scratch_need = bytes;
    if (r->scratch.buffer && r->scratch.size >= bytes) return true;
    scene_retire_buffer(s, &r->scratch);
    VkDeviceSize n = bytes < (1u << 20) ? (1u << 20) : bytes;
    if (sg_buffer_create(s->ctx, n + s->ctx->core->as_scratch_align, 0, SG_MEM_GPU, &r->scratch)) { memset(&r->scratch, 0, sizeof r->scratch); return false; }
    return true;
}

/* The trees of all meshes are built at a start, many at once, and need a large workbench; afterwards a frame needs a
   fraction of it (refits, the instances' tree). So what four seconds didn't need goes back: 40 MB in a game with 665 meshes. */
static bool scratch_settle(sg_scene* s, struct scene_ray* r)
{
    if (++r->scratch_age < 240) return true;
    VkDeviceSize need = r->scratch_need > r->scratch_tlas ? r->scratch_need : r->scratch_tlas;
    r->scratch_age = 0;
    r->scratch_need = 0;
    if (!r->scratch.buffer || r->scratch.size < (4u << 20) || need > r->scratch.size / 2) return true;
    scene_retire_buffer(s, &r->scratch);
    return ensure_scratch(s, r, need + need / 4);
}

static uint64_t scratch_address(sg_scene* s, struct scene_ray* r, VkDeviceSize offset)
{
    return align_up(r->scratch.address, s->ctx->core->as_scratch_align) + offset;
}

/* deformed instances written this render: a BLAS build (first time, or the mesh changed) or a refit (an update of the
   same build: fast, topology fixed) from their world-space vertices; the mesh records (mesh_cpu) give the geometry */
static void update_deformed(sg_scene* s, struct scene_ray* r, VkCommandBuffer cmd, uint32_t mesh_count)
{
    sg_context* ctx = s->ctx;
    const VkDeviceSize align = ctx->core->as_scratch_align;
    enum { BATCH = 64 };
    VkAccelerationStructureBuildGeometryInfoKHR infos[BATCH];
    VkAccelerationStructureGeometryKHR* geoms[BATCH];
    VkAccelerationStructureBuildRangeInfoKHR* ranges[BATCH];
    VkDeviceSize offs[BATCH];
    uint32_t ids[BATCH];
    uint32_t k = 0;
    while (k < r->def_count) {
        uint32_t nb = 0;
        VkDeviceSize scratch = 0;
        for (; k < r->def_count && nb < BATCH; k++) {
            struct ray_deformed* d = &r->def[k];
            if (!d->written) continue;
            d->written = false;
            if (d->mesh >= mesh_count || !r->mesh_cpu[d->mesh].geom_count || !d->vertices) { if (d->as) deformed_release(s, d, true); continue; }
            const ray_mesh_rec* m = &r->mesh_cpu[d->mesh];
            uint64_t sig = mix64(mix64(mix64(mix64(77, m->indices), m->vertex_count), m->geom_count), d->vertices);
            for (uint32_t g = 0; g < m->geom_count; g++) sig = mix64(mix64(sig, r->geom_cpu[m->geom_first + g].first_index), r->geom_cpu[m->geom_first + g].index_count);
            bool update = d->built && d->sig == sig && d->as;
            if (!update && d->as) deformed_release(s, d, true);
            VkAccelerationStructureGeometryKHR* gs = calloc(m->geom_count, sizeof *gs);
            VkAccelerationStructureBuildRangeInfoKHR* rs = calloc(m->geom_count, sizeof *rs);
            uint32_t* counts = calloc(m->geom_count, sizeof *counts);
            if (!gs || !rs || !counts) { free(gs); free(rs); free(counts); continue; }
            for (uint32_t g = 0; g < m->geom_count; g++) {
                const ray_geom_rec* gr = &r->geom_cpu[m->geom_first + g];
                gs[g] = (VkAccelerationStructureGeometryKHR){
                    .sType = VK_STRUCTURE_TYPE_ACCELERATION_STRUCTURE_GEOMETRY_KHR, .geometryType = VK_GEOMETRY_TYPE_TRIANGLES_KHR,
                    .geometry.triangles = { .sType = VK_STRUCTURE_TYPE_ACCELERATION_STRUCTURE_GEOMETRY_TRIANGLES_DATA_KHR,
                        .vertexFormat = VK_FORMAT_R32G32B32_SFLOAT, .vertexData.deviceAddress = d->vertices, .vertexStride = 32,
                        .maxVertex = m->vertex_count ? m->vertex_count - 1 : 0, .indexType = VK_INDEX_TYPE_UINT32,
                        .indexData.deviceAddress = m->indices + (uint64_t)gr->first_index * 4u } };
                counts[g] = gr->index_count / 3;
                rs[g] = (VkAccelerationStructureBuildRangeInfoKHR){ .primitiveCount = counts[g] };
            }
            VkAccelerationStructureBuildGeometryInfoKHR info = {
                .sType = VK_STRUCTURE_TYPE_ACCELERATION_STRUCTURE_BUILD_GEOMETRY_INFO_KHR, .type = VK_ACCELERATION_STRUCTURE_TYPE_BOTTOM_LEVEL_KHR,
                .flags = VK_BUILD_ACCELERATION_STRUCTURE_PREFER_FAST_TRACE_BIT_KHR | VK_BUILD_ACCELERATION_STRUCTURE_ALLOW_UPDATE_BIT_KHR,
                .mode = update ? VK_BUILD_ACCELERATION_STRUCTURE_MODE_UPDATE_KHR : VK_BUILD_ACCELERATION_STRUCTURE_MODE_BUILD_KHR,
                .geometryCount = m->geom_count, .pGeometries = gs };
            VkAccelerationStructureBuildSizesInfoKHR sz = { .sType = VK_STRUCTURE_TYPE_ACCELERATION_STRUCTURE_BUILD_SIZES_INFO_KHR };
            vkGetAccelerationStructureBuildSizesKHR(ctx->device, VK_ACCELERATION_STRUCTURE_BUILD_TYPE_DEVICE_KHR, &info, counts, &sz);
            free(counts);
            if (!update) {
                VkAccelerationStructureCreateInfoKHR ci = { .sType = VK_STRUCTURE_TYPE_ACCELERATION_STRUCTURE_CREATE_INFO_KHR,
                    .size = sz.accelerationStructureSize, .type = VK_ACCELERATION_STRUCTURE_TYPE_BOTTOM_LEVEL_KHR };
                if (sg_buffer_create(ctx, sz.accelerationStructureSize, VK_BUFFER_USAGE_ACCELERATION_STRUCTURE_STORAGE_BIT_KHR, SG_MEM_GPU, &d->buf)) {
                    memset(&d->buf, 0, sizeof d->buf); free(gs); free(rs); continue;
                }
                ci.buffer = d->buf.buffer;
                if (vkCreateAccelerationStructureKHR(ctx->device, &ci, NULL, &d->as) != VK_SUCCESS) {
                    sg_buffer_destroy(ctx, &d->buf); d->as = VK_NULL_HANDLE; free(gs); free(rs); continue;
                }
                VkAccelerationStructureDeviceAddressInfoKHR ai = { .sType = VK_STRUCTURE_TYPE_ACCELERATION_STRUCTURE_DEVICE_ADDRESS_INFO_KHR, .accelerationStructure = d->as };
                d->address = vkGetAccelerationStructureDeviceAddressKHR(ctx->device, &ai);
                d->sig = sig;
            }
            info.dstAccelerationStructure = d->as;
            if (update) info.srcAccelerationStructure = d->as;
            infos[nb] = info; geoms[nb] = gs; ranges[nb] = rs; ids[nb] = (uint32_t)(d - r->def);
            offs[nb] = scratch;
            scratch += align_up(update ? sz.updateScratchSize : sz.buildScratchSize, align);
            nb++;
        }
        if (!nb) continue;
        if (ensure_scratch(s, r, scratch)) {
            const VkAccelerationStructureBuildRangeInfoKHR* pr[BATCH];
            for (uint32_t i = 0; i < nb; i++) { infos[i].scratchData.deviceAddress = scratch_address(s, r, offs[i]); pr[i] = ranges[i]; }
            vkCmdBuildAccelerationStructuresKHR(cmd, nb, infos, pr);
            for (uint32_t i = 0; i < nb; i++) r->def[ids[i]].built = true;
            VkMemoryBarrier2 mb = { .sType = VK_STRUCTURE_TYPE_MEMORY_BARRIER_2,
                .srcStageMask = VK_PIPELINE_STAGE_2_ACCELERATION_STRUCTURE_BUILD_BIT_KHR, .srcAccessMask = VK_ACCESS_2_ACCELERATION_STRUCTURE_WRITE_BIT_KHR,
                .dstStageMask = VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT,
                .dstAccessMask = VK_ACCESS_2_ACCELERATION_STRUCTURE_READ_BIT_KHR | VK_ACCESS_2_ACCELERATION_STRUCTURE_WRITE_BIT_KHR | VK_ACCESS_2_MEMORY_READ_BIT };
            VkDependencyInfo di = { .sType = VK_STRUCTURE_TYPE_DEPENDENCY_INFO, .memoryBarrierCount = 1, .pMemoryBarriers = &mb };
            vkCmdPipelineBarrier2(cmd, &di);
        }
        for (uint32_t i = 0; i < nb; i++) { free(geoms[i]); free(ranges[i]); }
    }
}

/* BLAS builds of the meshes whose geometry changed (budgeted); every mesh's table records */
static bool update_blas(sg_scene* s, struct scene_ray* r, VkCommandBuffer cmd)
{
    sg_context* ctx = s->ctx;
    uint32_t n = s->mesh_count;
    if (!grow((void**)&r->blas, &r->blas_cap, n ? n : 1, sizeof *r->blas)) return false;
    /* meshes removed past the end */
    for (uint32_t i = n; i < r->blas_cap; i++) if (r->blas[i].as) blas_release(s, &r->blas[i], true);

    typedef struct pending { uint32_t id; VkAccelerationStructureBuildGeometryInfoKHR info; VkAccelerationStructureGeometryKHR* geoms;
                             VkAccelerationStructureBuildRangeInfoKHR* ranges; VkDeviceSize scratch; uint64_t sig; } pending;
    pending jobs[RAY_BUILD_BUDGET];
    uint32_t njobs = 0, tris = 0;
    VkDeviceSize scratch_total = 0;
    const VkDeviceSize align = ctx->core->as_scratch_align;
    bool changed = false;

    r->geom_cpu_count = 0;
    if (!grow((void**)&r->mesh_cpu, &r->mesh_cpu_cap, n + r->def_count + 1, sizeof *r->mesh_cpu)) return false;
    if (!r->blas_cpu || r->blas_cpu_count < n) {
        uint64_t* p = realloc(r->blas_cpu, (size_t)(n ? n : 1) * sizeof *p);
        if (!p) return false;
        r->blas_cpu = p;
        r->blas_cpu_count = n ? n : 1;
    }
    for (uint32_t id = 0; id < n; id++) {
        ray_blas* b = &r->blas[id];
        uint64_t vaddr = 0, iaddr = 0;
        const scene_mesh* src = NULL;
        bool ok = mesh_source(s, r, id, cmd, &vaddr, &iaddr, &src);
        uint32_t gcount = ok ? (src->submesh_count ? src->submesh_count : 1) : 0;
        if (gcount > RAY_MAX_GEOMS) gcount = RAY_MAX_GEOMS;
        uint64_t sig = 0;
        if (ok) {
            sig = mix64(mix64(mix64(mix64(1469598103934665603ull, vaddr), iaddr), src->vertex_count), src->index_count);
            for (uint32_t g = 0; g < gcount && src->submesh_count; g++)
                sig = mix64(mix64(sig, src->submeshes[g].first_index), src->submeshes[g].index_count);
        }
        /* table records (every render: cheap, compared before upload) */
        ray_mesh_rec mr = { 0 };
        if (ok) {
            if (!grow((void**)&r->geom_cpu, &r->geom_cpu_cap, r->geom_cpu_count + gcount, sizeof *r->geom_cpu)) return false;
            mr = (ray_mesh_rec){ vaddr, iaddr, r->geom_cpu_count, gcount, 0, src->vertex_count };
            const scene_mesh* mm = &s->meshes[id];   /* materials: the mesh's own submeshes when they match */
            for (uint32_t g = 0; g < gcount; g++) {
                ray_geom_rec* gr = &r->geom_cpu[r->geom_cpu_count++];
                if (src->submesh_count) {
                    gr->first_index = src->submeshes[g].first_index;
                    gr->index_count = src->submeshes[g].index_count;
                    /* a proxy's primitives carry the real materials already (trace_subs); a fallback mesh takes mm's by index */
                    gr->material = !mm->trace_vertices && g < mm->submesh_count ? mm->submeshes[g].material : src->submeshes[g].material;
                } else {
                    gr->first_index = 0; gr->index_count = src->index_count; gr->material = 0;
                }
                gr->flags = 0;
            }
        }
        if (memcmp(&r->mesh_cpu[id], &mr, sizeof mr)) { r->mesh_cpu[id] = mr; changed = true; }
        if (sig != b->sig && b->as) { blas_release(s, b, true); changed = true; }
        if (!ok || sig == b->sig) goto record;
        if (b->failed_sig == sig) goto record;
        if (njobs >= RAY_BUILD_BUDGET || (njobs && tris + src->index_count / 3 > RAY_TRI_BUDGET)) goto record;   /* next render */
        {
            pending* j = &jobs[njobs];
            j->id = id;
            j->sig = sig;
            j->geoms = calloc(gcount, sizeof *j->geoms);
            j->ranges = calloc(gcount, sizeof *j->ranges);
            uint32_t* counts = calloc(gcount, sizeof *counts);
            if (!j->geoms || !j->ranges || !counts) { free(j->geoms); free(j->ranges); free(counts); goto record; }
            for (uint32_t g = 0; g < gcount; g++) {
                uint32_t first = src->submesh_count ? src->submeshes[g].first_index : 0;
                uint32_t count = src->submesh_count ? src->submeshes[g].index_count : src->index_count;
                if (first + count > src->index_count) count = first < src->index_count ? src->index_count - first : 0;
                j->geoms[g] = (VkAccelerationStructureGeometryKHR){
                    .sType = VK_STRUCTURE_TYPE_ACCELERATION_STRUCTURE_GEOMETRY_KHR, .geometryType = VK_GEOMETRY_TYPE_TRIANGLES_KHR,
                    .geometry.triangles = { .sType = VK_STRUCTURE_TYPE_ACCELERATION_STRUCTURE_GEOMETRY_TRIANGLES_DATA_KHR,
                        .vertexFormat = VK_FORMAT_R32G32B32_SFLOAT, .vertexData.deviceAddress = vaddr, .vertexStride = 32,
                        .maxVertex = src->vertex_count - 1, .indexType = VK_INDEX_TYPE_UINT32,
                        .indexData.deviceAddress = iaddr + (uint64_t)first * 4u },
                    .flags = 0,   /* instances force opaque / non-opaque (rt_instances.comp) */
                };
                counts[g] = count / 3;
                j->ranges[g] = (VkAccelerationStructureBuildRangeInfoKHR){ .primitiveCount = count / 3 };
            }
            j->info = (VkAccelerationStructureBuildGeometryInfoKHR){
                .sType = VK_STRUCTURE_TYPE_ACCELERATION_STRUCTURE_BUILD_GEOMETRY_INFO_KHR, .type = VK_ACCELERATION_STRUCTURE_TYPE_BOTTOM_LEVEL_KHR,
                .flags = VK_BUILD_ACCELERATION_STRUCTURE_PREFER_FAST_TRACE_BIT_KHR, .mode = VK_BUILD_ACCELERATION_STRUCTURE_MODE_BUILD_KHR,
                .geometryCount = gcount, .pGeometries = j->geoms,
            };
            VkAccelerationStructureBuildSizesInfoKHR sz = { .sType = VK_STRUCTURE_TYPE_ACCELERATION_STRUCTURE_BUILD_SIZES_INFO_KHR };
            vkGetAccelerationStructureBuildSizesKHR(ctx->device, VK_ACCELERATION_STRUCTURE_BUILD_TYPE_DEVICE_KHR, &j->info, counts, &sz);
            free(counts);
            if (sg_buffer_create(ctx, sz.accelerationStructureSize, VK_BUFFER_USAGE_ACCELERATION_STRUCTURE_STORAGE_BIT_KHR, SG_MEM_GPU, &b->buf)) {
                memset(&b->buf, 0, sizeof b->buf);
                free(j->geoms); free(j->ranges);
                b->failed_sig = sig;
                goto record;
            }
            VkAccelerationStructureCreateInfoKHR ci = { .sType = VK_STRUCTURE_TYPE_ACCELERATION_STRUCTURE_CREATE_INFO_KHR,
                .buffer = b->buf.buffer, .size = sz.accelerationStructureSize, .type = VK_ACCELERATION_STRUCTURE_TYPE_BOTTOM_LEVEL_KHR };
            if (vkCreateAccelerationStructureKHR(ctx->device, &ci, NULL, &b->as) != VK_SUCCESS) {
                sg_buffer_destroy(ctx, &b->buf);
                b->as = VK_NULL_HANDLE;
                free(j->geoms); free(j->ranges);
                b->failed_sig = sig;
                goto record;
            }
            j->info.dstAccelerationStructure = b->as;
            j->scratch = scratch_total;
            scratch_total += align_up(sz.buildScratchSize, align);
            tris += src->index_count / 3;
            njobs++;
        }
record:
        r->blas_cpu[id] = 0;   /* filled after the builds below */
    }
    if (njobs) {
        if (!ensure_scratch(s, r, scratch_total)) {
            for (uint32_t k = 0; k < njobs; k++) { blas_release(s, &r->blas[jobs[k].id], true); free(jobs[k].geoms); free(jobs[k].ranges); }
            njobs = 0;
        } else {
            VkAccelerationStructureBuildGeometryInfoKHR infos[RAY_BUILD_BUDGET];
            const VkAccelerationStructureBuildRangeInfoKHR* ranges[RAY_BUILD_BUDGET];
            for (uint32_t k = 0; k < njobs; k++) {
                infos[k] = jobs[k].info;
                infos[k].scratchData.deviceAddress = scratch_address(s, r, jobs[k].scratch);
                ranges[k] = jobs[k].ranges;
            }
            vkCmdBuildAccelerationStructuresKHR(cmd, njobs, infos, ranges);
            for (uint32_t k = 0; k < njobs; k++) {
                ray_blas* b = &r->blas[jobs[k].id];
                VkAccelerationStructureDeviceAddressInfoKHR ai = { .sType = VK_STRUCTURE_TYPE_ACCELERATION_STRUCTURE_DEVICE_ADDRESS_INFO_KHR,
                                                                   .accelerationStructure = b->as };
                b->address = vkGetAccelerationStructureDeviceAddressKHR(ctx->device, &ai);
                b->sig = jobs[k].sig;
                b->failed_sig = 0;
                free(jobs[k].geoms); free(jobs[k].ranges);
            }
            changed = true;
            /* builds complete before anything reads the BLAS or reuses the scratch */
            VkMemoryBarrier2 mb = { .sType = VK_STRUCTURE_TYPE_MEMORY_BARRIER_2,
                .srcStageMask = VK_PIPELINE_STAGE_2_ACCELERATION_STRUCTURE_BUILD_BIT_KHR, .srcAccessMask = VK_ACCESS_2_ACCELERATION_STRUCTURE_WRITE_BIT_KHR,
                .dstStageMask = VK_PIPELINE_STAGE_2_ACCELERATION_STRUCTURE_BUILD_BIT_KHR | VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT,
                .dstAccessMask = VK_ACCESS_2_ACCELERATION_STRUCTURE_READ_BIT_KHR | VK_ACCESS_2_ACCELERATION_STRUCTURE_WRITE_BIT_KHR | VK_ACCESS_2_MEMORY_READ_BIT };
            VkDependencyInfo di = { .sType = VK_STRUCTURE_TYPE_DEPENDENCY_INFO, .memoryBarrierCount = 1, .pMemoryBarriers = &mb };
            vkCmdPipelineBarrier2(cmd, &di);
        }
    }
    for (uint32_t id = 0; id < n; id++) r->blas_cpu[id] = r->blas[id].as ? r->blas[id].address : 0;
    /* deformed instances: their records after the meshes (the mesh's geometries, world-space vertices) */
    uint32_t total = n;
    update_deformed(s, r, cmd, n);
    for (uint32_t k = 0; k < r->def_count; k++) {
        ray_mesh_rec e = { 0 };
        if (r->def[k].mesh < n) { e = r->mesh_cpu[r->def[k].mesh]; e.vertices = r->def[k].vertices; e.flags |= 2u; /* SG_RAY_MESH_WORLD */ }
        if (memcmp(&r->mesh_cpu[total], &e, sizeof e)) { r->mesh_cpu[total] = e; changed = true; }
        total++;
    }
    if (total != r->mesh_count) changed = true;
    r->mesh_count = total;
    r->mesh_cpu_count = total;
    /* tables: always compared content (cheap per mesh, nothing per instance) */
    uint64_t gh = table_hash(r->geom_cpu, (size_t)r->geom_cpu_count * sizeof *r->geom_cpu, 7), bh = table_hash(r->blas_cpu, (size_t)n * 8u, 9);
    bool gchanged = changed || gh != r->geom_hash, bchanged = changed || bh != r->blas_hash;
    r->geom_hash = gh; r->blas_hash = bh;
    if (!table_upload(s, cmd, &r->meshes_gpu, r->mesh_cpu, (VkDeviceSize)total * sizeof *r->mesh_cpu, changed)) return false;
    if (!table_upload(s, cmd, &r->geoms_gpu, r->geom_cpu, (VkDeviceSize)r->geom_cpu_count * sizeof *r->geom_cpu, gchanged)) return false;
    if (!table_upload(s, cmd, &r->blas_gpu, r->blas_cpu, (VkDeviceSize)n * 8u, bchanged)) return false;
    return true;
}

/* the overrides of the deformed records whose BLAS exists; uploaded when they change */
static bool update_overrides(sg_scene* s, struct scene_ray* r, VkCommandBuffer cmd)
{
    uint32_t slots = 0;
    for (uint32_t k = 0; k < r->def_count; k++) if (r->def[k].built && r->def[k].slot + 1 > slots) slots = r->def[k].slot + 1;
    if (slots > s->capacity) slots = s->capacity;
    if (!grow((void**)&r->over_cpu, &r->over_cap, slots * 4u + 4u, sizeof *r->over_cpu)) return false;
    memset(r->over_cpu, 0, (size_t)(slots * 4u + 4u) * sizeof *r->over_cpu);
    for (uint32_t k = 0; k < r->def_count; k++) {
        struct ray_deformed* d = &r->def[k];
        if (!d->built || d->slot >= slots) continue;
        uint32_t* o = &r->over_cpu[d->slot * 4u];
        o[0] = (uint32_t)d->address; o[1] = (uint32_t)(d->address >> 32); o[2] = s->mesh_count + k; o[3] = 2u;   /* world space */
    }
    uint64_t h = table_hash(r->over_cpu, (size_t)slots * 16u, slots);
    bool changed = h != r->over_hash || slots != r->over_slots;
    r->over_hash = h;
    r->over_slots = slots;
    return table_upload(s, cmd, &r->over_gpu, r->over_cpu, (VkDeviceSize)slots * 16u, changed);
}

static bool ensure_tlas(sg_scene* s, struct scene_ray* r, uint32_t capacity)
{
    sg_context* ctx = s->ctx;
    if (r->tlas && r->tlas_cap == capacity && r->instances.buffer) return true;
    if (r->tlas) scene_retire_as(s, r->tlas);
    r->tlas = VK_NULL_HANDLE;
    r->tlas_address = 0;
    r->built = false;
    scene_retire_buffer(s, &r->tlas_buf);
    scene_retire_buffer(s, &r->instances);
    r->tlas_cap = 0;
    if (sg_buffer_create(ctx, (VkDeviceSize)capacity * sizeof(ray_instance), VK_BUFFER_USAGE_ACCELERATION_STRUCTURE_BUILD_INPUT_READ_ONLY_BIT_KHR,
                         SG_MEM_GPU, &r->instances)) { memset(&r->instances, 0, sizeof r->instances); return false; }
    VkAccelerationStructureGeometryKHR g = { .sType = VK_STRUCTURE_TYPE_ACCELERATION_STRUCTURE_GEOMETRY_KHR, .geometryType = VK_GEOMETRY_TYPE_INSTANCES_KHR,
        .geometry.instances = { .sType = VK_STRUCTURE_TYPE_ACCELERATION_STRUCTURE_GEOMETRY_INSTANCES_DATA_KHR, .data.deviceAddress = r->instances.address } };
    VkAccelerationStructureBuildGeometryInfoKHR info = { .sType = VK_STRUCTURE_TYPE_ACCELERATION_STRUCTURE_BUILD_GEOMETRY_INFO_KHR,
        .type = VK_ACCELERATION_STRUCTURE_TYPE_TOP_LEVEL_KHR, .flags = VK_BUILD_ACCELERATION_STRUCTURE_PREFER_FAST_TRACE_BIT_KHR,
        .mode = VK_BUILD_ACCELERATION_STRUCTURE_MODE_BUILD_KHR, .geometryCount = 1, .pGeometries = &g };
    VkAccelerationStructureBuildSizesInfoKHR sz = { .sType = VK_STRUCTURE_TYPE_ACCELERATION_STRUCTURE_BUILD_SIZES_INFO_KHR };
    vkGetAccelerationStructureBuildSizesKHR(ctx->device, VK_ACCELERATION_STRUCTURE_BUILD_TYPE_DEVICE_KHR, &info, &capacity, &sz);
    if (sg_buffer_create(ctx, sz.accelerationStructureSize, VK_BUFFER_USAGE_ACCELERATION_STRUCTURE_STORAGE_BIT_KHR, SG_MEM_GPU, &r->tlas_buf)) {
        memset(&r->tlas_buf, 0, sizeof r->tlas_buf);
        return false;
    }
    VkAccelerationStructureCreateInfoKHR ci = { .sType = VK_STRUCTURE_TYPE_ACCELERATION_STRUCTURE_CREATE_INFO_KHR,
        .buffer = r->tlas_buf.buffer, .size = sz.accelerationStructureSize, .type = VK_ACCELERATION_STRUCTURE_TYPE_TOP_LEVEL_KHR };
    if (vkCreateAccelerationStructureKHR(ctx->device, &ci, NULL, &r->tlas) != VK_SUCCESS) { r->tlas = VK_NULL_HANDLE; return false; }
    VkAccelerationStructureDeviceAddressInfoKHR ai = { .sType = VK_STRUCTURE_TYPE_ACCELERATION_STRUCTURE_DEVICE_ADDRESS_INFO_KHR, .accelerationStructure = r->tlas };
    r->tlas_address = vkGetAccelerationStructureDeviceAddressKHR(ctx->device, &ai);
    r->scratch_tlas = sz.buildScratchSize;
    if (!ensure_scratch(s, r, sz.buildScratchSize)) return false;
    r->tlas_cap = capacity;
    return true;
}

static void write_table(sg_scene* s, VkCommandBuffer cmd)
{
    if (!s->skin_table.buffer || s->skin_table.size < 128) return;
    struct { uint64_t addr[3]; uint32_t flags, count; } t;
    scene_ray_table(s, t.addr, &t.flags, &t.count);
    vkCmdUpdateBuffer(cmd, s->skin_table.buffer, 96, sizeof t, &t);   /* after the skin fields (sgpu_scene.glsl) */
}

void scene_ray_update(sg_scene* s, VkCommandBuffer cmd, uint32_t frame_flags)
{
    if (!sg_scene_ray_tracing(s) || !s->ray_pipe.pipeline || !s->capacity || !s->instances.buffer) return;
    if (!s->ray) s->ray = calloc(1, sizeof *s->ray);
    struct scene_ray* r = s->ray;
    if (!r) return;
    if (!r->logged) { r->logged = true; sg_log(s->ctx, SG_LOG_INFO, "scene: ray scene on (hardware ray queries)"); }
    if (!r->dummy.buffer && sg_buffer_create(s->ctx, 64, 0, SG_MEM_GPU, &r->dummy)) { memset(&r->dummy, 0, sizeof r->dummy); return; }
    /* nested scopes (SGPU_GPU_PROFILE): the BLAS builds and refits with the tables, the instance records, the TLAS */
    uint32_t profile = sg_game_profile_begin(s->profile_game, cmd, "ray.blas");
    bool ready = scratch_settle(s, r) && update_blas(s, r, cmd) && update_overrides(s, r, cmd) && ensure_tlas(s, r, s->capacity);
    sg_game_profile_end(s->profile_game, cmd, profile);
    VkMemoryBarrier2 mb = { .sType = VK_STRUCTURE_TYPE_MEMORY_BARRIER_2,
        .srcStageMask = VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT, .srcAccessMask = VK_ACCESS_2_MEMORY_WRITE_BIT,
        .dstStageMask = VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT, .dstAccessMask = VK_ACCESS_2_MEMORY_READ_BIT | VK_ACCESS_2_MEMORY_WRITE_BIT };
    VkDependencyInfo di = { .sType = VK_STRUCTURE_TYPE_DEPENDENCY_INFO, .memoryBarrierCount = 1, .pMemoryBarriers = &mb };
    if (!ready) { vkCmdPipelineBarrier2(cmd, &di); return; }   /* the uploads so far, for whatever reads the tables next */
    /* instance records from the GPU scene */
    sg_bind b[] = {
        { .binding = 0, .buffer = &s->instances },
        { .binding = 1, .buffer = &r->meshes_gpu },
        { .binding = 2, .buffer = &r->geoms_gpu },
        { .binding = 3, .buffer = &s->materials_gpu, .range = (VkDeviceSize)(s->material_count ? s->material_count : 1) * sizeof(gpu_material) },
        { .binding = 4, .buffer = &r->blas_gpu },
        { .binding = 5, .buffer = &r->instances },
        { .binding = 6, .buffer = s->skins_gpu.buffer ? &s->skins_gpu : &r->dummy },
        { .binding = 7, .buffer = r->over_slots ? &r->over_gpu : &r->dummy },
        { .binding = 8, .buffer = s->claims.buffer ? &s->claims : &r->dummy },
    };
    struct { uint32_t capacity, mesh_count, flags, skin_count, override_count, ray_mesh_count, exclude_mask, claim_count; } push = {
        s->capacity, s->mesh_count, frame_flags, s->skins_gpu.buffer ? s->skins_gpu_cap : 0, r->over_slots, r->mesh_count,
        s->claims.buffer && s->draw_variants ? r->exclude_mask : 0u, s->claims.buffer ? s->claims_cap : 0u };
    profile = sg_game_profile_begin(s->profile_game, cmd, "ray.instances");
    vkCmdPipelineBarrier2(cmd, &di);   /* table uploads and BLAS builds above */
    sg_cmd_dispatch(cmd, &s->ray_pipe, b, sizeof b / sizeof b[0], &push, sizeof push, (s->capacity + 63) / 64, 1, 1);
    /* the records, written by compute, feed the build (the build's reads only: nothing else waits on this) */
    VkMemoryBarrier2 ib = { .sType = VK_STRUCTURE_TYPE_MEMORY_BARRIER_2,
        .srcStageMask = VK_PIPELINE_STAGE_2_COMPUTE_SHADER_BIT, .srcAccessMask = VK_ACCESS_2_SHADER_WRITE_BIT,
        .dstStageMask = VK_PIPELINE_STAGE_2_ACCELERATION_STRUCTURE_BUILD_BIT_KHR, .dstAccessMask = VK_ACCESS_2_SHADER_READ_BIT | VK_ACCESS_2_MEMORY_READ_BIT };
    VkDependencyInfo idi = { .sType = VK_STRUCTURE_TYPE_DEPENDENCY_INFO, .memoryBarrierCount = 1, .pMemoryBarriers = &ib };
    vkCmdPipelineBarrier2(cmd, &idi);
    sg_game_profile_end(s->profile_game, cmd, profile);
    /* the TLAS: a full build of every slot (inactive records cost nothing to trace) */
    profile = sg_game_profile_begin(s->profile_game, cmd, "ray.tlas");
    VkAccelerationStructureGeometryKHR g = { .sType = VK_STRUCTURE_TYPE_ACCELERATION_STRUCTURE_GEOMETRY_KHR, .geometryType = VK_GEOMETRY_TYPE_INSTANCES_KHR,
        .geometry.instances = { .sType = VK_STRUCTURE_TYPE_ACCELERATION_STRUCTURE_GEOMETRY_INSTANCES_DATA_KHR, .data.deviceAddress = r->instances.address } };
    VkAccelerationStructureBuildGeometryInfoKHR info = { .sType = VK_STRUCTURE_TYPE_ACCELERATION_STRUCTURE_BUILD_GEOMETRY_INFO_KHR,
        .type = VK_ACCELERATION_STRUCTURE_TYPE_TOP_LEVEL_KHR, .flags = VK_BUILD_ACCELERATION_STRUCTURE_PREFER_FAST_TRACE_BIT_KHR,
        .mode = VK_BUILD_ACCELERATION_STRUCTURE_MODE_BUILD_KHR, .dstAccelerationStructure = r->tlas, .geometryCount = 1, .pGeometries = &g,
        .scratchData.deviceAddress = scratch_address(s, r, 0) };
    VkAccelerationStructureBuildRangeInfoKHR range = { .primitiveCount = r->tlas_cap };
    const VkAccelerationStructureBuildRangeInfoKHR* ranges = &range;
    /* the table (the TLAS address is known before its build) is written beside the build: the full barrier after the
       build publishes both to everything that traces (the caller adds none) */
    r->built = true;
    write_table(s, cmd);
    vkCmdBuildAccelerationStructuresKHR(cmd, 1, &info, &ranges);
    vkCmdPipelineBarrier2(cmd, &di);
    sg_game_profile_end(s->profile_game, cmd, profile);
}

uint32_t sg_scene_slot_mesh(sg_scene* s, uint32_t slot)
{
    if (!s || !s->inst || slot >= s->capacity || !(s->inst[slot].flags & SG_INSTANCE_ALIVE)) return UINT32_MAX;
    return s->inst[slot].mesh;
}

uint32_t sg_scene_mesh_vertex_count(sg_scene* s, uint32_t mesh)
{
    if (!s || mesh >= s->mesh_count || !s->meshes[mesh].alive || !s->meshes[mesh].uploaded) return 0;
    const scene_mesh* m = &s->meshes[mesh];
    return m->virtual_file || m->virtual_asset ? 0 : m->vertex_count;   /* virtual meshes: not in the scene buffers */
}

uint64_t sg_scene_mesh_trace_source(sg_scene* s, uint32_t mesh, uint32_t* vertex_count)
{
    *vertex_count = 0;
    if (!s || !s->ray || mesh >= s->mesh_count || mesh >= s->ray->blas_cap || !s->meshes[mesh].alive) return 0;
    const scene_mesh* m = &s->meshes[mesh];
    const ray_blas* b = &s->ray->blas[mesh];
    if (!(m->virtual_file || m->virtual_asset) || !b->proxy.buffer || !b->proxy.address) return 0;
    /* A copied mesh ("virtualCopies") is N instances placed by its vertex hook per copy (FieldInstances, composed site
       props); a deform record would cover one copy's vertices and trace the rest collapsed. Left out of the ray scene:
       157 composed-prop meshes (939k deformed vertices, mostly degenerate) crashed the NVIDIA driver on a worker thread
       (nvoglv64.dll+0x119ce5) about 45 s into every launch (2026-11-05). */
    if (m->virtual_copies) return 0;
    *vertex_count = m->trace_vertices ? m->trace_vertex_count : m->vertex_count;
    return b->proxy.address;
}

VkBuffer sg_scene_claims_buffer(sg_scene* s) { return s && s->draw_variants ? s->claims.buffer : VK_NULL_HANDLE; }
