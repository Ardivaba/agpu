/* scene.c — scene lifetime, JSON load/update/serialize, CPU mirror and GPU uploads. */
#include "scene_internal.h"

#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>

/* ------------------------------------------------------------------ math */

bool m4_invert(const float* m, float* out)
{
    float inv[16];
    inv[0] = m[5] * m[10] * m[15] - m[5] * m[11] * m[14] - m[9] * m[6] * m[15] + m[9] * m[7] * m[14] + m[13] * m[6] * m[11] - m[13] * m[7] * m[10];
    inv[4] = -m[4] * m[10] * m[15] + m[4] * m[11] * m[14] + m[8] * m[6] * m[15] - m[8] * m[7] * m[14] - m[12] * m[6] * m[11] + m[12] * m[7] * m[10];
    inv[8] = m[4] * m[9] * m[15] - m[4] * m[11] * m[13] - m[8] * m[5] * m[15] + m[8] * m[7] * m[13] + m[12] * m[5] * m[11] - m[12] * m[7] * m[9];
    inv[12] = -m[4] * m[9] * m[14] + m[4] * m[10] * m[13] + m[8] * m[5] * m[14] - m[8] * m[6] * m[13] - m[12] * m[5] * m[10] + m[12] * m[6] * m[9];
    inv[1] = -m[1] * m[10] * m[15] + m[1] * m[11] * m[14] + m[9] * m[2] * m[15] - m[9] * m[3] * m[14] - m[13] * m[2] * m[11] + m[13] * m[3] * m[10];
    inv[5] = m[0] * m[10] * m[15] - m[0] * m[11] * m[14] - m[8] * m[2] * m[15] + m[8] * m[3] * m[14] + m[12] * m[2] * m[11] - m[12] * m[3] * m[10];
    inv[9] = -m[0] * m[9] * m[15] + m[0] * m[11] * m[13] + m[8] * m[1] * m[15] - m[8] * m[3] * m[13] - m[12] * m[1] * m[11] + m[12] * m[3] * m[9];
    inv[13] = m[0] * m[9] * m[14] - m[0] * m[10] * m[13] - m[8] * m[1] * m[14] + m[8] * m[2] * m[13] + m[12] * m[1] * m[10] - m[12] * m[2] * m[9];
    inv[2] = m[1] * m[6] * m[15] - m[1] * m[7] * m[14] - m[5] * m[2] * m[15] + m[5] * m[3] * m[14] + m[13] * m[2] * m[7] - m[13] * m[3] * m[6];
    inv[6] = -m[0] * m[6] * m[15] + m[0] * m[7] * m[14] + m[4] * m[2] * m[15] - m[4] * m[3] * m[14] - m[12] * m[2] * m[7] + m[12] * m[3] * m[6];
    inv[10] = m[0] * m[5] * m[15] - m[0] * m[7] * m[13] - m[4] * m[1] * m[15] + m[4] * m[3] * m[13] + m[12] * m[1] * m[7] - m[12] * m[3] * m[5];
    inv[14] = -m[0] * m[5] * m[14] + m[0] * m[6] * m[13] + m[4] * m[1] * m[14] - m[4] * m[2] * m[13] - m[12] * m[1] * m[6] + m[12] * m[2] * m[5];
    inv[3] = -m[1] * m[6] * m[11] + m[1] * m[7] * m[10] + m[5] * m[2] * m[11] - m[5] * m[3] * m[10] - m[9] * m[2] * m[7] + m[9] * m[3] * m[6];
    inv[7] = m[0] * m[6] * m[11] - m[0] * m[7] * m[10] - m[4] * m[2] * m[11] + m[4] * m[3] * m[10] + m[8] * m[2] * m[7] - m[8] * m[3] * m[6];
    inv[11] = -m[0] * m[5] * m[11] + m[0] * m[7] * m[9] + m[4] * m[1] * m[11] - m[4] * m[3] * m[9] - m[8] * m[1] * m[7] + m[8] * m[3] * m[5];
    inv[15] = m[0] * m[5] * m[10] - m[0] * m[6] * m[9] - m[4] * m[1] * m[10] + m[4] * m[2] * m[9] + m[8] * m[1] * m[6] - m[8] * m[2] * m[5];
    float det = m[0] * inv[0] + m[1] * inv[4] + m[2] * inv[8] + m[3] * inv[12];
    if (fabsf(det) < 1e-30f) { m4_identity(out); return false; }
    det = 1.0f / det;
    for (int i = 0; i < 16; i++) out[i] = inv[i] * det;
    return true;
}

void m4_look_at(float* m, const float* eye, const float* target, const float* up)
{
    float f[3], s[3], u[3];
    v3_sub(target, eye, f);
    v3_norm(f);
    v3_cross(f, up, s);
    if (v3_len(s) < 1e-6f) { float alt[3] = { 0, 0, 1 }; if (fabsf(f[2]) > 0.9f) { alt[1] = 1; alt[2] = 0; } v3_cross(f, alt, s); }
    v3_norm(s);
    v3_cross(s, f, u);
    m4_identity(m);
    m[0] = s[0]; m[4] = s[1]; m[8] = s[2];
    m[1] = u[0]; m[5] = u[1]; m[9] = u[2];
    m[2] = -f[0]; m[6] = -f[1]; m[10] = -f[2];
    m[12] = -v3_dot(s, eye); m[13] = -v3_dot(u, eye); m[14] = v3_dot(f, eye);
}

void m4_perspective_rz(float* m, float fovy, float aspect, float n, float f)
{
    float t = 1.0f / tanf(fovy * 0.5f);
    memset(m, 0, 64);
    m[0] = t / aspect;
    m[5] = t;
    m[11] = -1.0f;
    if (f <= 0.0f || !isfinite(f)) { m[10] = 0.0f; m[14] = n; }        /* infinite reverse-Z */
    else { m[10] = n / (f - n); m[14] = f * n / (f - n); }
}

void m4_ortho_rz(float* m, float l, float r, float b, float t, float n, float f)
{
    memset(m, 0, 64);
    m[0] = 2.0f / (r - l);
    m[5] = 2.0f / (t - b);
    m[10] = 1.0f / (f - n);
    m[12] = -(r + l) / (r - l);
    m[13] = -(t + b) / (t - b);
    m[14] = f / (f - n);
    m[15] = 1.0f;
}

void quat_to_m3(const float* q, float* m)
{
    float x = q[0], y = q[1], z = q[2], w = q[3];
    m[0] = 1 - 2 * (y * y + z * z); m[1] = 2 * (x * y + z * w);     m[2] = 2 * (x * z - y * w);
    m[3] = 2 * (x * y - z * w);     m[4] = 1 - 2 * (x * x + z * z); m[5] = 2 * (y * z + x * w);
    m[6] = 2 * (x * z + y * w);     m[7] = 2 * (y * z - x * w);     m[8] = 1 - 2 * (x * x + y * y);
}

void m4_from_trs(float* m, const float* p, const float* q, const float* s)
{
    float r[9];
    quat_to_m3(q, r);
    m4_identity(m);
    for (int c = 0; c < 3; c++)
        for (int k = 0; k < 3; k++) m[c * 4 + k] = r[c * 3 + k] * s[c];
    m[12] = p[0]; m[13] = p[1]; m[14] = p[2];
}

void m3_to_quat(const float* m, float* q)
{
    /* m[col*3+row] */
    float t = m[0] + m[4] + m[8];
    if (t > 0) { float s = sqrtf(t + 1.0f) * 2; q[0] = (m[5] - m[7]) / s; q[1] = (m[6] - m[2]) / s; q[2] = (m[1] - m[3]) / s; q[3] = 0.25f * s; }
    else if (m[0] > m[4] && m[0] > m[8]) { float s = sqrtf(1 + m[0] - m[4] - m[8]) * 2; q[0] = 0.25f * s; q[1] = (m[3] + m[1]) / s; q[2] = (m[6] + m[2]) / s; q[3] = (m[5] - m[7]) / s; }
    else if (m[4] > m[8]) { float s = sqrtf(1 + m[4] - m[0] - m[8]) * 2; q[0] = (m[3] + m[1]) / s; q[1] = 0.25f * s; q[2] = (m[7] + m[5]) / s; q[3] = (m[6] - m[2]) / s; }
    else { float s = sqrtf(1 + m[8] - m[0] - m[4]) * 2; q[0] = (m[6] + m[2]) / s; q[1] = (m[7] + m[5]) / s; q[2] = 0.25f * s; q[3] = (m[1] - m[3]) / s; }
    float l = sqrtf(q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]);
    for (int i = 0; i < 4; i++) q[i] /= l;
}

uint32_t pack_unorm4(const float* c)
{
    uint32_t r = 0;
    for (int i = 0; i < 4; i++) {
        float v = c[i] < 0 ? 0 : c[i] > 1 ? 1 : c[i];
        r |= (uint32_t)(v * 255.0f + 0.5f) << (8 * i);
    }
    return r;
}

static float srgb1(float c) { return c <= 0.04045f ? c / 12.92f : powf((c + 0.055f) / 1.055f, 2.4f); }
void srgb_to_linear3(const float* in, float* out) { for (int i = 0; i < 3; i++) out[i] = srgb1(in[i]); }

/* ------------------------------------------------------------------ diagnostics */

void scene_diag(sg_scene* s, const char* fmt, ...)
{
    char buf[1024];
    va_list ap;
    va_start(ap, fmt);
    int n = vsnprintf(buf, sizeof buf - 2, fmt, ap);
    va_end(ap);
    if (n < 0) return;
    if (n > (int)sizeof buf - 2) n = (int)sizeof buf - 2;
    buf[n++] = '\n';
    buf[n] = 0;
    if (s->diag_len + (size_t)n + 1 > s->diag_cap) {
        size_t cap = s->diag_cap ? s->diag_cap * 2 : 1024;
        while (cap < s->diag_len + (size_t)n + 1) cap *= 2;
        char* p = realloc(s->diagnostics, cap);
        if (!p) return;
        s->diagnostics = p;
        s->diag_cap = cap;
    }
    memcpy(s->diagnostics + s->diag_len, buf, (size_t)n + 1);
    s->diag_len += (size_t)n;
    sg_log(s->ctx, SG_LOG_WARN, "scene: %.*s", n - 1, buf);
}

uint32_t sg_scene_generation(sg_scene* s) { return s ? s->load_gen + s->comp_gen + s->clone_gen : 0; }
/* the same without run-time clones: a change here means the document itself changed */
uint32_t sg_scene_document_generation(sg_scene* s) { return s ? s->load_gen + s->comp_gen : 0; }
const void* sg_scene_root_json(sg_scene* s) { return s ? (const void*)s->doc : NULL; }
const char* sg_scene_diagnostics(sg_scene* s) { return s && s->diagnostics ? s->diagnostics : ""; }

/* ------------------------------------------------------------------ JSON helpers */

static double jnum(const cJSON* o, const char* key, double def)
{
    const cJSON* v = cJSON_GetObjectItemCaseSensitive(o, key);
    return cJSON_IsNumber(v) ? v->valuedouble : (cJSON_IsBool(v) ? (cJSON_IsTrue(v) ? 1.0 : 0.0) : def);
}
static bool jbool(const cJSON* o, const char* key, bool def)
{
    const cJSON* v = cJSON_GetObjectItemCaseSensitive(o, key);
    if (cJSON_IsBool(v)) return cJSON_IsTrue(v);
    if (cJSON_IsNumber(v)) return v->valuedouble != 0.0;
    return def;
}
static const char* jstr(const cJSON* o, const char* key)
{
    const cJSON* v = cJSON_GetObjectItemCaseSensitive(o, key);
    return cJSON_IsString(v) ? v->valuestring : NULL;
}
/* Reads up to n numbers of an array (or a single number broadcast). Returns count read. */
static int jvec(const cJSON* o, const char* key, float* out, int n)
{
    const cJSON* v = cJSON_GetObjectItemCaseSensitive(o, key);
    if (cJSON_IsNumber(v)) { for (int i = 0; i < n; i++) out[i] = (float)v->valuedouble; return n; }
    if (!cJSON_IsArray(v)) return 0;
    int i = 0;
    const cJSON* e;
    cJSON_ArrayForEach(e, v) {
        if (i >= n) break;
        if (cJSON_IsNumber(e)) out[i] = (float)e->valuedouble;
        i++;
    }
    return i;
}
static int hexval(char c) { return c >= '0' && c <= '9' ? c - '0' : c >= 'a' && c <= 'f' ? c - 'a' + 10 : c >= 'A' && c <= 'F' ? c - 'A' + 10 : -1; }
/* Color: [r,g,b(,a)] LINEAR floats, or "#rrggbb(aa)" sRGB hex (converted). Output linear rgb + alpha. False if absent. */
static bool jcolor(const cJSON* o, const char* key, float* rgb, float* alpha)
{
    const cJSON* v = cJSON_GetObjectItemCaseSensitive(o, key);
    float c[4] = { 1, 1, 1, 1 };
    if (cJSON_IsString(v)) {
        const char* p = v->valuestring;
        if (*p == '#') p++;
        size_t len = strlen(p);
        if (len != 6 && len != 8) return false;
        for (size_t i = 0; i < len / 2; i++) {
            int hi = hexval(p[i * 2]), lo = hexval(p[i * 2 + 1]);
            if (hi < 0 || lo < 0) return false;
            c[i] = (float)(hi * 16 + lo) / 255.0f;
        }
        srgb_to_linear3(c, c);
    } else if (cJSON_IsArray(v)) {
        int n = jvec(o, key, c, 4);
        if (n < 3) return false;
    } else {
        return false;
    }
    memcpy(rgb, c, 12);
    if (alpha) *alpha = c[3];
    return true;
}
static cJSON* jobj(const cJSON* o, const char* key)
{
    cJSON* v = cJSON_GetObjectItemCaseSensitive(o, key);
    return cJSON_IsObject(v) ? v : NULL;
}

static void copy_name(char* dst, const char* src)
{
    snprintf(dst, SCENE_NAME_MAX, "%s", src ? src : "");
}


void quat_mul(const float* a, const float* b, float* o)
{
    float r[4] = {
        a[3] * b[0] + b[3] * a[0] + a[1] * b[2] - a[2] * b[1],
        a[3] * b[1] + b[3] * a[1] + a[2] * b[0] - a[0] * b[2],
        a[3] * b[2] + b[3] * a[2] + a[0] * b[1] - a[1] * b[0],
        a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
    };
    memcpy(o, r, 16);
}

/* ------------------------------------------------------------------ deferred destruction */

static void garbage_push(sg_scene* s, scene_garbage g)
{
    if (s->garbage_count == s->garbage_cap) {
        uint32_t cap = s->garbage_cap ? s->garbage_cap * 2 : 16;
        scene_garbage* p = realloc(s->garbage, cap * sizeof *p);
        if (!p) {
            vkDeviceWaitIdle(s->ctx->device);
            if (g.as) vkDestroyAccelerationStructureKHR(s->ctx->device, g.as, NULL);
            if (g.set && s->view_pool) vkFreeDescriptorSets(s->ctx->device, s->view_pool, 1, &g.set);
            sg_buffer_destroy(s->ctx, &g.buf); sg_image_destroy(s->ctx, &g.img); if (g.view) vkDestroyImageView(s->ctx->device, g.view, NULL);
            return;
        }
        s->garbage = p;
        s->garbage_cap = cap;
    }
    s->garbage[s->garbage_count++] = g;
}

void scene_retire_buffer(sg_scene* s, sg_buffer* b)
{
    if (!b->buffer) return;
    garbage_push(s, (scene_garbage){ .buf = *b });
    memset(b, 0, sizeof *b);
}

void scene_retire_image(sg_scene* s, sg_image* img)
{
    if (!img->image) return;
    garbage_push(s, (scene_garbage){ .img = *img });
    memset(img, 0, sizeof *img);
}

void scene_retire_view(sg_scene* s, VkImageView view)
{
    if (view) garbage_push(s, (scene_garbage){ .view = view });
}

void scene_retire_as(sg_scene* s, VkAccelerationStructureKHR as)
{
    if (as) garbage_push(s, (scene_garbage){ .as = as });
}

void scene_retire_set(sg_scene* s, VkDescriptorSet set)
{
    if (set) garbage_push(s, (scene_garbage){ .set = set });
}

/* Two phases: the first collect after a retire (by then every command buffer that could reference the object has been
   submitted: renders end with a submit) arms it with the latest timeline value; once that value is reached it dies. */
void scene_collect_garbage(sg_scene* s, bool force)
{
    if (!s->garbage_count) return;
    if (force) vkDeviceWaitIdle(s->ctx->device);
    uint64_t last = sg_timeline_last_submitted(s->ctx);
    uint32_t n = 0;
    for (uint32_t i = 0; i < s->garbage_count; i++) {
        scene_garbage* g = &s->garbage[i];
        /* three steps, as in the components module's collect: the first collect after a retire can still be inside the
           recording of a frame that references the object, so it is stamped one collect later */
        if (!force && !g->armed) { g->armed = true; g->value = 0; s->garbage[n++] = *g; continue; }
        if (!force && !g->value) { g->value = last ? last : 1; s->garbage[n++] = *g; continue; }
        if (force || sg_timeline_reached(s->ctx, g->value)) {
            if (g->view) vkDestroyImageView(s->ctx->device, g->view, NULL);
            if (g->as) vkDestroyAccelerationStructureKHR(s->ctx->device, g->as, NULL);
            if (g->set && s->view_pool) vkFreeDescriptorSets(s->ctx->device, s->view_pool, 1, &g->set);
            sg_buffer_destroy(s->ctx, &g->buf);
            sg_image_destroy(s->ctx, &g->img);
        } else {
            s->garbage[n++] = *g;
        }
    }
    s->garbage_count = n;
}

