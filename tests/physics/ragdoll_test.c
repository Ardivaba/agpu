/*
 * ragdoll_test.c — GPU ragdolls end to end through sgpu.dll, with the validation layer: glTF skinned characters
 * (examples/skinning) animate, go limp from the editor API and from GLSL (sgRagdollStart) mid-animation, settle on
 * the ground without exploding, export their bones, fade back to animation, and reuse their pool block.
 *
 *   ragdoll_test <scratch dir> <tool dir> <native dir> [count]     count > 0: also the N-ragdoll slope demo + timings
 */
#include "sgpu.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <windows.h>

static int g_fail, g_validation;
#define CHECK(cond, name, ...) do { int _ok = (cond); printf("RESULT %s %s ", name, _ok ? "PASS" : "FAIL"); printf(__VA_ARGS__); printf("\n"); fflush(stdout); if (!_ok) g_fail++; } while (0)

static void log_cb(void* u, int32_t level, const char* msg)
{
    (void)u;
    if (level >= SG_LOG_WARN) fprintf(stderr, "[%d] %s\n", level, msg);
    if (strstr(msg, "Validation") || strstr(msg, "VUID")) g_validation++;
}

static void write_text(const char* dir, const char* name, const char* text)
{
    char p[1024];
    snprintf(p, sizeof p, "%s/%s", dir, name);
    FILE* f = fopen(p, "wb");
    if (f) { fputs(text, f); fclose(f); }
}

static void copy_file(const char* from, const char* to)
{
    FILE* a = fopen(from, "rb");
    FILE* b = a ? fopen(to, "wb") : NULL;
    char buf[65536];
    size_t n;
    while (a && b && (n = fread(buf, 1, sizeof buf, a)) > 0) fwrite(buf, 1, n, b);
    if (a) fclose(a);
    if (b) fclose(b);
}

static const char* IMAGE = "void mainImage(out vec4 c, in vec2 p) { c = vec4(texture(iChannel0, p / iResolution.xy).rgb, 1.0); }\n";

/* Probe (tick, 1 thread): GLSL start of the figure at tick 40; per-ragdoll stats at the report ticks:
   a = live part bodies of that slot, b = tick, c = sgRagdollActive, x = max |v|, y = min body y, z = max joint world y,
   w = max joint anchor gap (m) */
