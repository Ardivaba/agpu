/* fell.c — a program the card's driver falls over doesn't keep anybody out of the game.
 *
 * A driver compiles each program when its pipeline is made, and an old one may crash over one of them (2 January 2027: an RX 580, an access violation in
 * amdvlk64.dll, twice at the same place, after four minutes of building). Nothing of ours can prevent that, and going on in the same process isn't safe:
 * the driver may still hold its locks. So:
 *   1. every thread knows which program it has just given to the driver (sg_fell_begin, sg_fell_end);
 *   2. the player's crash handler runs on the thread that crashed, and has that one written down (sg_program_fallen), then starts the game anew;
 *   3. at the next start that program is built without the driver's optimising (or with it, where it was without), then, if that falls too, its other form is
 *      (the plain module for an optimised one and the other way round, else one whose functions stay functions), and after three falls it is left out: its
 *      component never runs, all the others do (comp_module.c).
 * A line of the file holds: the program's checksum, how often, the card, its driver, the name. Another driver or a changed program is another line, so it
 * is tried afresh. SGPU_FALL_AT=NAME[:TIMES] (tests): falls over the program of that name, as long as it is given in one of its first TIMES forms; :10: only when it is
 * built a second time, optimised (in the helper, apart.c). */
#include "core.h"
#include "gpu.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#ifdef _WIN32
#include <windows.h>
#endif

#define FELL_MAX 64
static struct { uint64_t key; uint32_t times; bool quick_only; } g_fell[FELL_MAX];
#define FELL_SECOND 10u      /* in the file, in place of how often: it fell when it was built a second time, optimised (comp_module.c, second_*). It stays as it is */
static uint32_t g_fell_n;
static char g_path[1200];                      /* UTF-8; "": nothing is remembered */
static uint32_t g_vendor, g_device, g_driver;
static _Thread_local uint64_t t_key;
static _Thread_local uint32_t t_times;
static _Thread_local char t_name[200];
static _Thread_local bool t_left_out, t_own, t_second, t_was_quick;

static FILE* open_it(const char* mode)
{
#ifdef _WIN32
    wchar_t w[1200], m[8];
    if (!MultiByteToWideChar(CP_UTF8, 0, g_path, -1, w, 1200) || !MultiByteToWideChar(CP_UTF8, 0, mode, -1, m, 8)) return NULL;
    return _wfopen(w, m);
#else
    return fopen(g_path, mode);
#endif
}

SG_API void sg_programs_remember(sg_context* ctx, const char* path)
{
    g_fell_n = 0;
    snprintf(g_path, sizeof g_path, "%s", path ? path : "");
    if (!ctx || !g_path[0]) return;
    /* (by itself only where it is known to happen: AMD cards without ray tracing. A test names its file) */
    if (!getenv("SGPU_FALLS") && (ctx->props.vendorID != 0x1002u || ctx->core->ray_query)) { g_path[0] = 0; return; }
    g_vendor = ctx->props.vendorID; g_device = ctx->props.deviceID; g_driver = ctx->props.driverVersion;
    FILE* f = open_it("rb");
    if (!f) return;
    char text[400];
    while (fgets(text, sizeof text, f)) {
        unsigned long long key;
        unsigned times, vendor, device, driver;
        char name[200] = "";
        if (sscanf(text, "%llx %u %x %x %x %199[^\r\n]", &key, &times, &vendor, &device, &driver, name) < 5) continue;
        if (vendor != g_vendor || device != g_device || driver != g_driver) continue;
        uint32_t i = 0;
        while (i < g_fell_n && g_fell[i].key != key) i++;
        if (i == FELL_MAX) break;
        if (i == g_fell_n) { g_fell[g_fell_n].key = key; g_fell[g_fell_n].quick_only = false; g_fell[g_fell_n++].times = 0; }
        if (times == FELL_SECOND) { g_fell[i].quick_only = true; sg_log(ctx, SG_LOG_WARN, "the driver fell over %s before when it optimised it: it stays without", name); continue; }
        if (times > g_fell[i].times) g_fell[i].times = times;
        sg_log(ctx, SG_LOG_WARN, "the driver fell over %s before: %s", name, times < 3 ? "it is built another way" : "it is left out");
    }
    fclose(f);
}

