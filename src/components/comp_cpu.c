/*
 * comp_cpu.c — CPU components.
 *
 * A component marked "//@ cpu" (a GPU# class deriving from CpuComponent, or a .glsl component with that line) runs on
 * the CPU: its code, the same GLSL a GPU component is, is compiled as C++ against shaders/components/sgpu_cpu.hpp
 * (GLSL's vectors, built-ins and the engine helpers a standalone component uses) into one library per project, cached
 * under <cache>/cpu/<hash>/ like the SPIR-V cache: a published game ships it and needs no compiler.
 *
 * The source is prepared, not translated: float literals get an `f` (C++ would make them double), `inout T x` and
 * `out T x` become `T& x`, `#include` lines go (the header stands in for the engine includes), and each type's code
 * sits in its own namespace with its fields as macros onto the instance record, at the std430 offsets the GPU side
 * uses. So the record a CPU component changes is byte for byte the record the GPU reads (comp_module.c uploads it).
 *
 * What a CPU component can use is what the header defines. Anything else (a draw hook, a physics call, another
 * component's accessor) is a C++ compile error at the component's own file and line.
 */
#include "comp_cpu.h"
#include "shadertoy/project.h"

#include <ctype.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#if defined(_WIN32)
#include <windows.h>
#define COMP_CPU_SUPPORTED 1
#elif !defined(__EMSCRIPTEN__)
#include <dlfcn.h>
#define COMP_CPU_SUPPORTED 1
#else
#define COMP_CPU_SUPPORTED 0
#endif

#define CPU_VERSION "sgpu-cpu-1"
#ifdef _WIN32
/* the target is named, so zig builds for any x86-64 (without one it tunes for this machine's CPU, and the library ships
   with the game); -s: no .pdb beside it */
#define CPU_FLAGS   "-target x86_64-windows-gnu -std=c++20 -O2 -shared -s -w"
#define CPU_LIB_EXT ".dll"
#else
#define CPU_FLAGS   "-std=c++20 -O2 -shared -fPIC -w"
#define CPU_LIB_EXT ".dylib"
#endif

#if COMP_CPU_SUPPORTED
/* the loader: dlopen and its kin, or Windows' */
static void* cpu_lib_open(const char* path)
{
#ifdef _WIN32
    /* a full path with backslashes: LoadLibrary searches the DLL folders for anything else */
    wchar_t w[1300], full[1300];
    if (!MultiByteToWideChar(CP_UTF8, 0, path, -1, w, 1300)) return NULL;
    DWORD n = GetFullPathNameW(w, 1300, full, NULL);
    return n && n < 1300 ? (void*)LoadLibraryW(full) : NULL;
#else
    return dlopen(path, RTLD_NOW | RTLD_LOCAL);
#endif
}
static void* cpu_lib_symbol(void* handle, const char* name)
{
#ifdef _WIN32
    return (void*)(uintptr_t)GetProcAddress((HMODULE)handle, name);
#else
    return dlsym(handle, name);
#endif
}
static void cpu_lib_close(void* handle)
{
#ifdef _WIN32
    FreeLibrary((HMODULE)handle);
#else
    dlclose(handle);
#endif
}
static void cpu_lib_error(char* out, size_t cap)
{
#ifdef _WIN32
    snprintf(out, cap, "Windows error %lu", (unsigned long)GetLastError());
#else
    const char* e = dlerror();
    snprintf(out, cap, "%s", e ? e : "unknown error");
#endif
}
/* The start of the compiler's command line: $SGPU_CXX, else on Windows the toolchain's zig (what builds sgpu.dll), else
   c++ on the PATH. */
static void cpu_compiler(char* out, size_t cap)
{
    const char* cxx = getenv("SGPU_CXX");
    if (cxx && cxx[0]) { snprintf(out, cap, "\"%s\"", cxx); return; }
#ifdef _WIN32
    char zig[1100];
    if (sg_find_tool(sg_process_tool_dir(), "zig", zig, sizeof zig)) { snprintf(out, cap, "\"%s\" c++", zig); return; }
#endif
    snprintf(out, cap, "\"c++\"");
}
#endif

typedef struct cpu_static_lib { uint64_t hash; const char* const* names; void* const* fns; uint32_t count; } cpu_static_lib;

struct comp_cpu_lib {
    void* handle;
    const cpu_static_lib* linked;   /* linked into the app (sg_cpu_register_static), not loaded: handle points at it */
    char  path[1300];
#ifdef __EMSCRIPTEN__
    int   js;        /* the page's handle of the generated JavaScript (see "the web" below) */
    bool  faulted;   /* its code threw: said once, not called again until the next load */
#endif
};

_Static_assert(sizeof(comp_cpu_frame) == 160, "comp_cpu_frame is SgCpuFrame (sgpu_cpu.hpp)");
_Static_assert(offsetof(comp_cpu_frame, keys) == 96, "comp_cpu_frame is SgCpuFrame (sgpu_cpu.hpp)");

/* ------------------------------------------------------------------ libraries linked into the app
 *
 * Where a process may not load code it did not ship signed (iOS), the export compiles each baked library's game.cpp
 * into the app itself (tools/ios/package.mjs), with a constructor that registers its entry points here under the
 * library's hash (the <cache>/cpu/<hash> it was baked as). comp_cpu_load looks here first on every platform. */
