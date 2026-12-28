/* comp_gsharp.c — GPU# (.gs) component sources in Code/.
 *
 * GPU# is a compiler front end only: gsc (tools/gsharp, built into build/gsharp/) turns every .gs file of the
 * Code folder into ordinary component GLSL (one file per component type), which the rest of the module treats exactly
 * like hand-written component files. The generated GLSL lives in <project>/.sgpu/cache/gsharp/<hash>/, keyed by a hash
 * of every input (the .gs and .glsl files of Code/, project.json, ProjectSettings/Input.config), next to the SPIR-V
 * cache: a published game ships both, so it runs with neither gsc nor glslang. With compilers available (a tool folder:
 * --tools, SGPU_TOOL_DIR, the editor) a missing entry is compiled by a persistent `gsc --server` child process (Roslyn
 * stays warm, so hot reload on save is fast), falling back to a one-shot `gsc` run.
 */
#include "comp_gsharp.h"
#include "cJSON.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <windows.h>
#ifdef __EMSCRIPTEN__
#include <sys/time.h>
#endif

#define GS_VERSION "gsharp-1"

/* ------------------------------------------------------------------ inputs */

typedef struct gs_list { char (*rel)[512]; uint32_t count, cap; uint32_t gs_count; } gs_list;

static bool has_ext(const char* name, const char* ext)
{
    size_t n = strlen(name), e = strlen(ext);
    return n > e && _stricmp(name + n - e, ext) == 0;
}
/* what gsc compiles: GPU# (.gs) and GSX (.gsx: GPU# with JSX, docs/gsx.md) */
static bool is_source(const char* name) { return has_ext(name, ".gs") || has_ext(name, ".gsx"); }
/* every file of Code/ the compilation reads: the sources, the GLSL components and the stylesheets of GSX */
static bool is_input(const char* name) { return is_source(name) || has_ext(name, ".glsl") || has_ext(name, ".css"); }

static void walk(const char* root, const char* sub, gs_list* l)
{
    char pattern[1400];
    snprintf(pattern, sizeof pattern, "%s/%s*", root, sub);
    WIN32_FIND_DATAA fd;
    HANDLE h = FindFirstFileA(pattern, &fd);
    if (h == INVALID_HANDLE_VALUE) return;
    do {
        if (fd.cFileName[0] == '.') continue;
        char rel[512];
        snprintf(rel, sizeof rel, "%s%s", sub, fd.cFileName);
        if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) {
            char nsub[512];
            snprintf(nsub, sizeof nsub, "%s/", rel);
            walk(root, nsub, l);
            continue;
        }
        bool gs = is_source(fd.cFileName);
        if (!is_input(fd.cFileName)) continue;
        if (l->count == l->cap) {
            uint32_t cap = l->cap ? l->cap * 2 : 16;
            void* p = realloc(l->rel, (size_t)cap * sizeof *l->rel);
            if (!p) break;
            l->rel = p;
            l->cap = cap;
        }
        snprintf(l->rel[l->count++], 512, "%s", rel);
        if (gs) l->gs_count++;
    } while (FindNextFileA(h, &fd));
    FindClose(h);
}

static int cmp_rel(const void* a, const void* b) { return strcmp((const char*)a, (const char*)b); }

static uint64_t hash_file(const char* path, uint64_t h)
{
    size_t size = 0;
    char* text = sg_read_file(path, &size);
    h = sg_hash64(path[0] ? "f" : "-", 1, h);
    if (text) { h = sg_hash64(text, size, h); free(text); }
    return h;
}

/* but: names a line ("Code/News.gs"), files each machine may have its own of; NULL: none */
uint64_t comp_sources_hash(const char* code_dir, const char* but)
{
    gs_list l = { 0 };
    uint64_t h = 1469598103934665603ull;
    walk(code_dir, "", &l);
    if (l.count > 1) qsort(l.rel, l.count, sizeof *l.rel, cmp_rel);
    for (uint32_t i = 0; i < l.count; i++) {
        char full[1700], line[520];
        snprintf(line, sizeof line, "Code/%s", l.rel[i]);
        size_t len = strlen(line);
        const char* own = but;
        while (own && *own && !(!strncmp(own, line, len) && (own[len] == '\n' || !own[len]))) { own = strchr(own, '\n'); if (own) own++; }
        if (own && *own) continue;
        snprintf(full, sizeof full, "%s/%s", code_dir, l.rel[i]);
        h = sg_hash64(l.rel[i], strlen(l.rel[i]) + 1, h);
        h = hash_file(full, h);
    }
    free(l.rel);
    return h;
}

typedef struct gs_meta {
    char rel[512];
    FILETIME write_time;
    DWORD size_low, size_high;
} gs_meta;
typedef struct gs_meta_list { gs_meta* items; uint32_t count, cap; } gs_meta_list;

