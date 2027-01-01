/* heard.c — "which sound was that?": F10 opens a page over the game with every sound it just played, newest first: what it is in plain words, how often,
 * how far away, how loud it came to the ear, whether something cut it off. A click plays it by itself, a second button as it was heard; and one can say
 * "good" or "rework", with a line about what should change. No other program is needed for it, and nothing but the game's own list of sounds.
 *
 * Alone the game stands still meanwhile. With others it is ONE page for all, as the board (board.c): whoever presses F10 opens it for everybody, the game stands still on every
 * machine, and it goes on when all have closed it (or the host closes it for all). Every machine hears something else, so each sends what it heard as numbers, and at the top one picks
 * whose list all look at; who picks another kind or time, searches or scrolls does it for everybody, and what one clicks all hear. A game that knows nothing of it (HD_EVENT + 1 below)
 * goes on instead, and each has the page for themselves.
 *
 * With the game: key 248 is pressed: this player wants the page; 249: this player has closed it, or opens it again; 250: the host closes it for all. The game stands still and says so
 * several times a second: sgEmit( 1151, pause, done, open ), x: the number of this pause (another one: opened anew), whether this player has closed it, a bit for each player it still waits
 * for and one for each who has closed it; y: who opened it. 0, or silence: it is over.
 *
 * Messages (HD_MESSAGE, what, whose, 0): 1 a mark, guest to host; 2 a list: the pause, how many, then `told` each; 3 the page; 4 a sound that was clicked; 5 a mark as the host wrote it
 * down. 3 to 5 are JSON. A guest's 2 to 4 go to the host, who passes them on to the others.
 *
 * What a sound is called: a .json file, { family: { "says": "Enemy ice bolt is thrown", "group": "Enemy attacks" } }, named in the project's soundroom.json as
 * "sounds" (the sound room of the editor reads the same). `ember1` to `ember4` are one family, "ember", with four variants. A family that isn't in there goes by its name.
 *
 * What is said about a sound stands in sound-marks.json, beside feedback.json on the host's PC (fb_write):
 *   { "marks": [ { "id", "family", "says", "group", "file", "number", "verdict": "good|rework", "text", "player", "time", "game",
 *                  "heard_by": whose list it was (one page for all), "times", "metres", "loud": percent, "cut", "nothing": how often it wasn't played at all } ] }, the oldest first
 * A guest's goes to the host as a message: HD_MESSAGE, 1, 0, 0, then the mark as JSON; the host says who it was and when.
 * And each is one line of the players' talk, too (said.json, board.c), so that whoever keeps the tasks sees it at once and can answer there:
 *   [sound 517, Shaman's fire, room 8] rework: too thin
 *
 * EVERYBODY'S OWN TICKS (asked for by a player, 31 December 2026: "if i press good on F10 for a sound that it will always stay good over there so next time ... i can filter out all the good ones and see only the ones what still needs a work").
 * They lie on each player's own PC, sound-ticks.json in the same folder, and go by the family's name, never by a number:
 *   { "show": 0 all, 1 not good yet, 2 good, 3 rework (what somebody really wants changed), "marks": { "ember": { "v": "good|rework", "print": "what its files were like then", "time" } } }
 * When its files are others than they were ("print"), or its "rev" in the list of names is another one (for what was changed without a new file), a good one is "new": it needs work until one has heard it again.
 * The first time what this PC's own player said before is taken over from sound-marks.json (the seat stands in the id).
 *
 * THE CATALOG (the same day: "somewhere in f10 add sound catalog with search bar"): the second page, every sound the game has, in groups, with the same search, ticks and filter. It is each player's own, also with others in the game, and
 * what one plays there nobody else hears. "off": true in the list of names leaves a family out of it (nothing plays it any more).
 *
 * The window is the program's own (GDI), as the board's: a game's texts are fixed when it is compiled, these aren't. U( n ): 1080 of them from top to bottom.
 */
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include "heard.h"
#include "board.h"
#include "feedback.h"
#include "find.h"
#include "soundroom.h"
#include "owners.h"
#include <windowsx.h>
#include "../../third_party/cjson/cJSON.h"

#define SOUNDS 4096                    /* of the game's list */
#define TOLD   4096                    /* what the engine remembers */
#define ROWS   1024
#define PLAYERS 8
#define BACK   600.0                   /* seconds: as far back as a list goes */
#define GROUPS 40
#define AREAS  256
enum { BIG, BOLD, TEXT, SMALL_, FONTS_ };
enum { A_NONE, A_CLOSE, A_TIME, A_GROUP, A_PLAY, A_AS, A_GOOD, A_REWORK, A_SEND, A_LEAVE, A_ROOM, A_ALL, A_WHOSE, A_OVER, A_TAB, A_SIFT, A_HALL };
enum { M_MARK = 1, M_LIST, M_PAGE, M_PLAY, M_WORD };

typedef struct family { char key[48], says[160], group[48], rev[24]; int first, next; bool off; } family;      /* first: a sound of it (its place in the list); next: which of them the catalog plays next */
typedef struct word { char who[40], text[200]; } word;                                        /* the last that was said about a family */
typedef struct list { sg_sound_told* told; uint32_t many, pause; double now; } list;          /* what one of the players heard, newest first; now: their clock as it was made */
#pragma pack(push, 1)
typedef struct sent { uint16_t sound; uint8_t fate, hall, flags; int8_t pan; uint16_t ago, volume, gain, metres, pitch; } sent;      /* the same on its way: hundredths of a second, thousandths, ten thousandths, tenths of a metre, thousandths */
#pragma pack(pop)
typedef struct row { int fam, last, times, cut, nothing, good; double at, loudest; } row;    /* last: into the list, the newest of it, -1: in the catalog; good: own[], 1 good, 2 rework, 3 it was good and is new */

static struct {
    sg_game*  game;
    HWND      owner, w, find, edit;
    WNDPROC   edit_proc;
    HFONT     font[FONTS_];
    int       px;                      /* how tall the page is, in pixels */
    bool      sounds, open, shown, live;
    char      project[1100];
    int       n, fams, of[SOUNDS];     /* of: a sound's family */
    char*     file[SOUNDS];            /* its file's name, without folder and ending */
    family*   fam;
    char*     said;                    /* by family, the last word of anybody in this session: 1 good, 2 rework */
    char*     own;                     /* by family, this player's own and lasting: 1 good, 2 rework, 3 new since it was good */
    char*     just;                    /* by family: marked since the page was opened, so it stays in sight and can be taken back */
    cJSON*    ticks;                   /* sound-ticks.json */
    int       tab, sift, sift_n[4];    /* tab: 1 the catalog; sift: 0 all, 1 not good yet, 2 good, 3 rework */
    bool      hall;                    /* the catalog plays with some of a hall */
    word*     words;                   /* by family */
    list      of_whom[PLAYERS];
    uint32_t  mine, whose;             /* our seat; whose list the page shows */
    /* one page for all */
    bool      together, done, quiet;   /* quiet: the search field is filled by the program, not by a hand */
    uint32_t  pause, waits, pressed;
    double    told_at, asked, done_at, turned, settle_at;      /* turned: this machine turned the page last; settle_at: the host says once more how it lies */
    char*     todo;                    /* tests: what is left to do, and when the next */
    double    next_do;
    row*      rows;
    int       shown_rows, groups, group_n[GROUPS];
    char      group[GROUPS][48];
    int       pick, span, up, limit;   /* which group (-1 all), which stretch of time, scrolled by so many rows */
    int       asks;                    /* the family one writes about, -1 none */
    int       plays;                   /* the family that played last */
    double    looked, note_until;
    uint32_t  room;                    /* the game's own word (HD_EVENT) */
    char      note[200];
    struct { RECT r; int what, n; } area[AREAS];
    int       areas, hot;
} H = { .pick = -1, .span = 1, .sift = 1, .asks = -1, .plays = -1 };

static const double SPAN[] = { 10.0, 60.0, 600.0 };
static const char* const SPANS[] = { "last 10 seconds", "last minute", "last 10 minutes" };

#define LIST (&H.of_whom[H.whose])
static double now_s(void) { static LARGE_INTEGER f; LARGE_INTEGER t; if (!f.QuadPart) QueryPerformanceFrequency(&f); QueryPerformanceCounter(&t); return (double)t.QuadPart / (double)f.QuadPart; }
static void again(void) { if (H.w) InvalidateRect(H.w, NULL, FALSE); }

/* ------------------------------------------------------------------ what the sounds are */

