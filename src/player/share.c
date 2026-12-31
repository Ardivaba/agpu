/* share.c — the host's files for the others.
 *
 * Whoever joins has to have the same game. A host whose project says so gives its own files away:
 *   project.json "sgpu": { "sync": { "folders": ["Code", "models", ...], "files": ["project.json", "scene.json"] } }
 * They are what those names say plus what this run used of .sgpu/cache (compiled code, so a guest needs no compilers).
 *
 * How it goes over: the guest asks from a UDP socket of its own, the host answers from its game port (sg_net_set_foreign:
 * no other port, no other firewall rule). The guest asks for pieces of 1 KB and asks again for what doesn't come, so the
 * host remembers nothing about anybody.
 *   HELLO nonce engine             -> WELCOME cookie, engine, the list's SHA-256, the host's key and signature
 *   GET cookie, pieces of files    -> DATA, a piece each (file 0xFFFF is the list), or GONE: there is a newer list
 *
 * What protects the guest, since code from the host runs on their PC:
 *   - only addresses of Tailscale (100.64.0.0/10), of private networks and of this PC, on both sides; never over Steam: the
 *     runtime hands over only what came through the UDP socket
 *   - they are asked before the first file, and the host's key (not its address) is remembered: trusted.txt with the saves.
 *     The host signs the list with the guest's nonce; every file has its SHA-256 in it
 *   - only the folders the guest's own project.json names, plain relative paths, kinds of files a game consists of. A .dll
 *     only as .sgpu/cache/cpu/<hash>/game.dll. Nothing through a link
 *   - a limit for a file, for all of them and for their number
 *   - a copy that is worked on (compilers, git) is never changed
 *   - nothing goes from the guest to the host
 * The files are written beside the old ones (.sgpu/update/new) and exchanged when all are there and right; the old ones are
 * kept (.sgpu/before). An exchange that was cut off is finished at the next start, or taken back when that fails.
 *
 * While they play (a host whose Code/ changes, "agpu/docs/multiplayer.md"): the runtime compiles the change in the background
 * and holds it (sg_code_hold). The host makes the next list; every guest asks once a second (HELLO with "next" set, and how far
 * it is), fetches what is new, puts it in place and takes it in (sg_code_take), which also only prepares it. When everybody has
 * it, the host says the word (a reliable message of the game's connection) at a calm moment, and all swap. What isn't code
 * (scene, pictures, sounds) needs a new start: that word comes in the camp, all programs start anew and meet again.
 *   event 1113 from the game: a = 0 a fight, 1 a calm moment, 2 the camp; 3 = the host wants it now
 *   keys to the game: 243 something new is on its way, 244 everybody has it, 245 it needs a new start, 246 the change is broken
 *
 * The program itself (sgpu-player.exe, sgpu.dll) never comes over here. When the host has another one, this program ends and starts the updater
 * it was started with: --updater FILE, a .bat, .cmd or .exe outside the game's folder. Its name comes from this PC's own command line and from nowhere
 * else, project.json comes from the host. It is told nothing. Twice in five minutes without the programs becoming the same, and it is only said.
 * An updater can have its list signed by the host (--sign FILE, the same key) and asks this program whether that is right (--verify FILE).
 *
 * Tests: SGPU_SHARE=1 lets headless runs take part, SGPU_SHARE_ANSWER=yes|no answers for the player. SGPU_SHARE=0: off.
 */
#define WIN32_LEAN_AND_MEAN
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <bcrypt.h>
#include <shellapi.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <wchar.h>
#include "share.h"
#include "saves.h"
#include "signals.h"

#ifndef SGPU_ENGINE_STAMP
#define SGPU_ENGINE_STAMP 0
#endif

#define MAGIC      0x31464741u          /* "AGF1": not "SG", so the runtime knows it is not its own */
#define PIECE      1024u
#define HELLO_SIZE 600u                 /* never smaller than the answer to it */
#define RUNS       32u                  /* in one GET */
#define PIECES     64u                  /* one GET asks for */
#define THE_LIST   0xFFFFu
#define MAX_FILE   (64u << 20)
#define MAX_ALL    (1024ull << 20)
#define MAX_COUNT  20000u
#define MAX_LIST   (4u << 20)
#define PATH_MAX_  200
#define WP         1200
enum { K_HELLO = 1, K_WELCOME, K_WAIT, K_GET, K_DATA, K_GONE, K_NONE };
enum { S_NOTHING, S_FETCHING, S_BUILDING, S_READY, S_CANNOT };          /* how far a guest is with the next version */

/* ------------------------------------------------------------------ small things */

static void say(const char* fmt, ...)
{
    va_list a;
    va_start(a, fmt);
    vprintf(fmt, a);
    va_end(a);
    fflush(stdout);
}

static double now_s(void)
{
    static LARGE_INTEGER f;
    LARGE_INTEGER t;
    if (!f.QuadPart) QueryPerformanceFrequency(&f);
    QueryPerformanceCounter(&t);
    return (double)t.QuadPart / (double)f.QuadPart;
}

static void w16(uint8_t* p, uint32_t v) { p[0] = (uint8_t)v; p[1] = (uint8_t)(v >> 8); }
static void w32(uint8_t* p, uint32_t v) { w16(p, v); w16(p + 2, v >> 16); }
static void w64(uint8_t* p, uint64_t v) { w32(p, (uint32_t)v); w32(p + 4, (uint32_t)(v >> 32)); }
static uint32_t r16(const uint8_t* p) { return p[0] | (uint32_t)p[1] << 8; }
static uint32_t r32(const uint8_t* p) { return r16(p) | r16(p + 2) << 16; }
static uint64_t r64(const uint8_t* p) { return r32(p) | (uint64_t)r32(p + 4) << 32; }
static uint8_t* head(uint8_t* p, uint32_t kind) { w32(p, MAGIC); p[4] = (uint8_t)kind; p[5] = 1; p[6] = p[7] = 0; return p + 8; }

static void hex(const uint8_t* b, uint32_t n, char* out) { for (uint32_t i = 0; i < n; i++) sprintf(out + i * 2, "%02x", b[i]); }
static bool unhex(const char* s, uint8_t* out, uint32_t n)
{
    for (uint32_t i = 0; i < n * 2; i++) {
        int c = s[i], v = c >= '0' && c <= '9' ? c - '0' : c >= 'a' && c <= 'f' ? c - 'a' + 10 : -1;
        if (v < 0) return false;
        out[i / 2] = (uint8_t)(i & 1 ? out[i / 2] | v : v << 4);
    }
    return true;
}

static bool random_bytes(void* out, uint32_t n) { return BCryptGenRandom(NULL, out, n, BCRYPT_USE_SYSTEM_PREFERRED_RNG) == 0; }

typedef struct sha { BCRYPT_ALG_HANDLE alg; BCRYPT_HASH_HANDLE h; bool ok; } sha;
static void sha_begin(sha* s)
{
    memset(s, 0, sizeof *s);
    s->ok = BCryptOpenAlgorithmProvider(&s->alg, BCRYPT_SHA256_ALGORITHM, NULL, 0) == 0 && BCryptCreateHash(s->alg, &s->h, NULL, 0, NULL, 0, 0) == 0;
}
static void sha_add(sha* s, const void* p, size_t n) { if (s->ok && n) s->ok = BCryptHashData(s->h, (PUCHAR)p, (ULONG)n, 0) == 0; }
static bool sha_end(sha* s, uint8_t out[32])
{
    if (s->ok) s->ok = BCryptFinishHash(s->h, out, 32, 0) == 0;
    if (s->h) BCryptDestroyHash(s->h);
    if (s->alg) BCryptCloseAlgorithmProvider(s->alg, 0);
    return s->ok;
}
static bool sha_of(const void* p, size_t n, uint8_t out[32]) { sha s; sha_begin(&s); sha_add(&s, p, n); return sha_end(&s, out); }

/* Tailscale, a private network, this PC */
static bool near_by(uint32_t ip)
{
    return (ip & 0xFFC00000u) == 0x64400000u /* 100.64/10 */ || (ip & 0xFF000000u) == 0x0A000000u || (ip & 0xFFF00000u) == 0xAC100000u
        || (ip & 0xFFFF0000u) == 0xC0A80000u || (ip & 0xFF000000u) == 0x7F000000u;
}
static void ip_text(uint32_t ip, char out[20]) { snprintf(out, 20, "%u.%u.%u.%u", ip >> 24, ip >> 16 & 255, ip >> 8 & 255, ip & 255); }

/* ------------------------------------------------------------------ files */

static wchar_t g_root[WP];             /* the project's folder, full */
static char    g_folders[1024], g_files[512], g_own[512];       /* "sgpu.sync": one name a line */
static int     g_port = 27015;
static bool    g_on, g_workshop, g_headless;

static void full(const char* rel, wchar_t* out)          /* under the project's folder; '/' to '\' */
{
    size_t n = wcslen(g_root);
    wmemcpy(out, g_root, n);
    out[n++] = L'\\';
    int k = MultiByteToWideChar(CP_UTF8, 0, rel, -1, out + n, (int)(WP - n));
    if (!k) out[n] = 0;
    for (wchar_t* p = out + n; *p; p++) if (*p == L'/') *p = L'\\';
}

static bool is_file(const wchar_t* p, uint64_t* size, uint64_t* when)
{
    WIN32_FILE_ATTRIBUTE_DATA a;
    if (!GetFileAttributesExW(p, GetFileExInfoStandard, &a) || (a.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY)) return false;
    if (size) *size = (uint64_t)a.nFileSizeHigh << 32 | a.nFileSizeLow;
    if (when) *when = (uint64_t)a.ftLastWriteTime.dwHighDateTime << 32 | a.ftLastWriteTime.dwLowDateTime;
    return true;
}

static uint8_t* slurp(const wchar_t* path, size_t* size, size_t limit)
{
    HANDLE h = CreateFileW(path, GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, NULL, OPEN_EXISTING, FILE_FLAG_SEQUENTIAL_SCAN, NULL);
    if (h == INVALID_HANDLE_VALUE) return NULL;
    LARGE_INTEGER n;
    uint8_t* b = NULL;
    if (GetFileSizeEx(h, &n) && (uint64_t)n.QuadPart <= limit && (b = malloc((size_t)n.QuadPart + 1)) != NULL) {
        size_t at = 0;
        DWORD got = 1;
        while (at < (size_t)n.QuadPart && got) {
            DWORD want = (DWORD)((size_t)n.QuadPart - at > 1u << 20 ? 1u << 20 : (size_t)n.QuadPart - at);
            if (!ReadFile(h, b + at, want, &got, NULL)) break;
            at += got;
        }
        if (at != (size_t)n.QuadPart) { free(b); b = NULL; }
        else { b[at] = 0; *size = at; }
    }
    CloseHandle(h);
    return b;
}

static bool sha_file(const wchar_t* path, uint8_t out[32])
{
    HANDLE h = CreateFileW(path, GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, NULL, OPEN_EXISTING, FILE_FLAG_SEQUENTIAL_SCAN, NULL);
    if (h == INVALID_HANDLE_VALUE) return false;
    uint8_t* b = malloc(1u << 20);
    sha s;
    DWORD got = 0;
    BOOL ok = b != NULL;
    sha_begin(&s);
    while (ok && (ok = ReadFile(h, b, 1u << 20, &got, NULL)) && got) sha_add(&s, b, got);
    free(b);
    CloseHandle(h);
    return sha_end(&s, out) && ok;
}

/* the folders above a file, below the project's; false when one of them is a link to somewhere else */
static bool make_dirs(const wchar_t* file)
{
    wchar_t p[WP];
    wcsncpy(p, file, WP - 1); p[WP - 1] = 0;
    for (wchar_t* c = p + wcslen(g_root) + 1; *c; c++) {
        if (*c != L'\\') continue;
        *c = 0;
        CreateDirectoryW(p, NULL);
        DWORD a = GetFileAttributesW(p);
        if (a == INVALID_FILE_ATTRIBUTES || !(a & FILE_ATTRIBUTE_DIRECTORY) || (a & FILE_ATTRIBUTE_REPARSE_POINT)) return false;
        *c = L'\\';
    }
    return true;
}

/* no folder on the way to it, nor the file itself, leads elsewhere */
static bool straight(const wchar_t* file)
{
    wchar_t p[WP];
    wcsncpy(p, file, WP - 1); p[WP - 1] = 0;
    for (wchar_t* c = p + wcslen(g_root) + 1; ; c++) {
        if (*c && *c != L'\\') continue;
        wchar_t was = *c;
        *c = 0;
        DWORD a = GetFileAttributesW(p);
        if (a != INVALID_FILE_ATTRIBUTES && (a & FILE_ATTRIBUTE_REPARSE_POINT)) return false;
        *c = was;
        if (!was) return true;
    }
}

static bool write_whole(const wchar_t* path, const void* bytes, size_t n)
{
    if (!make_dirs(path)) return false;
    HANDLE h = CreateFileW(path, GENERIC_WRITE, 0, NULL, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, NULL);
    if (h == INVALID_HANDLE_VALUE) return false;
    DWORD out = 0;
    BOOL ok = WriteFile(h, bytes, (DWORD)n, &out, NULL) && out == n && FlushFileBuffers(h);
    ok = CloseHandle(h) && ok;
    if (!ok) DeleteFileW(path);
    return ok;
}

