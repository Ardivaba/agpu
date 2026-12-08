/*
 * web_module.c — web pages drawn into textures: the "web" module (src/web/README.md, web.h).
 *
 * Chromium Embedded Framework, windowless, through its C API. libcef.dll is loaded at run time from the "cef" folder
 * next to sgpu.dll (SGPU_CEF_DIR overrides), so sgpu.dll has no link-time dependency on it and runs without it. CEF is
 * started once per process, the first time a game asks for a "web:" texture, with its own UI thread
 * (multi_threaded_message_loop): its paints land in a locked CPU copy per page and begin_frame uploads what changed.
 * Nothing of CEF runs on the host's thread, so an editor's own window loop is never re-entered.
 *
 * The page is made on its first SG_EVENT_WEB (sgWebShow every half second from a component that draws it; the
 * editor's edit-mode game, which runs no gameplay, never makes one) and hidden after three seconds without events.
 *
 * A page's sound is the game's: with an audio handler Chromium doesn't play it but hands it over (48 kHz stereo), and
 * it is pushed as the live sound "web" (the first page of a game; "web2".. the next ones; audio.h sg_audio_live_push).
 * A component plays it like any sound: Sound.Loop( slot, "live:web", position, volume, pitch, range ) every frame,
 * with "live:web" in project.json's sgpu.events.sounds. Placed, hidden by what is between, answered by the room.
 */
#include "web/web.h"
#include "game/module.h"
#include "core/core.h"
#include "audio/audio.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>

#define SG_EVENT_WEB 40u
enum { WEB_SHOW = 0, WEB_POINTER = 1, WEB_WHEEL = 2, WEB_FOCUS = 3, WEB_NAV = 4, WEB_CHAR = 5 };
enum { WEB_HOME = 0, WEB_BACK = 1, WEB_FORWARD = 2, WEB_RELOAD = 3, WEB_STOP = 4, WEB_TYPED = 5 };
#define WEB_MAX 8

#if defined(_WIN32) && defined(SGPU_HAVE_CEF)

#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include "include/cef_api_hash.h"
#include "include/capi/cef_app_capi.h"
#include "include/capi/cef_browser_capi.h"
#include "include/capi/cef_client_capi.h"
#include "include/capi/cef_render_handler_capi.h"
#include "include/capi/cef_life_span_handler_capi.h"
#include "include/capi/cef_audio_handler_capi.h"

/* ------------------------------------------------------------------ CEF, once per process */

typedef const char* (*pfn_api_hash)(int, int);
typedef int  (*pfn_initialize)(const cef_main_args_t*, const cef_settings_t*, cef_app_t*, void*);
typedef int  (*pfn_create_browser)(const cef_window_info_t*, cef_client_t*, const cef_string_t*, const cef_browser_settings_t*,
                                   cef_dictionary_value_t*, cef_request_context_t*);
static struct {
    int                state;            /* 0 not tried, 1 running, -1 failed */
    char               error[256];
    pfn_create_browser create_browser;
    cef_app_t          app;
} cef;

/* our CEF objects live as long as what owns them: reference counts that do nothing */
static void CEF_CALLBACK ref_add(cef_base_ref_counted_t* s) { (void)s; }
static int  CEF_CALLBACK ref_release(cef_base_ref_counted_t* s) { (void)s; return 0; }
static int  CEF_CALLBACK ref_one(cef_base_ref_counted_t* s) { (void)s; return 1; }
static void base_init(cef_base_ref_counted_t* b, size_t size)
{
    b->size = size; b->add_ref = ref_add; b->release = ref_release; b->has_one_ref = ref_one; b->has_at_least_one_ref = ref_one;
}
#define CEF_RELEASE(p) do { if (p) (p)->base.release(&(p)->base); } while (0)

static cef_string_t cef_str(const wchar_t* w) { cef_string_t s = { (char16_t*)w, w ? wcslen(w) : 0, NULL }; return s; }
/* UTF-8 → a malloc'd UTF-16 string */
static wchar_t* widen(const char* s)
{
    int n = MultiByteToWideChar(CP_UTF8, 0, s, -1, NULL, 0);
    wchar_t* w = malloc((size_t)(n > 0 ? n : 1) * sizeof *w);
    if (w) { if (n > 0) MultiByteToWideChar(CP_UTF8, 0, s, -1, w, n); else w[0] = 0; }
    return w;
}

static void CEF_CALLBACK app_command_line(cef_app_t* self, const cef_string_t* process_type, cef_command_line_t* cmd)
{
    (void)self;
    if (process_type && process_type->length) return;
    /* Chromium's GPU process would share the GPU with the game for pictures that are read back anyway: software
       raster keeps it off the game's frame and avoids two Vulkan/D3D devices fighting over one adapter */
    /* (no mute-audio: Chromium starts handing a page's sound over only once it hears the page play) */
    static const wchar_t* sw[][2] = { { L"disable-gpu", NULL }, { L"disable-gpu-compositing", NULL },
                                       { L"disable-features", L"CalculateNativeWinOcclusion" },
                                       { L"autoplay-policy", L"no-user-gesture-required" } };   /* (a screen in a game: no click is asked before a sound) */
    for (size_t i = 0; i < sizeof sw / sizeof *sw; i++) {
        cef_string_t name = cef_str(sw[i][0]);
        if (sw[i][1]) { cef_string_t value = cef_str(sw[i][1]); cmd->append_switch_with_value(cmd, &name, &value); }
        else cmd->append_switch(cmd, &name);
    }
}

