/* crumbs.c — what was the graphics card doing when it was lost?
 *
 * VK_ERROR_DEVICE_LOST arrives at some wait, long after the program that caused it. With SGPU_CRUMBS=1 every pipeline that is bound leaves its
 * name on the card's own list: on NVIDIA as a checkpoint (VK_NV_device_diagnostic_checkpoints), on AMD as a number written into a buffer
 * (VK_AMD_buffer_marker). When the device is lost, the last one that was begun and the last one that was finished say between which programs it
 * happened, and VK_EXT_device_fault, where there is one, at which address: it is looked up among the buffers there are and were.
 * The report goes to stderr and into device-lost.txt (in SGPU_LOG_DIR, else beside the program).
 *
 * volk's functions are pointers: the few that matter are replaced by ones that note something and call the real one. On NVIDIA the names are always left
 * (SGPU_CRUMBS=0: not), elsewhere with SGPU_CRUMBS=1; the report itself is always there. SGPU_CRUMBS=2 (tests): it also comes at the end of a run that went well. */
#include "core.h"
#include "gpu.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#ifdef _WIN32
#include <windows.h>
#endif

typedef struct crumb_name { uint64_t pipe; char* name; } crumb_name;
typedef struct crumb_buffer { uint64_t at, size; bool gone; } crumb_buffer;
static struct {
    bool ready, nv, amd, fault, told, lost;
    int want;                                       /* SGPU_CRUMBS */
    sg_context* ctx;
    crumb_name* names; uint32_t cap, count;         /* open addressing; the names are never freed: a checkpoint points at them */
    crumb_buffer* bufs; uint32_t buf_cap, buf_count;
    char** list; uint32_t listed, list_cap;         /* AMD: number -> name */
    VkBuffer marks; VkDeviceMemory marks_memory; uint32_t* seen;
    const char* last[1024]; uint32_t lasts;           /* the last programs that were put on a list */
    PFN_vkCmdBindPipeline bind;
    PFN_vkWaitSemaphores wait;
    PFN_vkQueueSubmit2 submit;
    PFN_vkQueuePresentKHR present;
    PFN_vkAcquireNextImageKHR acquire;
    PFN_vkDeviceWaitIdle device_idle;
    PFN_vkQueueWaitIdle queue_idle;
} C;
#ifdef _WIN32
static SRWLOCK g_lock = SRWLOCK_INIT;
#define LOCK() AcquireSRWLockExclusive(&g_lock)
#define UNLOCK() ReleaseSRWLockExclusive(&g_lock)
#else
#include <pthread.h>
static pthread_mutex_t g_lock = PTHREAD_MUTEX_INITIALIZER;
#define LOCK() pthread_mutex_lock(&g_lock)
#define UNLOCK() pthread_mutex_unlock(&g_lock)
#endif

static int wanted(void)
{
    if (!C.want) { const char* e = getenv("SGPU_CRUMBS"); C.want = e && e[0] >= '0' && e[0] <= '9' ? (e[0] == '0' ? -1 : e[0] - '0') : C.nv ? 1 : -1; }
    return C.want;
}

static crumb_name* slot_of(uint64_t pipe)
{
    if (!C.cap) return NULL;
    for (uint32_t i = (uint32_t)((pipe * 0x9E3779B97F4A7C15ull) >> 40) % C.cap, n = 0; n < C.cap; n++, i = (i + 1) % C.cap)
        if (C.names[i].pipe == pipe || !C.names[i].pipe) return &C.names[i];
    return NULL;
}

void sg_crumb_name(VkPipeline p, const char* name)
{
    if (wanted() < 1 || !p) return;
    LOCK();
    if (C.count * 2 >= C.cap) {
        crumb_name* old = C.names;
        uint32_t cap = C.cap;
        C.cap = cap ? cap * 2 : 4096;
        C.names = calloc(C.cap, sizeof *C.names);
        for (uint32_t i = 0; i < cap; i++) if (old[i].pipe) *slot_of(old[i].pipe) = old[i];
        free(old);
    }
    crumb_name* s = slot_of((uint64_t)(uintptr_t)p);
    if (s) {
        if (!s->pipe) C.count++;
        s->pipe = (uint64_t)(uintptr_t)p;
        s->name = _strdup(name && name[0] ? name : "unnamed");
    }
    UNLOCK();
}