static char* whole_file(const char* path)
{
    wchar_t w[1400];
    if (!MultiByteToWideChar(CP_UTF8, 0, path, -1, w, 1400)) return NULL;
    FILE* f = _wfopen(w, L"rb");
    if (!f) return NULL;
    fseek(f, 0, SEEK_END);
    long n = ftell(f);
    rewind(f);
    char* s = n >= 0 && n < (64 << 20) ? malloc((size_t)n + 1) : NULL;
    if (s) { n = (long)fread(s, 1, (size_t)n, f); s[n] = 0; }
    fclose(f);
    return s;
}
static void text_of(const cJSON* o, const char* key, char* out, size_t cap)
{
    const cJSON* v = cJSON_GetObjectItemCaseSensitive(o, key);
    snprintf(out, cap, "%s", cJSON_IsString(v) ? v->valuestring : "");
}
static cJSON* names(void)
{
    char path[1400], file[300] = "";
    snprintf(path, sizeof path, "%s/soundroom.json", H.project);
    char* s = whole_file(path);
    cJSON* j = s ? cJSON_Parse(s) : NULL;
    free(s);
    text_of(j, "sounds", file, sizeof file);
    cJSON_Delete(j);
    if (!file[0] || strstr(file, "..") || strchr(file, ':')) return NULL;      /* (a file of the project) */
    snprintf(path, sizeof path, "%s/%s", H.project, file);
    s = whole_file(path);
    j = s ? cJSON_Parse(s) : NULL;
    free(s);
    return j;
}
static void ticks_in(void);
static void learn(void)
{
    if (H.fam) return;
    H.fam = calloc(SOUNDS, sizeof *H.fam);
    H.said = calloc(SOUNDS, 1);
    H.own = calloc(SOUNDS, 1);
    H.just = calloc(SOUNDS, 1);
    H.words = calloc(SOUNDS, sizeof *H.words);
    H.rows = calloc(ROWS, sizeof *H.rows);
    if (!H.fam || !H.said || !H.own || !H.just || !H.words || !H.rows) { free(H.fam); H.fam = NULL; return; }
    cJSON* j = names();
    for (H.n = 0; H.n < SOUNDS; H.n++) {
        char key[64], v[600];
        snprintf(key, sizeof key, "sgpu.events.sounds.%d", H.n);
        if (!sg_game_project_value(H.game, key, v, sizeof v)) break;
        char* base = v;
        for (char* c = v; *c; c++) if (*c == '/' || *c == '\\') base = c + 1;
        base[strcspn(base, ".")] = 0;
        H.file[H.n] = _strdup(base);
        size_t len = strlen(base);
        while (len > 1 && base[len - 1] >= '0' && base[len - 1] <= '9') len--;
        base[len] = 0;
        int f = 0;
        while (f < H.fams && strcmp(H.fam[f].key, base)) f++;
        if (f == H.fams) {
            family* x = &H.fam[H.fams++];
            snprintf(x->key, sizeof x->key, "%s", base);
            const cJSON* o = j ? cJSON_GetObjectItemCaseSensitive(j, x->key) : NULL;
            text_of(o, "says", x->says, sizeof x->says);
            text_of(o, "group", x->group, sizeof x->group);
            if (!x->says[0]) snprintf(x->says, sizeof x->says, "%s", x->key);
            if (!x->group[0]) snprintf(x->group, sizeof x->group, "%s", "Other");
            text_of(o, "rev", x->rev, sizeof x->rev);
            x->off = cJSON_IsTrue(cJSON_GetObjectItemCaseSensitive(o, "off"));
            x->first = x->next = H.n;
        }
        H.of[H.n] = f;
    }
    cJSON_Delete(j);
    ticks_in();
}

/* ------------------------------------------------------------------ this player's own ticks */

static uint64_t mix(uint64_t h, const void* data, size_t n) { const uint8_t* b = data; for (size_t i = 0; i < n; i++) h = (h ^ b[i]) * 1099511628211ull; return h; }
/* what a family is like now: the size and the beginning of each of its files (a FLAC has the sum of its whole sound in there) and its "rev". A file that isn't there by itself (packed) counts for nothing */
static void print_of(int fam, char out[24])
{
    static uint8_t head[4096];
    uint64_t h = mix(14695981039346656037ull, H.fam[fam].rev, strlen(H.fam[fam].rev));
    for (int i = H.fam[fam].first; i < H.n; i++) {
        char key[64], v[600], path[1800];
        wchar_t w[1800];
        if (H.of[i] != fam) continue;
        snprintf(key, sizeof key, "sgpu.events.sounds.%d", i);
        if (!sg_game_project_value(H.game, key, v, sizeof v)) continue;
        snprintf(path, sizeof path, "%s/%s", H.project, v);
        FILE* f = MultiByteToWideChar(CP_UTF8, 0, path, -1, w, 1800) ? _wfopen(w, L"rb") : NULL;
        if (!f) continue;
        const size_t n = fread(head, 1, sizeof head, f);
        fseek(f, 0, SEEK_END);
        const long size = ftell(f);
        fclose(f);
        h = mix(mix(h, &size, sizeof size), head, n);
    }
    snprintf(out, 24, "%016llx", (unsigned long long)h);
}
static int family_of(const char* key) { for (int f = 0; f < H.fams; f++) if (!strcmp(H.fam[f].key, key)) return f; return -1; }
static bool ticks_out(void)
{
    char* s = H.ticks ? cJSON_Print(H.ticks) : NULL;
    const bool ok = s && fb_write(L"sound-ticks.json", s, strlen(s));
    free(s);
    return ok;
}
static void show_is(int sift)
{
    H.sift = sift;
    if (!H.ticks) return;
    cJSON_DeleteItemFromObjectCaseSensitive(H.ticks, "show");
    cJSON_AddNumberToObject(H.ticks, "show", sift);
}
/* v: 1 good, 2 rework, 0 nothing any more */
static void tick(int fam, int v)
{
    H.own[fam] = (char)v;
    H.just[fam] = 1;
    for (int i = 0; i < H.shown_rows; i++) if (H.rows[i].fam == fam) H.rows[i].good = v;
    cJSON* marks = H.ticks ? cJSON_GetObjectItemCaseSensitive(H.ticks, "marks") : NULL;
    if (!marks) return;
    cJSON_DeleteItemFromObjectCaseSensitive(marks, H.fam[fam].key);
    if (!v) return;
    char print[24], when[32];
    const time_t t = time(NULL);
    print_of(fam, print);
    strftime(when, sizeof when, "%Y-%m-%d %H:%M:%S", localtime(&t));
    cJSON* o = cJSON_AddObjectToObject(marks, H.fam[fam].key);
    cJSON_AddStringToObject(o, "v", v == 1 ? "good" : "rework"); cJSON_AddStringToObject(o, "print", print); cJSON_AddStringToObject(o, "time", when);
}
static void ticks_in(void)
{
    size_t n = 0;
    char* s = fb_read(L"sound-ticks.json", &n);
    const bool there_is = s && n;
    H.ticks = s ? cJSON_Parse(s) : NULL;
    free(s);
    if (there_is && !cJSON_IsObject(H.ticks)) {      /* (one can go on without it, but nothing is written over it) */
        printf("[warn] sounds: sound-ticks.json can't be read, nothing is written over it\n");
        cJSON_Delete(H.ticks);
        H.ticks = NULL;
        return;
    }
    if (!H.ticks) H.ticks = cJSON_CreateObject();
    cJSON* marks = cJSON_GetObjectItemCaseSensitive(H.ticks, "marks");
    if (!cJSON_IsObject(marks)) { cJSON_DeleteItemFromObjectCaseSensitive(H.ticks, "marks"); marks = cJSON_AddObjectToObject(H.ticks, "marks"); }
    const cJSON* show = cJSON_GetObjectItemCaseSensitive(H.ticks, "show");
    show_is(cJSON_IsNumber(show) && show->valuedouble >= 0 && show->valuedouble <= 3 ? (int)show->valuedouble : 1);
    int good = 0, anew = 0;
    if (there_is) {
        const cJSON* m;
        cJSON_ArrayForEach(m, marks) {
            char v[16], was[24], is[24];
            const int f = family_of(m->string);
            if (f < 0) continue;
            text_of(m, "v", v, sizeof v); text_of(m, "print", was, sizeof was);
            if (strcmp(v, "good")) { H.own[f] = 2; continue; }
            print_of(f, is);
            H.own[f] = was[0] && strcmp(was, is) ? 3 : 1;
            if (H.own[f] == 1) good++; else anew++;
        }
    } else if ((s = fb_read(L"sound-marks.json", &n)) != NULL) {
        /* the first time: what was said on this PC by its own player, the last word on each (id: when-seat-number; seat 0 is this PC's, a guest's word lies at the host) */
        cJSON* j = cJSON_Parse(s);
        const cJSON* m;
        free(s);
        cJSON_ArrayForEach(m, cJSON_GetObjectItemCaseSensitive(j, "marks")) {
            char id[64], fam[64], v[16];
            text_of(m, "id", id, sizeof id); text_of(m, "family", fam, sizeof fam); text_of(m, "verdict", v, sizeof v);
            const char* seat_at = strchr(id, '-');
            const int f = family_of(fam);
            if (f < 0 || !seat_at || atoi(seat_at + 1)) continue;
            tick(f, !strcmp(v, "good") ? 1 : !strcmp(v, "rework") ? 2 : 0);
        }
        cJSON_Delete(j);
        for (int f = 0; f < H.fams; f++) { good += H.own[f] == 1; H.just[f] = 0; }
        ticks_out();
    }
    printf("[info] sounds: %d of %d kinds are good, %d are new since\n", good, H.fams, anew);
}

/* ------------------------------------------------------------------ what was heard */

static int catalog_at(int fam) { int g = 0; while (strcmp(H.fam[g].group, H.fam[fam].group)) g++; return g; }      /* (a group stands where its first family does) */
static int by_group(const void* a, const void* b) { const row* x = a, *y = b; const int g = catalog_at(x->fam) - catalog_at(y->fam); return g ? g : x->fam - y->fam; }
static int by_time(const void* a, const void* b) { const row* x = a, *y = b; return x->at < y->at ? 1 : x->at > y->at ? -1 : x->fam - y->fam; }

static sg_sound_told* room_for(uint32_t slot) { list* l = &H.of_whom[slot]; if (!l->told) l->told = calloc(TOLD, sizeof *l->told); return l->told; }
/* what this machine has heard, as it is now */
static void hear_out(void)
{
    list* l = &H.of_whom[H.mine];
    if (!room_for(H.mine)) return;
    l->many = sg_game_sounds_told(H.game, BACK, l->told, TOLD, &l->now);
    l->pause = H.pause;
}

