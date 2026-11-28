/*
 * module_test.c — end-to-end test of the physics game module and the exported editor API through sgpu.dll:
 * scene bodies simulate in play, sg_game_raycast hits them, bodies pushed in s&box space fall along -Z, and
 * nothing steps in edit mode.
 *
 *   module_test <scratch dir> <tool dir>
 */
#include "sgpu.h"
#include "physics/sgpu_physics_api.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stddef.h>
#include <windows.h>

static int g_fail;
#define CHECK(cond, name, ...) do { int _ok = (cond); printf("RESULT %s %s ", name, _ok ? "PASS" : "FAIL"); printf(__VA_ARGS__); printf("\n"); fflush(stdout); if (!_ok) g_fail++; } while (0)

static void log_cb(void* u, int32_t level, const char* msg) { (void)u; if (level >= SG_LOG_WARN) fprintf(stderr, "[%d] %s\n", level, msg); }

static void write_text(const char* dir, const char* name, const char* text)
{
    char p[1024];
    snprintf(p, sizeof p, "%s/%s", dir, name);
    FILE* f = fopen(p, "wb");
    if (f) { fputs(text, f); fclose(f); }
}

static const char* PROJECT =
    "{ \"info\": { \"name\": \"physics module test\" },\n"
    "  \"renderpass\": [ { \"type\": \"compute\", \"name\": \"Probe\", \"file\": \"probe.glsl\", \"sgpu\": { \"rate\": \"tick\", \"dispatch\": [1, 1, 1], \"local\": [1, 1, 1] } },\n"
    "                  { \"type\": \"image\", \"file\": \"image.glsl\" } ],\n"
    "  \"sgpu\": { \"tickRate\": 60, \"physics\": { \"maxBodies\": 256 },\n"
    "    \"scene\": { \"schema\": 1, \"meshes\": [ { \"name\": \"cube\", \"primitive\": \"box\", \"size\": [1, 1, 1] } ],\n"
    "      \"entities\": [\n"
    "        { \"id\": 1, \"name\": \"ground\", \"position\": [0, -0.5, 0], \"rotation\": [0, 0, 0, 1], \"scale\": [20, 1, 20], \"mesh\": \"cube\",\n"
    "          \"body\": { \"type\": \"static\", \"shape\": \"box\", \"size\": [1, 1, 1] } },\n"
    "        { \"id\": 2, \"name\": \"crate\", \"position\": [0, 3, 0], \"rotation\": [0, 0, 0, 1], \"scale\": [1, 1, 1], \"mesh\": \"cube\",\n"
    "          \"body\": { \"type\": \"dynamic\", \"shape\": \"box\", \"size\": [1, 1, 1], \"mass\": 20 } },\n"
    "        { \"id\": 3, \"name\": \"ball\", \"position\": [3, 2, 0], \"rotation\": [0, 0, 0, 1], \"scale\": [1, 1, 1], \"mesh\": \"cube\",\n"
    "          \"body\": { \"type\": \"dynamic\", \"shape\": \"sphere\", \"radius\": 0.5, \"center\": [0, 0, 0] } },\n"
    "        { \"id\": 4, \"name\": \"pill\", \"position\": [-3, 2, 0], \"rotation\": [0, 0, 0, 1], \"scale\": [1, 1, 1], \"mesh\": \"cube\",\n"
    "          \"body\": { \"type\": \"dynamic\", \"shape\": \"capsule\", \"radius\": 0.3, \"start\": [-0.5, 0, 0], \"end\": [0.5, 0, 0] } },\n"
    "        { \"id\": 5, \"name\": \"stool\", \"position\": [6, 1, 0], \"rotation\": [0, 0, 0, 1], \"scale\": [1, 1, 1], \"mesh\": \"cube\",\n"
    "          \"body\": { \"type\": \"dynamic\", \"shape\": \"compound\", \"children\": [\n"
    "            { \"shape\": \"box\", \"size\": [1, 0.1, 1], \"center\": [0, 0.55, 0] }, { \"shape\": \"box\", \"size\": [0.2, 0.5, 0.2], \"center\": [0, 0.25, 0] } ] } }\n"
    "      ] } } }\n";
