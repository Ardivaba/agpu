/* pointers.c — the other players' mouse pointers over a page all look at together: the feedback window, a board, a map.
 *
 * The game says at least once a second which shared page is open:
 *   sgEmit( 1115, page )            page 1..255, the same number for the same page everywhere; 0 or silence: none
 *   sgEmit( 1116, slot, done, 0, rgb ) a player's colour; done 1: they are done with this page, and their pointer says so
 * Every machine sends where its pointer is, fifteen times a second while it moves, over the game's connection (sg_net_app_send);
 * the host passes it on. Not through the simulation: nothing there depends on it. A place is told in units of which the
 * view is 1080 high, counted from its middle, so on pages laid out from the middle everybody points at the same thing whatever
 * their screen's shape. Shown: small windows over the game's, which let clicks through and lie above the text fields.
 * SGPU_POINTER_TEST (tests): 1 = a player "Bo" who isn't there points around, 2 = our own pointer goes round by itself.
 */
#include <math.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "pointers.h"
#include "board.h"

#define SLOTS 8
static struct {
    uint32_t page;
    double   page_at, sent_at;
    int      x, y;                      /* what we sent last */
    bool     away, test, round;
    uint32_t color[SLOTS];
    bool     done[SLOTS];
    struct { uint32_t page; float x, y, sx, sy; double heard; HWND w; char name[32]; uint32_t color; int high, wide; } p[SLOTS];
} P;

static double now_s(void) { static LARGE_INTEGER f; LARGE_INTEGER t; if (!f.QuadPart) QueryPerformanceFrequency(&f); QueryPerformanceCounter(&t); return (double)t.QuadPart / (double)f.QuadPart; }

void pt_event(const sg_event* e)
{
    if (e->type == 1115u) { P.page = e->a & 255u; P.page_at = now_s(); }
    else if (e->type == 1116u && e->a < SLOTS) {
        const float c[3] = { e->x, e->y, e->z };
        uint32_t v = 0;
        for (int i = 0; i < 3; i++) v = v << 8 | (uint32_t)((c[i] < 0 ? 0 : c[i] > 1 ? 1 : c[i]) * 255.0f + 0.5f);
        P.color[e->a] = v | 0xFF000000u;
        P.done[e->a] = e->b == 1u;
    }
}

uint32_t pt_color(uint32_t slot) { return slot < SLOTS ? P.color[slot] : 0; }

bool pt_where(uint32_t slot, uint32_t page, float* x, float* y)
{
    if (slot >= SLOTS || !P.p[slot].page || P.p[slot].page != page || now_s() - P.p[slot].heard > 3.0) return false;
    *x = P.p[slot].x; *y = P.p[slot].y;
    return true;
}

static void place(uint32_t slot, uint32_t page, int x, int y)
{
    double t = now_s();
    if (P.p[slot].page != page || t - P.p[slot].heard > 1.5) { P.p[slot].sx = (float)x; P.p[slot].sy = (float)y; }       /* (it appears there, it doesn't fly in) */
    P.p[slot].page = page; P.p[slot].x = (float)x; P.p[slot].y = (float)y; P.p[slot].heard = t;
}

void pt_message(sg_game* game, uint32_t from, const uint8_t* m, uint32_t len)
{
    sg_net_info i = { .size = sizeof i };
    if (len < 8 || sg_net_get_info(game, &i) != SG_OK) return;
    bool host = i.role == 1;
    uint32_t slot = host ? from : m[1];                                 /* (the host knows who it is from) */
    if (slot >= SLOTS || slot == i.local_slot) return;
    place(slot, m[2], (int16_t)(m[4] | m[5] << 8), (int16_t)(m[6] | m[7] << 8));
    if (!host) return;
    uint8_t on[8];
    memcpy(on, m, 8);
    on[1] = (uint8_t)slot;
    for (uint32_t s = 1; s < SLOTS; s++) {
        sg_net_player_info p = { .size = sizeof p };
        if (s != slot && sg_net_player_info_get(game, s, &p) == SG_OK && p.connected) sg_net_app_send(game, (int32_t)s, on, sizeof on);
    }
}