/* a folder of ours (.sgpu/update, .sgpu/before) with all that is in it; a link in it is removed, not followed */
static void remove_tree(const wchar_t* dir)
{
    wchar_t p[WP];
    WIN32_FIND_DATAW f;
    DWORD a = GetFileAttributesW(dir);
    if (a == INVALID_FILE_ATTRIBUTES) return;
    if (a & FILE_ATTRIBUTE_REPARSE_POINT) { RemoveDirectoryW(dir); return; }
    if (_snwprintf(p, WP, L"%ls\\*", dir) < 0) return;
    HANDLE h = FindFirstFileW(p, &f);
    if (h != INVALID_HANDLE_VALUE) {
        do {
            if (!wcscmp(f.cFileName, L".") || !wcscmp(f.cFileName, L"..")) continue;
            if (_snwprintf(p, WP, L"%ls\\%ls", dir, f.cFileName) < 0) continue;
            if (f.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) remove_tree(p); else DeleteFileW(p);
        } while (FindNextFileW(h, &f));
        FindClose(h);
    }
    RemoveDirectoryW(dir);
}

static bool listed(const char* lines, const char* name, size_t n)
{
    for (const char* l = lines; *l; ) {
        const char* e = strchr(l, '\n');
        size_t k = e ? (size_t)(e - l) : strlen(l);
        if (k == n && !memcmp(l, name, n)) return true;
        l += k + (e ? 1 : 0);
    }
    return false;
}

static bool ends(const char* s, const char* end) { size_t a = strlen(s), b = strlen(end); return a > b && !strcmp(s + a - b, end); }
static bool is_key(const char* s, size_t n) { for (size_t i = 0; i < n; i++) if (!((s[i] >= '0' && s[i] <= '9') || (s[i] >= 'a' && s[i] <= 'f'))) return false; return true; }