/* Enumeration already returns these attributes; an unchanged source tree requires no per-source file opens. */
static bool walk_metadata(const char* root, const char* sub, gs_meta_list* list)
{
    char pattern[1400];
    int len = snprintf(pattern, sizeof pattern, "%s/%s*", root, sub);
    if (len < 0 || (size_t)len >= sizeof pattern) return false;
    WIN32_FIND_DATAA fd;
    HANDLE search = FindFirstFileA(pattern, &fd);
    if (search == INVALID_HANDLE_VALUE) {
        if (GetLastError() != ERROR_FILE_NOT_FOUND) return false;
        /* Empty directories are valid; a missing/inaccessible directory is not an unchanged tree. */
        pattern[len - 1] = 0;
        DWORD attributes = GetFileAttributesA(pattern);
        return attributes != INVALID_FILE_ATTRIBUTES && (attributes & FILE_ATTRIBUTE_DIRECTORY) != 0;
    }
    bool ok = true;
    do {
        if (fd.cFileName[0] == '.') continue;   /* same hidden-entry rule as source discovery */
        char rel[512];
        len = snprintf(rel, sizeof rel, "%s%s", sub, fd.cFileName);
        if (len < 0 || (size_t)len >= sizeof rel) { ok = false; break; }
        if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) {
            char next[512];
            len = snprintf(next, sizeof next, "%s/", rel);
            if (len < 0 || (size_t)len >= sizeof next || !walk_metadata(root, next, list)) { ok = false; break; }
            continue;
        }
        if (!is_input(fd.cFileName)) continue;
        if (list->count == list->cap) {
            if (list->cap > UINT32_MAX / 2) { ok = false; break; }
            uint32_t capacity = list->cap ? list->cap * 2 : 16;
            if ((size_t)capacity > SIZE_MAX / sizeof *list->items) { ok = false; break; }
            gs_meta* items = realloc(list->items, (size_t)capacity * sizeof *list->items);
            if (!items) { ok = false; break; }
            list->items = items;
            list->cap = capacity;
        }
        gs_meta* item = &list->items[list->count++];
        memcpy(item->rel, rel, (size_t)len + 1);
        item->write_time = fd.ftLastWriteTime;
        item->size_low = fd.nFileSizeLow;
        item->size_high = fd.nFileSizeHigh;
    } while (FindNextFileA(search, &fd));
    if (ok && GetLastError() != ERROR_NO_MORE_FILES) ok = false;
    FindClose(search);
    return ok;
}

static uint64_t hash_metadata(uint64_t hash, const FILETIME* write_time, DWORD size_low, DWORD size_high)
{
    hash = sg_hash64(write_time, sizeof *write_time, hash);
    hash = sg_hash64(&size_low, sizeof size_low, hash);
    return sg_hash64(&size_high, sizeof size_high, hash);
}

/* Missing optional inputs have an explicit marker, so creation/deletion changes the fingerprint. Other stat errors
   must not look like absence: normal discovery gets a chance to diagnose them and the next precheck retries. */
static bool stamp_file(const char* path, const char* identity, bool required, uint64_t* hash)
{
    *hash = sg_hash64(identity, strlen(identity) + 1, *hash);
    WIN32_FILE_ATTRIBUTE_DATA attributes;
    if (!GetFileAttributesExA(path, GetFileExInfoStandard, &attributes)) {
        DWORD error = GetLastError();
        if (required || (error != ERROR_FILE_NOT_FOUND && error != ERROR_PATH_NOT_FOUND)) return false;
        *hash = sg_hash64("-", 1, *hash);
        return true;
    }
    if (attributes.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) return false;
    *hash = sg_hash64("f", 1, *hash);
    *hash = hash_metadata(*hash, &attributes.ftLastWriteTime, attributes.nFileSizeLow, attributes.nFileSizeHigh);
    return true;
}

static bool absolute_path(const char* path, char* out, size_t capacity)
{
    DWORD length = GetFullPathNameA(path, (DWORD)capacity, out, NULL);
    if (!length || (size_t)length >= capacity) return false;
    for (char* p = out; *p; p++) if (*p == '\\') *p = '/';
    return true;
}

/* ------------------------------------------------------------------ the compiler process */

static SRWLOCK g_lock = SRWLOCK_INIT;
static HANDLE g_proc, g_in, g_out;   /* gsc --server: its process, our end of its stdin, our end of its stdout */

/* gsc.exe on Windows; elsewhere the .NET host of the same build is called gsc */
#ifdef _WIN32
#define GSC_EXE "gsc.exe"
#else
#define GSC_EXE "gsc"
#endif

static bool find_gsc(char* out, size_t cap, const char* tools)
{
    if (sg_baked_only()) return false;   /* SG_CONTEXT_BAKED_ONLY: the generated GLSL the export baked, nothing else */
    const char* env = getenv("SGPU_GSC");
    if (env && env[0] && sg_file_exists(env)) { snprintf(out, cap, "%s", env); return true; }
    if (tools && tools[0]) {
        const char* rel[] = { GSC_EXE, "gsharp/" GSC_EXE };
        for (int i = 0; i < 2; i++) { sg_path_join(out, cap, tools, rel[i]); if (sg_file_exists(out)) return true; }
    }
    /* next to the library: build/sgpu.dll or build/libsgpu.dylib → build/gsharp/gsc(.exe) (dotnet build tools/gsharp/gsc);
       a library in a private build folder (build.mjs --build-dir, a folder below the repository) → ../build/gsharp */
    HMODULE self = NULL;
    char dll[1024], dir[1024];
    if (GetModuleHandleExA(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT, (LPCSTR)&find_gsc, &self)
        && GetModuleFileNameA(self, dll, sizeof dll)) {
        for (char* p = dll; *p; p++) if (*p == '\\') *p = '/';
        sg_path_dir(dll, dir, sizeof dir);
        const char* rel[] = { "gsharp/" GSC_EXE, "../gsharp/" GSC_EXE, "../build/gsharp/" GSC_EXE };
        for (int i = 0; i < 3; i++) { sg_path_join(out, cap, dir, rel[i]); if (sg_file_exists(out)) return true; }
        /* a copy of the library further below the repository (editor-rs/target/debug/sgpu.dll): the nearest
           ancestor with build/gsharp/gsc(.exe) */
        char up[1024];
        for (int depth = 0; depth < 6; depth++) {
            sg_path_dir(dir, up, sizeof up);
            if (!up[0] || strcmp(up, dir) == 0) break;
            snprintf(dir, sizeof dir, "%s", up);
            sg_path_join(out, cap, dir, "build/gsharp/" GSC_EXE);
            if (sg_file_exists(out)) return true;
        }
    }
    return false;
}

