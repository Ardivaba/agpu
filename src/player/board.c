/* board.c — a board of tasks in the game: what is in progress, what waits for the players' word, what is done.
 *
 * Three files on the host's PC, beside feedback.json, each written by one side only (so nobody writes over anybody):
 *   board.json    by whoever keeps the tasks: { "tasks": [ { "id", "title", "text", "who", "chat", "priority": "low|normal|high",
 *                 "state": "progress|review|done", "round": 1, "note": id of the feedback entry it came from, or null } ],
 *                 "people": { "ada": { "name": "Ada", "players": ["Ada92"] } } }: who a "who" is, and what they are called in the game (for their colour)
 *   answers.json  by the game: { "answers": [ { "task", "round", "player", "verdict": "good|change", "text", "picture", "time" } ] }
 *   removed.json  by the game: { "removed": [ "task", ... ] }: finished tasks somebody took off the board, for everybody and for good. (A file of its own:
 *                 an older program writes answers.json anew and would lose a list in there.)
 * And a talk with whoever keeps the tasks:
 *   chat.json     by them: { "messages": [ { "id", "from", "text", "time": "2026-12-26 15:20:11" } ] }, the newest last
 *   said.json     by the game: { "said": [ { "id", "player", "text", "time" } ], "seen": the id of the last message that was on a screen }
 * And what has come new, by whoever brings the updates:
 *   changelog.json  { "changes": [ { "id", "time", "version", "how": "running|restart", "items": [ "..." ] } ] }, the newest first
 *                 (kept by each player on their own PC, beside the saves: news.txt, the id of the newest one they have seen)
 * A task in review is finished when everybody who is in the game at that moment has found it good and nobody wants it changed: then it stands in the third
 * column at once, before board.json says so, and in answers.json under "finished": [ { "task", "round" } ]. Who comes in later turns nothing back. Alone one's
 * own word is enough, and can be changed and taken back as long as it isn't finished.
 * "review" in a task or a question names who decides it: a key of "people", or "both" (as when it isn't there). Then their word alone finishes it or sends it back, and it
 * waits when they aren't in the game; whoever else says something is heard, but it neither holds it up nor finishes it.
 * One answer for each player and round of a task; whoever thinks again replaces their own. A task that comes back into review
 * after changes has the next round: the old answers stay on record, but both can answer anew.
 *
 * All look at ONE page: whoever opens a task or a question, goes back, scrolls or takes a picture large does it for everybody. The host puts
 * the clicks in order, the last one counts; who comes later lands on the page the others are on. The board has the same proportions on every
 * screen, so everybody has the same thing in the same place, and the others' pointers (pointers.c) point at it. One's own stays what one
 * answers and writes: when somebody else turns the page the words are kept, and the field is there again when one is back on that page.
 *
 * The host reads board.json when the board opens and whenever it changes while it is open, and sends everything to the guests
 * (sg_net_app_send); their answers and the pictures they ask for go the same way.
 *
 * The game: sgEmit( 1117, pause, done, waiting ) several times a second while the board is open: the number of the pause (another one:
 * opened anew), whether this player has closed it, and a bit for every player it still waits for; x: a bit for every player who has closed it.
 * 0 or silence: it is closed. Back to the game: key 241, this player has closed it (or opens it again); key 240, the host closes it for all
 * (offered to the host who has closed it and has waited for five seconds).
 * Everybody sees who wants to go on, and what lies under another player's pointer has an edge in that player's colour.
 *
 * The window is the program's own (GDI): a game's texts are fixed when it is compiled, these aren't.
 */
#define COBJMACROS
#include <math.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "board.h"
#include "feedback.h"
#include "owners.h"
#include "find.h"
#include "pointers.h"
#include "saves.h"
#include <ole2.h>
#include <olectl.h>
#include "../../third_party/cjson/cJSON.h"

#define TASKS 400
#define ANSWERS 1200
enum { PROGRESS, REVIEW, DONE };
enum { M_ALL = 1, M_ANSWER, M_SHOT, M_ASK, M_PICTURE, M_REMOVE, M_AFTER, M_REPLY, M_ASKQ, M_QPICTURE, M_PAGE, M_WRITES, M_CHAT, M_NEWS, M_SAY, M_CHANGES, M_ASKNEW };
typedef struct task { char id[48], title[160], text[1200], who[40], chat[24], note[72], after[200], time[24], review[40]; int state, prio, round, person; } task;
#define PEOPLE 8
typedef struct person { char key[40], name[40], players[4][40]; int called; } person;
#define QUESTIONS 60
#define REPLIES 400
#define OPTIONS 6
typedef struct question { char id[48], title[160], text[1600], picture[200], best[48], decided[600], who[40], review[40]; bool closed; int options; struct { char id[48], text[200], more[400]; } o[OPTIONS]; } question;
typedef struct reply { char question[48], player[40], option[48], text[1200], time[32]; } reply;
typedef struct answer { char task[48], player[40], text[2400], picture[200], time[32]; int round; bool good; } answer;
/* the page all look at. kind: 0 the columns and the talk, 3 what's new, 1 the task id, 2 the question id (from there back to the list if `list`),    scroll: the four columns in cards, an opened page in lines of 32/1080, the talk too, but from its end. closed: with the questions that are decided. (list: from before) */
typedef struct page { uint32_t pause; int kind, list, closed, large, scroll[6]; char id[48], who[40], find[64]; } page;       /* who: only this person's tasks, "" everybody's; find: only what fits this, typed on the columns */
#define TALK 400
typedef struct said { char id[48], from[40], text[2400], time[32]; bool game; } said;      /* game: a player's */
#define CHANGES 60
typedef struct change { char id[48], time[32], version[40], items[2400]; bool restart; } change;      /* items: a line each */
#define DRAFTS 24
enum { CAPS34, CAPS22, CAPS20, BOLD40, BOLD22, BOLD21, BOLD19, TEXT24, TEXT21, TEXT20, TEXT17, FONTS_ };
typedef struct draft { char of[52], option[48]; wchar_t text[1200]; bool open, sent; double used; } draft;     /* what was picked and written and not sent, for a task or a question ("?id"); open: the field was there when the page was turned; sent: on its way */
typedef struct area { RECT r; int what, n; } area;           /* what: 1 a task, 2 close, 3 back, 7 with a picture, 8 take off, 9 take all off, 10 a picture large (n: 0 before, 1 now), 11 small again, 12 the other one,
                                                              20 a question, 23 an answer, 24 the field, 25 send, 26 the decided ones, 27 the next one, 30 whose, 41 write to the taskmaster, 44 what's new, 42 forget the search, 43 its field */

static struct {
    sg_game* game;
    HWND     owner, w, edit;
    WNDPROC  edit_proc;
    uint32_t guess;
    uint32_t pause, waiting, pressed;   /* (bits, one a player: whom the game still waits for, who has closed it) */
    bool     done, shown, offer;        /* offer: the host may close it for all */
    double   done_at, pulsed;
    int      hit_t[TASKS], hit_q[QUESTIONS], hit_s[TALK];     /* how well each fits the search (0: it isn't shown) */
    int      over[8];                   /* what the others point at: 1 + what * 1000 + n, 0 nothing */
    double   told, looked;
    FILETIME stamp, asked;              /* when board.json and questions.json were written */
    task*    t; int tasks;
    person   who[PEOPLE]; int people;
    double   arrived;                   /* our answer reached the host: "Sent" for a moment */
    answer*  a; int answers;
    struct { char task[48]; int round; } fin[TASKS]; int fins;       /* what the game has counted as finished */
    bool     fins_known;
    question* q; int questions;
    reply*   p; int replies;
    page     page;                      /* what everybody sees; the next lines are read off it (settle) */
    int      ask, asks_scroll;          /* the question that is open, -1 none; how far a long page has gone up */
    bool     list, closed;              /* the page with all questions; with those that are decided */
    char     item[52];                  /* what is open here: a task's id, "?" and a question's, or nothing */
    int      limit[6], wheel;           /* how far each of the six can go up, in pixels */
    bool     in_talk;                   /* the field stands under the talk, not on an opened page */
    double   talk_since;                /* the talk is on the screen since */
    RECT     edit_at;                   /* where the field belongs */
    said*    s; int saids;
    char     seen[48];                  /* the last of their messages that was on a screen */
    FILETIME talked;                    /* when chat.json was written */
    change*  c; int changes;            /* what has come new, the newest first */
    char     known[48], before[48], said_of[48];      /* the newest one this player has seen; the same when the page was opened; the newest one the line in the game has told of */
    bool     knows_seen, news, tells;   /* known is read; the page with it is open; the line has something to tell */
    double   news_since, asked_at;
    int      asked_new, was;            /* guest: how often the host was asked for them; which role we had */
    FILETIME changed;                   /* when changelog.json was written */
    double   peeked;
    bool     knows;                     /* the messages have been read once: what comes from now on is news */
    uint32_t turned, waits;             /* guest: how many pages we have turned; the one the host hasn't passed on yet (0: none) */
    double   turned_at;
    double   writes[8], wrote_at;       /* who is writing, heard when; when we said so */
    struct { char item[52], text[3400], option[48]; } live[8], own;       /* where, and what stands there so far; what we have said of ours */
    bool     wrote;
    bool     mute;                      /* replies.json can't be read: nothing is written */
    cJSON*   removed;                   /* host: the ids in removed.json, an array */
    double   sure;                      /* "Remove all" was clicked once, then */
    int      open;                      /* the task that is open, -1 none */
    bool     writing, with_shot, sent;
    draft*   drafts;
    area     area[96]; int areas, hot;
    uint8_t* shot; size_t shot_len;     /* the picture of this moment, taken when it opened */
    IPicture* picture[2];               /* of the open task: how it was (its note's), how it is now (its "after") */
    int      large;                     /* 1 + which of them fills the board, 0 none */
    int      px;                        /* 1080ths of the view */
    HBITMAP  base; int base_w, base_h; bool fresh;     /* the page as it was painted last, without what is pointed at */
    HFONT    font[FONTS_];
    bool     stuck;                     /* answers.json can neither be read nor put aside: nothing is written */
    char     why[200];                  /* what is wrong with the file */
} B = { .open = -1, .ask = -1 };

/* the page has to be painted anew (what somebody only points at is drawn over it, that costs nothing) */
static void again(void) { B.fresh = false; if (B.w) InvalidateRect(B.w, NULL, FALSE); }
static double now_s(void) { static LARGE_INTEGER f; LARGE_INTEGER t; if (!f.QuadPart) QueryPerformanceFrequency(&f); QueryPerformanceCounter(&t); return (double)t.QuadPart / (double)f.QuadPart; }
static int role(uint32_t* slot) { sg_net_info i = { .size = sizeof i }; if (sg_net_get_info(B.game, &i) != SG_OK) return 0; if (slot) *slot = i.local_slot; return i.role; }
static void me(char* out, size_t cap, uint32_t slot) { sg_net_player_info p = { .size = sizeof p }; out[0] = 0; if (sg_net_player_info_get(B.game, slot, &p) == SG_OK) snprintf(out, cap, "%s", p.name); if (!out[0]) snprintf(out, cap, "Player %u", slot + 1); }
static void post(int32_t to, int kind, const void* a, size_t an, const void* b, size_t bn)
{
    uint8_t* m = malloc(4 + an + bn);
    if (!m) return;
    m[0] = BD_MESSAGE; m[1] = (uint8_t)kind; m[2] = m[3] = 0;
    if (an) memcpy(m + 4, a, an);
    if (bn) memcpy(m + 4 + an, b, bn);
    ow_send(B.game, to, m, (uint32_t)(4 + an + bn));
    free(m);
}

/* ------------------------------------------------------------------ the files */

static void text_of(const cJSON* o, const char* key, char* out, size_t cap)
{
    const cJSON* v = cJSON_GetObjectItemCaseSensitive(o, key);
    snprintf(out, cap, "%s", cJSON_IsString(v) ? v->valuestring : "");
}
static int one_of(const char* s, const char* const* of, int n, int other) { for (int i = 0; i < n; i++) if (!strcmp(s, of[i])) return i; return other; }
static const char* const STATE[] = { "progress", "review", "done" };
static const char* const PRIO[] = { "low", "normal", "high" };

static bool gone(const char* id) { const cJSON* o; cJSON_ArrayForEach(o, B.removed) if (cJSON_IsString(o) && !strcmp(o->valuestring, id)) return true; return false; }

/* who a task is from, as a place in B.who; somebody new gets one. -1: nobody is named, or there are too many */
static int person_of(const char* who)
{
    if (!who[0]) return -1;
    for (int i = 0; i < B.people; i++) if (!_stricmp(B.who[i].key, who) || !_stricmp(B.who[i].name, who)) return i;
    if (B.people == PEOPLE) return -1;
    person* p = &B.who[B.people];
    memset(p, 0, sizeof *p);
    snprintf(p->key, sizeof p->key, "%s", who); snprintf(p->name, sizeof p->name, "%s", who);
    return B.people++;
}
static void take_people(const cJSON* all)
{
    const cJSON* o, *n;
    B.people = 0;
    cJSON_ArrayForEach(o, all) {
        if (!cJSON_IsObject(o) || !o->string || !o->string[0] || B.people == PEOPLE) continue;
        person* p = &B.who[B.people++];
        memset(p, 0, sizeof *p);
        snprintf(p->key, sizeof p->key, "%s", o->string);
        text_of(o, "name", p->name, sizeof p->name);
        if (!p->name[0]) snprintf(p->name, sizeof p->name, "%s", o->string);
        cJSON_ArrayForEach(n, cJSON_GetObjectItemCaseSensitive(o, "players")) if (cJSON_IsString(n) && p->called < 4) snprintf(p->players[p->called++], 40, "%s", n->valuestring);
    }
}
static cJSON* people_json(void)
{
    cJSON* all = cJSON_CreateObject();
    for (int i = 0; i < B.people; i++) {
        cJSON* o = cJSON_AddObjectToObject(all, B.who[i].key), *l;
        cJSON_AddStringToObject(o, "name", B.who[i].name);
        l = cJSON_AddArrayToObject(o, "players");
        for (int k = 0; k < B.who[i].called; k++) cJSON_AddItemToArray(l, cJSON_CreateString(B.who[i].players[k]));
    }
    return all;
}
/* their colour in the game: that of the seat somebody with one of their names sits in, else that of the seat they usually have */
static COLORREF color_of(int who)
{
    int seat = -1;
    if (who < 0 || who >= B.people) return RGB(80, 100, 116);
    for (uint32_t s = 0; s < 8 && seat < 0; s++) {
        sg_net_player_info p = { .size = sizeof p };
        if (sg_net_player_info_get(B.game, s, &p) != SG_OK || !p.name[0]) continue;
        if (!_stricmp(p.name, B.who[who].name)) seat = (int)s;
        for (int k = 0; k < B.who[who].called; k++) if (!_stricmp(p.name, B.who[who].players[k])) seat = (int)s;
    }
    uint32_t c = pt_color((uint32_t)(seat < 0 ? who : seat));
    static const uint32_t other[4] = { 0xE8B85C, 0x5CB8E8, 0x8CD07C, 0xD08CE0 };
    if (!c) c = other[who & 3];
    return RGB(c >> 16 & 255, c >> 8 & 255, c & 255);
}

static void take_tasks(const cJSON* list)
{
    const cJSON* o;
    if (!B.t) B.t = calloc(TASKS, sizeof *B.t);
    if (!B.t) return;
    B.tasks = 0; B.open = -1;
    cJSON_ArrayForEach(o, list) {
        if (B.tasks == TASKS) break;
        task* t = &B.t[B.tasks];
        char v[24];
        const cJSON* r = cJSON_GetObjectItemCaseSensitive(o, "round");
        memset(t, 0, sizeof *t);
        text_of(o, "id", t->id, sizeof t->id); text_of(o, "title", t->title, sizeof t->title); text_of(o, "text", t->text, sizeof t->text); text_of(o, "who", t->who, sizeof t->who);
        text_of(o, "chat", t->chat, sizeof t->chat); text_of(o, "note", t->note, sizeof t->note); text_of(o, "after", t->after, sizeof t->after); text_of(o, "time", t->time, sizeof t->time); text_of(o, "review", t->review, sizeof t->review);
        text_of(o, "state", v, sizeof v); t->state = one_of(v, STATE, 3, PROGRESS);
        text_of(o, "priority", v, sizeof v); t->prio = one_of(v, PRIO, 3, 1);
        t->round = cJSON_IsNumber(r) ? r->valueint : 1;
        t->person = person_of(t->who);
        if (!t->id[0] || !t->title[0] || gone(t->id)) continue;
        B.tasks++;
    }
}
static void take_answers(const cJSON* list)
{
    const cJSON* o;
    if (!B.a) B.a = calloc(ANSWERS, sizeof *B.a);
    if (!B.a) return;
    B.answers = 0;
    cJSON_ArrayForEach(o, list) {
        if (B.answers == ANSWERS) break;
        answer* a = &B.a[B.answers];
        char v[16];
        const cJSON* r = cJSON_GetObjectItemCaseSensitive(o, "round");
        memset(a, 0, sizeof *a);
        text_of(o, "task", a->task, sizeof a->task); text_of(o, "player", a->player, sizeof a->player); text_of(o, "text", a->text, sizeof a->text);
        text_of(o, "picture", a->picture, sizeof a->picture); text_of(o, "time", a->time, sizeof a->time); text_of(o, "verdict", v, sizeof v);
        a->good = !strcmp(v, "good"); a->round = cJSON_IsNumber(r) ? r->valueint : 1;
        if (a->task[0]) B.answers++;
    }
}

static void settle(void);
static void go(page p);
/* ---- open questions (questions.json) and what everybody says to them (replies.json), one reply a player and question */
static void take_questions(const cJSON* list)
{
    const cJSON* o, *k;
    if (!B.q) B.q = calloc(QUESTIONS, sizeof *B.q);
    if (!B.q) return;
    B.questions = 0; B.ask = -1;
    cJSON_ArrayForEach(o, list) {
        if (B.questions == QUESTIONS) break;
        question* q = &B.q[B.questions];
        char v[16];
        memset(q, 0, sizeof *q);
        text_of(o, "id", q->id, sizeof q->id); text_of(o, "title", q->title, sizeof q->title); text_of(o, "text", q->text, sizeof q->text); text_of(o, "picture", q->picture, sizeof q->picture);
        text_of(o, "best", q->best, sizeof q->best); text_of(o, "who", q->who, sizeof q->who); text_of(o, "review", q->review, sizeof q->review); text_of(o, "decided", q->decided, sizeof q->decided); text_of(o, "state", v, sizeof v);
        q->closed = !strcmp(v, "closed");
        cJSON_ArrayForEach(k, cJSON_GetObjectItemCaseSensitive(o, "options")) {
            if (q->options == OPTIONS) break;
            text_of(k, "id", q->o[q->options].id, 48); text_of(k, "text", q->o[q->options].text, 200); text_of(k, "more", q->o[q->options].more, 400);
            if (q->o[q->options].id[0] && q->o[q->options].text[0]) q->options++;
        }
        if (!q->id[0] || !q->title[0]) continue;
        B.questions++;
    }
}
static void take_replies(const cJSON* list)
{
    const cJSON* o;
    if (!B.p) B.p = calloc(REPLIES, sizeof *B.p);
    if (!B.p) return;
    B.replies = 0;
    cJSON_ArrayForEach(o, list) {
        if (B.replies == REPLIES) break;
        reply* p = &B.p[B.replies];
        memset(p, 0, sizeof *p);
        text_of(o, "question", p->question, sizeof p->question); text_of(o, "player", p->player, sizeof p->player); text_of(o, "option", p->option, sizeof p->option);
        text_of(o, "text", p->text, sizeof p->text); text_of(o, "time", p->time, sizeof p->time);
        if (p->question[0] && p->player[0]) B.replies++;
    }
}
static int open_questions(void) { int n = 0; for (int i = 0; i < B.questions; i++) n += !B.q[i].closed; return n; }
static const reply* word_of(const char* id, const char* who) { for (int i = 0; i < B.replies; i++) if (!strcmp(B.p[i].question, id) && !strcmp(B.p[i].player, who)) return &B.p[i]; return NULL; }
static cJSON* replies_json(void)
{
    cJSON* list = cJSON_CreateArray();
    for (int i = 0; i < B.replies; i++) {
        const reply* p = &B.p[i];
        cJSON* o = cJSON_CreateObject();
        cJSON_AddStringToObject(o, "question", p->question); cJSON_AddStringToObject(o, "player", p->player);
        if (p->option[0]) cJSON_AddStringToObject(o, "option", p->option); else cJSON_AddNullToObject(o, "option");
        cJSON_AddStringToObject(o, "text", p->text); cJSON_AddStringToObject(o, "time", p->time);
        cJSON_AddItemToArray(list, o);
    }
    return list;
}
static cJSON* questions_json(void)
{
    cJSON* list = cJSON_CreateArray();
    for (int i = 0; i < B.questions; i++) {
        const question* q = &B.q[i];
        cJSON* o = cJSON_CreateObject(), *k = cJSON_CreateArray();
        cJSON_AddStringToObject(o, "id", q->id); cJSON_AddStringToObject(o, "title", q->title); cJSON_AddStringToObject(o, "text", q->text); cJSON_AddStringToObject(o, "best", q->best); cJSON_AddStringToObject(o, "who", q->who); cJSON_AddStringToObject(o, "review", q->review);
        cJSON_AddStringToObject(o, "decided", q->decided); cJSON_AddStringToObject(o, "state", q->closed ? "closed" : "open"); cJSON_AddStringToObject(o, "picture", q->picture);
        for (int n = 0; n < q->options; n++) {
            cJSON* e = cJSON_CreateObject();
            cJSON_AddStringToObject(e, "id", q->o[n].id); cJSON_AddStringToObject(e, "text", q->o[n].text); cJSON_AddStringToObject(e, "more", q->o[n].more);
            cJSON_AddItemToArray(k, e);
        }
        cJSON_AddItemToObject(o, "options", k);
        cJSON_AddItemToArray(list, o);
    }
    return list;
}

