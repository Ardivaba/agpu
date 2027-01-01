/* compile.c — GLSL (glslang) and HLSL (dxc) to SPIR-V through a content-hashed cache. */
#include "core.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>

#ifdef __EMSCRIPTEN__
/* the web playground: which cache entry is a program's SPIR-V (web/compat/tools_web.c; the page shows a type's WGSL) */
void sgw_program_compiled(const char* name, const char* stage, const char* spv_path);
#endif

#define GLSLANG_ARGS "-V --target-env vulkan1.3"
#define DXC_ARGS     "-spirv -fspv-target-env=vulkan1.3 -HV 2021 -O3"
#define CACHE_VERSION "sgpu-spirv-1"

void sg_spirv_free(sg_spirv* s)
{
    if (!s) return;
    free(s->words);
    s->words = NULL;
    s->bytes = 0;
}

sg_result sg_spirv_load_file(const char* path, sg_spirv* out)
{
    size_t size = 0;
    char* data = sg_read_file(path, &size);
    if (!data) return sg_fail(SG_ERROR_IO, "can't read %s", path);
    if (size < 20 || (size & 3) || *(uint32_t*)data != 0x07230203) {
        free(data);
        return sg_fail(SG_ERROR_IO, "%s is not SPIR-V", path);
    }
    out->words = (uint32_t*)data;
    out->bytes = size;
    return SG_OK;
}

bool sg_find_tool(const char* tool_dir, const char* name, char* out, size_t cap)
{
    if (!tool_dir || !tool_dir[0] || sg_baked_only()) return false;
    const char* sub[] = { "", "glslang/bin/", "dxc/bin/x64/", "bin/", "bin/x64/", "zig/" };
#ifdef _WIN32
    const char* exe = ".exe";
#else
    const char* exe = "";
#endif
    for (size_t i = 0; i < sizeof sub / sizeof *sub; i++) {
        char rel[256];
        snprintf(rel, sizeof rel, "%s%s%s", sub[i], name, exe);
        sg_path_join(out, cap, tool_dir, rel);
        if (sg_file_exists(out)) return true;
    }
    return false;
}

static void append_diag(char** diagnostics, const char* text)
{
    if (!diagnostics || !text || !text[0]) return;
    sg_str s = { 0 };
    if (*diagnostics) sg_str_append(&s, *diagnostics);
    sg_str_append(&s, text);
    if (s.len && s.data[s.len - 1] != '\n') sg_str_append(&s, "\n");
    free(*diagnostics);
    *diagnostics = sg_str_take(&s);
}

/* The GLSL cache key hashes the source without its #line directives and whole-line // comments: glslang emits no
   line or comment information into SPIR-V without -g (GLSLANG_ARGS), so they only shape diagnostics, and failed
   compiles are never cached. Inserting a line into a shared helper's file renumbers the copies of it in every
   generated program, and a doc comment edit changes GPU#'s //@ metadata lines; they keep their cached SPIR-V. Sources
   naming __LINE__ / __FILE__ hash every line. */
static uint64_t hash_glsl_source(const char* source, uint64_t key)
{
    if (strstr(source, "__LINE__") || strstr(source, "__FILE__")) return sg_hash64(source, strlen(source), key);
    const char* p = source;
    while (*p) {
        const char* e = strchr(p, '\n');
        size_t n = e ? (size_t)(e - p) + 1 : strlen(p);
        const char* q = p;
        while (*q == ' ' || *q == '\t') q++;
        bool skip = false;
        if (*q == '#') {
            const char* d = q + 1;
            while (*d == ' ' || *d == '\t') d++;
            skip = strncmp(d, "line", 4) == 0 && (d[4] == ' ' || d[4] == '\t');
        } else if (q[0] == '/' && q[1] == '/') {
            /* a whole-line // comment (generated metadata, doc text), unless a final backslash splices the next line in */
            size_t m = n;
            while (m && (p[m - 1] == '\n' || p[m - 1] == '\r')) m--;
            skip = !m || p[m - 1] != '\\';
        }
        if (!skip) key = sg_hash64(p, n, key);
        p += n;
    }
    return key;
}

static bool compile_trace(void)
{
    const char* t = getenv("SGPU_COMPILE_TRACE");
    return t && t[0] == '1';
}

static bool keep_o_policy(void)
{
    const char* v = getenv("SGPU_COMPILE_KEEP_O");
    return v && v[0] == '1';
}

/* sgpu.optimised: the components whose programs keep the -O module though it is larger. Plain, a program with more values
   alive than the card has registers spills the rest into scratch memory, and the card sets scratch aside for all its
   lanes at once, as much as the neediest program wants (an RX 9070 XT: 128 KB a byte; one screen held 394 MB). -O keeps
   fewer alive. It costs the driver up to twice the time at a first start, so a project names the few that need it. */
static char     g_optimised[64][96];
static uint32_t g_optimised_count;
void sg_compile_optimised(const char* component)
{
    if (!component) { g_optimised_count = 0; return; }
    for (uint32_t i = 0; i < g_optimised_count; i++) if (!strcmp(g_optimised[i], component)) return;
    if (g_optimised_count < 64) snprintf(g_optimised[g_optimised_count++], sizeof g_optimised[0], "%s", component);
}
static bool wants_o(const char* debug_name, const char* stage)
{
    if (!g_optimised_count || strcmp(stage, "comp-O")) return false;
    const size_t n = strcspn(debug_name, ".");   /* "Type.Kernel" */
    for (uint32_t i = 0; i < g_optimised_count; i++) if (strlen(g_optimised[i]) == n && !strncmp(g_optimised[i], debug_name, n)) return true;
    return false;
}

static void cache_path(const char* cache_dir, uint64_t key, const char* ext, char* out, size_t cap)
{
    char name[64];
    snprintf(name, sizeof name, "%016llx%s", (unsigned long long)key, ext);
    sg_path_join(out, cap, cache_dir, name);
}

/* Replace every occurrence of `from` in text by `to`. */
static char* replace_all(const char* text, const char* from, const char* to)
{
    sg_str s = { 0 };
    size_t fl = strlen(from);
    const char* p = text;
    const char* hit;
    while (fl && (hit = strstr(p, from)) != NULL) {
        sg_str_appendn(&s, p, (size_t)(hit - p));
        sg_str_append(&s, to);
        p = hit + fl;
    }
    sg_str_append(&s, p);
    return sg_str_take(&s);
}

/* glslang prints the full path of the temp file; show the pass name instead, and drop noise lines. */
static char* clean_glslang_output(const char* out, const char* tmp_path, const char* debug_name)
{
    char* a = replace_all(out, tmp_path, debug_name);
    sg_str s = { 0 };
    const char* p = a;
    while (*p) {
        const char* e = strchr(p, '\n');
        size_t n = e ? (size_t)(e - p) : strlen(p);
        bool skip = n == 0 || (n == 1 && p[0] == '\r');
        /* the first line is the file name glslang echoes; also drop summary chatter */
        if (!skip && (strncmp(p, debug_name, strlen(debug_name)) == 0 && (n == strlen(debug_name) || p[strlen(debug_name)] == '\r'))) skip = true;
        if (!skip && strstr(p, "compilation errors.  No code generated") && strstr(p, "compilation errors.  No code generated") < p + n) skip = true;
        if (!skip && strncmp(p, "SPIR-V is not generated", 23) == 0) skip = true;
        if (!skip) { sg_str_appendn(&s, p, n); sg_str_append(&s, "\n"); }
        p = e ? e + 1 : p + n;
    }
    free(a);
    return sg_str_take(&s);
}

