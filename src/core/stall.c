/* stall.c — where does it stand? A game that hangs writes nothing: its log ends in the middle of a perfect minute (30 December 2026, 18:07), and nobody can say whether
 * it waited for the graphics card, for a file or for itself.
 *
 * The main loop says several times a picture that it is alive, and what it does next (sg_alive); before a wait that may be long it says which (sg_stall_in, sg_stall_out).
 * A thread of its own looks twice a second. Has the main thread not said a word for 3, 10, 30 and 60 seconds, and then every minute, it writes a line: how long, in the
 * middle of what, how far the card is, and the names of the functions it is in, the driver's too: places in files, nothing out of anybody's memory. When it goes on, a line
 * says so.
 *
 * It only writes. It never ends or restarts anything, and no wait is given up: a card that is only slow (the first start of a new version) is waited for as
 * long as ever. What may take long and is healthy is called so in the line (SG_STALL_LONG). The lines go straight to the log's handle and onto the disk, past the C
 * library, whose lock the thread that stands may hold; for a PC that has to be switched off forgets what was only on its way there.
 *
 * SGPU_STALL=0: none of this. Tests: SGPU_STALL_AT=N stands still on purpose at picture N, SGPU_STALL_FOR seconds long (12). */
#include "core.h"
#include "gpu.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#ifdef _WIN32
#include <windows.h>
#include <psapi.h>

static struct {
    volatile LONG     on, main;                     /* main: the id of the thread that is watched */
    volatile LONG     life;                         /* one more with each word of it */
    const char* volatile where;                     /* what the main loop does */
    const char* volatile in;                        /* the wait it is in, NULL: none */
    volatile LONG     slow;                         /* that one may take long */
    volatile LONG64   tick, pictures;
    sg_context* volatile ctx;
    HANDLE            thread, stop;
    char              folder[1100];
} S;

static double now_s(void) { static LARGE_INTEGER f; LARGE_INTEGER t; if (!f.QuadPart) QueryPerformanceFrequency(&f); QueryPerformanceCounter(&t); return (double)t.QuadPart / (double)f.QuadPart; }

static void put(const char* s)
{
    DWORD n = (DWORD)strlen(s), done;
    HANDLE log = GetStdHandle(STD_ERROR_HANDLE);
    if (log && log != INVALID_HANDLE_VALUE) { WriteFile(log, s, n, &done, NULL); if (GetFileType(log) == FILE_TYPE_DISK) FlushFileBuffers(log); }
    if (!S.folder[0]) return;
    char path[1200];
    snprintf(path, sizeof path, "%s\\stood-still.txt", S.folder);
    HANDLE f = CreateFileA(path, FILE_APPEND_DATA | GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, NULL, OPEN_ALWAYS, FILE_FLAG_WRITE_THROUGH, NULL);
    if (f == INVALID_HANDLE_VALUE) return;
    SetFilePointer(f, 0, NULL, FILE_END);
    WriteFile(f, s, n, &done, NULL);
    CloseHandle(f);
}

/* the names of the functions the main thread is in, as places in their files ("amdvlk64.dll+1a2b3"): nothing of what is in its memory. It is stopped for as long as it takes to copy a piece
 * of its stack into a buffer that is there already (some millionths of a second; nothing is asked of Windows' heap or loader meanwhile, for it may hold their locks), and goes on before
 * anything is looked up. Whatever on the stack looks like a way back, with a call right before it, is one */
