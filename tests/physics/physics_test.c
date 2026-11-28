/*
 * physics_test.c — headless GPU physics tests (run through tests/physics/run.mjs, validation layers on).
 *
 *   physics_test <native dir> [test ...]
 *
 * Prints one "RESULT <name> PASS|FAIL <metrics>" line per test and exits nonzero if any test failed or the
 * validation layer reported anything.
 */
#include "physics/physics.h"
#include "physics/physics_internal.h"

#include <math.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <windows.h>

uint32_t sg_context_validation_error_count(sg_context* ctx);

static sg_context* g_ctx;
static const char* g_native;
static int g_failed;
static char g_glsl_include[1 << 17];

static double now_s(void)
{
    LARGE_INTEGER f, c;
    QueryPerformanceFrequency(&f);
    QueryPerformanceCounter(&c);
    return (double)c.QuadPart / (double)f.QuadPart;
}

static void log_fn(void* user, int32_t level, const char* msg)
{
    (void)user;
    if (level >= SG_LOG_WARN) fprintf(stderr, "[%s] %s\n", level == SG_LOG_ERROR ? "error" : "warn", msg);
}

static void result(const char* name, int pass, const char* fmt, ...)
{
    char buf[1024];
    va_list ap;
    va_start(ap, fmt);
    vsnprintf(buf, sizeof buf, fmt, ap);
    va_end(ap);
    printf("RESULT %s %s %s\n", name, pass ? "PASS" : "FAIL", buf);
    fflush(stdout);
    if (!pass) g_failed++;
}

#define CHECK(call) do { sg_result _r = (call); if (_r != SG_OK) { fprintf(stderr, "%s:%d %s failed: %s\n", __FILE__, __LINE__, #call, sg_last_error()); exit(2); } } while (0)

/* ------------------------------------------------------------------ helpers */
static sg_physics* world(uint32_t max_bodies, uint32_t max_joints, uint32_t solver)
{
    sg_physics_desc d;
    sg_physics_desc_defaults(&d);
    d.max_bodies = max_bodies;
    d.max_joints = max_joints;
    d.solver = solver ? SG_PHYSICS_SOLVER_JACOBI : SG_PHYSICS_SOLVER_GRAPH_COLOR;   /* 0 = default */
    if (getenv("PHYS_ITERS")) d.iterations = (uint32_t)atoi(getenv("PHYS_ITERS"));
    if (getenv("PHYS_NOSLEEP")) d.flags |= SG_PHYSICS_NO_SLEEP;
    sg_physics* p = NULL;
    CHECK(sg_physics_create(g_ctx, &d, &p));
    return p;
}

static sg_physics* world_desc(const sg_physics_desc* d)
{
    sg_physics* p = NULL;
    CHECK(sg_physics_create(g_ctx, d, &p));
    return p;
}

static void steps(sg_physics* p, int n)
{
    while (n > 0) {
        int batch = n > 8 ? 8 : n;
        VkCommandBuffer cmd;
        CHECK(sg_immediate_begin(g_ctx, &cmd));
        for (int i = 0; i < batch; i++) sg_physics_record_step(p, cmd, 1.0f / 60.0f);
        CHECK(sg_immediate_end(g_ctx, cmd));
        n -= batch;
    }
}

typedef struct body { float f[SGP_BODY_FLOATS]; } body;
static body get(sg_physics* p, uint32_t i)
{
    body b;
    CHECK(sg_physics_read_bodies(p, i, 1, b.f));
    return b;
}
#define BX(b) ((b).f[BO_POS])
#define BY(b) ((b).f[BO_POS + 1])
#define BZ(b) ((b).f[BO_POS + 2])
static float vlen(const float* v) { return sqrtf(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]); }

static sg_physics_body_desc ground_box(void)
{
    sg_physics_body_desc g;
    sg_physics_body_desc_defaults(&g);
    g.type = SG_PHYSICS_STATIC;
    g.shape = SG_PHYSICS_BOX;
    g.dims[0] = 50; g.dims[1] = 0.5f; g.dims[2] = 50;
    g.position[1] = -0.5f;
    return g;
}

static sg_physics_body_desc dyn(uint32_t shape, float x, float y, float z, float a, float b, float c)
{
    sg_physics_body_desc d;
    sg_physics_body_desc_defaults(&d);
    d.shape = shape;
    d.position[0] = x; d.position[1] = y; d.position[2] = z;
    d.dims[0] = a; d.dims[1] = b; d.dims[2] = c;
    return d;
}

static void quat_axis(float ax, float ay, float az, float angle, float q[4])
{
    float l = sqrtf(ax * ax + ay * ay + az * az), s = sinf(angle * 0.5f) / l;
    q[0] = ax * s; q[1] = ay * s; q[2] = az * s; q[3] = cosf(angle * 0.5f);
}

static void rot(const float q[4], const float v[3], float o[3])
{
    float tx = 2 * (q[1] * v[2] - q[2] * v[1]), ty = 2 * (q[2] * v[0] - q[0] * v[2]), tz = 2 * (q[0] * v[1] - q[1] * v[0]);
    o[0] = v[0] + q[3] * tx + (q[1] * tz - q[2] * ty);
    o[1] = v[1] + q[3] * ty + (q[2] * tx - q[0] * tz);
    o[2] = v[2] + q[3] * tz + (q[0] * ty - q[1] * tx);
}

/* host command / query records */
typedef struct cmd_rec { uint32_t head[4]; float a[4], b[4], c[4], d[4], e[4]; } cmd_rec;
typedef struct qry_rec { uint32_t head[4]; float a[4], b[4], c[4]; } qry_rec;
typedef struct res_rec { uint32_t head[4]; float a[4], b[4]; uint32_t ids[8]; } res_rec;
_Static_assert(sizeof(cmd_rec) == SGP_CMD_WORDS4 * 16, "cmd record");
_Static_assert(sizeof(qry_rec) == SGP_QUERY_WORDS4 * 16, "query record");
_Static_assert(sizeof(res_rec) == SGP_RESULT_WORDS4 * 16, "result record");

static void push_cmd(sg_physics* p, uint32_t op, uint32_t bodyi, const float* a, const float* b)
{
    cmd_rec c;
    memset(&c, 0, sizeof c);
    c.head[0] = op; c.head[1] = bodyi;
    if (a) memcpy(c.a, a, 16);
    if (b) memcpy(c.b, b, 16);
    CHECK(sg_physics_push_commands(p, &c, 1));
}

static qry_rec ray(float ox, float oy, float oz, float dx, float dy, float dz, float maxd)
{
    qry_rec q;
    memset(&q, 0, sizeof q);
    q.head[0] = SGP_QUERY_RAYCAST; q.head[1] = SGP_NONE;
    q.a[0] = ox; q.a[1] = oy; q.a[2] = oz; q.a[3] = maxd;
    q.b[0] = dx; q.b[1] = dy; q.b[2] = dz;
    return q;
}

static uint32_t counter(sg_physics* p, int idx)
{
    uint32_t c[SGC_COUNT];
    CHECK(sg_physics_read_counters(p, c));
    return c[idx];
}

/* GLSL compute helper: sgpu_physics.glsl + body, binding 0 = output uint[], push = uvec4 */
typedef struct glsl_prog { sg_pipeline pipe; sg_buffer out; } glsl_prog;
static glsl_prog glsl(const char* body_src, uint32_t out_words)
{
    size_t n = strlen(g_glsl_include) + strlen(body_src) + 512;
    char* src = malloc(n);
    snprintf(src, n, "#version 450\n#extension GL_GOOGLE_include_directive : enable\nlayout(local_size_x = 64) in;\n"
                     "layout(push_constant) uniform PC { uvec4 pc; };\n"
                     "layout(std430, set = 0, binding = 0) buffer Out { uint outw[]; };\n%s\n%s\n", g_glsl_include, body_src);
    sg_spirv spv = { 0 };
    char* diag = NULL;
    if (sg_compile_glsl(g_ctx, src, "comp", "physics_test", &spv, &diag) != SG_OK) {
        fprintf(stderr, "GLSL compile failed:\n%s\n", diag ? diag : "?");
        exit(2);
    }
    free(diag);
    free(src);
    sg_binding_layout layout[8] = { { 0, SG_BIND_STORAGE_BUFFER } };
    sg_physics_gameplay_layout(9, layout + 1);
    glsl_prog g;
    memset(&g, 0, sizeof g);
    CHECK(sg_compute_pipeline_create(g_ctx, &spv, "main", layout, 8, 16, &g.pipe));
    sg_spirv_free(&spv);
    CHECK(sg_buffer_create(g_ctx, (VkDeviceSize)(out_words ? out_words : 4) * 4, 0, SG_MEM_GPU, &g.out));
    CHECK(sg_immediate_fill(g_ctx, &g.out, 0, g.out.size, 0));
    return g;
}

static void glsl_run(sg_physics* p, glsl_prog* g, uint32_t threads, uint32_t pc0, int then_steps)
{
    sg_bind binds[8] = { { .binding = 0, .buffer = &g->out } };
    sg_physics_gameplay_binds(p, 9, binds + 1);
    uint32_t pc[4] = { pc0, threads, 0, 0 };
    VkCommandBuffer cmd;
    CHECK(sg_immediate_begin(g_ctx, &cmd));
    sg_cmd_dispatch(cmd, &g->pipe, binds, 8, pc, 16, (threads + 63) / 64, 1, 1);
    sg_cmd_barrier(cmd);
    for (int i = 0; i < then_steps; i++) sg_physics_record_step(p, cmd, 1.0f / 60.0f);
    CHECK(sg_immediate_end(g_ctx, cmd));
}

static void glsl_free(glsl_prog* g)
{
    sg_pipeline_destroy(g_ctx, &g->pipe);
    sg_buffer_destroy(g_ctx, &g->out);
}

/* ------------------------------------------------------------------ tests */
static void test_freefall(uint32_t solver)
{
    sg_physics* p = world(64, 0, solver);
    sg_physics_body_desc b = dyn(SG_PHYSICS_SPHERE, 0, 100, 0, 0.5f, 0, 0);
    b.linear_velocity[0] = 1.0f;
    CHECK(sg_physics_set_bodies(p, &b, 1));
    steps(p, 60);
    body s = get(p, 0);
    float t = 1.0f, ey = 100 - 0.5f * 9.81f * t * t;
    float err = fabsf(BY(s) - ey), errx = fabsf(BX(s) - 1.0f), errv = fabsf(s.f[BO_VEL + 1] + 9.81f * t);
    result(solver ? "freefall_jacobi" : "freefall", err < 0.05f && errx < 1e-3f && errv < 1e-3f,
           "y=%.4f expected=%.4f err=%.4f x=%.4f vy=%.4f", BY(s), ey, err, BX(s), s.f[BO_VEL + 1]);
    sg_physics_destroy(p);
}

static void test_sphere_rest(void)
{
    sg_physics* p = world(64, 0, 0);
    sg_physics_body_desc b[2] = { ground_box(), dyn(SG_PHYSICS_SPHERE, 0, 1.5f, 0, 0.5f, 0, 0) };
    CHECK(sg_physics_set_bodies(p, b, 2));
    steps(p, 180);
    body s1 = get(p, 1);
    steps(p, 120);
    body s2 = get(p, 1);
    float drift = fabsf(BY(s2) - BY(s1)) + fabsf(BX(s2) - BX(s1)) + fabsf(BZ(s2) - BZ(s1));
    int asleep = s2.f[BO_SLEEP] >= 30.0f;
    float v = vlen(&s2.f[BO_VEL]);
    result("sphere_rest", fabsf(BY(s2) - 0.5f) < 0.02f && drift < 1e-3f && asleep && v < 1e-4f,
           "y=%.4f drift=%.6f asleep=%d sleepCounter=%.0f |v|=%.6f", BY(s2), drift, asleep, s2.f[BO_SLEEP], v);
    sg_physics_destroy(p);
}

static void test_stack(uint32_t solver, int n, int seconds)
{
    sg_physics* p = world(64, 0, solver);
    sg_physics_body_desc b[64];
    b[0] = ground_box();
    for (int i = 0; i < n; i++) b[1 + i] = dyn(SG_PHYSICS_BOX, 0, 0.5f + i * 1.0f, 0, 0.5f, 0.5f, 0.5f);
    CHECK(sg_physics_set_bodies(p, b, 1 + n));
    steps(p, 60 * seconds);
    float maxd = 0, minTopY = 1e9f;
    for (int i = 0; i < n; i++) {
        body s = get(p, 1 + i);
        float dx = BX(s), dz = BZ(s), dy = BY(s) - (0.5f + i);
        float d = sqrtf(dx * dx + dz * dz + dy * dy);
        if (d > maxd) maxd = d;
        if (i == n - 1) minTopY = BY(s);
    }
    char name[64];
    snprintf(name, sizeof name, "stack%d%s", n, solver ? "_jacobi" : "");
    result(name, maxd < 0.1f, "max displacement=%.4f top y=%.3f (expected %.3f)", maxd, minTopY, 0.5f + (n - 1));
    sg_physics_destroy(p);
}

