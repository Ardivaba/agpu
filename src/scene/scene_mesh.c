/* scene_mesh.c — mesh building (primitives, glTF 2.0 via cgltf, Wavefront OBJ) and the material texture cache. */
#include "scene_internal.h"
#include "game/module.h"   /* sg_project_scene_entry */

#include <stdio.h>
#include <stdlib.h>
#include <ctype.h>

#if defined(__clang__) || defined(__GNUC__)
#  pragma GCC diagnostic push
#  pragma GCC diagnostic ignored "-Wunused-function"
#  pragma GCC diagnostic ignored "-Wunused-but-set-variable"
#  pragma GCC diagnostic ignored "-Wsign-compare"
#  pragma GCC diagnostic ignored "-Wmissing-field-initializers"
#endif
#define CGLTF_IMPLEMENTATION
#include "../../third_party/cgltf/cgltf.h"
/* private copy of stb_image (static functions) so we never clash with another module's implementation */
#define STB_IMAGE_STATIC
#define STB_IMAGE_IMPLEMENTATION
#define STBI_NO_STDIO_DEPRECATION
#include "../../third_party/stb/stb_image.h"
#if defined(__clang__) || defined(__GNUC__)
#  pragma GCC diagnostic pop
#endif

#define PI_F 3.14159265358979f

/* ------------------------------------------------------------------ builder */

typedef struct mesh_builder {
    float* v; uint32_t vn, vcap;
    uint32_t* i; uint32_t in, icap;
    bool oom;
} mesh_builder;

static uint32_t mb_vertex(mesh_builder* b, float px, float py, float pz, float nx, float ny, float nz, float u, float v)
{
    if (b->vn == b->vcap) {
        uint32_t cap = b->vcap ? b->vcap * 2 : 256;
        float* p = realloc(b->v, (size_t)cap * 32);
        if (!p) { b->oom = true; return 0; }
        b->v = p; b->vcap = cap;
    }
    float* d = b->v + (size_t)b->vn * 8;
    d[0] = px; d[1] = py; d[2] = pz; d[3] = nx; d[4] = ny; d[5] = nz; d[6] = u; d[7] = v;
    return b->vn++;
}
static void mb_index(mesh_builder* b, uint32_t a)
{
    if (b->in == b->icap) {
        uint32_t cap = b->icap ? b->icap * 2 : 512;
        uint32_t* p = realloc(b->i, (size_t)cap * 4);
        if (!p) { b->oom = true; return; }
        b->i = p; b->icap = cap;
    }
    b->i[b->in++] = a;
}
static void mb_tri(mesh_builder* b, uint32_t a, uint32_t c, uint32_t d) { mb_index(b, a); mb_index(b, c); mb_index(b, d); }

static sg_result mb_finish(mesh_builder* b, scene_mesh* m)
{
    if (b->oom) { free(b->v); free(b->i); return sg_fail(SG_ERROR, "out of memory"); }
    m->vertices = b->v; m->vertex_count = b->vn;
    m->indices = b->i; m->index_count = b->in;
    scene_mesh_finalize(m);
    return SG_OK;
}

/* quad with normal n = u x v, half extents hu/hv, CCW seen from the front */
static void mb_quad(mesh_builder* b, const float* c, const float* n, const float* u, const float* v, float hu, float hv, float uvu, float uvv)
{
    uint32_t base = b->vn;
    static const float s[4][2] = { { -1, -1 }, { 1, -1 }, { 1, 1 }, { -1, 1 } };
    for (int k = 0; k < 4; k++) {
        float p[3];
        for (int a = 0; a < 3; a++) p[a] = c[a] + u[a] * hu * s[k][0] + v[a] * hv * s[k][1];
        mb_vertex(b, p[0], p[1], p[2], n[0], n[1], n[2], (s[k][0] * 0.5f + 0.5f) * uvu, (0.5f - s[k][1] * 0.5f) * uvv);
    }
    mb_tri(b, base, base + 1, base + 2);
    mb_tri(b, base, base + 2, base + 3);
}

static void build_box(mesh_builder* b, const float* size)
{
    float h[3] = { size[0] * 0.5f, size[1] * 0.5f, size[2] * 0.5f };
    /* n, u, v with u x v = n */
    static const float faces[6][3][3] = {
        { { 1, 0, 0 }, { 0, 0, -1 }, { 0, 1, 0 } },
        { { -1, 0, 0 }, { 0, 0, 1 }, { 0, 1, 0 } },
        { { 0, 0, 1 }, { 1, 0, 0 }, { 0, 1, 0 } },
        { { 0, 0, -1 }, { -1, 0, 0 }, { 0, 1, 0 } },
        { { 0, 1, 0 }, { 1, 0, 0 }, { 0, 0, -1 } },
        { { 0, -1, 0 }, { 1, 0, 0 }, { 0, 0, 1 } },
    };
    for (int f = 0; f < 6; f++) {
        const float* n = faces[f][0]; const float* u = faces[f][1]; const float* v = faces[f][2];
        float c[3] = { n[0] * h[0], n[1] * h[1], n[2] * h[2] };
        float hu = fabsf(u[0]) * h[0] + fabsf(u[1]) * h[1] + fabsf(u[2]) * h[2];
        float hv = fabsf(v[0]) * h[0] + fabsf(v[1]) * h[1] + fabsf(v[2]) * h[2];
        mb_quad(b, c, n, u, v, hu, hv, 1, 1);
    }
}

/* Surface of revolution around +Y. rings: (radius, y, normal radial, normal y, v) from top to bottom. */
typedef struct lathe_ring { float r, y, nr, ny, v; } lathe_ring;
static void build_lathe(mesh_builder* b, const lathe_ring* rings, uint32_t nrings, uint32_t segs)
{
    uint32_t base = b->vn;
    for (uint32_t i = 0; i < nrings; i++)
        for (uint32_t j = 0; j <= segs; j++) {
            float phi = (float)j / (float)segs * 2.0f * PI_F;
            float sp = sinf(phi), cp = cosf(phi);
            mb_vertex(b, rings[i].r * sp, rings[i].y, rings[i].r * cp, rings[i].nr * sp, rings[i].ny, rings[i].nr * cp,
                      (float)j / (float)segs, rings[i].v);
        }
    for (uint32_t i = 0; i + 1 < nrings; i++)
        for (uint32_t j = 0; j < segs; j++) {
            uint32_t a = base + i * (segs + 1) + j, c = a + segs + 1;
            mb_tri(b, a, c, c + 1);
            mb_tri(b, a, c + 1, a + 1);
        }
}

static void build_sphere(mesh_builder* b, float radius, uint32_t segs, uint32_t rings_n)
{
    lathe_ring* rings = malloc(sizeof *rings * (rings_n + 1));
    if (!rings) { b->oom = true; return; }
    for (uint32_t i = 0; i <= rings_n; i++) {
        float th = (float)i / (float)rings_n * PI_F;
        rings[i] = (lathe_ring){ radius * sinf(th), radius * cosf(th), sinf(th), cosf(th), (float)i / (float)rings_n };
    }
    build_lathe(b, rings, rings_n + 1, segs);
    free(rings);
}

static void build_capsule(mesh_builder* b, float radius, float height, uint32_t segs, uint32_t hemi)
{
    float half = height * 0.5f - radius;
    if (half < 0) half = 0;
    lathe_ring* rings = malloc(sizeof *rings * (2 * hemi + 2));
    if (!rings) { b->oom = true; return; }
    uint32_t n = 0;
    float total = 2 * half + PI_F * radius;
    for (uint32_t i = 0; i <= hemi; i++) {
        float th = (float)i / (float)hemi * PI_F * 0.5f;
        float y = half + radius * cosf(th);
        rings[n++] = (lathe_ring){ radius * sinf(th), y, sinf(th), cosf(th), (radius * th) / total };
    }
    for (uint32_t i = 0; i <= hemi; i++) {
        float th = PI_F * 0.5f + (float)i / (float)hemi * PI_F * 0.5f;
        float y = -half + radius * cosf(th);
        rings[n++] = (lathe_ring){ radius * sinf(th), y, sinf(th), cosf(th), (2 * half + radius * th) / total };
    }
    build_lathe(b, rings, n, segs);
    free(rings);
}

static void build_disc(mesh_builder* b, float radius, float y, float ny, uint32_t segs)
{
    uint32_t c = mb_vertex(b, 0, y, 0, 0, ny, 0, 0.5f, 0.5f);
    uint32_t base = b->vn;
    for (uint32_t j = 0; j <= segs; j++) {
        float phi = (float)j / (float)segs * 2.0f * PI_F;
        mb_vertex(b, radius * sinf(phi), y, radius * cosf(phi), 0, ny, 0, 0.5f + 0.5f * sinf(phi), 0.5f - 0.5f * cosf(phi));
    }
    for (uint32_t j = 0; j < segs; j++) {
        if (ny > 0) mb_tri(b, c, base + j, base + j + 1);
        else        mb_tri(b, c, base + j + 1, base + j);
    }
}

/* "strips": count independent blade strips of "levels" vertex pairs and a tip (2 * levels + 1 vertices, 2 * levels - 1
   triangles each), with no meaningful positions: a vertex [Draw] places every vertex from its index (procedural grass,
   GPU#'s Vertex.Index). The first and last vertices sit at -/+ half "size" so the mesh's bounds (culling) cover the
   area the vertex program uses. */
