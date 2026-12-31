/*
 * feedback.c: the player's feedback window.
 *
 * A game opens it itself (Cinderdeep: F6). It stops its own clock on every machine, draws the window and tells this file,
 * by GPU events (sgEmit), where the text fields are:
 *   1140 open       a = number of this pause (the same on every machine), b = our slot, c = 1: a picture is wanted.
 *                   The view still shows the game without the window: the picture is taken here, then the game is told
 *                   with a press of key 240 that it may draw the window
 *   1141 report     a = line << 16 | offset, then 20 characters: b, c hold 4 each, x y z w 3 each. Lines are "key: value";
 *                   "p2.key: value" is about player 2 only. Lines with the same key are joined
 *   1142 report is complete, a = lines
 *   1143 field      a = slot, b = 1 ours | 2 can't be written in, xyzw = its rectangle in parts of the view (from the top left);
 *                   an empty one hides it
 *   1144 picture    a = 1 wanted, 0 not; b = 1: the other players' pictures of this moment go along too
 *   1145 closed: only now the notes of this pause go into the file
 *   1146 thrown away: a = 0 our text and picture of this pause go, 1 everybody's (the host's game says it; then 1145)
 *   1147 how much it matters: a player, b 0 low, 1 normal, 2 high (the host's game tells it for everybody)
 *   1148 our picture is shown here: xyzw = the rectangle as in 1143, an empty one hides it
 *   1149 the picture of another player (a = slot) of the same moment: likewise, "... is coming" until it is there
 * and gets back: key 240 (see above), key 241 = F6 or Escape was pressed in the text field, key 242 is down while there is
 * something in ours.
 *
 * The fields are windows of their own over the game's (Windows' edit control: any keyboard layout, caret, selection,
 * clipboard). Every machine's picture goes to all when the window opens, a small one first; its text and picture to the host (sg_net_app_send), which sends all texts to all and
 * keeps <Desktop>\<Game> feedback\feedback.json: one entry a player and pause, written when the window closes everywhere: a note that nobody has finished never gets there.
 * It is replaced as a whole (a temporary file, flushed, then renamed over it), so no crash leaves half of one, and what
 * other sessions or an editor wrote stays: it is read before every write, and only entries with this session's ids change.
 *
 * project.json "sgpu.feedback": dir, font (a file of the project), face, color, back ("#rrggbb"); boldFont, boldFace, headFont, headFace (the board's).
 * SGPU_FEEDBACK_DIR: that folder instead of the Desktop (tests). SGPU_FEEDBACK_SCRIPT: "FRAME:text|FRAME:text", what a
 * headless player types, counted from the frame the window opened; \n is a line break.
 */
#define COBJMACROS
#include "feedback.h"
#include "board.h"
#include "signals.h"

#include <shlobj.h>
#include <olectl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <wchar.h>

#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wunused-function"       /* (only its JPEG writer is used) */
#define STB_IMAGE_WRITE_IMPLEMENTATION
#define STB_IMAGE_WRITE_STATIC
#include "stb_image_write.h"
#pragma clang diagnostic pop

#define SLOTS     4
#define LETTERS   1000                 /* of one entry */
#define BYTES     (LETTERS * 4 + 1)
#define PAUSES    64                   /* of one session: later ones replace the last */
#define LINES     128
#define LINE      160
#define PICTURE   1600                 /* pixels wide at most */
#define SMALL     480                  /* the one that goes ahead */

typedef struct blob { uint8_t* data; size_t len, cap; } blob;

typedef struct entry {
    char  text[BYTES];
    char  name[64];
    char  file[200];                   /* the picture's, "" = none yet */
    blob  picture;
    bool  want;                        /* a picture */
    bool  also;                        /* and the others' */
    int   weight;                      /* -1 low, 0 normal, 1 high */
} entry;

typedef struct pause {
    uint32_t number;
    char     time[32], stamp[32];      /* 2026-12-25 23:40:12, and as a part of file names */
    uint32_t players;
    char     lines[LINES][LINE];
    uint32_t line_count;
    char     where[300];               /* what stood over the game: the board, and what of it */
    entry    who[SLOTS];
    bool     dirty;
    bool     held;                     /* the window is still open: not into the file yet */
    bool     told[SLOTS];              /* this player has read that theirs is in the file */
    bool     thrown;                   /* everybody's went: nothing more is taken for it */
    double   write_at, begun;
} pause;

static struct {
    sg_game* game;
    HWND     hwnd;
    bool     on, open, begun;          /* (begun: `number` is a pause of this session) */
    uint32_t slot, number;
    wchar_t  dir[1024], project[1024];
    char     session[40];
    char     version[160];
    /* our own text, and what the host last got of it */
    char     mine[BYTES];
    bool     want, also, changed;
    int      picture_sent;             /* 1: the small one, 2: both */
    double   send_at, again_at, opened;
    blob     shot;
    uint8_t* seen;                     /* the same picture as Windows paints it: blue first, rows of a multiple of four */
    int      seen_w, seen_h;
    HWND     look[1 + SLOTS];          /* ...and where the game wants it shown (0); 1 + slot: another player's */
    float    look_at[1 + SLOTS][4];
    struct { HBITMAP bm; int w, h, size; uint32_t number; } ready[1 + SLOTS];      /* each as it is shown, painted once: a large one takes too long to be watched at it */
    struct { uint32_t number; int size; IPicture* picture; blob jpg; } theirs[SLOTS];     /* of which pause; size 1 the small one, 2 the large one */
    char     texts[SLOTS][BYTES];      /* everybody's, as shown here */
    char     lines[LINES][LINE];
    pause*   pauses[PAUSES];
    uint32_t pause_count;
    /* windows */
    HWND     box[SLOTS], edit[SLOTS];
    WNDPROC  edit_proc;
    float    rect[SLOTS][4];
    uint32_t flags[SLOTS];
    HFONT    font;
    int      font_px;
    HBRUSH   back;
    COLORREF ink, paper;
    wchar_t  face[64], faces[2][64];   /* the text's; the bold one's, the headings' */
    bool     filling;
    uint32_t key_up[2];                /* frames until keys 240, 241 are let go */
    bool     filled;                   /* key 242 is down */
    /* headless */
    const char* script;
    uint32_t script_frame;
} fb;

static double now_s(void)
{
    static LARGE_INTEGER f;
    LARGE_INTEGER t;
    if (!f.QuadPart) QueryPerformanceFrequency(&f);
    QueryPerformanceCounter(&t);
    return (double)t.QuadPart / (double)f.QuadPart;
}

static void say(const char* fmt, ...)
{
    char b[1400];
    DWORD n;
    va_list ap;
    va_start(ap, fmt);
    vsnprintf(b, sizeof b, fmt, ap);
    va_end(ap);
    HANDLE h = GetStdHandle(STD_OUTPUT_HANDLE);
    if (h && h != INVALID_HANDLE_VALUE) WriteFile(h, b, (DWORD)strlen(b), &n, NULL);
    OutputDebugStringA(b);
}

static void wide(const char* s, wchar_t* out, int cap) { if (!MultiByteToWideChar(CP_UTF8, 0, s, -1, out, cap)) out[0] = 0; }

/* ------------------------------------------------------------------ text buffers */

static bool blob_add(blob* b, const void* data, size_t n)
{
    if (b->len + n + 1 > b->cap) {
        size_t cap = (b->len + n + 1) * 3 / 2 + 256;
        uint8_t* p = (uint8_t*)realloc(b->data, cap);
        if (!p) return false;
        b->data = p; b->cap = cap;
    }
    memcpy(b->data + b->len, data, n);
    b->len += n;
    b->data[b->len] = 0;
    return true;
}
static void blob_str(blob* b, const char* s) { blob_add(b, s, strlen(s)); }
static void blob_free(blob* b) { free(b->data); memset(b, 0, sizeof *b); }

/* a string of the JSON file: UTF-8 stays, bytes that are none become Latin-1 letters */
static void json_text(blob* b, const char* s)
{
    blob_str(b, "\"");
    for (const uint8_t* p = (const uint8_t*)s; *p; ) {
        char t[8];
        if (*p == '"' || *p == '\\') { t[0] = '\\'; t[1] = (char)*p++; blob_add(b, t, 2); }
        else if (*p == '\n') { blob_str(b, "\\n"); p++; }
        else if (*p == '\t') { blob_str(b, "\\t"); p++; }
        else if (*p == '\r') p++;
        else if (*p < 32) { snprintf(t, sizeof t, "\\u%04x", *p++); blob_str(b, t); }
        else if (*p < 128) { blob_add(b, p, 1); p++; }
        else {
            int n = *p >= 0xF0 && *p < 0xF8 ? 4 : *p >= 0xE0 && *p < 0xF0 ? 3 : *p >= 0xC2 && *p < 0xE0 ? 2 : 0;
            bool ok = n > 0;
            for (int i = 1; i < n; i++) if ((p[i] & 0xC0) != 0x80) { ok = false; break; }
            if (ok) { blob_add(b, p, (size_t)n); p += n; }
            else { t[0] = (char)(0xC0 | *p >> 6); t[1] = (char)(0x80 | (*p & 63)); blob_add(b, t, 2); p++; }
        }
    }
    blob_str(b, "\"");
}