static void look(void)
{
    char find[80] = "";
    H.looked = now_s();
    if (!H.fam) return;
    if (!H.together) hear_out();
    if (H.find) { wchar_t w[60]; GetWindowTextW(H.find, w, 60); WideCharToMultiByte(CP_UTF8, 0, w, -1, find, sizeof find, NULL, NULL); }
    const list* own = LIST;
    static int at[SOUNDS];
    for (int i = 0; i < H.fams; i++) at[i] = -1;
    int n = 0;
    H.groups = 0;
    H.sift_n[0] = H.sift_n[1] = H.sift_n[2] = H.sift_n[3] = 0;
    if (H.tab) for (int f = 0; f < H.fams && n < ROWS; f++) if (!H.fam[f].off) H.rows[n++] = (row){ .fam = f, .last = -1, .good = H.own[f] };
    for (uint32_t k = 0; !H.tab && own->told && k < own->many; k++) {
        const sg_sound_told* t = &own->told[k];
        if (t->base.sound >= (uint32_t)H.n || own->now - t->base.to > SPAN[H.span]) continue;
        const int f = H.of[t->base.sound];
        if (at[f] < 0) {
            if (n == ROWS) continue;
            at[f] = n;
            H.rows[n++] = (row){ .fam = f, .last = (int)k, .at = t->base.to, .good = H.own[f] };
        }
        row* r = &H.rows[at[f]];
        r->times++;
        if (t->fate == SG_FATE_CUT || t->fate == SG_FATE_LOUDER) r->cut++;
        if (t->fate == SG_FATE_NO_ROOM || t->fate == SG_FATE_NO_FILE) r->nothing++;
        const double loud = t->base.volume * t->gain;
        if (loud > r->loudest) r->loudest = loud;
    }
    /* the groups count what the search leaves; the list has only the one that is picked */
    int m = 0;
    char picked[48];
    snprintf(picked, sizeof picked, "%s", H.pick >= 0 ? H.group[H.pick] : "");
    int pick = -1;
    for (int i = 0; i < n; i++) {
        const family* x = &H.fam[H.rows[i].fam];
        const char* texts[3] = { x->says, x->key, x->group };
        if (find[0] && !fd_fits(find, texts, 3)) continue;
        const int good = H.rows[i].good == 1 ? 2 : 1;
        const bool bad = H.rows[i].good == 2;
        H.sift_n[0]++; H.sift_n[good]++; H.sift_n[3] += bad;
        if (H.sift && H.sift != good && !(H.sift == 3 && bad) && !H.just[H.rows[i].fam]) continue;
        int g = 0;
        while (g < H.groups && strcmp(H.group[g], x->group)) g++;
        if (g == H.groups) { if (g == GROUPS) g = GROUPS - 1; else { snprintf(H.group[g], sizeof H.group[g], "%s", x->group); H.group_n[g] = 0; H.groups++; } }
        H.group_n[g]++;
        if (picked[0] && !strcmp(picked, x->group)) pick = g;
        if (picked[0] && strcmp(picked, x->group)) continue;
        H.rows[m++] = H.rows[i];
    }
    if (picked[0] && pick < 0) { H.pick = -1; look(); return; }      /* (nothing of that kind any more) */
    H.pick = pick;
    H.shown_rows = m;
    qsort(H.rows, (size_t)m, sizeof *H.rows, H.tab ? by_group : by_time);
    again();
}

static void tell(int what, const cJSON* o, int except);
static void sound_it(int fam, uint32_t sound, float volume, float pitch, float pan, float hall) { H.plays = fam; sg_game_sound_preview(H.game, sound, volume, pitch, pan, hall); again(); }
static void play(int fam, bool as_it_was)
{
    const sg_sound_told* t = NULL;
    if (H.tab) {
        /* the catalog: each click the next of its variants, only for whoever clicks. What goes on for minutes stops at the second click */
        family* x = &H.fam[fam];
        if (H.plays == fam && (!strcmp(x->group, "Music") || !strcmp(x->group, "Background air"))) { sg_game_sound_preview(H.game, UINT32_MAX, 0, 0, 0, 0); H.plays = -1; again(); return; }
        const int one = x->next;
        do x->next = x->next + 1 < H.n ? x->next + 1 : 0; while (H.of[x->next] != fam);
        sound_it(fam, (uint32_t)one, 1.0f, 1.0f, 0.0f, H.hall ? 0.35f : 0.0f);
        return;
    }
    for (int i = 0; i < H.shown_rows; i++) if (H.rows[i].fam == fam) t = &LIST->told[H.rows[i].last];
    if (!t) return;
    /* by itself: as loud as its file, in the middle, without the hall. As it was: what the way left of it, from its side, and the hall with it */
    const float volume = as_it_was ? t->base.volume * t->gain : 1.0f, pitch = as_it_was ? t->base.pitch : 1.0f, pan = as_it_was ? t->pan : 0.0f, hall = as_it_was && !(t->base.flags & 2u) ? 0.35f : 0.0f;
    sound_it(fam, t->base.sound, volume, pitch, pan, hall);
    if (!H.together) return;
    cJSON* o = cJSON_CreateObject();
    cJSON_AddNumberToObject(o, "sound", t->base.sound); cJSON_AddNumberToObject(o, "volume", volume); cJSON_AddNumberToObject(o, "pitch", pitch); cJSON_AddNumberToObject(o, "pan", pan); cJSON_AddNumberToObject(o, "hall", hall);
    tell(M_PLAY, o, -1);
    cJSON_Delete(o);
}

/* ------------------------------------------------------------------ what is said about one */

static int role(uint32_t* slot) { sg_net_info i = { .size = sizeof i }; if (sg_net_get_info(H.game, &i) != SG_OK) return 0; if (slot) *slot = i.local_slot; return i.role; }
static bool company(void) { sg_net_info i = { .size = sizeof i }; return sg_net_get_info(H.game, &i) == SG_OK && i.role && i.player_count > 1; }
static void name_of(uint32_t slot, char* out, size_t cap) { sg_net_player_info p = { .size = sizeof p }; snprintf(out, cap, "%s", sg_net_player_info_get(H.game, slot, &p) == SG_OK && p.name[0] ? p.name : "you"); }
static bool there(uint32_t slot) { sg_net_player_info p = { .size = sizeof p }; return sg_net_player_info_get(H.game, slot, &p) == SG_OK && p.connected; }
/* bytes to the others: the host to all but one, a guest to the host */
static bool post(int what, uint32_t whose, const void* data, size_t n, int except)
{
    uint8_t* m = malloc(4 + n);
    if (!m) return false;
    m[0] = HD_MESSAGE; m[1] = (uint8_t)what; m[2] = (uint8_t)whose; m[3] = 0;
    memcpy(m + 4, data, n);
    uint32_t slot = 0;
    const int me = role(&slot);
    bool ok = true;
    if (me == 2) ok = ow_send(H.game, 0, m, (uint32_t)(4 + n)) == SG_OK;
    else if (me == 1) for (uint32_t k = 0; k < PLAYERS; k++) if (k != slot && (int)k != except && there(k)) ok &= ow_send(H.game, (int32_t)k, m, (uint32_t)(4 + n)) == SG_OK;
    free(m);
    return ok;
}
static void tell(int what, const cJSON* o, int except) { char* s = cJSON_PrintUnformatted(o); if (s) post(what, H.mine, s, strlen(s) + 1, except); free(s); }
/* what this machine heard, to the others */
static void send_list(void)
{
    const list* l = &H.of_whom[H.mine];
    if (!l->told) return;
    uint8_t* m = malloc(8 + l->many * sizeof(sent));
    if (!m) return;
    memcpy(m, &H.pause, 4); memcpy(m + 4, &l->many, 4);
    for (uint32_t k = 0; k < l->many; k++) {
        const sg_sound_told* t = &l->told[k];
        const double ago = (l->now - t->base.to) * 100.0;
        const sent x = { .sound = (uint16_t)t->base.sound, .fate = (uint8_t)t->fate, .hall = (uint8_t)t->hall, .flags = (uint8_t)t->base.flags, .pan = (int8_t)(t->pan * 127.0f), .ago = (uint16_t)(ago < 0 ? 0 : ago > 65535 ? 65535 : ago),
            .volume = (uint16_t)fminf(t->base.volume * 1000.0f, 65535.0f), .gain = (uint16_t)fminf(t->gain * 10000.0f, 65535.0f), .metres = (uint16_t)fminf(t->metres * 10.0f, 65535.0f), .pitch = (uint16_t)fminf(t->base.pitch * 1000.0f, 65535.0f) };
        memcpy(m + 8 + k * sizeof x, &x, sizeof x);
    }
    post(M_LIST, H.mine, m, 8 + l->many * sizeof(sent), -1);
    free(m);
}
/* which seat is ours: asked anew each time, for it is only known once one is in somebody's game. (Until 30 December 2026 it was asked when the page opened for all, and 0 before that: the host's list, which comes
   first, looked to a guest like its own and was thrown away. A guest saw an empty page) */