static void build_strips(mesh_builder* b, uint32_t count, uint32_t levels, const float* size)
{
    uint32_t per = 2 * levels + 1;
    for (uint32_t i = 0; i < count; i++) {
        uint32_t base = b->vn;
        for (uint32_t k = 0; k < per; k++) {
            float p[3] = { 0, 0, 0 };
            if (i == 0 && k == 0) { p[0] = -size[0] * 0.5f; p[1] = -size[1] * 0.5f; p[2] = -size[2] * 0.5f; }
            if (i == count - 1 && k == per - 1) { p[0] = size[0] * 0.5f; p[1] = size[1] * 0.5f; p[2] = size[2] * 0.5f; }
            mb_vertex(b, p[0], p[1], p[2], 0, 1, 0, (float)(k & 1), (float)(k / 2) / (float)levels);
        }
        for (uint32_t j = 0; j + 1 < levels; j++) {
            mb_tri(b, base + 2 * j, base + 2 * j + 1, base + 2 * j + 2);
            mb_tri(b, base + 2 * j + 1, base + 2 * j + 3, base + 2 * j + 2);
        }
        mb_tri(b, base + 2 * (levels - 1), base + 2 * (levels - 1) + 1, base + 2 * levels);
        if (b->oom) return;
    }
}

/* "virtualGrid": the shared tile of a procedural virtual-geometry grid (scene_vg_gpu.h). As an ordinary mesh
   (SGPU_VG_DISABLE) it is the single level-0 tile with uv = lattice/tile. Like "strips", positions are placeholders: every
   vertex sits at the origin except the first/last, at -/+ half "size" (bounds), so every triangle is degenerate for the
   ray scene and collision; the vertex [Draw] places the surface. */
static void build_virtual_grid(mesh_builder* b, uint32_t tile, const float* size)
{
    uint32_t side = tile + 1;
    for (uint32_t y = 0; y < side; y++) for (uint32_t x = 0; x < side; x++) {
        float u = (float)x / (float)tile, v = (float)y / (float)tile;
        float corner = x == 0 && y == 0 ? -0.5f : x == tile && y == tile ? 0.5f : 0.0f;
        mb_vertex(b, size[0] * corner, size[1] * corner, size[2] * corner, 0, 1, 0, u, v);
    }
    for (uint32_t y = 0; y < tile; y++) for (uint32_t x = 0; x < tile; x++) {
        uint32_t v00 = y * side + x, v10 = v00 + 1, v01 = v00 + side, v11 = v01 + 1;
        mb_tri(b, v00, v01, v10); mb_tri(b, v01, v11, v10);
    }
}

static void build_cylinder(mesh_builder* b, float radius, float height, uint32_t segs)
{
    float h = height * 0.5f;
    lathe_ring rings[2] = { { radius, h, 1, 0, 0 }, { radius, -h, 1, 0, 1 } };
    build_lathe(b, rings, 2, segs);
    build_disc(b, radius, h, 1, segs);
    build_disc(b, radius, -h, -1, segs);
}

/* ------------------------------------------------------------------ texture cache */

/* Every pending source (a file path or an image file's bytes) decoded, resampled to SCENE_TEX_SIZE, mipped and
   block-compressed (scene_bc.c) on every core, the result cached on disk under the source's content hash next to the
   shader cache (--cache, else <scene>/.sgpu/cache): a second start loads the blocks without decoding anything. */
typedef struct tex_job { int kind; uint32_t id; bool ok, cached; char err[200]; } tex_job;
typedef struct tex_jobs { sg_scene* s; tex_job* jobs; uint32_t count; char cache_dir[1100]; uint32_t flags[SCENE_TEX_KINDS]; } tex_jobs;

static void tex_job_run(void* user, uint32_t index)
{
    tex_jobs* J = user;
    tex_job* j = &J->jobs[index];
    const int kind = j->kind;
    scene_texture* t = &J->s->tex[kind].items[j->id];
    const uint8_t* data = t->source_data;
    size_t bytes = t->source_bytes;
    char* file = NULL;
    if (t->source_path) {
        size_t n = 0;
        file = sg_read_file(t->source_path, &n);
        if (!file) { snprintf(j->err, sizeof j->err, "can't read '%s'", t->source_path); return; }
        data = (const uint8_t*)file;
        bytes = n;
    }
    const size_t chain = scene_bc_chain_bytes(kind, SCENE_TEX_SIZE);
    char path[1300] = "";
    if (J->cache_dir[0]) {
        uint64_t hash = sg_hash64(data, bytes, 0x53475055u + (uint64_t)kind * 977u + (uint64_t)J->flags[kind] * 31u + SCENE_TEX_SIZE);
        snprintf(path, sizeof path, "%s/tex-%016llx-k%d-v2.bc", J->cache_dir, (unsigned long long)hash, kind);
        size_t n = 0;
        char* cached = sg_read_file(path, &n);
        if (cached && n == chain) { t->blocks = (uint8_t*)cached; j->ok = j->cached = true; free(file); return; }
        free(cached);
    }
    int w, h, comp;
    stbi_uc* img = stbi_load_from_memory(data, (int)bytes, &w, &h, &comp, 4);
    free(file);
    if (!img) { snprintf(j->err, sizeof j->err, "image decode failed (%s)", stbi_failure_reason()); return; }
    uint8_t* blocks = malloc(chain);
    bool ok = blocks && scene_bc_encode_image(kind, J->flags[kind], img, w, h, SCENE_TEX_SIZE, blocks);
    stbi_image_free(img);
    if (!ok) { free(blocks); snprintf(j->err, sizeof j->err, "out of memory encoding %dx%d", w, h); return; }
    t->blocks = blocks;
    j->ok = true;
    if (path[0]) sg_write_file_atomic(path, blocks, chain);
}

sg_result scene_textures_encode_pending(sg_scene* s)
{
    uint32_t count = 0;
    for (int k = 0; k < SCENE_TEX_KINDS; k++)
        for (uint32_t i = 0; i < s->tex[k].count; i++) {
            scene_texture* t = &s->tex[k].items[i];
            if (t->alive && !t->uploaded && !t->blocks && (t->source_path || t->source_data)) count++;
        }
    if (!count) return SG_OK;
    tex_jobs J = { .s = s, .count = count };
    J.jobs = calloc(count, sizeof *J.jobs);
    if (!J.jobs) return sg_fail(SG_ERROR, "out of memory");
    uint32_t n = 0;
    for (int k = 0; k < SCENE_TEX_KINDS; k++) {
        J.flags[k] = scene_texture_flags(s, k);
        for (uint32_t i = 0; i < s->tex[k].count; i++) {
            scene_texture* t = &s->tex[k].items[i];
            if (t->alive && !t->uploaded && !t->blocks && (t->source_path || t->source_data)) J.jobs[n++] = (tex_job){ .kind = k, .id = i };
        }
    }
    if (s->ctx->cache_dir[0]) snprintf(J.cache_dir, sizeof J.cache_dir, "%s", s->ctx->cache_dir);
    else sg_path_join(J.cache_dir, sizeof J.cache_dir, s->base_dir, ".sgpu/cache");
    if (getenv("SGPU_TEX_NOCACHE") || sg_mkdirs(J.cache_dir)) J.cache_dir[0] = 0;
    double t0 = scene_bc_now_ms();
    scene_bc_parallel_for(count, tex_job_run, &J);
    uint32_t cached = 0, failed = 0;
    for (uint32_t i = 0; i < count; i++) {
        tex_job* j = &J.jobs[i];
        scene_tex_set* set = &s->tex[j->kind];
        scene_texture* t = &set->items[j->id];
        if (t->source_data) set->pending_bytes -= t->source_bytes;
        free(t->source_path); free(t->source_data);
        t->source_path = NULL; t->source_data = NULL; t->source_bytes = 0;
        cached += j->cached;
        if (!j->ok) {
            failed++;
            scene_diag(s, "texture '%s': %s", t->key, j->err);
            scene_texture_release(s, j->kind, j->id);
        }
    }
    free(J.jobs);
    sg_log(s->ctx, SG_LOG_INFO, "scene: %u textures encoded in %.0f ms (%u from the cache, %u failed, %ux%u BC1/BC5)",
           count, scene_bc_now_ms() - t0, cached, failed, SCENE_TEX_SIZE, SCENE_TEX_SIZE);
    return SG_OK;
}

int32_t scene_texture_from_memory(sg_scene* s, int kind, const char* key, const void* data, size_t bytes)
{
    int32_t found = scene_texture_find(s, kind, key);
    if (found >= 0) return found;
    return scene_texture_add_source(s, kind, key, NULL, data, bytes, true);
}

static void resolve_path(sg_scene* s, const char* rel, char* out, size_t cap)
{
    bool abs = rel[0] == '/' || rel[0] == '\\' || (rel[0] && rel[1] == ':');
    if (abs) snprintf(out, cap, "%s", rel);
    else snprintf(out, cap, "%s/%s", s->base_dir, rel);
}

int32_t scene_texture_from_file(sg_scene* s, int kind, const char* rel)
{
    char path[1024], key[1100];
    resolve_path(s, rel, path, sizeof path);
    snprintf(key, sizeof key, "file:%s", path);
    int32_t found = scene_texture_find(s, kind, key);
    if (found >= 0) return found;
    if (!sg_file_exists(path)) return -1;
    return scene_texture_add_source(s, kind, key, path, NULL, 0, true);
}

/* ------------------------------------------------------------------ glTF */

static void node_world(const cgltf_node* n, float* m)
{
    cgltf_node_transform_world(n, m);
}

static bool node_in_subtree(const cgltf_node* n, const cgltf_node* root)
{
    for (const cgltf_node* p = n; p; p = p->parent) if (p == root) return true;
    return false;
}

/* The texture of a glTF image (loaded once per image and map kind), its key into out; -1 when there is none or it
   cannot load. */