static const char* PROBE =
    "const uint IDS[4] = uint[4](2u, 5u, 3u, 6u);\n"
    "void report(uint k) {\n"
    "  uint slot = sgSceneFindEntity(IDS[k]);\n"
    "  if (slot == SG_NONE) return;\n"
    "  uint n = 0u; float maxv = 0.0, miny = 1e9;\n"
    "  for (uint t = 0u; t < sgAllBodyCount(); t++) {\n"
    "    uint b = sgAllBody(t);\n"
    "    if (!sgBodyAlive(b) || sgBodyUser(b) != slot || sgBodyType(b) != 2) continue;\n"
    "    n++; maxv = max(maxv, length(sgBodyVelocity(b))); miny = min(miny, sgBodyPosition(b).y);\n"
    "  }\n"
    "  SgInstance inst = sg_instances[slot];\n"
    "  float maxjy = -1e9;\n"
    "  for (uint j = 0u; j < sgJointCount(slot); j++) {\n"
    "    vec3 p = sgInstancePoint(inst, sgJointModel(slot, j)[3].xyz);\n"
    "    maxjy = max(maxjy, p.y);\n"
    "  }\n"
    "  float gap = 0.0;\n"
    "  uint nj = sg_phys_counters[43];\n"
    "  for (uint j = 0u; j < nj; j++) {\n"
    "    uint o = j * SG_JOINT_FLOATS;\n"
    "    if (sg_joints[o + SG_JOINT_ACTIVE] < 0.5 || floatBitsToUint(sg_joints[o + 25u]) != slot) continue;\n"
    "    uint A = floatBitsToUint(sg_joints[o]), B = floatBitsToUint(sg_joints[o + 1u]);\n"
    "    vec3 pa = sgBodyPosition(A) + sgQuatRotate(sgBodyRotation(A), vec3(sg_joints[o + 2u], sg_joints[o + 3u], sg_joints[o + 4u]));\n"
    "    vec3 pb = sgBodyPosition(B) + sgQuatRotate(sgBodyRotation(B), vec3(sg_joints[o + 5u], sg_joints[o + 6u], sg_joints[o + 7u]));\n"
    "    gap = max(gap, length(pa - pb));\n"
    "  }\n"
    "  sgEmit(SG_EVENT_USER + 10u + k, n, uint(iTick), sgRagdollActive(slot) ? 1u : 0u, vec4(maxv, miny, maxjy, gap));\n"
    "}\n"
    /* the runner (entity 6): a kinematic capsule moved along +x at 3 m/s by targets (the scene body export moves its
       instance on the GPU), ragdolled from GLSL at tick 120 mid-run, stopped at tick 400.
       event 20: a = parts, b = tick, c = capsule flags, x = mean part velocity x, y = |root - instance| horizontal,
       z = instance x, w = capsule x */
    "void runner() {\n"
    "  uint slot = sgSceneFindEntity(6u), body = sgFindBody(6u);\n"
    "  if (slot == SG_NONE || body == SG_NONE) return;\n"
    "  float t = float(min(iTick, 119));\n"
    "  if (iTick <= 120) sgSetKinematicTarget(body, vec3(-4.0 + 3.0 * t / 60.0, 0.8, 2.5), vec4(0.0, 0.7071068, 0.0, 0.7071068));\n"
    "  if (iTick == 120) sgRagdollStart(slot);\n"
    "  if (iTick == 400) sgRagdollStop(slot);\n"
    "  if (iTick != 121 && iTick != 122 && iTick != 290 && iTick != 420) return;\n"
    "  uint n = 0u, root = SG_NONE; vec3 v = vec3(0.0);\n"
    "  for (uint t = 0u; t < sgAllBodyCount(); t++) {\n"
    "    uint b = sgAllBody(t);\n"
    "    if (!sgBodyAlive(b) || sgBodyUser(b) != slot || sgBodyType(b) != 2) continue;\n"
    "    if (root == SG_NONE) root = b; n++; v += sgBodyVelocity(b);\n"
    "  }\n"
    "  vec3 ip = sg_instances[slot].position.xyz;\n"
    "  float d = root == SG_NONE ? -1.0 : length((sgBodyPosition(root) - ip).xz);\n"
    "  sgEmit(SG_EVENT_USER + 20u, n, uint(iTick), sgBodyFlags(body), vec4(n > 0u ? v.x / float(n) : 0.0, d, ip.x, sgBodyPosition(body).x));\n"
    "}\n"
    "void mainCompute(uvec3 id) {\n"
    "  if (id.x != 0u || iEditor != 0) return;\n"
    "  runner();\n"
    "  if (iTick == 40) { uint s = sgSceneFindEntity(5u); vec3 p = sg_instances[s].position.xyz; sgRagdollStart(s, vec3(0.0, 0.0, -40.0), p + vec3(0.0, 1.3, 0.0)); }\n"
    "  if (iTick == 30 || iTick == 45 || iTick == 100 || iTick == 290 || iTick == 400 || iTick == 520) { report(0u); report(1u); report(2u); sgEmit(SG_EVENT_USER + 30u, sgBodyCount(), uint(iTick), sgRagdollBodyCount(), vec4(float(sgAllBodyCount()), 0.0, 0.0, 0.0)); }\n"
    "}\n";

static const char* PROJECT_FMT =
    "{ \"info\": { \"name\": \"ragdoll test\" },\n"
    "  \"renderpass\": [ { \"type\": \"compute\", \"name\": \"Probe\", \"file\": \"probe.glsl\", \"sgpu\": { \"rate\": \"tick\", \"dispatch\": [1, 1, 1], \"local\": [1, 1, 1] } },\n"
    "                  { \"type\": \"image\", \"file\": \"image.glsl\", \"inputs\": [ { \"channel\": 0, \"type\": \"scene\" } ] } ],\n"
    "  \"sgpu\": { \"tickRate\": 60, \"physics\": { \"maxBodies\": 1024, \"maxJoints\": 64, \"maxRagdolls\": 8 }, \"scene\": \"scene.json\" } }\n";