static char g_server_stamp[32];

static bool compiler_metadata(uint64_t* hash, bool* found, const char* tools)
{
    char selected[1024], gsc[1024], dir[1024];
    *found = find_gsc(selected, sizeof selected, tools);
    if (!*found) { *hash = sg_hash64("no-gsc", 7, *hash); return true; }
    if (!absolute_path(selected, gsc, sizeof gsc)) return false;
    if (!stamp_file(gsc, gsc, true, hash)) return false;
    sg_path_dir(gsc, dir, sizeof dir);
    const char* files[] = { "gsc.dll", "GSharp.Compiler.dll", "GSharp.Api.dll" };
    for (int i = 0; i < 3; i++) {
        char path[1100];
        int length = snprintf(path, sizeof path, "%s/%s", dir, files[i]);
        if (length < 0 || (size_t)length >= sizeof path || !stamp_file(path, files[i], false, hash)) return false;
    }
    return true;
}

/* identity of the compiler build (sizes and times of gsc and its assemblies): generated GLSL from another build is
   regenerated when a compiler is available */
static bool compiler_stamp(char* out, size_t cap, const char* tools)
{
    uint64_t h = 1469598103934665603ull;
    bool found = false;
    if (!compiler_metadata(&h, &found, tools) || !found) return false;
    /* switches the compiler reads from the environment change what it generates too (SGPU_UI_PARTS=0: no UI parts) */
    const char* parts = getenv("SGPU_UI_PARTS");
    h = sg_hash64(parts ? parts : "", parts ? strlen(parts) : 0, h);
    snprintf(out, cap, "%016llx", (unsigned long long)h);
    return true;
}


/* The game code of the project's libraries: <project>/.sgpu/libraries.json, {"libraries": [{"name", "code": path |
   null}]}, written by the libraries resolver (gsc reads the same file and compiles those roots with Code/). */
#define GS_MAX_LIBRARIES 32
static uint32_t library_roots(const char* project, char (*dirs)[1024], char (*names)[128], uint32_t max)
{
    char path[1200];
    snprintf(path, sizeof path, "%s/.sgpu/libraries.json", project);
    char* text = sg_file_exists(path) ? sg_read_file(path, NULL) : NULL;
    if (!text) return 0;
    cJSON* root = cJSON_Parse(text);
    free(text);
    uint32_t n = 0;
    const cJSON* e;
    cJSON_ArrayForEach(e, cJSON_GetObjectItem(root, "libraries")) {
        const cJSON* code = cJSON_GetObjectItem(e, "code");
        const cJSON* name = cJSON_GetObjectItem(e, "name");
        if (n >= max || !cJSON_IsString(code) || !code->valuestring[0]) continue;
        snprintf(dirs[n], 1024, "%s", code->valuestring);
        snprintf(names[n], 128, "%s", cJSON_IsString(name) ? name->valuestring : "");
        n++;
    }
    cJSON_Delete(root);
    return n;
}

bool comp_source_stamp(const char* code_dir, const char* rel_prefix, uint64_t* stamp)
{
    if (!code_dir || !code_dir[0] || !rel_prefix || !stamp) return false;
    char root[1024], project[1024];
    if (!absolute_path(code_dir, root, sizeof root)) return false;
    gs_meta_list list = { 0 };
    if (!walk_metadata(root, "", &list)) { free(list.items); return false; }
    if (list.count > 1) qsort(list.items, list.count, sizeof *list.items, cmp_rel);
    uint64_t hash = sg_hash64("source-metadata-1", 17, 1469598103934665603ull);
    hash = sg_hash64(GS_VERSION, strlen(GS_VERSION) + 1, hash);
    hash = sg_hash64(root, strlen(root) + 1, hash);
    hash = sg_hash64(rel_prefix, strlen(rel_prefix) + 1, hash);
    hash = sg_hash64(&list.count, sizeof list.count, hash);
    for (uint32_t i = 0; i < list.count; i++) {
        const gs_meta* item = &list.items[i];
        hash = sg_hash64(item->rel, strlen(item->rel) + 1, hash);
        hash = hash_metadata(hash, &item->write_time, item->size_low, item->size_high);
    }
    free(list.items);
    sg_path_dir(root, project, sizeof project);
    const char* extra[] = { "project.json", "ProjectSettings/Input.config", "../ProjectSettings/Input.config", ".sgpu/libraries.json" };
    for (int i = 0; i < 4; i++) {
        char path[1100];
        int length = snprintf(path, sizeof path, "%s/%s", project, extra[i]);
        if (length < 0 || (size_t)length >= sizeof path || !stamp_file(path, extra[i], false, &hash)) return false;
    }
    {   /* the libraries' game code: a change there is a change of the sources */
        static char dirs[GS_MAX_LIBRARIES][1024], names[GS_MAX_LIBRARIES][128];
        uint32_t nl = library_roots(project, dirs, names, GS_MAX_LIBRARIES);
        for (uint32_t k = 0; k < nl; k++) {
            gs_meta_list ll = { 0 };
            if (!walk_metadata(dirs[k], "", &ll)) { free(ll.items); return false; }
            if (ll.count > 1) qsort(ll.items, ll.count, sizeof *ll.items, cmp_rel);
            hash = sg_hash64(names[k], strlen(names[k]) + 1, hash);
            for (uint32_t i = 0; i < ll.count; i++) {
                hash = sg_hash64(ll.items[i].rel, strlen(ll.items[i].rel) + 1, hash);
                hash = hash_metadata(hash, &ll.items[i].write_time, ll.items[i].size_low, ll.items[i].size_high);
            }
            free(ll.items);
        }
    }
    bool found = false;
    if (!compiler_metadata(&hash, &found, sg_process_tool_dir())) return false;
    *stamp = hash;
    return true;
}

