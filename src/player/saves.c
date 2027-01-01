/* saves.c — a player's saves, settings and name on the network.
 *
 * A game's save: a user event of type 1100..1107 (sgEmit) is slot 0..7; its three words and four floats are written to
 * save<slot>.txt, and put into the scene's properties before the first tick (sv_load):
 *   project.json "sgpu": { "save": { "entity": 2, "type": "Profile" } }: properties Save<slot>A, B, C (int) and
 *   Save<slot>X, Y, Z, W (float) of that component.
 * name.txt holds the name the player typed once (event 1112). hosting.txt is there while this PC's game is open for others, and goes when the
 * player closes the room: a game that is started anew (an update, a crash) is open again by itself, or nobody could come back into it.
 *
 * Where: beside the project (.sgpu/). With "folder": "My Game" in "sgpu.save" they are in the player's own Windows folder
 * instead, %LOCALAPPDATA%\My Game\, the same for every copy of the game on this PC: a new version in another folder goes
 * on where the last one stopped. Then:
 *   - what lies in a copy's .sgpu is taken over, by copying, for what isn't there yet; once a copy (taken.txt lists them),
 *     so that a save deleted on purpose doesn't come back from an old copy
 *   - headless runs (tests) never touch that folder: they stay beside the project
 * SGPU_SAVE_DIR=<folder> is used instead of either, by every run. A headless run reads there and writes nothing, unless SGPU_HEADLESS_SAVES=1 asks for it.
 *
 * A file is written beside the old one, sent to the disk, and only then exchanged for it: a crash in the middle leaves the old one. (Without the second
 * step a PC that dies in the seconds after it finds the new name with nothing but zeros in it: the system writes the name down before the content.)
 * Of a save slot the one before is kept as save<slot>.txt.before. One that can't be read when the game starts is taken from there, and the game is told:
 * a property SaveLost of the same component has bit <slot> when the one before was taken, and bit 8 + <slot> when that can't be read either.
 * SEVERAL SAVEGAMES (project.json "sgpu.save.games": { "count": 3, "entity": 5, "type": "Saves", "shared": 1 }): the first one is what lies in the folder
 * itself, as ever, so an older program finds it and nothing is ever moved; the others lie in savegame2\, savegame3\ below it, with the same file names.
 * What belongs to one: every slot but the shared one (the settings), and the files the game keeps itself (sg_game_save_enable gets sv_game_dir). All else is the PC's.
 * savegame.txt says which one is in use (a number in the first line) and what they are called (a line each). It is written last, when everything of the old one is on the disk: a
 * PC that dies in between goes on with the old one. Without it, or when it can't be read, it is the first. When one is left its files are copied, once a day, into a
 * folder beside them, savegame<n>-copy-<date>: the first copy of all stays, and the last three. The component gets Kept<n> (n 0..: int [9 slots * 7], floats rounded), Names (4 letters an int, 16 a name) and Loaded.
 * SGPU_SAVEGAME=1..3: this one for this start, nothing of it is written down.
 * The slots are written by a thread of their own, for the disk may take its time, and strictly in the order in which the game gave them out: a game that
 * needs two files for one thing can rely on it. Whoever reads them (sv_load) and the program's end wait for it.
 */
#define WIN32_LEAN_AND_MEAN
#include <windows.h>

#include <io.h>
#include <shlobj.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "saves.h"

#define SLOTS 9
#define GAMES 3
#define CAP 1100

static const GUID k_local = { 0xF1B32785, 0x6FBA, 0x4FCF, { 0x9D, 0x55, 0x7B, 0x8E, 0x7F, 0x15, 0x70, 0x91 } };     /* FOLDERID_LocalAppData */
static wchar_t g_dir[CAP];             /* "" = not opened */
static wchar_t g_game_dir[CAP];        /* where the savegame in use lies: g_dir for the first */
static uint32_t g_games, g_game;       /* how many there are (0: the project has only one), and which is in use, from 0 on */
static uint32_t g_shared = 32;         /* the slot that is the PC's */
static wchar_t g_names[GAMES][17];
static bool g_forced;                  /* SGPU_SAVEGAME: for this start only */