/* a text cut to what fits, never in the middle of a letter */
static void take_text(char* out, const void* in, size_t len)
{
    if (len > BYTES - 1) len = BYTES - 1;
    memcpy(out, in, len);
    while (len && ((uint8_t)out[len - 1] & 0xC0) == 0x80) {
        size_t k = len - 1;
        while (k && ((uint8_t)out[k] & 0xC0) == 0x80) k--;
        int n = (uint8_t)out[k] >= 0xF0 ? 4 : (uint8_t)out[k] >= 0xE0 ? 3 : 2;
        if (k + (size_t)n == len) break;
        len = k;
    }
    if (len && (uint8_t)out[len - 1] >= 0xC0) len--;
    out[len] = 0;
    char* o = out;
    for (char* p = out; *p; p++) if (*p != '\r') *o++ = *p;
    *o = 0;
}

static bool blank(const char* s) { for (; *s; s++) if ((uint8_t)*s > 32) return false; return true; }

/* ------------------------------------------------------------------ the file */

static bool read_file(const wchar_t* path, blob* out)
{
    HANDLE h = CreateFileW(path, GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, NULL, OPEN_EXISTING, 0, NULL);
    if (h == INVALID_HANDLE_VALUE) return false;
    char buf[16384];
    DWORD n;
    while (ReadFile(h, buf, sizeof buf, &n, NULL) && n) blob_add(out, buf, n);
    CloseHandle(h);
    return true;
}

/* whole or not at all: a file beside it, on the disk, then renamed over it */
static bool write_file(const wchar_t* path, const void* data, size_t len)
{
    wchar_t tmp[1200];
    _snwprintf(tmp, 1200, L"%ls.tmp", path); tmp[1199] = 0;
    HANDLE h = CreateFileW(tmp, GENERIC_WRITE, 0, NULL, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, NULL);
    if (h == INVALID_HANDLE_VALUE) return false;
    DWORD n = 0;
    bool ok = WriteFile(h, data, (DWORD)len, &n, NULL) && n == len && FlushFileBuffers(h);
    CloseHandle(h);
    if (ok) ok = MoveFileExW(tmp, path, MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH) != 0;
    if (!ok) DeleteFileW(tmp);
    return ok;
}

/* one value that begins at s (an object): where it ends, NULL = it doesn't */
static const char* json_end(const char* s)
{
    int depth = 0;
    bool in = false;
    for (; *s; s++) {
        if (in) { if (*s == '\\' && s[1]) s++; else if (*s == '"') in = false; continue; }
        if (*s == '"') in = true;
        else if (*s == '{' || *s == '[') depth++;
        else if (*s == '}' || *s == ']') { if (--depth == 0) return s + 1; if (depth < 0) return NULL; }
    }
    return NULL;
}

/* the entries that are in the file already, without this session's. false: it is no list of entries */
static bool old_entries(const blob* file, blob* out, uint32_t* count)
{
    const char* s = (const char*)file->data;
    if (!s) return true;
    if (!strncmp(s, "\xEF\xBB\xBF", 3)) s += 3;
    while (*s && (uint8_t)*s <= 32) s++;
    if (!*s) return true;
    if (*s++ != '[') return false;
    char ours[64];
    snprintf(ours, sizeof ours, "\"%s-", fb.session);
    for (;;) {
        while (*s && ((uint8_t)*s <= 32 || *s == ',')) s++;
        if (*s == ']') return true;
        if (*s != '{') return false;
        const char* e = json_end(s);
        if (!e) return false;
        /* (ours are known by their id, the first thing in them) */
        const char* id = strstr(s, "\"id\"");
        const char* v = id && id < e ? strchr(id + 4, '"') : NULL;
        if (!(v && v < e && !strncmp(v, ours, strlen(ours)))) {
            blob_str(out, *count ? ",\n" : "");
            blob_add(out, s, (size_t)(e - s));
            (*count)++;
        }
        s = e;
    }
}

/* the report's lines about one player (who 0..3) or about the whole game (-1), as the inside of an object */
static void json_lines(blob* b, const pause* p, int who, const char* indent)
{
    bool first = true;
    for (uint32_t i = 0; i < p->line_count; i++) {
        const char* s = p->lines[i];
        int of = -1;
        if (s[0] == 'p' && s[1] >= '0' && s[1] <= '9' && s[2] == '.') { of = s[1] - '0'; s += 3; }
        if (of != who || !*s) continue;
        const char* colon = strstr(s, ": ");
        if (!colon) continue;
        size_t kn = (size_t)(colon - s);
        /* a key that was there before took this line along */
        bool seen = false;
        for (uint32_t k = 0; k < i && !seen; k++) seen = !strncmp(p->lines[k], p->lines[i], (size_t)(colon + 2 - p->lines[i]));
        if (seen) continue;
        char key[LINE];
        snprintf(key, sizeof key, "%.*s", (int)kn, s);
        blob value = { 0 };
        for (uint32_t k = i; k < p->line_count; k++) {
            if (strncmp(p->lines[k], p->lines[i], (size_t)(colon + 2 - p->lines[i]))) continue;
            if (value.len) blob_str(&value, ", ");
            blob_str(&value, p->lines[k] + (colon + 2 - p->lines[i]));
        }
        blob_str(b, first ? "\n" : ",\n"); blob_str(b, indent);
        json_text(b, key); blob_str(b, ": "); json_text(b, value.data ? (const char*)value.data : "");
        blob_free(&value);
        first = false;
    }
}

/* Nobody wrote a word, but the report has lines "tuned ...": numbers somebody has changed in the game and wants to pass on. That is a note too, the first player's */
static bool only_tuned(const pause* p, int w)
{
    bool any = false;
    if (w || p->thrown) return false;
    for (int k = 0; k < SLOTS; k++) if (!blank(p->who[k].text)) return false;
    for (uint32_t i = 0; i < p->line_count; i++) any |= !strncmp(p->lines[i], "tuned ", 6);
    return any;
}

/* A player who writes the same words once more, a little later, means the same note: they weren't sure whether it had arrived, or wanted a
   picture with it. The first one stays, tasks point at it; it takes the picture, and says when it was said again. (Short words may well be meant twice: "still too easy") */
#define SAME_FOR 900.0
#define SAME_FROM 40
static bool same_note(const pause* a, const pause* b, int w)
{
    const char* s = b->who[w].text;
    return !b->held && !a->held && b->begun - a->begun < SAME_FOR && strlen(s) >= SAME_FROM && !strcmp(a->who[w].text, s) && !strcmp(a->who[w].name, b->who[w].name);
}
static bool said_before(uint32_t n, int w) { for (uint32_t k = 0; k < n; k++) if (same_note(fb.pauses[k], fb.pauses[n], w)) return true; return false; }
static const pause* said_again(uint32_t n, int w) { const pause* last = NULL; for (uint32_t k = n + 1; k < fb.pause_count; k++) if (same_note(fb.pauses[n], fb.pauses[k], w)) last = fb.pauses[k]; return last; }

/* whoever wrote something reads that it has arrived: without that two of them wrote their notes a second time */
#define SAVED_FOR 4.0
static void tell_saved(pause* p)
{
    for (uint32_t s = 0; s < SLOTS; s++) {
        if (p->told[s] || blank(p->who[s].text) || p->thrown) continue;
        p->told[s] = true;
        if (s == fb.slot) { if (fb.hwnd) bd_line("Saved", p->who[s].text, L"", SAVED_FOR); }
        else { uint8_t m[8] = { 5, (uint8_t)s, 0, 0, (uint8_t)p->number, (uint8_t)(p->number >> 8), (uint8_t)(p->number >> 16), (uint8_t)(p->number >> 24) }; sg_net_app_send(fb.game, (int32_t)s, m, sizeof m); }
    }
}

