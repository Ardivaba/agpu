/* apart.c: one program is optimised in a process of its own (old AMD cards; comp_module.c, second_*).
 *
 * The compiler in an old card's driver crashes over some programs when it optimises them (fell.c). In the game that would take the whole run with it. So the
 * game writes the program into a file with all its layout, starts its own exe once more with --optimise IN OUT, at the lowest priority, and waits for it on a
 * thread of its own. That process makes a device, builds the program into an empty pipeline cache and writes the cache; should the driver fall there, nobody
 * notices: only its exit code says so. The game then builds the same program out of that cache, which takes no time, and is told by the driver if it isn't in
 * there (VK_PIPELINE_CREATE_FAIL_ON_PIPELINE_COMPILE_REQUIRED_BIT), so that the risky work is never done in the game after all. */
#include "core.h"
#include "gpu.h"
#ifndef SG_BINDING_MAX
#define SG_BINDING_MAX 32      /* (as in game/module.h, which the core doesn't know) */
#endif

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#ifdef _WIN32
#include <windows.h>
#endif

static FILE* open_utf8(const char* path, bool write)
{
#ifdef _WIN32
    wchar_t w[1300];
    return MultiByteToWideChar(CP_UTF8, 0, path, -1, w, 1300) ? _wfopen(w, write ? L"wb" : L"rb") : NULL;
#else
    return fopen(path, write ? "wb" : "rb");
#endif
}
#ifdef _WIN32
static void remove_utf8(const char* path) { wchar_t w[1300]; if (MultiByteToWideChar(CP_UTF8, 0, path, -1, w, 1300)) DeleteFileW(w); }
#endif

#define MAGIC 0x31504753u      /* "SGP1" */
#define LAYOUTS 32
#define BINDS 64
typedef struct layout_copy { VkDescriptorSetLayout handle; uint32_t flags, count, has_bf; VkDescriptorSetLayoutBinding b[BINDS]; VkDescriptorBindingFlags bf[BINDS]; } layout_copy;
static layout_copy* g_copies[LAYOUTS];
static uint32_t g_count;
static SRWLOCK g_lock = SRWLOCK_INIT;
static _Thread_local VkPipelineCache t_cache;

/* every set layout that isn't a program's own is told here when it is made (pipeline_dump.c passes it on) */
void sg_apart_layout(VkDescriptorSetLayout handle, const VkDescriptorSetLayoutCreateInfo* ci)
{
    if (!handle || !ci || ci->bindingCount > BINDS) return;
    for (uint32_t i = 0; i < ci->bindingCount; i++) if (ci->pBindings[i].pImmutableSamplers) return;
    layout_copy* c = calloc(1, sizeof *c);
    if (!c) return;
    c->handle = handle; c->flags = ci->flags; c->count = ci->bindingCount;
    memcpy(c->b, ci->pBindings, ci->bindingCount * sizeof *c->b);
    const VkDescriptorSetLayoutBindingFlagsCreateInfo* f = ci->pNext;
    if (f && f->sType == VK_STRUCTURE_TYPE_DESCRIPTOR_SET_LAYOUT_BINDING_FLAGS_CREATE_INFO && f->bindingCount == ci->bindingCount) { c->has_bf = 1; memcpy(c->bf, f->pBindingFlags, f->bindingCount * sizeof *c->bf); }
    AcquireSRWLockExclusive(&g_lock);
    uint32_t i = 0;
    while (i < g_count && g_copies[i]->handle != handle) i++;
    if (i < g_count) { free(g_copies[i]); g_copies[i] = c; } else if (g_count < LAYOUTS) g_copies[g_count++] = c; else { free(c); }
    ReleaseSRWLockExclusive(&g_lock);
}

/* the cache this thread's next program is built into and out of, in place of the shared one; 0: the shared one. Then it is never compiled here: it is in there or it fails */
VkPipelineCache sg_apart_cache(void) { return t_cache; }

typedef struct head { uint32_t magic, spv, nb, push, set[2]; char name[96]; } head;

static bool put_layout(FILE* f, VkDescriptorSetLayout handle)
{
    layout_copy c = { 0 };
    bool found = false;
    AcquireSRWLockShared(&g_lock);
    for (uint32_t i = 0; i < g_count && !found; i++) if (g_copies[i]->handle == handle) { c = *g_copies[i]; found = true; }
    ReleaseSRWLockShared(&g_lock);
    if (!found) return false;
    c.handle = VK_NULL_HANDLE;
    return fwrite(&c, sizeof c, 1, f) == 1;
}