static void seat(void)
{
    uint32_t slot = 0;
    role(&slot);
    if (slot >= PLAYERS) slot = 0;
    if (slot == H.mine) return;
    if (H.whose == H.mine) H.whose = slot;
    H.mine = slot;
}
static void take_list(uint32_t slot, const uint8_t* m, uint32_t len)
{
    uint32_t pause, many;
    seat();
    if (slot >= PLAYERS || slot == H.mine || len < 8 || !room_for(slot)) return;
    memcpy(&pause, m, 4); memcpy(&many, m + 4, 4);
    if (many > TOLD || len < 8 + many * sizeof(sent)) return;
    list* l = &H.of_whom[slot];
    l->pause = pause; l->many = many; l->now = BACK;
    for (uint32_t k = 0; k < many; k++) {
        sent x;
        memcpy(&x, m + 8 + k * sizeof x, sizeof x);
        l->told[k] = (sg_sound_told){ .base = { .sound = x.sound, .flags = x.flags, .from = BACK - x.ago / 100.0, .to = BACK - x.ago / 100.0, .volume = x.volume / 1000.0f, .pitch = x.pitch / 1000.0f },
                                      .fate = x.fate, .hall = x.hall, .metres = x.metres / 10.0f, .gain = x.gain / 10000.0f, .pan = x.pan / 127.0f };
    }
    char who[64];
    name_of(slot, who, sizeof who);
    printf("[info] sounds: %u of %s's have come\n", many, who);
    fflush(stdout);
    if (H.open && H.whose == slot) look(); else again();
}
/* somebody turned the page: for all */
static void send_page(void)
{
    if (!H.together || H.tab) return;      /* (the catalog is everybody's own) */
    H.turned = now_s();
    H.settle_at = role(NULL) == 1 ? H.turned + 0.7 : 0;
    char find[200] = "";
    if (H.find) { wchar_t w[60]; GetWindowTextW(H.find, w, 60); WideCharToMultiByte(CP_UTF8, 0, w, -1, find, sizeof find, NULL, NULL); }
    cJSON* o = cJSON_CreateObject();
    cJSON_AddNumberToObject(o, "whose", H.whose); cJSON_AddNumberToObject(o, "span", H.span); cJSON_AddNumberToObject(o, "up", H.up);
    cJSON_AddStringToObject(o, "group", H.pick >= 0 ? H.group[H.pick] : ""); cJSON_AddStringToObject(o, "find", find);
    tell(M_PAGE, o, -1);
    cJSON_Delete(o);
}
static int whole(const cJSON* o, const char* key, int least, int most) { const cJSON* v = cJSON_GetObjectItemCaseSensitive(o, key); const double x = cJSON_IsNumber(v) ? v->valuedouble : least; return x < least ? least : x > most ? most : (int)x; }
static float number(const cJSON* o, const char* key, float least, float most) { const cJSON* v = cJSON_GetObjectItemCaseSensitive(o, key); const double x = cJSON_IsNumber(v) ? v->valuedouble : 0.0; return x >= least && x <= most ? (float)x : least; }
static void turn_to(const cJSON* o)
{
    if (H.tab) return;
    char group[48], find[200];
    text_of(o, "group", group, sizeof group); text_of(o, "find", find, sizeof find);
    H.whose = (uint32_t)whole(o, "whose", 0, PLAYERS - 1);
    H.span = whole(o, "span", 0, 2);
    H.pick = -1;
    if (H.find) {
        wchar_t w[60] = L"", now[60];
        MultiByteToWideChar(CP_UTF8, 0, find, -1, w, 60);
        w[59] = 0;
        GetWindowTextW(H.find, now, 60);
        H.quiet = true;
        if (wcscmp(w, now)) { SetWindowTextW(H.find, w); SendMessageW(H.find, EM_SETSEL, 1000, 1000); }
        H.quiet = false;
    }
    look();
    if (group[0]) for (int g = 0; g < H.groups; g++) if (!strcmp(H.group[g], group)) { H.pick = g; look(); break; }
    H.up = whole(o, "up", 0, ROWS);
    again();
    printf("[info] sounds: the page was turned: list of %u, %s, %s%s%s, from row %d: %d kinds\n", H.whose, SPANS[H.span], group[0] ? group : "everything", find[0] ? ", with " : "", find, H.up, H.shown_rows);
}
/* a word that was written down: at every machine */
static void word_is(const cJSON* o)
{
    char fam[64], v[16];
    text_of(o, "family", fam, sizeof fam); text_of(o, "verdict", v, sizeof v);
    if (!H.fam) return;
    for (int f = 0; f < H.fams; f++) {
        if (strcmp(H.fam[f].key, fam)) continue;
        H.said[f] = !strcmp(v, "good") ? 1 : !strcmp(v, "open") ? 0 : 2;
        text_of(o, "player", H.words[f].who, sizeof H.words[f].who); H.words[f].text[0] = 0; text_of(o, "text", H.words[f].text, sizeof H.words[f].text);
        if (!H.said[f]) H.words[f].who[0] = 0;      /* (taken back) */
        printf("[info] sounds: %s says %s is %s%s%s\n", H.words[f].who, fam, v, H.words[f].text[0] ? ": " : "", H.words[f].text);
    }
    again();
}
static void log_page(const char* what) { SYSTEMTIME w; GetLocalTime(&w); printf("[info] %s: %02d:%02d:%02d: %s\n", "sounds", w.wHour, w.wMinute, w.wSecond, what); fflush(stdout); }      /* (what a freeze is held against) */
static void say(const char* s) { snprintf(H.note, sizeof H.note, "%s", s); H.note_until = now_s() + 5.0; again(); }

/* into the file, on this PC: who said it and when stand in there too */
static bool keep(cJSON* mark, uint32_t from)
{
    char who[80] = "", when[32], id[64];
    sg_net_player_info p = { .size = sizeof p };
    if (sg_net_player_info_get(H.game, from, &p) == SG_OK) snprintf(who, sizeof who, "%s", p.name);
    time_t t = time(NULL);
    strftime(when, sizeof when, "%Y-%m-%d %H:%M:%S", localtime(&t));
    static unsigned nth;
    snprintf(id, sizeof id, "%lld-%u-%u", (long long)t, (unsigned)from, nth++);
    size_t n = 0;
    char* s = fb_read(L"sound-marks.json", &n);
    cJSON* j = s ? cJSON_Parse(s) : NULL;
    if (s && n && !j) { free(s); printf("[warn] sounds: sound-marks.json can't be read, nothing is written over it\n"); return false; }
    free(s);
    if (!j) j = cJSON_CreateObject();
    cJSON* list = cJSON_GetObjectItemCaseSensitive(j, "marks");
    if (!cJSON_IsArray(list)) { cJSON_DeleteItemFromObjectCaseSensitive(j, "marks"); list = cJSON_AddArrayToObject(j, "marks"); }
    cJSON* o = cJSON_Duplicate(mark, 1);
    cJSON_DeleteItemFromObjectCaseSensitive(o, "id"); cJSON_DeleteItemFromObjectCaseSensitive(o, "player"); cJSON_DeleteItemFromObjectCaseSensitive(o, "time");
    cJSON_AddStringToObject(o, "id", id);
    cJSON_AddStringToObject(o, "player", who[0] ? who : "alone");
    cJSON_AddStringToObject(o, "time", when);
    cJSON_AddItemToArray(list, o);
    cJSON* said = cJSON_Duplicate(o, 1);
    char* out = cJSON_Print(j);
    bool ok = out && fb_write(L"sound-marks.json", out, strlen(out));
    free(out);
    cJSON_Delete(j);
    if (ok) { word_is(said); if (role(NULL) == 1) tell(M_WORD, said, -1); }
    cJSON_Delete(said);
    return ok;
}

/* v: 1 good, 2 rework, 0 what was said is taken back */
static void mark(int fam, int v, const char* text)
{
    const row* r = NULL;
    for (int i = 0; i < H.shown_rows; i++) if (H.rows[i].fam == fam) r = &H.rows[i];
    if (!r) return;
    const sg_sound_told none = { .base = { .sound = (uint32_t)H.fam[fam].first } }, *t = r->last < 0 ? &none : &LIST->told[r->last];
    const char* verdict = v == 1 ? "good" : v == 2 ? "rework" : "open";
    const family* x = &H.fam[fam];
    char name[160] = "";
    sg_game_project_value(H.game, "info.name", name, sizeof name);
    cJSON* o = cJSON_CreateObject();
    cJSON_AddStringToObject(o, "family", x->key); cJSON_AddStringToObject(o, "says", x->says); cJSON_AddStringToObject(o, "group", x->group);
    cJSON_AddStringToObject(o, "file", H.file[t->base.sound] ? H.file[t->base.sound] : ""); cJSON_AddNumberToObject(o, "number", t->base.sound);
    cJSON_AddStringToObject(o, "verdict", verdict); cJSON_AddStringToObject(o, "text", text); cJSON_AddStringToObject(o, "game", name);
    cJSON_AddNumberToObject(o, "times", r->times); cJSON_AddNumberToObject(o, "metres", floor(t->metres * 10.0 + 0.5) / 10.0); cJSON_AddNumberToObject(o, "loud", (int)(t->base.volume * t->gain * 100.0f + 0.5f));
    if (H.room) cJSON_AddNumberToObject(o, "room", H.room);
    if (H.tab) cJSON_AddTrueToObject(o, "catalog");
    else if (H.together) { char ears[64]; name_of(H.whose, ears, sizeof ears); cJSON_AddStringToObject(o, "heard_by", ears); }
    cJSON_AddNumberToObject(o, "cut", r->cut); cJSON_AddNumberToObject(o, "nothing", r->nothing);
    uint32_t slot = 0;
    const int me = role(&slot);
    bool ok = true;
    if (me == 2) {
        char* s = cJSON_PrintUnformatted(o);
        size_t n = s ? strlen(s) + 1 : 0;
        uint8_t* m = s ? malloc(4 + n) : NULL;
        if (m) { m[0] = HD_MESSAGE; m[1] = 1; m[2] = m[3] = 0; memcpy(m + 4, s, n); ok = ow_send(H.game, 0, m, (uint32_t)(4 + n)) == SG_OK; } else ok = false;
        free(m);
        free(s);
    } else ok = keep(o, me ? slot : 0);
    cJSON_Delete(o);
    tick(fam, v);
    const bool kept = ticks_out();
    if (ok && (!H.tab || v == 2)) {      /* (whoever goes through the catalog ticks a hundred: that is no talk) */
        char talk[1800], room[32] = "";
        if (H.tab) snprintf(room, sizeof room, ", catalog"); else if (H.room) snprintf(room, sizeof room, ", room %u", H.room);
        snprintf(talk, sizeof talk, "[sound %u, %s%s] %s%s%s", t->base.sound, x->says, room, v ? verdict : "is open again", text[0] ? ": " : "", text);
        bd_say(H.game, talk);
    }
    if (ok && me == 2) H.said[fam] = (char)v;      /* (the host's word comes right behind) */
    /* (the numbers on the filter; the rows stay where they are until one looks anew, so that a slip can be taken back) */
    H.sift_n[1] = H.sift_n[2] = 0;
    look();
    say(!ok || !kept ? "That couldn't be written down. Please try once more." : v == 1 ? "Noted as good, and it stays so. Press it again to take it back." : v == 2 ? "Noted: it will be reworked." : "Taken back.");
}