static void test_pyramid(uint32_t solver, int rows)
{
    int nb = rows * (rows + 1) / 2;
    sg_physics* p = world((uint32_t)nb + 8, 0, solver);
    sg_physics_body_desc* b = calloc((size_t)nb + 1, sizeof *b);
    float* home = calloc((size_t)nb * 3, sizeof(float));
    b[0] = ground_box();
    int k = 0;
    for (int r = 0; r < rows; r++) {
        int cnt = rows - r;
        for (int i = 0; i < cnt; i++, k++) {
            float x = (i - (cnt - 1) * 0.5f) * (getenv("PHYS_GAP") ? 1.0f + (float)atof(getenv("PHYS_GAP")) : 1.02f);
            float y = 0.5f + r * 1.0f;
            b[1 + k] = dyn(SG_PHYSICS_BOX, x, y, 0, 0.5f, 0.5f, 0.5f);
            home[k * 3] = x; home[k * 3 + 1] = y; home[k * 3 + 2] = 0;
        }
    }
    CHECK(sg_physics_set_bodies(p, b, 1 + nb));
    float* all = malloc((size_t)nb * SGP_BODY_FLOATS * 4);
    if (getenv("PHYS_BRUTE")) {
        steps(p, 1);
        uint32_t nbod = (uint32_t)nb + 1, np = counter(p, SGC_PAIRS);
        float* ab = malloc((size_t)nbod * 24);
        CHECK(sg_immediate_download(g_ctx, sgp_debug_buffer(p, SGP_B_AABBS), 0, ab, (VkDeviceSize)nbod * 24));
        uint32_t* pr = malloc((size_t)np * 8 + 8);
        CHECK(sg_immediate_download(g_ctx, sgp_debug_buffer(p, SGP_B_PAIRS), 0, pr, (VkDeviceSize)np * 8));
        sg_buffer* gsb = sgp_debug_buffer(p, SGP_B_GRID_START);
        uint32_t gcap = 1; while (gcap * 2 <= (uint32_t)(gsb->size / 4) - 1) gcap *= 2;
        uint32_t* gs = malloc(gsb->size);
        CHECK(sg_immediate_download(g_ctx, gsb, 0, gs, gsb->size));
        sg_buffer* geb = sgp_debug_buffer(p, SGP_B_GRID_ENTRIES);
        uint32_t* ge = malloc(geb->size);
        CHECK(sg_immediate_download(g_ctx, geb, 0, ge, geb->size));
        int missing = 0;
        for (uint32_t i = 1; i < nbod; i++) for (uint32_t j = i + 1; j < nbod; j++) {
            float* A = &ab[i * 6]; float* B = &ab[j * 6];
            if (A[0] > B[3] || B[0] > A[3] || A[1] > B[4] || B[1] > A[4] || A[2] > B[5] || B[2] > A[5]) continue;
            int found = 0;
            for (uint32_t k = 0; k < np; k++) if ((pr[k * 2] & 0x7fffffff) == i && pr[k * 2 + 1] == j) found = 1;
            if (!found) {
                if (missing < 6) {
                    int hx = (int)floorf(fmaxf(A[0], B[0])), hy = (int)floorf(fmaxf(A[1], B[1])), hz = (int)floorf(fmaxf(A[2], B[2]));
                    uint32_t h = (((uint32_t)hx * 73856093u) ^ ((uint32_t)hy * 19349663u) ^ ((uint32_t)hz * 83492791u)) & (gcap - 1);
                    printf("  missing %u-%u home=(%d %d %d) bucket %u [%u,%u):", i, j, hx, hy, hz, h, gs[h], gs[h + 1]);
                    for (uint32_t s = gs[h]; s < gs[h + 1] && s < gs[h] + 16; s++) printf(" %u", ge[s]);
                    printf("  aabbJ=(%.3f %.3f %.3f)-(%.3f %.3f %.3f)\n", B[0], B[1], B[2], B[3], B[4], B[5]);
                }
                missing++;
            }
        }
        printf("  brute force: %d missing pairs of %u\n", missing, np);
        free(ab); free(pr); free(gs); free(ge);
    }
    if (getenv("PHYS_PAIRGAPS")) {
        /* pairs that disappear for exactly one step while both bodies barely move = broadphase drops */
        enum { STEPS = 90 };
        static uint8_t seen[STEPS][256][256];
        memset(seen, 0, sizeof seen);
        sg_physics_buffers bb; sg_physics_get_buffers(p, &bb);
        uint32_t* pr = malloc((size_t)bb.max_pairs * 8);
        for (int s = 0; s < STEPS; s++) {
            steps(p, 1);
            uint32_t np = counter(p, SGC_PAIRS);
            CHECK(sg_immediate_download(g_ctx, bb.pairs, 0, pr, (VkDeviceSize)np * 8));
            { sg_buffer* gc = sgp_debug_buffer(p, SGP_B_GRID_COUNT); uint32_t* g = malloc(gc->size); CHECK(sg_immediate_download(g_ctx, gc, 0, g, gc->size)); uint32_t nz = 0; for (uint32_t k = 0; k < gc->size / 4; k++) if (g[k]) nz++; if (nz) printf("  step %d: %u grid counts not zero\n", s, nz); free(g); }
            for (uint32_t i = 0; i < np; i++) { uint32_t a = pr[i * 2] & 0x7fffffff, b2 = pr[i * 2 + 1]; if (a < 256 && b2 < 256) { seen[s][a][b2] = 1; seen[s][b2][a] = 1; } }
        }
        int gaps = 0;
        for (int s = 1; s + 1 < STEPS; s++) for (int a = 0; a < 256; a++) for (int b2 = a + 1; b2 < 256; b2++)
            if (seen[s - 1][a][b2] && !seen[s][a][b2] && seen[s + 1][a][b2]) { if (gaps < 10) printf("  gap: pair %d-%d missing at step %d\n", a, b2, s); gaps++; }
        printf("  one-step pair gaps: %d\n", gaps);
        free(pr);
    }
    if (getenv("PHYS_TRACE") && solver) {
        int tb = atoi(getenv("PHYS_TRACE"));
        for (int s = 0; s < 40; s++) { steps(p, 1); body q = get(p, 1 + tb); printf("  step %d box %d pos=(%.3f %.3f %.3f) v=(%.3f %.3f %.3f) w=(%.2f %.2f %.2f)\n", s, tb, BX(q), BY(q), BZ(q), q.f[BO_VEL], q.f[BO_VEL+1], q.f[BO_VEL+2], q.f[BO_ANGVEL], q.f[BO_ANGVEL+1], q.f[BO_ANGVEL+2]);
            if (s >= (getenv("PHYS_DUMP0") ? atoi(getenv("PHYS_DUMP0")) : 25) && s <= (getenv("PHYS_DUMP0") ? atoi(getenv("PHYS_DUMP0")) + 4 : 29)) {
                uint32_t np = counter(p, SGC_PAIRS); sg_physics_buffers bb; sg_physics_get_buffers(p, &bb);
                uint32_t* pr = malloc((size_t)np * 8 + 8); float* man = malloc((size_t)np * MANIFOLD_STRIDE * 4 + 4); float* con = malloc((size_t)np * CON_STRIDE * 4 + 4);
                CHECK(sg_immediate_download(g_ctx, bb.pairs, 0, pr, (VkDeviceSize)np * 8));
                CHECK(sg_immediate_download(g_ctx, bb.manifolds, 0, man, (VkDeviceSize)np * MANIFOLD_STRIDE * 4));
                CHECK(sg_immediate_download(g_ctx, bb.constraints, 0, con, (VkDeviceSize)np * CON_STRIDE * 4));
                for (uint32_t i = 0; i < np; i++) {
                    if (pr[i * 2] != (uint32_t)(1 + tb) && pr[i * 2 + 1] != (uint32_t)(1 + tb)) continue;
                    float* m = &man[i * MANIFOLD_STRIDE]; float* c = &con[i * CON_STRIDE];
                    printf("    pair %u-%u n=(%.3f %.3f %.3f) cnt=%.0f col=%.0f", pr[i * 2], pr[i * 2 + 1], m[0], m[1], m[2], m[3], c[CON_COLOR]);
                    for (int k = 0; k < (int)m[3]; k++) { uint32_t fid; memcpy(&fid, &m[4 + k * 5 + 4], 4); printf(" [sep=%.4f fid=%x imp=%.2f]", m[4 + k * 5 + 3], fid, c[41 + k * 12 + 9]); }
                    printf(" fric=(%.2f %.2f)\n", c[35], c[36]);
                }
                free(pr); free(man); free(con);
            }
        }
    }
    for (int sec = 0; sec < 10; sec++) {
        steps(p, 60);
        if (!getenv("PHYS_DEBUG")) continue;
        CHECK(sg_physics_read_bodies(p, 1, nb, all));
        float md = 0; int worst = 0;
        for (int i = 0; i < nb; i++) {
            float* f = &all[i * SGP_BODY_FLOATS];
            float d = sqrtf((f[0] - home[i * 3]) * (f[0] - home[i * 3]) + (f[1] - home[i * 3 + 1]) * (f[1] - home[i * 3 + 1]) + f[2] * f[2]);
            if (d > md) { md = d; worst = i; }
        }
        sg_physics_stats s0; sg_physics_get_stats(p, &s0);
        {
            uint32_t np = counter(p, SGC_PAIRS); sg_physics_buffers bb; sg_physics_get_buffers(p, &bb);
            float* man = malloc((size_t)np * MANIFOLD_STRIDE * 4 + 4); float* con = malloc((size_t)np * CON_STRIDE * 4 + 4);
            if (np) { CHECK(sg_immediate_download(g_ctx, bb.manifolds, 0, man, (VkDeviceSize)np * MANIFOLD_STRIDE * 4)); CHECK(sg_immediate_download(g_ctx, bb.constraints, 0, con, (VkDeviceSize)np * CON_STRIDE * 4)); }
            int act = 0, unc = 0, hist[17] = { 0 };
            for (uint32_t i = 0; i < np; i++) if (man[i * MANIFOLD_STRIDE + 3] >= 1) { act++; float c = con[i * CON_STRIDE + CON_COLOR]; if (c < 0) unc++; else if (c < 16) hist[(int)c]++; else hist[16]++; }
            printf("  active=%d uncoloured=%d colours:", act, unc);
            for (int k = 0; k < 17; k++) printf(" %d", hist[k]);
            printf("\n");
            free(man); free(con);
        }
        printf("  t=%ds maxd=%.4f (box %d) awake=%u contacts=%u pairs=%u overflow=%x\n", sec + 1, md, worst, s0.bodies_awake, s0.contacts, s0.pairs, s0.overflow);
    }
    CHECK(sg_physics_read_bodies(p, 1, nb, all));
    float maxd = 0;
    for (int i = 0; i < nb; i++) {
        float* f = &all[i * SGP_BODY_FLOATS];
        float d = sqrtf((f[0] - home[i * 3]) * (f[0] - home[i * 3]) + (f[1] - home[i * 3 + 1]) * (f[1] - home[i * 3 + 1]) + f[2] * f[2]);
        if (d > maxd) maxd = d;
    }
    sg_physics_stats st;
    sg_physics_get_stats(p, &st);
    char name[64];
    snprintf(name, sizeof name, "pyramid%d%s", rows, solver ? "_jacobi" : "");
    result(name, (solver ? maxd < 0.25f : maxd < 0.05f) && !st.overflow, "boxes=%d max displacement after 10 s=%.4f awake=%u contacts=%u overflow=%x", nb, maxd, st.bodies_awake, st.contacts, st.overflow);
    free(all); free(home); free(b);
    sg_physics_destroy(p);
}

static void test_restitution(void)
{
    sg_physics* p = world(64, 0, 0);
    sg_physics_body_desc b[2] = { ground_box(), dyn(SG_PHYSICS_SPHERE, 0, 2.25f, 0, 0.25f, 0, 0) };
    b[1].restitution = 0.8f;
    CHECK(sg_physics_set_bodies(p, b, 2));
    /* fall 2 m, bounce: track the apex after the first contact */
    float apex = 0;
    int bounced = 0;
    for (int i = 0; i < 240; i++) {
        steps(p, 1);
        body s = get(p, 1);
        float h = BY(s) - 0.25f;
        if (!bounced && s.f[BO_VEL + 1] > 0.1f) bounced = 1;
        if (bounced && h > apex) apex = h;
        if (bounced && s.f[BO_VEL + 1] < -0.1f) break;
    }
    float expected = 0.8f * 0.8f * 2.0f;
    result("restitution", bounced && fabsf(apex - expected) < 0.15f * expected, "bounce apex=%.3f m expected e^2*h=%.3f m", apex, expected);
    sg_physics_destroy(p);
}

/* contact events (sg_physics_set_contact_events): a ball dropped 2 m onto the ground starts touching exactly once, with
   the impact speed (~sqrt(2 g h)), an up normal, a contact point on the ground and an impulse ~ m v; it falls asleep
   and keeps touching (no stop / start while asleep, still in its contact list); a bouncing ball starts and stops; a
   destroyed ball stops */
typedef struct ev_state { uint32_t w[1 << 15]; } ev_state;
static ev_state g_ev;
static int ev_pairs(const uint32_t* w, uint32_t lo, uint32_t hi, int stops, float* speed, float* nrm, float* pt, float* imp)
{
    int n = 0;
    if (!stops) {
        uint32_t c = w[EVH_CONTACTS] < w[EVH_CONTACT_CAP] ? w[EVH_CONTACTS] : w[EVH_CONTACT_CAP];
        for (uint32_t i = 0; i < c; i++) {
            const uint32_t* r = w + w[EVH_O_CONTACTS] + i * SGP_EV_CONTACT_WORDS;
            if (r[0] != lo || r[1] != hi || !(r[12] & SGP_EV_STARTED)) continue;
            n++;
            if (speed) memcpy(speed, &r[10], 4);
            if (imp) memcpy(imp, &r[11], 4);
            if (pt) memcpy(pt, &r[4], 12);
            if (nrm) memcpy(nrm, &r[7], 12);
        }
    } else {
        uint32_t c = w[EVH_STOPS] < w[EVH_STOP_CAP] ? w[EVH_STOPS] : w[EVH_STOP_CAP];
        for (uint32_t i = 0; i < c; i++) {
            const uint32_t* r = w + w[EVH_O_STOPS] + i * SGP_EV_STOP_WORDS;
            if (r[0] == lo && r[1] == hi) n++;
        }
    }
    return n;
}
static int ev_listed(const uint32_t* w, uint32_t body, uint32_t other)
{
    uint32_t k = w[w[EVH_O_HEADS] + body];
    for (int g = 0; k != SGP_NONE && g < 64; g++) {
        const uint32_t* r = w + w[EVH_O_CONTACTS] + k * SGP_EV_CONTACT_WORDS;
        if (r[0] == other || r[1] == other) return 1;
        k = r[r[0] == body ? 13 : 14];
    }
    return 0;
}
static void test_contact_events(uint32_t solver)
{
    sg_physics* p = world(64, 0, solver);
    sg_physics_body_desc b[3] = { ground_box(), dyn(SG_PHYSICS_SPHERE, 0, 2.25f, 0, 0.25f, 0, 0), dyn(SG_PHYSICS_SPHERE, 5, 1.25f, 0, 0.25f, 0, 0) };
    b[1].restitution = 0.0f;
    b[2].restitution = 0.7f;
    CHECK(sg_physics_set_bodies(p, b, 3));
    CHECK(sg_physics_set_contact_events(p, 256));
    int starts = 0, stops = 0, bstarts = 0, bstops = 0, early = 0;
    float speed = 0, nrm[3] = { 0 }, pt[3] = { 0 }, imp = 0;
    uint32_t words = 0;
    for (int i = 0; i < 300; i++) {
        steps(p, 1);
        CHECK(sg_physics_read_contact_events(p, g_ev.w, sizeof g_ev.w / 4, &words));
        int s = ev_pairs(g_ev.w, 0, 1, 0, &speed, nrm, pt, &imp);
        if (s && i < 30) early++;
        starts += s;
        stops += ev_pairs(g_ev.w, 0, 1, 1, NULL, NULL, NULL, NULL);
        bstarts += ev_pairs(g_ev.w, 0, 2, 0, NULL, NULL, NULL, NULL);
        bstops += ev_pairs(g_ev.w, 0, 2, 1, NULL, NULL, NULL, NULL);
    }
    body ball = get(p, 1);
    const sg_physics_desc* d = sg_physics_get_desc(p);
    bool asleep = ball.f[BO_SLEEP] >= (float)d->sleep_steps;
    int listed = ev_listed(g_ev.w, 1, 0) && ev_listed(g_ev.w, 0, 1);
    float mass = 1000.0f * 4.18879f * 0.25f * 0.25f * 0.25f, v = sqrtf(2.0f * 9.81f * 2.0f);
    /* destroy the ball: the next step reports the stop */
    push_cmd(p, SGP_CMD_DESTROY, 1, NULL, NULL);
    steps(p, 1);
    CHECK(sg_physics_read_contact_events(p, g_ev.w, sizeof g_ev.w / 4, &words));
    int dstop = ev_pairs(g_ev.w, 0, 1, 1, NULL, NULL, NULL, NULL);
    uint32_t overflow = g_ev.w[EVH_OVERFLOW];
    bool ok = starts == 1 && stops == 0 && !early && fabsf(speed - v) < 0.12f * v && nrm[1] > 0.95f && fabsf(pt[1]) < 0.05f &&
              fabsf(pt[0]) < 0.05f && imp > 0.75f * mass * v && imp < 1.35f * mass * v && asleep && listed && bstarts >= 2 && bstops >= 1 &&
              (bstarts - bstops == 0 || bstarts - bstops == 1) && dstop == 1 && overflow == 0;
    result(solver ? "contact_events_jacobi" : "contact_events", ok,
           "starts=%d stops=%d speed=%.2f m/s (expected %.2f) normal=(%.2f %.2f %.2f) point=(%.2f %.2f %.2f) impulse=%.1f N s (m v = %.1f) "
           "asleep=%d listed=%d bouncer starts=%d stops=%d destroyed->stop=%d overflow=%u",
           starts, stops, speed, v, nrm[0], nrm[1], nrm[2], pt[0], pt[1], pt[2], imp, mass * v, asleep, listed, bstarts, bstops, dstop, overflow);
    sg_physics_destroy(p);
}

/* commands: SET_TRANSFORM / SET_KINEMATIC take the GameObject's transform (the body = entity * entity offset, like
   export), and replacing sets on one body in one step are last-in-queue-wins, deterministically (filter race) */