static void wide(const char* s, wchar_t* out, int cap)
{
    if (!MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, s, -1, out, cap)) MultiByteToWideChar(CP_ACP, 0, s, -1, out, cap);
    out[cap - 1] = 0;
}

static bool there(const wchar_t* path) { DWORD a = GetFileAttributesW(path); return a != INVALID_FILE_ATTRIBUTES && !(a & FILE_ATTRIBUTE_DIRECTORY); }

static void in_dir(const wchar_t* dir, const wchar_t* name, wchar_t* out) { _snwprintf(out, CAP, L"%ls\\%ls", dir, name); out[CAP - 1] = 0; }

static void slot_name(uint32_t slot, wchar_t* out) { _snwprintf(out, 32, L"save%u.txt", slot); out[31] = 0; }

/* the project's own .sgpu, as a full path */
static void beside(const char* project, wchar_t* out)
{
    wchar_t p[CAP], full[CAP];
    wide(project && project[0] ? project : ".", p, CAP);
    if (!GetFullPathNameW(p, CAP, full, NULL)) wcsncpy(full, p, CAP - 1), full[CAP - 1] = 0;
    size_t n = wcslen(full);
    if (n > 5 && !_wcsicmp(full + n - 5, L".json")) { wchar_t* c = wcsrchr(full, L'\\'); if (c) *c = 0; }     /* a project.json is named: its folder */
    n = wcslen(full);
    while (n > 3 && (full[n - 1] == L'\\' || full[n - 1] == L'.')) full[--n] = 0;                              /* "C:\Game\." */
    in_dir(full, L".sgpu", out);
}

/* a plain folder name: nothing that leads elsewhere */
static bool plain(const char* s)
{
    size_t n = strlen(s);
    if (!n || n > 60 || s[0] == '.' || s[0] == ' ' || s[n - 1] == '.' || s[n - 1] == ' ') return false;
    for (; *s; s++) if (!((*s >= 'a' && *s <= 'z') || (*s >= 'A' && *s <= 'Z') || (*s >= '0' && *s <= '9') || *s == ' ' || *s == '-' || *s == '_' || *s == '.')) return false;
    return true;
}

/* one save slot's line: seven numbers */
typedef struct line { unsigned word[3]; float number[4]; } line;
static bool reads(const char* text, line* l)
{
    return sscanf(text, "%u %u %u %f %f %f %f", &l->word[0], &l->word[1], &l->word[2], &l->number[0], &l->number[1], &l->number[2], &l->number[3]) == 7;
}

static bool whole(const wchar_t* path, char* out, size_t cap)
{
    FILE* f = _wfopen(path, L"rb");
    if (!f) return false;
    size_t n = fread(out, 1, cap - 1, f);
    fclose(f);
    out[n] = 0;
    return true;
}

/* what path holds now is kept as path.before, if it can be read. As a second name for the same file: path itself is there all the time */
static void keep(const wchar_t* path)
{
    wchar_t before[CAP], link[CAP];
    char text[256];
    line l;
    if (!whole(path, text, sizeof text) || !reads(text, &l)) return;
    _snwprintf(before, CAP, L"%ls.before", path); before[CAP - 1] = 0;
    _snwprintf(link, CAP, L"%ls.%lu.link", path, GetCurrentProcessId()); link[CAP - 1] = 0;
    DeleteFileW(link);
    if (!CreateHardLinkW(link, path, NULL) && !CopyFileW(path, link, FALSE)) return;
    MoveFileExW(link, before, MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH);
    DeleteFileW(link);
}

static bool write_to(const wchar_t* path, const void* bytes, size_t n, bool slot)
{
    wchar_t beside_it[CAP];
    _snwprintf(beside_it, CAP, L"%ls.%lu.new", path, GetCurrentProcessId()); beside_it[CAP - 1] = 0;
    FILE* f = _wfopen(beside_it, L"wb");
    if (!f) return false;
    bool ok = fwrite(bytes, 1, n, f) == n;
    ok = fflush(f) == 0 && _commit(_fileno(f)) == 0 && ok;       /* on the disk before it gets its name */
    ok = fclose(f) == 0 && ok;
    if (ok && slot) keep(path);
    ok = ok && MoveFileExW(beside_it, path, MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH);
    if (!ok) DeleteFileW(beside_it);
    return ok;
}