static bool calls_before(uint64_t at)
{
    const uint8_t* c = (const uint8_t*)(uintptr_t)at;
    return c[-5] == 0xE8 || (c[-2] == 0xFF && (c[-1] & 0x38) == 0x10) || (c[-3] == 0xFF && (c[-2] & 0x38) == 0x10) || (c[-6] == 0xFF && (c[-5] & 0x38) == 0x10) || (c[-7] == 0xFF && (c[-6] & 0x38) == 0x10);
}
static void say_where(void)
{
#if defined(_M_X64) || defined(__x86_64__)
    static uint64_t stack[4096];
    static CONTEXT x;
    static HMODULE mods[256];
    static MODULEINFO span[256];
    HANDLE t = OpenThread(THREAD_SUSPEND_RESUME | THREAD_GET_CONTEXT, FALSE, (DWORD)S.main);
    if (!t) return;
    size_t n = 0;
    x.ContextFlags = CONTEXT_CONTROL;
    if (SuspendThread(t) != (DWORD)-1) {
        MEMORY_BASIC_INFORMATION m;
        if (GetThreadContext(t, &x) && VirtualQuery((void*)(uintptr_t)x.Rsp, &m, sizeof m) && m.State == MEM_COMMIT) {
            n = ((uintptr_t)m.BaseAddress + m.RegionSize - (uintptr_t)x.Rsp) / 8;
            if (n > 4096) n = 4096;
            const volatile uint64_t* from = (const volatile uint64_t*)(uintptr_t)x.Rsp;
            for (size_t i = 0; i < n; i++) stack[i] = from[i];
        }
        ResumeThread(t);
    }
    CloseHandle(t);
    DWORD need = 0;
    if (!n || !K32EnumProcessModules(GetCurrentProcess(), mods, sizeof mods, &need)) return;
    const size_t many = need / sizeof *mods < 256 ? need / sizeof *mods : 256;
    for (size_t k = 0; k < many; k++) if (!K32GetModuleInformation(GetCurrentProcess(), mods[k], &span[k], sizeof span[k])) span[k].SizeOfImage = 0;
    char s[2000];
    int at = snprintf(s, sizeof s, "[stood still] it is in:");
    int said = 0;
    for (size_t i = 0; i <= n && said < 24 && at < (int)sizeof s - 120; i++) {
        const uint64_t a = i ? stack[i - 1] : x.Rip;
        for (size_t k = 0; k < many; k++) {
            const uint64_t base = (uint64_t)(uintptr_t)mods[k];
            if (a < base + 0x1000 || a >= base + span[k].SizeOfImage) continue;
            MEMORY_BASIC_INFORMATION m;
            if (!VirtualQuery((void*)(uintptr_t)(a - 8), &m, sizeof m) || m.State != MEM_COMMIT || !(m.Protect & (PAGE_EXECUTE_READ | PAGE_EXECUTE_READWRITE | PAGE_EXECUTE_WRITECOPY)) || (i && !calls_before(a))) break;
            char name[80] = "?";
            K32GetModuleBaseNameA(GetCurrentProcess(), mods[k], name, sizeof name);
            at += snprintf(s + at, sizeof s - (size_t)at, "%s %s+%llx", said ? " <" : "", name, (unsigned long long)(a - base));
            said++;
            break;
        }
    }
    snprintf(s + at, sizeof s - (size_t)at, "\r\n");
    if (said) put(s);
#endif
}

static DWORD WINAPI watch(void* arg)
{
    (void)arg;
    static const double AT[] = { 3, 10, 30, 60 };
    LONG seen = S.life;
    double since = now_s(), said = 0;
    int step = 0;
    while (WaitForSingleObject(S.stop, 500) == WAIT_TIMEOUT) {
        const double t = now_s();
        char s[900];
        if (S.life != seen) {
            if (step) { snprintf(s, sizeof s, "[stood still] it goes on, after %.1f s\r\n", t - since); put(s); }
            seen = S.life; since = t; step = 0;
            continue;
        }
        const double stood = t - since;
        if (step < 4 ? stood < AT[step] : t - said < 60) continue;
        said = t;
        SYSTEMTIME w;
        GetLocalTime(&w);
        const char *where = S.where, *in = S.in;
        int n = snprintf(s, sizeof s, "[stood still] %02d:%02d:%02d: no picture for %.0f s, in the middle of: %s%s%s; tick %lld, picture %lld%s\r\n", w.wHour, w.wMinute, w.wSecond, stood, where ? where : "?", in ? ", " : "", in ? in : "",
                         (long long)S.tick, (long long)S.pictures, in && S.slow ? " (this may take long and is healthy)" : S.pictures < 600 ? " (the start isn't over: it may be healthy)" : "");
        (void)n;
        put(s);      /* (first the line; what comes now asks the driver, and might stand as well) */
        if (step < 4) step++;
        /* (never while the game starts or programs are built: nobody has to know more of a wait that is healthy) */
        if (S.life == seen && S.pictures >= 600 && !(in && S.slow)) say_where();
        sg_context* c = S.ctx;
        if (c && c->core && c->core->timeline) {
            uint64_t v = 0;
            const uint64_t last = c->core->timeline_value;
            if (vkGetSemaphoreCounterValue(c->device, c->core->timeline, &v) == VK_SUCCESS) {
                snprintf(s, sizeof s, "[stood still] the graphics card has done %llu of %llu%s\r\n", (unsigned long long)v, (unsigned long long)last, v >= last ? ": it isn't the card" : "");
                put(s);
            }
        }
        since = S.life == seen ? since : now_s();
    }
    return 0;
}