static bool write_pauses(void)
{
    /* pictures first, so that no entry names one that isn't there */
    CreateDirectoryW(fb.dir, NULL);
    for (uint32_t n = 0; n < fb.pause_count; n++) {
        pause* p = fb.pauses[n];
        if (!p->dirty || p->held) continue;
        for (int w = 0; w < SLOTS; w++) {
            entry* e = &p->who[w];
            wchar_t path[1300], file[200];
            bool asked = false;                 /* (somebody else wants it along with theirs) */
            for (int o = 0; o < SLOTS; o++) asked |= o != w && p->who[o].also && !blank(p->who[o].text);
            bool keep = e->picture.len && ((e->want && !blank(e->text)) || asked);
            if (keep && !e->file[0]) {
                char name[64];
                int k = 0;
                for (const char* c = e->name; *c && k < 40; c++) if (!strchr("<>:\"/\\|?*", *c) && (uint8_t)*c >= 32) name[k++] = *c;
                name[k] = 0;
                snprintf(e->file, sizeof e->file, "%s %d %s.jpg", p->stamp, w + 1, name);
                wide(e->file, file, 200);
                _snwprintf(path, 1300, L"%ls\\%ls", fb.dir, file); path[1299] = 0;
                if (!write_file(path, e->picture.data, e->picture.len)) { e->file[0] = 0; return false; }
            } else if (!keep && e->file[0]) {
                wide(e->file, file, 200);
                _snwprintf(path, 1300, L"%ls\\%ls", fb.dir, file); path[1299] = 0;
                DeleteFileW(path);
                e->file[0] = 0;
            }
        }
    }
    wchar_t path[1300];
    _snwprintf(path, 1300, L"%ls\\feedback.json", fb.dir); path[1299] = 0;
    blob file = { 0 }, out = { 0 };
    uint32_t count = 0;
    bool there = read_file(path, &file);
    blob_str(&out, "[\n");
    if (there && !old_entries(&file, &out, &count)) {
        /* somebody's own file, or a broken one: it is put aside, nothing is lost */
        wchar_t aside[1300];
        SYSTEMTIME t;
        GetLocalTime(&t);
        _snwprintf(aside, 1300, L"%ls\\feedback before %04d-%02d-%02d %02d-%02d-%02d.json", fb.dir, t.wYear, t.wMonth, t.wDay, t.wHour, t.wMinute, t.wSecond); aside[1299] = 0;
        if (!MoveFileExW(path, aside, 0)) { blob_free(&file); blob_free(&out); return false; }
        out.len = 0; count = 0;
        blob_str(&out, "[\n");
    }
    blob_free(&file);
    for (uint32_t n = 0; n < fb.pause_count; n++) {
        pause* p = fb.pauses[n];
        for (int w = 0; w < SLOTS && !p->held; w++) {
            entry* e = &p->who[w];
            bool tuned = only_tuned(p, w);
            if (blank(e->text) && !tuned) continue;
            if (!tuned && said_before(n, w)) continue;
            const pause* later = tuned ? NULL : said_again(n, w);
            const char* file = e->file[0] && e->want ? e->file : later && later->who[w].want ? later->who[w].file : "";
            char t[200];
            blob_str(&out, count++ ? ",\n" : "");
            snprintf(t, sizeof t, "  {\n    \"id\": \"%s-%u-%d\",\n    \"time\": \"%s\",\n    \"player\": ", fb.session, p->number, w + 1, p->time); blob_str(&out, t);
            json_text(&out, e->name[0] ? e->name : "Player");
            blob_str(&out, ",\n    \"feedback\": "); json_text(&out, tuned ? "(no words, only the numbers that were tuned)" : e->text);
            blob_str(&out, e->weight < 0 ? ",\n    \"priority\": \"low\"" : e->weight > 0 ? ",\n    \"priority\": \"high\"" : ",\n    \"priority\": \"normal\"");
            if (later) { snprintf(t, sizeof t, ",\n    \"again\": \"%s\"", later->time); blob_str(&out, t); }
            blob_str(&out, ",\n    \"picture\": "); if (file[0]) json_text(&out, file); else blob_str(&out, "null");
            if (e->also) {
                bool some = false;
                blob_str(&out, ",\n    \"others\": [");
                for (int o = 0; o < SLOTS; o++) if (o != w && p->who[o].file[0]) { blob_str(&out, some ? ", " : ""); json_text(&out, p->who[o].file); some = true; }
                blob_str(&out, "]");
            }
            snprintf(t, sizeof t, ",\n    \"players\": %u,\n    \"version\": ", p->players); blob_str(&out, t);
            json_text(&out, fb.version);
            blob_str(&out, ",\n    \"game\": {");
            if (p->where[0]) { blob_str(&out, "\n      \"where\": "); json_text(&out, p->where); blob_str(&out, ","); }
            json_lines(&out, p, -1, "      "); blob_str(&out, "\n    }");
            blob_str(&out, ",\n    \"me\": {"); json_lines(&out, p, w, "      "); blob_str(&out, "\n    }\n  }");
        }
    }
    blob_str(&out, "\n]\n");
    bool ok = write_file(path, out.data, out.len);
    blob_free(&out);
    if (ok) for (uint32_t n = 0; n < fb.pause_count; n++) if (!fb.pauses[n]->held) { fb.pauses[n]->dirty = false; tell_saved(fb.pauses[n]); }
    return ok;
}

/* ------------------------------------------------------------------ the host's book of pauses */

static int role(uint32_t* local)
{
    sg_net_info i = { .size = sizeof i };
    if (sg_net_get_info(fb.game, &i) != SG_OK) return 0;
    if (local) *local = i.local_slot;
    return i.state == SG_NET_STATE_CONNECTED || i.role == 1 ? i.role : 0;
}

static pause* book(uint32_t number)
{
    for (uint32_t n = 0; n < fb.pause_count; n++) if (fb.pauses[n]->number == number) return fb.pauses[n];
    return NULL;
}

static void name_of(uint32_t slot, char* out, size_t cap)
{
    sg_net_player_info i = { .size = sizeof i };
    if (sg_net_player_info_get(fb.game, slot, &i) == SG_OK && i.name[0]) { snprintf(out, cap, "%s", i.name); return; }
    if (!out[0]) snprintf(out, cap, "Player %u", slot + 1);
}

static pause* begin(uint32_t number)
{
    pause* p = book(number);
    if (p) return p;
    p = (pause*)calloc(1, sizeof *p);
    if (!p) return NULL;
    if (fb.pause_count == PAUSES) {      /* (the oldest is in the file, but could no longer change) */
        if (fb.pauses[PAUSES - 1]->dirty && !fb.pauses[PAUSES - 1]->held) write_pauses();
        pause* last = fb.pauses[PAUSES - 1];
        for (int w = 0; w < SLOTS; w++) blob_free(&last->who[w].picture);
        free(last);
        fb.pause_count--;
    }
    fb.pauses[fb.pause_count++] = p;
    SYSTEMTIME t;
    GetLocalTime(&t);
    p->number = number;
    p->held = true;
    p->begun = now_s();
    snprintf(p->time, sizeof p->time, "%04d-%02d-%02d %02d:%02d:%02d", t.wYear, t.wMonth, t.wDay, t.wHour, t.wMinute, t.wSecond);
    snprintf(p->stamp, sizeof p->stamp, "%04d-%02d-%02d %02d-%02d-%02d", t.wYear, t.wMonth, t.wDay, t.wHour, t.wMinute, t.wSecond);
    for (int w = 0; w < SLOTS; w++) p->who[w].want = true;
    return p;
}

/* something of slot's entry is new: written a second later, so not at every letter */
static void touch(pause* p, uint32_t slot)
{
    name_of(slot, p->who[slot].name, sizeof p->who[slot].name);
    if (!p->dirty) p->write_at = now_s() + 1.0;
    p->dirty = true;
}

static uint32_t player_count(void)
{
    uint32_t n = 0;
    for (uint32_t s = 0; s < SLOTS; s++) {
        sg_net_player_info i = { .size = sizeof i };
        if (sg_net_player_info_get(fb.game, s, &i) == SG_OK && i.connected) n++;
    }
    return n ? n : 1;
}

/* ------------------------------------------------------------------ over the network
 * type (5 from the host: yours is in the file; 1 text, 2 picture for the note, 3 a small picture for the others, 4 the large one, which is the note's too), slot, wants a picture (2: the others' too), 0, number of the pause (little endian), then the text or the JPEG */

static void send_part(int32_t to, uint8_t type, uint8_t slot, uint8_t want, const void* data, size_t len)
{
    uint8_t* m = (uint8_t*)malloc(8 + len);
    if (!m) return;
    m[0] = type; m[1] = slot; m[2] = want; m[3] = 0;
    for (int i = 0; i < 4; i++) m[4 + i] = (uint8_t)(fb.number >> (8 * i));
    if (len) memcpy(m + 8, data, len);
    if (sg_net_app_send(fb.game, to, m, (uint32_t)(8 + len)) != SG_OK) say("[warn] feedback: %u bytes were not sent: %s\n", (unsigned)(8 + len), sg_last_error());
    free(m);
}

