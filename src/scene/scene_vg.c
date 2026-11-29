/* Bounded virtual-geometry residency. Disk I/O runs on a worker; Vulkan runs only on the scene thread.
 * Groups are published only with their coarser dependency closure present. Eviction removes leaves
 * of that residency DAG, keeping a complete renderable ancestor cut throughout every transfer. */
#if !defined(_WIN32) && !defined(_POSIX_C_SOURCE)
#define _POSIX_C_SOURCE 200809L
#endif
#include "scene_internal.h"
#include "../game/module.h"
#include "scene_vg_format.h"
#include "scene_vg_gpu.h"
#include "scene_shaders.gen.h"
#ifdef _WIN32
#include <windows.h>
#include <io.h>
#include <fcntl.h>
typedef CRITICAL_SECTION vg_mutex;
typedef HANDLE vg_thread;
typedef HANDLE vg_event;
#define VG_THREAD_ENTRY DWORD WINAPI
static void vg_lock_init(vg_mutex* m) { InitializeCriticalSection(m); }
static void vg_lock_destroy(vg_mutex* m) { DeleteCriticalSection(m); }
static void vg_lock(vg_mutex* m) { EnterCriticalSection(m); }
static void vg_unlock(vg_mutex* m) { LeaveCriticalSection(m); }
static bool vg_event_create(vg_event* e) { *e = CreateEventW(NULL, FALSE, FALSE, NULL); return *e != NULL; }
static void vg_event_wait(vg_event* e) { WaitForSingleObject(*e, INFINITE); }
static void vg_event_signal(vg_event* e) { SetEvent(*e); }
static void vg_event_destroy(vg_event* e) { CloseHandle(*e); }
static bool vg_thread_create(vg_thread* t, DWORD (WINAPI *entry)(void*), void* user) { *t = CreateThread(NULL, 0, entry, user, 0, NULL); return *t != NULL; }
static void vg_thread_join(vg_thread* t) { WaitForSingleObject(*t, INFINITE); CloseHandle(*t); }
#else
#include <pthread.h>
#include <sys/types.h>
typedef pthread_mutex_t vg_mutex;
typedef pthread_t vg_thread;
typedef struct vg_event { pthread_mutex_t lock; pthread_cond_t changed; bool signaled; } vg_event;
#define VG_THREAD_ENTRY void*
static void vg_lock_init(vg_mutex* m) { pthread_mutex_init(m, NULL); }
static void vg_lock_destroy(vg_mutex* m) { pthread_mutex_destroy(m); }
static void vg_lock(vg_mutex* m) { pthread_mutex_lock(m); }
static void vg_unlock(vg_mutex* m) { pthread_mutex_unlock(m); }
static bool vg_event_create(vg_event* e) {
    e->signaled = false;
    if (pthread_mutex_init(&e->lock, NULL)) return false;
    if (pthread_cond_init(&e->changed, NULL)) { pthread_mutex_destroy(&e->lock); return false; }
    return true;
}
static void vg_event_wait(vg_event* e) { pthread_mutex_lock(&e->lock); while (!e->signaled) pthread_cond_wait(&e->changed, &e->lock); e->signaled = false; pthread_mutex_unlock(&e->lock); }
static void vg_event_signal(vg_event* e) { pthread_mutex_lock(&e->lock); e->signaled = true; pthread_cond_signal(&e->changed); pthread_mutex_unlock(&e->lock); }
static void vg_event_destroy(vg_event* e) { pthread_cond_destroy(&e->changed); pthread_mutex_destroy(&e->lock); }
static bool vg_thread_create(vg_thread* t, void* (*entry)(void*), void* user) { return pthread_create(t, NULL, entry, user) == 0; }
static void vg_thread_join(vg_thread* t) { pthread_join(*t, NULL); }
#define _fseeki64 fseeko
#define _ftelli64 ftello
#endif
#include <stdatomic.h>
#include <stdlib.h>
#include <stdio.h>
#include <limits.h>

#define VG_RING 4u
#define VG_REQUEST_CAP 8192u
#define VG_MAX_GROUPS (16u * 1024u * 1024u)
#define VG_SOURCE_WORDS (SG_VG_PAGE_BYTES / SG_VG_VERTEX_BYTES)
#define VG_FALLBACK_WORDS (SG_VG_MAX_GROUP_CLUSTERS * SG_VG_MAX_TRIANGLES * 3u)
#define VG_SLOT_BYTES (SG_VG_PAGE_BYTES + VG_SOURCE_WORDS * 4u + VG_FALLBACK_WORDS * 4u)
#define VG_UPLOAD_BYTES (SG_VG_PAGE_BYTES + VG_SOURCE_WORDS * 4u)

typedef struct vg_asset {
    char* path;
    FILE* source; /* open source generation; retained until submitted references and I/O drain */
    uint8_t* directory;
    sg_vg_header* header;
    const sg_vg_group* groups;
    const sg_vg_cluster* clusters;
    const sg_vg_page* pages;
    const uint32_t* refs;
    uint32_t* materials;
    uint32_t* fallback_indices;
    uint32_t* fallback_ranges; /* firstIndex/indexCount pairs, local material slots */
    uint32_t* fallback_written;
    uint32_t fallback_offset, fallback_count, roots_loaded;
    uint32_t mesh, group_base, slot, io_refs;
    uint32_t replaces, retire_phase; /* 1: unpublish pending, 2: recorded, 3: fence captured */
    uint32_t traversal_depth;
    uint64_t retire_serial;
    bool live, uploaded, fallback_uploaded;
    uint32_t grid_tile, grid_levels, grid_roots, grid_records; /* procedural grid (no file); grid_records in fallback words */
    sg_buffer metadata, material_gpu, fallback_gpu;
} vg_asset;

typedef struct vg_job {
    struct vg_job* next;
    vg_asset* asset;
    uint32_t group;
    bool valid;
    uint8_t bytes[SG_VG_PAGE_BYTES];
} vg_job;

typedef struct vg_group_state {
    vg_asset* asset;
    uint32_t local, slot, finer_dependents, last_used;
    bool requested, failed, pinned;
    vg_job* ready;
} vg_group_state;

typedef struct vg_transfer {
    sg_buffer buffer;
    uint64_t value;
    uint32_t capacity, epoch;
    bool pending, armed;
} vg_transfer;

#define VG_MIPS 16u
typedef struct vg_view {
    struct vg_view* next;
    const void* key;
    uint32_t subview, width, height, mips, previous;
    bool valid;
    sg_image depth, hiz[2];
    VkImageView mip_views[2][VG_MIPS];
    sg_buffer matrix;
    uint64_t image_bytes; /* allocation requirements captured once at view creation */
    sg_buffer cut[2][2];  /* incremental cut per view kind (0 camera, 1 shadow), double-buffered: read [k][cut_current[k]] */
    uint32_t cut_current[2], cut_stride, cut_capacity, cut_stamp, cut_epoch, cut_hash; /* stamp: its last first pass's decisions */
    bool cut_ready[2];    /* [k][cut_current[k]] holds a recorded cut */
} vg_view;

typedef struct scene_vg {
    sg_scene* scene;
    vg_asset** assets;
    uint32_t asset_count, asset_cap;
    vg_group_state* groups;
    uint32_t group_count, group_cap;
    uint32_t* residency;
    uint32_t* failed_bits; uint32_t failed_count;
    uint32_t* slot_groups;
    uint64_t* slot_retired;
    uint8_t* slot_retire_pending;
    uint32_t pool_slots, upload_pages, queue_capacity, draw_capacity;
    uint32_t pinned_count, resident_count, epoch;
    uint32_t pending_jobs;
    uint32_t* ready_groups;
    uint32_t ready_count, ready_cap;
    uint32_t* fallback_free; uint32_t fallback_free_count, fallback_free_cap;
    uint32_t requests_seen, request_overflows, io_errors, evictions, uploaded_pages;
    uint32_t procedural_count; /* live procedural grids: selection runs even with no streamed groups */
    bool dual_pending; const void* dual_key; /* the main view's camera initial cut came from the dual shadow selection */
    uint64_t completed_serial, last_reused_serial;
    float pixel_error;
    bool dirty, frame_open, serviced, initial_upload, draw_explicit;
    vg_mutex lock;
    vg_event wake;
    vg_thread thread;
    atomic_int stop;
    vg_job* work_head; vg_job* work_tail;
    vg_job* done_head; vg_job* done_tail;
    sg_buffer pool, residency_gpu, requests, request_bits, slot_epochs;
    sg_buffer meshes_gpu, root_gpu, draws, counts, draw_info, draw_aux;
    /* indirect draws read on the CPU (core indirect_emu.c: the iOS simulator) draw last frame's records: the draws read
       last frame's draw_info / draw_aux (copied before the frame's first selection), else 0 */
    sg_buffer draw_info_prev, draw_aux_prev;
    uint32_t prev_epoch;
    sg_buffer debug_info, debug_records, debug_header;
    uint32_t debug_min_epoch;
    sg_buffer queue[2], counters, rejects, candidates, fallbacks, stats_gpu, sort_buckets;
    /* procedural tile vertex cache (scene_vg_gpu.h): control buffer; slots at pool byte pool_slots * VG_SLOT_BYTES */
    sg_buffer vcache;
    sg_buffer cut_table; /* incremental cut decisions of the current selection (scene_vg_gpu.h cut_table) */
    uint32_t cut_stamp;
    uint32_t vcache_capacity, vcache_buckets, vcache_subview, vcache_epoch;
    const void* vcache_key; bool vcache_after_shadow, vcache_valid;
    sg_pipeline select_pipe, hiz_pipe;
    vg_view* views; vg_view* active_view;
    sg_vg_gpu_root root;
    uint32_t gpu_stats[SG_VG_STAT_WORDS], gpu_epoch;
    bool gpu_stats_valid;
    /* Adaptive occlusion of the main view (vg_occlusion_frame): this frame's decision, its view, the probe state. */
    bool occlusion_off, occlusion_frame_off;
    uint32_t occlusion_epoch, occlusion_off_frames, occlusion_on_epoch;
    const void* occlusion_view;
    uint32_t residency_cap, meshes_cap, request_bits_cap, draw_lists;
    vg_transfer upload[VG_RING], feedback[VG_RING];
} scene_vg;

static void vg_update(VkCommandBuffer cmd, sg_buffer* buffer, VkDeviceSize offset, const void* bytes, VkDeviceSize size)
{
    const uint8_t* p = bytes;
    while (size) {
        VkDeviceSize part = size > 65536 ? 65536 : size;
        vkCmdUpdateBuffer(cmd, buffer->buffer, offset, part, p);
        offset += part; p += part; size -= part;
    }
}

