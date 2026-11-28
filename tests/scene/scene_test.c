/* scene_test.c — headless tests of the GPU scene module (validation on). Built and run by run.mjs.
   Usage: scene_test <native_dir> <out_dir> <move_entity.spv> */
#include "scene/scene_internal.h"
#include "core/core.h"

#include <stdio.h>
#include <stdlib.h>

#if defined(__clang__) || defined(__GNUC__)
#  pragma GCC diagnostic push
#  pragma GCC diagnostic ignored "-Wunused-function"
#  pragma GCC diagnostic ignored "-Wmissing-field-initializers"
#endif
#define STB_IMAGE_WRITE_STATIC   /* private copy; the DLL has its own (third_party/stb/stb_impl.c) */
#define STB_IMAGE_WRITE_IMPLEMENTATION
#include "../../third_party/stb/stb_image_write.h"
#if defined(__clang__) || defined(__GNUC__)
#  pragma GCC diagnostic pop
#endif

int run_live_tests(sg_context* ctx, const char* out_dir);
int run_bloom_tests(sg_context* ctx);

static int g_failures = 0;
static char g_out[1024], g_native[1024];
#define CHECK(cond, ...) do { if (cond) { printf("  ok   "); printf(__VA_ARGS__); printf("\n"); } \
                              else { printf("  FAIL "); printf(__VA_ARGS__); printf("  (%s:%d)\n", __FILE__, __LINE__); g_failures++; } } while (0)

static void logfn(void* user, int32_t level, const char* msg)
{
    (void)user;
    if (level >= SG_LOG_WARN) printf("    [%s] %s\n", level == SG_LOG_WARN ? "warn" : "error", msg);
}

static sg_result render(sg_scene* s, uint32_t w, uint32_t h)
{
    VkCommandBuffer cmd;
    sg_result r = sg_immediate_begin(s->ctx, &cmd);
    if (r) return r;
    r = sg_scene_render(s, cmd, w, h, 0.0f);
    sg_result e = sg_immediate_end(s->ctx, cmd);
    return r ? r : e;
}

typedef struct frame_pixels { uint8_t* rgba; uint32_t* ids; float* lin; uint32_t w, h; } frame_pixels;

static void frame_free(frame_pixels* f) { free(f->rgba); free(f->ids); free(f->lin); memset(f, 0, sizeof *f); }

/* reads color/ids/linear depth; rows converted to top-down */
static bool grab(sg_scene* s, const char* png_name, frame_pixels* f)
{
    const sg_scene_targets* t = sg_scene_get_targets(s);
    if (!t) return false;
    uint32_t w = t->width, h = t->height;
    f->w = w; f->h = h;
    uint8_t* rgba = malloc((size_t)w * h * 4);
    uint32_t* ids = malloc((size_t)w * h * 8);
    float* lin = malloc((size_t)w * h * 4);
    f->rgba = malloc((size_t)w * h * 4); f->ids = malloc((size_t)w * h * 4); f->lin = malloc((size_t)w * h * 4);
    bool ok = sg_scene_read_target(s, t->color, rgba, (size_t)w * h * 4) == SG_OK &&
              sg_scene_read_target(s, t->ids, ids, (size_t)w * h * 8) == SG_OK &&
              sg_scene_read_target(s, t->linear_depth, lin, (size_t)w * h * 4) == SG_OK;
    for (uint32_t y = 0; y < h; y++) {
        memcpy(f->rgba + (size_t)y * w * 4, rgba + (size_t)(h - 1 - y) * w * 4, (size_t)w * 4);
        for (uint32_t x = 0; x < w; x++) f->ids[(size_t)y * w + x] = ids[((size_t)(h - 1 - y) * w + x) * 2];
        memcpy(f->lin + (size_t)y * w, lin + (size_t)(h - 1 - y) * w, (size_t)w * 4);
    }
    free(rgba); free(ids); free(lin);
    if (ok && png_name) {
        char path[1200];
        snprintf(path, sizeof path, "%s/%s", g_out, png_name);
        stbi_write_png(path, (int)w, (int)h, 4, f->rgba, (int)w * 4);
        printf("    wrote %s\n", path);
    }
    return ok;
}

static const uint8_t* px(const frame_pixels* f, uint32_t x, uint32_t y) { return f->rgba + ((size_t)y * f->w + x) * 4; }
static uint32_t id_at(const frame_pixels* f, uint32_t x, uint32_t y) { return f->ids[(size_t)y * f->w + x]; }

/* id of the entity covering most of the image, among those listed */
static uint32_t count_id(const frame_pixels* f, uint32_t id)
{
    uint32_t n = 0;
    for (size_t i = 0; i < (size_t)f->w * f->h; i++) n += f->ids[i] == id;
    return n;
}

static bool find_id_center(const frame_pixels* f, uint32_t id, uint32_t* cx, uint32_t* cy)
{
    uint64_t sx = 0, sy = 0, n = 0;
    for (uint32_t y = 0; y < f->h; y++)
        for (uint32_t x = 0; x < f->w; x++)
            if (id_at(f, x, y) == id) { sx += x; sy += y; n++; }
    if (!n) return false;
    *cx = (uint32_t)(sx / n); *cy = (uint32_t)(sy / n);
    return true;
}

/* ------------------------------------------------------------------ tests */

