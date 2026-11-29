/* GPU traversal and per-view occlusion history; included by scene_vg.c. */
static void vg_view_destroy(scene_vg* vg, vg_view* v)
{
    sg_scene* s = vg->scene;
    for (uint32_t image = 0; image < 2; image++) {
        for (uint32_t mip = 0; mip < VG_MIPS; mip++) scene_retire_view(s, v->mip_views[image][mip]);
        scene_retire_image(s, &v->hiz[image]);
    }
    scene_retire_image(s, &v->depth); scene_retire_buffer(s, &v->matrix);
    for (uint32_t k = 0; k < 2; k++) for (uint32_t i = 0; i < 2; i++) scene_retire_buffer(s, &v->cut[k][i]);
    free(v);
}

void scene_vg_release_view(sg_scene* s, const void* key)
{
    scene_vg* vg = s->virtual_geometry;
    if (!vg) return;
    vg_view** link = &vg->views;
    while (*link) {
        vg_view* view = *link;
        if (view->key != key) { link = &view->next; continue; }
        *link = view->next;
        if (vg->active_view == view) vg->active_view = NULL;
        vg_view_destroy(vg, view);
    }
}

static sg_result vg_view_get(scene_vg* vg, const void* key, uint32_t subview, uint32_t w, uint32_t h, VkCommandBuffer cmd)
{
    vg_view** link = &vg->views;
    while (*link && ((*link)->key != key || (*link)->subview != subview)) link = &(*link)->next;
    if (*link && ((*link)->width != w || (*link)->height != h)) {
        vg_view* old = *link; *link = old->next; vg_view_destroy(vg, old);
    }
    if (*link && (*link)->key == key && (*link)->subview == subview) { vg->active_view = *link; return SG_OK; }
    vg_view* v = calloc(1, sizeof *v);
    if (!v) return sg_fail(SG_ERROR, "virtual geometry: cannot allocate view");
    v->key = key; v->subview = subview; v->width = w; v->height = h; v->mips = 1;
    for (uint32_t n = w > h ? w : h; n > 1; n >>= 1) v->mips++;
    if (v->mips > VG_MIPS) { free(v); return sg_fail(SG_ERROR, "virtual geometry: view too large"); }
    sg_image_desc depth = { .width = w, .height = h, .depth = 1, .mips = 1, .layers = 1,
        .format = VK_FORMAT_D32_SFLOAT, .usage = VK_IMAGE_USAGE_DEPTH_STENCIL_ATTACHMENT_BIT,
        .view_type = VK_IMAGE_VIEW_TYPE_2D };
    sg_result r = sg_image_create(vg->scene->ctx, &depth, &v->depth);
    sg_image_desc hiz = depth;
    hiz.format = VK_FORMAT_R32_SFLOAT; hiz.mips = v->mips; hiz.usage = VK_IMAGE_USAGE_STORAGE_BIT;
    for (uint32_t image = 0; image < 2 && !r; image++) {
        r = sg_image_create(vg->scene->ctx, &hiz, &v->hiz[image]);
        for (uint32_t mip = 0; mip < v->mips && !r; mip++) {
            VkImageViewCreateInfo ci = { .sType = VK_STRUCTURE_TYPE_IMAGE_VIEW_CREATE_INFO,
                .image = v->hiz[image].image, .viewType = VK_IMAGE_VIEW_TYPE_2D, .format = VK_FORMAT_R32_SFLOAT,
                .subresourceRange = { VK_IMAGE_ASPECT_COLOR_BIT, mip, 1, 0, 1 } };
            if (vkCreateImageView(vg->scene->ctx->device, &ci, NULL, &v->mip_views[image][mip]) != VK_SUCCESS)
                r = sg_fail(SG_ERROR, "virtual geometry: cannot create HiZ mip view");
        }
        if (!r) {
            sg_cmd_image_barrier(cmd, &v->hiz[image], VK_IMAGE_LAYOUT_GENERAL);
            VkClearColorValue clear = { .float32 = { 0, 0, 0, 0 } };
            VkImageSubresourceRange range = { VK_IMAGE_ASPECT_COLOR_BIT, 0, v->mips, 0, 1 };
            vkCmdClearColorImage(cmd, v->hiz[image].image, VK_IMAGE_LAYOUT_GENERAL, &clear, 1, &range);
        }
    }
    if (!r) r = vg_buffer(vg, &v->matrix, 64, 0, SG_MEM_GPU);
    if (r) { vg_view_destroy(vg, v); return r; }
    sg_image* history[] = { &v->depth, &v->hiz[0], &v->hiz[1] };
    for (uint32_t i = 0; i < sizeof history / sizeof history[0]; i++) {
        VkMemoryRequirements requirements;
        vkGetImageMemoryRequirements(vg->scene->ctx->device, history[i]->image, &requirements);
        v->image_bytes += requirements.size;
    }
    vkCmdFillBuffer(cmd, v->matrix.buffer, 0, 64, 0);
    v->next = vg->views; vg->views = v; vg->active_view = v;
    vg_barrier(cmd);
    return SG_OK;
}

