/* win32_posix.c — POSIX implementations of the Win32 subset in mac/compat/windows.h (the macOS and Android builds). */
#include "windows.h"

#include <fnmatch.h>
#include <fcntl.h>
#include <signal.h>
#include <dlfcn.h>
#ifdef __APPLE__
#include <mach/mach_time.h>
#endif

static _Thread_local DWORD g_last_error;
DWORD GetLastError(void) { return g_last_error; }
void SetLastError(DWORD e) { g_last_error = e; }
static DWORD error_from_errno(void) { return errno == ENOENT ? ERROR_FILE_NOT_FOUND : errno == ENOTDIR ? ERROR_PATH_NOT_FOUND : ERROR_ACCESS_DENIED; }
BOOL GetHandleInformation(HANDLE h, DWORD* flags) { (void)h; if (flags) *flags = 0; return FALSE; }

/* ------------------------------------------------------------------ UTF-8 <-> wchar_t (UTF-32 here) */
static int utf8_decode(const unsigned char* s, size_t n, size_t* i, uint32_t* cp)
{
    unsigned c = s[*i];
    int len = c < 0x80 ? 1 : (c >> 5) == 6 ? 2 : (c >> 4) == 14 ? 3 : (c >> 3) == 30 ? 4 : 1;
    if (*i + (size_t)len > n) len = 1;
    uint32_t v = len == 1 ? c : len == 2 ? (c & 0x1F) : len == 3 ? (c & 0x0F) : (c & 0x07);
    for (int k = 1; k < len; k++) v = (v << 6) | (s[*i + (size_t)k] & 0x3F);
    *i += (size_t)len;
    *cp = v;
    return len;
}

int MultiByteToWideChar(UINT cp, DWORD flags, const char* s, int n, wchar_t* w, int cap)
{
    (void)cp; (void)flags;
    size_t len = n < 0 ? strlen(s) + 1 : (size_t)n;
    size_t i = 0;
    int out = 0;
    while (i < len) {
        uint32_t c;
        utf8_decode((const unsigned char*)s, len, &i, &c);
        if (cap) {
            if (out >= cap) return 0;
            w[out] = (wchar_t)c;
        }
        out++;
    }
    return out;
}

int WideCharToMultiByte(UINT cp, DWORD flags, const wchar_t* w, int n, char* s, int cap, const char* def, BOOL* used)
{
    (void)cp; (void)flags; (void)def;
    if (used) *used = FALSE;
    size_t len = n < 0 ? wcslen(w) + 1 : (size_t)n;
    int out = 0;
    for (size_t i = 0; i < len; i++) {
        uint32_t c = (uint32_t)w[i];
        char b[4];
        int k = c < 0x80 ? (b[0] = (char)c, 1)
              : c < 0x800 ? (b[0] = (char)(0xC0 | (c >> 6)), b[1] = (char)(0x80 | (c & 0x3F)), 2)
              : c < 0x10000 ? (b[0] = (char)(0xE0 | (c >> 12)), b[1] = (char)(0x80 | ((c >> 6) & 0x3F)), b[2] = (char)(0x80 | (c & 0x3F)), 3)
              : (b[0] = (char)(0xF0 | (c >> 18)), b[1] = (char)(0x80 | ((c >> 12) & 0x3F)), b[2] = (char)(0x80 | ((c >> 6) & 0x3F)), b[3] = (char)(0x80 | (c & 0x3F)), 4);
        if (cap) {
            if (out + k > cap) return 0;
            memcpy(s + out, b, (size_t)k);
        }
        out += k;
    }
    return out;
}

static void narrow(const wchar_t* w, char* out, size_t cap)
{
    if (!WideCharToMultiByte(CP_UTF8, 0, w, -1, out, (int)cap, NULL, NULL)) out[0] = 0;
}

/* Backslashes from Windows-style path building become slashes. */
static void fix_slashes(char* p) { for (; *p; p++) if (*p == '\\') *p = '/'; }