/* Selection/feedback run for streamed groups or procedural grids. */
static bool vg_any(const scene_vg* vg) { return vg && (vg->group_count || vg->procedural_count); }

static void vg_barrier(VkCommandBuffer cmd)
{
    VkMemoryBarrier2 b = { .sType = VK_STRUCTURE_TYPE_MEMORY_BARRIER_2,
        .srcStageMask = VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT, .srcAccessMask = VK_ACCESS_2_MEMORY_WRITE_BIT | VK_ACCESS_2_MEMORY_READ_BIT,
        .dstStageMask = VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT, .dstAccessMask = VK_ACCESS_2_MEMORY_WRITE_BIT | VK_ACCESS_2_MEMORY_READ_BIT };
    VkDependencyInfo di = { .sType = VK_STRUCTURE_TYPE_DEPENDENCY_INFO, .memoryBarrierCount = 1, .pMemoryBarriers = &b };
    vkCmdPipelineBarrier2(cmd, &di);
}

static FILE* vg_open_source(sg_context* ctx, const char* path)
{
#ifdef _WIN32
    int length = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, path, -1, NULL, 0);
    if (!length) return NULL;
    wchar_t* wide = malloc((size_t)length * sizeof *wide);
    if (!wide) return NULL;
    if (!MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, path, -1, wide, length)) { free(wide); return NULL; }
    /* MoveFileEx cannot replace a pathname that itself has a live read handle, even with
       FILE_SHARE_DELETE. Open a temporary hard-link name and unlink that name immediately:
       its handle retains the inode, while the authored pathname stays replaceable. */
    static volatile LONG sequence;
    WIN32_FILE_ATTRIBUTE_DATA attributes;
    bool have_attributes = GetFileAttributesExW(wide, GetFileExInfoStandard, &attributes) != 0;
    bool linkable = have_attributes && (attributes.dwFileAttributes & FILE_ATTRIBUTE_READONLY) == 0;
    bool copyable = have_attributes && attributes.nFileSizeHigh == 0 && attributes.nFileSizeLow <= 512u * 1024u * 1024u;
    wchar_t temporary[MAX_PATH];
    DWORD temporary_length = GetTempPathW(MAX_PATH, temporary);
    bool have_temporary = temporary_length > 0 && temporary_length < MAX_PATH;
    size_t alias_capacity = (size_t)length + MAX_PATH + 96;
    wchar_t* alias = malloc(alias_capacity * sizeof *alias);
    HANDLE handle = INVALID_HANDLE_VALUE;
    if (!alias) { free(wide); return NULL; }
    for (unsigned attempt = 0; attempt < 3 && handle == INVALID_HANDLE_VALUE; attempt++) {
        if (attempt != 1 && !have_temporary) continue;
        if (attempt < 2 ? !linkable : !copyable) continue;
        unsigned long id = (unsigned long)InterlockedIncrement(&sequence);
        if (attempt == 1) swprintf(alias, alias_capacity, L"%ls.%lu.%lu.sgvg-read", wide, (unsigned long)GetCurrentProcessId(), id);
        else swprintf(alias, alias_capacity, L"%lssgpu-vg-%lu-%lu.read", temporary, (unsigned long)GetCurrentProcessId(), id);
        /* The source-side attempt supports a volume different from the user's temp directory.
           Non-linkable/read-only filesystems use one private disk copy instead of page reopens. */
        bool created = attempt == 2 ? CopyFileW(wide, alias, TRUE) : CreateHardLinkW(alias, wide, NULL);
        if (!created) continue;
        if (attempt == 2) SetFileAttributesW(alias, FILE_ATTRIBUTE_NORMAL); /* private copy, never modify linked source attributes */
        handle = CreateFileW(alias, GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_DELETE,
            NULL, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL | FILE_FLAG_RANDOM_ACCESS, NULL);
        if (!DeleteFileW(alias)) {
            if (handle != INVALID_HANDLE_VALUE) CloseHandle(handle);
            handle = INVALID_HANDLE_VALUE;
            DeleteFileW(alias);
        }
    }
    free(alias);
    if (handle == INVALID_HANDLE_VALUE) {
        /* Immutable shipping assets remain usable on unsupported filesystems or when the bounded
           (512 MiB per generation) private copy cannot be made. Never reopen their path per page. */
        handle = CreateFileW(wide, GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_DELETE,
            NULL, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL | FILE_FLAG_RANDOM_ACCESS, NULL);
        if (handle != INVALID_HANDLE_VALUE)
            sg_log(ctx, SG_LOG_WARN, "virtual geometry '%s': source snapshot unavailable; unload this asset before replacing its file", path);
    }
    free(wide);
    if (handle == INVALID_HANDLE_VALUE) return NULL;
    int descriptor = _open_osfhandle((intptr_t)handle, _O_RDONLY | _O_BINARY | _O_NOINHERIT);
    if (descriptor == -1) { CloseHandle(handle); return NULL; }
    FILE* file = _fdopen(descriptor, "rb");
    if (!file) _close(descriptor); /* descriptor owns the Windows handle after _open_osfhandle */
    return file;
#else
    (void)ctx;
    return fopen(path, "rb");
#endif
}

/* A newly attached asset's root reads finish before requests can reach the worker. Afterwards,
   only this scene's single I/O worker reads its source, so seek+read is serialized per asset. */
static bool vg_read(FILE* file, uint64_t at, void* bytes, size_t count)
{
    return at <= INT64_MAX && !_fseeki64(file, (int64_t)at, SEEK_SET) && fread(bytes, 1, count, file) == count;
}

/* CRC protects transfer integrity; validate indices as well before publishing pointer-bearing data. */
static bool vg_read_job(vg_job* job)
{
    vg_asset* a = job->asset;
    const sg_vg_group* group = &a->groups[job->group];
    const sg_vg_page* page = &a->pages[group->first_page];
    /* Reopening the path here can mix a new atomic replacement with this old directory/CRC.
       The retained handle follows the original file generation even after its name is replaced. */
    bool good = a->source && vg_read(a->source, page->file_offset, job->bytes, SG_VG_PAGE_BYTES);
    if (!good || !sg_vg_validate_page(page, job->bytes, SG_VG_PAGE_BYTES)) return false;
    for (uint32_t k = 0; k < group->cluster_count; k++) {
        const sg_vg_cluster* c = &a->clusters[group->first_cluster + k];
        const uint32_t* indices = (const uint32_t*)(job->bytes + c->index_offset);
        const uint32_t* ids = (const uint32_t*)(job->bytes + c->original_id_offset);
        const float* vertices = (const float*)(job->bytes + c->vertex_offset);
        for (uint32_t i = 0; i < c->index_count; i++) if (indices[i] >= c->vertex_count) return false;
        for (uint32_t i = 0; i < c->vertex_count; i++) if (ids[i] < c->source_min || ids[i] > c->source_max) return false;
        for (uint32_t i = 0; i < c->vertex_count * 8; i++) if (!isfinite(vertices[i])) return false;
    }
    return true;
}

static VG_THREAD_ENTRY vg_worker(void* user)
{
    scene_vg* vg = user;
    for (;;) {
        vg_event_wait(&vg->wake);
        if (atomic_load(&vg->stop)) break;
        for (;;) {
            vg_lock(&vg->lock);
            vg_job* job = vg->work_head;
            if (job) { vg->work_head = job->next; if (!vg->work_head) vg->work_tail = NULL; }
            vg_unlock(&vg->lock);
            if (!job || atomic_load(&vg->stop)) { if (job) free(job); break; }
            job->next = NULL;
            job->valid = vg_read_job(job);
            vg_lock(&vg->lock);
            if (vg->done_tail) vg->done_tail->next = job; else vg->done_head = job;
            vg->done_tail = job;
            vg_unlock(&vg->lock);
        }
    }
    return 0;
}

static scene_vg* vg_create(sg_scene* s)
{
    if (s->virtual_geometry) return s->virtual_geometry;
    scene_vg* vg = calloc(1, sizeof *vg);
    if (!vg) return NULL;
    vg->scene = s; vg->pool_slots = 256u * 1024u * 1024u / VG_SLOT_BYTES; vg->upload_pages = 16;
    uint32_t descriptor_slots = s->ctx->props.limits.maxStorageBufferRange / SG_VG_PAGE_BYTES;
    if (vg->pool_slots > descriptor_slots) vg->pool_slots = descriptor_slots;
    vg->queue_capacity = 262144; vg->draw_capacity = 32768; vg->pixel_error = 1.0f;
    /* SGPU_VG_VCACHE=N: vertex-cache tiles per render (9.3 KB each; 0 = every pass runs the vertex hook itself) */
    const char* vcache = getenv("SGPU_VG_VCACHE");
    vg->vcache_capacity = vcache && *vcache ? (uint32_t)atoi(vcache) : 4096u;
    if (vg->vcache_capacity > 13107u) vg->vcache_capacity = 13107u;   /* SHADE: 5 groups per tile within 65535 */
    for (vg->vcache_buckets = 64u; vg->vcache_buckets < 2u * vg->vcache_capacity; vg->vcache_buckets <<= 1) {}
    vg_lock_init(&vg->lock);
    atomic_init(&vg->stop, 0);
    if (!vg_event_create(&vg->wake)) { vg_lock_destroy(&vg->lock); free(vg); return NULL; }
    if (!vg_thread_create(&vg->thread, vg_worker, vg)) { vg_event_destroy(&vg->wake); vg_lock_destroy(&vg->lock); free(vg); return NULL; }
    s->virtual_geometry = vg;
    return vg;
}

static uint32_t vg_option(const cJSON* object, const char* key, uint32_t fallback, uint32_t lo, uint32_t hi)
{
    const cJSON* item = cJSON_GetObjectItemCaseSensitive(object, key);
    if (!cJSON_IsNumber(item) || !isfinite(item->valuedouble)) return fallback;
    double value = item->valuedouble;
    return (uint32_t)(value < lo ? lo : value > hi ? hi : value);
}

