/* files.c — files, paths, strings, hashing, process spawning (Win32, UTF-8 everywhere). */
#include "core.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>

/* ------------------------------------------------------------------ UTF-8 <-> UTF-16 */

static wchar_t* widen(const char* s)
{
    if (!s) return NULL;
    int n = MultiByteToWideChar(CP_UTF8, 0, s, -1, NULL, 0);
    wchar_t* w = malloc((size_t)(n > 0 ? n : 1) * sizeof *w);
    if (!w) return NULL;
    if (n <= 0) { w[0] = 0; return w; }
    MultiByteToWideChar(CP_UTF8, 0, s, -1, w, n);
    return w;
}

/* ------------------------------------------------------------------ strings */

void sg_str_appendn(sg_str* s, const char* text, size_t n)
{
    if (s->len + n + 1 > s->cap) {
        size_t cap = s->cap ? s->cap : 256;
        while (cap < s->len + n + 1) cap *= 2;
        s->data = realloc(s->data, cap);
        s->cap = cap;
    }
    memcpy(s->data + s->len, text, n);
    s->len += n;
    s->data[s->len] = 0;
}

void sg_str_append(sg_str* s, const char* text) { if (text) sg_str_appendn(s, text, strlen(text)); }

void sg_str_appendf(sg_str* s, const char* fmt, ...)
{
    char buf[2048];
    va_list ap;
    va_start(ap, fmt);
    int n = vsnprintf(buf, sizeof buf, fmt, ap);
    va_end(ap);
    if (n < 0) return;
    if ((size_t)n < sizeof buf) { sg_str_appendn(s, buf, (size_t)n); return; }
    char* big = malloc((size_t)n + 1);
    va_start(ap, fmt);
    vsnprintf(big, (size_t)n + 1, fmt, ap);
    va_end(ap);
    sg_str_appendn(s, big, (size_t)n);
    free(big);
}

void sg_str_free(sg_str* s) { free(s->data); memset(s, 0, sizeof *s); }

char* sg_str_take(sg_str* s)
{
    char* d = s->data;
    if (!d) { d = malloc(1); d[0] = 0; }
    memset(s, 0, sizeof *s);
    return d;
}

char* sg_strdup(const char* s)
{
    if (!s) return NULL;
    size_t n = strlen(s);
    char* d = malloc(n + 1);
    memcpy(d, s, n + 1);
    return d;
}

/* ------------------------------------------------------------------ files */

/* sg_set_file_system (vfs.c): a path under the read-only game root reads its overlay copy / writes into the overlay.
   On POSIX the Win32 calls below are mac/compat's, which map every path themselves (and fopen too); Windows maps here. */
#ifdef _WIN32
#define VFS_MAP(path, mode) char vfs_buf_[1200]; if (sg_vfs_map(path, vfs_buf_, sizeof vfs_buf_, mode)) path = vfs_buf_
#else
#define VFS_MAP(path, mode) ((void)0)
#endif

/* Files are opened non-inheritable (CreateFileW without inheritable security attributes; CRT fopen handles are
   inheritable) and shared for delete: a compiler process started by another thread meanwhile (sg_run_process) must not
   inherit them, or it holds them open until it exits and the rename of a freshly written file fails with a sharing
   violation ("can't replace", the cold-cache race with parallel glslang jobs). */
char* sg_read_file(const char* path, size_t* out_size)
{
    if (out_size) *out_size = 0;
    if (!path) return NULL;
    VFS_MAP(path, SG_VFS_READ);
    wchar_t* w = widen(path);
    HANDLE h = CreateFileW(w, GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, NULL, OPEN_EXISTING,
                           FILE_ATTRIBUTE_NORMAL, NULL);
    free(w);
    if (h == INVALID_HANDLE_VALUE) return NULL;
    LARGE_INTEGER sz;
    if (!GetFileSizeEx(h, &sz) || sz.QuadPart < 0 || (unsigned long long)sz.QuadPart >= (size_t)-1) { CloseHandle(h); return NULL; }
    size_t size = (size_t)sz.QuadPart;
    char* data = malloc(size + 1);
    if (!data) { CloseHandle(h); return NULL; }
    size_t got = 0;
    while (got < size) {
        DWORD n = 0, want = size - got > 0x40000000u ? 0x40000000u : (DWORD)(size - got);
        if (!ReadFile(h, data + got, want, &n, NULL) || n == 0) break;
        got += n;
    }
    CloseHandle(h);
    if (got != size) { free(data); return NULL; }
    data[size] = 0;
    if (out_size) *out_size = size;
    return data;
}

