/* live_test.c — the editor's live scene API (include/sgpu.h only): scene-only games, keyed resources, multi-submesh
   meshes, batched entities, lights, two views with their own cameras, picking, removal, a 5000-entity stress. */
#include "sgpu.h"

#include <math.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <windows.h>
#ifdef __APPLE__
#include <dlfcn.h>
#endif

extern int g_live_failures;
#define LCHECK(cond, ...) do { if (cond) { printf("  ok   "); printf(__VA_ARGS__); printf("\n"); } \
                               else { printf("  FAIL "); printf(__VA_ARGS__); printf("  (%s:%d)\n", __FILE__, __LINE__); g_live_failures++; } } while (0)
int g_live_failures = 0;

static double now_ms(void);

/* ------------------------------------------------------------------ small math (column-major) */

static void look_at(float* m, const float* eye, const float* at, const float* up)
{
    float f[3] = { at[0] - eye[0], at[1] - eye[1], at[2] - eye[2] };
    float l = sqrtf(f[0] * f[0] + f[1] * f[1] + f[2] * f[2]);
    for (int i = 0; i < 3; i++) f[i] /= l;
    float s[3] = { f[1] * up[2] - f[2] * up[1], f[2] * up[0] - f[0] * up[2], f[0] * up[1] - f[1] * up[0] };
    l = sqrtf(s[0] * s[0] + s[1] * s[1] + s[2] * s[2]);
    for (int i = 0; i < 3; i++) s[i] /= l;
    float u[3] = { s[1] * f[2] - s[2] * f[1], s[2] * f[0] - s[0] * f[2], s[0] * f[1] - s[1] * f[0] };
    memset(m, 0, 64);
    m[0] = s[0]; m[4] = s[1]; m[8] = s[2];
    m[1] = u[0]; m[5] = u[1]; m[9] = u[2];
    m[2] = -f[0]; m[6] = -f[1]; m[10] = -f[2];
    m[12] = -(s[0] * eye[0] + s[1] * eye[1] + s[2] * eye[2]);
    m[13] = -(u[0] * eye[0] + u[1] * eye[1] + u[2] * eye[2]);
    m[14] = f[0] * eye[0] + f[1] * eye[1] + f[2] * eye[2];
    m[15] = 1;
}

/* conventional [0,1] depth, y up (System.Numerics CreatePerspectiveFieldOfView) */
static void perspective_zo(float* m, float fovy_deg, float aspect, float n, float f)
{
    float t = 1.0f / tanf(fovy_deg * 3.14159265f / 360.0f);
    memset(m, 0, 64);
    m[0] = t / aspect; m[5] = t; m[10] = f / (n - f); m[11] = -1; m[14] = n * f / (n - f);
}

/* world point -> top-left pixel */
static void project(const float* view, const float* proj, const float* p, uint32_t w, uint32_t h, uint32_t* px, uint32_t* py)
{
    float v[4] = { p[0], p[1], p[2], 1 }, e[4], c[4];
    for (int i = 0; i < 4; i++) e[i] = view[i] * v[0] + view[4 + i] * v[1] + view[8 + i] * v[2] + view[12 + i] * v[3];
    for (int i = 0; i < 4; i++) c[i] = proj[i] * e[0] + proj[4 + i] * e[1] + proj[8 + i] * e[2] + proj[12 + i] * e[3];
    float x = c[0] / c[3], y = c[1] / c[3];
    *px = (uint32_t)((x * 0.5f + 0.5f) * w);
    *py = (uint32_t)((0.5f - y * 0.5f) * h);
}

/* ------------------------------------------------------------------ geometry in s&box space (Z up, inches) */

/* a cube of edge `e` centred on the origin; submesh 0 = top + bottom faces, submesh 1 = the 4 sides */
static void cube_two_submeshes(float e, float* v /* 24*8 */, uint32_t* idx /* 36 */)
{
    static const float faces[6][3][3] = {
        { { 0, 0, 1 }, { 1, 0, 0 }, { 0, 1, 0 } },  { { 0, 0, -1 }, { 0, 1, 0 }, { 1, 0, 0 } },   /* top, bottom */
        { { 1, 0, 0 }, { 0, 1, 0 }, { 0, 0, 1 } },  { { -1, 0, 0 }, { 0, 0, 1 }, { 0, 1, 0 } },
        { { 0, 1, 0 }, { 0, 0, 1 }, { 1, 0, 0 } },  { { 0, -1, 0 }, { 1, 0, 0 }, { 0, 0, 1 } },
    };
    static const float sgn[4][2] = { { -1, -1 }, { 1, -1 }, { 1, 1 }, { -1, 1 } };
    float h = e * 0.5f;
    for (int f = 0; f < 6; f++) {
        const float* n = faces[f][0]; const float* a = faces[f][1]; const float* b = faces[f][2];   /* a x b = n */
        for (int k = 0; k < 4; k++) {
            float* o = v + (f * 4 + k) * 8;
            for (int c = 0; c < 3; c++) o[c] = (n[c] + a[c] * sgn[k][0] + b[c] * sgn[k][1]) * h;
            o[3] = n[0]; o[4] = n[1]; o[5] = n[2];
            o[6] = sgn[k][0] * 0.5f + 0.5f; o[7] = 0.5f - sgn[k][1] * 0.5f;
        }
        uint32_t base = (uint32_t)f * 4;
        uint32_t* t = idx + f * 6;
        t[0] = base; t[1] = base + 1; t[2] = base + 2; t[3] = base; t[4] = base + 2; t[5] = base + 3;
    }
}

static sg_entity_desc entity(uint32_t id, uint32_t mesh, float x, float y, float z, uint32_t flags)
{
    sg_entity_desc d;
    memset(&d, 0, sizeof d);
    d.size = sizeof d;
    d.id = id; d.mesh = mesh; d.material_override = UINT32_MAX;
    d.position[0] = x; d.position[1] = y; d.position[2] = z;
    d.rotation[3] = 1;
    d.scale[0] = d.scale[1] = d.scale[2] = 1;
    d.flags = flags;
    return d;
}

static bool contains(const uint32_t* ids, uint32_t n, uint32_t id) { for (uint32_t i = 0; i < n; i++) if (ids[i] == id) return true; return false; }

