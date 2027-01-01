/* loading.c — the page a game shows while it is being loaded, from the first moment on.

   Before a game can draw anything itself its project is read, its models and pictures are loaded and its first programs
   are built: half a minute after an update. Until now a small grey window of the player's stood there, and then the game's
   own loading page came: two pages, one after the other. With this the first looks like the second and lies where the
   game's window will be, so for whoever waits it is one.

   project.json, "sgpu": { "splash": "game", "loading": {
     "picture": "art/loading.png",     a PNG with transparency (the name, a line of text); it lies in the middle, its own middle at "at"
     "scale": 2,                       its pixels for each unit
     "at": [0, -90],                   units from the middle of the window; a unit is a 1080th of its height
     "ground": [3, 4, 6],              the colour of the rest
     "bar": [-383, 23, 383, 43, 10],   left, top, right, bottom, how round: the groove in which a light runs (nothing here knows how long it takes)
     "groove": [26, 31, 36], "light": [245, 153, 51] } }
   Without "loading" it is the small window, as before. A picture that is missing leaves the ground and the bar.

   The window has a thread of its own (main.c splash_thread), so it moves while the main thread loads. It lies over the
   game's window, and only over that: whoever changes to another program has that one in front. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include "loading.h"
#include "../../third_party/cjson/cJSON.h"
#define STB_IMAGE_STATIC
#define STB_IMAGE_IMPLEMENTATION
#define STBI_ONLY_PNG
#if defined(__clang__) || defined(__GNUC__)
#  pragma GCC diagnostic push
#  pragma GCC diagnostic ignored "-Wunused-function"
#endif
#include "../../third_party/stb/stb_image.h"
#if defined(__clang__) || defined(__GNUC__)
#  pragma GCC diagnostic pop
#endif

static struct {
    bool     there, whole;
    uint32_t width, height;
    HWND volatile game;
    uint8_t* px; int w, h;                     /* the picture, RGBA */
    float    scale, at[2], bar[5], ground[3], groove[3], light[3];
    /* the page as it was painted last: a picture of the window's size, blue first */
    HDC      dc; HBITMAP bmp; HGDIOBJ old; uint32_t* to; uint32_t* still; int tw, th;
    LARGE_INTEGER freq, t0;
    bool     top;
} L;

static FILE* open_utf8(const char* path)
{
    wchar_t w[1600];
    return MultiByteToWideChar(CP_UTF8, 0, path, -1, w, 1600) ? _wfopen(w, L"rb") : NULL;
}

static char* whole_file(const char* path)
{
    FILE* f = open_utf8(path);
    if (!f) return NULL;
    fseek(f, 0, SEEK_END);
    long n = ftell(f);
    fseek(f, 0, SEEK_SET);
    char* t = n > 0 && n < (16 << 20) ? malloc((size_t)n + 1) : NULL;
    if (t) t[fread(t, 1, (size_t)n, f)] = 0;
    fclose(f);
    return t;
}

static void numbers(const cJSON* o, const char* key, float* out, int n, float most)
{
    const cJSON* a = cJSON_GetObjectItemCaseSensitive(o, key);
    for (int i = 0; i < n && cJSON_IsArray(a) && i < cJSON_GetArraySize(a); i++) {
        const cJSON* v = cJSON_GetArrayItem(a, i);
        if (cJSON_IsNumber(v) && isfinite(v->valuedouble) && fabs(v->valuedouble) <= most) out[i] = (float)v->valuedouble;
    }
}