/* on the thread that crashed, from its crash handler. 1: it was over a program, that is written down, and a new start goes another way */
SG_API int32_t sg_program_fallen(void)
{
    if (!t_key) return 0;
    if (t_times == FELL_SECOND) fprintf(stderr, "[crash] the driver fell over the program %s while it optimised it\n", t_name);
    else fprintf(stderr, "[crash] the driver fell over the program %s (form %u)\n", t_name, t_times + 1);
    fflush(stderr);
    if (!g_path[0] || (t_times >= 3 && t_times != FELL_SECOND)) return 0;
    FILE* f = open_it("ab");
    if (!f) return 0;
    const bool ok = fprintf(f, "%016llx %u %x %x %x %s\r\n", (unsigned long long)t_key, t_times == FELL_SECOND ? t_times : t_times + 1, g_vendor, g_device, g_driver, t_name) > 0;
    return fclose(f) == 0 && ok ? 1 : 0;
}

void sg_fell_name(const char* name, const char* variant) { snprintf(t_name, sizeof t_name, "%s (%s)", name ? name : "", variant ? variant : ""); t_left_out = false; }
void sg_fell_own(bool own) { t_own = own; }
bool sg_fell_is_own(void) { return t_own; }
bool sg_fell_left_out(void) { return t_left_out; }
void sg_fell_leave_out(void) { t_left_out = true; }

bool sg_fell_any(void) { for (uint32_t i = 0; i < g_fell_n; i++) if (g_fell[i].times) return true; return false; }
bool sg_fell_quick_only(uint64_t key) { for (uint32_t i = 0; i < g_fell_n; i++) if (g_fell[i].key == key) return g_fell[i].quick_only || g_fell[i].times; return false; }
const char* sg_fell_folder(void)
{
    static char dir[1200];
    snprintf(dir, sizeof dir, "%s", g_path);
    char* a = strrchr(dir, '/'); char* b = strrchr(dir, '\\');
    char* cut = a > b ? a : b;
    if (cut) *cut = 0; else if (dir[0]) snprintf(dir, sizeof dir, ".");
    return dir;
}
void sg_fell_write_second(uint64_t key, const char* name)
{
    FILE* f = g_path[0] ? open_it("ab") : NULL;
    if (!f) return;
    fprintf(f, "%016llx %u %x %x %x %s\r\n", (unsigned long long)key, FELL_SECOND, g_vendor, g_device, g_driver, name);
    fclose(f);
}
bool sg_fell_named(void) { return t_name[0] && t_name[0] != ' '; }
void sg_fell_second(bool on) { t_second = on; }
bool sg_fell_is_second(void) { return t_second; }
void sg_fell_note_quick(bool quick) { t_was_quick = quick; }
bool sg_fell_was_quick(void) { return t_was_quick; }

uint32_t sg_fell_times(uint64_t key)
{
    for (uint32_t i = 0; i < g_fell_n; i++) if (g_fell[i].key == key) return g_fell[i].times;
    return 0;
}

void sg_fell_begin(uint64_t key, uint32_t times)
{
    t_times = times;
    t_key = key;
    const char* at = getenv("SGPU_FALL_AT");
    if (!at || !at[0]) return;
    char name[200];
    snprintf(name, sizeof name, "%s", at);
    char* c = strrchr(name, ':');
    unsigned forms = 1;
    if (c) { *c = 0; forms = (unsigned)atoi(c + 1); }
    if ((forms == FELL_SECOND ? times == FELL_SECOND : times < forms) && !strncmp(t_name, name, strlen(name))) { volatile int* const seven = (volatile int*)(uintptr_t)7; (void)*seven; }
}
void sg_fell_end(void) { t_key = 0; }