sg_result scene_vg_configure(sg_scene* s, const cJSON* doc)
{
    const cJSON* config = cJSON_GetObjectItemCaseSensitive(doc, "virtualGeometry");
    if (!cJSON_IsObject(config)) return SG_OK;
    scene_vg* vg = vg_create(s);
    if (!vg) return sg_fail(SG_ERROR, "virtual geometry: worker initialization failed");
    uint32_t slots = vg_option(config, "memoryMiB", 256, 16, 4096) * 1024u * 1024u / VG_SLOT_BYTES;
    uint32_t descriptor_slots = s->ctx->props.limits.maxStorageBufferRange / SG_VG_PAGE_BYTES;
    if (slots > descriptor_slots) slots = descriptor_slots;
    if ((vg->pool.buffer || vg->group_count || vg->asset_count || vg->fallback_free) && slots != vg->pool_slots)
        return sg_fail(SG_ERROR_INVALID_ARG, "virtual geometry: memory budget changes require recreating the scene");
    vg->pool_slots = slots;
    vg->upload_pages = vg_option(config, "uploadPagesPerFrame", 16, 1, 256);
    vg->queue_capacity = vg_option(config, "queueCapacity", 262144, 1024, 4194304);
    vg->draw_capacity = vg_option(config, "drawCapacity", 32768, 1024, 4194304);
    vg->draw_explicit = cJSON_IsNumber(cJSON_GetObjectItemCaseSensitive(config, "drawCapacity"));
    const cJSON* error = cJSON_GetObjectItemCaseSensitive(config, "pixelError");
    if (cJSON_IsNumber(error) && isfinite(error->valuedouble)) vg->pixel_error = fmaxf(0.0f, fminf(16.0f, (float)error->valuedouble));
    return SG_OK;
}

static bool vg_grow_groups(scene_vg* vg, uint32_t count)
{
    if (count > VG_MAX_GROUPS) return false;
    if (count <= vg->group_cap) return true;
    uint32_t cap = vg->group_cap ? vg->group_cap : 256;
    while (cap < count) cap *= 2;
    vg_group_state* groups = calloc(cap, sizeof *groups);
    uint32_t* residency = calloc(cap, sizeof *residency);
    uint32_t* failed_bits = calloc((cap + 31u) / 32u, 4);
    if (!groups || !residency || !failed_bits) { free(groups); free(residency); free(failed_bits); return false; }
    if (vg->group_count) { memcpy(groups, vg->groups, vg->group_count * sizeof *groups); memcpy(residency, vg->residency, vg->group_count * 4); }
    if (vg->failed_bits) memcpy(failed_bits, vg->failed_bits, (vg->group_cap + 31u) / 32u * 4u);
    free(vg->groups); free(vg->residency); free(vg->failed_bits);
    vg->failed_bits = failed_bits;
    vg->groups = groups; vg->residency = residency; vg->group_cap = cap;
    return true;
}

/* Reuse only directory ranges whose descriptor invalidation has completed and whose I/O
   references have drained. Repeated editor replacements must not grow metadata forever. */
static uint32_t vg_allocate_groups(scene_vg* vg, uint32_t count)
{
    uint32_t run = 0;
    for (uint32_t i = 0; i < vg->group_count; i++) {
        const vg_group_state* g = &vg->groups[i];
        run = !g->asset && g->local == UINT32_MAX ? run + 1 : 0;
        if (run == count) return i + 1 - count;
    }
    if (count > VG_MAX_GROUPS - vg->group_count || !vg_grow_groups(vg, vg->group_count + count)) return UINT32_MAX;
    uint32_t first = vg->group_count;
    vg->group_count += count;
    return first;
}

static void vg_asset_free(sg_scene* s, vg_asset* a)
{
    if (!a) return;
    if (a->source) fclose(a->source);
    scene_retire_buffer(s, &a->metadata); scene_retire_buffer(s, &a->material_gpu); scene_retire_buffer(s, &a->fallback_gpu);
    free(a->materials); free(a->directory); free(a->path);
    free(a->fallback_indices); free(a->fallback_ranges); free(a->fallback_written); free(a);
}

static bool vg_ready_push(scene_vg* vg, uint32_t group)
{
    if (vg->ready_count == vg->ready_cap) {
        uint32_t cap = vg->ready_cap ? vg->ready_cap * 2 : 256;
        uint32_t* ids = realloc(vg->ready_groups, (size_t)cap * 4);
        if (!ids) return false;
        vg->ready_groups = ids; vg->ready_cap = cap;
    }
    vg->ready_groups[vg->ready_count++] = group;
    return true;
}

static bool vg_fallback_release(scene_vg* vg, uint32_t first, uint32_t count)
{
    if (!count) return true;
    if (vg->fallback_free_count == vg->fallback_free_cap) {
        uint32_t cap = vg->fallback_free_cap ? vg->fallback_free_cap * 2 : 16;
        uint32_t* ranges = realloc(vg->fallback_free, (size_t)cap * 8);
        if (!ranges) return false;
        vg->fallback_free = ranges; vg->fallback_free_cap = cap;
    }
    vg->fallback_free[vg->fallback_free_count * 2] = first;
    vg->fallback_free[vg->fallback_free_count++ * 2 + 1] = count;
    bool merged = true;
    while (merged) {
        merged = false;
        for (uint32_t i = 0; i < vg->fallback_free_count && !merged; i++) for (uint32_t j = i + 1; j < vg->fallback_free_count; j++) {
            uint32_t* a = vg->fallback_free + i * 2; uint32_t* b = vg->fallback_free + j * 2;
            if (a[0] + a[1] != b[0] && b[0] + b[1] != a[0]) continue;
            if (b[0] < a[0]) a[0] = b[0]; a[1] += b[1];
            memcpy(b, vg->fallback_free + (--vg->fallback_free_count) * 2, 8); merged = true; break;
        }
    }
    return true;
}

static uint32_t vg_fallback_allocate(scene_vg* vg, uint32_t count)
{
    if (!vg->fallback_free && !vg_fallback_release(vg, 0, vg->pool_slots * VG_FALLBACK_WORDS)) return UINT32_MAX;
    for (uint32_t i = 0; i < vg->fallback_free_count; i++) {
        uint32_t* r = vg->fallback_free + i * 2;
        if (r[1] < count) continue;
        uint32_t first = r[0]; r[0] += count; r[1] -= count;
        if (!r[1]) memcpy(r, vg->fallback_free + (--vg->fallback_free_count) * 2, 8);
        return first;
    }
    return UINT32_MAX;
}

static sg_result vg_attach_grid(sg_scene* s, uint32_t mesh);

sg_result scene_vg_attach(sg_scene* s, uint32_t mesh)
{
    scene_mesh* m = &s->meshes[mesh];
    if (m->virtual_asset) return SG_OK;
    if (m->virtual_grid_tile) return vg_attach_grid(s, mesh);
    if (m->skin || m->skeleton != UINT32_MAX)
        return sg_fail(SG_ERROR_INVALID_ARG, "virtual geometry '%s': use an independent rigid render mesh for skinned content", m->key);
    FILE* file = vg_open_source(s->ctx, m->virtual_file);
    if (!file) return sg_fail(SG_ERROR_IO, "virtual geometry: cannot open %s: the package is cooked from ignored assets, not committed; run the project's cooking tool (island-gs: node tools/virtual-geometry.mjs for props, node tools/field-instances.mjs for the field instances' foliage packages)", m->virtual_file);
    _fseeki64(file, 0, SEEK_END);
    int64_t file_size = _ftelli64(file);
    sg_vg_header header;
    char reason[192] = "truncated SGVG header";
    if (file_size < 0 || !vg_read(file, 0, &header, sizeof header) || !sg_vg_validate_header(&header, (uint64_t)file_size, reason, sizeof reason)) {
        fclose(file); return sg_fail(SG_ERROR_INVALID_ARG, "virtual geometry '%s': %s", m->key, reason);
    }
    if (header.payload_offset > 512u * 1024u * 1024u || header.group_count > VG_MAX_GROUPS) {
        fclose(file); return sg_fail(SG_ERROR_INVALID_ARG, "virtual geometry '%s': directory exceeds supported bounds", m->key);
    }
    vg_asset* a = calloc(1, sizeof *a);
    if (!a) { fclose(file); return sg_fail(SG_ERROR, "virtual geometry: out of memory"); }
    a->source = file;
    a->path = strdup(m->virtual_file);
    a->directory = malloc((size_t)header.payload_offset);
    a->materials = calloc(header.material_count, 4);
    bool good = a->path && a->directory && a->materials && vg_read(file, 0, a->directory, (size_t)header.payload_offset);
    if (!good || !sg_vg_validate_directory(a->directory, (size_t)header.payload_offset, (uint64_t)file_size, reason, sizeof reason)) {
        vg_asset_free(s, a); return sg_fail(SG_ERROR_INVALID_ARG, "virtual geometry '%s': %s", m->key, good ? reason : "cannot read directory");
    }
    a->header = (sg_vg_header*)a->directory;
    a->groups = (const sg_vg_group*)(a->directory + header.groups_offset);
    a->clusters = (const sg_vg_cluster*)(a->directory + header.clusters_offset);
    a->pages = (const sg_vg_page*)(a->directory + header.pages_offset);
    a->refs = (const uint32_t*)(a->directory + header.refs_offset);
    const sg_vg_material_slot* slots = (const sg_vg_material_slot*)(a->directory + header.materials_offset);
    if (m->virtual_material_count && m->virtual_material_count != header.material_count) {
        vg_asset_free(s, a); return sg_fail(SG_ERROR_INVALID_ARG, "virtual geometry '%s': material slot count mismatch", m->key);
    }
    for (uint32_t i = 0; i < header.material_count; i++) {
        uint32_t id = m->virtual_material_count ? m->virtual_materials[i]
            : slots[i].source_submesh < m->submesh_count ? m->submeshes[slots[i].source_submesh].material : 0;
        a->materials[i] = id < s->material_count ? id : 0;
    }
    scene_vg* vg = vg_create(s);
    if (!vg) { vg_asset_free(s, a); return sg_fail(SG_ERROR, "virtual geometry: worker initialization failed"); }
    if (header.root_count > vg->pool_slots - vg->pinned_count) {
        vg_asset_free(s, a); return sg_fail(SG_ERROR, "virtual geometry '%s': pinned pages/directory exceed the configured budget", m->key);
    }
    a->fallback_ranges = calloc((size_t)header.material_count * 2, 4);
    a->fallback_written = calloc(header.material_count, 4);
    if (!a->fallback_ranges || !a->fallback_written) { vg_asset_free(s, a); return sg_fail(SG_ERROR, "virtual geometry: out of memory"); }
    for (uint32_t i = 0; i < header.cluster_count; i++) {
        const sg_vg_cluster* c = &a->clusters[i];
        if (a->groups[c->group].flags & SG_VG_GROUP_TERMINAL) a->fallback_ranges[c->material_slot * 2 + 1] += c->index_count;
    }
    for (uint32_t i = 0; i < header.material_count; i++) { a->fallback_ranges[i * 2] = a->fallback_count; a->fallback_count += a->fallback_ranges[i * 2 + 1]; }
    a->fallback_indices = calloc(a->fallback_count ? a->fallback_count : 1, 4);
    if (!a->fallback_indices) { vg_asset_free(s, a); return sg_fail(SG_ERROR, "virtual geometry: out of memory loading fallback indices"); }
    a->fallback_offset = vg_fallback_allocate(vg, a->fallback_count);
    if (a->fallback_offset == UINT32_MAX) { vg_asset_free(s, a); return sg_fail(SG_ERROR, "virtual geometry: pinned fallback storage exhausted"); }
    uint32_t asset_slot = 0;
    while (asset_slot < vg->asset_count && vg->assets[asset_slot]) asset_slot++;
    if (asset_slot == vg->asset_cap) {
        uint32_t cap = vg->asset_cap ? vg->asset_cap * 2 : 16;
        vg_asset** assets = realloc(vg->assets, (size_t)cap * sizeof *assets);
        if (!assets) { vg_fallback_release(vg, a->fallback_offset, a->fallback_count); vg_asset_free(s, a); return sg_fail(SG_ERROR, "virtual geometry: out of memory"); }
        vg->assets = assets; vg->asset_cap = cap;
    }
    uint32_t group_base = vg_allocate_groups(vg, header.group_count);
    if (group_base == UINT32_MAX) {
        vg_fallback_release(vg, a->fallback_offset, a->fallback_count); vg_asset_free(s, a);
        return sg_fail(SG_ERROR, "virtual geometry: directory exceeds the supported budget");
    }
    a->mesh = mesh; a->group_base = group_base; a->live = true; a->slot = asset_slot;
    vg->assets[asset_slot] = a;
    if (asset_slot == vg->asset_count) vg->asset_count++;
    m->virtual_asset = a->slot + 1;
    m->virtual_vertex_count = header.source_vertex_count;
    memcpy(m->bmin, header.bounds_min, 12); memcpy(m->bmax, header.bounds_max, 12);
    float radius2 = 0;
    for (int i = 0; i < 3; i++) { m->center[i] = (m->bmin[i] + m->bmax[i]) * 0.5f; float h = (m->bmax[i] - m->bmin[i]) * 0.5f; radius2 += h * h; }
    m->radius = sqrtf(radius2);
    for (uint32_t i = 0; i < header.group_count; i++) {
        vg_group_state* g = &vg->groups[a->group_base + i];
        *g = (vg_group_state){ .asset = a, .local = i, .slot = UINT32_MAX, .pinned = (a->groups[i].flags & SG_VG_GROUP_TERMINAL) != 0 };
        uint32_t id = a->group_base + i, bit = 1u << (id & 31u);
        if (vg->failed_bits[id >> 5] & bit) { vg->failed_bits[id >> 5] &= ~bit; vg->failed_count--; }
        if (g->pinned) vg->pinned_count++;
    }
    /* Initialize every slot before I/O: rollback of a bad first page must not treat the
       zero-filled, not-yet-initialized tail as a resident reference to another asset's slot 0. */
    for (uint32_t i = 0; i < header.group_count; i++) {
        vg_group_state* g = &vg->groups[a->group_base + i];
        if (!g->pinned) continue;
        vg_job* job = calloc(1, sizeof *job);
        if (!job) { scene_vg_detach(s, mesh); return sg_fail(SG_ERROR, "virtual geometry: out of memory loading coarse pages"); }
        job->asset = a; job->group = i; job->valid = vg_read_job(job);
        if (!job->valid) { free(job); scene_vg_detach(s, mesh); return sg_fail(SG_ERROR_IO, "virtual geometry '%s': invalid coarse page", m->key); }
        g->ready = job;
        if (!vg_ready_push(vg, a->group_base + i)) { scene_vg_detach(s, mesh); return sg_fail(SG_ERROR, "virtual geometry: out of memory"); }
    }
    vg->initial_upload = vg->dirty = true;
    sg_log(s->ctx, SG_LOG_INFO, "virtual geometry '%s': %u groups, %u clusters, %u pinned pages", m->key, header.group_count, header.cluster_count, header.root_count);
    return SG_OK;
}