static void test_basic(sg_context* ctx)
{
    printf("basic scene (examples/scene-basic/scene.json)\n");
    sg_scene* s = NULL;
    sg_result r = sg_scene_create(ctx, &(sg_scene_desc){ 0 }, &s);
    CHECK(r == SG_OK, "create (%s)", r ? sg_last_error() : "");
    if (r) return;
    char path[1200];
    snprintf(path, sizeof path, "%s/examples/scene-basic/scene.json", g_native);
    r = sg_scene_load_file(s, path);
    CHECK(r == SG_OK, "load %s (%s)", path, r ? sg_last_error() : "");
    CHECK(sg_scene_entity_count(s) == 6, "6 entities (%u)", sg_scene_entity_count(s));
    const sg_scene_entity* box = sg_scene_find_entity(s, 2);
    CHECK(box && box->body != NULL, "entity 2 has a body for physics");
    r = render(s, 960, 540);
    CHECK(r == SG_OK, "render 960x540 (%s)", r ? sg_last_error() : "");
    frame_pixels f = { 0 };
    CHECK(grab(s, "basic.png", &f), "read back targets");

    /* nonzero, varied shading */
    double sum = 0, sum2 = 0;
    size_t n = (size_t)f.w * f.h;
    for (size_t i = 0; i < n; i++) { double l = f.rgba[i * 4] + f.rgba[i * 4 + 1] + f.rgba[i * 4 + 2]; sum += l; sum2 += l * l; }
    double mean = sum / n, var = sum2 / n - mean * mean;
    CHECK(mean > 60 && var > 400, "shading nonzero and varied (mean %.1f, stddev %.1f)", mean, sqrt(var));

    /* every visible entity appears in the id buffer */
    for (uint32_t id = 1; id <= 6; id++) CHECK(count_id(&f, id) > 50, "entity %u visible (%u px)", id, count_id(&f, id));
    /* red box should be red-dominant at its center */
    uint32_t cx = 0, cy = 0;
    if (find_id_center(&f, 2, &cx, &cy)) {
        const uint8_t* p = px(&f, cx, cy);
        CHECK(p[0] > p[1] + 20 && p[0] > p[2] + 20, "red box is red at (%u,%u): %u %u %u", cx, cy, p[0], p[1], p[2]);
        uint32_t picked = 0;
        r = sg_scene_pick(s, cx, cy, &picked);
        CHECK(r == SG_OK && picked == 2, "pick(%u,%u) = %u (expected 2)", cx, cy, picked);
    } else CHECK(false, "red box not found");
    uint32_t sky = 99;
    sg_scene_pick(s, f.w / 2, 2, &sky);
    CHECK(sky == 0, "pick on sky = %u (expected 0)", sky);
    CHECK(f.lin[(size_t)cy * f.w + cx] > 5.0f && f.lin[(size_t)cy * f.w + cx] < 12.0f, "linear depth at box %.2f m", f.lin[(size_t)cy * f.w + cx]);

    /* async pick */
    sg_scene_pick_async(s, cx, f.h - 1 - cy < f.h ? cy : 0);
    uint32_t aid = 0;
    sg_result pr = 1;
    for (int i = 0; i < 4 && pr == 1; i++) { render(s, 960, 540); pr = sg_scene_pick_poll(s, &aid); }
    CHECK(pr == SG_OK && aid == 2, "async pick = %u", aid);

    sg_scene_stats st;
    sg_scene_get_stats(s, &st);
    CHECK(st.drawn == 6, "culling: %u of 6 drawn, %u shadow casters drawn", st.drawn, st.shadow_drawn);

    /* editor overlays: grid, outline of selected entity, gizmo lines */
    uint32_t sel = 3;
    sg_scene_set_selection(s, &sel, 1);
    sg_scene_set_overlays(s, SG_SCENE_OVERLAY_GRID | SG_SCENE_OVERLAY_OUTLINE | SG_SCENE_OVERLAY_LINES);
    sg_scene_line lines[3] = {
        { { 2.2f, 0.75f, -0.8f }, 0xff0000ffu, { 3.7f, 0.75f, -0.8f }, 0xff0000ffu },
        { { 2.2f, 0.75f, -0.8f }, 0xff00ff00u, { 2.2f, 2.25f, -0.8f }, 0xff00ff00u },
        { { 2.2f, 0.75f, -0.8f }, 0xffff0000u, { 2.2f, 0.75f, 0.7f }, 0xffff0000u },
    };
    sg_scene_set_lines(s, lines, 3);
    render(s, 960, 540);
    frame_pixels g = { 0 };
    grab(s, "basic_editor.png", &g);
    uint32_t orange = 0;
    for (size_t i = 0; i < (size_t)g.w * g.h; i++) if (g.rgba[i * 4] > 240 && g.rgba[i * 4 + 1] > 130 && g.rgba[i * 4 + 1] < 180 && g.rgba[i * 4 + 2] < 60) orange++;
    CHECK(orange > 200, "selection outline drawn (%u px)", orange);
    frame_free(&g);

    /* to_json captures GPU transforms */
    float np[3] = { 0.0f, 3.0f, 0.0f };
    sg_scene_set_transform(s, 2, np, NULL, NULL);
    char* json = sg_scene_to_json(s);
    CHECK(json && strstr(json, "\"position\":\t[0, 3, 0]") != NULL, "to_json reflects set_transform");
    if (json) {
        char jp[1200];
        snprintf(jp, sizeof jp, "%s/basic_roundtrip.json", g_out);
        sg_write_file(jp, json, strlen(json));
        /* reload the written JSON: same ids keep slots */
        uint32_t slot3 = sg_scene_find_entity(s, 3)->slot;
        r = sg_scene_load_json(s, json, s->base_dir);
        CHECK(r == SG_OK && sg_scene_find_entity(s, 3)->slot == slot3, "reload keeps slot of entity 3 (%u)", slot3);
        free(json);
    }
    frame_free(&f);
    sg_scene_destroy(s);
}