#ifndef _WIN32
/* ---- POSIX: the same server protocol over two pipes; g_proc is only "a server is running" here */
#include <fcntl.h>
#include <signal.h>
#include <spawn.h>
#include <sys/wait.h>
#include <unistd.h>
extern char** environ;

static pid_t g_pid;
static int   g_in_fd = -1, g_out_fd = -1;

static void server_stop(void)
{
    if (g_in_fd >= 0) { (void)!write(g_in_fd, "\n", 1); close(g_in_fd); g_in_fd = -1; }
    if (g_out_fd >= 0) { close(g_out_fd); g_out_fd = -1; }
    if (g_pid > 0) {
        /* an empty line and a closed stdin end the server; give it 2 s like the Windows path */
        int status = 0;
        bool gone = false;
        for (int i = 0; i < 200 && !gone; i++) {
            gone = waitpid(g_pid, &status, WNOHANG) != 0;
            if (!gone) usleep(10000);
        }
        if (!gone) { kill(g_pid, SIGKILL); waitpid(g_pid, &status, 0); }
        g_pid = 0;
    }
    g_proc = NULL;
}

static bool server_start(const char* gsc)
{
    int in_pipe[2], out_pipe[2];
    if (pipe(in_pipe) != 0) return false;
    if (pipe(out_pipe) != 0) { close(in_pipe[0]); close(in_pipe[1]); return false; }
    /* our ends are not for children (this one, or a compiler another thread starts) */
    fcntl(in_pipe[1], F_SETFD, FD_CLOEXEC);
    fcntl(out_pipe[0], F_SETFD, FD_CLOEXEC);
    posix_spawn_file_actions_t fa;
    posix_spawn_file_actions_init(&fa);
    posix_spawn_file_actions_adddup2(&fa, in_pipe[0], 0);
    posix_spawn_file_actions_adddup2(&fa, out_pipe[1], 1);
    posix_spawn_file_actions_addclose(&fa, in_pipe[0]);
    posix_spawn_file_actions_addclose(&fa, out_pipe[1]);
    char* argv[] = { (char*)gsc, "--server", NULL };
    pid_t pid = 0;
    int err = posix_spawn(&pid, gsc, &fa, NULL, argv, environ);
    posix_spawn_file_actions_destroy(&fa);
    close(in_pipe[0]);
    close(out_pipe[1]);
    if (err != 0) { close(in_pipe[1]); close(out_pipe[0]); return false; }
    signal(SIGPIPE, SIG_IGN);   /* a server that died is a failed write, not the end of this process */
    g_pid = pid;
    g_in_fd = in_pipe[1];
    g_out_fd = out_pipe[0];
    g_proc = (HANDLE)(intptr_t)1;
    return true;
}

static bool write_all(int fd, const char* data, size_t len)
{
    while (len) {
        ssize_t n = write(fd, data, len);
        if (n < 0 && errno == EINTR) continue;
        if (n <= 0) return false;
        data += n;
        len -= (size_t)n;
    }
    return true;
}

static bool server_call(const char* request, sg_str* reply)
{
    if (!write_all(g_in_fd, request, strlen(request)) || !write_all(g_in_fd, "\n", 1)) return false;
    char buf[4096];
    for (;;) {
        ssize_t r = read(g_out_fd, buf, sizeof buf);
        if (r < 0 && errno == EINTR) continue;
        if (r <= 0) return false;
        sg_str_appendn(reply, buf, (size_t)r);
        if (reply->len && reply->data[reply->len - 1] == '\n') return true;
    }
}

static bool run_once(const char* gsc, const char* code_dir, const char* out_dir, const char* shown, const char* project_dir)
{
    char cmd[4400];
    snprintf(cmd, sizeof cmd, "\"%s\" \"%s\" --out \"%s\" --shown-prefix \"%s\" --project \"%s\"", gsc, code_dir, out_dir, shown, project_dir);
    return sg_run_process(cmd, NULL) != -1;
}
#else
static void server_stop(void)
{
    if (g_in) { DWORD w; WriteFile(g_in, "\n", 1, &w, NULL); CloseHandle(g_in); g_in = NULL; }
    if (g_out) { CloseHandle(g_out); g_out = NULL; }
    if (g_proc) {
        if (WaitForSingleObject(g_proc, 2000) != WAIT_OBJECT_0) TerminateProcess(g_proc, 1);
        CloseHandle(g_proc);
        g_proc = NULL;
    }
}