/* the column a task stands in: finished for the game, though board.json may not know yet */
static bool finished(const task* t) { for (int i = 0; i < B.fins; i++) if (B.fin[i].round == t->round && !strcmp(B.fin[i].task, t->id)) return true; return false; }
static int column(const task* t) { return t->state != REVIEW ? t->state : finished(t) ? DONE : REVIEW; }
static const answer* answer_of(const task* t, const char* who) { for (int i = 0; i < B.answers; i++) if (B.a[i].round == t->round && !strcmp(B.a[i].task, t->id) && !strcmp(B.a[i].player, who)) return &B.a[i]; return NULL; }
/* who decides: a person, or -1 everybody */
static int decides(const char* review) { return review[0] && _stricmp(review, "both") ? person_of(review) : -1; }
static int person_called(const char* player)
{
    for (int i = 0; i < B.people; i++) { if (!_stricmp(B.who[i].name, player)) return i; for (int k = 0; k < B.who[i].called; k++) if (!_stricmp(B.who[i].players[k], player)) return i; }
    return -1;
}
static bool counts(const char* review, const char* player) { int d = decides(review); return d < 0 || person_called(player) == d; }
/* the answer of whoever decides alone, if it is there */
static const answer* verdict_of(const task* t) { for (int i = 0; i < B.answers; i++) if (B.a[i].round == t->round && !strcmp(B.a[i].task, t->id) && counts(t->review, B.a[i].player)) return &B.a[i]; return NULL; }
static const reply* decision_of(const question* q) { for (int i = 0; i < B.replies; i++) if (!strcmp(B.p[i].question, q->id) && counts(q->review, B.p[i].player)) return &B.p[i]; return NULL; }
/* who is in the game and hasn't said anything about it: "Ada, Bo"; how many. (Alone: only oneself) */
static int missing(const task* t, char* out, size_t cap)
{
    int n = 0, one = decides(t->review);
    if (out) out[0] = 0;
    /* (one decides, whether they are in the game or not) */
    if (one >= 0) { if (verdict_of(t)) return 0; if (out) snprintf(out, cap, "%s", B.who[one].name); return 1; }
    uint32_t mine = 0;
    int r = role(&mine);
    for (uint32_t s = 0; s < 8; s++) {
        sg_net_player_info p = { .size = sizeof p };
        if (r ? sg_net_player_info_get(B.game, s, &p) != SG_OK || !p.connected : s != mine) continue;
        char name[40];
        me(name, sizeof name, s);
        if (answer_of(t, name)) continue;
        if (out) snprintf(out + strlen(out), cap - strlen(out), "%s%s", n ? ", " : "", name);
        n++;
    }
    return n;
}
/* does somebody want it changed? */
static bool to_change(const task* t) { for (int i = 0; i < B.answers; i++) if (B.a[i].round == t->round && !strcmp(B.a[i].task, t->id) && !B.a[i].good && counts(t->review, B.a[i].player)) return true; return false; }
static void take_finished(const cJSON* list)
{
    const cJSON* o;
    B.fins = 0;
    cJSON_ArrayForEach(o, list) {
        const cJSON* r = cJSON_GetObjectItemCaseSensitive(o, "round");
        if (B.fins == TASKS) break;
        text_of(o, "task", B.fin[B.fins].task, sizeof B.fin[0].task);
        B.fin[B.fins].round = cJSON_IsNumber(r) ? r->valueint : 1;
        if (B.fin[B.fins].task[0]) B.fins++;
    }
}
static cJSON* finished_json(void)
{
    cJSON* list = cJSON_CreateArray();
    for (int i = 0; i < B.fins; i++) { cJSON* o = cJSON_CreateObject(); cJSON_AddStringToObject(o, "task", B.fin[i].task); cJSON_AddNumberToObject(o, "round", B.fin[i].round); cJSON_AddItemToArray(list, o); }
    return list;
}
static void finish(const task* t)
{
    if (finished(t)) return;
    if (B.fins == TASKS) { memmove(&B.fin[0], &B.fin[1], (TASKS - 1) * sizeof B.fin[0]); B.fins--; }
    snprintf(B.fin[B.fins].task, sizeof B.fin[0].task, "%s", t->id);
    B.fin[B.fins++].round = t->round;
}

/* the order in review: what waits only for the others' word, what nobody has said anything about, and at the end, paler, what somebody wants changed. (Everybody has to see the same
   order, so it doesn't go by one's own answers) */
static bool answered(const task* t) { return to_change(t); }
static int rank(const task* t) { if (to_change(t)) return 2; for (int i = 0; i < B.answers; i++) if (B.a[i].round == t->round && !strcmp(B.a[i].task, t->id)) return 0; return 1; }
static bool waits_for(const task* t, int person)
{
    int d = decides(t->review);
    if (column(t) != REVIEW || to_change(t) || (d >= 0 && d != person)) return false;
    for (int i = 0; i < B.answers; i++) if (B.a[i].round == t->round && !strcmp(B.a[i].task, t->id) && person_called(B.a[i].player) == person) return false;
    return true;
}
static bool asks_for(const question* q, int person)
{
    int d = decides(q->review);
    if (q->closed || (d >= 0 && d != person)) return false;
    for (int i = 0; i < B.replies; i++) if (!strcmp(B.p[i].question, q->id) && person_called(B.p[i].player) == person) return false;
    return true;
}
static int whose_turn(void) { return B.page.who[0] == '@' ? person_of(B.page.who + 1) : -1; }
static bool of_them(const question* q) { return whose_turn() >= 0 ? asks_for(q, whose_turn()) : !B.page.who[0] || !q->who[0] || !_stricmp(q->who, B.page.who); }
static bool theirs(const task* t) { return whose_turn() >= 0 ? waits_for(t, whose_turn()) : !B.page.who[0] || (t->person >= 0 && !_stricmp(B.who[t->person].key, B.page.who)); }
static bool searching(void) { return B.page.find[0] != 0; }
/* the best first; what fits equally well stays in its order */
static void best_first(int* order, int n, const int* hit)
{
    for (int i = 1; i < n; i++) { int o = order[i], j = i; for (; j > 0 && hit[order[j - 1]] < hit[o]; j--) order[j] = order[j - 1]; order[j] = o; }
}
/* the tasks of a column in the order they stand in: in review those that wait for a word come first; how many do */
static int in_column(int k, int* order, int* waiting)
{
    int n = 0;
    *waiting = 0;
    for (int turn = 0; turn < 3; turn++)
        for (int i = 0; i < B.tasks; i++) {
            if (!theirs(&B.t[i]) || (searching() && !B.hit_t[i]) || column(&B.t[i]) != k || (k == REVIEW ? rank(&B.t[i]) : 0) != turn) continue;
            if (turn < 2) ++*waiting;
            order[n++] = i;
        }
    if (searching()) best_first(order, n, B.hit_t);
    return n;
}

static cJSON* answers_json(void)
{
    cJSON* list = cJSON_CreateArray();
    for (int i = 0; i < B.answers; i++) {
        const answer* a = &B.a[i];
        cJSON* o = cJSON_CreateObject();
        cJSON_AddStringToObject(o, "task", a->task); cJSON_AddNumberToObject(o, "round", a->round); cJSON_AddStringToObject(o, "player", a->player);
        cJSON_AddStringToObject(o, "verdict", a->good ? "good" : "change"); cJSON_AddStringToObject(o, "text", a->text);
        if (a->picture[0]) cJSON_AddStringToObject(o, "picture", a->picture); else cJSON_AddNullToObject(o, "picture");
        cJSON_AddStringToObject(o, "time", a->time);
        cJSON_AddItemToArray(list, o);
    }
    return list;
}

/* host: everything to one guest, or to all */
static void tell(int32_t to)
{
    if (role(NULL) != 1) return;
    cJSON* all = cJSON_CreateObject();
    cJSON* list = cJSON_AddArrayToObject(all, "tasks");
    for (int i = 0; i < B.tasks; i++) {
        const task* t = &B.t[i];
        cJSON* o = cJSON_CreateObject();
        cJSON_AddStringToObject(o, "id", t->id); cJSON_AddStringToObject(o, "title", t->title); cJSON_AddStringToObject(o, "text", t->text); cJSON_AddStringToObject(o, "who", t->who);
        cJSON_AddStringToObject(o, "chat", t->chat); cJSON_AddStringToObject(o, "note", t->note); cJSON_AddStringToObject(o, "time", t->time); cJSON_AddStringToObject(o, "review", t->review); cJSON_AddStringToObject(o, "state", STATE[t->state]); cJSON_AddStringToObject(o, "priority", PRIO[t->prio]);
        cJSON_AddNumberToObject(o, "round", t->round);
        cJSON_AddItemToArray(list, o);
    }
    cJSON_AddItemToObject(all, "people", people_json());
    cJSON_AddItemToObject(all, "answers", answers_json());
    cJSON_AddItemToObject(all, "finished", finished_json());
    cJSON_AddItemToObject(all, "questions", questions_json());
    cJSON_AddItemToObject(all, "replies", replies_json());
    char* s = cJSON_PrintUnformatted(all);
    if (s) post(to, M_ALL, s, strlen(s) + 1, NULL, 0);
    free(s);
    cJSON_Delete(all);
}

static cJSON* read_json(const wchar_t* name, const char* what)
{
    size_t n = 0;
    char* s = fb_read(name, &n);
    if (!s) return NULL;
    cJSON* j = cJSON_Parse(n >= 3 && !memcmp(s, "\xEF\xBB\xBF", 3) ? s + 3 : s);
    if (!j) snprintf(B.why, sizeof B.why, "%s can't be read: it isn't whole or not right.", what);
    free(s);
    return j;
}

/* host (or alone): what has been said so far. A file that is there but can't be read is kept under another name before anything is written over it. */
static bool load_words(const wchar_t* name, const char* key, void (*take)(const cJSON*))
{
    size_t n = 0;
    bool stuck = false;
    char* s = fb_read(name, &n);
    cJSON* j = s ? cJSON_Parse(n >= 3 && !memcmp(s, "\xEF\xBB\xBF", 3) ? s + 3 : s) : NULL;
    const cJSON* list = cJSON_GetObjectItemCaseSensitive(j, key);
    if (cJSON_IsArray(list)) take(list);
    else if (s && n) {
        SYSTEMTIME t;
        wchar_t aside[100];
        char empty[40];
        GetLocalTime(&t);
        _snwprintf(aside, 100, L"%.*ls unreadable %04d-%02d-%02d %02d-%02d-%02d.json", (int)wcscspn(name, L"."), name, t.wYear, t.wMonth, t.wDay, t.wHour, t.wMinute, t.wSecond);
        stuck = !fb_write(aside, s, n);
        snprintf(empty, sizeof empty, "{ \"%s\": [] }", key);
        if (!stuck) fb_write(name, empty, strlen(empty));
    }
    cJSON_Delete(j);
    free(s);
    return !stuck;
}
static void load_answers(void)
{
    B.stuck = !load_words(L"answers.json", "answers", take_answers);
    size_t n = 0;
    char* s = fb_read(L"answers.json", &n);
    cJSON* j = s ? cJSON_Parse(n >= 3 && !memcmp(s, "\xEF\xBB\xBF", 3) ? s + 3 : s) : NULL;
    const cJSON* list = cJSON_GetObjectItemCaseSensitive(j, "finished");
    B.fins_known = cJSON_IsArray(list) || !B.answers;
    take_finished(list);
    cJSON_Delete(j);
    free(s);
}
static void load_replies(void) { B.mute = !load_words(L"replies.json", "replies", take_replies); }
/* a file with a list of ours in it: whatever else is in it stays */
static bool save_words(const wchar_t* name, const char* key, cJSON* list)
{
    size_t n = 0;
    char* old = fb_read(name, &n);
    cJSON* all = old ? cJSON_Parse(old) : NULL;
    free(old);
    if (!cJSON_IsObject(all)) { cJSON_Delete(all); all = cJSON_CreateObject(); }
    cJSON_DeleteItemFromObjectCaseSensitive(all, key);
    cJSON_AddItemToObject(all, key, list);
    char* s = cJSON_Print(all);
    bool ok = s && fb_write(name, s, strlen(s));
    free(s);
    cJSON_Delete(all);
    return ok;
}

/* host (or alone): what was taken off the board */
static void load_removed(void)
{
    cJSON* j = read_json(L"removed.json", "removed.json");
    cJSON_Delete(B.removed);
    B.removed = cJSON_DetachItemFromObjectCaseSensitive(j, "removed");
    cJSON_Delete(j);
}

/* host (or alone): both sides of the talk, in the order of their times */
static void take_talk(const cJSON* theirs, const cJSON* ours)
{
    if (!B.s) B.s = calloc(TALK, sizeof *B.s);
    if (!B.s) return;
    const cJSON* a = cJSON_IsArray(theirs) ? theirs->child : NULL, *b = cJSON_IsArray(ours) ? ours->child : NULL;
    int n = cJSON_GetArraySize(theirs), k = cJSON_GetArraySize(ours);
    for (; n > TALK / 2; n--) a = a->next;
    for (; k > TALK / 2; k--) b = b->next;
    char at[2][32] = { "", "" };
    B.saids = 0;
    while ((a || b) && B.saids < TALK) {
        char v[32];
        if (a) { text_of(a, "time", v, sizeof v); if (v[0]) snprintf(at[0], 32, "%s", v); }        /* (one without a time stays with the one before) */
        if (b) { text_of(b, "time", v, sizeof v); if (v[0]) snprintf(at[1], 32, "%s", v); }
        bool game = !a || (b && strcmp(at[1], at[0]) < 0);
        const cJSON* o = game ? b : a;
        said* s = &B.s[B.saids];
        memset(s, 0, sizeof *s);
        s->game = game || cJSON_IsTrue(cJSON_GetObjectItemCaseSensitive(o, "game"));
        text_of(o, "id", s->id, sizeof s->id); text_of(o, game ? "player" : "from", s->from, sizeof s->from); text_of(o, "text", s->text, sizeof s->text); snprintf(s->time, sizeof s->time, "%s", at[game]);
        if (s->text[0]) B.saids++;
        if (game) b = b->next; else a = a->next;
    }
}
static cJSON* said_json(const said* s)
{
    cJSON* o = cJSON_CreateObject();
    cJSON_AddStringToObject(o, "id", s->id); cJSON_AddStringToObject(o, "from", s->from); cJSON_AddStringToObject(o, "text", s->text); cJSON_AddStringToObject(o, "time", s->time);
    if (s->game) cJSON_AddBoolToObject(o, "game", true);
    return o;
}
/* how many of theirs came after the last one somebody saw */
static int unseen(void)
{
    int n = 0;
    for (int i = 0; i < B.saids; i++) { if (!B.s[i].game) n++; if (B.seen[0] && !strcmp(B.s[i].id, B.seen)) n = 0; }
    return n;
}
static void tell_talk(int32_t to)
{
    cJSON* all = cJSON_CreateObject(), *list = cJSON_AddArrayToObject(all, "messages");
    for (int i = 0; i < B.saids; i++) cJSON_AddItemToArray(list, said_json(&B.s[i]));
    cJSON_AddStringToObject(all, "seen", B.seen);
    char* s = cJSON_PrintUnformatted(all);
    if (s) post(to, M_CHAT, s, strlen(s) + 1, NULL, 0);
    free(s);
    cJSON_Delete(all);
}
static void line_at_the_edge(const said* s);
/* host (or alone): anything new? Once a second, also in the middle of the game. A guest is told the new ones only, the whole talk when its board opens */
static void load_talk(void)
{
    FILETIME now = fb_when(L"chat.json");
    if (B.knows && !CompareFileTime(&now, &B.talked)) return;
    char why[sizeof B.why];
    memcpy(why, B.why, sizeof why);
    cJSON* theirs = read_json(L"chat.json", "chat.json"), *ours = read_json(L"said.json", "said.json");
    memcpy(B.why, why, sizeof why);
    if (!theirs && now.dwLowDateTime) { cJSON_Delete(ours); return; }       /* (being written this moment: again in a second) */
    B.talked = now;
    static char known[TALK][48];
    int had = 0;
    for (int i = 0; i < B.saids; i++) if (!B.s[i].game) memcpy(known[had++], B.s[i].id, 48);
    take_talk(cJSON_GetObjectItemCaseSensitive(theirs, "messages"), cJSON_GetObjectItemCaseSensitive(ours, "said"));
    if (ours) text_of(ours, "seen", B.seen, sizeof B.seen);
    cJSON_Delete(theirs); cJSON_Delete(ours);
    const said* last = NULL;
    for (int i = 0; B.knows && i < B.saids; i++) {
        bool old = B.s[i].game;
        for (int k = 0; k < had && !old; k++) old = !strcmp(known[k], B.s[i].id);
        if (old) continue;
        last = &B.s[i];
        cJSON* o = said_json(last);
        char* s = cJSON_PrintUnformatted(o);
        if (s && role(NULL) == 1) post(-1, M_NEWS, s, strlen(s) + 1, NULL, 0);
        free(s);
        cJSON_Delete(o);
    }
    if (last) line_at_the_edge(last);
    B.knows = true;
    if (B.w) again();
}
/* host (or alone): what a player says to them */
static void take_say(uint32_t slot, const char* text)
{
    static uint32_t count;
    char who[40], id[48], at[32];
    SYSTEMTIME now;
    if (!text[0]) return;
    me(who, sizeof who, slot);
    GetLocalTime(&now);
    snprintf(at, sizeof at, "%04d-%02d-%02d %02d:%02d:%02d", now.wYear, now.wMonth, now.wDay, now.wHour, now.wMinute, now.wSecond);
    snprintf(id, sizeof id, "said-%08x-%u", (unsigned)(GetTickCount() ^ GetCurrentProcessId() << 16), ++count);
    char* raw = NULL;
    size_t n = 0;
    raw = fb_read(L"said.json", &n);
    cJSON* all = raw ? cJSON_Parse(raw) : NULL;
    if (raw && n && !all) {             /* (there, but not to be read: it is kept, and nothing written over it) */
        free(raw);
        snprintf(B.why, sizeof B.why, "said.json can't be read, so nothing was sent.");
        if (B.w) again();
        return;
    }
    free(raw);
    cJSON* list = cJSON_DetachItemFromObjectCaseSensitive(all, "said"), *o = cJSON_CreateObject();
    if (!cJSON_IsArray(list)) { cJSON_Delete(list); list = cJSON_CreateArray(); }
    cJSON_Delete(all);
    cJSON_AddStringToObject(o, "id", id); cJSON_AddStringToObject(o, "player", who); cJSON_AddStringToObject(o, "text", text); cJSON_AddStringToObject(o, "time", at);
    cJSON_AddItemToArray(list, o);
    B.why[0] = 0;
    if (!save_words(L"said.json", "said", list)) { snprintf(B.why, sizeof B.why, "said.json can't be written."); return; }
    if (!B.s) B.s = calloc(TALK, sizeof *B.s);
    if (!B.s) return;
    if (B.saids == TALK) { B.saids--; memmove(&B.s[0], &B.s[1], (TALK - 1) * sizeof *B.s); }
    said* s = &B.s[B.saids++];
    memset(s, 0, sizeof *s);
    s->game = true;
    snprintf(s->id, sizeof s->id, "%s", id); snprintf(s->from, sizeof s->from, "%s", who); snprintf(s->text, sizeof s->text, "%s", text); snprintf(s->time, sizeof s->time, "%s", at);
    cJSON* news = said_json(s);
    char* j = cJSON_PrintUnformatted(news);
    if (j && role(NULL) == 1) post(-1, M_NEWS, j, strlen(j) + 1, NULL, 0);
    free(j);
    cJSON_Delete(news);
    if (B.w) again();
}
/* the talk is on the screen: all of it has been seen. The host writes that down */
static void see_talk(void)
{
    const char* last = "";
    for (int i = 0; i < B.saids; i++) if (!B.s[i].game && B.s[i].id[0]) last = B.s[i].id;
    if (!last[0] || !strcmp(last, B.seen)) return;
    snprintf(B.seen, sizeof B.seen, "%s", last);
    if (role(NULL) != 2) save_words(L"said.json", "seen", cJSON_CreateString(B.seen));
}

/* ---- what's new */
#define NEWS_SEEN L"news.txt"
/* how many entries are newer than the one this player saw last (whoever has never seen any: all) */
static int new_ones(const char* seen) { for (int i = 0; i < B.changes; i++) if (!strcmp(B.c[i].id, seen)) return i; return B.changes; }
static void take_changes(const cJSON* list)
{
    const cJSON *o, *i;
    if (!B.c) B.c = calloc(CHANGES, sizeof *B.c);
    if (!B.c) return;
    B.changes = 0;
    cJSON_ArrayForEach(o, list) {
        if (B.changes == CHANGES) break;
        change* c = &B.c[B.changes];
        char how[16];
        memset(c, 0, sizeof *c);
        text_of(o, "id", c->id, sizeof c->id); text_of(o, "time", c->time, sizeof c->time); text_of(o, "version", c->version, sizeof c->version); text_of(o, "how", how, sizeof how);
        c->restart = !strcmp(how, "restart");
        size_t n = 0;
        cJSON_ArrayForEach(i, cJSON_GetObjectItemCaseSensitive(o, "items")) {
            if (!cJSON_IsString(i) || !i->valuestring[0] || n + 8 >= sizeof c->items) continue;
            if (n) c->items[n++] = '\n';
            for (const char* p = i->valuestring; *p && n + 5 < sizeof c->items; p++) c->items[n++] = *p == '\n' || *p == '\r' ? ' ' : *p;
            while (n && ((uint8_t)c->items[n - 1] & 0xC0) == 0x80 && n + 5 >= sizeof c->items) n--;      /* (no half letter where it was cut) */
            c->items[n] = 0;
        }
        if (c->id[0] && c->items[0]) B.changes++;
    }
    if (!B.knows_seen) { B.knows_seen = true; if (!sv_read(NEWS_SEEN, B.known, sizeof B.known)) B.known[0] = 0; B.known[strcspn(B.known, "\r\n")] = 0; }
    if (B.changes && strcmp(B.c[0].id, B.known) && strcmp(B.c[0].id, B.said_of)) B.tells = true;
    if (B.w) again();
}
static void tell_changes(int32_t to)
{
    cJSON* all = cJSON_CreateObject(), *list = cJSON_AddArrayToObject(all, "changes");
    for (int i = 0; i < B.changes; i++) {
        const change* c = &B.c[i];
        cJSON* o = cJSON_CreateObject(), *items = cJSON_AddArrayToObject(o, "items");
        cJSON_AddStringToObject(o, "id", c->id); cJSON_AddStringToObject(o, "time", c->time); cJSON_AddStringToObject(o, "version", c->version); cJSON_AddStringToObject(o, "how", c->restart ? "restart" : "running");
        for (const char* p = c->items; *p;) { size_t n = strcspn(p, "\n"); char l[sizeof c->items]; snprintf(l, sizeof l, "%.*s", (int)n, p); cJSON_AddItemToArray(items, cJSON_CreateString(l)); p += n + (p[n] != 0); }
        cJSON_AddItemToArray(list, o);
    }
    char* s = cJSON_PrintUnformatted(all);
    if (s) post(to, M_CHANGES, s, strlen(s) + 1, NULL, 0);
    free(s);
    cJSON_Delete(all);
}
/* host (or alone): anything new? Once a second, also in the middle of the game */
static void load_changes(void)
{
    FILETIME now = fb_when(L"changelog.json");
    if (!CompareFileTime(&now, &B.changed)) return;
    char why[sizeof B.why];
    memcpy(why, B.why, sizeof why);
    cJSON* j = read_json(L"changelog.json", "changelog.json");
    memcpy(B.why, why, sizeof why);
    if (!j && now.dwLowDateTime) return;       /* (being written this moment: again in a second) */
    B.changed = now;
    take_changes(cJSON_GetObjectItemCaseSensitive(j, "changes"));
    cJSON_Delete(j);
    if (role(NULL) == 1) tell_changes(-1);
}
/* the page has been on the screen for a moment */
static void see_changes(void)
{
    if (!B.changes || !strcmp(B.known, B.c[0].id)) return;
    snprintf(B.known, sizeof B.known, "%s", B.c[0].id);
    snprintf(B.said_of, sizeof B.said_of, "%s", B.c[0].id);
    B.tells = false;
    sv_write(NEWS_SEEN, B.known, strlen(B.known));
}