static bool write_job(const char* path, const char* name, const sg_spirv* s, const sg_binding_layout* b, uint32_t nb, uint32_t push, VkDescriptorSetLayout set1, VkDescriptorSetLayout set2)
{
    FILE* f = open_utf8(path, true);
    if (!f) return false;
    head h = { MAGIC, (uint32_t)s->bytes, nb, push, { set1 != VK_NULL_HANDLE, set2 != VK_NULL_HANDLE }, "" };
    snprintf(h.name, sizeof h.name, "%.95s", name);
    bool ok = fwrite(&h, sizeof h, 1, f) == 1 && (!nb || fwrite(b, sizeof *b, nb, f) == nb) && (!set1 || put_layout(f, set1)) && (!set2 || put_layout(f, set2)) && fwrite(s->words, 1, s->bytes, f) == s->bytes;
    return fclose(f) == 0 && ok;
}

static bool take_layout(FILE* f, sg_context* ctx, VkDescriptorSetLayout* out)
{
    layout_copy c;
    if (fread(&c, sizeof c, 1, f) != 1 || c.count > BINDS) return false;
    for (uint32_t i = 0; i < c.count; i++) c.b[i].pImmutableSamplers = NULL;
    VkDescriptorSetLayoutBindingFlagsCreateInfo bf = { .sType = VK_STRUCTURE_TYPE_DESCRIPTOR_SET_LAYOUT_BINDING_FLAGS_CREATE_INFO, .bindingCount = c.count, .pBindingFlags = c.bf };
    VkDescriptorSetLayoutCreateInfo ci = { .sType = VK_STRUCTURE_TYPE_DESCRIPTOR_SET_LAYOUT_CREATE_INFO, .pNext = c.has_bf ? &bf : NULL, .flags = c.flags, .bindingCount = c.count, .pBindings = c.b };
    return vkCreateDescriptorSetLayout(ctx->device, &ci, NULL, out) == VK_SUCCESS;
}

/* in the helper: 0 it is made and written, 2 the files, 3 the driver says no. (A fall ends the process with the exception's number) */
SG_API int32_t sg_optimise_apart(sg_context* ctx, const char* in, const char* out)
{
    FILE* f = open_utf8(in, false);
    if (!ctx || !f) return 2;
    head h;
    sg_binding_layout b[SG_BINDING_MAX];
    VkDescriptorSetLayout set[2] = { VK_NULL_HANDLE, VK_NULL_HANDLE };
    sg_spirv s = { 0 };
    bool ok = fread(&h, sizeof h, 1, f) == 1 && h.magic == MAGIC && h.nb <= SG_BINDING_MAX && h.spv && !(h.spv & 3) && h.spv < (64u << 20) && (!h.nb || fread(b, sizeof *b, h.nb, f) == h.nb);
    for (int i = 0; i < 2 && ok; i++) if (h.set[i]) ok = take_layout(f, ctx, &set[i]);
    if (ok) { s.bytes = h.spv; s.words = malloc(s.bytes); ok = s.words && fread((void*)s.words, 1, s.bytes, f) == s.bytes; }
    fclose(f);
    if (!ok) return 2;
    VkPipelineCacheCreateInfo ci = { .sType = VK_STRUCTURE_TYPE_PIPELINE_CACHE_CREATE_INFO };
    VkPipelineCache cache = VK_NULL_HANDLE;
    if (vkCreatePipelineCache(ctx->device, &ci, NULL, &cache) != VK_SUCCESS) return 2;
    VkPipelineCache shared = ctx->core->pipeline_cache;
    ctx->core->pipeline_cache = cache;
    sg_pipeline p;
    h.name[sizeof h.name - 1] = 0;
    sg_fell_name(h.name, "compute");
    sg_fell_second(true);
    const sg_result r = sg_compute_pipeline_create_sets(ctx, &s, "main", b, h.nb, h.push, set[0], set[1], &p);
    sg_fell_second(false);
    ctx->core->pipeline_cache = shared;
    if (r != SG_OK) return 3;
    size_t size = 0;
    void* data = NULL;
    if (vkGetPipelineCacheData(ctx->device, cache, &size, NULL) != VK_SUCCESS || !size || !(data = malloc(size)) || vkGetPipelineCacheData(ctx->device, cache, &size, data) != VK_SUCCESS) return 2;
    return sg_write_file_atomic(out, data, size) == SG_OK ? 0 : 2;
}