static void opens(void);
static void shuts(void);
void hd_event(const sg_event* e)
{
    if (e->type == HD_EVENT) { H.room = e->a < 100000u ? e->a : 0; return; }
    if (e->type != HD_EVENT + 1 || !H.sounds) return;
    if (!e->a) { if (H.together) shuts(); return; }
    H.told_at = now_s();
    H.asked = 0;
    H.waits = e->c;
    const bool done = e->b != 0;
    if (done != H.done) { H.done = done; H.done_at = H.told_at; again(); }
    static uint32_t waited;
    if (waited != e->c) { waited = e->c; again(); }
    if (H.together && H.pause == e->a) return;
    /* for all, from now on: what each heard until this moment, the list of whoever opened it first */
    if (H.open) shuts();
    learn();
    if (!H.fam) return;
    H.together = true;
    H.pause = e->a;
    seat();
    H.whose = e->y >= 0 && e->y < PLAYERS && there((uint32_t)e->y) ? (uint32_t)e->y : H.mine;
    H.settle_at = 0; H.turned = 0;
    hear_out();
    send_list();
    opens();
    printf("[info] sounds: the page is open for all (pause %u, the list of %u first, %u of our own)\n", H.pause, H.whose, H.of_whom[H.mine].many);
    fflush(stdout);
}

void hd_message(uint32_t from, const uint8_t* m, uint32_t len)
{
    const int me = role(NULL);
    if (!me || len < 6 || from >= PLAYERS || (me == 2 && (from || m[1] == M_MARK))) return;
    const uint32_t whose = me == 1 ? from : m[2];      /* (a guest speaks only for itself) */
    if (m[1] == M_LIST) {
        if (len > 12 + TOLD * sizeof(sent)) return;
        if (me == 1) post(M_LIST, whose, m + 4, len - 4, (int)from);
        take_list(whose, m + 4, len - 4);
        return;
    }
    if (len > 8192 || m[len - 1]) return;
    cJSON* o = cJSON_Parse((const char*)m + 4);
    if (cJSON_IsObject(o)) {
        char v[16];
        text_of(o, "verdict", v, sizeof v);
        const bool good = !strcmp(v, "good") || !strcmp(v, "rework") || !strcmp(v, "open");
        if (m[1] == M_MARK && me == 1 && good) keep(o, from);
        else if (m[1] == M_WORD && me == 2 && good) word_is(o);
        else if ((m[1] == M_PAGE || m[1] == M_PLAY) && H.together && H.open) {
            if (me == 1) post(m[1], whose, m + 4, len - 4, (int)from);
            /* (two turned it at the same moment: what the host has a moment later counts for all) */
            if (m[1] == M_PAGE) { if (me == 1 || now_s() - H.turned > 0.5) turn_to(o); if (me == 1) H.settle_at = now_s() + 0.7; }
            else {
                const uint32_t sound = (uint32_t)whole(o, "sound", 0, SOUNDS - 1);
                if (sound < (uint32_t)H.n) { char who[64]; name_of(whose, who, sizeof who); printf("[info] sounds: %s plays %s\n", who, H.fam[H.of[sound]].key); sound_it(H.of[sound], sound, number(o, "volume", 0.0f, 4.0f), number(o, "pitch", 0.1f, 10.0f), number(o, "pan", -1.0f, 1.0f), number(o, "hall", 0.0f, 1.0f)); }
            }
        }
    }
    cJSON_Delete(o);
}

/* ------------------------------------------------------------------ the page */

#define INK RGB(232, 228, 210)
#define SOFT RGB(206, 206, 196)
#define DIM RGB(150, 156, 158)
#define GOLD RGB(232, 184, 92)
#define GOOD RGB(120, 206, 140)
#define TURN RGB(240, 150, 84)
#define GROUND RGB(8, 17, 26)
#define CARD RGB(18, 33, 46)
#define CARDHOT RGB(30, 50, 66)
#define FIELD RGB(16, 28, 40)
#define EDGE RGB(150, 112, 58)

static int U(double v) { return (int)(v * H.px / 1080.0 + 0.5); }
static RECT box(int x, int y, int w, int h) { RECT r = { x, y, x + w, y + h }; return r; }
static void fill(HDC dc, RECT r, COLORREF c) { SetDCBrushColor(dc, c); FillRect(dc, &r, GetStockObject(DC_BRUSH)); }
static void frame_of(HDC dc, RECT r, COLORREF c) { SetDCBrushColor(dc, c); FrameRect(dc, &r, GetStockObject(DC_BRUSH)); }
static void put(HDC dc, int font, COLORREF c, RECT r, const char* s, UINT how)
{
    wchar_t t[600];
    if (!MultiByteToWideChar(CP_UTF8, 0, s, -1, t, 600)) return;
    SelectObject(dc, H.font[font]);
    SetTextColor(dc, c);
    DrawTextW(dc, t, -1, &r, how | DT_SINGLELINE | DT_NOPREFIX | DT_VCENTER | DT_END_ELLIPSIS);
}
static void spot(RECT r, int what, int n) { if (H.areas < AREAS) { H.area[H.areas].r = r; H.area[H.areas].what = what; H.area[H.areas++].n = n; } }
static bool hot(int what, int n) { return H.hot == what * 10000 + n; }
/* a box with its corners cut, as the board's */
static void cut(HDC dc, RECT r, COLORREF in, COLORREF edge)
{
    const int c = U(8);
    POINT p[8] = { { r.left + c, r.top }, { r.right - 1 - c, r.top }, { r.right - 1, r.top + c }, { r.right - 1, r.bottom - 1 - c }, { r.right - 1 - c, r.bottom - 1 }, { r.left + c, r.bottom - 1 }, { r.left, r.bottom - 1 - c }, { r.left, r.top + c } };
    HPEN pen = CreatePen(PS_SOLID, 1, edge);
    HGDIOBJ was = SelectObject(dc, pen), had = SelectObject(dc, GetStockObject(DC_BRUSH));
    SetDCBrushColor(dc, in);
    Polygon(dc, p, 8);
    SelectObject(dc, was); SelectObject(dc, had);
    DeleteObject(pen);
}
static int wide_of(HDC dc, int font, const char* s)
{
    wchar_t t[600];
    RECT q = { 0, 0, 0, 0 };
    if (!MultiByteToWideChar(CP_UTF8, 0, s, -1, t, 600)) return 0;
    SelectObject(dc, H.font[font]);
    DrawTextW(dc, t, -1, &q, DT_CALCRECT | DT_SINGLELINE | DT_NOPREFIX);
    return q.right;
}
#define DARK RGB(16, 22, 30)
#define TAGS RGB(9, 19, 28)
/* full: filled with this colour, its letters dark (what one has said already, the main thing to do); 0: not */
static void button(HDC dc, RECT r, const char* s, COLORREF full, int what, int n)
{
    cut(dc, r, full ? full : hot(what, n) ? CARDHOT : FIELD, hot(what, n) || full ? EDGE : RGB(44, 58, 70));
    put(dc, full ? BOLD : TEXT, full ? DARK : hot(what, n) ? INK : SOFT, r, s, DT_CENTER);
    spot(r, what, n);
}
/* a plain line at the left: ground only where it is chosen or pointed at */
static void choice(HDC dc, int y, const char* s, int many, bool on, int what, int n)
{
    const RECT r = box(U(60), U(y), U(278), U(36));
    if (on || hot(what, n)) cut(dc, r, on ? CARD : FIELD, on ? EDGE : FIELD);
    put(dc, wide_of(dc, TEXT, s) > U(196) ? SMALL_ : TEXT, on ? GOLD : SOFT, box(U(72), U(y), U(196), U(36)), s, DT_LEFT);      /* (a long name smaller, never cut off) */
    if (many >= 0) { char t[16]; snprintf(t, sizeof t, "%d", many); put(dc, SMALL_, DIM, box(U(268), U(y), U(58), U(36)), t, DT_RIGHT); }
    spot(r, what, n);
}
/* a small word with a ground of its own; how wide it was */
static int tag(HDC dc, int x, int y, const char* s)
{
    const int w = wide_of(dc, SMALL_, s) + U(16);
    fill(dc, box(x, y, w, U(24)), TAGS);
    put(dc, SMALL_, TURN, box(x, y, w, U(24)), s, DT_CENTER);
    return w + U(8);
}
static void often(char* s, size_t cap, const char* what, int n) { snprintf(s, cap, "%s %d time%s", what, n, n == 1 ? "" : "s"); }

enum { TOP = 176, HIGH = 76, LEFT = 350, FOOT = 92 };
static int fits(void) { return (1040 - TOP - FOOT) / HIGH; }

/* who hasn't closed it yet */
static void waits_for(char* out, size_t cap)
{
    size_t n = 0;
    out[0] = 0;
    for (uint32_t k = 0; k < PLAYERS; k++) {
        char who[64];
        if (k == H.mine || !(H.waits >> k & 1u)) continue;
        name_of(k, who, sizeof who);
        n += (size_t)snprintf(out + n, cap - n, "%s%s", n ? ", " : "", who);
        if (n >= cap) return;
    }
    if (!n) snprintf(out, cap, "the others");
}
static bool host_may_end(void) { return H.together && H.done && role(NULL) == 1 && now_s() - H.done_at > 5.0; }