static sg_result vg_select_resources(scene_vg* vg)
{
    sg_scene* s = vg->scene; sg_result r;
    uint32_t max_materials = 1;
    for (uint32_t i = 0; i < vg->asset_count; i++) if (vg->assets[i] && vg->assets[i]->live) {
        vg_asset* a = vg->assets[i];
        uint32_t fallback = a->grid_tile ? a->grid_roots * a->grid_roots : a->header->material_count; /* overflow draws per instance */
        if (fallback > max_materials) max_materials = fallback;
    }
    uint64_t required = (uint64_t)s->capacity * max_materials;
    /* A copied mesh's fallback draws its live copies (scene_vg_select.glsl sgVgLiveCopies): reserve for up to 8192 of them,
       so a mesh declared with tens of thousands of copies does not reserve draw records for all of them. */
    for (uint32_t i = 0; i < vg->asset_count; i++) if (vg->assets[i] && vg->assets[i]->live && !vg->assets[i]->grid_tile && vg->assets[i]->mesh < s->mesh_count)
        required += (uint64_t)(s->meshes[vg->assets[i]->mesh].virtual_copies < 8192u ? s->meshes[vg->assets[i]->mesh].virtual_copies : 8192u) * vg->assets[i]->header->material_count;
    if (required > 4194304 || (vg->draw_explicit && required > vg->draw_capacity))
        return sg_fail(SG_ERROR, "virtual geometry: drawCapacity %u cannot cover the complete pinned fallback (%llu required)", vg->draw_capacity, (unsigned long long)required);
    if (required > vg->draw_capacity) vg->draw_capacity = (uint32_t)required;
    uint32_t lists = 4 + 2 * s->draw_variants;
    VkDeviceSize records = (VkDeviceSize)lists * vg->draw_capacity;
    if (s->geometry_debug && records * 16 > s->ctx->props.limits.maxStorageBufferRange) {
        sg_log(s->ctx, SG_LOG_WARN, "virtual geometry debug disabled after capacity change: diagnostic buffer exceeds device range");
        s->geometry_debug = SG_GEOMETRY_DEBUG_OFF;
    }
    if ((r = vg_buffer(vg, &vg->draws, records * 20, VK_BUFFER_USAGE_INDIRECT_BUFFER_BIT, SG_MEM_GPU))) return r;
    /* two rows: the lists' draw counts, then the gated counts the pre-pass's fallback redraw reads (SG_VG_SELECT_GATE) */
    if ((r = vg_buffer(vg, &vg->counts, lists * 8, VK_BUFFER_USAGE_INDIRECT_BUFFER_BIT, SG_MEM_GPU))) return r;
    if ((r = vg_buffer(vg, &vg->sort_buckets, (VkDeviceSize)lists * SG_VG_SORT_BUCKETS * 4, 0, SG_MEM_GPU))) return r;
    if ((r = vg_buffer(vg, &vg->draw_info, records * 8, 0, SG_MEM_GPU))) return r;
    if ((r = vg_buffer(vg, &vg->draw_aux, records * 16, 0, SG_MEM_GPU))) return r;   /* uvec4 per record */
    if (s->ctx->core->emulate_indirect) {   /* last frame's, for the draws (the iOS simulator: scene_vg.c draw_info_prev) */
        if ((r = vg_buffer(vg, &vg->draw_info_prev, records * 8, 0, SG_MEM_GPU))) return r;
        if ((r = vg_buffer(vg, &vg->draw_aux_prev, records * 16, 0, SG_MEM_GPU))) return r;
    }
    if (s->geometry_debug) {
        if ((r = vg_buffer(vg, &vg->debug_info, records * 8, 0, SG_MEM_GPU))) return r;
        if ((r = vg_buffer(vg, &vg->debug_records, records * 16, 0, SG_MEM_GPU))) return r;
        if ((r = vg_buffer(vg, &vg->debug_header, 16, 0, SG_MEM_GPU))) return r;
    }
    if ((r = vg_buffer(vg, &vg->root_gpu, sizeof(sg_vg_gpu_root), 0, SG_MEM_GPU))) return r;
    if ((r = vg_buffer(vg, &vg->counters, sizeof(sg_vg_gpu_counters), VK_BUFFER_USAGE_INDIRECT_BUFFER_BIT
        | (sg_conditional_rendering_supported(s->ctx) ? VK_BUFFER_USAGE_CONDITIONAL_RENDERING_BIT_EXT : 0), SG_MEM_GPU))) return r;
    if ((r = vg_buffer(vg, &vg->fallbacks, (VkDeviceSize)s->capacity * 4, 0, SG_MEM_GPU))) return r;
    sg_buffer* work[] = { &vg->queue[0], &vg->queue[1], &vg->rejects, &vg->candidates };
    /* The two traversal queues also hold the procedural tile queue (queue_capacity / 4 items) after the cluster queue. */
    for (uint32_t i = 0; i < 4; i++)
        if ((r = vg_buffer(vg, work[i], (VkDeviceSize)(i < 2 ? vg->queue_capacity + vg->queue_capacity / 4 : vg->queue_capacity) * 16, 0, SG_MEM_GPU))) return r;
    vg->draw_lists = lists;
    if (!vg->select_pipe.pipeline) {
        sg_spirv code = { (uint32_t*)scene_spv_scene_vg_select_comp, sizeof scene_spv_scene_vg_select_comp };
        sg_binding_layout bindings[] = { { SG_VG_HIZ_PREVIOUS_BINDING, SG_BIND_SAMPLED_IMAGE }, { SG_VG_HIZ_CURRENT_BINDING, SG_BIND_SAMPLED_IMAGE } };
        if ((r = sg_compute_pipeline_create(s->ctx, &code, "main", bindings, 2, sizeof(sg_vg_select_push), &vg->select_pipe))) return r;
    }
    if (!vg->hiz_pipe.pipeline) {
        sg_spirv code = { (uint32_t*)scene_spv_scene_vg_hiz_comp, sizeof scene_spv_scene_vg_hiz_comp };
        sg_binding_layout bindings[] = { { 0, SG_BIND_SAMPLED_IMAGE }, { 1, SG_BIND_STORAGE_IMAGE } };
        if ((r = sg_compute_pipeline_create(s->ctx, &code, "main", bindings, 2, 8, &vg->hiz_pipe))) return r;
    }
    return SG_OK;
}

