/*
 * vkweb.c — Vulkan objects on WebGPU: instance/device, memory and the heap, buffers, images, views, samplers,
 * shader modules (SPIR-V -> WGSL through the page's spvweb), descriptor layouts/sets, pipelines, semaphores,
 * surface/swapchain, and the proc-address table volk loads from. Commands and submission: vkweb_cmd.c.
 */
#include "vkweb_internal.h"
#include "volk.h"

#include <emscripten.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

vw_device g_vw;
vw_pipeline* g_vw_pipes[8192];
uint8_t g_vw_invalid[65536];

/* pipelines WebGPU rejected (a WGSL the browser won't compile, ...): their draws/dispatches are skipped so one
   bad shader doesn't invalidate whole submissions */
static void on_pipeline_scope(WGPUPopErrorScopeStatus st, WGPUErrorType type, WGPUStringView msg, void* u1, void* u2)
{
    (void)u2;
    if (st != WGPUPopErrorScopeStatus_Success || type == WGPUErrorType_NoError) return;
    uint32_t id = (uint32_t)(uintptr_t)u1;
    g_vw_invalid[id & 0xffff] = 1;
    char text[1024];
    size_t n = msg.length == WGPU_STRLEN ? strlen(msg.data) : msg.length;
    if (n > sizeof text - 1) n = sizeof text - 1;
    memcpy(text, msg.data ? msg.data : "", n);
    text[n] = 0;
    vw_log("pipeline %u (%s) is invalid and will be skipped: %s", id, id < 8192 && g_vw_pipes[id] ? g_vw_pipes[id]->tag : "", text);
}
static void async_failed(uint32_t id, WGPUStringView msg)
{
    g_vw_invalid[id & 0xffff] = 1;
    char text[1024];
    size_t n = msg.length == WGPU_STRLEN ? strlen(msg.data) : msg.length;
    if (n > sizeof text - 1) n = sizeof text - 1;
    memcpy(text, msg.data ? msg.data : "", n);
    text[n] = 0;
    vw_log("pipeline %u (%s) is invalid and will be skipped: %s", id, id < 8192 && g_vw_pipes[id] ? g_vw_pipes[id]->tag : "", text);
}
/* pipelines compiling in the background: created / finished (the page shows them as its loading progress) */
unsigned g_vw_pipelines_started, g_vw_pipelines_done;
/* loading profile (ms): SPIR-V -> WGSL in the page, createShaderModule, waits for background compiles, the slowest
   compile, and when the last compile finished */
double g_vw_ms_translate, g_vw_ms_module, g_vw_ms_wait, g_vw_ms_slowest, g_vw_t_last_done;
/* estimated compile cost of the pipelines started / finished: the loading bar moves by it rather than by count (a
   few big shaders take most of the time). Measured in Chrome/D3D12: about 2 s per 100 KB of WGSL, some 30 times
   that when the heap is atomic (every access an interlocked operation) */
double g_vw_cost_started, g_vw_cost_done;
/* the whole heap atomic (spvweb "heap" atomic mode; "arena" / "slots" shaders declare //@ arena or //@ sbuf) */
static bool atomic_heap(const char* wgsl)
{
    return wgsl && strstr(wgsl, "array<atomic<u32>>") && !strstr(wgsl, "//@ arena ") && !strstr(wgsl, "//@ sbuf ");
}
static double compile_cost(const char* wgsl)
{
    if (!wgsl) return 0;
    double kb = (double)strlen(wgsl) / 1024.0;
    return 1.0 + kb * (atomic_heap(wgsl) ? 30.0 : 1.0);
}
static void pipeline_started(vw_pipeline* p, double cost)
{
    g_vw_pipelines_started++;
    p->t_created = emscripten_get_now();
    p->cost = cost;
    g_vw_cost_started += cost;
}
static void pipeline_done(vw_pipeline* p)
{
    g_vw_pipelines_done++;
    if (p) g_vw_cost_done += p->cost;
    double now = emscripten_get_now();
    g_vw_t_last_done = now;
    if (p && p->t_created > 0) {
        double d = now - p->t_created;
        if (d > g_vw_ms_slowest) g_vw_ms_slowest = d;
        if (d > 3000) vw_log("slow pipeline compile: %.1f s %s", d / 1000, p->tag);
    }
}
static void on_compute_ready(WGPUCreatePipelineAsyncStatus st, WGPUComputePipeline pipe, WGPUStringView msg, void* u1, void* u2)
{
    (void)u2;
    uint32_t id = (uint32_t)(uintptr_t)u1;
    vw_pipeline* p = id < 8192 ? g_vw_pipes[id] : NULL;
    pipeline_done(p);
    if (st != WGPUCreatePipelineAsyncStatus_Success) { async_failed(id, msg); if (pipe) wgpuComputePipelineRelease(pipe); pipe = NULL; }
    if (!p) { if (pipe) wgpuComputePipelineRelease(pipe); return; }
    p->cp = pipe;
    p->pending = false;
}
static void on_render_ready(WGPUCreatePipelineAsyncStatus st, WGPURenderPipeline pipe, WGPUStringView msg, void* u1, void* u2)
{
    (void)u2;
    uint32_t id = (uint32_t)(uintptr_t)u1;
    vw_pipeline* p = id < 8192 ? g_vw_pipes[id] : NULL;
    pipeline_done(p);
    if (st != WGPUCreatePipelineAsyncStatus_Success) { async_failed(id, msg); if (pipe) wgpuRenderPipelineRelease(pipe); pipe = NULL; }
    if (!p) { if (pipe) wgpuRenderPipelineRelease(pipe); return; }
    p->rp = pipe;
    p->pending = false;
}

/* the runtime (web build) can ask whether a pipeline is still compiling, to leave out work that may wait */
bool vkweb_pipeline_pending(VkPipeline pipe)
{
    vw_pipeline* p = VW_P(vw_pipeline, pipe);
    return p && p->pending;
}

/* Compute pipelines are created (wgpuDeviceCreateComputePipelineAsync) in batches, the most expensive first: the browser
   compiles them on a few threads roughly in the order they come, and the first frames wait for the slowest one, so it
   should start first. A batch goes out when something needs one of its pipelines, at each frame and after the game
   starts (web_main.c). */
#define VW_DEFER_MAX 1024
static vw_pipeline* g_defer[VW_DEFER_MAX];
static uint32_t g_defer_count;
static int cost_desc(const void* a, const void* b)
{
    double x = (*(vw_pipeline* const*)a)->cost, y = (*(vw_pipeline* const*)b)->cost;
    return x < y ? 1 : x > y ? -1 : 0;
}
void vw_flush_pipelines(void)
{
    if (!g_defer_count) return;
    uint32_t n = g_defer_count;
    g_defer_count = 0;
    qsort(g_defer, n, sizeof g_defer[0], cost_desc);
    for (uint32_t i = 0; i < n; i++) {
        vw_pipeline* p = g_defer[i];
        WGPUComputePipelineDescriptor cd = WGPU_COMPUTE_PIPELINE_DESCRIPTOR_INIT;
        cd.layout = p->defer_pl;
        cd.compute.module = p->cs_mod;
        cd.compute.entryPoint = (WGPUStringView){ p->cs_entry, strlen(p->cs_entry) };
        WGPUCreateComputePipelineAsyncCallbackInfo cb = WGPU_CREATE_COMPUTE_PIPELINE_ASYNC_CALLBACK_INFO_INIT;
        cb.mode = WGPUCallbackMode_AllowSpontaneous;
        cb.callback = on_compute_ready;
        cb.userdata1 = (void*)(uintptr_t)p->id;
        p->future = wgpuDeviceCreateComputePipelineAsync(g_vw.device, &cd, cb);
        wgpuPipelineLayoutRelease(p->defer_pl);
        p->defer_pl = NULL;
    }
}

/* a pipeline destroyed before its batch went out */
static void defer_forget(vw_pipeline* p)
{
    if (!p->defer_pl) return;
    for (uint32_t i = 0; i < g_defer_count; i++) if (g_defer[i] == p) { g_defer[i] = g_defer[--g_defer_count]; break; }
    wgpuPipelineLayoutRelease(p->defer_pl);
    p->defer_pl = NULL;
}

/* waits for a pipeline still compiling in the background */
void vw_pipeline_ready(vw_pipeline* p)
{
    if (!p->pending) return;
    if (p->defer_pl) vw_flush_pipelines();
    double t0 = emscripten_get_now();
    while (p->pending) {
        WGPUFutureWaitInfo f = { p->future, 0 };
        if (wgpuInstanceWaitAny(g_vw.instance, 1, &f, UINT64_MAX) != WGPUWaitStatus_Success) break;
    }
    g_vw_ms_wait += emscripten_get_now() - t0;
}

static void scope_begin(void) { wgpuDevicePushErrorScope(g_vw.device, WGPUErrorFilter_Validation); }
static void scope_end(uint32_t id)
{
    WGPUPopErrorScopeCallbackInfo ci = WGPU_POP_ERROR_SCOPE_CALLBACK_INFO_INIT;
    ci.mode = WGPUCallbackMode_AllowSpontaneous;
    ci.callback = on_pipeline_scope;
    ci.userdata1 = (void*)(uintptr_t)id;
    wgpuDevicePopErrorScope(g_vw.device, ci);
}
static void tag_pipeline(vw_pipeline* p, const char* kind, const char* wgsl)
{
    const char* fn = wgsl ? strstr(wgsl, "\nfn ") : NULL;
    char first[40] = { 0 };
    if (fn) sscanf(fn + 4, "%39[A-Za-z0-9_]", first);
    snprintf(p->tag, sizeof p->tag, "%s %zuKB%s %s", kind, wgsl ? strlen(wgsl) / 1024 : 0,
             atomic_heap(wgsl) ? " atomic-heap" : "", first);
    if (p->id < 8192) g_vw_pipes[p->id] = p;
}

/* ------------------------------------------------------------------ JS glue */
EM_JS(int, vw_js_import_device, (void), {
    if (!Module.sgpuDevice) return 0;
    return WebGPU.importJsDevice(Module.sgpuDevice);
});
/* SPIR-V words -> malloc'd WGSL (or 0; Module.sgpuShaderError holds the reason). */
EM_JS(char*, vw_js_translate, (const uint32_t* words, int bytes), {
    try {
        var w = HEAPU32.slice(words >> 2, (words >> 2) + (bytes >> 2));
        var wgsl = Module.sgpuTranslate(w);
        var n = lengthBytesUTF8(wgsl) + 1;
        var p = _malloc(n);
        stringToUTF8(wgsl, p, n);
        return p;
    } catch (e) {
        Module.sgpuShaderError = String(e && e.message || e);
        console.error("sgpu: shader translation failed: " + Module.sgpuShaderError);
        return 0;
    }
});
EM_JS(void, vw_js_canvas_size, (const char* selector, uint32_t* w, uint32_t* h), {
    var c = document.querySelector(UTF8ToString(selector));
    HEAPU32[w >> 2] = c ? c.width : 1;
    HEAPU32[h >> 2] = c ? c.height : 1;
});
EM_JS(void, vw_js_log, (const char* msg), { console.warn("vkweb: " + UTF8ToString(msg)); });

void vw_log(const char* fmt, ...)
{
    char buf[2048];
    va_list ap;
    va_start(ap, fmt);
    vsnprintf(buf, sizeof buf, fmt, ap);
    va_end(ap);
    vw_js_log(buf);
}

static WGPUStringView sv(const char* s) { WGPUStringView v = { s, s ? strlen(s) : 0 }; return v; }

/* ------------------------------------------------------------------ formats */
WGPUTextureFormat vw_format(VkFormat f)
{
    switch (f) {
    case VK_FORMAT_R8_UNORM: return WGPUTextureFormat_R8Unorm;
    case VK_FORMAT_R8_SNORM: return WGPUTextureFormat_R8Snorm;
    case VK_FORMAT_R8_UINT: return WGPUTextureFormat_R8Uint;
    case VK_FORMAT_R8G8_UNORM: return WGPUTextureFormat_RG8Unorm;
    case VK_FORMAT_R8G8B8A8_UNORM: return WGPUTextureFormat_RGBA8Unorm;
    case VK_FORMAT_R8G8B8A8_SRGB: return WGPUTextureFormat_RGBA8UnormSrgb;
    case VK_FORMAT_R8G8B8A8_SNORM: return WGPUTextureFormat_RGBA8Snorm;
    case VK_FORMAT_R8G8B8A8_UINT: return WGPUTextureFormat_RGBA8Uint;
    case VK_FORMAT_B8G8R8A8_UNORM: return WGPUTextureFormat_BGRA8Unorm;
    case VK_FORMAT_B8G8R8A8_SRGB: return WGPUTextureFormat_BGRA8UnormSrgb;
    case VK_FORMAT_R16_SFLOAT: return WGPUTextureFormat_R16Float;
    case VK_FORMAT_R16_UINT: return WGPUTextureFormat_R16Uint;
    case VK_FORMAT_R16G16_SFLOAT: return WGPUTextureFormat_RG16Float;
    case VK_FORMAT_R16G16B16A16_SFLOAT: return WGPUTextureFormat_RGBA16Float;
    case VK_FORMAT_R32_SFLOAT: return WGPUTextureFormat_R32Float;
    case VK_FORMAT_R32_UINT: return WGPUTextureFormat_R32Uint;
    case VK_FORMAT_R32_SINT: return WGPUTextureFormat_R32Sint;
    case VK_FORMAT_R32G32_SFLOAT: return WGPUTextureFormat_RG32Float;
    case VK_FORMAT_R32G32_UINT: return WGPUTextureFormat_RG32Uint;
    case VK_FORMAT_R32G32B32A32_SFLOAT: return WGPUTextureFormat_RGBA32Float;
    case VK_FORMAT_R32G32B32A32_UINT: return WGPUTextureFormat_RGBA32Uint;
    case VK_FORMAT_R32G32B32A32_SINT: return WGPUTextureFormat_RGBA32Sint;
    case VK_FORMAT_A2B10G10R10_UNORM_PACK32: return WGPUTextureFormat_RGB10A2Unorm;
    case VK_FORMAT_B10G11R11_UFLOAT_PACK32: return WGPUTextureFormat_RG11B10Ufloat;
    case VK_FORMAT_D16_UNORM: return WGPUTextureFormat_Depth16Unorm;
    case VK_FORMAT_D32_SFLOAT: return WGPUTextureFormat_Depth32Float;
    case VK_FORMAT_X8_D24_UNORM_PACK32: return WGPUTextureFormat_Depth24Plus;
    case VK_FORMAT_D24_UNORM_S8_UINT: return WGPUTextureFormat_Depth24PlusStencil8;
    case VK_FORMAT_D32_SFLOAT_S8_UINT: return WGPUTextureFormat_Depth32FloatStencil8;
    case VK_FORMAT_BC1_RGB_UNORM_BLOCK: case VK_FORMAT_BC1_RGBA_UNORM_BLOCK: return WGPUTextureFormat_BC1RGBAUnorm;   /* an RGB block never uses the transparent code */
    case VK_FORMAT_BC1_RGB_SRGB_BLOCK: case VK_FORMAT_BC1_RGBA_SRGB_BLOCK: return WGPUTextureFormat_BC1RGBAUnormSrgb;
    case VK_FORMAT_BC3_UNORM_BLOCK: return WGPUTextureFormat_BC3RGBAUnorm;
    case VK_FORMAT_BC3_SRGB_BLOCK: return WGPUTextureFormat_BC3RGBAUnormSrgb;
    case VK_FORMAT_BC4_UNORM_BLOCK: return WGPUTextureFormat_BC4RUnorm;
    case VK_FORMAT_BC5_UNORM_BLOCK: return WGPUTextureFormat_BC5RGUnorm;
    case VK_FORMAT_BC7_UNORM_BLOCK: return WGPUTextureFormat_BC7RGBAUnorm;
    case VK_FORMAT_BC7_SRGB_BLOCK: return WGPUTextureFormat_BC7RGBAUnormSrgb;
    default: return WGPUTextureFormat_Undefined;
    }
}

/* the bytes of one 4x4 block of a block-compressed format, 0 for any other */
static bool format_is_block(VkFormat f);
static uint32_t block_bytes(VkFormat f);
uint32_t vw_block_bytes(VkFormat f) { return format_is_block(f) ? block_bytes(f) : 0; }

uint32_t vw_texel_bytes(VkFormat f)
{
    switch (f) {
    case VK_FORMAT_R8_UNORM: case VK_FORMAT_R8_UINT: case VK_FORMAT_R8_SNORM: return 1;
    case VK_FORMAT_R8G8_UNORM: case VK_FORMAT_R16_SFLOAT: case VK_FORMAT_R16_UINT: case VK_FORMAT_D16_UNORM: return 2;
    case VK_FORMAT_R16G16B16A16_SFLOAT: case VK_FORMAT_R32G32_SFLOAT: case VK_FORMAT_R32G32_UINT: return 8;
    case VK_FORMAT_R32G32B32A32_SFLOAT: case VK_FORMAT_R32G32B32A32_UINT: case VK_FORMAT_R32G32B32A32_SINT: return 16;
    default: return 4;
    }
}