#define CPU_STATIC_MAX 64
static cpu_static_lib g_cpu_static[CPU_STATIC_MAX];
static uint32_t       g_cpu_static_count;

SG_API int32_t sg_cpu_register_static(uint64_t hash, const char* const* names, void* const* fns, uint32_t count)
{
    /* constructors run one at a time before main: no lock */
    if (!names || !fns || g_cpu_static_count >= CPU_STATIC_MAX) return 0;
    g_cpu_static[g_cpu_static_count++] = (cpu_static_lib){ hash, names, fns, count };
    return 1;
}

static const cpu_static_lib* cpu_static_find(uint64_t hash)
{
    for (uint32_t i = 0; i < g_cpu_static_count; i++) if (g_cpu_static[i].hash == hash) return &g_cpu_static[i];
    return NULL;
}

static void* cpu_static_symbol(const cpu_static_lib* l, const char* name)
{
    for (uint32_t i = 0; l && i < l->count; i++) if (!strcmp(l->names[i], name)) return l->fns[i];
    return NULL;
}

static bool ident_start(char c) { return isalpha((unsigned char)c) || c == '_'; }
static bool ident_char(char c) { return isalnum((unsigned char)c) || c == '_'; }

/* ------------------------------------------------------------------ GLSL as C++ */

/* The component's code with what differs between the two languages rewritten (see the file comment). Line breaks are
   kept, so the #line markers of GPU# and the line numbers of a .glsl file stay right. */
static void cpu_prepare(sg_str* out, const char* code)
{
    const char* p = code;
    char last = ';';        /* last significant character written: tells a parameter list from an expression */
    bool line_start = true;
    /* GLSL array constructors in an initializer, `T name[N] = T[N](a, b)` (gsc writes static readonly tables so), are
       not C++: they become `= {a, b}` (which the web's translator takes as well). depth: open parentheses; braces[]
       the depths whose closing parenthesis closes such a list. */
    int depth = 0, braces[32], nbraces = 0;
    while (*p) {
        char c = *p;
        if (line_start) {
            const char* q = p;
            while (*q == ' ' || *q == '\t') q++;
            if (*q == '#') {
                /* preprocessor lines as they are, except the engine includes */
                const char* e = strchr(q, '\n');
                size_t n = e ? (size_t)(e - p) : strlen(p);
                const char* d = q + 1;
                while (*d == ' ' || *d == '\t') d++;
                if (strncmp(d, "include", 7) != 0) sg_str_appendn(out, p, n);
                p += n;
                continue;
            }
        }
        line_start = false;
        if (c == '\n') { sg_str_appendn(out, p++, 1); line_start = true; continue; }
        if (c == '/' && p[1] == '/') {
            const char* e = strchr(p, '\n');
            size_t n = e ? (size_t)(e - p) : strlen(p);
            sg_str_appendn(out, p, n);
            p += n;
            continue;
        }
        if (c == '/' && p[1] == '*') {
            const char* e = strstr(p + 2, "*/");
            size_t n = e ? (size_t)(e - p) + 2 : strlen(p);
            sg_str_appendn(out, p, n);
            p += n;
            continue;
        }
        if (c == '"') {
            const char* e = p + 1;
            while (*e && *e != '"' && *e != '\n') e += (*e == '\\' && e[1]) ? 2 : 1;
            if (*e == '"') e++;
            sg_str_appendn(out, p, (size_t)(e - p));
            p = e;
            last = '"';
            continue;
        }
        if (isdigit((unsigned char)c) || (c == '.' && isdigit((unsigned char)p[1]))) {
            const char* e = p;
            bool is_float = false, hex = c == '0' && (p[1] == 'x' || p[1] == 'X');
            if (hex) { e += 2; while (isxdigit((unsigned char)*e)) e++; }
            else {
                while (isdigit((unsigned char)*e)) e++;
                if (*e == '.') { is_float = true; e++; while (isdigit((unsigned char)*e)) e++; }
                if ((*e == 'e' || *e == 'E') && (isdigit((unsigned char)e[1]) || ((e[1] == '+' || e[1] == '-') && isdigit((unsigned char)e[2])))) {
                    is_float = true;
                    e += 2;
                    while (isdigit((unsigned char)*e)) e++;
                }
            }
            sg_str_appendn(out, p, (size_t)(e - p));
            if (is_float) {
                if (*e == 'f' || *e == 'F') e++;
                else if ((*e == 'l' || *e == 'L') && (e[1] == 'f' || e[1] == 'F')) e += 2;   /* GLSL's double suffix */
                sg_str_append(out, "f");
            } else while (*e == 'u' || *e == 'U') { sg_str_appendn(out, e, 1); e++; }
            p = e;
            last = '0';
            continue;
        }
        if (ident_start(c)) {
            const char* e = p;
            while (ident_char(*e)) e++;
            size_t n = (size_t)(e - p);
            bool param = last == '(' || last == ',';
            if (param && ((n == 5 && !strncmp(p, "inout", 5)) || (n == 3 && !strncmp(p, "out", 3)))) {
                /* `inout T x` -> `T& x` */
                const char* t = e;
                while (*t == ' ' || *t == '\t') t++;
                const char* te = t;
                while (ident_char(*te)) te++;
                if (te > t) {
                    sg_str_appendn(out, t, (size_t)(te - t));
                    sg_str_append(out, "&");
                    p = te;
                    last = '&';
                    continue;
                }
            }
            if (param && n == 2 && !strncmp(p, "in", 2)) {
                const char* t = e;
                while (*t == ' ' || *t == '\t') t++;
                if (ident_start(*t)) { p = t; continue; }   /* `in T x` -> `T x` */
            }
            if (last == '=' && nbraces < 32) {
                /* `= T[N](` ? */
                const char* t = e;
                while (*t == ' ' || *t == '\t') t++;
                if (*t == '[') {
                    const char* r = strchr(t, ']');
                    const char* nl = strchr(t, '\n');
                    if (r && (!nl || r < nl)) {
                        const char* q = r + 1;
                        while (*q == ' ' || *q == '\t') q++;
                        if (*q == '(') {
                            sg_str_append(out, "{");
                            braces[nbraces++] = ++depth;
                            p = q + 1;
                            last = '{';
                            continue;
                        }
                    }
                }
            }
            sg_str_appendn(out, p, n);
            p = e;
            last = 'a';
            continue;
        }
        if (c == '(') depth++;
        if (c == ')') {
            if (nbraces && braces[nbraces - 1] == depth) { nbraces--; depth--; sg_str_append(out, "}"); p++; last = '}'; continue; }
            depth--;
        }
        sg_str_appendn(out, p++, 1);
        if (c != ' ' && c != '\t' && c != '\r') last = c;
    }
}

