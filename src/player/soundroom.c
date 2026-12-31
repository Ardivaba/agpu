/* soundroom.c — the sound room on Windows. The room itself (the page, the sounds, ElevenLabs) is tools/soundroom/server.mjs, a program of
   its own for Node, which this one starts and which ends with it. The Mac player shows the page inside its window; here the browser does, so the two
   talk through the helper's standard input and output, a line at a time:

     to it      {"now":s,"live":bool,"list":[{"sound","flags","from","to","volume","pitch"}...]}      what was played (sg_game_sounds_heard)
                {"hidden":true}                                                                        F10 once more: the game goes on
     from it    SOUNDROOM http://127.0.0.1:PORT/?t=SECRET      it is up; nothing but an address on this PC is ever opened
                PLAYER ready | close | gone | live 0 or 1      a page is there; "Back to the game"; the last page was closed; the game goes on or stands still
                PLAYER swap N FILE                             sound N of the list comes from this file from its next play on
                anything else goes into the log

   While it is open the game stands still, unless somebody else is in it. Nothing here waits: a thread reads, another one writes, and what isn't
   written yet is replaced by what is newer.

   In a finished game (a pack: soundroom/ beside this program) nothing of the game's own files is touched: what is made lies in "made sounds" beside the
   feedback, and is put in again at every start (own_sounds). There the room is only offered where it can do something: with Node and the user's own
   key for ElevenLabs on this PC. Whether there is one is asked for by its name; nothing here reads it. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdarg.h>
#include "soundroom.h"
#include "feedback.h"
#include <shellapi.h>

#define SR_LINES 64
#define SR_LINE  1600
#define SR_HEARD 512

static struct {
    sg_game* game;
    HWND     hwnd;
    wchar_t  project[1100], script[1100];
    const char* lacks;
    bool     packed, may;                         /* a finished game; there: Node and a key are on this PC */
    bool     sounds, open, live, ready, page;     /* page: one is open in the browser */
    char     url[256];
    HANDLE   process, in, out, reader, writer, wake;
    CRITICAL_SECTION lock;
    bool     locked, over;                        /* over: the threads shall end */
    char     line[SR_LINES][SR_LINE];             /* what it said and nobody has looked at yet */
    unsigned said, seen;
    char*    next;                                /* what it is to be told next */
    double   told;
} R;

static double now_s(void) { static LARGE_INTEGER f; LARGE_INTEGER t; if (!f.QuadPart) QueryPerformanceFrequency(&f); QueryPerformanceCounter(&t); return (double)t.QuadPart / (double)f.QuadPart; }

/* one line to the player, without stopping the game for it */
static DWORD WINAPI box(void* text) { MessageBoxW(NULL, text, L"Sound room", MB_OK | MB_ICONINFORMATION | MB_SETFOREGROUND | MB_TOPMOST); free(text); return 0; }
static void tell(const wchar_t* text)
{
    printf("[info] sound room: %ls\n", text);
    if (!R.hwnd) return;
    wchar_t* own = _wcsdup(text);
    HANDLE t = own ? CreateThread(NULL, 0, box, own, 0, NULL) : NULL;
    if (t) CloseHandle(t); else free(own);
}

/* ---- its standard output */
static void take_line(const char* s)
{
    EnterCriticalSection(&R.lock);
    if (R.said - R.seen < SR_LINES) snprintf(R.line[R.said++ % SR_LINES], SR_LINE, "%s", s);
    LeaveCriticalSection(&R.lock);
}
static DWORD WINAPI reads(void* arg)
{
    HANDLE out = arg;
    char part[2048], line[SR_LINE];
    size_t n = 0;
    DWORD got;
    while (ReadFile(out, part, sizeof part, &got, NULL) && got)
        for (DWORD i = 0; i < got; i++) {
            if (part[i] == '\r') continue;
            if (part[i] != '\n') { if (n < sizeof line - 1) line[n++] = part[i]; continue; }
            line[n] = 0;
            if (n) take_line(line);
            n = 0;
        }
    take_line("PLAYER ended");
    return 0;
}

