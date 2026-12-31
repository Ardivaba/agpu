/* view.c — presentation targets: HWND swapchain views and offscreen views, screenshots, pixel readback.
 *
 * Every view owns a persistent RGBA8 UNORM color image (the frame games draw into, and what screenshots read).
 * HWND views copy it into the acquired swapchain image at the end of the frame. Frame slots (command buffer +
 * acquire semaphore) are recycled once the context timeline shows their previous submission finished. */
#ifdef __ANDROID__
#ifndef VK_USE_PLATFORM_ANDROID_KHR
#define VK_USE_PLATFORM_ANDROID_KHR
#endif
#else
#define VK_USE_PLATFORM_WIN32_KHR
#endif
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#include "core.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "stb_image_write.h"
#ifdef __APPLE__
#include <CoreFoundation/CoreFoundation.h>
#include <dlfcn.h>
#endif

#define SG_MAX_SWAPCHAIN_IMAGES 8
#define SG_MAX_OLD 8
/* Android: a swapchain with the identity transform on a rotated display is SUBOPTIMAL for as long as the rotation lasts
   (the compositor turns the picture), so that is not a reason to recreate it; a size change still is (the extent check
   in sg_view_begin). */
#ifdef __ANDROID__
#define SG_SUBOPTIMAL_IS_FINE 1
#else
#define SG_SUBOPTIMAL_IS_FINE 0
#endif

typedef struct view_frame {
    VkCommandPool   pool;
    VkCommandBuffer cmd;
    VkSemaphore     acquire;
    uint64_t        done;      /* timeline value of its last submission */
} view_frame;

struct sg_view {
    sg_context*     ctx;
    bool            offscreen;
    HWND            hwnd;
    VkSurfaceKHR    surface;
    VkSwapchainKHR  swapchain;
    VkFormat        sc_format;
    VkExtent2D      sc_extent;
    uint32_t        sc_count;
    VkImage         sc_images[SG_MAX_SWAPCHAIN_IMAGES];
    VkSemaphore     present_sems[SG_MAX_SWAPCHAIN_IMAGES];
    bool            sc_blit;
    bool            needs_recreate;
    bool            no_vsync;        /* present uncapped: MAILBOX, else IMMEDIATE, else FIFO */
    uint32_t        width, height;   /* requested (offscreen: exact) */
    sg_image        color;
    view_frame      frames[SG_FRAMES_IN_FLIGHT];
    uint32_t        slot;
    uint32_t        image_index;
    /* swapchains the card may still wait for: given up when a picture never came (sg_view_stuck), destroyed once the work after them is done */
    struct { VkSwapchainKHR chain; VkSemaphore sems[SG_MAX_SWAPCHAIN_IMAGES]; uint64_t value; } old[SG_MAX_OLD];
    uint32_t        old_count;
    bool            surface_gone;    /* Windows or the driver has taken the surface away (VK_ERROR_SURFACE_LOST_KHR): a new one of the same window with the next picture */
    uint32_t        surfaces;        /* so many new ones without a picture in between */
    double          said;            /* when the log was last told how the window is shown, and what */
    uint32_t        said_size[2], said_mode;
    bool            acquired;
    bool            recording;
    bool            has_frame;
    uint64_t        last_value;
    struct sg_recorder* rec;         /* video recorder (src/recorder), created by sg_view_record_start */
    /* sg_view_set_overlay: a picture of the host's own UI, copied into the frame before it is captured and shown */
    uint8_t*        ov_pix;
    uint32_t        ov_w, ov_h, ov_version;
    int32_t         ov_x, ov_y;
    sg_buffer       ov_buf[SG_FRAMES_IN_FLIGHT];
    uint32_t        ov_buf_version[SG_FRAMES_IN_FLIGHT];
    bool            shared;          /* sg_view_create_shared: the colour image is an IOSurface (macOS) */
    void*           iosurface;       /* IOSurfaceRef of the current colour image (retained) */
    /* mobile (sgpu.h): the display the host described, frame pacing, a surface that went away */
    sg_display_desc display;
    bool            display_set;
    float           frame_rate;      /* sg_view_set_frame_rate: 0 = the display's */
    double          next_due;        /* when the next frame may begin (sg_view_pace) */
    bool            surface_lost;    /* sg_view_surface_lost: no surface, renders do nothing until recreated */
};

SG_API sg_result sg_view_set_overlay(sg_view* v, const void* rgba, uint32_t width, uint32_t height, int32_t x, int32_t y)
{
    if (!v) return sg_fail(SG_ERROR_INVALID_ARG, "sg_view_set_overlay: view is NULL");
    if (!rgba || !width || !height) {
        free(v->ov_pix);
        v->ov_pix = NULL;
        v->ov_w = v->ov_h = 0;
        return SG_OK;
    }
    if (width > 16384 || height > 16384) return sg_fail(SG_ERROR_INVALID_ARG, "sg_view_set_overlay: too large");
    size_t bytes = (size_t)width * height * 4;
    if (width != v->ov_w || height != v->ov_h || !v->ov_pix) {
        uint8_t* p = realloc(v->ov_pix, bytes);
        if (!p) return sg_fail(SG_ERROR, "out of memory");
        v->ov_pix = p;
    }
    memcpy(v->ov_pix, rgba, bytes);
    v->ov_w = width;
    v->ov_h = height;
    v->ov_x = x;
    v->ov_y = y;
    v->ov_version++;
    return SG_OK;
}

/* the overlay into the colour target (the part of it that is inside), recorded into the frame's command buffer */
static void overlay_record(sg_view* v, VkCommandBuffer cmd)
{
    if (!v->ov_pix || !v->ov_w || !v->ov_h) return;
    sg_buffer* b = &v->ov_buf[v->slot];
    VkDeviceSize bytes = (VkDeviceSize)v->ov_w * v->ov_h * 4;
    if (b->buffer && b->size < bytes) sg_buffer_destroy(v->ctx, b);
    if (!b->buffer) {
        if (sg_buffer_create(v->ctx, bytes, 0, SG_MEM_UPLOAD, b) != SG_OK) return;
        v->ov_buf_version[v->slot] = 0;
    }
    /* this slot's previous frame has finished (sg_view_begin waited for it): its buffer is free to rewrite */
    if (v->ov_buf_version[v->slot] != v->ov_version) {
        memcpy(b->mapped, v->ov_pix, (size_t)bytes);
        v->ov_buf_version[v->slot] = v->ov_version;
    }
    int32_t x0 = v->ov_x < 0 ? 0 : v->ov_x, y0 = v->ov_y < 0 ? 0 : v->ov_y;
    int32_t x1 = v->ov_x + (int32_t)v->ov_w, y1 = v->ov_y + (int32_t)v->ov_h;
    if (x1 > (int32_t)v->color.width) x1 = (int32_t)v->color.width;
    if (y1 > (int32_t)v->color.height) y1 = (int32_t)v->color.height;
    if (x1 <= x0 || y1 <= y0) return;
    sg_cmd_image_barrier(cmd, &v->color, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL);
    VkBufferImageCopy c = {
        .bufferOffset = ((VkDeviceSize)(y0 - v->ov_y) * v->ov_w + (VkDeviceSize)(x0 - v->ov_x)) * 4,
        .bufferRowLength = v->ov_w,
        .imageSubresource = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 0, 1 },
        .imageOffset = { x0, y0, 0 },
        .imageExtent = { (uint32_t)(x1 - x0), (uint32_t)(y1 - y0), 1 },
    };
    vkCmdCopyBufferToImage(cmd, b->buffer, v->color.image, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, 1, &c);
}