const char* comp_cpu_event_name(const comp_file* f, int ev)
{
    if (ev < 0 || ev >= COMP_EV_COUNT || !f->cpu_event[ev]) return NULL;
    if (!f->mixed) return comp_event_names[ev];
    return ev == COMP_EV_START ? "OnCpuStart" : ev == COMP_EV_FIXED ? "OnCpuFixedUpdate" : ev == COMP_EV_UPDATE ? "OnCpuUpdate" : NULL;
}

/* the C++ type a field is read and written as, or NULL when a CPU component can't have it yet */
static const char* cpu_type(const comp_field* fl)
{
    if (fl->type->texture || fl->buffer || fl->shared || fl->local) return NULL;
    const char* g = fl->type->glsl;
    static const char* const same[] = { "float", "int", "uint", "vec2", "vec3", "vec4", "ivec2", "ivec3", "ivec4", "uvec2", "uvec3", "uvec4" };
    for (size_t i = 0; i < sizeof same / sizeof *same; i++) if (strcmp(g, same[i]) == 0) return same[i];
    if (strcmp(g, "bool") == 0) return "sg_bool32";
    return NULL;
}

static void emit_type(sg_str* s, const comp_file* f, sg_str* diag, int* errors)
{
    const char* T = f->name;
    sg_str_appendf(s, "\n// ---------------------------------------------------------------- %s (%s)\nnamespace sgc_%s {\n", T, f->rel, T);
    sg_str_append(s, "static thread_local unsigned char* sg_self;\n");
    for (uint32_t i = 0; i < f->field_count; i++) {
        const comp_field* fl = &f->fields[i];
        const char* ct = cpu_type(fl);
        if (!ct || (fl->array_len && fl->stride != fl->type->size)) {
            if (f->mixed && !fl->cpu_owned) continue;   /* the GPU side's own (a Texture, a [Buffer]): not seen from the CPU */
            if (diag) sg_str_appendf(diag, "%s:%d: error: field '%s': a CPU component can't have %s fields yet\n", f->rel, fl->line, fl->name,
                                     !ct ? fl->type->name : "arrays of this type as");
            (*errors)++;
            continue;
        }
        if (fl->array_len) sg_str_appendf(s, "#define %s ((%s*)(sg_self + %u))\n", fl->name, ct, fl->offset);
        else sg_str_appendf(s, "#define %s (*(%s*)(sg_self + %u))\n", fl->name, ct, fl->offset);
    }
    sg_str_appendf(s, "#line 1 \"%s\"\n", f->rel);
    cpu_prepare(s, f->cpu_code ? f->cpu_code : "");
    sg_str_append(s, "\n");
    for (int ev = 0; ev < COMP_EV_COUNT; ev++)
        if (comp_cpu_event_name(f, ev))
            sg_str_appendf(s, "static void sg_call_%s(void* inst, SgCpuFrame* frame) { sg_frame = frame; sg_self = (unsigned char*)inst; %s(); }\n",
                           comp_event_names[ev], comp_cpu_event_name(f, ev));
    for (uint32_t i = 0; i < f->field_count; i++) sg_str_appendf(s, "#undef %s\n", f->fields[i].name);
    sg_str_append(s, "}\n");
    for (int ev = 0; ev < COMP_EV_COUNT; ev++)
        if (comp_cpu_event_name(f, ev))
            sg_str_appendf(s, "extern \"C\" __attribute__((visibility(\"default\"))) void sgcpu_%s_%s(void* inst, SgCpuFrame* frame) { sgc_%s::sg_call_%s(inst, frame); }\n",
                           T, comp_event_names[ev], T, comp_event_names[ev]);
}