/* host (or alone): the files as they are now */
static void load(void)
{
    B.why[0] = 0;
    load_answers();
    load_replies();
    load_removed();
    cJSON* asked = read_json(L"questions.json", "questions.json");
    take_questions(cJSON_GetObjectItemCaseSensitive(asked, "questions"));
    cJSON_Delete(asked);
    cJSON* j = read_json(L"board.json", "board.json");
    if (j) { take_people(cJSON_GetObjectItemCaseSensitive(j, "people")); take_tasks(cJSON_GetObjectItemCaseSensitive(j, "tasks")); }
    else if (!B.why[0]) snprintf(B.why, sizeof B.why, "There are no tasks yet (board.json in the feedback folder).");
    if (j && !B.fins_known && !B.stuck) {
        /* from the time when one word was enough: what was finished then stays so */
        for (int i = 0; i < B.tasks; i++) if (B.t[i].state == REVIEW && rank(&B.t[i]) == 0) finish(&B.t[i]);
        B.fins_known = save_words(L"answers.json", "finished", finished_json());
    }
    cJSON_Delete(j);
    settle();
}

/* host: somebody's word about a task. verdict: 1 good, 0 needs changes, -1 they take theirs back */
static void judge(const char* id, int round, uint32_t slot, int verdict, const char* text, const uint8_t* shot, size_t shot_len)
{
    const task* t = NULL;
    for (int i = 0; i < B.tasks; i++) if (!strcmp(B.t[i].id, id)) t = &B.t[i];
    if (!t || t->state != REVIEW || t->round != round) return;
    if (!B.a) B.a = calloc(ANSWERS, sizeof *B.a);
    if (!B.a) return;
    char who[40];
    me(who, sizeof who, slot);
    load_answers();                     /* (another copy of the game may have written since) */
    if (B.stuck) { snprintf(B.why, sizeof B.why, "answers.json can't be read, so nothing was saved."); return; }
    if (finished(t)) return;            /* (the other's word came first, and that was the last one) */
    answer* a = NULL;
    for (int i = 0; i < B.answers; i++) if (!strcmp(B.a[i].task, id) && B.a[i].round == round && !strcmp(B.a[i].player, who)) a = &B.a[i];
    if (verdict < 0) {
        if (!a) return;
        B.answers--;
        memmove(a, a + 1, (size_t)(&B.a[B.answers] - a) * sizeof *a);
        if (!save_words(L"answers.json", "answers", answers_json())) snprintf(B.why, sizeof B.why, "answers.json can't be written.");
        tell(-1);
        if (B.w) again();
        return;
    }
    if (!a) { if (B.answers == ANSWERS) return; a = &B.a[B.answers++]; memset(a, 0, sizeof *a); }
    SYSTEMTIME now;
    GetLocalTime(&now);
    snprintf(a->task, sizeof a->task, "%s", id); snprintf(a->player, sizeof a->player, "%s", who); snprintf(a->text, sizeof a->text, "%s", text);
    snprintf(a->time, sizeof a->time, "%04d-%02d-%02d %02d:%02d:%02d", now.wYear, now.wMonth, now.wDay, now.wHour, now.wMinute, now.wSecond);
    a->round = round; a->good = verdict == 1; a->picture[0] = 0;
    if (shot && shot_len > 4 && shot[0] == 0xFF && shot[1] == 0xD8) {
        char name[160];
        wchar_t file[160];
        snprintf(name, sizeof name, "%04d-%02d-%02d %02d-%02d-%02d board %u.jpg", now.wYear, now.wMonth, now.wDay, now.wHour, now.wMinute, now.wSecond, slot + 1);
        MultiByteToWideChar(CP_UTF8, 0, name, -1, file, 160);
        if (fb_write(file, shot, shot_len)) snprintf(a->picture, sizeof a->picture, "%s", name);
    }
    if (!save_words(L"answers.json", "answers", answers_json())) snprintf(B.why, sizeof B.why, "answers.json can't be written.");
    if (!to_change(t) && !missing(t, NULL, 0)) { finish(t); if (!save_words(L"answers.json", "finished", finished_json())) snprintf(B.why, sizeof B.why, "answers.json can't be written."); }
    tell(-1);
    if (B.w) again();
}

/* host: somebody's word about a question: an option, words, or both; neither takes it back. A later one takes the place of the one before */
static void reply_to(const char* id, uint32_t slot, const char* option, const char* text)
{
    const question* q = NULL;
    bool known = !option[0];
    for (int i = 0; i < B.questions; i++) if (!strcmp(B.q[i].id, id) && !B.q[i].closed) q = &B.q[i];
    for (int i = 0; q && i < q->options; i++) known |= !strcmp(q->o[i].id, option);
    if (!q || !known) return;
    if (!B.p) B.p = calloc(REPLIES, sizeof *B.p);
    if (!B.p) return;
    char who[40];
    me(who, sizeof who, slot);
    B.why[0] = 0;
    load_replies();                     /* (another copy of the game may have written since) */
    if (B.mute) { snprintf(B.why, sizeof B.why, "replies.json can't be read, so nothing was saved."); return; }
    int n = 0;
    while (n < B.replies && (strcmp(B.p[n].question, id) || strcmp(B.p[n].player, who))) n++;
    if (!option[0] && !text[0]) { if (n < B.replies) { B.replies--; memmove(&B.p[n], &B.p[n + 1], (size_t)(B.replies - n) * sizeof *B.p); } }
    else {
        if (n == REPLIES) return;
        if (n == B.replies) B.replies++;
        reply* p = &B.p[n];
        SYSTEMTIME now;
        GetLocalTime(&now);
        memset(p, 0, sizeof *p);
        snprintf(p->question, sizeof p->question, "%s", id); snprintf(p->player, sizeof p->player, "%s", who); snprintf(p->option, sizeof p->option, "%s", option); snprintf(p->text, sizeof p->text, "%s", text);
        snprintf(p->time, sizeof p->time, "%04d-%02d-%02d %02d:%02d:%02d", now.wYear, now.wMonth, now.wDay, now.wHour, now.wMinute, now.wSecond);
    }
    if (!save_words(L"replies.json", "replies", replies_json())) snprintf(B.why, sizeof B.why, "replies.json can't be written.");
    tell(-1);
    if (B.w) again();
}

/* host: these finished tasks (an array of ids) go, for everybody and for good */
static void take_off(const cJSON* ids)
{
    const cJSON* o;
    bool any = false;
    B.why[0] = 0;
    load_removed();                     /* (another copy of the game may have written since) */
    if (B.why[0]) return;
    if (!cJSON_IsArray(B.removed)) { cJSON_Delete(B.removed); B.removed = cJSON_CreateArray(); }
    cJSON_ArrayForEach(o, ids) {
        if (!cJSON_IsString(o) || gone(o->valuestring)) continue;
        for (int i = 0; i < B.tasks; i++) if (!strcmp(B.t[i].id, o->valuestring) && column(&B.t[i]) == DONE) { cJSON_AddItemToArray(B.removed, cJSON_CreateString(o->valuestring)); any = true; break; }
    }
    if (any) {
        cJSON* all = cJSON_CreateObject();
        cJSON_AddItemReferenceToObject(all, "removed", B.removed);
        char* s = cJSON_Print(all);
        if (!s || !fb_write(L"removed.json", s, strlen(s))) snprintf(B.why, sizeof B.why, "removed.json can't be written: the tasks will be back.");
        free(s);
        cJSON_Delete(all);
        int n = 0;
        for (int i = 0; i < B.tasks; i++) if (!gone(B.t[i].id)) { if (n != i) B.t[n] = B.t[i]; n++; }
        B.tasks = n;
    }
    tell(-1);
    settle();
}

/* anybody: the finished task n goes, -1 all of them */
static void remove_tasks(int n)
{
    cJSON* ids = cJSON_CreateArray();
    for (int i = 0; i < B.tasks; i++) if ((n < 0 || i == n) && column(&B.t[i]) == DONE) cJSON_AddItemToArray(ids, cJSON_CreateString(B.t[i].id));
    if (role(NULL) == 2) {
        char* s = cJSON_PrintUnformatted(ids);
        if (s) post(0, M_REMOVE, s, strlen(s) + 1, NULL, 0);
        free(s);
    } else take_off(ids);
    cJSON_Delete(ids);
}

/* ------------------------------------------------------------------ pictures */

static void no_pictures(void) { B.large = 0; for (int i = 0; i < 2; i++) if (B.picture[i]) { IPicture_Release(B.picture[i]); B.picture[i] = NULL; } }

static void show_picture(int which, const void* bytes, size_t n)
{
    if (B.picture[which]) { IPicture_Release(B.picture[which]); B.picture[which] = NULL; }
    HGLOBAL g = n ? GlobalAlloc(GMEM_MOVEABLE, n) : NULL;
    if (!g) return;
    memcpy(GlobalLock(g), bytes, n);
    GlobalUnlock(g);
    IStream* s = NULL;
    if (CreateStreamOnHGlobal(g, TRUE, &s) == S_OK) { OleLoadPicture(s, (LONG)n, FALSE, &IID_IPicture, (void**)&B.picture[which]); IStream_Release(s); }
    if (B.w) again();
}

/* the picture a task names itself: how it looks now; malloc'd */
static uint8_t* after_picture(const char* id, size_t* n)
{
    wchar_t file[200];
    for (int i = 0; i < B.tasks; i++)
        if (!strcmp(B.t[i].id, id)) return B.t[i].after[0] && !strpbrk(B.t[i].after, "/\\:") && MultiByteToWideChar(CP_UTF8, 0, B.t[i].after, -1, file, 200) ? (uint8_t*)fb_read(file, n) : NULL;
    return NULL;
}

/* the picture a question brings; malloc'd */
static uint8_t* question_picture(const char* id, size_t* n)
{
    wchar_t file[200];
    for (int i = 0; i < B.questions; i++)
        if (!strcmp(B.q[i].id, id)) return B.q[i].picture[0] && !strpbrk(B.q[i].picture, "/\\:") && MultiByteToWideChar(CP_UTF8, 0, B.q[i].picture, -1, file, 200) ? (uint8_t*)fb_read(file, n) : NULL;
    return NULL;
}

/* the picture of the note a task came from; malloc'd */
static uint8_t* note_picture(const char* id, size_t* n)
{
    const char* note = NULL;
    uint8_t* out = NULL;
    for (int i = 0; i < B.tasks; i++) if (!strcmp(B.t[i].id, id)) note = B.t[i].note;
    cJSON* j = note && note[0] ? read_json(L"feedback.json", "feedback.json") : NULL;
    const cJSON* o;
    cJSON_ArrayForEach(o, j) {
        char v[200];
        wchar_t file[200];
        text_of(o, "id", v, sizeof v);
        if (strcmp(v, note)) continue;
        text_of(o, "picture", v, sizeof v);
        if (v[0] && !strpbrk(v, "/\\:") && MultiByteToWideChar(CP_UTF8, 0, v, -1, file, 200)) out = (uint8_t*)fb_read(file, n);
        break;
    }
    cJSON_Delete(j);
    return out;
}

/* what one has said already: the option ("good" or "change" for a task) and the words; "" when nothing */
static void said_there(const char* item, char option[48], char* text, size_t cap)
{
    char who[40];
    uint32_t slot = 0;
    option[0] = text[0] = 0;
    role(&slot);
    me(who, sizeof who, slot);
    if (item[0] == '?') { const reply* p = word_of(item + 1, who); if (p) { snprintf(option, 48, "%s", p->option); snprintf(text, cap, "%s", p->text); } return; }
    for (int i = 0; i < B.tasks; i++) if (!strcmp(B.t[i].id, item)) { const answer* a = answer_of(&B.t[i], who); if (a) { snprintf(option, 48, a->good ? "good" : "change"); snprintf(text, cap, "%s", a->text); } }
}
/* what one has written and not sent for a task or a question; make: with a new one, in a question with what one has said there already */
static draft* draft_of(const char* item, bool make)
{
    if (!B.drafts) B.drafts = calloc(DRAFTS, sizeof *B.drafts);
    if (!B.drafts || !item[0]) return NULL;
    draft* d = &B.drafts[0];
    for (int i = 0; i < DRAFTS; i++) { if (!strcmp(B.drafts[i].of, item)) { B.drafts[i].used = now_s(); return &B.drafts[i]; } if (B.drafts[i].used < d->used) d = &B.drafts[i]; }
    if (!make) return NULL;
    memset(d, 0, sizeof *d);
    snprintf(d->of, sizeof d->of, "%s", item);
    d->used = now_s();
    if (item[0] != '#') {
        char option[48];
        static char text[2400];
        wchar_t w[1200];
        int k = 0;
        said_there(item, option, text, sizeof text);
        snprintf(d->option, sizeof d->option, "%s", option);
        if (MultiByteToWideChar(CP_UTF8, 0, text, -1, w, 1200)) for (wchar_t* p = w; *p && k < 1197; p++) { if (*p == L'\n') d->text[k++] = L'\r'; d->text[k++] = *p; }
    }
    return d;
}

/* as it goes to the host: without \r, and nothing empty at the end */
static void plain(const wchar_t* w, char* out, size_t cap)
{
    char raw[3600] = "";
    size_t n = 0;
    WideCharToMultiByte(CP_UTF8, 0, w, -1, raw, sizeof raw, NULL, NULL);
    raw[sizeof raw - 1] = 0;
    for (char* p = raw; *p && n < cap - 1; p++) if (*p != '\r') out[n++] = *p;
    while (n == cap - 1 && n && ((uint8_t)out[n - 1] & 0xC0) == 0x80) n--;      /* (never half a letter) */
    while (n && (out[n - 1] == ' ' || out[n - 1] == '\n')) n--;
    out[n] = 0;
}
/* is something picked or written here that the others don't have yet? */
static bool unsent(const char* item)
{
    const draft* d = draft_of(item, false);
    char option[48];
    static char text[3600], there[2400];
    if (!d) return false;
    if (item[0] == '#') return d->text[0] != 0;
    said_there(item, option, there, sizeof there);
    plain(d->text, text, sizeof text);
    return strcmp(d->option, option) || strcmp(text, there);
}

/* ------------------------------------------------------------------ the window */

static RECT box(int x, int y, int w, int h) { RECT r = { x, y, x + w, y + h }; return r; }
static int U(double v) { return (int)(v * B.px / 1080.0 + 0.5); }
static void fill(HDC dc, RECT r, COLORREF c) { SetDCBrushColor(dc, c); FillRect(dc, &r, GetStockObject(DC_BRUSH)); }
static int say(HDC dc, int font, COLORREF c, RECT r, const char* s, UINT how)
{
    wchar_t t[3600];
    if (!MultiByteToWideChar(CP_UTF8, 0, s, -1, t, 3600)) return 0;
    SelectObject(dc, B.font[font]);
    SetTextColor(dc, c);
    return DrawTextW(dc, t, -1, &r, how | DT_NOPREFIX);
}
/* the same in one line, and how wide it was */
static int say_on(HDC dc, int font, COLORREF c, RECT r, const char* s)
{
    wchar_t t[400];
    RECT q = { 0, 0, 0, 0 };
    if (!MultiByteToWideChar(CP_UTF8, 0, s, -1, t, 400)) return 0;
    SelectObject(dc, B.font[font]);
    DrawTextW(dc, t, -1, &q, DT_CALCRECT | DT_SINGLELINE | DT_NOPREFIX);
    say(dc, font, c, r, s, DT_LEFT | DT_SINGLELINE | DT_END_ELLIPSIS);
    return q.right;
}
static void spot(RECT r, int what, int n) { if (B.areas < 96) { B.area[B.areas].r = r; B.area[B.areas].what = what; B.area[B.areas++].n = n; } }
/* ---- how it looks. Everything is measured in U( n ), 1080 of them from top to bottom and 1920 across, for every screen; there is one card, one tag, one heading, one button and one page: a question
   is a task that waits for an answer */
#define INK RGB(232, 228, 210)
#define SOFT RGB(206, 206, 196)
#define DIM RGB(150, 156, 158)
#define GOLD RGB(232, 184, 92)
#define GOOD RGB(120, 206, 140)
#define TURN RGB(240, 150, 84)
#define GROUND RGB(8, 17, 26)
#define PALE RGB(12, 24, 35)
#define CARD RGB(18, 33, 46)
#define CARDHOT RGB(30, 50, 66)
#define TAGS RGB(9, 19, 28)
#define FIELD RGB(16, 28, 40)
#define LINES RGB(74, 68, 56)
#define EDGE RGB(150, 112, 58)
#define NONE CLR_INVALID

/* a box with its corners cut */
static void cut(HDC dc, RECT r, int c, COLORREF in, COLORREF edge, int thick)
{
    POINT p[8] = { { r.left + c, r.top }, { r.right - 1 - c, r.top }, { r.right - 1, r.top + c }, { r.right - 1, r.bottom - 1 - c }, { r.right - 1 - c, r.bottom - 1 }, { r.left + c, r.bottom - 1 }, { r.left, r.bottom - 1 - c }, { r.left, r.top + c } };
    HPEN pen = edge == NONE ? (HPEN)GetStockObject(NULL_PEN) : CreatePen(PS_SOLID, thick < 1 ? 1 : thick, edge);
    HGDIOBJ was = SelectObject(dc, pen), had = SelectObject(dc, GetStockObject(in == NONE ? NULL_BRUSH : DC_BRUSH));
    if (in != NONE) SetDCBrushColor(dc, in);
    Polygon(dc, p, 8);
    SelectObject(dc, was); SelectObject(dc, had);
    if (edge != NONE) DeleteObject(pen);
}
static void line(HDC dc, int x0, int y0, int x1, int y1, COLORREF c) { RECT r = { x0, y0, x1 > x0 ? x1 : x0 + 1, y1 > y0 ? y1 : y0 + 1 }; fill(dc, r, c); }
static int wide_of(HDC dc, int font, const char* s)
{
    wchar_t t[400];
    RECT q = { 0, 0, 0, 0 };
    if (!MultiByteToWideChar(CP_UTF8, 0, s, -1, t, 400)) return 0;
    SelectObject(dc, B.font[font]);
    DrawTextW(dc, t, -1, &q, DT_CALCRECT | DT_SINGLELINE | DT_NOPREFIX);
    return q.right;
}
/* measuring is what costs most, and most texts are the ones of the last picture: what was measured is kept (which font, how wide, how large the board, and which text) */
static struct { uint64_t key; int high; } g_measured[4096];
static uint64_t text_key(int font, int wide, const char* s)
{
    uint64_t h = 1469598103934665603ull ^ (uint64_t)(uint32_t)font * 0x9E3779B97F4A7C15ull ^ (uint64_t)(uint32_t)wide << 20 ^ (uint64_t)(uint32_t)B.px << 44;
    for (; *s; s++) h = (h ^ (uint8_t)*s) * 1099511628211ull;
    return h ? h : 1;
}
static int tall(HDC dc, int font, int wide, const char* s, int most)
{
    wchar_t t[3600];
    RECT r = { 0, 0, wide, 0 };
    if (!s[0]) return 0;
    uint64_t key = text_key(font, wide, s);
    size_t at = (size_t)(key >> 7) % 4096;
    if (g_measured[at].key == key) return g_measured[at].high < most ? g_measured[at].high : most;
    if (!MultiByteToWideChar(CP_UTF8, 0, s, -1, t, 3600)) return 0;
    SelectObject(dc, B.font[font]);
    DrawTextW(dc, t, -1, &r, DT_CALCRECT | DT_WORDBREAK | DT_NOPREFIX);
    g_measured[at].key = key; g_measured[at].high = r.bottom;
    return r.bottom < most ? r.bottom : most;
}
static COLORREF half(COLORREF c) { return RGB(GetRValue(c) / 2, GetGValue(c) / 2, GetBValue(c) / 2); }