static bool game_write(const wchar_t* name, const void* bytes, size_t n)
{
    wchar_t path[CAP];
    if (!g_game_dir[0]) return false;
    CreateDirectoryW(g_dir, NULL);
    CreateDirectoryW(g_game_dir, NULL);
    in_dir(g_game_dir, name, path);
    return write_to(path, bytes, n, false);
}

bool sv_write(const wchar_t* name, const void* bytes, size_t n)
{
    if (!g_dir[0]) return false;
    CreateDirectoryW(g_dir, NULL);
    wchar_t path[CAP];
    in_dir(g_dir, name, path);
    return write_to(path, bytes, n, false);
}

/* the slots that wait for the disk, in their order */
#define WAITING 64
static struct { wchar_t path[CAP]; char text[200]; uint32_t slot; } g_wait[WAITING];
static uint32_t g_in, g_out;           /* how many were given out, how many are written */
static SRWLOCK g_lock = SRWLOCK_INIT;
static CONDITION_VARIABLE g_more = CONDITION_VARIABLE_INIT, g_done = CONDITION_VARIABLE_INIT;
static HANDLE g_writer;

static DWORD WINAPI writer(void* none)
{
    (void)none;
    AcquireSRWLockExclusive(&g_lock);
    for (;;) {
        while (g_in == g_out) SleepConditionVariableSRW(&g_more, &g_lock, INFINITE, 0);
        uint32_t i = g_out % WAITING;          /* (nobody touches it before g_out has gone past it) */
        ReleaseSRWLockExclusive(&g_lock);
        if (!write_to(g_wait[i].path, g_wait[i].text, strlen(g_wait[i].text), true)) printf("sgpu: save %u could not be written\n", g_wait[i].slot);
        AcquireSRWLockExclusive(&g_lock);
        g_out++;
        WakeAllConditionVariable(&g_done);
    }
}

void sv_settle(void)
{
    AcquireSRWLockExclusive(&g_lock);
    while (g_writer && g_in != g_out) if (!SleepConditionVariableSRW(&g_done, &g_lock, 5000, 0)) break;      /* (a disk that doesn't answer must not hold the program for ever) */
    ReleaseSRWLockExclusive(&g_lock);
}

static bool put(const wchar_t* name, const char* text) { return sv_write(name, text, strlen(text)); }

bool sv_path(const wchar_t* name, wchar_t* out, int cap)
{
    if (!g_dir[0]) return false;
    CreateDirectoryW(g_dir, NULL);
    _snwprintf(out, (size_t)cap, L"%ls\\%ls", g_dir, name);
    out[cap - 1] = 0;
    return true;
}

bool sv_read(const wchar_t* name, char* out, size_t cap)
{
    wchar_t path[CAP];
    in_dir(g_dir, name, path);
    return g_dir[0] && whole(path, out, cap);
}

/* what lies in this copy's .sgpu comes along, once */
static void take_over(const wchar_t* from)
{
    char me[CAP * 3], *list = calloc(1, 65536);
    if (!list) return;
    WideCharToMultiByte(CP_UTF8, 0, from, -1, me, sizeof me, NULL, NULL);
    sv_read(L"taken.txt", list, 65536 - sizeof me - 4);
    size_t n = strlen(me);
    for (const char* l = list; *l; ) {
        const char* end = strchr(l, '\n');
        size_t k = end ? (size_t)(end - l) : strlen(l);
        if (k == n && !_strnicmp(l, me, n)) { free(list); return; }
        l += k + (end ? 1 : 0);
    }
    bool any = false;
    for (uint32_t s = 0; s <= SLOTS; s++) {
        wchar_t name[32], a[CAP], b[CAP];
        if (s < SLOTS) slot_name(s, name); else wcscpy(name, L"name.txt");
        in_dir(from, name, a);
        if (!there(a)) continue;
        any = true;
        CreateDirectoryW(g_dir, NULL);
        in_dir(g_dir, name, b);
        if (CopyFileW(a, b, TRUE)) {
            FILE* f = _wfopen(b, L"r+b");
            if (f) { _commit(_fileno(f)); fclose(f); }
            printf("sgpu: %ls was taken over from %ls\n", name, from);       /* (TRUE: never over one that is there) */
        }
    }
    if (any) { strcat(list, me); strcat(list, "\n"); put(L"taken.txt", list); }
    free(list);
}