/* May a file of this name be given and taken? The same rule on both sides; the guest's own project.json counts there. */
static bool allowed(const char* p)
{
    size_t n = strlen(p);
    if (!n || n >= PATH_MAX_) return false;
    /* each part a plain name */
    for (const char* a = p; ; ) {
        const char* e = strchr(a, '/');
        size_t k = e ? (size_t)(e - a) : strlen(a);
        if (!k || a[k - 1] == '.' || a[k - 1] == ' ' || a[0] == ' ' || (a[0] == '.' && !(a == p && k == 5 && !memcmp(a, ".sgpu", 5)))) return false;
        for (size_t i = 0; i < k; i++) {
            unsigned char c = (unsigned char)a[i];
            if (!((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || strchr(" ._-+()&,'", c)) || !c) return false;
        }
        static const char* device[] = { "con", "prn", "aux", "nul", "com", "lpt" };         /* (also with something after a dot) */
        size_t stem = 0;
        while (stem < k && a[stem] != '.') stem++;
        for (int i = 0; i < 6; i++) if (!_strnicmp(a, device[i], 3) && (i < 4 ? stem == 3 : stem == 4 && a[3] >= '0' && a[3] <= '9')) return false;
        if (!e) break;
        a = e + 1;
    }
    if (!strncmp(p, ".sgpu/", 6)) {
        const char* c = p + 6;
        if (strncmp(c, "cache/", 6)) return false;
        c += 6;
        if (!strncmp(c, "cpu/", 4)) return is_key(c + 4, 16) && !strcmp(c + 20, "/game.dll");
        if (!strncmp(c, "gsharp/", 7)) return is_key(c + 7, 16) && c[23] == '/' && !strchr(c + 24, '/') && (ends(c, ".glsl") || ends(c, ".json") || ends(c, ".txt") || ends(c, ".stamp") || !strcmp(c + 24, "ok"));
        return n > 26 && is_key(c, 16) && (!strcmp(c + 16, ".spv") || !strcmp(c + 16, ".plain.spv") || !strcmp(c + 16, ".o.spv"));
    }
    static const char* kinds[] = { ".gs", ".glsl", ".css", ".json", ".png", ".jpg", ".jpeg", ".webp", ".hdr", ".exr", ".ktx2", ".ttf", ".otf", ".wav", ".ogg", ".mp3", ".flac",
                                   ".glb", ".gltf", ".bin", ".fbx", ".obj", ".mtl", ".sgvg", ".txt", ".md" };
    bool kind = false;
    char low[PATH_MAX_];
    for (size_t i = 0; i <= n; i++) low[i] = (char)(p[i] >= 'A' && p[i] <= 'Z' ? p[i] + 32 : p[i]);
    for (size_t i = 0; i < sizeof kinds / sizeof *kinds && !kind; i++) kind = ends(low, kinds[i]);
    if (!kind) return false;
    const char* s = strchr(p, '/');
    return s ? listed(g_folders, p, (size_t)(s - p)) : listed(g_files, p, n);
}

/* ------------------------------------------------------------------ the list */

typedef struct entry {
    char     path[PATH_MAX_];
    uint64_t size, when;                /* (when: the host's own notes) */
    uint8_t  sha[32];
    uint8_t* mem;                       /* host: small texts as they were when the list was made */
} entry;
typedef struct book {
    entry*   e;
    uint32_t n, cap;
    uint64_t total;
    char*    text;
    uint32_t len;
    uint8_t  id[32], sig_key[64];
} book;

static void book_free(book* b)
{
    if (!b) return;
    for (uint32_t i = 0; i < b->n; i++) free(b->e[i].mem);
    free(b->e); free(b->text); free(b);
}
static entry* book_add(book* b, const char* path)
{
    if (b->n == b->cap) {
        uint32_t cap = b->cap ? b->cap * 2 : 512;
        entry* e = realloc(b->e, cap * sizeof *e);
        if (!e) return NULL;
        b->e = e; b->cap = cap;
    }
    entry* e = &b->e[b->n++];
    memset(e, 0, sizeof *e);
    snprintf(e->path, sizeof e->path, "%s", path);
    return e;
}
static int by_path(const void* a, const void* b) { return strcmp(((const entry*)a)->path, ((const entry*)b)->path); }
static entry* book_find(const book* b, const char* path)
{
    entry k;
    snprintf(k.path, sizeof k.path, "%s", path);
    return b && b->n ? bsearch(&k, b->e, b->n, sizeof *b->e, by_path) : NULL;
}

/* every file of a folder that may go over, into b; rel ends without '/' */
static void gather(book* b, const char* rel)
{
    wchar_t p[WP];
    char pat[PATH_MAX_ + 4];
    WIN32_FIND_DATAW f;
    snprintf(pat, sizeof pat, "%s/*", rel);
    full(pat, p);
    HANDLE h = FindFirstFileW(p, &f);
    if (h == INVALID_HANDLE_VALUE) return;
    do {
        char name[260], sub[PATH_MAX_ + 270];
        if (f.cFileName[0] == L'.' || (f.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT)) continue;
        if (!WideCharToMultiByte(CP_UTF8, 0, f.cFileName, -1, name, sizeof name, NULL, NULL)) continue;
        snprintf(sub, sizeof sub, "%s/%s", rel, name);
        if (strlen(sub) >= PATH_MAX_) continue;
        if (f.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) gather(b, sub);
        else if (allowed(sub)) {
            entry* e = book_add(b, sub);
            if (!e) break;
            e->size = (uint64_t)f.nFileSizeHigh << 32 | f.nFileSizeLow;
            e->when = (uint64_t)f.ftLastWriteTime.dwHighDateTime << 32 | f.ftLastWriteTime.dwLowDateTime;
        }
    } while (FindNextFileW(h, &f));
    FindClose(h);
}

static void book_text(book* b, const char* game)
{
    size_t cap = 256 + (size_t)b->n * (PATH_MAX_ + 90);
    b->text = malloc(cap);
    if (!b->text) return;
    size_t at = (size_t)snprintf(b->text, cap, "agpu files 1\ngame %s\n", game);
    b->total = 0;
    for (uint32_t i = 0; i < b->n; i++) {
        char h[65];
        hex(b->e[i].sha, 32, h);
        at += (size_t)snprintf(b->text + at, cap - at, "%s %llu %s\n", h, (unsigned long long)b->e[i].size, b->e[i].path);
        b->total += b->e[i].size;
    }
    b->len = (uint32_t)at;
    sha_of(b->text, b->len, b->id);
}

/* a list that came over the line. why: what is wrong with it */
static book* book_read(const char* text, uint32_t len, const char** why)
{
    book* b = calloc(1, sizeof *b);
    *why = "it can't be read";
    if (!b) return NULL;
    b->text = malloc(len + 1);
    if (!b->text) { book_free(b); return NULL; }
    memcpy(b->text, text, len);
    b->text[len] = 0; b->len = len;
    if (strlen(b->text) != len || strncmp(b->text, "agpu files 1\n", 13)) { book_free(b); return NULL; }
    for (char* l = strchr(b->text + 13, '\n'); l && l[1]; ) {
        char* s = l + 1;
        char* e = strchr(s, '\n');
        uint8_t h[32];
        char path[PATH_MAX_] = "";
        unsigned long long size = 0;
        int at = 0;
        if (!e || e - s < 68 || !unhex(s, h, 32) || s[64] != ' ' || sscanf(s + 65, "%llu %n", &size, &at) != 1 || !at) { book_free(b); return NULL; }
        const char* p = s + 65 + at;
        size_t n = (size_t)(e - p);
        if (!n || n >= PATH_MAX_) { *why = "a name in it is too long"; book_free(b); return NULL; }
        memcpy(path, p, n);
        if (strlen(path) != n || !allowed(path)) { say("[warn] files: the host offers \"%s\", which is not one of this game's files\n", path); *why = "there is a file in it that doesn't belong to this game"; book_free(b); return NULL; }
        if (size > MAX_FILE) { *why = "a file in it is too large"; book_free(b); return NULL; }
        entry* x = book_add(b, path);
        if (!x) { book_free(b); return NULL; }
        x->size = size;
        memcpy(x->sha, h, 32);
        b->total += size;
        if (b->n > MAX_COUNT || b->total > MAX_ALL) { *why = "it is too large"; book_free(b); return NULL; }
        if (b->n > 1 && _stricmp(b->e[b->n - 2].path, path) == 0) { *why = "a name in it comes twice"; book_free(b); return NULL; }
        l = e;
    }
    for (uint32_t i = 1; i < b->n; i++) if (strcmp(b->e[i - 1].path, b->e[i].path) >= 0) { *why = "it isn't in order"; book_free(b); return NULL; }
    if (!b->n || !book_find(b, "project.json")) { *why = "it is empty"; book_free(b); return NULL; }
    return b;
}

/* ------------------------------------------------------------------ keys */

/* The host's own key: made once, kept with the saves. */
static BCRYPT_KEY_HANDLE g_key;
static BCRYPT_ALG_HANDLE g_ecdsa;
static uint8_t g_pub[64];

static bool own_key(void)
{
    if (g_key) return true;
    if (!g_ecdsa && BCryptOpenAlgorithmProvider(&g_ecdsa, BCRYPT_ECDSA_P256_ALGORITHM, NULL, 0) != 0) return false;
    wchar_t path[WP];
    uint8_t blob[256];
    ULONG n = 0;
    size_t size = 0;
    if (!sv_path(L"host.key", path, WP)) return false;
    uint8_t* old = slurp(path, &size, sizeof blob);
    if (old && size == sizeof(BCRYPT_ECCKEY_BLOB) + 96 && BCryptImportKeyPair(g_ecdsa, NULL, BCRYPT_ECCPRIVATE_BLOB, &g_key, old, (ULONG)size, 0) == 0)
        memcpy(g_pub, old + sizeof(BCRYPT_ECCKEY_BLOB), 64);
    else {
        g_key = NULL;
        if (BCryptGenerateKeyPair(g_ecdsa, &g_key, 256, 0) != 0 || BCryptFinalizeKeyPair(g_key, 0) != 0
            || BCryptExportKey(g_key, NULL, BCRYPT_ECCPRIVATE_BLOB, blob, sizeof blob, &n, 0) != 0) { if (g_key) BCryptDestroyKey(g_key); g_key = NULL; free(old); return false; }
        memcpy(g_pub, blob + sizeof(BCRYPT_ECCKEY_BLOB), 64);
        if (!sv_write(L"host.key", blob, n)) say("[warn] files: this PC's key could not be kept: the others will be asked again next time\n");
        SecureZeroMemory(blob, sizeof blob);
    }
    if (old) SecureZeroMemory(old, size);
    free(old);
    return true;
}

static void what_is_signed(const uint8_t nonce[16], const uint8_t id[32], uint32_t len, uint64_t engine, uint8_t out[32])
{
    uint8_t m[12 + 16 + 32 + 4 + 8];
    memcpy(m, "agpu files 1", 12); memcpy(m + 12, nonce, 16); memcpy(m + 28, id, 32); w32(m + 60, len); w64(m + 64, engine);
    sha_of(m, sizeof m, out);
}

static bool signed_by(const uint8_t pub[64], const uint8_t hash[32], const uint8_t sig[64])
{
    uint8_t blob[sizeof(BCRYPT_ECCKEY_BLOB) + 64];
    BCRYPT_ECCKEY_BLOB h = { BCRYPT_ECDSA_PUBLIC_P256_MAGIC, 32 };
    BCRYPT_ALG_HANDLE a = NULL;
    BCRYPT_KEY_HANDLE k = NULL;
    memcpy(blob, &h, sizeof h); memcpy(blob + sizeof h, pub, 64);
    bool ok = BCryptOpenAlgorithmProvider(&a, BCRYPT_ECDSA_P256_ALGORITHM, NULL, 0) == 0 && BCryptImportKeyPair(a, NULL, BCRYPT_ECCPUBLIC_BLOB, &k, blob, sizeof blob, 0) == 0
           && BCryptVerifySignature(k, NULL, (PUCHAR)hash, 32, (PUCHAR)sig, 64, 0) == 0;
    if (k) BCryptDestroyKey(k);
    if (a) BCryptCloseAlgorithmProvider(a, 0);
    return ok;
}

/* ------------------------------------------------------------------ the host */

static struct {
    sg_game* game;
    book*    now;                       /* what this game runs (main thread) */
    book*    next;                      /* and what it will run when all have it; NULL: nothing new */
    bool     anew;                      /* the next one needs a new start */
    int      calm;                      /* 0 a fight, 1 a calm moment, 2 the camp */
    bool     at_once;                   /* the host pressed it */
    int      guests;
    double   said_anew;                 /* the word was given: this program starts anew a moment later */
    uint32_t anew_tag;                  /* a guest: the list the host will have then */
    struct { uint32_t ip, tag; uint16_t port; int state; double heard; } peer[8];
    book* volatile made;                /* the thread's: a new one */
    HANDLE   thread;
    volatile LONG busy;                 /* the files here are not what this game runs: a change is being taken in */
    double   looked, tokens, tokens_at;
    uint8_t  secret[32];
    char     game_name[64], my_name[32];
    struct { const entry* e; HANDLE h; uint64_t used; } open[8];
    uint64_t uses;
    uint64_t sent;
    bool     ready;
} H;

static void close_files(void) { for (int i = 0; i < 8; i++) { if (H.open[i].h) CloseHandle(H.open[i].h); memset(&H.open[i], 0, sizeof H.open[i]); } }

/* The list of what this game runs. old: what didn't change isn't read again. NULL: nothing new, or it can't be made now */
static book* make_book(const book* old)
{
    book* b = calloc(1, sizeof *b);
    char name[128], used[WP], key[40] = "", gen[40] = "", cpu[40] = "";
    if (!b) return NULL;
    /* the code on the disk has to be the code that runs */
    sg_code_key(H.game, key, sizeof key);
    for (const char* l = g_folders; *l; ) { const char* e = strchr(l, '\n'); size_t k = e ? (size_t)(e - l) : strlen(l); if (k && k < sizeof name) { memcpy(name, l, k); name[k] = 0; gather(b, name); } l += k + (e ? 1 : 0); }
    for (const char* l = g_files; *l; ) {
        const char* e = strchr(l, '\n');
        size_t k = e ? (size_t)(e - l) : strlen(l);
        if (k && k < sizeof name) {
            wchar_t p[WP];
            uint64_t size, when;
            memcpy(name, l, k); name[k] = 0;
            full(name, p);
            if (allowed(name) && is_file(p, &size, &when)) { entry* x = book_add(b, name); if (x) { x->size = size; x->when = when; } }
        }
        l += k + (e ? 1 : 0);
    }
    for (uint32_t i = 0; sg_cache_used(i, used, sizeof used); i++) {          /* (in the order they were used: of code the last one counts) */
        char* c = NULL;
        for (char* p = used; *p; p++) if (*p == '\\') *p = '/';
        for (char* p = strstr(used, "/.sgpu/cache/"); p; p = strstr(p + 1, "/.sgpu/cache/")) c = p + 1;
        if (!c && !strncmp(used, ".sgpu/cache/", 12)) c = used;
        if (!c) continue;
        if (!strncmp(c, ".sgpu/cache/gsharp/", 19)) { snprintf(gen, sizeof gen, "%.35s", c); continue; }
        if (!strncmp(c, ".sgpu/cache/cpu/", 16)) { snprintf(cpu, sizeof cpu, "%.32s", c); continue; }
        wchar_t p[WP];
        uint64_t size, when;
        full(c, p);
        if (allowed(c) && is_file(p, &size, &when)) { entry* x = book_add(b, c); if (x) { x->size = size; x->when = when; } }
    }
    if (key[0] && (!gen[0] || strcmp(gen + 19, key))) { InterlockedExchange(&H.busy, 1); book_free(b); return NULL; }
    InterlockedExchange(&H.busy, 0);
    if (gen[0]) gather(b, gen);
    if (cpu[0]) gather(b, cpu);
    qsort(b->e, b->n, sizeof *b->e, by_path);
    uint32_t k = 0;
    for (uint32_t i = 0; i < b->n; i++) if (!k || strcmp(b->e[k - 1].path, b->e[i].path)) b->e[k++] = b->e[i];
    b->n = k;
    bool same = old && old->n == b->n;
    for (uint32_t i = 0; i < b->n; i++) {
        entry* x = &b->e[i];
        const entry* o = book_find(old, x->path);
        bool text = ends(x->path, ".gs") || ends(x->path, ".glsl") || !strchr(x->path, '/');
        if (o && o->size == x->size && o->when == x->when) {
            memcpy(x->sha, o->sha, 32);
            if (o->mem && (x->mem = malloc((size_t)x->size + 1)) != NULL) memcpy(x->mem, o->mem, (size_t)x->size);
            continue;
        }
        same = false;
        wchar_t p[WP];
        size_t n = 0;
        full(x->path, p);
        if (x->size > MAX_FILE) { say("[warn] files: %s is too large to give away\n", x->path); book_free(b); return NULL; }
        if (text && x->size < 8u << 20) {
            x->mem = slurp(p, &n, 8u << 20);
            if (!x->mem || !sha_of(x->mem, n, x->sha)) { book_free(b); return NULL; }
            x->size = n;
        } else if (!sha_file(p, x->sha)) { book_free(b); return NULL; }
    }
    if (same || !b->n) { book_free(b); return NULL; }
    book_text(b, H.game_name);
    if (!b->text || b->len > MAX_LIST || b->total > MAX_ALL || b->n > MAX_COUNT) { say("[warn] files: %u files, %llu MB are too much to give away\n", b->n, (unsigned long long)(b->total >> 20)); book_free(b); return NULL; }
    /* it changed while it was read? */
    char again[40] = "";
    sg_code_key(H.game, again, sizeof again);
    if (strcmp(key, again)) { book_free(b); return NULL; }
    return b;
}

static DWORD WINAPI book_thread(void* old)
{
    book* b = make_book(old);
    if (b) { book* was = InterlockedExchangePointer((void* volatile*)&H.made, b); book_free(was); }
    return 0;
}

/* is there more new than code? */
static bool needs_start(const book* was, const book* is)
{
    for (int side = 0; side < 2; side++) {
        const book *a = side ? was : is, *b = side ? is : was;
        for (uint32_t i = 0; i < a->n; i++) {
            const entry *e = &a->e[i], *o;
            if (!strncmp(e->path, "Code/", 5) || !strncmp(e->path, ".sgpu/", 6)) continue;
            if (!(o = book_find(b, e->path)) || memcmp(o->sha, e->sha, 32)) return true;
        }
    }
    return false;
}

/* looks whether the files are still those of the list; at most every `every` seconds, on a thread of its own */
static void look_again(double every)
{
    if (H.thread) {
        if (WaitForSingleObject(H.thread, 0) != WAIT_OBJECT_0) return;
        CloseHandle(H.thread); H.thread = NULL;
        book* b = InterlockedExchangePointer((void* volatile*)&H.made, NULL);
        if (b) {
            char h[65];
            close_files();
            hex(b->id, 4, h);
            if (!H.guests || !H.now) {
                book_free(H.now); book_free(H.next);
                H.now = b; H.next = NULL;
                say("[info] files: %u files, %.1f MB can be given to who joins (list %s)\n", b->n, (double)b->total / 1048576.0, h);
            } else {
                book_free(H.next);
                H.next = NULL;
                if (!memcmp(b->id, H.now->id, 32)) book_free(b);                 /* (it was changed back) */
                else { H.next = b; H.anew = needs_start(H.now, b); say("[info] files: a new version (list %s), %s\n", h, H.anew ? "for a new start in the camp" : "code only"); }
            }
        }
    }
    double t = now_s();
    if (H.now && t - H.looked < every) return;
    if (!H.now && t - H.looked < 0.5) return;
    H.looked = t;
    H.thread = CreateThread(NULL, 1u << 20, book_thread, H.next ? H.next : H.now, 0, NULL);
    if (H.thread) SetThreadPriority(H.thread, THREAD_PRIORITY_BELOW_NORMAL);
}

static uint64_t cookie_of(uint32_t ip, uint16_t port)
{
    uint8_t m[38], out[32];
    memcpy(m, H.secret, 32); w32(m + 32, ip); w16(m + 36, port);
    return sha_of(m, sizeof m, out) ? r64(out) : 0;
}

static uint32_t read_piece(const book* b, uint32_t file, uint64_t at, uint8_t* out)
{
    if (file == THE_LIST) {
        if (at >= b->len) return 0;
        uint32_t n = b->len - (uint32_t)at < PIECE ? b->len - (uint32_t)at : PIECE;
        memcpy(out, b->text + at, n);
        return n;
    }
    const entry* e = &b->e[file];
    if (at >= e->size) return 0;
    uint32_t n = e->size - at < PIECE ? (uint32_t)(e->size - at) : PIECE;
    if (e->mem) { memcpy(out, e->mem + at, n); return n; }
    int slot = 0;
    for (int i = 0; i < 8; i++) { if (H.open[i].h && H.open[i].e == e) { slot = i; break; } if (H.open[i].used < H.open[slot].used) slot = i; }
    if (!H.open[slot].h || H.open[slot].e != e) {
        wchar_t p[WP];
        if (H.open[slot].h) CloseHandle(H.open[slot].h);
        full(e->path, p);
        HANDLE h = CreateFileW(p, GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, NULL, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, NULL);
        H.open[slot].h = h == INVALID_HANDLE_VALUE ? NULL : h;
        H.open[slot].e = e;
    }
    H.open[slot].used = ++H.uses;
    OVERLAPPED o = { .Offset = (DWORD)at, .OffsetHigh = (DWORD)(at >> 32) };
    DWORD got = 0;
    return H.open[slot].h && ReadFile(H.open[slot].h, out, n, &got, &o) && got == n ? n : 0;
}

/* a guest's program tells how far it is */
static void peer_says(uint32_t ip, uint16_t port, uint32_t tag, int state)
{
    int k = 0;
    for (int i = 0; i < 8; i++) { if (H.peer[i].ip == ip && H.peer[i].port == port) { k = i; break; } if (H.peer[i].heard < H.peer[k].heard) k = i; }
    H.peer[k].ip = ip; H.peer[k].port = port; H.peer[k].tag = tag; H.peer[k].state = state; H.peer[k].heard = now_s();
}

static void on_datagram(void* user, uint32_t ip, uint16_t port, const void* bytes, uint32_t len)
{
    const uint8_t* p = bytes;
    uint8_t out[PIECE + 64];
    (void)user;
    if (len < 8 || r32(p) != MAGIC || p[5] != 1 || !near_by(ip)) return;
    if (H.said_anew > 0) return;                               /* on the way out: who asks now wants the program that comes after this one */
    if (p[4] == K_HELLO && len >= HELLO_SIZE) {
        const uint8_t* nonce = p + 8;
        bool next = p[6] == 1;
        if (next) peer_says(ip, port, r32(p + 32), p[36]);
        if (!H.guests) look_again(3.0);
        const book* b = next ? H.next : H.now;
        bool now = next ? b != NULL : b && (H.guests || (!H.busy && !H.thread));          /* (not while it looks: the list may be of yesterday) */
        uint8_t* o = head(out, now ? K_WELCOME : next ? K_NONE : K_WAIT);
        memcpy(o, nonce, 16); o += 16;
        if (now) {
            uint8_t h[32], sig[64];
            ULONG n = 0;
            if (!own_key()) return;
            what_is_signed(nonce, b->id, b->len, SGPU_ENGINE_STAMP, h);
            if (BCryptSignHash(g_key, NULL, h, 32, sig, 64, &n, 0) != 0 || n != 64) return;
            w64(o, cookie_of(ip, port)); w64(o + 8, SGPU_ENGINE_STAMP); w32(o + 16, b->len); o += 20;
            memcpy(o, b->id, 32); memcpy(o + 32, g_pub, 64); memcpy(o + 96, sig, 64); memset(o + 160, 0, 32);
            snprintf((char*)o + 160, 32, "%s", H.my_name);
            o += 192;
        }
        sg_net_foreign_send(H.game, ip, port, out, (uint32_t)(o - out));
        return;
    }
    if (p[4] != K_GET || len < 22 || r64(p + 8) != cookie_of(ip, port)) return;
    const book* b = H.now && r32(p + 16) == r32(H.now->id) ? H.now : H.next && r32(p + 16) == r32(H.next->id) ? H.next : NULL;
    if (!b) {
        w32(head(out, K_GONE), r32(p + 16));
        sg_net_foreign_send(H.game, ip, port, out, 12);
        return;
    }
    uint32_t runs = r16(p + 20), left = PIECES;
    if (runs > RUNS || len < 22 + runs * 8) return;
    double t = now_s();
    H.tokens += (t - H.tokens_at) * 12e6;
    H.tokens_at = t;
    if (H.tokens > 1e6) H.tokens = 1e6;
    for (uint32_t i = 0; i < runs; i++) {
        const uint8_t* r = p + 22 + i * 8;
        uint32_t file = r16(r), piece = r32(r + 2), count = r16(r + 6);
        if (file != THE_LIST && file >= b->n) return;
        for (; count && left && H.tokens > 0; count--, left--, piece++) {
            uint8_t* o = head(out, K_DATA);
            uint32_t n = read_piece(b, file, (uint64_t)piece * PIECE, o + 12);
            if (!n) break;
            w32(o, r32(b->id)); w16(o + 4, file); w32(o + 6, piece); w16(o + 10, n);
            sg_net_foreign_send(H.game, ip, port, out, 20 + n);
            H.tokens -= n + 60;
            H.sent += n;
        }
    }
}

/* ------------------------------------------------------------------ the guest's window */

/* On a thread of its own, so that it lives while files are read. Headless: lines, and SGPU_SHARE_ANSWER answers. */
static struct {
    HWND volatile hwnd;
    HANDLE thread, answered;
    CRITICAL_SECTION lock;
    bool lock_made;
    wchar_t title[128], text[1200], yes[40], no[40];
    double part;                        /* 0..1, < 0 no bar */
    volatile LONG asks, answer;         /* asks: the two buttons are there; answer 1 yes, 2 no / closed */
    int hot;
    double scale;
} W;

static RECT button(HWND h, int i)
{
    RECT c;
    GetClientRect(h, &c);
    int w = (int)(210 * W.scale), t = (int)(38 * W.scale), g = (int)(14 * W.scale), y = c.bottom - t - (int)(24 * W.scale), both = W.no[0] ? 2 : 1;
    int x = (c.right - both * w - (both - 1) * g) / 2 + i * (w + g);
    RECT r = { x, y, x + w, y + t };
    return r;
}

static void paint_window(HWND h, HDC to)
{
    RECT c;
    GetClientRect(h, &c);
    HDC dc = CreateCompatibleDC(to);
    HBITMAP bm = CreateCompatibleBitmap(to, c.right, c.bottom);
    HGDIOBJ was = SelectObject(dc, bm);
    HBRUSH bg = CreateSolidBrush(RGB(14, 22, 32)), dim = CreateSolidBrush(RGB(34, 48, 64)), gold = CreateSolidBrush(RGB(226, 176, 84));
    HFONT big = CreateFontW(-(int)(24 * W.scale), 0, 0, 0, FW_SEMIBOLD, 0, 0, 0, DEFAULT_CHARSET, 0, 0, CLEARTYPE_QUALITY, 0, L"Segoe UI");
    HFONT small = CreateFontW(-(int)(16 * W.scale), 0, 0, 0, FW_NORMAL, 0, 0, 0, DEFAULT_CHARSET, 0, 0, CLEARTYPE_QUALITY, 0, L"Segoe UI");
    FillRect(dc, &c, bg);
    SetBkMode(dc, TRANSPARENT);
    int m = (int)(34 * W.scale);
    EnterCriticalSection(&W.lock);
    RECT r = { m, (int)(24 * W.scale), c.right - m, (int)(64 * W.scale) };
    HGDIOBJ font = SelectObject(dc, big);
    SetTextColor(dc, RGB(240, 206, 130));
    DrawTextW(dc, W.title, -1, &r, DT_LEFT | DT_SINGLELINE | DT_NOPREFIX | DT_END_ELLIPSIS);
    SelectObject(dc, small);
    SetTextColor(dc, RGB(220, 232, 240));
    RECT t = { m, (int)(72 * W.scale), c.right - m, c.bottom - (int)(70 * W.scale) };
    DrawTextW(dc, W.text, -1, &t, DT_LEFT | DT_WORDBREAK | DT_NOPREFIX);
    if (W.asks) {
        for (int i = 0; i < (W.no[0] ? 2 : 1); i++) {
            RECT b = button(h, i);
            FillRect(dc, &b, W.hot == i + 1 ? gold : dim);
            SetTextColor(dc, W.hot == i + 1 ? RGB(14, 22, 32) : RGB(220, 232, 240));
            DrawTextW(dc, i ? W.no : W.yes, -1, &b, DT_CENTER | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX);
        }
    } else if (W.part >= 0) {
        RECT b = { m, c.bottom - (int)(50 * W.scale), c.right - m, c.bottom - (int)(38 * W.scale) };
        FillRect(dc, &b, dim);
        b.right = b.left + (LONG)((b.right - b.left) * (W.part > 1 ? 1 : W.part));
        FillRect(dc, &b, gold);
    }
    LeaveCriticalSection(&W.lock);
    BitBlt(to, 0, 0, c.right, c.bottom, dc, 0, 0, SRCCOPY);
    SelectObject(dc, font); SelectObject(dc, was);
    DeleteObject(big); DeleteObject(small); DeleteObject(bg); DeleteObject(dim); DeleteObject(gold); DeleteObject(bm); DeleteDC(dc);
}

static void answer(int a) { InterlockedExchange(&W.answer, a); SetEvent(W.answered); }

static LRESULT CALLBACK window_proc(HWND h, UINT m, WPARAM w, LPARAM l)
{
    POINT p = { (short)LOWORD(l), (short)HIWORD(l) };
    switch (m) {
    case WM_ERASEBKGND: return 1;
    case WM_PAINT: { PAINTSTRUCT ps; HDC dc = BeginPaint(h, &ps); paint_window(h, dc); EndPaint(h, &ps); return 0; }
    case WM_MOUSEMOVE: {
        int hot = 0;
        for (int i = 0; W.asks && i < (W.no[0] ? 2 : 1); i++) { RECT b = button(h, i); if (PtInRect(&b, p)) hot = i + 1; }
        if (hot != W.hot) { W.hot = hot; InvalidateRect(h, NULL, FALSE); }
        return 0;
    }
    case WM_LBUTTONUP:
        for (int i = 0; W.asks && i < (W.no[0] ? 2 : 1); i++) { RECT b = button(h, i); if (PtInRect(&b, p)) answer(i + 1); }
        return 0;
    case WM_KEYDOWN: if (w == VK_ESCAPE) answer(2); return 0;
    case WM_CLOSE: answer(2); return 0;
    case WM_APP: DestroyWindow(h); return 0;
    case WM_DESTROY: PostQuitMessage(0); return 0;
    }
    return DefWindowProcW(h, m, w, l);
}

static DWORD WINAPI window_thread(void* unused)
{
    (void)unused;
    WNDCLASSW wc = { 0 };
    wc.lpfnWndProc = window_proc;
    wc.hInstance = GetModuleHandleW(NULL);
    wc.lpszClassName = L"SgpuShare";
    wc.hCursor = LoadCursorW(NULL, (LPCWSTR)IDC_ARROW);
    RegisterClassW(&wc);
    HDC dc = GetDC(NULL);
    W.scale = GetDeviceCaps(dc, LOGPIXELSY) / 96.0;
    ReleaseDC(NULL, dc);
    RECT r = { 0, 0, (int)(620 * W.scale), (int)(330 * W.scale) };
    DWORD style = WS_OVERLAPPED | WS_CAPTION | WS_SYSMENU;
    AdjustWindowRect(&r, style, FALSE);
    int w = r.right - r.left, h = r.bottom - r.top;
    wchar_t name[80] = L"";
    MultiByteToWideChar(CP_UTF8, 0, H.game_name, -1, name, 80);
    HWND hw = CreateWindowExW(WS_EX_APPWINDOW, wc.lpszClassName, name, style | WS_VISIBLE, (GetSystemMetrics(SM_CXSCREEN) - w) / 2, (GetSystemMetrics(SM_CYSCREEN) - h) / 2, w, h, NULL, NULL, wc.hInstance, NULL);
    W.hwnd = hw;
    if (!hw) return 0;
    SetForegroundWindow(hw);
    MSG m;
    while (GetMessageW(&m, NULL, 0, 0) > 0) { TranslateMessage(&m); DispatchMessageW(&m); }
    return 0;
}

static void show(const char* title, double part, const char* fmt, ...)
{
    char t[1200];
    va_list a;
    va_start(a, fmt);
    vsnprintf(t, sizeof t, fmt, a);
    va_end(a);
    if (g_headless) return;
    if (!W.lock_made) { InitializeCriticalSection(&W.lock); W.lock_made = true; W.answered = CreateEventW(NULL, FALSE, FALSE, NULL); }
    EnterCriticalSection(&W.lock);
    MultiByteToWideChar(CP_UTF8, 0, title, -1, W.title, 128);
    MultiByteToWideChar(CP_UTF8, 0, t, -1, W.text, 1200);
    W.part = part;
    LeaveCriticalSection(&W.lock);
    if (!W.thread) { W.answer = 0; W.thread = CreateThread(NULL, 0, window_thread, NULL, 0, NULL); for (int i = 0; i < 400 && !W.hwnd; i++) Sleep(5); }
    if (W.hwnd) InvalidateRect(W.hwnd, NULL, FALSE);
}

/* no == NULL: only something to be read */
static bool ask(const char* yes, const char* no)
{
    if (g_headless) {
        const char* v = getenv("SGPU_SHARE_ANSWER");
        return v && !strcmp(v, "yes");
    }
    EnterCriticalSection(&W.lock);
    MultiByteToWideChar(CP_UTF8, 0, yes, -1, W.yes, 40);
    if (no) MultiByteToWideChar(CP_UTF8, 0, no, -1, W.no, 40); else W.no[0] = 0;
    LeaveCriticalSection(&W.lock);
    ResetEvent(W.answered);
    InterlockedExchange(&W.answer, 0);
    InterlockedExchange(&W.asks, 1);
    if (W.hwnd) { InvalidateRect(W.hwnd, NULL, FALSE); WaitForSingleObject(W.answered, INFINITE); }
    InterlockedExchange(&W.asks, 0);
    bool y = W.answer == 1;
    InterlockedExchange(&W.answer, 0);
    if (W.hwnd) InvalidateRect(W.hwnd, NULL, FALSE);
    return y;
}

static bool closed(void) { return !g_headless && W.answer == 2; }       /* (the window's cross, Escape) */

static void window_away(void)
{
    if (!W.thread) return;
    if (W.hwnd) PostMessageW(W.hwnd, WM_APP, 0, 0);
    WaitForSingleObject(W.thread, 2000);
    CloseHandle(W.thread);
    W.thread = NULL; W.hwnd = NULL;
}

/* ------------------------------------------------------------------ exchanging */

/* .sgpu/update/new/<path>: what came. .sgpu/update/plan.txt: written when all of it is there; from then on the exchange is
   to be done. A line each: r (there was one before), n (there wasn't), d (goes), then the path. .sgpu/before/<path>: what was. */
typedef struct plan { char* text; char kind[1]; } plan;

static void aside(const char* where, const char* path, wchar_t* out)
{
    char rel[PATH_MAX_ + 40];
    snprintf(rel, sizeof rel, ".sgpu/%s%s", where, path);
    full(rel, out);
}

static bool move_to(const wchar_t* from, const wchar_t* to) { return make_dirs(to) && MoveFileExW(from, to, MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH); }

/* the next line of a plan; *at moves on. 1: a line, 0: the end, -1: it isn't one */
static int plan_line(const char** at, char* kind, char path[PATH_MAX_])
{
    const char* l = *at;
    const char* e = strchr(l, '\n');
    if (!e) return -1;
    if (!strncmp(l, "end ", 4)) return 0;
    size_t n = (size_t)(e - l);
    if (n < 3 || n - 2 >= PATH_MAX_ || l[1] != ' ' || !strchr("rnd", l[0])) return -1;
    *kind = l[0];
    memcpy(path, l + 2, n - 2); path[n - 2] = 0;
    *at = e + 1;
    return allowed(path) ? 1 : -1;
}

static char* plan_read(const wchar_t* p, const char** lines)
{
    size_t n = 0;
    char* t = (char*)slurp(p, &n, MAX_LIST);
    if (!t) return NULL;
    const char* l = strncmp(t, "agpu exchange 1\n", 16) ? NULL : t + 16;
    uint32_t count = 0, want = 0;
    char kind, path[PATH_MAX_];
    int r = -1;
    for (const char* at = l; at && (r = plan_line(&at, &kind, path)) == 1; ) count++;
    const char* e = l ? strstr(l, "\nend ") : NULL;
    if (!l || r != 0 || !e || sscanf(e + 5, "%u", &want) != 1 || want != count) { free(t); return NULL; }
    *lines = l;
    return t;
}

/* back to what was: the list says what was done. from: where new files lie that were not put in place yet, or NULL */
static bool take_back(const char* lines, bool half)
{
    char kind, path[PATH_MAX_];
    bool ok = true;
    for (const char* at = lines; plan_line(&at, &kind, path) == 1; ) {
        wchar_t now[WP], was[WP], fresh[WP];
        full(path, now); aside("before/", path, was); aside("update/new/", path, fresh);
        if (!straight(now)) { ok = false; continue; }
        if (kind == 'n') { if (!half || !is_file(fresh, NULL, NULL)) DeleteFileW(now); }
        else if (is_file(was, NULL, NULL)) ok = move_to(was, now) && ok;
    }
    return ok;
}

static bool g_exchanged;               /* in this start */

/* 0: nothing to do, 1: done, -1: it didn't work, all is as it was */
static int exchange(void)
{
    wchar_t p[WP], q[WP], up[WP], bef[WP];
    const char* lines;
    aside("update/", "plan.txt", p); aside("update", "", up); aside("before", "", bef);
    if (!is_file(p, NULL, NULL)) return 0;
    char* t = plan_read(p, &lines);
    if (!t) { say("[warn] files: the exchange that was planned can't be read: left out\n"); remove_tree(up); return -1; }
    aside("update/", "begun", q);
    if (!is_file(q, NULL, NULL)) { remove_tree(bef); if (!write_whole(q, "1", 1)) { free(t); return -1; } }
    bool ok = true;
    uint32_t n = 0;
    const char* cut = getenv("SGPU_SHARE_CUT");              /* tests: the PC goes off after so many files */
    for (const char* at = lines; ok; n++) {
        char kind, path[PATH_MAX_];
        wchar_t now[WP], was[WP], fresh[WP];
        if (plan_line(&at, &kind, path) != 1) break;
        if (cut && (uint32_t)atoi(cut) == n) { say("[info] files: cut off after %u\n", n); fflush(stdout); TerminateProcess(GetCurrentProcess(), 99); }
        full(path, now); aside("before/", path, was); aside("update/new/", path, fresh);
        if (!straight(now) || !straight(was) || !straight(fresh)) { ok = false; break; }
        if (kind != 'n' && !is_file(was, NULL, NULL) && is_file(now, NULL, NULL) && (kind == 'd' || is_file(fresh, NULL, NULL))) ok = move_to(now, was);
        if (ok && kind != 'd') ok = is_file(fresh, NULL, NULL) ? move_to(fresh, now) : is_file(now, NULL, NULL);
        if (!ok) say("[warn] files: %s can't be exchanged (error %lu)\n", path, GetLastError());
    }
    if (ok) { aside("before/", "untested", q); write_whole(q, "1", 1); aside("before/", "plan.txt", q); ok = move_to(p, q); g_exchanged = ok; }      /* (from here on it is done) */
    else { take_back(lines, true); DeleteFileW(p); }
    free(t);
    remove_tree(up);
    say(ok ? "[info] files: %u exchanged; the version before is in .sgpu/before\n" : "[warn] files: the exchange was taken back, this is the version from before\n", n);
    return ok ? 1 : -1;
}

/* the version before the last exchange */
static bool go_back(void)
{
    wchar_t p[WP], bef[WP];
    const char* lines;
    aside("before/", "plan.txt", p); aside("before", "", bef);
    char* t = plan_read(p, &lines);
    if (!t) return false;
    bool ok = take_back(lines, false);
    free(t);
    if (ok) remove_tree(bef);
    return ok;
}

/* the last start with exchanged files never got as far as a picture (sh_frame takes the mark away) */
static void untested(void)
{
    wchar_t p[WP];
    aside("before/", "untested", p);
    if (!is_file(p, NULL, NULL)) return;
    DeleteFileW(p);
    show("Go back?", -1, "The last start with the host's files didn't get as far as a picture. Was it closed too early, or doesn't that version run here?\n\nThe version from before is still there.");
    if (ask("Try it again", "Go back")) write_whole(p, "1", 1);
    else if (go_back()) say("[info] files: the version before is back\n");
    window_away();
}

/* ------------------------------------------------------------------ the guest */

typedef struct fetch {
    SOCKET s;
    struct sockaddr_in to;
    uint32_t ip;
    char     who[20], host[33];
    uint64_t cookie, engine;
    uint8_t  id[32], pub[64];
    uint32_t len;
    double   rtt, rate, cap;            /* bytes a second, and no more than */
    int      state;                     /* asks for the next version: S_*, and which one that is about */
    uint32_t tag;
    bool     next, quiet;               /* quiet: they are playing, nothing is shown or asked */
} fetch;

static int hear(fetch* f, uint8_t* b, int cap, double wait)
{
    fd_set r;
    struct timeval tv = { (long)wait, (long)((wait - (long)wait) * 1e6) };
    FD_ZERO(&r); FD_SET(f->s, &r);
    if (select(0, &r, NULL, NULL, &tv) <= 0) return 0;
    struct sockaddr_in from;
    int fl = sizeof from;
    int n = recvfrom(f->s, (char*)b, cap, 0, (struct sockaddr*)&from, &fl);
    if (n < 8 || from.sin_addr.s_addr != f->to.sin_addr.s_addr || from.sin_port != f->to.sin_port || r32(b) != MAGIC || b[5] != 1) return 0;
    return n;
}

/* 2: (next) nothing new, 1: it answered, 0: nobody there who gives files, -1: somebody who isn't who they say, -2: stopped by the player */
static int greet(fetch* f, double patience)
{
    uint8_t m[HELLO_SIZE] = { 0 }, b[2048], nonce[16];
    double t0 = now_s(), last = -1, waited = 0;
    int n;
    if (!random_bytes(nonce, 16)) return 0;
    uint8_t* p = head(m, K_HELLO);
    memcpy(p, nonce, 16); w64(p + 16, SGPU_ENGINE_STAMP);
    if (f->next) { m[6] = 1; w32(m + 32, f->tag); m[36] = (uint8_t)f->state; }
    for (;;) {
        double t = now_s();
        if (!f->quiet && closed()) return -2;
        if (t - t0 > (waited > 0 && !f->quiet ? 40.0 : patience)) return 0;
        if (t - last > 0.25) { last = t; sendto(f->s, (const char*)m, sizeof m, 0, (struct sockaddr*)&f->to, sizeof f->to); }
        if (!(n = hear(f, b, sizeof b, 0.05)) || memcmp(b + 8, nonce, 16)) continue;
        if (b[4] == K_NONE) return 2;
        if (b[4] == K_WAIT) { if (!waited) { waited = t; if (!f->quiet) show("Asking the host", -1, "The host's game is taking in a change. This goes on as soon as it is ready."); } continue; }
        if (b[4] != K_WELCOME || n < 8 + 16 + 20 + 192) continue;
        const uint8_t* q = b + 24;
        uint8_t h[32];
        f->cookie = r64(q); f->engine = r64(q + 8); f->len = r32(q + 16); q += 20;
        memcpy(f->id, q, 32); memcpy(f->pub, q + 32, 64); memcpy(f->host, q + 160, 32); f->host[32] = 0;
        for (char* c = f->host; *c; c++) if ((unsigned char)*c < 32) *c = ' ';
        what_is_signed(nonce, f->id, f->len, f->engine, h);
        if (!signed_by(f->pub, h, q + 96) || !f->len || f->len > MAX_LIST) return -1;
        f->rtt = now_s() - last;
        return 1;
    }
}

/* the part of a guest that runs while they play: a thread that asks, the main thread that takes in */
static struct {
    HANDLE   thread;
    volatile LONG stop, step;           /* step: 0 nothing, 1 new code lies in place: take it in, 2 it was taken */
    volatile LONG state;                /* S_* */
    uint32_t tag;                       /* of the version that is about */
    volatile LONG outdated;             /* the host has another program, */
    char     newer[40];                 /* and is called this */
    char     address[64];
    bool     anew;                      /* that one needs a new start */
    double   tried;
    bool     refused;                   /* this host isn't known, or it can't be done here */
} G;

/* what is to be fetched: pieces, one after another over all files */
typedef struct want { uint32_t file; uint64_t size; uint8_t* mem; uint32_t first, pieces, got; } want;

/* Fetches n files into w[].mem and gives each to done() as soon as it is whole. 0: all there; 1: the host has something new;
   -1: the line is gone; -2: stopped by the player; -3: done() said no */
static int fetch_all(fetch* f, want* w, uint32_t n, int (*done)(void*, uint32_t), void* user, const char* title)
{
    uint32_t total = 0, next = 0, have = 0, at = 0, flying = 0, r = 0, sent = 0, lost = 0, came = 0;
    uint64_t bytes = 0, all = 0;
    for (uint32_t i = 0; i < n; i++) { w[i].first = total; w[i].pieces = (uint32_t)((w[i].size + PIECE - 1) / PIECE); w[i].got = 0; total += w[i].pieces; all += w[i].size; }
    /* when a piece was asked for last (ms, 0 = never, ~0 = it is here), and those on their way in the order they were asked */
    uint32_t* asked = calloc(total + 1, 4);
    uint32_t cap = 1u << 16, *ring = malloc(cap * 4), front = 0, back = 0;
    int result = 0;
    double t0 = now_s(), heard = t0, measured = t0, budget = 0, before = t0, shown = 0;
    if (!asked || !ring) { free(asked); free(ring); return -1; }
    for (uint32_t i = 0; i < n; i++) if (!w[i].pieces) { w[i].mem = calloc(1, 1); if (done(user, i)) { result = -3; goto out; } }
    while (have < total) {
        uint8_t m[22 + RUNS * 8], b[2048];
        double t = now_s();
        uint32_t ms = (uint32_t)((t - t0) * 1000.0) + 1;
        double late = f->rtt * 2.0 + 0.08;
        if (f->quiet ? G.stop : closed()) { result = -2; goto out; }
        if (t - heard > 12.0) { result = -1; goto out; }
        budget += (t - before) * f->rate;
        before = t;
        double most = f->rate * 0.05 > 64.0 * PIECE ? f->rate * 0.05 : 64.0 * PIECE;
        if (budget > most) budget = most;
        /* ask: first again for what didn't come, then for the next */
        while (budget >= PIECE) {
            uint32_t runs = 0, pieces = 0;
            uint8_t* p = head(m, K_GET);
            w64(p, f->cookie); w32(p + 8, r32(f->id));
            uint8_t* q = p + 14;
            while (runs < RUNS && pieces < PIECES && budget >= PIECE) {
                uint32_t g = ~0u;
                while (front != back && asked[ring[front % cap]] == ~0u) { front++; }
                if (front != back) {
                    uint32_t o = ring[front % cap];
                    if ((double)(ms - asked[o]) / 1000.0 > late) { g = o; front++; lost++; flying--; }
                }
                if (g == ~0u && next < total && flying < cap / 2 && (double)flying * PIECE < f->rate * (late + 0.05) + 256.0 * PIECE) g = next++;
                if (g == ~0u) break;
                /* which file it is in: mostly the one of the last piece */
                if (g < w[at].first || g >= w[at].first + w[at].pieces) {
                    uint32_t lo = 0, hi = n - 1;
                    while (lo < hi) { uint32_t mid = (lo + hi + 1) / 2; if (w[mid].first <= g) lo = mid; else hi = mid - 1; }
                    at = lo;
                }
                asked[g] = ms; ring[back++ % cap] = g; flying++; sent++; pieces++;
                budget -= PIECE;
                uint32_t k = g - w[at].first;
                if (runs && r16(q - 8) == w[at].file && r32(q - 6) + r16(q - 2) == k) { w16(q - 2, r16(q - 2) + 1); continue; }
                w16(q, w[at].file); w32(q + 2, k); w16(q + 6, 1);
                q += 8; runs++;
            }
            if (!runs) break;
            w16(p + 12, runs);
            sendto(f->s, (const char*)m, (int)(q - m), 0, (struct sockaddr*)&f->to, sizeof f->to);
        }
        int k = 0;
        for (int i = 0; i < 4096 && (k = hear(f, b, sizeof b, i ? 0.0 : 0.002)) > 0; i++) {
            if (b[4] == K_GONE && r32(b + 8) == r32(f->id)) { result = 1; goto out; }
            if (b[4] != K_DATA || k < 20 || r32(b + 8) != r32(f->id)) continue;
            uint32_t file = r16(b + 12), piece = r32(b + 14), len = r16(b + 18), i2 = r;
            if (i2 >= n || w[i2].file != file) { uint32_t lo = 0, hi = n; while (lo < hi) { uint32_t mid = (lo + hi) / 2; if (w[mid].file < file) lo = mid + 1; else hi = mid; } i2 = lo; }
            if (i2 >= n || w[i2].file != file || piece >= w[i2].pieces || (uint32_t)k != 20 + len) continue;
            uint64_t off = (uint64_t)piece * PIECE;
            if (len != (w[i2].size - off < PIECE ? (uint32_t)(w[i2].size - off) : PIECE)) continue;
            r = i2;
            uint32_t g = w[i2].first + piece;
            heard = t;
            if (!asked[g] || asked[g] == ~0u) continue;
            if (!w[i2].mem && !(w[i2].mem = malloc((size_t)w[i2].size + 1))) { result = -1; goto out; }
            double took = (double)((uint32_t)((now_s() - t0) * 1000.0) + 1 - asked[g]) / 1000.0;
            f->rtt = f->rtt * 0.97 + took * 0.03;
            memcpy(w[i2].mem + off, b + 20, len);
            asked[g] = ~0u; flying--; have++; came++; bytes += len;
            if (++w[i2].got == w[i2].pieces) { int no = done(user, i2); if (no) { result = -3; goto out; } }
        }
        /* faster while nothing is lost, slower when it is */
        if (t - measured > 0.2) {
            double share = sent ? (double)lost / (double)sent : 0.0;
            bool full_up = (double)came * PIECE > f->rate * 0.2 * 0.6;        /* (as fast as it was let) */
            if (share > 0.18) f->rate *= 0.75; else if (share < 0.03 && full_up) f->rate *= 1.3; else if (share < 0.13 && full_up) f->rate *= 1.08;
            if (f->rate < 60e3) f->rate = 60e3;
            if (f->rate > (f->cap > 0 ? f->cap : 11e6)) f->rate = f->cap > 0 ? f->cap : 11e6;
            sent = lost = came = 0; measured = t;
        }
        if (title && t - shown > 0.1) {
            double speed = (double)bytes / (t - t0 > 0.2 ? t - t0 : 0.2), left = ((double)all - (double)bytes) / (speed > 1 ? speed : 1);
            shown = t;
            show(title, (double)bytes / (double)(all ? all : 1), "%.1f of %.1f MB, %.1f MB a second\nabout %d s left\n\nClose this window to stop. What is here already need not be fetched again.", (double)bytes / 1048576.0, (double)all / 1048576.0, speed / 1048576.0, (int)(left + 1));
        }
    }
out:
    free(asked); free(ring);
    return result;
}

typedef struct take { const book* b; const uint32_t* index; want* w; const char* bad; } take;

static int list_done(void* user, uint32_t i) { (void)user; (void)i; return 0; }

static int file_done(void* user, uint32_t i)
{
    take* t = user;
    want* w = &t->w[i];
    const entry* e = &t->b->e[t->index[i]];
    uint8_t h[32];
    wchar_t p[WP];
    if (!sha_of(w->mem, (size_t)w->size, h) || memcmp(h, e->sha, 32)) { t->bad = e->path; return 1; }
    aside("update/new/", e->path, p);
    if (!straight(p) || !write_whole(p, w->mem, (size_t)w->size)) { t->bad = "the disk"; return 2; }
    free(w->mem);
    w->mem = NULL;
    return 0;
}

/* This host's key was accepted before? */
static bool trusted(const fetch* f, bool remember)
{
    char me[65], *list = calloc(1, 65536);
    uint8_t h[32];
    bool yes = false;
    if (!list || !sha_of(f->pub, 64, h)) { free(list); return false; }
    hex(h, 32, me);
    sv_read(L"trusted.txt", list, 65536 - 200);
    for (const char* l = list; *l && !yes; ) { yes = !strncmp(l, me, 64); l = strchr(l, '\n'); if (!l) break; l++; }
    if (!yes && remember) {
        size_t n = strlen(list);
        snprintf(list + n, 65536 - n, "%s %s %s\n", me, f->who, f->host);
        yes = sv_write(L"trusted.txt", list, strlen(list));
    }
    free(list);
    return yes;
}

/* what is different here from the host's list; mine: this copy's Code/ (all of that counts) */
typedef struct diff { uint32_t* index; want* w; uint32_t n, differ, gone; uint64_t bytes; bool must, anew; } diff;

/* "sgpu.sync.may_differ": files that may differ between two who play together (a line of news). When they are all that differs, nothing does */
static bool is_own(const char* path)
{
    size_t n = strlen(path);
    for (const char* l = g_own; *l; ) {
        size_t k = strcspn(l, "\r\n");
        if (k == n && !strncmp(l, path, n)) return true;
        l += k; l += strspn(l, "\r\n");
    }
    return false;
}

static bool compare(const book* b, book* mine, diff* d)
{
    uint32_t own = 0;
    memset(d, 0, sizeof *d);
    d->index = malloc((b->n + 1) * 4); d->w = calloc(b->n + 1, sizeof *d->w);
    if (!d->index || !d->w) { free(d->index); free(d->w); return false; }
    for (uint32_t i = 0; i < b->n; i++) {
        const entry* e = &b->e[i];
        wchar_t p[WP], q[WP];
        uint64_t size;
        uint8_t h[32];
        full(e->path, p); aside("update/new/", e->path, q);
        if (is_file(p, &size, NULL) && size == e->size && sha_file(p, h) && !memcmp(h, e->sha, 32)) {
            if (straight(q)) DeleteFileW(q);                     /* (another version of it, from a try before) */
            continue;
        }
        d->differ++;
        if (is_own(e->path) && is_file(p, &size, NULL)) own++;
        bool code = !strncmp(e->path, "Code/", 5);
        if (!strchr(e->path, '/') || code) d->must = true;
        if (!code && strncmp(e->path, ".sgpu/", 6)) d->anew = true;
        if (straight(q) && is_file(q, &size, NULL) && size == e->size && sha_file(q, h) && !memcmp(h, e->sha, 32)) continue;      /* (from a try before) */
        d->index[d->n] = i; d->w[d->n].file = i; d->w[d->n].size = e->size; d->bytes += e->size; d->n++;
    }
    gather(mine, "Code");
    for (uint32_t i = 0; i < mine->n; i++) if (!book_find(b, mine->e[i].path)) { d->gone++; d->must = true; }
    if (d->differ == own && !d->gone) { d->differ = d->n = 0; d->bytes = 0; d->must = d->anew = false; }
    return true;
}

/* all that came is to be put in place, and code the host doesn't have goes */
static bool make_plan(const book* b, const book* mine)
{
    size_t cap = 200 + (size_t)(b->n + mine->n + 1) * (PATH_MAX_ + 4), at;
    char* text = malloc(cap);
    uint32_t lines = 0;
    wchar_t p[WP], q[WP];
    if (!text) return false;
    at = (size_t)snprintf(text, cap, "agpu exchange 1\n");
    for (uint32_t i = 0; i < b->n; i++) {
        aside("update/new/", b->e[i].path, p);
        if (!is_file(p, NULL, NULL)) continue;
        full(b->e[i].path, p);
        at += (size_t)snprintf(text + at, cap - at, "%c %s\n", is_file(p, NULL, NULL) ? 'r' : 'n', b->e[i].path);
        lines++;
    }
    for (uint32_t i = 0; i < mine->n; i++) if (!book_find(b, mine->e[i].path)) { at += (size_t)snprintf(text + at, cap - at, "d %s\n", mine->e[i].path); lines++; }
    at += (size_t)snprintf(text + at, cap - at, "end %u\n", lines);
    aside("update/", "plan.new", p); aside("update/", "plan.txt", q);
    bool ok = write_whole(p, text, at) && move_to(p, q);
    free(text);
    return ok;
}

/* ---- another program at the host */

/* the updater this program was started with, as a full path; false: there is none */
static bool updater(wchar_t out[WP])
{
    int n = 0;
    wchar_t** v = CommandLineToArgvW(GetCommandLineW(), &n), full[WP] = L"";
    out[0] = 0;
    for (int i = 1; v && i + 1 < n; i++) if (!wcscmp(v[i], L"--updater")) { if (!GetFullPathNameW(v[i + 1], WP, full, NULL)) full[0] = 0; break; }
    if (v) LocalFree(v);
    const wchar_t* dot = wcsrchr(full, L'.');
    DWORD a = full[0] ? GetFileAttributesW(full) : INVALID_FILE_ATTRIBUTES;
    if (a == INVALID_FILE_ATTRIBUTES || (a & FILE_ATTRIBUTE_DIRECTORY) || !dot || (_wcsicmp(dot, L".bat") && _wcsicmp(dot, L".cmd") && _wcsicmp(dot, L".exe")) || wcschr(full, L'"') || wcschr(full, L'%')) return false;
    /* (not in the folder the host's files go into) */
    size_t k = wcslen(g_root);
    if (k && !_wcsnicmp(full, g_root, k) && (full[k] == L'\\' || g_root[k - 1] == L'\\')) return false;
    wcscpy(out, full);
    return true;
}

/* true: the updater runs, this program has to end */
static bool update_program(const char* who)
{
    wchar_t file[WP], line[WP * 2 + 80], dir[WP], system[MAX_PATH], times[80];
    const char* before = getenv("SGPU_UPDATED");
    unsigned long long t[2] = { 0, 0 }, now = GetTickCount64();
    if (!updater(file)) return false;
    if (before) sscanf(before, "%llu %llu", &t[0], &t[1]);
    if (t[1] && now >= t[1] && now - t[1] < 300000) { say("[warn] files: updated twice, and the programs are still not the same\n"); return false; }
    say("[info] files: the host has another build of the engine: the updater\n");
    show("Updating...", -1, "%s has a newer version of the game's program. This one closes now, gets it, and comes back by itself.", who);
    _snwprintf(times, 80, L"%llu %llu", now, t[0]);
    SetEnvironmentVariableW(L"SGPU_UPDATED", times);
    wcscpy(dir, file);
    *wcsrchr(dir, L'\\') = 0;
    bool bat = _wcsicmp(wcsrchr(file, L'.'), L".exe") != 0;
    UINT n = GetSystemDirectoryW(system, MAX_PATH - 10);
    if (!n || n >= MAX_PATH - 10) return false;
    wcscat(system, L"\\cmd.exe");
    if (bat) _snwprintf(line, WP * 2 + 80, L"\"%ls\" /d /c \"\"%ls\"\"", system, file); else _snwprintf(line, WP * 2 + 80, L"\"%ls\"", file);
    if (getenv("SGPU_SHARE_DRY")) { say("[info] files: would start: %ls\n", line); window_away(); return true; }
    for (double t0 = now_s(); now_s() - t0 < 1.5 && !closed(); ) Sleep(30);
    STARTUPINFOW si = { sizeof si };
    PROCESS_INFORMATION pi;
    fflush(stdout);
    BOOL ok = CreateProcessW(bat ? system : file, line, NULL, NULL, FALSE, CREATE_NEW_CONSOLE, NULL, dir, &si, &pi);
    if (ok) { CloseHandle(pi.hThread); CloseHandle(pi.hProcess); } else say("[warn] files: the updater can't be started (%lu)\n", GetLastError());
    window_away();
    return ok;
}

/* --sign and --verify: a file's SHA-256 under the host's key, for an updater. FILE.sig: the key and the signature, in hexadecimal */
static bool update_hash(const char* file, uint8_t out[32], wchar_t sig[WP])
{
    wchar_t p[WP];
    uint8_t m[13 + 32] = "agpu update 1";
    size_t n = 0;
    if (!MultiByteToWideChar(CP_UTF8, 0, file, -1, p, WP - 8)) return false;
    _snwprintf(sig, WP, L"%ls.sig", p);
    uint8_t* b = slurp(p, &n, 64u << 20);
    bool ok = b && n && sha_of(b, n, m + 13);
    free(b);
    return ok && sha_of(m, sizeof m, out);
}
int sh_sign(const char* file)
{
    uint8_t h[32], s[64];
    char text[270];
    wchar_t sig[WP];
    ULONG n = 0;
    if (!update_hash(file, h, sig)) { say("[warn] sign: %s can't be read\n", file); return 1; }
    if (!own_key() || BCryptSignHash(g_key, NULL, h, 32, s, 64, &n, 0) != 0 || n != 64) { say("[warn] sign: no key\n"); return 1; }
    hex(g_pub, 64, text); text[128] = ' '; hex(s, 64, text + 129); strcat(text, "\n");
    if (!write_whole(sig, text, strlen(text))) { say("[warn] sign: the signature can't be written\n"); return 1; }
    return 0;
}
int sh_verify(const char* file)
{
    uint8_t h[32], s[64];
    wchar_t sig[WP];
    size_t n = 0;
    fetch f = { 0 };
    if (!update_hash(file, h, sig)) { say("[warn] verify: %s can't be read\n", file); return 1; }
    char* t = (char*)slurp(sig, &n, 400);
    bool ok = t && n >= 257 && t[128] == ' ' && unhex(t, f.pub, 64) && unhex(t + 129, s, 64) && signed_by(f.pub, h, s);
    free(t);
    if (!ok) { say("[warn] verify: the signature is missing or wrong\n"); return 1; }
    if (!trusted(&f, false)) { say("[info] verify: signed rightly, by a PC nobody has said yes to here\n"); return 3; }
    say("[info] verify: right\n");
    return 0;
}

/* true: this start may join. false: it can't, or the player doesn't want to */
static bool bring(fetch* f, const char* game)
{
    char title[96];
    uint32_t* index = NULL;
    want* w = NULL;
    book* b = NULL;
    bool join = false;
    const char* why = "";
    if (!g_workshop && f->engine != (uint64_t)SGPU_ENGINE_STAMP && update_program(f->host[0] ? f->host : f->who)) {
        if (getenv("SGPU_SHARE_DRY")) return false;
        ExitProcess(0);
    }
    for (int round = 0; round < 4; round++) {
        /* the list */
        want l = { THE_LIST, f->len, NULL, 0, 0, 0 };
        uint8_t h[32];
        show("Asking the host", -1, "%s has the game. Comparing the files...", f->host[0] ? f->host : f->who);
        int r = fetch_all(f, &l, 1, list_done, NULL, NULL);
        if (r == 1) { free(l.mem); l.mem = NULL; if (greet(f, 4.0) == 1) continue; r = -1; }
        if (r || !sha_of(l.mem, f->len, h) || memcmp(h, f->id, 32)) { free(l.mem); if (r == -2) goto out; why = "The host's list of files didn't arrive whole. Please try again."; goto tell; }
        b = book_read((const char*)l.mem, f->len, &why);
        free(l.mem);
        if (!b) {
            show("The host's files were not taken", -1, "What the host offers was refused: %s.\n\nNothing was changed. The game starts without joining.", why);
            say("[warn] files: refused: %s\n", why);
            ask("Understood", NULL);
            goto out;
        }
        /* what is missing here */
        diff d;
        book* mine = calloc(1, sizeof *mine);
        if (!mine) goto out;
        if (!compare(b, mine, &d)) { book_free(mine); goto out; }
        free(index); free(w);
        index = d.index; w = d.w;
        uint32_t n = d.n, differ = d.differ, gone = d.gone;
        uint64_t bytes = d.bytes;
        bool must = d.must;
        if (!differ && !gone) {
            book_free(mine);
            join = true;
            if (g_workshop || f->engine != (uint64_t)SGPU_ENGINE_STAMP || trusted(f, false)) goto out;
            show("Take changes while you play?", -1, "%s (%s) has the same version of %s as you.\n\nWhen it changes while you play together, may the new one come over by itself? It contains program code that will run on your PC. Say yes only if you know and trust the person who hosts.\n\n"
                 "You are asked once for this PC. With no you play together as ever.", f->host[0] ? f->host : "The host", f->who, game);
            if (ask("Yes", "No")) trusted(f, true);
            goto out;
        }
        say("[info] files: %u differ from the host's, %u to fetch (%.1f MB), %u to go\n", differ, n, (double)bytes / 1048576.0, gone);
        if (g_workshop) {
            book_free(mine);
            say("[warn] files: this copy is worked on (compilers or git): it isn't changed\n");
            if (!must) { join = true; goto out; }
            why = "The host has another version, and something is changed in this copy that isn't committed yet, so nothing in it was touched.\n\nClose the game, commit your changes, bring this copy up to date and start it again.";
            goto tell;
        }
        if (f->engine != (uint64_t)SGPU_ENGINE_STAMP) {
            book_free(mine);
            say("[warn] files: the host has another build of the engine\n");
            if (!must) { join = true; goto out; }
            why = getenv("SGPU_UPDATED") ? "The host has another build of the program, and updating didn't make them the same. Ask the host whether they have started the newest one; then start again." : "The host has another build of the engine (sgpu.dll). That doesn't go over the line: you need the host's new zip.";
            goto tell;
        }
        ULARGE_INTEGER room;
        if (GetDiskFreeSpaceExW(g_root, &room, NULL, NULL) && room.QuadPart < bytes * 2 + (64ull << 20)) { book_free(mine); why = "There is too little room on this disk."; goto tell; }
        if (!trusted(f, false)) {
            show("Get the host's version?", -1, "%s (%s) has another version of %s. To play together, this copy has to become the same: %u files, %.1f MB.\n\nAmong them is program code that will run on your PC. Say yes only if you know and trust the person who hosts.\n\n"
                 "You are asked once for this PC. The version you have now is kept.", f->host[0] ? f->host : "The host", f->who, game, differ + gone, (double)bytes / 1048576.0);
            if (!ask("Yes, get it", "No")) {
                book_free(mine);
                say("[info] files: declined by the player\n");
                join = !must;
                if (!must) goto out;
                show("Not joined", -1, "Without the host's files you can't play together: the versions differ. Nothing was changed.\n\nThe game starts without joining.");
                ask("Understood", NULL);
                goto out;
            }
            trusted(f, true);
        }
        snprintf(title, sizeof title, "Getting %s from %s", game, f->host[0] ? f->host : f->who);
        take t = { b, index, w, NULL };
        double t0 = now_s();
        r = fetch_all(f, w, n, file_done, &t, title);
        for (uint32_t i = 0; i < n; i++) { free(w[i].mem); w[i].mem = NULL; }
        if (r == -3 && strcmp(t.bad, "the disk")) { say("[warn] files: %s is not what the list says: asking again\n", t.bad); r = 1; }
        if (r == 1) { book_free(mine); mine = NULL; book_free(b); b = NULL; why = "The host's files keep changing. Please try again in a moment."; if (round == 3) goto tell; Sleep(700); if (greet(f, 6.0) == 1) continue; r = -1; }
        if (r) {
            book_free(mine);
            say("[warn] files: not all came (%d)\n", r);
            if (r == -2) goto out;
            why = r == -3 ? "The files can't be written to this disk." : "The line to the host was cut. What came is kept: joining again goes on from there.";
            goto tell;
        }
        say("[info] files: %u files, %.1f MB in %.1f s\n", n, (double)bytes / 1048576.0, now_s() - t0);
        /* the plan: from here on it is to be done */
        bool ok = make_plan(b, mine);
        book_free(mine);
        show(title, 1.0, "Putting the files in place...");
        if (!ok || exchange() != 1) { why = "The files couldn't be exchanged (is another copy of the game running?). It is as it was before."; goto tell; }
        join = true;
        goto out;
    }
    why = "The host's files keep changing. Please try again in a moment.";
tell:
    say("[warn] files: %s\n", why);
    show("Not joined", -1, "%s\n\nThe game starts without joining.", why);
    ask("Understood", NULL);
out:
    book_free(b);
    free(index); free(w);
    return join;
}

/* ------------------------------------------------------------------ outside */

static bool configure(const char* project, bool workshop, bool headless)
{
    wchar_t p[WP], *c;
    size_t n = 0;
    char game[128];
    const char* on = getenv("SGPU_SHARE");
    g_on = false; g_headless = headless; g_workshop = workshop;
    if ((on && on[0] == '0') || (headless && !(on && on[0] == '1'))) return false;
    if (!MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, project && project[0] ? project : ".", -1, p, WP)) MultiByteToWideChar(CP_ACP, 0, project, -1, p, WP);
    if (!GetFullPathNameW(p, WP - 300, g_root, NULL)) return false;
    n = wcslen(g_root);
    wchar_t json[WP];
    if (n > 5 && !_wcsicmp(g_root + n - 5, L".json")) { wcscpy(json, g_root); if ((c = wcsrchr(g_root, L'\\')) != NULL) *c = 0; }
    else { while (n > 3 && (g_root[n - 1] == L'\\' || g_root[n - 1] == L'.')) g_root[--n] = 0; _snwprintf(json, WP, L"%ls\\project.json", g_root); }
    char* text = (char*)slurp(json, &n, 1u << 20);
    if (!text) return false;
    g_folders[0] = g_files[0] = 0;
    sg_json_value(text, "sgpu.sync.folders", g_folders, sizeof g_folders);
    sg_json_value(text, "sgpu.sync.files", g_files, sizeof g_files);
    if (sg_json_value(text, "sgpu.sync.may_differ", g_own, sizeof g_own) <= 0) g_own[0] = 0;
    if (sg_json_value(text, "sgpu.net.port", game, sizeof game) > 0 && atoi(game) > 0) g_port = atoi(game);
    if (sg_json_value(text, "info.name", game, sizeof game) <= 0) snprintf(game, sizeof game, "the game");
    game[strcspn(game, ",\r\n")] = 0;                    /* "My Game, together 3" */
    snprintf(H.game_name, sizeof H.game_name, "%.60s", game);
    free(text);
    if (!g_workshop) { full(".git", p); g_workshop = GetFileAttributesW(p) != INVALID_FILE_ATTRIBUTES; }
    /* a git folder one only plays from: whoever starts it has looked that nothing of their own is changed in it, and says so. Then a host may bring it up to
       date like any other copy, before and while they play (the next `git checkout .` puts back what git knows) */
    const char* play = getenv("SGPU_PLAY_COPY");
    if (play && play[0] == '1') g_workshop = false;
    return g_on = g_folders[0] || g_files[0];
}