/* the word in gold, how many in a tag, a line to the end of the column and a small diamond. note: a word at the end of the line that can be clicked (what), or NULL */
static void heading(HDC dc, int x, int y, int w, const char* s, int n, const char* note, int what)
{
    int l = say_on(dc, CAPS22, GOLD, box(x, y, w, U(32)), s), end = x + w;
    if (n >= 0) {
        char t[16];
        snprintf(t, sizeof t, "%d", n);
        int tw = wide_of(dc, BOLD19, t) + U(16);
        if (tw < U(30)) tw = U(30);
        RECT r = box(x + l + U(12), y + U(3), tw, U(24));
        fill(dc, r, TAGS);
        say(dc, BOLD19, INK, r, t, DT_CENTER | DT_VCENTER | DT_SINGLELINE);
        l += U(12) + tw;
    }
    if (note) {
        int nw = wide_of(dc, TEXT17, note);
        RECT r = box(end - nw, y, nw, U(30));
        say(dc, TEXT17, what && B.hot == what * 1000 ? TURN : DIM, r, note, DT_RIGHT | DT_VCENTER | DT_SINGLELINE);
        if (what) spot(r, what, 0);
        end -= nw + U(12);
    }
    int my = y + U(16), d = U(5);
    if (end - U(10) > x + l + U(14)) {
        line(dc, x + l + U(14), my, end - U(10), my, LINES);
        POINT p[4] = { { end - 2 * d, my }, { end - d, my - d }, { end, my }, { end - d, my + d } };
        HGDIOBJ was = SelectObject(dc, GetStockObject(NULL_PEN)), had = SelectObject(dc, GetStockObject(DC_BRUSH));
        SetDCBrushColor(dc, EDGE);
        Polygon(dc, p, 4);
        SelectObject(dc, was); SelectObject(dc, had);
    }
}
/* a small word on a dark ground; where the next one goes. Nothing, when it doesn't fit any more */
static int tag(HDC dc, int x, int y, int end, const char* s, COLORREF c)
{
    int w = wide_of(dc, TEXT17, s) + 2 * U(8) + 2;
    if (x + w > end) { w = end - x; if (w < U(60)) return end; }
    RECT r = box(x, y, w, U(24));
    fill(dc, r, TAGS);
    InflateRect(&r, -U(8), 0);
    say(dc, TEXT17, c, r, s, DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_END_ELLIPSIS);
    return x + w + U(6);
}
static void push_button(HDC dc, RECT r, int what, int n, const char* s, bool main)
{
    bool hot = B.hot == what * 1000 + n;
    cut(dc, r, U(8), main ? (hot ? RGB(250, 204, 112) : GOLD) : hot ? CARDHOT : CARD, main ? GOLD : hot ? GOLD : EDGE, U(2));
    say(dc, BOLD22, main ? RGB(16, 22, 30) : INK, r, s, DT_CENTER | DT_VCENTER | DT_SINGLELINE);
    spot(r, what, n);
}
/* a picture as large as fits into a place, from its left upper corner; a click on it does `what`. How high it is */
static int draw_picture(HDC dc, int which, RECT at, int what)
{
    OLE_XSIZE_HIMETRIC pw = 0;
    OLE_YSIZE_HIMETRIC ph = 0;
    IPicture_get_Width(B.picture[which], &pw); IPicture_get_Height(B.picture[which], &ph);
    int iw = at.right - at.left - U(4), ih = pw ? (int)((double)iw * ph / pw) : 0, room = at.bottom - at.top - U(4);
    if (ih > room) { ih = room; iw = ph ? (int)((double)ih * pw / ph) : 0; }
    if (iw <= 0 || ih <= 0) return 0;
    RECT f = box(at.left, at.top, iw + U(4), ih + U(4));
    fill(dc, f, B.hot == what * 1000 + which ? GOLD : LINES);
    SetStretchBltMode(dc, HALFTONE);
    IPicture_Render(B.picture[which], dc, at.left + U(2), at.top + U(2), iw, ih, 0, ph, pw, -ph, NULL);
    spot(f, what, which);
    return ih + U(4);
}

/* how far a column (in cards) or a long page (in pixels) has gone up here. The page says how far it should; here there may be less of it */
static const int STEP[6] = { 0, 0, 0, 0, 32, 32 };
static bool is_large(void) { return B.large && B.picture[B.large - 1]; }
static int gone_up(int k) { int v = B.page.scroll[k] * (k < 4 ? 1 : U(STEP[k])); return v < B.limit[k] ? v : B.limit[k]; }
static void limit(int k, int most) { if (most < 0) most = 0; if (B.limit[k] != most) { int before = gone_up(k); B.limit[k] = most; if (gone_up(k) != before && B.w) again(); } }

/* what somebody else is just writing for `item`. How high it is; paint false: only measured */
static int written(HDC dc, const char* item, int x, int y, int wide, bool paint_it)
{
    uint32_t seat = 0;
    int begun = y;
    role(&seat);
    for (uint32_t s = 0; s < 8; s++) {
        if (s == seat || !B.writes[s] || now_s() - B.writes[s] > 5 || strcmp(B.live[s].item, item) || (!B.live[s].text[0] && !B.live[s].option[0])) continue;
        char name[40];
        static char l[3500];
        me(name, sizeof name, s);
        const char* pick = "";
        if (item[0] == '?') { for (int i = 0; i < B.questions; i++) if (!strcmp(B.q[i].id, item + 1)) for (int o = 0; o < B.q[i].options; o++) if (!strcmp(B.q[i].o[o].id, B.live[s].option)) pick = B.q[i].o[o].text; }
        else pick = !strcmp(B.live[s].option, "good") ? "Good" : !strcmp(B.live[s].option, "change") ? "Needs changes" : "";
        if (pick[0]) snprintf(l, sizeof l, "%s has picked, not sent: %s%s%s", name, pick, B.live[s].text[0] ? "\n" : "", B.live[s].text); else snprintf(l, sizeof l, "%s is writing: %s", name, B.live[s].text);
        int h = tall(dc, TEXT20, wide, l, U(400));
        if (paint_it) say(dc, TEXT20, GOLD, box(x, y, wide, h), l, DT_LEFT | DT_WORDBREAK);
        y += h + U(10);
    }
    return y - begun;
}

/* ---- the columns */
static COLORREF seat_color(const char* player)
{
    for (uint32_t k = 0; k < 8; k++) { char name[40]; me(name, sizeof name, k); if (!strcmp(name, player)) { uint32_t c = pt_color(k); if (c) return RGB(c >> 16 & 255, c >> 8 & 255, c & 255); } }
    for (int i = 0; i < B.people; i++) { if (!_stricmp(B.who[i].name, player)) return color_of(i); for (int k = 0; k < B.who[i].called; k++) if (!_stricmp(B.who[i].players[k], player)) return color_of(i); }
    return GOOD;
}
/* who is in the game and hasn't answered a question */
static int silent(const question* q, char* out, size_t cap)
{
    int n = 0, one = decides(q->review);
    uint32_t mine = 0;
    int r = role(&mine);
    if (out) out[0] = 0;
    if (one >= 0) { if (decision_of(q)) return 0; if (out) snprintf(out, cap, "%s", B.who[one].name); return 1; }
    for (uint32_t s = 0; s < 8; s++) {
        sg_net_player_info p = { .size = sizeof p };
        if (r ? sg_net_player_info_get(B.game, s, &p) != SG_OK || !p.connected : s != mine) continue;
        char name[40];
        me(name, sizeof name, s);
        if (word_of(q->id, name)) continue;
        if (out) snprintf(out + strlen(out), cap - strlen(out), "%s%s", n ? ", " : "", name);
        n++;
    }
    return n;
}
/* the questions in their order, the same for everybody: what waits for somebody's answer, what everybody has answered, and what is decided (-1: the line that folds it away) */
static int question_order(int* order, int* waiting)
{
    int n = 0, closed = 0;
    *waiting = 0;
    for (int turn = 0; turn < 2; turn++)
        for (int i = 0; i < B.questions; i++) {
            if (B.q[i].closed || !of_them(&B.q[i]) || (searching() && !B.hit_q[i]) || (silent(&B.q[i], NULL, 0) == 0) != (turn == 1)) continue;
            if (!turn) ++*waiting;
            order[n++] = i;
        }
    if (searching()) {      /* (what is decided is found too, without unfolding it) */
        for (int i = 0; i < B.questions; i++) if (B.q[i].closed && of_them(&B.q[i]) && B.hit_q[i]) order[n++] = i;
        best_first(order, n, B.hit_q);
        return n;
    }
    for (int i = 0; i < B.questions; i++) closed += B.q[i].closed && of_them(&B.q[i]);
    if (closed) { order[n++] = -1; if (B.closed) for (int i = 0; i < B.questions; i++) if (B.q[i].closed && of_them(&B.q[i])) order[n++] = i; }
    return n;
}
static int column_order(int k, int* order, int* waiting) { return k == 0 ? question_order(order, waiting) : in_column(k - 1, order, waiting); }
static int card_high(HDC dc, int w, const char* title) { return wide_of(dc, BOLD21, title) > w - U(36) ? U(122) : U(96); }

static const char* when(const char* time);
/* THE card: a task or a question */
static bool missing_any(const task* t, const question* q) { return t ? !to_change(t) && missing(t, NULL, 0) : silent(q, NULL, 0); }
static void card(HDC dc, RECT r, int k, int n, const char* mine)
{
    const task* t = k ? &B.t[n] : NULL;
    const question* q = k ? NULL : &B.q[n];
    const char* title = t ? t->title : q->title;
    char item[52], who[200], s[260];
    if (t) snprintf(item, sizeof item, "%.47s", t->id); else snprintf(item, sizeof item, "?%.47s", q->id);
    const answer* a = t ? answer_of(t, mine) : NULL;
    const reply* p = q ? word_of(q->id, mine) : NULL;
    const char* review = t ? t->review : q->review;
    int judge = decides(review);
    bool asks = q ? !q->closed : k == 2, mine_counts = counts(review, mine), waits = asks && !a && !p && mine_counts && !(t && to_change(t)), said = asks && (a || p), pale = k == 3 || (q && q->closed) || (asks && !waits && (said || !missing_any(t, q))), hot = B.hot == (t ? 1000 : 20000) + n || (k == 3 && B.hot == 8000 + n);
    int person = t ? t->person : person_of(q->who);
    COLORREF c = person < 0 ? RGB(80, 100, 116) : color_of(person);
    cut(dc, r, U(8), hot ? CARDHOT : pale ? PALE : CARD, waits || hot ? GOLD : LINES, U(waits || hot ? 2 : 1));
    fill(dc, box(r.left + U(1), r.top + U(10), U(5), r.bottom - r.top - U(20)), pale ? half(c) : c);
    say(dc, BOLD21, pale && !hot ? DIM : INK, box(r.left + U(18), r.top + U(12), r.right - r.left - U(34), r.bottom - r.top - U(50)), title, DT_LEFT | DT_WORDBREAK | DT_END_ELLIPSIS | DT_EDITCONTROL | DT_NOPREFIX);
    int x = r.left + U(18), y = r.bottom - U(35), end = r.right - U(10);
    if (k == 3) {
        int l = wide_of(dc, TEXT17, "Remove") + U(8);
        RECT off = box(end - l, y, l, U(24));
        say(dc, TEXT17, B.hot == 8000 + n ? TURN : DIM, off, "Remove", DT_RIGHT | DT_VCENTER | DT_SINGLELINE);
        end -= l + U(8);
    }
    if (q) x = tag(dc, x, y, end, "Question", DIM);
    if (person >= 0 && x < end) x = tag(dc, x, y, end, B.who[person].name, c);
    if (t && t->prio == 2 && k < 3 && x < end) x = tag(dc, x, y, end, "High", TURN);
    if (t && k == 1 && t->time[0] && x < end) x = tag(dc, x, y, end, when(t->time), DIM);
    if (k == 3 && x < end) x = tag(dc, x, y, end, "Good", GOOD);
    if (q && q->closed && x < end) { snprintf(s, sizeof s, "%.200s", q->decided[0] ? q->decided : "decided"); x = tag(dc, x, y, end, s, GOOD); }
    if (asks && x < end) {
        if (unsent(item)) x = tag(dc, x, y, end, "not sent yet", TURN);
        else if (waits) x = tag(dc, x, y, end, judge >= 0 ? "You decide" : B.people > 1 ? "Both decide" : "Your answer?", GOLD);
        else if (!a && !p) { if (judge >= 0) { snprintf(s, sizeof s, "%s decides", B.who[judge].name); x = tag(dc, x, y, end, s, color_of(judge)); } else x = tag(dc, x, y, end, "Both decide", DIM); }
        else if (a) x = tag(dc, x, y, end, a->good ? "You: good" : "You: changes", a->good ? GOOD : TURN);
        else {
            const char* what = p->text;
            for (int i = 0; i < q->options; i++) if (!strcmp(q->o[i].id, p->option)) what = q->o[i].text;
            snprintf(s, sizeof s, "You: %.40s", what);
            x = tag(dc, x, y, end, s, GOOD);
        }
        /* what the others have said, or that they are waited for */
        if (t) for (int i = 0; i < B.answers && x < end; i++) if (B.a[i].round == t->round && !strcmp(B.a[i].task, t->id) && strcmp(B.a[i].player, mine)) { snprintf(s, sizeof s, "%s: %s", B.a[i].player, B.a[i].good ? "good" : "changes"); x = tag(dc, x, y, end, s, B.a[i].good ? GOOD : TURN); }
        if (!waits && said && x < end && (t ? !to_change(t) && missing(t, who, sizeof who) : silent(q, who, sizeof who))) { snprintf(s, sizeof s, "waiting for %s", who); tag(dc, x, y, end, s, DIM); }
    }
    spot(r, t ? 1 : 20, n);
    if (k == 3) spot(box(r.right - U(90), y - U(6), U(90), U(36)), 8, n);
}
/* what is written in a thing, all of it: its title first */
static void search(void)
{
    const char* t[64];
    if (!searching()) return;
    for (int i = 0; i < B.tasks; i++) {
        int n = 0;
        t[n++] = B.t[i].title; t[n++] = B.t[i].text; t[n++] = B.t[i].chat; t[n++] = B.t[i].person >= 0 ? B.who[B.t[i].person].name : NULL;
        for (int k = 0; k < B.answers && n < 64; k++) if (!strcmp(B.a[k].task, B.t[i].id)) t[n++] = B.a[k].text;
        B.hit_t[i] = fd_fits(B.page.find, t, n);
    }
    for (int i = 0; i < B.questions; i++) {
        int n = 0;
        t[n++] = B.q[i].title; t[n++] = B.q[i].text; t[n++] = B.q[i].decided;
        for (int k = 0; k < B.q[i].options; k++) { t[n++] = B.q[i].o[k].text; t[n++] = B.q[i].o[k].more; }
        for (int k = 0; k < B.replies && n < 64; k++) if (!strcmp(B.p[k].question, B.q[i].id)) t[n++] = B.p[k].text;
        B.hit_q[i] = fd_fits(B.page.find, t, n);
    }
    for (int i = 0; i < B.saids; i++) { t[0] = NULL; t[1] = B.s[i].text; t[2] = B.s[i].from; B.hit_s[i] = fd_fits(B.page.find, t, 3); }
}

static void columns(HDC dc, const char* mine)
{
    static const char* const HEAD[4] = { "QUESTIONS", "IN PROGRESS", "REVIEW", "FINISHED" };
    static int order[TASKS + QUESTIONS + 1];
    int w = U(354), top = U(150), low = U(1030);
    for (int k = 0; k < 4; k++) {
        int x = U(52) + k * U(372), waiting, n = column_order(k, order, &waiting), high = 0, last = n, closed = B.questions - open_questions();
        #define HIGH(i) (order[i] < 0 ? U(40) : card_high(dc, w, k ? B.t[order[i]].title : B.q[order[i]].title))
        /* so far down that the last card is the lowest: no further */
        while (last > 0 && high + HIGH(last - 1) <= low - top) { last--; high += HIGH(last) + U(10); }
        limit(k, last);
        int from = gone_up(k), y = top, i = from;
        bool ask = B.sure && now_s() - B.sure < 5;
        heading(dc, x, U(112), w, HEAD[k], k == 0 && !searching() ? open_questions() : n, k == 3 && n && !searching() ? ask ? "click again: remove all" : "Remove all" : NULL, k == 3 && n && !searching() ? 9 : 0);
        for (; i < n; i++) {
            int h = HIGH(i);
            if (y + h > (i + 1 < n ? low - U(34) : low)) break;
            if (order[i] < 0) {
                char s[60];
                RECT r = box(x, y, w, U(30));
                snprintf(s, sizeof s, "%s  Decided  %d", B.closed ? "\xE2\x96\xBC" : "\xE2\x96\xB6", closed);
                say(dc, TEXT20, B.hot == 26000 ? GOLD : DIM, r, s, DT_LEFT | DT_VCENTER | DT_SINGLELINE);
                spot(r, 26, 0);
            } else card(dc, box(x, y, w, h), k, order[i], mine);
            y += h + U(10);
        }
        char s[60];
        if (from) { snprintf(s, sizeof s, "%d above", from); int l = wide_of(dc, TEXT17, s); if (k < 3) { fill(dc, box(x + w - l - U(12), U(112), l + U(14), U(32)), GROUND); say(dc, TEXT17, DIM, box(x + w - l, U(112), l + U(2), U(30)), s, DT_RIGHT | DT_VCENTER | DT_SINGLELINE); } }
        if (i < n) { snprintf(s, sizeof s, "%d more", n - i); say(dc, TEXT20, DIM, box(x, y + U(2), w, U(28)), s, DT_CENTER | DT_VCENTER | DT_SINGLELINE); }
    }
}

/* a time as one says it: 15:20, and with the day when that wasn't today */
static const char* when(const char* time)
{
    static char out[24];
    SYSTEMTIME now;
    char today[16];
    if (strlen(time) < 16) return time;
    GetLocalTime(&now);
    snprintf(today, sizeof today, "%04d-%02d-%02d", now.wYear, now.wMonth, now.wDay);
    if (strncmp(today, time, 10)) snprintf(out, sizeof out, "%.11s", time + 5); else snprintf(out, sizeof out, "%.5s", time + 11);
    return out;
}

/* ---- the talk with whoever keeps the tasks: always there, at the right of the columns; the newest at the bottom, the field under it */
static void talk_column(HDC dc)
{
    int x = U(1556), w = U(312), low = U(1024), field = U(B.in_talk ? 124 : 52), floor = low - field - U(14), from = U(150), y, all;
    line(dc, U(1538), U(112), U(1538) + 1, U(1030), LINES);
    heading(dc, x, U(112), w, "TALK", unseen() ? unseen() : -1, NULL, 0);
    if (B.w && now_s() - B.talk_since > 3) see_talk();
    HRGN clip = CreateRectRgn(x, from, x + w, floor);
    SelectClipRgn(dc, clip);
    int up = gone_up(5), live = written(dc, "#talk", x, 0, w, false);
    y = floor + up - live;
    written(dc, "#talk", x, y, w, true);
    all = live;
    for (int i = B.saids - 1; i >= 0; i--) {
        const said* s = &B.s[i];
        if (searching() && !B.hit_s[i]) continue;
        int h = tall(dc, TEXT20, w, s->text, 1 << 20), high = h + U(26) + U(16);
        y -= high; all += high;
        if (y > floor || y + high < from) continue;
        char name[44];
        snprintf(name, sizeof name, "%s", s->from);
        if (name[0] >= 'a' && name[0] <= 'z') name[0] -= 32;
        say(dc, BOLD19, s->game ? seat_color(s->from) : GOLD, box(x, y, w - U(90), U(26)), name, DT_LEFT | DT_SINGLELINE | DT_END_ELLIPSIS);
        say(dc, TEXT17, DIM, box(x, y + U(2), w, U(24)), when(s->time), DT_RIGHT | DT_SINGLELINE);
        say(dc, TEXT20, INK, box(x, y + U(26), w, h), s->text, DT_LEFT | DT_WORDBREAK);
    }
    SelectClipRgn(dc, NULL);
    DeleteObject(clip);
    if (!B.saids || all == live) say(dc, TEXT20, DIM, box(x, from, w, U(30)), B.saids ? "Nothing here." : "Nothing yet.", DT_LEFT | DT_SINGLELINE);
    limit(5, all - (floor - from));
    RECT r = box(x, low - field, w, field);
    cut(dc, r, U(8), FIELD, B.in_talk || B.hot == 41000 ? GOLD : LINES, 1);
    B.edit_at = box(r.left + U(12), r.top + U(8), w - U(24), field - U(16));
    if (!B.in_talk) { say(dc, TEXT20, DIM, box(x + U(16), r.top, w - U(32), field), unsent("#talk") ? "Go on writing..." : "Write to the Taskmaster...", DT_LEFT | DT_VCENTER | DT_SINGLELINE); spot(r, 41, 0); }
}

/* ---- what's new: when it came and how at the left, what it is at the right */
static void news_page(HDC dc)
{
    int top = U(118), low = U(1024), x = U(330), w = U(1380), all = 0, fresh = new_ones(B.before);
    push_button(dc, box(U(52), U(46), U(140), U(42)), 3, 0, "Back", false);
    say(dc, CAPS34, GOLD, box(U(212), U(42), U(700), U(50)), "WHAT'S NEW", DT_LEFT | DT_SINGLELINE | DT_VCENTER);
    HRGN clip = CreateRectRgn(U(40), top, U(1880), low);
    SelectClipRgn(dc, clip);
    int up = gone_up(4);
    for (int i = 0; i < B.changes; i++) {
        const change* c = &B.c[i];
        int y = top + all - up, h = 0;
        for (const char* p = c->items; *p;) {
            char l[sizeof c->items];
            size_t n = strcspn(p, "\n");
            snprintf(l, sizeof l, "%.*s", (int)n, p);
            int lh = tall(dc, TEXT24, w, l, 1 << 20), at = y + h;
            if (at < low && at + lh > top) {
                POINT d[4] = { { x - U(24), at + U(16) }, { x - U(18), at + U(10) }, { x - U(12), at + U(16) }, { x - U(18), at + U(22) } };
                HGDIOBJ was = SelectObject(dc, GetStockObject(NULL_PEN)), had = SelectObject(dc, GetStockObject(DC_BRUSH));
                SetDCBrushColor(dc, i < fresh ? GOLD : EDGE);
                Polygon(dc, d, 4);
                SelectObject(dc, was); SelectObject(dc, had);
                say(dc, TEXT24, INK, box(x, at, w, lh), l, DT_LEFT | DT_WORDBREAK);
            }
            h += lh + U(8);
            p += n + (p[n] != 0);
        }
        if (h < U(92)) h = U(92);
        if (y < low && y + h > top) {
            char v[64];
            int l = say_on(dc, BOLD22, GOLD, box(U(52), y, U(230), U(30)), when(c->time));
            if (i < fresh) tag(dc, U(52) + l + U(12), y + U(3), U(300), "NEW", GOOD);
            snprintf(v, sizeof v, "Version %s", c->version);
            if (c->version[0]) say(dc, TEXT20, INK, box(U(52), y + U(30), U(240), U(26)), v, DT_LEFT | DT_SINGLELINE | DT_END_ELLIPSIS);
            say(dc, TEXT17, DIM, box(U(52), y + U(c->version[0] ? 58 : 32), U(250), U(24)), c->restart ? "with a restart" : "came while you played", DT_LEFT | DT_SINGLELINE);
            if (i + 1 < B.changes) line(dc, U(52), y + h + U(12), U(1868), y + h + U(12), LINES);
        }
        all += h + U(30);
    }
    SelectClipRgn(dc, NULL);
    DeleteObject(clip);
    limit(4, all - (low - top));
    if (gone_up(4) < B.limit[4]) say(dc, TEXT17, DIM, box(U(330), U(1030), U(1380), U(20)), "more below", DT_LEFT | DT_SINGLELINE | DT_VCENTER);
}