static void show_text(uint32_t slot);
static void forget_ready(int k) { if (fb.ready[k].bm) DeleteObject(fb.ready[k].bm); fb.ready[k].bm = NULL; }

/* another player's picture of a pause (ours may not have opened yet) */
static void take_theirs(uint32_t slot, uint32_t number, int size, const uint8_t* jpg, size_t len)
{
    if (slot >= SLOTS || len < 4 || jpg[0] != 0xFF || jpg[1] != 0xD8 || (fb.theirs[slot].number == number && fb.theirs[slot].size > size)) return;
    HGLOBAL g = GlobalAlloc(GMEM_MOVEABLE, len);
    IStream* s = NULL;
    if (fb.theirs[slot].picture) IPicture_Release(fb.theirs[slot].picture);
    fb.theirs[slot].picture = NULL;
    fb.theirs[slot].number = number; fb.theirs[slot].size = size;
    fb.theirs[slot].jpg.len = 0;
    if (size == 2) blob_add(&fb.theirs[slot].jpg, jpg, len);
    if (!g) return;
    memcpy(GlobalLock(g), jpg, len);
    GlobalUnlock(g);
    if (CreateStreamOnHGlobal(g, TRUE, &s) == S_OK) { OleLoadPicture(s, (LONG)len, FALSE, &IID_IPicture, (void**)&fb.theirs[slot].picture); IStream_Release(s); }
    if (fb.look[1 + slot]) InvalidateRect(fb.look[1 + slot], NULL, FALSE);
}

void fb_message(uint32_t from, const uint8_t* m, uint32_t len)
{
    if (!fb.on) return;
    {
        if (len >= 8) {
            uint32_t number = m[4] | (uint32_t)m[5] << 8 | (uint32_t)m[6] << 16 | (uint32_t)m[7] << 24;
            if (m[0] == 3 || m[0] == 4) {
                bool host = role(NULL) == 1;
                uint32_t whose = host ? from : m[1];
                if (whose >= SLOTS || len < 12) return;
                take_theirs(whose, number, m[0] - 2, m + 8, len - 8);
                if (!host) return;
                pause* p = m[0] == 4 && whose ? book(number) : NULL;
                if (p) { entry* e = &p->who[whose]; e->picture.len = 0; blob_add(&e->picture, m + 8, len - 8); touch(p, whose); }
                /* on to the other guests */
                uint8_t* on = NULL;
                for (uint32_t s = 1; s < SLOTS; s++) {
                    sg_net_player_info i = { .size = sizeof i };
                    if (s == whose || sg_net_player_info_get(fb.game, s, &i) != SG_OK || !i.connected) continue;
                    if (!on && (on = (uint8_t*)malloc(len))) { memcpy(on, m, len); on[1] = (uint8_t)whose; }
                    if (on) sg_net_app_send(fb.game, (int32_t)s, on, len);
                }
                free(on);
                return;
            }
            if (m[0] == 5) { if (role(NULL) == 2 && number == fb.number && !fb.open && fb.hwnd && !blank(fb.mine)) bd_line("Saved", fb.mine, L"", SAVED_FOR); return; }
            if (role(NULL) == 1) {
                /* the host knows who it is from: what the message says about that doesn't count */
                pause* p = from && from < SLOTS ? book(number) : NULL;
                if (p && !p->thrown) {
                    entry* e = &p->who[from];
                    char text[BYTES];
                    if (m[0] == 1) {
                        take_text(text, m + 8, len - 8);
                        bool want = m[2] & 1, also = m[2] & 2;
                        if (strcmp(text, e->text) || want != e->want || also != e->also) {
                            bool type = strcmp(text, e->text) != 0;
                            snprintf(e->text, sizeof e->text, "%s", text);
                            e->want = want; e->also = also;
                            touch(p, from);
                            if (type && number == fb.number) { snprintf(fb.texts[from], BYTES, "%s", text); show_text(from); fb.send_at = 0; fb.changed = true; }
                        }
                    } else if (m[0] == 2 && len > 10 && m[8] == 0xFF && m[9] == 0xD8) {
                        e->picture.len = 0;
                        blob_add(&e->picture, m + 8, len - 8);
                        touch(p, from);
                    }
                }
            } else if (m[0] == 1 && m[1] < SLOTS && m[1] != fb.slot && number == fb.number) {
                char text[BYTES];
                take_text(text, m + 8, len - 8);
                if (strcmp(text, fb.texts[m[1]])) { snprintf(fb.texts[m[1]], BYTES, "%s", text); show_text(m[1]); }
            }
        }
    }
}

/* our text and picture where they belong, at most seven times a second; everything again every second, for who came late */
static void pass_on(void)
{
    double t = now_s();
    int r = role(NULL);
    bool again = fb.open && t >= fb.again_at;
    if ((!fb.changed || t < fb.send_at) && !again) return;
    bool changed = fb.changed;
    fb.changed = false;
    fb.send_at = t + 0.15;
    fb.again_at = t + 1.0;
    if (r == 2) {
        send_part(0, 1, (uint8_t)fb.slot, (uint8_t)(fb.want | fb.also << 1), fb.mine, strlen(fb.mine));
        return;
    }
    pause* p = book(fb.number);
    if (p && fb.slot < SLOTS) {
        entry* e = &p->who[fb.slot];
        if (changed && (strcmp(e->text, fb.mine) || e->want != fb.want || e->also != fb.also)) {
            snprintf(e->text, sizeof e->text, "%s", fb.mine);
            e->want = fb.want; e->also = fb.also;
            touch(p, fb.slot);
        }
    }
    if (r == 1 && fb.open)
        for (uint32_t s = 0; s < SLOTS; s++) if (fb.texts[s][0] || changed || again) send_part(-1, 1, (uint8_t)s, 0, fb.texts[s], strlen(fb.texts[s]));
}

/* ------------------------------------------------------------------ the picture */

static void jpg_bytes(void* user, void* data, int size) { blob_add((blob*)user, data, (size_t)size); }

/* our picture to everybody: the small one as soon as the window is open, the large one right behind it */
static void send_pictures(void)
{
    int r = role(NULL);
    if (!fb.open || fb.picture_sent == 2 || fb.slot >= SLOTS || !r || !fb.shot.len || !fb.seen) return;
    int32_t to = r == 1 ? -1 : 0;
    if (!fb.picture_sent) {
        int w = fb.seen_w < SMALL ? fb.seen_w : SMALL, h = fb.seen_h * w / fb.seen_w;
        size_t row = ((size_t)fb.seen_w * 3 + 3) & ~(size_t)3;
        uint8_t* px = (uint8_t*)malloc((size_t)w * (size_t)(h ? h : 1) * 3);
        blob small = { 0 };
        for (int y = 0; px && y < h; y++)
            for (int x = 0; x < w; x++) {
                /* (2 by 2 of what it covers: enough at this size) */
                int x0 = x * fb.seen_w / w, y0 = y * fb.seen_h / h, x1 = (2 * x + 1) * fb.seen_w / (2 * w), y1 = (2 * y + 1) * fb.seen_h / (2 * h);
                for (int c = 0; c < 3; c++) px[(y * w + x) * 3 + c] = (uint8_t)((fb.seen[(size_t)y0 * row + (size_t)x0 * 3 + (size_t)(2 - c)] + fb.seen[(size_t)y0 * row + (size_t)x1 * 3 + (size_t)(2 - c)] + fb.seen[(size_t)y1 * row + (size_t)x0 * 3 + (size_t)(2 - c)] + fb.seen[(size_t)y1 * row + (size_t)x1 * 3 + (size_t)(2 - c)] + 2) / 4);
            }
        if (px && h) stbi_write_jpg_to_func(jpg_bytes, &small, w, h, 3, px, 72);
        free(px);
        if (small.len) send_part(to, 3, (uint8_t)fb.slot, 0, small.data, small.len);
        blob_free(&small);
        fb.picture_sent = 1;
    } else if (now_s() - fb.opened > 0.3) { fb.picture_sent = 2; send_part(to, 4, (uint8_t)fb.slot, 0, fb.shot.data, fb.shot.len); }
}

