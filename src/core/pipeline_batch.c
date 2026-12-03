/* pipeline_batch.c — pipelines created on worker threads while the game goes on (a progressive load).
 *
 * Between sg_pipe_batch_begin and sg_pipe_batch_end, sg_compute_pipeline_create(_ex/_sets) and
 * sg_graphics_pipeline_create on that thread don't create anything: they copy their arguments into a job and return
 * SG_OK with *out zeroed; worker threads create the pipelines into the same *out (the driver's cache is shared and
 * persisted as for every pipeline). The owner polls the batch (done / total) and uses none of those pipelines before
 * the batch has finished: the scene skips its rendering meanwhile (a phone's driver can take minutes for a cold scene:
 * android measured 2.4 min on the emulator). sg_pipe_batch_free waits for the workers. */
#include "core.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>

typedef struct pipe_job {
    bool             graphics;
    sg_pipeline*     out;
    /* compute */
    sg_spirv         cs;
    char             entry[64];
    sg_binding_layout bindings[32];
    uint32_t         binding_count, push_bytes;
    VkDescriptorSetLayout set1, set2;
    /* graphics */
    sg_graphics_desc gd;
    sg_spirv         vs, fs;
    char             vs_entry[64], fs_entry[64];
} pipe_job;

struct sg_pipe_batch {
    sg_context*      ctx;
    pipe_job*        jobs;
    uint32_t         count, cap;
    volatile LONG    next, done, failed;
    char             error[512];
    SRWLOCK          lock;
    HANDLE           threads[4];
    uint32_t         thread_count;
    bool             started;
    double           t0, finished_ms;
};

static _Thread_local sg_pipe_batch* t_batch;

sg_pipe_batch* sg_pipe_batch_current(void) { return t_batch; }

sg_pipe_batch* sg_pipe_batch_begin(sg_context* ctx)
{
    sg_pipe_batch* b = calloc(1, sizeof *b);
    if (!b) return NULL;
    b->ctx = ctx;
    InitializeSRWLock(&b->lock);
    b->t0 = sg_time_seconds();
    t_batch = b;
    return b;
}

static bool grow(sg_pipe_batch* b)
{
    if (b->count < b->cap) return true;
    uint32_t cap = b->cap ? b->cap * 2 : 32;
    pipe_job* j = realloc(b->jobs, cap * sizeof *j);
    if (!j) return false;
    b->jobs = j;
    b->cap = cap;
    return true;
}

static bool copy_spirv(const sg_spirv* in, sg_spirv* out)
{
    memset(out, 0, sizeof *out);
    if (!in || !in->words) return true;
    if (sg_spirv_pending(in)) return sg_spirv_resolve(in, out) == SG_OK;   /* a queued glslang compile: its words */
    out->words = malloc(in->bytes);
    if (!out->words) return false;
    memcpy(out->words, in->words, in->bytes);
    out->bytes = in->bytes;
    return true;
}

sg_result sg_pipe_batch_add_compute(sg_pipe_batch* b, const sg_spirv* spirv, const char* entry, const sg_binding_layout* bindings,
                                    uint32_t binding_count, uint32_t push_bytes, VkDescriptorSetLayout set1,
                                    VkDescriptorSetLayout set2, sg_pipeline* out)
{
    if (binding_count > 32) return sg_fail(SG_ERROR_INVALID_ARG, "too many bindings (%u > 32)", binding_count);
    if (b->started || !grow(b)) return sg_fail(SG_ERROR, "pipeline batch: can't add");
    pipe_job* j = &b->jobs[b->count];
    memset(j, 0, sizeof *j);
    if (!copy_spirv(spirv, &j->cs)) return sg_fail(SG_ERROR, "pipeline batch: out of memory");
    snprintf(j->entry, sizeof j->entry, "%s", entry ? entry : "main");
    if (binding_count) memcpy(j->bindings, bindings, binding_count * sizeof *bindings);
    j->binding_count = binding_count;
    j->push_bytes = push_bytes;
    j->set1 = set1;
    j->set2 = set2;
    j->out = out;
    memset(out, 0, sizeof *out);
    b->count++;
    return SG_OK;
}

sg_result sg_pipe_batch_add_graphics(sg_pipe_batch* b, const sg_graphics_desc* d, sg_pipeline* out)
{
    if (d->binding_count > 32) return sg_fail(SG_ERROR_INVALID_ARG, "too many bindings (%u > 32)", d->binding_count);
    if (b->started || !grow(b)) return sg_fail(SG_ERROR, "pipeline batch: can't add");
    pipe_job* j = &b->jobs[b->count];
    memset(j, 0, sizeof *j);
    j->graphics = true;
    j->gd = *d;
    if (!copy_spirv(d->vs, &j->vs) || !copy_spirv(d->fs, &j->fs)) { sg_spirv_free(&j->vs); return sg_fail(SG_ERROR, "pipeline batch: out of memory"); }
    snprintf(j->vs_entry, sizeof j->vs_entry, "%s", d->vs_entry ? d->vs_entry : "main");
    snprintf(j->fs_entry, sizeof j->fs_entry, "%s", d->fs_entry ? d->fs_entry : "main");
    if (d->binding_count) memcpy(j->bindings, d->bindings, d->binding_count * sizeof *d->bindings);
    j->binding_count = d->binding_count;
    j->out = out;
    memset(out, 0, sizeof *out);
    b->count++;
    return SG_OK;
}

