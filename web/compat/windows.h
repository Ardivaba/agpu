/*
 * windows.h for the web build (emscripten): the few Win32 calls the sgpu runtime makes outside `#ifdef _WIN32`,
 * on top of POSIX. _WIN32 stays undefined, so code that has a POSIX branch takes it.
 *
 *   files      FindFirstFileA/FindNextFileA, GetFileAttributes[Ex], CreateDirectory, DeleteFile, MoveFileEx, _wfopen
 *   strings    MultiByteToWideChar / WideCharToMultiByte (UTF-8 <-> wchar_t, which is 32-bit here)
 *   time       QueryPerformanceCounter, GetLocalTime
 *   threads    SRWLOCK (no threads: no-ops), CreateThread runs the function inline
 *   processes  CreatePipe/CreateProcess fail: the web build has no shader compilers (shipped mode)
 *   modules    GetModuleFileName: "/sgpu/sgpu.wasm" (physics kernels etc. are looked up next to it)
 */
#ifndef SGPU_WEB_COMPAT_WINDOWS_H
#define SGPU_WEB_COMPAT_WINDOWS_H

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
#include "sgpu_web_prelude.h"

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
typedef void* LPPROC_THREAD_ATTRIBUTE_LIST;
typedef struct { STARTUPINFOA StartupInfo; LPPROC_THREAD_ATTRIBUTE_LIST lpAttributeList; } STARTUPINFOEXA;
typedef struct { STARTUPINFOW StartupInfo; LPPROC_THREAD_ATTRIBUTE_LIST lpAttributeList; } STARTUPINFOEXW;
typedef size_t SIZE_T;
typedef struct { HANDLE hProcess, hThread; DWORD dwProcessId, dwThreadId; } PROCESS_INFORMATION;
typedef enum { GetFileExInfoStandard = 0 } GET_FILEEX_INFO_LEVELS;
typedef struct { DWORD dwFileAttributes; FILETIME ftCreationTime, ftLastAccessTime, ftLastWriteTime; DWORD nFileSizeHigh, nFileSizeLow; } WIN32_FILE_ATTRIBUTE_DATA;
typedef struct {
    DWORD dwFileAttributes; FILETIME ftCreationTime, ftLastAccessTime, ftLastWriteTime; DWORD nFileSizeHigh, nFileSizeLow;
    char cFileName[MAX_PATH];
} WIN32_FIND_DATAA;
typedef struct { int unused; } SRWLOCK;
#define SRWLOCK_INIT { 0 }
typedef DWORD (*LPTHREAD_START_ROUTINE)(void*);

#define ERROR_FILE_NOT_FOUND 2u
#define ERROR_PATH_NOT_FOUND 3u
#define ERROR_NO_MORE_FILES 18u
#define ERROR_FILE_EXISTS 80u
#define ERROR_ALREADY_EXISTS 183u
#define WAIT_TIMEOUT 258u
#define GENERIC_READ 0x80000000u
#define GENERIC_WRITE 0x40000000u
#define FILE_SHARE_READ 1u
#define FILE_SHARE_WRITE 2u
#define FILE_SHARE_DELETE 4u
#define CREATE_NEW 1u
#define CREATE_ALWAYS 2u
#define OPEN_EXISTING 3u
#define MOVEFILE_WRITE_THROUGH 8u
#define EXTENDED_STARTUPINFO_PRESENT 0x00080000u
#define PROC_THREAD_ATTRIBUTE_HANDLE_LIST 0x00020002u
#define ERROR_SHARING_VIOLATION 32u
#define ERROR_ACCESS_DENIED 5u
#define ERROR_LOCK_VIOLATION 33u
/* set by the file calls that the runtime asks about: FindFirstFileA / FindNextFileA, GetFileAttributes[Ex] (hot reload
   tells "no such file" and "no more files" from real failures, comp_gsharp.c) */
extern DWORD sgpu_web_last_error;
static inline DWORD GetLastError(void) { return sgpu_web_last_error; }
static inline DWORD GetCurrentProcessId(void) { return 1; }
static inline LONG InterlockedIncrement(volatile LONG* p) { return ++*p; }
static inline LONG InterlockedDecrement(volatile LONG* p) { return --*p; }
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

