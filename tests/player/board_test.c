/* The board's "What's new" (src/player/board.c) without a game: the board itself, on a desktop nobody sees, with a host and a guest that are only pretended.
 * run.mjs builds and runs it; with a folder as the argument it leaves pictures there (.bmp). */
#include "../../src/player/board.c"
#define plain find_plain       /* (both have one) */
#include "../../src/player/find.c"
#undef plain
#include "../../third_party/cjson/cJSON.c"

static wchar_t g_dir[MAX_PATH];
static int g_role, g_loading, g_bad, g_sent_changes, g_asked;
static char* g_last;            /* the last list that was sent */
static HWND g_owner;
static uint32_t g_pause;

static void path_of(const wchar_t* name, wchar_t* out) { _snwprintf(out, MAX_PATH, L"%ls\\%ls", g_dir, name); }
char* fb_read(const wchar_t* name, size_t* n)
{
    wchar_t p[MAX_PATH]; path_of(name, p);
    FILE* f = _wfopen(p, L"rb");
    if (!f) return NULL;
    char* s = calloc(1, 1 << 20);
    *n = fread(s, 1, (1 << 20) - 1, f);
    fclose(f);
    return s;
}
bool fb_write(const wchar_t* name, const void* bytes, size_t n) { wchar_t p[MAX_PATH]; path_of(name, p); FILE* f = _wfopen(p, L"wb"); if (!f) return false; fwrite(bytes, 1, n, f); fclose(f); return true; }
FILETIME fb_when(const wchar_t* name) { wchar_t p[MAX_PATH]; path_of(name, p); WIN32_FILE_ATTRIBUTE_DATA a; FILETIME z = { 0, 0 }; return GetFileAttributesExW(p, GetFileExInfoStandard, &a) ? a.ftLastWriteTime : z; }
const wchar_t* fb_face(void) { return L"Segoe UI"; }
const wchar_t* fb_face_of(int kind) { (void)kind; return L"Segoe UI"; }
uint8_t* fb_shot(sg_view* v, uint32_t w, uint32_t h, size_t* n) { (void)v; (void)w; (void)h; *n = 0; return NULL; }
bool sv_read(const wchar_t* name, char* out, size_t cap) { size_t n = 0; char* s = fb_read(name, &n); if (!s) return false; snprintf(out, cap, "%s", s); free(s); return true; }
bool sv_write(const wchar_t* name, const void* b, size_t n) { return fb_write(name, b, n); }
uint32_t pt_color(uint32_t slot) { return slot ? 0xFF5CB8E8u : 0xFFE8B85Cu; }
bool pt_where(uint32_t s, uint32_t p, float* x, float* y) { (void)s; (void)p; (void)x; (void)y; return false; }
sg_result sg_net_get_info(sg_game* g, sg_net_info* o) { (void)g; o->role = g_role; o->local_slot = g_role == 2; o->player_count = g_role ? 2 : 1; return SG_OK; }
sg_result sg_net_player_info_get(sg_game* g, uint32_t slot, sg_net_player_info* o) { (void)g; if (slot > (g_role ? 1u : 0u)) return SG_ERROR; o->connected = 1; snprintf(o->name, sizeof o->name, "%s", slot ? "Bo" : "Ada"); return SG_OK; }
sg_result sg_net_app_send(sg_game* g, int32_t slot, const void* bytes, uint32_t len)
{
    (void)g; (void)slot;
    const uint8_t* m = bytes;
    if (m[1] == M_CHANGES) { g_sent_changes++; free(g_last); g_last = malloc(len); memcpy(g_last, m, len); }
    if (m[1] == M_ASKNEW) g_asked++;
    return SG_OK;
}
sg_result ow_send(sg_game* g, int32_t slot, const void* b, uint32_t len) { return sg_net_app_send(g, slot, b, len); }      /* (who is an owner: owners_test.c) */
int32_t sg_game_loading(sg_game* g, uint32_t* d, uint32_t* t) { (void)g; (void)d; (void)t; return g_loading; }
void sg_input_key(sg_game* g, uint32_t k, int down) { (void)g; (void)k; (void)down; }