/* the start before was a new one because it was turned away: not again and again */
static bool just_did(void) { const char* v = getenv("SGPU_SHARE_ANEW"); return v && GetTickCount64() - strtoull(v, NULL, 10) < 120000; }

bool sh_anew(void) { return just_did(); }

/* The first word with the host. When everybody starts anew, a guest may be up before the host's old program is gone: that one would give the files of before and
 * then cut the line. So a guest waits for the list that was announced, or for any at all once the host was silent for a moment (its old program is gone). */
static int greet_anew(fetch* f)
{
    const char* v = getenv("SGPU_SHARE_WANT");
    uint32_t want = v ? (uint32_t)strtoul(v, NULL, 16) : 0;
    double t0 = now_s();
    bool gone = false;
    if (!want || !just_did()) return greet(f, 6.0);
    say("[info] files: waiting for the host's new start\n");
    for (;;) {
        show("The host starts anew", -1, "Both of you get the new version. This goes on by itself as soon as the host is back.");
        int r = greet(f, 1.5);
        if (r == 0) gone = true;
        if (r < 0 || (r == 1 && (gone || r32(f->id) == want)) || now_s() - t0 > 100.0) return r;
        if (r) Sleep(300);
    }
}

/* Nobody answers: the game there isn't open yet. Better to wait here and say so than to stand alone in a game that says nothing. The button goes on as before: into the
 * game, which keeps trying by itself. Whoever closes the window wants no game at all (-2). */