static void take_picture(sg_view* view, uint32_t w, uint32_t h)
{
    fb.shot.len = 0;
    free(fb.seen); fb.seen = NULL;
    if (!view || !w || !h) return;
    uint8_t* px = (uint8_t*)malloc((size_t)w * h * 4);
    if (!px) return;
    if (sg_view_read_pixels(view, px, (size_t)w * h * 4) == SG_OK) {
        bd_picture(px, w, h);              /* (what lies over the game belongs to it) */
        uint32_t ow = w > PICTURE ? PICTURE : w, oh = (uint32_t)((uint64_t)h * ow / w);
        uint8_t* small = (uint8_t*)malloc((size_t)ow * (oh ? oh : 1) * 3);
        if (small && oh) {
            for (uint32_t y = 0; y < oh; y++)
                for (uint32_t x = 0; x < ow; x++) {
                    /* every pixel it covers counts the same */
                    uint32_t x0 = (uint32_t)((uint64_t)x * w / ow), x1 = (uint32_t)((uint64_t)(x + 1) * w / ow), y0 = (uint32_t)((uint64_t)y * h / oh), y1 = (uint32_t)((uint64_t)(y + 1) * h / oh);
                    uint32_t sum[3] = { 0 }, n = 0;
                    for (uint32_t b = y0; b < (y1 > y0 ? y1 : y0 + 1); b++)
                        for (uint32_t a = x0; a < (x1 > x0 ? x1 : x0 + 1); a++, n++)
                            for (int c = 0; c < 3; c++) sum[c] += px[((size_t)b * w + a) * 4 + (size_t)c];
                    for (int c = 0; c < 3; c++) small[((size_t)y * ow + x) * 3 + (size_t)c] = (uint8_t)(sum[c] / n);
                }
            size_t row = ((size_t)ow * 3 + 3) & ~(size_t)3;
            fb.seen = (uint8_t*)calloc(oh, row);
            if (fb.seen) {
                fb.seen_w = (int)ow; fb.seen_h = (int)oh;
                for (uint32_t y = 0; y < oh; y++)
                    for (uint32_t x = 0; x < ow; x++)
                        for (int c = 0; c < 3; c++) fb.seen[y * row + (size_t)x * 3 + (size_t)c] = small[((size_t)y * ow + x) * 3 + (size_t)(2 - c)];
            }
            for (int q = 88; q >= 40; q -= 16) {       /* (a message holds a megabyte) */
                fb.shot.len = 0;
                stbi_write_jpg_to_func(jpg_bytes, &fb.shot, (int)ow, (int)oh, 3, small, q);
                if (fb.shot.len < 900000) break;
            }
        }
        free(small);
    } else say("[warn] feedback: no picture: %s\n", sg_last_error());
    free(px);
}

/* ------------------------------------------------------------------ the text fields */

static void in_folder(const wchar_t* name, wchar_t out[1300]) { _snwprintf(out, 1300, L"%ls\\%ls", fb.dir, name); out[1299] = 0; }
char* fb_read(const wchar_t* name, size_t* n)
{
    wchar_t p[1300];
    blob b = { 0 };
    in_folder(name, p);
    if (!fb.dir[0] || !read_file(p, &b)) { blob_free(&b); return NULL; }
    *n = b.len;
    return (char*)b.data;
}
bool fb_write(const wchar_t* name, const void* bytes, size_t n)
{
    wchar_t p[1300];
    if (!fb.dir[0]) return false;
    CreateDirectoryW(fb.dir, NULL);
    in_folder(name, p);
    return write_file(p, bytes, n);
}
bool fb_path(const wchar_t* name, wchar_t out[1300])
{
    if (!fb.dir[0]) return false;
    CreateDirectoryW(fb.dir, NULL);
    in_folder(name, out);
    return true;
}
FILETIME fb_when(const wchar_t* name)
{
    wchar_t p[1300];
    WIN32_FILE_ATTRIBUTE_DATA a;
    FILETIME none = { 0, 0 };
    in_folder(name, p);
    return fb.dir[0] && GetFileAttributesExW(p, GetFileExInfoStandard, &a) ? a.ftLastWriteTime : none;
}
const wchar_t* fb_face(void) { return fb.face[0] ? fb.face : L"Segoe UI"; }
const wchar_t* fb_face_of(int kind) { return kind && fb.faces[kind - 1][0] ? fb.faces[kind - 1] : fb_face(); }
uint8_t* fb_shot(sg_view* view, uint32_t width, uint32_t height, size_t* n)
{
    blob keep = fb.shot;
    memset(&fb.shot, 0, sizeof fb.shot);
    take_picture(view, width, height);
    uint8_t* p = fb.shot.data;
    *n = p ? fb.shot.len : 0;
    fb.shot = keep;
    return p;
}

static void press(int which) { sg_input_key(fb.game, 240u + (uint32_t)which, 1); fb.key_up[which] = 3; }

static void read_mine(void)
{
    HWND e = fb.slot < SLOTS ? fb.edit[fb.slot] : NULL;
    if (!e) return;
    int n = GetWindowTextLengthW(e);
    wchar_t* w = (wchar_t*)malloc(((size_t)n + 1) * sizeof *w);
    char* u = (char*)malloc(((size_t)n + 1) * 4);
    if (w && u) {
        GetWindowTextW(e, w, n + 1);
        int k = WideCharToMultiByte(CP_UTF8, 0, w, -1, u, (n + 1) * 4, NULL, NULL);
        take_text(fb.mine, u, k > 0 ? (size_t)k - 1 : 0);
        snprintf(fb.texts[fb.slot], BYTES, "%s", fb.mine);
        fb.changed = true;
    }
    free(w); free(u);
}

static LRESULT CALLBACK edit_proc(HWND h, UINT msg, WPARAM wp, LPARAM lp)
{
    if (msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN) {
        if (wp == VK_F6 || wp == VK_ESCAPE) { if (!(lp & (1 << 30))) press(1); return 0; }
        if (wp == 'A' && (GetKeyState(VK_CONTROL) & 0x8000)) { SendMessageW(h, EM_SETSEL, 0, -1); return 0; }
    }
    if (msg == WM_CHAR && (wp == 27 || wp == 1 || wp == 127)) return 0;        /* Escape, Ctrl+A, Ctrl+Backspace leave no letter */
    return CallWindowProcW(fb.edit_proc, h, msg, wp, lp);
}

static LRESULT CALLBACK box_proc(HWND h, UINT msg, WPARAM wp, LPARAM lp)
{
    switch (msg) {
    case WM_ERASEBKGND: { RECT r; GetClientRect(h, &r); FillRect((HDC)wp, &r, fb.back); return 1; }
    case WM_CTLCOLOREDIT: case WM_CTLCOLORSTATIC:
        SetTextColor((HDC)wp, fb.ink); SetBkColor((HDC)wp, fb.paper);
        return (LRESULT)fb.back;
    case WM_COMMAND:
        if (HIWORD(wp) == EN_CHANGE && !fb.filling && fb.slot < SLOTS && (HWND)lp == fb.edit[fb.slot]) read_mine();
        return 0;
    case WM_CLOSE: return 0;
    }
    return DefWindowProcW(h, msg, wp, lp);
}