static int32_t gltf_image_texture(sg_scene* s, int kind, const char* gltf_path, cgltf_data* data, const cgltf_texture* tex, char* out, size_t outlen)
{
    out[0] = 0;
    const cgltf_image* img = tex ? tex->image : NULL;
    if (!img) return -1;
    char key[700];
    snprintf(key, sizeof key, "gltf:%s#%d", gltf_path, (int)(img - data->images));
    int32_t ti = scene_texture_find(s, kind, key);
    if (ti < 0 && img->buffer_view) {
        const uint8_t* bytes = cgltf_buffer_view_data(img->buffer_view);
        if (bytes) ti = scene_texture_from_memory(s, kind, key, bytes, img->buffer_view->size);
    } else if (ti < 0 && img->uri) {
        if (strncmp(img->uri, "data:", 5) == 0) {
            const char* comma = strchr(img->uri, ',');
            if (comma) {
                size_t len = strlen(comma + 1), size = len / 4 * 3;
                void* out = NULL;
                cgltf_options opt = { 0 };
                while (len && comma[len] == '=') { len--; size--; }
                if (cgltf_load_buffer_base64(&opt, size, comma + 1, &out) == cgltf_result_success) {
                    ti = scene_texture_from_memory(s, kind, key, out, size);
                    free(out);
                }
            }
        } else {
            char dir[1024], path[1300];
            snprintf(dir, sizeof dir, "%s", gltf_path);
            char* slash = NULL;
            for (char* c = dir; *c; c++) if (*c == '/' || *c == '\\') slash = c;
            if (slash) *slash = 0; else snprintf(dir, sizeof dir, ".");
            char uri[1024];
            snprintf(uri, sizeof uri, "%s", img->uri);
            cgltf_decode_uri(uri);
            snprintf(path, sizeof path, "%s/%s", dir, uri);
            /* an image file is one texture however many glTFs point at it (a kit's models share an atlas) */
            snprintf(key, sizeof key, "file:%s", path);
            for (char* c = key; *c; c++) if (*c == '\\') *c = '/';
            ti = scene_texture_find(s, kind, key);
            if (ti < 0 && sg_file_exists(path)) ti = scene_texture_add_source(s, kind, key, path, NULL, 0, true);   /* read + decoded at the sync */
        }
    }
    if (ti >= 0) snprintf(out, outlen, "%s", s->tex[kind].items[ti].key);
    return ti;
}

static void gltf_material(sg_scene* s, const char* gltf_path, cgltf_data* data, const cgltf_material* mat, scene_asset_material* m,
                          const char* mesh_key)
{
    memset(m, 0, sizeof *m);
    m->color[0] = m->color[1] = m->color[2] = m->color[3] = 1.0f;
    m->roughness = 1.0f;
    m->metallic = 1.0f;
    if (!mat) { m->roughness = 0.7f; m->metallic = 0.0f; return; }
    /* Emissive: the factor (x KHR_materials_emissive_strength) and the self-illumination map (a BC1 sRGB layer of the
       base array) multiply. VRF exports every emissive mask with a zero factor (78 of 78 in Downtown): a mask without
       a factor glows at 1. */
    memcpy(m->emissive, mat->emissive_factor, 12);
    if (mat->has_emissive_strength) for (int k = 0; k < 3; k++) m->emissive[k] *= mat->emissive_strength.emissive_strength;
    if (mat->emissive_texture.texture) {
        gltf_image_texture(s, SCENE_TEX_BASE, gltf_path, data, mat->emissive_texture.texture, m->emissive_texture, sizeof m->emissive_texture);
        if (m->emissive_texture[0] && m->emissive[0] <= 0.0f && m->emissive[1] <= 0.0f && m->emissive[2] <= 0.0f) m->emissive[0] = m->emissive[1] = m->emissive[2] = 1.0f;
    }
    if (!mat->has_pbr_metallic_roughness) { m->roughness = 0.7f; m->metallic = 0.0f; return; }
    const cgltf_pbr_metallic_roughness* p = &mat->pbr_metallic_roughness;
    memcpy(m->color, p->base_color_factor, 16);
    m->roughness = p->roughness_factor;
    m->metallic = p->metallic_factor;
    if (p->base_color_texture.texture && gltf_image_texture(s, SCENE_TEX_BASE, gltf_path, data, p->base_color_texture.texture, m->texture, sizeof m->texture) < 0)
        scene_diag(s, "mesh '%s': can't load glTF base color texture", mesh_key);
    /* The normal map (BC5 xy) and the occlusion-roughness-metalness map (BC1 linear): the generated pixel program applies them. */
    if (mat->normal_texture.texture) gltf_image_texture(s, SCENE_TEX_NORMAL, gltf_path, data, mat->normal_texture.texture, m->normal_texture, sizeof m->normal_texture);
    if (p->metallic_roughness_texture.texture) gltf_image_texture(s, SCENE_TEX_ORM, gltf_path, data, p->metallic_roughness_texture.texture, m->orm_texture, sizeof m->orm_texture);
}

/* ------------------------------------------------------------------ glTF skins + animations */

#define GLTF_ANIM_FPS 30.0f

static int32_t skin_joint_index(const cgltf_skin* skin, const cgltf_node* n)
{
    for (cgltf_size j = 0; j < skin->joints_count; j++) if (skin->joints[j] == n) return (int32_t)j;
    return -1;
}

static void node_local_trs(const cgltf_node* n, float* out10)
{
    float t[3] = { 0, 0, 0 }, r[4] = { 0, 0, 0, 1 }, sc[3] = { 1, 1, 1 };
    if (n->has_matrix) {
        const float* m = n->matrix;
        t[0] = m[12]; t[1] = m[13]; t[2] = m[14];
        float m3[9];
        for (int c = 0; c < 3; c++) {
            float l = sqrtf(m[c * 4] * m[c * 4] + m[c * 4 + 1] * m[c * 4 + 1] + m[c * 4 + 2] * m[c * 4 + 2]);
            sc[c] = l > 1e-12f ? l : 1.0f;
            for (int k = 0; k < 3; k++) m3[c * 3 + k] = m[c * 4 + k] / sc[c];
        }
        m3_to_quat(m3, r);
    } else {
        if (n->has_translation) memcpy(t, n->translation, 12);
        if (n->has_rotation) memcpy(r, n->rotation, 16);
        if (n->has_scale) memcpy(sc, n->scale, 12);
    }
    memcpy(out10, t, 12); memcpy(out10 + 3, r, 16); memcpy(out10 + 7, sc, 12);
}

/* Skeleton from a glTF skin (internal parents-first order). */
static sg_result gltf_skeleton(sg_scene* s, const cgltf_skin* skin, const char* key, scene_skeleton* out)
{
    uint32_t n = (uint32_t)skin->joints_count;
    int32_t* parents = calloc(n ? n : 1, 4);
    float* rest = calloc(n ? n : 1, 40);
    float* inv = calloc(n ? n : 1, 64);
    const char** names = calloc(n ? n : 1, sizeof *names);
    if (!parents || !rest || !inv || !names) { free(parents); free(rest); free(inv); free(names); return sg_fail(SG_ERROR, "out of memory"); }
    for (uint32_t j = 0; j < n; j++) {
        const cgltf_node* node = skin->joints[j];
        int32_t p = -1;
        for (const cgltf_node* a = node->parent; a && p < 0; a = a->parent) p = skin_joint_index(skin, a);
        parents[j] = p;
        node_local_trs(node, rest + j * 10);
        float* m = inv + j * 16;
        m4_identity(m);
        if (skin->inverse_bind_matrices) cgltf_accessor_read_float(skin->inverse_bind_matrices, j, m, 16);
        names[j] = node->name ? node->name : "";
    }
    sg_result r = scene_skeleton_build(s, key, n, parents, rest, inv, names, false, out);
    if (!r) {
        /* transform above the root joints: the world transform of the first root's parent node */
        m4_identity(out->root);
        for (uint32_t j = 0; j < n; j++)
            if (parents[j] < 0) { if (skin->joints[j]->parent) cgltf_node_transform_world(skin->joints[j]->parent, out->root); break; }
    }
    free(parents); free(rest); free(inv); free(names);
    return r;
}

static void sample_channel(const cgltf_animation_sampler* smp, float t, int comps, float* out)
{
    const cgltf_accessor* in = smp->input;
    const cgltf_accessor* ov = smp->output;
    cgltf_size n = in->count;
    if (!n) return;
    bool cubic = smp->interpolation == cgltf_interpolation_type_cubic_spline;
    float t0 = 0, t1 = 0;
    cgltf_size i = 0;
    cgltf_accessor_read_float(in, 0, &t0, 1);
    if (t <= t0 || n == 1) { cgltf_accessor_read_float(ov, cubic ? 1 : 0, out, comps); return; }
    cgltf_accessor_read_float(in, n - 1, &t1, 1);
    if (t >= t1) { cgltf_accessor_read_float(ov, cubic ? (n - 1) * 3 + 1 : n - 1, out, comps); return; }
    cgltf_size lo = 0, hi = n - 1;
    while (hi - lo > 1) { cgltf_size mid = (lo + hi) / 2; float tm; cgltf_accessor_read_float(in, mid, &tm, 1); if (tm <= t) lo = mid; else hi = mid; }
    i = lo;
    cgltf_accessor_read_float(in, i, &t0, 1);
    cgltf_accessor_read_float(in, i + 1, &t1, 1);
    float a[4] = { 0 }, b[4] = { 0 };
    cgltf_accessor_read_float(ov, cubic ? i * 3 + 1 : i, a, comps);
    cgltf_accessor_read_float(ov, cubic ? (i + 1) * 3 + 1 : i + 1, b, comps);
    if (smp->interpolation == cgltf_interpolation_type_step) { memcpy(out, a, (size_t)comps * 4); return; }
    float w = t1 > t0 ? (t - t0) / (t1 - t0) : 0;
    if (comps == 4) {
        float d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
        if (d < 0) for (int k = 0; k < 4; k++) b[k] = -b[k];
        float l = 0;
        for (int k = 0; k < 4; k++) { out[k] = a[k] + (b[k] - a[k]) * w; l += out[k] * out[k]; }
        l = sqrtf(l);
        if (l > 1e-12f) for (int k = 0; k < 4; k++) out[k] /= l;
    } else {
        for (int k = 0; k < comps; k++) out[k] = a[k] + (b[k] - a[k]) * w;
    }
}

/* A clip whose last frame is not its first again loops over frame_count / fps with the last frame blending into
   the first (SCENE_CLIP_OPEN); one that ends where it starts loops over its duration, as exporters usually write. */