/* Within selection every producer and consumer is a compute dispatch or an indirect argument read. */
static void vg_compute_barrier(VkCommandBuffer cmd)
{
    VkMemoryBarrier2 b = { .sType = VK_STRUCTURE_TYPE_MEMORY_BARRIER_2,
        .srcStageMask = VK_PIPELINE_STAGE_2_COMPUTE_SHADER_BIT, .srcAccessMask = VK_ACCESS_2_SHADER_WRITE_BIT,
        .dstStageMask = VK_PIPELINE_STAGE_2_COMPUTE_SHADER_BIT | VK_PIPELINE_STAGE_2_DRAW_INDIRECT_BIT,
        .dstAccessMask = VK_ACCESS_2_SHADER_READ_BIT | VK_ACCESS_2_SHADER_WRITE_BIT | VK_ACCESS_2_INDIRECT_COMMAND_READ_BIT };
    VkDependencyInfo di = { .sType = VK_STRUCTURE_TYPE_DEPENDENCY_INFO, .memoryBarrierCount = 1, .pMemoryBarriers = &b };
    vkCmdPipelineBarrier2(cmd, &di);
}

/* barrier: 0 none (the next dispatch is independent), 1 compute-to-compute, 2 full (the result leaves selection). */
static void vg_dispatch_ex(scene_vg* vg, VkCommandBuffer cmd, const sg_scene_hook_info* info, uint32_t stage, uint32_t pass, uint32_t level, int barrier)
{
    bool selected_work = stage == SG_VG_SELECT_POST_SEED;
    if (selected_work) vg_dispatch_ex(vg, cmd, info, SG_VG_SELECT_DISPATCH, pass, stage, 1);
    VkDeviceSize offset = stage == SG_VG_SELECT_TILE_EDGES ? offsetof(sg_vg_gpu_counters, edges)
        : stage == SG_VG_SELECT_COUNT || stage == SG_VG_SELECT_EMIT ? offsetof(sg_vg_gpu_counters, count)
        : stage == SG_VG_SELECT_FALLBACK ? offsetof(sg_vg_gpu_counters, fallback) : offsetof(sg_vg_gpu_counters, dispatch);
    bool resolve = stage == SG_VG_SELECT_CUT_RESOLVE;
    if (resolve) offset = 0;
    bool indirect = stage == SG_VG_SELECT_TRAVERSE || selected_work || resolve || stage == SG_VG_SELECT_TILE_EDGES
        || stage == SG_VG_SELECT_COUNT || stage == SG_VG_SELECT_EMIT || stage == SG_VG_SELECT_FALLBACK;
    uint32_t count = 1;
    switch (stage) {
        case SG_VG_SELECT_RESET: count = vg->root.instance_capacity > vg->draw_lists ? vg->root.instance_capacity : vg->draw_lists; break;
        case SG_VG_SELECT_SEED: case SG_VG_SELECT_FALLBACK: count = vg->root.instance_capacity; break;
        case SG_VG_SELECT_POST_SEED: case SG_VG_SELECT_COUNT: case SG_VG_SELECT_EMIT: count = vg->queue_capacity; break;
        case SG_VG_SELECT_TILE_EDGES: count = vg->queue_capacity * 4; break;
        case SG_VG_SELECT_CLEAR_COUNTS: count = vg->draw_lists * SG_VG_SORT_BUCKETS; break;
        case SG_VG_SELECT_SORT_PREFIX: count = vg->draw_lists; break;
    }
    vg_view* view = vg->active_view;
    sg_scene_geometry_dispatch dispatch = { .root = vg->root_gpu.address, .stage = stage, .pass = pass, .level = level,
        .groups = (count + SG_VG_SELECT_LOCAL - 1) / SG_VG_SELECT_LOCAL,
        .indirect = indirect ? (resolve ? &vg->cut_table : &vg->counters) : NULL, .indirect_offset = offset,
        .previous_hiz = &view->hiz[view->previous], .current_hiz = &view->hiz[view->previous ^ 1], .sampler = vg->scene->samp_nearest };
    sg_bind binds[] = {
        { .binding = SG_VG_HIZ_PREVIOUS_BINDING, .image = dispatch.previous_hiz, .sampler = dispatch.sampler },
        { .binding = SG_VG_HIZ_CURRENT_BINDING, .image = dispatch.current_hiz, .sampler = dispatch.sampler } };
    sg_vg_select_push push = { dispatch.root, stage, pass, level, 0 };
    sg_cmd_bind(cmd, &vg->select_pipe, binds, 2, &push, sizeof push);
    if (dispatch.indirect) vkCmdDispatchIndirect(cmd, dispatch.indirect->buffer, offset);
    else vkCmdDispatch(cmd, dispatch.groups, 1, 1);
    if (stage == SG_VG_SELECT_SEED || stage == SG_VG_SELECT_TRAVERSE || stage == SG_VG_SELECT_FALLBACK || stage == SG_VG_SELECT_TILE_EDGES) {
        for (uint32_t i = 0; i < vg->scene->hook_count; i++) if (vg->scene->hooks[i].select_geometry)
            vg->scene->hooks[i].select_geometry(vg->scene->hooks[i].user, cmd, info, &dispatch);
    }
    if (barrier == 2) vg_barrier(cmd);
    else if (barrier == 1) vg_compute_barrier(cmd);
}

