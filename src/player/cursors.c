/* cursors.c — a game's own mouse pointers, as true system cursors: Windows draws them where the mouse is, so they are never a
   frame behind. Only which one is on comes from the game, by way of the GPU's events, and may be a frame or two late.

   project.json, "sgpu": { "cursors": [ { "file": "art/aim.png", "x": 16, "y": 16, "size": 32 }, ... ] }
     file   a PNG with transparency, beside the project
     x, y   the point that counts, in the picture's own pixels
     size   how wide it is on a view of 1080 rows; on a higher one it is made larger from the same picture
   A file that is missing or can't be read: the arrow in its place, and one line that says so. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "cursors.h"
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

#define MOST 32
#define KEEP 0.15          /* seconds without a word from the game (its frames between two ticks have none): then the arrow */

typedef struct pointer { uint8_t* px; int w, h; float x, y, size; HCURSOR made; int made_px; } pointer;
static struct { pointer p[MOST]; int count, want, on; double told; } C = { .want = -1, .on = -1 };

static double now_s(void) { static LARGE_INTEGER f; LARGE_INTEGER t; if (!f.QuadPart) QueryPerformanceFrequency(&f); QueryPerformanceCounter(&t); return (double)t.QuadPart / (double)f.QuadPart; }
static float number(sg_game* g, int i, const char* key, float other)
{
    char path[80], v[40];
    snprintf(path, sizeof path, "sgpu.cursors.%d.%s", i, key);
    return sg_game_project_value(g, path, v, sizeof v) ? (float)atof(v) : other;
}

void cu_init(sg_game* game, const char* project)
{
    char dir[1024];
    snprintf(dir, sizeof dir, "%s", project ? project : ".");
    size_t n = strlen(dir);
    if (n > 5 && !_stricmp(dir + n - 5, ".json")) {        /* (a project may be named by its file) */
        char* cut = strrchr(dir, '/');
        char* other = strrchr(dir, '\\');
        if (!cut || (other && other > cut)) cut = other;
        if (cut) *cut = 0; else snprintf(dir, sizeof dir, ".");
    }
    for (int i = 0; i < MOST; i++) {
        char path[80], file[400], full[1500];
        pointer* p = &C.p[i];
        snprintf(path, sizeof path, "sgpu.cursors.%d.file", i);
        if (!sg_game_project_value(game, path, file, sizeof file)) break;
        C.count = i + 1;
        snprintf(full, sizeof full, "%s/%s", dir, file);
        /* (stb opens by the file's bytes: a path with letters of another language has to go through Windows) */
        wchar_t wide[1500];
        FILE* f = MultiByteToWideChar(CP_UTF8, 0, full, -1, wide, 1500) ? _wfopen(wide, L"rb") : NULL;
        int channels = 0;
        p->px = f ? stbi_load_from_file(f, &p->w, &p->h, &channels, 4) : NULL;
        if (f) fclose(f);
        if (!p->px) { fprintf(stderr, "[warn] cursors: %s %s: the arrow stands in for it\n", file, f ? "is no PNG that can be read" : "isn't there"); continue; }
        p->x = number(game, i, "x", 0); p->y = number(game, i, "y", 0); p->size = number(game, i, "size", 32);
        if (p->x < 0 || p->x >= (float)p->w) p->x = 0;
        if (p->y < 0 || p->y >= (float)p->h) p->y = 0;
        if (p->size < 8) p->size = 8;
        if (p->size > 128) p->size = 128;
    }
}