static char* cpu_source(comp_file* const* types, uint32_t count, sg_str* diag, int* errors)
{
    sg_str s = { 0 };
    sg_str_append(&s, "// Generated by sgpu from the project's CPU components: do not edit.\n"
                      "#define SGPU_COMPUTE 1\n#define SGPU_CPU 1\n#include \"sgpu_cpu.hpp\"\n"
                      "thread_local SgCpuFrame* sg_frame;\n");
    /* animation as code: the library (shaders/components/sgpu_anim.glsl, its CPU back end and the shared part) once,
       when a CPU component animates or reads bones; the runtime hands it the host (comp_cpu_set_anim_host) */
    bool anim = false;
    for (uint32_t t = 0; t < count && !anim; t++) {
        const comp_file* f = types[t];
        if (!f->cpu || !f->cpu_code) continue;
        anim = (f->has_anim && !f->mixed) || strstr(f->cpu_code, "saBoneWorld") || strstr(f->cpu_code, "saBoneVelocity") || strstr(f->cpu_code, "saBoneExists") || strstr(f->cpu_code, "saClipLengthOf") ||
               strstr(f->cpu_code, "sgEntityPosition") || strstr(f->cpu_code, "sgEntityRotation") || strstr(f->cpu_code, "sgEntityScale") || strstr(f->cpu_code, "sgEntityExists");
    }
    /* (on the web the page translates the library with the component, with its JavaScript back end: SGPU_CPU_JS;
       web/playground/cpu/translate.js takes it from between the #line below and the extern "C" line after it) */
    if (anim) {
        const char* lib = st_embedded_include("components/sgpu_anim.glsl");
        if (!lib) { if (diag) sg_str_append(diag, "error: sgpu_anim.glsl is not embedded in this build\n"); (*errors)++; }
        else {
            sg_str_append(&s, "#line 1 \"sgpu_anim.glsl\"\n");
            cpu_prepare(&s, lib);
            sg_str_append(&s, "\nextern \"C\" __attribute__((visibility(\"default\"))) void sgcpu_set_anim_host(void* host) { sg_anim_host = (SgAnimHost*)host; }\n");
        }
    }
    bool any = false;
    for (uint32_t t = 0; t < count; t++) {
        if (!types[t]->cpu) continue;
        any = true;
        emit_type(&s, types[t], diag, errors);
    }
    if (!any) { sg_str_free(&s); return NULL; }
    return sg_str_take(&s);
}

char* comp_cpu_source(comp_file* const* types, uint32_t count, sg_str* diag)
{
    int errors = 0;
    return cpu_source(types, count, diag, &errors);
}

/* ------------------------------------------------------------------ the web
 *
 * A browser has no C++ compiler and no dlopen: there the same source (cpu_source: what native writes as game.cpp)
 * goes to the page, which translates it to JavaScript (web/playground/cpu/translate.js) working on the same
 * records and frame block in this heap, and gives a handle back:
 *
 *   Module.sgpuTools.cpu   { load(source, typesJson) -> handle, index(handle, name), call(handle, fn, frame, records,
 *                            count), text(handle), error(handle), free(handle), bind(Module) }  (cpu/tools.js)
 *   Module.sgpuCpu         the same without load, with runtime(js) -> handle: a shipped game, whose game.js was made
 *                          when it was exported (cpu/runtime.js, cpu/export.mjs)
 *
 * The JavaScript is written next to the source, <cache>/cpu/<hash>/game.js (and game.cpp), where the page reads it to
 * show it. A function of the library is a C function pointer here as natively: one of a fixed set of trampolines,
 * each bound to a (library, function) pair while the library lives. */
#ifdef __EMSCRIPTEN__
#include <emscripten.h>
#include "core/gpu.h"

#define CPU_WEB_VERSION "sgpu-cpu-js-1"

/* 2: the page translates (Module.sgpuTools.cpu), 1: it only runs a game.js (Module.sgpuCpu, or a Module.sgpuTools.cpu
   without load), 0: neither */
EM_JS(int, cpu_js_have, (void), {
    var t = Module.sgpuTools && Module.sgpuTools.cpu;
    if (t && typeof t.load === "function") return 2;
    return (t && typeof t.runtime === "function") || (Module.sgpuCpu && typeof Module.sgpuCpu.runtime === "function") ? 1 : 0;
});

/* source (and types: [{ name, size, arrays: { field: length } }]) translated, or the ready JavaScript js run when the
   page has no translator. Returns the handle (> 0) and *text, the JavaScript; or 0 and *error (both malloc'd). */