#ifdef _WIN32
static HANDLE job_object(void)
{
    static HANDLE job;
    if (!job) {      /* (whatever ends the game ends its helpers) */
        HANDLE made = CreateJobObjectW(NULL, NULL);
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION l = { .BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE };
        if (made) SetInformationJobObject(made, JobObjectExtendedLimitInformation, &l, sizeof l);
        if (InterlockedCompareExchangePointer(&job, made, NULL)) CloseHandle(made);
    }
    return job;
}

/* the game's side, on a worker's thread: as sg_compute_pipeline_create_sets, optimised, but the driver's compiling happens elsewhere. stop: give up (the game ends).
   SG_ERROR with *fell: the driver fell over it there */
sg_result sg_compute_pipeline_create_apart(sg_context* ctx, const char* dir, const char* name, const sg_spirv* s, const sg_binding_layout* b, uint32_t nb, uint32_t push, VkDescriptorSetLayout set1,
                                           VkDescriptorSetLayout set2, volatile bool* stop, bool* fell, sg_pipeline* out)
{
    memset(out, 0, sizeof *out);
    *fell = false;
    char in[1300], made[1300];
    const unsigned long long key = (unsigned long long)sg_hash64(s->words, s->bytes, 0);
    snprintf(in, sizeof in, "%s/%016llx.program", dir, key);
    snprintf(made, sizeof made, "%s/%016llx.made", dir, key);
    sg_spirv plain = { 0 };
    if (!write_job(in, name, sg_spirv_given(ctx, s, &plain), b, nb, push, set1, set2)) { remove_utf8(in); return sg_fail(SG_ERROR, "the helper's file can't be written"); }
    wchar_t exe[1200], line[4200], win[1300], wout[1300];
    GetModuleFileNameW(NULL, exe, 1200);
    MultiByteToWideChar(CP_UTF8, 0, in, -1, win, 1300);
    MultiByteToWideChar(CP_UTF8, 0, made, -1, wout, 1300);
    _snwprintf(line, 4200, L"\"%ls\" --optimise \"%ls\" \"%ls\"", exe, win, wout);
    line[4199] = 0;
    STARTUPINFOW si = { .cb = sizeof si };
    PROCESS_INFORMATION pi;
    if (!CreateProcessW(exe, line, NULL, NULL, FALSE, CREATE_NO_WINDOW | CREATE_SUSPENDED | IDLE_PRIORITY_CLASS, NULL, NULL, &si, &pi)) { remove_utf8(in); return sg_fail(SG_ERROR, "the helper can't be started (%lu)", GetLastError()); }
    if (job_object()) AssignProcessToJobObject(job_object(), pi.hProcess);
    ResumeThread(pi.hThread);
    CloseHandle(pi.hThread);
    while (WaitForSingleObject(pi.hProcess, 250) == WAIT_TIMEOUT) if (*stop) { TerminateProcess(pi.hProcess, 9); WaitForSingleObject(pi.hProcess, 2000); break; }
    DWORD code = 1;
    GetExitCodeProcess(pi.hProcess, &code);
    CloseHandle(pi.hProcess);
    remove_utf8(in);
    if (code) { remove_utf8(made); *fell = code >= 0xC0000000u; return sg_fail(SG_ERROR, *fell ? "the driver fell over it in the helper" : "the helper ended with %lu", (unsigned long)code); }
    size_t size = 0;
    char* data = sg_read_file(made, &size);
    remove_utf8(made);
    if (!data || !size) { free(data); return sg_fail(SG_ERROR, "the helper left nothing"); }
    VkPipelineCacheCreateInfo ci = { .sType = VK_STRUCTURE_TYPE_PIPELINE_CACHE_CREATE_INFO, .initialDataSize = size, .pInitialData = data };
    VkPipelineCache cache = VK_NULL_HANDLE;
    const VkResult vr = vkCreatePipelineCache(ctx->device, &ci, NULL, &cache);
    free(data);
    if (vr != VK_SUCCESS) return sg_fail(SG_ERROR, "the helper's program isn't taken: %d", (int)vr);
    t_cache = cache;
    const sg_result r = sg_compute_pipeline_create_sets(ctx, s, "main", b, nb, push, set1, set2, out);
    t_cache = VK_NULL_HANDLE;
    sg_pipeline_cache_adopt(ctx, cache);      /* (the store gets it, and with it the next start) */
    return r;
}
#endif