static bool format_is_block(VkFormat f) { return f >= VK_FORMAT_BC1_RGB_UNORM_BLOCK && f <= VK_FORMAT_BC7_SRGB_BLOCK; }
static uint32_t block_bytes(VkFormat f)
{
    switch (f) {
    case VK_FORMAT_BC1_RGB_UNORM_BLOCK: case VK_FORMAT_BC1_RGB_SRGB_BLOCK:
    case VK_FORMAT_BC1_RGBA_UNORM_BLOCK: case VK_FORMAT_BC1_RGBA_SRGB_BLOCK: case VK_FORMAT_BC4_UNORM_BLOCK: case VK_FORMAT_BC4_SNORM_BLOCK: return 8;
    default: return 16;
    }
}

bool vw_format_is_depth(VkFormat f)
{
    return f == VK_FORMAT_D16_UNORM || f == VK_FORMAT_D32_SFLOAT || f == VK_FORMAT_X8_D24_UNORM_PACK32 ||
           f == VK_FORMAT_D24_UNORM_S8_UINT || f == VK_FORMAT_D32_SFLOAT_S8_UINT;
}
bool vw_format_has_stencil(VkFormat f) { return f == VK_FORMAT_D24_UNORM_S8_UINT || f == VK_FORMAT_D32_SFLOAT_S8_UINT; }
bool vw_format_is_int(VkFormat f, bool* is_signed)
{
    *is_signed = f == VK_FORMAT_R32_SINT || f == VK_FORMAT_R32G32B32A32_SINT;
    switch (f) {
    case VK_FORMAT_R8_UINT: case VK_FORMAT_R8G8B8A8_UINT: case VK_FORMAT_R16_UINT: case VK_FORMAT_R32_UINT:
    case VK_FORMAT_R32G32_UINT: case VK_FORMAT_R32G32B32A32_UINT: case VK_FORMAT_R32_SINT: case VK_FORMAT_R32G32B32A32_SINT:
        return true;
    default: return false;
    }
}

/* ------------------------------------------------------------------ instance / physical device / device */
static int g_instance_dummy, g_physical_dummy, g_device_dummy, g_queue_dummy;

static VkResult VKAPI_CALL w_EnumerateInstanceVersion(uint32_t* v) { *v = VK_API_VERSION_1_3; return VK_SUCCESS; }

static VkResult fill_props(uint32_t* count, VkExtensionProperties* out, const char* const* names, uint32_t n)
{
    if (!out) { *count = n; return VK_SUCCESS; }
    uint32_t k = *count < n ? *count : n;
    for (uint32_t i = 0; i < k; i++) { memset(&out[i], 0, sizeof out[i]); snprintf(out[i].extensionName, sizeof out[i].extensionName, "%s", names[i]); out[i].specVersion = 1; }
    *count = k;
    return k < n ? VK_INCOMPLETE : VK_SUCCESS;
}

static VkResult VKAPI_CALL w_EnumerateInstanceExtensionProperties(const char* layer, uint32_t* count, VkExtensionProperties* out)
{
    static const char* names[] = { VK_KHR_SURFACE_EXTENSION_NAME, "VK_KHR_win32_surface" };
    if (layer) { *count = 0; return VK_SUCCESS; }
    return fill_props(count, out, names, 2);
}
static VkResult VKAPI_CALL w_EnumerateInstanceLayerProperties(uint32_t* count, VkLayerProperties* out) { (void)out; *count = 0; return VK_SUCCESS; }

static void request_limits(void);

static VkResult VKAPI_CALL w_CreateInstance(const VkInstanceCreateInfo* ci, const VkAllocationCallbacks* a, VkInstance* out)
{
    (void)ci; (void)a;
    if (!g_vw.instance) {
        WGPUInstanceFeatureName feats[] = { WGPUInstanceFeatureName_TimedWaitAny };
        WGPUInstanceDescriptor d = WGPU_INSTANCE_DESCRIPTOR_INIT;
        d.requiredFeatureCount = 1;
        d.requiredFeatures = feats;
        g_vw.instance = wgpuCreateInstance(&d);
        if (!g_vw.instance) return VK_ERROR_INITIALIZATION_FAILED;
    }
    *out = (VkInstance)&g_instance_dummy;
    return VK_SUCCESS;
}
static void VKAPI_CALL w_DestroyInstance(VkInstance i, const VkAllocationCallbacks* a) { (void)i; (void)a; }

static VkResult VKAPI_CALL w_EnumeratePhysicalDevices(VkInstance i, uint32_t* count, VkPhysicalDevice* out)
{
    (void)i;
    if (!g_vw.device) {
        int h = vw_js_import_device();
        if (!h) { *count = 0; return VK_SUCCESS; }
        g_vw.device = (WGPUDevice)(uintptr_t)h;
        g_vw.queue = wgpuDeviceGetQueue(g_vw.device);
        WGPULimits lim = WGPU_LIMITS_INIT;
        wgpuDeviceGetLimits(g_vw.device, &lim);
        g_vw.limits = lim;
        g_vw.multi_draw = wgpuDeviceHasFeature(g_vw.device, WGPUFeatureName_MultiDrawIndirect);
        g_vw.has_bc = wgpuDeviceHasFeature(g_vw.device, WGPUFeatureName_TextureCompressionBC);
        g_vw.f32_filterable = wgpuDeviceHasFeature(g_vw.device, WGPUFeatureName_Float32Filterable);
        if (!g_vw.has_bc) vw_log("no BC textures on this GPU: block-compressed textures are decoded to plain texels, at half size");
        if (!g_vw.f32_filterable) vw_log("no filtering of 32-bit float textures on this GPU: textures are sampled unfiltered");
        g_vw.timestamp = false;
        WGPUAdapterInfo info = WGPU_ADAPTER_INFO_INIT;
        snprintf(g_vw.name, sizeof g_vw.name, "WebGPU");
        (void)info;
        request_limits();
    }
    if (!out) { *count = 1; return VK_SUCCESS; }
    if (*count < 1) return VK_INCOMPLETE;
    out[0] = (VkPhysicalDevice)&g_physical_dummy;
    *count = 1;
    return VK_SUCCESS;
}

EM_JS(void, vw_js_device_name, (char* out, int cap), {
    var info = Module.sgpuAdapterInfo || {};
    var s = "WebGPU" + (info.vendor ? " " + info.vendor : "") + (info.architecture ? " " + info.architecture : "") + (info.description ? " (" + info.description + ")" : "");
    stringToUTF8(s, out, cap);
});

static void request_limits(void)
{
    vw_js_device_name(g_vw.name, sizeof g_vw.name);
    g_vw.heap_max = g_vw.limits.maxStorageBufferBindingSize;
    if (g_vw.limits.maxBufferSize < g_vw.heap_max) g_vw.heap_max = g_vw.limits.maxBufferSize;
    g_vw.heap_max &= ~(uint64_t)255;
}

static void VKAPI_CALL w_GetPhysicalDeviceProperties(VkPhysicalDevice p, VkPhysicalDeviceProperties* out)
{
    (void)p;
    memset(out, 0, sizeof *out);
    out->apiVersion = VK_API_VERSION_1_3;
    out->driverVersion = 1;
    out->vendorID = 0x5747; /* "WG" */
    out->deviceID = 1;
    out->deviceType = VK_PHYSICAL_DEVICE_TYPE_DISCRETE_GPU;
    snprintf(out->deviceName, sizeof out->deviceName, "%s", g_vw.name);
    VkPhysicalDeviceLimits* l = &out->limits;
    l->maxImageDimension1D = g_vw.limits.maxTextureDimension1D;
    l->maxImageDimension2D = g_vw.limits.maxTextureDimension2D;
    l->maxImageDimension3D = g_vw.limits.maxTextureDimension3D;
    l->maxImageDimensionCube = g_vw.limits.maxTextureDimension2D;
    l->maxImageArrayLayers = g_vw.limits.maxTextureArrayLayers;
    l->maxStorageBufferRange = (uint32_t)(g_vw.heap_max > 0xFFFFFFFFu ? 0xFFFFFFFFu : g_vw.heap_max);
    l->maxUniformBufferRange = 1u << 30;
    l->maxPushConstantsSize = VW_TABLE_PUSH_BYTES;
    l->maxBoundDescriptorSets = 4;
    l->maxComputeWorkGroupInvocations = g_vw.limits.maxComputeInvocationsPerWorkgroup;
    l->maxComputeWorkGroupSize[0] = g_vw.limits.maxComputeWorkgroupSizeX;
    l->maxComputeWorkGroupSize[1] = g_vw.limits.maxComputeWorkgroupSizeY;
    l->maxComputeWorkGroupSize[2] = g_vw.limits.maxComputeWorkgroupSizeZ;
    l->maxComputeWorkGroupCount[0] = l->maxComputeWorkGroupCount[1] = l->maxComputeWorkGroupCount[2] = g_vw.limits.maxComputeWorkgroupsPerDimension;
    l->maxComputeSharedMemorySize = g_vw.limits.maxComputeWorkgroupStorageSize;
    l->minStorageBufferOffsetAlignment = 256;
    l->minUniformBufferOffsetAlignment = 256;
    l->minMemoryMapAlignment = 64;
    l->timestampComputeAndGraphics = VK_FALSE;
    l->timestampPeriod = 1.0f;
    l->maxColorAttachments = g_vw.limits.maxColorAttachments;
    l->maxDrawIndirectCount = 1u << 30;
    l->maxViewports = 1;
    l->maxViewportDimensions[0] = l->maxViewportDimensions[1] = g_vw.limits.maxTextureDimension2D;
    l->maxFramebufferWidth = l->maxFramebufferHeight = g_vw.limits.maxTextureDimension2D;
    l->maxSamplerAnisotropy = 16;
    l->nonCoherentAtomSize = 4;
}

static void VKAPI_CALL w_GetPhysicalDeviceProperties2(VkPhysicalDevice p, VkPhysicalDeviceProperties2* out)
{
    w_GetPhysicalDeviceProperties(p, &out->properties);
    for (VkBaseOutStructure* s = out->pNext; s; s = s->pNext) {
        if (s->sType == VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_PUSH_DESCRIPTOR_PROPERTIES_KHR)
            ((VkPhysicalDevicePushDescriptorPropertiesKHR*)s)->maxPushDescriptors = 32;
    }
}

static void VKAPI_CALL w_GetPhysicalDeviceFeatures2(VkPhysicalDevice p, VkPhysicalDeviceFeatures2* out)
{
    (void)p;
    VkPhysicalDeviceFeatures* f = &out->features;
    memset(f, 0, sizeof *f);
    f->fragmentStoresAndAtomics = VK_TRUE;
    f->vertexPipelineStoresAndAtomics = VK_TRUE;
    f->shaderInt64 = VK_TRUE;   /* demoted by spvweb */
    f->samplerAnisotropy = VK_TRUE;
    f->textureCompressionBC = VK_TRUE;
    f->independentBlend = VK_TRUE;
    f->imageCubeArray = VK_TRUE;
    f->shaderStorageImageWriteWithoutFormat = VK_TRUE;
    f->shaderStorageImageReadWithoutFormat = VK_TRUE;
    for (VkBaseOutStructure* s = out->pNext; s; s = s->pNext) {
        if (s->sType == VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_VULKAN_1_3_FEATURES) {
            VkPhysicalDeviceVulkan13Features* x = (void*)s;
            x->dynamicRendering = x->synchronization2 = x->maintenance4 = x->shaderDemoteToHelperInvocation = VK_TRUE;
            x->shaderTerminateInvocation = VK_TRUE;
        } else if (s->sType == VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_VULKAN_1_2_FEATURES) {
            VkPhysicalDeviceVulkan12Features* x = (void*)s;
            x->bufferDeviceAddress = x->timelineSemaphore = x->descriptorIndexing = x->scalarBlockLayout = VK_TRUE;
            x->runtimeDescriptorArray = x->shaderSampledImageArrayNonUniformIndexing = x->descriptorBindingPartiallyBound = VK_TRUE;
            x->descriptorBindingVariableDescriptorCount = x->shaderStorageBufferArrayNonUniformIndexing = VK_TRUE;
            x->uniformAndStorageBuffer8BitAccess = x->storageBuffer8BitAccess = VK_FALSE;
            x->vulkanMemoryModel = VK_TRUE;
            x->drawIndirectCount = VK_TRUE;
        } else if (s->sType == VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_VULKAN_1_1_FEATURES) {
            VkPhysicalDeviceVulkan11Features* x = (void*)s;
            x->shaderDrawParameters = VK_TRUE;
        }
    }
}

static void VKAPI_CALL w_GetPhysicalDeviceMemoryProperties(VkPhysicalDevice p, VkPhysicalDeviceMemoryProperties* out)
{
    (void)p;
    memset(out, 0, sizeof *out);
    out->memoryHeapCount = 2;
    out->memoryHeaps[0].size = g_vw.heap_max; out->memoryHeaps[0].flags = VK_MEMORY_HEAP_DEVICE_LOCAL_BIT;
    out->memoryHeaps[1].size = 1ull << 31;
    out->memoryTypeCount = 5;
    out->memoryTypes[0] = (VkMemoryType){ VK_MEMORY_PROPERTY_DEVICE_LOCAL_BIT, 0 };
    out->memoryTypes[1] = (VkMemoryType){ VK_MEMORY_PROPERTY_HOST_VISIBLE_BIT | VK_MEMORY_PROPERTY_HOST_COHERENT_BIT, 1 };
    out->memoryTypes[2] = (VkMemoryType){ VK_MEMORY_PROPERTY_HOST_VISIBLE_BIT | VK_MEMORY_PROPERTY_HOST_COHERENT_BIT | VK_MEMORY_PROPERTY_HOST_CACHED_BIT, 1 };
    out->memoryTypes[3] = (VkMemoryType){ VK_MEMORY_PROPERTY_DEVICE_LOCAL_BIT, 0 };
    out->memoryTypes[4] = (VkMemoryType){ VK_MEMORY_PROPERTY_DEVICE_LOCAL_BIT, 0 };   /* VW_MEM_ATOMIC: the arena */
}

static void VKAPI_CALL w_GetPhysicalDeviceQueueFamilyProperties(VkPhysicalDevice p, uint32_t* count, VkQueueFamilyProperties* out)
{
    (void)p;
    if (!out) { *count = 1; return; }
    if (*count < 1) return;
    memset(out, 0, sizeof *out);
    out->queueFlags = VK_QUEUE_GRAPHICS_BIT | VK_QUEUE_COMPUTE_BIT | VK_QUEUE_TRANSFER_BIT;
    out->queueCount = 1;
    out->timestampValidBits = 0;
    *count = 1;
}

static VkResult VKAPI_CALL w_EnumerateDeviceExtensionProperties(VkPhysicalDevice p, const char* layer, uint32_t* count, VkExtensionProperties* out)
{
    (void)p;
    static const char* names[] = { VK_KHR_PUSH_DESCRIPTOR_EXTENSION_NAME, VK_KHR_SWAPCHAIN_EXTENSION_NAME };
    if (layer) { *count = 0; return VK_SUCCESS; }
    return fill_props(count, out, names, 2);
}

static void VKAPI_CALL w_GetPhysicalDeviceFormatProperties(VkPhysicalDevice p, VkFormat f, VkFormatProperties* out)
{
    (void)p;
    memset(out, 0, sizeof *out);
    if (vw_format(f) == WGPUTextureFormat_Undefined) return;
    bool sgn;
    VkFormatFeatureFlags ff = VK_FORMAT_FEATURE_SAMPLED_IMAGE_BIT | VK_FORMAT_FEATURE_TRANSFER_SRC_BIT | VK_FORMAT_FEATURE_TRANSFER_DST_BIT |
                              VK_FORMAT_FEATURE_BLIT_SRC_BIT;
    const bool f32 = f == VK_FORMAT_R32_SFLOAT || f == VK_FORMAT_R32G32_SFLOAT || f == VK_FORMAT_R32G32B32A32_SFLOAT;
    if (!vw_format_is_int(f, &sgn) && (g_vw.f32_filterable || !f32)) ff |= VK_FORMAT_FEATURE_SAMPLED_IMAGE_FILTER_LINEAR_BIT;
    if (!format_is_block(f)) ff |= VK_FORMAT_FEATURE_BLIT_DST_BIT | (vw_format_is_depth(f) ? VK_FORMAT_FEATURE_DEPTH_STENCIL_ATTACHMENT_BIT
                                                                                             : VK_FORMAT_FEATURE_COLOR_ATTACHMENT_BIT | VK_FORMAT_FEATURE_STORAGE_IMAGE_BIT);
    /* pipeline.c blends only on formats that say so */
    if ((ff & VK_FORMAT_FEATURE_COLOR_ATTACHMENT_BIT) && !vw_format_is_int(f, &sgn) && (!f32 || (g_vw.device && wgpuDeviceHasFeature(g_vw.device, WGPUFeatureName_Float32Blendable))))
        ff |= VK_FORMAT_FEATURE_COLOR_ATTACHMENT_BLEND_BIT;
    out->optimalTilingFeatures = ff;
}