void sg_crumb_buffer(uint64_t address, uint64_t size, bool gone)
{
    if (wanted() < 1 || !address) return;
    LOCK();
    if (gone) { for (uint32_t i = C.buf_count; i-- > 0;) if (C.bufs[i].at == address && !C.bufs[i].gone) { C.bufs[i].gone = true; break; } }
    else {
        if (C.buf_count == C.buf_cap) { C.buf_cap = C.buf_cap ? C.buf_cap * 2 : 1024; C.bufs = realloc(C.bufs, C.buf_cap * sizeof *C.bufs); }
        C.bufs[C.buf_count++] = (crumb_buffer){ address, size, false };
    }
    UNLOCK();
}

static uint32_t number_of(const char* name)
{
    for (uint32_t i = 0; i < C.listed; i++) if (C.list[i] == name) return i + 1;
    if (C.listed == C.list_cap) { C.list_cap = C.list_cap ? C.list_cap * 2 : 1024; C.list = realloc(C.list, C.list_cap * sizeof *C.list); }
    C.list[C.listed++] = (char*)name;
    return C.listed;
}

static VKAPI_ATTR void VKAPI_CALL crumb_bind(VkCommandBuffer cmd, VkPipelineBindPoint point, VkPipeline pipe)
{
    LOCK();
    crumb_name* s = slot_of((uint64_t)(uintptr_t)pipe);
    const char* name = s && s->pipe ? s->name : "a program without a name";
    uint32_t number = C.amd ? number_of(name) : 0;
    C.last[C.lasts++ % 1024] = name;
    UNLOCK();
    if (C.nv) vkCmdSetCheckpointNV(cmd, name);
    if (C.amd) {
        vkCmdWriteBufferMarkerAMD(cmd, VK_PIPELINE_STAGE_TOP_OF_PIPE_BIT, C.marks, 0, number);
        vkCmdWriteBufferMarkerAMD(cmd, VK_PIPELINE_STAGE_BOTTOM_OF_PIPE_BIT, C.marks, 4, number);
    }
    C.bind(cmd, point, pipe);
}

static FILE* g_out;
static void line(const char* fmt, ...)
{
    va_list a;
    va_start(a, fmt); vfprintf(stderr, fmt, a); va_end(a);
    if (g_out) { va_start(a, fmt); vfprintf(g_out, fmt, a); va_end(a); }
}

static void whose(uint64_t at)
{
    const crumb_buffer *in = NULL, *below = NULL;
    for (uint32_t i = 0; i < C.buf_count; i++) {
        const crumb_buffer* b = &C.bufs[i];
        if (at >= b->at && at < b->at + b->size) { if (!in || !b->gone) in = b; }
        else if (at >= b->at + b->size && (!below || b->at + b->size > below->at + below->size)) below = b;
    }
    if (in) line("[lost]     that is in a buffer of %llu bytes, %llu bytes from its start%s\n", (unsigned long long)in->size, (unsigned long long)(at - in->at), in->gone ? " (it was given back already)" : "");
    else if (below) line("[lost]     that is in no buffer; the nearest below has %llu bytes and ends %llu bytes before%s\n", (unsigned long long)below->size, (unsigned long long)(at - below->at - below->size), below->gone ? " (given back)" : "");
}