static void test_depth_and_culling(sg_context* ctx)
{
    printf("depth order + culling\n");
    /* near red box at z=0 occludes far blue box at z=-6 (both straight ahead); 10 boxes behind the camera */
    char json[8192];
    int n = snprintf(json, sizeof json,
        "{\"schema\":1,\"camera\":{\"position\":[0,0,5],\"target\":[0,0,0],\"fov\":50},"
        "\"environment\":{\"sun\":{\"direction\":[0,-1,-0.3]}},"
        "\"materials\":[{\"name\":\"red\",\"color\":[0.8,0.05,0.05]},{\"name\":\"blue\",\"color\":[0.05,0.05,0.8]}],"
        "\"meshes\":[{\"name\":\"box\",\"primitive\":\"box\",\"size\":[1,1,1]},{\"name\":\"big\",\"primitive\":\"box\",\"size\":[4,4,1]}],"
        "\"entities\":[{\"id\":10,\"mesh\":\"box\",\"material\":\"red\",\"position\":[0,0,0]},"
        "{\"id\":20,\"mesh\":\"big\",\"material\":\"blue\",\"position\":[0,0,-6]}");
    for (int i = 0; i < 10; i++) n += snprintf(json + n, sizeof json - n, ",{\"id\":%d,\"mesh\":\"box\",\"position\":[%d,0,12]}", 100 + i, i - 5);
    snprintf(json + n, sizeof json - n, "]}");
    sg_scene* s = NULL;
    sg_scene_create(ctx, NULL, &s);
    sg_result r = sg_scene_load_json(s, json, ".");
    CHECK(r == SG_OK, "load (%s)", r ? sg_last_error() : "");
    render(s, 400, 300);
    frame_pixels f = { 0 };
    grab(s, "depth.png", &f);
    uint32_t c = id_at(&f, 200, 150);
    CHECK(c == 10, "center pixel is the near box (id %u)", c);
    const uint8_t* p = px(&f, 200, 150);
    CHECK(p[0] > p[2], "center pixel red over blue (%u,%u,%u)", p[0], p[1], p[2]);
    CHECK(count_id(&f, 20) > 1000, "far box visible around the near one (%u px)", count_id(&f, 20));
    float dn = f.lin[150 * 400 + 200], df = f.lin[150 * 400 + 30];
    CHECK(fabsf(dn - 4.5f) < 0.05f, "linear depth of near face %.3f (expected 4.5)", dn);
    CHECK(id_at(&f, 30, 150) != 20 || fabsf(df - 10.5f) < 0.2f, "linear depth of far face %.3f (expected ~10.5)", df);
    sg_scene_stats st;
    sg_scene_get_stats(s, &st);
    CHECK(st.drawn == 2, "frustum culling: %u drawn of %u entities (expected 2)", st.drawn, st.entities);

    /* update: remove the far box, add a new one; kept ids keep their slot */
    uint32_t slot10 = sg_scene_find_entity(s, 10)->slot;
    r = sg_scene_load_json(s,
        "{\"schema\":1,\"camera\":{\"position\":[0,0,5],\"target\":[0,0,0]},"
        "\"meshes\":[{\"name\":\"box\",\"primitive\":\"box\"}],"
        "\"entities\":[{\"id\":30,\"mesh\":\"box\",\"position\":[1.5,0,0]},{\"id\":10,\"mesh\":\"box\",\"position\":[0,0,0]}]}", ".");
    CHECK(r == SG_OK && sg_scene_find_entity(s, 10)->slot == slot10 && !sg_scene_find_entity(s, 20), "update keeps slot %u for id 10, drops id 20", slot10);
    render(s, 400, 300);
    sg_scene_get_stats(s, &st);
    CHECK(st.drawn == 2, "after update %u drawn (expected 2)", st.drawn);
    frame_free(&f);
    sg_scene_destroy(s);
}

/* sprites: quads with billboard materials face the camera even when the entity is turned edge-on; additive adds */
static void test_sprites(sg_context* ctx)
{
    printf("sprites (billboard / additive materials)\n");
    const char* json =
        "{\"schema\":1,\"camera\":{\"position\":[0,0,5],\"target\":[0,0,0],\"fov\":50},"
        "\"materials\":[{\"name\":\"red\",\"color\":[0.9,0.05,0.05],\"unlit\":true,\"billboard\":\"always\"},"
        "{\"name\":\"yel\",\"color\":[0.9,0.9,0.05],\"unlit\":true,\"billboard\":\"y\"},"
        "{\"name\":\"green\",\"color\":[0.05,0.8,0.05,0.8],\"unlit\":true,\"billboard\":true,\"additive\":true},"
        "{\"name\":\"blue\",\"color\":[0.05,0.05,0.8],\"unlit\":true}],"
        "\"meshes\":[{\"name\":\"quad\",\"primitive\":\"quad\",\"size\":[1,1]},{\"name\":\"box\",\"primitive\":\"box\",\"size\":[2,2,0.2]}],"
        "\"entities\":["
        "{\"id\":1,\"mesh\":\"quad\",\"material\":\"red\",\"position\":[-1.3,0.6,0],\"rotation\":[0,0.7071068,0,0.7071068]},"
        "{\"id\":3,\"mesh\":\"quad\",\"material\":\"yel\",\"position\":[-1.3,-0.7,0],\"rotation\":[0,0.7071068,0,0.7071068],\"scale\":[0.8,0.8,1]},"
        "{\"id\":2,\"mesh\":\"quad\",\"material\":\"green\",\"position\":[1.3,0,0],\"rotation\":[0,0.7071068,0,0.7071068]},"
        "{\"id\":4,\"mesh\":\"box\",\"material\":\"blue\",\"position\":[1.3,0,-2]}]}";
    sg_scene* s = NULL;
    sg_scene_create(ctx, NULL, &s);
    sg_result r = sg_scene_load_json(s, json, ".");
    CHECK(r == SG_OK && sg_scene_diagnostics(s)[0] == 0, "load (%s %s)", r ? sg_last_error() : "", sg_scene_diagnostics(s));
    render(s, 400, 300);
    frame_pixels f = { 0 };
    grab(s, "sprites.png", &f);
    CHECK(count_id(&f, 1) > 1500, "edge-on billboard faces the camera (%u px)", count_id(&f, 1));
    CHECK(count_id(&f, 3) > 900, "edge-on Y billboard faces the camera (%u px)", count_id(&f, 3));
    /* the additive quad over the blue box: blue + green, the box stays pickable through it */
    uint32_t gx = 0, gy = 0, both = 0;
    for (uint32_t y = 0; y < 300; y++)
        for (uint32_t x = 200; x < 400; x++) {
            const uint8_t* q = px(&f, x, y);
            if (q[1] > 90 && q[2] > 90 && id_at(&f, x, y) == 4) { both++; gx = x; gy = y; }
        }
    CHECK(both > 800, "additive sprite adds green over the blue box (%u px, e.g. %u,%u)", both, gx, gy);
    frame_free(&f);
    sg_scene_destroy(s);
}