/* A procedural grid has no file, groups or pages: one synthetic header, and a shared tile template (indices, then
   32-byte vertex records holding the local lattice point) in the pinned fallback region of the pool. */
static sg_result vg_attach_grid(sg_scene* s, uint32_t mesh)
{
    scene_mesh* m = &s->meshes[mesh];
    uint32_t tile = m->virtual_grid_tile, levels = m->virtual_grid_levels, roots = m->virtual_grid_roots;
    if (tile < 1 || tile > 64 || (tile & (tile - 1)) || levels < 1 || levels > SG_VG_GRID_MAX_LEVELS || roots < 1 || roots > 4
        || ((uint64_t)roots << (levels - 1)) * tile > SG_VG_GRID_MAX_SIDE)
        return sg_fail(SG_ERROR_INVALID_ARG, "virtual grid '%s': tile must be a power of two <= 64, levels 1..%u, roots 1..4, roots*tile*2^(levels-1) <= %u",
            m->key, SG_VG_GRID_MAX_LEVELS, SG_VG_GRID_MAX_SIDE);
    scene_vg* vg = vg_create(s);
    if (!vg) return sg_fail(SG_ERROR, "virtual geometry: worker initialization failed");
    vg_asset* a = calloc(1, sizeof *a);
    if (!a) return sg_fail(SG_ERROR, "virtual geometry: out of memory");
    a->directory = calloc(1, sizeof(sg_vg_header));
    a->materials = calloc(1, 4);
    a->path = strdup(m->key);
    a->fallback_ranges = calloc(2, 4);
    a->fallback_written = calloc(1, 4);
    if (!a->directory || !a->materials || !a->path || !a->fallback_ranges || !a->fallback_written) { vg_asset_free(s, a); return sg_fail(SG_ERROR, "virtual geometry: out of memory"); }
    a->header = (sg_vg_header*)a->directory;
    uint32_t side = tile + 1, vertices = side * side, indices = tile * tile * 6;
    a->header->header_bytes = sizeof(sg_vg_header); a->header->payload_offset = sizeof(sg_vg_header);
    a->header->material_count = 1; a->header->source_vertex_count = m->vertex_count;
    memcpy(a->header->bounds_min, m->bmin, 12); memcpy(a->header->bounds_max, m->bmax, 12);
    uint32_t material = m->submesh_count ? m->submeshes[0].material : 0;
    a->materials[0] = material < s->material_count ? material : 0;
    /* Records start on a 32-byte boundary; the fallback base itself is 8-word aligned. */
    uint32_t count = indices + 8 + vertices * 8;
    a->fallback_offset = vg_fallback_allocate(vg, count);
    if (a->fallback_offset == UINT32_MAX) { vg_asset_free(s, a); return sg_fail(SG_ERROR, "virtual geometry: pinned fallback storage exhausted"); }
    a->fallback_count = count;
    a->fallback_indices = calloc(count, 4);
    if (!a->fallback_indices) { vg_fallback_release(vg, a->fallback_offset, count); vg_asset_free(s, a); return sg_fail(SG_ERROR, "virtual geometry: out of memory"); }
    uint32_t records = indices + (8 - (a->fallback_offset + indices) % 8) % 8;
    uint32_t* index = a->fallback_indices;
    /* The body-fixed strip diagonal of the original globe: (0,0)(0,1)(1,0) and (0,1)(1,1)(1,0). */
    for (uint32_t y = 0; y < tile; y++) for (uint32_t x = 0; x < tile; x++) {
        uint32_t v00 = y * side + x, v10 = v00 + 1, v01 = v00 + side, v11 = v01 + 1;
        *index++ = v00; *index++ = v01; *index++ = v10;
        *index++ = v01; *index++ = v11; *index++ = v10;
    }
    float* record = (float*)(a->fallback_indices + records);
    for (uint32_t y = 0; y < side; y++) for (uint32_t x = 0; x < side; x++, record += 8) {
        record[0] = (float)x; record[1] = (float)y; record[2] = (float)tile;
        record[3] = (float)roots; record[4] = 0; record[5] = 0;
        record[6] = (float)x / (float)tile; record[7] = (float)y / (float)tile;
    }
    a->fallback_ranges[0] = 0; a->fallback_ranges[1] = indices;
    a->grid_tile = tile; a->grid_levels = levels; a->grid_roots = roots; a->grid_records = records;
    /* three quadtree levels per traversal dispatch: tile levels 0..levels-1; a cut seed (scene_vg_select.glsl) decides
       its chain in the first round, then its children continue three levels per round */
    a->traversal_depth = (levels + 2) / 3 > 1 + (levels + 1) / 3 ? (levels + 2) / 3 : 1 + (levels + 1) / 3;
    uint32_t asset_slot = 0;
    while (asset_slot < vg->asset_count && vg->assets[asset_slot]) asset_slot++;
    if (asset_slot == vg->asset_cap) {
        uint32_t cap = vg->asset_cap ? vg->asset_cap * 2 : 16;
        vg_asset** assets = realloc(vg->assets, (size_t)cap * sizeof *assets);
        if (!assets) { vg_fallback_release(vg, a->fallback_offset, count); vg_asset_free(s, a); return sg_fail(SG_ERROR, "virtual geometry: out of memory"); }
        vg->assets = assets; vg->asset_cap = cap;
    }
    a->mesh = mesh; a->live = true; a->slot = asset_slot;
    vg->assets[asset_slot] = a;
    if (asset_slot == vg->asset_count) vg->asset_count++;
    vg->procedural_count++;
    m->virtual_asset = a->slot + 1;
    m->virtual_vertex_count = m->vertex_count;
    vg->dirty = true;
    sg_log(s->ctx, SG_LOG_INFO, "virtual grid '%s': %u levels, %ux%u-cell tiles, %u root(s) per side, %u cells per side at the finest level",
        m->key, levels, tile, tile, roots, (roots << (levels - 1)) * tile);
    return SG_OK;
}

static void vg_retire_asset(scene_vg* vg, vg_asset* a)
{
    if (!a || !a->live) return;
    if (a->grid_tile && vg->procedural_count) vg->procedural_count--;
    a->live = false; a->retire_phase = 1;
    for (uint32_t i = 0; i < a->header->group_count; i++) {
        vg_group_state* g = &vg->groups[a->group_base + i];
        if (g->pinned && vg->pinned_count) vg->pinned_count--;
        if (g->slot != UINT32_MAX) {
            if (vg->slot_groups) { vg->slot_groups[g->slot] = UINT32_MAX - 1u; vg->slot_retire_pending[g->slot] = 1; }
            if (vg->resident_count) vg->resident_count--;
        }
        vg->residency[a->group_base + i] = 0;
        g->slot = UINT32_MAX; g->asset = NULL;
        if (g->ready && !g->pinned && vg->pending_jobs) vg->pending_jobs--;
        free(g->ready); g->ready = NULL;
    }
    vg->dirty = true;
    uint32_t previous = a->replaces;
    a->replaces = 0;
    if (previous && previous <= vg->asset_count) vg_retire_asset(vg, vg->assets[previous - 1]);
}