bool ld_read(const char* project)
{
    memset(&L, 0, sizeof L);
    char dir[1024], path[1400];
    snprintf(dir, sizeof dir, "%s", project ? project : ".");
    size_t n = strlen(dir);
    if (n > 5 && !_stricmp(dir + n - 5, ".json")) {        /* (a project may be named by its file) */
        snprintf(path, sizeof path, "%s", dir);
        char* cut = strrchr(dir, '/');
        char* other = strrchr(dir, '\\');
        if (!cut || (other && other > cut)) cut = other;
        if (cut) *cut = 0; else snprintf(dir, sizeof dir, ".");
    } else snprintf(path, sizeof path, "%s/project.json", dir);
    char* text = whole_file(path);
    cJSON* root = text ? cJSON_Parse(text) : NULL;
    free(text);
    const cJSON* sg = cJSON_GetObjectItemCaseSensitive(root, "sgpu");
    const cJSON* o = cJSON_GetObjectItemCaseSensitive(sg, "loading"), *splash = cJSON_GetObjectItemCaseSensitive(sg, "splash");
    if (cJSON_IsObject(o) && cJSON_IsString(splash) && !strcmp(splash->valuestring, "game")) {
        L.there = true;
        const float def[] = { -383, 23, 383, 43, 10 }, ground[] = { 3, 4, 6 }, groove[] = { 26, 31, 36 }, light[] = { 245, 153, 51 };
        memcpy(L.bar, def, sizeof def); memcpy(L.ground, ground, sizeof ground); memcpy(L.groove, groove, sizeof groove); memcpy(L.light, light, sizeof light);
        L.scale = 1;
        const cJSON* s = cJSON_GetObjectItemCaseSensitive(o, "scale"), *p = cJSON_GetObjectItemCaseSensitive(o, "picture");
        if (cJSON_IsNumber(s) && s->valuedouble >= 0.25 && s->valuedouble <= 8) L.scale = (float)s->valuedouble;
        numbers(o, "at", L.at, 2, 4000); numbers(o, "bar", L.bar, 5, 4000);
        numbers(o, "ground", L.ground, 3, 255); numbers(o, "groove", L.groove, 3, 255); numbers(o, "light", L.light, 3, 255);
        if (cJSON_IsString(p)) {
            snprintf(path, sizeof path, "%s/%s", dir, p->valuestring);
            FILE* f = open_utf8(path);
            int channels;
            L.px = f ? stbi_load_from_file(f, &L.w, &L.h, &channels, 4) : NULL;
            if (f) fclose(f);
            if (!L.px) fprintf(stderr, "[warn] loading: %s %s: the page comes without it\n", p->valuestring, f ? "is no PNG that can be read" : "isn't there");
        }
    }
    cJSON_Delete(root);
    QueryPerformanceFrequency(&L.freq);
    QueryPerformanceCounter(&L.t0);
    return L.there;
}

void ld_where(bool whole, uint32_t width, uint32_t height) { L.whole = whole; L.width = width; L.height = height; }
void ld_window(HWND game) { L.game = game; }

RECT ld_place(void)
{
    RECT r = { 0 };
    HWND g = L.game;
    if (g && IsWindow(g) && !IsIconic(g) && GetClientRect(g, &r) && r.right > 0) { MapWindowPoints(g, NULL, (POINT*)&r, 2); return r; }
    MONITORINFO mi = { sizeof mi };
    GetMonitorInfoW(MonitorFromPoint((POINT){ 0, 0 }, MONITOR_DEFAULTTOPRIMARY), &mi);
    if (L.whole) return mi.rcMonitor;
    const LONG w = (LONG)L.width, h = (LONG)L.height, x = (mi.rcWork.left + mi.rcWork.right - w) / 2, y = (mi.rcWork.top + mi.rcWork.bottom - h) / 2;
    return (RECT){ x, y, x + w, y + h };
}

static uint32_t over(uint32_t under, const float c[3], float a)
{
    uint32_t out = 0;
    for (int i = 0; i < 3; i++) {
        const float u = (float)((under >> (16 - 8 * i)) & 255u), v = u + (c[i] - u) * a;
        out |= (uint32_t)(v + 0.5f) << (16 - 8 * i);
    }
    return out;
}

/* how much of a point lies in a box with round corners */
static float inside(float x, float y, const float b[4], float round)
{
    const float cx = (b[0] + b[2]) * 0.5f, cy = (b[1] + b[3]) * 0.5f, hx = (b[2] - b[0]) * 0.5f, hy = (b[3] - b[1]) * 0.5f;
    const float r = fminf(round, fminf(hx, hy)), dx = fabsf(x - cx) - (hx - r), dy = fabsf(y - cy) - (hy - r);
    const float d = sqrtf(fmaxf(dx, 0) * fmaxf(dx, 0) + fmaxf(dy, 0) * fmaxf(dy, 0)) + fminf(fmaxf(dx, dy), 0) - r;
    return fminf(1, fmaxf(0, 0.5f - d));
}