/* tick 100: the crate's body through every lookup path, reported as a user event */
static const char* PROBE =
    "void mainCompute(uvec3 id) {\n"
    "  if (id.x != 0u || iTick != 100 || iEditor != 0) return;\n"
    "  uint b = sgFindBody(2u);\n"
    "  uint e = b == SG_NONE ? 0u : sgBodyEntity(b);\n"
    "  uint s = sgSceneFindEntity(2u);\n"
    "  uint sb = s == SG_NONE ? SG_NONE : sgSceneBody(s);\n"
    "  sgEmit(SG_EVENT_USER + 5u, b, e, sb, vec4(b == SG_NONE ? -1.0 : sgBodyPosition(b).y, float(sgFindBody(999u) == SG_NONE), 0.0, 0.0));\n"
    "}\n";
static const char* IMAGE = "void mainImage(out vec4 c, in vec2 p) { c = vec4(0.0, 0.0, 0.0, 1.0); }\n";

static void frames(sg_game* g, sg_view* v, int n)
{
    for (int i = 0; i < n; i++) {
        sg_game_update(g, 1.0 / 60.0);
        sg_game_render(g, v);
    }
}

static const sg_physics_body_state* find(const sg_physics_body_state* s, uint32_t n, uint32_t id)
{
    for (uint32_t i = 0; i < n; i++) if (s[i].entity_id == id) return &s[i];
    return NULL;
}