static bool server_start(const char* gsc)
{
    SECURITY_ATTRIBUTES sa = { sizeof sa, NULL, TRUE };
    HANDLE in_r, in_w, out_r, out_w;
    if (!CreatePipe(&in_r, &in_w, &sa, 0)) return false;
    if (!CreatePipe(&out_r, &out_w, &sa, 0)) { CloseHandle(in_r); CloseHandle(in_w); return false; }
    SetHandleInformation(in_w, HANDLE_FLAG_INHERIT, 0);
    SetHandleInformation(out_r, HANDLE_FLAG_INHERIT, 0);
    /* the child inherits only its pipe ends (and stderr when that is inheritable): with a plain bInheritHandles it would
       get every inheritable handle of this process (open files, other children's pipes) and keep them open as long as
       the server lives, which races renames of those files (core sg_run_process does the same) */
    HANDLE inherit[3];
    DWORD ni = 0, hf = 0;
    inherit[ni++] = in_r;
    inherit[ni++] = out_w;
    HANDLE err = GetStdHandle(STD_ERROR_HANDLE);
    bool err_ok = err && err != INVALID_HANDLE_VALUE && GetHandleInformation(err, &hf) && (hf & HANDLE_FLAG_INHERIT);
    if (err_ok) inherit[ni++] = err;
    STARTUPINFOEXA si;
    memset(&si, 0, sizeof si);
    si.StartupInfo.cb = sizeof si;
    si.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
    si.StartupInfo.hStdInput = in_r;
    si.StartupInfo.hStdOutput = out_w;
    si.StartupInfo.hStdError = err_ok ? err : NULL;
    SIZE_T attr_bytes = 0;
    InitializeProcThreadAttributeList(NULL, 1, 0, &attr_bytes);
    LPPROC_THREAD_ATTRIBUTE_LIST attrs = attr_bytes ? (LPPROC_THREAD_ATTRIBUTE_LIST)malloc(attr_bytes) : NULL;
    bool attrs_ok = attrs && InitializeProcThreadAttributeList(attrs, 1, 0, &attr_bytes);
    DWORD flags = CREATE_NO_WINDOW;
    if (attrs_ok && UpdateProcThreadAttribute(attrs, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, inherit, ni * sizeof(HANDLE), NULL, NULL)) {
        si.lpAttributeList = attrs;
        flags |= EXTENDED_STARTUPINFO_PRESENT;
    }
    PROCESS_INFORMATION pi = { 0 };
    char cmd[1200];
    snprintf(cmd, sizeof cmd, "\"%s\" --server", gsc);
    BOOL ok = CreateProcessA(NULL, cmd, NULL, NULL, TRUE, flags, NULL, NULL, &si.StartupInfo, &pi);
    if (attrs_ok) DeleteProcThreadAttributeList(attrs);
    free(attrs);
    CloseHandle(in_r);
    CloseHandle(out_w);
    if (!ok) { CloseHandle(in_w); CloseHandle(out_r); return false; }
    CloseHandle(pi.hThread);
    g_proc = pi.hProcess;
    g_in = in_w;
    g_out = out_r;
    return true;
}

/* one request line → one reply line (false if the server died: the caller restarts it once) */
static bool server_call(const char* request, sg_str* reply)
{
    DWORD w;
    size_t len = strlen(request);
    if (!WriteFile(g_in, request, (DWORD)len, &w, NULL) || w != len || !WriteFile(g_in, "\n", 1, &w, NULL)) return false;
    char buf[4096];
    for (;;) {
        DWORD r = 0;
        if (!ReadFile(g_out, buf, sizeof buf, &r, NULL) || r == 0) return false;
        sg_str_appendn(reply, buf, r);
        if (reply->len && reply->data[reply->len - 1] == '\n') return true;
    }
}

static bool run_once(const char* gsc, const char* code_dir, const char* out_dir, const char* shown, const char* project_dir)
{
    char cmd[4400];
    snprintf(cmd, sizeof cmd, "\"%s\" \"%s\" --out \"%s\" --shown-prefix \"%s\" --project \"%s\"", gsc, code_dir, out_dir, shown, project_dir);
    STARTUPINFOA si = { sizeof si };
    PROCESS_INFORMATION pi = { 0 };
    if (!CreateProcessA(NULL, cmd, NULL, NULL, FALSE, CREATE_NO_WINDOW, NULL, NULL, &si, &pi)) return false;
    WaitForSingleObject(pi.hProcess, INFINITE);
    CloseHandle(pi.hThread);
    CloseHandle(pi.hProcess);
    return true;
}

#endif