/* an arrow and the name, in the player's colour: drawn anew only when one of them or the size changes */
static void paint(int k, HWND owner, int px)
{
    static bool made;
    if (!made) {
        WNDCLASSW c = { 0 };
        c.lpfnWndProc = DefWindowProcW; c.hInstance = GetModuleHandleW(NULL); c.lpszClassName = L"SgpuPointer";
        RegisterClassW(&c);
        made = true;
    }
    wchar_t name[32];
    if (!MultiByteToWideChar(CP_UTF8, 0, P.p[k].name, -1, name, 32)) name[0] = 0;
    HDC screen = GetDC(NULL), dc = CreateCompatibleDC(screen);
    HFONT font = CreateFontW(-px * 5 / 8, 0, 0, 0, FW_SEMIBOLD, 0, 0, 0, DEFAULT_CHARSET, 0, 0, ANTIALIASED_QUALITY, 0, L"Segoe UI");
    HGDIOBJ of = SelectObject(dc, font);
    RECT r = { 0, 0, 0, 0 };
    DrawTextW(dc, name, -1, &r, DT_CALCRECT | DT_SINGLELINE | DT_NOPREFIX);
    int left = px * 7 / 10, top = px * 7 / 10, pad = px / 4, w = left + r.right + 2 * pad, h = top + r.bottom + pad / 2;
    BITMAPINFO bi = { { sizeof(BITMAPINFOHEADER), w, -h, 1, 32, BI_RGB, 0, 0, 0, 0, 0 }, { { 0 } } };
    uint32_t* bits = NULL;
    HBITMAP bm = CreateDIBSection(screen, &bi, DIB_RGB_COLORS, (void**)&bits, NULL, 0);
    HGDIOBJ ob = SelectObject(dc, bm);
    if (bits) {
        memset(bits, 0, (size_t)w * (size_t)h * 4);
        SetTextColor(dc, RGB(255, 255, 255)); SetBkMode(dc, TRANSPARENT);
        RECT t = { left + pad, top, w, h };
        DrawTextW(dc, name, -1, &t, DT_SINGLELINE | DT_NOPREFIX);
        GdiFlush();
        static const float ax[7] = { 0, 0, 0.23f, 0.38f, 0.52f, 0.37f, 0.68f }, ay[7] = { 0, 0.95f, 0.74f, 1.08f, 1.02f, 0.69f, 0.69f };
        uint32_t c = P.p[k].color;
        for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) {
            float text = (float)(bits[y * w + x] & 255u) / 255.0f, in = 0, near_it = 0;
            for (int s = 0; s < 16; s++) {                        /* the arrow, and a dark edge round it */
                float fx = ((float)x + ((float)(s % 4) + 0.5f) / 4.0f) / (float)px * 1.15f - 0.05f, fy = ((float)y + ((float)(s / 4) + 0.5f) / 4.0f) / (float)px * 1.15f - 0.05f, best = 1e9f;
                bool inside = false;
                for (int a = 0, b = 6; a < 7; b = a++) {
                    if ((ay[a] > fy) != (ay[b] > fy) && fx < (ax[b] - ax[a]) * (fy - ay[a]) / (ay[b] - ay[a]) + ax[a]) inside = !inside;
                    float ex = ax[b] - ax[a], ey = ay[b] - ay[a], q = ((fx - ax[a]) * ex + (fy - ay[a]) * ey) / (ex * ex + ey * ey + 1e-9f);
                    q = q < 0 ? 0 : q > 1 ? 1 : q;
                    float dx = fx - ax[a] - ex * q, dy = fy - ay[a] - ey * q, d = dx * dx + dy * dy;
                    if (d < best) best = d;
                }
                if (inside) in += 1.0f / 16.0f; else if (best < 0.055f * 0.055f) near_it += 1.0f / 16.0f;
            }
            float label = x >= left && y >= top ? 0.72f : 0.0f, alpha = label, col[3];
            for (int i = 0; i < 3; i++) {
                float own = (float)(c >> (16 - 8 * i) & 255u) / 255.0f, dark = 0.04f;
                float v = dark * label;                             /* premultiplied: the name on a dark ground, over that the arrow */
                v = v * (1 - text) + own * text;
                v = v * (1 - near_it) + dark * near_it;
                col[i] = v * (1 - in) + own * in;
            }
            alpha = alpha * (1 - text) + text; alpha = alpha * (1 - near_it) + near_it; alpha = alpha * (1 - in) + in;
            bits[y * w + x] = (uint32_t)(alpha * 255.0f + 0.5f) << 24 | (uint32_t)(col[0] * 255.0f + 0.5f) << 16 | (uint32_t)(col[1] * 255.0f + 0.5f) << 8 | (uint32_t)(col[2] * 255.0f + 0.5f);
        }
        if (!P.p[k].w) P.p[k].w = CreateWindowExW(WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE, L"SgpuPointer", L"", WS_POPUP, 0, 0, w, h, owner, NULL, GetModuleHandleW(NULL), NULL);
        SIZE size = { w, h };
        POINT from = { 0, 0 };
        BLENDFUNCTION blend = { AC_SRC_OVER, 0, 255, AC_SRC_ALPHA };
        UpdateLayeredWindow(P.p[k].w, screen, NULL, &size, dc, &from, 0, &blend, ULW_ALPHA);
    }
    P.p[k].high = px; P.p[k].wide = w;
    SelectObject(dc, ob); SelectObject(dc, of);
    DeleteObject(bm); DeleteObject(font); DeleteDC(dc); ReleaseDC(NULL, screen);
}