static bool g_ended;                    /* the player closed the window that asks for the host */

static int wait_for_host(fetch* f)
{
    if (g_headless) return 0;
    say("[info] files: %s doesn't answer yet: waiting\n", f->who);
    show("Waiting for the host", -1, "The game at %s isn't open for others yet.\n\nThis goes on by itself as soon as \"Host a game\" is pressed there. Close this window to end the game.", f->who);
    EnterCriticalSection(&W.lock);
    wcscpy(W.yes, L"Don't wait");
    W.no[0] = 0;
    LeaveCriticalSection(&W.lock);
    InterlockedExchange(&W.answer, 0);
    InterlockedExchange(&W.asks, 1);
    if (W.hwnd) InvalidateRect(W.hwnd, NULL, FALSE);
    int r = 0;
    while (W.hwnd && !W.answer && !r) { r = greet(f, 1.0); if (r == -2 || r == 2) r = 0; }
    if (W.answer == 2 && !r) r = -2;
    InterlockedExchange(&W.asks, 0);
    InterlockedExchange(&W.answer, 0);
    if (W.hwnd) InvalidateRect(W.hwnd, NULL, FALSE);
    return r;
}

bool sh_before_load(const char* project, const char* join, bool workshop, bool headless)
{
    if (!configure(project, workshop, headless)) return true;
    if (!g_workshop) { untested(); exchange(); }
    if (!join || !join[0]) return true;

    /* whom to ask: an address, one of our codes, or a name */
    char host[256], address[64];
    uint16_t port = 0;
    int at_port = g_port;
    WSADATA wsa;
    fetch f = { 0 };
    snprintf(host, sizeof host, "%s", join);
    if (sg_net_code_decode(host, address, &port)) { snprintf(host, sizeof host, "%s", address); if (port) at_port = port; }
    else { char* c = strrchr(host, ':'); if (c && strchr(host, ':') == c && atoi(c + 1) > 0) { at_port = atoi(c + 1); *c = 0; } }
    if (WSAStartup(MAKEWORD(2, 2), &wsa)) return true;
    struct addrinfo want_v4 = { .ai_family = AF_INET, .ai_socktype = SOCK_DGRAM }, *found = NULL;
    bool ok = true;
    if (getaddrinfo(host, NULL, &want_v4, &found) != 0 || !found) return true;                 /* (a room on Steam, or nobody: as ever) */
    f.to = *(struct sockaddr_in*)found->ai_addr;
    freeaddrinfo(found);
    f.to.sin_port = htons((u_short)at_port);
    f.ip = ntohl(f.to.sin_addr.s_addr);
    ip_text(f.ip, f.who);
    if (!near_by(f.ip)) { say("[info] files: %s is neither on Tailscale nor in a private network: nothing is asked of it\n", f.who); return true; }
    f.s = socket(AF_INET, SOCK_DGRAM, 0);
    if (f.s == INVALID_SOCKET) return true;
    int big = 4 << 20;
    setsockopt(f.s, SOL_SOCKET, SO_RCVBUF, (const char*)&big, sizeof big);
    f.rate = 1.5e6;
    show("Asking the host", -1, "Looking for %s...", f.who);
    int r = greet_anew(&f);
    if (r == 0) r = wait_for_host(&f);
    if (r == 1) { f.rate = 1.5e6; ok = bring(&f, H.game_name); }
    else if (r == -2) {
        say("[info] files: closed while asking for the host: the game ends\n");
        g_ended = true;
        ok = false;
    }
    else if (r == -1) {
        say("[warn] files: the answer of %s isn't signed rightly\n", f.who);
        show("Not joined", -1, "The answer from %s was not in order: it isn't the PC it says it is, or the line is faulty.\n\nThe game starts without joining.", f.who);
        ask("Understood", NULL);
        ok = false;
    } else if (r == 0) say("[info] files: %s doesn't answer (not hosting yet, an older version, or its firewall lets no UDP %d through): joining as it is\n", f.who, at_port);
    closesocket(f.s);
    window_away();
    return ok;
}