/* compiles code_dir into out_dir (gsc writes manifest.json, diagnostics.txt, <Type>.glsl, ok) */
static sg_result compile(const char* code_dir, const char* out_dir, const char* shown, const char* project_dir,
                         const char* tools, const char* stamp, sg_str* diag)
{
#ifdef __EMSCRIPTEN__
    /* the web: the compiler is the page's (web/compat/tools_web.c, Module.sgpuTools.gsc), which writes out_dir as gsc does */
    extern int sgw_gsc(const char* code_dir, const char* out_dir, const char* shown, const char* project_dir, char** message);
    (void)tools; (void)stamp;
    char* message = NULL;
    if (sgw_gsc(code_dir, out_dir, shown, project_dir, &message) != 0) {
        sg_str_appendf(diag, "%serror: %s\n", shown, message ? message : "the GPU# compiler isn't available");
        free(message);
        return SG_ERROR_COMPILE;
    }
    return SG_OK;
#else
    char gsc[1024];
    /* a server started from an older compiler build: restart it */
    if (g_proc && strcmp(g_server_stamp, stamp) != 0) server_stop();
    snprintf(g_server_stamp, sizeof g_server_stamp, "%s", stamp);
    if (!find_gsc(gsc, sizeof gsc, tools)) {
        sg_str_appendf(diag, "%serror: the GPU# compiler (" GSC_EXE ") wasn't found: build it (dotnet build tools/gsharp/gsc → build/gsharp/" GSC_EXE ") or set SGPU_GSC\n", shown);
        return SG_ERROR_COMPILE;
    }
    cJSON* req = cJSON_CreateObject();
    cJSON_AddStringToObject(req, "code", code_dir);
    cJSON_AddStringToObject(req, "out", out_dir);
    cJSON_AddStringToObject(req, "shown", shown);
    cJSON_AddStringToObject(req, "project", project_dir);
    char* line = cJSON_PrintUnformatted(req);
    cJSON_Delete(req);
    bool done = false;
    for (int attempt = 0; attempt < 2 && !done && line; attempt++) {
        if (!g_proc && !server_start(gsc)) break;
        sg_str reply = { 0 };
        if (server_call(line, &reply)) done = true;
        else server_stop();
        sg_str_free(&reply);
    }
    free(line);
    if (!done && !run_once(gsc, code_dir, out_dir, shown, project_dir)) {
        sg_str_appendf(diag, "%serror: couldn't run the GPU# compiler %s\n", shown, gsc);
        return SG_ERROR_COMPILE;
    }
    return SG_OK;
#endif
}

/* keeps the newest few generated folders */
static void prune(const char* gs_root, const char* keep)
{
    typedef struct { char name[64]; FILETIME t; } ent;
    ent e[64];
    int n = 0;
    char pattern[1100];
    snprintf(pattern, sizeof pattern, "%s/*", gs_root);
    WIN32_FIND_DATAA fd;
    HANDLE h = FindFirstFileA(pattern, &fd);
    if (h == INVALID_HANDLE_VALUE) return;
    do {
        if (fd.cFileName[0] == '.' || !(fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) || n >= 64) continue;
        if (strcmp(fd.cFileName, keep) == 0) continue;
        snprintf(e[n].name, sizeof e[n].name, "%s", fd.cFileName);
        e[n].t = fd.ftLastWriteTime;
        n++;
    } while (FindNextFileA(h, &fd));
    FindClose(h);
    const int keep_count = 8;
    while (n > keep_count) {
        int oldest = 0;
        for (int i = 1; i < n; i++) if (CompareFileTime(&e[i].t, &e[oldest].t) < 0) oldest = i;
        char dir[1200], file[1400];
        snprintf(dir, sizeof dir, "%s/%s", gs_root, e[oldest].name);
        snprintf(pattern, sizeof pattern, "%s/*", dir);
        h = FindFirstFileA(pattern, &fd);
        if (h != INVALID_HANDLE_VALUE) {
            do {
                if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) continue;
                snprintf(file, sizeof file, "%s/%s", dir, fd.cFileName);
                DeleteFileA(file);
            } while (FindNextFileA(h, &fd));
            FindClose(h);
        }
        RemoveDirectoryA(dir);
        e[oldest] = e[--n];
    }
}

/* ------------------------------------------------------------------ discovery */

static SRWLOCK g_key_lock = SRWLOCK_INIT;      /* (its lists are static) */

/* what the generated folder is named after: every input of the GPU# compiler. false: no .gs files */
static bool inputs_key(const char* code_dir, const char* rel_prefix, const char* project, uint64_t* hash)
{
    gs_list l = { 0 };
    walk(code_dir, "", &l);
    static char lib_dirs[GS_MAX_LIBRARIES][1024], lib_names[GS_MAX_LIBRARIES][128];
    uint32_t lib_count = library_roots(project, lib_dirs, lib_names, GS_MAX_LIBRARIES), lib_sources = 0;
    gs_list libs[GS_MAX_LIBRARIES] = { 0 };
    for (uint32_t k = 0; k < lib_count; k++) { walk(lib_dirs[k], "", &libs[k]); lib_sources += libs[k].gs_count; }
    if (!l.gs_count && !lib_sources) { free(l.rel); for (uint32_t k = 0; k < lib_count; k++) free(libs[k].rel); return false; }
    if (l.count > 1) qsort(l.rel, l.count, sizeof *l.rel, cmp_rel);

    uint64_t h = sg_hash64(GS_VERSION, strlen(GS_VERSION), 1469598103934665603ull);
    h = sg_hash64(rel_prefix, strlen(rel_prefix), h);
    for (uint32_t i = 0; i < l.count; i++) {
        char full[1100];
        snprintf(full, sizeof full, "%s/%s", code_dir, l.rel[i]);
        h = sg_hash64(l.rel[i], strlen(l.rel[i]) + 1, h);
        h = hash_file(full, h);
    }
    free(l.rel);
    for (uint32_t k = 0; k < lib_count; k++) {   /* the libraries' game code, compiled with the project's */
        if (libs[k].count > 1) qsort(libs[k].rel, libs[k].count, sizeof *libs[k].rel, cmp_rel);
        h = sg_hash64(lib_names[k], strlen(lib_names[k]) + 1, h);
        for (uint32_t i = 0; i < libs[k].count; i++) {
            char full[1600];
            snprintf(full, sizeof full, "%s/%s", lib_dirs[k], libs[k].rel[i]);
            h = sg_hash64(libs[k].rel[i], strlen(libs[k].rel[i]) + 1, h);
            h = hash_file(full, h);
        }
        free(libs[k].rel);
    }
    const char* extra[] = { "project.json", "ProjectSettings/Input.config", "../ProjectSettings/Input.config" };
    for (int i = 0; i < 3; i++) {
        char p[1100];
        sg_path_join(p, sizeof p, project, extra[i]);
        h = hash_file(sg_file_exists(p) ? p : "", h);
    }
    *hash = h;
    return true;
}