static void clip_mark_open(scene_clip* c, uint32_t nj)
{
    if (c->frame_count < 3 || !c->frames) return;
    const gpu_pose* a = c->frames;
    const gpu_pose* b = c->frames + (size_t)(c->frame_count - 1) * nj;
    float worst = 0;
    for (uint32_t j = 0; j < nj; j++) {
        float d = fabsf(a[j].r[0] * b[j].r[0] + a[j].r[1] * b[j].r[1] + a[j].r[2] * b[j].r[2] + a[j].r[3] * b[j].r[3]);
        if (1.0f - d > worst) worst = 1.0f - d;
        /* the root's translation is root motion: it does not say whether the pose loops */
        if (j > 0) for (int k = 0; k < 3; k++) { float e = fabsf(a[j].t[k] - b[j].t[k]); if (e > 0.002f && e * 0.05f > worst) worst = e * 0.05f; }
    }
    if (worst > 2e-6f) c->flags |= SCENE_CLIP_OPEN;   /* (1 - |dot|) of 2e-6 is about a quarter of a degree) */
}

/* Every animation that targets this skin's joints, resampled at GLTF_ANIM_FPS into a clip. */
static void gltf_clips(cgltf_data* data, const cgltf_skin* skin, const scene_skeleton* sk, scene_mesh* m)
{
    for (cgltf_size ai = 0; ai < data->animations_count; ai++) {
        const cgltf_animation* an = &data->animations[ai];
        float dur = 0;
        bool hits = false;
        for (cgltf_size c = 0; c < an->channels_count; c++) {
            const cgltf_animation_channel* ch = &an->channels[c];
            if (!ch->target_node || skin_joint_index(skin, ch->target_node) < 0) continue;
            hits = true;
            float t1 = 0;
            if (ch->sampler->input->count) cgltf_accessor_read_float(ch->sampler->input, ch->sampler->input->count - 1, &t1, 1);
            if (t1 > dur) dur = t1;
        }
        if (!hits) continue;
        uint32_t frames = (uint32_t)ceilf(dur * GLTF_ANIM_FPS) + 1;
        if (frames < 2) frames = 2;
        if (frames > 100000) frames = 100000;
        uint32_t nj = sk->joint_count;
        scene_clip c;
        memset(&c, 0, sizeof c);
        if (an->name && an->name[0]) snprintf(c.name, sizeof c.name, "%s", an->name); else snprintf(c.name, sizeof c.name, "anim%u", (unsigned)ai);
        snprintf(c.key, sizeof c.key, "%.60s/%.60s", m->key, c.name);
        c.frame_count = frames;
        c.fps = GLTF_ANIM_FPS;
        c.flags = 0;
        c.frames = calloc((size_t)frames * nj, sizeof *c.frames);
        if (!c.frames) return;
        for (uint32_t f = 0; f < frames; f++) {
            gpu_pose* row = c.frames + (size_t)f * nj;
            for (uint32_t j = 0; j < nj; j++) {
                memcpy(row[j].t, sk->joints[j].rest_t, 16);
                memcpy(row[j].r, sk->joints[j].rest_r, 16);
                memcpy(row[j].s, sk->joints[j].rest_s, 16);
            }
            float t = (float)f / GLTF_ANIM_FPS;
            if (t > dur) t = dur;
            for (cgltf_size ci = 0; ci < an->channels_count; ci++) {
                const cgltf_animation_channel* ch = &an->channels[ci];
                int32_t cj = ch->target_node ? skin_joint_index(skin, ch->target_node) : -1;
                if (cj < 0) continue;
                gpu_pose* p = &row[sk->to_internal[cj]];
                if (ch->target_path == cgltf_animation_path_type_translation) sample_channel(ch->sampler, t, 3, p->t);
                else if (ch->target_path == cgltf_animation_path_type_rotation) sample_channel(ch->sampler, t, 4, p->r);
                else if (ch->target_path == cgltf_animation_path_type_scale) sample_channel(ch->sampler, t, 3, p->s);
            }
        }
        clip_mark_open(&c, nj);
        scene_clip* arr = realloc(m->import_clips, (m->import_clip_count + 1) * sizeof *arr);
        if (!arr) { free(c.frames); return; }
        m->import_clips = arr;
        arr[m->import_clip_count++] = c;
    }
}

/* Clips from other files ("clips": ["walks.glb", ...] of a mesh descriptor): every animation of the file, bound to
   this mesh's skeleton by joint NAME. The file needs the joints' nodes only (no mesh, no skin). A joint the animation
   does not target keeps this skeleton's rest pose; a channel whose node name is no joint here is skipped. Returns how
   many clips were added. */
static uint32_t gltf_clips_from_file(sg_scene* s, const char* rel, const scene_skeleton* sk, scene_mesh* m)
{
    char path[1024];
    resolve_path(s, rel, path, sizeof path);
    cgltf_options opt = { 0 };
    cgltf_data* data = NULL;
    cgltf_result res = cgltf_parse_file(&opt, path, &data);
    if (res == cgltf_result_success) res = cgltf_load_buffers(&opt, data, path);
    if (res != cgltf_result_success) {
        sg_log(s->ctx, SG_LOG_WARN, "scene: mesh '%s': can't read the clips of '%s' (cgltf error %d)", m->key, path, (int)res);
        if (data) cgltf_free(data);
        return 0;
    }
    uint32_t nj = sk->joint_count, added = 0, unknown = 0;
    /* node -> joint of this skeleton (internal index), by name */
    int32_t* joint_of = malloc((data->nodes_count ? data->nodes_count : 1) * sizeof *joint_of);
    if (!joint_of) { cgltf_free(data); return 0; }
    for (cgltf_size ni = 0; ni < data->nodes_count; ni++) {
        joint_of[ni] = -1;
        const char* name = data->nodes[ni].name;
        if (!name || !name[0]) continue;
        for (uint32_t j = 0; j < nj; j++) if (strcmp(sk->names[j], name) == 0) { joint_of[ni] = (int32_t)j; break; }
    }
    for (cgltf_size ai = 0; ai < data->animations_count; ai++) {
        const cgltf_animation* an = &data->animations[ai];
        float dur = 0;
        bool hits = false;
        for (cgltf_size c = 0; c < an->channels_count; c++) {
            const cgltf_animation_channel* ch = &an->channels[c];
            if (!ch->target_node) continue;
            if (joint_of[ch->target_node - data->nodes] < 0) { unknown++; continue; }
            hits = true;
            float t1 = 0;
            if (ch->sampler->input->count) cgltf_accessor_read_float(ch->sampler->input, ch->sampler->input->count - 1, &t1, 1);
            if (t1 > dur) dur = t1;
        }
        if (!hits) continue;
        uint32_t frames = (uint32_t)floorf(dur * GLTF_ANIM_FPS + 0.5f) + 1;
        if (frames < 2) frames = 2;
        if (frames > 100000) frames = 100000;
        scene_clip c;
        memset(&c, 0, sizeof c);
        if (an->name && an->name[0]) snprintf(c.name, sizeof c.name, "%s", an->name); else snprintf(c.name, sizeof c.name, "anim%u", (unsigned)ai);
        snprintf(c.key, sizeof c.key, "%.60s/%.60s", m->key, c.name);
        c.frame_count = frames;
        c.fps = GLTF_ANIM_FPS;
        c.frames = calloc((size_t)frames * nj, sizeof *c.frames);
        if (!c.frames) break;
        for (uint32_t f = 0; f < frames; f++) {
            gpu_pose* row = c.frames + (size_t)f * nj;
            for (uint32_t j = 0; j < nj; j++) {
                memcpy(row[j].t, sk->joints[j].rest_t, 16);
                memcpy(row[j].r, sk->joints[j].rest_r, 16);
                memcpy(row[j].s, sk->joints[j].rest_s, 16);
            }
            float t = (float)f / GLTF_ANIM_FPS;
            if (t > dur) t = dur;
            for (cgltf_size ci = 0; ci < an->channels_count; ci++) {
                const cgltf_animation_channel* ch = &an->channels[ci];
                int32_t j = ch->target_node ? joint_of[ch->target_node - data->nodes] : -1;
                if (j < 0) continue;
                gpu_pose* p = &row[j];
                if (ch->target_path == cgltf_animation_path_type_translation) sample_channel(ch->sampler, t, 3, p->t);
                else if (ch->target_path == cgltf_animation_path_type_rotation) sample_channel(ch->sampler, t, 4, p->r);
                else if (ch->target_path == cgltf_animation_path_type_scale) sample_channel(ch->sampler, t, 3, p->s);
            }
        }
        clip_mark_open(&c, nj);
        /* a clip of the model's own file with this name stays: the first one wins */
        bool dup = false;
        for (uint32_t k = 0; k < m->import_clip_count && !dup; k++) dup = strcmp(m->import_clips[k].name, c.name) == 0;
        scene_clip* arr = dup ? NULL : realloc(m->import_clips, (m->import_clip_count + 1) * sizeof *arr);
        if (!arr) { free(c.frames); if (dup) continue; break; }
        m->import_clips = arr;
        arr[m->import_clip_count++] = c;
        added++;
    }
    if (unknown) sg_log(s->ctx, SG_LOG_INFO, "scene: mesh '%s': '%s' has %u animation channel(s) on nodes that are no joint of this skeleton (skipped)", m->key, rel, unknown);
    free(joint_of);
    cgltf_free(data);
    return added;
}