/* ---- its standard input */
static DWORD WINAPI writes(void* arg)
{
    HANDLE in = arg;
    for (;;) {
        WaitForSingleObject(R.wake, INFINITE);
        EnterCriticalSection(&R.lock);
        char* s = R.next;
        bool over = R.over;
        R.next = NULL;
        LeaveCriticalSection(&R.lock);
        if (over) { free(s); return 0; }
        DWORD done, n = s ? (DWORD)strlen(s) : 0;
        for (DWORD at = 0; at < n; at += done) if (!WriteFile(in, s + at, n - at, &done, NULL) || !done) break;
        free(s);
    }
}
static void say_to(char* s)      /* (takes it) */
{
    if (!R.process || !s) { free(s); return; }
    EnterCriticalSection(&R.lock);
    free(R.next);
    R.next = s;
    LeaveCriticalSection(&R.lock);
    SetEvent(R.wake);
}
static void tell_heard(void)
{
    static sg_heard h[SR_HEARD];
    double now = 0;
    uint32_t n = sg_game_sounds_heard(R.game, 30.0, h, SR_HEARD, &now);
    size_t cap = 96 + (size_t)n * 160, at;
    char* s = malloc(cap);
    if (!s) return;
    at = (size_t)snprintf(s, cap, "{\"now\":%.3f,\"live\":%s,\"list\":[", now, R.live ? "true" : "false");
    for (uint32_t i = 0; i < n; i++)
        at += (size_t)snprintf(s + at, cap - at, "%s{\"sound\":%u,\"flags\":%u,\"from\":%.3f,\"to\":%.3f,\"volume\":%.3f,\"pitch\":%.3f}", i ? "," : "", h[i].sound, h[i].flags, h[i].from, h[i].to, h[i].volume, h[i].pitch);
    snprintf(s + at, cap - at, "]}\n");
    say_to(s);
    R.told = now_s();
}

static void set_live(bool live)
{
    R.live = live;
    sg_game_set_suspended(R.game, R.open && !live);
}

/* ---- the helper */
static void stop_server(void)
{
    if (!R.process) return;
    EnterCriticalSection(&R.lock);
    R.over = true;
    LeaveCriticalSection(&R.lock);
    SetEvent(R.wake);
    CancelSynchronousIo(R.writer);                                         /* (it doesn't read any more: then this one would write for ever) */
    if (WaitForSingleObject(R.writer, 1000) != WAIT_OBJECT_0) TerminateThread(R.writer, 0);
    CloseHandle(R.in);                                                      /* it ends when its input does */
    if (WaitForSingleObject(R.process, 700) != WAIT_OBJECT_0) TerminateProcess(R.process, 0);
    CancelSynchronousIo(R.reader);
    if (WaitForSingleObject(R.reader, 1000) != WAIT_OBJECT_0) TerminateThread(R.reader, 0);
    CloseHandle(R.reader); CloseHandle(R.writer); CloseHandle(R.out); CloseHandle(R.process); CloseHandle(R.wake);
    free(R.next);
    R.next = NULL;
    R.process = R.in = R.out = R.reader = R.writer = R.wake = NULL;
    R.over = R.ready = R.page = false;
    R.url[0] = 0;
    R.said = R.seen = 0;
}