static double now_ms(void)
{
    LARGE_INTEGER f, c;
    QueryPerformanceFrequency(&f);
    QueryPerformanceCounter(&c);
    return (double)c.QuadPart * 1000.0 / (double)f.QuadPart;
}

/* ------------------------------------------------------------------ tests */

static void test_lifecycle(sg_context* ctx)
{
    printf("live: scene-only game lifecycle\n");
    /* the editor's crash repro: offscreen view, then create_scene */
    sg_view* v = NULL;
    sg_result r = sg_view_create_offscreen(ctx, 320, 200, &v);
    LCHECK(r == SG_OK, "view_create_offscreen (%s)", r ? sg_last_error() : "");
    sg_game* g = NULL;
    double t0 = now_ms();
    r = sg_game_create_scene(ctx, SG_GAME_EDITOR, &g);
    double create_ms = now_ms() - t0;
    LCHECK(r == SG_OK && g, "create_scene after an offscreen view (%s)", r ? sg_last_error() : "");
    LCHECK(create_ms < 500.0, "create_scene took %.1f ms", create_ms);
    if (g && v) {
        float view[16], proj[16], eye[3] = { 0, 2, 6 }, at[3] = { 0, 0, 0 }, up[3] = { 0, 1, 0 };
        look_at(view, eye, at, up);
        perspective_zo(proj, 60, 320.0f / 200.0f, 0.1f, 100);
        r = sg_game_render_view(g, v, view, proj, SG_RENDER_GRID);
        LCHECK(r == SG_OK, "render_view of an empty scene (%s)", r ? sg_last_error() : "");
        r = sg_game_render(g, v);
        LCHECK(r == SG_OK, "sg_game_render of an empty scene (%s)", r ? sg_last_error() : "");
        sg_game_release_view(g, v);
    }
    sg_game_destroy(g);
    sg_view_destroy(v);

    sg_game *a = NULL, *b = NULL;
    r = sg_game_create_scene(ctx, 0, &a);
    LCHECK(r == SG_OK, "create_scene without a view");
    r = sg_game_create_scene(ctx, SG_GAME_EDITOR, &b);
    LCHECK(r == SG_OK, "second scene game on the same context");
    sg_game_destroy(a);
    sg_game_destroy(b);
    for (int i = 0; i < 3; i++) {
        r = sg_game_create_scene(ctx, SG_GAME_EDITOR, &a);
        if (r == SG_OK) sg_game_destroy(a);
    }
    LCHECK(r == SG_OK, "destroy / recreate x3");
}