static VkResult VKAPI_CALL w_CreateDevice(VkPhysicalDevice p, const VkDeviceCreateInfo* ci, const VkAllocationCallbacks* a, VkDevice* out)
{
    (void)p; (void)ci; (void)a;
    if (!g_vw.device) return VK_ERROR_INITIALIZATION_FAILED;
    vw_internal_pipelines();
    *out = (VkDevice)&g_device_dummy;
    return VK_SUCCESS;
}
static void VKAPI_CALL w_DestroyDevice(VkDevice d, const VkAllocationCallbacks* a) { (void)d; (void)a; vw_wait_all(); }
static void VKAPI_CALL w_GetDeviceQueue(VkDevice d, uint32_t f, uint32_t i, VkQueue* out) { (void)d; (void)f; (void)i; *out = (VkQueue)&g_queue_dummy; }
static VkResult VKAPI_CALL w_DeviceWaitIdle(VkDevice d) { (void)d; vw_wait_all(); return VK_SUCCESS; }
static VkResult VKAPI_CALL w_QueueWaitIdle(VkQueue q) { (void)q; vw_wait_all(); return VK_SUCCESS; }

/* ------------------------------------------------------------------ heap */
static void heap_free_insert(uint64_t off, uint64_t size)
{
    vw_device* d = &g_vw;
    if (d->free_count + 1 > d->free_cap) {
        d->free_cap = d->free_cap ? d->free_cap * 2 : 64;
        d->free_list = realloc(d->free_list, d->free_cap * sizeof *d->free_list);
    }
    uint32_t i = 0;
    while (i < d->free_count && d->free_list[i].off < off) i++;
    memmove(&d->free_list[i + 1], &d->free_list[i], (d->free_count - i) * sizeof *d->free_list);
    d->free_list[i].off = off;
    d->free_list[i].size = size;
    d->free_count++;
    /* merge with neighbours */
    if (i + 1 < d->free_count && d->free_list[i].off + d->free_list[i].size == d->free_list[i + 1].off) {
        d->free_list[i].size += d->free_list[i + 1].size;
        memmove(&d->free_list[i + 1], &d->free_list[i + 2], (d->free_count - i - 2) * sizeof *d->free_list);
        d->free_count--;
    }
    if (i > 0 && d->free_list[i - 1].off + d->free_list[i - 1].size == d->free_list[i].off) {
        d->free_list[i - 1].size += d->free_list[i].size;
        memmove(&d->free_list[i], &d->free_list[i + 1], (d->free_count - i - 1) * sizeof *d->free_list);
        d->free_count--;
    }
}

static WGPUBuffer make_buffer(uint64_t size, WGPUBufferUsage usage, const char* label)
{
    WGPUBufferDescriptor bd = WGPU_BUFFER_DESCRIPTOR_INIT;
    bd.label = sv(label);
    bd.size = size;
    bd.usage = usage;
    return wgpuDeviceCreateBuffer(g_vw.device, &bd);
}

static void arena_setup(void);
static bool heap_grow(uint64_t need)
{
    vw_device* d = &g_vw;
    if (!d->heap_size) arena_setup();
    uint64_t used = d->heap_size ? d->heap_size : d->arena_bytes;   /* the first heap's free space starts after the arena */
    uint64_t size = d->heap_size ? d->heap_size * 2 : 64ull << 20;
    while (size < used + need || size < 2 * d->arena_bytes) size *= 2;
    if (size > d->heap_max) size = d->heap_max;
    if (size < used + need) return false;
    WGPUBuffer nb = make_buffer(size, WGPUBufferUsage_Storage | WGPUBufferUsage_CopySrc | WGPUBufferUsage_CopyDst, "sgpu heap");
    if (!nb) return false;
    if (d->heap) {
        /* move the contents now, in its own submission: later writes and submits are ordered after it */
        WGPUCommandEncoder enc = wgpuDeviceCreateCommandEncoder(d->device, NULL);
        wgpuCommandEncoderCopyBufferToBuffer(enc, d->heap, 0, nb, 0, d->heap_size);
        WGPUCommandBuffer cb = wgpuCommandEncoderFinish(enc, NULL);
        wgpuQueueSubmit(d->queue, 1, &cb);
        wgpuCommandBufferRelease(cb);
        wgpuCommandEncoderRelease(enc);
        wgpuBufferDestroy(d->heap);
        wgpuBufferRelease(d->heap);
    }
    if (!d->heap_size) heap_free_insert(d->arena_bytes, size - d->arena_bytes);   /* [0, arena) is the arena's */
    else heap_free_insert(d->heap_size, size - d->heap_size);
    d->heap = nb;
    d->heap_size = size;
    d->heap_generation++;
    return true;
}

/* the arena: heap bytes [0, arena_bytes), for buffers created with VW_USAGE_ATOMICS (spvweb lower.js "arena" mode
   binds it atomically on its own, and the rest of the heap plainly); a small first-fit list */
static struct { uint64_t off, size; } g_arena_free[256];
static uint32_t g_arena_count;

/* the arena's size, before the heap exists: the project's sgpu.web.arenaMB (web_main.c), else heap_max / 16 within
   [16, 64] MB. Fixed once the heap exists (arena addresses can't move). */
void vkweb_set_arena_bytes(uint64_t bytes)
{
    if (g_vw.heap_size || !bytes) return;
    g_vw.arena_bytes = (bytes + 255) & ~(uint64_t)255;
}
const char* vkweb_fatal(void) { return g_vw.fatal[0] ? g_vw.fatal : NULL; }
static void arena_setup(void)
{
    vw_device* d = &g_vw;
    if (!d->arena_bytes) {
        uint64_t b = d->heap_max / 16;
        if (b < (16ull << 20)) b = 16ull << 20;
        if (b > (64ull << 20)) b = 64ull << 20;
        d->arena_bytes = b;
    }
    if (d->arena_bytes > d->heap_max / 2) d->arena_bytes = (d->heap_max / 2) & ~(uint64_t)255;
    g_arena_free[0].off = 0;
    g_arena_free[0].size = d->arena_bytes;
    g_arena_count = 1;
}
static bool arena_alloc(uint64_t size, uint64_t* out)
{
    size = (size + 255) & ~(uint64_t)255;
    for (uint32_t i = 0; i < g_arena_count; i++) {
        if (g_arena_free[i].size < size) continue;
        *out = g_arena_free[i].off;
        g_arena_free[i].off += size;
        g_arena_free[i].size -= size;
        if (!g_arena_free[i].size) { memmove(&g_arena_free[i], &g_arena_free[i + 1], (g_arena_count - i - 1) * sizeof g_arena_free[0]); g_arena_count--; }
        return true;
    }
    return false;
}
static void arena_free(uint64_t off, uint64_t size)
{
    uint32_t i = 0;
    while (i < g_arena_count && g_arena_free[i].off < off) i++;
    if (g_arena_count >= 256) return;   /* leaks a fragment */
    memmove(&g_arena_free[i + 1], &g_arena_free[i], (g_arena_count - i) * sizeof g_arena_free[0]);
    g_arena_free[i].off = off; g_arena_free[i].size = size; g_arena_count++;
    if (i + 1 < g_arena_count && off + size == g_arena_free[i + 1].off) {
        g_arena_free[i].size += g_arena_free[i + 1].size;
        memmove(&g_arena_free[i + 1], &g_arena_free[i + 2], (g_arena_count - i - 2) * sizeof g_arena_free[0]); g_arena_count--;
    }
    if (i > 0 && g_arena_free[i - 1].off + g_arena_free[i - 1].size == g_arena_free[i].off) {
        g_arena_free[i - 1].size += g_arena_free[i].size;
        memmove(&g_arena_free[i], &g_arena_free[i + 1], (g_arena_count - i - 1) * sizeof g_arena_free[0]); g_arena_count--;
    }
}
static void heap_release(uint64_t off, uint64_t size)
{
    if (off < g_vw.arena_bytes) arena_free(off, size); else heap_free_insert(off, size);
}

static bool heap_alloc(uint64_t size, uint64_t* out)
{
    vw_device* d = &g_vw;
    size = (size + 255) & ~(uint64_t)255;
    for (int attempt = 0; attempt < 2; attempt++) {
        for (uint32_t i = 0; i < d->free_count; i++) {
            if (d->free_list[i].size >= size) {
                *out = d->free_list[i].off;
                if (*out + size > d->heap_hwm) d->heap_hwm = *out + size;
                d->free_list[i].off += size;
                d->free_list[i].size -= size;
                if (!d->free_list[i].size) {
                    memmove(&d->free_list[i], &d->free_list[i + 1], (d->free_count - i - 1) * sizeof *d->free_list);
                    d->free_count--;
                }
                return true;
            }
        }
        if (!heap_grow(size)) return false;
    }
    return false;
}

/* upload memory: shaders may read it through buffer addresses the commands don't show, so small allocations are
   written whole before every submission (vkweb_cmd.c) */
static vw_memory** g_uploads;
static uint32_t g_upload_count, g_upload_cap;
void vw_upload_track(vw_memory* m, bool add)
{
    if (add) {
        if (g_upload_count + 1 > g_upload_cap) { g_upload_cap = g_upload_cap ? g_upload_cap * 2 : 64; g_uploads = realloc(g_uploads, g_upload_cap * sizeof *g_uploads); }
        g_uploads[g_upload_count++] = m;
        return;
    }
    for (uint32_t i = 0; i < g_upload_count; i++) if (g_uploads[i] == m) { g_uploads[i] = g_uploads[--g_upload_count]; return; }
}
uint32_t vw_uploads(vw_memory*** out) { *out = g_uploads; return g_upload_count; }

uint64_t vw_buffer_heap(vw_buffer* b) { return b && b->mem ? b->mem->heap_off + b->mem_off : 0; }

WGPUBuffer vw_get_stream(uint64_t bytes)
{
    vw_device* d = &g_vw;
    if (bytes > d->stream_size) {
        uint64_t size = d->stream_size ? d->stream_size : 1u << 20;
        while (size < bytes) size *= 2;
        if (d->stream) { wgpuBufferDestroy(d->stream); wgpuBufferRelease(d->stream); }
        d->stream = make_buffer(size, WGPUBufferUsage_Uniform | WGPUBufferUsage_Storage | WGPUBufferUsage_CopySrc | WGPUBufferUsage_CopyDst, "sgpu stream");
        d->stream_size = size;
        d->heap_generation++; /* bind groups reference it */
    }
    return d->stream;
}

WGPUBuffer vw_get_mirror(uint64_t bytes)
{
    vw_device* d = &g_vw;
    if (bytes > d->mirror_size) {
        uint64_t size = d->heap_size > bytes ? d->heap_size : bytes;
        if (d->mirror) { wgpuBufferDestroy(d->mirror); wgpuBufferRelease(d->mirror); }
        d->mirror = make_buffer(size, WGPUBufferUsage_Storage | WGPUBufferUsage_CopyDst, "sgpu heap (vertex mirror)");
        d->mirror_size = size;
        d->heap_generation++;
    }
    return d->mirror;
}

WGPUBuffer vw_get_scratch(uint64_t bytes)
{
    vw_device* d = &g_vw;
    if (bytes > d->scratch_size) {
        uint64_t size = d->scratch_size ? d->scratch_size : 1u << 20;
        while (size < bytes) size *= 2;
        if (d->scratch) { wgpuBufferDestroy(d->scratch); wgpuBufferRelease(d->scratch); }
        d->scratch = make_buffer(size, WGPUBufferUsage_Storage | WGPUBufferUsage_CopySrc | WGPUBufferUsage_CopyDst |
                                       WGPUBufferUsage_Index | WGPUBufferUsage_Indirect, "sgpu scratch");
        d->scratch_size = size;
        d->heap_generation++;
    }
    return d->scratch;
}

WGPUBuffer vw_get_mapbuf(uint64_t bytes)
{
    vw_device* d = &g_vw;
    for (uint32_t i = 0; i < d->mappool_count; i++) {
        if (d->mappool_size[i] >= bytes) {
            WGPUBuffer b = d->mappool[i];
            d->mappool[i] = d->mappool[d->mappool_count - 1];
            d->mappool_size[i] = d->mappool_size[d->mappool_count - 1];
            d->mappool_count--;
            return b;
        }
    }
    uint64_t size = 64u << 10;
    while (size < bytes) size *= 2;
    return make_buffer(size, WGPUBufferUsage_MapRead | WGPUBufferUsage_CopyDst, "sgpu readback");
}

void vw_put_mapbuf(WGPUBuffer b, uint64_t size)
{
    vw_device* d = &g_vw;
    if (d->mappool_count < 16) { d->mappool[d->mappool_count] = b; d->mappool_size[d->mappool_count] = size; d->mappool_count++; }
    else { wgpuBufferDestroy(b); wgpuBufferRelease(b); }
}

/* ------------------------------------------------------------------ memory, buffers */
static VkResult VKAPI_CALL w_AllocateMemory(VkDevice dev, const VkMemoryAllocateInfo* ai, const VkAllocationCallbacks* a, VkDeviceMemory* out)
{
    (void)dev; (void)a;
    vw_memory* m = calloc(1, sizeof *m);
    m->size = ai->allocationSize;
    m->type = ai->memoryTypeIndex;
    if (m->type != VW_MEM_IMAGE) {
        bool placed = false;
        if (m->type == VW_MEM_ATOMIC) {
            if (!g_vw.heap && !heap_grow(256)) { free(m); return VK_ERROR_OUT_OF_DEVICE_MEMORY; }
            placed = arena_alloc(m->size, &m->heap_off);
            if (!placed) {
                snprintf(g_vw.fatal, sizeof g_vw.fatal, "The web build's atomic arena (%.2f MB) is full (a buffer of %llu KB didn't fit): "
                         "raise sgpu.web.arenaMB in project.json", g_vw.arena_bytes / 1048576.0, (unsigned long long)(m->size >> 10));
                vw_log("%s", g_vw.fatal);
            }
        }
        if (!placed && !heap_alloc(m->size, &m->heap_off)) { free(m); return VK_ERROR_OUT_OF_DEVICE_MEMORY; }
        m->in_heap = true;
        if (m->type == VW_MEM_UPLOAD || m->type == VW_MEM_READBACK) {
            m->shadow = calloc(1, (size_t)m->size);
            if (m->type == VW_MEM_UPLOAD) vw_upload_track(m, true);
            if (!m->shadow) { heap_release(m->heap_off, (m->size + 255) & ~(uint64_t)255); free(m); return VK_ERROR_OUT_OF_HOST_MEMORY; }
        }
    }
    *out = VW_H(VkDeviceMemory, m);
    return VK_SUCCESS;
}

void vw_forget_memory(vw_memory* m);

static void VKAPI_CALL w_FreeMemory(VkDevice dev, VkDeviceMemory mem, const VkAllocationCallbacks* a)
{
    (void)dev; (void)a;
    vw_memory* m = VW_P(vw_memory, mem);
    if (!m) return;
    vw_forget_memory(m);
    if (m->type == VW_MEM_UPLOAD) vw_upload_track(m, false);
    if (m->in_heap) heap_release(m->heap_off, (m->size + 255) & ~(uint64_t)255);
    free(m->shadow);
    free(m->sent);
    free(m);
}

static VkResult VKAPI_CALL w_MapMemory(VkDevice dev, VkDeviceMemory mem, VkDeviceSize off, VkDeviceSize size, VkMemoryMapFlags f, void** out)
{
    (void)dev; (void)size; (void)f;
    vw_memory* m = VW_P(vw_memory, mem);
    if (!m->shadow) return VK_ERROR_MEMORY_MAP_FAILED;
    *out = m->shadow + off;
    return VK_SUCCESS;
}
static void VKAPI_CALL w_UnmapMemory(VkDevice dev, VkDeviceMemory mem) { (void)dev; (void)mem; }
static VkResult VKAPI_CALL w_FlushOrInvalidate(VkDevice dev, uint32_t n, const VkMappedMemoryRange* r) { (void)dev; (void)n; (void)r; return VK_SUCCESS; }

static VkResult VKAPI_CALL w_CreateBuffer(VkDevice dev, const VkBufferCreateInfo* ci, const VkAllocationCallbacks* a, VkBuffer* out)
{
    (void)dev; (void)a;
    vw_buffer* b = calloc(1, sizeof *b);
    b->size = ci->size;
    b->usage = ci->usage;
    *out = VW_H(VkBuffer, b);
    return VK_SUCCESS;
}
static void VKAPI_CALL w_DestroyBuffer(VkDevice dev, VkBuffer buf, const VkAllocationCallbacks* a) { (void)dev; (void)a; free(VW_P(vw_buffer, buf)); }
static void VKAPI_CALL w_GetBufferMemoryRequirements(VkDevice dev, VkBuffer buf, VkMemoryRequirements* out)
{
    (void)dev;
    vw_buffer* b = VW_P(vw_buffer, buf);
    out->size = (b->size + 255) & ~(VkDeviceSize)255;
    out->alignment = 256;
    out->memoryTypeBits = (b->usage & VW_USAGE_ATOMICS) ? 1u << VW_MEM_ATOMIC : 0x7;
}
static VkResult VKAPI_CALL w_BindBufferMemory(VkDevice dev, VkBuffer buf, VkDeviceMemory mem, VkDeviceSize off)
{
    (void)dev;
    vw_buffer* b = VW_P(vw_buffer, buf);
    b->mem = VW_P(vw_memory, mem);
    b->mem_off = off;
    return VK_SUCCESS;
}
static VkDeviceAddress VKAPI_CALL w_GetBufferDeviceAddress(VkDevice dev, const VkBufferDeviceAddressInfo* info)
{
    (void)dev;
    return vw_buffer_heap(VW_P(vw_buffer, info->buffer));
}

