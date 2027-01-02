/*
 * sgpu-player.exe — runs an A&GPU project: a Win32 window (or headless offscreen rendering for tests).
 *
 *   sgpu-player [project_dir_or_json] [--validation] [--width W --height H] [--fullscreen]
 *               [--headless --frames N --screenshot out.png] [--screenshots DIR FROM] [--dt seconds] [--input "F:KEY:DOWN;..."]
 *               [--assets-root DIR] [--tools DIR] [--cache DIR] [--no-pointer-lock]
 *               [--edit-at FRAME:TARGET=SOURCE ...] [--resize-at FRAME WxH ...] [--realtime | --pace SECONDS]
 *               [--record-dir DIR] [--record-start FRAME] [--record-stop FRAME] [--record-realtime]
 * Interactive diagnostics: F9 hides/shows the wall-time FPS counter; F8 cycles virtual-geometry visualizations.
 *
 * Video recorder: P (project.json "sgpu.recorder.key") starts recording the window with its sound into
 * <Desktop>\<Project>_YYYY-MM-DD_HH-MM-SS.mp4 ("sgpu.recorder.dir" or --record-dir elsewhere), then pauses / resumes
 * it (the file is a clean cut of the recorded parts); O ("sgpu.recorder.saveKey") saves it. "sgpu.recorder.enabled":
 * false turns both off. The presses are not passed to the game. While a text field has the keyboard (Ui.TextEntry) every key is a letter:
 * none of the window's hotkeys work. N starts the scene again ("sgpu.restartKey": another key, or "none"). "sgpu.windowKeys": false
 * gives the game the whole keyboard: no recorder, restart, scene or debug keys, and no frame counter (Alt+F4 still closes). Headless: --record-start / --record-stop FRAME (or the
 * key through --input) record the offscreen frames on the --dt clock, waiting for the encoder instead of dropping
 * frames (--record-realtime: wall clock and dropping, as a window does). A headless recording prints one line
 * "SGPU_RECORD {json}" (path, seconds, frames, presented, duplicated, dropped, bytes, encoder, error).
 *
 * With no project argument it runs <exe dir>/game/project.json (a published game). Shader compilers are looked up in
 * --tools, %SGPU_TOOL_DIR%, or a .toolchain folder above the exe (development); a shipped game has none and
 * runs from the precompiled SPIR-V cache.
 *
 * --edit-at (headless, repeatable) overwrites TARGET with the contents of SOURCE before frame FRAME updates: a scripted
 * "save" for recorded hot reloads (videos, reload tests). The file gets a fresh mtime, so the components module's
 * poll (every 0.5 s of game time) recompiles and swaps it in; the reload is synchronous, so at a fixed --dt the edit
 * lands at a deterministic frame. With edits, log lines are prefixed with the frame ("[info] [f123] ...").
 *
 * --resize-at (headless, repeatable) resizes the offscreen view to W x H before frame FRAME updates, like a window
 * resize (maximise, restore, drag) mid-run: resize tests. 0x0 stands for a minimised window: frames update but don't
 * render until the next --resize-at.
 *
 * --set-component ENTITY:TYPE:FIELD=JSON (headless, repeatable) applies a property or state value after loading and
 * before the first simulation tick. It uses the existing live-value API and never changes shader source or layout.
 *
 * Headless mode prints one line "SGPU_RESULT {json}" (frames, ticks, events by type, validation errors) for tests.
 * Exit codes: 0 ok, 1 usage/startup, 2 project failed to load, 3 validation errors (with --validation).
 */
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#include <shellapi.h>
#include <shlobj.h>

#include <stdarg.h>
#include <wchar.h>
#include <stdbool.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "sgpu.h"
#include "feedback.h"
#include "saves.h"
#include "diary.h"
#include "board.h"
#include "cursors.h"
#include "pointers.h"
#include "share.h"
#include "signals.h"
#include "soundroom.h"
#include "owners.h"
#include "heard.h"
#include "meet.h"
#include "loading.h"
#include <dbghelp.h>
#include <tlhelp32.h>

/* ------------------------------------------------------------------ crash report
 * An unhandled exception (access violation, ...) prints its code, address and a symbolised stack (function, file,
 * line from the PDBs next to the exe) to stderr before the process dies, so a crash in a headless test or the edit
 * loop says where it happened. dbghelp is loaded only then. */
typedef BOOL (WINAPI *pfn_SymInitialize)(HANDLE, PCSTR, BOOL);
typedef DWORD (WINAPI *pfn_SymSetOptions)(DWORD);
typedef BOOL (WINAPI *pfn_StackWalk64)(DWORD, HANDLE, HANDLE, LPSTACKFRAME64, PVOID, PREAD_PROCESS_MEMORY_ROUTINE64,
                                       PFUNCTION_TABLE_ACCESS_ROUTINE64, PGET_MODULE_BASE_ROUTINE64, PTRANSLATE_ADDRESS_ROUTINE64);
typedef BOOL (WINAPI *pfn_SymFromAddr)(HANDLE, DWORD64, PDWORD64, PSYMBOL_INFO);
typedef BOOL (WINAPI *pfn_SymGetLineFromAddr64)(HANDLE, DWORD64, PDWORD, PIMAGEHLP_LINE64);

static LONG WINAPI crash_report(EXCEPTION_POINTERS* ep)
{
    static volatile LONG once;
    if (InterlockedExchange(&once, 1)) return EXCEPTION_CONTINUE_SEARCH;
    const EXCEPTION_RECORD* er = ep->ExceptionRecord;
    fprintf(stderr, "\n[crash] exception 0x%08lx at %p (thread %lu)", (unsigned long)er->ExceptionCode, er->ExceptionAddress,
            (unsigned long)GetCurrentThreadId());
    if (er->ExceptionCode == EXCEPTION_ACCESS_VIOLATION && er->NumberParameters >= 2)
        fprintf(stderr, ": %s %p", er->ExceptionInformation[0] ? "writing" : "reading", (void*)er->ExceptionInformation[1]);
    fprintf(stderr, "\n");
    const bool fell = sg_program_fallen() != 0;      /* first of all: what follows may fall itself */
    HMODULE dh = LoadLibraryA("dbghelp.dll");
    pfn_SymInitialize sym_init = dh ? (pfn_SymInitialize)(void*)GetProcAddress(dh, "SymInitialize") : NULL;
    pfn_SymSetOptions sym_opts = dh ? (pfn_SymSetOptions)(void*)GetProcAddress(dh, "SymSetOptions") : NULL;
    pfn_StackWalk64 walk = dh ? (pfn_StackWalk64)(void*)GetProcAddress(dh, "StackWalk64") : NULL;
    pfn_SymFromAddr from_addr = dh ? (pfn_SymFromAddr)(void*)GetProcAddress(dh, "SymFromAddr") : NULL;
    pfn_SymGetLineFromAddr64 line_of = dh ? (pfn_SymGetLineFromAddr64)(void*)GetProcAddress(dh, "SymGetLineFromAddr64") : NULL;
    PFUNCTION_TABLE_ACCESS_ROUTINE64 table = dh ? (PFUNCTION_TABLE_ACCESS_ROUTINE64)(void*)GetProcAddress(dh, "SymFunctionTableAccess64") : NULL;
    PGET_MODULE_BASE_ROUTINE64 base = dh ? (PGET_MODULE_BASE_ROUTINE64)(void*)GetProcAddress(dh, "SymGetModuleBase64") : NULL;
    HANDLE proc = GetCurrentProcess(), thread = GetCurrentThread();
    if (sym_init && sym_opts && walk && from_addr && table && base) {
        sym_opts(SYMOPT_LOAD_LINES | SYMOPT_DEFERRED_LOADS | SYMOPT_UNDNAME);
        /* the PDBs sit next to the exe and sgpu.dll */
        char dir[MAX_PATH] = "";
        GetModuleFileNameA(NULL, dir, sizeof dir);
        char* sl = strrchr(dir, '\\');
        if (sl) *sl = 0;
        sym_init(proc, dir[0] ? dir : NULL, TRUE);
        CONTEXT c = *ep->ContextRecord;
        STACKFRAME64 f = { 0 };
        f.AddrPC.Offset = c.Rip; f.AddrPC.Mode = AddrModeFlat;
        f.AddrFrame.Offset = c.Rbp; f.AddrFrame.Mode = AddrModeFlat;
        f.AddrStack.Offset = c.Rsp; f.AddrStack.Mode = AddrModeFlat;
        for (int i = 0; i < 48 && walk(IMAGE_FILE_MACHINE_AMD64, proc, thread, &f, &c, NULL, table, base, NULL) && f.AddrPC.Offset; i++) {
            char buf[sizeof(SYMBOL_INFO) + 256];
            SYMBOL_INFO* sym = (SYMBOL_INFO*)buf;
            memset(buf, 0, sizeof buf);
            sym->SizeOfStruct = sizeof(SYMBOL_INFO);
            sym->MaxNameLen = 255;
            DWORD64 disp = 0;
            DWORD ldisp = 0;
            IMAGEHLP_LINE64 line = { .SizeOfStruct = sizeof line };
            char mod[MAX_PATH] = "?";
            HMODULE hm = NULL;
            if (GetModuleHandleExA(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT, (LPCSTR)(uintptr_t)f.AddrPC.Offset, &hm)) {
                GetModuleFileNameA(hm, mod, sizeof mod);
                const char* sl = strrchr(mod, '\\');
                if (sl) memmove(mod, sl + 1, strlen(sl));
            }
            bool named = from_addr(proc, f.AddrPC.Offset, &disp, sym);
            bool lined = line_of && line_of(proc, f.AddrPC.Offset, &ldisp, &line);
            fprintf(stderr, "[crash]   #%-2d %s+0x%llx %s+0x%llx", i, mod, (unsigned long long)(f.AddrPC.Offset - (DWORD64)(uintptr_t)hm),
                    named ? sym->Name : "?", (unsigned long long)disp);
            if (lined) fprintf(stderr, "  %s:%lu", line.FileName, (unsigned long)line.LineNumber);
            fprintf(stderr, "\n");
        }
    }
    /* A crash on a thread the engine did not create (a driver's worker) says little by itself: what were the engine's
       threads doing? Each other thread is suspended only while its stack is unwound (RtlVirtualUnwind: no heap, no
       locks, so a suspended lock holder cannot deadlock this), resumed, and only then named and printed. */
    if (sym_init && from_addr) {
        enum { MAX_THREADS = 24, MAX_FRAMES = 14 };
        static DWORD ids[MAX_THREADS];
        static DWORD64 pcs[MAX_THREADS][MAX_FRAMES];
        static int depth[MAX_THREADS];
        int nt = 0;
        DWORD self = GetCurrentThreadId(), pid = GetCurrentProcessId();
        HANDLE snap = CreateToolhelp32Snapshot(TH32CS_SNAPTHREAD, 0);
        THREADENTRY32 te = { .dwSize = sizeof te };
        if (snap != INVALID_HANDLE_VALUE && Thread32First(snap, &te)) {
            do {
                if (te.th32OwnerProcessID != pid || te.th32ThreadID == self || nt >= MAX_THREADS) continue;
                HANDLE th = OpenThread(THREAD_SUSPEND_RESUME | THREAD_GET_CONTEXT | THREAD_QUERY_INFORMATION, FALSE, te.th32ThreadID);
                if (!th) continue;
                int d = 0;
                if (SuspendThread(th) != (DWORD)-1) {
                    CONTEXT c = { .ContextFlags = CONTEXT_FULL };
                    if (GetThreadContext(th, &c)) {
                        for (; d < MAX_FRAMES && c.Rip; d++) {
                            pcs[nt][d] = c.Rip;
                            DWORD64 image = 0;
                            PRUNTIME_FUNCTION fn = RtlLookupFunctionEntry(c.Rip, &image, NULL);
                            if (!fn) { c.Rip = *(DWORD64*)(uintptr_t)c.Rsp; c.Rsp += 8; continue; }   /* leaf */
                            void* handler = NULL;
                            DWORD64 frame = 0;
                            RtlVirtualUnwind(UNW_FLAG_NHANDLER, image, c.Rip, fn, &c, &handler, &frame, NULL);
                        }
                    }
                    ResumeThread(th);
                }
                CloseHandle(th);
                if (d) { ids[nt] = te.th32ThreadID; depth[nt] = d; nt++; }
            } while (Thread32Next(snap, &te));
        }
        if (snap != INVALID_HANDLE_VALUE) CloseHandle(snap);
        for (int t = 0; t < nt; t++) {
            fprintf(stderr, "[crash] thread %lu:\n", (unsigned long)ids[t]);
            for (int i = 0; i < depth[t]; i++) {
                char buf[sizeof(SYMBOL_INFO) + 256];
                SYMBOL_INFO* sym = (SYMBOL_INFO*)buf;
                memset(buf, 0, sizeof buf);
                sym->SizeOfStruct = sizeof(SYMBOL_INFO);
                sym->MaxNameLen = 255;
                DWORD64 disp = 0;
                char mod[MAX_PATH] = "?";
                HMODULE hm = NULL;
                if (GetModuleHandleExA(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT, (LPCSTR)(uintptr_t)pcs[t][i], &hm)) {
                    GetModuleFileNameA(hm, mod, sizeof mod);
                    const char* sl = strrchr(mod, '\\');
                    if (sl) memmove(mod, sl + 1, strlen(sl));
                }
                bool named = from_addr(proc, pcs[t][i], &disp, sym);
                fprintf(stderr, "[crash]     %s+0x%llx %s+0x%llx\n", mod, (unsigned long long)(pcs[t][i] - (DWORD64)(uintptr_t)hm),
                        named ? sym->Name : "?", (unsigned long long)disp);
            }
        }
    }
    fflush(stderr);
    if (fell && (!getenv("SGPU_FALLS") || getenv("SGPU_FALL_ANEW")) && sh_once_more()) {      /* (it is written down: the new one goes another way, at most twice for a program) */
        fprintf(stderr, "[crash] the game starts once more, without that\n");
        fflush(stderr);
        TerminateProcess(GetCurrentProcess(), 5);
    }
    return EXCEPTION_CONTINUE_SEARCH;
}

#ifndef HID_USAGE_PAGE_GENERIC
#define HID_USAGE_PAGE_GENERIC ((USHORT)0x01)
#define HID_USAGE_GENERIC_MOUSE ((USHORT)0x02)
#endif

/* ------------------------------------------------------------------ output */

static void out_write(HANDLE h, const char* s)
{
    DWORD n;
    if (h && h != INVALID_HANDLE_VALUE) WriteFile(h, s, (DWORD)strlen(s), &n, NULL);
    OutputDebugStringA(s);
}

static void outf(int err, const char* fmt, ...)
{
    char buf[16384];
    va_list ap;
    va_start(ap, fmt);
    vsnprintf(buf, sizeof buf, fmt, ap);
    va_end(ap);
    out_write(GetStdHandle(err ? STD_ERROR_HANDLE : STD_OUTPUT_HANDLE), buf);
}

static bool     g_log_frames;   /* --edit-at: prefix log lines with the headless frame */
static uint32_t g_frame;

static void log_cb(void* user, int32_t level, const char* message)
{
    static const char* names[] = { "debug", "info", "warn", "error" };
    if (level < 0 || level > 3) level = 1;
    if (level == SG_LOG_DEBUG) return;
    if (g_log_frames) outf(level >= SG_LOG_WARN, "[%s] [f%u] %s\n", names[level], g_frame, message);
    else outf(level >= SG_LOG_WARN, "[%s] %s\n", names[level], message);
}

/* ------------------------------------------------------------------ loading splash */

/* A windowed start shows this at once, on its own UI thread, while the main thread loads the project: compiling shaders
   after an update takes a minute or two, and without it nothing is on screen (it looked as if the game hadn't started). */
static HWND volatile g_splash;
static HANDLE g_splash_thread;
static ULONGLONG g_splash_t0;
static wchar_t g_splash_name[256];
/* "sgpu.splash": "game": it stays over the window until the game shows something itself (event 1119), with how far the programs are:
   on a card whose driver is slow the window was black for a minute, and people started the game again and again */
static bool g_splash_stays;
/* the game gives a page of its own for it ("sgpu.loading", loading.c): over the whole place where its window will be */
static bool g_splash_page;
static volatile LONG g_splash_done, g_splash_total;