static bool find_node(wchar_t node[MAX_PATH])
{
    wchar_t* name;
    if (SearchPathW(NULL, L"node.exe", NULL, MAX_PATH, node, &name)) return true;
    ExpandEnvironmentStringsW(L"%ProgramFiles%\\nodejs\\node.exe", node, MAX_PATH);
    return GetFileAttributesW(node) != INVALID_FILE_ATTRIBUTES;
}
/* is there a key of the user's for ElevenLabs? (tools/soundroom/server.mjs says where; only that it is there, never what it is) */
static bool has_key(void)
{
    if (GetEnvironmentVariableW(L"ELEVENLABS_API_KEY", NULL, 0) > 1) return true;
    char name[200] = "", slug[200];
    size_t n = 0;
    sg_game_project_value(R.game, "info.name", name, sizeof name);
    name[strcspn(name, ",")] = 0;
    for (const char* c = name; *c && n < sizeof slug - 1; c++) {
        const char k = *c >= 'A' && *c <= 'Z' ? (char)(*c + 32) : *c;
        if ((k >= 'a' && k <= 'z') || (k >= '0' && k <= '9')) slug[n++] = k;
        else if (!n || slug[n - 1] != '-') slug[n++] = '-';
    }
    slug[n] = 0;
    wchar_t raw[400], file[700];
    _snwprintf(raw, 400, L"%%USERPROFILE%%\\.config\\%hs\\elevenlabs.key", slug);
    raw[399] = 0;
    const DWORD k = ExpandEnvironmentStringsW(raw, file, 700);
    return n && k && k < 700 && GetFileAttributesW(file) != INVALID_FILE_ATTRIBUTES;
}
/* what somebody has made here takes the place of the game's own, from the start on. Is the game's file another one by now (its size), the game's counts */
static void own_sounds(void)
{
    size_t n = 0;
    char* s = fb_read(L"made sounds\\swaps.txt", &n);
    if (!s) return;
    int put = 0, newer = 0;
    for (char *line = s, *next; line && *line; line = next) {
        next = strchr(line, '\n');
        if (next) *next++ = 0;
        char *size = strchr(line, '\t'), *file = size ? strchr(size + 1, '\t') : NULL;
        if (!file) continue;
        *size++ = 0; *file++ = 0;
        file[strcspn(file, "\r")] = 0;
        for (uint32_t i = 0; i < 4096; i++) {
            char key[64], v[600], stem[600];
            snprintf(key, sizeof key, "sgpu.events.sounds.%u", i);
            if (!sg_game_project_value(R.game, key, v, sizeof v)) break;
            const char* base = v;
            for (const char* c = v; *c; c++) if (*c == '/' || *c == '\\') base = c + 1;
            snprintf(stem, sizeof stem, "%s", base);
            char* dot = strrchr(stem, '.');
            if (dot) *dot = 0;
            if (strcmp(stem, line)) continue;
            wchar_t rel[600], own[1800], new_[1300];
            WIN32_FILE_ATTRIBUTE_DATA a;
            MultiByteToWideChar(CP_UTF8, 0, v, -1, rel, 600);
            _snwprintf(own, 1800, L"%ls\\%ls", R.project, rel);
            own[1799] = 0;
            const bool same = GetFileAttributesExW(own, GetFileExInfoStandard, &a) && !a.nFileSizeHigh && a.nFileSizeLow == strtoul(size, NULL, 10);
            if (!same) newer++;
            else if (MultiByteToWideChar(CP_UTF8, 0, file, -1, new_, 1300) && GetFileAttributesW(new_) != INVALID_FILE_ATTRIBUTES && sg_game_sound_replace(R.game, i, file) == SG_OK) put++;
            break;
        }
    }
    free(s);
    printf("[info] sound room: %d sounds made on this PC are in the game%s\n", put, newer ? "; for others the game has newer ones" : "");
}
static bool start_server(void)
{
    wchar_t node[MAX_PATH], out[1300];
    if (!find_node(node)) { tell(L"The sound room needs Node, and there is none on this PC (nodejs.org)."); return false; }
    if (R.packed && !fb_path(L"made sounds", out)) { tell(L"There is no folder for new sounds."); return false; }
    SECURITY_ATTRIBUTES sa = { sizeof sa, NULL, TRUE };
    HANDLE child_in = NULL, child_out = NULL;
    if (!CreatePipe(&child_in, &R.in, &sa, 1 << 18)) return false;
    if (!CreatePipe(&R.out, &child_out, &sa, 1 << 16)) { CloseHandle(child_in); CloseHandle(R.in); R.in = NULL; return false; }
    SetHandleInformation(R.in, HANDLE_FLAG_INHERIT, 0);
    SetHandleInformation(R.out, HANDLE_FLAG_INHERIT, 0);
    /* only these two go along: with every handle that can be inherited it would keep the game's files and pipes open */
    HANDLE both[2] = { child_in, child_out };
    SIZE_T size = 0;
    InitializeProcThreadAttributeList(NULL, 1, 0, &size);
    STARTUPINFOEXW si = { .StartupInfo = { .cb = sizeof si, .dwFlags = STARTF_USESTDHANDLES, .hStdInput = child_in, .hStdOutput = child_out, .hStdError = child_out } };
    si.lpAttributeList = malloc(size);
    static wchar_t line[3600];
    _snwprintf(line, 3600, L"\"%ls\" \"%ls\" \"%ls\"", node, R.script, R.project);
    line[3599] = 0;
    PROCESS_INFORMATION pi = { 0 };
    BOOL ok = FALSE;
    SetEnvironmentVariableW(L"SOUNDROOM_CHILD", L"1");
    SetEnvironmentVariableW(L"SOUNDROOM_PLAYER", L"1");
    SetEnvironmentVariableW(L"SOUNDROOM_OUT", R.packed ? out : NULL);
    if (si.lpAttributeList && InitializeProcThreadAttributeList(si.lpAttributeList, 1, 0, &size)) {
        if (UpdateProcThreadAttribute(si.lpAttributeList, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, both, sizeof both, NULL, NULL))
            ok = CreateProcessW(node, line, NULL, NULL, TRUE, CREATE_NO_WINDOW | EXTENDED_STARTUPINFO_PRESENT, NULL, R.project, &si.StartupInfo, &pi);
        DeleteProcThreadAttributeList(si.lpAttributeList);
    }
    free(si.lpAttributeList);
    SetEnvironmentVariableW(L"SOUNDROOM_CHILD", NULL);
    SetEnvironmentVariableW(L"SOUNDROOM_PLAYER", NULL);
    SetEnvironmentVariableW(L"SOUNDROOM_OUT", NULL);
    CloseHandle(child_in);
    CloseHandle(child_out);
    if (!ok) {
        CloseHandle(R.in); CloseHandle(R.out);
        R.in = R.out = NULL;
        tell(L"The sound room's helper couldn't be started.");
        return false;
    }
    CloseHandle(pi.hThread);
    R.process = pi.hProcess;
    R.wake = CreateEventW(NULL, FALSE, FALSE, NULL);
    R.reader = CreateThread(NULL, 0, reads, R.out, 0, NULL);
    R.writer = CreateThread(NULL, 0, writes, R.in, 0, NULL);
    return true;
}