bool sh_ended(void) { return g_ended; }

bool sh_load_failed(void)
{
    if (!g_on || !g_exchanged || g_workshop) return false;
    g_exchanged = false;
    bool back = go_back();
    say(back ? "[warn] files: what the host gave doesn't start here: the version before is back\n" : "[warn] files: the version before can't be put back\n");
    return back;
}

/* this program once more: joining `join`, or hosting on `port`, in place of whatever it did before */
static bool start_anew(const char* join, int port)
{
    int n = 0;
    wchar_t** v = CommandLineToArgvW(GetCommandLineW(), &n);
    wchar_t* line = calloc(32768, sizeof *line);
    wchar_t exe[WP], a[128];
    if (!v || !line || !GetModuleFileNameW(NULL, exe, WP)) { free(line); return false; }
    size_t at = (size_t)_snwprintf(line, 32000, L"\"%ls\"", exe);
    for (int i = 1; i < n && at < 30000; i++) {
        if (!wcscmp(v[i], L"--join") || !wcscmp(v[i], L"+connect_lobby")) { i++; continue; }
        if (!wcscmp(v[i], L"--host")) { if (i + 1 < n && v[i + 1][0] >= L'0' && v[i + 1][0] <= L'9') i++; continue; }
        size_t k = wcslen(v[i]);
        bool slash = k && v[i][k - 1] == L'\\';
        at += (size_t)_snwprintf(line + at, 32000 - at, L" \"%ls%ls\"", v[i], slash ? L"\\" : L"");
    }
    LocalFree(v);
    if (join) { MultiByteToWideChar(CP_UTF8, 0, join, -1, a, 128); _snwprintf(line + at, 32000 - at, L" --join \"%ls\"", a); }
    else _snwprintf(line + at, 32000 - at, L" --host %d", port);
    _snwprintf(a, 128, L"%llu", (unsigned long long)GetTickCount64());
    SetEnvironmentVariableW(L"SGPU_SHARE_ANEW", a);
    _snwprintf(a, 128, L"%08x", H.anew_tag);
    SetEnvironmentVariableW(L"SGPU_SHARE_WANT", join && H.anew_tag ? a : NULL);
    STARTUPINFOW si = { sizeof si };
    PROCESS_INFORMATION pi;
    if (getenv("SGPU_SHARE_DRY")) { say("[info] files: would start: %ls\n", line); free(line); return true; }      /* (tests) */
    fflush(stdout);
    BOOL ok = CreateProcessW(exe, line, NULL, NULL, TRUE, 0, NULL, NULL, &si, &pi);
    free(line);
    if (ok) { CloseHandle(pi.hThread); CloseHandle(pi.hProcess); }
    return ok;
}

