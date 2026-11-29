/*
 * windows.h for the macOS build: the Win32 calls the sgpu runtime makes outside `#ifdef _WIN32`, on top of POSIX.
 * _WIN32 stays undefined, so code that has a POSIX branch takes it. (The web build has its own, without threads or
 * processes: web/compat.)
 *
 *   files      CreateFileW/ReadFile/WriteFile (fd-backed handles), FindFirstFileA/FindNextFileA, GetFileAttributes[Ex],
 *              CreateDirectory, DeleteFile, MoveFileEx, _wfopen
 *   strings    MultiByteToWideChar / WideCharToMultiByte (UTF-8 <-> wchar_t, which is 32-bit here)
 *   time       QueryPerformanceCounter, GetLocalTime, Sleep
 *   threads    SRWLOCK (pthread mutex), CONDITION_VARIABLE (pthread cond), CreateThread (pthread), Interlocked*
 *   processes  CreatePipe/CreateProcess fail: sg_run_process has its own POSIX branch (core/files.c); GPU# (gsc) is
 *              not available
 *   modules    GetModuleFileName: the image that holds the runtime (libsgpu.dylib)
 */
#ifndef SGPU_MAC_COMPAT_WINDOWS_H
#define SGPU_MAC_COMPAT_WINDOWS_H

#include <stdint.h>
#include <stddef.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <wchar.h>
#include <time.h>
#include <errno.h>
#include <dirent.h>
#include <unistd.h>
#include <sys/stat.h>
#include <sys/time.h>
#include <pthread.h>
#include "sgpu_posix_prelude.h"