static void cef_start(void)
{
    if (cef.state) return;
    cef.state = -1;
    wchar_t dir[MAX_PATH] = { 0 }, path[MAX_PATH];
    DWORD n = GetEnvironmentVariableW(L"SGPU_CEF_DIR", dir, MAX_PATH);
    if (n == 0 || n >= MAX_PATH) {
        HMODULE self = NULL;
        GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT, (LPCWSTR)(void*)cef_start, &self);
        GetModuleFileNameW(self, dir, MAX_PATH);
        wchar_t* slash = wcsrchr(dir, L'\\');
        if (slash) slash[1] = 0;
        wcscat(dir, L"cef");
    }
    size_t dl = wcslen(dir);
    if (dl && (dir[dl - 1] == L'\\' || dir[dl - 1] == L'/')) dir[--dl] = 0;
    _snwprintf(path, MAX_PATH, L"%ls\\libcef.dll", dir);
    /* (its own folder first for what it loads: chrome_elf.dll and the rest stay apart from the game's DLLs; the folder
       also holds a vulkan-1.dll of its own that must never stand in for the system's loader) */
    HMODULE lib = LoadLibraryExW(path, NULL, LOAD_WITH_ALTERED_SEARCH_PATH);
    if (!lib) { snprintf(cef.error, sizeof cef.error, "no libcef.dll in %ls (node build.mjs copies it there after node tools/fetch-toolchain.mjs --cef; SGPU_CEF_DIR overrides)", dir); return; }
    pfn_api_hash api_hash = (pfn_api_hash)(void*)GetProcAddress(lib, "cef_api_hash");
    pfn_initialize initialize = (pfn_initialize)(void*)GetProcAddress(lib, "cef_initialize");
    cef.create_browser = (pfn_create_browser)(void*)GetProcAddress(lib, "cef_browser_host_create_browser");
    if (!api_hash || !initialize || !cef.create_browser) { snprintf(cef.error, sizeof cef.error, "%ls is not a CEF library", path); return; }
    const char* hash = api_hash(CEF_API_VERSION, 0);   /* (also sets the API version the library speaks to us) */
    if (!hash || strcmp(hash, CEF_API_HASH_PLATFORM) != 0) {
        snprintf(cef.error, sizeof cef.error, "libcef.dll is another CEF version (API hash %s, built against %s)", hash ? hash : "?", CEF_API_HASH_PLATFORM);
        return;
    }
    /* the cache (cookies, logins) per program: two programs can't share one, and a page in the editor and in a player
       may run at once */
    wchar_t cache[MAX_PATH] = { 0 }, exe[MAX_PATH] = { 0 }, helper[MAX_PATH], locales[MAX_PATH], log[MAX_PATH];
    GetModuleFileNameW(NULL, exe, MAX_PATH);
    wchar_t* base = wcsrchr(exe, L'\\'); base = base ? base + 1 : exe;
    wchar_t* dot = wcsrchr(base, L'.'); if (dot) *dot = 0;
    wchar_t local[MAX_PATH] = { 0 };
    if (!GetEnvironmentVariableW(L"LOCALAPPDATA", local, MAX_PATH)) GetTempPathW(MAX_PATH, local);
    _snwprintf(cache, MAX_PATH, L"%ls\\agpu\\web\\%ls", local, base);
    _snwprintf(helper, MAX_PATH, L"%ls\\sgpu-web-helper.exe", dir);
    _snwprintf(locales, MAX_PATH, L"%ls\\locales", dir);
    _snwprintf(log, MAX_PATH, L"%ls\\cef.log", cache);
    {
        /* make the cache folder, parents first */
        wchar_t part[MAX_PATH];
        for (size_t i = 3; cache[i - 1]; i++)
            if (cache[i] == L'\\' || cache[i] == 0) { wcsncpy(part, cache, i); part[i] = 0; CreateDirectoryW(part, NULL); }
    }
    cef_settings_t s;
    memset(&s, 0, sizeof s);
    s.size = sizeof s;
    s.no_sandbox = 1;
    s.multi_threaded_message_loop = 1;
    s.windowless_rendering_enabled = 1;
    s.persist_session_cookies = 1;
    s.browser_subprocess_path = cef_str(helper);
    s.root_cache_path = cef_str(cache);
    s.cache_path = cef_str(cache);
    s.resources_dir_path = cef_str(dir);
    s.locales_dir_path = cef_str(locales);
    s.log_file = cef_str(log);
    s.log_severity = LOGSEVERITY_WARNING;
    { wchar_t v[16] = { 0 }; if (GetEnvironmentVariableW(L"SGPU_CEF_LOG", v, 16) && v[0]) s.log_severity = v[0] == L'v' ? LOGSEVERITY_VERBOSE : LOGSEVERITY_INFO; }   /* SGPU_CEF_LOG=info|verbose */
    s.background_color = 0xFFFFFFFFu;
    memset(&cef.app, 0, sizeof cef.app);
    base_init(&cef.app.base, sizeof cef.app);
    cef.app.on_before_command_line_processing = app_command_line;
    cef_main_args_t args = { GetModuleHandleW(NULL) };
    if (!initialize(&args, &s, &cef.app, NULL)) { snprintf(cef.error, sizeof cef.error, "CEF didn't start (see %ls)", log); return; }
    cef.state = 1;
}