static void paint_page(HDC dc)
{
    char s[400];
    SetBkMode(dc, TRANSPARENT);
    H.areas = 0;
    fill(dc, box(0, 0, U(1920) + 2, U(1080) + 2), GROUND);
    frame_of(dc, box(U(20), U(20), U(1880), U(1040)), EDGE);
    put(dc, BIG, GOLD, box(U(60), U(44), U(170), U(52)), "Sounds", DT_LEFT);
    static const char* const TABS[] = { "Just heard", "Catalog" }, *const SIFTS[] = { "All", "Not good yet", "Good", "Rework" };
    static const int ORDER[] = { 0, 1, 3, 2 };
    for (int i = 0; i < 2; i++) button(dc, box(U(230 + i * 166), U(50), U(156), U(44)), TABS[i], H.tab == i ? GOLD : 0, A_TAB, i);
    for (int k = 0, sx = U(620); k < 4; k++) {
        const int i = ORDER[k];
        snprintf(s, sizeof s, "%s (%d)", SIFTS[i], H.sift_n[i]);
        const int wide = wide_of(dc, BOLD, s) + U(36);
        button(dc, box(sx, U(50), wide, U(44)), s, H.sift == i ? i == 2 ? GOOD : i == 3 ? TURN : GOLD : 0, A_SIFT, i);
        sx += wide + U(10);
    }
    if (H.together && H.done) { waits_for(s + snprintf(s, sizeof s, "You are done. Waiting for "), 300); put(dc, TEXT, GOLD, box(U(60), U(94), U(1100), U(32)), s, DT_LEFT); }
    else put(dc, SMALL_, DIM, box(U(60), U(96), U(1100), U(30)), H.tab ? "Every sound of the game. Click one to hear it, again for its next variant. Only you hear it." : H.together ? "The game waits, and all see this page. What you click everybody hears." : H.live ? "The game goes on, and the list with it. Click a sound to hear it by itself." : "The game waits. Click a sound to hear it by itself.", DT_LEFT);
    button(dc, box(U(1690), U(50), U(170), U(44)), !H.together ? "Back (F10)" : H.done ? "Not yet (F10)" : "Done (F10)", 0, A_CLOSE, 0);
    if (host_may_end()) button(dc, box(U(1490), U(50), U(184), U(44)), "Close for all", TURN, A_OVER, 0);
    else if (!H.together && H.w && sr_there()) button(dc, box(U(1490), U(50), U(184), U(44)), "Sound room", 0, A_ROOM, 0);
    else if (!H.together && sr_lacks()) put(dc, SMALL_, DIM, box(U(1170), U(98), U(690), U(26)), sr_lacks(), DT_RIGHT);

    /* on the left: how far back, and what kind */
    int y = TOP - 34;
    if (!H.tab) {
        put(dc, SMALL_, GOLD, box(U(72), U(y), U(200), U(28)), "WHEN", DT_LEFT);
        y += 34;
        for (int i = 0; i < 3; i++, y += 38) choice(dc, y, SPANS[i], -1, H.span == i, A_TIME, i);
        y += 22;
    }
    put(dc, SMALL_, GOLD, box(U(72), U(y), U(200), U(28)), "WHAT", DT_LEFT);
    y += 34;
    int all = 0;
    for (int g = 0; g < H.groups; g++) all += H.group_n[g];
    choice(dc, y, "Everything", all, H.pick < 0, A_ALL, 0);
    y += 38;
    for (int g = 0; g < H.groups && y < 1010; g++, y += 38) choice(dc, y, H.group[g], H.group_n[g], H.pick == g, A_GROUP, g);

    /* the list */
    const int most = fits(), x = LEFT, w = 1860 - LEFT;
    H.limit = H.shown_rows > most ? H.shown_rows - most : 0;
    if (H.up > H.limit) H.up = H.limit;
    if (!H.shown_rows) put(dc, TEXT, DIM, box(U(x), U(TOP + 40), U(w), U(40)), H.sift && H.sift_n[0] ? H.sift == 1 ? "All of it is good." : H.sift == 3 ? "Nothing here is marked for rework." : "Nothing here is marked as good yet." : H.tab ? "No sound fits. Try other words, or another kind." : H.together && LIST->pause != H.pause ? "This list is still on its way." : LIST->many ? "Nothing here fits. Try other words, or another kind." : "Nothing in this time. Try a longer one.", DT_CENTER);
    for (int i = 0; i < most && H.up + i < H.shown_rows; i++) {
        const row* r = &H.rows[H.up + i];
        const family* f = &H.fam[r->fam];
        const sg_sound_told* t = r->last < 0 ? NULL : &LIST->told[r->last];
        const int top = TOP + i * HIGH, end = x + w - 14, by = top + 14;
        const RECT c = box(U(x), U(top), U(w), U(HIGH - 10));
        const COLORREF stripe = H.plays == r->fam ? GOLD : r->good == 1 ? GOOD : r->good ? TURN : 0;
        cut(dc, c, hot(A_PLAY, r->fam) ? CARDHOT : CARD, hot(A_PLAY, r->fam) ? EDGE : RGB(30, 44, 56));
        if (stripe) fill(dc, box(c.left, c.top + U(8), U(5), c.bottom - c.top - 2 * U(8)), stripe);
        spot(c, A_PLAY, r->fam);
        put(dc, BOLD, INK, box(U(x + 20), U(top + 4), U(w - 480), U(32)), f->says, DT_LEFT);
        const double ago = LIST->now - r->at;
        int n = r->times > 1 ? snprintf(s, sizeof s, "%d times, ", r->times) : 0;
        if (!t) {
            int many = 0;
            for (int k = f->first; k < H.n; k++) many += H.of[k] == r->fam;
            n = many > 1 ? snprintf(s, sizeof s, "%s, %d variants", f->group, many) : snprintf(s, sizeof s, "%s", f->group);
        } else n += ago < 1.5 ? snprintf(s + n, sizeof s - (size_t)n, "just now") : ago < 90 ? snprintf(s + n, sizeof s - (size_t)n, "%.0f s ago", ago) : snprintf(s + n, sizeof s - (size_t)n, "%.0f min ago", ago / 60.0);
        if (t && t->base.flags & 1u) snprintf(s + n, sizeof s - (size_t)n, ", goes on and on");
        else if (t && t->metres > 0) snprintf(s + n, sizeof s - (size_t)n, ", %.0f m away", t->metres);
        put(dc, SMALL_, DIM, box(U(x + 20), U(top + 35), U(w - 480), U(26)), s, DT_LEFT);
        int tx = U(x + 20) + wide_of(dc, SMALL_, s) + U(14);
        if (r->good == 3) tx += tag(dc, tx, U(top + 36), "new since you marked it");
        if (r->cut) { often(s, sizeof s, "cut off", r->cut); tx += tag(dc, tx, U(top + 36), s); }
        if (r->nothing) { often(s, sizeof s, "not played", r->nothing); tx += tag(dc, tx, U(top + 36), s); }
        const word* said = &H.words[r->fam];
        if (said->who[0]) {
            snprintf(s, sizeof s, "%s: %s%s%s", said->who, H.said[r->fam] == 1 ? "good" : "rework", said->text[0] ? ", " : "", said->text);
            put(dc, SMALL_, H.said[r->fam] == 1 ? GOOD : TURN, box(tx, U(top + 35), U(end - 494) - tx, U(26)), s, DT_LEFT);
        }
        /* how loud, beside the buttons: one sees at once which one is loud */
        const double loud = r->loudest > 1.0 ? 1.0 : r->loudest;
        if (t) fill(dc, box(U(end - 472), U(top + 30), U(90), U(6)), FIELD);
        if (t) fill(dc, box(U(end - 472), U(top + 30), (int)(U(90) * loud), U(6)), SOFT);
        button(dc, box(U(end - 110), U(by), U(110), U(38)), "Rework", r->good == 2 || H.asks == r->fam ? TURN : 0, A_REWORK, r->fam);
        button(dc, box(U(end - 204), U(by), U(84), U(38)), r->good == 1 ? "\xE2\x9C\x93 Good" : "Good", r->good == 1 ? GOOD : 0, A_GOOD, r->fam);
        if (t) button(dc, box(U(end - 366), U(by), U(152), U(38)), "As you heard it", 0, A_AS, r->fam);
    }
    if (H.limit) {
        const int rail = most * HIGH - 10, knob = rail * most / H.shown_rows;
        fill(dc, box(U(1868), U(TOP), U(6), U(rail)), FIELD);
        fill(dc, box(U(1868), U(TOP + (rail - knob) * H.up / H.limit), U(6), U(knob)), EDGE);
    }

    /* at the bottom: what one writes about one of them, or the last word */
    const int fy = 1040 - FOOT + 14;
    if (H.asks >= 0) {
        snprintf(s, sizeof s, "What should change about \"%s\"?", H.fam[H.asks].says);
        put(dc, SMALL_, GOLD, box(U(x), U(fy - 6), U(w - 300), U(26)), s, DT_LEFT);
        fill(dc, box(U(x), U(fy + 22), U(w - 300), U(42)), FIELD);
        frame_of(dc, box(U(x), U(fy + 22), U(w - 300), U(42)), EDGE);
        button(dc, box(U(x + w - 284), U(fy + 22), U(134), U(42)), "Send", GOLD, A_SEND, 0);
        button(dc, box(U(x + w - 140), U(fy + 22), U(126), U(42)), "Leave it", 0, A_LEAVE, 0);
    } else if (now_s() < H.note_until) put(dc, TEXT, GOLD, box(U(x), U(fy + 14), U(w), U(40)), H.note, DT_LEFT);
    /* whose ears */
    if (H.tab) button(dc, box(U(x + 540), U(129), U(250), U(36)), H.hall ? "With the echo of a hall" : "Without the echo of a hall", H.hall ? GOLD : 0, A_HALL, 0);
    else if (H.together) for (uint32_t k = 0, sx = 0; k < PLAYERS; k++) {
        char who[64];
        if (!there(k)) continue;
        name_of(k, who, sizeof who);
        snprintf(s, sizeof s, "What %s heard", who);
        const int wide = wide_of(dc, H.whose == k ? BOLD : TEXT, s) + U(36);
        if (U(x + 540) + (int)sx + wide > U(1870)) break;
        button(dc, box(U(x + 540) + (int)sx, U(129), wide, U(36)), s, H.whose == k ? GOLD : 0, A_WHOSE, (int)k);
        sx += (uint32_t)(wide + U(10));
    }
    fill(dc, box(U(x), U(130), U(520), U(34)), FIELD);
    frame_of(dc, box(U(x), U(130), U(520), U(34)), RGB(74, 68, 56));
}