/* the picture stands for good (main.c, stuck_anew): the same command line once more, a guest to the host it was with. The log is a new one, for this one tells of the freeze. Called from the watcher's thread */
static volatile LONG g_is_guest;
bool sh_once_more(void)
{
    static wchar_t line[32768], a[128];
    static char to[64];
    wchar_t exe[WP];
    if (!GetModuleFileNameW(NULL, exe, WP)) return false;
    snprintf(to, sizeof to, "%s", g_is_guest ? G.address : "");
    wcsncpy(line, GetCommandLineW(), 32000);
    if (to[0] && !wcsstr(line, L"--join") && !wcsstr(line, L"+connect_lobby")) { MultiByteToWideChar(CP_UTF8, 0, to, -1, a, 128); size_t at = wcslen(line); _snwprintf(line + at, 32700 - at, L" --join \"%ls\"", a); }
    _snwprintf(a, 128, L"%llu", (unsigned long long)GetTickCount64());
    SetEnvironmentVariableW(L"SGPU_SHARE_ANEW", a);        /* (it waits until this one is gone) */
    STARTUPINFOW si = { sizeof si };
    PROCESS_INFORMATION pi;
    if (!CreateProcessW(exe, line, NULL, NULL, FALSE, 0, NULL, NULL, &si, &pi)) return false;
    CloseHandle(pi.hThread); CloseHandle(pi.hProcess);
    return true;
}

