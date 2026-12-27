/* diary.c — a game writes down what happens in it, in numbers, for whoever reads them later.
 *
 * project.json: "sgpu": { "diary": { "folder": "runs", "first": 1960, "last": 1979 } }. What the game emits with these event types (sgEmit) goes
 * into a file of its own beside the saves, one line an event as it comes: type, a, b, c, x, y, z, w. The first of the types begins a new file, named by
 * this PC's clock (runs\2026-12-27_09-13-51.log). Without that entry nothing is written. The files stay on this PC: the program sends them nowhere and
 * reads none of them. A folder that holds more than KEEP files loses its oldest. */
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <wchar.h>
#include "saves.h"
#include "diary.h"

#define PATHS 1200
#define KEEP 400
#define MOST (32u * 1024u * 1024u)      /* bytes a file: a game that writes in every frame doesn't fill the disk */

static struct {
    wchar_t  dir[PATHS];
    uint32_t first, last;
    FILE*    f;
    size_t   size;
    ULONGLONG flushed;
} D;

static int by_name(const void* a, const void* b) { return wcscmp(*(wchar_t* const*)a, *(wchar_t* const*)b); }

/* a name as begin() gives it: 2026-12-27_09-13-51... */
static bool ours(const wchar_t* s)
{
    static const char form[] = "0000-00-00_00-00-00";
    for (int i = 0; form[i]; i++) if (form[i] == '0' ? s[i] < L'0' || s[i] > L'9' : s[i] != (wchar_t)form[i]) return false;
    return true;
}

/* the oldest go: their names are their dates. Only names this file gives itself are touched */
static void tidy(void)
{
    wchar_t all[PATHS + 8], *names[2048];
    uint32_t n = 0;
    WIN32_FIND_DATAW d;
    _snwprintf(all, PATHS + 8, L"%ls\\*.log", D.dir);
    HANDLE h = FindFirstFileW(all, &d);
    if (h == INVALID_HANDLE_VALUE) return;
    do { if (!(d.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) && ours(d.cFileName) && n < 2048 && (names[n] = _wcsdup(d.cFileName))) n++; } while (FindNextFileW(h, &d));
    FindClose(h);
    qsort(names, n, sizeof *names, by_name);
    for (uint32_t i = 0; i < n; i++) {
        if (i + KEEP <= n) { _snwprintf(all, PATHS + 8, L"%ls\\%ls", D.dir, names[i]); DeleteFileW(all); }
        free(names[i]);
    }
}

static void begin(void)
{
    wchar_t path[PATHS + 64];
    SYSTEMTIME t;
    dy_close();
    if (!D.dir[0]) return;
    CreateDirectoryW(D.dir, NULL);
    tidy();
    GetLocalTime(&t);
    for (int k = 0; k < 20 && !D.f; k++) {      /* (two in the same second: a second name, never into another one's file) */
        _snwprintf(path, PATHS + 64, k ? L"%ls\\%04d-%02d-%02d_%02d-%02d-%02d_%d.log" : L"%ls\\%04d-%02d-%02d_%02d-%02d-%02d.log", D.dir, t.wYear, t.wMonth, t.wDay, t.wHour, t.wMinute, t.wSecond, k + 1);
        if (GetFileAttributesW(path) == INVALID_FILE_ATTRIBUTES) D.f = _wfopen(path, L"wb");
    }
    D.size = 0;
}

void dy_open(sg_game* game, const char* dir)
{
    char v[200];
    wchar_t folder[200], base[PATHS];
    memset(&D, 0, sizeof D);
    if (!sg_game_project_value(game, "sgpu.diary.first", v, sizeof v) || (D.first = (uint32_t)strtoul(v, NULL, 10)) < 1024u) { D.first = 0; return; }
    D.last = sg_game_project_value(game, "sgpu.diary.last", v, sizeof v) ? (uint32_t)strtoul(v, NULL, 10) : D.first;
    if (!sg_game_project_value(game, "sgpu.diary.folder", v, sizeof v) || !v[0] || strpbrk(v, "/\\:.")) snprintf(v, sizeof v, "diary");
    MultiByteToWideChar(CP_UTF8, 0, v, -1, folder, 200);
    if (dir && dir[0]) { MultiByteToWideChar(CP_UTF8, 0, dir, -1, base, PATHS); if (_snwprintf(D.dir, PATHS, L"%ls\\%ls", base, folder) < 0) D.dir[0] = 0; }
    else if (!sv_path(folder, D.dir, PATHS)) D.dir[0] = 0;
    D.dir[PATHS - 1] = 0;
}

bool dy_event(const sg_event* e)
{
    if (!D.first || e->type < D.first || e->type > D.last) return false;
    if (e->type == D.first) begin();
    if (!D.f || D.size > MOST) return true;
    int n = fprintf(D.f, "%u %u %u %u %.9g %.9g %.9g %.9g\n", e->type, e->a, e->b, e->c, e->x, e->y, e->z, e->w);
    if (n > 0) D.size += (size_t)n;
    return true;
}

void dy_frame(void)
{
    if (!D.f || GetTickCount64() - D.flushed < 2000) return;
    D.flushed = GetTickCount64();
    fflush(D.f);
}

void dy_close(void)
{
    if (D.f) fclose(D.f);
    D.f = NULL;
}