/* what stands still: the ground, and the picture, every one of its pixels that a point covers counted by how solid it is */
static void still(void)
{
    const float unit = (float)L.th / 1080.0f;
    const uint32_t ground = over(0, L.ground, 1);
    for (size_t i = 0; i < (size_t)L.tw * (size_t)L.th; i++) L.still[i] = ground;
    if (!L.px) return;
    const float k = unit / L.scale, w = (float)L.w * k, h = (float)L.h * k;
    const float left = (float)L.tw * 0.5f + L.at[0] * unit - w * 0.5f, top = (float)L.th * 0.5f + L.at[1] * unit - h * 0.5f;
    for (int y = (int)fmaxf(0, floorf(top)); y < L.th && (float)y < top + h; y++)
        for (int x = (int)fmaxf(0, floorf(left)); x < L.tw && (float)x < left + w; x++) {
            float x0 = ((float)x - left) / k, x1 = ((float)x + 1 - left) / k, y0 = ((float)y - top) / k, y1 = ((float)y + 1 - top) / k;
            if (x1 - x0 < 1) { const float m = (x0 + x1) * 0.5f; x0 = m - 0.5f; x1 = m + 0.5f; }       /* (a picture that is made larger: mixed between two) */
            if (y1 - y0 < 1) { const float m = (y0 + y1) * 0.5f; y0 = m - 0.5f; y1 = m + 0.5f; }
            float sum[3] = { 0 }, solid = 0, all = 0;
            for (int b = (int)floorf(y0); (float)b < y1; b++)
                for (int a = (int)floorf(x0); (float)a < x1; a++) {
                    const float part = (fminf((float)a + 1, x1) - fmaxf((float)a, x0)) * (fminf((float)b + 1, y1) - fmaxf((float)b, y0));
                    all += part;
                    if (a < 0 || b < 0 || a >= L.w || b >= L.h) continue;
                    const uint8_t* s = L.px + ((size_t)b * (size_t)L.w + (size_t)a) * 4;
                    const float q = part * (float)s[3] / 255.0f;
                    for (int c = 0; c < 3; c++) sum[c] += (float)s[c] * q;
                    solid += q;
                }
            if (solid <= 0 || all <= 0) continue;
            for (int c = 0; c < 3; c++) sum[c] /= solid;
            uint32_t* to = &L.still[(size_t)y * (size_t)L.tw + (size_t)x];
            *to = over(*to, sum, solid / all);
        }
}

static RECT bar_rect(void)
{
    const float unit = (float)L.th / 1080.0f, x = (float)L.tw * 0.5f, y = (float)L.th * 0.5f;
    return (RECT){ (LONG)floorf(x + L.bar[0] * unit) - 1, (LONG)floorf(y + L.bar[1] * unit) - 1, (LONG)ceilf(x + L.bar[2] * unit) + 1, (LONG)ceilf(y + L.bar[3] * unit) + 1 };
}