EM_JS(int, cpu_js_load, (const char* source, const char* types, const char* js, char** text, char** error), {
    var put = function (at, s) { if (!at) return; var n = lengthBytesUTF8(s) + 1, p = _malloc(n); stringToUTF8(s, p, n); HEAPU32[at >> 2] = p; };
    var t = Module.sgpuTools && Module.sgpuTools.cpu, c = t && (typeof t.load === "function" || typeof t.runtime === "function") ? t : Module.sgpuCpu;
    try {
        if (!c) throw new Error("error: CPU components need the page's tools (Module.sgpuTools.cpu), which this page doesn't have");
        if (c.bind) c.bind(Module);
        var h = typeof c.load === "function" ? c.load(UTF8ToString(source), UTF8ToString(types)) : js ? c.runtime(UTF8ToString(js)) : 0;
        if (!h) throw new Error("error: this game was exported without its CPU components' JavaScript (web/playground/cpu/export.mjs)");
        Module.sgpuCpuActive = c;
        put(text, String(c.text ? c.text(h) : ""));
        return h;
    } catch (e) {
        put(error, String(e && e.message || e));
        return 0;
    }
});
EM_JS(int, cpu_js_index, (int handle, const char* name), {
    var c = Module.sgpuCpuActive;
    return c ? c.index(handle, UTF8ToString(name)) : -1;
});
/* 0: called; 1: the code threw (cpu_js_error says what) */
EM_JS(int, cpu_js_call, (int handle, int fn, void* frame, void* records, int count), {
    return Module.sgpuCpuActive.call(handle, fn, frame, records, count) === false ? 1 : 0;
});
EM_JS(char*, cpu_js_error, (int handle), {
    var c = Module.sgpuCpuActive, s = String(c && c.error ? c.error(handle) : ""), n = lengthBytesUTF8(s) + 1, p = _malloc(n);
    stringToUTF8(s, p, n);
    return p;
});
EM_JS(void, cpu_js_free, (int handle), {
    var c = Module.sgpuCpuActive;
    if (c && c.free) c.free(handle);
});

/* the trampolines: slot i calls function fn of library lib */
#define CPU_SLOTS 256
static struct { comp_cpu_lib* lib; int fn; } cpu_slots[CPU_SLOTS];

static void cpu_slot_call(int slot, void* inst, comp_cpu_frame* frame)
{
    comp_cpu_lib* lib = cpu_slots[slot].lib;
    if (!lib || lib->faulted) return;
    if (!cpu_js_call(lib->js, cpu_slots[slot].fn, frame, inst, 1)) return;
    lib->faulted = true;
    char* e = cpu_js_error(lib->js);
    sg_log(NULL, SG_LOG_ERROR, "components: the CPU components stopped (they run again after the next change):\n%s", e ? e : "");
    free(e);
}
/* (the numbers are octal: 000..0377 are the slots 0..255 in order) */
#define CPU_T1(i) static void cpu_tramp_##i(void* inst, comp_cpu_frame* frame) { cpu_slot_call(i, inst, frame); }
#define CPU_T8(a) CPU_T1(a##0) CPU_T1(a##1) CPU_T1(a##2) CPU_T1(a##3) CPU_T1(a##4) CPU_T1(a##5) CPU_T1(a##6) CPU_T1(a##7)
#define CPU_T64(a) CPU_T8(a##0) CPU_T8(a##1) CPU_T8(a##2) CPU_T8(a##3) CPU_T8(a##4) CPU_T8(a##5) CPU_T8(a##6) CPU_T8(a##7)
CPU_T64(0) CPU_T64(01) CPU_T64(02) CPU_T64(03)
#define CPU_E1(i) cpu_tramp_##i,
#define CPU_E8(a) CPU_E1(a##0) CPU_E1(a##1) CPU_E1(a##2) CPU_E1(a##3) CPU_E1(a##4) CPU_E1(a##5) CPU_E1(a##6) CPU_E1(a##7)
#define CPU_E64(a) CPU_E8(a##0) CPU_E8(a##1) CPU_E8(a##2) CPU_E8(a##3) CPU_E8(a##4) CPU_E8(a##5) CPU_E8(a##6) CPU_E8(a##7)
static const comp_cpu_fn cpu_tramps[CPU_SLOTS] = { CPU_E64(0) CPU_E64(01) CPU_E64(02) CPU_E64(03) };

static comp_cpu_fn cpu_web_function(comp_cpu_lib* lib, const char* name)
{
    int fn = cpu_js_index(lib->js, name), free_slot = -1;
    if (fn < 0) return NULL;
    for (int i = 0; i < CPU_SLOTS; i++) {
        if (cpu_slots[i].lib == lib && cpu_slots[i].fn == fn) return cpu_tramps[i];
        if (!cpu_slots[i].lib && free_slot < 0) free_slot = i;
    }
    if (free_slot < 0) { sg_log(NULL, SG_LOG_ERROR, "components: more than %d CPU component functions: %s is not called", CPU_SLOTS, name); return NULL; }
    cpu_slots[free_slot].lib = lib;
    cpu_slots[free_slot].fn = fn;
    return cpu_tramps[free_slot];
}

static void cpu_web_free(comp_cpu_lib* lib)
{
    for (int i = 0; i < CPU_SLOTS; i++) if (cpu_slots[i].lib == lib) cpu_slots[i].lib = NULL;
    if (lib->js) cpu_js_free(lib->js);
}