/* sg_set_file_system (src/core/vfs.c): paths under a read-only game root are read from / written to its overlay. Weak,
   so whatever links this file without the runtime still links. mode: 0 read, 1 write, 3 a folder about to be listed. */
extern int sg_vfs_map(const char* path, char* out, size_t cap, int mode) __attribute__((weak));
static void vfs(char* p, size_t cap, int mode)
{
    if (!sg_vfs_map) return;
    char m[MAX_PATH * 4];
    if (sg_vfs_map(p, m, sizeof m, mode)) snprintf(p, cap, "%s", m);
}
static int fopen_mode_writes(const char* m) { return strchr(m, 'w') || strchr(m, 'a') || strchr(m, '+'); }

/* fopen of every runtime source (sgpu_posix_prelude.h): miniaudio, cgltf, stb read through here, so they see the map */
__attribute__((visibility("default"))) FILE* sg_compat_fopen(const char* path, const char* mode)
{
    if (!path || !mode) return NULL;
    char p[MAX_PATH * 4];
    snprintf(p, sizeof p, "%s", path);
    vfs(p, sizeof p, fopen_mode_writes(mode) ? 1 : 0);
#undef fopen
    return fopen(p, mode);
}

FILE* _wfopen(const wchar_t* path, const wchar_t* mode)
{
    char p[MAX_PATH * 4], m[16];
    narrow(path, p, sizeof p);
    narrow(mode, m, sizeof m);
    fix_slashes(p);
    vfs(p, sizeof p, fopen_mode_writes(m) ? 1 : 0);
    return fopen(p, m);
}

int _wremove(const wchar_t* path) { char p[MAX_PATH * 4]; narrow(path, p, sizeof p); fix_slashes(p); vfs(p, sizeof p, 1); return remove(p); }

/* ------------------------------------------------------------------ files */
/* A folder under the game root of sg_set_file_system lists its overlay first, then the root itself (names the overlay
   had are skipped): dir2 / dirpath2 are the second listing. */
typedef struct find_state {
    DIR* dir; char dirpath[MAX_PATH * 2]; char pattern[MAX_PATH];
    DIR* dir2; char dirpath2[MAX_PATH * 2];
    char** seen; int seen_count, seen_cap;
} find_state;

static void fill_times(const struct stat* st, FILETIME* ft)
{
    /* 100 ns ticks since 1601 like Windows (only compared and hashed by the runtime) */
#ifdef __APPLE__
    const struct timespec* mt = &st->st_mtimespec;
#else
    const struct timespec* mt = &st->st_mtim;
#endif
    uint64_t t = (uint64_t)mt->tv_sec * 10000000ull + (uint64_t)mt->tv_nsec / 100ull + 116444736000000000ull;
    ft->dwLowDateTime = (DWORD)t;
    ft->dwHighDateTime = (DWORD)(t >> 32);
}