static void paint(HWND h, HDC to)
{
    RECT c;
    GetClientRect(h, &c);
    HDC dc = CreateCompatibleDC(to);
    HBITMAP b = CreateCompatibleBitmap(to, c.right, c.bottom);
    HGDIOBJ was = SelectObject(dc, b);
    paint_page(dc);
    BitBlt(to, 0, 0, c.right, c.bottom, dc, 0, 0, SRCCOPY);
    SelectObject(dc, was);
    DeleteObject(b);
    DeleteDC(dc);
}

static void no_edit(void)
{
    HWND e = H.edit;
    H.edit = NULL;
    H.asks = -1;
    if (e) { DestroyWindow(e); if (H.w) SetFocus(H.w); }
    again();
}
static void send_it(void)
{
    wchar_t w[400] = L"";
    char s[1300] = "";
    const int fam = H.asks;
    if (H.edit) GetWindowTextW(H.edit, w, 400);
    WideCharToMultiByte(CP_UTF8, 0, w, -1, s, sizeof s, NULL, NULL);
    no_edit();
    if (fam >= 0) mark(fam, 2, s);
}
static LRESULT CALLBACK edit_proc(HWND h, UINT m, WPARAM w, LPARAM l)
{
    if (m == WM_KEYDOWN && w == VK_RETURN) { if (h == H.edit) send_it(); return 0; }
    if (m == WM_KEYDOWN && w == VK_ESCAPE) { if (h == H.edit) no_edit(); else if (GetWindowTextLengthW(h)) SetWindowTextW(h, L""); else hd_toggle(); return 0; }
    if ((m == WM_KEYDOWN || m == WM_SYSKEYDOWN) && w == VK_F10) { if (!(l & (1 << 30))) hd_toggle(); return 0; }
    if (m == WM_CHAR && (w == 13 || w == 27)) return 0;
    if (m == WM_MOUSEWHEEL) return SendMessageW(H.w, m, w, l);
    return CallWindowProcW(H.edit_proc, h, m, w, l);
}
static HWND field(RECT r, int font, int most)
{
    HWND e = CreateWindowExW(0, L"EDIT", L"", WS_CHILD | WS_VISIBLE | ES_AUTOHSCROLL, r.left, r.top, r.right - r.left, r.bottom - r.top, H.w, NULL, GetModuleHandleW(NULL), NULL);
    if (!e) return NULL;
    H.edit_proc = (WNDPROC)SetWindowLongPtrW(e, GWLP_WNDPROC, (LONG_PTR)edit_proc);
    SendMessageW(e, WM_SETFONT, (WPARAM)H.font[font], FALSE);
    SendMessageW(e, EM_SETLIMITTEXT, (WPARAM)most, 0);
    return e;
}
static void ask(int fam)
{
    no_edit();
    H.asks = fam;
    if (H.w) {
        const int fy = 1040 - FOOT + 14;
        H.edit = field(box(U(LEFT + 10), U(fy + 30), U(1860 - LEFT - 320), U(28)), TEXT, 380);
        if (H.edit) SetFocus(H.edit);
    }
    again();
}

static void press(uint32_t key) { sg_input_key(H.game, key, 1); sg_input_key(H.game, key, 0); }
static void act(int what, int n)
{
    switch (what) {
    case A_CLOSE: hd_toggle(); return;
    case A_TIME: H.span = n; H.up = 0; look(); send_page(); return;
    case A_GROUP: H.pick = n; H.up = 0; look(); send_page(); return;
    case A_ALL: H.pick = -1; H.up = 0; look(); send_page(); return;
    case A_WHOSE: H.whose = (uint32_t)n; H.up = 0; look(); send_page(); return;
    case A_OVER: press(250u); return;
    case A_TAB: if (H.tab == n) return; H.tab = n; H.pick = -1; H.up = 0; if (H.fam) memset(H.just, 0, SOUNDS); no_edit(); look(); return;
    case A_SIFT: show_is(n); ticks_out(); H.up = 0; if (H.fam) memset(H.just, 0, SOUNDS); look(); return;
    case A_HALL: H.hall = !H.hall; again(); return;
    case A_PLAY: play(n, false); return;
    case A_AS: play(n, true); return;
    case A_GOOD: mark(n, H.own[n] == 1 ? 0 : 1, ""); return;
    case A_REWORK: ask(n); return;
    case A_SEND: send_it(); return;
    case A_LEAVE: no_edit(); return;
    case A_ROOM: hd_toggle(); sr_toggle(); return;
    default: return;
    }
}

static LRESULT CALLBACK proc(HWND h, UINT m, WPARAM w, LPARAM l)
{
    switch (m) {
    case WM_ERASEBKGND: return 1;
    case WM_PAINT: { PAINTSTRUCT ps; HDC dc = BeginPaint(h, &ps); paint(h, dc); EndPaint(h, &ps); return 0; }
    case WM_CTLCOLOREDIT: SetTextColor((HDC)w, INK); SetBkColor((HDC)w, FIELD); SetDCBrushColor((HDC)w, FIELD); return (LRESULT)GetStockObject(DC_BRUSH);
    case WM_COMMAND: if (HIWORD(w) == EN_CHANGE && (HWND)l == H.find && !H.quiet) { H.up = 0; look(); send_page(); } return 0;
    case WM_MOUSEMOVE: case WM_LBUTTONDOWN: {
        const POINT p = { GET_X_LPARAM(l), GET_Y_LPARAM(l) };
        int at = -1;
        for (int i = 0; i < H.areas; i++) if (PtInRect(&H.area[i].r, p)) at = i;      /* (the last one lies on top) */
        const int now = at < 0 ? 0 : H.area[at].what * 10000 + H.area[at].n;
        if (now != H.hot) { H.hot = now; again(); }
        if (m == WM_LBUTTONDOWN) { SetFocus(H.edit ? H.edit : h); if (at >= 0) act(H.area[at].what, H.area[at].n); }
        return 0;
    }
    case WM_MOUSEWHEEL: { const int was = H.up; H.up -= GET_WHEEL_DELTA_WPARAM(w) / WHEEL_DELTA * 2; if (H.up > H.limit) H.up = H.limit; if (H.up < 0) H.up = 0; if (H.up != was) send_page(); again(); return 0; }
    case WM_KEYDOWN: case WM_SYSKEYDOWN:
        if (w == VK_F10 || w == VK_ESCAPE) { if (!(l & (1 << 30))) hd_toggle(); return 0; }
        if (w == VK_DOWN || w == VK_NEXT) { SendMessageW(h, WM_MOUSEWHEEL, MAKEWPARAM(0, (WORD)(short)(w == VK_DOWN ? -WHEEL_DELTA : -4 * WHEEL_DELTA)), 0); return 0; }
        if (w == VK_UP || w == VK_PRIOR) { SendMessageW(h, WM_MOUSEWHEEL, MAKEWPARAM(0, (WORD)(short)(w == VK_UP ? WHEEL_DELTA : 4 * WHEEL_DELTA)), 0); return 0; }
        break;
    case WM_CHAR:      /* (whoever types searches) */
        if (H.find && w >= 32) { SetFocus(H.find); SendMessageW(H.find, EM_SETSEL, 1000, 1000); SendMessageW(H.find, WM_CHAR, w, l); return 0; }
        break;
    case WM_CLOSE: hd_toggle(); return 0;
    }
    return DefWindowProcW(h, m, w, l);
}

static void fonts(int high)
{
    static const short SIZE[FONTS_] = { 38, 23, 20, 18 };
    H.px = high;
    for (int i = 0; i < FONTS_; i++) {
        if (H.font[i]) DeleteObject(H.font[i]);
        const int px = U(SIZE[i]);
        H.font[i] = CreateFontW(-(px < 9 ? 9 : px), 0, 0, 0, i == BOLD ? FW_BOLD : FW_NORMAL, 0, 0, 0, DEFAULT_CHARSET, 0, 0, CLEARTYPE_QUALITY, 0, fb_face_of(i == BIG ? 2 : i == BOLD ? 1 : 0));
    }
}
/* the page as a picture (.bmp), without a window: tests */
static void shot(const char* path)
{
    const int w = 1920, h = 1080;
    BITMAPINFO bi = { .bmiHeader = { .biSize = sizeof(BITMAPINFOHEADER), .biWidth = w, .biHeight = h, .biPlanes = 1, .biBitCount = 24, .biCompression = BI_RGB } };
    void* px = NULL;
    HDC dc = CreateCompatibleDC(NULL);
    HBITMAP b = CreateDIBSection(dc, &bi, DIB_RGB_COLORS, &px, NULL, 0);
    if (!b) { DeleteDC(dc); return; }
    HGDIOBJ was = SelectObject(dc, b);
    fonts(h);
    paint_page(dc);
    GdiFlush();
    const DWORD bytes = (DWORD)(w * 3 * h);
    BITMAPFILEHEADER f = { .bfType = 0x4D42, .bfOffBits = sizeof f + sizeof bi.bmiHeader, .bfSize = sizeof f + sizeof bi.bmiHeader + bytes };
    FILE* out = fopen(path, "wb");
    if (out) { fwrite(&f, sizeof f, 1, out); fwrite(&bi.bmiHeader, sizeof bi.bmiHeader, 1, out); fwrite(px, 1, bytes, out); fclose(out); }
    printf("[info] sounds: the page as a picture: %s\n", out ? path : "could not be written");
    SelectObject(dc, was);
    DeleteObject(b);
    DeleteDC(dc);
}