/* the picture that goes along: small beside its switch, large when the game says so. Nothing in it can be clicked, the pointer goes through to the game */
static LRESULT CALLBACK look_proc(HWND h, UINT msg, WPARAM wp, LPARAM lp)
{
    if (msg == WM_NCHITTEST) return HTTRANSPARENT;
    if (msg == WM_ERASEBKGND) return 1;
    if (msg == WM_CLOSE) return 0;
    if (msg != WM_PAINT) return DefWindowProcW(h, msg, wp, lp);
    PAINTSTRUCT p;
    RECT r;
    HDC to = BeginPaint(h, &p), dc = CreateCompatibleDC(to);
    GetClientRect(h, &r);
    int k = (int)GetWindowLongPtrW(h, GWLP_USERDATA);
    IPicture* other = k > 0 && fb.theirs[k - 1].number == fb.number ? fb.theirs[k - 1].picture : NULL;
    int size = !k ? (fb.seen ? 3 : 0) : other ? fb.theirs[k - 1].size : 0;
    if (size && fb.ready[k].bm && fb.ready[k].w == r.right && fb.ready[k].h == r.bottom && fb.ready[k].size == size && fb.ready[k].number == fb.number) {
        HGDIOBJ had = SelectObject(dc, fb.ready[k].bm);
        BitBlt(to, 0, 0, r.right, r.bottom, dc, 0, 0, SRCCOPY);
        SelectObject(dc, had);
        DeleteDC(dc);
        EndPaint(h, &p);
        return 0;
    }
    HBITMAP bm = CreateCompatibleBitmap(to, r.right, r.bottom);
    HGDIOBJ had = SelectObject(dc, bm);
    if (!k && fb.seen) {
        BITMAPINFO b = { .bmiHeader = { .biSize = sizeof(BITMAPINFOHEADER), .biWidth = fb.seen_w, .biHeight = -fb.seen_h, .biPlanes = 1, .biBitCount = 24, .biCompression = BI_RGB } };
        SetStretchBltMode(dc, HALFTONE);
        SetBrushOrgEx(dc, 0, 0, NULL);
        StretchDIBits(dc, 0, 0, r.right, r.bottom, 0, 0, fb.seen_w, fb.seen_h, fb.seen, &b, DIB_RGB_COLORS, SRCCOPY);
    } else {
        FillRect(dc, &r, fb.back);
        OLE_XSIZE_HIMETRIC pw = 0;
        OLE_YSIZE_HIMETRIC ph = 0;
        if (other) { IPicture_get_Width(other, &pw); IPicture_get_Height(other, &ph); }
        if (pw > 0 && ph > 0) {
            /* (their window may have another shape: all of it, in the middle) */
            int w = r.right, v = (int)((double)w * ph / pw);
            if (v > r.bottom) { v = r.bottom; w = (int)((double)v * pw / ph); }
            SetStretchBltMode(dc, HALFTONE);
            IPicture_Render(other, dc, (r.right - w) / 2, (r.bottom - v) / 2, w, v, 0, ph, pw, -ph, NULL);
        } else if (k > 0 && fb.font) {
            char name[64] = "", s[160];
            wchar_t line[160];
            RECT q = r, need = r;
            name_of((uint32_t)k - 1, name, sizeof name);
            snprintf(s, sizeof s, now_s() - fb.opened < 20 ? "%s's picture is coming..." : "No picture from %s", name);
            wide(s, line, 160);
            HFONT f = CreateFontW(-(r.bottom / 6 > 22 ? 22 : r.bottom / 6 < 10 ? 10 : r.bottom / 6), 0, 0, 0, FW_NORMAL, 0, 0, 0, DEFAULT_CHARSET, OUT_TT_PRECIS, 0, CLEARTYPE_QUALITY, 0, L"Segoe UI");
            HGDIOBJ was = SelectObject(dc, f);
            SetBkMode(dc, TRANSPARENT);
            SetTextColor(dc, fb.ink);
            InflateRect(&q, -4, 0);
            need = q;
            DrawTextW(dc, line, -1, &need, DT_CALCRECT | DT_WORDBREAK | DT_NOPREFIX | DT_CENTER);
            q.top = (r.bottom - (need.bottom - need.top)) / 2;
            DrawTextW(dc, line, -1, &q, DT_WORDBREAK | DT_NOPREFIX | DT_CENTER);
            SelectObject(dc, was);
            DeleteObject(f);
        }
    }
    BitBlt(to, 0, 0, r.right, r.bottom, dc, 0, 0, SRCCOPY);
    SelectObject(dc, had);
    DeleteDC(dc);
    forget_ready(k);
    if (size) { fb.ready[k].bm = bm; fb.ready[k].w = r.right; fb.ready[k].h = r.bottom; fb.ready[k].size = size; fb.ready[k].number = fb.number; } else DeleteObject(bm);
    EndPaint(h, &p);
    return 0;
}

static void place_look(int k, POINT at, RECT c)
{
    const float* r = fb.look_at[k];
    int x = at.x + (int)(r[0] * (float)c.right), y = at.y + (int)(r[1] * (float)c.bottom), w = (int)(r[2] * (float)c.right), h = (int)(r[3] * (float)c.bottom);
    if (w < 8 || h < 8 || (!k && !fb.seen) || k == 1 + (int)fb.slot) { if (fb.look[k]) DestroyWindow(fb.look[k]); fb.look[k] = NULL; forget_ready(k); return; }
    if (!fb.look[k]) {
        fb.look[k] = CreateWindowExW(WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE, L"SgpuFeedbackPicture", L"", WS_POPUP, x, y, w, h, fb.hwnd, NULL, GetModuleHandleW(NULL), NULL);
        if (!fb.look[k]) return;
        SetWindowLongPtrW(fb.look[k], GWLP_USERDATA, k);
        SetLayeredWindowAttributes(fb.look[k], 0, 255, LWA_ALPHA);
    }
    RECT now;
    GetWindowRect(fb.look[k], &now);
    if (IsWindowVisible(fb.look[k]) && now.left == x && now.top == y && now.right - now.left == w && now.bottom - now.top == h) return;
    /* (over the text fields) */
    SetWindowPos(fb.look[k], HWND_TOP, x, y, w, h, SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_NOOWNERZORDER);
    InvalidateRect(fb.look[k], NULL, FALSE);
}

static void show_text(uint32_t slot)
{
    if (slot >= SLOTS || !fb.edit[slot]) return;
    size_t n = strlen(fb.texts[slot]);
    wchar_t* w = (wchar_t*)malloc((n * 2 + 1) * sizeof *w);
    wchar_t* t = (wchar_t*)malloc((n + 1) * sizeof *t);
    if (w && t) {
        wide(fb.texts[slot], t, (int)n + 1);
        size_t k = 0;
        for (wchar_t* p = t; *p; p++) { if (*p == L'\n') w[k++] = L'\r'; w[k++] = *p; }
        w[k] = 0;
        fb.filling = true;
        SetWindowTextW(fb.edit[slot], w);
        SendMessageW(fb.edit[slot], EM_SETSEL, k, k);
        SendMessageW(fb.edit[slot], EM_SCROLLCARET, 0, 0);
        fb.filling = false;
    }
    free(w); free(t);
}

static void hide_fields(void)
{
    for (int s = 0; s < SLOTS; s++) {
        if (fb.box[s]) DestroyWindow(fb.box[s]);
        fb.box[s] = fb.edit[s] = NULL;
        memset(fb.rect[s], 0, sizeof fb.rect[s]);
    }
    for (int k = 0; k <= SLOTS; k++) { if (fb.look[k]) DestroyWindow(fb.look[k]); fb.look[k] = NULL; forget_ready(k); }
    memset(fb.look_at, 0, sizeof fb.look_at);
}

/* over the game's window, where the game drew their frames: they move along with it */
static void place_fields(void)
{
    if (!fb.hwnd || !fb.open) return;
    RECT c;
    POINT at = { 0, 0 };
    GetClientRect(fb.hwnd, &c);
    ClientToScreen(fb.hwnd, &at);
    int px = (int)(c.bottom * 0.0255f);
    if (px < 13) px = 13;
    if (px != fb.font_px) {
        if (fb.font) DeleteObject(fb.font);
        fb.font_px = px;
        fb.font = CreateFontW(-px, 0, 0, 0, FW_NORMAL, 0, 0, 0, DEFAULT_CHARSET, OUT_TT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY, DEFAULT_PITCH, fb.face);
        for (int s = 0; s < SLOTS; s++) if (fb.edit[s]) SendMessageW(fb.edit[s], WM_SETFONT, (WPARAM)fb.font, TRUE);
    }
    for (uint32_t s = 0; s < SLOTS; s++) {
        const float* r = fb.rect[s];
        int x = at.x + (int)(r[0] * (float)c.right), y = at.y + (int)(r[1] * (float)c.bottom), w = (int)(r[2] * (float)c.right), h = (int)(r[3] * (float)c.bottom);
        if (w < 8 || h < 8) { if (fb.box[s]) { DestroyWindow(fb.box[s]); fb.box[s] = fb.edit[s] = NULL; } continue; }
        bool fresh = !fb.box[s];
        if (fresh) {
            fb.box[s] = CreateWindowExW(WS_EX_TOOLWINDOW, L"SgpuFeedback", L"Feedback", WS_POPUP | WS_CLIPCHILDREN, x, y, w, h, fb.hwnd, NULL, GetModuleHandleW(NULL), NULL);
            if (!fb.box[s]) { say("[warn] feedback: no text field (%lu)\n", GetLastError()); continue; }
            fb.edit[s] = CreateWindowExW(0, L"EDIT", L"", WS_CHILD | WS_VISIBLE | ES_MULTILINE | ES_AUTOVSCROLL | ES_WANTRETURN, 0, 0, w, h, fb.box[s], NULL, GetModuleHandleW(NULL), NULL);
            fb.edit_proc = (WNDPROC)SetWindowLongPtrW(fb.edit[s], GWLP_WNDPROC, (LONG_PTR)edit_proc);
            SendMessageW(fb.edit[s], WM_SETFONT, (WPARAM)fb.font, FALSE);
            SendMessageW(fb.edit[s], EM_SETLIMITTEXT, LETTERS, 0);
            show_text(s);
        }
        RECT now;
        GetWindowRect(fb.box[s], &now);
        if (fresh || now.left != x || now.top != y || now.right - now.left != w || now.bottom - now.top != h) {
            SetWindowPos(fb.box[s], NULL, x, y, w, h, SWP_NOACTIVATE | SWP_NOZORDER | SWP_SHOWWINDOW);
            MoveWindow(fb.edit[s], 0, 0, w, h, TRUE);
        }
        BOOL locked = (fb.flags[s] & 1) == 0 || (fb.flags[s] & 2) != 0;
        if (((GetWindowLongW(fb.edit[s], GWL_STYLE) & ES_READONLY) != 0) != (locked != 0)) SendMessageW(fb.edit[s], EM_SETREADONLY, (WPARAM)locked, 0);
        /* (somebody else may have opened the window while this player is in another program: then the keyboard stays there) */
        if (fresh && (fb.flags[s] & 1) && GetForegroundWindow() == fb.hwnd) SetFocus(fb.edit[s]);
    }
    for (int k = 0; k <= SLOTS; k++) place_look(k, at, c);
}

