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
 * A task in review is finished when everybody who is in the game at that moment has found it good and nobody wants it changed: then it stands in the third
 * column at once, before board.json says so, and in answers.json under "finished": [ { "task", "round" } ]. Who comes in later turns nothing back. Alone one's
 * own word is enough. Good once more takes one's own good back, as long as it isn't finished.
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
 * opened anew), whether this player has closed it, and a bit for every player it still waits for. 0 or silence: it is closed.
 * Back to the game: key 241, this player has closed it (or opens it again).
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
#include "pointers.h"
#include <ole2.h>
#include <olectl.h>
#include "../../third_party/cjson/cJSON.h"

#define TASKS 400
#define ANSWERS 1200
enum { PROGRESS, REVIEW, DONE };
enum { M_ALL = 1, M_ANSWER, M_SHOT, M_ASK, M_PICTURE, M_REMOVE, M_AFTER, M_REPLY, M_ASKQ, M_QPICTURE, M_PAGE, M_WRITES, M_CHAT, M_NEWS, M_SAY };
typedef struct task { char id[48], title[160], text[1200], who[40], chat[24], note[72], after[200]; int state, prio, round, person; } task;
#define PEOPLE 8
typedef struct person { char key[40], name[40], players[4][40]; int called; } person;
#define QUESTIONS 60
#define REPLIES 400
#define OPTIONS 6
typedef struct question { char id[48], title[160], text[1600], picture[200], best[48], decided[600]; bool closed; int options; struct { char id[48], text[200], more[400]; } o[OPTIONS]; } question;
typedef struct reply { char question[48], player[40], option[48], text[1200], time[32]; } reply;
typedef struct answer { char task[48], player[40], text[2400], picture[200], time[32]; int round; bool good; } answer;
/* the page all look at. kind: 0 the columns, or with `list` all questions, 1 the task id, 2 the question id (from there back to the list if `list`), 3 the talk.
   scroll: the three columns in tasks, all questions in questions, a question in lines of 32/1080, the talk too, but from its end */
typedef struct page { uint32_t pause; int kind, list, closed, large, scroll[6]; char id[48], who[40]; } page;       /* who: only this person's tasks, "" everybody's */
#define TALK 400
typedef struct said { char id[48], from[40], text[2400], time[32]; bool game; } said;      /* game: a player's */
#define DRAFTS 24
typedef struct draft { char of[52], option[48]; wchar_t text[1200]; bool open, sent; double used; } draft;     /* what was picked and written and not sent, for a task or a question ("?id"); open: the field was there when the page was turned; sent: on its way */
typedef struct area { RECT r; int what, n; } area;           /* what: 1 a card, 2 close, 3 back to the columns, 4 good, 5 needs changes, 6 send, 7 with a picture, 10 a picture large (n: 0 before, 1 now), 11 small again;
                                                              20 a question, 21 all questions, 22 back from there, 23 an option, 24 words, 25 send both, 26 the closed ones, 27 the next question, 30 whose tasks, 40 the talk, 41 write there, 42 send it */

