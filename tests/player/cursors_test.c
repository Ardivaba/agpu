/* The project's own mouse pointers (src/player/cursors.c), without a game or a graphics card: a list as project.json would give it, a picture written here. */
#include "../../src/player/cursors.c"
#define STB_IMAGE_WRITE_STATIC
#define STB_IMAGE_WRITE_IMPLEMENTATION
#pragma GCC diagnostic ignored "-Wunused-function"
#include "../../third_party/stb/stb_image_write.h"

static int bad;
#define CHECK(ok, ...) do { if (!(ok)) { bad++; printf("FAILED line %d: ", __LINE__); printf(__VA_ARGS__); printf("\n"); } } while (0)
static const char* const LIST[][2] = {
    { "sgpu.cursors.0.file", "aim.png" }, { "sgpu.cursors.0.x", "64" }, { "sgpu.cursors.0.y", "32" }, { "sgpu.cursors.0.size", "32" },
    { "sgpu.cursors.1.file", "not there.png" },
    { "sgpu.cursors.2.file", "aim.png" }, { "sgpu.cursors.2.size", "48" } };
int32_t sg_game_project_value(sg_game* g, const char* path, char* out, uint32_t cap)
{
    (void)g;
    for (size_t i = 0; i < sizeof LIST / sizeof *LIST; i++) if (!strcmp(LIST[i][0], path)) { snprintf(out, cap, "%s", LIST[i][1]); return 1; }
    return 0;
}
static void want(int n) { sg_event e = { 1118u, (uint32_t)n, 0, 0, 0, 0, 0, 0 }; cu_event(&e); cu_frame(NULL); }
static void size_of(HCURSOR c, int* w, int* h, int* x, int* y)
{
    ICONINFO i = { 0 };
    BITMAP b = { 0 };
    *w = *h = *x = *y = -1;
    if (!GetIconInfo(c, &i)) return;
    if (i.hbmColor && GetObjectW(i.hbmColor, sizeof b, &b)) { *w = b.bmWidth; *h = b.bmHeight; }
    *x = (int)i.xHotspot; *y = (int)i.yHotspot;
    if (i.hbmColor) DeleteObject(i.hbmColor);
    if (i.hbmMask) DeleteObject(i.hbmMask);
}

int main(int argc, char** argv)
{
    /* 128 wide, 64 high: the left half red and solid, the right half blue and not there at all */
    static uint8_t px[64][128][4];
    char file[1200], project[1200];
    for (int y = 0; y < 64; y++) for (int x = 0; x < 128; x++) { px[y][x][0] = x < 64 ? 255 : 0; px[y][x][2] = x < 64 ? 0 : 255; px[y][x][3] = x < 64 ? 255 : 0; }
    const char* dir = argc > 1 ? argv[1] : getenv("TEMP") ? getenv("TEMP") : ".";
    snprintf(file, sizeof file, "%s/aim.png", dir); snprintf(project, sizeof project, "%s/project.json", dir);
    CHECK(stbi_write_png(file, 128, 64, 4, px, 128 * 4), "the picture can't be written");
    cu_init(NULL, project);
    HCURSOR arrow = LoadCursorW(NULL, (LPCWSTR)IDC_ARROW);
    int w, h, x, y;
    CHECK(C.count == 3, "three in the list, not %d", C.count);
    CHECK(cu_shown() == -1 && cu_now(NULL) == arrow, "nobody has asked: the arrow");
    want(0);
    CHECK(cu_shown() == 0 && cu_now(NULL) != arrow, "the first one is on");
    size_of(cu_now(NULL), &w, &h, &x, &y);
    CHECK(w == 32 && h == 16 && x == 16 && y == 8, "32 x 16 with its point at 16, 8, not %d x %d at %d, %d", w, h, x, y);
    CHECK(cu_now(NULL) == cu_now(NULL), "made once");
    want(1); CHECK(cu_shown() == -1 && cu_now(NULL) == arrow, "its file isn't there: the arrow");
    want(2); size_of(cu_now(NULL), &w, &h, &x, &y); CHECK(cu_shown() == 2 && w == 48 && x == 0, "the third one, 48 wide, not %d", w);
    want(3); CHECK(cu_shown() == -1, "no such number: the arrow");
    want(0); want(-1); CHECK(cu_shown() == -1, "-1: the arrow");
    want(0); Sleep(200); cu_frame(NULL); CHECK(cu_shown() == -1, "not a word for a while: the arrow");
    /* larger views get a larger one, and what isn't there leaves no colour at the edge */
    measure(&C.p[0], 2160, &w, &h); CHECK(w == 64 && h == 32, "twice as large at 2160 rows, not %d x %d", w, h);
    measure(&C.p[0], 300, &w, &h); CHECK(w == 19, "never tiny, not %d", w);
    uint8_t* s = smaller(&C.p[0], 32, 16);
    CHECK(s && s[2] == 255 && s[0] == 0 && s[3] == 255, "red and solid at the left");
    CHECK(s && s[31 * 4] == 0 && s[31 * 4 + 3] == 0, "nothing at the right");
    free(s);
    remove(file);
    printf(bad ? "%d checks failed\n" : "cursors: all fine\n", bad);
    return bad != 0;
}