/* ---- what this run needs of the cache: every file read from it or written into it, each once */
static SRWLOCK g_used_lock = SRWLOCK_INIT;
static char** g_used;
static uint32_t g_used_count, g_used_cap;
static uint64_t* g_used_hash;           /* open addressing, 0 = free */
static uint32_t g_used_hash_cap;

void sg_cache_note(const char* path)
{
    if (!path || !path[0]) return;
    uint64_t h = sg_hash64(path, strlen(path), 0x75736564ull) | 1u;
    AcquireSRWLockExclusive(&g_used_lock);
    if ((g_used_count + 1) * 2 > g_used_hash_cap) {
        uint32_t cap = g_used_hash_cap ? g_used_hash_cap * 2 : 2048;
        uint64_t* t = calloc(cap, sizeof *t);
        if (!t) { ReleaseSRWLockExclusive(&g_used_lock); return; }
        for (uint32_t i = 0; i < g_used_hash_cap; i++) if (g_used_hash[i]) { uint32_t k = (uint32_t)(g_used_hash[i] >> 8) & (cap - 1); while (t[k]) k = (k + 1) & (cap - 1); t[k] = g_used_hash[i]; }
        free(g_used_hash);
        g_used_hash = t; g_used_hash_cap = cap;
    }
    uint32_t k = (uint32_t)(h >> 8) & (g_used_hash_cap - 1);
    while (g_used_hash[k] && g_used_hash[k] != h) k = (k + 1) & (g_used_hash_cap - 1);
    if (!g_used_hash[k]) {
        if (g_used_count == g_used_cap) {
            uint32_t cap = g_used_cap ? g_used_cap * 2 : 1024;
            char** p = realloc(g_used, cap * sizeof *p);
            if (!p) { ReleaseSRWLockExclusive(&g_used_lock); return; }
            g_used = p; g_used_cap = cap;
        }
        g_used_hash[k] = h;
        g_used[g_used_count++] = sg_strdup(path);
    }
    ReleaseSRWLockExclusive(&g_used_lock);
}

SG_API int32_t sg_cache_used(uint32_t index, char* out, uint32_t cap)
{
    AcquireSRWLockShared(&g_used_lock);
    int32_t ok = index < g_used_count && out && cap;
    if (ok) snprintf(out, cap, "%s", g_used[index]);
    ReleaseSRWLockShared(&g_used_lock);
    return ok;
}

static sg_result load_cached(const char* path, sg_spirv* out)
{
    if (!sg_file_exists(path)) return SG_ERROR;
    sg_result r = sg_spirv_load_file(path, out);
    if (r == SG_OK) sg_cache_note(path);
    return r;
}

/* ------------------------------------------------------------------ concurrent compiles of one key
 * Passes compile on one thread each (program.c), and two passes (or two shaders of a module) can have identical
 * source, so the same cache key could be compiled twice at once, both runs writing the same .spv. A key now compiles
 * once per process: the others wait for it and load its .spv from the cache. Temp names are unique per call (thread
 * ids are reused). (The "can't replace" failures of cold caches were glslang children inheriting the file handles
 * other threads had open: see sg_run_process and sg_write_file in files.c.) */
static SRWLOCK            g_inflight_lock = SRWLOCK_INIT;
static CONDITION_VARIABLE g_inflight_cv = CONDITION_VARIABLE_INIT;
#define INFLIGHT_MAX 256
static uint64_t g_inflight[INFLIGHT_MAX];
static uint32_t g_inflight_count;
static volatile LONG g_temp_seq;

/* true: the caller compiles key now (inflight_end after); false: another thread just did, look in the cache again */
static bool inflight_begin(uint64_t key)
{
    bool waited = false;
    AcquireSRWLockExclusive(&g_inflight_lock);
    for (;;) {
        bool busy = false;
        for (uint32_t i = 0; i < g_inflight_count && !busy; i++) busy = g_inflight[i] == key;
        if (!busy) break;
        waited = true;
        const char* stall = sg_stall_in("another thread builds this very program", SG_STALL_LONG);
        SleepConditionVariableSRW(&g_inflight_cv, &g_inflight_lock, INFINITE, 0);
        sg_stall_out(stall);
    }
    if (!waited && g_inflight_count < INFLIGHT_MAX) g_inflight[g_inflight_count++] = key;
    ReleaseSRWLockExclusive(&g_inflight_lock);
    return !waited;
}

static void inflight_end(uint64_t key)
{
    AcquireSRWLockExclusive(&g_inflight_lock);
    for (uint32_t i = 0; i < g_inflight_count; i++)
        if (g_inflight[i] == key) { g_inflight[i] = g_inflight[--g_inflight_count]; break; }
    ReleaseSRWLockExclusive(&g_inflight_lock);
    WakeAllConditionVariable(&g_inflight_cv);
}

/* the cache entry, or SG_ERROR when this caller must compile it (then inflight_end(key) once done) */
static sg_result cached_or_claim(const char* spv, uint64_t key, sg_spirv* out)
{
    if (!spv[0]) return SG_ERROR;   /* no cache: nothing to share */
    for (;;) {
        if (load_cached(spv, out) == SG_OK) return SG_OK;
        if (inflight_begin(key)) {
            if (load_cached(spv, out) == SG_OK) { inflight_end(key); return SG_OK; }   /* finished between the two looks */
            return SG_ERROR;
        }
    }
}

/* ------------------------------------------------------------------ the plain module behind a kept -O one
 * A driver can refuse a pipeline of a -O module whose plain module it takes (NVIDIA 565.90: VK_ERROR_UNKNOWN on a
 * compute kernel that spirv-opt had made 1% smaller). So the plain module of every kept -O one stays, in the cache as
 * <key>.plain.spv and here by the -O module's hash, and pipeline.c falls back to it. */
typedef struct plain_pair { uint64_t used; uint32_t* words; size_t bytes; } plain_pair;
static SRWLOCK     g_plain_lock = SRWLOCK_INIT;
static plain_pair* g_plains;
static uint32_t    g_plain_count, g_plain_cap;

static void plain_register(const sg_spirv* used, const sg_spirv* plain)
{
    if (!used || !used->words || !plain || !plain->words) return;
    const uint64_t h = sg_hash64(used->words, used->bytes, 0);
    AcquireSRWLockExclusive(&g_plain_lock);
    for (uint32_t i = 0; i < g_plain_count; i++)
        if (g_plains[i].used == h) { ReleaseSRWLockExclusive(&g_plain_lock); return; }
    if (g_plain_count == g_plain_cap) {
        uint32_t cap = g_plain_cap ? g_plain_cap * 2 : 64;
        plain_pair* p = realloc(g_plains, cap * sizeof *p);
        if (!p) { ReleaseSRWLockExclusive(&g_plain_lock); return; }
        g_plains = p; g_plain_cap = cap;
    }
    uint32_t* w = malloc(plain->bytes);
    if (w) {
        memcpy(w, plain->words, plain->bytes);
        g_plains[g_plain_count++] = (plain_pair){ h, w, plain->bytes };
    }
    ReleaseSRWLockExclusive(&g_plain_lock);
}

bool sg_compile_plain_of(const sg_spirv* used, sg_spirv* plain)
{
    if (!used || !used->words) return false;
    const uint64_t h = sg_hash64(used->words, used->bytes, 0);
    bool found = false;
    AcquireSRWLockShared(&g_plain_lock);
    for (uint32_t i = 0; i < g_plain_count && !found; i++)
        if (g_plains[i].used == h) { plain->words = g_plains[i].words; plain->bytes = g_plains[i].bytes; found = true; }
    ReleaseSRWLockShared(&g_plain_lock);
    return found;
}