static void where_lies(uint32_t game, wchar_t* out)
{
    if (!game) { wcscpy(out, g_dir); return; }
    wchar_t name[24];
    _snwprintf(name, 24, L"savegame%u", game + 1); name[23] = 0;
    in_dir(g_dir, name, out);
}

/* savegame.txt: the number, then the names */
static void games_read(void)
{
    char text[400];
    const char* forced = getenv("SGPU_SAVEGAME");
    memset(g_names, 0, sizeof g_names);
    g_game = 0;
    g_forced = false;
    if (g_games && sv_read(L"savegame.txt", text, sizeof text)) {
        char* l = text;
        for (uint32_t i = 0; i <= g_games && *l; i++) {
            char* end = l + strcspn(l, "\r\n");
            const bool more = *end != 0;
            const bool pair = end[0] == '\r' && end[1] == '\n';
            *end = 0;
            if (!i) { if (l[0] >= '1' && l[0] < (char)('1' + g_games) && !l[1]) g_game = (uint32_t)(l[0] - '1'); }
            else { wchar_t w[64]; w[0] = 0; if (strlen(l) < 64) MultiByteToWideChar(CP_UTF8, 0, l, -1, w, 64); wcsncpy(g_names[i - 1], w, 16); }
            l = more ? end + (pair ? 2 : 1) : end;
        }
    }
    if (g_games && forced && forced[0] >= '1' && forced[0] < (char)('1' + g_games) && !forced[1]) { g_game = (uint32_t)(forced[0] - '1'); g_forced = true; }
    where_lies(g_game, g_game_dir);
    /* (one that isn't there any more: the first, rather than an empty one under its name) */
    if (g_game && !g_forced && GetFileAttributesW(g_game_dir) == INVALID_FILE_ATTRIBUTES) { printf("[warn] savegame: number %u isn't there any more, it is the first now\n", g_game + 1); g_game = 0; where_lies(0, g_game_dir); }
    if (g_games) printf("[info] savegame: number %u is in use\n", g_game + 1);
}

static bool games_write(uint32_t game)
{
    char text[400];
    int n = snprintf(text, sizeof text, "%u\n", game + 1);
    for (uint32_t i = 0; i < g_games; i++) {
        char name[64] = "";
        WideCharToMultiByte(CP_UTF8, 0, g_names[i], -1, name, sizeof name, NULL, NULL);
        n += snprintf(text + n, sizeof text - (size_t)n, "%s\n", name);
    }
    return sv_write(L"savegame.txt", text, (size_t)n);
}

/* A savegame's files are copied when it is left: once a day, savegame<n>-copy-<date> beside them. The first copy of all stays, and the last three. Only folders with exactly such a name are looked at or taken away. */
static bool copy_name(const wchar_t* s, uint32_t game)
{
    wchar_t head[24];
    _snwprintf(head, 24, L"savegame%u-copy-", game + 1); head[23] = 0;
    const size_t n = wcslen(head);
    if (wcsncmp(s, head, n) || wcslen(s) != n + 10) return false;
    for (int i = 0; i < 10; i++) if (i == 4 || i == 7 ? s[n + i] != L'-' : s[n + i] < L'0' || s[n + i] > L'9') return false;
    return true;
}

static const wchar_t* const g_kinds[] = { L"save*.txt", L"save*.txt.before", L"*.sav", L"*.sav.before" };
static void copies_tidied(uint32_t game)
{
    wchar_t all[CAP], dir[CAP], file[CAP], names[64][40];
    WIN32_FIND_DATAW d;
    uint32_t n = 0;
    in_dir(g_dir, L"savegame*-copy-*", all);
    HANDLE h = FindFirstFileW(all, &d);
    if (h == INVALID_HANDLE_VALUE) return;
    do if (d.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY && n < 64 && copy_name(d.cFileName, game)) wcscpy(names[n++], d.cFileName); while (FindNextFileW(h, &d));
    FindClose(h);
    for (uint32_t i = 1; i < n; i++) for (uint32_t k = i; k && wcscmp(names[k], names[k - 1]) < 0; k--) { wchar_t t[40]; wcscpy(t, names[k]); wcscpy(names[k], names[k - 1]); wcscpy(names[k - 1], t); }
    for (uint32_t i = 1; i + 3 < n; i++) {
        in_dir(g_dir, names[i], dir);
        for (int k = 0; k < 4; k++) {
            in_dir(dir, g_kinds[k], all);
            h = FindFirstFileW(all, &d);
            if (h == INVALID_HANDLE_VALUE) continue;
            do if (!(d.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY)) { in_dir(dir, d.cFileName, file); DeleteFileW(file); } while (FindNextFileW(h, &d));
            FindClose(h);
        }
        RemoveDirectoryW(dir);      /* (only if nothing else lies in it) */
    }
}