bool comp_gsharp_key(const char* code_dir, const char* rel_prefix, char* out, size_t cap)
{
    char project[1024];
    uint64_t h = 0;
    sg_path_dir(code_dir, project, sizeof project);
    AcquireSRWLockExclusive(&g_key_lock);
    bool ok = inputs_key(code_dir, rel_prefix, project, &h);
    ReleaseSRWLockExclusive(&g_key_lock);
    if (ok) snprintf(out, cap, "%016llx", (unsigned long long)h); else if (cap) out[0] = 0;
    return ok;
}

/* the generated folder for code_dir (compiling it when needed); *hash = the inputs' hash. false: no .gs files */
static bool prepare(const char* code_dir, const char* rel_prefix, const char* tools,
                    char* gen, size_t cap, uint64_t* hash, sg_result* result, sg_str* diag)
{
    *result = SG_OK;
    char project[1024];
    uint64_t h = 0;
    sg_path_dir(code_dir, project, sizeof project);
    AcquireSRWLockExclusive(&g_key_lock);
    bool any = inputs_key(code_dir, rel_prefix, project, &h);
    ReleaseSRWLockExclusive(&g_key_lock);
    if (!any) return false;
    *hash = h;

    char root[1100];
    sg_path_join(root, sizeof root, project, ".sgpu/cache/gsharp");
    char name[32];
    snprintf(name, sizeof name, "%016llx", (unsigned long long)h);
    snprintf(gen, cap, "%s/%s", root, name);
    char manifest[1200];
    snprintf(manifest, sizeof manifest, "%s/manifest.json", gen);
    char glslang[1024];
    bool can_compile = tools && tools[0] && sg_find_tool(tools, "glslang", glslang, sizeof glslang);   /* compilers available (not a shipped game) */
    char stamp[32] = { 0 }, stamp_path[1200];
    snprintf(stamp_path, sizeof stamp_path, "%s/compiler.stamp", gen);
    if (can_compile) compiler_stamp(stamp, sizeof stamp, tools);
    if (sg_file_exists(manifest)) {
#ifdef __EMSCRIPTEN__
        /* the web: what the export generated (by the native compiler) is used as it is; the page's compiler only runs
           for sources that changed. The folder becomes the newest again, which is how the page finds the one in use. */
        utimes(gen, NULL);
        return true;
#endif
        /* shipped (no compilers): whatever was generated. With a compiler: only what this compiler build generated */
        if (!can_compile || !stamp[0]) return true;
        char* old = sg_read_file(stamp_path, NULL);
        bool same = old && strcmp(old, stamp) == 0;
        free(old);
        if (same) return true;
    }
    if (!can_compile) {
        sg_str_appendf(diag, "%serror: no generated GLSL for the GPU# (.gs) sources of this project (%s) and no compilers in this "
                       "build: compile the project with the A&GPU editor or sgpu-player --tools\n", rel_prefix, name);
        *result = SG_ERROR_COMPILE;
        return true;
    }
    sg_mkdirs(root);
    AcquireSRWLockExclusive(&g_lock);
    {   /* gsc is another process: it writes into the real folder (a read-only game root's overlay, sg_set_file_system) */
        char wgen[1300];
        sg_vfs_map(gen, wgen, sizeof wgen, SG_VFS_WRITE);
        sg_mkdirs(gen);
        *result = compile(code_dir, wgen, rel_prefix, project, tools, stamp, diag);
    }
    if (*result == SG_OK && sg_file_exists(manifest) && stamp[0]) sg_write_file(stamp_path, stamp, strlen(stamp));
    ReleaseSRWLockExclusive(&g_lock);
    if (*result == SG_OK && !sg_file_exists(manifest)) {
        sg_str_appendf(diag, "%serror: the GPU# compiler produced no output in %s\n", rel_prefix, gen);
        *result = SG_ERROR_COMPILE;
    }
    if (*result == SG_OK) prune(root, name);
    return true;
}

sg_result comp_gsharp_discover(const char* code_dir, const char* rel_prefix, comp_file** files, uint32_t* n, uint32_t* cap, sg_str* diag)
{
    return comp_gsharp_discover_with_tools(code_dir, rel_prefix, sg_process_tool_dir(), files, n, cap, diag);
}