/* ------------------------------------------------------------------ images, views, samplers */
static VkResult VKAPI_CALL w_CreateImage(VkDevice dev, const VkImageCreateInfo* ci, const VkAllocationCallbacks* a, VkImage* out)
{
    (void)dev; (void)a;
    vw_image* im = calloc(1, sizeof *im);
    im->format = ci->format;
    im->wformat = vw_format(ci->format);
    if (im->wformat == WGPUTextureFormat_Undefined) { vw_log("unsupported image format %d", (int)ci->format); free(im); return VK_ERROR_FORMAT_NOT_SUPPORTED; }
    im->width = ci->extent.width; im->height = ci->extent.height; im->depth = ci->extent.depth;
    im->mips = ci->mipLevels; im->layers = ci->arrayLayers; im->type = ci->imageType;
    im->cube_compatible = (ci->flags & VK_IMAGE_CREATE_CUBE_COMPATIBLE_BIT) != 0;
    WGPUTextureDescriptor td = WGPU_TEXTURE_DESCRIPTOR_INIT;
    td.dimension = ci->imageType == VK_IMAGE_TYPE_3D ? WGPUTextureDimension_3D : WGPUTextureDimension_2D;
    td.size.width = im->width; td.size.height = im->height;
    td.size.depthOrArrayLayers = ci->imageType == VK_IMAGE_TYPE_3D ? im->depth : im->layers;
    if (format_is_block(ci->format) && !g_vw.has_bc) {
        /* no BC on this device: plain texels, decoded when they are uploaded; big chains lose their top mip */
        WGPUTextureFormat plain = WGPUTextureFormat_Undefined;
        switch (ci->format) {
        case VK_FORMAT_BC1_RGB_UNORM_BLOCK: case VK_FORMAT_BC1_RGBA_UNORM_BLOCK: plain = WGPUTextureFormat_RGBA8Unorm; break;
        case VK_FORMAT_BC1_RGB_SRGB_BLOCK: case VK_FORMAT_BC1_RGBA_SRGB_BLOCK: plain = WGPUTextureFormat_RGBA8UnormSrgb; break;
        case VK_FORMAT_BC4_UNORM_BLOCK: plain = WGPUTextureFormat_R8Unorm; break;
        case VK_FORMAT_BC5_UNORM_BLOCK: plain = WGPUTextureFormat_RG8Unorm; break;
        default: break;
        }
        if (plain == WGPUTextureFormat_Undefined) { vw_log("block format %d can't be decoded on a device without BC textures", (int)ci->format); free(im); return VK_ERROR_FORMAT_NOT_SUPPORTED; }
        im->wformat = plain;
        im->bc_soft = true;
        im->mip_shift = (im->width >= 1024 && im->height >= 1024 && im->mips > 1 && ci->imageType != VK_IMAGE_TYPE_3D) ? 1 : 0;
        td.size.width = im->width >> im->mip_shift; td.size.height = im->height >> im->mip_shift;
    }
    td.format = im->wformat;
    td.mipLevelCount = im->mips - im->mip_shift;
    td.sampleCount = 1;
    WGPUTextureUsage u = WGPUTextureUsage_TextureBinding | WGPUTextureUsage_CopySrc | WGPUTextureUsage_CopyDst;
    bool sgn;
    if (!format_is_block(ci->format)) {
        if (ci->imageType != VK_IMAGE_TYPE_3D) u |= WGPUTextureUsage_RenderAttachment;   /* clears, blits, attachments */
        if ((ci->usage & VK_IMAGE_USAGE_STORAGE_BIT) && !vw_format_is_depth(ci->format) &&
            ci->format != VK_FORMAT_R8G8B8A8_SRGB && ci->format != VK_FORMAT_B8G8R8A8_SRGB && ci->format != VK_FORMAT_R8G8_UNORM)
            u |= WGPUTextureUsage_StorageBinding;
    }
    (void)sgn;
    td.usage = u;
    im->tex = wgpuDeviceCreateTexture(g_vw.device, &td);
    *out = VW_H(VkImage, im);
    return VK_SUCCESS;
}
static void VKAPI_CALL w_DestroyImage(VkDevice dev, VkImage img, const VkAllocationCallbacks* a)
{
    (void)dev; (void)a;
    vw_image* im = VW_P(vw_image, img);
    if (!im) return;
    if (im->tex && !im->swapchain) { wgpuTextureDestroy(im->tex); wgpuTextureRelease(im->tex); }
    g_vw.heap_generation++;
    free(im);
}
static void VKAPI_CALL w_GetImageMemoryRequirements(VkDevice dev, VkImage img, VkMemoryRequirements* out)
{
    (void)dev; (void)img;
    out->size = 256; out->alignment = 256; out->memoryTypeBits = 1u << VW_MEM_IMAGE;
}
static VkResult VKAPI_CALL w_BindImageMemory(VkDevice dev, VkImage img, VkDeviceMemory mem, VkDeviceSize off) { (void)dev; (void)img; (void)mem; (void)off; return VK_SUCCESS; }

static VkResult VKAPI_CALL w_CreateImageView(VkDevice dev, const VkImageViewCreateInfo* ci, const VkAllocationCallbacks* a, VkImageView* out)
{
    (void)dev; (void)a;
    vw_view* v = calloc(1, sizeof *v);
    v->img = VW_P(vw_image, ci->image);
    v->type = ci->viewType;
    v->format = ci->format;
    v->base_mip = ci->subresourceRange.baseMipLevel;
    v->mips = ci->subresourceRange.levelCount == VK_REMAINING_MIP_LEVELS ? v->img->mips - v->base_mip : ci->subresourceRange.levelCount;
    v->base_layer = ci->subresourceRange.baseArrayLayer;
    v->layers = ci->subresourceRange.layerCount == VK_REMAINING_ARRAY_LAYERS ? v->img->layers - v->base_layer : ci->subresourceRange.layerCount;
    *out = VW_H(VkImageView, v);
    return VK_SUCCESS;
}

static void view_release(vw_view* v)
{
    if (v->sampled) { wgpuTextureViewRelease(v->sampled); v->sampled = NULL; }
    if (v->single) { wgpuTextureViewRelease(v->single); v->single = NULL; }
}

static void VKAPI_CALL w_DestroyImageView(VkDevice dev, VkImageView view, const VkAllocationCallbacks* a)
{
    (void)dev; (void)a;
    vw_view* v = VW_P(vw_view, view);
    if (!v) return;
    view_release(v);
    g_vw.heap_generation++;
    free(v);
}

WGPUTextureView vw_view_get(vw_view* v, bool single)
{
    if (v->generation != v->img->generation) { view_release(v); v->generation = v->img->generation; }
    WGPUTextureView* slot = single ? &v->single : &v->sampled;
    if (*slot) return *slot;
    if (!v->img->tex) return NULL;
    WGPUTextureViewDescriptor vd = WGPU_TEXTURE_VIEW_DESCRIPTOR_INIT;
    vd.format = v->img->wformat;
    vd.baseMipLevel = v->base_mip;
    vd.mipLevelCount = single ? 1 : v->mips;
    if (v->img->mip_shift) {   /* a decoded block image without its top mips (vw_image.mip_shift) */
        const uint32_t s = v->img->mip_shift, have = v->img->mips - s;
        vd.baseMipLevel = v->base_mip > s ? v->base_mip - s : 0;
        if (vd.baseMipLevel >= have) vd.baseMipLevel = have - 1;
        if (vd.mipLevelCount > have - vd.baseMipLevel) vd.mipLevelCount = have - vd.baseMipLevel;
    }
    vd.baseArrayLayer = v->base_layer;
    switch (v->type) {
    case VK_IMAGE_VIEW_TYPE_3D: vd.dimension = WGPUTextureViewDimension_3D; vd.arrayLayerCount = 1; break;
    case VK_IMAGE_VIEW_TYPE_CUBE: vd.dimension = WGPUTextureViewDimension_Cube; vd.arrayLayerCount = 6; break;
    case VK_IMAGE_VIEW_TYPE_CUBE_ARRAY: vd.dimension = WGPUTextureViewDimension_CubeArray; vd.arrayLayerCount = v->layers; break;
    case VK_IMAGE_VIEW_TYPE_2D_ARRAY: vd.dimension = WGPUTextureViewDimension_2DArray; vd.arrayLayerCount = v->layers; break;
    default: vd.dimension = WGPUTextureViewDimension_2D; vd.arrayLayerCount = 1; break;
    }
    if (single && (v->type == VK_IMAGE_VIEW_TYPE_CUBE || v->type == VK_IMAGE_VIEW_TYPE_CUBE_ARRAY)) vd.dimension = WGPUTextureViewDimension_2DArray;
    vd.aspect = WGPUTextureAspect_All;
    if (vw_format_is_depth(v->img->format)) vd.aspect = WGPUTextureAspect_DepthOnly;
    *slot = wgpuTextureCreateView(v->img->tex, &vd);
    return *slot;
}

/* a single-mip single-layer 2D view (render attachments) */
WGPUTextureView vw_attachment_view(vw_view* v)
{
    if (v->generation != v->img->generation) { view_release(v); v->generation = v->img->generation; }
    if (v->type == VK_IMAGE_VIEW_TYPE_2D && v->mips == 1) return vw_view_get(v, false);
    if (v->single && v->type == VK_IMAGE_VIEW_TYPE_2D) return v->single;
    if (!v->single) {
        WGPUTextureViewDescriptor vd = WGPU_TEXTURE_VIEW_DESCRIPTOR_INIT;
        vd.format = v->img->wformat;
        vd.baseMipLevel = v->base_mip;
        vd.mipLevelCount = 1;
        vd.baseArrayLayer = v->base_layer;
        vd.arrayLayerCount = 1;
        vd.dimension = WGPUTextureViewDimension_2D;
        v->single = wgpuTextureCreateView(v->img->tex, &vd);
    }
    return v->single;
}

static WGPUAddressMode addr_mode(VkSamplerAddressMode m)
{
    switch (m) {
    case VK_SAMPLER_ADDRESS_MODE_REPEAT: return WGPUAddressMode_Repeat;
    case VK_SAMPLER_ADDRESS_MODE_MIRRORED_REPEAT: return WGPUAddressMode_MirrorRepeat;
    default: return WGPUAddressMode_ClampToEdge;
    }
}
static WGPUCompareFunction compare_fn(VkCompareOp op)
{
    switch (op) {
    case VK_COMPARE_OP_NEVER: return WGPUCompareFunction_Never;
    case VK_COMPARE_OP_LESS: return WGPUCompareFunction_Less;
    case VK_COMPARE_OP_EQUAL: return WGPUCompareFunction_Equal;
    case VK_COMPARE_OP_LESS_OR_EQUAL: return WGPUCompareFunction_LessEqual;
    case VK_COMPARE_OP_GREATER: return WGPUCompareFunction_Greater;
    case VK_COMPARE_OP_NOT_EQUAL: return WGPUCompareFunction_NotEqual;
    case VK_COMPARE_OP_GREATER_OR_EQUAL: return WGPUCompareFunction_GreaterEqual;
    default: return WGPUCompareFunction_Always;
    }
}

static VkResult VKAPI_CALL w_CreateSampler(VkDevice dev, const VkSamplerCreateInfo* ci, const VkAllocationCallbacks* a, VkSampler* out)
{
    (void)dev; (void)a;
    vw_sampler* s = calloc(1, sizeof *s);
    WGPUSamplerDescriptor sd = WGPU_SAMPLER_DESCRIPTOR_INIT;
    sd.addressModeU = addr_mode(ci->addressModeU);
    sd.addressModeV = addr_mode(ci->addressModeV);
    sd.addressModeW = addr_mode(ci->addressModeW);
    sd.magFilter = ci->magFilter == VK_FILTER_LINEAR ? WGPUFilterMode_Linear : WGPUFilterMode_Nearest;
    sd.minFilter = ci->minFilter == VK_FILTER_LINEAR ? WGPUFilterMode_Linear : WGPUFilterMode_Nearest;
    sd.mipmapFilter = ci->mipmapMode == VK_SAMPLER_MIPMAP_MODE_LINEAR ? WGPUMipmapFilterMode_Linear : WGPUMipmapFilterMode_Nearest;
    sd.lodMinClamp = ci->minLod;
    sd.lodMaxClamp = ci->maxLod > 32.0f ? 32.0f : ci->maxLod;
    if (ci->compareEnable) sd.compare = compare_fn(ci->compareOp);
    sd.maxAnisotropy = ci->anisotropyEnable && sd.magFilter == WGPUFilterMode_Linear && sd.minFilter == WGPUFilterMode_Linear &&
                       sd.mipmapFilter == WGPUMipmapFilterMode_Linear ? (uint16_t)(ci->maxAnisotropy < 1 ? 1 : ci->maxAnisotropy > 16 ? 16 : ci->maxAnisotropy) : 1;
    s->s = wgpuDeviceCreateSampler(g_vw.device, &sd);
    s->desc = sd;
    s->filtering = sd.magFilter == WGPUFilterMode_Linear || sd.minFilter == WGPUFilterMode_Linear || sd.mipmapFilter == WGPUMipmapFilterMode_Linear;
    *out = VW_H(VkSampler, s);
    return VK_SUCCESS;
}
WGPUSampler vw_sampler_nearest(vw_sampler* s)
{
    if (!s->filtering) return s->s;
    if (!s->nearest) {
        WGPUSamplerDescriptor sd = s->desc;
        sd.magFilter = sd.minFilter = WGPUFilterMode_Nearest;
        sd.mipmapFilter = WGPUMipmapFilterMode_Nearest;
        sd.maxAnisotropy = 1;
        s->nearest = wgpuDeviceCreateSampler(g_vw.device, &sd);
    }
    return s->nearest;
}

static void VKAPI_CALL w_DestroySampler(VkDevice dev, VkSampler smp, const VkAllocationCallbacks* a)
{
    (void)dev; (void)a;
    vw_sampler* s = VW_P(vw_sampler, smp);
    if (!s) return;
    wgpuSamplerRelease(s->s);
    if (s->nearest) wgpuSamplerRelease(s->nearest);
    g_vw.heap_generation++;
    free(s);
}

/* ------------------------------------------------------------------ shader modules */
static void parse_meta(const char* wgsl, vw_meta* m, WGPUShaderStage stage)
{
    memset(m, 0, sizeof *m);
    const char* p = wgsl;
    while (p[0] == '/' && p[1] == '/' && p[2] == '@') {
        const char* end = strchr(p, '\n');
        if (!end) break;
        char line[256];
        size_t n = (size_t)(end - p) < sizeof line - 1 ? (size_t)(end - p) : sizeof line - 1;
        memcpy(line, p, n); line[n] = 0;
        char kind[16] = { 0 };
        sscanf(line + 4, "%15s", kind);
        vw_res r = { 0 };
        r.visibility = stage;
        if (!strcmp(kind, "heap")) {
            r.kind = VW_RES_HEAP;
            char part[12] = { 0 };
            sscanf(line + 4, "%*s %u %11s %11s", &r.binding, r.access, part);
            if (!strcmp(part, "arena")) r.part = VW_PART_AFTER_ARENA;
        } else if (!strcmp(kind, "arena")) {
            r.kind = VW_RES_HEAP;
            r.part = VW_PART_ARENA;
            snprintf(r.access, sizeof r.access, "rw");
            sscanf(line + 4, "%*s %u", &r.binding);
        } else if (!strcmp(kind, "sbuf")) {
            r.kind = VW_RES_HEAP;
            r.part = VW_PART_SLOT;
            if (sscanf(line + 4, "%*s %u %u %11s", &r.binding, &r.slot, r.access) != 3 || r.slot >= VW_TABLE_SLOTS) { p = end + 1; continue; }
            m->bufs[r.slot].own = true;
        } else if (!strcmp(kind, "indirect")) {
            m->indirect = true;
            if (strstr(line, " loop")) m->indirect_loop = true;
            p = end + 1;
            continue;
        } else if (!strcmp(kind, "table")) {
            r.kind = VW_RES_TABLE;
            sscanf(line + 4, "%*s %u", &r.binding);
        } else if (!strcmp(kind, "buf")) {
            uint32_t slot, set, b;
            char where[8] = { 0 };
            if (sscanf(line + 4, "%*s %u %u %u %7s", &slot, &set, &b, where) >= 3 && slot < VW_TABLE_SLOTS) {
                m->bufs[slot].vkset = set; m->bufs[slot].vkbinding = b; m->bufs[slot].used = true;
                m->bufs[slot].arena = !strcmp(where, "arena") ? 1 : !strcmp(where, "heap") ? 0 : -1;
                if (slot + 1 > m->buf_count) m->buf_count = slot + 1;
            }
            p = end + 1;
            continue;
        } else if (!strcmp(kind, "tex")) {
            r.kind = VW_RES_TEX;
            sscanf(line + 4, "%*s %u %u %u %u %u %11s %19s", &r.group, &r.binding, &r.vkset, &r.vkbinding, &r.element, r.dim, r.stype);
        } else if (!strcmp(kind, "smp")) {
            r.kind = VW_RES_SMP;
            sscanf(line + 4, "%*s %u %u %u %u %u %19s", &r.group, &r.binding, &r.vkset, &r.vkbinding, &r.element, r.stype);
        } else if (!strcmp(kind, "stor")) {
            r.kind = VW_RES_STOR;
            sscanf(line + 4, "%*s %u %u %u %u %u %23s %11s %11s", &r.group, &r.binding, &r.vkset, &r.vkbinding, &r.element, r.format, r.access, r.dim);
        } else { p = end + 1; continue; }
        if (m->res_count < sizeof m->res / sizeof m->res[0]) m->res[m->res_count++] = r;
        p = end + 1;
    }
}