/* takes source */
static sg_result cpu_web_load(comp_file* const* types, uint32_t count, char* source, const char* cache_dir, comp_cpu_lib** out, sg_str* diag)
{
    /* what the source doesn't say: a record's size, the arrays' lengths */
    sg_str tj = { 0 };
    sg_str_append(&tj, "[");
    for (uint32_t t = 0, n = 0; t < count; t++) {
        const comp_file* f = types[t];
        if (!f->cpu) continue;
        sg_str_appendf(&tj, "%s{\"name\":\"%s\",\"size\":%u,\"mixed\":%s,\"arrays\":{", n++ ? "," : "", f->name, f->struct_size, f->mixed ? "true" : "false");
        for (uint32_t i = 0, k = 0; i < f->field_count; i++)
            if (f->fields[i].array_len) sg_str_appendf(&tj, "%s\"%s\":%u", k++ ? "," : "", f->fields[i].name, f->fields[i].array_len);
        sg_str_append(&tj, "}}");
    }
    sg_str_append(&tj, "]");
    uint64_t h = sg_hash64(CPU_WEB_VERSION, strlen(CPU_WEB_VERSION), 1469598103934665603ull);
    h = sg_hash64(source, strlen(source), h);
    char dir[1100] = "", path[1200];
    if (cache_dir && cache_dir[0]) snprintf(dir, sizeof dir, "%s/cpu/%016llx", cache_dir, (unsigned long long)h);
    /* a shipped game: the JavaScript its export made, read from the cache */
    char* ready = NULL;
    if (cpu_js_have() == 1 && dir[0]) { snprintf(path, sizeof path, "%s/game.js", dir); ready = sg_read_file(path, NULL); }
    char *text = NULL, *error = NULL;
    int handle = cpu_js_load(source, tj.data ? tj.data : "[]", ready, &text, &error);
    sg_str_free(&tj);
    free(ready);
    if (handle <= 0) {
        if (diag) { sg_str_append(diag, error ? error : "error: the CPU components' JavaScript could not be made"); sg_str_append(diag, "\n"); }
        free(error); free(text); free(source);
        return sg_fail(SG_ERROR_COMPILE, "CPU components: compile failed");
    }
    /* for the page (and for reading): the source as native compiles it, and what it became */
    if (dir[0] && text && text[0] && cpu_js_have() == 2 && !sg_mkdirs(dir)) {
        snprintf(path, sizeof path, "%s/game.cpp", dir);
        sg_delete_file(path);
        sg_write_file(path, source, strlen(source));
        snprintf(path, sizeof path, "%s/game.js", dir);
        sg_delete_file(path);   /* (deleted first: the folder's time says it is the newest) */
        sg_write_file(path, text, strlen(text));
    }
    free(error); free(text); free(source);
    comp_cpu_lib* lib = calloc(1, sizeof *lib);
    if (!lib) { cpu_js_free(handle); return sg_fail(SG_ERROR, "out of memory"); }
    lib->js = handle;
    lib->handle = lib;
    snprintf(lib->path, sizeof lib->path, "%s%sgame.js", dir, dir[0] ? "/" : "");
    *out = lib;
    return SG_OK;
}

/* Animation as code on the web: the translated library (sgpu_anim.glsl, SGPU_CPU_JS) reaches the same host as natively
   (comp_module.c's comp_cpu_anim_host over scene_anim.c) through these exports; web/playground/cpu/lib.js calls them
   with records in the wasm heap (sg_scene_anim_inst, sg_scene_anim_clip: scene.h) */
static comp_cpu_anim_host* cpu_web_anim;
EMSCRIPTEN_KEEPALIVE int sgweb_anim_begin(uint32_t entity, void* inst)
{
    return cpu_web_anim && cpu_web_anim->begin(cpu_web_anim->ctx, entity, inst);
}
EMSCRIPTEN_KEEPALIVE int sgweb_anim_clip(uint32_t clip, void* info)
{
    return cpu_web_anim && cpu_web_anim->clip(cpu_web_anim->ctx, clip, info);
}
EMSCRIPTEN_KEEPALIVE uint32_t sgweb_anim_rig(uint32_t skeleton)
{
    return cpu_web_anim ? cpu_web_anim->rig(cpu_web_anim->ctx, skeleton) : UINT32_MAX;
}
EMSCRIPTEN_KEEPALIVE void sgweb_anim_commit(uint32_t entity, const float* local12, uint32_t joints, const float* trs10, float dt)
{
    if (cpu_web_anim) cpu_web_anim->commit(cpu_web_anim->ctx, entity, local12, joints, trs10, dt);
}
EMSCRIPTEN_KEEPALIVE int sgweb_anim_bone(uint32_t entity, uint32_t hash, float* position3, float* rotation4, float* velocity3)
{
    return cpu_web_anim && cpu_web_anim->bone(cpu_web_anim->ctx, entity, hash, position3, rotation4, velocity3);
}
EMSCRIPTEN_KEEPALIVE int sgweb_anim_entity(uint32_t entity, float* trs10)
{
    return cpu_web_anim && cpu_web_anim->entity(cpu_web_anim->ctx, entity, trs10);
}
#endif

/* ------------------------------------------------------------------ the library */

bool comp_cpu_available(void)
{
#if COMP_CPU_SUPPORTED
    return true;
#elif defined(__EMSCRIPTEN__)
    return cpu_js_have() != 0;
#else
    return false;
#endif
}

void comp_cpu_free(comp_cpu_lib* lib)
{
    if (!lib) return;
#if COMP_CPU_SUPPORTED
    if (lib->handle && !lib->linked) cpu_lib_close(lib->handle);
#elif defined(__EMSCRIPTEN__)
    cpu_web_free(lib);
#endif
    free(lib);
}