static BOOL find_next(find_state* f, WIN32_FIND_DATAA* fd)
{
    struct dirent* e;
    for (;;) {
        e = f->dir ? readdir(f->dir) : NULL;
        if (!e && f->dir2) {   /* the overlay is done: on to the root */
            if (f->dir) closedir(f->dir);
            f->dir = f->dir2;
            f->dir2 = NULL;
            snprintf(f->dirpath, sizeof f->dirpath, "%s", f->dirpath2);
            f->seen_count = -f->seen_count - 1;   /* negative: now skipping the names seen (count = -n - 1) */
            continue;
        }
        if (!e) break;
        if (fnmatch(f->pattern, e->d_name, FNM_CASEFOLD) != 0) continue;
        if (f->seen) {
            if (f->seen_count >= 0) {   /* the overlay: remember the name */
                if (f->seen_count == f->seen_cap) { f->seen_cap = f->seen_cap ? f->seen_cap * 2 : 32; f->seen = realloc(f->seen, (size_t)f->seen_cap * sizeof *f->seen); }
                f->seen[f->seen_count++] = strdup(e->d_name);
            } else {
                int n = -f->seen_count - 1, dup = 0;
                for (int i = 0; i < n && !dup; i++) dup = strcmp(f->seen[i], e->d_name) == 0;
                if (dup) continue;
            }
        }
        memset(fd, 0, sizeof *fd);
        snprintf(fd->cFileName, sizeof fd->cFileName, "%s", e->d_name);
        char full[MAX_PATH * 2];
        snprintf(full, sizeof full, "%s/%s", f->dirpath, e->d_name);
        struct stat st;
        if (stat(full, &st) == 0) {
            fd->dwFileAttributes = S_ISDIR(st.st_mode) ? FILE_ATTRIBUTE_DIRECTORY : FILE_ATTRIBUTE_NORMAL;
            fd->nFileSizeLow = (DWORD)st.st_size;
            fd->nFileSizeHigh = (DWORD)((uint64_t)st.st_size >> 32);
            fill_times(&st, &fd->ftLastWriteTime);
            fd->ftCreationTime = fd->ftLastAccessTime = fd->ftLastWriteTime;
        }
        return TRUE;
    }
    g_last_error = ERROR_NO_MORE_FILES;
    return FALSE;
}

HANDLE FindFirstFileA(const char* pattern, WIN32_FIND_DATAA* fd)
{
    find_state* f = calloc(1, sizeof *f);
    snprintf(f->dirpath, sizeof f->dirpath, "%s", pattern);
    fix_slashes(f->dirpath);
    char* slash = strrchr(f->dirpath, '/');
    if (slash) { snprintf(f->pattern, sizeof f->pattern, "%s", slash + 1); *slash = 0; }
    else { snprintf(f->pattern, sizeof f->pattern, "%s", f->dirpath); snprintf(f->dirpath, sizeof f->dirpath, "."); }
    if (!f->dirpath[0]) snprintf(f->dirpath, sizeof f->dirpath, "/");
    if (sg_vfs_map) {
        char ov[MAX_PATH * 4];
        if (sg_vfs_map(f->dirpath, ov, sizeof ov, 3)) {
            DIR* od = opendir(ov);
            if (od) {
                f->dir2 = opendir(f->dirpath);   /* the root's own listing (none for a callbacks root) */
                if (f->dir2) { snprintf(f->dirpath2, sizeof f->dirpath2, "%s", f->dirpath); f->seen = calloc(1, sizeof *f->seen); }
                snprintf(f->dirpath, sizeof f->dirpath, "%s", ov);
                f->dir = od;
            }
        }
    }
    if (!f->dir) f->dir = opendir(f->dirpath);
    if (!f->dir) g_last_error = errno == ENOENT || errno == ENOTDIR ? ERROR_PATH_NOT_FOUND : ERROR_ACCESS_DENIED;
    else if (!find_next(f, fd)) g_last_error = ERROR_FILE_NOT_FOUND;   /* an empty listing */
    else return f;
    FindClose(f);
    return INVALID_HANDLE_VALUE;
}

BOOL FindNextFileA(HANDLE h, WIN32_FIND_DATAA* fd) { return h && h != INVALID_HANDLE_VALUE && find_next((find_state*)h, fd); }

BOOL FindClose(HANDLE h)
{
    if (!h || h == INVALID_HANDLE_VALUE) return FALSE;
    find_state* f = h;
    if (f->dir) closedir(f->dir);
    if (f->dir2) closedir(f->dir2);
    int n = f->seen_count < 0 ? -f->seen_count - 1 : f->seen_count;
    for (int i = 0; i < n; i++) free(f->seen[i]);
    free(f->seen);
    free(f);
    return TRUE;
}

