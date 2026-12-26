/* board.c — a board of tasks in the game: what is in progress, what waits for the players' word, what is done.
 *
 * Three files on the host's PC, beside feedback.json, each written by one side only (so nobody writes over anybody):
 *   board.json    by whoever keeps the tasks: { "tasks": [ { "id", "title", "text", "who", "chat", "priority": "low|normal|high",
 *                 "state": "progress|review|done", "round": 1, "note": id of the feedback entry it came from, or null } ] }
 *   answers.json  by the game: { "answers": [ { "task", "round", "player", "verdict": "good|change", "text", "picture", "time" } ] }
 *   removed.json  by the game: { "removed": [ "task", ... ] }: finished tasks somebody took off the board, for everybody and for good. (A file of its own:
 *                 an older program writes answers.json anew and would lose a list in there.)
 * A task in review that somebody found good, and nobody wants changed in this round, stands in the third column at once, before board.json says so.
 * One answer for each player and round of a task; whoever thinks again replaces their own. A task that comes back into review
 * after changes has the next round: the old answers stay on record, but both can answer anew.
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
#include <ole2.h>
#include <olectl.h>
#include "../../third_party/cjson/cJSON.h"

#define TASKS 400
#define ANSWERS 1200
enum { PROGRESS, REVIEW, DONE };
enum { M_ALL = 1, M_ANSWER, M_SHOT, M_ASK, M_PICTURE, M_REMOVE, M_AFTER, M_REPLY, M_ASKQ, M_QPICTURE };
typedef struct task { char id[48], title[160], text[1200], who[40], chat[24], note[72], after[200]; int state, prio, round; } task;
#define QUESTIONS 60
#define REPLIES 400
#define OPTIONS 6
typedef struct question { char id[48], title[160], text[1600], picture[200], best[48], decided[600]; bool closed; int options; struct { char id[48], text[200], more[400]; } o[OPTIONS]; } question;
typedef struct reply { char question[48], player[40], option[48], text[1200], time[32]; } reply;
typedef struct answer { char task[48], player[40], text[2400], picture[200], time[32]; int round; bool good; } answer;
typedef struct area { RECT r; int what, n; } area;           /* what: 1 a card, 2 close, 3 back to the columns, 4 good, 5 needs changes, 6 send, 7 with a picture, 10 a picture large (n: 0 before, 1 now), 11 small again;
                                                              20 a question, 21 all questions, 22 back from there, 23 an option, 24 words, 25 send them, 26 the closed ones */