static WGPUShaderModule module_from_text(const char* wgsl)
{
    WGPUShaderSourceWGSL src = WGPU_SHADER_SOURCE_WGSL_INIT;
    src.code = sv(wgsl);
    WGPUShaderModuleDescriptor md = WGPU_SHADER_MODULE_DESCRIPTOR_INIT;
    md.nextInChain = &src.chain;
    return wgpuDeviceCreateShaderModule(g_vw.device, &md);
}

/* the WGSL with the heap (binding 900) declared read_write instead of read (naga writes "var<storage>") */
static char* heap_rw_text(const char* wgsl)
{
    const char* b = strstr(wgsl, "@binding(900)");
    const char* v = b ? strstr(b, "var<storage>") : NULL;
    if (!v || v - b > 64) return NULL;
    size_t pre = (size_t)(v - wgsl), n = strlen(wgsl);
    char* out = malloc(n + 32);
    memcpy(out, wgsl, pre);
    strcpy(out + pre, "var<storage, read_write>");
    strcat(out, v + strlen("var<storage>"));
    return out;
}

static VkResult VKAPI_CALL w_CreateShaderModule(VkDevice dev, const VkShaderModuleCreateInfo* ci, const VkAllocationCallbacks* a, VkShaderModule* out)
{
    (void)dev; (void)a;
    double t0 = emscripten_get_now();
    char* wgsl = vw_js_translate(ci->pCode, (int)ci->codeSize);
    double t1 = emscripten_get_now();
    g_vw_ms_translate += t1 - t0;
    if (!wgsl) return VK_ERROR_INVALID_SHADER_NV;
    vw_shader* s = calloc(1, sizeof *s);
    char* alt = strstr(wgsl, "\n//@@NODEPTH\n");
    if (alt) { *alt = 0; s->wgsl_nodepth = strdup(alt + 13); }
    s->frag_depth = strstr(wgsl, "//@ fragdepth\n") != NULL;
    /* stage from the first //@ line */
    sscanf(wgsl, "//@ stage %11s", s->stage);
    WGPUShaderStage st = !strcmp(s->stage, "vertex") ? WGPUShaderStage_Vertex : !strcmp(s->stage, "fragment") ? WGPUShaderStage_Fragment : WGPUShaderStage_Compute;
    parse_meta(wgsl, &s->meta, st);
    WGPUShaderSourceWGSL src = WGPU_SHADER_SOURCE_WGSL_INIT;
    src.code = sv(wgsl);
    WGPUShaderModuleDescriptor md = WGPU_SHADER_MODULE_DESCRIPTOR_INIT;
    md.nextInChain = &src.chain;
    s->mod = wgpuDeviceCreateShaderModule(g_vw.device, &md);
    g_vw_ms_module += emscripten_get_now() - t1;
    s->wgsl = wgsl;
    *out = VW_H(VkShaderModule, s);
    return VK_SUCCESS;
}
static void VKAPI_CALL w_DestroyShaderModule(VkDevice dev, VkShaderModule mod, const VkAllocationCallbacks* a)
{
    (void)dev; (void)a;
    vw_shader* s = VW_P(vw_shader, mod);
    if (!s) return;
    wgpuShaderModuleRelease(s->mod);
    free(s->wgsl);
    free(s->wgsl_nodepth);
    free(s);
}

/* ------------------------------------------------------------------ descriptor layouts, pools, sets */
static VkResult VKAPI_CALL w_CreateDescriptorSetLayout(VkDevice dev, const VkDescriptorSetLayoutCreateInfo* ci, const VkAllocationCallbacks* a, VkDescriptorSetLayout* out)
{
    (void)dev; (void)a;
    vw_set_layout* l = calloc(1, sizeof *l);
    l->push = (ci->flags & VK_DESCRIPTOR_SET_LAYOUT_CREATE_PUSH_DESCRIPTOR_BIT_KHR) != 0;
    for (uint32_t i = 0; i < ci->bindingCount && i < VW_MAX_BINDINGS; i++) {
        l->b[i].binding = ci->pBindings[i].binding;
        l->b[i].type = ci->pBindings[i].descriptorType;
        l->b[i].count = ci->pBindings[i].descriptorCount;
    }
    l->count = ci->bindingCount < VW_MAX_BINDINGS ? ci->bindingCount : VW_MAX_BINDINGS;
    *out = VW_H(VkDescriptorSetLayout, l);
    return VK_SUCCESS;
}
static void VKAPI_CALL w_DestroyDescriptorSetLayout(VkDevice dev, VkDescriptorSetLayout l, const VkAllocationCallbacks* a) { (void)dev; (void)a; free(VW_P(vw_set_layout, l)); }

static int g_pool_dummy;
static VkResult VKAPI_CALL w_CreateDescriptorPool(VkDevice dev, const VkDescriptorPoolCreateInfo* ci, const VkAllocationCallbacks* a, VkDescriptorPool* out)
{ (void)dev; (void)ci; (void)a; *out = VW_H(VkDescriptorPool, &g_pool_dummy); return VK_SUCCESS; }
static void VKAPI_CALL w_DestroyDescriptorPool(VkDevice dev, VkDescriptorPool p, const VkAllocationCallbacks* a) { (void)dev; (void)p; (void)a; }

static VkResult VKAPI_CALL w_FreeDescriptorSets(VkDevice dev, VkDescriptorPool pool, uint32_t count, const VkDescriptorSet* sets)
{
    (void)dev; (void)pool;
    for (uint32_t i = 0; i < count; i++) {
        vw_descset* s = VW_P(vw_descset, sets[i]);
        if (!s) continue;
        free(s->d);
        free(s);
    }
    return VK_SUCCESS;
}
static VkResult VKAPI_CALL w_MergePipelineCaches(VkDevice dev, VkPipelineCache dst, uint32_t count, const VkPipelineCache* src) { (void)dev; (void)dst; (void)count; (void)src; return VK_SUCCESS; }
static VkResult VKAPI_CALL w_AllocateDescriptorSets(VkDevice dev, const VkDescriptorSetAllocateInfo* ai, VkDescriptorSet* out)
{
    (void)dev;
    for (uint32_t i = 0; i < ai->descriptorSetCount; i++) {
        vw_set_layout* l = VW_P(vw_set_layout, ai->pSetLayouts[i]);
        vw_descset* s = calloc(1, sizeof *s);
        s->layout = l;
        uint32_t total = 0;
        for (uint32_t k = 0; k < l->count; k++) {
            uint32_t b = l->b[k].binding;
            if (b >= VW_MAX_BINDINGS) continue;
            s->start[b] = total;
            s->count[b] = l->b[k].count;
            total += l->b[k].count;
        }
        s->total = total;
        s->d = calloc(total ? total : 1, sizeof *s->d);
        out[i] = VW_H(VkDescriptorSet, s);
    }
    return VK_SUCCESS;
}

static void write_desc(vw_desc* d, VkDescriptorType type, const VkWriteDescriptorSet* w, uint32_t i)
{
    d->type = type;
    if (type == VK_DESCRIPTOR_TYPE_STORAGE_BUFFER || type == VK_DESCRIPTOR_TYPE_UNIFORM_BUFFER) {
        d->buf = VW_P(vw_buffer, w->pBufferInfo[i].buffer);
        d->off = w->pBufferInfo[i].offset;
        d->range = w->pBufferInfo[i].range;
    } else {
        d->view = VW_P(vw_view, w->pImageInfo[i].imageView);
        d->smp = VW_P(vw_sampler, w->pImageInfo[i].sampler);
    }
}

static void VKAPI_CALL w_UpdateDescriptorSets(VkDevice dev, uint32_t nw, const VkWriteDescriptorSet* w, uint32_t nc, const VkCopyDescriptorSet* c)
{
    (void)dev; (void)nc; (void)c;
    for (uint32_t i = 0; i < nw; i++) {
        vw_descset* s = VW_P(vw_descset, w[i].dstSet);
        uint32_t b = w[i].dstBinding;
        if (b >= VW_MAX_BINDINGS) continue;
        for (uint32_t k = 0; k < w[i].descriptorCount; k++) {
            uint32_t e = w[i].dstArrayElement + k;
            if (e >= s->count[b]) break;
            write_desc(&s->d[s->start[b] + e], w[i].descriptorType, &w[i], k);
        }
    }
    g_vw.heap_generation++; /* cached bind groups may hold old contents */
}

static VkResult VKAPI_CALL w_CreatePipelineLayout(VkDevice dev, const VkPipelineLayoutCreateInfo* ci, const VkAllocationCallbacks* a, VkPipelineLayout* out)
{
    (void)dev; (void)a;
    vw_pipeline_layout* l = calloc(1, sizeof *l);
    l->set_count = ci->setLayoutCount < VW_MAX_SETS ? ci->setLayoutCount : VW_MAX_SETS;
    for (uint32_t i = 0; i < l->set_count; i++) l->sets[i] = VW_P(vw_set_layout, ci->pSetLayouts[i]);
    for (uint32_t i = 0; i < ci->pushConstantRangeCount; i++) {
        uint32_t end = ci->pPushConstantRanges[i].offset + ci->pPushConstantRanges[i].size;
        if (end > l->push_bytes) l->push_bytes = end;
    }
    *out = VW_H(VkPipelineLayout, l);
    return VK_SUCCESS;
}
static void VKAPI_CALL w_DestroyPipelineLayout(VkDevice dev, VkPipelineLayout l, const VkAllocationCallbacks* a) { (void)dev; (void)a; free(VW_P(vw_pipeline_layout, l)); }

/* ------------------------------------------------------------------ pipelines */
static WGPUTextureViewDimension view_dim(const char* d)
{
    if (!strcmp(d, "2d-array")) return WGPUTextureViewDimension_2DArray;
    if (!strcmp(d, "cube")) return WGPUTextureViewDimension_Cube;
    if (!strcmp(d, "cube-array")) return WGPUTextureViewDimension_CubeArray;
    if (!strcmp(d, "3d")) return WGPUTextureViewDimension_3D;
    if (!strcmp(d, "1d")) return WGPUTextureViewDimension_1D;
    return WGPUTextureViewDimension_2D;
}
static WGPUTextureFormat storage_format(const char* f)
{
    static const struct { const char* n; WGPUTextureFormat f; } t[] = {
        { "rgba8unorm", WGPUTextureFormat_RGBA8Unorm }, { "rgba8snorm", WGPUTextureFormat_RGBA8Snorm },
        { "rgba8uint", WGPUTextureFormat_RGBA8Uint }, { "rgba16float", WGPUTextureFormat_RGBA16Float },
        { "rgba32float", WGPUTextureFormat_RGBA32Float }, { "rgba32uint", WGPUTextureFormat_RGBA32Uint },
        { "rgba32sint", WGPUTextureFormat_RGBA32Sint }, { "r32float", WGPUTextureFormat_R32Float },
        { "r32uint", WGPUTextureFormat_R32Uint }, { "r32sint", WGPUTextureFormat_R32Sint },
        { "rg32float", WGPUTextureFormat_RG32Float }, { "rg32uint", WGPUTextureFormat_RG32Uint },
        { "r16float", WGPUTextureFormat_R16Float }, { "rg16float", WGPUTextureFormat_RG16Float },
        { "r8unorm", WGPUTextureFormat_R8Unorm }, { "bgra8unorm", WGPUTextureFormat_BGRA8Unorm },
        { "rgb10a2unorm", WGPUTextureFormat_RGB10A2Unorm }, { "rg11b10ufloat", WGPUTextureFormat_RG11B10Ufloat },
    };
    for (size_t i = 0; i < sizeof t / sizeof t[0]; i++) if (!strcmp(t[i].n, f)) return t[i].f;
    return WGPUTextureFormat_Undefined;
}

/* merges b into a (graphics: vertex + fragment); false on a conflict */
static bool merge_meta(vw_meta* a, const vw_meta* b, char* err, size_t errcap)
{
    for (uint32_t i = 0; i < b->res_count; i++) {
        const vw_res* r = &b->res[i];
        bool found = false;
        for (uint32_t k = 0; k < a->res_count; k++) {
            vw_res* x = &a->res[k];
            if (x->group != r->group || x->binding != r->binding) continue;
            found = true;
            if (x->kind != r->kind) { snprintf(err, errcap, "binding %u.%u has different kinds in the two stages", r->group, r->binding); return false; }

            x->visibility |= r->visibility;
        }
        if (!found && a->res_count < sizeof a->res / sizeof a->res[0]) a->res[a->res_count++] = *r;
    }
    /* buffer slots must agree (both stages read the same table) */
    for (uint32_t s = 0; s < b->buf_count; s++) if (b->bufs[s].used) a->bufs[s] = b->bufs[s];
    a->indirect = a->indirect || b->indirect;
    a->indirect_loop = a->indirect_loop || b->indirect_loop;
    if (b->buf_count > a->buf_count) a->buf_count = b->buf_count;
    return true;
}

static bool make_layouts_m(const vw_meta* meta, WGPUBindGroupLayout* bgl, uint32_t* group_count, WGPUPipelineLayout* out)
{
    uint32_t groups = 0;
    for (uint32_t i = 0; i < meta->res_count; i++) if (meta->res[i].group + 1 > groups) groups = meta->res[i].group + 1;
    if (groups > VW_MAX_SETS) return false;
    *group_count = groups;
    for (uint32_t g = 0; g < groups; g++) {
        WGPUBindGroupLayoutEntry e[160];
        uint32_t n = 0;
        for (uint32_t i = 0; i < meta->res_count; i++) {
            const vw_res* r = &meta->res[i];
            if (r->group != g) continue;
            WGPUBindGroupLayoutEntry x = WGPU_BIND_GROUP_LAYOUT_ENTRY_INIT;
            x.binding = r->binding;
            x.visibility = r->visibility;
            switch (r->kind) {
            case VW_RES_HEAP:
                x.buffer.type = !strcmp(r->access, "rw") ? WGPUBufferBindingType_Storage : WGPUBufferBindingType_ReadOnlyStorage;
                break;
            case VW_RES_TABLE:
                x.buffer.type = WGPUBufferBindingType_Uniform;
                x.buffer.hasDynamicOffset = 1;
                x.buffer.minBindingSize = VW_TABLE_BYTES;
                break;
            case VW_RES_TEX:
                /* a device that can't filter 32-bit float textures (float32-filterable, missing on most phones): a
                   binding doesn't know what will be bound to it, and the engine binds such textures to ordinary ones
                   (the scene's depth, Shadertoy buffers), so every float binding is unfilterable there and every
                   sampler nearest (below, and vkweb_cmd.c make_bind_group) */
                x.texture.sampleType = !strcmp(r->stype, "uint") ? WGPUTextureSampleType_Uint : !strcmp(r->stype, "sint") ? WGPUTextureSampleType_Sint
                                     : !strcmp(r->stype, "depth") ? WGPUTextureSampleType_Depth
                                     : !strcmp(r->stype, "unfilterable-float") || !g_vw.f32_filterable ? WGPUTextureSampleType_UnfilterableFloat : WGPUTextureSampleType_Float;
                x.texture.viewDimension = view_dim(r->dim);
                break;
            case VW_RES_SMP:
                x.sampler.type = !strcmp(r->stype, "comparison") ? WGPUSamplerBindingType_Comparison
                               : !strcmp(r->stype, "non-filtering") || !g_vw.f32_filterable ? WGPUSamplerBindingType_NonFiltering : WGPUSamplerBindingType_Filtering;
                break;
            case VW_RES_STOR:
                x.storageTexture.access = !strcmp(r->access, "read-only") ? WGPUStorageTextureAccess_ReadOnly
                                        : !strcmp(r->access, "read-write") ? WGPUStorageTextureAccess_ReadWrite : WGPUStorageTextureAccess_WriteOnly;
                x.storageTexture.format = storage_format(r->format);
                x.storageTexture.viewDimension = view_dim(r->dim);
                break;
            }
            e[n++] = x;
        }
        WGPUBindGroupLayoutDescriptor ld = WGPU_BIND_GROUP_LAYOUT_DESCRIPTOR_INIT;
        ld.entryCount = n;
        ld.entries = e;
        bgl[g] = wgpuDeviceCreateBindGroupLayout(g_vw.device, &ld);
    }
    WGPUPipelineLayoutDescriptor pd = WGPU_PIPELINE_LAYOUT_DESCRIPTOR_INIT;
    pd.bindGroupLayoutCount = groups;
    pd.bindGroupLayouts = bgl;
    *out = wgpuDeviceCreatePipelineLayout(g_vw.device, &pd);
    return true;
}