static const char* SCENE =
    "{ \"schema\": 1,\n"
    "  \"camera\": { \"position\": [0, 1.8, 5.5], \"target\": [0, 0.5, 0], \"fov\": 50 },\n"
    "  \"environment\": { \"sun\": { \"direction\": [-0.4, -0.8, -0.45], \"intensity\": 3 }, \"ambient\": [0.3, 0.3, 0.35] },\n"
    "  \"materials\": [ { \"name\": \"ground\", \"color\": [0.35, 0.37, 0.34, 1], \"roughness\": 0.9 } ],\n"
    "  \"meshes\": [ { \"name\": \"cube\", \"primitive\": \"box\", \"size\": [1, 1, 1] },\n"
    "              { \"name\": \"cesium\", \"gltf\": \"CesiumMan.glb\" }, { \"name\": \"fox\", \"gltf\": \"Fox.glb\" }, { \"name\": \"figure\", \"gltf\": \"RiggedFigure.glb\" } ],\n"
    "  \"entities\": [\n"
    "    { \"id\": 1, \"name\": \"Ground\", \"mesh\": \"cube\", \"material\": \"ground\", \"position\": [0, -0.5, 0], \"scale\": [40, 1, 40],\n"
    "      \"body\": { \"type\": \"static\", \"shape\": \"box\", \"size\": [1, 1, 1] } },\n"
    "    { \"id\": 2, \"name\": \"Cesium Man\", \"mesh\": \"cesium\", \"position\": [-1.2, 0, 0], \"animation\": { \"clip\": \"anim0\", \"speed\": 1, \"loop\": true } },\n"
    "    { \"id\": 3, \"name\": \"Fox\", \"mesh\": \"fox\", \"position\": [0.2, 0, -1.0], \"scale\": [0.012, 0.012, 0.012], \"rotation\": [0, 0.7071, 0, 0.7071],\n"
    "      \"animation\": { \"clip\": \"Walk\", \"speed\": 1, \"loop\": true } },\n"
    "    { \"id\": 5, \"name\": \"Rigged Figure\", \"mesh\": \"figure\", \"position\": [1.5, 0, 0], \"animation\": { \"clip\": \"anim0\", \"speed\": 1, \"loop\": true } },\n"
    "    { \"id\": 6, \"name\": \"Runner\", \"mesh\": \"cesium\", \"position\": [-4, 0, 2.5], \"rotation\": [0, 0.7071068, 0, 0.7071068],\n"
    "      \"animation\": { \"clip\": \"anim0\", \"speed\": 1.5, \"loop\": true },\n"
    "      \"body\": { \"type\": \"kinematic\", \"shape\": \"capsule\", \"radius\": 0.35, \"height\": 1.6, \"center\": [0, 0.8, 0] } }\n"
    "  ] }\n";

typedef struct rep { int seen; uint32_t n, active; float maxv, miny, maxjy, gap; } rep;
static rep g_rep[3][600];
typedef struct runrep { int seen; uint32_t n, flags; float vx, dist, ix, cx; } runrep;
static runrep g_run[600];
typedef struct hwmrep { int seen; uint32_t live, pool; } hwmrep;
static hwmrep g_hwm[600];   /* sgBodyCount / sgRagdollBodyCount at the report ticks */

/* advances n ticks, rendering at 144 fps (2.4 frames per 60 Hz tick: pose tracking must not depend on the frame rate) */
static void frames(sg_game* g, sg_view* v, int n)
{
    sg_game_stats st0 = { .size = sizeof st0 };
    sg_game_get_stats(g, &st0);
    for (;;) {
        sg_game_stats st = { .size = sizeof st };
        sg_game_get_stats(g, &st);
        if (st.tick >= st0.tick + (uint64_t)n) break;
        sg_game_update(g, 1.0 / 144.0);
        sg_game_render(g, v);
        sg_event ev[64];
        uint32_t ne = 0;
        sg_game_poll_events(g, ev, 64, &ne);
        for (uint32_t k = 0; k < ne; k++) {
            uint32_t t = ev[k].type - (SG_EVENT_USER + 10);
            if (t < 3 && ev[k].b < 600) g_rep[t][ev[k].b] = (rep){ 1, ev[k].a, ev[k].c, ev[k].x, ev[k].y, ev[k].z, ev[k].w };
            if (ev[k].type == SG_EVENT_USER + 30 && ev[k].b < 600) g_hwm[ev[k].b] = (hwmrep){ 1, ev[k].a, ev[k].c };
            if (ev[k].type == SG_EVENT_USER + 20 && ev[k].b < 600) g_run[ev[k].b] = (runrep){ 1, ev[k].a, ev[k].c, ev[k].x, ev[k].y, ev[k].z, ev[k].w };
        }
    }
}