static void test_command_semantics(void)
{
    sg_physics* p = world(64, 0, 0);
    sg_physics_body_desc b[2] = { dyn(SG_PHYSICS_BOX, 0, 5, 0, 0.5f, 0.25f, 0.5f), dyn(SG_PHYSICS_SPHERE, 10, 5, 0, 0.25f, 0, 0) };
    b[0].type = SG_PHYSICS_KINEMATIC;
    b[0].entity_offset[0] = 1.0f; b[0].entity_offset[1] = 0.5f;           /* shape centre 1 m along x, 0.5 up from the entity */
    quat_axis(0, 0, 1, 0.3f, b[0].entity_rotation);                       /* and tilted */
    b[0].gravity_scale = b[1].gravity_scale = 0;
    CHECK(sg_physics_set_bodies(p, b, 2));
    /* entity to (3, 2, 1) turned 90 degrees about Y */
    float q[4], pos[4] = { 3, 2, 1, 0 }, off[3] = { 1.0f, 0.5f, 0 }, want[3], wq[4];
    quat_axis(0, 1, 0, 1.5707963f, q);
    push_cmd(p, SGP_CMD_SET_TRANSFORM, 0, pos, q);
    steps(p, 1);
    body s = get(p, 0);
    rot(q, off, want);
    for (int i = 0; i < 3; i++) want[i] += pos[i];
    float qo[4];
    quat_axis(0, 0, 1, 0.3f, qo);
    wq[0] = q[3] * qo[0] + qo[3] * q[0] + (q[1] * qo[2] - q[2] * qo[1]);
    wq[1] = q[3] * qo[1] + qo[3] * q[1] + (q[2] * qo[0] - q[0] * qo[2]);
    wq[2] = q[3] * qo[2] + qo[3] * q[2] + (q[0] * qo[1] - q[1] * qo[0]);
    wq[3] = q[3] * qo[3] - (q[0] * qo[0] + q[1] * qo[1] + q[2] * qo[2]);
    float dp = 0, dq = fabsf(fabsf(wq[0] * s.f[BO_ROT] + wq[1] * s.f[BO_ROT + 1] + wq[2] * s.f[BO_ROT + 2] + wq[3] * s.f[BO_ROT + 3]) - 1.0f);
    for (int i = 0; i < 3; i++) dp += fabsf(s.f[BO_POS + i] - want[i]);
    /* kinematic target, as an entity transform: reached at the end of the step */
    float pos2[4] = { -2, 3, 0, 0 };
    push_cmd(p, SGP_CMD_SET_KINEMATIC, 0, pos2, q);
    steps(p, 1);
    s = get(p, 0);
    float dk = 0;
    for (int i = 0; i < 3; i++) dk += fabsf(s.f[BO_POS + i] - (want[i] - pos[i] + pos2[i]));
    /* two filters for one body in one step, 16 times in both orders: the later command always wins */
    int wins = 0;
    for (int i = 0; i < 16; i++) {
        uint32_t f1 = 0x00010002u + (uint32_t)i, f2 = 0x00040008u + (uint32_t)i;
        cmd_rec c[2];
        memset(c, 0, sizeof c);
        c[0].head[0] = c[1].head[0] = SGP_CMD_SET_FILTER;
        c[0].head[1] = c[1].head[1] = 1;
        uint32_t first = (i & 1) ? f2 : f1, last = (i & 1) ? f1 : f2;
        memcpy(&c[0].a[0], &first, 4);
        memcpy(&c[1].a[0], &last, 4);
        CHECK(sg_physics_push_commands(p, c, 2));
        steps(p, 1);
        body t = get(p, 1);
        uint32_t got;
        memcpy(&got, &t.f[BO_FILTER], 4);
        wins += got == last;
    }
    result("command_semantics", dp < 1e-3f && dq < 1e-4f && dk < 1e-3f && wins == 16,
           "SetTransform(entity): body off by %.5f m, rotation by %.6f; kinematic target off by %.5f m; later filter won %d/16",
           dp, dq, dk, wins);
    sg_physics_destroy(p);
}

static float slope_slide(float degrees, float mu)
{
    sg_physics* p = world(64, 0, 0);
    sg_physics_body_desc b[2];
    sg_physics_body_desc_defaults(&b[0]);
    b[0].type = SG_PHYSICS_STATIC;
    b[0].shape = SG_PHYSICS_BOX;
    b[0].dims[0] = 10; b[0].dims[1] = 0.5f; b[0].dims[2] = 2;
    quat_axis(0, 0, 1, degrees * 3.14159265f / 180.0f, b[0].rotation);
    b[0].friction = mu;
    float local[3] = { 0, 0.5f + 0.25f + 0.002f, 0 }, wpos[3];
    rot(b[0].rotation, local, wpos);
    b[1] = dyn(SG_PHYSICS_BOX, wpos[0], wpos[1], wpos[2], 0.25f, 0.25f, 0.25f);
    memcpy(b[1].rotation, b[0].rotation, 16);
    b[1].friction = mu;
    CHECK(sg_physics_set_bodies(p, b, 2));
    steps(p, 120);
    body s = get(p, 1);
    float d[3] = { BX(s) - wpos[0], BY(s) - wpos[1], BZ(s) - wpos[2] };
    sg_physics_destroy(p);
    return vlen(d);
}

static void test_friction(void)
{
    float mu = 0.5f;   /* atan(0.5) = 26.6 deg */
    float stick = slope_slide(20.0f, mu), slide = slope_slide(33.0f, mu);
    result("friction_slope", stick < 0.05f && slide > 1.0f, "mu=%.2f critical=%.1f deg: at 20 deg moved %.4f m, at 33 deg moved %.3f m (2 s)",
           mu, atanf(mu) * 180.0f / 3.14159265f, stick, slide);
}

static void test_joint_chain(void)
{
    const int n = 10;
    sg_physics* p = world(64, 64, 0);
    sg_physics_body_desc b[16];
    sg_physics_joint_desc j[16];
    sg_physics_body_desc_defaults(&b[0]);
    b[0].type = SG_PHYSICS_STATIC;
    b[0].shape = SG_PHYSICS_SPHERE;
    b[0].dims[0] = 0.1f;
    b[0].position[1] = 10;
    b[0].group = 7;
    for (int i = 1; i <= n; i++) {
        b[i] = dyn(SG_PHYSICS_CAPSULE, 0.4f * i, 10, 0, 0.08f, 0.12f, 0);
        quat_axis(0, 0, 1, 3.14159265f / 2, b[i].rotation);   /* capsule axis along X */
        b[i].group = 7;
        memset(&j[i - 1], 0, sizeof j[0]);
        j[i - 1].body_a = i - 1;
        j[i - 1].body_b = i;
        j[i - 1].anchor[0] = 0.4f * i - 0.2f;
        j[i - 1].anchor[1] = 10;
        j[i - 1].frame[3] = 1;
    }
    j[0].anchor[0] = 0;   /* first joint at the static anchor */
    CHECK(sg_physics_set_bodies(p, b, n + 1));
    CHECK(sg_physics_set_joints(p, j, n));
    steps(p, 300);
    /* every joint's anchors must coincide */
    float joints[16 * JOINT_FLOATS];
    sg_physics_buffers bufs;
    sg_physics_get_buffers(p, &bufs);
    CHECK(sg_immediate_download(g_ctx, bufs.joints, 0, joints, (VkDeviceSize)n * JOINT_FLOATS * 4));
    float maxgap = 0;
    for (int i = 0; i < n; i++) {
        float* jj = &joints[i * JOINT_FLOATS];
        uint32_t a, bb;
        memcpy(&a, &jj[JO_BODYA], 4);
        memcpy(&bb, &jj[JO_BODYB], 4);
        body A = get(p, a), B = get(p, bb);
        float pa[3], pb[3];
        rot(&A.f[BO_ROT], &jj[JO_LOCALA], pa);
        rot(&B.f[BO_ROT], &jj[JO_LOCALB], pb);
        float g[3] = { BX(A) + pa[0] - BX(B) - pb[0], BY(A) + pa[1] - BY(B) - pb[1], BZ(A) + pa[2] - BZ(B) - pb[2] };
        if (vlen(g) > maxgap) maxgap = vlen(g);
    }
    body last = get(p, n);
    float len = 0.4f * n;
    sg_physics_stats st;
    sg_physics_get_stats(p, &st);
    result("joint_chain", maxgap < 0.03f && BY(last) < 10 - 0.5f * len && st.joints == (uint32_t)n, "joints=%u max anchor gap=%.4f m, end y=%.2f (swinging; must hang below %.2f)",
           st.joints, maxgap, BY(last), 10 - 0.5f * len);
    sg_physics_destroy(p);
}

/* n capsules (r 0.08, half height 0.2) lying across a 45 degree slope (mu 0.3), chained by limited spherical joints:
   distance slid in 1 s; a jointed chain must slide like a single body (a = g (sin - mu cos) = 4.85 m/s^2) */
static float chain_slide(int n, float* gap_out)
{
    sg_physics* p = world(64, 64, 0);
    sg_physics_body_desc b[9];
    sg_physics_body_desc_defaults(&b[0]);
    b[0].type = SG_PHYSICS_STATIC;
    b[0].shape = SG_PHYSICS_BOX;
    b[0].dims[0] = 20; b[0].dims[1] = 0.5f; b[0].dims[2] = 4;
    float slope[4];
    quat_axis(0, 0, 1, 45.0f * 3.14159265f / 180.0f, slope);
    memcpy(b[0].rotation, slope, 16);
    b[0].friction = 0.3f;
    float across[4], q[4];
    quat_axis(1, 0, 0, 3.14159265f / 2, across);   /* capsule Y → slope Z (across) */
    /* q = slope * across */
    q[0] = slope[3] * across[0] + across[3] * slope[0] + (slope[1] * across[2] - slope[2] * across[1]);
    q[1] = slope[3] * across[1] + across[3] * slope[1] + (slope[2] * across[0] - slope[0] * across[2]);
    q[2] = slope[3] * across[2] + across[3] * slope[2] + (slope[0] * across[1] - slope[1] * across[0]);
    q[3] = slope[3] * across[3] - (slope[0] * across[0] + slope[1] * across[1] + slope[2] * across[2]);
    float r = 0.08f, hh = 0.2f, step = 2 * (hh + r) + 0.02f;
    for (int i = 0; i < n; i++) {
        float local[3] = { 4.0f, 0.5f + r + 0.002f, (i - 0.5f * (n - 1)) * step }, w[3];
        rot(slope, local, w);
        b[1 + i] = dyn(SG_PHYSICS_CAPSULE, w[0], w[1], w[2], r, hh, 0);
        memcpy(b[1 + i].rotation, q, 16);
        b[1 + i].friction = 0.3f;
        b[1 + i].group = 7;
    }
    CHECK(sg_physics_set_bodies(p, b, 1 + n));
    sg_physics_joint_desc j[8];
    memset(j, 0, sizeof j);
    for (int i = 0; i + 1 < n; i++) {
        float local[3] = { 4.0f, 0.5f + r + 0.002f, (i + 0.5f - 0.5f * (n - 1)) * step };
        j[i].body_a = 1 + i;
        j[i].body_b = 2 + i;
        rot(slope, local, j[i].anchor);
        memcpy(j[i].frame, q, 16);
        j[i].swing = 0.7f;
        j[i].twist_enable = 1;
        j[i].twist_min = -0.4f;
        j[i].twist_max = 0.4f;
    }
    if (n > 1) CHECK(sg_physics_set_joints(p, j, (uint32_t)(n - 1)));
    body s0 = get(p, 1);
    steps(p, 60);
    body s1 = get(p, 1);
    float d[3] = { BX(s1) - BX(s0), BY(s1) - BY(s0), BZ(s1) - BZ(s0) };
    *gap_out = 0;
    sg_physics_destroy(p);
    return vlen(d);
}

static void test_chain_slope(void)
{
    float g1, g2, g4;
    float d1 = chain_slide(1, &g1), d2 = chain_slide(2, &g2), d4 = chain_slide(4, &g4);
    /* expected 0.5 * 4.85 * 1^2 = 2.4 m (a lying capsule may also roll: more) */
    result("chain_slope", d1 > 1.8f && d2 > 0.8f * d1 && d4 > 0.8f * d1, "slid in 1 s on 45 deg, mu 0.3: 1 capsule %.2f m, 2 jointed %.2f m, 4 jointed %.2f m (free slide 2.4 m)", d1, d2, d4);
}

static void test_ragdoll(void)
{
    /* torso + head + 2 arms + 2 legs (capsules), cone + twist limits, dropped on the ground */
    sg_physics* p = world(64, 64, 0);
    sg_physics_body_desc b[8];
    b[0] = ground_box();
    float y0 = 3;
    b[1] = dyn(SG_PHYSICS_CAPSULE, 0, y0, 0, 0.15f, 0.25f, 0);              /* torso */
    b[2] = dyn(SG_PHYSICS_SPHERE, 0, y0 + 0.62f, 0, 0.15f, 0, 0);           /* head */
    b[3] = dyn(SG_PHYSICS_CAPSULE, -0.45f, y0 + 0.3f, 0, 0.06f, 0.18f, 0);  /* arms (horizontal) */
    b[4] = dyn(SG_PHYSICS_CAPSULE, 0.45f, y0 + 0.3f, 0, 0.06f, 0.18f, 0);
    quat_axis(0, 0, 1, 3.14159265f / 2, b[3].rotation);
    quat_axis(0, 0, 1, 3.14159265f / 2, b[4].rotation);
    b[5] = dyn(SG_PHYSICS_CAPSULE, -0.12f, y0 - 0.75f, 0, 0.08f, 0.25f, 0); /* legs */
    b[6] = dyn(SG_PHYSICS_CAPSULE, 0.12f, y0 - 0.75f, 0, 0.08f, 0.25f, 0);
    for (int i = 1; i <= 6; i++) b[i].group = 3;
    b[1].angular_velocity[2] = 2;
    sg_physics_joint_desc j[5];
    memset(j, 0, sizeof j);
    float anchors[5][3] = { { 0, y0 + 0.45f, 0 }, { -0.25f, y0 + 0.3f, 0 }, { 0.25f, y0 + 0.3f, 0 }, { -0.12f, y0 - 0.42f, 0 }, { 0.12f, y0 - 0.42f, 0 } };
    for (int i = 0; i < 5; i++) {
        j[i].body_a = 1;
        j[i].body_b = 2 + i;
        memcpy(j[i].anchor, anchors[i], 12);
        quat_axis(0, 0, 1, i == 1 ? 3.14159265f : i == 2 ? 0.0f : -3.14159265f / 2, j[i].frame);
        j[i].swing = 0.8f;
        j[i].twist_enable = 1;
        j[i].twist_min = -0.5f;
        j[i].twist_max = 0.5f;
    }
    CHECK(sg_physics_set_bodies(p, b, 7));
    CHECK(sg_physics_set_joints(p, j, 5));
    steps(p, 300);
    float joints[5 * JOINT_FLOATS];
    sg_physics_buffers bufs;
    sg_physics_get_buffers(p, &bufs);
    CHECK(sg_immediate_download(g_ctx, bufs.joints, 0, joints, sizeof joints));
    float maxgap = 0, miny = 1e9f;
    for (int i = 0; i < 5; i++) {
        float* jj = &joints[i * JOINT_FLOATS];
        body A = get(p, 1), B = get(p, 2 + i);
        float pa[3], pb[3];
        rot(&A.f[BO_ROT], &jj[JO_LOCALA], pa);
        rot(&B.f[BO_ROT], &jj[JO_LOCALB], pb);
        float g[3] = { BX(A) + pa[0] - BX(B) - pb[0], BY(A) + pa[1] - BY(B) - pb[1], BZ(A) + pa[2] - BZ(B) - pb[2] };
        if (vlen(g) > maxgap) maxgap = vlen(g);
    }
    for (int i = 1; i <= 6; i++) { body s = get(p, i); if (BY(s) < miny) miny = BY(s); }
    result("ragdoll", maxgap < 0.03f && miny > 0.0f, "max anchor gap=%.4f m, lowest body centre y=%.3f (above ground)", maxgap, miny);
    sg_physics_destroy(p);
}