void pt_frame(sg_game* game, HWND hwnd)
{
    double t = now_s();
    static double before;
    static int first = 1;
    if (first) { const char* v = getenv("SGPU_POINTER_TEST"); P.test = v && v[0] == '1'; P.round = v && v[0] == '2'; first = 0; }
    float dt = (float)(t - before);
    before = t;
    if (!hwnd || !game) return;
    /* (the board is a page all look at together, whatever the game says; it has its own size, the same proportions for everybody) */
    float board = bd_unit();
    uint32_t page = board > 0 ? 255u : t - P.page_at < 1.0 ? P.page : 0;
    if (!page && !P.sent_at) return;                               /* (nothing open and nothing shown: the usual case) */
    sg_net_info i = { .size = sizeof i };
    if (sg_net_get_info(game, &i) != SG_OK) return;
    RECT c;
    POINT at = { 0, 0 }, m;
    GetClientRect(hwnd, &c);
    ClientToScreen(hwnd, &at);
    float unit = board > 0 ? board : (float)c.bottom / 1080.0f;
    if (unit <= 0) return;
    /* ours */
    if (i.role && i.state == SG_NET_STATE_CONNECTED && (GetCursorPos(&m) || P.round)) {
        m.x -= at.x; m.y -= at.y;
        if (P.round) { m.x = (LONG)((float)c.right * (0.5f + 0.3f * cosf((float)t))); m.y = (LONG)((float)c.bottom * (0.5f + 0.3f * sinf((float)t))); }
        bool away = !page || m.x < 0 || m.y < 0 || m.x >= c.right || m.y >= c.bottom;
        int x = (int)(((float)m.x - (float)c.right * 0.5f) / unit), y = (int)(((float)m.y - (float)c.bottom * 0.5f) / unit);
        if ((away != P.away || (!away && (x != P.x || y != P.y || t - P.sent_at > 1.0))) && t - P.sent_at > 1.0 / 15.0) {
            uint8_t b[8] = { PT_MESSAGE, (uint8_t)i.local_slot, (uint8_t)(away ? 0 : page), 0, (uint8_t)x, (uint8_t)(x >> 8), (uint8_t)y, (uint8_t)(y >> 8) };
            sg_net_app_send(game, -1, b, sizeof b);
            P.x = x; P.y = y; P.away = away; P.sent_at = t;
        }
    }
    if (P.test && page) { place(1, page, (int)(420.0 * cos(t)), (int)(230.0 * sin(t * 1.3))); P.sent_at = t; }
    if (page && !P.sent_at) P.sent_at = t;
    /* the others' */
    bool any = false;
    for (int k = 0; k < SLOTS; k++) {
        bool shown = page && P.p[k].page == page && t - P.p[k].heard < 3.0;
        if (!shown) { if (P.p[k].w && IsWindowVisible(P.p[k].w)) ShowWindow(P.p[k].w, SW_HIDE); continue; }
        any = true;
        sg_net_player_info n = { .size = sizeof n };
        char name[32] = "";
        if (P.test && k == 1) snprintf(name, sizeof name, "Bo"); else if (sg_net_player_info_get(game, (uint32_t)k, &n) == SG_OK) snprintf(name, sizeof name, "%.20s", n.name);
        if (P.done[k] || (board > 0 && bd_done((uint32_t)k))) strcat(name, " \xE2\x9C\x93");      /* (a tick) */
        uint32_t color = P.color[k] ? P.color[k] : 0xFFE0E0E0u;
        int px = (int)(26.0f * unit + 0.5f);
        if (px < 14) px = 14;
        if (!P.p[k].w || P.p[k].high != px || P.p[k].color != color || strcmp(P.p[k].name, name)) { P.p[k].color = color; memcpy(P.p[k].name, name, sizeof name); paint(k, hwnd, px); }
        float go = 1.0f - expf(-dt * 22.0f);                       /* (told fifteen times a second, shown smoothly) */
        P.p[k].sx += (P.p[k].x - P.p[k].sx) * go; P.p[k].sy += (P.p[k].y - P.p[k].sy) * go;
        int x = at.x + (int)((float)c.right * 0.5f + P.p[k].sx * unit), y = at.y + (int)((float)c.bottom * 0.5f + P.p[k].sy * unit);
        SetWindowPos(P.p[k].w, HWND_TOP, x, y, 0, 0, SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_NOOWNERZORDER);
    }
    if (!page && !any) P.sent_at = P.away ? 0 : P.sent_at;         /* (all told and nothing shown: asleep again) */
}