static struct {
    sg_game* game;
    HWND     owner, w, edit;
    WNDPROC  edit_proc;
    uint32_t pause, waiting;
    bool     done, shown;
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
    bool     talk;                      /* the talk with whoever keeps the tasks is open */
    said*    s; int saids;
    char     seen[48];                  /* the last of their messages that was on a screen */
    FILETIME talked;                    /* when chat.json was written */
    double   peeked;
    bool     knows;                     /* the messages have been read once: what comes from now on is news */
    uint32_t turned, waits;             /* guest: how many pages we have turned; the one the host hasn't passed on yet (0: none) */
    double   turned_at;
    double   writes[8], wrote_at;       /* who is writing, heard when; when we said so */
    struct { char item[52], text[3400]; } live[8], own;       /* where, and what stands there so far; what we have said of ours */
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
    HFONT    font[4];
    bool     stuck;                     /* answers.json can neither be read nor put aside: nothing is written */
    char     why[200];                  /* what is wrong with the file */
} B = { .open = -1, .ask = -1 };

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
    sg_net_app_send(B.game, to, m, (uint32_t)(4 + an + bn));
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
        text_of(o, "chat", t->chat, sizeof t->chat); text_of(o, "note", t->note, sizeof t->note); text_of(o, "after", t->after, sizeof t->after);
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
        text_of(o, "best", q->best, sizeof q->best); text_of(o, "decided", q->decided, sizeof q->decided); text_of(o, "state", v, sizeof v);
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
        cJSON_AddStringToObject(o, "id", q->id); cJSON_AddStringToObject(o, "title", q->title); cJSON_AddStringToObject(o, "text", q->text); cJSON_AddStringToObject(o, "best", q->best);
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
/* who is in the game and hasn't said anything about it: "Ada, Bo"; how many. (Alone: only oneself) */
static int missing(const task* t, char* out, size_t cap)
{
    int n = 0;
    if (out) out[0] = 0;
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
static bool to_change(const task* t) { for (int i = 0; i < B.answers; i++) if (B.a[i].round == t->round && !strcmp(B.a[i].task, t->id) && !B.a[i].good) return true; return false; }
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
static bool theirs(const task* t) { return !B.page.who[0] || (t->person >= 0 && !_stricmp(B.who[t->person].key, B.page.who)); }
/* the tasks of a column in the order they stand in: in review those that wait for a word come first; how many do */
static int in_column(int k, int* order, int* waiting)
{
    int n = 0;
    *waiting = 0;
    for (int turn = 0; turn < 3; turn++)
        for (int i = 0; i < B.tasks; i++) {
            if (!theirs(&B.t[i]) || column(&B.t[i]) != k || (k == REVIEW ? rank(&B.t[i]) : 0) != turn) continue;
            if (turn < 2) ++*waiting;
            order[n++] = i;
        }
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
        cJSON_AddStringToObject(o, "chat", t->chat); cJSON_AddStringToObject(o, "note", t->note); cJSON_AddStringToObject(o, "state", STATE[t->state]); cJSON_AddStringToObject(o, "priority", PRIO[t->prio]);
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
    if (B.w) InvalidateRect(B.w, NULL, FALSE);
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
        if (B.w) InvalidateRect(B.w, NULL, FALSE);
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
    if (B.w) InvalidateRect(B.w, NULL, FALSE);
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
    if (j && !B.fins_known && !B.stuck) {
        /* from the time when one word was enough: what was finished then stays so */
        for (int i = 0; i < B.tasks; i++) if (B.t[i].state == REVIEW && rank(&B.t[i]) == 0) finish(&B.t[i]);
        B.fins_known = save_words(L"answers.json", "finished", finished_json());
    }
    else if (!B.why[0]) snprintf(B.why, sizeof B.why, "There are no tasks yet (board.json in the feedback folder).");
    cJSON_Delete(j);
    settle();
}

/* host: somebody's word about a task */
static void judge(const char* id, int round, uint32_t slot, bool good, const char* text, const uint8_t* shot, size_t shot_len)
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
    if (a && a->good && good && missing(t, NULL, 0)) {
        /* good once more, and somebody's word is still missing: taken back */
        B.answers--;
        memmove(a, a + 1, (size_t)(&B.a[B.answers] - a) * sizeof *a);
        if (!save_words(L"answers.json", "answers", answers_json())) snprintf(B.why, sizeof B.why, "answers.json can't be written.");
        tell(-1);
        if (B.w) InvalidateRect(B.w, NULL, FALSE);
        return;
    }
    if (!a) { if (B.answers == ANSWERS) return; a = &B.a[B.answers++]; memset(a, 0, sizeof *a); }
    SYSTEMTIME now;
    GetLocalTime(&now);
    snprintf(a->task, sizeof a->task, "%s", id); snprintf(a->player, sizeof a->player, "%s", who); snprintf(a->text, sizeof a->text, "%s", text);
    snprintf(a->time, sizeof a->time, "%04d-%02d-%02d %02d:%02d:%02d", now.wYear, now.wMonth, now.wDay, now.wHour, now.wMinute, now.wSecond);
    a->round = round; a->good = good; a->picture[0] = 0;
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
    if (B.w) InvalidateRect(B.w, NULL, FALSE);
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
    if (B.w) InvalidateRect(B.w, NULL, FALSE);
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
    if (B.w) InvalidateRect(B.w, NULL, FALSE);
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
    if (item[0] == '?') {
        char who[40];
        uint32_t slot = 0;
        role(&slot);
        me(who, sizeof who, slot);
        const reply* own = word_of(item + 1, who);
        wchar_t w[1200];
        int k = 0;
        if (own) snprintf(d->option, sizeof d->option, "%s", own->option);
        if (own && MultiByteToWideChar(CP_UTF8, 0, own->text, -1, w, 1200)) for (wchar_t* p = w; *p && k < 1197; p++) { if (*p == L'\n') d->text[k++] = L'\r'; d->text[k++] = *p; }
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
    if (!d) return false;
    if (item[0] != '?') return d->text[0] != 0;
    char who[40], text[1200];
    uint32_t slot = 0;
    role(&slot);
    me(who, sizeof who, slot);
    const reply* own = word_of(item + 1, who);
    plain(d->text, text, sizeof text);
    return strcmp(d->option, own ? own->option : "") || strcmp(text, own ? own->text : "");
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
#define INK RGB(232, 228, 210)
#define DIM RGB(140, 150, 160)
#define GOLD RGB(232, 184, 92)
#define GOOD RGB(120, 206, 140)
#define TURN RGB(240, 150, 84)

static void push_button(HDC dc, RECT r, int what, const char* s, bool main)
{
    bool hot = B.hot == what * 1000;
    fill(dc, r, main ? (hot ? RGB(250, 204, 112) : GOLD) : hot ? RGB(58, 76, 94) : RGB(34, 48, 62));
    say(dc, 1, main ? RGB(16, 22, 30) : INK, r, s, DT_CENTER | DT_VCENTER | DT_SINGLELINE);
    spot(r, what, 0);
}

/* a picture as large as fits into a place, at its right upper corner, with a word over it; a click on it does `what` */
static void draw_picture(HDC dc, int which, RECT at, const char* word, int what)
{
    OLE_XSIZE_HIMETRIC pw = 0;
    OLE_YSIZE_HIMETRIC ph = 0;
    IPicture_get_Width(B.picture[which], &pw); IPicture_get_Height(B.picture[which], &ph);
    if (word) at.top += U(34);
    int iw = at.right - at.left, ih = pw ? (int)((double)iw * ph / pw) : 0, room = at.bottom - at.top;
    if (ih > room) { ih = room; iw = ph ? (int)((double)ih * pw / ph) : 0; }
    if (iw <= 0 || ih <= 0) return;
    int x = at.right - iw;
    if (word) say(dc, 1, which ? GOOD : DIM, box(x, at.top - U(34), iw, U(30)), word, DT_LEFT | DT_SINGLELINE | DT_VCENTER);
    RECT f = box(x - U(2), at.top - U(2), iw + U(4), ih + U(4));
    fill(dc, f, B.hot == what * 1000 + which ? GOLD : RGB(70, 60, 44));
    SetStretchBltMode(dc, HALFTONE);
    IPicture_Render(B.picture[which], dc, x, at.top, iw, ih, 0, ph, pw, -ph, NULL);
    spot(f, what, which);
}

/* how far a column or a long page has gone up here. (The page says how far it should; here there may be less of it.) */
static const int STEP[6] = { 96, 96, 96, 86, 32, 32 };
static bool is_large(void) { return B.large && B.picture[B.large - 1]; }
static int gone_up(int k) { int v = B.page.scroll[k] * U(STEP[k]); return v < B.limit[k] ? v : B.limit[k]; }
static void limit(int k, int most) { if (most < 0) most = 0; if (B.limit[k] != most) { int before = gone_up(k); B.limit[k] = most; if (gone_up(k) != before && B.w) InvalidateRect(B.w, NULL, FALSE); } }

static int tall(HDC dc, int font, int wide, const char* s, int most)
{
    wchar_t t[3600];
    RECT r = { 0, 0, wide, 0 };
    if (!s[0] || !MultiByteToWideChar(CP_UTF8, 0, s, -1, t, 3600)) return 0;
    SelectObject(dc, B.font[font]);
    DrawTextW(dc, t, -1, &r, DT_CALCRECT | DT_WORDBREAK | DT_NOPREFIX);
    return r.bottom < most ? r.bottom : most;
}
static void frame(HDC dc, RECT r, COLORREF edge, COLORREF in, int thick) { fill(dc, r, edge); InflateRect(&r, -thick, -thick); fill(dc, r, in); }
/* who has said something about a question: "Ada, Bo" */
static void voices(const question* q, char* out, size_t cap)
{
    out[0] = 0;
    for (int i = 0; i < B.replies; i++) if (!strcmp(B.p[i].question, q->id)) snprintf(out + strlen(out), cap - strlen(out), "%s%s", out[0] ? ", " : "", B.p[i].player);
}
/* what somebody else is just writing on the page that is open. How high it is */
static int written(HDC dc, int x, int y, int wide)
{
    uint32_t seat = 0;
    int begun = y;
    role(&seat);
    for (uint32_t s = 0; s < 8; s++) {
        if (s == seat || !B.writes[s] || now_s() - B.writes[s] > 5 || strcmp(B.live[s].item, B.item) || !B.live[s].text[0]) continue;
        char name[40];
        static char line[3500];
        me(name, sizeof name, s);
        snprintf(line, sizeof line, "%s is writing: %s", name, B.live[s].text);
        int h = tall(dc, 0, wide, line, U(260));
        say(dc, 0, GOLD, box(x, y, wide, h), line, DT_LEFT | DT_WORDBREAK);
        y += h + U(8);
    }
    return y - begun;
}
static void question_card(HDC dc, RECT r, int n, const char* mine)
{
    const question* q = &B.q[n];
    char who[200], line[260];
    voices(q, who, sizeof who);
    bool said = word_of(q->id, mine) != NULL;
    frame(dc, r, q->closed ? RGB(44, 58, 70) : said ? RGB(80, 100, 116) : GOLD, B.hot == 20000 + n ? RGB(44, 56, 62) : RGB(24, 34, 44), U(2));
    say(dc, 1, INK, box(r.left + U(16), r.top + U(8), r.right - r.left - U(32), U(32)), q->title, DT_LEFT | DT_SINGLELINE | DT_END_ELLIPSIS);
    if (q->closed) snprintf(line, sizeof line, "Decided: %.200s", q->decided[0] ? q->decided : "-");
    else snprintf(line, sizeof line, "%s%s%s", said ? "You have answered" : "Your word is missing", who[0] ? "   \xE2\x9C\x93 " : "", who);
    int from = r.left + U(16);
    char item[52];
    snprintf(item, sizeof item, "?%.47s", q->id);
    if (!q->closed && unsent(item)) from += say_on(dc, 0, TURN, box(from, r.top + U(40), r.right - from - U(16), U(28)), "not sent yet") + U(14);
    say(dc, 0, q->closed ? DIM : said ? DIM : GOLD, box(from, r.top + U(40), r.right - from - U(16), U(28)), line, DT_LEFT | DT_SINGLELINE | DT_END_ELLIPSIS);
}
/* the next open question one hasn't answered yet, after the one that is open; -1 none */
static int next_question(const char* mine) { for (int k = 1; k < B.questions; k++) { int i = (B.ask + k) % B.questions; if (!B.q[i].closed && !word_of(B.q[i].id, mine)) return i; } return -1; }
static void status(HDC dc, RECT r, bool rest, bool there, const char* else_);
/* over the columns, only while something is asked: the first three, and a way to all of them. How high it is */
static int question_strip(HDC dc, RECT c, int m, int top, const char* mine)
{
    int open = open_questions(), shown = 0;
    if (!open) return 0;
    char head[80];
    snprintf(head, sizeof head, "Open questions  %d", open);
    say(dc, 2, GOLD, box(m + U(2), top - U(6), U(500), U(36)), head, DT_LEFT | DT_SINGLELINE | DT_VCENTER);
    RECT all = box(c.right - m - U(260), top - U(6), U(258), U(36));
    say(dc, 0, B.hot == 21000 ? GOLD : DIM, all, "All questions \xE2\x86\x92", DT_RIGHT | DT_SINGLELINE | DT_VCENTER);
    spot(all, 21, 0);
    int w = (c.right - 2 * m - 2 * U(22)) / 3;
    /* (those one hasn't answered come first) */
    for (int turn = 0; turn < 2; turn++)
        for (int i = 0; i < B.questions && shown < 3; i++) {
            if (B.q[i].closed || (word_of(B.q[i].id, mine) != NULL) != (turn == 1)) continue;
            RECT r = box(m + shown++ * (w + U(22)), top + U(34), w, U(76));
            question_card(dc, r, i, mine);
            spot(r, 20, i);
        }
    return U(128);
}
/* whose tasks: all, or one person's, with how many of them wait for a word. How high the row is */
static int people_row(HDC dc, int m, int top)
{
    int x = m;
    if (B.people < 2) return 0;
    for (int i = -1; i < B.people; i++) {
        int waiting = 0, any = 0;
        for (int k = 0; k < B.tasks; k++) if (i < 0 || B.t[k].person == i) { any++; waiting += column(&B.t[k]) == REVIEW && !answered(&B.t[k]); }
        if (!any) continue;
        bool on = i < 0 ? !B.page.who[0] : !_stricmp(B.page.who, B.who[i].key), hot = B.hot == 30001 + i;
        char s[80];
        if (waiting) snprintf(s, sizeof s, "%s  %d", i < 0 ? "All" : B.who[i].name, waiting); else snprintf(s, sizeof s, "%s", i < 0 ? "All" : B.who[i].name);
        COLORREF c = i < 0 ? INK : color_of(i);
        RECT r = box(x, top - U(4), U(200), U(42));
        frame(dc, r, on ? c : hot ? RGB(120, 140, 156) : RGB(44, 58, 70), on ? RGB(34, 50, 64) : RGB(16, 28, 40), U(on ? 3 : 2));
        say(dc, 1, on || hot ? c : i < 0 ? DIM : c, r, s, DT_CENTER | DT_VCENTER | DT_SINGLELINE);
        spot(r, 30, i + 1);
        x += U(212);
    }
    say(dc, 0, DIM, box(x + U(8), top - U(4), U(500), U(42)), "the number: how many wait for a word", DT_LEFT | DT_VCENTER | DT_SINGLELINE);
    return U(54);
}
static void question_list(HDC dc, RECT c, int m, int top, const char* mine)
{
    push_button(dc, box(m, top + U(8), U(150), U(40)), 22, "\xE2\x86\x90 All tasks", false);
    B.asks_scroll = gone_up(3);
    int closed = B.questions - open_questions(), y = top + U(66) - B.asks_scroll, end = c.bottom - m, begun = y;
    HRGN clip = CreateRectRgn(0, top + U(60), c.right, end);
    SelectClipRgn(dc, clip);
    for (int part = 0; part < 2; part++) {
        if (part == 1 && closed) {
            char t[60];
            RECT r = box(m, y, U(420), U(44));
            snprintf(t, sizeof t, "%s  Decided  %d", B.closed ? "\xE2\x96\xBC" : "\xE2\x96\xB6", closed);
            say(dc, 2, B.hot == 26000 ? GOLD : DIM, r, t, DT_LEFT | DT_SINGLELINE | DT_VCENTER);
            if (r.top > top + U(40) && r.bottom < end) spot(r, 26, 0);
            y += U(52);
            if (!B.closed) break;
        }
        for (int i = 0; i < B.questions; i++) {
            if (B.q[i].closed != (part == 1)) continue;
            RECT r = box(m, y, c.right - 2 * m, U(76));
            y += U(86);
            if (r.bottom < top + U(60) || r.top > end) continue;
            question_card(dc, r, i, mine);
            if (r.top < top + U(60)) r.top = top + U(60);
            if (r.bottom > end) r.bottom = end;
            spot(r, 20, i);
        }
    }
    SelectClipRgn(dc, NULL);
    DeleteObject(clip);
    limit(3, y - begun - (end - top - U(66)));
}
static void question_page(HDC dc, RECT c, int m, int top, const char* mine)
{
    const question* q = &B.q[B.ask];
    const reply* own = word_of(q->id, mine);
    const draft* mark = draft_of(B.item, false);      /* (what one has picked and not sent) */
    const char* picked = mark ? mark->option : own ? own->option : "";
    B.asks_scroll = gone_up(4);
    int w = c.right - 2 * m, left = B.picture[0] ? w * 56 / 100 : w, wide = left - U(24), low = c.bottom - m, foot = q->closed ? 0 : B.writing ? U(300) : U(72), floor = low - foot, y = top + U(66) - B.asks_scroll, begun = y;
    push_button(dc, box(m, top + U(8), U(150), U(40)), 22, "\xE2\x86\x90 Back", false);
    if (B.picture[0]) draw_picture(dc, 0, box(m + left, top + U(68), w - left, low - top - U(68)), NULL, 10);
    HRGN clip = CreateRectRgn(0, top + U(56), m + left, floor);
    SelectClipRgn(dc, clip);
    int h = tall(dc, 3, wide, q->title, U(140));
    say(dc, 3, INK, box(m, y, wide, h), q->title, DT_LEFT | DT_WORDBREAK | DT_END_ELLIPSIS);
    y += h + U(12);
    if ((h = tall(dc, 2, wide, q->text, U(600))) > 0) { say(dc, 2, RGB(200, 204, 200), box(m, y, wide, h), q->text, DT_LEFT | DT_WORDBREAK); y += h + U(18); }
    if (q->closed) {
        char t[700];
        snprintf(t, sizeof t, "Decided: %s", q->decided[0] ? q->decided : "-");
        h = tall(dc, 1, wide, t, U(300));
        say(dc, 1, GOLD, box(m, y, wide, h), t, DT_LEFT | DT_WORDBREAK);
        y += h + U(18);
    }
    for (int i = 0; i < q->options; i++) {
        bool best = q->best[0] && !strcmp(q->best, q->o[i].id), taken = !strcmp(picked, q->o[i].id), hot = B.hot == 23000 + i && !q->closed;
        int in = wide - U(70) - (best ? U(130) : 0), a = tall(dc, 1, in, q->o[i].text, U(100)), b = tall(dc, 0, wide - U(70), q->o[i].more, U(130));
        RECT r = box(m, y, wide, a + b + U(26) + (b ? U(4) : 0));
        frame(dc, r, taken ? GOLD : hot ? RGB(120, 140, 156) : RGB(52, 70, 86), taken ? RGB(48, 44, 32) : hot ? RGB(34, 50, 64) : RGB(22, 36, 48), U(taken ? 3 : 2));
        if (taken) say(dc, 1, GOLD, box(r.left + U(18), r.top + U(12), U(30), U(32)), "\xE2\x9C\x93", DT_LEFT | DT_SINGLELINE);
        say(dc, 1, INK, box(r.left + U(52), r.top + U(12), in, a), q->o[i].text, DT_LEFT | DT_WORDBREAK);
        if (best) say(dc, 0, GOLD, box(r.right - U(146), r.top + U(14), U(130), U(26)), "suggested", DT_RIGHT | DT_SINGLELINE);
        if (b) say(dc, 0, RGB(170, 180, 186), box(r.left + U(52), r.top + U(16) + a, wide - U(70), b), q->o[i].more, DT_LEFT | DT_WORDBREAK);
        y = r.bottom + U(10);
        if (!q->closed) { RECT seen = r; if (seen.top < top + U(56)) seen.top = top + U(56); if (seen.bottom > floor) seen.bottom = floor; if (seen.bottom > seen.top) spot(seen, 23, i); }
    }
    y += U(8);
    for (int i = 0; i < B.replies; i++) {
        const reply* p = &B.p[i];
        if (strcmp(p->question, q->id)) continue;
        const char* what = "";
        for (int k = 0; k < q->options; k++) if (!strcmp(q->o[k].id, p->option)) what = q->o[k].text;
        char line[1500];
        snprintf(line, sizeof line, "%s: %s%s%s", p->player, what, what[0] && p->text[0] ? "  \xE2\x80\x94  " : "", p->text);
        h = tall(dc, 0, wide, line, U(200));
        say(dc, 0, !strcmp(p->player, mine) ? INK : GOOD, box(m, y, wide, h), line, DT_LEFT | DT_WORDBREAK);
        y += h + U(8);
    }
    y += written(dc, m, y, wide);
    SelectClipRgn(dc, NULL);
    DeleteObject(clip);
    int most = y - begun - (floor - top - U(66));
    limit(4, most);
    if (most > B.asks_scroll) say(dc, 0, DIM, box(m + left - U(300), top + U(12), U(280), U(32)), "more below: mouse wheel", DT_RIGHT | DT_SINGLELINE | DT_VCENTER);
    if (q->closed) return;
    bool rest = unsent(B.item), words = mark && mark->text[0], back = own && mark && !mark->option[0] && !words && !B.writing;
    int next = own && !rest && !B.writing ? next_question(mine) : -1, x = m;
    if (B.writing) say(dc, 0, DIM, box(m, low - U(296), wide, U(28)), "In your own words (they go with the option you have picked, if any)", DT_LEFT | DT_SINGLELINE);
    RECT main = box(x, low - U(56), U(250), U(56));
    if (rest || B.writing) push_button(dc, main, 25, back ? "Take it back" : "Send answer", true);
    else if (next >= 0) push_button(dc, main, 27, "Next question \xE2\x86\x92", true);
    else if (!own) { fill(dc, main, RGB(24, 34, 44)); say(dc, 1, RGB(90, 100, 110), main, "Send answer", DT_CENTER | DT_VCENTER | DT_SINGLELINE); }
    if (rest || B.writing || next >= 0 || !own) x += U(266);
    if (!B.writing) { push_button(dc, box(x, low - U(56), U(250), U(56)), 24, own && !rest ? "Change answer" : words ? "Change words..." : "Add words...", false); x += U(266); }
    push_button(dc, box(x, low - U(56), U(130), U(56)), 22, "\xE2\x86\x90 Back", false);
    x += U(150);
    status(dc, box(x, low - U(56), m + wide - x, U(56)), rest || B.writing, own != NULL, "Pick one, or write something");
}
/* what has become of one's answer, in a word beside the buttons */
static void status(HDC dc, RECT r, bool rest, bool there, const char* else_)
{
    const draft* d = draft_of(B.item, false);
    COLORREF c = DIM;
    const char* s = else_;
    if (B.why[0]) { c = TURN; s = B.why; } else if (d && d->sent) { c = TURN; s = "Sending it to the host..."; } else if (now_s() - B.arrived < 4) { c = GOOD; s = "Sent \xE2\x9C\x93"; } else if (rest) { c = TURN; s = "Not sent yet"; } else if (there) { c = GOOD; s = "Your answer is sent."; }
    say(dc, 1, c, r, s, DT_LEFT | DT_SINGLELINE | DT_VCENTER | DT_END_ELLIPSIS);
}

/* the talk with whoever keeps the tasks: the newest at the bottom, the field under it */
static void talk_page(HDC dc, RECT c, int m, int top)
{
    int w = c.right - 2 * m, low = c.bottom - m, floor = low - (B.writing ? U(290) : U(76)), from = top + U(62), y = floor, wide = w - U(40), all = 0;
    push_button(dc, box(m, top + U(8), U(150), U(40)), 22, "\xE2\x86\x90 Back", false);
    say(dc, 2, DIM, box(m + U(170), top + U(8), w - U(180), U(40)), "What the taskmaster writes to you, and what you write back", DT_LEFT | DT_SINGLELINE | DT_VCENTER);
    see_talk();
    fill(dc, box(m, from, w, floor - from), RGB(13, 25, 36));
    HRGN clip = CreateRectRgn(m, from, m + w, floor);
    SelectClipRgn(dc, clip);
    int up = gone_up(5);
    y = floor - U(10) + up;
    y -= written(dc, m + U(20), 1 << 20, wide);
    written(dc, m + U(20), y, wide);
    all = floor - U(10) + up - y;
    for (int i = B.saids - 1; i >= 0; i--) {
        const said* s = &B.s[i];
        int h = tall(dc, 2, wide, s->text, 1 << 20), high = h + U(30) + U(16);
        y -= high; all += high;
        if (y > floor || y + high < from) continue;
        COLORREF who = GOLD;
        if (s->game) {
            uint32_t p = pt_color(0);
            for (uint32_t k = 0; k < 8; k++) { char name[40]; me(name, sizeof name, k); if (!strcmp(name, s->from)) p = pt_color(k); }
            who = p ? RGB(p >> 16 & 255, p >> 8 & 255, p & 255) : GOOD;
        }
        int x = m + U(20) + say_on(dc, 1, who, box(m + U(20), y, U(500), U(30)), s->from) + U(14);
        say(dc, 0, DIM, box(x, y + U(4), U(300), U(26)), strlen(s->time) >= 16 ? s->time + 5 : s->time, DT_LEFT | DT_SINGLELINE);
        say(dc, 2, INK, box(m + U(20), y + U(30), wide, h), s->text, DT_LEFT | DT_WORDBREAK);
    }
    if (!B.saids) say(dc, 2, DIM, box(m + U(20), from + U(20), wide, U(40)), "Nothing yet.", DT_LEFT | DT_SINGLELINE);
    SelectClipRgn(dc, NULL);
    DeleteObject(clip);
    limit(5, all - (floor - from - U(20)));
    if (B.writing) {
        say(dc, 0, DIM, box(m, low - U(288), w, U(24)), "Enter sends, Shift + Enter begins a new line", DT_LEFT | DT_SINGLELINE);
        push_button(dc, box(m, low - U(56), U(210), U(56)), 42, "Send", true);
        push_button(dc, box(m + U(226), low - U(56), U(130), U(56)), 22, "\xE2\x86\x90 Back", false);
    } else push_button(dc, box(m, low - U(56), U(400), U(56)), 41, unsent(B.item) ? "Go on writing..." : "Write to the taskmaster...", true);
    if (B.why[0]) say(dc, 0, TURN, box(m + U(420), low - U(56), w - U(420), U(56)), B.why, DT_LEFT | DT_SINGLELINE | DT_VCENTER | DT_END_ELLIPSIS);
}

/* SGPU_BOARD_TRACE=1 (tests): what is shown and where one can click, a line whenever it changes */
static void trace(void)
{
    static int on = -1;
    static char last[6000];
    char s[6000];
    if (on < 0) { const char* e = getenv("SGPU_BOARD_TRACE"); on = e && e[0] == '1'; }
    if (!on) return;
    int n = snprintf(s, sizeof s, "SGPU_BOARD {\"kind\":%d,\"id\":\"%s\",\"list\":%d,\"closed\":%d,\"large\":%d,\"who\":\"%s\",\"up\":[%d,%d,%d,%d,%d,%d],\"px\":%d,\"writing\":%d,\"done\":%d,\"unsent\":%d,\"pictures\":%d,\"areas\":[",
                     B.talk ? 3 : B.open >= 0 ? 1 : B.ask >= 0 ? 2 : 0, B.open >= 0 || B.ask >= 0 ? B.page.id : "", B.list, B.closed, is_large(), B.page.who, gone_up(0), gone_up(1), gone_up(2), gone_up(3), gone_up(4), gone_up(5), B.px, B.writing, B.done, unsent(B.item), (B.picture[0] != NULL) + 2 * (B.picture[1] != NULL));
    for (int i = 0; i < B.areas && n < (int)sizeof s - 80; i++) n += snprintf(s + n, sizeof s - (size_t)n, "%s[%d,%d,%ld,%ld]", i ? "," : "", B.area[i].what, B.area[i].n, (B.area[i].r.left + B.area[i].r.right) / 2, (B.area[i].r.top + B.area[i].r.bottom) / 2);
    snprintf(s + n, sizeof s - (size_t)n, "]}");
    if (!strcmp(s, last)) return;
    memcpy(last, s, sizeof last);
    printf("%s\n", s);
    fflush(stdout);
}

static void paint(HWND h, HDC to)
{
    RECT c;
    GetClientRect(h, &c);
    HDC dc = CreateCompatibleDC(to);
    HBITMAP bm = CreateCompatibleBitmap(to, c.right, c.bottom);
    HGDIOBJ was = SelectObject(dc, bm), font = SelectObject(dc, B.font[0]);
    SetBkMode(dc, TRANSPARENT);
    B.areas = 0;
    fill(dc, c, RGB(104, 78, 44));
    RECT in = c;
    InflateRect(&in, -U(3), -U(3));
    fill(dc, in, RGB(8, 17, 26));
    int m = U(34), top = U(96);
    say(dc, 3, GOLD, box(m, U(22), c.right - 2 * m, U(56)), "THE BOARD", DT_LEFT | DT_SINGLELINE | DT_VCENTER);
    push_button(dc, box(c.right - m - U(230), U(28), U(230), U(44)), 2, B.done ? "Look again" : "Close (F7)", !B.done);
    {
        int n = unseen();
        char s[60];
        if (n) snprintf(s, sizeof s, "Taskmaster  %d", n); else snprintf(s, sizeof s, "Taskmaster");
        if (!B.talk) push_button(dc, box(c.right - m - U(480), U(28), U(236), U(44)), 40, s, n > 0);
    }
    if (B.done || B.waiting) {
        char who[200] = "Waiting for ";
        int n = 0;
        uint32_t mine = 0;
        role(&mine);
        for (uint32_t s = 0; s < 8; s++) if (B.waiting >> s & 1 && s != mine) { char name[40]; me(name, sizeof name, s); snprintf(who + strlen(who), sizeof who - strlen(who), "%s%s", n++ ? ", " : "", name); }
        if (n && B.done) say(dc, 0, DIM, box(m + U(820), U(70), c.right - 2 * m - U(820), U(26)), who, DT_RIGHT | DT_SINGLELINE | DT_VCENTER);
    }
    char own[40];
    uint32_t seat = 0;
    role(&seat);
    me(own, sizeof own, seat);
    /* somebody else is writing: what, live, as far as it goes on a line (its end). All of it stands on the page they are on */
    for (uint32_t s = 0, line = 0; s < 8 && line < 2; s++) {
        if (s == seat || !B.writes[s] || now_s() - B.writes[s] > 5) continue;
        char name[40], says[400];
        const char* w = B.live[s].text;
        size_t n = strlen(w);
        bool cut = n > 70;
        if (cut) { w += n - 70; while (((uint8_t)*w & 0xC0) == 0x80) w++; }
        me(name, sizeof name, s);
        snprintf(says, sizeof says, "%s is writing%s%s%s", name, n ? ": " : "...", cut ? "..." : "", w);
        for (char* p = says; *p; p++) if (*p == '\n') *p = ' ';
        say(dc, 0, GOLD, box(m + U(250), U(34) + (int)line++ * U(24), U(980), U(26)), says, DT_LEFT | DT_SINGLELINE | DT_END_ELLIPSIS);
    }
    bool asked = B.ask >= 0 && B.ask < B.questions, task_open = B.open >= 0 && B.open < B.tasks;
    if (B.talk) talk_page(dc, c, m, top);
    else if ((asked || task_open) && is_large()) {
        /* a picture as large as the board: the other one takes its place at a click, so that one sees what is different */
        int k = B.large - 1;
        push_button(dc, box(m, top + U(8), U(150), U(40)), 11, "\xE2\x86\x90 Back", false);
        if (B.picture[!k]) push_button(dc, box(m + U(170), top + U(8), U(330), U(40)), 12, k ? "Now  (show how it was)" : "Before  (show it now)", true);
        draw_picture(dc, k, box(m, top + U(62), c.right - 2 * m, c.bottom - m - top - U(62)), NULL, 11);
    } else if (asked) question_page(dc, c, m, top, own);
    else if (B.list) question_list(dc, c, m, top, own);
    else if (!task_open) {
        /* what is asked, and three columns */
        top += question_strip(dc, c, m, top, own);
        top += people_row(dc, m, top);
        static const char* const HEAD[3] = { "In progress", "In review", "Finished" };
        int w = (c.right - 2 * m - 2 * U(22)) / 3;
        for (int k = 0; k < 3; k++) {
            static int order[TASKS];
            int x = m + k * (w + U(22)), waiting, n = in_column(k, order, &waiting), high = U(86), end = c.bottom - m;
            char head[80];
            if (k == REVIEW && waiting != n) snprintf(head, sizeof head, "%s  %d, %d wait for a word", HEAD[k], n, waiting); else snprintf(head, sizeof head, "%s  %d", HEAD[k], n);
            limit(k, n * (high + U(10)) - (end - top - U(50)));
            int y = top + U(50) - gone_up(k);
            fill(dc, box(x, top, w, end - top), RGB(13, 25, 36));
            HRGN clip = CreateRectRgn(x, top + U(46), x + w, end);
            SelectClipRgn(dc, clip);
            for (int at = 0; at < n; at++) {
                int i = order[at];
                const task* t = &B.t[i];
                bool pale = k == REVIEW && at >= waiting;
                RECT r = box(x + U(10), y, w - U(20), high);
                y += high + U(10);
                if (r.bottom < top + U(46) || r.top > end) continue;
                bool hot = B.hot == 1000 + i || (k == DONE && B.hot == 8000 + i);
                fill(dc, r, hot ? RGB(36, 54, 70) : pale ? RGB(16, 29, 41) : RGB(22, 38, 52));
                COLORREF own_color = color_of(t->person);
                fill(dc, box(r.left, r.top, U(8), high), pale ? RGB(GetRValue(own_color) / 2, GetGValue(own_color) / 2, GetBValue(own_color) / 2) : own_color);
                RECT seen, part = { x, top + U(46), x + w, end }, off = box(r.right - U(106), r.top + U(46), U(94), U(30));
                if (k == DONE) {
                    say(dc, 0, B.hot == 8000 + i ? TURN : DIM, off, "Remove", DT_RIGHT | DT_VCENTER | DT_SINGLELINE);
                    if (IntersectRect(&seen, &off, &part)) spot(seen, 8, i);
                }
                say(dc, 1, pale ? DIM : INK, box(r.left + U(20), r.top + U(10), w - U(50), U(32)), t->title, DT_LEFT | DT_SINGLELINE | DT_END_ELLIPSIS);
                char line[260];
                snprintf(line, sizeof line, "%s%s%s", t->chat[0] ? "made by " : "", t->chat, t->prio == 2 ? t->chat[0] ? ", high priority" : "high priority" : "");
                int wide = w - U(48) - (k == DONE ? U(100) : 0);
                if (k == REVIEW) {
                    int right = r.right - U(12);
                    for (int a = B.answers - 1; a >= 0; a--) if (!strcmp(B.a[a].task, t->id) && B.a[a].round == t->round) {
                        char v[64];
                        snprintf(v, sizeof v, "%s %s", B.a[a].good ? "\xE2\x9C\x93" : "\xE2\x9C\x97", B.a[a].player);
                        RECT q = { 0, 0, 0, 0 };
                        say(dc, 0, 0, q, v, DT_CALCRECT | DT_SINGLELINE);
                        wchar_t vw[64];
                        MultiByteToWideChar(CP_UTF8, 0, v, -1, vw, 64);
                        SelectObject(dc, B.font[0]);
                        DrawTextW(dc, vw, -1, &q, DT_CALCRECT | DT_SINGLELINE | DT_NOPREFIX);
                        say(dc, 0, B.a[a].good ? GOOD : TURN, box(right - q.right, r.top + U(48), q.right + U(4), U(28)), v, DT_LEFT | DT_SINGLELINE);
                        right -= q.right + U(14);
                    }
                    wide = right - r.left - U(26);
                }
                int from = r.left + U(20), stop = from + wide;
                if (unsent(t->id)) from += say_on(dc, 0, TURN, box(from, r.top + U(48), stop - from, U(28)), "not sent yet") + U(14);
                if (t->person >= 0 && from < stop) from += say_on(dc, 0, pale ? DIM : own_color, box(from, r.top + U(48), stop - from, U(28)), B.who[t->person].name) + U(14);
                if (from < stop) say(dc, 0, DIM, box(from, r.top + U(48), stop - from, U(28)), line, DT_LEFT | DT_SINGLELINE | DT_END_ELLIPSIS);
                if (IntersectRect(&seen, &r, &part)) spot(seen, 1, i);
            }
            SelectClipRgn(dc, NULL);
            DeleteObject(clip);
            say(dc, 2, k == REVIEW ? GOLD : INK, box(x + U(16), top + U(6), w - U(32), U(38)), head, DT_LEFT | DT_SINGLELINE | DT_VCENTER);
            if (k == DONE && n) {
                bool ask = B.sure && now_s() - B.sure < 5;
                RECT all = box(x + w - U(216), top + U(6), U(200), U(38));
                say(dc, 0, ask || B.hot == 9000 ? TURN : DIM, all, ask ? "Click again: remove all" : "Remove all", DT_RIGHT | DT_SINGLELINE | DT_VCENTER);
                spot(all, 9, 0);
            }
        }
        if (B.why[0] || !B.tasks) say(dc, 0, B.why[0] ? TURN : DIM, box(m, c.bottom - U(30), c.right - 2 * m, U(26)), B.why[0] ? B.why : "Asking the host for the tasks...", DT_LEFT | DT_SINGLELINE);
    } else {
        /* one task */
        const task* t = &B.t[B.open];
        uint32_t slot = 0;
        int x = m, w = c.right - 2 * m, left = B.picture[0] || B.picture[1] ? w * 52 / 100 : w, y = top + U(8);
        role(&slot);
        push_button(dc, box(x, y, U(150), U(40)), 3, "\xE2\x86\x90 All tasks", false);
        static const char* const NOW[3] = { "in progress", "in review: try it, then say how it is", "done" };
        char line[400];
        snprintf(line, sizeof line, "%s%s   %s%s", t->chat[0] ? "made by " : "", t->chat, NOW[t->state], t->prio == 2 ? "   high priority" : "");
        int from = x + U(170);
        if (t->person >= 0) from += say_on(dc, 1, color_of(t->person), box(from, y + U(4), U(300), U(36)), B.who[t->person].name) + U(18);
        say(dc, 0, DIM, box(from, y, x + w - from, U(40)), line, DT_LEFT | DT_SINGLELINE | DT_VCENTER | DT_END_ELLIPSIS);
        y += U(60);
        y += say(dc, 3, INK, box(x, y, left - U(20), U(140)), t->title, DT_LEFT | DT_WORDBREAK | DT_END_ELLIPSIS) + U(12);
        y += say(dc, 2, RGB(200, 204, 200), box(x, y, left - U(20), U(230)), t->text, DT_LEFT | DT_WORDBREAK | DT_END_ELLIPSIS) + U(24);
        if (B.picture[0] || B.picture[1]) {
            /* with both one over the other, so that each is as wide as its column */
            int room = c.bottom - m - (top + U(68)), both = B.picture[0] && B.picture[1];
            for (int k = 0, n = 0; k < 2; k++) if (B.picture[k]) draw_picture(dc, k, box(x + left, top + U(68) + n++ * (room + U(16)) / 2, w - left, both ? (room - U(16)) / 2 : room), both || k ? (k ? "Now" : "Before") : NULL, 10);
        }
        char mine[40];
        me(mine, sizeof mine, slot);
        y += written(dc, x, y, left - U(20));
        for (int i = B.answers - 1; i >= 0 && y < c.bottom - U(350); i--) {
            const answer* a = &B.a[i];
            if (strcmp(a->task, t->id)) continue;
            snprintf(line, sizeof line, "%s %s: %s%s", a->good ? "\xE2\x9C\x93" : "\xE2\x9C\x97", a->player, a->good ? "good" : "needs changes", a->round != t->round ? "   (before the last changes)" : "");
            say(dc, 1, a->round != t->round ? DIM : a->good ? GOOD : TURN, box(x, y, left - U(20), U(32)), line, DT_LEFT | DT_SINGLELINE);
            y += U(32);
            if (a->text[0]) y += say(dc, 0, INK, box(x + U(26), y, left - U(46), U(120)), a->text, DT_LEFT | DT_WORDBREAK | DT_END_ELLIPSIS);
            y += U(10);
        }
        int low = c.bottom - m;
        bool there = false;             /* (the host's list says whether it arrived) */
        for (int i = 0; i < B.answers; i++) there |= !strcmp(B.a[i].task, t->id) && B.a[i].round == t->round && !strcmp(B.a[i].player, mine);
        if (t->state == REVIEW && finished(t)) {
            push_button(dc, box(x, low - U(56), U(130), U(56)), 3, "\xE2\x86\x90 Back", false);
            say(dc, 1, GOOD, box(x + U(150), low - U(56), left - U(170), U(56)), "Finished \xE2\x9C\x93", DT_LEFT | DT_SINGLELINE | DT_VCENTER);
        } else if (t->state == REVIEW) {
            bool rest = unsent(t->id);
            const answer* own_word = answer_of(t, mine);
            int at = x;
            if (B.writing) {
                say(dc, 0, DIM, box(x, low - U(296), left - U(20), U(28)), "What should be different?", DT_LEFT | DT_SINGLELINE);
                push_button(dc, box(at, low - U(56), U(210), U(56)), 6, "Send answer", true); at += U(226);
                push_button(dc, box(at, low - U(56), U(370), U(56)), 7, B.with_shot ? "With a picture of this moment: yes" : "With a picture of this moment: no", false); at += U(386);
            } else {
                /* (one's own good, and somebody's word is missing: it can still be taken back) */
                bool said_good = own_word && own_word->good && missing(t, NULL, 0);
                push_button(dc, box(at, low - U(56), U(210), U(56)), 4, said_good ? "Take good back" : "Good", !said_good); at += U(226);
                push_button(dc, box(at, low - U(56), U(250), U(56)), 5, rest ? "Go on writing..." : "Needs changes...", false); at += U(266);
            }
            push_button(dc, box(at, low - U(56), U(130), U(56)), 3, "\xE2\x86\x90 Back", false); at += U(150);
            status(dc, box(at, low - U(56), x + left - U(20) - at, U(56)), rest || B.writing, there, "");
            /* over the buttons: whose word is still missing */
            if (!B.writing) {
                char who[200], word[400] = "";
                int n = missing(t, who, sizeof who);
                for (int i = 0; i < B.answers; i++) if (B.a[i].round == t->round && !strcmp(B.a[i].task, t->id)) snprintf(word + strlen(word), sizeof word - strlen(word), "%s%s: %s", word[0] ? ", " : "", B.a[i].player, B.a[i].good ? "good" : "needs changes");
                if (word[0] && n) snprintf(word + strlen(word), sizeof word - strlen(word), "   \xE2\x80\x94   waiting for %s", who);
                if (word[0]) say(dc, 1, to_change(t) ? TURN : GOLD, box(x, low - U(98), left - U(20), U(34)), word, DT_LEFT | DT_SINGLELINE | DT_END_ELLIPSIS);
            }
        }
    }
    trace();
    BitBlt(to, 0, 0, c.right, c.bottom, dc, 0, 0, SRCCOPY);
    SelectObject(dc, font); SelectObject(dc, was);
    DeleteObject(bm); DeleteDC(dc);
}

static LRESULT CALLBACK edit_proc(HWND h, UINT m, WPARAM w, LPARAM l)
{
    if (m == WM_KEYDOWN && (w == VK_ESCAPE || w == VK_F7)) return SendMessageW(GetParent(h), m, w, l);
    if (m == WM_KEYDOWN && w == 'A' && (GetKeyState(VK_CONTROL) & 0x8000)) { SendMessageW(h, EM_SETSEL, 0, -1); return 0; }
    if (B.talk && (m == WM_KEYDOWN || m == WM_CHAR) && w == VK_RETURN && !(GetKeyState(VK_SHIFT) & 0x8000)) { if (m == WM_KEYDOWN) PostMessageW(GetParent(h), WM_APP + 1, 0, 0); return 0; }      /* (Enter sends; with Shift a new line) */
    if (m == WM_CHAR && (w == 27 || w == 1 || w == 127)) return 0;
    return CallWindowProcW(B.edit_proc, h, m, w, l);
}

/* the field goes, what stands in it is kept. again: it comes back by itself with the page (somebody else turned it) */
static void put_by(bool again)
{
    B.writing = false;
    if (!B.edit) return;
    draft* d = draft_of(B.item, true);
    if (d) { GetWindowTextW(B.edit, d->text, 1200); d->open = again && d->text[0]; }
    bool had = GetFocus() == B.edit;
    DestroyWindow(B.edit);
    B.edit = NULL;
    if (had && B.w) SetFocus(B.w);
}

static void write_field(bool on)
{
    put_by(on);
    draft* d = on && B.w ? draft_of(B.item, true) : NULL;
    if (d) {
        RECT c;
        GetClientRect(B.w, &c);
        int m = U(34), w = c.right - 2 * m;
        B.writing = true;
        d->open = false;
        B.edit = CreateWindowExW(0, L"EDIT", L"", WS_CHILD | WS_VISIBLE | WS_BORDER | ES_MULTILINE | ES_AUTOVSCROLL | ES_WANTRETURN, m, c.bottom - m - U(262), (B.picture[0] || B.picture[1] ? w * 52 / 100 : w) - U(20), U(190), B.w, NULL, GetModuleHandleW(NULL), NULL);
        if (B.edit) {
            B.edit_proc = (WNDPROC)SetWindowLongPtrW(B.edit, GWLP_WNDPROC, (LONG_PTR)edit_proc);
            SendMessageW(B.edit, WM_SETFONT, (WPARAM)B.font[2], FALSE); SendMessageW(B.edit, EM_SETLIMITTEXT, 1100, 0); SetWindowTextW(B.edit, d->text); SendMessageW(B.edit, EM_SETSEL, 1100, 1100);
            /* (the keyboard is ours only while the game's window is in front) */
            HWND front = GetForegroundWindow();
            if (front == B.w || front == B.owner) SetFocus(B.edit);
        }
    }
    if (B.w) InvalidateRect(B.w, NULL, FALSE);
}
/* (an answer may only come through the host: the draft stays until its list has it) */
static void sent(void)
{
    put_by(false);
    draft* d = draft_of(B.item, false);
    if (d) { if (role(NULL) == 2) d->sent = true; else memset(d, 0, sizeof *d); }
    if (role(NULL) != 2 && !B.why[0]) B.arrived = now_s();
    if (B.w) { SetFocus(B.w); InvalidateRect(B.w, NULL, FALSE); }
}
/* one's word about a task: good, or what stands in the field */
static void my_word(bool good)
{
    char text[2400] = "";
    wchar_t w[1200] = L"";
    if (B.open < 0 || B.open >= B.tasks) return;
    const task* k = &B.t[B.open];
    if (!good && B.edit) GetWindowTextW(B.edit, w, 1200);
    plain(w, text, sizeof text);
    bool shot = !good && B.with_shot && B.shot_len;
    uint32_t slot = 0;
    draft_of(B.item, true);
    if (role(&slot) == 2) {
        cJSON* j = cJSON_CreateObject();
        cJSON_AddStringToObject(j, "task", k->id); cJSON_AddNumberToObject(j, "round", k->round); cJSON_AddBoolToObject(j, "good", good); cJSON_AddStringToObject(j, "text", text);
        char* s = cJSON_PrintUnformatted(j);
        /* (the picture first: the host puts the two together) */
        if (shot) post(0, M_SHOT, k->id, strlen(k->id) + 1, B.shot, B.shot_len);
        if (s) post(0, M_ANSWER, s, strlen(s) + 1, NULL, 0);
        free(s);
        cJSON_Delete(j);
    } else { B.why[0] = 0; judge(k->id, k->round, slot, good, text, shot ? B.shot : NULL, shot ? B.shot_len : 0); }
    sent();
}

/* an option is only marked (picked once more: not any more), "Send answer" sends it with the words */
static void pick(int n)
{
    if (B.ask < 0 || B.ask >= B.questions || n < 0 || n >= B.q[B.ask].options) return;
    draft* d = draft_of(B.item, true);
    if (!d) return;
    d->sent = false;
    if (!strcmp(d->option, B.q[B.ask].o[n].id)) d->option[0] = 0; else snprintf(d->option, sizeof d->option, "%s", B.q[B.ask].o[n].id);
}
static void my_reply(void)
{
    if (B.ask < 0 || B.ask >= B.questions) return;
    char id[48], text[1200] = "";
    snprintf(id, sizeof id, "%s", B.q[B.ask].id);
    draft* d = draft_of(B.item, true);
    uint32_t slot = 0;
    if (!d) return;
    if (B.edit) GetWindowTextW(B.edit, d->text, 1200);
    plain(d->text, text, sizeof text);
    if (role(&slot) == 2) {
        cJSON* j = cJSON_CreateObject();
        cJSON_AddStringToObject(j, "question", id); cJSON_AddStringToObject(j, "option", d->option); cJSON_AddStringToObject(j, "text", text);
        char* s = cJSON_PrintUnformatted(j);
        if (s) post(0, M_REPLY, s, strlen(s) + 1, NULL, 0);
        free(s);
        cJSON_Delete(j);
    } else reply_to(id, slot, d->option, text);
    sent();
}
/* what stands in the field goes to whoever keeps the tasks */
static void my_say(void)
{
    char text[2400] = "";
    wchar_t w[1200] = L"";
    uint32_t slot = 0;
    if (!B.edit) return;
    GetWindowTextW(B.edit, w, 1200);
    plain(w, text, sizeof text);
    if (!text[0]) return;
    if (role(&slot) == 2) post(0, M_SAY, text, strlen(text) + 1, NULL, 0); else take_say(slot, text);
    if (B.why[0]) return;
    put_by(false);
    draft* d = draft_of(B.item, false);
    if (d) memset(d, 0, sizeof *d);
    if (B.page.scroll[5]) { page p = B.page; p.scroll[5] = 0; go(p); }
}
/* guest: the host's list came. What we sent is in it: the draft has done its work */
static void come_back(void)
{
    char who[40];
    uint32_t slot = 0;
    role(&slot);
    me(who, sizeof who, slot);
    for (int i = 0; B.drafts && i < DRAFTS; i++) {
        draft* d = &B.drafts[i];
        bool there = false;
        if (!d->of[0] || !d->sent) continue;
        if (d->of[0] == '?') there = !unsent(d->of);
        else for (int k = 0; k < B.tasks; k++) if (!strcmp(B.t[k].id, d->of)) for (int a = 0; a < B.answers; a++) there |= !strcmp(B.a[a].task, d->of) && B.a[a].round == B.t[k].round && !strcmp(B.a[a].player, who);
        if (there) { memset(d, 0, sizeof *d); B.arrived = now_s(); }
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
    if (B.open >= 0) snprintf(item, sizeof item, "%.47s", p->id); else if (B.ask >= 0) snprintf(item, sizeof item, "?%.47s", p->id);
    B.talk = p->kind == 3;
    if (B.talk) snprintf(item, sizeof item, "#talk");
    B.list = p->list != 0; B.closed = p->closed != 0;
    if (strcmp(item, B.item)) {
        put_by(true);
        no_pictures();
        snprintf(B.item, sizeof B.item, "%s", item);
        B.sent = false; B.with_shot = true; B.limit[4] = 1 << 28;
        if (B.ask >= 0) B.why[0] = 0;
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
    else if (item[0] && !B.edit && B.w && B.shown) { const draft* d = draft_of(item, false); if (d && d->open) write_field(true); }
    if (B.w) InvalidateRect(B.w, NULL, FALSE);
}

static char* page_json(const page* p, uint32_t by, uint32_t no)
{
    cJSON* o = cJSON_CreateObject();
    cJSON_AddNumberToObject(o, "pause", p->pause); cJSON_AddNumberToObject(o, "kind", p->kind); cJSON_AddNumberToObject(o, "list", p->list); cJSON_AddNumberToObject(o, "closed", p->closed);
    cJSON_AddNumberToObject(o, "large", p->large); cJSON_AddItemToObject(o, "scroll", cJSON_CreateIntArray(p->scroll, 6)); cJSON_AddStringToObject(o, "id", p->id); cJSON_AddStringToObject(o, "who", p->who);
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
    text_of(o, "id", p->id, sizeof p->id); text_of(o, "who", p->who, sizeof p->who);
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
    if (is_large()) p.large = 0; else if (B.ask >= 0 || B.open >= 0 || B.talk) { p.kind = 0; p.large = 0; p.id[0] = 0; } else if (B.list) p.list = 0; else return false;
    go(p);
    return true;
}
static void go_up(int k, int steps)
{
    page p = B.page;
    int step = U(STEP[k]), most = step > 0 ? (B.limit[k] + step - 1) / step : 0, from = p.scroll[k] < most ? p.scroll[k] : most, to = from + steps;
    if (to > most) to = most;
    if (to < 0) to = 0;
    if (to == from) return;
    p.scroll[k] = to;
    go(p);
}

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
        int k = c.right ? p.x * 3 / c.right : 0, steps;
        B.wheel += (short)HIWORD(w);
        steps = B.wheel / 120;
        B.wheel -= steps * 120;
        if (!steps || is_large()) return 0;
        if (B.talk) go_up(5, 3 * steps); else if (B.ask >= 0) go_up(4, -3 * steps); else if (B.list) go_up(3, -steps); else if (B.open < 0 && k >= 0 && k < 3) go_up(k, -steps);
        return 0;
    }
    case WM_LBUTTONUP:
        for (int i = 0; i < B.areas; i++) {
            if (!PtInRect(&B.area[i].r, p)) continue;
            int what = B.area[i].what, n = B.area[i].n;
            if (what == 9) { if (B.sure && now_s() - B.sure < 5) { B.sure = 0; remove_tasks(-1); } else B.sure = now_s(); InvalidateRect(h, NULL, FALSE); break; }
            B.sure = 0;
            if (what == 8) remove_tasks(n); else if (what == 1) open_item(1, B.t[n].id); else if (what == 2) closing(); else if (what == 3 || what == 11 || what == 22) go_back(); else if (what == 4) my_word(true);
            else if (what == 5 || what == 24) write_field(true); else if (what == 6) my_word(false); else if (what == 7) B.with_shot = !B.with_shot; else if (what == 10) go_large(1 + n); else if (what == 12) go_large(3 - B.large);
            else if (what == 20) open_item(2, B.q[n].id); else if (what == 21) { page to = B.page; to.list = 1; to.scroll[3] = 0; go(to); } else if (what == 26) { page to = B.page; to.closed = !to.closed; go(to); }
            else if (what == 23) pick(n); else if (what == 25) my_reply(); else if (what == 27) { char own[40]; uint32_t slot = 0; role(&slot); me(own, sizeof own, slot); n = next_question(own); if (n >= 0) open_item(2, B.q[n].id); }
            else if (what == 40) { page to = B.page; to.kind = 3; to.large = 0; to.scroll[5] = 0; to.id[0] = 0; go(to); } else if (what == 41) write_field(true); else if (what == 42) my_say();
            else if (what == 30) { page to = B.page; snprintf(to.who, sizeof to.who, "%s", n ? B.who[n - 1].key : ""); to.scroll[0] = to.scroll[1] = to.scroll[2] = 0; go(to); }
            InvalidateRect(h, NULL, FALSE);
            break;
        }
        return 0;
    case WM_KEYDOWN:
        if (l & (1 << 30)) return 0;
        if (w == VK_ESCAPE && B.writing) write_field(false);
        else if (w == VK_F7 || (w == VK_ESCAPE && !go_back())) closing();
        return 0;
    case WM_CLOSE: closing(); return 0;
    case WM_APP + 1: my_say(); InvalidateRect(h, NULL, FALSE); return 0;
    }
    return DefWindowProcW(h, m, w, l);
}

/* ---- the line at the edge of the game: something new has come */
static struct { HWND w; char name[40], text[200]; double at; int px; } L;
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
    wchar_t t[260];
    char s[260];
    snprintf(s, sizeof s, "%s: %s", L.name, L.text);
    MultiByteToWideChar(CP_UTF8, 0, s, -1, t, 260);
    t[259] = 0;
    RECT r = { L.px * 3 / 4, L.px / 3, c.right - L.px / 2, c.bottom - L.px * 5 / 4 };
    SetTextColor(dc, INK);
    DrawTextW(dc, t, -1, &r, DT_LEFT | DT_WORDBREAK | DT_NOPREFIX | DT_END_ELLIPSIS | DT_EDITCONTROL);
    SelectObject(dc, g);
    r.top = c.bottom - L.px * 5 / 4; r.bottom = c.bottom;
    SetTextColor(dc, GOLD);
    DrawTextW(dc, L"F7 to read", -1, &r, DT_LEFT | DT_SINGLELINE | DT_NOPREFIX);
    SelectObject(dc, was);
    DeleteObject(f); DeleteObject(g);
    EndPaint(h, &ps);
    return 0;
}
/* its first sentence */
static void line_at_the_edge(const said* s)
{
    size_t n = 0;
    const char* p = s->text;
    while (p[n] && p[n] != '\n' && n < 150 && !((p[n] == '.' || p[n] == '!' || p[n] == '?') && (p[n + 1] == ' ' || !p[n + 1]))) n++;
    bool whole = p[n] == '.' || p[n] == '!' || p[n] == '?';
    if (whole) n++; else if (n == 150) while (n && ((uint8_t)p[n] & 0xC0) == 0x80) n--;
    snprintf(L.text, sizeof L.text, "%.*s%s", (int)n, p, n >= 150 && !whole ? "..." : "");
    snprintf(L.name, sizeof L.name, "%s", s->from);
    if (L.name[0] >= 'a' && L.name[0] <= 'z') L.name[0] -= 32;
    L.at = now_s();
    if (L.w) InvalidateRect(L.w, NULL, FALSE);
}
/* at the left edge, over a third of the way up, nine seconds; clicks go through it */
static void edge_frame(HWND owner, bool board)
{
    bool on = L.at && now_s() - L.at < 9 && !board && owner && !IsIconic(owner);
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
    h = px * 9 / 2;
    if (L.px != px) { L.px = px; InvalidateRect(L.w, NULL, FALSE); }
    SetWindowPos(L.w, NULL, at.x + c.bottom * 24 / 1080, at.y + c.bottom * 58 / 100, w, h, SWP_NOACTIVATE | SWP_NOZORDER | SWP_SHOWWINDOW);
}