static sg_result build_gltf(sg_scene* s, const char* rel, const char* node_name, mesh_builder* b, scene_mesh* m)
{
    char path[1024];
    resolve_path(s, rel, path, sizeof path);
    cgltf_options opt = { 0 };
    cgltf_data* data = NULL;
    cgltf_result cr = cgltf_parse_file(&opt, path, &data);
    if (cr != cgltf_result_success) return sg_fail(SG_ERROR_IO, "can't parse glTF '%s' (cgltf error %d)", path, (int)cr);
    cr = cgltf_load_buffers(&opt, data, path);
    if (cr != cgltf_result_success) { cgltf_free(data); return sg_fail(SG_ERROR_IO, "can't load glTF buffers of '%s' (%d)", path, (int)cr); }

    const cgltf_node* root = NULL;
    if (node_name) {
        for (cgltf_size i = 0; i < data->nodes_count; i++)
            if (data->nodes[i].name && strcmp(data->nodes[i].name, node_name) == 0) { root = &data->nodes[i]; break; }
        if (!root) { cgltf_free(data); return sg_fail(SG_ERROR_INVALID_ARG, "glTF '%s' has no node '%s'", path, node_name); }
    }
    /* the root node's own world transform is removed when a node is selected, so the mesh is in node space */
    float root_inv[16];
    m4_identity(root_inv);
    if (root) { float w[16]; node_world(root, w); m4_invert(w, root_inv); }

    const cgltf_material* seen[256];
    uint32_t nseen = 0;
    /* skinned? the first skin used by a mesh node in scope: its primitives are imported in bind space */
    const cgltf_skin* skin = NULL;
    for (cgltf_size ni = 0; ni < data->nodes_count && !skin; ni++) {
        const cgltf_node* node = &data->nodes[ni];
        if (node->mesh && node->skin && (!root || node_in_subtree(node, root))) skin = node->skin;
    }
    scene_skeleton* skel = NULL;
    uint32_t* skin_words = NULL;
    uint32_t skin_cap = 0;
    if (skin) {
        skel = calloc(1, sizeof *skel);
        if (!skel || gltf_skeleton(s, skin, m->key, skel) != SG_OK) { free(skel); cgltf_free(data); return sg_fail(SG_ERROR_INVALID_ARG, "glTF '%s': bad skin", path); }
    }
    for (cgltf_size ni = 0; ni < data->nodes_count; ni++) {
        const cgltf_node* node = &data->nodes[ni];
        if (!node->mesh) continue;
        if (root && !node_in_subtree(node, root)) continue;
        if (skin && node->skin != skin) continue;   /* one skeleton per mesh */
        float world[16], xf[16];
        node_world(node, world);
        m4_mul(xf, root_inv, world);
        if (skin) m4_identity(xf);   /* skinned vertices are in bind (model) space; the node transform is ignored */
        float nrm[16], tmp[16];
        m4_invert(xf, tmp);
        for (int c = 0; c < 4; c++) for (int r = 0; r < 4; r++) nrm[c * 4 + r] = tmp[r * 4 + c];   /* inverse transpose */
        for (cgltf_size pi = 0; pi < node->mesh->primitives_count; pi++) {
            const cgltf_primitive* prim = &node->mesh->primitives[pi];
            if (prim->type != cgltf_primitive_type_triangles) continue;
            const cgltf_accessor *pos = NULL, *nor = NULL, *uv = NULL, *jts = NULL, *wts = NULL;
            for (cgltf_size a = 0; a < prim->attributes_count; a++) {
                const cgltf_attribute* at = &prim->attributes[a];
                if (at->type == cgltf_attribute_type_position) pos = at->data;
                else if (at->type == cgltf_attribute_type_normal) nor = at->data;
                else if (at->type == cgltf_attribute_type_texcoord && at->index == 0) uv = at->data;
                else if (at->type == cgltf_attribute_type_joints && at->index == 0) jts = at->data;
                else if (at->type == cgltf_attribute_type_weights && at->index == 0) wts = at->data;
            }
            if (!pos) continue;
            /* one submesh per primitive; materials deduplicated per mesh */
            int32_t am = -1;
            if (prim->material) {
                for (uint32_t k = 0; k < nseen; k++) if (seen[k] == prim->material) am = (int32_t)k;
                if (am < 0 && nseen < 256) {
                    scene_asset_material* arr = realloc(m->asset_mats, (nseen + 1) * sizeof *arr);
                    if (arr) {
                        m->asset_mats = arr;
                        gltf_material(s, path, data, prim->material, &arr[nseen], m->key);
                        seen[nseen] = prim->material;
                        am = (int32_t)nseen++;
                        m->asset_mat_count = nseen;
                    }
                }
            }
            uint32_t first_index = b->in;
            uint32_t base = b->vn;
            for (cgltf_size v = 0; v < pos->count; v++) {
                float p[4] = { 0, 0, 0, 1 }, n[4] = { 0, 0, 0, 0 }, t[2] = { 0, 0 };
                cgltf_accessor_read_float(pos, v, p, 3);
                if (nor) cgltf_accessor_read_float(nor, v, n, 3);
                if (uv) cgltf_accessor_read_float(uv, v, t, 2);
                float wp[4], wn[4];
                m4_transform(xf, p, wp);
                n[3] = 0;
                m4_transform(nrm, n, wn);
                v3_norm(wn);
                mb_vertex(b, wp[0], wp[1], wp[2], wn[0], wn[1], wn[2], t[0], t[1]);
                if (skel) {
                    if (b->vn > skin_cap) {
                        uint32_t cap = skin_cap ? skin_cap * 2 : 1024;
                        while (cap < b->vn) cap *= 2;
                        uint32_t* p = realloc(skin_words, (size_t)cap * 16);
                        if (!p) { b->oom = true; continue; }
                        skin_words = p;
                        skin_cap = cap;
                    }
                    uint32_t jj[4] = { 0, 0, 0, 0 };
                    float ww[4] = { 1, 0, 0, 0 }, sum = 0;
                    if (jts) cgltf_accessor_read_uint(jts, v, jj, 4);
                    if (wts) cgltf_accessor_read_float(wts, v, ww, 4);
                    for (int q = 0; q < 4; q++) { jj[q] = jj[q] < skel->joint_count ? skel->to_internal[jj[q]] : 0; if (ww[q] < 0) ww[q] = 0; sum += ww[q]; }
                    if (sum <= 0) { ww[0] = 1; sum = 1; }
                    uint32_t* o = skin_words + (size_t)(b->vn - 1) * 4;
                    o[0] = jj[0] | (jj[1] << 16);
                    o[1] = jj[2] | (jj[3] << 16);
                    o[2] = (uint32_t)(ww[0] / sum * 65535.0f + 0.5f) | ((uint32_t)(ww[1] / sum * 65535.0f + 0.5f) << 16);
                    o[3] = (uint32_t)(ww[2] / sum * 65535.0f + 0.5f) | ((uint32_t)(ww[3] / sum * 65535.0f + 0.5f) << 16);
                }
            }
            /* mirrored transforms flip the winding */
            float det = xf[0] * (xf[5] * xf[10] - xf[9] * xf[6]) - xf[4] * (xf[1] * xf[10] - xf[9] * xf[2]) + xf[8] * (xf[1] * xf[6] - xf[5] * xf[2]);
            cgltf_size icount = prim->indices ? prim->indices->count : pos->count;
            for (cgltf_size k = 0; k + 2 < icount; k += 3) {
                uint32_t i0 = (uint32_t)(prim->indices ? cgltf_accessor_read_index(prim->indices, k + 0) : k + 0);
                uint32_t i1 = (uint32_t)(prim->indices ? cgltf_accessor_read_index(prim->indices, k + 1) : k + 1);
                uint32_t i2 = (uint32_t)(prim->indices ? cgltf_accessor_read_index(prim->indices, k + 2) : k + 2);
                if (det < 0) mb_tri(b, base + i0, base + i2, base + i1);
                else         mb_tri(b, base + i0, base + i1, base + i2);
            }
            if (!nor) {
                /* flag normals for recomputation by zeroing them (finalize computes smooth normals) */
                for (uint32_t v = base; v < b->vn; v++) { b->v[v * 8 + 3] = b->v[v * 8 + 4] = b->v[v * 8 + 5] = 0; }
            }
            if (b->in > first_index) {
                scene_submesh* sm = realloc(m->submeshes, (m->submesh_count + 1) * sizeof *sm);
                if (sm) {
                    m->submeshes = sm;
                    sm[m->submesh_count++] = (scene_submesh){ first_index, b->in - first_index, UINT32_MAX, am };
                }
            }
        }
    }
    if (skel) {
        m->skin = skin_words;
        m->import_skeleton = skel;
        gltf_clips(data, skin, skel, m);
    }
    cgltf_free(data);
    if (!b->vn) return sg_fail(SG_ERROR_INVALID_ARG, "glTF '%s' contains no triangle meshes%s", path, node_name ? " under that node" : "");
    return SG_OK;
}

/* ------------------------------------------------------------------ OBJ */