/* what a player says to what is open: 0 nothing yet, 1 writes, 2 has picked and not sent, 3 sent */
typedef struct says { char name[40], option[48], text[3700]; int state; } says;
static bool there_is(uint32_t k) { sg_net_player_info i = { .size = sizeof i }; return sg_net_player_info_get(B.game, k, &i) == SG_OK && i.connected; }
static says says_of(uint32_t k, uint32_t seat, const task* t, const question* q)
{
    static says s;
    memset(&s, 0, sizeof s);
    me(s.name, sizeof s.name, k);
    const answer* a = t ? answer_of(t, s.name) : NULL;
    const reply* p = q ? word_of(q->id, s.name) : NULL;
    if (a) { s.state = 3; snprintf(s.option, sizeof s.option, "%s", a->good ? "good" : "change"); snprintf(s.text, sizeof s.text, "%s", a->text); }
    if (p) { s.state = 3; snprintf(s.option, sizeof s.option, "%s", p->option); snprintf(s.text, sizeof s.text, "%s", p->text); }
    if (k == seat) {
        const draft* d = draft_of(B.item, false);
        if (d && unsent(B.item)) {
            snprintf(s.option, sizeof s.option, "%s", d->option);
            s.text[0] = 0;
            if (B.writing && !B.in_talk && B.edit) { wchar_t w[1200] = L""; GetWindowTextW(B.edit, w, 1200); plain(w, s.text, sizeof s.text); } else plain(d->text, s.text, sizeof s.text);
            s.state = d->option[0] ? 2 : s.text[0] ? 1 : a || p ? 3 : 0;
        }
    } else if (B.writes[k] && now_s() - B.writes[k] < 5 && !strcmp(B.live[k].item, B.item) && (B.live[k].option[0] || B.live[k].text[0])) {
        snprintf(s.option, sizeof s.option, "%s", B.live[k].option); snprintf(s.text, sizeof s.text, "%s", B.live[k].text);
        s.state = s.option[0] ? 2 : 1;
    }
    return s;
}
static bool is_here(const char* player) { for (uint32_t k = 0; k < 8; k++) { char name[40]; if (there_is(k)) { me(name, sizeof name, k); if (!strcmp(name, player)) return true; } } return false; }
static const char* option_text(const question* q, const char* id)
{
    if (!q) return !strcmp(id, "good") ? "Good" : !strcmp(id, "change") ? "Needs changes" : "";
    for (int o = 0; o < q->options; o++) if (!strcmp(q->o[o].id, id)) return q->o[o].text;
    return "";
}
/* the names of all who have picked it, on the upper edge of an option: full in their colour when it is sent, only its edge while it isn't */
static void who_picked(HDC dc, RECT r, const char* id, const task* t, const question* q)
{
    uint32_t seat = 0;
    int right = r.right - U(18);
    role(&seat);
    for (int k = 7; k >= 0; k--) {
        if (!there_is((uint32_t)k)) continue;
        says s = says_of((uint32_t)k, seat, t, q);
        if (s.state < 2 || strcmp(s.option, id)) continue;
        uint32_t c = pt_color((uint32_t)k);
        COLORREF own = c ? RGB(c >> 16 & 255, c >> 8 & 255, c & 255) : GOLD;
        char l[60];
        snprintf(l, sizeof l, s.state == 3 ? "\xE2\x9C\x93 %s" : "%s", s.name);
        int wide = wide_of(dc, BOLD19, l) + U(22);
        RECT p = { right - wide, r.top - U(13), right, r.top + U(14) };
        cut(dc, p, U(6), s.state == 3 ? own : GROUND, own, U(2));
        say(dc, BOLD19, s.state == 3 ? RGB(12, 18, 26) : own, p, l, DT_CENTER | DT_VCENTER | DT_SINGLELINE);
        right -= wide + U(8);
    }
}
/* everybody and what they say, beside each other: in the half that is empty without pictures */
static void you_say(HDC dc, const task* t, const question* q)
{
    int x = U(1216), w = U(652), y = U(122), n = 0, with = 0;
    uint32_t seat = 0;
    bool differ = false;
    char first[48] = "";
    role(&seat);
    for (uint32_t k = 0; k < 8; k++) if (there_is(k)) { says s = says_of(k, seat, t, q); n++; if (s.state >= 2 && s.option[0]) { if (with++ && strcmp(first, s.option)) differ = true; snprintf(first, sizeof first, "%s", s.option); } }
    if (n < 2) return;
    heading(dc, x, y, w, n == 2 ? "WHAT YOU TWO SAY" : "WHAT YOU SAY", -1, NULL, 0);
    y += U(46);
    say(dc, BOLD22, with < n ? DIM : differ ? TURN : GOOD, box(x, y, w, U(30)), with < n ? "Not everybody has picked yet" : differ ? "You differ" : "You agree", DT_LEFT | DT_SINGLELINE);
    int judge = decides(q ? q->review : t->review);
    char l0[80];
    if (judge >= 0) snprintf(l0, sizeof l0, "%s decides", B.who[judge].name); else snprintf(l0, sizeof l0, "%s", "Both decide");
    say(dc, BOLD22, judge >= 0 ? color_of(judge) : DIM, box(x, y, w, U(30)), l0, DT_RIGHT | DT_SINGLELINE);
    y += U(48);
    for (uint32_t k = 0; k < 8 && y < U(960); k++) {
        if (!there_is(k)) continue;
        says s = says_of(k, seat, t, q);
        uint32_t c = pt_color(k);
        COLORREF own = c ? RGB(c >> 16 & 255, c >> 8 & 255, c & 255) : GOLD;
        const char* what = s.option[0] ? option_text(q, s.option) : s.state == 0 ? "thinking..." : "";
        int in = w - U(36), h1 = what[0] ? tall(dc, BOLD22, in, what, U(120)) : 0, h2 = s.text[0] ? tall(dc, TEXT21, in, s.text, U(260)) : 0, h = U(24) + U(30) + (h1 ? h1 + U(6) : 0) + (h2 ? h2 + U(6) : 0) + U(12);
        RECT r = box(x, y, w, h);
        cut(dc, r, U(8), CARD, s.state >= 2 ? own : LINES, U(s.state == 3 ? 2 : 1));
        fill(dc, box(x + U(1), y + U(10), U(5), h - U(20)), own);
        char l[60];
        snprintf(l, sizeof l, k == seat ? "%s (you)" : "%s", s.name);
        say(dc, BOLD22, own, box(x + U(20), y + U(14), in, U(30)), l, DT_LEFT | DT_SINGLELINE);
        say(dc, TEXT20, s.state == 3 ? GOOD : s.state ? GOLD : DIM, box(x + U(20), y + U(16), w - U(36), U(28)), s.state == 3 ? "sent" : s.state == 2 ? "picked, not sent" : s.state == 1 ? "writing..." : "", DT_RIGHT | DT_SINGLELINE);
        int at = y + U(24) + U(30);
        if (h1) { say(dc, s.state ? BOLD22 : TEXT21, s.state ? INK : DIM, box(x + U(20), at, in, h1), what, DT_LEFT | DT_WORDBREAK); at += h1 + U(6); }
        if (h2) say(dc, TEXT21, SOFT, box(x + U(20), at, in, h2), s.text, DT_LEFT | DT_WORDBREAK | DT_END_ELLIPSIS | DT_EDITCONTROL);
        y += h + U(12);
    }
}

/* ---- the page of a task or a question: the same one */

/* the next one that waits for my answer in the same column; -1 none */
static int next_one(const char* mine)
{
    static int order[TASKS + QUESTIONS + 1];
    int waiting, k = B.ask >= 0 ? 0 : 2, own = B.ask >= 0 ? B.ask : B.open, n = column_order(k, order, &waiting), at = 0;
    for (int i = 0; i < n; i++) if (order[i] == own) at = i;
    for (int i = 1; i <= n; i++) {
        int o = order[(at + i) % n];
        if (o < 0 || o == own) continue;
        if (k ? !answer_of(&B.t[o], mine) && B.t[o].state == REVIEW && counts(B.t[o].review, mine) : !B.q[o].closed && !word_of(B.q[o].id, mine) && counts(B.q[o].review, mine)) return o;
    }
    return -1;
}
/* what has become of one's answer, in a word beside the buttons */
static void status(HDC dc, RECT r, bool rest, bool there, const char* waits)
{
    const draft* d = draft_of(B.item, false);
    COLORREF c = DIM;
    char s[300] = "Pick one, or write something";
    if (B.why[0]) { c = TURN; snprintf(s, sizeof s, "%s", B.why); }
    else if (d && d->sent) { c = TURN; snprintf(s, sizeof s, "Sending it to the host..."); }
    else if (rest) { c = TURN; snprintf(s, sizeof s, "Not sent yet"); }
    else if (there) { c = GOOD; snprintf(s, sizeof s, now_s() - B.arrived < 4 ? "Sent \xE2\x9C\x93" : waits[0] ? "Sent, waiting for %s" : "Sent", waits); }
    say(dc, TEXT20, c, r, s, DT_LEFT | DT_SINGLELINE | DT_VCENTER | DT_END_ELLIPSIS);
}
/* one entry under THE OTHERS: who, what, when, and their words in full. How high it is */
static int entry_of(HDC dc, int x, int y, int w, const char* who, const char* what, COLORREF c, const char* time, const char* text, bool pale)
{
    COLORREF own = seat_color(who);
    int h = tall(dc, TEXT21, w - U(18), text, 1 << 20), all = U(28) + (h ? h + U(4) : 0);
    fill(dc, box(x, y + U(4), U(5), all - U(6)), pale ? half(own) : own);
    int l = say_on(dc, BOLD21, pale ? DIM : own, box(x + U(18), y, U(300), U(28)), who);
    say(dc, TEXT20, pale ? DIM : c, box(x + U(30) + l, y + U(1), w - l - U(130), U(28)), what, DT_LEFT | DT_SINGLELINE | DT_END_ELLIPSIS);
    say(dc, TEXT17, DIM, box(x, y + U(3), w, U(24)), when(time), DT_RIGHT | DT_SINGLELINE);
    if (h) say(dc, TEXT21, pale ? DIM : INK, box(x + U(18), y + U(28), w - U(18), h), text, DT_LEFT | DT_WORDBREAK);
    return all + U(14);
}
static void one_page(HDC dc, const char* mine)
{
    const task* t = B.open >= 0 ? &B.t[B.open] : NULL;
    const question* q = t ? NULL : &B.q[B.ask];
    const answer* a = t ? answer_of(t, mine) : NULL;
    const reply* p = q ? word_of(q->id, mine) : NULL;
    const draft* d = draft_of(B.item, false);
    const char* picked = d ? d->option : a ? a->good ? "good" : "change" : p ? p->option : "";
    static int order[TASKS + QUESTIONS + 1];
    int k = q ? 0 : column(t) + 1, waiting, all = column_order(k, order, &waiting), nth = 0, x = U(52), w = B.picture[0] || B.picture[1] ? U(860) : U(1100), top = U(108), low = U(1024);
    bool asks = q ? !q->closed : t->state == REVIEW && !finished(t), there = a || p, rest = unsent(B.item);
    static const char* const HEAD[4] = { "QUESTIONS", "IN PROGRESS", "REVIEW", "FINISHED" };
    char s[2600], who[200];
    /* where one is */
    push_button(dc, box(U(52), U(46), U(140), U(42)), 3, 0, "Back", false);
    for (int i = 0, c = 0; i < all; i++) if (order[i] >= 0) { c++; if (order[i] == (q ? B.ask : B.open)) nth = c; }
    int l = say_on(dc, CAPS20, DIM, box(U(214), U(52), U(400), U(32)), HEAD[k]);
    if (nth) { snprintf(s, sizeof s, "%d of %d", nth, k ? all : open_questions() < nth ? B.questions : open_questions()); say(dc, TEXT20, DIM, box(U(214) + l + U(24), U(52), U(200), U(30)), s, DT_LEFT | DT_SINGLELINE); }
    /* the left half, as long as it is */
    HRGN clip = CreateRectRgn(0, top, x + w + U(6), low);
    SelectClipRgn(dc, clip);
    int up = gone_up(4), y = U(118) - up, h = tall(dc, BOLD40, w, q ? q->title : t->title, U(156));
    say(dc, BOLD40, INK, box(x, y, w, h), q ? q->title : t->title, DT_LEFT | DT_WORDBREAK | DT_END_ELLIPSIS | DT_EDITCONTROL);
    y += h + U(10);
    int person = t ? t->person : person_of(q->who), tx = x;
    if (q) tx = tag(dc, tx, y, x + w, "Question", DIM);
    if (person >= 0) tx = tag(dc, tx, y, x + w, B.who[person].name, color_of(person));
    if (t && t->time[0]) tx = tag(dc, tx, y, x + w, when(t->time), DIM);
    if (t && t->prio == 2) tx = tag(dc, tx, y, x + w, "High", TURN);
    if (t && t->chat[0]) { snprintf(s, sizeof s, "made by %s", t->chat); tx = tag(dc, tx, y, x + w, s, DIM); }
    int judge = decides(q ? q->review : t->review);
    bool mine_counts = counts(q ? q->review : t->review, mine);
    if (asks) {
        if (judge < 0) tx = tag(dc, tx, y, x + w, B.people > 1 ? "Both decide" : "Your answer?", there ? DIM : GOLD);
        else { snprintf(s, sizeof s, mine_counts ? "You decide" : "%s decides", B.who[judge].name); tx = tag(dc, tx, y, x + w, s, mine_counts && !there ? GOLD : color_of(judge)); }
    }
    if (t && k == 3) tx = tag(dc, tx, y, x + w, "Finished", GOOD);
    y += U(24) + U(20);
    if ((h = tall(dc, TEXT24, w, q ? q->text : t->text, 1 << 20)) > 0) { say(dc, TEXT24, SOFT, box(x, y, w, h), q ? q->text : t->text, DT_LEFT | DT_WORDBREAK); y += h + U(18); }
    if (q && q->closed) { snprintf(s, sizeof s, "Decided: %s", q->decided[0] ? q->decided : "-"); h = tall(dc, TEXT24, w, s, 1 << 20); say(dc, TEXT24, GOLD, box(x, y, w, h), s, DT_LEFT | DT_WORDBREAK); y += h + U(18); }
    B.edit_at = box(0, 0, 0, 0);
    if (asks || (q && q->options)) {
        int n = q ? q->options : 2;
        heading(dc, x, y, w, !asks ? "THE ANSWERS" : mine_counts ? "YOUR ANSWER" : "WHAT YOU THINK", -1, NULL, 0);
        y += U(44);
        int first = y, tops[OPTIONS + 2] = { 0 };
        for (int i = 0; i < n; i++) {
            const char* id = q ? q->o[i].id : i ? "change" : "good", *text = q ? q->o[i].text : i ? "Needs changes" : "Good", *more = q ? q->o[i].more : i ? "say what should be different in the field below" : "";
            bool on = !strcmp(picked, id), hot = asks && B.hot == 23000 + i, best = q && q->best[0] && !strcmp(q->best, id);
            int in = w - U(84) - (best ? U(110) : 0), th = tall(dc, on ? BOLD22 : TEXT24, in, text, U(140)), side = wide_of(dc, TEXT20, more), under = more[0] && (best || wide_of(dc, TEXT24, text) + side + U(130) > w) ? tall(dc, TEXT20, w - U(84), more, U(160)) : 0;
            int high = th + under + U(36);
            if (high < U(66)) high = U(66);
            tops[i] = high;
            RECT r = box(x, y, w, high), seen, view = { x, top, x + w, low };
            cut(dc, r, U(8), on ? RGB(44, 42, 32) : hot ? CARDHOT : CARD, on || hot ? GOLD : LINES, U(on ? 2 : 1));
            int cx = x + U(34), cy = y + (under ? U(33) : high / 2), rad = U(11);
            HPEN pen = CreatePen(PS_SOLID, U(2) > 1 ? U(2) : 1, on ? GOLD : DIM);
            HGDIOBJ was = SelectObject(dc, pen), had = SelectObject(dc, GetStockObject(NULL_BRUSH));
            Ellipse(dc, cx - rad, cy - rad, cx + rad + 1, cy + rad + 1);
            if (on) { SelectObject(dc, GetStockObject(DC_BRUSH)); SelectObject(dc, GetStockObject(NULL_PEN)); SetDCBrushColor(dc, GOLD); Ellipse(dc, cx - U(6), cy - U(6), cx + U(6) + 2, cy + U(6) + 2); }
            SelectObject(dc, was); SelectObject(dc, had); DeleteObject(pen);
            say(dc, on ? BOLD22 : TEXT24, INK, box(x + U(64), under ? y + U(18) : y + (high - th) / 2, in, th), text, DT_LEFT | DT_WORDBREAK);
            if (best) say(dc, TEXT20, DIM, box(x, y + U(19), w - U(20), U(28)), "suggested", DT_RIGHT | DT_SINGLELINE);
            if (under) say(dc, TEXT20, DIM, box(x + U(64), y + U(20) + th, w - U(84), under), more, DT_LEFT | DT_WORDBREAK);
            else if (more[0]) say(dc, TEXT20, DIM, box(x, y, w - U(20), high), more, DT_RIGHT | DT_VCENTER | DT_SINGLELINE);
            if (asks && IntersectRect(&seen, &r, &view)) spot(seen, 23, i);
            y += high + U(10);
        }
        /* (over the cards, so after all of them) */
        for (int i = 0, at = first; i < n; i++) { RECT r = box(x, at, w, tops[i]); who_picked(dc, r, q ? q->o[i].id : i ? "change" : "good", t, q); at += tops[i] + U(10); }
    }
    if (asks) {
        y += U(6);
        RECT r = box(x, y, w, U(130)), seen, view = { x, top, x + w, low };
        bool own = B.writing && !B.in_talk;
        cut(dc, r, U(8), FIELD, own || B.hot == 24000 ? GOLD : LINES, 1);
        B.edit_at = box(x + U(14), y + U(10), w - U(28), U(110));
        if (!own) {
            const char* have = NULL;
            static char mine_text[3700];
            if (d) { plain(d->text, mine_text, sizeof mine_text); have = mine_text; } else have = a ? a->text : p ? p->text : "";
            say(dc, TEXT21, have[0] ? INK : DIM, B.edit_at, have[0] ? have : "Say more, if you like...", DT_LEFT | DT_WORDBREAK | DT_END_ELLIPSIS | DT_EDITCONTROL);
            if (IntersectRect(&seen, &r, &view)) spot(seen, 24, 0);
        }
        y += U(146);
        int next = there && !rest && !own ? next_one(mine) : -1, bx = x;
        bool nothing = d && !d->option[0] && !d->text[0] && !own;
        RECT main = box(bx, y, U(240), U(52));
        if (rest || own) push_button(dc, main, 25, 0, there && nothing ? "Take it back" : "Send answer", true);
        else if (next >= 0) push_button(dc, main, 27, 0, q ? "Next question" : "Next task", true);
        else { cut(dc, main, U(8), PALE, LINES, 1); say(dc, BOLD22, RGB(90, 100, 110), main, "Send answer", DT_CENTER | DT_VCENTER | DT_SINGLELINE); }
        bx += U(256);
        if (t) { push_button(dc, box(bx, y, U(174), U(52)), 7, 0, B.with_shot ? "Picture: yes" : "Picture: no", false); bx += U(190); }
        who[0] = 0;
        if (t) { if (!to_change(t)) missing(t, who, sizeof who); } else silent(q, who, sizeof who);
        status(dc, box(bx, y, x + w - bx, U(52)), rest || own, there, who);
        y += U(76);
    }
    /* what the others say, and what was said before the last changes */
    bool beside = asks && !B.picture[0] && !B.picture[1];
    int begun = y, live = beside ? 0 : written(dc, B.item, x, 0, w, false), some = 0;
    y += U(42);
    if (live) { written(dc, B.item, x, y, w, true); y += live; some++; }
    if (q) for (int i = 0; i < B.replies; i++) {
        const reply* e = &B.p[i];
        if (strcmp(e->question, q->id) || (asks && !strcmp(e->player, mine)) || (beside && is_here(e->player))) continue;
        const char* what = "";
        for (int o = 0; o < q->options; o++) if (!strcmp(q->o[o].id, e->option)) what = q->o[o].text;
        y += entry_of(dc, x, y, w, e->player, what, GOOD, e->time, e->text, false); some++;
    }
    if (t) for (int old = 0; old < 2; old++) for (int i = B.answers - 1; i >= 0; i--) {
        const answer* e = &B.a[i];
        if (strcmp(e->task, t->id) || (e->round != t->round) != (old == 1) || (asks && !old && !strcmp(e->player, mine)) || (beside && !old && is_here(e->player))) continue;
        snprintf(s, sizeof s, "%s%s", e->good ? "good" : "needs changes", old ? ", before the last changes" : "");
        y += entry_of(dc, x, y, w, e->player, s, e->good ? GOOD : TURN, e->time, e->text, old == 1); some++;
    }
    if (some) heading(dc, x, begun, w, asks ? "THE OTHERS" : "WHAT WAS SAID", -1, NULL, 0); else y = begun - (asks ? U(24) : 0);
    SelectClipRgn(dc, NULL);
    DeleteObject(clip);
    limit(4, y + up - low);
    if (y > low) say(dc, TEXT17, DIM, box(x, low + U(4), w, U(22)), "more below: mouse wheel", DT_CENTER | DT_SINGLELINE | DT_VCENTER);
    if (beside) you_say(dc, t, q);
    /* the pictures */
    int two = B.picture[0] && B.picture[1], px = U(952), pw = U(916), py = U(122);
    for (int i = 0; i < 2; i++) if (B.picture[i]) {
        heading(dc, px, py, pw, t ? i ? "NOW" : "BEFORE" : "PICTURE", -1, NULL, 0);
        int ph = draw_picture(dc, i, box(px, py + U(40), pw, two ? U(404) : U(850)), 10);
        if (!two && ph < U(850)) say(dc, TEXT20, DIM, box(px, py + U(40) + ph + U(6), pw, U(28)), "click: large", DT_CENTER | DT_SINGLELINE);
        py += U(462);
    }
}