static void place(HWND owner)
{
    B.owner = owner;
    RECT c, now;
    POINT at = { 0, 0 };
    GetClientRect(owner, &c);
    ClientToScreen(owner, &at);
    if (c.bottom < 100) return;
    /* the same proportions on every screen, whatever its shape: 16 to 9, as large as fits */
    int high = c.right * 9 / 16 < c.bottom ? c.right * 9 / 16 : c.bottom, h = high * 88 / 100, w = high * 167 / 100;
    int x = at.x + (c.right - w) / 2, y = at.y + (c.bottom - h) / 2;
    if (B.px != high) {
        static const int size[4] = { 19, 24, 24, 38 }, weight[4] = { FW_NORMAL, FW_SEMIBOLD, FW_NORMAL, FW_SEMIBOLD };
        B.px = high;
        for (int i = 0; i < 4; i++) { if (B.font[i]) DeleteObject(B.font[i]); int px = U(size[i]); B.font[i] = CreateFontW(-(px < 11 ? 11 : px), 0, 0, 0, weight[i], 0, 0, 0, DEFAULT_CHARSET, OUT_TT_PRECIS, 0, CLEARTYPE_QUALITY, 0, i == 0 ? L"Segoe UI" : fb_face()); }
        if (B.writing) write_field(true);
        for (int i = 0; i < 6; i++) B.limit[i] = 1 << 28;
    }
    if (!B.w) {
        static bool made;
        if (!made) { WNDCLASSW k = { .lpfnWndProc = proc, .hInstance = GetModuleHandleW(NULL), .lpszClassName = L"SgpuBoard", .hCursor = LoadCursorW(NULL, (LPCWSTR)IDC_ARROW) }; RegisterClassW(&k); made = true; }
        B.w = CreateWindowExW(WS_EX_TOOLWINDOW, L"SgpuBoard", L"Board", WS_POPUP | WS_CLIPCHILDREN, x, y, w, h, owner, NULL, GetModuleHandleW(NULL), NULL);
        if (!B.w) return;
    }
    GetWindowRect(B.w, &now);
    if (!B.shown || now.left != x || now.top != y || now.right - now.left != w || now.bottom - now.top != h) {
        bool front = GetForegroundWindow() == owner || GetForegroundWindow() == B.w;
        SetWindowPos(B.w, NULL, x, y, w, h, SWP_NOACTIVATE | SWP_NOZORDER | SWP_SHOWWINDOW);
        if (!B.shown && front) SetFocus(B.w);
        bool now_there = !B.shown;
        B.shown = true;
        if (now_there) settle();
        InvalidateRect(B.w, NULL, FALSE);
    }
}