static void run_job(sg_pipe_batch* b, pipe_job* j)
{
    sg_pipeline p = { 0 };
    sg_result r;
    if (j->graphics) {
        sg_graphics_desc d = j->gd;
        d.vs = j->vs.words ? &j->vs : NULL; d.vs_entry = j->vs_entry;
        d.fs = j->fs.words ? &j->fs : NULL; d.fs_entry = j->fs_entry;
        d.bindings = j->bindings;
        r = sg_graphics_pipeline_create(b->ctx, &d, &p);
    } else {
        r = sg_compute_pipeline_create_sets(b->ctx, &j->cs, j->entry, j->bindings, j->binding_count, j->push_bytes, j->set1, j->set2, &p);
    }
    sg_spirv_free(&j->cs); sg_spirv_free(&j->vs); sg_spirv_free(&j->fs);
    AcquireSRWLockExclusive(&b->lock);
    if (r == SG_OK) *j->out = p;
    else if (!b->failed++) snprintf(b->error, sizeof b->error, "%s", sg_last_error());
    ReleaseSRWLockExclusive(&b->lock);
    InterlockedIncrement(&b->done);
}

static DWORD WINAPI worker(void* arg)
{
    sg_pipe_batch* b = arg;
    SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_BELOW_NORMAL);
    for (;;) {
        LONG i = InterlockedIncrement(&b->next) - 1;
        if (i >= (LONG)b->count) break;
        run_job(b, &b->jobs[i]);
    }
    return 0;
}

void sg_pipe_batch_end(sg_pipe_batch* b)
{
    if (t_batch == b) t_batch = NULL;
    if (!b || b->started) return;
    b->started = true;
    /* a few threads: the driver compiles each pipeline on its own (MoltenVK: one Metal compile each) */
    SYSTEM_INFO si;
    GetSystemInfo(&si);
    uint32_t n = si.dwNumberOfProcessors > 2 ? si.dwNumberOfProcessors - 1 : 1;
    if (n > 4) n = 4;
    if (n > b->count) n = b->count;
    const char* sync = getenv("SGPU_PIPELINES_SYNC");
    if (sync && sync[0] == '1') n = 0;   /* (A/B: everything on this thread, now) */
#ifdef __EMSCRIPTEN__
    n = 0;   /* the web: one thread */
#endif
    for (uint32_t i = 0; i < n; i++) {
        HANDLE h = CreateThread(NULL, 0, worker, b, 0, NULL);
        if (h) b->threads[b->thread_count++] = h;
    }
    if (!b->thread_count) worker(b);   /* no threads: here and now */
}

/* 1 when every pipeline is created (0: still going, -1: some failed: sg_last_error says which first); done / total */
int sg_pipe_batch_poll(sg_pipe_batch* b, uint32_t* done, uint32_t* total)
{
    if (done) *done = b ? (uint32_t)b->done : 0;
    if (total) *total = b ? b->count : 0;
    if (!b) return 1;
    if ((uint32_t)b->done < b->count) return 0;
    if (!b->finished_ms) b->finished_ms = (sg_time_seconds() - b->t0) * 1000.0;
    if (b->failed) { sg_fail(SG_ERROR, "%s", b->error); return -1; }
    return 1;
}

double sg_pipe_batch_ms(sg_pipe_batch* b) { return b ? b->finished_ms : 0; }

void sg_pipe_batch_free(sg_pipe_batch* b)
{
    if (!b) return;
    if (t_batch == b) t_batch = NULL;
    /* no new jobs: the ones not yet taken are dropped (their pipelines stay empty), the running ones finish */
    LONG taken = InterlockedExchange(&b->next, (LONG)b->count);
    for (uint32_t i = 0; i < b->thread_count; i++) { WaitForSingleObject(b->threads[i], INFINITE); CloseHandle(b->threads[i]); }
    for (uint32_t i = taken < (LONG)b->count ? (uint32_t)taken : b->count; i < b->count; i++) {
        sg_spirv_free(&b->jobs[i].cs); sg_spirv_free(&b->jobs[i].vs); sg_spirv_free(&b->jobs[i].fs);
    }
    free(b->jobs);
    free(b);
}