/* ------------------------------------------------------------------ immediate uploads */

typedef struct upload_region { sg_buffer* dst; VkDeviceSize dst_offset, src_offset, bytes; } upload_region;

/* One staging buffer + one submit for several copies; waits for prior GPU work touching the targets. */
static sg_result upload_batch(sg_scene* s, const void* const* data, const upload_region* regions, uint32_t count)
{
    VkDeviceSize total = 0;
    for (uint32_t i = 0; i < count; i++) total += (regions[i].bytes + 15) & ~(VkDeviceSize)15;
    if (!total) return SG_OK;
    sg_buffer staging;
    sg_result r = sg_buffer_create(s->ctx, total, 0, SG_MEM_UPLOAD, &staging);
    if (r) return r;
    VkDeviceSize off = 0;
    VkCommandBuffer cmd;
    r = sg_immediate_begin(s->ctx, &cmd);
    if (r) { sg_buffer_destroy(s->ctx, &staging); return r; }
    VkMemoryBarrier2 mb = {
        .sType = VK_STRUCTURE_TYPE_MEMORY_BARRIER_2,
        .srcStageMask = VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT, .srcAccessMask = VK_ACCESS_2_MEMORY_WRITE_BIT,
        .dstStageMask = VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT, .dstAccessMask = VK_ACCESS_2_MEMORY_READ_BIT | VK_ACCESS_2_MEMORY_WRITE_BIT,
    };
    VkDependencyInfo di = { .sType = VK_STRUCTURE_TYPE_DEPENDENCY_INFO, .memoryBarrierCount = 1, .pMemoryBarriers = &mb };
    vkCmdPipelineBarrier2(cmd, &di);
    for (uint32_t i = 0; i < count; i++) {
        if (!regions[i].bytes) continue;
        memcpy((uint8_t*)staging.mapped + off, (const uint8_t*)data[i] + regions[i].src_offset, regions[i].bytes);
        VkBufferCopy c = { off, regions[i].dst_offset, regions[i].bytes };
        vkCmdCopyBuffer(cmd, staging.buffer, regions[i].dst->buffer, 1, &c);
        off += (regions[i].bytes + 15) & ~(VkDeviceSize)15;
    }
    vkCmdPipelineBarrier2(cmd, &di);
    r = sg_immediate_end(s->ctx, cmd);
    sg_buffer_destroy(s->ctx, &staging);
    return r;
}

/* ------------------------------------------------------------------ registries */

static bool grow(void** arr, uint32_t* cap, uint32_t need, size_t elem)
{
    if (need <= *cap) return true;
    uint32_t c = *cap ? *cap : 16;
    while (c < need) c *= 2;
    void* p = realloc(*arr, (size_t)c * elem);
    if (!p) return false;
    memset((uint8_t*)p + (size_t)*cap * elem, 0, (size_t)(c - *cap) * elem);
    *arr = p;
    *cap = c;
    return true;
}

static int32_t mesh_find(sg_scene* s, const char* key)
{
    for (uint32_t i = 0; i < s->mesh_count; i++) if (s->meshes[i].alive && strcmp(s->meshes[i].key, key) == 0) return (int32_t)i;
    return -1;
}

int32_t sg_scene_mesh_find(sg_scene* s, const char* name) { return s ? mesh_find(s, name) : -1; }

int32_t scene_mesh_add(sg_scene* s, const char* key, bool from_json)
{
    int32_t id = mesh_find(s, key);
    if (id < 0) {
        for (uint32_t i = 0; i < s->mesh_count; i++) if (!s->meshes[i].alive) { id = (int32_t)i; break; }
        if (id < 0) {
            if (!grow((void**)&s->meshes, &s->mesh_cap, s->mesh_count + 1, sizeof *s->meshes)) return -1;
            id = (int32_t)s->mesh_count++;
        }
        scene_mesh* m = &s->meshes[id];
        memset(m, 0, sizeof *m);
        m->skeleton = UINT32_MAX;
        snprintf(m->key, sizeof m->key, "%s", key);
    } else {
        scene_vg_detach(s, (uint32_t)id);
        scene_mesh_free_data(&s->meshes[id]);   /* keeps the GPU allocation for in-place reuse */
    }
    scene_mesh* m = &s->meshes[id];
    m->alive = true;
    m->from_json = from_json;
    m->gen = s->load_gen;
    m->uploaded = false;
    s->tables_dirty = true;
    s->draw_cap_dirty = true;
    return id;
}

void scene_mesh_release(sg_scene* s, uint32_t id)
{
    if (id >= s->mesh_count || !s->meshes[id].alive) return;
    scene_mesh* m = &s->meshes[id];
    scene_vg_detach(s, id);
    scene_mesh_free_data(m);
    s->geo_waste += m->vtx_alloc + m->idx_alloc;
    memset(m, 0, sizeof *m);
    m->skeleton = UINT32_MAX;
    for (uint32_t i = 0; i < s->entity_count; i++) {
        scene_entity_rec* e = &s->entities[i];
        if (e->pub.mesh == id) { e->pub.mesh = UINT32_MAX; scene_entity_write(s, e); }
    }
    s->tables_dirty = true;
    s->draw_cap_dirty = true;
}

int32_t scene_material_find(sg_scene* s, const char* key)
{
    for (uint32_t i = 0; i < s->material_count; i++) if (s->materials[i].alive && strcmp(s->materials[i].key, key) == 0) return (int32_t)i;
    return -1;
}

int32_t scene_material_add(sg_scene* s, const char* key, bool from_json)
{
    int32_t id = scene_material_find(s, key);
    if (id < 0) {
        for (uint32_t i = 1; i < s->material_count; i++) if (!s->materials[i].alive) { id = (int32_t)i; break; }
        if (id < 0) {
            if (!grow((void**)&s->materials, &s->material_cap, s->material_count + 1, sizeof *s->materials)) return -1;
            id = (int32_t)s->material_count++;
        }
        memset(&s->materials[id], 0, sizeof s->materials[id]);
        snprintf(s->materials[id].key, sizeof s->materials[id].key, "%s", key);
        gpu_material* g = &s->materials[id].gpu;
        g->normal_texture = g->orm_texture = g->emissive_texture = -1;
        g->color[0] = g->color[1] = g->color[2] = 0.75f; g->color[3] = 1.0f;
        g->roughness = 0.7f;
        g->texture = -1;
    }
    s->materials[id].alive = true;
    s->materials[id].from_json = from_json;
    s->materials[id].gen = s->load_gen;
    s->materials_dirty = true;
    return id;
}

void scene_material_release(sg_scene* s, uint32_t id)
{
    if (id == 0 || id >= s->material_count || !s->materials[id].alive) return;   /* 0 = "default" stays */
    memset(&s->materials[id], 0, sizeof s->materials[id]);
    s->materials[id].gpu.texture = -1; s->materials[id].gpu.normal_texture = -1; s->materials[id].gpu.orm_texture = -1; s->materials[id].gpu.emissive_texture = -1;
    for (uint32_t i = 0; i < s->mesh_count; i++)
        for (uint32_t k = 0; k < s->meshes[i].submesh_count; k++)
            if (s->meshes[i].submeshes[k].material == id) { s->meshes[i].submeshes[k].material = UINT32_MAX; s->tables_dirty = true; }
    for (uint32_t i = 0; i < s->entity_count; i++) {
        scene_entity_rec* e = &s->entities[i];
        if (e->pub.material == id) { e->pub.material = UINT32_MAX; scene_entity_write(s, e); }
    }
    s->materials_dirty = true;
}

int32_t scene_texture_find(sg_scene* s, int kind, const char* key)
{
    scene_tex_set* set = &s->tex[kind];
    for (uint32_t i = 0; i < set->count; i++) if (set->items[i].alive && strcmp(set->items[i].key, key) == 0) return (int32_t)i;
    return -1;
}

VkFormat scene_texture_format(int kind)
{
    return kind == SCENE_TEX_NORMAL ? VK_FORMAT_BC5_UNORM_BLOCK : kind == SCENE_TEX_ORM ? VK_FORMAT_BC1_RGB_UNORM_BLOCK : VK_FORMAT_BC1_RGBA_SRGB_BLOCK;
}

uint32_t scene_texture_flags(sg_scene* s, int kind)
{
    (void)s;
    /* The pixel programs' cotangent frame takes a normal map's y along +v (green down, DirectX): the encoder reads
       each map's own convention and flips green-up (OpenGL) maps (scene_bc.c). The fallback for a map that has no
       say (flat, or the y-only export family) is OpenGL (flip): of Downtown's 335 maps, 146 read OpenGL and 44
       DirectX. SGPU_NORMAL_Y=down makes the fallback DirectX. */
    if (kind != SCENE_TEX_NORMAL) return 0;
    const char* y = getenv("SGPU_NORMAL_Y");
    return y && strcmp(y, "down") == 0 ? 0 : SCENE_BC_FLIP_Y;
}

static void texture_free_data(scene_texture* t)
{
    free(t->blocks); free(t->source_path); free(t->source_data);
    t->blocks = NULL; t->source_path = NULL; t->source_data = NULL; t->source_bytes = 0;
}

static int32_t texture_slot(sg_scene* s, int kind, const char* key, bool from_json)
{
    scene_tex_set* set = &s->tex[kind];
    int32_t id = scene_texture_find(s, kind, key);
    if (id < 0) {
        for (uint32_t i = 0; i < set->count; i++) if (!set->items[i].alive) { id = (int32_t)i; break; }
        if (id < 0) {
            if (set->count >= SCENE_MAX_TEXTURES || !grow((void**)&set->items, &set->cap, set->count + 1, sizeof *set->items)) return -1;
            id = (int32_t)set->count++;
        }
        memset(&set->items[id], 0, sizeof set->items[id]);
        snprintf(set->items[id].key, sizeof set->items[id].key, "%s", key);
    }
    scene_texture* t = &set->items[id];
    if (t->source_data) set->pending_bytes -= t->source_bytes;
    texture_free_data(t);
    t->alive = true;
    t->from_json = from_json;
    t->uploaded = false;
    return id;
}

int32_t scene_texture_add_source(sg_scene* s, int kind, const char* key, const char* path, const void* data, size_t bytes, bool from_json)
{
    int32_t id = texture_slot(s, kind, key, from_json);
    if (id < 0) return -1;
    scene_texture* t = &s->tex[kind].items[id];
    if (path) t->source_path = sg_strdup(path);
    else if (data && bytes) {
        t->source_data = malloc(bytes);
        if (!t->source_data) { scene_texture_release(s, kind, (uint32_t)id); return -1; }
        memcpy(t->source_data, data, bytes);
        t->source_bytes = bytes;
        s->tex[kind].pending_bytes += bytes;
        /* embedded images waiting for an encode are bounded: a city's glb-packed textures encode in slices */
        size_t pending = 0;
        for (int k = 0; k < SCENE_TEX_KINDS; k++) pending += s->tex[k].pending_bytes;
        if (pending > ((size_t)384u << 20)) scene_textures_encode_pending(s);
    }
    return id;
}

int32_t scene_texture_add_rgba(sg_scene* s, int kind, const char* key, const uint8_t* rgba, int w, int h, bool from_json)
{
    int32_t id = texture_slot(s, kind, key, from_json);
    if (id < 0) return -1;
    scene_texture* t = &s->tex[kind].items[id];
    t->blocks = malloc(scene_bc_chain_bytes(kind, SCENE_TEX_SIZE));
    if (!t->blocks || !scene_bc_encode_image(kind, scene_texture_flags(s, kind), rgba, w, h, SCENE_TEX_SIZE, t->blocks)) {
        scene_texture_release(s, kind, (uint32_t)id);
        return -1;
    }
    return id;
}

void scene_texture_release(sg_scene* s, int kind, uint32_t id)
{
    scene_tex_set* set = &s->tex[kind];
    if (id >= set->count || !set->items[id].alive) return;
    if (set->items[id].source_data) set->pending_bytes -= set->items[id].source_bytes;
    texture_free_data(&set->items[id]);
    memset(&set->items[id], 0, sizeof set->items[id]);
    for (uint32_t i = 0; i < s->material_count; i++) {
        gpu_material* g = &s->materials[i].gpu;
        if (!s->materials[i].alive) continue;
        int32_t* ref = kind == SCENE_TEX_BASE ? &g->texture : kind == SCENE_TEX_NORMAL ? &g->normal_texture : &g->orm_texture;
        if (*ref == (int32_t)id) { *ref = -1; s->materials_dirty = true; }
        if (kind == SCENE_TEX_BASE && g->emissive_texture == (int32_t)id) { g->emissive_texture = -1; s->materials_dirty = true; }
    }
    if (kind == SCENE_TEX_BASE && s->env.skybox == (int32_t)id) s->env.skybox = -1;
}

/* ------------------------------------------------------------------ geometry */

/* Re-creates the geometry buffers with room for extra vertices/indices and repacks every uploaded mesh. */
static sg_result geo_repack(sg_scene* s, uint32_t extra_v, uint32_t extra_i)
{
    uint64_t live_v = 0, live_i = 0;
    for (uint32_t i = 0; i < s->mesh_count; i++) {
        scene_mesh* m = scene_mesh_render_source(&s->meshes[i]);
        if (m->alive && m->uploaded && !m->virtual_asset) { live_v += m->vertex_count; live_i += scene_mesh_gpu_indices(m); }
    }
    uint64_t need_v = live_v + extra_v, need_i = live_i + extra_i;
    uint64_t vcap = s->geo_vcap ? s->geo_vcap : 65536, icap = s->geo_icap ? s->geo_icap : 196608;
    while (vcap < need_v * 5 / 4) vcap *= 2;
    while (icap < need_i * 5 / 4) icap *= 2;
    if (vcap > 0x7fffffff || icap > 0x7fffffff) return sg_fail(SG_ERROR, "scene geometry too large");
    sg_buffer nv = { 0 }, ni = { 0 };
    /* the ray scene builds BLASes straight from these buffers */
    VkBufferUsageFlags as_input = sg_ray_query_supported(s->ctx) ? VK_BUFFER_USAGE_ACCELERATION_STRUCTURE_BUILD_INPUT_READ_ONLY_BIT_KHR : 0;
    sg_result r = sg_buffer_create(s->ctx, vcap * 32, as_input, SG_MEM_GPU, &nv);
    if (!r) r = sg_buffer_create(s->ctx, icap * 4, VK_BUFFER_USAGE_INDEX_BUFFER_BIT | as_input, SG_MEM_GPU, &ni);
    if (r) { sg_buffer_destroy(s->ctx, &nv); sg_buffer_destroy(s->ctx, &ni); return r; }
    uint32_t n = 0;
    for (uint32_t i = 0; i < s->mesh_count; i++) {
        scene_mesh* m = scene_mesh_render_source(&s->meshes[i]);
        if (m->alive && m->uploaded && !m->virtual_asset) n++;
    }
    const void** data = calloc((size_t)n * 2 + 1, sizeof *data);
    upload_region* regs = calloc((size_t)n * 2 + 1, sizeof *regs);
    if (!data || !regs) { free(data); free(regs); sg_buffer_destroy(s->ctx, &nv); sg_buffer_destroy(s->ctx, &ni); return sg_fail(SG_ERROR, "out of memory"); }
    uint32_t vo = 0, io = 0, k = 0;
    for (uint32_t i = 0; i < s->mesh_count; i++) {
        scene_mesh* m = scene_mesh_render_source(&s->meshes[i]);
        if (!m->alive || !m->uploaded || m->virtual_asset) { if (!m->alive) continue; m->vtx_alloc = m->idx_alloc = 0; continue; }
        m->vtx_offset = vo; m->vtx_alloc = m->vertex_count;
        m->idx_offset = io; m->idx_alloc = scene_mesh_gpu_indices(m);
        data[k] = m->vertices; regs[k++] = (upload_region){ &nv, (VkDeviceSize)vo * 32, 0, (VkDeviceSize)m->vertex_count * 32 };
        data[k] = m->indices;  regs[k++] = (upload_region){ &ni, (VkDeviceSize)io * 4, 0, (VkDeviceSize)scene_mesh_gpu_indices(m) * 4 };
        vo += m->vertex_count;
        io += scene_mesh_gpu_indices(m);
    }
    r = upload_batch(s, data, regs, k);
    free(data);
    free(regs);
    if (r) { sg_buffer_destroy(s->ctx, &nv); sg_buffer_destroy(s->ctx, &ni); return r; }
    scene_retire_buffer(s, &s->vertices);
    scene_retire_buffer(s, &s->indices);
    s->vertices = nv; s->indices = ni;
    s->geo_vcap = (uint32_t)vcap; s->geo_icap = (uint32_t)icap;
    s->geo_vused = vo; s->geo_iused = io; s->geo_waste = 0;
    s->tables_dirty = true;
    return scene_skin_geo_upload(s, UINT32_MAX);
}