/* where the game's window is, as large as fits: 16 to 9, as the board */
static void settle(void)
{
    RECT c, now;
    POINT at = { 0, 0 };
    if (!H.owner || !GetClientRect(H.owner, &c)) return;
    ClientToScreen(H.owner, &at);
    if (c.bottom < 100) return;
    const int high = c.right * 9 / 16 < c.bottom ? c.right * 9 / 16 : c.bottom, wide = high * 16 / 9, x = at.x + (c.right - wide) / 2, y = at.y + (c.bottom - high) / 2;
    if (!H.w) {
        static bool made;
        if (!made) { WNDCLASSW k = { .lpfnWndProc = proc, .hInstance = GetModuleHandleW(NULL), .lpszClassName = L"SgpuHeard", .hCursor = LoadCursorW(NULL, (LPCWSTR)IDC_ARROW) }; RegisterClassW(&k); made = true; }
        H.w = CreateWindowExW(WS_EX_TOOLWINDOW, L"SgpuHeard", L"Sounds", WS_POPUP | WS_CLIPCHILDREN, x, y, wide, high, H.owner, NULL, GetModuleHandleW(NULL), NULL);
        if (!H.w) return;
    }
    if (H.px != high) {
        fonts(high);
        no_edit();
        if (H.find) { DestroyWindow(H.find); H.find = NULL; }
        H.find = field(box(U(LEFT + 10), U(135), U(500), U(24)), SMALL_, 50);
        if (H.find) SendMessageW(H.find, 0x1501 /* EM_SETCUEBANNER */, TRUE, (LPARAM)L"Search: fire, coin, boss");
    }
    GetWindowRect(H.w, &now);
    if (!H.shown || now.left != x || now.top != y || now.right - now.left != wide || now.bottom - now.top != high) {
        const bool front = GetForegroundWindow() == H.owner || GetForegroundWindow() == H.w;
        SetWindowPos(H.w, NULL, x, y, wide, high, SWP_NOACTIVATE | SWP_NOZORDER | SWP_SHOWWINDOW);
        if (!H.shown) log_page("the page is open");
        if (!H.shown && front) SetFocus(H.w);
        H.shown = true;
        again();
    }
}

/* ------------------------------------------------------------------ outside */

void hd_init(sg_game* game, const char* project_dir, HWND hwnd)
{
    char v[400];
    H.game = game;
    H.owner = hwnd;
    H.sounds = sg_game_project_value(game, "sgpu.events.sounds.0", v, sizeof v) != 0;
    snprintf(H.project, sizeof H.project, "%s", project_dir && project_dir[0] ? project_dir : ".");
    const size_t n = strlen(H.project);
    if (n > 5 && !_stricmp(H.project + n - 5, ".json")) {      /* (a project may be named by its file) */
        char *a = strrchr(H.project, '/'), *b = strrchr(H.project, '\\'), *cut = !a || (b && b > a) ? b : a;
        if (cut) *cut = 0; else snprintf(H.project, sizeof H.project, ".");
    }
}
bool hd_open(void) { return H.open; }
void hd_test(uint32_t frame)
{
    static int at = -2, with;
    if (at == -2) { const char *e = getenv("SGPU_HEARD_AT"), *w = getenv("SGPU_HEARD_WITH"); at = e ? atoi(e) : -1; with = w ? atoi(w) : 0; }
    if (at < 0 || (int)frame < at) return;
    if (with > 1) {
        sg_net_info i = { .size = sizeof i };
        static double since;
        if (sg_net_get_info(H.game, &i) != SG_OK || !i.role || (int)i.player_count < with) { since = 0; return; }
        if (since == 0) since = now_s();
        if (now_s() - since < 3.0) return;      /* (they have only just met: a moment of play first) */
    }
    at = -1;
    if (ow_mine(H.game)) hd_toggle();           /* (as the key in main.c) */
}

static void opens(void)
{
    H.open = true;
    H.tab = 0;
    if (H.just) memset(H.just, 0, SOUNDS);
    H.up = 0;
    H.plays = -1;
    H.note_until = 0;
    sg_input_focus_lost(H.game);
    look();
    settle();
}
static void shuts(void)
{
    const bool stood = !H.live && !H.together;
    if (H.together) { printf("[info] sounds: the page is closed for all\n"); fflush(stdout); }      /* (into the log where it belongs, not when the buffer is full) */
    H.open = H.together = H.done = false;
    H.settle_at = 0;
    H.whose = H.mine;
    no_edit();
    sg_game_sound_preview(H.game, UINT32_MAX, 0, 0, 0, 0);
    if (stood) sg_game_set_paused(H.game, 0);
    if (H.w) { const bool front = GetForegroundWindow() == H.w; ShowWindow(H.w, SW_HIDE); if (H.shown) log_page("the page is closed"); H.shown = false; if (H.owner && front) SetFocus(H.owner); }
}
/* the page for this player only: alone, or in a game that knows nothing of one for all */
static void opens_here(void)
{
    seat();
    H.whose = H.mine;
    learn();
    if (!H.fam) return;
    H.live = company();
    if (!H.live) sg_game_set_paused(H.game, 1);
    opens();
}

bool hd_toggle(void)
{
    if (!H.game || !H.sounds) return false;
    if (H.together) { press(249u); return true; }      /* (it closes when the game says that all have done so) */
    if (H.open) { shuts(); return true; }
    if (!company()) { opens_here(); return true; }
    if (!H.asked) { H.asked = now_s(); press(248u); }
    return true;
}

/* tests, without a window: what the page would show, a line for each sound; and SGPU_HEARD_DO="good:FAMILY|rework:FAMILY:TEXT|play:FAMILY|as:FAMILY|tab:1 the catalog|show:0 all, 1 not good yet, 2 good, 3 rework" */
static void rows_aloud(void)
{
    printf("[info] sounds: %d kinds of %d in the %s\n", H.shown_rows, H.fams, SPANS[H.span]);
    for (int i = 0; i < H.shown_rows; i++) {
        const row* r = &H.rows[i];
        if (r->last < 0) { printf("[info] sound: %s | %s | %s | %s\n", H.fam[r->fam].key, H.fam[r->fam].says, H.fam[r->fam].group, r->good == 1 ? "good" : r->good == 2 ? "rework" : r->good == 3 ? "new" : "-"); continue; }
        const sg_sound_told* t = &LIST->told[r->last];
        printf("[info] sound: %s | %s | %s | %d times | %.1f m | %.0f %% | cut %d | nothing %d | hall %u\n", H.fam[r->fam].key, H.fam[r->fam].says, H.fam[r->fam].group, r->times, t->metres, r->loudest * 100.0, r->cut, r->nothing, t->hall);
    }
}
static void do_one(char* p)
{
    char* fam = strchr(p, ':');
    if (!fam) return;
    *fam++ = 0;
    if (!strcmp(p, "whose")) { act(A_WHOSE, atoi(fam) & (PLAYERS - 1)); rows_aloud(); return; }
    if (!strcmp(p, "time")) { act(A_TIME, atoi(fam) % 3); rows_aloud(); return; }
    if (!strcmp(p, "tab")) { act(A_TAB, atoi(fam) & 1); rows_aloud(); return; }
    if (!strcmp(p, "show")) { act(A_SIFT, atoi(fam) % 4); rows_aloud(); return; }
    if (!strcmp(p, "wait")) { H.next_do = now_s() + atof(fam); return; }
    if (!strcmp(p, "done")) { hd_toggle(); return; }
    if (!strcmp(p, "over")) { press(250u); return; }
    char* text = strchr(fam, ':');
    if (text) *text++ = 0;
    int f = 0;
    while (f < H.fams && strcmp(H.fam[f].key, fam)) f++;
    if (!strcmp(fam, "first") && H.shown_rows) f = H.rows[0].fam;      /* (whatever lies on top) */
    if (f >= H.fams) { printf("[warn] sounds: no family %s\n", fam); return; }
    if (!strcmp(p, "good")) act(A_GOOD, f); else if (!strcmp(p, "rework")) mark(f, 2, text ? text : ""); else play(f, !strcmp(p, "as"));
    printf("[info] sounds: %s %s: %s\n", p, H.fam[f].key, H.note);
}
/* alone all at once; with others a thing each half second, so that it can arrive */
static void aloud(void)
{
    static char all[2000];
    if (!H.todo) {
        rows_aloud();
        const char* e = getenv("SGPU_HEARD_DO");
        snprintf(all, sizeof all, "%s", e ? e : "");
        H.todo = all;
    }
    while (H.todo[0]) {
        if (now_s() < H.next_do) return;
        char* p = H.todo;
        const size_t n = strcspn(p, "|");
        H.todo = p + n + (p[n] ? 1 : 0);
        p[n] = 0;
        H.next_do = H.together ? now_s() + 0.5 : 0;
        do_one(p);
        if (H.together) return;
    }
    const char* to = getenv("SGPU_HEARD_SHOT");
    static bool taken;
    if (!taken && to && to[0]) { taken = true; shot(to); }
}
/* every list is there (or somebody's doesn't come) */
static bool all_there(void) { for (uint32_t k = 0; k < PLAYERS; k++) if (there(k) && H.of_whom[k].pause != H.pause) return false; return true; }

void hd_frame(void)
{
    static bool told;
    static double opened;
    if (H.asked > 0 && now_s() - H.asked > 1.5) { H.asked = 0; if (!H.open) opens_here(); }      /* (the game doesn't know the page for all: each for themselves) */
    if (!H.open) { told = false; H.todo = NULL; opened = 0; return; }
    if (opened == 0) opened = now_s();
    if (H.together) {
        if (now_s() - H.told_at > 3.0 || !role(NULL)) { shuts(); return; }      /* (the game is gone, or stands: nobody waits here for ever) */
        if (H.settle_at > 0 && now_s() > H.settle_at) { send_page(); H.settle_at = 0; H.turned = 0; }
        static bool may;
        if (may != host_may_end()) { may = !may; again(); }
        if (H.owner) settle();
        else if (all_there() || now_s() - opened > 5.0) aloud();
        if (H.note_until > 0 && now_s() > H.note_until) { H.note_until = 0; again(); }
        return;
    }
    if (!H.live && company()) { H.live = true; sg_game_set_paused(H.game, 0); }      /* (somebody came in: they don't wait for it) */
    if (H.owner) settle();
    else if (!told) { told = true; H.todo = NULL; aloud(); }
    if (H.live && now_s() - H.looked > 0.5 && H.asks < 0) look();
    if (H.note_until > 0 && now_s() > H.note_until) { H.note_until = 0; again(); }
}

void hd_end(void)
{
    if (H.w) DestroyWindow(H.w);
    H.w = NULL;
    H.open = false;
}