static void test_gltf(sg_context* ctx)
{
    printf("glTF (Khronos Duck.glb + Box.glb)\n");
    char base[1200];
    snprintf(base, sizeof base, "%s/examples/scene-gltf", g_native);
    char path[1300];
    snprintf(path, sizeof path, "%s/scene.json", base);
    sg_scene* s = NULL;
    sg_scene_create(ctx, NULL, &s);
    sg_result r = sg_scene_load_file(s, path);
    CHECK(r == SG_OK, "load %s (%s)", path, r ? sg_last_error() : "");
    CHECK(sg_scene_diagnostics(s)[0] == 0, "no diagnostics: %s", sg_scene_diagnostics(s));
    int32_t duck = sg_scene_mesh_find(s, "duck");
    sg_scene_mesh_data md = { 0 };
    if (duck >= 0) sg_scene_mesh_get(s, (uint32_t)duck, &md);
    CHECK(duck >= 0 && md.vertex_count > 1000 && md.index_count > 3000, "duck mesh: %u vertices, %u indices", md.vertex_count, md.index_count);
    /* the box sg_game_get_entity_bounds hands out for a glTF mesh: exactly the vertices' extent, not a default box */
    {
        float lo[3] = { 1e30f, 1e30f, 1e30f }, hi[3] = { -1e30f, -1e30f, -1e30f };
        for (uint32_t v = 0; v < md.vertex_count; v++)
            for (int k = 0; k < 3; k++) { float p = md.vertices[v * 8 + k]; lo[k] = p < lo[k] ? p : lo[k]; hi[k] = p > hi[k] ? p : hi[k]; }
        bool exact = md.vertex_count > 0;
        for (int k = 0; k < 3 && exact; k++) exact = md.aabb_min[k] == lo[k] && md.aabb_max[k] == hi[k] && hi[k] > lo[k];
        CHECK(exact, "duck bounds = its vertices' extent: [%.3f %.3f %.3f] .. [%.3f %.3f %.3f]",
              md.aabb_min[0], md.aabb_min[1], md.aabb_min[2], md.aabb_max[0], md.aabb_max[1], md.aabb_max[2]);
    }
    sg_scene_stats st;
    render(s, 800, 500);
    sg_scene_get_stats(s, &st);
    CHECK(st.textures == 1, "duck base color texture loaded (%u layer)", st.textures);
    frame_pixels f = { 0 };
    grab(s, "gltf.png", &f);
    uint32_t cx, cy;
    bool found = find_id_center(&f, 1, &cx, &cy);
    CHECK(found && count_id(&f, 1) > 2000, "duck visible (%u px)", count_id(&f, 1));
    if (found) {
        const uint8_t* p = px(&f, cx, cy);
        CHECK(p[0] > 100 && p[1] > 60 && p[2] < p[0], "duck is textured yellow-ish at center: %u %u %u", p[0], p[1], p[2]);
    }
    CHECK(count_id(&f, 2) > 1000, "Box.glb visible (%u px)", count_id(&f, 2));
    frame_free(&f);
    sg_scene_destroy(s);
    /* scene materials with maps (normalTexture / ormTexture / emissiveTexture): the files load into their arrays, a missing
       one is a diagnostic */
    {
        char mdir[1200];
        snprintf(mdir, sizeof mdir, "%s/examples/island-gs", g_native);
        sg_scene_create(ctx, NULL, &s);
        r = sg_scene_load_json(s,
            "{\"schema\":1,\"camera\":{\"position\":[0,0,3],\"target\":[0,0,0]},"
            "\"materials\":[{\"name\":\"m\",\"color\":[1,1,1],\"normalTexture\":\"textures/planet/biome-cold-normal.png\","
            "\"ormTexture\":\"models/stylized/nature_9abbd6212e_normal.png\",\"emissiveTexture\":\"nope/missing.png\"}],"
            "\"meshes\":[{\"name\":\"b\",\"primitive\":\"box\"}],\"entities\":[{\"id\":1,\"mesh\":\"b\",\"material\":\"m\"}]}", mdir);
        render(s, 200, 150);
        sg_scene_get_stats(s, &st);
        const char* dg = sg_scene_diagnostics(s);
        CHECK(r == SG_OK && st.textures >= 2 && dg && strstr(dg, "emissiveTexture") && !strstr(dg, "normalTexture") && !strstr(dg, "ormTexture"),
              "material maps: %u texture layers, diagnostics: %s", st.textures, dg ? dg : "");
        sg_scene_destroy(s);
    }
}

/* gameplay compute pass using shaders/scene/sgpu_scene.glsl moves an entity on the GPU */
static void test_gameplay_compute(sg_context* ctx, const char* spv_path)
{
    printf("gameplay compute writes sg_instances (bindings 16..20)\n");
    sg_scene* s = NULL;
    sg_scene_create(ctx, NULL, &s);
    sg_scene_load_json(s,
        "{\"schema\":1,\"camera\":{\"position\":[0,0,6],\"target\":[0,0,0]},"
        "\"meshes\":[{\"name\":\"ball\",\"primitive\":\"sphere\",\"radius\":0.5}],"
        "\"entities\":[{\"id\":7,\"mesh\":\"ball\",\"position\":[-1.5,0,0]},{\"id\":42,\"mesh\":\"ball\",\"position\":[0,0,0]}]}", ".");
    sg_spirv spv = { 0 };
    sg_result r = sg_spirv_load_file(spv_path, &spv);
    CHECK(r == SG_OK, "load %s", spv_path);
    if (r) { sg_scene_destroy(s); return; }
    sg_binding_layout layout[8] = { { 16, SG_BIND_STORAGE_BUFFER }, { 17, SG_BIND_STORAGE_BUFFER }, { 18, SG_BIND_STORAGE_BUFFER },
                                    { 19, SG_BIND_STORAGE_BUFFER }, { 20, SG_BIND_STORAGE_BUFFER }, { 21, SG_BIND_STORAGE_BUFFER },
                                    { 22, SG_BIND_STORAGE_BUFFER }, { 23, SG_BIND_STORAGE_BUFFER } };
    sg_pipeline pipe;
    r = sg_compute_pipeline_create(ctx, &spv, "main", layout, 8, 0, &pipe);
    CHECK(r == SG_OK, "pipeline (%s)", r ? sg_last_error() : "");
    sg_bind binds[8];
    sg_scene_gameplay_binds(s, 16, binds);
    VkCommandBuffer cmd;
    sg_immediate_begin(ctx, &cmd);
    sg_cmd_dispatch(cmd, &pipe, binds, 8, NULL, 0, 1, 1, 1);   /* moves entity 42 to (1.5, 0, 0) */
    sg_cmd_barrier(cmd);
    sg_scene_render(s, cmd, 400, 300, 0);
    sg_immediate_end(ctx, cmd);
    frame_pixels f = { 0 };
    grab(s, "gameplay.png", &f);
    uint32_t cx = 0, cy = 0;
    bool found = find_id_center(&f, 42, &cx, &cy);
    CHECK(found && cx > 260, "entity 42 moved right by the compute pass (center x %u)", cx);
    char* json = sg_scene_to_json(s);
    CHECK(json && strstr(json, "[1.5, 0, 0]"), "to_json reads the GPU-written transform");
    free(json);
    /* a structural edit (the editor resends its document, which still has 42 at the origin, plus a new entity): 42 keeps
       the place the GPU gave it; 7, whose place the document changes, moves */
    r = sg_scene_load_json(s,
        "{\"schema\":1,\"camera\":{\"position\":[0,0,6],\"target\":[0,0,0]},"
        "\"meshes\":[{\"name\":\"ball\",\"primitive\":\"sphere\",\"radius\":0.5}],"
        "\"entities\":[{\"id\":7,\"mesh\":\"ball\",\"position\":[-1.5,1,0]},{\"id\":42,\"mesh\":\"ball\",\"position\":[0,0,0]},"
        "{\"id\":9,\"mesh\":\"ball\",\"position\":[0,-1.5,0]}]}", ".");
    const sg_scene_entity* e42 = sg_scene_find_entity(s, 42);
    const sg_scene_entity* e7 = sg_scene_find_entity(s, 7);
    render(s, 400, 300);
    json = sg_scene_to_json(s);
    CHECK(r == SG_OK && e42 && fabsf(e42->position[0]) < 1e-4f && e7 && fabsf(e7->position[1] - 1.0f) < 1e-4f && json && strstr(json, "[1.5, 0, 0]"),
          "structural edit: entity 42 keeps its GPU-moved place on the GPU (its record keeps the document's x %.2f), entity 7 takes the document's new one (y %.2f)",
          e42 ? e42->position[0] : -99.0f, e7 ? e7->position[1] : -99.0f);
    free(json);
    /* and a reset puts it back where the document says */
    r = sg_scene_reset_gpu(s);
    render(s, 400, 300);
    json = sg_scene_to_json(s);
    CHECK(r == SG_OK && json && !strstr(json, "[1.5, 0, 0]"), "reset after the edit: entity 42 back at the document's place");
    free(json);
    frame_free(&f);
    sg_pipeline_destroy(ctx, &pipe);
    sg_spirv_free(&spv);
    sg_scene_destroy(s);
}