static void moves(void)
{
    LARGE_INTEGER t;
    QueryPerformanceCounter(&t);
    const float s = (float)((double)(t.QuadPart - L.t0.QuadPart) / (double)L.freq.QuadPart), unit = (float)L.th / 1080.0f;
    const float cx = (float)L.tw * 0.5f, cy = (float)L.th * 0.5f, edge = 3 * unit;
    const float groove[4] = { cx + L.bar[0] * unit, cy + L.bar[1] * unit, cx + L.bar[2] * unit, cy + L.bar[3] * unit };
    const float in[4] = { groove[0] + edge, groove[1] + edge, groove[2] - edge, groove[3] - edge };
    const float wide = (in[2] - in[0]) * 0.34f, at = in[0] - wide + fmodf(s * 0.55f, 1.0f) * (in[2] - in[0] + 2 * wide);
    const RECT r = bar_rect();
    for (LONG y = r.top < 0 ? 0 : r.top; y < r.bottom && y < L.th; y++)
        for (LONG x = r.left < 0 ? 0 : r.left; x < r.right && x < L.tw; x++) {
            const size_t i = (size_t)y * (size_t)L.tw + (size_t)x;
            const float px = (float)x + 0.5f, py = (float)y + 0.5f, glow = 1 - fabsf(px - at) / wide;
            uint32_t c = over(L.still[i], L.groove, inside(px, py, groove, L.bar[4] * unit));
            if (glow > 0) c = over(c, L.light, inside(px, py, in, (L.bar[4] - 3) * unit) * glow * glow * (3 - 2 * glow));
            L.to[i] = c;
        }
}

static bool sized(HDC screen, int w, int h)
{
    if (L.dc && L.tw == w && L.th == h) return true;
    if (L.dc) { SelectObject(L.dc, L.old); DeleteObject(L.bmp); DeleteDC(L.dc); free(L.still); L.dc = NULL; L.still = NULL; }
    if (w < 1 || h < 1) return false;
    BITMAPINFO bi = { .bmiHeader = { .biSize = sizeof bi.bmiHeader, .biWidth = w, .biHeight = -h, .biPlanes = 1, .biBitCount = 32, .biCompression = BI_RGB } };
    void* bits = NULL;
    L.dc = CreateCompatibleDC(screen);
    L.bmp = L.dc ? CreateDIBSection(L.dc, &bi, DIB_RGB_COLORS, &bits, NULL, 0) : NULL;
    L.still = malloc((size_t)w * (size_t)h * 4);
    if (!L.bmp || !L.still) { if (L.bmp) DeleteObject(L.bmp); if (L.dc) DeleteDC(L.dc); free(L.still); L.dc = NULL; L.still = NULL; return false; }
    L.old = SelectObject(L.dc, L.bmp);
    L.to = bits; L.tw = w; L.th = h;
    still();
    memcpy(L.to, L.still, (size_t)w * (size_t)h * 4);
    return true;
}

LRESULT CALLBACK ld_proc(HWND h, UINT m, WPARAM w, LPARAM l)
{
    switch (m) {
    case WM_TIMER: {
        /* over the game's window while one of ours is in front, and under whatever else one looks at */
        DWORD who = 0;
        HWND front = GetForegroundWindow();
        if (front) GetWindowThreadProcessId(front, &who);
        const bool top = L.game && who == GetCurrentProcessId();
        const RECT r = ld_place();
        RECT is;
        GetWindowRect(h, &is);
        if (!EqualRect(&r, &is) || top != L.top) {
            HWND after = top ? HWND_TOPMOST : HWND_NOTOPMOST;
            SetWindowPos(h, after, r.left, r.top, r.right - r.left, r.bottom - r.top, SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS);
            if (!top && L.top && front) SetWindowPos(h, front, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS);
            L.top = top;
        }
        const RECT b = bar_rect();
        InvalidateRect(h, L.dc ? &b : NULL, FALSE);
        return 0;
    }
    case WM_SIZE: InvalidateRect(h, NULL, FALSE); return 0;
    case WM_ERASEBKGND: return 1;
    case WM_PAINT: {
        PAINTSTRUCT ps;
        HDC dc = BeginPaint(h, &ps);
        RECT rc;
        GetClientRect(h, &rc);
        if (sized(dc, rc.right, rc.bottom)) {
            GdiFlush();
            moves();
            BitBlt(dc, ps.rcPaint.left, ps.rcPaint.top, ps.rcPaint.right - ps.rcPaint.left, ps.rcPaint.bottom - ps.rcPaint.top, L.dc, ps.rcPaint.left, ps.rcPaint.top, SRCCOPY);
        }
        EndPaint(h, &ps);
        return 0;
    }
    case WM_DESTROY: PostQuitMessage(0); return 0;
    }
    return DefWindowProcW(h, m, w, l);
}
