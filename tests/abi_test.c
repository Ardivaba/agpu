/*
 * abi_test.c — every sgpu.h export that takes a caller struct (or struct array) with a leading `size` must honour the
 * caller's size: read/write at most that many bytes, walk arrays with the caller's stride, and reject size == 0.
 *
 * "Old" callers are simulated with smaller sizes (as if compiled against an earlier sgpu.h). Input records are placed
 * so they end exactly at a PAGE_NOACCESS guard page: any read past the caller's bytes crashes. Output structs are
 * followed by canary bytes: any write past the caller's size is detected.
 *
 *   abi_test.exe <scratch dir> <tool dir>        (built and run by tests/run.mjs)
 */
#include <stdbool.h>
#include <stddef.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>

#include "sgpu.h"

static int failures;
#define CHECK(cond, name, ...) do { if (cond) printf("PASS %s\n", name); else { failures++; printf("FAIL %s: ", name); printf(__VA_ARGS__); printf("\n"); } } while (0)

/* `bytes` of memory ending exactly at an inaccessible page */
static void* guarded(size_t bytes)
{
    SYSTEM_INFO si;
    GetSystemInfo(&si);
    size_t page = si.dwPageSize, span = (bytes + page - 1) / page * page;
    uint8_t* base = VirtualAlloc(NULL, span + page, MEM_RESERVE | MEM_COMMIT, PAGE_READWRITE);
    DWORD old;
    VirtualProtect(base + span, page, PAGE_NOACCESS, &old);
    return base + span - bytes;
}

/* `count` records of `old` bytes each (stride = old), copied from full-size records, ending at a guard page */
static void* old_array(const void* full_records, size_t full, size_t old, uint32_t count)
{
    uint8_t* p = guarded(old * count);
    for (uint32_t i = 0; i < count; i++) {
        memcpy(p + i * old, (const uint8_t*)full_records + i * full, old);
        uint32_t s = (uint32_t)old;
        memcpy(p + i * old, &s, 4);
    }
    return p;
}

static bool canary_ok(const uint8_t* p, size_t n) { for (size_t i = 0; i < n; i++) if (p[i] != 0xCD) return false; return true; }

static void log_cb(void* user, int32_t level, const char* msg) { (void)user; if (level >= SG_LOG_ERROR) printf("  [log] %s\n", msg); }

static void write_text(const char* dir, const char* name, const char* text)
{
    char path[1024];
    snprintf(path, sizeof path, "%s/%s", dir, name);
    FILE* f = fopen(path, "wb");
    if (!f) { printf("can't write %s\n", path); exit(2); }
    fputs(text, f);
    fclose(f);
}