void scene_vg_detach(sg_scene* s, uint32_t mesh)
{
    scene_vg* vg = s->virtual_geometry;
    if (!vg || mesh >= s->mesh_count || !s->meshes[mesh].virtual_asset) return;
    uint32_t index = s->meshes[mesh].virtual_asset - 1;
    s->meshes[mesh].virtual_asset = 0;
    s->meshes[mesh].virtual_published_asset = 0;
    if (index < vg->asset_count) vg_retire_asset(vg, vg->assets[index]);
}

void scene_vg_replace(sg_scene* s, uint32_t mesh, uint32_t previous)
{
    scene_vg* vg = s->virtual_geometry;
    if (!vg || !previous || previous > vg->asset_count || mesh >= s->mesh_count) return;
    uint32_t next = s->meshes[mesh].virtual_asset;
    if (next == previous) return;
    if (next && next <= vg->asset_count && vg->assets[next - 1]) {
        vg->assets[next - 1]->replaces = previous;
        vg->dirty = true;
    } else vg_retire_asset(vg, vg->assets[previous - 1]);
}

bool scene_vg_render_metadata(sg_scene* s, uint32_t mesh, uint32_t* vertices, float bounds_min[3], float bounds_max[3])
{
    scene_vg* vg = s->virtual_geometry;
    if (!vg || mesh >= s->mesh_count) return false;
    uint32_t id = s->meshes[mesh].virtual_published_asset;
    if (!id || id > vg->asset_count || !vg->assets[id - 1]) return false;
    const sg_vg_header* h = vg->assets[id - 1]->header;
    *vertices = h->source_vertex_count;
    memcpy(bounds_min, h->bounds_min, 12); memcpy(bounds_max, h->bounds_max, 12);
    return true;
}

void scene_vg_preserve_materials(sg_scene* s)
{
    scene_vg* vg = s->virtual_geometry;
    if (!vg) return;
    for (uint32_t i = 0; i < vg->asset_count; i++) {
        vg_asset* a = vg->assets[i];
        if (!a || !a->live) continue;
        for (uint32_t j = 0; j < a->header->material_count; j++) {
            uint32_t material = a->materials[j];
            if (material < s->material_count && s->materials[material].alive)
                s->materials[material].gen = s->load_gen;
        }
    }
}

static void vg_mark_failed(scene_vg* vg, vg_group_state* group)
{
    if (group->failed) return;
    group->failed = true;
    uint32_t id = (uint32_t)(group - vg->groups);
    uint32_t bit = 1u << (id & 31u);
    if (!(vg->failed_bits[id >> 5] & bit)) { vg->failed_bits[id >> 5] |= bit; vg->failed_count++; }
}

static void vg_poll_jobs(scene_vg* vg)
{
    vg_lock(&vg->lock);
    vg_job* jobs = vg->done_head; vg->done_head = vg->done_tail = NULL;
    vg_unlock(&vg->lock);
    while (jobs) {
        vg_job* job = jobs; jobs = job->next; job->next = NULL;
        vg_asset* a = job->asset;
        if (a->io_refs) a->io_refs--;
        if (!a->live) { if (vg->pending_jobs) vg->pending_jobs--; free(job); continue; }
        vg_group_state* g = &vg->groups[a->group_base + job->group];
        g->requested = false;
        if (!job->valid) { vg->pending_jobs--; vg->io_errors++; vg_mark_failed(vg, g); sg_log(vg->scene->ctx, SG_LOG_WARN, "virtual geometry: invalid page in %s (group %u); keeping coarse geometry", a->path, job->group); free(job); }
        else if (g->slot == UINT32_MAX && !g->ready && vg_ready_push(vg, a->group_base + job->group)) g->ready = job;
        else { vg->pending_jobs--; free(job); }
    }
    for (uint32_t i = 0; i < vg->asset_count; i++) {
        vg_asset* a = vg->assets[i];
        /* Keep detached fallback ranges until all previously submitted references have retired.
           Metadata buffers are retired by the scene's ordinary timeline garbage collector. */
        if (a && !a->live && a->retire_phase == 2 && sg_timeline_last_submitted(vg->scene->ctx) > a->retire_serial) {
            a->retire_serial = sg_timeline_last_submitted(vg->scene->ctx);
            a->retire_phase = 3;
        }
        if (a && !a->live && a->retire_phase == 3 && !a->io_refs && sg_timeline_reached(vg->scene->ctx, a->retire_serial)) {
            for (uint32_t group = 0; group < a->header->group_count; group++) {
                vg_group_state* g = &vg->groups[a->group_base + group];
                uint32_t id = a->group_base + group, bit = 1u << (id & 31u);
                if (vg->failed_bits[id >> 5] & bit) { vg->failed_bits[id >> 5] &= ~bit; vg->failed_count--; }
                memset(g, 0, sizeof *g);
                g->local = g->slot = UINT32_MAX;
            }
            vg_fallback_release(vg, a->fallback_offset, a->fallback_count); vg_asset_free(vg->scene, a); vg->assets[i] = NULL;
        }
    }
}

static bool vg_parent_failed(scene_vg* vg, const vg_group_state* g)
{
    const vg_asset* a = g->asset;
    const sg_vg_group* group = &a->groups[g->local];
    for (uint32_t i = 0; i < group->parent_count; i++)
        if (vg->groups[a->group_base + a->refs[group->parent_first + i]].failed) return true;
    return false;
}

static void vg_dependency_failed(scene_vg* vg, vg_group_state* g)
{
    if (g->failed) return;
    vg_mark_failed(vg, g);
    sg_log(vg->scene->ctx, SG_LOG_WARN, "virtual geometry: group %u in %s has an unavailable coarser dependency; keeping the valid coarse cut",
        g->local, g->asset->path);
}

static void vg_request(scene_vg* vg, uint32_t id, uint32_t depth)
{
    if (id >= vg->group_count || depth > 64) return;
    vg_group_state* g = &vg->groups[id];
    vg_asset* a = g->asset;
    if (!a || !a->live || g->failed) return;
    g->last_used = vg->epoch;
    if (g->slot != UINT32_MAX || g->requested || g->ready) return;
    const sg_vg_group* group = &a->groups[g->local];
    for (uint32_t i = 0; i < group->parent_count; i++) vg_request(vg, a->group_base + a->refs[group->parent_first + i], depth + 1);
    if (vg_parent_failed(vg, g)) { vg_dependency_failed(vg, g); return; }
    uint32_t limit = vg->upload_pages * 16;
    if (limit > 512) limit = 512;
    if (vg->pending_jobs >= limit) return;
    vg_job* job = calloc(1, sizeof *job);
    if (!job) return;
    job->asset = a; job->group = g->local; a->io_refs++; g->requested = true; vg->pending_jobs++;
    vg_lock(&vg->lock);
    if (vg->work_tail) vg->work_tail->next = job; else vg->work_head = job;
    vg->work_tail = job;
    vg_unlock(&vg->lock);
    vg_event_signal(&vg->wake);
}

static bool vg_parents_ready(scene_vg* vg, const vg_group_state* g)
{
    const vg_asset* a = g->asset;
    const sg_vg_group* group = &a->groups[g->local];
    for (uint32_t i = 0; i < group->parent_count; i++) if (!vg->residency[a->group_base + a->refs[group->parent_first + i]]) return false;
    return true;
}

static void vg_parent_references(scene_vg* vg, const vg_group_state* g, bool add)
{
    const vg_asset* a = g->asset;
    const sg_vg_group* group = &a->groups[g->local];
    for (uint32_t i = 0; i < group->parent_count; i++) {
        vg_group_state* parent = &vg->groups[a->group_base + a->refs[group->parent_first + i]];
        if (add) parent->finer_dependents++; else if (parent->finer_dependents) parent->finer_dependents--;
    }
}

static uint32_t vg_allocate_slot(scene_vg* vg)
{
    for (uint32_t i = 0; i < vg->pool_slots; i++) if (vg->slot_groups[i] == UINT32_MAX) return i;
    uint32_t oldest = UINT32_MAX, oldest_epoch = UINT32_MAX;
    for (uint32_t i = 0; i < vg->pool_slots; i++) {
        if (vg->slot_groups[i] == UINT32_MAX - 1u) continue;
        vg_group_state* g = &vg->groups[vg->slot_groups[i]];
        if (g->pinned || g->finer_dependents || g->last_used + VG_RING + 2 >= vg->epoch) continue;
        if (g->last_used < oldest_epoch) { oldest = i; oldest_epoch = g->last_used; }
    }
    if (oldest == UINT32_MAX) return UINT32_MAX;
    uint32_t id = vg->slot_groups[oldest];
    vg_group_state* g = &vg->groups[id];
    vg_parent_references(vg, g, false);
    vg->residency[id] = 0; g->slot = UINT32_MAX;
    /* Unpublishing and reusing storage are separate. All already submitted draws retain
       their page bytes until the submission containing the table invalidation retires. */
    vg->slot_groups[oldest] = UINT32_MAX - 1u;
    vg->slot_retire_pending[oldest] = 1;
    vg->resident_count--; vg->evictions++; vg->dirty = true;
    return UINT32_MAX;
}

static bool vg_transfer_ready(scene_vg* vg, vg_transfer* t)
{
    if (!t->pending) return true;
    /* Like scene deferred deletion, arm after the render that recorded this transfer was submitted. */
    if (!t->armed) {
        uint64_t submitted = sg_timeline_last_submitted(vg->scene->ctx);
        if (submitted <= t->value) return false; /* another flush in the same unsubmitted command buffer */
        t->value = submitted; t->armed = true;
    }
    return sg_timeline_reached(vg->scene->ctx, t->value);
}

static sg_result vg_buffer(scene_vg* vg, sg_buffer* b, VkDeviceSize bytes, VkBufferUsageFlags usage, sg_mem_kind memory)
{
    if (b->buffer && b->size >= bytes) return SG_OK;
    sg_buffer next = { 0 };
    sg_result r = sg_buffer_create(vg->scene->ctx, bytes ? bytes : 16, usage, memory, &next);
    if (r) return r;
    scene_retire_buffer(vg->scene, b); *b = next;
    return SG_OK;
}