/* ------------------------------------------------------------------ a page */

typedef struct web_page {
    cef_client_t            client;          /* first: CEF hands these back as self */
    cef_render_handler_t    render;
    cef_life_span_handler_t life;
    cef_audio_handler_t     audio;
    struct web_state*       owner;
    char                    live[16];        /* the live sound its audio is pushed as ("web", "web2", ...) */
    int                     audio_channels, audio_rate;
    volatile int            audio_packets, audio_asked, audio_starts;   /* (for the log: the page's sound has reached the game) */
    int                     audio_told;
    char*                   spec;
    wchar_t*                url;
    uint32_t                slot, w, h;
    sg_image                image;
    sg_buffer               staging[SG_FRAMES_IN_FLIGHT];
    /* filled on CEF's UI thread */
    CRITICAL_SECTION        lock;
    uint8_t*                view;            /* w*h BGRA */
    uint8_t*                popup;           /* a <select>'s list: popup_w*popup_h BGRA at popup_x, popup_y */
    int                     popup_x, popup_y, popup_w, popup_h, popup_shown;
    int                     dirty, paints, paint_w, paint_h;
    cef_browser_t* volatile browser;
    /* the game's thread */
    int                     made, hidden, focused, over, painted, told;
    double                  last_event;
    uint32_t                buttons;
    int                     mx, my;
    double                  last_click; int click_x, click_y, clicks;
    wchar_t                 typed[256];      /* an address typed on the GPU, a character an event (WEB_CHAR), gone to by WEB_NAV 5 */
    int                     ntyped;
} web_page;

typedef struct web_state {
    sg_game*   game;
    sg_context* ctx;
    web_page*  page[WEB_MAX];
    uint32_t   count;
    uint32_t   frame;
    uint8_t    keys[256];   /* held while a page has the keyboard */
} web_state;

#define PAGE_OF(member, ptr) ((web_page*)((char*)(ptr) - offsetof(web_page, member)))

static void CEF_CALLBACK get_view_rect(cef_render_handler_t* self, cef_browser_t* browser, cef_rect_t* rect)
{
    web_page* p = PAGE_OF(render, self);
    rect->x = 0; rect->y = 0; rect->width = (int)p->w; rect->height = (int)p->h;
    CEF_RELEASE(browser);
}

static void CEF_CALLBACK on_popup_show(cef_render_handler_t* self, cef_browser_t* browser, int show)
{
    web_page* p = PAGE_OF(render, self);
    EnterCriticalSection(&p->lock);
    p->popup_shown = show;
    if (!show) { free(p->popup); p->popup = NULL; p->popup_w = p->popup_h = 0; }
    p->dirty = 1;
    LeaveCriticalSection(&p->lock);
    CEF_RELEASE(browser);
}

static void CEF_CALLBACK on_popup_size(cef_render_handler_t* self, cef_browser_t* browser, const cef_rect_t* rect)
{
    web_page* p = PAGE_OF(render, self);
    EnterCriticalSection(&p->lock);
    p->popup_x = rect->x; p->popup_y = rect->y;
    LeaveCriticalSection(&p->lock);
    CEF_RELEASE(browser);
}

static void CEF_CALLBACK on_paint(cef_render_handler_t* self, cef_browser_t* browser, cef_paint_element_type_t type,
                                  size_t ndirty, cef_rect_t const* dirty, const void* buffer, int width, int height)
{
    (void)ndirty; (void)dirty;
    web_page* p = PAGE_OF(render, self);
    EnterCriticalSection(&p->lock);
    if (type == PET_VIEW) { p->paints++; p->paint_w = width; p->paint_h = height; }
    if (type == PET_VIEW && width > 0 && height > 0) {
        /* (a frame of another size, while a resize is under way: what overlaps is kept) */
        if (width == (int)p->w && height == (int)p->h) memcpy(p->view, buffer, (size_t)width * height * 4);
        else {
            int cw = width < (int)p->w ? width : (int)p->w, ch = height < (int)p->h ? height : (int)p->h;
            for (int y = 0; y < ch; y++) memcpy(p->view + (size_t)y * p->w * 4, (const uint8_t*)buffer + (size_t)y * width * 4, (size_t)cw * 4);
        }
        p->dirty = 1;
    } else if (type == PET_POPUP && width > 0 && height > 0) {
        if (p->popup_w != width || p->popup_h != height) { free(p->popup); p->popup = malloc((size_t)width * height * 4); }
        if (p->popup) { memcpy(p->popup, buffer, (size_t)width * height * 4); p->popup_w = width; p->popup_h = height; }
        p->dirty = 1;
    }
    LeaveCriticalSection(&p->lock);
    CEF_RELEASE(browser);
}