static void test_scene(sg_context* ctx, const char* out_dir)
{
    printf("live: s&box-space scene through the API, two views\n");
    sg_game* g = NULL;
    if (sg_game_create_scene(ctx, SG_GAME_EDITOR, &g) != SG_OK) { LCHECK(false, "create_scene: %s", sg_last_error()); return; }
    LCHECK(sg_game_set_world_space(g, SG_WORLD_SBOX) == SG_OK, "world space = s&box");

    /* textures */
    uint8_t checker[64 * 64 * 4];
    for (int y = 0; y < 64; y++)
        for (int x = 0; x < 64; x++) {
            bool c = ((x / 8) ^ (y / 8)) & 1;
            uint8_t* p = checker + (y * 64 + x) * 4;
            p[0] = c ? 230 : 60; p[1] = c ? 230 : 70; p[2] = c ? 230 : 80; p[3] = 255;
        }
    uint32_t tex = 0;
    sg_result r = sg_scene_upsert_texture(g, "checker", 64, 64, checker, &tex);
    LCHECK(r == SG_OK, "upsert_texture -> %u (%s)", tex, r ? sg_last_error() : "");

    /* materials */
    sg_material_desc md = { .size = sizeof md, .color = { 1, 1, 1, 1 }, .roughness = 0.8f, .texture = (int32_t)tex };
    uint32_t m_floor, m_red, m_gold, m_glass;
    sg_scene_upsert_material(g, "floor", &md, &m_floor);
    md = (sg_material_desc){ .size = sizeof md, .color = { 0.8f, 0.05f, 0.04f, 1 }, .roughness = 0.5f, .texture = -1 };
    sg_scene_upsert_material(g, "red", &md, &m_red);
    md = (sg_material_desc){ .size = sizeof md, .color = { 1.0f, 0.7f, 0.2f, 1 }, .roughness = 0.3f, .metallic = 1, .texture = -1 };
    sg_scene_upsert_material(g, "gold", &md, &m_gold);
    md = (sg_material_desc){ .size = sizeof md, .color = { 0.2f, 0.5f, 1.0f, 0.4f }, .roughness = 0.1f, .texture = -1,
                             .flags = SG_MATERIAL_TRANSLUCENT };
    r = sg_scene_upsert_material(g, "glass", &md, &m_glass);
    LCHECK(r == SG_OK && m_floor != m_red && m_red != m_gold, "4 materials (%u %u %u %u)", m_floor, m_red, m_gold, m_glass);
    uint32_t again = 0;
    md.color[0] = 0.1f;
    sg_scene_upsert_material(g, "glass", &md, &again);
    LCHECK(again == m_glass, "re-upsert keeps the id (%u)", again);

    /* meshes: a 2-submesh cube (red top/bottom, gold sides) and a floor quad */
    float cv[24 * 8];
    uint32_t ci[36];
    cube_two_submeshes(50.0f, cv, ci);
    sg_submesh_desc subs[2] = { { sizeof(sg_submesh_desc), 0, 12, m_red }, { sizeof(sg_submesh_desc), 12, 24, m_gold } };
    sg_mesh_desc mesh = { .size = sizeof mesh, .vertex_count = 24, .vertices = cv, .indices = ci, .index_count = 36,
                          .submesh_count = 2, .submeshes = subs };
    uint32_t cube = 0, floor = 0, glass_mesh = 0;
    r = sg_scene_upsert_mesh(g, "cube", &mesh, &cube);
    LCHECK(r == SG_OK, "upsert_mesh cube with 2 submeshes (%s)", r ? sg_last_error() : "");
    float fv[4 * 8] = {
        -500, -500, 0, 0, 0, 1, 0, 0,   500, -500, 0, 0, 0, 1, 8, 0,
         500,  500, 0, 0, 0, 1, 8, 8,  -500,  500, 0, 0, 0, 1, 0, 8,
    };
    uint32_t fi[6] = { 0, 1, 2, 0, 2, 3 };
    sg_mesh_desc fm = { .size = sizeof fm, .vertex_count = 4, .vertices = fv, .indices = fi, .index_count = 6 };
    sg_scene_upsert_mesh(g, "floor", &fm, &floor);
    sg_submesh_desc gs = { sizeof gs, 0, 36, m_glass };
    sg_mesh_desc gm = mesh;
    gm.submesh_count = 1; gm.submeshes = &gs;
    sg_scene_upsert_mesh(g, "glass", &gm, &glass_mesh);

    /* entities (s&box space: X forward, Y left, Z up, inches) */
    sg_entity_desc ents[6];
    ents[0] = entity(1, floor, 0, 0, 0, SG_ENTITY_VISIBLE);
    ents[0].material_override = m_floor;
    ents[1] = entity(2, cube, 0, 0, 25, SG_ENTITY_VISIBLE | SG_ENTITY_CAST_SHADOWS);
    ents[2] = entity(3, cube, 60, 90, 25, SG_ENTITY_VISIBLE | SG_ENTITY_CAST_SHADOWS | SG_ENTITY_SELECTED);
    ents[2].rotation[2] = sinf(0.3927f); ents[2].rotation[3] = cosf(0.3927f);   /* 45 degrees around Z (up) */
    ents[3] = entity(4, glass_mesh, -60, -70, 40, SG_ENTITY_VISIBLE);
    ents[3].scale[2] = 1.6f;
    ents[4] = entity(5, cube, 60, -110, 15, SG_ENTITY_VISIBLE | SG_ENTITY_EDITOR_ONLY);
    ents[4].scale[0] = ents[4].scale[1] = ents[4].scale[2] = 0.6f;
    ents[4].tint[0] = 0.2f; ents[4].tint[1] = 1.0f; ents[4].tint[2] = 0.3f; ents[4].tint[3] = 1;
    ents[5] = entity(6, cube, -150, 120, 25, SG_ENTITY_VISIBLE | SG_ENTITY_CAST_SHADOWS);
    ents[5].material_override = m_red;
    r = sg_scene_set_entities(g, ents, 6);
    LCHECK(r == SG_OK, "set_entities x6 (%s)", r ? sg_last_error() : "");

    sg_light_desc lights[2] = {
        { .size = sizeof(sg_light_desc), .id = 1, .type = SG_LIGHT_TYPE_DIRECTIONAL, .color = { 1, 0.95f, 0.85f }, .intensity = 3,
          .direction = { 0.5f, 0.6f, -1.0f }, .flags = SG_LIGHT_SHADOWS },
        { .size = sizeof(sg_light_desc), .id = 2, .type = SG_LIGHT_TYPE_POINT, .color = { 0.3f, 0.6f, 1.0f }, .intensity = 8,
          .range = 200, .position = { -60, -70, 100 } },
    };
    r = sg_scene_set_lights(g, lights, 2);
    LCHECK(r == SG_OK, "set_lights (sun + point)");
    r = sg_scene_set_environment(g, "{\"sky_top\":[0.2,0.4,0.8],\"sky_horizon\":[0.7,0.8,0.9],\"ambient\":[0.25,0.27,0.3]}");
    LCHECK(r == SG_OK, "set_environment");

    /* gizmo: translate handles on entity 3 (arrows along s&box X red, Y green, Z blue) + lines */
    sg_gizmo_desc gz[6];
    memset(gz, 0, sizeof gz);
    for (int a = 0; a < 3; a++) {
        float* m = gz[a * 2].transform;      /* shaft: cylinder along local Z, scaled, then rotated onto the axis */
        float* c = gz[a * 2 + 1].transform;  /* tip: cone */
        float axis[3][3] = { { 1, 0, 0 }, { 0, 1, 0 }, { 0, 0, 1 } };
        /* local Z -> axis a: build a basis (x', y', z' = axis) */
        float z[3] = { axis[a][0], axis[a][1], axis[a][2] }, x[3], y[3];
        if (a == 2) { x[0] = 1; x[1] = 0; x[2] = 0; } else { x[0] = 0; x[1] = 0; x[2] = 1; }
        y[0] = z[1] * x[2] - z[2] * x[1]; y[1] = z[2] * x[0] - z[0] * x[2]; y[2] = z[0] * x[1] - z[1] * x[0];
        float org[3] = { 60, 90, 25 };
        memset(m, 0, 64); memset(c, 0, 64);
        for (int k = 0; k < 3; k++) {
            m[0 + k] = x[k] * 3; m[4 + k] = y[k] * 3; m[8 + k] = z[k] * 50; m[12 + k] = org[k];
            c[0 + k] = x[k] * 10; c[4 + k] = y[k] * 10; c[8 + k] = z[k] * 16; c[12 + k] = org[k] + z[k] * 50;
        }
        m[15] = c[15] = 1;
        float col[4] = { a == 0 ? 1.0f : 0.1f, a == 1 ? 1.0f : 0.1f, a == 2 ? 1.0f : 0.1f, 1 };
        for (int k = 0; k < 2; k++) {
            gz[a * 2 + k].size = sizeof(sg_gizmo_desc);
            gz[a * 2 + k].shape = k ? SG_GIZMO_CONE : SG_GIZMO_CYLINDER;
            memcpy(gz[a * 2 + k].color, col, 16);
            gz[a * 2 + k].flags = SG_GIZMO_ON_TOP;
        }
    }
    r = sg_game_set_gizmos(g, gz, 6);
    LCHECK(r == SG_OK, "set_gizmos x6");
    sg_line lines[4] = {
        { { -150, 120, 0 }, 0xff00ffffu, { -150, 120, 100 }, 0xff00ffffu },
        { { -200, 120, 50 }, 0xff00ffffu, { -100, 120, 50 }, 0xff00ffffu },
        { { 0, 0, 50 }, 0xffffffffu, { 60, 90, 50 }, 0xffffffffu },
        { { 0, 0, 0 }, 0xff0000ffu, { 0, 0, 200 }, 0xff0000ffu },
    };
    sg_game_set_lines(g, lines, 4);

    /* two views: a Scene view (editor overlays) and a Game view (hides editor-only) with different cameras */
    sg_view *va = NULL, *vb = NULL;
    sg_view_create_offscreen(ctx, 800, 450, &va);
    sg_view_create_offscreen(ctx, 480, 320, &vb);
    float view_a[16], proj_a[16], view_b[16], proj_b[16];
    float up[3] = { 0, 0, 1 };
    float eye_a[3] = { -320, -160, 220 }, at_a[3] = { 0, 0, 20 };
    float eye_b[3] = { 260, 260, 120 }, at_b[3] = { -20, 0, 20 };
    look_at(view_a, eye_a, at_a, up);
    perspective_zo(proj_a, 60, 800.0f / 450.0f, 2, 10000);
    look_at(view_b, eye_b, at_b, up);
    perspective_zo(proj_b, 70, 480.0f / 320.0f, 2, 10000);
    uint32_t scene_flags = SG_RENDER_GRID | SG_RENDER_OUTLINE | SG_RENDER_LINES | SG_RENDER_GIZMOS;
    r = sg_game_render_view(g, va, view_a, proj_a, scene_flags);
    LCHECK(r == SG_OK, "render scene view (%s)", r ? sg_last_error() : "");
    r = sg_game_render_view(g, vb, view_b, proj_b, SG_RENDER_HIDE_EDITOR_ONLY);
    LCHECK(r == SG_OK, "render game view (%s)", r ? sg_last_error() : "");
    char path[1200];
    snprintf(path, sizeof path, "%s/live_scene_view.png", out_dir);
    sg_view_screenshot(va, path);
    printf("    wrote %s\n", path);
    snprintf(path, sizeof path, "%s/live_game_view.png", out_dir);
    sg_view_screenshot(vb, path);
    printf("    wrote %s\n", path);

    /* picking (top-left pixels, computed with the same matrices) */
    float c2[3] = { 0, 0, 25 }, c3[3] = { 60, 90, 25 }, c5[3] = { 60, -110, 15 };
    uint32_t px, py, id = 0;
    project(view_a, proj_a, c2, 800, 450, &px, &py);
    sg_game_pick_view(g, va, px, py, &id);
    LCHECK(id == 2, "scene view pick at entity 2 (%u,%u) = %u", px, py, id);
    project(view_b, proj_b, c3, 480, 320, &px, &py);
    sg_game_pick_view(g, vb, px, py, &id);
    LCHECK(id == 3, "game view pick at entity 3 (%u,%u) = %u", px, py, id);
    uint32_t ids[64], n = 0;
    sg_game_pick_rect(g, va, 0, 0, 800, 450, ids, 64, &n);
    LCHECK(n >= 5 && contains(ids, n, 1) && contains(ids, n, 2) && contains(ids, n, 3) && contains(ids, n, 5) && !contains(ids, n, 4),
           "rect pick, scene view: %u ids incl. 1,2,3,5 (editor-only), not 4 (translucent)", n);
    sg_game_pick_rect(g, vb, 0, 0, 480, 320, ids, 64, &n);
    LCHECK(!contains(ids, n, 5), "rect pick, game view: editor-only entity 5 hidden (%u ids)", n);
    project(view_a, proj_a, c5, 800, 450, &px, &py);
    sg_game_pick_view_async(g, va, px, py);
    sg_result pr = 1;
    for (int i = 0; i < 4 && pr == 1; i++) { sg_game_render_view(g, va, view_a, proj_a, scene_flags); pr = sg_game_pick_view_poll(g, va, &id); }
    LCHECK(pr == SG_OK && id == 5, "async pick = %u", id);
    /* pick depth: the surface point under the pixel, in the game's world space (s&box inches here) and native metres */
    {
        float targets[2][3] = { { 0, 0, 50 }, { -100, 40, 0 } };   /* the top of cube 2, the floor in the open */
        uint32_t want[2] = { 2, 1 };
        for (int k = 0; k < 2; k++) {
            project(view_a, proj_a, targets[k], 800, 450, &px, &py);
            sg_game_pick_view_async(g, va, px, py);
            sg_pick_hit hit = { .size = sizeof hit };
            pr = 1;
            for (int i = 0; i < 6 && pr == 1; i++) { sg_game_render_view(g, va, view_a, proj_a, scene_flags); pr = sg_game_pick_view_poll_hit(g, va, &hit); }
            float d = sqrtf((hit.world[0] - targets[k][0]) * (hit.world[0] - targets[k][0]) + (hit.world[1] - targets[k][1]) * (hit.world[1] - targets[k][1]) +
                            (hit.world[2] - targets[k][2]) * (hit.world[2] - targets[k][2]));
            float native_z = hit.position[1] / 0.0254f;   /* native Y up = s&box Z up */
            LCHECK(pr == SG_OK && hit.hit && hit.id == want[k] && d < 3.0f && fabsf(native_z - targets[k][2]) < 3.0f,
                   "pick depth at (%.0f %.0f %.0f): entity %u, world (%.2f %.2f %.2f) = %.2f in off, depth %.4f, native y %.3f m",
                   targets[k][0], targets[k][1], targets[k][2], hit.id, hit.world[0], hit.world[1], hit.world[2], d, hit.depth, hit.position[1]);
        }
        /* the sky: no hit */
        sg_game_pick_view_async(g, va, 400, 0);
        sg_pick_hit sky = { .size = sizeof sky };
        pr = 1;
        for (int i = 0; i < 6 && pr == 1; i++) { sg_game_render_view(g, va, view_a, proj_a, scene_flags); pr = sg_game_pick_view_poll_hit(g, va, &sky); }
        LCHECK(pr == SG_OK && (!sky.hit || sky.id == 1), "pick depth at the top edge: hit %u id %u depth %.5f", sky.hit, sky.id, sky.depth);
    }
    /* sg_game_simulate: the frame advances, nothing is drawn into its view, the Scene view still draws */
    {
        sg_game_stats s0 = { .size = sizeof s0 }, s1 = { .size = sizeof s1 };
        sg_game_get_stats(g, &s0);
        sg_result sr = sg_game_simulate(g, vb);
        sg_game_get_stats(g, &s1);
        size_t vbytes = (size_t)480 * 320 * 4;
        uint8_t* pix = malloc(vbytes);
        sg_view_read_pixels(vb, pix, vbytes);
        uint32_t lit = 0;
        for (size_t i = 0; i < vbytes; i += 4) lit += pix[i] + pix[i + 1] + pix[i + 2] > 0;
        free(pix);
        uint32_t sid = 0;
        project(view_a, proj_a, c2, 800, 450, &px, &py);
        sg_game_render_view(g, va, view_a, proj_a, scene_flags);
        sg_game_pick_view(g, va, px, py, &sid);
        LCHECK(sr == SG_OK && s1.frame == s0.frame + 1 && lit == 0 && sid == 2, "simulate: frame %llu -> %llu, %u lit pixels in its view, scene view still picks %u",
               (unsigned long long)s0.frame, (unsigned long long)s1.frame, lit, sid);
    }
#ifdef __APPLE__
    /* a shared view (IOSurface): what the host reads through the handle is what sg_view_read_pixels returns */
    {
        sg_view* sv = NULL;
        sg_result cr = sg_view_create_shared(ctx, 320, 180, &sv);
        void* surf = sv ? sg_view_shared_handle(sv) : NULL;
        uint32_t differ = 0, lit = 0, rows = 0;
        int done = 0;
        if (cr == SG_OK && surf) {
            sg_game_render_view(g, sv, view_a, proj_a, scene_flags);
            for (int i = 0; i < 2000 && !(done = sg_view_frame_done(sv)); i++) Sleep(1);
            size_t bytes = (size_t)320 * 180 * 4;
            uint8_t* px = malloc(bytes);
            sg_view_read_pixels(sv, px, bytes);
            typedef int (*lock_fn)(void*, uint32_t, uint32_t*);
            typedef void* (*base_fn)(void*);
            typedef size_t (*row_fn)(void*);
            void* lib = dlopen("/System/Library/Frameworks/IOSurface.framework/IOSurface", RTLD_LAZY);
            lock_fn lock = (lock_fn)dlsym(lib, "IOSurfaceLock"), unlock = (lock_fn)dlsym(lib, "IOSurfaceUnlock");
            base_fn base = (base_fn)dlsym(lib, "IOSurfaceGetBaseAddress");
            row_fn bpr = (row_fn)dlsym(lib, "IOSurfaceGetBytesPerRow");
            if (lock && unlock && base && bpr && lock(surf, 1, NULL) == 0) {
                const uint8_t* b = base(surf);
                size_t stride = bpr(surf);
                for (uint32_t y = 0; y < 180; y++, rows++)
                    for (uint32_t x = 0; x < 320 * 4; x++) {
                        uint8_t a = b[y * stride + x], c = px[(size_t)y * 320 * 4 + x];
                        differ += abs((int)a - (int)c) > 1;
                        lit += (x & 3) != 3 && c > 0;
                    }
                unlock(surf, 1, NULL);
            }
            free(px);
        }
        LCHECK(cr == SG_OK && surf && done && rows == 180 && differ == 0 && lit > 1000,
               "shared view: IOSurface %p, frame done %d, %u rows read, %u bytes differ from read_pixels, %u lit", surf, done, rows, differ, lit);
        sg_game_release_view(g, sv);
        sg_view_destroy(sv);
    }
#endif

    /* entity poses without waiting: request + poll give what the blocking call gives, a missing id is valid = 0 */
    {
        uint32_t pids[4] = { 2, 3, 99, 6 }, got = 0;
        sg_entity_pose blocking[4], late[4];
        for (int i = 0; i < 4; i++) { blocking[i] = (sg_entity_pose){ .size = sizeof(sg_entity_pose) }; late[i] = blocking[i]; }
        sg_result br = sg_game_get_entity_poses(g, pids, 4, blocking);
        sg_result nothing = sg_game_poll_entity_poses(g, late, 4, &got);
        LCHECK(nothing == 1 && got == 0, "poll_entity_poses with nothing asked = %d", (int)nothing);
        double t0 = now_ms();
        sg_result rq = sg_game_request_entity_poses(g, pids, 4);
        double request_ms = now_ms() - t0;
        sg_result pp = 1;
        int rounds = 0;
        for (; rounds < 200 && pp == 1; rounds++) { sg_game_render_view(g, va, view_a, proj_a, scene_flags); pp = sg_game_poll_entity_poses(g, late, 4, &got); }
        bool same = br == SG_OK && pp == SG_OK && got == 4;
        for (int i = 0; i < 4 && same; i++)
            same = late[i].id == pids[i] && late[i].valid == blocking[i].valid &&
                   (!late[i].valid || (memcmp(late[i].position, blocking[i].position, 12) == 0 && memcmp(late[i].rotation, blocking[i].rotation, 16) == 0 &&
                                       memcmp(late[i].scale, blocking[i].scale, 12) == 0));
        LCHECK(rq == SG_OK && same && late[0].valid && late[1].valid && !late[2].valid && late[3].valid,
               "request_entity_poses + poll = the blocking poses (request %.2f ms, ready after %d render(s), %u poses)", request_ms, rounds, got);
        LCHECK(sg_game_poll_entity_poses(g, late, 4, &got) == 1, "a taken answer is not given twice");
        /* local mesh boxes: the cube entity's and the floor's differ, the floor's is flat, a missing id is valid = 0 */
        sg_entity_bounds bb[3];
        uint32_t bids[3] = { 2, 1, 99 };
        for (int i = 0; i < 3; i++) bb[i] = (sg_entity_bounds){ .size = sizeof(sg_entity_bounds) };
        sg_result bbr = sg_game_get_entity_bounds(g, bids, 3, bb);
        float cube_w = bb[0].max[0] - bb[0].min[0], floor_w = bb[1].max[0] - bb[1].min[0];
        float floor_thin = fminf(fminf(bb[1].max[0] - bb[1].min[0], bb[1].max[1] - bb[1].min[1]), bb[1].max[2] - bb[1].min[2]);
        LCHECK(bbr == SG_OK && bb[0].valid && bb[1].valid && !bb[2].valid && bb[0].id == 2 && cube_w > 0.1f && floor_w > 5.0f * cube_w && floor_thin < 0.001f,
               "entity bounds: cube %.2f m wide, floor %.2f m wide and %.4f m thin, missing id invalid", cube_w, floor_w, floor_thin);
        /* an outline by id (entity 6 is not flagged SG_ENTITY_SELECTED): the picture changes by more than two renders
           of the same thing differ, and goes back when the list is cleared */
        size_t obytes = (size_t)800 * 450 * 4;
        uint8_t *p0 = malloc(obytes), *p1 = malloc(obytes), *p2 = malloc(obytes), *p3 = malloc(obytes);
        uint32_t sel6 = 6, noise = 0, outlined = 0, back = 0;
        sg_game_render_view(g, va, view_a, proj_a, scene_flags); sg_view_read_pixels(va, p0, obytes);
        sg_game_render_view(g, va, view_a, proj_a, scene_flags); sg_view_read_pixels(va, p1, obytes);
        sg_result ssr = sg_game_set_selected(g, &sel6, 1);
        sg_game_render_view(g, va, view_a, proj_a, scene_flags); sg_view_read_pixels(va, p2, obytes);
        sg_game_set_selected(g, NULL, 0);
        sg_game_render_view(g, va, view_a, proj_a, scene_flags); sg_view_read_pixels(va, p3, obytes);
        for (size_t i = 0; i < obytes; i += 4) {
            noise += abs(p0[i] - p1[i]) + abs(p0[i + 1] - p1[i + 1]) + abs(p0[i + 2] - p1[i + 2]) > 48;
            outlined += abs(p1[i] - p2[i]) + abs(p1[i + 1] - p2[i + 1]) + abs(p1[i + 2] - p2[i + 2]) > 48;
            back += abs(p1[i] - p3[i]) + abs(p1[i + 1] - p3[i + 1]) + abs(p1[i + 2] - p3[i + 2]) > 48;
        }
        LCHECK(ssr == SG_OK && outlined > noise + 150 && back <= noise + 20, "set_selected outlines entity 6: %u px changed (%u between equal renders, %u after clearing)", outlined, noise, back);
        free(p0); free(p1); free(p2); free(p3);
    }

    /* remove and re-add */
    uint32_t rm = 3;
    sg_scene_remove_entities(g, &rm, 1);
    sg_game_render_view(g, vb, view_b, proj_b, SG_RENDER_HIDE_EDITOR_ONLY);
    project(view_b, proj_b, c3, 480, 320, &px, &py);
    sg_game_pick_view(g, vb, px, py, &id);
    LCHECK(id != 3, "after remove: pick at entity 3's spot = %u", id);
    sg_scene_set_entities(g, &ents[2], 1);
    sg_game_render_view(g, vb, view_b, proj_b, SG_RENDER_HIDE_EDITOR_ONLY);
    sg_game_pick_view(g, vb, px, py, &id);
    LCHECK(id == 3, "re-added: pick = %u", id);

    /* the grid must lose to geometry lying exactly on its plane (the floor quad is at s&box z = 0): over the floor a
       render with the grid equals one without it */
    {
        size_t bytes = 800 * 450 * 4;
        uint8_t* with = malloc(bytes);
        uint8_t* without = malloc(bytes);
        uint32_t floor_px = 0, diff = 0;
        for (int pass = 0; pass < 2; pass++) {
            sg_game_render_view(g, va, view_a, proj_a, pass ? 0 : SG_RENDER_GRID);
            sg_view_read_pixels(va, pass ? without : with, bytes);
        }
        /* floor pixels = id 1 in the scene view; sample them through picking a coarse grid of points */
        for (uint32_t y = 250; y < 450; y += 10)
            for (uint32_t x = 0; x < 800; x += 10) {
                uint32_t pid = 0;
                sg_game_pick_view(g, va, x, y, &pid);
                if (pid != 1) continue;
                floor_px++;
                const uint8_t* a = with + ((size_t)y * 800 + x) * 4;
                const uint8_t* b = without + ((size_t)y * 800 + x) * 4;
                if (abs(a[0] - b[0]) + abs(a[1] - b[1]) + abs(a[2] - b[2]) > 6) diff++;
            }
        LCHECK(floor_px > 200 && diff == 0, "grid hidden by the coplanar floor: %u of %u floor samples differ", diff, floor_px);
        free(with);
        free(without);
    }

    /* editor overlay: thick lines on top, depth-tested triangles, pixel-sized sprites */
    {
        sg_overlay_vertex ov[] = {
            /* a magenta 8 px line on top, through entity 2 (hidden behind nothing) */
            { { -100, -100, 25 }, 0xffff00ffu }, { { 100, 100, 25 }, 0xffff00ffu },
            /* a yellow triangle on the floor, depth tested (pulled 2 in towards the camera) */
            { { -250, -150, 0 }, 0xff00ffffu }, { { -150, -150, 0 }, 0xff00ffffu }, { { -200, -60, 0 }, 0xff00ffffu },
            /* three cyan 24 px sprites */
            { { 60, -120, 60 }, 0xffffff00u }, { { 95, -190, 60 }, 0xffffff00u }, { { 130, -260, 60 }, 0xffffff00u },
        };
        sg_overlay_batch batches[3] = {
            { .size = sizeof(sg_overlay_batch), .primitive = SG_OVERLAY_LINES, .first = 0, .count = 2, .flags = SG_OVERLAY_ON_TOP, .line_width = 8, .texture = -1 },
            { .size = sizeof(sg_overlay_batch), .primitive = SG_OVERLAY_TRIANGLES, .first = 2, .count = 3, .depth_bias = 2, .texture = -1 },
            { .size = sizeof(sg_overlay_batch), .primitive = SG_OVERLAY_SPRITES, .first = 5, .count = 3, .flags = SG_OVERLAY_ON_TOP | SG_OVERLAY_SPRITE_PIXELS,
              .sprite_size = 24, .texture = -1 },
        };
        r = sg_game_set_overlay(g, ov, 8, batches, 3);
        LCHECK(r == SG_OK, "set_overlay (%s)", r ? sg_last_error() : "");
        size_t bytes = 800 * 450 * 4;
        uint8_t* img = malloc(bytes);
        sg_game_render_view(g, va, view_a, proj_a, SG_RENDER_OVERLAY);
        sg_view_read_pixels(va, img, bytes);
        snprintf(path, sizeof path, "%s/live_overlay.png", out_dir);
        sg_view_screenshot(va, path);
        printf("    wrote %s\n", path);
        uint32_t magenta = 0, yellow = 0, cyan = 0;
        for (size_t i = 0; i < 800 * 450; i++) {
            const uint8_t* p = img + i * 4;
            if (p[0] > 200 && p[1] < 60 && p[2] > 200) magenta++;
            if (p[0] > 200 && p[1] > 200 && p[2] < 80) yellow++;
            if (p[0] < 80 && p[1] > 200 && p[2] > 200) cyan++;
        }
        LCHECK(magenta > 1200, "8 px line drawn on top (%u px)", magenta);
        LCHECK(yellow > 300, "depth-tested triangle on the floor (%u px)", yellow);
        LCHECK(cyan > 3 * 24 * 24 * 0.8, "3 sprites of 24 px (%u px)", cyan);
        free(img);
        sg_game_set_overlay(g, NULL, 0, NULL, 0);
    }

    /* overlay text: a white screen label with a black outline at the top-left, a yellow label centred on a projected
       world point (on top), a cyan world-plane label lying on the floor (depth tested) */
    {
        float tw = 0, th = 0;
        sg_text_measure("S&GPU 123", 32, &tw, &th);
        LCHECK(tw > 100 && tw < 220 && th > 25 && th < 50, "text_measure 32 px: %.1f x %.1f", tw, th);
        sg_overlay_text texts[3] = {
            { .size = sizeof(sg_overlay_text), .flags = SG_OVERLAY_ON_TOP | SG_TEXT_SCREEN, .text = "S&GPU 123",
              .position = { 20, 20, 0 }, .color = 0xffffffffu, .outline_color = 0xff000000u, .font_size = 32, .outline = 2 },
            { .size = sizeof(sg_overlay_text), .flags = SG_OVERLAY_ON_TOP | SG_TEXT_ALIGN_CENTER | SG_TEXT_VALIGN_CENTER, .text = "Label\nTwo lines",
              .position = { 0, 0, 60 }, .color = 0xff00ffffu, .font_size = 20, .weight = 700 },
            { .size = sizeof(sg_overlay_text), .flags = SG_TEXT_WORLD_PLANE | SG_TEXT_ALIGN_CENTER | SG_TEXT_VALIGN_CENTER, .text = "FLOOR",
              .position = { -200, 150, 1 }, .color = 0xffffff00u, .font_size = 40, .axis_x = { 0, -1, 0 }, .axis_y = { -1, 0, 0 } },
        };
        r = sg_game_set_overlay_text(g, texts, 3);
        LCHECK(r == SG_OK, "set_overlay_text (%s)", r ? sg_last_error() : "");
        size_t bytes = 800 * 450 * 4;
        uint8_t* img = malloc(bytes);
        sg_game_render_view(g, va, view_a, proj_a, SG_RENDER_OVERLAY);
        sg_view_read_pixels(va, img, bytes);
        snprintf(path, sizeof path, "%s/live_text.png", out_dir);
        sg_view_screenshot(va, path);
        printf("    wrote %s\n", path);
        uint32_t white_top = 0, white_bottom = 0, black_top = 0, yellow = 0, cyan = 0;
        for (uint32_t y = 0; y < 450; y++)
            for (uint32_t x = 0; x < 800; x++) {
                const uint8_t* q = img + ((size_t)y * 800 + x) * 4;
                bool white = q[0] > 230 && q[1] > 230 && q[2] > 230, black = q[0] < 20 && q[1] < 20 && q[2] < 20;
                if (white && x < 260 && y < 70) white_top++;
                if (white && x < 260 && y > 380) white_bottom++;
                if (black && x < 260 && y < 70) black_top++;
                if (q[0] > 200 && q[1] > 200 && q[2] < 80) yellow++;
                if (q[0] < 80 && q[1] > 200 && q[2] > 200) cyan++;
            }
        LCHECK(white_top > 400 && white_bottom == 0, "screen label at the top-left (%u px there, %u at the bottom)", white_top, white_bottom);
        LCHECK(black_top > 150, "screen label outline (%u px)", black_top);
        LCHECK(yellow > 150, "projected label (%u px)", yellow);
        LCHECK(cyan > 150, "world-plane label (%u px)", cyan);
        free(img);
        sg_game_set_overlay_text(g, NULL, 0);
    }

    /* sg_game_set_entity_transform (s&box space) moves entity 6 */
    {
        float np[3] = { -150, 120, 125 };
        r = sg_game_set_entity_transform(g, 6, np, NULL, NULL);
        sg_game_render_view(g, va, view_a, proj_a, 0);
        float c6[3] = { -150, 120, 125 };
        project(view_a, proj_a, c6, 800, 450, &px, &py);
        sg_game_pick_view(g, va, px, py, &id);
        LCHECK(r == SG_OK && id == 6, "set_entity_transform: entity 6 picked at its new place (%u)", id);
    }

    /* skinning (s&box space): a 2-joint arm. Joint 0 at the base, joint 1 50 in up; the upper box follows joint 1.
       A clip bends joint 1 by 90 degrees around s&box X (left/right swing); played held at t = 1 s. */
    {
        int32_t parents[2] = { 0, -1 };   /* caller order deliberately child-first: joint 0's parent is joint 1? no: */
        parents[0] = -1; parents[1] = 0;
        float rest[20] = { 0, 0, 0, 0, 0, 0, 1, 1, 1, 1,   0, 0, 50, 0, 0, 0, 1, 1, 1, 1 };
        float inv[32];
        memset(inv, 0, sizeof inv);
        for (int j = 0; j < 2; j++) { float* m = inv + j * 16; m[0] = m[5] = m[10] = m[15] = 1; m[14] = j ? -50.0f : 0.0f; }
        const char* names[2] = { "base", "tip" };
        sg_skeleton_desc sd = { .size = sizeof sd, .joint_count = 2, .parents = parents, .rest_local = rest, .inverse_bind = inv, .names = names };
        uint32_t skel = 0;
        r = sg_scene_upsert_skeleton(g, "arm", &sd, &skel);
        LCHECK(r == SG_OK && sg_scene_skeleton_joint(g, skel, "tip") == 1, "upsert_skeleton + joint lookup (%s)", r ? sg_last_error() : "");
        /* two 20 in boxes stacked: z 0..20 (joint 0) and z 50..70 (joint 1) */
        float bv[48 * 8];
        uint32_t bi[72];
        uint16_t bj[48 * 4];
        float bw[48 * 4];
        cube_two_submeshes(20.0f, bv, bi);
        cube_two_submeshes(20.0f, bv + 24 * 8, bi + 36);
        for (int v = 0; v < 48; v++) {
            bv[v * 8 + 2] += v < 24 ? 10.0f : 60.0f;
            bj[v * 4] = v < 24 ? 0 : 1; bj[v * 4 + 1] = bj[v * 4 + 2] = bj[v * 4 + 3] = 0;
            bw[v * 4] = 1; bw[v * 4 + 1] = bw[v * 4 + 2] = bw[v * 4 + 3] = 0;
        }
        for (int i = 36; i < 72; i++) bi[i] += 24;
        sg_mesh_desc md2 = { .size = sizeof md2, .vertex_count = 48, .vertices = bv, .indices = bi, .index_count = 72,
                             .joints = bj, .weights = bw, .skeleton = skel };
        uint32_t armMesh = 0;
        r = sg_scene_upsert_mesh(g, "arm", &md2, &armMesh);
        LCHECK(r == SG_OK, "skinned mesh upsert (%s)", r ? sg_last_error() : "");
        /* clip: 2 frames, joint 1 rotates 0 -> 90 degrees around s&box +X over 1 s */
        float frames[2 * 2 * 10];
        for (int f = 0; f < 2; f++)
            for (int j = 0; j < 2; j++) {
                float* p = frames + (f * 2 + j) * 10;
                memcpy(p, rest + j * 10, 40);
                if (j == 1 && f == 1) { p[3] = -sinf(0.7853982f); p[6] = cosf(0.7853982f); }
            }
        sg_clip_desc cd = { .size = sizeof cd, .skeleton = skel, .frame_count = 2, .fps = 1.0f, .local_trs = frames };
        uint32_t clip = 0;
        r = sg_scene_upsert_clip(g, "bend", &cd, &clip);
        LCHECK(r == SG_OK && sg_scene_find_clip(g, "bend") == (int32_t)clip, "upsert_clip + find_clip (%s)", r ? sg_last_error() : "");
        sg_entity_desc arm = entity(7, armMesh, 70, -60, 0, SG_ENTITY_VISIBLE);
        sg_scene_set_entities(g, &arm, 1);
        /* the upper box (centre 60 in up) pivots around joint 1 (50 in up): -90 deg around X takes its centre to (y + 10, z 50) */
        float tipRest[3] = { 70, -60, 66 }, tipBent[3] = { 70, -50, 50 };
        sg_game_render_view(g, va, view_a, proj_a, 0);
        project(view_a, proj_a, tipRest, 800, 450, &px, &py);
        sg_game_pick_view(g, va, px, py, &id);
        LCHECK(id == 7, "rest pose: upper box at its rest place (%u)", id);
        sg_animation_desc ad = { .size = sizeof ad, .clip = clip, .time = 1.0f, .speed = 0.0f };
        r = sg_scene_set_entity_animation(g, 7, &ad);
        sg_game_render_view(g, va, view_a, proj_a, 0);
        uint32_t idRest = 0, idBent = 0;
        sg_game_pick_view(g, va, px, py, &idRest);
        project(view_a, proj_a, tipBent, 800, 450, &px, &py);
        sg_game_pick_view(g, va, px, py, &idBent);
        snprintf(path, sizeof path, "%s/live_skinned.png", out_dir);
        sg_view_screenshot(va, path);
        printf("    wrote %s\n", path);
        LCHECK(r == SG_OK && idRest != 7 && idBent == 7, "GPU-sampled clip bent the arm (rest spot %u, bent spot %u)", idRest, idBent);
    }

    /* removing a material falls back to the default */
    r = sg_scene_remove_material(g, m_gold);
    LCHECK(r == SG_OK, "remove_material");
    sg_game_render_view(g, va, view_a, proj_a, scene_flags);

    /* 5000 entities moved every frame */
    enum { N = 5000, FRAMES = 60 };
    sg_entity_desc* many = calloc(N, sizeof *many);
    uint32_t small = 0;
    float sv[24 * 8];
    uint32_t si[36];
    cube_two_submeshes(6.0f, sv, si);
    sg_mesh_desc sm = { .size = sizeof sm, .vertex_count = 24, .vertices = sv, .indices = si, .index_count = 36 };
    sg_scene_upsert_mesh(g, "small", &sm, &small);
    double set_ms = 0, frame_ms = 0;
    double t_start = now_ms();
    for (int f = 0; f < FRAMES; f++) {
        double t0 = now_ms();
        float t = f * 0.05f;
        for (int i = 0; i < N; i++) {
            float a = (float)i * 0.0137f + t, rr = 120.0f + (float)(i % 50) * 6.0f;
            many[i] = entity(1000 + i, small, cosf(a) * rr, sinf(a) * rr, 10.0f + (float)(i % 37) * 4.0f,
                             SG_ENTITY_VISIBLE | SG_ENTITY_CAST_SHADOWS);
        }
        sg_scene_set_entities(g, many, N);
        double t1 = now_ms();
        sg_game_render_view(g, va, view_a, proj_a, scene_flags);
        double t2 = now_ms();
        set_ms += t1 - t0;
        frame_ms += t2 - t1;
    }
    double total = now_ms() - t_start;
    snprintf(path, sizeof path, "%s/live_5000.png", out_dir);
    sg_view_screenshot(va, path);
    printf("    wrote %s\n", path);
    printf("    5000 entities x %d frames: set_entities %.3f ms/frame, render_view (record+submit) %.3f ms/frame, total %.2f ms/frame\n",
           FRAMES, set_ms / FRAMES, frame_ms / FRAMES, total / FRAMES);
    LCHECK(total / FRAMES < 50.0, "5000 moving entities under 50 ms/frame (%.2f)", total / FRAMES);
    sg_game_pick_rect(g, va, 0, 0, 800, 450, NULL, 0, &n);
    LCHECK(n > 1000, "rect pick sees %u ids among the 5000", n);
    free(many);

    sg_scene_clear(g);
    sg_game_render_view(g, va, view_a, proj_a, scene_flags);
    sg_game_pick_rect(g, va, 0, 0, 800, 450, NULL, 0, &n);
    LCHECK(n == 0, "clear: nothing left to pick (%u)", n);

    sg_game_release_view(g, va);
    sg_game_release_view(g, vb);
    sg_view_destroy(va);
    sg_view_destroy(vb);
    sg_game_destroy(g);
}

int run_live_tests(sg_context* ctx, const char* out_dir)
{
    test_lifecycle(ctx);
    test_scene(ctx, out_dir);
    return g_live_failures;
}