/* a cache entry's plain module, when it has one, registered behind the module that was loaded */
static void plain_load(const char* spv, const sg_spirv* used)
{
    if (!spv || strlen(spv) < 4) return;
    char path[1300];
    snprintf(path, sizeof path, "%.*s.plain.spv", (int)(strlen(spv) - 4), spv);
    sg_spirv p = { 0 };
    if (load_cached(path, &p) == SG_OK) { plain_register(used, &p); sg_spirv_free(&p); }
}

/* the compiled words into the cache (best effort: when another writer wins the rename race its file is identical) */
static void cache_store(const char* spv, const sg_spirv* s)
{
    if (spv[0] && sg_write_file(spv, s->words, s->bytes) == SG_OK) sg_cache_note(spv);
}

static sg_result compile_glsl_claimed(const char* tool_dir, const char* cache_dir, const char* spv, uint64_t key, const char* source,
                                      const char* stage, const char* debug_name, sg_spirv* out, char** diagnostics);

/* ------------------------------------------------------------------ asynchronous compiles (sg_compile_async_begin)
 * The code generators compile one program after another, and every compile is a glslang process (two for a "-O"
 * stage), so a cold start was one long serial chain of them, and the driver could start on a pipeline only once the
 * whole chain was done. Between begin and end a cache miss on this thread does not compile: it is queued to a pool of
 * glslang workers (the longest source first: the big pixel programs are the critical path, their driver compile can
 * only start once their SPIR-V exists) and the call returns SG_OK with a pending module, a small marker that names the
 * cache entry. Whoever needs the words (pipeline creation: sg_spirv_resolve) waits for that entry: it takes a compile
 * still queued and runs it itself, or waits for the worker running it. The walk over the programs never stops, so
 * pipelines are queued while glslang runs and the driver starts as soon as each module exists. The compiles are the
 * same commands as before, so the SPIR-V is byte-identical. A failed compile resolves to an error; its caller reruns
 * the walk without async to report the diagnostics as before (sg_compile_async_failures). */
#define PENDING_MAGIC 0x53475046u   /* 'FPGS': never SPIR-V's 0x07230203 */

static _Thread_local bool g_async;

enum { PF_QUEUED, PF_RUNNING, PF_DONE, PF_FAILED };
typedef struct prefetch_job {
    char* tool_dir; char* cache_dir; char* source; char stage[8]; char name[160];
    uint64_t key; size_t len;
} prefetch_job;
typedef struct pf_record { uint64_t key; int state; prefetch_job* job; } pf_record;

static SRWLOCK            g_pf_lock = SRWLOCK_INIT;
static CONDITION_VARIABLE g_pf_cv = CONDITION_VARIABLE_INIT;     /* workers: a job was queued */
static CONDITION_VARIABLE g_pf_done_cv = CONDITION_VARIABLE_INIT; /* resolvers: a compile finished */
static prefetch_job**     g_pf_jobs;                              /* queued, not started */
static uint32_t           g_pf_count, g_pf_cap, g_pf_workers, g_pf_idle, g_pf_running, g_pf_queued, g_pf_failed;
static pf_record*         g_pf_rec;                               /* every key compiled asynchronously by this process */
static uint32_t           g_pf_rec_count, g_pf_rec_cap;

static pf_record* pf_find(uint64_t key)
{
    for (uint32_t i = g_pf_rec_count; i-- > 0;) if (g_pf_rec[i].key == key) return &g_pf_rec[i];
    return NULL;
}

static void pf_job_free(prefetch_job* j)
{
    if (!j) return;
    free(j->tool_dir); free(j->cache_dir); free(j->source); free(j);
}

/* compiles a job taken off the queue (its record is PF_RUNNING) and publishes the result */
static void pf_run(prefetch_job* j)
{
    char spv[1200];
    cache_path(j->cache_dir, j->key, ".spv", spv, sizeof spv);
    sg_spirv out = { 0 };
    sg_result r = SG_OK;
    const double t0 = sg_time_seconds();
    bool compiled = false;
    if (cached_or_claim(spv, j->key, &out) != SG_OK) {   /* (a synchronous caller may have compiled it meanwhile) */
        char* diag = NULL;
        r = compile_glsl_claimed(j->tool_dir, j->cache_dir, spv, j->key, j->source, j->stage, j->name, &out, &diag);
        inflight_end(j->key);
        free(diag);
        compiled = true;
    }
    if (compiled && compile_trace())
        fprintf(stderr, "[compile] async %s (%s) in %.0f ms%s\n", j->name, j->stage, (sg_time_seconds() - t0) * 1000.0,
                r == SG_OK ? "" : " (failed: reported by a synchronous rerun)");
    sg_spirv_free(&out);
    AcquireSRWLockExclusive(&g_pf_lock);
    pf_record* rec = pf_find(j->key);
    if (rec) { rec->state = r == SG_OK ? PF_DONE : PF_FAILED; rec->job = NULL; }
    if (r != SG_OK) g_pf_failed++;
    ReleaseSRWLockExclusive(&g_pf_lock);
    WakeAllConditionVariable(&g_pf_done_cv);
    pf_job_free(j);
}

static DWORD WINAPI pf_worker(void* arg)
{
    (void)arg;
    SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_BELOW_NORMAL);
    AcquireSRWLockExclusive(&g_pf_lock);
    for (;;) {
        while (!g_pf_count) {
            g_pf_idle++;
            /* idle workers leave after a while; a later compile starts new ones */
            BOOL woke = SleepConditionVariableSRW(&g_pf_cv, &g_pf_lock, 30000, 0);
            g_pf_idle--;
            if (!woke && !g_pf_count) { g_pf_workers--; ReleaseSRWLockExclusive(&g_pf_lock); return 0; }
        }
        uint32_t best = 0;   /* the longest source first */
        for (uint32_t i = 1; i < g_pf_count; i++) if (g_pf_jobs[i]->len > g_pf_jobs[best]->len) best = i;
        prefetch_job* j = g_pf_jobs[best];
        g_pf_jobs[best] = g_pf_jobs[--g_pf_count];
        pf_record* rec = pf_find(j->key);
        if (rec) rec->state = PF_RUNNING;
        g_pf_running++;
        ReleaseSRWLockExclusive(&g_pf_lock);
        pf_run(j);
        AcquireSRWLockExclusive(&g_pf_lock);
        g_pf_running--;
        /* pf_run woke the waiters while this worker still counted as running: whoever looked in between
           (sg_compile_async_wait) went back to sleep and has to be woken once more, or it sleeps forever */
        if (!g_pf_count && !g_pf_running) WakeAllConditionVariable(&g_pf_done_cv);
    }
}

static uint32_t pf_max_workers(void)
{
    const char* env = getenv("SGPU_COMPILE_JOBS");
    if (env && env[0]) { int n = atoi(env); return n < 1 ? 1u : n > 32 ? 32u : (uint32_t)n; }
    SYSTEM_INFO info;
    GetSystemInfo(&info);
    uint32_t n = info.dwNumberOfProcessors > 1 ? info.dwNumberOfProcessors - 1 : 1;
    return n > 16 ? 16 : n;
}

/* the pending module of a cache entry: magic, key (2 words), source length, cache path (zero padded) */
static sg_result pending_module(uint64_t key, size_t len, const char* spv, sg_spirv* out)
{
    size_t path = strlen(spv) + 1, bytes = 16 + ((path + 3) & ~(size_t)3);
    out->words = calloc(1, bytes);
    if (!out->words) return sg_fail(SG_ERROR, "out of memory");
    out->words[0] = PENDING_MAGIC;
    out->words[1] = (uint32_t)key;
    out->words[2] = (uint32_t)(key >> 32);
    out->words[3] = len > UINT32_MAX ? UINT32_MAX : (uint32_t)len;
    memcpy(&out->words[4], spv, path);
    out->bytes = bytes;
    return SG_OK;
}

