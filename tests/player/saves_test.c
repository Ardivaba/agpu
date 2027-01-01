/* saves_test.c — src/player/saves.c without an engine: node tests/player/run.mjs. Works in a folder of its own under
   %LOCALAPPDATA% and in one under %TEMP%, both removed at the end. */
#include "../../src/player/saves.c"
#include <assert.h>

static const char* g_folder = "";
static char g_seen[4096], g_name[128], g_told[6000];
static int g_games_wanted, g_zeros;       /* how many savegames the project has; how many fields were set to 0 */
int32_t sg_game_project_value(sg_game* g, const char* key, char* out, uint32_t cap)
{
    (void)g;
    const char* v = !strcmp(key, "sgpu.save.folder") ? g_folder : !strcmp(key, "sgpu.save.type") ? "Profile" : !strcmp(key, "sgpu.save.entity") ? "2" : !g_games_wanted ? "" :
                    !strcmp(key, "sgpu.save.games.count") ? "3" : !strcmp(key, "sgpu.save.games.type") ? "Saves" : !strcmp(key, "sgpu.save.games.entity") ? "5" : !strcmp(key, "sgpu.save.games.shared") ? "1" : "";
    snprintf(out, cap, "%s", v);
    return (int32_t)strlen(v);
}
int32_t sg_json_value(const char* json, const char* key, char* out, uint32_t cap) { return strcmp(json, "{}") ? 0 : sg_game_project_value(NULL, key, out, cap); }
sg_result sg_game_initialize_component_value(sg_game* g, uint32_t e, const char* type, uint32_t n, const char* field, const char* value)
{
    (void)g; (void)n;
    size_t k = strlen(g_seen);
    if (e == 5 && !strcmp(type, "Saves")) { k = strlen(g_told); snprintf(g_told + k, sizeof g_told - k, "%s=%s ", field, value); return SG_OK; }
    if (!strcmp(value, "0")) g_zeros++;
    if (e == 2 && !strcmp(type, "Profile") && strcmp(value, "0")) snprintf(g_seen + k, sizeof g_seen - k, "%s=%s ", field, value);
    return SG_OK;
}
sg_result sg_game_set_component_property(sg_game* g, uint32_t e, const char* type, uint32_t n, const char* field, const char* value) { return sg_game_initialize_component_value(g, e, type, n, field, value); }
void sg_net_set_name(sg_game* g, const char* n) { (void)g; snprintf(g_name, sizeof g_name, "%s", n); }
const char* sg_last_error(void) { return ""; }

static int bad;
static void is(const char* what, const char* got, const char* want) { int ok = !strcmp(got, want); bad += !ok; printf("%s %s%s%s%s%s\n", ok ? "ok  " : "BAD ", what, ok ? "" : ": got \"", ok ? "" : got, ok ? "" : "\", want \"", ok ? "" : want); }
static void lay(const char* dir, const char* name, const char* text) { char p[700]; snprintf(p, sizeof p, "%s\\.sgpu", dir); CreateDirectoryA(dir, NULL); CreateDirectoryA(p, NULL); snprintf(p, sizeof p, "%s\\project.json", dir); { FILE* j = fopen(p, "wb"); fputs("{}", j); fclose(j); } snprintf(p, sizeof p, "%s\\.sgpu\\%s", dir, name); FILE* f = fopen(p, "wb"); fputs(text, f); fclose(f); }
static const char* starts(const char* project, bool headless) { g_told[0] = 0; g_zeros = 0; g_seen[0] = 0; g_name[0] = 0; sv_open(project, headless); sv_load(NULL); sv_name(NULL, NULL); return g_seen; }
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