static void check(bool ok, const char* what) { printf("%s %s\n", ok ? "ok  " : "FAIL", what); if (!ok) g_bad++; }
static void board(bool open) { sg_event e = { .type = 1117u, .a = open ? g_pause : 0, .c = 1u }; bd_event(&e, NULL, 1920, 1080); }
static void run(double secs, bool open)
{
    double end = now_s() + secs;
    MSG m;
    while (now_s() < end) {
        board(open);
        bd_frame((sg_game*)1, g_owner);
        while (PeekMessageW(&m, NULL, 0, 0, PM_REMOVE)) DispatchMessageW(&m);
        Sleep(15);
    }
}
static bool click(int what)
{
    if (B.w) { InvalidateRect(B.w, NULL, FALSE); UpdateWindow(B.w); }
    for (int i = B.areas - 1; i >= 0; i--) if (B.area[i].what == what) { RECT r = B.area[i].r; SendMessageW(B.w, WM_LBUTTONUP, 0, MAKELPARAM((r.left + r.right) / 2, (r.top + r.bottom) / 2)); return true; }
    return false;
}
static bool shows(int what) { B.fresh = false; InvalidateRect(B.w, NULL, FALSE); UpdateWindow(B.w); for (int i = 0; i < B.areas; i++) if (B.area[i].what == what) return true; return false; }
static void picture(const char* dir, const char* name)
{
    enum { W = 1920, H = 1080 };
    if (!dir) return;
    uint8_t* p = malloc(W * H * 4);
    memset(p, 90, W * H * 4);
    B.fresh = false;
    bd_picture(p, W, H);
    char path[600];
    snprintf(path, sizeof path, "%s/%s.bmp", dir, name);
    FILE* f = fopen(path, "wb");
    if (f) {
        BITMAPFILEHEADER h = { .bfType = 0x4D42, .bfSize = 54 + W * H * 4, .bfOffBits = 54 };
        BITMAPINFOHEADER i = { .biSize = 40, .biWidth = W, .biHeight = -H, .biPlanes = 1, .biBitCount = 32 };
        for (size_t k = 0; k < W * H; k++) { uint8_t t = p[k * 4]; p[k * 4] = p[k * 4 + 2]; p[k * 4 + 2] = t; }
        fwrite(&h, 14, 1, f); fwrite(&i, 40, 1, f); fwrite(p, W * H * 4, 1, f); fclose(f);
    }
    free(p);
}
static void line_picture(const char* dir, const char* name)
{
    RECT r;
    if (!dir || !L.w) return;
    GetClientRect(L.w, &r);
    HDC s = GetDC(L.w), dc = CreateCompatibleDC(s);
    BITMAPINFO bi = { .bmiHeader = { .biSize = 40, .biWidth = r.right, .biHeight = -r.bottom, .biPlanes = 1, .biBitCount = 32 } };
    void* bits = NULL;
    HBITMAP bm = CreateDIBSection(s, &bi, DIB_RGB_COLORS, &bits, NULL, 0);
    HGDIOBJ was = SelectObject(dc, bm);
    PrintWindow(L.w, dc, PW_CLIENTONLY);
    GdiFlush();
    char path[600];
    snprintf(path, sizeof path, "%s/%s.bmp", dir, name);
    FILE* f = fopen(path, "wb");
    if (f) { BITMAPFILEHEADER h = { .bfType = 0x4D42, .bfSize = 54 + (DWORD)(r.right * r.bottom * 4), .bfOffBits = 54 }; fwrite(&h, 14, 1, f); fwrite(&bi.bmiHeader, 40, 1, f); fwrite(bits, (size_t)r.right * r.bottom * 4, 1, f); fclose(f); }
    SelectObject(dc, was); DeleteObject(bm); DeleteDC(dc); ReleaseDC(L.w, s);
}
/* a list: `n` old entries, before them `extra` */
static void list(const char* extra, int n)
{
    static char s[200000];
    size_t k = (size_t)snprintf(s, sizeof s, "{ \"changes\": [ %s", extra);
    for (int i = 0; i < n; i++)
        k += (size_t)snprintf(s + k, sizeof s - k, "%s{ \"id\": \"old-%d\", \"time\": \"2026-01-%02d 12:%02d:00\", \"version\": \"%d\", \"how\": \"%s\", \"items\": [ \"The first thing of number %d\", \"A second one, which is so long that it doesn't fit into one line: it tells of doors, of lamps, of what lies on the ground and of who may pick it up, of the bell in the hall and of what happens when nobody hears it, and then it goes on for a while\" ] }",
                              i || extra[0] ? ", " : "", i, 28 - i % 28, i % 60, 40 - i / 2, i % 3 ? "running" : "restart", i);
    snprintf(s + k, sizeof s - k, " ] }");
    fb_write(L"changelog.json", s, strlen(s));
}
#define ONE "{ \"id\": \"n-1\", \"time\": \"2026-02-01 20:15:00\", \"version\": \"41\", \"how\": \"running\", \"items\": [ \"What is held stays in the hand while running. And more of it\" ] }"
#define TWO "{ \"id\": \"n-2\", \"time\": \"2026-02-01 21:30:00\", \"version\": \"42\", \"how\": \"restart\", \"items\": [ \"All bosses have a rule of their own\", \"\xC3\x95pi \xC3\xB6ine valgus \xE2\x80\x94 letters of other languages\", \"An arrow shows the way\" ] }, "