static BOOL attrs(const char* path0, WIN32_FILE_ATTRIBUTE_DATA* d)
{
    char p[MAX_PATH * 4];
    snprintf(p, sizeof p, "%s", path0);
    fix_slashes(p);
    vfs(p, sizeof p, 0);
    struct stat st;
    if (stat(p, &st) != 0) { g_last_error = error_from_errno(); return FALSE; }
    memset(d, 0, sizeof *d);
    d->dwFileAttributes = S_ISDIR(st.st_mode) ? FILE_ATTRIBUTE_DIRECTORY : FILE_ATTRIBUTE_NORMAL;
    d->nFileSizeLow = (DWORD)st.st_size;
    d->nFileSizeHigh = (DWORD)((uint64_t)st.st_size >> 32);
    fill_times(&st, &d->ftLastWriteTime);
    d->ftCreationTime = d->ftLastAccessTime = d->ftLastWriteTime;
    return TRUE;
}

DWORD GetFileAttributesA(const char* path)
{
    WIN32_FILE_ATTRIBUTE_DATA d;
    return attrs(path, &d) ? d.dwFileAttributes : INVALID_FILE_ATTRIBUTES;
}
DWORD GetFileAttributesW(const wchar_t* path) { char p[MAX_PATH * 4]; narrow(path, p, sizeof p); return GetFileAttributesA(p); }
BOOL GetFileAttributesExA(const char* path, GET_FILEEX_INFO_LEVELS lvl, void* out) { (void)lvl; return attrs(path, out); }
BOOL GetFileAttributesExW(const wchar_t* path, GET_FILEEX_INFO_LEVELS lvl, void* out) { char p[MAX_PATH * 4]; narrow(path, p, sizeof p); return GetFileAttributesExA(p, lvl, out); }

BOOL CreateDirectoryA(const char* path, void* sa)
{
    (void)sa;
    char p[MAX_PATH * 4];
    snprintf(p, sizeof p, "%s", path);
    fix_slashes(p);
    vfs(p, sizeof p, 1);
    return mkdir(p, 0777) == 0;
}
BOOL CreateDirectoryW(const wchar_t* path, void* sa) { char p[MAX_PATH * 4]; narrow(path, p, sizeof p); return CreateDirectoryA(p, sa); }
BOOL RemoveDirectoryA(const char* path) { char p[MAX_PATH * 4]; snprintf(p, sizeof p, "%s", path); fix_slashes(p); vfs(p, sizeof p, 1); return rmdir(p) == 0; }
BOOL DeleteFileA(const char* path) { char p[MAX_PATH * 4]; snprintf(p, sizeof p, "%s", path); fix_slashes(p); vfs(p, sizeof p, 1); return unlink(p) == 0; }
BOOL DeleteFileW(const wchar_t* path) { char p[MAX_PATH * 4]; narrow(path, p, sizeof p); return DeleteFileA(p); }

BOOL MoveFileExW(const wchar_t* from, const wchar_t* to, DWORD flags)
{
    (void)flags;
    char a[MAX_PATH * 4], b[MAX_PATH * 4];
    narrow(from, a, sizeof a); narrow(to, b, sizeof b);
    fix_slashes(a); fix_slashes(b);
    vfs(a, sizeof a, 1); vfs(b, sizeof b, 1);
    return rename(a, b) == 0;
}

DWORD GetFullPathNameA(const char* path, DWORD cap, char* out, char** file_part)
{
    char p[MAX_PATH * 4];
    if (path[0] == '/' || path[0] == '\\') snprintf(p, sizeof p, "%s", path);
    else {
        char cwd[MAX_PATH];
        if (!getcwd(cwd, sizeof cwd)) snprintf(cwd, sizeof cwd, "/");
        snprintf(p, sizeof p, "%s/%s", strcmp(cwd, "/") == 0 ? "" : cwd, path);
    }
    fix_slashes(p);
    size_t n = strlen(p);
    if (n + 1 > cap) return (DWORD)(n + 1);
    memcpy(out, p, n + 1);
    if (file_part) { char* s = strrchr(out, '/'); *file_part = s ? s + 1 : out; }
    return (DWORD)n;
}