static sg_result create_frames(sg_view* v)
{
    sg_context* ctx = v->ctx;
    for (int i = 0; i < SG_FRAMES_IN_FLIGHT; i++) {
        VkCommandPoolCreateInfo pci = {
            .sType = VK_STRUCTURE_TYPE_COMMAND_POOL_CREATE_INFO, .flags = VK_COMMAND_POOL_CREATE_TRANSIENT_BIT,
            .queueFamilyIndex = ctx->queue_family,
        };
        SG_VK(vkCreateCommandPool(ctx->device, &pci, NULL, &v->frames[i].pool));
        VkCommandBufferAllocateInfo ai = {
            .sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_ALLOCATE_INFO, .commandPool = v->frames[i].pool,
            .level = VK_COMMAND_BUFFER_LEVEL_PRIMARY, .commandBufferCount = 1,
        };
        SG_VK(vkAllocateCommandBuffers(ctx->device, &ai, &v->frames[i].cmd));
        if (!v->offscreen) {
            VkSemaphoreCreateInfo sci = { .sType = VK_STRUCTURE_TYPE_SEMAPHORE_CREATE_INFO };
            SG_VK(vkCreateSemaphore(ctx->device, &sci, NULL, &v->frames[i].acquire));
        }
    }
    return SG_OK;
}

#ifdef __APPLE__
/* IOSurface through dlsym: the framework is loaded with Metal / CoreVideo, and nothing that links the engine's sources
   (players, tests) has to add it */
static void* iosurface_create(uint32_t w, uint32_t h)
{
    typedef void* (*create_fn)(CFDictionaryRef);
    static create_fn create;
    if (!create) {
        void* lib = dlopen("/System/Library/Frameworks/IOSurface.framework/IOSurface", RTLD_LAZY);
        create = lib ? (create_fn)dlsym(lib, "IOSurfaceCreate") : NULL;
        if (!create) return NULL;
    }
    int32_t iw = (int32_t)w, ih = (int32_t)h, bpe = 4, bpr = (int32_t)((w * 4 + 63) & ~63u), fmt = 0x52474241;   /* 'RGBA' */
    CFNumberRef nw = CFNumberCreate(NULL, kCFNumberSInt32Type, &iw), nh = CFNumberCreate(NULL, kCFNumberSInt32Type, &ih);
    CFNumberRef ne = CFNumberCreate(NULL, kCFNumberSInt32Type, &bpe), nr = CFNumberCreate(NULL, kCFNumberSInt32Type, &bpr);
    CFNumberRef nf = CFNumberCreate(NULL, kCFNumberSInt32Type, &fmt);
    const void* keys[5] = { CFSTR("IOSurfaceWidth"), CFSTR("IOSurfaceHeight"), CFSTR("IOSurfaceBytesPerElement"), CFSTR("IOSurfaceBytesPerRow"), CFSTR("IOSurfacePixelFormat") };
    const void* vals[5] = { nw, nh, ne, nr, nf };
    CFDictionaryRef props = CFDictionaryCreate(NULL, keys, vals, 5, &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks);
    void* surface = props ? create(props) : NULL;
    if (props) CFRelease(props);
    CFRelease(nw); CFRelease(nh); CFRelease(ne); CFRelease(nr); CFRelease(nf);
    return surface;
}
#endif

static void release_iosurface(sg_view* v)
{
#ifdef __APPLE__
    if (v->iosurface) CFRelease((CFTypeRef)v->iosurface);
#endif
    v->iosurface = NULL;
}

static sg_result ensure_color(sg_view* v, uint32_t w, uint32_t h)
{
    if (v->color.image && v->color.width == w && v->color.height == h) return SG_OK;
    sg_context* ctx = v->ctx;
    if (v->color.image) {
        sg_timeline_wait(ctx, sg_timeline_last_submitted(ctx));
        sg_image_destroy(ctx, &v->color);
    }
    release_iosurface(v);
    sg_image_desc d = {
        .width = w, .height = h, .depth = 1, .mips = 1, .layers = 1, .format = VK_FORMAT_R8G8B8A8_UNORM,
        .usage = VK_IMAGE_USAGE_COLOR_ATTACHMENT_BIT, .view_type = VK_IMAGE_VIEW_TYPE_2D,
    };
#ifdef __APPLE__
    VkImportMetalIOSurfaceInfoEXT import = { .sType = VK_STRUCTURE_TYPE_IMPORT_METAL_IO_SURFACE_INFO_EXT };
    if (v->shared) {
        v->iosurface = iosurface_create(w, h);
        if (!v->iosurface) return sg_fail(SG_ERROR, "sg_view_create_shared: IOSurfaceCreate failed (%ux%u)", w, h);
        import.ioSurface = (IOSurfaceRef)v->iosurface;
        d.pnext = &import;
    }
#endif
    v->has_frame = false;
    return sg_image_create(ctx, &d, &v->color);
}

static void destroy_swapchain_objects(sg_view* v, bool keep_swapchain)
{
    sg_context* ctx = v->ctx;
    for (uint32_t i = 0; i < SG_MAX_SWAPCHAIN_IMAGES; i++) {
        if (v->present_sems[i]) vkDestroySemaphore(ctx->device, v->present_sems[i], NULL);
        v->present_sems[i] = VK_NULL_HANDLE;
    }
    if (!keep_swapchain && v->swapchain) {
        vkDestroySwapchainKHR(ctx->device, v->swapchain, NULL);
        v->swapchain = VK_NULL_HANDLE;
    }
    v->sc_count = 0;
}

/* the swapchains that were given up: those the card is done with (all: everything has been waited for) */
static void bury(sg_view* v, bool all)
{
    sg_context* ctx = v->ctx;
    uint32_t left = 0;
    for (uint32_t i = 0; i < v->old_count; i++) {
        if (!all && !sg_timeline_reached(ctx, v->old[i].value)) { v->old[left++] = v->old[i]; continue; }
        for (uint32_t k = 0; k < SG_MAX_SWAPCHAIN_IMAGES; k++) if (v->old[i].sems[k]) vkDestroySemaphore(ctx->device, v->old[i].sems[k], NULL);
        vkDestroySwapchainKHR(ctx->device, v->old[i].chain, NULL);
    }
    v->old_count = left;
}

