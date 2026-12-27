/* diary.c alone, no game: in a folder of its own in Windows' temporary one. The exit code is how much was wrong. */
#include "../../src/player/diary.c"

static const char* g_first = "1960";
int32_t sg_game_project_value(sg_game* g, const char* path, char* out, uint32_t cap)
{
    (void)g;
    const char* v = strstr(path, ".first") ? g_first : strstr(path, ".last") ? "1979" : "runs";
    if (!v[0]) return 0;
    snprintf(out, cap, "%s", v);
    return 1;
}
bool sv_path(const wchar_t* name, wchar_t* out, int cap) { (void)name; (void)out; (void)cap; return false; }

static int g_bad;
static void is(bool ok, const char* what) { printf("%s %s\n", ok ? "ok  " : "FAIL", what); g_bad += !ok; }
static int count(const char* dir, const char* what) { char p[1200]; WIN32_FIND_DATAA d; int n = 0; snprintf(p, sizeof p, "%s\\runs\\%s", dir, what); HANDLE h = FindFirstFileA(p, &d); if (h != INVALID_HANDLE_VALUE) { do n++; while (FindNextFileA(h, &d)); FindClose(h); } return n; }
static bool send(uint32_t type, uint32_t a, float x) { sg_event e = { .type = type, .a = a, .b = 4000000000u, .c = 3, .x = x, .y = 16777215.0f, .z = -0.5f, .w = 0 }; return dy_event(&e); }

int main(int argc, char** argv)
{
    char p[1200], line[300];
    char own[600];
    GetTempPathA(400, own); snprintf(own + strlen(own), 100, "sgpu-diary-test-%lu", (unsigned long)GetCurrentProcessId()); CreateDirectoryA(own, NULL);
    const char* dir = argc > 1 ? argv[1] : own;
    g_first = ""; dy_open(NULL, dir); is(!send(1960, 1, 0) && count(dir, "*") == 0, "a project that asks for none: nothing is written, not even a folder");
    g_first = "1960"; dy_open(NULL, dir);
    is(send(1961, 9, 0) && count(dir, "*.log") == 0, "before the first line of a run nothing is written");
    is(!send(1959, 1, 0) && !send(1980, 1, 0), "other events are none of it");
    is(send(1960, 7, 1.25f) && send(1970, 8, 16777215.0f) && count(dir, "*.log") == 1, "a file for the run");
    is(send(1960, 9, 0) && count(dir, "*.log") == 2, "the next run has a file of its own, also in the same second");
    dy_close();
    WIN32_FIND_DATAA d; snprintf(p, sizeof p, "%s\\runs\\*.log", dir); HANDLE h = FindFirstFileA(p, &d); char first[300]; snprintf(first, sizeof first, "%s\\runs\\%s", dir, d.cFileName); FindClose(h);
    FILE* f = fopen(first, "rb"); size_t n = f ? fread(line, 1, sizeof line - 1, f) : 0; line[n] = 0; if (f) fclose(f);
    is(!strcmp(line, "1960 7 4000000000 3 1.25 16777215 -0.5 0\n1970 8 4000000000 3 16777215 16777215 -0.5 0\n"), "every number as it was sent");
    for (int i = 0; i < KEEP + 30; i++) { snprintf(p, sizeof p, "%s\\runs\\2020-01-%02d_%02d-%02d-00.log", dir, 1 + i / 100, i / 60 % 24, i % 60); f = fopen(p, "wb"); if (f) fclose(f); }
    snprintf(p, sizeof p, "%s\\runs\\mine.log", dir); f = fopen(p, "wb"); fclose(f); snprintf(p, sizeof p, "%s\\runs\\2020-01-01 notes.log", dir); f = fopen(p, "wb"); fclose(f);
    int had = count(dir, "*.log") - 2; dy_open(NULL, dir); send(1960, 1, 0); dy_close();
    is(count(dir, "*.log") - 2 == KEEP && had > KEEP, "the oldest go"); is(count(dir, "mine.log") == 1 && count(dir, "2020-01-01 notes.log") == 1, "files with other names stay"); is(count(dir, "20*_*.log") >= 3 && count(dir, "2020-01-01_00-00-00.log") == 0, "and the newest stay");
    if (dir == own) {
        snprintf(p, sizeof p, "%s\\runs\\*.log", dir); h = FindFirstFileA(p, &d);
        if (h != INVALID_HANDLE_VALUE) { do { snprintf(p, sizeof p, "%s\\runs\\%s", dir, d.cFileName); DeleteFileA(p); } while (FindNextFileA(h, &d)); FindClose(h); }
        snprintf(p, sizeof p, "%s\\runs", dir); RemoveDirectoryA(p); RemoveDirectoryA(dir);
    }
    printf(g_bad ? "%d FAILED\n" : "ALL PASSED\n", g_bad);
    return g_bad;
}