/* false: it couldn't be done (a full disk), and then the savegame isn't left */
static bool copied(uint32_t game)
{
    wchar_t from[CAP], all[CAP], to[CAP], name[40], making[64], a[CAP], b[CAP];
    WIN32_FIND_DATAW d;
    SYSTEMTIME t;
    HANDLE h;
    where_lies(game, from);
    GetLocalTime(&t);
    _snwprintf(name, 40, L"savegame%u-copy-%04d-%02d-%02d", game + 1, t.wYear, t.wMonth, t.wDay); name[39] = 0;
    in_dir(g_dir, name, b);
    if (GetFileAttributesW(b) != INVALID_FILE_ATTRIBUTES) return true;
    _snwprintf(making, 64, L"making-%ls", name); making[63] = 0;
    in_dir(g_dir, making, to);
    uint32_t n = 0;
    for (int k = 0; k < 4; k++) {
        in_dir(from, g_kinds[k], all);
        h = FindFirstFileW(all, &d);
        if (h == INVALID_HANDLE_VALUE) continue;
        do {
            if (d.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY || !_wcsicmp(d.cFileName, L"savegame.txt")) continue;
            if (!n) CreateDirectoryW(to, NULL);
            in_dir(from, d.cFileName, a); in_dir(to, d.cFileName, b);
            if (!CopyFileW(a, b, FALSE)) { printf("[warn] savegame: no copy of number %u could be made (%lu): it isn't left\n", game + 1, GetLastError()); FindClose(h); return false; }
            n++;
        } while (FindNextFileW(h, &d));
        FindClose(h);
    }
    if (!n) return true;      /* (nothing was played in it) */
    in_dir(g_dir, name, a);      /* (its name only when it is whole) */
    if (!MoveFileExW(to, a, 0)) { printf("[warn] savegame: the copy of number %u couldn't get its name (%lu): it isn't left\n", game + 1, GetLastError()); return false; }
    printf("[info] savegame: %u files of number %u are copied into %ls\n", n, game + 1, name);
    copies_tidied(game);
    return true;
}

uint32_t sv_games(void) { return g_games; }
uint32_t sv_game(void) { return g_game; }

bool sv_choose(uint32_t game)
{
    if (!g_dir[0] || game >= g_games) return false;
    if (game == g_game) return true;
    wchar_t to[CAP], probe[CAP];
    sv_settle();
    AcquireSRWLockExclusive(&g_lock);
    const bool rest = g_writer && g_in != g_out;
    ReleaseSRWLockExclusive(&g_lock);
    if (rest) { printf("[warn] savegame: the disk doesn't answer, number %u stays\n", g_game + 1); return false; }
    if (!copied(g_game)) return false;
    where_lies(game, to);
    CreateDirectoryW(g_dir, NULL);
    CreateDirectoryW(to, NULL);
    /* (can anything be written there? Found out now, not with somebody's progress) */
    in_dir(to, L"try.tmp", probe);
    const bool ok = write_to(probe, "can be written\n", 15, false);
    DeleteFileW(probe);
    if (!ok || (!g_forced && !games_write(game))) { printf("[warn] savegame: number %u can't be written, number %u stays\n", game + 1, g_game + 1); return false; }
    printf("[info] savegame: from number %u to number %u\n", g_game + 1, game + 1);
    fflush(stdout);
    g_game = game;
    wcscpy(g_game_dir, to);
    return true;
}