#ifdef __cplusplus
extern "C" {
#endif

#define WINAPI
#define CALLBACK
#define WIN32_LEAN_AND_MEAN_DONE 1

typedef int BOOL;
typedef unsigned char BYTE;
typedef unsigned short WORD;
typedef unsigned long DWORD;   /* as volk.h declares it */
typedef int32_t LONG;
typedef int64_t LONGLONG;
typedef uint32_t UINT;
typedef void* HANDLE;
typedef void* HMODULE;
typedef struct HINSTANCE__* HINSTANCE;
typedef struct HWND__* HWND;
typedef struct HMONITOR__* HMONITOR;
typedef void* LPVOID;
typedef const char* LPCSTR;
typedef char* LPSTR;
typedef const wchar_t* LPCWSTR;
typedef wchar_t* LPWSTR;
typedef wchar_t WCHAR;
typedef DWORD* LPDWORD;

#ifndef TRUE
#define TRUE 1
#endif
#ifndef FALSE
#define FALSE 0
#endif
#ifndef MAX_PATH
#define MAX_PATH 1024
#endif
#define INFINITE 0xFFFFFFFFu
#define WAIT_OBJECT_0 0u
#define INVALID_HANDLE_VALUE ((HANDLE)(intptr_t)-1)
#define INVALID_FILE_ATTRIBUTES 0xFFFFFFFFu
#define FILE_ATTRIBUTE_DIRECTORY 0x10u
#define FILE_ATTRIBUTE_NORMAL 0x80u
#define CP_UTF8 65001u
#define MOVEFILE_REPLACE_EXISTING 1u
#define HANDLE_FLAG_INHERIT 1u
#define STARTF_USESTDHANDLES 0x100u
#define CREATE_NO_WINDOW 0x08000000u
#define STD_INPUT_HANDLE ((DWORD)-10)
#define STD_OUTPUT_HANDLE ((DWORD)-11)
#define STD_ERROR_HANDLE ((DWORD)-12)
#define GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS 4u
#define GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT 2u

typedef union { struct { DWORD LowPart; LONG HighPart; }; LONGLONG QuadPart; } LARGE_INTEGER;
typedef struct { DWORD dwLowDateTime, dwHighDateTime; } FILETIME;
typedef struct { WORD wYear, wMonth, wDayOfWeek, wDay, wHour, wMinute, wSecond, wMilliseconds; } SYSTEMTIME;
typedef struct _SECURITY_ATTRIBUTES { DWORD nLength; void* lpSecurityDescriptor; BOOL bInheritHandle; } SECURITY_ATTRIBUTES;
typedef struct { DWORD cb; DWORD dwFlags; HANDLE hStdInput, hStdOutput, hStdError; } STARTUPINFOA, STARTUPINFOW;
typedef struct { HANDLE hProcess, hThread; DWORD dwProcessId, dwThreadId; } PROCESS_INFORMATION;
typedef enum { GetFileExInfoStandard = 0 } GET_FILEEX_INFO_LEVELS;
typedef struct { DWORD dwFileAttributes; FILETIME ftCreationTime, ftLastAccessTime, ftLastWriteTime; DWORD nFileSizeHigh, nFileSizeLow; } WIN32_FILE_ATTRIBUTE_DATA;
typedef struct {
    DWORD dwFileAttributes; FILETIME ftCreationTime, ftLastAccessTime, ftLastWriteTime; DWORD nFileSizeHigh, nFileSizeLow;
    char cFileName[MAX_PATH];
} WIN32_FIND_DATAA;
/* SRWLOCK: a reader-writer lock, as on Windows (shared holders run together: the physics kernel loaders, pipeline
   creations against the cache saver). A condition variable carries its own mutex and a wake count, since a pthread
   condition can't wait on an rwlock: a sleeper takes the count under that mutex before it lets the SRW lock go, so a
   wake that comes after is never lost. */
typedef struct { pthread_rwlock_t rw; } SRWLOCK;
#define SRWLOCK_INIT { PTHREAD_RWLOCK_INITIALIZER }
typedef struct { pthread_mutex_t m; pthread_cond_t c; unsigned seq; } CONDITION_VARIABLE;
#define CONDITION_VARIABLE_INIT { PTHREAD_MUTEX_INITIALIZER, PTHREAD_COND_INITIALIZER, 0 }
#ifndef CONDITION_VARIABLE_LOCKMODE_SHARED
#define CONDITION_VARIABLE_LOCKMODE_SHARED 0x1
#endif
typedef size_t SIZE_T;
typedef uint64_t ULONGLONG;
typedef unsigned long ULONG;
typedef uint64_t DWORD64;
typedef uintptr_t DWORD_PTR;
#define GENERIC_READ 0x80000000u
#define GENERIC_WRITE 0x40000000u
#define FILE_SHARE_READ 1u
#define FILE_SHARE_WRITE 2u
#define FILE_SHARE_DELETE 4u
#define CREATE_NEW 1u
#define CREATE_ALWAYS 2u
#define MOVEFILE_WRITE_THROUGH 8u
#define WAIT_TIMEOUT 258u
#define ERROR_FILE_EXISTS 80u
#define ERROR_ALREADY_EXISTS 183u
typedef void* PVOID;
#define OPEN_EXISTING 3u
typedef DWORD (*LPTHREAD_START_ROUTINE)(void*);

#define ERROR_SUCCESS 0u
#define ERROR_FILE_NOT_FOUND 2u
#define ERROR_PATH_NOT_FOUND 3u
#define ERROR_NO_MORE_FILES 18u
#define ERROR_SHARING_VIOLATION 32u
#define ERROR_ACCESS_DENIED 5u
#define ERROR_LOCK_VIOLATION 33u
/* set by the file calls below (found / not found / end of a listing), as the runtime tells those apart */
DWORD GetLastError(void);
void SetLastError(DWORD e);
BOOL GetHandleInformation(HANDLE h, DWORD* flags);
static inline DWORD GetCurrentProcessId(void) { return (DWORD)getpid(); }
static inline LONG InterlockedIncrement(volatile LONG* p) { return __atomic_add_fetch(p, 1, __ATOMIC_SEQ_CST); }
static inline LONG InterlockedDecrement(volatile LONG* p) { return __atomic_sub_fetch(p, 1, __ATOMIC_SEQ_CST); }
static inline LONG InterlockedExchange(volatile LONG* p, LONG v) { return __atomic_exchange_n(p, v, __ATOMIC_SEQ_CST); }
static inline LONG InterlockedExchangeAdd(volatile LONG* p, LONG v) { return __atomic_fetch_add(p, v, __ATOMIC_SEQ_CST); }
static inline LONG InterlockedAdd(volatile LONG* p, LONG v) { return __atomic_add_fetch(p, v, __ATOMIC_SEQ_CST); }
static inline LONGLONG InterlockedIncrement64(volatile LONGLONG* p) { return __atomic_add_fetch(p, 1, __ATOMIC_SEQ_CST); }
static inline LONGLONG InterlockedExchangeAdd64(volatile LONGLONG* p, LONGLONG v) { return __atomic_fetch_add(p, v, __ATOMIC_SEQ_CST); }
static inline LONGLONG InterlockedAdd64(volatile LONGLONG* p, LONGLONG v) { return __atomic_add_fetch(p, v, __ATOMIC_SEQ_CST); }
static inline LONG InterlockedCompareExchange(volatile LONG* p, LONG v, LONG expect) { __atomic_compare_exchange_n(p, &expect, v, 0, __ATOMIC_SEQ_CST, __ATOMIC_SEQ_CST); return expect; }
int _wremove(const wchar_t* path);

/* ---- strings */
int MultiByteToWideChar(UINT cp, DWORD flags, const char* s, int n, wchar_t* w, int cap);
int WideCharToMultiByte(UINT cp, DWORD flags, const wchar_t* w, int n, char* s, int cap, const char* def, BOOL* used);
FILE* _wfopen(const wchar_t* path, const wchar_t* mode);

/* ---- files */
HANDLE FindFirstFileA(const char* pattern, WIN32_FIND_DATAA* fd);
BOOL FindNextFileA(HANDLE h, WIN32_FIND_DATAA* fd);
BOOL FindClose(HANDLE h);
DWORD GetFileAttributesA(const char* path);
DWORD GetFileAttributesW(const wchar_t* path);
BOOL GetFileAttributesExA(const char* path, GET_FILEEX_INFO_LEVELS lvl, void* out);
BOOL GetFileAttributesExW(const wchar_t* path, GET_FILEEX_INFO_LEVELS lvl, void* out);
BOOL CreateDirectoryA(const char* path, void* sa);
BOOL CreateDirectoryW(const wchar_t* path, void* sa);
BOOL RemoveDirectoryA(const char* path);
BOOL DeleteFileA(const char* path);
BOOL DeleteFileW(const wchar_t* path);
BOOL MoveFileExW(const wchar_t* from, const wchar_t* to, DWORD flags);
DWORD GetFullPathNameA(const char* path, DWORD cap, char* out, char** file_part);
DWORD GetTempPathW(DWORD cap, wchar_t* out);
LONG CompareFileTime(const FILETIME* a, const FILETIME* b);

HANDLE CreateFileW(const wchar_t* path, DWORD access, DWORD share, void* sa, DWORD disposition, DWORD flags, HANDLE tmpl);
BOOL GetFileSizeEx(HANDLE h, LARGE_INTEGER* size);
BOOL FlushFileBuffers(HANDLE h);
DWORD GetEnvironmentVariableW(const wchar_t* name, wchar_t* out, DWORD cap);

/* ---- handles (files and threads) / processes (CreateProcess always fails: see sg_run_process) */
BOOL CloseHandle(HANDLE h);
BOOL CreatePipe(HANDLE* r, HANDLE* w, SECURITY_ATTRIBUTES* sa, DWORD size);
BOOL SetHandleInformation(HANDLE h, DWORD mask, DWORD flags);
HANDLE GetStdHandle(DWORD which);
BOOL CreateProcessA(const char* app, char* cmd, void* pa, void* ta, BOOL inherit, DWORD flags, void* env, const char* cwd, STARTUPINFOA* si, PROCESS_INFORMATION* pi);
BOOL CreateProcessW(const wchar_t* app, wchar_t* cmd, void* pa, void* ta, BOOL inherit, DWORD flags, void* env, const wchar_t* cwd, STARTUPINFOW* si, PROCESS_INFORMATION* pi);
BOOL ReadFile(HANDLE h, void* buf, DWORD n, DWORD* got, void* ov);
BOOL WriteFile(HANDLE h, const void* buf, DWORD n, DWORD* put, void* ov);
DWORD WaitForSingleObject(HANDLE h, DWORD ms);
BOOL GetExitCodeProcess(HANDLE h, DWORD* code);
BOOL TerminateProcess(HANDLE h, UINT code);
HANDLE CreateThread(void* sa, size_t stack, LPTHREAD_START_ROUTINE fn, void* arg, DWORD flags, DWORD* id);
DWORD GetCurrentThreadId(void);

/* ---- modules / environment / time / debug */
BOOL GetModuleHandleExA(DWORD flags, const char* name, HMODULE* out);
BOOL GetModuleHandleExW(DWORD flags, const wchar_t* name, HMODULE* out);
HMODULE GetModuleHandleW(const wchar_t* name);
DWORD GetModuleFileNameA(HMODULE m, char* out, DWORD cap);
DWORD GetModuleFileNameW(HMODULE m, wchar_t* out, DWORD cap);
DWORD GetEnvironmentVariableA(const char* name, char* out, DWORD cap);
BOOL SetEnvironmentVariableA(const char* name, const char* value);
BOOL QueryPerformanceCounter(LARGE_INTEGER* t);
BOOL QueryPerformanceFrequency(LARGE_INTEGER* f);
void GetLocalTime(SYSTEMTIME* t);
void OutputDebugStringA(const char* s);
static inline void AcquireSRWLockExclusive(SRWLOCK* l) { pthread_rwlock_wrlock(&l->rw); }
static inline void ReleaseSRWLockExclusive(SRWLOCK* l) { pthread_rwlock_unlock(&l->rw); }
static inline BOOL TryAcquireSRWLockExclusive(SRWLOCK* l) { return pthread_rwlock_trywrlock(&l->rw) == 0; }
static inline BOOL TryAcquireSRWLockShared(SRWLOCK* l) { return pthread_rwlock_tryrdlock(&l->rw) == 0; }
static inline void AcquireSRWLockShared(SRWLOCK* l) { pthread_rwlock_rdlock(&l->rw); }
static inline void ReleaseSRWLockShared(SRWLOCK* l) { pthread_rwlock_unlock(&l->rw); }
static inline void InitializeSRWLock(SRWLOCK* l) { pthread_rwlock_init(&l->rw, NULL); }
static inline void InitializeConditionVariable(CONDITION_VARIABLE* c) { pthread_mutex_init(&c->m, NULL); pthread_cond_init(&c->c, NULL); c->seq = 0; }
BOOL SleepConditionVariableSRW(CONDITION_VARIABLE* c, SRWLOCK* l, DWORD ms, ULONG flags);
static inline void WakeAllConditionVariable(CONDITION_VARIABLE* c) { pthread_mutex_lock(&c->m); c->seq++; pthread_cond_broadcast(&c->c); pthread_mutex_unlock(&c->m); }
static inline void WakeConditionVariable(CONDITION_VARIABLE* c) { pthread_mutex_lock(&c->m); c->seq++; pthread_cond_signal(&c->c); pthread_mutex_unlock(&c->m); }
static inline void Sleep(DWORD ms) { usleep((useconds_t)ms * 1000); }

typedef struct { pthread_mutex_t m; int done; } INIT_ONCE, *PINIT_ONCE;
#define INIT_ONCE_STATIC_INIT { PTHREAD_MUTEX_INITIALIZER, 0 }
typedef BOOL (*PINIT_ONCE_FN)(PINIT_ONCE once, PVOID parameter, PVOID* context);
static inline BOOL InitOnceExecuteOnce(PINIT_ONCE once, PINIT_ONCE_FN fn, PVOID parameter, PVOID* context)
{
    BOOL ok = TRUE;
    pthread_mutex_lock(&once->m);
    if (!once->done) { ok = fn(once, parameter, context); if (ok) once->done = 1; }
    pthread_mutex_unlock(&once->m);
    return ok;
}
/* thread priorities are left to the system (compile threads are few and short) */
#define THREAD_PRIORITY_LOWEST (-2)
#define THREAD_PRIORITY_BELOW_NORMAL (-1)
#define THREAD_PRIORITY_NORMAL 0
#define THREAD_PRIORITY_ABOVE_NORMAL 1
static inline HANDLE GetCurrentThread(void) { return NULL; }
static inline BOOL SetThreadPriority(HANDLE thread, int priority) { (void)thread; (void)priority; return TRUE; }
static inline int GetThreadPriority(HANDLE thread) { (void)thread; return THREAD_PRIORITY_NORMAL; }
typedef struct { DWORD dwNumberOfProcessors; } SYSTEM_INFO;
static inline void GetSystemInfo(SYSTEM_INFO* info) { long n = sysconf(_SC_NPROCESSORS_ONLN); info->dwNumberOfProcessors = n > 0 ? (DWORD)n : 1; }

#ifdef __cplusplus
}
#endif
#endif