static const char* NAMES[3] = { "cesium", "figure", "fox" };

static void scene_demo(const char* dir, const char* tool, const char* native, int count);
static float g_demo_vmax;
/* demo probe every second: ragdoll bodies (dynamic, above the 1024 regular slots) — count, awake, mean height,
   mean / max speed */
static const char* DEMO_PROBE =
    "void mainCompute(uvec3 id) {\n"
    "  if (id.x != 0u || (iTick % 60) != 0) return;\n"
    "  uint n = 0u, awake = 0u; float y = 0.0, v = 0.0, vmax = 0.0;\n"
    "  for (uint b = sgRagdollBodyBase(); b < sgRagdollBodyBase() + sgRagdollBodyCount(); b++) {\n"
    "    if (!sgBodyAlive(b) || sgBodyType(b) != 2) continue;\n"
    "    n++; y += sgBodyPosition(b).y; float s = length(sgBodyVelocity(b)); v += s; vmax = max(vmax, s);\n"
    "    if (sgBodySleepCounter(b) < 1.0) awake++;\n"
    "  }\n"
    "  sgEmit(SG_EVENT_USER + 20u, n, uint(iTick), awake, vec4(n > 0u ? y / float(n) : 0.0, n > 0u ? v / float(n) : 0.0, vmax, 0.0));\n"
    "  n = 0u; awake = 0u; y = 0.0; v = 0.0; vmax = 0.0;\n"
    "  for (uint b = 0u; b < min(1024u, sgBodyCount()); b++) {\n"
    "    if (!sgBodyAlive(b) || sgBodyType(b) != 2) continue;\n"
    "    n++; y += sgBodyPosition(b).y; float s = length(sgBodyVelocity(b)); v += s; vmax = max(vmax, s);\n"
    "  }\n"
    "  sgEmit(SG_EVENT_USER + 21u, n, uint(iTick), 0u, vec4(n > 0u ? y / float(n) : 0.0, n > 0u ? v / float(n) : 0.0, vmax, 0.0));\n"
    "}\n";