static void report(const char* where, VkResult r)
{
    if (r == VK_ERROR_DEVICE_LOST) C.lost = true;
    if (C.told) return;
    C.told = true;
    char path[1200] = "device-lost.txt";
    char dir[1100] = "";
#ifdef _WIN32
    GetEnvironmentVariableA("SGPU_LOG_DIR", dir, sizeof dir);       /* (the player sets it after this library was loaded: getenv wouldn't know) */
    if (!dir[0]) {
        char exe[1100];
        DWORD n = GetModuleFileNameA(NULL, exe, sizeof exe - 1);
        exe[n] = 0;
        char* cut = strrchr(exe, '\\');
        if (cut) { *cut = 0; snprintf(dir, sizeof dir, "%s", exe); }
    }
#else
    if (getenv("SGPU_LOG_DIR")) snprintf(dir, sizeof dir, "%s", getenv("SGPU_LOG_DIR"));
#endif
    if (dir[0]) snprintf(path, sizeof path, "%s/device-lost.txt", dir);
    g_out = fopen(path, "a");
    time_t t = time(NULL);
    char when[40] = "";
    strftime(when, sizeof when, "%Y-%m-%d %H:%M:%S", localtime(&t));
    line("\n[lost] %s: %s at %s, on %s (driver %u.%u.%u)\n", when, r == VK_ERROR_DEVICE_LOST ? "the graphics card was lost" : "a report without a loss", where, C.ctx->device_name,
         C.ctx->props.driverVersion >> 22, C.ctx->props.driverVersion >> 14 & 255, C.ctx->props.driverVersion >> 6 & 255);
    if (C.nv) {
        uint32_t n = 0;
        vkGetQueueCheckpointDataNV(C.ctx->queue, &n, NULL);
        VkCheckpointDataNV* d = calloc(n ? n : 1, sizeof *d);
        for (uint32_t i = 0; i < n; i++) d[i].sType = VK_STRUCTURE_TYPE_CHECKPOINT_DATA_NV;
        vkGetQueueCheckpointDataNV(C.ctx->queue, &n, d);
        for (uint32_t i = 0; i < n; i++) line("[lost]   stage 0x%x reached: %s\n", (unsigned)d[i].stage, d[i].pCheckpointMarker ? (const char*)d[i].pCheckpointMarker : "nothing");
        if (!n) line("[lost]   no checkpoint was reached\n");
        line("[lost]   (0x1 = the last program that was begun, 0x2000 = everything before this one was finished: it is one of those in between)\n");
        free(d);
    }
    if (C.amd && C.seen) {
        uint32_t a = C.seen[0], b = C.seen[1];
        line("[lost]   begun last: %s; everything before this one was finished: %s\n", a && a <= C.listed ? C.list[a - 1] : "nothing", b && b <= C.listed ? C.list[b - 1] : "nothing");
    }
    if (C.lasts) {
        line("[lost]   the last programs put on the card's list, the newest first:");
        for (uint32_t i = 0, same = 0; i < 1024 && i < C.lasts; i++) {
            const char* name = C.last[(C.lasts - 1 - i) % 1024];
            const char* next = i + 1 < 1024 && i + 1 < C.lasts ? C.last[(C.lasts - 2 - i) % 1024] : NULL;
            same++;
            if (next && !strcmp(next, name)) continue;
            if (same > 1) line("\n[lost]     %s, %u times", name, same); else line("\n[lost]     %s", name);
            same = 0;
        }
        line("\n");
    }
    if (C.fault && r == VK_ERROR_DEVICE_LOST) {
        VkDeviceFaultCountsEXT n = { .sType = VK_STRUCTURE_TYPE_DEVICE_FAULT_COUNTS_EXT };
        VkResult q = vkGetDeviceFaultInfoEXT(C.ctx->device, &n, NULL);
        VkDeviceFaultInfoEXT f = { .sType = VK_STRUCTURE_TYPE_DEVICE_FAULT_INFO_EXT };
        n.vendorBinarySize = 0;
        f.pAddressInfos = calloc(n.addressInfoCount ? n.addressInfoCount : 1, sizeof *f.pAddressInfos);
        f.pVendorInfos = calloc(n.vendorInfoCount ? n.vendorInfoCount : 1, sizeof *f.pVendorInfos);
        if (q >= 0) q = vkGetDeviceFaultInfoEXT(C.ctx->device, &n, &f);
        line("[lost]   the driver says (%d): %s\n", (int)q, f.description);
        for (uint32_t i = 0; i < n.addressInfoCount; i++) {
            static const char* const what[] = { "nothing", "reading", "writing", "running", "the program was at (unknown)", "the program was at (invalid)", "the program was at (fault)" };
            const VkDeviceFaultAddressInfoEXT* x = &f.pAddressInfos[i];
            line("[lost]   %s 0x%llx (exact to %llu bytes)\n", (unsigned)x->addressType < 7 ? what[x->addressType] : "address", (unsigned long long)x->reportedAddress, (unsigned long long)x->addressPrecision);
            if (x->addressType == VK_DEVICE_FAULT_ADDRESS_TYPE_READ_INVALID_EXT || x->addressType == VK_DEVICE_FAULT_ADDRESS_TYPE_WRITE_INVALID_EXT) whose(x->reportedAddress);
        }
        for (uint32_t i = 0; i < n.vendorInfoCount; i++) line("[lost]   %s: 0x%llx 0x%llx\n", f.pVendorInfos[i].description, (unsigned long long)f.pVendorInfos[i].vendorFaultCode, (unsigned long long)f.pVendorInfos[i].vendorFaultData);
        free(f.pAddressInfos); free(f.pVendorInfos);
    }
    if (!C.nv && !C.amd) line("[lost]   (start with SGPU_CRUMBS=1 to see which program it was)\n");
    if (g_out) { fclose(g_out); g_out = NULL; }
}