static sg_result write_file(const char* path, const void* data, size_t size, bool durable)
{
    if (!path || !path[0] || (!data && size)) return sg_fail(SG_ERROR_INVALID_ARG, "write_file: missing path or data");
    VFS_MAP(path, SG_VFS_WRITE);
    char dir[1024];
    sg_path_dir(path, dir, sizeof dir);
    if (dir[0]) sg_mkdirs(dir);
    /* write next to it and rename, so readers never see half a file */
    /* unique per process, thread and call: two players compiling into one shared cache never share a temp file */
    static volatile LONG write_seq;
    char tmp[1200];
    wchar_t* wt = NULL;
    HANDLE h = INVALID_HANDLE_VALUE;
    DWORD e = 0;
    for (int attempt = 0; attempt < (durable ? 32 : 1); attempt++) {
        int n = snprintf(tmp, sizeof tmp, "%s.%lu.%lu.%ld.tmp", path, (unsigned long)GetCurrentProcessId(), (unsigned long)GetCurrentThreadId(),
                         (long)InterlockedIncrement(&write_seq));
        if (n < 0 || (size_t)n >= sizeof tmp) return sg_fail(SG_ERROR_IO, "write_file: path is too long");
        wt = widen(tmp);
        if (!wt) return sg_fail(SG_ERROR, "write_file: out of memory");
        /* A terminated process can leave a temp file behind, and Windows can reuse its pid/tid. Never truncate
           that file for a durable checkpoint; claim a fresh sibling before writing any bytes. */
        h = CreateFileW(wt, GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_DELETE, NULL,
                        durable ? CREATE_NEW : CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, NULL);
        if (h != INVALID_HANDLE_VALUE) break;
        e = GetLastError();
        free(wt);
        wt = NULL;
        if (!durable || (e != ERROR_FILE_EXISTS && e != ERROR_ALREADY_EXISTS)) break;
    }
    if (h == INVALID_HANDLE_VALUE) return sg_fail(SG_ERROR_IO, "can't write %s (error %lu)", path, (unsigned long)e);
    size_t put = 0;
    while (put < size) {
        DWORD n = 0, want = size - put > 0x40000000u ? 0x40000000u : (DWORD)(size - put);
        if (!WriteFile(h, (const char*)data + put, want, &n, NULL) || n == 0) break;
        put += n;
    }
    /* Checkpoint contents must reach the file before its name replaces the last good cache. Ordinary scratch
       and SPIR-V writes retain their existing buffered behavior. */
    BOOL flushed = put == size && (!durable || FlushFileBuffers(h));
    BOOL closed = CloseHandle(h);
    if (!flushed || !closed) { _wremove(wt); free(wt); return sg_fail(SG_ERROR_IO, "can't write or flush %s (disk full?)", path); }
    wchar_t* wp = widen(path);
    if (!wp) { _wremove(wt); free(wt); return sg_fail(SG_ERROR, "write_file: out of memory"); }
    /* the target can be briefly open elsewhere (another process reading the same cache entry, an antivirus scan of
       a file just written): retry for a moment instead of failing on the first sharing violation */
    BOOL ok = FALSE;
    e = 0;
    for (int attempt = 0; attempt < 40 && !ok; attempt++) {
        ok = MoveFileExW(wt, wp, MOVEFILE_REPLACE_EXISTING | (durable ? MOVEFILE_WRITE_THROUGH : 0));
        if (!ok) {
            e = GetLastError();
            if (e != ERROR_SHARING_VIOLATION && e != ERROR_ACCESS_DENIED && e != ERROR_LOCK_VIOLATION) break;
            Sleep(attempt < 10 ? 2 : 10);
        }
    }
    if (!ok) _wremove(wt);
    free(wt);
    free(wp);
    return ok ? SG_OK : sg_fail(SG_ERROR_IO, "can't replace %s (error %lu)", path, (unsigned long)e);
}

sg_result sg_write_file(const char* path, const void* data, size_t size) { return write_file(path, data, size, false); }

sg_result sg_write_file_atomic(const char* path, const void* data, size_t size) { return write_file(path, data, size, true); }