int main(int argc, char** argv)
{
    if (argc < 4) { printf("usage: ragdoll_test <scratch dir> <tool dir> <native dir> [count]\n"); return 2; }
    const char* dir = argv[1];
    char src[1024], dst[1024];
    const char* glbs[3] = { "CesiumMan.glb", "Fox.glb", "RiggedFigure.glb" };
    for (int i = 0; i < 3; i++) {
        snprintf(src, sizeof src, "%s/examples/skinning/%s", argv[3], glbs[i]);
        snprintf(dst, sizeof dst, "%s/%s", dir, glbs[i]);
        copy_file(src, dst);
    }
    write_text(dir, "project.json", PROJECT_FMT);
    write_text(dir, "scene.json", SCENE);
    write_text(dir, "image.glsl", IMAGE);
    write_text(dir, "probe.glsl", PROBE);

    sg_context_desc cd = { sizeof cd, SG_CONTEXT_VALIDATION | SG_CONTEXT_HEADLESS, log_cb, NULL, argv[2], NULL };
    sg_context* ctx = NULL;
    if (sg_context_create(&cd, &ctx) != SG_OK) { printf("context: %s\n", sg_last_error()); return 1; }
    sg_view* view = NULL;
    sg_view_create_offscreen(ctx, 960, 540, &view);
    sg_game_desc gd = { sizeof gd, 0, 0, 0 };
    sg_game* game = NULL;
    sg_result r = sg_game_load(ctx, dir, &gd, &game);
    CHECK(r == SG_OK && game, "ragdoll_load", "%d %s", r, sg_last_error());
    if (!game) return 1;

    frames(game, view, 40);   /* ticks 0..39 animated; the probe starts the figure at tick 40 */
    char shot[1024];
    snprintf(shot, sizeof shot, "%s/ragdoll_0_animated.png", dir);
    sg_view_screenshot(view, shot);
    frames(game, view, 20);
    /* API start of the man (impulse from the front at chest height) and the fox (no impulse), mid-animation */
    float imp[3] = { 0, 0, -25 }, pt[3] = { -1.2f, 1.2f, 0.3f };
    r = sg_game_ragdoll_start(game, 2, imp, pt, SG_PHYSICS_SPACE_SGPU);
    CHECK(r == SG_OK, "ragdoll_api_start", "%d %s", r, sg_last_error());
    r = sg_game_ragdoll_start(game, 3, NULL, NULL, SG_PHYSICS_SPACE_SGPU);
    CHECK(r == SG_OK, "ragdoll_api_start_fox", "%d %s", r, sg_last_error());
    CHECK(sg_game_ragdoll_start(game, 1, NULL, NULL, 0) != SG_OK, "ragdoll_rejects_unskinned", "ground has no skeleton");

    frames(game, view, 260);   /* to tick 320: everything settles */
    snprintf(shot, sizeof shot, "%s/ragdoll_1_limp.png", dir);
    sg_view_screenshot(view, shot);
    for (int k = 0; k < 3; k++) {
        rep a = g_rep[k][30], s = g_rep[k][290], e = g_rep[k][100];
        printf("    %-6s tick 30: parts %u active %u joint top %.2f | tick 100: parts %u maxv %.2f | tick 290: parts %u maxv %.3f min y %.3f joint top %.2f gap %.4f\n",
               NAMES[k], a.n, a.active, a.maxjy, e.n, e.maxv, s.n, s.maxv, s.miny, s.maxjy, s.gap);
    }
    rep c30 = g_rep[0][30], c290 = g_rep[0][290], f45 = g_rep[1][45], f290 = g_rep[1][290], x290 = g_rep[2][290];
    CHECK(c30.seen && c30.n == 0 && c30.active == 0 && f45.seen && f45.n > 0 && f45.active == 1, "ragdoll_glsl_start",
          "before: man parts %u active %u; figure one tick after sgRagdollStart: parts %u active %u", c30.n, c30.active, f45.n, f45.active);
    int settled = 1;
    float limit_top[3] = { 0.75f, 0.75f, 0.75f };
    for (int k = 0; k < 3; k++) {
        rep s = g_rep[k][290];
        if (!s.seen || !s.n || !s.active || s.maxv > 0.6f || s.miny < -0.05f || s.maxjy > limit_top[k] || s.gap > 0.03f) settled = 0;
    }
    CHECK(settled, "ragdoll_settles", "man %u parts maxv %.3f top %.2f gap %.4f; figure %u parts maxv %.3f top %.2f; fox %u parts maxv %.3f top %.2f",
          c290.n, c290.maxv, c290.maxjy, c290.gap, f290.n, f290.maxv, f290.maxjy, x290.n, x290.maxv, x290.maxjy);
    /* the ragdoll pool sits above maxBodies with its own high-water mark: limp ragdolls must not lift the live bodies'
       (every per-body pass and sgBodyCount loop would pay for the whole pool for the rest of the session) */
    hwmrep h30 = g_hwm[30], h290 = g_hwm[290];
    CHECK(h30.seen && h290.seen && h290.live == h30.live && h30.pool == 0 && h290.pool > 0 && h290.pool <= 4u * 24u,
          "ragdoll_body_count_stable", "sgBodyCount %u before, %u with 4 ragdolls limp; pool span %u -> %u (4 blocks of 24 at most)",
          h30.live, h290.live, h30.pool, h290.pool);
    CHECK(c30.maxjy > 1.0f && c290.maxjy < 0.75f, "ragdoll_exports_bones", "man's highest joint %.2f m standing, %.2f m limp", c30.maxjy, c290.maxjy);

    /* fade the man back to animation; the figure is blended halfway */
    r = sg_game_ragdoll_stop(game, 2, 0.5f);
    CHECK(r == SG_OK, "ragdoll_api_stop", "%d %s", r, sg_last_error());
    r = sg_game_ragdoll_blend(game, 5, 0.5f);
    CHECK(r == SG_OK, "ragdoll_api_blend", "%d %s", r, sg_last_error());
    frames(game, view, 90);   /* to tick 410 */
    snprintf(shot, sizeof shot, "%s/ragdoll_2_recovered.png", dir);
    sg_view_screenshot(view, shot);
    rep c400 = g_rep[0][400], f400 = g_rep[1][400];
    CHECK(c400.seen && c400.n == 0 && c400.active == 0 && c400.maxjy > 1.0f && f400.n == f290.n && f400.active,
          "ragdoll_stop_fade", "man after the fade: parts %u active %u top joint %.2f (animated again); figure parts %u active %u",
          c400.n, c400.active, c400.maxjy, f400.n, f400.active);
    /* again: the freed block is reused */
    r = sg_game_ragdoll_start(game, 2, NULL, NULL, SG_PHYSICS_SPACE_SGPU);
    frames(game, view, 120);   /* to tick 530 */
    rep c520 = g_rep[0][520];
    CHECK(r == SG_OK && c520.n == c290.n && c520.active, "ragdoll_restart", "parts %u (first time %u) active %u maxv %.2f", c520.n, c290.n, c520.active, c520.maxv);
    {
        /* the runner: spawned where its instance is now (moved on the GPU), with the run's velocity (not inflated by
           the 144 fps frames), its own capsule out of the way, the instance following the ragdoll, and the capsule
           driving the instance again after the stop */
        runrep a = g_run[121], b = g_run[290], c = g_run[420];
        printf("    runner tick 121: parts %u mean vx %.2f m/s, root-instance %.2f m, instance x %.2f, capsule x %.2f, capsule flags 0x%x\n",
               a.n, a.vx, a.dist, a.ix, a.cx, a.flags);
        printf("    runner tick 290: parts %u mean vx %.2f, instance x %.2f, capsule x %.2f | tick 420: parts %u, instance x %.2f, capsule x %.2f, flags 0x%x\n",
               b.n, b.vx, b.ix, b.cx, c.n, c.ix, c.cx, c.flags);
        CHECK(a.seen && a.n > 0 && a.dist >= 0 && a.dist < 0.5f && fabsf(a.ix - 2.0f) < 0.5f, "ragdoll_spawn_moved_instance",
              "spawned %.2f m from the moved instance at x %.2f (scene file x -4)", a.dist, a.ix);
        CHECK(a.vx > 1.8f && a.vx < 4.5f, "ragdoll_spawn_velocity", "mean part velocity %.2f m/s along the 3 m/s run (144 fps frames, 60 Hz ticks)", a.vx);
        CHECK((a.flags & 2048u) && !(a.flags & 1024u) && b.seen && fabsf(b.vx) < 0.3f && b.ix > a.ix + 0.2f,
              "ragdoll_owner_body", "capsule flags 0x%x while limp (RAGDOLL_OWNER, no EXPORT); the instance follows the ragdoll to x %.2f (capsule at %.2f), parts at rest",
              a.flags, b.ix, b.cx);
        CHECK(c.seen && c.n == 0 && (c.flags & 1024u) && !(c.flags & 2048u) && fabsf(c.ix - c.cx) < 0.05f, "ragdoll_owner_restored",
              "after the stop: parts %u, capsule flags 0x%x, instance x %.2f = capsule x %.2f", c.n, c.flags, c.ix, c.cx);
    }
    CHECK(g_validation == 0, "ragdoll_validation", "%d validation messages", g_validation);

    sg_game_destroy(game);
    sg_view_destroy(view);
    if (argc > 4 && atoi(argv[4]) > 0) scene_demo(dir, argv[2], argv[3], atoi(argv[4]));
    (void)ctx;
    printf("%s (%d failed)\n", g_fail ? "FAILED" : "ALL PASSED", g_fail);
    return g_fail ? 1 : 0;
}