static void test_commands(void)
{
    sg_physics* p = world(2048, 0, 0);
    sg_physics_body_desc g = ground_box();
    CHECK(sg_physics_set_bodies(p, &g, 1));
    glsl_prog prog = glsl(
        "void main() {\n"
        "  uint i = gl_GlobalInvocationID.x; if (i >= pc.y) return;\n"
        "  if (pc.x == 0u) {\n"
        "    vec3 pos = vec3(float(i % 32u) - 16.0, 0.3 + 0.7 * float(i / 32u), float(i % 7u) * 0.1);\n"
        "    sgSpawnSphere(pos, 0.3, vec3(0.0), 1000u + i);\n"
        "  } else if (pc.x == 1u) {\n"
        "    if (!sgBodyAlive(i) || sgBodyUser(i) < 1000u || sgBodyUser(i) >= 2000u) return;\n"
        "    uint u = sgBodyUser(i) - 1000u;\n"
        "    if (u % 2u == 0u) sgApplyImpulse(i, vec3(0.0, 5.0 * sgBodyMass(i), 0.0)); else sgDestroyBody(i);\n"
        "  } else {\n"
        "    if (sgBodyAlive(i)) atomicAdd(outw[0], 1u);\n"
        "    if (sgBodyAlive(i) && sgBodyUser(i) >= 1000u && sgBodyUser(i) < 2000u) { atomicAdd(outw[1], 1u); if (sgBodyVelocity(i).y > 4.0) atomicAdd(outw[2], 1u); }\n"
        "  }\n"
        "}\n", 4);
    glsl_run(p, &prog, 1000, 0, 1);   /* spawn 1000, step */
    uint32_t alive1 = counter(p, SGC_ALIVE), hwm1 = counter(p, SGC_HWM);
    /* results of the spawn commands */
    uint32_t res[1000 * 4];
    CHECK(sg_physics_read_command_results(p, 0, 1000, res));
    int ok_ids = 1;
    for (int i = 0; i < 1000; i++) if (res[i * 4] == SGP_NONE || res[i * 4] >= 1001) ok_ids = 0;
    glsl_run(p, &prog, 2048, 1, 1);   /* impulse even, destroy odd */
    glsl_run(p, &prog, 2048, 2, 0);   /* count */
    uint32_t out[4];
    CHECK(sg_immediate_download(g_ctx, &prog.out, 0, out, 16));
    uint32_t alive2 = counter(p, SGC_ALIVE);
    /* respawn 1000 again: should reuse the 500 freed slots first */
    glsl_run(p, &prog, 1000, 0, 1);
    uint32_t hwm3 = counter(p, SGC_HWM);
    printf("  debug: alive=%u free_top=%u spawn_failed=%u cmds=%u\n", counter(p, SGC_ALIVE), counter(p, SGC_FREE_TOP), counter(p, SGC_SPAWN_FAILED), counter(p, SGC_CMDS));
    result("command_queue", alive1 == 1001 && hwm1 == 1001 && ok_ids && out[0] == 501 && out[1] == 500 && out[2] == 500 && hwm3 == 1501,
           "after spawn: alive=%u hwm=%u ids_ok=%d; after impulse/destroy: alive(gpu)=%u spawned=%u fast=%u (stats alive=%u); respawn hwm=%u",
           alive1, hwm1, ok_ids, out[0], out[1], out[2], alive2, hwm3);
    glsl_free(&prog);
    sg_physics_destroy(p);
}

static void make_query_world(sg_physics* p, uint32_t* mesh_id)
{
    /* quad mesh at y=1 spanning x 5..7, z -1..1 */
    float v[12] = { 5, 1, -1, 7, 1, -1, 7, 1, 1, 5, 1, 1 };
    uint32_t idx[6] = { 0, 1, 2, 0, 2, 3 };
    CHECK(sg_physics_add_mesh(p, v, 4, 3, idx, 2, mesh_id));
    sg_physics_body_desc b[5];
    b[0] = ground_box();
    sg_physics_body_desc_defaults(&b[1]); b[1].type = SG_PHYSICS_STATIC; b[1].shape = SG_PHYSICS_SPHERE; b[1].dims[0] = 0.5f; b[1].position[1] = 3; b[1].user_id = 11;
    sg_physics_body_desc_defaults(&b[2]); b[2].type = SG_PHYSICS_STATIC; b[2].shape = SG_PHYSICS_BOX; b[2].dims[0] = b[2].dims[1] = b[2].dims[2] = 0.5f; b[2].position[0] = 3; b[2].position[1] = 3; b[2].user_id = 12;
    sg_physics_body_desc_defaults(&b[3]); b[3].type = SG_PHYSICS_STATIC; b[3].shape = SG_PHYSICS_CAPSULE; b[3].dims[0] = 0.3f; b[3].dims[1] = 0.5f; b[3].position[0] = -3; b[3].position[1] = 3; b[3].user_id = 13;
    sg_physics_body_desc_defaults(&b[4]); b[4].type = SG_PHYSICS_STATIC; b[4].shape = SG_PHYSICS_MESH; b[4].mesh_id = *mesh_id; b[4].user_id = 14;
    CHECK(sg_physics_set_bodies(p, b, 5));
}

static void test_raycast(void)
{
    sg_physics* p = world(64, 0, 0);
    uint32_t mesh;
    make_query_world(p, &mesh);
    qry_rec q[10] = {
        ray(0, 10, 0, 0, -1, 0, 20),    /* sphere top 3.5 -> 6.5 */
        ray(3, 10, 0, 0, -1, 0, 20),    /* box top 3.5 -> 6.5 */
        ray(-3, 10, 0, 0, -1, 0, 20),   /* capsule top 3.8 -> 6.2 */
        ray(6, 10, 0, 0, -1, 0, 20),    /* mesh y=1 -> 9 */
        ray(10, 10, 0, 0, -1, 0, 20),   /* ground y=0 -> 10 */
        ray(10, 10, 0, 0, -1, 0, 5),    /* miss (too short) */
        ray(-10, 3, 0, 1, 0, 0, 30),    /* capsule side x=-3.3 -> 6.7, normal -x */
    };
    qry_rec sc = ray(0, 10, 0, 0, -1, 0, 20);
    sc.head[0] = SGP_QUERY_SPHERE_CAST; sc.b[3] = 0.25f;   /* centre stops at 3.75 -> 6.25 */
    q[7] = sc;
    qry_rec so;  memset(&so, 0, sizeof so); so.head[0] = SGP_QUERY_SPHERE_OVERLAP; so.head[1] = SGP_NONE; so.a[0] = 0.2f; so.a[1] = 3; so.a[3] = 0.1f;
    q[8] = so;
    qry_rec bo;  memset(&bo, 0, sizeof bo); bo.head[0] = SGP_QUERY_BOX_OVERLAP; bo.head[1] = SGP_NONE; bo.a[0] = 1.5f; bo.a[1] = 3; bo.b[0] = 1.2f; bo.b[1] = 0.1f; bo.b[2] = 0.1f; bo.c[3] = 1;
    q[9] = bo;   /* spans x 0.3..2.7: touches sphere (x<=0.5) and box (x>=2.5) */
    steps(p, 1);   /* AABBs */
    CHECK(sg_physics_push_queries(p, q, 10));
    VkCommandBuffer cmd;
    CHECK(sg_immediate_begin(g_ctx, &cmd));
    sg_physics_record_queries(p, cmd);
    CHECK(sg_immediate_end(g_ctx, cmd));
    res_rec r[10];
    CHECK(sg_physics_read_query_results(p, 0, 10, r));
    struct { uint32_t body; float dist; float n[3]; } want[8] = {
        { 1, 6.5f, { 0, 1, 0 } }, { 2, 6.5f, { 0, 1, 0 } }, { 3, 6.2f, { 0, 1, 0 } }, { 4, 9.0f, { 0, 1, 0 } },
        { 0, 10.0f, { 0, 1, 0 } }, { SGP_NONE, 0, { 0 } }, { 3, 6.7f, { -1, 0, 0 } }, { 1, 6.25f, { 0, 1, 0 } },
    };
    int ok = 1;
    char detail[1024] = { 0 };
    size_t off = 0;
    for (int i = 0; i < 8; i++) {
        int hit = r[i].head[0] != 0;
        int good;
        if (want[i].body == SGP_NONE) good = !hit;
        else {
            float dn = fabsf(r[i].b[0] - want[i].n[0]) + fabsf(r[i].b[1] - want[i].n[1]) + fabsf(r[i].b[2] - want[i].n[2]);
            good = hit && r[i].head[1] == want[i].body && fabsf(r[i].b[3] - want[i].dist) < 0.01f && dn < 0.02f;
        }
        if (!good) ok = 0;
        off += snprintf(detail + off, sizeof detail - off, "[%d %s b=%d d=%.3f n=(%.2f,%.2f,%.2f)] ", i, good ? "ok" : "BAD",
                        (int)r[i].head[1], r[i].b[3], r[i].b[0], r[i].b[1], r[i].b[2]);
    }
    int so_ok = r[8].head[0] == 1 && r[8].ids[0] == 1;
    int bo_ok = r[9].head[0] == 2 && ((r[9].ids[0] == 1 && r[9].ids[1] == 2) || (r[9].ids[0] == 2 && r[9].ids[1] == 1));
    off += snprintf(detail + off, sizeof detail - off, "sphereOverlap=%u(%d) boxOverlap=%u(%d,%d) user=%u",
                    r[8].head[0], (int)r[8].ids[0], r[9].head[0], (int)r[9].ids[0], (int)r[9].ids[1], r[0].head[2]);
    result("raycast_queries", ok && so_ok && bo_ok && r[0].head[2] == 11, "%s", detail);
    sg_physics_destroy(p);
}

static void test_mesh_ground(void)
{
    /* 20 x 20 m grid of quads (1 m) at y = 0, as a mesh body */
    const int N = 20;
    float* v = malloc((N + 1) * (N + 1) * 3 * sizeof(float));
    uint32_t* idx = malloc(N * N * 6 * sizeof(uint32_t));
    for (int z = 0; z <= N; z++)
        for (int x = 0; x <= N; x++) {
            float* p3 = &v[(z * (N + 1) + x) * 3];
            p3[0] = x - N / 2.0f; p3[1] = 0; p3[2] = z - N / 2.0f;
        }
    int t = 0;
    for (int z = 0; z < N; z++)
        for (int x = 0; x < N; x++) {
            uint32_t a = z * (N + 1) + x, b = a + 1, c = a + N + 1, d = c + 1;
            idx[t++] = a; idx[t++] = c; idx[t++] = b;
            idx[t++] = b; idx[t++] = c; idx[t++] = d;
        }
    sg_physics* p = world(64, 0, 0);
    uint32_t mesh;
    CHECK(sg_physics_add_mesh(p, v, (N + 1) * (N + 1), 3, idx, N * N * 2, &mesh));
    sg_physics_body_desc b[4];
    sg_physics_body_desc_defaults(&b[0]);
    b[0].type = SG_PHYSICS_STATIC; b[0].shape = SG_PHYSICS_MESH; b[0].mesh_id = mesh;
    b[1] = dyn(SG_PHYSICS_SPHERE, 0.3f, 2, 0.2f, 0.5f, 0, 0);
    b[2] = dyn(SG_PHYSICS_BOX, 3.3f, 2, -2.6f, 0.4f, 0.3f, 0.5f);
    b[3] = dyn(SG_PHYSICS_CAPSULE, -4, 2, 3, 0.3f, 0.4f, 0);
    quat_axis(1, 0, 0, 3.14159265f / 2, b[3].rotation);   /* lying down */
    CHECK(sg_physics_set_bodies(p, b, 4));
    steps(p, 240);
    body s = get(p, 1), bx = get(p, 2), cp = get(p, 3);
    float es = fabsf(BY(s) - 0.5f), eb = fabsf(BY(bx) - 0.3f), ec = fabsf(BY(cp) - 0.3f);
    result("mesh_ground", es < 0.03f && eb < 0.03f && ec < 0.03f, "sphere y=%.4f (0.5) box y=%.4f (0.3) capsule y=%.4f (0.3)", BY(s), BY(bx), BY(cp));
    free(v); free(idx);
    sg_physics_destroy(p);
}

static void test_kinematic(void)
{
    sg_physics* p = world(64, 0, 0);
    sg_physics_body_desc b[3];
    b[0] = ground_box();
    sg_physics_body_desc_defaults(&b[1]);
    b[1].type = SG_PHYSICS_KINEMATIC; b[1].shape = SG_PHYSICS_CAPSULE; b[1].dims[0] = 0.4f; b[1].dims[1] = 0.5f;
    b[1].position[1] = 0.91f;
    b[2] = dyn(SG_PHYSICS_BOX, 2, 0.3f, 0, 0.3f, 0.3f, 0.3f);
    CHECK(sg_physics_set_bodies(p, b, 3));
    steps(p, 30);   /* box settles (sleeps soon) */
    float x = 0;
    for (int i = 0; i < 180; i++) {   /* 3 s at 2 m/s */
        x += 2.0f / 60.0f;
        float a[4] = { x, 0.91f, 0, 0 }, q[4] = { 0, 0, 0, 1 };
        push_cmd(p, SGP_CMD_SET_KINEMATIC, 1, a, q);
        steps(p, 1);
    }
    body k = get(p, 1), box = get(p, 2);
    float vk = vlen(&k.f[BO_VEL]);
    steps(p, 1);   /* no new target: stops */
    body k2 = get(p, 1);
    result("kinematic_push", fabsf(BX(k) - x) < 1e-4f && BX(box) > x + 0.3f && vlen(&k2.f[BO_VEL]) < 1e-6f && fabsf(BX(k2) - x) < 1e-4f,
           "capsule x=%.4f target=%.4f |v| moving=%.3f after=%.6f; box pushed to x=%.3f", BX(k), x, vk, vlen(&k2.f[BO_VEL]), BX(box));
    sg_physics_destroy(p);
}