bool fb_key(UINT msg, WPARAM wp, LPARAM lp)
{
    if (!fb.on || !fb.open) return false;
    if (msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN) {
        if (wp == VK_F4 && (GetKeyState(VK_MENU) & 0x8000)) return false;
        if (wp == VK_F6 || wp == VK_ESCAPE) { if (!(lp & (1 << 30))) press(1); return true; }
        fb_refocus();
        return true;
    }
    if (msg == WM_CHAR) { if (fb.slot < SLOTS && fb.edit[fb.slot] && wp >= 32) PostMessageW(fb.edit[fb.slot], WM_CHAR, wp, lp); return true; }
    return msg == WM_KEYUP || msg == WM_SYSKEYUP ? wp != VK_F6 : false;
}

void fb_refocus(void) { if (fb.on && fb.open && fb.slot < SLOTS && fb.edit[fb.slot]) SetFocus(fb.edit[fb.slot]); }

/* ------------------------------------------------------------------ events and frames */

static void open_window(const sg_event* e, sg_view* view, uint32_t w, uint32_t h)
{
    /* (a machine that guessed the pause and was put right by the host may open the same one twice: nothing written is lost) */
    bool again = fb.begun && fb.number == e->a && fb.slot == e->b;
    if (fb.open) hide_fields();
    fb.open = fb.begun = true;
    fb.number = e->a;
    fb.slot = e->b;
    fb.want = e->c != 0;
    fb.changed = true;
    fb.send_at = fb.again_at = 0;
    if (again) { press(0); return; }
    fb.mine[0] = 0;
    memset(fb.texts, 0, sizeof fb.texts);
    memset(fb.lines, 0, sizeof fb.lines);
    fb.picture_sent = 0;
    fb.also = false;
    fb.opened = now_s();
    fb.script_frame = 0;
    take_picture(view, w, h);           /* always: the switch may be turned on later */
    if (role(NULL) != 2) {
        pause* p = begin(fb.number);
        if (p) {
            p->players = player_count();
            bd_where(p->where, sizeof p->where);
            for (uint32_t s = 0; s < SLOTS; s++) name_of(s, p->who[s].name, sizeof p->who[s].name);
            if (fb.slot < SLOTS) { entry* me = &p->who[fb.slot]; me->want = fb.want; me->picture.len = 0; blob_add(&me->picture, fb.shot.data ? fb.shot.data : (const uint8_t*)"", fb.shot.len); }
            /* (a guest whose window was faster than ours) */
            for (uint32_t s = 0; s < SLOTS; s++) if (s != fb.slot && fb.theirs[s].number == fb.number && fb.theirs[s].jpg.len) { p->who[s].picture.len = 0; blob_add(&p->who[s].picture, fb.theirs[s].jpg.data, fb.theirs[s].jpg.len); }
        }
    }
    { SYSTEMTIME st; GetLocalTime(&st); say("[info] feedback: open (%u), picture %u bytes, %02d:%02d:%02d\n", fb.number, (unsigned)fb.shot.len, st.wHour, st.wMinute, st.wSecond); }
    press(0);
}

void fb_event(const sg_event* e, sg_view* view, uint32_t width, uint32_t height)
{
    if (!fb.on) return;
    if (e->type == 1140u) open_window(e, view, width, height);
    else if (e->type == 1141u) {
        uint32_t line = e->a >> 16, at = e->a & 0xFFFF;
        if (line >= LINES || at + 20 >= LINE) return;
        char* t = fb.lines[line] + at;
        for (int i = 0; i < 4; i++) { t[i] = (char)(e->b >> (8 * i)); t[4 + i] = (char)(e->c >> (8 * i)); }
        const float f[4] = { e->x, e->y, e->z, e->w };
        for (int k = 0; k < 4; k++) for (int i = 0; i < 3; i++) t[8 + k * 3 + i] = (char)((uint32_t)f[k] >> (8 * i));
    }
    else if (e->type == 1142u) {
        pause* p = role(NULL) != 2 ? book(fb.number) : NULL;
        if (!p) return;
        memcpy(p->lines, fb.lines, sizeof p->lines);
        p->line_count = e->a < LINES ? e->a : LINES;
        for (int w = 0; w < SLOTS; w++) if (!blank(p->who[w].text) || only_tuned(p, w)) { touch(p, (uint32_t)w); break; }
    }
    else if (e->type == 1143u && e->a < SLOTS) {
        fb.rect[e->a][0] = e->x; fb.rect[e->a][1] = e->y; fb.rect[e->a][2] = e->z; fb.rect[e->a][3] = e->w;
        fb.flags[e->a] = e->b;
    }
    else if (e->type == 1148u || (e->type == 1149u && e->a < SLOTS)) { float* r = fb.look_at[e->type == 1148u ? 0 : 1 + e->a]; r[0] = e->x; r[1] = e->y; r[2] = e->z; r[3] = e->w; }
    else if (e->type == 1144u) { if (fb.want != (e->a != 0) || fb.also != (e->b != 0)) { fb.want = e->a != 0; fb.also = e->b != 0; fb.changed = true; } }
    else if (e->type == 1146u && fb.open) {
        pause* p = role(NULL) != 2 ? book(fb.number) : NULL;
        fb.mine[0] = 0;
        for (uint32_t s = 0; s < SLOTS; s++) if (s == fb.slot || e->a == 1) { fb.texts[s][0] = 0; show_text(s); }
        if (p && e->a == 1) { p->thrown = true; for (int w = 0; w < SLOTS; w++) if (p->who[w].text[0]) { p->who[w].text[0] = 0; touch(p, (uint32_t)w); } }
        fb.changed = true; fb.send_at = 0;
        pass_on();
        for (uint32_t n = 0; n < fb.pause_count; n++) if (fb.pauses[n]->dirty) fb.pauses[n]->write_at = 0;
    }
    else if (e->type == 1147u && fb.open && e->a < SLOTS && e->b < 3) {
        pause* p = role(NULL) != 2 ? book(fb.number) : NULL;
        int w = (int)e->b - 1;
        if (p && p->who[e->a].weight != w) { p->who[e->a].weight = w; if (!blank(p->who[e->a].text)) touch(p, e->a); }
    }
    else if (e->type == 1145u && fb.open) {
        if (fb.hwnd) read_mine();
        fb.changed = true; fb.send_at = 0;
        pass_on();                      /* the last letters */
        fb.open = false;
        bool had = fb.hwnd && fb.slot < SLOTS && fb.edit[fb.slot] && GetFocus() == fb.edit[fb.slot];
        hide_fields();
        if (had) SetFocus(fb.hwnd);
        /* (a guest's last letters may come a moment later: they are written then) */
        for (uint32_t n = 0; n < fb.pause_count; n++) { fb.pauses[n]->held = false; if (fb.pauses[n]->dirty) fb.pauses[n]->write_at = 0; }
        { SYSTEMTIME st; GetLocalTime(&st); say("[info] feedback: closed (%u), %02d:%02d:%02d\n", fb.number, st.wHour, st.wMinute, st.wSecond); }
    }
}

