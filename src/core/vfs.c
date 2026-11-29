/* vfs.c — the game's files on a phone (sgpu.h sg_set_file_system): a read-only game root (a signed bundle's folder, an
 * extracted APK folder, or one the host's callbacks serve: AAssetManager) with a writable overlay beside it.
 *
 *   read  <root>/<rel>  ->  <cache>/root/<rel> when that exists, else <root>/<rel> (callbacks: the file is fetched once
 *                            into <cache>/root/<rel>, a lazy extraction, and read from there)
 *   write <root>/<rel>  ->  <cache>/root/<rel> (parent folders created)
 *
 * Every file call of the runtime goes through here: sg_read_file and friends (files.c, Windows), and on POSIX the Win32
 * calls of mac/compat plus fopen (the prelude routes it to sg_compat_fopen), which is what miniaudio, cgltf and stb read
 * with. Nothing is ever written under the root, so a signed .app stays signed after it has run (pipelines.bin, the
 * autotune decisions and any SPIR-V a run makes all land in the overlay), and the cache a game shipped with is still
 * read in place. Mapping is idempotent: an overlay path is not under the root. Configured once before the context; read
 * from any thread afterwards. */
#include "core.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <ctype.h>

#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>

#ifndef _WIN32
#include <sys/stat.h>
#include <unistd.h>
#include <errno.h>
#include <limits.h>
#include <ftw.h>
static int rm_entry(const char* p, const struct stat* st, int flag, struct FTW* f) { (void)st; (void)flag; (void)f; return remove(p) != 0 ? 0 : 0; }
#endif

#define VFS_PATH 1100

static struct {
    bool              on;
    char              root[VFS_PATH];        /* normalised, '/' separators, no trailing slash */
    char              root_real[VFS_PATH];   /* realpath of a real root ("" when the same or virtual) */
    char              data[VFS_PATH];
    char              cache[VFS_PATH];
    char              overlay[VFS_PATH];     /* <cache>/root */
    char              kernels[VFS_PATH];
    sg_file_callbacks cb;
    bool              has_cb;
} g_vfs;

static bool g_baked_only;
bool sg_baked_only(void) { return g_baked_only; }
void sg_set_baked_only(bool on) { g_baked_only = on; }
bool sg_vfs_active(void) { return g_vfs.on; }
SG_API const char* sg_data_dir(void) { return g_vfs.on ? g_vfs.data : ""; }

/* ------------------------------------------------------------------ OS helpers that never come back through the map */

static int os_stat(const char* p)   /* 0 none, 1 file, 2 folder */
{
#ifdef _WIN32
    wchar_t w[VFS_PATH];
    if (!MultiByteToWideChar(CP_UTF8, 0, p, -1, w, VFS_PATH)) return 0;
    DWORD a = GetFileAttributesW(w);
    return a == INVALID_FILE_ATTRIBUTES ? 0 : (a & FILE_ATTRIBUTE_DIRECTORY) ? 2 : 1;
#else
    struct stat st;
    if (stat(p, &st) != 0) return 0;
    return S_ISDIR(st.st_mode) ? 2 : 1;
#endif
}

static void os_mkdir(const char* p)
{
#ifdef _WIN32
    wchar_t w[VFS_PATH];
    if (MultiByteToWideChar(CP_UTF8, 0, p, -1, w, VFS_PATH)) CreateDirectoryW(w, NULL);
#else
    mkdir(p, 0777);
#endif
}

/* every folder of p (p itself too when its last part is a folder: is_dir) */
static void os_mkdirs(const char* p, bool is_dir)
{
    char b[VFS_PATH];
    snprintf(b, sizeof b, "%s", p);
    size_t n = strlen(b);
    for (size_t i = 1; i <= n; i++) {
        if (b[i] == '/' || (b[i] == 0 && is_dir)) {
            char c = b[i];
            b[i] = 0;
            if (!(i == 2 && b[1] == ':') && os_stat(b) == 0) os_mkdir(b);
            b[i] = c;
        }
    }
}