/* SGPU_BOARD_TRACE=1 (tests): what is shown and where one can click, a line whenever it changes */
static void trace(void)
{
    static int on = -1;
    static char last[6000];
    char s[6000];
    if (on < 0) { const char* e = getenv("SGPU_BOARD_TRACE"); on = e && e[0] == '1'; }
    if (!on) return;
    char opt[2][48] = { "", "" };
    int st[2] = { 0, 0 };
    uint32_t seat = 0;
    role(&seat);
    for (uint32_t k = 0; k < 2 && (B.open >= 0 || B.ask >= 0); k++) { says x = says_of(k, seat, B.open >= 0 ? &B.t[B.open] : NULL, B.ask >= 0 ? &B.q[B.ask] : NULL); snprintf(opt[k], 48, "%s", x.option); st[k] = x.state; }
    int n = snprintf(s, sizeof s, "SGPU_BOARD {\"kind\":%d,\"id\":\"%s\",\"list\":%d,\"closed\":%d,\"large\":%d,\"who\":\"%s\",\"find\":\"%s\",\"up\":[%d,%d,%d,%d,%d,%d],\"px\":%d,\"writing\":%d,\"done\":%d,\"unsent\":%d,\"pictures\":%d,\"pressed\":%u,\"offer\":%d,\"over\":[%d,%d,%d,%d],\"says\":[\"%s\",%d,\"%s\",%d],\"areas\":[",
                     B.open >= 0 ? 1 : B.ask >= 0 ? 2 : B.news ? 3 : 0, B.open >= 0 || B.ask >= 0 ? B.page.id : "", B.list, B.closed, is_large(), B.page.who, B.page.find, gone_up(0), gone_up(1), gone_up(2), gone_up(3), gone_up(4), gone_up(5), B.px, B.writing + B.in_talk, B.done, unsent(B.item), (B.picture[0] != NULL) + 2 * (B.picture[1] != NULL), B.pressed, B.offer, B.over[0], B.over[1], B.over[2], B.over[3], opt[0], st[0], opt[1], st[1]);
    for (int i = 0; i < B.areas && n < (int)sizeof s - 80; i++) n += snprintf(s + n, sizeof s - (size_t)n, "%s[%d,%d,%ld,%ld]", i ? "," : "", B.area[i].what, B.area[i].n, (B.area[i].r.left + B.area[i].r.right) / 2, (B.area[i].r.top + B.area[i].r.bottom) / 2);
    snprintf(s + n, sizeof s - (size_t)n, "]}");
    if (!strcmp(s, last)) return;
    memcpy(last, s, sizeof last);
    printf("%s\n", s);
    fflush(stdout);
}

static COLORREF of_seat(uint32_t k) { uint32_t c = pt_color(k); return c ? RGB(c >> 16 & 255, c >> 8 & 255, c & 255) : GOLD; }
static COLORREF between(COLORREF a, COLORREF b, float t) { return RGB((int)(GetRValue(a) + (GetRValue(b) - GetRValue(a)) * t), (int)(GetGValue(a) + (GetGValue(b) - GetGValue(a)) * t), (int)(GetBValue(a) + (GetBValue(b) - GetBValue(a)) * t)); }
/* who of the others has closed the board */
static uint32_t gone_on(void) { uint32_t seat = 0; role(&seat); return B.pressed & ~(1u << seat); }

/* Close: it pulses for who hasn't pressed yet while somebody else wants to go on */
static RECT close_button(HDC dc)
{
    RECT r = box(U(1700), U(46), U(170), U(42));
    bool hot = B.hot == 2000;
    uint32_t others = B.done ? 0 : gone_on(), seat = 0, first = 0;
    role(&seat);
    while (others && !(others >> first & 1)) first++;
    float much = others ? 0.5f + 0.5f * sinf((float)fmod(now_s() * 4.0, 6.283185)) : 0;
    COLORREF in = others ? between(CARD, GOLD, 0.15f + 0.4f * much) : hot ? CARDHOT : CARD;
    cut(dc, r, U(8), in, others ? of_seat(first) : B.done ? of_seat(seat) : hot ? GOLD : EDGE, U(others || B.done ? 3 : 2));
    say(dc, BOLD22, INK, r, B.done ? "Look again" : "Close   F7", DT_CENTER | DT_VCENTER | DT_SINGLELINE);
    return r;
}
/* only the button, many times a second */
static void pulse(void)
{
    HDC to = GetDC(B.w), dc = CreateCompatibleDC(to);
    RECT r = box(U(1694), U(40), U(182), U(54));
    HBITMAP bm = CreateCompatibleBitmap(to, r.right - r.left, r.bottom - r.top);
    HGDIOBJ was = SelectObject(dc, bm), font = SelectObject(dc, B.font[0]);
    SetBkMode(dc, TRANSPARENT);
    SetViewportOrgEx(dc, -r.left, -r.top, NULL);
    fill(dc, r, GROUND);
    close_button(dc);
    BitBlt(to, r.left, r.top, r.right - r.left, r.bottom - r.top, dc, r.left, r.top, SRCCOPY);
    SelectObject(dc, font); SelectObject(dc, was);
    DeleteObject(bm); DeleteDC(dc); ReleaseDC(B.w, to);
}

/* what lies under the others' pointers */
static void look_over(void)
{
    RECT c;
    uint32_t seat = 0;
    bool other = false;
    float unit = (float)B.px / 1080.0f;
    GetClientRect(B.w, &c);
    role(&seat);
    for (uint32_t k = 0; k < 8; k++) {
        float x, y;
        int now = 0;
        if (k != seat && pt_where(k, 255u, &x, &y)) {
            POINT p = { (LONG)((float)c.right * 0.5f + x * unit), (LONG)((float)c.bottom * 0.5f + y * unit) };
            for (int i = B.areas - 1; i >= 0 && !now; i--) if (PtInRect(&B.area[i].r, p)) now = 1 + B.area[i].what * 1000 + B.area[i].n;
        }
        if (now != B.over[k]) { B.over[k] = now; other = true; }
    }
    if (other) InvalidateRect(B.w, NULL, FALSE);
}

static void paint_page(HWND h, HDC to, RECT c)
{
    HDC dc = CreateCompatibleDC(to);
    HGDIOBJ was = SelectObject(dc, B.base), font = SelectObject(dc, B.font[0]);
    int pointed = B.hot;
    B.hot = 0;                          /* (what is pointed at is drawn over the page: paint) */
    SetBkMode(dc, TRANSPARENT);
    B.areas = 0;
    fill(dc, c, RGB(0, 0, 0));
    /* somebody is done: the whole frame takes their colour (one's own when it is oneself who waits), so that nobody has to look for it */
    uint32_t seat = 0, first = 0, others;
    role(&seat);
    others = gone_on();
    while (others && !(others >> first & 1u)) first++;
    bool calls = others && !B.done, i_wait = B.done && (B.waiting & ~(1u << seat));
    cut(dc, box(U(20), U(20), U(1880), U(1040)), U(18), GROUND, calls ? of_seat(first) : i_wait ? of_seat(seat) : EDGE, U(calls ? 8 : i_wait ? 5 : 3));
    cut(dc, box(U(27), U(27), U(1866), U(1026)), U(16), NONE, RGB(58, 46, 30), 1);
    char own[40], s[700] = "";
    me(own, sizeof own, seat);
    search();
    bool asked = B.ask >= 0 && B.ask < B.questions, task_open = B.open >= 0 && B.open < B.tasks;
    int left = U(700);
    int right = U(1680);
    spot(close_button(dc), 2, 0);
    if (B.done && B.offer) { push_button(dc, box(U(1500), U(46), U(188), U(42)), 4, 0, "Close for all", true); right = U(1482); }
    if ((asked || task_open) && is_large()) {
        /* a picture as large as the board: the other one takes its place at a click, so that one sees what is different */
        int k = B.large - 1;
        push_button(dc, box(U(52), U(46), U(140), U(42)), 11, 0, "Back", false);
        if (B.picture[!k]) push_button(dc, box(U(208), U(46), U(330), U(42)), 12, 0, k ? "Now: show how it was" : "Before: show it now", true);
        draw_picture(dc, k, box(U(52), U(110), U(1816), U(926)), 11);
    } else if (asked || task_open) one_page(dc, own);
    else if (B.news) news_page(dc);
    else {
        say(dc, CAPS34, GOLD, box(U(52), U(42), U(300), U(50)), "THE BOARD", DT_LEFT | DT_SINGLELINE | DT_VCENTER);
        int x = U(330);
        if (B.changes) {
            RECT r = box(U(256), U(48), wide_of(dc, TEXT21, "What's new") + U(36), U(37));
            bool hot = B.hot == 44000, fresh = new_ones(B.known) > 0;
            cut(dc, r, U(7), hot ? CARDHOT : PALE, fresh ? GOLD : LINES, U(fresh ? 2 : 1));
            say(dc, TEXT21, INK, r, "What's new", DT_CENTER | DT_VCENTER | DT_SINGLELINE);
            if (fresh) {
                HGDIOBJ was = SelectObject(dc, GetStockObject(NULL_PEN)), had = SelectObject(dc, GetStockObject(DC_BRUSH));
                SetDCBrushColor(dc, TURN);
                Ellipse(dc, r.right - U(9), r.top - U(6), r.right + U(7), r.top + U(10));
                SelectObject(dc, was); SelectObject(dc, had);
            }
            spot(r, 44, 0);
            x = r.right + U(22);
        }
        /* whose: everybody's, or one person's, with how many of theirs wait for a word */
        for (int i = -1; B.people > 1 && i < B.people; i++) {
            int waiting = 0, any = 0;
            for (int k = 0; k < B.tasks; k++) if (i < 0 || B.t[k].person == i) { any++; waiting += column(&B.t[k]) == REVIEW && !answered(&B.t[k]); }
            if (!any) continue;
            bool on = i < 0 ? !B.page.who[0] : !_stricmp(B.page.who, B.who[i].key), hot = B.hot == 30001 + i;
            if (waiting) snprintf(s, sizeof s, "%s  %d", i < 0 ? "Everybody" : B.who[i].name, waiting); else snprintf(s, sizeof s, "%s", i < 0 ? "Everybody" : B.who[i].name);
            RECT r = box(x, U(48), wide_of(dc, TEXT21, s) + U(36), U(37));
            cut(dc, r, U(7), on || hot ? CARDHOT : PALE, on ? GOLD : LINES, U(on ? 2 : 1));
            say(dc, TEXT21, i < 0 ? INK : color_of(i), r, s, DT_CENTER | DT_VCENTER | DT_SINGLELINE);
            spot(r, 30, i + 1);
            x = r.right + U(12);
        }
        for (int i = 0; B.people > 1 && i < B.people && x < U(1070); i++) {
            int n = 0;
            for (int k = 0; k < B.tasks; k++) n += waits_for(&B.t[k], i);
            for (int k = 0; k < B.questions; k++) n += asks_for(&B.q[k], i);
            if (!n && whose_turn() != i) continue;
            bool on = whose_turn() == i;
            snprintf(s, sizeof s, "Waits for %s  %d", B.who[i].name, n);
            RECT r = box(x, U(48), wide_of(dc, TEXT21, s) + U(32), U(37));
            cut(dc, r, U(7), on ? CARDHOT : PALE, on ? GOLD : LINES, U(on ? 2 : 1));
            say(dc, TEXT21, color_of(i), r, s, DT_CENTER | DT_VCENTER | DT_SINGLELINE);
            spot(r, 30, 100 + i);
            x = r.right + U(12);
        }
        /* the search: one just types */
        RECT f = box(x + U(8), U(48), U(250), U(37));
        cut(dc, f, U(7), FIELD, searching() ? GOLD : LINES, U(searching() ? 2 : 1));
        spot(f, 43, 0);
        if (searching()) {
            RECT gone = box(f.right - U(38), f.top, U(38), U(37));
            snprintf(s, sizeof s, "%s|", B.page.find);
            say(dc, TEXT21, INK, box(f.left + U(16), f.top, f.right - f.left - U(58), U(37)), s, DT_LEFT | DT_VCENTER | DT_SINGLELINE);
            say(dc, BOLD21, B.hot == 42000 ? GOLD : DIM, gone, "\xC3\x97", DT_CENTER | DT_VCENTER | DT_SINGLELINE);
            spot(gone, 42, 0);
        } else say(dc, TEXT20, DIM, box(f.left + U(16), f.top, f.right - f.left - U(24), U(37)), "Search: just type", DT_LEFT | DT_VCENTER | DT_SINGLELINE);
        x = f.right + U(12);
        left = x + U(20);
        columns(dc, own);
        talk_column(dc);
        if (B.why[0] || !B.tasks) say(dc, TEXT17, B.why[0] ? TURN : DIM, box(U(52), U(1033), U(1480), U(18)), B.why[0] ? B.why : "Asking the host for the tasks...", DT_LEFT | DT_SINGLELINE | DT_VCENTER);
    }
    /* what the others do just now */
    s[0] = 0;
    COLORREF ink = GOLD;
    int many = 0;
    uint32_t whom = B.done ? B.waiting & ~(1u << seat) : gone_on();
    for (uint32_t k = 0; k < 8; k++) if (whom >> k & 1) {
        char name[40];
        me(name, sizeof name, k);
        if (!many++) ink = of_seat(k);
        snprintf(s + strlen(s), sizeof s - strlen(s), "%s%s", many > 1 ? ", " : B.done ? "You are done. Waiting for " : "", name);
    }
    if (many && !B.done) snprintf(s + strlen(s), sizeof s - strlen(s), many > 1 ? " are done. F7 or Close: go on" : " is done. F7 or Close: go on");
    for (uint32_t k = 0; !s[0] && k < 8; k++) if (k != seat && B.writes[k] && now_s() - B.writes[k] < 5 && B.live[k].text[0]) {
        char name[40];
        const char* w = B.live[k].text;
        size_t n = strlen(w);
        bool cut_off = n > 60;
        if (cut_off) { w += n - 60; while (((uint8_t)*w & 0xC0) == 0x80) w++; }
        me(name, sizeof name, k);
        snprintf(s, sizeof s, "%s is writing%s%s%s", name, n ? ": " : "...", cut_off ? "..." : "", w);
        for (char* p = s; *p; p++) if (*p == '\n') *p = ' ';
    }
    if (s[0] && many) {
        /* a plate beside the button: in the colour of who calls, dark letters on it; for who waits only its edge */
        int l = wide_of(dc, BOLD22, s) + U(44), most = right - U(1062);
        RECT p = box(right - (l < most ? l : most), U(44), l < most ? l : most, U(46));
        cut(dc, p, U(8), calls ? of_seat(first) : GROUND, of_seat(calls ? first : seat), U(3));
        say(dc, BOLD22, calls ? RGB(12, 18, 26) : INK, box(p.left + U(14), p.top, p.right - p.left - U(28), U(46)), s, DT_CENTER | DT_SINGLELINE | DT_VCENTER | DT_END_ELLIPSIS);
    } else if (s[0]) say(dc, TEXT20, ink, box(left, U(48), right - left, U(38)), s, DT_RIGHT | DT_SINGLELINE | DT_VCENTER | DT_END_ELLIPSIS);
    B.hot = pointed;
    SelectObject(dc, font); SelectObject(dc, was);
    DeleteDC(dc);
    /* the field goes with what it stands on, and isn't there when that has gone out of sight */
    if (B.edit) {
        RECT now, at = B.edit_at;
        bool seen = at.right > at.left && (B.in_talk || (at.top >= U(108) && at.bottom <= U(1024)));
        GetWindowRect(B.edit, &now);
        MapWindowPoints(NULL, h, (POINT*)&now, 2);
        if (seen && memcmp(&now, &at, sizeof now)) SetWindowPos(B.edit, NULL, at.left, at.top, at.right - at.left, at.bottom - at.top, SWP_NOZORDER | SWP_NOACTIVATE);
        if (seen != (IsWindowVisible(B.edit) != 0)) ShowWindow(B.edit, seen ? SW_SHOWNA : SW_HIDE);
    }
}

static void paint(HWND h, HDC to)
{
    RECT c;
    GetClientRect(h, &c);
    if (c.right < 1 || c.bottom < 1) return;
    if (!B.base || B.base_w != c.right || B.base_h != c.bottom) {
        if (B.base) DeleteObject(B.base);
        B.base = CreateCompatibleBitmap(to, c.right, c.bottom); B.base_w = c.right; B.base_h = c.bottom; B.fresh = false;
    }
    if (!B.base) return;
    static int slow = -1;
    if (slow < 0) { const char* e = getenv("SGPU_BOARD_SLOW"); slow = e ? atoi(e) : 0; }      /* (tests: what painting everything for every pointer cost, in ms) */
    if (slow > 0) Sleep((DWORD)slow);
    if (!B.fresh) { B.fresh = true; paint_page(h, to, c); }
    HDC dc = CreateCompatibleDC(to), page = CreateCompatibleDC(to);
    HBITMAP bm = CreateCompatibleBitmap(to, c.right, c.bottom);
    HGDIOBJ was = SelectObject(dc, bm), had = SelectObject(page, B.base);
    BitBlt(dc, 0, 0, c.right, c.bottom, page, 0, 0, SRCCOPY);
    SelectObject(page, had);
    DeleteDC(page);
    /* what one points at oneself, and what the others do */
    for (int i = B.areas - 1; B.hot && i >= 0; i--) if (B.area[i].what * 1000 + B.area[i].n == B.hot) { cut(dc, B.area[i].r, U(8), NONE, GOLD, U(3)); break; }
    for (uint32_t k = 0, n = 0; k < 8; k++) for (int i = B.areas - 1; B.over[k] && i >= 0; i--) if (1 + B.area[i].what * 1000 + B.area[i].n == B.over[k]) {
        RECT r = B.area[i].r;
        InflateRect(&r, U(3) + (int)n * U(4), U(3) + (int)n * U(4));
        cut(dc, r, U(9), NONE, of_seat(k), U(3));
        n++;
        break;
    }
    trace();
    BitBlt(to, 0, 0, c.right, c.bottom, dc, 0, 0, SRCCOPY);
    SelectObject(dc, was);
    DeleteObject(bm); DeleteDC(dc);
}

static LRESULT CALLBACK edit_proc(HWND h, UINT m, WPARAM w, LPARAM l)
{
    if (m == WM_KEYDOWN && (w == VK_ESCAPE || w == VK_F7 || w == VK_F6)) return SendMessageW(GetParent(h), m, w, l);
    if (m == WM_KEYDOWN && w == 'A' && (GetKeyState(VK_CONTROL) & 0x8000)) { SendMessageW(h, EM_SETSEL, 0, -1); return 0; }
    if (B.in_talk && (m == WM_KEYDOWN || m == WM_CHAR) && w == VK_RETURN && !(GetKeyState(VK_SHIFT) & 0x8000)) { if (m == WM_KEYDOWN) PostMessageW(GetParent(h), WM_APP + 1, 0, 0); return 0; }      /* (Enter sends; with Shift a new line) */
    if (m == WM_CHAR && (w == 27 || w == 1 || w == 127)) return 0;
    return CallWindowProcW(B.edit_proc, h, m, w, l);
}

/* the field goes, what stands in it is kept. again: it comes back by itself with the page (somebody else turned it) */
static const char* edit_item(void) { return B.in_talk ? "#talk" : B.item; }
static void put_by(bool again)
{
    if (B.edit) {
        draft* d = draft_of(edit_item(), true);
        if (d) { GetWindowTextW(B.edit, d->text, 1200); d->open = again && d->text[0]; }
        bool had = GetFocus() == B.edit;
        DestroyWindow(B.edit);
        B.edit = NULL;
        if (had && B.w) SetFocus(B.w);
    }
    B.writing = B.in_talk = false;
}