/* a gameplay pass drives the camera through sg_camera (binding 21); the editor override still wins */
static void test_gpu_camera(sg_context* ctx, const char* spv_path)
{
    printf("GPU-driven camera (sg_camera, binding 21)\n");
    sg_scene* s = NULL;
    sg_scene_create(ctx, NULL, &s);
    /* red box at +z (in front of the file camera only), blue box on the -x side */
    sg_scene_load_json(s,
        "{\"schema\":1,\"camera\":{\"position\":[0,0,6],\"target\":[0,0,0],\"fov\":50},"
        "\"materials\":[{\"name\":\"red\",\"color\":[0.8,0.05,0.05]},{\"name\":\"blue\",\"color\":[0.05,0.05,0.8]}],"
        "\"meshes\":[{\"name\":\"box\",\"primitive\":\"box\"}],"
        "\"entities\":[{\"id\":1,\"mesh\":\"box\",\"material\":\"red\",\"position\":[0,0,2]},"
        "{\"id\":2,\"mesh\":\"box\",\"material\":\"blue\",\"position\":[-3,0,0],\"tint\":[0.2,1,0.2,1]}]}", ".");
    render(s, 400, 300);
    frame_pixels a = { 0 };
    grab(s, "camera_file.png", &a);
    CHECK(id_at(&a, 200, 150) == 1, "file camera sees the red box at the center (id %u)", id_at(&a, 200, 150));

    sg_spirv spv = { 0 };
    sg_result r = sg_spirv_load_file(spv_path, &spv);
    CHECK(r == SG_OK, "load %s", spv_path);
    if (r) { frame_free(&a); sg_scene_destroy(s); return; }
    sg_binding_layout layout[8] = { { 16, SG_BIND_STORAGE_BUFFER }, { 17, SG_BIND_STORAGE_BUFFER }, { 18, SG_BIND_STORAGE_BUFFER },
                                    { 19, SG_BIND_STORAGE_BUFFER }, { 20, SG_BIND_STORAGE_BUFFER }, { 21, SG_BIND_STORAGE_BUFFER },
                                    { 22, SG_BIND_STORAGE_BUFFER }, { 23, SG_BIND_STORAGE_BUFFER } };
    sg_pipeline pipe;
    r = sg_compute_pipeline_create(ctx, &spv, "main", layout, 8, 0, &pipe);
    CHECK(r == SG_OK, "pipeline (%s)", r ? sg_last_error() : "");
    sg_bind binds[8];
    CHECK(sg_scene_gameplay_binds(s, 16, binds) == 8, "8 gameplay binds");
    VkCommandBuffer cmd;
    sg_immediate_begin(ctx, &cmd);
    sg_cmd_dispatch(cmd, &pipe, binds, 8, NULL, 0, 1, 1, 1);   /* camera at (-6,0,0) looking at the origin */
    sg_cmd_barrier(cmd);
    sg_scene_render(s, cmd, 400, 300, 0);
    sg_immediate_end(ctx, cmd);
    frame_pixels b = { 0 };
    grab(s, "camera_gpu.png", &b);
    uint32_t c = id_at(&b, 200, 150);
    CHECK(c == 2, "GPU camera now sees the (tinted) blue box at the center (id %u)", c);
    const uint8_t* p = px(&b, 200, 150);
    CHECK(p[1] > p[0], "tint [0.2,1,0.2] applied (%u,%u,%u)", p[0], p[1], p[2]);
    uint32_t picked = 0;
    sg_scene_pick(s, 200, 150, &picked);
    CHECK(picked == 2, "picking follows the GPU camera (%u)", picked);
    sg_scene_stats st;
    sg_scene_get_stats(s, &st);
    CHECK(st.drawn >= 1, "culling uses the GPU camera frustum (%u drawn)", st.drawn);

    /* the editor override beats the enabled GPU camera */
    float eye[3] = { 0, 0, 6 }, tgt[3] = { 0, 0, 0 };
    sg_scene_set_camera_lookat(s, eye, tgt, 50, 0.1f, 100);
    render(s, 400, 300);
    frame_pixels e = { 0 };
    grab(s, NULL, &e);
    CHECK(id_at(&e, 200, 150) == 1, "editor override wins over the GPU camera (id %u)", id_at(&e, 200, 150));
    sg_scene_set_camera(s, NULL, NULL);
    render(s, 400, 300);
    frame_pixels g = { 0 };
    grab(s, NULL, &g);
    CHECK(id_at(&g, 200, 150) == 2, "override cleared: GPU camera again (id %u)", id_at(&g, 200, 150));
    frame_free(&a); frame_free(&b); frame_free(&e); frame_free(&g);
    sg_pipeline_destroy(ctx, &pipe);
    sg_spirv_free(&spv);
    sg_scene_destroy(s);
}

/* Sun shadow stability: as the camera translates or turns, the shadow map may only move by whole texels, i.e. a fixed
   world point keeps the same sub-texel position (otherwise shadow edges shimmer). */