bool sg_file_exists(const char* path)
{
    VFS_MAP(path, SG_VFS_READ);
    wchar_t* w = widen(path);
    DWORD a = GetFileAttributesW(w);
    free(w);
    return a != INVALID_FILE_ATTRIBUTES && !(a & FILE_ATTRIBUTE_DIRECTORY);
}

bool sg_file_pending(const char* path)
{
    VFS_MAP(path, SG_VFS_READ);
    wchar_t* w = widen(path);
    WIN32_FILE_ATTRIBUTE_DATA d;
    BOOL ok = GetFileAttributesExW(w, GetFileExInfoStandard, &d);
    free(w);
    return ok && !(d.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) && d.nFileSizeHigh == 0 && d.nFileSizeLow == 0;
}

bool sg_file_ends(const char* path, void* head, size_t head_bytes, void* tail, size_t tail_bytes, uint64_t* size)
{
    VFS_MAP(path, SG_VFS_READ);
    wchar_t* w = widen(path);
    FILE* f = w ? _wfopen(w, L"rb") : NULL;
    free(w);
    if (!f) return false;
    long n = -1;
    bool ok = (!head_bytes || fread(head, 1, head_bytes, f) == head_bytes) && fseek(f, 0, SEEK_END) == 0 && (n = ftell(f)) >= 0 && (size_t)n >= tail_bytes
           && (!tail_bytes || (fseek(f, n - (long)tail_bytes, SEEK_SET) == 0 && fread(tail, 1, tail_bytes, f) == tail_bytes));
    fclose(f);
    if (ok && size) *size = (uint64_t)n;
    return ok;
}

bool sg_dir_exists(const char* path)
{
    VFS_MAP(path, SG_VFS_READ);
    wchar_t* w = widen(path);
    DWORD a = GetFileAttributesW(w);
    free(w);
    return a != INVALID_FILE_ATTRIBUTES && (a & FILE_ATTRIBUTE_DIRECTORY);
}

uint64_t sg_file_mtime(const char* path)
{
    VFS_MAP(path, SG_VFS_READ);
    wchar_t* w = widen(path);
    WIN32_FILE_ATTRIBUTE_DATA d;
    BOOL ok = GetFileAttributesExW(w, GetFileExInfoStandard, &d);
    free(w);
    if (!ok) return 0;
    return ((uint64_t)d.ftLastWriteTime.dwHighDateTime << 32) | d.ftLastWriteTime.dwLowDateTime;
}

sg_result sg_mkdirs(const char* path)
{
    VFS_MAP(path, SG_VFS_WRITE);   /* (the overlay's folders: what is under the root is never created there) */
    char buf[1024];
    snprintf(buf, sizeof buf, "%s", path);
    size_t n = strlen(buf);
    for (size_t i = 0; i <= n; i++) {
        if (buf[i] == '/' || buf[i] == '\\' || buf[i] == 0) {
            char c = buf[i];
            buf[i] = 0;
            if (i > 0 && !(i == 2 && buf[1] == ':') && buf[i - 1] != ':') {
                wchar_t* w = widen(buf);
                CreateDirectoryW(w, NULL);
                free(w);
            }
            buf[i] = c;
        }
    }
    return sg_dir_exists(path) ? SG_OK : sg_fail(SG_ERROR_IO, "can't create folder %s", path);
}

void sg_path_dir(const char* path, char* out, size_t cap)
{
    /* out may be path itself (snprintf onto its own argument is undefined: musl/emscripten empties it) */
    if (out != path) snprintf(out, cap, "%s", path ? path : "");
    char* a = strrchr(out, '/');
    char* b = strrchr(out, '\\');
    char* s = a > b ? a : b;
    if (s) *s = 0;
    else out[0] = 0;
}

void sg_path_join(char* out, size_t cap, const char* a, const char* b)
{
    if (!a || !a[0] || (b && (b[0] == '/' || b[0] == '\\' || (b[0] && b[1] == ':')))) { snprintf(out, cap, "%s", b ? b : ""); return; }
    size_t n = strlen(a);
    bool slash = a[n - 1] == '/' || a[n - 1] == '\\';
    snprintf(out, cap, "%s%s%s", a, slash ? "" : "/", b ? b : "");
}

/* ------------------------------------------------------------------ hashing */

static inline uint64_t rotl64(uint64_t x, int r) { return (x << r) | (x >> (64 - r)); }