void comp_cpu_set_anim_host(comp_cpu_lib* lib, void* host)
{
#if COMP_CPU_SUPPORTED
    if (!lib || !lib->handle) return;
    void (*set)(void*) = lib->linked ? (void (*)(void*))cpu_static_symbol(lib->linked, "sgcpu_set_anim_host")
                                     : (void (*)(void*))cpu_lib_symbol(lib->handle, "sgcpu_set_anim_host");
    if (set) set(host);
#elif defined(__EMSCRIPTEN__)
    (void)lib;
    cpu_web_anim = host;
#else
    (void)lib; (void)host;
#endif
}

/* Networked input (docs/multiplayer.md): the project's [NetInput] struct is captured by the synthetic CPU type
   SgNetCapture that gsc writes: its OnUpdate calls Capture() and packs the result into its own SgOut field, reading the
   GPU-set words from SgPending. Plain field code, so the native library and the web's translation both run it, on a
   scratch record of the type. */
uint32_t comp_cpu_net_capture(comp_cpu_lib* lib, const comp_file* f, comp_cpu_frame* frame, const uint32_t pending[8], uint32_t* words, uint32_t max_words)
{
    if (!lib || !lib->handle || !f || !words || !max_words) return 0;
    comp_cpu_fn update = comp_cpu_function(lib, f->name, COMP_EV_UPDATE);
    const comp_field *out = NULL, *pend = NULL;
    for (uint32_t i = 0; i < f->field_count; i++) {
        if (strcmp(f->fields[i].name, "SgOut") == 0) out = &f->fields[i];
        if (strcmp(f->fields[i].name, "SgPending") == 0) pend = &f->fields[i];
    }
    if (!update || !out || f->struct_size > 8192) return 0;
    static _Alignas(16) unsigned char scratch[8192];
    memset(scratch, 0, f->struct_size);
    if (pend && pending) memcpy(scratch + pend->offset, pending, 8 * 4);
    update(scratch, frame);
    uint32_t n = out->array_len < max_words ? out->array_len : max_words;
    memcpy(words, scratch + out->offset, (size_t)n * 4);
    return n;
}

comp_cpu_fn comp_cpu_function(comp_cpu_lib* lib, const char* type, int event)
{
    if (!lib || !lib->handle || event < 0 || event >= COMP_EV_COUNT) return NULL;
#if COMP_CPU_SUPPORTED || defined(__EMSCRIPTEN__)
    char name[200];
    snprintf(name, sizeof name, "sgcpu_%s_%s", type, comp_event_names[event]);
#endif
#if COMP_CPU_SUPPORTED
    if (lib->linked) return (comp_cpu_fn)cpu_static_symbol(lib->linked, name);
    return (comp_cpu_fn)cpu_lib_symbol(lib->handle, name);
#elif defined(__EMSCRIPTEN__)
    return cpu_web_function(lib, name);
#else
    return NULL;
#endif
}