/* (and each says what it is while it lasts: stall.c) */
static VKAPI_ATTR VkResult VKAPI_CALL crumb_wait(VkDevice d, const VkSemaphoreWaitInfo* i, uint64_t t) { const char* was = sg_stall_in("waiting for the graphics card to finish", 0); VkResult r = C.wait(d, i, t); sg_stall_out(was); if (r == VK_ERROR_DEVICE_LOST) report("a wait", r); return r; }
static VKAPI_ATTR VkResult VKAPI_CALL crumb_submit(VkQueue q, uint32_t n, const VkSubmitInfo2* s, VkFence f) { const char* was = sg_stall_in("handing work to the graphics driver", 0); VkResult r = C.submit(q, n, s, f); sg_stall_out(was); if (r == VK_ERROR_DEVICE_LOST) report("a submission", r); return r; }
static VKAPI_ATTR VkResult VKAPI_CALL crumb_present(VkQueue q, const VkPresentInfoKHR* p) { const char* was = sg_stall_in("showing the picture (the driver and Windows)", SG_STALL_WINDOW); VkResult r = C.present(q, p); sg_stall_out(was); if (r == VK_ERROR_DEVICE_LOST) report("showing a picture", r); return r; }
static VKAPI_ATTR VkResult VKAPI_CALL crumb_acquire(VkDevice d, VkSwapchainKHR s, uint64_t t, VkSemaphore e, VkFence f, uint32_t* i) { const char* was = sg_stall_in("waiting for a free picture of the window (the driver and Windows)", SG_STALL_WINDOW); VkResult r = C.acquire(d, s, t, e, f, i); sg_stall_out(was); if (r == VK_ERROR_DEVICE_LOST) report("waiting for a picture of the window", r); return r; }
static VKAPI_ATTR VkResult VKAPI_CALL crumb_device_idle(VkDevice d) { const char* was = sg_stall_in("waiting until the graphics card has nothing left to do", 0); VkResult r = C.device_idle(d); sg_stall_out(was); return r; }
static VKAPI_ATTR VkResult VKAPI_CALL crumb_queue_idle(VkQueue q) { const char* was = sg_stall_in("waiting until the graphics card's list is empty", SG_STALL_CARD); VkResult r = C.queue_idle(q); sg_stall_out(was); return r; }