/* ---- handles / processes (always fail: no child processes in the browser) */
/* files: a handle from CreateFileW is a real file in the page's file system */
HANDLE CreateFileW(const wchar_t* path, DWORD access, DWORD share, void* sa, DWORD disposition, DWORD attributes, HANDLE template_file);
BOOL GetFileSizeEx(HANDLE h, LARGE_INTEGER* size);
BOOL FlushFileBuffers(HANDLE h);
BOOL GetHandleInformation(HANDLE h, DWORD* flags);
BOOL InitializeProcThreadAttributeList(LPPROC_THREAD_ATTRIBUTE_LIST list, DWORD count, DWORD flags, SIZE_T* size);
BOOL UpdateProcThreadAttribute(LPPROC_THREAD_ATTRIBUTE_LIST list, DWORD flags, size_t attribute, void* value, SIZE_T size, void* previous, SIZE_T* returned);
void DeleteProcThreadAttributeList(LPPROC_THREAD_ATTRIBUTE_LIST list);
DWORD GetEnvironmentVariableW(const wchar_t* name, wchar_t* out, DWORD cap);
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
static inline void AcquireSRWLockExclusive(SRWLOCK* l) { (void)l; }
static inline void ReleaseSRWLockExclusive(SRWLOCK* l) { (void)l; }
static inline void InitializeSRWLock(SRWLOCK* l) { (void)l; }
static inline void AcquireSRWLockShared(SRWLOCK* l) { (void)l; }
static inline void ReleaseSRWLockShared(SRWLOCK* l) { (void)l; }
static inline BOOL TryAcquireSRWLockExclusive(SRWLOCK* l) { (void)l; return TRUE; }
static inline BOOL TryAcquireSRWLockShared(SRWLOCK* l) { (void)l; return TRUE; }

/* ---- threads: the page has one. CreateThread gives none (callers then do the work themselves), so nothing ever waits on a
   condition and nothing else touches a counter: the rest are the single-threaded meanings of the same calls. */
typedef void* PVOID;
typedef struct { int done; } INIT_ONCE, *PINIT_ONCE;
#define INIT_ONCE_STATIC_INIT { 0 }
typedef BOOL (*PINIT_ONCE_FN)(PINIT_ONCE once, PVOID parameter, PVOID* context);
static inline BOOL InitOnceExecuteOnce(PINIT_ONCE once, PINIT_ONCE_FN fn, PVOID parameter, PVOID* context)
{
    if (once->done) return TRUE;
    once->done = 1;
    return fn(once, parameter, context);
}
typedef struct { int unused; } CONDITION_VARIABLE;
#define CONDITION_VARIABLE_INIT { 0 }
static inline BOOL SleepConditionVariableSRW(CONDITION_VARIABLE* c, SRWLOCK* l, DWORD ms, unsigned long flags) { (void)c; (void)l; (void)ms; (void)flags; return FALSE; }
static inline void InitializeConditionVariable(CONDITION_VARIABLE* c) { (void)c; }
static inline void WakeConditionVariable(CONDITION_VARIABLE* c) { (void)c; }
static inline void WakeAllConditionVariable(CONDITION_VARIABLE* c) { (void)c; }
static inline LONG InterlockedExchange(volatile LONG* p, LONG v) { LONG was = *p; *p = v; return was; }
static inline LONG InterlockedCompareExchange(volatile LONG* p, LONG v, LONG expect) { LONG was = *p; if (was == expect) *p = v; return was; }
static inline LONG InterlockedExchangeAdd(volatile LONG* p, LONG v) { LONG was = *p; *p = was + v; return was; }
static inline LONG InterlockedAdd(volatile LONG* p, LONG v) { *p += v; return *p; }
static inline LONGLONG InterlockedIncrement64(volatile LONGLONG* p) { return ++*p; }
static inline LONGLONG InterlockedExchangeAdd64(volatile LONGLONG* p, LONGLONG v) { LONGLONG was = *p; *p = was + v; return was; }
static inline LONGLONG InterlockedAdd64(volatile LONGLONG* p, LONGLONG v) { *p += v; return *p; }
#define THREAD_PRIORITY_LOWEST (-2)
#define THREAD_PRIORITY_BELOW_NORMAL (-1)
#define THREAD_PRIORITY_NORMAL 0
#define THREAD_PRIORITY_ABOVE_NORMAL 1
static inline HANDLE GetCurrentThread(void) { return NULL; }
static inline BOOL SetThreadPriority(HANDLE thread, int priority) { (void)thread; (void)priority; return TRUE; }
static inline int GetThreadPriority(HANDLE thread) { (void)thread; return THREAD_PRIORITY_NORMAL; }
typedef struct { DWORD dwNumberOfProcessors; } SYSTEM_INFO;
static inline void GetSystemInfo(SYSTEM_INFO* info) { info->dwNumberOfProcessors = 1; }
static inline void Sleep(DWORD ms) { (void)ms; }

#ifdef __cplusplus
}
#endif
#endif