static void test_shadow_stability(sg_context* ctx)
{
    printf("shadow map texel snapping\n");
    sg_scene* s = NULL;
    sg_scene_create(ctx, NULL, &s);
    sg_scene_load_json(s, "{\"schema\":1,\"meshes\":[{\"name\":\"b\",\"primitive\":\"box\"}],\"entities\":[{\"id\":1,\"mesh\":\"b\"}]}", ".");
    const float probe[4] = { 3.3f, 0.7f, -2.1f, 1.0f };
    double fx0 = 0, fy0 = 0, worst = 0;
    render(s, 320, 200);   /* targets exist, so set_camera_lookat uses the real aspect */
    for (int i = 0; i < 12; i++) {
        float eye[3] = { 0.137f * i, 2.0f + 0.0113f * i, 6.0f - 0.071f * i };
        float tgt[3] = { 0.3f * sinf(i * 0.4f), 0, 0.25f * cosf(i * 0.3f) };
        sg_scene_set_camera_lookat(s, eye, tgt, 60, 0.1f, 500);
        render(s, 320, 200);
        scene_frame f;
        sg_immediate_download(ctx, &s->frame_ubo, 0, &f, sizeof f);
        float c[4];
        m4_transform(f.shadow_view_proj, probe, c);
        double tx = (c[0] / c[3] * 0.5 + 0.5) * s->desc.shadow_size, ty = (c[1] / c[3] * 0.5 + 0.5) * s->desc.shadow_size;
        double fx = tx - floor(tx), fy = ty - floor(ty);
        if (i == 0) { fx0 = fx; fy0 = fy; continue; }
        double dx = fabs(fx - fx0), dy = fabs(fy - fy0);
        if (dx > 0.5) dx = 1.0 - dx;
        if (dy > 0.5) dy = 1.0 - dy;
        if (dx > worst) worst = dx;
        if (dy > worst) worst = dy;
    }
    CHECK(worst < 0.01, "a fixed world point keeps its sub-texel position as the camera moves/turns (max drift %.4f texel)", worst);
    sg_scene_destroy(s);
}

/* GPU instance pool: allocate 100 instances from a compute pass, render them, free them from another pass */
static sg_result load_spv_pipe(sg_context* ctx, const char* name, sg_pipeline* pipe)
{
    char path[1300];
    snprintf(path, sizeof path, "%s/%s.spv", g_out, name);
    sg_spirv spv = { 0 };
    sg_result r = sg_spirv_load_file(path, &spv);
    sg_binding_layout layout[8];
    for (uint32_t i = 0; i < 8; i++) layout[i] = (sg_binding_layout){ 16 + i, SG_BIND_STORAGE_BUFFER };
    if (!r) r = sg_compute_pipeline_create(ctx, &spv, "main", layout, 8, 0, pipe);
    sg_spirv_free(&spv);
    return r;
}

static void test_gpu_pool(sg_context* ctx)
{
    printf("GPU instance pool (sgSceneAllocInstance / sgSceneFreeInstance, binding 22)\n");
    sg_scene* s = NULL;
    sg_scene_create(ctx, NULL, &s);
    sg_result r = sg_scene_load_json(s,
        "{\"schema\":1,\"gpu_instances\":256,\"camera\":{\"position\":[0,9,9],\"target\":[0,0,0]},"
        "\"meshes\":[{\"name\":\"box\",\"primitive\":\"box\"}],"
        "\"entities\":[{\"id\":1,\"mesh\":\"box\",\"position\":[0,-1,0],\"scale\":[12,0.2,12]}]}", ".");
    sg_scene_gpu gpu;
    sg_scene_get_gpu(s, &gpu);
    CHECK(r == SG_OK && gpu.pool_size == 256 && gpu.pool_base >= 1, "pool of %u slots at %u (%s)", gpu.pool_size, gpu.pool_base, r ? sg_last_error() : "");
    sg_pipeline alloc = { 0 }, freep = { 0 };
    r = load_spv_pipe(ctx, "alloc_instances", &alloc);
    if (!r) r = load_spv_pipe(ctx, "free_instances", &freep);
    CHECK(r == SG_OK, "pipelines (%s)", r ? sg_last_error() : "");
    sg_bind binds[8];
    sg_scene_gameplay_binds(s, 16, binds);
    VkCommandBuffer cmd;
    sg_immediate_begin(ctx, &cmd);
    sg_cmd_dispatch(cmd, &alloc, binds, 8, NULL, 0, 2, 1, 1);
    sg_cmd_barrier(cmd);
    sg_scene_render(s, cmd, 400, 300, 0);
    sg_immediate_end(ctx, cmd);
    sg_scene_stats st;
    sg_scene_get_stats(s, &st);
    frame_pixels f = { 0 };
    grab(s, "gpu_pool.png", &f);
    uint32_t seen = 0;
    for (uint32_t id = 1000; id < 1100; id++) seen += count_id(&f, id) > 0;
    uint32_t top = 0;
    sg_immediate_download(ctx, gpu.alloc, 0, &top, 4);
    CHECK(st.drawn == 101 && seen >= 95 && top == 156, "100 GPU-allocated boxes drawn (%u draws, %u ids on screen, %u slots left)", st.drawn, seen, top);
    sg_immediate_begin(ctx, &cmd);
    sg_cmd_dispatch(cmd, &freep, binds, 8, NULL, 0, 4, 1, 1);
    sg_cmd_barrier(cmd);
    sg_scene_render(s, cmd, 400, 300, 0);
    sg_immediate_end(ctx, cmd);
    sg_scene_get_stats(s, &st);
    sg_immediate_download(ctx, gpu.alloc, 0, &top, 4);
    CHECK(st.drawn == 1 && top == 256, "freed: %u draws, %u slots free", st.drawn, top);
    /* CPU entities never land in the pool */
    sg_scene_load_json(s, "{\"schema\":1,\"gpu_instances\":256,\"meshes\":[{\"name\":\"box\",\"primitive\":\"box\"}],\"entities\":[{\"id\":1,\"mesh\":\"box\"},{\"id\":2,\"mesh\":\"box\"},{\"id\":3,\"mesh\":\"box\"}]}", ".");
    bool outside = true;
    for (uint32_t i = 0; i < sg_scene_entity_count(s); i++) {
        uint32_t slot = sg_scene_entity_at(s, i)->slot;
        if (slot >= gpu.pool_base && slot < gpu.pool_base + gpu.pool_size) outside = false;
    }
    CHECK(outside, "CPU entity slots stay outside the pool");
    frame_free(&f);
    sg_pipeline_destroy(ctx, &alloc);
    sg_pipeline_destroy(ctx, &freep);
    sg_scene_destroy(s);
}