/* ------------------------------------------------------------------ demo: N ragdolls down a 45 degree slope */
static void scene_demo(const char* dir, const char* tool, const char* native, int count)
{
    (void)tool; (void)native;
    size_t cap = 4096 + (size_t)count * 400;
    char* s = malloc(cap);
    if (!s) return;
    size_t o = 0;
    o += (size_t)snprintf(s + o, cap - o,
        "{ \"schema\": 1, \"camera\": { \"position\": [0, 22, 46], \"target\": [0, 4, 0], \"fov\": 55 },\n"
        "  \"environment\": { \"sun\": { \"direction\": [-0.4, -0.8, -0.45], \"intensity\": 3 }, \"ambient\": [0.3, 0.3, 0.35] },\n"
        "  \"meshes\": [ { \"name\": \"cube\", \"primitive\": \"box\", \"size\": [1, 1, 1] }, { \"name\": \"cesium\", \"gltf\": \"CesiumMan.glb\" } ],\n"
        "  \"entities\": [\n"
        "    { \"id\": 1, \"name\": \"Floor\", \"mesh\": \"cube\", \"position\": [0, -0.5, 0], \"scale\": [80, 1, 80], \"body\": { \"type\": \"static\", \"shape\": \"box\", \"size\": [1, 1, 1] } },\n"
        "    { \"id\": 2, \"name\": \"Slope\", \"mesh\": \"cube\", \"position\": [0, 10, -12], \"rotation\": [0.38268, 0, 0, 0.92388], \"scale\": [40, 1, 34],\n"
        "      \"body\": { \"type\": \"static\", \"shape\": \"box\", \"size\": [1, 1, 1] } }");
    for (int i = 0; i < 8; i++)   /* reference: plain boxes and capsules on the same slope (friction 0.6 < tan 45) */
        o += (size_t)snprintf(s + o, cap - o,
            ",\n    { \"id\": %d, \"mesh\": \"cube\", \"position\": [19, %.2f, %.2f], \"scale\": [0.4, 0.4, 0.4], \"body\": %s }",
            10 + i, 22.0f - 2.5f * i + 0.6f, -23.5f + 2.5f * i,
            (i & 1) ? "{ \"type\": \"dynamic\", \"shape\": \"capsule\", \"radius\": 0.3, \"start\": [-0.6, 0, 0], \"end\": [0.6, 0, 0] }"
                    : "{ \"type\": \"dynamic\", \"shape\": \"box\", \"size\": [1, 1, 1] }");
    int side = (int)ceil(sqrt((double)count));
    for (int i = 0; i < count; i++) {
        int gx = i % side, gz = i / side;
        float x = -17.0f + 34.0f * (gx + 0.5f) / side;
        float t = 0.55f * (gz + 0.5f) / side;       /* the upper part of the slope, two staggered layers */
        float zz = -24.0f + 22.0f * t, y = 22.0f - 22.0f * t + 1.2f + (float)(gz % 2) * 1.8f;
        o += (size_t)snprintf(s + o, cap - o,
            ",\n    { \"id\": %d, \"mesh\": \"cesium\", \"position\": [%.2f, %.2f, %.2f], \"rotation\": [0, %.4f, 0, %.4f], \"ragdollActive\": %s,"
            " \"animation\": { \"clip\": \"anim0\", \"speed\": 1, \"loop\": true, \"time\": %.2f } }",
            100 + i, x, y, zz, sinf(i * 0.7f), cosf(i * 0.7f), getenv("RAGDOLL_DEMO_IDLE") ? "false" : "true", (i % 17) * 0.1f);
    }
    o += (size_t)snprintf(s + o, cap - o, "\n  ] }\n");
    char ddir[1024];
    snprintf(ddir, sizeof ddir, "%s/demo", dir);
    CreateDirectoryA(ddir, NULL);
    char src[1024], dst[1024];
    snprintf(src, sizeof src, "%s/CesiumMan.glb", dir);
    snprintf(dst, sizeof dst, "%s/CesiumMan.glb", ddir);
    copy_file(src, dst);
    write_text(ddir, "scene.json", s);
    free(s);
    char proj[1024];
    snprintf(proj, sizeof proj,
        "{ \"info\": { \"name\": \"ragdoll slope\" },\n"
        "  \"renderpass\": [ { \"type\": \"compute\", \"name\": \"Probe\", \"file\": \"probe.glsl\", \"sgpu\": { \"rate\": \"tick\", \"dispatch\": [1, 1, 1], \"local\": [1, 1, 1] } },\n"
        "                  { \"type\": \"image\", \"file\": \"image.glsl\", \"inputs\": [ { \"channel\": 0, \"type\": \"scene\" } ] } ],\n"
        "  \"sgpu\": { \"tickRate\": 60, \"maxInstances\": %d, \"physics\": { \"maxBodies\": 1024, \"maxJoints\": 16, \"maxRagdolls\": %d, \"ragdollParts\": 20, \"maxCommands\": %d %s },\n"
        "    \"scene\": \"scene.json\" } }\n", count + 64, count, 64 * count + 4096, getenv("RAGDOLL_DEMO_PHYS") ? getenv("RAGDOLL_DEMO_PHYS") : "");
    write_text(ddir, "project.json", proj);
    write_text(ddir, "image.glsl", IMAGE);
    write_text(ddir, "probe.glsl", DEMO_PROBE);

    sg_context_desc cd = { sizeof cd, SG_CONTEXT_HEADLESS, log_cb, NULL, tool, NULL };   /* timings without validation */
    sg_context* ctx = NULL;
    if (sg_context_create(&cd, &ctx) != SG_OK) { printf("demo context: %s\n", sg_last_error()); return; }
    sg_view* view = NULL;
    sg_view_create_offscreen(ctx, 1280, 720, &view);
    sg_game_desc gd = { sizeof gd, 0, 0, 0 };
    sg_game* game = NULL;
    sg_result r = sg_game_load(ctx, ddir, &gd, &game);
    CHECK(r == SG_OK && game, "ragdoll_demo_load", "%d ragdolls: %d %s", count, r, sg_last_error());
    if (!game) return;
    double gsum = 0, gmax = 0;
    int gn = 0;
    LARGE_INTEGER f, t0, t1;
    QueryPerformanceFrequency(&f);
    QueryPerformanceCounter(&t0);
    char shot[1024];
    for (int i = 0; i < 600; i++) {
        sg_game_update(game, 1.0 / 60.0);
        sg_game_render(game, view);
        sg_game_stats st = { .size = sizeof st };
        sg_game_get_stats(game, &st);
        sg_event ev[64];
        uint32_t ne = 0;
        sg_game_poll_events(game, ev, 64, &ne);
        for (uint32_t k = 0; k < ne; k++) if (ev[k].type == SG_EVENT_USER + 20) {
            printf("    demo tick %u: %u ragdoll bodies (%u awake), mean height %.2f m, mean speed %.2f m/s, max %.2f m/s\n",
                   ev[k].b, ev[k].a, ev[k].c, ev[k].x, ev[k].y, ev[k].z);
            g_demo_vmax = ev[k].z > g_demo_vmax ? ev[k].z : g_demo_vmax;
        } else if (ev[k].type == SG_EVENT_USER + 21 && (ev[k].b % 120) == 60) {
            printf("    (reference tick %u: %u plain bodies, mean height %.2f m, mean speed %.2f m/s)\n", ev[k].b, ev[k].a, ev[k].x, ev[k].y);
        }
        if (i >= 10 && st.gpu_ms > 0) { gsum += st.gpu_ms; gn++; if (st.gpu_ms > gmax) gmax = st.gpu_ms; }
        if (i == 120 || i == 599) {
            snprintf(shot, sizeof shot, "%s/ragdoll_demo_%d.png", ddir, i);
            sg_view_screenshot(view, shot);
            printf("    demo frame %d: bodies %u, GPU frame %.2f ms (avg so far %.2f, max %.2f)\n", i, st.body_count, st.gpu_ms, gn ? gsum / gn : 0, gmax);
        }
    }
    QueryPerformanceCounter(&t1);
    sg_game_stats st = { .size = sizeof st };
    sg_game_get_stats(game, &st);
    double wall = (double)(t1.QuadPart - t0.QuadPart) / f.QuadPart * 1000.0 / 600.0;
    CHECK(st.body_count >= (uint32_t)count * 10, "ragdoll_demo", "%d ragdolls, %u bodies alive; GPU frame avg %.2f ms max %.2f ms (whole frame: ragdoll physics + skinning + render 1280x720); wall %.2f ms/frame",
          count, st.body_count, gn ? gsum / gn : 0, gmax, wall);
    sg_game_destroy(game);
    sg_view_destroy(view);
}