static bool grow(void** arr, uint32_t count, uint32_t* cap, size_t elem)
{
    if (count < *cap) return true;
    uint32_t n = *cap ? *cap * 2 : 64;
    void* p = realloc(*arr, n * elem);
    if (!p) return false;
    *arr = p; *cap = n;
    return true;
}

static sg_result async_queue(const char* tool_dir, const char* cache_dir, const char* spv, uint64_t key, const char* source,
                             const char* stage, const char* debug_name, sg_spirv* out)
{
    const size_t len = strlen(source);
    AcquireSRWLockExclusive(&g_pf_lock);
    pf_record* rec = pf_find(key);
    bool ok = true, queued = false;
    /* queued or running: share it; done (but the caller missed the cache) or failed: compile it again */
    if (!rec || rec->state == PF_DONE || rec->state == PF_FAILED) {
        prefetch_job* j = NULL;
        ok = grow((void**)&g_pf_jobs, g_pf_count, &g_pf_cap, sizeof *g_pf_jobs) &&
             (rec || grow((void**)&g_pf_rec, g_pf_rec_count, &g_pf_rec_cap, sizeof *g_pf_rec)) &&
             (j = calloc(1, sizeof *j)) != NULL;
        if (ok) {
            j->tool_dir = sg_strdup(tool_dir ? tool_dir : ""); j->cache_dir = sg_strdup(cache_dir); j->source = sg_strdup(source);
            snprintf(j->stage, sizeof j->stage, "%s", stage);
            snprintf(j->name, sizeof j->name, "%s", debug_name);
            j->key = key; j->len = len;
            if (!rec) rec = &g_pf_rec[g_pf_rec_count++];
            *rec = (pf_record){ key, PF_QUEUED, j };
            g_pf_jobs[g_pf_count++] = j;
            g_pf_queued++;
            queued = true;
            if (g_pf_idle < g_pf_count && g_pf_workers < pf_max_workers()) {
                HANDLE th = CreateThread(NULL, 0, pf_worker, NULL, 0, NULL);
                if (th) { g_pf_workers++; CloseHandle(th); }
            }
        }
    }
    ReleaseSRWLockExclusive(&g_pf_lock);
    if (queued) WakeConditionVariable(&g_pf_cv);
    if (!ok) return SG_ERROR;   /* out of memory: the caller compiles synchronously */
    return pending_module(key, len, spv, out);
}

void sg_compile_async_begin(void)
{
    g_async = true;
    AcquireSRWLockExclusive(&g_pf_lock);
    g_pf_queued = 0;
    g_pf_failed = 0;
    ReleaseSRWLockExclusive(&g_pf_lock);
}

uint32_t sg_compile_async_end(void)
{
    g_async = false;
    AcquireSRWLockExclusive(&g_pf_lock);
    uint32_t n = g_pf_queued;
    ReleaseSRWLockExclusive(&g_pf_lock);
    if (compile_trace() && n) fprintf(stderr, "[compile] async: %u program(s) queued to the glslang pool\n", n);
    return n;
}

uint32_t sg_compile_async_failures(void)
{
    AcquireSRWLockExclusive(&g_pf_lock);
    uint32_t n = g_pf_failed;
    ReleaseSRWLockExclusive(&g_pf_lock);
    return n;
}

void sg_compile_async_wait(void)
{
    const char* stall = sg_stall_in("programs are being built", SG_STALL_LONG);
    AcquireSRWLockExclusive(&g_pf_lock);
    while (g_pf_count || g_pf_running) SleepConditionVariableSRW(&g_pf_done_cv, &g_pf_lock, INFINITE, 0);
    ReleaseSRWLockExclusive(&g_pf_lock);
    sg_stall_out(stall);
}

bool sg_spirv_pending(const sg_spirv* s) { return s && s->words && s->bytes >= 20 && s->words[0] == PENDING_MAGIC; }

size_t sg_spirv_cost(const sg_spirv* s)
{
    if (!s || !s->words) return 0;
    return sg_spirv_pending(s) ? s->words[3] : s->bytes;
}

bool sg_spirv_ready(const sg_spirv* s)
{
    if (!sg_spirv_pending(s)) return true;
    const uint64_t key = (uint64_t)s->words[1] | ((uint64_t)s->words[2] << 32);
    AcquireSRWLockExclusive(&g_pf_lock);
    pf_record* rec = pf_find(key);
    bool ready = !rec || rec->state == PF_DONE || rec->state == PF_FAILED;
    ReleaseSRWLockExclusive(&g_pf_lock);
    return ready;
}

sg_result sg_spirv_resolve(const sg_spirv* s, sg_spirv* out)
{
    memset(out, 0, sizeof *out);
    if (!sg_spirv_pending(s)) return sg_fail(SG_ERROR_INVALID_ARG, "not a pending module");
    const uint64_t key = (uint64_t)s->words[1] | ((uint64_t)s->words[2] << 32);
    const char* spv = (const char*)&s->words[4];
    prefetch_job* mine = NULL;
    AcquireSRWLockExclusive(&g_pf_lock);
    for (;;) {
        pf_record* rec = pf_find(key);
        if (!rec || rec->state == PF_DONE || rec->state == PF_FAILED) break;
        if (rec->state == PF_QUEUED) {   /* not started: compile it here rather than wait for a worker */
            mine = rec->job;
            for (uint32_t i = 0; i < g_pf_count; i++) if (g_pf_jobs[i] == mine) { g_pf_jobs[i] = g_pf_jobs[--g_pf_count]; break; }
            rec->state = PF_RUNNING;
            g_pf_running++;
            break;
        }
        const char* stall = sg_stall_in("programs are being built", SG_STALL_LONG);
        SleepConditionVariableSRW(&g_pf_done_cv, &g_pf_lock, INFINITE, 0);
        sg_stall_out(stall);
    }
    ReleaseSRWLockExclusive(&g_pf_lock);
    if (mine) {
        pf_run(mine);
        AcquireSRWLockExclusive(&g_pf_lock);
        g_pf_running--;
        ReleaseSRWLockExclusive(&g_pf_lock);
        WakeAllConditionVariable(&g_pf_done_cv);
    }
    if (load_cached(spv, out) != SG_OK) return sg_fail(SG_ERROR_COMPILE, "GLSL compile failed (%016llx)", (unsigned long long)key);
    /* the -O twin, as a synchronous cache hit registers it */
    char alt[1200];
    snprintf(alt, sizeof alt, "%.*s.alt.spv", (int)(strlen(spv) - 4), spv);
    sg_spirv o = { 0 };
    if (load_cached(alt, &o) == SG_OK) { sg_autotune_register(out, &o); sg_spirv_free(&o); }
    plain_load(spv, out);
    return SG_OK;
}