static cef_render_handler_t* CEF_CALLBACK get_render_handler(cef_client_t* self) { return &((web_page*)self)->render; }
static cef_audio_handler_t* CEF_CALLBACK get_audio_handler(cef_client_t* self) { return &((web_page*)self)->audio; }

/* ---- the page's sound, handed over instead of played (CEF's audio thread) */
static int CEF_CALLBACK audio_parameters(cef_audio_handler_t* self, cef_browser_t* browser, cef_audio_parameters_t* params)
{
    PAGE_OF(audio, self)->audio_asked++;
    params->channel_layout = CEF_CHANNEL_LAYOUT_STEREO;
    params->sample_rate = 48000;
    params->frames_per_buffer = 480;
    CEF_RELEASE(browser);
    return 1;
}
static void CEF_CALLBACK audio_started(cef_audio_handler_t* self, cef_browser_t* browser, const cef_audio_parameters_t* params, int channels)
{
    web_page* p = PAGE_OF(audio, self);
    p->audio_starts++;
    p->audio_channels = channels;
    p->audio_rate = params ? params->sample_rate : 48000;
    CEF_RELEASE(browser);
}
static void CEF_CALLBACK audio_packet(cef_audio_handler_t* self, cef_browser_t* browser, const float** data, int frames, int64_t pts)
{
    (void)pts;
    web_page* p = PAGE_OF(audio, self);
    p->audio_packets++;
    float buf[2 * 1024];
    int ch = p->audio_channels;
    for (int at = 0; at < frames && ch > 0; at += 1024) {
        int n = frames - at < 1024 ? frames - at : 1024;
        for (int i = 0; i < n; i++) {
            float l = data[0][at + i], r = ch > 1 ? data[1][at + i] : l;
            buf[i * 2] = l; buf[i * 2 + 1] = r;
        }
        sg_audio_live_push(p->live, buf, (uint32_t)n, (uint32_t)(p->audio_rate > 0 ? p->audio_rate : 48000));
    }
    CEF_RELEASE(browser);
}
static void CEF_CALLBACK audio_stopped(cef_audio_handler_t* self, cef_browser_t* browser) { (void)self; CEF_RELEASE(browser); }
static void CEF_CALLBACK audio_error(cef_audio_handler_t* self, cef_browser_t* browser, const cef_string_t* message)
{
    (void)self; (void)message;
    CEF_RELEASE(browser);
}
static cef_life_span_handler_t* CEF_CALLBACK get_life_span_handler(cef_client_t* self) { return &((web_page*)self)->life; }

static void CEF_CALLBACK on_after_created(cef_life_span_handler_t* self, cef_browser_t* browser)
{
    PAGE_OF(life, self)->browser = browser;   /* (kept: its reference is released when the page goes) */
}

/* a link that opens a window opens in the page itself */
static int CEF_CALLBACK on_before_popup(cef_life_span_handler_t* self, cef_browser_t* browser, cef_frame_t* frame, int popup_id,
                                        const cef_string_t* target_url, const cef_string_t* target_frame_name,
                                        cef_window_open_disposition_t disposition, int user_gesture, const cef_popup_features_t* features,
                                        cef_window_info_t* window_info, cef_client_t** client, cef_browser_settings_t* settings,
                                        cef_dictionary_value_t** extra_info, int* no_javascript_access)
{
    (void)self; (void)popup_id; (void)target_frame_name; (void)disposition; (void)user_gesture; (void)features;
    (void)window_info; (void)client; (void)settings; (void)extra_info; (void)no_javascript_access;
    if (target_url && target_url->length) {
        cef_frame_t* main = browser->get_main_frame(browser);
        if (main) { main->load_url(main, target_url); CEF_RELEASE(main); }
    }
    CEF_RELEASE(frame);
    CEF_RELEASE(browser);
    return 1;
}

static cef_browser_host_t* page_host(web_page* p)
{
    cef_browser_t* b = p->browser;
    return b ? b->get_host(b) : NULL;
}

static void page_make(web_page* p)
{
    if (p->made) return;
    p->made = 1;
    cef_start();
    if (cef.state != 1) { sg_log(p->owner->ctx, SG_LOG_WARN, "web: %s: %s", p->spec, cef.error); return; }
    cef_window_info_t wi;
    memset(&wi, 0, sizeof wi);
    wi.size = sizeof wi;
    wi.windowless_rendering_enabled = 1;
    wi.runtime_style = CEF_RUNTIME_STYLE_ALLOY;   /* (as CefWindowInfo::SetAsWindowless; the audio handler is asked only by Alloy browsers) */
    cef_browser_settings_t bs;
    memset(&bs, 0, sizeof bs);
    bs.size = sizeof bs;
    bs.windowless_frame_rate = 60;
    bs.background_color = 0xFFFFFFFFu;
    cef_string_t url = cef_str(p->url);
    if (!cef.create_browser(&wi, &p->client, &url, &bs, NULL, NULL)) sg_log(p->owner->ctx, SG_LOG_WARN, "web: %s: the page couldn't be made", p->spec);
    else sg_log(p->owner->ctx, SG_LOG_INFO, "web: page %s (%ux%u) in slot %u", p->spec, p->w, p->h, p->slot);
}