sg_result comp_gsharp_discover_with_tools(const char* code_dir, const char* rel_prefix, const char* tool_dir,
                                         comp_file** files, uint32_t* n, uint32_t* cap, sg_str* diag)
{
    char gen[1200];
    uint64_t hash = 0;
    sg_result r = SG_OK;
    if (!prepare(code_dir, rel_prefix, tool_dir, gen, sizeof gen, &hash, &r, diag)) return SG_OK;
    if (r) return r;

    char path[1400];
    snprintf(path, sizeof path, "%s/manifest.json", gen);
    char* text = sg_read_file(path, NULL);
    cJSON* m = text ? cJSON_Parse(text) : NULL;
    free(text);
    if (!m) { sg_str_appendf(diag, "%serror: unreadable GPU# output %s\n", rel_prefix, path); return SG_ERROR_COMPILE; }
    sg_cache_note(path);
    const cJSON* d = cJSON_GetObjectItemCaseSensitive(m, "diagnostics");
    if (cJSON_IsString(d) && d->valuestring[0]) sg_str_append(diag, d->valuestring);
    if (!cJSON_IsTrue(cJSON_GetObjectItemCaseSensitive(m, "ok"))) { cJSON_Delete(m); return SG_ERROR_COMPILE; }

    const cJSON* types = cJSON_GetObjectItemCaseSensitive(m, "types");
    const cJSON* t;
    size_t pl = strlen(rel_prefix);
    cJSON_ArrayForEach(t, types) {
        const cJSON* name = cJSON_GetObjectItemCaseSensitive(t, "name");
        const cJSON* source = cJSON_GetObjectItemCaseSensitive(t, "source");
        if (!cJSON_IsString(name) || !cJSON_IsString(source)) continue;
        snprintf(path, sizeof path, "%s/%s.glsl", gen, name->valuestring);
        char* glsl = sg_read_file(path, NULL);
        if (!glsl) { sg_str_appendf(diag, "%s:1: error: GPU# output %s is missing\n", source->valuestring, path); r = SG_ERROR_COMPILE; continue; }
        if (*n == *cap) {
            uint32_t nc = *cap ? *cap * 2 : 16;
            comp_file* p = realloc(*files, (size_t)nc * sizeof **files);
            if (!p) { free(glsl); r = SG_ERROR; break; }
            *files = p;
            *cap = nc;
        }
        comp_file* f = &(*files)[*n];
        sg_result pr = comp_parse_text(glsl, name->valuestring, source->valuestring, f, diag);
        free(glsl);
        const char* relpath = strncmp(source->valuestring, rel_prefix, pl) == 0 ? source->valuestring + pl : source->valuestring;
        snprintf(f->path, sizeof f->path, "%s/%s", code_dir, relpath);
        f->mtime = hash;
        if (!f->is_component) { comp_file_free(f); continue; }
        if (pr) r = pr;
        (*n)++;
    }
    cJSON_Delete(m);
    return r;
}

char* comp_gsharp_schema_json(const char* path)
{
    if (!path || !is_source(path)) return NULL;
    /* the Code folder: the nearest parent folder called Code, else the file's folder */
    char file[1024], dir[1024];
    snprintf(file, sizeof file, "%s", path);
    for (char* p = file; *p; p++) if (*p == '\\') *p = '/';
    sg_path_dir(file, dir, sizeof dir);
    char code[1024], probe[1024];
    snprintf(code, sizeof code, "%s", dir);
    snprintf(probe, sizeof probe, "%s", dir);
    for (;;) {
        char* base = strrchr(probe, '/');
        if (_stricmp(base ? base + 1 : probe, "Code") == 0) { snprintf(code, sizeof code, "%s", probe); break; }
        if (!base) break;
        *base = 0;
    }
    char prefix[1100];
    snprintf(prefix, sizeof prefix, "%s/", code);
    comp_file* files = NULL;
    uint32_t n = 0, cap = 0;
    sg_str diag = { 0 };
    sg_result r = comp_gsharp_discover(code, prefix, &files, &n, &cap, &diag);
    cJSON* root = cJSON_CreateObject();
    cJSON* arr = cJSON_AddArrayToObject(root, "components");
    for (uint32_t i = 0; i < n; i++)
        if (_stricmp(files[i].rel, file) == 0) cJSON_AddItemToArray(arr, comp_schema(&files[i]));
    /* only this file's diagnostics (and file-less ones) */
    sg_str mine = { 0 };
    for (char* line = diag.data; line && *line;) {
        char* nl = strchr(line, '\n');
        size_t len = nl ? (size_t)(nl - line + 1) : strlen(line);
        size_t fl = strlen(file);
        if (_strnicmp(line, file, fl) == 0 || strncmp(line, "error:", 6) == 0 || strncmp(line, prefix, strlen(prefix)) != 0) sg_str_appendn(&mine, line, len);
        line += len;
    }
    cJSON_AddStringToObject(root, "diagnostics", mine.data ? mine.data : "");
    cJSON_AddBoolToObject(root, "ok", r == SG_OK);
    cJSON_AddBoolToObject(root, "isComponent", cJSON_GetArraySize(arr) > 0);
    char* out = cJSON_Print(root);
    cJSON_Delete(root);
    comp_files_free(files, n);
    sg_str_free(&diag);
    sg_str_free(&mine);
    return out;
}

SG_API sg_result sg_game_dump_components(sg_game* game, const char* path)
{
    if (!game || !path) return sg_fail(SG_ERROR_INVALID_ARG, "sg_game_dump_components: null argument");
    char* json = sg_components_dump_json(game);
    if (!json) return sg_fail(SG_ERROR, "no components");
    sg_result r = sg_write_file(path, json, strlen(json));
    free(json);
    return r;
}

void comp_gsharp_shutdown(void)
{
    AcquireSRWLockExclusive(&g_lock);
    server_stop();
    ReleaseSRWLockExclusive(&g_lock);
}
