/* CPU-only cache lifecycle regression: use the real core implementation and filesystem, with Vulkan calls
   replaced by a deterministic in-memory driver. No Vulkan loader, device, compiler or queue is started. */
#include "core.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define WIN32_LEAN_AND_MEAN
#include <windows.h>

static double test_time = 100.0;
/* Keep the production file implementation intact; only its clock is replaced for deterministic scheduling. */
#define sg_time_seconds unused_real_clock
#include "../../src/core/files.c"
#undef sg_time_seconds
double sg_time_seconds(void) { return test_time; }
#include "../../src/core/context.c"
#include "../../src/core/pipeline.c"
#include "../../src/core/pipeline_dump.c"

typedef struct test_blob {
    VkPipelineCacheHeaderVersionOne header;
    uint32_t generation;
    uint32_t complement;
    uint8_t padding[24];
} test_blob;

static test_blob driver_blob;
static SRWLOCK driver_lock = SRWLOCK_INIT;
static uint32_t loaded_generation;
static size_t loaded_size;
static unsigned snapshot_queries, snapshot_reads, warnings;
static unsigned incomplete_reads;
static bool fail_query, fail_pipeline;
static HANDLE snapshot_copied, allow_snapshot_return, second_pipeline_finished;
static volatile LONG pause_first_snapshot;
static int failures;

#define CHECK(condition, label) do { \
    if (condition) printf("PASS %s\n", label); \
    else { fprintf(stderr, "FAIL %s (%s:%d)\n", label, __FILE__, __LINE__); failures++; } \
} while (0)

static test_blob make_blob(uint32_t generation)
{
    test_blob b = { .header = { .headerSize = sizeof(VkPipelineCacheHeaderVersionOne),
        .headerVersion = VK_PIPELINE_CACHE_HEADER_VERSION_ONE, .vendorID = 0x10de, .deviceID = 0x1234 },
        .generation = generation, .complement = ~generation };
    for (unsigned i = 0; i < VK_UUID_SIZE; i++) b.header.pipelineCacheUUID[i] = (uint8_t)(17 + i);
    memset(b.padding, 0x5a, sizeof b.padding);
    return b;
}

static VKAPI_ATTR VkResult VKAPI_CALL cache_create(VkDevice device, const VkPipelineCacheCreateInfo* info,
    const VkAllocationCallbacks* allocator, VkPipelineCache* cache)
{
    (void)device; (void)allocator;
    loaded_size = info->initialDataSize;
    loaded_generation = 0;
    AcquireSRWLockExclusive(&driver_lock);
    driver_blob = make_blob(0);
    if (info->initialDataSize == sizeof driver_blob) {
        memcpy(&driver_blob, info->pInitialData, sizeof driver_blob);
        loaded_generation = driver_blob.generation;
    }
    ReleaseSRWLockExclusive(&driver_lock);
    *cache = (VkPipelineCache)(uintptr_t)1;
    return VK_SUCCESS;
}

static VKAPI_ATTR VkResult VKAPI_CALL cache_data(VkDevice device, VkPipelineCache cache, size_t* size, void* data)
{
    (void)device; (void)cache;
    if (!data) {
        snapshot_queries++;
        if (fail_query) return VK_ERROR_OUT_OF_HOST_MEMORY;
        *size = sizeof driver_blob;
        return VK_SUCCESS;
    }
    snapshot_reads++;
    if (incomplete_reads) {
        incomplete_reads--;
        memset(data, 0xcd, *size);
        return VK_INCOMPLETE;
    }
    if (*size < sizeof driver_blob) return VK_INCOMPLETE;
    AcquireSRWLockShared(&driver_lock);
    memcpy(data, &driver_blob, sizeof driver_blob);
    ReleaseSRWLockShared(&driver_lock);
    *size = sizeof driver_blob;
    if (InterlockedCompareExchange(&pause_first_snapshot, 0, 1) == 1) {
        SetEvent(snapshot_copied);
        if (WaitForSingleObject(allow_snapshot_return, 5000) != WAIT_OBJECT_0) return VK_ERROR_UNKNOWN;
    }
    return VK_SUCCESS;
}