sg_result comp_cpu_load(comp_file* const* types, uint32_t count, const char* cache_dir, comp_cpu_lib** out, sg_str* diag)
{
    *out = NULL;
    int errors = 0;
    char* source = cpu_source(types, count, diag, &errors);
    if (!source) return SG_OK;   /* no CPU components */
    if (errors) { free(source); return SG_ERROR_COMPILE; }
#ifdef __EMSCRIPTEN__
    return cpu_web_load(types, count, source, cache_dir, out, diag);   /* the page's JavaScript (see "the web") */
#elif !COMP_CPU_SUPPORTED
    free(source);
    if (diag) sg_str_append(diag, "error: CPU components are not built on this platform yet\n");
    return SG_ERROR_COMPILE;
#else
    const char* header = st_embedded_include("components/sgpu_cpu.hpp");
    if (!header || !cache_dir || !cache_dir[0]) {
        free(source);
        if (diag) sg_str_append(diag, !header ? "error: sgpu_cpu.hpp is not embedded in this build\n" : "error: CPU components need a cache folder to be compiled into\n");
        return SG_ERROR_COMPILE;
    }
    uint64_t h = sg_hash64(CPU_VERSION, strlen(CPU_VERSION), 1469598103934665603ull);
    h = sg_hash64(CPU_FLAGS, strlen(CPU_FLAGS), h);
    h = sg_hash64(header, strlen(header), h);
    h = sg_hash64(source, strlen(source), h);
    char dir[1100], cpp[1200], hpp[1200], lib_path[1200];
    snprintf(dir, sizeof dir, "%s/cpu/%016llx", cache_dir, (unsigned long long)h);
    snprintf(cpp, sizeof cpp, "%s/game.cpp", dir);
    snprintf(hpp, sizeof hpp, "%s/sgpu_cpu.hpp", dir);
    snprintf(lib_path, sizeof lib_path, "%s/game" CPU_LIB_EXT, dir);
    const cpu_static_lib* linked = cpu_static_find(h);
    if (linked) {   /* in the app already: no compiler, no dlopen */
        free(source);
        comp_cpu_lib* lib = calloc(1, sizeof *lib);
        if (!lib) return sg_fail(SG_ERROR, "out of memory");
        snprintf(lib->path, sizeof lib->path, "%s (linked in)", dir);
        lib->linked = linked;
        lib->handle = (void*)linked;
        *out = lib;
        return SG_OK;
    }
#ifdef __ANDROID__
    {
        /* Android: the export compiles each baked library for the app's ABIs with the NDK (tools/android/export.mjs) and
           ships it as lib/<abi>/libsgcpu_<hash>.so, which the app's linker namespace finds by name */
        char so[64];
        snprintf(so, sizeof so, "libsgcpu_%016llx.so", (unsigned long long)h);
        void* handle = dlopen(so, RTLD_NOW | RTLD_LOCAL);
        if (handle) {
            free(source);
            comp_cpu_lib* lib = calloc(1, sizeof *lib);
            if (!lib) { dlclose(handle); return sg_fail(SG_ERROR, "out of memory"); }
            snprintf(lib->path, sizeof lib->path, "%s", so);
            lib->handle = handle;
            *out = lib;
            return SG_OK;
        }
    }
#endif
    sg_result r = SG_OK;
    if (!sg_file_exists(lib_path) && sg_baked_only()) {
        free(source);
        if (diag) sg_str_appendf(diag, "error: the CPU components (cpu/%016llx) are not in this app: export the game again\n", (unsigned long long)h);
        return sg_fail(SG_ERROR_COMPILE, "CPU components: not baked into this app (cpu/%016llx)", (unsigned long long)h);
    }
#ifdef _WIN32
    /* one process builds a library, the others wait and load it: two players of one project started together (a host and
       a client on one machine) would write the same files, and Windows can't replace a .dll that is loaded */
    HANDLE building = NULL;
    if (!sg_file_exists(lib_path)) {
        char lock[64];
        snprintf(lock, sizeof lock, "Local\\sgpu-cpu-%016llx", (unsigned long long)h);
        building = CreateMutexA(NULL, FALSE, lock);
        if (building) WaitForSingleObject(building, INFINITE);
    }
#endif
    if (!sg_file_exists(lib_path)) {
        /* compile: the source and the header side by side, the library written under another name and renamed, so a
           half-written one is never loaded */
        char tmp[1300], cmd[4200], wdir[1200], wcpp[1300];
        /* the compiler is another process: it gets the real paths (a read-only game root's overlay, sg_set_file_system) */
        sg_vfs_map(dir, wdir, sizeof wdir, SG_VFS_WRITE);
        snprintf(wcpp, sizeof wcpp, "%s/game.cpp", wdir);
        snprintf(tmp, sizeof tmp, "%s/game.%lu.tmp" CPU_LIB_EXT, wdir, (unsigned long)sg_hash64(&h, sizeof h, (uint64_t)(uintptr_t)&h) % 1000000ul);
        r = sg_mkdirs(dir);
        if (!r) r = sg_write_file(hpp, header, strlen(header));
        if (!r) r = sg_write_file(cpp, source, strlen(source));
        if (!r) {
            char cxx[1200];
            cpu_compiler(cxx, sizeof cxx);
            snprintf(cmd, sizeof cmd, "%s " CPU_FLAGS " -o \"%s\" \"%s\"", cxx, tmp, wcpp);
            char* output = NULL;
            int code = sg_run_process(cmd, &output);
#ifdef _WIN32
            char implib[1300];   /* the linker's import library: nothing links against this .dll */
            snprintf(implib, sizeof implib, "%s/game.lib", wdir);
            sg_delete_file(implib);
#endif
            if (code != 0) {
                if (diag) {
                    if (code == -1) sg_str_append(diag, "error: no C++ compiler to build the CPU components ("
#ifdef _WIN32
                                                                 "no zig in the toolchain folder: node tools/fetch-toolchain.mjs, or "
#else
                                                                 "c++ not found; "
#endif
                                                                 "set SGPU_CXX)\n");
                    /* clang's own lines already read file:line:col: error: ..., at the component's file */
                    if (output) sg_str_append(diag, output);
                    if (output && output[0] && output[strlen(output) - 1] != '\n') sg_str_append(diag, "\n");
                }
                sg_delete_file(tmp);
                r = sg_fail(SG_ERROR_COMPILE, "CPU components: compile failed");
            } else {
                size_t size = 0;
                char* bytes = sg_read_file(tmp, &size);
                r = bytes ? sg_write_file(lib_path, bytes, size) : sg_fail(SG_ERROR_IO, "can't read %s", tmp);
                free(bytes);
                sg_delete_file(tmp);
            }
            free(output);
        }
    }
#ifdef _WIN32
    if (building) { ReleaseMutex(building); CloseHandle(building); }
#endif
    free(source);
    if (r) return r;
    comp_cpu_lib* lib = calloc(1, sizeof *lib);
    if (!lib) return sg_fail(SG_ERROR, "out of memory");
    snprintf(lib->path, sizeof lib->path, "%s", lib_path);
    char real_lib[1300];
    sg_vfs_map(lib_path, real_lib, sizeof real_lib, SG_VFS_READ);   /* the overlay's copy when there is one */
    lib->handle = cpu_lib_open(real_lib);
    if (!lib->handle) {
        char why[512];
        cpu_lib_error(why, sizeof why);
        if (diag) sg_str_appendf(diag, "error: can't load the CPU components (%s): %s\n", lib_path, why);
        free(lib);
        return sg_fail(SG_ERROR, "can't load %s", lib_path);
    }
    sg_cache_note(lib_path);
    *out = lib;
    return SG_OK;
#endif
}