static void page_free(web_state* st, web_page* p)
{
    cef_browser_host_t* h = page_host(p);
    if (h) { h->close_browser(h, 1); CEF_RELEASE(h); }
    /* (the page's handlers may still be called while it closes on CEF's thread: the struct is left behind, a few KB) */
    if (p->browser) CEF_RELEASE(p->browser);
    for (int i = 0; i < SG_FRAMES_IN_FLIGHT; i++) sg_buffer_destroy(st->ctx, &p->staging[i]);
    sg_image_destroy(st->ctx, &p->image);
    if (!p->browser && !p->made) {
        DeleteCriticalSection(&p->lock);
        free(p->view); free(p->popup); free(p->spec); free(p->url); free(p);
    }
}

/* ------------------------------------------------------------------ the module */

static double now_seconds(void)
{
    static LARGE_INTEGER f;
    LARGE_INTEGER c;
    if (!f.QuadPart) QueryPerformanceFrequency(&f);
    QueryPerformanceCounter(&c);
    return (double)c.QuadPart / (double)f.QuadPart;
}

static sg_result web_create(sg_game* game, const cJSON* project, void** state)
{
    (void)project;
    web_state* st = calloc(1, sizeof *st);
    if (!st) return SG_ERROR;
    st->game = game;
    st->ctx = sg_game_context(game);
    *state = st;
    return SG_OK;
}

static void web_destroy(sg_game* game, void* state)
{
    (void)game;
    web_state* st = state;
    vkDeviceWaitIdle(st->ctx->device);
    for (uint32_t i = 0; i < st->count; i++) page_free(st, st->page[i]);
    free(st);
}

static void web_begin_frame(sg_game* game, void* state, VkCommandBuffer cmd)
{
    (void)game;
    web_state* st = state;
    uint32_t f = st->frame++ % SG_FRAMES_IN_FLIGHT;
    double t = now_seconds();
    for (uint32_t i = 0; i < st->count; i++) {
        web_page* p = st->page[i];
        if (!p->browser) continue;
        if (!p->told) { p->told = 1; sg_log(st->ctx, SG_LOG_INFO, "web: %s: the browser is made", p->spec); }
        if (!p->audio_told && p->audio_packets) {
            p->audio_told = 1;
            sg_log(st->ctx, SG_LOG_INFO, "web: %s: its sound is the game's now (live:%s, %d Hz, %d channels)", p->spec, p->live, p->audio_rate, p->audio_channels);
        }
        /* nobody has drawn it for three seconds: Chromium stops painting it */
        int hide = t - p->last_event > 3.0;
        if (hide != p->hidden) {
            cef_browser_host_t* h = page_host(p);
            if (h) { h->was_hidden(h, hide); CEF_RELEASE(h); }
            p->hidden = hide;
        }
        EnterCriticalSection(&p->lock);
        int dirty = p->dirty;
        if (dirty) {
            uint8_t* dst = p->staging[f].mapped;
            size_t row = (size_t)p->w * 4;
            memcpy(dst, p->view, row * p->h);
            if (p->popup_shown && p->popup)
                for (int y = 0; y < p->popup_h; y++) {
                    int ty = p->popup_y + y;
                    if (ty < 0 || ty >= (int)p->h) continue;
                    int x0 = p->popup_x < 0 ? -p->popup_x : 0, x1 = p->popup_w;
                    if (p->popup_x + x1 > (int)p->w) x1 = (int)p->w - p->popup_x;
                    if (x1 > x0) memcpy(dst + (size_t)ty * row + (size_t)(p->popup_x + x0) * 4, p->popup + ((size_t)y * p->popup_w + x0) * 4, (size_t)(x1 - x0) * 4);
                }
            p->dirty = 0;
        }
        LeaveCriticalSection(&p->lock);
        if (!dirty) continue;
        if (!p->painted) { p->painted = 1; sg_log(st->ctx, SG_LOG_INFO, "web: %s painted its first frame (%dx%d)", p->spec, p->paint_w, p->paint_h); }
        sg_cmd_image_barrier(cmd, &p->image, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL);
        VkBufferImageCopy c = { 0 };
        c.imageSubresource.aspectMask = VK_IMAGE_ASPECT_COLOR_BIT;
        c.imageSubresource.layerCount = 1;
        c.imageExtent.width = p->w; c.imageExtent.height = p->h; c.imageExtent.depth = 1;
        vkCmdCopyBufferToImage(cmd, p->staging[f].buffer, p->image.image, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, 1, &c);
        sg_cmd_image_barrier(cmd, &p->image, VK_IMAGE_LAYOUT_SHADER_READ_ONLY_OPTIMAL);
    }
}

