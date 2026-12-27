/* meet_test.c — who is remembered, and one window of a game on a PC. Run by run.mjs. */
#include <windows.h>
#include <stdio.h>
#include <string.h>
#include "sgpu.h"
static sg_net_friend told[8];
static uint32_t told_count, told_machine;
static double told_wait;
static sg_net_info info;
static sg_net_player_info player[8];
sg_result sg_net_get_info(sg_game* g, sg_net_info* o) { (void)g; *o = info; return SG_OK; }
sg_result sg_net_player_info_get(sg_game* g, uint32_t s, sg_net_player_info* o) { (void)g; *o = player[s]; return SG_OK; }
void sg_net_set_friends(sg_game* g, const sg_net_friend* f, uint32_t n) { (void)g; memcpy(told, f, n * sizeof *f); told_count = n; }
void sg_net_set_machine(sg_game* g, uint32_t n) { (void)g; told_machine = n; }
void sg_net_set_join_wait(sg_game* g, double s) { (void)g; told_wait = s; }
void sg_net_set_name(sg_game* g, const char* n) { (void)g; (void)n; }
int32_t sg_json_value(const char* j, const char* p, char* o, uint32_t c) { (void)j; (void)p; (void)o; (void)c; return 0; }
int32_t sg_game_project_value(sg_game* g, const char* p, char* o, uint32_t c) { (void)g; (void)p; (void)o; (void)c; return 0; }
sg_result sg_game_initialize_component_value(sg_game* g, uint32_t e, const char* t, uint32_t o, const char* f, const char* v) { (void)g; (void)e; (void)t; (void)o; (void)f; (void)v; return SG_OK; }
const char* sg_last_error(void) { return ""; }
#include "../../src/player/saves.c"
#define wide wide_
#include "../../src/player/meet.c"
static int bad;
static void check(const char* what, bool ok) { printf("%s %s\n", ok ? "ok  " : "FAIL", what); bad += !ok; }
static void frame(void) { Sleep(1010); mt_frame(NULL); }
static void seat(int s, const char* name, const char* address, uint32_t generation) { memset(&player[s], 0, sizeof player[s]); player[s].connected = 1; player[s].generation = generation; snprintf(player[s].name, 32, "%s", name); snprintf(player[s].address, 64, "%s", address); }

int main(int argc, char** argv)
{
    char dir[600];
    if (argc > 1 && !strcmp(argv[1], "--second")) {       /* another program of the same game */
        sv_open(".", false);
        ULONGLONG t = GetTickCount64();
        bool in = mt_alone(false, argc > 2);
        printf("%d %llu\n", in, (unsigned long long)(GetTickCount64() - t));
        return 0;
    }
    snprintf(dir, sizeof dir, "%s\\sgpu-meet-%lu", getenv("TEMP"), GetCurrentProcessId());
    SetEnvironmentVariableA("SGPU_SAVE_DIR", dir); _putenv_s("SGPU_SAVE_DIR", dir);
    sv_open(".", false);
    check("nobody else has it open", mt_alone(false, false));
    check("a first start hasn't broken off", !mt_broke_off());
    mt_open(NULL, 20);
    uint32_t machine = told_machine;
    check("a number of its own, nobody known yet", machine && !told_count && told_wait == 20);

    /* a guest remembers its host, once */
    info = (sg_net_info){ .size = sizeof info, .role = 2, .state = SG_NET_STATE_CONNECTING };
    snprintf(info.address, sizeof info.address, "100.64.0.2:27015");
    seat(0, "Ada", "", 1);
    frame();
    check("not before one is in", !told_count);
    info.state = SG_NET_STATE_CONNECTED;
    frame();
    check("the host is remembered", told_count == 1 && !strcmp(told[0].name, "Ada") && !strcmp(told[0].address, "100.64.0.2:27015"));
    info.role = 0; frame();
    /* a host remembers its guests, by the port their own game would answer on; loopback, Steam and nameless ones not */
    info = (sg_net_info){ .size = sizeof info, .role = 1, .state = SG_NET_STATE_CONNECTED };
    snprintf(info.address, sizeof info.address, "192.168.1.9:27016");
    seat(1, "J\xC3\xB5mm\tx", "192.168.1.7:51234", 1); seat(2, "Self", "127.0.0.1:5000", 1); seat(3, "", "192.168.1.8:1", 1); seat(4, "Steamy", "", 1);
    frame();
    check("guests are remembered, the newest first", told_count == 2 && !strcmp(told[0].name, "J\xC3\xB5mm x") && !strcmp(told[0].address, "192.168.1.7:27016") && !strcmp(told[1].name, "Ada"));
    seat(1, "Ada", "100.64.0.2:4444", 2);
    frame();
    check("who comes again moves up and isn't there twice", told_count == 2 && !strcmp(told[0].name, "Ada") && !strcmp(told[0].address, "100.64.0.2:27016"));
    for (uint32_t i = 0; i < 9; i++) { char n[8], a[32]; snprintf(n, 8, "p%u", i); snprintf(a, 32, "10.0.0.%u:1", i + 1); seat(1, n, a, 10 + i); frame(); }
    check("eight at most, the oldest go", told_count == 8 && !strcmp(told[0].name, "p8") && !strcmp(told[7].name, "p1"));
    g_count = 0; told_count = 0; told_machine = 0;
    mt_open(NULL, 0);
    check("all of it is there at the next start", told_count == 8 && !strcmp(told[0].name, "p8") && told_machine == machine);

    /* a second program: it finds the window, and ends */
    char exe[600], line[1300], out[100] = "";
    GetModuleFileNameA(NULL, exe, sizeof exe);
    WNDCLASSW wc = { .lpfnWndProc = DefWindowProcW, .hInstance = GetModuleHandleW(NULL), .lpszClassName = L"MeetTest" };
    RegisterClassW(&wc);
    HWND h = CreateWindowExW(WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE, L"MeetTest", L"meet", WS_POPUP, -300, -300, 20, 20, NULL, NULL, wc.hInstance, NULL);
    mt_window(h);
    ShowWindow(h, SW_SHOWNOACTIVATE);
    for (int part = 0; part < 3; part++) {
        snprintf(line, sizeof line, "\"\"%s\" --second%s\"", exe, part == 1 ? " anew" : "");
        if (part == 1) { ReleaseMutex(g_one); }                                   /* (the one before has ended) */
        FILE* p = _popen(line, "r");
        for (ULONGLONG t = GetTickCount64(); p && GetTickCount64() - t < 1500; Sleep(5)) { MSG m; while (PeekMessageW(&m, NULL, 0, 0, PM_REMOVE)) DispatchMessageW(&m); }
        if (p) { while (fgets(line, sizeof line, p)) if (line[0] == '0' || line[0] == '1') snprintf(out, sizeof out, "%s", line); _pclose(p); }
        int in = -1, ms = 0;
        sscanf(out, "%d %d", &in, &ms);
        if (part == 0) check("a second start ends at once and leaves the first one", in == 0 && ms < 1500);
        if (part == 1) { check("one that was started by the old program goes on", in == 1); WaitForSingleObject(g_one, 1000); }
        if (part == 2) check("and again", in == 0);
    }
    DestroyWindow(h);
    char t[8];
    check("running.txt stands while it runs", sv_read(L"running.txt", t, sizeof t));
    mt_close();
    check("and goes when it is closed", !sv_read(L"running.txt", t, sizeof t));
    snprintf(line, sizeof line, "rmdir /s /q \"%s\"", dir); system(line);
    printf(bad ? "MEET TEST FAILED (%d)\n" : "MEET TEST PASSED\n", bad);
    return bad != 0;
}
