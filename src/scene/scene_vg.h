/* Native backing for G# virtual geometry. Visibility and LOD decisions remain on the GPU. */
#ifndef SG_SCENE_VG_H
#define SG_SCENE_VG_H
#include "scene.h"

sg_result scene_vg_configure(sg_scene* scene, const cJSON* scene_document);
sg_result scene_vg_attach(sg_scene* scene, uint32_t mesh);
void scene_vg_detach(sg_scene* scene, uint32_t mesh);
/* Keep the prior complete asset until the replacement's pinned pages are published. */
void scene_vg_replace(sg_scene* scene, uint32_t mesh, uint32_t previous_asset);
/* Read the published header, which can still belong to a pending replacement's predecessor. */
bool scene_vg_render_metadata(sg_scene* scene, uint32_t mesh, uint32_t* vertices, float bounds_min[3], float bounds_max[3]);
void scene_vg_preserve_materials(sg_scene* scene);
void scene_vg_destroy(sg_scene* scene);
/* Poll completed transfers/feedback without waiting, then record bounded uploads and table changes. */
sg_result scene_vg_flush(sg_scene* scene, VkCommandBuffer cmd);
/* Feedback spans all views, including shadow and direct/texture views, within one submitted render. */
void scene_vg_begin_frame(sg_scene* scene, VkCommandBuffer cmd);
void scene_vg_end_frame(sg_scene* scene, VkCommandBuffer cmd);
bool scene_vg_frame_active(sg_scene* scene);
void scene_vg_abort_frame(sg_scene* scene);
/* view is a stable target-set identity; subview 0 is its main camera. */
sg_result scene_vg_select(sg_scene* scene, VkCommandBuffer cmd, const sg_scene_hook_info* info,
    const void* view, uint32_t subview, bool shadow, bool post);
sg_image* scene_vg_scratch(sg_scene* scene);
/* The counters holding the last selection's overflow "unseed" draw (VkDrawIndirectCommand at *offset); NULL if none. */
sg_buffer* scene_vg_unseed_args(sg_scene* scene, VkDeviceSize* offset);
/* The counters' overflow word of the last selection (nonzero: its cut is the pinned fallback), for conditional
   rendering; NULL without virtual geometry or conditional rendering. */
sg_buffer* scene_vg_overflow_word(sg_scene* scene, VkDeviceSize* offset);
/* Whether this frame's main camera ran a corrective (occlusion) selection after its provisional depth. */
bool scene_vg_corrective(sg_scene* scene);
void scene_vg_hiz(sg_scene* scene, VkCommandBuffer cmd, sg_image* depth, sg_buffer* frame, bool final);
void scene_vg_release_view(sg_scene* scene, const void* view);
void scene_vg_bindings(sg_scene* scene, sg_bind* bindings, uint32_t count);
/* Call after the ordinary VG adapter. Appends binding27; caller reserves count+1 slots. */
uint32_t scene_vg_debug_bindings(sg_scene* scene, sg_bind* bindings, uint32_t count);
void scene_vg_invalidate_debug_variants(sg_scene* scene);

typedef struct scene_vg_stats {
    uint32_t pool_slots, pinned_pages, resident_pages, retired_slots;
    uint32_t page_requests, page_uploads, page_evictions, io_errors;
    uint32_t request_overflows, pending_io, epoch, reserved;
    uint64_t completed_serial, last_reused_serial;
    uint32_t gpu[16], gpu_epoch, gpu_valid;
    uint64_t pool_bytes, work_bytes, history_bytes, metadata_bytes, staging_bytes;
} scene_vg_stats;
/* Last completed feedback only; never waits for the GPU. */
void scene_vg_get_stats(sg_scene* scene, scene_vg_stats* out);
sg_result sg_scene_get_virtual_geometry_stats(sg_scene* scene, sg_virtual_geometry_stats* out);

#endif