/* a line for the log whenever the picture is shown in another way, with the time: what a freeze is held against. (Dragged by its edge a window has another size with every picture: once a second is enough) */
static void say_shown(sg_view* v, uint32_t mode, uint32_t count, const char* why)
{
    double t = sg_time_seconds();
    if (!why && v->said_mode == mode && v->said_size[0] == v->sc_extent.width && v->said_size[1] == v->sc_extent.height) return;
    if (!why && v->said > 0 && t - v->said < 1.0 && v->said_mode == mode) return;
    v->said = t; v->said_mode = mode; v->said_size[0] = v->sc_extent.width; v->said_size[1] = v->sc_extent.height;
    int at[3] = { 0, 0, 0 };
#ifdef _WIN32
    SYSTEMTIME w;
    GetLocalTime(&w);
    at[0] = w.wHour; at[1] = w.wMinute; at[2] = w.wSecond;
#endif
    sg_log(v->ctx, SG_LOG_INFO, "window: %02d:%02d:%02d: its pictures are made%s%s: %u x %u, %u of them, %s, %s", at[0], at[1], at[2], why ? " anew, " : "", why ? why : "", v->sc_extent.width, v->sc_extent.height, count,
           mode == VK_PRESENT_MODE_MAILBOX_KHR ? "mailbox" : mode == VK_PRESENT_MODE_IMMEDIATE_KHR ? "immediate" : "vsync", v->ctx->core->no_exclusive ? "never exclusive" : "exclusive if the driver wants");
}

/* (Re)creates the swapchain for the surface's current size. Returns 1 when the window has no area. stuck: the card itself stands and waits for a picture of the one there is, so nothing is waited for: that one is put aside. */
static sg_result make_swapchain(sg_view* v, const char* stuck)
{
    sg_context* ctx = v->ctx;
    VkSurfaceCapabilitiesKHR caps;
    VkResult has = vkGetPhysicalDeviceSurfaceCapabilitiesKHR(ctx->physical, v->surface, &caps);
#ifdef _WIN32
    if (has == VK_ERROR_SURFACE_LOST_KHR && !v->offscreen) { v->surface_gone = true; return 1; }
#endif
    if (has != VK_SUCCESS) return sg_fail(SG_ERROR, "vkGetPhysicalDeviceSurfaceCapabilitiesKHR failed: %d", (int)has);
    VkExtent2D extent = caps.currentExtent;
    if (extent.width == UINT32_MAX) {
        extent.width = v->width; extent.height = v->height;
        if (extent.width < caps.minImageExtent.width) extent.width = caps.minImageExtent.width;
        if (extent.height < caps.minImageExtent.height) extent.height = caps.minImageExtent.height;
        if (extent.width > caps.maxImageExtent.width) extent.width = caps.maxImageExtent.width;
        if (extent.height > caps.maxImageExtent.height) extent.height = caps.maxImageExtent.height;
    }
    if (extent.width == 0 || extent.height == 0) return 1;

    if (!stuck) {
        sg_timeline_wait(ctx, sg_timeline_last_submitted(ctx));
        vkQueueWaitIdle(ctx->queue);
        bury(v, true);
    }

    if (!v->sc_format) {
        uint32_t n = 0;
        vkGetPhysicalDeviceSurfaceFormatsKHR(ctx->physical, v->surface, &n, NULL);
        VkSurfaceFormatKHR* f = calloc(n ? n : 1, sizeof *f);
        vkGetPhysicalDeviceSurfaceFormatsKHR(ctx->physical, v->surface, &n, f);
        /* UNORM, not sRGB: Shadertoy colours are display values written straight to an 8-bit canvas */
        VkFormat pick = VK_FORMAT_UNDEFINED;
        for (uint32_t i = 0; i < n && !pick; i++)
            if ((f[i].format == VK_FORMAT_B8G8R8A8_UNORM || f[i].format == VK_FORMAT_R8G8B8A8_UNORM) &&
                f[i].colorSpace == VK_COLOR_SPACE_SRGB_NONLINEAR_KHR) pick = f[i].format;
        if (!pick && n) pick = f[0].format;
        free(f);
        if (!pick) return sg_fail(SG_ERROR, "surface has no formats");
        v->sc_format = pick;
        VkFormatProperties fp;
        vkGetPhysicalDeviceFormatProperties(ctx->physical, pick, &fp);
        v->sc_blit = (fp.optimalTilingFeatures & VK_FORMAT_FEATURE_BLIT_DST_BIT) != 0;
        if (!v->sc_blit && pick != VK_FORMAT_R8G8B8A8_UNORM)
            sg_log(ctx, SG_LOG_WARN, "swapchain format %d can't be blitted to; colours may be swizzled", (int)pick);
    }

    uint32_t count = caps.minImageCount + 1;
    if (count < 3) count = 3;
    if (caps.maxImageCount && count > caps.maxImageCount) count = caps.maxImageCount;
    if (count > SG_MAX_SWAPCHAIN_IMAGES) count = SG_MAX_SWAPCHAIN_IMAGES;
    VkCompositeAlphaFlagBitsKHR alpha = VK_COMPOSITE_ALPHA_OPAQUE_BIT_KHR;
    if (!(caps.supportedCompositeAlpha & alpha)) {
        for (uint32_t b = 1; b <= VK_COMPOSITE_ALPHA_INHERIT_BIT_KHR; b <<= 1)
            if (caps.supportedCompositeAlpha & b) { alpha = (VkCompositeAlphaFlagBitsKHR)b; break; }
    }
    VkPresentModeKHR mode = VK_PRESENT_MODE_FIFO_KHR;
    if (v->no_vsync) {
        uint32_t pn = 0;
        vkGetPhysicalDeviceSurfacePresentModesKHR(ctx->physical, v->surface, &pn, NULL);
        VkPresentModeKHR pm[16];
        if (pn > 16) pn = 16;
        vkGetPhysicalDeviceSurfacePresentModesKHR(ctx->physical, v->surface, &pn, pm);
        bool mailbox = false, immediate = false;
        for (uint32_t i = 0; i < pn; i++) {
            if (pm[i] == VK_PRESENT_MODE_MAILBOX_KHR) mailbox = true;
            if (pm[i] == VK_PRESENT_MODE_IMMEDIATE_KHR) immediate = true;
        }
        mode = mailbox ? VK_PRESENT_MODE_MAILBOX_KHR : immediate ? VK_PRESENT_MODE_IMMEDIATE_KHR : VK_PRESENT_MODE_FIFO_KHR;
    }
    VkSwapchainKHR old = v->swapchain;
#ifdef _WIN32
    VkSurfaceFullScreenExclusiveInfoEXT never = { .sType = VK_STRUCTURE_TYPE_SURFACE_FULL_SCREEN_EXCLUSIVE_INFO_EXT, .fullScreenExclusive = VK_FULL_SCREEN_EXCLUSIVE_DISALLOWED_EXT };
    void* how = ctx->core->no_exclusive ? &never : NULL;
#else
    void* how = NULL;
#endif
    VkSwapchainCreateInfoKHR sci = {
        .sType = VK_STRUCTURE_TYPE_SWAPCHAIN_CREATE_INFO_KHR, .pNext = how, .surface = v->surface,
        .minImageCount = count, .imageFormat = v->sc_format, .imageColorSpace = VK_COLOR_SPACE_SRGB_NONLINEAR_KHR,
        .imageExtent = extent, .imageArrayLayers = 1,
        .imageUsage = VK_IMAGE_USAGE_TRANSFER_DST_BIT | VK_IMAGE_USAGE_COLOR_ATTACHMENT_BIT,
        .imageSharingMode = VK_SHARING_MODE_EXCLUSIVE,
        .preTransform = (caps.supportedTransforms & VK_SURFACE_TRANSFORM_IDENTITY_BIT_KHR) ? VK_SURFACE_TRANSFORM_IDENTITY_BIT_KHR : caps.currentTransform,
        .compositeAlpha = alpha, .presentMode = mode, .clipped = VK_TRUE, .oldSwapchain = old,
    };
    VkSwapchainKHR sc;
    VkResult r = vkCreateSwapchainKHR(ctx->device, &sci, NULL, &sc);
    if (stuck && old) {
        v->old[v->old_count].chain = old;
        memcpy(v->old[v->old_count].sems, v->present_sems, sizeof v->present_sems);
        v->old[v->old_count++].value = sg_timeline_last_submitted(ctx) + 8;
        memset(v->present_sems, 0, sizeof v->present_sems);
        v->sc_count = 0;
    } else {
        destroy_swapchain_objects(v, true);
        if (old) vkDestroySwapchainKHR(ctx->device, old, NULL);
    }
    v->swapchain = VK_NULL_HANDLE;
    if (r != VK_SUCCESS) return sg_fail(SG_ERROR, "vkCreateSwapchainKHR failed: %d", (int)r);
    v->swapchain = sc;
    v->sc_extent = extent;
    uint32_t n = 0;
    vkGetSwapchainImagesKHR(ctx->device, sc, &n, NULL);
    if (n > SG_MAX_SWAPCHAIN_IMAGES) n = SG_MAX_SWAPCHAIN_IMAGES;
    vkGetSwapchainImagesKHR(ctx->device, sc, &n, v->sc_images);
    v->sc_count = n;
    for (uint32_t i = 0; i < n; i++) {
        VkSemaphoreCreateInfo si = { .sType = VK_STRUCTURE_TYPE_SEMAPHORE_CREATE_INFO };
        SG_VK(vkCreateSemaphore(ctx->device, &si, NULL, &v->present_sems[i]));
    }
    v->needs_recreate = false;
    say_shown(v, (uint32_t)mode, n, stuck);
    return SG_OK;
}
static sg_result recreate_swapchain(sg_view* v) { return make_swapchain(v, NULL); }