/* 64-bit hash, 8 bytes at a time (murmur-style mixing). Not cryptographic; fine for cache keys. */
uint64_t sg_hash64(const void* data, size_t size, uint64_t seed)
{
    const uint64_t c1 = 0x87c37b91114253d5ull, c2 = 0x4cf5ad432745937full;
    const unsigned char* p = data;
    uint64_t h = seed ^ (size * c1);
    size_t i = 0;
    for (; i + 8 <= size; i += 8) {
        uint64_t k;
        memcpy(&k, p + i, 8);
        k *= c1; k = rotl64(k, 31); k *= c2;
        h ^= k; h = rotl64(h, 27) * 5 + 0x52dce729;
    }
    uint64_t k = 0;
    for (size_t j = 0; i + j < size; j++) k |= (uint64_t)p[i + j] << (8 * j);
    k *= c1; k = rotl64(k, 31); k *= c2; h ^= k;
    h ^= h >> 33; h *= 0xff51afd7ed558ccdull; h ^= h >> 33; h *= 0xc4ceb9fe1a85ec53ull; h ^= h >> 33;
    return h;
}

/* ------------------------------------------------------------------ processes */

int sg_run_process(const char* cmdline, char** output)
{
    if (sg_baked_only()) { if (output) *output = NULL; return -1; }   /* SG_CONTEXT_BAKED_ONLY: no compiler, ever */
    return sg_run_process_ex(cmdline, output, NULL);
}

#ifdef __EMSCRIPTEN__
/* the web: a process is the page's tool (web/compat/tools_web.c, Module.sgpuTools.run); -1 without tools */
int sgw_run_process(const char* cmdline, char** output);
int sg_run_process_ex(const char* cmdline, char** output, void* volatile* process)
{
    (void)process;
    if (output) *output = NULL;
    return sgw_run_process(cmdline, output);
}
#elif !defined(_WIN32)
#include <spawn.h>
#include <sys/wait.h>
#include <unistd.h>
extern char** environ;

/* POSIX: the command line (the runtime quotes paths with "...") goes through /bin/sh; the child gets only the pipe
   (files are opened O_CLOEXEC, see CreateFileW in the compat layer). */