static void vg_dispatch(scene_vg* vg, VkCommandBuffer cmd, const sg_scene_hook_info* info, uint32_t stage, uint32_t pass, uint32_t level)
{
    vg_dispatch_ex(vg, cmd, info, stage, pass, level, 1);
}

/* Adaptive occlusion. HiZ culling of the main view costs a provisional HiZ, a corrective selection and the final HiZ
   (~0.26 ms at 720p) for the work it removes. A rejected item is hidden behind the depth pre-pass anyway, so culling
   it saves only its vertex and raster work: while a measured frame rejected at most one item per
   VG_OCCLUSION_REJECT_SHARE camera draws it is off, and every VG_OCCLUSION_PROBE frames it is on again (the first
   frame builds the history, the read-back stats of the second decide). Occlusion only ever removes hidden geometry,
   so the image does not change. SGPU_VG_OCCLUSION=0 keeps it off, 1 on. */
#define VG_OCCLUSION_PROBE 32u
#define VG_OCCLUSION_REJECT_SHARE 8u
static void vg_occlusion_frame(scene_vg* vg)
{
    static int mode = -1;
    if (mode < 0) { const char* e = getenv("SGPU_VG_OCCLUSION"); mode = e && *e ? atoi(e) : 2; }
    if (mode != 2) { vg->occlusion_frame_off = mode == 0; return; }
    if (!vg->occlusion_off) {
        /* a sample from the second on-frame or later: its history was valid */
        if (vg->gpu_stats_valid && (int32_t)(vg->gpu_epoch - (vg->occlusion_on_epoch + 1u)) >= 0
            && (uint64_t)vg->gpu_stats[SG_VG_STAT_OCCLUSION_REJECTS] * VG_OCCLUSION_REJECT_SHARE <= vg->gpu_stats[SG_VG_STAT_DRAWS]) {
            vg->occlusion_off = true; vg->occlusion_off_frames = 0;
        }
    } else if (++vg->occlusion_off_frames >= VG_OCCLUSION_PROBE) {
        vg->occlusion_off = false; vg->occlusion_on_epoch = vg->epoch;
    }
    vg->occlusion_frame_off = vg->occlusion_off;
}