#ifdef _WIN32
/* the window is still there, its surface isn't: a new one. (Before, the game ended with an error.) The card itself is well, or the wait fails and says so */
static sg_result new_surface(sg_view* v)
{
    sg_context* ctx = v->ctx;
    if (++v->surfaces > 300) return sg_fail(SG_ERROR, "the window's surface was lost and can't be made again");
    if (v->surfaces == 1) sg_stall_say("new surface, the window's was lost");
    sg_result r = sg_timeline_wait(ctx, sg_timeline_last_submitted(ctx));
    if (r) return r;
    vkQueueWaitIdle(ctx->queue);
    bury(v, true);
    destroy_swapchain_objects(v, false);
    if (v->surface) vkDestroySurfaceKHR(ctx->instance, v->surface, NULL);
    v->surface = VK_NULL_HANDLE;
    VkWin32SurfaceCreateInfoKHR sci = { .sType = VK_STRUCTURE_TYPE_WIN32_SURFACE_CREATE_INFO_KHR, .hinstance = GetModuleHandleW(NULL), .hwnd = v->hwnd };
    VkResult made = vkCreateWin32SurfaceKHR(ctx->instance, &sci, NULL, &v->surface);
    if (made != VK_SUCCESS) { v->surface = VK_NULL_HANDLE; return sg_fail(SG_ERROR, "vkCreateWin32SurfaceKHR failed: %d", (int)made); }
    VkBool32 supported = VK_FALSE;
    vkGetPhysicalDeviceSurfaceSupportKHR(ctx->physical, ctx->queue_family, v->surface, &supported);
    if (!supported) return sg_fail(SG_ERROR, "the queue can't present to this window any more");
    v->sc_format = VK_FORMAT_UNDEFINED;
    v->surface_gone = false;
    v->needs_recreate = true;
    return SG_OK;
}
#endif

/* ---- the picture stands: the driver waits for a picture of the window that Windows doesn't give back (stall.c tells what happened) */
#define SG_NEXT_PICTURE 1000000000ull      /* so long at a time (nanoseconds) */

bool sg_view_stands(sg_context* ctx, uint64_t done)
{
    const sg_view* v = ctx->core->shown;
    if (!v) return false;
    for (int i = 0; i < SG_FRAMES_IN_FLIGHT; i++) if (v->frames[i].done == done + 1) return true;
    return false;
}

void sg_view_stuck(sg_context* ctx, int seconds, int* step, bool card)
{
#ifdef _WIN32
    sg_view* v = ctx->core->shown;
    if (!v || !v->hwnd || *step >= 2) return;
    if (!sg_stall_faked()) {
        /* (behind another program, minimised or with the screen locked it may take as long as it likes) */
        HWND h = GetForegroundWindow();
        DWORD who = 0;
        if (h) GetWindowThreadProcessId(h, &who);
        if (!h || who != GetCurrentProcessId() || IsIconic(v->hwnd)) return;
    }
    if (card) {
        /* the card may just have much to do. Only if it stands before a picture's work, and longer than Windows lets any work run (two seconds), it is this */
        uint64_t done = 0;
        if (seconds < 3 || vkGetSemaphoreCounterValue(ctx->device, ctx->core->timeline, &done) != VK_SUCCESS || !sg_view_stands(ctx, done)) return;
    }
    const int from = card ? 2 : 0;
    const bool may = !v->recording && !v->acquired && v->swapchain;      /* (a picture that is being drawn already has its place in the old ones) */
    if (*step == 0 && seconds >= from + 1) {
        *step = 1;
        sg_stall_say("new pictures, after %d s without one%s", seconds, may ? "" : " (not possible, one is being drawn)");
        if (may && v->old_count < SG_MAX_OLD && make_swapchain(v, "for none came") != SG_OK) v->needs_recreate = true;
    } else if (*step == 1 && seconds >= from + 3) {
        *step = 2;
        sg_stall_say("a window, after %d s without a picture", seconds);
        sg_stall_go_window();
        if (may && v->swapchain && v->old_count < SG_MAX_OLD && make_swapchain(v, "for the window") != SG_OK) v->needs_recreate = true;
    }
#else
    (void)ctx; (void)seconds; (void)step; (void)card;
#endif
}

/* tests: SGPU_STUCK_AT=N, SGPU_STUCK_FOR=S: from the Nth picture on none comes for S seconds */
static bool none_comes(void)
{
#ifdef _WIN32
    static long long at = -2, nth;
    static double until;
    if (at == -2) { const char* e = getenv("SGPU_STUCK_AT"); at = e ? atoll(e) : -1; }
    if (at < 0) return false;
    if (until > 0) { if (sg_time_seconds() < until) { Sleep(1000); return true; } return false; }
    if (++nth < at) return false;
    const char* e = getenv("SGPU_STUCK_FOR");
    until = sg_time_seconds() + (e ? atof(e) : 5.0);
    Sleep(1000);
    return true;
#else
    return false;
#endif
}