sg_result sg_compile_glsl_ex(const char* tool_dir, const char* cache_dir, const char* source, const char* stage,
                             const char* debug_name, sg_spirv* out, char** diagnostics)
{
    memset(out, 0, sizeof *out);
    if (!source || !stage) return sg_fail(SG_ERROR_INVALID_ARG, "sg_compile_glsl: missing source or stage");
    if (!debug_name) debug_name = "shader";
    /* "frag-O" etc.: also optimise the SPIR-V (glslang -O), keeping it only when that succeeds and is smaller. For
       programs whose output is mostly dead code (shadow/depth coverage variants): -O inlines, so it can grow live code. */
    if (strcmp(stage, "comp") && strcmp(stage, "frag") && strcmp(stage, "vert") &&
        strcmp(stage, "comp-O") && strcmp(stage, "frag-O") && strcmp(stage, "vert-O"))
        return sg_fail(SG_ERROR_INVALID_ARG, "unknown shader stage '%s'", stage);

    uint64_t key = sg_hash64(CACHE_VERSION, strlen(CACHE_VERSION), 0);
    key = sg_hash64(GLSLANG_ARGS, strlen(GLSLANG_ARGS), key);
    key = sg_hash64(stage, strlen(stage), key);
    key = hash_glsl_source(source, key);
    /* SGPU_COMPILE_KEEP_O=1 (A/B): keep the -O module even when it is larger than the unoptimised one. Its own cache
       keys, so the two policies never share cached SPIR-V. */
    if (keep_o_policy() || wants_o(debug_name, stage)) key = sg_hash64("keep-O", 6, key);
    /* -O autotune (autotune.c): <key>.spv is the plain module and <key>.alt.spv the -O one; pipeline.c picks per program */
    const bool tune = strstr(stage, "-O") && sg_autotune_on() && !keep_o_policy() && !wants_o(debug_name, stage);
    if (tune) key = sg_hash64("autotune", 8, key);
    /* SGPU_DUMP_SOURCES=dir: every GLSL text asked for, as <key>.<stage>.glsl with its name on the first line (to see
       why another build of the runtime, the web one, asks for a different key: SGPU_DUMP_MISSES there) */
    {
        const char* dump = getenv("SGPU_DUMP_SOURCES");
        if (dump && dump[0]) {
            char to[1300];
            snprintf(to, sizeof to, "%s/%016llx.%s.glsl", dump, (unsigned long long)key, stage);
            size_t n = strlen(source), h = strlen(debug_name) + 5;
            char* text = malloc(n + h + 1);
            if (text) { snprintf(text, h + 1, "// %s\n", debug_name); memcpy(text + strlen(text), source, n + 1); sg_write_file(to, text, strlen(text)); free(text); }
        }
    }

    /* Optional progress for diagnosing slow driver pipeline creation after GLSL compilation. A cache hit
       still prints the shader name, so the last entry identifies the pipeline currently being built. */
    const char* trace = getenv("SGPU_COMPILE_TRACE");
    if (trace && trace[0] == '1') {
        fprintf(stderr, "[compile] %s (%s, %016llx)\n", debug_name, stage, (unsigned long long)key);
        fflush(stderr);
    }

    char spv[1200] = { 0 };
    if (cache_dir && cache_dir[0]) cache_path(cache_dir, key, ".spv", spv, sizeof spv);
    if (g_async && spv[0] && !sg_pipeline_dump_on() && !sg_file_exists(spv) &&
        async_queue(tool_dir, cache_dir, spv, key, source, stage, debug_name, out) == SG_OK)
        return SG_OK;
    if (cached_or_claim(spv, key, out) == SG_OK) {
#ifdef __EMSCRIPTEN__
        sgw_program_compiled(debug_name, stage, spv);
#endif
        plain_load(spv, out);
        if (tune) {
            char alt[1200];
            cache_path(cache_dir, key, ".alt.spv", alt, sizeof alt);
            sg_spirv o = { 0 };
            if (load_cached(alt, &o) == SG_OK) { sg_autotune_register(out, &o); sg_spirv_free(&o); }
        }
        if (sg_pipeline_dump_on()) sg_pipeline_dump_glsl(source, stage, debug_name, key, true, 0.0, out);
        return SG_OK;
    }
    double t0 = sg_time_seconds();
    sg_result r = compile_glsl_claimed(tool_dir, cache_dir, spv, key, source, stage, debug_name, out, diagnostics);
    if (spv[0]) inflight_end(key);
#ifdef __EMSCRIPTEN__
    if (r == SG_OK) sgw_program_compiled(debug_name, stage, spv);
#endif
    if (r == SG_OK && sg_pipeline_dump_on())
        sg_pipeline_dump_glsl(source, stage, debug_name, key, false, (sg_time_seconds() - t0) * 1000.0, out);
    return r;
}

/* the glslang -O run of a "-O" stage, on its own thread */
typedef struct opt_run { char cmd[4096]; char* output; int code; double ms; void* volatile process; volatile LONG abandoned; } opt_run;

static DWORD WINAPI opt_run_thread(void* arg)
{
    opt_run* o = arg;
    const double t0 = sg_time_seconds();
    o->code = sg_run_process_ex(o->cmd, &o->output, &o->process);
    if (o->abandoned) o->code = -2;
    o->ms = (sg_time_seconds() - t0) * 1000.0;
    return 0;
}

/* ------------------------------------------------------------------ machine-wide SPIR-V cache
 * Every checkout and worktree on a machine compiles the same generated programs: a teammate's run, an agent's worktree
 * at the same commit, the main checkout after a pull. Next to the project's cache (which a shipped game carries), a
 * compiler-equipped run also keeps every module in one machine cache, %LOCALAPPDATA%\sgpu\spirv\<glslang>\ (the
 * subfolder names the glslang build: its size and write time), and a project cache miss is a copy from there when any
 * run compiled that source before. Entries are the same files as the project cache's (<key>.spv, <key>.alt.spv), keyed
 * by the same hash of the source, so the SPIR-V is byte-identical either way; only glslang's work is shared.
 *   SGPU_SHARED_CACHE=0 off, SGPU_SHARED_CACHE=DIR elsewhere. */
static SRWLOCK g_shared_lock = SRWLOCK_INIT;
static char    g_shared_tool[1100], g_shared_dir[1200];
static bool    g_shared_ok;

static bool shared_dir(const char* tool_dir, char* out, size_t cap)
{
    if (!tool_dir || !tool_dir[0]) return false;
    const char* env = getenv("SGPU_SHARED_CACHE");
    if (env && env[0] == '0' && !env[1]) return false;
    AcquireSRWLockExclusive(&g_shared_lock);
    if (strcmp(g_shared_tool, tool_dir) != 0) {
        snprintf(g_shared_tool, sizeof g_shared_tool, "%s", tool_dir);
        g_shared_ok = false;
        char glslang[1100], base[1100];
        WIN32_FILE_ATTRIBUTE_DATA fa;
        wchar_t wg[1100];
        if (sg_find_tool(tool_dir, "glslang", glslang, sizeof glslang) && MultiByteToWideChar(CP_UTF8, 0, glslang, -1, wg, 1100) &&
            GetFileAttributesExW(wg, GetFileExInfoStandard, &fa)) {
            bool have_base = false;
            if (env && env[0]) { snprintf(base, sizeof base, "%s", env); have_base = true; }
            else {
                wchar_t wl[MAX_PATH];
                DWORD n = GetEnvironmentVariableW(L"LOCALAPPDATA", wl, MAX_PATH);
                char l[MAX_PATH * 3];
                if (n && n < MAX_PATH && WideCharToMultiByte(CP_UTF8, 0, wl, -1, l, sizeof l, NULL, NULL)) {
                    snprintf(base, sizeof base, "%s/sgpu/spirv", l);
                    have_base = true;
                }
#ifdef __APPLE__
                const char* home = getenv("HOME");
                if (!have_base && home && home[0]) { snprintf(base, sizeof base, "%s/Library/Caches/sgpu/spirv", home); have_base = true; }
#endif
            }
            if (have_base) {
                uint64_t id = sg_hash64(&fa.nFileSizeLow, sizeof fa.nFileSizeLow, sg_hash64(&fa.nFileSizeHigh, sizeof fa.nFileSizeHigh, 0));
                id = sg_hash64(&fa.ftLastWriteTime, sizeof fa.ftLastWriteTime, id);
                snprintf(g_shared_dir, sizeof g_shared_dir, "%s/%016llx", base, (unsigned long long)id);
                g_shared_ok = sg_mkdirs(g_shared_dir) == SG_OK;
            }
        }
    }
    bool ok = g_shared_ok;
    if (ok) snprintf(out, cap, "%s", g_shared_dir);
    ReleaseSRWLockExclusive(&g_shared_lock);
    return ok;
}