SG_API void sg_alive(const char* where)
{
    if (!S.on) {
        const char* e = getenv("SGPU_STALL");
        S.on = e && e[0] == '0' ? -1 : 1;
        if (S.on < 0) return;
        S.main = (LONG)GetCurrentThreadId();
        /* (the player sets it after this library was loaded: getenv wouldn't know) */
        if (!GetEnvironmentVariableA("SGPU_LOG_DIR", S.folder, sizeof S.folder)) S.folder[0] = 0;
        S.where = where;
        S.stop = CreateEventW(NULL, TRUE, FALSE, NULL);
        S.thread = S.stop ? CreateThread(NULL, 1u << 18, watch, NULL, 0, NULL) : NULL;
        if (S.thread) SetThreadPriority(S.thread, THREAD_PRIORITY_ABOVE_NORMAL);
    }
    if (S.on < 0) return;
    S.where = where;
    S.in = NULL;
    InterlockedIncrement(&S.life);
}

SG_API void sg_alive_picture(void)
{
    if (S.on <= 0) return;
    S.pictures++;
    static long long at = -2;
    if (at == -2) { const char* e = getenv("SGPU_STALL_AT"); at = e ? atoll(e) : -1; }
    if (at < 0 || S.pictures != at) return;
    const char* e = getenv("SGPU_STALL_FOR");
    const char* was = sg_stall_in("a stop on purpose (SGPU_STALL_AT)", 0);
    Sleep((DWORD)((e ? atof(e) : 12.0) * 1000.0));
    sg_stall_out(was);
}

SG_API void sg_alive_end(void)
{
    if (!S.thread) return;
    SetEvent(S.stop);
    WaitForSingleObject(S.thread, 3000);
    CloseHandle(S.thread);
    S.thread = NULL;
    S.on = -1;
}

void sg_stall_context(sg_context* ctx) { S.ctx = ctx; }
void sg_stall_tick(uint64_t tick) { S.tick = (LONG64)tick; }

const char* sg_stall_in(const char* what, int flags)
{
    if (S.on <= 0 || (LONG)GetCurrentThreadId() != S.main) return NULL;
    const char* was = S.in;
    if (was && S.slow) return was;      /* (a long one stays what it is, whatever it waits for inside) */
    S.slow = (flags & SG_STALL_LONG) != 0;
    S.in = what;
    InterlockedIncrement(&S.life);
    return was;
}
void sg_stall_out(const char* was)
{
    if (S.on <= 0 || (LONG)GetCurrentThreadId() != S.main || (was && S.in == was)) return;
    S.in = was;
    S.slow = 0;
    InterlockedIncrement(&S.life);
}
#else
SG_API void sg_alive(const char* where) { (void)where; }
SG_API void sg_alive_picture(void) { }
SG_API void sg_alive_end(void) { }
void sg_stall_context(sg_context* ctx) { (void)ctx; }
void sg_stall_tick(uint64_t tick) { (void)tick; }
const char* sg_stall_in(const char* what, int flags) { (void)what; (void)flags; return NULL; }
void sg_stall_out(const char* was) { (void)was; }
#endif