/* write a whole file next to it and rename (readers never see half of it) */
static bool os_write(const char* p, const void* data, size_t size)
{
    char tmp[VFS_PATH + 64];
    static volatile LONG seq;
    snprintf(tmp, sizeof tmp, "%s.%lu.%ld.vfs", p, (unsigned long)GetCurrentProcessId(), (long)InterlockedIncrement(&seq));
#ifdef _WIN32
    wchar_t wt[VFS_PATH + 64], wp[VFS_PATH];
    MultiByteToWideChar(CP_UTF8, 0, tmp, -1, wt, VFS_PATH + 64);
    MultiByteToWideChar(CP_UTF8, 0, p, -1, wp, VFS_PATH);
    FILE* f = _wfopen(wt, L"wb");
#else
    FILE* f = fopen(tmp, "wb");   /* (an overlay path: the map leaves it as it is) */
#endif
    if (!f) return false;
    bool ok = fwrite(data, 1, size, f) == size;
    ok = fclose(f) == 0 && ok;
#ifdef _WIN32
    if (ok) ok = MoveFileExW(wt, wp, MOVEFILE_REPLACE_EXISTING) != 0;
    if (!ok) _wremove(wt);
#else
    if (ok) ok = rename(tmp, p) == 0;
    if (!ok) remove(tmp);
#endif
    return ok;
}

/* ------------------------------------------------------------------ paths */

/* '/' separators, "." and ".." folded, no trailing slash; relative paths are taken from the working directory */
static void normalise(const char* in, char* out, size_t cap)
{
    char buf[VFS_PATH * 2];
    bool abs = in[0] == '/' || in[0] == '\\' || (in[0] && in[1] == ':');
    if (abs) snprintf(buf, sizeof buf, "%s", in);
    else {
        char cwd[VFS_PATH] = { 0 };
#ifdef _WIN32
        wchar_t wc[VFS_PATH];
        if (GetCurrentDirectoryW(VFS_PATH, wc)) WideCharToMultiByte(CP_UTF8, 0, wc, -1, cwd, sizeof cwd, NULL, NULL);
#else
        if (!getcwd(cwd, sizeof cwd)) cwd[0] = 0;
#endif
        snprintf(buf, sizeof buf, "%s/%s", cwd, in);
    }
    for (char* c = buf; *c; c++) if (*c == '\\') *c = '/';
    /* fold segment by segment */
    char res[VFS_PATH * 2];
    size_t rn = 0;
    const char* s = buf;
    if (s[0] && s[1] == ':') { res[rn++] = s[0]; res[rn++] = ':'; s += 2; }
    while (*s) {
        while (*s == '/') s++;
        if (!*s) break;
        const char* e = strchr(s, '/');
        size_t len = e ? (size_t)(e - s) : strlen(s);
        if (len == 1 && s[0] == '.') { }
        else if (len == 2 && s[0] == '.' && s[1] == '.') {
            while (rn > 0 && res[rn - 1] != '/') rn--;
            if (rn > 0) rn--;
        } else if (rn + len + 2 < sizeof res) {
            res[rn++] = '/';
            memcpy(res + rn, s, len);
            rn += len;
        }
        s += len;
    }
    if (rn == 0 || (rn == 2 && res[1] == ':')) res[rn++] = '/';
    res[rn] = 0;
    snprintf(out, cap, "%s", res);
}

static bool path_eq(char a, char b)
{
#if defined(_WIN32) || defined(__APPLE__)
    return tolower((unsigned char)a) == tolower((unsigned char)b);   /* the usual file systems there ignore case */
#else
    return a == b;
#endif
}

/* rel of p under root (p normalised), or NULL */
static const char* under(const char* p, const char* root)
{
    if (!root[0]) return NULL;
    size_t n = strlen(root);
    for (size_t i = 0; i < n; i++) if (!p[i] || !path_eq(p[i], root[i])) return NULL;
    if (p[n] == 0) return p + n;
    if (p[n] == '/') return p + n + 1;
    return NULL;
}

/* the part of path under the game root ("" for the root itself), or false */
static bool rel_of(const char* path, char* rel, size_t cap)
{
    if (!g_vfs.on || !path || !path[0]) return false;
    char p[VFS_PATH * 2];
    normalise(path, p, sizeof p);
    const char* r = under(p, g_vfs.root);
    if (!r && g_vfs.root_real[0]) r = under(p, g_vfs.root_real);
    if (!r) return false;
    snprintf(rel, cap, "%s", r);
    return true;
}

/* ------------------------------------------------------------------ callbacks: a lazy extraction */