/* the cache entry spv (and its .alt) from the machine cache into the project cache; false: not there */
static bool shared_fetch(const char* tool_dir, const char* spv, uint64_t key, sg_spirv* out)
{
    char dir[1200], from[1300], alt[1300], to_alt[1300];
    if (!spv[0] || !shared_dir(tool_dir, dir, sizeof dir)) return false;
    snprintf(from, sizeof from, "%s/%016llx.spv", dir, (unsigned long long)key);
    if (load_cached(from, out) != SG_OK) return false;
    snprintf(alt, sizeof alt, "%s/%016llx.alt.spv", dir, (unsigned long long)key);
    snprintf(to_alt, sizeof to_alt, "%.*s.alt.spv", (int)(strlen(spv) - 4), spv);
    sg_spirv o = { 0 };
    if (load_cached(alt, &o) == SG_OK) {   /* the alt first: the entry exists only once both are in place */
        (void)sg_write_file(to_alt, o.words, o.bytes);
        if (sg_autotune_on() && !keep_o_policy()) sg_autotune_register(out, &o);
        sg_spirv_free(&o);
    }
    char plain[1300], to_plain[1300];
    snprintf(plain, sizeof plain, "%s/%016llx.plain.spv", dir, (unsigned long long)key);
    snprintf(to_plain, sizeof to_plain, "%.*s.plain.spv", (int)(strlen(spv) - 4), spv);
    sg_spirv p = { 0 };
    if (load_cached(plain, &p) == SG_OK) { (void)sg_write_file(to_plain, p.words, p.bytes); plain_register(out, &p); sg_spirv_free(&p); }
    cache_store(spv, out);
    return true;
}

static void shared_store(const char* tool_dir, const char* spv, uint64_t key, const sg_spirv* module)
{
    char dir[1200], to[1300], alt[1300], to_alt[1300];
    if (!spv[0] || !shared_dir(tool_dir, dir, sizeof dir)) return;
    snprintf(alt, sizeof alt, "%.*s.alt.spv", (int)(strlen(spv) - 4), spv);
    snprintf(to_alt, sizeof to_alt, "%s/%016llx.alt.spv", dir, (unsigned long long)key);
    sg_spirv o = { 0 };
    if (load_cached(alt, &o) == SG_OK) { (void)sg_write_file(to_alt, o.words, o.bytes); sg_spirv_free(&o); }
    char plain[1300], to_plain[1300];
    snprintf(plain, sizeof plain, "%.*s.plain.spv", (int)(strlen(spv) - 4), spv);
    snprintf(to_plain, sizeof to_plain, "%s/%016llx.plain.spv", dir, (unsigned long long)key);
    sg_spirv p = { 0 };
    if (load_cached(plain, &p) == SG_OK) { (void)sg_write_file(to_plain, p.words, p.bytes); sg_spirv_free(&p); }
    snprintf(to, sizeof to, "%s/%016llx.spv", dir, (unsigned long long)key);
    (void)sg_write_file(to, module->words, module->bytes);
}