static sg_result vg_resources(scene_vg* vg, VkCommandBuffer cmd)
{
    sg_result r;
    if (!vg->pool.buffer) {
        r = vg_buffer(vg, &vg->pool, (VkDeviceSize)vg->pool_slots * VG_SLOT_BYTES + (VkDeviceSize)vg->vcache_capacity * SG_VG_VCACHE_SLOT_WORDS * 4u,
            VK_BUFFER_USAGE_INDEX_BUFFER_BIT, SG_MEM_GPU);
        if (r) return r;
    }
    if (!vg->slot_groups || !vg->slot_retired || !vg->slot_retire_pending) {
        free(vg->slot_groups); free(vg->slot_retired); free(vg->slot_retire_pending);
        vg->slot_groups = malloc((size_t)vg->pool_slots * 4);
        vg->slot_retired = calloc(vg->pool_slots, sizeof(uint64_t));
        vg->slot_retire_pending = calloc(vg->pool_slots, 1);
        if (!vg->slot_groups || !vg->slot_retired || !vg->slot_retire_pending) return sg_fail(SG_ERROR, "virtual geometry: out of memory");
        memset(vg->slot_groups, 0xff, (size_t)vg->pool_slots * 4);
    }
    if ((r = vg_buffer(vg, &vg->requests, sizeof(sg_vg_gpu_request_header) + VG_REQUEST_CAP * 4, 0, SG_MEM_GPU))) return r;
    if ((r = vg_buffer(vg, &vg->request_bits, ((VkDeviceSize)vg->group_count + 31) / 32 * 4, 0, SG_MEM_GPU))) return r;
    if ((r = vg_buffer(vg, &vg->slot_epochs, (VkDeviceSize)vg->pool_slots * 4, 0, SG_MEM_GPU))) return r;
    if ((r = vg_buffer(vg, &vg->stats_gpu, SG_VG_STAT_WORDS * 4, 0, SG_MEM_GPU))) return r;
    bool changed = vg->residency_gpu.size < (VkDeviceSize)vg->group_count * 4;
    if ((r = vg_buffer(vg, &vg->residency_gpu, (VkDeviceSize)vg->group_count * 4, 0, SG_MEM_GPU))) return r;
    if (changed) vg->dirty = true;
    for (uint32_t i = 0; i < vg->asset_count; i++) {
        vg_asset* a = vg->assets[i];
        if (!a || !a->live || a->uploaded) continue;
        if ((r = vg_buffer(vg, &a->metadata, a->header->payload_offset, 0, SG_MEM_GPU))) return r;
        if ((r = vg_buffer(vg, &a->material_gpu, a->header->material_count * 4, 0, SG_MEM_GPU))) return r;
        vg_update(cmd, &a->metadata, 0, a->directory, a->header->payload_offset);
        vg_update(cmd, &a->material_gpu, 0, a->materials, a->header->material_count * 4);
        a->uploaded = true; vg->dirty = true;
    }
    return SG_OK;
}

static void vg_accept_stats(scene_vg* vg, uint32_t epoch, const uint32_t* stats)
{
    /* Ring slots are polled in storage order, which need not match submission order.
       Preserve the newest completed primary snapshot, including uint32 epoch rollover. */
    if (vg->gpu_stats_valid && (int32_t)(epoch - vg->gpu_epoch) <= 0) return;
    memcpy(vg->gpu_stats, stats, sizeof vg->gpu_stats);
    vg->gpu_epoch = epoch;
    vg->gpu_stats_valid = true;
}

static void vg_poll_feedback(scene_vg* vg)
{
    const uint32_t request_bytes = sizeof(sg_vg_gpu_request_header) + VG_REQUEST_CAP * 4;
    for (uint32_t ring = 0; ring < VG_RING; ring++) {
        vg_transfer* transfer = &vg->feedback[ring];
        if (!transfer->pending || !vg_transfer_ready(vg, transfer)) continue;
        if (transfer->value > vg->completed_serial) vg->completed_serial = transfer->value;
        const sg_vg_gpu_request_header* header = transfer->buffer.mapped;
        const uint32_t* ids = (const uint32_t*)(header + 1);
        const uint32_t* used = (const uint32_t*)((const uint8_t*)transfer->buffer.mapped + request_bytes);
        vg_accept_stats(vg, transfer->epoch, used + vg->pool_slots);
        uint32_t count = header->count < VG_REQUEST_CAP ? header->count : VG_REQUEST_CAP;
        vg->requests_seen += count;
        if (header->overflow || header->count > VG_REQUEST_CAP) vg->request_overflows++;
        for (uint32_t i = 0; i < count; i++) vg_request(vg, ids[i], 0);
        for (uint32_t i = 0; i < vg->pool_slots; i++) {
            uint32_t id = vg->slot_groups[i];
            if (id < vg->group_count && used[i] > vg->groups[id].last_used) vg->groups[id].last_used = used[i];
        }
        transfer->pending = transfer->armed = false;
    }
    for (uint32_t i = 0; i < vg->pool_slots; i++) {
        if (vg->slot_groups[i] != UINT32_MAX - 1u) continue;
        if (vg->slot_retire_pending[i] == 1) continue; /* Table invalidation has not been recorded. */
        if (vg->slot_retire_pending[i] == 2) {
            if (sg_timeline_last_submitted(vg->scene->ctx) <= vg->slot_retired[i]) continue;
            vg->slot_retired[i] = sg_timeline_last_submitted(vg->scene->ctx);
            vg->slot_retire_pending[i] = 0;
        }
        if (sg_timeline_reached(vg->scene->ctx, vg->slot_retired[i])) {
            vg->slot_groups[i] = UINT32_MAX;
            /* Retirement may be proved complete before the next feedback readback arrives
               (notably after a blocking editor upload). Report that proven completion too. */
            if (vg->slot_retired[i] > vg->completed_serial) vg->completed_serial = vg->slot_retired[i];
            if (vg->slot_retired[i] > vg->last_reused_serial) vg->last_reused_serial = vg->slot_retired[i];
        }
    }
}

static sg_result vg_upload_ready(scene_vg* vg, VkCommandBuffer cmd)
{
    vg_transfer* transfer = NULL;
    for (uint32_t i = 0; i < VG_RING; i++) if (vg_transfer_ready(vg, &vg->upload[i])) { transfer = &vg->upload[i]; break; }
    if (!transfer) return SG_OK; /* The coarse cut remains valid while the transfer ring is busy. */
    uint32_t limit = vg->initial_upload ? vg->pool_slots : vg->upload_pages;
    uint32_t available = vg->ready_count;
    if (!available) return SG_OK;
    if (limit > available) limit = available;
    sg_result r = vg_buffer(vg, &transfer->buffer, (VkDeviceSize)limit * VG_UPLOAD_BYTES, 0, SG_MEM_UPLOAD);
    if (r) return r;
    uint32_t uploaded = 0;
    /* Coarser dependency groups are deeper in the DAG. Repeat until no newly available group
       unlocks a queued refinement; never publish only a fraction of a replacement group. */
    bool progress = true;
    while (progress && uploaded < limit) {
        progress = false;
        for (uint32_t ready = vg->ready_count; ready-- > 0 && uploaded < limit;) {
            uint32_t i = vg->ready_groups[ready];
            vg_group_state* g = &vg->groups[i];
            if (!g->asset || !g->ready) { vg->ready_groups[ready] = vg->ready_groups[--vg->ready_count]; continue; }
            if (g->failed || vg_parent_failed(vg, g)) {
                vg_dependency_failed(vg, g);
                free(g->ready); g->ready = NULL;
                if (!g->pinned && vg->pending_jobs) vg->pending_jobs--;
                vg->ready_groups[ready] = vg->ready_groups[--vg->ready_count];
                progress = true; /* propagate through other already-completed descendants this flush */
                continue;
            }
            if (!vg_parents_ready(vg, g)) continue;
            uint32_t slot = vg_allocate_slot(vg);
            if (slot == UINT32_MAX) continue;
            uint8_t* staging = (uint8_t*)transfer->buffer.mapped + (size_t)uploaded * VG_UPLOAD_BYTES;
            memcpy(staging, g->ready->bytes, SG_VG_PAGE_BYTES);
            uint32_t* ids = (uint32_t*)(staging + SG_VG_PAGE_BYTES);
            memset(ids, 0, VG_SOURCE_WORDS * 4);
            vg_asset* a = g->asset;
            const sg_vg_group* group = &a->groups[g->local];
            for (uint32_t k = 0; k < group->cluster_count; k++) {
                const sg_vg_cluster* c = &a->clusters[group->first_cluster + k];
                memcpy(ids + c->vertex_offset / 32, g->ready->bytes + c->original_id_offset, c->vertex_count * 4);
                if (g->pinned) {
                    uint32_t at = a->fallback_ranges[c->material_slot * 2] + a->fallback_written[c->material_slot];
                    const uint32_t* indices = (const uint32_t*)(g->ready->bytes + c->index_offset);
                    for (uint32_t index = 0; index < c->index_count; index++) a->fallback_indices[at + index] = slot * VG_SOURCE_WORDS + c->vertex_offset / 32 + indices[index];
                    a->fallback_written[c->material_slot] += c->index_count;
                }
            }
            VkBufferCopy copies[] = {
                { (VkDeviceSize)uploaded * VG_UPLOAD_BYTES, (VkDeviceSize)slot * SG_VG_PAGE_BYTES, SG_VG_PAGE_BYTES },
                { (VkDeviceSize)uploaded * VG_UPLOAD_BYTES + SG_VG_PAGE_BYTES, (VkDeviceSize)vg->pool_slots * SG_VG_PAGE_BYTES + (VkDeviceSize)slot * VG_SOURCE_WORDS * 4, VG_SOURCE_WORDS * 4 }
            };
            vkCmdCopyBuffer(cmd, transfer->buffer.buffer, vg->pool.buffer, 2, copies);
            if (g->pinned) a->roots_loaded++; else if (vg->pending_jobs) vg->pending_jobs--;
            free(g->ready); g->ready = NULL; g->slot = slot; g->last_used = vg->epoch;
            vg->ready_groups[ready] = vg->ready_groups[--vg->ready_count];
            vg->slot_groups[slot] = i; vg->residency[i] = slot + 1;
            vg_parent_references(vg, g, true);
            vg->resident_count++; vg->uploaded_pages++; uploaded++; vg->dirty = true; progress = true;
        }
    }
    if (uploaded) {
        transfer->pending = true; transfer->armed = false;
        transfer->value = sg_timeline_last_submitted(vg->scene->ctx);
        vg_barrier(cmd);
    }
    vg->initial_upload = false;
    return SG_OK;
}