bool sv_call(uint32_t game, const wchar_t* name)
{
    if (!g_dir[0] || game >= g_games) return false;
    size_t k = 0;
    for (const wchar_t* c = name; *c && k < 16; c++) if (*c >= 32 && *c != 127) g_names[game][k++] = *c;
    while (k && g_names[game][k - 1] == L' ') k--;
    g_names[game][k] = 0;
    return games_write(g_forced ? 0 : g_game);
}

bool sv_game_dir(const char* instead, char* out, size_t cap)
{
    wchar_t w[CAP];
    if (instead && instead[0]) {        /* --save-dir: a folder of its own, with the same order in it */
        if (g_game) snprintf(out, cap, "%s\\savegame%u", instead, g_game + 1); else snprintf(out, cap, "%s", instead);
        wide(out, w, CAP);
    } else {
        if (!g_game_dir[0]) return false;
        wcscpy(w, g_game_dir);
        out[0] = 0;
        WideCharToMultiByte(CP_UTF8, 0, w, -1, out, (int)cap, NULL, NULL);
    }
    CreateDirectoryW(g_dir, NULL);
    CreateDirectoryW(w, NULL);
    return out[0] != 0;
}

/* a value of the project.json: a folder is named, or the file */
static bool value(const char* project, const char* key, char* out, size_t cap)
{
    wchar_t p[CAP], json[CAP];
    wide(project && project[0] ? project : ".", p, CAP);
    size_t n = wcslen(p);
    if (n > 5 && !_wcsicmp(p + n - 5, L".json")) wcscpy(json, p); else in_dir(p, L"project.json", json);
    FILE* f = _wfopen(json, L"rb");
    char* t = f ? calloc(1, 1u << 20) : NULL;
    out[0] = 0;
    if (t) fread(t, 1, (1u << 20) - 1, f);
    if (f) fclose(f);
    bool ok = t && sg_json_value(t, key, out, (uint32_t)cap) > 0;
    free(t);
    return ok;
}

static void opened(const char* project);
static void folder_of(const char* project, bool headless);
void sv_open(const char* project, bool headless) { folder_of(project, headless); opened(project); }
/* which of the savegames */
static void opened(const char* project)
{
    char v[16];
    g_games = 0;
    g_shared = 32;
    if (value(project, "sgpu.save.games.count", v, sizeof v)) { int n = atoi(v); g_games = n < 2 ? 0 : n > GAMES ? GAMES : (uint32_t)n; }
    if (g_games && value(project, "sgpu.save.games.shared", v, sizeof v)) g_shared = (uint32_t)atoi(v);
    games_read();
}
static void folder_of(const char* project, bool headless)
{
    wchar_t own[CAP], *w = NULL;
    char folder[128];
    sv_settle();
    beside(project, own);
    wcscpy(g_dir, own);
    if (GetEnvironmentVariableW(L"SGPU_SAVE_DIR", g_dir, CAP) > 0) return;
    wcscpy(g_dir, own);
    if (headless || !value(project, "sgpu.save.folder", folder, sizeof folder) || !folder[0]) return;
    if (!plain(folder)) { printf("sgpu: \"sgpu.save.folder\" is no plain folder name: the saves stay beside the project\n"); return; }
    if (FAILED(SHGetKnownFolderPath(&k_local, 0, NULL, &w)) || !w) return;
    wchar_t name[128];
    wide(folder, name, 128);
    if (wcslen(w) + wcslen(name) + 40 < CAP) { in_dir(w, name, g_dir); take_over(own); }
    CoTaskMemFree(w);
}

