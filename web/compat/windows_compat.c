/* windows_compat.c — POSIX implementations of the Win32 subset in compat/windows.h (web build only). */
#include "windows.h"

#include <fnmatch.h>
#include <emscripten.h>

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

FILE* _wfopen(const wchar_t* path, const wchar_t* mode)
{
    char p[MAX_PATH * 4], m[16];
    narrow(path, p, sizeof p);
    narrow(mode, m, sizeof m);
    fix_slashes(p);
    return fopen(p, m);
}

int _wremove(const wchar_t* path) { char p[MAX_PATH * 4]; narrow(path, p, sizeof p); return remove(p); }

/* ------------------------------------------------------------------ files */
typedef struct find_state { DIR* dir; char dirpath[MAX_PATH]; char pattern[MAX_PATH]; } find_state;

DWORD sgpu_web_last_error;
static DWORD error_of(int e) { return e == ENOENT ? ERROR_FILE_NOT_FOUND : e == ENOTDIR ? ERROR_PATH_NOT_FOUND : ERROR_ACCESS_DENIED; }

static void fill_times(const struct stat* st, FILETIME* ft)
{
    /* 100 ns ticks since 1601 like Windows (only compared and hashed by the runtime) */
    /* with the sub-second part (the page's file system keeps milliseconds): hot reload tells two saves within a second apart */
    uint64_t t = (uint64_t)st->st_mtim.tv_sec * 10000000ull + (uint64_t)st->st_mtim.tv_nsec / 100ull + 116444736000000000ull;
    ft->dwLowDateTime = (DWORD)t;
    ft->dwHighDateTime = (DWORD)(t >> 32);
}