sg_result scene_mesh_upload(sg_scene* s, uint32_t id)
{
    scene_mesh* m = &s->meshes[id];
    if (m->virtual_file || m->virtual_grid_tile) {
        sg_result r = scene_vg_attach(s, id);
        if (r) return r;
        m->uploaded = true;
        s->tables_dirty = s->draw_cap_dirty = true;
        return SG_OK;
    }
    scene_mesh_build_lod(s, m);   /* coarser index sets after the mesh's own (scene_lod.c), once */
    uint32_t gi = scene_mesh_gpu_indices(m);
    if (m->vertex_count > m->vtx_alloc || gi > m->idx_alloc) {
        s->geo_waste += m->vtx_alloc + m->idx_alloc;
        m->vtx_alloc = m->idx_alloc = 0;
        if (s->geo_vused + m->vertex_count > s->geo_vcap || s->geo_iused + gi > s->geo_icap ||
            s->geo_waste > (s->geo_vcap + s->geo_icap) / 2) {
            m->uploaded = false;
            sg_result r = geo_repack(s, m->vertex_count, gi);
            if (r) return r;
        }
        m->vtx_offset = s->geo_vused; m->vtx_alloc = m->vertex_count; s->geo_vused += m->vertex_count;
        m->idx_offset = s->geo_iused; m->idx_alloc = gi; s->geo_iused += gi;
    }
    const void* data[2] = { m->vertices, m->indices };
    upload_region regs[2] = {
        { &s->vertices, (VkDeviceSize)m->vtx_offset * 32, 0, (VkDeviceSize)m->vertex_count * 32 },
        { &s->indices, (VkDeviceSize)m->idx_offset * 4, 0, (VkDeviceSize)gi * 4 },
    };
    sg_result r = upload_batch(s, data, regs, 2);
    if (r) return r;
    m->uploaded = true;
    s->tables_dirty = true;
    s->draw_cap_dirty = true;
    if (m->skin) { r = scene_skin_geo_upload(s, id); if (r) return r; }
    for (uint32_t i = 0; i < s->entity_count; i++) if (s->entities[i].pub.mesh == id) scene_entity_skin_update(s, &s->entities[i]);
    return SG_OK;
}

/* ------------------------------------------------------------------ textures (a block-compressed 2D array per map kind) */

static void layer_barrier(VkCommandBuffer cmd, sg_image* img, uint32_t layer, uint32_t base_mip, uint32_t mips,
                          VkImageLayout from, VkImageLayout to)
{
    VkImageMemoryBarrier2 b = {
        .sType = VK_STRUCTURE_TYPE_IMAGE_MEMORY_BARRIER_2,
        .srcStageMask = VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT, .srcAccessMask = VK_ACCESS_2_MEMORY_WRITE_BIT,
        .dstStageMask = VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT, .dstAccessMask = VK_ACCESS_2_MEMORY_READ_BIT | VK_ACCESS_2_MEMORY_WRITE_BIT,
        .oldLayout = from, .newLayout = to,
        .srcQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED, .dstQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED,
        .image = img->image, .subresourceRange = { VK_IMAGE_ASPECT_COLOR_BIT, base_mip, mips, layer, 1 },
    };
    VkDependencyInfo di = { .sType = VK_STRUCTURE_TYPE_DEPENDENCY_INFO, .imageMemoryBarrierCount = 1, .pImageMemoryBarriers = &b };
    vkCmdPipelineBarrier2(cmd, &di);
}

/* The array of one kind with room for need layers: grows by whole 256-layer bands (a BC1 layer with its mips is
   0.67 MiB, BC5 1.33 MiB: a city of 1700 base textures takes 1792 layers, not 2048); the old layers are copied on the
   GPU, so an uploaded texture never keeps its CPU blocks. */
/* How a kind's textures reach a device without BC sampling (phones: docs/mobile.md), from the same BC blocks:
   ASTC where it samples ASTC (BC1 base colour / ORM rewritten block for block as ASTC 4x4, texfmt.c: full size, 1 byte a
   texel), else decoded to plain texels one mip level down (512 square: 1.3 MiB a layer with its mips in RGBA8, RG8 for
   BC5 normal maps). SGPU_NO_BC=1 / SGPU_NO_ASTC=1 take those paths on a desktop. */
enum { TEX_BC = 0, TEX_ASTC = 1, TEX_PLAIN = 2 };
static int tex_mode(const sg_scene* s, int kind)
{
    if (sg_bc_supported(s->ctx)) return TEX_BC;
    const char* no = getenv("SGPU_NO_ASTC");
    if (sg_astc_supported(s->ctx) && sg_bc_astc_format(scene_texture_format(kind)) != VK_FORMAT_UNDEFINED && !(no && no[0] == '1')) return TEX_ASTC;
    return TEX_PLAIN;
}
static uint32_t tex_skip(const sg_scene* s, int kind) { return tex_mode(s, kind) == TEX_PLAIN ? 1u : 0u; }
static uint32_t tex_gpu_size(const sg_scene* s, int kind) { return SCENE_TEX_SIZE >> tex_skip(s, kind); }
static VkFormat tex_gpu_format(const sg_scene* s, int kind)
{
    VkFormat f = scene_texture_format(kind);
    int m = tex_mode(s, kind);
    return m == TEX_BC ? f : m == TEX_ASTC ? sg_bc_astc_format(f) : sg_bc_fallback_format(f);
}
/* the bytes of mip m (of the full chain) in the GPU's format */
static size_t tex_gpu_mip_bytes(const sg_scene* s, int kind, uint32_t m)
{
    switch (tex_mode(s, kind)) {
    case TEX_BC: return scene_bc_mip_bytes(kind, SCENE_TEX_SIZE, m);
    case TEX_ASTC: return scene_bc_mip_bytes(kind, SCENE_TEX_SIZE, m) * 2;   /* 16-byte blocks for BC1's 8 */
    default: { uint32_t w = SCENE_TEX_SIZE >> m; return (size_t)w * w * sg_bc_fallback_texel_bytes(scene_texture_format(kind)); }
    }
}
/* one layer (every mip from tex_skip on) in the GPU's format */
static size_t tex_gpu_layer_bytes(const sg_scene* s, int kind)
{
    size_t n = 0;
    for (uint32_t m = tex_skip(s, kind); (SCENE_TEX_SIZE >> m) > 0; m++) n += tex_gpu_mip_bytes(s, kind, m);
    return n;
}

