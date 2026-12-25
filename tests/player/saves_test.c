/* saves_test.c — src/player/saves.c without an engine: node tests/player/run.mjs. Works in a folder of its own under
   %LOCALAPPDATA% and in one under %TEMP%, both removed at the end. */
#include "../../src/player/saves.c"
#include <assert.h>

static const char* g_folder = "";
static char g_seen[4096], g_name[128];
int32_t sg_game_project_value(sg_game* g, const char* key, char* out, uint32_t cap)
{
    (void)g;
    const char* v = !strcmp(key, "sgpu.save.folder") ? g_folder : !strcmp(key, "sgpu.save.type") ? "Profile" : !strcmp(key, "sgpu.save.entity") ? "2" : "";
    snprintf(out, cap, "%s", v);
    return (int32_t)strlen(v);
}
int32_t sg_json_value(const char* json, const char* key, char* out, uint32_t cap) { return strcmp(json, "{}") ? 0 : sg_game_project_value(NULL, key, out, cap); }
sg_result sg_game_initialize_component_value(sg_game* g, uint32_t e, const char* type, uint32_t n, const char* field, const char* value)
{
    (void)g; (void)n;
    size_t k = strlen(g_seen);
    if (e == 2 && !strcmp(type, "Profile") && strcmp(value, "0")) snprintf(g_seen + k, sizeof g_seen - k, "%s=%s ", field, value);
    return SG_OK;
}
void sg_net_set_name(sg_game* g, const char* n) { (void)g; snprintf(g_name, sizeof g_name, "%s", n); }
const char* sg_last_error(void) { return ""; }

static int bad;
static void is(const char* what, const char* got, const char* want) { int ok = !strcmp(got, want); bad += !ok; printf("%s %s%s%s%s%s\n", ok ? "ok  " : "BAD ", what, ok ? "" : ": got \"", ok ? "" : got, ok ? "" : "\", want \"", ok ? "" : want); }
static void lay(const char* dir, const char* name, const char* text) { char p[700]; snprintf(p, sizeof p, "%s\\.sgpu", dir); CreateDirectoryA(dir, NULL); CreateDirectoryA(p, NULL); snprintf(p, sizeof p, "%s\\project.json", dir); { FILE* j = fopen(p, "wb"); fputs("{}", j); fclose(j); } snprintf(p, sizeof p, "%s\\.sgpu\\%s", dir, name); FILE* f = fopen(p, "wb"); fputs(text, f); fclose(f); }
static const char* starts(const char* project, bool headless) { g_seen[0] = 0; g_name[0] = 0; sv_open(project, headless); sv_load(NULL); sv_name(NULL, NULL); return g_seen; }
static int has(const char* dir, const char* name) { char p[700]; snprintf(p, sizeof p, "%s\\%s", dir, name); return GetFileAttributesA(p) != INVALID_FILE_ATTRIBUTES; }
static void gone(const char* dir) { char c[800]; snprintf(c, sizeof c, "rmdir /s /q \"%s\" 2>nul", dir); system(c); }

int main(void)
{
    char t[300], a[400], b[400], c[400], bj[440], home[400], folder[64];
    GetTempPathA(sizeof t, t);
    snprintf(folder, sizeof folder, "agpu saves test %lu", GetCurrentProcessId());
    snprintf(home, sizeof home, "%s\\%s", getenv("LOCALAPPDATA"), folder);
    snprintf(a, sizeof a, "%s%s a", t, folder); snprintf(b, sizeof b, "%s%s b", t, folder); snprintf(c, sizeof c, "%s%s c", t, folder);
    snprintf(bj, sizeof bj, "%s\\project.json", b);
    sg_event e = { .type = 1100, .a = 7, .b = 8, .c = 9, .x = 0.5f };
    sg_event n = { .type = 1112, .a = 'A' | 'r' << 8 | 'd' << 16 | 0xF5u << 24 };
    SetEnvironmentVariableA("SGPU_SAVE_DIR", NULL);
    lay(a, "x.txt", ""); lay(b, "save0.txt", "1 2 3 0 0 0 0\n"); lay(b, "save2.txt", "5 0 0 0 0 0 0\n"); lay(b, "name.txt", "Bo\n"); lay(c, "save0.txt", "99 0 0 0 0 0 0\n"); lay(c, "save1.txt", "4 0 0 0 0 0 0\n");

    is("no folder asked for: beside the project", starts(b, false), "Save0A=1 Save0B=2 Save0C=3 Save2A=5 ");
    g_folder = folder;
    is("a test run stays beside the project", starts(b, true), "Save0A=1 Save0B=2 Save0C=3 Save2A=5 ");
    is("and makes no folder", has(home, "") ? "made" : "", "");
    is("a copy without progress starts at nothing", starts(a, false), "");
    is("and writes nothing by itself", has(home, "") ? "made" : "", "");
    is("a later copy still brings its progress", starts(bj, false), "Save0A=1 Save0B=2 Save0C=3 Save2A=5 ");
    is("and the name", g_name, "Bo");
    is("the old files stay", has(b, ".sgpu\\save0.txt") && has(b, ".sgpu\\save2.txt") ? "" : "gone", "");
    is("a third copy: only what is missing", starts(c, false), "Save0A=1 Save0B=2 Save0C=3 Save1A=4 Save2A=5 ");
    sv_event(&e); sv_name(NULL, &n);
    is("what is saved, every copy sees", starts(a, false), "Save0A=7 Save0B=8 Save0C=9 Save0X=0.5 Save1A=4 Save2A=5 ");
    is("the typed name too", g_name, "Ard\xC3\xB5");
    { char p[500]; snprintf(p, sizeof p, "%s\\save0.txt", home); DeleteFileA(p); }
    is("deleted on purpose: doesn't come back from an old copy", starts(b, false), "Save1A=4 Save2A=5 ");
    { char p[500]; snprintf(p, sizeof p, "%s\\save2.txt", home); FILE* f = fopen(p, "wb"); fputs("5 0", f); fclose(f); }
    is("a damaged one is left out", starts(a, false), "Save1A=4 ");
    const char* wrong[] = { "..", "..\\x", "C:\\x", "a/b", "a\\b", ".x", "x ", "x.", "a:b" };
    for (int i = 0; i < 9; i++) { g_folder = wrong[i]; char w[80]; snprintf(w, sizeof w, "no folder name: \"%s\"", wrong[i]); is(w, starts(b, false), "Save0A=1 Save0B=2 Save0C=3 Save2A=5 "); }
    g_folder = folder;
    SetEnvironmentVariableA("SGPU_SAVE_DIR", a);
    is("SGPU_SAVE_DIR wins", starts(b, false), "");
    sv_event(&e); is("and is written to", has(a, "save0.txt") ? "" : "not there", "");
    SetEnvironmentVariableA("SGPU_SAVE_DIR", NULL);
    gone(a); gone(b); gone(c); gone(home);
    printf(bad ? "SAVES TEST FAILED (%d)\n" : "SAVES TEST PASSED\n", bad);
    return bad != 0;
}