static bool make_layouts(vw_pipeline* p, WGPUPipelineLayout* out) { return make_layouts_m(&p->meta, p->bgl, &p->group_count, out); }

/* builds the pipeline from its recipe with the given layout */
static void build_from_recipe(vw_pipeline* p, WGPUPipelineLayout pl, WGPUComputePipeline* cp, WGPURenderPipeline* rp)
{
    if (p->compute) {
        WGPUComputePipelineDescriptor cd = WGPU_COMPUTE_PIPELINE_DESCRIPTOR_INIT;
        cd.layout = pl;
        cd.compute.module = p->cs_mod;
        cd.compute.entryPoint = sv(p->cs_entry);
        *cp = wgpuDeviceCreateComputePipeline(g_vw.device, &cd);
        return;
    }
    WGPURenderPipelineDescriptor rd = WGPU_RENDER_PIPELINE_DESCRIPTOR_INIT;
    rd.layout = pl;
    rd.vertex.module = p->vs_mod;
    rd.vertex.entryPoint = sv(p->vs_entry);
    rd.primitive = p->prim;
    if (p->has_depth) rd.depthStencil = &p->ds;
    WGPUFragmentState fst = WGPU_FRAGMENT_STATE_INIT;
    for (uint32_t k = 0; k < p->target_count; k++) p->targets[k].blend = p->has_blend[k] ? &p->blends[k] : NULL;
    if (p->has_fs) {
        fst.module = p->fs_mod;
        fst.entryPoint = sv(p->fs_entry);
        fst.targetCount = p->target_count;
        fst.targets = p->targets;
        rd.fragment = &fst;
    }
    *rp = wgpuDeviceCreateRenderPipeline(g_vw.device, &rd);
}

/* the variant of p where the TEX resources in mask (bit = resource index) are unfilterable-float and their samplers
   non-filtering; -1 = the base pipeline */
int vw_pipeline_variant(vw_pipeline* p, uint64_t mask)
{
    if (!mask) return -1;
    for (uint32_t i = 0; i < p->var_count; i++) if (p->var[i].mask == mask) return (int)i;
    if (p->var_count >= 4) return -1;
    vw_meta* m = malloc(sizeof *m);
    *m = p->meta;
    WGPUShaderModule fs_saved = p->fs_mod, fs_rw = NULL;
    if ((mask & VW_VAR_RW_PASS) && p->frag_heap_ro && p->fs_wgsl) {
        /* the fragment heap writable, like the pass's other draws (WebGPU: one usage of a buffer per render pass) */
        char* t = heap_rw_text(p->fs_wgsl);
        if (t) { fs_rw = module_from_text(t); free(t); p->fs_mod = fs_rw; }
        for (uint32_t i = 0; i < m->res_count; i++)
            if (m->res[i].kind == VW_RES_HEAP && m->res[i].binding == VW_HEAP_BINDING) snprintf(m->res[i].access, sizeof m->res[i].access, "rw");
    }
    for (uint32_t i = 0; i < m->res_count && i < 63; i++) {
        if (!(mask & (1ull << i))) continue;
        snprintf(m->res[i].stype, sizeof m->res[i].stype, "unfilterable-float");
        for (uint32_t k = 0; k < m->res_count; k++)
            if (m->res[k].kind == VW_RES_SMP && m->res[k].vkset == m->res[i].vkset && m->res[k].vkbinding == m->res[i].vkbinding &&
                m->res[k].element == m->res[i].element && strcmp(m->res[k].stype, "comparison"))
                snprintf(m->res[k].stype, sizeof m->res[k].stype, "non-filtering");
    }
    uint32_t v = p->var_count++;
    p->var[v].mask = mask;
    p->var[v].meta = m;
    WGPUPipelineLayout pl;
    make_layouts_m(m, p->var[v].bgl, &p->var[v].group_count, &pl);
    scope_begin();
    build_from_recipe(p, pl, &p->var[v].cp, &p->var[v].rp);
    scope_end(p->id);
    wgpuPipelineLayoutRelease(pl);
    p->fs_mod = fs_saved;
    if (fs_rw) wgpuShaderModuleRelease(fs_rw);
    return (int)v;
}

EM_JS(void, vw_js_pipeline_error, (const char* msg), { Module.sgpuShaderError = UTF8ToString(msg); console.error("sgpu: " + Module.sgpuShaderError); });

static VkResult VKAPI_CALL w_CreateComputePipelines(VkDevice dev, VkPipelineCache cache, uint32_t n, const VkComputePipelineCreateInfo* ci, const VkAllocationCallbacks* a, VkPipeline* out)
{
    (void)dev; (void)cache; (void)a;
    for (uint32_t i = 0; i < n; i++) {
        vw_shader* s = VW_P(vw_shader, ci[i].stage.module);
        vw_pipeline* p = calloc(1, sizeof *p);
        p->compute = true;
        p->id = ++g_vw.pipeline_ids;
        p->layout = VW_P(vw_pipeline_layout, ci[i].layout);
        p->meta = s->meta;
        WGPUPipelineLayout pl;
        if (!make_layouts(p, &pl)) { free(p); return VK_ERROR_INITIALIZATION_FAILED; }
        WGPUComputePipelineDescriptor cd = WGPU_COMPUTE_PIPELINE_DESCRIPTOR_INIT;
        cd.layout = pl;
        cd.compute.module = s->mod;
        cd.compute.entryPoint = sv(ci[i].stage.pName ? ci[i].stage.pName : "main");
        if (p->id < 8192) {
            /* compiled in the background (the browser compiles pipelines in parallel); the first use waits */
            g_vw_pipes[p->id] = p;
            p->pending = true;
            pipeline_started(p, compile_cost(s->wgsl));
            if (g_defer_count < VW_DEFER_MAX) {
                /* issued later, most expensive first (vw_flush_pipelines) */
                p->defer_pl = pl;
                wgpuPipelineLayoutAddRef(pl);
                g_defer[g_defer_count++] = p;
            } else {
                WGPUCreateComputePipelineAsyncCallbackInfo cb = WGPU_CREATE_COMPUTE_PIPELINE_ASYNC_CALLBACK_INFO_INIT;
                cb.mode = WGPUCallbackMode_AllowSpontaneous;
                cb.callback = on_compute_ready;
                cb.userdata1 = (void*)(uintptr_t)p->id;
                p->future = wgpuDeviceCreateComputePipelineAsync(g_vw.device, &cd, cb);
            }
        } else {
            scope_begin();
            p->cp = wgpuDeviceCreateComputePipeline(g_vw.device, &cd);
            scope_end(p->id);
        }
        p->cs_mod = s->mod;
        wgpuShaderModuleAddRef(s->mod);
        tag_pipeline(p, "compute", s->wgsl);
        snprintf(p->cs_entry, sizeof p->cs_entry, "%s", ci[i].stage.pName ? ci[i].stage.pName : "main");
        wgpuPipelineLayoutRelease(pl);
        out[i] = VW_H(VkPipeline, p);
    }
    return VK_SUCCESS;
}

static WGPUBlendFactor blend_factor(VkBlendFactor f)
{
    switch (f) {
    case VK_BLEND_FACTOR_ZERO: return WGPUBlendFactor_Zero;
    case VK_BLEND_FACTOR_ONE: return WGPUBlendFactor_One;
    case VK_BLEND_FACTOR_SRC_COLOR: return WGPUBlendFactor_Src;
    case VK_BLEND_FACTOR_ONE_MINUS_SRC_COLOR: return WGPUBlendFactor_OneMinusSrc;
    case VK_BLEND_FACTOR_DST_COLOR: return WGPUBlendFactor_Dst;
    case VK_BLEND_FACTOR_ONE_MINUS_DST_COLOR: return WGPUBlendFactor_OneMinusDst;
    case VK_BLEND_FACTOR_SRC_ALPHA: return WGPUBlendFactor_SrcAlpha;
    case VK_BLEND_FACTOR_ONE_MINUS_SRC_ALPHA: return WGPUBlendFactor_OneMinusSrcAlpha;
    case VK_BLEND_FACTOR_DST_ALPHA: return WGPUBlendFactor_DstAlpha;
    case VK_BLEND_FACTOR_ONE_MINUS_DST_ALPHA: return WGPUBlendFactor_OneMinusDstAlpha;
    default: return WGPUBlendFactor_One;
    }
}
static WGPUBlendOperation blend_op(VkBlendOp o)
{
    switch (o) {
    case VK_BLEND_OP_SUBTRACT: return WGPUBlendOperation_Subtract;
    case VK_BLEND_OP_REVERSE_SUBTRACT: return WGPUBlendOperation_ReverseSubtract;
    case VK_BLEND_OP_MIN: return WGPUBlendOperation_Min;
    case VK_BLEND_OP_MAX: return WGPUBlendOperation_Max;
    default: return WGPUBlendOperation_Add;
    }
}

static VkResult VKAPI_CALL w_CreateGraphicsPipelines(VkDevice dev, VkPipelineCache cache, uint32_t n, const VkGraphicsPipelineCreateInfo* ci, const VkAllocationCallbacks* a, VkPipeline* out)
{
    (void)dev; (void)cache; (void)a;
    for (uint32_t i = 0; i < n; i++) {
        const VkGraphicsPipelineCreateInfo* c = &ci[i];
        const VkPipelineRenderingCreateInfo* rci = NULL;
        for (const VkBaseInStructure* s = c->pNext; s; s = s->pNext)
            if (s->sType == VK_STRUCTURE_TYPE_PIPELINE_RENDERING_CREATE_INFO) rci = (const void*)s;
        vw_shader* vs = NULL; vw_shader* fs = NULL;
        const char* vs_entry = "main"; const char* fs_entry = "main";
        for (uint32_t k = 0; k < c->stageCount; k++) {
            if (c->pStages[k].stage == VK_SHADER_STAGE_VERTEX_BIT) { vs = VW_P(vw_shader, c->pStages[k].module); vs_entry = c->pStages[k].pName; }
            if (c->pStages[k].stage == VK_SHADER_STAGE_FRAGMENT_BIT) { fs = VW_P(vw_shader, c->pStages[k].module); fs_entry = c->pStages[k].pName; }
        }
        if (!vs) return VK_ERROR_INITIALIZATION_FAILED;
        vw_pipeline* p = calloc(1, sizeof *p);
        p->id = ++g_vw.pipeline_ids;
        p->layout = VW_P(vw_pipeline_layout, c->layout);
        p->meta = vs->meta;
        /* a fragment shader writing gl_FragDepth with no depth attachment: the variant without it */
        bool no_depth = !rci || rci->depthAttachmentFormat == VK_FORMAT_UNDEFINED;
        const char* fs_text = fs ? fs->wgsl : NULL;
        WGPUShaderModule fs_mod = fs ? fs->mod : NULL;
        bool fs_mod_owned = false;
        if (fs && fs->frag_depth && no_depth && fs->wgsl_nodepth) {
            fs_text = fs->wgsl_nodepth;
            fs_mod = module_from_text(fs_text);
            fs_mod_owned = true;
        }
        if (fs_text) {
            p->fs_wgsl = strdup(fs_text);
            for (uint32_t k = 0; k < fs->meta.res_count; k++)
                if (fs->meta.res[k].kind == VW_RES_HEAP) {
                    if (!strcmp(fs->meta.res[k].access, "rw")) p->frag_heap_rw = true; else p->frag_heap_ro = true;
                }
        }
        char err[256];
        if (fs && !merge_meta(&p->meta, &fs->meta, err, sizeof err)) {
            vw_js_pipeline_error(err);
            free(p);
            return VK_ERROR_INITIALIZATION_FAILED;
        }
        WGPUPipelineLayout pl;
        if (!make_layouts(p, &pl)) { free(p); return VK_ERROR_INITIALIZATION_FAILED; }

        WGPURenderPipelineDescriptor rd = WGPU_RENDER_PIPELINE_DESCRIPTOR_INIT;
        rd.layout = pl;
        rd.vertex.module = vs->mod;
        rd.vertex.entryPoint = sv(vs_entry);
        const VkPipelineInputAssemblyStateCreateInfo* ia = c->pInputAssemblyState;
        switch (ia ? ia->topology : VK_PRIMITIVE_TOPOLOGY_TRIANGLE_LIST) {
        case VK_PRIMITIVE_TOPOLOGY_POINT_LIST: rd.primitive.topology = WGPUPrimitiveTopology_PointList; break;
        case VK_PRIMITIVE_TOPOLOGY_LINE_LIST: rd.primitive.topology = WGPUPrimitiveTopology_LineList; break;
        case VK_PRIMITIVE_TOPOLOGY_LINE_STRIP: rd.primitive.topology = WGPUPrimitiveTopology_LineStrip; break;
        case VK_PRIMITIVE_TOPOLOGY_TRIANGLE_STRIP: rd.primitive.topology = WGPUPrimitiveTopology_TriangleStrip; break;
        default: rd.primitive.topology = WGPUPrimitiveTopology_TriangleList; break;
        }
        const VkPipelineRasterizationStateCreateInfo* rs = c->pRasterizationState;
        rd.primitive.frontFace = rs && rs->frontFace == VK_FRONT_FACE_CLOCKWISE ? WGPUFrontFace_CW : WGPUFrontFace_CCW;
        rd.primitive.cullMode = !rs || rs->cullMode == VK_CULL_MODE_NONE ? WGPUCullMode_None
                              : rs->cullMode == VK_CULL_MODE_FRONT_BIT ? WGPUCullMode_Front : WGPUCullMode_Back;
        WGPUDepthStencilState ds = WGPU_DEPTH_STENCIL_STATE_INIT;
        if (rci && rci->depthAttachmentFormat != VK_FORMAT_UNDEFINED) {
            const VkPipelineDepthStencilStateCreateInfo* d = c->pDepthStencilState;
            ds.format = vw_format(rci->depthAttachmentFormat);
            ds.depthWriteEnabled = d && d->depthWriteEnable ? WGPUOptionalBool_True : WGPUOptionalBool_False;
            ds.depthCompare = d && d->depthTestEnable ? compare_fn(d->depthCompareOp) : WGPUCompareFunction_Always;
            if (rs && rs->depthBiasEnable) {
                ds.depthBias = (int32_t)rs->depthBiasConstantFactor;
                ds.depthBiasSlopeScale = rs->depthBiasSlopeFactor;
                ds.depthBiasClamp = rs->depthBiasClamp;
            }
            rd.depthStencil = &ds;
        }
        WGPUColorTargetState targets[8];
        WGPUBlendState blends[8];
        WGPUFragmentState fst = WGPU_FRAGMENT_STATE_INIT;
        uint32_t nc = rci ? rci->colorAttachmentCount : 0;
        const VkPipelineColorBlendStateCreateInfo* cb = c->pColorBlendState;
        for (uint32_t k = 0; k < nc && k < 8; k++) {
            targets[k] = (WGPUColorTargetState)WGPU_COLOR_TARGET_STATE_INIT;
            targets[k].format = vw_format(rci->pColorAttachmentFormats[k]);
            const VkPipelineColorBlendAttachmentState* bs = cb && k < cb->attachmentCount ? &cb->pAttachments[k] : NULL;
            targets[k].writeMask = bs ? (WGPUColorWriteMask)bs->colorWriteMask : WGPUColorWriteMask_All;
            if (bs && bs->blendEnable) {
                blends[k].color.srcFactor = blend_factor(bs->srcColorBlendFactor);
                blends[k].color.dstFactor = blend_factor(bs->dstColorBlendFactor);
                blends[k].color.operation = blend_op(bs->colorBlendOp);
                blends[k].alpha.srcFactor = blend_factor(bs->srcAlphaBlendFactor);
                blends[k].alpha.dstFactor = blend_factor(bs->dstAlphaBlendFactor);
                blends[k].alpha.operation = blend_op(bs->alphaBlendOp);
                targets[k].blend = &blends[k];
            }
        }
        if (fs) {
            fst.module = fs_mod;
            fst.entryPoint = sv(fs_entry);
            fst.targetCount = nc;
            fst.targets = targets;
            rd.fragment = &fst;
        }
        if (p->id < 8192) {
            g_vw_pipes[p->id] = p;
            WGPUCreateRenderPipelineAsyncCallbackInfo cb = WGPU_CREATE_RENDER_PIPELINE_ASYNC_CALLBACK_INFO_INIT;
            cb.mode = WGPUCallbackMode_AllowSpontaneous;
            cb.callback = on_render_ready;
            cb.userdata1 = (void*)(uintptr_t)p->id;
            p->pending = true;
            pipeline_started(p, compile_cost(vs->wgsl) + (fs ? compile_cost(fs->wgsl) : 0));
            p->future = wgpuDeviceCreateRenderPipelineAsync(g_vw.device, &rd, cb);
        } else {
            scope_begin();
            p->rp = wgpuDeviceCreateRenderPipeline(g_vw.device, &rd);
            scope_end(p->id);
        }
        wgpuPipelineLayoutRelease(pl);
        p->vs_mod = vs->mod; wgpuShaderModuleAddRef(vs->mod);
        snprintf(p->vs_entry, sizeof p->vs_entry, "%s", vs_entry);
        if (fs) { p->fs_mod = fs_mod; if (!fs_mod_owned) wgpuShaderModuleAddRef(fs_mod); snprintf(p->fs_entry, sizeof p->fs_entry, "%s", fs_entry); p->has_fs = true; }
        tag_pipeline(p, "render", p->fs_wgsl);
        p->prim = rd.primitive;
        p->has_depth = rd.depthStencil != NULL;
        if (p->has_depth) p->ds = ds;
        p->target_count = nc < 8 ? nc : 8;
        for (uint32_t k = 0; k < p->target_count; k++) { p->targets[k] = targets[k]; p->blends[k] = blends[k]; p->has_blend[k] = targets[k].blend != NULL; }
        out[i] = VW_H(VkPipeline, p);
    }
    return VK_SUCCESS;
}