sg_result scene_vg_select(sg_scene* s, VkCommandBuffer cmd, const sg_scene_hook_info* info,
    const void* key, uint32_t subview, bool shadow, bool post)
{
    scene_vg* vg = s->virtual_geometry;
    if (!vg_any(vg)) return SG_OK;
    /* Dual-view selection: the main view's shadow selection also produces the camera's initial cut (one traversal,
       one set of per-level dispatches); the camera's own initial call for that render then has nothing to do. */
    static int dual_env = -1;
    if (dual_env < 0) { const char* e = getenv("SGPU_VG_DUAL"); dual_env = !(e && e[0] == '0'); }
    bool main_view = !(info->flags & SG_SCENE_RENDER_VIEW) && !subview;
    bool dual = dual_env && shadow && !post && main_view;
    if (!shadow && !post && main_view && vg->dual_pending && vg->dual_key == key) { vg->dual_pending = false; return SG_OK; }
    if (!post) vg->dual_pending = false;
    /* The main view's first selection of a frame decides its occlusion; without it nothing is rejected, so the
       corrective selection has nothing to add. */
    if (main_view && !post && vg->occlusion_epoch != vg->epoch) { vg->occlusion_epoch = vg->epoch; vg_occlusion_frame(vg); }
    bool occlusion_off = main_view && vg->occlusion_frame_off;
    if (post && occlusion_off) return SG_OK;
    sg_result r = vg_select_resources(vg);
    if (r) return r;
    if ((r = vg_view_get(vg, key, subview, info->width, info->height, cmd))) return r;
    vg_view* view = vg->active_view;
    if (main_view) vg->occlusion_view = view;
    /* emulated indirect draws (the iOS simulator) draw last frame's records: last frame's draw_info / draw_aux, copied
       before this frame's first selection rewrites them */
    if (vg->draw_info_prev.buffer && vg->prev_epoch != vg->epoch) {
        vg->prev_epoch = vg->epoch;
        VkBufferCopy ci = { 0, 0, vg->draw_info.size < vg->draw_info_prev.size ? vg->draw_info.size : vg->draw_info_prev.size };
        VkBufferCopy ca = { 0, 0, vg->draw_aux.size < vg->draw_aux_prev.size ? vg->draw_aux.size : vg->draw_aux_prev.size };
        vkCmdCopyBuffer(cmd, vg->draw_info.buffer, vg->draw_info_prev.buffer, 1, &ci);
        vkCmdCopyBuffer(cmd, vg->draw_aux.buffer, vg->draw_aux_prev.buffer, 1, &ca);
        vg_barrier(cmd);
    }
    uint32_t max_depth = 1;
    for (uint32_t i = 0; i < vg->asset_count; i++) {
        vg_asset* a = vg->assets[i];
        if (!a || !a->live) continue;
        if (!a->traversal_depth) {
            const sg_vg_node* nodes = (const sg_vg_node*)(a->directory + a->header->nodes_offset);
            uint32_t* depths = calloc(a->header->node_count, 4);
            if (!depths) return sg_fail(SG_ERROR, "virtual geometry: cannot measure BVH depth");
            a->traversal_depth = 1;
            /* Validated children always follow parents. Every level is seeded independently. */
            for (uint32_t n = 0; n < a->header->node_count; n++) {
                if (depths[n] + 1 > a->traversal_depth) a->traversal_depth = depths[n] + 1;
                for (uint32_t c = 0; c < nodes[n].child_count; c++) depths[nodes[n].first_child + c] = depths[n] + 1;
            }
            free(depths);
            sg_log(vg->scene->ctx, SG_LOG_INFO, "virtual geometry: asset %u traversal depth %u", a->slot, a->traversal_depth);
        }
        if (a->traversal_depth > max_depth) max_depth = a->traversal_depth;
    }
    vg->root = (sg_vg_gpu_root){
        .meshes = vg->meshes_gpu.address, .instances = s->instances.address, .materials = s->materials_gpu.address, .claims = s->draw_variants ? s->claims.address : 0,
        .frame = info->frame->address, .camera = s->camera_gpu.address, .group_resident = vg->residency_gpu.address, .slot_used_epoch = vg->slot_epochs.address,
        .requests = vg->requests.address, .request_bits = vg->request_bits.address, .queue0 = vg->queue[0].address, .queue1 = vg->queue[1].address,
        .counters = vg->counters.address, .rejects = vg->rejects.address, .candidates = vg->candidates.address, .fallbacks = vg->fallbacks.address,
        .draws = vg->draws.address, .draw_info = vg->draw_info.address, .draw_aux = vg->draw_aux.address, .draw_counts = vg->counts.address,
        .mesh_count = s->mesh_count, .instance_capacity = s->capacity, .group_count = vg->group_count, .slot_count = vg->pool_slots,
        .queue_capacity = vg->queue_capacity, .reject_capacity = vg->queue_capacity, .candidate_capacity = vg->queue_capacity, .draw_capacity = vg->draw_capacity,
        .request_capacity = VG_REQUEST_CAP, .variant_count = s->draw_variants, .epoch = vg->epoch,
        .flags = (dual ? (occlusion_off ? SG_VG_FINAL_CUT : SG_VG_CULL_OCCLUSION) | SG_VG_DUAL_VIEW
                       : shadow ? SG_VG_SHADOW_VIEW : occlusion_off ? SG_VG_FINAL_CUT : SG_VG_CULL_OCCLUSION) | (view->valid ? SG_VG_HISTORY_VALID : 0)
            | ((info->flags & SG_SCENE_RENDER_HIDE_EDITOR_ONLY) ? SG_VG_HIDE_EDITOR_ONLY : 0)
            | ((info->flags & SG_SCENE_RENDER_UNROLLED) ? SG_VG_UNROLLED_VIEW : 0)
            | (getenv("SGPU_VG_GRID_UNSTITCHED") && atoi(getenv("SGPU_VG_GRID_UNSTITCHED")) ? SG_VG_GRID_UNSTITCHED : 0),
        .width = shadow && !dual ? s->shadow.width : info->width, .height = shadow && !dual ? s->shadow.height : info->height, .hiz_mips = view->mips,
        .max_depth = max_depth, .error_pixels = vg->pixel_error, .occlusion_bias = 0.00001f, .near_clip = 0.001f,
        .stats = main_view && (!shadow || dual) ? vg->stats_gpu.address : 0,
        .reserved_address = s->geometry_debug ? vg->debug_header.address : 0,
        .sort_buckets = vg->sort_buckets.address, .shadow_width = s->shadow.width, .shadow_height = s->shadow.height };
    vg->root.select_programs = 1;
    /* Incremental cut: the first pass of each view kind (dual: camera and shadow; else the one it selects) seeds from
       the previous render's cut of this view and records this render's. SGPU_VG_CUT=0 traverses from the roots. */
    static int cut_env = -1;
    if (cut_env < 0) { const char* e = getenv("SGPU_VG_CUT"); cut_env = !(e && e[0] == '0'); }
    bool cut_kind[2] = { !post && (dual || !shadow), !post && shadow };
    if (cut_env && vg->procedural_count && (cut_kind[0] || cut_kind[1])) {
        uint32_t stride = (s->capacity + 1u) & ~1u, capacity = vg->queue_capacity / 4u;
        if (view->cut_stride != stride || view->cut_capacity != capacity) {
            view->cut_ready[0] = view->cut_ready[1] = false;
            view->cut_stride = stride; view->cut_capacity = capacity;
        }
        VkDeviceSize bytes = ((VkDeviceSize)SG_VG_CUT_HEADER + stride + 2u * (VkDeviceSize)capacity) * 4u;
        for (uint32_t k = 0; k < 2; k++) if (cut_kind[k]) {
            for (uint32_t i = 0; i < 2; i++) {
                bool fresh = !view->cut[k][i].buffer || view->cut[k][i].size < bytes;
                if ((r = vg_buffer(vg, &view->cut[k][i], bytes, 0, SG_MEM_GPU))) return r;
                if (fresh && i == view->cut_current[k]) view->cut_ready[k] = false;
            }
            uint32_t cur = view->cut_current[k];
            vg->root.cut_read[k] = view->cut_ready[k] ? view->cut[k][cur].address : 0;
            vg->root.cut_write[k] = view->cut[k][cur ^ 1u].address;
            view->cut_current[k] = cur ^ 1u; view->cut_ready[k] = true;
        }
        vg->root.cut_capacity = capacity; vg->root.cut_stride = stride;
        /* decisions of this selection: a hash of the previous trees' ancestors (stamped per selection, never cleared)
           and a word per seeded entry (its own decision) */
        uint32_t hash = 1;
        while (hash < 4u * capacity) hash <<= 1;
        VkDeviceSize table = ((VkDeviceSize)SG_VG_CUT_HEADER + 4u * (VkDeviceSize)hash + 2u * (VkDeviceSize)capacity) * 4u;
        bool fresh = !vg->cut_table.buffer || vg->cut_table.size < table;
        if ((r = vg_buffer(vg, &vg->cut_table, table, VK_BUFFER_USAGE_INDIRECT_BUFFER_BIT, SG_MEM_GPU))) return r;
        if (fresh) { vkCmdFillBuffer(cmd, vg->cut_table.buffer, 0, VK_WHOLE_SIZE, 0); vg->cut_stamp = 0; }
        if (++vg->cut_stamp == 0) vg->cut_stamp = 1; /* 0 marks a never-used slot */
        vg->root.cut_table = vg->cut_table.address; vg->root.cut_stamp = vg->cut_stamp; vg->root.cut_hash = hash - 1u;
        view->cut_stamp = vg->cut_stamp; view->cut_epoch = vg->epoch; view->cut_hash = hash - 1u;
    } else if (cut_env && post && view->cut_epoch == vg->epoch && view->cut_stamp == vg->cut_stamp && vg->cut_table.buffer) {
        /* the corrective pass's edge walks read (and add to) its first pass's decisions; culled/refine agree across
           passes, only occlusion differs */
        vg->root.cut_table = vg->cut_table.address; vg->root.cut_stamp = view->cut_stamp; vg->root.cut_hash = view->cut_hash;
    }
    uint32_t shade_mask = 0;
    for (uint32_t i = 0; i < s->hook_count; i++) if (s->hooks[i].select_geometry) {
        if (s->hooks[i].geometry_programs) vg->root.select_programs += s->hooks[i].geometry_programs(s->hooks[i].user);
        if (s->hooks[i].geometry_shade_mask) shade_mask |= s->hooks[i].geometry_shade_mask(s->hooks[i].user);
    }
    /* Vertex cache: one render (its shadow, provisional camera and corrective selections; one camera and frame) keeps its
       keys, so a tile any of its cuts shares is shaded once. Every other selection starts it empty. */
    bool vcache = vg->procedural_count && vg->vcache_capacity && (shade_mask & ~1u)
        && vg->pool.size >= (VkDeviceSize)vg->pool_slots * VG_SLOT_BYTES + (VkDeviceSize)vg->vcache_capacity * SG_VG_VCACHE_SLOT_WORDS * 4u;
    VkDeviceSize vcache_head = SG_VG_VCACHE_VARIANTS * 16 + 16, vcache_keys = (VkDeviceSize)vg->vcache_buckets * 8;
    if (vcache && (r = vg_buffer(vg, &vg->vcache, vcache_head + vcache_keys + (VkDeviceSize)SG_VG_VCACHE_VARIANTS * vg->vcache_capacity * 4,
                                 VK_BUFFER_USAGE_INDIRECT_BUFFER_BIT, SG_MEM_GPU))) return r;
    if (vcache) {
        bool reuse = vg->vcache_valid && vg->vcache_key == key && vg->vcache_subview == subview && vg->vcache_epoch == vg->epoch
            && (post || (!shadow && vg->vcache_after_shadow));
        if (!reuse) {
            uint32_t head[SG_VG_VCACHE_VARIANTS * 4 + 4] = { 0 };
            for (uint32_t v = 0; v < SG_VG_VCACHE_VARIANTS; v++) {
                head[v * 4 + 1] = head[v * 4 + 2] = 1;
                head[v * 4 + 3] = v && v <= s->draw_variants && ((shade_mask >> v) & 1u);
            }
            vg_update(cmd, &vg->vcache, 0, head, sizeof head);
            vkCmdFillBuffer(cmd, vg->vcache.buffer, vcache_head, (VkDeviceSize)vg->vcache_buckets * 4, 0);
        }
        vg->vcache_valid = true; vg->vcache_key = key; vg->vcache_subview = subview; vg->vcache_epoch = vg->epoch;
        uint64_t slots = vg->pool.address + (uint64_t)vg->pool_slots * VG_SLOT_BYTES;
        vg->root.vcache = vg->vcache.address; vg->root.vcache_keys = vg->vcache.address + vcache_head;
        vg->root.vcache_lists = vg->vcache.address + vcache_head + vcache_keys; vg->root.vcache_pool = slots;
        vg->root.vcache_base = (uint32_t)((uint64_t)vg->pool_slots * VG_SLOT_BYTES / 4u);
        vg->root.vcache_capacity = vg->vcache_capacity; vg->root.vcache_buckets = vg->vcache_buckets;
    }
    if (!vcache) vg->vcache_valid = false;
    vg->vcache_after_shadow = vcache && !post && shadow;
    if (s->geometry_debug) {
        uint64_t addresses[] = { vg->debug_info.address, vg->debug_records.address };
        vg_update(cmd, &vg->debug_header, 0, addresses, sizeof addresses);
    }
    vg_update(cmd, &vg->root_gpu, 0, &vg->root, sizeof vg->root);
    VkBufferCopy matrix = { 0, offsetof(sg_vg_gpu_root, previous_view_proj), 64 };
    vkCmdCopyBuffer(cmd, view->matrix.buffer, vg->root_gpu.buffer, 1, &matrix);
    vg_barrier(cmd);
    uint32_t pass = post ? 1 : 0;
    uint32_t profile = sg_game_profile_begin(s->profile_game, cmd, dual ? "scene.vg.select.dual" : shadow ? "scene.vg.select.shadow" : post ? "scene.vg.select.correct" : "scene.vg.select.initial");
    if (!post) { vg_dispatch(vg, cmd, info, SG_VG_SELECT_RESET, pass, 0); vg_dispatch(vg, cmd, info, SG_VG_SELECT_SEED, pass, 0); }
    else vg_dispatch(vg, cmd, info, SG_VG_SELECT_POST_SEED, pass, 0);
    /* Nested scopes (SGPU_GPU_PROFILE) split selection into traversal, tile edges and count/emit. */
    uint32_t part = sg_game_profile_begin(s->profile_game, cmd, "scene.vg.part.traverse");
    /* One SETUP opens level 0; each later level's arguments come from the previous level's last workgroup. */
    vg_dispatch(vg, cmd, info, SG_VG_SELECT_SETUP, pass, 0);
    /* Level max_depth (the overflow sentinel) is folded into the last real level's final workgroup. */
    static int level_profile = -1;
    if (level_profile < 0) { const char* e = getenv("SGPU_VG_LEVEL_PROFILE"); level_profile = e && e[0] == '1'; }
    for (uint32_t level = 0; level < max_depth; level++) {
        uint32_t lp = level_profile ? sg_game_profile_begin(s->profile_game, cmd, "scene.vg.lvl.%s%u", dual ? "d" : post ? "c" : "s", level) : 0;
        vg_dispatch(vg, cmd, info, SG_VG_SELECT_TRAVERSE, pass, level);
        if (level_profile) sg_game_profile_end(s->profile_game, cmd, lp);
        /* round 0 decided every tile of the previous trees: resolve the seeds' cut before round 1 */
        if (level == 0 && (vg->root.cut_read[0] || vg->root.cut_read[1])) {
            lp = level_profile ? sg_game_profile_begin(s->profile_game, cmd, "scene.vg.lvl.%sr", dual ? "d" : "s") : 0;
            vg_dispatch(vg, cmd, info, SG_VG_SELECT_CUT_RESOLVE, pass, 0);
            if (level_profile) sg_game_profile_end(s->profile_game, cmd, lp);
        }
    }
    sg_game_profile_end(s->profile_game, cmd, part);
    part = sg_game_profile_begin(s->profile_game, cmd, "scene.vg.part.edges");
    /* CLEAR_COUNTS also writes TILE_EDGES and COUNT arguments; COMMIT scans the sort buckets and writes EMIT and
       FALLBACK arguments. Exactly one of FALLBACK (overflow) and EMIT acts, so they share one barrier. */
    vg_dispatch(vg, cmd, info, SG_VG_SELECT_CLEAR_COUNTS, pass, 0);
    if (vg->procedural_count) vg_dispatch(vg, cmd, info, SG_VG_SELECT_TILE_EDGES, pass, 0);
    sg_game_profile_end(s->profile_game, cmd, part);
    part = sg_game_profile_begin(s->profile_game, cmd, "scene.vg.part.emit");
    vg_dispatch(vg, cmd, info, SG_VG_SELECT_COUNT, pass, 0);
    vg_dispatch(vg, cmd, info, SG_VG_SELECT_COMMIT, pass, 0);
    sg_game_profile_end(s->profile_game, cmd, part);
    if (vcache) {
        /* The tiles COUNT queued: every component variant's vertex hook, once per cached vertex. Independent of
           FALLBACK and EMIT (EMIT reads only the headers COUNT wrote); EMIT's full barrier publishes both to the draws. */
        part = sg_game_profile_begin(s->profile_game, cmd, "scene.vg.part.shade");
        vg_view* view = vg->active_view;
        sg_scene_geometry_dispatch dispatch = { .root = vg->root_gpu.address, .stage = SG_VG_SELECT_SHADE, .pass = pass,
            .indirect = &vg->vcache, .indirect_offset = 0,
            .previous_hiz = &view->hiz[view->previous], .current_hiz = &view->hiz[view->previous ^ 1], .sampler = s->samp_nearest,
            .vcache_lists = vg->root.vcache_lists, .vcache_pool = vg->root.vcache_pool, .vcache_capacity = vg->vcache_capacity };
        for (uint32_t i = 0; i < s->hook_count; i++) if (s->hooks[i].select_geometry && s->hooks[i].geometry_shade_mask)
            s->hooks[i].select_geometry(s->hooks[i].user, cmd, info, &dispatch);
        sg_game_profile_end(s->profile_game, cmd, part);
    }
    part = sg_game_profile_begin(s->profile_game, cmd, "scene.vg.part.emit");
    vg_dispatch_ex(vg, cmd, info, SG_VG_SELECT_FALLBACK, pass, 0, 0);
    vg_dispatch_ex(vg, cmd, info, SG_VG_SELECT_EMIT, pass, 0, 2);
    vg_dispatch_ex(vg, cmd, info, SG_VG_SELECT_GATE, pass, 0, 2);
    sg_game_profile_end(s->profile_game, cmd, part);
    sg_game_profile_end(s->profile_game, cmd, profile);
    if (dual) { vg->dual_pending = true; vg->dual_key = key; }
    return SG_OK;
}