static sg_result vg_publish_metadata(scene_vg* vg, VkCommandBuffer cmd)
{
    sg_scene* s = vg->scene;
    if (!vg->dirty && vg->meshes_cap >= s->mesh_count) return SG_OK;
    sg_result r = vg_buffer(vg, &vg->meshes_gpu, (VkDeviceSize)(s->mesh_count ? s->mesh_count : 1) * sizeof(sg_vg_gpu_mesh), 0, SG_MEM_GPU);
    if (r) return r;
    sg_vg_gpu_mesh* descriptors = calloc(s->mesh_count ? s->mesh_count : 1, sizeof *descriptors);
    if (!descriptors) return sg_fail(SG_ERROR, "virtual geometry: out of memory");
    for (uint32_t i = 0; i < vg->asset_count; i++) {
        vg_asset* a = vg->assets[i];
        if (!a || !a->live || a->mesh >= s->mesh_count) continue;
        const sg_vg_header* h = a->header;
        if (a->roots_loaded != h->root_count) continue;
        if (!a->fallback_uploaded) {
            uint32_t base = vg->pool_slots * (SG_VG_PAGE_BYTES / 4 + VG_SOURCE_WORDS) + a->fallback_offset;
            if ((r = vg_buffer(vg, &a->fallback_gpu, (VkDeviceSize)h->material_count * 8, 0, SG_MEM_GPU))) { free(descriptors); return r; }
            vg_update(cmd, &vg->pool, (VkDeviceSize)base * 4, a->fallback_indices, (VkDeviceSize)a->fallback_count * 4);
            uint32_t* ranges = malloc((size_t)h->material_count * 8);
            if (!ranges) { free(descriptors); return sg_fail(SG_ERROR, "virtual geometry: out of memory"); }
            memcpy(ranges, a->fallback_ranges, (size_t)h->material_count * 8);
            for (uint32_t k = 0; k < h->material_count; k++) ranges[k * 2] += base;
            vg_update(cmd, &a->fallback_gpu, 0, ranges, (VkDeviceSize)h->material_count * 8);
            free(ranges); a->fallback_uploaded = true;
        }
        if (a->grid_tile) {
            uint32_t pool_base = vg->pool_slots * (SG_VG_PAGE_BYTES / 4 + VG_SOURCE_WORDS) + a->fallback_offset;
            descriptors[a->mesh] = (sg_vg_gpu_mesh){ .material_map = a->material_gpu.address, .fallback_ranges = a->fallback_gpu.address,
                .cluster_count = (pool_base + a->grid_records) / 8, .node_count = a->grid_tile, .level_count = a->grid_levels,
                .root_count = a->grid_roots, .material_count = 1, .flags = SG_VG_MESH_PROCEDURAL };
            scene_mesh* grid = &s->meshes[a->mesh];
            if (grid->virtual_published_asset != a->slot + 1) { grid->virtual_published_asset = a->slot + 1; s->tables_dirty = true; }
            continue;
        }
        uint64_t base = a->metadata.address;
        descriptors[a->mesh] = (sg_vg_gpu_mesh){
            .groups = base + h->groups_offset, .clusters = base + h->clusters_offset,
            .nodes = base + h->nodes_offset, .levels = base + h->levels_offset,
            .roots = base + h->roots_offset, .refs = base + h->refs_offset, .material_map = a->material_gpu.address,
            .fallback_ranges = a->fallback_gpu.address,
            .group_count = h->group_count, .cluster_count = h->cluster_count, .node_count = h->node_count,
            .level_count = h->level_count, .root_count = h->root_count, .material_count = h->material_count,
            .group_base = a->group_base, .flags = h->flags,
            .copies = s->meshes[a->mesh].virtual_copies, .copy_stride = s->meshes[a->mesh].virtual_copies ? h->source_vertex_count : 0 };
        scene_mesh* mesh = &s->meshes[a->mesh];
        if (mesh->virtual_published_asset != a->slot + 1) {
            mesh->virtual_published_asset = a->slot + 1;
            s->tables_dirty = true;
        }
        if (mesh->legacy_fallback) {
            s->geo_waste += mesh->legacy_fallback->vtx_alloc + mesh->legacy_fallback->idx_alloc;
            scene_mesh_free_data(mesh->legacy_fallback);
            free(mesh->legacy_fallback); mesh->legacy_fallback = NULL;
            s->tables_dirty = s->draw_cap_dirty = true;
        }
        if (a->replaces) {
            uint32_t previous = a->replaces;
            a->replaces = 0;
            if (previous <= vg->asset_count) vg_retire_asset(vg, vg->assets[previous - 1]);
        }
    }
    vg_update(cmd, &vg->meshes_gpu, 0, descriptors, (VkDeviceSize)(s->mesh_count ? s->mesh_count : 1) * sizeof *descriptors);
    free(descriptors);
    vg_update(cmd, &vg->residency_gpu, 0, vg->residency, (VkDeviceSize)vg->group_count * 4);
    uint64_t recorded_after = sg_timeline_last_submitted(vg->scene->ctx);
    for (uint32_t i = 0; i < vg->asset_count; i++) if (vg->assets[i] && vg->assets[i]->retire_phase == 1) {
        vg->assets[i]->retire_phase = 2;
        vg->assets[i]->retire_serial = recorded_after;
    }
    for (uint32_t i = 0; i < vg->pool_slots; i++) if (vg->slot_retire_pending[i] == 1) {
        vg->slot_retire_pending[i] = 2;
        vg->slot_retired[i] = recorded_after;
    }
    vg->meshes_cap = s->mesh_count; vg->dirty = false;
    vg_barrier(cmd);
    return SG_OK;
}

sg_result scene_vg_flush(sg_scene* s, VkCommandBuffer cmd)
{
    scene_vg* vg = s->virtual_geometry;
    if (!vg_any(vg) || (vg->frame_open && vg->serviced)) return SG_OK;
    vg_poll_jobs(vg);
    sg_result r = vg_resources(vg, cmd);
    if (r) return r;
    vg_poll_feedback(vg);
    if ((r = vg_upload_ready(vg, cmd))) return r;
    if ((r = vg_publish_metadata(vg, cmd))) return r;
    if (vg->frame_open) vg->serviced = true;
    return SG_OK;
}

void scene_vg_begin_frame(sg_scene* s, VkCommandBuffer cmd)
{
    scene_vg* vg = s->virtual_geometry;
    if (!vg_any(vg) || vg->frame_open) return;
    vg->frame_open = true; vg->serviced = true; vg->epoch++;
    if (vg->requests.buffer) vkCmdFillBuffer(cmd, vg->requests.buffer, 0, VK_WHOLE_SIZE, 0);
    if (vg->request_bits.buffer) vkCmdFillBuffer(cmd, vg->request_bits.buffer, 0, VK_WHOLE_SIZE, 0);
    /* Failed pages stay absent. Suppress their repeated requests without reserving GPU queue space;
       reusing a retired directory range clears these bits during asset attachment. */
    if (vg->failed_count && vg->request_bits.buffer) {
        vg_barrier(cmd);
        vg_update(cmd, &vg->request_bits, 0, vg->failed_bits, ((VkDeviceSize)vg->group_count + 31) / 32 * 4);
    }
    if (vg->slot_epochs.buffer) vkCmdFillBuffer(cmd, vg->slot_epochs.buffer, 0, VK_WHOLE_SIZE, 0);
    if (vg->stats_gpu.buffer) vkCmdFillBuffer(cmd, vg->stats_gpu.buffer, 0, VK_WHOLE_SIZE, 0);
    vg_barrier(cmd);
}

bool scene_vg_frame_active(sg_scene* s)
{
    return s && s->virtual_geometry && s->virtual_geometry->frame_open;
}

void scene_vg_abort_frame(sg_scene* s)
{
    scene_vg* vg = s ? s->virtual_geometry : NULL;
    if (!vg) return;
    vg->frame_open = vg->serviced = false;
    for (vg_view* view = vg->views; view; view = view->next) view->valid = false;
}

void scene_vg_end_frame(sg_scene* s, VkCommandBuffer cmd)
{
    scene_vg* vg = s->virtual_geometry;
    if (!vg || !vg->frame_open) return;
    const uint32_t request_bytes = sizeof(sg_vg_gpu_request_header) + VG_REQUEST_CAP * 4;
    for (uint32_t i = 0; i < VG_RING; i++) {
        vg_transfer* transfer = &vg->feedback[i];
        if (transfer->pending) continue;
        sg_result r = vg_buffer(vg, &transfer->buffer, request_bytes + (VkDeviceSize)vg->pool_slots * 4 + sizeof vg->gpu_stats, 0, SG_MEM_READBACK);
        if (r) break;
        vg_barrier(cmd);
        VkBufferCopy requests = { 0, 0, request_bytes }, used = { 0, request_bytes, (VkDeviceSize)vg->pool_slots * 4 };
        vkCmdCopyBuffer(cmd, vg->requests.buffer, transfer->buffer.buffer, 1, &requests);
        vkCmdCopyBuffer(cmd, vg->slot_epochs.buffer, transfer->buffer.buffer, 1, &used);
        VkBufferCopy stats = { 0, request_bytes + (VkDeviceSize)vg->pool_slots * 4, sizeof vg->gpu_stats };
        vkCmdCopyBuffer(cmd, vg->stats_gpu.buffer, transfer->buffer.buffer, 1, &stats);
        transfer->epoch = vg->epoch;
        transfer->pending = true; transfer->armed = false;
        transfer->value = sg_timeline_last_submitted(s->ctx);
        break;
    }
    vg->frame_open = false; vg->serviced = false;
    const char* stats = getenv("SGPU_VG_STATS");
    if (stats && *stats && strcmp(stats, "0")) {
        scene_vg_stats state; scene_vg_get_stats(s, &state);
        sg_log(s->ctx, SG_LOG_INFO, "vg.stats {\"epoch\":%u,\"poolSlots\":%u,\"pinned\":%u,\"resident\":%u,\"retired\":%u,\"requests\":%u,\"uploads\":%u,\"evictions\":%u,\"ioErrors\":%u,\"requestOverflows\":%u,\"pendingIo\":%u,\"gpuEpoch\":%u,\"gpu\":[%u,%u,%u,%u,%u,%u,%u,%u],\"tiles\":[%u,%u,%u,%u],\"vcache\":[%u,%u],\"cut\":%u,\"occlusion\":%u,\"poolBytes\":%llu,\"workBytes\":%llu,\"historyBytes\":%llu}",
            state.epoch, state.pool_slots, state.pinned_pages, state.resident_pages, state.retired_slots,
            state.page_requests, state.page_uploads, state.page_evictions, state.io_errors, state.request_overflows, state.pending_io,
            state.gpu_epoch, state.gpu[0], state.gpu[1], state.gpu[2], state.gpu[3], state.gpu[4], state.gpu[5], state.gpu[6], state.gpu[7],
            state.gpu[SG_VG_STAT_TILE_BOUNDS], state.gpu[SG_VG_STAT_EDGE_BOUNDS], state.gpu[SG_VG_STAT_TILES], state.gpu[SG_VG_STAT_STITCHED_EDGES],
            state.gpu[SG_VG_STAT_VCACHE_SHADED], state.gpu[SG_VG_STAT_VCACHE_DRAWS], state.gpu[SG_VG_STAT_CUT_SEEDS], vg->occlusion_frame_off ? 0u : 1u,
            (unsigned long long)state.pool_bytes, (unsigned long long)state.work_bytes, (unsigned long long)state.history_bytes);
    }
}