static BOOL find_next(find_state* f, WIN32_FIND_DATAA* fd)
{
    struct dirent* e;
    while ((e = readdir(f->dir)) != NULL) {
        if (fnmatch(f->pattern, e->d_name, FNM_CASEFOLD) != 0) continue;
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
    sgpu_web_last_error = ERROR_NO_MORE_FILES;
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
    f->dir = opendir(f->dirpath);
    if (!f->dir || !find_next(f, fd)) {
        /* no such folder, or nothing in it matches */
        sgpu_web_last_error = f->dir ? ERROR_FILE_NOT_FOUND : errno == ENOENT || errno == ENOTDIR ? ERROR_PATH_NOT_FOUND : ERROR_ACCESS_DENIED;
        if (f->dir) closedir(f->dir);
        free(f);
        return INVALID_HANDLE_VALUE;
    }
    return f;
}

BOOL FindNextFileA(HANDLE h, WIN32_FIND_DATAA* fd) { return h && h != INVALID_HANDLE_VALUE && find_next((find_state*)h, fd); }

BOOL FindClose(HANDLE h)
{
    if (!h || h == INVALID_HANDLE_VALUE) return FALSE;
    find_state* f = h;
    closedir(f->dir);
    free(f);
    return TRUE;
}

static BOOL attrs(const char* path0, WIN32_FILE_ATTRIBUTE_DATA* d)
{
    char p[MAX_PATH * 4];
    snprintf(p, sizeof p, "%s", path0);
    fix_slashes(p);
    struct stat st;
    if (stat(p, &st) != 0) { sgpu_web_last_error = error_of(errno); return FALSE; }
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
    return mkdir(p, 0777) == 0;
}
BOOL CreateDirectoryW(const wchar_t* path, void* sa) { char p[MAX_PATH * 4]; narrow(path, p, sizeof p); return CreateDirectoryA(p, sa); }
BOOL RemoveDirectoryA(const char* path) { char p[MAX_PATH * 4]; snprintf(p, sizeof p, "%s", path); fix_slashes(p); return rmdir(p) == 0; }
BOOL DeleteFileA(const char* path) { char p[MAX_PATH * 4]; snprintf(p, sizeof p, "%s", path); fix_slashes(p); return unlink(p) == 0; }
BOOL DeleteFileW(const wchar_t* path) { char p[MAX_PATH * 4]; narrow(path, p, sizeof p); return DeleteFileA(p); }

BOOL MoveFileExW(const wchar_t* from, const wchar_t* to, DWORD flags)
{
    (void)flags;
    char a[MAX_PATH * 4], b[MAX_PATH * 4];
    narrow(from, a, sizeof a); narrow(to, b, sizeof b);
    fix_slashes(a); fix_slashes(b);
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
    mkdir("/tmp", 0777);
    return (DWORD)MultiByteToWideChar(CP_UTF8, 0, "/tmp/", -1, out, (int)cap) - 1;
}

LONG CompareFileTime(const FILETIME* a, const FILETIME* b)
{
    uint64_t x = ((uint64_t)a->dwHighDateTime << 32) | a->dwLowDateTime;
    uint64_t y = ((uint64_t)b->dwHighDateTime << 32) | b->dwLowDateTime;
    return x < y ? -1 : x > y ? 1 : 0;
}

/* ------------------------------------------------------------------ handles / processes */
static int file_slot(HANDLE h);
static FILE* g_files[];
BOOL CloseHandle(HANDLE h);
BOOL CreatePipe(HANDLE* r, HANDLE* w, SECURITY_ATTRIBUTES* sa, DWORD size) { (void)r; (void)w; (void)sa; (void)size; return FALSE; }
BOOL SetHandleInformation(HANDLE h, DWORD mask, DWORD flags) { (void)h; (void)mask; (void)flags; return TRUE; }
HANDLE GetStdHandle(DWORD which) { (void)which; return NULL; }
BOOL CreateProcessA(const char* app, char* cmd, void* pa, void* ta, BOOL inherit, DWORD flags, void* env, const char* cwd, STARTUPINFOA* si, PROCESS_INFORMATION* pi)
{ (void)app; (void)cmd; (void)pa; (void)ta; (void)inherit; (void)flags; (void)env; (void)cwd; (void)si; (void)pi; return FALSE; }
BOOL CreateProcessW(const wchar_t* app, wchar_t* cmd, void* pa, void* ta, BOOL inherit, DWORD flags, void* env, const wchar_t* cwd, STARTUPINFOW* si, PROCESS_INFORMATION* pi)
{ (void)app; (void)cmd; (void)pa; (void)ta; (void)inherit; (void)flags; (void)env; (void)cwd; (void)si; (void)pi; return FALSE; }
/* files opened with CreateFileW: the handle is the FILE*, remembered here so that CloseHandle and the reads and writes
   know it from the other handles (threads, pipes, processes), which stay what they were: nothing */
#define SGPU_WEB_FILES 64
static FILE* g_files[SGPU_WEB_FILES];
static int file_slot(HANDLE h)
{
    if (!h || h == INVALID_HANDLE_VALUE) return -1;
    for (int i = 0; i < SGPU_WEB_FILES; i++) if (g_files[i] == (FILE*)h) return i;
    return -1;
}
HANDLE CreateFileW(const wchar_t* path, DWORD access, DWORD share, void* sa, DWORD disposition, DWORD attributes, HANDLE template_file)
{
    (void)share; (void)sa; (void)attributes; (void)template_file;
    char p[MAX_PATH * 4];
    narrow(path, p, sizeof p);
    fix_slashes(p);
    int slot = -1;
    for (int i = 0; i < SGPU_WEB_FILES && slot < 0; i++) if (!g_files[i]) slot = i;
    if (slot < 0) return INVALID_HANDLE_VALUE;
    FILE* f = NULL;
    if (access & GENERIC_WRITE) {
        if (disposition == CREATE_NEW) { f = fopen(p, "rb"); if (f) { fclose(f); return INVALID_HANDLE_VALUE; } }
        f = fopen(p, "wb");
    } else f = fopen(p, "rb");
    if (!f) return INVALID_HANDLE_VALUE;
    g_files[slot] = f;
    return (HANDLE)f;
}
BOOL GetFileSizeEx(HANDLE h, LARGE_INTEGER* size)
{
    if (file_slot(h) < 0) return FALSE;
    FILE* f = (FILE*)h;
    off_t at = ftello(f);
    if (fseeko(f, 0, SEEK_END) != 0) return FALSE;
    size->QuadPart = (LONGLONG)ftello(f);
    fseeko(f, at, SEEK_SET);
    return TRUE;
}
BOOL FlushFileBuffers(HANDLE h) { return file_slot(h) >= 0 && fflush((FILE*)h) == 0; }
BOOL GetHandleInformation(HANDLE h, DWORD* flags) { (void)h; if (flags) *flags = 0; return FALSE; }
BOOL InitializeProcThreadAttributeList(LPPROC_THREAD_ATTRIBUTE_LIST list, DWORD count, DWORD flags, SIZE_T* size) { (void)list; (void)count; (void)flags; if (size) *size = 0; return FALSE; }
BOOL UpdateProcThreadAttribute(LPPROC_THREAD_ATTRIBUTE_LIST list, DWORD flags, size_t attribute, void* value, SIZE_T size, void* previous, SIZE_T* returned)
{ (void)list; (void)flags; (void)attribute; (void)value; (void)size; (void)previous; (void)returned; return FALSE; }
void DeleteProcThreadAttributeList(LPPROC_THREAD_ATTRIBUTE_LIST list) { (void)list; }
DWORD GetEnvironmentVariableW(const wchar_t* name, wchar_t* out, DWORD cap) { (void)name; if (out && cap) out[0] = 0; return 0; }
BOOL ReadFile(HANDLE h, void* buf, DWORD n, DWORD* got, void* ov)
{
    (void)ov;
    if (got) *got = 0;
    if (file_slot(h) < 0) return FALSE;
    size_t r = fread(buf, 1, n, (FILE*)h);
    if (got) *got = (DWORD)r;
    return r > 0 || n == 0 || !ferror((FILE*)h);
}
BOOL WriteFile(HANDLE h, const void* buf, DWORD n, DWORD* put, void* ov)
{
    (void)ov;
    if (file_slot(h) < 0) { if (put) *put = n; return FALSE; }
    size_t w = fwrite(buf, 1, n, (FILE*)h);
    if (put) *put = (DWORD)w;
    return w == n;
}
BOOL CloseHandle(HANDLE h)
{
    int slot = file_slot(h);
    if (slot < 0) return TRUE;
    g_files[slot] = NULL;
    return fclose((FILE*)h) == 0;
}
DWORD WaitForSingleObject(HANDLE h, DWORD ms) { (void)h; (void)ms; return WAIT_OBJECT_0; }
BOOL GetExitCodeProcess(HANDLE h, DWORD* code) { (void)h; if (code) *code = 1; return FALSE; }
BOOL TerminateProcess(HANDLE h, UINT code) { (void)h; (void)code; return FALSE; }

/* no threads in the page: every caller does the work itself when it gets no thread (a worker run in place would
   wait for work that only its caller can hand it) */
HANDLE CreateThread(void* sa, size_t stack, LPTHREAD_START_ROUTINE fn, void* arg, DWORD flags, DWORD* id)
{
    (void)sa; (void)stack; (void)fn; (void)arg; (void)flags;
    if (id) *id = 0;
    return NULL;
}
DWORD GetCurrentThreadId(void) { return 1; }

/* ------------------------------------------------------------------ modules / env / time / debug */
#define SGPU_WEB_MODULE_PATH "/sgpu/sgpu.wasm"
BOOL GetModuleHandleExA(DWORD flags, const char* name, HMODULE* out) { (void)flags; (void)name; *out = (HMODULE)(intptr_t)1; return TRUE; }
BOOL GetModuleHandleExW(DWORD flags, const wchar_t* name, HMODULE* out) { (void)flags; (void)name; *out = (HMODULE)(intptr_t)1; return TRUE; }
HMODULE GetModuleHandleW(const wchar_t* name) { (void)name; return (HMODULE)(intptr_t)1; }
DWORD GetModuleFileNameA(HMODULE m, char* out, DWORD cap)
{
    (void)m;
    int n = snprintf(out, cap, "%s", SGPU_WEB_MODULE_PATH);
    return n < 0 || (DWORD)n >= cap ? 0 : (DWORD)n;
}
DWORD GetModuleFileNameW(HMODULE m, wchar_t* out, DWORD cap)
{
    (void)m;
    int n = MultiByteToWideChar(CP_UTF8, 0, SGPU_WEB_MODULE_PATH, -1, out, (int)cap);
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

BOOL QueryPerformanceCounter(LARGE_INTEGER* t) { t->QuadPart = (LONGLONG)(emscripten_get_now() * 1000.0); return TRUE; }
BOOL QueryPerformanceFrequency(LARGE_INTEGER* f) { f->QuadPart = 1000000; return TRUE; }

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

void OutputDebugStringA(const char* s) { fputs(s, stderr); }
