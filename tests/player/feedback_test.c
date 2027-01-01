/* The notes (src/player/feedback.c) without a game: its window on a desktop nobody sees, a host and a guest that are only pretended.
 * run.mjs builds and runs it. What a note says must be what was written in that very window, and each note must be in the file once. */
#include "../../src/player/feedback.c"

static int g_role, g_bad, g_pressed[2];
static uint32_t g_slot;
static struct { uint8_t* m; uint32_t len; } g_out[4000];      /* what was sent */
static int g_outs;
static HWND g_owner;

const char* sg_game_name(sg_game* g) { (void)g; return "Test"; }
int32_t sg_game_project_value(sg_game* g, const char* k, char* o, uint32_t n) { (void)g; (void)k; (void)o; (void)n; return 0; }
void sg_input_key(sg_game* g, uint32_t k, int down) { (void)g; if (down && k >= 240 && k < 242) g_pressed[k - 240]++; }
const char* sg_last_error(void) { return ""; }
sg_result sg_net_app_send(sg_game* g, int32_t slot, const void* b, uint32_t len) { (void)g; (void)slot; if (g_outs < 4000) { g_out[g_outs].m = malloc(len); memcpy(g_out[g_outs].m, b, len); g_out[g_outs++].len = len; } return SG_OK; }
sg_result ow_send(sg_game* g, int32_t slot, const void* b, uint32_t len) { return sg_net_app_send(g, slot, b, len); }      /* (who is an owner: owners_test.c) */
sg_result sg_net_get_info(sg_game* g, sg_net_info* o) { (void)g; o->role = g_role; o->state = SG_NET_STATE_CONNECTED; o->local_slot = g_slot; return SG_OK; }
sg_result sg_net_player_info_get(sg_game* g, uint32_t s, sg_net_player_info* o) { (void)g; if (s > 1) return SG_ERROR; o->connected = 1; snprintf(o->name, sizeof o->name, "%s", s ? "Bo" : "Ada"); return SG_OK; }
sg_result sg_view_read_pixels(sg_view* v, void* p, size_t n) { (void)v; memset(p, 120, n); return SG_OK; }
bool bd_picture(uint8_t* p, uint32_t w, uint32_t h) { (void)p; (void)w; (void)h; return false; }
static int g_lines; static char g_line[300];
void bd_line(const char* name, const char* words, const wchar_t* foot, double secs) { (void)foot; (void)secs; g_lines++; snprintf(g_line, sizeof g_line, "%s: %s", name, words); }
void bd_where(char* o, size_t n) { (void)n; o[0] = 0; }
void signal_set(sg_game* g, uint32_t k, bool on) { (void)g; (void)k; (void)on; }

static void check(bool ok, const char* what) { printf("%s %s\n", ok ? "ok  " : "FAIL", what); if (!ok) g_bad++; }
static void tell(uint32_t type, uint32_t a, uint32_t b, uint32_t c, float x, float y, float z, float w) { sg_event e = { .type = type, .a = a, .b = b, .c = c, .x = x, .y = y, .z = z, .w = w }; fb_event(&e, (sg_view*)1, 320, 180); }
static void run(double secs)
{
    MSG m;
    for (double end = now_s() + secs; now_s() < end; Sleep(10)) { fb_frame(); while (PeekMessageW(&m, NULL, 0, 0, PM_REMOVE)) { TranslateMessage(&m); DispatchMessageW(&m); } }
}
static void fields(void) { for (uint32_t s = 0; s < 2; s++) tell(1143u, s, s == g_slot, 0, 0.1f, 0.2f + 0.3f * (float)s, 0.5f, 0.2f); }
static void open_it(uint32_t number, bool picture) { tell(1140u, number, g_slot, picture, 0, 0, 0, 0); run(0.05); tell(1142u, 0, 0, 0, 0, 0, 0, 0); fields(); run(0.08); fields(); run(0.05); }
static void close_it(void) { tell(1145u, 0, 0, 0, 0, 0, 0, 0); run(0.1); }
static void type(const char* s) { for (; *s; s++) SendMessageW(fb.edit[g_slot], WM_CHAR, (WPARAM)*s, 1); run(0.2); }
static void shown(char* out, size_t cap) { wchar_t w[1200] = L""; if (fb.edit[g_slot]) GetWindowTextW(fb.edit[g_slot], w, 1200); WideCharToMultiByte(CP_UTF8, 0, w, -1, out, (int)cap, NULL, NULL); }
static int in_file(const char* words)
{
    size_t n = 0;
    char* s = fb_read(L"feedback.json", &n);
    int k = 0;
    for (const char* p = s; p && (p = strstr(p, words)); p += strlen(words)) k++;
    free(s);
    return k;
}