static void open_page(void)
{
    if (strncmp(R.url, "http://127.0.0.1:", 17) || strpbrk(R.url, " \"'<>|&^%")) { printf("[warn] sound room: not an address of this PC\n"); return; }
    R.page = true;
    if (!R.hwnd) { printf("[info] sound room: it is up\n"); return; }
    wchar_t url[256], app[300];
    MultiByteToWideChar(CP_UTF8, 0, R.url, -1, url, 256);
    _snwprintf(app, 300, L"--app=%ls", url);
    app[299] = 0;
    /* a window of its own where Edge is (Windows brings it along), else a page of whatever browser there is */
    if ((INT_PTR)ShellExecuteW(NULL, L"open", L"msedge.exe", app, NULL, SW_SHOWNORMAL) <= 32) ShellExecuteW(NULL, L"open", url, NULL, NULL, SW_SHOWNORMAL);
}

static void close_room(bool tell_page)
{
    if (!R.open) return;
    R.open = false;
    set_live(false);
    if (tell_page && R.ready) say_to(_strdup("{\"hidden\":true}\n"));
}

static void look(const char* s)
{
    if (!strncmp(s, "SOUNDROOM ", 10)) { snprintf(R.url, sizeof R.url, "%s", s + 10); R.ready = true; if (R.open) { tell_heard(); open_page(); } return; }
    if (strncmp(s, "PLAYER ", 7)) { printf("[info] sound room: %s\n", s); return; }
    s += 7;
    if (!strcmp(s, "ready")) { R.page = true; tell_heard(); }
    else if (!strcmp(s, "close")) { close_room(true); if (R.hwnd) SetForegroundWindow(R.hwnd); }
    else if (!strcmp(s, "gone")) { R.page = false; close_room(false); }
    else if (!strncmp(s, "live ", 5)) { if (R.open) { set_live(s[5] == '1'); tell_heard(); } }
    else if (!strcmp(s, "ended")) {
        bool was = R.open;
        close_room(false);
        stop_server();
        if (was) tell(L"The sound room's helper ended. Press F10 once more; what went wrong stands in the game's log.");
    } else if (!strncmp(s, "swap ", 5)) {
        char* end = NULL;
        unsigned long at = strtoul(s + 5, &end, 10);
        if (!end || *end != ' ' || !end[1]) return;
        if (sg_game_sound_replace(R.game, (uint32_t)at, end + 1) != SG_OK) printf("[warn] sound room: %s\n", sg_last_error());
    }
}