static sg_result build_obj(sg_scene* s, const char* rel, mesh_builder* b)
{
    char path[1024];
    resolve_path(s, rel, path, sizeof path);
    size_t size = 0;
    char* text = sg_read_file(path, &size);
    if (!text) return sg_fail(SG_ERROR_IO, "can't read OBJ '%s'", path);
    float *P = NULL, *N = NULL, *T = NULL;
    size_t np = 0, nn = 0, nt = 0, cp = 0, cn = 0, ct = 0;
    bool oom = false;
    char* line = text;
    while (line && *line && !oom) {
        char* next = strchr(line, '\n');
        if (next) *next++ = 0;
        while (*line == ' ' || *line == '\t') line++;
        if (line[0] == 'v' && (line[1] == ' ' || line[1] == '\t')) {
            if (np == cp) { cp = cp ? cp * 2 : 1024; float* q = realloc(P, cp * 12); if (!q) { oom = true; break; } P = q; }
            float* d = P + np * 3; d[0] = d[1] = d[2] = 0;
            sscanf(line + 2, "%f %f %f", &d[0], &d[1], &d[2]);
            np++;
        } else if (line[0] == 'v' && line[1] == 'n') {
            if (nn == cn) { cn = cn ? cn * 2 : 1024; float* q = realloc(N, cn * 12); if (!q) { oom = true; break; } N = q; }
            float* d = N + nn * 3; d[0] = d[1] = d[2] = 0;
            sscanf(line + 3, "%f %f %f", &d[0], &d[1], &d[2]);
            nn++;
        } else if (line[0] == 'v' && line[1] == 't') {
            if (nt == ct) { ct = ct ? ct * 2 : 1024; float* q = realloc(T, ct * 8); if (!q) { oom = true; break; } T = q; }
            float* d = T + nt * 2; d[0] = d[1] = 0;
            sscanf(line + 3, "%f %f", &d[0], &d[1]);
            d[1] = 1.0f - d[1];   /* OBJ uv origin is bottom-left */
            nt++;
        } else if (line[0] == 'f' && (line[1] == ' ' || line[1] == '\t')) {
            uint32_t idx[64];
            int count = 0;
            char* p = line + 2;
            while (*p && count < 64) {
                while (*p == ' ' || *p == '\t' || *p == '\r') p++;
                if (!*p) break;
                long vi = strtol(p, &p, 10), ti = 0, ni = 0;
                if (*p == '/') { p++; if (*p != '/') ti = strtol(p, &p, 10); if (*p == '/') { p++; ni = strtol(p, &p, 10); } }
                while (*p && *p != ' ' && *p != '\t') p++;
                if (vi < 0) vi += (long)np + 1;
                if (ti < 0) ti += (long)nt + 1;
                if (ni < 0) ni += (long)nn + 1;
                if (vi < 1 || vi > (long)np) continue;
                const float* pv = P + (vi - 1) * 3;
                const float* tv = ti >= 1 && ti <= (long)nt ? T + (ti - 1) * 2 : NULL;
                const float* nv = ni >= 1 && ni <= (long)nn ? N + (ni - 1) * 3 : NULL;
                idx[count++] = mb_vertex(b, pv[0], pv[1], pv[2], nv ? nv[0] : 0, nv ? nv[1] : 0, nv ? nv[2] : 0, tv ? tv[0] : 0, tv ? tv[1] : 0);
            }
            for (int k = 1; k + 1 < count; k++) mb_tri(b, idx[0], idx[k], idx[k + 1]);
        }
        line = next;
    }
    free(P); free(N); free(T); free(text);
    if (oom) b->oom = true;
    if (!b->vn) return sg_fail(SG_ERROR_INVALID_ARG, "OBJ '%s' has no faces", path);
    return SG_OK;
}

/* ------------------------------------------------------------------ public */

void scene_mesh_free_data(scene_mesh* m)
{
    if (m->legacy_fallback) {
        scene_mesh_free_data(m->legacy_fallback);
        free(m->legacy_fallback); m->legacy_fallback = NULL;
    }
    free(m->virtual_file); m->virtual_file = NULL;
    free(m->virtual_materials); m->virtual_materials = NULL;
    m->virtual_material_count = 0; m->virtual_asset = 0; m->virtual_vertex_count = 0; m->virtual_published_asset = 0;
    m->virtual_grid_tile = m->virtual_grid_levels = m->virtual_grid_roots = 0;
    free(m->vertices);
    free(m->indices);
    free(m->trace_vertices); m->trace_vertices = NULL; m->trace_vertex_count = 0;
    free(m->trace_indices); m->trace_indices = NULL; m->trace_index_count = 0;
    free(m->trace_submeshes); m->trace_submeshes = NULL; m->trace_submesh_count = 0;
    free(m->submeshes);
    free(m->asset_mats);
    free(m->lod_submeshes); m->lod_submeshes = NULL; m->lod_levels = 0; m->lod_built = false; m->gpu_index_count = 0;
    m->vertices = NULL; m->vertex_count = 0;
    m->indices = NULL; m->index_count = 0;
    m->submeshes = NULL; m->submesh_count = 0;
    m->asset_mats = NULL; m->asset_mat_count = 0;
    free(m->skin);
    m->skin = NULL;
    m->skeleton = UINT32_MAX;
    if (m->import_skeleton) { scene_skeleton_free_data(m->import_skeleton); free(m->import_skeleton); m->import_skeleton = NULL; }
    for (uint32_t i = 0; i < m->import_clip_count; i++) scene_clip_free_data(&m->import_clips[i]);
    free(m->import_clips);
    m->import_clips = NULL; m->import_clip_count = 0;
}

void scene_mesh_finalize(scene_mesh* m)
{
    if (!m->submesh_count && m->index_count) {
        m->submeshes = calloc(1, sizeof *m->submeshes);
        if (m->submeshes) { m->submeshes[0] = (scene_submesh){ 0, m->index_count, UINT32_MAX, -1 }; m->submesh_count = 1; }
    }
    /* smooth normals for vertices whose normal is zero */
    bool need = false;
    for (uint32_t v = 0; v < m->vertex_count && !need; v++) {
        const float* n = m->vertices + v * 8 + 3;
        if (n[0] == 0 && n[1] == 0 && n[2] == 0) need = true;
    }
    if (need) {
        float* acc = calloc((size_t)m->vertex_count * 3, sizeof(float));
        if (acc) {
            for (uint32_t t = 0; t + 2 < m->index_count; t += 3) {
                uint32_t i0 = m->indices[t], i1 = m->indices[t + 1], i2 = m->indices[t + 2];
                if (i0 >= m->vertex_count || i1 >= m->vertex_count || i2 >= m->vertex_count) continue;
                const float *a = m->vertices + i0 * 8, *b = m->vertices + i1 * 8, *c = m->vertices + i2 * 8;
                float e1[3], e2[3], n[3];
                v3_sub(b, a, e1); v3_sub(c, a, e2); v3_cross(e1, e2, n);
                for (int k = 0; k < 3; k++) { acc[i0 * 3 + k] += n[k]; acc[i1 * 3 + k] += n[k]; acc[i2 * 3 + k] += n[k]; }
            }
            for (uint32_t v = 0; v < m->vertex_count; v++) {
                float* n = m->vertices + v * 8 + 3;
                if (n[0] == 0 && n[1] == 0 && n[2] == 0) {
                    float* a = acc + v * 3;
                    v3_norm(a);
                    memcpy(n, a, 12);
                    if (n[0] == 0 && n[1] == 0 && n[2] == 0) n[1] = 1;
                }
            }
            free(acc);
        }
    }
    /* drop out-of-range indices defensively (the GPU would read garbage) */
    for (uint32_t t = 0; t < m->index_count; t++) if (m->indices[t] >= m->vertex_count) m->indices[t] = 0;
    if (!m->vertex_count) {
        memset(m->bmin, 0, 12); memset(m->bmax, 0, 12); memset(m->center, 0, 12); m->radius = 0;
        return;
    }
    for (int k = 0; k < 3; k++) { m->bmin[k] = 1e30f; m->bmax[k] = -1e30f; }
    for (uint32_t v = 0; v < m->vertex_count; v++)
        for (int k = 0; k < 3; k++) {
            float p = m->vertices[v * 8 + k];
            if (p < m->bmin[k]) m->bmin[k] = p;
            if (p > m->bmax[k]) m->bmax[k] = p;
        }
    for (int k = 0; k < 3; k++) m->center[k] = (m->bmin[k] + m->bmax[k]) * 0.5f;
    float r2 = 0;
    for (uint32_t v = 0; v < m->vertex_count; v++) {
        float d[3];
        v3_sub(m->vertices + v * 8, m->center, d);
        float l = v3_dot(d, d);
        if (l > r2) r2 = l;
    }
    m->radius = sqrtf(r2) * 1.0001f + 1e-5f;
    scene_skin_bounds(m);
}

static float jf(const cJSON* o, const char* k, float def)
{
    const cJSON* v = cJSON_GetObjectItemCaseSensitive(o, k);
    return cJSON_IsNumber(v) ? (float)v->valuedouble : def;
}
static int jfv(const cJSON* o, const char* k, float* out, int n)
{
    const cJSON* v = cJSON_GetObjectItemCaseSensitive(o, k);
    if (cJSON_IsNumber(v)) { for (int i = 0; i < n; i++) out[i] = (float)v->valuedouble; return n; }
    int i = 0;
    const cJSON* e;
    cJSON_ArrayForEach(e, v) { if (i >= n) break; if (cJSON_IsNumber(e)) out[i] = (float)e->valuedouble; i++; }
    return i;
}

/* the full path of a mesh descriptor's glTF file ("" when it has none) */
void scene_mesh_gltf_path(sg_scene* s, const cJSON* d, char* out, size_t cap)
{
    const cJSON* gltf = cJSON_GetObjectItemCaseSensitive(d, "gltf");
    out[0] = 0;
    if (cJSON_IsString(gltf) && gltf->valuestring[0]) resolve_path(s, gltf->valuestring, out, cap);
    for (char* p = out; *p; p++) if (*p == '\\') *p = '/';
}

/* a mesh whose glTF file is there but empty: it is on its way (sgpu.h sg_game_file_changed) */
bool scene_mesh_file_pending(sg_scene* s, const cJSON* d)
{
    char path[1024];
    scene_mesh_gltf_path(s, d, path, sizeof path);
    return path[0] && sg_file_pending(path);
}