sg_buffer* scene_vg_unseed_args(sg_scene* s, VkDeviceSize* offset)
{
    scene_vg* vg = s->virtual_geometry;
    if (!vg || !vg->counters.buffer) return NULL;
    *offset = offsetof(sg_vg_gpu_counters, unseed);
    return &vg->counters;
}

sg_buffer* scene_vg_overflow_word(sg_scene* s, VkDeviceSize* offset)
{
    scene_vg* vg = s->virtual_geometry;
    if (!vg || !vg->counters.buffer || !sg_conditional_rendering_supported(s->ctx)) return NULL;
    *offset = offsetof(sg_vg_gpu_counters, overflow);
    return &vg->counters;
}

bool scene_vg_corrective(sg_scene* s)
{
    scene_vg* vg = s->virtual_geometry;
    return vg && vg_any(vg) && !vg->occlusion_frame_off;
}

sg_image* scene_vg_scratch(sg_scene* s)
{
    scene_vg* vg = s->virtual_geometry;
    return vg && vg->active_view ? &vg->active_view->depth : NULL;
}

void scene_vg_hiz(sg_scene* s, VkCommandBuffer cmd, sg_image* depth, sg_buffer* frame, bool final)
{
    scene_vg* vg = s->virtual_geometry;
    if (!vg || !vg->active_view || !vg->hiz_pipe.pipeline) return;
    vg_view* view = vg->active_view;
    /* Occlusion is off for this view this frame (vg_occlusion_frame): no HiZ, and the next frame has no history. */
    if (vg->occlusion_frame_off && (const void*)view == vg->occlusion_view) { if (final) view->valid = false; return; }
    uint32_t current = view->previous ^ 1;
    sg_image* image = &view->hiz[current];
    sg_cmd_image_barrier(cmd, depth, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
    sg_cmd_image_barrier(cmd, image, VK_IMAGE_LAYOUT_GENERAL);
    for (uint32_t mip = 0; mip < view->mips; mip++) {
        sg_image target = *image; target.view = view->mip_views[current][mip];
        sg_bind binds[] = { { .binding = 0, .image = mip ? image : depth, .sampler = s->samp_nearest }, { .binding = 1, .image = &target } };
        uint32_t push[2] = { mip ? mip - 1 : 0, mip ? 0 : 1 };
        uint32_t w = view->width >> mip, h = view->height >> mip;
        sg_cmd_dispatch(cmd, &vg->hiz_pipe, binds, 2, push, sizeof push, ((w ? w : 1) + 7) / 8, ((h ? h : 1) + 7) / 8, 1);
        vg_barrier(cmd);
    }
    if (final) {
        VkBufferCopy matrix = { offsetof(scene_frame, view_proj), 0, 64 };
        vkCmdCopyBuffer(cmd, frame->buffer, view->matrix.buffer, 1, &matrix);
        view->valid = true; view->previous = current;
        vg_barrier(cmd);
    }
}

bool sg_scene_get_virtual_draw_data(sg_scene* s, sg_scene_draw_data* out)
{
    scene_vg* vg = s ? s->virtual_geometry : NULL;
    if (!vg || !vg->draws.buffer || !vg_any(vg)) return false;
    sg_scene_get_draw_data(s, out);
    out->vertices = vg->pool.address; out->indices = vg->pool.buffer;
    out->draws = vg->draws.buffer; out->counts = vg->counts.buffer; out->draw_cap = vg->draw_capacity;
    out->counts_gated_offset = (VkDeviceSize)vg->draw_lists * 4;
    out->draw_info = vg->draw_info_prev.buffer ? vg->draw_info_prev.address : vg->draw_info.address;
    out->draw_aux = vg->draw_aux_prev.buffer ? vg->draw_aux_prev.address : vg->draw_aux.address;
    out->source_ids = vg->pool.address + (uint64_t)vg->pool_slots * SG_VG_PAGE_BYTES;
    if (s->geometry_debug && vg->debug_header.buffer) {
        out->debug_draw_info = vg->debug_info.address;
        out->debug_records = &vg->debug_records;
        out->debug_mode = s->geometry_debug;
        out->debug_variant_mask = vg->gpu_stats_valid && (int32_t)(vg->gpu_epoch - vg->debug_min_epoch) >= 0
            ? vg->gpu_stats[SG_VG_STAT_ACTIVE_VARIANT_MASK] : 0;
    }
    return true;
}

void scene_vg_bindings(sg_scene* s, sg_bind* bindings, uint32_t count)
{
    scene_vg* vg = s->virtual_geometry;
    if (!vg) return;
    for (uint32_t i = 0; i < count; i++) switch (bindings[i].binding) {
        case 5: bindings[i].buffer = &vg->pool; bindings[i].range = (VkDeviceSize)vg->pool_slots * SG_VG_PAGE_BYTES; break;
        case 9: bindings[i].buffer = &vg->draws; bindings[i].range = 0; break;
        case 10: bindings[i].buffer = &vg->counts; bindings[i].range = 0; break;
        /* Native pipelines only consume lists 0..3. Hook lists use BDA and do not need a
           descriptor spanning every variant (which may exceed maxStorageBufferRange). */
        case 18: bindings[i].buffer = vg->draw_info_prev.buffer ? &vg->draw_info_prev : &vg->draw_info;
                 bindings[i].range = (VkDeviceSize)4 * vg->draw_capacity * 8; break;
    }
}

uint32_t scene_vg_debug_bindings(sg_scene* s, sg_bind* bindings, uint32_t count)
{
    scene_vg* vg = s->virtual_geometry;
    if (!vg || !vg->debug_header.buffer) return count;
    uint32_t record_binding = count;
    for (uint32_t i = 0; i < count; i++) {
        if (bindings[i].binding == 18) {
            bindings[i].buffer = &vg->debug_info;
            bindings[i].range = (VkDeviceSize)4 * vg->draw_capacity * 8;
        }
        if (bindings[i].binding == 27) record_binding = i;
    }
    bindings[record_binding] = (sg_bind){ .binding = 27, .buffer = &vg->debug_records,
        .range = (VkDeviceSize)4 * vg->draw_capacity * 16 };
    return record_binding == count ? count + 1 : count;
}