int main(int argc, char** argv)
{
    if (argc < 3) { printf("usage: abi_test <scratch dir> <tool dir>\n"); return 2; }
    const char* dir = argv[1];

    /* ---------------- sg_context_desc: an "old" desc without cache_dir, at a guard page */
    sg_context_desc full_cd = { sizeof full_cd, SG_CONTEXT_VALIDATION | SG_CONTEXT_HEADLESS, log_cb, NULL, argv[2], NULL };
    sg_context_desc* old_cd = old_array(&full_cd, sizeof full_cd, offsetof(sg_context_desc, cache_dir), 1);
    sg_context* ctx = NULL;
    sg_result r = sg_context_create(old_cd, &ctx);
    CHECK(r == SG_OK && ctx, "context_desc_old_size", "%d %s", r, sg_last_error());
    if (!ctx) return 1;
    sg_context_desc zero_cd = full_cd;
    zero_cd.size = 0;
    sg_context* bad = NULL;
    CHECK(sg_context_create(&zero_cd, &bad) == SG_ERROR_INVALID_ARG && !bad, "context_desc_size0_rejected", "accepted");

    /* ---------------- sg_game_desc (8-byte "old" desc) and a scene + physics project */
    write_text(dir, "project.json",
        "{ \"info\": { \"name\": \"ABI\" }, \"renderpass\": [], "
        "\"sgpu\": { \"scene\": { \"schema\": 1 }, \"physics\": { \"maxBodies\": 64 } } }");
    sg_game_desc full_gd = { sizeof full_gd, 0, 0, 0 };
    sg_game_desc* old_gd = old_array(&full_gd, sizeof full_gd, 8, 1);
    sg_game* game = NULL;
    r = sg_game_load(ctx, dir, old_gd, &game);
    CHECK(r == SG_OK && game, "game_desc_old_size", "%d %s", r, sg_last_error());
    if (!game) return 1;
    sg_game_desc zero_gd = full_gd;
    zero_gd.size = 0;
    sg_game* bad_game = NULL;
    r = sg_game_load(ctx, dir, &zero_gd, &bad_game);
    CHECK(r == SG_ERROR_INVALID_ARG, "game_desc_size0_rejected", "%d", r);
    sg_game_destroy(bad_game);

    sg_view* view = NULL;
    sg_view_create_offscreen(ctx, 64, 64, &view);
    sg_game_update(game, 1.0 / 60.0);
    sg_game_render(game, view);

    /* ---------------- sg_game_stats: old size (without sound_frames), canary after it */
    {
        size_t old = offsetof(sg_game_stats, sound_frames);
        uint8_t buf[sizeof(sg_game_stats) + 32];
        memset(buf, 0xCD, sizeof buf);
        uint32_t s = (uint32_t)old;
        memcpy(buf, &s, 4);
        r = sg_game_get_stats(game, (sg_game_stats*)buf);
        uint32_t back;
        memcpy(&back, buf, 4);
        CHECK(r == SG_OK && canary_ok(buf + old, sizeof buf - old) && back == old, "stats_old_size", "r %d, canary %d, size %u", r, canary_ok(buf + old, sizeof buf - old), back);
        sg_game_stats z;
        memset(&z, 0, sizeof z);
        CHECK(sg_game_get_stats(game, &z) == SG_ERROR_INVALID_ARG, "stats_size0_rejected", "accepted");
    }

    /* ---------------- scene live API: old sizes (last field missing) at guard pages */
    {
        sg_material_desc md = { sizeof md, { 1, 0, 0, 1 }, { 0, 0, 0 }, 0.5f, 0.0f, -1, 0 };
        sg_material_desc* om = old_array(&md, sizeof md, offsetof(sg_material_desc, flags), 1);
        uint32_t mat = 0;
        r = sg_scene_upsert_material(game, "red", om, &mat);
        CHECK(r == SG_OK, "material_old_size", "%d %s", r, sg_last_error());
        md.size = 0;
        CHECK(sg_scene_upsert_material(game, "zero", &md, &mat) == SG_ERROR_INVALID_ARG, "material_size0_rejected", "accepted");

        static const float verts[3 * 8] = { 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 1 };
        static const uint32_t idx[3] = { 0, 1, 2 };
        sg_submesh_desc sd[2] = { { sizeof(sg_submesh_desc), 0, 3, mat }, { sizeof(sg_submesh_desc), 0, 3, mat } };
        sg_submesh_desc* osd = old_array(sd, sizeof sd[0], offsetof(sg_submesh_desc, material), 2);
        sg_mesh_desc mesh = { sizeof mesh, 3, verts, idx, 3, 2, osd };
        sg_mesh_desc* omesh = old_array(&mesh, sizeof mesh, sizeof mesh, 1);   /* full mesh desc, old submesh array */
        uint32_t mesh_id = 0;
        r = sg_scene_upsert_mesh(game, "tri", omesh, &mesh_id);
        CHECK(r == SG_OK, "mesh_old_submesh_stride", "%d %s", r, sg_last_error());
        sg_mesh_desc* omesh2 = old_array(&mesh, sizeof mesh, offsetof(sg_mesh_desc, submesh_count), 1);   /* no submeshes */
        r = sg_scene_upsert_mesh(game, "tri2", omesh2, &mesh_id);
        CHECK(r == SG_OK, "mesh_old_size", "%d %s", r, sg_last_error());

        sg_entity_desc ed[3];
        memset(ed, 0, sizeof ed);
        for (int i = 0; i < 3; i++) {
            ed[i].size = sizeof ed[i];
            ed[i].id = (uint32_t)(i + 1);
            ed[i].mesh = mesh_id;
            ed[i].material_override = UINT32_MAX;
            ed[i].rotation[3] = 1;
            ed[i].scale[0] = ed[i].scale[1] = ed[i].scale[2] = 1;
            ed[i].flags = SG_ENTITY_VISIBLE;
        }
        sg_entity_desc* oe = old_array(ed, sizeof ed[0], offsetof(sg_entity_desc, flags), 3);
        r = sg_scene_set_entities(game, oe, 3);
        CHECK(r == SG_OK, "entities_old_stride", "%d %s (a wrong stride reads garbage ids)", r, sg_last_error());
        ed[0].size = 0;
        CHECK(sg_scene_set_entities(game, ed, 3) == SG_ERROR_INVALID_ARG, "entities_size0_rejected", "accepted");

        sg_light_desc ld[2];
        memset(ld, 0, sizeof ld);
        for (int i = 0; i < 2; i++) { ld[i].size = sizeof ld[i]; ld[i].id = (uint32_t)i + 1; ld[i].color[0] = 1; ld[i].intensity = 1; ld[i].range = 5; }
        sg_light_desc* ol = old_array(ld, sizeof ld[0], offsetof(sg_light_desc, flags), 2);
        r = sg_scene_set_lights(game, ol, 2);
        CHECK(r == SG_OK, "lights_old_stride", "%d %s", r, sg_last_error());
        ld[0].size = 0;
        CHECK(sg_scene_set_lights(game, ld, 2) == SG_ERROR_INVALID_ARG, "lights_size0_rejected", "accepted");

        sg_gizmo_desc gd[2];
        memset(gd, 0, sizeof gd);
        for (int i = 0; i < 2; i++) { gd[i].size = sizeof gd[i]; gd[i].transform[0] = gd[i].transform[5] = gd[i].transform[10] = gd[i].transform[15] = 1; gd[i].color[3] = 1; }
        sg_gizmo_desc* og = old_array(gd, sizeof gd[0], offsetof(sg_gizmo_desc, flags), 2);
        r = sg_game_set_gizmos(game, og, 2);
        CHECK(r == SG_OK, "gizmos_old_stride", "%d %s", r, sg_last_error());
        gd[0].size = 0;
        CHECK(sg_game_set_gizmos(game, gd, 2) == SG_ERROR_INVALID_ARG, "gizmos_size0_rejected", "accepted");

        sg_overlay_vertex ov[2] = { { { 0, 0, 0 }, 0xffffffffu }, { { 1, 0, 0 }, 0xffffffffu } };
        sg_overlay_batch ob[2];
        memset(ob, 0, sizeof ob);
        for (int i = 0; i < 2; i++) { ob[i].size = sizeof ob[i]; ob[i].primitive = SG_OVERLAY_LINES; ob[i].count = 2; ob[i].line_width = 1; ob[i].texture = -1; }
        sg_overlay_batch* oob = old_array(ob, sizeof ob[0], offsetof(sg_overlay_batch, sprite_size), 2);
        r = sg_game_set_overlay(game, ov, 2, oob, 2);
        CHECK(r == SG_OK, "overlay_old_stride", "%d %s", r, sg_last_error());
        ob[0].size = 0;
        CHECK(sg_game_set_overlay(game, ov, 2, ob, 2) == SG_ERROR_INVALID_ARG, "overlay_size0_rejected", "accepted");
    }

    /* ---------------- physics: bodies with the v1 layout (before children), hit without its last field */
    {
        size_t v1 = offsetof(sg_physics_body, children);
        uint8_t* defaults = guarded(v1);
        memset(defaults, 0, v1);
        uint32_t s = (uint32_t)v1;
        memcpy(defaults, &s, 4);
        sg_physics_body_defaults((sg_physics_body*)defaults);   /* must not write past v1 (guard page) */
        CHECK(((sg_physics_body*)defaults)->friction > 0.5f, "body_defaults_old_size", "defaults not written");

        sg_physics_body b[2];
        for (int i = 0; i < 2; i++) {
            SG_PHYSICS_BODY_DEFAULTS(&b[i]);   /* defaults honour b->size: set it first */
            b[i].entity_id = (uint32_t)(i + 1);
            b[i].position[1] = 2.0f + 2.0f * (float)i;
            b[i].type = SG_PHYSICS_TYPE_STATIC;
        }
        sg_physics_body* ob = old_array(b, sizeof b[0], v1, 2);
        r = sg_game_physics_set_bodies(game, ob, 2, SG_PHYSICS_SPACE_SGPU);
        CHECK(r == SG_OK, "physics_bodies_old_stride", "%d %s", r, sg_last_error());
        for (int f = 0; f < 3; f++) { sg_game_update(game, 1.0 / 60.0); sg_game_render(game, view); }   /* a step builds the broadphase */

        /* both bodies must be there: a ray down from above body 2 (entity 2, y = 4) hits it */
        size_t hold = offsetof(sg_physics_hit, user);
        uint8_t hbuf[sizeof(sg_physics_hit) + 32];
        memset(hbuf, 0xCD, sizeof hbuf);
        uint32_t hs = (uint32_t)hold;
        memcpy(hbuf, &hs, 4);
        float origin[3] = { 0, 10, 0 }, dir[3] = { 0, -1, 0 };
        r = sg_game_raycast(game, origin, dir, 100.0f, SG_PHYSICS_SPACE_SGPU, (sg_physics_hit*)hbuf);
        sg_physics_hit* h = (sg_physics_hit*)hbuf;
        CHECK(r == SG_OK && canary_ok(hbuf + hold, sizeof hbuf - hold) && h->size == hold, "raycast_hit_old_size",
              "r %d canary %d size %u", r, canary_ok(hbuf + hold, sizeof hbuf - hold), h->size);
        CHECK(r == SG_OK && h->hit && h->entity_id == 2, "physics_second_body_read_with_caller_stride", "hit %d entity %u", h->hit, h->entity_id);

        /* size 0 rejected */
        sg_physics_body zb[2] = { b[0], b[1] };
        zb[0].size = 0;
        CHECK(sg_game_physics_set_bodies(game, zb, 2, SG_PHYSICS_SPACE_SGPU) == SG_ERROR_INVALID_ARG, "physics_bodies_size0_rejected", "accepted");
        CHECK(sg_game_physics_update_bodies(game, zb, 2, SG_PHYSICS_SPACE_SGPU) == SG_ERROR_INVALID_ARG, "physics_update_size0_rejected", "accepted");
        sg_physics_hit zh;
        memset(&zh, 0xCD, sizeof zh);
        zh.size = 0;
        r = sg_game_raycast(game, origin, dir, 100.0f, SG_PHYSICS_SPACE_SGPU, &zh);
        CHECK(r == SG_ERROR_INVALID_ARG && canary_ok((const uint8_t*)&zh + 4, sizeof zh - 4), "raycast_size0_rejected_untouched", "r %d", r);
        uint8_t zd[sizeof(sg_physics_body)];
        memset(zd, 0xCD, sizeof zd);
        memset(zd, 0, 4);
        sg_physics_body_defaults((sg_physics_body*)zd);
        CHECK(canary_ok(zd + 4, sizeof zd - 4), "body_defaults_size0_writes_nothing", "wrote");
    }

    sg_game_destroy(game);
    sg_view_destroy(view);
    uint32_t verr = sg_context_validation_error_count(ctx);
    CHECK(verr == 0, "validation_clean", "%u validation errors", verr);
    sg_context_destroy(ctx);
    printf("%s (%d failure%s)\n", failures ? "FAILED" : "ALL PASSED", failures, failures == 1 ? "" : "s");
    return failures ? 1 : 0;
}