static sg_result compile_glsl_claimed(const char* tool_dir, const char* cache_dir, const char* spv, uint64_t key, const char* source,
                                      const char* stage_arg, const char* debug_name, sg_spirv* out, char** diagnostics)
{
    if (shared_fetch(tool_dir, spv, key, out)) {
        if (compile_trace()) fprintf(stderr, "[compile] %s from the machine cache\n", debug_name);
        return SG_OK;
    }
    char stage[8];
    snprintf(stage, sizeof stage, "%.4s", stage_arg);
    bool optimize = strstr(stage_arg, "-O") != NULL;
    char glslang[1100];
    if (!sg_find_tool(tool_dir, "glslang", glslang, sizeof glslang)) {
        char msg[1400];
        if (sg_baked_only())   /* a phone: the export did not bake this one */
            snprintf(msg, sizeof msg, "baked: missing %s (%s, %016llx.spv): not in the game's baked cache; export the game again", debug_name, stage_arg, (unsigned long long)key);
        else
            snprintf(msg, sizeof msg, "%s: no precompiled SPIR-V (%016llx) and no glslang to compile it (tool_dir not set)",
                     debug_name, (unsigned long long)key);
        /* SGPU_DUMP_MISSES=1: write the source next to the cache (to see why a shipped game's text differs) */
        const char* dump = getenv("SGPU_DUMP_MISSES");
        if (dump && dump[0] == '1' && cache_dir && cache_dir[0]) {
            char miss[1200];
            cache_path(cache_dir, key, ".miss.glsl", miss, sizeof miss);
            sg_write_file(miss, source, strlen(source));
        }
        append_diag(diagnostics, msg);
        return sg_fail(SG_ERROR_COMPILE, "%s", msg);
    }

    /* glslang reads files; write the source next to the cache (or to %TEMP%) */
    char work[1100];
    if (cache_dir && cache_dir[0]) {
        char t[1100];
        sg_path_join(t, sizeof t, cache_dir, "tmp");
        sg_vfs_map(t, work, sizeof work, SG_VFS_WRITE);   /* glslang is another process: the real folder (vfs.c) */
    } else {
        wchar_t wt[MAX_PATH];
        GetTempPathW(MAX_PATH, wt);
        char t[MAX_PATH * 3];
        WideCharToMultiByte(CP_UTF8, 0, wt, -1, t, sizeof t, NULL, NULL);
        sg_path_join(work, sizeof work, t, "sgpu");
    }
    sg_mkdirs(work);
    char src_path[1200], out_path[1200];
    char name[112];
    /* unique per process and call (thread ids are reused as soon as a thread exits) */
    snprintf(name, sizeof name, "%016llx_%lu_%ld.%s", (unsigned long long)key, (unsigned long)GetCurrentProcessId(),
             (long)InterlockedIncrement(&g_temp_seq), stage);
    sg_path_join(src_path, sizeof src_path, work, name);
    snprintf(out_path, sizeof out_path, "%s.spv", src_path);
    sg_result r = sg_write_file(src_path, source, strlen(source));
    if (r) return r;

    char cmd[4096];
    snprintf(cmd, sizeof cmd, "\"%s\" " GLSLANG_ARGS " -S %s -o \"%s\" \"%s\"", glslang, stage, out_path, src_path);
    /* the -O module compiles from the same source: its glslang runs at the same time as the plain one, so a "-O"
       stage costs the slower of the two compiles instead of their sum */
    opt_run orun = { 0 };
    HANDLE oth = NULL;
    char opt_path[1240];
    snprintf(opt_path, sizeof opt_path, "%s.O.spv", src_path);
    if (optimize) {
        snprintf(orun.cmd, sizeof orun.cmd, "\"%s\" " GLSLANG_ARGS " -O -S %s -o \"%s\" \"%s\"", glslang, stage, opt_path, src_path);
        orun.code = -1;
        oth = CreateThread(NULL, 0, opt_run_thread, &orun, 0, NULL);
    }
    const double t_plain = sg_time_seconds();
    char* output = NULL;
    int code = sg_run_process(cmd, &output);
    const double ms_plain = (sg_time_seconds() - t_plain) * 1000.0;
    if (optimize && !oth) opt_run_thread(&orun);   /* no thread: run it here, after the plain one */
    if (oth) {
        /* The -O compile gets a budget once the plain module is done: max(20 s, 8x the plain compile), or
           SGPU_COMPILE_O_BUDGET_MS (0: wait for it, as before). Past it, the optimiser is stopped and the plain module
           is used, the outcome -O already falls back to when it fails or grows the code. Huge programs (a whole active
           ragdoll brain per kernel) spent minutes in -O for modules it then discarded. */
        const bool wanted = wants_o(debug_name, stage_arg);
        double budget = ms_plain * 8.0 > 20000.0 ? ms_plain * 8.0 : 20000.0;
        if (wanted && budget < 180000.0) budget = 180000.0;   /* (asked for by name: a slow processor gets its time) */
        const char* env_budget = getenv("SGPU_COMPILE_O_BUDGET_MS");
        if (env_budget && env_budget[0]) budget = atof(env_budget);
        /* A compute module this large never got a usable -O one: on de_dust2's cold start every comp module of 480 KB
           or more (the ragdoll brain's kernels, Ragdoll.Step: 7 of them, 0.77-1.4 MB) had its -O abandoned at the
           budget, while the driver waited for it ~20 s and it took a core from the driver compiles. Stop it now
           (SGPU_COMPILE_O_MAX_BYTES, 0 = no limit; SGPU_COMPILE_O_BUDGET_MS still overrides). Not fragment stages: the
           shadow / depth / capture variants are 0.5-0.8 MB plain and -O cuts them to 9-50 KB (their colour code is dead). */
        if (!wanted && !(env_budget && env_budget[0]) && code == 0 && strcmp(stage, "comp") == 0) {
            size_t max_bytes = 480u * 1024u;
            const char* env_max = getenv("SGPU_COMPILE_O_MAX_BYTES");
            if (env_max && env_max[0]) max_bytes = (size_t)atof(env_max);
            WIN32_FILE_ATTRIBUTE_DATA fa;
            wchar_t wout[1300];
            if (max_bytes && MultiByteToWideChar(CP_UTF8, 0, out_path, -1, wout, 1300) &&
                GetFileAttributesExW(wout, GetFileExInfoStandard, &fa) && ((uint64_t)fa.nFileSizeHigh << 32 | fa.nFileSizeLow) >= max_bytes)
                budget = 1.0;
        }
        DWORD wait = INFINITE;
        if (budget > 0.0) {
            double left = budget - (sg_time_seconds() - t_plain) * 1000.0;
            wait = left > 0.0 ? (DWORD)left : 0;
        }
        if (WaitForSingleObject(oth, wait) == WAIT_TIMEOUT) {
            InterlockedExchange(&orun.abandoned, 1);
            for (int tries = 0; tries < 200; tries++) {   /* the thread publishes the handle once the child started */
                void* proc = orun.process;
                if (proc) { TerminateProcess((HANDLE)proc, 1); break; }
                if (WaitForSingleObject(oth, 10) != WAIT_TIMEOUT) break;
            }
            WaitForSingleObject(oth, INFINITE);
            if (compile_trace()) fprintf(stderr, "[compile] %s: -O abandoned after %.0f ms (budget %.0f ms), plain module kept\n", debug_name, (sg_time_seconds() - t_plain) * 1000.0, budget);
        }
        CloseHandle(oth);
    }
    if (compile_trace())
        fprintf(stderr, "[compile] %s glslang %.0f ms%s%.0f ms\n", debug_name, ms_plain, optimize ? ", -O " : "", optimize ? orun.ms : 0.0);
    char display_src[1200];
    snprintf(display_src, sizeof display_src, "%s", src_path);
    char* clean = clean_glslang_output(output ? output : "", display_src, debug_name);
    /* also with backslashes, as glslang may normalize */
    for (char* c = display_src; *c; c++) if (*c == '/') *c = '\\';
    char* clean2 = replace_all(clean, display_src, debug_name);
    free(clean);
    free(output);

    if (code != 0) {
        if (getenv("SGPU_DUMP_FAILED") && cache_dir && cache_dir[0]) { char failed[1200]; cache_path(cache_dir, key, ".failed.glsl", failed, sizeof failed); sg_write_file(failed, source, strlen(source)); }
        if (code == -1) append_diag(diagnostics, "could not start glslang");
        append_diag(diagnostics, clean2);
        sg_delete_file(src_path);
        sg_delete_file(out_path);
        if (optimize) { free(orun.output); sg_delete_file(opt_path); }
        free(clean2);
        return sg_fail(SG_ERROR_COMPILE, "%s: GLSL compile failed", debug_name);
    }
    free(clean2);
    r = sg_spirv_load_file(out_path, out);
    if (optimize && r != SG_OK) { free(orun.output); sg_delete_file(opt_path); }
    if (r == SG_OK && optimize) {
        char* opt_output = orun.output;
        sg_spirv opt = { 0 };
        const bool keep = keep_o_policy() || wants_o(debug_name, stage_arg), tune = sg_autotune_on() && !keep;
        if (tune) {
            /* keep both: the plain module is the cache entry, the -O one (when spirv-opt changed anything) its .alt */
            if (orun.code == 0 && sg_spirv_load_file(opt_path, &opt) == SG_OK &&
                !(opt.bytes == out->bytes && memcmp(opt.words, out->words, opt.bytes) == 0)) {
                if (spv[0]) {
                    char alt[1200];
                    snprintf(alt, sizeof alt, "%.*s.alt.spv", (int)(strlen(spv) - 4), spv);
                    (void)sg_write_file(alt, opt.words, opt.bytes);
                }
                sg_autotune_register(out, &opt);
            }
            sg_spirv_free(&opt);
        } else if (orun.code == 0 && sg_spirv_load_file(opt_path, &opt) == SG_OK && (keep || opt.bytes < out->bytes)) {
            if (spv[0]) {
                char plain[1300];
                snprintf(plain, sizeof plain, "%.*s.plain.spv", (int)(strlen(spv) - 4), spv);
                (void)sg_write_file(plain, out->words, out->bytes);
            }
            plain_register(&opt, out);
            sg_spirv_free(out);
            *out = opt;
        } else {
            /* Not smaller: -O grew the live code, or spirv-opt hit its ID bound on a huge module and returned the
               input unchanged. Either way the driver gets the unoptimised module; say so when tracing. */
            const char* trace = getenv("SGPU_COMPILE_TRACE");
            if (trace && trace[0] == '1')
                fprintf(stderr, "[compile] %s: -O kept unoptimised (%zu -> %zu bytes)\n", debug_name, (size_t)out->bytes, (size_t)opt.bytes);
            sg_spirv_free(&opt);
        }
        free(opt_output);
        sg_delete_file(opt_path);
    }
    sg_delete_file(src_path);
    if (r == SG_OK) { cache_store(spv, out); shared_store(tool_dir, spv, key, out); }
    sg_delete_file(out_path);
    return r;
}

sg_result sg_compile_glsl(sg_context* ctx, const char* source, const char* stage, const char* debug_name, sg_spirv* out, char** diagnostics)
{
    return sg_compile_glsl_ex(ctx->tool_dir, ctx->cache_dir, source, stage, debug_name, out, diagnostics);
}

/* ------------------------------------------------------------------ HLSL */

typedef struct include_set { char** paths; uint32_t count, cap; } include_set;

static bool include_seen(include_set* s, const char* path)
{
    for (uint32_t i = 0; i < s->count; i++) if (_stricmp(s->paths[i], path) == 0) return true;
    if (s->count == s->cap) {
        s->cap = s->cap ? s->cap * 2 : 16;
        s->paths = realloc(s->paths, s->cap * sizeof *s->paths);
    }
    s->paths[s->count++] = sg_strdup(path);
    return false;
}