/* the field, on the opened page or under the talk. Where it stands says the painting (edit_at) */
static void write_field(bool talk)
{
    put_by(false);
    if (!B.w || (!talk && !B.item[0])) return;
    B.in_talk = talk;
    draft* d = draft_of(edit_item(), true);
    if (!d) { B.in_talk = false; return; }
    B.writing = true;
    d->open = false;
    B.edit = CreateWindowExW(0, L"EDIT", L"", WS_CHILD | ES_MULTILINE | ES_AUTOVSCROLL | ES_WANTRETURN, 0, 0, U(300), U(100), B.w, NULL, GetModuleHandleW(NULL), NULL);
    if (B.edit) {
        B.edit_proc = (WNDPROC)SetWindowLongPtrW(B.edit, GWLP_WNDPROC, (LONG_PTR)edit_proc);
        SendMessageW(B.edit, WM_SETFONT, (WPARAM)B.font[talk ? TEXT20 : TEXT21], FALSE); SendMessageW(B.edit, EM_SETLIMITTEXT, 1100, 0); SetWindowTextW(B.edit, d->text); SendMessageW(B.edit, EM_SETSEL, 1100, 1100);
        again();
        UpdateWindow(B.w);              /* (now it has its place) */
        /* (the keyboard is ours only while the game's window is in front) */
        HWND front = GetForegroundWindow();
        if (front == B.w || front == B.owner) SetFocus(B.edit);
    }
    again();
}
/* (an answer may only come through the host: the draft stays until its list has it) */
static void sent(void)
{
    put_by(false);
    draft* d = draft_of(B.item, false);
    if (d) { if (role(NULL) == 2) d->sent = true; else memset(d, 0, sizeof *d); }
    if (role(NULL) != 2 && !B.why[0]) B.arrived = now_s();
    if (B.w) { SetFocus(B.w); again(); }
}
/* an answer is only marked (picked once more: not any more); "Send answer" sends it with the words */
static void pick(int n)
{
    const char* id = NULL;
    if (B.ask >= 0 && n >= 0 && n < B.q[B.ask].options) id = B.q[B.ask].o[n].id; else if (B.open >= 0 && n >= 0 && n < 2) id = n ? "change" : "good";
    draft* d = id ? draft_of(B.item, true) : NULL;
    if (!d) return;
    d->sent = false;
    if (!strcmp(d->option, id)) d->option[0] = 0; else snprintf(d->option, sizeof d->option, "%s", id);
}
static void send_answer(void)
{
    char id[48], text[2400] = "", option[48];
    draft* d = B.ask >= 0 || B.open >= 0 ? draft_of(B.item, true) : NULL;
    uint32_t slot = 0;
    if (!d) return;
    if (B.edit && !B.in_talk) GetWindowTextW(B.edit, d->text, 1200);
    plain(d->text, text, sizeof text);
    bool guest = role(&slot) == 2;
    /* (words about a task and nothing marked: something should be different) */
    if (B.open >= 0 && !d->option[0] && text[0]) snprintf(d->option, sizeof d->option, "change");
    snprintf(option, sizeof option, "%s", d->option);
    cJSON* j = cJSON_CreateObject();
    B.why[0] = 0;
    if (B.open >= 0) {
        const task* k = &B.t[B.open];
        int round = k->round, verdict = !option[0] ? -1 : !strcmp(option, "good");
        bool shot = verdict == 0 && B.with_shot && B.shot_len;
        snprintf(id, sizeof id, "%s", k->id);
        cJSON_AddStringToObject(j, "task", id); cJSON_AddNumberToObject(j, "round", round); cJSON_AddBoolToObject(j, "good", verdict == 1); cJSON_AddBoolToObject(j, "none", verdict < 0); cJSON_AddStringToObject(j, "text", text);
        /* (the picture first: the host puts the two together) */
        if (guest && shot) post(0, M_SHOT, id, strlen(id) + 1, B.shot, B.shot_len);
        if (!guest) judge(id, round, slot, verdict, text, shot ? B.shot : NULL, shot ? B.shot_len : 0);
    } else {
        snprintf(id, sizeof id, "%s", B.q[B.ask].id);
        text[1190] = 0;
        for (int n = 1189; n > 1180 && ((uint8_t)text[n] & 0xC0) == 0x80 && strlen(text) == 1190; n--) text[n] = 0;
        cJSON_AddStringToObject(j, "question", id); cJSON_AddStringToObject(j, "option", option); cJSON_AddStringToObject(j, "text", text);
        if (!guest) reply_to(id, slot, option, text);
    }
    char* s = guest ? cJSON_PrintUnformatted(j) : NULL;
    if (s) post(0, B.open >= 0 ? M_ANSWER : M_REPLY, s, strlen(s) + 1, NULL, 0);
    free(s);
    cJSON_Delete(j);
    sent();
}
/* what stands in the field goes to whoever keeps the tasks */
static void my_say(void)
{
    char text[2400] = "";
    wchar_t w[1200] = L"";
    uint32_t slot = 0;
    if (!B.edit || !B.in_talk) return;
    GetWindowTextW(B.edit, w, 1200);
    plain(w, text, sizeof text);
    if (!text[0]) return;
    if (role(&slot) == 2) post(0, M_SAY, text, strlen(text) + 1, NULL, 0); else take_say(slot, text);
    if (B.why[0]) return;
    /* (the field stays: whoever talks says more than one thing) */
    SetWindowTextW(B.edit, L"");
    draft* d = draft_of("#talk", false);
    if (d) memset(d, 0, sizeof *d);
    if (B.page.scroll[5]) { page p = B.page; p.scroll[5] = 0; go(p); }
}
/* guest: the host's list came. What we sent is in it: the draft has done its work */
static void come_back(void)
{
    for (int i = 0; B.drafts && i < DRAFTS; i++) {
        draft* d = &B.drafts[i];
        if (!d->of[0] || !d->sent || unsent(d->of)) continue;
        memset(d, 0, sizeof *d);
        B.arrived = now_s();
    }
}

/* ---- the page all look at together */

/* what the page says, as far as the tasks are here already: once more whenever either changes */
static void settle(void)
{
    const page* p = &B.page;
    char item[52] = "";
    B.open = B.ask = -1;
    if (p->kind == 1) { for (int i = 0; i < B.tasks; i++) if (!strcmp(B.t[i].id, p->id)) B.open = i; }
    else if (p->kind == 2) { for (int i = 0; i < B.questions; i++) if (!strcmp(B.q[i].id, p->id)) B.ask = i; }
    B.news = p->kind == 3 && B.changes;
    if (B.news) snprintf(item, sizeof item, "#new"); else if (B.open >= 0) snprintf(item, sizeof item, "%.47s", p->id); else if (B.ask >= 0) snprintf(item, sizeof item, "?%.47s", p->id);
    B.closed = p->closed != 0;
    if (strcmp(item, B.item)) {
        put_by(true);
        if (!item[0]) B.talk_since = now_s();
        if (B.news) { B.news_since = now_s(); snprintf(B.before, sizeof B.before, "%s", B.known); }
        no_pictures();
        snprintf(B.item, sizeof B.item, "%s", item);
        B.sent = false; B.with_shot = true; B.limit[4] = 1 << 28;
        if (B.ask >= 0 || B.news) B.why[0] = 0;
        bool guest = role(NULL) == 2;
        size_t k = 0;
        if (B.ask >= 0 && B.q[B.ask].picture[0]) {
            if (guest) post(0, M_ASKQ, p->id, strlen(p->id) + 1, NULL, 0);
            else { uint8_t* b = question_picture(p->id, &k); if (b) show_picture(0, b, k); free(b); }
        } else if (B.open >= 0 && (B.t[B.open].note[0] || B.t[B.open].after[0] || guest)) {
            if (guest) post(0, M_ASK, p->id, strlen(p->id) + 1, NULL, 0);
            else for (int i = 0; i < 2; i++) { k = 0; uint8_t* b = i ? after_picture(p->id, &k) : note_picture(p->id, &k); if (b) show_picture(i, b, k); free(b); }
        }
    }
    B.large = item[0] ? p->large : 0;
    if (B.large) put_by(true);
    else if (!B.edit && B.w && B.shown) { const draft* d = draft_of(item[0] ? item : "#talk", false); if (d && d->open) write_field(!item[0]); }
    if (B.w) again();
}

static char* page_json(const page* p, uint32_t by, uint32_t no)
{
    cJSON* o = cJSON_CreateObject();
    cJSON_AddNumberToObject(o, "pause", p->pause); cJSON_AddNumberToObject(o, "kind", p->kind); cJSON_AddNumberToObject(o, "list", p->list); cJSON_AddNumberToObject(o, "closed", p->closed);
    cJSON_AddNumberToObject(o, "large", p->large); cJSON_AddItemToObject(o, "scroll", cJSON_CreateIntArray(p->scroll, 6)); cJSON_AddStringToObject(o, "find", p->find); cJSON_AddStringToObject(o, "id", p->id); cJSON_AddStringToObject(o, "who", p->who);
    cJSON_AddNumberToObject(o, "by", by); cJSON_AddNumberToObject(o, "no", no);
    char* s = cJSON_PrintUnformatted(o);
    cJSON_Delete(o);
    return s;
}
static int number(const cJSON* o, const char* key, int most) { const cJSON* v = cJSON_GetObjectItemCaseSensitive(o, key); return cJSON_IsNumber(v) && v->valuedouble > 0 ? v->valuedouble < most ? (int)v->valuedouble : most : 0; }
static bool page_of(const char* s, page* p, uint32_t* by, uint32_t* no)
{
    cJSON* o = cJSON_Parse(s);
    memset(p, 0, sizeof *p);
    if (!o) return false;
    const cJSON* pause = cJSON_GetObjectItemCaseSensitive(o, "pause"), *up = cJSON_GetObjectItemCaseSensitive(o, "scroll");
    p->pause = cJSON_IsNumber(pause) && pause->valuedouble > 0 ? (uint32_t)pause->valuedouble : 0;
    p->kind = number(o, "kind", 3); p->list = number(o, "list", 1); p->closed = number(o, "closed", 1); p->large = number(o, "large", 2);
    for (int i = 0; i < 6; i++) { const cJSON* v = cJSON_GetArrayItem(up, i); p->scroll[i] = cJSON_IsNumber(v) && v->valuedouble > 0 ? v->valuedouble < 5000 ? (int)v->valuedouble : 5000 : 0; }
    text_of(o, "id", p->id, sizeof p->id); text_of(o, "who", p->who, sizeof p->who); text_of(o, "find", p->find, sizeof p->find);
    *by = (uint32_t)number(o, "by", 255); *no = (uint32_t)number(o, "no", 1 << 30);
    cJSON_Delete(o);
    return true;
}
static void send_page(int32_t to, const page* p, uint32_t by, uint32_t no) { char* s = page_json(p, by, no); if (s) post(to, M_PAGE, s, strlen(s) + 1, NULL, 0); free(s); }

/* somebody here turned the page. The host's order counts: a guest sees its own click at once, and what others clicked only after the host has passed its own on */
static void go(page p)
{
    uint32_t slot = 0;
    int r = role(&slot);
    p.pause = B.pause;
    B.page = p;
    if (r == 2) { B.waits = ++B.turned; B.turned_at = now_s(); send_page(0, &p, slot, B.turned); }
    else if (r == 1) send_page(-1, &p, slot, 0);
    settle();
}

/* a click on an area, as the page it leads to */
static void open_item(int kind, const char* id) { page p = B.page; p.kind = kind; p.large = 0; p.scroll[4] = 0; snprintf(p.id, sizeof p.id, "%s", id); go(p); }
static void go_large(int large) { page p = B.page; p.large = large; go(p); }
/* one step back: false when there is none */
static bool go_back(void)
{
    page p = B.page;
    if (is_large()) p.large = 0; else if (B.ask >= 0 || B.open >= 0 || B.news) { p.kind = 0; p.large = 0; p.id[0] = 0; } else return false;
    go(p);
    return true;
}
static void go_up(int k, int steps)
{
    page p = B.page;
    int step = k < 4 ? 1 : U(STEP[k]), most = step > 0 ? (B.limit[k] + step - 1) / step : 0, from = p.scroll[k] < most ? p.scroll[k] : most, to = from + steps;
    if (to > most) to = most;
    if (to < 0) to = 0;
    if (to == from) return;
    p.scroll[k] = to;
    go(p);
}

/* the search changes: everybody sees it, and every column begins at its top */
static void look_for(const char* s)
{
    page p = B.page;
    snprintf(p.find, sizeof p.find, "%s", s);
    for (int i = 0; i < 6; i++) if (i != 4) p.scroll[i] = 0;
    go(p);
}
static bool on_columns(void) { return !B.writing && B.ask < 0 && B.open < 0 && !B.news; }
/* a letter typed while no field is open */
static bool typed(wchar_t c)
{
    char s[80], add[8];
    snprintf(s, sizeof s, "%s", B.page.find);
    size_t n = strlen(s);
    if (!on_columns()) return false;
    if (c == 8) {
        if (!n) return true;
        do n--; while (n && ((uint8_t)s[n] & 0xC0) == 0x80);
        s[n] = 0;
    } else {
        if (c < 32 || c == 127 || (c >= 0xD800 && c < 0xE000) || (c == L' ' && (!n || s[n - 1] == ' '))) return true;
        int k = WideCharToMultiByte(CP_UTF8, 0, &c, 1, add, 7, NULL, NULL);
        add[k > 0 ? k : 0] = 0;
        if (n + (size_t)k >= sizeof B.page.find) return true;
        strcat(s, add);
    }
    look_for(s);
    return true;
}

static void say_writing(void);
static void for_all(void) { sg_input_key(B.game, 240u, 1); sg_input_key(B.game, 240u, 0); }
static void closing(void) { sg_input_key(B.game, 241u, 1); sg_input_key(B.game, 241u, 0); }

static LRESULT CALLBACK proc(HWND h, UINT m, WPARAM w, LPARAM l)
{
    POINT p = { (short)LOWORD(l), (short)HIWORD(l) };
    switch (m) {
    case WM_ERASEBKGND: return 1;
    case WM_PAINT: { PAINTSTRUCT ps; HDC dc = BeginPaint(h, &ps); paint(h, dc); EndPaint(h, &ps); return 0; }
    case WM_CTLCOLOREDIT: SetTextColor((HDC)w, INK); SetBkColor((HDC)w, RGB(16, 28, 40)); SetDCBrushColor((HDC)w, RGB(16, 28, 40)); return (LRESULT)GetStockObject(DC_BRUSH);
    case WM_MOUSEMOVE: {
        int hot = 0;
        for (int i = 0; i < B.areas; i++) if (PtInRect(&B.area[i].r, p)) hot = B.area[i].what * 1000 + B.area[i].n;
        if (hot != B.hot) { B.hot = hot; InvalidateRect(h, NULL, FALSE); }
        return 0;
    }
    case WM_MOUSEWHEEL: {
        RECT c;
        ScreenToClient(h, &p);
        GetClientRect(h, &c);
        int k = p.x < U(52) ? 0 : (p.x - U(52)) / (U(372) > 0 ? U(372) : 1), steps;
        B.wheel += (short)HIWORD(w);
        steps = B.wheel / 120;
        B.wheel -= steps * 120;
        if (!steps || is_large()) return 0;
        if (B.ask >= 0 || B.open >= 0 || B.news) go_up(4, -3 * steps); else if (p.x >= U(1538)) go_up(5, 3 * steps); else if (k < 4) go_up(k, -steps);
        return 0;
    }
    case WM_LBUTTONUP:
        for (int i = B.areas - 1; i >= 0; i--) {      /* (what was painted last lies on top) */
            if (!PtInRect(&B.area[i].r, p)) continue;
            int what = B.area[i].what, n = B.area[i].n;
            if (what == 9) { if (B.sure && now_s() - B.sure < 5) { B.sure = 0; remove_tasks(-1); } else B.sure = now_s(); again(); break; }
            B.sure = 0;
            if (what == 8) remove_tasks(n); else if (what == 1) open_item(1, B.t[n].id); else if (what == 2) closing(); else if (what == 4) for_all(); else if (what == 3 || what == 11) go_back();
            else if (what == 7) B.with_shot = !B.with_shot; else if (what == 10) go_large(1 + n); else if (what == 12) go_large(3 - B.large);
            else if (what == 20) open_item(2, B.q[n].id); else if (what == 26) { page to = B.page; to.closed = !to.closed; go(to); }
            else if (what == 23) pick(n); else if (what == 24 || what == 41) write_field(what == 41); else if (what == 25) send_answer();
            else if (what == 27) { char own[40]; uint32_t slot = 0; role(&slot); me(own, sizeof own, slot); bool q = B.ask >= 0; n = next_one(own); if (n >= 0) open_item(q ? 2 : 1, q ? B.q[n].id : B.t[n].id); }
            else if (what == 42) look_for("");
            else if (what == 44) open_item(3, "");
            else if (what == 30) { page to = B.page; if (n >= 100) snprintf(to.who, sizeof to.who, "@%.38s", n - 100 < B.people ? B.who[n - 100].key : ""); else snprintf(to.who, sizeof to.who, "%s", n ? B.who[n - 1].key : ""); to.scroll[0] = to.scroll[1] = to.scroll[2] = to.scroll[3] = 0; go(to); }
            again();
            break;
        }
        return 0;
    case WM_KEYDOWN:
        if (l & (1 << 30)) return 0;
        if (w == VK_ESCAPE && B.writing) { put_by(false); again(); }
        else if (w == VK_ESCAPE && on_columns() && searching()) look_for("");
        else if (w == VK_F6) { put_by(true); say_writing(); sg_input_key(B.game, 117u, 1); sg_input_key(B.game, 117u, 0); }      /* (something to say about what stands here) */
        else if (w == VK_F7 || (w == VK_ESCAPE && !go_back())) closing();
        return 0;
    case WM_CHAR: if (typed((wchar_t)w)) return 0; break;
    case WM_CLOSE: closing(); return 0;
    case WM_APP + 1: my_say(); again(); return 0;
    }
    return DefWindowProcW(h, m, w, l);
}

/* ---- the line at the edge of the game: something new has come */
static struct { HWND w; char name[60], text[220]; const wchar_t* foot; double at, secs; int px; } L = { .foot = L"F7 to read", .secs = 9 };
static LRESULT CALLBACK edge_proc(HWND h, UINT m, WPARAM w, LPARAM l)
{
    if (m != WM_PAINT) return m == WM_ERASEBKGND ? 1 : DefWindowProcW(h, m, w, l);
    PAINTSTRUCT ps;
    HDC dc = BeginPaint(h, &ps);
    RECT c;
    GetClientRect(h, &c);
    SetBkMode(dc, TRANSPARENT);
    fill(dc, c, RGB(8, 17, 26));
    fill(dc, box(0, 0, L.px / 6 > 2 ? L.px / 6 : 2, c.bottom), GOLD);
    HFONT f = CreateFontW(-L.px, 0, 0, 0, FW_SEMIBOLD, 0, 0, 0, DEFAULT_CHARSET, OUT_TT_PRECIS, 0, CLEARTYPE_QUALITY, 0, fb_face()), g = CreateFontW(-L.px * 4 / 5, 0, 0, 0, FW_NORMAL, 0, 0, 0, DEFAULT_CHARSET, OUT_TT_PRECIS, 0, CLEARTYPE_QUALITY, 0, L"Segoe UI");
    HGDIOBJ was = SelectObject(dc, f);
    wchar_t t[300];
    char s[300];
    snprintf(s, sizeof s, "%s: %s", L.name, L.text);
    MultiByteToWideChar(CP_UTF8, 0, s, -1, t, 300);
    t[299] = 0;
    RECT r = { L.px * 3 / 4, L.px / 3, c.right - L.px / 2, c.bottom - (L.foot[0] ? L.px * 5 / 4 : L.px / 4) };
    SetTextColor(dc, INK);
    DrawTextW(dc, t, -1, &r, DT_LEFT | DT_WORDBREAK | DT_NOPREFIX | DT_END_ELLIPSIS | DT_EDITCONTROL);
    SelectObject(dc, g);
    r.top = c.bottom - L.px * 5 / 4; r.bottom = c.bottom;
    SetTextColor(dc, GOLD);
    DrawTextW(dc, L.foot, -1, &r, DT_LEFT | DT_SINGLELINE | DT_NOPREFIX);
    SelectObject(dc, was);
    DeleteObject(f); DeleteObject(g);
    EndPaint(h, &ps);
    return 0;
}
/* its first sentence */
static void first_words(const char* p)
{
    size_t n = 0;
    while (p[n] && p[n] != '\n' && n < 150 && !((p[n] == '.' || p[n] == '!' || p[n] == '?') && (p[n + 1] == ' ' || !p[n + 1]))) n++;
    bool whole = p[n] == '.' || p[n] == '!' || p[n] == '?';
    if (whole) n++; else if (n == 150) while (n && ((uint8_t)p[n] & 0xC0) == 0x80) n--;
    snprintf(L.text, sizeof L.text, "%.*s%s", (int)n, p, n >= 150 && !whole ? "..." : "");
}
static void show_line(const char* name, const wchar_t* foot, double secs)
{
    snprintf(L.name, sizeof L.name, "%s", name);
    if (L.name[0] >= 'a' && L.name[0] <= 'z') L.name[0] -= 32;
    L.foot = foot; L.secs = secs;
    L.at = now_s();
    if (L.w) InvalidateRect(L.w, NULL, FALSE);
}
static void line_at_the_edge(const said* s) { first_words(s->text); show_line(s->from, L"F7 to read", 9); }
void bd_line(const char* name, const char* words, const wchar_t* foot, double secs) { first_words(words); show_line(name, foot, secs); }
/* something new has come in, while one played or with a restart: once the game is there, and not over another line */
static void line_of_changes(bool board)
{
    if (!B.tells || !B.changes || (L.at && now_s() - L.at < L.secs + 1) || sg_game_loading(B.game, NULL, NULL)) return;
    B.tells = false;
    snprintf(B.said_of, sizeof B.said_of, "%s", B.c[0].id);
    if (board) return;                  /* (the button there says it) */
    int fresh = B.known[0] ? new_ones(B.known) : 1, items = 0;
    for (int i = 0; i < fresh; i++) { items++; for (const char* p = B.c[i].items; *p; p++) items += *p == '\n'; }
    char one[sizeof B.c->items];
    snprintf(one, sizeof one, "%.*s", (int)strcspn(B.c[0].items, "\n"), B.c[0].items);
    first_words(one);
    size_t n = strlen(L.text);
    if (items > 1) snprintf(L.text + n, sizeof L.text - n, "  (and %d more)", items - 1);
    char name[60] = "New";
    if (B.c[0].restart && B.c[0].version[0]) snprintf(name, sizeof name, "New in version %s", B.c[0].version);
    show_line(name, L"F7: What's new", 9);
}
/* at the left edge, over a third of the way up, nine seconds; clicks go through it */
static void log_page(const char* what) { SYSTEMTIME w; GetLocalTime(&w); printf("[info] %s: %02d:%02d:%02d: %s\n", "board", w.wHour, w.wMinute, w.wSecond, what); fflush(stdout); }      /* (what a freeze is held against) */
static void edge_frame(HWND owner, bool board)
{
    bool on = L.at && now_s() - L.at < L.secs && !board && owner && !IsIconic(owner);
    if (!on) { if (L.w && IsWindowVisible(L.w)) ShowWindow(L.w, SW_HIDE); if (board) L.at = 0; return; }
    RECT c;
    POINT at = { 0, 0 };
    GetClientRect(owner, &c);
    ClientToScreen(owner, &at);
    if (c.bottom < 100) return;
    if (!L.w) {
        static bool made;
        if (!made) { WNDCLASSW k = { .lpfnWndProc = edge_proc, .hInstance = GetModuleHandleW(NULL), .lpszClassName = L"SgpuEdge" }; RegisterClassW(&k); made = true; }
        L.w = CreateWindowExW(WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE, L"SgpuEdge", L"", WS_POPUP, 0, 0, 10, 10, owner, NULL, GetModuleHandleW(NULL), NULL);
        if (!L.w) return;
        SetLayeredWindowAttributes(L.w, 0, 225, LWA_ALPHA);
    }
    int px = c.bottom * 21 / 1080, w = c.bottom * 460 / 1080, h;
    if (px < 13) px = 13;
    h = L.foot[0] ? px * 9 / 2 : px * 7 / 2;
    if (L.px != px) { L.px = px; InvalidateRect(L.w, NULL, FALSE); }
    SetWindowPos(L.w, NULL, at.x + c.bottom * 24 / 1080, at.y + c.bottom * 58 / 100, w, h, SWP_NOACTIVATE | SWP_NOZORDER | SWP_SHOWWINDOW);
}

