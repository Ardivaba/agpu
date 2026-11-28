/*
 * tools_web.c — the page's tools for the runtime (the web playground): Module.sgpuTools, set by the page before the
 * runtime starts (web/js/player.js startGame({ tools }), web/playground/CONTRACT.md).
 *
 *   run(argv) -> { code, output }   a process: the runtime's own command lines (glslang ...), files in this file system
 *   gsc(filesJson) -> result json   the GPU# compiler
 *   cpu                             CPU components (src/components/comp_cpu.c)
 *
 * Without Module.sgpuTools every call here says "not there", and the runtime is in shipped mode as before.
 */
#include <emscripten.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>

/* 1 when the page gave that tool: "run", "gsc", "cpu" */
EM_JS(int, sgw_tools_have, (const char* name), {
    var t = Module.sgpuTools, n = UTF8ToString(name);
    if (!t) return 0;
    if (n === "cpu") return t.cpu && typeof t.cpu.load === "function" ? 1 : 0;
    return typeof t[n] === "function" ? 1 : 0;
});

/* sg_run_process on the web (src/core/files.c): the command line split as a shell would ("..." quotes), handed to
   Module.sgpuTools.run. -1: no such tool (as a process that can't be started). *output: malloc'd, the caller frees. */
EM_JS(int, sgw_run_process, (const char* cmdline, char** output), {
    var t = Module.sgpuTools;
    if (!t || typeof t.run !== "function") return -1;
    var s = UTF8ToString(cmdline), argv = [], cur = "", quoted = false, any = false;
    for (var i = 0; i < s.length; i++) {
        var c = s[i];
        if (c === '"') { quoted = !quoted; any = true; }
        else if (!quoted && (c === " " || c === "\t")) { if (cur.length || any) argv.push(cur); cur = ""; any = false; }
        else cur += c;
    }
    if (cur.length || any) argv.push(cur);
    var r;
    try { r = t.run(argv); } catch (e) { r = { code: 1, output: "error: " + String(e && e.message || e) + "\n" }; }
    if (!r) r = { code: -1, output: "" };
    if (output) {
        var text = String(r.output || ""), n = lengthBytesUTF8(text) + 1, p = _malloc(n);
        stringToUTF8(text, p, n);
        HEAPU32[output >> 2] = p;
    }
    return r.code | 0;
});

/* The GPU# compiler (src/components/comp_gsharp.c compile): every input of the code folder (as gsc reads natively: .gs,
   .gsx, .glsl, .css; no dot files), project.json and Input.config go to Module.sgpuTools.gsc as { shown path: text },
   and its result is written into out_dir as native gsc writes it: manifest.json, <Type>.glsl, diagnostics.txt, ok.
   0: the compiler ran (errors are in the manifest); -1: no compiler or it threw (*message: malloc'd text). */