static VKAPI_ATTR VkResult VKAPI_CALL descriptor_layout(VkDevice d, const VkDescriptorSetLayoutCreateInfo* i,
    const VkAllocationCallbacks* a, VkDescriptorSetLayout* out)
{ (void)d; (void)i; (void)a; *out = (VkDescriptorSetLayout)(uintptr_t)2; return VK_SUCCESS; }
static VKAPI_ATTR VkResult VKAPI_CALL pipeline_layout(VkDevice d, const VkPipelineLayoutCreateInfo* i,
    const VkAllocationCallbacks* a, VkPipelineLayout* out)
{ (void)d; (void)i; (void)a; *out = (VkPipelineLayout)(uintptr_t)3; return VK_SUCCESS; }
static VKAPI_ATTR VkResult VKAPI_CALL shader_module(VkDevice d, const VkShaderModuleCreateInfo* i,
    const VkAllocationCallbacks* a, VkShaderModule* out)
{ (void)d; (void)i; (void)a; *out = (VkShaderModule)(uintptr_t)4; return VK_SUCCESS; }
static VkResult finish_pipeline(uint32_t count, VkPipeline* out)
{
    if (fail_pipeline) return VK_ERROR_OUT_OF_HOST_MEMORY;
    AcquireSRWLockExclusive(&driver_lock);
    driver_blob = make_blob(driver_blob.generation + count);
    uint32_t generation = driver_blob.generation;
    ReleaseSRWLockExclusive(&driver_lock);
    if (second_pipeline_finished && generation == 2) SetEvent(second_pipeline_finished);
    for (uint32_t i = 0; i < count; i++) out[i] = (VkPipeline)(uintptr_t)(5 + i);
    return VK_SUCCESS;
}
static VKAPI_ATTR VkResult VKAPI_CALL compute_create(VkDevice d, VkPipelineCache c, uint32_t n,
    const VkComputePipelineCreateInfo* i, const VkAllocationCallbacks* a, VkPipeline* out)
{ (void)d; (void)c; (void)i; (void)a; return finish_pipeline(n, out); }
static VKAPI_ATTR VkResult VKAPI_CALL graphics_create(VkDevice d, VkPipelineCache c, uint32_t n,
    const VkGraphicsPipelineCreateInfo* i, const VkAllocationCallbacks* a, VkPipeline* out)
{ (void)d; (void)c; (void)i; (void)a; return finish_pipeline(n, out); }

#define DESTROY_STUB(name, type) static VKAPI_ATTR void VKAPI_CALL name(VkDevice d, type h, const VkAllocationCallbacks* a) \
    { (void)d; (void)h; (void)a; }
DESTROY_STUB(destroy_cache, VkPipelineCache)
DESTROY_STUB(destroy_module, VkShaderModule)
DESTROY_STUB(destroy_pipeline, VkPipeline)
DESTROY_STUB(destroy_layout, VkPipelineLayout)
DESTROY_STUB(destroy_set_layout, VkDescriptorSetLayout)
static VKAPI_ATTR VkResult VKAPI_CALL wait_idle(VkDevice d) { (void)d; return VK_SUCCESS; }
static VKAPI_ATTR void VKAPI_CALL destroy_device(VkDevice d, const VkAllocationCallbacks* a) { (void)d; (void)a; }