/* the picture `w` pixels wide, every one of the many it is made of counted by how solid it is; blue first, alpha multiplied in, as Windows wants it */
static uint8_t* smaller(const pointer* p, int w, int h)
{
    uint8_t* out = calloc((size_t)w * (size_t)h, 4);
    if (!out) return NULL;
    for (int y = 0; y < h; y++)
        for (int x = 0; x < w; x++) {
            double x0 = (double)x * p->w / w, x1 = (double)(x + 1) * p->w / w, y0 = (double)y * p->h / h, y1 = (double)(y + 1) * p->h / h, sum[4] = { 0 }, all = 0;
            for (int b = (int)y0; b < p->h && b < y1; b++)
                for (int a = (int)x0; a < p->w && a < x1; a++) {
                    double part = ((a + 1 < x1 ? a + 1 : x1) - (a > x0 ? a : x0)) * ((b + 1 < y1 ? b + 1 : y1) - (b > y0 ? b : y0));
                    const uint8_t* s = p->px + ((size_t)b * (size_t)p->w + (size_t)a) * 4;
                    double solid = part * s[3] / 255.0;
                    for (int c = 0; c < 3; c++) sum[c] += s[c] * solid;
                    sum[3] += solid; all += part;
                }
            uint8_t* o = out + ((size_t)y * (size_t)w + (size_t)x) * 4;
            for (int c = 0; c < 3; c++) o[c] = (uint8_t)(all > 0 ? sum[2 - c] / all + 0.5 : 0);
            o[3] = (uint8_t)(all > 0 ? sum[3] / all * 255.0 + 0.5 : 0);
        }
    return out;
}
static void measure(const pointer* p, int rows, int* w, int* h)
{
    float k = rows > 0 ? (float)rows / 1080.0f : 1.0f;
    *w = (int)(p->size * (k < 0.6f ? 0.6f : k) + 0.5f);
    if (*w > 256) *w = 256;
    *h = p->w ? (*w * p->h + p->w / 2) / p->w : *w;
    if (*h < 1) *h = 1;
}

static HCURSOR make(pointer* p, int rows)
{
    int w, h;
    measure(p, rows, &w, &h);
    if (p->made && p->made_px == w) return p->made;
    uint8_t* px = smaller(p, w, h);
    if (!px) return p->made;
    BITMAPV5HEADER b = { .bV5Size = sizeof b, .bV5Width = w, .bV5Height = -h, .bV5Planes = 1, .bV5BitCount = 32, .bV5Compression = BI_BITFIELDS, .bV5RedMask = 0x00FF0000, .bV5GreenMask = 0x0000FF00, .bV5BlueMask = 0x000000FF, .bV5AlphaMask = 0xFF000000 };
    void* bits = NULL;
    HDC dc = GetDC(NULL);
    HBITMAP color = CreateDIBSection(dc, (BITMAPINFO*)&b, DIB_RGB_COLORS, &bits, NULL, 0), mask = CreateBitmap(w, h, 1, 1, NULL);
    ReleaseDC(NULL, dc);
    HCURSOR made = NULL;
    if (color && bits && mask) {
        memcpy(bits, px, (size_t)w * (size_t)h * 4);
        ICONINFO info = { .fIcon = FALSE, .xHotspot = (DWORD)(p->x * (float)w / (float)p->w), .yHotspot = (DWORD)(p->y * (float)h / (float)p->h), .hbmMask = mask, .hbmColor = color };
        made = CreateIconIndirect(&info);
    }
    if (color) DeleteObject(color);
    if (mask) DeleteObject(mask);
    free(px);
    if (!made) return p->made;
    HCURSOR old = p->made;
    p->made = made; p->made_px = w;
    if (old) { if (GetCursor() == old) SetCursor(made); DestroyCursor(old); }
    return made;
}

void cu_event(const sg_event* e) { C.want = (int)e->a; C.told = now_s(); }
int cu_shown(void) { return C.on; }

HCURSOR cu_now(HWND hwnd)
{
    HCURSOR arrow = LoadCursorW(NULL, (LPCWSTR)IDC_ARROW);
    if (C.on < 0) return arrow;
    RECT c = { 0 };
    if (hwnd) GetClientRect(hwnd, &c);
    HCURSOR own = make(&C.p[C.on], c.bottom);
    return own ? own : arrow;
}

void cu_frame(HWND hwnd)
{
    int on = C.want >= 0 && C.want < C.count && C.p[C.want].px && now_s() - C.told < KEEP ? C.want : -1;
    if (on == C.on) return;
    C.on = on;
    if (!hwnd) return;
    /* Windows only asks when the mouse moves: said at once, if it is over the view and nothing else lies there */
    POINT p;
    RECT c;
    if (!GetCursorPos(&p) || WindowFromPoint(p) != hwnd) return;
    ScreenToClient(hwnd, &p);
    GetClientRect(hwnd, &c);
    if (PtInRect(&c, p)) SendMessageW(hwnd, WM_SETCURSOR, (WPARAM)hwnd, MAKELPARAM(HTCLIENT, WM_MOUSEMOVE));
}