/* SGPU_FEEDBACK_SCRIPT: what a headless player types */
static void run_script(void)
{
    if (!fb.script || !fb.open) return;
    fb.script_frame++;
    for (const char* s = fb.script; s && *s; ) {
        const char* end = strchr(s, '|');
        size_t n = end ? (size_t)(end - s) : strlen(s);
        const char* colon = memchr(s, ':', n);
        if (colon && (uint32_t)atoi(s) == fb.script_frame) {
            char t[BYTES];
            size_t k = 0;
            for (const char* p = colon + 1; p < s + n && k < BYTES - 1; p++) {
                if (*p == '\\' && p + 1 < s + n && p[1] == 'n') { t[k++] = '\n'; p++; }
                else t[k++] = *p;
            }
            if (k == 4 && !memcmp(t, "DONE", 4)) press(1);
            else { take_text(fb.mine, t, k); if (fb.slot < SLOTS) snprintf(fb.texts[fb.slot], BYTES, "%s", fb.mine); fb.changed = true; }
        }
        s = end ? end + 1 : NULL;
    }
}

void fb_frame(void)
{
    if (!fb.on) return;
    for (int k = 0; k < 2; k++) if (fb.key_up[k] && --fb.key_up[k] == 0) sg_input_key(fb.game, 240u + (uint32_t)k, 0);
    run_script();
    bool filled = fb.open && !blank(fb.mine);
    if (filled != fb.filled) { fb.filled = filled; signal_set(fb.game, 242u, filled); }
    pass_on();
    send_pictures();
    place_fields();
    double t = now_s();
    for (uint32_t n = 0; n < fb.pause_count; n++) {
        if (!fb.pauses[n]->dirty || fb.pauses[n]->held || t < fb.pauses[n]->write_at) continue;
        if (!write_pauses()) {
            /* (an editor holds it, or the disk is full: again in a second, nothing is forgotten) */
            for (uint32_t k = 0; k < fb.pause_count; k++) fb.pauses[k]->write_at = t + 1.0;
            say("[warn] feedback: the file can't be written yet (%lu)\n", GetLastError());
        }
        break;
    }
}

void fb_stop(void)
{
    if (!fb.on) return;
    if (fb.open && fb.hwnd) read_mine();
    if (fb.open) { fb.changed = true; fb.send_at = 0; pass_on(); }
    bool dirty = false;
    for (uint32_t n = 0; n < fb.pause_count; n++) dirty = dirty || (fb.pauses[n]->dirty && !fb.pauses[n]->held);
    if (dirty) write_pauses();
    hide_fields();
    fb.on = false;
}

/* ------------------------------------------------------------------ settings */

static COLORREF color_of(const char* key, COLORREF other)
{
    char v[32];
    unsigned rgb;
    if (!sg_game_project_value(fb.game, key, v, sizeof v) || v[0] != '#' || sscanf(v + 1, "%6x", &rgb) != 1) return other;
    return RGB(rgb >> 16 & 255, rgb >> 8 & 255, rgb & 255);
}

/* the newest of the game's own files: which state of it this is */
static void find_version(void)
{
    static const wchar_t* where[] = { L"Code\\*.gs", L"project.json" };
    FILETIME best = { 0 };
    for (int i = 0; i < 2; i++) {
        wchar_t path[1200];
        WIN32_FIND_DATAW d;
        _snwprintf(path, 1200, L"%ls\\%ls", fb.project, where[i]); path[1199] = 0;
        HANDLE h = FindFirstFileW(path, &d);
        if (h == INVALID_HANDLE_VALUE) continue;
        do if (CompareFileTime(&d.ftLastWriteTime, &best) > 0) best = d.ftLastWriteTime; while (FindNextFileW(h, &d));
        FindClose(h);
    }
    SYSTEMTIME u, t = { 0 };
    FileTimeToSystemTime(&best, &u);
    SystemTimeToTzSpecificLocalTime(NULL, &u, &t);
    snprintf(fb.version, sizeof fb.version, "%s, its files of %04d-%02d-%02d %02d:%02d", sg_game_name(fb.game), t.wYear, t.wMonth, t.wDay, t.wHour, t.wMinute);
}

void fb_init(sg_game* game, HWND hwnd, const char* project_dir)
{
    memset(&fb, 0, sizeof fb);
    fb.game = game;
    fb.hwnd = hwnd;
    const char* test = getenv("SGPU_FEEDBACK_DIR");
    if (!hwnd && !(test && test[0])) return;
    wide(project_dir, fb.project, 1024);
    size_t pn = wcslen(fb.project);
    if (pn > 5 && !_wcsicmp(fb.project + pn - 5, L".json")) {      /* (a project may be named by its file) */
        wchar_t* cut = wcsrchr(fb.project, L'\\');
        wchar_t* other = wcsrchr(fb.project, L'/');
        if (other > cut) cut = other;
        if (cut) *cut = 0; else wcscpy(fb.project, L".");
    }
    char v[600];
    if (test && test[0]) wide(test, fb.dir, 1024);
    else {
        wchar_t desk[700] = L"", name[300], raw[1024];
        PWSTR w = NULL;
        static const GUID desktop = { 0xB4BFCC3A, 0xDB2C, 0x424C, { 0xB0, 0x29, 0x7F, 0xE9, 0x9A, 0x87, 0xC6, 0x41 } };
        if (SUCCEEDED(SHGetKnownFolderPath(&desktop, 0, NULL, &w)) && w) { wcsncpy(desk, w, 699); CoTaskMemFree(w); }
        else ExpandEnvironmentStringsW(L"%USERPROFILE%\\Desktop", desk, 700);
        if (sg_game_project_value(game, "sgpu.feedback.dir", v, sizeof v) && v[0]) { wide(v, raw, 1024); ExpandEnvironmentStringsW(raw, fb.dir, 1024); }
        else {
            char title[200];
            /* (what stands behind a comma names a version, "Game, test 3": they all write into one folder) */
            snprintf(title, sizeof title, "%.*s feedback", (int)strcspn(sg_game_name(game), ","), sg_game_name(game));
            for (char* c = title; *c; c++) if (strchr("<>:\"/\\|?*", *c)) *c = '-';
            wide(title, name, 300);
            _snwprintf(fb.dir, 1024, L"%ls\\%ls", desk, name); fb.dir[1023] = 0;
        }
    }
    SYSTEMTIME t;
    GetLocalTime(&t);
    snprintf(fb.session, sizeof fb.session, "%04d%02d%02d-%02d%02d%02d-%04lx", t.wYear, t.wMonth, t.wDay, t.wHour, t.wMinute, t.wSecond, GetCurrentProcessId() & 0xFFFF);
    find_version();
    static wchar_t script[8192];
    static char script8[24576];
    DWORD sn = GetEnvironmentVariableW(L"SGPU_FEEDBACK_SCRIPT", script, 8192);       /* (getenv would lose letters) */
    if (sn && sn < 8192 && WideCharToMultiByte(CP_UTF8, 0, script, -1, script8, sizeof script8, NULL, NULL)) fb.script = script8;
    if (hwnd) {
        fb.ink = color_of("sgpu.feedback.color", RGB(237, 231, 206));
        fb.paper = color_of("sgpu.feedback.back", RGB(6, 17, 25));
        fb.back = CreateSolidBrush(fb.paper);
        wcscpy(fb.face, L"Segoe UI");
        if (sg_game_project_value(game, "sgpu.feedback.font", v, sizeof v) && v[0]) {
            wchar_t rel[600], path[1700];
            wide(v, rel, 600);
            _snwprintf(path, 1700, L"%ls\\%ls", fb.project, rel); path[1699] = 0;
            if (AddFontResourceExW(path, FR_PRIVATE, NULL) && sg_game_project_value(game, "sgpu.feedback.face", v, sizeof v) && v[0]) wide(v, fb.face, 64);
        }
        static const char* const more[2][2] = { { "sgpu.feedback.boldFont", "sgpu.feedback.boldFace" }, { "sgpu.feedback.headFont", "sgpu.feedback.headFace" } };
        for (int k = 0; k < 2; k++) if (sg_game_project_value(game, more[k][0], v, sizeof v) && v[0]) {
            wchar_t rel[600], path[1700];
            wide(v, rel, 600);
            _snwprintf(path, 1700, L"%ls\\%ls", fb.project, rel); path[1699] = 0;
            if (AddFontResourceExW(path, FR_PRIVATE, NULL) && sg_game_project_value(game, more[k][1], v, sizeof v) && v[0]) wide(v, fb.faces[k], 64);
        }
        WNDCLASSW c = { .lpfnWndProc = box_proc, .hInstance = GetModuleHandleW(NULL), .lpszClassName = L"SgpuFeedback", .hCursor = LoadCursorW(NULL, (LPCWSTR)IDC_ARROW) };
        RegisterClassW(&c);
        c.lpfnWndProc = look_proc; c.lpszClassName = L"SgpuFeedbackPicture";
        RegisterClassW(&c);
    }
    fb.on = true;
}