static void install_driver(void)
{
    vkCreatePipelineCache = cache_create;
    vkGetPipelineCacheData = cache_data;
    vkCreateDescriptorSetLayout = descriptor_layout;
    vkCreatePipelineLayout = pipeline_layout;
    vkCreateShaderModule = shader_module;
    vkCreateComputePipelines = compute_create;
    vkCreateGraphicsPipelines = graphics_create;
    vkDestroyShaderModule = destroy_module;
    vkDestroyPipeline = destroy_pipeline;
    vkDestroyPipelineLayout = destroy_layout;
    vkDestroyDescriptorSetLayout = destroy_set_layout;
    vkDestroyPipelineCache = destroy_cache;
    vkDeviceWaitIdle = wait_idle;
    vkDestroyDevice = destroy_device;
}

static void log_message(void* user, int32_t level, const char* message)
{
    (void)user;
    if (level >= SG_LOG_WARN) { warnings++; fprintf(stderr, "[expected failure diagnostic] %s\n", message); }
}

static sg_context* context(const char* dir)
{
    sg_context* ctx = calloc(1, sizeof *ctx);
    ctx->core = calloc(1, sizeof *ctx->core);
    ctx->device = (VkDevice)(uintptr_t)1;
    ctx->log = log_message;
    test_blob b = make_blob(0);
    ctx->props.vendorID = b.header.vendorID;
    ctx->props.deviceID = b.header.deviceID;
    memcpy(ctx->props.pipelineCacheUUID, b.header.pipelineCacheUUID, VK_UUID_SIZE);
    if (dir) snprintf(ctx->cache_dir, sizeof ctx->cache_dir, "%s", dir);
    load_pipeline_cache(ctx);
    return ctx;
}

static sg_result pipeline(sg_context* ctx, bool graphics)
{
    uint32_t words[] = { 0x07230203, 0x00010000, 0, 1, 0 };
    sg_spirv shader = { words, sizeof words };
    sg_pipeline out;
    sg_result result;
    if (graphics) {
        sg_graphics_desc desc = { .vs = &shader, .fs = &shader,
            .color_formats = { VK_FORMAT_R8G8B8A8_UNORM }, .color_count = 1,
            .topology = VK_PRIMITIVE_TOPOLOGY_TRIANGLE_LIST };
        result = sg_graphics_pipeline_create(ctx, &desc, &out);
    } else result = sg_compute_pipeline_create(ctx, &shader, "main", NULL, 0, 0, &out);
    if (result == SG_OK) sg_pipeline_destroy(ctx, &out);
    return result;
}

static bool file_generation(const char* cache_path, uint32_t expected)
{
    size_t size;
    char* bytes = sg_read_file(cache_path, &size);
    test_blob wanted = make_blob(expected);
    bool matches = bytes && size == sizeof wanted && !memcmp(bytes, &wanted, size);
    free(bytes);
    return matches;
}

static void no_temps(const char* dir)
{
    char pattern[1200];
    snprintf(pattern, sizeof pattern, "%s/pipelines.bin.*.tmp", dir);
    WIN32_FIND_DATAA item;
    HANDLE find = FindFirstFileA(pattern, &item);
    CHECK(find == INVALID_HANDLE_VALUE, "failed replacement cleans its temporary file");
    if (find != INVALID_HANDLE_VALUE) FindClose(find);
}

typedef struct pipeline_thread_args { sg_context* ctx; bool graphics; } pipeline_thread_args;
static DWORD WINAPI pipeline_thread(void* opaque)
{
    pipeline_thread_args* args = opaque;
    return (DWORD)pipeline(args->ctx, args->graphics);
}

