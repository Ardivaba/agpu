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

static void fill(const char* dir, const char* name, const char* bytes, size_t n) { char p[700]; snprintf(p, sizeof p, "%s\\%s", dir, name); FILE* f = fopen(p, "wb"); fwrite(bytes, 1, n, f); fclose(f); }
static const char* text_of(const char* dir, const char* name) { static char t[256]; char p[700]; snprintf(p, sizeof p, "%s\\%s", dir, name); FILE* f = fopen(p, "rb"); size_t n = f ? fread(t, 1, 255, f) : 0; t[n] = 0; if (f) fclose(f); return f ? t : "not there"; }
static int others(const char* dir) { char p[700]; snprintf(p, sizeof p, "%s\\*", dir); WIN32_FIND_DATAA d; int n = 0; HANDLE h = FindFirstFileA(p, &d); if (h == INVALID_HANDLE_VALUE) return 0; do n += strstr(d.cFileName, ".new") || strstr(d.cFileName, ".link"); while (FindNextFileA(h, &d)); FindClose(h); return n; }
static double ms(void) { LARGE_INTEGER t, f; QueryPerformanceCounter(&t); QueryPerformanceFrequency(&f); return 1000.0 * (double)t.QuadPart / (double)f.QuadPart; }

/* the PC died while a slot was written: the name is new and holds zeros */
static void broken(const char* home, const char* copy, const sg_event* like)
{
    char zeros[21] = { 0 }, p[700], q[700];
    sg_event e = *like;
    e.type = 1103; e.a = 107; sv_event(&e); e.a = 109; sv_event(&e); sv_settle();
    is("a slot keeps the one before", text_of(home, "save3.txt.before"), "107 8 9 0.5 0 0 0\n");
    is("and the new one", text_of(home, "save3.txt"), "109 8 9 0.5 0 0 0\n");
    fill(home, "save2.txt", "5 0 0 0 0 0 0\n", 14);
    fill(home, "save3.txt", zeros, 21);
    is("zeros: the one before is taken, and the game is told", starts(copy, false), "Save1A=4 Save2A=5 Save3A=107 Save3B=8 Save3C=9 Save3X=0.5 SaveLost=8 ");
    is("it is put right at once", text_of(home, "save3.txt"), "107 8 9 0.5 0 0 0\n");
    is("and said only once", starts(copy, false), "Save1A=4 Save2A=5 Save3A=107 Save3B=8 Save3C=9 Save3X=0.5 ");
    fill(home, "save3.txt", zeros, 21); e.a = 110; sv_event(&e); sv_settle();
    is("a damaged one never becomes the one before", text_of(home, "save3.txt.before"), "107 8 9 0.5 0 0 0\n");
    /* (it died between the two exchanges: both names are the same file) */
    snprintf(p, sizeof p, "%s\\save3.txt", home); snprintf(q, sizeof q, "%s\\save3.txt.before", home); DeleteFileA(q); CreateHardLinkA(q, p, NULL);
    e.a = 111; sv_event(&e); sv_settle();
    is("cut off between the two exchanges: goes on", text_of(home, "save3.txt.before"), "110 8 9 0.5 0 0 0\n");
    is("with the new one", text_of(home, "save3.txt"), "111 8 9 0.5 0 0 0\n");
    double most = 0, all, t = ms();
    for (int i = 0; i < 300; i++) { double a = ms(); e.type = 1103u + (uint32_t)(i % 2); e.a = 1000u + (uint32_t)i; sv_event(&e); a = ms() - a; if (a > most && i < 60) most = a; }
    sv_settle(); all = ms() - t;
    is("300 in a row: the last ones are there", text_of(home, "save3.txt"), "1298 8 9 0.5 0 0 0\n");
    is("of both", text_of(home, "save4.txt"), "1299 8 9 0.5 0 0 0\n");
    is("nothing is left over", others(home) ? "something" : "", "");
    printf("     one write takes %.2f ms on this disk; the game waited %.3f ms at most\n", all / 300, most);
    snprintf(p, sizeof p, "%s\\save3.txt", home); DeleteFileA(p); snprintf(p, sizeof p, "%s\\save4.txt", home); DeleteFileA(p);
    is("deleted on purpose: the one before doesn't bring it back", starts(copy, false), "Save1A=4 Save2A=5 ");
}