int main(int argc, char** argv)
{
    const char* dir = argc > 1 ? argv[1] : NULL;
    wchar_t tmp[MAX_PATH];
    HDESK d = CreateDesktopW(L"sgpu-board-test", NULL, NULL, 0, GENERIC_ALL, NULL);
    if (!d || !SetThreadDesktop(d)) { printf("FAIL no desktop of its own\n"); return 1; }
    GetTempPathW(MAX_PATH, tmp);
    _snwprintf(g_dir, MAX_PATH, L"%lssgpu-board-%lu", tmp, GetCurrentProcessId());
    CreateDirectoryW(g_dir, NULL);
    WNDCLASSW k = { .lpfnWndProc = DefWindowProcW, .hInstance = GetModuleHandleW(NULL), .lpszClassName = L"Owner" };
    RegisterClassW(&k);
    g_owner = CreateWindowExW(0, L"Owner", L"", WS_POPUP | WS_VISIBLE, 0, 0, 1920, 1080, NULL, NULL, k.hInstance, NULL);
    static const char tasks[] = "{ \"tasks\": [ { \"id\": \"t1\", \"title\": \"A door that opens\", \"who\": \"ada\", \"state\": \"review\" }, { \"id\": \"t2\", \"title\": \"A lamp\", \"who\": \"bo\", \"state\": \"review\" } ], "
        "\"people\": { \"ada\": { \"name\": \"Adam\", \"players\": [ \"Ada\" ] }, \"bo\": { \"name\": \"Bert\", \"players\": [ \"Bo\" ] } } }";
    fb_write(L"board.json", tasks, sizeof tasks - 1);

    /* no file, an empty list: nothing anywhere */
    g_role = 1; g_pause = 1;
    run(1.3, true);
    check(B.shown && !shows(44), "without a file there is no button");
    fb_write(L"changelog.json", "{ \"changes\": [] }", strlen("{ \"changes\": [] }"));
    run(1.3, true);
    check(!shows(44) && !B.tells, "nor with an empty one");
    run(0.1, false);

    /* something comes in while one plays; while the game still loads the line waits */
    g_loading = 1;
    list(ONE, 3);
    run(1.5, false);
    check(B.changes == 4 && !L.at, "while the game loads the line waits");
    g_loading = 0;
    run(0.2, false);
    check(L.at && IsWindowVisible(L.w) && !strcmp(L.name, "New") && !strcmp(L.text, "What is held stays in the hand while running."), "then it says the first sentence");
    line_picture(dir, "line-one");
    check(g_sent_changes >= 1, "the guests are told at once");
    double at = L.at;
    run(1.3, false);
    check(L.at == at, "once, not again and again");

    /* the board: a dot, the page, seen after a moment */
    g_pause = 2;
    run(0.3, true);
    check(shows(44) && new_ones(B.known) == 4 && B.tasks == 2, "the button is there, with a dot");
    for (int i = 0; i < B.areas; i++) if (B.area[i].what == 44) check(B.area[i].r.left > U(236) && B.area[i].r.right < U(500), "it stands beside the title, where nothing covers it");
    int whose = 0, low = 0;
    for (int i = 0; i < B.areas; i++) { if (B.area[i].what == 30 && B.area[i].n >= 100) whose++; if (B.area[i].what == 43) low = B.area[i].r.right; }
    check(whose == 2 && low < U(1680), "and whom something waits for is still there, for both, with the search behind it");
    picture(dir, "columns-dot");
    check(click(44) && B.news && B.page.kind == 3, "a click opens the page");
    run(0.2, true);
    picture(dir, "page");
    check(new_ones(B.known) == 4 && new_ones(B.before) == 4, "a glance alone doesn't count");
    run(2.4, true);
    char seen[60] = "";
    check(sv_read(NEWS_SEEN, seen, sizeof seen) && !strcmp(seen, "n-1") && new_ones(B.known) == 0, "after a moment it is seen, and written down");
    check(new_ones(B.before) == 4, "what was new stays marked while the page is open");
    char where[120];
    bd_where(where, sizeof where);
    check(!strcmp(where, "F7, what's new"), "a note says where one was");
    check(go_back() && !B.news && B.page.kind == 0 && !go_back(), "back to the columns");
    run(0.1, true);
    picture(dir, "columns-seen");

    /* a file that is just being written changes nothing */
    fb_write(L"changelog.json", "{ \"changes\": [ { \"id\": \"n-9\", ", 31);
    run(1.3, true);
    check(B.changes == 4 && !B.why[0], "half a file changes nothing");

    /* with a restart, several things; the board is closed again */
    run(0.1, false);
    L.at = 0;
    list(TWO ONE, 58);
    run(1.4, false);
    check(B.changes == 60 && !strcmp(L.name, "New in version 42") && strstr(L.text, "All bosses have a rule of their own") && strstr(L.text, "(and 2 more)"), "an update with a restart: its version, and how many more");
    line_picture(dir, "line-restart");

    bd_line("Saved", "a camera that shows the whole map and does not follow the player, only in the larger ones it moves a little so that nobody sees what is outside of it, and one can go back to the old one", L"", 1.0);
    run(0.3, false);
    check(IsWindowVisible(L.w) && !strcmp(L.name, "Saved") && strlen(L.text) < 160 && strstr(L.text, "..."), "a line of somebody else's: its first words");
    line_picture(dir, "line-saved");
    run(1.0, false);
    check(!IsWindowVisible(L.w), "for as long as they said");

    /* the long list: it scrolls to its end and not further */
    g_pause = 3;
    run(0.2, true);
    click(44);
    run(0.2, true);
    picture(dir, "long-top");
    RECT r;
    GetWindowRect(B.w, &r);
    for (int i = 0; i < 200; i++) SendMessageW(B.w, WM_MOUSEWHEEL, MAKEWPARAM(0, (WORD)-120), MAKELPARAM(r.left + 900, r.top + 500));
    run(0.1, true);
    check(B.limit[4] > 1080 && gone_up(4) == B.limit[4], "the page scrolls to its end");
    picture(dir, "long-end");
    int end = B.page.scroll[4];
    SendMessageW(B.w, WM_MOUSEWHEEL, MAKEWPARAM(0, 120), MAKELPARAM(r.left + 900, r.top + 500));
    check(B.page.scroll[4] < end, "and back at once");

    /* a guest: it asks when it has come in, gets the whole list, and is told of the newest; the host's page is its page */
    uint8_t* sent = (uint8_t*)g_last;
    size_t len = 4 + strlen((char*)sent + 4) + 1;
    run(0.1, false);
    B.changes = 0; B.known[0] = 0; B.said_of[0] = 0; B.tells = false; B.news = false; B.asked_at = 0; memset(&B.page, 0, sizeof B.page); L.at = 0;
    g_role = 2; g_asked = 0;
    run(1.3, false);
    check(g_asked == 1, "a guest asks for it");
    bd_message((sg_game*)1, 0, sent, (uint32_t)len);
    run(3.6, false);
    check(B.changes == 60 && g_asked == 1, "gets all of it, and doesn't ask again");
    check(!strcmp(B.c[0].items, "All bosses have a rule of their own\n\xC3\x95pi \xC3\xB6ine valgus \xE2\x80\x94 letters of other languages\nAn arrow shows the way") && B.c[0].restart && !strcmp(B.c[1].version, "41"), "word for word");
    check(!strcmp(L.name, "New in version 42"), "and is told what has come");
    g_pause = 4;
    run(0.1, true);
    page to = { .pause = 4, .kind = 3 };
    char* s = page_json(&to, 0, 0);
    uint8_t* m = calloc(1, 5 + strlen(s));
    m[0] = BD_MESSAGE; m[1] = M_PAGE; memcpy(m + 4, s, strlen(s) + 1);
    bd_message((sg_game*)1, 0, m, (uint32_t)(5 + strlen(s)));
    check(B.news, "when the host opens the page it is open here, too");
    printf(g_bad ? "%d FAILED\n" : "board: ALL PASSED\n", g_bad);
    return g_bad ? 1 : 0;
}