/* ---- a guest while they play: its thread */

static void reach(fetch* f, const char* address)
{
    char host[64];
    snprintf(host, sizeof host, "%s", address);
    char* c = strrchr(host, ':');
    int port = c ? atoi(c + 1) : g_port;
    if (c) *c = 0;
    f->to.sin_family = AF_INET;
    f->to.sin_port = htons((u_short)port);
    f->to.sin_addr.s_addr = inet_addr(host);
    f->ip = ntohl(f->to.sin_addr.s_addr);
    ip_text(f->ip, f->who);
}

/* one new version: S_READY / S_BUILDING when its files are here, S_CANNOT, or -1: once more */
static int get_next(fetch* f, bool* anew)
{
    want l = { THE_LIST, f->len, NULL, 0, 0, 0 };
    const char* why = "";
    uint8_t h[32];
    int r = fetch_all(f, &l, 1, list_done, NULL, NULL), result = -1;
    if (r || !sha_of(l.mem, f->len, h) || memcmp(h, f->id, 32)) { say("[info] files: the new list didn't come whole (%d): once more\n", r); free(l.mem); return -1; }
    book *b = book_read((const char*)l.mem, f->len, &why), *mine = calloc(1, sizeof *mine);
    free(l.mem);
    if (!b) say("[warn] files: the new version was refused: %s\n", why);
    diff d = { 0 };
    if (!b || !mine || !compare(b, mine, &d)) { book_free(b); book_free(mine); return S_CANNOT; }
    say("[info] files: a new version: %u files, %.1f MB to fetch while we play%s\n", d.differ + d.gone, (double)d.bytes / 1048576.0, d.anew ? ", for a new start in the camp" : "");
    take t = { b, d.index, d.w, NULL };
    double t0 = now_s();
    f->rate = 200e3;
    r = d.n ? fetch_all(f, d.w, d.n, file_done, &t, NULL) : 0;
    for (uint32_t i = 0; i < d.n; i++) free(d.w[i].mem);
    if (!r) {
        say("[info] files: %.1f MB in %.1f s\n", (double)d.bytes / 1048576.0, now_s() - t0);
        *anew = d.anew;
        if (!d.differ && !d.gone) result = d.anew ? S_READY : S_BUILDING;                         /* (all of it was here already) */
        else if (!make_plan(b, mine)) result = S_CANNOT;
        else result = d.anew ? S_READY : exchange() == 1 ? S_BUILDING : S_CANNOT;
    } else if (r == -3 && t.bad && !strcmp(t.bad, "the disk")) result = S_CANNOT;
    free(d.index); free(d.w);
    book_free(b); book_free(mine);
    return result;
}

static DWORD WINAPI guest_thread(void* unused)
{
    fetch f = { 0 };
    uint32_t cannot = 0;
    (void)unused;
    reach(&f, G.address);
    f.s = socket(AF_INET, SOCK_DGRAM, 0);
    if (f.s == INVALID_SOCKET || !near_by(f.ip)) { say("[info] files: nothing comes over while we play: %s is neither on Tailscale nor in a private network\n", G.address); G.refused = true; return 0; }
    say("[info] files: changes of %s come over while we play\n", f.who);
    int big = 1 << 20;
    setsockopt(f.s, SOL_SOCKET, SO_RCVBUF, (const char*)&big, sizeof big);
    f.quiet = true;
    f.cap = 600e3;                       /* (they are playing on the same line) */
    f.rtt = 0.1;
    /* "Anything new?" is answered with no more than a no, and that says nothing about who answers: the host may have been started anew meanwhile, with another
       program. So at first, and every fifteen seconds, the whole greeting: its list, its program, its signature */
    double whole = -1e9;
    while (!G.stop) {
        f.state = (int)G.state; f.tag = G.tag;
        f.next = now_s() - whole < 15.0;
        int r = greet(&f, 1.5);
        if (r == 1 && !f.next && f.engine == (uint64_t)SGPU_ENGINE_STAMP && trusted(&f, false)) { whole = now_s(); continue; }
        if (r == 1) {
            uint32_t tag = r32(f.id);
            if (f.engine != (uint64_t)SGPU_ENGINE_STAMP && trusted(&f, false)) { snprintf(G.newer, sizeof G.newer, "%s", f.host[0] ? f.host : f.who); InterlockedExchange(&G.outdated, 1); }
            if (f.engine != (uint64_t)SGPU_ENGINE_STAMP || !trusted(&f, false)) { say("[info] files: %s\n", f.engine != (uint64_t)SGPU_ENGINE_STAMP ? "the host has another build of the engine: nothing comes over" : "this host may not send changes (you were not asked, or said no)"); G.refused = true; break; }
            if (tag != G.tag && tag != cannot) {
                bool anew = false;
                G.tag = tag;
                InterlockedExchange(&G.step, 0);
                InterlockedExchange(&G.state, S_FETCHING);
                int got = get_next(&f, &anew);
                if (got < 0) { G.tag = 0; InterlockedExchange(&G.state, S_NOTHING); }
                else {
                    G.anew = anew;
                    if (got == S_CANNOT) cannot = tag;
                    if (got == S_BUILDING) InterlockedExchange(&G.step, 1);          /* the main thread takes it in */
                    InterlockedExchange(&G.state, got);
                }
            }
        }
        for (int i = 0; i < 10 && !G.stop; i++) Sleep(100);
    }
    closesocket(f.s);
    return 0;
}

static void guest_stop(bool wait)
{
    if (!G.thread) return;
    InterlockedExchange(&G.stop, 1);
    if (WaitForSingleObject(G.thread, wait ? 4000 : 0) != WAIT_OBJECT_0) return;
    CloseHandle(G.thread);
    G.thread = NULL;
    G.stop = 0;
}

static void guest_frame(sg_game* game, const sg_net_info* i, double t)
{
    bool on = i->state == SG_NET_STATE_CONNECTED;
    if (!on) G.refused = false;          /* (whoever comes back may be another one) */
    if (!on || (G.thread && G.stop)) guest_stop(false);
    else if (!G.thread && !G.refused && t - G.tried > 2.0 && i->address[0]) {
        G.tried = t;
        if (g_workshop) { G.refused = true; say("[info] files: this copy is worked on: the host's changes don't come over\n"); return; }
        snprintf(G.address, sizeof G.address, "%s", i->address);
        G.thread = CreateThread(NULL, 1u << 20, guest_thread, NULL, 0, NULL);
        if (G.thread) SetThreadPriority(G.thread, THREAD_PRIORITY_BELOW_NORMAL);
    }
    if (G.step == 1) { InterlockedExchange(&G.step, 2); sg_code_hold(game, 1); sg_code_take(game); }
    else if (G.step == 2 && G.state == S_BUILDING) {
        char error[1024];
        int s = sg_code_state(game, error, sizeof error);
        if (s == SG_CODE_READY || s == SG_CODE_READY_ANEW) { say("[info] files: the new version is ready here\n"); InterlockedExchange(&G.state, S_READY); }
        else if (s == SG_CODE_BROKEN || s == SG_CODE_SAME) {
            say("[warn] files: the new version can't be used here, the one before stays:\n%s\n", error);
            InterlockedExchange(&G.step, 0);
            InterlockedExchange(&G.state, S_CANNOT);
            go_back();
        }
    }
    signal_set(game, 243, G.state == S_FETCHING || G.state == S_BUILDING || G.state == S_READY);
    signal_set(game, 244, G.state == S_READY);
    signal_set(game, 245, G.anew && G.state == S_READY);
}

/* ---- the host while they play */

static void word(sg_game* game, uint8_t what, const uint8_t id[32])
{
    uint8_t m[8] = { SH_MESSAGES + 1, what };
    memcpy(m + 4, id, 4);
    sg_net_app_send(game, -1, m, sizeof m);
}

static bool host_frame(sg_game* game, const sg_net_info* i, double t)
{
    int guests = 0, ready = 0;
    char error[2048];
    for (uint32_t s = 1; s < 8; s++) { sg_net_player_info p = { .size = sizeof p }; if (sg_net_player_info_get(game, s, &p) == SG_OK && p.connected) guests++; }
    if (H.said_anew > 0) {                                     /* the word is on its way: a moment, then this one too */
        if (t < H.said_anew) return false;
        const char* c = strrchr(i->address, ':');
        return start_anew(NULL, c ? atoi(c + 1) : g_port);
    }
    int code = sg_code_state(game, error, sizeof error);
    if (guests != H.guests) {
        H.guests = guests;
        sg_code_hold(game, guests > 0);
        if (!guests && H.next) { book_free(H.now); H.now = H.next; H.next = NULL; close_files(); }      /* (nobody to wait for: the runtime swaps by itself) */
    }
    if (guests && code != SG_CODE_COMPILING && code != SG_CODE_BROKEN) look_again(2.0);
    else if (!H.now) look_again(1e9);                          /* (the list is made as soon as one hosts; after that when somebody asks) */
    if (H.next) {
        uint32_t tag = r32(H.next->id);
        for (int k = 0; k < 8; k++) if (t - H.peer[k].heard < 4.0 && H.peer[k].tag == tag && H.peer[k].state == S_READY) ready++;
        if (code == SG_CODE_READY_ANEW) H.anew = true;
    }
    bool all = guests && H.next && ready >= guests && (H.anew || code == SG_CODE_READY);
    static int was = SG_CODE_SAME;
    if (code != was) {
        was = code;
        if (code == SG_CODE_BROKEN && guests) {
            wchar_t p[WP];
            say("[warn] files: the change is broken, everybody stays on the version before:\n%s\n", error);
            full(".sgpu/update-error.txt", p);
            write_whole(p, error, strlen(error));
        }
    }
    signal_set(game, 243, guests && (H.next || code == SG_CODE_COMPILING));
    signal_set(game, 244, all);
    signal_set(game, 245, H.next && H.anew);
    signal_set(game, 246, guests && code == SG_CODE_BROKEN);
    if (all && (H.anew ? H.calm == 2 || H.at_once : H.calm >= 1 || H.at_once)) {      /* (a new start in the middle of a run only when the host says so: it goes on afterwards, sg_game_save_enable) */
        word(game, H.anew ? 2 : 1, H.next->id);
        say("[info] files: everybody has the new version: %s\n", H.anew ? "all start anew" : "swapped");
        if (H.anew) { H.said_anew = t + 0.6; return false; }
        sg_code_swap(game);
        book_free(H.now); H.now = H.next; H.next = NULL;
        close_files();
    }
    H.at_once = false;
    return false;
}

/* the word of the host */
void sh_message(uint32_t from, const uint8_t* m, uint32_t len)
{
    (void)from;
    if (!g_on || g_workshop || !H.game || len < 8 || m[0] != SH_MESSAGES + 1) return;
    sg_net_info i = { .size = sizeof i };
    if (sg_net_get_info(H.game, &i) != SG_OK || i.role != 2) return;          /* (a host takes no orders) */
    if (m[1] == 1 && G.state == S_READY && G.tag == r32(m + 4)) {
        wchar_t p[WP];
        say("[info] files: swapped\n");
        sg_code_swap(H.game);
        InterlockedExchange(&G.step, 0);
        InterlockedExchange(&G.state, S_NOTHING);
        aside("before/", "untested", p);
        DeleteFileW(p);
    } else if (m[1] == 2 && !G.refused) { say("[info] files: the host starts anew, so do we\n"); H.anew_tag = r32(m + 4); H.said_anew = now_s(); }
}

void sh_event(const sg_event* e)
{
    if (e->a <= 2) H.calm = (int)e->a;
    else if (e->a == 3) H.at_once = true;
}

bool sh_frame(sg_game* game)
{
    if (!g_on || !game) return false;
    double t = now_s();
    static double asked;
    if (!H.ready) {
        H.ready = true;
        H.game = game;
        H.looked = -1e9;
        if (!random_bytes(H.secret, 32)) { g_on = false; return false; }
        sg_net_set_foreign(game, on_datagram, NULL);
        if (!g_workshop) { wchar_t p[WP]; aside("before/", "untested", p); DeleteFileW(p); }
    }
    if (t - asked < 0.2) return false;
    asked = t;
    sg_net_info i = { .size = sizeof i };
    if (sg_net_get_info(game, &i) != SG_OK) return false;
    g_is_guest = i.role == 2;
    if (i.role == 1) {
        sg_net_player_info me = { .size = sizeof me };
        if (sg_net_player_info_get(game, 0, &me) == SG_OK) snprintf(H.my_name, sizeof H.my_name, "%.31s", me.name);
        return host_frame(game, &i, t);
    }
    if (i.role == 2) {
        char address[64];
        if (H.said_anew > 0 && G.address[0]) { guest_stop(true); return start_anew(G.address, 0); }
        if (!g_workshop && InterlockedExchange(&G.outdated, 0) && update_program(G.newer)) { guest_stop(true); return true; }
        static double since;
        bool away = !g_workshop && i.state != SG_NET_STATE_CONNECTED && sg_net_turned_away(game, address, sizeof address) && address[0] && !just_did();
        if (!away) since = 0; else if (since <= 0) since = t;
        if (away && t - since > (g_headless ? 0 : 1.5)) {      /* (a moment to read why the window goes) */
            /* another version. The start looks after the files */
            say("[info] files: the host has another version: starting anew to get it\n");
            guest_stop(true);
            return start_anew(address, 0);
        }
        guest_frame(game, &i, t);
    }
    return false;
}

void sh_close(sg_game* game)
{
    if (!H.ready) return;
    sg_net_set_foreign(game, NULL, NULL);
    guest_stop(true);
    if (H.thread) { WaitForSingleObject(H.thread, 5000); CloseHandle(H.thread); H.thread = NULL; }
    close_files();
    if (H.sent) say("[info] files: %.1f MB given away\n", (double)H.sent / 1048576.0);
}