/* ---- several savegames */
static const char* slot_of(const char* home, int game, const char* name) { char p[900]; if (!game) return text_of(home, name); snprintf(p, sizeof p, "%s\\savegame%d", home, game + 1); return text_of(p, name); }
static int files(const char* dir)
{
    char p[900]; int n = 0; WIN32_FIND_DATAA d; snprintf(p, sizeof p, "%s\\*", dir); HANDLE h = FindFirstFileA(p, &d);
    if (h == INVALID_HANDLE_VALUE) return 0;
    do n += d.cFileName[0] != '.'; while (FindNextFileA(h, &d));
    FindClose(h);
    return n;
}
/* changes and writes without an end: whatever is in savegame n says n (word b), in every slot but the shared one */
static int changes_for_ever(const char* project)
{
    g_games_wanted = 1; sv_open(project, true);
    for (uint32_t i = GetTickCount() / 7; ; i++) {      /* (not always from the same one on: a round takes as long as this lives) */
        const uint32_t g = i % 3;
        if (!sv_choose(g)) return 7;
        for (uint32_t k = 0; k < 4; k++) { sg_event e = { .type = 1100u + (k == 1 ? 8 : k), .a = i, .b = 100u + sv_game(), .c = i, .x = 0.5f }; sv_event(&e); }
        Sleep(0);
    }
}
static void savegames(const char* home, const char* copy, const char* dir)
{
    char p[900], q[900], was[300];
    sg_event e = { .type = 1100, .a = 11, .b = 8, .c = 9, .x = 0.5f };
    gone(home); g_folder = strrchr(home, '\\') + 1; g_games_wanted = 0;
    starts(copy, false); sv_event(&e); e.type = 1101; e.a = 4; sv_event(&e); e.type = 1108; e.a = 5; sv_event(&e); sv_settle();
    fill(home, "run.sav", "a run", 5); fill(home, "builds.sav", "builds", 6);
    const int before = files(home);
    g_games_wanted = 1;
    is("several savegames: today's is the first", starts(copy, false), "Save0A=11 Save0B=8 Save0C=9 Save0X=0.5 Save1A=4 Save1B=8 Save1C=9 Save1X=0.5 Save8A=5 Save8B=8 Save8C=9 Save8X=0.5 ");
    is("and it is told so", strstr(g_told, "Loaded=0 ") && strstr(g_told, "Kept0=[11,8,9,0,0,0,0,4,8,9,") && strstr(g_told, "Kept1=[0,0,0,") && strstr(g_told, "Names=[0,0,0,0,0,0,0,0,0,0,0,0]") ? "" : g_told, "");
    sv_choose(0);
    is("who only looks leaves everything as it was", files(home) == before ? "" : "another number of files", "");
    strcpy(was, text_of(home, "save0.txt"));
    is("to the second", sv_choose(1) && sv_game() == 1 ? "" : "no", "");
    is("it is written down", text_of(home, "savegame.txt"), "2\n\n\n\n");
    { SYSTEMTIME t; GetLocalTime(&t); snprintf(p, sizeof p, "%s\\savegame1-copy-%04d-%02d-%02d", home, t.wYear, t.wMonth, t.wDay); }
    is("the first one is copied beside it", text_of(p, "save0.txt"), was); is("its run, too", text_of(p, "run.sav"), "a run"); is("and its builds", text_of(p, "builds.sav"), "builds");
    g_told[0] = 0; g_seen[0] = 0; g_zeros = 0; sv_load_again(NULL);
    is("loaded anew: only the settings are the same", g_seen, "Save1A=4 Save1B=8 Save1C=9 Save1X=0.5 ");
    is("and all else is set to nothing", g_zeros == 7 * 8 + 3 + 1 ? "" : "not all", "");
    is("the page knows it", strstr(g_told, "Loaded=1 ") && strstr(g_told, "Kept0=[11,8,9,") ? "" : g_told, "");
    e.type = 1100; e.a = 22; sv_event(&e); e.type = 1101; e.a = 44; sv_event(&e); sv_settle();
    is("what is won goes into the second", slot_of(home, 1, "save0.txt"), "22 8 9 0.5 0 0 0\n"); is("the first stays", text_of(home, "save0.txt"), was); is("the settings are for all", text_of(home, "save1.txt"), "44 8 9 0.5 0 0 0\n");
    is("and not in the second", slot_of(home, 1, "save1.txt"), "not there");
    sv_call(1, L"With Ardi "); sv_call(2, L"Testing, far too long a name");
    is("names", text_of(home, "savegame.txt"), "2\n\nWith Ardi\nTesting, far too\n");
    is("the next start goes on with it", starts(copy, false), "Save0A=22 Save0B=8 Save0C=9 Save0X=0.5 Save1A=44 Save1B=8 Save1C=9 Save1X=0.5 ");
    is("its name goes along", strstr(g_told, "Names=[0,0,0,0,1752459607,") ? "" : g_told, "");
    { char d[2200]; is("the game's own files go there", sv_game_dir(NULL, d, sizeof d) && strstr(d, "\\savegame2") ? "" : d, ""); is("with a folder of one's own, too", sv_game_dir(dir, d, sizeof d) && strstr(d, "\\savegame2") && !strncmp(d, dir, strlen(dir)) ? "" : d, ""); }
    sv_choose(0); sv_choose(2); sv_choose(0);
    snprintf(q, sizeof q, "%s\\savegame1-copy-*", home); { WIN32_FIND_DATAA d; HANDLE h = FindFirstFileA(q, &d); int n = 0; if (h != INVALID_HANDLE_VALUE) { do n++; while (FindNextFileA(h, &d)); FindClose(h); } is("one copy a day is enough", n == 1 ? "" : "more", ""); }
    snprintf(q, sizeof q, "%s\\savegame2-copy-%s", home, p + strlen(p) - 10); is("the second one is copied when it is left, too", text_of(q, "save0.txt"), "22 8 9 0.5 0 0 0\n");
    { /* older copies: the first and the last three stay, and what only looks like one */
        static const char* const old[] = { "savegame1-copy-2026-01-01", "savegame1-copy-2026-02-01", "savegame1-copy-2026-03-01", "savegame1-copy-2026-04-01", "savegame1-copy-2026-05-01", "savegame1-copy-mine", "savegame1-copy-2026-02-01x" };
        for (int i = 0; i < 7; i++) { snprintf(q, sizeof q, "%s\\%s", home, old[i]); CreateDirectoryA(q, NULL); fill(q, "save0.txt", "1 0 0 0 0 0 0\n", 14); }
        snprintf(q, sizeof q, "%s\\%s", home, old[2]); fill(q, "a note of mine.txt", "x", 1);
        snprintf(q, sizeof q, "rmdir /s /q \"%s\"", p); system(q); sv_choose(1); sv_choose(0);
        char left[200] = ""; for (int i = 0; i < 7; i++) { snprintf(q, sizeof q, "%s\\%s", home, old[i]); strcat(left, GetFileAttributesA(q) != INVALID_FILE_ATTRIBUTES ? "1" : "0"); }
        is("of many copies the first and the last three stay, and nothing of somebody's own goes", left, "1011111"); is("today's is there again", has(p, "save0.txt") ? "" : "no", "");
    }
    is("back in the first", starts(copy, false), "Save0A=11 Save0B=8 Save0C=9 Save0X=0.5 Save1A=44 Save1B=8 Save1C=9 Save1X=0.5 Save8A=5 Save8B=8 Save8C=9 Save8X=0.5 ");
    const char* bad_ones[] = { "", "0\n", "4\n", "22\n", "x", "\n\n\n", "2x\n" };
    for (int i = 0; i < 7; i++) { fill(home, "savegame.txt", bad_ones[i], strlen(bad_ones[i])); starts(copy, false); char w[80]; snprintf(w, sizeof w, "a choice that can't be read (%d): the first", i); is(w, sv_game() == 0 ? "" : "another", ""); }
    fill(home, "savegame.txt", "3\r\nA\r\nB\r\nC\r\n", 14); starts(copy, false); is("written by hand in Windows' way", sv_game() == 2 && !wcscmp(g_names[2], L"C") ? "" : "no", "");
    snprintf(q, sizeof q, "%s\\savegame3", home); gone(q); starts(copy, false); is("its folder is gone: the first, not an empty one", sv_game() == 0 ? "" : "another", "");
    SetEnvironmentVariableA("SGPU_SAVEGAME", "2"); _putenv("SGPU_SAVEGAME=2"); starts(copy, false); is("SGPU_SAVEGAME for one start", sv_game() == 1 ? "" : "no", ""); is("isn't written down", text_of(home, "savegame.txt")[0] == '3' ? "" : "it is", ""); _putenv("SGPU_SAVEGAME="); SetEnvironmentVariableA("SGPU_SAVEGAME", NULL);
    /* a full disk, or a folder nobody may write into: here a file that stands where the folder would be */
    gone(home); starts(copy, false); e.type = 1100; e.a = 11; sv_event(&e); sv_settle(); fill(home, "savegame2", "in the way", 10);
    is("it can't be written there: the old one stays", !sv_choose(1) && sv_game() == 0 && !has(home, "savegame.txt") ? "" : "it went", "");
    is("and nothing of it is lost", text_of(home, "save0.txt"), "11 8 9 0.5 0 0 0\n");

    /* killed at any moment, over and over */
    char me[600], run[1300]; int mixed = 0, lost = 0, rounds = 0, seen[3] = { 0 };
    gone(dir); CreateDirectoryA(dir, NULL); GetModuleFileNameA(NULL, me, sizeof me); snprintf(run, sizeof run, "\"%s\" changes \"%s\"", me, copy); SetEnvironmentVariableA("SGPU_SAVE_DIR", dir); srand(11);
    for (int i = 0; i < 40; i++) {
        STARTUPINFOA si = { sizeof si }; PROCESS_INFORMATION pi;
        if (!CreateProcessA(NULL, run, NULL, NULL, FALSE, CREATE_NO_WINDOW, NULL, NULL, &si, &pi)) break;
        Sleep(80 + (DWORD)(rand() % 120)); DWORD code = 0; GetExitCodeProcess(pi.hProcess, &code); if (code != STILL_ACTIVE) { lost++; printf("     it ended by itself: %lu\n", code); }
        TerminateProcess(pi.hProcess, 1); WaitForSingleObject(pi.hProcess, INFINITE); CloseHandle(pi.hThread); CloseHandle(pi.hProcess); rounds++;
        for (int g = 0; g < 3; g++) for (int k = 0; k < 8; k++) {
            static const char* const names[] = { "save0.txt", "save2.txt", "save3.txt", "save8.txt", "save0.txt.before", "save2.txt.before", "save3.txt.before", "save8.txt.before" };
            line l; const char* t = slot_of(dir, g, names[k]);
            if (!strcmp(t, "not there")) { if (k < 4 && seen[g] >> k & 1) { lost++; printf("     %d: savegame %d, %s is gone\n", i, g + 1, names[k]); } continue; }
            if (!reads(t, &l)) { lost++; printf("     %d: savegame %d, %s can't be read: %s\n", i, g + 1, names[k], t); continue; }
            if (k < 4) seen[g] |= 1 << k;
            if (l.word[1] != 100u + (unsigned)g) { mixed++; printf("     %d: savegame %d, %s is another one's: %s\n", i, g + 1, names[k], t); }
        }
        const char* c = text_of(dir, "savegame.txt"); if (strcmp(c, "not there") && !(c[0] >= '1' && c[0] <= '3' && c[1] == '\n')) { lost++; printf("     %d: savegame.txt: %s\n", i, c); }
    }
    SetEnvironmentVariableA("SGPU_SAVE_DIR", NULL);
    printf("     killed %d times while changing and saving; seen in the three: %x %x %x\n", rounds, seen[0], seen[1], seen[2]);
    is("killed while changing: nothing of one lies in another", rounds == 40 && !mixed && seen[0] && seen[1] && seen[2] ? "" : "it does", "");
    is("and nothing is lost or unreadable", lost ? "it is" : "", "");
    g_games_wanted = 0;
}

int main(int argc, char** argv)
{
    if (argc > 1 && !strcmp(argv[1], "writes")) return saves_for_ever();
    if (argc > 2 && !strcmp(argv[1], "changes")) return changes_for_ever(argv[2]);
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
    savegames(home, a, c);
    gone(a); gone(b); gone(c); gone(home);
    printf(bad ? "SAVES TEST FAILED (%d)\n" : "SAVES TEST PASSED\n", bad);
    return bad != 0;
}
