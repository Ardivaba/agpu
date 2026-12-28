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

#define SLOTS 8
#define CAP 1100

static const GUID k_local = { 0xF1B32785, 0x6FBA, 0x4FCF, { 0x9D, 0x55, 0x7B, 0x8E, 0x7F, 0x15, 0x70, 0x91 } };     /* FOLDERID_LocalAppData */
static wchar_t g_dir[CAP];             /* "" = not opened */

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

void sv_open(const char* project, bool headless)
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
    in_dir(g_dir, name, path);
    CreateDirectoryW(g_dir, NULL);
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

void sv_load(sg_game* game)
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
        slot_name(slot, name);
        if (!sv_read(name, text, sizeof text)) continue;
        if (!reads(text, &l)) {
            _snwprintf(before, 48, L"%ls.before", name); before[47] = 0;
            if (!sv_read(before, text, sizeof text) || !reads(text, &l)) {
                printf("sgpu: %ls\\%ls is damaged and was not loaded\n", g_dir, name);
                lost |= 256u << slot;
                continue;
            }
            printf("sgpu: %ls\\%ls is damaged: the one before it was taken\n", g_dir, name);
            lost |= 1u << slot;
            sv_write(name, text, strlen(text));
        }
        for (int i = 0; i < 7; i++) {
            char field[16];
            snprintf(field, sizeof field, "Save%u%c", slot, "ABCXYZW"[i]);
            if (i < 3) snprintf(value, sizeof value, "%d", (int)l.word[i]); else snprintf(value, sizeof value, "%.9g", l.number[i - 3]);
            if (sg_game_initialize_component_value(game, (uint32_t)atoi(entity), type, 0, field, value) != SG_OK) { printf("sgpu: save %u: %s\n", slot, sg_last_error()); break; }
        }
    }
    snprintf(value, sizeof value, "%u", lost);
    if (lost && sg_game_initialize_component_value(game, (uint32_t)atoi(entity), type, 0, "SaveLost", value) != SG_OK) printf("sgpu: the game isn't told (no SaveLost): %s\n", sg_last_error());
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