static sg_result textures_ensure(sg_scene* s, int kind, uint32_t need)
{
    sg_context* ctx = s->ctx;
    scene_tex_set* set = &s->tex[kind];
    if (set->gpu.image && need <= set->gpu_cap) return SG_OK;
    uint32_t cap = set->gpu_cap ? set->gpu_cap : 4;
    while (cap < need) cap = cap < 256 ? cap * 2 : cap + 256;
    sg_image img;
    const uint32_t size = tex_gpu_size(s, kind);
    sg_image_desc d = { .width = size, .height = size, .depth = 1, .mips = 0, .layers = cap,
                        .format = tex_gpu_format(s, kind), .view_type = VK_IMAGE_VIEW_TYPE_2D_ARRAY };
    sg_result r = sg_image_create(ctx, &d, &img);
    if (r) return r;
    VkCommandBuffer cmd;
    r = sg_immediate_begin(ctx, &cmd);
    if (r) { sg_image_destroy(ctx, &img); return r; }
    sg_cmd_image_barrier(cmd, &img, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL);
    sg_image* old = &set->gpu;
    if (old->image && old->layers) {
        sg_cmd_image_barrier(cmd, old, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL);
        VkImageCopy regions[16];
        uint32_t n = old->mips < 16 ? old->mips : 16;
        for (uint32_t m = 0; m < n; m++) {
            uint32_t w = size >> m; if (!w) w = 1;
            regions[m] = (VkImageCopy){ .srcSubresource = { VK_IMAGE_ASPECT_COLOR_BIT, m, 0, old->layers },
                                        .dstSubresource = { VK_IMAGE_ASPECT_COLOR_BIT, m, 0, old->layers }, .extent = { w, w, 1 } };
        }
        vkCmdCopyImage(cmd, old->image, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL, img.image, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, n, regions);
    }
    sg_cmd_image_barrier(cmd, &img, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
    r = sg_immediate_end(ctx, cmd);
    if (r) { sg_image_destroy(ctx, &img); return r; }
    scene_retire_image(s, old);
    set->gpu = img;
    set->gpu_cap = cap;
    return SG_OK;
}

/* uploads every encoded, not yet uploaded layer of one kind: every mip of a layer in one copy, bounded staging batches */
static sg_result textures_upload(sg_scene* s, int kind)
{
    sg_context* ctx = s->ctx;
    scene_tex_set* set = &s->tex[kind];
    const int mode = tex_mode(s, kind);
    const bool bc = mode == TEX_BC;
    const uint32_t skip = tex_skip(s, kind), size = tex_gpu_size(s, kind);
    const VkFormat bc_format = scene_texture_format(kind);
    const size_t layer_bytes = tex_gpu_layer_bytes(s, kind);
    const uint32_t mips = scene_bc_mip_count(size);
    /* The staging buffer is bounded (64 MiB): a city's thousand textures go up in batches, never as one allocation
       the host-visible heap cannot hold. */
    uint32_t batch_layers = (uint32_t)(((size_t)64u << 20) / layer_bytes);
    if (!batch_layers) batch_layers = 1;
    uint32_t next = 0;
    while (next < set->count) {
        uint32_t count = 0, scan = next;
        for (; scan < set->count && count < batch_layers; scan++)
            if (set->items[scan].alive && !set->items[scan].uploaded && set->items[scan].blocks) count++;
        if (!count) break;
        sg_buffer staging;
        sg_result r = sg_buffer_create(ctx, layer_bytes * count, 0, SG_MEM_UPLOAD, &staging);
        if (r) return r;
        VkCommandBuffer cmd;
        r = sg_immediate_begin(ctx, &cmd);
        if (r) { sg_buffer_destroy(ctx, &staging); return r; }
        sg_image* img = &set->gpu;
        uint32_t k = 0;
        for (uint32_t i = next; i < scan; i++) {
            scene_texture* t = &set->items[i];
            if (!t->alive || t->uploaded || !t->blocks) continue;
            if (bc) memcpy((uint8_t*)staging.mapped + layer_bytes * k, t->blocks, layer_bytes);
            else {   /* no BC on this device: the blocks of every mip from `skip` on, as ASTC or decoded */
                size_t src = 0, dst = layer_bytes * k;
                for (uint32_t m = 0; (SCENE_TEX_SIZE >> m) > 0; m++) {
                    uint32_t w = SCENE_TEX_SIZE >> m;
                    if (m >= skip) {
                        uint8_t* to = (uint8_t*)staging.mapped + dst;
                        if (mode == TEX_ASTC) sg_bc1_to_astc(t->blocks + src, w, w, to);
                        else sg_bc_decode(bc_format, t->blocks + src, w, w, to);
                        dst += tex_gpu_mip_bytes(s, kind, m);
                    }
                    src += scene_bc_mip_bytes(kind, SCENE_TEX_SIZE, m);
                }
            }
            layer_barrier(cmd, img, i, 0, img->mips, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL);
            VkBufferImageCopy regions[16];
            size_t off = layer_bytes * k;
            uint32_t n = mips < img->mips ? mips : img->mips;
            if (n > 16) n = 16;
            for (uint32_t m = 0; m < n; m++) {
                uint32_t w = size >> m; if (!w) w = 1;
                regions[m] = (VkBufferImageCopy){ .bufferOffset = off, .imageSubresource = { VK_IMAGE_ASPECT_COLOR_BIT, m, i, 1 },
                                                  .imageExtent = { w, w, 1 } };
                off += tex_gpu_mip_bytes(s, kind, m + skip);
            }
            vkCmdCopyBufferToImage(cmd, staging.buffer, img->image, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, n, regions);
            layer_barrier(cmd, img, i, 0, img->mips, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
            t->uploaded = true;
            free(t->blocks);
            t->blocks = NULL;
            k++;
        }
        r = sg_immediate_end(ctx, cmd);
        sg_buffer_destroy(ctx, &staging);
        if (r) return r;
        next = scan;
    }
    return SG_OK;
}

sg_result scene_textures_sync(sg_scene* s)
{
    sg_result r = scene_textures_encode_pending(s);
    if (r) return r;
    for (int kind = 0; kind < SCENE_TEX_KINDS; kind++) {
        scene_tex_set* set = &s->tex[kind];
        r = textures_ensure(s, kind, set->count ? set->count : 1);
        if (r) return r;
        r = textures_upload(s, kind);
        if (r) return r;
    }
    return SG_OK;
}

/* ------------------------------------------------------------------ hash maps (linear probing, backward-shift delete) */

static inline uint32_t hslot(uint32_t id, uint32_t cap) { return (id * 2654435761u) & (cap - 1); }

static uint32_t hash_find(const uint32_t* t, uint32_t cap, uint32_t id)
{
    if (!cap || !id) return UINT32_MAX;
    for (uint32_t h = hslot(id, cap), n = 0; n < cap; n++, h = (h + 1) & (cap - 1)) {
        if (t[h * 2] == id) return h;
        if (t[h * 2] == 0) return UINT32_MAX;
    }
    return UINT32_MAX;
}

static uint32_t hash_put(uint32_t* t, uint32_t cap, uint32_t id, uint32_t val)
{
    uint32_t h = hslot(id, cap);
    while (t[h * 2] != 0 && t[h * 2] != id) h = (h + 1) & (cap - 1);
    t[h * 2] = id;
    t[h * 2 + 1] = val;
    return h;
}

/* removes entry at h; returns the lowest and highest touched entries (wrap = whole table) via lo/hi */
static void hash_del(uint32_t* t, uint32_t cap, uint32_t h, uint32_t* lo, uint32_t* hi)
{
    uint32_t first = h, last = h;
    bool wrapped = false;
    uint32_t i = h;
    for (;;) {
        t[i * 2] = 0; t[i * 2 + 1] = 0;
        uint32_t j = i;
        for (;;) {
            j = (j + 1) & (cap - 1);
            if (j == 0) wrapped = true;
            if (t[j * 2] == 0) goto done;
            uint32_t k = hslot(t[j * 2], cap);
            /* can the entry at j move to i? (k cyclically outside (i, j]) */
            bool move = i <= j ? (k <= i || k > j) : (k <= i && k > j);
            if (move) break;
        }
        t[i * 2] = t[j * 2]; t[i * 2 + 1] = t[j * 2 + 1];
        i = j;
        last = j;
    }
done:
    if (wrapped) { *lo = 0; *hi = cap; } else { *lo = first; *hi = last + 1; }
}

void scene_mark(scene_dirty* d, uint32_t lo, uint32_t hi)
{
    if (lo >= hi) return;
    if (d->lo >= d->hi) { d->lo = lo; d->hi = hi; return; }
    if (lo < d->lo) d->lo = lo;
    if (hi > d->hi) d->hi = hi;
}

static bool ent_hash_rebuild(sg_scene* s, uint32_t cap)
{
    uint32_t* t = calloc((size_t)cap * 2, 4);
    if (!t) return false;
    for (uint32_t i = 0; i < s->entity_count; i++) hash_put(t, cap, s->entities[i].pub.id, i + 1);
    free(s->ent_hash);
    s->ent_hash = t;
    s->ent_hash_cap = cap;
    return true;
}

static bool emap_rebuild(sg_scene* s, uint32_t pairs)
{
    uint32_t* t = calloc((size_t)pairs * 2, 4);
    if (!t) return false;
    for (uint32_t i = 0; i < s->entity_count; i++) hash_put(t, pairs, s->entities[i].pub.id, s->entities[i].pub.slot);
    free(s->emap);
    s->emap = t;
    if (pairs != s->emap_pairs) {
        sg_buffer nb;
        if (sg_buffer_create(s->ctx, (VkDeviceSize)pairs * 8, 0, SG_MEM_GPU, &nb) != SG_OK) return false;
        scene_retire_buffer(s, &s->entity_map);
        s->entity_map = nb;
    }
    s->emap_pairs = pairs;
    s->emap_used = s->entity_count;
    s->emap_dirty = (scene_dirty){ 0, pairs };
    return true;
}

/* ------------------------------------------------------------------ entities */

scene_entity_rec* scene_entity_get(sg_scene* s, uint32_t id)
{
    uint32_t h = hash_find(s->ent_hash, s->ent_hash_cap, id);
    return h == UINT32_MAX ? NULL : &s->entities[s->ent_hash[h * 2 + 1] - 1];
}

sg_result scene_ensure_capacity(sg_scene* s, uint32_t needed)
{
    if (s->instances.buffer && needed <= s->capacity) return SG_OK;
    uint32_t cap = s->capacity ? s->capacity : (s->desc.max_instances ? s->desc.max_instances : 1024);
    while (cap < needed) cap *= 2;
    sg_buffer nb;
    sg_result r = sg_buffer_create(s->ctx, (VkDeviceSize)cap * sizeof(gpu_instance), 0, SG_MEM_GPU, &nb);
    if (r) return r;
    gpu_instance* inst = realloc(s->inst, (size_t)cap * sizeof *inst);
    uint32_t* slots = realloc(s->slot_entity, (size_t)cap * 4);
    uint32_t* fr = realloc(s->free_slots, (size_t)cap * 4);
    if (inst) s->inst = inst;
    if (slots) s->slot_entity = slots;
    if (fr) s->free_slots = fr;
    if (!inst || !slots || !fr) { sg_buffer_destroy(s->ctx, &nb); return sg_fail(SG_ERROR, "out of memory"); }
    memset(s->inst + s->capacity, 0, (size_t)(cap - s->capacity) * sizeof *inst);
    memset(s->slot_entity + s->capacity, 0, (size_t)(cap - s->capacity) * 4);
    /* new slots on the free stack, lowest on top (the GPU pool's slots never go to the CPU) */
    for (uint32_t i = cap; i > s->capacity; i--)
        if (i - 1 < s->pool_base || i - 1 >= s->pool_base + s->pool_size) s->free_slots[s->free_count++] = i - 1;
    scene_retire_buffer(s, &s->instances);
    s->instances = nb;
    s->capacity = cap;
    s->inst_dirty = (scene_dirty){ 0, cap };
    s->pool_dirty = s->pool_size != 0;
    r = scene_skin_ensure_capacity(s, cap);
    if (r) return r;   /* the new instance buffer starts empty: so does the pool */
    return SG_OK;
}

/* Reserves `size` contiguous slots above the current ones for GPU allocation (once; later calls may only grow it
   when no pool exists yet). */
sg_result scene_set_gpu_pool(sg_scene* s, uint32_t size)
{
    if (!size || size <= s->pool_size) return SG_OK;
    if (s->pool_size) { scene_diag(s, "gpu_instances: the pool already has %u slots; keeping it", s->pool_size); return SG_OK; }
    uint32_t base = s->capacity;
    s->pool_base = base;
    s->pool_size = size;
    sg_result r = scene_ensure_capacity(s, base + size);
    if (r) { s->pool_base = s->pool_size = 0; return r; }
    sg_buffer nb;
    r = sg_buffer_create(s->ctx, 16 + (VkDeviceSize)size * 4, SG_BUFFER_USAGE_WEB_ATOMICS, SG_MEM_GPU, &nb);
    if (r) return r;
    scene_retire_buffer(s, &s->pool_gpu);
    s->pool_gpu = nb;
    s->pool_dirty = true;
    s->draw_cap_dirty = true;
    return SG_OK;
}

scene_entity_rec* scene_entity_upsert(sg_scene* s, uint32_t id, bool* created)
{
    if (created) *created = false;
    if (!id) return NULL;
    scene_entity_rec* e = scene_entity_get(s, id);
    if (e) return e;
    if (scene_ensure_capacity(s, s->entity_count + 1) != SG_OK) return NULL;
    scene_entity_rec* before = s->entities;
    if (!grow((void**)&s->entities, &s->entity_cap, s->entity_count + 1, sizeof *s->entities)) return NULL;
    /* pub.name points at the record's own name: a moved array moves every name (a stale pointer read freed memory,
       e.g. build_type's "scene: entity %u '%s'" after a reload: an intermittent crash in the edit loop) */
    if (s->entities != before)
        for (uint32_t i = 0; i < s->entity_count; i++) s->entities[i].pub.name = s->entities[i].name;
    if ((s->entity_count + 1) * 2 > s->ent_hash_cap) {
        uint32_t cap = s->ent_hash_cap ? s->ent_hash_cap : 64;
        while ((s->entity_count + 1) * 2 > cap) cap *= 2;
        if (!ent_hash_rebuild(s, cap)) return NULL;
    }
    if ((s->entity_count + 1) * 2 > s->emap_pairs) {
        uint32_t pairs = s->emap_pairs ? s->emap_pairs : 64;
        while ((s->entity_count + 1) * 2 > pairs) pairs *= 2;
        if (!emap_rebuild(s, pairs)) return NULL;
    }
    uint32_t slot = s->free_slots[--s->free_count];
    uint32_t index = s->entity_count++;
    e = &s->entities[index];
    memset(e, 0, sizeof *e);
    e->pub.id = id;
    e->pub.slot = slot;
    e->pub.name = e->name;
    e->pub.mesh = UINT32_MAX;
    e->pub.material = UINT32_MAX;
    e->skin_skeleton = UINT32_MAX;
    e->pub.rotation[3] = 1.0f;
    e->pub.scale[0] = e->pub.scale[1] = e->pub.scale[2] = 1.0f;
    hash_put(s->ent_hash, s->ent_hash_cap, id, index + 1);
    uint32_t h = hash_put(s->emap, s->emap_pairs, id, slot);
    scene_mark(&s->emap_dirty, h, h + 1);
    s->slot_entity[slot] = id;
    s->draw_cap_dirty = true;
    if (created) *created = true;
    return e;
}

void scene_entity_write(sg_scene* s, scene_entity_rec* e)
{
    const sg_scene_entity* p = &e->pub;
    gpu_instance* g = &s->inst[p->slot];
    float body_bits = g->position[3];   /* the physics module owns position.w */
    memcpy(g->position, p->position, 12);
    g->position[3] = body_bits;
    memcpy(g->rotation, p->rotation, 16);
    memcpy(g->scale, p->scale, 12);
    memcpy(&g->scale[3], &e->tint, 4);
    g->mesh = p->mesh;
    g->material = p->material;
    g->entity_id = p->id;
    g->flags = p->flags;
    scene_mark(&s->inst_dirty, p->slot, p->slot + 1);
    scene_entity_skin_update(s, e);
}

void scene_entity_remove(sg_scene* s, uint32_t id)
{
    uint32_t h = hash_find(s->ent_hash, s->ent_hash_cap, id);
    if (h == UINT32_MAX) return;
    uint32_t index = s->ent_hash[h * 2 + 1] - 1;
    uint32_t lo, hi;
    hash_del(s->ent_hash, s->ent_hash_cap, h, &lo, &hi);
    scene_entity_rec* e = &s->entities[index];
    scene_entity_skin_release(s, e);
    if (e->pub.components) { cJSON_Delete((cJSON*)e->pub.components); e->pub.components = NULL; s->comp_gen++; }
    uint32_t slot = e->pub.slot;
    memset(&s->inst[slot], 0, sizeof s->inst[slot]);
    scene_mark(&s->inst_dirty, slot, slot + 1);
    s->slot_entity[slot] = 0;
    s->free_slots[s->free_count++] = slot;
    uint32_t eh = hash_find(s->emap, s->emap_pairs, id);
    if (eh != UINT32_MAX) { hash_del(s->emap, s->emap_pairs, eh, &lo, &hi); scene_mark(&s->emap_dirty, lo, hi); }
    /* swap-remove the dense record */
    uint32_t last = s->entity_count - 1;
    if (index != last) {
        s->entities[index] = s->entities[last];
        s->entities[index].pub.name = s->entities[index].name;
        uint32_t mh = hash_find(s->ent_hash, s->ent_hash_cap, s->entities[index].pub.id);
        if (mh != UINT32_MAX) s->ent_hash[mh * 2 + 1] = index + 1;
    }
    s->entity_count--;
    s->draw_cap_dirty = true;
}

void scene_entities_clear(sg_scene* s, bool json_only)
{
    if (!json_only) {
        for (uint32_t i = 0; i < s->entity_count; i++) {
            uint32_t slot = s->entities[i].pub.slot;
            memset(&s->inst[slot], 0, sizeof s->inst[slot]);
            s->slot_entity[slot] = 0;
        }
        for (uint32_t i = 0; i < s->entity_count; i++) {
            scene_entity_skin_release(s, &s->entities[i]);
            if (s->entities[i].pub.components) { cJSON_Delete((cJSON*)s->entities[i].pub.components); s->entities[i].pub.components = NULL; s->comp_gen++; }
        }
        s->entity_count = 0;
        s->free_count = 0;
        for (uint32_t i = s->capacity; i > 0; i--)
            if (i - 1 < s->pool_base || i - 1 >= s->pool_base + s->pool_size) s->free_slots[s->free_count++] = i - 1;
        s->pool_dirty = s->pool_size != 0;
        memset(s->ent_hash, 0, (size_t)s->ent_hash_cap * 8);
        memset(s->emap, 0, (size_t)s->emap_pairs * 8);
        s->inst_dirty = (scene_dirty){ 0, s->capacity };
        s->emap_dirty = (scene_dirty){ 0, s->emap_pairs };
        s->draw_cap_dirty = true;
        return;
    }
    for (uint32_t i = s->entity_count; i > 0; i--)
        if (s->entities[i - 1].pub.json) scene_entity_remove(s, s->entities[i - 1].pub.id);
}

/* ------------------------------------------------------------------ flush (CPU mirrors -> GPU, recorded) */

static void update_buffer(VkCommandBuffer cmd, sg_buffer* b, VkDeviceSize offset, const void* data, VkDeviceSize bytes)
{
    const uint8_t* p = data;
    while (bytes) {
        VkDeviceSize n = bytes > 65536 ? 65536 : bytes;
        vkCmdUpdateBuffer(cmd, b->buffer, offset, n, p);
        offset += n; p += n; bytes -= n;
    }
}

static sg_result ensure_buffer(sg_scene* s, sg_buffer* b, uint32_t* cap, uint32_t need, size_t elem, VkBufferUsageFlags usage)
{
    if (b->buffer && need <= *cap) return SG_OK;
    uint32_t c = *cap ? *cap : 64;
    while (c < need) c *= 2;
    sg_buffer nb;
    sg_result r = sg_buffer_create(s->ctx, (VkDeviceSize)c * elem, usage, SG_MEM_GPU, &nb);
    if (r) return r;
    scene_retire_buffer(s, b);
    *b = nb;
    *cap = c;
    return SG_OK;
}

static sg_result flush_tables(sg_scene* s, VkCommandBuffer cmd)
{
    uint32_t nm = s->mesh_count ? s->mesh_count : 1, ns = 0;
    for (uint32_t i = 0; i < s->mesh_count; i++) {
        scene_mesh* m = scene_mesh_render_source(&s->meshes[i]);
        if (m->alive && m->uploaded) ns += m->submesh_count + (m->virtual_asset ? 0 : m->lod_levels * m->submesh_count);
    }
    sg_result r = ensure_buffer(s, &s->meshes_gpu, &s->meshes_gpu_cap, nm, sizeof(gpu_mesh), 0);
    if (!r) r = ensure_buffer(s, &s->submeshes_gpu, &s->submeshes_gpu_cap, ns ? ns : 1, sizeof(gpu_submesh), 0);
    if (r) return r;
    gpu_mesh* gm = calloc(nm, sizeof *gm);
    gpu_submesh* gs = calloc(ns ? ns : 1, sizeof *gs);
    if (!gm || !gs) { free(gm); free(gs); return sg_fail(SG_ERROR, "out of memory"); }
    uint32_t k = 0;
    for (uint32_t i = 0; i < s->mesh_count; i++) {
        scene_mesh* m = scene_mesh_render_source(&s->meshes[i]);
        if (!m->alive || !m->uploaded) continue;
        gpu_mesh* g = &gm[i];
        g->first_index = m->idx_offset;
        /* A virtual asset's source/proxy is never submitted by the ordinary raster path. */
        g->index_count = m->virtual_asset ? 0 : m->index_count;
        g->vertex_offset = (int32_t)m->vtx_offset;
        g->vertex_count = m->virtual_asset ? m->virtual_vertex_count : m->vertex_count;
        memcpy(g->bounds, m->center, 12); g->bounds[3] = m->radius;
        memcpy(g->aabb_min, m->bmin, 12);
        memcpy(g->aabb_max, m->bmax, 12);
        if (m->virtual_asset && scene_vg_render_metadata(s, i, &g->vertex_count, g->aabb_min, g->aabb_max)) {
            float radius2 = 0;
            for (uint32_t axis = 0; axis < 3; axis++) {
                g->bounds[axis] = (g->aabb_min[axis] + g->aabb_max[axis]) * 0.5f;
                float half = (g->aabb_max[axis] - g->aabb_min[axis]) * 0.5f;
                radius2 += half * half;
            }
            g->bounds[3] = sqrtf(radius2);
        }
        g->submesh_first = k;
        g->submesh_count = m->submesh_count;
        m->submesh_offset = k;
        s->meshes[i].submesh_offset = k;
        for (uint32_t j = 0; j < m->submesh_count; j++, k++) {
            gs[k].first_index = m->idx_offset + m->submeshes[j].first_index;
            gs[k].index_count = m->submeshes[j].index_count;
            gs[k].material = m->submeshes[j].material;
        }
    }
    /* the meshes' coarser levels after every mesh's own records (others index the table by submesh_first + j, as
       before): gpu_mesh.pad0 = the first of them, pad1 = how many levels (cull.comp) */
    for (uint32_t i = 0; i < s->mesh_count; i++) {
        scene_mesh* m = scene_mesh_render_source(&s->meshes[i]);
        if (!m->alive || !m->uploaded || m->virtual_asset || !m->lod_levels || !m->lod_submeshes) continue;
        gm[i].pad0 = k;
        gm[i].pad1 = m->lod_levels;
        for (uint32_t l = 0; l < m->lod_levels; l++)
            for (uint32_t j = 0; j < m->submesh_count; j++, k++) {
                const scene_submesh* sm = &m->lod_submeshes[(size_t)l * m->submesh_count + j];
                gs[k].first_index = m->idx_offset + sm->first_index;
                gs[k].index_count = sm->index_count;
                gs[k].material = m->submeshes[j].material;   /* resolved on the mesh's own records */
            }
    }
    s->submesh_total = k;
    update_buffer(cmd, &s->meshes_gpu, 0, gm, (VkDeviceSize)nm * sizeof *gm);
    update_buffer(cmd, &s->submeshes_gpu, 0, gs, (VkDeviceSize)(ns ? ns : 1) * sizeof *gs);
    free(gm);
    free(gs);
    return SG_OK;
}

static sg_result ensure_claims(sg_scene* s)
{
    if (!s->draw_variants) return SG_OK;
    if (s->claims.buffer && s->claims_cap >= s->capacity) return SG_OK;
    sg_buffer c;
    sg_result r = sg_buffer_create(s->ctx, (VkDeviceSize)(s->capacity ? s->capacity : 1) * 4, 0, SG_MEM_GPU, &c);
    if (r) return r;
    scene_retire_buffer(s, &s->claims);
    s->claims = c;
    s->claims_cap = s->capacity;
    return SG_OK;
}

static sg_result ensure_draw_cap(sg_scene* s)
{
    uint32_t lists = 4u + (s->draw_variants ? 2u * (s->draw_variants > 12u ? s->draw_variants : 12u) : 0u);
    if (lists != s->draw_lists) s->draw_cap_dirty = true;
    sg_result cr = ensure_claims(s);
    if (cr) return cr;
    if (!s->draw_cap_dirty && s->draws.buffer) return SG_OK;
    s->draw_cap_dirty = false;
    uint64_t total = 0;
    for (uint32_t i = 0; i < s->entity_count; i++) {
        uint32_t m = s->entities[i].pub.mesh;
        if (m < s->mesh_count && s->meshes[m].alive) total += scene_mesh_render_source(&s->meshes[m])->submesh_count;
    }
    /* gameplay can fill any instance slot on the GPU (spawned bodies, particles...), so make room for at least one
       draw per slot, not just for the scene file's entities */
    if (total < s->capacity) total = s->capacity;
    s->mesh_parts_max = 1;
    for (uint32_t m = 0; m < s->mesh_count; m++) {
        if (!s->meshes[m].alive) continue;
        uint32_t parts = scene_mesh_render_source(&s->meshes[m])->submesh_count;
        if (parts > s->mesh_parts_max) s->mesh_parts_max = parts;
    }
    uint32_t need = (uint32_t)(total > 1024 ? total : 1024);
    if (s->draws.buffer && need <= s->draw_cap && lists == s->draw_lists) return SG_OK;
    uint32_t cap = s->draw_cap ? s->draw_cap : 1024;
    while (cap < need) cap *= 2;
    sg_buffer d, di;
    sg_result r = sg_buffer_create(s->ctx, (VkDeviceSize)cap * lists * 20, VK_BUFFER_USAGE_INDIRECT_BUFFER_BIT, SG_MEM_GPU, &d);
    if (r) return r;
    r = sg_buffer_create(s->ctx, (VkDeviceSize)cap * lists * 8, 0, SG_MEM_GPU, &di);
    if (r) { sg_buffer_destroy(s->ctx, &d); return r; }
    /* indirect draws read on the CPU (the iOS simulator): the draws take last frame's records, so last frame's draw_info */
    sg_buffer dip = { 0 };
    if (s->ctx->core->emulate_indirect && (r = sg_buffer_create(s->ctx, (VkDeviceSize)cap * lists * 8, 0, SG_MEM_GPU, &dip))) {
        sg_buffer_destroy(s->ctx, &d); sg_buffer_destroy(s->ctx, &di); return r;
    }
    scene_retire_buffer(s, &s->draws);
    scene_retire_buffer(s, &s->draw_info);
    scene_retire_buffer(s, &s->draw_info_prev);
    s->draws = d;
    s->draw_info = di;
    s->draw_info_prev = dip;
    s->draw_cap = cap;
    s->draw_lists = lists;
    return SG_OK;
}

void sg_scene_set_draw_variants(sg_scene* s, uint32_t count)
{
    if (!s) return;
    s->draw_variants = count > SG_SCENE_MAX_DRAW_VARIANTS ? SG_SCENE_MAX_DRAW_VARIANTS : count;
    scene_vg_invalidate_debug_variants(s);
}

void sg_scene_get_draw_data(sg_scene* s, sg_scene_draw_data* o)
{
    memset(o, 0, sizeof *o);
    if (!s) return;
    o->draws = s->draws.buffer;
    o->counts = s->counts.buffer;
    o->indices = s->indices.buffer;
    o->draw_cap = s->draw_cap;
    o->mesh_parts_max = s->mesh_parts_max;
    o->claims_cap = s->claims.buffer ? s->claims_cap : 0;
    o->vertices = s->vertices.address;
    o->skinverts = s->skinverts.address;
    o->skinmats = s->skinmats_gpu.address;
    o->skins = s->skins_gpu.address;
    o->draw_info = s->draw_info_prev.buffer ? s->draw_info_prev.address : s->draw_info.address;
    o->claims = s->claims.address;
    o->shadow = &s->shadow;
    o->shadow_sampler = s->samp_nearest;
    o->textures = &s->tex[SCENE_TEX_BASE].gpu;
    o->normal_textures = &s->tex[SCENE_TEX_NORMAL].gpu;
    o->orm_textures = &s->tex[SCENE_TEX_ORM].gpu;
    o->texture_sampler = s->samp_linear;
}

sg_result scene_flush(sg_scene* s, VkCommandBuffer cmd)
{
    sg_result r = scene_vg_flush(s, cmd);
    if (r) return r;
    r = ensure_draw_cap(s);
    if (r) return r;
    if (s->tables_dirty) { r = flush_tables(s, cmd); if (r) return r; s->tables_dirty = false; }
    if (s->materials_dirty) {
        uint32_t n = s->material_count ? s->material_count : 1;
        r = ensure_buffer(s, &s->materials_gpu, &s->materials_gpu_cap, n, sizeof(gpu_material), 0);
        if (r) return r;
        gpu_material* gm = calloc(n, sizeof *gm);
        if (!gm) return sg_fail(SG_ERROR, "out of memory");
        for (uint32_t i = 0; i < s->material_count; i++) {
            gm[i] = s->materials[i].gpu;
            if (!s->materials[i].alive) { gm[i] = s->materials[0].gpu; }
            int32_t* refs[4] = { &gm[i].texture, &gm[i].normal_texture, &gm[i].orm_texture, &gm[i].emissive_texture };
            static const int ref_kind[4] = { SCENE_TEX_BASE, SCENE_TEX_NORMAL, SCENE_TEX_ORM, SCENE_TEX_BASE };
            for (int k = 0; k < 4; k++) {
                const scene_tex_set* set = &s->tex[ref_kind[k]];
                if (*refs[k] >= (int32_t)set->count || (*refs[k] >= 0 && !set->items[*refs[k]].alive)) *refs[k] = -1;
            }
        }
        update_buffer(cmd, &s->materials_gpu, 0, gm, (VkDeviceSize)n * sizeof *gm);
        free(gm);
        s->materials_dirty = false;
    }
    if (s->lights_dirty) {
        gpu_light zero = { 0 };
        update_buffer(cmd, &s->lights_gpu, 0, s->light_count ? (const void*)s->lights : (const void*)&zero,
                      (VkDeviceSize)(s->light_count ? s->light_count : 1) * sizeof(gpu_light));
        s->lights_dirty = false;
    }
    if (s->inst_dirty.lo < s->inst_dirty.hi) {
        update_buffer(cmd, &s->instances, (VkDeviceSize)s->inst_dirty.lo * sizeof(gpu_instance), s->inst + s->inst_dirty.lo,
                      (VkDeviceSize)(s->inst_dirty.hi - s->inst_dirty.lo) * sizeof(gpu_instance));
        s->inst_dirty = (scene_dirty){ 0, 0 };
    }
    if (s->emap_dirty.lo < s->emap_dirty.hi) {
        update_buffer(cmd, &s->entity_map, (VkDeviceSize)s->emap_dirty.lo * 8, s->emap + (size_t)s->emap_dirty.lo * 2,
                      (VkDeviceSize)(s->emap_dirty.hi - s->emap_dirty.lo) * 8);
        s->emap_dirty = (scene_dirty){ 0, 0 };
    }
    if (s->pool_dirty && s->pool_gpu.buffer) {
        /* all pool slots free: top = size, stack pops the lowest slot first */
        uint32_t n = s->pool_size;
        uint32_t* p = malloc(16 + (size_t)(n ? n : 1) * 4);
        if (!p) return sg_fail(SG_ERROR, "out of memory");
        p[0] = n; p[1] = n; p[2] = s->pool_base; p[3] = 0;
        for (uint32_t i = 0; i < n; i++) p[4 + i] = s->pool_base + n - 1 - i;
        update_buffer(cmd, &s->pool_gpu, 0, p, 16 + (VkDeviceSize)n * 4);
        free(p);
        s->pool_dirty = false;
    }
    if (s->overlay_dirty) {
        /* the overlay's vertices, then the overlay text's glyph records */
        uint32_t total = s->overlay_vcount + s->text_vcount;
        r = ensure_buffer(s, &s->overlay_gpu, &s->overlay_gpu_cap, total ? total : 1, sizeof(gpu_overlay_vertex), 0);
        if (r) return r;
        if (s->overlay_vcount) update_buffer(cmd, &s->overlay_gpu, 0, s->overlay_verts, (VkDeviceSize)s->overlay_vcount * sizeof(gpu_overlay_vertex));
        if (s->text_vcount)
            update_buffer(cmd, &s->overlay_gpu, (VkDeviceSize)s->overlay_vcount * sizeof(gpu_overlay_vertex), s->text_verts,
                          (VkDeviceSize)s->text_vcount * sizeof(gpu_overlay_vertex));
        s->overlay_dirty = false;
    }
    if (s->gizmos_dirty) {
        r = ensure_buffer(s, &s->gizmos_gpu, &s->gizmos_gpu_cap, s->gizmo_count ? s->gizmo_count : 1, sizeof(gpu_gizmo), 0);
        if (r) return r;
        if (s->gizmo_count) update_buffer(cmd, &s->gizmos_gpu, 0, s->gizmos, (VkDeviceSize)s->gizmo_count * sizeof(gpu_gizmo));
        s->gizmos_dirty = false;
    }
    r = scene_skin_flush(s, cmd);
    if (r) return r;
    if (s->lines_dirty) {
        uint32_t cap = s->lines_gpu_cap;
        r = ensure_buffer(s, &s->lines_gpu, &cap, s->line_count ? s->line_count : 1, sizeof(sg_scene_line), 0);
        if (r) return r;
        s->lines_gpu_cap = cap;
        if (s->line_count) update_buffer(cmd, &s->lines_gpu, 0, s->lines, (VkDeviceSize)s->line_count * sizeof(sg_scene_line));
        s->lines_dirty = false;
    }
    return SG_OK;
}

static void cmd_global_barrier(VkCommandBuffer cmd)
{
    VkMemoryBarrier2 b = {
        .sType = VK_STRUCTURE_TYPE_MEMORY_BARRIER_2,
        .srcStageMask = VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT, .srcAccessMask = VK_ACCESS_2_MEMORY_WRITE_BIT,
        .dstStageMask = VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT, .dstAccessMask = VK_ACCESS_2_MEMORY_READ_BIT | VK_ACCESS_2_MEMORY_WRITE_BIT,
    };
    VkDependencyInfo di = { .sType = VK_STRUCTURE_TYPE_DEPENDENCY_INFO, .memoryBarrierCount = 1, .pMemoryBarriers = &b };
    vkCmdPipelineBarrier2(cmd, &di);
}

sg_result sg_scene_flush(sg_scene* s, VkCommandBuffer cmd)
{
    if (!s || !cmd) return sg_fail(SG_ERROR_INVALID_ARG, "null argument");
    cmd_global_barrier(cmd);
    sg_result r = scene_flush(s, cmd);
    cmd_global_barrier(cmd);
    return r;
}

sg_result scene_flush_now(sg_scene* s)
{
    VkCommandBuffer cmd;
    sg_result r = sg_immediate_begin(s->ctx, &cmd);
    if (r) return r;
    r = sg_scene_flush(s, cmd);
    sg_result e = sg_immediate_end(s->ctx, cmd);
    return r ? r : e;
}

/* ------------------------------------------------------------------ lifetime */

sg_result sg_scene_create(sg_context* ctx, const sg_scene_desc* desc, sg_scene** out)
{
    if (!ctx || !out) return sg_fail(SG_ERROR_INVALID_ARG, "sg_scene_create: null argument");
    *out = NULL;
    sg_scene* s = calloc(1, sizeof *s);
    if (!s) return sg_fail(SG_ERROR, "out of memory");
    s->ctx = ctx;
    if (desc) s->desc = *desc;
    scene_lod_defaults(s);
    if (!s->desc.shadow_size) s->desc.shadow_size = 2048;
    s->overlays = SG_SCENE_OVERLAY_LINES;
    if (s->desc.flags & SG_SCENE_EDITOR_OVERLAYS) s->overlays |= SG_SCENE_OVERLAY_GRID | SG_SCENE_OVERLAY_OUTLINE;
    scene_set_space(s, SG_SCENE_SPACE_SGPU);
    scene_camera_desc* c = &s->camera;
    c->position[1] = 2; c->position[2] = 6;
    c->fov_deg = 60; c->znear = 0.1f; c->zfar = 1000.0f; c->ortho_size = 5;
    s->env.skybox = -1;
    scene_skin_init(s);
    sg_result r = scene_render_init(s);
    if (!r) r = scene_text_init(s);
    if (!r) r = sg_buffer_create(ctx, SCENE_MAX_LIGHTS * sizeof(gpu_light), 0, SG_MEM_GPU, &s->lights_gpu);
    if (!r) r = sg_buffer_create(ctx, 4 * (4 + 2 * SG_SCENE_MAX_DRAW_VARIANTS), VK_BUFFER_USAGE_INDIRECT_BUFFER_BIT, SG_MEM_GPU, &s->counts);
    if (!r) r = scene_ensure_capacity(s, 1);
    if (!r) r = sg_buffer_create(ctx, 16, SG_BUFFER_USAGE_WEB_ATOMICS, SG_MEM_GPU, &s->pool_gpu);   /* empty pool until configured */
    if (!r) r = sg_immediate_fill(ctx, &s->pool_gpu, 0, 16, 0);
    if (!r && s->desc.gpu_instances) r = scene_set_gpu_pool(s, s->desc.gpu_instances);
    if (!r) r = ent_hash_rebuild(s, 64) && emap_rebuild(s, 64) ? SG_OK : sg_fail(SG_ERROR, "out of memory");
    if (!r) { int32_t d = scene_material_add(s, "default", false); r = d == 0 ? SG_OK : sg_fail(SG_ERROR, "default material"); }
    if (!r) r = geo_repack(s, 0, 0);
    if (!r) { scene_build_gizmo_meshes(s); r = scene_textures_sync(s); }
    if (!r) r = sg_scene_load_json(s, "{\"schema\":1}", ".");
    if (r) { sg_scene_destroy(s); return r; }
    *out = s;
    return SG_OK;
}

void sg_scene_destroy(sg_scene* s)
{
    if (!s) return;
    sg_context* ctx = s->ctx;
    if (ctx->device) vkDeviceWaitIdle(ctx->device);
    scene_vg_destroy(s);
    scene_collect_garbage(s, true);
    scene_render_destroy(s);
    scene_text_destroy(s);
    scene_skin_destroy(s);
    sg_buffer* bufs[] = { &s->vertices, &s->indices, &s->instances, &s->meshes_gpu, &s->submeshes_gpu, &s->materials_gpu,
                          &s->lights_gpu, &s->entity_map, &s->gizmos_gpu, &s->camera_gpu, &s->pool_gpu, &s->overlay_gpu, &s->draws, &s->counts, &s->draw_info, &s->draw_info_prev, &s->claims };
    for (size_t i = 0; i < sizeof bufs / sizeof bufs[0]; i++) sg_buffer_destroy(ctx, bufs[i]);
    for (int k = 0; k < SCENE_TEX_KINDS; k++) sg_image_destroy(ctx, &s->tex[k].gpu);
    for (uint32_t i = 0; i < s->mesh_count; i++) scene_mesh_free_data(&s->meshes[i]);
    free(s->meshes);
    free(s->materials);
    for (int k = 0; k < SCENE_TEX_KINDS; k++) {
        for (uint32_t i = 0; i < s->tex[k].count; i++) texture_free_data(&s->tex[k].items[i]);
        free(s->tex[k].items);
    }
    free(s->mesh_signature);
    free(s->camera_signature);
    free(s->entities);
    free(s->ent_hash);
    free(s->emap);
    free(s->slot_entity);
    free(s->free_slots);
    free(s->inst);
    free(s->gizmos);
    free(s->gizmo_shape);
    free(s->gizmo_top);
    free(s->overlay_verts);
    free(s->overlay_batches);
    free(s->lines);
    free(s->garbage);
    free(s->diagnostics);
    cJSON_Delete(s->doc);
    free(s);
}

/* ------------------------------------------------------------------ JSON loading */

static sg_result load_meshes(sg_scene* s, const cJSON* doc)
{
    const cJSON* arr = cJSON_GetObjectItemCaseSensitive(doc, "meshes");
    char* printed = arr ? cJSON_PrintUnformatted(arr) : NULL;
    sg_str revisions = { 0 };
    const cJSON* descriptor;
    cJSON_ArrayForEach(descriptor, arr) {
        const char* virtual_file = jstr(descriptor, "virtualGeometry");
        if (!virtual_file) continue;
        char path[2048];
        bool absolute = virtual_file[0] == '/' || virtual_file[0] == '\\' || (virtual_file[0] && virtual_file[1] == ':');
        if (absolute) snprintf(path, sizeof path, "%s", virtual_file);
        else snprintf(path, sizeof path, "%s/%s", s->base_dir, virtual_file);
        sg_str_appendf(&revisions, "|%llu", (unsigned long long)sg_file_mtime(path));
    }
    size_t need = (printed ? strlen(printed) : 0) + strlen(s->base_dir) + (revisions.data ? strlen(revisions.data) : 0) + 4;
    char* sig = malloc(need);
    if (!sig) { free(printed); sg_str_free(&revisions); return sg_fail(SG_ERROR, "out of memory"); }
    snprintf(sig, need, "%s|%s%s", s->base_dir, printed ? printed : "", revisions.data ? revisions.data : "");
    free(printed);
    sg_str_free(&revisions);
    if (s->mesh_signature && strcmp(sig, s->mesh_signature) == 0) {
        free(sig);
        for (uint32_t i = 0; i < s->mesh_count; i++) if (s->meshes[i].alive && s->meshes[i].from_json) s->meshes[i].gen = s->load_gen;
        for (uint32_t i = 0; i < s->material_count; i++)
            if (s->materials[i].alive && s->materials[i].from_json && strchr(s->materials[i].key, '#')) s->materials[i].gen = s->load_gen;
        return SG_OK;
    }
    uint32_t index = 0;
    bool retained_previous = false;
    const cJSON* e;
    cJSON_ArrayForEach(e, arr) {
        const char* name = jstr(e, "name");
        char key[SCENE_KEY_MAX];
        if (name) snprintf(key, sizeof key, "%s", name); else snprintf(key, sizeof key, "mesh%u", index);
        index++;
        int32_t id = mesh_find(s, key);
        scene_mesh previous = { 0 };
        bool replacing = id >= 0;
        if (replacing) {
            /* Stage the CPU replacement without discarding a valid resident hierarchy. The
               published virtual descriptor keeps the old complete cut until all new roots exist. */
            previous = s->meshes[id];
            scene_mesh* next = &s->meshes[id];
            memset(next, 0, sizeof *next);
            snprintf(next->key, sizeof next->key, "%s", key);
            next->skeleton = UINT32_MAX;
            next->alive = next->from_json = true;
            next->gen = s->load_gen;
            if (!previous.virtual_asset) {
                next->vtx_offset = previous.vtx_offset; next->vtx_alloc = previous.vtx_alloc;
                next->idx_offset = previous.idx_offset; next->idx_alloc = previous.idx_alloc;
            }
        } else id = scene_mesh_add(s, key, true);
        if (id < 0) { free(sig); return sg_fail(SG_ERROR, "out of memory"); }
        scene_mesh* m = &s->meshes[id];
        if (!replacing && scene_mesh_file_pending(s, e)) {
            /* the file is on its way (the web's staged download): an empty mesh until sg_scene_file_changed */
            scene_mesh_finalize(m);
            m->pending = true;
        } else if (scene_mesh_build(s, e, m) != SG_OK) {
            if (replacing) {
                scene_diag(s, "mesh '%s': %s (keeping previous mesh)", key, sg_last_error());
                scene_mesh_free_data(m);
                *m = previous; m->gen = s->load_gen;
                retained_previous = true;
                for (uint32_t k = 0; k < m->submesh_count; k++) {
                    uint32_t material = m->submeshes[k].material;
                    if (material < s->material_count) s->materials[material].gen = s->load_gen;
                }
                continue;
            }
            scene_diag(s, "mesh '%s': %s (mesh left empty)", key, sg_last_error());
            scene_mesh_free_data(m);
            scene_mesh_finalize(m);
        }
        if (replacing && m->virtual_file && (previous.skin || previous.skeleton != UINT32_MAX)) {
            /* The retained fallback uses the current instance pose. Changing a live skinned
               source into a rigid virtual mesh would invalidate that pose before publication. */
            scene_mesh_free_data(m);
            *m = previous; m->gen = s->load_gen;
            free(sig);
            return sg_fail(SG_ERROR_INVALID_ARG, "virtual geometry '%s': replace a skinned source after unloading it, or use an independent rigid render mesh", key);
        }
        /* a glTF skin brings a skeleton and clips: register them (keyed by the mesh / "<mesh>/<animation>") */
        if (m->import_skeleton) {
            scene_skeleton* sk = m->import_skeleton;
            m->import_skeleton = NULL;
            sk->from_json = true;
            int32_t sid = scene_skeleton_register(s, sk);   /* takes the arrays */
            free(sk);
            m = &s->meshes[id];
            m->skeleton = sid >= 0 ? (uint32_t)sid : UINT32_MAX;
            for (uint32_t k = 0; k < m->import_clip_count; k++) {
                scene_clip c = m->import_clips[k];
                c.skeleton = m->skeleton;
                c.from_json = true;
                if (sid < 0 || scene_clip_register(s, &c) < 0) scene_clip_free_data(&c);
            }
            free(m->import_clips);
            m->import_clips = NULL;
            m->import_clip_count = 0;
        }
        /* materials embedded in the asset become "<mesh>#<k>" materials */
        for (uint32_t k = 0; k < m->submesh_count; k++) {
            int32_t am = m->submeshes[k].asset_material;
            if (am < 0 || (uint32_t)am >= m->asset_mat_count) continue;
            char mkey[SCENE_KEY_MAX + 16];
            snprintf(mkey, sizeof mkey, "%.100s#%d", key, am);
            int32_t mid = scene_material_add(s, mkey, true);
            if (mid < 0) continue;
            m = &s->meshes[id];   /* (no realloc of meshes here, but stay safe) */
            m->submeshes[k].material = (uint32_t)mid;
        }
        sg_result r = scene_mesh_upload(s, (uint32_t)id);
        if (r) {
            scene_vg_detach(s, (uint32_t)id);
            scene_mesh_free_data(m);
            if (replacing) { *m = previous; m->gen = s->load_gen; }
            free(sig);
            return r;
        }
        if (replacing) {
            if (m->virtual_asset && !previous.virtual_asset && previous.uploaded) {
                /* Keep the original GPU allocation and its CPU source available to repacking
                   until the virtual root cut is published in the same table-flush transaction. */
                m->legacy_fallback = malloc(sizeof *m->legacy_fallback);
                if (!m->legacy_fallback) {
                    scene_vg_detach(s, (uint32_t)id);
                    scene_mesh_free_data(m);
                    *m = previous; m->gen = s->load_gen;
                    free(sig);
                    return sg_fail(SG_ERROR, "out of memory retaining previous render mesh");
                }
                *m->legacy_fallback = previous;
                memset(&previous, 0, sizeof previous);
            } else if (m->virtual_asset && previous.legacy_fallback) {
                m->legacy_fallback = previous.legacy_fallback;
                previous.legacy_fallback = NULL;
            }
            if (m->virtual_asset) m->virtual_published_asset = previous.virtual_published_asset;
            scene_vg_replace(s, (uint32_t)id, previous.virtual_asset);
            scene_mesh_free_data(&previous);
        }
        /* The virtual directory needs material IDs during attachment, but replacing their
           values must wait until loading and fallback retention have succeeded. A rejected
           mesh replacement keeps the previous geometry and its embedded material values. */
        for (uint32_t k = 0; k < m->submesh_count; k++) {
            int32_t am = m->submeshes[k].asset_material;
            if (am < 0 || (uint32_t)am >= m->asset_mat_count) continue;
            char mkey[SCENE_KEY_MAX + 16];
            snprintf(mkey, sizeof mkey, "%.100s#%d", key, am);
            int32_t mid = scene_material_find(s, mkey);
            if (mid < 0 || (uint32_t)mid != m->submeshes[k].material) continue;
            const scene_asset_material* a = &m->asset_mats[am];
            gpu_material* g = &s->materials[mid].gpu;
            memset(g, 0, sizeof *g);
    g->normal_texture = g->orm_texture = g->emissive_texture = -1;
            memcpy(g->color, a->color, 16);
            g->roughness = a->roughness;
            g->metallic = a->metallic;
            g->texture = a->texture[0] ? scene_texture_find(s, SCENE_TEX_BASE, a->texture) : -1;
            g->normal_texture = a->normal_texture[0] ? scene_texture_find(s, SCENE_TEX_NORMAL, a->normal_texture) : -1;
            g->orm_texture = a->orm_texture[0] ? scene_texture_find(s, SCENE_TEX_ORM, a->orm_texture) : -1;
            memcpy(g->emissive, a->emissive, 12);
            g->emissive_texture = a->emissive_texture[0] ? scene_texture_find(s, SCENE_TEX_BASE, a->emissive_texture) : -1;
        }
    }
    free(s->mesh_signature);
    s->mesh_signature = retained_previous ? NULL : sig;
    if (retained_previous) free(sig);
    s->pending_meshes = 0;
    for (uint32_t i = 0; i < s->mesh_count; i++) if (s->meshes[i].alive && s->meshes[i].pending) s->pending_meshes++;
    if (s->pending_meshes) sg_log(s->ctx, SG_LOG_INFO, "scene: %u model(s) are on their way (empty files): shown when they arrive", s->pending_meshes);
    return SG_OK;
}

/* A mesh whose file was on its way at load (scene_mesh.pending) and is there now: built into its own slot, so every
   entity that names it shows it from the next render. Rigid meshes only: a skin's joints and clips are part of the
   shaders' text (scene_glsl_dir), so a skinned model has to be there from the start. */
static sg_result mesh_arrived(sg_scene* s, uint32_t id, const cJSON* e)
{
    scene_mesh empty = s->meshes[id];
    scene_mesh* m = &s->meshes[id];
    const char* key = empty.key;
    scene_mesh built;
    memset(&built, 0, sizeof built);
    snprintf(built.key, sizeof built.key, "%s", key);
    built.skeleton = UINT32_MAX;
    built.alive = built.from_json = true;
    built.gen = empty.gen;
    built.vtx_offset = empty.vtx_offset; built.vtx_alloc = empty.vtx_alloc;
    built.idx_offset = empty.idx_offset; built.idx_alloc = empty.idx_alloc;
    if (scene_mesh_build(s, e, &built) != SG_OK) {
        scene_diag(s, "mesh '%s': %s (mesh left empty)", key, sg_last_error());
        sg_log(s->ctx, SG_LOG_WARN, "scene: mesh '%s' arrived but can't be loaded: %s", key, sg_last_error());
        scene_mesh_free_data(&built);
        return SG_ERROR;
    }
    if (built.import_skeleton || built.skin) {
        sg_log(s->ctx, SG_LOG_WARN, "scene: mesh '%s' is skinned: it has to be there when the game starts (left empty)", key);
        if (built.import_skeleton) { scene_skeleton_free_data(built.import_skeleton); free(built.import_skeleton); built.import_skeleton = NULL; }
        for (uint32_t k = 0; k < built.import_clip_count; k++) scene_clip_free_data(&built.import_clips[k]);
        free(built.import_clips); built.import_clips = NULL; built.import_clip_count = 0;
        scene_mesh_free_data(&built);
        return SG_ERROR;
    }
    scene_mesh_free_data(m);
    *m = built;
    /* materials embedded in the asset become "<mesh>#<k>" materials, as load_meshes makes them */
    for (uint32_t k = 0; k < m->submesh_count; k++) {
        int32_t am = m->submeshes[k].asset_material;
        if (am < 0 || (uint32_t)am >= m->asset_mat_count) continue;
        char mkey[SCENE_KEY_MAX + 16];
        snprintf(mkey, sizeof mkey, "%.100s#%d", key, am);
        int32_t mid = scene_material_add(s, mkey, true);
        if (mid < 0) continue;
        m = &s->meshes[id];
        m->submeshes[k].material = (uint32_t)mid;
        const scene_asset_material* a = &m->asset_mats[am];
        gpu_material* g = &s->materials[mid].gpu;
        memset(g, 0, sizeof *g);
        g->normal_texture = g->orm_texture = g->emissive_texture = -1;
        memcpy(g->color, a->color, 16);
        g->roughness = a->roughness;
        g->metallic = a->metallic;
        g->texture = a->texture[0] ? scene_texture_find(s, SCENE_TEX_BASE, a->texture) : -1;
        g->normal_texture = a->normal_texture[0] ? scene_texture_find(s, SCENE_TEX_NORMAL, a->normal_texture) : -1;
        g->orm_texture = a->orm_texture[0] ? scene_texture_find(s, SCENE_TEX_ORM, a->orm_texture) : -1;
        memcpy(g->emissive, a->emissive, 12);
        g->emissive_texture = a->emissive_texture[0] ? scene_texture_find(s, SCENE_TEX_BASE, a->emissive_texture) : -1;
    }
    s->materials_dirty = true;
    s->late_textures = true;
    sg_result r = scene_mesh_upload(s, id);
    if (r) { sg_log(s->ctx, SG_LOG_WARN, "scene: mesh '%s' arrived but can't be uploaded: %s", key, sg_last_error()); return r; }
    /* (an entity's bounds and draws come from the mesh table, rebuilt by the next flush) */
    s->tables_dirty = s->draw_cap_dirty = true;
    return SG_OK;
}

/* sgpu.h sg_game_file_changed: path NULL ends a batch */
sg_result sg_scene_file_changed(sg_scene* s, const char* path)
{
    if (!s) return SG_OK;
    if (!path) {
        if (!s->late_textures) return SG_OK;
        s->late_textures = false;
        return scene_textures_sync(s);
    }
    if (!s->pending_meshes || !s->doc) return SG_OK;
    const cJSON* arr = cJSON_GetObjectItemCaseSensitive(s->doc, "meshes");
    uint32_t index = 0;
    const cJSON* e;
    cJSON_ArrayForEach(e, arr) {
        const char* name = jstr(e, "name");
        char key[SCENE_KEY_MAX], file[1024];
        if (name) snprintf(key, sizeof key, "%s", name); else snprintf(key, sizeof key, "mesh%u", index);
        index++;
        scene_mesh_gltf_path(s, e, file, sizeof file);
        if (!file[0] || _stricmp(file, path) != 0) continue;
        int32_t id = mesh_find(s, key);
        if (id < 0 || !s->meshes[id].pending) continue;
        if (sg_file_pending(file)) continue;   /* still empty */
        s->meshes[id].pending = false;
        s->pending_meshes--;
        mesh_arrived(s, (uint32_t)id, e);
    }
    return SG_OK;
}

static sg_result load_materials(sg_scene* s, const cJSON* doc)
{
    const cJSON* arr = cJSON_GetObjectItemCaseSensitive(doc, "materials");
    uint32_t count = 0;
    const cJSON* e;
    cJSON_ArrayForEach(e, arr) {
        const char* name = jstr(e, "name");
        char key[SCENE_KEY_MAX];
        if (name) snprintf(key, sizeof key, "%s", name); else snprintf(key, sizeof key, "material%u", count);
        count++;
        int32_t id = scene_material_add(s, key, true);
        if (id < 0) return sg_fail(SG_ERROR, "out of memory");
        gpu_material* g = &s->materials[id].gpu;
        g->normal_texture = g->orm_texture = g->emissive_texture = -1;
        memset(g, 0, sizeof *g);
    g->normal_texture = g->orm_texture = g->emissive_texture = -1;
        float a = 1.0f;
        g->color[0] = g->color[1] = g->color[2] = 0.8f;
        if (jcolor(e, "color", g->color, &a)) g->color[3] = a; else g->color[3] = 1.0f;
        g->color[3] = (float)jnum(e, "opacity", g->color[3]);
        float em[3] = { 0, 0, 0 };
        jcolor(e, "emissive", em, NULL);
        float es = (float)jnum(e, "emissiveIntensity", 1.0);
        for (int k = 0; k < 3; k++) g->emissive[k] = em[k] * es;
        g->roughness = (float)jnum(e, "roughness", 0.6);
        g->metallic = (float)jnum(e, "metallic", 0.0);
        g->flags = (jbool(e, "unlit", false) ? SCENE_MAT_UNLIT : 0) | (jbool(e, "alphaTest", false) ? SCENE_MAT_ALPHA_TEST : 0) |
                   (jbool(e, "translucent", false) ? SCENE_MAT_TRANSLUCENT : 0) | (jbool(e, "twoSided", false) ? SCENE_MAT_TWO_SIDED : 0);
        /* sprites: "billboard": "always" | "y" (true = always), "additive": true (implies translucent) */
        const cJSON* bb = cJSON_GetObjectItemCaseSensitive(e, "billboard");
        if (cJSON_IsTrue(bb) || (cJSON_IsString(bb) && strcmp(bb->valuestring, "always") == 0)) g->flags |= SCENE_MAT_BILLBOARD | SCENE_MAT_TWO_SIDED;
        else if (cJSON_IsString(bb) && strcmp(bb->valuestring, "y") == 0) g->flags |= SCENE_MAT_BILLBOARD_Y | SCENE_MAT_TWO_SIDED;
        if (jbool(e, "additive", false)) g->flags |= SCENE_MAT_ADDITIVE | SCENE_MAT_TRANSLUCENT;
        g->texture = -1;
        const char* tex = jstr(e, "texture");
        if (tex && *tex) {
            g->texture = scene_texture_from_file(s, SCENE_TEX_BASE, tex);
            if (g->texture < 0) scene_diag(s, "material '%s': can't load texture '%s'", key, tex);
        }
        /* the maps an imported material keeps (*.material.json): tangent-space normals, occlusion / roughness /
           metallic (glTF's ORM: R occlusion, G roughness, B metallic), emissive colour (engine2) */
        static const struct { const char* key; int kind; } maps[3] = { { "normalTexture", SCENE_TEX_NORMAL }, { "ormTexture", SCENE_TEX_ORM }, { "emissiveTexture", SCENE_TEX_BASE } };
        int32_t* slots[3] = { &g->normal_texture, &g->orm_texture, &g->emissive_texture };
        for (int k = 0; k < 3; k++) {
            const char* path = jstr(e, maps[k].key);
            if (!path || !*path) continue;
            *slots[k] = scene_texture_from_file(s, maps[k].kind, path);
            if (*slots[k] < 0) scene_diag(s, "material '%s': can't load %s '%s'", key, maps[k].key, path);
        }
        /* an emissive map without an emissive colour glows as authored */
        if (g->emissive_texture >= 0 && g->emissive[0] == 0 && g->emissive[1] == 0 && g->emissive[2] == 0)
            for (int k = 0; k < 3; k++) g->emissive[k] = es;
    }
    return SG_OK;
}

static void parse_direction(const cJSON* o, const char* key, float* out, const float* def)
{
    memcpy(out, def, 12);
    jvec(o, key, out, 3);
    if (v3_len(out) < 1e-6f) memcpy(out, def, 12);
    v3_norm(out);
}

static void load_lights(sg_scene* s, const cJSON* doc)
{
    const cJSON* arr = cJSON_GetObjectItemCaseSensitive(doc, "lights");
    s->light_count = 0;
    const cJSON* e;
    cJSON_ArrayForEach(e, arr) {
        if (s->light_count >= SCENE_MAX_LIGHTS) { scene_diag(s, "more than %u lights, extra lights ignored", SCENE_MAX_LIGHTS); break; }
        gpu_light* l = &s->lights[s->light_count];
        memset(l, 0, sizeof *l);
        const char* type = jstr(e, "type");
        uint32_t t = 0;
        if (type && strcmp(type, "spot") == 0) t = 1;
        else if (type && strcmp(type, "directional") == 0) t = 2;
        jvec(e, "position", l->position, 3);
        l->position[3] = (float)jnum(e, "range", 10.0);
        float col[3] = { 1, 1, 1 };
        jcolor(e, "color", col, NULL);
        float intensity = (float)jnum(e, "intensity", 1.0);
        for (int k = 0; k < 3; k++) l->color[k] = col[k] * intensity;
        l->color[3] = intensity;
        static const float down[3] = { 0, -1, 0 };
        parse_direction(e, "direction", l->direction, down);
        l->direction[3] = (float)t;
        /* cone half-angles in degrees: "angle" (outer) [+ "innerAngle"], or "outerAngle"/"innerAngle" */
        float outer = (float)jnum(e, "outerAngle", jnum(e, "angle", 30.0));
        float inner = (float)jnum(e, "innerAngle", outer * 0.8);
        if (outer < inner) outer = inner;
        l->spot[0] = cosf(inner * 3.14159265f / 180.0f);
        l->spot[1] = cosf(outer * 3.14159265f / 180.0f);
        s->light_count++;
    }
    s->lights_dirty = true;
}

/* environment (JSON scene or live API). live: directions are in the live world space. */
void scene_apply_environment(sg_scene* s, const cJSON* env, bool live)
{
    scene_env* v = &s->env;
    int32_t keep_skybox = v->skybox;
    memset(v, 0, sizeof *v);
    v->skybox = live ? keep_skybox : -1;
    static const float zen[3] = { 0.25f, 0.45f, 0.85f }, hor[3] = { 0.75f, 0.85f, 0.95f }, gnd[3] = { 0.35f, 0.32f, 0.30f };
    const cJSON* sky = jobj(env, "sky");
    float tmp[3];
    srgb_to_linear3(zen, v->sky_zenith); srgb_to_linear3(hor, v->sky_horizon); srgb_to_linear3(gnd, v->sky_ground);
    if (jcolor(sky, "zenith", tmp, NULL)) memcpy(v->sky_zenith, tmp, 12);
    if (jcolor(sky, "horizon", tmp, NULL)) memcpy(v->sky_horizon, tmp, 12);
    if (jcolor(sky, "ground", tmp, NULL)) memcpy(v->sky_ground, tmp, 12);
    if (jcolor(sky, "color", tmp, NULL)) { memcpy(v->sky_zenith, tmp, 12); memcpy(v->sky_horizon, tmp, 12); }
    if (jcolor(env, "sky_top", tmp, NULL)) memcpy(v->sky_zenith, tmp, 12);
    if (jcolor(env, "sky_horizon", tmp, NULL)) memcpy(v->sky_horizon, tmp, 12);
    if (jcolor(env, "sky_ground", tmp, NULL)) memcpy(v->sky_ground, tmp, 12);
    v->sky_intensity = (float)jnum(sky, "intensity", 1.0);

    const cJSON* sun = jobj(env, "sun");
    static const float def_dir[3] = { -0.4f, -0.8f, -0.45f };
    float dir[3];
    parse_direction(sun, "direction", dir, def_dir);
    if (live && cJSON_GetObjectItemCaseSensitive(sun, "direction")) {
        m3_mul_v(s->w_basis, dir, dir);
        v3_norm(dir);
    }
    for (int k = 0; k < 3; k++) v->sun_dir[k] = -dir[k];   /* stored towards the sun */
    float col[3] = { 1.0f, 0.89f, 0.69f };
    jcolor(sun, "color", col, NULL);
    float si = (float)jnum(sun, "intensity", 3.0);
    for (int k = 0; k < 3; k++) v->sun_color[k] = col[k] * si;
    v->sun_size_deg = (float)jnum(sun, "size", 0.6);
    v->shadows = jbool(sun, "shadows", true);
    const cJSON* sh = jobj(env, "shadows");
    v->shadow_distance = (float)jnum(sh, "distance", 60.0);
    v->shadow_bias = (float)jnum(sh, "bias", 0.05);
    v->shadow_normal_bias = (float)jnum(sh, "normalBias", 0.04);
    v->shadow_softness = (float)jnum(sh, "softness", 1.0);
    v->shadow_strength = (float)jnum(sh, "strength", 1.0);
    if (sh && cJSON_GetObjectItemCaseSensitive(sh, "enabled")) v->shadows = jbool(sh, "enabled", true);

    const cJSON* amb = cJSON_GetObjectItemCaseSensitive(env, "ambient");
    float ac[3];
    srgb_to_linear3((float[3]){ 0.55f, 0.62f, 0.72f }, ac);
    float ai = 0.6f;
    if (cJSON_IsObject(amb)) { jcolor(amb, "color", ac, NULL); ai = (float)jnum(amb, "intensity", ai); }
    else if (cJSON_IsArray(amb) || cJSON_IsString(amb)) { jcolor(env, "ambient", ac, NULL); ai = 1.0f; }   /* final linear radiance */
    else if (cJSON_IsNumber(amb)) ai = (float)amb->valuedouble;
    for (int k = 0; k < 3; k++) v->ambient[k] = ac[k] * ai;

    const cJSON* fog = jobj(env, "fog");
    v->fog = fog != NULL && jbool(fog, "enabled", true);
    memcpy(v->fog_color, v->sky_horizon, 12);
    jcolor(fog, "color", v->fog_color, NULL);
    v->fog_density = (float)jnum(fog, "density", 0.01);
    v->fog_start = (float)jnum(fog, "start", 0.0);
    v->fog_height_falloff = (float)jnum(fog, "heightFalloff", 0.0);
    v->exposure = (float)jnum(env, "exposure", 1.0);
    /* "tonemap": "aces" (default) or "agx"; "autoExposure": { enabled, key, minEv, maxEv, speedUp, speedDown }.
       SGPU_TONEMAP=aces|agx and SGPU_AUTO_EXPOSURE=0|1 override the scene (A/B captures). */
    const cJSON* tm = cJSON_GetObjectItemCaseSensitive(env, "tonemap");
    v->tonemap = cJSON_IsString(tm) && strcmp(tm->valuestring, "agx") == 0 ? 1 : 0;
    v->tonemap_saturation = (float)jnum(env, "tonemapSaturation", 1.12);
    const char* tm_env = getenv("SGPU_TONEMAP");
    if (tm_env && tm_env[0]) v->tonemap = strcmp(tm_env, "agx") == 0 ? 1 : 0;
    const cJSON* ae = jobj(env, "autoExposure");
    v->auto_exposure = ae != NULL && jbool(ae, "enabled", true);
    v->ae_key = fmaxf((float)jnum(ae, "key", 0.28), 0.001f);
    v->ae_min_ev = (float)jnum(ae, "minEv", -2.0);
    v->ae_max_ev = (float)jnum(ae, "maxEv", 2.0);
    v->ae_speed_up = fmaxf((float)jnum(ae, "speedUp", 1.2), 0.0f);
    v->ae_speed_down = fmaxf((float)jnum(ae, "speedDown", 2.5), 0.0f);
    /* the share of a darker-than-authored scene's gap that exposure lifts back (1: all; below 1 dusk and storms stay dark) */
    v->ae_dark_adapt = fminf(fmaxf((float)jnum(ae, "darkAdapt", 1.0), 0.0f), 1.0f);
    const char* ae_env = getenv("SGPU_AUTO_EXPOSURE");
    if (ae_env && ae_env[0]) v->auto_exposure = ae_env[0] == '1';
    const cJSON* bloom = jobj(env, "bloom");
    v->bloom = jbool(bloom, "enabled", false);
    v->bloom_intensity = fminf(fmaxf((float)jnum(bloom, "intensity", 0.08), 0.0f), 2.0f);
    v->bloom_threshold = fminf(fmaxf((float)jnum(bloom, "threshold", 1.0), 0.0f), 64.0f);
    v->bloom_knee = fminf(fmaxf((float)jnum(bloom, "knee", 0.5), 0.0f), 64.0f);
    const cJSON* sb = cJSON_GetObjectItemCaseSensitive(env, "skybox");
    if (cJSON_IsNumber(sb)) v->skybox = (int32_t)sb->valuedouble;
    else if (cJSON_IsString(sb) && sb->valuestring[0]) v->skybox = scene_texture_from_file(s, SCENE_TEX_BASE, sb->valuestring);
    else if (cJSON_IsNull(sb)) v->skybox = -1;
    v->skybox_intensity = (float)jnum(env, "skyboxIntensity", 1.0);
    s->env_base = *v;
    s->env_sun_from_light = false;
}

static void load_camera(sg_scene* s, const cJSON* doc)
{
    const cJSON* cam = jobj(doc, "camera");
    scene_camera_desc* c = &s->camera;
    memset(c, 0, sizeof *c);
    c->position[1] = 2; c->position[2] = 6;
    jvec(cam, "position", c->position, 3);
    float q[4] = { 0, 0, 0, 1 };
    if (jvec(cam, "rotation", q, 4) == 4) {
        float l = sqrtf(q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]);
        if (l > 1e-6f) { for (int k = 0; k < 4; k++) c->rotation[k] = q[k] / l; c->has_rotation = true; }
    }
    jvec(cam, "target", c->target, 3);
    c->fov_deg = (float)jnum(cam, "fov", 60.0);
    c->znear = (float)jnum(cam, "near", 0.1);
    c->zfar = (float)jnum(cam, "far", 1000.0);
    const char* type = jstr(cam, "type");
    c->ortho = type && strcmp(type, "orthographic") == 0;
    c->ortho_size = (float)jnum(cam, "size", 5.0);
    jvec(cam, "shift", c->shift, 2);
}

/* sg_camera starts as the scene file camera with enabled = 0; re-initialised only when the camera JSON changes so
   editor edits don't steal the view from a running game. */
static sg_result init_gpu_camera(sg_scene* s, const cJSON* doc)
{
    const cJSON* cam = cJSON_GetObjectItemCaseSensitive(doc, "camera");
    char* sig = cam ? cJSON_PrintUnformatted(cam) : NULL;
    if (!sig) sig = calloc(1, 1);
    if (!sig) return sg_fail(SG_ERROR, "out of memory");
    if (s->camera_gpu.buffer && s->camera_signature && strcmp(sig, s->camera_signature) == 0) { free(sig); return SG_OK; }
    free(s->camera_signature);
    s->camera_signature = sig;
    sg_result r = SG_OK;
    if (!s->camera_gpu.buffer) r = sg_buffer_create(s->ctx, SCENE_CAMERA_BYTES, 0, SG_MEM_GPU, &s->camera_gpu);
    if (!r) {   /* view cameras off, no marked views (gameplay enables them again) */
        static const uint8_t zero[SCENE_CAMERA_BYTES - sizeof(gpu_camera)];
        r = sg_immediate_upload(s->ctx, &s->camera_gpu, sizeof(gpu_camera), zero, sizeof zero);
    }
    if (r) return r;
    const scene_camera_desc* c = &s->camera;
    gpu_camera g = { .position = { c->position[0], c->position[1], c->position[2], 0.0f },
        .rotation = { 0, 0, 0, 1 }, .params = { c->fov_deg, c->znear, c->zfar, 0 },
        .chart_up = { 0, 0, 0, c->shift[0] }, .chart_forward = { 0, 0, 0, c->shift[1] } };
    if (c->has_rotation) memcpy(g.rotation, c->rotation, 16);
    else {
        float v[16], inv[16], m3[9];
        static const float up[3] = { 0, 1, 0 };
        float tgt[3] = { c->target[0], c->target[1], c->target[2] }, d[3];
        v3_sub(tgt, c->position, d);
        if (v3_len(d) < 1e-6f) tgt[2] -= 1.0f;
        m4_look_at(v, c->position, tgt, up);
        m4_invert(v, inv);
        for (int col = 0; col < 3; col++) for (int row = 0; row < 3; row++) m3[col * 3 + row] = inv[col * 4 + row];
        m3_to_quat(m3, g.rotation);
    }
    return sg_immediate_upload(s->ctx, &s->camera_gpu, 0, &g, sizeof g);
}

static uint32_t resolve_ref(sg_scene* s, const cJSON* v, bool mesh)
{
    if (cJSON_IsNumber(v)) {
        int64_t i = (int64_t)v->valuedouble;
        uint32_t n = mesh ? s->mesh_count : s->material_count;
        if (i < 0 || i >= (int64_t)n) return UINT32_MAX;
        return (mesh ? s->meshes[i].alive : s->materials[i].alive) ? (uint32_t)i : UINT32_MAX;
    }
    if (cJSON_IsString(v)) {
        int32_t i = mesh ? mesh_find(s, v->valuestring) : scene_material_find(s, v->valuestring);
        return i >= 0 ? (uint32_t)i : UINT32_MAX;
    }
    return UINT32_MAX;
}

/* one document entity (an item of "entities", kept: the record points into it) */
/* gpu_rows: the instance buffer as the GPU has it (a reload of the document while the game runs), else NULL */
static sg_result load_entity(sg_scene* s, cJSON* e, const gpu_instance* gpu_rows)
{
    uint32_t id = (uint32_t)jnum(e, "id", 0);
    bool created = false;
    scene_entity_rec* rec = scene_entity_upsert(s, id, &created);
    if (!rec) return sg_fail(SG_ERROR, "out of memory");
    sg_scene_entity* p = &rec->pub;
    float was[10];
    memcpy(was, p->position, 12); memcpy(was + 3, p->rotation, 16); memcpy(was + 6 + 1, p->scale, 12);
    const char* name = jstr(e, "name");
    copy_name(rec->name, name ? name : "");
    p->name = rec->name;
    memset(p->position, 0, 12);
    p->rotation[0] = p->rotation[1] = p->rotation[2] = 0; p->rotation[3] = 1.0f;
    p->scale[0] = p->scale[1] = p->scale[2] = 1.0f;
    jvec(e, "position", p->position, 3);
    float q[4] = { 0, 0, 0, 1 };
    if (jvec(e, "rotation", q, 4) == 4) {
        float l = sqrtf(q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]);
        if (l > 1e-8f) for (int k = 0; k < 4; k++) p->rotation[k] = q[k] / l;
    }
    jvec(e, "scale", p->scale, 3);
    /* A structural edit while playing (the editor sends its whole document): an entity whose transform the document did
       not change keeps the one the game gave it (physics, components) on the GPU instead of snapping back to the
       document's. The CPU record keeps the document's: physics rebuilds bodies from it on a reset, and sg_game_reset
       after sg_game_set_scene_json must put everything back (the web playground's Reset). */
    const gpu_instance* keep = NULL;
    if (!created && gpu_rows && p->slot < s->capacity && !(p->slot >= s->inst_dirty.lo && p->slot < s->inst_dirty.hi)) {
        float now[10];
        memcpy(now, p->position, 12); memcpy(now + 3, p->rotation, 16); memcpy(now + 7, p->scale, 12);
        if (memcmp(now, was, sizeof now) == 0 && gpu_rows[p->slot].entity_id == id) keep = &gpu_rows[p->slot];
    }
    float tint[4] = { 1, 1, 1, 1 };
    rec->tint = 0;
    if (jcolor(e, "tint", tint, &tint[3])) { rec->tint = pack_unorm4(tint); if (!rec->tint) rec->tint = 0x01000000u; }
    const cJSON* mv = cJSON_GetObjectItemCaseSensitive(e, "mesh");
    p->mesh = resolve_ref(s, mv, true);
    if (mv && p->mesh == UINT32_MAX) scene_diag(s, "entity %u '%s': unknown mesh", id, rec->name);
    const cJSON* matv = cJSON_GetObjectItemCaseSensitive(e, "material");
    p->material = resolve_ref(s, matv, false);
    if (matv && p->material == UINT32_MAX) scene_diag(s, "entity %u '%s': unknown material", id, rec->name);
    p->json = e;
    p->body = jobj(e, "body");
    uint32_t flags = SG_INSTANCE_ALIVE;
    bool enabled = jbool(e, "enabled", true);   /* a disabled GameObject: not drawn, its components don't run */
    if (enabled && jbool(e, "visible", true) && p->mesh != UINT32_MAX) flags |= SG_INSTANCE_VISIBLE;
    if (enabled && jbool(e, "castShadows", true)) flags |= SG_INSTANCE_SHADOW;
    const char* bt = p->body ? jstr(p->body, "type") : NULL;
    if (bt && (strcmp(bt, "dynamic") == 0 || strcmp(bt, "kinematic") == 0)) flags |= SG_INSTANCE_DYNAMIC;
    p->flags = flags;
    scene_entity_write(s, rec);
    if (keep) {   /* the GPU's transform goes back up with the record (position.w and scale.w are not transform) */
        gpu_instance* g = &s->inst[p->slot];
        memcpy(g->position, keep->position, 12);
        memcpy(g->rotation, keep->rotation, 16);
        memcpy(g->scale, keep->scale, 12);
    }
    /* "animation": { "clip": name, "speed": 1, "loop": true, "time": 0 } starts GPU playback on a skinned entity */
    const cJSON* an = jobj(e, "animation");
    if (an && rec->palette_count) {
        const cJSON* cv = cJSON_GetObjectItemCaseSensitive(an, "clip");
        int32_t clip = cJSON_IsString(cv) ? scene_clip_find(s, rec->skin_skeleton, cv->valuestring)
                     : cJSON_IsNumber(cv) ? (int32_t)cv->valuedouble : -1;
        if (clip < 0) scene_diag(s, "entity %u '%s': unknown animation clip", id, rec->name);
        else scene_anim_play(s, p->slot, (uint32_t)clip, (float)jnum(an, "time", 0.0), (float)jnum(an, "speed", 1.0),
                             jbool(an, "loop", true) ? 1u : 0u, 0.0f, (float)jnum(an, "weight", 1.0));
    }
    return SG_OK;
}