static void concurrent_completion_case(const char* root)
{
    char dir[1100], file[1200];
    snprintf(dir, sizeof dir, "%s/concurrent", root);
    snprintf(file, sizeof file, "%s/pipelines.bin", dir);
    sg_context* ctx = context(dir);
    snapshot_copied = CreateEventA(NULL, TRUE, FALSE, NULL);
    allow_snapshot_return = CreateEventA(NULL, TRUE, FALSE, NULL);
    second_pipeline_finished = CreateEventA(NULL, TRUE, FALSE, NULL);
    pause_first_snapshot = 1;
    pipeline_thread_args args[2] = { { ctx, false }, { ctx, true } };
    HANDLE first = CreateThread(NULL, 0, pipeline_thread, &args[0], 0, NULL);
    CHECK(first && WaitForSingleObject(snapshot_copied, 5000) == WAIT_OBJECT_0,
        "first checkpoint snapshot pauses before replacement");
    HANDLE second = CreateThread(NULL, 0, pipeline_thread, &args[1], 0, NULL);
    CHECK(second && WaitForSingleObject(second_pipeline_finished, 5000) == WAIT_OBJECT_0,
        "another pipeline completes while checkpoint is in progress");
    SetEvent(allow_snapshot_return);
    HANDLE workers[] = { first, second };
    DWORD waited = WaitForMultipleObjects(2, workers, TRUE, 5000);
    CHECK(waited == WAIT_OBJECT_0, "concurrent checkpoint callers finish without deadlock");
    if (waited != WAIT_OBJECT_0) ExitProcess(9); // Do not destroy a fixture context still owned by a failed worker.
    DWORD result_first, result_second;
    GetExitCodeThread(first, &result_first);
    GetExitCodeThread(second, &result_second);
    CHECK(result_first == 0 && result_second == 0, "both concurrent pipeline creations succeed");
    CHECK(file_generation(file, 1), "first snapshot contains exactly the pipelines completed when captured");
    sg_pipeline_cache_checkpoint(ctx, true);
    CHECK(file_generation(file, 2), "completion during save remains dirty for the next checkpoint");
    CloseHandle(first);
    CloseHandle(second);
    CloseHandle(snapshot_copied);
    CloseHandle(allow_snapshot_return);
    CloseHandle(second_pipeline_finished);
    snapshot_copied = allow_snapshot_return = second_pipeline_finished = NULL;
    sg_context_destroy(ctx);
}