static bool fetch(const char* rel, const char* to)
{
    if (!g_vfs.has_cb || !g_vfs.cb.read_file) return false;
    size_t size = 0;
    void* data = g_vfs.cb.read_file(g_vfs.cb.user, rel, &size);
    if (!data) return false;
    char dir[VFS_PATH];
    sg_path_dir(to, dir, sizeof dir);
    os_mkdirs(dir, true);
    bool ok = os_write(to, data, size);
    free(data);
    return ok;
}

static int cb_exists(const char* rel)
{
    if (!g_vfs.has_cb) return 0;
    if (g_vfs.cb.exists) return g_vfs.cb.exists(g_vfs.cb.user, rel);
    if (!rel[0]) return 2;
    size_t size = 0;
    void* d = g_vfs.cb.read_file ? g_vfs.cb.read_file(g_vfs.cb.user, rel, &size) : NULL;
    if (d) { free(d); return 1; }
    return 0;
}

typedef struct list_ctx { const char* rel; const char* dir; } list_ctx;
static void list_emit(void* user, const char* name, int32_t is_dir)
{
    list_ctx* l = user;
    if (!name || !name[0] || strchr(name, '/')) return;
    char to[VFS_PATH], rel[VFS_PATH];
    snprintf(to, sizeof to, "%s/%s", l->dir, name);
    snprintf(rel, sizeof rel, "%s%s%s", l->rel, l->rel[0] ? "/" : "", name);
    if (is_dir) { if (os_stat(to) != 2) os_mkdirs(to, true); }
    else if (os_stat(to) != 1) fetch(rel, to);
}

/* ------------------------------------------------------------------ the map */

int sg_vfs_map(const char* path, char* out, size_t cap, int mode)
{
    char rel[VFS_PATH];
    if (!rel_of(path, rel, sizeof rel)) { if (out != path) snprintf(out, cap, "%s", path ? path : ""); return 0; }
    char ov[VFS_PATH * 2];
    snprintf(ov, sizeof ov, "%s%s%s", g_vfs.overlay, rel[0] ? "/" : "", rel);
    switch (mode) {
    case SG_VFS_WRITE: {
        char dir[VFS_PATH * 2];
        sg_path_dir(ov, dir, sizeof dir);
        os_mkdirs(dir, true);
        snprintf(out, cap, "%s", ov);
        return 1;
    }
    case SG_VFS_OVERLAY:
        snprintf(out, cap, "%s", ov);
        return 1;
    case SG_VFS_LIST:
        /* a folder about to be listed: with callbacks its entries come into the overlay first */
        if (g_vfs.has_cb && g_vfs.cb.list_dir) {
            os_mkdirs(ov, true);
            list_ctx l = { rel, ov };
            g_vfs.cb.list_dir(g_vfs.cb.user, rel, list_emit, &l);
        }
        snprintf(out, cap, "%s", ov);
        return 1;
    default: {   /* SG_VFS_READ */
        int s = os_stat(ov);
        if (s) { snprintf(out, cap, "%s", ov); return 1; }
        if (g_vfs.has_cb) {
            int e = cb_exists(rel);
            if (e == 2) { os_mkdirs(ov, true); snprintf(out, cap, "%s", ov); return 1; }
            if (e == 1 && fetch(rel, ov)) { snprintf(out, cap, "%s", ov); return 1; }
            snprintf(out, cap, "%s", ov);   /* not there: a path that doesn't exist (the overlay's) */
            return 1;
        }
        if (out != path) snprintf(out, cap, "%s", path);
        return 0;
    }
    }
}

/* ------------------------------------------------------------------ setup */

static void wipe_overlay_if_stale(const char* version)
{
    if (!version || !version[0]) return;
    char stamp[VFS_PATH + 16];
    snprintf(stamp, sizeof stamp, "%s/.version", g_vfs.overlay);
    FILE* f = NULL;
#ifdef _WIN32
    wchar_t w[VFS_PATH + 16];
    MultiByteToWideChar(CP_UTF8, 0, stamp, -1, w, VFS_PATH + 16);
    f = _wfopen(w, L"rb");
#else
    f = fopen(stamp, "rb");
#endif
    char old[256] = { 0 };
    if (f) { size_t n = fread(old, 1, sizeof old - 1, f); old[n] = 0; fclose(f); }
    if (!strcmp(old, version)) return;
    /* another version of the game: what the old one fetched or made is not this one's. The overlay moves aside
       (renamed, so nothing half-deleted is ever read) and starts empty. */
    if (os_stat(g_vfs.overlay) == 2) {
        char aside[VFS_PATH + 64];
        snprintf(aside, sizeof aside, "%s.old.%lu", g_vfs.overlay, (unsigned long)GetCurrentProcessId());
#ifdef _WIN32
        wchar_t a[VFS_PATH + 64], b[VFS_PATH];
        MultiByteToWideChar(CP_UTF8, 0, g_vfs.overlay, -1, b, VFS_PATH);
        MultiByteToWideChar(CP_UTF8, 0, aside, -1, a, VFS_PATH + 64);
        MoveFileExW(b, a, 0);
#else
        if (rename(g_vfs.overlay, aside) == 0) nftw(aside, rm_entry, 16, FTW_DEPTH | FTW_PHYS);
#endif
    }
    os_mkdirs(g_vfs.overlay, true);
    os_write(stamp, version, strlen(version));
}

