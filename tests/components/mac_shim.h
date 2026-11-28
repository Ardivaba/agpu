/* mac_shim.h — the few Win32 file calls components_test.c uses that mac/compat does not serve (tests only). */
#pragma once
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/time.h>
#include <fcntl.h>
#include <unistd.h>

#ifndef FILE_WRITE_ATTRIBUTES
#define FILE_WRITE_ATTRIBUTES 0x100u
#endif

static BOOL sgt_CopyFileA(const char* from, const char* to, BOOL fail_if_exists)
{
    struct stat st;
    if (stat(from, &st) != 0 || (fail_if_exists && access(to, F_OK) == 0)) return FALSE;
    FILE* a = fopen(from, "rb");
    FILE* b = a ? fopen(to, "wb") : NULL;
    if (!a || !b) { if (a) fclose(a); return FALSE; }
    char buf[65536];
    size_t n;
    BOOL ok = TRUE;
    while ((n = fread(buf, 1, sizeof buf, a)) > 0) if (fwrite(buf, 1, n, b) != n) { ok = FALSE; break; }
    fclose(a);
    fclose(b);
    /* like CopyFile: the copy keeps the last-write time and the mode */
    struct timespec ts[2] = { st.st_atimespec, st.st_mtimespec };
    utimensat(AT_FDCWD, to, ts, 0);
    chmod(to, st.st_mode & 07777);
    return ok;
}
static BOOL sgt_MoveFileA(const char* from, const char* to) { return rename(from, to) == 0; }
static int sgt_putenv_s(const char* name, const char* value) { return value && value[0] ? setenv(name, value, 1) : unsetenv(name); }
/* CreateFileA(.., FILE_WRITE_ATTRIBUTES, ..) + SetFileTime + CloseHandle: the handle is the path */
static HANDLE sgt_CreateFileA(const char* path, DWORD access_, DWORD share, void* sa, DWORD disposition, DWORD flags, HANDLE templ)
{
    (void)access_; (void)share; (void)sa; (void)disposition; (void)flags; (void)templ;
    return access(path, F_OK) == 0 ? (HANDLE)strdup(path) : INVALID_HANDLE_VALUE;
}
static BOOL sgt_SetFileTime(HANDLE h, const FILETIME* created, const FILETIME* accessed, const FILETIME* written)
{
    (void)created; (void)accessed;
    if (!h || h == INVALID_HANDLE_VALUE || !written) return FALSE;
    uint64_t t = ((uint64_t)written->dwHighDateTime << 32 | written->dwLowDateTime) - 116444736000000000ull;   /* mac/compat fill_times */
    struct timespec ts[2] = { { 0, UTIME_OMIT }, { (time_t)(t / 10000000ull), (long)(t % 10000000ull) * 100 } };
    return utimensat(AT_FDCWD, (const char*)h, ts, 0) == 0;
}
static BOOL sgt_CloseHandle(HANDLE h) { if (h && h != INVALID_HANDLE_VALUE) free(h); return TRUE; }
#define CopyFileA sgt_CopyFileA
#define MoveFileA sgt_MoveFileA
#define _putenv_s sgt_putenv_s
#define CreateFileA sgt_CreateFileA
#define SetFileTime sgt_SetFileTime
#define CloseHandle sgt_CloseHandle