/* s&box light units: a point light of intensity 1 just above a white floor lights it brightly and reaches 0 at its
   radius (smooth (1 - (d/r)^2)^2 window, no inverse square) */
static void test_light_units(sg_context* ctx)
{
    printf("point light units (s&box style)\n");
    sg_scene* s = NULL;
    sg_scene_create(ctx, NULL, &s);
    sg_scene_load_json(s,
        "{\"schema\":1,\"camera\":{\"position\":[0,6,0.01],\"target\":[0,0,0],\"fov\":60},"
        "\"environment\":{\"sun\":{\"intensity\":0},\"ambient\":[0,0,0],\"sky_top\":[0,0,0],\"sky_horizon\":[0,0,0]},"
        "\"materials\":[{\"name\":\"white\",\"color\":[0.8,0.8,0.8],\"roughness\":1}],"
        "\"meshes\":[{\"name\":\"floor\",\"primitive\":\"plane\",\"size\":[30,30]}],"
        "\"entities\":[{\"id\":1,\"mesh\":\"floor\",\"material\":\"white\"}],"
        "\"lights\":[{\"type\":\"point\",\"position\":[0,2.03,0],\"color\":[1,1,1],\"intensity\":1,\"range\":10.16}]}", ".");
    render(s, 400, 400);
    frame_pixels f = { 0 };
    grab(s, "light_units.png", &f);
    const uint8_t* c = px(&f, 200, 200);
    /* floor 5.4 m from the light at the image corner region: (1 - (5.4/10.16)^2)^2 ~ 0.5 of the centre */
    const uint8_t* edge = px(&f, 5, 200);
    CHECK(c[0] > 150 && c[1] > 150, "floor under the light is bright (%u %u %u)", c[0], c[1], c[2]);
    CHECK(edge[0] > 20 && edge[0] < c[0], "falls off towards the radius (%u at the edge)", edge[0]);
    frame_free(&f);
    sg_scene_destroy(s);
}

static sg_result render_at(sg_scene* s, uint32_t w, uint32_t h, float t)
{
    VkCommandBuffer cmd;
    sg_result r = sg_immediate_begin(s->ctx, &cmd);
    if (r) return r;
    r = sg_scene_render(s, cmd, w, h, t);
    sg_result e = sg_immediate_end(s->ctx, cmd);
    return r ? r : e;
}

/* glTF skins + animations (Khronos CesiumMan, Fox, RiggedFigure), animated on the GPU from scene.json */
static void test_skinning(sg_context* ctx)
{
    printf("skinned glTF characters (examples/skinning)\n");
    char path[1200];
    snprintf(path, sizeof path, "%s/examples/skinning/scene.json", g_native);
    sg_scene* s = NULL;
    sg_scene_create(ctx, NULL, &s);
    sg_result r = sg_scene_load_file(s, path);
    CHECK(r == SG_OK && sg_scene_diagnostics(s)[0] == 0, "load (%s) diagnostics: %s", r ? sg_last_error() : "", sg_scene_diagnostics(s));
    CHECK(sg_scene_skeleton_count(s) == 3, "3 skeletons (%u)", sg_scene_skeleton_count(s));
    uint32_t fox = sg_scene_entity_skeleton(s, 3);
    CHECK(fox != UINT32_MAX && sg_scene_clip_find(s, fox, "Walk") >= 0 && sg_scene_clip_find(s, fox, "Run") >= 0 &&
          sg_scene_clip_find(s, fox, "Survey") >= 0, "Fox clips Survey / Walk / Run imported");
    frame_pixels a = { 0 }, b = { 0 };
    render_at(s, 960, 540, 0.0f);
    grab(s, "skinning_t0.png", &a);
    render_at(s, 960, 540, 0.45f);
    grab(s, "skinning_t045.png", &b);
    for (uint32_t id = 2; id <= 5; id++) {
        uint32_t na = count_id(&a, id), nb = count_id(&b, id), changed = 0;
        for (size_t i = 0; i < (size_t)a.w * a.h; i++) changed += (a.ids[i] == id) != (b.ids[i] == id);
        CHECK(na > 300 && changed > na / 20, "entity %u visible (%u px) and animated (%u px changed)", id, na, changed);
    }
    /* gameplay GLSL (binding 23) switches the small fox from Survey to Run */
    {
        int32_t run = sg_scene_clip_find(s, fox, "Run");
        sg_pipeline pipe = { 0 };
        char spvp[1300];
        snprintf(spvp, sizeof spvp, "%s/anim_gameplay.spv", g_out);
        sg_spirv spv = { 0 };
        sg_binding_layout layout[8];
        for (uint32_t i = 0; i < 8; i++) layout[i] = (sg_binding_layout){ 16 + i, SG_BIND_STORAGE_BUFFER };
        r = sg_spirv_load_file(spvp, &spv);
        if (!r) r = sg_compute_pipeline_create(ctx, &spv, "main", layout, 8, 8, &pipe);
        sg_spirv_free(&spv);
        CHECK(r == SG_OK, "gameplay animation pipeline (%s)", r ? sg_last_error() : "");
        sg_bind binds[8];
        sg_scene_gameplay_binds(s, 16, binds);
        frame_pixels c0 = { 0 }, c1 = { 0 };
        render_at(s, 960, 540, 2.0f);
        grab(s, NULL, &c0);
        VkCommandBuffer cmd;
        sg_immediate_begin(ctx, &cmd);
        struct { uint32_t clip; float now; } push = { (uint32_t)run, 2.0f };
        sg_cmd_dispatch(cmd, &pipe, binds, 8, &push, sizeof push, 1, 1, 1);
        sg_cmd_barrier(cmd);
        sg_scene_render(s, cmd, 960, 540, 2.0f);
        sg_immediate_end(ctx, cmd);
        grab(s, "skinning_gameplay_run.png", &c1);
        uint32_t changed = 0, n4 = count_id(&c0, 4);
        for (size_t i = 0; i < (size_t)c0.w * c0.h; i++) changed += (c0.ids[i] == 4) != (c1.ids[i] == 4);
        CHECK(run >= 0 && changed > n4 / 10, "sgAnimPlayAt from a compute pass changed the fox's pose (%u of %u px)", changed, n4);
        frame_free(&c0);
        frame_free(&c1);
        sg_pipeline_destroy(ctx, &pipe);
    }
    frame_free(&a);
    frame_free(&b);
    sg_scene_destroy(s);

    /* full 32-bit entity ids (the editor exporter hashes GameObject ids): kept, pickable, addressable */
    {
        char dir0[1200];
        snprintf(dir0, sizeof dir0, "%s/examples/skinning", g_native);
        sg_scene_create(ctx, NULL, &s);
        r = sg_scene_load_json(s,
            "{\"schema\":1,\"camera\":{\"position\":[0,1,3],\"target\":[0,0.8,0],\"fov\":50},"
            "\"meshes\":[{\"name\":\"man\",\"gltf\":\"CesiumMan.glb\"}],"
            "\"entities\":[{\"id\":3544733889,\"mesh\":\"man\",\"animation\":{\"clip\":\"anim0\"}}]}", dir0);
        const sg_scene_entity* big = sg_scene_find_entity(s, 3544733889u);
        sg_result pr = sg_scene_play(s, 3544733889u, (uint32_t)sg_scene_clip_find(s, UINT32_MAX, "anim0"), 0.5f, 0.0f, 1, 0.0f, 1.0f);
        render_at(s, 400, 400, 0.0f);
        uint32_t pid = 0;
        sg_scene_pick(s, 200, 200, &pid);
        CHECK(r == SG_OK && big && pr == SG_OK && pid == 3544733889u, "entity id 3544733889 kept (%s), playback command ok, picked %u", big ? "found" : "missing", pid);
        sg_scene_destroy(s);
    }

    /* 1000 animated characters: CesiumMan instances with different speeds / phases */
    printf("1000 animated CesiumMan\n");
    size_t cap = 400000;
    char* json = malloc(cap);
    int n = snprintf(json, cap, "{\"schema\":1,\"camera\":{\"position\":[0,18,34],\"target\":[0,0,0],\"fov\":55},"
                                "\"meshes\":[{\"name\":\"man\",\"gltf\":\"CesiumMan.glb\"},{\"name\":\"ground\",\"primitive\":\"plane\",\"size\":[80,80]}],"
                                "\"entities\":[{\"id\":1,\"mesh\":\"ground\"}");
    for (int i = 0; i < 1000; i++)
        n += snprintf(json + n, cap - n, ",{\"id\":%d,\"mesh\":\"man\",\"position\":[%.2f,0,%.2f],\"rotation\":[0,%.4f,0,%.4f],"
                                         "\"animation\":{\"clip\":\"anim0\",\"speed\":%.2f,\"time\":%.2f}}",
                      100 + i, (i % 40) * 1.2 - 24, (i / 40) * 1.2 - 15, sin(i * 0.37), cos(i * 0.37), 0.6 + (i % 7) * 0.12, (i % 13) * 0.1);
    snprintf(json + n, cap - n, "]}");
    char dir[1200];
    snprintf(dir, sizeof dir, "%s/examples/skinning", g_native);
    sg_scene_create(ctx, NULL, &s);
    r = sg_scene_load_json(s, json, dir);
    free(json);
    CHECK(r == SG_OK, "1000-character scene (%s)", r ? sg_last_error() : "");
    render_at(s, 1280, 720, 0.0f);
    double t0 = sg_time_seconds();
    const int frames = 60;
    for (int f = 0; f < frames; f++) render_at(s, 1280, 720, f / 60.0f);
    double ms = (sg_time_seconds() - t0) * 1000.0 / frames;
    frame_pixels c = { 0 };
    grab(s, "skinning_1000.png", &c);
    uint32_t seen = 0;
    for (uint32_t id = 100; id < 1100; id++) seen += count_id(&c, id) > 0;
    sg_scene_stats st;
    sg_scene_get_stats(s, &st);
    printf("    1000 skinned characters (19 joints each): %.2f ms per frame incl. submit + wait (1280x720)\n", ms);
    CHECK(seen > 900 && ms < 30.0, "%u of 1000 characters on screen, %.2f ms/frame", seen, ms);
    frame_free(&c);
    sg_scene_destroy(s);
}