int main(int argc, char** argv)
{
    if (argc < 3) { printf("usage: module_test <scratch dir> <tool dir>\n"); return 2; }
    const char* dir = argv[1];
    write_text(dir, "project.json", PROJECT);
    write_text(dir, "image.glsl", IMAGE);
    write_text(dir, "probe.glsl", PROBE);

    sg_context_desc cd = { sizeof cd, SG_CONTEXT_VALIDATION | SG_CONTEXT_HEADLESS, log_cb, NULL, argv[2], NULL };
    sg_context* ctx = NULL;
    if (sg_context_create(&cd, &ctx) != SG_OK) { printf("context: %s\n", sg_last_error()); return 1; }
    sg_view* view = NULL;
    sg_view_create_offscreen(ctx, 64, 64, &view);

    /* ---- play: scene bodies */
    sg_game_desc gd = { sizeof gd, 0, 0, 0 };
    sg_game* game = NULL;
    sg_result r = sg_game_load(ctx, dir, &gd, &game);
    CHECK(r == SG_OK && game, "module_game_load", "%d %s", r, sg_last_error());
    if (!game) return 1;
    frames(game, view, 150);
    sg_physics_body_state st[16];
    uint32_t n = 0;
    r = sg_game_physics_get_bodies(game, st, 16, &n, SG_PHYSICS_SPACE_SGPU);
    const sg_physics_body_state* crate = find(st, n, 2), *ball = find(st, n, 3), *pill = find(st, n, 4);
    const sg_physics_body_state* stool = find(st, n, 5);
    CHECK(stool && fabsf(stool->position[1]) < 0.02f && fabsf(stool->position[0] - 6.0f) < 0.05f && fabsf(fabsf(stool->rotation[3]) - 1.0f) < 0.01f,
          "module_scene_compound", "stool entity origin (%.3f %.3f %.3f) (expect 6, 0, 0) rot w=%.4f",
          stool ? stool->position[0] : 0, stool ? stool->position[1] : 0, stool ? stool->position[2] : 0, stool ? stool->rotation[3] : 0);
    CHECK(r == SG_OK && n == 5 && crate && fabsf(crate->position[1] - 0.5f) < 0.02f && ball && fabsf(ball->position[1] - 0.5f) < 0.02f &&
          pill && fabsf(pill->position[1] - 0.3f) < 0.02f,
          "module_scene_bodies_rest", "bodies=%u crate y=%.3f (0.5) ball y=%.3f (0.5) pill y=%.3f (0.3)", n,
          crate ? crate->position[1] : -1, ball ? ball->position[1] : -1, pill ? pill->position[1] : -1);

    {
        sg_event ev[64];
        uint32_t ne = 0;
        int found = 0;
        sg_game_poll_events(game, ev, 64, &ne);
        for (uint32_t i = 0; i < ne; i++) if (ev[i].type == SG_EVENT_USER + 5) {
            found = 1;
            CHECK(ev[i].a != 0xFFFFFFFFu && ev[i].b == 2 && ev[i].c == ev[i].a && ev[i].y == 1.0f && fabsf(ev[i].x - 0.5f) < 0.05f,
                  "module_glsl_entity_lookup", "sgFindBody(2)=%u sgBodyEntity=%u sgSceneBody(slot)=%u y=%.3f missing-entity->NONE=%.0f",
                  ev[i].a, ev[i].b, ev[i].c, ev[i].x, ev[i].y);
        }
        if (!found) CHECK(0, "module_glsl_entity_lookup", "no probe event (%u events)", ne);
    }
    sg_game_stats gs = { .size = sizeof gs };
    sg_game_get_stats(game, &gs);
    CHECK(gs.body_count == 5, "module_stats_body_count", "%u", gs.body_count);

    /* the scene instance follows the body: serialize the scene and look at the crate */
    char* json = NULL;
    r = sg_game_get_scene_json(game, &json);
    float cy = -1;
    if (json) {
        const char* e = strstr(json, "\"crate\"");
        const char* pos = e ? strstr(e, "\"position\"") : NULL;
        if (pos) { float x, z; if (sscanf(strchr(pos, '[') + 1, "%f , %f , %f", &x, &cy, &z) != 3) cy = -2; }
        sg_free(json);
    }
    CHECK(fabsf(cy - 0.5f) < 0.02f, "module_exports_to_scene", "scene crate y=%.3f", cy);

    {
        /* entity id stored in the body; hit.entity_id comes from the CPU map, user = instance slot */
        float o0[3] = { 3, 10, 0 }, d0[3] = { 0, -1, 0 };
        sg_physics_hit h0 = { .size = sizeof h0 };
        sg_game_raycast(game, o0, d0, 100, SG_PHYSICS_SPACE_SGPU, &h0);
        CHECK(h0.hit && h0.entity_id == 3, "module_entity_ids", "ball hit entity=%u body=%u user(slot)=%u", h0.entity_id, h0.body, h0.user);
    }
    float o[3] = { 0, 10, 0 }, d[3] = { 0, -1, 0 };
    sg_physics_hit hit = { .size = sizeof hit };
    r = sg_game_raycast(game, o, d, 100, SG_PHYSICS_SPACE_SGPU, &hit);
    CHECK(r == SG_OK && hit.hit && hit.entity_id == 2 && fabsf(hit.distance - 9.0f) < 0.02f && hit.normal[1] > 0.99f,
          "module_raycast", "hit=%d entity=%u distance=%.3f normal=(%.2f %.2f %.2f)", hit.hit, hit.entity_id, hit.distance,
          hit.normal[0], hit.normal[1], hit.normal[2]);

    /* ---- editor mirror: bodies in s&box space (inches, Z up) */
    sg_physics_body b[4];
    /* compound table in s&box space: 40 x 40 x 4 in top at z 30, four 4 x 4 x 28 in legs; origin at the floor */
    sg_physics_child legs[5];
    memset(legs, 0, sizeof legs);
    for (int k = 0; k < 5; k++) legs[k].size = (uint32_t)sizeof legs[k];
    legs[0].shape = SG_PHYSICS_SHAPE_BOX; legs[0].center[2] = 30; legs[0].dims[0] = 40; legs[0].dims[1] = 40; legs[0].dims[2] = 4;
    for (int k = 1; k < 5; k++) {
        legs[k].shape = SG_PHYSICS_SHAPE_BOX;
        legs[k].center[0] = (k & 1) ? 16.0f : -16.0f; legs[k].center[1] = (k & 2) ? 16.0f : -16.0f; legs[k].center[2] = 14;
        legs[k].dims[0] = 4; legs[k].dims[1] = 4; legs[k].dims[2] = 28;
    }
    SG_PHYSICS_BODY_DEFAULTS(&b[0]);
    b[0].entity_id = 100;
    b[0].type = SG_PHYSICS_TYPE_STATIC;
    b[0].position[2] = -10;
    b[0].dims[0] = 1000; b[0].dims[1] = 1000; b[0].dims[2] = 20;
    SG_PHYSICS_BODY_DEFAULTS(&b[1]);
    b[1].entity_id = 101;
    b[1].position[0] = 40; b[1].position[2] = 200;   /* 40 in forward, 200 in up */
    b[1].dims[0] = 40; b[1].dims[1] = 20; b[1].dims[2] = 10;   /* flat crate: 40 long (X), 20 wide (Y), 10 tall (Z) */
    /* a hull collider from a point cloud: a 20 x 20 x 20 in cube offset +5 in along s&box Y, entity at (-40, 0, 100) */
    float hullpts[8 * 3];
    for (int i = 0; i < 8; i++) { hullpts[i * 3] = (i & 1) ? 10.0f : -10.0f; hullpts[i * 3 + 1] = ((i & 2) ? 10.0f : -10.0f) + 5.0f; hullpts[i * 3 + 2] = (i & 4) ? 10.0f : -10.0f; }
    SG_PHYSICS_BODY_DEFAULTS(&b[2]);
    b[2].entity_id = 102;
    b[2].shape = SG_PHYSICS_SHAPE_HULL;
    b[2].position[0] = -40; b[2].position[2] = 100;
    b[2].mesh_vertices = hullpts; b[2].mesh_vertex_count = 8; b[2].mesh_vertex_stride = 3;
    SG_PHYSICS_BODY_DEFAULTS(&b[3]);
    b[3].entity_id = 103;
    b[3].shape = SG_PHYSICS_SHAPE_COMPOUND;
    b[3].position[1] = 120; b[3].position[2] = 60;
    b[3].children = legs; b[3].child_count = 5;
    r = sg_game_physics_set_bodies(game, b, 4, SG_PHYSICS_SPACE_SBOX);
    CHECK(r == SG_OK, "module_api_set_bodies", "%s", r ? sg_last_error() : "ok");
    frames(game, view, 150);
    n = 0;
    sg_game_physics_get_bodies(game, st, 16, &n, SG_PHYSICS_SPACE_SBOX);
    const sg_physics_body_state* c2 = find(st, n, 101);
    const sg_physics_body_state* hb = find(st, n, 102);
    CHECK(hb && fabsf(hb->position[2] - 10.0f) < 0.5f && fabsf(hb->position[0] + 40.0f) < 1.0f && fabsf(hb->position[1]) < 1.0f &&
          fabsf(fabsf(hb->rotation[3]) - 1.0f) < 0.01f,
          "module_api_hull_sbox", "hull entity at (%.2f %.2f %.2f) in rot w=%.4f (expect -40, 0, 10: the +5 in Y offset stays in the collider)",
          hb ? hb->position[0] : 0, hb ? hb->position[1] : 0, hb ? hb->position[2] : 0, hb ? hb->rotation[3] : 0);
    const sg_physics_body_state* tb = find(st, n, 103);
    CHECK(tb && fabsf(tb->position[2]) < 0.5f && fabsf(tb->position[1] - 120.0f) < 1.0f && fabsf(fabsf(tb->rotation[3]) - 1.0f) < 0.01f,
          "module_api_compound_sbox", "table origin (%.2f %.2f %.2f) in (expect 0, 120, 0: standing on its legs) rot w=%.4f",
          tb ? tb->position[0] : 0, tb ? tb->position[1] : 0, tb ? tb->position[2] : 0, tb ? tb->rotation[3] : 0);
    CHECK(n == 4 && c2 && fabsf(c2->position[2] - 5.0f) < 0.5f && fabsf(c2->position[0] - 40.0f) < 2.0f && fabsf(c2->position[1]) < 2.0f,
          "module_api_sbox_space", "crate at (%.2f %.2f %.2f) in (expect 40, 0, 5: resting on its 10 in height)",
          c2 ? c2->position[0] : 0, c2 ? c2->position[1] : 0, c2 ? c2->position[2] : 0);
    float so[3] = { 40, 0, 500 }, sd[3] = { 0, 0, -1 };
    hit.size = sizeof hit;
    r = sg_game_raycast(game, so, sd, 1000, SG_PHYSICS_SPACE_SBOX, &hit);
    CHECK(r == SG_OK && hit.hit && hit.entity_id == 101 && fabsf(hit.distance - 490.0f) < 1.0f && hit.normal[2] > 0.99f &&
          fabsf(hit.point[2] - 10.0f) < 1.0f,
          "module_raycast_sbox", "hit=%d entity=%u distance=%.2f in point z=%.2f normal=(%.2f %.2f %.2f)", hit.hit, hit.entity_id,
          hit.distance, hit.point[2], hit.normal[0], hit.normal[1], hit.normal[2]);
    sg_game_destroy(game);

    /* ---- edit mode: nothing steps, raycasts work */
    sg_game_desc ed = { sizeof ed, SG_GAME_EDITOR, 0, 0 };
    r = sg_game_load(ctx, dir, &ed, &game);
    if (r == SG_OK && game) {
        frames(game, view, 60);
        n = 0;
        sg_game_physics_get_bodies(game, st, 16, &n, SG_PHYSICS_SPACE_SGPU);
        crate = find(st, n, 2);
        hit.size = sizeof hit;
        sg_game_raycast(game, o, d, 100, SG_PHYSICS_SPACE_SGPU, &hit);
        CHECK(crate && fabsf(crate->position[1] - 3.0f) < 1e-4f && hit.hit && hit.entity_id == 2 && fabsf(hit.distance - 6.5f) < 0.01f,
              "module_edit_mode_static", "crate y=%.4f (3, not simulated) raycast entity=%u d=%.3f", crate ? crate->position[1] : -1,
              hit.entity_id, hit.distance);
        sg_game_set_playing(game, 1);
        frames(game, view, 90);
        sg_game_physics_get_bodies(game, st, 16, &n, SG_PHYSICS_SPACE_SGPU);
        crate = find(st, n, 2);
        CHECK(crate && fabsf(crate->position[1] - 0.5f) < 0.03f, "module_play_starts", "crate y=%.3f after play", crate ? crate->position[1] : -1);
        sg_game_set_playing(game, 0);
        frames(game, view, 2);
        sg_game_physics_get_bodies(game, st, 16, &n, SG_PHYSICS_SPACE_SGPU);
        crate = find(st, n, 2);
        CHECK(crate && fabsf(crate->position[1] - 3.0f) < 1e-4f, "module_edit_restores", "crate y=%.4f back in edit mode", crate ? crate->position[1] : -1);
        sg_game_destroy(game);
    } else {
        CHECK(0, "module_edit_load", "%s", sg_last_error());
    }

    /* ---- ABI: older (v1, before children/child_count) and newer (larger) caller struct sizes */
    {
        sg_game_desc gd2 = { sizeof gd2, 0, 0, 0 };
        r = sg_game_load(ctx, dir, &gd2, &game);
        if (r != SG_OK) { CHECK(0, "module_abi_load", "%s", sg_last_error()); return 1; }
        frames(game, view, 1);
        const uint32_t v1 = (uint32_t)offsetof(sg_physics_body, children);
        const uint32_t big = (uint32_t)sizeof(sg_physics_body) + 16;
        unsigned char guard_v1[sizeof(sg_physics_body) + 64], guard_big[sizeof(sg_physics_body) + 64];
        int ok = 1;
        for (int pass = 0; pass < 2; pass++) {
            /* defaults into a v1-sized struct (size 0 and size v1): nothing past v1 may change */
            memset(guard_v1, 0xCD, sizeof guard_v1);
            uint32_t sz = pass ? v1 : 0;
            memcpy(guard_v1, &sz, 4);
            sg_physics_body_defaults((sg_physics_body*)guard_v1);
            for (size_t k = v1; k < sizeof guard_v1; k++) if (guard_v1[k] != 0xCD) ok = 0;
            sg_physics_body* bv = (sg_physics_body*)guard_v1;
            if (pass == 0) { for (size_t k = 4; k < v1; k++) if (guard_v1[k] != 0xCD) ok = 0; }   /* size 0: rejected, nothing written */
            else if (bv->friction != 0.6f || bv->gravity_scale != 1.0f || bv->instance_slot != SG_PHYSICS_NONE || bv->size != v1) ok = 0;
        }
        /* a newer caller (bigger struct): its extra tail is untouched */
        memset(guard_big, 0xCD, sizeof guard_big);
        memcpy(guard_big, &big, 4);
        sg_physics_body_defaults((sg_physics_body*)guard_big);
        for (size_t k = sizeof(sg_physics_body); k < sizeof guard_big; k++) if (guard_big[k] != 0xCD) ok = 0;
        if (((sg_physics_body*)guard_big)->size != big) ok = 0;
        CHECK(ok, "module_abi_defaults", "v1 size %u, current %u: defaults wrote only the declared size (guard bytes intact)", v1, (unsigned)sizeof(sg_physics_body));

        /* arrays at the v1 stride and at a larger stride: bodies land where they should */
        for (int pass = 0; pass < 2; pass++) {
            uint32_t stride = pass ? big : v1;
            unsigned char* arr = calloc(3, stride);
            for (int i = 0; i < 3; i++) {
                sg_physics_body full;
                memset(&full, 0, sizeof full);
                full.size = stride;
                sg_physics_body_defaults(&full);   /* size = stride > sizeof on pass 1: writes sizeof bytes only */
                full.entity_id = 200 + i;
                full.position[0] = (float)i * 3; full.position[1] = i == 0 ? -0.5f : 2.0f;
                if (i == 0) { full.type = SG_PHYSICS_TYPE_STATIC; full.dims[0] = 40; full.dims[1] = 1; full.dims[2] = 40; }
                memcpy(arr + (size_t)i * stride, &full, stride < sizeof full ? stride : sizeof full);
            }
            r = sg_game_physics_set_bodies(game, (const sg_physics_body*)arr, 3, SG_PHYSICS_SPACE_SGPU);
            frames(game, view, 90);
            sg_physics_body_state s3[4];
            uint32_t n3 = 0;
            sg_game_physics_get_bodies(game, s3, 4, &n3, SG_PHYSICS_SPACE_SGPU);
            const sg_physics_body_state* b1 = find(s3, n3, 201), *b2 = find(s3, n3, 202);
            CHECK(r == SG_OK && n3 == 3 && b1 && b2 && fabsf(b1->position[1] - 0.5f) < 0.02f && fabsf(b2->position[0] - 6.0f) < 0.05f,
                  pass ? "module_abi_array_newer" : "module_abi_array_v1", "stride %u: %u bodies, body 201 y=%.3f (0.5), body 202 x=%.3f (6)",
                  stride, n3, b1 ? b1->position[1] : -1, b2 ? b2->position[0] : -1);
            free(arr);
        }
        /* hit with size 0 (v1) */
        sg_physics_hit h0;
        memset(&h0, 0, sizeof h0);
        float o0[3] = { 3, 10, 0 }, d0[3] = { 0, -1, 0 };
        sg_result r0 = sg_game_raycast(game, o0, d0, 100, SG_PHYSICS_SPACE_SGPU, &h0);
        h0.size = 8;   /* an older, smaller hit struct: only size + hit are written */
        sg_physics_hit h8;
        memset(&h8, 0xCD, sizeof h8);
        h8.size = 8;
        r = sg_game_raycast(game, o0, d0, 100, SG_PHYSICS_SPACE_SGPU, &h8);
        unsigned char* hb = (unsigned char*)&h8;
        int tail_ok = 1;
        for (size_t k = 8; k < sizeof h8; k++) if (hb[k] != 0xCD) tail_ok = 0;
        CHECK(r0 == SG_ERROR_INVALID_ARG && r == SG_OK && h8.hit == 1 && h8.size == 8 && tail_ok, "module_abi_hit_sizes",
              "size 0 rejected (%d), size 8 got hit=%d with the rest untouched (%d)", r0, h8.hit, tail_ok);
        sg_game_destroy(game);
    }

    /* ---- scene-only project without bodies (editor scene views): no world until bodies are pushed */
    {
        char sdir[1024];
        snprintf(sdir, sizeof sdir, "%s/scene_only", dir);
        CreateDirectoryA(sdir, NULL);
        write_text(sdir, "project.json",
            "{ \"renderpass\": [ { \"type\": \"image\", \"file\": \"image.glsl\" } ], \"sgpu\": { \"scene\": { \"schema\": 1,\n"
            "  \"meshes\": [ { \"name\": \"cube\", \"primitive\": \"box\", \"size\": [1, 1, 1] } ],\n"
            "  \"entities\": [ { \"id\": 7, \"position\": [0, 0, 0], \"rotation\": [0, 0, 0, 1], \"scale\": [1, 1, 1], \"mesh\": \"cube\" } ] } } }\n");
        write_text(sdir, "image.glsl", IMAGE);
        LARGE_INTEGER f0, t0, t1;
        QueryPerformanceFrequency(&f0);
        QueryPerformanceCounter(&t0);
        sg_game* sg = NULL;
        sg_game_desc sed = { sizeof sed, SG_GAME_EDITOR, 0, 0 };
        r = sg_game_load(ctx, sdir, &sed, &sg);
        frames(sg, view, 2);
        QueryPerformanceCounter(&t1);
        double ms = (double)(t1.QuadPart - t0.QuadPart) * 1000.0 / (double)f0.QuadPart;
        float so2[3] = { 0, 10, 0 }, sd2[3] = { 0, -1, 0 };
        sg_physics_hit h = { .size = sizeof h };
        sg_result rr = sg_game_raycast(sg, so2, sd2, 100, SG_PHYSICS_SPACE_SGPU, &h);
        uint32_t cnt = 99;
        sg_game_physics_get_bodies(sg, NULL, 0, &cnt, SG_PHYSICS_SPACE_SGPU);
        CHECK(r == SG_OK && rr == SG_OK && !h.hit && cnt == 0, "module_scene_only_lazy", "load+2 frames %.0f ms, raycast miss=%d bodies=%u", ms, !h.hit, cnt);
        sg_physics_body pb;
        SG_PHYSICS_BODY_DEFAULTS(&pb);
        pb.entity_id = 7;
        pb.type = SG_PHYSICS_TYPE_STATIC;
        rr = sg_game_physics_update_bodies(sg, &pb, 1, SG_PHYSICS_SPACE_SGPU);
        h.size = sizeof h;
        sg_game_raycast(sg, so2, sd2, 100, SG_PHYSICS_SPACE_SGPU, &h);
        CHECK(rr == SG_OK && h.hit && h.entity_id == 7 && fabsf(h.distance - 9.5f) < 0.01f, "module_lazy_on_push",
              "after pushing a body: hit=%d entity=%u d=%.3f", h.hit, h.entity_id, h.distance);
        sg_game_destroy(sg);
    }

    sg_view_destroy(view);
    uint32_t verr = 0;
    {
        extern __declspec(dllimport) uint32_t sg_context_validation_error_count(sg_context*);
        verr = sg_context_validation_error_count(ctx);
    }
    sg_context_destroy(ctx);
    printf("validation errors: %u\n", verr);
    if (verr) g_fail++;
    printf("%s (%d failed)\n", g_fail ? "FAILED" : "ALL PASSED", g_fail);
    return g_fail ? 1 : 0;
}