int main(void)
{
    wchar_t tmp[MAX_PATH], dir[MAX_PATH];
    HDESK d = CreateDesktopW(L"sgpu-feedback-test", NULL, NULL, 0, GENERIC_ALL, NULL);
    if (!d || !SetThreadDesktop(d)) { printf("FAIL no desktop of its own\n"); return 1; }
    GetTempPathW(MAX_PATH, tmp);
    _snwprintf(dir, MAX_PATH, L"%lssgpu-feedback-%lu", tmp, GetCurrentProcessId());
    CreateDirectoryW(dir, NULL);
    SetEnvironmentVariableW(L"SGPU_FEEDBACK_DIR", dir);
    char put[MAX_PATH * 3 + 30];
    WideCharToMultiByte(CP_UTF8, 0, dir, -1, put, MAX_PATH * 3, NULL, NULL);
    _putenv_s("SGPU_FEEDBACK_DIR", put);
    WNDCLASSW k = { .lpfnWndProc = DefWindowProcW, .hInstance = GetModuleHandleW(NULL), .lpszClassName = L"Owner" };
    RegisterClassW(&k);
    g_owner = CreateWindowExW(0, L"Owner", L"", WS_POPUP | WS_VISIBLE, 0, 0, 1280, 720, NULL, NULL, k.hInstance, NULL);
    char s[4000];

    /* the host: one note, then windows in which nothing is written */
    g_role = 1; g_slot = 0;
    fb_init((sg_game*)1, g_owner, ".");
    check(fb.on, "it runs");
    open_it(1, false); type("the first words"); shown(s, sizeof s);
    check(!strcmp(s, "the first words"), "what is typed stands there");
    check(in_file("the first words") == 0, "nothing is in the file while the window is open");
    close_it(); run(0.2);
    check(in_file("the first words") == 1, "closed: the note is there once");
    check(g_lines == 1 && !strcmp(g_line, "Saved: the first words"), "and who wrote it reads that it is saved");
    open_it(2, false); shown(s, sizeof s);
    check(!s[0] && !fb.mine[0] && !fb.texts[0][0], "the next window begins empty");
    run(1.3); close_it(); run(0.3);
    check(in_file("the first words") == 1, "and nothing written in it leaves nothing");
    check(g_lines == 1, "nor says anything");
    open_it(3, false); type("thrown away again"); tell(1146u, 1, 0, 0, 0, 0, 0, 0); close_it(); run(0.3);
    check(g_lines == 1 && !in_file("thrown away again"), "what was thrown away isn't saved, and nobody says so");

    /* the course of the evening: an update goes in while the window is open, so the game tells the same pause again; then the game goes on, and F6 at once */
    open_it(6, false); type("a camera of its own");
    tell(1140u, 6, 0, 0, 0, 0, 0, 0); run(0.05); fields(); run(0.1); shown(s, sizeof s);
    check(!strcmp(s, "a camera of its own"), "the same pause opened twice: nothing written is lost");
    fields(); tell(1145u, 0, 0, 0, 0, 0, 0, 0); fields();                             /* (a field told of a moment after it closed) */
    tell(1140u, 7, 0, 0, 0, 0, 0, 0); fields(); run(0.2); fields(); run(0.2); shown(s, sizeof s);
    check(!s[0] && !fb.mine[0], "a new pause in the same moment: empty");
    run(1.2); close_it(); run(0.3);
    check(in_file("a camera of its own") == 1, "once in the file");
    tell(1140u, 8, 0, 0, 0, 0, 0, 0); run(0.1); fields(); run(0.1); type("not closed before the next");
    tell(1140u, 9, 0, 0, 0, 0, 0, 0); run(0.1); fields(); run(0.2); shown(s, sizeof s);
    check(!s[0], "a new pause before the old one was closed: empty, too");
    run(0.3); close_it(); run(0.3);
    check(in_file("not closed before the next") == 1, "the words of the old one are kept, once");

    /* the guest's words come over the network, again every second, some of them late */
    open_it(10, false);
    const char* words = "candles in the corners";
    uint8_t m[200] = { 1, 1, 0, 0, 10, 0, 0, 0 };
    memcpy(m + 8, words, strlen(words));
    for (int i = 0; i < 3; i++) { fb_message(1, m, 8 + (uint32_t)strlen(words)); run(0.1); }
    close_it();
    fb_message(1, m, 8 + (uint32_t)strlen(words)); run(0.3);
    check(in_file(words) == 1, "a guest's note: once");
    int five = 0;
    for (int i = 0; i < g_outs; i++) five += g_out[i].m[0] == 5 && g_out[i].m[1] == 1 && g_out[i].m[4] == 10;
    check(five == 1, "and the guest is told that it is in the file, once");
    open_it(11, false);
    fb_message(1, m, 8 + (uint32_t)strlen(words)); run(0.3); shown(s, sizeof s);
    check(!fb.texts[1][0], "what comes late from the last pause isn't in this one");
    close_it(); run(0.3);
    check(in_file(words) == 1, "nor in the file again");

    /* the same words again: the same note. It keeps its number and takes the picture; short words may be meant twice */
    #define LONG "a long sentence about the lamps in that hall, so long that nobody writes it twice"
    open_it(12, false); type(LONG); close_it(); run(0.2);
    open_it(13, false); type(LONG); run(0.1); tell(1144u, 1, 0, 0, 0, 0, 0, 0); run(0.1); close_it(); run(0.3);
    size_t n = 0;
    char* f = fb_read(L"feedback.json", &n);
    char id12[80], id13[80];
    snprintf(id12, sizeof id12, "%s-12-1", fb.session); snprintf(id13, sizeof id13, "%s-13-1", fb.session);
    check(in_file(LONG) == 1 && strstr(f, id12) && !strstr(f, id13), "the same words again: one note, the first one's number");
    const char* note = strstr(f, id12);
    check(note && strstr(note, "\"again\": \"") && strstr(note, "\"picture\": \"") && strstr(note, ".jpg"), "with the picture of the second, and when it was said again");
    free(f);
    open_it(14, false); type("still too easy"); close_it(); run(0.2);
    open_it(15, false); type("still too easy"); close_it(); run(0.3);
    check(in_file("still too easy") == 2, "a few words may be meant twice");
    fb_stop();

    /* the guest's own side: what it sends for a pause is what was written in that pause */
    memset(&fb, 0, sizeof fb);
    g_role = 2; g_slot = 1; g_outs = 0;
    fb_init((sg_game*)1, g_owner, ".");
    open_it(20, false); type("from the guest"); run(1.2); close_it();
    g_lines = 0;
    uint8_t saved[8] = { 5, 1, 0, 0, 20, 0, 0, 0 };
    fb_message(0, saved, 8);
    check(g_lines == 1 && !strcmp(g_line, "Saved: from the guest"), "the guest reads it when the host says so");
    open_it(21, false); shown(s, sizeof s);
    check(!s[0], "a guest's next window begins empty");
    fb_message(0, saved, 8);
    check(g_lines == 1, "not over the next window");
    run(1.3); close_it();
    int with = 0, wrong = 0;
    for (int i = 0; i < g_outs; i++) if (g_out[i].m[0] == 1) { bool has = g_out[i].len > 8 && !memcmp(g_out[i].m + 8, "from the guest", 14); with += has && g_out[i].m[4] == 20; wrong += g_out[i].m[4] == 21 && g_out[i].len > 8; }
    check(with > 0 && !wrong, "and it sends the old words for the old pause only");
    printf(g_bad ? "%d FAILED\n" : "feedback: ALL PASSED\n", g_bad);
    return g_bad ? 1 : 0;
}