static void unit_cases(const char* root)
{
    char dir[1100], file[1200];
    snprintf(dir, sizeof dir, "%s/lifecycle", root);
    sg_context* ctx = context(dir);
    snprintf(file, sizeof file, "%s/pipelines.bin", dir);
    CHECK(pipeline(ctx, false) == SG_OK && file_generation(file, 1), "first completed compute pipeline saved before shutdown");
    test_time += 0.1;
    CHECK(pipeline(ctx, true) == SG_OK && file_generation(file, 1), "rapid completions batch disk writes");
    test_time += 10;
    CHECK(pipeline(ctx, true) == SG_OK && file_generation(file, 3), "elapsed checkpoint contains compute and graphics pipelines");

    unsigned old_reads = snapshot_reads;
    fail_pipeline = true;
    test_time += 10;
    CHECK(pipeline(ctx, false) != SG_OK && snapshot_reads == old_reads && file_generation(file, 3),
        "failed pipeline does not create a checkpoint");
    fail_pipeline = false;

    HANDLE locked = CreateFileA(file, GENERIC_READ, FILE_SHARE_READ, NULL, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, NULL);
    CHECK(locked != INVALID_HANDLE_VALUE, "replacement failure fixture locks target");
    CHECK(pipeline(ctx, false) == SG_OK && file_generation(file, 3), "write failure preserves prior complete cache");
    if (locked != INVALID_HANDLE_VALUE) CloseHandle(locked);
    no_temps(dir);
    test_time += 10;
    CHECK(pipeline(ctx, true) == SG_OK && file_generation(file, 5), "checkpoint recovers after replacement failure");

    test_time += 10;
    incomplete_reads = 100;
    old_reads = snapshot_reads;
    CHECK(pipeline(ctx, false) == SG_OK && file_generation(file, 5), "incomplete snapshots never replace saved cache");
    CHECK(snapshot_reads - old_reads <= 3, "snapshot growth retries are bounded");
    incomplete_reads = 0;
    /* No new pipeline completes: the already-dirty snapshot must remain flushable. */
    sg_pipeline_cache_checkpoint(ctx, true);
    CHECK(file_generation(file, 6), "failed snapshot retains pending completed work");

    test_time += 10;
    fail_query = true;
    CHECK(pipeline(ctx, true) == SG_OK && file_generation(file, 6), "snapshot query failure preserves previous cache");
    fail_query = false;
    sg_pipeline_cache_checkpoint(ctx, true);
    CHECK(file_generation(file, 7), "query failure remains retryable without new compilation");

    test_time += 0.1;
    CHECK(pipeline(ctx, false) == SG_OK && file_generation(file, 7), "final pending pipeline is still within throttle interval");
    sg_context_destroy(ctx);
    CHECK(file_generation(file, 8), "normal shutdown flushes pending work despite throttle");
    CHECK(warnings > 0, "cache failures are reported without failing pipeline creation");

    snprintf(dir, sizeof dir, "%s/graphics-first", root);
    snprintf(file, sizeof file, "%s/pipelines.bin", dir);
    ctx = context(dir);
    CHECK(pipeline(ctx, true) == SG_OK && file_generation(file, 1), "first graphics pipeline also checkpoints immediately");
    sg_context_destroy(ctx);

    ctx = context(NULL);
    old_reads = snapshot_reads;
    CHECK(pipeline(ctx, false) == SG_OK && snapshot_reads == old_reads, "cache-disabled context performs no snapshot IO");
    sg_context_destroy(ctx);

    const char* bad_names[] = { "truncated", "header-size-small", "header-size-large", "header-version", "vendor", "device", "uuid" };
    for (unsigned k = 0; k < sizeof bad_names / sizeof bad_names[0]; k++) {
        snprintf(dir, sizeof dir, "%s/%s", root, bad_names[k]);
        snprintf(file, sizeof file, "%s/pipelines.bin", dir);
        test_blob b = make_blob(77);
        size_t bytes = sizeof b;
        if (k == 0) bytes = 12;
        if (k == 1) b.header.headerSize = 4;
        if (k == 2) b.header.headerSize = UINT32_MAX;
        if (k == 3) b.header.headerVersion = (VkPipelineCacheHeaderVersion)99;
        if (k == 4) b.header.vendorID++;
        if (k == 5) b.header.deviceID++;
        if (k == 6) b.header.pipelineCacheUUID[0]++;
        CHECK(sg_write_file(file, &b, bytes) == SG_OK, "invalid-cache fixture written");
        ctx = context(dir);
        CHECK(loaded_size == 0, bad_names[k]);
        CHECK(pipeline(ctx, false) == SG_OK && file_generation(file, 1), "invalid cache regenerates after first successful pipeline");
        sg_context_destroy(ctx);
    }
    concurrent_completion_case(root);
}

int main(int argc, char** argv)
{
    if (argc != 3) { fprintf(stderr, "usage: cache_test.exe <unit|checkpoint|resume> <isolated-directory>\n"); return 2; }
    install_driver();
    if (!strcmp(argv[1], "unit")) {
        unit_cases(argv[2]);
        printf("RESULT failures=%d snapshots=%u\n", failures, snapshot_reads);
        return failures ? 1 : 0;
    }
    sg_context* ctx = context(argv[2]);
    if (!strcmp(argv[1], "checkpoint")) {
        if (pipeline(ctx, false) != SG_OK) return 3;
        puts("CHECKPOINT_READY");
        fflush(stdout);
        /* The runner terminates this owned fixture process, bypassing sg_context_destroy entirely. */
        Sleep(INFINITE);
        return 4;
    }
    if (!strcmp(argv[1], "resume")) {
        CHECK(loaded_size == sizeof(test_blob) && loaded_generation == 1,
            "new process passes pre-shutdown checkpoint to pipeline-cache creation");
        CHECK(pipeline(ctx, true) == SG_OK && driver_blob.generation == 2, "new process extends loaded cache");
        sg_context_destroy(ctx);
        return failures ? 1 : 0;
    }
    return 2;
}
