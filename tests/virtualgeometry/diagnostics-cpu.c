/* Exercise the production telemetry path with no Vulkan context or device. */
#include "../../src/scene/scene_vg.c"

static unsigned failures;
#define CHECK(value, message) do { bool pass = (value); printf("%s %s\n", pass ? "ok" : "FAIL", message); failures += !pass; } while (0)

int main(void)
{
    scene_vg_stats internal;
    memset(&internal, 0xff, sizeof internal);
    scene_vg_get_stats(NULL, &internal);
    CHECK(!internal.pool_slots && !internal.gpu_valid && !internal.history_bytes, "absent internal scene has zero telemetry");
    scene_vg_get_stats(NULL, NULL);
    sg_scene scene = { 0 }; /* Intentionally no context: any driver call in the getter is a test failure. */
    sg_virtual_geometry_stats out = { .size = sizeof out };
    CHECK(sg_scene_get_virtual_geometry_stats(&scene, &out) == SG_OK && !out.active && !out.gpu_valid,
        "scene without virtual geometry reports unavailable counters");
    CHECK(sg_scene_get_virtual_geometry_stats(NULL, &out) == SG_ERROR_INVALID_ARG &&
        sg_scene_get_virtual_geometry_stats(&scene, NULL) == SG_ERROR_INVALID_ARG &&
        sg_game_get_virtual_geometry_stats(NULL, &out) == SG_ERROR_INVALID_ARG,
        "public diagnostic API rejects null arguments");

    uint32_t slots[] = { 0, UINT32_MAX - 1u, UINT32_MAX, 1 };
    vg_asset live = { .live = true, .metadata.size = 64, .material_gpu.size = 8, .fallback_gpu.size = 16 };
    vg_asset retiring = { .metadata.size = 32, .material_gpu.size = 4, .fallback_gpu.size = 8 };
    vg_asset* assets[] = { &live, NULL, &retiring };
    vg_view second = { .image_bytes = 8192, .matrix.size = 64 };
    vg_view first = { .next = &second, .image_bytes = 4096, .matrix.size = 64 };
    scene_vg vg = { .scene = &scene, .pool_slots = 4, .pinned_count = 1, .resident_count = 2,
        .slot_groups = slots, .requests_seen = 101, .uploaded_pages = 31, .evictions = 9,
        .io_errors = 2, .request_overflows = 3, .pending_jobs = 5, .epoch = 12,
        .completed_serial = 400, .last_reused_serial = 399, .views = &first,
        .assets = assets, .asset_count = 3,
        .pool.size = 65536, .root_gpu.size = 128, .draws.size = 256, .stats_gpu.size = 64,
        .debug_info.size = 4, .debug_records.size = 8, .debug_header.size = 16,
        .residency_gpu.size = 16, .requests.size = 32, .request_bits.size = 8,
        .slot_epochs.size = 16, .meshes_gpu.size = 64 };
    vg.upload[0].buffer.size = 1024;
    vg.feedback[3].buffer.size = 2048;
    scene.virtual_geometry = &vg;
    CHECK(sg_scene_get_virtual_geometry_stats(&scene, &out) == SG_OK && out.active && !out.gpu_valid &&
        !out.feedback_age && !out.selected_triangles, "resident assets before first feedback remain explicitly pending");

    const uint32_t newest[9] = { 1500, 19, 2, 4, 11, 13, 7, 9, 0x80000005u };
    const uint32_t older[9] = { 900, 5, 0, 0, 4, 5, 0, 1, 1 };
    vg_accept_stats(&vg, 11, newest);
    vg_accept_stats(&vg, 9, older);
    vg_accept_stats(&vg, 11, older);
    CHECK(sg_scene_get_virtual_geometry_stats(&scene, &out) == SG_OK && out.gpu_valid &&
        out.gpu_epoch == 11 && out.feedback_age == 1 && out.selected_triangles == 1500 &&
        out.candidate_clusters == 19 && out.draw_calls == 11 && out.fallback_instances == 2 &&
        out.overflow_flags == 4 && out.revealed_clusters == 7 && out.occlusion_rejects == 9 &&
        out.active_variant_mask == 0x80000005u,
        "out-of-order and duplicate ring feedback cannot regress the completed primary-camera snapshot");
    CHECK(out.pool_slots == 4 && out.pinned_pages == 1 && out.resident_pages == 2 && out.retired_slots == 1 &&
        out.page_requests == 101 && out.page_uploads == 31 && out.page_evictions == 9 && out.io_errors == 2 &&
        out.request_overflows == 3 && out.pending_io == 5 && out.completed_serial == 400 && out.last_reused_serial == 399,
        "residency, fallback and fence counters are available without a GPU or a logging environment");
    CHECK(out.pool_bytes == 65536 && out.work_bytes == 476 && out.history_bytes == 12416 &&
        out.metadata_bytes == 268 && out.staging_bytes == 3072,
        "memory snapshot uses cached history sizes and includes retained asset and transfer allocations");

    vg.gpu_stats_valid = false;
    vg_accept_stats(&vg, UINT32_MAX - 1u, older);
    vg_accept_stats(&vg, 1, newest);
    vg_accept_stats(&vg, UINT32_MAX, older);
    vg.epoch = 3;
    CHECK(sg_scene_get_virtual_geometry_stats(&scene, &out) == SG_OK && out.gpu_epoch == 1 &&
        out.feedback_age == 2 && out.selected_triangles == 1500, "feedback ordering and age survive uint32 epoch rollover");

    struct { uint32_t size, active, untouched; } prefix = { 8, 0, 0x12345678 };
    CHECK(sg_scene_get_virtual_geometry_stats(&scene, (sg_virtual_geometry_stats*)&prefix) == SG_OK &&
        prefix.size == 8 && prefix.active == 1 && prefix.untouched == 0x12345678,
        "older caller receives only its declared ABI prefix");
    struct { sg_virtual_geometry_stats stats; uint64_t future; } future = { .stats.size = sizeof future, .future = UINT64_C(0x123456789abcdef0) };
    CHECK(sg_scene_get_virtual_geometry_stats(&scene, &future.stats) == SG_OK &&
        future.stats.size == sizeof future && future.future == UINT64_C(0x123456789abcdef0),
        "future caller tail and declared size remain untouched");
    out.size = 0;
    CHECK(sg_scene_get_virtual_geometry_stats(&scene, &out) == SG_ERROR_INVALID_ARG,
        "zero-size output is rejected instead of overwriting unknown memory");

    /* Same-count component replacement can renumber variants while old GPU work is
       still in flight. Exercise the actual scene setter and draw-data consumer. */
    const uint32_t old_variants[9] = { [SG_VG_STAT_ACTIVE_VARIANT_MASK] = 4 };
    const uint32_t new_variants[9] = { [SG_VG_STAT_ACTIVE_VARIANT_MASK] = 2 };
    scene.draw_variants = 2;
    scene.geometry_debug = SG_GEOMETRY_DEBUG_CLUSTERS;
    vg.draws.buffer = (VkBuffer)(uintptr_t)1;
    vg.debug_header.buffer = (VkBuffer)(uintptr_t)2;
    vg.group_count = 1;
    vg.epoch = 70;
    vg.gpu_stats_valid = false;
    vg_accept_stats(&vg, 69, old_variants);
    sg_scene_draw_data draw;
    CHECK(sg_scene_get_virtual_draw_data(&scene, &draw) && draw.debug_variant_mask == 4,
        "debug consumes completed variant mask before component replacement");
    sg_scene_set_draw_variants(&scene, 2);
    CHECK(scene.draw_variants == 2 && vg.debug_min_epoch == 71 && vg.gpu_stats_valid &&
        sg_scene_get_virtual_draw_data(&scene, &draw) && draw.debug_variant_mask == 0,
        "same-count hot reload invalidates debug variants without discarding diagnostic counters");
    vg_accept_stats(&vg, 70, old_variants);
    CHECK(sg_scene_get_virtual_draw_data(&scene, &draw) && draw.debug_variant_mask == 0,
        "late in-flight feedback from before reload cannot reactivate the old variant mapping");
    vg_accept_stats(&vg, 71, new_variants);
    CHECK(sg_scene_get_virtual_draw_data(&scene, &draw) && draw.debug_variant_mask == 2,
        "fresh post-reload feedback activates the replacement variant mapping");

    vg.epoch = UINT32_MAX;
    vg.gpu_stats_valid = false;
    vg_accept_stats(&vg, UINT32_MAX, old_variants);
    sg_scene_set_draw_variants(&scene, 2);
    bool stale_rejected = sg_scene_get_virtual_draw_data(&scene, &draw) && draw.debug_variant_mask == 0;
    vg_accept_stats(&vg, 0, new_variants);
    CHECK(stale_rejected && vg.debug_min_epoch == 0 &&
        sg_scene_get_virtual_draw_data(&scene, &draw) && draw.debug_variant_mask == 2,
        "variant generation gate also survives render-epoch rollover");
    scene_vg_invalidate_debug_variants(NULL);
    printf("diagnostics-cpu: %u failure(s)\n", failures);
    return failures ? 1 : 0;
}