/* the next picture of the window: as vkAcquireNextImageKHR without an end, but with a way out. VK_ERROR_OUT_OF_DATE_KHR: also when the window has none any more */
static VkResult next_picture(sg_view* v, VkSemaphore sem)
{
    sg_context* ctx = v->ctx;
    if (!sg_stall_may()) return vkAcquireNextImageKHR(ctx->device, v->swapchain, UINT64_MAX, sem, VK_NULL_HANDLE, &v->image_index);
    const char* was = sg_stall_in("waiting for a free picture of the window (the driver and Windows)", SG_STALL_WINDOW);
    VkResult r;
    int step = 0;
    sg_stall_hold(true);
    for (int seconds = 1;; seconds++) {
        r = none_comes() ? VK_TIMEOUT : vkAcquireNextImageKHR(ctx->device, v->swapchain, SG_NEXT_PICTURE, sem, VK_NULL_HANDLE, &v->image_index);
        if (r != VK_TIMEOUT && r != VK_NOT_READY) break;
        sg_view_stuck(ctx, seconds, &step, false);
        if (!v->swapchain) { r = VK_ERROR_OUT_OF_DATE_KHR; break; }
    }
    sg_stall_hold(false);
    sg_stall_out(was);
    if (step) sg_stall_say("it helped, a picture came again");
    return r;
}

SG_API sg_result sg_view_create_hwnd(sg_context* ctx, void* hwnd, uint32_t width, uint32_t height, sg_view** out)
{
    if (!ctx || !hwnd || !out) return sg_fail(SG_ERROR_INVALID_ARG, "sg_view_create_hwnd: bad arguments");
    *out = NULL;
#ifdef __APPLE__
    if (!ctx->core->has_swapchain || !vkCreateMetalSurfaceEXT)
#elif defined(__ANDROID__)
    if (!ctx->core->has_swapchain || !vkCreateAndroidSurfaceKHR)
#else
    if (!ctx->core->has_swapchain || !vkCreateWin32SurfaceKHR)
#endif
        return sg_fail(SG_ERROR, "this context has no swapchain support (created headless?)");
    sg_view* v = calloc(1, sizeof *v);
    v->ctx = ctx;
    v->hwnd = hwnd;
    v->width = width ? width : 1;
    v->height = height ? height : 1;
#ifdef __APPLE__
    /* macOS: the "window" is the CAMetalLayer the frames go to (see sgpu.h) */
    VkMetalSurfaceCreateInfoEXT sci = { .sType = VK_STRUCTURE_TYPE_METAL_SURFACE_CREATE_INFO_EXT, .pLayer = hwnd };
    VkResult r = vkCreateMetalSurfaceEXT(ctx->instance, &sci, NULL, &v->surface);
    if (r != VK_SUCCESS) { free(v); return sg_fail(SG_ERROR, "vkCreateMetalSurfaceEXT failed: %d", (int)r); }
#elif defined(__ANDROID__)
    /* Android: the "window" is the ANativeWindow* of the activity's surface (see sgpu.h). It goes away when the app
       leaves the screen: the host destroys the view then and creates a new one on the next window. */
    VkAndroidSurfaceCreateInfoKHR sci = { .sType = VK_STRUCTURE_TYPE_ANDROID_SURFACE_CREATE_INFO_KHR, .window = hwnd };
    VkResult r = vkCreateAndroidSurfaceKHR(ctx->instance, &sci, NULL, &v->surface);
    if (r != VK_SUCCESS) { free(v); return sg_fail(SG_ERROR, "vkCreateAndroidSurfaceKHR failed: %d", (int)r); }
#else
    VkWin32SurfaceCreateInfoKHR sci = {
        .sType = VK_STRUCTURE_TYPE_WIN32_SURFACE_CREATE_INFO_KHR, .hinstance = GetModuleHandleW(NULL), .hwnd = hwnd,
    };
    VkResult r = vkCreateWin32SurfaceKHR(ctx->instance, &sci, NULL, &v->surface);
    if (r != VK_SUCCESS) { free(v); return sg_fail(SG_ERROR, "vkCreateWin32SurfaceKHR failed: %d", (int)r); }
#endif
    VkBool32 supported = VK_FALSE;
    vkGetPhysicalDeviceSurfaceSupportKHR(ctx->physical, ctx->queue_family, v->surface, &supported);
    if (!supported) { sg_view_destroy(v); return sg_fail(SG_ERROR, "the queue can't present to this window"); }
    sg_result res = create_frames(v);
    if (res == SG_OK) {
        res = recreate_swapchain(v);
        if (res == 1) { v->needs_recreate = true; res = SG_OK; }
    }
    if (res == SG_OK) res = ensure_color(v, v->swapchain ? v->sc_extent.width : v->width, v->swapchain ? v->sc_extent.height : v->height);
    if (res != SG_OK) {
        char msg[1024];
        snprintf(msg, sizeof msg, "%s", sg_last_error());
        sg_view_destroy(v);
        return sg_fail(res, "%s", msg);
    }
    ctx->core->shown = v;
    *out = v;
    return SG_OK;
}

SG_API sg_result sg_view_create_offscreen(sg_context* ctx, uint32_t width, uint32_t height, sg_view** out)
{
    if (!ctx || !out || !width || !height || width > 16384 || height > 16384)
        return sg_fail(SG_ERROR_INVALID_ARG, "sg_view_create_offscreen: bad arguments");
    *out = NULL;
    sg_view* v = calloc(1, sizeof *v);
    v->ctx = ctx;
    v->offscreen = true;
    v->width = width;
    v->height = height;
    sg_result r = create_frames(v);
    if (r == SG_OK) r = ensure_color(v, width, height);
    if (r != SG_OK) {
        char msg[1024];
        snprintf(msg, sizeof msg, "%s", sg_last_error());
        sg_view_destroy(v);
        return sg_fail(r, "%s", msg);
    }
    *out = v;
    return SG_OK;
}

SG_API sg_result sg_view_resize(sg_view* v, uint32_t width, uint32_t height)
{
    if (!v) return sg_fail(SG_ERROR_INVALID_ARG, "sg_view_resize: view is NULL");
    if (width == v->width && height == v->height) return SG_OK;
    v->width = width;
    v->height = height;
    if (v->offscreen) {
        if (!width || !height) return sg_fail(SG_ERROR_INVALID_ARG, "offscreen views can't be empty");
        return ensure_color(v, width, height);
    }
    v->needs_recreate = true;
    return SG_OK;
}

SG_API sg_result sg_view_set_vsync(sg_view* v, int32_t vsync)
{
    if (!v) return sg_fail(SG_ERROR_INVALID_ARG, "sg_view_set_vsync: view is NULL");
    bool no = vsync == 0;
    if (no != v->no_vsync && !v->offscreen) v->needs_recreate = true;
    v->no_vsync = no;
    return SG_OK;
}

SG_API void sg_view_destroy(sg_view* v)
{
    if (!v) return;
    sg_recorder_view_destroy(v);   /* finalizes a running recording */
    sg_context* ctx = v->ctx;
    sg_timeline_wait(ctx, sg_timeline_last_submitted(ctx));
    vkQueueWaitIdle(ctx->queue);
    if (ctx->core->shown == v) ctx->core->shown = NULL;
    bury(v, true);
    for (int i = 0; i < SG_FRAMES_IN_FLIGHT; i++) {
        sg_buffer_destroy(ctx, &v->ov_buf[i]);
        if (v->frames[i].cmd) sg_cmd_sets_free(ctx, v->frames[i].cmd);
        if (v->frames[i].pool) vkDestroyCommandPool(ctx->device, v->frames[i].pool, NULL);
        if (v->frames[i].acquire) vkDestroySemaphore(ctx->device, v->frames[i].acquire, NULL);
    }
    destroy_swapchain_objects(v, false);
    if (v->surface) vkDestroySurfaceKHR(ctx->instance, v->surface, NULL);
    sg_image_destroy(ctx, &v->color);
    release_iosurface(v);
    free(v->ov_pix);
    free(v);
}