static sg_result load_entities(sg_scene* s, cJSON* doc)
{
    cJSON* arr = cJSON_GetObjectItemCaseSensitive(doc, "entities");
    /* "max_instances": reserve instance slots beyond the scene's own entities, for instances gameplay creates on the
       GPU (e.g. thousands of spawned physics bodies). Slots past the entities stay free (flags 0) until used. */
    double pool = jnum(doc, "gpu_instances", 0);
    if (pool > 0 && pool <= 1 << 22) {
        sg_result pr = scene_set_gpu_pool(s, (uint32_t)pool);
        if (pr != SG_OK) return pr;
    }
    double reserve = jnum(doc, "max_instances", 0);
    if (reserve > 0 && reserve <= 1 << 22) {
        sg_result rr = scene_ensure_capacity(s, (uint32_t)reserve);
        if (rr != SG_OK) return rr;
    }
    /* ids: explicit, else assigned above the max (written back into the document so they stay stable) */
    uint32_t max_id = 0;
    cJSON* e;
    cJSON_ArrayForEach(e, arr) {
        double id = jnum(e, "id", 0);
        if (id >= 1 && id <= 4294967295.0 && (uint32_t)id > max_id) max_id = (uint32_t)id;
    }
    for (uint32_t i = 0; i < s->entity_count; i++) if (s->entities[i].pub.id > max_id && !s->entities[i].pub.json) max_id = s->entities[i].pub.id;
    /* JSON entities not in the new document are removed; the others keep their slots */
    uint32_t* keep = calloc((size_t)(cJSON_GetArraySize(arr) + 1), 4);
    if (!keep) return sg_fail(SG_ERROR, "out of memory");
    uint32_t nkeep = 0;
    cJSON_ArrayForEach(e, arr) {
        double idv = jnum(e, "id", 0);
        uint32_t id = (idv >= 1 && idv <= 4294967295.0) ? (uint32_t)idv : 0;
        bool dup = false;
        for (uint32_t k = 0; id && k < nkeep; k++) if (keep[k] == id) dup = true;
        if (dup) scene_diag(s, "entity id %u used twice; reassigned", id);
        if (!id || dup) {
            id = ++max_id;
            cJSON_DeleteItemFromObjectCaseSensitive(e, "id");
            cJSON_AddNumberToObject(e, "id", id);
        }
        keep[nkeep++] = id;
    }
    for (uint32_t i = s->entity_count; i > 0; i--) {
        scene_entity_rec* r = &s->entities[i - 1];
        if (!r->pub.json) continue;
        bool kept = false;
        for (uint32_t k = 0; k < nkeep && !kept; k++) kept = keep[k] == r->pub.id;
        if (!kept) scene_entity_remove(s, r->pub.id);
    }
    free(keep);
    sg_result res = scene_ensure_capacity(s, s->entity_count + (uint32_t)cJSON_GetArraySize(arr));
    if (res) return res;
    /* entities that stay: their transforms as the GPU has them now (one blocking read; only while a game has run) */
    gpu_instance* gpu_rows = NULL;
    if (s->entity_count && s->instances.buffer && s->capacity && s->frame_index > 0) {
        gpu_rows = malloc((size_t)s->capacity * sizeof *gpu_rows);
        if (gpu_rows && sg_immediate_download(s->ctx, &s->instances, 0, gpu_rows, (VkDeviceSize)s->capacity * sizeof *gpu_rows) != SG_OK) { free(gpu_rows); gpu_rows = NULL; }
    }
    cJSON_ArrayForEach(e, arr) {
        if (!cJSON_IsObject(e)) continue;
        sg_result er = load_entity(s, e, gpu_rows);
        if (er) { free(gpu_rows); return er; }
    }
    free(gpu_rows);
    s->draw_cap_dirty = true;
    return SG_OK;
}