sg_result scene_mesh_build(sg_scene* s, const cJSON* d, scene_mesh* m)
{
    mesh_builder b = { 0 };
    const cJSON* prim = cJSON_GetObjectItemCaseSensitive(d, "primitive");
    const cJSON* gltf = cJSON_GetObjectItemCaseSensitive(d, "gltf");
    const cJSON* obj = cJSON_GetObjectItemCaseSensitive(d, "obj");
    const cJSON* virtual_file = cJSON_GetObjectItemCaseSensitive(d, "virtualGeometry");
    const char* disable_virtual = getenv("SGPU_VG_DISABLE");
    if (disable_virtual && *disable_virtual && strcmp(disable_virtual, "0")) virtual_file = NULL;
    uint32_t segs = (uint32_t)jf(d, "segments", 32);
    if (segs < 3) segs = 3;
    if (segs > 256) segs = 256;
    sg_result r = SG_OK;
    if (cJSON_IsString(prim)) {
        const char* p = prim->valuestring;
        if (strcmp(p, "box") == 0 || strcmp(p, "cube") == 0) {
            float size[3] = { 1, 1, 1 };
            jfv(d, "size", size, 3);
            build_box(&b, size);
        } else if (strcmp(p, "sphere") == 0) {
            build_sphere(&b, jf(d, "radius", 0.5f), segs, segs / 2 > 2 ? segs / 2 : 2);
        } else if (strcmp(p, "capsule") == 0) {
            build_capsule(&b, jf(d, "radius", 0.5f), jf(d, "height", 2.0f), segs, segs / 4 > 2 ? segs / 4 : 2);
        } else if (strcmp(p, "cylinder") == 0) {
            build_cylinder(&b, jf(d, "radius", 0.5f), jf(d, "height", 1.0f), segs);
        } else if (strcmp(p, "plane") == 0) {
            float size[3] = { 10, 0, 10 };
            int n = jfv(d, "size", size, 3);
            if (n == 2) size[2] = size[1];             /* [x, z] */
            float uvs[2] = { 1, 1 };
            jfv(d, "uvScale", uvs, 2);
            static const float c[3] = { 0, 0, 0 }, nn[3] = { 0, 1, 0 }, u[3] = { 1, 0, 0 }, v[3] = { 0, 0, -1 };
            mb_quad(&b, c, nn, u, v, size[0] * 0.5f, size[2] * 0.5f, uvs[0], uvs[1]);
        } else if (strcmp(p, "strips") == 0) {
            /* procedural geometry for vertex [Draw]s: "count" strips of "levels" (default 4) vertex pairs + a tip; "size" = bounds */
            float size[3] = { 1000, 100, 1000 };
            jfv(d, "size", size, 3);
            uint32_t count = (uint32_t)jf(d, "count", 1024);
            uint32_t levels = (uint32_t)jf(d, "levels", 4);
            if (levels < 1) levels = 1;
            if (levels > 32) levels = 32;
            if (count < 1) count = 1;
            if ((uint64_t)count * (2 * levels + 1) > 16u * 1024u * 1024u) return sg_fail(SG_ERROR_INVALID_ARG, "strips: at most 16M vertices");
            build_strips(&b, count, levels, size);
        } else if (strcmp(p, "virtualGrid") == 0) {
            /* procedural virtual geometry: an implicit quadtree of tile x tile cells over the parameter square, refined on
               the GPU through the component's GeometryBounds hook; "levels" deep, "roots" tiles per side at level 0 */
            float size[3] = { 2, 2, 2 };
            jfv(d, "size", size, 3);
            uint32_t tile = (uint32_t)jf(d, "tile", 16);
            if (tile < 1 || tile > 64 || (tile & (tile - 1))) return sg_fail(SG_ERROR_INVALID_ARG, "virtualGrid: tile must be a power of two <= 64");
            build_virtual_grid(&b, tile, size);
            if (!(disable_virtual && *disable_virtual && strcmp(disable_virtual, "0"))) {
                m->virtual_grid_tile = tile;
                m->virtual_grid_levels = (uint32_t)jf(d, "levels", 8);
                m->virtual_grid_roots = (uint32_t)jf(d, "roots", 1);
            }
        } else if (strcmp(p, "quad") == 0) {
            /* a sprite quad in the local XY plane facing +Z: size [w, h], pivot [x, y] from the top-left (0.5 = centre), flip [h, v] */
            float size[2] = { 1, 1 }, pivot[2] = { 0.5f, 0.5f };
            jfv(d, "size", size, 2);
            jfv(d, "pivot", pivot, 2);
            float c[3] = { (0.5f - pivot[0]) * size[0], (pivot[1] - 0.5f) * size[1], 0 };
            static const float nn[3] = { 0, 0, 1 }, u[3] = { 1, 0, 0 }, v[3] = { 0, 1, 0 };
            /* "flip": [h, v] mirrors the texture (negative uv scale; material samplers repeat) */
            const cJSON* flip = cJSON_GetObjectItemCaseSensitive(d, "flip");
            float fu = cJSON_IsTrue(cJSON_GetArrayItem(flip, 0)) ? -1.0f : 1.0f, fv = cJSON_IsTrue(cJSON_GetArrayItem(flip, 1)) ? -1.0f : 1.0f;
            mb_quad(&b, c, nn, u, v, size[0] * 0.5f, size[1] * 0.5f, fu, fv);
        } else {
            return sg_fail(SG_ERROR_INVALID_ARG, "unknown primitive '%s'", p);
        }
    } else if (cJSON_IsString(gltf)) {
        const cJSON* node = cJSON_GetObjectItemCaseSensitive(d, "node");
        r = build_gltf(s, gltf->valuestring, cJSON_IsString(node) ? node->valuestring : NULL, &b, m);
        /* "clips": more glTF files whose animations play on this mesh's skeleton, bound by joint name */
        const cJSON* clips = cJSON_GetObjectItemCaseSensitive(d, "clips");
        const cJSON* cf;
        if (!r && m->import_skeleton) cJSON_ArrayForEach(cf, clips) {
            if (!cJSON_IsString(cf) || !cf->valuestring[0]) continue;
            double t0 = sg_time_seconds();
            uint32_t n = gltf_clips_from_file(s, cf->valuestring, m->import_skeleton, m);
            sg_log(s->ctx, SG_LOG_INFO, "scene: mesh '%s': %u clip(s) from '%s' (%.0f ms)", m->key, n, cf->valuestring, (sg_time_seconds() - t0) * 1000.0);
        }
    } else if (cJSON_IsString(obj)) {
        r = build_obj(s, obj->valuestring, &b);
    } else if (!cJSON_IsString(virtual_file)) {
        return sg_fail(SG_ERROR_INVALID_ARG, "mesh needs \"primitive\", \"gltf\", \"obj\" or \"virtualGeometry\"");
    }
    if (r) { free(b.v); free(b.i); return r; }
    r = mb_finish(&b, m);
    if (r) return r;
    /* "trace": a glTF the ray scene traces in place of this mesh's own geometry (a city tile's proxy at a twelfth of
       its triangles): its vertices and indices alone; its materials and skin are discarded. */
    const cJSON* trace = cJSON_GetObjectItemCaseSensitive(d, "trace");
    if (cJSON_IsString(trace)) {
        mesh_builder tb = { 0 };
        scene_mesh tmp = { 0 };
        snprintf(tmp.key, sizeof tmp.key, "%s", m->key);
        r = build_gltf(s, trace->valuestring, NULL, &tb, &tmp);
        if (r) { free(tb.v); free(tb.i); scene_mesh_free_data(&tmp); return r; }
        m->trace_submeshes = tmp.submeshes; m->trace_submesh_count = tmp.submesh_count;
        tmp.submeshes = NULL; tmp.submesh_count = 0;
        scene_mesh_free_data(&tmp);
        if (tb.oom || !tb.vn || tb.in < 3) { free(tb.v); free(tb.i); return sg_fail(SG_ERROR_INVALID_ARG, "mesh '%s': empty trace mesh", m->key); }
        for (uint32_t t = 0; t < tb.in; t++) if (tb.i[t] >= tb.vn) tb.i[t] = 0;
        m->trace_vertices = tb.v; m->trace_vertex_count = tb.vn;
        m->trace_indices = tb.i; m->trace_index_count = tb.in - tb.in % 3;
    }
    if (!cJSON_IsString(virtual_file)) return SG_OK;
    char filename[2048];
    resolve_path(s, virtual_file->valuestring, filename, sizeof filename);
    m->virtual_file = strdup(filename);
    if (!m->virtual_file) return sg_fail(SG_ERROR, "virtual geometry: out of memory");
    double copies = jf(d, "virtualCopies", 0);
    if (copies < 0 || copies > 65536) return sg_fail(SG_ERROR_INVALID_ARG, "virtual geometry '%s': virtualCopies must be 0..65536", m->key);
    m->virtual_copies = (uint32_t)copies;
    const cJSON* materials = cJSON_GetObjectItemCaseSensitive(d, "materials");
    uint32_t count = cJSON_IsArray(materials) ? (uint32_t)cJSON_GetArraySize(materials) : 0;
    if (count) {
        m->virtual_materials = calloc(count, sizeof(uint32_t));
        if (!m->virtual_materials) return sg_fail(SG_ERROR, "virtual geometry: out of memory");
        m->virtual_material_count = count;
        for (uint32_t i = 0; i < count; i++) {
            const cJSON* entry = cJSON_GetArrayItem(materials, (int)i);
            int32_t material = cJSON_IsString(entry) ? scene_material_find(s, entry->valuestring)
                : cJSON_IsNumber(entry) && entry->valuedouble >= 0 && entry->valuedouble < s->material_count ? (int32_t)entry->valuedouble : -1;
            if (material < 0 || !s->materials[material].alive)
                return sg_fail(SG_ERROR_INVALID_ARG, "virtual geometry '%s': unknown material slot %u", m->key, i);
            m->virtual_materials[i] = (uint32_t)material;
        }
    }
    return SG_OK;
}

/* ------------------------------------------------------------------ editor gizmo shapes */

/* Unit shapes in the caller's local space with their axis along +Z: box (-0.5..0.5), sphere (r 0.5), cone (base r 0.5 at
   z = 0, apex at z = 1), cylinder (r 0.5, z = 0..1). Not converted by the live world space (the gizmo transform is). */
