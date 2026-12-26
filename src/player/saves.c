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
 * SGPU_SAVE_DIR=<folder> is used instead of either, by every run.
 *
 * A file is written beside the old one and exchanged for it: a crash in the middle leaves the old one.
 */
#define WIN32_LEAN_AND_MEAN
#include <windows.h>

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

bool sv_write(const wchar_t* name, const void* bytes, size_t n)
{
    if (!g_dir[0]) return false;
    CreateDirectoryW(g_dir, NULL);
    wchar_t path[CAP], beside_it[CAP], tmp[64];
    in_dir(g_dir, name, path);
    _snwprintf(tmp, 64, L"%ls.%lu.new", name, GetCurrentProcessId()); tmp[63] = 0;
    in_dir(g_dir, tmp, beside_it);
    FILE* f = _wfopen(beside_it, L"wb");
    if (!f) return false;
    bool ok = fwrite(bytes, 1, n, f) == n;
    ok = fclose(f) == 0 && ok;
    ok = ok && MoveFileExW(beside_it, path, MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH);
    if (!ok) DeleteFileW(beside_it);
    return ok;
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
    FILE* f = g_dir[0] ? _wfopen(path, L"rb") : NULL;
    if (!f) return false;
    size_t n = fread(out, 1, cap - 1, f);
    fclose(f);
    out[n] = 0;
    return true;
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
        if (CopyFileW(a, b, TRUE)) printf("sgpu: %ls was taken over from %ls\n", name, from);       /* (TRUE: never over one that is there) */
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
    wchar_t name[32];
    slot_name(e->type - 1100u, name);
    snprintf(text, sizeof text, "%u %u %u %.9g %.9g %.9g %.9g\n", e->a, e->b, e->c, e->x, e->y, e->z, e->w);
    if (!put(name, text)) printf("sgpu: save %u could not be written\n", e->type - 1100u);
}

void sv_load(sg_game* game)
{
    char entity[32], type[128];
    if (sg_game_project_value(game, "sgpu.save.type", type, sizeof type) <= 0 || !type[0]) return;
    if (sg_game_project_value(game, "sgpu.save.entity", entity, sizeof entity) <= 0) return;
    for (uint32_t slot = 0; slot < SLOTS; slot++) {
        char text[256];
        wchar_t name[32];
        slot_name(slot, name);
        if (!sv_read(name, text, sizeof text)) continue;
        unsigned word[3];
        float number[4];
        if (sscanf(text, "%u %u %u %f %f %f %f", &word[0], &word[1], &word[2], &number[0], &number[1], &number[2], &number[3]) != 7) {
            printf("sgpu: %ls\\%ls is damaged and was not loaded\n", g_dir, name);
            continue;
        }
        for (int i = 0; i < 7; i++) {
            char field[16], value[48];
            snprintf(field, sizeof field, "Save%u%c", slot, "ABCXYZW"[i]);
            if (i < 3) snprintf(value, sizeof value, "%d", (int)word[i]); else snprintf(value, sizeof value, "%.9g", number[i - 3]);
            if (sg_game_initialize_component_value(game, (uint32_t)atoi(entity), type, 0, field, value) != SG_OK) { printf("sgpu: save %u: %s\n", slot, sg_last_error()); break; }
        }
    }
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

void sv_hosting(sg_game* game)
{
    static ULONGLONG at;
    static bool was;
    ULONGLONG t = GetTickCount64();
    if (t - at < 1000 || !g_dir[0]) return;
    at = t;
    sg_net_info i = { .size = sizeof i };
    bool now = sg_net_get_info(game, &i) == SG_OK && i.role == 1;
    if (now == was) return;
    was = now;
    if (now) put(HOSTING, "open for others\n");
    else { wchar_t p[CAP]; in_dir(g_dir, HOSTING, p); DeleteFileW(p); }
}