static cJSON* float_array(const float* v, int n);

sg_result scene_clone_entity(sg_scene* s, uint32_t source, uint32_t count, uint32_t tag, const float* position, uint32_t* ids)
{
    if (!s || !count || !ids) return sg_fail(SG_ERROR_INVALID_ARG, "clone: invalid arguments");
    scene_entity_rec* src = NULL;
    for (uint32_t i = 0; i < s->entity_count && !src; i++) if (s->entities[i].pub.id == source) src = &s->entities[i];
    if (!src) return sg_fail(SG_ERROR_INVALID_ARG, "clone: no entity %u", source);
    if (!src->pub.json || !s->doc) return sg_fail(SG_ERROR_INVALID_ARG, "clone: entity %u is not from the scene document", source);
    cJSON* arr = cJSON_GetObjectItemCaseSensitive(s->doc, "entities");
    if (!cJSON_IsArray(arr)) return sg_fail(SG_ERROR, "clone: the scene document has no entities");
    if (count > (1u << 20) || s->entity_count + count > (1u << 22)) return sg_fail(SG_ERROR_INVALID_ARG, "clone: %u clones is too many", count);
    sg_result r = scene_ensure_capacity(s, s->entity_count + count);
    if (r) return r;
    /* the source's entry as it is now: its transform is the CPU's (the document's, or the editor's last set) */
    cJSON* proto = cJSON_Duplicate((const cJSON*)src->pub.json, 1);
    if (!proto) return sg_fail(SG_ERROR, "out of memory");
    const float* pos = position ? position : src->pub.position;
    cJSON_DeleteItemFromObjectCaseSensitive(proto, "position");
    cJSON_DeleteItemFromObjectCaseSensitive(proto, "rotation");
    cJSON_DeleteItemFromObjectCaseSensitive(proto, "scale");
    cJSON_DeleteItemFromObjectCaseSensitive(proto, "clone");
    cJSON_AddItemToObject(proto, "position", float_array(pos, 3));
    cJSON_AddItemToObject(proto, "rotation", float_array(src->pub.rotation, 4));
    cJSON_AddItemToObject(proto, "scale", float_array(src->pub.scale, 3));
    uint32_t max_id = 0;
    for (uint32_t i = 0; i < s->entity_count; i++) if (s->entities[i].pub.id > max_id) max_id = s->entities[i].pub.id;
    const cJSON* e;
    cJSON_ArrayForEach(e, arr) { double v = jnum(e, "id", 0); if (v >= 1 && v <= 4294967295.0 && (uint32_t)v > max_id) max_id = (uint32_t)v; }
    if (max_id > 4294967295u - count) { cJSON_Delete(proto); return sg_fail(SG_ERROR, "clone: no free entity ids"); }
    char name[160], base[96];
    snprintf(base, sizeof base, "%s", src->name[0] ? src->name : "clone");
    for (uint32_t k = 0; k < count; k++) {
        cJSON* c = k + 1 < count ? cJSON_Duplicate(proto, 1) : proto;
        if (!c) { r = sg_fail(SG_ERROR, "out of memory"); break; }
        if (c == proto) proto = NULL;   /* the last clone takes the prototype itself */
        uint32_t id = ++max_id;
        cJSON_DeleteItemFromObjectCaseSensitive(c, "id");
        cJSON_AddNumberToObject(c, "id", id);
        snprintf(name, sizeof name, "%s #%u", base, k + 1);
        cJSON_DeleteItemFromObjectCaseSensitive(c, "name");
        cJSON_AddStringToObject(c, "name", name);
        cJSON* info = cJSON_CreateObject();
        cJSON_AddNumberToObject(info, "source", source);
        cJSON_AddNumberToObject(info, "index", k);
        cJSON_AddNumberToObject(info, "tag", tag);
        cJSON_AddItemToObject(c, "clone", info);
        cJSON_AddItemToArray(arr, c);
        r = load_entity(s, c, NULL);
        if (r) break;
        ids[k] = id;   /* (src is not used past here: the record array may have moved) */
    }
    cJSON_Delete(proto);   /* NULL unless the loop stopped early */
    s->clone_gen++;
    s->draw_cap_dirty = true;
    return r;
}