static void place(HWND owner)
{
    B.owner = owner;
    static bool shaped;
    RECT c, now;
    POINT at = { 0, 0 };
    GetClientRect(owner, &c);
    ClientToScreen(owner, &at);
    if (c.bottom < 100) return;
    /* the same proportions on every screen, whatever its shape: 16 to 9, as large as fits */
    int high = c.right * 9 / 16 < c.bottom ? c.right * 9 / 16 : c.bottom, h = high, w = high * 16 / 9;
    int x = at.x + (c.right - w) / 2, y = at.y + (c.bottom - h) / 2;
    if (B.px != high) {
        static const struct { short size, kind; } FONT[FONTS_] = { { 34, 2 }, { 22, 2 }, { 20, 2 }, { 40, 1 }, { 22, 1 }, { 21, 1 }, { 19, 1 }, { 24, 0 }, { 21, 0 }, { 20, 0 }, { 17, 0 } };
        B.px = high;
        for (int i = 0; i < FONTS_; i++) { if (B.font[i]) DeleteObject(B.font[i]); int px = U(FONT[i].size); B.font[i] = CreateFontW(-(px < 9 ? 9 : px), 0, 0, 0, FONT[i].kind == 1 ? FW_BOLD : FW_NORMAL, 0, 0, 0, DEFAULT_CHARSET, OUT_TT_PRECIS, 0, CLEARTYPE_QUALITY, 0, fb_face_of(FONT[i].kind)); }
        if (B.writing) write_field(B.in_talk);
        for (int i = 0; i < 6; i++) B.limit[i] = 1 << 28;
        shaped = false;
    }
    if (!B.w) {
        static bool made;
        if (!made) { WNDCLASSW k = { .lpfnWndProc = proc, .hInstance = GetModuleHandleW(NULL), .lpszClassName = L"SgpuBoard", .hCursor = LoadCursorW(NULL, (LPCWSTR)IDC_ARROW) }; RegisterClassW(&k); made = true; }
        B.w = CreateWindowExW(WS_EX_TOOLWINDOW, L"SgpuBoard", L"Board", WS_POPUP | WS_CLIPCHILDREN, x, y, w, h, owner, NULL, GetModuleHandleW(NULL), NULL);
        if (!B.w) return;
    }
    if (!shaped) {
        /* (its corners are cut, the game shows there) */
        int x0 = U(20), y0 = U(20), x1 = U(1900) + 1, y1 = U(1060) + 1, k = U(18);
        POINT p[8] = { { x0 + k, y0 }, { x1 - k, y0 }, { x1, y0 + k }, { x1, y1 - k }, { x1 - k, y1 }, { x0 + k, y1 }, { x0, y1 - k }, { x0, y0 + k } };
        SetWindowRgn(B.w, CreatePolygonRgn(p, 8, WINDING), TRUE);
        shaped = true;
    }
    GetWindowRect(B.w, &now);
    if (!B.shown || now.left != x || now.top != y || now.right - now.left != w || now.bottom - now.top != h) {
        bool front = GetForegroundWindow() == owner || GetForegroundWindow() == B.w;
        SetWindowPos(B.w, NULL, x, y, w, h, SWP_NOACTIVATE | SWP_NOZORDER | SWP_SHOWWINDOW);
        if (!B.shown && front) SetFocus(B.w);
        bool now_there = !B.shown;
        B.shown = true;
        if (now_there) { log_page("open"); settle(); }
        InvalidateRect(B.w, NULL, FALSE);
    }
}

/* ------------------------------------------------------------------ outside */

void bd_say(sg_game* game, const char* text)
{
    uint32_t slot = 0;
    if (!text || !text[0] || strlen(text) > 2000) return;
    B.game = game;
    if (role(&slot) == 2) post(0, M_SAY, text, strlen(text) + 1, NULL, 0); else take_say(slot, text);
}

void bd_event(const sg_event* e, sg_view* view, uint32_t width, uint32_t height)
{
    if (e->type != 1117u) return;
    if (e->a != B.pause) {
        B.pause = e->a;
        if (B.pause) {
            /* opened: the picture first, before the window lies over it */
            free(B.shot);
            B.shot = fb_shot(view, width, height, &B.shot_len);
            B.looked = 0; B.sent = false; B.why[0] = 0; B.sure = 0;
            memset(&B.stamp, 0, sizeof B.stamp);
            /* opened anew: the columns, unless somebody was faster and has turned the page already */
            if (e->y > 0.5f) B.page.pause = B.pause;      /* (it was only put aside, for the feedback window over it) */
            if (B.page.pause != B.pause) {
                page to = { .pause = B.pause };
                snprintf(to.who, sizeof to.who, "%s", B.page.who);
                B.page = to;
                B.waits = 0;
                if (B.game && role(NULL) == 1) send_page(-1, &B.page, 255, 0);
            }
            memset(B.writes, 0, sizeof B.writes);
            for (int i = 0; i < 6; i++) B.limit[i] = 1 << 28;
            if (B.game) settle();
        }
    }
    bool done = e->b != 0;
    uint32_t pressed = e->x > 0 && e->x < 256 ? (uint32_t)e->x : 0;
    /* (a game that doesn't say who has closed it: whoever is there and isn't waited for) */
    for (uint32_t k = 0; !pressed && k < 8 && e->a; k++) {
        sg_net_player_info i = { .size = sizeof i };
        if (sg_net_player_info_get(B.game, k, &i) == SG_OK && i.connected && !(e->c >> k & 1u)) B.guess |= 1u << k; else B.guess &= ~(1u << k);
    }
    if (!pressed) pressed = B.guess;
    if (done != B.done || e->c != B.waiting || pressed != B.pressed) {
        if (done != B.done) { B.done_at = now_s(); B.offer = false; }
        B.done = done; B.waiting = e->c; B.pressed = pressed;
        if (B.w) again();
    }
    B.told = now_s();
}

void bd_message(sg_game* game, uint32_t from, const uint8_t* m, uint32_t len)
{
    static struct { char task[48]; uint8_t* p; size_t n; } shot[8];
    B.game = game;
    int r = role(NULL);
    if (len < 6 || from >= 8) return;
    const char* s = (const char*)m + 4;
    uint32_t n = len - 4;
    if (r == 2 && m[1] == M_ALL && !s[n - 1]) {
        cJSON* j = cJSON_Parse(s);
        if (j) { take_answers(cJSON_GetObjectItemCaseSensitive(j, "answers")); take_finished(cJSON_GetObjectItemCaseSensitive(j, "finished")); take_people(cJSON_GetObjectItemCaseSensitive(j, "people")); take_tasks(cJSON_GetObjectItemCaseSensitive(j, "tasks")); take_replies(cJSON_GetObjectItemCaseSensitive(j, "replies")); take_questions(cJSON_GetObjectItemCaseSensitive(j, "questions")); if (!B.tasks) snprintf(B.why, sizeof B.why, "The host has no tasks yet."); }
        cJSON_Delete(j);
        come_back();
        settle();
    } else if (r == 2 && (m[1] == M_PICTURE || m[1] == M_AFTER)) {
        const char* z = memchr(s, 0, n < 48 ? n : 48);
        if (z && B.open >= 0 && B.open < B.tasks && !strcmp(s, B.t[B.open].id)) show_picture(m[1] == M_AFTER, z + 1, n - (size_t)(z + 1 - s));
    } else if (r == 2 && m[1] == M_PAGE && !s[n - 1]) {
        page p;
        uint32_t by, no, own = 0;
        role(&own);
        if (!page_of(s, &p, &by, &no) || (B.pause && p.pause != B.pause)) return;
        if (B.waits && by == own && no == B.waits) B.waits = 0;
        if (B.waits) return;            /* (what we clicked is on its way: it comes after this one) */
        B.page = p;
        settle();
    } else if (r == 1 && m[1] == M_PAGE && !s[n - 1]) {
        page p;
        uint32_t by, no;
        if (!page_of(s, &p, &by, &no)) return;
        if (B.pause && p.pause != B.pause && (int32_t)(p.pause - B.pause) < 0) return;      /* (from before the board was opened anew) */
        B.page = p;
        send_page(-1, &p, from, no);
        settle();
    } else if (r == 2 && m[1] == M_CHAT && !s[n - 1]) {
        cJSON* j = cJSON_Parse(s);
        if (j) { take_talk(cJSON_GetObjectItemCaseSensitive(j, "messages"), NULL); text_of(j, "seen", B.seen, sizeof B.seen); }
        cJSON_Delete(j);
        if (B.w) again();
    } else if (r == 2 && m[1] == M_NEWS && !s[n - 1]) {
        cJSON* j = cJSON_Parse(s);
        if (!B.s) B.s = calloc(TALK, sizeof *B.s);
        if (j && B.s) {
            if (B.saids == TALK) { B.saids--; memmove(&B.s[0], &B.s[1], (TALK - 1) * sizeof *B.s); }
            said* n1 = &B.s[B.saids];
            memset(n1, 0, sizeof *n1);
            text_of(j, "id", n1->id, sizeof n1->id); text_of(j, "from", n1->from, sizeof n1->from); text_of(j, "text", n1->text, sizeof n1->text); text_of(j, "time", n1->time, sizeof n1->time);
            n1->game = cJSON_IsTrue(cJSON_GetObjectItemCaseSensitive(j, "game"));
            bool had = false;
            for (int i = 0; i < B.saids; i++) had |= n1->id[0] && !strcmp(B.s[i].id, n1->id);
            if (!had && n1->text[0]) { B.saids++; if (!n1->game) line_at_the_edge(n1); }
        }
        cJSON_Delete(j);
        if (B.w) again();
    } else if (r == 2 && m[1] == M_CHANGES && !s[n - 1]) {
        cJSON* j = cJSON_Parse(s);
        if (j) { B.asked_new = 1000; take_changes(cJSON_GetObjectItemCaseSensitive(j, "changes")); settle(); }
        cJSON_Delete(j);
    } else if (r == 1 && m[1] == M_ASKNEW) tell_changes((int32_t)from);
    else if (r == 1 && m[1] == M_SAY && !s[n - 1]) {
        char text[2400];
        snprintf(text, sizeof text, "%s", s);
        take_say(from, text);
    } else if (m[1] == M_WRITES && n >= 4 && !s[n - 1]) {
        uint32_t who = r == 1 ? from : (uint32_t)m[4], own = 0;
        const char* what = memchr(s + 2, 0, n - 2);
        role(&own);
        if (who >= 8 || who == own) return;
        what = what && what + 1 < s + n ? what + 1 : "";
        B.writes[who] = m[5] ? now_s() : 0;
        snprintf(B.live[who].item, sizeof B.live[who].item, "%s", s + 2); snprintf(B.live[who].text, sizeof B.live[who].text, "%s", what);
        const char* which = what > s && what < s + n ? what + strlen(what) + 1 : s + n;      /* (the last byte is a 0: it ends inside) */
        snprintf(B.live[who].option, sizeof B.live[who].option, "%s", which < s + n ? which : "");
        if (r == 1) { char* on = malloc(n); if (on) { memcpy(on, s, n); on[0] = (char)who; post(-1, M_WRITES, on, n, NULL, 0); } free(on); }
        if (B.w) again();
    } else if (r == 2 && m[1] == M_QPICTURE) {
        const char* z = memchr(s, 0, n < 48 ? n : 48);
        if (z && B.ask >= 0 && B.ask < B.questions && !strcmp(s, B.q[B.ask].id)) show_picture(0, z + 1, n - (size_t)(z + 1 - s));
    } else if (r == 1 && m[1] == M_ASKQ && !s[n - 1]) {
        size_t k = 0;
        uint8_t* p = question_picture(s, &k);
        if (p && k < 990000) post((int32_t)from, M_QPICTURE, s, strlen(s) + 1, p, k);
        free(p);
    } else if (r == 1 && m[1] == M_REPLY && !s[n - 1]) {
        cJSON* j = cJSON_Parse(s);
        char id[48], option[48], text[1200];
        text_of(j, "question", id, sizeof id); text_of(j, "option", option, sizeof option); text_of(j, "text", text, sizeof text);
        if (id[0]) reply_to(id, from, option, text);
        cJSON_Delete(j);
    } else if (r == 1 && m[1] == M_ASK && !s[n - 1] && n > 1) {
        size_t k = 0;
        uint8_t* p = note_picture(s, &k);
        if (p && k < 990000) post((int32_t)from, M_PICTURE, s, strlen(s) + 1, p, k);
        free(p);
        p = after_picture(s, &k);
        if (p && k < 990000) post((int32_t)from, M_AFTER, s, strlen(s) + 1, p, k);
        free(p);
    } else if (r == 1 && m[1] == M_ASK) { tell((int32_t)from); tell_talk((int32_t)from); if (B.page.pause) send_page((int32_t)from, &B.page, 255, 0); }
    else if (r == 1 && m[1] == M_SHOT) {
        const char* z = memchr(s, 0, n < 48 ? n : 48);
        if (!z) return;
        size_t k = n - (size_t)(z + 1 - s);
        free(shot[from].p);
        shot[from].p = malloc(k); shot[from].n = shot[from].p ? k : 0;
        snprintf(shot[from].task, sizeof shot[from].task, "%s", s);
        if (shot[from].p) memcpy(shot[from].p, z + 1, k);
    } else if (r == 1 && m[1] == M_REMOVE && !s[n - 1]) {
        cJSON* j = cJSON_Parse(s);
        take_off(j);
        cJSON_Delete(j);
    } else if (r == 1 && m[1] == M_ANSWER && !s[n - 1]) {
        cJSON* j = cJSON_Parse(s);
        char id[48], text[2400];
        const cJSON* round = cJSON_GetObjectItemCaseSensitive(j, "round");
        text_of(j, "task", id, sizeof id); text_of(j, "text", text, sizeof text);
        int good = cJSON_IsTrue(cJSON_GetObjectItemCaseSensitive(j, "none")) ? -1 : cJSON_IsTrue(cJSON_GetObjectItemCaseSensitive(j, "good"));
        bool with = shot[from].p && !strcmp(shot[from].task, id);
        judge(id, cJSON_IsNumber(round) ? round->valueint : 0, from, good, text, with ? shot[from].p : NULL, with ? shot[from].n : 0);
        free(shot[from].p);
        shot[from].p = NULL;
        cJSON_Delete(j);
    }
}

/* the others see that somebody is writing, and what: said when it changes, and every two seconds for who comes later */
static void say_writing(void)
{
    double t = now_s();
    static char text[sizeof B.own.text];
    char option[48] = "";
    const char* item = edit_item();
    const draft* d = B.item[0] ? draft_of(B.item, false) : NULL;
    text[0] = 0;
    if (B.writing && B.edit) { wchar_t w[1200] = L""; GetWindowTextW(B.edit, w, 1200); plain(w, text, sizeof text); }
    else if (d && unsent(B.item)) plain(d->text, text, sizeof text);
    if (d && !B.in_talk && unsent(B.item)) snprintf(option, sizeof option, "%s", d->option);
    bool on = B.writing || option[0] || text[0];
    bool news = on != B.wrote || (on && (strcmp(text, B.own.text) || strcmp(option, B.own.option) || strcmp(item, B.own.item)));
    if (!news && (!on || t - B.wrote_at < 2)) return;
    if (news && on && B.wrote && t - B.wrote_at < 0.15) return;
    uint32_t slot = 0;
    int r = role(&slot);
    B.wrote = on; B.wrote_at = t;
    snprintf(B.own.item, sizeof B.own.item, "%s", item); memcpy(B.own.text, text, sizeof text); memcpy(B.own.option, option, sizeof option);
    if (!r) return;
    /* slot, whether (2: writing just now), where, what, and which option is picked */
    char m[2 + sizeof B.own.item + sizeof B.own.text + sizeof B.own.option];
    m[0] = (char)slot; m[1] = B.writing ? 2 : on;
    size_t n = 2 + (size_t)snprintf(m + 2, sizeof B.own.item, "%s", item) + 1;
    n += (size_t)snprintf(m + n, sizeof B.own.text, "%s", text) + 1;
    n += (size_t)snprintf(m + n, sizeof B.own.option, "%s", option) + 1;
    post(r == 1 ? -1 : 0, M_WRITES, m, n, NULL, 0);
}

void bd_frame(sg_game* game, HWND hwnd)
{
    double t = now_s();
    B.game = game;
    if (t - B.peeked > 1.0) {
        int r = role(NULL);
        B.peeked = t;
        if (r != B.was) { B.was = r; B.asked_new = 0; }
        if (r != 2) { load_talk(); load_changes(); }
        /* (whoever comes in after an update learns of it only here) */
        else if (B.asked_new < 20 && t - B.asked_at > 3) { B.asked_new++; B.asked_at = t; post(0, M_ASKNEW, "", 1, NULL, 0); }
        if (B.shown && B.news && t - B.news_since > 1) see_changes();
    }
    line_of_changes(B.pause && t - B.told < 8);
    edge_frame(hwnd, B.pause && t - B.told < 8);
    /* (the game says when it is over. Silence alone means a stutter: only a long one closes the board) */
    bool on = B.pause && t - B.told < 8;
    if (!on) {
        if (B.shown) { put_by(true); say_writing(); ShowWindow(B.w, SW_HIDE); B.shown = false; log_page("closed"); if (hwnd && GetForegroundWindow() == B.w) SetFocus(hwnd); }
        return;
    }
    if (t - B.looked > 1.0) {
        int r = role(NULL);
        bool first = B.looked == 0;
        B.looked = t;
        if (B.w && ((B.arrived && t - B.arrived < 7) || (!B.item[0] && unseen()))) again();      /* (what is seen for a moment, and what counts as seen after one) */
        if (B.sure && t - B.sure > 5) { B.sure = 0; if (B.w) again(); }      /* (nobody clicked again) */
        if (r != 2) {
            /* the tasks may change while one looks */
            FILETIME now = fb_when(L"board.json"), asked = fb_when(L"questions.json");
            if (first || CompareFileTime(&now, &B.stamp) || CompareFileTime(&asked, &B.asked)) { B.stamp = now; B.asked = asked; load(); tell(-1); }
        } else if (first) { B.tasks = 0; B.answers = 0; }
        if (r == 2 && (first || !B.tasks)) post(0, M_ASK, "??", 2, NULL, 0);
    }
    if (B.waits && t - B.turned_at > 2) { B.waits = 0; post(0, M_ASK, "??", 2, NULL, 0); }      /* (the host never passed it on: what does everybody see?) */
    say_writing();
    if (B.w) for (int i = 0; i < 8; i++) if (B.writes[i] && t - B.writes[i] > 5) { B.writes[i] = 0; again(); }
    if (hwnd) place(hwnd);
    if (!B.w || !B.shown) return;
    look_over();
    if (B.done && B.waiting && !B.offer && t - B.done_at > 5 && role(NULL) == 1) { B.offer = true; again(); }
    if (!B.done && gone_on() && t - B.pulsed > 0.04) { B.pulsed = t; pulse(); }
}

bool bd_picture(uint8_t* rgba, uint32_t w, uint32_t h)
{
    if (!B.shown || !B.w || !B.owner) return false;
    RECT r;
    POINT at = { 0, 0 };
    BITMAPINFO bi = { .bmiHeader = { .biSize = sizeof(BITMAPINFOHEADER), .biWidth = (LONG)w, .biHeight = -(LONG)h, .biPlanes = 1, .biBitCount = 32, .biCompression = BI_RGB } };
    uint32_t* bits = NULL;
    HDC screen = GetDC(NULL), dc = CreateCompatibleDC(screen);
    HBITMAP bm = CreateDIBSection(screen, &bi, DIB_RGB_COLORS, (void**)&bits, NULL, 0);
    ReleaseDC(NULL, screen);
    if (!bm || !bits) { if (bm) DeleteObject(bm); DeleteDC(dc); return false; }
    HGDIOBJ was = SelectObject(dc, bm);
    ClientToScreen(B.owner, &at);
    GetWindowRect(B.w, &r);
    /* (round it one sees the game, dark) */
    for (size_t i = 0; i < (size_t)w * h; i++) bits[i] = (uint32_t)(rgba[i * 4] / 4) << 16 | (uint32_t)(rgba[i * 4 + 1] / 4) << 8 | (uint32_t)(rgba[i * 4 + 2] / 4);
    SetViewportOrgEx(dc, r.left - at.x, r.top - at.y, NULL);
    paint(B.w, dc);
    GdiFlush();
    for (size_t i = 0; i < (size_t)w * h; i++) { rgba[i * 4] = (uint8_t)(bits[i] >> 16); rgba[i * 4 + 1] = (uint8_t)(bits[i] >> 8); rgba[i * 4 + 2] = (uint8_t)bits[i]; }
    SelectObject(dc, was);
    DeleteObject(bm); DeleteDC(dc);
    return true;
}
void bd_where(char* out, size_t cap)
{
    out[0] = 0;
    if (!B.shown) return;
    if (B.news) snprintf(out, cap, "F7, what's new");
    else if (B.ask >= 0 && B.ask < B.questions) snprintf(out, cap, "F7, question %s: %s", B.q[B.ask].id, B.q[B.ask].title);
    else if (B.open >= 0 && B.open < B.tasks) snprintf(out, cap, "F7, task %s: %s", B.t[B.open].id, B.t[B.open].title);
    else if (searching()) snprintf(out, cap, "F7, the columns, looking for: %s", B.page.find);
    else snprintf(out, cap, "F7, the columns");
}

bool bd_done(uint32_t slot) { return B.shown && slot < 32 && (B.pressed >> slot & 1u); }

/* over the board everybody points at the same thing: how many pixels 1/1080 of it are, 0 while it isn't there */
float bd_unit(void) { return B.shown ? (float)B.px / 1080.0f : 0; }