static void VKAPI_CALL w_DestroyPipeline(VkDevice dev, VkPipeline pipe, const VkAllocationCallbacks* a)
{
    (void)dev; (void)a;
    vw_pipeline* p = VW_P(vw_pipeline, pipe);
    if (!p) return;
    if (p->defer_pl) { defer_forget(p); pipeline_done(p); }   /* never issued: counts as done for the loading bar */
    if (p->cp) wgpuComputePipelineRelease(p->cp);
    if (p->rp) wgpuRenderPipelineRelease(p->rp);
    for (uint32_t g = 0; g < p->group_count; g++) if (p->bgl[g]) wgpuBindGroupLayoutRelease(p->bgl[g]);
    for (uint32_t v = 0; v < p->var_count; v++) {
        if (p->var[v].cp) wgpuComputePipelineRelease(p->var[v].cp);
        if (p->var[v].rp) wgpuRenderPipelineRelease(p->var[v].rp);
        for (uint32_t g = 0; g < p->var[v].group_count; g++) if (p->var[v].bgl[g]) wgpuBindGroupLayoutRelease(p->var[v].bgl[g]);
        free(p->var[v].meta);
    }
    if (p->id < 8192) g_vw_pipes[p->id] = NULL;
    free(p->fs_wgsl);
    if (p->vs_mod) wgpuShaderModuleRelease(p->vs_mod);
    if (p->fs_mod) wgpuShaderModuleRelease(p->fs_mod);
    if (p->cs_mod) wgpuShaderModuleRelease(p->cs_mod);
    g_vw.heap_generation++;
    free(p);
}

/* pipeline caches and queries: placeholders */
static int g_cache_dummy, g_query_dummy;
static VkResult VKAPI_CALL w_CreatePipelineCache(VkDevice dev, const VkPipelineCacheCreateInfo* ci, const VkAllocationCallbacks* a, VkPipelineCache* out)
{ (void)dev; (void)ci; (void)a; *out = VW_H(VkPipelineCache, &g_cache_dummy); return VK_SUCCESS; }
static void VKAPI_CALL w_DestroyPipelineCache(VkDevice dev, VkPipelineCache c, const VkAllocationCallbacks* a) { (void)dev; (void)c; (void)a; }
static VkResult VKAPI_CALL w_GetPipelineCacheData(VkDevice dev, VkPipelineCache c, size_t* size, void* data) { (void)dev; (void)c; (void)data; *size = 0; return VK_SUCCESS; }
static VkResult VKAPI_CALL w_CreateQueryPool(VkDevice dev, const VkQueryPoolCreateInfo* ci, const VkAllocationCallbacks* a, VkQueryPool* out)
{ (void)dev; (void)ci; (void)a; *out = VW_H(VkQueryPool, &g_query_dummy); return VK_SUCCESS; }
static void VKAPI_CALL w_DestroyQueryPool(VkDevice dev, VkQueryPool q, const VkAllocationCallbacks* a) { (void)dev; (void)q; (void)a; }
static VkResult VKAPI_CALL w_GetQueryPoolResults(VkDevice dev, VkQueryPool q, uint32_t first, uint32_t n, size_t size, void* data, VkDeviceSize stride, VkQueryResultFlags f)
{ (void)dev; (void)q; (void)first; (void)n; (void)size; (void)data; (void)stride; (void)f; return VK_NOT_READY; }

/* ------------------------------------------------------------------ semaphores */
typedef struct vw_semaphore { bool timeline; uint64_t value; } vw_semaphore;
static VkResult VKAPI_CALL w_CreateSemaphore(VkDevice dev, const VkSemaphoreCreateInfo* ci, const VkAllocationCallbacks* a, VkSemaphore* out)
{
    (void)dev; (void)a;
    vw_semaphore* s = calloc(1, sizeof *s);
    for (const VkBaseInStructure* x = ci->pNext; x; x = x->pNext)
        if (x->sType == VK_STRUCTURE_TYPE_SEMAPHORE_TYPE_CREATE_INFO && ((const VkSemaphoreTypeCreateInfo*)x)->semaphoreType == VK_SEMAPHORE_TYPE_TIMELINE)
            s->timeline = true;
    *out = VW_H(VkSemaphore, s);
    return VK_SUCCESS;
}
static void VKAPI_CALL w_DestroySemaphore(VkDevice dev, VkSemaphore s, const VkAllocationCallbacks* a) { (void)dev; (void)a; free(VW_P(vw_semaphore, s)); }
static VkResult VKAPI_CALL w_GetSemaphoreCounterValue(VkDevice dev, VkSemaphore s, uint64_t* v)
{
    (void)dev; (void)s;
    vw_poll();
    *v = g_vw.timeline_completed;
    return VK_SUCCESS;
}
static VkResult VKAPI_CALL w_WaitSemaphores(VkDevice dev, const VkSemaphoreWaitInfo* wi, uint64_t timeout)
{
    (void)dev; (void)timeout;
    uint64_t target = 0;
    for (uint32_t i = 0; i < wi->semaphoreCount; i++) if (wi->pValues[i] > target) target = wi->pValues[i];
    while (g_vw.timeline_completed < target) {
        /* the oldest pending submission up to target that reads back. The others need no waiting: the CPU sees GPU
           results only through readbacks, and whatever it does next to GPU memory (writeBuffer, submits, reusing freed
           heap ranges) is a queue operation ordered after them. Waiting for them cost seconds while loading, when the
           browser's GPU process is busy compiling and completes work late. */
        uint32_t best = UINT32_MAX;
        for (uint32_t i = 0; i < g_vw.sub_count; i++) {
            vw_submit_rec* r = &g_vw.subs[i];
            if (r->used && r->has_map && !(r->work_done && r->map_done) && r->signal_value <= target &&
                (best == UINT32_MAX || r->signal_value < g_vw.subs[best].signal_value)) best = i;
        }
        if (best == UINT32_MAX) { g_vw.timeline_completed = target; break; }
        vw_wait_submit_index(best);
    }
    return VK_SUCCESS;
}

/* ------------------------------------------------------------------ surface / swapchain */
static VkResult VKAPI_CALL w_CreateWin32SurfaceKHR(VkInstance inst, const VkWin32SurfaceCreateInfoKHR* ci, const VkAllocationCallbacks* a, VkSurfaceKHR* out)
{
    (void)inst; (void)a;
    /* the "HWND" is a CSS selector of the canvas (NUL-terminated string) */
    vw_surface* s = calloc(1, sizeof *s);
    snprintf(s->selector, sizeof s->selector, "%s", ci->hwnd ? (const char*)ci->hwnd : "#canvas");
    WGPUEmscriptenSurfaceSourceCanvasHTMLSelector src = WGPU_EMSCRIPTEN_SURFACE_SOURCE_CANVAS_HTML_SELECTOR_INIT;
    src.selector = sv(s->selector);
    WGPUSurfaceDescriptor sd = WGPU_SURFACE_DESCRIPTOR_INIT;
    sd.nextInChain = &src.chain;
    s->s = wgpuInstanceCreateSurface(g_vw.instance, &sd);
    if (!s->s) { free(s); return VK_ERROR_INITIALIZATION_FAILED; }
    *out = VW_H(VkSurfaceKHR, s);
    return VK_SUCCESS;
}
static void VKAPI_CALL w_DestroySurfaceKHR(VkInstance inst, VkSurfaceKHR surf, const VkAllocationCallbacks* a)
{
    (void)inst; (void)a;
    vw_surface* s = VW_P(vw_surface, surf);
    if (!s) return;
    wgpuSurfaceRelease(s->s);
    free(s);
}
static VkResult VKAPI_CALL w_GetPhysicalDeviceSurfaceSupportKHR(VkPhysicalDevice p, uint32_t f, VkSurfaceKHR s, VkBool32* out) { (void)p; (void)f; (void)s; *out = VK_TRUE; return VK_SUCCESS; }
static VkResult VKAPI_CALL w_GetPhysicalDeviceSurfaceCapabilitiesKHR(VkPhysicalDevice p, VkSurfaceKHR surf, VkSurfaceCapabilitiesKHR* out)
{
    (void)p;
    vw_surface* s = VW_P(vw_surface, surf);
    memset(out, 0, sizeof *out);
    uint32_t w, h;
    vw_js_canvas_size(s->selector, &w, &h);
    out->minImageCount = 2; out->maxImageCount = 2;
    out->currentExtent.width = w; out->currentExtent.height = h;
    out->minImageExtent.width = out->minImageExtent.height = 1;
    out->maxImageExtent.width = out->maxImageExtent.height = 16384;
    out->maxImageArrayLayers = 1;
    out->supportedTransforms = out->currentTransform = VK_SURFACE_TRANSFORM_IDENTITY_BIT_KHR;
    out->supportedCompositeAlpha = VK_COMPOSITE_ALPHA_OPAQUE_BIT_KHR;
    out->supportedUsageFlags = VK_IMAGE_USAGE_COLOR_ATTACHMENT_BIT | VK_IMAGE_USAGE_TRANSFER_DST_BIT;
    return VK_SUCCESS;
}
EM_JS(int, vw_js_preferred_format, (void), { return navigator.gpu.getPreferredCanvasFormat() === "rgba8unorm" ? 1 : 0; });
static VkResult VKAPI_CALL w_GetPhysicalDeviceSurfaceFormatsKHR(VkPhysicalDevice p, VkSurfaceKHR s, uint32_t* count, VkSurfaceFormatKHR* out)
{
    (void)p; (void)s;
    if (!out) { *count = 1; return VK_SUCCESS; }
    out[0].format = vw_js_preferred_format() ? VK_FORMAT_R8G8B8A8_UNORM : VK_FORMAT_B8G8R8A8_UNORM;
    out[0].colorSpace = VK_COLOR_SPACE_SRGB_NONLINEAR_KHR;
    *count = 1;
    return VK_SUCCESS;
}
static VkResult VKAPI_CALL w_GetPhysicalDeviceSurfacePresentModesKHR(VkPhysicalDevice p, VkSurfaceKHR s, uint32_t* count, VkPresentModeKHR* out)
{
    (void)p; (void)s;
    if (!out) { *count = 1; return VK_SUCCESS; }
    out[0] = VK_PRESENT_MODE_FIFO_KHR;
    *count = 1;
    return VK_SUCCESS;
}
static VkResult VKAPI_CALL w_CreateSwapchainKHR(VkDevice dev, const VkSwapchainCreateInfoKHR* ci, const VkAllocationCallbacks* a, VkSwapchainKHR* out)
{
    (void)dev; (void)a;
    vw_swapchain* sc = calloc(1, sizeof *sc);
    sc->surface = VW_P(vw_surface, ci->surface);
    sc->width = ci->imageExtent.width; sc->height = ci->imageExtent.height;
    sc->format = ci->imageFormat;
    sc->wformat = vw_format(ci->imageFormat);
    WGPUSurfaceConfiguration cfg = WGPU_SURFACE_CONFIGURATION_INIT;
    cfg.device = g_vw.device;
    cfg.format = sc->wformat;
    cfg.usage = WGPUTextureUsage_RenderAttachment | WGPUTextureUsage_CopyDst;
    cfg.width = sc->width; cfg.height = sc->height;
    cfg.alphaMode = WGPUCompositeAlphaMode_Opaque;
    cfg.presentMode = WGPUPresentMode_Fifo;
    wgpuSurfaceConfigure(sc->surface->s, &cfg);
    sc->surface->current = sc;
    for (int i = 0; i < 2; i++) {
        vw_image* im = &sc->images[i];
        im->swapchain = true; im->sc = sc;
        im->format = sc->format; im->wformat = sc->wformat;
        im->width = sc->width; im->height = sc->height; im->depth = 1; im->mips = 1; im->layers = 1;
        im->type = VK_IMAGE_TYPE_2D;
    }
    *out = VW_H(VkSwapchainKHR, sc);
    return VK_SUCCESS;
}
static void VKAPI_CALL w_DestroySwapchainKHR(VkDevice dev, VkSwapchainKHR s, const VkAllocationCallbacks* a)
{
    (void)dev; (void)a;
    vw_swapchain* sc = VW_P(vw_swapchain, s);
    if (!sc) return;
    for (int i = 0; i < 2; i++) if (sc->images[i].tex) wgpuTextureRelease(sc->images[i].tex);
    /* the runtime destroys the old swapchain after creating its replacement (oldSwapchain): unconfiguring then
       would leave the canvas black for good */
    if (sc->surface->current == sc) { wgpuSurfaceUnconfigure(sc->surface->s); sc->surface->current = NULL; }
    free(sc);
}
static VkResult VKAPI_CALL w_GetSwapchainImagesKHR(VkDevice dev, VkSwapchainKHR s, uint32_t* count, VkImage* out)
{
    (void)dev;
    vw_swapchain* sc = VW_P(vw_swapchain, s);
    if (!out) { *count = 2; return VK_SUCCESS; }
    uint32_t n = *count < 2 ? *count : 2;
    for (uint32_t i = 0; i < n; i++) out[i] = VW_H(VkImage, &sc->images[i]);
    *count = n;
    return VK_SUCCESS;
}
static VkResult VKAPI_CALL w_AcquireNextImageKHR(VkDevice dev, VkSwapchainKHR s, uint64_t timeout, VkSemaphore sem, VkFence fence, uint32_t* index)
{
    (void)dev; (void)timeout; (void)sem; (void)fence;
    vw_swapchain* sc = VW_P(vw_swapchain, s);
    uint32_t w, h;
    vw_js_canvas_size(sc->surface->selector, &w, &h);
    if (w != sc->width || h != sc->height) return VK_ERROR_OUT_OF_DATE_KHR;
    uint32_t i = sc->next;
    sc->next ^= 1;
    vw_image* im = &sc->images[i];
    /* the canvas texture is only valid until the page's task ends, and the runtime may wait (yield) between acquiring
       and submitting: the texture is fetched when a submission first uses the image (vw_swapchain_resolve) */
    im->acquire_pending = true;
    *index = i;
    return VK_SUCCESS;
}

bool vw_swapchain_resolve(vw_image* im)
{
    if (!im->swapchain || !im->acquire_pending) return im->tex != NULL;
    vw_swapchain* sc = im->sc;
    if (im->tex) { wgpuTextureRelease(im->tex); im->tex = NULL; }
    WGPUSurfaceTexture st = WGPU_SURFACE_TEXTURE_INIT;
    wgpuSurfaceGetCurrentTexture(sc->surface->s, &st);
    im->acquire_pending = false;
    im->generation++;
    if (st.status != WGPUSurfaceGetCurrentTextureStatus_SuccessOptimal && st.status != WGPUSurfaceGetCurrentTextureStatus_SuccessSuboptimal) {
        if (st.texture) wgpuTextureRelease(st.texture);
        return false;
    }
    im->tex = st.texture;
    return true;
}
static VkResult VKAPI_CALL w_QueuePresentKHR(VkQueue q, const VkPresentInfoKHR* pi) { (void)q; (void)pi; return VK_SUCCESS; }

/* ------------------------------------------------------------------ command pools / buffers */
typedef struct vw_pool { int unused; } vw_pool;
static VkResult VKAPI_CALL w_CreateCommandPool(VkDevice dev, const VkCommandPoolCreateInfo* ci, const VkAllocationCallbacks* a, VkCommandPool* out)
{ (void)dev; (void)ci; (void)a; *out = VW_H(VkCommandPool, calloc(1, sizeof(vw_pool))); return VK_SUCCESS; }
static void VKAPI_CALL w_DestroyCommandPool(VkDevice dev, VkCommandPool p, const VkAllocationCallbacks* a) { (void)dev; (void)a; free(VW_P(vw_pool, p)); }
static VkResult VKAPI_CALL w_ResetCommandPool(VkDevice dev, VkCommandPool p, VkCommandPoolResetFlags f) { (void)dev; (void)p; (void)f; return VK_SUCCESS; }
static VkResult VKAPI_CALL w_AllocateCommandBuffers(VkDevice dev, const VkCommandBufferAllocateInfo* ai, VkCommandBuffer* out)
{
    (void)dev;
    for (uint32_t i = 0; i < ai->commandBufferCount; i++) out[i] = (VkCommandBuffer)calloc(1, sizeof(vw_cmdbuf));
    return VK_SUCCESS;
}
static void VKAPI_CALL w_FreeCommandBuffers(VkDevice dev, VkCommandPool p, uint32_t n, const VkCommandBuffer* cbs)
{
    (void)dev; (void)p;
    for (uint32_t i = 0; i < n; i++) {
        vw_cmdbuf* cb = (vw_cmdbuf*)cbs[i];
        if (!cb) continue;
        vw_cmd_reset(cb);
        for (uint32_t k = 0; k < cb->block_count; k++) free(cb->blocks[k]);
        free(cb->blocks);
        free(cb->cmds);
        free(cb);
    }
}
static VkResult VKAPI_CALL w_BeginCommandBuffer(VkCommandBuffer c, const VkCommandBufferBeginInfo* bi) { (void)bi; vw_cmd_reset((vw_cmdbuf*)c); return VK_SUCCESS; }
static VkResult VKAPI_CALL w_EndCommandBuffer(VkCommandBuffer c) { (void)c; return VK_SUCCESS; }
static VkResult VKAPI_CALL w_QueueSubmit2(VkQueue q, uint32_t n, const VkSubmitInfo2* si, VkFence f) { (void)q; (void)f; return vw_submit(n, si); }
static VkResult VKAPI_CALL w_CreateDebugUtilsMessengerEXT(VkInstance i, const VkDebugUtilsMessengerCreateInfoEXT* ci, const VkAllocationCallbacks* a, VkDebugUtilsMessengerEXT* out)
{ (void)i; (void)ci; (void)a; *out = VK_NULL_HANDLE; return VK_SUCCESS; }
static void VKAPI_CALL w_DestroyDebugUtilsMessengerEXT(VkInstance i, VkDebugUtilsMessengerEXT m, const VkAllocationCallbacks* a) { (void)i; (void)m; (void)a; }