SG_API sg_result sg_view_create_shared(sg_context* ctx, uint32_t width, uint32_t height, sg_view** out)
{
    if (!ctx || !out || !width || !height || width > 16384 || height > 16384)
        return sg_fail(SG_ERROR_INVALID_ARG, "sg_view_create_shared: bad arguments");
    *out = NULL;
#ifdef __APPLE__
    if (!ctx->core->has_metal_objects) return sg_fail(SG_ERROR, "sg_view_create_shared: the device has no VK_EXT_metal_objects");
    sg_view* v = calloc(1, sizeof *v);
    if (!v) return sg_fail(SG_ERROR, "out of memory");
    v->ctx = ctx;
    v->offscreen = true;
    v->shared = true;
    v->width = width;
    v->height = height;
    sg_result r = create_frames(v);
    if (r == SG_OK) r = ensure_color(v, width, height);
    if (r != SG_OK) {
        char msg[1024];
        snprintf(msg, sizeof msg, "%s", sg_last_error());
        sg_view_destroy(v);
        return sg_fail(r, "%s", msg);
    }
    *out = v;
    return SG_OK;
#else
    (void)ctx;
    return sg_fail(SG_ERROR, "sg_view_create_shared: only on macOS so far (IOSurface); Windows (a DXGI handle) is not built");
#endif
}

SG_API void* sg_view_shared_handle(sg_view* v) { return v ? v->iosurface : NULL; }

SG_API int32_t sg_view_frame_done(sg_view* v)
{
    if (!v) return 0;
    return !v->last_value || sg_timeline_reached(v->ctx, v->last_value) ? 1 : 0;
}

void sg_view_size(sg_view* v, uint32_t* w, uint32_t* h)
{
    *w = v->color.width;
    *h = v->color.height;
}

sg_image* sg_view_color(sg_view* v) { return &v->color; }
sg_context* sg_view_context(sg_view* v) { return v->ctx; }
bool sg_view_offscreen(sg_view* v) { return v->offscreen; }
struct sg_recorder** sg_view_recorder(sg_view* v) { return &v->rec; }

sg_result sg_view_begin(sg_view* v, VkCommandBuffer* out_cmd)
{
    sg_context* ctx = v->ctx;
    *out_cmd = VK_NULL_HANDLE;
    if (v->recording) return sg_fail(SG_ERROR, "sg_view_begin: a frame is already being recorded");
    if (v->surface_lost) return 1;   /* the app is in the background: nothing to draw into */
    sg_view_pace(v);
    view_frame* f = &v->frames[v->slot];
    /* indirect draws read on the CPU (indirect_emu.c: the iOS simulator) take their arguments from what the GPU wrote
       last: everything submitted must have finished, or a frame still running hands over half-written lists */
    sg_result r = sg_timeline_wait(ctx, ctx->core->emulate_indirect ? sg_timeline_last_submitted(ctx) : f->done);
    if (r) return r;

    v->acquired = false;
#ifdef _WIN32
    {
        /* tests: SGPU_LOSE_AT=N: from the Nth picture on the card is lost */
        static long long at = -2, nth;
        if (at == -2) { const char* e = getenv("SGPU_LOSE_AT"); at = e ? atoll(e) : -1; }
        if (at >= 0 && ++nth >= at) { sg_crumbs_lose(); return sg_fail(SG_ERROR, "the graphics card is lost on purpose (SGPU_LOSE_AT)"); }
    }
    if (v->surface_gone && !v->offscreen) { r = new_surface(v); if (r) return r; }
#endif
    if (!v->offscreen) {
        if (!v->needs_recreate && v->swapchain) {
            VkSurfaceCapabilitiesKHR caps;
            if (vkGetPhysicalDeviceSurfaceCapabilitiesKHR(ctx->physical, v->surface, &caps) == VK_SUCCESS &&
                caps.currentExtent.width != UINT32_MAX &&
                (caps.currentExtent.width != v->sc_extent.width || caps.currentExtent.height != v->sc_extent.height))
                v->needs_recreate = true;
        }
        if (v->needs_recreate || !v->swapchain) {
            r = recreate_swapchain(v);
            if (r == 1) return 1;
            if (r) return r;
        }
        for (int attempt = 0; attempt < 2; attempt++) {
            double t0 = sg_time_seconds();
            VkResult ar = next_picture(v, f->acquire);
            sg_wait_add(sg_time_seconds() - t0);
            if (ar == VK_SUCCESS || ar == VK_SUBOPTIMAL_KHR) {
                if (ar == VK_SUBOPTIMAL_KHR && !SG_SUBOPTIMAL_IS_FINE) v->needs_recreate = true;
                v->acquired = true;
                v->surfaces = 0;
                if (v->old_count) bury(v, false);
                break;
            }
            if (ar == VK_ERROR_OUT_OF_DATE_KHR) {
                r = recreate_swapchain(v);
                if (r == 1) return 1;
                if (r) return r;
                continue;
            }
#ifdef _WIN32
            if (ar == VK_ERROR_SURFACE_LOST_KHR) { v->surface_gone = true; return 1; }      /* (no picture this time, the next one has a new surface) */
#endif
            return sg_fail(SG_ERROR, "vkAcquireNextImageKHR failed: %d", (int)ar);
        }
        if (!v->acquired) return 1;
        r = ensure_color(v, v->sc_extent.width, v->sc_extent.height);
        if (r) return r;
    }

    SG_VK(vkResetCommandPool(ctx->device, f->pool, 0));
    VkCommandBufferBeginInfo bi = { .sType = VK_STRUCTURE_TYPE_COMMAND_BUFFER_BEGIN_INFO, .flags = VK_COMMAND_BUFFER_USAGE_ONE_TIME_SUBMIT_BIT };
    SG_VK(vkBeginCommandBuffer(f->cmd, &bi));
    sg_cmd_sets_begin(ctx, f->cmd);
    v->recording = true;
    *out_cmd = f->cmd;
    return SG_OK;
}