void scene_vg_get_stats(sg_scene* s, scene_vg_stats* out)
{
    if (!out) return;
    memset(out, 0, sizeof *out);
    scene_vg* vg = s ? s->virtual_geometry : NULL;
    if (!vg) return;
    *out = (scene_vg_stats){ .pool_slots = vg->pool_slots, .pinned_pages = vg->pinned_count, .resident_pages = vg->resident_count,
        .page_requests = vg->requests_seen, .page_uploads = vg->uploaded_pages, .page_evictions = vg->evictions,
        .io_errors = vg->io_errors, .request_overflows = vg->request_overflows, .pending_io = vg->pending_jobs,
        .epoch = vg->epoch, .completed_serial = vg->completed_serial, .last_reused_serial = vg->last_reused_serial };
    if (vg->slot_groups) for (uint32_t i = 0; i < vg->pool_slots; i++) if (vg->slot_groups[i] == UINT32_MAX - 1u) out->retired_slots++;
    memcpy(out->gpu, vg->gpu_stats, sizeof out->gpu); out->gpu_epoch = vg->gpu_epoch;
    out->gpu_valid = vg->gpu_stats_valid;
    out->pool_bytes = vg->pool.size;
    sg_buffer* work[] = { &vg->root_gpu, &vg->draws, &vg->counts, &vg->draw_info, &vg->draw_aux, &vg->draw_info_prev, &vg->draw_aux_prev,
        &vg->debug_info, &vg->debug_records, &vg->debug_header,
        &vg->queue[0], &vg->queue[1], &vg->counters, &vg->rejects, &vg->candidates, &vg->fallbacks, &vg->stats_gpu, &vg->sort_buckets, &vg->vcache, &vg->cut_table };
    for (uint32_t i = 0; i < sizeof work / sizeof work[0]; i++) out->work_bytes += work[i]->size;
    for (vg_view* v = vg->views; v; v = v->next) out->history_bytes += v->image_bytes + v->matrix.size + v->cut[0][0].size + v->cut[0][1].size + v->cut[1][0].size + v->cut[1][1].size;
    sg_buffer* metadata[] = { &vg->residency_gpu, &vg->requests, &vg->request_bits, &vg->slot_epochs, &vg->meshes_gpu };
    for (uint32_t i = 0; i < sizeof metadata / sizeof metadata[0]; i++) out->metadata_bytes += metadata[i]->size;
    for (uint32_t i = 0; i < vg->asset_count; i++) {
        const vg_asset* asset = vg->assets[i];
        if (asset) out->metadata_bytes += asset->metadata.size + asset->material_gpu.size + asset->fallback_gpu.size;
    }
    for (uint32_t i = 0; i < VG_RING; i++) out->staging_bytes += vg->upload[i].buffer.size + vg->feedback[i].buffer.size;
}

sg_result sg_scene_get_virtual_geometry_stats(sg_scene* scene, sg_virtual_geometry_stats* out)
{
    if (!scene || !out) return sg_fail(SG_ERROR_INVALID_ARG, "sg_scene_get_virtual_geometry_stats: bad arguments");
    uint32_t caller = out->size;
    uint32_t bytes = sg_abi_out_bytes(out, sizeof *out, "sg_scene_get_virtual_geometry_stats");
    if (!bytes) return SG_ERROR_INVALID_ARG;
    scene_vg_stats state;
    scene_vg_get_stats(scene, &state);
    sg_virtual_geometry_stats snapshot = {
        .size = caller, .active = state.pinned_pages != 0, .gpu_valid = state.gpu_valid,
        .epoch = state.epoch, .gpu_epoch = state.gpu_epoch,
        .feedback_age = state.gpu_valid ? state.epoch - state.gpu_epoch : 0,
        .selected_triangles = state.gpu[SG_VG_STAT_TRIANGLES], .candidate_clusters = state.gpu[SG_VG_STAT_CANDIDATES],
        .draw_calls = state.gpu[SG_VG_STAT_DRAWS], .fallback_instances = state.gpu[SG_VG_STAT_FALLBACK_INSTANCES],
        .overflow_flags = state.gpu[SG_VG_STAT_OVERFLOW], .occlusion_rejects = state.gpu[SG_VG_STAT_OCCLUSION_REJECTS],
        .revealed_clusters = state.gpu[SG_VG_STAT_REVEALED_CANDIDATES], .active_variant_mask = state.gpu[SG_VG_STAT_ACTIVE_VARIANT_MASK],
        .pool_slots = state.pool_slots, .pinned_pages = state.pinned_pages, .resident_pages = state.resident_pages,
        .retired_slots = state.retired_slots, .page_requests = state.page_requests, .page_uploads = state.page_uploads,
        .page_evictions = state.page_evictions, .io_errors = state.io_errors, .request_overflows = state.request_overflows,
        .pending_io = state.pending_io, .completed_serial = state.completed_serial, .last_reused_serial = state.last_reused_serial,
        .pool_bytes = state.pool_bytes, .work_bytes = state.work_bytes, .history_bytes = state.history_bytes,
        .metadata_bytes = state.metadata_bytes, .staging_bytes = state.staging_bytes
    };
    memcpy(out, &snapshot, bytes);
    return SG_OK;
}

sg_scene* sg_scene_module_get(sg_game* game); /* scene_module.c */
SG_API sg_result sg_game_get_virtual_geometry_stats(sg_game* game, sg_virtual_geometry_stats* out)
{
    if (!game || !out) return sg_fail(SG_ERROR_INVALID_ARG, "sg_game_get_virtual_geometry_stats: bad arguments");
    sg_scene* scene = sg_scene_module_get(game);
    if (!scene) return sg_fail(SG_ERROR_INVALID_ARG, "sg_game_get_virtual_geometry_stats: game has no scene");
    return sg_scene_get_virtual_geometry_stats(scene, out);
}

SG_API sg_result sg_game_set_geometry_debug(sg_game* game, uint32_t mode)
{
    if (!game || mode > SG_GEOMETRY_DEBUG_RESIDENCY)
        return sg_fail(SG_ERROR_INVALID_ARG, "sg_game_set_geometry_debug: bad arguments");
    sg_scene* scene = sg_scene_module_get(game);
    if (!scene) return sg_fail(SG_ERROR_INVALID_ARG, "sg_game_set_geometry_debug: game has no scene");
    scene_vg* vg = scene->virtual_geometry;
    if (mode && vg && (uint64_t)(4 + 2 * scene->draw_variants) * vg->draw_capacity * 16 > scene->ctx->props.limits.maxStorageBufferRange)
        return sg_fail(SG_ERROR_INVALID_ARG, "virtual geometry debug: draw capacity exceeds this device's diagnostic buffer range");
    scene->geometry_debug = mode;
    return SG_OK;
}

void scene_vg_invalidate_debug_variants(sg_scene* scene)
{
    scene_vg* vg = scene ? scene->virtual_geometry : NULL;
    if (vg) vg->debug_min_epoch = vg->epoch + 1;
}

/* The GPU scheduler and binding adapters follow below; the I/O thread never calls Vulkan. */
#include "scene_vg_render.inl"

void scene_vg_destroy(sg_scene* s)
{
    scene_vg* vg = s->virtual_geometry;
    if (!vg) return;
    atomic_store(&vg->stop, 1); vg_event_signal(&vg->wake);
    vg_thread_join(&vg->thread);
    vg_event_destroy(&vg->wake); vg_lock_destroy(&vg->lock);
    vg_job* job = vg->work_head;
    while (job) { vg_job* next = job->next; free(job); job = next; }
    job = vg->done_head;
    while (job) { vg_job* next = job->next; free(job); job = next; }
    for (uint32_t i = 0; i < vg->group_count; i++) free(vg->groups[i].ready);
    for (uint32_t i = 0; i < vg->asset_count; i++) vg_asset_free(s, vg->assets[i]);
    sg_buffer* buffers[] = { &vg->pool, &vg->residency_gpu, &vg->requests, &vg->request_bits, &vg->slot_epochs,
        &vg->meshes_gpu, &vg->root_gpu, &vg->draws, &vg->counts, &vg->draw_info, &vg->draw_aux, &vg->draw_info_prev, &vg->draw_aux_prev,
        &vg->debug_info, &vg->debug_records, &vg->debug_header,
        &vg->queue[0], &vg->queue[1], &vg->counters, &vg->rejects, &vg->candidates, &vg->fallbacks, &vg->stats_gpu, &vg->sort_buckets, &vg->vcache, &vg->cut_table };
    for (size_t i = 0; i < sizeof buffers / sizeof buffers[0]; i++) sg_buffer_destroy(s->ctx, buffers[i]);
    for (uint32_t i = 0; i < VG_RING; i++) { sg_buffer_destroy(s->ctx, &vg->upload[i].buffer); sg_buffer_destroy(s->ctx, &vg->feedback[i].buffer); }
    sg_pipeline_destroy(s->ctx, &vg->select_pipe); sg_pipeline_destroy(s->ctx, &vg->hiz_pipe);
    while (vg->views) { vg_view* view = vg->views; vg->views = view->next; vg_view_destroy(vg, view); }
    free(vg->assets); free(vg->groups); free(vg->residency); free(vg->failed_bits); free(vg->slot_groups);
    free(vg->slot_retired); free(vg->slot_retire_pending); free(vg->ready_groups); free(vg->fallback_free); free(vg);
    s->virtual_geometry = NULL;
}