DWORD GetTempPathW(DWORD cap, wchar_t* out)
{
    const char* t = getenv("TMPDIR");
    char p[MAX_PATH];
    snprintf(p, sizeof p, "%s%s", t && t[0] ? t : "/tmp", t && t[0] && t[strlen(t) - 1] == '/' ? "" : "/");
    return (DWORD)MultiByteToWideChar(CP_UTF8, 0, p, -1, out, (int)cap) - 1;
}

LONG CompareFileTime(const FILETIME* a, const FILETIME* b)
{
    uint64_t x = ((uint64_t)a->dwHighDateTime << 32) | a->dwLowDateTime;
    uint64_t y = ((uint64_t)b->dwHighDateTime << 32) | b->dwLowDateTime;
    return x < y ? -1 : x > y ? 1 : 0;
}

/* ------------------------------------------------------------------ handles: files and threads */
typedef struct mac_handle {
    int kind; int fd; pthread_t thread; LPTHREAD_START_ROUTINE fn; void* arg;
    pthread_mutex_t lock; pthread_cond_t finished; int done;   /* threads: for waits with a timeout */
    int refs;   /* threads: one for the caller's handle, one for the running thread (a handle may be closed at once) */
} mac_handle;

static void thread_release(mac_handle* m)
{
    if (__atomic_sub_fetch(&m->refs, 1, __ATOMIC_SEQ_CST) > 0) return;
    pthread_mutex_destroy(&m->lock);
    pthread_cond_destroy(&m->finished);
    free(m);
}
enum { H_FILE = 1, H_THREAD = 2 };

HANDLE CreateFileW(const wchar_t* path, DWORD access, DWORD share, void* sa, DWORD disposition, DWORD flags, HANDLE tmpl)
{
    (void)share; (void)sa; (void)flags; (void)tmpl;
    char p[MAX_PATH * 4];
    narrow(path, p, sizeof p);
    fix_slashes(p);
    vfs(p, sizeof p, (access & GENERIC_WRITE) ? 1 : 0);
    int oflags = (access & GENERIC_WRITE) ? ((access & GENERIC_READ) ? O_RDWR : O_WRONLY) : O_RDONLY;
    if (disposition == CREATE_ALWAYS) oflags |= O_CREAT | O_TRUNC;
    if (disposition == CREATE_NEW) oflags |= O_CREAT | O_EXCL;
    int fd = open(p, oflags | O_CLOEXEC, 0666);
    if (fd < 0) { g_last_error = errno == EEXIST ? ERROR_FILE_EXISTS : error_from_errno(); return INVALID_HANDLE_VALUE; }
    struct stat st;
    if (fstat(fd, &st) == 0 && S_ISDIR(st.st_mode)) { close(fd); return INVALID_HANDLE_VALUE; }
    mac_handle* h = calloc(1, sizeof *h);
    h->kind = H_FILE;
    h->fd = fd;
    return h;
}

static mac_handle* as_handle(HANDLE h, int kind)
{
    if (!h || h == INVALID_HANDLE_VALUE) return NULL;
    mac_handle* m = h;
    return m->kind == kind ? m : NULL;
}

BOOL GetFileSizeEx(HANDLE h, LARGE_INTEGER* size)
{
    mac_handle* m = as_handle(h, H_FILE);
    struct stat st;
    if (!m || fstat(m->fd, &st) != 0) return FALSE;
    size->QuadPart = (LONGLONG)st.st_size;
    return TRUE;
}

BOOL FlushFileBuffers(HANDLE h)
{
    mac_handle* m = as_handle(h, H_FILE);
    return m && fsync(m->fd) == 0;
}