static void test_layout(void)
{
    /* the GLSL SgBody struct read through sgpu_physics.glsl must see exactly the HLSL/C body record; commands
       written by the GLSL helpers must be decoded by the HLSL kernels as intended */
    sg_physics* p = world(64, 0, 0);
    sg_physics_body_desc b[2] = { ground_box(), dyn(SG_PHYSICS_BOX, 1.25f, 2.5f, -3.75f, 0.3f, 0.4f, 0.5f) };
    quat_axis(1, 2, 3, 0.7f, b[1].rotation);
    b[1].linear_velocity[0] = 0.5f; b[1].angular_velocity[1] = 0.25f;
    b[1].friction = 0.33f; b[1].restitution = 0.44f; b[1].user_id = 0xABCD1234u; b[1].group = 5; b[1].gravity_scale = 0;
    CHECK(sg_physics_set_bodies(p, b, 2));
    glsl_prog prog = glsl(
        "void main() {\n"
        "  if (gl_GlobalInvocationID.x != 0u) return;\n"
        "  if (pc.x == 1u) {\n"
        "    sgSpawnBodyEx(5u, SG_BODY_DYNAMIC, SG_SHAPE_CAPSULE, vec3(4,5,6), vec4(0,0,0,1), vec3(0.2,0.3,0.0), -7.0, 0.11, 0.22,\n"
        "                  vec3(1,2,3), vec3(0.1,0.2,0.3), 0.0, SG_BODYF_NOSLEEP, 9u, 77u);\n"
        "    sgRaycast(vec3(1.25, 10.0, -3.75), vec3(0,-1,0), 100.0);\n"
        "    return;\n"
        "  }\n"
        "  SgBody b = sg_bodies[1];\n"
        "  vec4 f[16] = vec4[16](b.posType, b.rot, b.velShape, b.angVelSleep, b.dimsFlags, b.dposInvMass, b.drot, b.invIGravity,\n"
        "     b.invIw0LinDamp, b.invIw1AngDamp, b.invIw2Friction, b.forceRest, b.torqueUser, b.ktPosEntity, b.ktRot, b.misc);\n"
        "  for (int k = 0; k < 16; k++) for (int c = 0; c < 4; c++) outw[k * 4 + c] = floatBitsToUint(f[k][c]);\n"
        "  vec3 pp = sgBodyPosition(1u); vec4 q = sgBodyRotation(1u); vec3 v = sgBodyVelocity(1u); vec3 w = sgBodyAngularVelocity(1u);\n"
        "  float h[14] = float[14](pp.x, pp.y, pp.z, q.x, q.y, q.z, q.w, v.x, v.y, v.z, w.x, w.y, w.z, sgBodyMass(1u));\n"
        "  for (int k = 0; k < 14; k++) outw[64 + k] = floatBitsToUint(h[k]);\n"
        "  outw[78] = sgBodyUser(1u); outw[79] = uint(sgBodyType(1u)); outw[80] = sgBodyShape(1u); outw[81] = sgBodyCount();\n"
        "  outw[82] = floatBitsToUint(sg_bodies[1].misc.z); outw[83] = sg_phys_cmd_capacity; outw[84] = sg_phys_query_capacity;\n"
        "}\n", 96);
    glsl_run(p, &prog, 1, 0, 0);
    uint32_t out[96];
    CHECK(sg_immediate_download(g_ctx, &prog.out, 0, out, sizeof out));
    body raw = get(p, 1);
    int struct_ok = memcmp(out, raw.f, 64 * 4) == 0;
    float h[14];
    memcpy(h, out + 64, sizeof h);
    int helpers_ok = h[0] == raw.f[BO_POS] && h[2] == raw.f[BO_POS + 2] && h[3] == raw.f[BO_ROT] && h[6] == raw.f[BO_ROT + 3] &&
                     h[7] == raw.f[BO_VEL] && h[11] == raw.f[BO_ANGVEL + 1] && fabsf(h[13] - 1.0f / raw.f[BO_INVMASS]) < 1e-3f * h[13];
    uint32_t user, group;
    memcpy(&user, &raw.f[BO_USER], 4);
    memcpy(&group, &raw.f[BO_GROUP], 4);
    int misc_ok = out[78] == 0xABCD1234u && user == 0xABCD1234u && out[79] == 2 && out[80] == 2 && out[81] == 2 && out[82] == 5 &&
                  out[83] == 8192 && out[84] == 1024;
    /* command decode: spawn into slot 5 + a raycast, then a step */
    glsl_run(p, &prog, 1, 1, 1);
    body s = get(p, 5);
    uint32_t fl, grp, u5;
    memcpy(&fl, &s.f[BO_FLAGS], 4);
    memcpy(&grp, &s.f[BO_GROUP], 4);
    memcpy(&u5, &s.f[BO_USER], 4);
    float vol = 3.14159265f * 0.04f * 0.6f + 4.0f / 3.0f * 3.14159265f * 0.008f;
    (void)vol;
    int cmd_ok = s.f[BO_TYPE] == 2 && s.f[BO_SHAPE] == 1 && fabsf(s.f[BO_DIMS] - 0.2f) < 1e-6f && fabsf(s.f[BO_DIMS + 1] - 0.3f) < 1e-6f &&
                 fabsf(1.0f / s.f[BO_INVMASS] - 7.0f) < 1e-3f && fabsf(s.f[BO_FRICTION] - 0.11f) < 1e-6f && fabsf(s.f[BO_RESTITUTION] - 0.22f) < 1e-6f &&
                 fl == SGP_BODY_NOSLEEP && grp == 9 && u5 == 77 && fabsf(BX(s) - (4 + 1.0f / 60)) < 0.01f;
    res_rec r;
    CHECK(sg_physics_read_query_results(p, 0, 1, &r));
    float top = 2.5f;   /* the rotated box's top is above its centre; just check the hit body */
    (void)top;
    int q_ok = r.head[0] == 1 && r.head[1] == 1 && r.head[2] == 0xABCD1234u;
    result("glsl_layout", struct_ok && helpers_ok && misc_ok && cmd_ok && q_ok,
           "struct=%d helpers=%d misc=%d spawn_decode=%d (mass %.3f, x %.3f) raycast=%d (body %d)",
           struct_ok, helpers_ok, misc_ok, cmd_ok, 1.0f / s.f[BO_INVMASS], BX(s), q_ok, (int)r.head[1]);
    glsl_free(&prog);
    sg_physics_destroy(p);
}

static void test_export(void)
{
    sg_physics* p = world(64, 0, 0);
    sg_physics_body_desc b = dyn(SG_PHYSICS_BOX, 1, 2, 3, 0.5f, 0.25f, 0.125f);
    b.gravity_scale = 0;
    b.entity_offset[1] = 0.5f;   /* entity origin is 0.5 below the box centre */
    b.user_id = 3;
    CHECK(sg_physics_set_bodies(p, &b, 1));
    sg_buffer dst;
    CHECK(sg_buffer_create(g_ctx, 64 * 8, 0, SG_MEM_GPU, &dst));
    CHECK(sg_immediate_fill(g_ctx, &dst, 0, dst.size, 0));
    VkCommandBuffer cmd;
    CHECK(sg_immediate_begin(g_ctx, &cmd));
    sg_physics_record_export(p, cmd, &dst, 0, 64, SGP_EXPORT_POS_QUAT | SGP_EXPORT_BY_USER, 0, 1, 0, 8);
    sg_physics_record_export(p, cmd, &dst, 64 * 4, 48, SGP_EXPORT_MAT3X4 | SGP_EXPORT_SCALE, 0, 1, 0, 0);
    CHECK(sg_immediate_end(g_ctx, cmd));
    float o[128];
    CHECK(sg_immediate_download(g_ctx, &dst, 0, o, sizeof o));
    float* inst = &o[3 * 16];   /* slot 3 */
    int pq = inst[0] == 1 && inst[1] == 1.5f && inst[2] == 3 && inst[3] == 0 && inst[7] == 1;
    float* m = &o[64];
    int mat = m[0] == 0.5f && m[5] == 0.25f && m[10] == 0.125f && m[3] == 1 && m[7] == 1.5f && m[11] == 3;
    result("transform_export", pq && mat, "pos_quat=(%.2f %.2f %.2f | %.2f %.2f %.2f %.2f) mat3x4 diag=(%.3f %.3f %.3f) t=(%.2f %.2f %.2f)",
           inst[0], inst[1], inst[2], inst[4], inst[5], inst[6], inst[7], m[0], m[5], m[10], m[3], m[7], m[11]);
    sg_buffer_destroy(g_ctx, &dst);
    sg_physics_destroy(p);
}

static void test_stress(uint32_t n, uint32_t solver)
{
    sg_physics_desc d;
    sg_physics_desc_defaults(&d);
    d.max_bodies = n + 16;
    d.solver = solver ? SG_PHYSICS_SOLVER_JACOBI : SG_PHYSICS_SOLVER_GRAPH_COLOR;   /* 0 = default */
    sg_physics* p = world_desc(&d);
    sg_physics_body_desc* b = calloc(n + 1, sizeof *b);
    b[0] = ground_box();
    uint32_t side = 48;
    for (uint32_t i = 0; i < n; i++) {
        uint32_t layer = i / (side * side), r = i % (side * side);
        float x = ((float)(r % side) - side / 2.0f) * 0.75f + (layer & 1) * 0.2f;
        float z = ((float)(r / side) - side / 2.0f) * 0.75f;
        float y = 0.4f + layer * 0.8f;
        b[1 + i] = dyn(i % 2 ? SG_PHYSICS_BOX : SG_PHYSICS_SPHERE, x, y, z, 0.25f, 0.25f, 0.25f);
    }
    CHECK(sg_physics_set_bodies(p, b, n + 1));
    free(b);
    double sum = 0, peak = 0;
    int samples = 0;
    sg_physics_stats st = { 0 };
    double t0 = now_s();
    for (int i = 0; i < 300; i++) {
        steps(p, 1);
        if (sg_physics_get_stats(p, &st) == SG_OK && i >= 100) {
            sum += st.gpu_ms;
            if (st.gpu_ms > peak) peak = st.gpu_ms;
            samples++;
        }
    }
    double wall = (now_s() - t0) / 300 * 1000;
    { uint32_t cc[SGC_COUNT]; CHECK(sg_physics_read_counters(p, cc)); printf("  colours:"); for (int k = 0; k < 16; k++) printf(" %u", cc[SGC_COLOR_COUNT + k]); printf("  (last = serial overflow)\n"); }
    double avg = samples ? sum / samples : 0;
    char name[64];
    snprintf(name, sizeof name, "stress%u%s", n, solver ? "_jacobi" : "");
    result(name, samples > 0 && avg < 16.0 && !(st.overflow & 3), "avg GPU %.3f ms/step, peak %.3f ms (steps 100-300), wall %.2f ms/step incl. submit+wait; "
           "alive=%u awake=%u pairs=%u contacts=%u grid entries=%u overflow=0x%x",
           avg, peak, wall, st.bodies_alive, st.bodies_awake, st.pairs, st.contacts, st.grid_entries, st.overflow);
    sg_physics_destroy(p);
}

/* dense swirling pile (Hypercube's Singularity room, Terryball's Pin Singularity): n capsules (or boxes / spheres) are
   pulled into a spinning ball above the ground, so each one touches many neighbours, next to a resting 10-box stack
   (which must not move). The graph-colour solver must scale here. PHYS_DENSE_SHAPE=1|2|0 picks capsule|box|sphere;
   PHYS_DENSE_TRACE=1 prints the stats every 10 steps. Opt-in: "dense" (1k..16k, both solvers) or "dense=N". */
static void test_dense(uint32_t n, uint32_t solver)
{
    sg_physics_desc d;
    sg_physics_desc_defaults(&d);
    d.max_bodies = n + 64;
    d.max_pairs = 48 * n;   /* a dense pile: every capsule's bounds overlap many neighbours' */
    d.max_commands = n + 64;
    if (getenv("PHYS_SUBSTEPS")) d.substeps = (uint32_t)atoi(getenv("PHYS_SUBSTEPS"));
    d.solver = solver ? SG_PHYSICS_SOLVER_JACOBI : SG_PHYSICS_SOLVER_GRAPH_COLOR;
    sg_physics* p = world_desc(&d);
    uint32_t shape = getenv("PHYS_DENSE_SHAPE") ? (uint32_t)atoi(getenv("PHYS_DENSE_SHAPE")) : SG_PHYSICS_CAPSULE;
    const uint32_t stack = 10;
    sg_physics_body_desc* b = calloc(n + stack + 1, sizeof *b);
    uint32_t k = 0;
    b[k++] = ground_box();
    /* spawned on a square of half-size R, ~16 layers deep (0.25 m cells, 0.62 m layers), with a tangential swirl */
    float R = 0.125f * sqrtf((float)n / 16.0f) + 0.15f;
    uint32_t stack0 = k;
    for (uint32_t i = 0; i < stack; i++) b[k++] = dyn(SG_PHYSICS_BOX, R + 10.0f, 0.5f + (float)i, 0, 0.5f, 0.5f, 0.5f);
    uint32_t seed = 12345;
    uint32_t placed = 0;
    for (int layer = 0; placed < n; layer++) {
        for (float x = -R + 0.15f; x < R - 0.1f && placed < n; x += 0.25f)
            for (float z = -R + 0.15f; z < R - 0.1f && placed < n; z += 0.25f) {
                seed = seed * 1664525u + 1013904223u;
                float j = ((seed >> 8) & 255) / 255.0f * 0.04f - 0.02f;
                float y = 0.35f + (float)layer * 0.62f;
                sg_physics_body_desc s = shape == SG_PHYSICS_CAPSULE ? dyn(SG_PHYSICS_CAPSULE, x + j, y, z - j, 0.1f, 0.2f, 0)
                                       : dyn(shape, x + j, y, z - j, 0.11f, 0.11f, 0.11f);
                float rr = sqrtf(x * x + z * z) + 1e-3f, v = 3.0f * rr / R;
                s.linear_velocity[0] = -z / rr * v;
                s.linear_velocity[2] = x / rr * v;
                s.linear_damping = 2.0f;
                b[k++] = s;
                placed++;
            }
    }
    CHECK(sg_physics_set_bodies(p, b, k));
    free(b);
    /* the singularity: every pile body is pulled into a spinning ball, so
       each one touches many neighbours. A GLSL pass queues one force command per body before every step. */
    glsl_prog pull = glsl(
        "void main() {\n"
        "    uint i = gl_GlobalInvocationID.x;\n"
        "    if (i >= pc.y) return;\n"
        "    uint b = pc.x + i;\n"
        "    vec3 c = vec3(0.0, uintBitsToFloat(pc.z), 0.0), d = sgBodyPosition(b) - c;\n"
        "    float l = max(length(d), 0.5);\n"
        "    vec3 a = -25.0 * d / l + 1.5 * cross(vec3(0.0, 1.0, 0.0), d) / l + vec3(0.0, 9.81, 0.0);\n"
        "    sgApplyForce(b, sgBodyMass(b) * a);\n"
        "}\n", 4);
    float ball = cbrtf(3.0f * (float)n * 0.04f / (4.0f * 3.14159f));
    float centre = ball + 1.5f;
    double sum = 0, peak = 0;
    int samples = 0;
    uint32_t serial_peak = 0, colors_peak = 0;
    sg_physics_stats st = { 0 };
    int total = getenv("PHYS_DENSE_STEPS") ? atoi(getenv("PHYS_DENSE_STEPS")) : 240;
    for (int i = 0; i < total; i++) {
        sg_bind binds[8] = { { .binding = 0, .buffer = &pull.out } };
        sg_physics_gameplay_binds(p, 9, binds + 1);
        uint32_t pc[4] = { stack0 + stack, n, 0, 0 };
        memcpy(&pc[2], &centre, 4);
        VkCommandBuffer cmd;
        CHECK(sg_immediate_begin(g_ctx, &cmd));
        sg_cmd_dispatch(cmd, &pull.pipe, binds, 8, pc, 16, (n + 63) / 64, 1, 1);
        sg_cmd_barrier(cmd);
        sg_physics_record_step(p, cmd, 1.0f / 60.0f);
        CHECK(sg_immediate_end(g_ctx, cmd));
        if (getenv("PHYS_DENSE_TRACE") && i % 10 == 0 && sg_physics_get_stats(p, &st) == SG_OK)
            printf("  step %d: %.2f ms, colours %u, overflow colour %u, contacts %u, pairs %u, flags 0x%x\n", i, st.gpu_ms, st.colors_used, st.color_serial, st.contacts, st.pairs, st.overflow);
        if (sg_physics_get_stats(p, &st) == SG_OK && i >= 60) {
            sum += st.gpu_ms;
            if (st.gpu_ms > peak) peak = st.gpu_ms;
            if (st.color_serial > serial_peak) serial_peak = st.color_serial;
            if (st.colors_used > colors_peak) colors_peak = st.colors_used;
            samples++;
        }
    }
    float maxd = 0;
    for (uint32_t i = 0; i < stack; i++) {
        body s = get(p, stack0 + i);
        float dx = BX(s) - (R + 10.0f), dy = BY(s) - (0.5f + (float)i), dz = BZ(s);
        float dd = sqrtf(dx * dx + dy * dy + dz * dz);
        if (dd > maxd) maxd = dd;
    }
    double avg = samples ? sum / samples : 0;
    char name[64];
    snprintf(name, sizeof name, "dense%u%s", n, solver ? "_jacobi" : "");
    result(name, samples > 0 && maxd < 0.1f && !(st.overflow & 3),
           "avg GPU %.2f ms/step, peak %.2f ms; colours %u (peak), serial peak %u; pairs=%u contacts=%u awake=%u; stack drift %.4f; overflow=0x%x",
           avg, peak, colors_peak, serial_peak, st.pairs, st.contacts, st.bodies_awake, maxd, st.overflow);
    if (getenv("PHYS_DENSE_TRACE")) { uint32_t cc[SGC_COUNT]; CHECK(sg_physics_read_counters(p, cc)); printf("  colour counts:"); for (int q = 0; q < 16; q++) printf(" %u", cc[SGC_COLOR_COUNT + q]); printf("\n"); }
    glsl_free(&pull);
    sg_physics_destroy(p);
}