sg_result sg_view_end(sg_view* v, uint64_t* out_value)
{
    sg_context* ctx = v->ctx;
    if (out_value) *out_value = 0;
    if (!v->recording) return sg_fail(SG_ERROR, "sg_view_end without sg_view_begin");
    view_frame* f = &v->frames[v->slot];
    VkCommandBuffer cmd = f->cmd;
    v->recording = false;

    overlay_record(v, cmd);                    /* the host's own UI (sg_view_set_overlay): part of the frame, so recorded too */
    if (v->rec) sg_recorder_capture(v, cmd);   /* the finished frame → NV12 readback, before the recorder's badge */
    sg_cmd_image_barrier(cmd, &v->color, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL);
    if (v->acquired) {
        VkImage img = v->sc_images[v->image_index];
        VkImageMemoryBarrier2 b = {
            .sType = VK_STRUCTURE_TYPE_IMAGE_MEMORY_BARRIER_2,
            .srcStageMask = VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT, .srcAccessMask = 0,
            .dstStageMask = VK_PIPELINE_STAGE_2_ALL_TRANSFER_BIT, .dstAccessMask = VK_ACCESS_2_TRANSFER_WRITE_BIT,
            .oldLayout = VK_IMAGE_LAYOUT_UNDEFINED, .newLayout = VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL,
            .srcQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED, .dstQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED,
            .image = img, .subresourceRange = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 1, 0, 1 },
        };
        VkDependencyInfo di = { .sType = VK_STRUCTURE_TYPE_DEPENDENCY_INFO, .imageMemoryBarrierCount = 1, .pImageMemoryBarriers = &b };
        vkCmdPipelineBarrier2(cmd, &di);
        if (v->sc_blit) {
            VkImageBlit region = {
                .srcSubresource = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 0, 1 },
                .srcOffsets = { { 0, 0, 0 }, { (int32_t)v->color.width, (int32_t)v->color.height, 1 } },
                .dstSubresource = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 0, 1 },
                .dstOffsets = { { 0, 0, 0 }, { (int32_t)v->sc_extent.width, (int32_t)v->sc_extent.height, 1 } },
            };
            vkCmdBlitImage(cmd, v->color.image, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL, img, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL,
                           1, &region, VK_FILTER_NEAREST);
        } else {
            VkImageCopy region = {
                .srcSubresource = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 0, 1 },
                .dstSubresource = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 0, 1 },
                .extent = { v->color.width < v->sc_extent.width ? v->color.width : v->sc_extent.width,
                            v->color.height < v->sc_extent.height ? v->color.height : v->sc_extent.height, 1 },
            };
            vkCmdCopyImage(cmd, v->color.image, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL, img, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, 1, &region);
        }
        /* the REC badge / "Saved" toast: on the swapchain image only, so never in the recording */
        if (v->rec) sg_recorder_overlay(v, cmd, img, v->sc_format, v->sc_extent, v->slot);
        b.srcStageMask = VK_PIPELINE_STAGE_2_ALL_TRANSFER_BIT;
        b.srcAccessMask = VK_ACCESS_2_TRANSFER_WRITE_BIT;
        b.dstStageMask = VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT;
        b.dstAccessMask = 0;
        b.oldLayout = VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL;
        b.newLayout = VK_IMAGE_LAYOUT_PRESENT_SRC_KHR;
        vkCmdPipelineBarrier2(cmd, &di);
    }
    SG_VK(vkEndCommandBuffer(cmd));
    uint64_t value = 0;
    sg_result r = sg_submit(ctx, cmd, v->acquired ? f->acquire : VK_NULL_HANDLE, VK_PIPELINE_STAGE_2_ALL_COMMANDS_BIT,
                            v->acquired ? v->present_sems[v->image_index] : VK_NULL_HANDLE, &value);
    if (v->rec) sg_recorder_submitted(v, r == SG_OK ? value : 0);
    if (r) return r;
    f->done = value;
    v->last_value = value;
    v->has_frame = true;
    v->slot = (v->slot + 1) % SG_FRAMES_IN_FLIGHT;
    if (out_value) *out_value = value;
    if (v->acquired) {
        VkPresentInfoKHR pi = {
            .sType = VK_STRUCTURE_TYPE_PRESENT_INFO_KHR, .waitSemaphoreCount = 1, .pWaitSemaphores = &v->present_sems[v->image_index],
            .swapchainCount = 1, .pSwapchains = &v->swapchain, .pImageIndices = &v->image_index,
        };
        double t0 = sg_time_seconds();
        VkResult pr = vkQueuePresentKHR(ctx->queue, &pi);
        sg_wait_add(sg_time_seconds() - t0);
        v->acquired = false;
        if (pr == VK_ERROR_OUT_OF_DATE_KHR || (pr == VK_SUBOPTIMAL_KHR && !SG_SUBOPTIMAL_IS_FINE)) v->needs_recreate = true;
#ifdef _WIN32
        else if (pr == VK_ERROR_SURFACE_LOST_KHR) v->surface_gone = true;
#endif
        else if (pr != VK_SUCCESS && pr != VK_SUBOPTIMAL_KHR) return sg_fail(SG_ERROR, "vkQueuePresentKHR failed: %d", (int)pr);
    }
    return SG_OK;
}

/* ------------------------------------------------------------------ readback */

static sg_result read_color(sg_view* v, uint8_t* pixels)
{
    sg_context* ctx = v->ctx;
    if (v->recording) return sg_fail(SG_ERROR, "can't read a view while a frame is being recorded");
    sg_result r = sg_timeline_wait(ctx, v->last_value);
    if (r) return r;
    VkDeviceSize bytes = (VkDeviceSize)v->color.width * v->color.height * 4;
    sg_buffer rb;
    r = sg_buffer_create(ctx, bytes, 0, SG_MEM_READBACK, &rb);
    if (r) return r;
    VkCommandBuffer cmd;
    r = sg_immediate_begin(ctx, &cmd);
    if (r == SG_OK) {
        if (!v->has_frame) {
            /* nothing rendered yet: black */
            sg_cmd_image_barrier(cmd, &v->color, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL);
            VkClearColorValue black = { .float32 = { 0, 0, 0, 1 } };
            VkImageSubresourceRange range = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 1, 0, 1 };
            vkCmdClearColorImage(cmd, v->color.image, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, &black, 1, &range);
            v->has_frame = true;
        }
        sg_cmd_image_barrier(cmd, &v->color, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL);
        VkBufferImageCopy c = {
            .imageSubresource = { VK_IMAGE_ASPECT_COLOR_BIT, 0, 0, 1 },
            .imageExtent = { v->color.width, v->color.height, 1 },
        };
        vkCmdCopyImageToBuffer(cmd, v->color.image, VK_IMAGE_LAYOUT_TRANSFER_SRC_OPTIMAL, rb.buffer, 1, &c);
        sg_cmd_barrier(cmd);
        r = sg_immediate_end(ctx, cmd);
    }
    if (r == SG_OK) memcpy(pixels, rb.mapped, bytes);
    sg_buffer_destroy(ctx, &rb);
    return r;
}

SG_API sg_result sg_view_read_pixels(sg_view* v, void* pixels, size_t bytes)
{
    if (!v || !pixels) return sg_fail(SG_ERROR_INVALID_ARG, "sg_view_read_pixels: bad arguments");
    size_t need = (size_t)v->color.width * v->color.height * 4;
    if (bytes < need) return sg_fail(SG_ERROR_INVALID_ARG, "sg_view_read_pixels: %zu bytes needed", need);
    return read_color(v, pixels);
}

static void png_write(void* user, void* data, int size) { sg_str_appendn(user, data, (size_t)size); }

SG_API sg_result sg_view_screenshot(sg_view* v, const char* png_path)
{
    if (!v || !png_path) return sg_fail(SG_ERROR_INVALID_ARG, "sg_view_screenshot: bad arguments");
    size_t need = (size_t)v->color.width * v->color.height * 4;
    uint8_t* px = malloc(need);
    sg_result r = read_color(v, px);
    if (r == SG_OK) {
        for (size_t i = 3; i < need; i += 4) px[i] = 255;
        sg_str png = { 0 };
        if (!stbi_write_png_to_func(png_write, &png, (int)v->color.width, (int)v->color.height, 4, px, (int)v->color.width * 4))
            r = sg_fail(SG_ERROR_IO, "PNG encoding failed");
        else
            r = sg_write_file(png_path, png.data, png.len);
        sg_str_free(&png);
    }
    free(px);
    return r;
}