DWORD GetEnvironmentVariableW(const wchar_t* name, wchar_t* out, DWORD cap)
{
    char n[256];
    narrow(name, n, sizeof n);
    const char* v = getenv(n);
    if (!v) return 0;
    int len = MultiByteToWideChar(CP_UTF8, 0, v, -1, NULL, 0);
    if (len <= 0) return 0;
    if ((DWORD)len > cap) return (DWORD)len;
    MultiByteToWideChar(CP_UTF8, 0, v, -1, out, (int)cap);
    return (DWORD)(len - 1);
}

BOOL ReadFile(HANDLE h, void* buf, DWORD n, DWORD* got, void* ov)
{
    (void)ov;
    if (got) *got = 0;
    mac_handle* m = as_handle(h, H_FILE);
    if (!m) return FALSE;
    ssize_t r;
    do r = read(m->fd, buf, n); while (r < 0 && errno == EINTR);
    if (r < 0) return FALSE;
    if (got) *got = (DWORD)r;
    return TRUE;
}

BOOL WriteFile(HANDLE h, const void* buf, DWORD n, DWORD* put, void* ov)
{
    (void)ov;
    if (put) *put = 0;
    mac_handle* m = as_handle(h, H_FILE);
    if (!m) return FALSE;
    ssize_t r;
    do r = write(m->fd, buf, n); while (r < 0 && errno == EINTR);
    if (r < 0) return FALSE;
    if (put) *put = (DWORD)r;
    return TRUE;
}

BOOL CloseHandle(HANDLE h)
{
    if (!h || h == INVALID_HANDLE_VALUE) return FALSE;
    mac_handle* m = h;
    BOOL ok = TRUE;
    if (m->kind == H_FILE) ok = close(m->fd) == 0;
    else if (m->kind == H_THREAD) {
        if (m->fd == 0) pthread_detach(m->thread);   /* fd: 1 once joined */
        thread_release(m);
        return TRUE;
    }
    else return FALSE;
    m->kind = 0;
    free(m);
    return ok;
}

static void* thread_main(void* p)
{
    mac_handle* m = p;
    DWORD r = m->fn(m->arg);
    pthread_mutex_lock(&m->lock);
    m->done = 1;
    pthread_cond_broadcast(&m->finished);
    pthread_mutex_unlock(&m->lock);
    thread_release(m);
    return (void*)(uintptr_t)r;
}

HANDLE CreateThread(void* sa, size_t stack, LPTHREAD_START_ROUTINE fn, void* arg, DWORD flags, DWORD* id)
{
    (void)sa; (void)flags;
    mac_handle* m = calloc(1, sizeof *m);
    m->kind = H_THREAD;
    m->fn = fn;
    m->arg = arg;
    m->refs = 2;
    pthread_mutex_init(&m->lock, NULL);
    pthread_cond_init(&m->finished, NULL);
    pthread_attr_t attr;
    pthread_attr_init(&attr);
    /* Windows threads get 1 MB by default, macOS secondary threads 512 KB */
    pthread_attr_setstacksize(&attr, stack > (1u << 20) ? stack : (size_t)(1u << 20));
    int r = pthread_create(&m->thread, &attr, thread_main, m);
    pthread_attr_destroy(&attr);
    if (r != 0) { m->refs = 1; thread_release(m); return NULL; }
    if (id) *id = (DWORD)(uintptr_t)m->thread;
    return m;
}

#ifndef __APPLE__
/* Linux / Android: pthread_cond_timedwait takes an absolute CLOCK_REALTIME time */
#include <sys/syscall.h>
static int pthread_cond_timedwait_relative_np(pthread_cond_t* c, pthread_mutex_t* m, const struct timespec* rel)
{
    struct timespec abs;
    clock_gettime(CLOCK_REALTIME, &abs);
    abs.tv_sec += rel->tv_sec;
    abs.tv_nsec += rel->tv_nsec;
    if (abs.tv_nsec >= 1000000000L) { abs.tv_sec++; abs.tv_nsec -= 1000000000L; }
    return pthread_cond_timedwait(c, m, &abs);
}
#endif