static LRESULT CALLBACK splash_proc(HWND h, UINT m, WPARAM w, LPARAM l)
{
    switch (m) {
    case WM_TIMER: InvalidateRect(h, NULL, FALSE); return 0;
    case WM_ERASEBKGND: return 1;
    case WM_PAINT: {
        PAINTSTRUCT ps;
        HDC dc = BeginPaint(h, &ps);
        RECT rc;
        GetClientRect(h, &rc);
        HBRUSH bg = CreateSolidBrush(RGB(14, 22, 32));
        FillRect(dc, &rc, bg);
        DeleteObject(bg);
        SetBkMode(dc, TRANSPARENT);
        SetTextColor(dc, RGB(220, 232, 240));
        unsigned s = (unsigned)((GetTickCount64() - g_splash_t0) / 1000);
        wchar_t t[512], count[64] = L"";
        /* the time runs and a mark moves in every case: the last large program can take the driver minutes, and where nothing
           moves people think it hangs */
        if (g_splash_total) swprintf(count, 64, L": %ld of %ld", g_splash_done, g_splash_total);
        swprintf(t, 512, L"Loading %ls\n\nYour graphics card prepares the game%ls\n%u:%02u\n\nThe first time after an update this can take a few minutes. Please leave it open.",
                 g_splash_name, count, s / 60, s % 60);
        int mid = (rc.left + rc.right) / 2, low = rc.bottom - 24, lit = (int)((GetTickCount64() - g_splash_t0) / 250 % 3);
        for (int i = 0; i < 3; i++) {
            RECT mark = { mid - 20 + i * 16, low, mid - 12 + i * 16, low + 8 };
            HBRUSH b = CreateSolidBrush(i == lit ? RGB(220, 232, 240) : RGB(56, 72, 88));
            FillRect(dc, &mark, b);
            DeleteObject(b);
        }
        rc.top += 20;
        DrawTextW(dc, t, -1, &rc, DT_CENTER | DT_WORDBREAK | DT_NOPREFIX);
        EndPaint(h, &ps);
        return 0;
    }
    case WM_DESTROY: PostQuitMessage(0); return 0;
    }
    return DefWindowProcW(h, m, w, l);
}

/* Messages of the players' programs to each other, over the game's connection: whose they are says the first byte. */
static void messages(sg_game* game)
{
    uint32_t from, len;
    while ((len = sg_net_app_recv(game, &from, NULL, 0)) > 0) {
        uint8_t* m = malloc(len);
        if (!m) return;
        sg_net_app_recv(game, &from, m, len);
        if (m[0] == PT_MESSAGE) pt_message(game, from, m, len);
        else if ((m[0] == BD_MESSAGE || m[0] == HD_MESSAGE || m[0] < SH_MESSAGES) && !ow_hears(game, from)) { }      /* (the owners' pages: from anybody else it counts for nothing, whatever their program is) */
        else if (m[0] == BD_MESSAGE) bd_message(game, from, m, len);
        else if (m[0] == HD_MESSAGE) hd_message(from, m, len);
        else if (m[0] >= SH_MESSAGES) sh_message(from, m, len); else fb_message(from, m, len);
        free(m);
    }
}

/* The teardown of a closed window gets this long; then the process ends (its caches are written as it runs). */
static DWORD WINAPI exit_watch(LPVOID unused)
{
    (void)unused;
    Sleep(4000);
    TerminateProcess(GetCurrentProcess(), 0);
    return 0;
}

/* The loop is over: the others hear it first. What comes after can take long (a video is finished, kernels on their threads are
   waited for), and all that time the net's keepalive thread would say that this player is still here: the host saw a hero go on
   fighting for as long as that. */
static void leave_first(sg_game* game, bool wanted)
{
    if (wanted) { sg_game_save_over(game); sv_hosting(false); mt_close(); }      /* closed by the player: a run that was kept says so, and the next start opens nothing by itself */
    sg_net_leave(game);
    sv_settle();         /* what was saved last is on the disk, whatever ends the process from here on (exit_watch) */
    const char* hold = getenv("SGPU_EXIT_HOLD_MS");   /* tests: an end that takes this long */
    if (hold) Sleep((DWORD)atoi(hold));
}

static DWORD WINAPI splash_thread(LPVOID unused)
{
    (void)unused;
    WNDCLASSW wc = { 0 };
    wc.lpfnWndProc = g_splash_page ? ld_proc : splash_proc;
    wc.hInstance = GetModuleHandleW(NULL);
    wc.lpszClassName = L"SgpuLoadingSplash";
    wc.hCursor = LoadCursorW(NULL, (LPCWSTR)IDC_APPSTARTING);
    RegisterClassW(&wc);
    int w = 560, h = 180;
    int x = (GetSystemMetrics(SM_CXSCREEN) - w) / 2, y = (GetSystemMetrics(SM_CYSCREEN) - h) / 2;
    if (g_splash_page) { const RECT r = ld_place(); x = r.left; y = r.top; w = r.right - r.left; h = r.bottom - r.top; }
    HWND hw = CreateWindowExW(WS_EX_APPWINDOW, wc.lpszClassName, L"A&GPU \x2014 loading", WS_POPUP | WS_VISIBLE | (g_splash_page ? 0 : WS_BORDER),
                              x, y, w, h, NULL, NULL, wc.hInstance, NULL);
    if (!hw) return 0;
    SetTimer(hw, 1, g_splash_page ? 16 : 250, NULL);
    mt_window(hw);
    g_splash = hw;
    MSG msg;
    while (GetMessageW(&msg, NULL, 0, 0) > 0) { TranslateMessage(&msg); DispatchMessageW(&msg); }
    return 0;
}

static void splash_show(const char* project, bool whole, uint32_t width, uint32_t height)
{
    g_splash_page = ld_read(project);
    ld_where(whole, width, height);
    const char* base = project;
    for (const char* p = project; *p; p++) if (*p == '\\' || *p == '/') { if (p[1]) base = p + 1; }
    MultiByteToWideChar(CP_UTF8, 0, base, -1, g_splash_name, 256);
    g_splash_t0 = GetTickCount64();
    g_splash_thread = CreateThread(NULL, 0, splash_thread, NULL, 0, NULL);
}

static void splash_close(void)
{
    if (!g_splash_thread) return;
    for (int i = 0; i < 200 && !g_splash; i++) Sleep(5);   /* the thread may not have made its window yet */
    if (g_splash) PostMessageW(g_splash, WM_CLOSE, 0, 0);
    WaitForSingleObject(g_splash_thread, 2000);
    CloseHandle(g_splash_thread);
    outf(0, "[info] player: the loading page is gone, %.1f s after the start\n", (double)(GetTickCount64() - g_splash_t0) / 1000.0);
    g_splash_thread = NULL;
    g_splash = NULL;
}

/* once a frame while it stays: may it go? shown: the game has said that it shows something */
/* What a player can do about it stands first; what it was, for whoever they ask, below. */
static void said_broken(const char* what)
{
    char text[2400];
    snprintf(text, sizeof text, "The game couldn't start all of its parts, so it would not work.\n\nPlease start it once more. If this comes again, send this text to whoever made the game:\n\n%.1900s", what ? what : "");
    MessageBoxA(NULL, text, "The game didn't start", MB_ICONERROR | MB_SETFOREGROUND);
}

static void splash_frame(sg_game* game, bool shown)
{
    if (!g_splash_stays) return;
    uint32_t done = 0, total = 0;
    int loading = sg_game_loading(game, &done, &total);
    InterlockedExchange(&g_splash_done, (LONG)done);
    InterlockedExchange(&g_splash_total, (LONG)total);
    if (!shown && loading && GetTickCount64() - g_splash_t0 < 600000) return;
    g_splash_stays = false;
    splash_close();
}

/* ------------------------------------------------------------------ args */

/* --edit-at FRAME:TARGET=SOURCE */
typedef struct file_edit { uint32_t frame; char target[512], source[512]; } file_edit;
#define MAX_EDITS 64

/* --resize-at FRAME WxH */
typedef struct view_resize { uint32_t frame, width, height; } view_resize;
#define MAX_RESIZES 64

typedef struct component_override { uint32_t entity; char type[128], field[128]; const char* json; } component_override;
#define MAX_COMPONENT_OVERRIDES 64

typedef struct options {
    char     project[1024];
    char     assets_root[1024];
    char     tools[1024];
    char     cache[1024];
    char     screenshot[1024];
    char     dump[1024];       /* --dump-components FILE: every component instance's values after the run (tests) */
    char     event_log[1024]; /* --event-log FILE: every GPU event as text: frame type a b c x y z w (videos, tests) */
    char     gpu_times[1024]; /* --gpu-times FILE: headless, one line per frame: frame, GPU ms of the newest finished frame */
    char     shots_dir[1024];  /* --screenshots DIR FROM [EVERY]: every headless frame from FROM on (every EVERY-th), as DIR/fNNNNN.png */
    uint32_t shots_from, shots_every;
    char*    input;          /* --input text or the contents of --input-file (heap) */
    char     join[256];
    char     name[64];
    int      host_port;      /* -1 = not hosting */
    bool     realtime;
    double   pace;           /* --pace S: headless frames start every S wall seconds (a slowed --realtime, for recording networked runs) */
    bool     catch_up;       /* --catch-up: realtime headless frames slower than --dt advance by the time they took */
    bool     validation, headless, fullscreen, no_lock, vsync;
    bool     touch;          /* --touch: a touch screen (the engine's on-screen controls, docs/touch.md) */
    /* a phone on this PC (docs/mobile.md): --scale, --safe-area, --orientation, --suspend-at F[:N], --baked, --data-dir,
       --frame-rate */
    float    display_scale, safe[4];
    uint32_t orientation;
    int64_t  suspend_at, suspend_frames;
    uint32_t sound_room;            /* --sound-room N: F10 at frame N (tests) */
    bool     baked;
    char     data_dir[1024];
    char     save_dir[1024];        /* --save-dir: where a run is kept (sg_game_save_enable) and its progress; without a window only with it */
    bool     no_save;
    float    frame_rate;
    uint32_t width, height, frames;
    double   dt;
    file_edit edits[MAX_EDITS];
    struct { uint32_t frame; char what; } code_at[8]; uint32_t code_count;      /* --code-at */
    char     list[1024]; bool verify;                                           /* --sign, --verify FILE */
    uint32_t edit_count;
    char     record_dir[1024];  /* --record-dir: where recordings go (default: the Desktop) */
    int64_t  record_start, record_stop;   /* headless frames, -1 = none */
    bool     record_realtime;
    view_resize resizes[MAX_RESIZES];
    uint32_t resize_count;
    component_override overrides[MAX_COMPONENT_OVERRIDES];
    uint32_t override_count;
} options;

static void usage(void)
{
    outf(1, "usage: sgpu-player [project_dir_or_json] [--validation] [--width W --height H] [--fullscreen]\n"
            "                   [--headless --frames N --screenshot out.png] [--dt seconds] [--input \"F:KEY:DOWN;F:m:DX:DY;F:p:X:Y;F:w:NOTCHES;...\" | --input-file FILE]\n"
            "                   [--assets-root DIR] [--tools DIR] [--cache DIR] [--no-pointer-lock] [--vsync]\n"
            "                   [--host [port]] [--join host[:port]] [--name NAME] [--realtime] [--pace SECONDS] [--catch-up]\n"
            "                   [--audio-capture out.wav]   (render the audio mix into a WAV, paced by --dt, instead of playing it)\n"
            "                   [--save-dir DIR | --no-save]   (where a game that keeps itself does; headless only with --save-dir)\n"
            "                   [--event-log FILE]   (headless: every GPU event as a text line: frame type a b c x y z w)\n"
            "                   [--gpu-times FILE]   (headless: per frame, the GPU ms of the newest finished frame and the frame's wall ms)\n"
            "                   [--set-component ENTITY:TYPE:FIELD=JSON]   (headless: initialize a property/state before ticking; repeatable)\n"
            "                   [--updater FILE]   (started instead of this program when the host has another one: docs/multiplayer.md)\n"
            "                   [--sign FILE | --verify FILE]   (FILE.sig, with the key hosts are known by; exit code 0 right, 3 not known here, 1 wrong)\n"
            "                   [--code-at FRAME:hold|free|take|swap]   (headless: sg_code_hold / take / swap at FRAME; repeatable)\n"
            "                   [--edit-at FRAME:TARGET=SOURCE]   (headless: overwrite TARGET with SOURCE's contents at FRAME; repeatable)\n"
            "                   [--record-dir DIR]   (where P recordings go; default: the Desktop)\n"
            "                   [--record-start FRAME --record-stop FRAME] [--record-realtime]   (headless video recording)\n"
            "  --validation loads VK_LAYER_KHRONOS_validation from VK_ADD_LAYER_PATH, or else from <tools>/vvl (the toolchain).\n");
}

/* a whole text file (UTF-8 path), NUL-terminated, or NULL */
static char* read_text(const char* path)
{
    wchar_t w[1024];
    MultiByteToWideChar(CP_UTF8, 0, path, -1, w, 1024);
    FILE* fp = _wfopen(w, L"rb");
    if (!fp) return NULL;
    fseek(fp, 0, SEEK_END);
    long n = ftell(fp);
    fseek(fp, 0, SEEK_SET);
    char* buf = n >= 0 ? malloc((size_t)n + 1) : NULL;
    if (buf && fread(buf, 1, (size_t)n, fp) != (size_t)n) { free(buf); buf = NULL; }
    if (buf) buf[n] = 0;
    fclose(fp);
    return buf;
}

static bool parse_component_override(const char* text, component_override* out)
{
    const char* first = strchr(text, ':');
    const char* second = first ? strchr(first + 1, ':') : NULL;
    const char* eq = second ? strchr(second + 1, '=') : NULL;
    if (!first || !second || !eq || first == text || second == first + 1 || eq == second + 1 || !eq[1]
        || second - first - 1 >= sizeof out->type || eq - second - 1 >= sizeof out->field || strlen(eq + 1) > 4096) return false;
    uint32_t entity = 0;
    for (const char* p = text; p < first; p++) {
        if (*p < '0' || *p > '9') return false;
        uint32_t digit = (uint32_t)(*p - '0');
        if (entity > (UINT32_MAX - digit) / 10u) return false;
        entity = entity * 10u + digit;
    }
    for (const char* p = first + 1; p < eq; p++)
        if (p != second && !((*p >= 'a' && *p <= 'z') || (*p >= 'A' && *p <= 'Z') || (*p >= '0' && *p <= '9') || *p == '_')) return false;
    out->entity = entity;
    snprintf(out->type, sizeof out->type, "%.*s", (int)(second - first - 1), first + 1);
    snprintf(out->field, sizeof out->field, "%.*s", (int)(eq - second - 1), second + 1);
    out->json = eq + 1;   /* argv remains alive until run() finishes */
    return true;
}