/* ------------------------------------------------------------------ mobile: display, frame pacing, surface loss */

SG_API sg_result sg_view_set_display(sg_view* v, const sg_display_desc* desc)
{
    if (!v) return sg_fail(SG_ERROR_INVALID_ARG, "sg_view_set_display: view is NULL");
    if (!desc) { memset(&v->display, 0, sizeof v->display); v->display_set = false; return SG_OK; }
    sg_display_desc* d = sg_abi_widen(desc, 1, sizeof *d, "sg_view_set_display");
    if (!d) return SG_ERROR_INVALID_ARG;
    v->display = *d;
    free(d);
    if (!(v->display.scale > 0)) v->display.scale = 1.0f;
    float* in[4] = { &v->display.safe_left, &v->display.safe_top, &v->display.safe_right, &v->display.safe_bottom };
    for (int i = 0; i < 4; i++) if (!(*in[i] >= 0)) *in[i] = 0;   /* also NaN */
    if (v->display.orientation > SG_ORIENTATION_LANDSCAPE_RIGHT) v->display.orientation = SG_ORIENTATION_UNKNOWN;
    v->display_set = true;
    if (v->display.width && v->display.height && (v->display.width != v->width || v->display.height != v->height))
        return sg_view_resize(v, v->display.width, v->display.height);
    return SG_OK;
}

int sg_view_get_display(const sg_view* v, sg_display_desc* out)
{
    sg_display_desc d = { .size = sizeof d, .scale = 1.0f };
    if (v && v->display_set) d = v->display;
    d.size = sizeof d;
    if (v) {
        d.width = v->color.width ? v->color.width : v->width;
        d.height = v->color.height ? v->color.height : v->height;
    }
    if (!(d.scale > 0)) d.scale = 1.0f;
    /* insets never cover more than the view (a rotation reported before the resize) */
    if (d.width && d.safe_left + d.safe_right > (float)d.width) d.safe_left = d.safe_right = 0;
    if (d.height && d.safe_top + d.safe_bottom > (float)d.height) d.safe_top = d.safe_bottom = 0;
    if (d.orientation == SG_ORIENTATION_UNKNOWN && d.width && d.height)
        d.orientation = d.height > d.width ? SG_ORIENTATION_PORTRAIT : SG_ORIENTATION_LANDSCAPE;
    if (out) *out = d;
    return v && v->display_set ? 1 : 0;
}

SG_API sg_result sg_view_set_frame_rate(sg_view* v, float hz)
{
    if (!v) return sg_fail(SG_ERROR_INVALID_ARG, "sg_view_set_frame_rate: view is NULL");
    if (!(hz >= 0) || hz > 1000) return sg_fail(SG_ERROR_INVALID_ARG, "sg_view_set_frame_rate: %g Hz", (double)hz);
    v->frame_rate = hz;
    v->next_due = 0;
    /* a capped rate presents on FIFO: frames wait for the display, never tear, and the GPU rests between them */
    if (hz > 0 && v->no_vsync && !v->offscreen) { v->no_vsync = false; v->needs_recreate = true; }
    return SG_OK;
}

/* Sleeps until the next frame is due (a capped rate). The schedule advances by whole intervals from the last due time,
   so a steady 30 on a 60 Hz display stays locked to every other vsync; after a stall (a frame that took several
   intervals, a resume) it starts again from now rather than racing to catch up. */
void sg_view_pace(sg_view* v)
{
    if (!v || !(v->frame_rate > 0)) return;
    const double interval = 1.0 / (double)v->frame_rate;
    double now = sg_time_seconds();
    if (v->next_due <= 0 || now - v->next_due > interval * 2.0) v->next_due = now;
    double wait = v->next_due - now;
    /* a millisecond early: the swapchain's FIFO wait lands the frame on its vsync */
    if (wait > 0.0015) { Sleep((DWORD)((wait - 0.001) * 1000.0)); sg_wait_add(sg_time_seconds() - now); }
    v->next_due += interval;
}

SG_API sg_result sg_view_surface_lost(sg_view* v)
{
    if (!v) return sg_fail(SG_ERROR_INVALID_ARG, "sg_view_surface_lost: view is NULL");
    if (v->offscreen || v->surface_lost) { v->surface_lost = true; return SG_OK; }
    sg_context* ctx = v->ctx;
    sg_timeline_wait(ctx, sg_timeline_last_submitted(ctx));
    vkQueueWaitIdle(ctx->queue);
    destroy_swapchain_objects(v, false);
    if (v->surface) vkDestroySurfaceKHR(ctx->instance, v->surface, NULL);
    v->surface = VK_NULL_HANDLE;
    v->hwnd = NULL;
    v->surface_lost = true;
    return SG_OK;
}

SG_API sg_result sg_view_surface_recreated(sg_view* v, void* native_window, uint32_t width, uint32_t height)
{
    if (!v) return sg_fail(SG_ERROR_INVALID_ARG, "sg_view_surface_recreated: view is NULL");
    if (v->offscreen) { v->surface_lost = false; return width && height ? sg_view_resize(v, width, height) : SG_OK; }
    if (!native_window) return sg_fail(SG_ERROR_INVALID_ARG, "sg_view_surface_recreated: no window");
    if (!v->surface_lost) sg_view_surface_lost(v);
    sg_context* ctx = v->ctx;
    VkResult r;
#ifdef __APPLE__
    VkMetalSurfaceCreateInfoEXT sci = { .sType = VK_STRUCTURE_TYPE_METAL_SURFACE_CREATE_INFO_EXT, .pLayer = native_window };
    r = vkCreateMetalSurfaceEXT(ctx->instance, &sci, NULL, &v->surface);
#elif defined(__ANDROID__)
    VkAndroidSurfaceCreateInfoKHR sci = { .sType = VK_STRUCTURE_TYPE_ANDROID_SURFACE_CREATE_INFO_KHR, .window = native_window };
    r = vkCreateAndroidSurfaceKHR(ctx->instance, &sci, NULL, &v->surface);
#else
    VkWin32SurfaceCreateInfoKHR sci = { .sType = VK_STRUCTURE_TYPE_WIN32_SURFACE_CREATE_INFO_KHR, .hinstance = GetModuleHandleW(NULL), .hwnd = native_window };
    r = vkCreateWin32SurfaceKHR(ctx->instance, &sci, NULL, &v->surface);
#endif
    if (r != VK_SUCCESS) { v->surface = VK_NULL_HANDLE; return sg_fail(SG_ERROR, "sg_view_surface_recreated: surface creation failed: %d", (int)r); }
    VkBool32 supported = VK_FALSE;
    vkGetPhysicalDeviceSurfaceSupportKHR(ctx->physical, ctx->queue_family, v->surface, &supported);
    if (!supported) return sg_fail(SG_ERROR, "sg_view_surface_recreated: the queue can't present to this window");
    v->hwnd = native_window;
    if (width && height) { v->width = width; v->height = height; }
    v->sc_format = VK_FORMAT_UNDEFINED;   /* a new surface may offer other formats */
    v->surface_lost = false;
    v->needs_recreate = true;
    v->next_due = 0;
    return SG_OK;
}