/* brick wall collapse (Hypercube's Shatter room): an n-brick wall stands for a second,
   then a heavy ball smashes through it (24 courses high, four bricks deep, running bond). Reports the GPU ms per step while it collapses and how still the wall stood
   (stacking quality). Opt-in: "wall" (4k..32k, both solvers) or "wall=N". */
static void test_wall(uint32_t n, uint32_t solver)
{
    sg_physics_desc d;
    sg_physics_desc_defaults(&d);
    d.max_bodies = n + 16;
    d.max_pairs = 12 * n;
    d.solver = solver ? SG_PHYSICS_SOLVER_JACOBI : SG_PHYSICS_SOLVER_GRAPH_COLOR;
    if (getenv("PHYS_SUBSTEPS")) d.substeps = (uint32_t)atoi(getenv("PHYS_SUBSTEPS"));
    sg_physics* p = world_desc(&d);
    const uint32_t H = 24, Z = 4;   /* 24 courses (12 m), four bricks deep */
    uint32_t W = n / (H * Z);
    sg_physics_body_desc* b = calloc(Z * W * H + 2, sizeof *b);
    uint32_t k = 0;
    b[k++] = ground_box();
    b[0].dims[0] = b[0].dims[2] = W * 0.6f + 40.0f;
    float* home = calloc((size_t)Z * W * H * 3, sizeof(float));
    for (uint32_t y = 0; y < H; y++)
        for (uint32_t z = 0; z < Z; z++)
            for (uint32_t x = 0; x < W; x++) {
                float px = ((float)x - W * 0.5f) * 1.0f + ((y & 1) ? 0.5f : 0.0f), py = 0.25f + (float)y * 0.5f, pz = (float)z * 0.5f;
                b[k] = dyn(SG_PHYSICS_BOX, px, py, pz, 0.49f, 0.25f, 0.245f);
                home[(k - 1) * 3] = px; home[(k - 1) * 3 + 1] = py; home[(k - 1) * 3 + 2] = pz;
                k++;
            }
    uint32_t bricks = k - 1, ball = k;
    b[k] = dyn(SG_PHYSICS_SPHERE, 0, 4.0f, -40.0f, 3.0f, 3.0f, 3.0f);
    b[k].density = 4000.0f;
    b[k].gravity_scale = 0.0f;
    k++;
    CHECK(sg_physics_set_bodies(p, b, k));
    free(b);
    steps(p, 60);
    float* all = malloc((size_t)bricks * SGP_BODY_FLOATS * 4);
    CHECK(sg_physics_read_bodies(p, 1, bricks, all));
    float stand = 0;
    for (uint32_t i = 0; i < bricks; i++) {
        float* q = &all[i * SGP_BODY_FLOATS];
        if (fabsf(home[i * 3]) > W * 0.5f - 3.0f) continue;   /* the running bond's overhanging end bricks may drop */
        float dx = q[0] - home[i * 3], dy = q[1] - home[i * 3 + 1], dz = q[2] - home[i * 3 + 2];
        float dd = sqrtf(dx * dx + dy * dy + dz * dz);
        if (dd > stand) stand = dd;
    }
    free(all);
    free(home);
    float v[4] = { 0, 0, 30.0f, 0 };
    push_cmd(p, SGP_CMD_SET_VELOCITY, ball, v, NULL);
    double sum = 0, peak = 0;
    int samples = 0;
    uint32_t serial_peak = 0, colors_peak = 0, awake_peak = 0;
    sg_physics_stats st = { 0 };
    int total = getenv("PHYS_WALL_STEPS") ? atoi(getenv("PHYS_WALL_STEPS")) : 300;
    for (int i = 0; i < total; i++) {
        steps(p, 1);
        if (sg_physics_get_stats(p, &st) == SG_OK) {
            if (getenv("PHYS_DENSE_TRACE") && i % 20 == 0)
                printf("  step %d: %.2f ms, awake %u, colours %u, overflow colour %u, touching %u, flags 0x%x\n", i, st.gpu_ms, st.bodies_awake, st.colors_used, st.color_serial, st.contacts, st.overflow);
            sum += st.gpu_ms;
            if (st.gpu_ms > peak) peak = st.gpu_ms;
            if (st.color_serial > serial_peak) serial_peak = st.color_serial;
            if (st.colors_used > colors_peak) colors_peak = st.colors_used;
            if (st.bodies_awake > awake_peak) awake_peak = st.bodies_awake;
            samples++;
        }
    }
    double avg = samples ? sum / samples : 0;
    char name[64];
    snprintf(name, sizeof name, "wall%u%s", bricks, solver ? "_jacobi" : "");
    /* graph colour must keep the wall standing (Jacobi creeps: reported, not judged) */
    result(name, samples > 0 && (solver || stand < 0.15f) && awake_peak > bricks / 20 && !(st.overflow & 3),
           "standing drift %.4f m; collapse avg GPU %.2f ms/step, peak %.2f ms; colours %u, overflow colour peak %u; awake peak %u; flags=0x%x",
           stand, avg, peak, colors_peak, serial_peak, awake_peak, st.overflow);
    sg_physics_destroy(p);
}

static void test_sleep_wake(void)
{
    /* a sleeping box is woken by an impulse command and by a region wake */
    sg_physics* p = world(64, 0, 0);
    sg_physics_body_desc b[3] = { ground_box(), dyn(SG_PHYSICS_BOX, 0, 0.5f, 0, 0.5f, 0.5f, 0.5f), dyn(SG_PHYSICS_BOX, 5, 0.5f, 0, 0.5f, 0.5f, 0.5f) };
    CHECK(sg_physics_set_bodies(p, b, 3));
    steps(p, 120);
    body s = get(p, 1);
    int slept = s.f[BO_SLEEP] >= 30;
    float imp[4] = { 0, 3000, 0, 0 }, at[4] = { 0, 0, 0, 1 };
    push_cmd(p, SGP_CMD_APPLY_IMPULSE, 1, imp, at);
    float lo[4] = { 4, 0, -1, 0 }, hi[4] = { 6, 1, 1, 0 };
    push_cmd(p, SGP_CMD_WAKE, SGP_NONE, lo, hi);
    steps(p, 1);
    body s1 = get(p, 1), s2 = get(p, 2);
    result("sleep_wake", slept && fabsf(s1.f[BO_VEL + 1] - (3.0f - 9.81f / 60)) < 0.05f && s2.f[BO_SLEEP] < 30, "slept=%d vy after impulse=%.3f (expect ~%.2f) region-woken sleepCounter=%.0f",
           slept, s1.f[BO_VEL + 1], 3000.0f / 1000.0f - 9.81f / 60, s2.f[BO_SLEEP]);
    sg_physics_destroy(p);
}

static void test_voxels(void)
{
    /* 32 x 4 x 32 voxels of 0.25 m, origin (-4, -1, -4): solid floor up to y = 0, plus one block at the centre */
    const uint32_t dims[3] = { 32, 4, 32 };
    uint32_t words = (32 * 4 * 32 + 31) / 32;
    uint32_t* bits = calloc(words, 4);
    for (uint32_t z = 0; z < 32; z++) for (uint32_t y = 0; y < 4; y++) for (uint32_t x = 0; x < 32; x++) {
        uint32_t i = (z * 4 + y) * 32 + x;
        bits[i >> 5] |= 1u << (i & 31);
    }
    sg_physics* p = world(64, 0, 0);
    float origin[3] = { -4, -1, -4 };
    CHECK(sg_physics_set_voxels(p, origin, 0.25f, dims, bits));
    sg_physics_body_desc b[4];
    sg_physics_body_desc_defaults(&b[0]);
    b[0].type = SG_PHYSICS_STATIC; b[0].shape = SG_PHYSICS_VOXEL;
    b[1] = dyn(SG_PHYSICS_SPHERE, 0.1f, 1.0f, 0.3f, 0.3f, 0, 0);
    b[2] = dyn(SG_PHYSICS_BOX, 2.0f, 1.0f, -1.5f, 0.25f, 0.25f, 0.25f);
    b[3] = dyn(SG_PHYSICS_CAPSULE, -2.0f, 1.0f, 1.0f, 0.2f, 0.3f, 0);
    CHECK(sg_physics_set_bodies(p, b, 4));
    steps(p, 180);
    body s = get(p, 1), bx = get(p, 2), cp = get(p, 3);
    qry_rec q = ray(-1.1f, 5, -2.9f, 0, -1, 0, 20);
    res_rec r;
    CHECK(sg_physics_query_immediate(p, &q, 1, &r));
    int ray_ok = r.head[0] == 1 && r.head[1] == 0 && fabsf(r.b[3] - 5.0f) < 0.01f && r.b[1] > 0.99f;
    result("voxel_ground", fabsf(BY(s) - 0.3f) < 0.03f && fabsf(BY(bx) - 0.25f) < 0.03f && fabsf(BY(cp) - 0.5f) < 0.03f && ray_ok,
           "sphere y=%.4f (0.3) box y=%.4f (0.25) capsule y=%.4f (0.5, standing) raycast body=%d d=%.3f (5) n.y=%.2f",
           BY(s), BY(bx), BY(cp), (int)r.head[1], r.b[3], r.b[1]);
    free(bits);
    sg_physics_destroy(p);
}

static void test_ccd(void)
{
    /* a 5 cm sphere at 150 m/s at a 2 cm static wall: 2.5 m per step, it must not pass */
    sg_physics* p = world(64, 0, 0);
    sg_physics_body_desc b[3];
    sg_physics_body_desc_defaults(&b[0]);
    b[0].type = SG_PHYSICS_STATIC; b[0].shape = SG_PHYSICS_BOX; b[0].dims[0] = 0.01f; b[0].dims[1] = 2; b[0].dims[2] = 2;
    b[0].position[0] = 5; b[0].position[1] = 2;
    b[1] = dyn(SG_PHYSICS_SPHERE, 0, 2, 0, 0.05f, 0, 0);
    b[1].linear_velocity[0] = 150; b[1].gravity_scale = 0;
    b[2] = dyn(SG_PHYSICS_BOX, 0, 2, 1, 0.05f, 0.05f, 0.05f);   /* a small fast box too */
    b[2].linear_velocity[0] = 150; b[2].gravity_scale = 0;
    CHECK(sg_physics_set_bodies(p, b, 3));
    steps(p, 30);
    body s = get(p, 1), bx = get(p, 2);
    result("ccd_bullet", BX(s) < 5.0f && BX(bx) < 5.0f, "sphere x=%.3f box x=%.3f (wall at 4.99..5.01, started at 0 with 150 m/s)", BX(s), BX(bx));
    sg_physics_destroy(p);
}

/* ------------------------------------------------------------------ convex hulls */
static uint32_t cube_hull(sg_physics* p, float h, const float q[4], sg_physics_hull_info* info)
{
    float pts[8 * 3];
    for (int i = 0; i < 8; i++) {
        float v[3] = { (i & 1) ? h : -h, (i & 2) ? h : -h, (i & 4) ? h : -h }, r[3];
        rot(q, v, r);
        memcpy(&pts[i * 3], r, 12);
    }
    uint32_t id;
    CHECK(sg_physics_add_hull(p, pts, 8, 3, &id, info));
    return id;
}

/* 12-vertex "rock": an icosahedron squashed by s */
static uint32_t rock_hull(sg_physics* p, float r, float sx, float sy, float sz, sg_physics_hull_info* info)
{
    const float g = 1.61803399f;
    float base[12][3] = { { -1, g, 0 }, { 1, g, 0 }, { -1, -g, 0 }, { 1, -g, 0 }, { 0, -1, g }, { 0, 1, g }, { 0, -1, -g }, { 0, 1, -g },
                          { g, 0, -1 }, { g, 0, 1 }, { -g, 0, -1 }, { -g, 0, 1 } };
    float pts[36];
    float l = sqrtf(1 + g * g);
    for (int i = 0; i < 12; i++) { pts[i * 3] = base[i][0] / l * r * sx; pts[i * 3 + 1] = base[i][1] / l * r * sy; pts[i * 3 + 2] = base[i][2] / l * r * sz; }
    uint32_t id;
    CHECK(sg_physics_add_hull(p, pts, 12, 3, &id, info));
    return id;
}

static sg_physics_body_desc hull_body(uint32_t id, const sg_physics_hull_info* hi, float x, float y, float z)
{
    sg_physics_body_desc d;
    sg_physics_body_desc_defaults(&d);
    d.shape = SG_PHYSICS_HULL;
    d.mesh_id = id;
    d.position[0] = x + hi->centroid[0]; d.position[1] = y + hi->centroid[1]; d.position[2] = z + hi->centroid[2];
    memcpy(d.rotation, hi->rotation, 16);
    memcpy(d.entity_offset, hi->centroid, 12);
    memcpy(d.entity_rotation, hi->rotation, 16);
    return d;
}