static bool parse_args(options* o, int argc, char** argv)
{
    o->width = 1280; o->height = 720; o->frames = 0; o->dt = 1.0 / 60.0;
    o->host_port = -1;
    o->record_start = o->record_stop = -1;
    o->suspend_at = -1;
    for (int i = 1; i < argc; i++) {
        const char* a = argv[i];
        const char* next = i + 1 < argc ? argv[i + 1] : NULL;
#define NEED() do { if (!next) { outf(1, "%s needs a value\n", a); return false; } i++; } while (0)
        if (!strcmp(a, "--validation")) o->validation = true;
        else if (!strcmp(a, "--scale") || !strcmp(a, "--display-scale")) { NEED(); o->display_scale = (float)atof(next); }
        else if (!strcmp(a, "--safe-area")) { NEED(); sscanf(next, "%f,%f,%f,%f", &o->safe[0], &o->safe[1], &o->safe[2], &o->safe[3]); }
        else if (!strcmp(a, "--orientation")) {
            NEED();
            o->orientation = !strcmp(next, "portrait") ? SG_ORIENTATION_PORTRAIT : !strcmp(next, "landscape") ? SG_ORIENTATION_LANDSCAPE
                           : !strcmp(next, "portrait-upside-down") ? SG_ORIENTATION_PORTRAIT_UPSIDE_DOWN
                           : !strcmp(next, "landscape-right") ? SG_ORIENTATION_LANDSCAPE_RIGHT : (uint32_t)atoi(next);
        }
        else if (!strcmp(a, "--sound-room")) { NEED(); o->sound_room = (uint32_t)atoi(next); }
        else if (!strcmp(a, "--suspend-at")) { NEED(); o->suspend_at = atoll(next); const char* c = strchr(next, ':'); o->suspend_frames = c ? atoll(c + 1) : 30; }
        else if (!strcmp(a, "--baked")) o->baked = true;
        else if (!strcmp(a, "--data-dir")) { NEED(); snprintf(o->data_dir, sizeof o->data_dir, "%s", next); }
        else if (!strcmp(a, "--frame-rate")) { NEED(); o->frame_rate = (float)atof(next); }
        else if (!strcmp(a, "--headless")) o->headless = true;
        else if (!strcmp(a, "--save-dir")) { NEED(); snprintf(o->save_dir, sizeof o->save_dir, "%s", next); }
        else if (!strcmp(a, "--no-save")) o->no_save = true;
        else if (!strcmp(a, "--touch")) o->touch = true;
        else if (!strcmp(a, "--fullscreen")) o->fullscreen = true;
        else if (!strcmp(a, "--no-pointer-lock")) o->no_lock = true;
        else if (!strcmp(a, "--vsync")) o->vsync = true;
        else if (!strcmp(a, "--width")) { NEED(); o->width = (uint32_t)atoi(next); }
        else if (!strcmp(a, "--height")) { NEED(); o->height = (uint32_t)atoi(next); }
        else if (!strcmp(a, "--frames")) { NEED(); o->frames = (uint32_t)atoi(next); }
        else if (!strcmp(a, "--dt")) { NEED(); o->dt = atof(next); }
        else if (!strcmp(a, "--audio-capture")) { NEED(); SetEnvironmentVariableA("SGPU_AUDIO_CAPTURE", next); }   /* audio_module.c */
        else if (!strcmp(a, "--dump-components")) { NEED(); snprintf(o->dump, sizeof o->dump, "%s", next); }
        else if (!strcmp(a, "--screenshot")) { NEED(); snprintf(o->screenshot, sizeof o->screenshot, "%s", next); }
        else if (!strcmp(a, "--screenshots")) { NEED(); snprintf(o->shots_dir, sizeof o->shots_dir, "%s", next); if (i + 1 < argc) o->shots_from = (uint32_t)atoi(argv[++i]);
            if (i + 1 < argc && argv[i + 1][0] >= '0' && argv[i + 1][0] <= '9') o->shots_every = (uint32_t)atoi(argv[++i]); }
        else if (!strcmp(a, "--assets-root")) { NEED(); snprintf(o->assets_root, sizeof o->assets_root, "%s", next); }
        else if (!strcmp(a, "--tools")) { NEED(); snprintf(o->tools, sizeof o->tools, "%s", next); }
        else if (!strcmp(a, "--cache")) { NEED(); snprintf(o->cache, sizeof o->cache, "%s", next); }
        else if (!strcmp(a, "--input")) { NEED(); free(o->input); o->input = _strdup(next); }
        else if (!strcmp(a, "--input-file")) {
            NEED();
            free(o->input);
            o->input = read_text(next);
            if (!o->input) { outf(1, "can't read --input-file %s\n", next); return false; }
        }
        else if (!strcmp(a, "--host")) { o->host_port = 0; if (next && next[0] >= '0' && next[0] <= '9') { o->host_port = atoi(next); i++; } }
        else if (!strcmp(a, "--join")) { NEED(); snprintf(o->join, sizeof o->join, "%s", next); }
        else if (!strcmp(a, "+connect_lobby")) { NEED(); snprintf(o->join, sizeof o->join, "lobby:%s", next); }      /* Steam starts the game so for who accepts an invitation */
        else if (!strcmp(a, "--name")) { NEED(); snprintf(o->name, sizeof o->name, "%s", next); }
        else if (!strcmp(a, "--updater")) { NEED(); }       /* share.c reads it itself, off the command line */
        else if (!strcmp(a, "--sign") || !strcmp(a, "--verify")) { NEED(); snprintf(o->list, sizeof o->list, "%s", next); o->verify = a[2] == 'v'; }
        else if (!strcmp(a, "--realtime")) o->realtime = true;
        else if (!strcmp(a, "--catch-up")) o->catch_up = true;
        else if (!strcmp(a, "--event-log")) { NEED(); snprintf(o->event_log, sizeof o->event_log, "%s", next); }
        else if (!strcmp(a, "--gpu-times")) { NEED(); snprintf(o->gpu_times, sizeof o->gpu_times, "%s", next); }
        else if (!strcmp(a, "--set-component")) {
            NEED();
            if (o->override_count >= MAX_COMPONENT_OVERRIDES || !parse_component_override(next, &o->overrides[o->override_count])) {
                outf(1, "bad --set-component %s (ENTITY:TYPE:FIELD=JSON, at most %d overrides)\n", next, MAX_COMPONENT_OVERRIDES);
                return false;
            }
            o->override_count++;
        }
        else if (!strcmp(a, "--pace")) { NEED(); o->pace = atof(next); o->realtime = o->pace > 0; }
        else if (!strcmp(a, "--record-dir")) { NEED(); snprintf(o->record_dir, sizeof o->record_dir, "%s", next); }
        else if (!strcmp(a, "--record-start")) { NEED(); o->record_start = atoi(next); }
        else if (!strcmp(a, "--record-stop")) { NEED(); o->record_stop = atoi(next); }
        else if (!strcmp(a, "--record-realtime")) o->record_realtime = true;
        else if (!strcmp(a, "--code-at")) {
            NEED();
            const char* c = strchr(next, ':');
            if (!c || !strchr("hfts", c[1]) || o->code_count == 8) { outf(1, "bad --code-at %s (FRAME:hold|free|take|swap)\n", next); return false; }
            o->code_at[o->code_count].frame = (uint32_t)atoi(next); o->code_at[o->code_count++].what = c[1];
        }
        else if (!strcmp(a, "--edit-at")) {
            NEED();
            file_edit* e = o->edit_count < MAX_EDITS ? &o->edits[o->edit_count] : NULL;
            const char* colon = strchr(next, ':');
            const char* eq = colon ? strchr(colon + 1, '=') : NULL;
            if (!e || !colon || !eq || colon == next || eq == colon + 1 || !eq[1]) {
                outf(1, "bad --edit-at %s (FRAME:TARGET=SOURCE, at most %d)\n", next, MAX_EDITS);
                return false;
            }
            e->frame = (uint32_t)atoi(next);
            snprintf(e->target, sizeof e->target, "%.*s", (int)(eq - colon - 1), colon + 1);
            snprintf(e->source, sizeof e->source, "%s", eq + 1);
            o->edit_count++;
        }
        else if (!strcmp(a, "--resize-at")) {
            NEED();
            const char* size = i + 1 < argc ? argv[++i] : NULL;
            unsigned w = 0, h = 0;
            view_resize* z = o->resize_count < MAX_RESIZES ? &o->resizes[o->resize_count] : NULL;
            if (!z || !size || sscanf(size, "%ux%u", &w, &h) != 2 || w > 16384 || h > 16384 || (!w) != (!h)) {
                outf(1, "bad --resize-at %s %s (FRAME WxH, 0x0 = minimised, at most %d)\n", next, size ? size : "", MAX_RESIZES);
                return false;
            }
            *z = (view_resize){ (uint32_t)atoi(next), w, h };
            o->resize_count++;
        }
        else if (!strcmp(a, "-h") || !strcmp(a, "--help")) { usage(); return false; }
        else if (a[0] == '-' && a[1] == '-') { outf(1, "unknown option %s\n", a); usage(); return false; }
        else snprintf(o->project, sizeof o->project, "%s", a);
#undef NEED
    }
    if (o->width < 1 || o->width > 16384 || o->height < 1 || o->height > 16384) { outf(1, "bad --width/--height\n"); return false; }
    if (o->headless && !o->frames) o->frames = 60;
    if (o->dt <= 0) o->dt = 1.0 / 60.0;
    if (o->host_port >= 0 && o->join[0]) { outf(1, "--host and --join are exclusive\n"); return false; }
    if (o->override_count && !o->headless) { outf(1, "--set-component requires --headless\n"); return false; }
    /* a headless networked run must keep wall-clock time, or it finishes before its peer connects */
    if (o->headless && (o->host_port >= 0 || o->join[0])) o->realtime = true;
    return true;
}

static void exe_dir(char* out, size_t cap)
{
    wchar_t w[MAX_PATH];
    GetModuleFileNameW(NULL, w, MAX_PATH);
    WideCharToMultiByte(CP_UTF8, 0, w, -1, out, (int)cap, NULL, NULL);
    char* s = strrchr(out, '\\');
    if (s) *s = 0;
}

/* --edit-at: TARGET's contents = SOURCE's, written in place (a fresh mtime, unlike CopyFile) */
static bool apply_edit(const file_edit* e)
{
    wchar_t ws[512], wt[512];
    MultiByteToWideChar(CP_UTF8, 0, e->source, -1, ws, 512);
    MultiByteToWideChar(CP_UTF8, 0, e->target, -1, wt, 512);
    FILE* in = _wfopen(ws, L"rb");
    if (!in) return false;
    fseek(in, 0, SEEK_END);
    long n = ftell(in);
    fseek(in, 0, SEEK_SET);
    char* buf = n > 0 ? malloc((size_t)n) : NULL;
    bool ok = n >= 0 && (n == 0 || (buf && fread(buf, 1, (size_t)n, in) == (size_t)n));
    fclose(in);
    FILE* out = ok ? _wfopen(wt, L"wb") : NULL;
    ok = out && (n == 0 || fwrite(buf, 1, (size_t)n, out) == (size_t)n);
    if (out && fclose(out) != 0) ok = false;
    free(buf);
    return ok;
}

static bool file_exists(const char* p)
{
    wchar_t w[1024];
    MultiByteToWideChar(CP_UTF8, 0, p, -1, w, 1024);
    DWORD a = GetFileAttributesW(w);
    return a != INVALID_FILE_ATTRIBUTES;
}

/* --tools / SGPU_TOOL_DIR may be relative: resolve them against the current directory once, so the compilers'
   paths (CreateProcess command lines built from it) don't depend on how the path was spelled */
static void absolute_tools(options* o)
{
    if (!o->tools[0]) return;
    wchar_t w[1024], full[1024];
    if (!MultiByteToWideChar(CP_UTF8, 0, o->tools, -1, w, 1024)) return;
    DWORD n = GetFullPathNameW(w, 1024, full, NULL);
    if (n == 0 || n >= 1024) return;
    WideCharToMultiByte(CP_UTF8, 0, full, -1, o->tools, (int)sizeof o->tools, NULL, NULL);
}

/* development: a .toolchain above the exe (build/) */
static void find_tools(options* o)
{
    if (o->tools[0]) { absolute_tools(o); return; }
    const char* env = getenv("SGPU_TOOL_DIR");
    if (env && *env) { snprintf(o->tools, sizeof o->tools, "%s", env); absolute_tools(o); return; }
    char dir[1024];
    exe_dir(dir, sizeof dir);
    for (int up = 0; up < 5; up++) {
        char cand[1200];
        snprintf(cand, sizeof cand, "%s\\.toolchain\\glslang\\bin\\glslang.exe", dir);
        if (file_exists(cand)) { snprintf(o->tools, sizeof o->tools, "%s\\.toolchain", dir); return; }
        char* s = strrchr(dir, '\\');
        if (!s) break;
        *s = 0;
    }
}

/* ------------------------------------------------------------------ scripted input (tests) */

/* "F:KEY:DOWN" (key 1000-1002 = mouse buttons), "F:m:DX:DY" (raw mouse motion, y down) or "F:p:X:Y" (the pointer at
   view pixel X, Y from the top left: UI tests) at frame F */
/* "F:T:ID:PHASE:X:Y": a finger (PHASE b m e c or 0-3, X Y view pixels from the top left: docs/touch.md) */
typedef struct key_action { uint32_t frame, key; int down; float dx, dy; bool motion, point, touch; uint32_t id; int phase; } key_action;

static int parse_input(const char* s, key_action* out, int max)
{
    int n = 0;
    while (s && *s && n < max) {
        unsigned f, k;
        int d, used = 0;
        float dx, dy;
        char ph;
        if (sscanf(s, "%u:m:%f:%f", &f, &dx, &dy) == 3) out[n++] = (key_action){ .frame = f, .dx = dx, .dy = dy, .motion = true };
        else if (sscanf(s, "%u:p:%f:%f", &f, &dx, &dy) == 3) out[n++] = (key_action){ .frame = f, .dx = dx, .dy = dy, .point = true };
        else if (sscanf(s, "%u:T:%u:%c:%f:%f", &f, &k, &ph, &dx, &dy) == 5)
            out[n++] = (key_action){ .frame = f, .dx = dx, .dy = dy, .point = true, .touch = true, .id = k,
                                     .phase = ph == 'b' ? 0 : ph == 'm' ? 1 : ph == 'e' ? 2 : ph == 'c' ? 3 : ph - '0' };
        else if (sscanf(s, "%u:w:%f", &f, &dx) == 2) out[n++] = (key_action){ .frame = f, .key = 1003, .dx = dx };   /* the wheel, in notches */
        else {
            char word[16] = { 0 };
            if (sscanf(s, "%u:%u:%15[A-Za-z0-9-]", &f, &k, word) == 3) {
                /* DOWN / UP (or 1 / 0) */
                d = _stricmp(word, "down") == 0 ? 1 : _stricmp(word, "up") == 0 ? 0 : atoi(word);
                out[n++] = (key_action){ .frame = f, .key = k, .down = d };
            }
        }
        (void)used;
        const char* semi = strchr(s, ';');
        if (!semi) break;
        s = semi + 1;
    }
    return n;
}

/* ------------------------------------------------------------------ window */

typedef struct app {
    sg_context* ctx;
    sg_game*    game;
    sg_view*    view;
    HWND        hwnd;
    bool        heard_away;      /* the game is heard behind another window, too (1136) */
    bool        locked, allow_lock, quit, again, minimized;      /* again: it quits to start once more by itself */
    bool        ui_modal;           /* a modal UI is open: a click does not capture the mouse */
    bool        soft;               /* ... or kept, the UI drawing the pointer at soft_x, soft_y (moved by the raw mouse) */
    float       soft_x, soft_y;
    int         modal_gap;          /* frames since the UI last reported a modal */
    bool        restart;            /* the scene from its start, before the next frame */
    bool        ui_typing;          /* a text field has the keyboard: the window's own keys are letters */
    bool        no_window_keys;     /* project.json "sgpu.windowKeys": false: the keyboard is the game's */
    uint32_t    restart_key;        /* virtual key: the scene again, 0 = off (Home always does) */
    bool        relock, soft_wanted;
    uint32_t    width, height;
    const options* opts;
    uint32_t    rec_key;        /* virtual key: start / pause / resume recording, 0 = off */
    uint32_t    save_key;       /* virtual key: stop and save, 0 = off */
    bool        sound_key;      /* F10 is down, and it was the sound room's */
    uint32_t    rec_key_down;   /* the recorder key whose press it took: swallow the release too */
    char        rec_dir[1024];
    bool        fps_visible, debug_dirty, debug_unavailable;
    uint32_t    geometry_debug, debug_keys_down;
    uint32_t    fps_frames;
    int64_t     fps_last;
    double      fps_seconds, fps_ms;
} app;

static app g_app;

/* Completed presentation intervals, independently of the game's fixed/update clock. Text changes at most four
   times a second; a half-second smoothing window keeps the counter readable without hiding sustained stalls. */
static void sample_frame_time(app* a, int64_t now, int64_t frequency)
{
    if (a->fps_last) {
        double elapsed = (double)(now - a->fps_last) / (double)frequency;
        if (elapsed > 0.0) {
            a->fps_seconds += elapsed;
            a->fps_frames++;
            if (a->fps_seconds >= 0.25) {
                double sample = a->fps_seconds * 1000.0 / (double)a->fps_frames;
                double blend = 1.0 - exp(-a->fps_seconds / 0.5);
                a->fps_ms = a->fps_ms > 0.0 ? a->fps_ms + (sample - a->fps_ms) * blend : sample;
                a->fps_seconds = 0.0;
                a->fps_frames = 0;
                a->debug_dirty = true;
            }
        }
    }
    a->fps_last = now;
}

static const char* geometry_debug_name(uint32_t mode)
{
    static const char* names[] = { "Off", "Clusters", "LOD levels", "Residency" };
    return names[mode < 4 ? mode : 0];
}

static void player_debug_key(app* a, uint32_t key)
{
    if (key == VK_F9) a->fps_visible = !a->fps_visible;
    else {
        uint32_t mode = (a->geometry_debug + 1) % 4;
        if (sg_game_set_geometry_debug(a->game, mode) != SG_OK) {
            outf(1, "sgpu: geometry debug: %s\n", sg_last_error());
            return;
        }
        a->geometry_debug = mode;
        a->fps_visible = true;
        outf(0, "sgpu: geometry debug: %s\n", geometry_debug_name(mode));
    }
    a->debug_dirty = true;
}