sg_result sg_scene_load_json(sg_scene* s, const char* json, const char* base_dir)
{
    if (!s || !json) return sg_fail(SG_ERROR_INVALID_ARG, "sg_scene_load_json: null argument");
    cJSON* doc = cJSON_Parse(json);
    if (!doc || !cJSON_IsObject(doc)) {
        const char* at = cJSON_GetErrorPtr();
        cJSON_Delete(doc);
        return sg_fail(SG_ERROR_INVALID_ARG, "scene JSON parse error near: %.40s", at ? at : "?");
    }
    s->diag_len = 0;
    if (s->diagnostics) s->diagnostics[0] = 0;
    double schema = jnum(doc, "schema", 1);
    if (schema != 1) scene_diag(s, "unknown schema %g (expected 1); loading anyway", schema);
    snprintf(s->base_dir, sizeof s->base_dir, "%s", base_dir && *base_dir ? base_dir : ".");
    s->load_gen++;

    sg_result r = scene_vg_configure(s, doc);
    if (!r) r = load_materials(s, doc);
    if (!r) r = load_meshes(s, doc);
    if (!r) {
        /* sweep JSON meshes/materials that disappeared from the document */
        for (uint32_t i = 0; i < s->mesh_count; i++)
            if (s->meshes[i].alive && s->meshes[i].from_json && s->meshes[i].gen != s->load_gen) scene_mesh_release(s, i);
        /* Pending replacements can still render an older complete cut. Keep its materials
           alive until that geometry is retired, even if the replacement has fewer slots. */
        scene_vg_preserve_materials(s);
        for (uint32_t i = 0; i < s->mesh_count; i++) {
            scene_mesh* old = s->meshes[i].legacy_fallback;
            if (!old) continue;
            for (uint32_t j = 0; j < old->submesh_count; j++) {
                uint32_t material = old->submeshes[j].material;
                if (material < s->material_count && s->materials[material].alive)
                    s->materials[material].gen = s->load_gen;
            }
        }
        for (uint32_t i = 1; i < s->material_count; i++)
            if (s->materials[i].alive && s->materials[i].from_json && s->materials[i].gen != s->load_gen) scene_material_release(s, i);
        r = scene_textures_sync(s);
    }
    if (!r) {
        load_lights(s, doc);
        scene_apply_environment(s, jobj(doc, "environment"), false);
        load_camera(s, doc);
        r = init_gpu_camera(s, doc);
    }
    if (!r) r = load_entities(s, doc);
    /* entities point into doc: keep it alive either way */
    cJSON_Delete(s->doc);
    s->doc = doc;
    if (!r) r = scene_flush_now(s);
    return r;
}