static struct {
    sg_game* game;
    HWND     owner, w, edit;
    WNDPROC  edit_proc;
    uint32_t pause, waiting;
    bool     done, shown;
    double   told, looked;
    FILETIME stamp, asked;              /* when board.json and questions.json were written */
    task*    t; int tasks;
    answer*  a; int answers;
    question* q; int questions;
    reply*   p; int replies;
    int      ask, asks_scroll;          /* the question that is open, -1 none; how far a long page has gone up */
    bool     list, closed;              /* the page with all questions; with those that are decided */
    bool     mute;                      /* replies.json can't be read: nothing is written */
    cJSON*   removed;                   /* host: the ids in removed.json, an array */
    double   sure;                      /* "Remove all" was clicked once, then */
    int      open, scroll[3];           /* the task that is open, -1 none */
    bool     writing, with_shot, sent;
    wchar_t  draft[1200];               /* what was written for the task draft_of and not sent */
    char     draft_of[48];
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

static void take_tasks(const cJSON* list)
{
    const cJSON* o;
    char keep[48] = "";
    if (B.open >= 0 && B.open < B.tasks) snprintf(keep, sizeof keep, "%s", B.t[B.open].id);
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
        if (!t->id[0] || !t->title[0] || gone(t->id)) continue;
        if (!strcmp(t->id, keep)) B.open = B.tasks;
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

/* ---- open questions (questions.json) and what everybody says to them (replies.json), one reply a player and question */
static void take_questions(const cJSON* list)
{
    const cJSON* o, *k;
    char keep[48] = "";
    if (B.ask >= 0 && B.ask < B.questions) snprintf(keep, sizeof keep, "%s", B.q[B.ask].id);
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
        if (!strcmp(q->id, keep)) B.ask = B.questions;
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

/* the column a task stands in: found good by somebody and by nobody bad, it is finished, though board.json may not know yet */
static int column(const task* t)
{
    int good = 0;
    if (t->state != REVIEW) return t->state;
    for (int i = 0; i < B.answers; i++) if (B.a[i].round == t->round && !strcmp(B.a[i].task, t->id)) { if (!B.a[i].good) return REVIEW; good++; }
    return good ? DONE : REVIEW;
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
    cJSON_AddItemToObject(all, "answers", answers_json());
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
static void load_answers(void) { B.stuck = !load_words(L"answers.json", "answers", take_answers); }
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
    if (j) take_tasks(cJSON_GetObjectItemCaseSensitive(j, "tasks"));
    else if (!B.why[0]) snprintf(B.why, sizeof B.why, "There are no tasks yet (board.json in the feedback folder).");
    cJSON_Delete(j);
    if (B.w) InvalidateRect(B.w, NULL, FALSE);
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
    answer* a = NULL;
    for (int i = 0; i < B.answers; i++) if (!strcmp(B.a[i].task, id) && B.a[i].round == round && !strcmp(B.a[i].player, who)) a = &B.a[i];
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
        char open[48] = "";
        if (B.open >= 0 && B.open < B.tasks) snprintf(open, sizeof open, "%s", B.t[B.open].id);
        B.open = -1;
        for (int i = 0; i < B.tasks; i++) if (!gone(B.t[i].id)) { if (!strcmp(B.t[i].id, open)) B.open = n; if (n != i) B.t[n] = B.t[i]; n++; }
        B.tasks = n;
    }
    tell(-1);
    if (B.w) InvalidateRect(B.w, NULL, FALSE);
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

/* ------------------------------------------------------------------ the window */

static RECT box(int x, int y, int w, int h) { RECT r = { x, y, x + w, y + h }; return r; }
static int U(double v) { return (int)(v * B.px / 1080.0 + 0.5); }
static void fill(HDC dc, RECT r, COLORREF c) { SetDCBrushColor(dc, c); FillRect(dc, &r, GetStockObject(DC_BRUSH)); }
static int say(HDC dc, int font, COLORREF c, RECT r, const char* s, UINT how)
{
    wchar_t t[2600];
    if (!MultiByteToWideChar(CP_UTF8, 0, s, -1, t, 2600)) return 0;
    SelectObject(dc, B.font[font]);
    SetTextColor(dc, c);
    return DrawTextW(dc, t, -1, &r, how | DT_NOPREFIX);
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

static int tall(HDC dc, int font, int wide, const char* s, int most)
{
    wchar_t t[2600];
    RECT r = { 0, 0, wide, 0 };
    if (!s[0] || !MultiByteToWideChar(CP_UTF8, 0, s, -1, t, 2600)) return 0;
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
    say(dc, 0, q->closed ? DIM : said ? DIM : GOLD, box(r.left + U(16), r.top + U(40), r.right - r.left - U(32), U(28)), line, DT_LEFT | DT_SINGLELINE | DT_END_ELLIPSIS);
}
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
static void question_list(HDC dc, RECT c, int m, int top, const char* mine)
{
    push_button(dc, box(m, top + U(8), U(150), U(40)), 22, "\xE2\x86\x90 All tasks", false);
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
    int most = y - begun - (end - top - U(66));
    if (B.asks_scroll > (most > 0 ? most : 0)) { B.asks_scroll = most > 0 ? most : 0; InvalidateRect(B.w, NULL, FALSE); }
}
static void question_page(HDC dc, RECT c, int m, int top, const char* mine)
{
    const question* q = &B.q[B.ask];
    const reply* own = word_of(q->id, mine);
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
        bool best = q->best[0] && !strcmp(q->best, q->o[i].id), taken = own && !strcmp(own->option, q->o[i].id), hot = B.hot == 23000 + i && !q->closed;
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
    SelectClipRgn(dc, NULL);
    DeleteObject(clip);
    int most = y - begun - (floor - top - U(66));
    if (B.asks_scroll > (most > 0 ? most : 0)) { B.asks_scroll = most > 0 ? most : 0; InvalidateRect(B.w, NULL, FALSE); }
    if (most > B.asks_scroll) say(dc, 0, DIM, box(m + left - U(300), top + U(12), U(280), U(32)), "more below: mouse wheel", DT_RIGHT | DT_SINGLELINE | DT_VCENTER);
    if (q->closed) return;
    if (B.writing) {
        say(dc, 0, DIM, box(m, low - U(296), wide, U(28)), "In your own words (they go with the option you have picked, if any)", DT_LEFT | DT_SINGLELINE);
        push_button(dc, box(m, low - U(56), U(210), U(56)), 25, "Send", true);
    } else {
        push_button(dc, box(m, low - U(56), U(300), U(56)), 24, own && own->text[0] ? "Change my words..." : own && own->option[0] ? "Add words..." : "Something else...", false);
        if (B.sent || B.why[0]) say(dc, 0, B.why[0] ? TURN : GOOD, box(m + U(320), low - U(56), wide - U(320), U(56)), B.why[0] ? B.why : "Your word is saved.", DT_LEFT | DT_SINGLELINE | DT_VCENTER);
    }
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
    if (B.done || B.waiting) {
        char who[200] = "Waiting for ";
        int n = 0;
        uint32_t mine = 0;
        role(&mine);
        for (uint32_t s = 0; s < 8; s++) if (B.waiting >> s & 1 && s != mine) { char name[40]; me(name, sizeof name, s); snprintf(who + strlen(who), sizeof who - strlen(who), "%s%s", n++ ? ", " : "", name); }
        if (n && B.done) say(dc, 0, DIM, box(m + U(420), U(28), c.right - 2 * m - U(670), U(44)), who, DT_RIGHT | DT_SINGLELINE | DT_VCENTER);
    }
    char own[40];
    uint32_t seat = 0;
    role(&seat);
    me(own, sizeof own, seat);
    bool asked = B.ask >= 0 && B.ask < B.questions, task_open = B.open >= 0 && B.open < B.tasks;
    if ((asked || task_open) && B.large && B.picture[B.large - 1]) {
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
        static const char* const HEAD[3] = { "In progress", "In review", "Finished" };
        int w = (c.right - 2 * m - 2 * U(22)) / 3;
        for (int k = 0; k < 3; k++) {
            int x = m + k * (w + U(22)), n = 0, high = U(86), y = top + U(50) - B.scroll[k], end = c.bottom - m;
            for (int i = 0; i < B.tasks; i++) n += column(&B.t[i]) == k;
            char head[80];
            snprintf(head, sizeof head, "%s  %d", HEAD[k], n);
            int most = n * (high + U(10)) - (end - top - U(50));
            if (B.scroll[k] > most) { B.scroll[k] = most > 0 ? most : 0; y = top + U(50) - B.scroll[k]; }
            fill(dc, box(x, top, w, end - top), RGB(13, 25, 36));
            HRGN clip = CreateRectRgn(x, top + U(46), x + w, end);
            SelectClipRgn(dc, clip);
            for (int i = 0; i < B.tasks; i++) {
                const task* t = &B.t[i];
                if (column(t) != k) continue;
                RECT r = box(x + U(10), y, w - U(20), high);
                y += high + U(10);
                if (r.bottom < top + U(46) || r.top > end) continue;
                bool hot = B.hot == 1000 + i || (k == DONE && B.hot == 8000 + i);
                fill(dc, r, hot ? RGB(36, 54, 70) : RGB(22, 38, 52));
                fill(dc, box(r.left, r.top, U(5), high), t->prio == 2 ? GOLD : t->prio == 1 ? RGB(80, 100, 116) : RGB(44, 58, 70));
                RECT seen, part = { x, top + U(46), x + w, end }, off = box(r.right - U(106), r.top + U(46), U(94), U(30));
                if (k == DONE) {
                    say(dc, 0, B.hot == 8000 + i ? TURN : DIM, off, "Remove", DT_RIGHT | DT_VCENTER | DT_SINGLELINE);
                    if (IntersectRect(&seen, &off, &part)) spot(seen, 8, i);
                }
                say(dc, 1, INK, box(r.left + U(18), r.top + U(10), w - U(48), U(32)), t->title, DT_LEFT | DT_SINGLELINE | DT_END_ELLIPSIS);
                char line[260], *e = line;
                e += snprintf(e, 120, "%s%s%s%s", t->who[0] ? "asked by " : "", t->who, t->chat[0] ? ", made by " : "", t->chat);
                if (t->prio == 2) snprintf(e, 40, ", high priority");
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
                    wide = right - r.left - U(24);
                }
                say(dc, 0, DIM, box(r.left + U(18), r.top + U(48), wide, U(28)), line, DT_LEFT | DT_SINGLELINE | DT_END_ELLIPSIS);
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
        snprintf(line, sizeof line, "%s%s%s%s   %s%s", t->who[0] ? "asked by " : "", t->who, t->chat[0] ? ", made by " : "", t->chat, NOW[t->state], t->prio == 2 ? "   high priority" : "");
        say(dc, 0, DIM, box(x + U(170), y, w - U(180), U(40)), line, DT_LEFT | DT_SINGLELINE | DT_VCENTER | DT_END_ELLIPSIS);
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
        for (int i = B.answers - 1; i >= 0 && y < c.bottom - U(330); i--) {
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
        if (t->state == REVIEW && !B.writing) {
            push_button(dc, box(x, low - U(56), U(210), U(56)), 4, "Good", true);
            push_button(dc, box(x + U(230), low - U(56), U(250), U(56)), 5, "Needs changes", false);
            if (B.sent) say(dc, 0, there ? GOOD : TURN, box(x + U(500), low - U(56), w - U(500), U(56)), there ? "Your word is saved." : B.why[0] ? B.why : "Sending it to the host...", DT_LEFT | DT_SINGLELINE | DT_VCENTER);
        } else if (t->state == REVIEW) {
            say(dc, 0, DIM, box(x, low - U(296), left - U(20), U(28)), "What should be different?", DT_LEFT | DT_SINGLELINE);
            push_button(dc, box(x, low - U(56), U(210), U(56)), 6, "Send", true);
            push_button(dc, box(x + U(230), low - U(56), U(380), U(56)), 7, B.with_shot ? "With a picture of this moment: yes" : "With a picture of this moment: no", false);
        }
    }
    BitBlt(to, 0, 0, c.right, c.bottom, dc, 0, 0, SRCCOPY);
    SelectObject(dc, font); SelectObject(dc, was);
    DeleteObject(bm); DeleteDC(dc);
}

static LRESULT CALLBACK edit_proc(HWND h, UINT m, WPARAM w, LPARAM l)
{
    if (m == WM_KEYDOWN && (w == VK_ESCAPE || w == VK_F7)) return SendMessageW(GetParent(h), m, w, l);
    if (m == WM_KEYDOWN && w == 'A' && (GetKeyState(VK_CONTROL) & 0x8000)) { SendMessageW(h, EM_SETSEL, 0, -1); return 0; }
    if (m == WM_CHAR && (w == 27 || w == 1 || w == 127)) return 0;
    return CallWindowProcW(B.edit_proc, h, m, w, l);
}

static void write_field(bool on)
{
    if (B.edit) {
        /* (what was written is there again when one comes back to the same task) */
        GetWindowTextW(B.edit, B.draft, 1200);
        DestroyWindow(B.edit);
        B.edit = NULL;
    }
    B.writing = on;
    if (on && B.w && (B.open >= 0 || B.ask >= 0)) {
        RECT c;
        GetClientRect(B.w, &c);
        int m = U(34), w = c.right - 2 * m;
        B.edit = CreateWindowExW(0, L"EDIT", L"", WS_CHILD | WS_VISIBLE | WS_BORDER | ES_MULTILINE | ES_AUTOVSCROLL | ES_WANTRETURN, m, c.bottom - m - U(262), (B.picture[0] || B.picture[1] ? w * 52 / 100 : w) - U(20), U(190), B.w, NULL, GetModuleHandleW(NULL), NULL);
        if (B.edit) { B.edit_proc = (WNDPROC)SetWindowLongPtrW(B.edit, GWLP_WNDPROC, (LONG_PTR)edit_proc); SendMessageW(B.edit, WM_SETFONT, (WPARAM)B.font[2], FALSE); SendMessageW(B.edit, EM_SETLIMITTEXT, 1100, 0); SetWindowTextW(B.edit, B.draft); SendMessageW(B.edit, EM_SETSEL, 1100, 1100); SetFocus(B.edit); }
    }
    if (B.w) InvalidateRect(B.w, NULL, FALSE);
}

static void my_word(bool good)
{
    char text[2400] = "";
    wchar_t t[1200] = L"";
    if (B.open < 0 || B.open >= B.tasks) return;
    const task* k = &B.t[B.open];
    if (!good && B.edit) GetWindowTextW(B.edit, t, 1200);
    WideCharToMultiByte(CP_UTF8, 0, t, -1, text, sizeof text, NULL, NULL);
    char* o = text;
    for (char* p = text; *p; p++) if (*p != '\r') *o++ = *p;
    *o = 0;
    bool shot = !good && B.with_shot && B.shot_len;
    uint32_t slot = 0;
    if (role(&slot) == 2) {
        cJSON* j = cJSON_CreateObject();
        cJSON_AddStringToObject(j, "task", k->id); cJSON_AddNumberToObject(j, "round", k->round); cJSON_AddBoolToObject(j, "good", good); cJSON_AddStringToObject(j, "text", text);
        char* s = cJSON_PrintUnformatted(j);
        /* (the picture first: the host puts the two together) */
        if (shot) post(0, M_SHOT, k->id, strlen(k->id) + 1, B.shot, B.shot_len);
        if (s) post(0, M_ANSWER, s, strlen(s) + 1, NULL, 0);
        free(s);
        cJSON_Delete(j);
    } else judge(k->id, k->round, slot, good, text, shot ? B.shot : NULL, shot ? B.shot_len : 0);
    B.sent = true;
    write_field(false);
    B.draft[0] = 0;
    SetFocus(B.w);
}

/* one's own word: an option (picked once more: taken back), or the words in the field */
static void my_reply(int pick)
{
    if (B.ask < 0 || B.ask >= B.questions) return;
    const question* q = &B.q[B.ask];
    uint32_t slot = 0;
    int r = role(&slot);
    char who[40], option[48] = "", text[1200] = "";
    me(who, sizeof who, slot);
    const reply* own = word_of(q->id, who);
    if (own) { snprintf(option, sizeof option, "%s", own->option); snprintf(text, sizeof text, "%s", own->text); }
    if (pick >= 0 && pick < q->options) { if (!strcmp(option, q->o[pick].id)) option[0] = 0; else snprintf(option, sizeof option, "%s", q->o[pick].id); }
    else if (B.edit) {
        wchar_t t[1200] = L"";
        char raw[2400] = "";
        GetWindowTextW(B.edit, t, 1200);
        WideCharToMultiByte(CP_UTF8, 0, t, -1, raw, sizeof raw, NULL, NULL);
        size_t n = 0;
        for (char* p = raw; *p && n < sizeof text - 1; p++) if (*p != '\r') text[n++] = *p;
        while (n && ((uint8_t)text[n - 1] & 0xC0) == 0x80 && n == sizeof text - 1) n--;      /* (never half a letter) */
        while (n && (text[n - 1] == ' ' || text[n - 1] == '\n')) n--;
        text[n] = 0;
    }
    if (r == 2) {
        cJSON* j = cJSON_CreateObject();
        cJSON_AddStringToObject(j, "question", q->id); cJSON_AddStringToObject(j, "option", option); cJSON_AddStringToObject(j, "text", text);
        char* s = cJSON_PrintUnformatted(j);
        if (s) post(0, M_REPLY, s, strlen(s) + 1, NULL, 0);
        free(s);
        cJSON_Delete(j);
    } else reply_to(q->id, slot, option, text);
    B.sent = true;
    if (pick < 0) { write_field(false); B.draft[0] = 0; SetFocus(B.w); }
}

static void open_question(int n)
{
    write_field(false);
    B.ask = n; B.open = -1; B.sent = false; B.asks_scroll = 0; B.why[0] = 0;
    no_pictures();
    if (n < 0) return;
    char mark[48];
    snprintf(mark, sizeof mark, "?%.46s", B.q[n].id);
    if (strcmp(mark, B.draft_of)) {
        /* (what one has said already stands in the field, to be changed) */
        char who[40];
        uint32_t slot = 0;
        role(&slot);
        me(who, sizeof who, slot);
        const reply* own = word_of(B.q[n].id, who);
        B.draft[0] = 0;
        if (own) {
            wchar_t t[1200];
            int k = 0;
            MultiByteToWideChar(CP_UTF8, 0, own->text, -1, t, 1200);
            for (wchar_t* p = t; *p && k < 1197; p++) { if (*p == L'\n') B.draft[k++] = L'\r'; B.draft[k++] = *p; }
            B.draft[k] = 0;
        }
        snprintf(B.draft_of, sizeof B.draft_of, "%s", mark);
    }
    if (!B.q[n].picture[0]) return;
    if (role(NULL) == 2) post(0, M_ASKQ, B.q[n].id, strlen(B.q[n].id) + 1, NULL, 0);
    else { size_t k = 0; uint8_t* p = question_picture(B.q[n].id, &k); if (p) show_picture(0, p, k); free(p); }
}

static void open_task(int n)
{
    B.ask = -1; B.list = false;
    write_field(false);
    if (n >= 0 && strcmp(B.t[n].id, B.draft_of)) { B.draft[0] = 0; snprintf(B.draft_of, sizeof B.draft_of, "%s", B.t[n].id); }
    B.open = n; B.sent = false; B.with_shot = true;
    no_pictures();
    if (n < 0 || (!B.t[n].note[0] && !B.t[n].after[0])) return;
    if (role(NULL) == 2) post(0, M_ASK, B.t[n].id, strlen(B.t[n].id) + 1, NULL, 0);
    else for (int i = 0; i < 2; i++) { size_t k = 0; uint8_t* p = i ? after_picture(B.t[n].id, &k) : note_picture(B.t[n].id, &k); if (p) show_picture(i, p, k); free(p); }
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
        int k = c.right ? p.x * 3 / c.right : 0;
        if (B.ask >= 0 || B.list) { B.asks_scroll -= (short)HIWORD(w) * U(96) / 120; if (B.asks_scroll < 0) B.asks_scroll = 0; InvalidateRect(h, NULL, FALSE); }
        else if (B.open < 0 && k >= 0 && k < 3) { B.scroll[k] -= (short)HIWORD(w) * U(96) / 120; if (B.scroll[k] < 0) B.scroll[k] = 0; InvalidateRect(h, NULL, FALSE); }
        return 0;
    }
    case WM_LBUTTONUP:
        for (int i = 0; i < B.areas; i++) {
            if (!PtInRect(&B.area[i].r, p)) continue;
            int what = B.area[i].what, n = B.area[i].n;
            if (what == 9) { if (B.sure && now_s() - B.sure < 5) { B.sure = 0; remove_tasks(-1); } else B.sure = now_s(); InvalidateRect(h, NULL, FALSE); break; }
            B.sure = 0;
            if (what == 8) remove_tasks(n); else if (what == 1) open_task(n); else if (what == 2) closing(); else if (what == 3) open_task(-1); else if (what == 4) my_word(true);
            else if (what == 5) write_field(true); else if (what == 6) my_word(false); else if (what == 7) B.with_shot = !B.with_shot; else if (what == 10) { write_field(false); B.large = 1 + n; } else if (what == 11) B.large = 0; else if (what == 12) B.large = 3 - B.large;
            else if (what == 20) open_question(n); else if (what == 21) { B.list = true; B.asks_scroll = 0; } else if (what == 22) { if (B.ask >= 0) open_question(-1); else B.list = false; B.asks_scroll = 0; }
            else if (what == 23) my_reply(n); else if (what == 24) write_field(true); else if (what == 25) my_reply(-1); else if (what == 26) B.closed = !B.closed;
            InvalidateRect(h, NULL, FALSE);
            break;
        }
        return 0;
    case WM_KEYDOWN:
        if (l & (1 << 30)) return 0;
        if (w == VK_ESCAPE && B.large) { B.large = 0; InvalidateRect(h, NULL, FALSE); }
        else if (w == VK_ESCAPE && B.writing) write_field(false);
        else if (w == VK_ESCAPE && B.ask >= 0) { open_question(-1); InvalidateRect(h, NULL, FALSE); }
        else if (w == VK_ESCAPE && B.list) { B.list = false; InvalidateRect(h, NULL, FALSE); }
        else if (w == VK_ESCAPE && B.open >= 0) { open_task(-1); InvalidateRect(h, NULL, FALSE); }
        else if (w == VK_F7 || w == VK_ESCAPE) closing();
        return 0;
    case WM_CLOSE: closing(); return 0;
    }
    return DefWindowProcW(h, m, w, l);
}

static void place(HWND owner)
{
    RECT c, now;
    POINT at = { 0, 0 };
    GetClientRect(owner, &c);
    ClientToScreen(owner, &at);
    if (c.bottom < 100) return;
    int h = c.bottom * 88 / 100, w = c.right * 94 / 100;
    if (w > h * 190 / 100) w = h * 190 / 100;
    int x = at.x + (c.right - w) / 2, y = at.y + (c.bottom - h) / 2;
    if (B.px != c.bottom) {
        static const int size[4] = { 19, 24, 24, 38 }, weight[4] = { FW_NORMAL, FW_SEMIBOLD, FW_NORMAL, FW_SEMIBOLD };
        B.px = c.bottom;
        for (int i = 0; i < 4; i++) { if (B.font[i]) DeleteObject(B.font[i]); int px = U(size[i]); B.font[i] = CreateFontW(-(px < 11 ? 11 : px), 0, 0, 0, weight[i], 0, 0, 0, DEFAULT_CHARSET, OUT_TT_PRECIS, 0, CLEARTYPE_QUALITY, 0, i == 0 ? L"Segoe UI" : fb_face()); }
        if (B.writing) write_field(true);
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
        B.shown = true;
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
            if (B.ask >= 0) open_question(-1);
            B.list = false;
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
        if (j) { take_answers(cJSON_GetObjectItemCaseSensitive(j, "answers")); take_tasks(cJSON_GetObjectItemCaseSensitive(j, "tasks")); take_replies(cJSON_GetObjectItemCaseSensitive(j, "replies")); take_questions(cJSON_GetObjectItemCaseSensitive(j, "questions")); if (!B.tasks) snprintf(B.why, sizeof B.why, "The host has no tasks yet."); }
        cJSON_Delete(j);
        if (B.w) InvalidateRect(B.w, NULL, FALSE);
    } else if (r == 2 && (m[1] == M_PICTURE || m[1] == M_AFTER)) {
        const char* z = memchr(s, 0, n < 48 ? n : 48);
        if (z && B.open >= 0 && B.open < B.tasks && !strcmp(s, B.t[B.open].id)) show_picture(m[1] == M_AFTER, z + 1, n - (size_t)(z + 1 - s));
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
    } else if (r == 1 && m[1] == M_ASK) tell((int32_t)from);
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

void bd_frame(sg_game* game, HWND hwnd)
{
    double t = now_s();
    B.game = game;
    /* (the game says when it is over. Silence alone means a stutter: only a long one closes the board) */
    bool on = B.pause && t - B.told < 8;
    if (!on) {
        if (B.shown) { write_field(false); ShowWindow(B.w, SW_HIDE); B.shown = false; if (hwnd && GetForegroundWindow() == B.w) SetFocus(hwnd); }
        return;
    }
    if (t - B.looked > 1.0) {
        int r = role(NULL);
        bool first = B.looked == 0;
        B.looked = t;
        if (B.sure && t - B.sure > 5) { B.sure = 0; if (B.w) InvalidateRect(B.w, NULL, FALSE); }      /* (nobody clicked again) */
        if (r != 2) {
            /* the tasks may change while one looks */
            FILETIME now = fb_when(L"board.json"), asked = fb_when(L"questions.json");
            if (first || CompareFileTime(&now, &B.stamp) || CompareFileTime(&asked, &B.asked)) { B.stamp = now; B.asked = asked; load(); tell(-1); }
        } else if (first) { B.tasks = 0; B.answers = 0; }
        if (r == 2 && (first || !B.tasks)) post(0, M_ASK, "??", 2, NULL, 0);
    }
    if (hwnd) place(hwnd);
}