static void update_debug_overlay(app* a)
{
    if (!a->debug_dirty || a->debug_unavailable || !a->width || !a->height) return;
    a->debug_dirty = false;
    bool visible = a->fps_visible;
    char text[512] = { 0 };
    if (a->fps_visible) {
        if (a->fps_ms > 0.0) snprintf(text, sizeof text, "%.0f FPS   %.2f ms\n", 1000.0 / a->fps_ms, a->fps_ms);
        else snprintf(text, sizeof text, "FPS --   -- ms\n");
    }
    size_t used = strlen(text);
    snprintf(text + used, sizeof text - used, "F8 Nanite: %s%s", geometry_debug_name(a->geometry_debug),
        "   F9 hide");
    used = strlen(text);
    if (a->geometry_debug == 2)
        snprintf(text + used, sizeof text - used, "\nBlue: fine   Warm colours: coarse");
    else if (a->geometry_debug == 3)
        snprintf(text + used, sizeof text - used, "\nBlue: pinned   Green: resident\nAmber: streaming   Red: fallback");
    if (a->geometry_debug) {
        sg_virtual_geometry_stats vg = { .size = sizeof vg };
        if (sg_game_get_virtual_geometry_stats(a->game, &vg) == SG_OK) {
            used = strlen(text);
            if (!vg.active) snprintf(text + used, sizeof text - used, "\nNo virtual geometry in this scene");
            else if (!vg.gpu_valid) snprintf(text + used, sizeof text - used, "\nGPU geometry feedback pending");
            else snprintf(text + used, sizeof text - used,
                "\n%u triangles   %u draws\nPages %u/%u   Fallbacks %u",
                vg.selected_triangles, vg.draw_calls, vg.resident_pages, vg.pool_slots, vg.fallback_instances);
        }
    }
    float font_size = (float)a->height / 50.0f;
    if (font_size < 16.0f) font_size = 16.0f;
    if (font_size > 24.0f) font_size = 24.0f;
    sg_overlay_text label = {
        .size = sizeof label,
        .flags = SG_OVERLAY_ON_TOP | SG_TEXT_SCREEN | SG_TEXT_ALIGN_RIGHT,
        .text = text, .position = { (float)a->width - 16.0f, 14.0f, 0.0f },
        .color = 0xfff5f5f5u, .outline_color = 0xff101010u,
        .font_size = font_size, .outline = 1.5f, .weight = 600.0f,
    };
    if (sg_game_set_runtime_overlay_text(a->game, visible ? &label : NULL, visible ? 1 : 0) != SG_OK) {
        outf(1, "sgpu: performance overlay unavailable: %s\n", sg_last_error());
        a->debug_unavailable = true;   /* a scene-less shader project can still run */
    }
}

/* ------------------------------------------------------------------ video recorder */