SG_API sg_result sg_set_file_system(const sg_file_system_desc* in)
{
    if (!in) { memset(&g_vfs, 0, sizeof g_vfs); return SG_OK; }
    sg_file_system_desc* d = sg_abi_widen(in, 1, sizeof *d, "sg_set_file_system");
    if (!d) return SG_ERROR_INVALID_ARG;
    sg_result r = SG_OK;
    if (!d->game_root || !d->game_root[0] || !d->data_dir || !d->data_dir[0]) {
        r = sg_fail(SG_ERROR_INVALID_ARG, "sg_set_file_system: game_root and data_dir are required");
        goto done;
    }
    memset(&g_vfs, 0, sizeof g_vfs);
    normalise(d->game_root, g_vfs.root, sizeof g_vfs.root);
    normalise(d->data_dir, g_vfs.data, sizeof g_vfs.data);
    if (d->cache_dir && d->cache_dir[0]) normalise(d->cache_dir, g_vfs.cache, sizeof g_vfs.cache);
    else snprintf(g_vfs.cache, sizeof g_vfs.cache, "%s/cache", g_vfs.data);
    if (under(g_vfs.cache, g_vfs.root) || under(g_vfs.data, g_vfs.root)) {
        r = sg_fail(SG_ERROR_INVALID_ARG, "sg_set_file_system: data_dir and cache_dir must be outside game_root (%s)", g_vfs.root);
        memset(&g_vfs, 0, sizeof g_vfs);
        goto done;
    }
    snprintf(g_vfs.overlay, sizeof g_vfs.overlay, "%s/root", g_vfs.cache);
#ifndef _WIN32
    {
        char real[PATH_MAX];
        if (realpath(g_vfs.root, real) && strcmp(real, g_vfs.root) != 0) snprintf(g_vfs.root_real, sizeof g_vfs.root_real, "%s", real);
    }
#endif
    if (d->callbacks && d->callbacks->read_file) { g_vfs.cb = *d->callbacks; g_vfs.has_cb = true; }
    os_mkdirs(g_vfs.data, true);
    os_mkdirs(g_vfs.overlay, true);
    g_vfs.on = true;
    wipe_overlay_if_stale(d->version);
    if (os_stat(g_vfs.overlay) != 2) { r = sg_fail(SG_ERROR_IO, "sg_set_file_system: can't create %s", g_vfs.overlay); memset(&g_vfs, 0, sizeof g_vfs); goto done; }
    /* the physics kernels: given, else inside the game (the mobile export: .sgpu/kernels/physics), else beside it */
    if (d->kernel_dir && d->kernel_dir[0]) normalise(d->kernel_dir, g_vfs.kernels, sizeof g_vfs.kernels);
    else {
        char k[VFS_PATH + 32], m[VFS_PATH * 2];
        snprintf(k, sizeof k, "%s/.sgpu/kernels/physics", g_vfs.root);
        sg_vfs_map(k, m, sizeof m, SG_VFS_READ);
        if (os_stat(m) == 2) snprintf(g_vfs.kernels, sizeof g_vfs.kernels, "%s", k);
        else {
            snprintf(k, sizeof k, "%s/../sgpu-shaders/physics", g_vfs.root);
            normalise(k, m, sizeof m);
            if (os_stat(m) == 2) snprintf(g_vfs.kernels, sizeof g_vfs.kernels, "%s", m);
        }
    }
done:
    free(d);
    return r;
}

const char* sg_vfs_kernel_dir(void) { return g_vfs.on && g_vfs.kernels[0] ? g_vfs.kernels : NULL; }