void scene_build_gizmo_meshes(sg_scene* s)
{
    static const char* keys[4] = { "__gizmo_box", "__gizmo_sphere", "__gizmo_cone", "__gizmo_cylinder" };
    for (int k = 0; k < 4; k++) {
        mesh_builder b = { 0 };
        if (k == 0) { float size[3] = { 1, 1, 1 }; build_box(&b, size); }
        else if (k == 1) build_sphere(&b, 0.5f, 24, 12);
        else if (k == 2) {
            float l = sqrtf(1.0f + 0.25f);
            lathe_ring rings[2] = { { 0.0f, 1.0f, 1.0f / l, 0.5f / l, 0 }, { 0.5f, 0.0f, 1.0f / l, 0.5f / l, 1 } };
            build_lathe(&b, rings, 2, 24);
            build_disc(&b, 0.5f, 0.0f, -1.0f, 24);
        } else {
            build_cylinder(&b, 0.5f, 1.0f, 24);
            for (uint32_t v = 0; v < b.vn; v++) b.v[v * 8 + 1] += 0.5f;
        }
        /* Y axis -> Z axis: (x, y, z) -> (x, -z, y) */
        for (uint32_t v = 0; v < b.vn; v++)
            for (int a = 0; a < 2; a++) {
                float* p = b.v + v * 8 + a * 3;
                float y = p[1], z = p[2];
                p[1] = -z; p[2] = y;
            }
        int32_t id = scene_mesh_add(s, keys[k], false);
        if (id < 0) { free(b.v); free(b.i); continue; }
        s->meshes[id].internal = true;
        if (mb_finish(&b, &s->meshes[id]) == SG_OK) scene_mesh_upload(s, (uint32_t)id);
        s->gizmo_mesh[k] = (uint32_t)id;
    }
}

/* ------------------------------------------------------------------ compile-time clip ids for GLSL */

static void sanitize(const char* in, char* out, size_t cap)
{
    size_t n = 0;
    for (const char* p = in; *p && n + 1 < cap; p++) out[n++] = isalnum((unsigned char)*p) ? *p : '_';
    out[n] = 0;
}

typedef struct clip_def { char mesh[SCENE_NAME_MAX]; char name[SCENE_NAME_MAX]; } clip_def;

/* SG_JOINT_<mesh>_<joint> (the joint's index in the runtime skeleton: scene_skeleton_build's stable parents-first
   order, what sgJointModel / sgJointLocal take) and SG_JOINT_COUNT_<mesh>, for a skinned glTF mesh */
static void joint_defines(sg_str* s, const char* mesh, const cgltf_skin* skin)
{
    uint32_t n = (uint32_t)skin->joints_count;
    uint32_t* depth = calloc(n ? n : 1, 4);
    if (!depth) return;
    for (uint32_t j = 0; j < n; j++) {
        uint32_t d = 0;
        for (const cgltf_node* a = skin->joints[j]->parent; a && d <= n; a = a->parent)
            if (skin_joint_index(skin, a) >= 0) d++;
        depth[j] = d;
    }
    char a[SCENE_NAME_MAX], b[SCENE_NAME_MAX];
    sanitize(mesh, a, sizeof a);
    sg_str_appendf(s, "#ifndef SG_JOINT_COUNT_%s\n#define SG_JOINT_COUNT_%s %uu\n#endif\n", a, a, n);
    uint32_t k = 0;
    for (uint32_t d = 0; k < n && d <= n; d++)
        for (uint32_t j = 0; j < n; j++) {
            if (depth[j] != d) continue;
            const char* name = skin->joints[j]->name;
            if (name && name[0]) {
                sanitize(name, b, sizeof b);
                sg_str_appendf(s, "#ifndef SG_JOINT_%s_%s\n#define SG_JOINT_%s_%s %uu\n#endif\n", a, b, a, b, k);
            }
            k++;
        }
    free(depth);
}

/* Mirrors the runtime exactly: meshes in scene order; for a glTF mesh, the first skin used by a mesh node in scope
   ("node" subtree), and in animation order every animation that targets one of its joints; one clip id each,
   counting from 0 (a freshly loaded scene registers clips in this order). Only the glTF JSON is parsed. Skinned
   meshes also get their joint ids (joint_defines). */
char* sg_scene_clip_defines(const cJSON* project, const char* project_dir)
{
    /* the scene the game starts in: "sgpu.scene" itself (a file or an inline object), or with "sgpu.scenes" the entry
       "scene" names there (else the first). The ids are that scene's clip table order: a project whose scenes list
       different skinned meshes looks its clips up by name at run time instead (SG_CLIP_NAME_HASHES, sgAnimFindClip). */
    const cJSON* entry = sg_project_scene_entry(project, -1, NULL, NULL);
    cJSON* doc = NULL;
    const cJSON* scene = NULL;
    char base[1024];
    snprintf(base, sizeof base, "%s", project_dir && *project_dir ? project_dir : ".");
    if (cJSON_IsString(entry) && entry->valuestring[0]) {
        char path[2048];
        const char* rel = entry->valuestring;
        bool abs = rel[0] == '/' || rel[0] == '\\' || (rel[0] && rel[1] == ':');
        if (abs) snprintf(path, sizeof path, "%s", rel); else snprintf(path, sizeof path, "%s/%s", base, rel);
        char* text = sg_read_file(path, NULL);
        doc = text ? cJSON_Parse(text) : NULL;
        free(text);
        scene = doc;
        char* slash = NULL;
        for (char* p = path; *p; p++) if (*p == '/' || *p == '\\') slash = p;
        if (slash) { *slash = 0; snprintf(base, sizeof base, "%s", path); }
    } else if (cJSON_IsObject(entry)) {
        scene = entry;
    }
    if (!scene) { cJSON_Delete(doc); return NULL; }
    clip_def* defs = NULL;
    uint32_t count = 0, cap = 0, index = 0;
    sg_str joints = { 0 };
    const cJSON* m;
    cJSON_ArrayForEach(m, cJSON_GetObjectItemCaseSensitive(scene, "meshes")) {
        const cJSON* name = cJSON_GetObjectItemCaseSensitive(m, "name");
        char key[SCENE_KEY_MAX];
        if (cJSON_IsString(name)) snprintf(key, sizeof key, "%s", name->valuestring); else snprintf(key, sizeof key, "mesh%u", index);
        index++;
        const cJSON* g = cJSON_GetObjectItemCaseSensitive(m, "gltf");
        if (!cJSON_IsString(g)) continue;
        char path[2048];
        bool abs = g->valuestring[0] == '/' || g->valuestring[0] == '\\' || (g->valuestring[0] && g->valuestring[1] == ':');
        if (abs) snprintf(path, sizeof path, "%s", g->valuestring); else snprintf(path, sizeof path, "%s/%s", base, g->valuestring);
        cgltf_options opt = { 0 };
        cgltf_data* data = NULL;
        if (cgltf_parse_file(&opt, path, &data) != cgltf_result_success) continue;
        const cJSON* nodev = cJSON_GetObjectItemCaseSensitive(m, "node");
        const cgltf_node* rootn = NULL;
        if (cJSON_IsString(nodev))
            for (cgltf_size i = 0; i < data->nodes_count; i++)
                if (data->nodes[i].name && strcmp(data->nodes[i].name, nodev->valuestring) == 0) { rootn = &data->nodes[i]; break; }
        const cgltf_skin* skin = NULL;
        for (cgltf_size ni = 0; ni < data->nodes_count && !skin; ni++) {
            const cgltf_node* node = &data->nodes[ni];
            if (node->mesh && node->skin && (!rootn || node_in_subtree(node, rootn))) skin = node->skin;
        }
        if (skin) joint_defines(&joints, key, skin);
        for (cgltf_size ai = 0; skin && ai < data->animations_count; ai++) {
            const cgltf_animation* an = &data->animations[ai];
            bool hits = false;
            for (cgltf_size c = 0; c < an->channels_count && !hits; c++)
                hits = an->channels[c].target_node && skin_joint_index(skin, an->channels[c].target_node) >= 0;
            if (!hits) continue;
            if (count == cap) { cap = cap ? cap * 2 : 32; clip_def* p = realloc(defs, cap * sizeof *p); if (!p) break; defs = p; }
            snprintf(defs[count].mesh, sizeof defs[count].mesh, "%s", key);
            if (an->name && an->name[0]) snprintf(defs[count].name, sizeof defs[count].name, "%s", an->name);
            else snprintf(defs[count].name, sizeof defs[count].name, "anim%u", (unsigned)ai);
            count++;
        }
        cgltf_free(data);
    }
    cJSON_Delete(doc);
    sg_str s = { 0 };
    sg_str_appendf(&s, "// ---- scene clip ids (runtime clip table order; sgAnimPlay's clip argument)\n#define SG_CLIP_COUNT %uu\n", count);
    for (uint32_t i = 0; i < count; i++) {
        char a[SCENE_NAME_MAX], b[SCENE_NAME_MAX];
        sanitize(defs[i].mesh, a, sizeof a);
        sanitize(defs[i].name, b, sizeof b);
        sg_str_appendf(&s, "#ifndef SG_CLIP_%s_%s\n#define SG_CLIP_%s_%s %uu\n#endif\n", a, b, a, b, i);
        bool unique = true;
        for (uint32_t k = 0; k < count && unique; k++) if (k != i && strcmp(defs[k].name, defs[i].name) == 0) unique = false;
        if (unique) sg_str_appendf(&s, "#ifndef SG_CLIP_%s\n#define SG_CLIP_%s %uu\n#endif\n", b, b, i);
    }
    /* clip names for run-time lookup (sgAnimFindClip, sgpu_gsharp.glsl): FNV-1a 32 of each clip's name, in clip id order */
    if (count) {
        sg_str_append(&s, "#define SG_CLIP_NAME_HASHES uint[](");
        for (uint32_t i = 0; i < count; i++) {
            uint32_t h = 2166136261u;
            for (const unsigned char* p = (const unsigned char*)defs[i].name; *p; p++) { h ^= *p; h *= 16777619u; }
            sg_str_appendf(&s, "%s0x%08xu", i ? ", " : "", h);
        }
        sg_str_append(&s, ")\n");
    }
    if (joints.len) {
        sg_str_append(&s, "// ---- skeleton joint ids (runtime joint order; sgJointModel's joint argument)\n");
        sg_str_append(&s, joints.data);
    }
    sg_str_free(&joints);
    free(defs);
    return sg_str_take(&s);
}