/* Hash a file and every file it #includes (quoted or angled, relative to the including file), recursively. */
static uint64_t hash_include_closure(const char* path, uint64_t h, include_set* seen, int depth)
{
    if (depth > 64 || include_seen(seen, path)) return h;
    size_t size = 0;
    char* text = sg_read_file(path, &size);
    h = sg_hash64(path, strlen(path), h);
    if (!text) return sg_hash64("missing", 7, h);
    h = sg_hash64(text, size, h);
    char dir[1024];
    sg_path_dir(path, dir, sizeof dir);
    for (char* p = text; (p = strstr(p, "#include")) != NULL;) {
        p += 8;
        while (*p == ' ' || *p == '\t') p++;
        char close = *p == '"' ? '"' : (*p == '<' ? '>' : 0);
        if (!close) continue;
        char* e = strchr(p + 1, close);
        char* nl = strchr(p + 1, '\n');
        if (!e || (nl && e > nl)) continue;
        char rel[512];
        size_t n = (size_t)(e - p - 1);
        if (n >= sizeof rel) continue;
        memcpy(rel, p + 1, n);
        rel[n] = 0;
        char inc[1600];
        sg_path_join(inc, sizeof inc, dir, rel);
        h = hash_include_closure(inc, h, seen, depth + 1);
        p = e;
    }
    free(text);
    return h;
}

static sg_result compile_hlsl_claimed(const char* tool_dir, const char* cache_dir, const char* spv, uint64_t key, const char* source_path,
                                      const char* entry, sg_str* argstr, sg_spirv* out, char** diagnostics);

/* where this thread's dxc child is published while it runs (sg_compile_thread_child), NULL = nowhere */
static _Thread_local void* volatile* g_child_slot;
void sg_compile_thread_child(void* volatile* slot) { g_child_slot = slot; }

sg_result sg_compile_hlsl_ex(const char* tool_dir, const char* cache_dir, const char* source_path, const char* entry,
                             const char* stage, const char* const* defines, sg_spirv* out, char** diagnostics)
{
    memset(out, 0, sizeof *out);
    if (!source_path || !entry || !stage) return sg_fail(SG_ERROR_INVALID_ARG, "sg_compile_hlsl: missing argument");
    const char* profile = strcmp(stage, "comp") == 0 ? "cs_6_6" : strcmp(stage, "frag") == 0 ? "ps_6_6"
                        : strcmp(stage, "vert") == 0 ? "vs_6_6" : NULL;
    if (!profile) return sg_fail(SG_ERROR_INVALID_ARG, "unknown shader stage '%s'", stage);

    sg_str args = { 0 };
    sg_str_appendf(&args, DXC_ARGS " -T %s -E %s", profile, entry);
    for (const char* const* d = defines; d && *d; d++) {
        if ((*d)[0] == '-') sg_str_appendf(&args, " %s", *d);
        else sg_str_appendf(&args, " -D %s", *d);
    }

    include_set seen = { 0 };
    uint64_t key = sg_hash64(CACHE_VERSION, strlen(CACHE_VERSION), 1);
    key = sg_hash64(args.data, args.len, key);
    key = hash_include_closure(source_path, key, &seen, 0);
    for (uint32_t i = 0; i < seen.count; i++) free(seen.paths[i]);
    free(seen.paths);

    char spv[1200] = { 0 };
    if (cache_dir && cache_dir[0]) cache_path(cache_dir, key, ".spv", spv, sizeof spv);
    if (compile_trace()) { fprintf(stderr, "[compile] %s (hlsl %s, %016llx)\n", entry, stage, (unsigned long long)key); fflush(stderr); }
    if (cached_or_claim(spv, key, out) == SG_OK) { sg_str_free(&args); return SG_OK; }
    /* the machine-wide cache holds dxc's work too (the physics kernels of every checkout and worktree) */
    if (shared_fetch(tool_dir, spv, key, out)) {
        if (compile_trace()) fprintf(stderr, "[compile] %s from the machine cache\n", entry);
        sg_str_free(&args);
        inflight_end(key);
        return SG_OK;
    }
    const double t0 = sg_time_seconds();
    sg_result r = compile_hlsl_claimed(tool_dir, cache_dir, spv, key, source_path, entry, &args, out, diagnostics);
    if (r == SG_OK) shared_store(tool_dir, spv, key, out);
    if (compile_trace()) fprintf(stderr, "[compile] %s dxc in %.0f ms%s\n", entry, (sg_time_seconds() - t0) * 1000.0, r ? " (failed)" : "");
    sg_str_free(&args);
    if (spv[0]) inflight_end(key);
    return r;
}

static sg_result compile_hlsl_claimed(const char* tool_dir, const char* cache_dir, const char* spv, uint64_t key, const char* source_path,
                                      const char* entry, sg_str* argstr, sg_spirv* out, char** diagnostics)
{
    sg_str args = *argstr;   /* owned by the caller */
    char dxc[1100];
    if (!sg_find_tool(tool_dir, "dxc", dxc, sizeof dxc)) {
        char msg[1600];
        if (sg_baked_only()) snprintf(msg, sizeof msg, "baked: missing %s (%s, hlsl %016llx.spv): not in the game's baked cache; export the game again", entry, source_path, (unsigned long long)key);
        else snprintf(msg, sizeof msg, "%s(%s): no precompiled SPIR-V and no dxc to compile it (tool_dir not set)", source_path, entry);
        append_diag(diagnostics, msg);
        return sg_fail(SG_ERROR_COMPILE, "%s", msg);
    }
    char out_path[1300];
    long seq = (long)InterlockedIncrement(&g_temp_seq);
    if (spv[0]) {
        char wspv[1200];
        sg_vfs_map(spv, wspv, sizeof wspv, SG_VFS_WRITE);   /* dxc is another process: the real folder (vfs.c) */
        snprintf(out_path, sizeof out_path, "%s.%lu.%ld.tmp", wspv, (unsigned long)GetCurrentProcessId(), seq);
    }
    else {
        wchar_t wt[MAX_PATH];
        GetTempPathW(MAX_PATH, wt);
        char t[MAX_PATH * 3];
        WideCharToMultiByte(CP_UTF8, 0, wt, -1, t, sizeof t, NULL, NULL);
        char name[96];
        snprintf(name, sizeof name, "sgpu_%016llx_%lu_%ld.spv", (unsigned long long)key, (unsigned long)GetCurrentProcessId(), seq);
        sg_path_join(out_path, sizeof out_path, t, name);   /* '/' also off Windows, where '\\' is part of a file name */
    }
    if (cache_dir && cache_dir[0]) sg_mkdirs(cache_dir);
    char dir[1024];
    sg_path_dir(source_path, dir, sizeof dir);
    sg_str cmd = { 0 };
    sg_str_appendf(&cmd, "\"%s\" %s -I \"%s\" -Fo \"%s\" \"%s\"", dxc, args.data, dir[0] ? dir : ".", out_path, source_path);
    char* output = NULL;
    int code = sg_run_process_ex(cmd.data, &output, g_child_slot);
    sg_str_free(&cmd);
    if (code != 0) {
        if (code == -1) append_diag(diagnostics, "could not start dxc");
        append_diag(diagnostics, output);
        free(output);
        sg_delete_file(out_path);
        return sg_fail(SG_ERROR_COMPILE, "%s(%s): HLSL compile failed", source_path, entry);
    }
    free(output);
    sg_result r = sg_spirv_load_file(out_path, out);
    if (r == SG_OK) cache_store(spv, out);
    sg_delete_file(out_path);
    return r;
}

sg_result sg_compile_hlsl(sg_context* ctx, const char* source_path, const char* entry, const char* stage,
                          const char* const* defines, sg_spirv* out, char** diagnostics)
{
    return sg_compile_hlsl_ex(ctx->tool_dir, ctx->cache_dir, source_path, entry, stage, defines, out, diagnostics);
}