static web_page* page_by_slot(web_state* st, uint32_t slot)
{
    for (uint32_t i = 0; i < st->count; i++) if (st->page[i]->slot == slot) return st->page[i];
    return NULL;
}

static uint32_t mouse_flags(const web_page* p)
{
    uint32_t m = 0;
    if (p->buttons & 1) m |= EVENTFLAG_LEFT_MOUSE_BUTTON;
    if (p->buttons & 2) m |= EVENTFLAG_RIGHT_MOUSE_BUTTON;
    if (p->buttons & 4) m |= EVENTFLAG_MIDDLE_MOUSE_BUTTON;
    if (GetKeyState(VK_SHIFT) & 0x8000) m |= EVENTFLAG_SHIFT_DOWN;
    if (GetKeyState(VK_CONTROL) & 0x8000) m |= EVENTFLAG_CONTROL_DOWN;
    return m;
}

static void page_focus(web_state* st, web_page* p, int on)
{
    if (on == p->focused) return;
    cef_browser_host_t* h = page_host(p);
    if (!on && h) {
        /* keys still held are let go in the page */
        for (int k = 0; k < 256; k++) if (st->keys[k]) {
            cef_key_event_t e = { sizeof e, KEYEVENT_KEYUP, 0, k, (int)(MapVirtualKeyW((UINT)k, MAPVK_VK_TO_VSC) << 16 | 0xC0000001u), 0, 0, 0, 0 };
            h->send_key_event(h, &e);
        }
        memset(st->keys, 0, sizeof st->keys);
    }
    if (on) sg_input_focus_lost(st->game);   /* the game lets go of what it held: the keys are the page's now */
    if (h) { h->set_focus(h, on); CEF_RELEASE(h); }
    p->focused = on;
}

static void web_events(sg_game* game, void* state, const sg_event* ev, uint32_t count)
{
    (void)game;
    web_state* st = state;
    double t = now_seconds();
    for (uint32_t i = 0; i < count; i++) {
        if (ev[i].type != SG_EVENT_WEB) continue;
        web_page* p = page_by_slot(st, ev[i].a);
        if (!p) continue;
        p->last_event = t;
        page_make(p);
        cef_browser_host_t* h = page_host(p);
        if (!h) continue;   /* (still being made: CEF's thread hands the browser over a few frames later) */
        cef_mouse_event_t m = { (int)lroundf(ev[i].x * (float)p->w), (int)lroundf(ev[i].y * (float)p->h), 0 };
        switch (ev[i].b) {
        case WEB_POINTER: {
            uint32_t over = (ev[i].c >> 8) & 1u, want = over ? ev[i].c & 7u : 0u;
            if (!over) {
                if (p->over) { m.x = p->mx; m.y = p->my; m.modifiers = mouse_flags(p); h->send_mouse_move_event(h, &m, 1); }
                p->over = 0;
                break;
            }
            p->over = 1; p->mx = m.x; p->my = m.y;
            m.modifiers = mouse_flags(p);
            h->send_mouse_move_event(h, &m, 0);
            static const cef_mouse_button_type_t kind[3] = { MBT_LEFT, MBT_RIGHT, MBT_MIDDLE };
            for (int b = 0; b < 3; b++) {
                uint32_t bit = 1u << b;
                if ((want & bit) == (p->buttons & bit)) continue;
                int up = (want & bit) == 0;
                if (!up) {
                    /* a second press soon after, near the first: a double click (word selection) */
                    p->clicks = t - p->last_click < 0.45 && abs(m.x - p->click_x) < 5 && abs(m.y - p->click_y) < 5 ? p->clicks % 3 + 1 : 1;
                    p->last_click = t; p->click_x = m.x; p->click_y = m.y;
                }
                p->buttons = up ? p->buttons & ~bit : p->buttons | bit;
                m.modifiers = mouse_flags(p);
                h->send_mouse_click_event(h, &m, kind[b], up, p->clicks ? p->clicks : 1);
            }
            break;
        }
        case WEB_WHEEL:
            m.modifiers = mouse_flags(p);
            h->send_mouse_wheel_event(h, &m, 0, (int)lroundf(ev[i].z * 120.0f));
            break;
        case WEB_FOCUS:
            page_focus(st, p, ev[i].c != 0);
            break;
        case WEB_CHAR:
            /* 0 begins a new address */
            if (ev[i].c == 0) p->ntyped = 0;
            else if (p->ntyped < 255) p->typed[p->ntyped++] = (wchar_t)ev[i].c;
            p->typed[p->ntyped] = 0;
            break;
        case WEB_NAV: {
            cef_browser_t* b = p->browser;
            if (ev[i].c == WEB_BACK) b->go_back(b);
            else if (ev[i].c == WEB_FORWARD) b->go_forward(b);
            else if (ev[i].c == WEB_RELOAD) b->reload(b);
            else if (ev[i].c == WEB_STOP) b->stop_load(b);
            else if (ev[i].c == WEB_TYPED) {
                /* what was typed: a bare name gets https://, words (a space, or no dot) are searched for */
                wchar_t url[1024];
                const wchar_t* t = p->typed;
                while (*t == L' ') t++;
                int n = (int)wcslen(t);
                while (n > 0 && t[n - 1] == L' ') n--;
                if (n > 0) {
                    int scheme = wcsstr(t, L"://") != NULL || _wcsnicmp(t, L"about:", 6) == 0 || _wcsnicmp(t, L"data:", 5) == 0 || _wcsnicmp(t, L"file:", 5) == 0;
                    int words = !scheme && (wmemchr(t, L' ', (size_t)n) || !wmemchr(t, L'.', (size_t)n)) && _wcsnicmp(t, L"localhost", 9) != 0;
                    if (scheme) _snwprintf(url, 1024, L"%.*ls", n, t);
                    else if (!words) _snwprintf(url, 1024, L"https://%.*ls", n, t);
                    else {
                        int k = _snwprintf(url, 1024, L"https://duckduckgo.com/?q=");
                        for (int j = 0; j < n && k < 1000; j++) {
                            wchar_t c = t[j];
                            if ((c >= L'a' && c <= L'z') || (c >= L'A' && c <= L'Z') || (c >= L'0' && c <= L'9') || c == L'-' || c == L'.' || c == L'_') url[k++] = c;
                            else if (c == L' ') url[k++] = L'+';
                            else k += _snwprintf(url + k, 1024 - k, L"%%%02X", (unsigned)(c & 0xFF));
                        }
                        url[k] = 0;
                    }
                    url[1023] = 0;
                    cef_frame_t* main = b->get_main_frame(b);
                    cef_string_t u = cef_str(url);
                    if (main) { main->load_url(main, &u); CEF_RELEASE(main); }
                }
                p->ntyped = 0; p->typed[0] = 0;
            }
            else {
                cef_frame_t* main = b->get_main_frame(b);
                cef_string_t url = cef_str(p->url);
                if (main) { main->load_url(main, &url); CEF_RELEASE(main); }
            }
            break;
        }
        default: break;
        }
        CEF_RELEASE(h);
    }
}