/* ------------------------------------------------------------------ proc addresses (volk loads through these) */
/* vkweb_cmd.c */
void VKAPI_CALL vw_CmdBindPipeline(VkCommandBuffer, VkPipelineBindPoint, VkPipeline);
void VKAPI_CALL vw_CmdPushDescriptorSetKHR(VkCommandBuffer, VkPipelineBindPoint, VkPipelineLayout, uint32_t, uint32_t, const VkWriteDescriptorSet*);
void VKAPI_CALL vw_CmdPushConstants(VkCommandBuffer, VkPipelineLayout, VkShaderStageFlags, uint32_t, uint32_t, const void*);
void VKAPI_CALL vw_CmdBindDescriptorSets(VkCommandBuffer, VkPipelineBindPoint, VkPipelineLayout, uint32_t, uint32_t, const VkDescriptorSet*, uint32_t, const uint32_t*);
void VKAPI_CALL vw_CmdDispatch(VkCommandBuffer, uint32_t, uint32_t, uint32_t);
void VKAPI_CALL vw_CmdDispatchIndirect(VkCommandBuffer, VkBuffer, VkDeviceSize);
void VKAPI_CALL vw_CmdBeginRendering(VkCommandBuffer, const VkRenderingInfo*);
void VKAPI_CALL vw_CmdEndRendering(VkCommandBuffer);
void VKAPI_CALL vw_CmdSetViewport(VkCommandBuffer, uint32_t, uint32_t, const VkViewport*);
void VKAPI_CALL vw_CmdSetScissor(VkCommandBuffer, uint32_t, uint32_t, const VkRect2D*);
void VKAPI_CALL vw_CmdDraw(VkCommandBuffer, uint32_t, uint32_t, uint32_t, uint32_t);
void VKAPI_CALL vw_CmdDrawIndexed(VkCommandBuffer, uint32_t, uint32_t, uint32_t, int32_t, uint32_t);
void VKAPI_CALL vw_CmdDrawIndirect(VkCommandBuffer, VkBuffer, VkDeviceSize, uint32_t, uint32_t);
void VKAPI_CALL vw_CmdDrawIndexedIndirect(VkCommandBuffer, VkBuffer, VkDeviceSize, uint32_t, uint32_t);
void VKAPI_CALL vw_CmdDrawIndexedIndirectCount(VkCommandBuffer, VkBuffer, VkDeviceSize, VkBuffer, VkDeviceSize, uint32_t, uint32_t);
void VKAPI_CALL vw_CmdBindIndexBuffer(VkCommandBuffer, VkBuffer, VkDeviceSize, VkIndexType);
void VKAPI_CALL vw_CmdCopyBuffer(VkCommandBuffer, VkBuffer, VkBuffer, uint32_t, const VkBufferCopy*);
void VKAPI_CALL vw_CmdCopyBufferToImage(VkCommandBuffer, VkBuffer, VkImage, VkImageLayout, uint32_t, const VkBufferImageCopy*);
void VKAPI_CALL vw_CmdCopyImageToBuffer(VkCommandBuffer, VkImage, VkImageLayout, VkBuffer, uint32_t, const VkBufferImageCopy*);
void VKAPI_CALL vw_CmdCopyImage(VkCommandBuffer, VkImage, VkImageLayout, VkImage, VkImageLayout, uint32_t, const VkImageCopy*);
void VKAPI_CALL vw_CmdBlitImage(VkCommandBuffer, VkImage, VkImageLayout, VkImage, VkImageLayout, uint32_t, const VkImageBlit*, VkFilter);
void VKAPI_CALL vw_CmdBlitImage2(VkCommandBuffer, const VkBlitImageInfo2*);
void VKAPI_CALL vw_CmdClearColorImage(VkCommandBuffer, VkImage, VkImageLayout, const VkClearColorValue*, uint32_t, const VkImageSubresourceRange*);
void VKAPI_CALL vw_CmdClearDepthStencilImage(VkCommandBuffer, VkImage, VkImageLayout, const VkClearDepthStencilValue*, uint32_t, const VkImageSubresourceRange*);
void VKAPI_CALL vw_CmdBeginQuery(VkCommandBuffer, VkQueryPool, uint32_t, VkQueryControlFlags);
void VKAPI_CALL vw_CmdEndQuery(VkCommandBuffer, VkQueryPool, uint32_t);
void VKAPI_CALL vw_CmdFillBuffer(VkCommandBuffer, VkBuffer, VkDeviceSize, VkDeviceSize, uint32_t);
void VKAPI_CALL vw_CmdUpdateBuffer(VkCommandBuffer, VkBuffer, VkDeviceSize, VkDeviceSize, const void*);
void VKAPI_CALL vw_CmdPipelineBarrier2(VkCommandBuffer, const VkDependencyInfo*);
void VKAPI_CALL vw_CmdPipelineBarrier(VkCommandBuffer, VkPipelineStageFlags, VkPipelineStageFlags, VkDependencyFlags, uint32_t, const VkMemoryBarrier*, uint32_t, const VkBufferMemoryBarrier*, uint32_t, const VkImageMemoryBarrier*);
void VKAPI_CALL vw_CmdWriteTimestamp2(VkCommandBuffer, VkPipelineStageFlags2, VkQueryPool, uint32_t);
void VKAPI_CALL vw_CmdResetQueryPool(VkCommandBuffer, VkQueryPool, uint32_t, uint32_t);

typedef struct { const char* name; PFN_vkVoidFunction fn; } vw_proc;
#define P(n, f) { n, (PFN_vkVoidFunction)(f) }
static const vw_proc g_procs[] = {
    P("vkEnumerateInstanceVersion", w_EnumerateInstanceVersion),
    P("vkEnumerateInstanceExtensionProperties", w_EnumerateInstanceExtensionProperties),
    P("vkEnumerateInstanceLayerProperties", w_EnumerateInstanceLayerProperties),
    P("vkCreateInstance", w_CreateInstance), P("vkDestroyInstance", w_DestroyInstance),
    P("vkEnumeratePhysicalDevices", w_EnumeratePhysicalDevices),
    P("vkGetPhysicalDeviceProperties", w_GetPhysicalDeviceProperties), P("vkGetPhysicalDeviceProperties2", w_GetPhysicalDeviceProperties2),
    P("vkGetPhysicalDeviceFeatures2", w_GetPhysicalDeviceFeatures2), P("vkGetPhysicalDeviceMemoryProperties", w_GetPhysicalDeviceMemoryProperties),
    P("vkGetPhysicalDeviceQueueFamilyProperties", w_GetPhysicalDeviceQueueFamilyProperties),
    P("vkEnumerateDeviceExtensionProperties", w_EnumerateDeviceExtensionProperties),
    P("vkGetPhysicalDeviceFormatProperties", w_GetPhysicalDeviceFormatProperties),
    P("vkCreateDevice", w_CreateDevice), P("vkDestroyDevice", w_DestroyDevice), P("vkGetDeviceQueue", w_GetDeviceQueue),
    P("vkDeviceWaitIdle", w_DeviceWaitIdle), P("vkQueueWaitIdle", w_QueueWaitIdle),
    P("vkAllocateMemory", w_AllocateMemory), P("vkFreeMemory", w_FreeMemory), P("vkMapMemory", w_MapMemory), P("vkUnmapMemory", w_UnmapMemory),
    P("vkFlushMappedMemoryRanges", w_FlushOrInvalidate), P("vkInvalidateMappedMemoryRanges", w_FlushOrInvalidate),
    P("vkCreateBuffer", w_CreateBuffer), P("vkDestroyBuffer", w_DestroyBuffer), P("vkGetBufferMemoryRequirements", w_GetBufferMemoryRequirements),
    P("vkBindBufferMemory", w_BindBufferMemory), P("vkGetBufferDeviceAddress", w_GetBufferDeviceAddress),
    P("vkGetBufferDeviceAddressKHR", w_GetBufferDeviceAddress),
    P("vkCreateImage", w_CreateImage), P("vkDestroyImage", w_DestroyImage), P("vkGetImageMemoryRequirements", w_GetImageMemoryRequirements),
    P("vkBindImageMemory", w_BindImageMemory), P("vkCreateImageView", w_CreateImageView), P("vkDestroyImageView", w_DestroyImageView),
    P("vkCreateSampler", w_CreateSampler), P("vkDestroySampler", w_DestroySampler),
    P("vkCreateShaderModule", w_CreateShaderModule), P("vkDestroyShaderModule", w_DestroyShaderModule),
    P("vkCreateDescriptorSetLayout", w_CreateDescriptorSetLayout), P("vkDestroyDescriptorSetLayout", w_DestroyDescriptorSetLayout),
    P("vkCreateDescriptorPool", w_CreateDescriptorPool), P("vkDestroyDescriptorPool", w_DestroyDescriptorPool),
    P("vkFreeDescriptorSets", w_FreeDescriptorSets), P("vkMergePipelineCaches", w_MergePipelineCaches),
    P("vkCmdClearDepthStencilImage", vw_CmdClearDepthStencilImage), P("vkCmdBeginQuery", vw_CmdBeginQuery), P("vkCmdEndQuery", vw_CmdEndQuery),
    P("vkAllocateDescriptorSets", w_AllocateDescriptorSets), P("vkUpdateDescriptorSets", w_UpdateDescriptorSets),
    P("vkCreatePipelineLayout", w_CreatePipelineLayout), P("vkDestroyPipelineLayout", w_DestroyPipelineLayout),
    P("vkCreateComputePipelines", w_CreateComputePipelines), P("vkCreateGraphicsPipelines", w_CreateGraphicsPipelines),
    P("vkDestroyPipeline", w_DestroyPipeline),
    P("vkCreatePipelineCache", w_CreatePipelineCache), P("vkDestroyPipelineCache", w_DestroyPipelineCache), P("vkGetPipelineCacheData", w_GetPipelineCacheData),
    P("vkCreateQueryPool", w_CreateQueryPool), P("vkDestroyQueryPool", w_DestroyQueryPool), P("vkGetQueryPoolResults", w_GetQueryPoolResults),
    P("vkCreateSemaphore", w_CreateSemaphore), P("vkDestroySemaphore", w_DestroySemaphore),
    P("vkGetSemaphoreCounterValue", w_GetSemaphoreCounterValue), P("vkWaitSemaphores", w_WaitSemaphores),
    P("vkCreateWin32SurfaceKHR", w_CreateWin32SurfaceKHR), P("vkDestroySurfaceKHR", w_DestroySurfaceKHR),
    P("vkGetPhysicalDeviceSurfaceSupportKHR", w_GetPhysicalDeviceSurfaceSupportKHR),
    P("vkGetPhysicalDeviceSurfaceCapabilitiesKHR", w_GetPhysicalDeviceSurfaceCapabilitiesKHR),
    P("vkGetPhysicalDeviceSurfaceFormatsKHR", w_GetPhysicalDeviceSurfaceFormatsKHR),
    P("vkGetPhysicalDeviceSurfacePresentModesKHR", w_GetPhysicalDeviceSurfacePresentModesKHR),
    P("vkCreateSwapchainKHR", w_CreateSwapchainKHR), P("vkDestroySwapchainKHR", w_DestroySwapchainKHR),
    P("vkGetSwapchainImagesKHR", w_GetSwapchainImagesKHR), P("vkAcquireNextImageKHR", w_AcquireNextImageKHR),
    P("vkQueuePresentKHR", w_QueuePresentKHR),
    P("vkCreateCommandPool", w_CreateCommandPool), P("vkDestroyCommandPool", w_DestroyCommandPool), P("vkResetCommandPool", w_ResetCommandPool),
    P("vkAllocateCommandBuffers", w_AllocateCommandBuffers), P("vkFreeCommandBuffers", w_FreeCommandBuffers),
    P("vkBeginCommandBuffer", w_BeginCommandBuffer), P("vkEndCommandBuffer", w_EndCommandBuffer),
    P("vkQueueSubmit2", w_QueueSubmit2), P("vkQueueSubmit2KHR", w_QueueSubmit2),
    P("vkCreateDebugUtilsMessengerEXT", w_CreateDebugUtilsMessengerEXT), P("vkDestroyDebugUtilsMessengerEXT", w_DestroyDebugUtilsMessengerEXT),
    P("vkCmdBindPipeline", vw_CmdBindPipeline), P("vkCmdPushDescriptorSetKHR", vw_CmdPushDescriptorSetKHR),
    P("vkCmdPushDescriptorSet", vw_CmdPushDescriptorSetKHR),
    P("vkCmdPushConstants", vw_CmdPushConstants), P("vkCmdBindDescriptorSets", vw_CmdBindDescriptorSets),
    P("vkCmdDispatch", vw_CmdDispatch), P("vkCmdDispatchIndirect", vw_CmdDispatchIndirect),
    P("vkCmdBeginRendering", vw_CmdBeginRendering), P("vkCmdEndRendering", vw_CmdEndRendering),
    P("vkCmdBeginRenderingKHR", vw_CmdBeginRendering), P("vkCmdEndRenderingKHR", vw_CmdEndRendering),
    P("vkCmdSetViewport", vw_CmdSetViewport), P("vkCmdSetScissor", vw_CmdSetScissor),
    P("vkCmdDraw", vw_CmdDraw), P("vkCmdDrawIndexed", vw_CmdDrawIndexed), P("vkCmdDrawIndirect", vw_CmdDrawIndirect),
    P("vkCmdDrawIndexedIndirect", vw_CmdDrawIndexedIndirect), P("vkCmdDrawIndexedIndirectCount", vw_CmdDrawIndexedIndirectCount),
    P("vkCmdBindIndexBuffer", vw_CmdBindIndexBuffer), P("vkCmdCopyBuffer", vw_CmdCopyBuffer),
    P("vkCmdCopyBufferToImage", vw_CmdCopyBufferToImage), P("vkCmdCopyImageToBuffer", vw_CmdCopyImageToBuffer),
    P("vkCmdCopyImage", vw_CmdCopyImage), P("vkCmdBlitImage", vw_CmdBlitImage), P("vkCmdBlitImage2", vw_CmdBlitImage2),
    P("vkCmdBlitImage2KHR", vw_CmdBlitImage2),
    P("vkCmdClearColorImage", vw_CmdClearColorImage), P("vkCmdFillBuffer", vw_CmdFillBuffer), P("vkCmdUpdateBuffer", vw_CmdUpdateBuffer),
    P("vkCmdPipelineBarrier2", vw_CmdPipelineBarrier2), P("vkCmdPipelineBarrier2KHR", vw_CmdPipelineBarrier2),
    P("vkCmdPipelineBarrier", vw_CmdPipelineBarrier),
    P("vkCmdWriteTimestamp2", vw_CmdWriteTimestamp2), P("vkCmdResetQueryPool", vw_CmdResetQueryPool),
};
#undef P

static PFN_vkVoidFunction lookup(const char* name)
{
    for (size_t i = 0; i < sizeof g_procs / sizeof g_procs[0]; i++) if (!strcmp(g_procs[i].name, name)) return g_procs[i].fn;
    return NULL;
}
static PFN_vkVoidFunction VKAPI_CALL w_GetDeviceProcAddr(VkDevice d, const char* name) { (void)d; return lookup(name); }
static PFN_vkVoidFunction VKAPI_CALL w_GetInstanceProcAddr(VkInstance i, const char* name)
{
    (void)i;
    if (!strcmp(name, "vkGetInstanceProcAddr")) return (PFN_vkVoidFunction)w_GetInstanceProcAddr;
    if (!strcmp(name, "vkGetDeviceProcAddr")) return (PFN_vkVoidFunction)w_GetDeviceProcAddr;
    return lookup(name);
}

/* volk.c is compiled with volkInitialize renamed; this one points volk at vkweb */
VkResult volkInitialize(void)
{
    volkInitializeCustom(w_GetInstanceProcAddr);
    return VK_SUCCESS;
}