/* ---- what the player calls */
void sr_init(sg_game* game, const char* project_dir, HWND hwnd)
{
    char first[400], dir[1024];
    R.game = game;
    R.hwnd = hwnd;
    R.sounds = sg_game_project_value(game, "sgpu.events.sounds.0", first, sizeof first) != 0;
    if (!R.locked) { InitializeCriticalSection(&R.lock); R.locked = true; }
    snprintf(dir, sizeof dir, "%s", project_dir && project_dir[0] ? project_dir : ".");
    size_t n = strlen(dir);
    if (n > 5 && !_stricmp(dir + n - 5, ".json")) {        /* (a project may be named by its file) */
        char *a = strrchr(dir, '/'), *b = strrchr(dir, '\\'), *cut = !a || (b && b > a) ? b : a;
        if (cut) *cut = 0; else snprintf(dir, sizeof dir, ".");
    }
    wchar_t wide[1100], exe[1100], *cut;
    MultiByteToWideChar(CP_UTF8, 0, dir, -1, wide, 1100);
    GetFullPathNameW(wide, 1100, R.project, NULL);
    for (size_t k = wcslen(R.project); k > 3 && (R.project[k - 1] == L'\\' || R.project[k - 1] == L'/'); ) R.project[--k] = 0;      /* (before a quotation mark it would hide it) */
    /* the engine's own folder: tools beside build, where this program lies */
    R.script[0] = 0;
    R.packed = R.may = false;
    if (!GetModuleFileNameW(NULL, exe, 1000) || !(cut = wcsrchr(exe, L'\\'))) return;
    /* a pack has it right beside this program */
    wcscpy(cut, L"\\soundroom\\server.mjs");
    if (GetFileAttributesW(exe) != INVALID_FILE_ATTRIBUTES) {
        wchar_t node[MAX_PATH];
        GetFullPathNameW(exe, 1100, R.script, NULL);
        R.packed = true;
        const bool runs = find_node(node), key = has_key();
        R.may = R.sounds && runs && key;
        R.lacks = key && !runs ? "Sound room: Node isn't installed" : NULL;      /* (only for whoever has put a key there: a player who happens to have Node has no use for a word about a key) */
        if (R.sounds) own_sounds();
        return;
    }
    wcscpy(cut, L"\\..\\tools\\soundroom\\server.mjs");
    GetFullPathNameW(exe, 1100, R.script, NULL);
}

bool sr_toggle(void)
{
    if (!R.game || !R.sounds) return false;
    if (R.open) { close_room(true); return true; }
    if (GetFileAttributesW(R.script) == INVALID_FILE_ATTRIBUTES) { tell(L"The sound room, the workshop for new sounds, needs the engine's folder beside the game. F10 itself works everywhere."); return true; }
    if (!R.process && !start_server()) return true;
    R.open = true;
    sg_input_focus_lost(R.game);
    /* with others in the game it can't stand still for one: it goes on, and the list with it */
    sg_net_info net = { .size = sizeof net };
    set_live(sg_net_get_info(R.game, &net) == SG_OK && net.role && net.player_count > 1);
    if (R.ready) { tell_heard(); if (!R.page) open_page(); }
    return true;
}

bool sr_there(void) { if (R.packed) return R.game && R.may; return R.game && R.sounds && R.script[0] && GetFileAttributesW(R.script) != INVALID_FILE_ATTRIBUTES; }
const char* sr_lacks(void) { return R.packed && R.sounds ? R.lacks : NULL; }
bool sr_pauses(void) { return R.open && !R.live; }

void sr_frame(void)
{
    static char s[SR_LINE];
    if (!R.process) return;
    for (;;) {
        EnterCriticalSection(&R.lock);
        bool some = R.said != R.seen;
        if (some) memcpy(s, R.line[R.seen++ % SR_LINES], SR_LINE);
        LeaveCriticalSection(&R.lock);
        if (!some) break;
        look(s);
        if (!R.process) return;
    }
    if (R.open && !R.live) {      /* somebody came in: they don't wait for it */
        sg_net_info net = { .size = sizeof net };
        if (sg_net_get_info(R.game, &net) == SG_OK && net.role && net.player_count > 1) { set_live(true); tell_heard(); }
    }
    if (R.open && R.live && R.ready && now_s() - R.told > 0.25) tell_heard();
}

void sr_end(void) { stop_server(); }