/* Removes the run-time clones (scene_clone_entity) from the scene and its document; their ids go to ids (up to max).
   Returns how many were removed. A reset starts the game over without them. */
uint32_t scene_remove_clones(sg_scene* s, uint32_t* ids, uint32_t max)
{
    if (!s || !s->doc) return 0;
    cJSON* arr = cJSON_GetObjectItemCaseSensitive(s->doc, "entities");
    uint32_t n = 0;
    cJSON* e = arr ? arr->child : NULL;
    while (e) {
        cJSON* next = e->next;
        if (cJSON_IsObject(cJSON_GetObjectItemCaseSensitive(e, "clone"))) {
            uint32_t id = (uint32_t)jnum(e, "id", 0);
            scene_entity_remove(s, id);
            cJSON_Delete(cJSON_DetachItemViaPointer(arr, e));
            if (ids && n < max) ids[n] = id;
            n++;
        }
        e = next;
    }
    if (n) { s->clone_gen++; s->draw_cap_dirty = true; }
    return n;
}

sg_result sg_scene_reset_gpu(sg_scene* s)
{
    if (!s || !s->doc) return sg_fail(SG_ERROR_INVALID_ARG, "null scene");
    free(s->camera_signature);
    s->camera_signature = NULL;   /* force re-init */
    sg_result r = init_gpu_camera(s, s->doc);
    if (r) return r;
    /* every document entity back where the document puts it: the CPU mirror may hold what the game gave it (a
       structural edit while playing keeps game-moved transforms, load_entity), and a reset starts from the document */
    for (uint32_t i = 0; i < s->entity_count; i++) {
        scene_entity_rec* rec = &s->entities[i];
        const cJSON* e = (const cJSON*)rec->pub.json;
        if (!e) continue;
        sg_scene_entity* p = &rec->pub;
        memset(p->position, 0, 12);
        p->rotation[0] = p->rotation[1] = p->rotation[2] = 0; p->rotation[3] = 1.0f;
        p->scale[0] = p->scale[1] = p->scale[2] = 1.0f;
        jvec(e, "position", p->position, 3);
        float q[4] = { 0, 0, 0, 1 };
        if (jvec(e, "rotation", q, 4) == 4) {
            float l = sqrtf(q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]);
            if (l > 1e-8f) for (int k = 0; k < 4; k++) p->rotation[k] = q[k] / l;
        }
        jvec(e, "scale", p->scale, 3);
        scene_entity_write(s, rec);
    }
    s->inst_dirty = (scene_dirty){ 0, s->capacity };
    s->pool_dirty = s->pool_size != 0;
    return scene_flush_now(s);
}

sg_result sg_scene_load_file(sg_scene* s, const char* path)
{
    if (!s || !path) return sg_fail(SG_ERROR_INVALID_ARG, "sg_scene_load_file: null argument");
    size_t size = 0;
    char* text = sg_read_file(path, &size);
    if (!text) return sg_fail(SG_ERROR_IO, "can't read scene file '%s'", path);
    char dir[1024];
    snprintf(dir, sizeof dir, "%s", path);
    char* slash = NULL;
    for (char* p = dir; *p; p++) if (*p == '/' || *p == '\\') slash = p;
    if (slash) *slash = 0; else snprintf(dir, sizeof dir, ".");
    sg_result r = sg_scene_load_json(s, text, dir);
    free(text);
    return r;
}

/* ------------------------------------------------------------------ serialize */

static cJSON* float_array(const float* v, int n)
{
    cJSON* a = cJSON_CreateArray();
    for (int i = 0; i < n; i++) {
        double d = v[i];
        d = floor(d * 1e6 + 0.5) / 1e6;   /* round to 1e-6 so files stay readable */
        cJSON_AddItemToArray(a, cJSON_CreateNumber(d));
    }
    return a;
}

static void replace_item(cJSON* obj, const char* key, cJSON* item)
{
    if (cJSON_GetObjectItemCaseSensitive(obj, key)) cJSON_ReplaceItemInObjectCaseSensitive(obj, key, item);
    else cJSON_AddItemToObject(obj, key, item);
}

char* sg_scene_to_json(sg_scene* s)
{
    if (!s || !s->doc) return NULL;
    if (s->inst_dirty.lo < s->inst_dirty.hi) scene_flush_now(s);
    gpu_instance* inst = s->capacity ? calloc(s->capacity, sizeof *inst) : NULL;
    if (inst && sg_immediate_download(s->ctx, &s->instances, 0, inst, (VkDeviceSize)s->capacity * sizeof *inst) != SG_OK) {
        free(inst);
        inst = NULL;
    }
    cJSON* doc = cJSON_Duplicate(s->doc, 1);
    if (!doc) { free(inst); return NULL; }
    if (!cJSON_GetObjectItemCaseSensitive(doc, "schema")) cJSON_AddNumberToObject(doc, "schema", 1);
    cJSON* arr = cJSON_GetObjectItemCaseSensitive(doc, "entities");
    cJSON* e;
    cJSON_ArrayForEach(e, arr) {
        uint32_t id = (uint32_t)jnum(e, "id", 0);
        const sg_scene_entity* ent = sg_scene_find_entity(s, id);
        if (!ent) continue;
        const float* pos = ent->position; const float* rot = ent->rotation; const float* scl = ent->scale;
        if (inst && inst[ent->slot].entity_id == id) {
            pos = inst[ent->slot].position; rot = inst[ent->slot].rotation; scl = inst[ent->slot].scale;
        }
        replace_item(e, "position", float_array(pos, 3));
        replace_item(e, "rotation", float_array(rot, 4));
        replace_item(e, "scale", float_array(scl, 3));
    }
    free(inst);
    char* out = cJSON_Print(doc);
    cJSON_Delete(doc);
    return out;
}

/* ------------------------------------------------------------------ entities (public) */

uint32_t sg_scene_entity_count(sg_scene* s) { return s ? s->entity_count : 0; }
const sg_scene_entity* sg_scene_entity_at(sg_scene* s, uint32_t i) { return s && i < s->entity_count ? &s->entities[i].pub : NULL; }
const sg_scene_entity* sg_scene_find_entity(sg_scene* s, uint32_t id)
{
    scene_entity_rec* e = s ? scene_entity_get(s, id) : NULL;
    return e ? &e->pub : NULL;
}

sg_result sg_scene_set_transform(sg_scene* s, uint32_t id, const float* pos, const float* rot, const float* scale)
{
    if (!s) return sg_fail(SG_ERROR_INVALID_ARG, "null scene");
    scene_entity_rec* e = scene_entity_get(s, id);
    if (!e) return sg_fail(SG_ERROR_INVALID_ARG, "no entity %u", id);
    if (pos) memcpy(e->pub.position, pos, 12);
    if (rot) memcpy(e->pub.rotation, rot, 16);
    if (scale) memcpy(e->pub.scale, scale, 12);
    cJSON* j = (cJSON*)e->pub.json;
    if (j) {
        replace_item(j, "position", float_array(e->pub.position, 3));
        replace_item(j, "rotation", float_array(e->pub.rotation, 4));
        replace_item(j, "scale", float_array(e->pub.scale, 3));
    }
    scene_entity_write(s, e);
    return SG_OK;
}

uint32_t sg_scene_mesh_count(sg_scene* s) { return s ? s->mesh_count : 0; }
sg_result sg_scene_mesh_get(sg_scene* s, uint32_t i, sg_scene_mesh_data* out)
{
    if (!s || !out || i >= s->mesh_count || !s->meshes[i].alive) return sg_fail(SG_ERROR_INVALID_ARG, "bad mesh index %u", i);
    scene_mesh* m = &s->meshes[i];
    out->name = m->key;
    out->vertices = m->vertices; out->vertex_count = m->vertex_count;
    out->indices = m->indices; out->index_count = m->index_count;
    memcpy(out->aabb_min, m->bmin, 12);
    memcpy(out->aabb_max, m->bmax, 12);
    return SG_OK;
}

void sg_scene_get_gpu(sg_scene* s, sg_scene_gpu* o)
{
    memset(o, 0, sizeof *o);
    if (!s) return;
    o->instances = &s->instances; o->instance_capacity = s->capacity;
    o->meshes = &s->meshes_gpu; o->mesh_count = s->mesh_count;
    o->materials = &s->materials_gpu; o->material_count = s->material_count;
    o->lights = &s->lights_gpu; o->light_count = s->light_count;
    o->entity_map = &s->entity_map; o->entity_map_pairs = s->emap_pairs;
    o->vertices = &s->vertices; o->indices = &s->indices;
    o->camera = &s->camera_gpu;
    o->alloc = &s->pool_gpu; o->pool_base = s->pool_base; o->pool_size = s->pool_size;
}

uint32_t sg_scene_gameplay_binds(sg_scene* s, uint32_t base, sg_bind* b)
{
    memset(b, 0, 8 * sizeof *b);
    b[0].binding = base + 0; b[0].buffer = &s->instances; b[0].range = (VkDeviceSize)s->capacity * sizeof(gpu_instance);
    b[1].binding = base + 1; b[1].buffer = &s->meshes_gpu; b[1].range = (VkDeviceSize)(s->mesh_count ? s->mesh_count : 1) * sizeof(gpu_mesh);
    b[2].binding = base + 2; b[2].buffer = &s->materials_gpu; b[2].range = (VkDeviceSize)(s->material_count ? s->material_count : 1) * sizeof(gpu_material);
    b[3].binding = base + 3; b[3].buffer = &s->lights_gpu; b[3].range = (VkDeviceSize)(s->light_count ? s->light_count : 1) * sizeof(gpu_light);
    b[4].binding = base + 4; b[4].buffer = &s->entity_map; b[4].range = (VkDeviceSize)s->emap_pairs * 8;
    b[5].binding = base + 5; b[5].buffer = &s->camera_gpu; b[5].range = SCENE_CAMERA_BYTES;
    b[6].binding = base + 6; b[6].buffer = &s->pool_gpu;
    b[7].binding = base + 7; b[7].buffer = &s->skin_table;
    return 8;
}

/* ------------------------------------------------------------------ live world space */

void scene_set_space(sg_scene* s, uint32_t space)
{
    s->space = space;
    memset(s->w_basis, 0, sizeof s->w_basis);
    if (space == SG_SCENE_SPACE_SBOX) {
        /* s&box: inches, X forward, Y left, Z up  ->  meters, +Y up, -Z forward: (x, y, z) -> (-y, z, -x) * 0.0254 */
        s->w_scale = 0.0254f;
        s->w_basis[0 * 3 + 2] = -1.0f;   /* column x -> (0, 0, -1) */
        s->w_basis[1 * 3 + 0] = -1.0f;   /* column y -> (-1, 0, 0) */
        s->w_basis[2 * 3 + 1] = 1.0f;    /* column z -> (0, 1, 0) */
    } else {
        s->w_scale = 1.0f;
        s->w_basis[0] = s->w_basis[4] = s->w_basis[8] = 1.0f;
    }
    m3_to_quat(s->w_basis, s->w_quat);
    for (int i = 0; i < 9; i++) s->w_perm_abs[i] = fabsf(s->w_basis[i]);
    m4_identity(s->w_matrix);
    for (int c = 0; c < 3; c++) for (int r = 0; r < 3; r++) s->w_matrix[c * 4 + r] = s->w_basis[c * 3 + r] * s->w_scale;
    m4_invert(s->w_matrix, s->w_inverse);
}