int sg_run_process_ex(const char* cmdline, char** output, void* volatile* process)
{
    if (output) *output = NULL;
    int fds[2];
    if (pipe(fds) != 0) return -1;
    posix_spawn_file_actions_t fa;
    posix_spawn_file_actions_init(&fa);
    posix_spawn_file_actions_addopen(&fa, 0, "/dev/null", 0 /* O_RDONLY */, 0);
    posix_spawn_file_actions_adddup2(&fa, fds[1], 1);
    posix_spawn_file_actions_adddup2(&fa, fds[1], 2);
    posix_spawn_file_actions_addclose(&fa, fds[0]);
    posix_spawn_file_actions_addclose(&fa, fds[1]);
    char* argv[] = { "sh", "-c", (char*)cmdline, NULL };
    pid_t pid = 0;
    int err = posix_spawn(&pid, "/bin/sh", &fa, NULL, argv, environ);
    posix_spawn_file_actions_destroy(&fa);
    close(fds[1]);
    if (err != 0) { close(fds[0]); return -1; }
    if (process) *process = (void*)(intptr_t)pid;   /* what TerminateProcess takes here (mac/compat) */
    sg_str out = { 0 };
    char buf[4096];
    for (;;) {
        ssize_t n = read(fds[0], buf, sizeof buf);
        if (n > 0) sg_str_appendn(&out, buf, (size_t)n);
        else if (n == 0 || errno != EINTR) break;
    }
    close(fds[0]);
    int status = 0;
    if (process) *process = NULL;
    while (waitpid(pid, &status, 0) < 0 && errno == EINTR) { }
    if (output) *output = sg_str_take(&out);
    else sg_str_free(&out);
    /* 127: sh could not find the program */
    return WIFEXITED(status) ? (WEXITSTATUS(status) == 127 ? -1 : WEXITSTATUS(status)) : 1;
}
#else
int sg_run_process_ex(const char* cmdline, char** output, void* volatile* process)
{
    if (output) *output = NULL;
    SECURITY_ATTRIBUTES sa = { sizeof sa, NULL, TRUE };
    HANDLE rd = NULL, wr = NULL;
    if (!CreatePipe(&rd, &wr, &sa, 0)) return -1;
    SetHandleInformation(rd, HANDLE_FLAG_INHERIT, 0);
    /* the child inherits only the pipe (PROC_THREAD_ATTRIBUTE_HANDLE_LIST): not the files and pipes other threads have
       open right now, which it would hold until it exits (renames of those files would fail meanwhile) */
    STARTUPINFOEXW si = { .StartupInfo = { .cb = sizeof si, .dwFlags = STARTF_USESTDHANDLES, .hStdOutput = wr, .hStdError = wr,
                                           .hStdInput = NULL } };
    SIZE_T attr_size = 0;
    InitializeProcThreadAttributeList(NULL, 1, 0, &attr_size);
    LPPROC_THREAD_ATTRIBUTE_LIST attrs = attr_size ? (LPPROC_THREAD_ATTRIBUTE_LIST)malloc(attr_size) : NULL;
    bool attrs_ok = attrs && InitializeProcThreadAttributeList(attrs, 1, 0, &attr_size);
    HANDLE inherit[1] = { wr };
    DWORD flags = CREATE_NO_WINDOW;
    if (attrs_ok && UpdateProcThreadAttribute(attrs, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, inherit, sizeof inherit, NULL, NULL)) {
        si.lpAttributeList = attrs;
        flags |= EXTENDED_STARTUPINFO_PRESENT;
    }
    PROCESS_INFORMATION pi;
    wchar_t* w = widen(cmdline);
    BOOL ok = CreateProcessW(NULL, w, NULL, NULL, TRUE, flags, NULL, NULL, &si.StartupInfo, &pi);
    free(w);
    if (attrs_ok) DeleteProcThreadAttributeList(attrs);
    free(attrs);
    CloseHandle(wr);
    if (!ok) { CloseHandle(rd); return -1; }
    if (process) *process = pi.hProcess;
    sg_str out = { 0 };
    char buf[4096];
    DWORD got;
    while (ReadFile(rd, buf, sizeof buf, &got, NULL) && got) sg_str_appendn(&out, buf, got);
    CloseHandle(rd);
    WaitForSingleObject(pi.hProcess, INFINITE);
    DWORD code = 1;
    GetExitCodeProcess(pi.hProcess, &code);
    if (process) *process = NULL;
    CloseHandle(pi.hProcess);
    CloseHandle(pi.hThread);
    if (output) *output = sg_str_take(&out);
    else sg_str_free(&out);
    return (int)code;
}
#endif

double sg_time_seconds(void)
{
    static LARGE_INTEGER freq;
    if (!freq.QuadPart) QueryPerformanceFrequency(&freq);
    LARGE_INTEGER t;
    QueryPerformanceCounter(&t);
    return (double)t.QuadPart / (double)freq.QuadPart;
}

void sg_delete_file(const char* path)
{
    VFS_MAP(path, SG_VFS_WRITE);
    wchar_t* w = widen(path);
    DeleteFileW(w);
    free(w);
}

/* ------------------------------------------------------------------ ABI */

void* sg_abi_widen(const void* records, uint32_t count, size_t full, const char* what)
{
    if (!records) { sg_fail(SG_ERROR_INVALID_ARG, "%s: NULL", what); return NULL; }
    uint32_t size;
    memcpy(&size, records, 4);
    if (size < 8 || (size & 3)) { sg_fail(SG_ERROR_INVALID_ARG, "%s: size %u (set it to sizeof the struct)", what, size); return NULL; }
    uint8_t* out = calloc(count ? count : 1, full);
    if (!out) { sg_fail(SG_ERROR, "%s: out of memory", what); return NULL; }
    size_t n = size < full ? size : full;
    uint32_t f32 = (uint32_t)full;
    for (uint32_t i = 0; i < count; i++) {
        memcpy(out + (size_t)i * full, (const uint8_t*)records + (size_t)i * size, n);
        memcpy(out + (size_t)i * full, &f32, 4);
    }
    return out;
}

uint32_t sg_abi_out_bytes(const void* out, size_t full, const char* what)
{
    if (!out) { sg_fail(SG_ERROR_INVALID_ARG, "%s: NULL", what); return 0; }
    uint32_t size;
    memcpy(&size, out, 4);
    if (size < 8) { sg_fail(SG_ERROR_INVALID_ARG, "%s: size %u (set it to sizeof the struct)", what, size); return 0; }
    return size < full ? size : (uint32_t)full;
}
