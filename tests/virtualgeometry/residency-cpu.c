/* Exercise the production loader/reservation code without creating a Vulkan device.
 * Include it here to inspect pending CPU reservations; native helpers are linked normally. */
#include "../../src/scene/scene_vg.c"
#include <stdarg.h>

static unsigned failures;
#define CHECK(value, message) do { bool pass = (value); printf("%s %s\n", pass ? "ok" : "FAIL", message); failures += !pass; } while (0)

static sg_result configure(sg_scene* scene, unsigned mib)
{
    char text[128];
    snprintf(text, sizeof text, "{\"virtualGeometry\":{\"memoryMiB\":%u}}", mib);
    cJSON* doc = cJSON_Parse(text);
    sg_result result = scene_vg_configure(scene, doc);
    cJSON_Delete(doc);
    return result;
}

int main(int argc, char** argv)
{
    if (argc != 3) { fprintf(stderr, "usage: residency-cpu valid.sgvg bad-root.sgvg\n"); return 2; }
    sg_context context = { 0 };
    context.props.limits.maxStorageBufferRange = UINT32_MAX;
    scene_mesh meshes[2] = { 0 };
    for (unsigned i = 0; i < 2; i++) { meshes[i].skeleton = UINT32_MAX; snprintf(meshes[i].key, sizeof meshes[i].key, "asset%u", i); }
    sg_scene scene = { .ctx = &context, .meshes = meshes, .mesh_count = 2, .material_count = 1 };
    scene_vg vg = { .scene = &scene };
    scene.virtual_geometry = &vg; /* No I/O thread needed: pinned page reads are synchronous. */

    CHECK(configure(&scene, 32) == SG_OK && configure(&scene, 16) == SG_OK,
        "budget is mutable before any reservations exist");
    CHECK(configure(&scene, 32) == SG_OK, "set initial budget");
    uint32_t slots = vg.pool_slots;
    meshes[0].virtual_file = argv[1];
    CHECK(scene_vg_attach(&scene, 0) == SG_OK, "attach valid roots before first GPU flush");
    uint32_t pinned = vg.pinned_count;
    CHECK(pinned > 0 && vg.group_count > 0 && vg.fallback_free != NULL && !vg.pool.buffer,
        "metadata, pinned budget and fallback storage reserved without a GPU pool");

    vg_asset* original = meshes[0].virtual_asset ? vg.assets[meshes[0].virtual_asset - 1] : NULL;
    vg_job* probe = calloc(1, sizeof *probe);
    if (probe) { probe->asset = original; probe->group = 0; }
    CHECK(original && probe && vg_read_job(probe), "read page from original source generation");
    uint32_t original_crc = probe ? sg_vg_crc32(probe->bytes, sizeof probe->bytes) : 0;
    size_t replacement_size = 0;
    char* replacement = sg_read_file(argv[2], &replacement_size);
    sg_result replaced = replacement ? sg_write_file_atomic(argv[1], replacement, replacement_size) : SG_ERROR_IO;
    if (replaced) fprintf(stderr, "atomic replacement: %s\n", sg_last_error());
    CHECK(replaced == SG_OK,
        "atomic replacement succeeds while the old generation is open");
    free(replacement);
    CHECK(original && probe && vg_read_job(probe) && sg_vg_crc32(probe->bytes, sizeof probe->bytes) == original_crc,
        "old asset keeps reading its original page after same-path replacement");
    free(probe);

    meshes[1].virtual_file = argv[1];
    CHECK(scene_vg_attach(&scene, 1) != SG_OK && meshes[1].virtual_asset == 0,
        "new attachment sees the replacement generation and rejects its corrupt page");
    CHECK(vg.pinned_count == pinned && meshes[0].virtual_asset != 0,
        "failed attachment rolls back its pins without retiring the valid asset");
    CHECK(!vg.pool.buffer, "failure occurred before pool creation");
    CHECK(configure(&scene, 16) != SG_OK && vg.pool_slots == slots,
        "failed initial load cannot shrink the reserved pool");
    CHECK(configure(&scene, 64) != SG_OK && vg.pool_slots == slots,
        "failed initial load cannot grow the reserved pool");
    CHECK(configure(&scene, 32) == SG_OK && vg.pinned_count == pinned,
        "same-budget retry keeps valid reservations");

    for (uint32_t i = 0; i < vg.group_count; i++) free(vg.groups[i].ready);
    for (uint32_t i = 0; i < vg.asset_count; i++) vg_asset_free(&scene, vg.assets[i]);
    CHECK(!context.device && !scene.garbage_count, "test created no Vulkan device or retired GPU resources");
    free(vg.assets); free(vg.groups); free(vg.residency); free(vg.failed_bits);
    free(vg.ready_groups); free(vg.fallback_free);
    printf("VG_CPU_RESULT {\"passed\":%s,\"failures\":%u,\"gpuLaunched\":false}\n", failures ? "false" : "true", failures);
    return failures ? 1 : 0;
}