static const sg_module web_module = {
    .name = "web", .order = 22,
    .create = web_create, .destroy = web_destroy, .begin_frame = web_begin_frame, .events = web_events,
};
SG_MODULE_REGISTER(web_module)

/* ------------------------------------------------------------------ the rest of the runtime */

sg_image* sg_web_texture(sg_game* game, const char* spec, uint32_t slot, char* err, size_t err_cap)
{
    web_state* st = sg_game_module_state(game, "web");
    unsigned w = 0, h = 0;
    int used = 0;
    if (!st) { snprintf(err, err_cap, "no web module"); return NULL; }
    if (strncmp(spec, "web:", 4) != 0 || sscanf(spec + 4, "%ux%u:%n", &w, &h, &used) != 2 || !used || !spec[4 + used] ||
        w < 16 || h < 16 || w > 4096 || h > 4096) {
        snprintf(err, err_cap, "expected web:<width>x<height>:<url>, 16..4096 pixels a side");
        return NULL;
    }
    for (uint32_t i = 0; i < st->count; i++)
        if (strcmp(st->page[i]->spec, spec) == 0) { st->page[i]->slot = slot; return &st->page[i]->image; }
    if (st->count >= WEB_MAX) { snprintf(err, err_cap, "more than %d web pages", WEB_MAX); return NULL; }
    web_page* p = calloc(1, sizeof *p);
    if (!p) { snprintf(err, err_cap, "out of memory"); return NULL; }
    p->owner = st; p->slot = slot; p->w = w; p->h = h;
    p->spec = _strdup(spec);
    p->url = widen(spec + 4 + used);
    p->view = malloc((size_t)w * h * 4);
    sg_image_desc d = { .width = w, .height = h, .depth = 1, .mips = 1, .layers = 1, .format = VK_FORMAT_B8G8R8A8_UNORM,
                        .view_type = VK_IMAGE_VIEW_TYPE_2D };
    if (!p->spec || !p->url || !p->view || sg_image_create(st->ctx, &d, &p->image) != SG_OK) {
        free(p->spec); free(p->url); free(p->view); free(p);
        snprintf(err, err_cap, "can't create the image");
        return NULL;
    }
    for (int i = 0; i < SG_FRAMES_IN_FLIGHT; i++) sg_buffer_create(st->ctx, (VkDeviceSize)w * h * 4, VK_BUFFER_USAGE_TRANSFER_SRC_BIT, SG_MEM_UPLOAD, &p->staging[i]);
    /* a dark page until the first paint */
    for (size_t i = 0; i < (size_t)w * h; i++) { p->view[i * 4 + 0] = 0x18; p->view[i * 4 + 1] = 0x14; p->view[i * 4 + 2] = 0x12; p->view[i * 4 + 3] = 0xFF; }
    sg_immediate_image_upload(st->ctx, &p->image, p->view, (VkDeviceSize)w * h * 4, false);
    InitializeCriticalSection(&p->lock);
    base_init(&p->client.base, sizeof p->client);
    p->client.get_render_handler = get_render_handler;
    p->client.get_life_span_handler = get_life_span_handler;
    p->client.get_audio_handler = get_audio_handler;
    base_init(&p->audio.base, sizeof p->audio);
    p->audio.get_audio_parameters = audio_parameters;
    p->audio.on_audio_stream_started = audio_started;
    p->audio.on_audio_stream_packet = audio_packet;
    p->audio.on_audio_stream_stopped = audio_stopped;
    p->audio.on_audio_stream_error = audio_error;
    if (st->count == 0) snprintf(p->live, sizeof p->live, "web");
    else snprintf(p->live, sizeof p->live, "web%u", st->count + 1);
    base_init(&p->render.base, sizeof p->render);
    p->render.get_view_rect = get_view_rect;
    p->render.on_paint = on_paint;
    p->render.on_popup_show = on_popup_show;
    p->render.on_popup_size = on_popup_size;
    base_init(&p->life.base, sizeof p->life);
    p->life.on_after_created = on_after_created;
    p->life.on_before_popup = on_before_popup;
    p->last_event = -1e9;
    st->page[st->count++] = p;
    return &p->image;
}