/* ------------------------------------------------------------------ outside */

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
    if (done != B.done || e->c != B.waiting) { B.done = done; B.waiting = e->c; if (B.w) InvalidateRect(B.w, NULL, FALSE); }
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
        if (B.w) InvalidateRect(B.w, NULL, FALSE);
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
        if (B.w) InvalidateRect(B.w, NULL, FALSE);
    } else if (r == 1 && m[1] == M_SAY && !s[n - 1]) {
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
        if (r == 1) { char* on = malloc(n); if (on) { memcpy(on, s, n); on[0] = (char)who; post(-1, M_WRITES, on, n, NULL, 0); } free(on); }
        if (B.w) InvalidateRect(B.w, NULL, FALSE);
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
        bool good = cJSON_IsTrue(cJSON_GetObjectItemCaseSensitive(j, "good")), with = shot[from].p && !strcmp(shot[from].task, id);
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
    text[0] = 0;
    if (B.writing && B.edit) { wchar_t w[1200] = L""; GetWindowTextW(B.edit, w, 1200); plain(w, text, sizeof text); }
    bool news = B.writing != B.wrote || (B.writing && (strcmp(text, B.own.text) || strcmp(B.item, B.own.item)));
    if (!news && (!B.writing || t - B.wrote_at < 2)) return;
    if (news && B.writing && B.wrote && t - B.wrote_at < 0.15) return;
    uint32_t slot = 0;
    int r = role(&slot);
    B.wrote = B.writing; B.wrote_at = t;
    snprintf(B.own.item, sizeof B.own.item, "%s", B.item); memcpy(B.own.text, text, sizeof text);
    if (!r) return;
    /* slot, whether, where, what */
    char m[2 + sizeof B.own.item + sizeof B.own.text];
    m[0] = (char)slot; m[1] = B.writing;
    size_t n = 2 + (size_t)snprintf(m + 2, sizeof B.own.item, "%s", B.item) + 1;
    n += (size_t)snprintf(m + n, sizeof B.own.text, "%s", text) + 1;
    post(r == 1 ? -1 : 0, M_WRITES, m, n, NULL, 0);
}