/* which extensions are wanted (before the device is made): their names go into `out`, how many */
uint32_t sg_crumbs_extensions(bool (*has)(const char*, void*), void* who, const char** out, bool* fault)
{
    uint32_t n = 0;
    const char* off = getenv("SGPU_CRUMBS");
    *fault = !(off && off[0] == '0') && has(VK_EXT_DEVICE_FAULT_EXTENSION_NAME, who);      /* (0: nothing of this is asked of the driver) */
    if (*fault) out[n++] = VK_EXT_DEVICE_FAULT_EXTENSION_NAME;
    C.fault = *fault;
    C.nv = has(VK_NV_DEVICE_DIAGNOSTIC_CHECKPOINTS_EXTENSION_NAME, who);
    if (wanted() < 1) { C.nv = false; return n; }
    if (C.nv) out[n++] = VK_NV_DEVICE_DIAGNOSTIC_CHECKPOINTS_EXTENSION_NAME;
    C.amd = !C.nv && has(VK_AMD_BUFFER_MARKER_EXTENSION_NAME, who);
    if (C.amd) out[n++] = VK_AMD_BUFFER_MARKER_EXTENSION_NAME;
    return n;
}

/* after volkLoadDevice */
void sg_crumbs_install(sg_context* ctx)
{
    if (C.ready) return;
    C.ready = true;
    C.ctx = ctx;
    if (vkWaitSemaphores) { C.wait = vkWaitSemaphores; vkWaitSemaphores = crumb_wait; }
    if (vkQueueSubmit2) { C.submit = vkQueueSubmit2; vkQueueSubmit2 = crumb_submit; }
    if (vkQueuePresentKHR) { C.present = vkQueuePresentKHR; vkQueuePresentKHR = crumb_present; }
    if (vkAcquireNextImageKHR) { C.acquire = vkAcquireNextImageKHR; vkAcquireNextImageKHR = crumb_acquire; }
    if (vkDeviceWaitIdle) { C.device_idle = vkDeviceWaitIdle; vkDeviceWaitIdle = crumb_device_idle; }
    if (vkQueueWaitIdle) { C.queue_idle = vkQueueWaitIdle; vkQueueWaitIdle = crumb_queue_idle; }
    sg_stall_context(ctx);
    if (C.amd) {
        VkBufferCreateInfo bi = { .sType = VK_STRUCTURE_TYPE_BUFFER_CREATE_INFO, .size = 64, .usage = VK_BUFFER_USAGE_TRANSFER_DST_BIT };
        VkMemoryRequirements need;
        VkPhysicalDeviceMemoryProperties mem;
        C.amd = vkCreateBuffer(ctx->device, &bi, NULL, &C.marks) == VK_SUCCESS;
        if (C.amd) {
            vkGetBufferMemoryRequirements(ctx->device, C.marks, &need);
            vkGetPhysicalDeviceMemoryProperties(ctx->physical, &mem);
            const VkMemoryPropertyFlags flags = VK_MEMORY_PROPERTY_HOST_VISIBLE_BIT | VK_MEMORY_PROPERTY_HOST_COHERENT_BIT;
            uint32_t type = 0;
            while (type < mem.memoryTypeCount && !((need.memoryTypeBits >> type & 1u) && (mem.memoryTypes[type].propertyFlags & flags) == flags)) type++;
            VkMemoryAllocateInfo ai = { .sType = VK_STRUCTURE_TYPE_MEMORY_ALLOCATE_INFO, .allocationSize = need.size, .memoryTypeIndex = type };
            C.amd = type < mem.memoryTypeCount && vkAllocateMemory(ctx->device, &ai, NULL, &C.marks_memory) == VK_SUCCESS && vkBindBufferMemory(ctx->device, C.marks, C.marks_memory, 0) == VK_SUCCESS &&
                    vkMapMemory(ctx->device, C.marks_memory, 0, VK_WHOLE_SIZE, 0, (void**)&C.seen) == VK_SUCCESS;
            if (C.amd) memset(C.seen, 0, 64);
        }
    }
    if (C.nv || C.amd) { C.bind = vkCmdBindPipeline; vkCmdBindPipeline = crumb_bind; }
    if (wanted() > 0) sg_log(ctx, SG_LOG_INFO, "crumbs: %s, %s", C.nv ? "NVIDIA's checkpoints" : C.amd ? "AMD's markers" : "no names on this card", C.fault ? "the fault's address" : "no address");
}

void sg_crumbs_lose(void) { C.lost = true; }
bool sg_crumbs_lost(void) { return C.lost; }
void sg_crumbs_end(void) { if (C.ready && wanted() == 2) report("the end", VK_SUCCESS); }