static void test_hull_build(void)
{
    sg_physics* p = world(64, 0, 0);
    float q[4];
    quat_axis(1, 2, 3, 0.9f, q);
    sg_physics_hull_info hi;
    cube_hull(p, 0.5f, q, &hi);
    /* principal frame of a cube is any frame; volume 1, inertia m/6 each (unit density, side 1) */
    float I = 1.0f / 6.0f;
    int ok = hi.vertex_count == 8 && hi.face_count == 6 && hi.edge_count == 12 && fabsf(hi.volume - 1.0f) < 1e-4f &&
             fabsf(hi.inertia[0] - I) < 1e-4f && fabsf(hi.inertia[1] - I) < 1e-4f && fabsf(hi.inertia[2] - I) < 1e-4f &&
             fabsf(hi.inner_radius - 0.5f) < 1e-4f;
    sg_physics_hull_info ri;
    rock_hull(p, 1.0f, 2.0f, 1.0f, 0.5f, &ri);   /* squashed icosahedron: principal inertia sorted by axis length */
    /* random cloud: a sphere of 400 points must come out with <= 32 vertices and close to the sphere volume */
    float* cloud = malloc(400 * 12);
    uint32_t seed = 1;
    for (int i = 0; i < 400; i++) {
        float v[3];
        for (int k = 0; k < 3; k++) { seed = seed * 1664525u + 1013904223u; v[k] = (float)(seed >> 8) / 16777216.0f * 2 - 1; }
        float l = sqrtf(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
        for (int k = 0; k < 3; k++) cloud[i * 3 + k] = v[k] / l;
    }
    uint32_t sid;
    sg_physics_hull_info si;
    CHECK(sg_physics_add_hull(p, cloud, 400, 3, &sid, &si));
    free(cloud);
    float sphere_vol = 4.0f / 3.0f * 3.14159265f;
    result("hull_build", ok && ri.vertex_count == 12 && ri.face_count == 20 && si.vertex_count <= 32 && si.volume > 0.7f * sphere_vol && si.volume < sphere_vol,
           "cube: v=%u f=%u e=%u vol=%.4f I=(%.4f %.4f %.4f) inner=%.3f; rock: v=%u f=%u e=%u I=(%.3f %.3f %.3f); sphere cloud(400): v=%u vol=%.3f (%.0f%% of sphere)",
           hi.vertex_count, hi.face_count, hi.edge_count, hi.volume, hi.inertia[0], hi.inertia[1], hi.inertia[2], hi.inner_radius,
           ri.vertex_count, ri.face_count, ri.edge_count, ri.inertia[0], ri.inertia[1], ri.inertia[2], si.vertex_count, si.volume, 100 * si.volume / sphere_vol);
    sg_physics_destroy(p);
}

static void test_hull_stack(void)
{
    /* 6 rotated-cloud hull cubes stacked on a box ground: same as the box stack */
    sg_physics* p = world(64, 0, 0);
    float q[4];
    quat_axis(0, 1, 0, 0.3f, q);
    sg_physics_hull_info hi;
    uint32_t id = cube_hull(p, 0.5f, q, &hi);
    sg_physics_body_desc b[8];
    b[0] = ground_box();
    for (int i = 0; i < 6; i++) b[1 + i] = hull_body(id, &hi, 0, 0.5f + i, 0);
    CHECK(sg_physics_set_bodies(p, b, 7));
    steps(p, 600);
    float maxd = 0;
    for (int i = 0; i < 6; i++) {
        body s = get(p, 1 + i);
        float d[3] = { BX(s) - b[1 + i].position[0], BY(s) - b[1 + i].position[1], BZ(s) - b[1 + i].position[2] };
        if (vlen(d) > maxd) maxd = vlen(d);
    }
    body top = get(p, 6);
    result("hull_stack6", maxd < 0.05f, "max displacement %.4f m after 10 s, top y=%.3f (5.5)", maxd, BY(top));
    sg_physics_destroy(p);
}

static void test_hull_mix(void)
{
    /* static hull ground (a big flat hull), dynamic: hull cube, rock, sphere, capsule, box; plus a mesh-ground hull */
    sg_physics* p = world(128, 0, 0);
    float g[8 * 3];
    for (int i = 0; i < 8; i++) { g[i * 3] = (i & 1) ? 20 : -20; g[i * 3 + 1] = (i & 2) ? 0 : -1; g[i * 3 + 2] = (i & 4) ? 20 : -20; }
    uint32_t gid;
    sg_physics_hull_info gi;
    CHECK(sg_physics_add_hull(p, g, 8, 3, &gid, &gi));
    float q0[4] = { 0, 0, 0, 1 };
    sg_physics_hull_info ci, ri;
    uint32_t cid = cube_hull(p, 0.4f, q0, &ci);
    uint32_t rid = rock_hull(p, 0.5f, 1.4f, 0.6f, 1.0f, &ri);
    float v[12] = { 6, 0, -4, 14, 0, -4, 14, 0, 4, 6, 0, 4 };
    uint32_t idx[6] = { 0, 2, 1, 0, 3, 2 }, mesh;
    CHECK(sg_physics_add_mesh(p, v, 4, 3, idx, 2, &mesh));
    sg_physics_body_desc b[12];
    int n = 0;
    b[n] = hull_body(gid, &gi, 0, 0, 0); b[n].type = SG_PHYSICS_STATIC; n++;            /* hull ground, top y = 0 */
    sg_physics_body_desc_defaults(&b[n]); b[n].type = SG_PHYSICS_STATIC; b[n].shape = SG_PHYSICS_MESH; b[n].mesh_id = mesh; b[n].position[1] = 0.001f; n++;
    b[n++] = hull_body(cid, &ci, -3, 1.0f, 0);
    b[n++] = hull_body(rid, &ri, 0, 1.5f, 0);
    b[n++] = dyn(SG_PHYSICS_SPHERE, 3, 1.0f, 0, 0.3f, 0, 0);
    b[n] = dyn(SG_PHYSICS_CAPSULE, -6, 1.0f, 2, 0.25f, 0.4f, 0); quat_axis(1, 0, 0, 1.5707963f, b[n].rotation); n++;
    b[n++] = dyn(SG_PHYSICS_BOX, 3, 2.0f, 3, 0.3f, 0.3f, 0.3f);
    b[n++] = hull_body(cid, &ci, 10, 1.0f, 0);   /* on the triangle mesh */
    b[n++] = hull_body(rid, &ri, -3, 3.0f, 0);   /* lands on the hull cube */
    CHECK(sg_physics_set_bodies(p, b, (uint32_t)n));
    steps(p, 300);
    body cube = get(p, 2), rock = get(p, 3), sph = get(p, 4), cap = get(p, 5), box = get(p, 6), meshcube = get(p, 7), rock2 = get(p, 8);
    int sane = 1;
    for (int i = 2; i < n; i++) { body s = get(p, (uint32_t)i); if (!(BY(s) > 0.0f && BY(s) < 5.0f) || isnan(BX(s))) sane = 0; }
    /* rock resting height = its lowest support below the centroid along -Y in its current pose: just check it's on the ground */
    int ok = fabsf(BY(cube) - 0.4f) < 0.03f && fabsf(BY(sph) - 0.3f) < 0.03f && fabsf(BY(cap) - 0.25f) < 0.03f &&
             fabsf(BY(box) - 0.3f) < 0.03f && fabsf(BY(meshcube) - 0.4f) < 0.03f && BY(rock) > 0.1f && BY(rock) < 0.8f &&
             vlen(&rock.f[BO_VEL]) < 0.05f && BY(rock2) > 0.8f && sane;
    result("hull_mix", ok, "hull cube y=%.3f (0.4) sphere y=%.3f (0.3) capsule y=%.3f (0.25) box y=%.3f (0.3) on hull ground; hull on mesh y=%.3f (0.4); "
           "rock y=%.3f |v|=%.4f; rock on cube y=%.3f", BY(cube), BY(sph), BY(cap), BY(box), BY(meshcube), BY(rock), vlen(&rock.f[BO_VEL]), BY(rock2));
    /* raycast / overlap on hulls */
    qry_rec qs[3] = { ray(-3, 10, 0, 0, -1, 0, 20), ray(0, 10, 0, 0, -1, 0, 20), ray(20, 10, 15, 0, -1, 0, 20) };
    memset(&qs[2], 0, sizeof qs[2]); qs[2].head[0] = SGP_QUERY_SPHERE_OVERLAP; qs[2].head[1] = SGP_NONE;
    qs[2].a[0] = -3; qs[2].a[1] = 0.4f; qs[2].a[2] = 0; qs[2].a[3] = 0.05f;
    res_rec rr[3];
    CHECK(sg_physics_query_immediate(p, qs, 3, rr));
    int q_ok = rr[0].head[1] == 8 && rr[1].head[1] == 3 && rr[2].head[0] >= 1 && rr[2].ids[0] == 2;
    result("hull_queries", q_ok, "ray down at x=-3 hits body %d (stacked rock, 8) d=%.3f; at x=0 hits %d (rock, 3) d=%.3f; overlap in hull cube: count=%u first=%d",
           (int)rr[0].head[1], rr[0].b[3], (int)rr[1].head[1], rr[1].b[3], rr[2].head[0], (int)rr[2].ids[0]);
    sg_physics_destroy(p);
}

static void test_hull_pile(void)
{
    /* 400 rocks of 3 shapes into a pile: must settle without explosions */
    sg_physics* p = world(512, 0, 0);
    sg_physics_hull_info hi[3];
    uint32_t id[3] = { rock_hull(p, 0.35f, 1.2f, 0.8f, 1.0f, &hi[0]), rock_hull(p, 0.3f, 1.0f, 1.0f, 1.0f, &hi[1]), rock_hull(p, 0.3f, 1.6f, 0.5f, 0.9f, &hi[2]) };
    sg_physics_body_desc* b = calloc(401, sizeof *b);
    b[0] = ground_box();
    for (int i = 0; i < 400; i++) {
        int k = i % 3;
        b[1 + i] = hull_body(id[k], &hi[k], (float)(i % 10) * 0.8f - 4, 0.6f + (float)(i / 100) * 0.9f, (float)((i / 10) % 10) * 0.8f - 4);
    }
    CHECK(sg_physics_set_bodies(p, b, 401));
    free(b);
    steps(p, 480);
    float* all = malloc(400 * SGP_BODY_FLOATS * 4);
    CHECK(sg_physics_read_bodies(p, 1, 400, all));
    float maxv = 0, miny = 1e9f, maxy = -1e9f;
    int nan = 0;
    for (int i = 0; i < 400; i++) {
        float* f = &all[i * SGP_BODY_FLOATS];
        if (isnan(f[0]) || isnan(f[1])) nan++;
        maxv = fmaxf(maxv, vlen(&f[BO_VEL]));
        miny = fminf(miny, f[1]);
        maxy = fmaxf(maxy, f[1]);
    }
    free(all);
    sg_physics_stats st;
    sg_physics_get_stats(p, &st);
    result("hull_pile400", !nan && maxv < 0.5f && miny > 0.05f && maxy < 4.0f, "nan=%d max |v|=%.3f m/s after 8 s, y range %.2f..%.2f, awake=%u contacts=%u",
           nan, maxv, miny, maxy, st.bodies_awake, st.contacts);
    sg_physics_destroy(p);
}

/* ------------------------------------------------------------------ compounds */
static sg_physics_compound_child cchild(uint32_t shape, float x, float y, float z, float a, float b, float c)
{
    sg_physics_compound_child k;
    memset(&k, 0, sizeof k);
    k.shape = shape;
    k.position[0] = x; k.position[1] = y; k.position[2] = z;
    k.rotation[3] = 1;
    k.dims[0] = a; k.dims[1] = b; k.dims[2] = c;
    return k;
}

static sg_physics_body_desc compound_body(uint32_t id, const sg_physics_compound_info* ci, float x, float y, float z)
{
    sg_physics_body_desc d;
    sg_physics_body_desc_defaults(&d);
    d.shape = SG_PHYSICS_COMPOUND;
    d.mesh_id = id;
    d.position[0] = x + ci->centroid[0]; d.position[1] = y + ci->centroid[1]; d.position[2] = z + ci->centroid[2];
    memcpy(d.rotation, ci->rotation, 16);
    memcpy(d.entity_offset, ci->centroid, 12);
    memcpy(d.entity_rotation, ci->rotation, 16);
    return d;
}

/* body centre -> input-frame origin (undo the principal-frame placement) */
static void entity_origin(const body* s, const sg_physics_compound_info* ci, float out[3])
{
    float inv[4] = { -ci->rotation[0], -ci->rotation[1], -ci->rotation[2], ci->rotation[3] }, er[4], off[3];
    const float* q = &s->f[BO_ROT];
    er[0] = q[3] * inv[0] + inv[3] * q[0] + (q[1] * inv[2] - q[2] * inv[1]);
    er[1] = q[3] * inv[1] + inv[3] * q[1] + (q[2] * inv[0] - q[0] * inv[2]);
    er[2] = q[3] * inv[2] + inv[3] * q[2] + (q[0] * inv[1] - q[1] * inv[0]);
    er[3] = q[3] * inv[3] - (q[0] * inv[0] + q[1] * inv[1] + q[2] * inv[2]);
    rot(er, ci->centroid, off);
    for (int k = 0; k < 3; k++) out[k] = s->f[BO_POS + k] - off[k];
}

static void test_compounds(void)
{
    sg_physics* p = world(64, 0, 0);
    /* table: 2 x 0.2 x 1.2 top at y 0.9, four 0.16 x 0.8 legs; input origin at the floor under the centre */
    sg_physics_compound_child tab[5] = {
        cchild(SG_PHYSICS_BOX, 0, 0.9f, 0, 1.0f, 0.1f, 0.6f),
        cchild(SG_PHYSICS_BOX, -0.9f, 0.4f, -0.5f, 0.08f, 0.4f, 0.08f), cchild(SG_PHYSICS_BOX, 0.9f, 0.4f, -0.5f, 0.08f, 0.4f, 0.08f),
        cchild(SG_PHYSICS_BOX, -0.9f, 0.4f, 0.5f, 0.08f, 0.4f, 0.08f), cchild(SG_PHYSICS_BOX, 0.9f, 0.4f, 0.5f, 0.08f, 0.4f, 0.08f),
    };
    uint32_t tid;
    sg_physics_compound_info ti;
    CHECK(sg_physics_add_compound(p, tab, 5, &tid, &ti));
    /* hammer: capsule handle + box head (centre of mass near the head) */
    sg_physics_compound_child ham[2] = { cchild(SG_PHYSICS_CAPSULE, 0, 0.4f, 0, 0.04f, 0.4f, 0), cchild(SG_PHYSICS_BOX, 0, 0.86f, 0, 0.15f, 0.06f, 0.06f) };
    uint32_t hid;
    sg_physics_compound_info hci;
    CHECK(sg_physics_add_compound(p, ham, 2, &hid, &hci));
    /* rock + ball: hull child and sphere child */
    sg_physics_hull_info ri;
    uint32_t rk = rock_hull(p, 0.3f, 1.2f, 0.8f, 1.0f, &ri);
    sg_physics_compound_child rb[2];
    rb[0] = cchild(SG_PHYSICS_HULL, ri.centroid[0], ri.centroid[1], ri.centroid[2], 0, 0, 0);
    memcpy(rb[0].rotation, ri.rotation, 16);
    rb[0].hull_id = rk;
    rb[1] = cchild(SG_PHYSICS_SPHERE, 0.45f, 0, 0, 0.2f, 0, 0);
    uint32_t rbid;
    sg_physics_compound_info rbi;
    CHECK(sg_physics_add_compound(p, rb, 2, &rbid, &rbi));

    sg_physics_body_desc b[8];
    b[0] = ground_box();
    b[1] = compound_body(tid, &ti, 0, 0.3f, 0);      /* table, dropped from 0.3 m */
    b[2] = compound_body(tid, &ti, 0, 1.3f, 0);      /* second table, lands on the first (its top is 1.0) */
    b[3] = compound_body(hid, &hci, 4, 0.5f, 0);     /* hammer, tilted 0.3 rad: falls over and lies down */
    {
        float tilt[4], c[3], q2[4];
        quat_axis(0, 0, 1, 0.3f, tilt);
        rot(tilt, hci.centroid, c);
        b[3].position[0] = 4 + c[0]; b[3].position[1] = 0.5f + c[1]; b[3].position[2] = c[2];
        q2[0] = tilt[3] * hci.rotation[0] + hci.rotation[3] * tilt[0] + (tilt[1] * hci.rotation[2] - tilt[2] * hci.rotation[1]);
        q2[1] = tilt[3] * hci.rotation[1] + hci.rotation[3] * tilt[1] + (tilt[2] * hci.rotation[0] - tilt[0] * hci.rotation[2]);
        q2[2] = tilt[3] * hci.rotation[2] + hci.rotation[3] * tilt[2] + (tilt[0] * hci.rotation[1] - tilt[1] * hci.rotation[0]);
        q2[3] = tilt[3] * hci.rotation[3] - (tilt[0] * hci.rotation[0] + tilt[1] * hci.rotation[1] + tilt[2] * hci.rotation[2]);
        memcpy(b[3].rotation, q2, 16);
    }
    b[4] = compound_body(rbid, &rbi, -4, 1.0f, 0);
    CHECK(sg_physics_set_bodies(p, b, 5));
    steps(p, 360);
    body t1 = get(p, 1), t2 = get(p, 2), hm = get(p, 3), r2 = get(p, 4);
    float o1[3], o2[3];
    entity_origin(&t1, &ti, o1);
    entity_origin(&t2, &ti, o2);
    float mass = 1.0f / t1.f[BO_INVMASS];
    float vol = 2 * 0.2f * 1.2f + 4 * 0.16f * 0.8f * 0.16f;
    int ok_t = fabsf(o1[1]) < 0.03f && fabsf(o2[1] - 1.0f) < 0.03f && fabsf(o1[0]) < 0.05f && fabsf(mass - 1000 * vol) < 1.0f;
    int ok_h = vlen(&hm.f[BO_VEL]) < 0.05f && BY(hm) > 0.03f && BY(hm) < 0.2f;   /* lying on the ground */
    int ok_r = vlen(&r2.f[BO_VEL]) < 0.05f && BY(r2) > 0.1f && BY(r2) < 0.6f;
    result("compound_bodies", ok_t && ok_h && ok_r,
           "table origin y=%.3f (0) x=%.3f mass=%.1f kg (%.1f); stacked table y=%.3f (1.0); hammer centre y=%.3f |v|=%.3f (lying); rock+ball y=%.3f |v|=%.3f",
           o1[1], o1[0], mass, 1000 * vol, o2[1], BY(hm), vlen(&hm.f[BO_VEL]), BY(r2), vlen(&r2.f[BO_VEL]));
    /* a ray at y = 0.2 along +x hits the first table's front-left leg (x = -0.98) */
    qry_rec q = ray(-5, 0.2f, -0.5f, 1, 0, 0, 20);
    res_rec rr;
    CHECK(sg_physics_query_immediate(p, &q, 1, &rr));
    result("compound_raycast", rr.head[0] == 1 && rr.head[1] == 1 && fabsf(rr.b[3] - (5 - 0.98f)) < 0.05f && rr.head[3] >= 1 && rr.head[3] <= 4,
           "hit body %d child %u d=%.3f (%.3f)", (int)rr.head[1], rr.head[3], rr.b[3], 5 - 0.98f);
    sg_physics_destroy(p);
}

/* ------------------------------------------------------------------ query benchmark */
static double step_gpu_ms(sg_physics* p, int n, const qry_rec* q, uint32_t nq)
{
    double sum = 0;
    int got = 0;
    sg_physics_stats st;
    for (int i = 0; i < n; i++) {
        if (nq) CHECK(sg_physics_push_queries(p, q, nq));
        steps(p, 1);
        if (sg_physics_get_stats(p, &st) == SG_OK && i >= 5) { sum += st.gpu_ms; got++; }
    }
    return got ? sum / got : 0;
}

/* CPU reference: ray vs axis-aligned unit boxes / spheres of the bench field and the ground slab */
static float cpu_ray_field(const float o[3], const float d[3], float tmax, uint32_t n, int* body)
{
    float best = tmax + 1;
    *body = -1;
    for (uint32_t i = 0; i < n; i++) {
        float cx = ((float)(i % 128) - 64) * 2, cy = 0.5f, cz = ((float)(i / 128) - 64) * 2, t;
        if (i % 3 == 0) {
            float m[3] = { o[0] - cx, o[1] - cy, o[2] - cz }, bb = m[0] * d[0] + m[1] * d[1] + m[2] * d[2], cc = m[0] * m[0] + m[1] * m[1] + m[2] * m[2] - 0.25f;
            float disc = bb * bb - cc;
            if (disc < 0) continue;
            t = cc <= 0 ? 0.0f : -bb - sqrtf(disc);   /* inside = hit at 0, like the GPU */
            if (t < 0) continue;
        } else {
            float tn = 0, tf = 1e30f, lo[3] = { cx - 0.5f, cy - 0.5f, cz - 0.5f }, hi[3] = { cx + 0.5f, cy + 0.5f, cz + 0.5f };
            int miss = 0;
            for (int k = 0; k < 3 && !miss; k++) {
                if (fabsf(d[k]) < 1e-12f) { if (o[k] < lo[k] || o[k] > hi[k]) miss = 1; continue; }
                float t0 = (lo[k] - o[k]) / d[k], t1 = (hi[k] - o[k]) / d[k];
                if (t0 > t1) { float s = t0; t0 = t1; t1 = s; }
                tn = fmaxf(tn, t0); tf = fminf(tf, t1);
                if (tn > tf) miss = 1;
            }
            if (miss) continue;
            t = tn;
        }
        if (t < best) { best = t; *body = (int)(1 + i); }
    }
    if (d[1] < 0) { float tg = (0 - o[1]) / d[1]; if (tg >= 0 && tg < best) { best = tg; *body = 0; } }
    return best;
}

static void test_query_bench(void)
{
    /* 16384 static boxes on a 128 x 128 grid (2 m spacing) + 1000 random queries per step */
    const uint32_t n = 16384;
    sg_physics_desc d;
    sg_physics_desc_defaults(&d);
    d.max_bodies = n + 8;
    d.max_queries = 2048;
    sg_physics* p = world_desc(&d);
    sg_physics_body_desc* b = calloc(n + 1, sizeof *b);
    b[0] = ground_box();
    b[0].dims[0] = b[0].dims[2] = 140;
    for (uint32_t i = 0; i < n; i++) {
        b[1 + i] = dyn(i % 3 == 0 ? SG_PHYSICS_SPHERE : SG_PHYSICS_BOX, ((float)(i % 128) - 64) * 2, 0.5f, ((float)(i / 128) - 64) * 2, 0.5f, 0.5f, 0.5f);
        b[1 + i].type = SG_PHYSICS_STATIC;
    }
    CHECK(sg_physics_set_bodies(p, b, n + 1));
    free(b);
    qry_rec* q = calloc(2000, sizeof *q);
    uint32_t seed = 7;
    for (int i = 0; i < 2000; i++) {
        seed = seed * 1664525u + 1013904223u; float x = ((float)(seed >> 8) / 16777216.0f - 0.5f) * 250;
        seed = seed * 1664525u + 1013904223u; float z = ((float)(seed >> 8) / 16777216.0f - 0.5f) * 250;
        if (i < 1000) q[i] = ray(x, 20, z, 0.1f, -1, 0.05f, 50);   /* short-ish rays down */
        else q[i] = ray(x, 0.5f, z, 1, 0, 0.3f, 60);                /* horizontal rays through the field */
    }
    double base = step_gpu_ms(p, 30, NULL, 0);
    double down = step_gpu_ms(p, 30, q, 1000) - base;
    double horiz = step_gpu_ms(p, 30, q + 1000, 1000) - base;
    /* every accelerated answer equals the CPU brute force */
    res_rec* rr = calloc(1000, sizeof *rr);
    int bad = 0;
    for (int set = 0; set < 2; set++) {
        CHECK(sg_physics_push_queries(p, q + set * 1000, 1000));
        VkCommandBuffer cmd;
        CHECK(sg_immediate_begin(g_ctx, &cmd));
        sg_physics_record_queries(p, cmd);
        CHECK(sg_immediate_end(g_ctx, cmd));
        CHECK(sg_physics_read_query_results(p, 0, 1000, rr));
        for (int i = 0; i < 1000; i++) {
            const qry_rec* qq = &q[set * 1000 + i];
            float dl = sqrtf(qq->b[0] * qq->b[0] + qq->b[1] * qq->b[1] + qq->b[2] * qq->b[2]), dn[3] = { qq->b[0] / dl, qq->b[1] / dl, qq->b[2] / dl };
            int eb;
            float et = cpu_ray_field(qq->a, dn, qq->a[3], n, &eb);
            int gh = rr[i].head[0] != 0;
            int same = eb < 0 ? !gh : (gh && (int)rr[i].head[1] == eb && fabsf(rr[i].b[3] - et) < 1e-3f);
            if (!same) { if (bad < 4) printf("  mismatch ray %d: gpu hit=%d body=%d d=%.4f, cpu body=%d d=%.4f\n", set * 1000 + i, gh, (int)rr[i].head[1], rr[i].b[3], eb, et); bad++; }
        }
    }
    free(rr);
    result("query_grid_exact", bad == 0, "%d of 2000 accelerated raycasts differ from a CPU brute force", bad);
    res_rec r[4];
    CHECK(sg_physics_read_query_results(p, 0, 4, r));
    printf("  query bench: step %.3f ms, +1000 down rays %.3f ms, +1000 horizontal 60 m rays %.3f ms (hit=%u body=%d)\n", base, down, horiz, r[0].head[0], (int)r[0].head[1]);
    result("query_bench", down < 2.0 && horiz < 4.0, "16384 bodies: 1000 downward rays %.3f ms, 1000 horizontal 60 m rays %.3f ms per step", down, horiz);
    free(q);
    sg_physics_destroy(p);
}

/* ------------------------------------------------------------------ island sleep */
static void test_islands(void)
{
    sg_physics* p = world(64, 0, 0);
    sg_physics_body_desc b[12];
    b[0] = ground_box();
    for (int i = 0; i < 10; i++) b[1 + i] = dyn(SG_PHYSICS_BOX, 0, 0.5f + i, 0, 0.5f, 0.5f, 0.5f);
    CHECK(sg_physics_set_bodies(p, b, 11));
    /* run until the first box sleeps, then check the whole stack sleeps in the same step */
    int first = -1, spread = 0;
    float cmin = 0, cmax = 0;
    for (int s = 0; s < 600 && first < 0; s++) {
        steps(p, 1);
        cmin = 1e9f; cmax = -1;
        for (int i = 1; i <= 10; i++) { body x = get(p, (uint32_t)i); cmin = fminf(cmin, x.f[BO_SLEEP]); cmax = fmaxf(cmax, x.f[BO_SLEEP]); }
        if (cmax >= 30) { first = s; spread = cmin < 30; }
    }
    /* wake: shove the top box; the bottom box must wake within a few steps */
    float imp[4] = { 2000, 0, 0, 0 }, at[4] = { 0, 0, 0, 1 };
    push_cmd(p, SGP_CMD_APPLY_IMPULSE, 10, imp, at);
    int woke = -1;
    for (int s = 0; s < 10 && woke < 0; s++) {
        steps(p, 1);
        body bottom = get(p, 1);
        if (bottom.f[BO_SLEEP] < 30) woke = s + 1;
    }
    result("island_sleep", first > 0 && !spread && cmax - cmin < 1 && woke > 0 && woke <= 6,
           "stack slept together at step %d (counters %.0f..%.0f); impulse on the top woke the bottom after %d step(s)", first, cmin, cmax, woke);
    sg_physics_destroy(p);
}

/* ------------------------------------------------------------------ main */
static int want(int argc, char** argv, const char* name)
{
    if (argc <= 2) return 1;
    for (int i = 2; i < argc; i++) if (strcmp(argv[i], name) == 0 || (argv[i][0] == '+' && strstr(name, argv[i] + 1))) return 1;
    return 0;
}

int main(int argc, char** argv)
{
    if (argc < 2) { fprintf(stderr, "usage: physics_test <native dir> [test ...]\n"); return 2; }
    g_native = argv[1];
    char path[1024];
    snprintf(path, sizeof path, "%s/shaders/physics/sgpu_physics.glsl", g_native);
    FILE* f = fopen(path, "rb");
    if (!f) { fprintf(stderr, "can't read %s\n", path); return 2; }
    size_t n = fread(g_glsl_include, 1, sizeof g_glsl_include - 1, f);
    g_glsl_include[n] = 0;
    fclose(f);

    char tool[1024];
    snprintf(tool, sizeof tool, "%s/.toolchain", g_native);
    char cache[1024];
    snprintf(cache, sizeof cache, "%s/build/tests/physics/cache", g_native);
    sg_context_desc cd = { .size = sizeof cd, .flags = SG_CONTEXT_VALIDATION | SG_CONTEXT_HEADLESS, .log = log_fn,
                           .tool_dir = tool, .cache_dir = cache };
    CHECK(sg_context_create(&cd, &g_ctx));
    printf("device: %s\n", sg_context_device_name(g_ctx));

    {
        sg_physics* p = world(16, 0, 0);
        printf("kernels: %s\n", sg_physics_shader_source(p));
        sg_physics_destroy(p);
    }

    if (want(argc, argv, "layout")) test_layout();
    if (want(argc, argv, "freefall")) { test_freefall(0); test_freefall(1); }
    if (want(argc, argv, "sphere_rest")) test_sphere_rest();
    if (want(argc, argv, "stack")) { test_stack(0, 10, 10); test_stack(1, 10, 10); }
    if (want(argc, argv, "pyramid")) { int rows = getenv("PHYS_ROWS") ? atoi(getenv("PHYS_ROWS")) : 20; test_pyramid(0, rows); test_pyramid(1, rows); }
    if (want(argc, argv, "restitution")) test_restitution();
    if (want(argc, argv, "contact_events")) { test_contact_events(0); test_contact_events(1); }
    if (want(argc, argv, "command_semantics")) test_command_semantics();
    if (want(argc, argv, "friction")) test_friction();
    if (want(argc, argv, "joints")) { test_joint_chain(); test_ragdoll(); test_chain_slope(); }
    if (want(argc, argv, "commands")) test_commands();
    if (want(argc, argv, "raycast")) test_raycast();
    if (want(argc, argv, "mesh")) test_mesh_ground();
    if (want(argc, argv, "kinematic")) test_kinematic();
    if (want(argc, argv, "sleep")) test_sleep_wake();
    if (want(argc, argv, "export")) test_export();
    if (want(argc, argv, "voxels")) test_voxels();
    if (want(argc, argv, "ccd")) test_ccd();
    if (want(argc, argv, "hulls")) { test_hull_build(); test_hull_stack(); test_hull_mix(); test_hull_pile(); }
    if (want(argc, argv, "compounds")) test_compounds();
    if (want(argc, argv, "query_bench")) test_query_bench();
    if (want(argc, argv, "islands")) test_islands();
    if (want(argc, argv, "stress")) { test_stress(16384, 0); test_stress(16384, 1); }
    for (int i = 2; i < argc; i++) {   /* opt-in benchmarks: "wall" = 4k..32k bricks, both solvers, "wall=N" one size */
        if (strcmp(argv[i], "wall") == 0) {
            static const uint32_t sizes[] = { 4096, 16384, 32768 };
            for (int s = 0; s < 3; s++) { test_wall(sizes[s], 0); test_wall(sizes[s], 1); }
        } else if (strncmp(argv[i], "wall=", 5) == 0) {
            uint32_t n = (uint32_t)atoi(argv[i] + 5);
            if (!getenv("PHYS_DENSE_SOLVER") || atoi(getenv("PHYS_DENSE_SOLVER")) == 0) test_wall(n, 0);
            if (!getenv("PHYS_DENSE_SOLVER") || atoi(getenv("PHYS_DENSE_SOLVER")) == 1) test_wall(n, 1);
        }
    }
    for (int i = 2; i < argc; i++) {   /* opt-in benchmark: "dense" = 1k..16k with both solvers, "dense=N" one size */
        if (strcmp(argv[i], "dense") == 0) {
            static const uint32_t sizes[] = { 1024, 4096, 8192, 16384 };
            for (int s = 0; s < 4; s++) { test_dense(sizes[s], 0); test_dense(sizes[s], 1); }
        } else if (strncmp(argv[i], "dense=", 6) == 0) {
            uint32_t n = (uint32_t)atoi(argv[i] + 6);
            if (!getenv("PHYS_DENSE_SOLVER") || atoi(getenv("PHYS_DENSE_SOLVER")) == 0) test_dense(n, 0);
            if (!getenv("PHYS_DENSE_SOLVER") || atoi(getenv("PHYS_DENSE_SOLVER")) == 1) test_dense(n, 1);
        }
    }

    uint32_t verr = sg_context_validation_error_count(g_ctx);
    sg_context_destroy(g_ctx);
    printf("validation errors: %u\n", verr);
    if (verr) g_failed++;
    printf("%s (%d failed)\n", g_failed ? "FAILED" : "ALL PASSED", g_failed);
    return g_failed ? 1 : 0;
}