/* a program that is killed in the middle of saving, over and over: whatever it was at, every slot can be read, and slot 1, always given out after slot 0, is never ahead of it */
static int saves_for_ever(void)
{
    sv_open(".", true);
    for (uint32_t i = 1; ; i++) for (uint32_t slot = 0; slot < 2; slot++) { sg_event e = { .type = 1100 + slot, .a = i, .b = 4294967295u, .c = i, .x = 0.5f }; sv_event(&e); }
}
static void killed(const char* dir)
{
    char me[600], line_[700], p[700];
    int broke = 0, ahead = 0, rounds = 0; unsigned most = 0; bool seen[4] = { false };
    GetModuleFileNameA(NULL, me, sizeof me);
    snprintf(line_, sizeof line_, "\"%s\" writes", me);
    SetEnvironmentVariableA("SGPU_SAVE_DIR", dir);
    srand(7);
    for (int i = 0; i < 40; i++) {
        STARTUPINFOA si = { sizeof si }; PROCESS_INFORMATION pi;
        if (!CreateProcessA(NULL, line_, NULL, NULL, FALSE, CREATE_NO_WINDOW, NULL, NULL, &si, &pi)) break;
        Sleep(60 + (DWORD)(rand() % 90));
        TerminateProcess(pi.hProcess, 1); WaitForSingleObject(pi.hProcess, INFINITE); CloseHandle(pi.hThread); CloseHandle(pi.hProcess);
        unsigned at[2] = { 0, 0 };
        for (int k = 0; k < 4; k++) {
            line l; const char* t; snprintf(p, sizeof p, "save%d.txt%s", k & 1, k & 2 ? ".before" : ""); t = text_of(dir, p);
            if (!strcmp(t, "not there") && !seen[k]) continue;       /* (killed before it had saved twice: on a busy PC more than once. What was there once stays) */
            seen[k] = true;
            if (!reads(t, &l) || l.word[0] != l.word[2] || l.word[1] != 4294967295u || t[strlen(t) - 1] != '\n') { broke++; printf("     %s: \"%s\"\n", p, t); } else if (k < 2) at[k] = l.word[0];
        }
        if (i && at[1] != at[0] && at[1] + 1 != at[0] && !(at[0] == 1)) ahead++;
        if (at[0] > most) most = at[0];
        rounds++;
    }
    SetEnvironmentVariableA("SGPU_SAVE_DIR", NULL);
    printf("     killed %d times while saving; up to %u saves a time\n", rounds, 2 * most);
    is("killed while saving: every slot and the one before it can be read", rounds == 40 && most > 0 && seen[0] && seen[1] && seen[2] && seen[3] && !broke ? "" : "no", "");
    is("and they are in the order they were given out", ahead ? "no" : "", "");
}

int main(int argc, char** argv)
{
    if (argc > 1 && !strcmp(argv[1], "writes")) return saves_for_ever();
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
    is("a damaged one with none before it is left out, and the game is told", starts(a, false), "Save1A=4 SaveLost=1024 ");
    broken(home, a, &e);
    const char* wrong[] = { "..", "..\\x", "C:\\x", "a/b", "a\\b", ".x", "x ", "x.", "a:b" };
    for (int i = 0; i < 9; i++) { g_folder = wrong[i]; char w[80]; snprintf(w, sizeof w, "no folder name: \"%s\"", wrong[i]); is(w, starts(b, false), "Save0A=1 Save0B=2 Save0C=3 Save2A=5 "); }
    g_folder = folder;
    SetEnvironmentVariableA("SGPU_SAVE_DIR", a);
    is("SGPU_SAVE_DIR wins", starts(b, false), "");
    sv_event(&e); sv_settle(); is("and is written to", has(a, "save0.txt") ? "" : "not there", "");
    SetEnvironmentVariableA("SGPU_SAVE_DIR", NULL);
    killed(c);
    gone(a); gone(b); gone(c); gone(home);
    printf(bad ? "SAVES TEST FAILED (%d)\n" : "SAVES TEST PASSED\n", bad);
    return bad != 0;
}