void bd_frame(sg_game* game, HWND hwnd)
{
    double t = now_s();
    B.game = game;
    if (t - B.peeked > 1.0) { B.peeked = t; if (role(NULL) != 2) load_talk(); }
    edge_frame(hwnd, B.pause && t - B.told < 8);
    /* (the game says when it is over. Silence alone means a stutter: only a long one closes the board) */
    bool on = B.pause && t - B.told < 8;
    if (!on) {
        if (B.shown) { put_by(true); say_writing(); ShowWindow(B.w, SW_HIDE); B.shown = false; if (hwnd && GetForegroundWindow() == B.w) SetFocus(hwnd); }
        return;
    }
    if (t - B.looked > 1.0) {
        int r = role(NULL);
        bool first = B.looked == 0;
        B.looked = t;
        if (B.arrived && t - B.arrived < 7 && B.w) InvalidateRect(B.w, NULL, FALSE);
        if (B.sure && t - B.sure > 5) { B.sure = 0; if (B.w) InvalidateRect(B.w, NULL, FALSE); }      /* (nobody clicked again) */
        if (r != 2) {
            /* the tasks may change while one looks */
            FILETIME now = fb_when(L"board.json"), asked = fb_when(L"questions.json");
            if (first || CompareFileTime(&now, &B.stamp) || CompareFileTime(&asked, &B.asked)) { B.stamp = now; B.asked = asked; load(); tell(-1); }
        } else if (first) { B.tasks = 0; B.answers = 0; }
        if (r == 2 && (first || !B.tasks)) post(0, M_ASK, "??", 2, NULL, 0);
    }
    if (B.waits && t - B.turned_at > 2) { B.waits = 0; post(0, M_ASK, "??", 2, NULL, 0); }      /* (the host never passed it on: what does everybody see?) */
    say_writing();
    if (B.w) for (int i = 0; i < 8; i++) if (B.writes[i] && t - B.writes[i] > 5) { B.writes[i] = 0; InvalidateRect(B.w, NULL, FALSE); }
    if (hwnd) place(hwnd);
}

/* over the board everybody points at the same thing: how many pixels 1/1080 of it are, 0 while it isn't there */
float bd_unit(void) { return B.shown ? (float)B.px / 1080.0f : 0; }