EM_JS(int, sgw_gsc, (const char* code_dir, const char* out_dir, const char* shown_prefix, const char* project_dir, char** message), {
    var fail = function (text) {
        if (message) { var n = lengthBytesUTF8(text) + 1, p = _malloc(n); stringToUTF8(text, p, n); HEAPU32[message >> 2] = p; }
        return -1;
    };
    var t = Module.sgpuTools;
    if (!t || typeof t.gsc !== "function") return fail("the page has no GPU# compiler (Module.sgpuTools.gsc)");
    var trim = function (p) { return p.replace(/[\\/]+$/, ""); };
    var code = trim(UTF8ToString(code_dir)), out = trim(UTF8ToString(out_dir)), project = trim(UTF8ToString(project_dir));
    var shown = UTF8ToString(shown_prefix);
    var files = {};
    var walk = function (dir, rel) {
        var names;
        try { names = FS.readdir(dir); } catch (e) { return; }
        names.sort();
        for (var i = 0; i < names.length; i++) {
            var name = names[i];
            if (name[0] === ".") continue;
            var path = dir + "/" + name, st;
            try { st = FS.stat(path); } catch (e) { continue; }
            if (FS.isDir(st.mode)) walk(path, rel + name + "/");
            else if (/\.(gs|gsx|glsl|css)$/i.test(name)) files[shown + rel + name] = FS.readFile(path, { encoding: "utf8" });
        }
    };
    walk(code, "");
    var extra = ["project.json", "ProjectSettings/Input.config", "../ProjectSettings/Input.config"];
    for (var i = 0; i < extra.length; i++) {
        try { files[extra[i]] = FS.readFile(project + "/" + extra[i], { encoding: "utf8" }); } catch (e) { }
    }
    files["?"] = { code: trim(shown) };
    var res;
    try {
        res = t.gsc(JSON.stringify(files));
        if (typeof res === "string") res = JSON.parse(res);
    } catch (e) { return fail("the GPU# compiler failed: " + String(e && e.message || e)); }
    if (!res || typeof res !== "object") return fail("the GPU# compiler returned nothing");
    var outputs = Array.isArray(res.outputs) ? res.outputs : [];
    var text = typeof res.diagnosticsText === "string" ? res.diagnosticsText : (Array.isArray(res.diagnostics) ? res.diagnostics : []).map(function (d) {
        var level = d.severity === "error" || d.severity === 1 || d.severity === "Error" ? "error" : "warning";
        if (!d.file) return level + ": " + d.message + "\n";
        return d.file + ":" + d.line + (d.column > 0 ? ":" + d.column : "") + ": " + level + ": " + d.message + "\n";
    }).join("");
    var manifest = res.manifest;
    if (manifest && typeof manifest === "object") manifest = JSON.stringify(manifest, null, 2);
    if (typeof manifest !== "string")
        manifest = JSON.stringify({ version: res.version || "gsharp-1", hash: res.hash || "", ok: !!res.ok, diagnostics: text,
            types: res.ok ? outputs.map(function (o) { return { name: o.type, source: o.source }; }) : [] }, null, 2);
    try {
        FS.mkdirTree(out);
        if (res.ok) for (var k = 0; k < outputs.length; k++) FS.writeFile(out + "/" + outputs[k].type + ".glsl", outputs[k].glsl);
        FS.writeFile(out + "/diagnostics.txt", text);
        if (res.ok) FS.writeFile(out + "/ok", String(res.version || "gsharp-1"));
        FS.writeFile(out + "/manifest.json", manifest);   /* last: a folder with a manifest is a finished one */
    } catch (e) { return fail("can't write the GPU# output to " + out + ": " + String(e && e.message || e)); }
    return 0;
});

/* sg_compile_glsl_ex: program `name` ("Spinner.OnFixedUpdate") of stage `stage` is the cache entry spv_path. Kept in
   Module.sgpuPrograms for the page (player.js game.wgsl(type)); only with tools, a shipped game has no use for it. */
EM_JS(void, sgw_program_compiled, (const char* name, const char* stage, const char* spv_path), {
    if (!Module.sgpuTools) return;
    (Module.sgpuPrograms || (Module.sgpuPrograms = {}))[UTF8ToString(name)] = { stage: UTF8ToString(stage), spv: UTF8ToString(spv_path) };
});

/* The tool folder the runtime is given when the page has tools: files that stand for the compilers, where the runtime
   looks for them (sg_find_tool "glslang", comp_gsharp.c find_gsc), so "are compilers available" is true for exactly the
   tools the page has. Returns the folder, or "" without tools (shipped mode). */
const char* sgw_tool_dir(void)
{
    static char dir[64];
    if (dir[0]) return dir;
    if (!sgw_tools_have("run")) return "";
    snprintf(dir, sizeof dir, "/sgpu-tools");
    const char* files[] = { "/sgpu-tools/glslang/bin/glslang", sgw_tools_have("gsc") ? "/sgpu-tools/gsharp/gsc" : NULL };
    mkdir("/sgpu-tools", 0777); mkdir("/sgpu-tools/glslang", 0777); mkdir("/sgpu-tools/glslang/bin", 0777); mkdir("/sgpu-tools/gsharp", 0777);
    for (int i = 0; i < 2; i++) {
        if (!files[i]) continue;
        FILE* f = fopen(files[i], "wb");
        if (f) { fputs("the page's tool (Module.sgpuTools)\n", f); fclose(f); }
    }
    return dir;
}