/* "P", "F9", "0"... → a virtual key; "" / "none" / "off" → 0 */
static uint32_t parse_key_name(const char* s)
{
    if (!s || !s[0] || !_stricmp(s, "none") || !_stricmp(s, "off")) return 0;
    if ((s[0] == 'F' || s[0] == 'f') && s[1] >= '1' && s[1] <= '9') {
        int n = atoi(s + 1);
        if (n >= 1 && n <= 24) return (uint32_t)(VK_F1 + n - 1);
    }
    if (!s[1]) {
        char c = s[0];
        if (c >= 'a' && c <= 'z') c = (char)(c - 32);
        if ((c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')) return (uint32_t)c;
    }
    return 0;
}

static const GUID k_folder_desktop = { 0xB4BFCC3A, 0xDB2C, 0x424C, { 0xB0, 0x29, 0x7F, 0xE9, 0x9A, 0x87, 0xC6, 0x41 } };

/* the user's Desktop (a OneDrive-redirected one too), else %USERPROFILE%\Desktop */
static void desktop_dir(char* out, size_t cap)
{
    out[0] = 0;
    PWSTR w = NULL;
    if (SUCCEEDED(SHGetKnownFolderPath(&k_folder_desktop, 0, NULL, &w)) && w)
        WideCharToMultiByte(CP_UTF8, 0, w, -1, out, (int)cap, NULL, NULL);
    if (w) CoTaskMemFree(w);
    if (!out[0]) {
        const char* home = getenv("USERPROFILE");
        snprintf(out, cap, "%s\\Desktop", home && home[0] ? home : ".");
    }
}

/* recorder settings: project.json "sgpu.recorder" (key, enabled, dir), --record-dir */
static void recorder_setup(app* a, const options* o)
{
    char v[1024];
    a->opts = o;
    a->restart_key = 'N';
    if (sg_game_project_value(a->game, "sgpu.restartKey", v, sizeof v)) a->restart_key = parse_key_name(v);
    a->rec_key = 'P';
    if (sg_game_project_value(a->game, "sgpu.recorder.key", v, sizeof v)) a->rec_key = parse_key_name(v);
    a->save_key = 'O';
    if (sg_game_project_value(a->game, "sgpu.recorder.saveKey", v, sizeof v)) a->save_key = parse_key_name(v);
    if (a->save_key == a->rec_key) a->save_key = 0;
    if (sg_game_project_value(a->game, "sgpu.recorder.enabled", v, sizeof v) && !strcmp(v, "false")) a->rec_key = a->save_key = 0;
    a->no_window_keys = sg_game_project_value(a->game, "sgpu.windowKeys", v, sizeof v) && !strcmp(v, "false");
    if (a->no_window_keys) a->rec_key = a->save_key = a->restart_key = 0;
    if (o->record_dir[0]) snprintf(a->rec_dir, sizeof a->rec_dir, "%s", o->record_dir);
    else if (sg_game_project_value(a->game, "sgpu.recorder.dir", v, sizeof v) && v[0]) {
        /* "%USERPROFILE%\Videos"-style variables are expanded; a relative folder is the project's */
        char ex[1024];
        wchar_t wv[1024], wx[1024];
        MultiByteToWideChar(CP_UTF8, 0, v, -1, wv, 1024);
        if (ExpandEnvironmentStringsW(wv, wx, 1024)) WideCharToMultiByte(CP_UTF8, 0, wx, -1, ex, sizeof ex, NULL, NULL);
        else snprintf(ex, sizeof ex, "%s", v);
        bool abs = (ex[0] && ex[1] == ':') || ex[0] == '\\' || ex[0] == '/';
        char base[1024];
        snprintf(base, sizeof base, "%s", o->project);
        size_t n = strlen(base);
        if (n > 5 && !_stricmp(base + n - 5, ".json")) {
            char* s = strrchr(base, '\\');
            char* t = strrchr(base, '/');
            if (t > s) s = t;
            if (s) *s = 0; else snprintf(base, sizeof base, ".");
        }
        if (abs) snprintf(a->rec_dir, sizeof a->rec_dir, "%s", ex);
        else snprintf(a->rec_dir, sizeof a->rec_dir, "%s\\%s", base, ex);
    } else desktop_dir(a->rec_dir, sizeof a->rec_dir);
}

static void json_escape(const char* in, char* out, size_t cap)
{
    size_t k = 0;
    for (const char* c = in; *c && k + 3 < cap; c++) {
        if (*c == '\\' || *c == '"') out[k++] = '\\';
        out[k++] = (unsigned char)*c < 32 ? ' ' : *c;
    }
    out[k] = 0;
}

static void print_record_status(app* a)
{
    sg_record_status st = { .size = sizeof st };
    if (sg_view_record_status(a->view, &st) != SG_OK || !st.path[0]) return;
    char path[2100], err[600], enc[300];
    json_escape(st.path, path, sizeof path);
    json_escape(st.error, err, sizeof err);
    json_escape(st.encoder, enc, sizeof enc);
    outf(0, "SGPU_RECORD {\"path\":\"%s\",\"seconds\":%.3f,\"frames\":%llu,\"presented\":%llu,\"duplicated\":%llu,\"dropped\":%llu,\"bytes\":%llu,\"encoder\":\"%s\",\"stop_reason\":%d,\"error\":\"%s\"}\n",
         path, st.seconds, (unsigned long long)st.frames, (unsigned long long)st.presented, (unsigned long long)st.duplicated,
         (unsigned long long)st.dropped, (unsigned long long)st.bytes, enc, st.stop_reason, err);
}

static bool recording(app* a)
{
    sg_record_status st = { .size = sizeof st };
    return a->view && sg_view_record_status(a->view, &st) == SG_OK && st.recording;
}

static bool record_paused(app* a)
{
    sg_record_status st = { .size = sizeof st };
    return a->view && sg_view_record_status(a->view, &st) == SG_OK && st.recording && st.paused;
}

/* stop (finalized in the background in a window, which shows "Saved: ..."; at once headless) */
static void recorder_stop(app* a, bool wait)
{
    if (!recording(a)) return;
    bool headless = a->opts && a->opts->headless;
    sg_view_record_stop(a->view, wait || headless);
    if (headless) print_record_status(a);
}

/* P: start a new timestamped file, then pause / resume it (O saves) */
static void recorder_toggle(app* a)
{
    if (!a->view || !a->opts) return;
    const options* o = a->opts;
    if (recording(a)) {
        bool p = !record_paused(a);
        sg_view_record_pause(a->view, p);
        if (o->headless) outf(0, "sgpu: [f%u] recording %s\n", g_frame, p ? "paused" : "resumed");
        return;
    }
    char name[128];
    const char* gn = sg_game_name(a->game);
    snprintf(name, sizeof name, "%s", gn && gn[0] ? gn : "A&GPU");
    for (char* c = name; *c; c++) if (strchr("<>:\"/\\|?*", *c) || (unsigned char)*c < 32) *c = '_';
    SYSTEMTIME t;
    GetLocalTime(&t);
    char path[1300];
    for (int n = 1; n < 100; n++) {
        char suffix[16] = "";
        if (n > 1) snprintf(suffix, sizeof suffix, "_%d", n);
        snprintf(path, sizeof path, "%s\\%s_%04u-%02u-%02u_%02u-%02u-%02u%s.mp4", a->rec_dir, name, t.wYear, t.wMonth, t.wDay,
                 t.wHour, t.wMinute, t.wSecond, suffix);
        if (!file_exists(path)) break;
    }
    bool fixed = o->headless && !o->record_realtime;
    sg_record_desc d = {
        .size = sizeof d, .path = path,
        .flags = fixed ? SG_RECORD_NO_DROP : 0,
        .fixed_dt = fixed ? o->dt : 0,
    };
    if (sg_view_record_start(a->view, &d) != SG_OK) {
        outf(1, "sgpu: recording failed: %s\n", sg_last_error());
        if (o->headless) print_record_status(a);
    }
}

static uint32_t js_key(WPARAM vk, LPARAM lp)
{
    (void)lp;
    switch (vk) {
    case VK_LSHIFT: case VK_RSHIFT: return 16;
    case VK_LCONTROL: case VK_RCONTROL: return 17;
    case VK_LMENU: case VK_RMENU: return 18;
    default: return (uint32_t)vk & 255;   /* Windows virtual-key codes are the browser's keyCodes */
    }
}

/* What the hand doesn't hold is never held. A key's way up can get lost although the window keeps the focus: an overlay that draws into it (Steam's,
   Shift+Tab) takes the messages for itself from the moment it opens. The game had SHIFT down for two minutes then, and its hero dashed whenever they
   could. So what went down in the window is compared with the keyboard itself: up there for a tenth of a second, and the game hears it. Only keys the
   keyboard had down when their message came: a test that posts messages has none, nor has a mouse whose buttons are swapped. */
static struct { uint8_t down[256]; ULONGLONG up_at[256]; } g_real;
static void real_key(WPARAM vk, bool down)
{
    vk &= 255;
    g_real.down[vk] = down && (GetAsyncKeyState((int)vk) & 0x8000) ? 1 : 0;
    g_real.up_at[vk] = 0;
}
static void keys_true(app* a)
{
    ULONGLONG now = GetTickCount64();
    for (int vk = 1; vk < 256; vk++) {
        if (!g_real.down[vk]) continue;
        if (GetAsyncKeyState(vk) & 0x8000) { g_real.up_at[vk] = 0; continue; }
        if (!g_real.up_at[vk]) { g_real.up_at[vk] = now; continue; }      /* (its message may be on the way) */
        if (now - g_real.up_at[vk] < 100) continue;
        g_real.down[vk] = 0;
        if (!a->game) continue;
        if (vk == VK_LBUTTON || vk == VK_RBUTTON || vk == VK_MBUTTON) sg_input_mouse_button(a->game, vk == VK_LBUTTON ? 0 : vk == VK_RBUTTON ? 1 : 2, 0);
        else sg_input_key(a->game, js_key((WPARAM)vk, 0), 0);
        outf(0, "[info] player: key %d is up, though the window was never told: let go\n", vk);
    }
}

static void set_lock(app* a, bool on)
{
    if (a->soft) { a->soft = false; sg_input_set_soft_cursor(a->game, 0); }
    if (on == a->locked) return;
    a->locked = on;
    sg_input_set_pointer_lock(a->game, on);
    if (on) {
        RECT r;
        GetClientRect(a->hwnd, &r);
        MapWindowPoints(a->hwnd, NULL, (POINT*)&r, 2);
        ClipCursor(&r);
        while (ShowCursor(FALSE) >= 0) {}
    } else {
        ClipCursor(NULL);
        while (ShowCursor(TRUE) < 0) {}
        /* the pointer comes back as an arrow in the middle of the view. While it was locked its shape was none, and a
           shape only changes on a mouse move over the window: a remote desktop client that draws the pointer itself
           (Shadow) showed nothing until then, so the shape is set and the pointer moved here. */
        SetCursor(LoadCursorW(NULL, (LPCWSTR)IDC_ARROW));
        RECT r;
        if (GetForegroundWindow() == a->hwnd && GetClientRect(a->hwnd, &r)) {
            POINT c = { (r.left + r.right) / 2, (r.top + r.bottom) / 2 };
            ClientToScreen(a->hwnd, &c);
            SetCursorPos(c.x, c.y);
        }
    }
}

/* Page Down / Page Up: the next / previous of the project's scenes. project.json names them in "sgpu.switch", a
   comma-separated list of manifests next to it ("project.json, project-alley.json, project-street.json"); the player
   starts itself again on the chosen one with the rest of its command line and leaves. */
static char g_project_arg[1024];
static void switch_scene(app* a, int step)
{
    char list[512], here[1024];
    if (!a->game || !g_project_arg[0]) return;
    /* Home (step 0): the same scene from its start, whether or not the project lists others */
    if (step != 0 && (sg_game_project_value(a->game, "sgpu.switch", list, sizeof list) <= 0 || !list[0])) return;
    if (step == 0) list[0] = 0;
    char* names[16];
    int n = 0;
    for (char* t = strtok(list, ","); t && n < 16; t = strtok(NULL, ",")) {
        while (*t == ' ') t++;
        size_t len = strlen(t);
        while (len && t[len - 1] == ' ') t[--len] = 0;
        if (len) names[n++] = t;
    }
    if (step != 0 && n < 2) return;
    snprintf(here, sizeof here, "%s", g_project_arg);
    size_t len = strlen(here);
    bool file = len > 5 && !_stricmp(here + len - 5, ".json");
    char* slash = strrchr(here, '\\');
    char* other = strrchr(here, '/');
    if (other > slash) slash = other;
    const char* current = file ? (slash ? slash + 1 : here) : "project.json";
    int at = 0;
    for (int i = 0; i < n; i++) if (!_stricmp(names[i], current)) at = i;
    const char* next = step == 0 ? current : names[((at + step) % n + n) % n];
    char target[1200];
    if (step == 0) snprintf(target, sizeof target, "%s", g_project_arg);
    else if (!file) snprintf(target, sizeof target, "%s\\%s", here, next);
    else if (slash) { slash[1] = 0; snprintf(target, sizeof target, "%s%s", here, next); }
    else snprintf(target, sizeof target, "%s", next);

    char exe[MAX_PATH], cmd[8192];
    GetModuleFileNameA(NULL, exe, sizeof exe);
    int used = snprintf(cmd, sizeof cmd, "\"%s\" \"%s\"", exe, target);
    for (int i = 1; i < __argc && used < (int)sizeof cmd - 2; i++) {
        if (!strcmp(__argv[i], g_project_arg)) continue;
        used += snprintf(cmd + used, sizeof cmd - (size_t)used, " \"%s\"", __argv[i]);
    }
    STARTUPINFOA si = { .cb = sizeof si };
    PROCESS_INFORMATION pi;
    if (!CreateProcessA(NULL, cmd, NULL, NULL, FALSE, 0, NULL, NULL, &si, &pi)) return;
    CloseHandle(pi.hThread);
    CloseHandle(pi.hProcess);
    a->quit = a->again = true;
}

static const char* clock_now(void);
static LRESULT CALLBACK wndproc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp)
{
    app* a = &g_app;
    switch (msg) {
    case WM_CLOSE: a->quit = true; return 0;
    case WM_ACTIVATE: {
        /* (a page of ours that is a window of its own, F6, F7, F10, comes over it as well: what a freeze is held against) */
        DWORD who = 0;
        if (lp) GetWindowThreadProcessId((HWND)lp, &who);
        outf(0, "[info] window: %s: %s%s\n", clock_now(), LOWORD(wp) == WA_INACTIVE ? "another one is in front" : "in front", who == GetCurrentProcessId() ? " (one of our own pages)" : "");
        break;
    }
    case WM_SIZE:
        a->minimized = wp == SIZE_MINIMIZED;
        a->width = LOWORD(lp); a->height = HIWORD(lp);
        a->debug_dirty = true;
        if (a->minimized) { a->fps_last = 0; a->fps_seconds = 0.0; a->fps_frames = 0; }
        if (a->view && a->width && a->height) sg_view_resize(a->view, a->width, a->height);
        if (a->locked) {
            RECT r;
            GetClientRect(hwnd, &r);
            MapWindowPoints(hwnd, NULL, (POINT*)&r, 2);
            ClipCursor(&r);
        }
        return 0;
    case WM_KILLFOCUS:
        if (a->game) sg_input_focus_lost(a->game);
        memset(&g_real, 0, sizeof g_real);
        a->debug_keys_down = 0;
        set_lock(a, false);
        return 0;
    case WM_CHAR: if (fb_key(msg, wp, lp)) return 0; break;
    case WM_KEYDOWN: case WM_SYSKEYDOWN:
        if (fb_key(msg, wp, lp)) return 0;       /* the feedback window is up: letters are its */
        if (wp == VK_ESCAPE && a->locked && !a->soft) { set_lock(a, false); return 0; }
        if (!a->ui_typing && ((a->rec_key && wp == a->rec_key) || (a->save_key && wp == a->save_key)) &&
            !(GetKeyState(VK_CONTROL) & 0x8000) && !(GetKeyState(VK_MENU) & 0x8000)) {
            /* the recorder's keys: the game never sees them */
            if (!(lp & (1 << 30))) { if (wp == a->rec_key) recorder_toggle(a); else recorder_stop(a, false); }
            a->rec_key_down = (uint32_t)wp;
            return 0;
        }
        if (wp == VK_F4 && (GetKeyState(VK_MENU) & 0x8000)) { a->quit = true; return 0; }
        /* F10: what was just heard (heard.c; the sound room is a button in there), for a game with a list of sounds; else the key is the game's */
        if (a->game && wp == VK_F10 && ow_mine(a->game) && !(GetKeyState(VK_CONTROL) & 0x8000) && !(GetKeyState(VK_MENU) & 0x8000) && !(GetKeyState(VK_SHIFT) & 0x8000)) {
            if (lp & (1 << 30)) return 0;
            if (sr_pauses() ? sr_toggle() : hd_toggle()) { a->sound_key = true; set_lock(a, false); return 0; }
        }
        if (!a->ui_typing && !a->no_window_keys && (wp == VK_NEXT || wp == VK_PRIOR) && !(lp & 0x40000000)) { switch_scene(a, wp == VK_NEXT ? 1 : -1); return 0; }
        /* N (or Home): the scene again from its start, in this window (a recording goes on); not while a menu is up,
           where N is a letter to type */
        if (!a->ui_typing && !a->no_window_keys && (wp == VK_HOME || (a->restart_key && wp == a->restart_key && !a->ui_modal)) && !(lp & 0x40000000)) { a->restart = true; return 0; }
        if (a->game && !a->no_window_keys && (wp == VK_F8 || wp == VK_F9) &&
            !(GetKeyState(VK_CONTROL) & 0x8000) && !(GetKeyState(VK_MENU) & 0x8000) &&
            (!(lp & (1 << 30)) || (a->debug_keys_down & (1u << (wp - VK_F8))))) {
            if (!(lp & (1 << 30))) player_debug_key(a, (uint32_t)wp);
            a->debug_keys_down |= 1u << (wp - VK_F8);
            return 0;
        }
        if (a->game && !(lp & (1 << 30))) { real_key(wp, true); sg_input_key(a->game, js_key(wp, lp), 1); }
        return 0;
    case WM_KEYUP: case WM_SYSKEYUP:
        { static int lose = -1; if (lose < 0) { const char* s = getenv("SGPU_LOSE_KEY_UP"); lose = s ? atoi(s) : 0; } if (lose && (int)wp == lose) return 0; }      /* (a test: as an overlay does it) */
        real_key(wp, false);
        if (fb_key(msg, wp, lp)) return 0;
        if (wp == VK_F10 && a->sound_key) { a->sound_key = false; return 0; }
        if (a->rec_key_down && wp == a->rec_key_down) { a->rec_key_down = 0; return 0; }
        if ((wp == VK_F8 || wp == VK_F9) && (a->debug_keys_down & (1u << (wp - VK_F8)))) {
            a->debug_keys_down &= ~(1u << (wp - VK_F8));
            return 0;
        }
        if (a->game) sg_input_key(a->game, js_key(wp, lp), 0);
        return 0;
    case WM_MOUSEMOVE:
        if (a->game && !a->soft) sg_input_mouse_move(a->game, (float)(short)LOWORD(lp), (float)a->height - (float)(short)HIWORD(lp));
        return 0;
    case WM_MOUSEWHEEL:
        if (a->game) sg_input_mouse_wheel(a->game, (float)GET_WHEEL_DELTA_WPARAM(wp) / (float)WHEEL_DELTA);
        return 0;
    case WM_LBUTTONDOWN: case WM_RBUTTONDOWN: case WM_MBUTTONDOWN: {
        int b = msg == WM_LBUTTONDOWN ? 0 : msg == WM_RBUTTONDOWN ? 1 : 2;
        /* the click that captures the mouse is the window's, not the game's: it fires nothing */
        if (a->allow_lock && !a->locked && b == 0 && !a->ui_modal) { set_lock(a, true); return 0; }
        SetCapture(hwnd);
        if (a->game) {
            if (!a->soft) sg_input_mouse_move(a->game, (float)(short)LOWORD(lp), (float)a->height - (float)(short)HIWORD(lp));
            real_key(b == 0 ? VK_LBUTTON : b == 1 ? VK_RBUTTON : VK_MBUTTON, true);
            sg_input_mouse_button(a->game, b, 1);
        }
        return 0;
    }
    case WM_LBUTTONUP: case WM_RBUTTONUP: case WM_MBUTTONUP: {
        int b = msg == WM_LBUTTONUP ? 0 : msg == WM_RBUTTONUP ? 1 : 2;
        ReleaseCapture();
        real_key(b == 0 ? VK_LBUTTON : b == 1 ? VK_RBUTTON : VK_MBUTTON, false);
        if (a->game) sg_input_mouse_button(a->game, b, 0);
        fb_refocus();
        return 0;
    }
    case WM_INPUT: {
        RAWINPUT ri;
        UINT size = sizeof ri;
        if (GetRawInputData((HRAWINPUT)lp, RID_INPUT, &ri, &size, sizeof(RAWINPUTHEADER)) != (UINT)-1 &&
            ri.header.dwType == RIM_TYPEMOUSE && !(ri.data.mouse.usFlags & MOUSE_MOVE_ABSOLUTE) && a->game) {
            sg_input_mouse_delta(a->game, (float)ri.data.mouse.lLastX, (float)ri.data.mouse.lLastY);
            if (a->soft) {
                a->soft_x += (float)ri.data.mouse.lLastX; a->soft_y += (float)ri.data.mouse.lLastY;
                a->soft_x = a->soft_x < 0 ? 0 : a->soft_x > (float)a->width - 1 ? (float)a->width - 1 : a->soft_x;
                a->soft_y = a->soft_y < 0 ? 0 : a->soft_y > (float)a->height - 1 ? (float)a->height - 1 : a->soft_y;
                sg_input_mouse_move(a->game, a->soft_x, (float)a->height - a->soft_y);
            }
        }
        return DefWindowProcW(hwnd, msg, wp, lp);
    }
    case WM_SETCURSOR:
        if (LOWORD(lp) == HTCLIENT) { SetCursor(a->locked ? NULL : cu_now(hwnd)); return TRUE; }
        break;
    }
    return DefWindowProcW(hwnd, msg, wp, lp);
}

static void dpi_aware(void)
{
    typedef BOOL (WINAPI *set_ctx_fn)(HANDLE);
    HMODULE u = GetModuleHandleW(L"user32.dll");
    set_ctx_fn f = u ? (set_ctx_fn)(void*)GetProcAddress(u, "SetProcessDpiAwarenessContext") : NULL;
    if (f) f((HANDLE)-4 /* DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 */);
    else SetProcessDPIAware();
}

/* The whole screen or a window, while it runs (a game's settings: event 1114, a = 1 the whole screen, 0 a window) and kept in
   window.txt with the saves: --fullscreen and --width only count until somebody has chosen. The game sees it by key 247, which
   is down while it is the whole screen. */
static const char* clock_now(void);
static void whole_screen(app* a, bool on, bool keep)
{
    MONITORINFO m = { sizeof m };
    if (!a->hwnd || !GetMonitorInfoW(MonitorFromWindow(a->hwnd, MONITOR_DEFAULTTONEAREST), &m)) return;
    bool is = !(GetWindowLongPtrW(a->hwnd, GWL_STYLE) & WS_CAPTION);
    if (is != on) {
        outf(0, "[info] window: %s: %s\n", clock_now(), on ? "the whole screen" : "a window");
        static WINDOWPLACEMENT was = { sizeof was };
        static bool known;
        if (on) {
            known = GetWindowPlacement(a->hwnd, &was) != 0;
            SetWindowLongPtrW(a->hwnd, GWL_STYLE, (LONG_PTR)(WS_POPUP | WS_VISIBLE));
            SetWindowPos(a->hwnd, HWND_TOP, m.rcMonitor.left, m.rcMonitor.top, m.rcMonitor.right - m.rcMonitor.left, m.rcMonitor.bottom - m.rcMonitor.top, SWP_FRAMECHANGED | SWP_NOOWNERZORDER);
        } else {
            SetWindowLongPtrW(a->hwnd, GWL_STYLE, (LONG_PTR)(WS_OVERLAPPEDWINDOW | WS_VISIBLE));
            if (known) { SetWindowPlacement(a->hwnd, &was); SetWindowPos(a->hwnd, NULL, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_FRAMECHANGED | SWP_NOOWNERZORDER); }
            else {
                /* it began on the whole screen: a window of 16:9, three quarters as high as there is room, in the middle */
                int room_w = m.rcWork.right - m.rcWork.left, room_h = m.rcWork.bottom - m.rcWork.top, h = room_h * 3 / 4, w = h * 16 / 9;
                if (w > room_w * 9 / 10) { w = room_w * 9 / 10; h = w * 9 / 16; }
                RECT r = { 0, 0, w, h };
                AdjustWindowRect(&r, WS_OVERLAPPEDWINDOW, FALSE);
                w = r.right - r.left; h = r.bottom - r.top;
                SetWindowPos(a->hwnd, HWND_TOP, m.rcWork.left + (room_w - w) / 2, m.rcWork.top + (room_h - h) / 2, w, h, SWP_FRAMECHANGED | SWP_NOOWNERZORDER);
            }
        }
    }
    if (a->game) signal_set(a->game, 247u, on);
    if (keep) sv_write(L"window.txt", on ? "whole screen\n" : "window\n", on ? 13 : 7);
}

/* the player's settings for a slower card (event 1131): how much of the window's width and height the scene is drawn with, and how many pictures a second at most (0: as many as the screen shows;
   below 0: as many as the card can, for the moment in which the game measures it. A card that waits for the screen clocks down, and its times say nothing then).
   The game says it at its start and whenever it changes; the same once more does nothing. */
static int g_vsync;      /* --vsync */
static void picture(app* a, float scale, float most, float took)
{
    static float was_scale = 1, was_most = 0, was_took = 0;
    if ((scale != was_scale || most != was_most) && most >= 0) { char what[120]; snprintf(what, sizeof what, "scene at %.0f %%, %.0f a second at most", (scale > 0 && scale <= 1 ? scale : 1) * 100, most); sg_game_tell_change(a->game, what); }
    if (took > 0 && took != was_took) { was_took = took; outf(0, "[info] picture: measured, the card takes %.2f ms for one\n", took); }
    if (!(scale > 0) || scale > 1) scale = 1;
    most = most < 0 ? -1 : most >= 1 && most <= 1000 ? most : 0;
    if (scale != was_scale) { was_scale = scale; sg_game_set_render_scale(a->game, scale); outf(0, "[info] picture: the scene is drawn with %.0f %% of the window's width and height\n", scale * 100.0); }
    if (most != was_most && (most < 0 || was_most < 0)) {
        sg_view_set_vsync(a->view, most < 0 ? 0 : g_vsync);
        if (most < 0) outf(0, "[info] picture: as many a second as the card can, to measure it\n");
    }
    if (most != was_most && most < 0) { was_most = most; sg_view_set_frame_rate(a->view, 0); }
    if (most != was_most) { was_most = most; sg_view_set_frame_rate(a->view, most); if (most > 0) outf(0, "[info] picture: %.0f a second at most\n", most); else outf(0, "[info] picture: as many a second as the screen shows\n"); }
}

/* ---- several savegames (saves.c). The game's word: event 1133, a = the number of the one it wants (from 0 on); 1132: what one is called, 4 letters each in a, b, c, 3 each in x and y, and
   its number in z. The change, without a new start of the program: what the old one still has on its way is fetched and written, its files are closed, then the folder changes, the new one's numbers are put where
   the game begins, and it goes back to its beginning. Not in a game with others, and not while programs are still being built.
   Tests: SGPU_SAVEGAME_AT="picture:number,picture:number" (numbers from 1 on). */
static struct { int want; uint32_t wait; bool by_script; } g_savegame = { -1, 0, false };
static void savegame_event(const sg_event* e)
{
    /* (1134: when one could walk, and the hero's first step; y: since the first key. More than a moment there, and the keys went nowhere) */
    if (e->type == 1134u) { if (e->a) outf(0, "[info] player: the hero's first step, %.1f s after one could walk and %.1f s after the first key\n", (double)e->x, (double)e->y); else outf(0, "[info] player: one can walk now\n"); return; }
    if (e->type == 1133u) { if (e->a < sv_games() && g_savegame.want < 0) { g_savegame.want = (int)e->a; g_savegame.wait = 15; } return; }
    wchar_t name[20];
    uint32_t n = 0;
    const uint32_t u[3] = { e->a, e->b, e->c }, v[2] = { (uint32_t)e->x, (uint32_t)e->y };
    for (; n < 16; n++) { const uint32_t c = n < 12 ? u[n / 4] >> (8 * (n % 4)) & 255u : v[(n - 12) / 3] >> (8 * ((n - 12) % 3)) & 255u; if (!c) break; name[n] = (wchar_t)c; }
    name[n] = 0;
    if (e->z >= 0 && e->z < (float)sv_games()) sv_call((uint32_t)e->z, name);
}

static void savegame_frame(app* a, options* o, bool kept, uint32_t picture, bool by_hand)
{
    static const char* script = NULL;
    static bool looked;
    if (!looked) { looked = true; script = getenv("SGPU_SAVEGAME_AT"); }
    if (script && *script && g_savegame.want < 0) {
        unsigned at = 0, to = 0;
        if (sscanf(script, "%u:%u", &at, &to) != 2) script = NULL;
        else if (picture >= at) { if (to && to <= sv_games()) { g_savegame.want = (int)to - 1; g_savegame.wait = 1; } script = strchr(script, ','); if (script) script++; }
    }
    if (g_savegame.want < 0 || (g_savegame.wait && --g_savegame.wait)) return;
    const uint32_t to = (uint32_t)g_savegame.want;
    if (to == sv_game()) { g_savegame.want = -1; return; }
    uint32_t done = 0, total = 0;
    if (sg_game_loading(a->game, &done, &total)) return;      /* (as soon as all is there) */
    g_savegame.want = -1;
    sg_net_info i = { .size = sizeof i };
    if (!kept || (sg_net_get_info(a->game, &i) == SG_OK && i.role)) { outf(1, "[warn] savegame: number %u not now: %s\n", to + 1, kept ? "in a game with others" : "this run keeps nothing"); return; }
    sg_alive("another savegame");
    /* 1. all the card still has on its way, into the old one's files (sg_game_reset waits for it; nothing is drawn or reckoned before the next update) */
    if (sg_game_reset(a->game) != SG_OK) { outf(1, "[warn] savegame: %s\n", sg_last_error()); return; }
    sg_event evs[256];
    uint32_t n;
    while (sg_game_poll_events(a->game, evs, 256, &n) == SG_OK && n)
        for (uint32_t k = 0; k < n; k++) if (evs[k].type >= 1100u && evs[k].type <= 1108u) sv_event(&evs[k]); else if (evs[k].type == 1132u) savegame_event(&evs[k]); else dy_event(&evs[k]);
    dy_close();
    sg_game_save_close(a->game);
    sv_settle();
    /* 2. the folder. (It can't be changed: the old one is loaded anew, for the game has gone back to its beginning.) */
    const bool changed = sv_choose(to);
    /* 3. the new one's numbers and files */
    char where[2200];
    sv_load_again(a->game);
    if (sv_game_dir(o->save_dir, where, sizeof where) && sg_game_save_enable(a->game, where) != SG_OK) outf(1, "sgpu: %s\n", sg_last_error());
    sg_game_set_time_scale(a->game, 1);
    signal_set(a->game, 239u, by_hand);
    outf(0, "[info] savegame: number %u %s\n", sv_game() + 1, changed ? "is loaded" : "goes on");
}

/* The picture stands: the driver waits for a picture of the window, and Windows doesn't give one back (sg_stuck_set, src/core/view.c). After three seconds a window, and the setting stays there until somebody changes it. */
static unsigned long long g_stood_before;       /* GetTickCount64 when the program before this one started it for that, 0: it didn't */
static void stuck_window(void* user)
{
    app* a = user;
    if (GetWindowLongPtrW(a->hwnd, GWL_STYLE) & WS_CAPTION) return;      /* (it is one already) */
    whole_screen(a, false, true);
    bd_line("Now in a window", "Windows showed no picture any more.", L"Whole screen: Settings", 14);
}
/* After fifteen: once more from the start, into the same run (as after any end nobody wanted: running.txt still lies there). Not twice within five minutes: then the new one got no picture either, and it only ends. On the watcher's thread; the main thread stands in the driver, so
   nothing is taken down */
static void once_more(const char* why)
{
    unsigned long long now = GetTickCount64();
    char t[32];
    bool twice = g_stood_before && now - g_stood_before < 300000ull, ok = false;
    if (!twice) { snprintf(t, sizeof t, "%llu", now); SetEnvironmentVariableA("SGPU_STOOD_ANEW", t); SetEnvironmentVariableA("SGPU_STOOD_WHY", why); ok = sh_once_more(); }
    sg_stuck_say(twice ? "end, no second restart: the last one was less than five minutes ago" : ok ? "restart, the new game is started" : "end, the new game can't be started");
    TerminateProcess(GetCurrentProcess(), 4);
}
static void stuck_anew(void* user) { (void)user; once_more("picture"); }

/* the one started anew: Windows may still show nothing (its own dwm.exe had hung as well, 30 December 2026). Is there no window with pictures after half a minute, it ends */
static volatile LONG g_window_made;
static DWORD WINAPI window_watch(LPVOID unused)
{
    (void)unused;
    for (int i = 0; i < 60 && !g_window_made; i++) Sleep(500);
    if (g_window_made) return 0;
    sg_stuck_say("end, no window came after 30 s");
    TerminateProcess(GetCurrentProcess(), 4);
    return 0;
}

/* for the log: when the whole screen and a window change places, and who is in front */
static const char* clock_now(void)
{
    static char t[16];
    SYSTEMTIME w;
    GetLocalTime(&w);
    snprintf(t, sizeof t, "%02d:%02d:%02d", w.wHour, w.wMinute, w.wSecond);
    return t;
}

static HWND create_window(const options* o)
{
    WNDCLASSEXW wc = { sizeof wc };
    wc.style = CS_HREDRAW | CS_VREDRAW;
    wc.lpfnWndProc = wndproc;
    wc.hInstance = GetModuleHandleW(NULL);
    wc.hCursor = LoadCursorW(NULL, (LPCWSTR)IDC_ARROW);
    wc.hIcon = LoadIconW(wc.hInstance, MAKEINTRESOURCEW(1));
    if (!wc.hIcon) wc.hIcon = LoadIconW(NULL, (LPCWSTR)IDI_APPLICATION);
    wc.lpszClassName = L"sgpu-player";
    RegisterClassExW(&wc);
    DWORD style = WS_OVERLAPPEDWINDOW;
    int x = CW_USEDEFAULT, y = CW_USEDEFAULT, w, h;
    if (o->fullscreen) {
        style = WS_POPUP;
        MONITORINFO mi = { sizeof mi };
        GetMonitorInfoW(MonitorFromPoint((POINT){ 0, 0 }, MONITOR_DEFAULTTOPRIMARY), &mi);
        x = mi.rcMonitor.left; y = mi.rcMonitor.top;
        w = mi.rcMonitor.right - mi.rcMonitor.left; h = mi.rcMonitor.bottom - mi.rcMonitor.top;
    } else {
        RECT r = { 0, 0, (LONG)o->width, (LONG)o->height };
        AdjustWindowRect(&r, style, FALSE);
        w = r.right - r.left; h = r.bottom - r.top;
    }
    HWND hwnd = CreateWindowExW(0, wc.lpszClassName, L"A&GPU", style, x, y, w, h, NULL, NULL, wc.hInstance, NULL);
    RAWINPUTDEVICE rid = { HID_USAGE_PAGE_GENERIC, HID_USAGE_GENERIC_MOUSE, 0, hwnd };
    RegisterRawInputDevices(&rid, 1, sizeof rid);
    return hwnd;
}

static void set_title(HWND hwnd, const char* name)
{
    char t[512];
    snprintf(t, sizeof t, "%s \xE2\x80\x94 A&GPU", name && name[0] ? name : "Untitled");
    wchar_t w[512];
    MultiByteToWideChar(CP_UTF8, 0, t, -1, w, 512);
    SetWindowTextW(hwnd, w);
}

/* ------------------------------------------------------------------ main */

/* --validation: the Khronos layer ships in the toolchain (<tools>/vvl), not installed system-wide. Without
   VK_ADD_LAYER_PATH the loader can't find it and validation silently stays off, so point it there when unset. */
static void find_validation_layer(const options* o)
{
    if (!o->validation || !o->tools[0]) return;
    wchar_t cur[8];
    if (GetEnvironmentVariableW(L"VK_ADD_LAYER_PATH", cur, 8) > 0) return;   /* the caller's choice wins */
    char vvl[1200], json[1300];
    snprintf(vvl, sizeof vvl, "%s\\vvl", o->tools);
    snprintf(json, sizeof json, "%s\\VkLayer_khronos_validation.json", vvl);
    if (!file_exists(json)) return;
    wchar_t w[1200];
    if (MultiByteToWideChar(CP_UTF8, 0, vvl, -1, w, 1200)) SetEnvironmentVariableW(L"VK_ADD_LAYER_PATH", w);
}

/* What the player writes goes into the player's own folder, logs\\<date time>.log, the last ten of them: a game started by a double-click has nobody who reads along, and
 * what a crash says would be gone with it. Not when somebody reads along (a pipe or a file was given). Nothing of it goes anywhere. */
static void log_to_file(void)
{
    DWORD kind = GetFileType(GetStdHandle(STD_ERROR_HANDLE));
    wchar_t dir[1100], find[1200], name[1200], old[64][64];
    int n = 0;
    if (kind == FILE_TYPE_DISK || kind == FILE_TYPE_PIPE || !sv_path(L"logs", dir, 1100)) return;
    CreateDirectoryW(dir, NULL);
    WIN32_FIND_DATAW f;
    _snwprintf(find, 1200, L"%ls\\*.log", dir);
    HANDLE h = FindFirstFileW(find, &f);
    if (h != INVALID_HANDLE_VALUE) { do if (n < 64 && wcslen(f.cFileName) < 64) wcscpy(old[n++], f.cFileName); while (FindNextFileW(h, &f)); FindClose(h); }
    for (int gone = n - 9; gone > 0; gone--) {          /* (their names are dates: the smallest is the oldest) */
        int first = -1;
        for (int i = 0; i < n; i++) if (old[i][0] && (first < 0 || wcscmp(old[i], old[first]) < 0)) first = i;
        if (first < 0) break;
        _snwprintf(name, 1200, L"%ls\\%ls", dir, old[first]);
        DeleteFileW(name);
        old[first][0] = 0;
    }
    SYSTEMTIME t;
    GetLocalTime(&t);
    _snwprintf(name, 1200, L"%ls\\%04d-%02d-%02d %02d-%02d-%02d.log", dir, t.wYear, t.wMonth, t.wDay, t.wHour, t.wMinute, t.wSecond);
    HANDLE to = CreateFileW(name, FILE_APPEND_DATA, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, NULL, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, NULL);
    if (to == INVALID_HANDLE_VALUE) return;
    /* (this program writes to the handles, its C library, for a crash's report, to its own streams) */
    SetStdHandle(STD_OUTPUT_HANDLE, to);
    SetStdHandle(STD_ERROR_HANDLE, to);
    if (_wfreopen(name, L"a", stderr)) setvbuf(stderr, NULL, _IONBF, 0);
    SetEnvironmentVariableW(L"SGPU_LOG_DIR", dir);
}

static int run(options* o)
{
    find_tools(o);
    find_validation_layer(o);
    if (!o->project[0]) {
        char dir[1024];
        exe_dir(dir, sizeof dir);
        snprintf(o->project, sizeof o->project, "%s\\game", dir);
    }
    /* --data-dir: the project is a read-only game root, as on a phone (sgpu.h sg_set_file_system) */
    if (o->data_dir[0]) {
        sg_file_system_desc fs = { .size = sizeof fs, .game_root = o->project, .data_dir = o->data_dir };
        if (sg_set_file_system(&fs) != SG_OK) { outf(1, "sgpu: --data-dir: %s\n", sg_last_error()); return 1; }
    }
    sg_context_desc cd = {
        .size = sizeof cd,
        .flags = (o->validation ? SG_CONTEXT_VALIDATION : 0) | (o->headless ? SG_CONTEXT_HEADLESS : 0) | (o->baked ? SG_CONTEXT_BAKED_ONLY : 0),
        .log = log_cb,
        .tool_dir = o->tools[0] ? o->tools : NULL,
        .cache_dir = o->cache[0] ? o->cache : NULL,
    };
    app* a = &g_app;
    /* a headless recording needs the mix rendered on the game clock: a capture into NUL unless --audio-capture */
    if (o->headless && o->record_start >= 0 && !GetEnvironmentVariableA("SGPU_AUDIO_CAPTURE", NULL, 0))
        SetEnvironmentVariableA("SGPU_AUDIO_CAPTURE", "NUL");
    if (sg_context_create(&cd, &a->ctx) != SG_OK) {
        outf(1, "sgpu: %s\n", sg_last_error());
        if (!o->headless) MessageBoxA(NULL, sg_last_error(), "A&GPU", MB_ICONERROR);
        return 1;
    }
    sg_game_desc gd = { .size = sizeof gd };
    if (!o->headless) dpi_aware();
    sv_open(o->project, o->headless);
    {   /* the PC, for whoever reads a log of a slow game */
        wchar_t cpu[160] = L"?";
        DWORD size = sizeof cpu;
        RegGetValueW(HKEY_LOCAL_MACHINE, L"HARDWARE\\DESCRIPTION\\System\\CentralProcessor\\0", L"ProcessorNameString", RRF_RT_REG_SZ, NULL, cpu, &size);
        SYSTEM_INFO si;
        GetSystemInfo(&si);
        MEMORYSTATUSEX m = { .dwLength = sizeof m };
        GlobalMemoryStatusEx(&m);
        typedef LONG (WINAPI *rtl_version)(OSVERSIONINFOW*);
        rtl_version ask = (rtl_version)(void*)GetProcAddress(GetModuleHandleW(L"ntdll.dll"), "RtlGetVersion");
        OSVERSIONINFOW v = { .dwOSVersionInfoSize = sizeof v };
        if (ask) ask(&v);
        DEVMODEW dm = { .dmSize = sizeof dm };
        EnumDisplaySettingsW(NULL, ENUM_CURRENT_SETTINGS, &dm);
        outf(0, "[info] pc: %ls, %lu threads, %llu MB of memory (%llu free), Windows %lu.%lu.%lu, the screen %lu x %lu at %lu Hz\n", cpu, (unsigned long)si.dwNumberOfProcessors,
             (unsigned long long)(m.ullTotalPhys >> 20), (unsigned long long)(m.ullAvailPhys >> 20), (unsigned long)v.dwMajorVersion, (unsigned long)v.dwMinorVersion, (unsigned long)v.dwBuildNumber,
             (unsigned long)dm.dmPelsWidth, (unsigned long)dm.dmPelsHeight, (unsigned long)dm.dmDisplayFrequency);
    }
    {   /* (programs this card's driver falls over: they stand beside the saves. SGPU_FALLS: another file, for tests) */
        wchar_t falls[1200];
        char path[2400] = "";
        const char* other = getenv("SGPU_FALLS");
        if (other) snprintf(path, sizeof path, "%s", other);
        else if (!o->headless && sv_path(L"fell.txt", falls, 1200)) WideCharToMultiByte(CP_UTF8, 0, falls, -1, path, sizeof path, NULL, NULL);
        sg_programs_remember(a->ctx, path);
        path[0] = 0;
        const char* store = getenv("SGPU_STORE_FILE");      /* (tests) */
        if (store) snprintf(path, sizeof path, "%s", store);
        else if (!o->headless && sv_path(L"programs.bin", falls, 1200)) WideCharToMultiByte(CP_UTF8, 0, falls, -1, path, sizeof path, NULL, NULL);
        sg_programs_store(a->ctx, path);
    }
    bool anew = sh_anew();
    if (!mt_alone(o->headless, anew)) { sg_context_destroy(a->ctx); return 0; }       /* (its window is in front now) */
    /* a start by the player's own hand: nobody is joined and nothing is opened, the game asks what they want (key 239) */
    bool by_hand = !o->headless && o->host_port < 0 && !o->join[0] && !anew && !mt_broke_off();
    /* (a start with a script, an end or a recording is a tool's: it would stand at that page. SGPU_BY_HAND=1 or 0 says it outright, also without a window: tests of the page) */
    if (o->frames || o->input || o->shots_dir[0] || o->record_start >= 0) by_hand = false;
    { const char* e = getenv("SGPU_BY_HAND"); if (e && e[0]) by_hand = e[0] == '1'; }
    if (!o->headless) log_to_file();
    if (!sh_before_load(o->project, o->join, o->tools[0] != 0, o->headless)) o->join[0] = 0;      /* the host's files, when ours are others */
    if (sh_ended()) { sg_context_destroy(a->ctx); return 0; }
load:
    if (!o->headless) {
        char kept[32];      /* (what create_window will do: a window, or the whole screen) */
        bool whole = sv_read(L"window.txt", kept, sizeof kept) ? !strncmp(kept, "whole", 5) : o->fullscreen;
        if (getenv("SGPU_STOOD_ANEW")) whole = false;
        splash_show(o->project, whole, o->width, o->height);
    }
    snprintf(g_project_arg, sizeof g_project_arg, "%s", o->project);
    sg_result r = sg_game_load_ex(a->ctx, o->project, &gd, o->assets_root[0] ? o->assets_root : NULL, &a->game);
    char splash[16];
    if (r == SG_OK && !o->headless && sg_game_project_value(a->game, "sgpu.splash", splash, sizeof splash) && !strcmp(splash, "game")) g_splash_stays = true;
    else splash_close();
    a->soft_wanted = getenv("SGPU_SOFT_CURSOR") != NULL;
    if (a->game && a->soft_wanted && o->headless) sg_input_set_soft_cursor(a->game, 1);   /* tests: the drawn pointer without a window */
    /* "sgpu": { "require": "components" }: without its own code this game is an empty world, so it doesn't start then */
    char require[64] = "";
    if (r == SG_OK) sg_game_project_value(a->game, "sgpu.require", require, sizeof require);
    const bool requires_code = !strcmp(require, "components");
    if (requires_code && sg_game_broken(a->game)) r = SG_ERROR_COMPILE;
    if (r != SG_OK && sh_load_failed()) {                       /* what a host gave doesn't start here: the version before */
        sg_game_destroy(a->game);
        a->game = NULL;
        o->join[0] = 0;
        goto load;
    }
    if (r != SG_OK) {
        const char* d = a->game ? sg_game_diagnostics(a->game) : "";
        outf(1, "sgpu: couldn't load %s (%d)\n%s\n", o->project, r, d && d[0] ? d : sg_last_error());
        if (!o->headless) said_broken(d && d[0] ? d : sg_last_error());
        sg_game_destroy(a->game);
        sg_context_destroy(a->ctx);
        return 2;
    }

    /* SGPU_GEOMETRY_DEBUG=1..3 starts in an F8 virtual-geometry debug view (Clusters, LOD levels, Residency): headless captures */
    const char* geometry_debug = getenv("SGPU_GEOMETRY_DEBUG");
    if (geometry_debug && geometry_debug[0] >= '1' && geometry_debug[0] <= '3' && sg_game_set_geometry_debug(a->game, (uint32_t)(geometry_debug[0] - '0')) == SG_OK)
        a->geometry_debug = (uint32_t)(geometry_debug[0] - '0');

    for (uint32_t i = 0; i < o->override_count; i++) {
        const component_override* value = &o->overrides[i];
        if (sg_game_initialize_component_value(a->game, value->entity, value->type, 0, value->field, value->json) != SG_OK) {
            outf(1, "sgpu: --set-component %u:%s:%s: %s\n", value->entity, value->type, value->field, sg_last_error());
            sg_game_destroy(a->game);
            sg_context_destroy(a->ctx);
            return 1;
        }
    }

    sv_load(a->game);
    /* a run that goes on where it was: not for a guest, whose game is the host's; what is the player's own is there for a guest, too */
    if (!o->no_save && (!o->headless || o->save_dir[0])) {
        char where[2200] = "";
        if (!sv_game_dir(o->save_dir, where, sizeof where)) where[0] = 0;
        if (where[0] && (o->join[0] ? sg_game_save_own(a->game, where) : sg_game_save_enable(a->game, where)) != SG_OK) outf(1, "sgpu: %s\n", sg_last_error());
    }
    if (!o->no_save && (!o->headless || o->save_dir[0])) dy_open(a->game, o->save_dir);
    if (o->name[0]) sg_net_set_name(a->game, o->name);
    else sv_name(a->game, NULL);         /* what the player typed once (event 1112) */
    mt_open(a->game, o->join[0] || o->headless ? 0 : 20);
    signal_set(a->game, 239u, by_hand);
    if (o->host_port < 0 && !o->join[0] && !o->headless && !by_hand && sv_hosted()) {      /* (it broke off while others were in it: they come back) */
        if (sg_net_host(a->game, 0) == SG_OK) outf(0, "[info] player: this game was open for others when it broke off, so it is again\n"); else outf(1, "sgpu: opening the game again: %s\n", sg_last_error());
    }
    if (o->host_port >= 0 && sg_net_host(a->game, (uint16_t)o->host_port) != SG_OK) {
        outf(1, "sgpu: --host: %s\n", sg_last_error());
        sg_game_destroy(a->game);
        sg_context_destroy(a->ctx);
        return 1;
    }
    if (o->join[0] && sg_net_join(a->game, o->join, 0) != SG_OK) {
        outf(1, "sgpu: --join: %s\n", sg_last_error());
        sg_game_destroy(a->game);
        sg_context_destroy(a->ctx);
        return 1;
    }

    int action_max = 1;
    for (const char* c = o->input; c && *c; c++) action_max += *c == ';';
    key_action* actions = calloc((size_t)action_max, sizeof *actions);
    int action_count = actions ? parse_input(o->input, actions, action_max) : 0;
    uint32_t event_counts[8] = { 0 };   /* 0 none, 1 sound, 2 log, 3 user (>= 1024), 4 other */
    uint64_t events_total = 0;
    sg_event evs[256];

    /* a run without a window keeps nothing, or a test would go on where the last one stopped; one that tests just that asks for it, in a folder of its own */
    const char* sh = getenv("SGPU_HEADLESS_SAVES");
    const bool saves = sh && sh[0] == '1' && getenv("SGPU_SAVE_DIR");
    if (o->headless) {
        r = sg_view_create_offscreen(a->ctx, o->width, o->height, &a->view);
        if (r != SG_OK) { outf(1, "sgpu: %s\n", sg_last_error()); return 1; }
        if (o->touch) sg_input_set_touch_screen(a->game, 1);
        if (o->display_scale > 0 || o->safe[0] || o->safe[1] || o->safe[2] || o->safe[3] || o->orientation) {
            sg_display_desc d = { .size = sizeof d, .scale = o->display_scale > 0 ? o->display_scale : 1, .safe_left = o->safe[0],
                                  .safe_top = o->safe[1], .safe_right = o->safe[2], .safe_bottom = o->safe[3], .orientation = o->orientation };
            sg_view_set_display(a->view, &d);
        }
        if (o->frame_rate > 0) sg_view_set_frame_rate(a->view, o->frame_rate);
        recorder_setup(a, o);
        LARGE_INTEGER freq, start, now;
        QueryPerformanceFrequency(&freq);
        QueryPerformanceCounter(&start);
        g_log_frames = o->edit_count > 0;
        FILE* elog = NULL;
        if (o->event_log[0]) {
            wchar_t w[1024];
            MultiByteToWideChar(CP_UTF8, 0, o->event_log, -1, w, 1024);
            elog = _wfopen(w, L"w");
            if (!elog) outf(1, "sgpu: can't write --event-log %s\n", o->event_log);
        }
        FILE* glog = NULL;
        if (o->gpu_times[0]) {
            wchar_t w[1024];
            MultiByteToWideChar(CP_UTF8, 0, o->gpu_times, -1, w, 1024);
            glog = _wfopen(w, L"w");
            if (!glog) outf(1, "sgpu: can't write --gpu-times %s\n", o->gpu_times);
        }
        fb_init(a->game, NULL, o->project);
        cu_init(a->game, o->project);
        sr_init(a->game, o->project, NULL);
        hd_init(a->game, o->project, NULL);
        ow_init(a->game, o->project, true);
        double game_clock = 0;     /* seconds of game time fed to sg_game_update */
        double prev_start = 0;     /* wall time the previous frame started */
        bool behind_warned = false;
        bool catch_up = o->realtime && o->pace <= 0 && o->catch_up;
        uint32_t view_h = o->height;
        bool minimized = false;
        for (uint32_t f = 0; f < o->frames && r == SG_OK; f++) {
            g_frame = f;
            for (uint32_t i = 0; i < o->resize_count; i++)
                if (o->resizes[i].frame == f) {
                    minimized = !o->resizes[i].width;
                    if (minimized) continue;   /* a minimised window keeps its view as it was */
                    r = sg_view_resize(a->view, o->resizes[i].width, o->resizes[i].height);
                    if (r != SG_OK) break;
                    view_h = o->resizes[i].height;
                }
            if (r != SG_OK) break;
            for (uint32_t i = 0; i < o->code_count; i++) {
                if (o->code_at[i].frame != f) continue;
                char w = o->code_at[i].what, error[600];
                if (w == 'h' || w == 'f') sg_code_hold(a->game, w == 'h'); else if (w == 't') sg_code_take(a->game); else sg_code_swap(a->game);
                outf(0, "sgpu: [f%u] code %c, state %d %s\n", f, w, sg_code_state(a->game, error, sizeof error), error);
            }
            for (uint32_t i = 0; i < o->edit_count; i++)
                if (o->edits[i].frame == f) {
                    if (apply_edit(&o->edits[i])) outf(0, "sgpu: [f%u] edit %s <- %s\n", f, o->edits[i].target, o->edits[i].source);
                    else outf(1, "sgpu: [f%u] edit %s <- %s failed\n", f, o->edits[i].target, o->edits[i].source);
                }
            double frame_dt = o->dt;
            if (o->realtime) {
                /* keep wall-clock pace: frame f starts at f * dt (or f * --pace) */
                double t;
                for (;;) {
                    QueryPerformanceCounter(&now);
                    t = (double)(now.QuadPart - start.QuadPart) / (double)freq.QuadPart;
                    double due = f * (o->pace > 0 ? o->pace : o->dt) - t;
                    if (due <= 0) break;
                    Sleep(due > 0.002 ? (DWORD)(due * 1000.0) - 1 : 0);
                }
                /* Frames never run ahead of the wall clock, but one that is slower than --dt (screenshots every frame, a
                   busy GPU) still advances the game by --dt: frame-scripted runs stay reproducible, and a slow headless
                   peer's game clock falls behind the others' (a host recording a 960x540 PNG every frame simulated 22 s
                   while its client ran 46 s, so the client "left" mid-game on the host's clock). Say so once.
                   --catch-up: while frames take longer than --dt, each advances the game by the time it really took, as
                   a windowed game does (a one-off stall is still caught up by running frames back to back). */
                double behind = t - (o->pace > 0 ? game_clock / o->dt * o->pace : game_clock);
                double took = f ? t - prev_start : 0;
                prev_start = t;
                if (catch_up && behind > 2 * o->dt && took > o->dt) frame_dt = took < 0.25 ? took : 0.25;
                if (behind > 1.0 && !behind_warned) {
                    behind_warned = true;
                    outf(1, "sgpu: [f%u] headless run is %.1f s behind the wall clock (frames slower than --dt)%s\n", f, behind,
                         catch_up ? "; slow frames advance by the time they take" : o->pace > 0 ? "" : "; networked peers' clocks drift apart (--catch-up)");
                }
            }
            LARGE_INTEGER frame_t0;   /* --gpu-times: this frame's wall time, after any --realtime wait */
            QueryPerformanceCounter(&frame_t0);
            game_clock += frame_dt;
            if (o->record_start >= 0 && f == (uint32_t)o->record_start && !recording(a)) recorder_toggle(a);
            if (o->record_stop >= 0 && f == (uint32_t)o->record_stop) recorder_stop(a, true);
            for (int i = 0; i < action_count; i++)
                if (actions[i].frame == f) {
                    if (!actions[i].motion && !actions[i].point && a->rec_key && actions[i].key == a->rec_key) {
                        if (actions[i].down) recorder_toggle(a);   /* the recorder's keys (scripted P / O) */
                    }
                    else if (!actions[i].motion && !actions[i].point && a->save_key && actions[i].key == a->save_key) {
                        if (actions[i].down) recorder_stop(a, true);
                    }
                    else if (!a->no_window_keys && !actions[i].motion && !actions[i].point && (actions[i].key == VK_F8 || actions[i].key == VK_F9)) {
                        if (actions[i].down) player_debug_key(a, actions[i].key);   /* the player's debug keys (scripted F8 / F9: 119 / 120) */
                    }
                    else if (a->restart_key && actions[i].key == a->restart_key && !actions[i].motion && !actions[i].point) { if (actions[i].down) sg_game_reset(a->game); }
                    else if (actions[i].motion) sg_input_mouse_delta(a->game, actions[i].dx, actions[i].dy);
                    else if (actions[i].touch) sg_input_touch(a->game, actions[i].id, actions[i].phase, actions[i].dx, (float)view_h - actions[i].dy, 0, 0);
                    else if (actions[i].point) sg_input_mouse_move(a->game, actions[i].dx, (float)view_h - actions[i].dy);
                    else if (actions[i].key == 1003) sg_input_mouse_wheel(a->game, actions[i].dx);
                    else if (actions[i].key >= 1000 && actions[i].key <= 1002) sg_input_mouse_button(a->game, (int)actions[i].key - 1000, actions[i].down);
                    else sg_input_key(a->game, actions[i].key, actions[i].down);
                }
            /* --suspend-at F[:N]: in the background before frame F for N frames (update and render do nothing meanwhile) */
            if (o->sound_room && f == o->sound_room) sr_toggle();
            hd_test((uint32_t)f);
            sr_frame();
            hd_frame();
            ow_frame(a->game);
            if (o->suspend_at >= 0 && (int64_t)f == o->suspend_at) { sg_game_set_suspended(a->game, 1); outf(0, "SGPU_SUSPEND {\"frame\":%u}\n", f); }
            if (o->suspend_at >= 0 && (int64_t)f == o->suspend_at + o->suspend_frames) { sg_game_set_suspended(a->game, 0); outf(0, "SGPU_RESUME {\"frame\":%u}\n", f); }
            sg_alive("the game's rules and the network");
            signal_set(a->game, 235u, sg_game_better_coming(a->game) != 0);
            sg_game_update(a->game, frame_dt);
            if (minimized) continue;   /* as the windowed loop: the game updates, nothing renders */
            sg_alive("drawing the picture");
            sg_alive_picture();
            r = sg_game_render(a->game, a->view);
            sg_alive("the loop without a window");
            if (glog) {
                sg_game_stats gs = { .size = sizeof gs };
                LARGE_INTEGER frame_t1;
                QueryPerformanceCounter(&frame_t1);
                double wall_ms = (double)(frame_t1.QuadPart - frame_t0.QuadPart) * 1000.0 / (double)freq.QuadPart;
                if (sg_game_get_stats(a->game, &gs) == SG_OK) fprintf(glog, "%u %.3f %.3f\n", f, gs.gpu_ms, wall_ms);
            }
            if (r == SG_OK && o->shots_dir[0] && f >= o->shots_from && (o->shots_every < 2 || (f - o->shots_from) % o->shots_every == 0)) {
                char shot[1100];
                snprintf(shot, sizeof shot, "%s/f%05u.png", o->shots_dir, f + 1);
                if (sg_view_screenshot(a->view, shot) != SG_OK) outf(1, "sgpu: screenshot failed: %s\n", sg_last_error());
            }
            uint32_t n;
            while (sg_game_poll_events(a->game, evs, 256, &n) == SG_OK && n) {
                for (uint32_t i = 0; i < n; i++) {
                    uint32_t t = evs[i].type;
                    event_counts[t == 0 ? 0 : t == 1 ? 1 : t == 2 ? 2 : t >= 1024 ? 3 : 4]++;
                    if (elog) fprintf(elog, "%u %u %u %u %u %.9g %.9g %.9g %.9g\n", f, t, evs[i].a, evs[i].b, evs[i].c, evs[i].x, evs[i].y, evs[i].z, evs[i].w);
                    if (t == 1110u) sg_game_set_time_scale(a->game, evs[i].x);
                    if (t == 1111u) a->quit = true;               /* the game asks to quit */
                    if (t >= 1100u && t <= 1108u && saves) sv_event(&evs[i]);
                    if (t >= 1132u && t <= 1134u) savegame_event(&evs[i]);
                    if (t == 1113u) sh_event(&evs[i]);
                    dy_event(&evs[i]);
                    if (t == HD_EVENT || t == HD_EVENT + 1) hd_event(&evs[i]);
                    if (t == 1117u) bd_event(&evs[i], a->view, o->width, view_h);
                    if (t == 1118u) cu_event(&evs[i]);
                    if (t == 1131u) picture(a, evs[i].x, 0, 0);
                    if (t >= FB_EVENT_FIRST && t <= FB_EVENT_LAST) fb_event(&evs[i], a->view, o->width, view_h);
                }
                events_total += n;
            }
            messages(a->game);
            fb_frame();
            dy_frame();
            cu_frame(NULL);
            savegame_frame(a, o, saves, f + 1, by_hand);
            if (sh_frame(a->game)) break;                    /* it starts anew by itself, with the host's files */
            if (a->quit) break;
        }
        if (r != SG_OK) outf(1, "sgpu: render failed: %s\n", sg_last_error());
        leave_first(a->game, a->quit && !a->again);
        dy_close();
        fb_stop();
        recorder_stop(a, true);
        if (o->screenshot[0] && sg_view_screenshot(a->view, o->screenshot) != SG_OK) {
            outf(1, "sgpu: screenshot failed: %s\n", sg_last_error());
            r = SG_ERROR;
        }
        if (o->dump[0] && sg_game_dump_components(a->game, o->dump) != SG_OK) outf(1, "sgpu: component dump failed: %s\n", sg_last_error());
        /* events of the last frames arrive late: drain them after the GPU is done */
        uint32_t n;
        while (sg_game_poll_events(a->game, evs, 256, &n) == SG_OK && n) {
            for (uint32_t i = 0; i < n; i++) {
                uint32_t t = evs[i].type;
                event_counts[t == 0 ? 0 : t == 1 ? 1 : t == 2 ? 2 : t >= 1024 ? 3 : 4]++;
                if (elog) fprintf(elog, "%u %u %u %u %u %.9g %.9g %.9g %.9g\n", o->frames, t, evs[i].a, evs[i].b, evs[i].c, evs[i].x, evs[i].y, evs[i].z, evs[i].w);
                if (t == 1110u) sg_game_set_time_scale(a->game, evs[i].x);
            }
            events_total += n;
        }
        if (elog) fclose(elog);
        if (glog) fclose(glog);
    } else {
        dpi_aware();
        char lock[16];
        sg_game_project_value(a->game, "sgpu.pointerLock", lock, sizeof lock);   /* "pointerLock": false: a game played with the cursor */
        a->allow_lock = !o->no_lock && strcmp(lock, "false") != 0;
        char chosen[32];                                     /* in the game's settings, some time before */
        if (sv_read(L"window.txt", chosen, sizeof chosen)) o->fullscreen = !strncmp(chosen, "whole", 5);
        { const char* e = getenv("SGPU_STOOD_ANEW"); if (e) { g_stood_before = strtoull(e, NULL, 10); if (GetTickCount64() - g_stood_before < 120000ull) {
            const char* why = getenv("SGPU_STOOD_WHY");
            bool card = why && !strcmp(why, "card");
            if (!card) o->fullscreen = false;
            sg_stuck_say(card ? "this game was started anew by itself, the one before it had lost the graphics card" : "this game was started anew by itself, the one before it got no picture any more");
            HANDLE h = CreateThread(NULL, 0, window_watch, NULL, 0, NULL);
            if (h) CloseHandle(h);
        } } }      /* (it had to start anew for want of a picture: not on the whole screen again) */
        a->hwnd = create_window(o);
        outf(0, "[info] window: %s: it begins %s\n", clock_now(), o->fullscreen ? "on the whole screen" : "as a window");
        sg_stuck_set(stuck_window, stuck_anew, a);
        signal_set(a->game, 247u, o->fullscreen);
        set_title(a->hwnd, sg_game_name(a->game));
        mt_window(a->hwnd);
        ld_window(a->hwnd);
        ShowWindow(a->hwnd, SW_SHOW);
        if (g_splash_stays && g_splash) SetWindowPos(g_splash, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
        RECT rc;
        GetClientRect(a->hwnd, &rc);
        a->width = (uint32_t)(rc.right - rc.left); a->height = (uint32_t)(rc.bottom - rc.top);
        r = sg_view_create_hwnd(a->ctx, a->hwnd, a->width ? a->width : 1, a->height ? a->height : 1, &a->view);
        if (r != SG_OK) {
            MessageBoxA(a->hwnd, sg_last_error(), "A&GPU", MB_ICONERROR);
            outf(1, "sgpu: %s\n", sg_last_error());
            return 1;
        }
        g_window_made = 1;
        fb_init(a->game, a->hwnd, o->project);
        cu_init(a->game, o->project);
        sr_init(a->game, o->project, a->hwnd);
        hd_init(a->game, o->project, a->hwnd);
        ow_init(a->game, o->project, false);
        g_vsync = o->vsync ? 1 : 0;
        sg_view_set_vsync(a->view, g_vsync);   /* uncapped unless --vsync */
        recorder_setup(a, o);
        LARGE_INTEGER freq, last, now;
        QueryPerformanceFrequency(&freq);
        QueryPerformanceCounter(&last);
        a->fps_visible = !a->no_window_keys;
        a->debug_dirty = true;
        bool first = true, shown = false;
        uint32_t shown_frames = 0;
        while (!a->quit) {
            MSG msg;
            sg_alive("keys, mouse and Windows' own messages");
            while (PeekMessageW(&msg, NULL, 0, 0, PM_REMOVE)) {
                if (msg.message == WM_QUIT) a->quit = true;
                TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
            if (a->quit) break;
            keys_true(a);
            QueryPerformanceCounter(&now);
            double dt = (double)(now.QuadPart - last.QuadPart) / (double)freq.QuadPart;
            last = now;
            if (first) { dt = 1.0 / 60.0; first = false; }
            /* scripted keys and buttons in a window too (--input, by frame): tests of what only a window does */
            shown_frames++;
            for (int i = 0; i < action_count; i++)
                if (actions[i].frame == shown_frames && !actions[i].motion && !actions[i].point) {
                    if (a->ui_typing && actions[i].key < 1000) sg_input_key(a->game, actions[i].key, actions[i].down);
                    else if (a->restart_key && actions[i].key == a->restart_key) { if (actions[i].down) a->restart = true; }
                    else if (a->rec_key && actions[i].key == a->rec_key) { if (actions[i].down) recorder_toggle(a); }   /* what a window shows, recorded: the look of a test */
                    else if (a->save_key && actions[i].key == a->save_key) { if (actions[i].down) recorder_stop(a, false); }
                    else if (actions[i].key >= 1000 && actions[i].key <= 1002) sg_input_mouse_button(a->game, (int)actions[i].key - 1000, actions[i].down);
                    else if (actions[i].key < 1000) sg_input_key(a->game, actions[i].key, actions[i].down);
                }
            if (a->restart) {
                a->restart = false;
                sg_result reset = sg_game_reset(a->game);
                outf(reset != SG_OK, reset == SG_OK ? "[info] player: the scene starts again\n" : "[warn] player: the scene would not start again: %s\n", sg_last_error());
            }
            sg_alive("the game's rules and the network");
            signal_set(a->game, 235u, sg_game_better_coming(a->game) != 0);
            sg_game_update(a->game, dt);
            sg_alive("the program's own pages, saves and sounds");
            if (o->sound_room && shown_frames == o->sound_room) sr_toggle();
            hd_test((uint32_t)shown_frames);
            sr_frame();
            hd_frame();
            ow_frame(a->game);
            if (sr_pauses()) { Sleep(8); continue; }         /* (the last picture stays; nothing of the game goes on) */
            {
                /* a cold start: the game's code is still compiling; the title says how far it is */
                static int was_loading = 0;
                static uint32_t was_live = ~0u;
                uint32_t live = 0, total = 0;
                int loading = sg_game_components_loading(a->game, &live, &total);
                if (loading && live != was_live) {
                    char t[512];
                    snprintf(t, sizeof t, "%s  (loading %u / %u)", sg_game_name(a->game), live, total);
                    set_title(a->hwnd, t);
                    was_live = live;
                }
                if (!loading && was_loading) set_title(a->hwnd, sg_game_name(a->game));
                was_loading = loading;
            }
            {
                bool modal = sg_game_ui_modal(a->game) != 0;
                a->ui_typing = sg_game_ui_typing(a->game) != 0;
                /* a menu over a captured mouse: the capture is released for it, so the system's own pointer is used (its
                   speed, its acceleration, no frame of lag), and taken back when the menu is gone. A frame or two
                   without the report (the readback trails the frame) does not end it. SGPU_SOFT_CURSOR=1 keeps the
                   capture instead and has the UI draw a pointer moved by the raw mouse, for a remote desktop that does
                   not hand the system pointer back. */
                if (modal) a->modal_gap = 0; else if (a->modal_gap < 1000) a->modal_gap++;
                modal = modal || (a->ui_modal && a->modal_gap < 12);
                if (a->soft_wanted) {
                    if (modal && !a->soft && a->allow_lock && GetForegroundWindow() == a->hwnd) {
                        if (!a->locked) set_lock(a, true);
                        a->soft = true; a->soft_x = (float)a->width * 0.5f; a->soft_y = (float)a->height * 0.5f;
                        sg_input_set_pointer_lock(a->game, 0);
                        sg_input_set_soft_cursor(a->game, 1);
                        sg_input_mouse_move(a->game, a->soft_x, (float)a->height - a->soft_y);
                    }
                    if (!modal && a->soft) { a->soft = false; sg_input_set_soft_cursor(a->game, 0); sg_input_set_pointer_lock(a->game, 1); }
                } else {
                    if (modal && !a->ui_modal) {
                        a->relock = a->locked;
                        if (a->locked) set_lock(a, false);
                        outf(0, "[info] player: a menu is up, the mouse is released (it was %s)\n", a->relock ? "captured" : "free");
                    }
                    if (!modal && a->ui_modal) {
                        if (a->relock && a->allow_lock && GetForegroundWindow() == a->hwnd) set_lock(a, true);
                        outf(0, "[info] player: the menu is gone, the mouse %s\n", a->locked ? "looks again" : "stays free");
                    }
                }
                a->ui_modal = modal;
            }
            {   /* Silent while another program's window is in front (1136: what the player wants; until the game says it, as their settings have it). Our own pages are this process's: there one goes on hearing */
                static bool known, away;
                if (!known) { char own[256]; known = true; a->heard_away = sv_read(L"save1.txt", own, sizeof own) && (strtoul(own, NULL, 10) >> 12 & 1u); }
                HWND front = GetForegroundWindow();
                DWORD whose = 0;
                if (front) { GetWindowThreadProcessId(front, &whose); away = whose != GetCurrentProcessId(); }      /* (none for a moment, while one changes: as it was) */
                sg_game_sound_away(a->game, away && !a->heard_away);
            }
            if (a->minimized) { a->fps_last = 0; a->fps_seconds = 0.0; a->fps_frames = 0; Sleep(16); continue; }
            update_debug_overlay(a);
            sg_alive("drawing the picture");
            sg_alive_picture();
            r = sg_game_render(a->game, a->view);   /* FIFO present paces the loop */
            if (r != SG_OK) {
                outf(1, "sgpu: render failed: %s\n", sg_last_error());
                /* the card was gone for a moment (a driver reset): nothing of this program's works any more, a new start does. Not twice within five minutes: then the message */
                if (sg_context_lost(a->ctx) && !(g_stood_before && GetTickCount64() - g_stood_before < 300000ull)) { sg_stuck_say("the graphics card was lost"); once_more("card"); }
                MessageBoxA(a->hwnd, sg_last_error(), "A&GPU", MB_ICONERROR);
                break;
            }
            QueryPerformanceCounter(&now);
            sample_frame_time(a, now.QuadPart, freq.QuadPart);
            uint32_t n;
            while (sg_game_poll_events(a->game, evs, 256, &n) == SG_OK && n) {
                for (uint32_t i = 0; i < n; i++) {
                    if (evs[i].type >= 1100u && evs[i].type <= 1108u) sv_event(&evs[i]);
                    else if (evs[i].type >= 1132u && evs[i].type <= 1134u) savegame_event(&evs[i]);
                    else if (evs[i].type == 1110u) sg_game_set_time_scale(a->game, evs[i].x);   /* the game holds or frees its own clock (a pause menu) */
                    else if (evs[i].type == 1111u) PostMessageW(a->hwnd, WM_CLOSE, 0, 0);       /* the game asks to quit */
                    else if (evs[i].type == 1119u) {
                        if (!shown && g_stood_before && GetTickCount64() - g_stood_before < 600000ull) bd_line("Started anew by itself", getenv("SGPU_STOOD_WHY") && !strcmp(getenv("SGPU_STOOD_WHY"), "card") ? "The graphics card was gone for a moment." : "The picture stood still.", L"", 16);
                        shown = true;
                    }
                    else if (evs[i].type == 1112u && !o->name[0]) sv_name(a->game, &evs[i]);
                    else if (evs[i].type == 1113u) sh_event(&evs[i]);
                    else if (evs[i].type == 1115u || evs[i].type == 1116u) pt_event(&evs[i]);
                    else if (evs[i].type == HD_EVENT || evs[i].type == HD_EVENT + 1) hd_event(&evs[i]);
                    else if (evs[i].type == 1117u) bd_event(&evs[i], a->view, a->width, a->height);
                    else if (evs[i].type == 1118u) cu_event(&evs[i]);
                    else if (dy_event(&evs[i])) continue;
                    else if (evs[i].type == 1114u) whole_screen(a, evs[i].a != 0, true);
                    else if (evs[i].type == 1136u) a->heard_away = evs[i].a == 0;
                    else if (evs[i].type == 1138u) sg_game_cover_scene(a->game, evs[i].a != 0);      /* the loading page covers all of the picture */
                    else if (evs[i].type == 1137u) {      /* where one is, for the log of a slow game (sg_game_tell_where): a = room | kind << 8 | stage << 16 | phase << 24, b = the page open, c = players; enemies, summons, shots, bolts */
                        char where[300];
                        snprintf(where, sizeof where, "room %u (kind %u, stage %u, phase %u), page %u, %u players, %.0f enemies, %.0f summons, %.0f shots, %.0f bolts", evs[i].a & 255u, evs[i].a >> 8 & 255u, evs[i].a >> 16 & 255u, evs[i].a >> 24, evs[i].b, evs[i].c, evs[i].x, evs[i].y, evs[i].z, evs[i].w);
                        sg_game_tell_where(a->game, where);
                    }
                    else if (evs[i].type == 1131u) picture(a, evs[i].x, evs[i].y, evs[i].z);
                    else if (evs[i].type >= FB_EVENT_FIRST && evs[i].type <= FB_EVENT_LAST) fb_event(&evs[i], a->view, a->width, a->height);
                }
                events_total += n;
            }
            messages(a->game);
            fb_frame();
            dy_frame();
            cu_frame(a->hwnd);
            bd_frame(a->game, a->hwnd);
            pt_frame(a->game, a->hwnd);
            { sg_net_info i = { .size = sizeof i }; sv_hosting(sg_net_get_info(a->game, &i) == SG_OK && i.role == 1); }
            mt_frame(a->game);
            splash_frame(a->game, shown);
            if (requires_code && sg_game_broken(a->game)) {   /* a program couldn't be made after all, and not at the second try either */
                splash_close();
                said_broken(sg_game_diagnostics(a->game));
                break;
            }
            savegame_frame(a, o, !o->no_save, shown_frames, by_hand);
            if (sh_frame(a->game)) break;                    /* it starts anew by itself, with the host's files */
            if (o->frames) { if (--o->frames == 0) break; }
        }
        if (g_splash_stays) { g_splash_stays = false; splash_close(); }
        leave_first(a->game, a->quit && !a->again);
        dy_close();
        fb_stop();
        recorder_stop(a, true);   /* window closed, quit or the render failed: finalize what is there */
        if (o->screenshot[0]) sg_view_screenshot(a->view, o->screenshot);
        set_lock(a, false);
    }

    sg_alive_end();
    sg_game_stats st = { .size = sizeof st };
    sg_game_get_stats(a->game, &st);
    uint32_t verrors = sg_context_validation_error_count(a->ctx);
    outf(0, "SGPU_RESULT {\"device\":\"%s\",\"frames\":%llu,\"ticks\":%llu,\"time\":%.4f,\"events\":%llu,"
            "\"sound_events\":%u,\"log_events\":%u,\"user_events\":%u,\"sound_frames\":%llu,\"gpu_ms\":%.4f,"
            "\"validation_errors\":%u,\"ui_modal\":%d,\"cursor\":%d,\"ok\":%s}\n",
         sg_context_device_name(a->ctx), (unsigned long long)st.frame, (unsigned long long)st.tick, st.time,
         (unsigned long long)events_total, event_counts[1], event_counts[2], event_counts[3],
         (unsigned long long)st.sound_frames, st.gpu_ms, verrors, (int)sg_game_ui_modal(a->game), cu_shown(), r == SG_OK ? "true" : "false");

    /* A window that was closed is gone at once, whatever is still being torn down behind it: kernels compiling on
       their threads are waited for, and a driver in the middle of a pipeline can take minutes. */
    if (a->hwnd) {
        ShowWindow(a->hwnd, SW_HIDE);
        fflush(stdout); fflush(stderr);
        HANDLE watch = CreateThread(NULL, 0, exit_watch, NULL, 0, NULL);
        if (watch) CloseHandle(watch);
    }
    sr_end();
    hd_end();
    sh_close(a->game);
    sg_view_destroy(a->view);
    sg_game_destroy(a->game);
    if (a->hwnd) DestroyWindow(a->hwnd);
    verrors = sg_context_validation_error_count(a->ctx);
    sg_context_destroy(a->ctx);
    if (r != SG_OK) return 1;
    if (o->validation && verrors) return 3;
    return 0;
}

static LONG WINAPI helper_fell(EXCEPTION_POINTERS* ep) { TerminateProcess(GetCurrentProcess(), ep->ExceptionRecord->ExceptionCode); return EXCEPTION_EXECUTE_HANDLER; }

int main(int argc, char** argv)
{
    SetUnhandledExceptionFilter(crash_report);
    /* GUI subsystem: when started from a console, print there; when a parent gave us pipes, they're already set */
    if (GetFileType(GetStdHandle(STD_OUTPUT_HANDLE)) == FILE_TYPE_UNKNOWN && AttachConsole(ATTACH_PARENT_PROCESS)) {
        SetStdHandle(STD_OUTPUT_HANDLE, CreateFileW(L"CONOUT$", GENERIC_WRITE, FILE_SHARE_WRITE, NULL, OPEN_EXISTING, 0, NULL));
        SetStdHandle(STD_ERROR_HANDLE, CreateFileW(L"CONOUT$", GENERIC_WRITE, FILE_SHARE_WRITE, NULL, OPEN_EXISTING, 0, NULL));
    }
    /* UTF-8 arguments */
    int wargc = 0;
    wchar_t** wargv = CommandLineToArgvW(GetCommandLineW(), &wargc);
    char** args = calloc((size_t)wargc + 1, sizeof *args);
    for (int i = 0; i < wargc; i++) {
        int n = WideCharToMultiByte(CP_UTF8, 0, wargv[i], -1, NULL, 0, NULL, NULL);
        args[i] = malloc((size_t)n);
        WideCharToMultiByte(CP_UTF8, 0, wargv[i], -1, args[i], n, NULL, NULL);
    }
    LocalFree(wargv);
    (void)argc; (void)argv;
    options o = { 0 };
    int code = 1;
    if (wargc == 4 && !strcmp(args[1], "--optimise")) {      /* the game's own helper: one program is compiled here, and if the driver falls, only this ends (src/core/apart.c). No window, no message, no second start */
        SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX);
        SetUnhandledExceptionFilter(helper_fell);
        sg_context_desc hd = { .size = sizeof hd, .flags = SG_CONTEXT_HEADLESS };
        sg_context* hc = NULL;
        SetEnvironmentVariableA("SGPU_QUICK", "0");
        code = sg_context_create(&hd, &hc) == SG_OK ? sg_optimise_apart(hc, args[2], args[3]) : 4;
        fflush(stdout);
        TerminateProcess(GetCurrentProcess(), (UINT)code);
    }
    if (parse_args(&o, wargc, args)) {
        if (o.list[0]) { sv_open(o.project, false); code = o.verify ? sh_verify(o.list) : sh_sign(o.list); }
        else code = run(&o);
    }
    for (int i = 0; i < wargc; i++) free(args[i]);
    free(args);
    return code;
}