void sv_event(const sg_event* e)
{
    char text[200];
    wchar_t name[32], path[CAP];
    const uint32_t slot = e->type - 1100u;
    if (!g_dir[0]) { printf("sgpu: save %u could not be written\n", slot); return; }
    slot_name(slot, name);
    const wchar_t* home = slot == g_shared ? g_dir : g_game_dir;
    in_dir(home, name, path);
    CreateDirectoryW(g_dir, NULL);
    if (home != g_dir) CreateDirectoryW(home, NULL);
    snprintf(text, sizeof text, "%u %u %u %.9g %.9g %.9g %.9g\n", e->a, e->b, e->c, e->x, e->y, e->z, e->w);
    AcquireSRWLockExclusive(&g_lock);
    if (!g_writer) { g_writer = CreateThread(NULL, 0, writer, NULL, 0, NULL); if (g_writer) atexit(sv_settle); }
    while (g_writer && g_in - g_out == WAITING) SleepConditionVariableSRW(&g_done, &g_lock, INFINITE, 0);
    if (g_writer) {
        wcscpy(g_wait[g_in % WAITING].path, path);
        strcpy(g_wait[g_in % WAITING].text, text);
        g_wait[g_in % WAITING].slot = slot;
        g_in++;
        WakeConditionVariable(&g_more);
    }
    bool alone = !g_writer;
    ReleaseSRWLockExclusive(&g_lock);
    if (alone && !write_to(path, text, strlen(text), true)) printf("sgpu: save %u could not be written\n", slot);
}

static bool slot_read(const wchar_t* dir, const wchar_t* name, char* out, size_t cap) { wchar_t path[CAP]; in_dir(dir, name, path); return dir[0] && whole(path, out, cap); }

static sg_result give(sg_game* game, uint32_t entity, const char* type, const char* field, const char* value, bool again)
{
    return again ? sg_game_set_component_property(game, entity, type, 0, field, value) : sg_game_initialize_component_value(game, entity, type, 0, field, value);
}

/* what each of the savegames holds, for a page that shows them all */
static void tell_games(sg_game* game, bool again)
{
    char type[128], entity[32], field[16];
    if (!g_games || sg_game_project_value(game, "sgpu.save.games.type", type, sizeof type) <= 0 || sg_game_project_value(game, "sgpu.save.games.entity", entity, sizeof entity) <= 0) return;
    const uint32_t at = (uint32_t)atoi(entity);
    static char text[2400];
    for (uint32_t g = 0; g < g_games; g++) {
        wchar_t dir[CAP];
        where_lies(g, dir);
        size_t n = 0;
        for (uint32_t slot = 0; slot < SLOTS; slot++) {
            char t[256];
            wchar_t name[32], before[48];
            line l = { { 0 }, { 0 } };
            slot_name(slot, name);
            _snwprintf(before, 48, L"%ls.before", name); before[47] = 0;
            if (!(slot_read(dir, name, t, sizeof t) && reads(t, &l)) && !(slot_read(dir, before, t, sizeof t) && reads(t, &l))) memset(&l, 0, sizeof l);
            for (int i = 0; i < 7; i++) n += (size_t)snprintf(text + n, sizeof text - n, "%c%d", n ? ',' : '[', i < 3 ? (int)l.word[i] : l.number[i - 3] > -2e9f && l.number[i - 3] < 2e9f ? (int)l.number[i - 3] : 0);
        }
        snprintf(text + n, sizeof text - n, "]");
        snprintf(field, sizeof field, "Kept%u", g);
        if (give(game, at, type, field, text, again) != SG_OK) { printf("sgpu: savegames: %s\n", sg_last_error()); return; }
    }
    size_t n = 0;
    for (uint32_t i = 0; i < GAMES * 4; i++) {
        uint32_t four = 0;
        for (uint32_t k = 0; k < 4; k++) { const wchar_t c = g_names[i / 4][i % 4 * 4 + k]; four |= (uint32_t)(c < 256 ? c : L'?') << (8 * k); if (!c) break; }
        n += (size_t)snprintf(text + n, sizeof text - n, "%c%d", i ? ',' : '[', (int)four);
    }
    snprintf(text + n, sizeof text - n, "]");
    if (give(game, at, type, "Names", text, again) != SG_OK) printf("sgpu: savegames: %s\n", sg_last_error());
    snprintf(text, sizeof text, "%u", g_game);
    if (give(game, at, type, "Loaded", text, again) != SG_OK) printf("sgpu: savegames: %s\n", sg_last_error());
}

static void load(sg_game* game, bool again);
void sv_load(sg_game* game) { load(game, false); tell_games(game, false); }
void sv_load_again(sg_game* game) { load(game, true); tell_games(game, true); }