DWORD WaitForSingleObject(HANDLE h, DWORD ms)
{
    mac_handle* m = as_handle(h, H_THREAD);
    if (!m || m->fd) return WAIT_OBJECT_0;
    if (ms != INFINITE) {
        struct timespec rel = { .tv_sec = ms / 1000, .tv_nsec = (long)(ms % 1000) * 1000000L };
        pthread_mutex_lock(&m->lock);
        int timed_out = 0;
        while (!m->done && !timed_out) timed_out = pthread_cond_timedwait_relative_np(&m->finished, &m->lock, &rel) != 0;
        int done = m->done;
        pthread_mutex_unlock(&m->lock);
        if (!done) return WAIT_TIMEOUT;
    }
    pthread_join(m->thread, NULL);
    m->fd = 1;
    return WAIT_OBJECT_0;
}

DWORD GetCurrentThreadId(void)
{
#ifdef __APPLE__
    uint64_t tid = 0;
    pthread_threadid_np(NULL, &tid);
    return (DWORD)tid;
#else
    return (DWORD)gettid();
#endif
}

/* (see SRWLOCK in windows.h) the wake count is read before the SRW lock is let go: a wake after that is always seen */
BOOL SleepConditionVariableSRW(CONDITION_VARIABLE* c, SRWLOCK* l, DWORD ms, ULONG flags)
{
    pthread_mutex_lock(&c->m);
    const unsigned seq = c->seq;
    pthread_rwlock_unlock(&l->rw);
    int r = 0;
    if (ms == INFINITE) { while (c->seq == seq && r == 0) r = pthread_cond_wait(&c->c, &c->m); }
    else {
        struct timespec end;
        clock_gettime(CLOCK_REALTIME, &end);   /* pthread_cond_timedwait's clock */
        end.tv_sec += ms / 1000;
        end.tv_nsec += (long)(ms % 1000) * 1000000L;
        if (end.tv_nsec >= 1000000000L) { end.tv_sec++; end.tv_nsec -= 1000000000L; }
        while (c->seq == seq && r == 0) r = pthread_cond_timedwait(&c->c, &c->m, &end);
    }
    const BOOL woke = c->seq != seq;
    pthread_mutex_unlock(&c->m);
    if (flags & CONDITION_VARIABLE_LOCKMODE_SHARED) pthread_rwlock_rdlock(&l->rw); else pthread_rwlock_wrlock(&l->rw);
    if (!woke) g_last_error = 1460;   /* ERROR_TIMEOUT */
    return woke;
}

/* ------------------------------------------------------------------ processes: not through Win32 here */
BOOL CreatePipe(HANDLE* r, HANDLE* w, SECURITY_ATTRIBUTES* sa, DWORD size) { (void)r; (void)w; (void)sa; (void)size; return FALSE; }
BOOL SetHandleInformation(HANDLE h, DWORD mask, DWORD flags) { (void)h; (void)mask; (void)flags; return TRUE; }
HANDLE GetStdHandle(DWORD which) { (void)which; return NULL; }
BOOL CreateProcessA(const char* app, char* cmd, void* pa, void* ta, BOOL inherit, DWORD flags, void* env, const char* cwd, STARTUPINFOA* si, PROCESS_INFORMATION* pi)
{ (void)app; (void)cmd; (void)pa; (void)ta; (void)inherit; (void)flags; (void)env; (void)cwd; (void)si; (void)pi; return FALSE; }
BOOL CreateProcessW(const wchar_t* app, wchar_t* cmd, void* pa, void* ta, BOOL inherit, DWORD flags, void* env, const wchar_t* cwd, STARTUPINFOW* si, PROCESS_INFORMATION* pi)
{ (void)app; (void)cmd; (void)pa; (void)ta; (void)inherit; (void)flags; (void)env; (void)cwd; (void)si; (void)pi; return FALSE; }
BOOL GetExitCodeProcess(HANDLE h, DWORD* code) { (void)h; if (code) *code = 1; return FALSE; }
/* a process "handle" here is the pid sg_run_process_ex published (core/files.c): never a pointer */
BOOL TerminateProcess(HANDLE h, UINT code)
{
    (void)code;
    intptr_t pid = (intptr_t)h;
    return pid > 1 && pid < 0x100000 && kill((pid_t)pid, SIGKILL) == 0;
}