int sg_web_key(sg_game* game, uint32_t code, int down)
{
    web_state* st = game ? sg_game_module_state(game, "web") : NULL;
    if (!st) return 0;
    web_page* p = NULL;
    for (uint32_t i = 0; i < st->count; i++) if (st->page[i]->focused) p = st->page[i];
    if (!p) return 0;
    cef_browser_host_t* h = page_host(p);
    if (!h) return 1;
    code &= 255;
    int repeat = down && st->keys[code];
    st->keys[code] = down ? 1 : 0;
    uint32_t mods = 0;
    if (st->keys[VK_SHIFT]) mods |= EVENTFLAG_SHIFT_DOWN;
    if (st->keys[VK_CONTROL]) mods |= EVENTFLAG_CONTROL_DOWN;
    if (st->keys[VK_MENU]) mods |= EVENTFLAG_ALT_DOWN;
    if (GetKeyState(VK_CAPITAL) & 1) mods |= EVENTFLAG_CAPS_LOCK_ON;
    UINT scan = MapVirtualKeyW(code, MAPVK_VK_TO_VSC);
    /* the native code is what WM_KEYDOWN's lParam would be: repeat count, scan code, previous state, transition */
    int native = (int)(1u | (scan << 16) | (repeat ? 1u << 30 : 0u) | (down ? 0u : 0xC0000000u));
    cef_key_event_t e = { sizeof e, down ? KEYEVENT_RAWKEYDOWN : KEYEVENT_KEYUP, mods, (int)code, native, st->keys[VK_MENU] ? 1 : 0, 0, 0, 0 };
    h->send_key_event(h, &e);
    if (down) {
        /* the character it types in this keyboard layout, as WM_CHAR would bring it */
        BYTE ks[256] = { 0 };
        if (st->keys[VK_SHIFT]) ks[VK_SHIFT] = 0x80;
        if (st->keys[VK_CONTROL]) ks[VK_CONTROL] = 0x80;
        if (st->keys[VK_MENU]) ks[VK_MENU] = 0x80;
        if (GetKeyState(VK_CAPITAL) & 1) ks[VK_CAPITAL] = 1;
        ks[code] = 0x80;
        WCHAR ch[4];
        int n = ToUnicode(code, scan, ks, ch, 4, 0);
        for (int i = 0; i < n; i++) {
            cef_key_event_t c = e;
            c.type = KEYEVENT_CHAR;
            c.windows_key_code = ch[i];
            c.character = c.unmodified_character = (char16_t)ch[i];
            h->send_key_event(h, &c);
        }
    }
    CEF_RELEASE(h);
    return 1;
}

void sg_web_focus_lost(sg_game* game)
{
    web_state* st = game ? sg_game_module_state(game, "web") : NULL;
    if (!st) return;
    for (uint32_t i = 0; i < st->count; i++) page_focus(st, st->page[i], 0);
}

#else   /* no CEF: "web:" textures are the black stand-in */

sg_image* sg_web_texture(sg_game* game, const char* spec, uint32_t slot, char* err, size_t err_cap)
{
    (void)game; (void)spec; (void)slot;
#ifdef _WIN32
    snprintf(err, err_cap, "this runtime was built without CEF (node tools/fetch-toolchain.mjs --cef, then node build.mjs)");
#else
    snprintf(err, err_cap, "web pages in textures are Windows only for now");
#endif
    return NULL;
}
int  sg_web_key(sg_game* game, uint32_t key_code, int down) { (void)game; (void)key_code; (void)down; return 0; }
void sg_web_focus_lost(sg_game* game) { (void)game; }

#endif