static void test_pushover(sg_context* ctx)
{
    printf("examples/pushover/scene.json (editor exporter format)\n");
    char path[1200];
    snprintf(path, sizeof path, "%s/examples/pushover/scene.json", g_native);
    sg_scene* s = NULL;
    sg_scene_create(ctx, NULL, &s);
    sg_result r = sg_scene_load_file(s, path);
    CHECK(r == SG_OK, "load (%s)", r ? sg_last_error() : "");
    CHECK(sg_scene_diagnostics(s)[0] == 0, "no diagnostics: %s", sg_scene_diagnostics(s));
    render(s, 960, 540);
    frame_pixels f = { 0 };
    grab(s, "pushover.png", &f);
    sg_scene_stats st;
    sg_scene_get_stats(s, &st);
    CHECK(st.entities > 100 && st.drawn > 50, "%u entities, %u drawn, %u shadow draws", st.entities, st.drawn, st.shadow_drawn);
    frame_free(&f);
    sg_scene_destroy(s);
}

int main(int argc, char** argv)
{
    if (argc < 5) { fprintf(stderr, "usage: scene_test <native_dir> <out_dir> <move_entity.spv> <set_camera.spv>\n"); return 2; }
    snprintf(g_native, sizeof g_native, "%s", argv[1]);
    snprintf(g_out, sizeof g_out, "%s", argv[2]);
    sg_context_desc cd = { .size = sizeof cd, .flags = SG_CONTEXT_VALIDATION | SG_CONTEXT_HEADLESS, .log = logfn };
    sg_context* ctx = NULL;
    if (sg_context_create(&cd, &ctx) != SG_OK) { fprintf(stderr, "context: %s\n", sg_last_error()); return 1; }
    printf("device: %s\n", sg_context_device_name(ctx));
    bool bloom_only = argc > 5 && strcmp(argv[5], "--bloom-only") == 0;
    if (!bloom_only) {
    test_basic(ctx);
    test_depth_and_culling(ctx);
    test_sprites(ctx);
    test_gltf(ctx);
    test_gameplay_compute(ctx, argv[3]);
    test_gpu_camera(ctx, argv[4]);
    test_shadow_stability(ctx);
    test_gpu_pool(ctx);
    test_light_units(ctx);
    test_skinning(ctx);
    test_pushover(ctx);
    g_failures += run_live_tests(ctx, g_out);
    }
    g_failures += run_bloom_tests(ctx);
    uint32_t verr = sg_context_validation_error_count(ctx);
    printf("validation errors: %u\n", verr);
    if (verr) g_failures++;
    sg_context_destroy(ctx);
    printf(g_failures ? "FAILED (%d)\n" : "all scene tests passed\n", g_failures);
    return g_failures ? 1 : 0;
}