/* ------------------------------------------------------------------ modules / env / time / debug */
/* the image this code is linked into (libsgpu.dylib): kernels and tools are looked up relative to it */
static const char* module_path(void)
{
    static char path[MAX_PATH];
    if (!path[0]) {
        Dl_info info;
        if (dladdr((void*)&module_path, &info) && info.dli_fname) {
            if (!realpath(info.dli_fname, path)) snprintf(path, sizeof path, "%s", info.dli_fname);
        } else snprintf(path, sizeof path, "./libsgpu.dylib");
    }
    return path;
}
BOOL GetModuleHandleExA(DWORD flags, const char* name, HMODULE* out) { (void)flags; (void)name; *out = (HMODULE)(intptr_t)1; return TRUE; }
BOOL GetModuleHandleExW(DWORD flags, const wchar_t* name, HMODULE* out) { (void)flags; (void)name; *out = (HMODULE)(intptr_t)1; return TRUE; }
HMODULE GetModuleHandleW(const wchar_t* name) { (void)name; return (HMODULE)(intptr_t)1; }
DWORD GetModuleFileNameA(HMODULE m, char* out, DWORD cap)
{
    (void)m;
    int n = snprintf(out, cap, "%s", module_path());
    return n < 0 || (DWORD)n >= cap ? 0 : (DWORD)n;
}
DWORD GetModuleFileNameW(HMODULE m, wchar_t* out, DWORD cap)
{
    (void)m;
    int n = MultiByteToWideChar(CP_UTF8, 0, module_path(), -1, out, (int)cap);
    return n > 0 ? (DWORD)(n - 1) : 0;
}

DWORD GetEnvironmentVariableA(const char* name, char* out, DWORD cap)
{
    const char* v = getenv(name);
    if (!v) return 0;
    size_t n = strlen(v);
    if (n + 1 > cap) return (DWORD)(n + 1);
    memcpy(out, v, n + 1);
    return (DWORD)n;
}
BOOL SetEnvironmentVariableA(const char* name, const char* value)
{
    return (value ? setenv(name, value, 1) : unsetenv(name)) == 0;
}

#ifdef __APPLE__
BOOL QueryPerformanceCounter(LARGE_INTEGER* t) { t->QuadPart = (LONGLONG)clock_gettime_nsec_np(CLOCK_UPTIME_RAW); return TRUE; }
#else
BOOL QueryPerformanceCounter(LARGE_INTEGER* t) { struct timespec ts; clock_gettime(CLOCK_MONOTONIC, &ts); t->QuadPart = (LONGLONG)ts.tv_sec * 1000000000LL + ts.tv_nsec; return TRUE; }
#endif
BOOL QueryPerformanceFrequency(LARGE_INTEGER* f) { f->QuadPart = 1000000000; return TRUE; }

void GetLocalTime(SYSTEMTIME* t)
{
    struct timeval tv;
    gettimeofday(&tv, NULL);
    time_t s = tv.tv_sec;
    struct tm lt;
    localtime_r(&s, &lt);
    t->wYear = (WORD)(lt.tm_year + 1900);
    t->wMonth = (WORD)(lt.tm_mon + 1);
    t->wDayOfWeek = (WORD)lt.tm_wday;
    t->wDay = (WORD)lt.tm_mday;
    t->wHour = (WORD)lt.tm_hour;
    t->wMinute = (WORD)lt.tm_min;
    t->wSecond = (WORD)lt.tm_sec;
    t->wMilliseconds = (WORD)(tv.tv_usec / 1000);
}

void OutputDebugStringA(const char* s) { (void)s; }   /* sg_logv already wrote it to stderr */