/* again: another savegame, in a game that goes back to its beginning. Then a slot that isn't there is told as zeros: in the scene still stands what the one before had */
static void load(sg_game* game, bool again)
{
    char entity[32], type[128], value[48];
    if (sg_game_project_value(game, "sgpu.save.type", type, sizeof type) <= 0 || !type[0]) return;
    if (sg_game_project_value(game, "sgpu.save.entity", entity, sizeof entity) <= 0) return;
    sv_settle();
    unsigned lost = 0;
    for (uint32_t slot = 0; slot < SLOTS; slot++) {
        char text[256];
        wchar_t name[32], before[48];
        line l;
        const wchar_t* home = slot == g_shared ? g_dir : g_game_dir;
        slot_name(slot, name);
        if (!slot_read(home, name, text, sizeof text)) { if (!again) continue; snprintf(text, sizeof text, "0 0 0 0 0 0 0"); }
        if (!reads(text, &l)) {
            _snwprintf(before, 48, L"%ls.before", name); before[47] = 0;
            if (!slot_read(home, before, text, sizeof text) || !reads(text, &l)) {
                printf("sgpu: %ls\\%ls is damaged and was not loaded\n", home, name);
                lost |= slot < 8 ? 256u << slot : 0;
                if (!again) continue;
                memset(&l, 0, sizeof l);
            } else {
                printf("sgpu: %ls\\%ls is damaged: the one before it was taken\n", home, name);
                lost |= slot < 8 ? 1u << slot : 0;
                if (home == g_dir) sv_write(name, text, strlen(text)); else game_write(name, text, strlen(text));
            }
        }
        for (int i = 0; i < 7; i++) {
            char field[16];
            snprintf(field, sizeof field, "Save%u%c", slot, "ABCXYZW"[i]);
            if (i < 3) snprintf(value, sizeof value, "%d", (int)l.word[i]); else snprintf(value, sizeof value, "%.9g", l.number[i - 3]);
            if (give(game, (uint32_t)atoi(entity), type, field, value, again) != SG_OK) { if (slot < 8) printf("sgpu: save %u: %s\n", slot, sg_last_error()); break; }      /* (a game may have no ninth) */
        }
    }
    snprintf(value, sizeof value, "%u", lost);
    if ((lost || again) && give(game, (uint32_t)atoi(entity), type, "SaveLost", value, again) != SG_OK) printf("sgpu: the game isn't told (no SaveLost): %s\n", sg_last_error());
}

/* e: sgEmit( 1112, letters 0..23, 0 ends it: 4 each in a b c, 3 each in x y z w ) */
void sv_name(sg_game* game, const sg_event* e)
{
    char name[80] = "";
    if (e) {
        uint8_t raw[24];
        const uint32_t u[3] = { e->a, e->b, e->c };
        const float f[4] = { e->x, e->y, e->z, e->w };
        for (int i = 0; i < 12; i++) raw[i] = (uint8_t)(u[i / 4] >> (8 * (i % 4)));
        for (int i = 0; i < 12; i++) raw[12 + i] = (uint8_t)((uint32_t)f[i / 3] >> (8 * (i % 3)));
        size_t k = 0;
        for (int i = 0; i < 24 && raw[i]; i++) {       /* Latin-1 to UTF-8 */
            if (raw[i] < 32) continue;
            if (raw[i] < 128) name[k++] = (char)raw[i];
            else { name[k++] = (char)(0xC0 | raw[i] >> 6); name[k++] = (char)(0x80 | (raw[i] & 63)); }
        }
        while (k && name[k - 1] == ' ') k--;
        name[k] = 0;
        put(L"name.txt", name);
    } else {
        if (!sv_read(L"name.txt", name, sizeof name)) return;
        name[strcspn(name, "\r\n")] = 0;
    }
    if (e || name[0]) sg_net_set_name(game, name);
}

static const wchar_t HOSTING[] = L"hosting.txt";
bool sv_hosted(void)
{
    wchar_t p[CAP];
    if (!g_dir[0]) return false;
    in_dir(g_dir, HOSTING, p);
    return there(p);
}

void sv_hosting(bool now)
{
    static bool was;
    if (now == was || !g_dir[0]) return;
    was = now;
    if (now) put(HOSTING, "open for others\n");
    else { wchar_t p[CAP]; in_dir(g_dir, HOSTING, p); DeleteFileW(p); }
}
